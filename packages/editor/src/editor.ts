import type { Anchor, GlyphRecord, GlyphStatus, NibParams, Point, Stroke } from "@harf/domain";
import { fitCenterline } from "@harf/geometry";
import { expandCoalesced, type PointerInput, StrokeCapture } from "./capture.ts";
import {
  type HandleRef,
  moveHandle,
  moveNode,
  nodesOf,
  translateCenterline,
} from "./centerline.ts";
import { type GlyphContent, GlyphDocument } from "./document.ts";
import { glyphFrame, type Guides } from "./guides.ts";
import { hitAnchor, hitControl, hitStroke } from "./hit.ts";
import { LivePath, type Scene, type Selection, type ViewMode } from "./render.ts";
import { fitView, limitView, pan, type Size, toFont, type View, zoomAt } from "./view.ts";

export type Tool = "pen" | "select" | "pan" | "erase";

/** What the interface shows. A new object is published on every change. */
export interface EditorState {
  glyph: GlyphRecord;
  tool: Tool;
  mode: ViewMode;
  view: View;
  /** Nib for the next stroke. */
  nib: NibParams;
  selection: Selection | undefined;
  anchor: number | undefined;
  undoLabel: string | undefined;
  redoLabel: string | undefined;
}

/** Live input readings, for diagnostics only. Read on demand, never published. */
export interface PenReadings {
  pointerType: string;
  pressure: number;
  tiltX: number;
  tiltY: number;
  /** Hardware samples behind the latest event. */
  coalesced: number;
  /** Pointer events per second, over the last second of movement. */
  eventRate: number;
}

type DragTarget =
  | { kind: "stroke" }
  | { kind: "node"; node: number }
  | { kind: "handle"; handle: HandleRef }
  | { kind: "anchor"; index: number }
  | { kind: "advance" };

type Gesture =
  | { kind: "draw"; capture: StrokeCapture; live: LivePath; nib: NibParams }
  | { kind: "pan"; last: Point }
  | { kind: "pinch"; a: Point; b: Point; other: number }
  | { kind: "erase"; ids: Set<string> }
  | {
      kind: "drag";
      target: DragTarget;
      from: Point;
      down: Point;
      strokeId: string | undefined;
      preview: Partial<GlyphContent> | undefined;
    };

export interface EditorOptions {
  glyph: GlyphRecord;
  guides: Guides;
  nib: NibParams;
  newId?: () => string;
}

/** Screen distances, in CSS pixels. Fingers need larger targets than a pen or mouse. */
const HIT_RADIUS = 9;
const TOUCH_HIT_RADIUS = 20;
/** Height at the bottom of the canvas that "fit" leaves to the controls floating there. */
const FLOATING_CONTROLS = 40;
const DRAG_THRESHOLD = 3;
const PINCH_SLOP = 12;

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Touch is ignored this long after the pen was last seen. */
const PALM_GUARD_MS = 500;

/**
 * The editor without any framework or DOM: tools, gestures, selection, view and
 * one undo history per glyph. `attachCanvas` connects it to a real canvas.
 */
export class Editor {
  guides: Guides;
  /** Called after each committed change, with the new glyph. */
  onCommit: ((glyph: GlyphRecord) => void) | undefined;
  /** Called with things the artist should know, such as a stroke the system cancelled. */
  onNotice: ((message: string) => void) | undefined;

  #documents = new Map<string, GlyphDocument>();
  #document: GlyphDocument;
  #state: EditorState;
  #listeners = new Set<() => void>();
  #paintListeners = new Set<() => void>();
  #gesture: (Gesture & { pointerId: number; pointerType: string }) | undefined;
  #size: Size = { width: 0, height: 0 };
  #viewTouched = false;
  #penSeen = false;
  /** Time of the latest pen event, hovering included. */
  #penAt = -Infinity;
  #readings: PenReadings | undefined;
  #eventTimes: number[] = [];
  readonly #newId: () => string;

  constructor(options: EditorOptions) {
    this.guides = options.guides;
    this.#newId = options.newId ?? (() => crypto.randomUUID());
    this.#document = new GlyphDocument(options.glyph);
    this.#documents.set(options.glyph.glyphKey, this.#document);
    this.#state = {
      glyph: options.glyph,
      tool: "pen",
      mode: "ink",
      view: { scale: 1, tx: 0, ty: 0 },
      nib: options.nib,
      selection: undefined,
      anchor: undefined,
      undoLabel: undefined,
      redoLabel: undefined,
    };
  }

  // --- Observation -------------------------------------------------------

  getState = (): EditorState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Fires whenever the canvas is stale, including while a stroke grows. */
  onPaint(listener: () => void): () => void {
    this.#paintListeners.add(listener);
    return () => this.#paintListeners.delete(listener);
  }

  get busy(): boolean {
    return this.#gesture !== undefined;
  }

  get readings(): PenReadings | undefined {
    return this.#readings;
  }

  get size(): Size {
    return this.#size;
  }

  /** The stroke being drawn, if any. */
  get live(): Extract<Gesture, { kind: "draw" }> | undefined {
    return this.#gesture?.kind === "draw" ? this.#gesture : undefined;
  }

  /** What to draw now, including the uncommitted result of a drag or erase. */
  scene(): Scene {
    const s = this.#state;
    let glyph = s.glyph;
    const g = this.#gesture;
    if (g?.kind === "drag" && g.preview) glyph = { ...glyph, ...g.preview };
    if (g?.kind === "erase" && g.ids.size > 0) {
      glyph = { ...glyph, strokes: glyph.strokes.filter((x) => !g.ids.has(x.id)) };
    }
    return {
      glyph,
      guides: this.guides,
      view: s.view,
      mode: s.mode,
      selection: s.selection,
      editing: s.tool === "select",
      anchor: s.anchor,
    };
  }

  // --- Glyph and tools ---------------------------------------------------

  /** Switch glyph. Each glyph keeps its own undo history while the editor lives. */
  openGlyph(glyph: GlyphRecord): void {
    if (this.busy || glyph.glyphKey === this.#state.glyph.glyphKey) return;
    let document = this.#documents.get(glyph.glyphKey);
    if (!document) {
      document = new GlyphDocument(glyph);
      this.#documents.set(glyph.glyphKey, document);
    }
    this.#document = document;
    this.#update({ ...this.#fromDocument(), selection: undefined, anchor: undefined });
    this.fit();
  }

  setTool(tool: Tool): void {
    if (this.busy) return;
    this.#update({ tool });
  }

  setMode(mode: ViewMode): void {
    this.#update({ mode });
  }

  select(selection: Selection | undefined): void {
    if (this.busy) return;
    this.#update({ selection, anchor: undefined });
  }

  selectAnchor(anchor: number | undefined): void {
    if (this.busy) return;
    this.#update({ anchor, selection: undefined });
  }

  get selectedStroke(): Stroke | undefined {
    const id = this.#state.selection?.strokeId;
    return this.#state.glyph.strokes.find((s) => s.id === id);
  }

  // --- View --------------------------------------------------------------

  /** Keeps what is at the centre in place, or refits if the artist never moved the view. */
  resize(size: Size): void {
    const old = this.#size;
    if (old.width === size.width && old.height === size.height) return;
    this.#size = size;
    if (size.width === 0 || size.height === 0) return;
    if (this.#viewTouched && old.width > 0) {
      const dx = (size.width - old.width) / 2;
      const dy = (size.height - old.height) / 2;
      this.#update({ view: pan(this.#state.view, dx, dy) });
    } else this.fit();
  }

  fit(): void {
    this.#viewTouched = false;
    if (this.#size.width === 0) return;
    const { width, height } = this.#size;
    const clear = { width, height: Math.max(height / 2, height - FLOATING_CONTROLS) };
    this.#update({ view: fitView(glyphFrame(this.#state.glyph, this.guides), clear) });
  }

  zoom(factor: number, at?: Point): void {
    this.#viewTouched = true;
    const centre = { x: this.#size.width / 2, y: this.#size.height / 2 };
    this.#update({ view: limitView(zoomAt(this.#state.view, at ?? centre, factor)) });
  }

  pan(dx: number, dy: number): void {
    this.#viewTouched = true;
    this.#update({ view: limitView(pan(this.#state.view, dx, dy)) });
  }

  // --- Editing -----------------------------------------------------------

  undo(): void {
    if (!this.busy && this.#document.undo()) this.#committed();
  }

  redo(): void {
    if (!this.busy && this.#document.redo()) this.#committed();
  }

  /** Width for new strokes, and for the selected stroke if there is one. */
  setNibWidth(width: number, mergeKey?: string): void {
    if (this.busy || !(width > 0)) return;
    const stroke = this.selectedStroke;
    if (stroke) {
      this.#replaceStroke(
        "Change nib width",
        { ...stroke, nib: { ...stroke.nib, width } },
        mergeKey,
      );
    } else this.#update({ nib: { ...this.#state.nib, width } });
  }

  setAdvanceWidth(advanceWidth: number, mergeKey?: string): void {
    if (this.busy || !Number.isFinite(advanceWidth) || advanceWidth < 0) return;
    this.#commit("Change advance", { metrics: { advanceWidth } }, mergeKey);
  }

  setAnchors(label: string, anchors: Anchor[], mergeKey?: string): void {
    if (this.busy) return;
    this.#commit(label, { anchors }, mergeKey);
  }

  setStatus(status: GlyphStatus): void {
    if (this.busy || status === this.#state.glyph.status) return;
    this.#document.setStatus(status);
    this.#committed();
  }

  deleteSelection(): void {
    if (this.busy) return;
    const { selection, anchor, glyph } = this.#state;
    if (selection) this.#erase(new Set([selection.strokeId]));
    else if (anchor !== undefined) {
      this.setAnchors(
        "Remove anchor",
        glyph.anchors.filter((_, i) => i !== anchor),
      );
    }
  }

  /** Move whatever is selected: a node, a handle, a stroke or an anchor. */
  nudge(dx: number, dy: number, mergeKey?: string): void {
    const { selection, anchor, glyph } = this.#state;
    if (anchor !== undefined) {
      const a = glyph.anchors[anchor];
      if (a) this.moveSelectionTo({ x: a.x + dx, y: a.y + dy }, mergeKey);
      return;
    }
    const at = this.selectionPoint();
    if (at) this.moveSelectionTo({ x: at.x + dx, y: at.y + dy }, mergeKey);
    else if (selection && this.selectedStroke && !this.busy) {
      const stroke = this.selectedStroke;
      const centerline = translateCenterline(stroke.centerline, { x: dx, y: dy });
      this.#replaceStroke("Move stroke", { ...stroke, centerline, edited: true }, mergeKey);
    }
  }

  /** Position of the selected node or handle. */
  selectionPoint(): Point | undefined {
    const stroke = this.selectedStroke;
    const s = this.#state.selection;
    if (!stroke || !s) return undefined;
    if (s.handle) return stroke.centerline.segments[s.handle.segment]?.[s.handle.which];
    return s.node === undefined ? undefined : nodesOf(stroke.centerline)[s.node];
  }

  moveSelectionTo(to: Point, mergeKey?: string): void {
    if (this.busy) return;
    const { selection, anchor, glyph } = this.#state;
    if (anchor !== undefined) {
      const anchors = glyph.anchors.map((a, i) => (i === anchor ? { ...a, ...to } : a));
      this.setAnchors("Move anchor", anchors, mergeKey);
      return;
    }
    const stroke = this.selectedStroke;
    if (!stroke || !selection) return;
    if (selection.handle) {
      const centerline = moveHandle(stroke.centerline, selection.handle, to);
      this.#replaceStroke("Move handle", { ...stroke, centerline, edited: true }, mergeKey);
    } else if (selection.node !== undefined) {
      const centerline = moveNode(stroke.centerline, selection.node, to);
      this.#replaceStroke("Move point", { ...stroke, centerline, edited: true }, mergeKey);
    }
  }

  // --- Pointer input. `at` is relative to the canvas, in CSS pixels. ------

  /** Returns true when the editor took the pointer and it should be captured. */
  pointerDown(ev: PointerInput, origin: Point, temporaryPan = false): boolean {
    const at = local(ev, origin);
    this.#notePen(ev);

    const active = this.#gesture;
    if (active) {
      // A pen landing after the palm takes over; otherwise the first pointer keeps the canvas.
      const palm = ev.pointerType === "pen" && active.pointerType === "touch";
      if (palm) this.#abandon();
      else return this.#tryPinch(ev, at, active);
    }
    if (!ev.isPrimary) return false;
    // A hand settling between strokes must not move the paper.
    if (ev.pointerType === "touch" && ev.timeStamp - this.#penAt < PALM_GUARD_MS) return false;

    // The eraser end of a pen reports button 5.
    const eraser = ev.pointerType === "pen" && (ev.button === 5 || (ev.buttons & 32) !== 0);
    // Once a pen is in use, a finger or palm moves the paper instead of marking it.
    const handPans = ev.pointerType === "touch" && this.#penSeen;
    const wantsPan = temporaryPan || ev.button === 1 || handPans;
    if (!wantsPan && !eraser && ev.button !== 0) return false;

    const tool: Tool = wantsPan ? "pan" : eraser ? "erase" : this.#state.tool;
    const base = { pointerId: ev.pointerId, pointerType: ev.pointerType };
    if (tool === "pan") this.#gesture = { ...base, kind: "pan", last: at };
    else if (tool === "erase") {
      this.#gesture = { ...base, kind: "erase", ids: new Set() };
      this.#eraseAt(at, ev.pointerType);
    } else if (tool === "pen") {
      // The view is read for each sample, so zooming mid-stroke stays correct.
      const capture = new StrokeCapture(ev, (e) => toFont(this.#state.view, local(e, origin)));
      this.#gesture = {
        ...base,
        kind: "draw",
        capture,
        live: new LivePath(),
        nib: this.#state.nib,
      };
      if (this.#state.selection) this.#update({ selection: undefined });
    } else this.#beginDrag(ev, at, base);
    this.#paint();
    return true;
  }

  /** A hovering pen counts, so a palm that lands before the first stroke leaves no ink. */
  #notePen(ev: PointerInput): void {
    if (ev.pointerType !== "pen") return;
    this.#penSeen = true;
    this.#penAt = ev.timeStamp;
  }

  pointerMove(ev: PointerInput, origin: Point): void {
    this.#notePen(ev);
    this.#read(ev);
    const g = this.#gesture;
    if (!g) return;
    const at = local(ev, origin);
    if (g.kind === "pinch") return this.#movePinch(g, ev, at);
    if (g.pointerId !== ev.pointerId) return;

    if (g.kind === "draw") {
      g.capture.move(ev);
      this.#paint();
    } else if (g.kind === "pan") {
      this.pan(at.x - g.last.x, at.y - g.last.y);
      g.last = at;
    } else if (g.kind === "erase") {
      for (const e of expandCoalesced(ev)) this.#eraseAt(local(e, origin), ev.pointerType);
    } else this.#moveDrag(g, at, ev.altKey);
  }

  pointerUp(ev: PointerInput, origin: Point): void {
    this.#notePen(ev);
    const g = this.#gesture;
    if (!g) return;
    if (g.kind === "pinch") {
      if (ev.pointerId === g.pointerId || ev.pointerId === g.other) this.#gesture = undefined;
      return;
    }
    if (g.pointerId !== ev.pointerId) return;
    if (g.kind === "draw") g.capture.end(ev);
    else if (g.kind === "drag") this.#moveDrag(g, local(ev, origin), ev.altKey);
    this.#finish();
  }

  /** The system took the pointer away and may have meant something else by it: undo the gesture. */
  pointerCancel(pointerId: number): void {
    const g = this.#gesture;
    if (!g || !owns(g, pointerId)) return;
    this.#abandon();
    if (g.kind === "draw") {
      this.onNotice?.("The system interrupted that stroke, so it was not added.");
    }
  }

  /** Capture vanished without an up or cancel: keep what was drawn, since undo can remove it. */
  pointerLost(pointerId: number): void {
    const g = this.#gesture;
    if (g && owns(g, pointerId)) this.#finish();
  }

  /** Escape: drop the gesture in progress, or else the selection. */
  escape(): void {
    if (this.busy) this.#abandon();
    else this.#update({ selection: undefined, anchor: undefined });
  }

  // --- Internals ---------------------------------------------------------

  #beginDrag(ev: PointerInput, at: Point, base: { pointerId: number; pointerType: string }): void {
    const { view, glyph, selection } = this.#state;
    const radius = ev.pointerType === "touch" ? TOUCH_HIT_RADIUS : HIT_RADIUS;
    const p = toFont(view, at);
    const start = (target: DragTarget, from: Point, strokeId?: string) => {
      this.#gesture = {
        ...base,
        kind: "drag",
        target,
        from,
        down: at,
        strokeId,
        preview: undefined,
      };
    };

    const selected = this.selectedStroke;
    const control = selected && hitControl(selected, at, view, radius);
    if (selected && control) {
      this.#update({
        selection:
          control.kind === "node"
            ? { strokeId: selected.id, node: control.node }
            : { strokeId: selected.id, handle: control.handle },
        anchor: undefined,
      });
      return start(control, this.selectionPoint() ?? p, selected.id);
    }
    const index = hitAnchor(glyph.anchors, at, view, radius);
    const anchor = index === undefined ? undefined : glyph.anchors[index];
    if (index !== undefined && anchor) {
      this.#update({ anchor: index, selection: undefined });
      return start({ kind: "anchor", index }, anchor);
    }
    const stroke = hitStroke(glyph.strokes, p, radius / view.scale);
    if (stroke) {
      if (stroke.id !== selection?.strokeId || selection.node !== undefined || selection.handle) {
        this.#update({ selection: { strokeId: stroke.id }, anchor: undefined });
      }
      return start({ kind: "stroke" }, p, stroke.id);
    }
    if (Math.abs(p.x - glyph.metrics.advanceWidth) * view.scale <= radius) {
      return start({ kind: "advance" }, { x: glyph.metrics.advanceWidth, y: p.y });
    }
    this.#update({ selection: undefined, anchor: undefined });
    this.#gesture = { ...base, kind: "pan", last: at };
  }

  #moveDrag(g: Extract<Gesture, { kind: "drag" }>, at: Point, independent: boolean): void {
    if (!g.preview && distance(at, g.down) < DRAG_THRESHOLD) return;
    const { view, glyph } = this.#state;
    // Move by the pointer's travel, so grabbing off-centre does not make things jump.
    const d = { x: (at.x - g.down.x) / view.scale, y: (g.down.y - at.y) / view.scale };
    const to = { x: g.from.x + d.x, y: g.from.y + d.y };
    const t = g.target;
    if (t.kind === "anchor") {
      const anchors = glyph.anchors.map((a, i) =>
        i === t.index ? { ...a, x: Math.round(to.x), y: Math.round(to.y) } : a,
      );
      g.preview = { anchors };
    } else if (t.kind === "advance") {
      g.preview = { metrics: { advanceWidth: Math.max(0, Math.round(to.x)) } };
    } else {
      g.preview = {
        strokes: glyph.strokes.map((s) => {
          if (s.id !== g.strokeId) return s;
          const c = s.centerline;
          const centerline =
            t.kind === "node"
              ? moveNode(c, t.node, to)
              : t.kind === "handle"
                ? moveHandle(c, t.handle, to, independent)
                : translateCenterline(c, d);
          return { ...s, centerline, edited: true };
        }),
      };
    }
    this.#paint();
  }

  #eraseAt(at: Point, pointerType: string): void {
    const g = this.#gesture;
    if (g?.kind !== "erase") return;
    const { view, glyph } = this.#state;
    const radius = pointerType === "touch" ? TOUCH_HIT_RADIUS : HIT_RADIUS;
    const left = glyph.strokes.filter((s) => !g.ids.has(s.id));
    const hit = hitStroke(left, toFont(view, at), radius / view.scale);
    if (!hit) return;
    g.ids.add(hit.id);
    this.#paint();
  }

  /** A second finger turns a touch that has barely moved into pinch zoom. */
  #tryPinch(
    ev: PointerInput,
    at: Point,
    g: Gesture & { pointerId: number; pointerType: string },
  ): boolean {
    if (ev.pointerType !== "touch" || g.pointerType !== "touch") return false;
    let first: Point;
    if (g.kind === "pan") first = g.last;
    else if (g.kind === "draw") {
      const { view } = this.#state;
      const points = g.capture.samples.map((s) => ({
        x: view.tx + s.x * view.scale,
        y: view.ty - s.y * view.scale,
      }));
      const [start] = points;
      if (!start || points.some((p) => distance(p, start) > PINCH_SLOP)) return false;
      first = points.at(-1) ?? start;
    } else return false;
    const { pointerId, pointerType } = g;
    this.#gesture = {
      kind: "pinch",
      pointerId,
      pointerType,
      other: ev.pointerId,
      a: first,
      b: at,
    };
    this.#paint();
    return true;
  }

  #movePinch(
    g: Extract<Gesture, { kind: "pinch" }> & { pointerId: number },
    ev: PointerInput,
    at: Point,
  ): void {
    const { a, b } = g;
    if (ev.pointerId === g.pointerId) g.a = at;
    else if (ev.pointerId === g.other) g.b = at;
    else return;
    const from = middle(a, b);
    const to = middle(g.a, g.b);
    this.zoom(Math.max(1, distance(g.a, g.b)) / Math.max(1, distance(a, b)), from);
    this.pan(to.x - from.x, to.y - from.y);
  }

  #finish(): void {
    const g = this.#gesture;
    this.#gesture = undefined;
    if (g?.kind === "draw") {
      const stroke: Stroke = {
        id: this.#newId(),
        samples: g.capture.samples,
        centerline: fitCenterline(g.capture.samples),
        nib: g.nib,
        edited: false,
      };
      this.#commit("Draw stroke", { strokes: [...this.#state.glyph.strokes, stroke] });
    } else if (g?.kind === "erase" && g.ids.size > 0) this.#erase(g.ids);
    else if (g?.kind === "drag" && g.preview) this.#commit(DRAG_LABELS[g.target.kind], g.preview);
    this.#paint();
  }

  #abandon(): void {
    this.#gesture = undefined;
    this.#paint();
  }

  #erase(ids: ReadonlySet<string>): void {
    this.#commit(ids.size > 1 ? "Erase strokes" : "Erase stroke", {
      strokes: this.#state.glyph.strokes.filter((s) => !ids.has(s.id)),
    });
  }

  #replaceStroke(label: string, stroke: Stroke, mergeKey?: string): void {
    const strokes = this.#state.glyph.strokes.map((s) => (s.id === stroke.id ? stroke : s));
    this.#commit(label, { strokes }, mergeKey);
  }

  #commit(label: string, change: Partial<GlyphContent>, mergeKey?: string): void {
    this.#document.apply(label, change, mergeKey);
    this.#committed();
  }

  #committed(): void {
    const next = this.#fromDocument();
    // Undo or erase may have removed what was selected.
    let { selection, anchor } = this.#state;
    const stroke = next.glyph.strokes.find((s) => s.id === selection?.strokeId);
    if (!stroke) selection = undefined;
    if (anchor !== undefined && !next.glyph.anchors[anchor]) anchor = undefined;
    this.#update({ ...next, selection, anchor });
    this.onCommit?.(next.glyph);
  }

  #fromDocument(): Pick<EditorState, "glyph" | "undoLabel" | "redoLabel"> {
    const d = this.#document;
    return { glyph: d.glyph, undoLabel: d.undoLabel, redoLabel: d.redoLabel };
  }

  #update(change: Partial<EditorState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
    this.#paint();
  }

  #paint(): void {
    for (const listener of this.#paintListeners) listener();
  }

  #read(ev: PointerInput): void {
    const times = this.#eventTimes;
    times.push(ev.timeStamp);
    while (times[0] !== undefined && ev.timeStamp - times[0] > 1000) times.shift();
    const span = ev.timeStamp - (times[0] ?? ev.timeStamp);
    this.#readings = {
      pointerType: ev.pointerType,
      pressure: ev.pressure,
      tiltX: ev.tiltX,
      tiltY: ev.tiltY,
      coalesced: expandCoalesced(ev).length,
      eventRate: span > 0 ? ((times.length - 1) * 1000) / span : 0,
    };
  }
}

const DRAG_LABELS: Record<DragTarget["kind"], string> = {
  stroke: "Move stroke",
  node: "Move point",
  handle: "Move handle",
  anchor: "Move anchor",
  advance: "Change advance",
};

const local = (ev: PointerInput, origin: Point): Point => ({
  x: ev.clientX - origin.x,
  y: ev.clientY - origin.y,
});

const owns = (g: Gesture & { pointerId: number }, id: number) =>
  g.pointerId === id || (g.kind === "pinch" && g.other === id);

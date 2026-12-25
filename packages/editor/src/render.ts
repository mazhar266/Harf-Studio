import type { GlyphRecord, NibParams, Outline, Point, Sample, Stroke } from "@harf/domain";
import { centerlineToSvgPath, expandGlyph, expandStroke, outlineToSvgPath } from "@harf/geometry";
import { nodesOf, type HandleRef } from "./centerline.ts";
import type { Guides } from "./guides.ts";
import { toScreen, type Size, type View } from "./view.ts";

export type ViewMode = "ink" | "outline" | "centerline";

export interface Theme {
  /** Area outside the glyph's advance. */
  desk: string;
  /** Area between the origin and the advance. */
  sheet: string;
  ink: string;
  inkPale: string;
  guide: string;
  guideStrong: string;
  label: string;
  accent: string;
  danger: string;
}

export interface Selection {
  strokeId: string;
  node?: number;
  handle?: HandleRef;
}

export interface Scene {
  glyph: GlyphRecord;
  guides: Guides;
  view: View;
  mode: ViewMode;
  selection: Selection | undefined;
  /** Nodes, handles and anchors are drawn as grab targets. */
  editing: boolean;
  anchor: number | undefined;
}

// Derived geometry, keyed by the immutable stroke (or stroke list) it came from.
const strokeInk = new WeakMap<Stroke, Path2D>();
const glyphOutlines = new WeakMap<readonly Stroke[], ReturnType<typeof expandGlyph>>();
const outlinePaths = new WeakMap<Outline, Path2D>();

function inkOf(stroke: Stroke): Path2D {
  let path = strokeInk.get(stroke);
  if (!path) {
    path = new Path2D(outlineToSvgPath(expandStroke(stroke.centerline, stroke.nib).outline));
    strokeInk.set(stroke, path);
  }
  return path;
}

/** `expandGlyph`, computed once per stroke list. */
export function glyphOutline(strokes: Stroke[]): ReturnType<typeof expandGlyph> {
  let result = glyphOutlines.get(strokes);
  if (!result) {
    result = expandGlyph(strokes);
    glyphOutlines.set(strokes, result);
  }
  return result;
}

function outlinePath(outline: Outline): Path2D {
  let path = outlinePaths.get(outline);
  if (!path) {
    path = new Path2D(outlineToSvgPath(outline));
    outlinePaths.set(outline, path);
  }
  return path;
}

function useFontUnits(ctx: CanvasRenderingContext2D, view: View, dpr: number): void {
  const s = view.scale * dpr;
  ctx.setTransform(s, 0, 0, -s, view.tx * dpr, view.ty * dpr);
}

function line(ctx: CanvasRenderingContext2D, a: Point, b: Point): void {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

function drawGuides(ctx: CanvasRenderingContext2D, scene: Scene, size: Size, theme: Theme): void {
  const { view, guides, glyph } = scene;
  const crisp = (v: number) => Math.round(v) + 0.5;
  const left = toScreen(view, { x: 0, y: 0 });
  const right = toScreen(view, { x: glyph.metrics.advanceWidth, y: 0 });

  ctx.fillStyle = theme.sheet;
  ctx.fillRect(left.x, 0, right.x - left.x, size.height);

  ctx.lineWidth = 1;
  ctx.font = "11px system-ui, sans-serif";
  ctx.textBaseline = "bottom";
  // Beside the sheet where there is room, or else just inside it, clear of the tools.
  const outside = left.x >= 146;
  ctx.textAlign = outside ? "right" : "left";
  const labelX = outside ? Math.min(size.width - 10, left.x - 6) : Math.max(76, left.x + 6);
  for (const [name, y] of [
    ["Ascender", guides.ascender],
    ["Baseline", 0],
    ["Descender", guides.descender],
  ] as const) {
    const sy = crisp(toScreen(view, { x: 0, y }).y);
    ctx.strokeStyle = y === 0 ? theme.guideStrong : theme.guide;
    line(ctx, { x: 0, y: sy }, { x: size.width, y: sy });
    ctx.fillStyle = theme.label;
    ctx.fillText(name, labelX, sy - 3);
  }

  ctx.strokeStyle = theme.guideStrong;
  for (const x of [left.x, right.x])
    line(ctx, { x: crisp(x), y: 0 }, { x: crisp(x), y: size.height });
  ctx.fillStyle = theme.label;
  ctx.textBaseline = "top";
  // The labels sit outside the sheet, so they never collide with each other.
  ctx.textAlign = "right";
  ctx.fillText("Origin", left.x - 6, 10);
  ctx.textAlign = "left";
  ctx.fillText(`Advance ${Math.round(glyph.metrics.advanceWidth)}`, right.x + 6, 10);
}

function drawArtwork(ctx: CanvasRenderingContext2D, scene: Scene, theme: Theme, dpr: number): void {
  const { glyph, view, mode } = scene;
  useFontUnits(ctx, view, dpr);
  const hairline = 1.5 / view.scale;
  if (mode === "outline") {
    const { outline } = glyphOutline(glyph.strokes);
    const path = outlinePath(outline);
    ctx.fillStyle = theme.inkPale;
    ctx.fill(path);
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = hairline;
    ctx.stroke(path);
    return;
  }
  ctx.fillStyle = mode === "ink" ? theme.ink : theme.inkPale;
  for (const stroke of glyph.strokes) ctx.fill(inkOf(stroke));
  if (mode === "centerline") {
    ctx.strokeStyle = theme.ink;
    ctx.lineCap = "round";
    ctx.lineWidth = hairline;
    for (const stroke of glyph.strokes) {
      ctx.stroke(new Path2D(centerlineToSvgPath(stroke.centerline)));
    }
  }
}

function drawSelection(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  theme: Theme,
  dpr: number,
): void {
  const { view, selection, glyph } = scene;
  const stroke = glyph.strokes.find((s) => s.id === selection?.strokeId);
  if (!selection || !stroke) return;

  useFontUnits(ctx, view, dpr);
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 1.5 / view.scale;
  ctx.stroke(new Path2D(centerlineToSvgPath(stroke.centerline)));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.lineWidth = 1;
  const dot = (p: Point, r: number, active: boolean) => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = active ? theme.accent : theme.sheet;
    ctx.fill();
    ctx.stroke();
  };
  stroke.centerline.segments.forEach((s, segment) => {
    for (const which of ["p1", "p2"] as const) {
      const from = toScreen(view, which === "p1" ? s.p0 : s.p3);
      const to = toScreen(view, s[which]);
      if (Math.hypot(from.x - to.x, from.y - to.y) < 1) continue;
      line(ctx, from, to);
      const h = selection.handle;
      dot(to, 3.5, h?.segment === segment && h.which === which);
    }
  });
  ctx.lineWidth = 1.5;
  nodesOf(stroke.centerline).forEach((p, i) => {
    const c = toScreen(view, p);
    const active = selection.node === i;
    const r = active ? 5 : 4;
    ctx.fillStyle = active ? theme.accent : theme.sheet;
    ctx.fillRect(c.x - r, c.y - r, 2 * r, 2 * r);
    ctx.strokeRect(c.x - r, c.y - r, 2 * r, 2 * r);
  });
}

function drawAnchors(ctx: CanvasRenderingContext2D, scene: Scene, theme: Theme): void {
  ctx.font = "11px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.lineWidth = 1.5;
  scene.glyph.anchors.forEach((anchor, i) => {
    const p = toScreen(scene.view, anchor);
    const r = 5;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - r);
    ctx.lineTo(p.x + r, p.y);
    ctx.lineTo(p.x, p.y + r);
    ctx.lineTo(p.x - r, p.y);
    ctx.closePath();
    ctx.fillStyle = scene.anchor === i ? theme.danger : theme.sheet;
    ctx.strokeStyle = theme.danger;
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.danger;
    ctx.fillText(anchor.name, p.x + 9, p.y);
  });
}

/** Draw everything except the stroke in progress. */
export function renderScene(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  size: Size,
  dpr: number,
  theme: Theme,
): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = theme.desk;
  ctx.fillRect(0, 0, size.width, size.height);
  drawGuides(ctx, scene, size, theme);
  drawArtwork(ctx, scene, theme, dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (scene.editing) {
    drawSelection(ctx, scene, theme, dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  drawAnchors(ctx, scene, theme);
}

/** The stroke in progress: raw samples with a round pen, with no fitting involved. */
export class LivePath {
  #path: Path2D | undefined;
  #drawn = 0;

  render(
    ctx: CanvasRenderingContext2D,
    samples: readonly Sample[],
    nib: NibParams,
    view: View,
    dpr: number,
    color: string,
  ): void {
    const path = (this.#path ??= new Path2D());
    for (; this.#drawn < samples.length; this.#drawn++) {
      const s = samples[this.#drawn];
      if (!s) break;
      if (this.#drawn === 0) {
        path.moveTo(s.x, s.y);
        // A zero-length line still shows its round caps, so a dot appears at once.
        path.lineTo(s.x, s.y);
      } else path.lineTo(s.x, s.y);
    }
    useFontUnits(ctx, view, dpr);
    ctx.strokeStyle = color;
    ctx.lineWidth = nib.width;
    ctx.lineCap = nib.cap;
    ctx.lineJoin = nib.join;
    ctx.stroke(path);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}

import { expect, test, vi } from "vitest";
import { nodesOf, toFont, toScreen } from "../src/index.ts";
import { createEditor, drag, emptyGlyph, ORIGIN, pointer, wait } from "./helpers.ts";

const strokes = (e: ReturnType<typeof createEditor>) => e.getState().glyph.strokes;
const LINE: [number, number][] = [
  [600, 300],
  [550, 300],
  [500, 300],
  [450, 300],
  [400, 300],
];

test("a pen stroke stores every coalesced sample in font units", () => {
  const e = createEditor();
  const { view } = e.getState();
  e.pointerDown(pointer(500, 200, { pressure: 0.1 }), ORIGIN);
  const batch = [510, 520, 530].map((x) => pointer(x, 210, { pressure: x / 1000 }));
  e.pointerMove({ ...batch[2]!, getCoalescedEvents: () => batch }, ORIGIN);
  e.pointerUp(pointer(530, 210, { pressure: 0 }), ORIGIN);

  const { samples, edited, nib } = strokes(e)[0]!;
  expect(samples).toHaveLength(4);
  expect(samples.map((s) => s.pressure)).toEqual([0.1, 0.51, 0.52, 0.53]);
  expect(samples.map((s) => s.t)).toEqual([0, 5, 10, 15]);
  expect(samples[1]).toMatchObject({
    ...toFont(view, { x: 510, y: 210 }),
    tiltX: 10,
    tiltY: -5,
  });
  expect(edited).toBe(false);
  expect(nib.width).toBe(80);
});

test("an event without coalesced samples still counts", () => {
  const e = createEditor();
  e.pointerDown(pointer(500, 200), ORIGIN);
  e.pointerMove({ ...pointer(520, 200), getCoalescedEvents: () => [] }, ORIGIN);
  e.pointerUp(pointer(540, 200), ORIGIN);
  expect(strokes(e)[0]!.samples).toHaveLength(3);
});

test("pressure does not change the stroke's shape", () => {
  const [a, b] = [0.1, 0.9].map((pressure) => {
    const e = createEditor();
    drag(e, LINE, { pressure });
    return strokes(e)[0]!;
  });
  expect(a!.centerline).toEqual(b!.centerline);
  expect(a!.nib).toEqual(b!.nib);
});

test("zooming in the middle of a stroke keeps the pen on the same font point", () => {
  const e = createEditor();
  e.pointerDown(pointer(500, 300), ORIGIN);
  e.zoom(2, { x: 500, y: 300 });
  e.pointerMove(pointer(500, 300), ORIGIN);
  e.pointerUp(pointer(500, 300), ORIGIN);
  const [first, last] = strokes(e)[0]!.samples;
  expect(last!.x).toBeCloseTo(first!.x);
  expect(last!.y).toBeCloseTo(first!.y);
});

test("a cancelled stroke is dropped, reported, and leaves the editor ready", () => {
  const e = createEditor();
  e.onNotice = vi.fn();
  e.pointerDown(pointer(500, 200), ORIGIN);
  e.pointerMove(pointer(520, 200), ORIGIN);
  e.pointerCancel(1);
  expect(strokes(e)).toHaveLength(0);
  expect(e.onNotice).toHaveBeenCalledOnce();
  expect(e.busy).toBe(false);
  drag(e, LINE);
  expect(strokes(e)).toHaveLength(1);
});

test("lost capture keeps the stroke once, and is ignored after a normal up", () => {
  const e = createEditor();
  e.pointerDown(pointer(500, 200), ORIGIN);
  e.pointerMove(pointer(520, 200), ORIGIN);
  e.pointerLost(1);
  e.pointerUp(pointer(520, 200), ORIGIN);
  expect(strokes(e)).toHaveLength(1);
  drag(e, LINE);
  e.pointerLost(1);
  expect(strokes(e)).toHaveLength(2);
});

test("other pointers neither draw nor end the pen's stroke", () => {
  const e = createEditor();
  const palm = { pointerId: 2, pointerType: "touch" };
  e.pointerDown(pointer(600, 300), ORIGIN);
  expect(e.pointerDown(pointer(700, 600, palm), ORIGIN)).toBe(false);
  e.pointerMove(pointer(710, 610, palm), ORIGIN);
  e.pointerUp(pointer(710, 610, palm), ORIGIN);
  e.pointerCancel(2);
  e.pointerMove(pointer(500, 300), ORIGIN);
  e.pointerUp(pointer(500, 300), ORIGIN);
  expect(strokes(e)).toHaveLength(1);
  expect(strokes(e)[0]!.samples).toHaveLength(2);
  expect(e.pointerDown(pointer(1, 1, { isPrimary: false }), ORIGIN)).toBe(false);
  expect(e.pointerDown(pointer(1, 1, { button: 2 }), ORIGIN)).toBe(false);
});

test("a pen takes over from a resting palm, and touch pans from then on", () => {
  const e = createEditor();
  const touch = { pointerId: 2, pointerType: "touch" };
  e.pointerDown(pointer(700, 600, touch), ORIGIN);
  drag(e, LINE);
  e.pointerUp(pointer(700, 600, touch), ORIGIN);
  expect(strokes(e)).toHaveLength(1);
  const { tx } = e.getState().view;
  drag(e, LINE, touch);
  expect(e.getState().view.tx).toBe(tx); // a palm settling between strokes
  wait(600);
  drag(e, LINE, touch);
  expect(strokes(e)).toHaveLength(1);
  expect(e.getState().view.tx).toBeCloseTo(tx - 200);
});

test("a palm landing after the pen has only hovered leaves no ink", () => {
  const e = createEditor();
  e.pointerMove(pointer(600, 300, { buttons: 0 }), ORIGIN);
  drag(e, LINE, { pointerId: 2, pointerType: "touch" });
  wait(600);
  drag(e, LINE, { pointerId: 2, pointerType: "touch" });
  expect(strokes(e)).toHaveLength(0);
});

test("two fingers zoom without leaving a mark", () => {
  const e = createEditor();
  const a = { pointerId: 1, pointerType: "touch" };
  const b = { pointerId: 2, pointerType: "touch", isPrimary: false };
  const { scale } = e.getState().view;
  e.pointerDown(pointer(400, 400, a), ORIGIN);
  expect(e.pointerDown(pointer(500, 400, b), ORIGIN)).toBe(true);
  e.pointerMove(pointer(600, 400, b), ORIGIN);
  e.pointerUp(pointer(600, 400, b), ORIGIN);
  e.pointerUp(pointer(400, 400, a), ORIGIN);
  expect(e.getState().view.scale).toBeCloseTo(scale * 2);
  expect(strokes(e)).toHaveLength(0);
  expect(e.busy).toBe(false);
});

test("one erase gesture removes every stroke it touches as one undo step", () => {
  const e = createEditor();
  drag(e, LINE);
  drag(
    e,
    LINE.map(([x, y]) => [x, y + 120]),
  );
  drag(
    e,
    LINE.map(([x, y]) => [x, y + 300]),
  );
  const before = strokes(e);
  e.setTool("erase");
  drag(e, [
    [500, 300],
    [500, 420],
  ]);
  expect(strokes(e)).toEqual([before[2]]);
  e.undo();
  expect(strokes(e)).toEqual(before);
});

test("dragging a stroke or a node marks it edited and leaves raw samples alone", () => {
  const e = createEditor();
  drag(e, LINE);
  const original = strokes(e)[0]!;
  const { scale } = e.getState().view;
  e.setTool("select");
  drag(e, [
    [500, 300],
    [500, 250],
  ]);
  let moved = strokes(e)[0]!;
  expect(moved.centerline.segments[0]!.p0.y).toBeCloseTo(
    original.centerline.segments[0]!.p0.y + 50 / scale,
  );
  expect(moved.samples).toBe(original.samples);
  expect(moved.edited).toBe(true);

  const node = nodesOf(moved.centerline)[0]!;
  const at = toScreen(e.getState().view, node);
  drag(e, [
    [at.x + 2, at.y],
    [at.x + 32, at.y],
  ]);
  moved = strokes(e)[0]!;
  expect(e.getState().selection).toEqual({ strokeId: "s1", node: 0 });
  expect(nodesOf(moved.centerline)[0]!.x).toBeCloseTo(node.x + 30 / scale);
  e.undo();
  e.undo();
  expect(strokes(e)[0]).toBe(original);
});

test("a click selects without moving anything", () => {
  const e = createEditor();
  drag(e, LINE);
  const { revision } = e.getState().glyph;
  e.setTool("select");
  drag(e, [
    [500, 300],
    [501, 300],
  ]);
  expect(e.selectedStroke?.id).toBe("s1");
  expect(e.getState().glyph.revision).toBe(revision);
});

test("nib width applies to the selection, or else only to later strokes", () => {
  const e = createEditor();
  drag(e, LINE);
  e.setNibWidth(60);
  expect(strokes(e)[0]!.nib.width).toBe(80);
  e.select({ strokeId: "s1" });
  e.setNibWidth(40);
  expect(strokes(e)[0]!.nib.width).toBe(40);
  expect(e.getState().nib.width).toBe(60);
  e.undo();
  expect(strokes(e)[0]!.nib.width).toBe(80);
});

test("view changes, resizing and tools never touch the glyph", () => {
  const e = createEditor();
  drag(e, LINE);
  const { glyph } = e.getState();
  e.zoom(3);
  e.pan(40, -20);
  e.resize({ width: 640, height: 480 });
  e.fit();
  e.setTool("pan");
  drag(e, LINE);
  expect(e.getState().glyph).toBe(glyph);
});

test("each glyph keeps its own undo history", () => {
  const e = createEditor();
  drag(e, LINE);
  const first = e.getState().glyph;
  e.openGlyph(emptyGlyph("dot"));
  expect(e.getState().undoLabel).toBeUndefined();
  e.undo();
  e.openGlyph(first);
  expect(strokes(e)).toHaveLength(1);
  e.undo();
  expect(strokes(e)).toHaveLength(0);
});

test("anchors and the advance can be dragged; undo during a gesture is ignored", () => {
  const e = createEditor();
  e.setAnchors("Add anchor", [{ name: "top", x: 200, y: 500 }]);
  e.setTool("select");
  const { view } = e.getState();
  const a = toScreen(view, { x: 200, y: 500 });
  e.pointerDown(pointer(a.x, a.y), ORIGIN);
  e.undo();
  e.pointerMove(pointer(a.x + 100 * view.scale, a.y), ORIGIN);
  e.pointerUp(pointer(a.x + 100 * view.scale, a.y), ORIGIN);
  expect(e.getState().glyph.anchors).toEqual([{ name: "top", x: 300, y: 500 }]);
  const edge = toScreen(view, { x: 500, y: 100 });
  drag(e, [
    [edge.x, edge.y],
    [edge.x + 50 * view.scale, edge.y],
  ]);
  expect(e.getState().glyph.metrics.advanceWidth).toBe(550);
});

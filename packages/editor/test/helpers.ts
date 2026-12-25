import type { GlyphRecord } from "@harf/domain";
import { Editor, type PointerInput } from "../src/index.ts";

export const ORIGIN = { x: 100, y: 50 };

export function emptyGlyph(name = "alef-isolated"): GlyphRecord {
  return {
    schemaVersion: 1,
    glyphKey: `synthetic:${name}`,
    strokes: [],
    metrics: { advanceWidth: 500 },
    anchors: [],
    status: "not_started",
    revision: 0,
  };
}

export function createEditor(glyph = emptyGlyph()): Editor {
  let n = 0;
  const editor = new Editor({
    glyph,
    guides: { ascender: 800, descender: -400 },
    nib: { width: 80, cap: "round", join: "round" },
    newId: () => `s${++n}`,
  });
  editor.resize({ width: 1000, height: 800 });
  return editor;
}

let clock = 1000;
/** Let time pass between events. */
export function wait(ms: number): void {
  clock += ms;
}

export function pointer(x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput {
  return {
    pointerId: 1,
    pointerType: "pen",
    isPrimary: true,
    button: 0,
    buttons: 1,
    clientX: x + ORIGIN.x,
    clientY: y + ORIGIN.y,
    pressure: 0.5,
    tiltX: 10,
    tiltY: -5,
    timeStamp: (clock += 5),
    altKey: false,
    ...extra,
  };
}

/** Points are canvas pixels. */
export function drag(
  editor: Editor,
  points: [number, number][],
  extra: Partial<PointerInput> = {},
): void {
  const [first, ...rest] = points;
  if (!first) return;
  editor.pointerDown(pointer(...first, extra), ORIGIN);
  for (const p of rest) editor.pointerMove(pointer(...p, extra), ORIGIN);
  editor.pointerUp(pointer(...(points.at(-1) ?? first), extra), ORIGIN);
}

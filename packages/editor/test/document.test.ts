import { expect, test } from "vitest";
import { GlyphDocument } from "../src/index.ts";
import { emptyGlyph } from "./helpers.ts";

const width = (d: GlyphDocument) => d.glyph.metrics.advanceWidth;
const set = (d: GlyphDocument, advanceWidth: number, key?: string) =>
  d.apply("Change advance", { metrics: { advanceWidth } }, key);

test("undo and redo restore the same content while the revision keeps rising", () => {
  const d = new GlyphDocument(emptyGlyph());
  const { strokes, metrics } = d.glyph;
  set(d, 600);
  set(d, 700);
  d.undo();
  d.undo();
  expect(d.glyph.metrics).toBe(metrics);
  expect(d.glyph.strokes).toBe(strokes);
  expect(d.undo()).toBe(false);
  d.redo();
  d.redo();
  expect(width(d)).toBe(700);
  expect(d.redo()).toBe(false);
  expect(d.glyph.revision).toBe(6);
});

test("a new change clears redo", () => {
  const d = new GlyphDocument(emptyGlyph());
  set(d, 600);
  d.undo();
  set(d, 650);
  expect(d.redoLabel).toBeUndefined();
});

test("changes with one merge key undo together, and never merge across an undo", () => {
  const d = new GlyphDocument(emptyGlyph());
  set(d, 6, "typing");
  set(d, 60, "typing");
  set(d, 600, "typing");
  set(d, 700, "again");
  d.undo();
  expect(width(d)).toBe(600);
  set(d, 610, "typing");
  d.undo();
  expect(width(d)).toBe(600);
  d.undo();
  expect(width(d)).toBe(500);
});

test("changing approved artwork withdraws the approval, and undo does not restore it", () => {
  const d = new GlyphDocument({ ...emptyGlyph(), status: "approved" });
  set(d, 600);
  expect(d.glyph.status).toBe("needs_review");
  d.undo();
  expect(d.glyph.status).toBe("needs_review");
});

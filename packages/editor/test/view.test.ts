import * as fc from "fast-check";
import { expect, test } from "vitest";
import {
  fitView,
  limitView,
  MAX_SCALE,
  MIN_SCALE,
  toFont,
  toScreen,
  zoomAt,
} from "../src/index.ts";

const num = (min: number, max: number) => fc.double({ min, max, noNaN: true });
const point = fc.record({ x: num(-5000, 5000), y: num(-5000, 5000) });
const view = fc.record({
  scale: num(MIN_SCALE, MAX_SCALE),
  tx: num(-4000, 4000),
  ty: num(-4000, 4000),
});

test("font to screen and back returns the same point", async () => {
  await fc.assert(
    fc.property(view, point, (v, p) => {
      const q = toFont(v, toScreen(v, p));
      expect(q.x).toBeCloseTo(p.x, 6);
      expect(q.y).toBeCloseTo(p.y, 6);
    }),
  );
});

test("Y points up in font units and down on screen", () => {
  const v = { scale: 2, tx: 10, ty: 100 };
  expect(toScreen(v, { x: 5, y: 20 })).toEqual({ x: 20, y: 60 });
});

test("zooming keeps the point under the cursor and stays within limits", async () => {
  await fc.assert(
    fc.property(view, point, num(0.01, 100), (v, at, factor) => {
      const next = zoomAt(v, at, factor);
      expect(next.scale).toBeGreaterThanOrEqual(MIN_SCALE);
      expect(next.scale).toBeLessThanOrEqual(MAX_SCALE);
      const back = toScreen(next, toFont(v, at));
      expect(back.x).toBeCloseTo(at.x, 4);
      expect(back.y).toBeCloseTo(at.y, 4);
    }),
  );
});

test("fit centres the frame and shows all of it", () => {
  const size = { width: 900, height: 600 };
  const v = fitView({ minX: -100, minY: -400, maxX: 700, maxY: 800 }, size, 40);
  const a = toScreen(v, { x: -100, y: 800 });
  const b = toScreen(v, { x: 700, y: -400 });
  expect(a.y).toBeCloseTo(40);
  expect(b.y).toBeCloseTo(560);
  expect(a.x + b.x).toBeCloseTo(900);
  expect(a.x).toBeGreaterThanOrEqual(40);
});

test("the view cannot leave the coordinates a project can store", () => {
  const v = limitView({ scale: 0.02, tx: 1e9, ty: -1e9 });
  const corner = toFont(v, { x: 4000, y: 4000 });
  expect(Math.abs(corner.x)).toBeLessThan(1_000_000);
  expect(Math.abs(corner.y)).toBeLessThan(1_000_000);
});

import type { CubicSegment, Point } from "@harf/domain";

export const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
export const mul = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;
export const cross = (a: Point, b: Point): number => a.x * b.y - a.y * b.x;
export const len = (a: Point): number => Math.sqrt(a.x * a.x + a.y * a.y);
export const dist = (a: Point, b: Point): number => len(sub(a, b));
export const lerp = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
/** Unit left-hand normal of a unit tangent (Y up). */
export const leftOf = (t: Point): Point => ({ x: -t.y, y: t.x });

/** Coordinates beyond this are treated as corrupt input, not as artwork. */
export const MAX_COORDINATE = 1e6;
export const isUsable = (p: Point): boolean =>
  Math.abs(p.x) <= MAX_COORDINATE && Math.abs(p.y) <= MAX_COORDINATE;
export const segmentIsUsable = (s: CubicSegment): boolean =>
  isUsable(s.p0) && isUsable(s.p1) && isUsable(s.p2) && isUsable(s.p3);

export function lineSegment(a: Point, b: Point): CubicSegment {
  return { p0: { ...a }, p1: lerp(a, b, 1 / 3), p2: lerp(a, b, 2 / 3), p3: { ...b } };
}

export function pointAt(s: CubicSegment, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * s.p0.x + b * s.p1.x + c * s.p2.x + d * s.p3.x,
    y: a * s.p0.y + b * s.p1.y + c * s.p2.y + d * s.p3.y,
  };
}

export function derivativeAt(s: CubicSegment, t: number): Point {
  const u = 1 - t;
  const a = 3 * u * u;
  const b = 6 * u * t;
  const c = 3 * t * t;
  return {
    x: a * (s.p1.x - s.p0.x) + b * (s.p2.x - s.p1.x) + c * (s.p3.x - s.p2.x),
    y: a * (s.p1.y - s.p0.y) + b * (s.p2.y - s.p1.y) + c * (s.p3.y - s.p2.y),
  };
}

export function secondDerivativeAt(s: CubicSegment, t: number): Point {
  const a = 6 * (1 - t);
  const b = 6 * t;
  return {
    x: a * (s.p2.x - 2 * s.p1.x + s.p0.x) + b * (s.p3.x - 2 * s.p2.x + s.p1.x),
    y: a * (s.p2.y - 2 * s.p1.y + s.p0.y) + b * (s.p3.y - 2 * s.p2.y + s.p1.y),
  };
}

export function splitAt(s: CubicSegment, t: number): [CubicSegment, CubicSegment] {
  const a = lerp(s.p0, s.p1, t);
  const b = lerp(s.p1, s.p2, t);
  const c = lerp(s.p2, s.p3, t);
  const d = lerp(a, b, t);
  const e = lerp(b, c, t);
  const m = lerp(d, e, t);
  return [
    { p0: s.p0, p1: a, p2: d, p3: m },
    { p0: m, p1: e, p2: c, p3: s.p3 },
  ];
}

export const reversed = (s: CubicSegment): CubicSegment => ({
  p0: s.p3,
  p1: s.p2,
  p2: s.p1,
  p3: s.p0,
});

/** The part of the curve from ta to tb; ta > tb gives the reversed curve. */
export function subSegment(s: CubicSegment, ta: number, tb: number): CubicSegment {
  if (ta > tb) return reversed(subSegment(s, tb, ta));
  const right = ta <= 0 ? s : splitAt(s, ta)[1];
  if (tb >= 1) return right;
  return splitAt(right, ta >= 1 ? 1 : (tb - ta) / (1 - ta))[0];
}

/** Number of uniform parameter steps that keep chords within `tolerance` (Wang's bound). */
export function flattenSteps(s: CubicSegment, tolerance: number, limit = 256): number {
  const a = len(sub(add(s.p0, s.p2), mul(s.p1, 2)));
  const b = len(sub(add(s.p1, s.p3), mul(s.p2, 2)));
  const steps = Math.ceil(Math.sqrt((0.75 * Math.max(a, b)) / tolerance));
  return Math.min(limit, Math.max(1, steps));
}

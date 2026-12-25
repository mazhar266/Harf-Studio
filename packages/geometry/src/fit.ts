import type { Centerline, CubicSegment, Point, Sample } from "@harf/domain";
import {
  add,
  cross,
  derivativeAt,
  dist,
  dot,
  isUsable,
  len,
  lerp,
  lineSegment,
  mul,
  pointAt,
  secondDerivativeAt,
  sub,
} from "./cubic.ts";

export interface FitOptions {
  /** Largest allowed distance from a sample to the centerline, in font units. */
  tolerance?: number;
}

export interface FitResult {
  centerline: Centerline;
  /** Measured largest distance from any used sample to the centerline. */
  maxError: number;
  /** Positions kept as sharp corners. */
  corners: Point[];
  /** Samples that are not finite, or absurdly far away, and could not be used. */
  ignoredSamples: number;
}

export const DEFAULT_FIT_TOLERANCE = 2;

/** Turning over the corner window above which a point is a corner. */
const CORNER_ANGLE = (55 * Math.PI) / 180;
const HIT_STEPS = 16;

/**
 * Settings per attempt, as fractions of the tolerance. Jitter is averaged out for
 * the shape of the curve, while the fit is always judged against the real samples.
 */
const ATTEMPTS = [
  { spacing: 0.3, window: 6, smoothing: 0.8, fit: 0.9 },
  { spacing: 0.1, window: 3, smoothing: 0.5, fit: 0.85 },
  { spacing: 0, window: 0, smoothing: 0, fit: 0.9 },
] as const;

const angleBetween = (a: Point, b: Point): number => Math.atan2(cross(a, b), dot(a, b));

/** Drop points closer than `spacing` to the previous one; both ends are kept. */
function thin(points: Point[], spacing: number): Point[] {
  const out = [points[0]!];
  for (const p of points) if (dist(p, out[out.length - 1]!) > spacing) out.push(p);
  const last = points[points.length - 1]!;
  // The last kept point is within `spacing` of the true end, so it can stand in for it.
  if (out.length > 1) out[out.length - 1] = last;
  return out;
}

function arcLengths(points: Point[]): number[] {
  const s = [0];
  for (let i = 1; i < points.length; i++) s.push(s[i - 1]! + dist(points[i - 1]!, points[i]!));
  return s;
}

/** Signed turning at point i between chords reaching `window` back and ahead. */
function turningAt(points: Point[], s: number[], i: number, window: number): number {
  let a = i - 1;
  while (a > 0 && s[i]! - s[a]! < window) a--;
  let b = i + 1;
  while (b < points.length - 1 && s[b]! - s[i]! < window) b++;
  if (a < 0 || b >= points.length) return 0;
  return angleBetween(sub(points[i]!, points[a]!), sub(points[b]!, points[i]!));
}

function findCorners(points: Point[], s: number[], window: number): number[] {
  const n = points.length;
  const turning = points.map((_, i) => turningAt(points, s, i, window));
  const corners: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    const turn = turning[i]!;
    const size = Math.abs(turn);
    if (size < CORNER_ANGLE) continue;
    let a = i - 1;
    let isPeak = true;
    for (; a > 0 && s[i]! - s[a]! < window; a--) if (Math.abs(turning[a]!) > size) isPeak = false;
    let b = i + 1;
    for (; b < n - 1 && s[b]! - s[i]! < window; b++)
      if (Math.abs(turning[b]!) >= size) isPeak = false;
    if (!isPeak) continue;
    // Similar turning on both sides means a sparsely sampled curve, not a corner.
    const similar = (j: number): boolean => turning[j]! * Math.sign(turn) > 0.6 * size;
    if (similar(a) && similar(b)) continue;
    corners.push(i);
  }
  return corners;
}

/** Average out pen jitter. No point moves further than `limit`; ends and corners stay put. */
function smooth(
  points: Point[],
  s: number[],
  fixed: Set<number>,
  window: number,
  limit: number,
): Point[] {
  if (limit <= 0) return points;
  return points.map((p, i) => {
    if (fixed.has(i)) return p;
    let sum = { x: 0, y: 0 };
    let total = 0;
    // Mirror the reach on both sides so a curve is not dragged along itself.
    let lo = i;
    while (!fixed.has(lo) && s[i]! - s[lo - 1]! <= window) lo--;
    let hi = i;
    while (!fixed.has(hi) && s[hi + 1]! - s[i]! <= window) hi++;
    const reach = Math.min(s[i]! - s[lo]!, s[hi]! - s[i]!);
    for (let j = lo; j <= hi; j++) {
      const d = Math.abs(s[j]! - s[i]!);
      if (d > reach) continue;
      const w = 1 - (d / (window * 1.01)) ** 2;
      sum = add(sum, mul(points[j]!, w));
      total += w;
    }
    if (total <= 0) return p;
    const shift = sub(mul(sum, 1 / total), p);
    const l = len(shift);
    return l > limit ? add(p, mul(shift, limit / l)) : add(p, shift);
  });
}

/**
 * Direction of travel at points[i], from a parabola through that point fitted to
 * its neighbours within `window`. Looks only inside [low, high].
 */
function directionAt(
  points: Point[],
  s: number[],
  i: number,
  low: number,
  high: number,
  window: number,
): Point {
  let ss = 0;
  let s3 = 0;
  let s4 = 0;
  let a = { x: 0, y: 0 };
  let b = { x: 0, y: 0 };
  const use = (j: number): void => {
    const u = s[j]! - s[i]!;
    const d = sub(points[j]!, points[i]!);
    ss += u * u;
    s3 += u * u * u;
    s4 += u * u * u * u;
    a = add(a, mul(d, u));
    b = add(b, mul(d, u * u));
  };
  let count = 0;
  for (let j = i - 1; j >= low && (s[i]! - s[j]! <= window || i - j <= 1); j--, count++) use(j);
  for (
    let j = i + 1;
    j <= high && (s[j]! - s[i]! <= window || j - i <= (i === low ? 2 : 1));
    j++, count++
  )
    use(j);
  const determinant = ss * s4 - s3 * s3;
  let d =
    count >= 2 && determinant > 1e-9 * ss * s4
      ? mul(sub(mul(a, s4), mul(b, s3)), 1 / determinant)
      : a;
  if (!(len(d) > 1e-12))
    d = i > low ? sub(points[i]!, points[i - 1]!) : sub(points[i + 1]!, points[i]!);
  return mul(d, 1 / len(d));
}

function leastSquares(
  points: Point[],
  us: number[],
  first: number,
  last: number,
  t0: Point,
  t1: Point,
): CubicSegment {
  const p0 = points[first]!;
  const p3 = points[last]!;
  let c00 = 0;
  let c01 = 0;
  let c11 = 0;
  let x0 = 0;
  let x1 = 0;
  for (let i = first; i <= last; i++) {
    const u = us[i - first]!;
    const v = 1 - u;
    const b1 = 3 * u * v * v;
    const b2 = 3 * u * u * v;
    const a0 = mul(t0, b1);
    const a1 = mul(t1, -b2);
    const base = add(mul(p0, v * v * v + b1), mul(p3, u * u * u + b2));
    const r = sub(points[i]!, base);
    c00 += dot(a0, a0);
    c01 += dot(a0, a1);
    c11 += dot(a1, a1);
    x0 += dot(a0, r);
    x1 += dot(a1, r);
  }
  const determinant = c00 * c11 - c01 * c01;
  const chord = dist(p0, p3);
  let length = 0;
  for (let i = first + 1; i <= last; i++) length += dist(points[i - 1]!, points[i]!);
  let k0 = determinant > 1e-12 * c00 * c11 ? (x0 * c11 - x1 * c01) / determinant : 0;
  let k1 = determinant > 1e-12 * c00 * c11 ? (c00 * x1 - c01 * x0) / determinant : 0;
  // Handles that vanish, point backwards or overshoot the stroke would add kinks or
  // loops that nobody drew.
  const low = length * 0.05;
  if (!(k0 > low && k1 > low && k0 <= length && k1 <= length))
    k0 = k1 = (chord > 0 ? chord : length) / 3;
  return { p0, p1: add(p0, mul(t0, k0)), p2: sub(p3, mul(t1, k1)), p3 };
}

/** One Newton step towards the parameter of the curve point nearest to p. */
function closerParameter(s: CubicSegment, u: number, p: Point): number {
  const e = sub(pointAt(s, u), p);
  const d = derivativeAt(s, u);
  const slope = dot(d, d) + dot(e, secondDerivativeAt(s, u));
  if (!(slope > 0)) return u;
  return Math.min(1, Math.max(0, u - dot(e, d) / slope));
}

/** The real sample that the curve misses by most. */
function worstPoint(real: Point[], us: number[], first: number, last: number, s: CubicSegment) {
  let error = 0;
  let index = Math.floor((first + last) / 2);
  for (let i = first + 1; i < last; i++) {
    const p = real[i]!;
    const u = us[i - first]!;
    const d = Math.min(dist(pointAt(s, u), p), dist(pointAt(s, closerParameter(s, u, p)), p));
    if (d > error) {
      error = d;
      index = i;
    }
  }
  return { error, index };
}

function reparameterize(points: Point[], us: number[], first: number, s: CubicSegment): number[] {
  return us.map((u, k) =>
    k === 0 || k === us.length - 1 ? u : closerParameter(s, u, points[first + k]!),
  );
}

interface Run {
  first: number;
  last: number;
  t0: Point;
  t1: Point;
}

/** Schneider's method: fit one cubic, improve the parameters, split where it fails. */
function fitRun(
  points: Point[],
  real: Point[],
  s: number[],
  start: Run,
  tolerance: number,
  window: number,
): CubicSegment[] {
  const out: CubicSegment[] = [];
  const stack = [start];
  for (let run = stack.pop(); run; run = stack.pop()) {
    const { first, last, t0, t1 } = run;
    if (last - first === 1) {
      const a = points[first]!;
      const b = points[last]!;
      const k = dist(a, b) / 3;
      out.push({ p0: a, p1: add(a, mul(t0, k)), p2: sub(b, mul(t1, k)), p3: b });
      continue;
    }
    const total = s[last]! - s[first]!;
    let us: number[] = [];
    for (let i = first; i <= last; i++) us.push((s[i]! - s[first]!) / total);
    let curve = leastSquares(points, us, first, last, t0, t1);
    let worst = worstPoint(real, us, first, last, curve);
    for (let k = 0; k < 12 && worst.error > tolerance && worst.error < tolerance * 8; k++) {
      us = reparameterize(points, us, first, curve);
      const next = leastSquares(points, us, first, last, t0, t1);
      const nextWorst = worstPoint(real, us, first, last, next);
      const gain = worst.error - nextWorst.error;
      curve = next;
      worst = nextWorst;
      if (gain < worst.error * 0.01) break;
    }
    if (worst.error <= tolerance) {
      out.push(curve);
      continue;
    }
    const middle = directionAt(points, s, worst.index, first, last, window);
    stack.push({ first: worst.index, last, t0: middle, t1 });
    stack.push({ first, last: worst.index, t0, t1: middle });
  }
  return out;
}

/** Nearest distance from p to the curve, given points already placed along it. */
function distanceToCurve(p: Point, s: CubicSegment, line: Point[]): number {
  let best = Infinity;
  let u = 0;
  line.forEach((q, i) => {
    const d = dist(p, q);
    if (d < best) {
      best = d;
      u = i / (line.length - 1);
    }
  });
  for (let k = 0; k < 6; k++) {
    u = closerParameter(s, u, p);
    best = Math.min(best, dist(p, pointAt(s, u)));
  }
  return best;
}

function measure(points: Point[], segments: CubicSegment[]): number {
  const flat = segments.map((s) => {
    const line: Point[] = [];
    for (let i = 0; i <= HIT_STEPS; i++) line.push(pointAt(s, i / HIT_STEPS));
    return line;
  });
  let worst = 0;
  let near = 0;
  for (const p of points) {
    // Samples follow the curve in order, so start with the segment nearest the last one.
    let d = distanceToCurve(p, segments[near]!, flat[near]!);
    for (let i = 0; i < flat.length && d > worst; i++) {
      const other = distanceToCurve(p, segments[i]!, flat[i]!);
      if (other < d) {
        d = other;
        near = i;
      }
    }
    worst = Math.max(worst, d);
  }
  return worst;
}

function fitOnce(
  points: Point[],
  tolerance: number,
  closed: boolean,
  attempt: (typeof ATTEMPTS)[number],
) {
  const work = thin(points, tolerance * attempt.spacing);
  if (closed) work[work.length - 1] = work[0]!;
  const s = arcLengths(work);
  const n = work.length;
  const corners = findCorners(work, s, tolerance * 3);
  const window = tolerance * 6;
  const smoothed = smooth(
    work,
    s,
    new Set([0, n - 1, ...corners]),
    tolerance * attempt.window,
    tolerance * attempt.smoothing,
  );
  const lengths = arcLengths(smoothed);
  // Clean input moves little when smoothed and is then followed more closely.
  const shifts = work.map((p, i) => dist(p, smoothed[i]!)).sort((a, b) => a - b);
  const noise = 1.5 * shifts[Math.floor(n / 2)]!;
  const fitTolerance = Math.min(tolerance * attempt.fit, tolerance * 0.4 + noise);

  let seam: Point | undefined;
  if (closed && n > 4) {
    // Look across the start of a closed stroke by unrolling it.
    const around = [...smoothed.slice(0, -1), ...smoothed];
    const s2 = arcLengths(around);
    if (Math.abs(turningAt(around, s2, n - 1, tolerance * 3)) < CORNER_ANGLE) {
      seam = directionAt(around, s2, n - 1, 0, around.length - 1, window);
    }
  }
  const stops = [0, ...corners, n - 1];
  const segments: CubicSegment[] = [];
  for (let i = 1; i < stops.length; i++) {
    const first = stops[i - 1]!;
    const last = stops[i]!;
    const t0 =
      first === 0 && seam ? seam : directionAt(smoothed, lengths, first, first, last, window);
    const t1 = last === n - 1 && seam ? seam : endDirection(smoothed, lengths, first, last, window);
    segments.push(
      ...fitRun(smoothed, work, lengths, { first, last, t0, t1 }, fitTolerance, window),
    );
  }
  return { segments, corners: corners.map((i) => work[i]!), error: measure(points, segments) };
}

/** Direction arriving at the end of a run, found by walking it backwards. */
function endDirection(
  points: Point[],
  s: number[],
  first: number,
  last: number,
  window: number,
): Point {
  const total = s[last]!;
  const back = points.slice(first, last + 1).reverse();
  const lengths = s
    .slice(first, last + 1)
    .reverse()
    .map((v) => total - v);
  return mul(directionAt(back, lengths, 0, 0, back.length - 1, window), -1);
}

/** Closed only when the pen came back to where it started and went round something. */
function isClosed(points: Point[], tolerance: number): boolean {
  const first = points[0]!;
  if (dist(first, points[points.length - 1]!) > tolerance * 0.9) return false;
  let length = 0;
  // Swept area without sign, so that the two lobes of a figure eight do not cancel.
  let area = 0;
  for (let i = 1; i < points.length; i++) {
    length += dist(points[i - 1]!, points[i]!);
    area += Math.abs(cross(sub(points[i - 1]!, first), sub(points[i]!, first))) / 2;
  }
  return length > tolerance * 8 && area > length * tolerance;
}

/** As `fitCenterline`, with the measured error and what the fit decided. */
export function fitCenterlineDetailed(
  samples: readonly Sample[],
  options: FitOptions = {},
): FitResult {
  const wanted = options.tolerance ?? DEFAULT_FIT_TOLERANCE;
  const tolerance = Number.isFinite(wanted) ? Math.max(wanted, 0.01) : DEFAULT_FIT_TOLERANCE;
  const usable = samples.filter(isUsable);
  const ignoredSamples = samples.length - usable.length;
  const origin = usable[0];
  if (!origin)
    return {
      centerline: { segments: [], closed: false },
      maxError: 0,
      corners: [],
      ignoredSamples,
    };

  // Working relative to the first sample makes the result independent of position.
  const points = usable.map((p) => sub(p, origin));
  const place = (p: Point): Point => add(p, origin);

  let low = { x: 0, y: 0 };
  let high = { x: 0, y: 0 };
  for (const p of points) {
    low = { x: Math.min(low.x, p.x), y: Math.min(low.y, p.y) };
    high = { x: Math.max(high.x, p.x), y: Math.max(high.y, p.y) };
  }
  if (dist(low, high) <= tolerance * 2) {
    const c = place(lerp(low, high, 0.5));
    const at = (): Point => ({ ...c });
    return {
      centerline: { segments: [{ p0: at(), p1: at(), p2: at(), p3: at() }], closed: false },
      maxError: points.reduce((worst, p) => Math.max(worst, dist(place(p), c)), 0),
      corners: [],
      ignoredSamples,
    };
  }

  const closed = isClosed(points, tolerance);
  let best: ReturnType<typeof fitOnce> | undefined;
  for (const attempt of ATTEMPTS) {
    const fitted = fitOnce(points, tolerance, closed, attempt);
    if (!best || fitted.error < best.error) best = fitted;
    if (fitted.error <= tolerance) break;
  }
  if (best!.error > tolerance) {
    // Straight lines through every sample always meet the tolerance.
    const kept = thin(points, 0);
    if (closed) kept[kept.length - 1] = kept[0]!;
    const segments = kept.slice(1).map((p, i) => lineSegment(kept[i]!, p));
    best = { segments, corners: [], error: measure(points, segments) };
  }
  const segments = best!.segments.map((s) => ({
    p0: place(s.p0),
    p1: place(s.p1),
    p2: place(s.p2),
    p3: place(s.p3),
  }));
  return {
    centerline: { segments, closed },
    maxError: best!.error,
    corners: best!.corners.map(place),
    ignoredSamples,
  };
}

/**
 * Fits a smooth, editable centerline. Every usable sample lies within `tolerance`
 * (default 2 font units) of the result. The samples are never changed.
 */
export function fitCenterline(samples: readonly Sample[], options: FitOptions = {}): Centerline {
  return fitCenterlineDetailed(samples, options).centerline;
}

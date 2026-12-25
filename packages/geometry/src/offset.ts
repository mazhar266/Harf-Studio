/** Turns a centerline into positively wound loops whose union is the stroke. */
import type { Centerline, CubicSegment, NibParams, Point } from "@harf/domain";
import type { Loop, SourceCurve } from "./arrange.ts";
import {
  add,
  cross,
  derivativeAt,
  dist,
  dot,
  leftOf,
  len,
  lineSegment,
  mul,
  pointAt,
  reversed,
  secondDerivativeAt,
  splitAt,
  sub,
  subSegment,
} from "./cubic.ts";

/** Largest distance, in font units, between an emitted edge and the exact offset. */
export const OFFSET_TOLERANCE = 0.05;
/** Miter length over nib width above which a corner is bevelled (the SVG default). */
export const MITER_LIMIT = 4;
/** Shorter than this is a dot, and gaps up to this are rounding noise. */
const DOT_LENGTH = 1e-3;

export interface StrokeLoops {
  loops: Loop[];
  tightSpots: number;
  bevelledMiters: number;
  gaps: number;
}

const polygonLength = (s: CubicSegment): number =>
  dist(s.p0, s.p1) + dist(s.p1, s.p2) + dist(s.p2, s.p3);

function unit(v: Point): Point | undefined {
  const l = len(v);
  return l > 0 ? mul(v, 1 / l) : undefined;
}

function tangentAt(s: CubicSegment, t: number): Point {
  const epsilon = polygonLength(s) * 1e-7;
  const d = derivativeAt(s, t);
  if (len(d) > epsilon) return unit(d)!;
  // A zero-length handle: the direction is the limit from inside the curve.
  const candidates =
    t < 0.5
      ? [sub(s.p1, s.p0), sub(s.p2, s.p0), sub(s.p3, s.p0)]
      : [sub(s.p3, s.p2), sub(s.p3, s.p1), sub(s.p3, s.p0)];
  for (const c of candidates) if (len(c) > epsilon) return unit(c)!;
  return { x: 1, y: 0 };
}

function bisect(f: (t: number) => number, low: number, high: number): number {
  const sign = f(low) < 0;
  let a = low;
  let b = high;
  for (let i = 0; i < 50; i++) {
    const m = (a + b) / 2;
    if (f(m) < 0 === sign) a = m;
    else b = m;
  }
  return (a + b) / 2;
}

/** Parameters where the pen slows down most; curvature spikes sit there. */
function slowPoints(s: CubicSegment): number[] {
  const f = (t: number): number => dot(derivativeAt(s, t), secondDerivativeAt(s, t));
  const found: number[] = [];
  const steps = 32;
  for (let i = 0; i < steps; i++) {
    if (f(i / steps) < 0 && f((i + 1) / steps) >= 0)
      found.push(bisect(f, i / steps, (i + 1) / steps));
  }
  return found;
}

/** Cut at points where the direction reverses instantly, so they become corners. */
function splitAtCusps(s: CubicSegment): CubicSegment[] {
  const limit = polygonLength(s) * 1e-5;
  const out: CubicSegment[] = [];
  let rest = s;
  let from = 0;
  for (const t of slowPoints(s)) {
    if (t < 1e-6 || t > 1 - 1e-6 || len(derivativeAt(s, t)) > limit) continue;
    const [a, b] = splitAt(rest, (t - from) / (1 - from));
    out.push({ ...a, p2: a.p3 });
    rest = { ...b, p1: b.p0 };
    from = t;
  }
  out.push(rest);
  return out;
}

type Side = 1 | -1;

/** Negative where the offset on `side` (1 = left) runs backwards. */
function offsetSpeed(s: CubicSegment, t: number, h: number, side: Side): number {
  const d = derivativeAt(s, t);
  const speed = len(d);
  return speed * speed * speed - side * h * cross(d, secondDerivativeAt(s, t));
}

function cuspParameters(s: CubicSegment, h: number): number[] {
  const ts = new Set<number>([1e-4, 1e-3, 1e-2, 0.99, 0.999, 0.9999]);
  for (let i = 1; i < 32; i++) ts.add(i / 32);
  for (const t of slowPoints(s)) {
    for (const d of [-1e-2, -1e-3, -1e-4, 0, 1e-4, 1e-3, 1e-2]) ts.add(t + d);
  }
  const sorted = [...ts].filter((t) => t > 1e-6 && t < 1 - 1e-6).sort((a, b) => a - b);
  const found: number[] = [];
  for (const side of [1, -1] as const) {
    const f = (t: number): number => offsetSpeed(s, t, h, side);
    for (let i = 1; i < sorted.length; i++) {
      if (f(sorted[i - 1]!) < 0 !== f(sorted[i]!) < 0)
        found.push(bisect(f, sorted[i - 1]!, sorted[i]!));
    }
  }
  return found.sort((a, b) => a - b);
}

function offsetError(s: CubicSegment, q: CubicSegment, d: number): number {
  let worst = 0;
  for (let i = 1; i < 8; i++) {
    const u = i / 8;
    const p = pointAt(q, u);
    let error = dist(p, add(pointAt(s, u), mul(leftOf(tangentAt(s, u)), d)));
    let t = u;
    for (let k = 0; k < 12 && error > 0; k++) {
      const e = sub(pointAt(s, t), p);
      const d1 = derivativeAt(s, t);
      const speed = dot(d1, d1);
      const full = speed + dot(e, secondDerivativeAt(s, t));
      const slope = full > 0 ? full : speed;
      if (!(slope > 0)) break;
      const next = Math.min(1, Math.max(0, t - dot(e, d1) / slope));
      if (Math.abs(next - t) < 1e-9) break;
      t = next;
      error = Math.min(error, Math.abs(dist(pointAt(s, t), p) - Math.abs(d)));
    }
    worst = Math.max(worst, error);
  }
  return worst;
}

/** Cubics within OFFSET_TOLERANCE of the curve at signed distance d to the left. */
function offsetCurves(
  s: CubicSegment,
  d: number,
  t0: Point,
  t1: Point,
  tolerance: number,
  depth = 0,
): CubicSegment[] {
  const p0 = add(s.p0, mul(leftOf(t0), d));
  const p3 = add(s.p3, mul(leftOf(t1), d));
  const handle = (t: number): number => {
    const d1 = derivativeAt(s, t);
    const speed = len(d1);
    if (speed <= polygonLength(s) * 1e-7) return dist(p0, p3) / 3;
    return Math.max(0, speed - (d * cross(d1, secondDerivativeAt(s, t))) / (speed * speed)) / 3;
  };
  const withHandles = (k0: number, k1: number): CubicSegment => ({
    p0,
    p1: add(p0, mul(t0, k0)),
    p2: sub(p3, mul(t1, k1)),
    p3,
  });
  const tm = tangentAt(s, 0.5);
  const q = withHandles(handle(0), handle(1));
  if (depth >= 14) return [q];
  if (dot(t0, t1) >= -0.2) {
    if (offsetError(s, q, d) <= tolerance) return [q];
    // Matching the middle of the offset instead of the end speeds often reaches further.
    const turn = cross(t0, t1);
    if (Math.abs(turn) > 0.05) {
      const middle = add(pointAt(s, 0.5), mul(leftOf(tm), d));
      const pull = mul(sub(middle, mul(add(p0, p3), 0.5)), 8 / 3);
      const k0 = cross(pull, t1) / turn;
      const k1 = cross(pull, t0) / turn;
      const reach = polygonLength(s) + Math.abs(d) * 2;
      if (k0 > 0 && k1 > 0 && k0 < reach && k1 < reach) {
        const other = withHandles(k0, k1);
        if (offsetError(s, other, d) <= tolerance) return [other];
      }
    }
  }
  const [a, b] = splitAt(s, 0.5);
  return [
    ...offsetCurves(a, d, t0, tm, tolerance, depth + 1),
    ...offsetCurves(b, d, tm, t1, tolerance, depth + 1),
  ];
}

/** Circular arc about c from p0 to p3; the ends are used exactly as given. */
function arc(c: Point, p0: Point, p3: Point, sweep: number): CubicSegment[] {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
  const step = sweep / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const r0 = sub(p0, c);
  const at = (i: number): Point => {
    const cos = Math.cos(step * i);
    const sin = Math.sin(step * i);
    return { x: r0.x * cos - r0.y * sin, y: r0.x * sin + r0.y * cos };
  };
  const out: CubicSegment[] = [];
  for (let i = 0; i < n; i++) {
    const a = at(i);
    const b = at(i + 1);
    const start = i === 0 ? p0 : add(c, a);
    const end = i === n - 1 ? p3 : add(c, b);
    out.push({
      p0: start,
      p1: add(start, mul(leftOf(a), k)),
      p2: sub(end, mul(leftOf(b), k)),
      p3: end,
    });
  }
  return out;
}

const reversedAll = (curves: CubicSegment[]): CubicSegment[] => curves.map(reversed).reverse();

interface Span {
  curve: CubicSegment;
  t0: Point;
  t1: Point;
  /** The side whose offset runs backwards, if any. */
  tight: Side | 0;
}

function spansOf(s: CubicSegment, h: number): Span[] {
  const spans: Span[] = [];
  for (const smooth of splitAtCusps(s)) {
    const stops = [0, ...cuspParameters(smooth, h), 1].filter(
      (t, i, all) => i === 0 || t - all[i - 1]! > 1e-7,
    );
    stops[stops.length - 1] = 1;
    let t0 = tangentAt(smooth, 0);
    let start = smooth.p0;
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1]!;
      const b = stops[i]!;
      const t1 = tangentAt(smooth, b);
      const m = (a + b) / 2;
      const curve = { ...subSegment(smooth, a, b), p0: start };
      const tight =
        offsetSpeed(smooth, m, h, 1) < 0 ? 1 : offsetSpeed(smooth, m, h, -1) < 0 ? -1 : 0;
      spans.push({ curve, t0, t1, tight });
      t0 = t1;
      start = curve.p3;
    }
  }
  return spans;
}

interface Step {
  p: Point;
  t: Point;
  /** Radius of curvature. */
  radius: number;
}

function curvatureRadius(s: CubicSegment, t: number): number {
  const d = derivativeAt(s, t);
  const bend = Math.abs(cross(d, secondDerivativeAt(s, t)));
  return bend > 0 ? len(d) ** 3 / bend : Infinity;
}

/** Points along a tightly curved span, dense enough to follow its turning. */
function turningSteps(s: CubicSegment): Step[] {
  const out: Step[] = [{ p: s.p0, t: tangentAt(s, 0), radius: curvatureRadius(s, 0) }];
  const visit = (a: number, ta: Point, b: number, tb: Point, depth: number): void => {
    if (depth < 2 || (depth < 14 && dot(ta, tb) < 0.96)) {
      const m = (a + b) / 2;
      const tm = tangentAt(s, m);
      visit(a, ta, m, tm, depth + 1);
      visit(m, tm, b, tb, depth + 1);
    } else out.push({ p: b === 1 ? s.p3 : pointAt(s, b), t: tb, radius: curvatureRadius(s, b) });
  };
  visit(0, out[0]!.t, 1, tangentAt(s, 1), 0);
  return out;
}

export function strokeLoops(centerline: Centerline, nib: NibParams, owner: number): StrokeLoops {
  const h = nib.width / 2;
  const tolerance = Math.max(OFFSET_TOLERANCE, h * 1e-5);
  const result: StrokeLoops = { loops: [], tightSpots: 0, bevelledMiters: 0, gaps: 0 };
  const emit = (curves: CubicSegment[]): void => {
    result.loops.push(curves.map((segment): SourceCurve => ({ segment, owner })));
  };
  const at = (c: Point, t: Point, side: Side): Point => add(c, mul(leftOf(t), side * h));

  const triangle = (a: Point, b: Point, c: Point): void => {
    const area = cross(sub(b, a), sub(c, a));
    if (area > 0) emit([lineSegment(a, b), lineSegment(b, c), lineSegment(c, a)]);
    else if (area < 0) emit([lineSegment(a, c), lineSegment(c, b), lineSegment(b, a)]);
  };

  // Neighbouring loops meet along edges that run edge-centre-edge in opposite
  // directions, so those edges cancel exactly in the union.
  const span = ({ curve, t0, t1, tight }: Span, buttStart: boolean, buttEnd: boolean): void => {
    const c0 = curve.p0;
    const c1 = curve.p3;
    const across = (c: Point, a: Point, b: Point, direct: boolean): CubicSegment[] =>
      direct ? [lineSegment(a, b)] : [lineSegment(a, c), lineSegment(c, b)];
    if (tight === 0) {
      const right = offsetCurves(curve, -h, t0, t1, tolerance);
      const left = offsetCurves(curve, h, t0, t1, tolerance);
      emit([
        ...right,
        ...across(c1, at(c1, t1, -1), at(c1, t1, 1), buttEnd),
        ...reversedAll(left),
        ...across(c0, at(c0, t0, 1), at(c0, t0, -1), buttStart),
      ]);
      return;
    }
    result.tightSpots++;
    const steps = turningSteps(curve);
    steps[0]!.t = t0;
    steps[steps.length - 1]!.t = t1;
    const middle = steps.slice(1).map((s, i) => lineSegment(steps[i]!.p, s.p));
    const outer = tight === 1 ? -1 : 1;
    const outerCurves = offsetCurves(curve, outer * h, t0, t1, tolerance);
    const half = [
      ...outerCurves,
      lineSegment(at(c1, t1, outer), c1),
      ...reversedAll(middle),
      lineSegment(c0, at(c0, t0, outer)),
    ];
    emit(outer === -1 ? half : reversedAll(half));
    // The inner offset runs backwards here, so sweep the nib radius instead, as
    // triangles that count as covered whichever way they face. A point beyond the
    // centre of curvature is always closer to another part of the stroke, which covers
    // it, so the sweep stops a little past there. Full radii at both ends match the
    // neighbouring loops; a butt end shows its whole width, so it gets no shortcut.
    const reach = steps.map(({ p, radius, t }, i) => {
      const isEnd = i === 0 || i === steps.length - 1 || buttStart || buttEnd;
      const r = isEnd ? h : Math.min(h, radius + h * 0.1);
      return add(p, mul(leftOf(t), tight * r));
    });
    for (let i = 1; i < steps.length; i++) {
      const a = steps[i - 1]!.p;
      const b = steps[i]!.p;
      triangle(a, b, reach[i]!);
      triangle(a, reach[i]!, reach[i - 1]!);
    }
  };

  const join = (c: Point, before: Point, after: Point): void => {
    const turn = Math.atan2(cross(before, after), dot(before, after));
    const outer: Side = turn > 0 ? -1 : 1;
    const a = at(c, before, outer);
    const b = at(c, after, outer);
    if (a.x === b.x && a.y === b.y) return;
    let edge: CubicSegment[] = [lineSegment(a, b)];
    if (Math.abs(turn) > 0.02) {
      if (nib.join === "round") edge = arc(c, a, b, turn);
      else {
        const cosine = Math.cos(turn / 2);
        if (cosine * MITER_LIMIT >= 1) {
          const middle = unit(add(sub(a, c), sub(b, c)))!;
          const tip = add(c, mul(middle, h / cosine));
          edge = [lineSegment(a, tip), lineSegment(tip, b)];
        } else result.bevelledMiters++;
      }
    }
    const loop = [lineSegment(c, a), ...edge, lineSegment(b, c)];
    emit(turn > 0 ? loop : reversedAll(loop));
  };

  const cap = (c: Point, outward: Point): void => {
    const a = at(c, outward, -1);
    const b = at(c, outward, 1);
    emit([lineSegment(c, a), ...arc(c, a, b, Math.PI), lineSegment(b, c)]);
  };

  const dotAt = (c: Point): void => {
    const p = { x: c.x + h, y: c.y };
    emit(arc(c, p, p, 2 * Math.PI));
  };

  // Split into connected runs. A gap is never bridged; it gets caps and is reported.
  const runs: CubicSegment[][] = [];
  for (const s of centerline.segments) {
    const run = runs[runs.length - 1];
    const last = run?.[run.length - 1];
    if (run && last && dist(last.p3, s.p0) <= DOT_LENGTH) run.push({ ...s, p0: last.p3 });
    else runs.push([s]);
  }
  result.gaps = Math.max(0, runs.length - 1);
  const first = runs[0]?.[0];
  if (centerline.closed && runs.length === 1 && first) {
    const run = runs[0]!;
    const last = run[run.length - 1]!;
    if (dist(last.p3, first.p0) > DOT_LENGTH) {
      result.gaps++;
      run.push(lineSegment(last.p3, first.p0));
    } else run[run.length - 1] = { ...last, p3: first.p0 };
  }

  for (const run of runs) {
    const drawn = run.filter((s) => polygonLength(s) > DOT_LENGTH);
    if (drawn.length === 0) {
      dotAt(run[0]!.p0);
      continue;
    }
    // Dropping a zero-length piece can leave a rounding gap; close it exactly.
    for (let i = 1; i < drawn.length; i++) drawn[i] = { ...drawn[i]!, p0: drawn[i - 1]!.p3 };
    const closed = centerline.closed && runs.length === 1;
    if (closed) drawn[drawn.length - 1] = { ...drawn[drawn.length - 1]!, p3: drawn[0]!.p0 };
    const spans = drawn.flatMap((s) => spansOf(s, h));
    const butt = nib.cap === "butt" && !closed;
    spans.forEach((s, i) => {
      span(s, butt && i === 0, butt && i === spans.length - 1);
      const previous = i > 0 ? spans[i - 1] : closed ? spans[spans.length - 1] : undefined;
      if (previous) join(s.curve.p0, previous.t1, s.t0);
    });
    if (!closed && nib.cap === "round") {
      cap(spans[0]!.curve.p0, mul(spans[0]!.t0, -1));
      cap(spans[spans.length - 1]!.curve.p3, spans[spans.length - 1]!.t1);
    }
  }
  return result;
}

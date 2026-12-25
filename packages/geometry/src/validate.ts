import type { Contour, Diagnostic, Outline, Point } from "@harf/domain";
import { cross, dist, flattenSteps, lerp, pointAt, sub } from "./cubic.ts";

/** Stable codes returned by `validateOutline`. */
export type OutlineDiagnosticCode =
  | "OUTLINE_EMPTY"
  | "CONTOUR_EMPTY"
  | "CONTOUR_NON_FINITE"
  | "CONTOUR_OPEN"
  | "CONTOUR_ZERO_AREA"
  | "CONTOUR_SELF_INTERSECTION"
  | "CONTOURS_INTERSECT"
  | "CONTOURS_TOUCH"
  | "CONTOUR_WINDING"
  | "OUTLINE_OUT_OF_BOUNDS"
  | "OUTLINE_TOO_COMPLEX";

/** Glyph coordinates are signed 16-bit integers in OpenType. */
const MIN_COORDINATE = -32768;
const MAX_FONT_COORDINATE = 32767;
const CLOSURE_TOLERANCE = 1e-3;
const FLATTEN_TOLERANCE = 0.02;
/** Two edges must part by this much on both sides of a meeting point to count as meeting. */
const CROSSING_DEPTH = 0.05;
const CROSSING_REACH = 1;
const MAX_EDGES = 200_000;

/** Exact area enclosed by the cubics; positive when counter-clockwise. */
export function signedArea(c: Contour): number {
  const o = c.segments[0]?.p0;
  if (!o) return 0;
  let sum = 0;
  for (const s of c.segments) {
    const [a, b, d, e] = [sub(s.p0, o), sub(s.p1, o), sub(s.p2, o), sub(s.p3, o)];
    sum +=
      6 * cross(a, b) +
      3 * cross(a, d) +
      cross(a, e) +
      3 * cross(b, d) +
      3 * cross(b, e) +
      6 * cross(d, e);
  }
  return sum / 20;
}

interface FlatContour {
  index: number;
  points: Point[];
}

function flatten(c: Contour, index: number): FlatContour {
  const points: Point[] = [];
  for (const s of c.segments) {
    const steps = flattenSteps(s, FLATTEN_TOLERANCE);
    for (let i = 0; i < steps; i++) {
      const p = i === 0 ? s.p0 : pointAt(s, i / steps);
      const last = points[points.length - 1];
      if (!last || last.x !== p.x || last.y !== p.y) points.push(p);
    }
  }
  while (points.length > 1 && dist(points[0]!, points[points.length - 1]!) === 0) points.pop();
  return { index, points };
}

function distanceToEdge(p: Point, a: Point, b: Point): number {
  const d = sub(b, a);
  const l2 = d.x * d.x + d.y * d.y;
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / l2)) : 0;
  return dist(p, lerp(a, b, t));
}

/** Points of the outline from `x` on edge `edge`, up to CROSSING_REACH away along it. */
function walk(points: Point[], edge: number, x: Point, step: 1 | -1): Point[] {
  const n = points.length;
  const out = [x];
  let left = CROSSING_REACH;
  let i = step === 1 ? (edge + 1) % n : edge;
  for (let guard = 0; guard < n; guard++) {
    const from = out[out.length - 1]!;
    const to = points[i]!;
    const l = dist(from, to);
    if (l >= left) {
      out.push(lerp(from, to, left / l));
      return out;
    }
    out.push(to);
    left -= l;
    i = (i + step + n) % n;
  }
  return out;
}

type Meeting = "graze" | "touch" | "cross";

/** How two stretches of outline that meet at x continue on either side of it. */
function classify(p: Point[], i: number, q: Point[], j: number, x: Point): Meeting {
  const before = walk(q, j, x, -1);
  const after = walk(q, j, x, 1);
  const other = [...before.reverse(), ...after.slice(1)];
  const ends = ([-1, 1] as const).map((step) => walk(p, i, x, step).at(-1)!);
  for (const end of ends) {
    let nearest = Infinity;
    for (let k = 1; k < other.length; k++) {
      nearest = Math.min(nearest, distanceToEdge(end, other[k - 1]!, other[k]!));
    }
    // Closer than flattening error: there is no telling which side it is on.
    if (nearest < CROSSING_DEPTH) return "graze";
  }
  // The paths cross when their ends alternate around the meeting point.
  const angle = (end: Point): number => Math.atan2(end.y - x.y, end.x - x.x);
  const start = angle(ends[0]!);
  const from = (end: Point): number => (angle(end) - start + 4 * Math.PI) % (2 * Math.PI);
  const limit = from(ends[1]!);
  return from(other[0]!) < limit === from(other.at(-1)!) < limit ? "touch" : "cross";
}

function insideNonzero(p: Point, points: Point[]): boolean {
  let winding = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    if (a.y <= p.y === b.y <= p.y) continue;
    const side = cross(sub(b, a), sub(p, a));
    if (a.y <= p.y && side > 0) winding++;
    else if (b.y <= p.y && side < 0) winding--;
  }
  return winding !== 0;
}

function findCrossings(flat: FlatContour[]): {
  self: Map<number, Point>;
  pairs: Map<string, Point>;
  touches: Map<string, Point>;
} {
  const edges: { c: FlatContour; i: number; a: Point; b: Point; minX: number; maxX: number }[] = [];
  for (const c of flat) {
    c.points.forEach((a, i) => {
      const b = c.points[(i + 1) % c.points.length]!;
      edges.push({ c, i, a, b, minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x) });
    });
  }
  edges.sort((e, f) => e.minX - f.minX);
  const self = new Map<number, Point>();
  const pairs = new Map<string, Point>();
  const touches = new Map<string, Point>();
  let active: typeof edges = [];
  for (const e of edges) {
    active = active.filter((f) => f.maxX >= e.minX);
    for (const f of active) {
      const same = e.c === f.c;
      const n = e.c.points.length;
      if (same && (self.has(e.c.index) || (e.i + 1) % n === f.i || (f.i + 1) % n === e.i)) continue;
      if (Math.max(e.a.y, e.b.y) < Math.min(f.a.y, f.b.y)) continue;
      if (Math.max(f.a.y, f.b.y) < Math.min(e.a.y, e.b.y)) continue;
      const key = e.c.index < f.c.index ? `${e.c.index},${f.c.index}` : `${f.c.index},${e.c.index}`;
      if (!same && pairs.has(key)) continue;
      const u = sub(e.b, e.a);
      const v = sub(f.b, f.a);
      const o1 = cross(u, sub(f.a, e.a));
      const o2 = cross(u, sub(f.b, e.a));
      const o3 = cross(v, sub(e.a, f.a));
      const o4 = cross(v, sub(e.b, f.a));
      if (o1 * o2 > 0 || o3 * o4 > 0 || o3 === o4) continue;
      const x = lerp(e.a, e.b, o3 / (o3 - o4));
      const meeting = classify(e.c.points, e.i, f.c.points, f.i, x);
      if (meeting === "graze") continue;
      if (meeting === "touch") {
        if (!touches.has(key)) touches.set(key, x);
      } else if (same) self.set(e.c.index, x);
      else pairs.set(key, x);
    }
    active.push(e);
  }
  return { self, pairs, touches };
}

const where = (p: Point): string => `(${Math.round(p.x)}, ${Math.round(p.y)})`;

/** Reports problems that would make a bad glyph. Changes nothing. */
export function validateOutline(outline: Outline): Diagnostic[] {
  const out: Diagnostic[] = [];
  const report = (
    code: OutlineDiagnosticCode,
    message: string,
    severity: Diagnostic["severity"] = "error",
  ): void => void out.push({ code, severity, message });

  if (outline.contours.length === 0) {
    report("OUTLINE_EMPTY", "The outline has no contours.", "warning");
    return out;
  }
  const flat: FlatContour[] = [];
  const areas = new Map<number, number>();
  let outOfBounds = false;
  outline.contours.forEach((c, index) => {
    if (c.segments.length === 0) {
      report("CONTOUR_EMPTY", `Contour ${index} has no segments.`);
      return;
    }
    const points = c.segments.flatMap((s) => [s.p0, s.p1, s.p2, s.p3]);
    if (!points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
      report(
        "CONTOUR_NON_FINITE",
        `Contour ${index} has a coordinate that is not a finite number.`,
      );
      return;
    }
    const inRange = (v: number): boolean => v >= MIN_COORDINATE && v <= MAX_FONT_COORDINATE;
    if (!points.every((p) => inRange(p.x) && inRange(p.y))) {
      outOfBounds = true;
      return;
    }
    const gap = c.segments.findIndex(
      (s, i) => dist(s.p3, c.segments[(i + 1) % c.segments.length]!.p0) > CLOSURE_TOLERANCE,
    );
    if (gap >= 0) report("CONTOUR_OPEN", `Contour ${index} is not closed after segment ${gap}.`);
    const area = signedArea(c);
    const length = points.reduce((sum, p, i) => sum + (i ? dist(points[i - 1]!, p) : 0), 0);
    if (Math.abs(area) <= 1e-6 * Math.max(length, 1e-3)) {
      report("CONTOUR_ZERO_AREA", `Contour ${index} encloses no area.`);
    }
    areas.set(index, area);
    flat.push(flatten(c, index));
  });
  if (outOfBounds) {
    report(
      "OUTLINE_OUT_OF_BOUNDS",
      `Coordinates must lie between ${MIN_COORDINATE} and ${MAX_FONT_COORDINATE} to fit in a font.`,
    );
  }
  if (flat.reduce((sum, c) => sum + c.points.length, 0) > MAX_EDGES) {
    report("OUTLINE_TOO_COMPLEX", "The outline is too complex to check for crossings and winding.");
    return out;
  }

  const { self, pairs, touches } = findCrossings(flat);
  for (const [index, p] of [...self].sort((a, b) => a[0] - b[0])) {
    report("CONTOUR_SELF_INTERSECTION", `Contour ${index} crosses itself near ${where(p)}.`);
  }
  const crossed = new Set<number>();
  for (const [key, p] of [...pairs].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const [a, b] = key.split(",");
    crossed.add(Number(a)).add(Number(b));
    report("CONTOURS_INTERSECT", `Contours ${a} and ${b} cross near ${where(p)}.`);
  }
  for (const [key, p] of [...touches].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const [a, b] = key.split(",");
    const what = a === b ? `Contour ${a} touches itself` : `Contours ${a} and ${b} touch`;
    report("CONTOURS_TOUCH", `${what} at a point near ${where(p)}.`, "info");
  }
  // Nesting depth only has a meaning for contours that do not cross.
  for (const c of flat) {
    if (self.has(c.index) || crossed.has(c.index) || c.points.length < 3) continue;
    const probe = lerp(c.points[0]!, c.points[1]!, 0.5);
    let depth = 0;
    for (const other of flat) if (other !== c && insideNonzero(probe, other.points)) depth++;
    const area = areas.get(c.index)!;
    if (area !== 0 && area > 0 !== (depth % 2 === 0)) {
      const expected = depth % 2 === 0 ? "counter-clockwise" : "clockwise";
      report("CONTOUR_WINDING", `Contour ${c.index} should run ${expected}.`);
    }
  }
  return out;
}

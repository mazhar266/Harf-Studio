/**
 * Nonzero-winding union of closed cubic loops that keeps the curves.
 *
 * Loops are flattened, but every flattened edge remembers which curve and which
 * parameter range it came from. The edges are put on an integer grid, split at
 * every crossing, and only those separating covered from uncovered plane are
 * kept. The kept edges are then turned back into pieces of the original curves.
 *
 * All predicates are exact: grid coordinates stay below 2^24, so the products in
 * `orient` stay below 2^53.
 */
import type { Contour, CubicSegment, Point } from "@harf/domain";
import { flattenSteps, pointAt, subSegment } from "./cubic.ts";

/** One curve of a loop, tagged with the stroke that produced it. */
export interface SourceCurve {
  segment: CubicSegment;
  owner: number;
}
/** Curves joined end to end into a closed loop. */
export type Loop = SourceCurve[];

export interface UnionContour extends Contour {
  owners: Set<number>;
}
export interface UnionResult {
  contours: UnionContour[];
  /** False when the crossings could not be resolved; the contours are then not usable. */
  ok: boolean;
}

const GRID_LIMIT = 2 ** 24;
const MAX_ROUNDS = 24;

interface Edge {
  a: number;
  b: number;
  curve: SourceCurve;
  ta: number;
  tb: number;
  /** Signed number of loop edges running from a to b. */
  count: number;
}

export function flattenTolerance(extent: number): number {
  return Math.max(0.02, extent * 1e-5);
}

class Vertices {
  readonly x: number[] = [];
  readonly y: number[] = [];
  private readonly ids = new Map<number, number>();
  id(x: number, y: number): number {
    const key = (x + GRID_LIMIT) * (2 * GRID_LIMIT + 1) + (y + GRID_LIMIT);
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.x.length;
      this.ids.set(key, id);
      this.x.push(x);
      this.y.push(y);
    }
    return id;
  }
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/**
 * Cut edges at every vertex whose grid square they pass through. Doing this for all
 * crossing points at once (snap rounding) is what stops rounded edges from making
 * new crossings with their neighbours.
 */
function cutAtNearbyVertices(
  { x, y }: Vertices,
  edges: Edge[],
  cut: (edge: number, vertex: number) => void,
): void {
  let low = Infinity;
  let high = -Infinity;
  for (const values of [x, y]) {
    for (const v of values) {
      if (v < low) low = v;
      if (v > high) high = v;
    }
  }
  const count = Math.min(512, Math.ceil(Math.sqrt(x.length)));
  const size = (high - low + 1) / count;
  const cell = (v: number): number =>
    Math.min(count - 1, Math.max(0, Math.floor((v - low) / size)));
  const cells = new Map<number, number[]>();
  for (let v = 0; v < x.length; v++) {
    const key = cell(x[v]!) * count + cell(y[v]!);
    const list = cells.get(key);
    if (list) list.push(v);
    else cells.set(key, [v]);
  }
  edges.forEach((e, i) => {
    const flip = x[e.a]! > x[e.b]!;
    const ax = x[flip ? e.b : e.a]!;
    const ay = y[flip ? e.b : e.a]!;
    const bx = x[flip ? e.a : e.b]!;
    const by = y[flip ? e.a : e.b]!;
    const dx = bx - ax;
    const dy = by - ay;
    const reach = (Math.abs(dx) + Math.abs(dy)) / 2;
    const minY = Math.min(ay, by);
    const maxY = Math.max(ay, by);
    for (let column = cell(ax - 1); column <= cell(bx + 1); column++) {
      // Only the part of the edge inside this column of cells can matter.
      const from = Math.max(0, low + column * size - 1 - ax);
      const to = Math.min(dx, low + (column + 1) * size + 1 - ax);
      const y0 = dx > 0 && from <= dx ? ay + (dy * from) / dx : minY;
      const y1 = dx > 0 && to >= 0 ? ay + (dy * to) / dx : maxY;
      const last = cell(Math.min(maxY, Math.max(y0, y1)) + 1);
      for (let row = cell(Math.max(minY, Math.min(y0, y1)) - 1); row <= last; row++) {
        for (const v of cells.get(column * count + row) ?? []) {
          const px = x[v]!;
          const py = y[v]!;
          if (px < ax || px > bx || py < minY || py > maxY) continue;
          if (Math.abs(dx * (py - ay) - dy * (px - ax)) <= reach) cut(i, v);
        }
      }
    }
  });
}

/** Coincident edges become one, with the number of passes in its own direction. */
function mergeCoincident(vertices: Vertices, edges: Edge[]): Edge[] {
  const merged = new Map<number, Edge>();
  const size = vertices.x.length;
  for (const edge of edges) {
    const { a, b } = edge;
    if (a === b) continue;
    const key = a < b ? a * size + b : b * size + a;
    const known = merged.get(key);
    if (known) known.count += known.a === a ? edge.count : -edge.count;
    else merged.set(key, { ...edge });
  }
  return [...merged.values()].filter((e) => e.count !== 0);
}

/** Split edges where they cross or touch, until no edge meets another except at its ends. */
function resolveCrossings(vertices: Vertices, input: Edge[]): Edge[] | undefined {
  const { x, y } = vertices;
  let edges = mergeCoincident(vertices, input);
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const cuts = new Map<number, Set<number>>();
    const cut = (edge: number, vertex: number): void => {
      const e = edges[edge]!;
      if (vertex === e.a || vertex === e.b) return;
      const set = cuts.get(edge);
      if (set) set.add(vertex);
      else cuts.set(edge, new Set([vertex]));
    };
    const minX = edges.map((e) => Math.min(x[e.a]!, x[e.b]!));
    const maxX = edges.map((e) => Math.max(x[e.a]!, x[e.b]!));
    const minY = edges.map((e) => Math.min(y[e.a]!, y[e.b]!));
    const maxY = edges.map((e) => Math.max(y[e.a]!, y[e.b]!));
    const order = edges.map((_, i) => i).sort((i, j) => minX[i]! - minX[j]! || i - j);
    let active: number[] = [];
    for (const i of order) {
      const e = edges[i]!;
      const ax = x[e.a]!;
      const ay = y[e.a]!;
      const bx = x[e.b]!;
      const by = y[e.b]!;
      const still: number[] = [];
      for (const j of active) {
        if (maxX[j]! < minX[i]!) continue;
        still.push(j);
        if (maxY[j]! < minY[i]! || minY[j]! > maxY[i]!) continue;
        const f = edges[j]!;
        if ((e.a === f.a && e.b === f.b) || (e.a === f.b && e.b === f.a)) continue;
        const cx = x[f.a]!;
        const cy = y[f.a]!;
        const dx = x[f.b]!;
        const dy = y[f.b]!;
        const o1 = orient(ax, ay, bx, by, cx, cy);
        const o2 = orient(ax, ay, bx, by, dx, dy);
        const o3 = orient(cx, cy, dx, dy, ax, ay);
        const o4 = orient(cx, cy, dx, dy, bx, by);
        if (o1 === 0 && inBox(cx, cy, ax, ay, bx, by)) cut(i, f.a);
        if (o2 === 0 && inBox(dx, dy, ax, ay, bx, by)) cut(i, f.b);
        if (o3 === 0 && inBox(ax, ay, cx, cy, dx, dy)) cut(j, e.a);
        if (o4 === 0 && inBox(bx, by, cx, cy, dx, dy)) cut(j, e.b);
        if (
          ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
          ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))
        ) {
          const s = o3 / (o3 - o4);
          const v = vertices.id(Math.round(ax + (bx - ax) * s), Math.round(ay + (by - ay) * s));
          cut(i, v);
          cut(j, v);
        }
      }
      still.push(i);
      active = still;
    }
    if (cuts.size === 0) return edges;
    cutAtNearbyVertices(vertices, edges, cut);
    const next: Edge[] = [];
    edges.forEach((e, i) => {
      const set = cuts.get(i);
      if (!set) {
        next.push(e);
        return;
      }
      const ax = x[e.a]!;
      const ay = y[e.a]!;
      const ex = x[e.b]! - ax;
      const ey = y[e.b]! - ay;
      const l2 = ex * ex + ey * ey;
      const stops = [...set]
        .map((v) => ({
          v,
          s: Math.min(1, Math.max(0, ((x[v]! - ax) * ex + (y[v]! - ay) * ey) / l2)),
        }))
        .sort((p, q) => p.s - q.s || p.v - q.v);
      let from = e.a;
      let ta = e.ta;
      for (const { v, s } of stops) {
        const t = e.ta + (e.tb - e.ta) * s;
        next.push({ ...e, a: from, b: v, ta, tb: t });
        from = v;
        ta = t;
      }
      next.push({ ...e, a: from, b: e.b, ta, tb: e.tb });
    });
    edges = mergeCoincident(vertices, next);
  }
  return undefined;
}

function inBox(px: number, py: number, ax: number, ay: number, bx: number, by: number): boolean {
  return (
    px >= Math.min(ax, bx) &&
    px <= Math.max(ax, bx) &&
    py >= Math.min(ay, by) &&
    py <= Math.max(ay, by)
  );
}

/** Winding number just to the left and right of each edge, by exact ray casting. */
function windings(vertices: Vertices, net: Edge[]): { left: number; right: number }[] {
  // Work in doubled coordinates so that midpoints are integers. Steep edges cast a ray
  // along +x; shallow ones are handled in a plane turned by -90 degrees.
  const steep = net.map(({ a, b }) => {
    return Math.abs(vertices.y[b]! - vertices.y[a]!) >= Math.abs(vertices.x[b]! - vertices.x[a]!);
  });
  const result = net.map(() => ({ left: 0, right: 0 }));
  for (const turned of [false, true]) {
    const px = turned ? vertices.y.map((v) => 2 * v) : vertices.x.map((v) => 2 * v);
    const py = turned ? vertices.x.map((v) => -2 * v) : vertices.y.map((v) => 2 * v);
    let low = Infinity;
    let high = -Infinity;
    for (const v of py) {
      if (v < low) low = v;
      if (v > high) high = v;
    }
    const rowCount = Math.min(1024, Math.max(1, Math.ceil(net.length / 4)));
    const rowSize = Math.max(1, (high - low) / rowCount);
    const row = (v: number): number => Math.min(rowCount - 1, Math.floor((v - low) / rowSize));
    const rows: number[][] = Array.from({ length: rowCount }, () => []);
    net.forEach(({ a, b }, i) => {
      if (py[a]! === py[b]!) return;
      const r0 = row(Math.min(py[a]!, py[b]!));
      const r1 = row(Math.max(py[a]!, py[b]!));
      for (let r = r0; r <= r1; r++) rows[r]!.push(i);
    });
    net.forEach(({ a, b, count }, i) => {
      if (steep[i] === turned) return;
      const mx = (px[a]! + px[b]!) / 2;
      const my = (py[a]! + py[b]!) / 2;
      let w = 0;
      for (const j of rows[row(my)]!) {
        if (j === i) continue;
        const f = net[j]!;
        const up = py[f.b]! > py[f.a]!;
        const lo = up ? f.a : f.b;
        const hi = up ? f.b : f.a;
        if (my < py[lo]! || my >= py[hi]!) continue;
        // The midpoint is left of the upward edge, so the ray to the right meets it.
        if (orient(px[lo]!, py[lo]!, px[hi]!, py[hi]!, mx, my) > 0) w += up ? f.count : -f.count;
      }
      // `w` is the winding just past the edge in the ray direction.
      const goesUp = py[b]! > py[a]!;
      const own = goesUp ? count : -count;
      result[i] = goesUp ? { right: w, left: w + own } : { left: w, right: w + own };
    });
  }
  return result;
}

export function unionLoops(loops: Loop[]): UnionResult {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const loop of loops) {
    for (const { segment: s } of loop) {
      for (const p of [s.p0, s.p1, s.p2, s.p3]) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
    }
  }
  if (!(maxX >= minX)) return { contours: [], ok: true };
  const reach = Math.max(-minX, -minY, maxX, maxY, 1);
  // A power of two keeps snapping exact. Ordinary glyph sizes get 1/1024 unit.
  let scale = 1024;
  while (reach * scale > GRID_LIMIT - 2) scale /= 2;
  const tolerance = flattenTolerance(Math.max(maxX - minX, maxY - minY));

  const vertices = new Vertices();
  const snap = (p: Point): number => vertices.id(Math.round(p.x * scale), Math.round(p.y * scale));
  const edges: Edge[] = [];
  for (const loop of loops) {
    for (const curve of loop) {
      const steps = flattenSteps(curve.segment, tolerance);
      let a = snap(curve.segment.p0);
      let ta = 0;
      for (let i = 1; i <= steps; i++) {
        const tb = i / steps;
        const b = snap(i === steps ? curve.segment.p3 : pointAt(curve.segment, tb));
        if (a === b) continue; // Keep ta, so the parameter range has no hole.
        edges.push({ a, b, curve, ta, tb, count: 1 });
        a = b;
        ta = tb;
      }
    }
  }
  const net = resolveCrossings(vertices, edges);
  if (!net) return { contours: [], ok: false };
  const sides = windings(vertices, net);

  const boundary: Edge[] = [];
  net.forEach((edge, i) => {
    const { left, right } = sides[i]!;
    if ((left !== 0) === (right !== 0)) return;
    const { a, b, ta, tb } = edge;
    boundary.push(left !== 0 ? edge : { ...edge, a: b, b: a, ta: tb, tb: ta });
  });
  const rings = chain(vertices, boundary);
  if (!rings) return { contours: [], ok: false };
  const toPoint = (v: number): Point => ({ x: vertices.x[v]! / scale, y: vertices.y[v]! / scale });
  return { contours: rings.map((ring) => toContour(ring, toPoint)), ok: true };
}

/** Walk boundary edges into rings, keeping regions that only touch at a point apart. */
function chain(vertices: Vertices, boundary: Edge[]): Edge[][] | undefined {
  const out = new Map<number, number[]>();
  boundary.forEach((e, i) => {
    const list = out.get(e.a);
    if (list) list.push(i);
    else out.set(e.a, [i]);
  });
  const used = new Array<boolean>(boundary.length).fill(false);
  const direction = (from: number, to: number): number =>
    Math.atan2(vertices.y[to]! - vertices.y[from]!, vertices.x[to]! - vertices.x[from]!);
  const rings: Edge[][] = [];
  for (let start = 0; start < boundary.length; start++) {
    if (used[start]) continue;
    const ring: Edge[] = [];
    let current = start;
    for (;;) {
      used[current] = true; // Every pass uses up one edge, so this ends.
      const e = boundary[current]!;
      ring.push(e);
      const back = direction(e.b, e.a);
      let best = -1;
      let bestTurn = Infinity;
      for (const i of out.get(e.b) ?? []) {
        if (used[i] && i !== start) continue;
        let turn = back - direction(e.b, boundary[i]!.b);
        if (turn <= 0) turn += 2 * Math.PI;
        if (turn < bestTurn) {
          bestTurn = turn;
          best = i;
        }
      }
      if (best === -1) return undefined;
      if (best === start) break;
      current = best;
    }
    rings.push(ring);
  }
  return rings;
}

function toContour(ring: Edge[], toPoint: (v: number) => Point): UnionContour {
  const follows = (p: Edge, n: Edge): boolean =>
    p.curve === n.curve && p.tb === n.ta && Math.sign(p.tb - p.ta) === Math.sign(n.tb - n.ta);
  let offset = ring.findIndex((e, i) => !follows(ring[(i + ring.length - 1) % ring.length]!, e));
  if (offset < 0) offset = 0;
  const pieces: Edge[] = [];
  for (let i = 0; i < ring.length; i++) {
    const e = ring[(i + offset) % ring.length]!;
    const last = pieces[pieces.length - 1];
    if (last && follows(last, e)) {
      last.b = e.b;
      last.tb = e.tb;
    } else pieces.push({ ...e });
  }
  const owners = new Set<number>();
  const segments = pieces.map((e) => {
    owners.add(e.curve.owner);
    const s = subSegment(e.curve.segment, e.ta, e.tb);
    const p0 = toPoint(e.a);
    const p3 = toPoint(e.b);
    // Move each handle with its end point: the snap is far below visible size.
    return {
      p0,
      p1: { x: s.p1.x + p0.x - s.p0.x, y: s.p1.y + p0.y - s.p0.y },
      p2: { x: s.p2.x + p3.x - s.p3.x, y: s.p2.y + p3.y - s.p3.y },
      p3,
    };
  });
  return { segments, owners };
}

import type { Centerline, CubicSegment, Point } from "@harf/domain";

/** An off-curve control point: `p1` leaves the segment's start, `p2` enters its end. */
export interface HandleRef {
  segment: number;
  which: "p1" | "p2";
}

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const shift = (p: Point, d: Point): Point => ({ x: p.x + d.x, y: p.y + d.y });

export function isDot(c: Centerline): boolean {
  const s = c.segments[0];
  return (
    c.segments.length === 1 &&
    s !== undefined &&
    same(s.p0, s.p1) &&
    same(s.p0, s.p2) &&
    same(s.p0, s.p3)
  );
}

/** On-curve points. The joint of a closed centerline and a dot each count once. */
export function nodesOf(c: Centerline): Point[] {
  const nodes = c.segments.map((s) => s.p0);
  const last = c.segments.at(-1);
  if (last && !c.closed && !isDot(c)) nodes.push(last.p3);
  return nodes;
}

export function translateCenterline(c: Centerline, d: Point): Centerline {
  return {
    closed: c.closed,
    segments: c.segments.map((s) => ({
      p0: shift(s.p0, d),
      p1: shift(s.p1, d),
      p2: shift(s.p2, d),
      p3: shift(s.p3, d),
    })),
  };
}

/** Segments meeting at a node: the one that ends there and the one that starts there. */
function around(c: Centerline, node: number): { incoming: number; outgoing: number } {
  const n = c.segments.length;
  return {
    incoming: node > 0 ? node - 1 : c.closed ? n - 1 : -1,
    outgoing: node < n ? node : -1,
  };
}

function patch(c: Centerline, index: number, change: Partial<CubicSegment>): Centerline {
  return {
    closed: c.closed,
    segments: c.segments.map((s, i) => (i === index ? { ...s, ...change } : s)),
  };
}

/** Move an on-curve point; its own handles travel with it. */
export function moveNode(c: Centerline, node: number, to: Point): Centerline {
  const from = nodesOf(c)[node];
  if (!from) return c;
  const d = { x: to.x - from.x, y: to.y - from.y };
  if (isDot(c)) return translateCenterline(c, d);
  const { incoming, outgoing } = around(c, node);
  let next = c;
  const a = next.segments[incoming];
  if (a) next = patch(next, incoming, { p2: shift(a.p2, d), p3: to });
  const b = next.segments[outgoing];
  if (b) next = patch(next, outgoing, { p0: to, p1: shift(b.p1, d) });
  return next;
}

/**
 * Move a handle. Where the node was smooth, the opposite handle turns with it
 * (keeping its length) unless `independent` is set.
 */
export function moveHandle(
  c: Centerline,
  ref: HandleRef,
  to: Point,
  independent = false,
): Centerline {
  const segment = c.segments[ref.segment];
  if (!segment) return c;
  const n = c.segments.length;
  const old = segment[ref.which];
  let next = patch(c, ref.segment, { [ref.which]: to });
  if (independent) return next;

  const leaving = ref.which === "p1";
  const node = leaving ? segment.p0 : segment.p3;
  let other = leaving ? ref.segment - 1 : ref.segment + 1;
  if (c.closed) other = (other + n) % n;
  const neighbour = c.segments[other];
  if (!neighbour || other === ref.segment) return next;
  const key = leaving ? "p2" : "p1";
  const opposite = neighbour[key];

  const a = { x: old.x - node.x, y: old.y - node.y };
  const b = { x: opposite.x - node.x, y: opposite.y - node.y };
  const la = Math.hypot(a.x, a.y);
  const lb = Math.hypot(b.x, b.y);
  const lt = Math.hypot(to.x - node.x, to.y - node.y);
  if (la === 0 || lb === 0 || lt === 0) return next;
  const smooth = a.x * b.x + a.y * b.y < 0 && Math.abs(a.x * b.y - a.y * b.x) / (la * lb) < 0.03;
  if (!smooth) return next;
  next = patch(next, other, {
    [key]: {
      x: node.x - ((to.x - node.x) / lt) * lb,
      y: node.y - ((to.y - node.y) / lt) * lb,
    },
  });
  return next;
}

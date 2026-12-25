import type { Centerline, CubicSegment, NibParams, Point, Sample, Stroke } from "@harf/domain";

/** Generic synthetic shapes only: nothing here stands for a real glyph. */
export const nib = (width = 60, over: Partial<NibParams> = {}): NibParams => ({
  width,
  cap: "round",
  join: "round",
  ...over,
});

export const sampled = (points: Point[]): Sample[] => points.map((p, i) => ({ ...p, t: i * 4 }));

export function trace(f: (u: number) => Point, count: number): Sample[] {
  return sampled(Array.from({ length: count }, (_, i) => f(i / (count - 1))));
}

/** Evenly spaced samples along straight lines through the given corners. */
export function polyline(corners: Point[], spacing = 4): Sample[] {
  const out: Point[] = [corners[0]!];
  for (let i = 1; i < corners.length; i++) {
    const a = corners[i - 1]!;
    const b = corners[i]!;
    const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / spacing));
    for (let k = 1; k <= n; k++)
      out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return sampled(out);
}

/** Deterministic noise in [-size, size]. */
export function jitter(samples: Sample[], size: number, seed = 1): Sample[] {
  let state = seed;
  const next = (): number => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state / 0x7fffffff) * 2 - 1;
  };
  return samples.map((s) => ({ ...s, x: s.x + next() * size, y: s.y + next() * size }));
}

export const line = (a: Point, b: Point): CubicSegment => ({
  p0: a,
  p1: { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 },
  p2: { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y + ((b.y - a.y) * 2) / 3 },
  p3: b,
});
export const open = (...segments: CubicSegment[]): Centerline => ({ segments, closed: false });
export const cubic = (
  ...v: [number, number, number, number, number, number, number, number]
): CubicSegment => ({
  p0: { x: v[0], y: v[1] },
  p1: { x: v[2], y: v[3] },
  p2: { x: v[4], y: v[5] },
  p3: { x: v[6], y: v[7] },
});
export const pointDot = (x: number, y: number): Centerline => open(cubic(x, y, x, y, x, y, x, y));

export function circle(r: number, x = 0, y = 0): Centerline {
  const k = r * 0.5522847498307936;
  return {
    closed: true,
    segments: [
      cubic(x + r, y, x + r, y + k, x + k, y + r, x, y + r),
      cubic(x, y + r, x - k, y + r, x - r, y + k, x - r, y),
      cubic(x - r, y, x - r, y - k, x - k, y - r, x, y - r),
      cubic(x, y - r, x + k, y - r, x + r, y - k, x + r, y),
    ],
  };
}

export const stroke = (id: string, centerline: Centerline, n = nib()): Stroke => ({
  id,
  samples: [],
  centerline,
  nib: n,
  edited: false,
});

export const samples = {
  line: polyline([
    { x: 0, y: 0 },
    { x: 400, y: 120 },
  ]),
  short: sampled([
    { x: 0, y: 0 },
    { x: 5, y: 2 },
    { x: 9, y: 3 },
  ]),
  sCurve: trace((u) => ({ x: 600 * u, y: 150 * Math.sin(u * 2 * Math.PI) }), 160),
  spiral: trace((u) => {
    const a = u * 5 * Math.PI;
    const r = 40 + 200 * u;
    return { x: r * Math.cos(a), y: r * Math.sin(a) };
  }, 400),
  tightSpiral: trace((u) => {
    const a = u * 6 * Math.PI;
    const r = 5 + 150 * u;
    return { x: r * Math.cos(a), y: r * Math.sin(a) };
  }, 400),
  figureEight: trace((u) => {
    const a = u * 2 * Math.PI;
    return { x: 220 * Math.sin(a), y: 140 * Math.sin(2 * a) };
  }, 260),
  ring: trace(
    (u) => ({ x: 130 * Math.cos(u * 2 * Math.PI), y: 100 * Math.sin(u * 2 * Math.PI) }),
    180,
  ),
  square: polyline([
    { x: 0, y: 0 },
    { x: 200, y: 0 },
    { x: 200, y: 200 },
    { x: 0, y: 200 },
    { x: 0, y: 0 },
  ]),
  acute: polyline([
    { x: 0, y: 0 },
    { x: 300, y: 40 },
    { x: 0, y: 90 },
  ]),
  retrace: polyline([
    { x: 0, y: 0 },
    { x: 300, y: 0 },
    { x: 0, y: 0 },
  ]),
  loop: trace((u) => {
    const a = u * 2.6 * Math.PI;
    return { x: 260 * u + 90 * Math.cos(a), y: 90 * Math.sin(a) - 60 * u };
  }, 240),
  hook: trace(
    (u) =>
      u < 0.5
        ? { x: 0, y: 300 * (1 - 2 * u) }
        : {
            x: 12 - 12 * Math.cos((u - 0.5) * 2 * Math.PI),
            y: -12 * Math.sin((u - 0.5) * 2 * Math.PI),
          },
    200,
  ),
} satisfies Record<string, Sample[]>;

export const centerlines = {
  cusp: open(cubic(0, 0, 300, 200, 0, 200, 300, 0)),
  exactCusp: open(cubic(0, 0, 200, 200, 0, 200, 200, 0)),
  tightTurn: open(cubic(0, 0, 200, 60, 200, -60, 0, 10)),
  selfLoop: open(cubic(0, 0, 500, 300, -200, 300, 300, 0)),
  zeroHandles: open(cubic(0, 0, 0, 0, 200, 150, 200, 150)),
  halfZero: open(cubic(0, 0, 0, 0, 200, 0, 200, 150)),
  overshoot: open(cubic(0, 0, 300, 0, -100, 0, 200, 0)),
  smallRing: circle(20),
  ring: circle(120),
  cornered: {
    closed: true,
    segments: [
      line({ x: 0, y: 0 }, { x: 250, y: 0 }),
      line({ x: 250, y: 0 }, { x: 60, y: 160 }),
      line({ x: 60, y: 160 }, { x: 0, y: 0 }),
    ],
  },
} satisfies Record<string, Centerline>;

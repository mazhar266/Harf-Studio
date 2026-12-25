import type { Centerline, Contour, CubicSegment, Outline, Point, Sample } from "@harf/domain";
import * as fc from "fast-check";
import polygonClipping from "polygon-clipping";
import { describe, expect, it } from "vitest";
import { pointAt } from "../src/cubic.ts";
import {
  centerlineToSvgPath,
  expandGlyph,
  expandStroke,
  fitCenterline,
  fitCenterlineDetailed,
  hitTestCenterline,
  outlineToSvgPath,
  signedArea,
  validateOutline,
} from "../src/index.ts";
import {
  centerlines,
  circle,
  cubic,
  jitter,
  line,
  nib,
  open,
  pointDot,
  polyline,
  sampled,
  samples,
  stroke,
} from "./fixtures.ts";

const TOLERANCE = 2;

const codes = (d: { code: string }[]): string[] => d.map((x) => x.code);
const holes = (o: Outline): Contour[] => o.contours.filter((c) => signedArea(c) < 0);
const outers = (o: Outline): Contour[] => o.contours.filter((c) => signedArea(c) > 0);
const area = (o: Outline): number => o.contours.reduce((sum, c) => sum + signedArea(c), 0);

function flat(c: Contour, steps = 24): Point[] {
  return c.segments.flatMap((s) => Array.from({ length: steps }, (_, i) => pointAt(s, i / steps)));
}

function winding(p: Point, o: Outline): number {
  let w = 0;
  for (const c of o.contours) {
    const ps = flat(c);
    ps.forEach((a, i) => {
      const b = ps[(i + 1) % ps.length]!;
      if (a.y <= p.y === b.y <= p.y) return;
      const side = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
      if (a.y <= p.y && side > 0) w++;
      else if (b.y <= p.y && side < 0) w--;
    });
  }
  return w;
}

/** Independent check: a round nib covers exactly the points within half its width. */
function expectNibCoverage(c: Centerline, width: number, o: Outline, probes: Point[]): void {
  for (const p of probes) {
    const d = hitTestCenterline(c, p).distance;
    if (Math.abs(d - width / 2) < 0.2) continue;
    expect(winding(p, o), `at ${p.x}, ${p.y}, ${d} from the centerline`).toBe(
      d < width / 2 ? 1 : 0,
    );
  }
}

function expectConstantWidth(c: Centerline, width: number, o: Outline): void {
  for (const contour of o.contours) {
    for (const p of flat(contour, 8)) {
      expect(Math.abs(hitTestCenterline(c, p).distance - width / 2)).toBeLessThan(0.15);
    }
  }
}

const expectSound = (o: Outline): void =>
  expect(validateOutline(o).filter((d) => d.severity === "error")).toEqual([]);

const coordinate = fc.integer({ min: -400, max: 800 });
const point = fc.record({ x: coordinate, y: coordinate });
const samplesArbitrary = fc.array(point, { minLength: 1, maxLength: 60 }).map(sampled);

const centerlineArbitrary = fc
  .record({
    points: fc.array(point, { minLength: 4, maxLength: 13 }),
    closed: fc.boolean(),
  })
  .map(({ points, closed }): Centerline => {
    const segments: CubicSegment[] = [];
    for (let i = 0; i + 3 < points.length; i += 3) {
      segments.push({ p0: points[i]!, p1: points[i + 1]!, p2: points[i + 2]!, p3: points[i + 3]! });
    }
    const last = segments[segments.length - 1]!;
    if (closed) segments[segments.length - 1] = { ...last, p3: segments[0]!.p0 };
    return { segments, closed };
  });

describe("fitCenterline", () => {
  it.each(Object.entries(samples))("stays within tolerance of every %s sample", (_, s) => {
    const fit = fitCenterlineDetailed(s);
    expect(fit.maxError).toBeLessThanOrEqual(TOLERANCE);
    for (const p of s) {
      expect(hitTestCenterline(fit.centerline, p).distance).toBeLessThanOrEqual(TOLERANCE + 1e-6);
    }
    expect(fit.centerline.segments.length).toBeLessThan(14);
  });

  it("keeps acute and square corners, and finds none on smooth strokes", () => {
    expect(fitCenterlineDetailed(samples.acute).corners).toEqual([{ x: 300, y: 40 }]);
    expect(fitCenterlineDetailed(samples.square).corners).toHaveLength(3); // plus the seam
    for (const s of [samples.sCurve, samples.spiral, samples.ring, samples.figureEight]) {
      expect(fitCenterlineDetailed(s).corners).toEqual([]);
    }
  });

  it("smooths pen jitter instead of following it", () => {
    const fit = fitCenterlineDetailed(jitter(samples.sCurve, 1.2));
    expect(fit.maxError).toBeLessThanOrEqual(TOLERANCE);
    expect(fit.centerline.segments.length).toBeLessThan(12);
    expect(fit.corners).toEqual([]);
  });

  it("turns taps into one degenerate segment", () => {
    for (const tap of [
      [{ x: 10, y: 20 }],
      [
        { x: 10, y: 20 },
        { x: 10, y: 20 },
      ],
      [
        { x: 10, y: 20 },
        { x: 11, y: 21 },
        { x: 10, y: 19 },
      ],
    ]) {
      const { segments, closed } = fitCenterline(sampled(tap));
      expect(closed).toBe(false);
      expect(segments).toHaveLength(1);
      const [s] = segments;
      expect([s!.p1, s!.p2, s!.p3]).toEqual([s!.p0, s!.p0, s!.p0]);
      expect(Math.hypot(s!.p0.x - 10, s!.p0.y - 20)).toBeLessThanOrEqual(1);
    }
  });

  it("keeps the ends of short strokes", () => {
    const { segments } = fitCenterline(samples.short);
    expect(segments[0]!.p0).toEqual({ x: 0, y: 0 });
    expect(segments.at(-1)!.p3).toEqual({ x: 9, y: 3 });
  });

  it("closes strokes that return to their start, but not retraced lines", () => {
    expect(fitCenterline(samples.ring).closed).toBe(true);
    expect(fitCenterline(samples.figureEight).closed).toBe(true);
    expect(fitCenterline(samples.retrace).closed).toBe(false);
    expect(fitCenterline(samples.sCurve).closed).toBe(false);
  });

  it("copes with hostile numbers and says what it ignored", () => {
    const bad = [
      { x: NaN, y: 0, t: 0 },
      { x: 0, y: Infinity, t: 0 },
      { x: 1e300, y: 0, t: 0 },
    ];
    expect(fitCenterline([])).toEqual({ segments: [], closed: false });
    expect(fitCenterline(bad)).toEqual({ segments: [], closed: false });
    const fit = fitCenterlineDetailed([...bad, ...samples.line]);
    expect(fit.ignoredSamples).toBe(3);
    expect(fit.centerline).toEqual(fitCenterline(samples.line));
    for (const tolerance of [NaN, 0, -5, Infinity]) {
      expect(centerlineToSvgPath(fitCenterline(samples.sCurve, { tolerance }))).toMatch(/^M/);
    }
  });

  it("property: within tolerance, deterministic, input unmutated", async () => {
    await fc.assert(
      fc.property(samplesArbitrary, fc.integer({ min: 1, max: 8 }), (s: Sample[], tolerance) => {
        const before = structuredClone(s);
        const fit = fitCenterline(s, { tolerance });
        expect(s).toEqual(before);
        expect(fitCenterline(s, { tolerance })).toEqual(fit);
        for (const p of s) {
          expect(hitTestCenterline(fit, p).distance).toBeLessThanOrEqual(tolerance + 1e-6);
        }
        fit.segments.forEach((seg, i) => {
          if (i > 0) expect(seg.p0).toEqual(fit.segments[i - 1]!.p3);
        });
      }),
      { seed: 1, numRuns: 200 },
    );
  });

  it("property: moving the samples moves the centerline", async () => {
    await fc.assert(
      fc.property(samplesArbitrary, point, (s, by) => {
        const a = fitCenterline(s);
        const b = fitCenterline(s.map((p) => ({ ...p, x: p.x + by.x, y: p.y + by.y })));
        expect(b.segments).toHaveLength(a.segments.length);
        a.segments.forEach((seg, i) => {
          for (const k of ["p0", "p1", "p2", "p3"] as const) {
            expect(b.segments[i]![k].x).toBeCloseTo(seg[k].x + by.x, 6);
            expect(b.segments[i]![k].y).toBeCloseTo(seg[k].y + by.y, 6);
          }
        });
      }),
      { seed: 2, numRuns: 100 },
    );
  });
});

describe("expandStroke", () => {
  const fitted = Object.entries(samples).map(([k, s]) => [k, fitCenterline(s)] as const);
  it.each([...fitted, ...Object.entries(centerlines)])("has constant width: %s", (_, c) => {
    const { outline } = expandStroke(c, nib(60));
    expectSound(outline);
    expectConstantWidth(c, 60, outline);
  });

  it("draws a dot as a circle, whatever the cap", () => {
    for (const cap of ["round", "butt"] as const) {
      const { outline } = expandStroke(pointDot(50, 60), nib(40, { cap }));
      expect(outline.contours).toHaveLength(1);
      expect(area(outline)).toBeCloseTo(Math.PI * 400, 0);
    }
  });

  it("caps and joins", () => {
    const straight = open(line({ x: 0, y: 0 }, { x: 100, y: 0 }));
    expect(area(expandStroke(straight, nib(20, { cap: "butt" })).outline)).toBeCloseTo(2000, 6);
    expect(area(expandStroke(straight, nib(20)).outline)).toBeCloseTo(2000 + Math.PI * 100, 0);

    const corner = open(
      line({ x: 0, y: 0 }, { x: 100, y: 0 }),
      line({ x: 100, y: 0 }, { x: 100, y: 100 }),
    );
    const miter = expandStroke(corner, nib(20, { cap: "butt", join: "miter" }));
    expect(area(miter.outline)).toBeCloseTo(4000, 2);
    expect(miter.outline.contours[0]!.segments).toHaveLength(6 + 2); // sides are split at joins
    const round = expandStroke(corner, nib(20, { cap: "butt" }));
    expect(area(round.outline)).toBeCloseTo(3900 + (Math.PI * 100) / 4, 0);
  });

  it("bevels a miter that would be too long, and says so", () => {
    const sharp = fitCenterline(
      polyline([
        { x: 0, y: 0 },
        { x: 300, y: 10 },
        { x: 0, y: 20 },
      ]),
    );
    const { outline, diagnostics } = expandStroke(sharp, nib(20, { join: "miter" }));
    expect(codes(diagnostics)).toContain("MITER_LIMIT");
    expect(Math.max(...outline.contours.flatMap((c) => flat(c).map((p) => p.x)))).toBeLessThan(311);
  });

  it("gives closed loops a clockwise hole", () => {
    const { outline } = expandStroke(circle(120), nib(60));
    expect([outers(outline).length, holes(outline).length]).toEqual([1, 1]);
    expect(area(outline)).toBeCloseTo(Math.PI * (150 ** 2 - 90 ** 2), -2);
  });

  it("keeps both counters of a self-crossing stroke", () => {
    const { outline } = expandStroke(fitCenterline(samples.figureEight), nib(60));
    expect([outers(outline).length, holes(outline).length]).toEqual([1, 2]);
  });

  it("fills a loop tighter than the nib and reports it", () => {
    const { outline, diagnostics } = expandStroke(circle(20), nib(60));
    expect(outline.contours).toHaveLength(1);
    expect(codes(diagnostics)).toEqual(["TIGHT_CURVATURE"]);
  });

  it("keeps small counters and reports them", () => {
    const { outline, diagnostics } = expandStroke(circle(31), nib(60));
    expect(holes(outline)).toHaveLength(1);
    expect(codes(diagnostics)).toContain("SMALL_COUNTER");
  });

  it("reports gaps, missing centerlines and unusable numbers", () => {
    const gap = open(
      line({ x: 0, y: 0 }, { x: 50, y: 0 }),
      line({ x: 200, y: 0 }, { x: 250, y: 0 }),
    );
    const split = expandStroke(gap, nib(20));
    expect(split.outline.contours).toHaveLength(2);
    expect(codes(split.diagnostics)).toEqual(["CENTERLINE_GAP"]);
    expect(codes(expandStroke(open(), nib()).diagnostics)).toEqual(["EMPTY_CENTERLINE"]);
    for (const width of [0, -1, NaN, Infinity]) {
      const r = expandStroke(circle(50), nib(width));
      expect(r.outline.contours).toEqual([]);
      expect(codes(r.diagnostics)).toEqual(["INVALID_NIB"]);
    }
    for (const v of [NaN, -Infinity, 1e200]) {
      const r = expandStroke(open(cubic(0, 0, v, 0, 5, 5, 9, 9)), nib());
      expect(r.outline.contours).toEqual([]);
      expect(codes(r.diagnostics)).toEqual(["INVALID_COORDINATES"]);
    }
  });

  it("property: covers exactly what a round nib covers", async () => {
    const probes = fc.array(point, { minLength: 40, maxLength: 40 });
    await fc.assert(
      fc.property(centerlineArbitrary, fc.integer({ min: 10, max: 90 }), probes, (c, width, ps) => {
        const before = structuredClone(c);
        const { outline, diagnostics } = expandStroke(c, nib(width));
        expect(c).toEqual(before);
        expect(codes(diagnostics)).not.toContain("UNION_FAILED");
        expectSound(outline);
        expectNibCoverage(c, width, outline, ps);
      }),
      { seed: 3, numRuns: 150 },
    );
  }, 30_000);

  it("property: finite, sound and deterministic for every cap and join", async () => {
    const cap = fc.constantFrom("round" as const, "butt" as const);
    const join = fc.constantFrom("round" as const, "miter" as const);
    await fc.assert(
      fc.property(centerlineArbitrary, cap, join, (c, capValue, joinValue) => {
        const n = nib(50, { cap: capValue, join: joinValue });
        const r = expandStroke(c, n);
        expectSound(r.outline);
        expect(outlineToSvgPath(r.outline)).not.toMatch(/NaN|Infinity/);
        expect(expandStroke(c, n)).toEqual(r);
      }),
      { seed: 4, numRuns: 150 },
    );
  }, 30_000);

  it("property: moving the centerline moves the outline", async () => {
    await fc.assert(
      fc.property(centerlineArbitrary, point, (c, by) => {
        const shift = (p: Point): Point => ({ x: p.x + by.x, y: p.y + by.y });
        const moved = {
          ...c,
          segments: c.segments.map((s) => ({
            p0: shift(s.p0),
            p1: shift(s.p1),
            p2: shift(s.p2),
            p3: shift(s.p3),
          })),
        };
        const a = expandStroke(c, nib(50)).outline.contours.flatMap((k) => k.segments);
        const b = expandStroke(moved, nib(50)).outline.contours.flatMap((k) => k.segments);
        expect(b).toHaveLength(a.length);
        a.forEach((s, i) => {
          expect(b[i]!.p0.x).toBeCloseTo(s.p0.x + by.x, 6);
          expect(b[i]!.p2.y).toBeCloseTo(s.p2.y + by.y, 6);
        });
      }),
      { seed: 5, numRuns: 80 },
    );
  }, 30_000);
});

describe("expandGlyph", () => {
  it("keeps disjoint and tiny marks as their own contours", () => {
    const { outline, diagnostics } = expandGlyph(
      [
        stroke("body", fitCenterline(samples.sCurve)),
        stroke("dot-1", pointDot(150, 320), nib(40)),
        stroke("dot-2", pointDot(230, 320), nib(40)),
        stroke("speck", pointDot(400, 320), nib(0.5)),
        stroke("tick", fitCenterline(samples.short), nib(4)),
      ].map((s, i) =>
        i === 4 ? { ...s, centerline: open(line({ x: 300, y: -300 }, { x: 306, y: -298 })) } : s,
      ),
    );
    expect(outline.contours).toHaveLength(5);
    expect(outers(outline)).toHaveLength(5);
    expect(diagnostics).toEqual([]);
    expectSound(outline);
  });

  it("merges overlapping strokes and reports it", () => {
    const { outline, diagnostics } = expandGlyph([
      stroke("a", open(line({ x: -100, y: 0 }, { x: 100, y: 0 })), nib(20, { cap: "butt" })),
      stroke("b", open(line({ x: 0, y: -100 }, { x: 0, y: 100 })), nib(20, { cap: "butt" })),
    ]);
    expect(outline.contours).toHaveLength(1);
    expect(outline.contours[0]!.segments).toHaveLength(12);
    expect(area(outline)).toBeCloseTo(2 * 4000 - 400, 2);
    expect(codes(diagnostics)).toEqual(["STROKES_MERGED"]);
  });

  it("names a mark that another stroke swallows", () => {
    const { diagnostics } = expandGlyph([
      stroke("body", open(line({ x: 0, y: 0 }, { x: 200, y: 0 }))),
      stroke("dot", pointDot(100, 5), nib(20)),
    ]);
    expect(diagnostics).toContainEqual(
      expect.objectContaining({ code: "STROKE_HIDDEN", severity: "warning", strokeId: "dot" }),
    );
  });

  it("still draws the good strokes when one is unusable, and names the bad one", () => {
    const { outline, diagnostics } = expandGlyph([
      stroke("bad", pointDot(NaN, 0)),
      stroke("good", pointDot(0, 0)),
    ]);
    expect(outline.contours).toHaveLength(1);
    expect(diagnostics).toEqual([expect.objectContaining({ strokeId: "bad", severity: "error" })]);
    expect(expandGlyph([])).toEqual({ outline: { contours: [] }, diagnostics: [] });
  });

  it("agrees with polygon-clipping on the area of overlapping strokes", () => {
    const parts = [circle(60, 0, 0), circle(70, 80, 30), centerlines.halfZero, pointDot(-40, 90)];
    const ring = (c: Contour): [number, number][] => flat(c, 64).map((p) => [p.x, p.y]);
    const polygons = parts.map((c) => expandStroke(c, nib(40)).outline.contours.map(ring));
    const expected = polygonClipping
      .union(polygons[0]!, ...polygons.slice(1))
      .flat()
      .reduce((sum, r) => {
        let a = 0;
        for (let i = 1; i < r.length; i++)
          a += (r[i - 1]![0] * r[i]![1] - r[i]![0] * r[i - 1]![1]) / 2;
        return sum + a;
      }, 0);
    const { outline } = expandGlyph(parts.map((c, i) => stroke(`s${i}`, c, nib(40))));
    expect(Math.abs(area(outline) - expected) / expected).toBeLessThan(1e-3);
  });
});

describe("validateOutline", () => {
  const polygon = (...points: [number, number][]): Contour => ({
    segments: points.map(([x, y], i) => {
      const [nx, ny] = points[(i + 1) % points.length]!;
      return line({ x, y }, { x: nx, y: ny });
    }),
  });
  const box = (a: number, b: number): Contour => polygon([a, a], [b, a], [b, b], [a, b]);
  const flip = (c: Contour): Contour => ({
    segments: c.segments.map((s) => ({ p0: s.p3, p1: s.p2, p2: s.p1, p3: s.p0 })).reverse(),
  });
  const check = (...contours: Contour[]): string[] => codes(validateOutline({ contours }));

  it("accepts a box with a hole and an island in it", () => {
    expect(check(box(0, 100), flip(box(20, 80)), box(40, 60))).toEqual([]);
  });

  it("gives each problem its own code", () => {
    expect(check()).toEqual(["OUTLINE_EMPTY"]);
    expect(check({ segments: [] })).toEqual(["CONTOUR_EMPTY"]);
    expect(check(box(0, NaN))).toEqual(["CONTOUR_NON_FINITE"]);
    expect(check({ segments: box(0, 10).segments.slice(0, 3) })).toContain("CONTOUR_OPEN");
    expect(check(polygon([0, 0], [10, 0]))).toEqual(["CONTOUR_ZERO_AREA"]);
    expect(check(polygon([0, 0], [100, 0], [20, 90], [80, 90]))).toContain(
      "CONTOUR_SELF_INTERSECTION",
    );
    expect(check(box(0, 100), box(50, 150))).toEqual(["CONTOURS_INTERSECT"]);
    expect(check(flip(box(0, 100)))).toEqual(["CONTOUR_WINDING"]);
    expect(check(box(0, 100), box(20, 80))).toEqual(["CONTOUR_WINDING"]);
    expect(check(box(0, 40000))).toEqual(["OUTLINE_OUT_OF_BOUNDS"]);
    expect(check(box(0, 100), box(100, 200))).toEqual(["CONTOURS_TOUCH"]);
  });

  it("changes nothing", () => {
    const o = { contours: [flip(box(0, 100)), box(50, 150)] };
    const before = structuredClone(o);
    validateOutline(o);
    expect(o).toEqual(before);
  });
});

describe("hit testing and SVG", () => {
  it("finds the nearest segment and parameter", () => {
    const c = open(
      line({ x: 0, y: 0 }, { x: 100, y: 0 }),
      line({ x: 100, y: 0 }, { x: 100, y: 100 }),
    );
    const hit = hitTestCenterline(c, { x: 107, y: 25 });
    expect(hit.segment).toBe(1);
    expect(hit.distance).toBeCloseTo(7, 9);
    expect(hit.t).toBeCloseTo(0.25, 9);
    expect(hitTestCenterline(pointDot(3, 4), { x: 0, y: 0 }).distance).toBeCloseTo(5, 9);
  });

  it("reports a miss for empty centerlines and unusable points", () => {
    const miss = { distance: Infinity, segment: -1, t: 0 };
    expect(hitTestCenterline(open(), { x: 0, y: 0 })).toEqual(miss);
    expect(hitTestCenterline(circle(5), { x: NaN, y: 0 })).toEqual(miss);
  });

  it("writes paths without flipping Y", () => {
    const c = open(cubic(0, 0, 1, 2.00004, 3, 4, -0.00001, 6), cubic(0, 6, 1, 1, 2, 2, 3, 3));
    expect(centerlineToSvgPath(c)).toBe("M0 0C1 2 3 4 0 6M0 6C1 1 2 2 3 3");
    expect(
      outlineToSvgPath({ contours: [{ segments: [line({ x: 0, y: 0 }, { x: 3, y: 3 })] }] }),
    ).toBe("M0 0C1 1 2 2 3 3Z");
    expect(centerlineToSvgPath(open())).toBe("");
    expect(() => centerlineToSvgPath(pointDot(NaN, 0))).toThrow(RangeError);
  });
});

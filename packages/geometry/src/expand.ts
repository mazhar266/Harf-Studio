import type {
  Centerline,
  Contour,
  Diagnostic,
  NibParams,
  Outline,
  Point,
  Stroke,
} from "@harf/domain";
import { type Loop, type UnionContour, unionLoops } from "./arrange.ts";
import { MAX_COORDINATE, dist, segmentIsUsable } from "./cubic.ts";
import { MITER_LIMIT, type StrokeLoops, strokeLoops } from "./offset.ts";
import { signedArea } from "./validate.ts";

export interface OutlineResult {
  outline: Outline;
  diagnostics: Diagnostic[];
}

/** Holes narrower than this are below the accuracy of the offset itself. */
const NOISE_WIDTH = 0.05;
/** Holes narrower than this are kept but will not survive printing. */
const SMALL_COUNTER_WIDTH = 2;

function move(p: Point, by: Point, sign: 1 | -1): Point {
  return { x: p.x + sign * by.x, y: p.y + sign * by.y };
}
function moveSegments<T extends { p0: Point; p1: Point; p2: Point; p3: Point }>(
  segments: T[],
  by: Point,
  sign: 1 | -1,
): { p0: Point; p1: Point; p2: Point; p3: Point }[] {
  return segments.map((s) => ({
    p0: move(s.p0, by, sign),
    p1: move(s.p1, by, sign),
    p2: move(s.p2, by, sign),
    p3: move(s.p3, by, sign),
  }));
}

/** Checks the input, then builds the loops of one stroke relative to `origin`. */
function prepare(
  centerline: Centerline,
  nib: NibParams,
  owner: number,
  origin: Point,
): { loops: Loop[]; diagnostics: Diagnostic[] } {
  const fail = (code: string, message: string, severity: "error" | "warning" = "error") => ({
    loops: [],
    diagnostics: [{ code, severity, message }],
  });
  if (!(nib.width > 0 && nib.width <= MAX_COORDINATE)) {
    return fail(
      "INVALID_NIB",
      "Nib width must be a positive number of font units; stroke not expanded.",
    );
  }
  if (centerline.segments.length === 0) {
    return fail(
      "EMPTY_CENTERLINE",
      "The stroke has no centerline, so it has no outline.",
      "warning",
    );
  }
  if (!centerline.segments.every(segmentIsUsable)) {
    return fail(
      "INVALID_COORDINATES",
      `The centerline has a non-finite coordinate or one beyond ${MAX_COORDINATE}; stroke not expanded.`,
    );
  }
  const local = {
    segments: moveSegments(centerline.segments, origin, -1),
    closed: centerline.closed,
  };
  const built = strokeLoops(local, nib, owner);
  return { loops: built.loops, diagnostics: describe(built) };
}

function describe({ tightSpots, bevelledMiters, gaps }: StrokeLoops): Diagnostic[] {
  const out: Diagnostic[] = [];
  if (gaps > 0) {
    out.push({
      code: "CENTERLINE_GAP",
      severity: "warning",
      message: `The centerline is not connected at ${gaps} place(s).`,
    });
  }
  if (tightSpots > 0) {
    out.push({
      code: "TIGHT_CURVATURE",
      severity: "info",
      message: `This stroke bends more sharply than the nib is wide in ${tightSpots} place(s), so the inside of the bend has a corner. If it looks right to you, leave it.`,
    });
  }
  if (bevelledMiters > 0) {
    out.push({
      code: "MITER_LIMIT",
      severity: "info",
      message: `${bevelledMiters} corner(s) exceed the miter limit of ${MITER_LIMIT} and are bevelled.`,
    });
  }
  return out;
}

function perimeter(c: Contour): number {
  return c.segments.reduce(
    (sum, s) => sum + dist(s.p0, s.p1) + dist(s.p1, s.p2) + dist(s.p2, s.p3),
    0,
  );
}

/** Outer contours are always kept. Only holes too thin to be real are filled, and reported. */
function reviewHoles(contours: UnionContour[]): {
  kept: UnionContour[];
  diagnostics: Diagnostic[];
} {
  const diagnostics: Diagnostic[] = [];
  let filled = 0;
  let small = 0;
  const kept = contours.filter((c) => {
    const area = signedArea(c);
    if (area > 0) return true;
    const width = (-2 * area) / perimeter(c);
    if (width < NOISE_WIDTH) {
      filled++;
      return false;
    }
    if (width < SMALL_COUNTER_WIDTH) small++;
    return true;
  });
  if (filled > 0) {
    diagnostics.push({
      code: "HAIRLINE_HOLE_FILLED",
      severity: "warning",
      message: `${filled} hole(s) narrower than ${NOISE_WIDTH} units were filled; the strokes there almost touch.`,
    });
  }
  if (small > 0) {
    diagnostics.push({
      code: "SMALL_COUNTER",
      severity: "warning",
      message: `${small} enclosed space(s) are narrower than ${SMALL_COUNTER_WIDTH} units. They were kept; check they are intended.`,
    });
  }
  return { kept, diagnostics };
}

const originOf = (centerlines: Centerline[]): Point =>
  centerlines.find((c) => c.segments.length > 0 && c.segments.every(segmentIsUsable))?.segments[0]
    ?.p0 ?? {
    x: 0,
    y: 0,
  };

const restore = (contours: Contour[], origin: Point): Contour[] =>
  contours.map((c) => ({ segments: moveSegments(c.segments, origin, 1) }));

/** Constant-width outline of one stroke, with its own overlaps already merged. */
export function expandStroke(centerline: Centerline, nib: NibParams): OutlineResult {
  const origin = originOf([centerline]);
  const { loops, diagnostics } = prepare(centerline, nib, 0, origin);
  const union = unionLoops(loops);
  if (!union.ok) {
    // The unmerged loops still fill correctly under the nonzero rule.
    diagnostics.push({
      code: "UNION_FAILED",
      severity: "error",
      message: "Overlaps in the stroke could not be merged; the outline has overlapping contours.",
    });
    const raw = loops.map((loop) => ({ segments: loop.map((c) => c.segment) }));
    return { outline: { contours: restore(raw, origin) }, diagnostics };
  }
  const { kept, diagnostics: holes } = reviewHoles(union.contours);
  return { outline: { contours: restore(kept, origin) }, diagnostics: [...diagnostics, ...holes] };
}

/** Outline of all strokes with overlaps merged. Marks that do not touch stay separate. */
export function expandGlyph(strokes: Stroke[]): OutlineResult {
  const origin = originOf(strokes.map((s) => s.centerline));
  const diagnostics: Diagnostic[] = [];
  const loops: Loop[] = [];
  const drawn: number[] = [];
  strokes.forEach((stroke, i) => {
    const prepared = prepare(stroke.centerline, stroke.nib, i, origin);
    for (const d of prepared.diagnostics) diagnostics.push({ ...d, strokeId: stroke.id });
    if (prepared.loops.length > 0) drawn.push(i);
    for (const loop of prepared.loops) loops.push(loop);
  });
  const union = unionLoops(loops);
  if (!union.ok) {
    diagnostics.push({
      code: "UNION_FAILED",
      severity: "error",
      message: "Overlapping strokes could not be merged; the outline has overlapping contours.",
    });
    const contours = drawn.flatMap((i) => {
      const { centerline, nib } = strokes[i]!;
      return expandStroke(centerline, nib).outline.contours;
    });
    return { outline: { contours }, diagnostics };
  }
  const { kept, diagnostics: holes } = reviewHoles(union.contours);
  diagnostics.push(...holes);

  const visible = new Set(union.contours.flatMap((c) => [...c.owners]));
  for (const i of drawn) {
    if (visible.has(i)) continue;
    diagnostics.push({
      code: "STROKE_HIDDEN",
      severity: "warning",
      message: "This stroke is completely covered by others and does not show in the outline.",
      strokeId: strokes[i]!.id,
    });
  }
  const merged = kept.filter((c) => c.owners.size > 1).length;
  if (merged > 0) {
    diagnostics.push({
      code: "STROKES_MERGED",
      severity: "info",
      message: `Overlapping strokes were merged in ${merged} contour(s).`,
    });
  }
  return { outline: { contours: restore(kept, origin) }, diagnostics };
}

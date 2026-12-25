import type { Centerline, CubicSegment, Outline, Point } from "@harf/domain";

function num(v: number): string {
  // A corrupt coordinate must be visible to the caller, not drawn as something else.
  if (!Number.isFinite(v)) throw new RangeError("Cannot write a non-finite coordinate to SVG");
  const r = Math.round(v * 1000) / 1000;
  // Beyond 1e21 JavaScript switches to exponents, which SVG also accepts.
  return String(r === 0 ? 0 : r);
}
const pt = (p: Point): string => `${num(p.x)} ${num(p.y)}`;

function pathOf(segments: CubicSegment[], closed: boolean): string {
  const parts: string[] = [];
  let last: Point | undefined;
  for (const s of segments) {
    if (!last || last.x !== s.p0.x || last.y !== s.p0.y) parts.push(`M${pt(s.p0)}`);
    parts.push(`C${pt(s.p1)} ${pt(s.p2)} ${pt(s.p3)}`);
    last = s.p3;
  }
  if (closed && segments.length > 0) parts.push("Z");
  return parts.join("");
}

/** SVG path data in font units with Y up; the caller applies any flip. */
export function centerlineToSvgPath(c: Centerline): string {
  return pathOf(c.segments, c.closed);
}

/** SVG path data in font units with Y up. Fill with the nonzero rule. */
export function outlineToSvgPath(o: Outline): string {
  return o.contours.map((c) => pathOf(c.segments, true)).join("");
}

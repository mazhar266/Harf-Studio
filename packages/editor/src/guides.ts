import type { GlyphRecord, Outline } from "@harf/domain";
import type { Bounds } from "./view.ts";

/** Horizontal references. Drawing aids only: they are not font metrics. */
export interface Guides {
  ascender: number;
  descender: number;
}

export function defaultGuides(unitsPerEm: number): Guides {
  return { ascender: Math.round(unitsPerEm * 0.8), descender: Math.round(unitsPerEm * -0.4) };
}

/** Tight bounds of the outline, from the extrema of each cubic. */
export function outlineBounds(outline: Outline): Bounds | undefined {
  let bounds: Bounds | undefined;
  for (const contour of outline.contours) {
    for (const s of contour.segments) {
      const [minX, maxX] = extent(s.p0.x, s.p1.x, s.p2.x, s.p3.x);
      const [minY, maxY] = extent(s.p0.y, s.p1.y, s.p2.y, s.p3.y);
      bounds = bounds
        ? {
            minX: Math.min(bounds.minX, minX),
            minY: Math.min(bounds.minY, minY),
            maxX: Math.max(bounds.maxX, maxX),
            maxY: Math.max(bounds.maxY, maxY),
          }
        : { minX, minY, maxX, maxY };
    }
  }
  return bounds;
}

function extent(a: number, b: number, c: number, d: number): [number, number] {
  let min = Math.min(a, d);
  let max = Math.max(a, d);
  if (b >= min && b <= max && c >= min && c <= max) return [min, max];
  // Roots of the derivative: qa t^2 + qb t + qc = 0.
  const qa = -a + 3 * b - 3 * c + d;
  const qb = 2 * (a - 2 * b + c);
  const qc = b - a;
  const roots: number[] = [];
  if (Math.abs(qa) < 1e-9) {
    if (qb !== 0) roots.push(-qc / qb);
  } else {
    const disc = qb * qb - 4 * qa * qc;
    if (disc >= 0) {
      const r = Math.sqrt(disc);
      roots.push((-qb + r) / (2 * qa), (-qb - r) / (2 * qa));
    }
  }
  for (const t of roots) {
    if (t <= 0 || t >= 1) continue;
    const u = 1 - t;
    const v = u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  return [min, max];
}

/** What "fit" shows: the glyph's metric box and all of its artwork. */
export function glyphFrame(glyph: GlyphRecord, guides: Guides): Bounds {
  const b: Bounds = {
    minX: 0,
    maxX: Math.max(glyph.metrics.advanceWidth, 1),
    minY: guides.descender,
    maxY: guides.ascender,
  };
  for (const stroke of glyph.strokes) {
    const r = stroke.nib.width / 2;
    for (const s of stroke.centerline.segments) {
      for (const p of [s.p0, s.p1, s.p2, s.p3]) {
        b.minX = Math.min(b.minX, p.x - r);
        b.maxX = Math.max(b.maxX, p.x + r);
        b.minY = Math.min(b.minY, p.y - r);
        b.maxY = Math.max(b.maxY, p.y + r);
      }
    }
  }
  return b;
}

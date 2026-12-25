/**
 * Shared contract, version 1. Changing anything here affects every package:
 * see docs/architecture/contracts.md.
 *
 * All geometry is in font units, Y up, baseline at y = 0. Never store screen
 * coordinates.
 */
export const SCHEMA_VERSION = 1;

/** Opaque, stable within a pinned source: `<sourceId>:<glyphName>`. */
export type GlyphKey = string;

export interface Point {
  x: number;
  y: number;
}

/** One raw pointer sample. Never discarded or altered after capture. */
export interface Sample extends Point {
  /** Milliseconds since the stroke started. */
  t: number;
  /** Diagnostics only; must not affect monoline appearance. */
  pressure?: number;
  tiltX?: number;
  tiltY?: number;
}

export interface CubicSegment {
  p0: Point;
  p1: Point;
  p2: Point;
  p3: Point;
}

/** Editable centerline. A dot is a single degenerate segment (all points equal). */
export interface Centerline {
  segments: CubicSegment[];
  closed: boolean;
}

export interface NibParams {
  /** Full nib width in font units. */
  width: number;
  cap: "round" | "butt";
  join: "round" | "miter";
}

export interface Stroke {
  id: string;
  samples: Sample[];
  centerline: Centerline;
  nib: NibParams;
  /** True once a person has edited the centerline, so it is never refitted silently. */
  edited: boolean;
}

/** Closed contour of cubic segments. Outer contours counter-clockwise, holes clockwise. */
export interface Contour {
  segments: CubicSegment[];
}

/** Derived from strokes; always reproducible, never the master. */
export interface Outline {
  contours: Contour[];
}

export interface Anchor extends Point {
  name: string;
}

export interface GlyphMetrics {
  advanceWidth: number;
}

export type GlyphStatus = "not_started" | "draft" | "needs_review" | "approved";

export interface GlyphRecord {
  schemaVersion: 1;
  glyphKey: GlyphKey;
  strokes: Stroke[];
  metrics: GlyphMetrics;
  anchors: Anchor[];
  status: GlyphStatus;
  /** Increments on every saved artwork change. */
  revision: number;
}

export interface ProjectManifest {
  schemaVersion: 1;
  projectId: string;
  name: string;
  /** Matches a sources/*.source.json id, or "synthetic" for generic fixtures. */
  sourceId: string;
  unitsPerEm: number;
  defaultNib: NibParams;
  /** ISO 8601. */
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  manifest: ProjectManifest;
  glyphs: GlyphRecord[];
}

export type DiagnosticSeverity = "error" | "warning" | "info";

/** Failures are reported, never silently repaired. */
export interface Diagnostic {
  code: string;
  severity: DiagnosticSeverity;
  message: string;
  strokeId?: string;
  glyphKey?: GlyphKey;
}

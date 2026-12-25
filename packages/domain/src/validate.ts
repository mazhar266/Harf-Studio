import {
  SCHEMA_VERSION,
  type Anchor,
  type Centerline,
  type CubicSegment,
  type GlyphRecord,
  type GlyphStatus,
  type NibParams,
  type Point,
  type ProjectManifest,
  type Sample,
  type Stroke,
} from "./types.ts";

/** Bounds on untrusted input. schemas/*.schema.json repeats them; a test keeps both in step. */
export const LIMITS = {
  /** Largest absolute coordinate, in font units. */
  coordinate: 1_000_000,
  /** Longest stroke, in milliseconds (one day). */
  strokeDuration: 86_400_000,
  nibWidth: 10_000,
  /** OpenType head.unitsPerEm range. */
  minUnitsPerEm: 16,
  maxUnitsPerEm: 16_384,
  nameLength: 200,
  strokeIdLength: 64,
  anchorNameLength: 64,
  strokesPerGlyph: 1_000,
  samplesPerStroke: 100_000,
  segmentsPerStroke: 100_000,
  anchorsPerGlyph: 256,
} as const;

export type ValidationCode =
  | "invalid_type"
  | "missing_field"
  | "unknown_field"
  | "not_finite"
  | "out_of_range"
  | "invalid_length"
  | "invalid_format"
  | "invalid_value"
  | "duplicate"
  | "unsupported_schema_version";

export class ValidationError extends Error {
  override readonly name = "ValidationError";
  readonly code: ValidationCode;
  /** JSON Pointer to the offending value; "" is the document itself. */
  readonly path: string;

  constructor(code: ValidationCode, path: string, message: string) {
    super(`${path || "/"}: ${message}`);
    this.code = code;
    this.path = path;
  }
}

// Lengths keep an encoded glyph key under the 255-byte file name limit.
const SOURCE_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const GLYPH_KEY = /^[a-z0-9][a-z0-9-]{0,47}:[!-~]{1,63}$/;
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const TIMESTAMP =
  /^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]{1,9})?Z$/;
// eslint-disable-next-line no-control-regex -- control characters are what this rejects
const TEXT = /^[^\u0000-\u001f\u007f-\u009f]*$/;

type Fields = Record<string, unknown>;

function fail(code: ValidationCode, path: string, message: string): never {
  throw new ValidationError(code, path, message);
}

function record(u: unknown, path: string): Fields {
  if (typeof u !== "object" || u === null || Array.isArray(u)) {
    fail("invalid_type", path, "expected an object");
  }
  return u as Fields;
}

function object(
  u: unknown,
  path: string,
  required: readonly string[],
  optional: readonly string[] = [],
): Fields {
  const o = record(u, path);
  for (const key of required) {
    if (!Object.hasOwn(o, key))
      fail("missing_field", `${path}/${key}`, "required field is missing");
  }
  for (const key of Object.keys(o)) {
    if (!required.includes(key) && !optional.includes(key)) {
      const pointer = key.slice(0, 64).replaceAll("~", "~0").replaceAll("/", "~1");
      fail("unknown_field", `${path}/${pointer}`, "unknown field");
    }
  }
  return o;
}

function number(u: unknown, path: string, min: number, max: number): number {
  if (typeof u !== "number") fail("invalid_type", path, "expected a number");
  if (!Number.isFinite(u)) fail("not_finite", path, "expected a finite number");
  if (u < min || u > max) fail("out_of_range", path, `expected ${min} to ${max}, got ${u}`);
  return u;
}

function integer(u: unknown, path: string, min: number, max: number): number {
  const n = number(u, path, min, max);
  if (!Number.isInteger(n)) fail("invalid_value", path, "expected an integer");
  return n;
}

function boolean(u: unknown, path: string): boolean {
  if (typeof u !== "boolean") fail("invalid_type", path, "expected a boolean");
  return u;
}

function oneOf<T extends string>(u: unknown, path: string, allowed: readonly T[]): T {
  if (typeof u !== "string") fail("invalid_type", path, "expected a string");
  if (!(allowed as readonly string[]).includes(u)) {
    fail("invalid_value", path, `expected one of ${allowed.join(", ")}`);
  }
  return u as T;
}

function matching(u: unknown, path: string, pattern: RegExp, what: string): string {
  if (typeof u !== "string") fail("invalid_type", path, "expected a string");
  if (!pattern.test(u)) fail("invalid_format", path, `expected ${what}`);
  return u;
}

/** Non-empty text without control characters or lone surrogates; length is in code points. */
function text(u: unknown, path: string, maxLength: number): string {
  if (typeof u !== "string") fail("invalid_type", path, "expected a string");
  if (u.length === 0 || u.length > maxLength * 2 || [...u].length > maxLength) {
    fail("invalid_length", path, `expected 1 to ${maxLength} characters`);
  }
  if (!TEXT.test(u)) fail("invalid_format", path, "control characters are not allowed");
  if (/\p{Surrogate}/u.test(u)) fail("invalid_format", path, "text is not well-formed Unicode");
  return u;
}

function timestamp(u: unknown, path: string): string {
  const s = matching(u, path, TIMESTAMP, "a UTC ISO 8601 timestamp ending in Z");
  // Catches dates such as 30 February, which JavaScript would roll over.
  const seconds = s.slice(0, 19);
  const date = new Date(`${seconds}Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 19) !== seconds) {
    fail("invalid_format", path, "date does not exist");
  }
  return s;
}

function list<T>(
  u: unknown,
  path: string,
  maxItems: number,
  parse: (item: unknown, path: string) => T,
): T[] {
  if (!Array.isArray(u)) fail("invalid_type", path, "expected an array");
  if (u.length > maxItems) fail("invalid_length", path, `expected at most ${maxItems} items`);
  // Array.from also visits holes, which map would skip.
  return Array.from(u as unknown[], (item, i) => parse(item, `${path}/${i}`));
}

function unique(values: readonly string[], path: string, field: string): void {
  const seen = new Set<string>();
  values.forEach((value, i) => {
    if (seen.has(value)) fail("duplicate", `${path}/${i}/${field}`, "value is already used");
    seen.add(value);
  });
}

function schemaVersion(u: unknown): 1 {
  // Checked before anything else: a newer document may legitimately have other fields.
  const o = record(u, "");
  const path = "/schemaVersion";
  if (!Object.hasOwn(o, "schemaVersion")) fail("missing_field", path, "required field is missing");
  const version = integer(o["schemaVersion"], path, 1, Number.MAX_SAFE_INTEGER);
  if (version !== SCHEMA_VERSION) {
    fail(
      "unsupported_schema_version",
      path,
      `version ${version} is newer than the supported version ${SCHEMA_VERSION}`,
    );
  }
  return SCHEMA_VERSION;
}

const coordinate = (u: unknown, path: string) =>
  number(u, path, -LIMITS.coordinate, LIMITS.coordinate);

function point(u: unknown, path: string): Point {
  const o = object(u, path, ["x", "y"]);
  return { x: coordinate(o["x"], `${path}/x`), y: coordinate(o["y"], `${path}/y`) };
}

function sample(u: unknown, path: string): Sample {
  const o = object(u, path, ["x", "y", "t"], ["pressure", "tiltX", "tiltY"]);
  const s: Sample = {
    x: coordinate(o["x"], `${path}/x`),
    y: coordinate(o["y"], `${path}/y`),
    t: number(o["t"], `${path}/t`, 0, LIMITS.strokeDuration),
  };
  if (Object.hasOwn(o, "pressure")) s.pressure = number(o["pressure"], `${path}/pressure`, 0, 1);
  if (Object.hasOwn(o, "tiltX")) s.tiltX = number(o["tiltX"], `${path}/tiltX`, -90, 90);
  if (Object.hasOwn(o, "tiltY")) s.tiltY = number(o["tiltY"], `${path}/tiltY`, -90, 90);
  return s;
}

function segment(u: unknown, path: string): CubicSegment {
  const o = object(u, path, ["p0", "p1", "p2", "p3"]);
  return {
    p0: point(o["p0"], `${path}/p0`),
    p1: point(o["p1"], `${path}/p1`),
    p2: point(o["p2"], `${path}/p2`),
    p3: point(o["p3"], `${path}/p3`),
  };
}

function centerline(u: unknown, path: string): Centerline {
  const o = object(u, path, ["segments", "closed"]);
  return {
    segments: list(o["segments"], `${path}/segments`, LIMITS.segmentsPerStroke, segment),
    closed: boolean(o["closed"], `${path}/closed`),
  };
}

function nib(u: unknown, path: string): NibParams {
  const o = object(u, path, ["width", "cap", "join"]);
  const width = number(o["width"], `${path}/width`, 0, LIMITS.nibWidth);
  if (width === 0) fail("out_of_range", `${path}/width`, "width must be greater than 0");
  return {
    width,
    cap: oneOf(o["cap"], `${path}/cap`, ["round", "butt"]),
    join: oneOf(o["join"], `${path}/join`, ["round", "miter"]),
  };
}

function stroke(u: unknown, path: string): Stroke {
  const o = object(u, path, ["id", "samples", "centerline", "nib", "edited"]);
  return {
    id: text(o["id"], `${path}/id`, LIMITS.strokeIdLength),
    samples: list(o["samples"], `${path}/samples`, LIMITS.samplesPerStroke, sample),
    centerline: centerline(o["centerline"], `${path}/centerline`),
    nib: nib(o["nib"], `${path}/nib`),
    edited: boolean(o["edited"], `${path}/edited`),
  };
}

function anchor(u: unknown, path: string): Anchor {
  const o = object(u, path, ["name", "x", "y"]);
  return {
    name: text(o["name"], `${path}/name`, LIMITS.anchorNameLength),
    x: coordinate(o["x"], `${path}/x`),
    y: coordinate(o["y"], `${path}/y`),
  };
}

const STATUSES: readonly GlyphStatus[] = ["not_started", "draft", "needs_review", "approved"];

/**
 * Validates untrusted input and returns a fresh, independent copy.
 * Values are never repaired, rounded or dropped: anything unexpected throws.
 * @throws {ValidationError}
 */
export function parseGlyphRecord(u: unknown): GlyphRecord {
  const version = schemaVersion(u);
  const o = object(u, "", [
    "schemaVersion",
    "glyphKey",
    "strokes",
    "metrics",
    "anchors",
    "status",
    "revision",
  ]);
  const glyphKey = matching(o["glyphKey"], "/glyphKey", GLYPH_KEY, "<sourceId>:<glyphName>");
  const strokes = list(o["strokes"], "/strokes", LIMITS.strokesPerGlyph, stroke);
  unique(
    strokes.map((s) => s.id),
    "/strokes",
    "id",
  );
  const metrics = object(o["metrics"], "/metrics", ["advanceWidth"]);
  const anchors = list(o["anchors"], "/anchors", LIMITS.anchorsPerGlyph, anchor);
  unique(
    anchors.map((a) => a.name),
    "/anchors",
    "name",
  );
  return {
    schemaVersion: version,
    glyphKey,
    strokes,
    metrics: {
      advanceWidth: number(metrics["advanceWidth"], "/metrics/advanceWidth", 0, LIMITS.coordinate),
    },
    anchors,
    status: oneOf(o["status"], "/status", STATUSES),
    revision: integer(o["revision"], "/revision", 0, Number.MAX_SAFE_INTEGER),
  };
}

/**
 * Validates untrusted input and returns a fresh, independent copy.
 * @throws {ValidationError}
 */
export function parseProjectManifest(u: unknown): ProjectManifest {
  const version = schemaVersion(u);
  const o = object(u, "", [
    "schemaVersion",
    "projectId",
    "name",
    "sourceId",
    "unitsPerEm",
    "defaultNib",
    "createdAt",
    "updatedAt",
  ]);
  return {
    schemaVersion: version,
    projectId: matching(o["projectId"], "/projectId", PROJECT_ID, "1 to 64 letters, digits or -"),
    name: text(o["name"], "/name", LIMITS.nameLength),
    sourceId: matching(o["sourceId"], "/sourceId", SOURCE_ID, "a lowercase source ID"),
    unitsPerEm: integer(o["unitsPerEm"], "/unitsPerEm", LIMITS.minUnitsPerEm, LIMITS.maxUnitsPerEm),
    defaultNib: nib(o["defaultNib"], "/defaultNib"),
    createdAt: timestamp(o["createdAt"], "/createdAt"),
    updatedAt: timestamp(o["updatedAt"], "/updatedAt"),
  };
}

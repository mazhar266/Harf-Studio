import * as fc from "fast-check";
import { LIMITS, type GlyphRecord, type NibParams, type ProjectManifest } from "../src/index.ts";

/** Includes -0 and values with no short decimal form. */
const between = (min: number, max: number) => fc.double({ min, max, noNaN: true });
const coordinate = between(-LIMITS.coordinate, LIMITS.coordinate);

/** Plain objects only: null-prototype ones cannot come from JSON or structured clone. */
const record = <T>(model: { [K in keyof T]: fc.Arbitrary<T[K]> }) =>
  fc.record(model, { noNullPrototype: true });

const point = record({ x: coordinate, y: coordinate });

const sample = fc.record(
  {
    x: coordinate,
    y: coordinate,
    t: between(0, LIMITS.strokeDuration),
    pressure: between(0, 1),
    tiltX: between(-90, 90),
    tiltY: between(-90, 90),
  },
  { requiredKeys: ["x", "y", "t"], noNullPrototype: true },
);

const nib: fc.Arbitrary<NibParams> = record({
  width: between(0.001, LIMITS.nibWidth),
  cap: fc.constantFrom("round" as const, "butt" as const),
  join: fc.constantFrom("round" as const, "miter" as const),
});

const text = (maxLength: number) =>
  fc
    .string({ unit: "grapheme", minLength: 1, maxLength: 20 })
    // eslint-disable-next-line no-control-regex -- the validator rejects control characters
    .filter((s) => !/[\u0000-\u001f\u007f-\u009f]/.test(s) && [...s].length <= maxLength);

const sourceId = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,47}$/);

export const glyphKey = fc
  .tuple(sourceId, fc.stringMatching(/^[!-~]{1,63}$/))
  .map(([source, name]) => `${source}:${name}`);

const stroke = record({
  id: text(LIMITS.strokeIdLength),
  samples: fc.array(sample, { maxLength: 8 }),
  centerline: record({
    segments: fc.array(record({ p0: point, p1: point, p2: point, p3: point }), { maxLength: 4 }),
    closed: fc.boolean(),
  }),
  nib,
  edited: fc.boolean(),
});

export const glyphRecord: fc.Arbitrary<GlyphRecord> = record({
  schemaVersion: fc.constant(1 as const),
  glyphKey,
  strokes: fc.uniqueArray(stroke, { maxLength: 4, selector: (s) => s.id }),
  metrics: record({ advanceWidth: between(0, LIMITS.coordinate) }),
  anchors: fc.uniqueArray(
    record({ name: text(LIMITS.anchorNameLength), x: coordinate, y: coordinate }),
    { maxLength: 4, selector: (a) => a.name },
  ),
  status: fc.constantFrom("not_started", "draft", "needs_review", "approved"),
  revision: fc.maxSafeNat(),
});

const timestamp = fc
  .date({ min: new Date("1970-01-01"), max: new Date("2100-01-01"), noInvalidDate: true })
  .map((d) => d.toISOString());

export const projectManifest: fc.Arbitrary<ProjectManifest> = record({
  schemaVersion: fc.constant(1 as const),
  projectId: fc.uuid(),
  name: text(LIMITS.nameLength),
  sourceId,
  unitsPerEm: fc.integer({ min: LIMITS.minUnitsPerEm, max: LIMITS.maxUnitsPerEm }),
  defaultNib: nib,
  createdAt: timestamp,
  updatedAt: timestamp,
});

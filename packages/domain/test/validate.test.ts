import { readFileSync } from "node:fs";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  LIMITS,
  parseGlyphRecord,
  parseProjectManifest,
  ValidationError,
  type GlyphRecord,
  type ProjectManifest,
} from "../src/index.ts";
import { glyphRecord, projectManifest } from "./arbitraries.ts";
import { matches, type Schema } from "./json-schema.ts";

const point = { x: 1, y: 2 };
const glyph = (): GlyphRecord => ({
  schemaVersion: 1,
  glyphKey: "synthetic:shape.1",
  strokes: [
    {
      id: "s1",
      samples: [{ x: 0.1, y: -5, t: 0, pressure: 0.5, tiltX: -10, tiltY: 20 }],
      centerline: { segments: [{ p0: point, p1: point, p2: point, p3: point }], closed: false },
      nib: { width: 80, cap: "round", join: "round" },
      edited: false,
    },
  ],
  metrics: { advanceWidth: 600 },
  anchors: [{ name: "top", x: 1, y: 2 }],
  status: "draft",
  revision: 3,
});
const manifest = (): ProjectManifest => ({
  schemaVersion: 1,
  projectId: "p-1",
  name: "Test",
  sourceId: "synthetic",
  unitsPerEm: 1000,
  defaultNib: { width: 80, cap: "round", join: "round" },
  createdAt: "2026-01-02T03:04:05.678Z",
  updatedAt: "2026-01-02T03:04:05Z",
});

type Path = (string | number)[];
const REMOVE = Symbol("remove");

function withValue(document: unknown, path: Path, value: unknown): unknown {
  const copy = structuredClone(document);
  let target = copy as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) target = target[key] as typeof target;
  const last = path.at(-1)!;
  if (value !== REMOVE) target[last] = value;
  else if (Array.isArray(target)) target.splice(Number(last), 1);
  else delete target[last];
  return copy;
}

function errorOf(run: () => unknown): ValidationError {
  try {
    run();
  } catch (error) {
    if (error instanceof ValidationError) return error;
    throw error;
  }
  throw new Error("expected a ValidationError");
}

const sample0: Path = ["strokes", 0, "samples", 0];
const glyphCases: [string, Path, unknown, string][] = [
  ["missing field", ["status"], REMOVE, "missing_field"],
  ["missing nested field", [...sample0, "t"], REMOVE, "missing_field"],
  ["unknown field", ["extra"], 1, "unknown_field"],
  ["unknown nested field", [...sample0, "twist"], 1, "unknown_field"],
  ["number as string", [...sample0, "x"], "1", "invalid_type"],
  ["null optional", [...sample0, "pressure"], null, "invalid_type"],
  ["coordinate out of range", [...sample0, "x"], LIMITS.coordinate + 1, "out_of_range"],
  ["negative time", [...sample0, "t"], -1, "out_of_range"],
  ["pressure above 1", [...sample0, "pressure"], 1.1, "out_of_range"],
  ["tilt out of range", [...sample0, "tiltX"], 91, "out_of_range"],
  ["array as object", ["metrics"], [], "invalid_type"],
  ["object as array", ["strokes"], {}, "invalid_type"],
  ["zero nib", ["strokes", 0, "nib", "width"], 0, "out_of_range"],
  ["unknown cap", ["strokes", 0, "nib", "cap"], "square", "invalid_value"],
  ["empty stroke ID", ["strokes", 0, "id"], "", "invalid_length"],
  ["control character", ["anchors", 0, "name"], "a\u0000", "invalid_format"],
  ["long anchor name", ["anchors", 0, "name"], "a".repeat(65), "invalid_length"],
  ["too many anchors", ["anchors"], Array(257).fill({ name: "a", x: 0, y: 0 }), "invalid_length"],
  ["key without a source", ["glyphKey"], "alef", "invalid_format"],
  ["key with a space", ["glyphKey"], "synthetic:a b", "invalid_format"],
  ["unknown status", ["status"], "done", "invalid_value"],
  ["fractional revision", ["revision"], 1.5, "invalid_value"],
  ["negative revision", ["revision"], -1, "out_of_range"],
  ["version 0", ["schemaVersion"], 0, "out_of_range"],
  ["newer version", ["schemaVersion"], 2, "unsupported_schema_version"],
  ["missing version", ["schemaVersion"], REMOVE, "missing_field"],
];
const manifestCases: [string, Path, unknown, string][] = [
  ["path in project ID", ["projectId"], "../x", "invalid_format"],
  ["empty name", ["name"], "", "invalid_length"],
  ["long name", ["name"], "a".repeat(201), "invalid_length"],
  ["uppercase source ID", ["sourceId"], "Synthetic", "invalid_format"],
  ["small em", ["unitsPerEm"], 15, "out_of_range"],
  ["large em", ["unitsPerEm"], 16385, "out_of_range"],
  ["fractional em", ["unitsPerEm"], 1000.5, "invalid_value"],
  ["local time", ["createdAt"], "2026-01-02T03:04:05", "invalid_format"],
  ["month 13", ["updatedAt"], "2026-13-02T03:04:05Z", "invalid_format"],
  ["newer version", ["schemaVersion"], 2, "unsupported_schema_version"],
];

/** Rules that JSON Schema cannot express, as stated in each schema's description. */
const semanticGlyphCases: [string, Path, unknown, string][] = [
  ["duplicate stroke ID", ["strokes"], Array(2).fill(glyph().strokes[0]), "duplicate"],
  ["duplicate anchor", ["anchors"], Array(2).fill(glyph().anchors[0]), "duplicate"],
  ["lone surrogate", ["anchors", 0, "name"], "\ud800", "invalid_format"],
  ["NaN", [...sample0, "x"], NaN, "not_finite"],
  ["Infinity", [...sample0, "x"], Infinity, "not_finite"],
];

const schema = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../schemas/${name}.schema.json`, import.meta.url), "utf8"),
  ) as Schema;
const glyphSchema = schema("glyph");
const manifestSchema = schema("project");

describe("parseGlyphRecord", () => {
  it.each([...glyphCases, ...semanticGlyphCases])("rejects %s", (_, path, value, code) => {
    const error = errorOf(() => parseGlyphRecord(withValue(glyph(), path, value)));
    expect(error.code).toBe(code);
    expect(error.path.startsWith(`/${path.join("/")}`)).toBe(true);
  });

  it.each([undefined, null, 1, "x", []])("rejects %j as a document", (value) => {
    expect(errorOf(() => parseGlyphRecord(value))).toMatchObject({
      code: "invalid_type",
      path: "",
    });
  });

  it("reports a newer version ahead of fields it does not know", () => {
    const newer = { schemaVersion: 2, somethingNew: true };
    expect(errorOf(() => parseGlyphRecord(newer)).code).toBe("unsupported_schema_version");
  });

  it("rejects __proto__ from JSON and escapes odd names in the path", () => {
    const text = JSON.stringify(glyph());
    const polluted = JSON.parse(`{"__proto__":{"x":1},${text.slice(1)}`);
    expect(errorOf(() => parseGlyphRecord(polluted)).code).toBe("unknown_field");
    expect(errorOf(() => parseGlyphRecord({ ...glyph(), "a/b~": 1 })).path).toBe("/a~1b~0");
  });

  it("returns an equal but independent copy", async () => {
    await fc.assert(
      fc.property(glyphRecord, (g) => {
        const parsed = parseGlyphRecord(g);
        expect(parsed).toStrictEqual(g);
        expect(parsed.strokes).not.toBe(g.strokes);
        expect(parsed.metrics).not.toBe(g.metrics);
      }),
    );
  });

  it("only ever throws ValidationError", async () => {
    await fc.assert(
      fc.property(fc.anything(), (value) => {
        errorOf(() => parseGlyphRecord(value));
        errorOf(() => parseGlyphRecord({ ...glyph(), strokes: [value] }));
      }),
    );
  });
});

describe("parseProjectManifest", () => {
  it.each(manifestCases)("rejects %s", (_, path, value, code) => {
    const error = errorOf(() => parseProjectManifest(withValue(manifest(), path, value)));
    expect(error).toMatchObject({ code, path: `/${path.join("/")}` });
  });

  it("rejects a date that does not exist", () => {
    const value = { ...manifest(), createdAt: "2026-02-30T00:00:00Z" };
    expect(errorOf(() => parseProjectManifest(value)).code).toBe("invalid_format");
  });

  it("returns an equal copy", async () => {
    await fc.assert(
      fc.property(projectManifest, (m) => {
        expect(parseProjectManifest(m)).toStrictEqual(m);
      }),
    );
  });
});

describe("schemas/*.schema.json agree with the validators", () => {
  it("accept what the validators accept", async () => {
    await fc.assert(fc.property(glyphRecord, (g) => matches(glyphSchema, g)));
    await fc.assert(fc.property(projectManifest, (m) => matches(manifestSchema, m)));
  });

  it.each(glyphCases)("glyph schema rejects %s", (_, path, value) => {
    expect(matches(glyphSchema, withValue(glyph(), path, value))).toBe(false);
  });

  it.each(manifestCases)("project schema rejects %s", (_, path, value) => {
    expect(matches(manifestSchema, withValue(manifest(), path, value))).toBe(false);
  });

  const accepts = (parse: (u: unknown) => unknown, value: unknown) => {
    try {
      parse(value);
      return true;
    } catch {
      return false;
    }
  };

  /** Every location in a document, so each field and bound gets probed. */
  function paths(value: unknown, at: Path = []): Path[] {
    if (typeof value !== "object" || value === null) return [at];
    return [
      ...(at.length ? [at] : []),
      ...Object.entries(value).flatMap(([key, v]) =>
        paths(v, [...at, Array.isArray(value) ? Number(key) : key]),
      ),
    ];
  }

  const bounds = Object.values(LIMITS).flatMap((n) => [n, -n, n + 1, -n - 1, n - 0.5]);
  const lengths = [LIMITS.nameLength, LIMITS.strokeIdLength, 48, 63];
  const probes = [
    REMOVE,
    null,
    true,
    [],
    {},
    ...[0, -0, 1, -1, 2, 0.5, 90, 91, -90, -91, 2 ** 53 - 1, 2 ** 53, ...bounds],
    ...["", " ", "a", "A", "é", "\u{1f58b}", "a\n", "a:b", "a:B.c_d", "a:b c", "x-1:~", "-a:b"],
    ...lengths.flatMap((n) => ["a".repeat(n), "a".repeat(n + 1), "\u{1f58b}".repeat(n)]),
    ...["a".repeat(48) + ":" + "b".repeat(63), "a".repeat(49) + ":b", "a:" + "b".repeat(64)],
    ...["round", "butt", "miter", "approved"],
    ...["2026-01-02T03:04:05Z", "2026-01-02T24:00:00Z", "2026-01-02T03:04:05+00:00"],
  ];

  it.each([
    ["glyph", glyph(), parseGlyphRecord, glyphSchema],
    ["project", manifest(), parseProjectManifest, manifestSchema],
  ] as [string, unknown, (u: unknown) => unknown, Schema][])(
    "%s: same verdict for every probe at every location",
    (_, document, parse, documentSchema) => {
      for (const path of paths(document)) {
        for (const probe of probes) {
          const changed = withValue(document, path, probe);
          const label = `${path.join("/")} = ${String(probe).slice(0, 80)}`;
          expect(matches(documentSchema, changed), label).toBe(accepts(parse, changed));
        }
      }
    },
  );

  it("use the same collection limits", () => {
    const found = JSON.stringify(glyphSchema)
      .match(/"maxItems":\d+/g)!
      .map((m) => Number(m.split(":")[1]));
    const { strokesPerGlyph, anchorsPerGlyph, samplesPerStroke, segmentsPerStroke } = LIMITS;
    const expected = [strokesPerGlyph, anchorsPerGlyph, samplesPerStroke, segmentsPerStroke];
    expect(found.sort()).toEqual(expected.sort());
  });
});

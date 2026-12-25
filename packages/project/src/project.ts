import {
  parseGlyphRecord,
  parseProjectManifest,
  SCHEMA_VERSION,
  ValidationError,
  type Project,
} from "@harf/domain";
import { ProjectError } from "./errors.ts";

/** Leaves room for the other entries within ZIP's 65,535. */
export const MAX_GLYPHS = 65_000;

/** @throws {ValidationError} if the name, source ID or units per em is out of bounds. */
export function createProject(input: {
  name: string;
  sourceId?: string;
  unitsPerEm?: number;
}): Project {
  const now = new Date().toISOString();
  const unitsPerEm = input.unitsPerEm ?? 1000;
  return {
    manifest: parseProjectManifest({
      schemaVersion: SCHEMA_VERSION,
      projectId: crypto.randomUUID(),
      name: input.name,
      sourceId: input.sourceId ?? "synthetic",
      unitsPerEm,
      // A starting value for the artist to change, not a measured pen width.
      defaultNib: { width: unitsPerEm * 0.08, cap: "round", join: "round" },
      createdAt: now,
      updatedAt: now,
    }),
    glyphs: [],
  };
}

/** Runs a domain parser, translating its error to a ProjectError. */
export function parseWith<T>(parse: (u: unknown) => T, value: unknown, entry?: string): T {
  try {
    return parse(value);
  } catch (cause) {
    if (!(cause instanceof ValidationError)) throw cause;
    const code =
      cause.code === "unsupported_schema_version" ? "unsupported_version" : "invalid_project";
    throw new ProjectError(code, cause.message, {
      cause,
      ...(entry === undefined ? {} : { entry }),
    });
  }
}

/**
 * Checks a whole project and returns an independent copy, in the same glyph order.
 * @throws {ProjectError}
 */
export function validateProject(project: Project): Project {
  const manifest = parseWith(parseProjectManifest, project.manifest);
  if (!Array.isArray(project.glyphs)) {
    throw new ProjectError("invalid_project", "glyphs must be an array");
  }
  if (project.glyphs.length > MAX_GLYPHS) {
    throw new ProjectError("too_large", `more than ${MAX_GLYPHS} glyphs`);
  }
  const seen = new Set<string>();
  const glyphs = project.glyphs.map((glyph) => {
    const parsed = parseWith(parseGlyphRecord, glyph);
    if (seen.has(parsed.glyphKey)) {
      throw new ProjectError("invalid_project", `duplicate glyph key ${parsed.glyphKey}`);
    }
    seen.add(parsed.glyphKey);
    return parsed;
  });
  return { manifest, glyphs };
}

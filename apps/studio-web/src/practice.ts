import type { GlyphRecord, Project } from "@harf/domain";
import { createProject } from "@harf/project";

interface PracticeGlyph {
  name: string;
  label: string;
  /** Shown only as a hint in the glyph list until something is drawn. */
  hint: string;
  advance: number;
}

/**
 * Generic Arabic forms for trying the editor. They are not a font inventory,
 * have no connection to any real font's glyphs, and contain no Qur'anic text.
 */
const PRACTICE_GLYPHS: readonly PracticeGlyph[] = [
  { name: "alef-isolated", label: "Alef, isolated", hint: "ا", advance: 300 },
  { name: "beh-isolated", label: "Beh, isolated", hint: "ب", advance: 900 },
  { name: "beh-initial", label: "Beh, initial", hint: "بـ", advance: 400 },
  { name: "beh-medial", label: "Beh, medial", hint: "ـبـ", advance: 400 },
  { name: "jeem-isolated", label: "Jeem, isolated", hint: "ج", advance: 700 },
  { name: "dal-isolated", label: "Dal, isolated", hint: "د", advance: 500 },
  { name: "reh-isolated", label: "Reh, isolated", hint: "ر", advance: 450 },
  { name: "seen-isolated", label: "Seen, isolated", hint: "س", advance: 1100 },
  { name: "ain-isolated", label: "Ain, isolated", hint: "ع", advance: 650 },
  { name: "meem-isolated", label: "Meem, isolated", hint: "م", advance: 550 },
  { name: "noon-isolated", label: "Noon, isolated", hint: "ن", advance: 750 },
  { name: "heh-isolated", label: "Heh, isolated", hint: "ه", advance: 500 },
  { name: "waw-isolated", label: "Waw, isolated", hint: "و", advance: 500 },
  { name: "dot", label: "Dot", hint: "·", advance: 200 },
  { name: "hamza", label: "Hamza", hint: "ء", advance: 350 },
  { name: "fatha", label: "Fatha", hint: "\u25cc\u064e", advance: 300 },
  { name: "damma", label: "Damma", hint: "\u25cc\u064f", advance: 300 },
  { name: "sukun", label: "Sukun", hint: "\u25cc\u0652", advance: 300 },
];

const PREFIX = "synthetic:";
const BY_KEY = new Map(PRACTICE_GLYPHS.map((g) => [PREFIX + g.name, g]));

export function createPracticeProject(): Project {
  const project = createProject({ name: "Practice", sourceId: "synthetic", unitsPerEm: 1000 });
  const glyphs = PRACTICE_GLYPHS.map((g): GlyphRecord => ({
    schemaVersion: 1,
    glyphKey: PREFIX + g.name,
    strokes: [],
    metrics: { advanceWidth: g.advance },
    anchors: [],
    status: "not_started",
    revision: 0,
  }));
  return { ...project, glyphs };
}

/** Keys from other sources are opaque, so they are shown exactly as they are. */
export function glyphLabel(glyphKey: string): string {
  return BY_KEY.get(glyphKey)?.label ?? glyphKey;
}

export function glyphHint(glyphKey: string): string | undefined {
  return BY_KEY.get(glyphKey)?.hint;
}

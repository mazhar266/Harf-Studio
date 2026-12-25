import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Page } from "@playwright/test";
import type { GlyphRecord } from "../../../packages/domain/src/types";

// fflate is a dependency of @harf/project, not of the workspace root.
const require = createRequire(new URL("../../../packages/project/package.json", import.meta.url));
const { unzipSync } = require("fflate") as {
  unzipSync(data: Uint8Array): Record<string, Uint8Array>;
};

/**
 * Finds glyph records wherever the archive keeps them. The specs read the file
 * independently of @harf/project, so a pack/unpack bug cannot hide itself.
 */
function collectGlyphs(value: unknown, found: GlyphRecord[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectGlyphs(item, found);
  } else if (value !== null && typeof value === "object") {
    if ("glyphKey" in value && "strokes" in value) {
      found.push(value as GlyphRecord);
    } else {
      for (const item of Object.values(value)) collectGlyphs(item, found);
    }
  }
}

export function readGlyphs(archive: Uint8Array): GlyphRecord[] {
  const glyphs: GlyphRecord[] = [];
  for (const [name, bytes] of Object.entries(unzipSync(archive))) {
    if (name.endsWith(".json")) {
      collectGlyphs(JSON.parse(new TextDecoder().decode(bytes)), glyphs);
    }
  }
  return glyphs.sort((a, b) => a.glyphKey.localeCompare(b.glyphKey));
}

export async function exportArchive(page: Page): Promise<Buffer> {
  const download = page.waitForEvent("download");
  await page.getByTestId("export-project").click();
  return readFileSync(await (await download).path());
}

/** Glyphs that contain artwork, as a person would find them in an export. */
export async function exportDrawnGlyphs(page: Page): Promise<GlyphRecord[]> {
  return readGlyphs(await exportArchive(page)).filter((g) => g.strokes.length > 0);
}

/** The strokes of the only drawn glyph. */
export async function exportStrokes(page: Page): Promise<GlyphRecord["strokes"]> {
  const glyphs = await exportDrawnGlyphs(page);
  if (glyphs.length > 1) {
    throw new Error(`Expected one drawn glyph, found ${glyphs.length}`);
  }
  return glyphs[0]?.strokes ?? [];
}

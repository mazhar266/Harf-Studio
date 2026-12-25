import type { GlyphRecord } from "@harf/domain";
import { glyphFrame, glyphOutline, type Guides } from "@harf/editor";
import { outlineToSvgPath } from "@harf/geometry";

const escapeXml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.codePointAt(0)};`);

/** The derived outline as a standalone SVG: one unit per font unit, baseline at y = 0. */
export function glyphToSvg(glyph: GlyphRecord, guides: Guides): string {
  const { outline, diagnostics } = glyphOutline(glyph.strokes);
  const error = diagnostics.find((d) => d.severity === "error");
  if (error) throw new Error(error.message);
  const f = glyphFrame(glyph, guides);
  const width = f.maxX - f.minX;
  const height = f.maxY - f.minY;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f.minX} ${-f.maxY} ${width} ${height}" width="${width}" height="${height}">`,
    `  <title>${escapeXml(glyph.glyphKey)}</title>`,
    `  <path transform="scale(1 -1)" fill-rule="nonzero" d="${outlineToSvgPath(outline)}"/>`,
    `</svg>`,
    ``,
  ].join("\n");
}

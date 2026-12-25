import type { GlyphKey } from "@harf/domain";

/**
 * Reversible file name for a glyph key: a-z, 0-9 and "-" stay, every other
 * character becomes "_" plus two hex digits. Uppercase is escaped so that keys
 * differing only in case do not collide on Windows or macOS, and "." is escaped
 * so no name can be "..", a reserved device name or an unexpected extension.
 */
export function encodeGlyphKey(key: GlyphKey): string {
  return key.replace(/[^a-z0-9-]/gu, (char) => {
    const code = char.codePointAt(0)!;
    // Domain validation restricts keys to printable ASCII.
    if (code > 0x7f) throw new RangeError("glyph keys must be ASCII");
    return `_${code.toString(16).padStart(2, "0")}`;
  });
}

/** Inverse of encodeGlyphKey; undefined unless `name` is exactly what it would produce. */
export function decodeGlyphKey(name: string): GlyphKey | undefined {
  if (!/^(?:[a-z0-9-]|_[0-7][0-9a-f])+$/.test(name)) return undefined;
  const key = name.replace(/_(..)/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return encodeGlyphKey(key) === name ? key : undefined;
}

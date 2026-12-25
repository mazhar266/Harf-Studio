# 0003: Unicode-first mapping

## Status

Proposed, 2026-12-25. For the maintainer to accept. The evidence is in the [M0 font audit](../verification/m0-font-audit.md).

## Context

Harf Studio needs a lasting identity for each glyph an artist draws, and a rule for getting from Qur'anic text to glyphs. What was found:

- The font maps all 81 characters used by the corpus. Shaping all 9,046 lines produced no `.notdef`.
- Those 81 characters reach 631 glyphs, so a codepoint cannot identify a glyph.
- Glyph indexes change between builds. So do the numbers at the end of generated names, such as `behshape.medi.20_0_10553`.
- All 5,966 glyph names in the pinned font are stored, unique and non-empty.
- Some drawings are not glyphs. For example, `allah` is one upstream drawing that is cut into separate glyphs.

## Decision

1. **Text is Unicode.** The corpus goes to HarfBuzz codepoint for codepoint, with no normalization. The font's own rules choose the glyphs. Harf Studio stores no private table from words or characters to glyphs.
2. **The glyph key is `digitalkhatt-madina:<glyph name>`.** It is opaque: code must not split it to learn meaning. It is valid only for the pinned font file, identified by SHA-256.
3. **The glyph index is a diagnostic.** It is recorded and never used as a reference.
4. **What a glyph is used for is separate data.** Source characters, neighbouring letters, counts and example locations come from the reference shaping run, not from the name.
5. **One exception reads names.** The audit recognises generated widths by the pattern `<program>.<left>_<right>_<id>`, and only when `<program>` is a known upstream program. This is specific to this source and only affects classification.
6. **A changed source needs a migration.** Changing the pinned font means a new audit and a reviewed table from old keys to new ones. Keys are never matched by similarity.

A future QCF adapter gets its own source ID and keys that include the font edition and page.

## Alternatives considered

- **Codepoint as identity.** It cannot represent joining forms, ligatures or widths.
- **Glyph index as identity.** It changes whenever the font is rebuilt.
- **Outline hash as identity.** Distinct glyphs share outlines: 5,926 inked glyphs have only 5,513 different outlines.
- **QCF page glyphs.** Codepoints there mean different things on different pages, and the plan leaves QCF outside the MVP.

## Consequences

- An unmapped character or a `.notdef` makes `harf-font shape` exit with an error, so gaps are visible.
- Keys for generated widths will not survive an upstream rebuild. Artwork should attach to program-level glyphs, with widths derived from them.
- Drawings that are not glyphs need a key of their own. `<source>:<program name>` would fit, but the project format does not yet mark such records. This is open.
- The font reproducing the text does not prove that the text or its rendering is correct. Human review remains required.

# 0002: Static or variable builds

## Status

Proposed, 2026-12-25. For the maintainer to accept. The evidence is in the [M0 font audit](../verification/m0-font-audit.md).

## Context

The plan asks whether the DigitalKhatt Madina masters can be rebuilt with new artwork, or whether a static derived font is the better route. What was found:

- **Upstream can be rebuilt with new artwork.** Its MetaPost sources and public C++ engine built here, and the font generator ran in about three seconds. Replacing two drawings with test shapes changed those glyphs and the dots and width instances made from them. Glyph selection stayed the same on every corpus line, and positions followed the new shapes.
- **New artwork must be parametric to stretch.** The font holds pre-generated widths of each letter, computed by its MetaPost program. A plain closed outline in place of a program gave the same shape at all 305 generated widths, so the join did not lengthen.
- **The one variable axis, `SCLX`, only scales horizontally.** At its extremes, every glyph that changes is its default outline with x multiplied by 0.5 or 2. This also scales pen thickness horizontally, which breaks a constant-width pen. 4,578 inked glyphs, 15 of them reached by the corpus, do not scale at all, so other axis values mix scaled and unscaled letters.
- **Dropping `SCLX` costs nothing at the default width.** A static instance at `SCLX=100` shaped all 9,046 lines identically to the original.
- **The rest of DigitalKhatt's justification is not in the variable axis.** It uses alternate glyphs, optional features and a policy run by its own engine. HarfBuzz does not apply that policy.

## Decision

Build **static derived fonts** for the MVP.

1. Start from the pinned `madina.otf`, instanced at `SCLX=100`. Keep its substitution rules and glyph names.
2. Replace the outlines that the corpus reaches with Harf Studio artwork. Generate the width instances from our own centerlines, stretching joins and keeping the pen width constant.
3. Recompute every advance, cursive anchor and mark anchor that the new artwork affects. Never carry over an old value silently: list the ones not yet recomputed in the build report.
4. Shape the whole corpus after each build. Any change in glyph selection against the reference run fails the build. Position changes are reported for review.

Keep the upstream rebuild as a reference and a fallback, not a build dependency.

## What is lost

- **`SCLX`.** A renderer can still apply the same scaling as a transform, but should not for constant-width artwork.
- **DigitalKhatt's automatic line justification.** Even the original font needs DigitalKhatt's engine for this. Harf Studio needs its own reviewed method for filling lines. Natural ayah line widths range from 4,496 to 21,025 units, with a median of 15,499, so this work is substantial.
- **Widths the corpus does not reach by default.** Only 155 of 5,401 width instances are reached. A justification method may need more.

## Alternatives considered

- **Rebuild upstream with new MetaPost masters.** This keeps parametric widths and recomputes anchors that are tied to the drawing. But every constant-width stroke would have to become a hand-parameterized MetaPost program, many offsets in `parameters.json` still belong to the old shapes, and the build would depend on a fast-moving C++ engine. It is the fallback if generating widths from centerlines fails.
- **Keep a variable font.** The only axis distorts the pen, and keeping it would require matching variation data for every new outline.
- **Build a font from scratch.** This discards working Arabic substitution rules for no benefit found so far.

## Consequences

- Recomputing anchors is the main technical risk. The font has 137,383 anchor records, though far fewer matter once unreached glyphs are removed.
- Harf Studio must generate 155 width instances of 32 programs before the full corpus can be set. A first page needs fewer.
- Removing unreached glyphs with the fontTools subsetter kept every glyph and position but changed some cluster values. Traces from a subsetted font cannot be compared byte for byte with the reference.
- The font is CFF2. Whether to export static CFF or TrueType outlines is not decided here, and was not tested.
- A derived font stays under OFL 1.1, needs its own name and must drop the `DSIG` table. See the [licence review](../legal/digitalkhatt-madina.md).

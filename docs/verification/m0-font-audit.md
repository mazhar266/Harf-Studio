# M0 font audit: `digitalkhatt-madina`

**Status: experimental, unverified.** These are measurements of one pinned font shaping one pinned text. They do not show that either is correct, and no qualified reviewer has checked the result.

## Main findings

- The font covers the corpus: 9,046 lines, no `.notdef` and no unmapped character.
- The corpus reaches **631 of 5,966 glyphs** with default features.
- Those glyphs need about **151 to 167 separate drawings**. The rest are reused, generated or combined.
- **The pinned font was not built from the pinned feature files.** See [Unresolved risks](#unresolved-risks).

## Reproduce

From `engines/font-compiler`:

```sh
uv run harf-font sources fetch
uv run harf-font audit --out ../../build/audit

mkdir -p ../../build/metapost
curl -fsS -o ../../build/metapost/glyphs.mp \
  https://raw.githubusercontent.com/DigitalKhatt/madinafont/ae11b5bf34e527730ed05eea84d8046f2c893801/glyphs.mp
uv run harf-font shape --out ../../build/shape --metapost ../../build/metapost
```

`shape` exits with an error if any glyph is missing. Add `--probes` to try each optional feature (about four minutes), or `--trace` to write every glyph position. Without `--metapost`, drawings are left as `needs-review` instead of being guessed.

| Input or result                                       | SHA-256                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| `madina.otf`                                          | `93821debb4e8074bc8479dd59d1117b26f538e6e1f49e6168f0b982900a7a8bf` |
| `glyphs.mp` at `ae11b5b` (not in the source manifest) | `63fb1eeeae813b20a637386b335c0972b775d644cac8009ea92ac7919d5b1713` |
| Reference glyph run                                   | `824e633367e446d8e0638b54eaf78334142828bb96fc97b3966dca0312c75d6f` |

The glyph run hash covers every glyph name, cluster, advance and offset. It was the same in every repeated run here, with HarfBuzz 15.0.0 and uharfbuzz 0.57.0. Another HarfBuzz version may give a different hash. Two complete runs also wrote identical files.

Each corpus line is one buffer: script `Arab`, language `ar`, right to left, cluster level `MONOTONE_CHARACTERS`, HarfBuzz default features, default axis position.

## The font

| Property      | Value                                                                            |
| ------------- | -------------------------------------------------------------------------------- |
| Format        | CFF2, 1,000 units per em, version 0.1                                            |
| Axis          | `SCLX`, 50 to 200, default 100                                                   |
| Glyphs        | 5,966, of which 5,926 have ink; 5,513 different outlines                         |
| Glyph names   | all stored, none duplicate or empty                                              |
| Character map | 90 codepoints                                                                    |
| GDEF classes  | 5,600 base, 286 ligature, 59 mark; 26 mark filtering sets                        |
| Script        | `arab`, language `ARA` only                                                      |
| GSUB          | 158 lookups, 38,705 substitution rules                                           |
| GPOS          | 780 lookups; 137,383 anchors in mark and cursive tables, 25,957 of them variable |

By name, the glyphs are 257 upstream programs, 5,401 generated widths of those programs, 286 numbered ayah signs and 22 others (`.notdef` and 21 precomposed letters that are split up again during shaping).

`SCLX` is pure horizontal scaling. At both extremes, 1,348 glyphs have x multiplied by the axis ratio and 4,578 do not change.

## What the corpus reaches

The run produced 850,327 glyphs. The substitution graph, ignoring context, predicts at most 1,276 reachable glyphs. All 631 reached glyphs are among them.

| Class          | Reached glyphs | Rule                                                                                |
| -------------- | -------------- | ----------------------------------------------------------------------------------- |
| Generated      | 441            | 286 ayah signs combined from a frame and digits; 155 width instances of 32 programs |
| Manual         | 128            | upstream drew a separate shape                                                      |
| Derived        | 43             | upstream only reuses another drawing: moved, cut or resized                         |
| Needs review   | 16             | upstream reuses a drawing and adds ink                                              |
| Exceptional    | 2              | ornaments: rub al-hizb and sajdah signs                                             |
| Reference only | 1              | the space                                                                           |

The rules are documented in `inventory.py`, and each glyph in `reached-glyphs.json` records the rule that decided it. They come from a text scan of the MetaPost files, not from judging the shapes.

### Drawing estimate

|                                                    | Minimum | Maximum |
| -------------------------------------------------- | ------- | ------- |
| Whole corpus, default features                     | 151     | 167     |
| Also with every optional feature, each tried alone | 167     | 189     |
| Page 1 only                                        | 67      | 71      |
| Page 2 only                                        | 70      | 75      |

The minimum counts drawings with their own ink. The maximum adds the 16 undecided ones. Both include drawings that are used only as parts: the ten digits, the ayah frame, `one_dot`, and four that are not glyphs in the font (`allah`, `behmediyehfina`, `lamalef.isol`, `lambeh`). The page figures came from a one-off script using the same functions; there is no command for them yet.

The corpus estimate is the same, except for a maximum of 168, with the newer MetaPost files at the pinned commit.

This counts **upstream's** drawings. An artist may merge similar forms or draw reused ones separately. It leaves out the work of generating 155 widths, and of setting joins, anchors and spacing.

### Compared with the plan

| Plan hypothesis              | Measured                                                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1,185 to 1,219 source glyphs | Not found. The nearest related counts are 263 upstream programs, 631 reached glyphs and 5,966 glyphs in the font. |
| 150 to 230 manual shapes     | Consistent, at the low end: 151 to 167, or up to 189 with optional features.                                      |

A smaller "portable" build made during the rebuild test had 1,232 glyphs. That is close to the plan's first figure, but no link between them was established.

## Can upstream be rebuilt?

Yes. This was a one-off experiment outside the repository, using `libdigitalkhatt` commit `df703ae214e2523ae80c675a158256790033b3f8` and `madinafont` at the pinned commit:

- The engine library, font plugin and generator built with GCC 13. Another part of the engine, a unit test, failed to compile, so upstream's own tests were not run.
- The generator produced a font in about three seconds, but not the pinned one: 5,054 glyphs instead of 5,966, and 197 GPOS lookups instead of 780.
- Replacing `one_dot` and `behshape.medi` with test shapes also changed the dot groups and width instances made from them. Glyph selection did not change on any line.
- Sources from `ae11b5b` did not compile against this newer engine, so **the pinned font itself was not reproduced.**

A static instance made with fontTools at `SCLX=100` gave the same glyph run hash as the original. [ADR 0002](../adr/0002-static-vs-variable-builds.md) builds on these results.

## Unresolved risks

1. **The pinned font and feature files do not match.** The feature files use a glyph, `cgj.span.padding`, that the font lacks. In upstream history, the font's outlines and layout date from `ae11b5b` (2026-11-08); a later commit changed only its `head` and `name` tables. The `.fea` files and `parameters.json` are from 65 commits after the font was last committed. Do not use them to explain the pinned font's behaviour. The manifest should pin matching files, including `glyphs.mp`.
2. **Basmala lines are shaped without upstream's special features.** DigitalKhatt's engine turns on `basm` or `bism` for basmala lines. Each adds 15 glyphs. Which lines should use them must be settled before proofing.
3. **Lines are not justified.** The reference run uses natural widths: 4,496 to 21,025 units for ayah lines. Features were probed one at a time, so combinations could reach more glyphs.
4. **Anchors must be recomputed for new artwork.** No tool does this yet.
5. **Sixteen drawings are undecided** and need a calligrapher: `alef.fina.lamalef`, `behshape.init.beforebeh`, `behshape.medi.beforeyeh`, `dammatanidgham`, `hah.medi.beforeyeh`, `heh.medi.beforeyeh`, `kaf.fina`, `kaf.fina.afterlam`, `kaf.isol`, `kaf.medi.beforelam`, `lam.init.lamalef`, `lam.medi.allah.afterfeh`, `sad.init.beforeyeh`, `seen.medi.beforeyeh`, `tah.medi`, `tah.medi.beforeyeh`.
6. **Nothing was checked visually.** Marks could be misplaced or collide without any error here.
7. **The origin of the upstream shapes is an open legal question.** See the [licence review](../legal/digitalkhatt-madina.md#unresolved-where-the-glyph-shapes-came-from).

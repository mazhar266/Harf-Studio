# DigitalKhatt Madina font

Engineering review, not legal advice. Reviewed 2026-12-25 at `DigitalKhatt/madinafont` commit `c1ce73d2df3ec39cf377c31c9562beecbf062a76`.

## What the source says

`LICENSE` begins:

> Copyright © 2020-present DigitalKhatt contributors
>
> This Font Software is licensed under the SIL Open Font License, Version 1.1.

The `madina.otf` name table agrees:

| Name ID          | Value                                                                                                       |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| 0 (copyright)    | `Copyright (c) 2020-2024 DigitalKhatt contributors`                                                         |
| 1 (family)       | `DigitalKhatt New Madina`                                                                                   |
| 5 (version)      | `Version 0.1`                                                                                               |
| 8 (manufacturer) | `DigitalKhatt`                                                                                              |
| 13 (licence)     | `This Font Software is licensed under the SIL Open Font License, Version 1.1.` followed by the licence text |
| 14 (licence URL) | `https://openfontlicense.org/`                                                                              |

- All pinned `.fea` files except `generated-shrink.fea` carry `SPDX-License-Identifier: OFL-1.1`. `generated-shrink.fea`, `parameters.json` and `font-project.json` carry no notice of their own; the repository `LICENSE` is the only statement covering them.
- **No Reserved Font Name is declared.** The OFL defines one as a name "specified as such after the copyright statement(s)". Nothing is specified there in `LICENSE`, name ID 0 or the `.fea` headers. The phrase appears only in the standard licence wording.
- `OS/2.fsType` is 8 (editable embedding), narrower than the OFL grant. Ask upstream whether it is intentional. A derived build should make its own deliberate choice.

## Duties for a derived font

Replacing glyphs, subsetting, converting format or reusing the feature code makes a "Modified Version".

| OFL condition                                                                                             | What the project must do                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. No component "may be sold by itself"                                                                   | Never sell the font, alone or as a set of glyphs. It may be bundled with software that is sold.                                                            |
| 2. "each copy contains the above copyright notice and this license"                                       | Ship the upstream `LICENSE` with every font package. Keep the DigitalKhatt copyright in name ID 0, adding ours beside it, and keep IDs 13 and 14.          |
| 3. No use of Reserved Font Names                                                                          | None is declared, so this does not currently bind us. Rename derived fonts anyway (IDs 1, 3, 4, 6, 16, 21) so that they are not mistaken for the original. |
| 4. No use of holders' or authors' names to "promote, endorse or advertise"                                | Credit DigitalKhatt as the source, and claim nothing more.                                                                                                 |
| 5. "must be distributed entirely under this license, and must not be distributed under any other license" | Release derived fonts under OFL 1.1 only: not GPLv3, not CC, no extra restrictions.                                                                        |

Condition 5 also says that the requirement "does not apply to any document created using the Font Software", so a proof PDF is not placed under OFL by its embedded font. The text and layout it shows are a [separate question](digitalkhatt-text.md).

The original has a `DSIG` table. A modified font must not keep it, because the signature no longer matches.

## Unresolved: where the glyph shapes came from

The OFL grants only what the DigitalKhatt contributors had the right to grant. Upstream material shows that shapes were derived from a printed Mushaf:

- The digitalkhatt.org About page (`ClientApp/src/app/components/about/about.component.html`, line 41, at the commit pinned for the text source) refers to "the Medina Mushaf, from which the glyphs have been digitalized". The page describes DigitalKhatt generally, not this font version by name.
- The MetaPost files in `madinafont` contain 227 `%%backgroundimage:` directives naming 180 distinct image files, mostly one per letterform.
- A comment in `glyphs.mp` cites "1441 reference bowls" with page, line and word positions.
- `images/references/fdfa-reference.json`, for a draft U+FDFA glyph, says: "User supplied a photograph from the original Mushaf; publication/page not independently verified." The glyph is described as a "Smoothed scan tracing". U+FDFA is not in the pinned `madina.otf` cmap.

No permission from the Mushaf's publisher or calligrapher, and no statement that none is needed, was found in either repository. Whether tracing letterforms creates an obligation depends on jurisdiction and facts not established here. This is question 1 in the [blocking list](README.md#release-blocking-questions).

It affects product design too: an artist who draws over a DigitalKhatt glyph may inherit the same question. Record in the project whether a reference underlay was used.

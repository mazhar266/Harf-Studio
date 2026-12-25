# Rights review of third-party inputs

**This is an engineering review, not legal advice.** It records what the pinned files say and what they do not say. Nobody with legal authority has approved it. "Not found" means not found in the material inspected on 2026-12-25; it does not mean that permission was refused or granted.

| Input                                                   | Stated licence                       | Finding                                                                                                                                                                     |
| ------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [DigitalKhatt Madina font](digitalkhatt-madina.md)      | SIL OFL 1.1                          | Modification and redistribution are licensed by the DigitalKhatt contributors. Their glyphs were made from images of a Mushaf, and no permission for that source was found. |
| [DigitalKhatt page and line text](digitalkhatt-text.md) | MIT, for "the website code"          | Unclear whether the licence covers the Qur'an text and layout, or whether the licensor could license them.                                                                  |
| KFGQPC Mushaf and QCF fonts                             | None reviewed                        | Visual comparison only. See below.                                                                                                                                          |
| [npm and Python packages](dependencies.md)              | Permissive, plus MPL-2.0 build tools | No conflict with GPLv3 found. Notices must ship with releases.                                                                                                              |

Source manifests (`sources/*.source.json`) pin each file by commit and SHA-256. Their `license.expression` repeats the upstream statement and is not a finding that it is correct. No font binary or corpus text is committed; `harf-font sources fetch` obtains them.

## What Harf Studio's own licences cover

- **Software**: GPLv3 (`LICENSE`). The package manifests say `GPL-3.0-only`; the owner has not recorded a choice between "only" and "or later".
- **Fonts built from the DigitalKhatt font**: OFL 1.1 only, never GPLv3. GPLv3 section 2 says output "is covered by this License only if the output, given its content, constitutes a covered work", so compiling a font with this software does not by itself make the font GPL. Do not embed GPL code in a font.
- **Bundling the font with the studio**: OFL condition 2 allows bundling "with any software" if the notice and licence are included. Ship the font as separate files with its own licence, which fits what GPLv3 section 5 calls an "aggregate" of "separate and independent works". Do not paste OFL feature code into GPL source files.
- **Artist-owned original artwork**: the software licence makes no claim on it. An artist can keep copyright in original drawings and license them separately. A font that combines them with DigitalKhatt parts is a Modified Version, which OFL condition 5 requires to be "distributed entirely under this license", so the artist must agree to OFL release of the drawings as they appear in that font. Drawings traced from a reference glyph or scan may not be independent originals.

## KFGQPC and QCF: visual reference only

No KFGQPC licence, font or image was obtained or reviewed, so this project records no permission for them. Until written terms are reviewed:

- Do not commit, bundle, extract, trace or auto-fit KFGQPC/QCF outlines, page images or crops, and do not use them as test fixtures or golden images.
- Do not load them as a tracing underlay in the editor. Compare side by side outside the project instead.
- Do not suggest endorsement by KFGQPC or describe a build as an official Madinah Mushaf.

The DigitalKhatt repositories do contain Mushaf-derived images. `sources fetch` deliberately does not download them.

## Release-blocking questions

Internal development and private proofs can continue. None of the listed outputs may be published until its questions are answered in writing and linked here.

| #   | Question                                                                                                                                   | Who must answer                                                                | Blocks                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------ |
| 1   | Which Mushaf images were the Madina glyphs made from, and what permission covers digitising them and releasing the result under OFL?       | DigitalKhatt (Amine Anane); then KFGQPC or whoever holds rights in that Mushaf | Any font containing DigitalKhatt outlines  |
| 2   | Where did `quran_text_madina.ts` come from (text, edition, page and line breaks), who edited it, and on what terms was it obtained?        | DigitalKhatt                                                                   | Shipping the text or layout, in any form   |
| 3   | Does the MIT licence on digitalkhatt.org cover that file, and does DigitalKhatt have the right to grant it?                                | DigitalKhatt, then the original text and layout providers                      | Shipping the text or layout                |
| 4   | Do KFGQPC or other rights apply to the page and line assignment, and do they require permission for screen or print reproduction?          | KFGQPC; qualified counsel                                                      | Published proof pages, print               |
| 5   | Are "DigitalKhatt", "Madina" or "New Madina" claimed as names or marks? What will derived fonts be called?                                 | DigitalKhatt; project owner                                                    | Any public font build                      |
| 6   | Will artists agree in writing to OFL release of artwork used in derived fonts, and confirm that it is original?                            | Each artist; project owner                                                     | Fonts containing their artwork             |
| 7   | Is a font with entirely redrawn outlines but DigitalKhatt features, metrics or anchors still a Modified Version? This review assumes yes.  | Qualified counsel                                                              | Any licence other than OFL for such a font |
| 8   | Is the software `GPL-3.0-only` or `GPL-3.0-or-later`?                                                                                      | Project owner                                                                  | First public software release              |
| 9   | Does the release include generated third-party notices, and does the font package include `OFL.txt` and the DigitalKhatt copyright notice? | Release engineer                                                               | Every release                              |

Permission to use a text is separate from its accuracy. Religious and orthographic review is covered by `docs/plan.md` section 10.

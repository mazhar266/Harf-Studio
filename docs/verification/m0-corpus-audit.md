# M0 corpus audit: `digitalkhatt-text`

**Status: experimental, unverified.** This audit establishes structure, counts and hashes for one pinned file. It does not establish that the text is correct Qur'an. No trusted corpus was compared and no qualified reviewer has checked it.

## Input

|                    |                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------- |
| Upstream           | `github.com/DigitalKhatt/digitalkhatt.org`, commit `f22f364367ae1905ec72fd2554d2692a698c5271` |
| File               | `quran_text_madina.ts`, pinned in `sources/digitalkhatt-text.source.json`                     |
| Corpus SHA-256     | `e7d0672e8cc32ec51d0938b4a17bcc7d7c09aea19a3ab0a3f81cbbe133d7a342`                            |
| Word index SHA-256 | `a688776e60640b4e78e6f2c5c6771233da971bf095d382dc28ad3606e7e28d5c`                            |
| Committed record   | `sources/digitalkhatt-text.corpus-manifest.json` (no text)                                    |

Reproduce from `engines/font-compiler`:

```sh
uv run harf-font sources fetch
uv run harf-font corpus check                            # recompute and compare with the manifest
uv run harf-font corpus audit --out ../../build/corpus   # also writes the word index, with text
```

Both `corpus` commands exit non-zero on a structural problem; `check` also does so on any difference from the manifest. The schema `schemas/corpus-manifest.schema.json` defines how each hash is computed.

## Results

| Check                      | Result                                                       |
| -------------------------- | ------------------------------------------------------------ |
| Pages                      | 604                                                          |
| Lines                      | 9,046: 15 on every page except pages 1 and 2, which have 8   |
| Surah headers              | 114, each with a different name                              |
| Basmala lines              | 112; surah 1 numbers its basmala as ayah 1, surah 9 has none |
| Ayah numbers               | contiguous from 1 in all 114 surahs                          |
| Ayahs                      | 6,236, equal to the Kufan total                              |
| Words                      | 77,433 tokens, 2 to 15 per ayah line                         |
| Codepoints                 | 773,768, using 81 distinct characters                        |
| Rub al-hizb signs (U+06DE) | 199, all at the start of an ayah                             |
| Sajdah signs (U+06E9)      | 15, all on the last word of an ayah                          |
| Structural problems        | none                                                         |

The word total is specific to this tokenization: a word is a space-separated token of an ayah line, excluding ayah markers. Waqf, rub al-hizb and sajdah signs stay attached to their token. Word IDs are `surah:ayah:ordinal`. Other sources may count words differently.

The basmala is recognized by comparing the line after each header with this source's own page 1 line 2, so no reference text is stored in the code.

## Which edition this appears to be (unconfirmed)

It appears to be the Hafs text in the layout of a newer King Fahd Complex Madinah Mushaf. The file itself names no edition, printing or year.

Evidence:

- The structure above fits a 604-page, 15-line Madinah Mushaf with special opening pages and Kufan numbering.
- Upstream's `qurantext.service.ts`, at the same commit, imports this file as `quranTextNewMadinah`, layout type `NewMadinah`. It imports a second file, `quran_text_old_madinah.ts`, as `OldMadinah`.

"New Madinah" is upstream's label. Which printing it means must be settled against a physical or authorized copy. The features below distinguish the two upstream files, so they are the useful places to look.

### Comparison with upstream's "old Madinah" file

A one-off comparison was made with `quran_text_old_madinah.ts` (SHA-256 `08972d48c6c250fda4ce9c58a2f23be52c17b0cf097ac093a040e3c392b79f07`). That file is not a pinned source, and **this is not independent verification**: both files come from the same project and may share the same errors.

- Ignoring spaces and waqf signs U+06D6 to U+06DB, the two files are identical, codepoint for codepoint.
- Waqf signs differ at 351 positions. U+06D9 (small high lam alef) occurs 68 times in the old file and never in this one.
- Spacing differs only around signs, not words: after the rub al-hizb sign at 22:60 and before the sajdah sign at 38:24.
- Only 39 pages have the same line breaks.
- 27 pages end at a different place: 120-122, 144, 531-533, 564, 567, 569, 575, 583 and 585-599.

## Anomalies and points to check

These are recorded, not corrected. Most may be correct features of the edition; a reviewer has to decide.

1. **18 pages end with a surah header** whose basmala is on the next page: 76, 207, 331, 341, 349, 366, 376, 414, 417, 445, 452, 498, 506, 525, 548, 555, 557 and 584. These are the only pages that do not end with an ayah marker.
2. **199 rub al-hizb signs**, while 60 hizb of four quarters make 240. The 41 absent signs need checking against print, including at surah starts.
3. **U+06D9 never occurs.** Confirm that the chosen edition omits this waqf sign.
4. **Signs that occur only once or twice**, each worth checking individually:

   | Sign                                    | Word IDs         |
   | --------------------------------------- | ---------------- |
   | U+065C vowel sign dot below             | 11:41:6          |
   | U+06EC rounded high stop, filled centre | 12:11:6, 41:44:9 |
   | U+06E3 small low seen                   | 52:37:7          |
   | U+06E8 small high noon                  | 21:88:7          |
   | U+08F3 small high waw                   | 17:7:12          |

5. **U+06DC small high seen** occurs 7 times: 2:245:14, 7:69:22, 18:1:11, 36:52:6, 69:28:4, 75:27:2 and 83:14:2. One codepoint appears both on letters and in what look like pause positions, so font and proofs must not assume one meaning.
6. **U+06DB three dots** occurs as three pairs, in 2:2, 5:26 and 5:41.
7. **2:72:4 has a mark sequence found nowhere else**: U+064E U+0670 U+034F U+0654 U+0652 on one base letter.
8. **Unusual word counts**: 14 words on page 131 line 1, 139:1, 152:1, 293:3, 298:6, 304:1, 355:9, 453:8, 527:2, 543:1, 562:12 and 562:13, and 15 on 503:6. Outside pages 1 and 2, only 528:9 and 604:15 have as few as 3.
9. **Surah names use a different orthography** from the ayah text; for example, they never use U+0671 alef wasla. They are heading labels and need their own check against the edition.

## Encoding choices that affect font and tools

- **Never normalize.** NFC would change 8,620 of the 9,046 lines.
- **Hamza is always a combining mark** (U+0654 or U+0655) or a standalone U+0621. U+0623 to U+0626 never occur, nor does precomposed U+0622.
- **U+034F combining grapheme joiner occurs 29,883 times**, mostly around hamza and before maddah on alef. It is used unevenly: alef followed by hamza above has one between them, alef followed by hamza below does not, and neither does hamza on tatweel. The usage is consistent: no two words differ only by CGJ or by canonically equivalent encoding.
- **U+0640 tatweel occurs 811 times**, always carrying a mark: 772 hamza above, 38 small high yeh and 1 small high noon. It is part of the text, not justification padding.
- **Two tanwin sets are used**: U+064B to U+064D (1,918) and the open forms U+08F0 to U+08F2 (6,643). They must stay distinct.
- **Sukun is U+0652.** U+06E1 never occurs.

The manifest has the complete codepoint and sign inventories, including signs with a zero count, and lists rare signs by word ID.

## Comparison with the Tanzil text

A one-off comparison on 2026-12-25 with the Tanzil Quran Text (Uthmani, version 1.1, [tanzil.net](https://tanzil.net), CC BY 3.0 with a no-changes condition; downloaded file SHA-256 `7f30c647331a61100ebf24a80507dc0fcdd9f2df97f1312b5b2dfcb982a7f326`). The Tanzil text is not a pinned source and is not in this repository. **This is a machine comparison, not a verification**, and it has not been established that the two texts have separate origins.

Method: in memory only, hamza carriers were decomposed and mark order made canonical. CGJ, tatweel and Quranic annotation signs were left out of the word comparison, U+06E1 was treated as U+0652, and each open tanwin was treated as its ordinary form. The basmala that Tanzil puts at the start of the first ayah was removed.

- All 6,236 ayahs exist in both, so the ayah count of every surah agrees. The word count agrees in every ayah.
- 73,407 of 77,433 words have the same letters and vowels. All the others are explained by two encoding conventions:
  - **Dotless final yeh**, 3,690 words: U+064A here, U+0649 in Tanzil. It is the last letter in 3,471 and comes before a standalone hamza in 219.
  - **Tanwin with small meem**, 339 words: a single vowel plus small meem here, tanwin plus small meem in Tanzil.
- Because open and ordinary tanwin were treated as equal, the choice between them was **not** checked.
- Totals agree for rub al-hizb (199), sajdah (15) and most small letters and zero signs. Tanzil therefore also has 199 rub al-hizb signs (anomaly 2). Three words use different signs: 11:41:6 (U+065C here, U+06EA there), 12:11:6 (U+06EC, U+06EB) and 17:7:12 (U+08F3, U+06E5).
- **Waqf signs differ**, and need a reviewer with the chosen printing:

  | Sign   | Here  | Tanzil |
  | ------ | ----- | ------ |
  | U+06D6 | 1,651 | 1,682  |
  | U+06D7 | 511   | 603    |
  | U+06D8 | 21    | 22     |
  | U+06D9 | 0     | 68     |
  | U+06DA | 2,083 | 1,972  |
  | U+06DB | 6     | 12     |

QUL lists a "Digital Khatt (KFGQPC V2 1421H print)" layout and a separate 1441H one. They are candidates for the page and line comparison; neither has been downloaded or compared.

## Outstanding: independent comparison

The comparison with Tanzil above covers verses, words, letters and vowels. It does not cover the page and line layout, and it does not settle the waqf signs. The M0 source-integrity gate therefore remains open. It needs:

1. **An edition decision**: the exact King Fahd Complex printing to follow, confirmed by a person holding an authorized copy.
2. **An independently produced Hafs text** for that edition, pinned with its version, SHA-256 and terms. Confirm that it does not share this file's origin.
3. **An independent page and line layout** for the same edition, with word positions.
4. **A reviewed encoding map** between the two sources, covering hamza, CGJ, tanwin, sukun, small letters and tatweel. Map for comparison only, never change the pinned text, and report every unmapped difference by word ID.
5. **A comparison of** word sequence, letters, every mark, waqf signs, ayah boundaries, per-surah ayah counts, and line and page breaks. This audit checks only that the ayah total matches and the numbering is contiguous; it does not compare each surah's count with an external list.
6. **Qualified human review** using `quranic-review-checklist.md`. A clean machine comparison does not replace it.

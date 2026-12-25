# Qur'anic review checklist: Hafs, Madinah layout

For qualified human reviewers of the text and of rendered proof pages. Software checks and AI output cannot complete any item here. Until every applicable item is passed, the proof stays labeled experimental.

**Reviewers must be** qualified in the riwayah of Hafs 'an 'Asim and in the rasm and dabt (orthography and marking) of the Madinah Mushaf. At least two people should review each page independently. The project owner decides whose qualification is accepted and records it.

**Compare against** an authorized copy of the exact edition chosen, not memory and not another rendering made from this project's source.

## Review record

Complete one record per reviewer and scope.

| Field                                          | Value |
| ---------------------------------------------- | ----- |
| Reviewer and qualification                     |       |
| Reference edition: publisher, printing, year   |       |
| Scope: pages or word IDs                       |       |
| Corpus SHA-256 (from the corpus manifest)      |       |
| Page SHA-256 values (from the corpus manifest) |       |
| Font build SHA-256                             |       |
| Proof file SHA-256                             |       |
| Viewed as: print size, or screen and zoom      |       |
| Date                                           |       |
| Result: pass, or fail with findings            |       |

## A. Edition, once for the whole corpus

- [ ] The riwayah is Hafs 'an 'Asim, and the reference printing is identified exactly.
- [ ] The source's layout matches that printing: 604 pages, 15 lines, and pages 1 and 2 with their special layout.
- [ ] Ayah numbering and the ayah count of each surah match the reference.
- [ ] Every item under "Anomalies and points to check" in `m0-corpus-audit.md` has a written decision.
- [ ] The waqf system matches the printing, including the absence of the small high lam alef sign (U+06D9).
- [ ] The number and position of rub al-hizb and sajdah signs match.

## B. Text, for every page

Read each word against the reference, not from memory.

- [ ] Every word is present, once, in the right order; none is added, split or joined.
- [ ] The rasm matches, including omitted and written alef, waw and yeh, and joined or separated words.
- [ ] Every hamza has the right form, seat and vowel; alef wasla is distinguished from hamza.
- [ ] Letter dots are correct, and undotted final yeh follows the edition.
- [ ] Fatha, damma, kasra, shaddah and sukun are correct on every letter, and letters the edition leaves unmarked are unmarked.
- [ ] Each tanwin uses the right form (stacked, or open/sequential) or its small meem form.
- [ ] Dagger alif, small waw, small yeh, small noon and small seen are present where required, and nowhere else.
- [ ] Maddah signs are correct, including on the opening letters of surahs.
- [ ] Zero signs over unpronounced letters use the right shape: round or upright rectangular.
- [ ] Special reading signs (imalah, ishmam, tas-hil, saktah, and seen over or under sad) are correct.
- [ ] Every waqf sign is the right sign on the right word; paired three-dot signs are complete.
- [ ] Ayah markers have the right number and position.
- [ ] The surah name and basmala are correct. Surah 1 numbers its basmala as an ayah, and surah 9 has none.

## C. Layout, for every page

- [ ] The page starts and ends on the right word.
- [ ] Every line starts and ends on the right word.
- [ ] Surah headers and basmalas are on the right lines, including headers on the last line of a page.
- [ ] No word was moved, compressed illegibly or changed to make a line fit.
- [ ] The page number is right, and any juz, hizb or surah labels match the edition.

## D. Rendering, for every page

- [ ] The proof visibly shows its experimental label and its build and source hashes.
- [ ] No missing glyph, box, blank or fallback-font character appears.
- [ ] Every letter has its correct joining form, and no join is broken or false.
- [ ] Ligatures keep every letter, dot and mark identifiable.
- [ ] Every mark sits on its own letter and cannot be read as belonging to its neighbour.
- [ ] No mark is clipped, overlapping, hidden or merged with another mark or line.
- [ ] Similar signs are distinguishable at the final size: the tanwin forms, sukun and the round zero, small meem and small noon, and the waqf signs.
- [ ] Stretched letters do not change how a word is read.
- [ ] Digits inside ayah markers are legible and in the right order.

## E. Print, for a physical sample

- [ ] Dots, hamzah and the smallest marks remain clear at the intended size, paper and ink.
- [ ] Nothing is lost in trimming, binding, screening or plate-making.
- [ ] The printed sheet matches the approved file, page by page.

## Recording findings

Give each finding an ID, its word ID (`surah:ayah:ordinal`) or page and line, what the reference shows, what the proof shows, and its type: source text, layout, shaping, artwork or print. Attach an image where possible.

- Do not correct text in the editor, font or renderer. A source finding goes through re-import, audit and review of a new pinned source.
- A finding is closed by a reviewer who has checked the new proof, not by the person who made the fix.

## Acceptance and invalidation

- [ ] All findings in scope are closed, with evidence.
- [ ] Both reviewers have signed records for the same hashes.
- [ ] Any disagreement was settled by a named qualified authority, with the reason recorded.

Approval applies only to the recorded hashes. A change to the source, layout, artwork, shaping, font build or renderer invalidates it for the affected pages. Never infer approval from passing tests or from the absence of reported errors.

# DigitalKhatt page and line text

Engineering review, not legal advice. Reviewed 2026-12-25 at `DigitalKhatt/digitalkhatt.org` commit `f22f364367ae1905ec72fd2554d2692a698c5271`, file `ClientApp/src/app/services/quran_text_madina.ts`.

## What the source says

The root `LICENSE` is the MIT License, which grants rights in "this software and associated documentation files". The README narrows its description:

> The website code uses the MIT License. The bundled DigitalKhatt fonts and their design sources use the SIL Open Font License 1.1.

The text file itself has no copyright notice, licence identifier, source, edition or revision. The application imports it as `quranTextNewMadinah`. Its git history was not examined, because the inspected clone holds only the pinned commit.

## Does MIT plausibly cover it?

| Part                                  | Assessment                                                                                                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The TypeScript file as program source | Plausibly covered: it is in the repository under the root licence.                                                                                                                |
| Qur'anic text                         | Unknown. The file has no attribution. A digital edition may come from another provider with its own terms, and an MIT notice cannot grant rights that DigitalKhatt does not hold. |
| Page and line assignment              | Unknown. It appears to follow a printed Madinah Mushaf, but no authority or permission is cited. "Website code" may not have been meant to include it.                            |

The encoding also needs an explanation. The file contains 29,883 U+034F COMBINING GRAPHEME JOINER characters, so it may be a version adapted for this font rather than a verbatim copy of a published digital text. If the original provider restricts changes, that matters. No provider is identified here, and none should be guessed from resemblance.

## Working rules until this is answered

- Pin and fetch the file for local audit and shaping. Do not commit it, extracts from it or bulk reports containing it.
- Do not ship it in the application, a project archive, a test fixture or a published proof.
- Do not describe it as an authorised or verified Hafs corpus. Neither its rights nor its textual accuracy has been established.
- If DigitalKhatt cannot document the origin, replace it with a corpus and layout obtained directly from a provider with written terms. The manifest format allows that without changing the consumers' file checks.

These are questions 2 to 4 in the [blocking list](README.md#release-blocking-questions).

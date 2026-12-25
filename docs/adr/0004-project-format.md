# 0004: Project format

## Status

Proposed, 2026-12-25. Implemented in `packages/project` as format version 1.

## Context

Artwork must survive saving, sharing and software upgrades without losing raw pen samples (plan section 7). A project file may come from someone else, so opening it must be safe. The full layout in the plan includes sources, reviews and reports that do not exist yet.

## Decision

A `.mushafstudio` file is a ZIP archive containing exactly these entries:

| Entry                | Content                                                              |
| -------------------- | -------------------------------------------------------------------- |
| `checksums.json`     | Format name and version; path, size and SHA-256 of every other entry |
| `manifest.json`      | Project manifest, `schemas/project.schema.json`                      |
| `glyphs/<name>.json` | One glyph record each, `schemas/glyph.schema.json`                   |

**Content.** JSON has sorted keys and keeps every number exactly, including negative zero. Outlines are not stored, because they are derived from the strokes. `checksums.json` lists glyphs in project order, and that order is restored on opening.

**File names.** `a-z`, `0-9` and `-` are kept. Every other character of the glyph key becomes `_` and two hex digits, so `synthetic:Dot.1` is stored as `synthetic_3a_44ot_2e1.json`. This is reversible, and safe on file systems that ignore case or reserve names. To stay within 255 bytes, source IDs are limited to 48 characters and glyph names to 63 printable ASCII characters.

**Determinism.** The same project gives the same bytes with the same fflate version. Timestamps inside the ZIP are fixed.

**Opening.** The reader rejects the whole file, with an error code, if it finds:

- an unsafe path, or a duplicate, overlapping, encrypted, missing or unlisted entry;
- a size, CRC or SHA-256 that does not match;
- more than 256 MiB of archive, 32 MiB in one entry, 512 MiB uncompressed or 65,002 entries;
- a newer format or schema version, or any field the schema does not define.

Decompression stops once an entry exceeds its declared size. Nothing is repaired, skipped or written to disk.

**Local storage.** The browser keeps projects in IndexedDB. A save writes the manifest and all glyphs in one transaction, so a failed save leaves the previous version whole.

**Changing the format.** Adding an entry type or a field needs a new version, because version 1 readers reject what they do not know. A migration must keep a copy of the original file.

## Alternatives considered

- **One JSON file.** Simpler, but one damaged byte affects everything, and glyphs cannot be inspected or compared separately.
- **SQLite.** Good for partial updates, but harder to inspect. The plan allows it only as an index or cache.
- **Hashes inside `manifest.json`.** This mixes archive details into the project manifest, which is also used without an archive, and a file cannot contain its own hash.
- **fflate's own unzip.** It does not check CRCs, and it silently keeps the last of several entries with the same name. Harf Studio still uses fflate for compression and decompression.

## Consequences

- Checksums detect accidental damage. They do not prove who made a file, since anyone can recompute them. Approvals will need a separate mechanism.
- Extracting and re-zipping a project works only if the tool adds no directory entries or extra files.
- The limits are initial estimates, not measurements from real projects.
- Every save rewrites the whole project. This should be measured with a full glyph set before M2 relies on it.
- Two tabs editing the same project overwrite each other, and the last save wins. The store does not detect this.
- Sources, components, revisions and reviews from the plan are not in version 1.

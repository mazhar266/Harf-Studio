# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Current state

M0 (source audit) tooling and the M1 (drawing prototype) app exist. There is no font compiler or proof renderer yet, so no `build` or `verify` command.

`docs/plan.md` is the source of truth for scope and milestones; anything in it that is not in the code is only proposed. `docs/architecture/contracts.md` is the cross-package contract (module APIs, UI test IDs, Python modules): read it before changing anything shared. The project is named **Harf Studio**; "Mushaf Font Studio" was an earlier working title, so do not use it.

## Commands

TypeScript (repo root, Node 22+, pnpm):

- `pnpm install`, `pnpm dev`, `pnpm build`, `pnpm typecheck`
- `pnpm lint` (ESLint and Prettier; ESLint enforces the dependency direction), `pnpm format`
- `pnpm test`; one file: `pnpm vitest run packages/geometry/test/<file>`; one test: add `-t "<name>"`
- `pnpm e2e` (builds and serves the app itself; stop any running `vite preview` first); one spec: `pnpm e2e tests/e2e/drawing.spec.ts`

Python (in `engines/font-compiler`, uv):

- `uv run pytest`; one test: `uv run pytest tests/test_corpus.py::<name>`
- `uv run ruff check`
- `uv run harf-font sources fetch` downloads the pinned font and text into the git-ignored `.sources/`; then `corpus check`, `audit --out DIR` and `shape --out DIR`. Send output to the git-ignored `build/`: it can contain Qur'anic text.

fast-check 5: `fc.assert` returns a promise, so `await` it or a failing property passes unnoticed.

## What is being built

A local-first studio in which calligraphers draw constant-width Arabic/Qur'anic glyphs with a stylus, and the tool compiles them into a working font and typeset Mushaf proof pages. The first target is an Al-Fatihah proof page, growing to all 604 pages of a Madinah (Hafs) edition.

## Architecture (target)

- **Artist UI**: React + TypeScript + Vite, with Canvas 2D and Pointer Events (no WebGL/WebGPU). A Tauri 2 desktop shell comes only after the browser editor and compiler interface work.
- **Geometry**: a TypeScript prototype first; move kernels to Rust/WASM only when validated and necessary.
- **Font compiler**: a standalone Python/fontTools CLI with source-specific adapters. The UI side calls it through the CLI contract; stdout is reserved for the documented protocol (JSON lines for progress), stderr for logs.
- **Proof renderer**: HarfBuzz shaping and page layout, authoritative over the browser's FontFace preview.
- **Project format**: a working directory, archived as a `.harfstudio` ZIP. SQLite may be an index or cache, never the only copy of artwork.

Dependency direction: UI depends on the domain and editor interfaces; the compiler never imports UI code. Shared JSON schemas are the contract between the components.

Keep these six concerns separate: immutable corpus, page/line assignment, semantic glyph mapping, artist geometry, shaping/metrics, review evidence.

Planned tooling is pnpm workspaces, a pinned Python environment and Cargo, tested with Vitest, Playwright, pytest and Rust tests. The proposed directory layout is in §4.

## Invariants

These are stated as non-negotiable or as explicit rules in the plan:

- **Never alter Qur'anic text**, verse IDs, orthography, word order, page/line mapping or signs, including to make a line fit. No Unicode normalization that changes the text, and no automatic correction.
- **Never invent Qur'anic text, glyph mappings or ligature assignments.** Use synthetic or generic Arabic fixtures where real data is unavailable.
- Corpus, layout and font-reference inputs are versioned, checksummed and read-only. Corrections go through a separate re-import, audit and review.
- **A codepoint is not a glyph identity**, and neither is a compiled font's glyph ID. Use the opaque stable glyph key scoped to the pinned source (proposed form: `source-id:glyph-name`).
- Fail visibly: no silent fallback fonts, dropped marks or silent geometry repair. Dots, hamzah and other small marks are intentional structures that smoothing and cleanup must not delete.
- Store raw pen samples, fitted centerlines, stroke parameters and derived outlines separately; never discard raw input. Canvas zoom or resize must not change glyph coordinates.
- Label every proof experimental until its technical and qualified human review gates pass. Changing relevant artwork, shaping, source or layout invalidates the affected approvals.
- Do not commit proprietary font binaries or unlicensed text/layout assets. Store acquisition instructions and expected SHA-256 digests instead. Do not copy KFGQPC/QCF outlines; they are for visual comparison only.
- Fix layout and shaping problems through reproducible cases, not verse-specific hacks.

## Working order

ADRs marked "Proposed" (static vs variable builds, glyph mapping, project format, geometry) await the maintainer's decision. The corpus has passed structural checks only: it is not verified text. Open M0 findings are in `docs/verification/`, and rights questions that block a public release are in `docs/legal/README.md`. M1 still needs the real-pen test in `docs/verification/stylus-test-protocol.md`.

Record architectural decisions as ADRs under `docs/adr/`. Each PR should state the contract version it consumes, its acceptance criteria and its test evidence.

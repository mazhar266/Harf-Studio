**Status:** Proposed technical implementation plan — no implementation or release has been verified yet.

<aside>
✒️

**Mission:** Make original, handwritten-style Arabic and Qur’anic font design accessible to calligraphers. Artists draw natural, constant-width ink strokes; the studio handles geometry, contextual forms, anchors, typesetting and reproducible font compilation, while protecting the integrity of the Qur’anic text.

</aside>

Research specification: Mushaf Font Studio (the earlier working title of Harf Studio). Related research: Handwritten Mushaf.

This is the engineering plan for that research, not a replacement for it. The first deliverable is Mazhar’s own handwritten-style Madinah Mushaf. Liquid Mushaf is a separate project; integration is optional.

# 1. Product scope and non-negotiables

## First usable release (MVP)

- A Windows/macOS/Linux-friendly, local-first studio for a Wacom or other compatible stylus, mouse and keyboard.
- Import the exact pinned DigitalKhatt Madina font/source and matching Hafs ‘an ‘Asim corpus plus Madinah layout data. Inspect their actual format before committing to a compiler strategy.
- Draw and edit reusable Arabic base shapes, contextual forms, dots, hamzah, diacritics, ligatures and Quranic signs with a constant-width pen.
- Preserve the original semantic character mapping, contextual shaping and mark placement; support a full read-only reference of the verified text.
- Compile a usable static test font, preview actual Arabic passages, render the Al-Fatihah proof page and export a portable project archive.
- Grow from Al-Fatihah to representative passages and eventually all 604 pages of the chosen Madinah edition, retaining the authorized word, line and page assignments.

## Non-negotiable principles

- The artwork editor never changes the source Qur’anic text, verse IDs, orthography, word order, page/line mapping or required signs.
- Text, layout and font-reference inputs are versioned, checksummed and read-only; corrections require a separate re-import, audit and review.
- A font’s internal glyph ID is not a permanent public identity across builds. Preserve semantic mapping and required behavior; use a stable studio key scoped to the pinned source.
- Original artwork is retained; no flattening to bitmap as the master representation.
- No silent fallback fonts, dropped marks, destructive Unicode normalization, unreviewed automatic text correction or hidden line-fitting changes.
- Every proof is labeled experimental until the appropriate technical and qualified human review gates are passed. A successful build alone does not establish Qur’anic accuracy.

## Outside the MVP

Real-time collaborative editing, AI-generated Qur’anic writing, automatic publication, every qirā’ah/riwāyah, variable-font authoring, commercial cloud services, native mobile font compilation, and universal support for arbitrary third-party font formats.

# 2. Architecture decision

## Source model: Unicode first, QCF compatibility later

| Approach | Benefits | Tradeoffs | Decision |
| --- | --- | --- | --- |
| DigitalKhatt Madina / reusable Unicode shaping font | Reuses components and contextual letterforms; suitable for font and fluent text rendering | Complex GSUB/GPOS, variation, justification and anchors | Primary architecture; confirm exact source first |
| KFGQPC/QCF page-specific word glyphs | Direct compatibility with a specific existing page-glyph encoding | Many page-dependent glyphs; distinct mapping contract; potential licensing restrictions | Separate future adapter, not MVP |
| Font from scratch | Full control and original artwork | Implementing Arabic shaping and Quranic typography from zero is extensive | Avoid until audit shows a compelling reason |

Use the KFGQPC Mushaf for visual and orthographic comparison. Do not copy, redistribute or alter its font outlines without appropriate permission. Confirm the exact DigitalKhatt source license, notices, reserved names, text/layout redistribution terms and export rights. Do not assume that free access gives modification rights.

Preserve a distinct separation between: (1) immutable corpus, (2) page/line assignment, (3) semantic glyph mapping, (4) artist-created geometry, (5) shaping/metrics, and (6) review evidence.

## Component architecture

```
                           HARF STUDIO    
     ┌────────────────────────────────────────────────┐
     │ React + TypeScript artist workspace / preview   │
     │ Canvas input • vector editing • glyph queue     │
     └───────────────┬──────────────────┬─────────────┘
                     │                  │
       Stroke / glyph document      Read-only source index
                     │                  │
      ┌──────────────▼─────────┐        │
      │ Geometry core          │        │
      │ strokes, curves, joins │        │
      │ offsets, outlines      │        │
      └──────────────┬─────────┘        │
                     │                  │
      ┌──────────────▼──────────────────▼─────────────┐
      │ Versioned project + build manifest             │
      │ stable glyph keys • anchors • metrics • assets │
      └──────────────┬────────────────────────────────┘
                     │ build/inspect request
      ┌──────────────▼────────────────────────────────┐
      │ Python compiler • fontTools • source adapters  │
      │ validation • font bundle • build report        │
      └──────────────┬────────────────────────────────┘
                     │
      ┌──────────────▼────────────────────────────────┐
      │ HarfBuzz shaping • layout proof • QA reports   │
      │ text integrity • glyph coverage • page proofs  │
      └──────────────┬────────────────────────────────┘
                     │
             Font / SVG / proof PDF / project archive
```

# 3. Technology stack

| Layer | Selected technology | Reason |
| --- | --- | --- |
| Web UI | React, TypeScript, Vite | Fast iteration; readable interfaces and reusable components |
| Interaction | Canvas 2D and Pointer Events; evaluate Paper.js for path editing | Low drawing overhead without a 3D rendering engine |
| Geometry | Begin with TypeScript prototype; move validated numerical kernels to Rust + WASM when necessary | Portable precision and reuse; avoid building two geometry implementations prematurely |
| Desktop | Tauri 2 + Rust | Native file access, offline execution and shared web UI |
| Font compilation | Python, fontTools; DigitalKhatt-specific adapter | Font inspection, table manipulation and export; account for actual source build process |
| Shaping | HarfBuzz (native or Python bindings) | Inspect resolved glyphs, clusters, advances, positions and shaping features |
| Preview | Real generated fonts via FontFace in UI; authoritative proof renderer follows HarfBuzz output | Interactive preview plus independent layout checks |
| Data | Portable project directory/archive; SQLite as optional local index/cache | Human-inspectable assets and interoperability |
| Tests | Vitest, Playwright, pytest; Rust unit/property tests where applicable | Reproducible UI, geometry, font and integrity tests |
| CI | GitHub Actions or existing CI, OS-specific build matrix | Consistent dependency locks, test runs and packaged artifacts |
| Future collaboration | FastAPI + PostgreSQL + object storage | Add only after single-user workflow and schemas stabilize |

Neither WebGL nor WebGPU is needed for the initial 2D editor. Native graphics acceleration is not a priority unless profiling demonstrates a bottleneck. Use Tauri only after the browser editor and compiler interface work; Tauri desktop can bundle the Python build CLI as a sidecar, but the platform-specific executable and its dependencies must be packaged and tested.

# 4. Repository layout and engineering ownership

Recommended monorepo for the initial project. Keep the boundaries clear so agents can implement separate components in parallel without frequent merge conflicts.

```
harf-studio/
  apps/
    studio-web/             # React artist workspace
    studio-desktop/         # Tauri shell, local commands and packaging
  packages/
    domain/                 # shared schemas, IDs, validation, contracts
    editor/                 # drawing/rendering/document history
    geometry/               # stroke fitting, expansion, clipping
    source-index/           # corpus and glyph-index readers
    preview/                # glyph, word, line, page previews
  engines/
    geometry-rs/            # optional Rust/WASM kernel
    font-compiler/          # Python CLI and source-specific adapters
    proof-renderer/         # HarfBuzz-based shaping/layout output
  schemas/
    project.schema.json
    glyph.schema.json
    build-request.schema.json
    build-report.schema.json
  fixtures/
    generic-arabic/         # permission-cleared test data
    hafs-pilot/             # exact authorized pilot data or import scripts
  tests/
    integration/
    regression/
    golden/
  tools/
    audit-font/
    audit-corpus/
    verify-build/
  docs/
    architecture/
    adr/
    contributor-guide/
    verification/
```

- Establish dependency direction: UI depends on the domain and editor interfaces; the compiler never imports UI code.
- Use pnpm workspaces or equivalent for TypeScript, a pinned Python environment for the compiler, and Cargo for Rust. Record tested versions rather than relying on globally installed software.
- Do not commit proprietary font binaries, unlicensed text/layout assets or confidential material. Store acquisition instructions and expected SHA-256 digests when redistribution is not authorized.
- Document decisions in ADRs (architecture decision records): source model, project format, stroke representation, compiler, shaping/proof pipeline, verification and distribution.
- Establish formatting/linting, unit tests, contract tests and a clean CI build before several agents start modifying interdependent modules.

# 5. Source audit and canonical mapping

## Import and inventory pipeline

1. Obtain the exact font binary, authorized source and exact release/commit used for Liquid Mushaf.
2. Pin the Hafs edition, corpus revision and matching line/page manifest; verify identifiers and hashes.
3. Inspect the font’s units per em, glyph order, cmap, outlines/components, horizontal metrics, GDEF, GSUB, GPOS, variation tables and any color or hinting instructions.
4. Shape the entire corpus with the pinned font using HarfBuzz. Record each reached glyph, source Unicode cluster, joining context, features, positions, advance and actual occurrence. Test relevant justification/variation settings.
5. Produce a dependency graph of reusable components and contextual variants. Resolve signs, numerals and components without a direct Unicode cmap entry.
6. Classify each required glyph: hand-drawn master, generated component, derived contextual variant, imported/reference-only, or exceptional manual work.
7. Generate the actual drawing queue and coverage report. Previously discussed estimates of approximately 1,185–1,219 source glyphs and 150–230 manual shapes are hypotheses only, not verified counts for this font.

## Stable identities

A studio glyph key is opaque and stable within the source contract. A proposed identifier structure is `source-id:glyph-name`; detect duplicate/ambiguous names, record the source glyph index for diagnostics and keep the semantic mapping as separate data. The example is illustrative, not an actual Quranic mapping.

```json
{
  "schemaVersion": 1,
  "sourceId": "pinned-source-id",
  "glyphKey": "pinned-source-id:example-glyph",
  "sourceGlyphName": "example-glyph",
  "sourceGlyphIndex": null,
  "unicodeSequences": [],
  "contexts": [],
  "corpusOccurrences": [],
  "componentKeys": [],
  "anchors": [],
  "classification": "manual",
  "status": "not_started",
  "artworkRevision": null
}
```

- Never use a codepoint alone as a unique glyph identity; contextual forms and ligatures may not have their own codepoints.
- Never assume similarly shaped letters or marks can be substituted automatically. Explicitly model dependencies and exceptions.
- Preserve immutable source mappings separately from editable metrics/artwork. For each import, compare counts, mapping invariants and reachability.
- For a future QCF adapter, use the exact font edition and page plus its codepoint/glyph identity. A PUA codepoint from one page does not necessarily mean the same thing on another.

# 6. Drawing and geometry engine

## Artist workflow

- Select a glyph from the prioritized queue; show source reference, current original artwork, representative word contexts and review state.
- Draw with Wacom pen, with pressure-independent brush width by default. Display baseline, x-height equivalents/reference guides, ascender/descender bounds, side bearings, joins and anchors.
- Offer zoom, pan, fit-to-glyph, stroke-select, point/handle editing, undo/redo, erase individual strokes and restore prior revisions.
- Capture optional pressure, tilt and timestamps for diagnostics or later styles without coupling them to the monoline appearance.
- Support vector SVG import/export, editable paths, component placement and keyboard shortcuts. Imported artwork must validate before use.
- Save and advance to the next glyph; retain unfinished drafts, no auto-approval.

## Vector processing

```
Pointer samples
  -> coordinate normalization
  -> editable centerline path
  -> conservative curve fitting
  -> explicit nib-width stroke
  -> closed outline expansion
  -> overlap / winding cleanup
  -> font-unit conversion
  -> glyph outline + metrics + anchors
  -> render and validation
```

- Store raw samples, fitted centerlines, stroke parameters and derived outline separately. Do not discard raw input.
- Use screen-to-font coordinate transforms with known units and Y-axis convention. Zooming or resizing the canvas must not change glyph coordinates.
- Treat dots, hamzah, small marks and disconnected strokes as intentional independent structures. Smoothing must retain topology and avoid silently deleting small features.
- Handle joins, caps, closed curves, intersections and overlapping contours explicitly. Establish fixtures for acute joins, short strokes, tiny marks, disjoint contours and undo.
- Validate winding, closed contours, self-intersections, finite coordinates, bounding boxes and generated outline failures before compiling. Report ambiguous geometry rather than silently repairing it.
- Store nib width in project font units; permit explicitly reviewed per-stroke or per-glyph exceptions for legibility.
- Start with a simple, deterministic geometry approach. Profile high-rate input and only then optimize with coalesced events, workers or Rust/WASM.

## Usability targets (proposed, to measure on actual hardware)

- Target responsive pen feedback around 60 Hz on the baseline Mac mini and Windows Wacom test system.
- Autosave after a completed gesture or short idle interval; recover from app interruption.
- Mid-stroke preview should not block on compiling a new font.
- Work on existing desktop hardware without requiring a dedicated GPU.
- Support keyboard-only navigation of glyph inventory and reviews. For finer accessibility, provide numeric metrics and anchor editing as alternatives to dragging.

# 7. Data model and portable project format

Use an editable working directory during development and a versioned .mushafstudio ZIP archive for sharing/export. SQLite may index records; it is not the sole copy of original art.

```
project.mushafstudio
  manifest.json
  source/
    source-manifest.json
    corpus-manifest.json
    layout-manifest.json
  glyphs/
    <stable-key>.json
    <stable-key>.svg
  components/
  metrics/
  anchors/
  revisions/
  reviews/
  build-lock.json
  reports/
```

Manifest: project ID, schema version, source/edition ID, source commit, corpus/layout hashes, units per em, nib width, feature configuration, dependency versions, applicable licenses and compatible project format.

Glyph record: stable key, original and fitted strokes, outline reference, component transforms, metrics, anchor names/positions, editable revision, provenance and approval state.

Review record: subject type, revision hash, reviewer identity (with consent and appropriate visibility), review type, checklist findings, result and timestamp. Store technical and Qur’anic review separately.

Project migration must preserve mappings and original art; keep a pre-migration copy and reject unsupported newer formats rather than guessing. Validate archive entries, file sizes, identifiers and path traversal protections; never execute imported files.

# 8. Font compiler program

## CLI contract

Use a standalone CLI as the primary compiler interface, called by Tauri or an approved local development service. No app needs to understand Python internals.

```bash
mfs-font audit --source source-manifest.json --out audit/
mfs-font build --project project/ --out build/ --profile pilot
mfs-font shape --font build/StudioPilot.ttf --fixture fixtures.json
mfs-font verify --project project/ --build build/ --out reports/
```

These command names are proposed interfaces, not existing tools.

A build request identifies the project revision, source digest, target format, feature settings and requested output profile. A response reports success/failure, structured diagnostic codes, artifact paths, artifact hashes, toolchain versions and test summaries. Progress can be emitted as JSON lines; reserve stdout for the documented protocol and stderr for diagnostic logs.

## Compiler tasks

- Build the initial source-specific adapter after inspecting DigitalKhatt’s source and build pipeline; decide whether its generated source can be rebuilt with new masters or whether a static, permitted derived font is appropriate.
- Extract reference outlines and metrics for comparison; convert original closed vectors into glyph outlines, respecting the chosen font flavor and coordinate system.
- Preserve or deliberately rebuild relevant substitutions, ligatures, glyph classes, mark attachment and positioning. Recalculate metrics, anchors and components where art changes; do not blindly preserve obsolete geometry-dependent values.
- Validate entry/exit joins for contextual forms, base and mark anchor classes, mark-to-mark attachment, component placements and glyph reachability.
- Evaluate static instances first. Do not retain incompatible variation/hinting tables after replacing outlines; either rebuild applicable data or remove unsupported functionality deliberately and document limitations.
- Assign original font metadata and required license notices; avoid conflicting or reserved family names where applicable.
- Export static TTF and/or OTF based on the audited source; WOFF2 for web only once rendering/embedding is validated.
- Prevent publication of partially drawn fonts as complete Mushaf fonts. The preview may intentionally include reference artwork during development if permitted, visibly marked as incomplete, with provenance and no silent fallback.
- Build from a snapshot rather than live edits; cancel outdated jobs, use content-keyed cache and publish output atomically only after successful validation.

# 9. Qur’anic corpus, shaping and page proof pipeline

The first page renderer is not a floating-text editor. It has a versioned read-only corpus and a layout manifest identifying each word occurrence’s surah, ayah, ordinal, page and line. Special opening-page layouts must be represented explicitly.

## Shaping and layout

1. Load a pinned verse/word sequence with exact original codepoints.
2. Resolve the matching line assignments and shaping feature configuration.
3. Shape the line or appropriate contextual run using HarfBuzz with explicit script, direction, language and feature settings, preserving logical order.
4. Map shaped clusters to source occurrences without claiming every glyph maps to exactly one character.
5. Apply permitted layout methods and measure resulting advances/bounds. Preserve the word and line assignments, while allowing revised artwork metrics and authorized justification mechanisms.
6. Flag missing glyphs, overflow, clipped marks, unexpected positioning, broken joins and invalid fallback. Never change text to make a line fit.
7. Produce an interactive preview, glyph position trace and print-quality proof PDF. Store proof metadata and distinguish experimental output from reviewed release artifacts.

## Live previews

- Single glyph: editable paths, reference overlay, before/after bounding box and metrics.
- Word/context: real generated font in representative contexts, with missing/fallback state.
- Ayah: complete unchanged vocalized text mapped to its source.
- Page: assigned lines, original reference comparison, overflow/mark warnings, review panel.
- Export: selected proof pages or full edition; verify embedded font/render output, glyph positions and page dimensions. Preserve readable text accessibility/search behavior where technically possible without using it as a substitute for visual review.

# 10. Verification strategy and release gates

| Gate | Required evidence |
| --- | --- |
| Source integrity | Pinned trusted corpus, layout and font-source hashes; all word IDs mapped; exact sequence comparison |
| Inventory coverage | All required glyphs/contexts/signs accounted for; no unresolved references; actual manual/generated counts |
| Geometry | Valid outlines and bounds; no accidental tiny-mark loss; stable coordinate transforms and repeatable builds |
| Shaping | Complete-corpus and contextual tests; no .notdef or unexpected fallback; reviewed joining, clusters and mark placements |
| Layout | Correct word/line/page assignment for chosen edition; no unintended overflow, clipping, collisions or missing signs |
| Human review | Qualified reviewers check the actual rendered pages for the chosen riwāyah; findings resolved and approvals version-linked |
| Print proof | Review physical sample at intended size, including legibility of small signs, joins and spacing |
| Distribution | Licenses, names, source notices, corpus/embedding/print permissions confirmed; exact approved build checksums retained |

The required sign inventory includes the chosen edition’s harakat, shaddah, sukun, hamzah forms, dagger alif, alif waslah, small letters, zero signs, waqf signs, ayah markers, sajdah and rub‘ al-hizb markers where present. Check equivalence and placement in context; character counts alone are insufficient.

## Test approach

- Unit: identity/manifest validation, coordinate transforms, curve fitting, path expansion, contour invariants, history, dependency graph.
- Golden fixtures: representative original generic Arabic artwork, exact reference/source mappings, marks, joins, ligatures, variations and exceptions.
- Integration: import -> draw -> build -> shape -> page proof -> export -> re-import.
- Regression: render and compare selected contexts and all edition pages for structural errors. Visual diffs are flags for review, not proof of correctness.
- Platform: Windows + Wacom, macOS + tested tablet, Linux on supported build environments; evaluate iPad/Android browser pen behavior separately.
- Recovery/security: autosave after interruption, corrupted project rejection, malformed SVG/fonts, archive traversal, cancellation, stale build handling.
- Human review uses a versioned checklist, reviewer comments, issue resolution and explicit acceptance. Any relevant artwork, shaping, source or layout change invalidates affected approvals. Never infer approval from the absence of machine-detected errors.

# 11. Implementation milestones

No fixed dates or staffing assumptions. Each milestone has a verification gate; later work may proceed only where contracts are stable.

## M0 — Establish the source contract (first priority)

**Dependencies:** access to exact source font, authorized corpus/layout, relevant terms.

- [ ]  Locate DigitalKhatt source and font from Liquid Mushaf; pin version and verify all needed rights.
- [ ]  Obtain matching Hafs Madinah corpus & layout; generate checksummed manifests.
- [ ]  Implement fontTools audit and HarfBuzz full-corpus reachability tool.
- [ ]  Classify required glyphs, components and exceptions; generate a real drawing estimate.
- [ ]  Write ADR for static vs variable build strategy, and Unicode-first mapping.

**Done when:** machine-readable manifest, inventory, audit report and unresolved risks are documented; a reproducible reference shaping command exists.

## M1 — App skeleton and stylus prototype

**Dependencies:** domain schemas; can start a generic Arabic fixture in parallel with M0.

- [ ]  Create monorepo, CI, coding standards and schema validation.
- [ ]  Build Canvas-based editor with immutable coordinate transforms, pen events and constant-width drawing.
- [ ]  Implement raw sample storage, fitted paths, selection, zoom, undo/redo and autosave.
- [ ]  Implement project import/export and first geometry fixtures.
- [ ]  Test actual Wacom input on intended systems; record latency and usability findings.

**Done when:** artist can make, edit, save, reopen and export original vector shapes without losing stroke data.

## M2 — Geometry, glyph queue and functional font

**Dependencies:** M0 mapping contract and M1 editor/storage interfaces.

- [ ]  Implement reference glyph navigator, usage contexts, stable key lookup and progress states.
- [ ]  Add reusable components, joins, anchors and metrics editor.
- [ ]  Implement outline expansion/cleanup with failure diagnostics.
- [ ]  Implement Python compiler CLI, project snapshot and structured job reports.
- [ ]  Compile a small static test font; shape generic sample words and verify joins and marks.

**Done when:** original artwork is present in the generated font and sample shaping is verified against the source contract; no accidental cmap or mapping changes.

## M3 — Al-Fatihah vertical slice

**Dependencies:** working compiler, exact pilot source/corpus/layout.

- [ ]  Determine required glyph/context coverage for the complete pilot page.
- [ ]  Draw required original masters and exceptions; check all marks.
- [ ]  Render the assigned lines with the generated font and compare word order, clusters and page layout.
- [ ]  Export a versioned PDF proof and technical QA report.
- [ ]  Conduct initial knowledgeable human review and resolve findings.

**Done when:** complete experimental Al-Fatihah page uses intended artwork, with exact source text/mapping and no known missing or clipped marks; review status is explicit.

## M4 — Representative difficult pages

**Dependencies:** M3 lessons incorporated into source/geometry/compiler contracts.

- [ ]  Select dense lines from Al-Baqarah, stacked marks, long connections, rare signs, ligatures and challenging justification contexts from audit results.
- [ ]  Extend the drawing queue and add regression fixtures.
- [ ]  Validate spacing, anchors, component reuse and line-fitting behavior.
- [ ]  Fix limitations using reproducible cases rather than hardcoded verse-specific hacks.

**Done when:** selected difficult cases and regression suite pass with technical and reviewed evidence; unresolved issues remain visible.

## M5 — Full Hafs prototype

**Dependencies:** stable representative shaping and rendering; drawing inventory complete.

- [ ]  Finish original artwork and required generated variants.
- [ ]  Generate all 604 pages for the chosen edition and machine-audit source integrity, marks, glyph coverage, assignments and overflow.
- [ ]  Produce reproducible font, PDF, manifests and proof checksums.
- [ ]  Organize full page-by-page independent qualified review and track corrections.

**Done when:** whole-edition experimental proof passes machine gates. Public-release approval is a separate milestone.

## M6 — Private print and publication review

**Dependencies:** M5 complete, qualified reviewers available and licensing confirmed.

- [ ]  Print samples at actual intended page size; review letter distinction, signs, ink width and overall legibility.
- [ ]  Complete full review, fix findings, regenerate proofs and recheck affected approvals.
- [ ]  Freeze the exact approved source, artwork, font, page proof, verification report and hashes.
- [ ]  Confirm permission/requirements for publication and distribution; label digitally typeset handwritten-style Mushaf accurately.

**Done when:** documented human approval and distribution checks cover the actual frozen release. Until then, keep it experimental/private.

## M7 — Public studio alpha (tooling release)

- [ ]  Package Tauri desktop shell, compiler dependencies and signed installers where applicable.
- [ ]  Add onboarding, keyboard shortcuts, error messages, sample permission-cleared non-Qur’anic project, import/export guide and contributor docs.
- [ ]  Validate offline operation, backup/recovery, dependency security and cross-platform behavior.
- [ ]  Release the software under GPLv3 (see `LICENSE`) and publish only authorized assets.
- [ ]  Clearly separate the studio release from any unverified Mushaf or font release.

**Done when:** independent testers can create, edit, compile, preview and reopen an example project without maintainer assistance.

## M8 — Platform and collaboration expansion

- [ ]  Test installable browser/PWA workflow and mobile pen input before promising full mobile compilation.
- [ ]  Introduce explicit review roles, asynchronous art/task assignment, versioned submissions and conflict handling.
- [ ]  Consider FastAPI/PostgreSQL and object storage only when synchronization is needed. Keep local project portability.
- [ ]  Add independently verified additional templates (e.g. Warsh or IndoPak), each with separate corpus/layout/source contracts; never reuse Hafs review status.

# 12. Parallel development and AI agent coordination

The project should exploit independent implementation tasks but avoid uncontrolled changes to the immutable mapping schema or compiler assumptions.

| Workstream | Scope and first deliverable | Dependency |
| --- | --- | --- |
| A — Source audit | Font/corpus import, inventory, reachability report | Authorized inputs |
| B — UI | React shell, glyph navigator, editor interaction | Domain interface |
| C — Geometry | Centerline storage, curve fitting, stroke expansion, vector fixture tests | Geometry contract |
| D — Compiler | Python CLI, source adapter, build diagnostics | A findings; CLI contract can start earlier |
| E — Persistence | Portable file format, schema validation, undo history, recovery | Domain schema |
| F — Preview | Glyph/word preview skeleton, then HarfBuzz/page proofs | A + D |
| G — QA and CI | Test harness, fixtures, integrity checks, platform matrix | Shared contracts |

First integration sequence: A defines source mapping -> B/C/E produce original editable geometry -> D compiles snapshot -> F renders -> G validates. Once the vertical slice passes, expand independent features and drawing tasks.

- Protect schemas and source manifests with maintainer review. Each PR identifies the contract version it consumes, its acceptance criteria and test evidence.
- Give implementation agents a bounded task description, exact files, interfaces, fixtures and out-of-scope rules. Independent UI work can proceed with synthetic fixtures; do not invent Qur’anic mappings.
- No AI-generated Quranic text, guessed ligature assignments or automatic sign removal. Treat generated code as untrusted until tests and human review pass.
- Suggested parallel kickoff after M0 starts: scaffold/CI, source audit, editor prototype, geometry fixtures and project schema proposal. Stop at contract boundaries rather than allowing every agent to independently decide architecture.

# 13. Main risks and decisions

| Risk | Mitigation / decision gate |
| --- | --- |
| Exact source build path not known | Audit DigitalKhatt version and format before selecting static or variable compilation strategy |
| Font licensing or source redistribution restrictions | Verify original terms; prefer authorized source, distribute only permitted artifacts and notices |
| Manual drawing workload larger than expected | Use real corpus-driven inventory, reusable components and explicit exceptions; never promise a fixed glyph count |
| Incompatible outline, anchor or justification changes | Source-specific adapter, contextual fixtures, static prototype, documented feature limitations |
| Small Quranic signs disappear in geometry processing | Preserve original samples, separate marks and test each sign; fail review rather than silently clean them |
| Difference between logical text and visible glyphs | Immutable codepoint/word contract plus shaping traces, visual inspection and full human review |
| Pen performance and platform differences | Browser prototype and actual Wacom tests before packaging; profile rather than over-engineer |
| Too much scope before useful outcome | Start with Al-Fatihah vertical slice; full corpus, cloud collaboration and mobile wrappers come later |
| False confidence from automated QA | Human review and physical proof remain mandatory; version-linked sign-off |
| Existing reference exact spacing not achievable | Prioritize correct content and legibility; use reviewed metrics/justification without changing line assignment or text |

## Decisions made

- Software license: GPLv3 (see `LICENSE`). Licensing of fonts, corpus, layout and artwork is separate and still to be confirmed.

## Decisions to make during M0

- Exact DigitalKhatt variant, commit, generation pipeline and static font strategy.
- Exact Madinah edition and fully compatible Hafs corpus/layout resources.
- Whether QCF export is needed at all; do not make it the core compiler contract now.
- Final geometry library (Paper.js or alternatives after a pen/offset spike), runtime split and packaging tooling.
- Target print dimensions and visual acceptance examples.
- Target deployment platforms, reviewers and public distribution permissions.

# 14. Immediate coding checklist

- [ ]  Obtain the exact permitted DigitalKhatt source/font and matching layout from the Liquid Mushaf project.
- [ ]  Establish repository, ADRs, immutable source manifests and initial domain schemas.
- [ ]  Implement a CLI font/corpus audit; calculate actual glyph and component counts.
- [ ]  Build a Wacom-friendly web drawing spike with constant-width and editable centerlines.
- [ ]  Agree on artwork/anchor/metrics project contracts and test fixtures.
- [ ]  Make a small generic Arabic font prototype before compiling the Quranic pilot.
- [ ]  Render and validate Al-Fatihah proof; review with knowledgeable readers.
- [ ]  Only after the vertical slice, package desktop builds and scale artwork production.

# 15. Technical references

- DigitalKhatt Madina source repository
- QUL Mushaf layout resources
- Quran Foundation font rendering guide
- FontTools font and table documentation
- HarfBuzz shaping documentation
- Arabic OpenType shaping specification
- MDN Pointer Events
- MDN coalesced pointer events
- Tauri 2 documentation
- Tauri external binaries and sidecars

**Next action:** execute M0 source/inventory audit and a small Wacom drawing spike in parallel. Do not start drawing hundreds of Arabic forms until we know the exact required inventory and mapping strategy.

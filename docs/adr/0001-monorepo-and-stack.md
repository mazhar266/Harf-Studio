# 0001: Monorepo and stack

## Status

Proposed, 2026-12-25.

## Context

The artist UI, the geometry code, the project format and the font compiler share data contracts and change together while those contracts settle. Several contributors and agents work in parallel, so boundaries have to be checked by tools. Plan sections 3 and 4 propose the stack and the layout.

## Decision

- Use one repository, with pnpm workspaces for TypeScript (`apps/*`, `packages/*`) and a separate uv project for Python (`engines/font-compiler`). Both lockfiles are committed, and CI installs from them without changing them.
- Allow only this dependency direction: `domain` <- `geometry` <- `editor` <- `studio-web`, and `domain` <- `project` <- `studio-web`. ESLint rejects any other import between packages. Python shares data with TypeScript only through JSON files and the schemas in `schemas/`.
- Consume packages as TypeScript source. They have no build step; only the web app is bundled.
- Use React and Vite for the UI, with Canvas 2D and Pointer Events for drawing.
- Test with Vitest, fast-check, Playwright (Chromium) and pytest.
- Validate untrusted data with hand-written parsers in `@harf/domain`. The JSON Schemas are a second statement of the same rules, for other languages, and a test compares the two.
- In CI, give jobs read-only permissions and no secrets, pin actions to commits, and never download the font or corpus sources.

Rust/WASM geometry, the Tauri shell and any server are deferred until a measured need appears.

## Alternatives considered

- **Separate repositories.** Every contract change would need coordinated releases.
- **A schema library, or types generated from JSON Schema.** This would remove the duplicated rules. It adds a runtime dependency or a generation step, and some rules, such as unique stroke IDs, still need code. Reconsider if the number of schemas grows.
- **Rust geometry from the start.** The algorithms are still changing, and there is no evidence yet that TypeScript is too slow.

## Consequences

- One commit can change a contract and everything that uses it.
- Contributors need both Node and uv, although each side can be worked on alone.
- Each validation rule is written twice. The agreement test catches differences only for the fields and values it probes.
- Browser tests cover Chromium only. Other browsers and real pen hardware need manual checks.

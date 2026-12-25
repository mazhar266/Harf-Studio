# Shared contracts (version 1)

`packages/domain/src/types.ts` is the TypeScript contract. This file covers what types cannot express.

## Dependency direction

`domain` <- `geometry` <- `editor` <- `studio-web`; `domain` <- `project` <- `studio-web`. Nothing imports from `apps/`. Python never imports or parses UI code.

## Geometry (`@harf/geometry`)

Pure functions, font units, Y up, deterministic:

- `fitCenterline(samples: Sample[], options?: { tolerance?: number }): Centerline`
- `expandStroke(centerline: Centerline, nib: NibParams): { outline: Outline; diagnostics: Diagnostic[] }`
- `expandGlyph(strokes: Stroke[]): { outline: Outline; diagnostics: Diagnostic[] }`
- `validateOutline(outline: Outline): Diagnostic[]`
- `centerlineToSvgPath(c: Centerline): string`, `outlineToSvgPath(o: Outline): string` (font units, no Y flip)
- `hitTestCenterline(c: Centerline, p: Point): { distance: number; segment: number; t: number }`

## Project (`@harf/project`)

- `createProject(input: { name: string; sourceId?: string; unitsPerEm?: number }): Project`
- `packProject(project: Project): Promise<Uint8Array>` and `unpackProject(bytes: Uint8Array): Promise<Project>` (`.mushafstudio` ZIP; `unpackProject` throws `ProjectError` with a `code`)
- `interface ProjectStore { list(): Promise<ProjectManifest[]>; load(id: string): Promise<Project | undefined>; save(p: Project): Promise<void>; remove(id: string): Promise<void> }` with `createIndexedDbStore()` and `createMemoryStore()`

Validation lives in `@harf/domain`: `parseProjectManifest(u: unknown)`, `parseGlyphRecord(u: unknown)`, throwing on invalid or newer-schema input.

## Studio UI test IDs

`canvas`, `tool-pen`, `tool-select`, `tool-pan`, `tool-erase`, `undo`, `redo`, `zoom-in`, `zoom-out`, `zoom-fit`, `nib-width`, `glyph-list`, `glyph-item` (with `data-glyph-key`), `save-state` (with `data-state="saved|saving|dirty|error"`), `export-project`, `import-project` (file input), `stroke-count`, `pen-diagnostics`.

## Python (`mfs_font`)

- `sources`: `load_manifest(source_id) -> SourceManifest`, `source_path(source_id, filename) -> Path` (raises if the file is missing or its SHA-256 differs). CLI: `sources fetch`, `sources verify`.
- `corpus`: `@dataclass(frozen=True) Line(page: int, line: int, kind: str, text: str)`, with `kind` in `surah_header | basmala | ayah`; `load_lines() -> list[Line]`, 1-based pages and lines, exact codepoints. CLI: `corpus audit`.
- `audit`: static font inventory. CLI: `audit`.
- `shape`: HarfBuzz reachability over `corpus.load_lines()`. CLI: `shape`.

Source IDs: `digitalkhatt-madina` (font) and `digitalkhatt-text` (page and line text). Fetched files live in the git-ignored `.sources/<source-id>/`. Bulk reports go to the git-ignored `build/`; committed docs hold summaries only.

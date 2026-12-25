# ADR 0005: Geometry approach

Status: Proposed

## Context

`@harf/geometry` turns raw pen samples into an editable centerline, and centerlines into closed font outlines of constant width. Small marks must never disappear, the result must be reproducible, and problems must be reported rather than repaired silently. The plan asks for a simple TypeScript prototype before any Rust/WASM or a large library.

## Decision

Write the kernel in TypeScript, as pure functions with no runtime library.

### Centerline fitting

Schneider's least-squares cubic fitting, run separately between detected corners.

- Every usable sample lies within `tolerance` of the curve (default 2 font units). The error is measured on the raw samples after fitting; if an attempt misses, a stricter one runs, ending in straight lines through every sample.
- Jitter is averaged out to choose the curve's shape, but the curve is judged against the raw samples.
- A stroke that fits in a box with a diagonal of twice the tolerance (4 units by default) becomes a dot.
- A stroke is closed only if it ends within 0.9 of the tolerance from its start and goes round some area.
- `fitCenterlineDetailed` also returns the measured error, the corners and the number of ignored samples.

### Outline expansion

The stroke is built from loops that are each wound counter-clockwise: one per smooth stretch, plus joins and caps. Where the curve is tighter than half the nib, a plain offset runs backwards and forms cusps. There, the nib radius is swept over the area instead. Offsets are cubics within 0.05 units of the exact offset.

### Overlaps are merged now

`expandStroke` and `expandGlyph` return outlines with overlaps already merged. The alternative was to keep overlapping contours for the nonzero fill rule and report them. We merge because:

- the contract promises counter-clockwise outer contours and clockwise holes, which has no meaning for overlapping contours;
- overlaps can render badly in some rasterizers and print workflows, and would need cleaning later in the compiler, away from the artist;
- merging shows immediately which strokes became one shape, which mark is hidden and which counter is closing.

The strokes stay the master, so merging loses nothing.

The union is our own (`src/arrange.ts`). Edges are flattened for the calculation only: each remembers its curve and parameter range, so the output is made of pieces of the original cubics. Edges are snapped to a grid of 1/1024 unit and cut at all crossings, then those between covered and uncovered area are kept.

`polygon-clipping` was not used for this. It returns polygons and so loses the curves, and it fills by the even-odd rule, which would punch holes where a stroke crosses itself. It serves only as an independent check in the tests, so it can become a dev dependency.

### What is reported

Expansion never drops an outer contour. It reports:

| Code                                               | Severity | Meaning                                                                 |
| -------------------------------------------------- | -------- | ----------------------------------------------------------------------- |
| `INVALID_NIB`, `INVALID_COORDINATES`               | error    | The stroke cannot be expanded                                           |
| `UNION_FAILED`                                     | error    | Overlaps were not merged; the unmerged contours are returned            |
| `EMPTY_CENTERLINE`, `CENTERLINE_GAP`               | warning  | The centerline is missing or broken                                     |
| `STROKE_HIDDEN`                                    | warning  | Other strokes cover this one completely                                 |
| `SMALL_COUNTER`                                    | warning  | An enclosed space narrower than 2 units was kept                        |
| `HAIRLINE_HOLE_FILLED`                             | warning  | A hole narrower than 0.05 units, the accuracy of the offset, was filled |
| `STROKES_MERGED`, `TIGHT_CURVATURE`, `MITER_LIMIT` | info     | Expected effects of the drawing                                         |

`validateOutline` checks any outline and changes nothing. Its codes are the `OutlineDiagnosticCode` type.

## Evidence

Measured on 25 December 2026 in a shared cloud container with Node 22, not on the target hardware.

| 500-sample stroke      | Largest fit error | Centerline / outline segments | Fit, median | Expand, median |
| ---------------------- | ----------------- | ----------------------------- | ----------- | -------------- |
| Clean                  | 1.16 units        | 7 / 27                        | 1.3 ms      | 1.5 ms         |
| With ±1 unit of jitter | 1.77 units        | 12 / 39                       | 1.5 ms      | 1.9 ms         |
| Spiral                 | 1.71 units        | 9 / 43                        | 1.1 ms      | 1.7 ms         |

The first call took up to 19 ms to fit and 15 ms to expand, before the engine had optimized the code.

Coverage was compared with the exact area under a round nib. On 6,000 random strokes and 400 random six- or seven-stroke glyphs, none of about 383,000 test points was wrong. Points within 0.2 units of the edge were skipped. The slowest random stroke took 148 ms.

## Consequences

- No WASM or worker is needed for ordinary strokes. A dense scribble (500 random samples, 392 segments) takes about 1.3 s to expand, so the editor should not expand on every pen move.
- Outlines are cubic and have no points added at extremes. The compiler must convert and round them for its target format, and check them again afterwards.
- The union code is ours to maintain, which is why it has property tests against an independent definition of coverage.

## Known limits

- Two edges that nearly coincide can produce a hairline hole, which is filled and reported.
- A corner sharper than the miter limit of 4 is bevelled, so a cusp drawn with miter joins has a flat end.
- With butt caps, a curve tighter than half the nib right at the stroke end can show a short faceted edge.
- Corner detection uses fixed thresholds (55 degrees over about 6 units each side). They were tuned on synthetic shapes and need checking with real pen input.

"""Shapes the whole pinned corpus with HarfBuzz and inventories the glyphs it reaches.

The text is passed to HarfBuzz codepoint for codepoint. The output shows what
the pinned font does with the pinned text; it is not evidence that either is correct.
"""

import argparse
import hashlib
import json
import statistics
import sys
import unicodedata
from collections import Counter
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import uharfbuzz as hb

from harf_font import audit, corpus, inventory, sources
from harf_font.inventory_metapost import metapost_files, parse_programs

EXAMPLES = 3

CONFIG = {
    "script": "Arab",
    "language": "ar",
    "direction": "rtl",
    "clusterLevel": "MONOTONE_CHARACTERS",
    "bufferFlags": ["BOT", "EOT"],
    "unit": "one buffer per corpus line",
}


@dataclass(frozen=True)
class Glyph:
    name: str
    cluster: int
    x_advance: int
    y_advance: int
    x_offset: int
    y_offset: int


class Shaper:
    def __init__(
        self,
        data: bytes,
        features: Mapping[str, bool] | None = None,
        variations: Mapping[str, float] | None = None,
    ) -> None:
        self.features = dict(features or {})
        self.variations = dict(variations or {})
        self._font = hb.Font(hb.Face(data))
        if self.variations:
            self._font.set_variations(self.variations)
        self._names: dict[int, str] = {}

    def _name(self, glyph_id: int) -> str:
        if glyph_id not in self._names:
            self._names[glyph_id] = self._font.glyph_to_string(glyph_id)
        return self._names[glyph_id]

    def shape(self, text: str) -> list[Glyph]:
        """Glyphs in visual order, left to right. Clusters are codepoint offsets into `text`."""
        buffer = hb.Buffer()
        buffer.add_codepoints([ord(char) for char in text])
        buffer.script = CONFIG["script"]
        buffer.language = CONFIG["language"]
        buffer.direction = CONFIG["direction"]
        buffer.cluster_level = hb.BufferClusterLevel.MONOTONE_CHARACTERS
        buffer.flags = hb.BufferFlags.BOT | hb.BufferFlags.EOT
        hb.shape(self._font, buffer, self.features)
        return [
            Glyph(
                self._name(i.codepoint), i.cluster, p.x_advance, p.y_advance, p.x_offset, p.y_offset
            )
            for i, p in zip(buffer.glyph_infos, buffer.glyph_positions, strict=True)
        ]


def codepoints(text: str) -> str:
    return " ".join(f"U+{ord(char):04X}" for char in text)


def cluster_sources(text: str, glyphs: Iterable[Glyph]) -> dict[int, str]:
    """The exact source characters behind each cluster value."""
    starts = sorted({glyph.cluster for glyph in glyphs})
    return {a: text[a:b] for a, b in zip(starts, [*starts[1:], len(text)], strict=True)}


@dataclass
class Usage:
    count: int = 0
    clusters: Counter = field(default_factory=Counter)
    neighbours: Counter = field(default_factory=Counter)
    examples: list[dict] = field(default_factory=list)


@dataclass
class Run:
    lines: int = 0
    glyphs: int = 0
    usage: dict[str, Usage] = field(default_factory=dict)
    missing: list[dict] = field(default_factory=list)
    widths: dict[str, list[int]] = field(default_factory=dict)
    digest: str = ""


def run_corpus(
    shaper: Shaper, lines: Iterable[corpus.Line], marks: Collection[str], trace=None
) -> Run:
    """Shape every line, collecting usage. `trace` receives the hashed text, one line each."""
    run = Run()
    digest = hashlib.sha256()
    for line in lines:
        glyphs = shaper.shape(line.text)
        row = [
            [g.name, g.cluster, g.x_advance, g.y_advance, g.x_offset, g.y_offset] for g in glyphs
        ]
        record = json.dumps([line.page, line.line, row], separators=(",", ":")) + "\n"
        digest.update(record.encode())
        if trace is not None:
            trace.write(record)
        run.lines += 1
        run.glyphs += len(glyphs)
        run.widths.setdefault(line.kind, []).append(sum(g.x_advance for g in glyphs))

        behind = cluster_sources(line.text, glyphs)
        logical = glyphs[::-1] if CONFIG["direction"] == "rtl" else glyphs
        before = "line-start"
        followers = ["line-end"] * len(logical)
        upcoming = "line-end"
        for position in range(len(logical) - 1, -1, -1):
            followers[position] = upcoming
            if logical[position].name not in marks:
                upcoming = logical[position].name
        for glyph, after in zip(logical, followers, strict=True):
            place = {"page": line.page, "line": line.line, "cluster": glyph.cluster}
            source = codepoints(behind[glyph.cluster])
            usage = run.usage.setdefault(glyph.name, Usage())
            usage.count += 1
            usage.clusters[source] += 1
            usage.neighbours[f"{before} | {after}"] += 1
            if len(usage.examples) < EXAMPLES:
                usage.examples.append(place)
            if glyph.name == ".notdef":
                run.missing.append(place | {"source": source})
            if glyph.name not in marks:
                before = glyph.name
    run.digest = digest.hexdigest()
    return run


def _usage_json(usage: Usage) -> dict:
    return {
        "count": usage.count,
        "sourceClusters": dict(sorted(usage.clusters.items())),
        "neighbours": dict(sorted(usage.neighbours.items())),
        "examples": usage.examples,
    }


def probe(
    data: bytes, lines: list[corpus.Line], graph: inventory.Graph, axes: list[dict], base: Run
) -> dict:
    """Glyphs each optional GSUB feature, and each axis extreme, adds to the default run.

    Every setting is applied alone to every line. Combinations are not tested.
    """
    settings: list[tuple[str, dict, dict]] = [
        (tag, {tag: True}, {})
        for tag in sorted(graph.features)
        if tag not in inventory.DEFAULT_GSUB_FEATURES
    ]
    for axis in axes:
        for value in (axis["minimum"], axis["maximum"]):
            settings.append((f"{axis['tag']}={value:g}", {}, {axis["tag"]: value}))
    results = {}
    for label, features, variations in settings:
        print(f"shape: probing {label}", file=sys.stderr)
        run = run_corpus(Shaper(data, features, variations), lines, ())
        results[label] = {
            "glyphRunSha256": run.digest,
            "reached": len(run.usage),
            "added": sorted(run.usage.keys() - base.usage.keys()),
            "missingGlyphs": len(run.missing),
        }
    return results


def reference_run(
    data: bytes,
    lines: list[corpus.Line],
    programs: Collection[str],
    source_id: str,
    out: Path,
    metapost_dir: Path | None = None,
    probes: bool = False,
    trace: bool = False,
) -> dict:
    font = audit.load_font(data)
    marks = {name for name, kind in audit.gdef_classes(font).items() if kind == "mark"}
    graph = inventory.build_graph(font)
    out.mkdir(parents=True, exist_ok=True)
    shaper = Shaper(data)
    if trace:
        with (out / "trace.jsonl").open("w", encoding="utf-8", newline="\n") as stream:
            run = run_corpus(shaper, lines, marks, stream)
    else:
        run = run_corpus(shaper, lines, marks)

    metapost, metapost_hashes = None, {}
    if metapost_dir:
        contents = {path.name: path.read_bytes() for path in metapost_files(metapost_dir)}
        metapost_hashes = {name: audit.sha256(content) for name, content in contents.items()}
        metapost = parse_programs(content.decode() for content in contents.values())

    cmap = font.getBestCmap()
    characters = sorted({ord(char) for line in lines for char in line.text})
    unmapped = [f"U+{cp:04X}" for cp in characters if cp not in cmap]
    static = graph.reachable(
        (cmap[cp] for cp in characters if cp in cmap), inventory.DEFAULT_GSUB_FEATURES
    )
    symbols = {name for cp, name in cmap.items() if unicodedata.category(chr(cp)) in ("So", "Cf")}
    classifier = inventory.Classifier(graph, programs, audit.inked_glyphs(font), symbols, metapost)
    index = {name: i for i, name in enumerate(font.getGlyphOrder())}
    classified = [classifier.classify(name) for name in sorted(run.usage)]
    estimate = classifier.drawing_estimate(run.usage)

    glyphs = [
        {
            "glyphKey": inventory.glyph_key(source_id, item.name),
            "sourceGlyphName": item.name,
            "sourceGlyphIndex": index[item.name],
            "classification": item.category,
            "classificationRule": item.rule,
            "componentKeys": [inventory.glyph_key(source_id, part) for part in item.components],
            "usage": _usage_json(run.usage[item.name]),
        }
        for item in classified
    ]
    report = {
        "sourceId": source_id,
        "fontSha256": audit.sha256(data),
        "corpusSourceId": corpus.SOURCE_ID,
        "harfbuzz": hb.version_string(),
        "uharfbuzz": hb.__version__,
        "config": CONFIG | {"features": shaper.features, "variations": shaper.variations},
        "glyphRunSha256": run.digest,
        "lines": run.lines,
        "glyphOccurrences": run.glyphs,
        "reachedGlyphs": len(run.usage),
        "corpusCharacters": len(characters),
        "unmappedCharacters": unmapped,
        "missingGlyphs": run.missing,
        "naturalLineWidths": {
            kind: {"minimum": min(w), "median": statistics.median(w), "maximum": max(w)}
            for kind, w in sorted(run.widths.items())
        },
        "staticReachability": {
            "count": len(static),
            "reachedButNotPredicted": sorted(run.usage.keys() - static),
        },
        "metapostSha256": metapost_hashes,
        "classification": inventory.count_by(classified, "category"),
        "classificationRules": inventory.count_by(classified, "rule"),
        "drawingEstimate": estimate,
    }
    if probes:
        axes = [
            {"tag": a.axisTag, "minimum": a.minValue, "maximum": a.maxValue}
            for a in (font["fvar"].axes if "fvar" in font else ())
        ]
        report["probes"] = probe(data, lines, graph, axes, run)
        added = {name for result in report["probes"].values() for name in result["added"]}
        report["drawingEstimateWithProbes"] = classifier.drawing_estimate(run.usage.keys() | added)

    files = {
        "reference-run.json": audit.write_json(out / "reference-run.json", report),
        "reached-glyphs.json": audit.write_json(out / "reached-glyphs.json", glyphs),
    }
    if trace:
        files["trace.jsonl"] = run.digest
    return {
        "command": "shape",
        "glyphRunSha256": run.digest,
        "lines": run.lines,
        "glyphOccurrences": run.glyphs,
        "reachedGlyphs": len(run.usage),
        "missingGlyphs": len(run.missing),
        "unmappedCharacters": unmapped,
        "classification": report["classification"],
        "minimumDrawings": estimate["minimumDrawings"],
        "maximumDrawings": estimate["maximumDrawings"],
        "files": files,
    }


def _run(args: argparse.Namespace) -> int:
    try:
        data = sources.source_path(audit.SOURCE_ID, audit.FONT_FILE).read_bytes()
        project = json.loads(
            sources.source_path(audit.SOURCE_ID, audit.PROJECT_FILE).read_text(encoding="utf-8")
        )
        result = reference_run(
            data,
            corpus.load_lines(),
            project["glyphGroups"],
            audit.SOURCE_ID,
            args.out,
            metapost_dir=args.metapost,
            probes=args.probes,
            trace=args.trace,
        )
    except (sources.SourceError, OSError, ValueError, KeyError) as error:
        print(f"shape: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result))
    if result["missingGlyphs"] or result["unmappedCharacters"]:
        print("shape: the font does not cover the corpus", file=sys.stderr)
        return 1
    return 0


def register(subparsers: Any) -> None:
    parser = subparsers.add_parser("shape", help="shape the whole corpus and list reached glyphs")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "--metapost", type=Path, help="directory with upstream glyphs*.mp, to classify drawings"
    )
    parser.add_argument(
        "--probes", action="store_true", help="also try each optional feature and axis extreme"
    )
    parser.add_argument("--trace", action="store_true", help="also write every glyph position")
    parser.set_defaults(run=_run)

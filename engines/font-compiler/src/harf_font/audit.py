"""Static inventory of a font. Reads the font; never changes it."""

import argparse
import hashlib
import json
import sys
from collections import Counter
from io import BytesIO
from pathlib import Path
from typing import Any

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont

from harf_font import inventory, sources

SOURCE_ID = "digitalkhatt-madina"
FONT_FILE = "madina.otf"
PROJECT_FILE = "font-project.json"

GDEF_CLASSES = {1: "base", 2: "ligature", 3: "mark", 4: "component"}
MAX_PROJECT_GLYPH_NAME = 63
"""Longest glyph name the project format accepts (ADR 0004)."""


class AuditError(ValueError):
    """The font cannot be inventoried without guessing."""


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write_json(path: Path, value: Any, compact: bool = False) -> str:
    """Write deterministic JSON and return its SHA-256."""
    path.parent.mkdir(parents=True, exist_ok=True)
    layout = {"separators": (",", ":")} if compact else {"indent": 1}
    data = (json.dumps(value, ensure_ascii=False, sort_keys=True, **layout) + "\n").encode()
    path.write_bytes(data)
    return sha256(data)


def load_font(data: bytes) -> TTFont:
    return TTFont(BytesIO(data), lazy=False)


def check_glyph_names(font: TTFont) -> dict:
    """Glyph keys rest on names stored in the font, so report any that cannot be trusted."""
    order = font.getGlyphOrder()
    if "CFF " in font:
        stored, renamed = "CFF", {}
    elif "post" in font and font["post"].formatType in (1.0, 2.0):
        # fontTools renames duplicate and empty names while reading, and keeps the original here.
        stored, renamed = f"post {font['post'].formatType}", getattr(font["post"], "mapping", {})
    else:
        raise AuditError("the font stores no glyph names, so it has no stable glyph keys")
    return {
        "storedIn": stored,
        "count": len(order),
        "duplicateOrEmpty": {name: renamed[name] for name in sorted(renamed)},
        "tooLongForProjectFormat": [n for n in order if len(n) > MAX_PROJECT_GLYPH_NAME],
    }


def gdef_classes(font: TTFont) -> dict[str, str]:
    if "GDEF" not in font or font["GDEF"].table.GlyphClassDef is None:
        return {}
    classes = font["GDEF"].table.GlyphClassDef.classDefs
    return {name: GDEF_CLASSES.get(value, str(value)) for name, value in classes.items()}


def _outline(glyph_set, name: str) -> list:
    pen = DecomposingRecordingPen(glyph_set)
    glyph_set[name].draw(pen)
    return pen.value


def inked_glyphs(font: TTFont) -> set[str]:
    glyph_set = font.getGlyphSet()
    return {name for name in font.getGlyphOrder() if _outline(glyph_set, name)}


def _axis_effect(before: list, after: list, factor: float) -> str:
    """How an outline moved: not at all, by pure horizontal scaling, or otherwise."""
    if before == after:
        return "unchanged"
    if [op for op, _ in before] != [op for op, _ in after]:
        return "other"
    pairs = zip(
        (p for _, points in before for p in points),
        (p for _, points in after for p in points),
        strict=True,
    )
    scaled = all(abs(x * factor - u) < 0.5 and abs(y - v) < 0.5 for (x, y), (u, v) in pairs)
    return "horizontal-scale" if scaled else "other"


def glyph_records(font: TTFont, source_id: str) -> tuple[list[dict], dict]:
    unicodes: dict[str, list[str]] = {}
    for codepoint, name in sorted(font.getBestCmap().items()):
        unicodes.setdefault(name, []).append(f"U+{codepoint:04X}")
    classes = gdef_classes(font)
    default = font.getGlyphSet()
    extremes = {}
    for axis in font["fvar"].axes if "fvar" in font else ():
        for value in sorted({axis.minValue, axis.maxValue} - {axis.defaultValue}):
            factor = value / axis.defaultValue if axis.defaultValue else 0.0
            label = f"{axis.axisTag}={value:g}"
            extremes[label] = (font.getGlyphSet(location={axis.axisTag: value}), factor)
    effects: dict[str, Counter] = {label: Counter() for label in extremes}

    records = []
    for index, name in enumerate(font.getGlyphOrder()):
        outline = _outline(default, name)
        bounds = BoundsPen(default)
        default[name].draw(bounds)
        record = {
            "glyphKey": inventory.glyph_key(source_id, name),
            "sourceGlyphName": name,
            "sourceGlyphIndex": index,
            "unicodes": unicodes.get(name, []),
            "gdefClass": classes.get(name),
            "advance": font["hmtx"][name][0],
            "bounds": [round(v, 2) for v in bounds.bounds] if bounds.bounds else None,
            "contours": sum(op == "moveTo" for op, _ in outline),
            "outlineSha256": sha256(repr(outline).encode()) if outline else None,
        }
        if outline and extremes:
            record["axisEffect"] = {}
            for label, (glyph_set, factor) in extremes.items():
                effect = _axis_effect(outline, _outline(glyph_set, name), factor)
                record["axisEffect"][label] = effect
                effects[label][effect] += 1
        records.append(record)
    return records, {label: dict(sorted(count.items())) for label, count in effects.items()}


def _anchor(anchor) -> list | None:
    """[x, y], with a trailing "var" when the anchor also moves with an axis or size."""
    if anchor is None:
        return None
    point = [anchor.XCoordinate, anchor.YCoordinate]
    moves = getattr(anchor, "XDeviceTable", None) or getattr(anchor, "YDeviceTable", None)
    return [*point, "var"] if moves else point


def _mark_record(records, glyphs) -> dict:
    return {
        name: {"class": record.Class, "anchor": _anchor(record.MarkAnchor)}
        for name, record in zip(glyphs, records, strict=True)
    }


def _anchor_subtable(kind: int, subtable) -> dict | None:
    if kind == 3:
        return {
            "cursive": {
                name: {"entry": _anchor(record.EntryAnchor), "exit": _anchor(record.ExitAnchor)}
                for name, record in zip(
                    subtable.Coverage.glyphs, subtable.EntryExitRecord, strict=True
                )
            }
        }
    if kind == 4:
        return {
            "classCount": subtable.ClassCount,
            "marks": _mark_record(subtable.MarkArray.MarkRecord, subtable.MarkCoverage.glyphs),
            "bases": {
                name: [_anchor(a) for a in record.BaseAnchor]
                for name, record in zip(
                    subtable.BaseCoverage.glyphs, subtable.BaseArray.BaseRecord, strict=True
                )
            },
        }
    if kind == 5:
        return {
            "classCount": subtable.ClassCount,
            "marks": _mark_record(subtable.MarkArray.MarkRecord, subtable.MarkCoverage.glyphs),
            "ligatures": {
                name: [[_anchor(a) for a in part.LigatureAnchor] for part in attach.ComponentRecord]
                for name, attach in zip(
                    subtable.LigatureCoverage.glyphs,
                    subtable.LigatureArray.LigatureAttach,
                    strict=True,
                )
            },
        }
    if kind == 6:
        return {
            "classCount": subtable.ClassCount,
            "marks": _mark_record(subtable.Mark1Array.MarkRecord, subtable.Mark1Coverage.glyphs),
            "bases": {
                name: [_anchor(a) for a in record.Mark2Anchor]
                for name, record in zip(
                    subtable.Mark2Coverage.glyphs, subtable.Mark2Array.Mark2Record, strict=True
                )
            },
        }
    return None


def _count_anchors(node, totals: Counter) -> None:
    if isinstance(node, dict):
        for value in node.values():
            _count_anchors(value, totals)
    elif isinstance(node, list):
        if node and isinstance(node[0], (int, float)):
            totals["anchors"] += 1
            totals["variableAnchors"] += node[-1] == "var"
        else:
            for value in node:
                _count_anchors(value, totals)


LOOKUP_TYPES = {
    "GSUB": dict(
        enumerate(
            [
                "single",
                "multiple",
                "alternate",
                "ligature",
                "context",
                "chain-context",
                "extension",
                "reverse",
            ],
            1,
        )
    ),
    "GPOS": dict(
        enumerate(
            [
                "single",
                "pair",
                "cursive",
                "mark-to-base",
                "mark-to-ligature",
                "mark-to-mark",
                "context",
                "chain-context",
                "extension",
            ],
            1,
        )
    ),
}


def layout_table(font: TTFont, tag: str) -> dict | None:
    if tag not in font or font[tag].table.LookupList is None:
        return None
    table = font[tag].table
    scripts = {}
    for record in table.ScriptList.ScriptRecord:
        systems = {r.LangSysTag: r.LangSys for r in record.Script.LangSysRecord}
        if record.Script.DefaultLangSys:
            systems["dflt"] = record.Script.DefaultLangSys
        scripts[record.ScriptTag] = {
            language: sorted(
                {table.FeatureList.FeatureRecord[i].FeatureTag for i in system.FeatureIndex}
            )
            for language, system in systems.items()
        }
    lookups = []
    for index, lookup in enumerate(table.LookupList.Lookup):
        parts = list(inventory.subtables(lookup))
        calls = set().union(*(inventory.called_lookups(part) for _, part in parts))
        lookups.append(
            {
                "index": index,
                "types": sorted({LOOKUP_TYPES[tag][kind] for kind, _ in parts}),
                "flag": lookup.LookupFlag,
                "markFilteringSet": getattr(lookup, "MarkFilteringSet", None),
                "subtables": len(parts),
                "calls": sorted(calls),
            }
        )
    return {
        "scripts": scripts,
        "features": {t: sorted(i) for t, i in sorted(inventory.feature_lookups(table).items())},
        "featureVariations": bool(getattr(table, "FeatureVariations", None)),
        "lookupTypes": dict(sorted(Counter(t for item in lookups for t in item["types"]).items())),
        "lookups": lookups,
    }


def anchor_tables(font: TTFont) -> tuple[list[dict], dict]:
    result: list[dict] = []
    if "GPOS" in font and font["GPOS"].table.LookupList is not None:
        for index, lookup in enumerate(font["GPOS"].table.LookupList.Lookup):
            for number, (kind, subtable) in enumerate(inventory.subtables(lookup)):
                data = _anchor_subtable(kind, subtable)
                if data is not None:
                    data |= {
                        "lookup": index,
                        "subtable": number,
                        "type": LOOKUP_TYPES["GPOS"][kind],
                    }
                    result.append(data)
    totals = Counter(anchors=0, variableAnchors=0)
    _count_anchors(result, totals)
    return result, dict(totals)


def font_record(font: TTFont, data: bytes, source_id: str) -> dict:
    names = {}
    for record in font["name"].names:
        names.setdefault(str(record.nameID), {})[
            f"{record.platformID}/{record.platEncID}/{record.langID:#x}"
        ] = record.toUnicode()
    os2, hhea = font["OS/2"], font["hhea"]
    gdef = font["GDEF"].table if "GDEF" in font else None
    mark_sets = getattr(gdef, "MarkGlyphSetsDef", None)
    attach = getattr(gdef, "MarkAttachClassDef", None)
    return {
        "sourceId": source_id,
        "sha256": sha256(data),
        "size": len(data),
        "tables": {tag: len(font.reader[tag]) for tag in font.reader.tables},
        "unitsPerEm": font["head"].unitsPerEm,
        "axes": [
            {
                "tag": a.axisTag,
                "minimum": a.minValue,
                "default": a.defaultValue,
                "maximum": a.maxValue,
            }
            for a in (font["fvar"].axes if "fvar" in font else ())
        ],
        "glyphNames": check_glyph_names(font),
        "cmap": {f"U+{cp:04X}": name for cp, name in sorted(font.getBestCmap().items())},
        "gdef": {
            "classes": dict(sorted(Counter(gdef_classes(font).values()).items())),
            "markGlyphSets": [
                sorted(c.glyphs) if c else [] for c in (mark_sets.Coverage if mark_sets else ())
            ],
            "markAttachClasses": dict(sorted(attach.classDefs.items())) if attach else {},
        },
        "metrics": {
            "hhea": [hhea.ascent, hhea.descent, hhea.lineGap],
            "typo": [os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap],
            "win": [os2.usWinAscent, os2.usWinDescent],
            "fsType": os2.fsType,
        },
        "names": names,
    }


def audit(data: bytes, source_id: str, out: Path) -> dict:
    """Write font.json, glyphs.json, layout.json, substitutions.json and anchors.json."""
    font = load_font(data)
    record = font_record(font, data, source_id)
    glyphs, axis_effects = glyph_records(font, source_id)
    layout = {tag: layout_table(font, tag) for tag in ("GSUB", "GPOS")}
    anchors, anchor_totals = anchor_tables(font)
    graph = inventory.build_graph(font)
    outlines = Counter(g["outlineSha256"] for g in glyphs if g["outlineSha256"])
    record |= {"axisEffects": axis_effects, "anchorTotals": anchor_totals}
    files = {
        "font.json": write_json(out / "font.json", record),
        "glyphs.json": write_json(out / "glyphs.json", glyphs),
        "layout.json": write_json(out / "layout.json", layout),
        "substitutions.json": write_json(
            out / "substitutions.json",
            [[r.lookup, r.kind, r.inputs, r.outputs] for r in graph.rules],
            compact=True,
        ),
        "anchors.json": write_json(out / "anchors.json", anchors, compact=True),
    }
    return {
        "command": "audit",
        "sourceId": source_id,
        "fontSha256": record["sha256"],
        "unitsPerEm": record["unitsPerEm"],
        "axes": record["axes"],
        "glyphs": len(glyphs),
        "glyphsWithInk": sum(outlines.values()),
        "distinctOutlines": len(outlines),
        "duplicateOrEmptyNames": len(record["glyphNames"]["duplicateOrEmpty"]),
        "cmapEntries": len(record["cmap"]),
        "gdefClasses": record["gdef"]["classes"],
        "lookups": {t: len(v["lookups"]) if v else 0 for t, v in layout.items()},
        "lookupTypes": {t: v["lookupTypes"] if v else {} for t, v in layout.items()},
        "substitutionRules": len(graph.rules),
        "axisEffects": axis_effects,
        "anchorTotals": anchor_totals,
        "files": files,
    }


def _run(args: argparse.Namespace) -> int:
    try:
        data = sources.source_path(SOURCE_ID, FONT_FILE).read_bytes()
        result = audit(data, SOURCE_ID, args.out)
    except (sources.SourceError, OSError, ValueError) as error:
        print(f"audit: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result))
    if result["duplicateOrEmptyNames"]:
        print("audit: duplicate or empty glyph names; keys are not stable", file=sys.stderr)
        return 1
    return 0


def register(subparsers: Any) -> None:
    parser = subparsers.add_parser("audit", help="write a static inventory of the pinned font")
    parser.add_argument("--out", type=Path, required=True)
    parser.set_defaults(run=_run)

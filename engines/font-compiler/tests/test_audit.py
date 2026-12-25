import json
from io import BytesIO

import pytest
from fontTools.ttLib.sfnt import SFNTWriter
from test_inventory_font import font_bytes, load

from harf_font import audit, sources
from harf_font.audit import AuditError, check_glyph_names, load_font


def test_audit_inventories_the_font(tmp_path):
    summary = audit.audit(font_bytes(), "synthetic", tmp_path)
    assert summary["glyphs"] == 9
    assert summary["glyphsWithInk"] == 8
    assert summary["unitsPerEm"] == 1000
    assert summary["axes"] == [{"tag": "SCLX", "minimum": 50, "default": 100, "maximum": 200}]
    assert summary["cmapEntries"] == 4
    assert summary["gdefClasses"] == {"base": 6, "mark": 1}

    font = json.loads((tmp_path / "font.json").read_text(encoding="utf-8"))
    assert font["cmap"]["U+0628"] == "beh"
    assert {"GSUB", "GPOS", "GDEF", "fvar"} <= font["tables"].keys()
    assert "Synthetic Test" in font["names"]["1"].values()

    layout = json.loads((tmp_path / "layout.json").read_text(encoding="utf-8"))
    assert "init" in layout["GSUB"]["scripts"]["arab"]["dflt"]
    assert layout["GSUB"]["lookupTypes"]["chain-context"] == 1
    assert len([item for item in layout["GSUB"]["lookups"] if item["calls"]]) == 1

    anchors = json.loads((tmp_path / "anchors.json").read_text(encoding="utf-8"))
    by_type = {table["type"]: table for table in anchors}
    assert by_type["mark-to-base"]["marks"]["fatha"] == {"class": 0, "anchor": [50, 0]}
    assert by_type["mark-to-base"]["bases"]["beh"] == [[150, 400]]
    assert by_type["cursive"]["cursive"]["beh.init"] == {"entry": None, "exit": [0, 88]}
    assert summary["anchorTotals"] == {"anchors": 5, "variableAnchors": 0}


def test_glyph_records_use_scoped_keys_and_keep_the_index_as_a_diagnostic():
    records, _ = audit.glyph_records(load(), "synthetic")
    beh = records[2]
    assert beh["glyphKey"] == "synthetic:beh"
    assert beh["sourceGlyphIndex"] == 2
    assert beh["unicodes"] == ["U+0628"]
    assert beh["bounds"] == [0, 0, 800, 300]
    space = records[1]
    assert (space["bounds"], space["outlineSha256"], space["contours"]) == (None, None, 0)


def test_axis_effects_tell_scaling_from_other_changes():
    records, effects = audit.glyph_records(load(), "synthetic")
    by_name = {r["sourceGlyphName"]: r.get("axisEffect") for r in records}
    assert by_name["beh"] == {"SCLX=50": "unchanged", "SCLX=200": "horizontal-scale"}
    assert by_name["alef"]["SCLX=200"] == "other"
    assert effects["SCLX=200"] == {"horizontal-scale": 1, "other": 1, "unchanged": 6}


def with_raw_table(tag: str, table: bytes) -> bytes:
    """The test font with one table replaced byte for byte, as fontTools would not write it."""
    font = load()
    tables = {str(name): font.reader[name] for name in font.reader.tables} | {tag: table}
    stream = BytesIO()
    writer = SFNTWriter(stream, len(tables), font.sfntVersion)
    for name in sorted(tables):
        writer[name] = tables[name]
    writer.close()
    return stream.getvalue()


def test_duplicate_glyph_names_are_reported(tmp_path):
    font = load()
    font.setGlyphOrder([n.replace("beh.fina", "alef.fina") for n in font.getGlyphOrder()])
    data = with_raw_table("post", font["post"].compile(font))
    names = check_glyph_names(load_font(data))
    assert list(names["duplicateOrEmpty"].values()) == ["alef.fina"]
    assert audit.audit(data, "synthetic", tmp_path)["duplicateOrEmptyNames"] == 1


def test_a_font_without_glyph_names_is_rejected():
    font = load()
    font["post"].formatType = 3.0
    stream = BytesIO()
    font.save(stream)
    with pytest.raises(AuditError, match="no glyph names"):
        check_glyph_names(load_font(stream.getvalue()))


def test_audit_is_reproducible(tmp_path):
    first = audit.audit(font_bytes(), "synthetic", tmp_path / "a")
    assert first == audit.audit(font_bytes(), "synthetic", tmp_path / "b")


def test_pinned_font():
    try:
        data = sources.source_path(audit.SOURCE_ID, audit.FONT_FILE).read_bytes()
    except sources.SourceError as error:
        pytest.skip(str(error))
    font = load_font(data)
    assert len(font.getGlyphOrder()) == 5966
    assert check_glyph_names(font)["duplicateOrEmpty"] == {}

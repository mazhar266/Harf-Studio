import json

import pytest
from test_inventory_font import font_bytes

from harf_font import audit, corpus, shape, sources
from harf_font.corpus import Line
from harf_font.shape import Shaper, cluster_sources, reference_run, run_corpus

BEH, ALEF, FATHA, MISSING = "\u0628", "\u0627", "\u064e", "\u062f"

# Generic letter strings, not words.
LINES = [
    Line(1, 1, "surah_header", BEH + BEH),
    Line(1, 2, "ayah", BEH + FATHA + ALEF + " " + BEH),
]
PROGRAMS = {"beh", "beh.init", "beh.fina", "alef", "alef.fina", "fatha"}


def names(text, **options):
    return [glyph.name for glyph in Shaper(font_bytes(), **options).shape(text)]


def test_shaping_uses_joining_and_context():
    assert names(BEH + BEH) == ["beh.fina", "beh.init"]
    assert names(BEH + ALEF) == ["alef.fina", "beh.init.2_0_9"]


def test_features_and_variations_are_applied():
    assert names(ALEF) == ["alef"]
    assert names(ALEF, features={"ss01": True}) == ["alef.fina"]
    assert Shaper(font_bytes(), variations={"SCLX": 200}).shape(BEH)[0].x_advance == 1600


def test_marks_keep_their_own_cluster():
    text = BEH + FATHA
    assert cluster_sources(text, Shaper(font_bytes()).shape(text)) == {0: BEH, 1: FATHA}


def test_run_records_usage_context_and_widths():
    run = run_corpus(Shaper(font_bytes()), LINES, {"fatha"})
    assert (run.lines, run.glyphs) == (2, 7)
    fatha = run.usage["fatha"]
    assert fatha.count == 1
    assert fatha.clusters == {"U+064E": 1}
    assert fatha.examples == [{"page": 1, "line": 2, "cluster": 1}]
    # A mark is skipped when naming the neighbours of a letter.
    assert run.usage["alef.fina"].neighbours == {"beh.init.2_0_9 | space": 1}
    assert run.usage["beh"].neighbours == {"space | line-end": 1}
    assert run.widths["surah_header"] == [1000]


def test_missing_glyphs_are_reported_with_their_place(tmp_path):
    lines = [*LINES, Line(7, 3, "ayah", BEH + " " + MISSING)]
    summary = reference_run(font_bytes(), lines, PROGRAMS, "synthetic", tmp_path)
    assert summary["missingGlyphs"] == 1
    assert summary["unmappedCharacters"] == ["U+062F"]
    report = json.loads((tmp_path / "reference-run.json").read_text(encoding="utf-8"))
    assert report["missingGlyphs"] == [{"page": 7, "line": 3, "cluster": 2, "source": "U+062F"}]


def test_text_reaches_harfbuzz_unchanged(monkeypatch):
    seen = []

    class Recorder(shape.hb.Buffer):
        def add_codepoints(self, values, *rest):
            seen.append(list(values))
            return super().add_codepoints(values, *rest)

    monkeypatch.setattr(shape.hb, "Buffer", Recorder)
    # The first two would compose to U+0622 under NFC.
    Shaper(font_bytes()).shape(ALEF + "\u0653\u034f")
    assert seen == [[0x627, 0x653, 0x34F]]


def test_reference_run_is_reproducible(tmp_path):
    first, second = (
        reference_run(
            font_bytes(), LINES, PROGRAMS, "synthetic", tmp_path / name, probes=True, trace=True
        )
        for name in "ab"
    )
    assert first == second
    assert first["files"].keys() == {"reference-run.json", "reached-glyphs.json", "trace.jsonl"}
    for name, digest in first["files"].items():
        for run in "ab":
            assert audit.sha256((tmp_path / run / name).read_bytes()) == digest


def test_digest_changes_with_the_result():
    plain = run_corpus(Shaper(font_bytes()), LINES, ()).digest
    assert run_corpus(Shaper(font_bytes()), LINES[:1], ()).digest != plain
    wide = Shaper(font_bytes(), variations={"SCLX": 200})
    assert run_corpus(wide, LINES, ()).digest != plain


def test_probes_list_only_what_optional_features_add(tmp_path):
    lines = [Line(1, 1, "ayah", ALEF)]
    reference_run(font_bytes(), lines, PROGRAMS, "synthetic", tmp_path, probes=True)
    probes = json.loads((tmp_path / "reference-run.json").read_text(encoding="utf-8"))["probes"]
    assert probes.keys() == {"ss01", "SCLX=50", "SCLX=200"}
    assert probes["ss01"]["added"] == ["alef.fina"]
    assert probes["SCLX=200"]["added"] == []


def test_classification_is_written_with_scoped_keys(tmp_path):
    reference_run(font_bytes(), LINES, PROGRAMS, "synthetic", tmp_path)
    records = json.loads((tmp_path / "reached-glyphs.json").read_text(encoding="utf-8"))
    by_key = {record["glyphKey"]: record for record in records}
    wide = by_key["synthetic:beh.init.2_0_9"]
    assert wide["classification"] == "generated"
    assert wide["componentKeys"] == ["synthetic:beh.init"]
    assert by_key["synthetic:space"]["classification"] == "reference-only"
    assert by_key["synthetic:beh"]["classification"] == "needs-review"


def test_first_pinned_page_has_no_missing_glyphs():
    try:
        data = sources.source_path(audit.SOURCE_ID, audit.FONT_FILE).read_bytes()
        lines = corpus.load_lines()
    except sources.SourceError as error:
        pytest.skip(str(error))
    run = run_corpus(Shaper(data), [line for line in lines if line.page == 1], ())
    assert run.lines == 8
    assert run.missing == []

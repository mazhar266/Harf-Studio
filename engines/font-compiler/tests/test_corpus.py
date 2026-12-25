"""Fixtures are synthetic Arabic words, not Qur'anic text."""

import argparse
import json
import re
from pathlib import Path

import pytest

from harf_font import corpus, sources

REPO = Path(__file__).resolve().parents[3]
H = corpus.HEADER_PREFIX
M = corpus.AYAH_MARK
OPENING = "قلم كتاب"  # stands in for the opening line that later surahs repeat

PAGES = [
    [H + "الباب", f"{OPENING} {M}١", f"شَمْس قمر {M}٢"],
    [H + "البيت", OPENING, "ا\u034f\u0654\u034f\u064eب نهر", f"\u06deجبل {M}١ بحر {M}٢"],
]


def ts(pages) -> bytes:
    body = "".join("  [\n" + "".join(f"    '{t}',\n" for t in p) + "  ],\n" for p in pages)
    return f"let quranText = [\n{body}]\nexport {{ quranText }};".encode()


def test_parse_preserves_every_codepoint():
    # CGJ sequences, a non-canonical mark order, and edge spaces all survive.
    odd = [[" ب\u0651\u064e ا\u034f\u0654\u034f\u064e ", "ا\u0655\u034f\u0650"]]
    assert corpus.parse_pages(ts(odd)) == odd


@pytest.mark.parametrize(
    "data",
    [
        b"",
        ts([]),
        ts([[]]),
        ts([[""]]),
        ts([["abc"]]),
        ts([["قلم\\n"]]),
        ts([["قلم' + 'قلم"]]),
        ts([["قلم\u200f"]]),
        ts([["قلم"]]).replace(b"\n", b"\r\n"),
        ts([["قلم"]]).replace(b"  ],\n", b""),
        ts([["قلم"]]).replace(b"  [\n", b""),
        ts([["قلم"]]).replace(b"',", b"', // note"),
        ts([["قلم"]]) + b"\nmore();",
        ts([["قلم"]]).replace("ق".encode(), b"\xff"),
    ],
)
def test_parse_rejects_anything_unexpected(data):
    with pytest.raises(corpus.CorpusError):
        corpus.parse_pages(data)


def test_classify():
    lines = corpus.classify(PAGES)
    assert [(ln.page, ln.line, ln.kind) for ln in lines] == [
        (1, 1, "surah_header"),
        (1, 2, "ayah"),
        (1, 3, "ayah"),
        (2, 1, "surah_header"),
        (2, 2, "basmala"),
        (2, 3, "ayah"),
        (2, 4, "ayah"),
    ]


def test_opening_text_away_from_a_header_is_ayah_text():
    pages = [[*PAGES[0], OPENING]]
    assert corpus.classify(pages)[-1].kind == "ayah"


def test_word_ids_continue_across_lines():
    words, surahs, problems = corpus.index_words(corpus.classify(PAGES))
    assert problems == []
    assert [(w.id, w.page, w.line) for w in words] == [
        ("1:1:1", 1, 2),
        ("1:1:2", 1, 2),
        ("1:2:1", 1, 3),
        ("1:2:2", 1, 3),
        ("2:1:1", 2, 3),
        ("2:1:2", 2, 3),
        ("2:1:3", 2, 4),
        ("2:2:1", 2, 4),
    ]
    assert [(s.ayahs, s.words, s.basmala_line) for s in surahs] == [(2, 4, False), (2, 4, True)]


@pytest.mark.parametrize(
    ("line", "problem"),
    [
        (f"قمر {M}٣", "expected 2"),
        (f"قمر {M}١", "expected 2"),
        (f"قمر{M}٢", "malformed"),
        (f"قمر {M}", "malformed"),
        (f"قمر {M}٠٢", "malformed"),
        (f"{M}٢", "no words"),
        (f"قمر  شمس {M}٢", "spacing"),
        (f"قمر \u06d6 {M}٢", "without a letter"),
        ("قمر", "unfinished ayah"),
    ],
)
def test_structural_problems_are_reported(line, problem):
    pages = [[H + "الباب", f"{OPENING} {M}١", line], PAGES[1]]
    _, _, problems = corpus.index_words(corpus.classify(pages))
    assert any(problem in p for p in problems)


def test_manifest_hashes_and_expected_totals():
    manifest, _ = corpus.build_manifest(corpus.classify(PAGES))
    assert "2 surahs, expected 114" in manifest["problems"]
    assert "4 ayahs, expected 6236" in manifest["problems"]

    changed = [PAGES[0], [*PAGES[1][:2], PAGES[1][2] + "\u034f", PAGES[1][3]]]
    other, _ = corpus.build_manifest(corpus.classify(changed))
    assert other["hashes"]["corpus"] != manifest["hashes"]["corpus"]
    differences = corpus.compare_manifests(manifest, other)
    assert "pages[1] differs" in differences
    assert "pages[0] differs" not in differences


def test_unknown_sign_is_reported():
    pages = [[H + "الباب", f"{OPENING} {M}١", f"قمر\u0656 {M}٢"]]
    manifest, _ = corpus.build_manifest(corpus.classify(pages))
    assert "U+0656 is not in the sign inventory" in manifest["problems"]


def run(argv) -> int:
    parser = argparse.ArgumentParser()
    corpus.register(parser.add_subparsers())
    args = parser.parse_args(argv)
    return args.run(args)


def test_cli(monkeypatch, tmp_path, capsys):
    source = tmp_path / "text.ts"
    source.write_bytes(ts(PAGES))
    monkeypatch.setattr(sources, "source_path", lambda *_: source)
    out = tmp_path / "out"

    assert run(["corpus", "audit", "--out", str(out)]) == 1  # not 114 surahs
    assert json.loads(capsys.readouterr().out)["counts"]["words"] == 8
    rows = (out / "corpus-words.jsonl").read_text(encoding="utf-8").splitlines()
    assert json.loads(rows[4])["text"] == "ا\u034f\u0654\u034f\u064eب"

    manifest = out / "corpus-manifest.json"
    run(["corpus", "check", "--manifest", str(manifest)])
    assert json.loads(capsys.readouterr().out)["differences"] == []
    manifest.write_text(manifest.read_text().replace('"words": 8', '"words": 9'))
    assert run(["corpus", "check", "--manifest", str(manifest)]) == 1
    assert json.loads(capsys.readouterr().out)["differences"] == ["counts differs"]


def check_schema(value, schema, root, path="$"):
    """The subset of JSON Schema that the manifest schema uses."""
    if "$ref" in schema:
        check_schema(value, root["$defs"][schema["$ref"].rpartition("/")[2]], root, path)
    if "const" in schema:
        assert value == schema["const"], path
    types = {"object": dict, "array": list, "string": str, "integer": int, "boolean": bool}
    types["null"] = type(None)
    if "type" in schema:
        names = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        assert type(value) in [types[name] for name in names], path
    if isinstance(value, str) and "pattern" in schema:
        assert re.search(schema["pattern"], value), path
    if type(value) is int and "minimum" in schema:
        assert value >= schema["minimum"], path
    if isinstance(value, dict):
        assert set(schema["required"]) <= value.keys() <= schema["properties"].keys(), path
        for key, item in value.items():
            check_schema(item, schema["properties"][key], root, f"{path}.{key}")
    if isinstance(value, list):
        for i, item in enumerate(value):
            check_schema(item, schema["items"], root, f"{path}[{i}]")


def committed_manifest() -> dict:
    path = REPO / "sources" / "digitalkhatt-text.corpus-manifest.json"
    return json.loads(path.read_text(encoding="utf-8"))


def test_committed_manifest_matches_schema_and_holds_no_text():
    manifest = committed_manifest()
    path = REPO / "schemas" / "corpus-manifest.schema.json"
    schema = json.loads(path.read_text(encoding="utf-8"))
    check_schema(manifest, schema, schema)
    assert json.dumps(manifest, ensure_ascii=False).isascii()
    assert manifest["problems"] == []


def test_committed_manifest_matches_the_pinned_source():
    if not (REPO / ".sources" / corpus.SOURCE_ID / corpus.SOURCE_FILE).is_file():
        pytest.skip("pinned source not fetched")
    manifest, _ = corpus.build_manifest(corpus.load_lines())
    assert corpus.compare_manifests(committed_manifest(), manifest) == []

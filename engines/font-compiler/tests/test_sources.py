import argparse
import copy
import hashlib
import json

import pytest

from harf_font import sources

CONTENT = b"synthetic font bytes"
MANIFEST = {
    "schemaVersion": 1,
    "sourceId": "example-source",
    "title": "Synthetic source",
    "repository": "https://github.com/example/fonts",
    "commit": "a" * 40,
    "license": {"expression": "OFL-1.1", "file": "font.otf", "rightsReview": "docs/legal/x.md"},
    "files": [
        {
            "name": "font.otf",
            "upstreamPath": "build/font.otf",
            "sha256": hashlib.sha256(CONTENT).hexdigest(),
            "size": len(CONTENT),
            "role": "font",
        }
    ],
}


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    def refuse(*args, **kwargs):
        raise AssertionError("tests must not use the network")

    monkeypatch.setattr(sources.urllib.request, "urlopen", refuse)


@pytest.fixture
def root(tmp_path, monkeypatch):
    (tmp_path / "sources").mkdir()
    (tmp_path / "sources/example-source.source.json").write_text(json.dumps(MANIFEST))
    monkeypatch.setattr(sources, "repo_root", lambda: tmp_path)
    return tmp_path


def altered(path, value):
    manifest = copy.deepcopy(MANIFEST)
    target = manifest
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value
    return manifest


def run(*argv):
    parser = argparse.ArgumentParser()
    sources.register(parser.add_subparsers())
    args = parser.parse_args(["sources", *argv])
    return args.run(args)


def fetch(root, data):
    manifest = sources.load_manifest("example-source")
    return sources.fetch_file(manifest, manifest.files[0], root / ".sources", lambda *_: data)


def test_committed_manifests_are_valid_and_pinned():
    assert sources.source_ids() == ["digitalkhatt-madina", "digitalkhatt-text"]
    font = sources.load_manifest("digitalkhatt-madina")
    text = sources.load_manifest("digitalkhatt-text")
    assert font.commit == "c1ce73d2df3ec39cf377c31c9562beecbf062a76"
    assert font.file("madina.otf").sha256 == (
        "93821debb4e8074bc8479dd59d1117b26f538e6e1f49e6168f0b982900a7a8bf"
    )
    assert text.url(text.file("quran_text_madina.ts")) == (
        "https://raw.githubusercontent.com/DigitalKhatt/digitalkhatt.org/"
        "f22f364367ae1905ec72fd2554d2692a698c5271/"
        "ClientApp/src/app/services/quran_text_madina.ts"
    )
    for manifest in (font, text):
        assert (sources.repo_root() / manifest.rights_review).is_file()


def test_json_schema_agrees_with_the_parser():
    path = sources.repo_root() / "schemas/source-manifest.schema.json"
    schema = json.loads(path.read_text())
    properties = schema["properties"]
    assert properties["schemaVersion"]["const"] == sources.SCHEMA_VERSION
    levels = [
        (schema, MANIFEST),
        (properties["license"], MANIFEST["license"]),
        (properties["files"]["items"], MANIFEST["files"][0]),
    ]
    for level, example in levels:
        assert level["additionalProperties"] is False
        assert set(level["required"]) == set(level["properties"]) == set(example)


@pytest.mark.parametrize(
    ("path", "value"),
    [
        (["schemaVersion"], 2),
        (["sourceId"], "../escape"),
        (["repository"], "http://github.com/example/fonts"),
        (["repository"], "https://example.com/example/fonts"),
        (["commit"], "main"),
        (["unknown"], "x"),
        (["files"], []),
        (["files"], MANIFEST["files"] * 2),
        (["license", "file"], "unlisted"),
        (["files", 0, "name"], "../font.otf"),
        (["files", 0, "name"], "/etc/passwd"),
        (["files", 0, "name"], "a/b"),
        (["files", 0, "name"], ".."),
        (["files", 0, "name"], "a\\b"),
        (["files", 0, "upstreamPath"], "../../other/repo/main/x"),
        (["files", 0, "upstreamPath"], "build//font.otf"),
        (["files", 0, "sha256"], "A" * 64),
        (["files", 0, "size"], True),
    ],
)
def test_invalid_manifests_are_rejected(path, value):
    with pytest.raises(sources.SourceError):
        sources.parse_manifest(altered(path, value))


@pytest.mark.parametrize("source_id", ["../example-source", "no-such-source", ""])
def test_load_manifest_rejects_bad_ids(root, source_id):
    with pytest.raises(sources.SourceError):
        sources.load_manifest(source_id)


def test_load_manifest_requires_matching_id(root):
    (root / "sources/renamed.source.json").write_text(json.dumps(MANIFEST))
    with pytest.raises(sources.SourceError, match="sourceId"):
        sources.load_manifest("renamed")


def test_source_path_requires_the_pinned_bytes(root):
    with pytest.raises(sources.SourceError, match="missing"):
        sources.source_path("example-source", "font.otf")
    with pytest.raises(sources.SourceError, match="not listed"):
        sources.source_path("example-source", "other.otf")

    assert fetch(root, CONTENT) == "fetched"
    path = sources.source_path("example-source", "font.otf")
    assert path.read_bytes() == CONTENT

    path.write_bytes(CONTENT + b"x")
    with pytest.raises(sources.SourceError, match="SHA-256"):
        sources.source_path("example-source", "font.otf")


def test_fetch_skips_verified_files_and_repairs_altered_ones(root):
    assert fetch(root, CONTENT) == "fetched"
    assert fetch(root, b"unused") == "present"
    path = root / ".sources/example-source/font.otf"
    path.write_bytes(b"altered")
    assert fetch(root, CONTENT) == "fetched"
    assert path.read_bytes() == CONTENT


@pytest.mark.parametrize("data", [b"", CONTENT[:-1], CONTENT + b"x", CONTENT[::-1]])
def test_unverified_download_never_reaches_the_store(root, data):
    with pytest.raises(sources.SourceError, match="does not match"):
        fetch(root, data)
    assert not (root / ".sources").exists()


def test_failed_move_leaves_no_partial_file(root, monkeypatch):
    def fail(*_):
        raise OSError("disk")

    monkeypatch.setattr(sources.os, "replace", fail)
    with pytest.raises(OSError, match="disk"):
        fetch(root, CONTENT)
    assert list((root / ".sources/example-source").iterdir()) == []


def test_fetch_refuses_symbolic_links(root, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (root / ".sources").mkdir()
    (root / ".sources/example-source").symlink_to(outside)
    with pytest.raises(sources.SourceError, match="symbolic link"):
        fetch(root, CONTENT)
    assert list(outside.iterdir()) == []


def test_cli_reports_json_lines_and_exit_codes(root, tmp_path, monkeypatch, capsys):
    store = str(tmp_path / "store")
    assert run("verify", "--store", store) == 1
    assert json.loads(capsys.readouterr().out)["status"] == "error"

    manifest = sources.load_manifest("example-source")
    sources.fetch_file(manifest, manifest.files[0], tmp_path / "store", lambda *_: CONTENT)
    for command, status in (("verify", "ok"), ("fetch", "present")):
        assert run(command, "example-source", "--store", store) == 0
        assert json.loads(capsys.readouterr().out) == {
            "source": "example-source",
            "file": "font.otf",
            "status": status,
        }

    assert run("verify", "no-such-source") == 1
    captured = capsys.readouterr()
    assert captured.out == "" and "unknown source ID" in captured.err


def test_cli_fetch_reports_network_failure(root, monkeypatch, capsys):
    def unreachable(*args, **kwargs):
        raise OSError("unreachable")

    monkeypatch.setattr(sources.urllib.request, "urlopen", unreachable)
    assert run("fetch") == 1
    assert "unreachable" in json.loads(capsys.readouterr().out)["error"]
    assert not (root / ".sources").exists()

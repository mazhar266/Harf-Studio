"""Pinned third-party inputs: manifests, verified lookup, and acquisition.

`sources/<source-id>.source.json` pins every file by repository, commit, size and SHA-256
(schema: `schemas/source-manifest.schema.json`). The bytes live in the git-ignored
`.sources/<source-id>/` and are never used unless they match the manifest.
"""

import argparse
import hashlib
import json
import os
import re
import sys
import tempfile
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1
TIMEOUT_SECONDS = 60

_SOURCE_ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
_COMMIT = re.compile(r"[0-9a-f]{40}")
_SHA256 = re.compile(r"[0-9a-f]{64}")
_FILENAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._-]*")
_REPOSITORY = re.compile(r"https://github\.com/([A-Za-z0-9_-]+/[A-Za-z0-9_][A-Za-z0-9._-]*)")


class SourceError(Exception):
    """A manifest is invalid, or a pinned file is missing, altered or unobtainable."""


@dataclass(frozen=True)
class SourceFile:
    name: str
    """Flat filename inside `.sources/<source-id>/`."""
    upstream_path: str
    """Path inside the upstream repository."""
    sha256: str
    size: int
    role: str


@dataclass(frozen=True)
class SourceManifest:
    source_id: str
    title: str
    repository: str
    commit: str
    license_expression: str
    """The licence the upstream LICENSE file states. Not a finding that it covers every file."""
    license_file: str
    rights_review: str
    files: tuple[SourceFile, ...]

    def file(self, filename: str) -> SourceFile:
        for entry in self.files:
            if entry.name == filename:
                return entry
        raise SourceError(f"{self.source_id}: {filename!r} is not listed in the manifest")

    def url(self, entry: SourceFile) -> str:
        slug = self.repository.removeprefix("https://github.com/")
        path = urllib.parse.quote(entry.upstream_path)
        return f"https://raw.githubusercontent.com/{slug}/{self.commit}/{path}"


def repo_root() -> Path:
    for parent in Path(__file__).resolve().parents:
        if (parent / "sources").is_dir() and (parent / "pnpm-workspace.yaml").is_file():
            return parent
    raise SourceError("harf-font must run from a Harf Studio checkout; no sources/ directory found")


def _matching(pattern: re.Pattern[str], value: Any, field: str) -> str:
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise SourceError(f"invalid {field}: {value!r}")
    return value


def _text(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value:
        raise SourceError(f"invalid {field}: {value!r}")
    return value


def _keys(value: Any, expected: set[str], field: str) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != expected:
        raise SourceError(f"{field} must be an object with exactly the keys {sorted(expected)}")
    return value


def _parse_file(value: Any) -> SourceFile:
    raw = _keys(value, {"name", "upstreamPath", "sha256", "size", "role"}, "files[]")
    upstream = _text(raw["upstreamPath"], "upstreamPath")
    for segment in upstream.split("/"):
        _matching(_FILENAME, segment, "upstreamPath segment")
    if type(raw["size"]) is not int or raw["size"] < 1:
        raise SourceError(f"invalid size: {raw['size']!r}")
    return SourceFile(
        name=_matching(_FILENAME, raw["name"], "file name"),
        upstream_path=upstream,
        sha256=_matching(_SHA256, raw["sha256"], "sha256"),
        size=raw["size"],
        role=_text(raw["role"], "role"),
    )


def parse_manifest(value: Any) -> SourceManifest:
    """Validate a decoded manifest. Unknown keys and newer schema versions are rejected."""
    if isinstance(value, dict) and value.get("schemaVersion") != SCHEMA_VERSION:
        raise SourceError(f"unsupported schemaVersion: {value.get('schemaVersion')!r}")
    raw = _keys(
        value,
        {"schemaVersion", "sourceId", "title", "repository", "commit", "license", "files"},
        "manifest",
    )
    licence = _keys(raw["license"], {"expression", "file", "rightsReview"}, "license")
    if not isinstance(raw["files"], list) or not raw["files"]:
        raise SourceError("files must be a non-empty array")
    files = tuple(_parse_file(entry) for entry in raw["files"])
    names = [entry.name.lower() for entry in files]
    if len(set(names)) != len(names):
        raise SourceError("file names must be unique, ignoring case")
    manifest = SourceManifest(
        source_id=_matching(_SOURCE_ID, raw["sourceId"], "sourceId"),
        title=_text(raw["title"], "title"),
        repository=_matching(_REPOSITORY, raw["repository"], "repository"),
        commit=_matching(_COMMIT, raw["commit"], "commit"),
        license_expression=_text(licence["expression"], "license.expression"),
        license_file=_text(licence["file"], "license.file"),
        rights_review=_text(licence["rightsReview"], "license.rightsReview"),
        files=files,
    )
    manifest.file(manifest.license_file)
    return manifest


def load_manifest(source_id: str) -> SourceManifest:
    _matching(_SOURCE_ID, source_id, "source ID")
    path = repo_root() / "sources" / f"{source_id}.source.json"
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise SourceError(f"unknown source ID: {source_id}") from None
    except ValueError as error:
        raise SourceError(f"{path}: {error}") from error
    manifest = parse_manifest(value)
    if manifest.source_id != source_id:
        raise SourceError(f"{path}: sourceId is {manifest.source_id!r}")
    return manifest


def source_ids() -> list[str]:
    paths = (repo_root() / "sources").glob("*.source.json")
    return sorted(path.name.removesuffix(".source.json") for path in paths)


def _problem(path: Path, entry: SourceFile) -> str | None:
    if not path.is_file():
        return "missing"
    with path.open("rb") as handle:
        digest = hashlib.file_digest(handle, "sha256").hexdigest()
    return None if digest == entry.sha256 else f"SHA-256 is {digest}, expected {entry.sha256}"


def _verified_path(manifest: SourceManifest, entry: SourceFile, store: Path) -> Path:
    path = store / manifest.source_id / entry.name
    problem = _problem(path, entry)
    if problem:
        raise SourceError(f"{path}: {problem}. Run `harf-font sources fetch`.")
    return path


def source_path(source_id: str, filename: str) -> Path:
    """Path of a pinned file, raising `SourceError` unless its bytes match the manifest."""
    manifest = load_manifest(source_id)
    return _verified_path(manifest, manifest.file(filename), repo_root() / ".sources")


def _download(url: str, limit: int) -> bytes:
    # urllib honours HTTPS_PROXY/NO_PROXY, and the default SSL context the system CA store
    # (or SSL_CERT_FILE).
    with urllib.request.urlopen(url, timeout=TIMEOUT_SECONDS) as response:
        return response.read(limit)


def fetch_file(
    manifest: SourceManifest,
    entry: SourceFile,
    store: Path,
    download: Callable[[str, int], bytes] = _download,
) -> str:
    """Obtain one file, returning `present` or `fetched`. Unverified bytes never reach `store`."""
    directory = store / manifest.source_id
    target = directory / entry.name
    if directory.is_symlink() or target.is_symlink():
        raise SourceError(f"{target}: refusing to write through a symbolic link")
    if _problem(target, entry) is None:
        return "present"
    url = manifest.url(entry)
    try:
        data = download(url, entry.size + 1)
    except OSError as error:
        raise SourceError(f"{url}: {error}") from error
    digest = hashlib.sha256(data).hexdigest()
    if len(data) != entry.size or digest != entry.sha256:
        raise SourceError(f"{url}: content does not match the pinned size and SHA-256")
    directory.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=directory, prefix=".fetch-")
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(data)
        os.chmod(temporary, 0o644)
        os.replace(temporary, target)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise
    return "fetched"


def _run(args: argparse.Namespace) -> int:
    """Print one JSON object per file: source, file, status, and `error` when it failed."""
    failed = False
    try:
        store = args.store or repo_root() / ".sources"
        manifests = [load_manifest(source_id) for source_id in args.source or source_ids()]
    except SourceError as error:
        print(error, file=sys.stderr)
        return 1
    for manifest in manifests:
        for entry in manifest.files:
            record = {"source": manifest.source_id, "file": entry.name}
            try:
                if args.sources_command == "fetch":
                    record["status"] = fetch_file(manifest, entry, store)
                else:
                    _verified_path(manifest, entry, store)
                    record["status"] = "ok"
            except (SourceError, OSError) as error:
                failed = True
                record |= {"status": "error", "error": str(error)}
                print(error, file=sys.stderr)
            print(json.dumps(record), flush=True)
    return int(failed)


def register(subparsers: Any) -> None:
    parser = subparsers.add_parser("sources", help="fetch and verify the pinned inputs")
    commands = parser.add_subparsers(dest="sources_command", required=True)
    for name, summary in (
        ("fetch", "download missing or altered files and verify them"),
        ("verify", "check the local files against the manifests, offline"),
    ):
        command = commands.add_parser(name, help=summary)
        command.add_argument("source", nargs="*", help="source IDs (default: all)")
        command.add_argument("--store", type=Path, help="directory to use instead of .sources")
        command.set_defaults(run=_run)

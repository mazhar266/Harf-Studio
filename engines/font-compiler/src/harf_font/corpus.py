"""Read-only access to the pinned page/line text, and its structural audit.

Text is passed through codepoint for codepoint: nothing here normalizes, trims
or corrects it. The audit establishes structure and hashes; it does not
establish that the text is correct Qur'an.
"""

import hashlib
import json
import re
import sys
import unicodedata
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

from harf_font import sources

SOURCE_ID = "digitalkhatt-text"
SOURCE_FILE = "quran_text_madina.ts"

AYAH_MARK = "\u06dd"
# The label "surah" as this source spells it, followed by a space. A heading
# label, not ayah text.
HEADER_PREFIX = "\u0633\u064f\u0648\u0631\u064e\u0629\u064f "

EXPECTED_SURAHS = 114
EXPECTED_AYAHS = 6236  # Kufan count, used by the Hafs editions
# Surah 1 numbers its basmala as ayah 1; surah 9 has none.
SURAHS_WITHOUT_BASMALA_LINE = [1, 9]
RARE_SIGN_LIMIT = 25  # signs up to this frequency are listed by word ID

# Sign inventory of plan section 10. Listing a sign here only means it is
# counted, including when the count is zero; it does not mean it is required.
SIGN_CATEGORIES = {
    "harakat": "\u064e\u064f\u0650",
    "tanwin": "\u064b\u064c\u064d",
    "open_tanwin": "\u08f0\u08f1\u08f2",
    "shaddah": "\u0651",
    "sukun": "\u0652\u06e1",
    "maddah": "\u0653",
    "hamza": "\u0621\u0623\u0624\u0625\u0626\u0654\u0655",
    "dagger_alif": "\u0670",
    "alif_waslah": "\u0671",
    "small_letters": "\u06dc\u06e2\u06e3\u06e5\u06e6\u06e7\u06e8\u06ed\u08f3",
    "zero_signs": "\u06df\u06e0",
    "waqf": "\u06d6\u06d7\u06d8\u06d9\u06da\u06db",
    "ayah_marker": AYAH_MARK,
    "sajdah": "\u06e9",
    "rub_al_hizb": "\u06de",
    "reading_dots": "\u065c\u06ea\u06eb\u06ec",
}

_MARKER = re.compile(AYAH_MARK + "([\u0661-\u0669][\u0660-\u0669]*)")
_FILE_START = "let quranText = ["
_FILE_END = ["]", "export { quranText };"]
_LINE_START, _LINE_END = "    '", "',"


class CorpusError(ValueError):
    """The input does not have the exact form this module understands."""


@dataclass(frozen=True)
class Line:
    page: int
    line: int
    kind: str  # surah_header | basmala | ayah
    text: str


def _check_text(text: str, where: str) -> None:
    if not text:
        raise CorpusError(f"{where}: empty line string")
    for ch in text:
        if ch in " \u034f" or unicodedata.name(ch, "").startswith(
            ("ARABIC ", "ARABIC-INDIC DIGIT ")
        ):
            continue
        raise CorpusError(f"{where}: unexpected character U+{ord(ch):04X}")


def parse_pages(data: bytes) -> list[list[str]]:
    """Parse the TypeScript array literal without executing it.

    Accepts only the exact line-oriented layout of the pinned file. Quotes,
    escapes, comments and any other syntax are errors, never interpreted.
    """
    try:
        rows = data.decode("utf-8").split("\n")
    except UnicodeDecodeError as exc:
        raise CorpusError(f"not valid UTF-8: {exc}") from exc
    if rows[-1] == "":
        rows.pop()
    if rows[:1] != [_FILE_START] or rows[-2:] != _FILE_END:
        raise CorpusError("unexpected start or end of file")

    pages: list[list[str]] = []
    page: list[str] | None = None
    for number, row in enumerate(rows[1:-2], start=2):
        where = f"source line {number}"
        if page is None:
            if row != "  [":
                raise CorpusError(f"{where}: expected the start of a page")
            page = []
        elif row == "  ],":
            if not page:
                raise CorpusError(f"{where}: empty page")
            pages.append(page)
            page = None
        elif row.startswith(_LINE_START) and row.endswith(_LINE_END):
            text = row[len(_LINE_START) : -len(_LINE_END)]
            _check_text(text, where)
            page.append(text)
        else:
            raise CorpusError(f"{where}: expected a quoted line or the end of a page")
    if page is not None:
        raise CorpusError("last page is not closed")
    if not pages:
        raise CorpusError("no pages")
    return pages


def classify(pages: list[list[str]]) -> list[Line]:
    """Assign a kind to each line.

    A basmala line is one directly after a surah header whose text equals the
    source's own first ayah line without its ayah marker. Where the basmala is
    itself a numbered ayah (surah 1) the line is therefore `ayah`.
    """
    if len(pages[0]) < 2 or not pages[0][0].startswith(HEADER_PREFIX):
        raise CorpusError("page 1 does not start with a surah header and an ayah line")
    basmala, mark, _ = pages[0][1].partition(" " + AYAH_MARK)
    if not mark:
        raise CorpusError("page 1 line 2 has no ayah marker")

    lines: list[Line] = []
    for page_number, page in enumerate(pages, start=1):
        for line_number, text in enumerate(page, start=1):
            if text.startswith(HEADER_PREFIX):
                kind = "surah_header"
            elif lines and lines[-1].kind == "surah_header" and text == basmala:
                kind = "basmala"
            else:
                kind = "ayah"
            lines.append(Line(page_number, line_number, kind, text))
    return lines


def load_lines() -> list[Line]:
    """Every line of the pinned source, in order, with its exact codepoints."""
    return classify(parse_pages(sources.source_path(SOURCE_ID, SOURCE_FILE).read_bytes()))


@dataclass(frozen=True)
class Word:
    """One occurrence: a space-separated token of an ayah line, markers excluded.

    Attached signs (waqf, rub al-hizb, sajdah) stay part of the token.
    """

    surah: int
    ayah: int
    ordinal: int  # 1-based within the ayah
    page: int
    line: int
    text: str

    @property
    def id(self) -> str:
        return f"{self.surah}:{self.ayah}:{self.ordinal}"


@dataclass
class Surah:
    number: int
    page: int
    line: int
    basmala_line: bool = False
    ayahs: int = 0
    words: int = 0


def index_words(lines: list[Line]) -> tuple[list[Word], list[Surah], list[str]]:
    """Walk the lines in order. Returns words, surahs and structural problems."""
    words: list[Word] = []
    surahs: list[Surah] = []
    problems: list[str] = []
    ordinal = 0  # words so far in the open ayah

    for line in lines:
        where = f"page {line.page} line {line.line}"
        if "  " in line.text or line.text != line.text.strip(" "):
            problems.append(f"{where}: irregular spacing")
        if line.kind == "surah_header":
            if ordinal:
                problems.append(f"{where}: surah header inside an unfinished ayah")
            surahs.append(Surah(len(surahs) + 1, line.page, line.line))
            ordinal = 0
            continue
        if not surahs:
            raise CorpusError(f"{where}: text before the first surah header")
        surah = surahs[-1]
        if line.kind == "basmala":
            surah.basmala_line = True
            continue
        for token in line.text.split():
            if AYAH_MARK in token:
                marker = _MARKER.fullmatch(token)
                if not marker:
                    problems.append(f"{where}: malformed ayah marker")
                elif int(marker[1]) != surah.ayahs + 1:
                    problems.append(
                        f"{where}: surah {surah.number} has ayah number {int(marker[1])}, "
                        f"expected {surah.ayahs + 1}"
                    )
                if not ordinal:
                    problems.append(f"{where}: ayah marker with no words before it")
                surah.ayahs += 1
                ordinal = 0
                continue
            if not any(unicodedata.category(ch) == "Lo" for ch in token):
                problems.append(f"{where}: token without a letter")
            ordinal += 1
            surah.words += 1
            words.append(Word(surah.number, surah.ayahs + 1, ordinal, line.page, line.line, token))
    if ordinal:
        problems.append("the last ayah has no marker")
    return words, surahs, problems


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _codepoint(ch: str) -> str:
    return f"U+{ord(ch):04X}"


def build_manifest(lines: list[Line]) -> tuple[dict, list[Word]]:
    """Structure, counts and hashes only; the manifest contains no source text."""
    words, surahs, problems = index_words(lines)

    if len(surahs) != EXPECTED_SURAHS:
        problems.append(f"{len(surahs)} surahs, expected {EXPECTED_SURAHS}")
    ayahs = sum(s.ayahs for s in surahs)
    if ayahs != EXPECTED_AYAHS:
        problems.append(f"{ayahs} ayahs, expected {EXPECTED_AYAHS}")
    without = [s.number for s in surahs if not s.basmala_line]
    if without != SURAHS_WITHOUT_BASMALA_LINE:
        problems.append(
            f"surahs without a basmala line: {without}, expected {SURAHS_WITHOUT_BASMALA_LINE}"
        )

    frequencies = Counter(ch for line in lines for ch in line.text)
    categorized = set("".join(SIGN_CATEGORIES.values()))
    for ch in sorted(frequencies):
        # CGJ is an encoding control, not a visible sign.
        if unicodedata.category(ch) in ("Mn", "So", "Cf") and ch not in categorized | {"\u034f"}:
            problems.append(f"{_codepoint(ch)} is not in the sign inventory")

    signs = []
    for category, chars in SIGN_CATEGORIES.items():
        for ch in chars:
            entry = {"category": category, "codepoint": _codepoint(ch), "count": frequencies[ch]}
            if 0 < frequencies[ch] <= RARE_SIGN_LIMIT:
                entry["words"] = [w.id for w in words if ch in w.text]
            signs.append(entry)

    lines_by_page: dict[int, list[Line]] = {}
    for line in lines:
        lines_by_page.setdefault(line.page, []).append(line)
    words_by_line = Counter((w.page, w.line) for w in words)
    page_words: dict[int, list[Word]] = {}
    for word in words:
        page_words.setdefault(word.page, []).append(word)

    pages = []
    corpus_hash = hashlib.sha256()
    for number, page in lines_by_page.items():
        content = "".join(line.text + "\n" for line in page)
        corpus_hash.update((content + "\f").encode("utf-8"))
        on_page = page_words.get(number, [])
        pages.append(
            {
                "page": number,
                "lines": len(page),
                "headerLines": [ln.line for ln in page if ln.kind == "surah_header"],
                "basmalaLines": [ln.line for ln in page if ln.kind == "basmala"],
                "wordsPerLine": [words_by_line[number, ln.line] for ln in page],
                "ayahMarkers": sum(ln.text.count(AYAH_MARK) for ln in page),
                "firstWord": on_page[0].id if on_page else None,
                "lastWord": on_page[-1].id if on_page else None,
                "sha256": _sha256(content),
            }
        )

    kinds = Counter(line.kind for line in lines)
    manifest = {
        "schemaVersion": 1,
        "sourceId": SOURCE_ID,
        "sourceFile": SOURCE_FILE,
        "reviewStatus": "unverified",
        "hashes": {
            "corpus": corpus_hash.hexdigest(),
            "wordIndex": _sha256("".join(f"{w.id} {w.page} {w.line}\n" for w in words)),
        },
        "counts": {
            "pages": len(pages),
            "lines": len(lines),
            "surahHeaders": kinds["surah_header"],
            "basmalaLines": kinds["basmala"],
            "ayahLines": kinds["ayah"],
            "ayahs": ayahs,
            "words": len(words),
            "codepoints": frequencies.total(),
        },
        "problems": problems,
        "signs": signs,
        "codepoints": [
            {"codepoint": _codepoint(ch), "name": unicodedata.name(ch), "count": count}
            for ch, count in sorted(frequencies.items())
        ],
        "surahs": [
            {
                "surah": s.number,
                "page": s.page,
                "line": s.line,
                "basmalaLine": s.basmala_line,
                "ayahs": s.ayahs,
                "words": s.words,
            }
            for s in surahs
        ],
        "pages": pages,
    }
    return manifest, words


def format_manifest(manifest: dict) -> str:
    """JSON with one array entry per line, so that diffs stay readable."""
    fields = []
    for key, value in manifest.items():
        if isinstance(value, list) and value:
            body = "[\n" + ",\n".join(f"    {json.dumps(item)}" for item in value) + "\n  ]"
        else:
            body = json.dumps(value)
        fields.append(f"  {json.dumps(key)}: {body}")
    return "{\n" + ",\n".join(fields) + "\n}\n"


def compare_manifests(committed: dict, computed: dict) -> list[str]:
    """Describe every top-level field, or array entry, that differs."""
    differences = []
    for key in sorted(committed.keys() | computed.keys()):
        old, new = committed.get(key), computed.get(key)
        if old == new:
            continue
        if isinstance(old, list) and isinstance(new, list) and len(old) == len(new):
            differences += [
                f"{key}[{i}] differs" for i, (a, b) in enumerate(zip(old, new)) if a != b
            ]
        else:
            differences.append(f"{key} differs")
    return differences


def manifest_path() -> Path:
    return sources.repo_root() / "sources" / f"{SOURCE_ID}.corpus-manifest.json"


def _run(args) -> int:
    try:
        manifest, words = build_manifest(load_lines())
        problems = manifest["problems"]
        result = {
            "command": f"corpus {args.corpus_command}",
            "counts": manifest["counts"],
            "corpusSha256": manifest["hashes"]["corpus"],
            "problems": problems,
            "reviewStatus": manifest["reviewStatus"],
        }
        if args.corpus_command == "audit":
            args.out.mkdir(parents=True, exist_ok=True)
            manifest_file = args.out / "corpus-manifest.json"
            words_file = args.out / "corpus-words.jsonl"
            manifest_file.write_text(format_manifest(manifest), encoding="utf-8")
            with words_file.open("w", encoding="utf-8", newline="\n") as out:
                for w in words:
                    record = {"id": w.id, "page": w.page, "line": w.line, "text": w.text}
                    out.write(json.dumps(record, ensure_ascii=False) + "\n")
            result["files"] = [str(manifest_file), str(words_file)]
            failed = bool(problems)
        else:
            path = args.manifest or manifest_path()
            committed = json.loads(path.read_text(encoding="utf-8"))
            result["differences"] = compare_manifests(committed, manifest)
            failed = bool(problems or result["differences"])
    except (sources.SourceError, CorpusError, OSError, ValueError) as error:
        print(f"corpus: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result))
    return int(failed)


def register(subparsers) -> None:
    parser = subparsers.add_parser("corpus", help="audit the pinned page and line text")
    commands = parser.add_subparsers(dest="corpus_command", required=True)
    audit = commands.add_parser("audit", help="write the manifest and word index to a directory")
    audit.add_argument("--out", type=Path, required=True)
    check = commands.add_parser("check", help="recompute the manifest and compare it")
    check.add_argument("--manifest", type=Path, help="default: the committed manifest")
    parser.set_defaults(run=_run)

"""Reads which MetaPost glyph programs draw their own ink and which reuse another program.

This is a text scan of DigitalKhatt's `glyphs*.mp` conventions, not a MetaPost
interpreter. It answers two questions per program: does it contain a literal
path, and which other programs does it call? Callers must treat a program that
does both, or neither, as undecided.
"""

import re
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

_BEGIN = re.compile(r"^(?:beginchar|defchar)\(\s*([A-Za-z][\w.]*)\s*,", re.MULTILINE)
_END = re.compile(r"^(?:endchar|enddefchar)\b", re.MULTILINE)
_PATHS = re.compile(r"%%beginpaths(.*?)%%endpaths", re.DOTALL)
_COMMENT = re.compile(r"%.*")
_PAINT = re.compile(r"\b(?:fillc?|filldraw|draw)\b([^;]*)")
# A path operator, or a primitive path. A bare name (`draw saved_picture`) is not ink.
_LITERAL_PATH = re.compile(r"\.\.|--|\bfullcircle\b|\bunitsquare\b|\blink\b")
_DRAWCOMP = re.compile(r"\bdrawcomp\(\s*([A-Za-z][\w.]*)\s*,")
# `behshape.init_(0,0)`, `kaf.init.ii$(params)` and `one_dot.pic`.
_CALL = re.compile(r"(?<![\w.])([A-Za-z][\w.]*?)(?:_\s*\(|\$\s*\(|\.pic\b)")


@dataclass(frozen=True)
class Program:
    name: str
    own_ink: bool
    components: tuple[str, ...]


def parse_programs(texts: Iterable[str]) -> dict[str, Program]:
    bodies: dict[str, str] = {}
    for text in texts:
        for match in _BEGIN.finditer(text):
            end = _END.search(text, match.end())
            if end is None or match[1] in bodies:
                raise ValueError(f"glyph program {match[1]!r} is unterminated or defined twice")
            bodies[match[1]] = text[match.end() : end.start()]
    programs = {}
    for name, body in bodies.items():
        code = _COMMENT.sub("", body)
        paths = _COMMENT.sub("", "\n".join(_PATHS.findall(body)))
        own_ink = bool(paths.strip()) or any(
            _LITERAL_PATH.search(argument) for argument in _PAINT.findall(code)
        )
        called = set(_DRAWCOMP.findall(code)) | set(_CALL.findall(code))
        components = tuple(sorted((called & bodies.keys()) - {name}))
        programs[name] = Program(name, own_ink, components)
    return programs


def metapost_files(directory: Path) -> list[Path]:
    files = sorted(directory.glob("glyphs*.mp"))
    if not files:
        raise FileNotFoundError(f"{directory}: no glyphs*.mp files")
    return files

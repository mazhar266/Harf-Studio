"""A small synthetic Arabic font, shared by the audit and shape tests.

Its shapes are rectangles and its rules are test data only.
"""

from functools import cache
from io import BytesIO

from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables.TupleVariation import TupleVariation

from harf_font.inventory import build_graph

ADVANCES = {
    ".notdef": 500,
    "space": 250,
    "beh": 800,
    "beh.init": 300,
    "beh.init.2_0_9": 400,
    "beh.fina": 700,
    "alef": 200,
    "alef.fina": 220,
    "fatha": 0,
}

FEATURES = """
languagesystem DFLT dflt;
languagesystem arab dflt;
lookup wider { sub beh.init by beh.init.2_0_9; } wider;
feature init { sub beh by beh.init; } init;
feature fina { sub beh by beh.fina; sub alef by alef.fina; } fina;
feature calt { lookupflag IgnoreMarks; sub beh.init' lookup wider alef.fina; } calt;
feature ss01 { sub alef by alef.fina; } ss01;
feature curs {
  pos cursive beh.init <anchor NULL> <anchor 0 88>;
  pos cursive beh.fina <anchor 700 88> <anchor NULL>;
} curs;
markClass fatha <anchor 50 0> @TOP;
feature mark { pos base [beh beh.init] <anchor 150 400> mark @TOP; } mark;
table GDEF { GlyphClassDef [beh beh.init beh.init.2_0_9 beh.fina alef alef.fina],,[fatha],; } GDEF;
"""


def _box(width: int, height: int):
    pen = TTGlyphPen(None)
    if width:
        pen.moveTo((0, 0))
        pen.lineTo((0, height))
        pen.lineTo((width, height))
        pen.lineTo((width, 0))
        pen.closePath()
    return pen.glyph()


def _at_200(corners: list[tuple[int, int]], advance: int) -> TupleVariation:
    phantoms = [(0, 0), (advance, 0), (0, 0), (0, 0)]
    return TupleVariation({"SCLX": (0.0, 1.0, 1.0)}, [*corners, *phantoms])


@cache
def font_bytes() -> bytes:
    builder = FontBuilder(1000, isTTF=True)
    builder.setupGlyphOrder(list(ADVANCES))
    builder.setupCharacterMap({0x20: "space", 0x627: "alef", 0x628: "beh", 0x64E: "fatha"})
    widths = {name: advance or 100 for name, advance in ADVANCES.items()} | {"space": 0}
    builder.setupGlyf({name: _box(width, 300) for name, width in widths.items()})
    builder.setupHorizontalMetrics({name: (advance, 0) for name, advance in ADVANCES.items()})
    builder.setupHorizontalHeader(ascent=900, descent=-300)
    builder.setupNameTable({"familyName": "Synthetic Test", "styleName": "Regular"})
    builder.setupOS2(sTypoAscender=900, sTypoDescender=-300)
    builder.setupPost()
    addOpenTypeFeaturesFromString(builder.font, FEATURES)
    builder.setupFvar([("SCLX", 50, 100, 200, "Scale")], [])
    # At SCLX=200 beh doubles in width and alef grows taller instead.
    builder.setupGvar(
        {
            "beh": [_at_200([(0, 0), (0, 0), (800, 0), (800, 0)], 800)],
            "alef": [_at_200([(0, 0), (0, 50), (0, 50), (0, 0)], 0)],
        }
    )
    stream = BytesIO()
    builder.save(stream)
    return stream.getvalue()


def load() -> TTFont:
    return TTFont(BytesIO(font_bytes()), lazy=False)


def test_graph_follows_contextual_calls():
    graph = build_graph(load())
    assert any(graph.calls.get(index) for index in graph.features["calt"])
    assert "beh.init.2_0_9" in graph.reachable(["beh"], ["init", "calt"])
    assert "beh.init.2_0_9" not in graph.reachable(["beh"], ["init"])

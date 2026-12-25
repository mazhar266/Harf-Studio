import pytest

from harf_font.inventory import Classifier, Graph, Rule, glyph_key, instance_program
from harf_font.inventory_metapost import Program, metapost_files, parse_programs

PROGRAMS = {"beh", "beh.init", "dot"}


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("beh.5_0_100", "beh"),
        ("beh.init.-12_0_7", "beh.init"),
        ("beh.6.25_0_7", "beh"),
        ("beh.init.-1.25_-1.25_7", "beh.init"),
        ("beh", None),
        ("beh.fina", None),
        ("beh.5_0", None),
        ("other.5_0_100", None),
    ],
)
def test_instance_program(name, expected):
    assert instance_program(name, PROGRAMS) == expected


def test_glyph_key_is_scoped_to_the_source():
    assert glyph_key("some-source", "beh.init") == "some-source:beh.init"


def test_reachability_needs_every_input_and_an_active_lookup():
    graph = Graph(
        rules=[
            Rule(0, "ligature", ("a", "b"), ("a_b",)),
            Rule(1, "single", ("a",), ("a.alt",)),
            Rule(2, "single", ("a",), ("a.off",)),
        ],
        calls={3: {1}},
        features={"rlig": {0}, "calt": {3}, "ss01": {2}},
    )
    assert graph.reachable(["a"], ["rlig", "calt"]) == {"a", "a.alt"}
    assert graph.reachable(["a", "b"], ["rlig"]) == {"a", "b", "a_b"}
    assert "a.off" in graph.reachable(["a"], ["ss01"])


METAPOST = """
beginchar(dot,-1,-1,-1,-1);
%%beginpaths
fill (0,0) -- (9,0) -- (9,9) -- cycle;
%%endpaths
endchar;
defchar(beh,1576,-1,-1,-1);
%%beginbody
fill fullcircle scaled 73;
enddefchar;
defchar(beh.init,-1,-1,-1,-1);
% dot_(0,0) and fill (0,0) -- cycle are only comments here
beh_(lefttatweel,0);
enddefchar;
beginchar(two_dots,-1,-1,-1,-1);
draw dot.pic;
drawcomp(dot, identity shifted z1);
endchar;
defchar(mixed,-1,-1,-1,-1);
%%beginpaths
fill z1 .. z2 .. cycle;
%%endpaths
beh.init$(params);
enddefchar;
defchar(mystery,-1,-1,-1,-1);
some_macro;
enddefchar;
"""


def test_metapost_scan():
    assert parse_programs([METAPOST]) == {
        "dot": Program("dot", True, ()),
        "beh": Program("beh", True, ()),
        "beh.init": Program("beh.init", False, ("beh",)),
        "two_dots": Program("two_dots", False, ("dot",)),
        "mixed": Program("mixed", True, ("beh.init",)),
        "mystery": Program("mystery", False, ()),
    }


def test_metapost_rejects_ambiguous_input(tmp_path):
    with pytest.raises(ValueError, match="defined twice"):
        parse_programs([METAPOST, METAPOST])
    with pytest.raises(ValueError, match="unterminated"):
        parse_programs(["beginchar(dot,-1,-1,-1,-1);\n"])
    with pytest.raises(FileNotFoundError):
        metapost_files(tmp_path)


def make_classifier(metapost=True):
    graph = Graph(
        rules=[
            Rule(0, "ligature", ("sign", "dot"), ("sign1",)),
            Rule(1, "multiple", ("beh.dotted",), ("beh", "dot")),
        ]
    )
    programs = parse_programs([METAPOST]) | {"sign": Program("sign", True, ())}
    inked = programs.keys() - {"beh"} | {"sign1", "beh.dotted", "beh.5_0_1", "stray"}
    return Classifier(graph, programs.keys(), inked, {"sign"}, programs if metapost else None)


@pytest.mark.parametrize(
    ("name", "category", "rule", "components"),
    [
        ("space", "reference-only", "no-outline", ()),
        ("beh.5_0_1", "generated", "instance", ("beh",)),
        ("sign1", "generated", "ligature-of-parts", ("dot", "sign")),
        ("beh.dotted", "generated", "precomposed", ("beh", "dot")),
        ("stray", "needs-review", "unknown-origin", ()),
        ("beh.init", "derived", "reuses-drawing", ("beh",)),
        ("mixed", "needs-review", "ink-and-reuse", ("beh.init",)),
        ("mystery", "needs-review", "no-ink-found", ()),
        ("sign", "exceptional", "ornament", ()),
        ("dot", "manual", "own-drawing", ()),
    ],
)
def test_classification_rules(name, category, rule, components):
    result = make_classifier().classify(name)
    assert (result.category, result.rule, result.components) == (category, rule, components)


def test_without_drawing_sources_programs_stay_undecided():
    result = make_classifier(metapost=False).classify("dot")
    assert (result.category, result.rule) == ("needs-review", "not-inspected")


def test_estimate_counts_shared_and_unexported_drawings_once():
    estimate = make_classifier().drawing_estimate(["beh.init", "mixed", "sign1", "two_dots"])
    assert estimate["programs"] == {
        "derived": ["beh.init", "two_dots"],
        "exceptional": ["sign"],
        "manual": ["beh", "dot"],
        "needs-review": ["mixed"],
    }
    assert (estimate["minimumDrawings"], estimate["maximumDrawings"]) == (3, 4)
    assert estimate["notExportedAsGlyphs"] == ["beh"]

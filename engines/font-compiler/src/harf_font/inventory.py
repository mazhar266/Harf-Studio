"""GSUB dependency graph, reachability and drawing classification.

Classification rules, applied in order. The rule that decided is recorded with
every glyph, so that a reader can disagree with it.

  no-outline         no ink in the font (spaces, joiners)            reference-only
  instance           named `<program>.<left>_<right>_<id>`: one width
                     of a parametric program                          generated
  ligature-of-parts  not a program; a GSUB ligature of other glyphs  generated
  precomposed        not a program; GSUB decomposes it               generated
  unknown-origin     none of the above and not a program             needs-review
  not-inspected      a program, but no MetaPost source was given     needs-review
  reuses-drawing     the program only calls other programs           derived
  ink-and-reuse      it draws its own path and calls programs        needs-review
  no-ink-found       the source scan found neither                   needs-review
  ornament           own path, encoded as a symbol, not a letter
                     or mark (Unicode category So or Cf)             exceptional
  own-drawing        own path only                                   manual

"manual" means that upstream drew a separate shape. An artist may still decide
to derive it from another one, or to draw a derived glyph separately.
"""

import re
from collections import Counter
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field

from harf_font.inventory_metapost import Program

CLASSES = ("manual", "generated", "derived", "reference-only", "exceptional", "needs-review")

# HarfBuzz applies these GSUB features to Arabic without being asked.
DEFAULT_GSUB_FEATURES = frozenset(
    [
        "rvrn",
        "ccmp",
        "locl",
        "isol",
        "fina",
        "fin2",
        "fin3",
        "medi",
        "med2",
        "init",
        "rlig",
        "calt",
        "rclt",
        "liga",
        "clig",
        "mset",
        "stch",
    ]
)

_NUMBER = r"-?\d+(?:\.\d+)?"
_INSTANCE_TAIL = re.compile(rf"({_NUMBER})_({_NUMBER})_\d+")


def glyph_key(source_id: str, name: str) -> str:
    return f"{source_id}:{name}"


def instance_program(name: str, programs: Collection[str]) -> str | None:
    """The program a generated width instance belongs to, or None.

    Widths may be fractional (`fatha.6.25_0_123`), so split at each dot and
    accept only a known program followed by nothing but the two widths and an ID.
    """
    for position, char in enumerate(name):
        if (
            char == "."
            and name[:position] in programs
            and _INSTANCE_TAIL.fullmatch(name[position + 1 :])
        ):
            return name[:position]
    return None


@dataclass(frozen=True)
class Rule:
    lookup: int
    kind: str  # single | multiple | alternate | ligature | reverse
    inputs: tuple[str, ...]
    outputs: tuple[str, ...]


@dataclass
class Graph:
    """Substitution rules, contextual calls between lookups, and feature entry points."""

    rules: list[Rule] = field(default_factory=list)
    calls: dict[int, set[int]] = field(default_factory=dict)
    features: dict[str, set[int]] = field(default_factory=dict)

    def active_lookups(self, features: Collection[str]) -> set[int]:
        pending = [i for tag in features for i in self.features.get(tag, ())]
        active: set[int] = set()
        while pending:
            index = pending.pop()
            if index not in active:
                active.add(index)
                pending.extend(self.calls.get(index, ()))
        return active

    def reachable(self, start: Iterable[str], features: Collection[str]) -> set[str]:
        """Every glyph substitution could yield, ignoring context.

        An over-estimate by design: anything shaping reaches must be in it.
        """
        active = self.active_lookups(features)
        rules = [rule for rule in self.rules if rule.lookup in active]
        reached = set(start)
        while True:
            new = {
                output
                for rule in rules
                if reached.issuperset(rule.inputs)
                for output in rule.outputs
            } - reached
            if not new:
                return reached
            reached |= new


def subtables(lookup):
    """(type, subtable) pairs with extension wrappers removed."""
    for subtable in lookup.SubTable:
        if hasattr(subtable, "ExtSubTable"):
            subtable = subtable.ExtSubTable
        yield subtable.LookupType, subtable


def called_lookups(node) -> set[int]:
    """Lookup indices named by any contextual record below `node`."""
    found: set[int] = set()
    pending = [node]
    while pending:
        current = pending.pop()
        if isinstance(current, (list, tuple)):
            pending.extend(current)
        elif type(current).__name__ in ("SubstLookupRecord", "PosLookupRecord"):
            found.add(current.LookupListIndex)
        elif hasattr(current, "iterSubTables"):
            pending.extend(entry.value for entry in current.iterSubTables())
    return found


def feature_lookups(table) -> dict[str, set[int]]:
    features: dict[str, set[int]] = {}
    for record in table.FeatureList.FeatureRecord:
        features.setdefault(record.FeatureTag, set()).update(record.Feature.LookupListIndex)
    return features


def _rules(index: int, kind: int, subtable) -> Iterable[Rule]:
    if kind == 1:
        for source, target in subtable.mapping.items():
            yield Rule(index, "single", (source,), (target,))
    elif kind == 2:
        for source, targets in subtable.mapping.items():
            yield Rule(index, "multiple", (source,), tuple(targets))
    elif kind == 3:
        for source, targets in subtable.alternates.items():
            yield Rule(index, "alternate", (source,), tuple(targets))
    elif kind == 4:
        for first, ligatures in subtable.ligatures.items():
            for ligature in ligatures:
                yield Rule(index, "ligature", (first, *ligature.Component), (ligature.LigGlyph,))
    elif kind == 8:
        for source, target in zip(subtable.Coverage.glyphs, subtable.Substitute, strict=True):
            yield Rule(index, "reverse", (source,), (target,))
    elif kind not in (5, 6):
        raise ValueError(f"GSUB lookup {index}: unsupported type {kind}")


def build_graph(font) -> Graph:
    graph = Graph()
    if "GSUB" not in font or font["GSUB"].table.LookupList is None:
        return graph
    table = font["GSUB"].table
    if getattr(table, "FeatureVariations", None):
        raise ValueError("GSUB FeatureVariations are not supported")
    graph.features = feature_lookups(table)
    for index, lookup in enumerate(table.LookupList.Lookup):
        for kind, subtable in subtables(lookup):
            graph.rules.extend(_rules(index, kind, subtable))
            if kind in (5, 6):
                graph.calls.setdefault(index, set()).update(called_lookups(subtable))
    return graph


@dataclass(frozen=True)
class Classified:
    name: str
    category: str
    rule: str
    components: tuple[str, ...]


class Classifier:
    def __init__(
        self,
        graph: Graph,
        programs: Collection[str],
        inked: Collection[str],
        symbols: Collection[str] = (),
        metapost: Mapping[str, Program] | None = None,
    ) -> None:
        self.metapost = metapost
        self.programs = set(programs) | set(metapost or ())
        self.inked = inked
        self.symbols = symbols
        self._ligatures: dict[str, set[str]] = {}
        self._decompositions: dict[str, set[str]] = {}
        for rule in graph.rules:
            if rule.kind == "ligature":
                self._ligatures.setdefault(rule.outputs[0], set()).update(rule.inputs)
            elif rule.kind == "multiple":
                self._decompositions.setdefault(rule.inputs[0], set()).update(rule.outputs)

    def classify(self, name: str) -> Classified:
        def result(category: str, rule: str, components: Iterable[str] = ()) -> Classified:
            return Classified(name, category, rule, tuple(sorted(components)))

        if name not in self.inked:
            return result("reference-only", "no-outline")
        if program := instance_program(name, self.programs):
            return result("generated", "instance", [program])
        if name not in self.programs:
            if name in self._ligatures:
                return result("generated", "ligature-of-parts", self._ligatures[name] - {name})
            if name in self._decompositions:
                return result("generated", "precomposed", self._decompositions[name] - {name})
            return result("needs-review", "unknown-origin")
        source = (self.metapost or {}).get(name)
        if source is None:
            return result("needs-review", "not-inspected")
        if source.components:
            if source.own_ink:
                return result("needs-review", "ink-and-reuse", source.components)
            return result("derived", "reuses-drawing", source.components)
        if not source.own_ink:
            return result("needs-review", "no-ink-found")
        if name in self.symbols:
            return result("exceptional", "ornament")
        return result("manual", "own-drawing")

    def closure(self, names: Iterable[str]) -> set[str]:
        """The glyphs plus everything they are built from, including programs not in the font."""
        pending, seen = list(names), set()
        while pending:
            name = pending.pop()
            if name not in seen:
                seen.add(name)
                pending.extend(self._parts(name))
        return seen

    def _parts(self, name: str) -> tuple[str, ...]:
        if name in self.inked:
            return self.classify(name).components
        source = (self.metapost or {}).get(name)
        return source.components if source else ()

    def drawing_estimate(self, names: Iterable[str]) -> dict:
        """Count the source drawings that the given glyphs need, directly or as parts."""
        buckets: dict[str, list[str]] = {}
        for name in sorted(self.closure(names) & self.programs):
            if name in self.inked:
                category = self.classify(name).category
            else:  # a program that is not a glyph, or has no ink in this font
                source = (self.metapost or {}).get(name)
                if source is None or not source.own_ink:
                    continue
                category = "needs-review" if source.components else "manual"
            buckets.setdefault(category, []).append(name)
        certain = len(buckets.get("manual", [])) + len(buckets.get("exceptional", []))
        return {
            "minimumDrawings": certain,
            "maximumDrawings": certain + len(buckets.get("needs-review", [])),
            "programs": buckets,
            "notExportedAsGlyphs": sorted(
                name for bucket in buckets.values() for name in bucket if name not in self.inked
            ),
        }


def count_by(items: Iterable[Classified], attribute: str) -> dict[str, int]:
    return dict(sorted(Counter(getattr(item, attribute) for item in items).items()))

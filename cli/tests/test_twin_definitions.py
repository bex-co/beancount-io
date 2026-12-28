"""A rule `bea` keeps in two places is the same in both.

The front end (`cli`) and the engine helper (`bea_engine`) run in separate
processes and cannot import each other (ADR014), so each has its own copy of
the rules both need. An edit to one copy alone passed every test: the front
end's zero-divisor scan was fixed 31 days before the engine's, and until then
`bea format` reported a division by zero in a ledger that had none.
"""

from __future__ import annotations

import ast
from functools import cache
from itertools import product
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[1] / "src"
GENERATED = {"rest_client", "generated"}

OWN_BASE = "each side's errors extend its own base class"
FRAMING = "only the front end reads the file's framing (delimiter, encoding, decimal, skip, header) from --csv"
OPTION_LINES = "the engine reads one line at a time, to give each option's line number"

#: The file pairs that hold copies, by module, and in each the names that differ on purpose, with the reason.
#: Nothing compares a name listed here, so list one only when the two sides cannot be the same.
PAIRS: dict[tuple[str, str], dict[str, str]] = {
    ("cli.amounts", "bea_engine.amounts"): {
        "ungrouped": "the front end also refuses a misplaced separator here; the engine does that in `misgrouped`",
        "parse_decimal_number": "the engine raises the ValueError pydantic reports, and can read without grouping",
        "SpaceJoined": "the engine also asks whether the number holds the token its parser refused",
    },
    ("cli.commands.check", "bea_engine.ledger.write"): {},
    ("cli.commands.doctor", "bea_engine.ledger.write"): {},
    ("cli.commands.format", "bea_engine.ledger.formatting"): {},
    ("cli.commands.import_", "bea_engine.csv_mapper"): {},
    ("cli.commands.list", "bea_engine.ledger.text"): {},
    ("cli.commands.report", "bea_engine.report"): {},
    ("cli.csv_mapper", "bea_engine.csv_mapper"): {
        "_MAPPING_FIELDS": FRAMING,
        "CsvMapping": FRAMING,
        "parse_mapping": FRAMING,
        "read_header": "the front end also reads a file with no header row",
        "_missing_pair": "only the front end is given --csv auto",
        "CsvRule": "the engine checks the rule's account against the ledger's root names, and keeps its metadata",
        "load_rules": "the engine passes the ledger's root names to each rule",
        "_decode_usage_error": "the front end's advice repeats the rest of the --csv value that was typed",
        "detect_delimiter": "the front end's rule is `detect_text_delimiter`, which it also gives text from stdin",
    },
    ("cli.errors", "bea_engine.protocol"): {
        "LedgerError": OWN_BASE,
        "UsageError": OWN_BASE,
        "AuthError": OWN_BASE,
        "ConflictError": OWN_BASE,
        "EngineError": "the front end's is a missing or damaged engine; the engine's is that base class",
    },
    ("cli.include_glob", "bea_engine.include_glob"): {},
    ("cli.output", "bea_engine.display_width"): {},
    ("cli.output", "bea_engine.ledger.write"): {
        "refuse_cache_over_ledger": "the front end finds the ledger's files itself; the engine has loaded them",
    },
    ("cli.output", "bea_engine.query"): {
        "_DOCUMENTS_OPTION": OPTION_LINES,
        "documents_options": OPTION_LINES,
    },
    ("cli.paths", "bea_engine.paths"): {
        "is_descriptor_path": "the front end also needs the descriptor's number, so it asks `descriptor_number`",
    },
    ("cli.utils", "bea_engine.compat"): {},
    ("cli.utils", "bea_engine.ledger.text"): {
        "single_line": "the front end shares the escaping with its other output helpers",
        "bea_command": "the engine repeats `cli.config.default_entry`, which it cannot import",
    },
    ("cli.utils", "bea_engine.ledger.write"): {
        "_open_lock": "the engine's says whether it made the file; the front end's can lock one it may not write",
    },
}

#: Each name a module defines at its top level: the line, and the definition without its docstrings.
Definitions = dict[str, tuple[int, str]]


def _definitions(source: str) -> Definitions:
    found: Definitions = {}
    for node in ast.parse(source).body:
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            names = [node.name]
        elif isinstance(node, ast.Assign | ast.AnnAssign):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            names = [target.id for target in targets if isinstance(target, ast.Name)]
        else:
            continue
        for part in ast.walk(node):
            if isinstance(part, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef) and ast.get_docstring(part):
                part.body = part.body[1:]
        found.update(dict.fromkeys(names, (node.lineno, ast.dump(node))))
    return found


def _path(module: str) -> Path:
    return SRC.joinpath(*module.split(".")).with_suffix(".py")


@cache
def _module(module: str) -> Definitions:
    return _definitions(_path(module).read_text(encoding="utf-8"))


def _modules(package: str) -> list[str]:
    files = (file.relative_to(SRC).with_suffix("") for file in sorted((SRC / package).rglob("*.py")))
    return [".".join(file.parts) for file in files if not GENERATED.intersection(file.parts)]


def _problems(frontend: Definitions, engine: Definitions, on_purpose: dict[str, str]) -> dict[str, str]:
    """What is wrong with each name of a file pair."""
    found = {name: "is no longer on both sides: take it off PAIRS" for name in on_purpose}
    for name in frontend.keys() & engine.keys():
        same = frontend[name][1] == engine[name][1]
        found.pop(name, None)
        if same and name in on_purpose:
            found[name] = "is now the same on both sides: take it off PAIRS"
        elif not same and name not in on_purpose:
            found[name] = "differs: make the edit on both sides, or list it in PAIRS with the reason"
    return found


@pytest.mark.parametrize("pair", PAIRS, ids="-".join)
def test_each_rule_kept_on_both_sides_is_the_same_on_both(pair: tuple[str, str]) -> None:
    frontend, engine = map(_module, pair)
    told = []
    for name, problem in sorted(_problems(frontend, engine, PAIRS[pair]).items()):
        sides = zip(pair, (frontend, engine), strict=True)
        places = [f"{_path(module).relative_to(SRC.parent)}:{side[name][0]}" for module, side in sides if name in side]
        told.append(f"{name} ({' and '.join(places)}) {problem}")
    assert not told, "\n".join(told)


def test_every_file_pair_that_holds_a_copy_is_compared() -> None:
    told = []
    for pair in product(_modules("cli"), _modules("bea_engine")):
        frontend, engine = map(_module, pair)
        copies = sorted(name for name in frontend.keys() & engine.keys() if frontend[name][1] == engine[name][1])
        if copies and pair not in PAIRS:
            told.append(f"{pair[0]} and {pair[1]} both define {', '.join(copies)}: add the two files to PAIRS")
        if pair in PAIRS and not copies:
            told.append(f"{pair[0]} and {pair[1]} share no copy: take them off PAIRS")
    assert not told, "\n".join(told)


@pytest.mark.parametrize(
    ("engine", "on_purpose", "problem"),
    [
        ('def rule(x):\n    """Another docstring."""\n    return x + 1  # and a comment\n', {}, None),
        ("def rule(x):\n    return x + 2\n", {}, "differs"),
        ("def rule(x, y=0):\n    return x + 1\n", {}, "differs"),
        ("def rule(x):\n    return x + 2\n", {"rule": "why"}, None),
        ("def rule(x):\n    return x + 1\n", {"rule": "why"}, "is now the same"),
        ("def renamed(x):\n    return x + 1\n", {"rule": "why"}, "is no longer"),
    ],
)
def test_a_one_sided_edit_and_a_stale_entry_are_each_a_problem(
    engine: str, on_purpose: dict[str, str], problem: str | None
) -> None:
    frontend = 'def rule(x):\n    """A docstring."""\n    return x + 1\n'

    found = _problems(_definitions(frontend), _definitions(engine), on_purpose)

    assert list(found) == ([] if problem is None else ["rule"])
    assert found.get("rule", "").startswith(problem or "")

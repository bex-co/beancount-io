"""Writing a file and judging a write are two jobs, and the second reads the first, never the other way (w2/m61)."""

from __future__ import annotations

import ast
from collections.abc import Iterator
from pathlib import Path

import bea_engine

SOURCE = Path(bea_engine.__file__).parent
WRITE, COMMIT = "bea_engine.ledger.write", "bea_engine.ledger.commit"


def _imports(tree: ast.AST) -> Iterator[ast.Import | ast.ImportFrom]:
    """Every import, inside a function or not, but for those only a type checker makes."""
    for node in ast.iter_child_nodes(tree):
        if isinstance(node, ast.If) and "TYPE_CHECKING" in ast.dump(node.test):
            continue
        if isinstance(node, ast.Import | ast.ImportFrom):
            yield node
        yield from _imports(node)


def _graph() -> dict[str, set[str]]:
    files = {
        ".".join(("bea_engine", *path.relative_to(SOURCE).with_suffix("").parts)).removesuffix(".__init__"): path
        for path in SOURCE.rglob("*.py")
    }
    graph = {}
    for module, path in files.items():
        named: set[str] = set()
        for node in _imports(ast.parse(path.read_text(encoding="utf-8"))):
            for alias in node.names:
                inside = f"{node.module}.{alias.name}" if isinstance(node, ast.ImportFrom) else alias.name
                named.add(inside if inside in files or isinstance(node, ast.Import) else str(node.module))
        graph[module] = (named & files.keys()) - {module}
    return graph


def _reached(graph: dict[str, set[str]], start: str) -> set[str]:
    found: set[str] = set()
    ahead = [*graph[start]]
    while ahead:
        module = ahead.pop()
        if module not in found:
            found.add(module)
            ahead.extend(graph[module])
    return found


def test_writing_a_file_imports_nothing_that_judges_a_write() -> None:
    reached = _reached(_graph(), WRITE)
    assert "bea_engine.query" in reached
    assert not reached & {COMMIT, "bea_engine.ledger.checks", "bea_engine.ledger.proposal"}


def test_no_module_that_judges_a_write_is_in_an_import_cycle() -> None:
    graph = _graph()
    judging = {COMMIT} | (_reached(graph, COMMIT) - _reached(graph, WRITE) - {WRITE})
    assert {"bea_engine.ledger.checks", "bea_engine.ledger.proposal"} < judging
    assert [module for module in sorted(judging) if module in _reached(graph, module)] == []

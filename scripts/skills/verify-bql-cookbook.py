#!/usr/bin/env python3
"""Execute every marked BQL recipe in the cookbook against its fixture.

Usage:
  python3 scripts/skills/verify-bql-cookbook.py [--cookbook PATH] [--timeout SECS]

Each recipe is a `<!-- cookbook: <name> | fixture: <repo-relative path> -->`
marker directly above a fenced ```sql block in docs/skills/bql-cookbook.md,
followed by an `*Expected shape: N rows` line. The runner executes every query
through `bea --json query` on its declared fixture and fails when a query
errors, returns zero rows or another count than N, or names a missing fixture.
Each query then runs on the same books with every USD charge written as two lines,
one of them in euros at a price (`split_charges`), and fails when its figures
change. One line per recipe; exit non-zero on any failure.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import re
import subprocess
import tempfile
from collections import defaultdict
from decimal import Decimal
from itertools import zip_longest
from pathlib import Path
from typing import NamedTuple

SCRIPTS_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPTS_DIR.parents[1]
DEFAULT_COOKBOOK = REPO_ROOT / "docs" / "skills" / "bql-cookbook.md"

RECIPE = re.compile(
    r"<!-- cookbook: (?P<name>[A-Za-z0-9_-]+) \| fixture: (?P<fixture>[^<>\s]+) -->"
    r"\n```sql\n(?P<query>.*?)\n```(?:\n\n\*Expected shape: (?P<rows>\d+) rows?\b)?",
    re.DOTALL,
)


class Recipe(NamedTuple):
    name: str
    fixture: str
    query: str
    rows: int | None = None  # the count its expected shape states


class RecipeResult(NamedTuple):
    recipe: Recipe
    ok: bool
    detail: str


def parse_recipes(text: str) -> list[Recipe]:
    """Every marked recipe in cookbook order; names must be unique."""
    recipes = [
        Recipe(
            match.group("name"), match.group("fixture"), match.group("query").strip(),
            int(match.group("rows")) if match.group("rows") else None,
        )
        for match in RECIPE.finditer(text)
    ]
    seen: set[str] = set()
    for recipe in recipes:
        if recipe.name in seen:
            raise ValueError(f"duplicate cookbook recipe: {recipe.name}")
        seen.add(recipe.name)
    return recipes


def find_bea() -> list[str]:
    """The repo's installed bea, resolved exactly like the other skills checks."""
    spec = importlib.util.spec_from_file_location("ci_check", SCRIPTS_DIR / "ci-check.py")
    assert spec is not None and spec.loader is not None
    ci_check = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ci_check)
    return ci_check.find_bea()


EXPENSE_OPEN = re.compile(r"^(\S+ open Expenses:\S+).*$", re.MULTILINE)
USD_CHARGE = re.compile(r"^([ \t]+Expenses:\S+[ \t]+)(-?[\d.]+) USD[ \t]*$", re.MULTILINE)


def split_charges(ledger: str) -> str:
    """The same books with each USD expense line written as two: half of it in USD,
    the other half in euros at 1.25. Every charge still costs what it cost."""
    def halves(line: re.Match) -> str:
        lead, usd = line[1], Decimal(line[2])
        return f"{lead}{usd * Decimal('0.5')} USD\n{lead}{usd * Decimal('0.4')} EUR @ 1.25 USD"
    return USD_CHARGE.sub(halves, EXPENSE_OPEN.sub(r"\1", ledger))


# Columns `split_charges` may change: `id` hashes the entry's text, and the others
# say by name that they print what a posting holds rather than what it cost.
AS_WRITTEN = {"id", "position", "at_cost"}


def figures(query: str, answer: dict) -> list[tuple[tuple, dict]]:
    """The rows of `answer` (bea's `data`) as (other cells, amounts by column and currency).

    A query without GROUP BY lists postings, and `split_charges` makes more of them:
    its rows that are alike but for the amounts are added up.
    """
    rows = []
    for row in answer["rows"]:
        cells: list[str] = []
        amounts: dict[str, Decimal] = defaultdict(Decimal)
        for column, cell in zip(answer["columns"], row):
            if column["name"] in AS_WRITTEN:
                continue
            if column["type"] == "Decimal":
                amounts[column["name"]] += Decimal(cell or 0)
            elif column["type"] in {"Amount", "Position", "Inventory"}:
                for lot in cell if isinstance(cell, list) else filter(None, [cell]):
                    units = lot.get("units", lot)
                    amounts[f"{column['name']} {units['currency']}"] += Decimal(units["number"])
            else:
                cells.append(str(cell))
        rows.append((tuple(cells), amounts))
    if not re.search(r"\bGROUP\s+BY\b", query, re.IGNORECASE):
        added: dict[tuple, dict[str, Decimal]] = {}
        for cells, amounts in rows:
            total = added.setdefault(cells, defaultdict(Decimal))
            for name, number in amounts.items():
                total[name] += number
        rows = list(added.items())
    return [
        (cells, {name: f"{number.normalize():f}" for name, number in amounts.items() if number})
        for cells, amounts in rows
    ]


class NoAnswer(Exception):
    """Why a query gave no answer to check."""


def ask(bea: list[str], ledger: Path, query: str, timeout: float) -> dict:
    """The `data` bea answers `query` with."""
    try:
        completed = subprocess.run(
            [*bea, "--file", str(ledger), "--json", "--no-input", "query", query],
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        raise NoAnswer(f"timed out after {timeout:g}s") from None
    if completed.returncode != 0:
        raise NoAnswer(f"bea failed: {bea_error(completed.stderr)}")
    try:
        answer = json.loads(completed.stdout)["data"]
        answer["rows"], answer["columns"]
    except (json.JSONDecodeError, KeyError, TypeError) as exc:
        raise NoAnswer(f"unparsable bea output: {exc}") from None
    return answer


def run_recipe(bea: list[str], recipe: Recipe, timeout: float) -> RecipeResult:
    fixture = REPO_ROOT / recipe.fixture
    if not fixture.is_file():
        return RecipeResult(recipe, False, f"missing fixture: {recipe.fixture}")
    if not recipe.query:
        return RecipeResult(recipe, False, "empty query block")
    try:
        answer = ask(bea, fixture, recipe.query, timeout)
        rows = answer["rows"]
        if not rows:
            return RecipeResult(recipe, False, "zero rows")
        if recipe.rows is not None and len(rows) != recipe.rows:
            return RecipeResult(recipe, False, f"{len(rows)} rows, but its expected shape says {recipe.rows}")
        books = fixture.read_text(encoding="utf-8")
        split = split_charges(books)
        if split != books:
            with tempfile.TemporaryDirectory() as folder:
                ledger = Path(folder) / fixture.name
                ledger.write_text(split, encoding="utf-8")
                again = ask(bea, ledger, recipe.query, timeout)
            for before, after in zip_longest(figures(recipe.query, answer), figures(recipe.query, again)):
                if before != after:
                    return RecipeResult(
                        recipe, False,
                        f"{before} becomes {after} when each charge is two lines, one in euros at a price: "
                        "sum `weight`, and fold a transaction by `id` before counting it",
                    )
    except NoAnswer as problem:
        return RecipeResult(recipe, False, str(problem))
    return RecipeResult(recipe, True, f"{len(rows)} rows")


def bea_error(stderr: str) -> str:
    """First useful line of bea's complaint (its JSON envelope, else raw text)."""
    text = stderr.strip() or "no error detail"
    try:
        message = json.loads(text).get("error", {}).get("message", text)
    except (json.JSONDecodeError, AttributeError):
        message = text
    lines = str(message).splitlines()
    return lines[0] if lines else text.splitlines()[0]


def verify(cookbook: Path, bea: list[str], timeout: float) -> list[RecipeResult]:
    recipes = parse_recipes(cookbook.read_text(encoding="utf-8"))
    if not recipes:
        raise ValueError(f"no cookbook recipes found in {cookbook}")
    return [run_recipe(bea, recipe, timeout) for recipe in recipes]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Execute every BQL cookbook recipe.")
    parser.add_argument("--cookbook", type=Path, default=DEFAULT_COOKBOOK)
    parser.add_argument("--timeout", type=float, default=90.0)
    args = parser.parse_args(argv)
    try:
        results = verify(args.cookbook, find_bea(), args.timeout)
    except (ValueError, FileNotFoundError) as exc:
        print(f"FAIL cookbook: {exc}")
        return 1
    failures = 0
    for result in results:
        status = "OK" if result.ok else "FAIL"
        print(f"{status} {result.recipe.name} ({result.detail}, {result.recipe.fixture})")
        failures += not result.ok
    print(f"{len(results) - failures}/{len(results)} cookbook recipes passed")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())

"""A root's own includes never spend the root-discovery budget (w1/424).

Root discovery read every ledger file near the target, a root's own month
files included, and counted each read against the 128-read search budget. A
ledger kept for eleven years as `20*/*.bean` month files checked clean, yet
every plain `bea add` or `bea import` on it exited 2 with "root discovery is
incomplete". Once that ledger had one error, `check --json`, `list`, `query`
and `report` replaced it with the same refusal, telling a read that nothing
was written and to use `--into`. A file the root loads itself cannot be its
includer, and a read's root hint is an extra line, never the answer.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from beancount import loader

from bea_engine.ledger import write
from tests.report_helpers import bea

YEARS = range(2015, 2026)  # 132 month files, more than the 128-read budget
MAIN = """option "operating_currency" "USD"
2010-01-01 open Assets:Cash USD
2010-01-01 open Expenses:Food USD
include "20*/*.bean"
"""
TYPO = '2026-03-05 * "typo"\n  Expenses:Fod  10 USD\n  Assets:Cash\n'


@pytest.fixture
def books(tmp_path: Path) -> Path:
    books = tmp_path / "books"
    (books / ".git").mkdir(parents=True)
    (books / "main.bean").write_text(MAIN)
    for year in YEARS:
        (books / str(year)).mkdir()
        for month in range(1, 13):
            (books / str(year) / f"{month:02d}.bean").write_text(
                f'{year}-{month:02d}-05 * "Grocer"\n  Expenses:Food  10 USD\n  Assets:Cash\n'
            )
    assert len(list(books.glob("20*/*.bean"))) > write._INCLUDER_READS
    assert not loader.load_file(str(books / "main.bean"))[1]
    return books


def _add(books: Path, file: Path, date: str) -> tuple[int, dict[str, object]]:
    args = ["--json", "--no-input", "--offline", "--file", str(file), "add", "transaction", "Lunch"]
    args += ["--date", date, "-p", "Expenses:Food 12.00 USD", "-p", "Assets:Cash"]
    result = bea(args, books)
    return result.returncode, json.loads(result.stdout or result.stderr)


def test_plain_write_lands_in_a_root_with_more_month_files_than_the_budget(books: Path) -> None:
    main = books / "main.bean"

    code, answer = _add(books, main, "2026-02-01")

    assert code == 0, answer
    assert answer["data"]["written"] == 1  # type: ignore[index]
    assert main.read_text().count('"Lunch"') == 1
    assert not loader.load_file(str(main))[1]


def test_a_month_file_still_writes_through_its_root(books: Path) -> None:
    month = books / "2025" / "12.bean"

    code, answer = _add(books, month, "2025-12-20")

    assert code == 0, answer
    assert answer["target"] == {"file": str(books / "main.bean"), "into": str(month)}
    assert month.read_text().count('"Lunch"') == 1
    assert not loader.load_file(str(books / "main.bean"))[1]


@pytest.mark.parametrize(
    "command",
    [["check"], ["list", "transaction", "-l", "1"], ["query", "SELECT sum(position)"]],
    ids=["check", "list", "query"],
)
def test_a_failing_read_reports_the_ledger_error(books: Path, command: list[str]) -> None:
    with (books / "2025" / "12.bean").open("a") as month:
        month.write(TYPO)

    result = bea(["--json", "--no-input", "--offline", "--file", str(books / "main.bean"), *command], books)

    assert result.returncode == 1, result.stdout + result.stderr
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "validation"
    details = "\n".join(error["details"])
    assert f"{books / '2025' / '12.bean'}:4" in details and "Expenses:Fod" in details
    assert "discovery" not in result.stderr and "Nothing was written" not in result.stderr

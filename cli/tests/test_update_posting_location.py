"""The location `bea query` prints for a posting names its transaction (w1/392).

An agent that finds its review queue with BQL gets each posting's own line,
`main.bean:10:` for the `Expenses:Uncategorized` leg. `bea update` resolved
only the header line: the posting's line was refused with "the line holds no
transaction of this ledger", and the trailing-colon spelling fell through to
the import-id lookup. Each test drives the real `bea` command.
"""

from __future__ import annotations

import csv
import io
import json
import re
from pathlib import Path

import pytest

from tests.report_helpers import bea

LEDGER = """\
option "operating_currency" "USD"
2026-08-01 open Assets:Checking USD
2026-08-01 open Expenses:Dining
2026-08-01 open Expenses:Uncategorized

2026-08-04 ! "Unknown Shop" "mystery"
  bank_id: "TX-3"
  import-id: "bank:TX-3"
  Assets:Checking          -9.99 USD
  Expenses:Uncategorized    9.99 USD
; reviewed later

2026-08-05 * "Cafe"
  Assets:Checking  -3.00 USD
  Expenses:Dining   3.00 USD
"""
# Aligned where `bea format` puts it (w1/391); only the account matters here.
RETARGETED = re.compile(r"^\+  Expenses:Dining +9\.99 USD$", re.MULTILINE)


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    file = tmp_path / "main.bean"
    file.write_text(LEDGER)
    return file


def _queue_location(tmp_path: Path) -> str:
    """The review-queue leg's location, as `bea query` prints it."""
    completed = bea(
        [
            "--no-input",
            "--file",
            "main.bean",
            "query",
            "--format",
            "csv",
            "SELECT location WHERE account = 'Expenses:Uncategorized'",
        ],
        tmp_path,
    )
    assert completed.returncode == 0, completed.stderr
    [row] = list(csv.DictReader(io.StringIO(completed.stdout)))
    location = row["location"].strip()
    assert location.endswith("main.bean:10:"), location
    return location


def _update(tmp_path: Path, *args: str, json_output: bool = False) -> tuple[int, str, str]:
    flags = ["--json"] if json_output else []
    completed = bea([*flags, "--no-input", "--offline", "--file", "main.bean", "update", *args], tmp_path)
    return completed.returncode, completed.stdout, completed.stderr


@pytest.mark.parametrize("spelling", ["as printed", "without the colon", "metadata line", "other posting"])
def test_a_posting_location_previews_its_transaction(tmp_path: Path, ledger: Path, spelling: str) -> None:
    printed = _queue_location(tmp_path)
    location = {
        "as printed": printed,
        "without the colon": printed.removesuffix(":"),
        "metadata line": printed.replace(":10:", ":7"),
        "other posting": printed.replace(":10:", ":9:"),
    }[spelling]
    before = ledger.read_bytes()

    code, out, err = _update(tmp_path, "transaction", "--id", location, "-a", "Expenses:Dining")

    assert code == 0, err
    assert RETARGETED.search(out), out
    assert ledger.read_bytes() == before


@pytest.mark.parametrize("trailing_colon", [True, False], ids=["as printed", "without the colon"])
def test_a_batch_row_takes_a_posting_location(tmp_path: Path, ledger: Path, trailing_colon: bool) -> None:
    location = _queue_location(tmp_path)
    if not trailing_colon:
        location = location.removesuffix(":")
    (tmp_path / "q.csv").write_text(f"id,account,flag\n{location},Expenses:Dining,*\n")

    code, out, err = _update(tmp_path, "transactions", "--from", "q.csv", json_output=True)

    assert code == 0, err
    data = json.loads(out)["data"]
    assert [row["status"] for row in data["rows"]] == ["ok"]
    assert data["rejected"] == 0
    assert RETARGETED.search(data["diff"]), data["diff"]


@pytest.mark.parametrize("form", ["single", "batch"])
def test_apply_rewrites_the_transaction_a_posting_location_names(tmp_path: Path, ledger: Path, form: str) -> None:
    location = _queue_location(tmp_path)
    (tmp_path / "q.csv").write_text(f"id,account,flag\n{location},Expenses:Dining,*\n")
    args = {
        "single": ["transaction", "--id", location, "-a", "Expenses:Dining", "--flag", "*"],
        "batch": ["transactions", "--from", "q.csv"],
    }[form]

    code, _, err = _update(tmp_path, *args, "--apply")

    assert code == 0, err
    written = ledger.read_text().split("\n")
    expected = LEDGER.replace('! "Unknown Shop"', '* "Unknown Shop"').split("\n")
    assert re.fullmatch(r"  Expenses:Dining +9\.99 USD", written[9]), written[9]
    assert written[:9] + written[10:] == expected[:9] + expected[10:]


@pytest.mark.parametrize(("line", "what"), [(11, "comment"), (12, "blank line"), (3, "open directive")])
def test_a_line_on_no_transaction_is_still_refused(tmp_path: Path, ledger: Path, line: int, what: str) -> None:
    before = ledger.read_bytes()

    code, _, err = _update(tmp_path, "transaction", "--id", f"main.bean:{line}", "-a", "Expenses:Dining")

    assert code == 2, what
    assert f"No transaction at main.bean:{line}; the line holds no transaction of this ledger." in err
    assert ledger.read_bytes() == before


def test_a_batch_row_on_no_transaction_is_still_rejected(tmp_path: Path, ledger: Path) -> None:
    (tmp_path / "q.csv").write_text("id,account\nmain.bean:11,Expenses:Dining\n")
    before = ledger.read_bytes()

    code, out, err = _update(tmp_path, "transactions", "--from", "q.csv", json_output=True)

    assert code == 0, err
    [row] = json.loads(out)["data"]["rows"]
    assert row["status"] == "rejected"
    assert "No transaction at main.bean:11; the line holds no transaction" in row["reason"]
    assert ledger.read_bytes() == before

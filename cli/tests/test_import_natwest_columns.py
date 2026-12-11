"""`bea import` reads a NatWest/RBS export as its bank wrote it (w1/577).

NatWest, RBS and Ulster Bank head their money `Value`, which no synonym
claimed, so the header row was refused. Every text cell also starts with
`'`, the guard that keeps a spreadsheet from reading it as a number or
formula; mapped by hand, each narration kept it, and a rule anchored at the
start of the text never matched. The fixture is synthetic rows under
NatWest's statement header: a blank line before and after it, a space after
each comma, a trailing comma on every row, CRLF line ends.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from cli.csv_mapper import infer_mapping
from tests.test_import_source_facts import _bea, _written

NATWEST = Path(__file__).parent / "fixtures" / "natwest.csv"
HEADER = ["Date", "Type", "Description", "Value", "Balance", "Account Name", "Account Number"]
SPEC = "date=Date,amount=Value,narration=Description"
ROWS = [
    ("2026-01-15", "4271 14JAN26 , EXAMPLE STORES 0001 , LONDON GB", "-12.50 GBP", "unmatched"),
    ("2026-01-16", "EXAMPLE EMPLOYER LTD , SALARY", "1500.00 GBP", "unmatched"),
    ("2026-01-20", "EXAMPLE ENERGY", "-45.00 GBP", "^EXAMPLE ENERGY"),
    ("2026-01-21", "4271 20JAN26 , MCDONALD'S 0002 , LONDON GB", "-6.20 GBP", "unmatched"),
]
#: What `bea import --csv SPEC --apply` wrote for the fixture before w1/577:
#: each narration with the guard, and an id hashed from that text.
GUARDED_ENTRIES = """
2026-01-15 ! "'4271 14JAN26 , EXAMPLE STORES 0001 , LONDON GB"
  import-id: "csv:sha256:662a99de82df1648"
  Assets:Checking           -12.50 GBP
  Expenses:Uncategorized     12.50 GBP

2026-01-16 ! "'EXAMPLE EMPLOYER LTD , SALARY"
  import-id: "csv:sha256:0cd1cbfd1a0d93dd"
  Assets:Checking          1500.00 GBP
  Expenses:Uncategorized  -1500.00 GBP

2026-01-20 ! "'EXAMPLE ENERGY"
  import-id: "csv:sha256:b6e0a8cbe08685cb"
  Assets:Checking           -45.00 GBP
  Expenses:Uncategorized     45.00 GBP

2026-01-21 ! "'4271 20JAN26 , MCDONALD'S 0002 , LONDON GB"
  import-id: "csv:sha256:0e2458cc87ba7edf"
  Assets:Checking            -6.20 GBP
  Expenses:Uncategorized      6.20 GBP
"""


def _book(tmp_path: Path, *lines: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(
        'option "operating_currency" "GBP"\n'
        "2026-01-01 open Assets:Checking GBP\n"
        "2026-01-01 open Expenses:Uncategorized\n"
        "2026-01-01 open Expenses:Utilities\n" + "".join(lines)
    )
    shutil.copy(NATWEST, tmp_path / NATWEST.name)
    (tmp_path / "rules.toml").write_text('[[rule]]\nmatch = "^EXAMPLE ENERGY"\naccount = "Expenses:Utilities"\n')
    return ledger


def _import(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return _bea(tmp_path, "import", NATWEST.name, "--account", "Assets:Checking", "--rules", "rules.toml", *args)


def test_the_natwest_header_maps_value_as_the_amount() -> None:
    inferred = infer_mapping(HEADER)

    assert inferred is not None
    assert inferred.spec == SPEC
    assert inferred.ambiguities == []


@pytest.mark.parametrize("order", [["Amount", "Value"], ["Value", "Amount"]])
def test_value_claims_the_amount_only_when_no_other_column_does(order: list[str]) -> None:
    inferred = infer_mapping(["Date", "Description", *order])

    assert inferred is not None
    assert inferred.spec == "date=Date,amount=Amount,narration=Description"
    assert inferred.ambiguities == []


@pytest.mark.parametrize("mapping", [[], ["--csv", "auto"], ["--csv", SPEC]])
def test_a_natwest_export_reads_its_text_without_the_guard(tmp_path: Path, mapping: list[str]) -> None:
    _book(tmp_path)

    result = _import(tmp_path, *mapping)

    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)["data"]
    if mapping != ["--csv", SPEC]:
        assert f"--csv {SPEC} --date-format %d/%m/%Y." in " ".join(payload["notes"])
    rows = payload["rows"]
    assert [(row["date"], row["narration"], row["amount"], row["rule"]) for row in rows] == ROWS
    assert [row["status"] for row in rows] == ["new"] * 4
    assert rows[2]["accounts"] == ["Assets:Checking", "Expenses:Utilities"]


def test_the_written_entries_carry_no_guard_and_the_anchored_rule_books_its_row(tmp_path: Path) -> None:
    ledger = _book(tmp_path)

    assert _written(_import(tmp_path, "--apply")) == 4

    text = ledger.read_text()
    energy = next(block for block in text.split("\n\n") if block.startswith("2026-01-20 "))
    assert energy.startswith('2026-01-20 * "EXAMPLE ENERGY"\n')
    assert "Expenses:Utilities" in energy
    assert '2026-01-21 ! "4271 20JAN26 , MCDONALD\'S 0002 , LONDON GB"' in text
    assert "\"'" not in text


def test_an_apostrophe_that_is_no_leading_guard_stays_as_written(tmp_path: Path) -> None:
    _book(tmp_path)
    (tmp_path / "bank.csv").write_text(
        "Date,Payer,Payee,Description,Amount\n"
        "2026-01-15,,'Example Diner,McDonald's,-6.20\n"
        "2026-01-16,'Example Employer,Example Holder,'Salary,1500.00\n"
        "2026-01-17,,O'Brien Hardware,''Twas Cafe,-9.00\n"
    )

    result = _bea(
        tmp_path,
        "import",
        "bank.csv",
        "--account",
        "Assets:Checking",
        "--csv",
        "date=Date,amount=Amount,payer=Payer,payee=Payee,narration=Description",
    )

    assert result.returncode == 0, result.stderr
    rows = json.loads(result.stdout)["data"]["rows"]
    assert [(row["payee"], row["narration"]) for row in rows] == [
        ("Example Diner", "McDonald's"),
        ("Example Employer", "Salary"),
        ("O'Brien Hardware", "'Twas Cafe"),
    ]


def test_a_reimport_over_entries_written_with_the_guard_asks_before_booking_them_again(tmp_path: Path) -> None:
    ledger = _book(tmp_path, GUARDED_ENTRIES)
    before = ledger.read_bytes()

    preview = _import(tmp_path)

    assert preview.returncode == 0, preview.stderr
    rows = json.loads(preview.stdout)["data"]["rows"]
    assert [row["status"] for row in rows] == ["possible_duplicate"] * 4
    assert rows[2]["reason"] == "Date, narration and source amount match; neither has a bank ID."
    review = _import(tmp_path, "--apply")
    assert review.returncode == 4, review.stdout
    assert "--duplicates" in json.loads(review.stderr)["error"]["message"]
    assert _written(_import(tmp_path, "--duplicates", "skip", "--apply")) == 0
    assert ledger.read_bytes() == before

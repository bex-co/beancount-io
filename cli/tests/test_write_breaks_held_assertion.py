"""A write that breaks an assertion that held names what moved it (w1/456).

The refusal was right, but every write path was told how to write a new
assertion: "For a statement closing balance, use the following day's date"
and "Correct missing transactions or edit that assertion; adding another
balance would duplicate it". A coding agent following that edits a reconciled
statement balance to make room for a transaction more likely duplicated or
misdated. The refusal now says the assertion held before this write, names
the entries the write adds or rewrites that move its account before it, and
offers the two remedies that keep the books reconciled.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

LEDGER = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Savings USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening-Balances USD
2026-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Equity:Opening-Balances
2026-01-10 * "Lunch"
  Expenses:Food  7.00 USD
  Assets:Savings
2026-02-01 balance Assets:Checking 1000.00 USD
"""

PARENT = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Bank:Checking USD
2026-01-01 open Assets:Bank:Savings USD
2026-01-01 open Equity:Opening-Balances USD
2026-01-02 * "Opening"
  Assets:Bank:Checking  1000.00 USD
  Equity:Opening-Balances
2026-02-01 balance Assets:Bank 1000.00 USD
"""

COFFEE = ["add", "transaction", "Coffee", "-p", "Expenses:Food 5.00 USD", "-p", "Assets:Checking"]
DATE_HINT = "For a statement closing balance, use the following day's date."
DUPLICATE_HINT = "adding another balance would duplicate it"


def _books(tmp_path: Path, text: str = LEDGER) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    return ledger


def _flat(output: str) -> str:
    return " ".join(output.split())


def _refused(ledger: Path, *args: str) -> str:
    before = ledger.read_bytes()
    result = runner.invoke(app, ["--file", str(ledger), *args])
    assert result.exit_code == 1, result.output
    assert ledger.read_bytes() == before
    return _flat(result.output)


def _remedy(pronoun: str = "it", verb: str = "is", change: str = "it", target: str = "it") -> str:
    return (
        f"If {pronoun} {verb} already recorded, leave {change} out; "
        f"if {pronoun} happened after that statement, date {target} 2026-02-01 or later."
    )


def test_a_backdated_transaction_is_named_as_what_moves_the_assertion(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    flat = _refused(ledger, *COFFEE, "--date", "2026-01-20")
    assert f"{ledger}:12: Balance failed for 'Assets:Checking'" in flat
    assert (
        f"The existing assertion at {ledger}:12 held at 1000.00 USD before this write; the proposed transaction "
        f'"Coffee" dated 2026-01-20 moves Assets:Checking by -5.00 USD before it. {_remedy()}'
    ) in flat
    assert DATE_HINT not in flat
    assert DUPLICATE_HINT not in flat
    assert "edit that assertion" not in flat


def test_the_json_refusal_carries_the_same_hint(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    result = runner.invoke(app, ["--json", "--file", str(ledger), *COFFEE, "--date", "2026-01-20"])
    assert result.exit_code == 1, result.output
    details = json.loads(result.output)["error"]["details"]
    assert details == [
        f"{ledger}:12: Balance failed for 'Assets:Checking': expected 1000.00 USD != accumulated 995.00 USD "
        "(5.00 too little)",
        f"The existing assertion at {ledger}:12 held at 1000.00 USD before this write; the proposed transaction "
        f'"Coffee" dated 2026-01-20 moves Assets:Checking by -5.00 USD before it. {_remedy()}',
    ]


def test_the_assertion_day_itself_writes(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    result = runner.invoke(app, ["--file", str(ledger), *COFFEE, "--date", "2026-02-01"])
    assert result.exit_code == 0, result.output
    assert '2026-02-01 * "Coffee"' in ledger.read_text()


def test_a_bulk_append_names_only_the_rows_before_the_assertion(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    rows = [
        {"date": day, "narration": name, "postings": [{"account": "Expenses:Food", "amount": f"{amount} USD"}]}
        for day, name, amount in (("2026-01-20", "Coffee", "5.00"), ("2026-01-21", "Tea", "3.00"))
    ]
    rows.append(
        {"date": "2026-02-03", "narration": "Late", "postings": [{"account": "Expenses:Food", "amount": "2 USD"}]}
    )
    for row in rows:
        row["postings"].append({"account": "Assets:Checking"})
    source = tmp_path / "rows.json"
    source.write_text(json.dumps(rows))

    flat = _refused(ledger, "add", "transactions", "--from", str(source))
    assert (
        f"The existing assertion at {ledger}:12 held at 1000.00 USD before this write; 2 entries this write adds "
        'or changes move Assets:Checking by -8.00 USD before it: the proposed transaction "Coffee" dated '
        '2026-01-20 (-5.00 USD); the proposed transaction "Tea" dated 2026-01-21 (-3.00 USD). '
        f"{_remedy('they', 'are', 'them', 'them')}"
    ) in flat
    assert '"Late"' not in flat
    assert DATE_HINT not in flat
    assert DUPLICATE_HINT not in flat


def test_an_import_names_the_row_it_would_write(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    export = tmp_path / "bank.csv"
    export.write_text("Date,Amount,Description\n2026-01-20,-5.00,Coffee\n")

    flat = _refused(
        ledger,
        "import",
        str(export),
        "--csv",
        "auto",
        "--account",
        "Assets:Checking",
        "--default-account",
        "Expenses:Food",
        "--apply",
    )
    assert "Import would leave the ledger invalid" in flat
    assert (
        f'held at 1000.00 USD before this write; the proposed transaction "Coffee" dated 2026-01-20 moves '
        f"Assets:Checking by -5.00 USD before it. {_remedy()}"
    ) in flat
    assert DATE_HINT not in flat
    assert DUPLICATE_HINT not in flat


def test_an_update_names_the_transaction_it_rewrites(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    flat = _refused(
        ledger, "update", "transaction", "--id", f"{ledger}:9", "--account", "Assets:Savings=Assets:Checking", "--apply"
    )
    assert (
        f"The existing assertion at {ledger}:12 held at 1000.00 USD before this write; the transaction rewritten "
        f'at {ledger}:9 "Lunch" dated 2026-01-10 moves Assets:Checking by -7.00 USD before it. '
        f"{_remedy(change='the change')}"
    ) in flat
    assert DATE_HINT not in flat
    assert DUPLICATE_HINT not in flat


def test_a_batch_update_names_the_row_it_rewrites(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    mapping = tmp_path / "rows.json"
    mapping.write_text(json.dumps([{"id": f"{ledger}:9", "account": "Assets:Savings=Assets:Checking"}]))

    result = runner.invoke(app, ["--file", str(ledger), "update", "transactions", "--from", str(mapping), "--apply"])
    assert result.exit_code == 1, result.output
    assert ledger.read_text() == LEDGER
    flat = _flat(result.output)
    assert (
        f'the transaction rewritten at {ledger}:9 "Lunch" dated 2026-01-10 moves Assets:Checking by -7.00 USD' in flat
    )
    assert DUPLICATE_HINT not in flat


def test_an_update_moving_a_leg_off_the_account_says_the_assertion_held(tmp_path: Path) -> None:
    # The rewritten entry no longer posts to the account, so there is no
    # proposed entry to name; the assertion still held before the write.
    ledger = _books(tmp_path)
    flat = _refused(
        ledger,
        "update",
        "transaction",
        "--id",
        f"{ledger}:6",
        "--account",
        "Assets:Checking=Assets:Savings",
        "--apply",
    )
    assert (
        f"The existing assertion at {ledger}:12 held at 1000.00 USD before this write; the write changes what "
        "Assets:Checking holds before 2026-02-01. Review what it changes there rather than editing that assertion."
    ) in flat
    assert DUPLICATE_HINT not in flat


def test_a_childs_pad_is_named_as_what_moves_the_parent_assertion(tmp_path: Path) -> None:
    ledger = _books(tmp_path, PARENT)
    flat = _refused(
        ledger,
        *("add", "balance", "--date", "2026-01-15", "-a", "Assets:Bank:Savings", "--amount", "200.00 USD"),
        *("--pad-from", "Equity:Opening-Balances"),
    )
    assert f"{ledger}:9: Balance failed for 'Assets:Bank'" in flat
    assert (
        f"The existing assertion at {ledger}:9 held at 1000.00 USD before this write; the proposed pad of "
        "Assets:Bank:Savings from Equity:Opening-Balances dated 2026-01-14 moves Assets:Bank by +200.00 USD "
        f"before it. {_remedy()}"
    ) in flat
    assert DATE_HINT not in flat
    assert DUPLICATE_HINT not in flat


def test_a_pad_of_the_asserted_account_keeps_the_assertion_advice(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    flat = _refused(
        ledger,
        *("add", "balance", "--date", "2026-01-15", "-a", "Assets:Checking", "--amount", "1200.00 USD"),
        *("--pad-from", "Equity:Opening-Balances"),
    )
    assert DATE_HINT in flat
    assert (
        f"Review transactions against the existing assertion at {ledger}:12. "
        f"Correct missing transactions or edit that assertion; {DUPLICATE_HINT}."
    ) in flat
    assert "before this write" not in flat


@pytest.mark.parametrize("asserted", ["1200.00", "990.00"], ids=["new-assertion", "already-failing"])
def test_an_assertion_that_did_not_hold_keeps_its_advice(tmp_path: Path, asserted: str) -> None:
    if asserted == "990.00":
        # Failing before the write: w5/396's wording for books already broken.
        ledger = _books(tmp_path, LEDGER.replace("Checking 1000.00 USD\n", f"Checking {asserted} USD\n"))
        flat = _refused(ledger, *COFFEE, "--date", "2026-01-20")
        assert f"Review transactions against the existing assertion at {ledger}:12." in flat
    else:
        ledger = _books(tmp_path)
        flat = _refused(
            ledger, "add", "balance", "--date", "2026-01-15", "-a", "Assets:Checking", "--amount", f"{asserted} USD"
        )
        assert "Proposed append (not written): Balance failed" in flat
        assert DATE_HINT in flat
    assert "before this write" not in flat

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

from bea_engine import protocol
from bea_engine.ledger import checks
from bea_engine.ledger import write as ledger_write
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

# The payroll's 500.00 leg already sat beside a 2500.00 leg on the account (w1/464).
PAYROLL = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Income:Salary USD
2026-01-01 open Expenses:Uncategorized USD
2026-01-01 open Equity:Opening-Balances USD
2026-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Equity:Opening-Balances
2026-01-15 ! "Employer" "Payroll"
  Income:Salary  -3000.00 USD
  Assets:Checking  2500.00 USD
  Expenses:Uncategorized  500.00 USD
2026-02-01 balance Assets:Checking 3500.00 USD
"""

SPLIT = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Rent USD
2026-01-01 open Equity:Opening-Balances USD
2026-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Equity:Opening-Balances
2026-01-10 * "Split"
  Expenses:Food  60.00 USD
  Expenses:Rent  40.00 USD
  Assets:Checking  -100.00 USD
2026-02-01 balance Assets:Checking 900.00 USD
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


def _rewrite_remedy(retarget: bool = True) -> str:
    # `bea update` cannot re-date an entry, so a rewrite is never told to (w1/464).
    return (
        "Leave the change out, or retarget the leg to an account outside Assets:Checking."
        if retarget
        else "Leave the change out."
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
        f"{_rewrite_remedy()}"
    ) in flat
    assert "date it" not in flat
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
        f'the transaction rewritten at {ledger}:9 "Lunch" dated 2026-01-10 moves Assets:Checking by -7.00 USD '
        f"before it. {_rewrite_remedy()}"
    ) in flat
    assert DUPLICATE_HINT not in flat


def test_an_update_moving_a_leg_off_the_account_names_what_it_takes_off(tmp_path: Path) -> None:
    # The rewritten entry no longer posts to the account: the change is the
    # leg it took off, and with no leg left there is nothing to retarget out
    # of the account (w1/464).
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
    assert f"{ledger}:12: Balance failed for 'Assets:Checking'" in flat
    assert "(1000.00 too little)" in flat
    assert (
        f"The existing assertion at {ledger}:12 held at 1000.00 USD before this write; the transaction rewritten "
        f'at {ledger}:6 "Opening" dated 2026-01-02 moves Assets:Checking by -1000.00 USD before it. '
        f"{_rewrite_remedy(retarget=False)}"
    ) in flat
    assert DUPLICATE_HINT not in flat


def test_an_update_to_an_entry_already_on_the_account_names_only_the_change(tmp_path: Path) -> None:
    # The payroll posted 2500.00 to the account before the edit; the
    # assertion counted it, so only the retargeted 500.00 leg moves it.
    ledger = _books(tmp_path, PAYROLL)
    flat = _refused(
        ledger,
        *("update", "transaction", "--id", f"{ledger}:9", "--account", "Expenses:Uncategorized=Assets:Checking"),
        "--apply",
    )
    assert "expected 3500.00 USD != accumulated 4000.00 USD (500.00 too much)" in flat
    assert (
        f"The existing assertion at {ledger}:13 held at 3500.00 USD before this write; the transaction rewritten "
        f'at {ledger}:9 "Employer" "Payroll" dated 2026-01-15 moves Assets:Checking by +500.00 USD before it. '
        f"{_rewrite_remedy()}"
    ) in flat
    assert "+3000.00" not in flat
    assert "date it" not in flat


def test_the_json_update_refusal_names_only_the_change(tmp_path: Path) -> None:
    ledger = _books(tmp_path, PAYROLL)
    result = runner.invoke(
        app,
        [
            *("--json", "--file", str(ledger), "update", "transaction", "--id", f"{ledger}:9"),
            *("--account", "Expenses:Uncategorized=Assets:Checking", "--apply"),
        ],
    )
    assert result.exit_code == 1, result.output
    assert ledger.read_text() == PAYROLL
    assert json.loads(result.output)["error"]["details"] == [
        f"{ledger}:13: Balance failed for 'Assets:Checking': expected 3500.00 USD != accumulated 4000.00 USD "
        "(500.00 too much)",
        f"The existing assertion at {ledger}:13 held at 3500.00 USD before this write; the transaction rewritten "
        f'at {ledger}:9 "Employer" "Payroll" dated 2026-01-15 moves Assets:Checking by +500.00 USD before it. '
        f"{_rewrite_remedy()}",
    ]


def test_a_json_batch_update_names_only_the_change(tmp_path: Path) -> None:
    ledger = _books(tmp_path, PAYROLL)
    mapping = tmp_path / "rows.json"
    mapping.write_text(json.dumps([{"id": f"{ledger}:9", "account": "Expenses:Uncategorized=Assets:Checking"}]))

    result = runner.invoke(
        app, ["--json", "--file", str(ledger), "update", "transactions", "--from", str(mapping), "--apply"]
    )
    assert result.exit_code == 1, result.output
    assert ledger.read_text() == PAYROLL
    error = json.loads(result.output)["error"]
    hint = (
        f"The existing assertion at {ledger}:13 held at 3500.00 USD before this write; the transaction rewritten "
        f'at {ledger}:9 "Employer" "Payroll" dated 2026-01-15 moves Assets:Checking by +500.00 USD before it. '
        f"{_rewrite_remedy()}"
    )
    assert hint in error["details"]
    assert hint in error["result"]["rows"][0]["details"]


def test_a_retarget_within_a_split_names_the_leg_it_moves(tmp_path: Path) -> None:
    # Checking paid -100.00 before the edit; the Rent leg retargeted onto it
    # leaves -60.00, so the edit moves it by +40.00, not by -60.00.
    ledger = _books(tmp_path, SPLIT)
    flat = _refused(
        ledger,
        *("update", "transaction", "--id", f"{ledger}:9", "--account", "Expenses:Rent=Assets:Checking", "--apply"),
    )
    assert "(40.00 too much)" in flat
    assert (
        f'the transaction rewritten at {ledger}:9 "Split" dated 2026-01-10 moves Assets:Checking by +40.00 USD '
        f"before it. {_rewrite_remedy()}"
    ) in flat


def test_a_rewrite_is_paired_with_its_entry_after_lines_move(tmp_path: Path) -> None:
    # One rewrite of the file deletes a line above another, as a batch that
    # collapses a two-line narration does: each is compared with the entry
    # it replaces, and the one whose change leaves the account alone is not
    # named. The assertion sits above both, so its own line stays put.
    assertion = "2026-02-01 balance Assets:Checking 3500.00 USD\n"
    text = PAYROLL.replace(assertion, "").replace('* "Opening"\n', '* "Opening\nbalance"\n')
    ledger = _books(tmp_path, text.replace("2026-01-02 *", assertion + "2026-01-02 *"))
    candidate_text = (
        ledger.read_text()
        .replace('"Opening\nbalance"\n', '"Opening"\n')
        .replace("Expenses:Uncategorized  500.00", "Assets:Checking  500.00")
    )
    with ledger_write.candidate_file(ledger, candidate_text) as candidate:
        with pytest.raises(protocol.LedgerError) as raised:
            checks.validate_candidate(candidate, ledger)
    hints = [line for line in raised.value.details if line.startswith("The existing assertion")]
    assert hints == [
        f"The existing assertion at {ledger}:6 held at 3500.00 USD before this write; the transaction rewritten "
        f'at {ledger}:10 "Employer" "Payroll" dated 2026-01-15 moves Assets:Checking by +500.00 USD before it. '
        f"{_rewrite_remedy()}"
    ]


# The payroll's narration runs over two lines above the assertion (w1/465). A
# refused change wrote nothing, so the lines named are those of the file as it is.
WRAPPED = PAYROLL.replace('"Payroll"\n', '"Payroll\nfor January"\n')
WRAPPED_HINT = (
    "The existing assertion at {ledger}:14 held at 3500.00 USD before this write; the transaction rewritten "
    'at {ledger}:9 "Employer" "Payroll" dated 2026-01-15 moves Assets:Checking by +500.00 USD before it. '
    + _rewrite_remedy()
)


def test_an_update_collapsing_a_narration_keeps_the_assertion_below_it_written(tmp_path: Path) -> None:
    # Collapsing the narration moves the assertion from line 14 up to 13.
    # Line 13 of the file as it stood is a posting, so the assertion was
    # taken for one a plugin made, and the refusal had no hint or remedy.
    ledger = _books(tmp_path, WRAPPED)
    flat = _refused(
        ledger,
        *("update", "transaction", "--id", f"{ledger}:9", "--narration", "Payroll"),
        *("--account", "Expenses:Uncategorized=Assets:Checking", "--apply"),
    )
    assert f"{ledger}:14: Balance failed for 'Assets:Checking'" in flat
    assert WRAPPED_HINT.format(ledger=ledger) in flat
    assert "plugin" not in flat


def test_a_json_batch_update_collapsing_a_narration_keeps_the_assertion_below_it_written(tmp_path: Path) -> None:
    ledger = _books(tmp_path, WRAPPED)
    mapping = tmp_path / "rows.json"
    row = {"id": f"{ledger}:9", "narration": "Payroll", "account": "Expenses:Uncategorized=Assets:Checking"}
    mapping.write_text(json.dumps([row]))

    result = runner.invoke(
        app, ["--json", "--file", str(ledger), "update", "transactions", "--from", str(mapping), "--apply"]
    )
    assert result.exit_code == 1, result.output
    assert ledger.read_text() == WRAPPED
    error = json.loads(result.output)["error"]
    hint = WRAPPED_HINT.format(ledger=ledger)
    assert hint in error["details"]
    assert hint in error["result"]["rows"][0]["details"]
    assert not any("plugin" in line for line in error["details"])


def test_a_rewrite_growing_an_entry_keeps_the_assertion_below_it_written(tmp_path: Path) -> None:
    # `bea update` only drops lines, but a rewrite that adds one moves the
    # assertion down onto the number of a line that, as the file stood,
    # dated another entry: it is still the assertion written there.
    later = '2026-03-01 * "Later"\n  Assets:Checking  1.00 USD\n  Equity:Opening-Balances\n'
    ledger = _books(tmp_path, PAYROLL + later)
    candidate_text = WRAPPED.replace("Expenses:Uncategorized  500.00", "Assets:Checking  500.00") + later
    with ledger_write.candidate_file(ledger, candidate_text) as candidate:
        with pytest.raises(protocol.LedgerError) as raised:
            checks.validate_candidate(candidate, ledger)
    details = [_flat(line) for line in raised.value.details]
    assert f"{ledger}:14: Balance failed for 'Assets:Checking'" in details[0]
    assert [line for line in details if line.startswith("The existing assertion")] == [
        f"The existing assertion at {ledger}:14 held at 3500.00 USD before this write; the transaction rewritten "
        f'at {ledger}:9 "Employer" "Payroll for January" dated 2026-01-15 moves Assets:Checking by +500.00 USD '
        f"before it. {_rewrite_remedy()}"
    ]
    assert not any("plugin" in line for line in details)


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

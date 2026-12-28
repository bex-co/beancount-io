"""A closing balance beside lots at cost is told its day, not to record the day's own purchase again (w1/728).

The gap between w1/339 and w1/557: `add balance` first asked whether lots at
cost stop the pad, and never looked at the assertion day's postings. With 10
ACME held, 5 bought on a statement's last day and `15 ACME` asserted on it, the
answer was to record "the 5 ACME missing from the books". Following it left 20
ACME with every check green. No flag makes Beancount pad beside a lot, so the
answer offers no `--force`, and neither do `bea import` and raw appended text.
"""

from __future__ import annotations

import json
import re
import shlex
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol
from bea_engine.ledger import appending
from cli.main import app
from tests.test_import_balance_pad_flips_debt_sign import UNUSED, _import, _run, runner

OPENS = """option "operating_currency" "USD"
2025-01-01 open Assets:Stock
2025-01-01 open Assets:Stock:Fund
2025-01-01 open Assets:Other
2025-01-01 open Assets:Cash
2025-01-01 open Income:Gains
2025-01-01 open Equity:Opening
"""
FIRST = '2025-06-01 * "First lot"\n  Assets:Stock  10 ACME {5.00 USD}\n  Assets:Cash\n'
SECOND = '2026-01-31 * "Second lot"\n  Assets:Stock  5 ACME {6.00 USD}\n  Assets:Cash\n'
HELD = OPENS + FIRST
BOOKS = HELD + SECOND
SALE = '2026-01-31 * "Sale"\n  Assets:Stock  -3 ACME {} @ 7.00 USD\n  Assets:Cash  21.00 USD\n  Income:Gains\n'
SPLIT = '2026-01-31 * "Split"\n  Assets:Stock  -10 ACME {}\n  Assets:Stock  20 ACME {2.50 USD, 2025-06-01}\n'
DIVIDEND = '2026-01-31 * "Reinvested"\n  Assets:Stock  0.5 ACME {6.00 USD}\n  Income:Gains\n'
TRANSFER = '2026-01-31 * "Transfer"\n  Assets:Stock  -4 ACME {}\n  Assets:Other  4 ACME {5.00 USD, 2025-06-01}\n'
CASH = '2025-06-03 * "Cash"\n  Assets:Stock  50.00 USD\n  Equity:Opening\n'
BONDS = SECOND.replace("Second lot", "Bonds").replace("5 ACME", "2 BOND")
PAD = "2026-01-30 pad Assets:Stock Equity:Opening\n"
# A pad that cash already used, before and after the assertion.
USED = CASH + "2025-12-01 pad Assets:Stock Equity:Opening\n2025-12-02 balance Assets:Stock 60.00 USD\n"
USED_LATER = CASH + PAD + "2026-02-10 balance Assets:Stock 70.00 USD\n"
LOT = "10 ACME {5.00 USD, 2025-06-01}"
PAD_FROM = ("--pad-from", "Equity:Opening")


def _refused(ledger: Path, text: str) -> str:
    """The refusal of raw appended `text`, the same for the dry run and the commit, with every file as it was."""
    before = {path: path.read_bytes() for path in ledger.parent.rglob("*.bean")}
    reasons = set()
    for dry_run in (True, False):
        with pytest.raises(protocol.UsageError) as refused:
            appending.answer(ledger, text, into=None, dry_run=dry_run)
        reasons.add(str(refused.value))
    assert {path: path.read_bytes() for path in ledger.parent.rglob("*.bean")} == before
    [reason] = reasons
    assert "--" not in reason, "raw text has none of `add`'s flags"
    return reason


def _proposed(reason: str) -> list[str]:
    return re.findall(r"Propose the text again with `(.+?)` in place of that balance", reason)


def _in_fund(text: str) -> str:
    return text.replace("Assets:Stock  ", "Assets:Stock:Fund  ")


def _add(tmp_path: Path, amount: str, *flags: str, date: str = "2026-01-31") -> Any:
    command = ["add", "balance", "--account", "Assets:Stock", "--amount", amount, "--date", date, *flags]
    return runner.invoke(app, ["--json", "--no-input", "--file", str(tmp_path / "main.bean"), *command])


def _error(result: Any, exit_code: int) -> dict[str, Any]:
    assert result.exit_code == exit_code, result.output
    error: dict[str, Any] = json.loads(result.stderr)["error"]
    assert error["exit_code"] == exit_code
    return error


def _units(tmp_path: Path, commodity: str = "ACME") -> str:
    """The ledger passes `bea check`; what Assets:Stock and its subaccounts hold of `commodity`."""
    assert _run(tmp_path, "check").exit_code == 0
    query = f"SELECT sum(number) AS n WHERE account ~ '^Assets:Stock' AND currency = '{commodity}'"
    result = runner.invoke(app, ["--json", "--file", str(tmp_path / "main.bean"), "query", query])
    [row] = json.loads(result.stdout)["data"]["rows"]
    [number] = row.values() if isinstance(row, dict) else row
    return str(number)


def _why(closing: str, held: str = "10 ACME") -> str:
    return (
        f"Assets:Stock holds {held} at the start of 2026-01-31 and {closing} at its end: that day's own postings reach "
        f"{closing}. Balance assertions run at the start of the day, before that day's transactions, so "
    )


def _recorded(units: str, asserted: str, bea: str = "bea") -> str:
    return (
        f"If Assets:Stock really holds {asserted} at the start of 2026-01-31, record the {units} before 2026-01-31 "
        f"with {bea} add transaction: Beancount refuses a pad beside lots at cost."
    )


@pytest.mark.parametrize(
    ("books", "closing", "inserted", "units", "postings"),
    [
        (BOOKS, "15 ACME", "5 ACME", "5 ACME missing", ["Second lot: 5 ACME"]),
        (HELD + SALE, "7 ACME", "-3 ACME", "3 ACME that left", ["Sale: -3 ACME"]),
        (HELD + SALE.replace("-3 ", "-10 ").replace("21.00", "70.00"), "0 ACME", "-10 ACME", "10 ACME that left",
         ["Sale: -10 ACME"]),
        (HELD + SPLIT, "20 ACME", "10 ACME", "10 ACME missing", ["Split: -10 ACME", "Split: 20 ACME"]),
        (HELD + DIVIDEND, "10.5 ACME", "0.5 ACME", "0.5 ACME missing", ["Reinvested: 0.5 ACME"]),
        (HELD + TRANSFER, "6 ACME", "-4 ACME", "4 ACME that left", ["Transfer: -4 ACME"]),
        (_in_fund(BOOKS), "15 ACME", "5 ACME", "5 ACME missing", ["Second lot: 5 ACME in Assets:Stock:Fund"]),
        (HELD + _in_fund(SECOND), "15 ACME", "5 ACME", "5 ACME missing", ["Second lot: 5 ACME in Assets:Stock:Fund"]),
        (BOOKS + BONDS + CASH, "15 ACME", "5 ACME", "5 ACME missing", ["Second lot: 5 ACME"]),
    ],
    ids=[
        "purchase", "sale", "sold-out", "split", "reinvested-dividend", "transfer-out", "lots-in-a-subaccount",
        "bought-in-a-subaccount", "other-commodity-and-cash",
    ],
)  # fmt: skip
@pytest.mark.parametrize("pad", ["", PAD, USED, USED_LATER], ids=["pad-from", "staged", "used", "used-later"])
def test_a_closing_balance_is_told_its_day_and_the_command_it_prints_writes(
    tmp_path: Path, bea_config_dir: Path, books: str, closing: str, inserted: str, units: str, postings: list[str],
    pad: str,
) -> None:  # fmt: skip
    ledger, text = tmp_path / "main.bean", books + pad
    ledger.write_text(text)
    flags = () if pad else PAD_FROM

    error = _error(_add(tmp_path, closing, *flags), 2)

    line = next((n for n, found in enumerate(text.splitlines(), 1) if " pad " in found), None)
    pad_at = f"{ledger}:{line}"
    filled = f"padding to {closing} would"
    if pad:
        filled = f"the pad at {pad_at} ({pad.split(' pad')[0][-10:]} from Equity:Opening) would"
    assert error["category"] == "usage"
    assert error["message"] == (
        f"{_why(closing)}{filled} insert {inserted} and count them twice. For a statement's closing balance, use the "
        f"following day's date: --date 2026-02-01 needs no pad. {_recorded(units, closing)} Nothing was written."
    )
    delete = [f"Before asserting it on 2026-02-01, delete the pad at {pad_at}: {UNUSED}."] if pad == PAD else []
    assert [re.sub(r"^.*main\.bean:\d+ ", "", detail) for detail in error["details"]] == postings + delete
    assert ledger.read_text() == text

    # What it says to do: only a pad no other assertion uses is deleted, then the date it gives.
    if delete:
        ledger.write_text(books)
    followed = _add(tmp_path, closing, *flags, date="2026-02-01")
    assert followed.exit_code == 0, followed.output
    assert json.loads(followed.stdout)["data"]["written"] == 1
    assert f"{_units(tmp_path)} ACME" == closing


def test_the_text_answer_names_the_day_and_no_flag(tmp_path: Path, bea_config_dir: Path) -> None:
    (tmp_path / "main.bean").write_text(BOOKS)

    result = _run(
        tmp_path, "add", "balance", "--account", "Assets:Stock", "--amount", "15 ACME", "--date", "2026-01-31",
        *PAD_FROM,
    )  # fmt: skip

    assert result.exit_code == 2, result.output
    said = " ".join(result.output.split())
    assert "--date 2026-02-01 needs no pad" in said
    assert "main.bean:11 Second lot: 5 ACME" in said
    assert "--force" not in said and "missing from the books" not in said


def _missing(asserted: str, gap: str, lots: str, pad_at: str | None, bea: str) -> tuple[str, list[str]]:
    """w1/557's answer, or w1/590's where the pad at `pad_at` waits, for a gap the day does not explain."""
    who = f"The pad at {pad_at} (2026-01-30 from Equity:Opening)" if pad_at else "A pad"
    then = "Then assert the balance again" if pad_at else "Then assert the balance without --pad-from"
    first = (
        f"First delete the pad at {pad_at}: once the transaction records the {gap}, the pad has nothing left to fill, "
        "and Beancount reports an unused pad as an error."
    )
    return (
        f"Assets:Stock holds ACME in lots at cost ({lots}). {who} would add the {gap} "
        "missing from the books with no cost beside those lots, which Beancount refuses. Nothing was written."
    ), [
        *([first] if pad_at else []),
        "Record the missing ACME as a transaction, filling in their cost and acquisition date: "
        f"{bea} add transaction --date 2026-01-30 'ACME missing from the books' "
        f"-p 'Assets:Stock {gap} {{COST USD, YYYY-MM-DD}}' -p Equity:Opening",
        f"{then}: {bea} add balance --date 2026-01-31 -a Assets:Stock --amount '{asserted}'",
    ]


@pytest.mark.parametrize("pad", ["", PAD], ids=["pad-from", "staged"])
@pytest.mark.parametrize(
    ("books", "asserted", "gap", "lots", "flags"),
    [
        (BOOKS, "15 ACME", "5 ACME", LOT, ("--force",)),
        (BOOKS, "20 ACME", "10 ACME", LOT, ()),
        (BOOKS, "12 ACME", "2 ACME", LOT, ()),
        (BOOKS.replace("2026-01-31", "2026-01-29"), "20 ACME", "5 ACME", f"{LOT}, 5 ACME {{6.00 USD, 2026-01-29}}", ()),
        (BOOKS.replace("2026-01-31", "2026-02-01"), "15 ACME", "5 ACME", LOT, ()),
        (HELD + BONDS, "15 ACME", "5 ACME", LOT, ()),
    ],
    ids=["forced", "more-than-the-day", "part-of-the-day", "bought-before", "bought-after", "another-commodity"],
)
def test_a_gap_the_day_does_not_explain_keeps_its_advice(
    tmp_path: Path, bea_config_dir: Path, books: str, asserted: str, gap: str, lots: str, flags: tuple[str, ...],
    pad: str,
) -> None:  # fmt: skip
    ledger, text = tmp_path / "main.bean", books + pad
    ledger.write_text(text)

    error = _error(_add(tmp_path, asserted, *flags, *(() if pad else PAD_FROM)), 1)

    pad_at = f"{ledger}:{text.count(chr(10))}" if pad else None
    bea = f"bea --file {shlex.quote(str(ledger))}"
    assert (error["message"], error["details"]) == _missing(asserted, gap, lots, pad_at, bea)
    assert ledger.read_text() == text


def test_a_figure_that_is_right_that_morning_is_recorded_as_it_says(tmp_path: Path, bea_config_dir: Path) -> None:
    """5 ACME were bought earlier and never booked, beside the 5 of that day: the account ends at 20."""
    (tmp_path / "main.bean").write_text(BOOKS)

    recorded = _run(
        tmp_path, "add", "transaction", "--date", "2026-01-30", "ACME missing from the books",
        "-p", "Assets:Stock 5 ACME {5.50 USD, 2025-09-01}", "-p", "Equity:Opening",
    )  # fmt: skip
    asserted = _add(tmp_path, "15 ACME", *PAD_FROM)

    assert (recorded.exit_code, asserted.exit_code) == (0, 0), recorded.output + asserted.output
    assert _units(tmp_path) == "20"


def test_cash_beside_the_lots_may_still_be_forced(tmp_path: Path, bea_config_dir: Path) -> None:
    deposit = '2026-01-31 * "Deposit"\n  Assets:Stock  20.00 USD\n  Equity:Opening\n'
    (tmp_path / "main.bean").write_text(BOOKS + CASH + deposit)

    refused = _error(_add(tmp_path, "70.00 USD", *PAD_FROM), 2)
    forced = _add(tmp_path, "70.00 USD", *PAD_FROM, "--force")

    assert "needs no pad. Pass --force to pad anyway. Nothing was written." in refused["message"]
    assert forced.exit_code == 0, forced.output
    assert _units(tmp_path, "USD") == "90.00"


@pytest.mark.parametrize(
    ("ledger", "rows", "flags", "left_out"),
    [
        (HELD, SECOND + PAD, (), "both rows"),
        (BOOKS + PAD, "", ("--allow-errors",), "this row"),
        (BOOKS + USED, "", (), "this row"),
    ],
    ids=["pad-in-the-batch", "staged", "used"],
)
def test_an_import_offers_no_command_that_pads_beside_the_lots(
    tmp_path: Path, bea_config_dir: Path, ledger: str, rows: str, flags: tuple[str, ...], left_out: str
) -> None:
    result = _import(
        tmp_path, ledger, f"{rows}2026-01-31 balance Assets:Stock 15 ACME\n", *flags, account="Assets:Stock"
    )

    row = json.loads(result.stdout)["data"]["rows"][-1]
    assert row["status"] == "invalid"
    assert row["reason"].startswith(_why("15 ACME"))
    assert "15 ACME dated 2026-02-01 (the following day)" in row["reason"]
    bea = f"bea --file {shlex.quote(str(tmp_path / 'main.bean'))}"
    recorded = _recorded("5 ACME missing", "15 ACME", bea).replace(
        ", record", f", leave {left_out} out of the import and record"
    )
    assert row["reason"].endswith(recorded)
    assert "--force" not in row["reason"]


@pytest.mark.parametrize(
    ("books", "text", "closing", "units"),
    [
        (BOOKS, PAD, "15 ACME", "5 ACME missing"),
        (HELD, SECOND + PAD, "15 ACME", "5 ACME missing"),
        (HELD + SALE, PAD, "7 ACME", "3 ACME that left"),
        # Judged with the sale beside it, what the pad takes out was told to be a transfer that names its lot.
        (HELD, SALE + PAD, "7 ACME", "3 ACME that left"),
        # Beancount reports each lot the pad would sit beside.
        (HELD + _in_fund(FIRST).replace("10 ACME", "2 ACME") + SECOND, PAD, "17 ACME", "5 ACME missing"),
        (BOOKS + USED, "", "15 ACME", "5 ACME missing"),
    ],
    ids=["proposed-pad", "purchase-in-the-text", "sale", "sale-in-the-text", "two-lots", "used-pad"],
)
def test_ask_is_told_the_day_and_the_balance_to_propose(
    tmp_path: Path, bea_config_dir: Path, books: str, text: str, closing: str, units: str
) -> None:
    """Beancount's `Attempt to pad an entry with cost` names no day, and a model's next idea is to record the units."""
    ledger = tmp_path / "main.bean"
    ledger.write_text(books)

    reason = _refused(ledger, f"{text}2026-01-31 balance Assets:Stock {closing}\n")

    held = "12 ACME" if closing == "17 ACME" else "10 ACME"
    assert reason.startswith(f"Write rejected: {_why(closing, held)}")
    assert reason.endswith(_recorded(units, closing).replace(", record", ", ask the user to record"))
    [instead] = _proposed(reason)
    assert instead == f"2026-02-01 balance Assets:Stock {closing}"
    appending.answer(ledger, f"{text.replace(PAD, '')}{instead}\n")
    assert f"{_units(tmp_path)} ACME" == closing


@pytest.mark.parametrize(
    "text",
    [
        PAD + "2026-01-31 balance Assets:Stock 20 ACME\n",
        # The first is misstated, and the second is a gap beside lots of its own.
        PAD + "2026-01-31 balance Assets:Stock 15 ACME\n2026-01-31 balance Assets:Stock 9 BOND\n",
    ],
    ids=["part-of-the-day", "another-gap"],
)
def test_ask_keeps_the_refusal_of_a_gap_the_day_does_not_explain(
    tmp_path: Path, bea_config_dir: Path, text: str
) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(BOOKS + BONDS.replace("2026-01-31", "2025-07-01"))

    with pytest.raises(protocol.LedgerError) as refused:
        appending.answer(ledger, text)

    assert "Attempt to pad an entry with cost for balance" in refused.value.details[0]

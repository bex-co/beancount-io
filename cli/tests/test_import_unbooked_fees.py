"""An import says which fees it leaves out when the file's own balance shows them (w32/004).

A Revolut row of -100.00 with a fee of 0.50 lowers the balance by 100.50. The
import booked 100.00 without a word, and the account drifted from the bank by
every fee. In other exports the fee is inside the amount, so only the balance
can tell, and a file whose balance settles nothing gets no note.
"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine.csv_mapper import _balance_moves_by
from cli.main import app

runner = CliRunner()
ACCOUNT = "Assets:Bank"
LEDGER = """option "operating_currency" "GBP"
2025-01-01 open Assets:Bank
2025-01-01 open Expenses:Uncategorized
"""
REVOLUT_HEADER = "Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance"
REVOLUT_SPEC = "date=Started Date,amount=Amount,narration=Description,currency=Currency,status=State"
REVOLUT = [
    "TOPUP,Current,2025-02-01 10:00:00,2025-02-01 10:00:01,Top-up,1000.00,0.00,GBP,COMPLETED,1000.00",
    "TRANSFER,Current,2025-02-02 10:00:00,2025-02-02 10:00:01,To Ann,-100.00,0.50,GBP,COMPLETED,899.50",
    "CARD_PAYMENT,Current,2025-02-03 10:00:00,2025-02-04 10:00:01,Cafe,-10.00,0.00,GBP,COMPLETED,889.50",
    "ATM,Current,2025-02-05 10:00:00,2025-02-05 10:00:01,Cash,-20.00,0.30,GBP,COMPLETED,869.20",
]
WISE_HEADER = "TransferWise ID,Date,Amount,Currency,Description,Running Balance,Total fees"
WISE_SPEC = "date=Date,amount=Amount,narration=Description,currency=Currency,id=TransferWise ID"
PAYPAL_HEADER = "Date,Name,Currency,Gross,Fee,Net,Balance,Balance Impact"
PAYPAL = [
    "2025-02-01,Ann,GBP,50.00,-1.75,48.25,48.25,Credit",
    "2025-02-02,Bob,GBP,20.00,-0.88,19.12,67.37,Credit",
    "2025-02-03,Shop,GBP,-10.00,0.00,-10.00,57.37,Debit",
]
PLAIN_SPEC = "date=Date,amount=Amount,narration=Description"


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    return ledger


def _run(book: Path, header: str, rows: list[str], spec: str, *args: str, as_json: bool = True) -> str:
    export = book.parent / "export.csv"
    export.write_text("\n".join([header, *rows, ""]))
    argv = ["--file", str(book), "import", str(export), "--account", ACCOUNT, "--csv", spec, *args]
    result = runner.invoke(app, ["--json", *argv] if as_json else argv)
    assert result.exit_code == 0, result.output
    return result.stdout if as_json else result.output


def _note(book: Path, header: str, rows: list[str], spec: str, *args: str) -> str | None:
    data: dict[str, Any] = json.loads(_run(book, header, rows, spec, *args))["data"]
    found = [note for note in data["notes"] if "leave out the fees" in note]
    assert len(found) <= 1
    return found[0] if found else None


@pytest.mark.parametrize("newest_first", [False, True])
def test_a_fee_the_balance_takes_is_named_with_its_rows_and_total(book: Path, newest_first: bool) -> None:
    rows = REVOLUT[::-1] if newest_first else REVOLUT
    said = (
        "The amounts leave out the fees in column 'Fee', as column 'Balance' shows: it moves by the amount less the "
        "fee. 2 row(s) here have a fee that this import does not book. Still to be booked, from Assets:Bank to an "
        "expense account: 0.80 GBP."
    )

    assert _note(book, REVOLUT_HEADER, rows, REVOLUT_SPEC) == said
    text = _run(book, REVOLUT_HEADER, rows, REVOLUT_SPEC, as_json=False)
    assert said in " ".join(text.split())
    # A note only: the row still books what `Amount` says.
    assert "-100.00 GBP" in text and "100.50" not in text


@pytest.mark.parametrize("newest_first", [False, True])
def test_a_fee_inside_the_amount_is_not_named(book: Path, newest_first: bool) -> None:
    def rows(*balances: str) -> list[str]:
        listed = [
            f"T-1,2025-02-01,1000.00,GBP,Received,{balances[0]},0",
            f"T-2,2025-02-02,-100.50,GBP,Sent to Ann,{balances[1]},0.50",
            f"T-3,2025-02-03,-20.30,GBP,Sent to Bob,{balances[2]},0.30",
        ]
        return listed[::-1] if newest_first else listed

    assert _note(book, WISE_HEADER, rows("1000.00", "899.50", "879.20"), WISE_SPEC) is None
    # The same columns are read as a fee and a balance when they say otherwise.
    beside = _note(book, WISE_HEADER, rows("1000.00", "899.00", "878.40"), WISE_SPEC)
    assert beside is not None and "'Total fees'" in beside and "0.80 GBP" in beside


def test_a_fee_column_the_mapping_reads_is_not_left_out(book: Path) -> None:
    spec = REVOLUT_SPEC.replace("narration=Description", "narration=Description,id=Fee")
    assert _note(book, REVOLUT_HEADER, [REVOLUT[0], REVOLUT[1]], spec) is None


def test_a_file_without_a_balance_gets_no_note(book: Path) -> None:
    header = REVOLUT_HEADER.removesuffix(",Balance")
    assert _note(book, header, [row.rpartition(",")[0] for row in REVOLUT], REVOLUT_SPEC) is None


def test_fees_that_are_all_zero_get_no_note(book: Path) -> None:
    rows = [
        "2025-02-01,Top-up,1000.00,0.00,1000.00",
        "2025-02-02,To Ann,-100.00,0.00,900.00",
        "2025-02-03,Cafe,-10.00,,890.00",
    ]
    assert _note(book, "Date,Description,Amount,Fee,Balance", rows, PLAIN_SPEC) is None
    # Nor when the balance moves by something else that no column names.
    rows[1] = "2025-02-02,To Ann,-100.00,0.00,899.50"
    assert _note(book, "Date,Description,Amount,Fee,Balance", rows, PLAIN_SPEC) is None


@pytest.mark.parametrize(
    "rows",
    [
        # One row, and a fee on the oldest row alone: no balance stands before them.
        ["2025-02-02,To Ann,-100.00,0.50,899.50"],
        ["2025-02-02,To Ann,-100.00,0.50,899.50", "2025-02-03,Cafe,-10.00,0.00,889.50"],
        # One of the two fees moves the balance and the other does not.
        [
            "2025-02-01,Top-up,1000.00,0.00,1000.00",
            "2025-02-02,To Ann,-100.00,0.50,899.50",
            "2025-02-03,Cash,-20.00,0.30,879.50",
        ],
        # A row without a fee moves the balance by something else, as where the export leaves a row out.
        [
            "2025-02-01,Top-up,1000.00,0.00,1000.00",
            "2025-02-02,To Ann,-100.00,0.50,899.50",
            "2025-02-03,Cafe,-10.00,0.00,800.00",
        ],
        # Two halves in opposite orders.
        [
            "2025-02-02,To Ann,-100.00,0.50,899.50",
            "2025-02-01,Top-up,1000.00,0.00,1000.00",
            "2025-02-03,Cash,-20.00,0.30,979.70",
        ],
        # A balance the row does not have as a number.
        ["2025-02-01,Top-up,1000.00,0.00,n/a", "2025-02-02,To Ann,-100.00,0.50,899.50"],
        ["2025-02-01,Top-up,1000.00,0.00,", "2025-02-02,To Ann,-100.00,0.50,"],
    ],
    ids=["one-row", "oldest-row", "one-of-two", "gap", "orders", "words", "blank"],
)
def test_a_balance_that_does_not_settle_it_gets_no_note(book: Path, rows: list[str]) -> None:
    assert _note(book, "Date,Description,Amount,Fee,Balance", rows, PLAIN_SPEC) is None


def test_two_balances_that_disagree_settle_nothing(book: Path) -> None:
    rows = [
        "2025-02-01,Top-up,1000.00,0.00,1000.00,1000.00,",
        "2025-02-02,To Ann,-100.00,0.50,899.50,900.00,",
        "2025-02-03,Cafe,-10.00,0.00,889.50,890.00,",
    ]
    header = "Date,Description,Amount,Commission,Balance,Available balance,Reserved balance"
    assert _note(book, header, rows, PLAIN_SPEC) is None
    # A column that states no balance, or none the rows move, is no second opinion.
    rows = [row.replace(",900.00,", ",950.00,") for row in rows]
    named = _note(book, header, rows, PLAIN_SPEC)
    assert named is not None and "'Commission'" in named and "'Balance'" in named


def test_the_oldest_rows_fee_counts_once_another_row_shows_the_balance_takes_fees(book: Path) -> None:
    named = _note(book, REVOLUT_HEADER, REVOLUT[1:], REVOLUT_SPEC)
    assert named is not None and "2 row(s)" in named and "0.80 GBP" in named


def test_each_currency_has_its_own_balance_and_total(book: Path) -> None:
    euros = [row.replace("GBP", "EUR").replace(",0.30,", ",1.30,").replace(",869.20", ",868.20") for row in REVOLUT]
    mixed = [row for pair in zip(REVOLUT, euros, strict=True) for row in pair]
    named = _note(book, REVOLUT_HEADER, mixed, REVOLUT_SPEC)
    assert named is not None and "4 row(s)" in named and named.endswith("expense account: 0.80 GBP, 1.80 EUR.")


def test_rows_with_no_balance_of_their_own_take_no_part(book: Path) -> None:
    waiting = [
        "CARD_PAYMENT,Current,2025-02-02 11:00:00,,Uber,-8.20,0.10,GBP,PENDING,",
        "CARD_PAYMENT,Current,2025-02-02 12:00:00,,Shop,-30.00,0.00,GBP,REVERTED,",
    ]
    rows = [*REVOLUT[:2], *waiting, *REVOLUT[2:]]
    # Left out by status=, or imported as they are without it.
    for spec in (REVOLUT_SPEC, REVOLUT_SPEC.removesuffix(",status=State")):
        named = _note(book, REVOLUT_HEADER, rows, spec)
        assert named is not None and "2 row(s)" in named and "0.80 GBP" in named


def test_fees_written_negative_are_costs_too(book: Path) -> None:
    named = _note(book, PAYPAL_HEADER, PAYPAL, "date=Date,amount=Gross,payee=Name,currency=Currency")
    assert named is not None and "2 row(s)" in named and "account: 2.63 GBP." in named
    assert _note(book, PAYPAL_HEADER, PAYPAL, "date=Date,amount=Net,payee=Name,currency=Currency") is None


def test_a_refunded_fee_comes_off_the_total(book: Path) -> None:
    refund = "REFUND,Current,2025-02-06 10:00:00,2025-02-06 10:00:01,Cash back,20.00,{},GBP,COMPLETED,{}"
    named = _note(book, REVOLUT_HEADER, [*REVOLUT, refund.format("-0.30", "889.50")], REVOLUT_SPEC)
    assert named is not None and "3 row(s)" in named and "account: 0.50 GBP." in named
    # With nothing left to book there is nothing to say.
    assert _note(book, REVOLUT_HEADER, [*REVOLUT, refund.format("-0.80", "890.00")], REVOLUT_SPEC) is None


@pytest.mark.parametrize(
    ("header", "rows", "spec"),
    [
        (
            "Date,Description,Debit,Credit,Fees,Balance",
            ["2025-02-01,Top-up,,1000.00,,1000.00", "2025-02-02,To Ann,100.00,,0.50,899.50"],
            "date=Date,debit=Debit,credit=Credit,narration=Description",
        ),
        (
            "Date,Description,Amount,Fee,Balance",
            ["2025-02-01,Top-up,-1000.00,0.00,1000.00", "2025-02-02,To Ann,100.00,0.50,899.50"],
            f"{PLAIN_SPEC},sign=ledger",
        ),
        (
            "Date;Description;Amount;Fee;Balance",
            ["2025-02-01;Top-up;1.000,00;0,00;1.000,00", "2025-02-02;To Ann;-100,00;0,50;899,50"],
            PLAIN_SPEC,
        ),
    ],
    ids=["debit-credit", "sign-ledger", "comma-decimals"],
)
def test_every_way_to_read_an_amount_is_held_against_the_balance(
    book: Path, header: str, rows: list[str], spec: str
) -> None:
    named = _note(book, header, rows, spec)
    assert named is not None and "1 row(s)" in named and "account: 0.50 GBP." in named


def test_only_the_rows_this_import_books_are_counted(book: Path) -> None:
    """The fee of a row booked before may be in the ledger since, so it is not asked for again."""
    january, february = REVOLUT[:3], REVOLUT[3:]
    applied = _note(book, REVOLUT_HEADER, january, REVOLUT_SPEC, "--apply")
    assert applied is not None and "0.50 GBP" in applied
    assert _note(book, REVOLUT_HEADER, january, REVOLUT_SPEC) is None
    named = _note(book, REVOLUT_HEADER, january + february, REVOLUT_SPEC)
    assert named is not None and "1 row(s)" in named and "account: 0.30 GBP." in named


@pytest.mark.parametrize(
    ("rows", "moves"),
    [
        ([], False),
        ([("GBP", "5", "5")], False),
        ([("GBP", "5", "5"), ("EUR", "7", "7")], False),
        ([("GBP", "5", "5"), ("GBP", "-2", "3")], True),
        ([("GBP", "-2", "3"), ("GBP", "5", "5")], True),
        ([("GBP", "5", "5"), ("EUR", "7", "7"), ("GBP", "-2", "3")], True),
        ([("GBP", "5", "5"), ("GBP", "-2", "3"), ("GBP", "-1", "4")], False),
    ],
)
def test_the_rule(rows: list[tuple[str, str, str]], moves: bool) -> None:
    read = [(currency, Decimal(move), Decimal(balance)) for currency, move, balance in rows]
    assert _balance_moves_by(read) is moves

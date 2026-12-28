"""A card's file that lists purchases as positive is asked about before it books them backwards (w32/002).

Amex, Discover and Apple Card export a 40.00 purchase as `40.00` and a payment
as `-200.00`. Read bank-signed, as the documented default is, each purchase
lowered what the card owes, with exit 0 and no note, and the payment no longer
met the transfer already booked from checking.
"""

from __future__ import annotations

import json
import shlex
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine.csv_mapper import ReversedSigns, is_card_payment, reversed_signs
from cli.main import app

runner = CliRunner()
CARD = "Liabilities:Card"
LEDGER = """option "operating_currency" "USD"
2025-01-01 open Assets:Checking USD
2025-01-01 open Liabilities:Card USD
2025-01-01 open Expenses:Uncategorized
2025-02-05 * "Card payment"
  Assets:Checking   -200.00 USD
  Liabilities:Card   200.00 USD
"""
AMEX = (
    "Date,Description,Amount\n"
    "01/31/2025,SHELL OIL,40.00\n02/03/2025,CAFE,5.00\n02/05/2025,ONLINE PAYMENT - THANK YOU,-200.00\n"
)
DISCOVER = (
    "Trans. Date,Post Date,Description,Amount,Category\n"
    "01/31/2025,01/31/2025,SHELL OIL,40.00,Gasoline\n"
    "02/05/2025,02/05/2025,DIRECTPAY FULL BALANCE,-200.00,Payments and Credits\n"
)
APPLE = (
    "Transaction Date,Clearing Date,Description,Merchant,Category,Type,Amount (USD)\n"
    "01/31/2025,02/01/2025,SHELL OIL 5744,Shell,Gas,Purchase,40.00\n"
    "02/05/2025,02/06/2025,ACH DEPOSIT FROM ACCOUNT ENDING IN 1234,Ach Deposit,Payment,Payment,-200.00\n"
)
CHASE = (
    "Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n"
    "01/31/2025,02/01/2025,SHELL OIL,Gas,Sale,-40.00,\n"
    "02/03/2025,02/04/2025,ATT*BILL PAYMENT,Bills & Utilities,Sale,-80.00,\n"
    "02/05/2025,02/05/2025,Payment Thank You-Mobile,,Payment,200.00,\n"
)
PLAIN = "Date,Description,Amount\n"


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    return ledger


def _import(book: Path, name: str, *args: str, account: str = CARD) -> dict[str, Any]:
    result = runner.invoke(
        app, ["--json", "--file", str(book), "import", str(book.parent / name), "--account", account, *args]
    )
    assert result.exit_code == 0, result.output
    data: dict[str, Any] = json.loads(result.stdout)["data"]
    return data


def _question(data: dict[str, Any]) -> str | None:
    found = [note for note in data.get("notes", []) if "list purchases as positive amounts?" in note]
    assert len(found) <= 1
    return found[0] if found else None


def _asked(book: Path, rows: str, *args: str, account: str = CARD) -> str | None:
    (book.parent / "card.csv").write_text(rows)
    return _question(_import(book, "card.csv", *args, account=account))


def _line(question: str) -> str:
    """The `--csv` value the question gives to paste."""
    words = shlex.split(question)
    return words[words.index("--csv") + 1]


# Discover and Chase head two columns as dates, so `bea` asks for the mapping of their files.
@pytest.mark.parametrize(
    ("rows", "typed", "line"),
    [
        (AMEX, None, "sign=ledger"),
        (APPLE, None, "sign=ledger"),
        (DISCOVER, "date=Trans. Date,narration=Description,amount=Amount,category=Category", None),
    ],
    ids=["amex", "apple", "discover"],
)
def test_a_file_with_positive_purchases_is_asked_about(
    book: Path, rows: str, typed: str | None, line: str | None
) -> None:
    before = book.read_bytes()
    (book.parent / "card.csv").write_text(rows)
    as_read = _import(book, "card.csv", *(["--csv", typed] if typed else []))
    question = _question(as_read)

    assert question is not None and "Its 1 row worded as a payment is negative" in question
    # Alone, `sign=ledger` would drop the mapping typed beside it, as in w1/648.
    assert _line(question) == (line or f"{typed},sign=ledger")

    # The amounts stay as read until the line is typed; then the payment meets the transfer from checking.
    turned = _import(book, "card.csv", "--csv", _line(question))
    assert (as_read["rows"][0]["amount"], as_read["possible_duplicates"]) == ("40.00 USD", 0)
    assert (turned["rows"][0]["amount"], turned["possible_duplicates"]) == ("-40.00 USD", 1)
    assert _question(turned) is None
    assert book.read_bytes() == before


def test_the_question_is_printed_in_text_too(book: Path) -> None:
    (book.parent / "card.csv").write_text(AMEX)
    result = runner.invoke(app, ["--file", str(book), "import", str(book.parent / "card.csv"), "--account", CARD])
    assert result.exit_code == 0, result.output
    assert "Does card.csv list purchases as positive amounts?" in " ".join(result.output.split())


@pytest.mark.parametrize(
    ("rows", "seen"),
    [
        # Only payments: their sign decides, either way.
        ("02/05/2025,AUTOPAY PAYMENT,-200.00\n03/05/2025,AUTOPAY PAYMENT,-90.00\n", "All 2 rows worded as payments"),
        ("02/05/2025,AUTOPAY PAYMENT,200.00\n03/05/2025,AUTOPAY PAYMENT,90.00\n", None),
        # Only refunds look like purchases listed as positive, so it is a question.
        ("02/05/2025,REFUND SHOP,20.00\n02/06/2025,REFUND CAFE,5.00\n", "2 of its 2 amounts are positive"),
        ("02/05/2025,REFUND SHOP,-20.00\n", None),
        # One row.
        ("01/31/2025,SHELL OIL,40.00\n", "1 of its 1 amount is positive"),
        ("01/31/2025,SHELL OIL,-40.00\n", None),
        ("02/05/2025,PAYMENT,-200.00\n", "Its 1 row worded as a payment is negative"),
        ("02/05/2025,PAYMENT,200.00\n", None),
    ],
)
def test_payments_refunds_and_one_row(book: Path, rows: str, seen: str | None) -> None:
    question = _asked(book, PLAIN + rows)
    assert question is None if seen is None else question is not None and seen in question


def test_a_file_with_negative_purchases_is_not_asked_about(book: Path) -> None:
    assert _asked(book, CHASE, "--csv", "date=Transaction Date,narration=Description,amount=Amount") is None


def test_a_chosen_sign_is_not_asked_about(book: Path) -> None:
    mapping = "date=Date,narration=Description,amount=Amount"
    # Alone with nothing remembered, in a whole mapping, then alone over the remembered one.
    for spec in ("sign=bank", f"{mapping},sign=bank", "sign=bank", f"{mapping},sign=ledger"):
        assert _asked(book, AMEX, "--csv", spec) is None, spec
    # Replayed for the same file, and named by memory's own note for another one.
    replayed = _import(book, "card.csv")
    assert any("Re-applied sign=ledger" in note for note in replayed["notes"]) and _question(replayed) is None
    (book.parent / "march.csv").write_text(PLAIN + "03/02/2025,CAFE,5.00\n")
    march = _import(book, "march.csv")
    assert any("was imported with sign=ledger" in note for note in march["notes"]) and _question(march) is None


def test_only_a_single_signed_amount_of_a_liability_is_asked_about(book: Path) -> None:
    assert _asked(book, AMEX, account="Assets:Checking") is None
    assert _asked(book, "Date,Description,Debit,Credit\n02/05/2025,REFUND,,20.00\n") is None
    directed = "Date,Description,Amount,Direction\n02/05/2025,REFUND,20.00,CREDIT\n"
    assert _asked(book, directed, "--csv", "date=Date,narration=Description,amount=Amount,direction=Direction") is None


def test_a_renamed_liabilities_root_is_asked_about(book: Path) -> None:
    book.write_text(
        'option "name_liabilities" "Passiva"\noption "operating_currency" "USD"\n'
        "2025-01-01 open Passiva:Card USD\n2025-01-01 open Expenses:Uncategorized\n"
    )
    assert _asked(book, AMEX, account="Passiva:Card") is not None


def test_booked_rows_are_to_be_taken_out_first(book: Path) -> None:
    """With the signs turned the booked rows are new again, so the line alone would book them twice."""
    warning = "Take the entries already booked from this file out of the ledger first, or they are booked twice."
    assert warning not in str(_asked(book, AMEX))
    assert warning in str(_asked(book, AMEX, "--apply"))
    assert warning in str(_asked(book, AMEX))


@pytest.mark.parametrize(
    ("text", "payment"),
    [
        ("INTERNET PAYMENT - THANK YOU", True),
        ("AUTOMATIC PAYMENT - THANK", True),
        ("CAPITAL ONE MOBILE PYMT RECEIVED", True),
        ("Online payment from CHK 1234", True),
        ("CREDIT CARD PAYMENT", True),
        ("Payment/Credit", True),
        ("Autopay", True),
        ("ATT*BILL PAYMENT", False),
        ("LATE PAYMENT FEE", False),
        ("Card payment", False),
        ("CARD_PAYMENT", False),
        ("PAYMENTUS CORP", False),
        ("Thank you", False),
        ("Credit", False),
        ("", False),
    ],
)
def test_the_words_of_a_payment(text: str, payment: bool) -> None:
    assert is_card_payment(text) is payment


@pytest.mark.parametrize(
    ("rows", "expected"),
    [
        ([], None),
        ([("0.00", True), ("0.00", False)], None),
        # A tie is not reversed; a zero amount is no row.
        ([("40.00", False), ("-20.00", False)], None),
        ([("40.00", False), ("5.00", False), ("-20.00", False), ("0.00", False)], ReversedSigns(False, 2, 3)),
        # One sign among the payments outweighs the majority, either way.
        ([("200.00", True), ("20.00", False), ("-40.00", False)], None),
        ([("-200.00", True), ("-20.00", False), ("40.00", False)], ReversedSigns(True, 1, 1)),
        # Both signs among them (a returned payment) leave it to the majority.
        ([("-200.00", True), ("200.00", True), ("40.00", False)], ReversedSigns(False, 2, 3)),
        ([("-200.00", True), ("200.00", True), ("-40.00", False)], None),
    ],
)
def test_the_rule(rows: list[tuple[str, bool]], expected: ReversedSigns | None) -> None:
    assert reversed_signs([(Decimal(number), payment) for number, payment in rows]) == expected

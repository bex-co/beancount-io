"""An amount typed with U+2212 MINUS SIGN (`−10.00`) reads as `-10.00` in every `bea` write (w1/397).

Statements, PDFs, spreadsheets and chat answers write the typographic minus,
and on screen it is the same sign as `-`. `bea import --csv` already read it
as `-` (w5/920), while `add transaction --posting`, `add balance --amount`, a
bulk row's `amount` and `init --opening-balance` refused it with Beancount's
`Invalid token: '−10.00'`, which never named the character. The ledger only
ever gets the ASCII sign; text stays as typed, and refusals quote the input
as the user typed it.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from decimal import Decimal
from pathlib import Path

import pytest
from beancount import loader
from beancount.core.data import Balance, Transaction

from bea_engine.amounts import grammar_spelling, with_ascii_sign
from bea_engine.amounts import parse_decimal_number as engine_parse_decimal_number
from cli.amounts import parse_decimal_number as frontend_parse_decimal_number
from cli.errors import UsageError

ROOT = Path(__file__).resolve().parents[1]
M = "−"
BASE = (
    'option "operating_currency" "USD"\n'
    "2026-01-01 open Assets:Cash USD\n"
    "2026-01-01 open Assets:Broker\n"
    "2026-01-01 open Liabilities:Card USD\n"
    "2026-01-01 open Expenses:Food USD\n"
    "2026-01-01 open Income:Gains USD\n"
)


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(BASE)
    return path


def _bea(cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    """`bea` as a fresh process, with no terminal and an isolated config and cache."""
    env = {key: value for key, value in os.environ.items() if not key.startswith("BEA_") and key != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(cwd / "config"),
        XDG_CACHE_HOME=str(cwd / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        cwd=cwd,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=180,
        check=False,
    )


def _loaded(path: Path) -> list:
    entries, errors, _ = loader.load_file(path)
    assert not errors, errors
    return entries


def _added(ledger: Path) -> str:
    return ledger.read_text(encoding="utf-8")[len(BASE) :]


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (f"{M}10.00 USD", "-10.00 USD"),
        (f"{M}.5 USD", "-0.5 USD"),
        (f"{M}2 HOOL {{100 USD}} @ 110 USD", "-2 HOOL {100 USD} @ 110 USD"),
        (f"{M}25.00 ~ 0.01 USD", "-25.00 ~ 0.01 USD"),
        (f"10 {M} 2 USD", "10 - 2 USD"),
        # Written without spaces, as statements and chat answers do, it still
        # subtracts: a digit before it is a number's, not a name's (w1/452).
        (f"10.50{M}0.50 USD", "10.50-0.50 USD"),
        (f"10{M}2 USD", "10-2 USD"),
        (f"3*4{M}1 USD", "3*4-1 USD"),
        (f"(10.50){M}0.50 USD", "(10.50)-0.50 USD"),
        (f"Expenses:Food 10.50{M}0.50 USD", "Expenses:Food 10.50-0.50 USD"),
        (f"3 HOOL {{100{M}5 USD}} @ 110{M}10 USD", "3 HOOL {100-5 USD} @ 110-10 USD"),
        # Text stays as typed: a label, a quoted string and a comment.
        (f'1 HOOL {{2 USD, "lot {M}1"}}', f'1 HOOL {{2 USD, "lot {M}1"}}'),
        (f"1 USD ; {M}1 later", f"1 USD ; {M}1 later"),
    ],
)
def test_the_grammar_reads_the_typographic_minus_as_its_sign(text: str, expected: str) -> None:
    assert grammar_spelling(text) == expected


@pytest.mark.parametrize(
    ("typed", "number"),
    [(f"{M}250", Decimal("-250")), (f" {M}1,538.25 ", Decimal("-1538.25")), (f"{M}.5", Decimal("-0.5"))],
)
def test_both_decimal_parsers_read_a_leading_typographic_minus(typed: str, number: Decimal) -> None:
    assert frontend_parse_decimal_number(typed) == number
    assert engine_parse_decimal_number(typed) == number


@pytest.mark.parametrize("typed", [f"25{M}", f"{M}{M}25", f"2{M}5"])
def test_only_the_sign_position_holds_it_and_the_refusal_quotes_it_as_typed(typed: str) -> None:
    with pytest.raises(UsageError, match=f"Invalid amount '{typed}'"):
        frontend_parse_decimal_number(typed)
    with pytest.raises(ValueError, match=f"Invalid amount '{typed}'"):
        engine_parse_decimal_number(typed)


@pytest.mark.parametrize(
    ("typed", "expected"), [(f"{M}4.00", "-4.00"), (f"  {M}4", "  -4"), (f"4{M}", f"4{M}"), ("-4", "-4")]
)
def test_a_lone_number_respells_only_its_leading_sign(typed: str, expected: str) -> None:
    assert with_ascii_sign(typed) == expected


def test_a_posting_writes_the_ascii_sign(ledger: Path) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Refund", "--date", "2026-01-06"),
        *("-p", f"Expenses:Food {M}10.00 USD", "-p", "Assets:Cash"),
    )

    assert result.returncode == 0, result.stderr
    assert "  Expenses:Food  -10.00 USD\n" in _added(ledger)
    assert M not in _added(ledger)
    entry = next(entry for entry in _loaded(ledger) if isinstance(entry, Transaction))
    assert [posting.units.number for posting in entry.postings] == [Decimal("-10.00"), Decimal("10.00")]


def test_a_sale_with_a_lot_and_price_writes_the_ascii_sign(ledger: Path) -> None:
    buy = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Buy", "--date", "2026-01-02"),
        *("-p", "Assets:Broker 3 HOOL {100 USD}", "-p", "Assets:Cash"),
    )
    assert buy.returncode == 0, buy.stderr

    sale = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Sell", "--date", "2026-01-09"),
        *("-p", f"Assets:Broker {M}2 HOOL {{100 USD}} @ 110 USD", "-p", "Assets:Cash 220 USD", "-p", "Income:Gains"),
    )

    assert sale.returncode == 0, sale.stderr
    assert "-2 HOOL {100 USD} @ 110 USD" in _added(ledger)
    assert M not in _added(ledger)
    _loaded(ledger)


def test_a_balance_amount_writes_the_ascii_sign(ledger: Path) -> None:
    ledger.write_text(BASE + '\n2026-01-10 * "Card"\n  Liabilities:Card  -25.00 USD\n  Expenses:Food\n')

    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "balance", "--date", "2026-02-01", "-a", "Liabilities:Card"),
        *("--amount", f"{M}25.00 ~ 0.01 USD"),
    )

    assert result.returncode == 0, result.stderr
    assert "2026-02-01 balance Liabilities:Card -25.00 ~ 0.01 USD" in " ".join(ledger.read_text().split())
    balance = next(entry for entry in _loaded(ledger) if isinstance(entry, Balance))
    assert (balance.amount.number, balance.tolerance) == (Decimal("-25.00"), Decimal("0.01"))


def test_bulk_amount_units_and_metadata_write_the_ascii_sign(ledger: Path) -> None:
    rows = [
        {
            "date": "2026-01-07",
            "narration": "Fragment",
            "postings": [{"account": "Expenses:Food", "amount": f"{M}3.00 USD"}, {"account": "Assets:Cash"}],
        },
        {
            "date": "2026-01-08",
            "narration": "Structured",
            "postings": [
                {
                    "account": "Expenses:Food",
                    "units": {"number": f"{M}4.00", "currency": "USD"},
                    "meta": {"ref": {"kind": "number", "value": f"{M}7"}},
                },
                {"account": "Assets:Cash"},
            ],
        },
    ]
    path = ledger.parent / "rows.json"
    path.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")

    result = _bea(ledger.parent, "-f", str(ledger), "add", "transactions", "--from", str(path))

    assert result.returncode == 0, result.stderr
    added = _added(ledger)
    # The writer aligns the amount column, so compare the words.
    words = " ".join(added.split())
    assert '"Fragment" Expenses:Food -3.00 USD' in words
    assert '"Structured" Expenses:Food -4.00 USD ref: -7' in words
    assert M not in added
    _loaded(ledger)


def test_an_opening_balance_writes_the_ascii_sign(tmp_path: Path) -> None:
    books = tmp_path / "books.bean"

    result = _bea(
        tmp_path,
        *("--no-input", "-f", str(books), "init", "--currency", "USD", "--date", "2026-01-01"),
        *("--opening-balance", f"Liabilities:CreditCard {M}250"),
    )

    assert result.returncode == 0, result.stderr
    assert "Liabilities:CreditCard  -250 USD" in books.read_text()
    # A negative liability opening is a debt, not the in-credit warning (w1/285).
    assert "in credit" not in result.stderr
    _loaded(books)


def test_a_zero_divisor_behind_the_typographic_minus_is_still_refused(ledger: Path) -> None:
    # Read as `-`, `10/−0` divides by zero, which crashes Beancount's parser outright.
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Zero", "--date", "2026-01-09"),
        *("-p", f"Expenses:Food 10/({M}0) USD", "-p", "Assets:Cash"),
    )

    assert result.returncode == 2, result.stderr
    assert f"Division by zero in 'Expenses:Food 10/({M}0) USD'" in result.stderr
    assert ledger.read_text() == BASE


def test_a_bulk_zero_divisor_behind_the_typographic_minus_is_still_refused(ledger: Path) -> None:
    rows = [{"date": "2026-01-09", "postings": [{"account": "Expenses:Food", "amount": f"10/{M}0 USD"}]}]
    rows[0]["postings"].append({"account": "Assets:Cash"})
    path = ledger.parent / "rows.json"
    path.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")

    result = _bea(ledger.parent, "-f", str(ledger), "add", "transactions", "--from", str(path))

    assert result.returncode == 1, result.stderr
    assert f"Division by zero in '10/{M}0 USD'" in result.stderr
    assert ledger.read_text() == BASE


def test_a_refusal_quotes_the_posting_as_typed(ledger: Path) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Split", "--date", "2026-01-09"),
        *("-p", f"Expenses:Food {M}100/3 USD", "-p", "Assets:Cash"),
    )

    assert result.returncode == 2, result.stderr
    assert f"--posting 1 'Expenses:Food {M}100/3 USD' does not divide exactly" in result.stderr
    assert ledger.read_text() == BASE


def test_a_posting_subtracts_with_a_typographic_minus_between_numbers(ledger: Path) -> None:
    # `3bb4d6668` kept every U+2212 after a digit as typed, so this was refused
    # as `Invalid token: '−0.50'`, which reads on screen as a valid -0.50 (w1/452).
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Lunch", "--date", "2026-01-06"),
        *("-p", f"Expenses:Food 10.50{M}0.50 USD", "-p", "Assets:Cash"),
    )

    assert result.returncode == 0, result.stderr
    assert "  Expenses:Food  10.00 USD\n" in _added(ledger)
    assert M not in _added(ledger)
    entry = next(entry for entry in _loaded(ledger) if isinstance(entry, Transaction))
    assert [posting.units.number for posting in entry.postings] == [Decimal("10.00"), Decimal("-10.00")]


def test_a_bulk_amount_subtracts_with_a_typographic_minus_between_numbers(ledger: Path) -> None:
    rows = [
        {
            "date": "2026-01-06",
            "narration": "Lunch",
            "postings": [{"account": "Expenses:Food", "amount": f"10.50{M}0.50 USD"}, {"account": "Assets:Cash"}],
        }
    ]
    path = ledger.parent / "rows.json"
    path.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")

    result = _bea(ledger.parent, "-f", str(ledger), "add", "transactions", "--from", str(path))

    assert result.returncode == 0, result.stderr
    assert '"Lunch" Expenses:Food 10.00 USD' in " ".join(_added(ledger).split())
    assert M not in _added(ledger)
    entry = next(entry for entry in _loaded(ledger) if isinstance(entry, Transaction))
    assert [posting.units.number for posting in entry.postings] == [Decimal("10.00"), Decimal("-10.00")]


def test_a_balance_amount_subtracts_with_a_typographic_minus_between_numbers(ledger: Path) -> None:
    ledger.write_text(BASE + '\n2026-01-10 * "Sale"\n  Assets:Cash  1000.00 USD\n  Income:Gains\n')

    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "balance", "--date", "2026-02-01", "-a", "Assets:Cash"),
        *("--amount", f"1010.00{M}10.00 USD"),
    )

    assert result.returncode == 0, result.stderr
    assert "2026-02-01 balance Assets:Cash 1000.00 USD" in " ".join(ledger.read_text().split())
    assert M not in ledger.read_text()
    balance = next(entry for entry in _loaded(ledger) if isinstance(entry, Balance))
    assert balance.amount.number == Decimal("1000.00")


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        # Beancount reads non-ASCII characters in account components, so a
        # U+2212 after a name character belongs to the name, not the amount.
        (f"Assets:Bank:A{M}B {M}10.00 USD", f"Assets:Bank:A{M}B -10.00 USD"),
        (f"Assets:Q1{M}5 10 USD", f"Assets:Q1{M}5 10 USD"),
        (f"Assets:O'Brien{M}X 10 USD", f"Assets:O'Brien{M}X 10 USD"),
        (f"Assets:X-{M}Y 10 USD", f"Assets:X-{M}Y 10 USD"),
        (f"Assets:Épargne{M}X 10 USD", f"Assets:Épargne{M}X 10 USD"),
        # The account's word keeps its sign while the amount's subtracts (w1/452).
        (f"Assets:Q1{M}5 10.50{M}0.50 USD", f"Assets:Q1{M}5 10.50-0.50 USD"),
    ],
)
def test_a_typographic_minus_inside_an_account_name_stays_as_typed(text: str, expected: str) -> None:
    assert grammar_spelling(text) == expected


def _ledger_with_typographic_minus_account(tmp_path: Path, ascii_twin: bool) -> Path:
    lines = [
        'option "operating_currency" "USD"',
        f"2026-01-01 open Assets:Bank:A{M}B USD",
        "2026-01-01 open Expenses:Food USD",
        "2026-01-01 open Equity:Opening USD",
    ]
    if ascii_twin:
        lines.insert(2, "2026-01-01 open Assets:Bank:A-B USD")
    path = tmp_path / "minus-account.bean"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def test_a_posting_to_a_typographic_minus_account_reaches_it(tmp_path: Path) -> None:
    ledger = _ledger_with_typographic_minus_account(tmp_path, ascii_twin=False)

    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Lunch", "--date", "2026-02-01"),
        *("-p", f"Assets:Bank:A{M}B {M}10.00 USD", "-p", "Expenses:Food"),
    )

    assert result.returncode == 0, result.stderr
    assert f"  Assets:Bank:A{M}B  -10.00 USD\n" in ledger.read_text()
    assert M in ledger.read_text()
    entry = next(entry for entry in _loaded(ledger) if isinstance(entry, Transaction))
    assert [posting.account for posting in entry.postings] == [f"Assets:Bank:A{M}B", "Expenses:Food"]
    assert [posting.units.number for posting in entry.postings] == [Decimal("-10.00"), Decimal("10.00")]


def test_a_posting_to_a_typographic_minus_account_is_not_booked_to_its_ascii_twin(tmp_path: Path) -> None:
    ledger = _ledger_with_typographic_minus_account(tmp_path, ascii_twin=True)

    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Lunch", "--date", "2026-02-01"),
        *("-p", f"Assets:Bank:A{M}B 10.00 USD", "-p", "Expenses:Food"),
    )

    assert result.returncode == 0, result.stderr
    assert f"  Assets:Bank:A{M}B  10.00 USD\n" in ledger.read_text()
    entry = next(entry for entry in _loaded(ledger) if isinstance(entry, Transaction))
    assert [posting.account for posting in entry.postings] == [f"Assets:Bank:A{M}B", "Expenses:Food"]

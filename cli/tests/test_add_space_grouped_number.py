"""A number grouped with a no-break or thin space (`1<U+202F>250.00`) reads as 1250.00 in every `bea` write (w1/399).

Statements, PDFs, spreadsheets in several European locales and chat answers
group thousands with U+00A0 NO-BREAK SPACE, U+202F NARROW NO-BREAK SPACE (the
CLDR group separator for French) or U+2009 THIN SPACE. `bea import` already
read that grouping (w5/906), as every write path reads `1,250.00`, while the
hand-entry paths refused it: `--posting` said to retype the character as a
space, which then failed as `unexpected NUMBER`, and `init --opening-balance`
took the group after it for the currency. Between digits the character is a
thousands separator: grouping in threes is read as such, and anywhere else the
refusal names it and shows the number without it. Between fields the w5/490
refusal stands.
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
from beancount.core.data import Balance, Custom, Price, Transaction

from bea_engine.amounts import grammar_spelling, misgrouped
from bea_engine.amounts import parse_decimal_number as engine_parse_decimal_number
from cli.amounts import parse_decimal_number as frontend_parse_decimal_number
from cli.amounts import ungrouped
from cli.commands.init import _prompted_opening_amount
from cli.errors import UsageError

ROOT = Path(__file__).resolve().parents[1]
NBSP, NNBSP, THIN = "\u00a0", "\u202f", "\u2009"
#: U+2212 MINUS SIGN, read as `-` beside the grouping (w1/397).
M = "\u2212"
SEPARATORS = pytest.mark.parametrize("space", [NBSP, NNBSP, THIN], ids=["U+00A0", "U+202F", "U+2009"])
NAMES = {NBSP: "U+00A0 (No-Break Space)", NNBSP: "U+202F (Narrow No-Break Space)", THIN: "U+2009 (Thin Space)"}
BASE = (
    'option "operating_currency" "USD"\n'
    "2026-01-01 open Assets:Checking USD\n"
    "2026-01-01 open Assets:Broker\n"
    "2026-01-01 open Expenses:Rent USD\n"
    "2026-01-01 open Equity:Opening USD\n"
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


def _rule(space: str, typed_number: str) -> str:
    """The sentence every refusal ends with, quoting the example as Python's repr shows it."""
    return (
        "Between digits it is read only as a thousands separator, in groups of three such as "
        f"{'1' + space + '250.00'!r}; write this number as {typed_number}."
    )


def _refusal(space: str, typed_number: str) -> str:
    return f"holds {NAMES[space]} between digits. {_rule(space, typed_number)}"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (f"Expenses:Rent 1{NNBSP}250.00 USD", "Expenses:Rent 1250.00 USD"),
        (f"Expenses:Rent -12{NBSP}345{NBSP}678.90 USD", "Expenses:Rent -12345678.90 USD"),
        (f"Expenses:Rent {M}1{THIN}250 USD", "Expenses:Rent -1250 USD"),
        (f"Assets:Broker 2 HOOL {{1{NNBSP}000 USD}} @ 1{NNBSP}100 USD", "Assets:Broker 2 HOOL {1000 USD} @ 1100 USD"),
        (f"1{NNBSP}250.00 ~ 1{NNBSP}000 USD", "1250.00 ~ 1000 USD"),
        (f"10/1{NNBSP}000 USD", "10/1000 USD"),
        # Between fields it is no grouping: after an account's digits, or as
        # the field separator itself.
        (f"Assets:US:401{NBSP}250 USD", f"Assets:US:401{NBSP}250 USD"),
        (f"Assets:Bank-401{NBSP}250 USD", f"Assets:Bank-401{NBSP}250 USD"),
        (f"Expenses:Rent{NBSP}5 USD", f"Expenses:Rent{NBSP}5 USD"),
        (f"Expenses:Rent 1{NNBSP}250.00{NNBSP}USD", f"Expenses:Rent 1250.00{NNBSP}USD"),
        # Not grouping in threes, so left for the refusal.
        (f"Expenses:Rent 12{NNBSP}50.00 USD", f"Expenses:Rent 12{NNBSP}50.00 USD"),
        (f"Expenses:Rent 1{NNBSP}250{NBSP}000 USD", f"Expenses:Rent 1{NNBSP}250{NBSP}000 USD"),
        # Text stays as typed: a lot label.
        (f'1 HOOL {{2 USD, "lot 1{NNBSP}250"}}', f'1 HOOL {{2 USD, "lot 1{NNBSP}250"}}'),
    ],
)
def test_the_grammar_reads_space_grouping_in_threes(text: str, expected: str) -> None:
    assert grammar_spelling(text) == expected


@pytest.mark.parametrize(
    ("text", "found"),
    [
        (f"Expenses:Rent 12{NNBSP}50.00 USD", (16, "1250.00")),
        (f"1{NNBSP}250.000{NNBSP}5 USD", (1, "1250.0005")),
        (f"1{NNBSP}2500 USD", (1, "12500")),
        (f"1{NNBSP}250 USD", None),
        (f"Assets:US:401{NBSP}250 USD", None),
        (f'"12{NNBSP}50" USD', None),
    ],
)
def test_misgrouping_is_found_only_inside_a_number(text: str, found: tuple[int, str] | None) -> None:
    assert misgrouped(text) == found


@SEPARATORS
@pytest.mark.parametrize(
    ("typed", "number"),
    [
        ("1{}250.00", Decimal("1250.00")),
        (" -12{0}345{0}678.90 ", Decimal("-12345678.90")),
        (M + "1{}000", Decimal(-1000)),
    ],
)
def test_both_decimal_parsers_read_space_grouping(space: str, typed: str, number: Decimal) -> None:
    text = typed.format(space)
    assert frontend_parse_decimal_number(text) == number
    assert engine_parse_decimal_number(text) == number


@SEPARATORS
@pytest.mark.parametrize(
    ("typed", "without"), [("12{}50.00", "1250.00"), ("1{}2500", "12500"), ("1{0}250{0}5", "12505")]
)
def test_both_decimal_parsers_name_a_misplaced_separator(space: str, typed: str, without: str) -> None:
    text = typed.format(space)
    expected = f"Invalid amount {text!r}: it {_refusal(space, without)}"
    with pytest.raises(UsageError) as frontend:
        frontend_parse_decimal_number(text)
    assert str(frontend.value) == expected
    with pytest.raises(ValueError) as engine:
        engine_parse_decimal_number(text)
    assert str(engine.value) == expected


def test_a_structured_number_keeps_refusing_grouping() -> None:
    # Like `1,250`, a structured field is converted as written, so it stays ungrouped.
    with pytest.raises(ValueError, match="Use finite decimal notation"):
        engine_parse_decimal_number(f"1{NNBSP}250", grouping=False)


def test_ascii_spaces_inside_a_number_stay_refused() -> None:
    # Refused, never read as grouping; since w1/607 the refusal names the number to write.
    with pytest.raises(UsageError, match="it holds a space between digits.*write this number as 1250.00"):
        frontend_parse_decimal_number("1 250.00")
    assert ungrouped("Assets:Checking 1 250.00", "x") == "Assets:Checking 1 250.00"


@SEPARATORS
def test_the_opening_balance_prompt_reads_grouping(space: str) -> None:
    parse = _prompted_opening_amount("USD")
    assert parse(f"1{space}250.00") == Decimal("1250.00")
    assert parse(f"1{space}250.00 USD") == Decimal("1250.00")


@SEPARATORS
def test_a_posting_writes_the_grouped_number(ledger: Path, space: str) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Rent", "--date", "2026-01-05"),
        *("-p", f"Expenses:Rent 1{space}250.00 USD", "-p", "Assets:Checking"),
    )

    assert result.returncode == 0, result.stderr
    assert "  Expenses:Rent  1250.00 USD\n" in _added(ledger)
    entry = next(entry for entry in _loaded(ledger) if isinstance(entry, Transaction))
    assert [posting.units.number for posting in entry.postings] == [Decimal("1250.00"), Decimal("-1250.00")]


@SEPARATORS
def test_a_lot_and_price_write_the_grouped_numbers(ledger: Path, space: str) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Buy", "--date", "2026-01-05"),
        *("-p", f"Assets:Broker 2 HOOL {{1{space}000 USD}}", "-p", f"Assets:Checking -2{space}000 USD"),
    )

    assert result.returncode == 0, result.stderr
    words = " ".join(_added(ledger).split())
    assert "Assets:Broker 2 HOOL {1000 USD} Assets:Checking -2000 USD" in words
    _loaded(ledger)


@SEPARATORS
def test_a_balance_amount_and_tolerance_write_the_grouped_numbers(ledger: Path, space: str) -> None:
    ledger.write_text(BASE + '\n2026-01-05 * "Overdraft"\n  Expenses:Rent  1250.00 USD\n  Assets:Checking\n')

    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "balance", "--date", "2026-01-06", "-a", "Assets:Checking"),
        *("--amount", f"-1{space}250.00 ~ 1{space}000 USD"),
    )

    assert result.returncode == 0, result.stderr
    balance = next(entry for entry in _loaded(ledger) if isinstance(entry, Balance))
    assert (balance.amount.number, balance.tolerance) == (Decimal("-1250.00"), Decimal("1000"))


@SEPARATORS
def test_a_bulk_amount_writes_the_grouped_number(ledger: Path, space: str) -> None:
    rows = [
        {
            "date": "2026-01-05",
            "narration": "Rent",
            "postings": [{"account": "Expenses:Rent", "amount": f"1{space}250.00 USD"}, {"account": "Assets:Checking"}],
        },
        {
            "date": "2026-01-06",
            "narration": "Buy",
            "postings": [
                {"account": "Assets:Broker", "amount": f"2 HOOL {{1{space}000 USD}}"},
                {"account": "Assets:Checking", "amount": f"{M}2{space}000 USD"},
            ],
        },
    ]
    path = ledger.parent / "rows.json"
    path.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")

    result = _bea(ledger.parent, "-f", str(ledger), "add", "transactions", "--from", str(path))

    assert result.returncode == 0, result.stderr
    words = " ".join(_added(ledger).split())
    assert '"Rent" Expenses:Rent 1250.00 USD Assets:Checking' in words
    assert '"Buy" Assets:Broker 2 HOOL {1000 USD} Assets:Checking -2000 USD' in words
    assert space not in _added(ledger)
    _loaded(ledger)


@SEPARATORS
def test_a_price_amount_writes_the_grouped_number(ledger: Path, space: str) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "price", "--date", "2026-01-05", "-c", "EUR", "--amount", f"1{space}234.5 USD"),
    )

    assert result.returncode == 0, result.stderr
    price = next(entry for entry in _loaded(ledger) if isinstance(entry, Price))
    assert (price.amount.number, price.amount.currency) == (Decimal("1234.5"), "USD")


@SEPARATORS
def test_custom_number_and_amount_values_write_the_grouped_numbers(ledger: Path, space: str) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "custom", "-t", "goal", "--date", "2026-01-05"),
        *("--value", f"number:12{space}345{space}678.90", "--value", f"amount:1{space}000 USD"),
    )

    assert result.returncode == 0, result.stderr
    custom = next(entry for entry in _loaded(ledger) if isinstance(entry, Custom))
    assert [value.value for value in custom.values][0] == Decimal("12345678.90")
    assert custom.values[1].value.number == Decimal("1000")


@SEPARATORS
def test_an_opening_balance_writes_the_grouped_number(tmp_path: Path, space: str) -> None:
    books = tmp_path / "books.bean"

    result = _bea(
        tmp_path,
        *("--no-input", "-f", str(books), "init", "--currency", "USD", "--date", "2026-01-01"),
        *("--opening-balance", f"Assets:Checking 1{space}250.00"),
        *("--opening-balance", f"Liabilities:CreditCard -2{space}500 USD"),
    )

    assert result.returncode == 0, result.stderr
    text = books.read_text()
    assert "Assets:Checking         1250.00 USD" in text
    assert "Liabilities:CreditCard    -2500 USD" in text
    _loaded(books)


def _rows(path: Path, amount: str) -> Path:
    rows = [{"date": "2026-01-05", "postings": [{"account": "Expenses:Rent", "amount": amount}]}]
    rows[0]["postings"].append({"account": "Assets:Checking"})
    file = path / "rows.json"
    file.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    return file


@pytest.mark.parametrize(
    ("space", "args", "message", "status"),
    [
        (NNBSP, ("add", "transaction", "Rent", "--date", "2026-01-05", "-p", "Expenses:Rent 12{}50.00 USD",
                 "-p", "Assets:Checking"),
         "--posting 1 holds {name} between digits at character 17: 'Expenses:Rent 12{shown}50.00 USD'. {rule} "
         "Nothing was written.", 2),
        (NBSP, ("add", "balance", "--date", "2026-01-06", "-a", "Assets:Checking", "--amount", "12{}50.00 ~ 1 USD"),
         "--amount '12{shown}50.00 ~ 1 USD' holds {name} between digits. {rule} Nothing was written.", 2),
        (THIN, ("add", "transactions", "--from", "ROWS:12{}50.00 USD"),
         "amount '12{shown}50.00 USD' holds {name} between digits. {rule}", 1),
        (NNBSP, ("add", "price", "--date", "2026-01-05", "-c", "EUR", "--amount", "12{}50.00 USD"),
         "Amount '12{shown}50.00 USD' holds {name} between digits. {rule}", 2),
        (NBSP, ("add", "custom", "-t", "budget", "--date", "2026-01-05", "--value", "number:12{}50.00"),
         "Invalid amount '12{shown}50.00': it holds {name} between digits. {rule}", 2),
    ],
)  # fmt: skip
def test_a_misplaced_separator_is_named_with_the_number_without_it(
    ledger: Path, space: str, args: tuple[str, ...], message: str, status: int
) -> None:
    typed = [
        str(_rows(ledger.parent, arg[5:].format(space))) if arg.startswith("ROWS:") else arg.format(space)
        for arg in args
    ]

    result = _bea(ledger.parent, "-f", str(ledger), *typed)

    assert result.returncode == status, result.stderr
    expected = message.format(name=NAMES[space], shown=repr(space)[1:-1], rule=_rule(space, "1250.00"))
    assert expected in " ".join(result.stderr.split()), result.stderr
    assert "Retype it as a space" not in result.stderr
    assert ledger.read_text() == BASE


def test_a_misplaced_opening_balance_separator_is_named(tmp_path: Path) -> None:
    books = tmp_path / "books.bean"

    result = _bea(
        tmp_path,
        *("--no-input", "-f", str(books), "init", "--currency", "USD"),
        *("--opening-balance", f"Assets:Checking 12{NNBSP}50.00"),
    )

    assert result.returncode == 2, result.stderr
    expected = f"--opening-balance 'Assets:Checking 12\\u202f50.00' {_refusal(NNBSP, '1250.00')}"
    assert expected in " ".join(result.stderr.split()), result.stderr
    assert "operating currency" not in result.stderr
    assert not books.exists()


@SEPARATORS
def test_a_separator_between_fields_keeps_its_refusal(ledger: Path, space: str) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Rent", "--date", "2026-01-05"),
        *("-p", f"Expenses:Rent 1{space}250.00{space}USD", "-p", "Assets:Checking"),
    )

    assert result.returncode == 2, result.stderr
    assert f"--posting 1 holds {NAMES[space]} at character 23" in result.stderr
    assert "Retype it as a space" in result.stderr
    assert ledger.read_text() == BASE


def test_ascii_spaces_inside_a_posting_number_stay_refused(ledger: Path) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Rent", "--date", "2026-01-05"),
        *("-p", "Expenses:Rent 1 250.00 USD", "-p", "Assets:Checking"),
    )

    assert result.returncode == 2, result.stderr
    # Since w1/607 the refusal names the number whole, never the grammar's `unexpected NUMBER`.
    assert "Invalid amount '1 250.00': it holds a space between digits" in result.stderr
    assert "unexpected NUMBER" not in result.stderr
    assert ledger.read_text() == BASE

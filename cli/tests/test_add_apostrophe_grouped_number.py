"""A number grouped with an apostrophe (`1'250.00`, `1’250.00`) reads as 1250.00 in every `bea` write (w1/411).

Swiss and Liechtenstein banks group thousands with an apostrophe, and macOS
and iOS smart punctuation often turn it into U+2019 RIGHT SINGLE QUOTATION
MARK. `bea import` already read both as a thousands separator, while the
typed write paths refused them: `--posting`, `add balance --amount` and a
bulk `amount` with a raw `Invalid token: ''250.00'`, the rest as non-decimal.
Between digits the apostrophe now follows w1/399's rule for no-break spaces:
grouping in threes is read as such, and anywhere else the refusal names it and
shows the number without it.

A grouped number inside amount arithmetic is read the way the grammar reads
it, so a divisor such as `(1'000 - 1'000)`, or w1/399's `(1<U+202F>000 -
1<U+202F>000)`, is refused before Beancount's parser crashes on it.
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

from bea_engine.amounts import grammar_spelling, misgrouped, refuse_scientific_notation, refuse_zero_divisor
from bea_engine.amounts import parse_decimal_number as engine_parse_decimal_number
from cli.amounts import check_decimal_notation, ungrouped
from cli.amounts import parse_decimal_number as frontend_parse_decimal_number
from cli.commands.init import _prompted_opening_amount
from cli.errors import UsageError

ROOT = Path(__file__).resolve().parents[1]
ASCII, CURLY = "'", "\u2019"
#: U+2212 MINUS SIGN (w1/397) and U+202F NARROW NO-BREAK SPACE (w1/399), read beside the apostrophe.
M, NNBSP = "\u2212", "\u202f"
APOSTROPHES = pytest.mark.parametrize("mark", [ASCII, CURLY], ids=["U+0027", "U+2019"])
NAMES = {ASCII: "U+0027 (Apostrophe)", CURLY: "U+2019 (Right Single Quotation Mark)"}
BASE = (
    'option "operating_currency" "CHF"\n'
    "2026-01-01 open Assets:Checking CHF\n"
    "2026-01-01 open Assets:Broker\n"
    "2026-01-01 open Expenses:Rent CHF\n"
    "2026-01-01 open Equity:Opening CHF\n"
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


def _rule(mark: str, typed_number: str) -> str:
    """The sentence every refusal ends with, quoting the example as Python's repr shows it."""
    return (
        "Between digits it is read only as a thousands separator, in groups of three such as "
        f"{'1' + mark + '250.00'!r}; write this number as {typed_number}."
    )


def _refusal(mark: str, typed_number: str) -> str:
    return f"holds {NAMES[mark]} between digits. {_rule(mark, typed_number)}"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Expenses:Rent 1'250.00 CHF", "Expenses:Rent 1250.00 CHF"),
        ("Expenses:Rent -12'345'678.90 CHF", "Expenses:Rent -12345678.90 CHF"),
        (f"Expenses:Rent {M}1{CURLY}250 CHF", "Expenses:Rent -1250 CHF"),
        (f"Assets:Broker 2 HOOL {{1'000 CHF}} @ 1{CURLY}100 CHF", "Assets:Broker 2 HOOL {1000 CHF} @ 1100 CHF"),
        ("5'000.00 ~ 1'000 CHF", "5000.00 ~ 1000 CHF"),
        ("10/1'000 CHF", "10/1000 CHF"),
        ("1'000 + 250 CHF", "1000 + 250 CHF"),
        # Inside a name or currency it is no grouping: Beancount reads U+2019
        # in account components, and `'` in a currency.
        (f"Assets:Fund{CURLY}1{CURLY}000 10 CHF", f"Assets:Fund{CURLY}1{CURLY}000 10 CHF"),
        (f"Assets:Joe{CURLY}s 10 CHF", f"Assets:Joe{CURLY}s 10 CHF"),
        ("10 X1'000", "10 X1'000"),
        # Not grouping in threes, or two separators mixed, so left for the refusal.
        ("Expenses:Rent 12'50.00 CHF", "Expenses:Rent 12'50.00 CHF"),
        (f"Expenses:Rent 1'250{CURLY}000 CHF", f"Expenses:Rent 1'250{CURLY}000 CHF"),
        # Text stays as typed: a lot label.
        ('1 HOOL {2 CHF, "a\'b"}', '1 HOOL {2 CHF, "a\'b"}'),
        ('1 HOOL {2 CHF, "lot 1\'250"}', '1 HOOL {2 CHF, "lot 1\'250"}'),
    ],
)
def test_the_grammar_reads_apostrophe_grouping_in_threes(text: str, expected: str) -> None:
    assert grammar_spelling(text) == expected


@pytest.mark.parametrize(
    ("text", "found"),
    [
        ("Expenses:Rent 12'50.00 CHF", (16, "1250.00")),
        (f"1{CURLY}2500 CHF", (1, "12500")),
        ("1'250.000'5 CHF", (1, "1250.0005")),
        ("1'250 CHF", None),
        ("'1250' CHF", None),
        ('"12\'50" CHF', None),
    ],
)
def test_apostrophe_misgrouping_is_found_only_inside_a_number(text: str, found: tuple[int, str] | None) -> None:
    assert misgrouped(text) == found


@APOSTROPHES
@pytest.mark.parametrize(
    ("typed", "number"),
    [
        ("1{}250.00", Decimal("1250.00")),
        (" -12{0}345{0}678.90 ", Decimal("-12345678.90")),
        (M + "1{}000", Decimal(-1000)),
    ],
)
def test_both_decimal_parsers_read_apostrophe_grouping(mark: str, typed: str, number: Decimal) -> None:
    text = typed.format(mark)
    assert frontend_parse_decimal_number(text) == number
    assert engine_parse_decimal_number(text) == number


@APOSTROPHES
@pytest.mark.parametrize(("typed", "without"), [("12{}50.00", "1250.00"), ("1{}2500", "12500")])
def test_both_decimal_parsers_name_a_misplaced_apostrophe(mark: str, typed: str, without: str) -> None:
    text = typed.format(mark)
    expected = f"Invalid amount {text!r}: it {_refusal(mark, without)}"
    with pytest.raises(UsageError) as frontend:
        frontend_parse_decimal_number(text)
    assert str(frontend.value) == expected
    with pytest.raises(ValueError) as engine:
        engine_parse_decimal_number(text)
    assert str(engine.value) == expected


def test_a_structured_number_keeps_refusing_an_apostrophe() -> None:
    # Like `1,250`, a structured field is converted as written, so it stays ungrouped.
    with pytest.raises(ValueError, match="Use finite decimal notation"):
        engine_parse_decimal_number("1'250", grouping=False)


@APOSTROPHES
def test_the_opening_balance_prompt_reads_apostrophe_grouping(mark: str) -> None:
    parse = _prompted_opening_amount("CHF")
    assert parse(f"1{mark}250.00") == Decimal("1250.00")
    assert parse(f"1{mark}250.00 CHF") == Decimal("1250.00")
    assert ungrouped(f"Assets:Checking 1{mark}250.00", "x") == "Assets:Checking 1250.00"


@pytest.mark.parametrize("group", ["1'000", f"1{CURLY}000", f"1{NNBSP}000"], ids=["U+0027", "U+2019", "U+202F"])
def test_a_grouped_zero_divisor_is_refused_on_both_sides(group: str) -> None:
    # The grammar reads `(1'000 - 1'000)` as 0, and its parser crashes on a zero divisor.
    text = f"10/({group} - {group}) CHF"
    with pytest.raises(UsageError, match="Division by zero"):
        check_decimal_notation(text)
    with pytest.raises(ValueError, match="Division by zero"):
        refuse_zero_divisor(text)
    check_decimal_notation(f"10/({group} - 1) CHF")
    refuse_zero_divisor(f"10/({group} - 1) CHF")


def test_a_grouped_exponent_is_named_whole() -> None:
    with pytest.raises(UsageError, match="Scientific notation '1000e5'"):
        check_decimal_notation("Expenses:Rent 1'000e5 CHF")
    with pytest.raises(ValueError, match="Scientific notation '1000e5'"):
        refuse_scientific_notation("1'000e5 CHF")


@APOSTROPHES
def test_a_posting_writes_the_grouped_number(ledger: Path, mark: str) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Rent", "--date", "2026-01-05"),
        *("-p", f"Expenses:Rent 1{mark}250.00 CHF", "-p", "Assets:Checking"),
    )

    assert result.returncode == 0, result.stderr
    assert "  Expenses:Rent  1250.00 CHF\n" in _added(ledger)
    entry = next(entry for entry in _loaded(ledger) if isinstance(entry, Transaction))
    assert [posting.units.number for posting in entry.postings] == [Decimal("1250.00"), Decimal("-1250.00")]


@APOSTROPHES
def test_a_lot_price_and_arithmetic_write_the_grouped_numbers(ledger: Path, mark: str) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Buy", "--date", "2026-01-05"),
        *("-p", f"Assets:Broker 2 HOOL {{1{mark}000 CHF}} @ 1{mark}100 CHF"),
        *("-p", f"Assets:Checking -1{mark}000 - 1{mark}000 CHF"),
    )

    assert result.returncode == 0, result.stderr
    words = " ".join(_added(ledger).split())
    assert "Assets:Broker 2 HOOL {1000 CHF} @ 1100 CHF Assets:Checking -2000 CHF" in words
    _loaded(ledger)


@APOSTROPHES
def test_a_balance_amount_and_tolerance_write_the_grouped_numbers(ledger: Path, mark: str) -> None:
    ledger.write_text(BASE + '\n2026-01-05 * "Overdraft"\n  Expenses:Rent  1250.00 CHF\n  Assets:Checking\n')

    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "balance", "--date", "2026-01-06", "-a", "Assets:Checking"),
        *("--amount", f"-1{mark}250.00 ~ 1{mark}000 CHF"),
    )

    assert result.returncode == 0, result.stderr
    balance = next(entry for entry in _loaded(ledger) if isinstance(entry, Balance))
    assert (balance.amount.number, balance.tolerance) == (Decimal("-1250.00"), Decimal("1000"))


@APOSTROPHES
def test_a_bulk_amount_writes_the_grouped_number(ledger: Path, mark: str) -> None:
    rows = [
        {
            "date": "2026-01-05",
            "narration": "Rent",
            "postings": [{"account": "Expenses:Rent", "amount": f"1{mark}250.00 CHF"}, {"account": "Assets:Checking"}],
        },
        {
            "date": "2026-01-06",
            "narration": "Buy",
            "postings": [
                {"account": "Assets:Broker", "amount": f"2 HOOL {{1{mark}000 CHF}}"},
                {"account": "Assets:Checking", "amount": f"{M}2{mark}000 CHF"},
            ],
        },
    ]
    path = ledger.parent / "rows.json"
    path.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")

    result = _bea(ledger.parent, "-f", str(ledger), "add", "transactions", "--from", str(path))

    assert result.returncode == 0, result.stderr
    words = " ".join(_added(ledger).split())
    assert '"Rent" Expenses:Rent 1250.00 CHF Assets:Checking' in words
    assert '"Buy" Assets:Broker 2 HOOL {1000 CHF} Assets:Checking -2000 CHF' in words
    assert mark not in _added(ledger)
    _loaded(ledger)


@APOSTROPHES
def test_a_price_amount_writes_the_grouped_number(ledger: Path, mark: str) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "price", "--date", "2026-01-05", "-c", "EUR", "--amount", f"1{mark}250.00 CHF"),
    )

    assert result.returncode == 0, result.stderr
    price = next(entry for entry in _loaded(ledger) if isinstance(entry, Price))
    assert (price.amount.number, price.amount.currency) == (Decimal("1250.00"), "CHF")


@APOSTROPHES
def test_custom_number_and_amount_values_write_the_grouped_numbers(ledger: Path, mark: str) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "custom", "-t", "goal", "--date", "2026-01-05"),
        *("--value", f"number:12{mark}345{mark}678.90", "--value", f"amount:1{mark}000 CHF"),
    )

    assert result.returncode == 0, result.stderr
    custom = next(entry for entry in _loaded(ledger) if isinstance(entry, Custom))
    assert custom.values[0].value == Decimal("12345678.90")
    assert custom.values[1].value.number == Decimal("1000")


@APOSTROPHES
def test_an_opening_balance_writes_the_grouped_number(tmp_path: Path, mark: str) -> None:
    books = tmp_path / "books.bean"

    result = _bea(
        tmp_path,
        *("--no-input", "-f", str(books), "init", "--currency", "CHF", "--date", "2026-01-01"),
        *("--opening-balance", f"Assets:Checking 1{mark}250.00"),
        *("--opening-balance", f"Liabilities:CreditCard -2{mark}500 CHF"),
    )

    assert result.returncode == 0, result.stderr
    text = books.read_text()
    assert "Assets:Checking         1250.00 CHF" in text
    assert "Liabilities:CreditCard    -2500 CHF" in text
    _loaded(books)


def _rows(path: Path, amount: str) -> Path:
    rows = [{"date": "2026-01-05", "postings": [{"account": "Expenses:Rent", "amount": amount}]}]
    rows[0]["postings"].append({"account": "Assets:Checking"})
    file = path / "rows.json"
    file.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    return file


@APOSTROPHES
@pytest.mark.parametrize(
    ("args", "message", "status"),
    [
        (("add", "transaction", "Rent", "--date", "2026-01-05", "-p", "Expenses:Rent 12{}50.00 CHF",
          "-p", "Assets:Checking"),
         "--posting 1 holds {name} between digits at character 17: {typed}. {rule} Nothing was written.", 2),
        (("add", "balance", "--date", "2026-01-06", "-a", "Assets:Checking", "--amount", "12{}50.00 ~ 1 CHF"),
         "--amount {typed} holds {name} between digits. {rule} Nothing was written.", 2),
        (("add", "transactions", "--from", "ROWS:12{}50.00 CHF"),
         "amount {typed} holds {name} between digits. {rule}", 1),
        (("add", "price", "--date", "2026-01-05", "-c", "EUR", "--amount", "12{}50.00 CHF"),
         "Amount {typed} holds {name} between digits. {rule}", 2),
        (("add", "custom", "-t", "budget", "--date", "2026-01-05", "--value", "number:12{}50.00"),
         "Invalid amount {typed}: it holds {name} between digits. {rule}", 2),
    ],
)  # fmt: skip
def test_a_misplaced_apostrophe_is_named_with_the_number_without_it(
    ledger: Path, mark: str, args: tuple[str, ...], message: str, status: int
) -> None:
    typed = [
        str(_rows(ledger.parent, arg[5:].format(mark))) if arg.startswith("ROWS:") else arg.format(mark) for arg in args
    ]
    # The refused input as the message quotes it: the flag's value, or the bulk amount.
    quoted = next(arg for arg in args if "{}" in arg).removeprefix("ROWS:").removeprefix("number:").format(mark)

    result = _bea(ledger.parent, "-f", str(ledger), *typed)

    assert result.returncode == status, result.stderr
    expected = message.format(name=NAMES[mark], typed=repr(quoted), rule=_rule(mark, "1250.00"))
    assert expected in " ".join(result.stderr.split()), result.stderr
    assert "Invalid token" not in result.stderr
    assert ledger.read_text() == BASE


@APOSTROPHES
def test_a_misplaced_opening_balance_apostrophe_is_named(tmp_path: Path, mark: str) -> None:
    books = tmp_path / "books.bean"
    balance = f"Assets:Checking 12{mark}50.00"

    result = _bea(
        tmp_path,
        *("--no-input", "-f", str(books), "init", "--currency", "CHF"),
        *("--opening-balance", balance),
    )

    assert result.returncode == 2, result.stderr
    expected = f"--opening-balance {balance!r} {_refusal(mark, '1250.00')}"
    assert expected in " ".join(result.stderr.split()), result.stderr
    assert not books.exists()


@APOSTROPHES
def test_a_grouped_zero_divisor_never_reaches_the_parser(ledger: Path, mark: str) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Rent", "--date", "2026-01-05"),
        *("-p", f"Expenses:Rent 10/(1{mark}000 - 1{mark}000) CHF", "-p", "Assets:Checking"),
    )

    assert result.returncode == 2, result.stderr
    assert "Division by zero" in result.stderr
    assert "SIGSEGV" not in result.stderr
    assert ledger.read_text() == BASE

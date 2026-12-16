"""A number grouped in threes before a decimal comma (`1 250,50`, `1'250,50`) is refused for the comma (w1/413).

French and Belgian statements write `1<U+202F>250,50` (or U+00A0 between the
groups) and Swiss ones `1'250,50`. Every typed write path refused that number
for its well-placed group separator and suggested `1250,50`, which the comma
rule refused next. These flags take a decimal point, so the refusal now names
the decimal comma and suggests the point-decimal number `bea import` reads
from the same text, and pasting that suggestion is accepted. A separator that
really is out of place (`12'50`) keeps w1/399's and w1/411's message.

The follow-up refusal of `-1250,50` also quotes the minus the user typed: the
lexer reads the sign as a token of its own and quoted `'1250,50'`.

A U+2212 MINUS SIGN before the refused number is its sign too, as it is on
every one of these paths (w1/397): the suggestion left it out, so pasting
`1250.50` for a typed `−1 250,50` booked the amount the other way (w1/414).
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from decimal import Decimal
from pathlib import Path

import pytest
import typer
from beancount import loader

from bea_engine.amounts import group_separator_indexes, misgrouped
from bea_engine.amounts import parse_decimal_number as engine_parse_decimal_number
from bea_engine.query import readable_parser_message
from cli.amounts import parse_decimal_number as frontend_parse_decimal_number
from cli.amounts import ungrouped
from cli.commands.init import _prompted_opening_amount
from cli.errors import UsageError

ROOT = Path(__file__).resolve().parents[1]
NNBSP, NBSP, ASCII, CURLY = "\u202f", "\u00a0", "'", "\u2019"
SEPARATORS = pytest.mark.parametrize("mark", [NNBSP, NBSP, ASCII, CURLY], ids=["U+202F", "U+00A0", "U+0027", "U+2019"])
RULE = (
    "A comma is read only as a thousands separator between groups of three digits, such as '1,538.25', "
    "so the fraction goes after a decimal point; write this number as {}."
)
BASE = (
    'option "operating_currency" "EUR"\n'
    "2026-01-01 open Assets:Checking EUR\n"
    "2026-01-01 open Expenses:Rent EUR\n"
    "2026-01-01 open Equity:Opening EUR\n"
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


@SEPARATORS
@pytest.mark.parametrize(
    ("typed", "found"),
    [
        ("Expenses:Rent 1{}250,50 EUR", (19, "1250.50")),
        ("-1{}250,50 EUR", (6, "-1250.50")),
        ("1{0}250{0}000,50 EUR", (9, "1250000.50")),
        ("12{}50 EUR", (2, "1250")),
        ("1{}250.00 EUR", None),
    ],
)
def test_the_decimal_comma_after_grouping_is_what_is_found(
    mark: str, typed: str, found: tuple[int, str] | None
) -> None:
    text = typed.format(mark)
    assert misgrouped(text) == found
    if found is not None and text[found[0]] == ",":
        # The separators group in threes, so a field-separator check skips them.
        assert {index for index, character in enumerate(text) if character == mark} <= group_separator_indexes(text)


@SEPARATORS
@pytest.mark.parametrize(("typed", "suggested"), [("1{}250,50", "1250.50"), ("-1{}250,50", "-1250.50")])
def test_both_decimal_parsers_name_the_decimal_comma_and_accept_their_suggestion(
    mark: str, typed: str, suggested: str
) -> None:
    text = typed.format(mark)
    expected = f"Invalid amount {text!r}: it holds a decimal comma. {RULE.format(suggested)}"
    with pytest.raises(UsageError) as frontend:
        frontend_parse_decimal_number(text)
    assert str(frontend.value) == expected
    with pytest.raises(ValueError) as engine:
        engine_parse_decimal_number(text)
    assert str(engine.value) == expected
    assert frontend_parse_decimal_number(suggested) == engine_parse_decimal_number(suggested) == Decimal(suggested)


@pytest.mark.parametrize("mark", [NNBSP, ASCII], ids=["U+202F", "U+0027"])
def test_a_misplaced_separator_keeps_its_own_message(mark: str) -> None:
    text = f"12{mark}50"
    for parse, error in ((frontend_parse_decimal_number, UsageError), (engine_parse_decimal_number, ValueError)):
        with pytest.raises(error, match=r"between digits\. Between digits .* write this number as 1250\.$"):
            parse(text)
        assert parse(f"1{mark}250.00") == Decimal("1250.00")


@SEPARATORS
def test_the_opening_balance_prompt_names_the_decimal_comma(mark: str) -> None:
    parse = _prompted_opening_amount("EUR")
    with pytest.raises(typer.BadParameter, match=r"holds a decimal comma\. .* write this number as 1250\.50\.$"):
        parse(f"1{mark}250,50 EUR")
    assert parse("1250.50 EUR") == Decimal("1250.50")
    with pytest.raises(UsageError, match="write this number as -1250.50"):
        ungrouped(f"Assets:Checking -1{mark}250,50", "x")


@pytest.mark.parametrize(
    ("message", "text", "quoted", "number"),
    [
        ("ValueError: Invalid number format: '1250,50'", "Expenses:Rent -1250,50 EUR", "-1250,50", "-1250.50"),
        ("Invalid number format: '1250,50'", "-1250,50 ~ 1 EUR", "-1250,50", "-1250.50"),
        ("Invalid number format: '1250,50'", "Expenses:Rent \u22121250,50 EUR", "\u22121250,50", "-1250.50"),
        ("Invalid number format: '1250,50'", "Expenses:Rent 1250,50 EUR", "1250,50", "1250.50"),
        # A minus after a name character belongs to the name.
        ("Invalid number format: '1250,50'", "Assets:A-1250,50 EUR", "1250,50", "1250.50"),
        ("syntax error, unexpected COMMA", "Expenses:Rent -1.234,56 EUR", "-1.234,56", "-1234.56"),
        ("syntax error, unexpected COMMA", "Expenses:Rent -4,50 EUR", "-4,50", "-4.50"),
    ],
)
def test_the_comma_refusal_quotes_the_sign_that_was_typed(message: str, text: str, quoted: str, number: str) -> None:
    # The number to write keeps that sign too, a U+2212 written as `-` (w1/606).
    readable = readable_parser_message(message, text=text)
    assert readable == f"Invalid amount {quoted!r}: it holds a decimal comma. {RULE.format(number)}"


def test_a_correctly_grouped_signed_number_is_not_blamed_for_a_later_comma() -> None:
    # w1/370: the comma after the amount is a stray one, not a decimal comma.
    readable = readable_parser_message("syntax error, unexpected COMMA", text="Expenses:Rent -1,000.00 EUR, x")
    assert readable.startswith("Unexpected ',' after 'Expenses:Rent -1,000.00 EUR'")


def _rows(path: Path, amount: str) -> str:
    rows = [{"date": "2026-02-01", "narration": "Loyer", "postings": [{"account": "Expenses:Rent", "amount": amount}]}]
    rows[0]["postings"].append({"account": "Assets:Checking"})
    file = path / "rows.json"
    file.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    return str(file)


#: Each typed write path, with `{}` where the number goes and the subject the refusal starts with.
PATHS = pytest.mark.parametrize(
    ("args", "subject", "status"),
    [
        (("add", "transaction", "Loyer", "--date", "2026-02-01", "-p", "Expenses:Rent {} EUR",
          "-p", "Assets:Checking"),
         "--posting 1 holds a decimal comma at character {position}: {typed}.", 2),
        (("add", "balance", "--date", "2026-02-02", "-a", "Assets:Checking", "--amount", "-{} EUR"),
         "--amount {typed} holds a decimal comma.", 2),
        (("add", "transactions", "--from", "ROWS:{} EUR"), "amount {typed} holds a decimal comma.", 1),
        (("add", "price", "--date", "2026-02-02", "-c", "CHF", "--amount", "{} EUR"),
         "Amount {typed} holds a decimal comma.", 2),
        (("add", "custom", "-t", "goal", "--date", "2026-02-02", "--value", "amount:{} EUR"),
         "Amount {typed} holds a decimal comma.", 2),
        (("init", "--currency", "EUR", "--date", "2026-01-01", "--opening-balance", "Assets:Checking {}"),
         "--opening-balance {typed} holds a decimal comma.", 2),
    ],
    ids=["posting", "balance", "bulk", "price", "custom", "opening-balance"],
)  # fmt: skip


def _command(ledger: Path, args: tuple[str, ...], number: str) -> list[str]:
    typed = [
        str(_rows(ledger.parent, arg[5:].format(number))) if arg.startswith("ROWS:") else arg.format(number)
        for arg in args
    ]
    if args[0] == "init":
        return ["--no-input", "-f", str(ledger.parent / "books.bean"), *typed]
    return ["-f", str(ledger), *typed]


@SEPARATORS
@PATHS
def test_every_write_path_names_the_decimal_comma_and_writes_nothing(
    ledger: Path, mark: str, args: tuple[str, ...], subject: str, status: int
) -> None:
    number = f"1{mark}250,50"
    template = next(arg for arg in args if "{}" in arg)
    typed = template.removeprefix("ROWS:").removeprefix("amount:").format(number)

    result = _bea(ledger.parent, *_command(ledger, args, number))

    assert result.returncode == status, result.stderr
    stderr = " ".join(result.stderr.split())
    expected_subject = subject.format(typed=repr(typed), position=typed.index(",") + 1)
    assert expected_subject in stderr, result.stderr
    suggestion = re.search(r"write this number as (\S+)\.", stderr)
    assert suggestion is not None, result.stderr
    assert suggestion[1] == ("-1250.50" if template.startswith("-") else "1250.50")
    assert "between digits" not in stderr
    assert ledger.read_text() == BASE
    assert not (ledger.parent / "books.bean").exists()


@PATHS
def test_every_write_path_accepts_the_suggestion(
    ledger: Path, args: tuple[str, ...], subject: str, status: int
) -> None:
    del subject, status
    # The account holds -1250.50 before a balance asserts it.
    ledger.write_text(BASE + '2026-01-15 * "Rent"\n  Expenses:Rent  1250.50 EUR\n  Assets:Checking\n')
    before = ledger.read_text()

    result = _bea(ledger.parent, *_command(ledger, args, "1250.50"))

    assert result.returncode == 0, result.stderr
    written = ledger.parent / "books.bean" if args[0] == "init" else ledger
    added = written.read_text().removeprefix(before)
    assert re.search(r"(?<![\d.])-?1250\.50 EUR", added), added
    _loaded(written)


def test_the_balance_follow_up_refusal_quotes_the_minus(ledger: Path) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "balance", "--date", "2026-02-02", "-a", "Assets:Checking"),
        *("--amount", "-1250,50 EUR"),
    )

    assert result.returncode == 2, result.stderr
    assert f"--amount: Invalid amount '-1250,50': it holds a decimal comma. {RULE.format('-1250.50')}" in result.stderr
    assert ledger.read_text() == BASE


MINUS = "−"


@SEPARATORS
@pytest.mark.parametrize(
    ("typed", "found"),
    [
        ("Expenses:Rent −1{}250,50 EUR", (20, "-1250.50")),
        ("−12{}50.00 EUR", (3, "-1250.00")),
        ("−1{}250.00 EUR", None),
    ],
)
def test_a_typographic_minus_is_the_suggestion_s_sign(mark: str, typed: str, found: tuple[int, str] | None) -> None:
    text = typed.format(mark)
    assert misgrouped(text) == found
    if found is None:
        assert frontend_parse_decimal_number(text.removesuffix(" EUR")) == Decimal("-1250.00")
        assert ungrouped(text, "x") == "−1250.00 EUR"
        return
    with pytest.raises(UsageError, match=f"write this number as {re.escape(found[1])}\\.$"):
        ungrouped(text, "x")


@pytest.mark.parametrize("sign", ["-", MINUS], ids=["ascii", "U+2212"])
def test_a_minus_inside_a_name_is_no_sign_and_groups_nothing(sign: str) -> None:
    # The digits after it belong to the name, so the space is still refused as one between fields.
    text = f"Assets:Fund{sign}1{NNBSP}250.00 EUR"
    assert misgrouped(text) is None
    assert group_separator_indexes(text) == frozenset()
    assert ungrouped(text, "x") == text


def test_the_opening_balance_prompt_keeps_a_typographic_minus() -> None:
    parse = _prompted_opening_amount("EUR")
    with pytest.raises(typer.BadParameter, match=r"holds a decimal comma\. .* write this number as -1250\.50\.$"):
        parse(f"{MINUS}1'250,50 EUR")
    assert parse("-1250.50 EUR") == Decimal("-1250.50")


#: The five typed write paths that read a U+2212 sign, with `{}` where the signed number goes.
SIGNED_PATHS = pytest.mark.parametrize(
    ("args", "status"),
    [
        (("add", "transaction", "Loyer", "--date", "2026-02-01", "-p", "Expenses:Rent {} EUR",
          "-p", "Assets:Checking"), 2),
        (("add", "balance", "--date", "2026-02-02", "-a", "Assets:Checking", "--amount", "{} EUR"), 2),
        (("add", "transactions", "--from", "ROWS:{} EUR"), 1),
        (("add", "custom", "-t", "goal", "--date", "2026-02-02", "--value", "amount:{} EUR"), 2),
        (("init", "--currency", "EUR", "--date", "2026-01-01", "--opening-balance", "Assets:Checking {}"), 2),
    ],
    ids=["posting", "balance", "bulk", "custom", "opening-balance"],
)  # fmt: skip


@SIGNED_PATHS
@pytest.mark.parametrize(
    ("number", "suggested"),
    [(f"{MINUS}1{NNBSP}250,50", "-1250.50"), (f"{MINUS}1'250,50", "-1250.50"), (f"{MINUS}12'50.00", "-1250.00")],
    ids=["U+202F-comma", "U+0027-comma", "U+0027-misplaced"],
)
def test_every_write_path_suggests_the_typographic_minus_as_a_sign(
    ledger: Path, args: tuple[str, ...], status: int, number: str, suggested: str
) -> None:
    template = next(arg for arg in args if "{}" in arg)
    typed = template.removeprefix("ROWS:").removeprefix("amount:").format(number)

    result = _bea(ledger.parent, *_command(ledger, args, number))

    assert result.returncode == status, result.stderr
    stderr = " ".join(result.stderr.split())
    # The refusal quotes the input as typed, U+2212 included.
    assert repr(typed) in stderr, result.stderr
    suggestion = re.search(r"write this number as (\S+)\.", stderr)
    assert suggestion is not None, result.stderr
    assert suggestion[1] == suggested
    assert ledger.read_text() == BASE
    assert not (ledger.parent / "books.bean").exists()


@SIGNED_PATHS
def test_every_write_path_writes_the_signed_suggestion_as_a_negative_amount(
    ledger: Path, args: tuple[str, ...], status: int
) -> None:
    del status
    # The account holds -1250.50 before a balance asserts it.
    ledger.write_text(BASE + '2026-01-15 * "Rent"\n  Expenses:Rent  1250.50 EUR\n  Assets:Checking\n')
    before = ledger.read_text()

    result = _bea(ledger.parent, *_command(ledger, args, "-1250.50"))

    assert result.returncode == 0, result.stderr
    written = ledger.parent / "books.bean" if args[0] == "init" else ledger
    added = written.read_text().removeprefix(before)
    # A custom value writes a negative number in parentheses: `(-1250.50) EUR`.
    assert re.search(r"(?<![\d.])\(?-1250\.50\)? EUR", added), added
    _loaded(written)


@pytest.mark.parametrize("mark", [NNBSP, ASCII], ids=["U+202F", "U+0027"])
def test_a_typographic_minus_before_a_number_grouped_in_threes_still_writes_it(ledger: Path, mark: str) -> None:
    result = _bea(
        ledger.parent,
        *("-f", str(ledger), "add", "transaction", "Remboursement", "--date", "2026-02-01"),
        *("-p", f"Expenses:Rent {MINUS}1{mark}250.00 EUR", "-p", "Assets:Checking"),
    )

    assert result.returncode == 0, result.stderr
    assert "  Expenses:Rent  -1250.00 EUR\n" in ledger.read_text()
    _loaded(ledger)

"""A number whose comma can only be a decimal comma is told the number to write (w1/606).

German, Dutch, Spanish, Italian and Brazilian statements write a thousand
euros and fifty cents as `1.234,50`, and `bea import` reads that cell as
1234.50. Typed into `bea add`, the same number got no number back. Inside a
cost it was refused as the grammar's `Duplicate cost: '50 EUR'`, a cost nobody
typed; with two point groups (`1.234.567,50`) as a bare `Invalid token:
'.567,50'`; and everywhere else with a sentence offering two remedies without
saying which applied. Read literally, "write the fraction after a decimal
point" gave `1.234.50`, refused next, and "remove the separators" gave
`1.23450`, a thousandth of the amount, written with exit 0.

Point grouping in threes before the comma, or one or two digits after it, can
only be a decimal comma. Such a number is now refused on every hand-entry path
naming the decimal comma and the number `bea import` reads from the same text,
and pasting that number writes the amount typed. A number either reading fits
(`1,5000`) keeps the two remedies, and a comma grouping in threes still writes.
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
from beancount import loader
from beancount.core.data import Transaction
from typer.testing import CliRunner

from bea_engine.amounts import misgrouped
from bea_engine.amounts import parse_decimal_number as engine_parse_decimal_number
from cli.amounts import parse_decimal_number as frontend_parse_decimal_number
from cli.errors import UsageError
from cli.main import app

ROOT = Path(__file__).resolve().parents[1]
LEDGER = (
    'option "operating_currency" "EUR"\n'
    "2026-01-01 open Assets:Checking EUR\n"
    "2026-01-01 open Assets:Broker\n"
    "2026-01-01 open Expenses:Food EUR\n"
)
RULE = (
    "A comma is read only as a thousands separator between groups of three digits, such as '1,538.25', "
    "so the fraction goes after a decimal point; write this number as {}."
)
#: The refusal of a number with two possible readings, unchanged.
TWO_WAY = (
    "A comma is read only as a thousands separator between groups of three digits, such as '1,538.25'; "
    "write the fraction after a decimal point, or remove the separators."
)
#: Each number as typed, and the number `bea import` reads from the same text.
FORMS = {
    "1.234,50": "1234.50",
    "-1.234.567,50": "-1234567.50",
    "12,50": "12.50",
    "12,5": "12.5",
    "0,99": "0.99",
}
#: Each surface: how a number is typed there, as `--posting` text, an amount
#: or a value, and whether it takes a sign (a cost, price or tolerance is not
#: negative, so those take the number without one).
SURFACES = {
    "units": ("posting", "Expenses:Food {} EUR", True),
    "cost": ("posting", "Assets:Broker 2 VTI {{{} EUR}}", False),
    "total-cost": ("posting", "Assets:Broker 2 VTI {{{{{} EUR}}}}", False),
    "lot-date": ("posting", "Assets:Broker 2 VTI {{{} EUR, 2026-01-05}}", False),
    "at-price": ("posting", "Assets:Broker 10 USD @ {} EUR", False),
    "balance": ("balance", "{} EUR", True),
    "tolerance": ("balance", "1234.50 ~ {} EUR", False),
    "bulk": ("bulk", "{} EUR", True),
    "bulk-cost": ("bulk", "2 VTI {{{} EUR}}", False),
    "price": ("price", "{} EUR", False),
    "custom-amount": ("custom", "amount:{} EUR", True),
    "custom-number": ("custom", "number:{}", True),
    "init": ("init", "Assets:Checking {}", True),
}


def _bea(cwd: Path, *args: str, stdin: str | None = None) -> subprocess.CompletedProcess[str]:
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
        input=stdin,
        stdin=None if stdin is not None else subprocess.DEVNULL,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=180,
        check=False,
    )


def _run(folder: Path, surface: str, number: str, *json_flag: str, ledger: str = LEDGER) -> subprocess.CompletedProcess:
    """Type `number` into one surface of `bea`, on a fresh copy of `ledger` in `folder`."""
    folder.mkdir()
    path = folder / "main.bean"
    path.write_text(ledger, encoding="utf-8")
    kind, template, _ = SURFACES[surface]
    typed = template.format(number)
    on = (*json_flag, "-f", str(path))
    if kind == "posting":
        args = ("add", "transaction", "Lunch", "--date", "2026-01-05", "-p", typed, "-p", "Assets:Checking")
        return _bea(folder, *on, *args)
    if kind == "balance":
        return _bea(folder, *on, "add", "balance", "--date", "2026-01-06", "-a", "Assets:Checking", f"--amount={typed}")
    if kind == "bulk":
        account = "Assets:Broker" if "{" in typed else "Expenses:Food"
        postings = [{"account": account, "amount": typed}, {"account": "Assets:Checking"}]
        rows = json.dumps([{"date": "2026-01-05", "narration": "Lunch", "postings": postings}])
        return _bea(folder, *on, "add", "transactions", "--from", "-", stdin=rows)
    if kind == "price":
        return _bea(folder, *on, "add", "price", "--date", "2026-01-06", "-c", "VTI", f"--amount={typed}")
    if kind == "custom":
        # Not a budget, which is stored positive outside Income.
        return _bea(folder, *on, "add", "custom", "--date", "2026-01-06", "-t", "estimate", "-v", typed)
    args = ("init", "books", "--currency", "EUR", "--date", "2026-01-01", "--opening-balance", typed)
    return _bea(folder, "--no-input", *json_flag, *args)


def _written(folder: Path, surface: str, ledger: str = LEDGER) -> str:
    """What `bea` wrote in `folder`: the new ledger, or what it appended to `ledger`."""
    if surface == "init":
        books = folder / "books" / "main.bean"
        return books.read_text(encoding="utf-8") if books.exists() else ""
    text = (folder / "main.bean").read_text(encoding="utf-8")
    assert text.startswith(ledger)
    return text[len(ledger) :]


def _refusal(typed: str, number: str) -> str:
    return f"Invalid amount {typed!r}: it holds a decimal comma. {RULE.format(number)}"


@pytest.mark.parametrize("surface", list(SURFACES))
@pytest.mark.parametrize("form", list(FORMS))
def test_the_refusal_names_the_number_to_write_and_pasting_it_writes(tmp_path: Path, surface: str, form: str) -> None:
    signed = SURFACES[surface][2]
    typed, number = (form, FORMS[form]) if signed else (form.lstrip("-"), FORMS[form].lstrip("-"))
    refusal = _refusal(typed, number)
    exit_code = 1 if SURFACES[surface][0] == "bulk" else 2

    text = _run(tmp_path / "text", surface, typed)
    assert text.returncode == exit_code, text.stderr
    assert refusal in text.stderr
    assert text.stderr.count("it holds a decimal comma") == 1, text.stderr
    for raw in ("Duplicate cost", "Invalid token", "remove the separators"):
        assert raw not in text.stderr

    answered = _run(tmp_path / "json", surface, typed, "--json")
    assert answered.returncode == exit_code, answered.stderr
    error = json.loads(answered.stdout or answered.stderr)["error"]
    said = [error["message"], *(error.get("details") or [])]
    assert sum(refusal in line for line in said) == 1, said
    assert _written(tmp_path / "text", surface) == _written(tmp_path / "json", surface) == ""

    # Pasted back, the number writes the amount typed. A balance asserts what
    # a transaction the day before brought in.
    held = number if surface == "balance" else "1234.50"
    funded = LEDGER + f'2026-01-05 * "Pay"\n  Assets:Checking  {held} EUR\n  Expenses:Food\n'
    ledger = funded if SURFACES[surface][0] == "balance" else LEDGER
    pasted = _run(tmp_path / "pasted", surface, number, ledger=ledger)
    assert pasted.returncode == 0, pasted.stderr
    wrote = _written(tmp_path / "pasted", surface, ledger)
    before = "~ " if surface == "tolerance" else r"(?<![\d.-])"
    assert re.search(rf"{before}{re.escape(number)}(?![\d.])", wrote), wrote


@pytest.mark.parametrize(
    ("posting", "quoted", "number"),
    [
        # The lexer reads `1.234`, and the cost's own comma: `Duplicate cost: '50 EUR'` (w1/606).
        ("Assets:Broker 2 VTI {1.234,50 EUR}", "1.234,50", "1234.50"),
        ("Assets:Broker 2 VTI {1.234,5 EUR}", "1.234,5", "1234.5"),
        # Two point groups stop the lexer at `.567,50`: `Invalid token`.
        ("Assets:Broker 2 VTI {1.234.567,50 EUR}", "1.234.567,50", "1234567.50"),
        ("Expenses:Food −1.234.567,50 EUR", "−1.234.567,50", "-1234567.50"),
        ("Assets:Broker 2,5 VTI {1.234,50 EUR}", "2,5", "2.5"),
    ],
)
def test_a_split_number_is_named_once_never_as_the_grammars_token(
    tmp_path: Path, posting: str, quoted: str, number: str
) -> None:
    run = _run_posting(tmp_path, posting)
    assert run.returncode == 2, run.stderr
    assert f"--posting 1: {_refusal(quoted, number)}" in run.stderr
    assert "Duplicate cost" not in run.stderr and "Invalid token" not in run.stderr


def _run_posting(folder: Path, posting: str) -> subprocess.CompletedProcess[str]:
    path = folder / "main.bean"
    path.write_text(LEDGER, encoding="utf-8")
    args = ("add", "transaction", "Lunch", "--date", "2026-01-05", "-p", posting, "-p", "Assets:Checking")
    return _bea(folder, "-f", str(path), *args)


def test_a_real_duplicate_cost_keeps_its_own_refusal(tmp_path: Path) -> None:
    run = _run_posting(tmp_path, "Assets:Broker 2 VTI {100 EUR, 200 EUR}")
    assert run.returncode == 2, run.stderr
    assert "Duplicate cost: '200 EUR'." in run.stderr
    assert "decimal comma" not in run.stderr


@pytest.mark.parametrize("surface", list(SURFACES))
def test_a_lone_zero_groups_no_thousands(tmp_path: Path, surface: str) -> None:
    """`0,250` was written as 250, a thousand times too much, with exit 0 (w32/001)."""
    kind, _, signed = SURFACES[surface]
    typed, number = ("-0,250", "-0.250") if signed else ("0,250", "0.250")

    run = _run(tmp_path / "typed", surface, typed)

    assert run.returncode == (1 if kind == "bulk" else 2), run.stderr
    assert run.stderr.count("holds a decimal comma") == 1, run.stderr
    assert RULE.format(number) in run.stderr
    assert _written(tmp_path / "typed", surface) == ""


@pytest.mark.parametrize(
    ("text", "number"),
    [
        ("5-0,250 BTC", "0.250"),
        ("5 -0,250 BTC", "-0.250"),
        ("(\u22120,250+1) BTC", "-0.250"),
        ("1/000,250 BTC", "000.250"),
        ("Assets:Bank1 0,250BTC", "0.250"),
        ("2 BTC @@ 0,250 EUR", "0.250"),
        ("1 BTC {1 # 0,250 EUR}", "0.250"),
        ('1 BTC {"a 0,125",0,250 EUR}', "0.250"),
        ("1 BTC {2026-01-10,0,250 EUR}", "0.250"),
        # Read as Beancount reads them: no lone zero stands before the comma.
        ("1 BTC {2026-01-10,250 EUR}", None),
        ('1 BTC {5 EUR, "0,250"}', None),
        # The last group of the number before it, wherever that number stands.
        ("1 BTC {1\u2007000,500 EUR}", None),
        ("1 BTC {2026-01-10,1 000,500 EUR}", None),
        ("(1\u2007000,500) EUR", None),
        ("0,250,000 BTC", None),
        ("0,250.00 BTC", None),
        ("01,500 BTC", None),
        ("100,250 BTC", None),
        ("1,000,250 BTC", None),
    ],
)
def test_a_lone_zero_is_found_where_the_grammar_reads_a_number(text: str, number: str | None) -> None:
    found = misgrouped(text)
    if number is None:
        assert found is None
    else:
        assert found is not None
        assert (text[found[0] : found[0] + 4], found[1]) == (",250", number)


@pytest.mark.parametrize(
    ("typed", "number"), [*FORMS.items(), ("0,250", "0.250"), ("+0,250", "+0.250"), ("-000,250", "-000.250")]
)
def test_both_sides_of_the_engine_boundary_name_the_same_number(typed: str, number: str) -> None:
    with pytest.raises(UsageError) as frontend:
        frontend_parse_decimal_number(typed)
    with pytest.raises(ValueError) as engine:
        engine_parse_decimal_number(typed)
    assert str(frontend.value) == str(engine.value) == _refusal(typed, number)


@pytest.mark.parametrize(
    "typed",
    [
        "1\u2007000,500",
        "12\u2007000,500",
        "-1\u2003000,500",
        "1\u3000000,500",
        "1 \u2007000,500",
        "1'234\u2007000,500",
    ],
)
def test_a_number_behind_an_unlisted_space_keeps_its_leading_digits(typed: str) -> None:
    """U+2007 and the other spaces `bea` does not read as grouping are not separators.

    The engine's lone-zero scan found `000,500` behind one and advised writing
    `000.500`, dropping the leading group: the advice changed the amount. The
    front end refuses the same text without naming a number, and the two sides
    of the boundary keep the same diagnostic.
    """
    assert misgrouped(typed) is None
    with pytest.raises(UsageError) as frontend:
        frontend_parse_decimal_number(typed)
    with pytest.raises(ValueError) as engine:
        engine_parse_decimal_number(typed)
    assert str(frontend.value) == str(engine.value)
    assert "000.500" not in str(engine.value)


@pytest.mark.parametrize("typed", ["--0,250", "1-0,250", "5 -0,250", "5 -1'25", "$1'25"])
def test_a_number_behind_a_sign_keeps_both_sides_on_the_same_refusal(typed: str) -> None:
    """A misgrouped token inside a refused amount is not the amount typed.

    `--0,250` was told to write `-0.250`, the amount the other way, and
    `1-0,250` to write `0.250`, dropping its minus: the engine's lone-zero
    scan names the operand token, as it must in ledger text, but a bare
    amount has no operand to replace. Both sides refuse naming no number.
    """
    with pytest.raises(UsageError) as frontend:
        frontend_parse_decimal_number(typed)
    with pytest.raises(ValueError) as engine:
        engine_parse_decimal_number(typed)
    assert str(frontend.value) == str(engine.value)
    assert "write this number as" not in str(engine.value)


@pytest.mark.parametrize(
    ("typed", "number"),
    [
        ("0,250", "0.250"),
        ("\u22120,250", "-0.250"),
        ("1\u202f250,50", "1250.50"),
        ("-1'2,50", "-12.50"),
        ("1'25", "125"),
    ],
)
def test_a_misgrouped_number_that_is_the_whole_amount_is_still_named(typed: str, number: str) -> None:
    """`1'2,50` holds both an apostrophe and a decimal comma, and is still told 12.50 (w1/607)."""
    with pytest.raises(UsageError) as frontend:
        frontend_parse_decimal_number(typed)
    with pytest.raises(ValueError) as engine:
        engine_parse_decimal_number(typed)
    assert str(frontend.value) == str(engine.value)
    assert f"write this number as {number}." in str(engine.value)


@pytest.mark.parametrize("typed", ["1,5000", "1,00,000.00", "1234,567", "12,34,567", "1.23,50"])
def test_a_number_either_reading_fits_keeps_the_two_remedies(tmp_path: Path, typed: str) -> None:
    with pytest.raises(UsageError) as frontend:
        frontend_parse_decimal_number(typed)
    with pytest.raises(ValueError) as engine:
        engine_parse_decimal_number(typed)
    assert str(frontend.value) == str(engine.value) == f"Invalid amount {typed!r}. {TWO_WAY}"


def test_a_two_way_number_in_a_posting_keeps_the_two_remedies(tmp_path: Path) -> None:
    run = _run_posting(tmp_path, "Expenses:Food 1,5000 EUR")
    assert run.returncode == 2, run.stderr
    assert f"--posting 1: Invalid amount '1,5000'. {TWO_WAY}" in run.stderr


@pytest.mark.parametrize(("typed", "number"), [("1,234.50", "1234.50"), ("12,500", "12500")])
def test_a_comma_grouping_in_threes_still_writes(tmp_path: Path, typed: str, number: str) -> None:
    run = _run_posting(tmp_path, f"Expenses:Food {typed} EUR")
    assert run.returncode == 0, run.stderr
    assert f"Expenses:Food  {number} EUR" in (tmp_path / "main.bean").read_text(encoding="utf-8")


@pytest.mark.parametrize(
    ("posting", "message"),
    [
        # w1/413, w1/603 and w1/604 name these spellings their own way.
        ("Expenses:Food 1'234,50 EUR", "--posting 1 holds a decimal comma at character 20"),
        ("Expenses:Food €1.234,50", "write '1234.50 EUR', or '1234.50' alone"),
        ("Expenses:Food EUR 1.234,50", "'EUR 1.234,50': Beancount writes the commodity after the number"),
        # A lone zero beside a sign or code, and a space's last group, keep theirs too (w32/001).
        ("Expenses:Food -€0,250", "write '-0.250 EUR', or '-0.250' alone"),
        ("Expenses:Food EUR 0,250", "write '0.250 EUR'"),
        ("Expenses:Food 1 000,250 EUR", "write this number as 1000.250."),
    ],
)
def test_the_neighbouring_spellings_keep_their_own_refusals(tmp_path: Path, posting: str, message: str) -> None:
    run = _run_posting(tmp_path, posting)
    assert run.returncode == 2, run.stderr
    assert message in run.stderr
    assert "Invalid amount '1.234,50'" not in run.stderr


def test_the_opening_balance_prompt_names_the_number_and_takes_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("cli.context._stdin_is_a_terminal", lambda: True)
    monkeypatch.setattr("cli.context._stderr_is_a_terminal", lambda: True)
    destination = tmp_path / "books"

    result = CliRunner().invoke(
        app, ["init", str(destination), "--currency", "EUR", "--date", "2026-01-01"], input="1.234,50\n1234.50\n"
    )

    assert result.exit_code == 0, result.output
    assert result.output.count("Checking opening balance") == 2
    assert _refusal("1.234,50", "1234.50") in " ".join(result.output.split())
    entries, errors, _ = loader.load_file(destination / "main.bean")
    assert not errors
    opening = next(entry for entry in entries if isinstance(entry, Transaction))
    assert {p.account: p.units.number for p in opening.postings}["Assets:Checking"] == Decimal("1234.50")

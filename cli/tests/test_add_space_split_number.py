"""A number an ordinary space splits (`1 250,50`) is refused naming the whole number, never its last group (w1/607).

French, Belgian, Polish, Czech, Swedish and Russian statements group thousands
with a space and write the fraction after a comma; typed by hand, that space is
an ordinary one. Beancount ends a number at a space, so its lexer refused
`1 250,50` as `'250,50'`, and since w1/606 the refusal named that group as the
number to write: `write this number as 250.50`, a thousand short, which then
wrote with exit 0. The minus of `-1 250,50` was dropped too, `init
--opening-balance 'ACCOUNT 1 250,50'` called `250,50` the currency, and a
currency sign or code beside a grouped number (`€1 250,50`, `1 250.50 €`,
`€1<U+202F>250.50`) was told to write `1 EUR` or `250.50 EUR`.

The space is still not read as grouping. Digits that single spaces group in
threes are refused on every hand-entry path, quoting the whole number with its
sign and naming the number `bea import` reads from the same text, and pasting
that number writes the amount typed. Digits that spaces part otherwise
(`1 2,50`) are refused without a number, since no one reading fits them.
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

from bea_engine import amounts as engine
from cli import amounts as frontend
from cli.errors import UsageError
from cli.main import app

ROOT = Path(__file__).resolve().parents[1]
EURO, MINUS, NBSP, NNBSP = "€", "−", " ", " "
LEDGER = (
    'option "operating_currency" "EUR"\n'
    "2026-01-01 open Assets:Checking EUR\n"
    "2026-01-01 open Assets:Broker\n"
    "2026-01-01 open Expenses:Food EUR\n"
)
SPACE_RULE = "Beancount ends a number at a space, so a space between digits is not read as a thousands separator"
COMMA_RULE = (
    "A comma is read only as a thousands separator between groups of three digits, such as '1,538.25', "
    "so the fraction goes after a decimal point"
)
#: Each number as typed, and the number `bea import` reads from the same text.
FORMS = {
    "1 250,50": "1250.50",
    "-1 250,50": "-1250.50",
    "-12 345 678,90": "-12345678.90",
    "1 250,5": "1250.5",
    "1 250.50": "1250.50",
}
#: Each surface: how a number is typed there, as `--posting` text, an amount
#: or a value, and whether it takes a sign (a cost, price or tolerance is not
#: negative, so those take the numbers without one).
SURFACES = {
    "units": ("posting", "Expenses:Food {} EUR", True),
    "cost": ("posting", "Assets:Broker 2 VTI {{{} EUR}}", False),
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
CASES = [
    (surface, form)
    for surface, (_, _, signed) in SURFACES.items()
    for form in ([*FORMS] if signed else ["1 250,50", "12 345 678,90", "1 250,5", "1 250.50"])
]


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


def _run(folder: Path, surface: str, typed: str, *json_flag: str, ledger: str = LEDGER) -> subprocess.CompletedProcess:
    """Type `typed` into one surface of `bea`, on a fresh copy of `ledger` in `folder`."""
    folder.mkdir()
    path = folder / "main.bean"
    path.write_text(ledger, encoding="utf-8")
    kind, template, _ = SURFACES[surface]
    text = template.format(typed)
    on = (*json_flag, "-f", str(path))
    if kind == "posting":
        args = ("add", "transaction", "Lunch", "--date", "2026-01-05", "-p", text, "-p", "Assets:Checking")
        return _bea(folder, *on, *args)
    if kind == "balance":
        return _bea(folder, *on, "add", "balance", "--date", "2026-01-06", "-a", "Assets:Checking", f"--amount={text}")
    if kind == "bulk":
        account = "Assets:Broker" if "{" in text else "Expenses:Food"
        postings = [{"account": account, "amount": text}, {"account": "Assets:Checking"}]
        rows = json.dumps([{"date": "2026-01-05", "narration": "Lunch", "postings": postings}])
        return _bea(folder, *on, "add", "transactions", "--from", "-", stdin=rows)
    if kind == "price":
        return _bea(folder, *on, "add", "price", "--date", "2026-01-06", "-c", "VTI", f"--amount={text}")
    if kind == "custom":
        return _bea(folder, *on, "add", "custom", "--date", "2026-01-06", "-t", "estimate", "-v", text)
    args = ("init", "books", "--currency", "EUR", "--date", "2026-01-01", "--opening-balance", text)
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
    if "," in typed:
        return (
            f"Invalid amount {typed!r}: it holds a space between digits and a decimal comma. {SPACE_RULE}. "
            f"{COMMA_RULE}; write this number as {number}."
        )
    return f"Invalid amount {typed!r}: it holds a space between digits. {SPACE_RULE}; write this number as {number}."


#: What the parser said before: the last group as the number, and the tokens it ended at.
RAW = (
    "unexpected NUMBER",
    "Invalid number format",
    "Invalid operating currency",
    "Expected 'ACCOUNT NUMBER'",
    "Use finite decimal notation",
    "Amount must be 'NUMBER CURRENCY'",
)


@pytest.mark.parametrize(("surface", "typed"), CASES)
def test_the_refusal_names_the_whole_number_and_pasting_it_writes(tmp_path: Path, surface: str, typed: str) -> None:
    number = FORMS.get(typed) or FORMS["-" + typed].lstrip("-")
    refusal = _refusal(typed, number)
    exit_code = 1 if SURFACES[surface][0] == "bulk" else 2

    text = _run(tmp_path / "text", surface, typed)
    assert text.returncode == exit_code, text.stderr
    assert refusal in text.stderr
    assert text.stderr.count("it holds a space between digits") == 1, text.stderr
    for raw in RAW:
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


#: A grouped number beside a currency sign or code: what was typed, what the
#: advice says it is, and the amount to write. A no-break space groups it as an
#: ordinary one does.
SIGN = "Beancount amounts take a commodity code after the number, not a currency sign"
CODE = "Beancount writes the commodity after the number"
BESIDE = [
    (f"{EURO}1 250,50", SIGN, "1250.50 EUR"),
    (f"1 250,50 {EURO}", SIGN, "1250.50 EUR"),
    (f"-{EURO}1 250,50", SIGN, "-1250.50 EUR"),
    (f"-1 250.50 {EURO}", SIGN, "-1250.50 EUR"),
    (f"{EURO}1{NNBSP}250.50", SIGN, "1250.50 EUR"),
    (f"1{NBSP}250.50 {EURO}", SIGN, "1250.50 EUR"),
    (f"-{EURO}1{NBSP}250,50", SIGN, "-1250.50 EUR"),
    ("EUR 1 250,50", CODE, "1250.50 EUR"),
    ("EUR -12 345 678,90", CODE, "-12345678.90 EUR"),
]
BESIDE_SURFACES = {
    "units": ("posting", "Expenses:Food {}", True),
    "balance": ("balance", "{}", True),
    "bulk": ("bulk", "{}", True),
    "price": ("price", "{}", False),
    "init": ("init", "Assets:Checking {}", True),
}


@pytest.mark.parametrize("surface", list(BESIDE_SURFACES))
@pytest.mark.parametrize(("typed", "advice", "written"), BESIDE, ids=[case[0] for case in BESIDE])
def test_a_sign_or_code_beside_a_grouped_number_names_the_whole_amount(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, surface: str, typed: str, advice: str, written: str
) -> None:
    kind, template, _ = BESIDE_SURFACES[surface]
    monkeypatch.setitem(SURFACES, surface, (kind, template, True))
    run = _run(tmp_path / "run", surface, typed)

    assert run.returncode == (1 if kind == "bulk" else 2), run.stderr
    # `add balance --amount` writes a pasted Unicode space as an ordinary one.
    shown = re.sub(f"[{NBSP}{NNBSP}]", " ", typed) if kind == "balance" else typed
    assert f"{shown!r}: {advice}" in run.stderr
    assert f"write '{written}'" in run.stderr
    # One answer for the amount: never its first group, its last, or the parser's tokens.
    assert len(re.findall(r"write '[-\d]", run.stderr)) == 1, run.stderr
    assert "write this number as" not in run.stderr and "Invalid token" not in run.stderr
    assert _written(tmp_path / "run", surface) == ""


def test_the_advice_beside_a_sign_pasted_back_writes_the_amount(tmp_path: Path) -> None:
    for index, (_, _, written) in enumerate(BESIDE):
        pasted = _run(tmp_path / f"pasted{index}", "units", written.removesuffix(" EUR"))
        assert pasted.returncode == 0, pasted.stderr
        assert f"Expenses:Food  {written}" in _written(tmp_path / f"pasted{index}", "units")


#: Digits that spaces part other than in threes: no number reads them one way.
PARTED = [
    *("1 2,50 EUR", "1234 567,89 EUR", "12 50 EUR", "1  250,50 EUR", "1 234.567,50 EUR"),
    *(f"{EURO}12 50", "EUR 12 50"),
]


@pytest.mark.parametrize("surface", list(BESIDE_SURFACES))
@pytest.mark.parametrize("typed", PARTED)
def test_digits_spaces_part_otherwise_are_refused_without_a_number(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, surface: str, typed: str
) -> None:
    kind, template, _ = BESIDE_SURFACES[surface]
    monkeypatch.setitem(SURFACES, surface, (kind, template, True))
    run = _run(tmp_path / "run", surface, typed)

    assert run.returncode == (1 if kind == "bulk" else 2), run.stderr
    assert "it holds a space between digits that does not group them in threes" in run.stderr
    assert "write the number you mean without it" in run.stderr
    assert "write this number as" not in run.stderr
    assert not re.search(r"write '[-\d]", run.stderr), run.stderr
    assert _written(tmp_path / "run", surface) == ""


@pytest.mark.parametrize(
    ("surface", "template"),
    [("bulk", "{}"), ("price", "{}"), ("custom-amount", "amount:{}"), ("init", "Assets:Checking {}")],
)
@pytest.mark.parametrize(("typed", "number"), [("1 250,50", "1250.50"), ("1 250", "1250")])
def test_a_number_alone_is_never_parted_into_a_number_and_a_commodity(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, surface: str, template: str, typed: str, number: str
) -> None:
    # `1 250` was the number 1 in the commodity '250', refused as no commodity, or as the currency in `init`.
    kind, _, signed = SURFACES[surface]
    monkeypatch.setitem(SURFACES, surface, (kind, template, signed))
    run = _run(tmp_path / "run", surface, typed)

    assert run.returncode == (1 if kind == "bulk" else 2), run.stderr
    assert _refusal(typed, number) in run.stderr
    assert "is not one commodity" not in run.stderr and "Invalid operating currency" not in run.stderr


def test_the_opening_balance_prompt_names_the_whole_number_and_takes_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("cli.context._stdin_is_a_terminal", lambda: True)
    monkeypatch.setattr("cli.context._stderr_is_a_terminal", lambda: True)
    destination = tmp_path / "books"

    result = CliRunner().invoke(
        app,
        ["init", str(destination), "--currency", "EUR", "--date", "2026-01-01"],
        input="-1 250,50\n1 2,50 EUR\n-1250.50\n",
    )

    assert result.exit_code == 0, result.output
    assert result.output.count("Checking opening balance") == 3
    said = " ".join(result.output.split())
    assert _refusal("-1 250,50", "-1250.50") in said
    assert "Invalid amount '1 2,50': it holds a space between digits that does not group them in threes" in said
    entries, errors, _ = loader.load_file(destination / "main.bean")
    assert not errors
    opening = next(entry for entry in entries if isinstance(entry, Transaction))
    assert {p.account: p.units.number for p in opening.postings}["Assets:Checking"] == Decimal("-1250.50")


@pytest.mark.parametrize(
    ("posting", "message"),
    [
        # w1/413 names these spellings, and its sentences are unchanged.
        (f"Expenses:Food 1{NNBSP}250,50 EUR", "holds a decimal comma at character 20"),
        (f"Expenses:Food 1{NBSP}250,50 EUR", "holds a decimal comma at character 20"),
        ("Expenses:Food 1'250,50 EUR", "holds a decimal comma at character 20"),
        # A comma with no group before it is still that number alone (w1/606).
        ("Expenses:Food 250,50 EUR", "Invalid amount '250,50': it holds a decimal comma"),
        # A number after an account's last component holds no space: `Food-1` is the account's.
        ("Expenses:Food-1 250,50 EUR", "Invalid amount '250,50': it holds a decimal comma"),
    ],
)
def test_the_neighbouring_spellings_keep_their_refusals(tmp_path: Path, posting: str, message: str) -> None:
    run = _run_posting(tmp_path, posting)
    assert run.returncode == 2, run.stderr
    assert message in run.stderr
    assert "space between digits" not in run.stderr


def test_a_misplaced_separator_before_a_decimal_comma_names_the_number_with_a_point(tmp_path: Path) -> None:
    # `12,50` was suggested and refused next for its comma (w1/399, w1/413).
    run = _run_posting(tmp_path, f"Expenses:Food 1{NNBSP}2,50 EUR")
    assert run.returncode == 2, run.stderr
    assert "between digits at character 16" in run.stderr
    assert "write this number as 12.50." in run.stderr


def test_a_no_break_space_grouping_in_threes_still_writes(tmp_path: Path) -> None:
    run = _run_posting(tmp_path, f"Expenses:Food 1{NNBSP}250.00 EUR")
    assert run.returncode == 0, run.stderr
    assert "Expenses:Food  1250.00 EUR" in (tmp_path / "main.bean").read_text(encoding="utf-8")


def _run_posting(folder: Path, posting: str) -> subprocess.CompletedProcess[str]:
    path = folder / "main.bean"
    path.write_text(LEDGER + "2026-01-01 open Expenses:Food-1 EUR\n", encoding="utf-8")
    args = ("add", "transaction", "Lunch", "--date", "2026-01-05", "-p", posting, "-p", "Assets:Checking")
    return _bea(folder, "-f", str(path), *args)


@pytest.mark.parametrize(
    ("text", "found"),
    [
        ("1 250,50 EUR", [("1 250,50", "1250.50")]),
        (f"{MINUS}1 250,50", [(f"{MINUS}1 250,50", "-1250.50")]),
        ("+12 345 678", [("+12 345 678", "+12345678")]),
        ("1 250,500", [("1 250,500", "1250.500")]),
        ("2 VTI {1 250,50 EUR, 2026-01-05}", [("1 250,50", "1250.50")]),
        ("1 000 ABC {1 250,50 EUR}", [("1 000", "1000"), ("1 250,50", "1250.50")]),
        ("1 2,50", [("1 2,50", None)]),
        ("0,5 250", [("0,5 250", None)]),
        ("1\t250", [("1\t250", None)]),
        # Not a number a space splits: an account's digits, a quoted label, a date, a tolerance.
        ("Assets:Bank-1 250,50 EUR", []),
        ("Assets:2024 250,50 EUR", []),
        ('1 ABC {"1 250" 5 EUR}', []),
        ("2 VTI {100 EUR, 2026-01-05}", []),
        ("1538 ~ 1 EUR", []),
    ],
)
def test_both_sides_of_the_engine_boundary_find_the_same_numbers(text: str, found: list[tuple[str, str]]) -> None:
    assert [tuple(joined) for joined in engine.space_joined_numbers(text)] == found
    assert [tuple(joined) for joined in frontend.space_joined_numbers(text)] == found


@pytest.mark.parametrize("typed", ["1 250,50", f"{MINUS}1 250,50", "-12 345 678,90", "1 250", "1 2,50", "12 50"])
def test_both_decimal_parsers_give_the_same_refusal(typed: str) -> None:
    with pytest.raises(UsageError) as frontend_refusal:
        frontend.parse_decimal_number(typed)
    with pytest.raises(ValueError) as engine_refusal:
        engine.parse_decimal_number(typed)
    expected = engine.space_joined_refusal(engine.space_joined_numbers(typed)[0])
    assert str(frontend_refusal.value) == str(engine_refusal.value) == expected
    assert expected.startswith(f"Invalid amount {typed!r}: it holds a space between digits")


@pytest.mark.parametrize(
    "text",
    [
        *(case[0] for case in BESIDE),
        f"{EURO}12 50",
        f"12 50 {EURO}",
        f"{EURO}1 234.567,50",
        f"{EURO}1'250.50",
        f"{EURO}1,250.50",
        "$1000",
        "CHF 1'234.50",
        "EUR 12 50",
    ],
)
def test_both_sides_of_the_engine_boundary_read_a_sign_or_code_alike(text: str) -> None:
    assert frontend.signed_amount(text) == engine.signed_amount(text)
    assert frontend.code_first_amounts(text) == engine.code_first_amounts(text)


@pytest.mark.parametrize(
    ("text", "number"),
    [
        (f"{EURO}12 50", None),
        (f"12 50 {EURO}", None),
        (f"{EURO}1 234.567,50", None),
        (f"{EURO}1'250.50", "1250.50"),
        (f"-{EURO}1 250", "-1250"),
        (f"{EURO}1,250.50", "1,250.50"),
    ],
)
def test_a_sign_reads_a_grouped_number_whole_and_no_part_of_another(text: str, number: str | None) -> None:
    signed = engine.signed_amount(text)
    assert (signed and signed.number) == number


@pytest.mark.parametrize(
    ("text", "found"),
    [
        (f"1{NNBSP}2,50", (1, "12.50")),
        (f"{MINUS}12{NBSP}34,5", (3, "-1234.5")),
        (f"12{NNBSP}50", (2, "1250")),
        # A number beside a currency sign is the sign's advice to name, minus included.
        (f"-{EURO}1{NBSP}250,50", None),
    ],
)
def test_both_sides_find_the_same_misplaced_separator(text: str, found: tuple[int, str] | None) -> None:
    assert engine.misgrouped(text) == frontend._misgrouped(text) == found

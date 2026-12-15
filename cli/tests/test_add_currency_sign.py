"""A currency sign on an amount is named as one, with the code to write instead (w1/602).

`-p 'Expenses:Groceries $12.50'`, `add balance --amount '$-12.50'` and a bulk
`"amount": "$12.50"` relayed Beancount's bare `Invalid token: '$12.50'`, and
quoted `-$12.50` without its minus. `add price --amount '$250.00'` and `add
custom -v amount:$300` said only "Amount must be 'NUMBER CURRENCY'", and `init
--opening-balance 'Assets:Checking $1000'` was told to use ASCII digits, which
it does. Each now quotes the amount as typed and names the code to write: the
one the sign names (`€` is EUR), else the ledger's sole operating currency
when the sign may stand for it, else a `CURRENCY` placeholder. Exit codes stay,
nothing is written, and the sign is never stripped silently.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
import typer

from bea_engine import amounts as engine_amounts
from bea_engine import protocol
from bea_engine.ledger import adding
from cli import amounts as frontend_amounts
from cli.commands.init import _prompted_opening_amount

ROOT = Path(__file__).resolve().parents[1]
USD = (
    'option "operating_currency" "USD"\n'
    "2026-01-01 open Assets:Checking USD\n"
    "2026-01-01 open Assets:Broker\n"
    "2026-01-01 open Assets:Euro EUR\n"
    "2026-01-01 open Expenses:Groceries\n"
)
JPY = 'option "operating_currency" "JPY"\n2026-01-01 open Assets:Checking JPY\n2026-01-01 open Expenses:Groceries\n'
NONE = "2026-01-01 open Assets:Checking\n2026-01-01 open Expenses:Groceries\n"
HEAD = "Beancount amounts take a commodity code after the number, not a currency sign;"


def _advice(typed: str, written: str, *, alone: str | None = None) -> str:
    """The refusal of `typed`, written `written`; `alone` is the number a bare amount takes in its code."""
    code = written.split()[-1]
    tail = f", or {alone!r} alone, which takes the operating currency {code}" if alone else ""
    return f"{typed!r}: {HEAD} write {written!r}{tail}."


def _placeholder(typed: str, number: str, such: str) -> str:
    return f"{typed!r}: {HEAD} write '{number} CURRENCY' with the commodity's code, such as {such}."


def _ledger(tmp_path: Path, text: str = USD) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(text, encoding="utf-8")
    return path


def _refused(ledger: Path, directive: str, request: dict, error: type[Exception] = protocol.UsageError) -> list[str]:
    before = ledger.read_text(encoding="utf-8")
    with pytest.raises(error) as refusal:
        adding.answer(ledger, directive, request)
    assert ledger.read_text(encoding="utf-8") == before
    return list(getattr(refusal.value, "details", None) or [])


def _posting(ledger: Path, *postings: str) -> list[str]:
    return _refused(ledger, "transaction", {"date": "2026-01-05", "narration": "Lunch", "postings": list(postings)})


# ------------------------------------------------------------------ engine ---


@pytest.mark.parametrize(
    ("posting", "detail"),
    [
        ("Expenses:Groceries $12.50", _advice("$12.50", "12.50 USD", alone="12.50")),
        ("Expenses:Groceries -$12.50", _advice("-$12.50", "-12.50 USD", alone="-12.50")),
        ("Expenses:Groceries $-12.50", _advice("$-12.50", "-12.50 USD", alone="-12.50")),
        ("Expenses:Groceries −$12.50", _advice("−$12.50", "-12.50 USD", alone="-12.50")),
        ("Expenses:Groceries 12.50 $", _advice("12.50 $", "12.50 USD", alone="12.50")),
        ("Expenses:Groceries 12.50$", _advice("12.50$", "12.50 USD", alone="12.50")),
        ("Expenses:Groceries $1,500.00", _advice("$1,500.00", "1,500.00 USD", alone="1,500.00")),
        # The sign names its one commodity; a number alone would take USD, not it.
        ("Expenses:Groceries €12.50", _advice("€12.50", "12.50 EUR")),
        ("Expenses:Groceries 12.50 €", _advice("12.50 €", "12.50 EUR")),
        # A code typed after the number is the one to keep.
        ("Expenses:Groceries $12.50 USD", _advice("$12.50 USD", "12.50 USD", alone="12.50")),
        # A cost or a price takes no operating currency for a number alone (w5/800).
        ("Assets:Broker 2 VTI {$100.00}", _advice("$100.00", "100.00 USD")),
        ("Assets:Broker 2 VTI @ $100.00", _advice("$100.00", "100.00 USD")),
        # An account opened for EUR alone writes a bare number in EUR.
        ("Assets:Euro $12.50", _advice("$12.50", "12.50 USD")),
        # `¥` and `£` cannot be USD: the placeholder, with what they may be.
        ("Expenses:Groceries ¥1000", _placeholder("¥1000", "1000", "JPY or CNY")),
        ("Expenses:Groceries £12.50", _placeholder("£12.50", "12.50", "GBP or GIP")),
    ],
)
def test_a_posting_names_the_sign_and_the_code(tmp_path: Path, posting: str, detail: str) -> None:
    assert _posting(_ledger(tmp_path), posting, "Assets:Checking") == [f"--posting 1: {detail}"]


def test_the_sign_is_read_on_the_ledgers_operating_currency(tmp_path: Path) -> None:
    jpy = _ledger(tmp_path, JPY)
    assert _posting(jpy, "Expenses:Groceries ¥1000", "Assets:Checking") == [
        f"--posting 1: {_advice('¥1000', '1000 JPY', alone='1000')}"
    ]
    # `$` on a JPY ledger, and on a ledger with no operating currency, is no one code.
    assert _posting(jpy, "Expenses:Groceries $10", "Assets:Checking") == [
        f"--posting 1: {_placeholder('$10', '10', 'USD or CAD')}"
    ]
    (tmp_path / "none").mkdir()
    bare = _ledger(tmp_path / "none", NONE)
    assert _posting(bare, "Expenses:Groceries $10", "Assets:Checking") == [
        f"--posting 1: {_placeholder('$10', '10', 'USD or CAD')}"
    ]


@pytest.mark.parametrize(
    ("posting", "token"),
    [
        # A sign glued to a word, or away from the number, keeps the lexer's message.
        ("Expenses:Groceries US$12", "$12"),
        ("Expenses:Groceries 12.50 USD $", "$"),
    ],
)
def test_a_sign_elsewhere_keeps_the_lexer_message(tmp_path: Path, posting: str, token: str) -> None:
    assert _posting(_ledger(tmp_path), posting, "Assets:Checking") == [f"--posting 1: Invalid token: {token!r}"]


@pytest.mark.parametrize(
    ("ledger_text", "amount", "detail"),
    [
        (USD, "$-12.50", _advice("$-12.50", "-12.50 USD")),
        (USD, "-$12.50", _advice("-$12.50", "-12.50 USD")),
        (USD, "-12.50 $", _advice("-12.50 $", "-12.50 USD")),
        (USD, "€12.50", _advice("€12.50", "12.50 EUR")),
        (JPY, "¥1000", _advice("¥1000", "1000 JPY")),
    ],
)
def test_a_balance_amount_names_the_sign(tmp_path: Path, ledger_text: str, amount: str, detail: str) -> None:
    request = {"date": "2026-01-06", "account": "Assets:Checking", "amount": amount}
    assert _refused(_ledger(tmp_path, ledger_text), "balance", request) == [f"--amount: {detail}"]


@pytest.mark.parametrize(
    ("ledger_text", "amount", "advice"),
    [
        (USD, "$12.50", _advice("$12.50", "12.50 USD")),
        (USD, "-$12.50", _advice("-$12.50", "-12.50 USD")),
        # Two words, but `$` is no currency: the grammar reads it, not the fast path.
        (USD, "12.50 $", _advice("12.50 $", "12.50 USD")),
        (USD, "€12.50", _advice("€12.50", "12.50 EUR")),
        (JPY, "¥1000", _advice("¥1000", "1000 JPY")),
    ],
)
def test_a_bulk_amount_names_the_sign(tmp_path: Path, ledger_text: str, amount: str, advice: str) -> None:
    rows = [
        {
            "date": "2026-01-05",
            "postings": [{"account": "Expenses:Groceries", "amount": amount}, {"account": "Assets:Checking"}],
        }
    ]
    details = _refused(_ledger(tmp_path, ledger_text), "transactions", {"rows": rows}, protocol.LedgerError)
    (detail,) = [line for line in details if line.startswith("Row 1")]
    assert f"Could not parse amount {amount!r} as a posting fragment: {advice} Use 'NUMBER CURRENCY'" in detail


@pytest.mark.parametrize(
    "text",
    [
        "$12.50",
        "-$12.50",
        "$-12.50",
        "12.50 $",
        "12.50$",
        "€12.50",
        "¥1000",
        "$12.50 USD",
        "2 VTI {$1}",
        "US$12",
        "12 USD $",
    ],
)
@pytest.mark.parametrize("operating", [["USD"], ["JPY"], [], ["USD", "EUR"]])
def test_the_frontend_and_engine_twins_agree(text: str, operating: list[str]) -> None:
    signed = frontend_amounts.signed_amount(text)
    assert signed == engine_amounts.signed_amount(text)
    if signed is not None:
        assert frontend_amounts.currency_sign_advice(signed, lambda: operating) == engine_amounts.currency_sign_advice(
            signed, lambda: operating
        )


@pytest.mark.parametrize("value", ["$1000", "1000 $", "-€25"])
def test_the_prompted_opening_balance_names_the_sign(value: str) -> None:
    number = value.replace("$", "").replace("€", "").strip()
    with pytest.raises(typer.BadParameter) as refusal:
        _prompted_opening_amount("USD")(value)
    assert (
        str(refusal.value)
        == f"Invalid amount {value!r}: write the number without its currency sign, such as {number!r}."
    )


# ---------------------------------------------------------------- real bea ---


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


#: Each form as typed, the ledger it is typed on, its number and the code it names there.
FORMS = {
    "$12.50": (USD, "12.50", "USD"),
    "-$12.50": (USD, "-12.50", "USD"),
    "12.50 $": (USD, "12.50", "USD"),
    "€12.50": (USD, "12.50", "EUR"),
    "¥1000": (JPY, "1000", "JPY"),
}
SURFACES = ["posting", "balance", "bulk", "price", "custom", "init"]


def _run(tmp_path: Path, surface: str, form: str, *json_flag: str) -> tuple[subprocess.CompletedProcess[str], str]:
    """Type `form` into one surface; return the run and the refusal it must carry."""
    ledger_text, number, code = FORMS[form]
    ledger = _ledger(tmp_path, ledger_text)
    operating = "JPY" if ledger_text == JPY else "USD"
    alone = number if code == operating else None
    advice = _advice(form, f"{number} {code}", alone=alone)
    on = ("-f", str(ledger))
    if surface == "posting":
        args = ("add", "transaction", "Lunch", "--date", "2026-01-05", "-p", f"Expenses:Groceries {form}")
        return _bea(tmp_path, *json_flag, *on, *args, "-p", "Assets:Checking"), f"--posting 1: {advice}"
    if surface == "balance":
        args = ("add", "balance", "--date", "2026-01-06", "-a", "Assets:Checking", f"--amount={form}")
        return _bea(tmp_path, *json_flag, *on, *args), f"--amount: {_advice(form, f'{number} {code}')}"
    if surface == "bulk":
        rows = [
            {
                "date": "2026-01-05",
                "postings": [{"account": "Expenses:Groceries", "amount": form}, {"account": "Assets:Checking"}],
            }
        ]
        run = _bea(tmp_path, *json_flag, *on, "add", "transactions", "--from", "-", stdin=json.dumps(rows))
        return run, f"as a posting fragment: {_advice(form, f'{number} {code}')}"
    if surface == "price":
        args = ("add", "price", "--date", "2026-01-06", "-c", "VTI", f"--amount={form}")
        return _bea(tmp_path, *json_flag, *on, *args), f"Invalid value: {_advice(form, f'{number} {code}')}"
    if surface == "custom":
        args = ("add", "custom", "--date", "2026-01-06", "-t", "budget", "-v", f"amount:{form}")
        return _bea(tmp_path, *json_flag, *on, *args), f"Invalid value: {_advice(form, f'{number} {code}')}"
    balance = f"Assets:Checking {form}"
    args = ("init", "books", "--currency", operating, "--date", "2026-01-01", "--opening-balance", balance)
    return _bea(tmp_path, "--no-input", *json_flag, *args), f"--opening-balance {balance!r}: {advice}"


@pytest.mark.parametrize("surface", SURFACES)
@pytest.mark.parametrize("form", list(FORMS))
def test_the_cli_names_the_sign_in_text_and_json(tmp_path: Path, surface: str, form: str) -> None:
    exit_code = 1 if surface == "bulk" else 2
    (tmp_path / "text").mkdir()
    text, expected = _run(tmp_path / "text", surface, form)
    assert text.returncode == exit_code, text.stderr
    assert expected in text.stderr
    assert "Invalid token" not in text.stderr
    assert "ASCII digits" not in text.stderr

    (tmp_path / "json").mkdir()
    answered, expected = _run(tmp_path / "json", surface, form, "--json")
    assert answered.returncode == exit_code, answered.stderr
    error = json.loads(answered.stdout or answered.stderr)["error"]
    assert error["exit_code"] == exit_code
    said = [error["message"], *(error.get("details") or [])]
    assert any(expected in line for line in said), said

    for run in ("text", "json"):
        folder = tmp_path / run
        if surface == "init":
            assert not (folder / "books").exists()
        else:
            assert (folder / "main.bean").read_text(encoding="utf-8") == FORMS[form][0]

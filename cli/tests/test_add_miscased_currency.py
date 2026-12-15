"""A currency typed in the wrong case in `--posting` or `add balance --amount` is named as one (w1/601).

Both flags hand their text to Beancount's grammar, which relayed the lexer's
`Invalid token: 'usd'`, and inside a cost `'usd}'`, a token nobody typed.
`add price`, `add open`, `add commodity`, `add custom` and bulk rows already
said "'usd' is not one commodity", and `--conversion usd` "Did you mean
'USD'?". The refusal now says both, quoting the word as typed. The value is
never upper-cased silently, and a lowercase word that is no currency, or any
other token the lexer refuses, keeps the lexer's message. A currency sign
(`$12.50`) is named as one instead (w1/602, `test_add_currency_sign.py`).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from bea_engine import protocol
from bea_engine.ledger import adding

ROOT = Path(__file__).resolve().parents[1]
BASE = (
    'option "operating_currency" "USD"\n'
    "2026-01-01 open Assets:Checking USD\n"
    "2026-01-01 open Assets:Broker\n"
    "2026-01-01 open Expenses:Food\n"
)
GRAMMAR = (
    "is not one commodity; use capital letters and digits, optionally with ' . _ - inside, "
    "such as USD, VFINX, NT.TO or /6J."
)


def _named(word: str, meant: str) -> str:
    return f"{word!r} {GRAMMAR} Did you mean {meant!r}?"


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


def _refused(ledger: Path, directive: str, request: dict) -> list[str]:
    with pytest.raises(protocol.UsageError) as refusal:
        adding.answer(ledger, directive, request)
    assert ledger.read_text(encoding="utf-8") == BASE
    return list(refusal.value.details or [])


def _posting_details(ledger: Path, *postings: str) -> list[str]:
    return _refused(ledger, "transaction", {"date": "2026-01-05", "narration": "Lunch", "postings": list(postings)})


@pytest.mark.parametrize(
    ("posting", "details"),
    [
        ("Expenses:Food 12.50 usd", [_named("usd", "USD")]),
        ("Expenses:Food 12.50 Usd", [_named("Usd", "USD")]),
        # The lexer quotes only the `d` it could not place after `US`.
        ("Expenses:Food 12.50 USd", [_named("USd", "USD")]),
        ("Expenses:Food usd", [_named("usd", "USD")]),
        ("Assets:Broker 2 vti {100.00 USD}", [_named("vti", "VTI")]),
        # Not `'usd}'`, the token the lexer read up to the next space.
        ("Assets:Broker 2 VTI {100.00 usd}", [_named("usd", "USD")]),
        ("Assets:Broker 2 VTI {{200.00 usd}}", [_named("usd", "USD")]),
        ('Assets:Broker 2 VTI {100.00 usd, "usd lot"}', [_named("usd", "USD")]),
        ("Assets:Broker 2 VTI @ 100.00 usd", [_named("usd", "USD")]),
        ("Assets:Broker 2 vti {100 usd}", [_named("vti", "VTI"), _named("usd", "USD")]),
        # Read the way the other w1/347 and w1/397 spellings are.
        ("Expenses:Food .5 usd", [_named("usd", "USD")]),
    ],
)
def test_a_posting_names_a_currency_in_the_wrong_case(ledger: Path, posting: str, details: list[str]) -> None:
    assert _posting_details(ledger, posting, "Assets:Checking") == [f"--posting 1: {detail}" for detail in details]


@pytest.mark.parametrize(
    ("posting", "token"),
    [
        # A lowercase word where no currency goes is not one in the wrong case.
        # A currency sign is named as one (test_add_currency_sign.py, w1/602).
        ("Expenses:Food twelve USD", "twelve"),
        ("Expenses:Food 12.50 USD lunch", "lunch"),
    ],
)
def test_other_refused_tokens_keep_the_lexer_message(ledger: Path, posting: str, token: str) -> None:
    assert _posting_details(ledger, posting, "Assets:Checking") == [f"--posting 1: Invalid token: {token!r}"]


def test_the_second_posting_is_the_one_named(ledger: Path) -> None:
    assert _posting_details(ledger, "Assets:Checking -12.50 USD", "Expenses:Food 12.50 usd") == [
        f"--posting 2: {_named('usd', 'USD')}"
    ]


def test_a_ledger_with_renamed_roots_is_named_too(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    base = 'option "name_expenses" "Aufwand"\n2026-01-01 open Assets:Checking EUR\n2026-01-01 open Aufwand:Essen\n'
    ledger.write_text(base)
    with pytest.raises(protocol.UsageError) as refusal:
        adding.answer(
            ledger,
            "transaction",
            {"date": "2026-01-05", "narration": "Lunch", "postings": ["Aufwand:Essen 12.50 eur", "Assets:Checking"]},
        )
    assert refusal.value.details == [f"--posting 1: {_named('eur', 'EUR')}"]
    assert ledger.read_text(encoding="utf-8") == base


@pytest.mark.parametrize(
    ("amount", "detail"),
    [
        ("-12.50 usd", _named("usd", "USD")),
        ("-12.50 Usd", _named("Usd", "USD")),
        ("-12.50 ~ 0.01 usd", _named("usd", "USD")),
        ("-12.50 USD lunch", "Invalid token: 'lunch'"),
    ],
)
def test_a_balance_amount_names_a_currency_in_the_wrong_case(ledger: Path, amount: str, detail: str) -> None:
    request = {"date": "2026-01-06", "account": "Assets:Checking", "amount": amount}
    assert _refused(ledger, "balance", request) == [f"--amount: {detail}"]


def test_a_bulk_amount_names_a_cost_currency_in_the_wrong_case(ledger: Path) -> None:
    rows = [
        {
            "date": "2026-01-05",
            "postings": [{"account": "Assets:Broker", "amount": "2 VTI {100 usd}"}, {"account": "Assets:Checking"}],
        }
    ]
    with pytest.raises(protocol.LedgerError) as refusal:
        adding.answer(ledger, "transactions", {"rows": rows})
    assert ledger.read_text(encoding="utf-8") == BASE
    (detail,) = [line for line in refusal.value.details or [] if line.startswith("Row 1")]
    assert f"as a posting fragment: {_named('usd', 'USD')} Use 'NUMBER CURRENCY'" in detail
    assert "Invalid token" not in detail


def test_the_cli_refuses_with_exit_2_in_text_and_json(ledger: Path) -> None:
    transaction = ("-f", str(ledger), "add", "transaction", "Buy", "--date", "2026-01-05")
    text = _bea(ledger.parent, *transaction, "-p", "Assets:Broker 2 VTI {100.00 usd}", "-p", "Assets:Checking")
    assert text.returncode == 2, text.stderr
    assert f"--posting 1: {_named('usd', 'USD')}" in text.stderr
    assert "usd}" not in text.stderr

    balance = ("add", "balance", "--date", "2026-01-06", "-a", "Assets:Checking", "--amount", "-12.50 usd")
    answered = _bea(ledger.parent, "--json", "-f", str(ledger), *balance)
    assert answered.returncode == 2, answered.stderr
    error = json.loads(answered.stdout or answered.stderr)["error"]
    assert error["exit_code"] == 2
    assert error["details"] == [f"--amount: {_named('usd', 'USD')}"]

    unchanged = _bea(
        ledger.parent, "--json", *transaction, "-p", "Expenses:Food 12.50 USD lunch", "-p", "Assets:Checking"
    )
    assert unchanged.returncode == 2, unchanged.stderr
    details = json.loads(unchanged.stdout or unchanged.stderr)["error"]["details"]
    assert details == ["--posting 1: Invalid token: 'lunch'"]
    assert ledger.read_text(encoding="utf-8") == BASE

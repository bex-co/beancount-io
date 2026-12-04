"""`bea add` writes posting arithmetic with the digits Beancount books for it (w1/490).

Beancount evaluates amount arithmetic while it parses, with Python's
Decimal: `45.60*0.5 USD` is booked as `22.800 USD`, `12.00*1.08` as
`12.9600`, `45.60/0.5` as `91.2`. Those digits are the ones its display
context learns and its tolerances come from, so a `balance` typed as
`45.60/0.5 USD` accepts an account holding 91.24. `add` writes exactly that
number, so the line it writes means to Beancount what the typed expression
would, and its reports read the same as over the hand-typed expression.
Rounding the result to the operands' decimals (`22.80`, `91.20`) would
invent a precision Beancount never gave the typed line.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from decimal import Decimal
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

LEDGER = """\
option "operating_currency" "USD"

2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Broker
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening USD

2026-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Equity:Opening  -1000.00 USD
"""

# Typed expression, and the number Beancount books for it.
BOOKED = [
    ("45.60*0.5", "22.800"),
    ("12.00*1.08", "12.9600"),
    ("2.00*500.00", "1000.0000"),
    ("45.60/0.5", "91.2"),
    ("19.99*1.0825", "21.639175"),
    ("84/2", "42"),
]


def _bea(tmp_path: Path, ledger: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--file", str(ledger), *args],
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _ledger(tmp_path: Path, name: str = "main.bean", text: str = LEDGER) -> Path:
    ledger = tmp_path / name
    ledger.write_text(text, encoding="utf-8")
    return ledger


def _appended(ledger: Path, base: str = LEDGER) -> list[str]:
    """The lines `add` appended to the fixture, whitespace collapsed."""
    added = ledger.read_text(encoding="utf-8")[len(base) :]
    return [" ".join(line.split()) for line in added.splitlines() if line.strip()]


def _upstream_units(posting: str) -> Decimal:
    """The units number Beancount's own parser books for a typed posting line."""
    from beancount.parser import parser

    entries, errors, _ = parser.parse_string(f'2026-01-04 * "typed"\n  {posting}\n  Assets:Checking\n')
    assert not errors
    number = entries[0].postings[0].units.number
    assert isinstance(number, Decimal)
    return number


@pytest.mark.parametrize(("typed", "booked"), BOOKED)
def test_a_posting_is_written_with_the_number_beancount_books(tmp_path: Path, typed: str, booked: str) -> None:
    ledger = _ledger(tmp_path)

    result = _bea(
        tmp_path,
        ledger,
        *("--json", "add", "transaction", "Split dinner", "--date", "2026-01-04"),
        *("-p", f"Expenses:Food {typed} USD", "-p", "Assets:Checking"),
    )

    assert result.returncode == 0, result.stderr
    assert str(_upstream_units(f"Expenses:Food {typed} USD")) == booked
    assert _appended(ledger) == ['2026-01-04 * "Split dinner"', f"Expenses:Food {booked} USD", "Assets:Checking"]
    assert json.loads(result.stdout)["data"]["directive"]["postings"][0]["units"]["number"] == booked


def test_a_bulk_amount_is_written_with_the_number_beancount_books(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    rows = tmp_path / "rows.json"
    row = {
        "date": "2026-01-05",
        "narration": "Tax",
        "postings": [{"account": "Expenses:Food", "amount": "12.00*1.08 USD"}, {"account": "Assets:Checking"}],
    }
    rows.write_text(json.dumps([row]), encoding="utf-8")

    result = _bea(tmp_path, ledger, "add", "transactions", "--from", str(rows))

    assert result.returncode == 0, result.stderr
    assert _appended(ledger) == ['2026-01-05 * "Tax"', "Expenses:Food 12.9600 USD", "Assets:Checking"]


def test_a_cost_and_a_price_are_written_with_the_numbers_beancount_books(tmp_path: Path) -> None:
    from beancount.parser import parser

    ledger = _ledger(tmp_path)
    typed = ["Assets:Broker 2 HOOL {45.60*0.5 USD}", "Assets:Broker 10 EUR @ 12.00*1.08 USD"]

    for posting in typed:
        result = _bea(
            tmp_path,
            ledger,
            "add",
            "transaction",
            "Buy",
            "--date",
            "2026-01-04",
            "-p",
            posting,
            "-p",
            "Assets:Checking",
        )
        assert result.returncode == 0, result.stderr

    entries, errors, _ = parser.parse_string(
        "\n".join(f'2026-01-04 * "typed"\n  {p}\n  Assets:Checking\n' for p in typed)
    )
    assert not errors
    assert str(entries[0].postings[0].cost.number_per) == "22.800"
    assert str(entries[1].postings[0].price.number) == "12.9600"
    written = _appended(ledger)
    assert "Assets:Broker 2 HOOL {22.800 USD}" in written
    assert "Assets:Broker 10 EUR @ 12.9600 USD" in written


HOLDING_91_24 = (
    LEDGER
    + """
2026-01-03 * "Groceries"
  Expenses:Food  908.76 USD
  Assets:Checking
"""
)


def test_a_balance_keeps_the_tolerance_beancount_gives_the_typed_expression(tmp_path: Path) -> None:
    """`45.60/0.5` is 91.2 to Beancount, whose tolerance accepts 91.24; typed `91.20` does not."""
    from beancount import loader

    _, upstream_errors, _ = loader.load_string(HOLDING_91_24 + "\n2026-01-05 balance Assets:Checking  45.60/0.5 USD\n")
    ledger = _ledger(tmp_path, text=HOLDING_91_24)

    result = _bea(
        tmp_path, ledger, "add", "balance", "--date", "2026-01-05", "-a", "Assets:Checking", "--amount", "45.60/0.5 USD"
    )

    assert upstream_errors == []
    assert result.returncode == 0, result.stderr
    assert _appended(ledger, HOLDING_91_24) == ["2026-01-05 balance Assets:Checking 91.2 USD"]
    assert _bea(tmp_path, ledger, "check").returncode == 0

    control = _ledger(tmp_path, "control.bean", HOLDING_91_24)
    refused = _bea(
        tmp_path, control, "add", "balance", "--date", "2026-01-05", "-a", "Assets:Checking", "--amount", "91.20 USD"
    )

    assert refused.returncode == 1
    assert "0.04 too much" in " ".join(refused.stderr.split())
    assert control.read_text(encoding="utf-8") == HOLDING_91_24


@pytest.mark.parametrize("command", [("balance",), ("query", "select account, sum(position) group by account")])
def test_reports_read_the_written_line_as_they_read_the_typed_expression(
    tmp_path: Path, command: tuple[str, ...]
) -> None:
    """The written `22.800` widens a report exactly as the hand-typed `45.60*0.5` does, no more and no less."""
    written = _ledger(tmp_path)
    added = _bea(
        tmp_path,
        written,
        *("add", "transaction", "Split dinner", "--date", "2026-01-04"),
        *("-p", "Expenses:Food 45.60*0.5 USD", "-p", "Assets:Checking"),
    )
    assert added.returncode == 0, added.stderr
    by_hand = _ledger(
        tmp_path,
        "typed.bean",
        LEDGER + '\n2026-01-04 * "Split dinner"\n  Expenses:Food  45.60*0.5 USD\n  Assets:Checking\n',
    )

    from_written = _bea(tmp_path, written, *command)
    from_typed = _bea(tmp_path, by_hand, *command)

    assert from_written.returncode == from_typed.returncode == 0, from_written.stderr + from_typed.stderr
    assert from_written.stdout.replace(str(written), "LEDGER") == from_typed.stdout.replace(str(by_hand), "LEDGER")
    assert "22.800 USD" in from_written.stdout

"""An export holding summarizing entries opens the accounts those entries post to (w1/718).

`bea query "PRINT FROM OPEN ON 2026-01-01" -o 2026.bean` starts a new year's
ledger: Beancount replaces the years before with opening entries against
`Equity:Opening-Balances` and `Equity:Earnings:Previous`. It never opens those
accounts, so the export exited 0 and `bea check` rejected the file.
"""

from __future__ import annotations

import datetime
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core import data, inventory
from beancount.ops import summarize

from bea_engine import query
from tests.test_price_export_plugin_siblings import _bea

BOOKS = """option "operating_currency" "USD"
2025-01-01 open Assets:Bank USD
2025-01-01 open Income:Salary USD
2025-01-01 open Expenses:Food USD
2025-01-31 * "Salary"
  Assets:Bank     3000.00 USD
  Income:Salary
2025-11-20 * "Food"
  Expenses:Food    88.00 USD
  Assets:Bank
2026-01-15 * "Food"
  Expenses:Food    40.00 USD
  Assets:Bank
"""
EXCHANGE = """2025-01-01 open Assets:Euro EUR
2025-04-02 * "Exchange"
  Assets:Euro     250.00 EUR @ 1.10 USD
  Assets:Bank
2026-04-01 balance Assets:Euro  250.00 EUR
"""
#: Lots with a label, an account of two currencies, a pad, and accounts closed and opened around the year.
MORE = """2025-01-01 open Assets:Broker
2025-01-01 open Income:OldJob USD
2025-01-01 open Assets:Left "NONE"
2025-01-01 open Assets:Gone USD
2025-02-02 * "Buy"
  Assets:Broker   6 AAA {100.00 USD}
  Assets:Bank
2025-02-03 * "Buy again"
  Assets:Broker   5 AAA {120.00 USD, 2025-01-20, "hot"}
  Assets:Bank
2025-02-04 * "Last pay"
  Assets:Bank     10.00 USD
  Income:OldJob
2025-02-05 * "A lot long and a lot short"
  Assets:Left     5 BBB {10.00 USD}
  Assets:Left    -2 BBB {12.00 USD}
  Assets:Bank
2025-02-06 * "In and out"
  Assets:Gone     5.00 USD
  Assets:Bank
2025-02-07 * "In and out"
  Assets:Gone    -5.00 USD
  Assets:Bank
2025-03-01 close Income:OldJob
2025-03-01 close Assets:Left
2025-03-01 close Assets:Gone
2025-12-20 pad Assets:Bank Income:Salary
2026-01-10 balance Assets:Bank  1500.00 USD
2026-02-01 * "Sell"
  Assets:Broker  -2 AAA {100.00 USD} @ 140.00 USD
  Assets:Bank   280.00 USD
  Income:Salary
2026-02-02 note Assets:Gone "Tax form for a closed account"
2026-02-10 open Expenses:New USD
2026-02-11 * "New"
  Expenses:New    7.00 USD
  Assets:Bank
"""
FULL = BOOKS + EXCHANGE + MORE
NAMED = (
    "Equity:Opening-Balances",
    "Equity:Earnings:Previous",
    "Equity:Conversions:Previous",
    "Equity:Earnings:Current",
    "Equity:Conversions:Current",
)
RENAMED = """option "name_assets" "Activos"
option "name_equity" "Capital"
option "name_income" "Ingresos"
option "name_expenses" "Gastos"
option "account_previous_balances" "Saldos"
option "account_previous_earnings" "Resultado:Antes"
option "account_current_earnings" "Resultado:Ahora"
""" + FULL.replace("Assets:", "Activos:").replace("Income:", "Ingresos:").replace("Expenses:", "Gastos:")
START = datetime.date(2026, 1, 1)
NEW_YEAR = "PRINT FROM OPEN ON 2026-01-01"
OLD_YEAR = "PRINT FROM CLOSE ON 2026-01-01 CLEAR"
BOTH = "PRINT FROM OPEN ON 2025-02-03 CLOSE ON 2026-01-01 CLEAR"
WINDOWS = [
    NEW_YEAR,
    "PRINT FROM CLOSE ON 2026-01-01",
    OLD_YEAR,
    BOTH,
    "PRINT FROM CLEAR",
    "PRINT FROM OPEN ON 2030-01-01",
]


def _named(date: str, currencies: str = "", directive: str = "open") -> str:
    return "".join(f"{date} {directive} {account} {currencies}\n" for account in NAMED)


LEDGERS = {
    "one-currency": BOOKS,
    "exchange": BOOKS + EXCHANGE,
    "full": FULL,
    "fifo": 'option "booking_method" "FIFO"\n' + FULL,
    "renamed": RENAMED,
    "own-balances-account": 'option "account_previous_balances" "Earnings:Previous"\n' + FULL,
    "opens-them-earlier": FULL + _named("2025-01-01"),
    "opens-them-in-one-currency": FULL + _named("2025-01-01", "USD"),
    "opens-them-later": FULL + _named("2026-03-01", "USD"),
    "closes-them-before": FULL + _named("2025-01-01") + _named("2025-06-01", directive="close"),
    "closes-them-after": FULL + _named("2025-01-01") + _named("2026-03-01", directive="close"),
}


def _export(folder: Path, ledger: str, bql: str, **options: Any) -> str:
    source = folder / "main.bean"
    source.write_text(ledger)
    return str(query.text_answer(source, bql, **options)["text"])


def _directives(text: str, *kinds: str) -> list[str]:
    """The export's `open` (and `close`) lines, single-spaced."""
    return [" ".join(line.split()) for line in text.splitlines() if set(line.split()[1:2]) & set(kinds)]


def _balances(entries: Any) -> dict[str, Any]:
    held: dict[str, Any] = {}
    for entry in entries:
        if isinstance(entry, data.Transaction):
            for posting in entry.postings:
                held.setdefault(posting.account, inventory.Inventory()).add_position(posting)
    return {account: units for account, units in held.items() if not units.is_empty()}


@pytest.mark.parametrize("bql", WINDOWS)
@pytest.mark.parametrize("ledger", LEDGERS.values(), ids=LEDGERS)
def test_the_export_loads_with_the_balances_of_the_window(tmp_path: Path, ledger: str, bql: str) -> None:
    text = _export(tmp_path, ledger, bql)
    entries, errors, options = loader.load_file(str(tmp_path / "main.bean"))
    assert not errors
    if "OPEN ON" in bql:
        entries, _ = summarize.open_opt(entries, datetime.date.fromisoformat(bql.split()[4]), options)
    if "CLOSE ON" in bql:
        entries, _ = summarize.close_opt(entries, START, options)
    if "CLEAR" in bql:
        entries, _ = summarize.clear_opt(entries, None, options)

    (tmp_path / "export.bean").write_text(text)
    reloaded, errors, _ = loader.load_file(str(tmp_path / "export.bean"))

    assert [error.message for error in errors] == []
    # Per account, currency and lot: cost, date and label.
    assert _balances(reloaded) == _balances(entries)
    for kind in ("open", "close"):
        accounts = [line.split()[2] for line in _directives(text, kind)]
        assert len(accounts) == len(set(accounts))
    # A second export is the same file, whole or, under Beancount's own names, from the same date.
    for again in {"PRINT", bql if "account_previous" not in ledger and bql == NEW_YEAR else "PRINT"}:
        assert query.text_answer(tmp_path / "export.bean", again)["text"] == text


def test_the_opens_stand_before_the_entries_that_use_them(tmp_path: Path) -> None:
    text = _export(tmp_path, BOOKS, NEW_YEAR)

    head, _, rest = text.partition("\n\n")
    assert [" ".join(line.split()) for line in head.splitlines()] == [
        "2025-01-01 open Assets:Bank USD",
        "2025-01-01 open Income:Salary USD",
        "2025-01-01 open Expenses:Food USD",
        "2025-12-31 open Equity:Earnings:Previous",
        "2025-12-31 open Equity:Opening-Balances",
    ]
    assert rest.startswith("2025-12-31 S \"Opening balance for 'Assets:Bank' (Summarization)\"")


@pytest.mark.parametrize(
    ("own", "bql", "lines"),
    [
        # The earlier `open` stands; one that names currencies gains those the entries add.
        ("2025-01-01 open Equity:Opening-Balances", NEW_YEAR, ["2025-01-01 open Equity:Opening-Balances"]),
        ("2025-01-01 open Equity:Opening-Balances USD", NEW_YEAR, ["2025-01-01 open Equity:Opening-Balances USD,EUR"]),
        # A later one would leave the opening entries on an account not open yet.
        ("2026-03-01 open Equity:Opening-Balances", NEW_YEAR, ["2025-12-31 open Equity:Opening-Balances"]),
        # The conversion of the year's end is booked after the ledger closed the account.
        (
            "2025-01-01 open Equity:Conversions:Current\n2025-06-01 close Equity:Conversions:Current",
            OLD_YEAR,
            ["2025-01-01 open Equity:Conversions:Current", "2025-12-31 close Equity:Conversions:Current"],
        ),
    ],
    ids=["earlier", "in-one-currency", "later", "closed"],
)
def test_an_account_the_ledger_opens_is_opened_once(tmp_path: Path, own: str, bql: str, lines: list[str]) -> None:
    text = _export(tmp_path, BOOKS + EXCHANGE + own + "\n", bql)

    account = own.split()[2]
    assert [line for line in _directives(text, "open", "close") if line.split()[2] == account] == lines


def test_an_income_account_closed_in_the_year_is_cleared_before_its_close(tmp_path: Path) -> None:
    text = _export(tmp_path, FULL, OLD_YEAR)

    assert [line for line in _directives(text, "open", "close") if "OldJob" in line] == [
        "2025-01-01 open Income:OldJob USD",
        "2025-12-31 close Income:OldJob",
    ]


def test_an_account_closed_with_a_balance_keeps_its_own_open(tmp_path: Path) -> None:
    """Its lots need the booking method the ledger gives it."""
    text = _export(tmp_path, FULL, NEW_YEAR)

    assert '2025-01-01 open Assets:Left "NONE"' in _directives(text, "open", "close")


@pytest.mark.parametrize(
    "bql",
    [
        "PRINT FROM has_account('Assets:Bank') AND type = 'transaction' OPEN ON 2026-01-01",
        "PRINT FROM flag = 'S' OPEN ON 2026-01-01",
        "PRINT FROM year = 2025 CLOSE ON 2026-01-01 CLEAR",
    ],
    ids=["account", "flag", "year"],
)
def test_a_filter_that_drops_the_opens_still_exports_a_file_that_loads(tmp_path: Path, bql: str) -> None:
    (tmp_path / "export.bean").write_text(_export(tmp_path, FULL, bql))

    _, errors, _ = loader.load_file(str(tmp_path / "export.bean"))

    assert [error.message for error in errors] == []


@pytest.mark.parametrize(
    ("ledger", "bql"),
    [
        (FULL, "PRINT"),
        (FULL, "PRINT FROM year = 2025"),
        (FULL, "PRINT FROM year = 2026 OPEN ON 2026-01-01"),
        (BOOKS, "PRINT FROM CLOSE ON 2026-01-01"),
        (BOOKS + EXCHANGE + _named("2025-01-01"), NEW_YEAR),
    ],
    ids=["all", "year", "no-summary-entry-left", "nothing-to-convert", "all-open-already"],
)
def test_an_export_that_needs_no_open_is_what_beancount_answers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, ledger: str, bql: str
) -> None:
    text = _export(tmp_path, ledger, bql)

    monkeypatch.setattr(query, "_with_summary_accounts", lambda rows, ledger: rows)

    assert text == _export(tmp_path, ledger, bql)


def test_an_account_the_ledger_never_opens_stays_an_error(tmp_path: Path) -> None:
    ledger = BOOKS.replace("2025-01-01 open Assets:Bank USD\n", "")

    (tmp_path / "export.bean").write_text(_export(tmp_path, ledger, NEW_YEAR, allow_errors=True))

    _, errors, _ = loader.load_file(str(tmp_path / "export.bean"))
    assert {error.message for error in errors} == {"Invalid reference to unknown account 'Assets:Bank'"}


def test_the_new_year_file_passes_check(tmp_path: Path) -> None:
    """The note's repro: over an older export, by `-o`, on stdout and as a stored query."""
    source, new = tmp_path / "main.bean", tmp_path / "2026.bean"
    source.write_text(FULL + f'2026-01-01 query "new-year" "{NEW_YEAR}"\n')
    new.write_text("; last year's export\n")

    exported = _bea(tmp_path, "-f", str(source), "query", NEW_YEAR, "-o", str(new))

    assert (exported.returncode, exported.stdout, exported.stderr) == (0, "", "")
    for bql in (NEW_YEAR, ".run new-year"):
        assert _bea(tmp_path, "-f", str(source), "query", bql).stdout.rstrip("\n") == new.read_text().rstrip("\n")
    check = _bea(tmp_path, "-f", str(new), "check")
    assert check.returncode == 0, check.stderr
    stock = subprocess.run([sys.executable, "-m", "beancount.scripts.check", str(new)], capture_output=True, text=True)
    assert (stock.returncode, stock.stderr) == (0, "")
    # `bea format` aligns amounts and leaves each `open` where and as it is.
    formatted = _bea(tmp_path, "format", str(new))
    opens = [line for line in new.read_text().splitlines() if " open Equity:" in line]
    assert opens and [line for line in formatted.stdout.splitlines() if " open Equity:" in line] == opens

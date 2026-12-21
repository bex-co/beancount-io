"""A transaction a ledger line flags `P` is no pad's padding, in the reports or in a write's hints (w1/618).

Beancount books the padding it synthesizes for a `pad` with the `P` flag at
that pad's own line, but any transaction may carry the flag (w1/283). Read
by the flag alone, a written `1.005 USD` counted as computed and printed
`1.01 USD` in every report while `bea query` printed `98.995 USD`, and a
write it broke an assertion with was told "the proposed pad of …", the
advice for writing that assertion, or nothing about what moved it. Each `P`
case below must read as the `*` control does; each real-pad control keeps
w1/576's precision and w1/456's wording.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from tests.test_list_replay_inferred_leg import _bea

OPENS = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening USD
"""

# The assertion at line 10 holds at 100.00 USD.
LEDGER = (
    OPENS
    + """
2026-01-02 * "Opening"
  Assets:Bank  100.00 USD
  Equity:Opening

2026-01-10 balance Assets:Bank 100.00 USD
"""
)

FLAGS = pytest.mark.parametrize("flag", ["*", "P"], ids=["star", "p-flag"])


def _book(tmp_path: Path, text: str) -> Path:
    book = tmp_path / "main.bean"
    book.write_text(text)
    assert _bea(tmp_path, book, "check").returncode == 0
    return book


def _ok(tmp_path: Path, book: Path, *args: str) -> str:
    result = _bea(tmp_path, book, *args, json_output=False)
    assert result.returncode == 0, result.stderr or result.stdout
    return result.stdout + result.stderr


def _refused(tmp_path: Path, book: Path, *args: str) -> str:
    before = book.read_bytes()
    result = _bea(tmp_path, book, *args, json_output=False)
    assert result.returncode == 1, result.stderr or result.stdout
    assert book.read_bytes() == before
    return " ".join((result.stdout + result.stderr).split())


def _rows(output: str) -> dict[str, str]:
    """`bea balance`'s rows, each leaf name to its figure."""
    return {line.split()[0]: " ".join(line.split()[1:]) for line in output.splitlines() if line.startswith("    ")}


@FLAGS
def test_the_reports_keep_the_digits_it_writes(tmp_path: Path, flag: str) -> None:
    book = _book(tmp_path, LEDGER + f'\n2026-01-15 {flag} "Lunch"\n  Expenses:Food   1.005 USD\n  Assets:Bank\n')

    rows = _rows(_ok(tmp_path, book, "balance", "bank", "food"))
    statement = " ".join(_ok(tmp_path, book, "report", "income-statement").split())
    table = _ok(tmp_path, book, "query", "SELECT account, sum(position) WHERE account = 'Assets:Bank' GROUP BY account")

    assert rows == {"Bank": "98.995 USD", "Food": "1.005 USD"}
    assert "Net Profit: -1.005 USD" in statement
    assert "Assets:Bank 98.995 USD" in " ".join(table.split())


def test_a_real_pads_legs_still_print_at_the_ledgers_precision(tmp_path: Path) -> None:
    # Booked at the tolerance's quantum, the omitted leg is `-30.000 USD`, so
    # the pad to 65.50 inserts `-4.500 USD`: computed, not written (w1/576).
    book = _book(
        tmp_path,
        'option "inferred_tolerance_default" "*:0.001"\n'
        + LEDGER
        + '\n2026-01-12 * "Groceries"\n  Expenses:Food  30 USD\n  Assets:Bank\n'
        + "\n2026-01-20 pad Assets:Bank Equity:Opening\n2026-02-01 balance Assets:Bank 65.50 USD\n",
    )

    rows = _rows(_ok(tmp_path, book, "balance", "bank", "food"))
    statement = " ".join(_ok(tmp_path, book, "report", "balance-sheet").split())
    details = _ok(tmp_path, book, "list", "transaction", "--details")
    printed = _ok(tmp_path, book, "query", "-f", "beancount", "PRINT FROM date = 2026-01-20")

    assert rows == {"Bank": "65.50 USD", "Food": "30.00 USD"}
    assert "Net Worth: 65.50 USD" in statement
    for text in (details, printed):
        assert re.search(r"^\s+Assets:Bank\s+-4\.50 USD$", text, re.M), text


@FLAGS
def test_details_and_print_keep_the_digits_it_writes_beside_a_cost(tmp_path: Path, flag: str) -> None:
    # `10 VT {90.05 EUR}` states EUR to two places, which bounds the zeros a
    # computed leg keeps; the cash leg here is written to three.
    book = _book(
        tmp_path,
        'option "operating_currency" "EUR"\n2026-01-01 open Assets:Broker\n2026-01-01 open Assets:Cash EUR\n'
        + '2026-01-01 open Equity:Opening\n\n2026-01-02 * "Opening"\n  Assets:Cash  1000.00 EUR\n  Equity:Opening\n'
        + f'\n2026-01-05 {flag} "Buy"\n  Assets:Broker  10 VT {{90.05 EUR}}\n  Assets:Cash  -900.500 EUR\n',
    )

    details = _ok(tmp_path, book, "list", "transaction", "--details")
    printed = _ok(tmp_path, book, "query", "-f", "beancount", "PRINT FROM date = 2026-01-05")

    for text in (details, printed):
        assert re.search(r"^\s+Assets:Cash\s+-900\.500 EUR$", text, re.M), text


@FLAGS
def test_an_add_it_breaks_an_assertion_with_is_named_by_its_title(tmp_path: Path, flag: str) -> None:
    book = _book(tmp_path, LEDGER)
    held = f"The existing assertion at {book}:10 held at 100.00 USD before this write"
    remedy = (
        "If it is already recorded, leave it out; if it happened after that statement, date it 2026-01-10 or later."
    )

    refund = _refused(tmp_path, book, "add", "transaction", "Refund", "--flag", flag, "--date", "2026-01-05",
                      "-p", "Assets:Bank 5.00 USD", "-p", "Expenses:Food")  # fmt: skip
    groceries = _refused(tmp_path, book, "add", "transaction", "Groceries", "--flag", flag, "--date", "2026-01-05",
                         "-p", "Expenses:Food 5.00 USD", "-p", "Assets:Bank")  # fmt: skip

    assert (
        f'{held}; the proposed transaction "Refund" dated 2026-01-05 moves Assets:Bank by +5.00 USD before it. {remedy}'
    ) in refund
    assert "edit that assertion" not in refund
    assert (
        f'{held}; the proposed transaction "Groceries" dated 2026-01-05 moves Assets:Bank by -5.00 USD before it. '
        f"{remedy}"
    ) in groceries
    assert "proposed pad" not in groceries


def test_a_real_pad_an_add_proposes_keeps_its_wording(tmp_path: Path) -> None:
    book = _book(tmp_path, LEDGER)

    # A pad of another account is named as the pad it is.
    other = _refused(tmp_path, book, "add", "balance", "--date", "2026-01-06", "-a", "Expenses:Food",
                     "--amount", "5.00 USD", "--pad-from", "Assets:Bank")  # fmt: skip
    # A pad of the asserted account itself gets the advice written for it.
    asserted = _refused(tmp_path, book, "add", "balance", "--date", "2026-01-06", "-a", "Assets:Bank",
                        "--amount", "105.00 USD", "--pad-from", "Equity:Opening")  # fmt: skip

    assert (
        f"The existing assertion at {book}:10 held at 100.00 USD before this write; the proposed pad of "
        "Expenses:Food from Assets:Bank dated 2026-01-05 moves Assets:Bank by -5.00 USD before it."
    ) in other
    assert (
        f"Review transactions against the existing assertion at {book}:10. Correct missing transactions or edit "
        "that assertion; adding another balance would duplicate it."
    ) in asserted
    assert "before this write" not in asserted


@FLAGS
def test_an_update_it_breaks_an_assertion_with_names_the_rewritten_entry(tmp_path: Path, flag: str) -> None:
    book = _book(
        tmp_path,
        OPENS
        + '\n2026-01-02 * "Opening"\n  Assets:Bank  100.00 USD\n  Equity:Opening\n'
        + f'\n2026-01-05 {flag} "Refund"\n  Assets:Bank  5.00 USD\n  Expenses:Food\n'
        + "\n2026-01-10 balance Assets:Bank 105.00 USD\n",
    )

    flat = _refused(tmp_path, book, "update", "transaction", "--id", f"{book}:10",
                    "--account", "Assets:Bank=Equity:Opening", "--apply")  # fmt: skip

    assert (
        f"The existing assertion at {book}:14 held at 105.00 USD before this write; the transaction rewritten at "
        f'{book}:10 "Refund" dated 2026-01-05 moves Assets:Bank by -5.00 USD before it. Leave the change out.'
    ) in flat


def test_an_update_never_names_a_real_pads_padding_as_rewritten(tmp_path: Path) -> None:
    # Moving the refund off the bank changes what the pad inserts, and so
    # what it takes from Equity:Opening: the padding is the pad's, not an
    # entry the update rewrote (w1/464).
    book = _book(
        tmp_path,
        OPENS
        + "2026-01-01 open Expenses:Dining USD\n"
        + '\n2026-01-02 * "Refund"\n  Assets:Bank  5.00 USD\n  Expenses:Food\n'
        + "\n2026-01-03 pad Assets:Bank Equity:Opening\n2026-01-04 balance Assets:Bank 100.00 USD\n"
        + "2026-01-10 balance Equity:Opening -95.00 USD\n",
    )

    flat = _refused(tmp_path, book, "update", "transaction", "--id", f"{book}:7",
                    "--account", "Assets:Bank=Expenses:Dining", "--apply")  # fmt: skip

    assert (
        f"The existing assertion at {book}:13 held at -95.00 USD before this write; the write changes what "
        "Equity:Opening holds before 2026-01-10."
    ) in flat
    assert "rewritten at" not in flat
    assert "proposed pad" not in flat

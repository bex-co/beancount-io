"""A ledger that already holds a quotient that does not terminate takes every write (w1/626).

Beancount evaluates amount arithmetic while it parses, and the loader reads
`(100.00 / 3) USD` at 28 digits, so `bea check` passed such a ledger. The
write paths that re-read the files for their duplicate, conflict and import
identity decisions parsed them at unlimited precision, where that quotient
cannot be computed: the engine died with SIGSEGV, every non-transaction
`add` and every `import --apply` exited 4 (the preview 1), and the hint sent
the user to search for a `/0` the ledger did not hold.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path

import pytest

from bea_engine.ledger.reader import parse_authored
from tests.test_import_source_facts import _bea

LEDGER = """option "operating_currency" "USD"

2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Savings USD
2026-01-01 open Assets:Cash EUR
2026-01-01 open Expenses:Split USD
2026-01-01 open Expenses:Uncategorized
2026-01-01 open Equity:Opening-Balances

2026-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Equity:Opening-Balances

2026-01-03 * "Dinner split three ways"
  Expenses:Split  (100.00 / 3) USD
  Assets:Checking

2026-01-03 * "Euros at a third off"
  Assets:Cash  1.00 EUR @ (4.00 / 3) USD
  Equity:Opening-Balances
"""
ADDS = {
    # 1000.00 - 100.00/3 is 966.666..., which the 0.005 tolerance of 966.67 accepts.
    "balance": (
        ["balance", "--date", "2026-01-05", "--account", "Assets:Checking", "--amount", "966.67 USD"],
        "2026-01-05 balance Assets:Checking 966.67 USD",
    ),
    "pad": (
        [
            "balance",
            "--date",
            "2026-01-06",
            "--account",
            "Assets:Savings",
            "--amount",
            "50.00 USD",
            "--pad-from",
            "Equity:Opening-Balances",
            "--pad-date",
            "2026-01-04",
        ],
        "2026-01-04 pad Assets:Savings Equity:Opening-Balances",
    ),
    "price": (["price", "--date", "2026-01-05", "--commodity", "EUR", "--amount", "1.10 USD"], "2026-01-05 price EUR"),
    "note": (["note", "--date", "2026-01-05", "-a", "Assets:Checking", "-m", "Hello"], 'note Assets:Checking "Hello"'),
    "event": (["event", "--date", "2026-01-05", "-t", "location", "-d", "Paris"], 'event "location" "Paris"'),
    "commodity": (["commodity", "--date", "2026-01-01", "-c", "EUR"], "2026-01-01 commodity EUR"),
    "custom": (
        ["custom", "--date", "2026-01-05", "-t", "budget", "-v", "account:Expenses:Split"]
        + ["-v", "text:monthly", "-v", "amount:100 USD"],
        'custom "budget" Expenses:Split "monthly" 100 USD',
    ),
    "open": (["open", "--date", "2026-01-01", "-a", "Expenses:Fees"], "2026-01-01 open Expenses:Fees"),
    "close": (["close", "--date", "2026-02-01", "-a", "Assets:Savings"], "2026-02-01 close Assets:Savings"),
    "document": (
        ["document", "--date", "2026-01-05", "-a", "Assets:Checking", "--path", "doc.pdf"],
        'document Assets:Checking "doc.pdf"',
    ),
}


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "doc.pdf").write_text("pdf")
    return tmp_path


def _lines(path: Path) -> list[str]:
    return [" ".join(line.split()) for line in path.read_text().splitlines()]


@pytest.mark.parametrize("kind", ADDS)
def test_each_add_writes_and_a_retry_finds_the_copy(ledger: Path, kind: str) -> None:
    args, written = ADDS[kind]

    first = _bea(ledger, "add", *args)
    assert first.returncode == 0, first.stderr
    assert json.loads(first.stdout)["data"]["written"] >= 1
    assert any(written in line for line in _lines(ledger / "main.bean")), (ledger / "main.bean").read_text()
    after = (ledger / "main.bean").read_bytes()

    again = _bea(ledger, "add", *args)
    assert again.returncode == 0, again.stderr
    assert json.loads(again.stdout)["data"]["written"] == 0
    assert (ledger / "main.bean").read_bytes() == after
    assert _bea(ledger, "check").returncode == 0


def test_an_import_previews_writes_and_reimports_as_a_duplicate(ledger: Path) -> None:
    (ledger / "bank.csv").write_text("Date,Description,Amount\n2026-01-10,Coffee,-4.50\n")
    csv = ["import", "bank.csv", "--csv", "date=Date,amount=Amount,narration=Description", "--account"]
    before = (ledger / "main.bean").read_bytes()

    preview = _bea(ledger, *csv, "Assets:Checking")
    assert preview.returncode == 0, preview.stderr
    assert (ledger / "main.bean").read_bytes() == before

    applied = _bea(ledger, *csv, "Assets:Checking", "--apply")
    assert applied.returncode == 0, applied.stderr
    assert json.loads(applied.stdout)["data"]["written"] == 1
    assert "Assets:Checking -4.50 USD" in _lines(ledger / "main.bean")
    after = (ledger / "main.bean").read_bytes()

    repeated = _bea(ledger, *csv, "Assets:Checking", "--apply")
    assert repeated.returncode == 0, repeated.stderr
    assert json.loads(repeated.stdout)["data"]["written"] == 0
    assert (ledger / "main.bean").read_bytes() == after


def _numbers(text: str) -> list[Decimal]:
    """Each posting's stated units and per-unit price number, in file order."""
    found: list[Decimal] = []
    for entry in parse_authored(text, "main.bean"):
        for posting in getattr(entry, "postings", ()):
            numbers = (getattr(amount, "number", None) for amount in (posting.units, posting.price))
            found.extend(number for number in numbers if isinstance(number, Decimal))
    return found


#: What the loader books for `100.00 / 3`, at its 28 digits.
THIRD = Decimal("33.33333333333333333333333333")


def test_a_quotient_reads_as_the_loader_books_it_and_a_total_price_is_kept() -> None:
    # Under unlimited precision the first killed the parser and the second was dropped.
    text = (
        '2026-01-03 * "Split"\n  Expenses:Split  (100.00 / 3) USD\n  Assets:Checking\n'
        '2026-01-04 * "Shares"\n  Assets:Shares  3 HOOL @@ 100.00 USD\n  Assets:Checking\n'
    )

    assert _numbers(text) == [THIRD, Decimal(3), THIRD]


def test_a_wide_literal_stays_exact_beside_a_quotient() -> None:
    wide = "-12345678901.123456789012345678901234"
    text = (
        f'2026-01-03 * "Wide"\n  Assets:Checking  {wide} USD\n  Equity:Opening\n'
        '2026-01-04 * "Split"\n  Expenses:Split  (100.00 / 3) USD\n  Assets:Checking\n'
    )

    wide_number, third = _numbers(text)
    assert str(wide_number) == wide
    assert re.fullmatch(r"33\.3{30,}", str(third)), third


def test_digits_in_a_string_or_a_comment_do_not_widen_the_quotient() -> None:
    digits = "1234567890" * 5
    text = (
        f'2026-01-03 * "Ref {digits}" ; {digits}\n  ref: "{digits}"\n'
        "  Expenses:Split  (100.00 / 3) USD\n  Assets:Checking\n"
    )

    assert _numbers(text) == [THIRD]

"""A reused bank reference no longer hides the entry its row repeats (w1/655).

A standing order's transfer carries one reference every time. The ID hit on an
earlier occurrence was the only reason given, "not a unique ID", so the
documented `--duplicates include` booked a transfer the other bank's import had
already written a second time. Within one export, a hand-entered twin was hidden
the same way.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from tests.test_import_transfer_overlapping_export import FROM, TO, Books, Row, both_orders

ORDER = "SO-1001"
FIRST: Row = ("02", FROM, "500.00", ORDER)
SECOND: Row = ("16", FROM, "500.00", ORDER)
BOTH_BOOKED = {"Checking": "-1000.00", "Savings": "1000.00"}
IN_LEDGER = (
    f"Stable ID bank:{ORDER} is already in the ledger on 2024-02-02, 14 days from this row; "
    "a reference reused on other dates, such as a monthly autopay's, is not a unique ID."
)
IN_EXPORT = (
    f"Stable ID bank:{ORDER} repeats row 1 of this import on a different date; "
    "a reference shared by separate transactions is not a unique ID."
)


@pytest.fixture
def books(tmp_path: Path) -> Books:
    return Books(tmp_path, ids=True)


def _last_row(books: Books, export: list[Row]) -> dict[str, Any]:
    code, data = books.run("Savings", export)
    assert code == 0
    rows = data["rows"]
    assert isinstance(rows, list)
    row: dict[str, Any] = rows[-1]
    assert row["status"] == "possible_duplicate"
    return row


def _names_the_transfer(row: dict[str, Any], reused: str) -> None:
    assert row["reason"].startswith("A transfer from Assets:Checking dated 1 day earlier already posts 500.00 USD")
    assert row["reason"].endswith(reused.replace("Stable ID", " Its ID"))
    assert row["match"]["entry"].startswith(f'2024-02-15 * "{TO}"')


def test_a_reference_first_seen_in_the_ledger_names_the_transfer(books: Books) -> None:
    assert books.book("Savings", [FIRST]) == 1
    assert books.book("Checking", [("01", TO, "-500.00", "C-1"), ("15", TO, "-500.00", "C-2")]) == 1

    _names_the_transfer(_last_row(books, [SECOND]), IN_LEDGER)
    assert books.run("Savings", [SECOND], "--apply")[0] == 4
    assert books.book("Savings", [SECOND]) == 0

    assert books.totals() == BOTH_BOOKED


def test_a_reference_repeated_within_one_export_names_the_transfer(books: Books) -> None:
    assert books.book("Checking", [("15", TO, "-500.00", "C-2")]) == 1

    _names_the_transfer(_last_row(books, [FIRST, SECOND]), IN_EXPORT)
    assert books.book("Savings", [FIRST, SECOND]) == 1

    assert books.totals() == BOTH_BOOKED


def test_a_reference_repeated_within_one_export_names_the_hand_entered_twin(books: Books) -> None:
    books.append(f'2024-02-16 * "{FROM}"\n  Assets:Savings  500.00 USD\n  Assets:Checking\n')

    row = _last_row(books, [FIRST, SECOND])
    assert row["reason"] == (
        "Date, narration and source amount match; only one of them carries a bank ID."
        + IN_EXPORT.replace("Stable ID", " Its ID")
    )
    assert row["match"]["entry"].startswith(f'2024-02-16 * "{FROM}"')
    assert books.book("Savings", [FIRST, SECOND]) == 1

    assert books.totals() == BOTH_BOOKED


def test_a_reference_both_banks_share_names_the_transfer(books: Books) -> None:
    assert books.book("Savings", [FIRST]) == 1
    assert books.book("Checking", [("15", TO, "-500.00", ORDER)]) == 1

    row = _last_row(books, [SECOND])
    assert row["reason"].startswith(f"Stable ID bank:{ORDER} is on the other side of a transfer from Assets:Checking")
    assert row["reason"].endswith(IN_LEDGER.replace("Stable ID", " Its ID"))
    assert row["match"]["entry"].startswith(f'2024-02-15 * "{TO}"')


@pytest.mark.parametrize("one_export", [False, True], ids=["across-exports", "one-export"])
def test_a_new_occurrence_keeps_its_reason_and_include_writes_it(books: Books, one_export: bool) -> None:
    """The other direction (w5/075, w5/599): nothing else holds the second transfer, so it is a real one."""
    if not one_export:
        assert books.book("Savings", [FIRST]) == 1
    export = [FIRST, SECOND] if one_export else [SECOND]

    row = _last_row(books, export)
    assert row["reason"] == (IN_EXPORT if one_export else IN_LEDGER)
    assert row["match"]["entry"].startswith(f'2024-02-02 * "{FROM}"')
    code, data = books.run("Savings", export, "--apply", "--duplicates", "include")
    assert (code, data["written"]) == (0, len(export))

    assert books.totals() == BOTH_BOOKED


@both_orders
def test_a_transfer_another_row_takes_is_not_named(books: Books, reverse: bool) -> None:
    """A transfer has one other side (w5/821): the reused reference beside it is a separate deposit."""
    assert books.book("Savings", [FIRST]) == 1
    assert books.book("Checking", [("15", TO, "-500.00", "C-2")]) == 1
    export: list[Row] = [("15", FROM, "500.00", "S-9"), SECOND]

    code, data = books.run("Savings", export[::-1] if reverse else export)
    assert code == 0
    rows = data["rows"]
    assert isinstance(rows, list)
    reasons = {row["date"]: row["reason"] for row in rows}
    assert reasons["2024-02-15"].startswith("A transfer from Assets:Checking dated the same day")
    assert reasons["2024-02-16"] == IN_LEDGER

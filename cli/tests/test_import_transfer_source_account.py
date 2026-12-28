"""A transfer is offered first to the row that posts back to its source account (w1/656).

Date and row order alone chose the row, so with equal transfers to savings and
a brokerage on one day, the savings transfer already in the ledger was offered
to the brokerage row. `--duplicates skip` then dropped the brokerage transfer
and booked the savings one twice, with exit 0.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from tests.test_import_transfer_overlapping_export import FROM, MOM, TO, Books, _ordered, both_orders, with_ids

BROKER = "TRANSFER TO BROKER"
CHECK = "CHECK 1044"


def _books(tmp_path: Path, *, ids: bool = False) -> Books:
    books = Books(tmp_path, ids=ids)
    books.append("2024-01-01 open Assets:Broker USD\n")
    with (tmp_path / "rules.toml").open("a") as rules:
        rules.write('[[rule]]\nmatch = "transfer to broker"\naccount = "Assets:Broker"\n')
    return books


@both_orders
@with_ids
@pytest.mark.parametrize(("other", "posted"), [(BROKER, "Broker"), (CHECK, "Uncategorized")])
@pytest.mark.parametrize(("booked", "own"), [("01", "01"), ("02", "01"), ("02", "05")], ids=["tie", "before", "after"])
def test_the_row_posting_back_takes_the_transfer(
    tmp_path: Path, booked: str, own: str, other: str, posted: str, ids: bool, reverse: bool
) -> None:
    """The other row is dated the transfer's own day, as near as the row that is its other side or nearer."""
    books = _books(tmp_path, ids=ids)
    assert books.book("Savings", [(booked, FROM, "500.00", "S-1")]) == 1
    export = _ordered([(booked, other, "-500.00", "C-1"), (own, TO, "-500.00", "C-2")], reverse)

    assert books.statuses("Checking", export) == _ordered(["new", "possible_duplicate"], reverse)
    assert books.book("Checking", export) == 1

    assert books.totals() == {"Checking": "-1000.00", "Savings": "500.00", posted: "500.00"}


@both_orders
@pytest.mark.parametrize("own", ["03", "06"], ids=["same-day", "three-days-later"])
def test_a_deposit_nearer_the_transfer_is_new(tmp_path: Path, own: str, reverse: bool) -> None:
    books = _books(tmp_path)
    assert books.book("Checking", [("03", TO, "-200.00", "")]) == 1
    export = _ordered([("03", MOM, "200.00", ""), (own, FROM, "200.00", "")], reverse)

    assert books.statuses("Savings", export) == _ordered(["new", "possible_duplicate"], reverse)
    assert books.book("Savings", export) == 1

    assert books.totals() == {"Checking": "-200.00", "Savings": "400.00", "Gift": "-200.00"}


@both_orders
def test_each_transfer_goes_to_the_row_of_its_own_source(tmp_path: Path, reverse: bool) -> None:
    """Dates alone cross the pairs: each row is nearer the other account's transfer."""
    books = _books(tmp_path)
    assert books.book("Savings", [("02", FROM, "500.00", "")]) == 1
    assert books.book("Broker", [("05", FROM, "500.00", "")]) == 1
    export = _ordered([("03", BROKER, "-500.00", ""), ("04", TO, "-500.00", "")], reverse)

    _, data = books.run("Checking", export)
    rows = data["rows"]
    assert isinstance(rows, list)
    assert [row["status"] for row in rows] == ["possible_duplicate"] * 2
    named = [row["reason"].split(" dated ")[0] for row in rows]
    assert named == _ordered(["A transfer from Assets:Broker", "A transfer from Assets:Savings"], reverse)


@pytest.mark.parametrize("text", [CHECK, BROKER])
def test_a_lone_row_posting_elsewhere_is_still_offered_the_transfer(tmp_path: Path, text: str) -> None:
    """An order, not a filter: no rule, or a wrong one, must not book the transfer twice unasked."""
    books = _books(tmp_path)
    assert books.book("Savings", [("02", FROM, "500.00", "")]) == 1

    assert books.statuses("Checking", [("03", text, "-500.00", "")]) == ["possible_duplicate"]


@both_orders
def test_a_second_transfer_to_the_same_account_is_new(tmp_path: Path, reverse: bool) -> None:
    """Rows that all post back keep the nearest-date rule, and the brokerage transfer beside them is new too."""
    books = _books(tmp_path)
    assert books.book("Savings", [("02", FROM, "500.00", "")]) == 1
    export = _ordered([("02", BROKER, "-500.00", ""), ("03", TO, "-500.00", ""), ("04", TO, "-500.00", "")], reverse)

    assert books.statuses("Checking", export) == _ordered(["new", "possible_duplicate", "new"], reverse)
    assert books.book("Checking", export) == 2

    assert books.totals() == {"Checking": "-1500.00", "Savings": "1000.00", "Broker": "500.00"}


@both_orders
def test_a_row_another_entry_explains_gives_way_though_it_posts_back(tmp_path: Path, reverse: bool) -> None:
    """The w1/654 rank stays ahead: the transfer entered by hand accounts for its row, so the other row is the side."""
    books = _books(tmp_path)
    assert books.book("Savings", [("01", FROM, "500.00", "")]) == 1
    books.append(f'2024-02-04 * "{TO}"\n  Assets:Checking  -500.00 USD\n  Assets:Savings\n')
    export = _ordered([("04", TO, "-500.00", ""), ("02", "ONLINE XFER", "-500.00", "")], reverse)

    assert books.statuses("Checking", export) == ["possible_duplicate"] * 2
    assert books.book("Checking", export) == 0

    assert books.totals() == {"Checking": "-1000.00", "Savings": "1000.00"}

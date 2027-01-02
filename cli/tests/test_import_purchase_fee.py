"""A purchase whose cost leaves out the fee, after an upgrade from a bea that put the fee into the lot (w1/809).

An importer gave 1000.00 USD as the cost and 1005.00 USD as what was paid. bea
0.6.0 wrote `{# 1000.00 USD}` and booked the lot at 1005.00 USD. Since w1/803
such a purchase is refused, and so was each sale of an older lot, with advice
that did not help. Brokers differ on whether the basis counts the fee, so a
refusal tells both ways on, and names the older entries where the ledger shows
them.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from bea_engine.ledger import reader
from tests.test_import_total_cost import SMALL, _buy, _gains, _import, _ledger, _refused, _sale, _total

HEAD = SMALL.format(method="FIFO")


def _each(number: str) -> str:
    return f'CostSpec({number}, None, "USD", None, None, None)'


#: How an importer gives a cost, and what 0.6.0 wrote for three files of it: the cost and the ids, from a run of it.
AS_0_6_0_WROTE = {
    "total": (
        lambda total: _total(f"{total}.00"),
        ("{# 1000.00 USD}", "{# 1100.00 USD}"),
        ("cf433aaf5309eabf", "3b4cd6da438302a3", "e758640c13346294"),
    ),
    "a float": (
        lambda total: _each(f"{total / 10}"),
        ("{USD}", "{USD}"),
        ("4eb35aab470d9ce4", "54b675c1e2a51c91", "1d9a36cebc2e2360"),
    ),
    "an Amount": (
        lambda total: f'Amount(D("{total / 10:.2f}"), "USD")',
        ("{}", "{}"),
        ("cf433aaf5309eabf", "3b4cd6da438302a3", "e758640c13346294"),
    ),
}
FEE = "  Expenses:Fees  5.00 USD\n"
NO_LOT = "which is the cost of no lot and not of the lots that the account's booking method takes."


def _bought(day: str, cost: str, paid: str = "1005.00", *, units: str = "10", more: str = "", id: str = "") -> str:
    return (
        f'\n{day} * "Buy {units} ACME"\n  import-id: "csv:sha256:{id or day}"\n  Assets:Broker:ACME  {units} ACME '
        f"{cost}\n  Assets:Broker:Cash  -{paid} USD\n{more}"
    )


JANUARY = _bought("2026-01-09", "{# 1000.00 USD}")
#: The same shares on the same day in another broker's account.
OTHER = "\n2026-01-01 open Assets:Other:ACME\n2026-01-01 open Assets:Other:Cash\n" + JANUARY.replace(
    ":Broker:", ":Other:"
)


def _books(kind: str, *, mended: bool) -> str:
    """January's and February's purchase, and the sale of January's shares, as 0.6.0 wrote them."""
    _, (january, february), (first, second, sold) = AS_0_6_0_WROTE[kind]
    more = FEE if mended else ""
    return (
        _bought("2026-01-09", january, id=first, more=more)
        + _bought("2026-02-09", february, "1105.00", id=second, more=more)
        + f'\n2026-03-09 * "Sell 10 ACME"\n  import-id: "csv:sha256:{sold}"\n  Assets:Broker:ACME  -10 ACME {january} '
        "@ 120.00 USD\n  Assets:Broker:Cash  1200.00 USD\n  Income:Gains\n"
    )


def _with(folder: Path, entries: str, method: str = "FIFO") -> Path:
    ledger = _ledger(folder, method, SMALL)
    with ledger.open("a") as file:
        file.write(entries)
    reader.forget_source_lines()
    return ledger


def _purchase(day: str, cost: str, paid: str, more: str = "") -> str:
    return _buy("10", cost, paid, day=day, name="Buy 10 ACME", more=more)


def _sold(day: str, price: str, cost: str) -> str:
    return _sale("10", cost, price=price, day=day, name="Sell 10 ACME")


@pytest.mark.parametrize("kind", AS_0_6_0_WROTE)
def test_a_fee_that_the_basis_leaves_out_gets_a_posting_in_the_importer_and_in_the_older_purchases(
    tmp_path: Path, kind: str
) -> None:
    at, *_ = AS_0_6_0_WROTE[kind]
    ledger = _with(tmp_path, _books(kind, mended=True))
    fee = '("Expenses:Fees", "5.00", "USD")'
    _import(ledger, _purchase("2026-04-09", at(1300), "1305.00", fee))
    _import(ledger, _sold("2026-05-09", "140.00", at(1100)))
    _import(ledger, _sold("2026-06-09", "150.00", at(1300)))
    assert _gains(ledger) == [
        ("10", "1000.00", "200.00"),
        ("10", "1100.00", "300.00"),
        ("10", "1300.00", "200.00"),
    ]

    older = (
        _purchase("2026-01-09", at(1000), "1005.00", fee),
        _purchase("2026-02-09", at(1100), "1105.00", fee),
        _sold("2026-03-09", "120.00", at(1000)),
    )
    unmended = _with(tmp_path, _books(kind, mended=False))
    for books in (ledger, unmended):
        again = _import(books, *older, apply=False)
        assert [row["status"] for row in again["rows"]] == ["duplicate"] * 3


@pytest.mark.parametrize("kind", AS_0_6_0_WROTE)
def test_a_fee_that_the_basis_counts_goes_into_the_importer_s_cost_and_the_older_entries_stay(
    tmp_path: Path, kind: str
) -> None:
    at, *_ = AS_0_6_0_WROTE[kind]
    ledger = _with(tmp_path, _books(kind, mended=False))
    _import(ledger, _purchase("2026-04-09", at(1305), "1305.00"))
    _import(ledger, _sold("2026-05-09", "140.00", at(1105)))
    _import(ledger, _sold("2026-06-09", "150.00", at(1305)))
    assert _gains(ledger) == [
        ("10", "1005.00", "195.00"),
        ("10", "1105.00", "295.00"),
        ("10", "1305.00", "195.00"),
    ]

    older = (_purchase("2026-01-09", at(1005), "1005.00"), _purchase("2026-02-09", at(1105), "1105.00"))
    again = _import(ledger, *older, _sold("2026-03-09", "120.00", at(1005)), apply=False)
    # The cost is part of the id, but 0.6.0 passed over a float in it.
    known = "duplicate" if kind == "a float" else "possible_duplicate"
    assert [row["status"] for row in again["rows"]] == [known] * 3


@pytest.mark.parametrize(
    "cost",
    [
        _total("1300.00"),
        _total("1300.00", per='D("0")'),
        _each("130"),
        _each("130.0"),
        _each('"130.00"'),
        _each('D("130.00")'),
        'Amount(D("130.00"), "USD")',
        'Cost(D("130.00"), "USD", None, None)',
    ],
)
def test_a_purchase_paid_with_more_than_its_cost_is_told_both_ways_on(tmp_path: Path, cost: str) -> None:
    given = (
        "Row 1: Transaction does not balance: (-5.00 USD). The importer gives 1300.00 USD as the cost of 10 ACME in "
        "Assets:Broker:ACME, and the other postings pay 1305.00 USD. If your broker shows the first as the cost basis, "
        "give the rest, such as a fee, a posting of its own"
    )
    row = _purchase("2026-04-09", cost, "1305.00")
    said = _refused(_with(tmp_path, ""), row)
    assert said == f"{given}. If it shows the second, give that as the cost."

    older = (
        _bought("2026-01-09", "{# 1000.00 USD}"),
        _bought("2026-01-10", "{USD}"),
        # These need nothing: the fee is posted, the cost is whole, or the lot took up a cent.
        _bought("2026-01-11", "{# 1000.00 USD}", more=FEE),
        _bought("2026-01-12", "{USD}", more=FEE),
        _bought("2026-01-13", "{100.50 USD}"),
        _bought("2026-01-14", "{0 # 1005.00 USD}"),
        _bought("2026-01-15", "{# 1000.00 USD}", "1000.01", units="3"),
        # No purchase, another broker's, and another currency.
        '\n2026-01-16 * "Sell"\n  Assets:Broker:ACME  -1 ACME {USD, 2026-01-13}\n  Assets:Broker:Cash  100.50 USD\n',
        OTHER,
        _bought("2026-01-18", "{# 1000.00 EUR}").replace("05.00 USD", "05.00 EUR"),
    )
    ledger = _with(tmp_path, "".join(older))
    first = len(HEAD.splitlines()) + 2
    # 0.6.0 wrote `{USD}` for a cost per share, and not for a total.
    places = f"{ledger}:{first}" + (f" and {ledger}:{first + 5}" if "1300" not in cost else "")
    assert _refused(ledger, row) == (
        f"{given}, also in the earlier purchases whose lots took all that was paid: {places}. If it shows the second, "
        "give that as the cost and leave those entries as they are."
    )


def test_a_file_of_such_purchases_is_told_once_what_to_do(tmp_path: Path) -> None:
    older = "".join(_bought(f"2026-01-1{day}", "{# 1000.00 USD}") for day in range(5))
    ledger = _with(tmp_path, older)
    first, second, sale, part = _refused(
        ledger,
        _purchase("2026-04-09", _total("1300.00"), "1305.00"),
        _purchase("2026-04-10", _total("1200.00"), "1207.00"),
        _sale("10", _total("1000.00", date="datetime.date(2026, 1, 10)"), day="2026-05-09"),
        _sale("4", _total("400.00", date="datetime.date(2026, 1, 10)"), day="2026-05-09", name="A part"),
    ).split(" Row ")
    start = len(HEAD.splitlines()) + 2
    assert f"took all that was paid: {ledger}:{start}, {ledger}:{start + 5}, {ledger}:{start + 10} and 2 more." in first
    assert second.endswith("and the other postings pay 1207.00 USD: see row 1.")
    assert sale.endswith("give the other 5.00 USD, such as a fee, a posting of its own there.")
    assert part.endswith("The importer gives 400.00 USD as the cost of 4 ACME in Assets:Broker:ACME: see row 3.")


@pytest.mark.parametrize(
    ("row", "expected"),
    ids=["a rounded price", "a cent", "less paid", "two lots", "a tax beside a posted fee", "another currency"],
    argvalues=[
        (
            _buy("30", _each("33.33"), "1000.00"),
            "gives 999.90 USD as the cost of 30 ACME in Assets:Broker:ACME, and the other postings pay 1000.00 USD. "
            "If your broker shows that as the cost basis, give it as the total cost.",
        ),
        (
            _buy("10", _each("100"), "1000.01"),
            "gives 1000.00 USD as the cost of 10 ACME in Assets:Broker:ACME, and the other postings pay 1000.01 USD. "
            "If your broker shows that as the cost basis, give it as the total cost.",
        ),
        (
            _buy("10", _total("1005.00"), "1000.00"),
            "gives 1005.00 USD as the cost of 10 ACME in Assets:Broker:ACME, and the other postings pay 1000.00 USD. "
            "If your broker shows the first as the cost basis, give the difference a posting of its own. If it shows "
            "the second, give that as the cost.",
        ),
        (
            _buy("10", _total("1000.00"), "1605.00", more=f'("Assets:Broker:ACME", "5", "ACME", {_total("600.00")})'),
            "gives 1600.00 USD as the cost of 10 ACME in Assets:Broker:ACME and 5 ACME in Assets:Broker:ACME, and the "
            "other postings pay 1605.00 USD. If your broker shows the first as the cost basis, give the rest, such as "
            "a fee, a posting of its own. If it shows the second, give that as the cost.",
        ),
        (
            _buy("10", _total("1000.00"), "1010.00", more='("Expenses:Fees", "5.00", "USD")'),
            "gives 1000.00 USD as the cost of 10 ACME in Assets:Broker:ACME, and the other postings pay 1005.00 USD. "
            "If your broker shows the first as the cost basis, give the rest, such as a fee, a posting of its own. If "
            "it shows the second, give that as the cost.",
        ),
        (
            _buy(
                "10",
                _total("1000.00"),
                "1005.00",
                more=f'("Assets:Broker:ACME", "5", "ACME", {_total("600.00").replace("USD", "EUR")}), '
                '("Assets:Broker:Cash", "-600.00", "EUR")',
            ),
            "gives 1000.00 USD as the cost of 10 ACME in Assets:Broker:ACME, and the other postings pay 1005.00 USD. "
            "If your broker shows the first as the cost basis, give the rest, such as a fee, a posting of its own. If "
            "it shows the second, give that as the cost.",
        ),
    ],
)
def test_a_cost_is_told_by_what_it_misses(tmp_path: Path, row: str, expected: str) -> None:
    said = _refused(_with(tmp_path, ""), row)
    assert said.endswith(f". The importer {expected}")
    if "such as a fee" not in expected:  # Those have nothing to do with a fee that an older purchase took.
        older = tmp_path / "older"
        older.mkdir()
        assert _refused(_with(older, JANUARY), row) == said


def test_a_sale_with_a_stated_gain_is_told_of_the_fee_alone(tmp_path: Path) -> None:
    """Its basis is the lot's, so no fee belongs in there."""
    ledger = _with(tmp_path, _bought("2026-01-09", "{100.00 USD}", "1000.00"))
    sale = _sale("10", _total("1000.00")).replace('("Income:Gains",)', '("Income:Gains", "{gain}", "USD")')
    said = _refused(ledger, sale.replace("{gain}", "-255.00"))
    assert said.endswith("ACME in Assets:Broker:ACME. Give what else was paid, such as a fee, a posting of its own.")
    assert _refused(ledger, sale.replace("{gain}", "-245.00")) == "Row 1: Transaction does not balance: (5.00 USD)"


FEBRUARY = _bought("2026-02-09", "{# 1100.00 USD}", "1105.00")
WHOLE = _bought("2026-04-09", "{0 # 1300.00 USD}", "1305.00", more=FEE)
OPEN = _bought("2026-01-09", "{USD}")
BY_HAND = _bought("2026-01-09", "{100.50 USD}")
THREE = _bought("2026-01-10", "{# 1000.00 USD}", "1000.00", units="3")
SPLIT = """
2026-03-01 * "Split"
  Assets:Broker:ACME  -10 ACME {100.50 USD, 2026-01-09}
  Assets:Broker:ACME   20 ACME {50.25 USD, 2026-01-09}
"""
OF_JANUARY = (
    "The purchase at {0} states 1000.00 USD and pays 1005.00 USD, and its lot took all of that: give the other 5.00 "
    "USD, such as a fee, a posting of its own there."
)
OF_FEBRUARY = OF_JANUARY.replace("1000.00", "1100.00").replace("1005.00", "1105.00")


@pytest.mark.parametrize(
    ("books", "sale", "expected"),
    [
        pytest.param(JANUARY, ("10", _total("1000.00")), OF_JANUARY, id="the lot"),
        pytest.param(
            JANUARY, ("10", _total("1000.00", date="datetime.date(2026, 1, 9)")), OF_JANUARY, id="the lot with its day"
        ),
        pytest.param(JANUARY, ("4", _total("400.00")), OF_JANUARY, id="a part of it"),
        pytest.param(
            _bought("2026-01-09", "{# 1000.00 USD}", units="7"),
            ("3", _total("428.57")),
            OF_JANUARY,
            id="a rounded part of it",
        ),
        pytest.param(JANUARY, ("10", _each("100.0")), OF_JANUARY, id="the lot by its cost per share"),
        pytest.param(
            JANUARY + FEBRUARY + WHOLE,
            ("10", _total("1100.00")),
            OF_FEBRUARY.replace("{0}", "{1}"),
            id="the second of three lots",
        ),
        pytest.param(FEBRUARY + WHOLE, ("15", _total("1750.00")), OF_FEBRUARY, id="the one of two lots with a fee"),
        pytest.param(
            JANUARY + FEBRUARY,
            ("20", _total("2100.00")),
            "The purchases at {0} and {1} state less than was paid, and their lots took all of it: give the rest, such "
            "as a fee, a posting of its own in each.",
            id="two lots",
        ),
        pytest.param(
            OPEN + FEBRUARY,
            ("10", _each("100")),
            "No cost is stated at {0}, so what was bought there took all that was paid: if a fee is in that, give the "
            "fee a posting of its own there.",
            id="a purchase with no cost",
        ),
        pytest.param(
            OPEN,
            ("10", _total("1100.00")),
            "ACME, and 10 ACME of the lot of 2026-01-09 cost 1005.00 USD.",
            id="a dearer",
        ),
        pytest.param(
            JANUARY + FEBRUARY,
            ("10", _total("1000.00", date="datetime.date(2026, 2, 9)")),
            "ACME, and 10 ACME of the lot of 2026-02-09 cost 1105.00 USD.",
            id="the day of another lot",
        ),
        pytest.param(
            BY_HAND + OTHER,
            ("10", _total("1000.00")),
            "ACME, and 10 ACME of the lot of 2026-01-09 cost 1005.00 USD.",
            id="another broker's purchase",
        ),
        # Nothing in the ledger says what is in these costs, so no more is said than that they differ.
        pytest.param(
            BY_HAND,
            ("10", _total("1000.00")),
            "ACME, and 10 ACME of the lot of 2026-01-09 cost 1005.00 USD.",
            id="bought by hand",
        ),
        pytest.param(
            BY_HAND,
            ("4", _total("400.00")),
            "ACME, and 4 ACME of the lot of 2026-01-09 cost 402.00 USD.",
            id="a part, bought by hand",
        ),
        pytest.param(
            JANUARY + SPLIT,
            ("20", _total("1000.00")),
            "ACME, and 20 ACME of the lot of 2026-01-09 cost 1005.00 USD.",
            id="a split since",
        ),
        pytest.param(JANUARY + FEBRUARY, ("10", _total("990.00")), f"ACME, {NO_LOT}", id="another cost"),
        pytest.param(BY_HAND, ("10", _each('D("100.00")')), "}})", id="a cost per share, bought by hand"),
        pytest.param(THREE, ("1", _each('D("333.33")')), "}})", id="a rounded cost per share"),
        pytest.param(
            THREE,
            ("3", _total("1000.00").replace("None, None)", "'lot 7', None)")),
            "}})",
            id="a label that no lot has",
        ),
    ],
)
def test_a_sale_of_a_lot_that_took_the_fee_names_its_purchase(
    tmp_path: Path, books: str, sale: tuple[str, str], expected: str
) -> None:
    ledger = _with(tmp_path, books)
    starts = [n for n, line in enumerate(ledger.read_text().splitlines(), 1) if "Buy" in line]
    said = _refused(ledger, _sale(*sale, day="2026-05-09"))
    assert said.endswith(expected.format(*(f"{ledger}:{line}" for line in starts)))
    assert "CostSpec" not in said  # The day of the lot does not bring that cost.

    if "such as a fee" in expected:
        mended = tmp_path / "mended"
        mended.mkdir()
        fixed = books.replace("05.00 USD\n\n", f"05.00 USD\n{FEE}\n").rstrip("\n") + "\n"
        fixed += "" if fixed.endswith(FEE) else FEE
        _import(_with(mended, fixed), _sale(*sale, day="2026-05-09"))
        assert sum(float(basis) for _, basis, _ in _gains(mended / "main.bean")) == pytest.approx(
            float(sale[1].split('"')[1]) if "None, D" in sale[1] else 1000, abs=0.01
        )


def test_several_lots_are_taken_as_the_account_s_method_takes_them(tmp_path: Path) -> None:
    ledger = _with(tmp_path, FEBRUARY + WHOLE, "LIFO")
    said = _refused(ledger, _sale("15", _total("1850.00"), day="2026-05-09"))
    assert said.endswith(OF_FEBRUARY.format(f"{ledger}:{len(HEAD.splitlines()) + 2}"))


def test_of_two_lots_sold_in_one_row_the_one_that_is_missing_is_told(tmp_path: Path) -> None:
    ledger = _with(tmp_path, JANUARY + WHOLE)
    said = _refused(
        ledger,
        f'("2026-05-09", "Sell", ("Assets:Broker:ACME", "-10", "ACME", {_total("1300.00")}, "125.00"),'
        f' ("Assets:Broker:ACME", "-4", "ACME", {_total("400.00")}, "125.00"),'
        ' ("Assets:Broker:Cash", "1750.00", "USD"), ("Income:Gains",))',
    )
    assert "The importer gives 400.00 USD as the cost of 4 ACME" in said
    assert said.endswith(OF_JANUARY.format(f"{ledger}:{len(HEAD.splitlines()) + 2}"))


def test_a_lot_s_day_is_asked_for_only_where_it_brings_the_cost(tmp_path: Path) -> None:
    """One share of the three costs the 333.33 USD stated; the ten, whose purchase took a fee, do not."""
    ledger = _with(tmp_path, JANUARY + THREE)
    said = _refused(ledger, _sale("1", _total("333.33")))
    assert said.endswith(
        f"{NO_LOT} Where the file names the day on which the lot was bought, give that as the date of the CostSpec."
    )
    assert "posting of its own" not in said

    # With another lot of that day it depends on the booking method, and where it names the day that was no help.
    two = tmp_path / "two"
    two.mkdir()
    ledger = _with(two, JANUARY + THREE + THREE.replace("1000.00", "1100.00"))
    for cost, day in (("333.33", "None"), ("366.67", "None"), ("366.67", "datetime.date(2026, 1, 10)")):
        assert _refused(ledger, _sale("1", _total(cost, date=day))).endswith(f"ACME, {NO_LOT}")

    _import(tmp_path / "main.bean", _sale("1", _total("333.33", date="datetime.date(2026, 1, 10)")))

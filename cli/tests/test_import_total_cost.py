"""An importer that states what all units cost books the lot at that cost, as the preview shows it (w1/803).

`CostSpec(None, 2400.00, "USD", ...)` was written as `{# 2400.00 USD}`, which
leaves the lot to the account's method: 20 shares that cost 2400.00 USD were
sold from the lot at 110, for a gain of 300.00 USD instead of 100.00. Now it is
`{0 # 2400.00 USD}`, Beancount's own reading. The open form is written only for
lots that come to what the broker says.
"""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount.core.amount import Amount
from beancount.core.data import Posting, Transaction
from beancount.core.number import MISSING
from beancount.core.position import CostSpec
from beancount.parser import parser

from bea_engine import importing, protocol, report
from bea_engine.ledger.writer import format_entry
from tests.test_import_day_order import _held

IMPORTER = """import datetime
from pathlib import Path
from beancount.core.amount import Amount
from beancount.core.data import Posting, Transaction, new_metadata
from beancount.core.number import D, MISSING
from beancount.core.position import Cost, CostSpec


def leg(account, units=None, commodity=None, cost=None, price=None):
    units = None if units is None else Amount(D(units), commodity)
    return Posting(account, units, cost, price and Amount(D(price), getattr(cost, "currency", "USD")), None, None)


class Broker:
    name = "broker"

    def identify(self, file): return str(file).endswith(".statement")

    def account(self, file): return "Assets:Broker"

    def extract(self, file, existing_entries=None):
        return [
            Transaction(new_metadata(str(file), line), datetime.date.fromisoformat(day), "*", None, name,
                        frozenset(), frozenset(), [leg(*one) for one in legs])
            for line, (day, name, *legs) in enumerate(eval(Path(file).read_text()), 2)
        ]


CONFIG = [Broker()]
"""
#: Every method but STRICT takes another lot than the one at 120 where the cost is left open.
BOOK = """option "operating_currency" "USD"
option "booking_method" "{method}"
2024-01-01 open Assets:Broker:Cash
2024-01-01 open Assets:Broker:ACME
2024-01-01 open Income:Gains
2024-01-01 open Income:Vests
2024-01-01 open Expenses:Fees
2024-01-01 open Equity:Opening-Balances
2024-06-03 * "Buy"
  Assets:Broker:ACME  50 ACME {{110.00 USD}}
  Equity:Opening-Balances
2026-01-09 * "Buy"
  Assets:Broker:ACME  20 ACME {{120.00 USD}}
  Equity:Opening-Balances
2026-01-12 * "Buy"
  Assets:Broker:ACME  30 ACME {{130.00 USD}}
  Equity:Opening-Balances
"""
SMALL = BOOK.split("2024-06-03", 1)[0]
METHODS = ("STRICT", "FIFO", "LIFO", "HIFO", "NONE")
AT_2400 = 'CostSpec(None, D("2400.00"), "USD", None, None, None)'


def _total(total: str, *, per: str = "None", date: str = "None") -> str:
    return f'CostSpec({per}, D("{total}"), "USD", {date}, None, None)'


def _sale(units: str, cost: str, *, price: str = "125.00", day: str = "2026-01-20", name: str = "Sell") -> str:
    cash = Decimal(units) * Decimal(price)
    return (
        f'("{day}", "{name}", ("Assets:Broker:ACME", "-{units}", "ACME", {cost}, "{price}"),'
        f' ("Assets:Broker:Cash", "{cash}", "USD"), ("Income:Gains",))'
    )


def _buy(units: str, cost: str, cash: str, *, day: str = "2026-01-15", name: str = "Buy", more: str = "") -> str:
    return (
        f'("{day}", "{name}", ("Assets:Broker:ACME", "{units}", "ACME", {cost}),'
        f' ("Assets:Broker:Cash", "-{cash}", "USD"), {more})'
    )


def _ledger(folder: Path, method: str = "FIFO", book: str = BOOK) -> Path:
    (folder / "total_cost_importer.py").write_text(IMPORTER)
    ledger = folder / "main.bean"
    ledger.write_text(book.format(method=method))
    return ledger


def _import(ledger: Path, *rows: str, apply: bool = True, **options: Any) -> dict[str, Any]:
    source = ledger.with_name("a.statement")
    source.write_text(f"[{', '.join(rows)}]")
    return importing.answer(ledger, source, config=ledger.with_name("total_cost_importer.py"), apply=apply, **options)


def _refused(ledger: Path, *rows: str) -> str:
    before = ledger.read_bytes()
    with pytest.raises(protocol.LedgerError) as refused:
        _import(ledger, *rows)
    assert ledger.read_bytes() == before
    return " ".join(refused.value.details or [str(refused.value)])


def _lines(ledger: Path, book: str = BOOK) -> list[str]:
    """The postings of the shares that the import wrote, one space between their parts."""
    added = ledger.read_text().splitlines()[len(book.splitlines()) :]
    return [" ".join(line.split()[1:]) for line in added if " ACME " in line]


def _gains(ledger: Path) -> list[tuple[str, str, str]]:
    """The units, the basis and the gain of each lot sold."""
    sold = report.answer(ledger, "capital-gains")["rows"]
    return [
        (f"{row['quantity']['number']}", f"{row['basis']['number']:.2f}", f"{row['gain']['number']:.2f}")
        for row in sold
    ]


@pytest.mark.parametrize("per", ["None", 'D("0")'])
@pytest.mark.parametrize("method", METHODS)
def test_a_sale_at_the_total_of_a_lot_takes_that_lot(tmp_path: Path, method: str, per: str) -> None:
    ledger = _ledger(tmp_path, method)
    preview = _import(ledger, _sale("20", _total("2400.00", per=per)), apply=False)
    _import(ledger, _sale("20", _total("2400.00", per=per)))

    assert [row["amount"] for row in preview["rows"]] == ["-20 ACME {120 USD} @ 125 USD, 2500.00 USD"]
    assert preview["rows"][0]["entry"] in ledger.read_text()
    assert _lines(ledger) == ["-20 ACME {0 # 2400.00 USD} @ 125.00 USD"]
    assert _gains(ledger) == [("20", "2400.00", "100.00")]
    if method != "NONE":  # Which matches no lots, and holds the sale beside them.
        assert _held(ledger) == {"Assets:Broker:ACME": ["50 ACME 110.00 2024-06-03", "30 ACME 130.00 2026-01-12"]}


@pytest.mark.parametrize(
    ("cost", "written"),
    [
        ('CostSpec(None, 2400, "USD", None, None, None)', "{0 # 2400 USD}"),
        ('CostSpec(None, 2400.0, "USD", None, None, None)', "{0 # 2400.0 USD}"),
        ('CostSpec(None, "2,400.00", "USD", None, None, None)', "{0 # 2400.00 USD}"),
        ('CostSpec(None, D("2400.00"), "USD", None, MISSING, MISSING)', "{0 # 2400.00 USD}"),
        ('CostSpec(None, D("2400.00"), "USD", MISSING, None, None)', "{0 # 2400.00 USD}"),
        ('CostSpec(120, None, "USD", None, None, None)', "{120 USD}"),
        ('CostSpec(120.0, None, "USD", None, None, None)', "{120.0 USD}"),
        ('CostSpec("120.00", "", "USD", None, None, None)', "{120.00 USD}"),
        ('Cost(120, "USD", None, None)', "{120 USD}"),
        ('Cost(D("120.00"), "USD", None, None)', "{120.00 USD}"),
        ('Amount(D("120.00"), "USD")', "{120.00 USD}"),
    ],
)
def test_a_cost_is_read_however_its_number_is_given(tmp_path: Path, cost: str, written: str) -> None:
    """`CostSpec(120, ...)` was written as `{USD}` and an Amount as `{}`, which any lot matches."""
    ledger = _ledger(tmp_path)
    done = _import(ledger, _sale("20", cost))

    assert [row["amount"] for row in done["rows"]] == ["-20 ACME {120 USD} @ 125 USD, 2500.00 USD"]
    assert _lines(ledger) == [f"-20 ACME {written} @ 125.00 USD"]
    assert _gains(ledger) == [("20", "2400.00", "100.00")]


@pytest.mark.parametrize("number", ['"n/a"', '"120,00"', 'float("nan")', "True"])
def test_a_cost_that_is_no_number_is_refused(tmp_path: Path, number: str) -> None:
    said = _refused(_ledger(tmp_path), _sale("20", f'CostSpec({number}, None, "USD", None, None, None)'))
    assert "the cost of its Assets:Broker:ACME posting has" in said
    assert said.endswith("as its number_per, not a number.")


def test_a_cost_that_is_no_cost_is_refused(tmp_path: Path) -> None:
    said = _refused(_ledger(tmp_path), _sale("20", '(D("120.00"), "USD")'))
    assert "the cost of its Assets:Broker:ACME posting is a tuple, not a CostSpec" in said


def test_a_vest_at_its_total_value_is_booked_with_an_open_income_leg(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    _import(
        ledger,
        f'("2026-02-16", "Vest", ("Assets:Broker:ACME", "30", "ACME", {_total("3750.00")}), ("Income:Vests",))',
    )
    assert _lines(ledger) == ["30 ACME {0 # 3750.00 USD}"]
    assert "30 ACME 125.00 2026-02-16" in _held(ledger)["Assets:Broker:ACME"]


@pytest.mark.parametrize("per", ["None", 'D("0")'])
def test_a_total_of_the_lots_that_the_method_takes_is_left_to_it(tmp_path: Path, per: str) -> None:
    """60 shares for 6700.00 USD are the 50 at 110 and 10 of those at 120: no lot costs that for each share."""
    ledger = _ledger(tmp_path)
    preview = _import(ledger, _sale("60", _total("6700.00", per=per)), apply=False)
    done = _import(ledger, _sale("60", _total("6700.00", per=per)))

    assert "+  Assets:Broker:ACME      -60 ACME {# 6700.00 USD} @ 125.00 USD" in preview["diff"]
    assert preview["rows"] == done["rows"]
    assert [row["amount"] for row in done["rows"]] == ["-60 ACME {# 6700 USD} @ 125 USD, 7500.00 USD"]
    assert done["rows"][0]["entry"] in ledger.read_text()
    assert _lines(ledger) == ["-60 ACME {# 6700.00 USD} @ 125.00 USD"]
    assert _gains(ledger) == [("50", "5500.00", "750.00"), ("10", "1200.00", "50.00")]


@pytest.mark.parametrize("method", ["STRICT", "FIFO", "LIFO", "HIFO"])
@pytest.mark.parametrize(
    ("bought", "sold"),
    ids=["one of three", "two of three", "three at a rounded price", "a part of a fraction"],
    argvalues=[
        (_buy("3", _total("1000.00"), "1000.00"), _sale("1", _total("333.33"))),
        (_buy("3", _total("1000.00"), "1000.00"), _sale("2", _total("666.67"))),
        (_buy("3", 'CostSpec(D("333.3333"), None, "USD", None, None, None)', "1000.00"), _sale("3", _total("1000.00"))),
        (_buy("1.2345678", _total("250.00"), "250.00"), _sale("0.5", _total("101.25"))),
    ],
)
def test_a_total_rounded_to_the_cent_finds_its_lot(tmp_path: Path, method: str, bought: str, sold: str) -> None:
    ledger = _ledger(tmp_path, method, SMALL)
    _import(ledger, bought)
    done = _import(ledger, sold)
    assert " {# " in done["rows"][0]["amount"]
    assert " {# " in _lines(ledger, SMALL)[-1]
    assert len(_gains(ledger)) == 1


def test_a_total_that_the_method_s_lots_do_not_cost_is_refused_and_the_date_names_the_lot(tmp_path: Path) -> None:
    """One of three shares bought for 1000.00 USD, in a book whose method takes an older lot first."""
    ledger = _ledger(tmp_path)
    _import(ledger, _buy("3", _total("1000.00"), "1000.00"))
    said = _refused(ledger, _sale("1", _total("333.33")))
    assert "Row 1: No position matches -1 ACME {0 # 333.33 USD} in Assets:Broker:ACME" in said
    assert said.endswith(
        "}). The importer gives 333.33 USD as the cost of 1 ACME in Assets:Broker:ACME, which is the cost of no "
        "lot and not of the lots that the account's booking method takes. Where the file names the day on which the "
        "lot was bought, give that as the date of the CostSpec."
    )

    _import(ledger, _sale("1", _total("333.33", date="datetime.date(2026, 1, 15)")))
    assert _lines(ledger)[-1] == "-1 ACME {# 333.33 USD, 2026-01-15} @ 125.00 USD"
    assert _gains(ledger) == [("1", "333.33", "-208.33")]


@pytest.mark.parametrize("off", ["300.00", "333.31", "333.35"])
def test_a_total_is_not_taken_for_a_lot_that_costs_something_else(tmp_path: Path, off: str) -> None:
    ledger = _ledger(tmp_path)
    _import(ledger, _buy("3", _total("1000.00"), "1000.00"))
    said = _refused(ledger, _sale("1", _total(off, date="datetime.date(2026, 1, 15)")))
    assert said.startswith(f"Row 1: No position matches -1 ACME {{0 # {off} USD, 2026-01-15}} in Assets:Broker:ACME")
    assert "CostSpec" not in said


def test_a_cost_of_zero_is_refused_with_the_advice_to_leave_it_out(tmp_path: Path) -> None:
    """An empty cell read as 0 said that the shares were free, and was written as no cost at all."""
    ledger = _ledger(tmp_path)
    said = _refused(ledger, _sale("20", _total("0")))
    assert said.endswith("Where the file states no cost, leave the number out of the CostSpec.")

    _import(ledger, _sale("20", 'CostSpec(None, None, "USD", None, None, None)'))
    assert _lines(ledger) == ["-20 ACME {USD} @ 125.00 USD"]
    assert _gains(ledger) == [("20", "2200.00", "300.00")]


def test_a_row_refused_for_its_place_in_the_file_is_told_only_that(tmp_path: Path) -> None:
    """The day of rows 3 and 4 books either way, so no row is moved, and a date would not help row 1."""
    said = _refused(
        _ledger(tmp_path, "LIFO"),
        _sale("4", _total("568.04"), day="2026-01-28"),
        _buy("30", _total("4260.30"), "4260.30", day="2026-01-28"),
        _buy("20", _total("2755.40"), "2755.40", day="2026-01-25"),
        _sale("100", 'CostSpec(None, None, "USD", None, None, None)', day="2026-01-25"),
    )
    assert "No position matches -4 ACME {0 # 568.04 USD}" in said
    assert "it has to stand above the sale." in said
    assert "CostSpec" not in said


def test_a_short_opened_and_covered_at_totals_is_booked(tmp_path: Path) -> None:
    """`{# 1000.00 USD}` on the opening came out at twice the cash: booking took the total off once more."""
    ledger = _ledger(tmp_path, book=SMALL)
    at_1000, a_seventh = _total("1000.00"), _total("142.86")
    _import(
        ledger,
        f'("2026-01-20", "Short", ("Assets:Broker:ACME", "-7", "ACME", {at_1000}),'
        ' ("Assets:Broker:Cash", "1000.00", "USD"))',
        f'("2026-01-21", "Cover", ("Assets:Broker:ACME", "1", "ACME", {a_seventh}, "110.00"),'
        ' ("Assets:Broker:Cash", "-110.00", "USD"), ("Income:Gains",))',
    )
    assert _lines(ledger, SMALL) == ["-7 ACME {0 # 1000.00 USD}", "1 ACME {# 142.86 USD} @ 110.00 USD"]
    assert _held(ledger) == {"Assets:Broker:ACME": ["-6 ACME 142.86 2026-01-20"]}


def test_a_total_is_as_exact_as_its_currency(tmp_path: Path) -> None:
    """A cent is no rounding in BTC."""
    ledger = _ledger(tmp_path, book=SMALL)
    _import(ledger, _buy("3", _total("0.10000000"), "0.10000000").replace('"USD"', '"BTC"'))
    sale = _sale("1", _total("0.0334"), price="0.05").replace('"USD"', '"BTC"')
    assert "No position matches -1 ACME {0 # 0.0334 BTC}" in _refused(ledger, sale)
    _import(ledger, sale.replace("0.0334", "0.03333333"))
    assert _lines(ledger, SMALL)[-1].startswith("-1 ACME {# 0.03333333 BTC}")


def test_a_purchase_takes_up_a_cent_and_not_a_fee(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, book=SMALL)
    _import(ledger, _buy("3", _total("1000.00"), "1000.01"))
    assert _lines(ledger, SMALL) == ["3 ACME {# 1000.00 USD}"]

    said = _refused(ledger, _buy("10", _total("1000.00"), "1005.00", name="Fee"))
    assert said == (
        "Row 1: Transaction does not balance: (-5.00 USD). The importer gives 1000.00 USD as the cost of 10 ACME in "
        "Assets:Broker:ACME, and the other postings pay 1005.00 USD. If your broker shows the first as the cost basis, "
        "give the rest, such as a fee, a posting of its own. If it shows the second, give that as the cost."
    )
    apart = _buy("10", _total("1000.00"), "1005.00", name="Apart", more='("Expenses:Fees", "5.00", "USD")')
    _import(ledger, apart, _buy("10", _total("1005.00"), "1005.00", name="Counted in"))
    assert _lines(ledger, SMALL)[1:] == ["10 ACME {0 # 1000.00 USD}", "10 ACME {0 # 1005.00 USD}"]


def test_each_row_of_a_file_is_written_for_its_own_lots(tmp_path: Path) -> None:
    """One at its lot, one over two lots, and the last from a lot that is there once the purchase takes up its cent."""
    ledger = _ledger(tmp_path)
    done = _import(
        ledger,
        _sale("20", _total("2400.00"), name="One lot"),
        _sale("60", _total("6800.00"), name="Two lots", day="2026-01-21"),
        _sale("20", _total("2600.00"), name="The rest", day="2026-01-22"),
        _buy("3", _total("1000.00"), "1000.01", name="Buy", day="2026-01-23"),
        _sale("3", _total("1000.00"), name="Sell those", day="2026-01-24"),
    )
    assert _lines(ledger) == [
        "-20 ACME {0 # 2400.00 USD} @ 125.00 USD",
        "-60 ACME {# 6800.00 USD} @ 125.00 USD",
        "-20 ACME {0 # 2600.00 USD} @ 125.00 USD",
        "3 ACME {# 1000.00 USD}",
        "-3 ACME {# 1000.00 USD} @ 125.00 USD",
    ]
    written = " ".join(ledger.read_text().split())
    assert [" ".join(row["entry"].split()) in written for row in done["rows"]] == [True] * 5
    assert _held(ledger) == {}


def test_a_bad_row_does_not_change_what_the_others_are_told(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    said = _refused(
        ledger,
        _sale("60", _total("6700.00"), name="Two lots"),
        _sale("5", _total("999.99"), name="No lot", day="2026-01-21"),
    )
    assert "Row 2: No position matches -5 ACME {0 # 999.99 USD}" in said
    assert "Row 1" not in said


def test_two_sales_in_one_row_take_a_lot_each(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    switch = (
        f'("2026-01-20", "Sell", ("Assets:Broker:ACME", "-20", "ACME", {_total("2400.00")}, "125.00"),'
        f' ("Assets:Broker:ACME", "-10", "ACME", {_total("1300.00")}, "125.00"),'
        ' ("Assets:Broker:Cash", "3750.00", "USD"), ("Income:Gains",))'
    )
    _import(ledger, switch)
    assert _lines(ledger) == ["-20 ACME {0 # 2400.00 USD} @ 125.00 USD", "-10 ACME {0 # 1300.00 USD} @ 125.00 USD"]
    assert _held(ledger)["Assets:Broker:ACME"] == ["50 ACME 110.00 2024-06-03", "20 ACME 130.00 2026-01-12"]


def test_a_cost_left_to_booking_stays_so_and_the_preview_says_it(tmp_path: Path) -> None:
    """MISSING is what Beancount reads for `{# 2400.00 USD}`: the preview named the lot at 120, and 110 was booked."""
    ledger = _ledger(tmp_path)
    done = _import(ledger, _sale("20", _total("2400.00", per="MISSING")))
    assert [row["amount"] for row in done["rows"]] == ["-20 ACME {# 2400 USD} @ 125 USD, 2500.00 USD"]
    assert _lines(ledger) == ["-20 ACME {# 2400.00 USD} @ 125.00 USD"]
    assert _gains(ledger) == [("20", "2200.00", "300.00")]


@pytest.mark.parametrize(
    ("cost", "identity", "written"),
    [
        (_total("2400.00"), "ed9337b93e06b5c0", "{# 2400.00 USD}"),
        ('CostSpec(120, None, "USD", None, None, None)', "f1118e5b312972a6", "{USD}"),
        ('CostSpec(120.0, None, "USD", None, None, None)', "f1118e5b312972a6", "{USD}"),
    ],
)
def test_a_sale_that_0_6_0_wrote_is_not_imported_again(tmp_path: Path, cost: str, identity: str, written: str) -> None:
    """It stands at another lot than the one the same row takes now, and is still the same row."""
    ledger = _ledger(tmp_path)
    with ledger.open("a") as file:
        file.write(f"""
2026-01-20 * "Sell"
  import-id: "csv:sha256:{identity}"
  Assets:Broker:ACME      -20 ACME {written} @ 125.00 USD
  Assets:Broker:Cash  2500.00 USD
  Income:Gains
""")
    before = ledger.read_bytes()
    done = _import(ledger, _sale("20", cost))
    assert [row["status"] for row in done["rows"]] == ["duplicate"]
    assert ledger.read_bytes() == before


@pytest.mark.parametrize("cost", ["{# 2400.00 USD}", "{0 # 2400.00 USD}", "{{2400.00 USD}}", "{100.00 # 400.00 USD}"])
def test_a_typed_cost_is_printed_as_it_books(cost: str) -> None:
    text = f'2026-01-20 * "Buy"\n  Assets:Broker  20 ACME {cost}\n  Assets:Cash  -2400.00 USD\n'
    entries, errors, _ = parser.parse_string(text)
    assert not errors
    assert f"20 ACME {cost.replace('{{', '{0 # ').replace('}}', '}')}\n" in format_entry(entries[0])


def test_a_total_cost_is_printed_beside_units_that_name_no_commodity() -> None:
    entries, _, _ = parser.parse_string('2026-01-20 * "Sell"\n  Assets:Broker  -20 ACME\n  Assets:Cash\n')
    sale = entries[0]
    assert isinstance(sale, Transaction)
    cost: Any = CostSpec(None, Decimal("2400.00"), "USD", None, None, None)
    legs = [Posting("Assets:Broker", Amount(Decimal(-20), MISSING), cost, None, None, None), *sale.postings[1:]]
    assert "-20 {0 # 2400.00 USD}" in format_entry(sale._replace(postings=legs))

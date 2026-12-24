"""Units held at cost that an expense takes are told the lot at its cost, then the priced form (w1/732).

A shop that sold 20 mugs typed `-20 MUG` beside `Expenses:COGS`, without the
`{}`, and was told the form for selling shares: a price, the proceeds in
`Expenses:COGS` and a gains leg. Following it made the cost of goods 200.00
GBP where the mugs cost 70.00, and booked a 130.00 capital gain. `bea check`
passed and the net was right, so nothing looked wrong.
"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

import pytest
from beancount import loader
from beancount.core.convert import get_weight
from beancount.core.data import Transaction
from beancount.core.inventory import Inventory
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import appending
from cli.main import app
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "GBP"
option "name_expenses" "{root}"
2026-01-01 open Assets:Bank
2026-01-01 open Assets:Inventory{booking}
2026-01-01 open Assets:Shed
2026-01-01 open Income:Sales GBP
2026-01-01 open Income:Gains
2026-01-01 open {root}:COGS GBP
2026-01-01 open {root}:Any
2026-01-01 open {root}:Fees GBP
"""
ONE = '\n2026-01-05 * "Pottery"\n  Assets:Inventory  100 MUG {3.50 GBP}\n  Assets:Bank  -350.00 GBP\n'
TWO = ONE + '\n2026-01-08 * "Pottery"\n  Assets:Inventory  50 MUG {4.00 GBP}\n  Assets:Bank  -200.00 GBP\n'
THIRDS = '\n2026-01-05 * "Pottery"\n  Assets:Inventory  30 MUG {{100.00 GBP}}\n  Assets:Bank  -100.00 GBP\n'
IN_USD = '\n2026-01-05 * "Pottery"\n  Assets:Inventory  100 MUG {3.50 USD}\n  Assets:Bank  -350.00 USD\n'
TINS = '\n2026-01-06 * "Tins"\n  Assets:Inventory  50 TIN {1.00 GBP}\n  Assets:Bank  -50.00 GBP\n'
LOOSE = '\n2026-01-07 * "Found"\n  Assets:Shed  50 MUG\n  Income:Gains  -50 MUG\n'

MUGS = "Assets:Inventory -20 MUG"
SALE = ["Assets:Bank 200.00 GBP", "Income:Sales -200.00 GBP"]
FILLED = "Expenses:COGS was given no amount, so Beancount filled in MUG from the other legs."
GOODS = "For goods sold, written off or given away, the expense is what they cost"
VALUE = "For a fee or a purchase paid in MUG, at its value, reduce the lot and price it, with a gains leg to balance:"
SHARES = "For a sale of shares held at cost, reduce the lot and price it, with a gains leg to balance:"
GAINS = "an income account such as 'Income:Gains' with no amount."
KEEP = "70.00 GBP is what 20 MUG cost, so name the lot and leave the rest as it is:"
AT_COST = f"{GOODS}: 'Assets:Inventory -20 MUG {{}}' and 'Expenses:COGS' with no amount."
AT_VALUE = f"{VALUE} 'Assets:Inventory -20 MUG {{}} @ PRICE GBP', 'Expenses:COGS PROCEEDS GBP' and {GAINS}"

IMPORTER = """\
import datetime
from decimal import Decimal
from beancount.core import amount, data


def leg(account, number=None, currency=None):
    units = amount.Amount(Decimal(number), currency) if number else None
    return data.Posting(account, units, None, None, None, None)


class Till:
    name = "till"

    def identify(self, filepath):
        return filepath.endswith("till.txt")

    def account(self, filepath):
        return "Assets:Inventory"

    def extract(self, filepath, existing):
        legs = [leg("Assets:Inventory", "-20", "MUG"), leg("Expenses:Any")]
        return [
            data.Transaction(data.new_metadata(filepath, 1), datetime.date(2026, 2, 10), "*", None, "Mugs",
                             data.EMPTY_SET, data.EMPTY_SET, legs)
        ]


CONFIG = [Till()]
"""


def _books(lots: str = ONE, *, booking: str = "", root: str = "Expenses") -> str:
    return OPENS.format(booking=f' "{booking}"' if booking else "", root=root) + lots


def _ledger(tmp_path: Path, content: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(content)
    return ledger


def _answer(ledger: Path, *postings: str) -> str:
    """What an append of `postings` is refused with; empty when it was written."""
    before = ledger.read_text()
    entry = '2026-02-10 * "Cafe" "20 mugs"\n' + "".join(f"  {posting}\n" for posting in postings)
    try:
        appending.answer(ledger, entry)
    except (protocol.LedgerError, protocol.UsageError) as refused:
        assert ledger.read_text() == before
        return " ".join([str(refused), *(getattr(refused, "details", None) or [])])
    return ""


def _booked(ledger: Path) -> dict[str, Decimal]:
    """What the last transaction posts to each account at its weight, in a ledger stock Beancount accepts."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert errors == []
    held = Inventory()
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.account == "Assets:Inventory":
                held.add_position(leg)
    assert all(position.cost is not None and position.units.number > 0 for position in held), held
    last = [entry for entry in entries if isinstance(entry, Transaction)][-1]
    posted: dict[str, Decimal] = {}
    for leg in last.postings:
        posted[leg.account] = posted.get(leg.account, Decimal(0)) + get_weight(leg).number
    return posted


def _add(ledger: Path, *postings: str) -> tuple[int, str]:
    args = ["--file", str(ledger), "add", "transaction", "20 mugs", "--payee", "Cafe", "--date", "2026-02-10"]
    for posting in postings:
        args += ["--posting", posting]
    result = _bea(ledger.parent, *args)
    return result.returncode, " ".join((result.stdout + result.stderr).split())


@pytest.mark.parametrize(
    ("typed", "said"),
    [
        ([*SALE, MUGS, "Expenses:COGS"], f"{FILLED} {AT_COST} {AT_VALUE}"),
        ([MUGS, "Expenses:COGS"], f"{FILLED} {AT_COST} {AT_VALUE}"),
        (
            [MUGS, "Expenses:COGS 70.00 GBP"],
            f"{KEEP} 'Assets:Inventory -20 MUG {{}}'.",
        ),
        (
            [*SALE, MUGS, "Expenses:COGS 90.00 GBP"],
            f"{GOODS}, 70.00 GBP: 'Assets:Inventory -20 MUG {{}}' and 'Expenses:COGS' with no amount. "
            f"{VALUE} 'Assets:Inventory -20 MUG {{}} @ 4.50 GBP' and {GAINS}",
        ),
    ],
    ids=["beside-a-sale", "blank", "at-its-cost", "at-another-amount"],
)
def test_an_expense_is_told_the_lot_at_its_cost_before_the_priced_form(
    tmp_path: Path, typed: list[str], said: str
) -> None:
    ledger = _ledger(tmp_path, _books())

    code, text = _add(ledger, *typed)

    assert code == 1, text
    assert text.endswith(said), text
    assert "shares" not in text
    assert ledger.read_text() == _books()


def test_following_the_form_at_cost_books_the_cost_of_goods_and_no_gain(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books())
    code, text = _add(ledger, *SALE, MUGS, "Expenses:COGS")
    assert code == 1 and AT_COST in text, text

    code, text = _add(ledger, *SALE, "Assets:Inventory -20 MUG {}", "Expenses:COGS")

    assert code == 0, text
    assert _booked(ledger)["Expenses:COGS"] == Decimal("70.00")
    assert _bea(tmp_path, "--file", str(ledger), "check").returncode == 0
    gains = _bea(tmp_path, "--file", str(ledger), "--json", "report", "capital-gains")
    assert json.loads(gains.stdout)["data"]["rows"] == []


def test_following_the_priced_form_books_a_fee_at_its_value_and_the_gain(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books())
    assert AT_VALUE in _answer(ledger, MUGS, "Expenses:COGS")

    paid = _answer(ledger, "Assets:Inventory -20 MUG {} @ 4.50 GBP", "Expenses:COGS 90.00 GBP", "Income:Gains")

    assert paid == ""
    assert _booked(ledger) == {
        "Assets:Inventory": Decimal("-70.00"),
        "Expenses:COGS": Decimal("90.00"),
        "Income:Gains": Decimal("-20.00"),
    }


SMALL, LARGE = "{3.50 GBP, 2026-01-05}", "{4.00 GBP, 2026-01-08}"
FROM_SMALL = f"Assets:Inventory -20 MUG {SMALL}"
BOTH = [f"Assets:Inventory -100 MUG {SMALL}", f"Assets:Inventory -20 MUG {LARGE}"]


@pytest.mark.parametrize(
    ("booking", "typed", "lots", "cost"),
    [
        ("STRICT", [MUGS, "Expenses:COGS"], [FROM_SMALL], "70.00"),
        ("STRICT_WITH_SIZE", [MUGS, "Expenses:COGS"], [FROM_SMALL], "70.00"),
        ("NONE", [MUGS, "Expenses:COGS 95.00 GBP"], [FROM_SMALL], "70.00"),
        ("FIFO", [MUGS, "Expenses:COGS"], ["Assets:Inventory -20 MUG {}"], "70.00"),
        ("LIFO", [MUGS, "Expenses:COGS"], ["Assets:Inventory -20 MUG {}"], "80.00"),
        ("HIFO", [MUGS, "Expenses:COGS"], ["Assets:Inventory -20 MUG {}"], "80.00"),
        # Units no one lot holds take a posting for each, unless the booking picks them.
        ("STRICT", ["Assets:Inventory -120 MUG", "Expenses:COGS"], BOTH, "430.00"),
        ("FIFO", ["Assets:Inventory -120 MUG", "Expenses:COGS"], ["Assets:Inventory -120 MUG {}"], "430.00"),
        # `{}` typed, which STRICT finds ambiguous, was told a transfer's postings, or beside a sale the sale form.
        ("STRICT", ["Assets:Inventory -20 MUG {}", "Expenses:COGS"], [FROM_SMALL], "70.00"),
        ("STRICT", [*SALE, "Assets:Inventory -20 MUG {}", "Expenses:COGS"], [FROM_SMALL], "70.00"),
        ("NONE", ["Assets:Inventory -20 MUG {}", "Expenses:COGS"], [FROM_SMALL], "70.00"),
    ],
)
def test_the_form_at_cost_names_the_lots_the_booking_takes(
    tmp_path: Path, booking: str, typed: list[str], lots: list[str], cost: str
) -> None:
    ledger = _ledger(tmp_path, _books(TWO, booking=booking))

    said = _answer(ledger, *typed)

    order = ", one posting for each lot, oldest first" if len(lots) > 1 else ""
    stated = f", {cost} GBP" if typed[-1] != "Expenses:COGS" else ""
    forms = ", ".join(f"'{lot}'" for lot in lots)
    assert f"{GOODS}{stated}{order}: {forms} and 'Expenses:COGS' with no amount." in said
    assert "with a gains leg to balance:" in said.split(GOODS)[1]

    assert (
        _answer(ledger, *[leg for leg in typed if "MUG" not in leg and "COGS" not in leg], *lots, "Expenses:COGS") == ""
    )
    booked = _booked(ledger)
    assert booked["Expenses:COGS"] == Decimal(cost) == -booked["Assets:Inventory"]


@pytest.mark.parametrize(
    ("lots", "booking", "typed", "form"),
    [
        (ONE, "", "70 GBP", "Assets:Inventory -20 MUG {}"),
        (TWO, "", "70.00 GBP", FROM_SMALL),
        # The amount is the cost of the lot that STRICT and FIFO would not take first.
        (TWO, "", "80.00 GBP", f"Assets:Inventory -20 MUG {LARGE}"),
        (TWO, "FIFO", "80.00 GBP", f"Assets:Inventory -20 MUG {LARGE}"),
        (TWO, "LIFO", "80.00 GBP", "Assets:Inventory -20 MUG {}"),
        # 20 at 3.333...: the cents Beancount's tolerance covers.
        (THIRDS, "", "66.67 GBP", "Assets:Inventory -20 MUG {}"),
    ],
    ids=["whole-pounds", "oldest-lot", "later-lot", "later-lot-fifo", "later-lot-lifo", "thirds"],
)
def test_an_amount_that_is_the_units_cost_keeps_the_entry_and_names_the_lot(
    tmp_path: Path, lots: str, booking: str, typed: str, form: str
) -> None:
    ledger = _ledger(tmp_path, _books(lots, booking=booking))
    expense = f"Expenses:COGS {typed}"

    said = _answer(ledger, *SALE, MUGS, expense)

    assert said.endswith(f"{typed} is what 20 MUG cost, so name the lot and leave the rest as it is: '{form}'."), said
    assert _answer(ledger, *SALE, form, expense) == ""
    assert _booked(ledger)["Expenses:COGS"] == Decimal(typed.split()[0])


@pytest.mark.parametrize(("booking", "cost"), [("FIFO", "80.00"), ("LIFO", "80.00"), ("HIFO", "80.00")])
def test_lots_bought_on_one_day_are_costed_as_beancount_takes_them(tmp_path: Path, booking: str, cost: str) -> None:
    """Beancount takes lots of one day in the order they were bought, whatever they cost."""
    same_day = (
        '\n2026-01-05 * "Pottery"\n  Assets:Inventory  50 MUG {4.00 GBP}\n  Assets:Inventory  50 MUG {3.50 GBP}\n'
        "  Assets:Bank  -375.00 GBP\n"
    )
    ledger = _ledger(tmp_path, _books(same_day, booking=booking))

    said = _answer(ledger, MUGS, "Expenses:COGS 95.00 GBP")

    assert f"{GOODS}, {cost} GBP: 'Assets:Inventory -20 MUG {{}}' and 'Expenses:COGS' with no amount." in said
    assert _answer(ledger, "Assets:Inventory -20 MUG {}", "Expenses:COGS") == ""
    assert _booked(ledger)["Expenses:COGS"] == Decimal(cost)


@pytest.mark.parametrize("booking", ["STRICT", "FIFO"])
def test_a_labeled_lot_is_named_before_the_one_of_its_cost_and_day_with_no_label(tmp_path: Path, booking: str) -> None:
    """Beside a commodity costed in dollars each lot is named in full, and the spec with no label matches both."""
    lots = (
        '\n2026-01-05 * "Pottery"\n  Assets:Inventory  15 MUG {3.50 GBP}\n  Assets:Inventory  15 MUG {3.50 GBP, "a"}\n'
        '  Assets:Bank  -105.00 GBP\n\n2026-01-06 * "Tins"\n  Assets:Inventory  50 TIN {1.00 USD}\n'
        "  Assets:Bank  -50.00 USD\n"
    )
    ledger = _ledger(tmp_path, _books(lots, booking=booking))
    forms = [
        'Assets:Inventory -15 MUG {3.50 GBP, 2026-01-05, "a"}',
        "Assets:Inventory -5 MUG {3.50 GBP, 2026-01-05}",
    ]

    said = _answer(ledger, MUGS, "Expenses:COGS")

    assert f"oldest first: '{forms[0]}', '{forms[1]}' and 'Expenses:COGS' with no amount." in said
    assert _answer(ledger, *forms, "Expenses:COGS") == ""
    assert _booked(ledger)["Expenses:COGS"] == Decimal("70.00")


def test_expenses_that_only_add_up_to_the_cost_are_not_read_as_it(tmp_path: Path) -> None:
    """65.00 beside a 5.00 card fee is not the 70.00 the mugs cost: the sale and its fee are settled already."""
    ledger = _ledger(tmp_path, _books())
    card = ["Assets:Bank 195.00 GBP", "Expenses:Fees 5.00 GBP", "Income:Sales -200.00 GBP"]

    said = _answer(ledger, *card, MUGS, "Expenses:COGS 65.00 GBP")

    assert f"{GOODS}, 70.00 GBP: 'Assets:Inventory -20 MUG {{}}' and 'Expenses:COGS' with no amount." in said
    assert "is what 20 MUG cost" not in said

    # Two expenses that share the cost are.
    said = _answer(ledger, *SALE, MUGS, "Expenses:COGS 50.00 GBP", "Expenses:Any 20.00 GBP")
    assert said.endswith(f"{KEEP} 'Assets:Inventory -20 MUG {{}}'.")


@pytest.mark.parametrize(
    ("typed", "said", "missing"),
    [
        # The sale's own posting is left out, so the blank expense would take the money too.
        (
            ["Assets:Bank 200.00 GBP", MUGS, "Expenses:COGS"],
            f"{GOODS}: 'Assets:Inventory -20 MUG {{}}', an income account such as 'Income:Sales -200.00 GBP' and "
            f"'Expenses:COGS' with no amount. {SHARES} 'Assets:Inventory -20 MUG {{}} @ PRICE GBP', "
            f"'Expenses:COGS FEE GBP' and {GAINS}",
            "Income:Sales -200.00 GBP",
        ),
        (
            ["Assets:Bank 200.00 GBP", MUGS, "Expenses:COGS 70.00 GBP"],
            "'Assets:Inventory -20 MUG {}' and an income account such as 'Income:Sales -200.00 GBP'.",
            "Income:Sales -200.00 GBP",
        ),
        (
            ["Income:Sales -200.00 GBP", MUGS, "Expenses:COGS 70.00 GBP"],
            "'Assets:Inventory -20 MUG {}' and an asset account such as 'Assets:Bank 200.00 GBP'.",
            "Assets:Bank 200.00 GBP",
        ),
    ],
    ids=["no-income", "no-income-at-cost", "no-money"],
)
def test_a_posting_the_entry_leaves_out_is_named_too(tmp_path: Path, typed: list[str], said: str, missing: str) -> None:
    ledger = _ledger(tmp_path, _books())

    assert said in _answer(ledger, *typed)

    assert _answer(ledger, *(leg for leg in typed if leg != MUGS), "Assets:Inventory -20 MUG {}", missing) == ""
    assert _booked(ledger) == {
        "Assets:Bank": Decimal("200.00"),
        "Income:Sales": Decimal("-200.00"),
        "Assets:Inventory": Decimal("-70.00"),
        "Expenses:COGS": Decimal("70.00"),
    }


def test_several_goods_sold_at_once_get_one_form(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(ONE + TINS))

    said = _answer(ledger, *SALE, MUGS, "Assets:Inventory -5 TIN", "Expenses:COGS")

    form = (
        f"{GOODS}: 'Assets:Inventory -20 MUG {{}}', 'Assets:Inventory -5 TIN {{}}' and 'Expenses:COGS' with no amount."
    )
    assert said.count(form) == 1, said
    assert said.endswith("Beancount filled in TIN from the other legs. The advice above covers them too.")
    stated = _answer(ledger, *SALE, MUGS, "Assets:Inventory -5 TIN", "Expenses:COGS 75.00 GBP")
    assert "75.00 GBP is what those units cost, so name the lot and leave the rest as it is:" in stated
    assert _answer(ledger, *SALE, "Assets:Inventory -20 MUG {}", "Assets:Inventory -5 TIN {}", "Expenses:COGS") == ""
    assert _booked(ledger)["Expenses:COGS"] == Decimal("75.00")


def test_lots_the_expense_account_cannot_take_go_to_one_that_can(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(IN_USD))
    lot = "Assets:Inventory -20 MUG {3.50 USD, 2026-01-05}"

    said = _answer(ledger, *SALE, MUGS, "Expenses:COGS")

    assert (
        f"{GOODS}: '{lot}' and an expense account that takes USD in place of 'Expenses:COGS', with no amount." in said
    )
    assert "For a fee or a purchase paid in MUG, at its value, price it in its lot's currency:" in said
    # An open that lists no currency takes them as they are.
    assert f"{GOODS}: '{lot}' and 'Expenses:Any' with no amount." in _answer(ledger, *SALE, MUGS, "Expenses:Any")
    assert _answer(ledger, *SALE, lot, "Expenses:Any") == ""
    assert _booked(ledger)["Expenses:Any"] == Decimal("70.00")


@pytest.mark.parametrize(
    ("posting", "said"),
    [
        (
            "Assets:Inventory -101 MUG",
            "Assets:Inventory holds 100 MUG at cost on 2026-02-10, not the 101 given up: correct the units, or record "
            "the purchase that is missing first.",
        ),
        (
            "Assets:Bank -20 MUG",
            "Assets:Bank holds no MUG at cost on 2026-02-10, not the 20 given up: name the account that has them, or "
            "record the purchase that is missing first.",
        ),
    ],
    ids=["too-many", "none-held"],
)
@pytest.mark.parametrize("expense", ["Expenses:COGS", "Expenses:COGS 70.00 GBP"])
def test_units_the_lots_do_not_cover_get_no_form(tmp_path: Path, posting: str, said: str, expense: str) -> None:
    answer = _answer(_ledger(tmp_path, _books()), posting, expense)

    assert answer.endswith(said), answer


def test_units_held_with_no_cost_are_spent_at_a_price_alone(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(ONE + LOOSE))

    said = _answer(ledger, "Assets:Shed -20 MUG", "Expenses:COGS 90.00 GBP")

    assert said.endswith("Units held with no cost are given up at a price alone: 'Assets:Shed -20 MUG @ 4.50 GBP'.")
    assert "'Assets:Shed -20 MUG @ PRICE GBP'." in _answer(ledger, "Assets:Shed -20 MUG", "Expenses:COGS")
    assert _answer(ledger, "Assets:Shed -20 MUG @ 4.50 GBP", "Expenses:COGS 90.00 GBP") == ""


def test_average_booking_is_told_first_and_the_lots_named_for_any_other(tmp_path: Path) -> None:
    said = _answer(_ledger(tmp_path, _books(TWO, booking="AVERAGE")), MUGS, "Expenses:COGS")

    assert "edit that account's open directive to use FIFO, LIFO, HIFO, STRICT or NONE. For goods sold," in said
    assert f"'{FROM_SMALL}' and 'Expenses:COGS' with no amount." in said
    for booking in ("STRICT", "FIFO", "NONE"):
        ledger = _ledger(tmp_path, _books(TWO, booking=booking))
        assert _answer(ledger, FROM_SMALL, "Expenses:COGS") == ""
        assert _booked(ledger)["Expenses:COGS"] == Decimal("70.00")


def test_an_open_that_lists_no_currency_and_a_renamed_root_get_the_same_advice(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(root="Kosten"))

    said = _answer(ledger, *SALE, MUGS, "Kosten:Any")

    assert (
        "Assets:Inventory -20 MUG gives up MUG that Assets:Inventory holds at cost with neither a lot nor a price, and "
        "Beancount balanced it by filling Kosten:Any, which was given no amount, with 20 MUG: the lot stays whole and "
        f"the expense has no value in money. {GOODS}: 'Assets:Inventory -20 MUG {{}}' and 'Kosten:Any' with no amount."
    ) in said
    assert "'Kosten:COGS' with no amount" in _answer(ledger, MUGS, "Kosten:COGS")
    assert "70.00 GBP is what 20 MUG cost" in _answer(ledger, MUGS, "Kosten:COGS 70.00 GBP")


def test_bulk_rows_get_the_advice_by_row(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books())
    rows = [
        [{"account": "Assets:Inventory", "amount": "-20 MUG"}, {"account": "Expenses:COGS"}],
        [{"account": "Assets:Bank", "amount": "-9.00 GBP"}, {"account": "Expenses:Fees"}],
        [{"account": "Assets:Inventory", "amount": "-20 MUG"}, {"account": "Expenses:COGS", "amount": "70.00 GBP"}],
        [{"account": "Assets:Inventory", "amount": "-20 MUG"}, {"account": "Expenses:Any"}],
    ]
    source = tmp_path / "rows.json"
    source.write_text(json.dumps([{"date": "2026-02-10", "narration": "Row", "postings": legs} for legs in rows]))

    result = _bea(
        tmp_path, "--json", "--file", str(ledger), "add", "transactions", "--from", str(source), "--partial"
    )  # fmt: skip

    assert result.returncode == 1, result.stdout + result.stderr
    details = {line.split(":")[0]: line for line in json.loads(result.stderr)["error"]["details"]}
    assert f"{AT_COST} {AT_VALUE}" in details["Row 1"]
    assert "70.00 GBP is what 20 MUG cost" in details["Row 3"]
    assert (
        f"{GOODS}: 'Assets:Inventory -20 MUG {{}}' and 'Expenses:Any' with no amount." in details["Row 4, postings.0"]
    )
    assert "Expenses:Fees" in ledger.read_text().removeprefix(_books())


def test_an_imported_row_gets_the_advice(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books())
    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "till.txt").write_text("till")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "till.txt")]

    preview = CliRunner().invoke(app, [*args, "--config", str(tmp_path / "imp.py")])

    payload = json.loads(preview.stdout)
    rows = (payload.get("data") or payload["error"]["result"])["rows"]
    assert [row["status"] for row in rows] == ["invalid"]
    assert f"{AT_COST} {AT_VALUE}".replace("COGS", "Any") in rows[0]["reason"]


def test_an_update_that_moves_the_expense_gets_the_advice(tmp_path: Path) -> None:
    content = _books() + '\n2026-02-01 * "Broken"\n  Assets:Inventory  -20 MUG\n  Expenses:Any\n'
    ledger = _ledger(tmp_path, content)

    result = _bea(
        tmp_path, "--file", str(ledger), "update", "transaction", "--id", f"main.bean:{len(content.splitlines())}",
        "--account", "Expenses:Any=Expenses:COGS", "--apply",
    )  # fmt: skip

    assert result.returncode == 1, result.stdout
    assert f"{FILLED} {AT_COST} {AT_VALUE}" in " ".join(result.stderr.split())
    assert ledger.read_text() == content


@pytest.mark.parametrize(
    ("typed", "said"),
    [
        ([MUGS, "Assets:Bank 200.00 GBP"], f"{SHARES} 'Assets:Inventory -20 MUG {{}} @ 10.00 GBP' and {GAINS}"),
        # A commission beside the cash: the units went for the cash, not for the fee.
        (
            [MUGS, "Assets:Bank 195.00 GBP", "Expenses:Fees 5.00 GBP"],
            f"{SHARES} 'Assets:Inventory -20 MUG {{}} @ 10.00 GBP' and {GAINS}",
        ),
        (
            [MUGS, "Assets:Bank 195.00 GBP", "Expenses:Fees 5.00 GBP", "Income:Gains"],
            f"{SHARES} 'Assets:Inventory -20 MUG {{}} @ 10.00 GBP' and 'Income:Gains' with no amount.",
        ),
        # A fee at its value whose gain is stated already.
        (
            [MUGS, "Expenses:Fees 90.00 GBP", "Income:Gains -20.00 GBP"],
            f"{SHARES} 'Assets:Inventory -20 MUG {{}} @ 4.50 GBP' and {GAINS}",
        ),
        (
            ["Assets:Inventory -20 MUG @ 4.50 GBP", "Expenses:Fees 90.00 GBP"],
            f"{SHARES} 'Assets:Inventory -20 MUG {{}} @ 4.50 GBP' and {GAINS}",
        ),
        (
            [MUGS, "Assets:Shed 20 MUG"],
            f"For a transfer, name the lot in both postings: '{FROM_SMALL}' and 'Assets:Shed 20 MUG {SMALL}'.",
        ),
        (
            [MUGS, "Expenses:Any 20 MUG"],
            f"For a transfer, name the lot in both postings: '{FROM_SMALL}' and 'Expenses:Any 20 MUG {SMALL}'. That "
            "carries the units at what they cost and books no gain; for units sold or spent at their value, price the "
            "posting that gives them up and add a gains leg.",
        ),
    ],
    ids=["cash", "cash-and-fee", "gains-blank", "gain-stated", "priced", "transfer", "fee-in-kind"],
)
def test_a_sale_a_transfer_and_a_fee_in_kind_keep_their_words(tmp_path: Path, typed: list[str], said: str) -> None:
    answer = _answer(_ledger(tmp_path, _books()), *typed)

    assert answer.endswith(said), answer
    assert "For goods sold" not in answer

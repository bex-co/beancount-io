"""Units made from the ones a transaction gives up are told the lots to name, and no sale (w1/776).

Five gift sets, each of two mugs and a plate, were typed with no lot on the mugs and the plates. The refusal gave the
form for selling shares, and following it booked a 70.00 GBP capital gain on goods nobody bought. `bea check` passed,
so nothing looked wrong. The same entry with the lots named and no price moves the cost into the sets.
"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction

from bea_engine import protocol
from bea_engine.ledger import adding, appending
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "GBP"
2023-01-01 open Assets:Stock{booking}
2023-01-01 open Assets:Shed
2023-01-01 open Assets:Bank GBP
2023-01-01 open Assets:Till
2023-01-01 open Assets:Any
2023-01-01 open Liabilities:Payable GBP
2023-01-01 open Income:Gains GBP
2023-01-01 open Expenses:Packaging GBP
2023-01-01 open Expenses:Any
"""


def _bought(day: str, *legs: str) -> str:
    return f'\n{day} * "Potter"\n' + "".join(f"  {leg}\n" for leg in (*legs, "Liabilities:Payable"))


MUGS = _bought("2023-10-10", "Assets:Stock  20 MUG {3.50 GBP}", "Assets:Stock  10 PLATE {4.00 GBP}")
LATER = _bought("2023-11-10", "Assets:Stock  20 MUG {3.80 GBP}")
FEW = _bought("2023-10-10", "Assets:Stock  6 MUG {3.50 GBP}", "Assets:Stock  10 PLATE {4.00 GBP}")
MORE = _bought("2023-11-10", "Assets:Stock  6 MUG {3.80 GBP}")
SETS = _bought("2023-10-20", "Assets:Stock  10 SET {11.00 GBP}")
LIDS = _bought("2023-10-15", "Assets:Shed  10 LID {1.00 GBP}")
CUPS = _bought("2023-10-15", "Assets:Stock  30 CUP {{100.00 GBP}}")
MANY = _bought("2023-11-01", *(f"Assets:Stock  10 MUG {{3.{cents} GBP}}" for cents in range(60, 80)))
FOUND = '\n2023-10-11 * "Found"\n  Assets:Stock  10 BOLT\n  Assets:Till  10 POINT\n  Assets:Any\n'
PRICE = "\n2023-10-11 price MUG 8.00 GBP\n"

MUG, PLATE, SET = "Assets:Stock -10 MUG", "Assets:Stock -5 PLATE", "Assets:Stock 5 SET {11.00 GBP}"
FIRST, SECOND = "{3.50 GBP, 2023-10-10}", "{3.80 GBP, 2023-11-10}"
SALE = "For a sale of shares held at cost, reduce"
MADE = "If nothing was sold, as when goods are made from parts or funds are merged, "
APART = "If nothing was sold, as when a set is taken apart or a company is split up, "
OTHERS = "If nothing was sold, as when goods are made into others, "
NAME = "name the lots, with no price, and leave the rest as it is:"
BOTH = f"'{MUG} {{}}' and '{PLATE} {{}}'."


def _ledger(folder: Path, *bought: str, booking: str = "") -> Path:
    (folder / ".git").mkdir(exist_ok=True)
    ledger = folder / "main.bean"
    ledger.write_text(OPENS.format(booking=f' "{booking}"' if booking else "") + "".join(bought))
    return ledger


def _entry(*legs: str) -> str:
    return '2023-12-02 * "5 gift sets"\n' + "".join(f"  {leg}\n" for leg in legs)


def _write(ledger: Path, *legs: str) -> list[str]:
    """The warnings with which an entry writes."""
    return list(appending.answer(ledger, _entry(*legs)).get("warnings") or [])


def _refused(ledger: Path, *legs: str) -> str:
    """What an entry is refused with, each error's advice after it."""
    before = ledger.read_text()
    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(ledger, _entry(*legs))
    assert ledger.read_text() == before
    return " ".join([str(refused.value), *(getattr(refused.value, "details", None) or [])])


def _carried(ledger: Path) -> tuple[Decimal, Decimal]:
    """What the last entry's units given up cost, with what was paid less expenses, and what the new ones do.

    Read by Beancount alone, with no error, no price, no income and no lot below zero.
    """
    entries, errors, _ = loader.load_file(str(ledger))
    assert errors == []
    held: dict[Any, Decimal] = {}
    made = [entry for entry in entries if isinstance(entry, Transaction)]
    for posting in (posting for entry in made for posting in entry.postings if posting.cost):
        key = posting.account, posting.units.currency, posting.cost
        held[key] = held.get(key, Decimal(0)) + posting.units.number
    assert min(held.values()) >= 0
    given, new = Decimal(0), Decimal(0)
    for posting in made[-1].postings:
        assert posting.price is None and not posting.account.startswith("Income:")
        worth = posting.units.number * (posting.cost.number if posting.cost else 1)
        assert posting.cost or posting.units.currency == "GBP"
        if posting.cost and worth > 0:
            new += worth
        else:
            given -= worth
    return given, new


#: What is typed, what it is told and the postings that say so: (booking, purchases, typed, told, written).
ANSWERS: dict[str, tuple[str, list[str], list[str], str, list[str]]] = {
    "no-lot": (
        "",
        [MUGS],
        [MUG, PLATE, SET],
        "The 10 MUG and 5 PLATE given up cost 55.00 GBP, as much as the other postings add up to, so nothing was sold: "
        f"{NAME} {BOTH}",
        [f"{MUG} {{}}", f"{PLATE} {{}}", SET],
    ),
    "one-ambiguous": (
        "",
        [MUGS, LATER],
        [f"{MUG} {{}}", f"{PLATE} {{}}", SET],
        f"so nothing was sold: name the lot, with no price, and leave the rest as it is: '{MUG} {FIRST}'.",
        [f"{MUG} {FIRST}", f"{PLATE} {{}}", SET],
    ),
    "the-later-lot": (
        "",
        [MUGS, LATER],
        [MUG, PLATE, "Assets:Stock 5 SET {11.60 GBP}"],
        "given up cost 58.00 GBP, as much as the other postings add up to, so nothing was sold: "
        f"{NAME} '{MUG} {SECOND}' and '{PLATE} {{}}'.",
        [f"{MUG} {SECOND}", f"{PLATE} {{}}", "Assets:Stock 5 SET {11.60 GBP}"],
    ),
    "another-lot-than-the-booking-takes": (
        "FIFO",
        [MUGS, LATER],
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 5 SET {11.60 GBP}"],
        f"so nothing was sold: name the lot, with no price, and leave the rest as it is: '{MUG} {SECOND}'.",
        [f"{MUG} {SECOND}", f"{PLATE} {{}}", "Assets:Stock 5 SET {11.60 GBP}"],
    ),
    "one-lot-of-many": (
        "",
        [MUGS, MANY],
        [MUG, PLATE, "Assets:Stock 5 SET {11.58 GBP}"],
        f"given up cost 57.90 GBP, as much as the other postings add up to, so nothing was sold: {NAME} "
        f"'{MUG} {{3.79 GBP, 2023-11-01}}' and '{PLATE} {{}}'.",
        [f"{MUG} {{3.79 GBP, 2023-11-01}}", f"{PLATE} {{}}", "Assets:Stock 5 SET {11.58 GBP}"],
    ),
    "the-lot-whose-cost-is-exact": (
        "",
        [MUGS, _bought("2023-10-20", "Assets:Stock  20 MUG {3.802 GBP}"), LATER],
        [MUG, PLATE, "Assets:Stock 5 SET {11.60 GBP}"],
        f"given up cost 58.00 GBP, as much as the other postings add up to, so nothing was sold: {NAME} "
        f"'{MUG} {SECOND}' and '{PLATE} {{}}'.",
        [f"{MUG} {SECOND}", f"{PLATE} {{}}", "Assets:Stock 5 SET {11.60 GBP}"],
    ),
    "a-lot-named-beside-another": (
        "",
        [MUGS, LATER],
        ["Assets:Stock -20 MUG", "Assets:Stock -20 MUG {3.50 GBP}", "Assets:Stock 20 SET {7.30 GBP}"],
        "The 40 MUG given up cost 146.00 GBP, as much as the other postings add up to. If nothing was sold, name the "
        f"lot, with no price, and leave the rest as it is: 'Assets:Stock -20 MUG {SECOND}'.",
        [f"Assets:Stock -20 MUG {SECOND}", "Assets:Stock -20 MUG {3.50 GBP}", "Assets:Stock 20 SET {7.30 GBP}"],
    ),
    "part-from-two-lots": (
        "",
        [FEW, MORE],
        [MUG, PLATE, "Assets:Stock 5 SET {11.24 GBP}"],
        "name each lot, oldest first, with no price, and leave the rest as it is: "
        f"'Assets:Stock -6 MUG {FIRST}', 'Assets:Stock -4 MUG {SECOND}' and '{PLATE} {{}}'.",
        [
            f"Assets:Stock -6 MUG {FIRST}",
            f"Assets:Stock -4 MUG {SECOND}",
            f"{PLATE} {{}}",
            "Assets:Stock 5 SET {11.24 GBP}",
        ],
    ),
    "part-from-two-lots-fifo": (
        "FIFO",
        [FEW, MORE],
        [MUG, PLATE, "Assets:Stock 5 SET {11.24 GBP}"],
        f"{NAME} {BOTH}",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 5 SET {11.24 GBP}"],
    ),
    "none-booking": (
        "NONE",
        [MUGS],
        [f"{MUG} {{}}", f"{PLATE} {{}}", SET],
        f"{NAME} '{MUG} {FIRST}' and '{PLATE} {{4.00 GBP, 2023-10-10}}'.",
        [f"{MUG} {FIRST}", f"{PLATE} {{4.00 GBP, 2023-10-10}}", SET],
    ),
    "none-booking-would-open-a-short": (
        "NONE",
        [MUGS],
        [f"{MUG} {{}}", f"{PLATE} {{4.00 GBP, 2023-10-10}}", SET],
        f"so nothing was sold: name the lot, with no price, and leave the rest as it is: '{MUG} {FIRST}'.",
        [f"{MUG} {FIRST}", f"{PLATE} {{4.00 GBP, 2023-10-10}}", SET],
    ),
    "none-booking-with-a-cost-alone": (
        "NONE",
        [MUGS],
        [f"{MUG} {{3.50 GBP}}", PLATE, SET],
        f"{NAME} '{MUG} {FIRST}' and '{PLATE} {{4.00 GBP, 2023-10-10}}'.",
        [f"{MUG} {FIRST}", f"{PLATE} {{4.00 GBP, 2023-10-10}}", SET],
    ),
    "three-parts-two-accounts": (
        "",
        [MUGS, LIDS],
        [MUG, PLATE, "Assets:Shed -5 LID", "Assets:Shed 5 SET {12.00 GBP}"],
        "The 10 MUG, 5 PLATE and 5 LID given up cost 60.00 GBP, as much as the other postings add up to, so nothing "
        f"was sold: {NAME} '{MUG} {{}}', '{PLATE} {{}}' and 'Assets:Shed -5 LID {{}}'.",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Shed -5 LID {}", "Assets:Shed 5 SET {12.00 GBP}"],
    ),
    "a-box-paid-for": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 5 SET {12.00 GBP}", "Assets:Bank -5.00 GBP"],
        f"given up cost 55.00 GBP, as much as the other postings add up to, so nothing was sold: {NAME} {BOTH}",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 5 SET {12.00 GBP}", "Assets:Bank -5.00 GBP"],
    ),
    "packaging-from-an-expense": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 5 SET", "Expenses:Packaging -2.50 GBP"],
        f"{MADE}the 5 SET cost what was given up for them, 57.50 GBP. Name the lots, with no price: "
        f"'{MUG} {{}}', '{PLATE} {{}}' and 'Assets:Stock 5 SET {{11.50 GBP}}'. Keep the other postings.",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 5 SET {11.50 GBP}", "Expenses:Packaging -2.50 GBP"],
    ),
    "one-broken": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 4 SET {11.00 GBP}", "Expenses:Packaging"],
        f"{MADE}Expenses:Packaging comes to 11.00 GBP: {NAME} {BOTH}",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 4 SET {11.00 GBP}", "Expenses:Packaging"],
    ),
    "one-broken-at-its-cost": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 4 SET {11.00 GBP}", "Expenses:Packaging 11.00 GBP"],
        f"given up cost 55.00 GBP, as much as the other postings add up to, so nothing was sold: {NAME} {BOTH}",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 4 SET {11.00 GBP}", "Expenses:Packaging 11.00 GBP"],
    ),
    "a-blank-payment": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 5 SET {12.00 GBP}", "Assets:Bank"],
        f"{MADE}Assets:Bank comes to -5.00 GBP: {NAME} {BOTH}",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 5 SET {12.00 GBP}", "Assets:Bank"],
    ),
    "a-blank-that-takes-nothing": (
        "",
        [MUGS],
        [MUG, PLATE, SET, "Assets:Till"],
        f"so nothing was sold: {NAME} {BOTH} Leave out Assets:Till: the postings balance without it.",
        [f"{MUG} {{}}", f"{PLATE} {{}}", SET],
    ),
    "a-blank-payment-and-no-cost": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 5 SET", "Assets:Bank"],
        f"{MADE}the 5 SET cost what was given up for them, 55.00 GBP, and what Assets:Bank paid. Name the lots, with "
        f"no price: '{MUG} {{}}', '{PLATE} {{}}' and 'Assets:Stock 5 SET {{COST GBP}}'. Keep the other postings.",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 5 SET {11.40 GBP}", "Assets:Bank"],
    ),
    "a-blank-expense-and-no-cost": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 5 SET", "Expenses:Any"],
        f"55.00 GBP, less what Expenses:Any takes. Name the lots, with no price: '{MUG} {{}}', '{PLATE} {{}}' and "
        "'Assets:Stock 5 SET {COST GBP}'. Keep the other postings.",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 5 SET {10.00 GBP}", "Expenses:Any"],
    ),
    "no-cost": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 5 SET"],
        f"{MADE}the 5 SET cost what was given up for them, 55.00 GBP. Name the lots, with no price: "
        f"'{MUG} {{}}', '{PLATE} {{}}' and '{SET}'.",
        [f"{MUG} {{}}", f"{PLATE} {{}}", SET],
    ),
    "no-cost-and-one-lot-named": (
        "",
        [MUGS],
        [f"{MUG} {FIRST}", PLATE, "Assets:Stock 5 SET"],
        f"55.00 GBP. Name the lot, with no price: '{PLATE} {{}}' and '{SET}'. Keep the other postings.",
        [f"{MUG} {FIRST}", f"{PLATE} {{}}", SET],
    ),
    "no-cost-and-a-lot-at-a-total": (
        "",
        [MUGS, CUPS],
        ["Assets:Stock -10 CUP", PLATE, "Assets:Stock 5 SET"],
        f"about 53.33 GBP. Name the lots, with no price: 'Assets:Stock -10 CUP {{}}', '{PLATE} {{}}', "
        "'Assets:Stock 4 SET {10.6666 GBP}' and 'Assets:Stock 1 SET {10.66693333333333333333333333 GBP}'.",
        [
            "Assets:Stock -10 CUP {}",
            f"{PLATE} {{}}",
            "Assets:Stock 4 SET {10.6666 GBP}",
            "Assets:Stock 1 SET {10.66693333333333333333333333 GBP}",
        ],
    ),
    "no-cost-and-a-whole-lot-at-a-total": (
        "",
        [MUGS, CUPS],
        ["Assets:Stock -30 CUP", PLATE, "Assets:Stock 5 SET"],
        f"120.00 GBP. Name the lots, with no price: 'Assets:Stock -30 CUP {{}}', '{PLATE} {{}}' and "
        "'Assets:Stock 5 SET {24.00 GBP}'.",
        ["Assets:Stock -30 CUP {}", f"{PLATE} {{}}", "Assets:Stock 5 SET {24.00 GBP}"],
    ),
    "no-cost-that-does-not-divide": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 3 SET"],
        f"'{MUG} {{}}', '{PLATE} {{}}', 'Assets:Stock 2 SET {{18.33 GBP}}' and 'Assets:Stock 1 SET {{18.34 GBP}}'.",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 2 SET {18.33 GBP}", "Assets:Stock 1 SET {18.34 GBP}"],
    ),
    "an-empty-cost-in-another-account": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Shed 5 SET {}"],
        "Assets:Shed: the cost {} has no currency, and the other postings state more than one (MUG, PLATE). "
        f"{MADE}the 5 SET cost what was given up for them, 55.00 GBP.",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Shed 5 SET {11.00 GBP}"],
    ),
    "a-rounded-cost": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 3 SET {18.33 GBP}"],
        "as much as the other postings add up to but for a rounded cost per unit, so nothing was sold: name the lots, "
        f"with no price, and give the 3 SET the exact cost: '{MUG} {{}}', '{PLATE} {{}}', "
        "'Assets:Stock 2 SET {18.33 GBP}' and 'Assets:Stock 1 SET {18.34 GBP}'.",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 2 SET {18.33 GBP}", "Assets:Stock 1 SET {18.34 GBP}"],
    ),
    "a-rounded-cost-with-the-lots-named": (
        "",
        [MUGS],
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 3 SET {18.33 GBP}"],
        "but for a rounded cost per unit, so nothing was sold: give the 3 SET the exact cost: "
        "'Assets:Stock 2 SET {18.33 GBP}' and 'Assets:Stock 1 SET {18.34 GBP}'. Keep the other postings.",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 2 SET {18.33 GBP}", "Assets:Stock 1 SET {18.34 GBP}"],
    ),
    "another-cost": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 5 SET {12.00 GBP}"],
        f"{MADE}the 5 SET cost what was given up for them, 55.00 GBP, not 60.00 GBP. Name the lots, with no price: "
        f"'{MUG} {{}}', '{PLATE} {{}}' and '{SET}'; or keep the cost typed and add a posting for the 5.00 GBP between "
        "them.",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 5 SET {12.00 GBP}", "Liabilities:Payable -5.00 GBP"],
    ),
    "a-whole-number-that-is-not-rounded": (
        "",
        [MUGS],
        [MUG, PLATE, "Assets:Stock 4 SET {14 GBP}"],
        "the 4 SET cost what was given up for them, 55.00 GBP, not 56 GBP. Name the lots, with no price:",
        [f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 4 SET {13.75 GBP}"],
    ),
    "taken-apart": (
        "",
        [SETS],
        ["Assets:Stock -5 SET", "Assets:Stock 10 MUG {3.50 GBP}", "Assets:Stock 5 PLATE {4.00 GBP}"],
        "The 5 SET given up cost 55.00 GBP, as much as the other postings add up to, so nothing was sold: name the "
        "lot, with no price, and leave the rest as it is: 'Assets:Stock -5 SET {}'.",
        ["Assets:Stock -5 SET {}", "Assets:Stock 10 MUG {3.50 GBP}", "Assets:Stock 5 PLATE {4.00 GBP}"],
    ),
    "taken-apart-with-no-cost": (
        "",
        [SETS],
        ["Assets:Stock -5 SET", "Assets:Stock 10 MUG", "Assets:Stock 5 PLATE"],
        f"{APART}the 10 MUG and 5 PLATE share what was given up for them, 55.00 GBP, and how is yours to say. Name the "
        "lot, with no price: 'Assets:Stock -5 SET {}', 'Assets:Stock 10 MUG {COST GBP}' and "
        "'Assets:Stock 5 PLATE {COST GBP}'.",
        ["Assets:Stock -5 SET {}", "Assets:Stock 10 MUG {4.00 GBP}", "Assets:Stock 5 PLATE {3.00 GBP}"],
    ),
    "taken-apart-with-one-cost": (
        "",
        [SETS],
        ["Assets:Stock -5 SET", "Assets:Stock 10 MUG {3.50 GBP}", "Assets:Stock 5 PLATE"],
        f"{APART}the 5 PLATE cost what is left of what was given up, 20.00 GBP. Name the lot, with no price: "
        "'Assets:Stock -5 SET {}' and 'Assets:Stock 5 PLATE {4.00 GBP}'. Keep the other postings.",
        ["Assets:Stock -5 SET {}", "Assets:Stock 10 MUG {3.50 GBP}", "Assets:Stock 5 PLATE {4.00 GBP}"],
    ),
    "taken-apart-at-another-cost": (
        "",
        [SETS],
        ["Assets:Stock -5 SET", "Assets:Stock 10 MUG {3.00 GBP}", "Assets:Stock 5 PLATE {4.00 GBP}"],
        f"{APART}the 10 MUG and 5 PLATE cost in all what was given up for them, 55.00 GBP, not 50.00 GBP. Name the "
        "lot, with no price: 'Assets:Stock -5 SET {}', and correct the costs or add a posting for the 5.00 GBP between "
        "them.",
        [
            "Assets:Stock -5 SET {}",
            "Assets:Stock 10 MUG {3.00 GBP}",
            "Assets:Stock 5 PLATE {4.00 GBP}",
            "Expenses:Packaging 5.00 GBP",
        ],
    ),
}


@pytest.mark.parametrize("case", ANSWERS)
def test_the_answer_names_the_lots_and_following_it_books_no_gain(tmp_path: Path, case: str) -> None:
    booking, bought, typed, told, written = ANSWERS[case]
    ledger = _ledger(tmp_path, *bought, booking=booking)

    refusal = _refused(ledger, *typed)

    assert told in refusal
    assert refusal.count(told) == 1
    alone = "so nothing was sold" in refusal
    assert alone is (SALE not in refusal)
    if not alone:
        assert refusal.index(told) < refusal.index(SALE)
    assert ("Keep the other postings." in refusal.partition(SALE)[0]) is ("Keep the other postings." in told)
    _write(ledger, *written)
    given, new = _carried(ledger)
    assert given == new > 0


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_the_command_says_it_and_reports_no_sale(tmp_path: Path, json_output: bool) -> None:
    ledger = _ledger(tmp_path, MUGS)

    def add(*legs: str) -> Any:
        flags = [part for leg in legs for part in ("-p", leg)]
        options = ["--file", str(ledger), *(["--json"] if json_output else [])]
        return _bea(tmp_path, *options, "add", "transaction", "5 gift sets", "--date", "2023-12-02", *flags)

    refused = add(MUG, PLATE, SET)
    said = json.loads(refused.stderr)["error"]["details"] if json_output else [refused.stderr]
    assert refused.returncode == 1
    assert ANSWERS["no-lot"][3] in " ".join(" ".join(said).split())
    assert "@" not in " ".join(said)

    assert add(f"{MUG} {{}}", f"{PLATE} {{}}", SET).returncode == 0
    assert _bea(tmp_path, "--file", str(ledger), "check").returncode == 0
    report = _bea(tmp_path, "--file", str(ledger), "--json", "report", "capital-gains")
    assert json.loads(report.stdout)["data"]["rows"] == []


CHANGE = (
    "For a ticker change or a share-for-share merger that carries the cost over, name the lot on the old units and its "
    f"cost and date on the new ones: '{MUG} {FIRST}' and 'Assets:Stock 5 SET {{7.00 GBP, 2023-10-10}}'."
)
ELSEWHERE = (
    "For a sale of shares held at cost, price it in its lot's currency: Assets:Stock holds MUG only at a cost in GBP, "
    "and Beancount reduces a lot only at a price in its cost currency, not at one in SET. Price the sale in GBP, and "
    "the SET proceeds at their GBP rate, with a gains leg to balance."
)


@pytest.mark.parametrize(
    ("typed", "told"),
    [
        pytest.param(
            [MUG, "Assets:Stock 5 SET {7.00 GBP}"],
            [
                "The 10 MUG given up cost 35.00 GBP, as much as the other postings add up to. If nothing was sold, "
                f"name the lot, with no price, and leave the rest as it is: '{MUG} {{}}'.",
                f"{SALE} the lot and price it, with a gains leg to balance: '{MUG} {{}} @ 3.50 GBP' and an income "
                "account such as 'Income:Gains' with no amount.",
                CHANGE,
            ],
            id="the-same-cost",
        ),
        pytest.param(
            [MUG, "Assets:Stock 5 SET {8.00 GBP}"],
            [
                f"{SALE} the lot and price it, with a gains leg to balance: '{MUG} {{}} @ 4.00 GBP' and an income "
                "account such as 'Income:Gains' with no amount.",
                f"{OTHERS}the 5 SET cost what was given up for them, 35.00 GBP, not 40.00 GBP. Name the lot, with no "
                f"price: '{MUG} {{}}' and 'Assets:Stock 5 SET {{7.00 GBP}}'; or keep the cost typed and add a posting "
                "for the 5.00 GBP between them.",
            ],
            id="another-cost",
        ),
        pytest.param([MUG, "Assets:Stock 5 SET"], [ELSEWHERE, CHANGE], id="no-cost"),
        pytest.param([f"{MUG} {{}}", "Assets:Stock 5 SET"], [ELSEWHERE, CHANGE], id="no-cost-and-the-lot-named"),
        pytest.param(
            [MUG, "Assets:Stock 5 SET {7.00 GBP}", "Expenses:Packaging 35.00 GBP", "Assets:Bank -35.00 GBP"],
            [
                f"35.00 GBP is what 10 MUG cost, so name the lot and leave the rest as it is: '{MUG} {{}}'.",
                f"{CHANGE} Keep the other postings.",
            ],
            id="an-expense-of-the-same-amount",
        ),
    ],
)
def test_one_article_for_one_other_may_be_a_swap_or_a_ticker_change_too(
    tmp_path: Path, typed: list[str], told: list[str]
) -> None:
    ledger = _ledger(tmp_path, MUGS)
    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(ledger, _entry(*typed))
    assert refused.value.details[1:] == told


@pytest.mark.parametrize("typed", ["Assets:Stock 3 SET", "Assets:Stock 3 SET {}"])
def test_with_every_lot_named_only_the_cost_is_left_to_state(tmp_path: Path, typed: str) -> None:
    # Beancount fills a `{}` with a cost of 28 digits, whose total misses by the last of them.
    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(_ledger(tmp_path, MUGS), _entry(f"{MUG} {{}}", f"{PLATE} {{}}", typed))
    assert refused.value.details[1:] == [
        f"{MADE}the 3 SET cost what was given up for them, 55.00 GBP. State it: 'Assets:Stock 2 SET {{18.33 GBP}}' and "
        "'Assets:Stock 1 SET {18.34 GBP}'. Keep the other postings."
    ]


def test_an_empty_cost_beside_a_posting_with_no_amount_is_the_one_to_state(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, MUGS), f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 5 SET {}", "Assets:Till")
    assert refusal.endswith(
        f"Too many missing numbers for currency group 'GBP' {MADE}the 5 SET cost what was given up for them, 55.00 "
        "GBP, and what Assets:Till paid. State it: 'Assets:Stock 5 SET {COST GBP}'. Keep the other postings."
    )


def test_the_sale_it_may_be_instead_is_one_sentence(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, MUGS)
    sold = (
        f"{SALE} each lot and price it, with a gains leg to balance: '{MUG} {{}} @ PRICE GBP', "
        f"'{PLATE} {{}} @ PRICE GBP', 'Assets:Stock 5 SET {{COST GBP}}'"
    )
    gain = "and an income account such as 'Income:Gains' with no amount."
    assert _refused(ledger, MUG, PLATE, "Assets:Stock 5 SET").endswith(f" {sold} {gain}")
    paid = _refused(ledger, MUG, PLATE, "Assets:Stock 5 SET", "Expenses:Any")
    assert paid.endswith(f" {sold}, 'Expenses:Any FEE GBP' {gain}")
    paid = _refused(ledger, MUG, PLATE, "Assets:Stock 5 SET", "Assets:Bank")
    assert f" {sold}, 'Assets:Bank PROCEEDS GBP' {gain}" in paid
    named = _refused(ledger, f"{MUG} {FIRST}", PLATE, "Assets:Stock 5 SET")
    assert f"'{MUG}" not in named.partition(SALE)[2]


def test_a_lot_that_its_form_would_not_tell_from_another_is_not_named(tmp_path: Path) -> None:
    alike = _bought("2023-11-10", "Assets:Stock  20 MUG {3.80 GBP}", 'Assets:Stock  20 MUG {3.80 GBP, "b"}')
    refusal = _refused(_ledger(tmp_path, MUGS, alike), MUG, PLATE, "Assets:Stock 5 SET {11.60 GBP}")
    assert f"55.00 GBP, not 58.00 GBP. Name the lots, with no price: '{MUG} {FIRST}'" in refusal


def test_one_article_for_one_other_with_an_empty_cost_is_told_what_it_cost(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, MUGS), MUG, "Assets:Shed 5 SET {}")

    form = f"Name the lot, with no price: '{MUG} {{}}' and 'Assets:Shed 5 SET {{7.00 GBP}}'."
    assert refusal.index(SALE) < refusal.index(f"{OTHERS}the 5 SET cost what was given up for them, 35.00 GBP. {form}")


@pytest.mark.parametrize(
    "quote",
    [
        PRICE,
        PRICE.replace("MUG", "SET"),
        "\n2023-10-11 price USD 0.80 GBP\n" + _bought("2023-10-11", "Assets:Stock  1 SET {9.00 GBP} @ 9.50 GBP"),
    ],
    ids=["price-directive", "of-the-new-units", "a-priced-posting"],
)
def test_the_sale_comes_first_where_the_ledger_has_a_market_price(tmp_path: Path, quote: str) -> None:
    ledger = _ledger(tmp_path, MUGS, quote)
    refusal = _refused(ledger, MUG, PLATE, "Assets:Stock 5 SET")
    assert refusal.index(SALE) < refusal.index(MADE)
    ledger_with_sets = _ledger(tmp_path, MUGS, SETS, quote)
    for mugs in ("Assets:Stock 10 MUG", "Assets:Stock 10 MUG {3.50 GBP}"):
        apart = _refused(ledger_with_sets, "Assets:Stock -5 SET", mugs, "Assets:Stock 5 PLATE")
        assert apart.index(SALE) < apart.index(APART)
    # The costs prove it all the same where they agree.
    assert SALE not in _refused(ledger, MUG, PLATE, SET)


def test_a_price_that_only_a_sale_implies_is_no_market_price(tmp_path: Path) -> None:
    plugin = 'plugin "beancount.plugins.implicit_prices"\n'
    refusal = _refused(_ledger(tmp_path, plugin, MUGS), MUG, PLATE, "Assets:Stock 5 SET")
    assert refusal.index(MADE) < refusal.index(SALE)


@pytest.mark.parametrize(
    "legs",
    [
        pytest.param([MUG, PLATE, "Assets:Bank 200.00 GBP"], id="sold-for-money"),
        pytest.param([MUG, PLATE, "Assets:Stock 1 SET {11.00 GBP}", "Assets:Bank 80.00 GBP"], id="money-and-a-set"),
        pytest.param([MUG, PLATE, "Assets:Stock 1 SET {11.00 GBP}", "Assets:Bank"], id="a-blank-that-takes-money-in"),
        pytest.param([MUG, PLATE, "Assets:Stock 5 SET {12.00 GBP}", "Income:Gains"], id="a-gain"),
        pytest.param([f"{MUG} @ 8.00 GBP", PLATE, SET], id="a-price"),
        pytest.param([MUG, PLATE, f"{SET} @ 12.00 GBP"], id="a-price-on-the-set"),
        pytest.param([MUG, PLATE, SET, "Assets:Till", "Expenses:Packaging"], id="two-blanks"),
        pytest.param([MUG, PLATE, "Assets:Stock 0 SET"], id="nothing-made"),
        pytest.param([MUG, "Assets:Stock 0 PLATE", "Assets:Stock 5 SET {7.00 GBP}"], id="nothing-given"),
        pytest.param([MUG, PLATE, "Assets:Stock 5 SET", "Expenses:Packaging 60.00 GBP"], id="an-expense-takes-it-all"),
        pytest.param([MUG, PLATE, "Assets:Shed 5 SET", "Assets:Stock 5 BOX", "Expenses:Any 60.00 GBP"], id="of-two"),
        pytest.param([f"{MUG} {{9.00 GBP}}", PLATE, SET], id="a-lot-nobody-has"),
        pytest.param([f"{MUG} {{9.00 GBP}}", PLATE, "Assets:Shed -5 LID", SET], id="and-two-parts-beside-it"),
        pytest.param([MUG, "Assets:Stock -5 BOLT", "Assets:Stock 5 SET {7.00 GBP}"], id="a-part-with-no-cost"),
        pytest.param([MUG, PLATE, "Assets:Stock -5 BOLT {}", SET], id="a-part-with-no-cost-at-an-empty-one"),
        pytest.param([MUG, PLATE, "Assets:Till 50 POINT"], id="sold-for-points"),
        pytest.param([MUG, PLATE, SET, "Assets:Any -5 POINT"], id="paid-in-points"),
        pytest.param([MUG, PLATE, "Expenses:Any 5 SET {11.00 GBP}"], id="used-up"),
        pytest.param([MUG, PLATE, "Expenses:Packaging"], id="written-off"),
        pytest.param([MUG, PLATE, "Assets:Shed 10 MUG", "Assets:Shed 5 PLATE"], id="moved"),
        pytest.param([MUG, PLATE, "Assets:Stock 5 SET {11.00 USD}"], id="a-cost-in-another-currency"),
    ],
)
def test_a_sale_a_transfer_and_an_expense_keep_their_answers(tmp_path: Path, legs: list[str]) -> None:
    refusal = _refused(_ledger(tmp_path, MUGS, LIDS, FOUND), *legs)
    assert "nothing was sold" not in refusal and "given up:" not in refusal


def test_beside_a_short_the_lots_are_not_bea_s_to_say(tmp_path: Path) -> None:
    short = '\n2023-11-10 * "Short"\n  Assets:Stock  -5 MUG {3.90 GBP}\n  Assets:Bank  19.50 GBP\n'
    assert "nothing was sold" not in _refused(_ledger(tmp_path, MUGS, short, booking="NONE"), MUG, PLATE, SET)


def test_too_few_parts_are_said_and_get_no_form(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, MUGS), "Assets:Stock -30 MUG", PLATE, "Assets:Stock 5 SET {25.00 GBP}")
    assert "Assets:Stock holds 20 MUG at cost on 2023-12-02, not the 30 given up" in refusal
    assert SALE not in refusal and "with no price" not in refusal
    # One article for one other is a swap first, and keeps the words of one.
    swap = _refused(_ledger(tmp_path, MUGS), "Assets:Stock -30 MUG", "Assets:Stock 5 SET {21.00 GBP}")
    assert SALE in swap and "not the 30 given up" not in swap


def test_under_average_booking_the_open_directive_comes_first(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, MUGS, booking="AVERAGE"), MUG, PLATE, SET)
    edit = 'Beancount cannot reduce a position in an account opened with "AVERAGE" booking; edit that account\'s open'
    assert refusal.index(edit) < refusal.index("The 10 MUG and 5 PLATE given up cost 55.00 GBP")
    assert f"'{MUG} {FIRST}' and '{PLATE} {{4.00 GBP, 2023-10-10}}'." in refusal


@pytest.mark.parametrize(
    ("legs", "errors"),
    [
        ([f"{MUG} {{}}", PLATE, "Assets:Stock 5 SET"], ["Ambiguous matches", "does not balance"]),
        ([MUG, PLATE, "Assets:Stock 5 SET {}", "Assets:Bank"], ["Too many missing numbers", "Invalid currency MUG"]),
    ],
    ids=["ambiguous", "too-many-missing"],
)
def test_two_errors_of_one_entry_say_it_once(tmp_path: Path, legs: list[str], errors: list[str]) -> None:
    refusal = _refused(_ledger(tmp_path, MUGS, LATER), *legs)
    assert all(error in refusal for error in errors)
    assert refusal.count(MADE) == refusal.count(SALE) == 1
    assert refusal.endswith("The advice above covers them too.")


def test_with_every_lot_named_a_wrong_cost_is_said_by_the_residual(tmp_path: Path) -> None:
    # Under NONE booking a cost with no date names no lot, and Beancount books it all the same.
    for booking, parts in (
        ("", [f"{MUG} {{}}", f"{PLATE} {{}}"]),
        ("NONE", [f"{MUG} {{3.50 GBP}}", f"{PLATE} {{4 GBP}}"]),
    ):
        with pytest.raises(protocol.EngineError) as refused:
            appending.answer(_ledger(tmp_path, MUGS, booking=booking), _entry(*parts, "Assets:Stock 5 SET {12.00 GBP}"))
        (only,) = refused.value.details
        assert only.endswith("Transaction does not balance: (5.00 GBP)")


def test_a_filled_posting_is_not_told_that_a_gain_is_missing(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, MUGS), MUG, PLATE, "Assets:Stock 5 SET {12.00 GBP}", "Assets:Till")
    assert "filling Assets:Till, which was given no amount, with 10 MUG: the lot stays whole. If nothing" in refusal


def test_one_article_for_one_other_beside_an_expense_that_takes_nothing(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, MUGS), MUG, "Assets:Stock 5 SET {7.00 GBP}", "Expenses:Packaging")
    assert f"'{MUG} {{}}'. Leave out Expenses:Packaging: the postings balance without it. Expenses:Pack" in refusal


@pytest.mark.parametrize("booking", ["FIFO", "LIFO", "HIFO"])
def test_the_cost_is_that_of_the_lots_beancount_takes(tmp_path: Path, booking: str) -> None:
    # Two lots of one day: Beancount takes the one that came in first, whatever it cost.
    same_day = _bought("2023-10-10", "Assets:Stock  5 LID {2.00 GBP}") + _bought(
        "2023-10-10", "Assets:Stock  10 LID {1.00 GBP}"
    )
    ledger = _ledger(tmp_path, MUGS, same_day, booking=booking)

    refusal = _refused(ledger, MUG, "Assets:Stock -10 LID", "Assets:Stock 5 SET")

    assert "the 5 SET cost what was given up for them, 50.00 GBP." in refusal
    _write(ledger, f"{MUG} {{}}", "Assets:Stock -10 LID {}", "Assets:Stock 5 SET {10.00 GBP}")
    assert _carried(ledger) == (50, 50)


COIN = _bought("2023-10-10", "Assets:Stock  0.5 BTC {30000.00 GBP}") + _bought(
    "2023-11-10", "Assets:Stock  0.5 BTC {40000.00 GBP}"
)


def test_an_ambiguous_swap_is_told_the_price_that_the_new_units_cost(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, COIN), "Assets:Stock -0.1 BTC {}", "Assets:Stock 2 ETH {3000.00 GBP}")
    sale = "'Assets:Stock -0.1 BTC {30000.00 GBP, 2023-10-10} @ 60000.0 GBP'"
    assert refusal.index(sale) < refusal.index(OTHERS)
    assert "'Assets:Stock 2 ETH {1500.00 GBP}'" in refusal


@pytest.mark.parametrize(
    ("bought", "legs", "note"),
    [
        (
            [MUGS],
            [f"{MUG} {{}}", f"{PLATE} {{}}", SET],
            "The lot of 5 SET is dated 2023-12-02, which is right for goods made that day. Shares that replace others, "
            "as in a merger or a split-up, keep the date of the MUG and PLATE given up: replace the posting with "
            "'Assets:Stock 5 SET {11.00 GBP, 2023-10-10}'.",
        ),
        (
            [SETS],
            ["Assets:Stock -5 SET {}", "Assets:Stock 10 MUG {3.50 GBP}", "Assets:Stock 5 PLATE {4.00 GBP}"],
            "The lots of 10 MUG and 5 PLATE are dated 2023-12-02, which is right for goods made that day.",
        ),
    ],
    ids=["made", "taken-apart"],
)
def test_the_date_of_goods_made_that_day_is_said_to_be_right(
    tmp_path: Path, bought: list[str], legs: list[str], note: str
) -> None:
    (warning,) = _write(_ledger(tmp_path, *bought), *legs)
    assert warning.startswith(note)


def _row(day: int, *legs: str) -> dict[str, Any]:
    postings = [dict(zip(("account", "amount"), leg.split(" ", 1), strict=False)) for leg in legs]
    return {"date": f"2023-12-{day:02d}", "narration": "x", "postings": postings}


def _details(ledger: Path, *rows: dict[str, Any], partial: bool = False) -> list[str]:
    with pytest.raises(protocol.EngineError) as refused:
        adding.answer(ledger, "transactions", {"rows": list(rows), "partial": partial})
    return sorted(refused.value.details)


GOODS = "For goods sold, written off or given away, the expense is what they cost: "
ALLOWS = "This allows for the 10 MUG that row 1 takes first."


@pytest.mark.parametrize("partial", [False, True])
def test_the_rows_after_it_are_told_what_the_parts_leave(tmp_path: Path, partial: bool) -> None:
    ledger = _ledger(tmp_path, _bought("2023-10-10", "Assets:Stock  10 MUG {3.50 GBP}"), LATER, LIDS, MUGS[:0])
    legs = [MUG, "Assets:Shed -5 LID", "Assets:Stock 5 SET {8.00 GBP}"]

    first, second, third = _details(
        ledger,
        _row(2, *legs),
        _row(3, "Assets:Stock -5 MUG {}", "Expenses:Any"),
        _row(4, *legs[:2], "Assets:Stock 5 SET"),
        partial=partial,
    )

    assert f"name the lots, with no price, and leave the rest as it is: '{MUG} {FIRST}'" in first
    assert f"{GOODS}'Assets:Stock -5 MUG {SECOND}' and 'Expenses:Any' with no amount." in second
    assert second.endswith(ALLOWS)
    assert (
        f"the 5 SET cost what was given up for them, 43.00 GBP. Name the lots, with no price: '{MUG} {SECOND}'" in third
    )
    assert third.endswith("This allows for the 15 MUG that rows 1 and 2 take first.")


def test_a_row_is_not_told_of_others_that_change_nothing(tmp_path: Path) -> None:
    _, second = _details(_ledger(tmp_path, MUGS), _row(2, MUG, PLATE, SET), _row(3, MUG, PLATE, SET))
    assert f"{NAME} {BOTH}" in second and "This allows for" not in second


def test_an_answer_that_stands_alone_says_what_it_allows_for(tmp_path: Path) -> None:
    ledger = _ledger(
        tmp_path, *(_bought(f"2023-{month}-10", "Assets:Stock  10 MUG {3.50 GBP}") for month in (10, 11)), LIDS
    )
    made = [MUG, "Assets:Shed -5 LID", "Assets:Stock 5 SET {8.00 GBP}"]
    _, second = _details(ledger, _row(2, "Assets:Stock -10 MUG {}", "Expenses:Any"), _row(3, *made))
    assert second.endswith(f"it is: '{MUG} {{3.50 GBP, 2023-11-10}}' and 'Assets:Shed -5 LID {{}}'. {ALLOWS}")


TWO_SETS = _bought("2023-10-20", "Assets:Stock  5 SET {9.00 GBP}", "Assets:Stock  5 SET {10.00 GBP}")


@pytest.mark.parametrize(
    ("quote", "parts", "typed", "cost"),
    [
        ("", [MUG, PLATE], "11.00", "11.00"),
        ("", [MUG, PLATE], "12.00", "11.00"),
        ("", [f"{MUG} {{}}", f"{PLATE} {{}}"], "12.00", "12.00"),
        (PRICE, [MUG, PLATE], "12.00", "12.00"),
    ],
    ids=["the-same-cost", "another-cost", "told-of-no-cost", "a-sale-first"],
)
def test_a_later_row_takes_the_sets_that_a_refused_one_is_told_to_make(
    tmp_path: Path, quote: str, parts: list[str], typed: str, cost: str
) -> None:
    ledger = _ledger(tmp_path, MUGS, TWO_SETS, quote)
    sold = [_row(day, "Assets:Stock -5 SET {}", "Expenses:Any") for day in (3, 4, 5)]

    _, first, second, third = _details(ledger, _row(2, *parts, f"Assets:Stock 5 SET {{{typed} GBP}}"), *sold)

    assert f"{GOODS}'Assets:Stock -5 SET {{9.00 GBP, 2023-10-20}}'" in first
    assert f"{GOODS}'Assets:Stock -5 SET {{10.00 GBP, 2023-10-20}}'" in second
    assert f"{GOODS}'Assets:Stock -5 SET {{{cost} GBP, 2023-12-02}}'" in third


def test_a_later_row_takes_the_sets_whose_cost_alone_is_missing(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, MUGS, _bought("2023-10-20", "Assets:Stock  2 SET {9.00 GBP}"))
    made = _row(2, f"{MUG} {{}}", f"{PLATE} {{}}", "Assets:Stock 3 SET {}")
    sold = [_row(day, "Assets:Stock -2 SET {}", "Expenses:Any") for day in (3, 4)]

    _, first, second = _details(ledger, made, *sold)

    assert f"{GOODS}'Assets:Stock -2 SET {{9.00 GBP, 2023-10-20}}'" in first
    assert f"{GOODS}'Assets:Stock -2 SET {{18.33 GBP, 2023-12-02}}'" in second


def test_a_later_row_takes_what_a_set_was_taken_apart_into(tmp_path: Path) -> None:
    # The mugs take up the 0.01 GBP, and the plates stay as typed.
    apart = ["Assets:Stock -5 SET", "Assets:Stock 10 MUG {3.60 GBP}", "Assets:Stock 3 PLATE {6.33 GBP}"]
    sold = [_row(day, f"Assets:Stock -{units} PLATE {{}}", "Expenses:Any") for day, units in ((3, 10), (4, 3))]

    made, first, second = _details(_ledger(tmp_path, MUGS, SETS), _row(2, *apart), *sold)

    assert "give the 10 MUG the exact cost: 'Assets:Stock -5 SET {}' and 'Assets:Stock 10 MUG {3.601 GBP}'." in made
    assert f"{GOODS}'Assets:Stock -10 PLATE {{4.00 GBP, 2023-10-10}}'" in first
    assert f"{GOODS}'Assets:Stock -3 PLATE {{6.33 GBP, 2023-12-02}}'" in second


def test_a_later_row_is_told_after_one_whose_empty_cost_beancount_cannot_read(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _bought("2023-10-10", "Assets:Stock  10 MUG {3.50 GBP}"), LATER, LIDS)
    made = _row(2, MUG, "Assets:Shed -5 LID", "Assets:Any 5 SET {}")
    first, second = _details(ledger, made, _row(3, "Assets:Stock -10 MUG {}", "Expenses:Any"), partial=True)
    assert f"'{MUG} {FIRST}'" in first
    assert f"{GOODS}'{MUG} {SECOND}'" in second and second.endswith(ALLOWS)


def test_both_forms_of_a_row_say_once_what_they_allow_for(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, MUGS, LATER)
    rows = [_row(2, "Assets:Stock -20 MUG {}", "Expenses:Any"), _row(3, MUG, PLATE, "Assets:Stock 5 SET")]

    _, made = _details(ledger, *rows)

    assert MADE in made and SALE in made
    assert made.count("This allows for the 20 MUG that row 1 takes first.") == 1


IMPORTER = """\
import datetime
from decimal import Decimal
from beancount.core import amount, data


def leg(account, number, currency, cost=None):
    spec = data.CostSpec(Decimal(cost), None, "GBP", None, None, False) if cost else None
    return data.Posting(account, amount.Amount(Decimal(number), currency), spec, None, None, None)


class Workshop:
    name = "workshop"

    def identify(self, filepath):
        return filepath.endswith("workshop.txt")

    def account(self, filepath):
        return "Assets:Stock"

    def extract(self, filepath, existing):
        parts = [leg("Assets:Stock", -10, "MUG"), leg("Assets:Stock", -5, "PLATE")]
        meta = data.new_metadata(filepath, 1)
        day = datetime.date(2023, 12, 2)
        return [data.Transaction(meta, day, "*", None, "5 gift sets", frozenset(), frozenset(),
                [*parts, leg("Assets:Stock", 5, "SET", "11.00")])]
"""


def test_an_import_is_told_the_same(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, MUGS)
    (tmp_path / "workshop_importer_776.py").write_text(IMPORTER)
    (tmp_path / "workshop.txt").write_text("sets\n")
    (tmp_path / "import_config.py").write_text("from workshop_importer_776 import Workshop\n\nCONFIG = [Workshop()]\n")
    answer = _bea(tmp_path, "--file", str(ledger), "import", "workshop.txt", "--config", "import_config.py")
    assert f"so nothing was sold: {NAME} {BOTH}" in " ".join((answer.stdout + answer.stderr).split())

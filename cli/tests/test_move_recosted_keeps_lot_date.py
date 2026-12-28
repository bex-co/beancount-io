"""A return of capital or a spin-off that leaves its lot's date out is refused, as a transfer is (w1/704).

Both put a lot back at a lower cost and keep the day it was bought. The
refusal of w1/555 let every lot that came back at another cost through, as a
sale and a repurchase, whether the entry booked a gain or not, so shares held
17 months read "30 days (short)" after a return of capital. Now only an entry
that books the difference as income, or a loss as an expense, is a sale; any
other names the lot's date beside the cost typed. Units bought in the same
entry keep its day and are not named.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding, appending
from tests.report_helpers import bea, write_ledger

JAN, FEB, DAY = "2024-01-10", "2024-02-10", "2025-06-01"


def _ledger(*lots: tuple[str, str, str], booking: str = "", income: str = "Income") -> str:
    """A ledger whose Assets:Broker holds `lots`, each its units, cost per unit and date."""
    options = 'option "operating_currency" "USD"\n' + (
        f'option "name_income" "{income}"\n' if income != "Income" else ""
    )
    accounts = "Assets:Other Assets:Cash Expenses:Fees Expenses:Losses Equity:Adjustments".split()
    accounts += [f"{income}:Gains", f"{income}:Dividends"]
    opened = f"2024-01-01 open Assets:Broker{booking and f' "{booking}"'}\n"
    opened += "".join(f"2024-01-01 open {account}\n" for account in accounts)
    buys = [f'{day} * "Buy"\n  Assets:Broker  {units} VTI {{{cost} USD}}\n  Assets:Cash\n' for units, cost, day in lots]
    return options + opened + "".join(buys)


ONE = _ledger(("10", "100.00", JAN))
TWO = _ledger(("10", "100.00", JAN), ("10", "150.00", FEB))
OUT = "Assets:Broker -10 VTI {}"
OUT_JAN, OUT_FEB = "Assets:Broker -10 VTI {100.00 USD}", "Assets:Broker -10 VTI {150.00 USD}"
CUT_JAN, CUT_FEB = "Assets:Broker 10 VTI {95.00 USD}", "Assets:Broker 10 VTI {145.00 USD}"

# A lot as the ledger holds it: units, cost per unit, date.
Lot = tuple[str, str, str]


def _dated(posting: str, day: str = JAN) -> str:
    return re.sub(r"(\}+)$", rf", {day}\1", posting)


# The entry, what to write for each posting named, and the VTI held once that is written.
ROWS: dict[str, tuple[str, list[str], dict[int, list[str]], list[Lot]]] = {
    "return-of-capital": (
        ONE,
        [OUT, CUT_JAN, "Assets:Cash 50.00 USD"],
        {2: [_dated(CUT_JAN)]},
        [("10", "95.00", JAN)],
    ),
    "spin-off": (
        ONE,
        [OUT, "Assets:Broker 10 VTI {90.00 USD}", "Assets:Broker 2 SPN {50.00 USD}"],
        {2: [f"Assets:Broker 10 VTI {{90.00 USD, {JAN}}}"]},
        [("10", "90.00", JAN)],
    ),
    "into-another-account": (
        ONE,
        [OUT, "Assets:Other 10 VTI {95.00 USD}", "Assets:Cash 50.00 USD"],
        {2: [f"Assets:Other 10 VTI {{95.00 USD, {JAN}}}"]},
        [("10", "95.00", JAN)],
    ),
    "purchase-beside-a-split": (
        ONE,
        [OUT, "Assets:Broker 20 VTI {50.00 USD}", "Assets:Broker 5 VTI {52.00 USD}", "Assets:Cash -260.00 USD"],
        {2: [f"Assets:Broker 20 VTI {{50.00 USD, {JAN}}}"]},
        [("20", "50.00", JAN), ("5", "52.00", DAY)],
    ),
    "two-lots": (
        TWO,
        [OUT_JAN, CUT_JAN, OUT_FEB, CUT_FEB, "Assets:Cash 100.00 USD"],
        {2: [_dated(CUT_JAN)], 4: [_dated(CUT_FEB, FEB)]},
        [("10", "95.00", JAN), ("10", "145.00", FEB)],
    ),
    "two-lots-in-another-order": (
        TWO,
        [OUT_FEB, OUT_JAN, CUT_JAN, CUT_FEB, "Assets:Cash 100.00 USD"],
        {3: [_dated(CUT_JAN)], 4: [_dated(CUT_FEB, FEB)]},
        [("10", "95.00", JAN), ("10", "145.00", FEB)],
    ),
}


def _advised(message: str) -> dict[int, list[str]]:
    """What a refusal says to write for each posting it names; its first sentence is about the first one."""
    said = re.findall(
        r"(?:Posting (\d+) leaves its lot's date out too: write|to keep (?:it|their dates|the lots?'s? dates?):) "
        r"('[^']*'(?:, '[^']*')*)\.",
        message,
    )
    first = re.match(r"(?:Error: )?--posting (\d+) ", message)
    assert first, message
    return {int(number or first[1]): re.findall(r"'([^']*)'", legs) for number, legs in said}


def _rewritten(postings: list[str], legs: dict[int, list[str]]) -> list[str]:
    return [leg for number, posting in enumerate(postings, 1) for leg in legs.get(number, [posting])]


def _add(ledger: Path, postings: list[str], *flags: str, date: str = DAY) -> Any:
    typed = [part for posting in postings for part in ("-p", posting)]
    argv = [*flags, "--no-input", "--file", str(ledger), "add", "transaction", "Entry", "--date", date, *typed]
    return bea(argv, ledger.parent)


def _refusal(ledger: Path, postings: list[str]) -> str | None:
    """What `add transaction` answers to an entry it refuses, in process; None when it writes."""
    before = ledger.read_text()
    try:
        adding.answer(ledger, "transaction", {"postings": postings, "date": DAY, "narration": "Entry"})
    except protocol.UsageError as refused:
        assert ledger.read_text() == before
        return str(refused)
    assert ledger.read_text() != before
    return None


def _held(ledger: Path) -> list[Lot]:
    """The VTI lots held at the end, oldest first."""
    entries, errors, _ = managed_load.load_file(ledger)
    assert not errors, errors
    held: dict[tuple[str, Decimal], Decimal] = {}
    for entry in entries:
        for posting in getattr(entry, "postings", ()):
            if posting.units.currency == "VTI":
                lot = (str(posting.cost.date), posting.cost.number)
                held[lot] = held.get(lot, Decimal(0)) + posting.units.number
    return [(str(units), str(cost), day) for (day, cost), units in sorted(held.items()) if units]


@pytest.mark.parametrize("name", ROWS)
def test_a_lot_put_back_at_another_cost_is_told_its_date(tmp_path: Path, name: str) -> None:
    text, postings, legs, lots = ROWS[name]
    ledger = write_ledger(tmp_path, text)

    refused = _add(ledger, postings)
    assert refused.returncode == 2, refused.stderr
    assert _advised(" ".join(refused.stderr.split())) == legs
    as_json = _add(ledger, postings, "--json")
    assert as_json.returncode == 2, as_json.stderr
    assert _advised(json.loads(as_json.stderr)["error"]["message"]) == legs
    assert ledger.read_text() == text

    # Pasted, the advice writes, and a later sale counts from the day the lot was bought.
    written = _add(ledger, _rewritten(postings, legs))
    assert written.returncode == 0, written.stderr
    assert _held(ledger) == lots
    account = _rewritten(postings, legs)[min(legs) - 1].split()[0]
    kept = [lot for lot in lots if lot[2] != DAY]
    proceeds = sum(Decimal(units) * 180 for units, _, _ in kept)
    sales = [f"{account} -{units} VTI {{{day}}} @ 180.00 USD" for units, _, day in kept]
    sold = _add(ledger, [*sales, f"Assets:Cash {proceeds} USD", "Income:Gains"], date="2025-07-01")
    assert sold.returncode == 0, sold.stderr
    report = bea(["--json", "--file", str(ledger), "report", "capital-gains"], tmp_path)
    assert report.returncode == 0, report.stderr
    data = json.loads(report.stdout)["data"]
    days = {JAN: 538, FEB: 507}
    assert [(row["acquired"], row["held_days"], row["long_held"]) for row in data["rows"]] == [
        (day, days[day], True) for _, _, day in kept
    ]
    gain = proceeds - sum(Decimal(units) * Decimal(cost) for units, cost, _ in kept)
    assert data["totals"]["more_than_one_year"] == {"USD": str(gain)}


def test_the_refusal_names_the_lot_and_the_cost_typed(tmp_path: Path) -> None:
    text, postings, _, _ = ROWS["return-of-capital"]
    refused = _add(write_ledger(tmp_path, text), postings)
    assert " ".join(refused.stderr.split()) == (
        "Error: --posting 2 'Assets:Broker 10 VTI {95.00 USD}' adds VTI at a cost with no date while the same "
        "transaction moves VTI out of its lots without a price, so booking would date the new lot 2025-06-01, the "
        "transaction's own day, and a sale would count its holding period from that day. The moved units were "
        "acquired on 2024-01-10: 10 VTI {100.00 USD, 2024-01-10} from Assets:Broker. Write the posting with the "
        "lot's date to keep it: 'Assets:Broker 10 VTI {95.00 USD, 2024-01-10}'. To date the lot 2025-06-01 on "
        "purpose, write that date in its cost. Nothing was written."
    )


def _bulk(tmp_path: Path, ledger: Path, postings: list[str]) -> Any:
    """`add transactions --partial` of an entry and a deposit."""
    typed = [dict(zip(("account", "amount"), posting.split(" ", 1), strict=False)) for posting in postings]
    deposit = [{"account": "Assets:Cash", "amount": "5.00 USD"}, {"account": "Equity:Adjustments"}]
    rows = [
        {"date": DAY, "narration": "Entry", "postings": typed},
        {"date": "2025-06-02", "narration": "Deposit", "postings": deposit},
    ]
    source = tmp_path / "rows.json"
    source.write_text(json.dumps(rows))
    argv = ["--json", "--no-input", "--file", str(ledger), "add", "transactions", "--from", str(source), "--partial"]
    return bea(argv, tmp_path)


@pytest.mark.parametrize("name", ROWS)
def test_a_bulk_row_is_refused_at_its_cost_and_partial_writes_the_rest(tmp_path: Path, name: str) -> None:
    text, postings, legs, _ = ROWS[name]
    ledger = write_ledger(tmp_path, text)
    partial = _bulk(tmp_path, ledger, postings)
    assert partial.returncode == 1, partial.stderr
    error = json.loads(partial.stderr)["error"]
    assert (error["result"]["written_rows"], error["result"]["rejected_rows"]) == ([1], [0])
    said = [
        re.fullmatch(r"Row 1, postings\.(\d+)\.cost: .* to keep it: '([^']*)'\. To date the lot .*", detail)
        for detail in error["details"]
    ]
    assert [(int(match[1]) + 1, [match[2]]) for match in said if match] == list(legs.items())
    assert len(said) == len(legs)
    added = ledger.read_text()[len(text) :]
    assert '"Deposit"' in added and '"Entry"' not in added


@pytest.mark.parametrize("how", ["text", "json", "bulk"])
@pytest.mark.parametrize(("units", "price"), [("0.5", "100.00"), ("0.4", "125.00")], ids=["at-the-old-cost", "above"])
def test_a_reinvested_return_of_capital_writes_as_typed(tmp_path: Path, units: str, price: str, how: str) -> None:
    ledger = write_ledger(tmp_path, ONE)
    postings = [OUT, _dated(CUT_JAN), f"Assets:Broker {units} VTI {{{price} USD}}"]
    if how == "bulk":
        result = _bulk(tmp_path, ledger, postings)
    else:
        result = _add(ledger, postings, *(["--json"] if how == "json" else []))
    assert result.returncode == 0, result.stderr
    assert _held(ledger) == [("10", "95.00", JAN), (units, price, DAY)]


BUY = ["Assets:Broker 5 VTI {97.00 USD}", "Assets:Cash -435.00 USD"]


def _cut(*beside: str) -> tuple[str, list[str], dict[int, list[str]], list[Lot]]:
    """The return of capital with other postings `beside` it."""
    return ONE, [OUT, CUT_JAN, *beside], {2: [_dated(CUT_JAN)]}, [("10", "95.00", JAN)]


# As in ROWS, entries where something else stands beside the lot put back.
BESIDE: dict[str, tuple[str, list[str], dict[int, list[str]], list[Lot]]] = {
    # Income that does not take the cost the entry lowers.
    "dividend": _cut("Assets:Cash 70.00 USD", "Income:Dividends -20.00 USD"),
    "dividend-with-no-amount": _cut("Assets:Cash 70.00 USD", "Income:Dividends"),
    "gains-leg-left-nothing": _cut("Assets:Cash 50.00 USD", "Income:Gains"),
    "fee": _cut("Assets:Cash 45.00 USD", "Expenses:Fees 5.00 USD"),
    # Equity takes the difference: a cost restated, nothing realized.
    "equity": (
        ONE,
        [OUT, "Assets:Broker 10 VTI {120.00 USD}", "Equity:Adjustments -200.00 USD"],
        {2: [f"Assets:Broker 10 VTI {{120.00 USD, {JAN}}}"]},
        [("10", "120.00", JAN)],
    ),
    # Reinvested, or beside a purchase on either side of it: only the lot put back is named.
    "reinvested": (
        ONE,
        [OUT, CUT_JAN, "Assets:Broker 0.5 VTI {100.00 USD}"],
        {2: [_dated(CUT_JAN)]},
        [("10", "95.00", JAN), ("0.5", "100.00", DAY)],
    ),
    "purchase": (ONE, [OUT, CUT_JAN, *BUY], {2: [_dated(CUT_JAN)]}, [("10", "95.00", JAN), ("5", "97.00", DAY)]),
    "purchase-first": (
        ONE,
        [BUY[0], CUT_JAN, OUT, BUY[1]],
        {2: [_dated(CUT_JAN)]},
        [("10", "95.00", JAN), ("5", "97.00", DAY)],
    ),
    "dividend-reinvested-beside-a-move": (
        ONE,
        [OUT, "Assets:Other 10 VTI {100.00 USD}", "Assets:Other 0.5 VTI {105.00 USD}", "Income:Dividends -52.50 USD"],
        {2: [f"Assets:Other 10 VTI {{100.00 USD, {JAN}}}"]},
        [("10", "100.00", JAN), ("0.5", "105.00", DAY)],
    ),
    # A split and a return of capital at once.
    "split-too": (
        ONE,
        [OUT, "Assets:Broker 20 VTI {47.50 USD}", "Assets:Cash 50.00 USD"],
        {2: [f"Assets:Broker 20 VTI {{47.50 USD, {JAN}}}"]},
        [("20", "47.50", JAN)],
    ),
    # A total cost, evenly shared and not.
    "total-cost": (
        ONE,
        [OUT, "Assets:Broker 10 VTI {{950.00 USD}}", "Assets:Cash 50.00 USD"],
        {2: [f"Assets:Broker 10 VTI {{{{950.00 USD, {JAN}}}}}"]},
        [("10", "95.00", JAN)],
    ),
    "uneven-total-cost": (
        ONE,
        [OUT, "Assets:Broker 30 VTI {{949.99 USD}}", "Assets:Cash 50.01 USD"],
        {2: [f"Assets:Broker 29 VTI {{31.66 USD, {JAN}}}", f"Assets:Broker 1 VTI {{31.85 USD, {JAN}}}"]},
        [("29", "31.66", JAN), ("1", "31.85", JAN)],
    ),
    # One of two lots already dated, and one posting for both.
    "one-lot-dated": (
        TWO,
        [OUT_JAN, OUT_FEB, _dated(CUT_JAN), CUT_FEB, "Assets:Cash 100.00 USD"],
        {4: [_dated(CUT_FEB, FEB)]},
        [("10", "95.00", JAN), ("10", "145.00", FEB)],
    ),
    "one-posting-for-two-lots": (
        TWO,
        ["Assets:Broker -20 VTI {}", "Assets:Broker 20 VTI {120.00 USD}", "Assets:Cash 100.00 USD"],
        {2: [f"Assets:Broker 10 VTI {{120.00 USD, {JAN}}}", f"Assets:Broker 10 VTI {{120.00 USD, {FEB}}}"]},
        [("10", "120.00", JAN), ("10", "120.00", FEB)],
    ),
}


@pytest.mark.parametrize("name", BESIDE)
def test_only_the_lots_put_back_are_told_their_dates(tmp_path: Path, name: str) -> None:
    text, postings, legs, lots = BESIDE[name]
    ledger = write_ledger(tmp_path, text)
    message = _refusal(ledger, postings)
    assert message is not None
    assert _advised(message) == legs
    assert _refusal(ledger, _rewritten(postings, legs)) is None
    assert _held(ledger) == lots


UP, DOWN = "Assets:Broker 10 VTI {120.00 USD}", "Assets:Broker 10 VTI {80.00 USD}"
FEE_IN_SHARES = ["Assets:Broker -0.01 VTI {}", "Expenses:Fees 1.00 USD"]

# Entries that write as typed, and the VTI held after each.
WRITTEN: dict[str, tuple[str, list[str], list[Lot]]] = {
    # Bought back at another cost, the difference booked.
    "gain": (ONE, [OUT, UP, "Income:Gains -200.00 USD"], [("10", "120.00", DAY)]),
    "gain-with-no-amount": (ONE, [OUT, UP, "Income:Gains"], [("10", "120.00", DAY)]),
    "loss": (ONE, [OUT, DOWN, "Income:Gains 200.00 USD"], [("10", "80.00", DAY)]),
    "loss-as-an-expense": (ONE, [OUT, DOWN, "Expenses:Losses 200.00 USD"], [("10", "80.00", DAY)]),
    "loss-as-an-expense-with-no-amount": (ONE, [OUT, DOWN, "Expenses:Losses"], [("10", "80.00", DAY)]),
    "gain-net-of-a-fee": (
        ONE,
        [OUT, UP, "Assets:Cash -5.00 USD", "Income:Gains -195.00 USD"],
        [("10", "120.00", DAY)],
    ),
    "gain-and-a-fee": (
        ONE,
        [OUT, UP, "Income:Gains -200.00 USD", "Expenses:Fees 5.00 USD", "Assets:Cash -5.00 USD"],
        [("10", "120.00", DAY)],
    ),
    "fewer-into-another-account": (
        ONE,
        [OUT, "Assets:Other 8 VTI {120.00 USD}", "Assets:Cash 240.00 USD", "Income:Gains"],
        [("8", "120.00", DAY)],
    ),
    "more": (
        ONE,
        [OUT, "Assets:Broker 15 VTI {120.00 USD}", "Assets:Cash -600.00 USD", "Income:Gains"],
        [("15", "120.00", DAY)],
    ),
    "renamed-income": (
        _ledger(("10", "100.00", JAN), income="Revenue"),
        [OUT, UP, "Revenue:Gains -200.00 USD"],
        [("10", "120.00", DAY)],
    ),
    # The posting that leaves opens a short of its own day, which w1/565 tells only a move about.
    "none-booking": (
        _ledger(("10", "100.00", JAN), booking="NONE"),
        [OUT_JAN, UP, "Income:Gains -200.00 USD"],
        [("10", "100.00", JAN), ("-10", "100.00", DAY), ("10", "120.00", DAY)],
    ),
    "short": (
        _ledger(("-10", "100.00", JAN)),
        ["Assets:Broker 10 VTI {}", "Assets:Broker -10 VTI {80.00 USD}", "Income:Gains"],
        [("-10", "80.00", DAY)],
    ),
    # Sold at a price and bought back, a wash sale among them.
    "priced-sale": (
        ONE,
        [f"{OUT} @ 180.00 USD", "Assets:Broker 10 VTI {180.00 USD}", "Income:Gains -800.00 USD"],
        [("10", "180.00", DAY)],
    ),
    "wash-sale": (ONE, [f"{OUT} @ 80.00 USD", DOWN, "Income:Gains 200.00 USD"], [("10", "80.00", DAY)]),
    "wash-sale-with-its-loss-disallowed": (
        ONE,
        [f"{OUT} @ 80.00 USD", "Assets:Broker 10 VTI {100.00 USD}"],
        [("10", "100.00", DAY)],
    ),
    "swap": (ONE, [OUT, "Assets:Broker 20 VXUS {50.00 USD}"], []),
    # Dated the entry's own day on purpose, a purchase beside it or not.
    "own-day": (ONE, [OUT, _dated(CUT_JAN, DAY), "Assets:Cash 50.00 USD"], [("10", "95.00", DAY)]),
    "own-day-and-a-purchase": (
        ONE,
        [OUT, _dated(CUT_JAN, DAY), *BUY],
        [("10", "95.00", DAY), ("5", "97.00", DAY)],
    ),
    # Dated, beside units bought that day.
    "dated-and-a-purchase": (ONE, [OUT, _dated(CUT_JAN), *BUY], [("10", "95.00", JAN), ("5", "97.00", DAY)]),
    "dated-split-and-a-purchase-at-its-cost": (
        ONE,
        [
            OUT,
            f"Assets:Broker 20 VTI {{50.00 USD, {JAN}}}",
            "Assets:Broker 5 VTI {50.00 USD}",
            "Assets:Cash -250.00 USD",
        ],
        [("20", "50.00", JAN), ("5", "50.00", DAY)],
    ),
    "dated-and-an-empty-cost-purchase": (
        ONE,
        [OUT, f"Assets:Broker 10 VTI {{100.00 USD, {JAN}}}", "Assets:Broker 1 VTI {}", "Assets:Cash -99.00 USD"],
        [("10", "100.00", JAN), ("1", "99.00", DAY)],
    ),
    # Purchases beside units sold, or paid away as a fee.
    "dividend-reinvested": (
        ONE,
        ["Assets:Broker 0.5 VTI {100.00 USD}", "Income:Dividends"],
        [("10", "100.00", JAN), ("0.5", "100.00", DAY)],
    ),
    "purchase-beside-a-sale": (
        ONE,
        [
            "Assets:Broker -5 VTI {}",
            "Assets:Broker 2 VTI {180.00 USD}",
            "Assets:Cash 540.00 USD",
            "Income:Gains -400.00 USD",
        ],
        [("5", "100.00", JAN), ("2", "180.00", DAY)],
    ),
    "purchase-with-a-fee-in-shares": (
        ONE,
        ["Assets:Broker 1 VTI {180.00 USD}", "Assets:Cash -180.00 USD", *FEE_IN_SHARES],
        [("9.99", "100.00", JAN), ("1", "180.00", DAY)],
    ),
}


@pytest.mark.parametrize("name", WRITTEN)
def test_sales_and_purchases_still_write(tmp_path: Path, name: str) -> None:
    text, postings, lots = WRITTEN[name]
    ledger = write_ledger(tmp_path, text)
    assert _refusal(ledger, postings) is None
    assert _held(ledger) == lots


# One account given part of the difference and the rest of it with no amount: the postings, and what it takes in all.
IN_TWO_PARTS = {
    "gain": ([OUT_JAN, UP, "Income:Gains -190.00 USD", "Income:Gains"], "-200.00"),
    "loss": ([OUT_JAN, DOWN, "Expenses:Losses 150.00 USD", "Expenses:Losses"], "200.00"),
    "gain-beside-a-fee": ([OUT_JAN, UP, "Expenses:Fees 1.00 USD", "Expenses:Fees"], "-200.00"),
}


@pytest.mark.parametrize("how", ["text", "json", "bulk"])
@pytest.mark.parametrize("booking", ["", "NONE"], ids=["strict", "none"])
@pytest.mark.parametrize("name", IN_TWO_PARTS)
def test_a_difference_booked_in_two_parts_writes(tmp_path: Path, name: str, booking: str, how: str) -> None:
    """Beancount cannot compare a posting with no amount with another of its account: these crashed (w1/712)."""
    typed, total = IN_TWO_PARTS[name]
    text = _ledger(("10", "100.00", JAN), booking=booking)
    left = [("10", "100.00", JAN), ("-10", "100.00", DAY)] if booking == "NONE" else []
    for number, postings in enumerate([typed, [*typed[:2], typed[3], typed[2]]]):
        folder = tmp_path / str(number)
        folder.mkdir()
        ledger = write_ledger(folder, text)
        if how == "bulk":
            result = _bulk(folder, ledger, postings)
        else:
            result = _add(ledger, postings, *(["--json"] if how == "json" else []))
        assert result.returncode == 0, result.stderr

        added = [" ".join(line.split()) for line in ledger.read_text()[len(text) :].strip().splitlines()]
        assert added[: len(postings) + 1] == [f'{DAY} * "Entry"', *postings]
        assert sorted(_held(ledger)) == sorted([*left, ("10", typed[1].split("{")[1].split()[0], DAY)])
        account = typed[3]
        booked = [
            posting.units
            for entry in managed_load.load_file(ledger)[0]
            for posting in getattr(entry, "postings", ())
            if posting.account == account
        ]
        assert {units.currency for units in booked} == {"USD"}
        assert sum(units.number for units in booked) == Decimal(total)


@pytest.mark.parametrize("booking", ["", "NONE"], ids=["strict", "none"])
def test_a_fee_in_two_parts_beside_a_return_of_capital_is_no_gain(tmp_path: Path, booking: str) -> None:
    ledger = write_ledger(tmp_path, _ledger(("10", "100.00", JAN), booking=booking))
    postings = [OUT_JAN, CUT_JAN, "Assets:Cash 50.00 USD"]
    alone = _refusal(ledger, postings)
    assert alone is not None
    assert _advised(alone) == {2: [_dated(CUT_JAN)]}
    for fee in (["Expenses:Fees 1.00 USD", "Expenses:Fees"], ["Expenses:Fees", "Expenses:Fees 1.00 USD"]):
        assert _refusal(ledger, [*postings, *fee]) == alone


def test_ask_text_is_refused_too(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, ONE)
    text = f'{DAY} * "Return of capital"\n  {OUT}\n  {CUT_JAN}\n  Assets:Cash 50.00 USD\n'
    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, text)
    assert f"Write the posting with the lot's date to keep it: '{_dated(CUT_JAN)}'." in str(refused.value)
    assert ledger.read_text() == ONE


def test_under_none_booking_the_lot_that_leaves_is_dated_too(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, _ledger(("10", "100.00", JAN), booking="NONE"))
    postings = [OUT_JAN, CUT_JAN, "Assets:Cash 50.00 USD"]
    message = _refusal(ledger, postings)
    assert message is not None
    assert _advised(message) == {2: [_dated(CUT_JAN)]}
    assert f"beside the lot instead: '{_dated(OUT_JAN)}'." in message
    assert _refusal(ledger, [_dated(OUT_JAN), _dated(CUT_JAN), postings[2]]) is None
    assert _held(ledger) == [("10", "95.00", JAN)]

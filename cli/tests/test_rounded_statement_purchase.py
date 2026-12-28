"""A purchase typed as its statement prints it is told the form at the money that was paid (w1/764).

A statement prints rounded shares, a price and exact dollars, so 2.190 shares at 45.6567 miss 100.00 USD by 0.0118
and Beancount refuses them. bea said only that, and leaving the cash blank wrote 99.988. The refusal now says that
the miss fits the rounding and gives the lot at its total cost. Here every form it gives is written, and the money and
the cost have to be what was paid. A miss that rounding cannot account for keeps Beancount's words alone.
"""

from __future__ import annotations

import json
import random
import re
import shlex
from collections.abc import Callable
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding, appending
from tests.test_import_balance_pad_flips_debt_sign import _import
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "USD"
2024-01-01 open Assets:Roth
2024-01-01 open Assets:Other
2024-01-01 open Assets:Bank
2024-01-01 open Income:Dividends
2024-01-01 open Income:Match
2024-01-01 open Income:Gains
2024-01-01 open Expenses:Fees
2024-01-01 open Expenses:Tax
"""
FUND = "Assets:Roth 2.190 VFIFX {45.6567 USD}"
PAID = "Assets:Bank -100.00 USD"
MISS = "Proposed append (not written): Transaction does not balance: (-0.0118270 USD)"
SAID = (
    "2.190 VFIFX at 45.6567 USD come to 99.988173 USD, and the other postings to 100.00 USD. That fits the rounding of "
    "the units: 100.00 USD buys 2.19026 VFIFX at that price, which a statement prints as 2.190. If the statement shows "
    "2.190 VFIFX for 100.00 USD, and any fee has its own posting, write the lot at its total cost: "
    "'Assets:Roth 2.190 VFIFX {{100.00 USD}}'. A later sale takes that lot by its date, {2024-01-16}, not by "
    "45.6567 USD."
)
_FORMS = re.compile(r"write the (?:lot at its total cost|total in place of the price)[^:]*: (.+?)\.(?: A later sale|$)")


def _ledger(tmp_path: Path, text: str = OPENS) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    return ledger


def _refusal(write: Callable[[], Any]) -> list[str]:
    """What a write is refused with, or nothing when it was written."""
    try:
        write()
    except protocol.EngineError as exc:
        return [str(line) for line in exc.details or [str(exc)]]
    return []


def _add(ledger: Path, *postings: str, date: str = "2024-01-16") -> list[str]:
    request = {"date": date, "narration": "Fund", "postings": list(postings)}
    return _refusal(lambda: adding.answer(ledger, "transaction", request, into=None, allow_errors=False))


def _forms(details: list[str]) -> list[str]:
    """The postings that a refusal says to write."""
    assert len(details) == 2, details
    found = _FORMS.search(details[1])
    assert found, details
    return shlex.split(found[1].replace("', '", "' '"))


def _written(ledger: Path) -> list[Any]:
    """The postings of the last transaction, on a ledger with no error."""
    entries, errors, _ = managed_load.load_file(ledger)
    assert not errors, errors
    last: Any = entries[-1]
    return list(last.postings)


def test_the_refusal_says_why_and_its_form_writes_what_was_paid(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    add = ("--file", str(ledger), "add")
    head = (*add, "transaction", "Fund", "--date", "2024-01-16", "-p")
    refused = _bea(tmp_path, *head, FUND, "-p", PAID)
    assert refused.returncode == 1, refused.stdout
    heading = "Error: The change would leave the ledger invalid; nothing was written."
    assert " ".join(refused.stderr.split()) == f"{heading} {MISS} {SAID}"
    as_json = _bea(tmp_path, "--json", *head, FUND, "-p", PAID)
    assert json.loads(as_json.stderr)["error"]["details"] == [MISS, SAID]
    assert ledger.read_text() == OPENS

    fixed = _bea(tmp_path, *head, *_forms([MISS, SAID]), "-p", PAID)
    assert fixed.returncode == 0, fixed.stderr
    asserted = _bea(tmp_path, *add, "balance", "--date", "2024-01-17", "-a", "Assets:Bank", "--amount", "-100.00 USD")
    assert asserted.returncode == 0, asserted.stderr
    checked = _bea(tmp_path, "--file", str(ledger), "check")
    assert checked.returncode == 0, checked.stderr
    # The help shows the form before anyone is refused.
    helped = _bea(tmp_path, "add", "transaction", "--help")
    assert "-p 'Assets:Fund 2.190 VFIFX {{100.00 USD}}'" in helped.stdout


@pytest.mark.parametrize(
    ("postings", "form"),
    [
        # The dividend of the statement, of which part was withheld.
        (
            ("Assets:Roth 0.0521 VTI {250.13 USD}", "Income:Dividends -15.34 USD", "Expenses:Tax 2.30 USD"),
            "Assets:Roth 0.0521 VTI {{13.04 USD}}",
        ),
        ((FUND, "Expenses:Fees 1.50 USD", "Assets:Bank -101.50 USD"), "Assets:Roth 2.190 VFIFX {{100.00 USD}}"),
        ((FUND, "Income:Match -50.00 USD", "Assets:Bank -50.00 USD"), "Assets:Roth 2.190 VFIFX {{100.00 USD}}"),
        (
            ('! Assets:Roth 2.190 VFIFX {45.6567 USD, 2024-01-10, "a {b}, c"} @ 45.6567 USD', PAID),
            '! Assets:Roth 2.190 VFIFX {{100.00 USD, 2024-01-10, "a {b}, c"}} @ 45.6567 USD',
        ),
        (("Assets:Roth 2.190 V {45.6567 USD, 2024-01-10}", PAID), "Assets:Roth 2.190 V {{100.00 USD, 2024-01-10}}"),
        # The fee is in the cost, as typed.
        (
            ("Assets:Roth 2.190 VFIFX {45.6567 # 9.95 USD}", "Assets:Bank -109.95 USD"),
            "Assets:Roth 2.190 VFIFX {{109.95 USD}}",
        ),
        # Whole shares and a lot at its total are exact, so one split of the money is left.
        (
            (FUND, "Assets:Roth 10 VTI {250.13 USD}", "Assets:Bank -2601.30 USD"),
            "Assets:Roth 2.190 VFIFX {{100.00 USD}}",
        ),
        (
            (FUND, "Assets:Roth 0.812 VTI {{203.12 USD}}", "Assets:Bank -303.12 USD"),
            "Assets:Roth 2.190 VFIFX {{100.00 USD}}",
        ),
        (
            (FUND, "Assets:Other 100.00 EUR {{108.37 USD}}", "Assets:Bank -208.37 USD"),
            "Assets:Roth 2.190 VFIFX {{100.00 USD}}",
        ),
        # Six decimals pin the units, so it is the price that was rounded.
        (
            ("Assets:Roth 10.951295 VTI {45.66 USD}", "Assets:Bank -500.00 USD"),
            "Assets:Roth 10.951295 VTI {{500.00 USD}}",
        ),
        (
            ("Assets:Roth 0.12345678 BTC {95123 USD}", "Assets:Bank -11743.64 USD"),
            "Assets:Roth 0.12345678 BTC {{11743.64 USD}}",
        ),
        (("Assets:Roth 2.1901 F {45657 JPY}", "Assets:Bank -99992 JPY"), "Assets:Roth 2.1901 F {{99992 JPY}}"),
        (("Assets:Roth 2.190 F {45657 JPY}", "Assets:Bank -99999.0 JPY"), "Assets:Roth 2.190 F {{99999.0 JPY}}"),
        ((FUND, "Assets:Bank -100 USD"), "Assets:Roth 2.190 VFIFX {{100.00 USD}}"),
        # The dollars are in the price of the euros, and euros of their own do not count.
        (
            ("Assets:Roth 2.000 V {50.01 USD}", "Assets:Bank -80.00 EUR @@ 100.00 USD"),
            "Assets:Roth 2.000 V {{100.00 USD}}",
        ),
        (
            (FUND, PAID, "Assets:Other 3.01 X {10.00 EUR}", "Assets:Bank -30.10 EUR"),
            "Assets:Roth 2.190 VFIFX {{100.00 USD}}",
        ),
        # A price alone, and an exchange, whose amounts are exact and whose rate is not.
        (("Assets:Roth 2.190 VFIFX @ 45.6567 USD", PAID), "Assets:Roth 2.190 VFIFX @@ 100.00 USD"),
        (
            ("Assets:Other 1000.00 EUR @ 1.0837 USD", "Assets:Bank -1083.65 USD"),
            "Assets:Other 1000.00 EUR @@ 1083.65 USD",
        ),
        (("Assets:Other -1000 EUR @ 1.0837 USD", "Assets:Bank 1083.65 USD"), "Assets:Other -1000 EUR @@ 1083.65 USD"),
        (
            ("Assets:Other 1000.00 EUR {1.0837 USD}", "Assets:Bank -1083.65 USD"),
            "Assets:Other 1000.00 EUR {{1083.65 USD}}",
        ),
    ],
)
def test_the_form_keeps_what_was_typed_and_writes(tmp_path: Path, postings: tuple[str, ...], form: str) -> None:
    ledger = _ledger(tmp_path)
    assert _forms(_add(ledger, *postings)) == [form]
    assert ledger.read_text() == OPENS
    at = next(at for at, posting in enumerate(postings) if form.split("{")[0].split("@")[0].strip() in posting)
    others = [posting for posting in postings if posting != postings[at]]
    assert _add(ledger, form, *others) == []
    legs = _written(ledger)
    assert [str(leg.units) for leg in legs if leg.cost is None and leg.price is None] == [
        " ".join(posting.split()[1:]) for posting in others if "{" not in posting and "@" not in posting
    ]


@pytest.mark.parametrize(
    ("postings", "text"),
    [
        # A digit typed wrong: in the units, the price or the money.
        (("Assets:Roth 2.191 VFIFX {45.6567 USD}", PAID), ""),
        (("Assets:Roth 2.190 VFIFX {45.6867 USD}", PAID), ""),
        ((FUND, "Assets:Bank -100.03 USD"), ""),
        # A fee left out.
        ((FUND, "Assets:Bank -100.35 USD"), ""),
        ((FUND, "Assets:Bank -101.00 USD"), ""),
        # Whole shares were counted, and a statement rounds no 10 at 45.65 to 456.60.
        (("Assets:Roth 10 VTI {45.65 USD}", "Assets:Bank -456.60 USD"), ""),
        (("Assets:Roth 10 VTI {45.65 USD}", "Assets:Bank -456.53 USD"), ""),
        # Half a tenth of these shares is 15 USD, and half a cent on 150.000001 of them 0.75.
        (("Assets:Roth 1000.5 VTI {300.00 USD}", "Assets:Bank -300150.10 USD"), ""),
        (("Assets:Roth 150.000001 VTI {45.66 USD}", "Assets:Bank -6849.10 USD"), ""),
        (("Assets:Other 100000.00 EUR @ 1.0837 USD", "Assets:Bank -108370.35 USD"), ""),
        (("Assets:Roth 2.1901 F {45657 JPY}", "Assets:Bank -99998 JPY"), ""),
        # The euros are exact, and the last digit of this rate is worth 0.0033 USD of them.
        (("Assets:Other 33.35 EUR @ 1.5012 USD", "Assets:Bank -50.06 USD"), ""),
        # Euros bought and pounds sold, where the miss may be in either.
        (
            (
                "Assets:Other 1000.00 EUR @ 1.0837 USD",
                "Assets:Other -500.00 GBP @ 1.2513 USD",
                "Assets:Bank -458.10 USD",
            ),
            "",
        ),
        # Eight decimals are off by less than the cent that is off here.
        (("Assets:Roth 0.00521234 BTC {95123.45 USD}", "Assets:Bank -495.83 USD"), ""),
        # What is left for the fund is no amount of money.
        ((FUND, "Assets:Roth 10 VTI {250.1234 USD}", "Assets:Bank -2601.23 USD"), ""),
        ((FUND, "Assets:Bank -92.28 EUR @ 1.0837 USD"), ""),
        # Sales weigh at the cost of their lot.
        (
            (
                "Assets:Roth -2.190 VFIFX {45.6567 USD} @ 50.00 USD",
                "Assets:Bank 109.50 USD",
                "Income:Gains -9.50 USD",
            ),
            '2024-01-05 * "Buy"\n  Assets:Roth  2.190 VFIFX {45.6567 USD}\n  Assets:Bank\n',
        ),
        (("Assets:Roth -2.190 VFIFX {45.6567 USD}", "Assets:Bank 100.00 USD"), ""),
        (("Assets:Roth -2.190 VFIFX @ 45.6567 USD", "Assets:Bank 100.00 USD"), ""),
        (
            (f"{FUND} @ 40.00 USD", "Assets:Bank -87.60 USD", "Income:Gains -12.40 USD"),
            '2024-01-05 * "Short"\n  Assets:Roth  -2.190 VFIFX {45.6567 USD}\n  Assets:Bank\n',
        ),
        # One fund for another, with cash back: the cost goes on.
        (
            ("Assets:Roth -10 VTI {45.66 USD}", "Assets:Roth 1.785 V {250.13 USD}", "Assets:Bank 10.00 USD"),
            '2024-01-05 * "Buy"\n  Assets:Roth  10 VTI {45.66 USD}\n  Assets:Bank\n',
        ),
        # The gain of this sale is missing, and no posting says what was paid.
        (
            ("Assets:Roth -10 VTI {10.00 USD} @ 12.00 USD", FUND),
            '2024-01-05 * "Buy"\n  Assets:Roth  10 VTI {10.00 USD}\n  Assets:Bank\n',
        ),
    ],
)
def test_any_other_miss_keeps_beancounts_words(tmp_path: Path, postings: tuple[str, ...], text: str) -> None:
    ledger = _ledger(tmp_path, OPENS + text)
    details = _add(ledger, *postings)
    assert len(details) == 1 and "Transaction does not balance" in details[0], details
    assert ledger.read_text() == OPENS + text


@pytest.mark.parametrize(
    ("postings", "text"),
    [
        # What `#` adds is no part of what the shares cost, and a fee has its place already.
        (
            ("Assets:Roth 2.190 VFIFX {45.6567 # 9.95 USD}", "Assets:Bank -109.95 USD"),
            "2.190 VFIFX at 45.6567 USD plus 9.95 USD come to 109.938173 USD, and the other postings to 109.95 USD. "
            "That fits the rounding of the units: 100.00 USD buys 2.19026 VFIFX at that price, which a statement "
            "prints as 2.190. If the statement shows 2.190 VFIFX for 109.95 USD, write the lot at its total cost: ",
        ),
        (
            ("Assets:Roth 10.951295 VTI {45.66 USD}", "Assets:Bank -500.00 USD"),
            "10.951295 VTI at 45.66 USD come to 500.0361297 USD, and the other postings to 500.00 USD. That fits the "
            "rounding of the price: 500.00 USD for 10.951295 VTI is 45.6567 USD each, which a statement prints as "
            "45.66. If the statement shows 10.951295 VTI for 500.00 USD, and any fee has its own posting, write the "
            "lot at its total cost: ",
        ),
        (
            ("Assets:Other 1000.00 EUR @ 1.0837 USD", "Assets:Bank -1083.65 USD"),
            "1000.00 EUR at 1.0837 USD come to 1083.70 USD, and the other postings to 1083.65 USD. That fits the "
            "rounding of the price: 1083.65 USD for 1000.00 EUR is 1.08365 USD each, which a statement prints as "
            "1.0837. If the statement shows 1000.00 EUR for 1083.65 USD, and any fee has its own posting, write the "
            "total in place of the price: ",
        ),
    ],
)
def test_the_refusal_names_the_figure_that_was_rounded(tmp_path: Path, postings: tuple[str, ...], text: str) -> None:
    said = _add(_ledger(tmp_path), *postings)[1]
    assert said.startswith(text), said


def test_no_form_is_given_that_does_not_write(tmp_path: Path) -> None:
    # 100 / 4.040 does not end, and this ledger allows for no digit of it.
    ledger = _ledger(tmp_path, 'option "tolerance_multiplier" "0"\n' + OPENS)
    assert len(_add(ledger, "Assets:Roth 4.040 VFIFX {24.75 USD}", PAID)) == 1
    assert "does not balance" in _add(ledger, "Assets:Roth 4.040 VFIFX {{100.00 USD}}", PAID)[0]


def test_two_funds_share_one_miss_and_only_the_statement_splits_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    details = _add(ledger, FUND, "Assets:Roth 0.812 VTI {250.13 USD}", "Assets:Bank -303.12 USD")
    assert details[1:] == [
        "2.190 VFIFX at 45.6567 USD and 0.812 VTI at 250.13 USD come to 303.093733 USD, and the other postings to "
        "303.12 USD. That fits the rounding of those figures, at most 0.15 USD. Write each at the total that the "
        "statement prints for it: 'Assets:Roth 2.190 VFIFX {{TOTAL USD}}', 'Assets:Roth 0.812 VTI {{TOTAL USD}}'."
    ]
    assert len(_add(ledger, FUND, "Assets:Roth 0.812 VTI {250.13 USD}", "Assets:Bank -303.30 USD")) == 1


def test_a_row_gets_the_posting_as_json_and_the_other_rows_are_written(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    cost = {"number": "45.6567", "currency": "USD", "date": "2024-01-10", "label": "a"}
    lot = {
        "account": "Assets:Roth",
        "flag": "!",
        "units": {"number": "2.190", "currency": "VFIFX"},
        "cost": cost,
        "price": {"number": "45.6567", "currency": "USD"},
    }
    bank = {"account": "Assets:Bank", "amount": "-100.00 USD"}
    rows: list[dict[str, Any]] = [
        {
            "date": "2024-01-15",
            "postings": [{"account": "Expenses:Fees", "amount": "5.00 USD"}, {"account": "Assets:Bank"}],
        },
        {"date": "2024-01-16", "narration": "Fund", "postings": [lot, bank]},
        {
            "date": "2024-01-17",
            "postings": [
                {"account": "Assets:Other", "amount": "1000.00 EUR @ 1.0837 USD"},
                {"account": "Assets:Bank", "amount": "-1083.65 USD"},
            ],
        },
    ]

    def add(rows: list[dict[str, Any]]) -> list[str]:
        request = {"rows": rows, "partial": True}
        return _refusal(lambda: adding.answer(ledger, "transactions", request, into=None, allow_errors=False))

    second, third = add(rows)
    assert second.startswith(f"Row 2: {MISS}; 2.190 VFIFX at 45.6567 USD come to 99.988173 USD, ")
    assert third.startswith("Row 3: ") and third.endswith(": 'Assets:Other 1000.00 EUR @@ 1083.65 USD'.")
    given = re.search(r"write the lot at its total cost: (\{.*\})\. A later sale", second)
    assert given, second
    assert json.loads(given[1]) == lot | {
        "cost": {"number_total": "100.00", "currency": "USD", "date": "2024-01-10", "label": "a"}
    }
    rows[1]["postings"][0] = json.loads(given[1])
    rows[2]["postings"][0]["amount"] = "1000.00 EUR @@ 1083.65 USD"
    assert add(rows[1:]) == []
    entries, errors, _ = managed_load.load_file(ledger)
    assert not errors
    assert len(entries) == OPENS.count("\n2024") + 3


def test_an_import_and_an_append_are_told_the_same(tmp_path: Path) -> None:
    row = f'2024-01-16 * "Fund"\n  {FUND}\n  {PAID}\n'
    ledger = _ledger(tmp_path)
    assert _refusal(lambda: appending.answer(ledger, row)) == [MISS, SAID]
    refused = _import(tmp_path, OPENS, row, "--apply", account="Assets:Roth")
    assert refused.exit_code == 1, refused.stdout
    error = json.loads(refused.stderr)["error"]
    assert SAID in error["result"]["rows"][0]["reason"]
    at_total = _import(tmp_path, OPENS, row.replace(FUND, *_forms([MISS, SAID])), "--apply", account="Assets:Roth")
    assert at_total.exit_code == 0, at_total.stderr


def test_a_purchase_already_in_the_ledger_keeps_beancounts_words(tmp_path: Path) -> None:
    # Two thousand of them are one line there, however many lots they are.
    ledger = _ledger(tmp_path, f'{OPENS}2024-01-16 * "Fund"\n  {FUND}\n  {PAID}\n')
    details = _add(ledger, "Expenses:Fees 5.00 USD", "Assets:Bank")
    assert len(details) == 1 and details[0].endswith("Transaction does not balance: (-0.0118270 USD)")


@pytest.mark.parametrize("booking", ["", ' "FIFO"', ' "STRICT_WITH_SIZE"', ' "NONE"'])
def test_a_later_sale_takes_the_lot_as_the_refusal_says(tmp_path: Path, booking: str) -> None:
    text = OPENS.replace("Assets:Roth", f"Assets:Roth{booking}")
    ledger = _ledger(tmp_path, f'{text}2024-01-05 * "Fund"\n  Assets:Roth  3.000 VFIFX {{44.00 USD}}\n  Assets:Bank\n')
    details = _add(ledger, FUND, PAID)
    assert _add(ledger, *_forms(details), PAID) == []

    def sell(cost: str) -> list[str]:
        sale = f"Assets:Roth -2.190 VFIFX {cost} @ 50.00 USD"
        return _add(ledger, sale, "Assets:Bank 109.50 USD", "Income:Gains", date="2024-06-03")

    if "NONE" in booking:
        # Nothing is matched there, so no date finds a lot.
        assert "later sale" not in details[1]
        return
    assert details[1].endswith("A later sale takes that lot by its date, {2024-01-16}, not by 45.6567 USD.")
    assert "No position matches" in sell("{45.6567 USD}")[0]
    assert sell("{2024-01-16}") == []
    assert next(str(leg.units) for leg in _written(ledger) if leg.account == "Income:Gains") == "-9.50 USD"


def test_a_date_with_two_lots_names_neither(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, f'{OPENS}2024-01-16 * "Fund"\n  Assets:Roth  3.000 VFIFX {{44.00 USD}}\n  Assets:Bank\n')
    details = _add(ledger, FUND, PAID)
    assert _forms(details) == ["Assets:Roth 2.190 VFIFX {{100.00 USD}}"]
    assert "later sale" not in details[1]


@pytest.mark.parametrize(
    ("postings", "forms"),
    [
        (
            ("Assets:Roth 4.040 VFIFX {24.75 USD}", "! Assets:Bank -100 USD"),
            ["Assets:Roth 4.040 VFIFX {{100.00 USD}}", "! Assets:Bank -100.00 USD"],
        ),
        (
            ("Assets:Other 650.40 EUR @ 151.23 JPY", "Assets:Bank -98362 JPY"),
            ["Assets:Other 650.40 EUR @@ 98362 JPY", "Assets:Bank -98362.0 JPY"],
        ),
    ],
)
def test_whole_money_gets_decimals_where_the_total_does_not_divide(
    tmp_path: Path, postings: tuple[str, str], forms: list[str]
) -> None:
    # 100 / 4.040 does not end, and whole amounts of money set no tolerance for its last digit.
    ledger = _ledger(tmp_path)
    details = _add(ledger, *postings)
    assert _forms(details) == forms
    assert "and the money with decimals, which Beancount takes its tolerance from" in details[1]
    assert "does not balance" in _add(ledger, forms[0], postings[1])[0]
    assert _add(ledger, *forms) == []
    # A default tolerance covers it, so the money stays as typed.
    ledger.write_text('option "inferred_tolerance_default" "*:0.0001"\n' + OPENS)
    assert _forms(_add(ledger, *postings)) == forms[:1]


def test_a_ledger_that_allows_for_costs_still_names_what_it_does_not_allow(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, 'option "infer_tolerance_from_cost" "TRUE"\n' + OPENS)
    assert len(_add(ledger, FUND, "Assets:Bank -100.03 USD")) == 1
    assert _add(ledger, FUND, PAID) == []


PRICES = ((0.8, 5), (9, 12), (20, 60), (60, 120), (200, 300), (500, 700))


def _line(chance: random.Random, units: int, places: int) -> tuple[Decimal, Decimal, Decimal]:
    """The units, price and money of one purchase, as a statement rounds them."""
    price = Decimal(str(round(chance.uniform(*chance.choice(PRICES)), 6)))
    paid = Decimal(str(round(chance.uniform(20, 2000), 2))).quantize(Decimal("0.01"))
    if chance.random() < 0.5:
        price = price.quantize(Decimal(1).scaleb(-places))
    return (paid / price).quantize(Decimal(1).scaleb(-units)), price.quantize(Decimal(1).scaleb(-places)), paid


@pytest.mark.parametrize("units", [3, 4, 6])
@pytest.mark.parametrize("places", [2, 4])
def test_every_printed_line_within_the_rounding_gets_a_form_that_writes(
    tmp_path: Path, units: int, places: int
) -> None:
    chance = random.Random(units * 10 + places)
    ledger = _ledger(tmp_path)
    told = 0
    for _ in range(40):
        count, price, paid = _line(chance, units, places)
        ledger.write_text(OPENS)
        lot, bank = f"Assets:Roth {count} FND {{{price} USD}}", f"Assets:Bank -{paid} USD"
        details = _add(ledger, lot, bank)
        if not details:
            continue
        # Units whose last digit is worth half a cent or less are not what is off.
        last_digit = Decimal(1).scaleb(-units) * price
        off = count * Decimal(1).scaleb(-places) if last_digit <= Decimal("0.005") else last_digit
        inside = abs(count * price - paid) <= off / 2 <= Decimal("0.50")
        assert (len(details) == 2) == inside, (lot, bank, details)
        if not inside:
            continue
        told += 1
        assert _forms(details) == [f"Assets:Roth {count} FND {{{{{paid} USD}}}}"]
        assert _add(ledger, *_forms(details), bank) == []
        bought, cash = _written(ledger)
        assert cash.units.number == -paid
        assert abs(bought.units.number * bought.cost.number - paid) < Decimal("1e-20")
    assert told, "the lines never miss"


def test_a_wrong_digit_in_the_shares_and_a_fee_of_a_dollar_are_never_called_rounding(tmp_path: Path) -> None:
    chance = random.Random(764)
    ledger = _ledger(tmp_path)
    for _ in range(150):
        price = Decimal(str(round(chance.uniform(9, 700), 2)))
        paid = Decimal(str(round(chance.uniform(20, 2000), 2)))
        count = str((paid / price).quantize(Decimal("0.001")))
        at = chance.choice([at for at, char in enumerate(count) if char.isdigit()])
        wrong = count[:at] + chance.choice([digit for digit in "0123456789" if digit != count[at]]) + count[at + 1 :]
        for shares, money in ((wrong, paid), (count, paid + 1)):
            if Decimal(shares):
                details = _add(ledger, f"Assets:Roth {shares} FND {{{price} USD}}", f"Assets:Bank -{money} USD")
                assert len(details) == 1, details

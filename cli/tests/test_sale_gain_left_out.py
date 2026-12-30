"""A sale at a price with its cash left to fill is refused where no posting takes the gain (w1/799).

`-4 VTI {} @ 250.00 USD` of a lot at 200.00 USD beside `Assets:Cash` with no amount was written with no word: Beancount
weighs a lot at its cost, so the bank got 800.00 USD of the 1000.00 USD that the sale brought in, and `bea check`
passed. The refusal of the same sale with no lot named asked for that very entry. What may be right is written: a gain
that another posting takes, or a plugin; units handed on at their cost; a price that is only the cost, rounded.
"""

from __future__ import annotations

import json
import re
import shlex
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
from typing import Any, NamedTuple

import pytest
from beancount import loader
from beancount.core.data import Transaction
from beancount.core.inventory import Inventory
from typer.testing import CliRunner

from bea_engine import protocol, report
from bea_engine.ledger import adding, appending, uncosted_covers, uncosted_legs, untaken_gains, updating
from cli.main import app
from tests.test_cover_with_no_short_held import IMPORTER, _entry
from tests.test_uncosted_sale_refused import _bea

BOUGHT, DAY = "2025-02-04", "2026-03-02"
CASH, GAINS = "Assets:Cash", "Income:Gains"
SALE = "Assets:Broker -4 VTI {} @ 250.00 USD"
OPENS = "".join(
    f"2020-01-01 open {account}\n"
    for account in (
        "Assets:Broker", "Assets:Broker:Cash", "Assets:Broker:Mark", "Assets:Broker:Unrealized", "Assets:Cash",
        "Assets:Bank", "Assets:Schwab", "Assets:Other", "Assets:LLC", "Assets:Receivable:Anna", "Assets:TaxPaid",
        "Assets:VTI",
        "Liabilities:Card", "Liabilities:Anna", "Liabilities:DeferredGain", "Income:Gains", "Income:Interest",
        "Income:Dividends", "Income:Salary", "Income:Other", "Expenses:Fees", "Expenses:Losses", "Expenses:Gifts",
        "Equity:Open", "Equity:Gains", "Equity:Partner",
    )
)  # fmt: skip


def _buy(what: str, date: str = BOUGHT, at: str = "Assets:Broker") -> str:
    return _entry(date, f"Buy {what.split()[1]}", f"{at} {what}", CASH)


VTI = _buy("10 VTI {200.00 USD}")
TWO = VTI + _buy("10 VTI {220.00 USD}", "2025-02-08")
BND = _buy("10 BND {80.00 USD}", "2025-02-05")
NOTE = _buy("10 TNOTE {985.00 USD}")
SAP = _buy("10 SAP {100.00 EUR}")
STO = _buy("-1 PUT150 {150.00 USD}")
FREE = _entry(BOUGHT, "Bonus", "Assets:Broker 10 VTI {0.00 USD}", "Assets:Cash 0 USD")
COIN = _buy("0.51234567 BTC {60000.00 USD}")
YEN = _buy("100 TM {2000 JPY}")
FEE, TAX = "Expenses:Fees 5.00 USD", "Assets:TaxPaid 30.00 USD"
VEST = ("Assets:Broker 100 ACME {150.00 USD}", "Assets:Broker -40 ACME {150.00 USD} @ 160.00 USD")


class Case(NamedTuple):
    content: str
    postings: tuple[str, ...]
    cash: str  # what the form writes for the posting given no amount: "" where it gets nothing
    gain: str


#: Sales whose gain no posting takes, with the money and the gain that are right.
REFUSED: dict[str, Case] = {
    "a gain": Case(VTI, (SALE, CASH), "1000.00 USD", "200.00"),
    "the cash first": Case(VTI, (CASH, SALE), "1000.00 USD", "200.00"),
    "its cost and date": Case(VTI, (SALE.replace("{}", f"{{200.00 USD, {BOUGHT}}}"), CASH), "1000.00 USD", "200.00"),
    "a total price": Case(VTI, (SALE.replace("@ 250", "@@ 1000"), CASH), "1000.00 USD", "200.00"),
    "a total price that does not divide": Case(
        VTI, ("Assets:Broker -3 VTI {} @@ 1000.00 USD", CASH), "1000.00 USD", "400.00"
    ),
    "a loss": Case(VTI, (SALE.replace("250", "150"), CASH), "600.00 USD", "-200.00"),
    "a loss of as much as one account gets": Case(
        VTI, (SALE.replace("250", "150"), "Assets:Cash 200.00 USD", "Assets:Bank"), "400.00 USD", "-200.00"
    ),
    "a gain of a cent": Case(VTI, ("Assets:Broker -1 VTI {} @ 200.01 USD", CASH), "200.01 USD", "0.01"),
    "a fee": Case(VTI, (SALE, FEE, CASH), "995.00 USD", "200.00"),
    "a fee and a loss": Case(VTI, (SALE.replace("250", "150"), FEE, CASH), "595.00 USD", "-200.00"),
    "tax withheld": Case(VTI, (SALE, TAX, CASH), "970.00 USD", "200.00"),
    "a dividend": Case(VTI, (SALE, "Income:Dividends -50.00 USD", CASH), "1050.00 USD", "200.00"),
    "a small coupon": Case(
        NOTE,
        ("Assets:Broker -10 TNOTE {} @ 1000.00 USD", "Income:Interest -20.00 USD", CASH),
        "10020.00 USD",
        "150.00",
    ),
    "a bond at par": Case(NOTE, ("Assets:Broker -10 TNOTE {} @ 1000.00 USD", CASH), "10000.00 USD", "150.00"),
    "a gain of 0 typed": Case(VTI, (SALE, f"{GAINS} 0 USD", CASH), "1000.00 USD", "200.00"),
    "a card": Case(VTI, (SALE, "Liabilities:Card"), "1000.00 USD", "200.00"),
    "its own account": Case(VTI, (SALE, "Assets:Broker"), "1000.00 USD", "200.00"),
    "the cash account beside it": Case(VTI, (SALE, "Assets:Broker:Cash"), "1000.00 USD", "200.00"),
    "an account that has paid for shares": Case(
        VTI.replace("Assets:Cash", "Assets:Schwab"), (SALE, "Assets:Schwab"), "1000.00 USD", "200.00"
    ),
    "an account that a sale has paid into": Case(
        VTI + _entry("2025-06-02", "Sold", "Assets:Broker -1 VTI {} @ 250.00 USD", "Assets:Schwab 250.00 USD", GAINS),
        (SALE, "Assets:Schwab"), "1000.00 USD", "200.00",
    ),
    "two commodities": Case(
        VTI + BND, (SALE, "Assets:Broker -5 BND {} @ 90.00 USD", CASH), "1450.00 USD", "250.00"
    ),
    "a gain and a loss": Case(
        VTI + BND, (SALE, "Assets:Broker -5 BND {} @ 70.00 USD", CASH), "1350.00 USD", "150.00"
    ),
    "a switch": Case(VTI, (SALE, "Assets:Other 11 BND {90.00 USD}", CASH), "10.00 USD", "200.00"),
    "a switch of all of it": Case(VTI, (SALE, "Assets:Other 10 BND {100.00 USD}", CASH), "", "200.00"),
    "sold and bought back": Case(
        VTI,
        ("Assets:Broker -10 VTI {200.00 USD} @ 250.00 USD", "Assets:Broker 10 VTI {250.00 USD}", CASH),
        "",
        "500.00",
    ),
    "the cash typed, and an account that gets nothing": Case(
        VTI, (SALE, "Assets:Cash 1000.00 USD", "Assets:Bank"), "", "200.00"
    ),
    "half of the units moved": Case(
        VTI,
        (
            f"Assets:Broker -10 VTI {{200.00 USD, {BOUGHT}}} @ 250.00 USD",
            f"Assets:Other 5 VTI {{200.00 USD, {BOUGHT}}}",
            CASH,
        ),
        "1250.00 USD",
        "250.00",
    ),
    "a vest and the shares sold for its tax": Case(
        "", (*VEST, "Income:Salary -15000.00 USD", CASH), "6400.00 USD", "400.00"
    ),
    "a vest that an account of any name pays for": Case(
        "", (*VEST, "Income:Other -15000.00 USD", CASH), "6400.00 USD", "400.00"
    ),
    "worthless shares": Case(VTI, ("Assets:Broker -4 VTI {} @ 0 USD", CASH), "", "-800.00"),
    "shares that cost nothing": Case(FREE, (SALE, CASH), "1000.00 USD", "1000.00"),
    "a short bought back": Case(STO, ("Assets:Broker 1 PUT150 {} @ 40.00 USD", CASH), "-40.00 USD", "110.00"),
    "a short bought back at a loss": Case(
        STO, ("Assets:Broker 1 PUT150 {} @ 190.00 USD", CASH), "-190.00 USD", "-40.00"
    ),
    "a short bought back, a fee": Case(
        STO, ("Assets:Broker 1 PUT150 {} @ 40.00 USD", "Expenses:Fees 0.65 USD", CASH), "-40.65 USD", "110.00"
    ),
    "a short that expired": Case(STO, ("Assets:Broker 1 PUT150 {} @ 0 USD", CASH), "", "150.00"),
    "an assignment, the shares at the strike": Case(
        STO, ("Assets:Broker 1 PUT150 {} @ 0 USD", "Assets:Broker 100 AAPL {150.00 USD}", CASH), "-15000.00 USD",
        "150.00",
    ),
    "euros": Case(SAP, ("Assets:Broker -4 SAP {} @ 150.00 EUR", CASH), "600.00 EUR", "200.00"),
    "yen": Case(YEN, ("Assets:Broker -33 TM {} @ 2345.5 JPY", CASH), "77402 JPY", "11401.5"),
    "a coin": Case(
        COIN, ("Assets:Broker -0.12345678 BTC {} @ 91234.56 USD", CASH), "11263.53 USD", "3856.12"
    ),
}  # fmt: skip

#: Entries of the same form that are right, or that nothing says are wrong.
RIGHT: dict[str, tuple[str, tuple[str, ...]]] = {
    "at its cost": (VTI, (SALE.replace("250", "200"), CASH)),
    "at its cost, a fee": (VTI, (SALE.replace("250", "200"), FEE, CASH)),
    "a money market fund": (_buy("1000 VMFXX {1.00 USD}"), ("Assets:Broker -500 VMFXX {} @ 1.00 USD", CASH)),
    "a bill held to par": (_buy("10 TBILL {1000.00 USD}"), ("Assets:Broker -10 TBILL {} @ 1000.00 USD", CASH)),
    "its cost, rounded": (
        _buy("2.190 VFIFX {{100.00 USD}}"), ("Assets:Broker -2.190 VFIFX {} @ 45.6621 USD", CASH),
    ),
    "its cost, rounded to the cent": (
        _buy("100 FUND {12.3456 USD}"), ("Assets:Broker -100 FUND {} @ 12.35 USD", CASH),
    ),
    "its cost, rounded in all": (
        _buy("3 FUND {33.33 USD}"), ("Assets:Broker -3 FUND {} @@ 100.00 USD", CASH),
    ),
    "the gain typed": (VTI, (SALE, f"{GAINS} -200.00 USD", CASH)),
    "the gain typed, a fee taken off": (VTI, (SALE, f"{GAINS} -195.00 USD", CASH)),
    "a small gain typed, a fee taken off that is more": (
        _buy("10 VTI {20.00 USD}"), ("Assets:Broker -1 VTI {} @ 23.00 USD", f"{GAINS} 1.95 USD", CASH),
    ),
    "a large gain typed, a tax taken off": (
        _buy("10 VTI {20.00 USD}"), (SALE, f"{GAINS} -700.00 USD", CASH),
    ),
    "the gain typed in two": (VTI, (SALE, f"{GAINS} -120.00 USD", "Income:Other -80.00 USD", CASH)),
    "the gain typed beside a dividend": (
        VTI, (SALE, f"{GAINS} -200.00 USD", "Income:Dividends -50.00 USD", CASH),
    ),
    "the gain typed in another currency": (VTI, (SALE, f"{GAINS} -160.00 EUR @ 1.25 USD", CASH)),
    "the gain with no amount": (VTI, (SALE, "Assets:Cash 1000.00 USD", GAINS)),
    "the gain in equity": (VTI, (SALE, "Equity:Gains -200.00 USD", CASH)),
    "the gain in equity, with no amount": (VTI, (SALE, "Assets:Cash 1000.00 USD", "Equity:Gains")),
    "a loss in expenses": (VTI, (SALE.replace("250", "150"), "Expenses:Losses 200.00 USD", CASH)),
    "a loss in expenses, with no amount": (
        VTI, (SALE.replace("250", "150"), "Assets:Cash 600.00 USD", "Expenses:Losses"),
    ),
    "a loss that two others bear": (
        VTI, (SALE.replace("250", "150"), "Expenses:Gifts 120.00 USD", "Assets:Receivable:Anna 80.00 USD", CASH),
    ),
    "a gain in the account of losses": (VTI, (SALE, "Assets:Cash 1000.00 USD", "Expenses:Losses")),
    "the discount as interest": (
        NOTE, ("Assets:Broker -10 TNOTE {} @ 1000.00 USD", "Income:Interest -150.00 USD", CASH),
    ),
    "a deferred gain": (VTI, (SALE, "Assets:Cash 1000.00 USD", "Liabilities:DeferredGain")),
    "an unrealized gain taken back": (VTI, (SALE, "Assets:Broker:Unrealized -200.00 USD", CASH)),
    "an unrealized gain taken back, with no amount": (
        VTI, (SALE, "Assets:Cash 995.00 USD", FEE, "Assets:Broker:Mark"),
    ),
    "an unrealized gain taken back, less a fee": (VTI, (SALE, "Assets:Broker:Unrealized -195.00 USD", CASH)),
    "an unrealized gain taken back, less a fee, with no amount": (
        VTI, (SALE, "Assets:Cash 995.00 USD", "Assets:Broker:Unrealized"),
    ),
    "a gain in an account of marks, the short bought back with a dividend": (
        STO,
        ("Assets:Broker 1 PUT150 {} @ 40.00 USD", "Income:Dividends -65.00 USD", "Assets:Cash 25.00 USD",
         "Assets:Broker:Mark"),
    ),
    "a gift": (VTI, (SALE, "Expenses:Gifts")),
    "a gift and what it cost to send": (VTI, (SALE, "Assets:Cash -5.00 USD", "Expenses:Gifts")),
    "a contribution": (VTI, (SALE, "Equity:Partner")),
    "a transfer with a fee": (
        VTI,
        (f"Assets:Broker -10 VTI {{200.00 USD, {BOUGHT}}} @ 250.00 USD",
         f"Assets:Other 10 VTI {{200.00 USD, {BOUGHT}}}", FEE, CASH),
    ),
    "a return of capital at its price": (
        VTI,
        (f"Assets:Broker -10 VTI {{200.00 USD, {BOUGHT}}} @ 10.00 USD",
         f"Assets:Broker 10 VTI {{190.00 USD, {BOUGHT}}}", CASH),
    ),
    "a purchase at a discount": ("", ("Assets:Broker 10 ACME {85.00 USD} @ 100.00 USD", CASH)),
    "a short opened net of its fee": ("", ("Assets:Broker -1 PUT150 {149.35 USD} @ 150.00 USD", CASH)),
    "an assignment, the premium in the shares": (
        STO, ("Assets:Broker 1 PUT150 {} @ 0 USD", "Assets:Broker 100 AAPL {148.50 USD}", CASH),
    ),
    "a gain in an entry of its own": (
        VTI + _entry(DAY, "Gain", "Assets:Cash 200.00 USD", GAINS), (SALE, CASH),
    ),
    "two lots whose gain and loss are the same": (
        TWO, ("Assets:Broker -20 VTI {} @ 210.00 USD", CASH),
    ),
    "no price": (VTI, (SALE.split(" @")[0], CASH)),
}  # fmt: skip

OTHER, NOT_SOLD = "takes something else, keep it, and write", "If nothing was sold, and"
IN_IT = "has the gain in it, the entry is right as it is."

#: Entries that are written, with what they are told: the money of a sale, and when they are right as they are.
WARNED: dict[str, tuple[Case, str]] = {
    "a company": (Case(VTI, (SALE, "Assets:LLC"), "1000.00 USD", "200.00"), NOT_SOLD),
    "a debtor": (Case(VTI, (SALE, "Assets:Receivable:Anna"), "1000.00 USD", "200.00"), NOT_SOLD),
    "a lender": (Case(VTI, (SALE, "Liabilities:Anna"), "1000.00 USD", "200.00"), NOT_SOLD),
    "a company that has paid for shares": (
        Case(VTI.replace("Assets:Cash", "Assets:LLC"), (SALE, "Assets:LLC"), "1000.00 USD", "200.00"), NOT_SOLD,
    ),
    "an account that was handed shares before": (
        Case(
            VTI + _entry("2025-06-02", "Handed", "Assets:Broker -1 VTI {} @ 250.00 USD", "Assets:Schwab"),
            (SALE, "Assets:Schwab"), "1000.00 USD", "200.00",
        ),
        NOT_SOLD,
    ),
    "its cost, rounded over many units": (
        Case(
            _buy("1000 FUND {12.3456 USD}"), ("Assets:Broker -1000 FUND {} @ 12.35 USD", CASH), "12350.00 USD", "4.40"
        ),
        "If the price is only the cost, rounded, the entry is right as it is.",
    ),
    "income of another name": (Case(VTI, (SALE, "Income:Other -50.00 USD", CASH), "1000.00 USD", "200.00"), OTHER),
    "a gain typed far off": (Case(VTI, (SALE, f"{GAINS} -20.00 USD", CASH), "1000.00 USD", "200.00"), OTHER),
    "a gain typed with a plus": (Case(VTI, (SALE, f"{GAINS} 200.00 USD", CASH), "1000.00 USD", "200.00"), OTHER),
    "a coupon that may have the discount in it": (
        Case(
            NOTE,
            ("Assets:Broker -10 TNOTE {} @ 1000.00 USD", "Income:Interest -350.00 USD", CASH),
            "10350.00 USD",
            "150.00",
        ),
        IN_IT,
    ),
    "a coupon that may be less the premium": (
        Case(
            NOTE.replace("985", "1015"),
            ("Assets:Broker -10 TNOTE {} @ 1000.00 USD", "Income:Interest -50.00 USD", CASH),
            "10050.00 USD",
            "-150.00",
        ),
        IN_IT.replace("gain", "loss"),
    ),
    "the fee with no amount": (
        Case(VTI, (SALE, "Assets:Cash 995.00 USD", "Expenses:Fees"), "5.00 USD", "200.00"), "",
    ),
    "the tax with no amount": (
        Case(VTI, (SALE, "Assets:Cash 970.00 USD", "Assets:TaxPaid"), "30.00 USD", "200.00"), "",
    ),
    "an option that went for nothing beside shares": (
        Case(STO, ("Assets:Broker 1 PUT150 {} @ 0 USD", "Assets:Broker 100 AAPL {140.00 USD}", CASH), "-14000.00 USD",
             "150.00"),
        "If its cost is in that of the other units, name the lot with no price instead, and add no income posting",
    ),
}  # fmt: skip


def _ledger(folder: Path, content: str, method: str = "STRICT", options: str = "") -> Path:
    (folder / ".git").mkdir(exist_ok=True)
    ledger = folder / "main.bean"
    opens = OPENS.replace("open Assets:Broker\n", f'open Assets:Broker "{method}"\n')
    ledger.write_text(f'{options}option "operating_currency" "USD"\n{opens}{content}')
    return ledger


def _add(ledger: Path, postings: tuple[str, ...], **options: Any) -> list[str]:
    request = {"date": DAY, "narration": "Sell", "postings": list(postings)}
    return list(adding.answer(ledger, "transaction", request, **options)["warnings"])


def _told(ledger: Path, postings: tuple[str, ...], **options: Any) -> str:
    """How a single add is refused, checking that it is a wrong call and that nothing is written."""
    before = ledger.read_text()
    with pytest.raises(protocol.UsageError) as refused:
        _add(ledger, postings, **options)
    assert refused.value.exit_code == 2
    assert "Nothing was written." in str(refused.value)
    assert ledger.read_text() == before
    return str(refused.value)


def _pasted(said: str, postings: tuple[str, ...]) -> tuple[str, ...]:
    """The entry with the postings that a message prints in place of those it names."""
    form = re.split(r"let a gains leg take the rest: |with a gains leg to balance: ", said)[1]
    form = form.split(" with no amount")[0]
    *written, gains = re.findall(r"'([^']+)'", form)
    named = {(leg.split()[0], leg.split()[2], "-" in leg.split()[1]) for leg in written}
    kept = [
        posting
        for posting in postings
        if len(words := posting.split()) > 1
        and (words[0], words[2], "-" in words[1]) not in named
        and words[0] != gains
    ]
    assert (not kept) or "Keep the other postings." in said or "balance: " in said
    return (*written, *kept, gains)


def _balances(ledger: Path) -> dict[str, Inventory]:
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    balances: dict[str, Inventory] = defaultdict(Inventory)
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is None:
                balances[leg.account].add_position(leg)
    return balances


def _gain(ledger: Path, currency: str) -> Decimal:
    """What `bea report capital-gains` says of the sales of the day."""
    totals = report.answer(ledger, "capital-gains", from_date=DAY)["totals"]
    return Decimal(sum(bucket.get(currency, Decimal(0)) for bucket in totals.values()))


def _books_the_sale(ledger: Path, before: dict[str, Inventory], case: Case, gains: str = GAINS) -> None:
    """Checks the account that was given no amount, the gains account and the report of capital gains."""
    after, currency = _balances(ledger), (case.cash or "0 USD").split()[1]
    blank = next(posting for posting in case.postings if " " not in posting)

    def moved(account: str) -> Decimal:
        now, then = (one[account].get_currency_units(currency).number for one in (after, before))
        return Decimal(now - then)

    assert abs(moved(blank) - Decimal((case.cash or "0").split()[0])) < Decimal("0.005")
    step = Decimal(1) if currency == "JPY" else Decimal("0.01")
    if case.postings[0] != VEST[0]:  # The report lists the sales of what was held before.
        assert abs(_gain(ledger, currency) - Decimal(case.gain)) <= step
    assert abs(-moved(gains) - Decimal(case.gain)) <= step


@pytest.mark.parametrize("case", REFUSED.values(), ids=REFUSED)
def test_the_form_it_prints_books_the_money_and_the_gain(tmp_path: Path, case: Case) -> None:
    ledger = _ledger(tmp_path, case.content)
    before = _balances(ledger)

    said = _told(ledger, case.postings)

    blank = next(posting for posting in case.postings if " " not in posting)
    assert "but no posting takes the" in said
    assert (f"'{blank} {case.cash}'" if case.cash else f"leave out {blank}, which gets nothing") in said
    assert "PROCEEDS" not in said
    pasted = _pasted(said, case.postings)
    assert _add(ledger, pasted) == []
    _books_the_sale(ledger, before, case)


@pytest.mark.parametrize("method", ["FIFO", "LIFO", "HIFO"])
def test_a_sale_across_lots_is_told_of_its_whole_gain(tmp_path: Path, method: str) -> None:
    gain = "560.00" if method == "FIFO" else "400.00"
    case = Case(TWO, ("Assets:Broker -12 VTI {} @ 250.00 USD", CASH), "3000.00 USD", gain)
    ledger = _ledger(tmp_path, case.content, method)
    before = _balances(ledger)

    said = _told(ledger, case.postings)

    assert f"sells VTI for 3000.00 USD that cost {3000 - Decimal(gain):.2f} USD, but no posting takes the gain" in said
    assert _add(ledger, _pasted(said, case.postings)) == []
    _books_the_sale(ledger, before, case)


@pytest.mark.parametrize(
    ("method", "postings", "gain"),
    [
        ("STRICT", ("Assets:Broker -4 VTI @ 250.00 USD", CASH), "200.00"),
        ("STRICT", ("Assets:Broker -12 VTI {} @ 250.00 USD", CASH), "560.00"),
        ("STRICT", ("Assets:Broker -4 VTI {} @ 250.00 USD", CASH), "200.00"),
        ("STRICT", ("Assets:Broker -12 VTI @@ 3000.00 USD", FEE, CASH), "560.00"),
        ("FIFO", ("Assets:Broker -12 VTI @ 250.00 USD", TAX, FEE, CASH), "560.00"),
        ("NONE", ("Assets:Broker -4 VTI {} @ 250.00 USD", CASH), "200.00"),
        ("STRICT", ("Assets:Broker -4 VTI @ 0 USD", CASH), "-800.00"),
    ],
    ids=["a price alone", "{} over lots", "{} for one of two", "a total alone", "a fee and tax", "NONE", "worthless"],
)
def test_the_forms_that_name_a_lot_say_the_amount_of_the_cash(
    tmp_path: Path, method: str, postings: tuple[str, ...], gain: str
) -> None:
    """Pasted as they were, those of a sale with no lot named wrote what is refused here."""
    content = VTI if "-4 VTI @ 2" in postings[0] or method == "NONE" else TWO
    ledger = _ledger(tmp_path, content, method)
    before, units = _balances(ledger), Decimal(postings[0].split()[1])
    kept = sum(
        (Decimal(posting.split()[1]) for posting in postings if " " in posting and "VTI" not in posting), Decimal(0)
    )
    paid = Decimal(0) if "@ 0" in postings[0] else -units * 250 - kept
    with pytest.raises(protocol.EngineError) as refused:
        _add(ledger, postings)
    said = " ".join([str(refused.value), *(refused.value.details or [])])

    assert "PROCEEDS" not in said
    assert (f"'Assets:Cash {paid:.2f} USD'" if paid else "Leave out Assets:Cash, which gets nothing.") in said
    assert _add(ledger, _pasted(said, postings)) == []
    _books_the_sale(ledger, before, Case(content, postings, f"{paid:.2f} USD", gain))


@pytest.mark.parametrize("options", [{}, {"into": True}], ids=["the root file", "--into"])
@pytest.mark.parametrize(("content", "postings"), RIGHT.values(), ids=RIGHT)
def test_what_may_be_right_is_written_with_no_word(
    tmp_path: Path, content: str, postings: tuple[str, ...], options: dict[str, Any]
) -> None:
    ledger = _ledger(tmp_path, content, "FIFO" if content == TWO else "STRICT")
    if options:
        options = {"into": tmp_path / "more.bean"}
        options["into"].write_text("; more\n")
        ledger.write_text(ledger.read_text() + '\ninclude "more.bean"\n')

    assert _add(ledger, postings, **options) == []

    assert '"Sell"' in options.get("into", ledger).read_text()


@pytest.mark.parametrize(("case", "or_right"), WARNED.values(), ids=WARNED)
def test_what_is_less_sure_is_written_and_told(tmp_path: Path, case: Case, or_right: str) -> None:
    ledger = _ledger(tmp_path, case.content)
    before, text = _balances(ledger), ledger.read_text()

    [said] = _add(ledger, case.postings)

    assert '"Sell"' in ledger.read_text()
    assert said.startswith("'Assets:Broker ")
    blank = next(posting for posting in case.postings if " " not in posting)
    assert f"Beancount weighs a {'short' if 'PUT' in said else 'lot'}" in said
    assert f"'{blank} {case.cash}'" in said
    assert or_right in said
    assert or_right or "If " not in said
    ledger.write_text(text)
    if (pasted := _pasted(said, case.postings)) and "If the amount of" not in said:
        assert _add(ledger, pasted) == []
        _books_the_sale(ledger, before, case, pasted[-1])


def test_its_words(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI + STO)

    assert _told(ledger, (CASH, FEE, SALE)) == (
        "--posting 3 'Assets:Broker -4 VTI {} @ 250.00 USD' sells VTI for 1000.00 USD that cost 800.00 USD, but no "
        "posting takes the gain of 200.00 USD: Beancount weighs a lot at its cost, so it filled Assets:Cash, which "
        "was given no amount, with 795.00 USD. At that price, write the amount of Assets:Cash, and let a gains leg "
        "take the rest: 'Assets:Broker -4 VTI {} @ 250.00 USD', 'Assets:Cash 995.00 USD' and 'Income:Gains' with no "
        "amount. Keep the other postings. Nothing was written."
    )
    assert _told(ledger, ("Assets:Broker 1 PUT150 {} @ 0 USD", CASH)) == (
        "--posting 1 'Assets:Broker 1 PUT150 {} @ 0 USD' buys back PUT150 for 0.00 USD that was sold for 150.00 USD, "
        "but no posting takes the gain of 150.00 USD: Beancount weighs a short at what it was sold for, so it filled "
        "Assets:Cash, which was given no amount, with -150.00 USD. At that price, leave out Assets:Cash, which gets "
        "nothing, and let a gains leg take the rest: 'Assets:Broker 1 PUT150 {} @ 0 USD' and 'Income:Gains' with no "
        "amount. Nothing was written."
    )
    assert _add(ledger, (SALE, "Income:Other -50.00 USD", CASH)) == [
        "'Assets:Broker -4 VTI {} @ 250.00 USD' sells VTI for 1000.00 USD that cost 800.00 USD, but Income:Other takes "
        "50.00 USD of the gain of 200.00 USD: Beancount weighs a lot at its cost, so it filled Assets:Cash, which was "
        "given no amount, with 850.00 USD. At that price, write the amount of Assets:Cash, and let a gains leg take "
        "the rest: 'Assets:Broker -4 VTI {} @ 250.00 USD', 'Assets:Cash 1000.00 USD' and 'Income:Other' with no "
        "amount. If Income:Other takes something else, keep it, and write 'Assets:Cash 1050.00 USD' and "
        "'Income:Gains' with no amount."
    ]


@pytest.mark.parametrize("cost", ["{}", "{0.00 USD}"])
def test_a_posting_that_gets_nothing_is_said_to(tmp_path: Path, cost: str) -> None:
    ledger = _ledger(tmp_path, FREE)

    said = _told(ledger, (SALE.replace("{}", cost), CASH))

    assert "sells VTI for 1000.00 USD that cost 0.00 USD" in said
    assert "so it filled Assets:Cash, which was given no amount, with nothing." in said


def test_many_sales_are_counted(tmp_path: Path) -> None:
    names = ("AAA", "BBB", "CCC", "DDD", "EEE")
    ledger = _ledger(tmp_path, "".join(_buy(f"10 {name} {{200.00 USD}}") for name in names))

    said = _told(ledger, (*(SALE.replace("VTI", name) for name in names), CASH))

    assert "'Assets:Broker -4 CCC {} @ 250.00 USD' sells CCC for" in said
    assert "and 2 more postings do the like, but no posting takes the gain of 1000.00 USD" in said
    assert _add(ledger, _pasted(said, (CASH,))) == []


def test_the_amount_is_exact_beside_one_that_is_written_shorter(tmp_path: Path) -> None:
    """Beancount rounds what it fills in to one decimal place there, and that and the gain would be two cents short."""
    ledger = _ledger(tmp_path, VTI.replace("200.00", "200.03"))

    said = _told(ledger, (SALE, "Income:Dividends -50.5 USD", CASH))

    assert "no posting takes the gain of 199.88 USD" in said
    assert "with 850.60 USD." in said
    assert "'Assets:Cash 1050.50 USD'" in said


def test_the_amount_is_as_fine_as_the_others(tmp_path: Path) -> None:
    ledger, postings = _ledger(tmp_path, VTI), (SALE, "Income:Dividends -50.125 USD", CASH)

    said = _told(ledger, postings)

    assert "'Assets:Cash 1050.125 USD'" in said
    assert _add(ledger, _pasted(said, postings)) == []
    assert _balances(ledger)[GAINS].get_currency_units("USD").number == -200


def test_an_income_posting_of_0_takes_the_gain(tmp_path: Path) -> None:
    said = _told(_ledger(tmp_path, VTI), (SALE, "Income:Other 0 USD", CASH))

    assert "'Assets:Cash 1000.00 USD' and 'Income:Other' with no amount. Nothing was written." in said


def test_other_income_beside_a_sale_that_names_no_lot_leaves_the_proceeds_open(tmp_path: Path) -> None:
    """It may be the gain, so what the bank gets is not known."""
    sale = SALE.replace(" {}", "")

    said = _told(_ledger(tmp_path, VTI), (sale, "Income:Other -50.00 USD", CASH))

    assert "'Assets:Cash PROCEEDS USD'" in said


def test_a_part_that_goes_on_is_named_apart(tmp_path: Path) -> None:
    """With one price for both, the report of capital gains would take the units that were moved for sold."""
    lot = f"VTI {{200.00 USD, {BOUGHT}}}"
    ledger = _ledger(tmp_path, VTI)

    said = _told(ledger, (f"Assets:Broker -10 {lot} @@ 2500.00 USD", f"Assets:Other 4 {lot}", CASH))

    legs = f"'Assets:Broker -6 {lot} @@ 1500.00 USD', 'Assets:Broker -4 {lot}', 'Assets:Cash 1500.00 USD'"
    assert f"{legs} and 'Income:Gains' with no amount. Keep the other postings." in said


def test_two_currencies_have_an_amount_each(tmp_path: Path) -> None:
    ledger, postings = _ledger(tmp_path, VTI + SAP), (SALE, "Assets:Broker -4 SAP {} @ 150.00 EUR", CASH)
    before = _balances(ledger)

    said = _told(ledger, postings)

    assert "no posting takes the gain of 200.00 USD and 200.00 EUR" in said
    assert _add(ledger, _pasted(said, postings)) == []
    after = _balances(ledger)[CASH] + -before[CASH]
    assert {(str(one.units.number.normalize()), one.units.currency) for one in after} == {
        ("1E+3", "USD"),
        ("6E+2", "EUR"),
    }
    assert _gain(ledger, "USD") == _gain(ledger, "EUR") == 200


def test_a_move_to_an_account_that_holds_the_units_has_its_form(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI + _buy("1 VTI {210.00 USD}", at="Assets:VTI"))

    said = _told(ledger, (SALE, "Assets:VTI"))

    move = f"'Assets:Broker -4 VTI {{200.00 USD, {BOUGHT}}}' and 'Assets:VTI 4 VTI {{200.00 USD, {BOUGHT}}}'"
    assert f"For a transfer to Assets:VTI instead, name the lot in both postings: {move}." in said
    assert _add(ledger, tuple(re.findall(r"'([^']+)'", move))) == []


# The account that takes the gain.


@pytest.mark.parametrize(
    ("opens", "form"),
    [
        (("Income:Investments", "Income:Interest"), "'Income:Investments' with no amount"),
        (("Income:Interest", "Equity:RealizedGains"), "'Equity:RealizedGains' with no amount"),
        (("Income:Interest",), "an income account such as 'Income:Gains' with no amount"),
    ],
    ids=["by its name", "in equity", "none"],
)
def test_the_account_of_the_gain_is_that_of_the_ledger(tmp_path: Path, opens: tuple[str, ...], form: str) -> None:
    ledger = _ledger(tmp_path, VTI)
    text = (
        ledger.read_text().replace("2020-01-01 open Income:Gains\n", "").replace("2020-01-01 open Equity:Gains\n", "")
    )
    ledger.write_text(text + "".join(f"\n2020-01-01 open {name}\n" for name in opens if f"open {name}\n" not in text))

    assert f"{form}. Nothing was written." in _told(ledger, (SALE, CASH))


@pytest.mark.parametrize("held", ["Assets:Broker", "Assets:Other"])
def test_the_last_sale_says_where_gains_go(tmp_path: Path, held: str) -> None:
    prior = (f"{held} -1 BND {{}} @ 90.00 USD", "Income:Dividends -3.00 USD", "Assets:Cash 93.00 USD", "Income:Other")
    content = (
        VTI
        + _buy("10 BND {80.00 USD}", at=held)
        + _entry("2025-06-02", "Sold before", *prior)
        + _entry("2025-07-01", "A claim settled", "Assets:Cash 9.00 USD", GAINS)
        + _entry("2026-04-01", "Sold after", prior[0], "Assets:Cash 90.00 USD", GAINS)
    )

    said = _told(_ledger(tmp_path, content), (SALE, CASH))

    assert "and 'Income:Other' with no amount. Nothing was written." in said


def test_an_account_typed_for_something_else_is_not_named_again(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI)
    ledger.write_text(ledger.read_text().replace("2020-01-01 open Equity:Gains\n", ""))

    [said] = _add(ledger, (SALE, f"{GAINS} -20.00 USD", CASH))

    assert said.endswith("write 'Assets:Cash 1020.00 USD' and another income account with no amount.")


def test_other_root_names(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI, options='option "name_income" "Ertrag"\noption "name_assets" "Vermoegen"\n')
    ledger.write_text(ledger.read_text().replace("Income:", "Ertrag:").replace("Assets:", "Vermoegen:"))
    sale, cash = SALE.replace("Assets:", "Vermoegen:"), "Vermoegen:Cash"

    assert "'Vermoegen:Cash 1000.00 USD' and 'Ertrag:Gains' with no amount" in _told(ledger, (sale, cash))
    assert _add(ledger, (sale, cash, "Ertrag:Gains -200.00 USD")) == []


PLUGIN = '''from beancount.core.amount import Amount
from beancount.core.data import Posting, Transaction

__plugins__ = ("gains",)


def gains(entries, options):
    """Books the gain of each sale that has no posting for it, in the sale or in an entry beside it."""
    booked = []
    for entry in entries:
        legs = getattr(entry, "postings", None) or []
        sold = [leg for leg in legs if leg.cost and leg.price and leg.units.number < 0]
        gain = sum(leg.units.number * (leg.price.number - leg.cost.number) for leg in sold)
        if gain and not any(leg.account.startswith("Income") for leg in entry.postings):
            took = [
                Posting("Assets:Cash", Amount(-gain, "USD"), None, None, None, {}),
                Posting("Income:Gains", Amount(gain, "USD"), None, None, None, {}),
            ]
            if BESIDE:
                booked.append(Transaction({"filename": "<gains>", "lineno": 0}, *entry[1:-1], took))
            else:
                entry = entry._replace(postings=[*entry.postings, *took])
        booked.append(entry)
    return booked, []
'''


@pytest.mark.parametrize("beside", [False, True], ids=["in the entry", "in one beside it"])
def test_a_gain_that_a_plugin_books_is_there(tmp_path: Path, beside: bool) -> None:
    name = f"books_gains_{'beside' if beside else 'within'}"
    (tmp_path / f"{name}.py").write_text(PLUGIN.replace("BESIDE", str(beside)))
    ledger = _ledger(tmp_path, VTI, options=f'option "insert_pythonpath" "TRUE"\nplugin "{name}"\n')

    assert _add(ledger, (SALE, CASH)) == []

    assert _balances(ledger)[GAINS].get_currency_units("USD").number == -200


# The cash typed, and the income posting forgotten.


@pytest.mark.parametrize(
    ("content", "postings", "over", "said"),
    [
        (
            VTI, (SALE, "Assets:Cash 1000.00 USD"), "200.00",
            "The 200.00 USD left over are the gain at the typed price: Beancount weighs a lot at its cost, 800.00 USD, "
            "not at the 1000.00 USD it was sold for. Keep the other postings and add 'Income:Gains' with no amount, "
            "which takes it.",
        ),
        (
            VTI, (SALE.replace("250", "150"), "Assets:Cash 595.00 USD", FEE), "-200.00",
            "The 200.00 USD missing are the loss at the typed price: Beancount weighs a lot at its cost, 800.00 USD, "
            "not at the 600.00 USD it was sold for. Keep the other postings and add 'Income:Gains' with no amount, "
            "which takes it.",
        ),
        (
            STO, ("Assets:Broker 1 PUT150 {} @ 40.00 USD", "Assets:Cash -40.00 USD"), "110.00",
            "The 110.00 USD left over are the gain at the typed price: Beancount weighs a short at what it was sold "
            "for, 150.00 USD, not at the 40.00 USD it was bought back for. Keep the other postings and add "
            "'Income:Gains' with no amount, which takes it.",
        ),
        (
            _buy("100 FUND {10.00 USD}"), ("Assets:Broker -100 FUND {} @ 12.35 USD", "Assets:Cash 1234.56 USD"),
            "234.56",
            "The 234.56 USD left over are the gain at the typed price: Beancount weighs a lot at its cost, 1000.00 "
            "USD, not at the 1235.00 USD it was sold for. Keep the other postings and add 'Income:Gains' with no "
            "amount, which takes it.",
        ),
        (
            VTI, (SALE, "Assets:Cash 1000.00 USD", f"{GAINS} 0 USD"), "200.00",
            "The 200.00 USD left over are the gain at the typed price: Beancount weighs a lot at its cost, 800.00 USD, "
            "not at the 1000.00 USD it was sold for. Keep the other postings and give 'Income:Gains' no amount, which "
            "takes it.",
        ),
    ],
    ids=["a gain", "a loss and a fee", "a short", "a rounded price", "a gain of 0"],
)  # fmt: skip
def test_the_gain_left_over_is_named(
    tmp_path: Path, content: str, postings: tuple[str, ...], over: str, said: str
) -> None:
    ledger = _ledger(tmp_path, content)

    with pytest.raises(protocol.EngineError) as refused:
        _add(ledger, postings)

    assert refused.value.details == [f"Proposed append (not written): Transaction does not balance: ({over} USD)", said]
    right = (*(posting for posting in postings if not posting.startswith(GAINS)), GAINS)
    assert _add(ledger, right) == []
    assert -_balances(ledger)[GAINS].get_currency_units("USD").number == Decimal(over)


@pytest.mark.parametrize(
    ("content", "postings"),
    [
        (VTI, (SALE, "Assets:Cash 1010.00 USD")),
        (VTI, (SALE, "Assets:Cash 900.00 USD")),
        (VTI, (SALE, "Assets:Cash 600.00 USD")),
        (VTI, (SALE.split(" @")[0], "Assets:Cash 1000.00 USD")),
        (VTI, (SALE, "Assets:Cash 1000.00 USD", f"{GAINS} -100.00 USD")),
        (
            VTI,
            ("Assets:Broker 9 VTI {230.00 USD}", "Assets:Cash -2070.00 USD", SALE, "Assets:Cash 1000.00 USD"),
        ),
        (
            VTI + SAP,
            (SALE, "Assets:Broker -4 SAP {} @ 150.00 EUR", "Assets:Cash 1000.00 USD", "Assets:Cash 600.00 EUR"),
        ),
    ],
    ids=[
        "10 more",
        "100 less",
        "the other way",
        "no price",
        "a gain typed wrong",
        "beside a purchase",
        "two currencies",
    ],
)
def test_a_typing_error_in_the_cash_keeps_its_words(tmp_path: Path, content: str, postings: tuple[str, ...]) -> None:
    ledger = _ledger(tmp_path, content)

    with pytest.raises(protocol.EngineError) as refused:
        _add(ledger, postings)

    said = " ".join([str(refused.value), *(refused.value.details or [])])
    assert "does not balance" in said
    assert "at the typed price" not in said


# Every way to write.


def _row(*postings: str, date: str = DAY, title: str = "Sell") -> dict[str, Any]:
    legs = [dict(zip(("account", "amount"), posting.split(" ", 1), strict=False)) for posting in postings]
    return {"date": date, "narration": title, "postings": legs}


ROWS = [
    _row("Expenses:Fees 5.00 USD", CASH, title="Food"),
    _row(SALE, CASH),
    _row("Assets:Broker -10 VTI {} @ 250.00 USD", "Assets:Cash 2500.00 USD", GAINS, date="2026-03-05", title="All"),
    _row("Assets:Broker -5 BND {} @ 90.00 USD", "Assets:LLC", title="Company"),
]


def test_a_batch_names_the_row_and_the_posting(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI + BND)
    before = ledger.read_text()

    with pytest.raises(protocol.EngineError) as refused:
        adding.answer(ledger, "transactions", {"rows": ROWS, "partial": False})

    assert refused.value.details is not None
    [said] = refused.value.details
    assert said.startswith("Row 2, postings.0: 'Assets:Broker -4 VTI {} @ 250.00 USD' sells VTI for 1000.00 USD")
    assert ledger.read_text() == before


def test_partial_writes_the_other_rows(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI + BND)

    with pytest.raises(protocol.EngineError) as refused:
        adding.answer(ledger, "transactions", {"rows": ROWS[:2] + ROWS[3:], "partial": True})

    assert refused.value.result is not None and refused.value.result["written_rows"] == [0, 2]
    [said] = refused.value.details or []
    assert said.startswith("Row 2, postings.0: ")
    [warning] = refused.value.ledger_errors
    assert warning.startswith("Row 3: 'Assets:Broker -5 BND {} @ 90.00 USD' sells BND for 450.00 USD")
    assert '"Sell"' not in ledger.read_text()


def test_a_row_that_sells_what_the_refused_one_leaves_is_written(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI)
    left = _row(
        "Assets:Broker -6 VTI {} @ 250.00 USD", "Assets:Cash 1500.00 USD", GAINS, date="2026-03-05", title="Rest"
    )

    with pytest.raises(protocol.EngineError) as refused:
        adding.answer(ledger, "transactions", {"rows": [ROWS[1], left], "partial": True})

    assert refused.value.result is not None and refused.value.result["written_rows"] == [1]
    assert len(refused.value.details or []) == 1


def test_the_gain_of_another_sale_of_the_day_is_not_this_ones(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI + _entry(DAY, "Sell", SALE, "Assets:Cash 1000.00 USD", GAINS))

    assert "'Assets:Cash 1000.00 USD' and 'Income:Gains' with no amount." in _told(ledger, (SALE, CASH))


def test_a_row_that_fails_without_the_refused_one_says_so(tmp_path: Path) -> None:
    """Without the first row, both lots are there for the second."""
    ledger = _ledger(tmp_path, TWO)
    first = _row("Assets:Broker -10 VTI {200.00 USD} @ 250.00 USD", CASH)
    second = _row("Assets:Broker -5 VTI {} @ 250.00 USD", "Assets:Cash 1250.00 USD", GAINS, date="2026-03-05")

    with pytest.raises(protocol.EngineError) as refused:
        adding.answer(ledger, "transactions", {"rows": [first, second], "partial": True})

    said, then = refused.value.details or []
    assert "no posting takes the gain of 500.00 USD" in said
    assert then.startswith("Row 2 may fail only because of row 1.")


@pytest.mark.parametrize("cost", ["{}", "{0.00 USD}"])
def test_a_batch_of_sales_that_cost_nothing_is_told_the_same(tmp_path: Path, cost: str) -> None:
    """The amount left to fill is 0 there, which is refused before the ledger is read."""
    ledger = _ledger(tmp_path, FREE)

    with pytest.raises(protocol.EngineError) as refused:
        rows = [_row(SALE.replace("{}", cost), CASH)]
        adding.answer(ledger, "transactions", {"rows": rows, "partial": False})

    said = " ".join(refused.value.details or [])
    assert "'Assets:Cash 1000.00 USD' and 'Income:Gains' with no amount." in said
    assert "zero-net" not in said


def test_raw_text_is_refused_and_told_the_same(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI)
    before = ledger.read_text()

    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(ledger, _entry(DAY, "Sell", SALE, CASH))
    assert "'Assets:Cash 1000.00 USD' and 'Income:Gains' with no amount." in str(refused.value)
    assert ledger.read_text() == before

    done = appending.answer(ledger, _entry(DAY, "Sell", SALE, "Assets:LLC"))
    [warning] = done["warnings"]
    assert "'Assets:LLC 1000.00 USD' and 'Income:Gains' with no amount." in warning


@pytest.mark.parametrize("apply", [False, True], ids=["a preview", "--apply"])
def test_an_import_warns_and_does_not_refuse(tmp_path: Path, apply: bool) -> None:
    ledger = _ledger(tmp_path, VTI)
    before = ledger.read_text()
    (tmp_path / "importer.py").write_text(IMPORTER.replace("Assets:RH", "Assets:Broker"))
    (tmp_path / "day.trade").write_text(_entry(DAY, "Sell", SALE, CASH))
    args = ["--file", str(ledger), "--json", "--no-input", "import", str(tmp_path / "day.trade")]

    result = CliRunner().invoke(
        app, [*args, "--config", str(tmp_path / "importer.py"), *(["--apply"] if apply else [])]
    )

    assert result.exit_code == 0, result.output
    data = json.loads(result.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == ["new"]
    [warning] = [text for text in data["validation_warnings"] if "no posting takes" in text]
    assert warning.startswith(f"Row 1: {shlex.quote(SALE)} sells VTI for 1000.00 USD that cost 800.00 USD")
    assert "'Assets:Cash 1000.00 USD' and 'Income:Gains' with no amount." in warning
    assert (ledger.read_text() == before) is not apply


def test_an_import_is_told_of_one_thing_an_entry(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI + STO)
    (tmp_path / "importer.py").write_text(IMPORTER.replace("Assets:RH", "Assets:Broker"))
    (tmp_path / "day.trade").write_text(_entry(DAY, "Sell", SALE, "Assets:Broker 1 PUT150 @ 40.00 USD", CASH))
    args = ["--file", str(ledger), "--json", "--no-input", "import", str(tmp_path / "day.trade")]

    result = CliRunner().invoke(app, [*args, "--config", str(tmp_path / "importer.py")])

    assert result.exit_code == 0, result.output
    [warning] = json.loads(result.stdout)["data"]["validation_warnings"]
    assert "'Assets:Broker 1 PUT150 @ 40.00 USD' buys back PUT150 that Assets:Broker is short of" in warning


def test_an_update_and_a_check_are_answered_as_before(tmp_path: Path) -> None:
    """An entry that is in the ledger may be right for a reason that it does not say."""
    ledger = _ledger(tmp_path, VTI + _entry(DAY, "Sell", SALE, CASH))
    number = next(n for n, text in enumerate(ledger.read_text().splitlines(), 1) if '"Sell"' in text)

    done = updating.answer(ledger, "transaction", {"id": f"{ledger}:{number}", "narration": "Sold"}, apply=True)

    assert not done.get("warnings")
    assert _add(ledger, ("Expenses:Fees 5.00 USD", CASH)) == []


def test_the_command_line(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI)
    args = ["--file", str(ledger), "add", "transaction", "Sell", "--date", DAY]

    refused = _bea(tmp_path, *args, "--posting", SALE, "--posting", CASH)
    assert (refused.returncode, refused.stdout) == (2, "")
    assert "Error: --posting 1 'Assets:Broker -4 VTI {} @ 250.00 USD' sells VTI" in refused.stderr

    pasted = _pasted(refused.stderr, (SALE, CASH))
    written = _bea(tmp_path, *args, *(part for posting in pasted for part in ("--posting", posting)))
    assert (written.returncode, written.stderr) == (0, "")
    assert _balances(ledger)[GAINS].get_currency_units("USD").number == -200


def test_a_move_that_names_no_lot_is_told_first(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, VTI + BND)

    said = _told(ledger, (SALE, "Assets:Broker -5 BND", "Assets:Other 5 BND", CASH))

    assert "Assets:Broker -5 BND" in said.split(".")[0]
    assert "no posting takes" not in said


def test_shares_that_vest_beside_the_sale_may_be_the_ones_sold(tmp_path: Path) -> None:
    """`{}` takes the older lot, so what is wrong may be the lot, and not only the cash."""
    vest = ("Assets:Broker 100 ACME {150.00 USD}", "Income:Salary -15000.00 USD")
    ledger = _ledger(tmp_path, _buy("50 ACME {140.00 USD}"))
    sale = "Assets:Broker -40 ACME {} @ 150.00 USD"

    with pytest.raises(protocol.UsageError) as refused:
        _add(ledger, (*vest, sale, CASH))

    said = " ".join([str(refused.value), *(refused.value.details or [])])
    assert "no posting takes the gain of 400.00 USD" in said
    own = "he 40 ACME are from the 100 ACME this transaction brings in"
    assert own in said
    assert "At that price" not in said
    assert f"-p 'Assets:Broker -40 ACME {{150.00 USD, {DAY}}} @ 150.00 USD' -p Assets:Cash" in said

    # A sale beside a purchase is most often of older units.
    assert "this transaction brings in" not in _told(ledger, (vest[0], sale, CASH))

    [warning] = _add(ledger, (*vest, sale, "Assets:LLC"))
    assert own in warning
    assert "no posting takes" not in warning


def test_a_copy_that_a_plugin_makes_is_not_told_again(tmp_path: Path) -> None:
    (tmp_path / "copies_sales.py").write_text(
        '__plugins__ = ("copies",)\n\n\ndef copies(entries, options):\n'
        '    return [*entries, *(entry for entry in entries if getattr(entry, "narration", "") == "Sell")], []\n'
    )
    ledger = _ledger(tmp_path, VTI, options='option "insert_pythonpath" "TRUE"\nplugin "copies_sales"\n')

    [said] = _add(ledger, (SALE, "Assets:LLC"))

    assert said.count("no posting takes the gain") == 1


@pytest.mark.parametrize(
    ("postings", "answer"),
    [
        (
            (SALE, "Assets:Broker -5 BND @ 90.00 USD", CASH),
            "sells BND that Assets:Broker holds at cost for a price alone",
        ),
        ((SALE, "Assets:Broker -5 BND {70.00 USD} @ 90.00 USD", CASH), "No position matches -5 BND {70.00 USD}"),
        ((SALE, "Assets:Checking"), "Assets:Checking"),
    ],
    ids=["a posting with no cost", "units that are not there", "an account that is not open"],
)
def test_what_is_told_of_something_else_is_not_told_of_its_gain(
    tmp_path: Path, postings: tuple[str, ...], answer: str
) -> None:
    """One entry has one answer."""
    ledger = _ledger(tmp_path, VTI + BND)

    with pytest.raises(protocol.EngineError) as refused:
        _add(ledger, postings)

    said = " ".join([str(refused.value), *(refused.value.details or [])])
    assert answer in said
    assert "no posting takes" not in said
    if "@ 90.00 USD" in postings[1] and "{" not in postings[1]:
        assert "'Assets:Cash 1450.00 USD'" in said


def test_a_dividend_is_not_where_the_gain_of_a_short_goes(tmp_path: Path) -> None:
    said = _told(_ledger(tmp_path, STO), ("Assets:Broker 1 PUT150 @ 40.00 USD", "Income:Dividends -5.00 USD", CASH))

    assert "'Assets:Cash -35.00 USD' and 'Income:Gains' with no amount." in said


def test_a_refusal_says_what_kind_it_is() -> None:
    def leg(**kinds: bool) -> uncosted_legs.UncostedLeg:
        return uncosted_legs.UncostedLeg("Assets:Broker -4 VTI", "sells", "hint", 1, "main.bean", 3, True, **kinds)

    assert "A sale has no posting for its gain or loss" in str(uncosted_legs.UncostedLegRejected([leg(gain=True)]))
    both = str(uncosted_legs.UncostedLegRejected([leg(gain=True), leg()]))
    assert "does not name its lot or cost, or has no posting for its gain or loss" in both


@pytest.mark.parametrize(
    ("account", "words", "named"),
    [
        ("Assets:TaxableCash", untaken_gains._CASH, True),
        ("Assets:Broker:cash", untaken_gains._CASH, True),
        ("Assets:Encashment", untaken_gains._CASH, False),
        ("Income:US:BondInterest", uncosted_covers.NO_GAINS, True),
        ("Income:Rental", uncosted_covers.NO_GAINS, True),
        ("Income:Trading", uncosted_covers.NO_GAINS, False),
        ("Income:Current", uncosted_covers.NO_GAINS, False),
        ("Dividends:Other", uncosted_covers.NO_GAINS, False),
    ],
)
def test_a_name_is_read_by_its_words(account: str, words: re.Pattern[str], named: bool) -> None:
    assert uncosted_covers.is_named(account, words) is named

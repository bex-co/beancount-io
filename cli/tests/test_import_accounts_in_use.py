"""Money that moves between accounts in use makes none of them an old one (w1/755).

`bea_engine.replaced` keeps the rows of a card that was replaced out of the new card's import (w1/751). It took each
account that a transfer left empty, and each one that gave another its first money, for such a card. So PayPal's
`Payment to Etsy` was held as "the amount that left Assets:Checking", and `--duplicates skip`, which the deposit beside
it needs, dropped 30.00 of spending with exit 0.

A ledger in which no account was replaced has to import as it does with that module switched off. The last part of this
file has the other side: the ledgers in which one was.
"""

from __future__ import annotations

import random
import re
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest

from bea_engine import importing, replaced
from tests.test_import_replaced_account import (
    BLOCKED,
    BOOKS,
    CARD,
    CLOSE,
    FEBRUARY,
    FIRST,
    HELD,
    JANUARY,
    LAST,
    NEW,
    NEW_ROWS,
    Book,
    bought,
    entry,
    moved,
)
from tests.test_import_replaced_account import LEDGER as CARDS
from tests.test_import_replaced_account import book as book

CHECKING, PAYPAL, STRIPE = "Assets:Checking", "Assets:PayPal", "Assets:Stripe"
SAVINGS, VISA, OTHER = "Assets:Savings", "Liabilities:Visa", "Expenses:Uncategorized"
HEAD = f'option "operating_currency" "USD"\n2026-01-01 open {OTHER}\n'
#: What the text of a row says of its other side.
RULES = {
    "bank deposit": CHECKING,
    "stripe payout": CHECKING,
    "payout returned": CHECKING,
    "from savings": SAVINGS,
    "to savings": SAVINGS,
    "savings plan": SAVINGS,
    "to checking": CHECKING,
    "from checking": CHECKING,
    "paypal inst xfer": PAYPAL,
    "stripe transfer": STRIPE,
    "stripe return": STRIPE,
    "visa payment": VISA,
}


def set_up(book: Book, *accounts: str, opened: str = "2026-01-01", rules: dict[str, str] = RULES) -> None:
    book.write(HEAD + "".join(f"{opened} open {account} USD\n" for account in accounts))
    lines = (f'[[rule]]\nmatch = "^{text}$"\naccount = "{account}"\n' for text, account in rules.items())
    (book.folder / "rules.toml").write_text("\n".join(lines))


@contextmanager
def switched_off() -> Iterator[None]:
    """The import as it is when no account is looked at but the one it goes to."""
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(replaced, "may_apply", lambda *_: False)
        yield


def preview(book: Book, account: str, rows: Sequence[str], duplicates: str = "review", apply: bool = False) -> Any:
    header = "Date,Description,Amount" + (",Ref" if rows[0].count(",") == 3 else "")
    source = book.export(*rows, name=f"{account.split(':')[1].lower()}.csv", header=header)
    return importing.answer(
        book.ledger,
        book.folder / source,
        csv_mapping="date=Date,narration=Description,amount=Amount" + (",id=Ref" if "Ref" in header else ""),
        csv_account=account,
        rules_file=book.folder / "rules.toml",
        duplicates=duplicates,
        apply=apply,
    )


def shown(data: dict[str, Any]) -> tuple[list[tuple[Any, ...]], list[str]]:
    """All that an import says of its rows, and its notes."""
    return [(row["status"], row["reason"], row["date"], row["entry"]) for row in data["rows"]], data["notes"]


#: What w1/753 says of a fee that two accounts are charged on one day, in the reason of its row or in a note.
SAME_FEE = re.compile(
    r" ?(Rows? [\d, ]+ (is|are) new[.,]|The entry )[^)]*?\.bean:\d+.*? on \S+ .*"
    r"(close \S+ before the import\.|or delete what was written for this one\.|once (it is|they are) written\.)"
)


def without_fees(data: dict[str, Any]) -> dict[str, Any]:
    reasons = [row["reason"] and SAME_FEE.sub("", row["reason"]) for row in data["rows"]]
    rows = [{**row, "reason": reason} for row, reason in zip(data["rows"], reasons, strict=True)]
    return {**data, "rows": rows, "notes": [note for note in data["notes"] if not SAME_FEE.fullmatch(note)]}


def as_switched_off(
    book: Book, account: str, rows: Sequence[str], duplicates: str = "review", fees: bool = False
) -> dict[str, Any]:
    data: dict[str, Any] = preview(book, account, rows, duplicates)
    if fees:
        data = without_fees(data)
    with switched_off():
        assert shown(data) == shown(preview(book, account, rows, duplicates))
    return data


def obey(book: Book, data: dict[str, Any]) -> bool:
    """Run every `add open` that the rows print, and re-date the opens that they name. False when there is none."""
    text = before = book.ledger.read_text()
    for reason in (row["reason"] for row in data["rows"] if row["status"] == BLOCKED):
        for account, day in re.findall(r"add open --account (\S+) --date (\S+) -c USD", reason):
            if f" open {account} USD" not in text:
                text += f"{day} open {account} USD\n"
        if late := re.search(r"Account '(\S+)' opens .* Re-date that open to (\S+) or earlier", reason):
            text = re.sub(rf"\S+ open {late[1]} USD", f"{late[2]} open {late[1]} USD", text)
    book.ledger.write_text(text)
    return text != before


def take_in(book: Book, account: str, rows: Sequence[str], fees: bool = False) -> None:
    """Import a file as its owner does: what the rows print first, and `skip` when a transfer is in already."""
    data = as_switched_off(book, account, rows, fees=fees)
    while any(row["status"] == BLOCKED for row in data["rows"]):
        assert obey(book, data), shown(data)
        data = as_switched_off(book, account, rows, fees=fees)
    assert {row["status"] for row in data["rows"]} <= {"new", "duplicate", HELD}
    preview(book, account, rows, "skip", apply=True)


def total(rows: Sequence[str]) -> Decimal:
    return sum((Decimal(row.split(",")[2]) for row in rows), Decimal(0))


# --- money passed on, on the day it came


WEEKS = [date(2026, 1, 7) + timedelta(7 * week) for week in range(9)]
#: Two accounts, the rows of each, and what is held of the second one's: the sides of transfers that are in already.
MONEY: dict[str, tuple[str, list[str], str, list[str], int]] = {
    "a purchase that the bank pays for": (
        CHECKING,
        ["2026-01-02,OWNER DEPOSIT,500.00", "2026-01-06,PAYPAL INST XFER,-30.00", "2026-01-21,PAYPAL INST XFER,-12.99"],
        PAYPAL,
        [
            "2026-01-05,BANK DEPOSIT,30.00",
            "2026-01-05,PAYMENT TO ETSY,-30.00",
            "2026-01-20,BANK DEPOSIT,12.99",
            "2026-01-20,PAYMENT TO CANVA,-12.99",
        ],
        2,
    ),
    "a purchase that the bank pays for, and a fee that both charge": (
        CHECKING,
        ["2026-01-27,PAYPAL INST XFER,-15.10", "2026-01-27,MONTHLY FEE,-5.00"],
        PAYPAL,
        ["2026-01-26,BANK DEPOSIT,15.10", "2026-01-26,PAYMENT TO ETSY,-15.10", "2026-01-27,MONTHLY FEE,-5.00"],
        1,
    ),
    "one sum put by from two accounts, and a fee that both charge": (
        PAYPAL,
        ["2026-01-04,TO SAVINGS,-50.00", "2026-01-27,MONTHLY FEE,-5.00"],
        CHECKING,
        ["2026-01-04,SAVINGS PLAN,-50.00", "2026-01-27,MONTHLY FEE,-5.00"],
        0,
    ),
    "a payout that the owner draws": (
        STRIPE,
        ["2026-02-03,ORDER 1004,193.90", "2026-02-05,STRIPE PAYOUT,-193.90"],
        CHECKING,
        ["2026-02-02,OWNER DEPOSIT,20.00", "2026-02-06,STRIPE TRANSFER,193.90", "2026-02-06,OWNER DRAW,-193.90"],
        1,
    ),
    "a payout of one order, drawn beside an invoice of its sum": (
        STRIPE,
        ["2026-02-05,ORDER 1004,45.00", "2026-02-05,STRIPE PAYOUT,-45.00"],
        CHECKING,
        ["2026-02-05,STRIPE TRANSFER,45.00", "2026-02-05,INVOICE 12,45.00", "2026-02-05,OWNER DRAW,-45.00"],
        1,
    ),
    "a payout that goes to savings": (
        STRIPE,
        ["2026-02-03,ORDER 1004,193.90", "2026-02-05,STRIPE PAYOUT,-193.90"],
        CHECKING,
        ["2026-02-02,OWNER DEPOSIT,20.00", "2026-02-05,STRIPE TRANSFER,193.90", "2026-02-05,TO SAVINGS,-193.90"],
        1,
    ),
    "a payout that pays the card": (
        STRIPE,
        ["2026-02-03,ORDER 1004,193.90", "2026-02-05,STRIPE PAYOUT,-193.90"],
        CHECKING,
        ["2026-02-02,OWNER DEPOSIT,20.00", "2026-02-05,VISA PAYMENT,-193.90", "2026-02-06,STRIPE TRANSFER,193.90"],
        1,
    ),
    "a payout that fails and comes back": (
        STRIPE,
        [
            "2026-01-05,ORDER 1001,48.25",
            "2026-01-07,STRIPE PAYOUT,-48.25",
            "2026-01-08,PAYOUT RETURNED,48.25",
            "2026-01-14,STRIPE PAYOUT,-48.25",
        ],
        CHECKING,
        [
            "2026-01-02,OWNER DEPOSIT,20.00",
            "2026-01-08,STRIPE TRANSFER,48.25",
            "2026-01-08,STRIPE RETURN,-48.25",
            "2026-01-15,STRIPE TRANSFER,48.25",
            "2026-01-15,OWNER DRAW,-48.25",
        ],
        3,
    ),
    "a payout each week, drawn on its day": (
        STRIPE,
        [
            row
            for week, day in enumerate(WEEKS)
            for row in (
                f"{day - timedelta(2)},ORDER {week},{week + 40}.25",
                f"{day},STRIPE PAYOUT,-{week + 40}.25",
            )
        ],
        CHECKING,
        [
            row
            for week, day in enumerate(WEEKS)
            for row in (f"{day},STRIPE TRANSFER,{week + 40}.25", f"{day},OWNER DRAW,-{week + 40}.25")
        ],
        9,
    ),
    "savings emptied for one purchase, and used again": (
        SAVINGS,
        [
            "2026-01-03,GIFT,900.00",
            "2026-01-20,TO CHECKING,-900.00",
            "2026-02-03,GIFT,50.00",
            "2026-02-10,INTEREST,0.02",
        ],
        CHECKING,
        ["2026-01-02,OWNER DEPOSIT,20.00", "2026-01-20,FROM SAVINGS,900.00", "2026-01-20,CAR REPAIR,-900.00"],
        1,
    ),
    "a gift on the day of the first transfer, of its amount": (
        CHECKING,
        ["2026-01-02,OWNER DEPOSIT,500.00", "2026-01-09,TO SAVINGS,-50.00"],
        SAVINGS,
        ["2026-01-09,FROM CHECKING,50.00", "2026-01-09,GIFT TO A FRIEND,-50.00"],
        1,
    ),
}


@pytest.mark.parametrize("case", MONEY)
@pytest.mark.parametrize("ids", [False, True])
@pytest.mark.parametrize(("root", "opened"), [("Assets", True), ("Assets", False), ("Liabilities", True)])
def test_money_that_is_passed_on(book: Book, case: str, ids: bool, root: str, opened: bool) -> None:
    """Its second side is no side of a transfer that moved a balance here."""
    first, theirs, second, ours, transfers = MONEY[case]
    names = {account: account.replace("Assets", root) for account in (CHECKING, PAYPAL, STRIPE, SAVINGS)}
    if ids:
        theirs, ours = (
            [f"{row},{mark}{at:03d}" for at, row in enumerate(rows)]
            for mark, rows in zip("AB", (theirs, ours), strict=True)
        )
    rules = {text: names.get(account, account) for text, account in RULES.items()}
    set_up(book, *((*names.values(), VISA) if opened else ()), rules=rules)
    first, second = names[first], names[second]
    take_in(book, first, theirs)

    while obey(book, data := as_switched_off(book, second, ours, fees="fee" in case)):
        pass

    held = [row["reason"] for row in data["rows"] if row["status"] == HELD]
    assert len(held) == transfers and all("A transfer from" in reason for reason in held)
    preview(book, second, ours, "skip", apply=True)
    assert (book.owed(first), book.owed(second)) == (total(theirs), total(ours))
    # A second download that has the last weeks again adds nothing.
    assert {row["status"] for row in as_switched_off(book, second, ours[-3:])["rows"]} <= {"duplicate", HELD}


def test_a_first_sale_equal_to_the_first_payout(book: Book) -> None:
    """Stripe's `open` has the day that checking's import printed, and the row says how to get the sale in."""
    set_up(book, CHECKING)
    checking = ["2026-01-02,OWNER DEPOSIT,500.00", "2026-01-09,STRIPE TRANSFER,48.25"]
    sales = ["2026-01-05,ORDER 1001,48.25", "2026-01-07,STRIPE PAYOUT,-48.25", "2026-01-12,ORDER 1003,77.38"]
    take_in(book, CHECKING, checking)
    assert f"2026-01-09 open {STRIPE} USD" in book.ledger.read_text()

    sale = as_switched_off(book, STRIPE, sales)["rows"][0]

    assert sale["status"] == BLOCKED and sale["reason"].endswith("Re-date that open to 2026-01-05 or earlier.")
    take_in(book, STRIPE, sales)
    assert (book.owed(CHECKING), book.owed(STRIPE)) == (total(checking), total(sales))


@pytest.mark.parametrize("case", ["a purchase that the bank pays for", "a payout that the owner draws"])
def test_money_that_is_passed_on_when_a_plugin_opens_the_accounts(book: Book, case: str) -> None:
    """Its `open` has the day of the first entry, which is the transfer that the other account's import wrote."""
    first, theirs, second, ours, _ = MONEY[case]
    set_up(book)
    book.write(f'plugin "beancount.plugins.auto_accounts"\n{HEAD}')
    take_in(book, first, theirs)
    take_in(book, second, ours)
    assert (book.owed(first), book.owed(second)) == (total(theirs), total(ours))


def test_a_question_about_an_account_in_use_has_both_answers(book: Book) -> None:
    """Two rows of checking's in PayPal's file are the question of w1/753. No balance moved that could count them."""
    set_up(book)
    take_in(
        book,
        CHECKING,
        ["2026-01-20,PHONE,-20.00", "2026-01-27,MONTHLY FEE,-5.00", "2026-01-30,PAYPAL INST XFER,-15.10"],
    )
    paypal = ["2026-01-20,PHONE,-20.00", "2026-01-27,MONTHLY FEE,-5.00", "2026-01-30,BANK DEPOSIT,15.10"]

    rows = preview(book, PAYPAL, [*paypal, "2026-01-30,PAYMENT TO ETSY,-15.10"])["rows"]

    assert [row["status"] for row in rows] == [HELD] * 4
    opened = f"re-date the open of that account ({book.at(f'open {PAYPAL}')}) to 2026-01-20 or earlier"
    for row in rows[:2]:
        assert row["reason"].endswith(
            f"paypal.csv repeats rows of {CHECKING}: leave them out with --duplicates skip. "
            f"If they are {PAYPAL}'s own, {opened}, and --duplicates include writes them."
        )
    assert rows[3]["reason"].endswith(
        f"leave the row out with --duplicates skip. If it is another transaction, made on {PAYPAL}, record it with bea "
        "add transaction."
    )


def test_an_account_behind_one_in_use(book: Book) -> None:
    """Checking began with all that Stripe had, and went on after savings did with money from checking."""
    set_up(book, STRIPE, CHECKING)
    take_in(book, STRIPE, ["2026-01-05,ORDER 1001,53.25", "2026-01-31,FEE,-5.00", "2026-02-01,STRIPE PAYOUT,-48.25"])
    take_in(
        book,
        CHECKING,
        ["2026-02-01,STRIPE TRANSFER,48.25", "2026-02-03,PAYROLL,900.00", "2026-02-05,TO SAVINGS,-50.00"],
    )
    savings = ["2026-01-31,FEE,-5.00", "2026-02-05,FROM CHECKING,50.00"]
    take_in(book, SAVINGS, savings[1:])

    data = as_switched_off(book, SAVINGS, savings, fees=True)

    assert data["rows"][0]["reason"].endswith("Re-date that open to 2026-01-31 or earlier.")
    assert obey(book, data)
    as_switched_off(book, SAVINGS, savings)


@pytest.mark.parametrize("how", ["printed", "plugin"])
def test_a_payout_that_opened_the_account_it_went_to(book: Book, how: str) -> None:
    """Checking has its `open` for the payout, so that day says nothing of when checking began."""
    set_up(book)
    if how == "printed":
        take_in(book, STRIPE, ["2026-02-03,ORDER 1004,193.90", "2026-02-05,STRIPE PAYOUT,-193.90"])
    else:
        order = entry("2026-02-03", "Order", f"{STRIPE}  193.90 USD", f"{OTHER}  -193.90 USD")
        payout = entry("2026-02-05", "Payout", f"{STRIPE}  -193.90 USD", f"{CHECKING}  193.90 USD")
        book.write(f'plugin "beancount.plugins.auto_accounts"\noption "operating_currency" "USD"\n{order}{payout}')

    data = as_switched_off(book, CHECKING, ["2026-02-05,STRIPE TRANSFER,193.90", "2026-02-05,OWNER DRAW,-193.90"])

    assert [row["status"] for row in data["rows"]] == [HELD, "new"]


# --- generated accounts


class Banks:
    """Two months of a household or a shop: the rows of each account as its bank lists them, and the rules for them."""

    def __init__(self, seed: int) -> None:
        self.random, self.end = random.Random(seed), date(2026, 2, 28)
        self.rows: dict[str, list[tuple[date, str, Decimal]]] = {}
        self.rules: dict[str, str] = {}
        self.checking = self.name("Checking", 0.15)
        self.put(self.checking, date(2026, 1, self.random.randint(1, 9)), "OWNER DEPOSIT", 700)
        for day in self.days():
            if day.day in (2, 15):
                self.put(self.checking, day, *(("RENT", -900) if day.day == 2 else ("PAYROLL", 1200)))
            if self.random.random() < 0.08:
                self.put(self.checking, day, self.random.choice(["GROCERIES", "PHONE"]), -self.amount())
        kinds = [self.card, self.provider, self.bank_pays, self.savings, self.joint, self.wallet]
        for kind in self.random.sample(kinds, 3):
            kind()
        #: Whether each account is charged one fee on one day.
        self.fees = self.random.random() < 0.4
        for account in self.rows if self.fees else ():
            for month in (1, 2):
                self.put(account, date(2026, month, 27), "MONTHLY FEE", -5)

    def name(self, account: str, owed: float) -> str:
        return f"{'Liabilities' if self.random.random() < owed else 'Assets'}:{account}"

    def days(self) -> Iterator[date]:
        return (date(2026, 1, 1) + timedelta(day) for day in range((self.end - date(2026, 1, 1)).days))

    def amount(self) -> Decimal:
        """Round ones are common, and so they come again."""
        if self.random.random() < 0.3:
            return Decimal(self.random.choice([20, 30, 40, 50]))
        return Decimal(self.random.randint(300, 9000)) / 100

    def put(self, account: str, day: date, text: str, amount: Decimal | int) -> None:
        rows = self.rows.setdefault(account, [])
        if day <= self.end:
            rows.append((day, text, Decimal(amount).quantize(Decimal("0.01"))))

    def move(self, source: str, to: str, day: date, amount: Decimal, word: str = "") -> date:
        """A transfer, which each of the two banks words and dates its own way."""
        there = day + timedelta(self.random.choice([0, 0, 1, 2]))
        left, came = (f"{way}{word} {name.split(':')[1].upper()}" for way, name in (("TO", to), ("FROM", source)))
        self.put(source, day, left, -amount)
        self.put(to, there, came, amount)
        self.rules |= {left.lower(): to, came.lower(): source}
        return there

    def pass_on(self, day: date, amount: Decimal) -> None:
        if self.random.random() < 0.5:
            self.put(self.checking, day, "OWNER DRAW", -amount)
        else:
            self.move(self.checking, "Assets:Vault", day, amount)

    def card(self) -> None:
        """Checking pays it in full, so it comes to 0 each month."""
        card, owed = self.name("Card", 0.5), Decimal(0)
        for day in self.days():
            if day.day == 25 and owed:
                self.move(self.checking, card, day, owed)
                owed = Decimal(0)
            elif day.day < 24 and self.random.random() < 0.2:
                owed += (spent := self.amount())
                self.put(card, day, "RESTAURANT", -spent)

    def provider(self) -> None:
        """It holds nothing after each payout. Some fail and come back, and some are passed on that day."""
        stripe, holds = self.name("Stripe", 0.15), Decimal(0)
        every = self.random.choice([1, 7, 28])
        for day in self.days():
            if self.random.random() < 0.15:
                holds += (paid := self.amount())
                self.put(stripe, day, "ORDER", paid)
            if holds and day.day % every == 0:
                there = self.move(stripe, self.checking, day, holds)
                if self.random.random() < 0.15:
                    self.move(self.checking, stripe, there, holds, " RETURN")
                    continue
                if self.random.random() < 0.5:
                    self.pass_on(there, holds)
                holds = Decimal(0)

    def bank_pays(self) -> None:
        """PayPal books each purchase that the bank account pays for as a deposit and a payment, on one day."""
        paypal = self.name("PayPal", 0.15)
        self.rules |= {"bank deposit": self.checking, "paypal inst xfer": paypal}
        for day in self.days():
            if self.random.random() < 0.15:
                price = self.amount()
                self.put(paypal, day, "BANK DEPOSIT", price)
                self.put(paypal, day, "PAYMENT TO A SHOP", -price)
                self.put(self.checking, day + timedelta(self.random.choice([0, 1, 2])), "PAYPAL INST XFER", -price)

    def savings(self) -> None:
        """Emptied once, for a purchase, and mostly used again."""
        savings, holds = self.name("Savings", 0.15), Decimal(500)
        emptied, again = date(2026, 1, 12) + timedelta(self.random.randint(0, 30)), self.random.random() < 0.7
        self.put(savings, date(2026, 1, 3), "GIFT", holds)
        for day in self.days():
            if day.day in (5, 19) and (day < emptied or again):
                self.move(self.checking, savings, day, Decimal(100))
            if day == emptied:
                holds = sum((row[2] for row in self.rows[savings] if row[0] <= day), Decimal(0))
                self.pass_on(self.move(savings, self.checking, day, holds), holds)

    def joint(self) -> None:
        """Two people pay in, and the rent goes out."""
        joint, partner = self.name("Joint", 0.15), "Assets:Partner"
        for month in (1, 2):
            self.put(partner, date(2026, month, 3), "PAYROLL TWO", 900 + month)
            # One amount on one day. One and the same text too would be the question of w1/753.
            for person, word in ((self.checking, ""), (partner, " SHARE")):
                self.move(person, joint, date(2026, month, 4), Decimal(450), word)
            self.put(joint, date(2026, month, 6), "FLAT", self.random.choice([-900, -450]))
            self.put(partner, date(2026, month, self.random.randint(10, 20)), "GYM", -self.amount())

    def wallet(self) -> None:
        """Topped up, and spent to nothing."""
        wallet = self.name("Wallet", 0.15)
        for month in (1, 2):
            for day in (6, 20):
                self.move(self.checking, wallet, date(2026, month, day), Decimal(40))
                for spent in self.random.choice([(40,), (15, 25), (10,)]):
                    self.put(wallet, date(2026, month, day + self.random.randint(0, 5)), "KIOSK", -spent)

    def file(self, account: str, first: date, last: date, ids: bool) -> list[str]:
        rows = sorted(self.rows[account], key=lambda row: row[0])
        lines = [
            (row[0], ",".join(map(str, row)) + (f",{account[-3:]}{at:04d}" if ids else ""))
            for at, row in enumerate(rows)
            if row not in rows[:at]
        ]
        return [line for day, line in lines if first <= day <= last]


@pytest.mark.parametrize("seed", range(30))
def test_ledgers_in_which_nothing_was_replaced(book: Book, seed: int) -> None:
    """Each import of each account, in any order, says what it says with `bea_engine.replaced` switched off.

    The accounts have their `open` from the start, or get the one that the import prints.
    """
    banks = Banks(seed)
    set_up(book, *(banks.rows if banks.random.random() < 0.5 else ()), rules=banks.rules)
    ids = banks.random.random() < 0.4
    for month in (1, 2):
        accounts = list(banks.rows)
        banks.random.shuffle(accounts)
        for account in accounts:
            # The second download has some days again.
            first = date(2026, 1, 1) if month == 1 else date(2026, 1, banks.random.choice([5, 25, 31]))
            rows = banks.file(account, first, date(2026, month, 28), ids)
            if rows:
                take_in(book, account, rows if banks.random.random() < 0.6 else rows[::-1], banks.fees)


# --- the other side: a card that was replaced


LEFT, CAME = "2026-02-01,TO THE NEW CARD,96.85", "2026-02-01,FROM THE OLD CARD,-96.85"
MARCH = "2026-03-02,GYM,-30.00"
LATE_FEE = bought("2026-02-10", "LATE FEE", "3.00")
LATE_REFUND = entry("2026-02-14", "REFUND", f"{CARD}  12.50 USD", f"{OTHER}  -12.50 USD")


def replaced_card(book: Book, opened: str, after: str = "", old: str = JANUARY) -> None:
    """The old card's balance went to the new one on 1 February, which has its `open` on that day or before it."""
    book.write(f"{CARDS}{opened} open {NEW} USD\n{old}{moved('96.85')}{after}")


@pytest.mark.parametrize("after", ["", CLOSE, LATE_FEE, LATE_REFUND])
@pytest.mark.parametrize("opened", ["2026-01-01", "2026-01-10", "2026-02-01"])
def test_a_card_that_was_replaced(book: Book, opened: str, after: str) -> None:
    """Closed or not, with one more entry or none: its rows and both sides of the transfer are booked once."""
    replaced_card(book, opened, after)
    source = book.export(FIRST, LAST, LEFT, CAME, FEBRUARY)

    assert book.statuses(source) == [HELD, HELD, HELD, HELD, "new"]
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == NEW_ROWS

    # The next download begins on the day of the transfer, so it has none of the old card's purchases.
    source = book.export(LEFT, CAME, FEBRUARY, MARCH, name="mar.csv")
    left, came, *others = book.rows(source)
    assert [row["status"] for row in (left, came, *others)] == [HELD, HELD, "duplicate", "new"]
    assert f"and this row has the amount that left {CARD}" in left["reason"]
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == [*NEW_ROWS, "2026-03-02 -30.00"]


@pytest.mark.parametrize(
    ("opened", "after", "says"), [("2026-02-01", "", HELD), ("2026-01-01", "", "new"), ("2026-01-01", CLOSE, HELD)]
)
def test_the_two_sides_alone_in_the_first_download(book: Book, opened: str, after: str, says: str) -> None:
    """They look like money that was passed on, unless the ledger says that the old card ended there."""
    replaced_card(book, opened, after)

    assert book.statuses(book.export(LEFT, CAME, FEBRUARY)) == [says, HELD, "new"]


@pytest.mark.parametrize(("rest", "says"), [("9.60", HELD), ("9.70", "new")])
def test_a_rest_that_stays_behind(book: Book, rest: str, says: str) -> None:
    """The bank's figure and the ledger's can differ by a row. An account that keeps a tenth of its money is in use."""
    replaced_card(book, "2026-02-01", old=JANUARY + bought("2026-01-12", "TEA", rest))

    sides = book.export(LEFT, CAME, FEBRUARY)
    assert book.statuses(sides) == [says, HELD, "new"]
    # With a rest and one more entry there, nothing says that it ended.
    book.ledger.write_text(book.ledger.read_text() + LATE_FEE)
    assert book.statuses(sides) == ["new", HELD, "new"]


def test_a_card_in_use_again(book: Book) -> None:
    """Two entries since say that. The file still shows whose rows it lists, but the sides alone do not."""
    replaced_card(book, "2026-01-10", LATE_FEE + LATE_REFUND)

    assert book.statuses(book.export(FIRST, LAST, LEFT, CAME, FEBRUARY)) == [HELD, HELD, HELD, HELD, "new"]
    assert book.statuses(book.export(LAST, LEFT, CAME, FEBRUARY)) == [HELD, HELD, HELD, "new"]
    assert book.statuses(book.export(LEFT, CAME, FEBRUARY)) == ["new", HELD, "new"]
    # One purchase alone may be one on each card. A note asks.
    data = book.bea("import", book.export(LAST, FEBRUARY), "--account", NEW)["data"]
    assert [row["status"] for row in data["rows"]] == ["new", "new"]
    assert any(note.startswith("Row 1 is new. The entry ") and "If the two are one" in note for note in data["notes"])
    # Nor does one beside another that the file lacks, with the sides or without.
    before = book.ledger.read_text()
    book.edit(("96.85 USD", "129.85 USD"))
    book.ledger.write_text(book.ledger.read_text() + bought("2026-01-25", "BAR", "33.00"))
    sides = [side.replace("96.85", "129.85") for side in (LEFT, CAME)]
    assert book.statuses(book.export(LAST, *sides, FEBRUARY)) == ["new", "new", HELD, "new"]
    # The close settles it, whatever else the file has.
    book.ledger.write_text(f"{before}2026-02-20 close {CARD}\n")
    assert book.statuses(book.export(LEFT, CAME, FEBRUARY)) == [HELD, HELD, "new"]
    assert book.statuses(book.export(BOOKS, LEFT, CAME, FEBRUARY)) == ["new", HELD, HELD, "new"]


def test_a_payment_to_the_old_card_in_the_files_own_words(book: Book) -> None:
    """It was imported from the old card's file, so it is one of the rows that show whose file this is."""
    paid = entry("2026-01-12", "PAYMENT THANK YOU", f"{CARD}  50.00 USD", "Assets:Checking  -50.00 USD")
    replaced_card(book, "2026-01-01", LATE_FEE + LATE_REFUND, old=JANUARY + bought("2026-01-06", "TEA", "50.00") + paid)

    assert book.statuses(book.export("2026-01-12,PAYMENT THANK YOU,50.00", LAST, FEBRUARY)) == [HELD, HELD, "new"]


def test_a_near_entry_of_a_card_that_was_paid_off(book: Book) -> None:
    """The file lists that card's rows, so an entry typed for the day after is one of them."""
    tea = bought("2026-01-13", "Tea", "9.00")
    paid = entry("2026-01-31", "PAYMENT", "Assets:Checking  -105.85 USD", f"{CARD}  105.85 USD")
    book.write(f"{CARDS}2026-02-01 open {NEW} USD\n{JANUARY}{tea}{paid}{CLOSE}")

    assert book.statuses(book.export(FIRST, BOOKS, LAST, FEBRUARY)) == [HELD, HELD, HELD, "new"]


def test_the_sides_from_before_the_open(book: Book) -> None:
    """If one of them is a purchase of the new card, its `open` is too late for it."""
    replaced_card(book, "2026-02-01")

    left = book.rows(book.export(*(side.replace("2026-02-01", "2026-01-31") for side in (LEFT, CAME)), FEBRUARY))[0]

    assert left["status"] == HELD and left["reason"].endswith(
        f"leave the row out with --duplicates skip. If it is another transaction, made on {NEW}, re-date the open of "
        f"that account ({book.at(f'open {NEW}')}) to 2026-01-31 or earlier and record it with bea add transaction."
    )


def test_a_closed_card_that_gave_a_part(book: Book) -> None:
    """It went on for a month, so what the new one began with does not say what of it was counted."""
    paid = entry("2026-02-27", "PAYMENT", "Assets:Checking  -49.85 USD", f"{CARD}  49.85 USD")
    later = bought("2026-02-12", "GYM", "3.00") + paid + f"2026-02-28 close {CARD}\n"
    book.write(f"{CARDS}2026-02-01 open {NEW} USD\n{JANUARY}{moved('50.00')}{later}")

    first, *_ = book.rows(book.export(FIRST, "2026-01-08,PHONE,-20.00", "2026-01-09,TEA,-4.00", BOOKS, FEBRUARY))

    assert first["status"] == HELD and "counts that entry" not in first["reason"]
    assert f"If it is a separate transaction of {NEW}, re-date the open" in first["reason"]


def test_a_new_card_that_was_used_before_the_balance_came(book: Book) -> None:
    """What moved was not the first on it, so the ledger does not say that it began with that."""
    replaced_card(book, "2026-01-10", bought("2026-01-28", "TEA", "4.00", NEW))

    assert book.statuses(book.export(FIRST, LAST, LEFT, CAME, FEBRUARY)) == [HELD, HELD, HELD, HELD, "new"]
    assert book.statuses(book.export(LEFT, CAME, FEBRUARY)) == ["new", HELD, "new"]


@pytest.mark.parametrize(
    ("days", "sides", "says"),
    [(("05", "20"), [], HELD), (("06", "21"), [], "new"), (("06", "21"), [LEFT, CAME], HELD)],
)
def test_purchases_typed_in_other_words(book: Book, days: tuple[str, str], sides: list[str], says: str) -> None:
    """The new card's `open` is older than all of them, so their amounts have to say that they are the file's rows."""
    old = bought(f"2026-01-{days[0]}", "Groceries", "82.10") + bought(f"2026-01-{days[1]}", "Lunch", "14.75")
    replaced_card(book, "2026-01-01", old=old)

    assert book.statuses(book.export(FIRST, LAST, *sides, FEBRUARY)) == [says, says, *[HELD] * len(sides), "new"]


def test_purchases_typed_in_other_words_and_one_more(book: Book) -> None:
    """The file lacks one, so three amounts are two more than that."""
    old = (
        bought("2026-01-06", "Groceries", "82.10")
        + bought("2026-01-21", "Lunch", "14.75")
        + bought("2026-01-25", "Bar", "33.00")
    )
    book.write(f"{CARDS}2026-01-01 open {NEW} USD\n{old}{moved('129.85')}")
    sides = [side.replace("96.85", "129.85") for side in (LEFT, CAME)]

    assert book.statuses(book.export(FIRST, LAST, *sides, FEBRUARY)) == ["new", "new", "new", HELD, "new"]


def test_a_card_whose_balance_came_twice(book: Book) -> None:
    """A provider does that with each payout. In other words, two purchases do not say whose rows the file lists."""
    old = bought("2026-01-05", "Groceries", "82.10") + bought("2026-01-20", "Lunch", "14.75")
    replaced_card(book, "2026-01-01", bought("2026-02-03", "TOLL", "2.00") + moved("2.00", date="2026-02-04"), old)

    assert book.statuses(book.export(FIRST, LAST)) == ["new", "new"]


def test_a_file_that_covers_the_old_accounts_days_without_its_rows(book: Book) -> None:
    """Typed by hand, a provider's first order and payout look like a replaced card. The file does not."""
    set_up(book, STRIPE)
    order = entry("2026-02-03", "Order", f"{STRIPE}  193.90 USD", f"{OTHER}  -193.90 USD")
    payout = entry("2026-02-05", "Payout", f"{STRIPE}  -193.90 USD", f"{CHECKING}  193.90 USD")
    book.ledger.write_text(f"{book.ledger.read_text()}2026-02-05 open {CHECKING} USD\n{order}{payout}")
    first, *rest = "2026-02-02,OWNER DEPOSIT,20.00", "2026-02-05,STRIPE TRANSFER,193.90", "2026-02-05,DRAW,-193.90"

    deposit = as_switched_off(book, CHECKING, [first, *rest])["rows"][0]

    assert deposit["reason"].endswith("Re-date that open to 2026-02-02 or earlier.")


def test_a_row_the_old_card_lacks_and_no_other(book: Book) -> None:
    """The ledger has no purchase on the old card but the sum, so the balance may count the row, and both are told."""
    owed = entry("2025-12-20", "Owed", f"{CARD}  -96.85 USD", f"{OTHER}  96.85 USD")
    replaced_card(book, "2026-02-01", old=owed)
    book.edit(
        (f"2026-01-01 open {CARD}", f"2025-12-01 open {CARD}"), (f"2026-01-01 open {OTHER}", f"2025-12-01 open {OTHER}")
    )

    reason = book.rows(book.export(BOOKS, FEBRUARY))[0]["reason"]

    assert reason.endswith(
        f"The balance of {CARD} moved here on 2026-02-01 ({book.at('Card replaced')}). If that balance counts this row "
        "already, delete the row from feb.csv. If not, re-date that open to 2026-01-12 or earlier."
    )

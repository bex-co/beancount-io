"""What a ledger's accounts hold on the day a balance is asserted, and what to assert instead of a wrong figure."""

from __future__ import annotations

import datetime
import shlex
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal, localcontext
from typing import Any

from bea_engine.ledger.lot_specs import _exponent
from bea_engine.query import (
    is_padding,
    padding_locations,
)


def book_units(entries: list[Any], account: str, currency: str, date: datetime.date) -> Decimal:
    """Units of `currency` in `account` and its children when a `date` assertion runs.

    Assertions run at the start of the day, so only earlier postings count —
    including the padding Beancount already inserted for earlier pads.
    """
    from beancount.core.data import Transaction

    prefix = f"{account}:"
    total: Decimal | None = None
    for entry in entries:
        if not isinstance(entry, Transaction) or entry.date >= date:
            continue
        for posting in entry.postings:
            if (
                (posting.account == account or posting.account.startswith(prefix))
                and posting.units is not None
                and posting.units.currency == currency
                and posting.units.number is not None
            ):
                number = posting.units.number
                # The first amount as booked: `0 + x` rounded a 29-digit token
                # receipt before the return that leaves its residue (w5/1075).
                if total is None or not total:
                    total = number
                elif number:
                    total += number
    return total if total is not None else Decimal(0)


def credit_root(account: str, options: dict[str, Any]) -> str | None:
    """The root of a credit-normal account (liabilities, equity, income), whose balances are negative, or None."""
    from bea_engine.ledger.text import ledger_roots

    root = account.split(":", 1)[0]
    return root if root in ledger_roots(options)[1:4] else None


def negated_credit_hint(
    account: str, number: Decimal, held: Decimal, currency: str, options: dict[str, Any]
) -> str | None:
    """The sign hint for a credit-normal account asserted at exactly its balance negated, or None.

    A card statement prints the balance owed as positive, and Beancount holds
    it negative: `77.04 USD` against a book of `-77.04 USD` failed with advice
    about missing transactions, and with `--pad-from` was padded by 154.08 USD
    with exit 0 (w5/611). A positive balance is no debt: an overpaid card's
    site prints its 500.00 of credit as -500.00 (w1/713).
    """
    root = credit_root(account, options)
    if root is None or held == 0 or number != -held:
        return None
    if held > 0:
        from bea_engine.ledger.text import ledger_roots

        if root == ledger_roots(options)[1]:
            why = "it is in credit, and a credit balance is positive in Beancount"
        else:
            why = f"{root} balances are normally negative in Beancount, and this one is positive"
        return f"{account} holds {held:f} {currency}: {why}. Did you mean {held:f} {currency}?"
    return (
        f"{account} holds {held:f} {currency}: {root} balances are negative in Beancount, so a statement's "
        f"{abs(held):f} owed is {held:f} {currency}. Did you mean {held:f} {currency}?"
    )


def unsigned_credit_note(
    account: str,
    number: Decimal,
    held: Decimal,
    currency: str,
    tolerance: Decimal | None,
    options: dict[str, Any],
    *,
    empty_equity: bool = False,
) -> str | None:
    """How an amount owed is asserted, for a positive figure on an account that holds no credit; or None.

    A statement of `520.00 USD` on a card the books hold at -500.00 is not the
    balance negated, so `negated_credit_hint` stays silent, and the pad that
    made up the difference counted the debt toward net worth with no word
    (w1/713). A liability or income account in credit already can stay there,
    and equity swings either way: `empty_equity` notes only equity that holds
    nothing, as a written pad always has (w5/827).
    """
    from bea_engine.ledger.text import ledger_roots

    root = credit_root(account, options)
    if root is None or number <= 0 or held > 0:
        return None
    if root == ledger_roots(options)[2] and not (empty_equity and held == 0):
        return None
    within = f" ~ {tolerance:f}" if tolerance is not None else ""
    return (
        f"{root} balances are negative in Beancount, so an amount owed of {number:f}{within} {currency} is asserted "
        f"as {number.copy_negate():f}{within} {currency}"
    )


# A currency worth more than this many dollars, euros, pounds or francs is none: `AMD {162.50 USD}` is the share,
# not the Armenian dram, which has the same code (w1/766).
_DEAREST_CURRENCY = Decimal(5)
_HARD_CURRENCIES = frozenset({"CHF", "EUR", "GBP", "USD"})
#: As many holdings, or commands about them, as one message lists.
_LISTED_HOLDINGS = 5


@dataclass(frozen=True)
class HeldUnits:
    """The units of one commodity in one account, and how many an assertion there counts: its sub-accounts' too."""

    account: str
    commodity: str
    units: Decimal
    counted: Decimal


@dataclass(frozen=True)
class HoldingsBeside:
    """What an account holds beside the currency a balance asserts, which that assertion does not count (w1/766)."""

    balance: Any
    #: The day whose start the units are held at: the assertion's, or the next where its own postings reach the figure.
    day: datetime.date
    held: tuple[HeldUnits, ...]
    #: Whether the account had a posting in the asserted currency before, as an ordinary brokerage account has.
    cash_before: bool
    #: How the asserted figure is what the units are worth, or None when it is another figure.
    worth: str | None
    #: What the account would be worth with the figure as cash beside the units, when `worth` is set.
    doubled: str
    #: The price the figure gives, where the ledger has none for the statement's day, the one before `day`.
    price: Decimal | None

    @property
    def asserted(self) -> str:
        within = f" ~ {self.balance.tolerance:f}" if self.balance.tolerance is not None else ""
        return f"{self.balance.amount.number:f}{within} {self.balance.amount.currency}"

    @property
    def listed(self) -> str:
        """`20.500 VFIFX`, or `10 VFIFX in Assets:401k:PreTax, 5 VFIFX in Assets:401k:Roth`."""
        shown = ", ".join(
            f"{one.units:f} {one.commodity}" + ("" if one.account == self.balance.account else f" in {one.account}")
            for one in self.held[:_LISTED_HOLDINGS]
        )
        more = len(self.held) - _LISTED_HOLDINGS
        return f"{shown} and {more} more" if more > 0 else shown

    @property
    def why(self) -> str:
        """What the account holds, and that the asserted figure counts none of it."""
        account, currency, date = self.balance.account, self.balance.amount.currency, self.balance.date
        ended = f" at the end of {date}" if self.day != date else ""
        beside = f", {self.worth}" if self.worth is not None else f" and held no {currency} before {date}"
        return (
            f"{account} holds {self.listed}{ended}{beside}. A balance assertion in {currency} counts only the "
            f"{currency} held as cash, not what those units are worth."
        )

    def balances(self) -> list[Any]:
        """The assertions that the books meet: the units of each commodity in each account that holds it."""
        amount = self.balance.amount
        return [
            self.balance._replace(
                date=self.day,
                account=one.account,
                amount=amount._replace(number=one.counted, currency=one.commodity),
                tolerance=None,
            )
            for one in self.held
        ]

    def directives(self) -> str:
        """The assertions as an importer returns them."""
        lines = [
            f"`{one.date} balance {one.account} {one.amount.number:f} {one.amount.currency}`"
            for one in self.balances()[:_LISTED_HOLDINGS]
        ]
        more = len(self.held) - _LISTED_HOLDINGS
        return ", ".join(lines) + (f" and {more} more" if more > 0 else "")

    def commands(self, bea: str, into: str | None) -> list[str]:
        """The `bea add balance` commands that assert the units, then the `bea add price` that the figure gives."""

        def added(kind: str, day: datetime.date, option: str, subject: str, amount: str) -> str:
            target = ["--into", into] if into else []
            command = ["add", kind, "--date", day.isoformat(), option, subject, "--amount", amount, *target]
            return f"{bea} {shlex.join(command)}"

        lines = [
            added("balance", one.date, "-a", one.account, f"{one.amount.number:f} {one.amount.currency}")
            for one in self.balances()[:_LISTED_HOLDINGS]
        ]
        if (more := len(self.held) - _LISTED_HOLDINGS) > 0:
            listing = shlex.join(["balance", self.balance.account, "--conversion", "units"])
            lines.append(f"and the same for the other {more}, which {bea} {listing} lists")
        if self.price is not None:
            day, commodity = self.day - datetime.timedelta(days=1), self.held[0].commodity
            currency = self.balance.amount.currency
            lines.append(
                f"The ledger has no {commodity} price in {currency} on {day}. If the statement's value that day is "
                f"{self.asserted}, record it: " + added("price", day, "-c", commodity, f"{self.price:f} {currency}")
            )
        return lines

    def steps(self, bea: str, into: str | None) -> list[str]:
        """What is held and not counted, then the commands to run instead, one a line."""
        first, *rest = self.commands(bea, into)
        lead = "Assert" if self.worth is not None else f"If the statement says they are worth {self.asserted}, assert"
        return [self.why, f"{lead} the units instead: {first}", *rest]

    def corrected(self, assertion: str) -> list[str]:
        """The same where `assertion` is to be rewritten: one the ledger has, or one beside the units it needs."""
        lead = "Write" if self.worth is not None else f"If the statement says they are worth {self.asserted}, write"
        return [self.why, f"{lead} {self.directives()} in place of {assertion}."]


def _sum_units(lots: Iterable[Any]) -> Decimal:
    # The first amount as booked: `0 + x` rounds one of more than 28 digits (w5/1075).
    numbers: list[Decimal] = [lot.units.number for lot in lots]
    return sum(numbers[1:], numbers[0]) if numbers else Decimal(0)


@dataclass(frozen=True)
class _Held:
    """What an account and those under it hold when `day` starts."""

    day: datetime.date
    #: The lots by account and commodity, money left out.
    units: dict[tuple[str, str], list[Any]]
    #: The lots of other currencies than the asserted one.
    others: list[Any]
    cash: Decimal

    @property
    def lots(self) -> list[Any]:
        return [lot for held in self.units.values() for lot in held]


@dataclass(frozen=True)
class _FigureWorth:
    """How an asserted figure is what units are worth: in words, their worth, and whether any price says so."""

    said: str
    worth: Decimal
    priced: bool


class LedgerHoldings:
    """What the asset accounts of a loaded ledger hold beside the money a balance asserts (w1/766).

    A retirement statement leads with one figure, the account's value, and `bea
    balance` prints the same one. Asserted, it failed as "922.50 too little"
    beside 20.500 shares worth just that, and `--pad-from` put 922.50 USD of
    cash beside them: the account was worth double, exit 0.

    Money is no holding here: an operating currency, an ISO 4217 one, held at a
    cost or not, and units at no cost of a commodity that others are costed
    in. Units with neither a cost nor any price (vacation hours) are left out:
    nothing says what they are worth.

    The entries are read once, however many failing assertions ask.
    """

    def __init__(self, entries: list[Any], options: dict[str, Any]) -> None:
        self._entries, self._options = entries, options
        self._operating = [str(code) for code in options.get("operating_currency") or ()]
        self._legs: dict[str, list[tuple[Any, Any]]] = {}
        self._read = False
        self._costing: set[str] = set()
        self._quoted: set[str] = set()
        self._dear: set[str] = set()
        self._prices: Any = None

    def beside(self, balance: Any) -> HoldingsBeside | None:
        """What `balance`'s account holds that it does not count, or None where that is money alone.

        `worth` is set when the figure is what the units are worth, alone or
        with the account's cash. The statement's day is often the day before
        the assertion, so the price on either is tried, and then the whole at
        cost. Units that the assertion's own day brings count from the next
        day, as `closing_figure` reads a balance.
        """
        from bea_engine.ledger.text import ledger_roots

        account, date, currency = balance.account, balance.date, balance.amount.currency
        if not balance.amount.number or account.split(":", 1)[0] != ledger_roots(self._options)[0]:
            return None
        legs = self._legs_of(account)
        if all(leg.units.currency == currency for _, leg in legs) or self._excludes(account, currency):
            return None
        self._read_rates()
        if not self._money(currency):
            return None
        held = self._held(balance, date)
        before = date if date == datetime.date.min else date - datetime.timedelta(days=1)
        found = self._figure_as_worth(balance, held, [before, date])
        if found is None and date < datetime.date.max and any(entry.date == date for entry, _ in legs):
            ended = self._held(balance, date + datetime.timedelta(days=1))
            found = self._figure_as_worth(balance, ended, [date])
            held = held if found is None else ended
        if not held.units:
            return None
        cash_before = any(leg.units.currency == currency and entry.date < date for entry, leg in legs)
        doubled = "" if found is None else self._to_the_cent(balance, balance.amount.number + found.worth)
        return HoldingsBeside(
            balance=balance,
            day=held.day,
            held=tuple(self._held_units(balance, held)),
            cash_before=cash_before,
            worth=None if found is None else found.said,
            doubled=doubled,
            price=self._figure_price(balance, held, found),
        )

    def _excludes(self, account: str, currency: str) -> bool:
        """Whether the account's `open` leaves `currency` out, which has its own answer (w5/350)."""
        from beancount.core.data import Open

        return any(
            isinstance(entry, Open)
            and entry.account == account
            and bool(entry.currencies)
            and currency not in entry.currencies
            for entry in self._entries
        )

    def _legs_of(self, account: str) -> list[tuple[Any, Any]]:
        """The postings to `account` and under it, each with its transaction."""
        from beancount.core.data import Transaction

        if account not in self._legs:
            prefix = f"{account}:"
            self._legs[account] = [
                (entry, leg)
                for entry in self._entries
                if isinstance(entry, Transaction)
                for leg in entry.postings
                if (leg.account == account or leg.account.startswith(prefix))
                and leg.units is not None
                and isinstance(leg.units.number, Decimal)
            ]
        return self._legs[account]

    def _read_rates(self) -> None:
        """The ledger's prices, and what it uses as money."""
        from beancount.core.data import Price, Transaction
        from beancount.core.position import Cost

        from bea_engine.ledger.prices import settled_bql_price_map

        if self._read:
            return
        self._read = True

        def rated(commodity: str, rate: Any) -> None:
            self._quoted.add(commodity)
            if (
                rate.currency in _HARD_CURRENCIES
                and isinstance(rate.number, Decimal)
                and rate.number > _DEAREST_CURRENCY
            ):
                self._dear.add(commodity)

        for entry in self._entries:
            if isinstance(entry, Price):
                rated(entry.currency, entry.amount)
                self._quoted.add(entry.amount.currency)
            elif isinstance(entry, Transaction):
                for leg in entry.postings:
                    if leg.units is None:
                        continue
                    if isinstance(leg.cost, Cost):
                        self._costing.add(leg.cost.currency)
                        rated(leg.units.currency, leg.cost)
                    if leg.price is not None:
                        rated(leg.units.currency, leg.price)
        self._prices = settled_bql_price_map(self._entries)

    def money(self, code: str) -> bool:
        """Whether a commodity is money in this ledger, and no holding."""
        self._read_rates()
        return self._money(code)

    def _money(self, code: str, *, costed: bool = False) -> bool:
        from bea_engine.csv_mapper import _iso_currencies

        if code in self._operating or (code in _iso_currencies() and code not in self._dear):
            return True
        return not costed and code in self._costing

    def _held(self, balance: Any, day: datetime.date) -> _Held:
        from beancount.core.data import Pad
        from beancount.core.inventory import Inventory
        from beancount.core.position import Cost

        account, date = balance.account, balance.date
        # What a pad dated on the assertion's day inserts is for a later one, not a posting of the day.
        pads = padding_locations(
            entry
            for entry in (self._entries if day > date else ())
            if isinstance(entry, Pad) and entry.date == date and entry.account == account
        )
        found: dict[tuple[str, str], Any] = {}
        for entry, leg in self._legs_of(account):
            if entry.date < day and not is_padding(entry, pads):
                cost = leg.cost if isinstance(leg.cost, Cost) else None
                found.setdefault((leg.account, leg.units.currency), Inventory()).add_amount(leg.units, cost)
        units: dict[tuple[str, str], list[Any]] = {}
        others: list[Any] = []
        cash = Decimal(0)
        for (holder, code), lots in sorted(found.items()):
            costed = any(lot.cost is not None for lot in lots)
            if code == balance.amount.currency:
                cash += _sum_units(lots)
            elif self._money(code, costed=costed):
                others.extend(lots)
            elif (costed or code in self._quoted) and _sum_units(lots):
                units[holder, code] = list(lots)
        return _Held(day, units, others, cash)

    def _held_units(self, balance: Any, held: _Held) -> Iterator[HeldUnits]:
        for (holder, code), lots in held.units.items():
            under = [
                lot
                for (name, other), more in held.units.items()
                if other == code and f"{name}:".startswith(f"{holder}:")
                for lot in more
            ]
            own, counted = (self._asserted_units(balance, _sum_units(which), code) for which in (lots, under))
            yield HeldUnits(holder, code, own, counted)

    def _asserted_units(self, balance: Any, number: Decimal, commodity: str) -> Decimal:
        """`number` as an assertion writes it: at the ledger's precision when a division carried it to 28 digits."""
        from beancount.ops.balance import get_balance_tolerance

        from bea_engine.scoped import _at_ledger_precision, _is_division_artifact

        if not _is_division_artifact(number):
            return number
        rounded: Decimal | None = _at_ledger_precision(number, commodity, self._options.get("dcontext"))
        if rounded is None:
            return number
        near = balance._replace(amount=balance.amount._replace(number=rounded, currency=commodity), tolerance=None)
        within: Decimal = get_balance_tolerance(near, self._options)  # type: ignore[no-untyped-call]
        return rounded if abs(rounded - number) <= within else number

    def _rate(self, base: str, quote: str, at: datetime.date) -> Decimal | None:
        from beancount.core.prices import get_price

        found: Decimal | None = get_price(self._prices, (base, quote), at)[1]  # type: ignore[no-untyped-call]
        return found

    def _value(self, lot: Any, currency: str, at: datetime.date, at_cost: bool) -> tuple[Decimal | None, bool]:
        """What `lot` is worth, or None where the ledger cannot tell, and whether a price of its own says so.

        As the reports value it (`fava.core.conversion`): at the latest price in
        `currency`, else through the lot's cost currency (an operating one, for
        units at no cost), else at cost.
        """
        code, cost = lot.units.currency, lot.cost
        by_cost = at_cost and cost is not None
        if not by_cost and (direct := self._rate(code, currency, at)) is not None:
            return lot.units.number * direct, True
        for via in self._operating if cost is None else [cost.currency]:
            into = self._rate(via, currency, at)
            own = None if by_cost else self._rate(code, via, at)
            if into is not None and (own is not None or cost is not None):
                return lot.units.number * (cost.number if own is None else own) * into, own is not None
        return None, False

    def _total(
        self, lots: Iterable[Any], currency: str, at: datetime.date, at_cost: bool = False
    ) -> tuple[Decimal | None, set[bool]]:
        """What `lots` are worth together, or None where one cannot be valued, and whether prices, costs or both say."""
        worth, by_price = Decimal(0), set[bool]()
        for lot in lots:
            one, by = self._value(lot, currency, at, at_cost)
            if one is None:
                return None, set()
            worth += one
            by_price.add(by)
        return worth, by_price

    @staticmethod
    def _places(currency: str) -> int:
        """The decimals a statement prints `currency` to."""
        from bea_engine.csv_mapper import _THREE_DECIMAL_CURRENCIES, _ZERO_DECIMAL_CURRENCIES, _iso_currencies

        if currency in _THREE_DECIMAL_CURRENCIES:
            return 3
        return 0 if currency in _ZERO_DECIMAL_CURRENCIES else 2 if currency in _iso_currencies() else 8

    def _step(self, balance: Any) -> Decimal:
        """The last digit's worth of a statement's figure: a cent, or less where `balance` is typed finer."""
        return Decimal(1).scaleb(min(_exponent(balance.amount.number), -self._places(balance.amount.currency)))

    def _to_the_cent(self, balance: Any, number: Decimal) -> str:
        with localcontext() as wide:
            wide.prec = 100
            return f"{number.quantize(self._step(balance), rounding=ROUND_HALF_UP):f} {balance.amount.currency}"

    def _figure_as_worth(self, balance: Any, held: _Held, days: list[datetime.date]) -> _FigureWorth | None:
        """How `balance` gives what the `held` units are worth on one of `days`, or at cost; or None."""
        from beancount.ops.balance import get_balance_tolerance

        if not held.units:
            return None
        figure, currency = balance.amount.number, balance.amount.currency
        allowed: Decimal = get_balance_tolerance(balance, self._options)  # type: ignore[no-untyped-call]
        # Each holding is rounded, and their total.
        off = max(allowed, self._step(balance) * (len(held.units) + len(held.others) + 1) / 2)
        for at, at_cost in [*((day, False) for day in days), (days[0], True)]:
            value, by_price = self._total(held.lots, currency, at, at_cost)
            if value is None or abs(value) <= off:
                continue
            basis = "at cost"
            if True in by_price:
                basis = f"at the latest price{'s' if len({code for _, code in held.units}) > 1 else ''}"
                basis += ", or at cost where there is none" if False in by_price else ""
            said = f"worth {self._to_the_cent(balance, value)} {basis}"
            if abs(figure - value) <= off:
                cash = self._to_the_cent(balance, held.cash) if held.cash else f"no {currency}"
                return _FigureWorth(f"{said}, and {cash}", value, True in by_price)
            exchanged, _ = self._total(held.others, currency, at)
            for more in (held.cash, held.cash + (exchanged or 0)):
                if more and abs(figure - value - more) <= off:
                    total = self._to_the_cent(balance, value + more)
                    return _FigureWorth(f"{said}, which makes {total} with its cash", value, True in by_price)
        return None

    def _figure_price(self, balance: Any, held: _Held, found: _FigureWorth | None) -> Decimal | None:
        """The price `balance` gives the one commodity held, where the ledger has none for the statement's day; or None.

        None too where a price made the figure, where lots at different costs
        did (it is their cost then, and no price), and where the figure gives a
        price so far from the last one, or from the cost, that it is no value
        of these units. A fund is priced to the cent or to four decimals. A
        figure to the cent says which price it was for ten units and more, or
        for a thousand; with fewer, any price near it gives the figure too.
        """
        codes, currency = {code for _, code in held.units}, balance.amount.currency
        if len(codes) != 1 or held.others or held.day == datetime.date.min:
            return None
        [code] = codes
        day = held.day - datetime.timedelta(days=1)
        units, last = _sum_units(held.lots), self._rate(code, currency, day)
        costs = {lot.cost and (lot.cost.number, lot.cost.currency) for lot in held.lots}
        near = [last] if last is not None else [cost[0] for cost in costs if cost and cost[1] == currency]
        quoted = any(on == day for on, _ in self._prices.get((code, currency), ()))
        if units <= 0 or not near or quoted or (found is not None and (found.priced or len(costs) != 1)):
            return None
        value = balance.amount.number if found is None else found.worth
        step, places = self._step(balance), self._places(currency)
        for digits in (places, places + 2):
            price: Decimal = (value / units).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP)
            if units.scaleb(-digits) >= step * 10 and abs(price * units - value) <= step / 2:
                return price if min(near) / 2 <= price <= max(near) * 2 else None
        return None

"""A cover, an expiry or an assignment that names a short its account does not have (w1/791).

Beancount closes a short only in an account that is short of the commodity. In
one that is not, `1 PUT155 {150.00 USD} @ 40.00 USD` opens a long lot at that
cost: `bea check` passes, the short stays open under its own name, the income
leg books a gain, and `report capital-gains` lists no sale. It is the mirror of
`unheld_lots`, with one difference: units given up at a cost need a lot, while
units taken in at one are, most of the time, a purchase. What a posting says
of a short it says of some purchase too:

- `10 HOOL {100.00 USD} @ 85.00 USD` with 15% in an income account is a cover
  at a gain, or shares of an employee plan at their market value.
- `10 HOOL {150.00 USD}` from income is an expiry, or a vest.
- `1 PUT {150.00 USD}` beside 100 shares is an assignment, or a put bought
  with the shares it protects.

So the ledger has to say the rest. A posting is refused where it is an option
by its name at the very cost of a short that is open under another name or in
another account, where its entry says what one before it said that closed such a
short, or where the lot it adds to is held and the sign was left out. Where
less than that speaks for a cover, the entry is written with a warning. An
option at a gain needs nothing more for one, since no usual purchase says that;
shares, bonds and coins do, so they are written without a word where the ledger
has nothing that they could close. So is a cover with no price or an assignment
that names nothing the ledger knows: they say what a purchase says.

The short may also be there and stand below the posting, in another file: `early` (w1/796).
"""

from __future__ import annotations

import datetime
import os
import re
import shlex
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from difflib import SequenceMatcher
from enum import Enum
from pathlib import Path
from typing import TYPE_CHECKING, Any, NamedTuple

from bea_engine.ledger import entry_places, lot_specs, unheld_lots
from bea_engine.ledger.refusals import CandidateRejected, _collapse_repeats, _ErrorRecord
from bea_engine.ledger.text import is_encrypted_member

if TYPE_CHECKING:
    from bea_engine.ledger.proposal import Proposal

#: What a refused posting is recorded as, for a batch.
NO_SHORT_HELD = "no short held"

#: The refusal of a write that is wrong in nothing else: Beancount takes it, so it leaves no invalid ledger.
HEADLINE = "A posting closes a short its account does not have; nothing was written."

#: The same where postings of both kinds are all that is wrong.
BOTH = "Postings give up lots or close shorts that their accounts do not have; nothing was written."

#: How many shorts a refusal or a warning names.
_NAMED = 3

#: A lot dated no longer than this before its entry may be a purchase that names its trade day, entered as it settled.
_SETTLED = datetime.timedelta(days=7)

#: An account and a commodity.
_Key = tuple[str, str]


class _Form(Enum):
    """What a posting that adds units at a cost would be if its account were short of them."""

    #: At another price than its cost, beside an income account that takes the difference: a cover, or an expiry at 0.
    COVER = "cover"
    #: The same, with the money of a sale coming in beside the units: the sign was left out.
    SIGN = "sign"
    #: With no price, beside an income account that takes the whole cost: an expiry, or a vest.
    EXPIRY = "expiry"
    #: The same, where money pays for a part: a cover, or a purchase of an employee plan or after a wash sale.
    PAID = "paid"
    #: An option with no price, beside more units of something that is none: an assignment. Or beside any other lot,
    #: where its own is dated earlier: a roll.
    TRADE = "trade"


class Short(NamedTuple):
    """Units an account is short of at one lot's cost."""

    account: str
    commodity: str
    units: Decimal
    cost: Any

    def text(self) -> str:
        return f"{format(self.units, 'f')} {self.commodity} {lot_specs._lot_spec(self.cost)}"


@dataclass(frozen=True)
class Unopened:
    """A posting of a write that would close a short, in an account that has none to close."""

    entry: Any  # as loaded
    typed: Any  # as typed
    posting: Any
    form: _Form
    #: The shorts open at its very cost, likeliest first: in its account under another name, or in another account.
    shorts: Sequence[Short]
    #: The entry that closed a short of the same units at that cost before, and whether it says all that this one does.
    closed: tuple[Any, bool] | None
    #: How many units of it the account held before, and since which day.
    before: tuple[Decimal, datetime.date] | None
    #: The lot of them at that cost, where a sale or an expiry of it may have lost its sign.
    held: Any | None
    #: The first later entry that gives the units up at their cost, as a sale that opens a short does.
    later: Any | None
    refused: bool

    @property
    def account(self) -> str:
        return str(self.posting.account)

    @property
    def commodity(self) -> str:
        return str(self.posting.units.currency)


class UnopenedShort(NamedTuple):
    """The same where it refuses the write, in the shape of a loader's error."""

    source: Mapping[str, Any]
    message: str
    entry: Any
    found: Unopened


#: An option by its name, which says put or call next to a strike or a date. One letter needs more beside it: a share of
#: Singapore (C38U, SGX.C52), a coin (C98), a Treasury note (T912828P46) and the class of a fund have one too.
_OPTION = re.compile(
    r"(?=.*\d).*(?:PUT|CALL)(?![A-Z])"  # AAPL_PUT_20260620_00150000
    r"|(?![A-Z]{2}[A-Z\d]{9}\d$).*\d\d(?:[01]\d[0-3]|[A-Z]{3}\d)\d[PC]\d"  # AAPL260620P00150000, not an ISIN
    r"|.*\d.*[._'-][PC][._'-]?\d\d"  # AAPL-20260620-C160
    r"|(?:.*[._'-])?[PC]\d{3,4}(?:$|[._'-]\d)"  # AAPL_C160
    r"|.*\d\d[PC][._'-].*\d"  # AAPL_150P_0620
    r"|.*\d\D+\d\d+[._'-]?[PC]$"  # BTC-26JUN26-60000-C
)
#: The strike, the date and the side in such a name.
_TERMS = re.compile(r"PUT|CALL|\d+|(?<![A-Z])[PC](?![A-Z])")


def _is_option(commodity: str) -> bool:
    """Whether a commodity is an option by its name, which does not vest or pay dividends as shares do."""
    return _OPTION.match(commodity) is not None


def _alike(one: str, other: str) -> bool:
    """Whether two options have the same name but for the numbers and the side in it, as two strikes have."""
    return one != other and _is_option(one) and _TERMS.sub("#", one) == _TERMS.sub("#", other)


def _form(entry: Any, typed: Any, posting: Any, options: Mapping[str, Any]) -> _Form | None:
    """How a posting that adds units reads as one that closes a short, or None where it does not."""
    cost, units, price = posting.cost, unheld_lots._units(posting), posting.price
    others = [leg for leg in unheld_lots._costed(entry) if leg is not posting]
    given = [leg for leg in others if unheld_lots._units(leg) < 0]
    if units <= 0 or cost.number <= 0 or any(leg.units.currency == posting.units.currency for leg in given):
        return None  # a transfer, a split or a new basis, of which `unheld_lots` asks what is given up
    older, is_option = _is_older(cost, entry), _is_option(posting.units.currency)
    if older and cost.date in {leg.cost.date for leg in given}:
        return None  # what stands for units given up, as in a merger
    income = options.get("name_income", "Income")
    gains = any(unheld_lots._root(leg.account) == income for leg in typed.postings)
    alike = [leg for leg in others if leg.cost.currency == cost.currency]
    priced = [leg for leg in alike if leg.price is not None]
    # What income takes with the other postings, as with the contract that a roll sells, and what is left of it.
    rest = sum((leg.units.number * (leg.price.number - leg.cost.number) for leg in priced), Decimal(0))
    left, worth = _booked(entry, cost.currency, income) - rest, units * cost.number
    if price is not None:
        if not gains:
            return None
        same, gain = unheld_lots._same_rate(cost.number, price.number), units * (price.number - cost.number)
        if not same and abs(left - gain) <= abs(gain) / 2:  # but for fees
            return _Form.COVER
        # Nearer to the money of a sale at its price than to a dividend paid half in units, at their cost.
        most = worth / 20 if is_option else min(worth / 20, abs(gain) / 2)
        if abs(left + units * (price.number + cost.number)) <= most:
            return _Form.SIGN
        if not same:
            return None
    # With its own cost behind `@`, a posting says no more than with no price.
    traded = any(abs(leg.units.number) > units and not _is_option(leg.units.currency) for leg in others)
    if gains and not traded and not (rest and abs(left) <= abs(rest) / 2):
        whole = worth + sum((leg.units.number * leg.cost.number for leg in alike), Decimal(0))
        return _Form.EXPIRY if abs(left + rest + whole) <= worth / 20 else _Form.PAID
    return _Form.TRADE if is_option and price is None and others and (traded or older) else None


def _is_older(cost: Any, entry: Any) -> bool:
    """Whether a lot is dated before the entry that names it. One whose units Beancount fills in has no date."""
    return cost.date is not None and cost.date < entry.date


def _booked(entry: Any, currency: str, income: str) -> Decimal:
    """What the income accounts of an entry take in one currency."""
    from beancount.core.convert import get_weight

    legs = [leg for leg in entry.postings if leg.cost is None and unheld_lots._root(leg.account) == income]
    weights = [get_weight(leg) for leg in legs]  # type: ignore[no-untyped-call]
    return sum((weight.number for weight in weights if weight.currency == currency), Decimal(0))


@dataclass
class _Books:
    """Beancount's lots up to the entry in hand, and the entries that closed one."""

    held: dict[_Key, dict[Any, Decimal]] = field(default_factory=lambda: defaultdict(lambda: defaultdict(Decimal)))
    #: What closed a short, or sold units held, by commodity.
    covers: dict[str, list[tuple[Any, Any]]] = field(default_factory=lambda: defaultdict(list))
    sales: dict[_Key, list[Any]] = field(default_factory=lambda: defaultdict(list))

    def total(self, key: _Key) -> Decimal:
        return sum(self.held[key].values(), Decimal(0))

    def add(self, entry: Any) -> None:
        legs = unheld_lots._costed(entry)
        before = {key: self.total(key) for key in {(leg.account, leg.units.currency) for leg in legs}}
        for leg in legs:
            key = leg.account, leg.units.currency
            if before[key] * leg.units.number < 0:
                if leg.units.number > 0:
                    self.covers[key[1]].append((entry, leg))
                else:
                    self.sales[key].append(leg)
            self.held[key][leg.cost] += leg.units.number


def _same_cost(one: Any, other: Any) -> bool:
    return (one.number, one.currency) == (other.number, other.currency)


@dataclass
class _Asked:
    """A posting that reads as closing something, and what its account had before its entry."""

    entry: Any
    typed: Any
    posting: Any
    form: _Form
    before: Decimal | None = None

    @property
    def is_option(self) -> bool:
        return _is_option(self.posting.units.currency)

    @property
    def key(self) -> _Key:
        return self.posting.account, self.posting.units.currency

    @property
    def day(self) -> datetime.date:
        """The date of its lot."""
        return self.posting.cost.date or self.entry.date  # type: ignore[no-any-return]


def unopened(
    entries: Sequence[Any],
    options: Mapping[str, Any],
    own: Callable[[Any], bool],
    written: Callable[[Any], Any],
    unbooked: Iterable[Any],
) -> list[Unopened]:
    """What the `own` transactions of a write close of shorts that their accounts do not have.

    The lots are those of the loaded ledger at the end of the day, so the order
    of a day's entries, the rows of a batch, includes and plugins do not
    matter. `written` gives an own entry as typed. What the `unbooked` entries
    of the load post is not known to be missing. A write with no such posting
    pays for no pass over the ledger.
    """
    from beancount.core.data import Transaction

    booking = unheld_lots._bookings(entries, options)
    asked: dict[int, list[_Asked]] = {}
    seen: set[Any] = set()
    for entry in entries:
        if not isinstance(entry, Transaction) or not own(entry):
            continue
        if (place := entry_places._meta_location(entry)) in seen:
            continue  # a copy a plugin made
        seen.add(place)
        typed = written(entry) or entry
        if unheld_lots._through_equity(typed, options):
            continue
        for posting in unheld_lots._costed(entry):
            if unheld_lots._judged_account(posting.account, booking, options) and (
                form := _form(entry, typed, posting, options)
            ):
                asked.setdefault(id(entry), []).append(_Asked(entry, typed, posting, form))
    if not asked:
        return []
    failed: dict[tuple[str, str | None], datetime.date] = {}
    for entry in unbooked:
        for leg in entry.postings:
            commodity = getattr(leg.units, "currency", None)
            key = leg.account, commodity if isinstance(commodity, str) else None
            failed[key] = min(failed.get(key, entry.date), entry.date)

    def known(item: _Asked) -> bool:
        # Whether no entry that the ledger could not book may have opened the short.
        account, commodity = item.key
        days = [day for name in (commodity, None) if (day := failed.get((account, name))) is not None]
        return all(day > item.entry.date for day in days)

    books, found = _Books(), list[Unopened]()
    today: list[_Asked] = []
    left = sum(map(len, asked.values()))
    ahead = [entry for entry in entries if isinstance(entry, Transaction)]
    for number, entry in enumerate(ahead):
        for item in asked.pop(id(entry), ()):
            # Beside units held, a lot that is below zero is closed by a posting that names it (w1/792).
            if books.held[item.key].get(item.posting.cost, 0) >= 0:
                item.before = books.total(item.key)
            today.append(item)
            left -= 1
        books.add(entry)
        if today and (number + 1 == len(ahead) or ahead[number + 1].date != entry.date):
            for item in today:
                if item.before is not None and item.before >= 0 and known(item):
                    judged = _judged(item, books, ahead[number + 1 :], options)
                    found += [] if judged is None else [judged]
            today = []
        if not left and not today:
            break
    return found


def _judged(item: _Asked, books: _Books, ahead: Sequence[Any], options: Mapping[str, Any]) -> Unopened | None:
    """What to say of a posting whose account was not short before it, by the lots at the end of its day."""
    entry, posting, form = item.entry, item.posting, item.form
    cost, units = posting.cost, posting.units.number
    # Units may come back into a lot that was sold, as where the sale is undone. Or the sale that opened the short is
    # further down that day, and has closed the lot that this one opens.
    if any(_same_cost(sale.cost, cost) and item.day in (sale.cost.date, entry.date) for sale in books.sales[item.key]):
        return None
    shorts = _shorts(item, books, options)
    closed = _closed(item, books)
    held = None
    expired = posting.price.number == 0 if posting.price is not None else form is _Form.EXPIRY and item.is_option
    if form is _Form.SIGN or expired:
        lots = [
            lot
            for lot, number in books.held[item.key].items()
            if _same_cost(lot, cost) and number - (units if lot == cost else 0) >= units
        ]
        held = lots[0] if lots else None
    dated = (
        form is _Form.TRADE
        and item.day < entry.date - _SETTLED
        and any(
            leg.units.number < 0 or not _is_older(leg.cost, entry)
            for leg in unheld_lots._costed(entry)
            if leg is not posting
        )
    )
    refused = _refused(item, shorts, closed is not None and closed[1], held, dated=dated)
    if not (refused or shorts or closed or held):
        # Nothing in the ledger speaks for a short, so only what no usual purchase says is told of. Shares of an
        # employee plan, bonds with accrued interest and swapped coins say what a cover says.
        closes = item.is_option and (dated or form in (_Form.COVER, _Form.EXPIRY))
        if not closes and form is not _Form.SIGN:
            return None
    later = next(
        (
            other
            for other in ahead
            for leg in unheld_lots._costed(other)
            if (leg.account, leg.units.currency) == item.key and leg.units.number < 0 and leg.cost == cost
        ),
        None,
    )
    lots = [lot for lot, number in books.held[item.key].items() if number > (units if lot == cost else 0)]
    since = [lot.date for lot in lots if lot.date is not None]
    long = (item.before, min(since)) if item.before and since else None
    return Unopened(entry, item.typed, posting, form, shorts, closed, long, held, later, refused)


def _refused(item: _Asked, shorts: Sequence[Short], again: bool, held: Any | None, *, dated: bool) -> bool:
    """Whether the ledger leaves nothing else that the posting can be than a slip.

    `again` says that an entry just like this one closed such a short before,
    and `dated` that it names an earlier lot where the rest of it is new.
    """
    if item.form is _Form.SIGN:
        return held is not None
    if again or not item.is_option:
        # Shares of an employee plan come in at their value with the price paid behind `@`, vest and pay dividends,
        # and may be sold short somewhere else at that very value.
        return again
    if item.form is _Form.TRADE:
        # A put bought with its shares may cost what another was sold for, but not on the day that one was sold.
        return dated and any(short.cost.date == item.day for short in shorts)
    # What replaces a contract after a wash sale costs more than was paid for it.
    return held is not None or (item.form is not _Form.PAID and bool(shorts))


def _shorts(item: _Asked, books: _Books, options: Mapping[str, Any]) -> list[Short]:
    """The shorts open at the very cost of a posting that could be the one it is about, likeliest first.

    That is one of its commodity in another account, or of another of its kind
    in its own. What its own entry opens is none of them, as the new contract of
    a roll.
    """
    posting, form = item.posting, item.form
    account, commodity = item.key
    own: dict[tuple[str, str, Any], Decimal] = defaultdict(Decimal)
    for leg in unheld_lots._costed(item.entry):
        own[leg.account, leg.units.currency, leg.cost] += leg.units.number
    found: list[Short] = []
    for (name, other), lots in books.held.items():
        if unheld_lots._root(name) != options.get("name_assets", "Assets"):
            continue
        # An account may be named after the one commodity it holds.
        beside = account in (name, name.replace(other, commodity))
        kin = _alike(other, commodity) or (form is _Form.COVER and _is_option(other) == item.is_option)
        if other != commodity and not (beside and kin):
            continue
        for lot, number in lots.items():
            units = min(own[name, other, lot], Decimal(0)) - number
            if _same_cost(lot, posting.cost) and units >= posting.units.number:
                found.append(Short(name, other, units, lot))
    likeness = SequenceMatcher(b=commodity, autojunk=False)

    def apart(short: Short) -> tuple[Any, ...]:
        likeness.set_seq1(short.commodity)
        day = short.cost.date or datetime.date.min
        return -likeness.ratio(), day != item.day, day, short.account

    return sorted(found, key=apart)


def _closed(item: _Asked, books: _Books) -> tuple[Any, bool] | None:
    """The last entry that closed a short of the same units at the cost of a posting, and whether it says the same."""
    posting, last = item.posting, None

    def said(entry: Any) -> list[tuple[str, ...]]:
        # All but the dates of its lots, which one that closes nothing takes from its own day.
        return sorted(
            (leg.account, *(str(amount and (amount.number.normalize(), amount.currency)) for amount in leg[1:4]))
            for leg in entry.postings
        )

    for entry, leg in books.covers[item.key[1]]:
        if entry is item.entry or not _same_cost(leg.cost, posting.cost):
            continue
        if item.day not in (leg.cost.date, item.entry.date) or leg.units.number < posting.units.number:
            continue
        same = said(entry) == said(item.entry)
        if same or last is None or not last[1]:
            last = entry, same
    return last


def as_errors(found: Iterable[Unopened], errors: Iterable[Any]) -> list[UnopenedShort]:
    """The refused postings as errors of the load. An entry that it refuses for another reason keeps that refusal."""
    from beancount.core.data import Transaction

    failed = {
        entry_places._meta_location(error.entry)
        for error in errors
        if isinstance(getattr(error, "entry", None), Transaction)
    }
    return [
        UnopenedShort(item.posting.meta or item.entry.meta, lead(item), item.entry, item)
        for item in found
        if item.refused and entry_places._meta_location(item.entry) not in failed
    ]


def _leg(item: Unopened, account: str, commodity: str, cost: str, *, sign: str = "", price: str = "") -> str:
    units = format(item.posting.units.number, "f")
    return shlex.quote(f"{account} {sign}{units} {commodity} {cost}{price}")


def lead(item: Unopened) -> str:
    """What is wrong: `<account> is not short in <commodity> on <date>, so "<posting>" has no short to close`."""
    return f"{_not_short(item)}, so {_quoted(item)} has no short to close"


def _not_short(item: Unopened) -> str:
    return f"{item.account} is not short in {item.commodity} on {item.entry.date}"


def _quoted(item: Unopened) -> str:
    """The posting as typed, up to its cost."""
    line = unheld_lots._line(item.posting)
    leg = next((leg for leg in item.typed.postings if unheld_lots._line(leg) == line and leg.cost is not None), None)
    cost = lot_specs._lot_spec(item.posting.cost) if leg is None else _spec(leg.cost)
    return f'"{format(item.posting.units.number, "f")} {item.commodity} {cost}"'


def _spec(cost: Any) -> str:
    return unheld_lots.spec_text(cost) if hasattr(cost, "number_per") else lot_specs._lot_spec(cost)


def advice(
    item: Unopened, called: Callable[[Any], str], price: Callable[[Any], tuple[str, Decimal, str]], *, is_written: bool
) -> str:
    """What the posting may be about and how to write that, then what to record where it is none of them.

    `called` names an entry, and `price` gives a posting's price as typed.
    """
    account, commodity, posting = item.account, item.commodity, item.posting
    at = "" if posting.price is None else " {} {} {}".format(*_price_text(price(posting)))
    said: list[str] = []
    if item.held is not None:
        leg = _leg(item, account, commodity, lot_specs._lot_spec(item.held), sign="-", price=at)
        does = "sell it" if item.form is _Form.SIGN else "record that it expired"
        said.append(
            f"{account} holds {commodity} at that cost. To {does}, give the units up: {leg}, with no amount on the "
            "income posting."
        )
    elif item.form is _Form.SIGN:
        said.append("Units that are sold are given up, with a minus sign.")
    if item.shorts:
        shown, more = item.shorts[:_NAMED], len(item.shorts) - _NAMED
        listed = "; ".join(
            f"{name} is short {unheld_lots._and([short.text() for short in shown if short.account == name])}"
            for name in dict.fromkeys(short.account for short in shown)
        )
        first = shown[0]
        leg = _leg(item, first.account, first.commodity, lot_specs._lot_spec(first.cost), price=at)
        which = "that" if len(item.shorts) == 1 else "the first of them"
        said.append(
            f"{listed}{f' and {more} more' if more > 0 else ''}. "
            + (f"If this is to close {which}, change it to {leg}." if is_written else f"To close {which}, write {leg}.")
        )
    if item.closed is not None:
        said.append(
            f"{_first_upper(called(item.closed[0]))} closed a short of it at that cost already. "
            f"{'Take' if is_written else 'Leave'} this transaction out if it repeats that one."
        )
    if item.later is not None:
        said.append(
            f"{_first_upper(called(item.later))} gives {commodity} up at that cost later: if that opened the short, "
            "correct this date."
        )
    if item.held is None and item.form is not _Form.SIGN:
        spec = f"{{{format(posting.cost.number, 'f')} {posting.cost.currency}}}"
        opening = f"{_leg(item, account, commodity, spec, sign='-')} and {_money(item)} with no amount"
        said.append(f"{_when_opened(item, is_written=is_written)}: {opening}.")
        if any(short.commodity == commodity for short in item.shorts):
            said.append(
                f"If the short was moved to {account}, record that transfer {'too' if is_written else 'first'}."
            )
    if is_written:
        said.append("If these units are new, nothing is missing.")
    elif item.form is _Form.COVER and posting.price.number:
        said.append(f"If these units are new, leave out {shlex.quote(at.strip())}.")
    return " ".join(said)


def _when_opened(item: Unopened, *, is_written: bool) -> str:
    """Where the sale belongs that opened a short which the ledger does not show."""
    if item.before is not None:
        units, since = item.before
        return (
            f"{item.account} has held {format(units, 'f')} {item.commodity} since {since}, so a short of it is in "
            "another account, or the sale that opened it belongs before that day"
        )
    what = "another short" if item.closed is not None else "a short that is not recorded"
    record = "record the sale that opened it too" if is_written else "record first the sale that opened it"
    if _is_older(item.posting.cost, item.entry):
        when = f"on {item.posting.cost.date}"
    else:
        when = "on an earlier day or above this one in the file" if is_written else f"on {item.entry.date} or before"
    return f"If it closes {what}, {record}, {when}"


def _price_text(price: tuple[str, Decimal, str]) -> tuple[str, str, str]:
    sign, number, currency = price
    return sign, format(number, "f"), currency


def _first_upper(text: str) -> str:
    return text[:1].upper() + text[1:]


def _money(item: Unopened) -> str:
    """The account that the money of the sale to record went to: the one this entry pays from, if any."""
    for leg in item.entry.postings:
        if leg.cost is None and leg.units.currency == item.posting.cost.currency:
            if unheld_lots._root(leg.account) == unheld_lots._root(item.account):
                return shlex.quote(leg.account)
    return "an equity account such as 'Equity:Opening-Balances'"


def warnings(
    found: Iterable[Unopened], called: Callable[[Any], str], price: Callable[[Any], tuple[str, Decimal, str]]
) -> list[str]:
    """What is said of an accepted write whose posting may be meant to close a short that is not there."""
    said = []
    for item in found:
        title = "".join(f' "{text}"' for text in (item.entry.payee, item.entry.narration) if text)
        said.append(
            f"{_not_short(item)}, so the new transaction{title} closes no short with {_quoted(item)}: it adds a long "
            f"lot. {advice(item, called, price, is_written=True)}"
        )
    return said


class _Ahead(NamedTuple):
    """A posting of a write that books ahead of what gives units up at its cost, on its day in another file."""

    entry: Any  # as typed
    posting: Any  # as typed
    sale: Any
    #: The file of the sale, and its line there.
    place: tuple[Path, int]


class Early(NamedTuple):
    """One that closes the short which that sale opens (w1/796)."""

    ahead: _Ahead
    form: _Form | None
    #: The file at whose end the whole write books behind every such sale.
    into: Path
    refused: bool
    #: Whether another entry of the write has to stay ahead of a sale, as a purchase does.
    alone: bool = False

    @property
    def is_option(self) -> bool:
        return _is_option(self.ahead.posting.units.currency)


def early(proposal: Proposal) -> list[Early]:
    """What a write closes of shorts that are opened further down on the same day in another file (w1/796).

    Beancount books one day's transactions by line number, whichever file holds
    them. A cover that comes ahead of its sale opens a long lot, which the sale
    then closes: the lots, the balances and the income are right, and `report
    capital-gains` has neither a sale nor a cover to count. It is the mirror of
    a sale ahead of its purchase (w1/402).

    What the posting closes behind the sale is read from a load that has the
    write there, which only a write with such a sale pays for. So units that
    are a purchase wherever they stand are none of these, nor is what closes a
    short that the account had before. The rest is refused where Beancount
    refuses it for its place, blaming a cost or the sale, and where an option
    loses its gain from the report. Shares of an employee plan say what a cover
    of shares says, and are right ahead of their sale: those are written with a
    warning, and so is an option with no price, which changes no lot and no
    gain, but only which entry the report asks for one.
    """
    waiting = _ahead_of_a_sale(proposal)
    if not waiting:
        return []
    into = max((item.place for item in waiting), key=lambda place: place[1])[0]
    behind = proposal.appended_to(into)
    if behind is None:
        return []
    failed = set[int | None]()
    for error in behind.errors:
        path, line = behind.place(error.source or {})
        starts = (start for start in proposal.own_written if path == proposal.target and start <= line)
        failed.add(max(starts, default=None))
    if None in failed:
        return []  # The ledger's own entries do not book with the write there.
    closing = unheld_lots._closing(behind.entries, _account)
    found = []
    closes = dict[int, int]()  # the lines of the postings that close units there, each with that of its entry
    for start in proposal.own_written:
        entry = behind.transactions.get((proposal.target, start))
        for leg in unheld_lots._costed(entry) if entry is not None else ():
            path, line = behind.place(leg.meta or {})
            if path == proposal.target and closing[id(leg)]:
                closes[line] = start
    for item in waiting:
        start, line = item.entry.meta["lineno"], item.posting.meta["lineno"]
        if start in failed or line not in closes:
            continue
        booked = behind.transactions[proposal.target, start]
        legs = [leg for leg in unheld_lots._costed(booked) if behind.place(leg.meta or {})[1] == line]
        form = _form(booked, item.entry, legs[0], proposal.options)
        is_option = _is_option(item.posting.units.currency)
        if start in proposal.failed or _breaks_a_sale(proposal, item):
            # Of shares at a stated cost and no gain, more may have been sold than were bought first.
            if not (is_option or form is _Form.COVER or _names_no_cost(item.posting)):
                continue
            refused = True
        elif form is _Form.COVER:
            refused = is_option and not proposal.imported
        elif is_option and form in (_Form.EXPIRY, _Form.PAID, _Form.TRADE):
            refused = False
        else:
            continue
        found.append(Early(item, form, into, refused))
    # What opens a lot here and closes a short there is a purchase, but for the postings found that can be nothing else.
    turned = closes.keys() - _closes(proposal) - {item.ahead.posting.meta["lineno"] for item in found if item.is_option}
    apart = {closes[line] for line in turned} | (failed - proposal.failed)
    apart -= {item.ahead.entry.meta["lineno"] for item in found if item.refused}
    return [item._replace(alone=bool(apart)) for item in found]


def _closes(proposal: Proposal) -> set[int]:
    """The lines of the postings of a write that close units its account has before them."""
    closing = unheld_lots._closing(proposal.entries, _account)
    return {
        leg.meta["lineno"]
        for entry in proposal.own_transactions
        for leg in unheld_lots._costed(entry)
        if closing[id(leg)] and "lineno" in (leg.meta or {})
    }


def _account(leg: Any) -> str:
    return str(leg.account)


def _key(leg: Any) -> _Key:
    return leg.account, leg.units.currency


def _ahead_of_a_sale(proposal: Proposal) -> list[_Ahead]:
    """The postings of a write that may close a short which another file opens further down on that day, each with the
    last entry there that gives units up at its cost. One that closes units its account has before it is left out."""
    from beancount.core.data import Transaction

    taken = [
        (entry, leg)
        for entry in proposal.own_written.values()
        for leg in entry.postings
        if leg.cost is not None and unheld_lots._units(leg) > 0 and _may_cover(leg)
    ]
    if not taken:
        return []
    days = {entry.date for entry, _ in taken}
    # What booking has an error on lacks the postings that it could not book, so it is read as typed.
    sales = {
        entry_places._meta_location(entry): entry
        for entry in [*proposal.entries, *_failed_entries(proposal.load_errors)]
        if entry.date in days and isinstance(entry, Transaction)
    }
    found: list[_Ahead] = []
    for entry, posting in taken:
        wanted = lot_specs._cost_terms(posting.cost, posting.units)
        later = []
        for sale in sales.values():
            if sale.date != entry.date or (sale.meta.get("lineno") or 0) < entry.meta["lineno"]:
                continue
            path = proposal.real(sale.meta.get("filename")).resolve()
            if path == proposal.target or path not in proposal.original_lines:
                continue
            if any(
                lot_specs._lot_matches(wanted, lot_specs._cost_terms(leg.cost, leg.units, sale.date))
                for leg in _given(sale, _key(posting))
            ):
                later.append(_Ahead(entry, posting, sale, (path, sale.meta["lineno"])))
        found += [max(later, key=lambda item: item.place[1])] if later else []
    if not found:
        return []
    closes = _closes(proposal)
    return [item for item in found if item.posting.meta["lineno"] not in closes]


def _may_cover(posting: Any) -> bool:
    """Whether units taken in at a cost can be told from a purchase: shares, bonds and coins with a cost and no price
    are one."""
    return posting.price is not None or _names_no_cost(posting) or _is_option(str(posting.units.currency))


def _names_no_cost(posting: Any) -> bool:
    """Whether a posting as typed leaves its cost to the lot that it closes."""
    return lot_specs._cost_terms(posting.cost, posting.units)[0] is None


def _given(entry: Any, key: _Key) -> list[Any]:
    """The postings of an entry that give up units of a commodity at a cost."""
    return [leg for leg in entry.postings if leg.cost is not None and unheld_lots._units(leg) < 0 and _key(leg) == key]


def _failed_entries(errors: Iterable[Any]) -> list[Any]:
    from beancount.core.data import Transaction

    return [error.entry for error in errors if isinstance(getattr(error, "entry", None), Transaction)]


def _breaks_a_sale(proposal: Proposal, item: _Ahead) -> bool:
    """Whether the write makes an entry of the ledger fail that gives up the same units."""
    broken = [
        number
        for number, error in enumerate(proposal.load_errors)
        for entry in _failed_entries([error])
        if not proposal.own(entry) and _given(entry, _key(item.posting))
    ]
    return bool(broken) and not proposal.standing(proposal.load_errors).keys() >= set(broken)


class EarlyCoverRejected(CandidateRejected):
    """Postings that would close a short before the sale of the same day that opens it, which a write refuses
    (w1/796). `--into` the file of that sale appends behind it; the destination is never picked silently."""

    def __init__(self, found: Sequence[Early], proposal: Proposal) -> None:
        records = []
        for item in found:
            lead, deed = _books_ahead(item, proposal, "would book")
            again = "rerun it by itself" if item.alone else "rerun"
            records.append(
                _ErrorRecord(
                    "early cover",
                    f"Proposed append (not written): {lead}. Beancount books one day's transactions by line number, "
                    "whichever file holds them, so it finds too little of the short to close there.",
                    item.ahead.posting.meta["lineno"],
                    [f"Append it after that {deed}: {_behind(item, proposal, again)}."],
                    proposal.target,
                )
            )
        super().__init__(
            "A posting would close a short before the sale that opens it, made the same day in another file; nothing "
            "was written.",
            details=_collapse_repeats(records),
            locations=[(proposal.target, record.lineno) for record in records],
            records=records,
        )


def _books_ahead(item: Early, proposal: Proposal, books: str) -> tuple[str, str]:
    """`The posting "<units> <cost>" in <account> on <date> <books> ahead of that day's sale at <file>:<line>`, and
    what that sale is: one, a transfer or a split."""
    entry, leg, sale, (path, line) = item.ahead
    deed = unheld_lots._deed(sale, _given(sale, _key(leg)), proposal.options)[0]
    posting = f"{format(leg.units.number, 'f')} {leg.units.currency} {_spec(leg.cost)}"
    where = f"in {leg.account} on {entry.date} {books} ahead of that day's {deed} at {path}:{line}"
    return f'The posting "{posting}" {where}', deed


def _behind(item: Early, proposal: Proposal, again: str) -> str:
    """How to put the entry behind that sale."""
    into = os.path.relpath(item.into, proposal.ledger.parent)
    if is_encrypted_member(item.into):
        return f"{into} is encrypted, and bea does not write to it, so add it there by hand"
    return f"{again} with --into {shlex.quote(into)}"


def early_warnings(proposal: Proposal) -> list[str]:
    """What is said of an accepted write that has a posting ahead of the sale whose short it may close (w1/796)."""
    said = []
    for item in proposal.early_covers:
        lead, deed = _books_ahead(item, proposal, "books")
        move = f"move it below that {deed}, or {_behind(item, proposal, 'write it')} instead"
        if item.form is not _Form.COVER:
            text = (
                f"the lots and the income are right, but `report capital-gains` asks for the price of that {deed}. "
                f"To have it ask for this one's, {move}."
            )
        elif item.is_option:
            text = f"`report capital-gains` lists no cover. To have it listed, {move}."
        else:
            text = (
                f"if it closes the short opened there, `report capital-gains` lists no cover, so {move}. If the units "
                "given up there are these, nothing is missing."
            )
        said.append(f"{lead}, which then closes it: {text}")
    return said

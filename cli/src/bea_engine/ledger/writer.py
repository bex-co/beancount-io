"""Write beancount directives to local .bean files."""

from __future__ import annotations

import datetime
import re
import unicodedata
from collections.abc import Callable, Iterable
from contextlib import contextmanager
from contextvars import ContextVar
from decimal import Context, Decimal
from pathlib import Path
from typing import Any, NamedTuple, cast

from beancount.core import account as beancount_account
from beancount.core.amount import Amount as BcAmount
from beancount.core.data import (
    Balance,
    Booking,
    Close,
    Commodity,
    Custom,
    Document,
    Event,
    Note,
    Open,
    Pad,
    Posting,
    Price,
    Query,
    Transaction,
)
from beancount.core.position import Cost, CostSpec, cost_to_str
from beancount.core.number import MISSING
from beancount.parser.printer import EntryPrinter
from beancount.utils import misc_utils

from bea_engine.ledger import write as ledger_write
from bea_engine.ledger.models import (
    BalanceDirective,
    CloseDirective,
    CommodityDirective,
    CustomDirective,
    CustomDirectiveValueAccount,
    CustomDirectiveValueAmount,
    CustomDirectiveValueBoolean,
    CustomDirectiveValueDate,
    CustomDirectiveValueNumber,
    CustomDirectiveValueText,
    DocumentDirective,
    EventDirective,
    NoteDirective,
    OpenDirective,
    PadDirective,
    PriceDirective,
    TransactionDirective,
    TransactionHeader,
)
from bea_engine.ledger.text import single_line
from bea_engine import protocol


class _ValueType(NamedTuple):
    value: object
    dtype: type


escape_string: Callable[[str], str] = misc_utils.escape_string

TOTAL_PRICE_META = "__bea_total_price__"
"""Posting meta key carrying a `@@` total the Beancount object cannot hold.

Posting.price is always a unit price, so a parsed `@@` total would print
back as `@` with a divided, possibly repeating value. The stash rides the
`__` never-write convention — the printer, `metadata_for_write`, and
`metadata_to_json` all skip it — and only `DirectivePrinter` reads it.
The value is a Beancount Amount. A ledger file cannot smuggle the key in:
metadata names there are lowercase without leading underscores.
"""


class DirectivePrinter(EntryPrinter):
    """Preserve directive values when printing new writes or query exports.

    This only prepares values for Beancount syntax. Input normalization belongs
    to `format_entry`: an export must retain existing multiline ledger strings.
    """

    def __call__(self, entry: Any) -> str:
        fields = {
            Note: ("comment",),
            Document: ("filename",),
            Event: ("type", "description"),
            Custom: ("type",),
            Query: ("name", "query_string"),
        }.get(type(entry), ())
        if fields:
            entry = entry._replace(**{field: escape_string(getattr(entry, field)) for field in fields})
        if isinstance(entry, Open) and entry.currencies:
            # A one-letter currency needs a space before a comma (w5/1019).
            last = len(entry.currencies) - 1
            entry = entry._replace(
                currencies=[f"{c} " if len(c) == 1 and i < last else c for i, c in enumerate(entry.currencies)]
            )
        if isinstance(entry, Custom):
            previous = [None, *(v.value for v in entry.values)]
            entry = entry._replace(
                values=[
                    _ValueType(escape_string(v.value) if v.dtype is str else _custom_value(v.value, before), v.dtype)
                    for v, before in zip(entry.values, previous, strict=False)
                ]
            )
        entry = entry._replace(meta=_fixed_point_metadata(entry.meta))
        if isinstance(entry, Transaction):
            # Upstream quotes a lot label but never escapes it. Cost and
            # CostSpec are both namedtuples; copy rather than mutate the input.
            entry = entry._replace(
                postings=[
                    _escape_cost_label(p)._replace(meta=_fixed_point_metadata(p.meta) if p.meta else p.meta)
                    for p in entry.postings
                ]
            )
        text = str(super().__call__(entry))  # type: ignore[no-untyped-call]
        if isinstance(entry, Transaction) and not (entry.payee or entry.narration or entry.tags or entry.links):
            # Upstream writes `<date> <flag> ` with nothing after the flag;
            # `git diff --check` flags that space (w1/295). Any other header
            # is left alone: a multiline payee or narration ends its first
            # line inside the string, with the ledger's own spaces (w1/300).
            first, separator, rest = text.partition("\n")
            return first.removesuffix(" ") + separator + rest
        return text

    def render_posting_strings(self, posting: Any) -> tuple[str, str, str]:
        flag_account, position_str, weight_str = self._posting_strings(posting)
        return flag_account, _separate_one_letter_currencies(position_str), weight_str

    def _posting_strings(self, posting: Any) -> tuple[str, str, str]:
        price = posting.price
        if price is not None and price is not MISSING and getattr(price, "currency", None) is MISSING:
            # So is a stated price whose currency the transaction determines:
            # a native importer's `2 HOOL @ 5` printed the sentinel class and
            # the row was refused (w5/1016). Left bare, it is inferred again.
            marker = "\u0000price"
            flag_account, position_str, weight_str = self.render_posting_strings(
                posting._replace(price=BcAmount(price.number, marker))
            )
            return flag_account, position_str.replace(f" {marker}", "", 1), weight_str.replace(f" {marker}", "")
        units = posting.units
        if units is not None and units is not MISSING and getattr(units, "currency", None) is MISSING:
            # A stated number with its currency left to interpolation: upstream
            # prints the sentinel class, which no ledger can hold (w5/926).
            placeholder = " \u0000currency"
            flag_account, position_str, weight_str = super().render_posting_strings(  # type: ignore[no-untyped-call]
                posting._replace(units=BcAmount(units.number, placeholder.strip()))
            )
            return flag_account, position_str.replace(placeholder, "", 1), weight_str
        flag_account, position_str, weight_str = super().render_posting_strings(posting)  # type: ignore[no-untyped-call]
        if isinstance(posting.cost, CostSpec):
            dropped = cost_to_str(posting.cost, self.dformat, True)  # type: ignore[no-untyped-call]
            faithful = _cost_spec_text(posting.cost, self.dformat)
            if faithful != dropped:
                position_str = position_str.replace(f"{{{dropped}}}", f"{{{faithful}}}", 1)
        elif isinstance(posting.cost, Cost) and posting.cost.label == "":
            # A booked cost is what a loaded ledger holds, so query exports and
            # a native importer's resolved lots reach here; upstream drops its
            # empty label, merging a lot the ledger kept apart (w5/915).
            booked = posting.cost
            spec = CostSpec(booked.number, None, booked.currency, booked.date, booked.label, False)
            dropped = cost_to_str(booked, self.dformat, True)  # type: ignore[no-untyped-call]
            position_str = position_str.replace(f"{{{dropped}}}", f"{{{_cost_spec_text(spec, self.dformat)}}}", 1)
        total = (posting.meta or {}).get(TOTAL_PRICE_META)
        if total is None:
            return flag_account, position_str, weight_str
        # Only a posting that holds a unit price has one to strip, and it is
        # the trailing one. A structured row carries the total alone, and
        # splitting there landed inside a lot label such as "AAPL @ Schwab".
        if posting.price is not None:
            position_str = position_str.rpartition(" @ ")[0] or position_str
        return flag_account, f"{position_str} @@ {total.to_string(self.dformat_max)}", weight_str


class _FixedPointDecimal(Decimal):
    """A Decimal that prints as fixed-point text, never `1E-8`.

    The upstream printer renders scalar metadata and custom values with
    `str()`, which switches to scientific notation below 1E-6; Beancount then
    reads `1E-8` back as the number 1 in commodity `E-8`.
    """

    def __str__(self) -> str:
        return format(self, "f")


def _fixed_point(value: Any) -> Any:
    return _FixedPointDecimal(value) if isinstance(value, Decimal) else value


class _CustomValueDecimal(Decimal):
    """A `custom` value that prints fixed-point, at its own exact precision.

    `__format__` is overridden as well as `__str__` because an Amount value
    renders through the display formatter (`'{:f}'.format(number)`), not `str`.
    """

    def __str__(self) -> str:
        return Decimal.__format__(self, "f")

    def __format__(self, spec: str, context: Context | None = None, /) -> str:
        del spec, context  # Every custom value is written at its own exact precision.
        return self.__str__()


class _SubtrahendDecimal(_CustomValueDecimal):
    """A `custom` value after a number: parenthesized when negative.

    Custom values are printed space-separated, and Beancount's grammar reads
    `NUMBER - NUMBER` as a subtraction: `custom "goal" 5 -2` reloads as the
    single value `3`. A parenthesized value is its own value (`5 (-2)` reloads
    as `5` and `-2`). Nothing else can be subtracted from, so a negative value
    anywhere else is written bare: rustledger, which the hosted ledger reads
    with, refuses `(-5000.00) USD` as an amount, and every income budget is
    stored negative (w1/454).
    """

    def __str__(self) -> str:
        text = super().__str__()
        return f"({text})" if self.is_signed() else text


def _unsigned_zero(value: Decimal) -> Decimal:
    """Zero without a sign: `-0.00` would be written signed but reloads as `0.00` (w5/729)."""
    return value.copy_abs() if value.is_zero() else value


def _custom_value(value: Any, previous: Any) -> Any:
    """One custom value, rendered so the written line reloads as the same value after `previous`."""
    render = _SubtrahendDecimal if isinstance(previous, Decimal) else _CustomValueDecimal
    if isinstance(value, BcAmount) and isinstance(value.number, Decimal):
        return value._replace(number=render(_unsigned_zero(value.number)))
    if isinstance(value, Decimal):
        return render(_unsigned_zero(value))
    return value


_QUOTED = re.compile(r'"(?:[^"\\]|\\.)*"')
_ONE_LETTER_BEFORE_PUNCTUATION = re.compile(r"(?<=[\s{])([A-Z])(?=[,}])")


def _separate_one_letter_currencies(text: str) -> str:
    """`{5 X, 2024-01-02}` with the space Beancount needs after a one-letter currency.

    Its lexer reads `X,` and `X}` as one invalid token, so a valid `{5 X }`
    or `{5 X , 2024-01-02, "A"}` printed without the space was refused on
    write and broke `PRINT` exports (w5/1019). Quoted labels stay as written.
    """
    pieces = []
    position = 0
    for quoted in _QUOTED.finditer(text):
        pieces.append(_ONE_LETTER_BEFORE_PUNCTUATION.sub(r"\1 ", text[position : quoted.start()]))
        pieces.append(quoted.group())
        position = quoted.end()
    pieces.append(_ONE_LETTER_BEFORE_PUNCTUATION.sub(r"\1 ", text[position:]))
    return "".join(pieces)


def _cost_spec_text(cost: Any, dformat: Any) -> str:
    """A CostSpec rendered without losing what upstream's printer drops.

    `beancount.core.position.cost_to_str` prints a cost's currency only
    alongside a number, so a currency-only constraint (`{EUR}`) renders as the
    empty `{}` — a different lot selector, silently accepted by validation.
    Keep an explicit per-unit zero beside a total: `{0 # total CUR}` means
    `{{total CUR}}`, whereas `{# total CUR}` leaves the unit cost to interpolate.
    Likewise a missing total keeps its `#` interpolation marker.
    """
    parts: list[str] = []
    amounts: list[str] = []
    total = cost.number_total if isinstance(cost.number_total, Decimal) else None
    per = cost.number_per if isinstance(cost.number_per, Decimal) else None
    if per is not None:
        amounts.append(dformat.format(per))
    if total is not None or cost.number_total is MISSING:
        amounts.append("#")
        if total is not None:
            amounts.append(dformat.format(total))
    if isinstance(cost.currency, str):
        amounts.append(cost.currency)
    if amounts:
        parts.append(" ".join(amounts))
    if cost.date:
        parts.append(cost.date.isoformat())
    if cost.label is not None:
        parts.append(f'"{cost.label}"')
    if cost.merge:
        parts.append("*")
    return ", ".join(parts)


def _fixed_point_metadata(meta: dict[str, Any] | None) -> dict[str, Any]:
    return {key: _fixed_point(value) for key, value in (meta or {}).items()}


#: A short lot by what names it: account, commodity, label, then the cost's number, currency and date.
ShortLot = tuple[str, str, str, Decimal | None, str | None, datetime.date | None]

#: Asks which lots the ledger being written holds short on a date (None: at its end); set around a write.
_SHORT_LOT_LABELS: ContextVar[Callable[[datetime.date | None], frozenset[ShortLot]]] = ContextVar(
    "short_lot_labels", default=lambda _date: frozenset()
)


#: The `(account, label)` short lots the entries normalized so far in this write open, for a cover that
#: follows its opening in the same batch; None outside a write that tracks them (w5/983).
BATCH_SHORT_LABELS: ContextVar[set[tuple[str, str]] | None] = ContextVar("batch_short_labels", default=None)


def _cost_parts(cost: Any, units: Any = None) -> tuple[Decimal | None, str | None, datetime.date | None]:
    """A cost's per-unit number, currency and date; a total is spread over the units as booking does (w5/1006)."""
    number = getattr(cost, "number", None)
    if number is None:
        number = getattr(cost, "number_per", None)
    total = getattr(cost, "number_total", None)
    count = getattr(units, "number", None)
    if isinstance(total, Decimal) and isinstance(count, Decimal) and count:
        number = ((number if isinstance(number, Decimal) else Decimal(0)) * abs(count) + total) / abs(count)
    elif isinstance(total, Decimal):
        number = None
    currency = getattr(cost, "currency", None)
    date = getattr(cost, "date", None)
    return (
        number if isinstance(number, Decimal) else None,
        currency if isinstance(currency, str) and currency else None,
        date if isinstance(date, datetime.date) else None,
    )


def held_short_lots(entries: Iterable[Any]) -> Callable[[datetime.date | None], frozenset[ShortLot]]:
    """The labelled lots the entries leave short, by full cost, as of a date.

    Netting by label alone let a long at another cost hide a real short, and
    netting over the whole ledger hid a short a later cover had already closed
    by the end, though a backdated cover meets it (w5/1001).
    """
    transactions = [entry for entry in entries if isinstance(entry, Transaction)]
    memo: dict[datetime.date | None, frozenset[ShortLot]] = {}

    def as_of(date: datetime.date | None) -> frozenset[ShortLot]:
        if date not in memo:
            nets: dict[ShortLot, Decimal] = {}
            for entry in transactions:
                if date is not None and entry.date > date:
                    continue
                for posting in entry.postings:
                    label = getattr(posting.cost, "label", None)
                    if not label or posting.units is None or posting.units.number is None:
                        continue
                    key = (posting.account, posting.units.currency, label, *_cost_parts(posting.cost, posting.units))
                    nets[key] = nets.get(key, Decimal(0)) + posting.units.number
            memo[date] = frozenset(key for key, net in nets.items() if net < 0)
        return memo[date]

    return as_of


def _covers_short(posting: Posting, label: str, held: frozenset[ShortLot]) -> bool:
    """Whether the lot this positive posting names, as far as it states it, is one that is short."""
    number, currency, date = _cost_parts(posting.cost, posting.units)
    units = posting.units
    commodity = getattr(units, "currency", None)
    return any(
        (account, held_commodity, held_label) == (posting.account, commodity, label)
        and number in (None, held_number)
        and currency in (None, held_currency)
        and date in (None, held_date)
        for account, held_commodity, held_label, held_number, held_currency, held_date in held
    )


@contextmanager
def short_lot_labels(entries: Callable[[], Iterable[Any]]) -> Any:
    """Make the ledger's short labelled lots known to `normalize_entry_strings` for one write (w5/925).

    `entries` is called at most once, and only when a positive posting carries a
    lot label, so a write that has none never reads the ledger for this.
    """
    memo: list[Callable[[datetime.date | None], frozenset[ShortLot]]] = []

    def labels(date: datetime.date | None) -> frozenset[ShortLot]:
        if not memo:
            memo.append(held_short_lots(entries()))
        return memo[0](date)

    token = _SHORT_LOT_LABELS.set(labels)
    batch = BATCH_SHORT_LABELS.set(set())
    try:
        yield
    finally:
        BATCH_SHORT_LABELS.reset(batch)
        _SHORT_LOT_LABELS.reset(token)


def normalize_entry_strings(entry: Any) -> Any:
    """Flatten untrusted directive text and metadata without mutating the input.

    Source filenames describe real paths, so they are left intact. Other string
    fields that agents type (payee, narration, cost label, note comment, event
    description, custom text) flatten CR/LF to spaces so every write stays one
    ledger line.
    """

    def metadata(meta: dict[str, Any] | None) -> dict[str, Any]:
        return {
            key: single_line(value) if isinstance(value, str) and key != "filename" else value
            for key, value in (meta or {}).items()
        }

    def posting_strings(posting: Posting, date: datetime.date | None) -> Posting:
        # A lot label sits right before `@ price`, where a bidi override would
        # reorder how the rest of the row reads; it was written raw (w5/542).
        # A reduction's label is the exception: it selects an existing lot,
        # so escaping it would select nothing — it is matched, and written,
        # exactly as typed (w5/733).
        cost: Any = posting.cost
        units: Any = posting.units
        known = units is not None and units is not MISSING and getattr(units, "number", MISSING) is not MISSING
        label = getattr(cost, "label", None)
        # A short lot this write opens is remembered as it passes, so a cover
        # later in the same batch is not flattened into another lot's label
        # (w5/983).
        batch_short = BATCH_SHORT_LABELS.get()
        if known and units.number < 0 and isinstance(label, str) and label and batch_short is not None:
            batch_short.add((posting.account, label))
        # Negative units sell a lot; positive units cover one only when the
        # ledger holds that short lot, which only the ledger can say (w5/925).
        # Asked only for a labelled positive posting: any other write never
        # reads the ledger for this.
        # An inferred quantity has no sign yet, so the posting may be the sale
        # selecting that lot: its label is kept as typed rather than risk
        # selecting nothing and opening a short instead (w5/1085).
        reduction = not known or (
            units.number < 0
            or (
                units.number > 0
                and isinstance(label, str)
                and bool(label)
                and (
                    (posting.account, label) in (batch_short or ())
                    or _covers_short(posting, label, _SHORT_LOT_LABELS.get()(date))
                )
            )
        )
        if not reduction and isinstance(getattr(cost, "label", None), str):
            posting = posting._replace(cost=cost._replace(label=single_line(cost.label)))
        return posting._replace(meta=metadata(posting.meta))

    entry = entry._replace(meta=metadata(entry.meta))
    if isinstance(entry, Transaction):
        entry = entry._replace(
            payee=single_line(entry.payee) if entry.payee is not None else None,
            narration=single_line(entry.narration) if entry.narration is not None else None,
            postings=[posting_strings(posting, entry.date) for posting in entry.postings],
        )
    elif isinstance(entry, Note):
        entry = entry._replace(comment=single_line(entry.comment))
    elif isinstance(entry, Event):
        entry = entry._replace(type=single_line(entry.type), description=single_line(entry.description))
    elif isinstance(entry, Custom):
        entry = entry._replace(
            type=single_line(entry.type),
            values=[
                value._replace(value=single_line(value.value)) if isinstance(value.value, str) else value
                for value in entry.values
            ],
        )
    return entry


def _escape_cost_label(posting: Posting) -> Posting:
    cost = posting.cost
    label = getattr(cost, "label", None)
    if cost is None or not isinstance(label, str):
        return posting
    return posting._replace(cost=cost._replace(label=escape_string(label)))


def nfc_entry_accounts(entry: Any) -> Any:
    """The entry with every account name in NFC, so new directives are canonical.

    Reads normalize to NFC before parsing, so a newly written NFD name would
    compare unequal to the identical account until the next load; emitting NFC
    keeps the file canonical from the first write. Untouched entries pass
    through unchanged.
    """
    if isinstance(entry, Transaction):
        postings = [
            posting._replace(account=unicodedata.normalize("NFC", posting.account)) for posting in entry.postings
        ]
        return entry._replace(postings=postings)
    if isinstance(entry, Pad):
        fields: dict[str, Any] = {"account": unicodedata.normalize("NFC", entry.account)}
        if entry.source_account is not None:
            fields["source_account"] = unicodedata.normalize("NFC", entry.source_account)
        return entry._replace(**fields)
    if isinstance(entry, (Open, Close, Balance, Note, Document)):
        return entry._replace(account=unicodedata.normalize("NFC", entry.account))
    if isinstance(entry, Custom):
        values = []
        for v in entry.values:
            if v.dtype is beancount_account.TYPE and isinstance(v.value, str):
                values.append(v._replace(value=unicodedata.normalize("NFC", v.value)))
            else:
                values.append(v)
        return entry._replace(values=values)
    return entry


def format_entry(entry: Any) -> str:
    """Normalize new directive input and print it without changing the entry."""
    entry = nfc_entry_accounts(entry)
    entry = normalize_entry_strings(entry)
    rendered = DirectivePrinter()(entry)  # type: ignore[no-untyped-call]
    first, separator, rest = rendered.partition("\n")
    if isinstance(entry, Open | Balance):
        # The upstream printer pads opens and balances to 47 columns. bean-format
        # leaves an open's spaces untouched and would carry a balance's padding
        # into every other line's alignment, so both start from a single space.
        # Metadata lines are unchanged.
        first = first.replace(f"{entry.account:47}", entry.account, 1)
    elif isinstance(entry, Price):
        # Likewise 22 columns each for the commodity and the amount.
        first = re.sub(r" {2,}", " ", first.replace(f"{entry.currency:<22}", entry.currency, 1))
    return first + separator + rest


def _append(
    file_path: Path,
    *texts: str,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
    stages_pad: bool = False,
    validated: list[str] | None = None,
    noted: list[tuple[int, str]] | None = None,
) -> list[str]:
    return ledger_write.append(
        file_path,
        list(texts),
        allow_errors=allow_errors,
        into=into,
        snapshot=snapshot,
        stages_pad=stages_pad,
        validated=validated,
        rounded=noted,
        swapped=noted,
    )


def format_transaction(directive: TransactionHeader, *, loaded: bool = False) -> str:
    """A transaction model as Beancount text.

    `loaded` renders an entry the ledger already holds as it holds it: the
    write sanitizer turned a TAB into a literal `\\x09` and a line break into
    a space, so `list --details` showed strings that parse back as others (w5/834).
    """
    postings = []
    for p in directive.postings:
        # The schema forbids price and price_total together; a total travels
        # as a stash because a Beancount Posting cannot hold one.
        # A loaded `@ USD` whose number never resolved prints as written.
        price = (
            BcAmount(p.price.number if p.price.number is not None else MISSING, p.price.currency)  # type: ignore[arg-type]
            if p.price
            else None
        )
        meta = ledger_write.metadata_for_write(p.meta)
        if p.price_total is not None:
            price = None
            meta[TOTAL_PRICE_META] = BcAmount(p.price_total.number, p.price_total.currency)
        # A null number interpolates at booking, as the flag spelling does;
        # the printer reads MISSING, not None (w5/801). So does one a listing
        # marks `inferred` when it is written, so booking infers it again
        # rather than the file gaining its quotient as a literal (w5/1018,
        # w1/327). Shown as loaded (`--details`), an inferred amount keeps its
        # booked number, except an undated lot's quantity: a stated number
        # would date the lot natively (w5/1088). A booked quotient shows at
        # the transaction's own precision: as a literal, its 26 decimals became
        # the currency's in every report of the text pasted back (w1/453).
        # Where that precision leaves a residue the pasted text does not
        # tolerate, `-100 USD` beside `@@ 100 USD`, the leg is open (w1/615).
        left_open = p.units is not None and (
            p.units.number is None
            or (p.units.inferred and (not loaded or (p.cost is not None and p.cost.date is None)))
            or p.units.reloads_open
        )
        number = p.units.number if p.units is not None else None
        if loaded and p.units is not None and p.units.settled is not None:
            number = p.units.settled
        cost = None
        if p.cost is not None:
            # A total with no per-unit number is a total cost, `{{total}}`, as
            # `add transaction --json` reports one. Writing `{# total}` instead
            # would leave the per-unit cost to interpolate, a second unknown
            # beside an amount-less balancing leg.
            per = Decimal(0) if p.cost.number is None and p.cost.number_total is not None else p.cost.number
            cost = CostSpec(per, p.cost.number_total, p.cost.currency, p.cost.date, p.cost.label, False)
        postings.append(
            Posting(
                account=p.account,
                units=BcAmount(cast(Decimal, MISSING if left_open else number), p.units.currency) if p.units else None,
                cost=cost,
                price=price,
                flag=p.flag,
                meta=meta,
            )
        )
    entry = Transaction(
        meta=ledger_write.metadata_for_write(directive.meta),
        date=directive.date,
        flag=directive.flag,
        payee=directive.payee,
        narration=directive.narration,
        tags=frozenset(directive.tags),
        links=frozenset(directive.links),
        postings=postings,
    )
    if loaded:
        return str(DirectivePrinter()(entry))  # type: ignore[no-untyped-call]
    return str(format_entry(entry))


def write_transaction(
    file_path: Path, directive: TransactionDirective, *, allow_errors: bool = False, into: Path | None = None
) -> list[str]:
    return _append(file_path, format_transaction(directive), allow_errors=allow_errors, into=into)


def write_transactions(
    file_path: Path,
    directives: list[TransactionDirective],
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    noted: list[tuple[int, str]] | None = None,
) -> list[str]:
    """Append a batch in one open/write. Byte-identical to writing them one at a time.

    `noted` collects what `append` says of one of them, by its line: its `rounded` and `swapped`.
    """
    texts = (format_transaction(d) for d in directives)
    return _append(file_path, *texts, allow_errors=allow_errors, into=into, noted=noted)


def _open_entry(directive: OpenDirective) -> Open:
    """An open model as the entry `write_open` appends, its booking method refused if Beancount cannot use it."""
    booking = None
    if directive.booking is not None:
        # Beancount declares AVERAGE but rejects every reduction booked with
        # it, so an account opened that way could buy and never sell.
        choices = ", ".join(member.name for member in Booking if member is not Booking.AVERAGE)
        if directive.booking == Booking.AVERAGE.name:
            raise protocol.UsageError(
                "Booking method 'AVERAGE' is not supported by Beancount: an account opened with it "
                f"can never reduce a position. Choose one of: {choices}."
            )
        try:
            booking = Booking[directive.booking]
        except KeyError as exc:
            raise protocol.UsageError(
                f"Unknown booking method {directive.booking!r}. Choose one of: {choices}."
            ) from exc
    return Open(
        meta=ledger_write.metadata_for_write(directive.meta),
        date=directive.date,
        account=directive.account,
        currencies=directive.currencies if directive.currencies else [],
        booking=booking,
    )


def write_open(
    file_path: Path,
    directive: OpenDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_close(
    file_path: Path,
    directive: CloseDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
    validated: list[str] | None = None,
) -> list[str]:
    return _append(
        file_path,
        retry_safe_text(directive),
        allow_errors=allow_errors,
        into=into,
        snapshot=snapshot,
        validated=validated,
    )


def write_balance(
    file_path: Path,
    directive: BalanceDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    entry = Balance(
        meta={},
        date=directive.date,
        account=directive.account,
        amount=BcAmount(directive.amount.number, directive.amount.currency),
        tolerance=directive.tolerance,
        diff_amount=None,
    )
    return _append(file_path, format_entry(entry), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_pad(
    file_path: Path,
    directive: PadDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(
        file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot, stages_pad=True
    )


def retry_safe_text(
    directive: OpenDirective
    | CommodityDirective
    | CloseDirective
    | PadDirective
    | NoteDirective
    | EventDirective
    | DocumentDirective
    | CustomDirective,
) -> str:
    """The text a single-directive add other than a price, balance or transaction appends.

    `bea add` renders it once to compare with what the ledger already declares
    (a retried write reports the existing copy, w1/419, w1/430) and again to
    write it.
    """
    if isinstance(directive, CustomDirective):
        return custom_text(custom_entry(directive))
    entry: Open | Commodity | Close | Pad | Note | Event | Document
    if isinstance(directive, OpenDirective):
        entry = _open_entry(directive)
    elif isinstance(directive, CommodityDirective):
        entry = Commodity(
            meta=ledger_write.metadata_for_write(directive.meta), date=directive.date, currency=directive.currency
        )
    elif isinstance(directive, CloseDirective):
        entry = Close(meta={}, date=directive.date, account=directive.account)
    elif isinstance(directive, PadDirective):
        entry = Pad(meta={}, date=directive.date, account=directive.account, source_account=directive.source_account)
    elif isinstance(directive, NoteDirective):
        entry = Note(
            meta={}, date=directive.date, account=directive.account, comment=directive.comment, tags=None, links=None
        )
    elif isinstance(directive, EventDirective):
        entry = Event(meta={}, date=directive.date, type=directive.type, description=directive.description)
    else:
        entry = Document(
            meta={},
            date=directive.date,
            account=directive.account,
            filename=directive.filename,
            tags=frozenset(directive.tags) if directive.tags else None,
            links=frozenset(directive.links) if directive.links else None,
        )
    return format_entry(entry)


def write_note(
    file_path: Path,
    directive: NoteDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_event(
    file_path: Path,
    directive: EventDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_price(
    file_path: Path, directive: PriceDirective, *, allow_errors: bool = False, into: Path | None = None
) -> list[str]:
    entry = Price(
        meta={},
        date=directive.date,
        currency=directive.currency,
        amount=BcAmount(directive.amount.number, directive.amount.currency),
    )
    return _append(file_path, format_entry(entry), allow_errors=allow_errors, into=into)


def write_commodity(
    file_path: Path,
    directive: CommodityDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_document(
    file_path: Path,
    directive: DocumentDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_custom(
    file_path: Path,
    directive: CustomDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
    validated: list[str] | None = None,
) -> list[str]:
    return _append(
        file_path,
        retry_safe_text(directive),
        allow_errors=allow_errors,
        into=into,
        snapshot=snapshot,
        validated=validated,
    )


def custom_text(entry: Custom) -> str:
    """A custom entry as the line `write_custom` appends, refused if it would reload as other values."""
    text = format_entry(entry)
    _require_custom_roundtrip(entry.values, text)
    return text


def custom_entry(directive: CustomDirective) -> Custom:
    """A custom directive model as the Beancount entry a load would read back."""
    values: list[_ValueType] = []
    for v in directive.values:
        if isinstance(v, CustomDirectiveValueText):
            values.append(_ValueType(value=v.value, dtype=str))
        elif isinstance(v, CustomDirectiveValueNumber):
            values.append(_ValueType(value=_unsigned_zero(v.value), dtype=Decimal))
        elif isinstance(v, CustomDirectiveValueAmount):
            values.append(_ValueType(value=BcAmount(_unsigned_zero(v.number), v.currency), dtype=BcAmount))
        elif isinstance(v, CustomDirectiveValueAccount):
            values.append(_ValueType(value=v.value, dtype=beancount_account.TYPE))  # type: ignore[arg-type]
        elif isinstance(v, CustomDirectiveValueBoolean):
            values.append(_ValueType(value=v.value, dtype=bool))
        elif isinstance(v, CustomDirectiveValueDate):
            values.append(_ValueType(value=v.value, dtype=datetime.date))
    return Custom(meta={}, date=directive.date, type=directive.type, values=values)


def _custom_value_key(value: Any, dtype: Any) -> tuple[str, str]:
    """One custom value as the pair that identifies it across a write and a read."""
    if dtype is beancount_account.TYPE:
        return ("account", str(value))
    if isinstance(value, bool):
        return ("boolean", "true" if value else "false")
    if isinstance(value, str):
        # Writes flatten CR/LF, so compare against the line that was written.
        return ("text", single_line(value))
    if isinstance(value, BcAmount):
        return ("amount", f"{value.number:f} {value.currency}")
    if isinstance(value, Decimal):
        return ("number", format(value, "f"))
    if isinstance(value, datetime.date):
        return ("date", value.isoformat())
    return ("other", str(value))


def _require_custom_roundtrip(values: list[_ValueType], text: str) -> None:
    """Refuse a `custom` line that Beancount would read back as other values.

    Custom values are free-form and space-separated, so the printer's output is
    not self-evidently the input: `5` then `-2` used to render as `5 -2`, which
    the grammar reads as the single value `3`. Parsing the rendered line back is
    the only check that covers every spelling, including ones nobody has met
    yet, and it costs one parse per written directive.
    """
    from beancount.parser import parser

    from bea_engine.ledger.text import without_root_name_errors

    entries, errors, _ = parser.parse_string(text)
    # An account value under a renamed root is the ledger's to judge (w5/080).
    errors = without_root_name_errors(errors)
    reloaded = entries[0].values if len(entries) == 1 and isinstance(entries[0], Custom) and not errors else None
    if reloaded is None:
        raise protocol.UsageError(
            f"The custom directive would not reload as written; nothing was written. Rendered: {text.strip()!r}",
            details=[error.message for error in errors],
        )
    wanted = [_custom_value_key(v.value, v.dtype) for v in values]
    got = [_custom_value_key(v.value, v.dtype) for v in reloaded]
    if wanted != got:
        raise protocol.UsageError(
            f"The custom directive would reload as different values; nothing was written. Rendered: {text.strip()!r}",
            details=[
                f"requested: {', '.join(f'{kind}:{shown}' for kind, shown in wanted)}",
                f"reloads as: {', '.join(f'{kind}:{shown}' for kind, shown in got)}",
            ],
        )


def _open_cost(posting: Any, *, plain: bool, opening: Callable[[Any], bool] | None = None) -> bool:
    """Whether a posting's cost leaves a number or its currency for booking to infer.

    A compound cost with one open part (`{# 0.50 USD}`, `{5 # USD}`) always
    qualifies. With `plain`, so do an acquisition's `{USD}` (no number) and
    `{10}` (no currency): positive, unlabelled units, since a negative or
    labelled one may select a lot booking reduces rather than one it acquires,
    unless `opening` says no lot of the other direction exists to reduce (w5/1089).
    """
    cost: Any = posting.cost
    count = getattr(posting.units, "number", None)
    if not isinstance(cost, CostSpec) or not isinstance(count, Decimal) or not count:
        return False
    # CostSpec's annotations omit MISSING, which is what an open field holds.
    per: Any = cost.number_per
    total: Any = cost.number_total
    currency: Any = cost.currency
    if MISSING in (per, total) and isinstance(per if total is MISSING else total, Decimal):
        return isinstance(currency, str)
    if not plain:
        return False
    if (count < 0 or cost.label is not None) and not (opening is not None and opening(posting)):
        return False
    if per is MISSING and total is None:
        return isinstance(currency, str)
    return currency is MISSING and isinstance(per, Decimal) and total is None


def _open_price(posting: Any) -> bool:
    """Whether a posting at no cost leaves its price number to booking (`@ USD`, `@@ USD`)."""
    price = posting.price
    count = getattr(posting.units, "number", None)
    return (
        posting.cost is None
        and price is not None
        and price.number is MISSING
        and isinstance(price.currency, str)
        and isinstance(count, Decimal)
        and bool(count)
    )


def _incomplete(posting: Any) -> bool:
    """Whether booking would have to interpolate a number on this posting."""
    cost, price = posting.cost, posting.price
    return (
        posting.units is MISSING
        or getattr(posting.units, "number", None) is MISSING
        or (isinstance(cost, CostSpec) and MISSING in (cost.number_per, cost.number_total))
        or (price is not None and price.number is MISSING)
    )


def with_inferred_parts(
    postings: list[Any], *, plain: bool = True, opening: Callable[[Any], bool] | None = None
) -> list[Any]:
    """The postings with the cost part, cost currency or price the file leaves to booking filled in.

    `{# 0.50 USD}` and `{5 # USD}` leave a per-unit or total part for booking
    to infer. An answer that reported the open part as null did not replay: bulk
    read null beside a number as the other form (w5/949). Import compared a
    cost with the open part taken as zero, so two trades at different cash
    prices shared a lot and an id (w5/950). With `plain`, import's `{USD}` and
    `{10}` acquisitions are completed too, so their cash tells them apart and a
    zero they book is a known zero rather than an open wildcard (w5/994); so
    are `@ USD` and `@@ USD` prices, which import hashed and compared as no
    price at all (w5/995).

    Booking itself does the completing: the postings are grouped by weight
    currency as booking groups them, and each group with one open number is
    interpolated by Beancount. Reconstructing the other postings' weights
    weighed `{{10 USD}}` on three units as 10 instead of the 3 x 10/3 booking
    holds, turned a negative total part positive, weighed an authored `@@`
    total rather than the parsed unit price, refused a negative inferred part
    whose final cost is positive, and gave up on a second, independent
    currency group (w5/994); for prices it also ignored known costs, prices
    and balanced other-currency legs, refused a quotient that does not multiply
    back (1 / 3) and a zero (w5/995). A group booking cannot complete, or that
    would not balance once completed, is left as written. A compound part that
    solves to zero stays unstated. The written text is never changed: this is
    for answers and comparisons.
    """
    candidates = [
        index
        for index, posting in enumerate(postings)
        if _open_cost(posting, plain=plain, opening=opening) or (plain and _open_price(posting))
    ]
    if not candidates:
        return postings
    from types import SimpleNamespace

    from beancount.core import interpolate as native_interpolate
    from beancount.parser import booking_full as native_booking, options

    # Beancount's booking functions are untyped.
    booking_full: Any = native_booking
    interpolate: Any = native_interpolate

    refer_groups, errors = booking_full.categorize_by_currency(SimpleNamespace(postings=postings, meta={}), {})
    if errors:
        return postings
    # Copies with their own metadata: interpolation marks the posting it fills in.
    copies = [posting._replace(meta=dict(posting.meta or {})) for posting in postings]
    grouped = booking_full.replace_currencies(copies, refer_groups)
    completed = list(postings)
    for (currency, refers), (_, group) in zip(refer_groups, grouped, strict=True):
        indexes = [refer.index for refer in sorted(refers, key=lambda refer: refer.index)]
        opened = [position for position, index in enumerate(indexes) if index in candidates]
        if len(opened) != 1:
            continue
        position = opened[0]
        if any(_incomplete(other) for spot, other in enumerate(group) if spot != position):
            continue
        booked, failures, _ = booking_full.interpolate_group(list(group), {}, currency, {})
        if failures or len(booked) != len(group):
            continue
        tolerances = interpolate.infer_tolerances(booked, options.OPTIONS_DEFAULTS)
        if not interpolate.compute_residual(booked).is_small(tolerances):
            continue
        posting = group[position]
        index = indexes[position]
        if not _incomplete(posting):
            # Only the cost currency was open; grouping resolved it.
            completed[index] = postings[index]._replace(cost=posting.cost)
            continue
        # The number as interpolation solves it, from the weight booking holds
        # for the others; it must reproduce what booking holds for this posting.
        residual = interpolate.compute_residual(
            booking_full.convert_costspec_to_cost(other) for spot, other in enumerate(group) if spot != position
        )
        weight = -next(iter(residual)).units.number if not residual.is_empty() else Decimal(0)
        count = posting.units.number
        if posting.price is not None and posting.price.number is MISSING:
            price = BcAmount(abs(weight / count), posting.price.currency)
            if booked[position].price != price:
                continue
            completed[index] = postings[index]._replace(price=price)
            continue
        spec = posting.cost
        if spec.number_per is MISSING:
            part = "number_per"
            spec = spec._replace(number_per=(weight - (spec.number_total or Decimal(0))) / count)
        else:
            part = "number_total"
            spec = spec._replace(number_total=weight - spec.number_per * count)
        if booking_full.convert_costspec_to_cost(posting._replace(cost=spec)).cost != booked[position].cost:
            continue
        if spec.number_total is not None and not getattr(spec, part):
            continue
        completed[index] = postings[index]._replace(cost=spec)
    return completed

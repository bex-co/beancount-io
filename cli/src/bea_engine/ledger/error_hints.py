"""What to do about an error that Beancount or a plugin reports: which line to edit, and to what."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from bea_engine.ledger.entry_places import _location, _meta_location, _plugin_origin, _proposed_entry
from bea_engine.ledger.write import LedgerSnapshot, _includer_search, _normal_form, root_ledger_hints, unread_root_hint


def _root_advice(ledger: Path, snapshot: LedgerSnapshot | None, target: Path) -> tuple[list[str], str | None]:
    """For a write that needs an account `ledger` does not open: `root_ledger_hints`, or else `unread_root_hint`."""
    with _includer_search(ledger, sealed=True):
        known = root_ledger_hints(ledger)
        return known, None if known or snapshot is None else unread_root_hint(snapshot, target)


def unknown_account_is_normalization(account: str, accounts: Iterable[str]) -> str | None:
    """Explain an open account that differs from `account` only in normalization.

    `difflib` compares code points, so the NFC and NFD spellings of one name
    score far above its cutoff and come back as a close match — a suggestion
    that renders exactly like the name it is suggested for, which tells the
    reader nothing and sends them looking for a typo that is not there.

    This is not a near miss at all: the account is already open, spelled with
    different code points. Both the suggestion and the `bea add open` advice
    are wrong for it — following the latter opens a second account that looks
    identical to the first — so this replaces them rather than joining them.
    The two forms are quoted as escapes because that is the only way to show a
    difference the terminal renders away.
    """
    for candidate in accounts:
        if candidate == account or unicodedata.normalize("NFC", candidate) != unicodedata.normalize("NFC", account):
            continue
        return (
            f" The ledger already opens this account, spelled in a different Unicode normalization: it has "
            f"{ascii(candidate)} ({_normal_form(candidate)}) where you wrote {ascii(account)} "
            f"({_normal_form(account)}). Both render identically, so this is not a typo: copy the name from the "
            f"ledger, or re-open the account in the form you type. Creating it with bea add open would add a "
            f"second account indistinguishable from the first."
        )
    return None


def _average_booking_suffix(error: Any, options: Any, lifecycles: dict[str, list[Any]]) -> str:
    """The remedy for a reduction Beancount's unimplemented AVERAGE booking refused.

    An account opened with an explicit `AVERAGE` booking is told to change
    it; one inheriting it from `option "booking_method"` is told where it
    comes from, since its open has no booking keyword to edit (w5/764). The
    failing account is the reduction's: the first posting that names a cost
    lot, else the first bare reduction.
    """
    from beancount.core.data import Booking, Open, Transaction

    explicit = (
        '. Beancount cannot reduce a position in an account opened with "AVERAGE" booking;'
        " edit that account's open directive to use FIFO, LIFO, HIFO, STRICT or NONE."
    )
    entry = getattr(error, "entry", None)
    postings = list(entry.postings) if isinstance(entry, Transaction) else []

    def reduces(posting: Any) -> bool:
        # An interpolated leg holds MISSING, not an amount.
        number = getattr(posting.units, "number", None)
        return number is not None and number < 0

    candidates = [posting for posting in postings if reduces(posting) and posting.cost is not None]
    candidates = candidates or [posting for posting in postings if reduces(posting)]
    for posting in candidates:
        opened = next((e for e in lifecycles.get(posting.account, []) if isinstance(e, Open)), None)
        if opened is not None and opened.booking is None and options.get("booking_method") == Booking.AVERAGE:
            return (
                f'. Beancount cannot reduce a position in {posting.account}, which inherits "AVERAGE" '
                'booking from option "booking_method"; add an explicit booking '
                "(FIFO, LIFO, HIFO, STRICT or NONE) to that account's open directive, or change the option."
            )
    return explicit


def _average_inheritance_warnings(
    entries: list[Any], options: Any, filenames: dict[Path, Path], original_lines: dict[Path, list[bytes]]
) -> list[str]:
    """Warn for each staged open that inherits an unusable AVERAGE booking (w5/764).

    An explicit `--booking AVERAGE` is refused up front; an open that merely
    inherits the option's AVERAGE may never hold lots, so it warns instead.
    """
    from beancount.core.data import Booking, Open

    if options.get("booking_method") != Booking.AVERAGE:
        return []
    inherited: list[str] = []
    for entry in entries:
        if (
            isinstance(entry, Open)
            and entry.booking is None
            and _proposed_entry(entry, filenames, original_lines)
            and entry.account not in inherited
        ):
            inherited.append(entry.account)
    return [
        f'{account} inherits booking method AVERAGE from option "booking_method"; Beancount cannot '
        "reduce a position booked that way, so add an explicit booking (FIFO, LIFO, HIFO, STRICT or "
        "NONE) to its open if it will ever hold lots."
        for account in inherited
    ]


def _held_back_warnings(
    options: Any, filenames: dict[Path, Path], original_lines: dict[Path, list[bytes]]
) -> list[str]:
    """Warn for each directive the write adds that a plugin consumed (w1/479).

    The write is valid and lands, but no read of the loaded ledger shows it: a
    `fava.plugins.amortize_over` entry dated after today, the close of a
    parent `close_tree` never saw opened. Without a word, the read that checks
    the write finds nothing, and the obvious next step is to add it again.
    """
    from bea_engine.managed_load import HELD_BACK_KEY

    if not options.get(HELD_BACK_KEY):
        # Nothing held back: no import of the reader's models, which `init`
        # never loaded (pydantic's plugin loader resolves the working directory).
        return []
    from bea_engine.ledger.reader import held_back, held_back_reason

    notes: list[str] = []
    for plugin, entry in held_back(options):
        if not _proposed_entry(entry, filenames, original_lines):
            continue
        staged = Path(entry.meta["filename"])
        where = f"{filenames.get(staged, staged)}:{entry.meta['lineno']}"
        kind = type(entry).__name__.lower()
        notes.append(
            f"The {kind} written at {where} is held back: {held_back_reason(plugin, entry)}, so `bea list`, "
            f"`bea query` and reports do not show it; `bea list {kind} --on-disk` does. It is written: do not add "
            "it again."
        )
    return notes


def _inactive_bounds(errors: list[Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """First and last failing-entry dates per account named in inactive-account errors."""
    first: dict[str, Any] = {}
    last: dict[str, Any] = {}
    for inactive in errors:
        if "inactive account '" in inactive.message and inactive.entry is not None:
            name = inactive.message.split("inactive account '", 1)[1].split("'", 1)[0]
            first[name] = min(first.get(name, inactive.entry.date), inactive.entry.date)
            last[name] = max(last.get(name, inactive.entry.date), inactive.entry.date)
    return first, last


def _proposed_ancestor_close(
    closed: Any,
    lifecycles: dict[str, list[Any]],
    filenames: dict[Path, Path],
    located_lines: dict[Path, list[bytes]],
) -> tuple[Any, str] | None:
    """The proposed ancestor close a plugin's same-day close of `closed.account` follows, and that plugin."""
    from beancount.core.data import Close

    origin = _plugin_origin(closed, "close", filenames, located_lines)
    if origin is None:
        return None
    ancestor = closed.account
    while ":" in ancestor:
        ancestor = ancestor.rsplit(":", 1)[0]
        for entry in lifecycles.get(ancestor, []):
            if (
                isinstance(entry, Close)
                and entry.date == closed.date
                and _proposed_entry(entry, filenames, located_lines)
            ):
                return entry, origin
    return None


def _plugin_close_hint(
    closed: Any,
    lifecycles: dict[str, list[Any]],
    filenames: dict[Path, Path],
    located_lines: dict[Path, list[bytes]],
) -> tuple[str, str] | None:
    """Describe a generated close and the written ancestor close to correct."""
    from beancount.core.data import Close

    origin = _plugin_origin(closed, "close", filenames, located_lines)
    if origin is None:
        return None
    description = f"closed {closed.date} by {origin}, not by a line in the ledger"
    remedy = "change the ledger lines that plugin reads"
    ancestor = closed.account
    while ":" in ancestor:
        ancestor = ancestor.rsplit(":", 1)[0]
        parent = next(
            (
                entry
                for entry in lifecycles.get(ancestor, [])
                if isinstance(entry, Close)
                and entry.date == closed.date
                and not _proposed_entry(entry, filenames, located_lines)
                and _plugin_origin(entry, "close", filenames, located_lines) is None
            ),
            None,
        )
        if parent is not None:
            description += f"; {parent.account} is closed that day at {_location(parent, filenames)}"
            remedy = f"edit the close of {parent.account}"
            break
    return description, remedy


def _discovered_document(entry: Any) -> str | None:
    """The file behind a `Document` the `documents` option auto-discovered, else None.

    A written `document` directive always carries its own line; a discovered
    file points at the root with line 0 and names the file itself (w5/765).
    """
    from beancount.core.data import Document

    if not isinstance(entry, Document) or (entry.meta or {}).get("lineno") != 0:
        return None
    found = getattr(entry, "filename", None)
    return str(found) if found else None


def _plugin_behind(error: Any, returned_by: str | None) -> str | None:
    """The plugin to name for an error, given the one the load says returned it; None for Beancount's own (w1/716).

    One of Beancount's plugins can run several others (`pedantic`), and the
    error's class then says which it is. `noduplicates` has no class of its
    own: it answers `beancount.core.compare`'s. A plugin of the user's own can
    call one of these, but the ledger loads only that plugin.
    """
    if returned_by is not None and not returned_by.startswith("beancount.plugins."):
        return returned_by
    defined = type(error).__module__
    if defined.startswith("beancount.plugins."):
        return defined
    if returned_by is not None and defined == "beancount.core.compare":
        return "beancount.plugins.noduplicates"
    return returned_by


def _names_plugin(plugin: str, lines: list[str]) -> bool:
    """Whether an error's own lines already say which plugin it comes from."""
    name = re.escape(plugin.rpartition(".")[2])
    said = re.compile(rf'<(?:[\w.]+\.)?{name}>|\b{name} plugin\b|\bplugin "?(?:[\w.]+\.)?{name}\b', re.IGNORECASE)
    return any(said.search(line) for line in lines)


# Beancount's posting check names neither the open nor a remedy, and `bea add
# open` cannot widen an account that is already open (w5/363).
_POSTING_CURRENCY = re.compile(r"Invalid currency (?P<currency>\S+) for account '(?P<account>[^']+)'")


def _currency_widen_hint(
    currency: str, opened: Any, filenames: dict[Path, Path], located_lines: dict[Path, list[bytes]]
) -> str:
    """Where the open that refuses `currency` is, and the two ways past it."""
    allowed = ", ".join(opened.currencies)
    origin = _plugin_origin(opened, "open", filenames, located_lines)
    where = f"by {origin}" if origin else f"at {_location(opened, filenames)}"
    return (
        f"{opened.account} is opened {where} for {allowed} only. To post {currency} there, edit that open to "
        f"'{_open_line(opened, [*opened.currencies, currency])}' (bea add open cannot change an existing open); "
        f"otherwise record this posting in {allowed}, converted at the rate paid."
    )


def _pad_leg_currency_hint(
    entry: Any,
    account: str,
    currency: str,
    opened: Any,
    entries: list[Any],
    filenames: dict[Path, Path],
    located_lines: dict[Path, list[bytes]],
    *,
    pad_from: bool,
) -> str | None:
    """Advice for a pad-synthesized leg in a currency its account does not take.

    A pad leg is generated from the pad, so the generic widen hint's "record
    this posting in ..." never applies: only the pad's source can change
    (w5/799). None unless the failing leg is the pad's source leg; the padded
    account's own leg keeps the generic advice.
    """
    from beancount.core.data import Pad
    from beancount.core.flags import FLAG_PADDING

    if entry.flag != FLAG_PADDING:
        return None
    pad = None
    atomic = False
    if pad_from:
        pad = next(
            (
                candidate
                for candidate in entries
                if isinstance(candidate, Pad) and _proposed_entry(candidate, filenames, located_lines)
            ),
            None,
        )
        if pad is not None and pad.source_account == account:
            atomic = True
        else:
            pad = None
    if pad is None:
        # A pad already in the books: the padding transaction carries its
        # pad's own location.
        pad = next(
            (
                candidate
                for candidate in entries
                if isinstance(candidate, Pad) and _meta_location(candidate) == _meta_location(entry)
            ),
            None,
        )
    if pad is None or pad.source_account != account:
        return None
    allowed = ", ".join(opened.currencies)
    origin = _plugin_origin(opened, "open", filenames, located_lines)
    where = f"by {origin}" if origin else f"at {_location(opened, filenames)}"
    edit = _open_line(opened, [*opened.currencies, currency])
    if atomic:
        return (
            f"{account} is opened {where} for {allowed} only, and a pad leg cannot be written in another "
            f"currency. Choose a --pad-from account that allows {currency}, or edit that open to '{edit}'."
        )
    return (
        f"That {currency} leg is synthesized from the pad at {_location(pad, filenames)}, whose source {account} "
        f"is opened {where} for {allowed} only. Remove that pad and pad from an account that allows {currency}, "
        f"or edit that open to '{edit}'."
    )


def _open_line(opened: Any, currencies: list[str]) -> str:
    """`opened` as one line with `currencies`, keeping its booking method.

    Without it the suggested edit turned `"FIFO"` lot matching back into the
    default one (w5/488). Metadata stays where it is, below the line.
    """
    booking = getattr(opened.booking, "value", opened.booking)
    return f"{opened.date} open {opened.account} {','.join(currencies)}" + (f' "{booking}"' if booking else "")


def _unique_prices_hint(prices: list[Any], filenames: dict[Path, Path], located_lines: dict[Path, list[bytes]]) -> str:
    """Explain conflicting explicit and transaction-implied quotes (w5/665)."""
    from bea_engine.managed_price_cache import managed_source_for_path

    quotes = []
    for price in prices:
        path = Path(price.meta.get("filename", ""))
        source = filenames.get(path, path)
        line = price.meta.get("lineno")
        lines = located_lines.get(source.resolve())
        proposed = isinstance(line, int) and lines is not None and line > len(lines)
        if price.meta.get("__implicit_prices__"):
            origin = (
                "implied by the proposed transaction (not written)"
                if proposed
                else (f"implied by the transaction at {_location(price, filenames)}")
            )
        elif proposed:
            origin = "proposed price (not written)"
        elif feed := managed_source_for_path(source):
            origin = f"managed price from {feed}"
        elif plugin := _plugin_origin(price, "price", filenames, located_lines):
            origin = f"generated by {plugin}"
        elif lines is None:
            origin = f"existing quote at {_location(price, filenames)}"
        else:
            origin = f"written price at {_location(price, filenames)}"
        quotes.append(f"{price.amount.number:f} {price.amount.currency} per {price.currency} on {price.date}, {origin}")
    return (
        "The unique_prices plugin permits one rate per date and currency pair. Conflicting quotes: "
        + "; ".join(quotes)
        + ". Review these rates and the plugin's one-price-per-day policy; --force cannot bypass this validation."
    )


def _duplicate_open_hint(existing: Any, duplicate: Any, filenames: dict[Path, Path], closed: Any | None = None) -> str:
    """One remedy for a second `open`: the account opens once, so edit the first (w5/488)."""
    where = _location(existing, filenames)
    # A second open on a closed account fails twice over: the widen advice
    # alone would leave the account closed (w5/773).
    shut = (
        f" It is closed {closed.date} at {_location(closed, filenames)}; remove that close or date it later."
        if closed is not None
        else ""
    )
    # Declaring a key such as `cash-flow-role` is the usual reason to open an
    # account again (w1/320); it belongs under the existing open. A role the
    # cash-flow report ignores is named as such, never offered as the edit
    # (w1/329).
    from bea_engine.report import _CASH_FLOW_ROLE_KEY, cash_flow_role_refusal

    proposed_meta = duplicate.meta or {}
    unread = ""
    if _CASH_FLOW_ROLE_KEY in proposed_meta and (refusal := cash_flow_role_refusal(proposed_meta[_CASH_FLOW_ROLE_KEY])):
        unread = f" {refusal}"
        duplicate = duplicate._replace(
            meta={key: value for key, value in proposed_meta.items() if key != _CASH_FLOW_ROLE_KEY}
        )
    meta = _metadata_edit(existing, duplicate)
    remedy = f" To {meta}, edit that open's metadata (bea add open cannot change an existing open)." if meta else ""
    if not existing.currencies:
        return (
            f"{existing.account} is already opened at {where} for any currency; an account opens once."
            f"{remedy}{unread}{shut}"
        )
    added = [currency for currency in duplicate.currencies or [] if currency not in existing.currencies]
    if not added:
        return f"{existing.account} is already opened at {where}; an account opens once.{remedy}{unread}{shut}"
    widened = _open_line(existing, [*existing.currencies, *added])
    widen = f"To allow {', '.join(added)} too, edit that open to '{widened}'"
    if meta:
        widen += f" and {meta} under it"
    return (
        f"{existing.account} is already opened at {where} for {', '.join(existing.currencies)}; an account opens "
        f"once. {widen} (bea add open cannot change an existing open).{unread}{shut}"
    )


def _duplicate_close_hint(existing: Any, duplicate: Any, filenames: dict[Path, Path]) -> str:
    """One remedy for a second `close`: the account closes once, so keep one of the two dates (w5/773).

    "Edit that close's date" never said which date to end with; a close on the
    same date is no second close but a repeat, which `bea add close` answers as
    already recorded (w1/430).
    """
    where = _location(existing, filenames)
    return (
        f"The proposed close would close {existing.account} on {duplicate.date}, but it is already closed "
        f"{existing.date} at {where}; an account closes once, so keep one of the two dates: leave that close "
        f"to keep {existing.date}, or change its date to {duplicate.date} (bea add close cannot change an "
        "existing close)."
    )


def _duplicate_commodity_hint(existing: Any, proposed: Any, filenames: dict[Path, Path]) -> str:
    """One remedy for a second `commodity`: a symbol is declared once, so edit the first (w1/286).

    The usual reason to declare a symbol again is to give it metadata, which
    belongs under the existing declaration.
    """
    hint = f"{existing.currency} is already declared at {_location(existing, filenames)}; a commodity is declared once."
    meta = _metadata_edit(existing, proposed)
    if not meta:
        return hint
    return f"{hint} To {meta}, edit that directive's metadata (bea add commodity cannot change an existing commodity)."


def _metadata_edit(existing: Any, proposed: Any) -> str:
    """The metadata lines a refused second declaration carries that the first lacks, as `add k: v`.

    Empty when the proposal adds nothing; `set` when it changes a key the
    existing directive already has.
    """
    from bea_engine.ledger.writer import format_entry

    changed = {
        key: value
        for key, value in proposed.meta.items()
        if key not in ("filename", "lineno")
        and not key.startswith("__")
        and (key not in existing.meta or existing.meta[key] != value)
    }
    if not changed:
        return ""
    rendered = format_entry(proposed._replace(meta={"filename": "", "lineno": 0, **changed}))
    lines = [line.strip() for line in rendered.splitlines()[1:] if line.strip()]
    verb = "set" if any(key in existing.meta for key in changed) else "add"
    return f"{verb} {', '.join(lines)}"


def _operating_default_balance_hint(
    entry: Any, residual: Any, operating_defaults: dict[int, list[str] | None] | None
) -> str | None:
    """Redirect a balance failure caused by an operating-currency default (w5/804).

    `Expenses:Food 10` beside `-10 EUR` reads as `10 USD`, and the stock hint
    advises a currency exchange the user never made. When exactly one posting
    was defaulted, every leg is plain, and rewriting it in the residual's
    other currency zeroes the residual — the account must allow it — the fix
    is spelling that currency out. None otherwise — the existing hints stand.
    """
    from beancount.core.number import MISSING

    if not operating_defaults or len(operating_defaults) != 1:
        return None
    ((number, allowed),) = operating_defaults.items()
    if number < 1 or number > len(entry.postings):
        return None
    if not all(posting.cost is None and posting.price is None for posting in entry.postings):
        return None
    leg = entry.postings[number - 1]
    if leg.units is None or leg.units.number is MISSING:
        return None
    others = set(residual.currencies()) - {leg.units.currency}
    if len(others) != 1:
        return None
    (suggest,) = others
    if allowed is not None and suggest not in allowed:
        return None
    have = residual.get_currency_units(leg.units.currency)
    want = residual.get_currency_units(suggest)
    if have is None or want is None or have.number != leg.units.number or want.number != -leg.units.number:
        return None
    bare = f"{leg.account} {format(leg.units.number, 'f')}"
    read = f"{format(leg.units.number, 'f')} {leg.units.currency}"
    return (
        f"{bare} was read as {read} (the operating currency). If that posting "
        f"was meant in {suggest}, write '{bare} {suggest}' instead."
    )

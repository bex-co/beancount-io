"""What `bea-engine list` answers: one directive type out of a ledger, filtered.

The eleven types differ only in which reader they call and which filters that
reader accepts, so they are declared as data here and the command stays one
function. The frontend receives business JSON — dates as `YYYY-MM-DD`, amounts
as strings — and owns every decision about how to show it.
"""

from __future__ import annotations

import datetime
import os
from functools import cache, partial
from pathlib import Path
from typing import Any

from bea_engine import protocol
from bea_engine.ledger import reader
from bea_engine.query import format_errors

# type name -> (reader, the one optional filter it accepts besides dates)
_LISTERS: dict[str, tuple[str, str | None]] = {
    "transaction": ("list_transactions", "account"),
    "note": ("list_notes", "account"),
    "balance": ("list_balances", "account"),
    "open": ("list_opens", "account"),
    "close": ("list_closes", "account"),
    "document": ("list_documents", "account"),
    "pad": ("list_pads", "account"),
    "price": ("list_prices", "currency"),
    "commodity": ("list_commodities", "currency"),
    "event": ("list_events", "type"),
    "custom": ("list_customs", "type"),
}

TYPES = tuple(_LISTERS)


def _walk(
    lister: Any, entries: list[Any], held: dict[int, str], limit: int, filters: dict[str, Any]
) -> tuple[list[Any], list[str | None]]:
    """The lister's rows over `entries`, and the plugin that held back each row's line, if one did.

    The held-back entries come in runs of their own, so each row's origin is
    known without teaching eleven listers about it; a ledger with none walks
    in one call, as it always did.
    """
    items: list[Any] = []
    holders: list[str | None] = []
    start = 0
    while start < len(entries) and len(items) < limit:
        holder = held.get(id(entries[start]))
        end = start + 1
        while end < len(entries) and held.get(id(entries[end])) == holder:
            end += 1
        rows = lister(entries[start:end], limit=limit - len(items), **filters)
        items.extend(rows)
        holders.extend([holder] * len(rows))
        start = end
    return items, holders


def _row(item: Any, held_back_by: str | None = None) -> dict[str, Any]:
    """The item's JSON, with `generated` present only when true.

    The flag defaults off and is excluded from dumps, so every other
    consumer of these models — `add`, bulk input — never sees the key.
    Listings opt back in for the rows a plugin synthesized, which keeps a
    plugin-free ledger's answer byte-identical.

    A transaction's units opt in to `inferred` the same way: only a posting
    whose number the ledger line leaves to booking carries it, so bulk input
    can write that line number-less again (w5/1018, w1/327).

    A lot date booking supplied, the line naming none, keeps its date and
    gains `date_left_open`: the table shows the date, and the frontend's JSON
    reports it as null, so a replay under another date opens its own lot
    (w1/406).

    A booked quotient gains `settled`, the number the table shows: the
    transaction's own precision, `-100.00 USD` for the cash leg of `90.00 EUR
    @@ 100.00 USD`, which books `-99.99999999999999999999999999 USD`. The
    frontend's JSON keeps only the booked `number` (w1/453).

    A written line a plugin consumed gains `held_back_by`, naming the plugin,
    so an `--on-disk` row no read of the loaded ledger shows is not taken for
    one (w1/479).
    """
    data: dict[str, Any] = item.model_dump(mode="json")
    if item.generated:
        data["generated"] = True
    if held_back_by is not None:
        data["held_back_by"] = held_back_by
    for posting, row in zip(getattr(item, "postings", ()), data.get("postings") or (), strict=False):
        if posting.units is not None and posting.units.inferred:
            row["units"]["inferred"] = True
        if posting.units is not None and posting.units.settled is not None:
            row["units"]["settled"] = format(posting.units.settled, "f")
        if posting.cost is not None and posting.cost.date_left_open:
            row["cost"]["date_left_open"] = True
    return data


def answer(
    file: Any,
    directive_type: str,
    *,
    limit: int = 50,
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    account: str | None = None,
    currency: str | None = None,
    kind: str | None = None,
    flag: str | None = None,
    search: list[str] | None = None,
    tags: list[str] | None = None,
    links: list[str] | None = None,
    newest: bool = False,
    details: bool = False,
    on_disk_only: bool = False,
) -> dict[str, Any]:
    """List one directive type, and say whether the limit cut the answer short.

    Reads one row past `limit` so truncation is known without a second pass —
    a caller that has to ask again cannot tell an exact fit from a cut.

    `errors` carries the ledger's load errors rather than refusing to answer.
    Whether a partial listing is acceptable depends on who is reading it (a
    person at a terminal, a pipe, `--allow-errors`), and that is the frontend's
    decision to make; see `cli.output.render_ledger_errors`.
    """
    if directive_type not in _LISTERS:
        raise protocol.UsageError(f"Unknown directive type {directive_type!r}. Use one of: {', '.join(TYPES)}.")
    if limit < 1:
        raise protocol.UsageError("--limit must be a positive number of results.")
    if details and directive_type != "transaction":
        raise protocol.UsageError("--details renders transactions; the other directive types have no postings.")
    lister_name, supported_filter = _LISTERS[directive_type]

    filters: dict[str, Any] = {"from_date": from_date, "to_date": to_date}
    if supported_filter == "account":
        filters["account"] = account
    elif supported_filter == "currency":
        filters["currency"] = currency
    elif supported_filter == "type":
        filters["type_filter"] = kind
    if directive_type == "transaction":
        filters |= {"flag": flag, "search": search, "tags": tags, "links": links}
    if directive_type == "document":
        # The tree a document may live in, so its path lists as the ledger spells it.
        # Named lexically: a symlinked root's attachments sit beside the link,
        # not beside its target.
        filters["root"] = Path(os.path.abspath(str(file))).parent

    from bea_engine import managed_load

    loaded, load_errors, options = managed_load.load_file(file)
    entries, errors = list(loaded), list(load_errors)
    shared = reader.shared_locations(entries)
    if shared:
        filters["shared"] = shared
    if directive_type == "transaction":
        # Booking order, whatever the walk below keeps: whether a posting
        # reduces a lot depends on what the ledger held before it (w1/406).
        filters["ledger"] = entries
        # The reports' precision, which bounds a settled leg's zeros (w1/569):
        # read once, and only for a leg that has zeros to drop.
        from bea_engine.report import written_precision

        filters["reported"] = cache(partial(written_precision, loaded, options))
        # Whose tolerances say whether a settled leg reloads balanced (w1/615).
        filters["options"] = options
    held: dict[int, str] = {}
    if on_disk_only:
        # Before the limit: truncation must count answerable rows, not rows
        # the filter is about to drop.
        entries = [entry for entry in entries if not reader.entry_generated(entry, directive_type, shared)]
        # A written row a plugin replaced in place (an amortized first month,
        # a categorized leg, a linked document) reads as its lines write it,
        # filters included, as grep finds it (w1/509). It takes the loaded
        # row's place in the booking-order walk too, which dates lots (w1/406).
        rewritten = reader.rewritten(options)
        if rewritten:
            as_written = {
                id(entry): written
                for entry in entries
                if (written := rewritten.get(managed_load.written_at(entry))) is not None
            }
            entries = [as_written.get(id(entry), entry) for entry in entries]
            if "ledger" in filters:
                filters["ledger"] = [as_written.get(id(entry), entry) for entry in filters["ledger"]]
        # A written line a plugin consumed is on disk too, though no loaded
        # entry holds it: grep finds it, so this answer lists it (w1/479), as
        # written if a plugin edited the entry before dropping it (w1/714).
        for plugin, entry in reader.held_back(options):
            entry = rewritten.get(managed_load.written_at(entry), entry)
            if not reader.entry_generated(entry, directive_type):
                held[id(entry)] = plugin
                entries.append(entry)
        if held:
            from beancount.core.data import entry_sortkey

            entries.sort(key=entry_sortkey)
    if newest:
        # Every lister walks in order and stops at the limit, so the walk
        # itself is what decides which end of the ledger a cut listing keeps.
        entries = entries[::-1]
    items, holders = _walk(getattr(reader, lister_name), entries, held, limit + 1, filters)
    truncated = len(items) > limit
    items, holders = items[:limit], holders[:limit]

    data: dict[str, Any] = {
        "items": [_row(item, holder) for item, holder in zip(items, holders, strict=True)],
        "truncated": truncated,
        "errors": format_errors(errors, file),
        "root_hint": _root_hint(file) if errors else None,
    }
    if details:
        # Beancount syntax for each row, which only this side can render. Asked
        # for explicitly because it is the expensive part of the answer.
        from bea_engine.ledger.writer import format_transaction

        data["rendered"] = [format_transaction(item, loaded=True) for item in items]
    return data


def _root_hint(file: Path) -> str | None:
    """The root to read instead, when `file` is a leaf that fails on its own (w5/348)."""
    from bea_engine.ledger.write import root_read_hint

    return root_read_hint(file)

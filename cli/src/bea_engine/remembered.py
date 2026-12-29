"""What the accounts of remembered import settings are in the ledger today (w1/748).

The frontend keeps, per ledger and header row, the account an export was for.
That name can leave the ledger later: the account is renamed in an editor, or
closed when a card is replaced. An import without flags then said "not open.
Run: bea add open …" for the old name, and following it booked a month twice,
on two accounts, exit 0.

Nothing here decides that an account was renamed. It reports what the ledger
opens, and which accounts now hold the entries imported into a name it does
not: a generated `import-id` is a digest that includes the account a row was
imported into, so an entry found under another account still says where it
came from.
"""

from __future__ import annotations

import datetime
import json
import shlex
import unicodedata
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from bea_engine.ledger import refusals
from bea_engine.ledger.writer import normalize_entry_strings

#: The generated ids an entry can carry: its own, and a transfer's second leg's.
_ID_KEYS = ("import-id", "import-id-2")


def _nfc(name: str) -> str:
    return unicodedata.normalize("NFC", name)


@dataclass(frozen=True)
class Remembered:
    """What import memory, rather than the command line, supplied to one run; `--remembered` holds it as JSON."""

    #: The export the settings were saved from.
    source: str | None = None
    #: Each account memory names, and where its new name goes: `--account`, `--default-account`, or an importer's path.
    accounts: tuple[tuple[str, str], ...] = ()
    #: The remembered rules file, None when the run typed one or has none.
    rules: str | None = None
    #: The flags that import with every one of these settings but the rules file.
    without_rules: str = ""
    #: The other accounts this header row was read for.
    others: tuple[str, ...] = ()
    #: Of all these names, the ones no run has seen the ledger open: a preview that `auto_accounts` would open.
    unseen: frozenset[str] = frozenset()
    #: Whether the run chose among those accounts itself, and so must refuse when another could take the file.
    chose: bool = False
    #: Every other account memory holds for this ledger, renamed or not: an entry's `import-id` may be made for one.
    former: tuple[str, ...] = ()

    @classmethod
    def parse(cls, text: str | None) -> Remembered:
        given = json.loads(text) if text else {}
        return cls(
            source=given.get("source"),
            accounts=tuple((_nfc(name), option) for name, option in (given.get("accounts") or {}).items()),
            rules=given.get("rules"),
            without_rules=given.get("without_rules") or "",
            others=tuple(dict.fromkeys(_nfc(name) for name in given.get("others") or ())),
            unseen=frozenset(_nfc(name) for name in given.get("unseen") or ()),
            chose=bool(given.get("chose")),
            former=tuple(dict.fromkeys(_nfc(name) for name in given.get("former") or ())),
        )

    @property
    def settings(self) -> str:
        return f"The settings remembered from {self.source}" if self.source else "The remembered settings"

    def named_by(self, option: str) -> str | None:
        return next((name for name, given in self.accounts if given == option), None)


def unread_part(errors: Sequence[Any]) -> Any:
    """The first load error that can hide an `open`, or None: a file, an include or a plugin that was not read.

    A failing balance or a transaction that does not balance hides nothing.
    """
    from beancount.loader import LoadError

    return next((e for e in errors if isinstance(e, LoadError) or refusals.is_syntax_error(e)), None)


def windows(entries: Iterable[Any]) -> dict[str, tuple[Any, Any]]:
    """Each account's `open` and, if any, `close`, as an import judges its rows by."""
    from bea_engine.importing import _active_windows

    return _active_windows(list(entries))


def holders(entries: Iterable[Any], names: Collection[str]) -> dict[str, list[str]]:
    """The accounts whose postings were imported into each of `names`, by the generated ids that still say so.

    An entry keeps the id it was imported with when its account is renamed,
    or when `bea update` moves it. One whose date, amount, payee or narration
    was edited since proves nothing, so an empty list only means unknown.
    """
    from beancount.core.data import Transaction

    from bea_engine.importing import _digest, _exact_amount, _frame, _has_explicit_units, _hash_base
    from bea_engine.importing import _needs_framing as needs_framing

    found: dict[str, set[str]] = {_nfc(name): set() for name in names}
    for loaded in entries if found else ():
        if not isinstance(loaded, Transaction):
            continue
        stored = [(loaded.meta or {}).get(key) for key in _ID_KEYS]
        digests = {value.rsplit(":", 1)[1] for value in stored if isinstance(value, str) and ":sha256:" in value}
        if not digests:
            continue
        entry = normalize_entry_strings(loaded)
        framed = needs_framing(entry.narration, entry.payee)
        payee, text = (
            _frame(_nfc(" ".join(str(field or "").upper().split())), framed)
            for field in (entry.payee, entry.narration or entry.payee)
        )
        descriptions = [text, *([f"{payee}|{text}"] if payee and str(entry.narration or "").strip() else [])]
        for account in dict.fromkeys(posting.account for posting in entry.postings):
            legs = sorted(
                (posting.units.number, posting.units.currency)
                for posting in entry.postings
                if posting.account == account and _has_explicit_units(posting)
            )
            amount = "+".join(_exact_amount(number, currency) for number, currency in legs)
            for name, held in found.items():
                if account == name or account in held:
                    continue
                bases = (_hash_base(entry.date.isoformat(), amount, given, name) for given in descriptions)
                if any(_digest(base) in digests for base in bases):
                    held.add(account)
    return {name: sorted(held) for name, held in found.items()}


def answer(file: Path, names: Sequence[str]) -> dict[str, Any]:
    """What the ledger says of each of `names`; `complete` is false when part of it was not read, so it cannot say."""
    from bea_engine import managed_load

    entries, errors, _ = managed_load.load_file(file)
    active = windows(entries)
    wanted = list(dict.fromkeys(_nfc(name) for name in names))
    held = holders(entries, [name for name in wanted if name not in active])
    accounts = {}
    for name in wanted:
        opened, closed = active.get(name, (None, None))
        accounts[name] = {
            "opened": opened is not None,
            "closed": closed.date.isoformat() if closed is not None else None,
            "held_by": held.get(name, []),
        }
    return {"complete": unread_part(errors) is None, "accounts": accounts}


def moved_to(names: Sequence[str], option: str) -> str:
    """The way on for a name the ledger does not open, whose imported entries are on `names` now."""
    if len(names) == 1:
        where = f"if it was renamed to that, pass {option} {shlex.quote(names[0])}"
    else:
        where = f"if it was renamed to one of them, pass {option} with that name"
    return f"The entries imported into it are on {' and '.join(names)} now: {where}, which takes these settings over."


def gone_source(memory: Remembered, name: str, source: Path, held_by: Sequence[str], open_others: Sequence[str]) -> str:
    """The refusal of a run whose account came from memory and that the ledger does not open."""
    lead = f"{memory.settings} are for {name}, which is not open in this ledger."
    advice = (
        moved_to(held_by, "--account")
        if held_by
        else f"Pass --account with the account {source.name} belongs to: if {name} was renamed, that is its new name, "
        "and it takes these settings over."
    )
    if len(open_others) == 1:
        advice += (
            f" {open_others[0]}, which this header row was read for too, is open: pass --account "
            f"{shlex.quote(open_others[0])} if the export is that account's."
        )
    elif open_others:
        advice += (
            f" This header row was read for {' and '.join(open_others)} too, which are open: pass --account with the "
            "one the export belongs to."
        )
    return f"{lead} {advice} Nothing was written."


def closed_source(memory: Remembered, name: str, source: Path, closed: datetime.date, first: datetime.date) -> str:
    """The refusal of a run whose account came from memory and was closed before the file's first row."""
    return (
        f"{memory.settings} are for {name}, which was closed {closed}, before the first row of {source.name} "
        f"({first}). Pass --account with the account that replaced it, which takes these settings over. "
        "Nothing was written."
    )


def rules_advice(memory: Remembered) -> str:
    """The way on from a remembered rules file that cannot be read: nobody typed its path on this run.

    The import stops, as it does for a typed one. Going on without the rules
    booked the month uncategorized and dropped the path from memory, so the
    next runs had no rules either after the file was corrected (w1/785).
    """
    return (
        f"{memory.settings} name this rules file. Fix it, then run the same command again: bea still remembers it. "
        f"To import without rules, pass {memory.without_rules}; bea then forgets the file until you pass --rules "
        "again. Nothing was written."
    )


def renamed_advice(memory: Remembered, name: str, option: str) -> str:
    """What a blocked row says of an account memory named, in place of the `add open` that books to two accounts."""
    if option.startswith("--"):
        return f"{memory.settings} name it: if it was renamed, pass {option} with its new name."
    return (
        f"{option} posts to it, and it was open when that importer last read this header row: if it was renamed, "
        "change the name there; if this ledger should still have it, restore its open directive."
    )

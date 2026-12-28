"""What to do about a balance assertion that fails, or a pad that nothing uses."""

from __future__ import annotations

import datetime
import os
import re
import shlex
from collections.abc import Callable, Iterable
from decimal import Decimal
from pathlib import Path
from typing import TYPE_CHECKING, Any

from bea_engine.ledger.entry_places import _described_change, _location, _meta_location, _proposed_entry
from bea_engine.ledger.held_units import (
    LedgerHoldings,
    book_units,
    credit_root,
    negated_credit_hint,
    unsigned_credit_note,
)
from bea_engine.ledger.text import (
    bea_command,
    pads_fill_assertions,
    raw_skips,
)
from bea_engine.ledger.write import LedgerSnapshot, member_lines
from bea_engine.query import is_padding

if TYPE_CHECKING:
    from bea_engine.ledger.rewrites import Change


# How to date and reconcile an assertion being written, so not advice for one
# a write merely finds failing in books that were already broken (w5/396).
_BALANCE_DATE_HINT = (
    "Balance assertions run at the start of the day, before that day's transactions. "
    "For a statement closing balance, use the following day's date. "
    "Review missing or duplicate transactions and record known fees as transactions before adjusting."
)


def _balance_recovery_hints(
    balance: Any,
    source: Path,
    root: Path,
    entries: list[Any],
    options: dict[str, Any],
    snapshot: LedgerSnapshot | None,
    line_counts: dict[Path, int],
    filenames: dict[Path, Path] | None = None,
    unread_hint: Callable[[], str | None] = lambda: None,
    opened_by: Callable[[Any], str | None] = lambda opened: None,
    *,
    holdings: LedgerHoldings,
) -> list[str]:
    from beancount.core.data import Transaction

    held = book_units(entries, balance.account, balance.amount.currency, balance.date)
    sign = negated_credit_hint(balance.account, balance.amount.number, held, balance.amount.currency, options)
    # What the account holds that this assertion does not count (w1/766). A
    # transaction may still be missing, unless those units are worth just the
    # figure and the account never held the currency.
    valued: list[str] = []
    beside = holdings.beside(balance)
    if beside is not None and (beside.worth is not None or not beside.cash_before):
        if _written_before(balance, source, snapshot, line_counts):
            valued = beside.corrected(f"the assertion at {source}:{balance.meta['lineno']}")
        elif any(
            isinstance(entry, Transaction)
            and entry.meta.get("filename") == balance.meta.get("filename")
            and entry.meta.get("lineno", 0) > line_counts[source]
            and any(f"{leg.account}:".startswith(f"{balance.account}:") for leg in entry.postings)
            for entry in entries
        ):
            # Units this write brings are not in the ledger yet for a command to assert.
            valued = beside.corrected("that assertion")
        else:
            into = None if source.resolve() == root.resolve() else os.path.relpath(source, root.parent)
            valued = beside.steps(bea_command(root), into)
        if beside.worth is not None and not beside.cash_before:
            return valued
    steps = _balance_recovery_steps(
        balance, held, source, root, entries, options, snapshot, line_counts, filenames, unread_hint, opened_by
    )
    return [*([sign] if sign else []), *valued, *steps]


def _written_before(balance: Any, source: Path, snapshot: LedgerSnapshot | None, line_counts: dict[Path, int]) -> bool:
    """Whether the ledger already has this assertion, rather than the write adding it."""
    # Counted once per file (w5/124): a ledger failing thousands of existing
    # assertions otherwise re-splits the whole source for each of them.
    if source not in line_counts:
        line_counts[source] = len(member_lines(source, snapshot.contents.get(source, b""))) if snapshot else 0
    return bool(balance.meta.get("lineno", 0) <= line_counts[source])


def _assertion_key(balance: Any) -> tuple[Any, ...]:
    """A balance assertion's identity across the loads before and after a write, which can move its line."""
    return (balance.date, balance.account, balance.amount.number, balance.amount.currency)


def _appended_transactions(
    entries: Iterable[Any], filenames: dict[Path, Path], original_lines: dict[Path, list[bytes]]
) -> list[Change]:
    """The transactions a write that only appends adds, a pad's padding included: it carries the pad's line."""
    from beancount.core.data import Transaction

    from bea_engine.ledger.rewrites import Change

    return [
        Change(entry, True)
        for entry in entries
        if isinstance(entry, Transaction) and _proposed_entry(entry, filenames, original_lines)
    ]


def _broken_assertion_hint(
    balance: Any,
    location: str,
    changes: Iterable[Change],
    filenames: dict[Path, Path],
    pads: frozenset[tuple[Any, Any]],
    again: str | None = None,
) -> str | None:
    """What moves an assertion that held before the write, from the write's own `changes`, or None.

    Advice for writing an assertion ("use the following day's date", "edit
    that assertion; adding another balance would duplicate it") sent an agent
    to edit a reconciled statement balance to make room for an entry more
    likely duplicated or misdated (w1/456). None where a pad of the asserted
    account itself moves it: an `add balance --pad-from` that disagrees with
    the assertion is answered by the advice it was written for.

    A rewritten entry moves the account by what the edit changes there: the
    legs it posted before were already counted by the assertion. Its whole
    posting read "+3000.00 USD" under a "500.00 too much" error, and its
    remedy said to re-date an entry `bea update` cannot re-date, which would
    have moved those counted legs too (w1/464).

    An entry the write leaves as it is can move the account too, and is never
    called rewritten: one that booking gives up on because the write took its
    lot, or one that books another lot now. An assertion that fails only for
    the first kind says no more than that (w1/736). `again` is what the write
    was told to do for the lots it takes, which makes the assertion hold too.

    `pads` are the load's `padding_locations`: a transaction a ledger line
    flags `P` is no pad, and read as one it was answered by that advice (w1/618).
    """
    subaccount = f"{balance.account}:"
    currency = balance.amount.currency

    def legs(entry: Any) -> list[Decimal]:
        # The entry's postings to the asserted subtree and currency before the assertion's day.
        if entry.date >= balance.date:
            return []
        return [
            posting.units.number
            for posting in entry.postings
            if (posting.account == balance.account or posting.account.startswith(subaccount))
            and posting.units is not None
            and posting.units.currency == currency
            and posting.units.number is not None
        ]

    def total(numbers: list[Decimal]) -> Decimal | None:
        # The first amount as written: `0 + x` rounds a 29-digit one (w5/1075).
        net: Decimal | None = None
        for number in numbers:
            net = number if net is None else net + number
        return net

    moves: list[tuple[Change, Decimal]] = []
    # Whether a rewrite brings a leg into the subtree, which it can then retarget elsewhere.
    onto = False
    for change in changes:
        entry = change.entry
        posted = legs(entry)
        net = total(posted)
        counted = legs(change.replaced) if change.replaced is not None else []
        if (was := total(counted)) is not None:
            net = was.copy_negate() if net is None else net - was
        if not net:
            continue
        if is_padding(entry, pads) and entry.postings[0].account == balance.account:
            return None
        onto = onto or (change.rewritten and len(posted) > len(counted))
        moves.append((change, net))
    held = f"The existing assertion at {location} held at {balance.amount.number:f} {currency} before this write"
    if not moves:
        return (
            f"{held}; the write changes what {balance.account} holds before {balance.date}. "
            "Review what it changes there rather than editing that assertion."
        )

    def described(change: Change) -> str:
        if change.appended or change.rewritten:
            return _described_change(change.entry, change.appended, filenames, pads)
        title = "".join(f' "{text}"' for text in (change.entry.payee, change.entry.narration) if text)
        return f"the transaction at {_location(change.entry, filenames)}{title} dated {change.entry.date}"

    def lost(change: Change) -> bool:
        # Whether the entry moves the account only by not booking; a rewrite can also take its leg off it.
        named = any(account == balance.account or account.startswith(subaccount) for account in change.named)
        return change.unbooked and not legs(change.entry) and (named or not change.rewritten)

    many = len(moves) > 1
    if all(lost(change) for change, _ in moves):
        shown = "; ".join(described(change) for change, _ in moves[:5])
        more = f"; and {len(moves) - 5} more" if len(moves) > 5 else ""
        if many:
            return f"{held}; it fails because {len(moves)} transactions no longer book: {shown}{more}."
        return f"{held}; it fails because {shown} no longer books."

    def noted(change: Change) -> str:
        # What an entry the write leaves as it is does differently.
        if change.appended or change.rewritten:
            return described(change)
        return f"{described(change)}, which {'no longer books' if change.unbooked else 'now books differently'}"

    if not many:
        change, net = moves[0]
        comma = "" if change.appended or change.rewritten else ","
        cause = f"{noted(change)}{comma} moves {balance.account} by {net:+f} {currency} before it"
    else:
        shown = "; ".join(f"{noted(change)} ({net:+f} {currency})" for change, net in moves[:5])
        more = f"; and {len(moves) - 5} more" if len(moves) > 5 else ""
        moved = sum((net for _, net in moves), Decimal(0))
        own = " this write adds or changes" if all(change.appended or change.rewritten for change, _ in moves) else ""
        cause = f"{len(moves)} entries{own} move {balance.account} by {moved:+f} {currency} before it: {shown}{more}"
    if again is not None:
        return f"{held}; {cause}. It holds again with {again}."
    if not all(change.appended for change, _ in moves):
        many = sum(change.rewritten for change, _ in moves) > 1
        remedy = "Leave the changes out" if many else "Leave the change out"
        if onto:
            legs_to = "the legs to accounts" if many else "the leg to an account"
            remedy += f", or retarget {legs_to} outside {balance.account}"
        return f"{held}; {cause}. {remedy}."
    pronoun, verb, target = ("they", "are", "them") if many else ("it", "is", "it")
    return (
        f"{held}; {cause}. If {pronoun} {verb} already recorded, leave {target} out; "
        f"if {pronoun} happened after that statement, date {target} {balance.date} or later."
    )


def _balance_recovery_steps(
    balance: Any,
    held: Decimal,
    source: Path,
    root: Path,
    entries: list[Any],
    options: dict[str, Any],
    snapshot: LedgerSnapshot | None,
    line_counts: dict[Path, int],
    filenames: dict[Path, Path] | None = None,
    unread_hint: Callable[[], str | None] = lambda: None,
    opened_by: Callable[[Any], str | None] = lambda opened: None,
) -> list[str]:
    import datetime

    from beancount.core.data import Close, Open, Transaction

    # A currency the account's open excludes: no missing transaction or pad
    # can put it there, so that advice would only mislead (w5/350).
    opened = next((e for e in entries if isinstance(e, Open) and e.account == balance.account), None)
    if opened is not None and opened.currencies and balance.amount.currency not in opened.currencies:
        allowed = ", ".join(opened.currencies)
        return [
            f"{balance.account}'s open allows {allowed} only, so a {balance.amount.currency} balance cannot hold "
            f"there; assert it in {allowed}, or add {balance.amount.currency} to that open."
        ]
    date_hint = _BALANCE_DATE_HINT
    if _written_before(balance, source, snapshot, line_counts):
        return [
            date_hint,
            f"Review transactions against the existing assertion at {source}:{balance.meta['lineno']}. "
            "Correct missing transactions or edit that assertion; adding another balance would duplicate it.",
        ]
    # A balance assertion covers the account's subaccounts too, so activity
    # there is activity here: an opening adjustment on the parent would paper
    # over a discrepancy in the child.
    subaccount = f"{balance.account}:"
    if any(
        isinstance(entry, Transaction)
        and entry.date <= balance.date
        and any(
            posting.account == balance.account or posting.account.startswith(subaccount) for posting in entry.postings
        )
        for entry in entries
    ):
        number, currency = balance.amount.number, balance.amount.currency
        note = unsigned_credit_note(balance.account, number, held, currency, balance.tolerance, options)
        # The exact negation already has its own hint, which names the figure to assert.
        return [f"{note}.", date_hint] if note and number != -held else [date_hint]
    if balance.date == datetime.date.min:
        return ["Review the assertion date: an opening adjustment needs an earlier pad date."]
    pad_date = balance.date - datetime.timedelta(days=1)
    active: dict[str, list[str] | None] = {}
    for entry in entries:
        if entry.date > pad_date:
            break
        if isinstance(entry, Open):
            active[entry.account] = entry.currencies
        elif isinstance(entry, Close):
            active.pop(entry.account, None)
    if balance.account not in active:
        # Already opened, only too late: `bea add open` could only be refused
        # as a duplicate, so name the open to move instead (w5/345).
        opened = next((e for e in entries if isinstance(e, Open) and e.account == balance.account), None)
        if opened is not None and opened.date > pad_date:
            plugin = opened_by(opened)
            if plugin is None and _meta_location(opened) == _meta_location(balance):
                # A plugin can give its open the line of the entry it opens the account for.
                plugin = "a plugin"
            if plugin is None:
                return [
                    f"Review the assertion date: {balance.account} opens {opened.date} at "
                    f"{_location(opened, filenames or {})}, not before this {balance.date} assertion. "
                    "Move that open earlier, or use a later --date. Balance assertions run at the start of the day."
                ]
            if opened.date > balance.date:
                return [
                    f"Review the assertion date: {balance.account} opens {opened.date} by {plugin}, not by a line in "
                    f"the ledger, and not before this {balance.date} assertion. Change the ledger lines that plugin "
                    "reads, or use a later --date. Balance assertions run at the start of the day."
                ]
            # `auto_accounts` opens an account on the day of its first entry,
            # here this assertion's own. No line holds that open, and a later
            # --date takes it along; the pad the command below writes the day
            # before opens the account that day (w1/717).
        elif unread_hint():
            # Its unknown-account error names the ledger that may open it (w1/702).
            return []
        else:
            return [
                f"Review the assertion date: {balance.account} must be open on an earlier day "
                "before this balance assertion (bea add open, or a later --date). "
                "Balance assertions run at the start of the day."
            ]
    tolerance = f" ~ {balance.tolerance:f}" if balance.tolerance is not None else ""
    amount = f"{balance.amount.number:f}{tolerance} {balance.amount.currency}"
    owed = credit_root(balance.account, options)
    negated = f"{-balance.amount.number:f}{tolerance} {balance.amount.currency}"
    if not pads_fill_assertions(options):
        # Raw mode checks this assertion with nothing padded, so the `--pad-from`
        # command met the very failure it was offered for (w1/639, w1/643).
        if raw_skips(options, "beancount.ops.pad"):
            why = "skips Beancount\u2019s pad processing, so an opening adjustment with --pad-from would insert nothing"
        else:
            why = "runs the balance checks before the pads, as listed, so --pad-from would pad too late"
        hints = [
            date_hint,
            f'Review missing transactions first. option "plugin_processing_mode" "raw" {why} and the check would '
            'still fail; list plugin "beancount.ops.pad" before plugin "beancount.ops.balance", or drop the raw '
            "mode, to pad balances.",
        ]
        if owed is not None and balance.amount.number > 0:
            hints.append(
                f"{owed} balances are negative in Beancount, so an amount owed of {amount} is asserted as {negated}."
            )
        return hints
    source_account = f"{options['name_equity']}:OpeningBalances"
    allowed_currencies = active.get(source_account)
    if (
        source_account not in active
        or source_account == balance.account
        or (allowed_currencies and balance.amount.currency not in allowed_currencies)
    ):
        source_account = "SOURCE_ACCOUNT"
    command = [
        "bea",
        "--file",
        str(root),
        "add",
        "balance",
        "--date",
        balance.date.isoformat(),
        "--account",
        balance.account,
        "--amount",
        amount,
        "--pad-from",
        source_account,
    ]
    if source.resolve() != root.resolve():
        command.extend(["--into", os.path.relpath(source, root.parent)])
    hints = [
        date_hint,
        "Review missing transactions first. The following command creates an intentional opening adjustment.",
    ]
    if owed is not None and balance.amount.number > 0:
        # Run verbatim, the positive command added a loan to net worth (w5/611).
        flipped = [*command]
        flipped[flipped.index("--amount") + 1] = negated
        hints.append(
            f"{owed} balances are negative in Beancount, so an amount owed of {amount} is asserted as "
            f"{negated}. Opening adjustment command for that: " + shlex.join(flipped)
        )
        hints.append("Opening adjustment command as asserted: " + shlex.join(command))
    else:
        hints.append("Opening adjustment command: " + shlex.join(command))
    if source_account == "SOURCE_ACCOUNT":
        hints.append(
            f"Replace SOURCE_ACCOUNT with the intended adjustment source, active on {pad_date} "
            f"and allowing {balance.amount.currency}."
        )
    return hints


def _opened_after(account: str, date: Any, entries: list[Any]) -> Any:
    """The date `account` opens, when that is after `date`; otherwise None."""
    from beancount.core.data import Open

    opened = next((entry.date for entry in entries if isinstance(entry, Open) and entry.account == account), None)
    return opened if opened is not None and opened > date else None


def _unused_pad_hint(
    pad: Any,
    entries: list[Any],
    errors: list[Any],
    filenames: dict[Path, Path],
    *,
    appended: bool = True,
    staged: bool = False,
    command: str = "bea",
    into: str | None = None,
    refused: bool,
    proposed: Callable[[Any], bool],
    others: bool,
    checks_first: bool = False,
) -> str:
    """Why Beancount found nothing for this pad to fill, as a next step.

    Beancount applies a pad to the first assertion in each currency that
    follows it on the account (or a subaccount), until the next pad there. So
    a pad is unused because nothing follows it, because a later pad took its
    assertions over, or because every assertion it reached already held — and
    only that last case means the book balance already matches. An earlier
    assertion that holds still consumes the pad, leaving a later failing one
    unpadded; claiming "already matches" there contradicted the failure
    printed beside it. `staged` says the pad is already in the books with its
    balance still missing — the warning on a staged pad, or a refusal detail
    while one waits — where the atomic hint would send the user to a
    `--pad-from` the staged pad itself blocks (w5/799).

    `command` is the `bea` prefix that reaches the ledger from the working
    directory and `into` the refused pad's file when it is not the root: the
    atomic remedy is printed to be pasted, so it names that ledger and the
    pad's own account, source and date. With placeholders and no `--file`,
    the paste wrote the pair into whatever ledger cwd discovery found, and the
    default `--pad-date` moved the pad (w1/371). `proposed` tells an entry of
    this write's append, which `refused` says stays out of the file: only then
    is it "not written" (w1/691). `others` says the ledger keeps an error of
    another entry, past which its balance needs `--allow-errors`. `checks_first`
    says raw mode checks assertions before it pads, so neither remedy would
    fill the pad (w1/643).
    """
    from beancount.core.data import Balance, Open, Pad

    if pad is None:
        atomic = (
            f" Add both directives atomically with {command} add balance --pad-from ACCOUNT"
            " --date YYYY-MM-DD --amount 'NUMBER CURRENCY' --account ACCOUNT."
        )
    else:
        allowed = next(
            (entry.currencies for entry in entries if isinstance(entry, Open) and entry.account == pad.account), None
        )
        currency = allowed[0] if allowed and len(allowed) == 1 else "CURRENCY"
        remedy = [
            *("add", "balance", "--account", pad.account, "--pad-from", pad.source_account),
            *("--pad-date", pad.date.isoformat(), "--date", "YYYY-MM-DD", "--amount", f"NUMBER {currency}"),
            *(("--into", into) if into else ()),
        ]
        atomic = (
            f" Add both directives atomically, with a balance --date after {pad.date}: {command} {shlex.join(remedy)}."
        )
    if checks_first:
        atomic = (
            ' option "plugin_processing_mode" "raw" runs the balance checks before the pads, as listed, so no pad can '
            'meet an assertion; list plugin "beancount.ops.pad" before plugin "beancount.ops.balance", or drop the '
            "raw mode, to pad balances."
        )
    position = next((index for index, entry in enumerate(entries) if entry is pad), None)
    if pad is None or position is None:
        return atomic
    prefix = f"{pad.account}:"
    reached: list[Any] = []
    superseded_by = None
    for entry in entries[position + 1 :]:
        if isinstance(entry, Pad) and entry.account == pad.account:
            superseded_by = entry
            break
        if isinstance(entry, Balance) and (entry.account == pad.account or entry.account.startswith(prefix)):
            reached.append(entry)
    if not reached:
        window = ""
        if superseded_by is not None:
            # The refused pad is not in the file: its line number lies past
            # the end, so it is named as the refusals name a proposed append
            # (w1/430).
            unwritten = refused and proposed(superseded_by)
            if not staged or unwritten or superseded_by.date == pad.date:
                later = (
                    "The proposed pad (not written) would take over"
                    if unwritten
                    else f"The later pad at {_location(superseded_by, filenames)} takes over"
                )
                return f" {later} the assertions after it, leaving this pad nothing to fill; keep one of the two pads."
            # Both pads are good while an assertion can still come between
            # them. One on the later pad's own day does: a day's balances run
            # before its pads (w1/691).
            window = (
                f", dated after {pad.date} and no later than {superseded_by.date} "
                f"(the next pad, at {_location(superseded_by, filenames)}),"
            )
        if staged and not checks_first:
            flag = " --allow-errors" if others else ""
            return (
                f" Staged: add its balance{window} with bea add balance{flag} (without --pad-from), or remove the pad."
            )
        return atomic
    # Keyed by source line: the balance check replaces a failing entry with a
    # copy carrying its difference, so identity does not survive.
    failed = {
        (error.entry.meta.get("filename"), error.entry.meta.get("lineno"))
        for error in errors
        if isinstance(error.entry, Balance) and "Balance failed" in getattr(error, "message", "")
    }
    first_by_currency: dict[str, Any] = {}
    for balance in reached:
        first = first_by_currency.setdefault(balance.amount.currency, balance)
        if first is not balance and (balance.meta.get("filename"), balance.meta.get("lineno")) in failed:
            if first.date == balance.date:
                # "Date the pad after" that same day cannot be done: the day
                # already holds an assertion, which is the conflict (w5/487).
                return (
                    f" The {first.date} assertion at {_location(first, filenames)} already asserts this "
                    "account on that day and consumes the pad; two different assertions for one account and "
                    "currency on one day cannot both hold, so remove one of the two."
                )
            return (
                f" A pad fills only the first later assertion in each currency; the {first.date} assertion at "
                f"{_location(first, filenames)} already holds and consumes it, so the {balance.date} assertion "
                f"stays unpadded. Date the pad after {first.date}."
            )
    if not refused:
        first = reached[0]
        return (
            f" The {first.date} assertion at {_location(first, filenames)} already holds, "
            "so this pad has nothing to fill; remove it."
        )
    if not appended:
        # A pad already in the books, orphaned by this write: no option of the
        # command at hand put it there, so `--pad-from` advice does not apply.
        first = reached[0]
        return (
            f" With this change the book balance already matches the {first.date} assertion at "
            f"{_location(first, filenames)}, so this existing pad would have nothing to fill. "
            "Remove that pad first, or leave the balance to it."
        )
    # `add balance --pad-from` drops a pad the matching balance does not need
    # before validating, so only `add pad` gets here; it has no `--pad-from`
    # to omit (w5/299).
    first = reached[0]
    return (
        f" The {first.date} assertion at {_location(first, filenames)} already holds, "
        "so this pad would have nothing to fill; it need not be added."
    )


_ACCUMULATED = re.compile(r"accumulated (?P<amount>-?[\d.,]+ \S+)")


def _subtree_holders(entries: list[Any], account: str, currency: str, date: datetime.date) -> list[tuple[str, Decimal]]:
    """Nonzero per-account holdings in `account`'s subtree when a `date` assertion runs.

    The sibling `book_units` sums the subtree; this names who holds it, so a
    `check_drained` refusal can say the money sits in a subaccount. Same-day
    postings count: a drain dated on the close date clears the assertion.
    """
    from beancount.core.data import Transaction

    prefix = f"{account}:"
    totals: dict[str, Decimal] = {}
    for entry in entries:
        if not (isinstance(entry, Transaction) and entry.date <= date):
            continue
        for posting in entry.postings:
            units = posting.units
            if units is None or units.number is None or units.currency != currency:
                continue
            if posting.account == account or posting.account.startswith(prefix):
                totals[posting.account] = totals.get(posting.account, Decimal(0)) + units.number
    return [(name, total) for name, total in sorted(totals.items()) if total != 0]


def _drained_close_hint(balance: Any, closing: Any, message: str, options: dict[str, Any], entries: list[Any]) -> str:
    """What the account still holds at its close, and how to get it to zero."""
    plugins = [str(name) for name, _ in options.get("plugin") or ()]
    plugin = "check_drained" if any(name.endswith("check_drained") for name in plugins) else "a plugin"
    held = _ACCUMULATED.search(message)
    holding = f"still holds {held.group('amount')}" if held else "is not empty"
    holders = _subtree_holders(entries, balance.account, balance.amount.currency, closing.date)
    subs = [name for name, _ in holders if name != balance.account]
    if subs:
        # Upstream's accumulated amount includes the subtree: telling the
        # user to move it "out of" the parent posts a negative balance to a
        # closed parent while the child keeps the money (w5/771).
        breakdown = ", ".join(f"{name} {total} {balance.amount.currency}" for name, total in holders)
        scope = "its subaccounts" if len(holders) == len(subs) else "the account and its subaccounts"
        drain = f"Drain or close {' and '.join(subs)} first"
        if len(holders) != len(subs):
            drain = f"Drain {balance.account} and drain or close {' and '.join(subs)} first"
        return (
            f"This zero assertion is added by {plugin} for the close of {balance.account} on {closing.date}: "
            f"the balance sits in {scope} ({breakdown}), which balance assertions include. {drain} "
            f"(a drain posts on or before {closing.date}), then close {balance.account}."
        )
    return (
        f"This zero assertion is added by {plugin} for the close of {balance.account} on {closing.date}: the "
        f"account {holding} then. Move that balance out of {balance.account} with a transaction dated on or "
        f"before {closing.date}, then close it."
    )

"""What `bea-engine append` answers: raw Beancount directive text, validated then written.

Free-form ledger text rather than a typed `add` request: parsing, rejecting
configuration directives, and the atomic append all belong here (ADR014 t022).
No `bea` command calls it since `bea ask` was removed.

A dry-run answers with a snapshot `token` the caller must pass back on the
commit call. That is how confirmation in the frontend still detects an edit
made while the user was deciding: the token freezes the include graph at
validate time, and the commit refuses if anything changed.
"""

from __future__ import annotations

import hashlib
import json
import os
from functools import cache
from pathlib import Path
from typing import TYPE_CHECKING, Any

from bea_engine import protocol
from bea_engine.ledger import added_costs, commit, lot_moves, proposal, refusals, sale_forms, uncosted_legs
from bea_engine.ledger import write as ledger_write
from bea_engine.ledger.text import (
    folder_document_refusal,
    new_account_format_problem,
    refuse_control_characters,
    without_root_name_errors,
)
from bea_engine.query import format_error

if TYPE_CHECKING:
    from bea_engine.ledger.adding import MisstatedBalance


def answer(
    file: Path,
    text: str,
    *,
    into: Path | None = None,
    allow_errors: bool = False,
    dry_run: bool = False,
    token: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Validate (and optionally append) raw directive text against a ledger."""
    entries = _parse_directives(text, file)
    _refuse_self_rates(entries)
    _refuse_unattachable_documents(text, entries, file, into)
    snapshot = _snapshot_for(file, token)
    _refuse_invisible_new_accounts(entries, file, snapshot)
    target = ledger_write.destination(file, into)
    padded = _PaddedBalances(text, entries, snapshot, target, into)
    gains = proposal.Gains(written=not dry_run)
    try:
        warnings = commit.validate_append(
            file,
            [text],
            allow_errors=allow_errors,
            into=into,
            snapshot=snapshot,
            one_entry_each=False,
            inspect=padded.inspect if padded.lines else None,
            gains=gains,
        )
    except added_costs.SelfCostRejected as refused:
        # `{}` that booking costs in the units' own commodity, refused as a typed `{USD}` is above (w1/355).
        first = refused.refused[0]
        raise protocol.UsageError(f"Write rejected: {first.account} {first.tail}") from None
    except added_costs.LateLotRejected as refused:
        # A lot dated after the purchase that opens it reports a negative holding period (w1/549).
        late = refused.late[0]
        raise protocol.UsageError(f"Write rejected: {late.account} {late.tail} {late.hint}") from None
    except lot_moves.UndatedMoveRejected as refused:
        # A move whose lot names no date is dated the move's day by booking (w1/555).
        raise protocol.UsageError(f"Write rejected: {refused.moves[0].account} {refused.advice}") from None
    except uncosted_legs.UncostedLegRejected as refused:
        if padded.explain(refused):
            raise padded.refusal() from None
        # A sale priced without its lot books a new short beside the lot (w1/437),
        # and a purchase priced without its cost units with no cost basis (w1/440).
        leg = refused.legs[0]
        raise protocol.UsageError(f"Write rejected: {leg.leg} {leg.tail} {' '.join([leg.hint, *leg.more])}") from None
    except added_costs.CurrencyLessCostRejected as refused:
        # A cost with no currency that neither the other legs nor the account's lots give one (w1/637).
        bare = refused.costs[0]
        raise protocol.UsageError(f"Write rejected: {bare.account}: {bare.tail}") from None
    except added_costs.LotCurrencyRejected as refused:
        # Lots selected at a cost with no currency, in an account whose lots are in more than one (w1/698).
        lot = refused.transactions[0][0]
        raise protocol.UsageError(f"Write rejected: posting {lot.number}, {lot.account}: {refused.advice}") from None
    except refusals.CandidateRejected as refused:
        if padded.explain(refused):
            raise padded.refusal() from None
        raise
    if padded.misstated:
        raise padded.refusal()
    warnings = [*warnings, *padded.warnings, *gains.said]
    if dry_run:
        seed = ledger_write.new_include_seed(snapshot, target)
        seeded = seed + snapshot.require_target(target, into=into)
        return {
            "count": len(entries),
            "target": str(target),
            "warnings": warnings,
            "token": _token(snapshot),
            # The aligned lines the commit appends, so a confirmation shows what
            # will be written rather than the proposal before alignment (w5/374).
            "text": ledger_write.appended_lines(seeded, [text]),
            # A new include's file: the lines it starts with, written ahead of
            # the text, and that it is created at all (w5/849).
            "seed": seed.decode("utf-8"),
            "created": not (target.exists() or target.is_symlink()),
        }
    commit.append(
        file, [text], allow_errors=allow_errors, into=into, snapshot=snapshot, one_entry_each=False, gains=False
    )
    return {"written": len(entries), "target": str(target), "warnings": warnings}


class _PaddedBalances:
    """The balances the text asserts that hold only through a pad, judged on the load that validates it (w1/724).

    A pad makes an assertion pass whatever its figure, so the validation said
    nothing of a card's 500.00 owed asserted as `500.00 USD`, nor of a closing
    balance whose pad counts its own day twice, and both were offered to the
    user with no word. `add balance` and `bea import` refuse them by the same
    judgement (`adding.misstated_balances`).
    """

    def __init__(
        self, text: str, entries: list[Any], snapshot: ledger_write.LedgerSnapshot, target: Path, into: Path | None
    ) -> None:
        from beancount.core.data import Balance

        self.text, self.snapshot, self.target, self.into = text, snapshot, target, into
        #: The lines of `text` that assert a balance: with none, there is nothing to judge.
        self.lines = {entry.meta["lineno"] for entry in entries if isinstance(entry, Balance)}
        self.misstated: list[MisstatedBalance] = []
        self.warnings: list[str] = []
        self._staged: dict[Path, Path] = {}
        self._added_pads: set[int] = set()
        #: Each assertion the load found failing, by its real file and line.
        self._failing: dict[tuple[Path, Any], Any] = {}

    def inspect(self, candidate: list[Any], staged: dict[Path, Path], options: dict[str, Any]) -> None:
        """`validate_append`'s `inspect`: read the candidate it loaded."""
        from beancount.core.data import Balance, Pad

        from bea_engine.ledger.adding import misstated_balances

        original = self.snapshot.require_target(self.target, into=self.into)
        seeded = ledger_write.new_include_seed(self.snapshot, self.target) + original
        [(first, _)] = ledger_write.appended_spans(seeded, [self.text])
        destination = self.target.resolve()

        @cache
        def lands(name: str) -> bool:
            return staged.get(Path(name), Path(name)).resolve() == destination

        def added(entry: Any) -> bool:
            line = entry.meta.get("lineno")
            return isinstance(line, int) and line >= first and lands(str(entry.meta.get("filename")))

        marks = [entry for entry in candidate if isinstance(entry, Balance | Pad)]
        pads = {entry.account for entry in marks if isinstance(entry, Pad) and added(entry)}
        recorded = {
            (entry.date, entry.account, entry.amount.currency)
            for entry in marks
            if isinstance(entry, Balance) and not added(entry)
        }

        def judged(balance: Any) -> bool:
            # One the ledger already asserts is padded, or not, whatever the text repeats.
            return (
                added(balance)
                and balance.meta["lineno"] - first + 1 in self.lines
                and (
                    balance.account in pads or (balance.date, balance.account, balance.amount.currency) not in recorded
                )
            )

        self._staged = staged
        self.misstated, warned = misstated_balances(candidate, added, judged, options)
        self.warnings = [warning for _, warning in warned]
        self._added_pads = {id(item.pad) for item in self.misstated if added(item.pad)}
        self._failing = {
            self._place(entry): entry for entry in marks if isinstance(entry, Balance) and entry.diff_amount is not None
        }

    def _place(self, entry: Any) -> tuple[Path, Any]:
        """An entry's file and line, naming the file its staged copy stands for."""
        path = Path(str(entry.meta.get("filename")))
        return self._staged.get(path, path), entry.meta.get("lineno")

    def explain(self, rejected: refusals.CandidateRejected) -> bool:
        """Whether every failure of the text is a misstated balance's: one its padding moved, or its pad.

        A pad that hides the first figure's wrong sign makes the next, right
        one fail, and the refusal advised the wrong sign for that one. Beside
        lots at cost the pad itself fails on the balance's line, with no word
        of the day, or is refused as a transfer to record (w1/728). A text with
        any other fault keeps the refusal that names it.
        """
        if not self.misstated or rejected.preexisting_only:
            return False
        beside_lots = {self._place(item.balance) for item in self.misstated if item.at_cost}

        def moved(place: tuple[Path, Any], kind: str) -> bool:
            if "Attempt to pad an entry with cost" in kind or kind == "uncosted move":
                return place in beside_lots
            failed = self._failing.get(place)
            return (
                failed is not None
                and "Balance failed" in kind
                and any(
                    failed.date > item.pad.date
                    and failed.amount.currency == item.balance.amount.currency
                    and any(
                        f"{name}:".startswith(f"{failed.account}:")
                        for name in (item.pad.account, item.pad.source_account)
                    )
                    for item in self.misstated
                )
            )

        places = rejected.locations
        return bool(places) and all(map(moved, places, rejected.kinds_at(range(len(places)))))

    def refusal(self) -> protocol.UsageError:
        """`add balance`'s explanation, then the directive to propose instead: a model has none of its flags."""
        reasons = dict.fromkeys(self._reason(item) for item in self.misstated)
        return protocol.UsageError(f"Write rejected: {' '.join(reasons)}")

    def _reason(self, item: MisstatedBalance) -> str:
        from bea_engine.ledger.adding import PAD_LEFT_UNUSED

        figure, own_pad = item.figure, id(item.pad) in self._added_pads
        path, line = self._place(item.pad)
        met = f"`{figure.date} balance {figure.balance.account} {figure.amount}`"
        if figure.beside is not None:
            met = figure.beside.directives()
        remedy = f"Propose the text again with {met} in place of that balance"
        if item.unused and own_pad:
            remedy += f" and without that pad: {PAD_LEFT_UNUSED}"
        elif item.unused:
            remedy += (
                f", once the user has deleted that pad (or dated it {figure.date} or later, if a later assertion "
                f"still needs it), which a proposal cannot do: {PAD_LEFT_UNUSED}"
            )
        right = item.recorded() if item.at_cost else "record it with bea add balance"
        return (
            f"{item.why('proposed pad' if own_pad else f'pad at {path}:{line}')} {remedy}. If {item.claim}, ask the "
            f"user to {right}."
        )


def _refuse_unattachable_documents(text: str, entries: list[Any], file: Path, into: Path | None) -> None:
    """Refuse a `document` naming a file outside the ledger's folder, before anything looks for it.

    Validation reports a missing document file, so the answer told the model
    whether any path on the machine exists — one bit per call, with nothing
    shown to the user (w5/848). Outside the folder is refused the same way
    whether or not the file is there. Inside it, a path naming a folder is
    refused as `add document` refuses it (w1/350): a missing file there is
    already reported, so the refusal tells the model nothing new.
    """
    from beancount.core.data import Document
    from beancount.parser import parser

    if not any(isinstance(entry, Document) for entry in entries):
        return
    folder = Path(file).resolve().parent
    destination = ledger_write.destination(file, into)
    holder = destination.parent
    # Parsed as the file it lands in, so a relative path resolves beside it
    # as the loader will resolve it, not against this process's directory.
    located, _, _ = parser.parse_string(text, report_filename=str(destination))
    for entry in located:
        if not isinstance(entry, Document):
            continue
        named = Path(os.path.expanduser(str(entry.filename))).resolve()
        if not named.is_relative_to(folder):
            raise protocol.UsageError(
                "Write rejected: an AI-proposed document must name a file inside the ledger's folder; "
                "this one is outside it. Move the file into the ledger's folder first."
            )
        if refusal := folder_document_refusal(holder, os.path.relpath(entry.filename, holder)):
            raise protocol.UsageError(f"Write rejected: {refusal}")


def _refuse_self_rates(entries: list[Any]) -> None:
    """Refuse a posting held at a cost or priced in its own commodity, as `add` refuses it (w1/278)."""
    from bea_engine import managed_load

    for entry in entries:
        for posting in getattr(entry, "postings", None) or []:
            tail = managed_load.self_rate_tail(posting)
            if tail is not None:
                raise protocol.UsageError(f"Write rejected: {posting.account} {tail}")


def _parse_directives(text: str, file: Path) -> list[Any]:
    """Dated ledger entries only — options, plugins and includes are refused here."""
    from beancount.parser import lexer, parser

    refuse_control_characters(text, what="the directive text")
    if any(kind in ledger_write.CONFIG_TOKENS for kind, *_ in lexer.lex_iter_string(text)):  # type: ignore[no-untyped-call]
        raise protocol.UsageError(
            "Write rejected: provide dated ledger directives only; configure options, plugins and includes separately."
        )
    entries, errors, _ = parser.parse_string(text)
    # Root names are ledger options; the validated append that follows checks them.
    errors = without_root_name_errors(errors)
    if errors or not entries:
        detail = "; ".join(_explained(error, entries, file) for error in errors) or "No dated directives were supplied."
        raise protocol.LedgerError(f"Write rejected: {detail}")
    return list(entries)


def _explained(error: Any, entries: list[Any], file: Path) -> str:
    """A parser error, and for a sale priced in another currency than its cost, what `add` says of its lot (w1/707)."""
    from bea_engine import managed_load

    message = format_error(error)
    if uncosted_legs.COST_AND_PRICE_CURRENCIES not in message:
        return message
    line = (error.source or {}).get("lineno")
    for entry in entries:
        for posting in getattr(entry, "postings", None) or []:
            if (posting.meta or {}).get("lineno") == line:
                try:
                    existing, _, options = managed_load.load_file(file)
                except (OSError, protocol.EngineError):
                    return message
                advice = sale_forms.foreign_price_advice(existing, options, posting, entry.date)
                return f"{message}. {advice}" if advice is not None else message
    return message


def _refuse_invisible_new_accounts(entries: list[Any], file: Path, snapshot: ledger_write.LedgerSnapshot) -> None:
    """Refuse a format character in an account the text opens or posts to, unless the ledger already opens it.

    A zero-width space in `Assets:Ca\u200bsh` showed invisibly on the
    approval panel, and approving it split the balance across two
    identical-looking accounts (w5/847). `add` refuses such a new name already;
    an existing one (a ZWNJ a script needs) is still written to. The ledger is
    loaded only when a name carries such a character.
    """
    from beancount.core.data import Open
    from beancount.core.getters import get_entry_accounts

    from bea_engine import managed_load

    names = {name for entry in entries for name in get_entry_accounts(entry)}
    suspect = sorted(name for name in names if new_account_format_problem(name) is not None)
    if not suspect:
        return
    existing, _, _ = managed_load.load_file(file, snapshot=snapshot)
    opened = {entry.account for entry in existing if isinstance(entry, Open)}
    for name in suspect:
        if name not in opened:
            raise protocol.UsageError(f"Write rejected: {new_account_format_problem(name)}")


def _snapshot_for(file: Path, token: dict[str, str] | None) -> ledger_write.LedgerSnapshot:
    """Capture now, or refuse when a prior dry-run's token no longer matches."""
    snapshot = ledger_write.LedgerSnapshot.capture(file)
    if token is None:
        return snapshot
    current = _token(snapshot)
    if current != token:
        raise protocol.ConflictError(
            "The ledger changed while the operation was running; nothing was written. Retry the command."
        )
    return snapshot


def _token(snapshot: ledger_write.LedgerSnapshot) -> dict[str, str]:
    """Digest existing files; a planned destination must still be absent at commit."""
    return {
        str(path): hashlib.sha256(content).hexdigest()
        for path, content in sorted(snapshot.contents.items(), key=lambda item: str(item[0]))
        if snapshot.stats[path] is not None
    }


def parse_token(value: str) -> dict[str, str]:
    """The `--token` JSON object from a prior dry-run, or a usage failure."""
    try:
        raw = json.loads(value)
    except ValueError as exc:
        raise protocol.UsageError(f"--token is not valid JSON: {exc}.") from None
    if not isinstance(raw, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in raw.items()):
        raise protocol.UsageError("--token must be a JSON object of path → digest strings.")
    return raw

"""How a refused write says which errors refuse it: the exception, and the lines its errors are printed as."""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Any, Literal

from bea_engine.ledger.entry_places import StagedFiles, renumbered
from bea_engine.ledger.lot_specs import ToldRow
from bea_engine.ledger.text import escape_format_characters
from bea_engine.ledger.write import LedgerSnapshot, unread_root_hint
from bea_engine.protocol import (
    LedgerError,
    PluginExited,
)


class CandidateRejected(LedgerError):
    """A refused candidate, with the file and line of each error behind the refusal.

    The locations let a batch writer tell which of its appended rows failed
    from the one load it already paid for, instead of reloading per row.
    """

    #: What the rows of the write that are refused for the lots they name are told to take instead (w1/775).
    told: Sequence[ToldRow] = ()

    def __init__(
        self,
        message: str,
        *,
        details: list[str],
        locations: list[tuple[Path, int | None]],
        records: list[_ErrorRecord],
        ledger_errors: list[str] | None = None,
        preexisting_only: bool = False,
        every_error: bool = False,
    ) -> None:
        super().__init__(message, details=details, ledger_errors=ledger_errors)
        self.locations = locations
        self._records = records
        # True when the write adds nothing wrong and the books were already
        # broken: no row is the cause, so `--partial` cannot help (w5/725).
        self.preexisting_only = preexisting_only
        # True when these are all the errors of the load. A refusal raised
        # before those are read leaves out what else is wrong (w1/767).
        self.every_error = every_error

    def details_at(self, positions: Iterable[int]) -> list[str]:
        """The detail lines for the errors at these positions in `locations` alone."""
        return _collapse_repeats([self._records[position] for position in positions])

    def kinds_at(self, positions: Iterable[int]) -> list[str]:
        """What the loader itself says at these positions, without a location or advice."""
        return [self._records[position].kind for position in positions]

    def causes_at(self, position: int) -> tuple[int, ...]:
        """The lines of the write's own entries that make an entry of the ledger fail at this position (w1/761)."""
        return self._records[position].causes

    def alone_at(self, position: int) -> tuple[str, ...]:
        """The texts of the rows at `causes_at` that would make it fail without the others (w1/779)."""
        return self._records[position].alone

    def undone_at(self, position: int) -> Any:
        """The entry of the ledger that fails at this position, as typed, where the write is known to be why."""
        return self._records[position].undone

    def entries_failed(self, positions: Iterable[int] | None = None) -> set[tuple[Path, int | None]]:
        """Where the ledger's own entries fail, of the errors at these positions, or of all."""
        at = range(len(self.locations)) if positions is None else positions
        return {self.locations[n] for n in at if not self._records[n].message.startswith(_NOT_WRITTEN)}


class RowText(str):
    """The text of one directive a batch or an import adds, with what its user calls the row (w1/716).

    Two rows can hold the same text, so only this tells a refusal which row
    another one repeats. `row` reads "row 3 of this import", and `field` names
    what the user would change to tell two such rows apart. `form` is how it
    gives transactions to write instead: as `rows` of the batch, or as
    commands `chained` in one line, since a statement's own row is not
    theirs to change (w1/762).
    """

    row: str
    field: str
    form: Literal["rows", "chained"]

    def __new__(cls, text: str, row: str, field: str, form: Literal["rows", "chained"]) -> RowText:
        made = super().__new__(cls, text)
        made.row, made.field, made.form = row, field, form
        return made

    @property
    def number(self) -> int:
        """What its user counts the row by."""
        return int(self.row.split()[1])


def _exit_refusal(exc: PluginExited, filenames: StagedFiles) -> CandidateRejected:
    """A candidate whose plugin ended the load, refused as the plugin's raised exception is (w1/526).

    The plugin may exit only on what the write adds, so its lines name the
    files the staged copies stand for, under the headline any other new
    error gets. The ledger as it stands is not loaded again to tell an exit
    the write caused from one it already had: that runs the plugin a second
    time, and neither one is a write `--allow-errors` can pass (w5/674).
    """
    records = []
    for error, line in zip(exc.errors, exc.details, strict=True):
        source = getattr(error, "source", None) or {}
        lineno = source.get("lineno")
        records.append(
            _ErrorRecord(
                getattr(error, "message", str(error)),
                filenames.unstaged(line),
                lineno if isinstance(lineno, int) else None,
                [],
                Path(str(source.get("filename", "<load>"))),
            )
        )
    return CandidateRejected(
        "The change would leave the ledger invalid; nothing was written.",
        details=_collapse_repeats(records),
        locations=[(record.source, record.lineno) for record in records],
        records=records,
    )


@dataclass(frozen=True)
class _ErrorRecord:
    """One loader error, kept separable so identical problems can be merged."""

    kind: str
    message: str
    lineno: int | None
    hints: list[str]
    source: Path
    #: Said once after all the errors, where the same one explains several of them (w1/702).
    note: str | None = None
    #: The same in several lines, ahead of the notes, and the lines of the write's entries behind the error (w1/761).
    advice: tuple[str, ...] = ()
    causes: tuple[int, ...] = ()
    #: The texts of the rows there that are enough by themselves, and the entry they make fail, as typed (w1/779).
    alone: tuple[str, ...] = ()
    undone: Any = None


def _collapse_repeats(records: list[_ErrorRecord]) -> list[str]:
    """One line per distinct problem, naming the other lines it occurs on.

    A single unopened account referenced by forty imported rows is one thing to
    fix, and forty identical paragraphs bury the hint that says how.

    Upstream can also report one problem twice for the same line (an unknown
    account on a balance, an inactive pad source), sometimes with different
    hints attached. Those are one record, line or no line, carrying every hint
    either had — otherwise the output names the line as "1 more line" of
    itself, or prints the same paragraph twice.

    The repeats can sit in other included files. A bare number reads as a line
    of the file the message names, so an occurrence elsewhere carries its own
    file (w5/146).

    Only records that say the same thing past their location are one problem:
    a note and a transaction naming one inactive account are told to correct
    different directives, and folding one into the other's paragraph printed
    the first one's remedy for both (w1/281).

    An occurrence in the proposed text is counted, not placed: its line is one
    of a file that was never written (w1/767).
    """
    distinct: dict[tuple[str, str, int | None, Path], _ErrorRecord] = {}
    for record in records:
        same = distinct.get((record.kind, record.message, record.lineno, record.source))
        if same is None:
            distinct[(record.kind, record.message, record.lineno, record.source)] = _ErrorRecord(
                record.kind, record.message, record.lineno, list(record.hints), record.source
            )
        else:
            same.hints.extend(hint for hint in record.hints if hint not in same.hints)
    order: list[tuple[str, str, tuple[str, ...]]] = []
    grouped: dict[tuple[str, str, tuple[str, ...]], list[_ErrorRecord]] = {}
    for record in distinct.values():
        key = (record.kind, _unlocated(record), tuple(record.hints))
        if key not in grouped:
            grouped[key] = []
            order.append(key)
        grouped[key].append(record)
    messages = []
    for key in order:
        occurrences = grouped[key]
        message = occurrences[0].message
        first = occurrences[0].source
        written = [record for record in occurrences[1:] if not record.message.startswith(_NOT_WRITTEN)]
        proposed = len(occurrences) - 1 - len(written)
        others = [
            str(record.lineno) if record.source == first else f"{record.source}:{record.lineno}"
            for record in written
            if record.lineno is not None
        ]
        if len(others) == len(written) and others:
            plural = "" if len(others) == 1 else "s"
            message += f" Same problem on {len(others)} more line{plural}: {', '.join(others)}."
        if proposed:
            plural = "" if proposed == 1 else "s"
            message += f" Same problem in {proposed} more place{plural} of the proposed append."
        messages.append(message)
        messages.extend(occurrences[0].hints)
    for advice in dict.fromkeys(record.advice for record in records):
        messages.extend(advice)
    messages.extend(dict.fromkeys(record.note for record in records if record.note))
    return [escape_format_characters(message) for message in messages]


_MORE_LINES = re.compile(r"(?<= Same problem on )\d+ more lines?: .*?\.(?= |$)")


def renumbered_detail(text: str, path: Path, number: Callable[[int], int]) -> str:
    """A refusal's line with the `number` of each line of `path` that it names instead, also by a bare one.

    `_collapse_repeats` lists lines of the file that the text starts with, and
    an edit by hand moves an entry from one line to another.
    """

    def then(place: re.Match[str]) -> str:
        was = int(place[1])
        return f"{was}{place[2]}{number(was) + int(place[3]) - was}"

    detail = re.sub(rf"(?<={re.escape(f'{path}:')})(\d+)( is then at line )(\d+)", then, text)
    detail = renumbered(detail, path, number)
    if not detail.startswith(f"{path}:"):
        return detail
    bare = partial(re.sub, r"(?<=[:,] )\d+(?=[,.])", lambda line: str(number(int(line[0]))))
    return _MORE_LINES.sub(lambda more: bare(more[0]), detail)


#: What the text of an error starts with in place of a line that only the staged file has.
_NOT_WRITTEN = "Proposed append (not written): "


def _unlocated(record: _ErrorRecord) -> str:
    """The record's text after the location it starts with: what it says, wherever it is."""
    for prefix in (f"{record.source}:{record.lineno}: ", _NOT_WRITTEN, "Proposed change (not written): "):
        if record.message.startswith(prefix):
            return record.message[len(prefix) :]
    return record.message


def is_syntax_error(error: Any) -> bool:
    """Whether Beancount could not read ledger text, rather than reporting a semantic parser error."""
    from beancount.parser.grammar import ParserSyntaxError
    from beancount.parser.lexer import LexerError

    return isinstance(error, ParserSyntaxError | LexerError)


def _preexisting_headline(errors: list[Any], count: int) -> str:
    """The refusal of a write that adds nothing wrong to a ledger with `count` errors.

    Syntax errors and pads with inactive accounts cannot be tolerated by the
    shared validation, so advising `--allow-errors` for either sends the user
    round in a loop (w5/508, w5/682).
    """
    if any(is_syntax_error(error) for error in errors):
        return (
            f"The ledger already has {count} error(s), including a syntax error; nothing was written. "
            "Fix the syntax error first: --allow-errors never writes past one."
        )
    if any(is_invalid_pad_account(error) for error in errors):
        return (
            f"The ledger already has {count} error(s), including an invalid pad account; "
            "nothing was written. Open missing accounts or correct the pad account/date first: "
            "--allow-errors cannot bypass an inactive pad account."
        )
    return f"The ledger already has {count} error(s); nothing was written. Pass --allow-errors to write anyway."


def preexisting_refusal(
    errors: list[Any], ledger_errors: list[str], *, ledger: LedgerSnapshot | None = None, target: Path | None = None
) -> LedgerError:
    """The strict pre-check's refusal of a ledger that already has errors.

    With the `ledger` and the write's `target`, its root by default, accounts it
    does not open name the unread root that may open them (w1/702).
    """
    details = ledger_errors
    if not any(is_syntax_error(error) for error in errors):
        pads = sorted(
            {
                (error.entry.date, error.entry.account, error.entry.source_account)
                for error in errors
                if is_invalid_pad_account(error)
            }
        )
        details = [
            *ledger_errors,
            *(
                f"Pad dated {date}: {account} and {source} must both be active on that date."
                for date, account, source in pads
            ),
        ]
    if ledger is not None and any("unknown account '" in str(getattr(error, "message", "")) for error in errors):
        unread = unread_root_hint(ledger, target or ledger.root)
        details = [*details, *([unread] if unread else [])]
    return LedgerError(_preexisting_headline(errors, len(ledger_errors)), details=details)


def is_invalid_pad_account(error: Any) -> bool:
    """Whether a pad names an unopened or inactive account, which no write may tolerate."""
    from beancount.core.data import Pad

    return isinstance(getattr(error, "entry", None), Pad) and str(getattr(error, "message", "")).startswith(
        "Invalid reference to "
    )


def is_unused_open(error: Any) -> bool:
    """Whether a loader error is `nounused` reporting an `open` nothing uses yet."""
    from beancount.core.data import Open

    return isinstance(error.entry, Open) and str(getattr(error, "message", "")).startswith("Unused account '")

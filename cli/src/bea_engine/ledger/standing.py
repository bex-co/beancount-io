"""Which errors a ledger had before a write, matched to the errors it has after it."""

from __future__ import annotations

import ast
import itertools
import re
from collections.abc import Callable, Mapping, Sequence
from functools import cache, cached_property, partial
from pathlib import Path
from typing import Any

from bea_engine.query import DUPLICATE_ENTRY


def _in_line_order(errors: list[Any]) -> list[Any]:
    """The errors, each run reported at one line sorted by its message.

    Upstream reports one entry's inactive accounts by iterating a set, so
    those errors arrive in an order the hash seed picks, and with them which
    pad error carries the pad hint. Identical runs printed different refusals
    (w1/281). Errors on different lines keep their order.
    """

    def line(error: Any) -> tuple[Any, Any]:
        source = getattr(error, "source", None) or {}
        return source.get("filename"), source.get("lineno")

    ordered: list[Any] = []
    for _, run in itertools.groupby(errors, key=line):
        ordered.extend(sorted(run, key=lambda error: str(getattr(error, "message", error))))
    return ordered


#: What it says of units that find no lot, too few of them, or several, and their commodity.
_MISSED = re.compile(
    r"(?:No position matches |Not enough lots to reduce \"|Ambiguous matches for \")-?[\d.,]+ "
    r"(?P<currency>[^\s{\"]+)"
)
#: What Beancount says of a transaction that finds no lot, too few units, several lots or another one.
_UNBOOKED = re.compile(
    r"No position matches |Not enough lots to reduce |Ambiguous matches for |Transaction does not balance"
    r"|Too many missing numbers for currency group |Failed to categorize posting "
)


_MISSING_COMMODITY = re.compile(r"Missing Commodity directive for '([^']+)'")


#: The second entry of the loader's `Duplicate entry: {entry} == {entry}`, and where it is.
_FIRST_COPY = re.compile(
    r""" == (?P<entry>[A-Z]\w*\(meta=\{'filename': (?P<filename>'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"), """
    r"""'lineno': (?P<lineno>\d+))"""
)


def _on_the_writes_copy(
    errors: list[Any], appended: Callable[[Mapping[str, Any]], bool]
) -> tuple[list[Any], dict[int, tuple[str, int]]]:
    """The errors, each entry the write repeats reported on the write's copy, and where the first copy is (w1/716).

    Beancount reports a repeated entry on the copy it loads last, and loads
    one day's entries by line number whichever file holds them. So a row that
    repeated an entry far down an included file was called the first copy, at
    a line only the staged file has, and the error sat on the entry already
    there, where no row is named for it. Copies in the ledger are read as the
    first ones here, then the write's in the order they are appended.
    The locations are by the `id` of each error on a copy of the write's.
    """
    from beancount.core.compare import CompareError
    from beancount.core.data import ALL_DIRECTIVES

    found: dict[int, tuple[tuple[str, int], tuple[str, int]]] = {}
    shown: dict[tuple[str, int], str] = {}
    for index, error in enumerate(errors):
        message, source = getattr(error, "message", None), getattr(error, "source", None) or {}
        if not isinstance(message, str) or not message.startswith(DUPLICATE_ENTRY):
            continue
        if not isinstance(error.entry, ALL_DIRECTIVES):
            continue
        entries = list(_FIRST_COPY.finditer(message))
        if not entries:
            continue
        first = entries[-1]
        here = (str(source.get("filename")), source.get("lineno", 0))
        there = (ast.literal_eval(first["filename"]), int(first["lineno"]))
        found[index] = here, there
        shown[here] = message[len(DUPLICATE_ENTRY) : first.start()]
        shown[there] = message[first.start("entry") :]
    if not found:
        return errors, {}

    def own(place: tuple[str, int]) -> bool:
        return appended({"filename": place[0], "lineno": place[1]})

    # Each run of equal entries, from the copy no error is on to the last.
    after = {there: here for here, there in found.values() if here != there}
    settled = {}
    for start in after.keys() - set(after.values()):
        copies, met = [start], {start}
        while (following := after.get(copies[-1])) is not None and following not in met:
            # A plugin can leave several entries at one line, and lead back to it.
            copies.append(following)
            met.add(following)
        kept = sorted(copies, key=own)
        for number in range(1, len(copies)):
            earlier = kept[0] if own(kept[number]) else kept[number - 1]
            settled[copies[number], copies[number - 1]] = kept[number], earlier
    answered = list(errors)
    first_copies: dict[int, tuple[str, int]] = {}
    for index, places in found.items():
        here, there = settled.get(places, places)
        error = errors[index]
        if here != places[0]:
            meta = {"filename": here[0], "lineno": here[1]}
            repeated = f"{DUPLICATE_ENTRY}{shown[here]} == {shown[there]}"
            answered[index] = error = CompareError(meta, repeated, error.entry._replace(meta=meta))
        if own(here):
            first_copies[id(error)] = there
    return answered, first_copies


#: Where a directive or a posting is, in the repr that some messages quote one by.
_META_PLACE = re.compile(
    r"""(?P<file>'filename': (?P<name>'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"), 'lineno': )(?P<line>\d+)"""
)


def _error_key(
    error: Any, filenames: dict[Path, Path], line_before: Callable[[Path, int], int] = lambda path, line: line
) -> tuple[str, int | None, str]:
    """Identity of one loader error across the before/after loads of a write.

    The raw message, not the augmented display text: hints like close account
    matches depend on the entry set, which is what the write changes. Staged
    paths map back to the files they stand in for so both loads key alike.

    Balance failures key by assertion rather than by amount: an append to the
    asserted account moves the accumulated total, so the same still-failing
    assertion would otherwise read as a new error and block every import into
    a book mid-reconciliation. The warning text still shows the new amounts.

    A line of a staged copy counts as the line it was (`line_before`): an
    update that puts a narration typed over several lines on one moves every
    line below it up, and each error there read as new (w1/807).
    """
    from beancount.core.data import Balance

    metadata = error.source or {}
    source, lineno = Path(metadata.get("filename", "")), metadata.get("lineno")
    try:
        name = str(filenames.get(source, source).resolve())
    except OSError:
        name = str(filenames.get(source, source))
    if source in filenames and isinstance(lineno, int):
        lineno = line_before(Path(name), lineno)
    entry = getattr(error, "entry", None)
    if isinstance(entry, Balance) and str(getattr(error, "message", "")).startswith("Balance failed"):
        message = f"Balance failed for {entry.account} on {entry.date}"
    else:
        message = getattr(error, "message", str(error))
        # Some messages embed a path (a posting's repr with its `meta`, a
        # duplicate include); the after-load reads staged copies, so map those
        # back too or every such pre-existing error reads as new.
        if "'lineno': " in message:
            message = _META_PLACE.sub(partial(_as_it_was, filenames, line_before), message)
        for staged, original in filenames.items():
            message = message.replace(str(staged), str(original))
    return (name, lineno, message)


def _as_it_was(filenames: dict[Path, Path], line_before: Callable[[Path, int], int], place: re.Match[str]) -> str:
    """A `_META_PLACE` with the line that it was."""
    staged, line = Path(ast.literal_eval(place["name"])), int(place["line"])
    return f"{place['file']}{line_before(filenames[staged].resolve(), line) if staged in filenames else line}"


class _Directives:
    """A file's lines, read as the directives they make."""

    def __init__(self, lines: Sequence[bytes]) -> None:
        self._lines = lines

    @cached_property
    def _in_strings(self) -> set[int]:
        """The lines that go on with a string begun above them, however much they look like a directive."""
        from bea_engine.ledger.formatting import string_continuation_lines

        text = b"\n".join(self._lines).decode("utf-8-sig", errors="replace")
        return {index + 1 for index in string_continuation_lines(text)}

    def _goes_on(self, line: int) -> bool:
        return self._lines[line - 1][:1] in (b" ", b"\t") or line in self._in_strings

    def first(self, line: int) -> int:
        """The line that the directive on `line` starts at."""
        while line > 1 and self._goes_on(line):
            line -= 1
        return line

    def text(self, line: int) -> list[bytes]:
        """The lines of the directive on `line`, its first one read without a byte-order mark.

        A batch update judges its rows on copies without the mark, and leaving
        it off edits no directive.
        """
        start = end = self.first(line)
        while end < len(self._lines) and self._goes_on(end + 1):
            end += 1
        first, *rest = self._lines[start - 1 : end]
        return [first.removeprefix(b"\xef\xbb\xbf"), *rest]


def _preexisting_errors(
    after: list[Any],
    before: list[Any],
    filenames: dict[Path, Path],
    original_lines: dict[Path, list[bytes]],
    own_accounts: Callable[[], set[str]],
    rewritten: Callable[[], dict[Path, list[bytes]]],
    line_before: Callable[[Path, int], int],
) -> dict[int, int]:
    """Positions in `after` of the errors the ledger already had in `before`, each to the one it matched there.

    Multiset consumption: each after-error spends one matching before-error,
    so duplicates are only tolerated while they last. The matched position
    lets a refusal quote the error as the ledger holds it (w1/376).

    An identical key matches first. What is left is matched by anchor — the
    same kind of error on the same pre-existing directive. Some messages
    describe the books around the entry rather than the entry (a booking
    failure lists the account's lots, an unbalanced sale its residual), so a
    backdated append rewords an error it did not cause, and keyed on the
    message alone that error read as new and a ledger with one failing sale
    could never be backfilled a purchase at a time (w5/150). An append never
    alters an existing line, so the same kind of error on the same directive
    is the same entry still failing. An update does alter the directive it
    rewrites, so an anchor stands only while its directive reads in `rewritten`
    — the files it changes in place, as they would stand — as it did: moving a
    leg off a closed account onto a typo traded one invalid reference for
    another on the same line, and the typo was written as the old error
    (w1/446). Errors on appended lines or without a line have no such anchor;
    they match what is still left by the looser identity of an account-level
    plugin error the append moved (w5/153).

    Lines are compared by the number they had before the write, which
    `line_before` gives for a line of a file as it would stand.
    """

    @cache
    def directives(name: str) -> _Directives:
        return _Directives(original_lines.get(Path(name), []))

    @cache
    def directives_written(name: str) -> _Directives | None:
        lines = rewritten().get(Path(name))
        return None if lines is None else _Directives(lines)

    def anchor(error: Any, key: tuple[str, int | None, str]) -> tuple[str, int, str] | None:
        name, lineno = key[0], key[1]
        if _unanchored(error) or not isinstance(lineno, int) or lineno > len(original_lines.get(Path(name), [])):
            return None
        # Upstream reports some failures at a posting and others at the
        # transaction, so anchor both to the directive's first line.
        return (name, directives(name).first(lineno), _error_kind(error))

    def unchanged(error: Any, anchored: tuple[str, int, str]) -> bool:
        name, lineno, _ = anchored
        stands = directives_written(name)
        return stands is None or stands.text(error.source["lineno"]) == directives(name).text(lineno)

    remaining: dict[tuple[str, int | None, str], list[int]] = {}
    for position, error in enumerate(before):
        remaining.setdefault(_error_key(error, {}), []).append(position)
    matched: dict[int, int] = {}
    unmatched: list[tuple[int, tuple[str, int, str]]] = []
    unanchored: list[tuple[int, tuple[str, str]]] = []
    own: set[str] | None = None
    for index, error in enumerate(after):
        message = getattr(error, "message", "")
        if "inactive account '" in message:
            if own is None:
                own = own_accounts()
            named = message.split("inactive account '", 1)[1].split("'", 1)[0]
            if named in own:
                # The write opens or closes this account, so the failure is
                # its own dating, not a pre-existing error reworded (w5/772).
                continue
        key = _error_key(error, filenames, line_before)
        if remaining.get(key):
            matched[index] = remaining[key].pop()
        elif (anchored := anchor(error, key)) is not None:
            unmatched.append((index, anchored))
        else:
            unanchored.append((index, _moved_error_key(error)))
    if not unmatched and not unanchored:
        return matched
    left = {position: key for key, positions in remaining.items() for position in positions}
    anchors: dict[tuple[str, int, str], list[int]] = {}
    for position, key in left.items():
        if (anchored := anchor(before[position], key)) is not None:
            anchors.setdefault(anchored, []).append(position)
    for index, anchored in unmatched:
        if anchors.get(anchored) and unchanged(after[index], anchored):
            matched[index] = anchors[anchored].pop()
    # Only a before-error no anchored after-error spent can have moved.
    spent = set(matched.values())
    moved: dict[tuple[str, str], list[int]] = {}
    for position in left:
        if position not in spent:
            moved.setdefault(_moved_error_key(before[position]), []).append(position)
    for index, moved_key in unanchored:
        if moved.get(moved_key):
            matched[index] = moved[moved_key].pop()
    return matched


def _error_kind(error: Any) -> str:
    """The error's class, with every booking failure counted as one kind.

    Booking reports one entry's failure under several classes depending on
    what the account holds: a sale with no lots at all is an interpolation
    error ("Too many missing numbers") and the same sale with too few is a
    reduction error ("Not enough lots").
    """
    kind = type(error)
    name = _type_name(error)
    # A plugin may fix an old tags violation but introduce a links violation
    # on that same entry. Sharing ValidationError and a line is not enough
    # to tolerate a different data-type failure (w5/661).
    message = str(getattr(error, "message", ""))
    if message.startswith("Invalid data types:"):
        return f"{name}: {message}"
    return "booking" if kind.__module__.startswith("beancount.parser.booking") else name


def _type_name(error: Any) -> str:
    """The name of the class an error came as, before the load completed its fields (w1/715)."""
    from bea_engine.managed_load import completion

    noted = completion(error)
    return type(error).__name__ if noted is None else str(noted["type"])


def _unanchored(error: Any) -> bool:
    """Whether a plugin reported this error against no ledger line at all (`<check_commodity>:0`).

    One the load could only place at the `plugin` line is about no line either.
    """
    from bea_engine.managed_load import completion

    noted = completion(error)
    if noted is not None and not noted["located"]:
        return True
    lineno = (error.source or {}).get("lineno")
    return not isinstance(lineno, int) or lineno <= 0


def _moved_error_key(error: Any) -> tuple[str, str]:
    """Identity of an account-level plugin error whose anchor an append moves.

    `onecommodity` reports an account's violation at the account's latest
    posting, so a later-dated transaction becomes the source of an error the
    books already had; it matches on class and message wherever it now sits,
    its words sorted because the plugin joins a set of currencies in arbitrary
    order. `check_commodity` reports against no line and names whichever
    account sorts first, so the message moves too: its missing currency stays
    the same even when the account changes. The before-count still caps how
    many such errors a write may leave.
    """
    from bea_engine.managed_load import completion

    kind = _type_name(error)
    if str(getattr(error, "message", "")).startswith("Invalid data types:"):
        kind = _error_kind(error)
    if _unanchored(error):
        source = str((error.source or {}).get("filename", ""))
        if missing := _MISSING_COMMODITY.search(str(getattr(error, "message", ""))):
            return (kind, f"{source}: {missing.group(1)}")
        if not source or completion(error) is not None:
            # With no source at all, the message is the only distinction
            # between this old failure and an unrelated new one (w5/667),
            # wherever the load put it (w1/715).
            return (kind, str(getattr(error, "message", error)))
        return (kind, source)
    return (kind, " ".join(sorted(re.split(r"[\s,]+", getattr(error, "message", str(error))))))

"""`bea treeify` — delegate to upstream `treeify`."""

from __future__ import annotations

import argparse
import io
import os
import re
import sys
from pathlib import Path
from typing import NoReturn

import typer

from cli import context, output
from cli.engine import launch
from cli.errors import AuthError, UsageError, refuse_json, refuse_misplaced_global
from cli.native_help import native_options
from cli.paths import expand_path
from cli.utils import atomic_write, decode_error_message, regex_reads_otherwise

_NO_COLUMN = "Could not find any valid column in input"
_FORCE = "--force"
# Upstream's default pattern with Beancount's own account grammar: the lexer
# takes any non-ASCII character in a component, upstream's default only ASCII,
# so `Assets:Bank:Épargne` or `Assets:银行` stayed flat in the middle of the
# tree — whitespace included: `My\u00a0Savings` is one valid component (w5/883).
# Written with escapes so the argument itself is plain ASCII.
_LETTERS = r"(?:[A-Za-z0-9-_']|[^\x00-\x7F])*"
_COMPONENT = r"(?:[A-Z0-9]|[^\x00-\x7F])" + _LETTERS
_ENGLISH_ROOT = r"(?:Assets|Liabilities|Equity|Income|Expenses)"
# Any root the grammar allows, not only the five English names: a ledger with
# `option "name_assets" "Aktiva"` found "no hierarchical column" (w5/414). A
# root needs a component after it, so a capitalized word or a currency is not
# taken for an account. Upstream takes the leftmost column that matches, so a
# narration such as `NYSE:IBM dividend` beside the accounts would win it;
# bea decides the column once per input instead (see `_decide_pattern`).
_ACCOUNT_ANY = rf"(?:{_ENGLISH_ROOT}(?::{_COMPONENT})*|(?:[A-Z]|[^\x00-\x7F]){_LETTERS}(?::{_COMPONENT})+)"
# The w5/570 per-position form, kept for input bea cannot pre-scan (a held
# descriptor upstream reads itself): its lookahead rescans to the end of the
# line at every start position, which is quadratic in line length (w5/769).
_ACCOUNT_PATTERN = (
    rf"(?:(?!.*(?<!\S){_ENGLISH_ROOT}:)(?:[A-Z]|[^\x00-\x7F]){_LETTERS}(?::{_COMPONENT})+"
    rf"|{_ENGLISH_ROOT}(?::{_COMPONENT})*)"
)
# Matches nowhere, so upstream reports that it found no column.
_NO_ACCOUNTS = r"(?!)"
_DEFAULT_DELIMITER = r"[ \t]+"
_TAB_STOP = 8
# Upstream's `-F` and `-A` presets, which replace both the pattern and the split.
_PRESETS = {
    "filenames": (r"([^ \t]*)(/[^ \t]*)+", "/"),
    "loose_accounts": (r"\b([A-Za-z0-9-_']+)(:[A-Za-z0-9-_']+)+\b", ":"),
}


_FIRST_MARK = 0xE000
_LAST_MARK = 0xF8FE
_FILLER = "\uf8ff"


def _clusters(text: str) -> list[str]:
    """The text as base characters, each with the zero-width marks that follow it.

    A mark after an account's `:` belongs to the component it begins, not to
    the separator: folded into the `:`, it hid that separator from treeify, and
    `Assets:Bank:` + U+0301 `Cafe` became one `Bank:́Cafe` branch (w5/1059). It
    leads the next character's cluster instead.
    """
    parts: list[str] = []
    leading = ""
    for char in text:
        if output._columns(char) == 0 and char != "\n":
            if leading or (parts and parts[-1] == ":"):
                leading += char
            elif parts:
                parts[-1] += char
            else:
                parts.append(char)
            continue
        parts.append(leading + char)
        leading = ""
    if leading:
        parts.append(leading)
    return parts


def _cell_aligned(text: str) -> tuple[str, dict[str, str]] | None:
    """The text with each character that is not one terminal column wide stood in for by that many characters.

    `query` pads its tables in terminal columns, but upstream treeify finds
    and aligns columns by character count: a wide account made the group's
    end overrun the next column and the whole table was "not hierarchical",
    and a wide narration put the accounts of other rows at another offset
    (w5/939). A cluster that is one column wide is one private-use character
    and a wide one that character and a filler, so character offsets equal
    columns; the originals are put back in the output. None when nothing
    needs it, or when the text already uses those code points.
    """
    if text.isascii():
        return None
    if any(_FIRST_MARK <= ord(char) <= 0xF8FF for char in text):
        return None
    table: dict[str, str] = {}
    pieces: list[str] = []
    for cluster in _clusters(text):
        width = sum(output._columns(char) for char in cluster)
        if len(cluster) == width:
            pieces.append(cluster)
            continue
        if width == 0:
            return None
        if cluster not in table:
            if _FIRST_MARK + len(table) > _LAST_MARK:
                return None
            table[cluster] = chr(_FIRST_MARK + len(table))
        pieces.append(table[cluster] + _FILLER * (width - 1))
    if not table:
        return None
    return "".join(pieces), {mark: cluster for cluster, mark in table.items()}


def _restore_cells(text: str, marks: dict[str, str]) -> str:
    """Undo `_cell_aligned` on upstream's output."""
    pieces: list[str] = []
    for char in text:
        original = marks.get(char)
        if original is not None:
            pieces.append(original)
            continue
        if char == _FILLER and pieces and pieces[-1] in marks.values():
            continue
        pieces.append(char)
    return "".join(pieces)


def _decide_pattern(text: str, delimiter: str | None) -> str:
    """Upstream's pattern with the account column decided once for this input.

    Upstream groups pattern matches by start position and treeifies the
    leftmost valid column, so the narration beside the accounts won it; the
    w5/570 lookahead suppressed the narration only when an English-root
    account followed, and rescanned every line from every position. bea
    runs upstream's own grouping and validity rule here, in linear time,
    then anchors the match to the winning column: an English-root column
    first, else the one with the most components, else the leftmost (w5/769).

    A bare root is a row of a column that also holds a name under some root,
    but a column of nothing else has no hierarchy: `bea balance` indents its
    own tree, and the title "Income Statement" starts with a root (w1/681).
    """
    try:
        joined = delimiter if delimiter is not None else _DEFAULT_DELIMITER
        # The character after the delimiter is looked at, not consumed: taken
        # into the match it was the first letter of the next column's account,
        # so a ticker such as `NYSE:IBM` beside the account hid it from the
        # scan and the narration won the column (w5/990).
        spliced = re.compile(rf"({_ACCOUNT_ANY})(?P<ws>{joined}(?=.)|$)")
    except re.error:
        # Upstream splices the same expression and reports it in its own
        # words; bea only stays out of the way.
        return _ACCOUNT_ANY
    beginnings: dict[int, list[re.Match[str]]] = {}
    # Lines as upstream reads them (universal newlines): a `\r` left in hid an
    # end-of-line account column from this scan, so the ticker beside it won.
    for line in io.StringIO(text, newline=None):
        for match in spliced.finditer(line):
            beginnings.setdefault(match.start(), []).append(match)
    best: tuple[bool, int, int] | None = None
    winner = -1
    for left in sorted(beginnings):
        column = beginnings[left]
        rightmost = max(match.end(1) for match in column)
        following = min(match.end() + 1 if match.group("ws") else 10000 for match in column)
        if not rightmost < following:
            continue
        names = [match.group(1) for match in column]
        english = any(re.match(rf"{_ENGLISH_ROOT}:", name) for name in names)
        components = max(name.count(":") + 1 for name in names)
        key = (not english, -components, left)
        if best is None or key < best:
            best, winner = key, left
    if best is not None and best[1] == -1:
        return _NO_ACCOUNTS
    if winner <= 0:
        # Leftmost or nothing: upstream agrees without an anchor, and a miss
        # reaches its no-column report.
        return _ACCOUNT_ANY
    return rf"(?<=^.{{{winner}}}){_ACCOUNT_ANY}"


class _Branch:
    """One node of upstream's tree: its name, its children in order, and the first row drawn under it."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.children: list[_Branch] = []
        self.first_below: tuple[int, str] | None = None


def _upstream_column(text: str, pattern: str, delimiter: str) -> tuple[int, list[tuple[int, str]]]:
    """The character offset upstream's `find_column` picks, and the (line index, name) rows it treeifies there.

    Upstream's own expression and its leftmost-valid-column rule, over the
    lines as its text-mode stdin reads them; no rows when it finds no column.
    """
    spliced = re.compile(rf"({pattern})(?P<ws>{delimiter}.|$)")
    beginnings: dict[int, list[tuple[int, re.Match[str]]]] = {}
    for number, line in enumerate(io.StringIO(text, newline=None)):
        for match in spliced.finditer(line):
            beginnings.setdefault(match.start(), []).append((number, match))
    for left in sorted(beginnings):
        column = beginnings[left]
        rightmost = max(match.end(1) for _, match in column)
        following = min(match.end() if match.group("ws") else 10000 for _, match in column)
        if rightmost < following:
            return left, [(number, match.group(1).rstrip()) for number, match in column]
    return 0, []


def _draws_branch_line(rows: list[tuple[int, str]], split: str) -> bool:
    """Whether upstream's tree holds a branch no row names, which it draws on a line of its own.

    `create_tree` replayed: a name joins only the last branch at each level,
    so a part above its name's last one that starts a new branch is bare.
    """
    root = _Branch("")
    for _, name in rows:
        parts = re.split(split, name)
        branch = root
        for depth, part in enumerate(parts, 1):
            if not branch.children or branch.children[-1].name != part:
                if depth < len(parts):
                    return True
                branch.children.append(_Branch(part))
            branch = branch.children[-1]
    return False


def _grammar(parsed: argparse.Namespace) -> tuple[str | None, str] | None:
    """The pattern and split upstream will use; no pattern while bea still decides it.

    None for conflicting pattern options: upstream refuses them in its own words.
    """
    chosen = [name for name in ("filenames", "loose_accounts") if getattr(parsed, name)]
    if len(chosen) + bool(parsed.pattern) > 1:
        return None
    if chosen:
        return _PRESETS[chosen[0]]
    return parsed.pattern or None, parsed.split if parsed.split is not None else ":"


def _line_up_tabs(text: str, parsed: argparse.Namespace, marks: dict[str, str]) -> str:
    """The text with its tabs expanded when they put the tree out of line; refuse a tabbed row that stays so (w1/515).

    Upstream finds its column by character offset, and a tab is one character
    however far it moves: `du` writes `<size>\\t<path>`, so a `392` row and an
    `8` row began their paths at different offsets, and the rows outside the
    column upstream chose printed flat between the tree lines with exit 0.
    Upstream also pads a branch no row names with spaces to that offset, short
    of where the tab shows the rows. Each tab is tried as the columns it moves
    to, at a terminal's stops of 8, then at the narrowest multiple of 8 wider
    than every field a tab ends, so an 8-digit size lines up too. Upstream
    gets the first that draws more rows, or the same rows where a terminal
    shows them when the tree has such a bare branch line; text that lines up
    already reaches it unchanged. A tabbed row whose name still falls outside
    the column is refused before anything is drawn or written.
    """
    grammar = _grammar(parsed)
    if "\t" not in text or grammar is None:
        return text
    pattern, split = grammar
    delimiter = parsed.delimiter if parsed.delimiter is not None else _DEFAULT_DELIMITER
    written = [line.rstrip("\r\n") for line in io.StringIO(text, newline=None)]
    widest = max((len(field) for line in written for field in line.split("\t")[:-1]), default=0)

    def column(candidate: str) -> tuple[int, list[tuple[int, str]]]:
        decided = pattern if pattern is not None else _decide_pattern(candidate, parsed.delimiter)
        return _upstream_column(candidate, decided, delimiter)

    try:
        best, (left, rows) = text, column(text)
        for stop in sorted({_TAB_STOP, (widest // _TAB_STOP + 1) * _TAB_STOP}):
            candidate = text.expandtabs(stop)
            shown, drawn = column(candidate)
            bare_line_off = (
                stop == _TAB_STOP
                and shown != left
                and [number for number, _ in drawn] == [number for number, _ in rows]
                and _draws_branch_line(rows, split)
            )
            if len(drawn) > len(rows) or bare_line_off:
                best, left, rows = candidate, shown, drawn
        names = re.compile(rf"({pattern or _ACCOUNT_ANY})(?:{delimiter}.|$)")
    except re.error:
        return text  # Upstream reports an expression it cannot use itself.
    if not rows:
        return best  # No column at all: upstream's own report, turned into bea's.
    on_tree = {number for number, _ in rows}
    for number, line in enumerate(io.StringIO(best, newline=None)):
        found = None if number in on_tree or "\t" not in written[number] else names.search(line)
        if found is None:
            continue
        first, name = rows[0]
        raise UsageError(
            f"treeify input line {number + 1} '{_restore_cells(found.group(1).rstrip(), marks)}' does not start "
            f"in the column the tree is drawn from (line {first + 1} '{_restore_cells(name, marks)}'), so it "
            "would print outside the tree. Give every row the same tab-separated fields before that column."
        )
    return best


def _group_paths(text: str, parsed: argparse.Namespace) -> str:
    """`-F` input as one tree: a top folder's own row is its root, and each folder's rows sit under it (w1/516).

    Upstream's filename pattern needs a `/`, so `du -a .`'s `.` row printed raw
    above the tree beside a second, bare `.` root. Upstream therefore gets
    that pattern plus the rows' top folder names at the column it decided,
    kept only when its `find_column` still picks that column, now holding
    those rows too. Upstream also draws a folder again whenever another row
    comes between its rows, as `sort -k2` puts `./docs-old` between `./docs`
    and `./docs/2026`, and cannot draw a folder after its files, as `du`
    lists them. The path rows are therefore put in tree order: each folder
    above its own rows, siblings in the order they first appear, so a listing
    already in tree order is passed on unchanged.
    """
    if not parsed.filenames or _grammar(parsed) is None:
        return text
    pattern, split = _PRESETS["filenames"]
    delimiter = parsed.delimiter if parsed.delimiter is not None else _DEFAULT_DELIMITER
    try:
        left, rows = _upstream_column(text, pattern, delimiter)
        tops = sorted({re.split(split, name)[0] for _, name in rows} - {""})
        if tops:
            with_tops = rf"{pattern}|(?<=^.{{{left}}})(?:{'|'.join(map(re.escape, tops))})"
            shown, taken = _upstream_column(text, with_tops, delimiter)
            if shown == left and set(rows) < set(taken):
                parsed.filenames, parsed.pattern, parsed.split = False, with_tops, split
                rows = taken
    except re.error:
        return text  # Upstream reports a delimiter it cannot use itself.
    ranks: dict[tuple[str, ...], int] = {}
    keys = []
    for _, name in rows:
        parts = tuple(re.split(split, name))
        keys.append(tuple(ranks.setdefault(parts[:depth], len(ranks)) for depth in range(1, len(parts) + 1)))
    order = sorted(range(len(rows)), key=keys.__getitem__)
    if order == list(range(len(rows))):
        return text
    lines = list(io.StringIO(text, newline=None))
    moved = [lines[rows[index][0]] for index in order]
    for (number, _), line in zip(rows, moved, strict=True):
        lines[number] = line if line.endswith("\n") else line + "\n"
    return "".join(lines)


def _check_row_order(text: str, parsed: argparse.Namespace, marks: dict[str, str]) -> None:
    """Refuse a row upstream cannot draw where it stands: one that comes after a row under it (w1/514).

    Upstream builds its tree in input order, joining a name to a branch only
    when it continues the last one at that level, then draws the tree depth
    first and expects that order to be the input's. A row naming a branch that
    already has rows under it breaks that, as a ranked `ORDER BY total DESC`
    or a `GROUP BY` with no `ORDER BY` does: the earlier row was echoed flat
    outside the tree with exit 0, or, with any row after it, the run died on
    `AssertionError`. Exactly those rows are refused, before anything is drawn
    or written; a root drawn twice for unsorted roots still renders. `-F`
    input never gets here: `_group_paths` has put it in tree order. Upstream
    after 3.2.3 (beancount#1075) draws such a row as a new occurrence of its
    branch instead; `test_treeify_row_order` notices when the pinned engine
    gains that.
    """
    grammar = _grammar(parsed)
    if grammar is None:
        return
    pattern, split = grammar
    if pattern is None:
        return
    delimiter = parsed.delimiter if parsed.delimiter is not None else _DEFAULT_DELIMITER
    try:
        found = _row_after_its_child(_upstream_column(text, pattern, delimiter)[1], split)
    except re.error:
        return  # Upstream reports an expression it cannot use itself.
    if found is None:
        return
    (line, name), (earlier, child) = found
    raise UsageError(
        f"treeify input line {line + 1} '{_restore_cells(name, marks)}' comes after line {earlier + 1} "
        f"'{_restore_cells(child, marks)}', which belongs under it; a tree draws each row above the rows "
        "under it. Sort the rows by that column first, as ORDER BY account does in a bea query."
    )


def _row_after_its_child(rows: list[tuple[int, str]], split: str) -> tuple[tuple[int, str], tuple[int, str]] | None:
    """The first row naming a branch that already has a row under it, and that earlier row.

    Upstream's `create_tree`, replayed: a name joins only the last branch at
    each level, so this is exactly where its depth-first order leaves the
    input's.
    """
    root = _Branch("")
    for row in rows:
        path = [root]
        for part in re.split(split, row[1]):
            level = path[-1].children
            if not level or level[-1].name != part:
                level.append(_Branch(part))
            path.append(level[-1])
        earlier = path[-1].first_below
        if earlier is not None:
            return row, earlier
        for branch in path[:-1]:
            if branch.first_below is None:
                branch.first_below = row
    return None


class _Unparsed(Exception):
    """The arguments are not ones upstream accepts; it reports that itself."""


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        raise _Unparsed(message)


def _upstream_parser() -> _Parser:
    """Upstream treeify's argument grammar, so `bea` reads argv as it will.

    Mirrors `beancount/tools/treeify.py`: the same options, argparse's default
    abbreviation of long options and clustering of short flags. Reading the
    destination any other way is how `--outp X` or `-Ao X` slipped past the
    guard and overwrote a ledger.
    """
    parser = _Parser(add_help=False)
    parser.add_argument("input", nargs="?")
    parser.add_argument("-h", "--help", action="store_true")
    parser.add_argument("-o", "--output")
    parser.add_argument("-r", "--pattern")
    parser.add_argument("-d", "--delimiter")
    parser.add_argument("-s", "--split")
    parser.add_argument("-F", "--filenames", action="store_true")
    parser.add_argument("-A", "--loose-accounts", action="store_true")
    parser.add_argument("--filler")
    return parser


def _without_output(parsed: argparse.Namespace) -> list[str]:
    """The same invocation with stdout as the destination."""
    argv: list[str] = []
    for flag, value in (
        ("--pattern", parsed.pattern),
        ("--delimiter", parsed.delimiter),
        ("--split", parsed.split),
        ("--filler", parsed.filler),
    ):
        if value is not None:
            argv.append(f"{flag}={value}")
    if parsed.filenames:
        argv.append("--filenames")
    if parsed.loose_accounts:
        argv.append("--loose-accounts")
    if parsed.input is not None:
        argv += ["--", parsed.input]
    return argv


def _check_regexes(parsed: argparse.Namespace) -> None:
    """Refuse a malformed regex option by name, before upstream trips over it.

    Upstream splices `--pattern` and `--delimiter` into one larger expression,
    so a typo surfaces as `IndexError: no such group` or as a position inside
    text the user never typed. Only the values upstream will use are checked:
    `--filenames` and `--loose-accounts` replace the split, and conflict with
    a pattern in upstream's own words.
    """
    preset = parsed.filenames or parsed.loose_accounts
    for flag, value, used in (
        ("--pattern", parsed.pattern, not preset),
        ("--delimiter", parsed.delimiter, True),
        ("--split", parsed.split, not preset),
    ):
        if value is None or not used:
            continue
        # First, so the compile below never warns: upstream would only warn,
        # then split on something else (w5/429).
        otherwise = regex_reads_otherwise(value)
        if otherwise is not None:
            raise UsageError(f"Invalid regular expression for {flag} {value!r}: {otherwise}.")
        try:
            re.compile(value)
        except (re.error, OverflowError, RecursionError, MemoryError) as exc:
            # A repetition too large or nesting too deep to compile is an
            # invalid expression like any other (w5/806); MemoryError carries
            # no message.
            raise UsageError(
                f"Invalid regular expression for {flag} {value!r}: {str(exc) or 'cannot be compiled'}. "
                "Fix the expression; see 'bea treeify --help' for the defaults."
            ) from None


def _check_input(name: str | None) -> str | None:
    """Refuse an input path upstream can only fail on, the way `format` does; return a file's text.

    A missing path or a directory exited 1 (`validation`) and an unreadable
    file was not exit 3, each behind upstream's exception class (w5/352).
    A regular file is read here, so its text reaches upstream decoded: a BOM
    split the tree, and Latin-1 failed with a bare `UnicodeDecodeError`
    (w5/723). stdin, a FIFO and a held `/dev/fd/N` read at dispatch.
    """
    if name is None or name == "-" or _held_descriptor(name):
        return None
    path = expand_path(Path(name), "treeify input")
    if not os.path.lexists(path):
        raise UsageError(f"treeify input '{path}' does not exist. Pass a text file, or omit it to read stdin.")
    if path.is_dir():
        raise UsageError(f"treeify input '{path}' is a directory. Pass a text file, or omit it to read stdin.")
    if not path.is_file():
        return None
    if not os.access(path, os.R_OK):
        raise AuthError(f"Cannot read treeify input '{path}': permission denied.")
    return _require_utf8(path.read_bytes(), path)


def _require_utf8(data: bytes, name: object) -> str:
    """The input as text, a BOM skipped, or the shared refusal for bytes that are not UTF-8.

    Upstream decodes strictly since w5/404 and crashed on Latin-1 text with
    a bare `UnicodeDecodeError`, where `format -` names the input and the
    byte (w5/535); it also rendered a BOM file's invisible second root, as
    `format -` never does (w5/723).
    """
    try:
        # Endings as upstream's text-mode file read leaves them: the text reaches
        # upstream on stdin, which does not translate, so a `\r` left in hid an
        # end-of-line account column from its column search.
        return data.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")
    except UnicodeDecodeError as exc:
        raise UsageError(decode_error_message(name, exc, data)) from None


def _read_redirected_input(parsed: argparse.Namespace) -> str | None:
    """Stdin, a FIFO or a held descriptor as text, or None when upstream reads the path itself.

    Upstream reads a named pipe raw, so Latin-1 through `/dev/stdin`,
    `<(…)` or a FIFO failed with a bare `UnicodeDecodeError`; bea reads
    those here instead and passes the text on stdin (w5/723).
    """
    if parsed.input in (None, "-"):
        if sys.stdin is None:
            return None
        return _require_utf8(sys.stdin.buffer.read(), "stdin")
    descriptors = _held_descriptor(parsed.input)
    if descriptors:
        with os.fdopen(os.dup(descriptors[0]), "rb") as stream:
            return _require_utf8(stream.read(), parsed.input)
    path = expand_path(Path(parsed.input), "treeify input")
    if path.is_fifo():
        return _require_utf8(path.read_bytes(), path)
    return None


def _held_descriptor(name: str | None) -> tuple[int, ...]:
    """The descriptor a `/dev/fd/N` input names, when this process holds it open.

    Process substitution (`<(…)`) names its pipe that way, and the child,
    started with its standard streams alone, could not open it: `OSError: Bad
    file descriptor` (w5/436). Passed on, the child reads it as a file.
    """
    match = re.fullmatch(r"/dev/fd/(\d+)", name or "")
    if match is None:
        return ()
    try:
        os.fstat(int(match.group(1)))
    except OSError:
        return ()
    return (int(match.group(1)),)


def treeify(ctx: typer.Context) -> None:
    """Render a column as an ASCII tree (delegates to treeify)."""
    refuse_json("treeify", hint="Run without --json to print the ASCII tree.")
    refuse_misplaced_global("treeify", list(ctx.args), native_options("treeify"), reads="the file", json_output=False)
    # Upstream treeify knows no `--force`, so bea's own opt-in is stripped
    # before forwarding; without it an existing ledger file is never replaced.
    args = list(ctx.args)
    stop = args.index("--") if "--" in args else len(args)
    forwarded = [arg for index, arg in enumerate(args) if arg != _FORCE or index > stop]
    destination: Path | None = None
    try:
        parsed = _upstream_parser().parse_args(forwarded)
    except _Unparsed:
        # Upstream rejects these before it opens anything; the plain-spelling
        # guard still runs in case its grammar ever drifts from the mirror.
        parsed = None
        output.guard_forwarded_output(
            forwarded, _ledgers(), refuse_existing_ledger_file=True, force=_FORCE in args[:stop], flags="FA"
        )
    checked_text: str | None = None
    if parsed is not None and not parsed.help:
        if parsed.input == "-" or parsed.output in output.STDOUT_PATHS:
            # Upstream treats '-' as a literal file, unlike bea's stream
            # convention. Translate both sentinels before forwarding or
            # checking aliases; './-' still names a literal file (w5/705).
            # The `/dev/stdout` spellings mean stdout too, whatever stdout
            # currently is: stat-ing them reads a file redirect as a regular
            # file and a closed stdout as missing (w5/795).
            if parsed.input == "-":
                parsed.input = None
            if parsed.output in output.STDOUT_PATHS:
                parsed.output = None
            forwarded = _without_output(parsed)
        if parsed.filler is not None and not parsed.filler:
            # Upstream pads with `filler * (width // len(filler) + 1)`, so an
            # empty one was a ZeroDivisionError (w5/388).
            raise UsageError("--filler '' is empty; it needs at least one character, such as --filler '.'.")
        _check_regexes(parsed)
        checked_text = _check_input(parsed.input)
    if parsed is not None and parsed.output is not None and not parsed.help:
        if not parsed.output.strip():
            # `Path('')` is the working directory, which then refused as `(.)` (w5/854).
            raise UsageError(f"--output {parsed.output!r} is empty; name a path, or omit --output.")
        # Upstream opens `-o` for writing before it reads the input, so a run
        # that then fails — or reads the same file — has already truncated
        # it. bea keeps the destination itself and writes it only on success.
        destination = expand_path(Path(parsed.output), "--output")
        if destination == Path("-"):
            destination = destination.absolute()  # A literal './-', not the stdout sentinel.
        ledgers = _ledgers()
        output.guard_output_destination(
            destination, ledgers, refuse_existing_ledger_file=True, force=_FORCE in args[:stop]
        )
        # Treeify runs happily without a ledger, so the books around the
        # destination are checked too: a year folder found none (w1/585).
        output.refuse_nearby_include_claim(destination, ledgers)
        if parsed.input is not None:
            output.refuse_input_alias(destination, expand_path(Path(parsed.input), "treeify input"))
        output.check_output_destination(destination)
        output.require_writable_destination(destination)
        forwarded = _without_output(parsed)
    if parsed is not None and not parsed.help and not parsed.input:
        # Upstream reads stdin when no file is named, a terminal included.
        context.refuse_terminal_stdin(
            "Input is required with --no-input. Name the file to treeify or pipe the text on stdin."
        )
    cell_marks: dict[str, str] = {}
    text = checked_text
    if text is None and parsed is not None and not parsed.help:
        text = _read_redirected_input(parsed)
    decide = parsed is not None and not (parsed.help or parsed.pattern or parsed.filenames or parsed.loose_accounts)
    if decide and text is not None:
        aligned = _cell_aligned(text)
        if aligned is not None:
            text, cell_marks = aligned
    if text is not None and parsed is not None and not parsed.help:
        text = _line_up_tabs(text, parsed, cell_marks)
        if parsed.filenames:
            text = _group_paths(text, parsed)
            if not parsed.filenames:  # The top folders' rows joined the pattern, so it is no longer `-F`.
                forwarded = _without_output(parsed)
    if decide and parsed is not None:
        # On `parsed` too: dropping the input at dispatch rebuilds the
        # arguments from it, which would otherwise lose this pattern and
        # render non-ASCII components flat (w5/723). The text is in hand by
        # now, so the column is decided from it; the unscannable corner
        # keeps the per-position form (w5/769).
        parsed.pattern = _decide_pattern(text, parsed.delimiter) if text is not None else _ACCOUNT_PATTERN
        forwarded = [f"--pattern={parsed.pattern}", *forwarded]
    if text is not None and parsed is not None and not parsed.help:
        _check_row_order(text, parsed, cell_marks)
    if text is None:
        completed = launch.capture_native("treeify", forwarded)
    else:
        if parsed is not None and parsed.input is not None:
            # Upstream reads only the text now; the path stays out so it
            # cannot re-read the raw bytes behind bea's back (w5/723).
            parsed.input = None
            forwarded = _without_output(parsed)
        completed = launch.capture_native("treeify", forwarded, input_text=text)
    if completed.returncode == 0 and _NO_COLUMN in (completed.stderr or ""):
        # Upstream echoes the input unchanged and calls that success; the
        # echo is not a tree, so it is not printed.
        output.replay(completed.stderr, sys.stderr)
        raise UsageError(
            "treeify found no hierarchical column to render (colon-separated names like Assets:Cash). "
            "'bea balance' and 'bea report' already print a tree; pipe one full account name per row, as "
            "bea query 'SELECT account, sum(position) GROUP BY account ORDER BY account' prints. For names "
            "outside Beancount's account grammar, pass -A (loose accounts) or your own -r pattern."
        )
    launch.check_native(completed, "treeify")
    rendered = _restore_cells(completed.stdout or "", cell_marks) if cell_marks else completed.stdout
    if destination is not None:
        atomic_write(destination, rendered or "", export=True)
    else:
        output.utf8_stdout()
        output.replay(rendered, sys.stdout)
    output.replay(completed.stderr, sys.stderr)


def _ledgers() -> list[Path]:
    """The ledger under read, when there is one — treeify runs happily without."""
    try:
        return [context.current().entry_file()]
    except UsageError:
        return []

"""Expose traversal failures that stdlib glob deliberately treats as no matches.

This is only a preflight: callers still use ``glob.glob`` for their matches.
It also names the include a glob can never match because of a folder name
or a `\\` (``unmatchable_include_cause``), the `/` spelling of any other
path written with one (``backslash_reading``), and the files an include
reaches in another folder because of a folder name (``stray_matches``). Keep
the engine twin identical; the two execution environments cannot import one
another.
"""

from __future__ import annotations

import errno
import fnmatch
import glob
import os
import re
import shlex
import stat
from collections.abc import Callable, Iterator
from pathlib import Path

_ABSENT = frozenset({errno.ENOENT, errno.ENOTDIR, errno.ELOOP})
#: A character class as fnmatch reads one: `[`, an optional `!`, a `]` that is
#: literal because it comes first, then everything up to the closing `]`.
_CLASS = re.compile(r"\[!?\]?[^\]]*\]")
#: A backslash escape in a Beancount string, as the lexer reads it.
_ESCAPE = re.compile(r"\\(.)", re.DOTALL)
#: The escapes the lexer reads as control characters; any other escaped
#: character stands for itself, so `\2` is `2` and `\U` is `U`.
_CONTROL_ESCAPES = {"n": "a line break", "t": "a tab", "r": "a carriage return", "f": "a form feed", "b": "a backspace"}
#: A Windows drive opening a path spelled with `/`, which names no folder elsewhere.
_DRIVE = re.compile(r"[A-Za-z]:(?=/|\Z)")


def check_glob(
    pattern: str, *, work: Callable[[], None] | None = None, on_cycle: Callable[[], None] | None = None
) -> None:
    """Raise on inaccessible glob traversal, without changing native match rules.

    Missing paths, non-directories and symlink loops remain ordinary no-match
    cases. Literal components need search access, not directory-list access.
    Recursive scans follow directory symlinks but stop physical ancestor
    cycles; a different pattern phase may still visit the same directory.
    Optional ``work`` charges each entry and metadata lookup before it runs,
    so discovery can refuse an incomplete traversal instead of exhausting it.
    """
    if not pattern:
        return

    def metadata(path: str, *, follow: bool = True) -> os.stat_result | None:
        if work is not None:
            work()
        try:
            return os.stat(path or os.curdir, follow_symlinks=follow)
        except OSError as exc:
            if exc.errno not in _ABSENT:
                raise
            return None

    def directory(path: str) -> bool:
        info = metadata(path)
        return info is not None and stat.S_ISDIR(info.st_mode)

    def entries(path: str) -> list[os.DirEntry[str]]:
        try:
            with os.scandir(path or os.curdir) as scanned:
                result = []
                for entry in scanned:
                    if work is not None:
                        work()
                    result.append(entry)
                return result
        except OSError as exc:
            if exc.errno not in _ABSENT:
                raise
            return []

    def entry_directory(entry: os.DirEntry[str]) -> bool:
        if work is not None:
            work()
        try:
            return entry.is_dir()
        except OSError as exc:
            if exc.errno not in _ABSENT:
                raise
            return False

    def recursive_names(path: str, dironly: bool, phase: str) -> Iterator[str]:
        if directory(path):
            yield ""
        pending: list[tuple[str, str, frozenset[tuple[int, int, str]]]] = [(path, "", frozenset())]
        while pending:
            current, relative, ancestors = pending.pop()
            info = metadata(current)
            if info is None or not stat.S_ISDIR(info.st_mode):
                continue
            key = (info.st_dev, info.st_ino, phase)
            if key in ancestors:
                if on_cycle is not None:
                    on_cycle()
                continue
            ancestors = ancestors | {key}
            for entry in entries(current):
                if entry.name.startswith("."):
                    continue
                child = os.path.join(current, entry.name)
                child_relative = os.path.join(relative, entry.name)
                is_directory = entry_directory(entry)
                if not dironly or is_directory:
                    yield child_relative
                if is_directory:
                    pending.append((child, child_relative, ancestors))

    def magic(path: str) -> bool:
        return any(character in path for character in "*?[")

    def expand(path: str, *, dironly: bool = False) -> Iterator[str]:
        dirname, basename = os.path.split(path)
        if not magic(path):
            if basename:
                if metadata(path, follow=False) is not None:
                    yield path
            elif directory(dirname):
                yield path
            return
        # A drive/UNC root can itself contain a question mark. Do not recurse
        # into a dirname that os.path.split returned unchanged.
        parents = expand(dirname, dironly=True) if dirname != path and magic(dirname) else iter((dirname,))
        for parent in parents:
            if basename == "**":
                for name in recursive_names(parent, dironly, path):
                    yield os.path.join(parent, name) if parent else name
            elif magic(basename):
                scanned = entries(parent)
                visible = {
                    entry.name: entry for entry in scanned if basename.startswith(".") or not entry.name.startswith(".")
                }
                for name in fnmatch.filter(visible, basename):
                    candidate = os.path.join(parent, name)
                    if not dironly or entry_directory(visible[name]):
                        yield candidate
            elif basename:
                candidate = os.path.join(parent, basename)
                if metadata(candidate, follow=False) is not None:
                    yield candidate
            elif directory(parent):
                yield os.path.join(parent, "")

    for _ in expand(pattern):
        pass


def unmatchable_folder(directory: str) -> tuple[str, str] | None:
    """The outermost folder on `directory` a glob cannot match by its own name, with the pattern in that name.

    Beancount matches a relative include by globbing it joined to the
    including file's folder, which it does not escape (w1/421). In a folder
    named `Books [2026]` the `[2026]` reads as a character class that matches
    `Books 2` and never the folder itself, so no relative include in a file
    under it can match. `*` and `?` also match their own characters, so a
    folder that holds only those still matches itself.
    """
    folder = ""
    for part in Path(os.path.abspath(directory)).parts:
        folder = os.path.join(folder, part)
        if any(character in part for character in "*?[") and not fnmatch.fnmatchcase(part, part):
            pattern = _CLASS.search(part)
            return folder, pattern.group() if pattern else part
    return None


def unmatchable_folder_cause(directory: str) -> str | None:
    """Why no relative include in a file in `directory` can match, as one sentence; None when one can."""
    found = unmatchable_folder(directory)
    if found is None:
        return None
    folder, pattern = found
    return (
        f'Beancount reads "{pattern}" in the folder {folder} as a glob pattern, so no relative include in a file '
        "under it can match (stock bean-check fails the same way)."
    )


def stray_matches(folder: str, target: str) -> list[str]:
    """The files a relative include in a file in `folder` matches outside it, named as the loader names them.

    Beancount globs a relative include joined to its file's folder without
    escaping it (w1/421). A folder named `Books*` holds `*`, which matches
    the folder itself and also `Books-old` beside it, so `include
    "accounts.bean"` there loaded `Books-old/accounts.bean` too, in bea and
    stock bean-check alike, without a word (w1/423); `Books [2026]` matched
    `Books 2` the same way. A match counts as stray when the include, with
    the folder read as its literal name, does not match it.
    """
    folder = os.path.abspath(folder)
    if os.path.isabs(target) or not glob.has_magic(folder):
        return []
    named = {os.path.normpath(p) for p in glob.glob(os.path.join(glob.escape(folder), target), recursive=True)}
    reached = (os.path.normpath(p) for p in glob.glob(os.path.join(folder, target), recursive=True))
    return sorted({path for path in reached if path not in named})


def stray_include_message(includer: str, target: str, stray: str) -> str:
    """The load error for a file a relative include reaches outside its includer's folder (`stray_matches`).

    Names the folder whose name the glob read as a pattern, the folder it
    matched instead when that is plain, and the fix. bea leaves the file out
    of the load, as it leaves out a file reached under a second name.
    """
    folder = os.path.dirname(os.path.abspath(includer))
    stray = os.path.normpath(os.path.abspath(stray))
    parts = Path(stray).parts
    culprits = []
    current = ""
    for depth, part in enumerate(Path(folder).parts):
        current = os.path.join(current, part)
        if glob.has_magic(part):
            culprits.append((current, part, depth))
    # The outermost such folder the file does not lie under; a `../` in the
    # include can lead out of every one, and then the outermost is the cause.
    culprit, name, depth = next(
        (found for found in culprits if os.path.commonpath([stray, found[0]]) != found[0]), culprits[0]
    )
    beside = 0 < depth < len(parts) and Path(*parts[:depth]) == Path(culprit).parent
    sibling = parts[depth] if beside else ""
    also = f' that also matches "{sibling}"' if sibling and sibling != name else ""
    which = "that folder" if culprit == folder else f"the folder {culprit}"
    return (
        f'include "{target}" reaches {stray}, outside {folder}: Beancount reads the folder name "{name}" as a glob '
        f"pattern{also}, so stock bean-check loads that file without a word. bea leaves it out. Rename {which} "
        "without *, ? or [ ]."
    )


def _as_reached(real: str, folder: str) -> str:
    """`real`, a resolved path, named from the nearest folder on the way up from `folder` whose target holds it."""
    current = folder
    while not Path(real).is_relative_to(os.path.realpath(current)):
        if os.path.dirname(current) == current:
            return real
        current = os.path.dirname(current)
    return os.path.normpath(os.path.join(current, os.path.relpath(real, os.path.realpath(current))))


def _climbed_link_cause(folder: str, target: str, show: Callable[[str], str]) -> str | None:
    """Why a relative include whose `..` leaves a linked folder misses what it names, with the fix; None otherwise.

    The loader globs the include joined to its file's folder, and the system
    takes `..` out of a link to the parent of the folder it points at, so
    the glob looks there; a match is then read by its `normpath`ed name, as
    the include line reads `..` (w5/451, w1/428). A file only where the line
    reads `..` therefore never matches (w1/429). Moving it to where the glob
    looks does not help either, since the match is read back by the other
    name and found missing; an absolute include loads it.
    """
    parts = Path(target).parts
    if ".." not in parts:
        return None
    last = len(parts) - 1 - parts[::-1].index("..")
    climb, rest = parts[: last + 1], parts[last + 1 :]
    if not rest or any(glob.has_magic(part) for part in climb):
        return None
    reached = os.path.realpath(os.path.join(folder, *climb))
    written = os.path.normpath(os.path.join(folder, *climb))
    if os.path.realpath(written) == reached:
        return None
    pattern = os.path.join(glob.escape(written), *rest)
    found = [path for path in sorted(glob.glob(pattern, recursive=True)) if os.path.isfile(path)]
    if not found:
        return None
    # The first `..` whose parent differs from its folder's lexical parent
    # leaves a link: everything before it resolves alike either way.
    link = folder
    for part in climb:
        if part == ".." and os.path.dirname(os.path.realpath(link)) != os.path.realpath(os.path.dirname(link)):
            break
        link = os.path.dirname(link) if part == ".." else os.path.join(link, part)
    if glob.has_magic(os.path.join(*rest)):
        more = f" and {len(found) - 1} more" if len(found) > 1 else ""
        there, which = f"where it matches {show(found[0])}{more}", "those files" if more else "that file"
    else:
        there, which = f"where {show(found[0])} is", "that file"
    quoted = pattern.replace("\\", "\\\\").replace('"', '\\"')
    return (
        f'Beancount follows ".." through the link {show(link)}, so it looks in '
        f"{show(_as_reached(reached, folder))}, not in {show(written)} {there}. Write the include as "
        f'include "{quoted}" to load {which}.'
    )


def backslash_reading(written: str) -> str | None:
    """Why the `\\` in a path as its line writes it names no folder here, as a clause; None when it holds none.

    `written` is the quoted string with its escapes intact. Beancount joins
    an include or `document` path to its folder with `os.path`, so on
    Windows `"txns\\\\2026.bean"` names `txns/2026.bean`, and everywhere
    else a file called `txns\\2026.bean`. A single `\\` is the lexer's escape
    before any of that, on every system: `"txns\\2027.bean"` names
    `txns2027.bean`, and `"txns\\new.bean"` holds a line break (w1/589). An
    escaped quote is a quote, not a folder separator.
    """
    escaped = [match[1] for match in _ESCAPE.finditer(written) if match[1] != '"']
    read = [
        f'"\\{character}" as ' + _CONTROL_ESCAPES.get(character, f'"{character}"')
        for character in dict.fromkeys(escaped)
        if character != "\\"
    ]
    clauses = ['"\\" is a folder separator only on Windows'] if escaped and os.sep != "\\" else []
    if read:
        first, *rest = read
        first = first.replace(" as ", " in it as ", 1)
        listed = first if not rest else f"{', '.join([first, *rest[:-1]])} and {rest[-1]}"
        clauses.append(f"Beancount reads {listed}")
    return ", and ".join(clauses) or None


def portable_path(written: str) -> str:
    """The path a line `written` with `\\` folder separators means, spelled with `/`, which names it on every system.

    Each escape but `\\"` is read as the separator the writer meant:
    `txns\\\\2026.bean` and `txns\\2027.bean` are `txns/2026.bean` and
    `txns/2027.bean`. The result is the string's value: only a quote in it
    needs escaping to write it back into a line.
    """
    return _ESCAPE.sub(lambda match: {'"': '"', "\\": "/"}.get(match[1], "/" + match[1]), written)


def typed_backslash(value: str) -> tuple[str, str] | None:
    """For a path typed as an argument, not a line: why its `\\` names no folder here, and its `/` spelling.

    None when `backslash_reading` finds nothing to say: on Windows, or with
    no `\\` in it. A typed `\\` is the character itself, so this is the line
    `bea` would write for it, read the same way (w1/591).
    """
    written = value.replace("\\", "\\\\").replace('"', '\\"')
    reading = backslash_reading(written)
    return None if reading is None else (reading, portable_path(written))


def backslash_documents_cause(folder: str, written: str, show: Callable[[str], str] = str) -> str | None:
    """Why an `option "documents"` value written with `\\` names no folder here, with the option to write.

    `written` is the value as its line spells it, escapes intact, and
    `folder` the root ledger's, which a relative value is read from. None
    unless `backslash_reading` has a cause. The `/` spelling is the fix: the
    option that searches it when it names a folder, else that option and the
    folder to create. The folder as Beancount read it is never advised:
    created, it holds no documents, `check` passes, and every document in the
    folder meant goes missing without a word (w1/591). A drive exists only on
    Windows, so nothing is created for one.
    """
    reading = backslash_reading(written)
    if reading is None:
        return None
    portable = portable_path(written)
    named = os.path.normpath(os.path.join(folder, portable))
    line = 'option "documents" "' + portable.replace('"', '\\"') + '"'
    if os.path.isdir(named):
        return f"{reading}. Write it as {line} to search {show(named)} on every system."
    if (drive := _DRIVE.match(portable)) is not None:
        return f'{reading}. Its drive "{drive[0]}" exists only on Windows: correct or remove the option.'
    return (
        f"{reading}. Write it as {line} and create that folder (mkdir -p {shlex.quote(named)}), or remove the option."
    )


def _backslash_cause(folder: str, written: str, show: Callable[[str], str]) -> str | None:
    """Why an include written with `\\` folder separators misses files its `/` spelling loads, with that line.

    None unless the `/` spelling, globbed beside the includer as Beancount
    globs it, matches a file (`backslash_reading`, w1/589).
    """
    reading = backslash_reading(written)
    if reading is None:
        return None
    portable = portable_path(written)
    found = [os.path.normpath(path) for path in sorted(glob.glob(os.path.join(folder, portable), recursive=True))]
    found = [path for path in found if os.path.isfile(path)]
    if not found:
        return None
    more = f" and {len(found) - 1} more" if len(found) > 1 else ""
    quoted = portable.replace('"', '\\"')
    return f'{reading}. Write the include as include "{quoted}" to load {show(found[0])}{more} on every system.'


def unmatchable_include_cause(
    includer: str, target: str, show: Callable[[str], str] = str, written: str | None = None
) -> str | None:
    """Why an include that matched no file could never match the file it names, with the fix; None otherwise.

    Four causes. A `\\` in the include as its line writes it (`written`,
    escapes intact; spelled from `target` when not given) while its `/`
    spelling loads a file (`_backslash_cause`): only Windows reads `\\` as a
    folder separator, and a single one is an escape everywhere. A relative
    include in a file under a folder whose name a glob cannot match
    (`unmatchable_folder`): only renaming the folder helps, since Beancount
    never escapes it. A relative include whose `..` leaves a linked folder,
    while what it names sits where the line reads `..`
    (`_climbed_link_cause`): an absolute include loads it. Or a target
    holding a `[...]` while a file by its literal name exists: the escaped
    target names that file. Each used to name a file that was plainly there
    as missing, or advise the very line that missed. `show` renders the
    paths the causes name.
    """
    relative = not os.path.isabs(target)
    folder = os.path.dirname(os.path.abspath(includer))
    if written is None:
        written = target.replace("\\", "\\\\").replace('"', '\\"')
    cause = _backslash_cause(folder, written, show)
    if cause is not None:
        return cause
    if relative:
        cause = unmatchable_folder_cause(folder)
        if cause is not None:
            return f"{cause} Rename that folder without [ and ]."
        cause = _climbed_link_cause(folder, target, show)
        if cause is not None:
            return cause
    literal = os.path.normpath(os.path.join(folder, target) if relative else target)
    if not os.path.lexists(literal):
        return None
    pattern = _CLASS.search(target)
    quoted = glob.escape(target).replace("\\", "\\\\").replace('"', '\\"')
    return (
        f'Beancount reads "{pattern.group() if pattern else target}" in it as a glob pattern, so it does not name '
        f'{show(literal)}. Write the include as include "{quoted}" to name that file.'
    )

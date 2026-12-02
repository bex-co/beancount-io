"""Expose traversal failures that stdlib glob deliberately treats as no matches.

This is only a preflight: callers still use ``glob.glob`` for their matches.
It also names the include a glob can never match because of a folder name
(``unmatchable_include_cause``), and the files an include reaches in another
folder because of one (``stray_matches``). Keep the engine twin identical;
the two execution environments cannot import one another.
"""

from __future__ import annotations

import errno
import fnmatch
import glob
import os
import re
import stat
from collections.abc import Callable, Iterator
from pathlib import Path

_ABSENT = frozenset({errno.ENOENT, errno.ENOTDIR, errno.ELOOP})
#: A character class as fnmatch reads one: `[`, an optional `!`, a `]` that is
#: literal because it comes first, then everything up to the closing `]`.
_CLASS = re.compile(r"\[!?\]?[^\]]*\]")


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


def unmatchable_include_cause(includer: str, target: str, show: Callable[[str], str] = str) -> str | None:
    """Why an include that matched no file could never match the file it names, with the fix; None otherwise.

    Two causes. A relative include in a file under a folder whose name a glob
    cannot match (`unmatchable_folder`): only renaming the folder helps,
    since Beancount never escapes it. Or a target holding a `[...]` while a
    file by its literal name exists: the escaped target names that file.
    Either way the error used to name a file that was plainly there as
    missing. `show` renders the path the second cause names.
    """
    relative = not os.path.isabs(target)
    folder = os.path.dirname(os.path.abspath(includer))
    if relative:
        cause = unmatchable_folder_cause(folder)
        if cause is not None:
            return f"{cause} Rename that folder without [ and ]."
    literal = os.path.normpath(os.path.join(folder, target) if relative else target)
    if not os.path.lexists(literal):
        return None
    pattern = _CLASS.search(target)
    quoted = glob.escape(target).replace("\\", "\\\\").replace('"', '\\"')
    return (
        f'Beancount reads "{pattern.group() if pattern else target}" in it as a glob pattern, so it does not name '
        f'{show(literal)}. Write the include as include "{quoted}" to name that file.'
    )

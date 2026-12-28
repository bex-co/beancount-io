"""Validate a candidate ledger before atomically replacing its entry file."""

from __future__ import annotations

import ast
import bisect
import datetime
import difflib
import errno
import fnmatch
import glob
import hashlib
import heapq
import itertools
import json
import logging
import math
import operator
import os
import re
import secrets
import shlex
import stat
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Callable, Collection, Container, Iterable, Iterator, Mapping, Sequence
from contextlib import ExitStack, contextmanager, nullcontext, suppress
from contextvars import ContextVar
from dataclasses import dataclass, field, replace
from decimal import ROUND_DOWN, ROUND_HALF_UP, ROUND_UP, Decimal, Inexact, InvalidOperation, localcontext
from fractions import Fraction
from functools import cache, partial
from pathlib import Path
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any, Literal

from bea_engine import stopping
from bea_engine.include_glob import (
    check_glob,
    stray_include_message,
    stray_matches,
    typed_backslash,
    unmatchable_folder_cause,
)
from bea_engine.ledger.text import (
    bea_command,
    escape_format_characters,
    is_encrypted_ledger,
    is_encrypted_member,
    lexer_lines,
    new_account_format_problem,
    pads_fill_assertions,
    raw_checks_unpadded,
    raw_skips,
    root_name_options,
    single_line,
    undecodable_message,
)
from bea_engine.paths import expand_path
from bea_engine.protocol import (
    AuthError,
    ConflictError,
    EngineError,
    LedgerError,
    PluginExited,
    StagingFailed,
    UndecodableLedger,
    UsageError,
    notice,
)
from bea_engine.query import (
    DUPLICATE_ENTRY,
    duplicate_message,
    format_error,
    is_padding,
    is_unlocated_include,
    padding_locations,
    same_file,
    unlocated_occurrences,
    unmatched_posting,
)

if TYPE_CHECKING:
    from beancount.parser.lexer import LexBuilder

    from bea_engine.ledger.rewrites import Before, Change


def cache_dir() -> Path:
    """Where the write locks live — the same directory `cli.config.cache_dir` names.

    Every writer — `bea add`, `bea import`, `bea-engine append` —
    runs in the engine process and must contend for the same lock file.
    A relative `XDG_CACHE_HOME` is ignored, as the XDG Base Directory spec
    requires: it would resolve against whatever directory a command ran from,
    and the managed price cache writes this path into staged includes.
    """
    xdg = expand_path(Path(os.environ.get("XDG_CACHE_HOME") or ""), "$XDG_CACHE_HOME")
    base = xdg if xdg.is_absolute() else Path.home() / ".cache"
    return base / "bea"


def destination(root: Path, into: Path | None = None) -> Path:
    """Destinations are relative to the root ledger, independently of cwd.

    `..` is read from the root's folder as the user reached it, as an include
    line's is: under a symlinked folder, resolving it through the link named
    the file beside the link's target, so `--into ../shared/x.bean` copied
    from `include "../shared/x.bean"` was refused as not included (w1/428).

    A file `--into` creates takes the NFC spelling of its name, as new
    directives do: one typed NFD (pasted from Finder) was created NFD, and the
    next keyboard-typed `--into` was refused as a respelling (w5/536).
    Directories keep the spelling they have on disk. On a volume that answers
    an NFD lookup with the NFC file, the NFD spelling that created the file
    keeps writing to it: when the typed leaf is not NFC, its NFC form is the
    name on disk, and both spellings reach the same file, the NFC name is
    used (w5/721). A spelling already exact on disk keeps its meaning: a
    case-only respelling, and a globbed file's other form, are still refused.

    A literal include line decides the spelling of the file it names, as the
    load names it: see `_include_spelling` (w1/426).
    """
    if into is None:
        return root.resolve()
    target = Path(os.path.normpath(root.parent / expand_path(into, "--into")))
    try:
        os.lstat(target)
    except OSError as exc:
        # `exists()` raises this one since Python 3.12, which reached the
        # user as `OSError: [Errno 63] File name too long` (w5/817).
        if exc.errno == errno.ENAMETOOLONG:
            raise UsageError(f"--into {into} has a name too long for the filesystem; choose a shorter one.") from None
    nfc = target.with_name(unicodedata.normalize("NFC", target.name))
    if not (target.exists() or target.is_symlink()):
        target = nfc
    elif nfc.name != target.name:
        names = _directory_names(target.parent)
        if nfc.name in names and target.name not in names and same_file(nfc, target):
            target = nfc
    return _include_spelling(root, target.resolve())


def _include_spelling(root: Path, target: Path) -> Path:
    """The path a literal include line spells `target` by, when the two differ only in Unicode form.

    The load names a literally included file as its include line spells it.
    An include pasted from Finder spells it NFD, while `--into` took the NFC
    name, so a new file read as not included and was advised the include the
    root already had; once it existed, every spelling of `--into` was refused
    as a respelling of the include's (w1/426). Taking the include's spelling
    creates the file as the include finds it on any volume, and writes an
    existing one under the name the load knows. A file `--into` names that
    exists apart from the included one (a volume that tells the forms apart)
    keeps its own name, and a case-only difference keeps its refusal.
    """
    text = str(target)
    folded = unicodedata.normalize("NFC", text)
    if folded == unicodedata.normalize("NFD", text):
        # No character with another Unicode form: there is nothing to respell.
        return target
    try:
        patterns = LedgerSnapshot.capture(root).patterns
        spelled = [Path(os.path.normpath(pattern)).resolve() for pattern in patterns if not glob.has_magic(pattern)]
    except (OSError, RuntimeError, UsageError):
        # The write's own read reports why the ledger cannot be read.
        return target
    if target in spelled:
        return target
    exists = target.exists() or target.is_symlink()
    return next(
        (
            path
            for path in spelled
            if unicodedata.normalize("NFC", str(path)) == folded and (not exists or same_file(path, target))
        ),
        target,
    )


def _directory_names(directory: Path) -> list[str]:
    """The names as they are on disk, or nothing when the directory cannot be listed."""
    try:
        return os.listdir(directory)
    except OSError:
        return []


def _includes(content: bytes) -> Iterator[tuple[int, int, str]]:
    from bea_engine.ledger.text import iter_includes

    for span in iter_includes(content):
        yield span.start, span.end, span.target


def _not_a_regular_file(path: Path, status: os.stat_result) -> str | None:
    """Why a ledger member cannot be read as a file, or None when it can.

    `/dev/null` is the one special file allowed: it reads as empty, as it
    always has.
    """
    mode = status.st_mode
    if stat.S_ISREG(mode) or stat.S_ISDIR(mode) or os.path.realpath(path) == os.devnull:
        # A directory fails in `read_bytes` and is named by the OSError branch.
        return None
    if stat.S_ISFIFO(mode):
        return "it is a named pipe, not a file"
    if stat.S_ISSOCK(mode):
        return "it is a socket, not a file"
    if stat.S_ISCHR(mode) or stat.S_ISBLK(mode):
        return "it is a device, not a file"
    return "it is not a regular file"


#: What a refusal over an encrypted file asks for.
_KEY_ADVICE = (
    "Make gpg and the key that encrypted it available "
    "(gpg on PATH, the key in gpg-agent or in the keyring GNUPGHOME names)"
)


@dataclass
class LedgerSnapshot:
    """Freeze the root and its include graph for validation and conflict checks.

    A planned destination has empty contents and a None stat. It participates
    in staged loads, but must remain absent until the validated write commits.

    `strays` holds, per include pattern, the files it matches only because a
    folder name on the includer's path holds `*`, `?` or `[` (w1/423). They
    are left out of `patterns` and of the closure: a load reports each one
    at its include line instead of reading another folder's files.

    `includers` maps each included member to the first file found including
    it, which a refusal of that member names (w5/120, w1/504).
    """

    root: Path
    contents: dict[Path, bytes] = field(default_factory=dict)
    stats: dict[Path, os.stat_result | None] = field(default_factory=dict)
    patterns: dict[str, tuple[Path, ...]] = field(default_factory=dict)
    strays: dict[str, tuple[Path, ...]] = field(default_factory=dict)
    includers: dict[Path, Path] = field(default_factory=dict)

    @classmethod
    def capture(cls, root: Path, *, discovery: _IncluderBudget | None = None) -> LedgerSnapshot:
        # Lexical, like Beancount's loader: a symlinked root's includes sit
        # beside the link, not beside its target (w1/056).
        from bea_engine.managed_prices import is_url_include_target

        snapshot = cls(Path(os.path.abspath(root)))
        pending = [snapshot.root]
        includers = snapshot.includers
        while pending:
            path = pending.pop(0)
            if path in snapshot.contents:
                continue
            try:
                status = snapshot.stats[path] = discovery.stat(path) if discovery else path.stat()
                special = _not_a_regular_file(path, status)
                if special is not None:
                    # Refused before it is opened: opening a FIFO with no
                    # writer never returns, and `/dev/zero` reads until memory
                    # runs out (w5/435).
                    if path not in includers:
                        raise UsageError(f"Ledger file '{path}' is not readable: {special}.")
                    raise UsageError(
                        f"Included file '{path}' (included from '{includers[path]}') is not readable: {special}. "
                        "Correct the file, or remove the include."
                    )
                snapshot.contents[path] = discovery.read(path) if discovery else path.read_bytes()
            except OSError as exc:
                if path not in includers:
                    # The root: the frontend names it and the source that selected it.
                    raise
                # An include is part of the ledger, so it fails as an unreadable
                # root does, in one line, rather than as a bare exception — a
                # traceback from native `check` (w5/120).
                if path.is_symlink() and not path.exists():
                    reason = "it is a broken symbolic link"
                elif path.is_dir():
                    reason = "it is a directory, not a file"
                else:
                    reason = exc.strerror or type(exc).__name__
                raise UsageError(
                    f"Included file '{path}' (included from '{includers[path]}') is not readable: {reason}. "
                    "Correct the file or its permissions, or remove the include."
                ) from None
            # An encrypted member keeps its ciphertext for conflict checks and
            # staged loads, and is never read as source text (w5/671); its
            # includes are read from its plaintext, held in memory (w1/512).
            source = discovery.source(snapshot, path) if discovery else snapshot.source(path)
            for _, _, name in _includes(source):
                if is_url_include_target(name):
                    # A URL is a managed price request or a refusal the load
                    # reports, never a local file glob: `https://example.com/x`
                    # otherwise matched `./https:/example.com/x` (w5/450).
                    continue
                pattern = str(path.parent / name)
                # Normalized the way the loader names an included file —
                # `normpath`, without resolving links. Left as `2026/../shared`,
                # a member's key never matched the name errors came back under,
                # so messages quoted the staged copy and an error already in
                # that file read as newly introduced (w5/096).
                matches = _glob_members(pattern, discovery=discovery)
                strays = {Path(stray) for stray in stray_matches(str(path.parent), name)}
                if strays:
                    snapshot.strays[pattern] = tuple(sorted(strays))
                    matches = tuple(match for match in matches if match not in strays)
                snapshot.patterns[pattern] = matches
                for match in matches:
                    includers.setdefault(match, path)
                pending.extend(matches)
        return snapshot

    def source(self, path: Path) -> bytes:
        """The text the loader parses for a closure file: its bytes, or an encrypted member's plaintext (w1/512).

        Beancount decrypts a `.gpg` or armored `.asc` member and follows the
        includes inside it, so a file only such a member includes is a ledger
        file. Read from the ciphertext, those includes were not there: a
        write into the file was refused as not included, with advice that
        broke the ledger once followed, and `price export` left it out. The
        plaintext is decrypted as the loader decrypts it and held in memory
        only (w1/506). A member gpg cannot decrypt reads as empty; its load
        is refused naming it (w1/504).
        """
        content = self.contents[path]
        if not is_encrypted_member(path):
            return content
        from bea_engine.ledger.reader import loaded_text

        text = loaded_text(path)
        return b"" if text is None else text.encode("utf-8")

    def refuse_undecryptable(self, unnamed: Container[Path] = ()) -> None:
        """Refuse a load gpg cannot finish, naming the encrypted member and its includer (w1/504).

        Beancount raises `Could not decrypt file (2): <gpg's stderr>`, naming
        no file, or lets the missing `gpg` program's FileNotFoundError escape:
        every read and write failed with a Python class name and a `--debug`
        hint, and native `check` printed a traceback. Called once a load has
        raised, so a ledger the load cache answers still loads without the key.
        A member of `unnamed` is refused without its path (w1/695).
        """
        from bea_engine.ledger.reader import decryption_failure

        for path in self.contents:
            reason = decryption_failure(str(path)) if is_encrypted_member(path) else None
            if reason is None:
                continue
            advice = _KEY_ADVICE
            if path not in self.includers:
                raise UsageError(f"Ledger file '{path}' cannot be decrypted: {reason}. {advice}.")
            if path in unnamed:
                raise UsageError(
                    f"A file that only an encrypted file of {self.root} names cannot be decrypted: {reason}. {advice}, "
                    "or remove the include."
                )
            raise UsageError(
                f"Included file '{path}' (included from '{self.includers[path]}') cannot be decrypted: {reason}. "
                f"{advice}, or remove the include."
            )

    def require_target(self, target: Path, *, into: Path | None = None) -> bytes:
        """Register an included destination without creating it; return its frozen bytes."""
        from bea_engine.managed_price_cache import managed_source_for_path

        source = managed_source_for_path(target)
        if source is not None:
            raise UsageError(
                f"Write destination {target} is a managed price feed resolved from {source} and is read-only; "
                "declare a price directive in your own ledger file to override it."
            )
        refuse_encrypted_write(target)
        resolved = target.resolve()
        for path, content in self.contents.items():
            if path.resolve() == resolved:
                return content
        # The same file under another letter case or Unicode form — what a
        # case- and normalization-insensitive volume answers to. Compared as
        # text it matched nothing, the glob below then took it for a new
        # file, and its existing on disk read as a concurrent edit that no
        # retry could clear (w5/097).
        folded = unicodedata.normalize("NFC", str(resolved)).casefold()
        for path in self.contents:
            if unicodedata.normalize("NFC", str(path.resolve())).casefold() == folded and same_file(resolved, path):
                raise UsageError(
                    f"Write destination {target} is the ledger file {path} spelled in another letter case or "
                    f"Unicode form. {self._respelling(path, resolved)} Nothing was written."
                )
        self._refuse_stray_destination(target, resolved)
        matching = [pattern for pattern in self.patterns if _included_new_file(resolved, pattern)]
        if matching and self.strays:
            # Only the folder the includer names takes in a new file: one beside
            # it that the folder's name also matches is what the next read
            # leaves out (w1/423).
            named = {pattern: literal for _, _, pattern, literal in self._glob_folder_includes()}
            matching = [pattern for pattern in matching if _included_new_file(resolved, named.get(pattern, pattern))]
        if not (resolved.exists() or resolved.is_symlink()):
            self._refuse_pattern_destination(target, resolved, into, matching)
        if matching:
            if resolved.exists() or resolved.is_symlink():
                raise ConflictError(f"The ledger changed during the operation: {resolved}. Nothing was written; retry.")
            # A new file is created, its directory never is; found only when
            # staging, that read as an internal failure, exit 1 (w5/492).
            if not resolved.parent.is_dir():
                state = "is not a directory" if resolved.parent.exists() else "does not exist"
                raise UsageError(
                    f"Write destination {target}: directory {resolved.parent} {state}. Create it first; bea "
                    "creates only the file. Nothing was written."
                )
            self.contents[resolved] = b""
            self.stats[resolved] = None
            for pattern in matching:
                self.patterns[pattern] = tuple(sorted({*self.patterns[pattern], resolved}))
            return b""
        claimed = self._glob_claim_in_another_spelling(resolved)
        if claimed is not None:
            raise UsageError(
                f"Write destination {target} is in the directory {claimed.parent} spelled in another letter case "
                f"or Unicode form, and the include pattern matches only that spelling. "
                f"{self._respelling(claimed, resolved)} Nothing was written."
            )
        # An encrypted member gpg cannot decrypt may be what includes it: the
        # advice to add an include would load the file twice (w1/512).
        self.refuse_undecryptable()
        self._refuse_backslash_destination(target, into)
        base = f"A relative --into path is based on {self.root.parent}, the root ledger's directory."
        correction = self._cwd_into_hint(into)
        if correction is not None:
            raise UsageError(
                f"Write destination {target} is not included by {self.root}. {base} {correction} Nothing was written."
            )
        # No relative include in the root can match anything in a folder whose
        # name the loader reads as a glob: advising one sent the user to add
        # it, then repeated the advice over the line, and every load failed
        # on it (w1/421).
        cause = unmatchable_folder_cause(str(self.root.parent))
        if cause is not None:
            raise UsageError(
                f"Write destination {target} is not included by {self.root}. {cause} Rename that folder without "
                "[ and ]; an include can then take the file in. Nothing was written."
            )
        include = self._include_advice(resolved)
        # Nothing includes the file, so a missing directory is never the
        # whole problem: advice naming only the directory got a second,
        # different refusal once it was followed (w1/316).
        if not resolved.parent.is_dir():
            state = "is not a directory" if resolved.parent.exists() else "does not exist"
            raise UsageError(
                f"Write destination {target} is not included by {self.root}, and its directory {resolved.parent} "
                f"{state}. {base} Create the directory and the file, and add {include}. Nothing was written."
            )
        if resolved.is_dir():
            raise UsageError(
                f"Write destination {target} is a directory, not a file. {base} Pass --into a file the root "
                "includes. Nothing was written."
            )
        create = "Add" if resolved.exists() else "Create it and add"
        raise UsageError(
            f"Write destination {target} is not included by {self.root}. {base} {create} {include}. "
            "Nothing was written."
        )

    def _refuse_backslash_destination(self, target: Path, into: Path | None) -> None:
        """Refuse an `--into` the root does not include that is spelled with `\\` folder separators (w1/591).

        Only Windows reads `\\` as one, so `--into 'txns\\2026.bean'` named a
        file called `txns\\2026.bean`, and the advice was to create it and add
        `include "txns\\\\2026.bean"`, a line that loads `txns/2026.bean` on
        Windows alone (w1/589). The refusal gives the `/` spelling instead,
        with the include it needs when the root does not take that file in.
        """
        typed = None if into is None else typed_backslash(str(into))
        if typed is None:
            return
        reading, portable = typed
        spelled = destination(self.root, Path(portable))
        included = any(same_file(spelled, member) for member in self.contents) or any(
            _included_new_file(spelled.resolve(), pattern) for pattern in self.patterns
        )
        fix = f"Pass --into {shlex.quote(portable)}"
        if included:
            fix += ", which the root includes"
        else:
            create = "add" if spelled.exists() else "create it and add"
            fix += f", and {create} {self._include_advice(spelled)}"
        raise UsageError(
            f"Write destination {target} is not included by {self.root}: {reading}. {fix}. Nothing was written."
        )

    def _glob_folder_includes(self) -> Iterator[tuple[Path, Any, str, str]]:
        """Each relative include in a file under a folder whose name holds `*`, `?` or `[`.

        As (includer, span, pattern, literal): `pattern` is how the loader
        globs it, `literal` the same with the folder escaped (w1/423).
        """
        from bea_engine.ledger.text import iter_includes

        for path in self.contents:
            if not glob.has_magic(str(path.parent)):
                continue
            for span in iter_includes(self.source(path)):
                if not os.path.isabs(span.target):
                    literal = os.path.join(glob.escape(str(path.parent)), span.target)
                    yield path, span, str(path.parent / span.target), literal

    def _refuse_stray_destination(self, target: Path, resolved: Path) -> None:
        """Refuse a destination an include reaches only through its folder's name read as a glob (w1/423).

        The load leaves such a file out, so it is not part of the ledger, and
        the pattern that matched it read the write as a concurrent edit.
        """
        for path, span, pattern, _ in self._glob_folder_includes() if self.strays else ():
            for stray in self.strays.get(pattern, ()):
                if stray.resolve() == resolved:
                    reason = stray_include_message(str(path), span.target, str(stray))
                    raise UsageError(
                        f"Write destination {target} is not part of the ledger: {path}:{span.line}: {reason} "
                        "Nothing was written."
                    )

    def _refuse_pattern_destination(self, target: Path, resolved: Path, into: Path | None, matching: list[str]) -> None:
        """Refuse a new destination named as a glob pattern rather than as a file.

        `--into 'txns/*.bean'`, copied from the include line, matched that
        include (`*` matches the literal `*`) and created a file named
        `*.bean` that every later shell glob over the folder also took in,
        and that Windows cannot name at all (w1/422). A new name holding `*`
        or `?`, or spelled as an include's own pattern, is refused; brackets
        alone stay writable (`new [2].bean`, w5/247), as does any file that
        already exists under such a name.
        """
        name = resolved.name
        spells = [
            pattern
            for pattern in self.patterns
            if glob.has_magic(name)
            and os.path.basename(pattern) == name
            and _same_directory(Path(os.path.normpath(os.path.dirname(pattern))).resolve(), resolved.parent)
        ]
        if not ("*" in name or "?" in name or spells):
            return
        pattern = next(iter(spells or matching), None)
        what = f"--into {shlex.quote(str(into))}" if into is not None else f"Write destination {target}"
        advice = "Name the file to write"
        if pattern is not None:
            example = next(
                (m for m in self.patterns[pattern] if self.stats.get(m) is not None and not glob.has_magic(m.name)),
                None,
            )
            existing = (
                f"an existing one such as {shlex.quote(self._from_root(example))}, or " if example is not None else ""
            )
            include = _quoted_include(self._from_root(pattern))
            advice += f": {existing}a new name that include {include} takes in"
        raise UsageError(
            f"{what} is a pattern, not a file: a write destination names one file, and this would create one "
            f"literally named {name!r}. {advice}. Nothing was written."
        )

    def _include_advice(self, resolved: Path) -> str:
        """The include line that would take in `resolved`, and a directory glob when one fits."""
        relative = self._from_root(resolved)
        advice = f"include {literal_include(relative)} to the root"
        directory = os.path.dirname(relative)
        # A glob over the root's own directory would include the root itself,
        # and one above it reaches files that are not the books.
        if directory and Path(directory).parts[0] != os.pardir:
            spelled = os.path.join(glob.escape(directory), "*" + glob.escape(resolved.suffix))
            advice += f" (or a glob such as include {_quoted_include(spelled)})"
        return advice

    def _cwd_into_hint(self, into: Path | None) -> str | None:
        """A root-relative correction when interpreting the path from cwd names a ledger member."""
        if into is None or expand_path(into, "--into").is_absolute():
            return None
        try:
            alternative = Path.cwd() / expand_path(into, "--into")
        except (OSError, ValueError):
            return None
        for member in self.contents:
            if same_file(alternative, member):
                return f"Did you mean --into {shlex.quote(self._from_root(member))}?"
        return None

    def _from_root(self, path: Path | str) -> str:
        """`path` relative to the root ledger's directory, as `--into` and an include line spell it.

        A resolved path names a symlinked folder by its target (on macOS `/tmp`
        is `/private/tmp`). Taken relative to the folder as the user reached
        it, the advice climbed out through `../../private/tmp/…` (w1/427).
        Both an include line and `--into` read `..` from the folder as
        reached, so a path is named from the nearest folder on the way up
        that holds it, as reached or through its links: `../shared/x.bean`,
        not a climb to the volume root and back (w1/428).
        """
        directory = self.root.parent
        relative = os.path.relpath(path, directory)
        if Path(relative).parts[:1] != (os.pardir,):
            return relative
        for climbed, folder in enumerate((directory, *directory.parents)):
            for base in (folder, os.path.realpath(folder)):
                try:
                    inside = os.path.relpath(path, base)
                except ValueError:
                    # Another drive on Windows.
                    return relative
                if Path(inside).parts[:1] != (os.pardir,):
                    return os.path.normpath(os.path.join(*[os.pardir] * climbed, inside))
        return relative

    def _respelling(self, accepted: Path, given: Path) -> str:
        """Which spelling `--into` takes: the include's, relative to the root, which is what bea matches.

        Naming the file's base name read as "the name on disk" even when the
        user had passed the on-disk name, and a Unicode-form difference looks
        identical in a terminal, so it is named too (w5/434).
        """
        spelled = self._from_root(accepted)
        # A file an include glob matched is named by the disk, not by any
        # include line, which says only `Ausgaben/*.bean` (w5/536).
        globbed = any(
            accepted in matches and any(mark in pattern for mark in "*?[") for pattern, matches in self.patterns.items()
        )
        source = "the file is named on disk" if globbed else "the include line spells it"
        advice = f"Pass --into {shlex.quote(spelled)} as {source}."
        if unicodedata.normalize("NFC", str(accepted)) == unicodedata.normalize("NFC", str(given)):
            if unicodedata.normalize("NFC", spelled) == spelled:
                form = "NFC"
            elif unicodedata.normalize("NFD", spelled) == spelled:
                form = "NFD"
            else:
                form = "mixed"
            where = "the file's name" if globbed else "the include line"
            advice += f" The two differ only in Unicode form; {where} is {form}."
        return advice

    def _glob_claim_in_another_spelling(self, resolved: Path) -> Path | None:
        """The new destination an include glob would claim, were its directory spelled as the glob finds it.

        `--into MONTHS/feb.bean` under `include "months/*.bean"` on a
        case-insensitive volume names that directory, but the glob, which
        lists `months`, never matches it (w5/434).
        """
        if not resolved.parent.is_dir():
            return None
        for pattern in self.patterns:
            for directory in glob.glob(os.path.dirname(pattern), recursive=True):
                listed = Path(os.path.normpath(directory)).resolve()
                if listed != resolved.parent and same_file(listed, resolved.parent):
                    claimed = listed / resolved.name
                    if _included_new_file(claimed, pattern):
                        return claimed
        return None

    def verify(self) -> None:
        for path, original in self.contents.items():
            try:
                before = self.stats[path]
                if before is None:
                    try:
                        path.lstat()
                    except FileNotFoundError:
                        changed = False
                    else:
                        changed = True
                else:
                    current = path.stat()
                    changed = (current.st_ino, current.st_mtime_ns, current.st_size) != (
                        before.st_ino,
                        before.st_mtime_ns,
                        before.st_size,
                    ) or path.read_bytes() != original
            except OSError:
                changed = True
            if changed:
                raise ConflictError(f"The ledger changed during the operation: {path}. Nothing was written; retry.")
        for pattern, before_paths in self.patterns.items():
            current_paths = _glob_members(pattern)
            existing_paths = tuple(path for path in before_paths if self.stats[path] is not None)
            # The glob still lists the files it reached outside the includer's
            # folder, which capture left out (w1/423).
            if pattern in self.strays:
                existing_paths = tuple(sorted({*existing_paths, *self.strays[pattern]}))
            missing_still_included = all(
                _included_new_file(path, pattern) for path in before_paths if self.stats[path] is None
            )
            if current_paths != existing_paths or not missing_still_included:
                raise ConflictError(f"The included files changed: {pattern}. Nothing was written; retry.")

    def _includers(self, target: Path) -> set[Path]:
        """The files whose load reads `target`: itself and everything that includes it, transitively."""
        included_by: dict[Path, set[Path]] = {}
        for path in self.contents:
            for _, _, name in _includes(self.source(path)):
                for match in self.patterns.get(str(path.parent / name), ()):
                    included_by.setdefault(match, set()).add(path)
        # Every name the file goes by, a case variant or a link as much as its
        # own: the one the load keeps first may not be the one written to.
        found = {path for path in self.contents if self._stands_for(path, target)}
        pending = list(found)
        while pending:
            for parent in included_by.get(pending.pop(), ()):
                if parent not in found:
                    found.add(parent)
                    pending.append(parent)
        return found

    def _identity(self, path: Path) -> tuple[int, int] | None:
        """The (device, inode) a closure file had when captured, or None."""
        status = self.stats.get(path)
        return None if status is None else (status.st_dev, status.st_ino)

    @contextmanager
    def staged(
        self, candidate: Path | bytes, target: Path, also: Mapping[Path, Path | bytes] | None = None
    ) -> Iterator[tuple[Path, dict[Path, Path]]]:
        """Stage the changed file and its includers, each beside its source.

        Staging beside the source keeps documents and plugins at their paths.
        Only the destination and the files that (transitively) include it need
        a copy — their include lines must lead to the candidate — so a file
        the write cannot affect is read where it is, and a read-only shared
        directory elsewhere in the include graph does not block the write
        (w1/073).

        A file the ledger reaches again under another name is left out of a
        staged include line, as a read leaves it out: the staged copy's new
        inode hid it from that check, and the candidate was validated beside
        a second copy of its own entries (w5/574). So is a file a glob
        reaches through a folder name read as a pattern (w1/423).
        `staged_include_errors` restores the errors the read reports for them.

        `also` maps other files to the candidates standing in for them, so a
        later file of a multi-file write is judged beside the earlier files'
        edits, as the sequential apply sees it (w5/1081). Each candidate is a
        file, or the content itself, which an encrypted file's must be (w1/761).

        An encrypted includer gets no copy, which would hold its plaintext on
        disk: the load reads it where it is, its include lines rewritten in
        memory (`staged_plaintext`, w1/512). An encrypted root is therefore
        the root the staged load starts from.

        A failure the body raises names the files the copies stand for
        (`_unstaged`, w1/526).
        """
        from bea_engine.managed_load import _duplicate_members

        duplicates = _duplicate_members(self)
        replaced: dict[Path, Path | bytes] = {target: candidate, **(also or {})}
        with ExitStack() as stack:
            members = set().union(*(self._includers(path) for path in replaced))
            encrypted = {path for path in members if is_encrypted_member(path)}
            paths = {path: stack.enter_context(candidate_file(path, "")) for path in members - encrypted}
            # The staged file listing a glob's matches stands for its includer.
            listings: dict[Path, Path] = {}
            held: dict[Path, str] = {}
            for path in [*paths, *encrypted]:
                stand_in = next(
                    (stood for original, stood in replaced.items() if self._stands_for(path, original)), None
                )
                content = stand_in.read_bytes() if isinstance(stand_in, Path) else stand_in
                content = self.source(path) if content is None else content
                for start, end, name in reversed(list(_includes(content))):
                    pattern = str(path.parent / name)
                    matches = self.patterns.get(pattern, ())
                    if matches or pattern in self.strays:
                        kept = [paths.get(p, p) for p in matches if p not in duplicates]
                        replacement = staged_include(stack, path, kept, listings)
                        content = content[:start] + replacement.encode() + content[end:]
                if path in encrypted:
                    held[path] = content.decode("utf-8")
                else:
                    paths[path].write_bytes(content)
            if held:
                # Imported only here: its models pull in pydantic's plugins,
                # which fail in a deleted working directory (w5/248).
                from bea_engine.ledger.reader import staged_plaintext

                stack.enter_context(staged_plaintext(held))
            filenames = {staged: original for original, staged in paths.items()}
            try:
                yield paths.get(self.root, self.root), filenames
            except EngineError as exc:
                self._unstaged(exc, {**filenames, **listings})
                raise

    def _unstaged(self, exc: EngineError, originals: Mapping[Path, Path]) -> None:
        """Reword a staged load's failure in place: the files it names are the ones the copies stand for.

        The copies are hidden `.bea-*.tmp` files gone by the time the command
        returns, and the load raised before anything mapped its names back: a
        plugin's `sys.exit` on the write's own entry refused every write
        naming one (w1/526), and so did a file the parser cannot decode,
        quoting a byte offset into the copy, whose rewritten include lines
        are longer than the file's own. A failure of a file as it stands then
        reads as every other command words it.
        """
        named = {os.path.normpath(staged): original for staged, original in originals.items()}

        def unstage(text: str) -> str:
            for staged, original in originals.items():
                text = text.replace(str(staged), str(original))
            # A bare name, as a staging failure gives it, is beside its original.
            for staged, original in originals.items():
                text = text.replace(staged.name, original.name)
            return text

        message = unstage(str(exc))
        if isinstance(exc, UndecodableLedger) and (original := named.get(os.path.normpath(exc.path))) is not None:
            # Quoted from the file itself: the copy's offsets are not the file's.
            message = undecodable_message(original, self.contents.get(original, b"")) or message
            exc.path = str(original)
        exc.args = (message, *exc.args[1:])
        exc.details = [unstage(line) for line in exc.details]
        exc.ledger_errors = [unstage(line) for line in exc.ledger_errors]

    def _stands_for(self, path: Path, target: Path) -> bool:
        """Whether a closure file is the write's target under one of its names."""
        identity = self._identity(target)
        return path.resolve() == target or (identity is not None and self._identity(path) == identity)

    def staged_include_errors(self, target: Path) -> list[Any]:
        """The errors a read reports on the include lines `staged` rewrites.

        `Duplicate include` (w5/574) and a file reached through a folder name
        read as a glob (w1/423). Reported where the read reports them, so a
        ledger that already had one keeps it through a write: its gate
        applies, and `--allow-errors` sees it as the error it was, not a new one.
        """
        from beancount.loader import LoadError

        from bea_engine.ledger.text import iter_includes
        from bea_engine.managed_load import _duplicate_members, duplicate_include_message

        duplicates = _duplicate_members(self)
        if not duplicates and not self.strays:
            return []
        found = []
        for path in sorted(self._includers(target)):
            for span in iter_includes(self.source(path)):
                where = {"filename": str(path), "lineno": span.line}
                pattern = str(path.parent / span.target)
                for again in self.patterns.get(pattern, ()):
                    if again in duplicates:
                        found.append(LoadError(where, duplicate_include_message(again, duplicates[again]), None))
                for stray in self.strays.get(pattern, ()):
                    found.append(LoadError(where, stray_include_message(str(path), span.target, str(stray)), None))
        return found


def _glob_members(pattern: str, *, discovery: _IncluderBudget | None = None) -> tuple[Path, ...]:
    """The files an include pattern matches now, each named as the loader names it."""
    try:
        if discovery is None:
            check_glob(pattern)
        else:
            check_glob(pattern, work=discovery.glob_work, on_cycle=discovery.glob_cycle)
    except OSError as exc:
        failed = os.fsdecode(exc.filename) if exc.filename else pattern
        reason = exc.strerror or type(exc).__name__
        raise UsageError(
            f"Cannot expand include glob {pattern!r}: {failed} cannot be read: {reason}. "
            "Correct its permissions, then retry."
        ) from None
    return tuple(sorted(Path(os.path.normpath(os.path.abspath(p))) for p in glob.glob(pattern, recursive=True)))


def staged_include(
    stack: ExitStack, includer: Path, targets: Sequence[Path], listings: dict[Path, Path] | None = None
) -> str:
    """The quoted target that makes one `include` line reach every staged match of its glob.

    A staged includer must keep the line numbering of the file it stands for:
    errors are paired with their pre-write twins by line, and entries are
    judged written or synthesized by reading the real file at their line. An
    include line takes one target, and writing a glob's N matches as N lines
    moved everything below it down N-1 (w5/079). Several matches therefore go
    through one staged file beside the includer that only lists them, in
    order, so the includer's own line count never changes. `listings`, when
    given, records that staged file against the includer it stands for.
    """
    if len(targets) == 1:
        return literal_include(targets[0])
    listing = "".join(f"include {literal_include(target)}\n" for target in targets)
    staged = stack.enter_context(candidate_file(includer, listing))
    if listings is not None:
        listings[staged] = includer
    return literal_include(staged)


def literal_include(path: Path | str) -> str:
    """The quoted `include` target that reaches exactly the file at `path`.

    Beancount globs every include string, so a resolved path written back as
    it is spelled stops naming its file once the name holds `[`, `*` or `?`:
    `2024 [old].bean` read as a character class that matched nothing, and
    `q?.bean` also took in the `q2.bean` beside it (w5/247).
    """
    return _quoted_include(glob.escape(str(path)))


def _quoted_include(pattern: str) -> str:
    """The include string for a glob pattern, as Beancount reads it back."""
    from beancount.utils import misc_utils

    escape_string: Callable[[str], str] = misc_utils.escape_string
    # `escape_string` leaves line breaks and tabs raw; a raw newline inside
    # the string split the include over two lines, which no later rewrite of
    # the staged copy or an exported root could locate (w5/301).
    quoted = escape_string(pattern)
    return '"' + quoted.replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t") + '"'


def include_claims(patterns: Iterable[str]) -> Callable[[Path], str | None]:
    """The include pattern that would read a new file at a resolved path, or None, for many paths.

    `_included_new_file` per path and pattern made `price export` resolve and
    glob once per pair: 37 s for a 1,500-file ledger `check` reads in under
    one (w5/317). A literal include names one file, so those are resolved
    once into a lookup; only patterns with wildcards are matched one by one.
    """
    literal: dict[Path, str] = {}
    wildcards: list[str] = []
    for pattern in patterns:
        if glob.has_magic(pattern):
            wildcards.append(pattern)
        else:
            parent, name = os.path.split(pattern)
            # Lexically first, as the loader does: `link/..` is the includer's
            # directory, not the symlink target's parent (w5/451).
            literal.setdefault(Path(os.path.normpath(parent)).resolve() / name, pattern)

    def claim(target: Path) -> str | None:
        return literal.get(target) or next(
            (pattern for pattern in wildcards if _included_new_file(target, pattern, any_spelling=True)), None
        )

    return claim


def _included_new_file(target: Path, pattern: str, *, any_spelling: bool = False) -> bool:
    """Match an absent leaf using the same directory and hidden-file rules as glob.

    `any_spelling` matches a directory however it is spelled, which a claim
    check needs (w5/595); `--into` matches the spelling the glob lists, and
    names the other one itself (w5/434).
    """
    parent, name = os.path.split(pattern)
    if target.name.startswith(".") and not name.startswith("."):
        return False
    if not fnmatch.fnmatch(target.name, name):
        return False
    if name == "**":
        parent = os.path.join(parent, "**")
    same = _same_directory if any_spelling else operator.eq
    if any(
        same(Path(os.path.normpath(directory)).resolve(), target.parent)
        for directory in glob.glob(parent, recursive=True)
    ):
        return True
    # A directory the write would create is not on disk for `glob` to list:
    # `price export` into a new `snap/` under `include "*/*.bean"` wrote a
    # copy the next load read back as part of the books (w5/296).
    return _directory_matches(target.parent, parent, same)


def _directory_matches(directory: Path, pattern: str, same: Callable[[Path, Path], bool]) -> bool:
    """Whether `glob` would list `directory` for `pattern` once it exists."""
    parts = Path(pattern).parts
    fixed = next((i for i, part in enumerate(parts) if glob.has_magic(part)), len(parts))
    base = Path(os.path.normpath(Path(*parts[:fixed]))).resolve()
    below = next(
        (directory.relative_to(ancestor).parts for ancestor in (directory, *directory.parents) if same(ancestor, base)),
        None,
    )
    return below is not None and _components_match(below, parts[fixed:])


def _same_directory(found: Path, wanted: Path) -> bool:
    """Whether two resolved directories are one, however each is spelled.

    `resolve()` keeps the spelling typed, so on a case- and normalization-
    insensitive volume (macOS's default) `Txns/` and `txns/` compared unequal
    while naming one directory, and an output or load cache there joined the
    books (w5/595). Spellings that fold together are compared by identity.
    """
    if found == wanted:
        return True
    if unicodedata.normalize("NFC", str(found)).casefold() != unicodedata.normalize("NFC", str(wanted)).casefold():
        return False
    try:
        return os.path.samefile(found, wanted)
    except OSError:
        return False


def _components_match(names: tuple[str, ...], patterns: tuple[str, ...]) -> bool:
    """Glob's component rules: `**` spans any depth, and wildcards skip hidden names."""
    if not patterns:
        return not names
    head, rest = patterns[0], patterns[1:]
    if head == "**":
        if _components_match(names, rest):
            return True
        return bool(names) and not names[0].startswith(".") and _components_match(names[1:], patterns)
    if not names or (names[0].startswith(".") and not head.startswith(".")):
        return False
    return fnmatch.fnmatch(names[0], head) and _components_match(names[1:], rest)


#: How long a staged candidate must have been sitting before another write
#: treats it as abandoned. A write takes seconds, so an hour is far beyond any
#: live one and this can only ever catch a file whose owner is gone.
_ABANDONED_CANDIDATE_SECONDS = 3600

_CANDIDATE_NAME = re.compile(r"\.bea-[0-9a-f]{16}\.tmp")

#: A candidate that never became one: `candidate_file` fills and locks a
#: scratch file first and only then renames it to the sweepable name, so a
#: sweepable name always means a complete, locked file (w5/719).
_STAGING_NAME = re.compile(r"\.bea-[0-9a-f]{16}\.staging")

#: What the sweep may remove: a candidate, a scratch file orphaned before its
#: rename, or the pickle-cache sidecar Beancount writes beside one. The
#: sidecar name *prepends* a dot to the file it caches, so `.bea-xxxx.tmp`
#: gets `..bea-xxxx.tmp.picklecache` — two leading dots. Nothing looser will
#: do: `.bea-rules.yaml` is the user's file, not ours.
_SWEEPABLE_NAME = re.compile(
    rf"{_CANDIDATE_NAME.pattern}|{_STAGING_NAME.pattern}|\.{_CANDIDATE_NAME.pattern}\.picklecache"
)


def is_candidate_file(path: Path) -> bool:
    """Whether `path` is a staged candidate `candidate_file` created."""
    return _CANDIDATE_NAME.fullmatch(path.name) is not None


def pickle_cache_of(candidate: Path) -> Path:
    """Where Beancount will write the cache sidecar for a staged file.

    Validating a write means loading the staged candidate, and a load slow
    enough to cross Beancount's one-second threshold writes a pickle cache
    beside it. That sidecar belongs to a file that is about to be renamed away,
    so it is always garbage — a full-size copy of the ledger, left in the
    user's own books directory.

    Both cleanups here used to rebuild the name by hand and both dropped the
    dot `PICKLE_CACHE_FILENAME` prepends, so neither ever matched a real file
    and every write to a large ledger leaked one. Asking upstream's own
    resolver is what stops that from drifting a third time — and it picks up
    `BEANCOUNT_LOAD_CACHE_FILENAME`, which `loader.initialize` honours and a
    hand-written template would have ignored.
    """
    keep_load_cache_private()
    from beancount.loader import PICKLE_CACHE_FILENAME, get_cache_filename

    pattern = os.getenv("BEANCOUNT_LOAD_CACHE_FILENAME") or PICKLE_CACHE_FILENAME
    return Path(get_cache_filename(pattern, str(candidate)))


def _private_load_cache(filename: str) -> str:
    """The load cache of `filename` under the `bea` cache home, in a directory only its owner can enter.

    Keyed by the file's directory and named after the file, which is as much as
    a `BEANCOUNT_LOAD_CACHE_FILENAME` pattern can say: `cli.engine.launch`
    hands the same path to `bean-check` and `bean-doctor` that way.
    """
    directory = cache_dir() / "load-cache"
    try:
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        if stat.S_IMODE(directory.stat().st_mode) & 0o077:
            directory.chmod(0o700)
    except OSError:
        # Upstream then finds no cache there and says so if it cannot write one.
        pass
    resolved = os.path.realpath(filename)
    digest = hashlib.sha256(os.fsencode(os.path.dirname(resolved))).hexdigest()[:32]
    cache = str(directory / f"{digest}.{os.path.basename(filename)}.picklecache")
    if clear_stray_cache_entry(cache):
        return cache
    # Under the null device nothing can be read or created, so the load runs uncached.
    return os.path.join(os.devnull, os.path.basename(cache))


def clear_stray_cache_entry(cache: str) -> bool:
    """Clear whatever non-regular entry sits at bea's own cache path; whether the path is now usable.

    Beancount opens its cache path unguarded. A directory there raised
    `IsADirectoryError` out of every read, a FIFO hung it, `--offline`
    included (w5/591), and a link was read and written through. The path is
    bea's, in a directory only its owner can enter, so what sits there is
    cleared: a link (never its target), a FIFO or device, an empty directory.
    `cli.engine.launch.load_cache_pattern` does the same for `bean-check`.
    """
    try:
        mode = os.lstat(cache).st_mode
    except FileNotFoundError:
        return True
    except OSError:
        return False
    if stat.S_ISREG(mode):
        return True
    try:
        if stat.S_ISDIR(mode):
            os.rmdir(cache)
        else:
            os.unlink(cache)
    except OSError:
        return False
    return True


def keep_load_cache_private() -> None:
    """Move Beancount's default load cache out of the ledger's directory.

    A load that takes a second leaves `.<name>.picklecache` beside the file it
    read: every directive of the ledger again, created with the process umask
    — `0644` beside books kept `0600` — through whatever link already sits at
    that name, and unpickled by the next read before anything is checked
    (w5/175). The default now resolves under the cache home instead; a
    location the user chose keeps upstream's meaning.
    """
    from beancount import loader

    upstream = loader.get_cache_filename
    if getattr(upstream, "_bea_private", False):
        return

    def get_cache_filename(pattern: str, filename: str) -> str:
        if pattern != loader.PICKLE_CACHE_FILENAME:
            return str(upstream(pattern, filename))
        return _private_load_cache(filename)

    get_cache_filename._bea_private = True  # type: ignore[attr-defined]
    loader.get_cache_filename = get_cache_filename
    # The loader bound the resolver it had when it was imported.
    loader.initialize(os.getenv("BEANCOUNT_DISABLE_LOAD_CACHE") is None)
    logging.getLogger().addFilter(_quiet_cache_logs)


#: What Beancount's loader logs about its own cache, through the root logger.
_CACHE_LOGS = (
    "Cache file is corrupted:",
    "Could not remove picklecache file",
    "Could not write to picklecache file",
    "Cache disabled; Explicitly overridden cache filename",
)


def _quiet_cache_logs(record: logging.LogRecord) -> bool:
    """Drop the loader's cache chatter; every other log line, a plugin's included, stays.

    The cache is an optimisation the read never depends on: a write that
    failed on a full disk printed a raw `WARNING:root:Could not write to
    picklecache file …` beside a correct answer (w5/411), where a read-only
    cache directory prints nothing. bea's own guards report the cache paths
    that matter.
    """
    return not (record.module == "loader" and str(record.msg).startswith(_CACHE_LOGS))


def _sidecar_of(candidate: Path) -> Path | None:
    """The cache file that belongs to this staged candidate alone, if any.

    A relocated cache whose name does not vary with the file loaded is the
    user's shared cache — or, misconfigured, one of the ledger's own files —
    and is never this candidate's to remove.
    """
    cache = pickle_cache_of(candidate)
    if cache in (candidate, pickle_cache_of(candidate.with_name(f"other-{candidate.name}"))):
        return None
    return cache


CACHE_ENV = "BEANCOUNT_LOAD_CACHE_FILENAME"


def not_a_load_cache(cache: Path) -> str | None:
    """Why the file at a load-cache path is no Beancount cache, or None.

    Beancount removes a cache it cannot unpickle before it parses the ledger,
    so a note, a CSV or a mistyped path to anything named as the cache was
    deleted by the next read, with exit 0 (w5/418); a FIFO hung the load and
    a device was opened as one. A cache is a regular file that starts with a
    pickle header. One that cannot be read is upstream's to report.
    """
    if not os.path.lexists(cache):
        return None
    if not os.path.isfile(cache):
        return "which is not a regular file, and Beancount would read it and try to delete it as a stale cache"
    try:
        with open(cache, "rb") as stream:
            head = stream.read(1)
    except OSError:
        return None
    if head != b"\x80":
        return "which is not a Beancount load cache, and Beancount deletes a cache file it cannot read"
    return None


def refuse_cache_over_ledger(loaded: Path, members: Iterable[Path], patterns: Iterable[str] = ()) -> None:
    """Refuse a relocated pickle cache that is one of the ledger's own files.

    Beancount treats its cache path as disposable: a file there that does not
    unpickle is removed before the ledger is parsed. So a
    `BEANCOUNT_LOAD_CACHE_FILENAME` that resolves to the root or an include —
    by any spelling, a `{filename}` pattern, a symlink or a hard link — made
    every read delete the books. Checked here, at the one boundary every load
    crosses, before the loader starts.
    """
    pattern = os.getenv(CACHE_ENV)
    if not pattern:
        return
    try:
        cache = pickle_cache_of(loaded)
    except (LookupError, ValueError):
        # A pattern upstream cannot format fails there before anything is removed.
        return
    members = tuple(members)
    for member in members:
        if same_file(cache, member):
            raise UsageError(
                f"{CACHE_ENV} {pattern} names {member}, a file of the ledger being read. Beancount deletes a "
                "cache file it cannot read, so this would delete the ledger. Choose a cache path outside the "
                "ledger's own files. Nothing was changed."
            )
    refuse_encrypted_destination(cache, members, CACHE_ENV)
    # A path an include glob claims becomes a member once written: the pickle
    # then loads as ledger text and every later command fails (w5/497).
    resolved = cache.resolve()
    claim = (
        None
        if cache.exists()
        else next((p for p in patterns if _included_new_file(resolved, p, any_spelling=True)), None)
    )
    if claim is not None:
        raise UsageError(
            f"{CACHE_ENV} {pattern} names {cache}, which the include pattern {claim} would load as part of the "
            "ledger once the cache is written. Choose a cache path outside the ledger's includes. "
            "Nothing was changed."
        )
    problem = not_a_load_cache(cache)
    if problem is not None:
        raise UsageError(
            f"{CACHE_ENV} {pattern} names {cache}, {problem}. Point {CACHE_ENV} at a new file or an "
            "existing cache, or unset it. Nothing was changed."
        )


def member_lines(path: Path, content: bytes) -> list[bytes]:
    """A member's lines as its entries number them: an encrypted member's decrypted lines (w1/503).

    The loader numbers an encrypted member's entries by its decrypted text,
    so its ciphertext's line count placed an error there past the file's end:
    a duplicate close in the encrypted file read as this write's own append.
    """
    if is_encrypted_member(path):
        from bea_engine.ledger.reader import decrypted_text

        text = decrypted_text(str(path))
        if text is not None:
            return lexer_lines(text.encode())
    return lexer_lines(content)


def refuse_encrypted_write(target: Path) -> None:
    """Refuse to write into an encrypted ledger member, naming it (w1/503).

    Beancount decrypts a `.gpg` or armored `.asc` member only to load it, so
    an append or a rewrite would replace the ciphertext with plaintext, or
    fail on it with advice to re-save the file as UTF-8.
    """
    if is_encrypted_member(target):
        raise UsageError(
            f"{target} is encrypted, and bea does not rewrite encrypted files. Decrypt it, make the change, and "
            "encrypt it again, or write to a plaintext file. Nothing was written."
        )


def refuse_encrypted_destination(destination: Path, members: Iterable[Path], purpose: str) -> None:
    """Refuse output below an encrypted member whose hidden includes cannot be checked."""
    lexical = Path(os.path.abspath(expand_path(destination, purpose)))
    ancestors = {*lexical.parents, *lexical.resolve().parents}
    for member in dict.fromkeys(members):
        if is_encrypted_member(member) and any(same_file(member.parent, ancestor) for ancestor in ancestors):
            raise UsageError(
                f"{purpose} {destination} is beneath the directory of encrypted ledger member {member}. "
                "Its include patterns cannot be inspected before decryption, so this destination could join "
                f"the ledger. Choose a path outside {member.parent.resolve()}. Nothing was changed."
            )


def sweep_abandoned_candidates(directory: Path) -> None:
    """Remove staging files an interrupted write could not remove itself.

    `candidate_file` drops its own file in a `finally`, and the frontend passes
    a termination signal on to the engine so that `finally` gets to run. Neither
    helps against SIGKILL, which no handler can catch, nor against a signal that
    lands in the moment between creating the file and entering the block that
    guards it. Each abandoned file is a full copy of the ledger, so they are
    worth clearing rather than leaving to accumulate beside a user's books.

    A candidate whose writer is alive stays locked (POSIX) or open (Windows)
    for its whole lifetime, so one the sweep can take is an orphan however
    young: it goes at once, as USAGE promises. Scratch files that never
    became candidates, Beancount's pickle-cache sidecars, and candidates on
    filesystems without `flock` keep the age rule — old enough that no live
    write could still own them — which is what makes this safe to do while
    another `bea` may be running in the same directory. Only names
    `candidate_file` itself generates are considered, so a user's own
    `.bea-notes.md` is never taken for one.
    Sweeping is best effort: a file someone else removes first, or one this
    user may not delete, must not fail the write that was actually asked for.
    """
    cutoff = time.time() - _ABANDONED_CANDIDATE_SECONDS
    try:
        stale = [path for path in directory.iterdir() if _SWEEPABLE_NAME.fullmatch(path.name)]
    except OSError:
        return
    for path in stale:
        try:
            if not path.is_file():
                continue
            if is_candidate_file(path):
                removed = _remove_abandoned_candidate(path)
                if removed is None:
                    if path.stat().st_mtime >= cutoff:
                        continue
                    path.unlink(missing_ok=True)
                elif not removed:
                    continue
                # Its load cache is kept under the cache home rather than beside it (w5/175).
                relocated = _sidecar_of(path)
                if relocated is not None and relocated.parent != directory:
                    relocated.unlink(missing_ok=True)
            elif path.stat().st_mtime < cutoff:
                path.unlink(missing_ok=True)
        except (OSError, ImportError):
            continue


def _lock_key(file: Path) -> str:
    """One key per file, however the path that names it is spelled.

    The resolved path string was not enough: macOS's default volumes are
    case- and normalization-insensitive, `resolve()` keeps the caller's
    spelling and `normcase` is the identity there, so `~/Books/main.bean` and
    `~/books/main.bean` took different locks on one file and concurrent adds
    could lose an entry (w1/075). The directory is identified by device and
    inode, which every spelling shares; the name is case-folded and
    normalized, which at worst makes two distinct files on a case-sensitive
    volume share a lock — slower, never unsafe. The file itself is not keyed
    by inode: every atomic replace gives it a new one, and a destination may
    not exist yet.
    """
    resolved = file.resolve()
    try:
        parent = resolved.parent.stat()
    except OSError:
        identity = os.path.normcase(str(resolved))
    else:
        name = unicodedata.normalize("NFD", resolved.name).casefold()
        identity = f"{parent.st_dev}:{parent.st_ino}/{name}"
    return hashlib.sha256(identity.encode()).hexdigest()


#: Descriptors a write needs besides its locks: the standard streams, the
#: file being read, its staging copy, a directory listing, lazy imports.
DESCRIPTOR_HEADROOM = 64


def descriptors_allow(locks: int) -> bool:
    """Whether `locks` lock files can be open at once, raising the soft limit when that is all it takes.

    macOS starts a process with a soft limit of 256 descriptors, well under
    what a directory of ledger files can ask for, and a hard limit far above.
    """
    if sys.platform == "win32":
        return True
    import resource

    needed = locks + DESCRIPTOR_HEADROOM
    soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
    if soft == resource.RLIM_INFINITY or needed <= soft:
        return True
    if hard != resource.RLIM_INFINITY and needed > hard:
        return False
    try:
        resource.setrlimit(resource.RLIMIT_NOFILE, (needed, hard))
    except (OSError, ValueError):
        # An "unlimited" hard limit is still capped by the kernel's per-process maximum.
        return False
    return True


@contextmanager
def lock_files(files: Iterable[Path], *, deciding: bool = False) -> Iterator[None]:
    """Lock every file, each once, in one global order so writers queue instead of deadlocking.

    The cache locks only serialize writers that share a cache directory. Two
    OS users, containers or sandboxes on one ledger each have their own, so
    each file's directory is locked as well — after every cache lock, so a
    writer holding a directory never waits on a cache lock (w5/181).
    """
    files = list(files)
    with ExitStack() as stack:
        for file in lock_order(files):
            stack.enter_context(lock_file(file, deciding=deciding))
        stack.enter_context(lock_directories(files))
        yield


#: Times `locked_graph` re-probes a graph whose membership changed mid-locking.
_GRAPH_LOCK_ATTEMPTS = 3


@contextmanager
def locked_graph(file: Path, target: Path, *, deciding: bool = False) -> Iterator[LedgerSnapshot]:
    """Hold every lock a write's snapshot needs, taken before the snapshot is read for the write.

    `lock_files` covers only the files named, so a snapshot read under it
    still races a `bea` write to an include in another directory, whose
    commit then trips `verify` with exit 4 (w5/718). Probe the graph first,
    lock root, target, and every file it holds in one global-ordered pass,
    and re-read under the locks: a membership change in between releases
    everything and retries, so locks are never stacked out of order and
    writers queue instead of deadlocking. Must be outermost — a caller
    already holding locks widened before deciding.

    Whatever committed in the probe window is absorbed into the re-read:
    under the locks no `bea` writer can commit, so the yielded snapshot is
    ordered after it. An edit that takes no lock (an editor, a script) is
    still caught by the final compare-before-replace check.
    """
    probe = LedgerSnapshot.capture(file)
    files = [file, target, *probe.contents]
    if not descriptors_allow(2 * len(lock_order(files))):
        # More files than descriptors to hold open: serialize on root and
        # target as before; a raced include still refuses with exit 4.
        with lock_files([file, target], deciding=deciding):
            yield probe
        return
    with ExitStack() as stack:
        for _ in range(_GRAPH_LOCK_ATTEMPTS):
            probe = LedgerSnapshot.capture(file)
            stack.enter_context(lock_files([file, target, *probe.contents], deciding=deciding))
            fresh = LedgerSnapshot.capture(file)
            if set(fresh.contents) <= set(probe.contents):
                break
            # A file joined the graph in the probe window, unlocked: release
            # everything and retry with the new graph. The stack is reusable
            # after close, and the with-block closes it again harmlessly.
            stack.close()
        else:
            raise ConflictError("The ledger changed while taking the write locks. Nothing was written; retry.")
        yield fresh


@contextmanager
def lock_directories(files: Iterable[Path]) -> Iterator[None]:
    """Lock the directory of every file, each once; taken only after every `lock_file`."""
    with ExitStack() as stack:
        for directory in _directory_order(files):
            stack.enter_context(_lock_directory(directory))
        yield


def _directory_order(files: Iterable[Path]) -> list[Path]:
    """One path per directory holding a file, in the global order every writer locks them.

    Keyed by device and inode: a second descriptor on a directory this process
    already locked would wait on itself.
    """
    keyed: dict[tuple[int, int], Path] = {}
    for file in files:
        directory = file.resolve().parent
        try:
            status = directory.stat()
        except OSError:
            continue
        keyed.setdefault((status.st_dev, status.st_ino), directory)
    return [keyed[key] for key in sorted(keyed)]


@contextmanager
def _lock_directory(directory: Path) -> Iterator[None]:
    """Hold an advisory lock on the directory itself, which every cache shares and adds no file to.

    Best effort: Windows cannot open a directory to lock it, and a directory
    this user may not read or a filesystem without `flock` leaves the cache
    lock and the compare-before-replace check, as before.
    """
    if sys.platform == "win32":
        yield
        return
    import fcntl

    try:
        fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    except OSError:
        yield
        return
    try:
        status = os.fstat(fd)
        key = (status.st_dev, status.st_ino)
        if key in _HELD_DIRECTORIES:
            # Kept, like a lock file this process already holds: `append` asks again (w5/183).
            yield
            return
        wait = _LockWait(directory)
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                wait.pause()
                continue
            except OSError:
                pass
            break
        _HELD_DIRECTORIES.add(key)
        try:
            yield
        finally:
            _HELD_DIRECTORIES.discard(key)
    finally:
        # Closing the descriptor releases the lock.
        os.close(fd)


def lock_order(files: Iterable[Path]) -> list[Path]:
    """One file per lock, in the global order every writer takes them."""
    keyed = {_lock_key(file): file for file in files}
    return [keyed[key] for key in sorted(keyed)]


_HELD_LOCKS: set[str] = set()
_HELD_DIRECTORIES: set[tuple[int, int]] = set()
# Appends this process committed; a deciding lock compares it to learn whether anything was written.
_COMMITS = [0]


def _open_lock(path: Path) -> tuple[int, bool]:
    """The lock file's descriptor, and whether this call created the file."""
    try:
        return os.open(path, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o600), True
    except FileExistsError:
        return os.open(path, os.O_RDWR | os.O_CREAT, 0o600), False


def _not_a_lock_file(mode: int) -> str | None:
    """What sits at a lock path instead of a regular file, or None when it is one."""
    if stat.S_ISREG(mode):
        return None
    if stat.S_ISDIR(mode):
        return "a directory"
    if stat.S_ISFIFO(mode):
        return "a named pipe"
    if stat.S_ISSOCK(mode):
        return "a socket"
    if stat.S_ISCHR(mode) or stat.S_ISBLK(mode):
        return "a device"
    return "something other than a file"


def _lock_obstructed(path: Path, what: str) -> str:
    """The refusal for a lock path something else occupies (w5/593).

    Not replaced: an entry removed on a stale look could be the lock file
    another writer has just created and holds.
    """
    return f"Cannot take the write lock: {path} is {what}, not a lock file. Remove it, then retry. Nothing was written."


#: How long a writer queues behind another `bea` write before it gives up, and
#: the variable that overrides it. Long enough for a large import to finish.
LOCK_TIMEOUT_SECONDS = Decimal(60)
LOCK_TIMEOUT_VARIABLE = "BEA_LOCK_TIMEOUT"
_LOCK_NOTICE_SECONDS = 1.0
_LOCK_POLL_SECONDS = 0.05


def _lock_timeout() -> Decimal:
    raw = os.environ.get(LOCK_TIMEOUT_VARIABLE, "").strip()
    if not raw:
        return LOCK_TIMEOUT_SECONDS
    try:
        seconds = Decimal(raw)
    except InvalidOperation:
        seconds = Decimal(-1)
    if not seconds.is_finite() or seconds < 0:
        raise UsageError(
            f"{LOCK_TIMEOUT_VARIABLE} must be a number of seconds, zero or more, not {single_line(raw)!r}. "
            "Correct it or unset it. Nothing was written."
        )
    return seconds


class _LockWait:
    """One writer's wait for a lock another `bea` write holds: a notice, then a limit.

    Polled rather than blocking: a holder that never finishes (a hung plugin,
    a stalled filesystem) must not hang every later writer behind it without a
    word (w5/182).
    """

    def __init__(self, target: Path) -> None:
        self._target = single_line(str(target))
        self._timeout = _lock_timeout()
        self._started = time.monotonic()
        self._announced = False

    def pause(self) -> None:
        """After a refused attempt: sleep before the next one, or give up."""
        waited = time.monotonic() - self._started
        if self._timeout <= waited:
            raise ConflictError(
                f"Timed out after {self._timeout:g} seconds waiting for another bea write to release "
                f"{self._target}. Nothing was written. Retry once that write has finished, or set "
                f"{LOCK_TIMEOUT_VARIABLE} to a number of seconds to wait longer."
            )
        if not self._announced and waited >= _LOCK_NOTICE_SECONDS:
            self._announced = True
            notice(f"Waiting up to {self._timeout:g} seconds for another bea write on {self._target} ...")
        time.sleep(_LOCK_POLL_SECONDS)


@contextmanager
def lock_file(file: Path, *, deciding: bool = False) -> Iterator[None]:
    """Serialize CLI writers across atomic replacements of the ledger inode.

    The cached lock stays in place after a write, so waiting writers keep
    coordinating through the same file.

    A command that reads the ledger to decide what to write takes the lock
    before that read (`deciding`) and keeps it through `append`, which asks
    for it again; a second `flock` on a new descriptor would wait on this
    process forever, so a lock this process already holds is simply kept
    (w5/183). Such a command may decide to write nothing — a duplicate, a
    refusal — and must then leave nothing behind either, so it removes a lock
    file it created itself, while still holding it. That is why every locker
    checks, once it holds the lock, that the path still names the file it
    locked, and opens it again otherwise: a writer that queued on a removed
    file must not run beside one that locked its replacement.
    """
    directory = cache_dir() / "locks"
    key = _lock_key(file)
    if key in _HELD_LOCKS:
        yield
        return
    path = directory / f"{key}.lock"
    created = False
    wait = _LockWait(file)
    with ExitStack() as stack:
        while True:
            try:
                directory.mkdir(mode=0o700, parents=True, exist_ok=True)
                fd, made = _open_lock(path)
            except OSError as exc:
                if exc.errno == errno.EROFS:
                    # A read-only cache home (`docker run --read-only`), where
                    # neither chmod nor removing the lock file can work (w1/532).
                    raise AuthError(
                        f"Cannot take the write lock: the lock directory {directory} is on a read-only file "
                        "system. Set XDG_CACHE_HOME to a directory on a writable disk, or remount the volume "
                        "read-write, then retry. Nothing was written."
                    ) from exc
                try:
                    found: int | None = os.stat(path).st_mode
                except OSError:
                    found = None
                in_the_way = None if found is None else _not_a_lock_file(found)
                if in_the_way is not None:
                    raise AuthError(_lock_obstructed(path, in_the_way)) from exc
                if found is not None:
                    # The lock file is there and will not open — mode 000, or
                    # root's after a `sudo bea` — which the directory message
                    # blamed on a directory that was fine (w5/820).
                    raise AuthError(
                        f"Cannot take the write lock: the lock file {path} cannot be opened "
                        f"({exc.strerror or exc}). Remove it, then retry. Nothing was written."
                    ) from exc
                # The filesystem refusing, not a broken ledger: exit 3 like the staging
                # refusal below, whether the cache is read-only or a file is in the way.
                raise AuthError(
                    f"Cannot take the write lock: the lock directory {directory} cannot be created or is not "
                    f"writable ({exc.strerror or exc}). Make it a writable directory or set XDG_CACHE_HOME to one "
                    "before retrying. Nothing was written."
                ) from exc
            created = created or made
            # A FIFO opens, then failed as `UnsupportedOperation: File or stream
            # is not seekable` (exit 1), naming nothing and leaking the descriptor (w5/593).
            in_the_way = _not_a_lock_file(os.fstat(fd).st_mode)
            if in_the_way is not None:
                os.close(fd)
                raise AuthError(_lock_obstructed(path, in_the_way))
            stream = os.fdopen(fd, "r+b")
            if sys.platform == "win32":
                import msvcrt

                if not os.fstat(stream.fileno()).st_size:
                    stream.write(b"\0")
                    stream.flush()
            else:
                import fcntl
            while True:
                try:
                    if sys.platform == "win32":
                        stream.seek(0)
                        msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                    else:
                        fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except OSError as exc:
                    if sys.platform != "win32" and not isinstance(exc, BlockingIOError):
                        stream.close()
                        raise
                try:
                    wait.pause()
                except BaseException:
                    stream.close()
                    raise
            try:
                current = os.path.samestat(os.fstat(stream.fileno()), os.stat(path))
            except OSError:
                current = False
            if current:
                stack.enter_context(stream)
                break
            stream.close()
        _HELD_LOCKS.add(key)
        commits = _COMMITS[0]
        try:
            yield
        finally:
            _HELD_LOCKS.discard(key)
            if deciding and created and _COMMITS[0] == commits:
                try:
                    os.unlink(path)
                except OSError:
                    pass
            if sys.platform == "win32":
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


#: `flock` failures that mean locks do not exist here, not that locking failed.
_NO_FLOCK = frozenset(code for name in ("ENOTSUP", "EOPNOTSUPP", "ENOSYS") if (code := getattr(errno, name, None)))


def _hold_candidate(fd: int) -> None:
    """Lock a staged candidate for its lifetime, so the sweep can tell it from an orphan.

    The descriptor stays open (and locked) until the candidate is discarded;
    a killed writer's copies release their locks with its death. Windows
    needs no call: the open descriptor itself blocks deletion, which is the
    sweep's liveness check there. Where `flock` does not exist the candidate
    stays unlocked and the sweep keeps the age rule for it, as before.
    """
    if sys.platform == "win32":
        return
    import fcntl

    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
    except OSError as exc:
        if exc.errno not in _NO_FLOCK:
            raise


def _remove_abandoned_candidate(path: Path) -> bool | None:
    """Unlink a candidate no live write can still own.

    True when it unlinked one (or found it already gone); False when the
    candidate is locked or open and stays; None where liveness cannot be
    told (POSIX without `flock`), in which case the caller keeps the age
    rule.
    """
    if sys.platform == "win32":
        # No handle API: deletion itself is the liveness check — it fails
        # while the writer's descriptor is open.
        try:
            path.unlink()
        except FileNotFoundError:
            return True
        except OSError:
            return False
        return True
    import fcntl

    try:
        fd = os.open(path, os.O_RDONLY)
    except OSError:
        return False
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return False
        except OSError:
            return None
        try:
            same = os.path.samestat(os.fstat(fd), path.stat())
        except OSError:
            return False
        if not same:
            return False
        try:
            os.unlink(path)
        except FileNotFoundError:
            return True
        except OSError:
            return False
        return True
    finally:
        os.close(fd)


class _RenameDenied(Exception):
    """Renaming is forbidden here (a directory that denies deletion)."""


def _publish_candidate(scratch: Path, candidate: Path, file: Path) -> bool:
    """Give a filled, locked scratch file its sweepable name.

    A rename, not a replace: the destination must not exist, so on systems
    where renaming refuses an existing name a token collision retries
    instead of clobbering. False asks the caller to retry with fresh names.
    """
    try:
        os.rename(scratch, candidate)
    except FileExistsError:
        return False
    except PermissionError:
        raise _RenameDenied from None
    except OSError as exc:
        raise _stage_failed(file, exc) from exc
    return True


def _fill_candidate(fd: int, content: str, file: Path) -> None:
    """Write and sync candidate content through a duplicate descriptor."""
    try:
        # Binary over a duplicate: text mode would translate newlines on
        # Windows, turning CRLF into CRCRLF, and the original stays open for
        # the candidate's lifetime.
        with os.fdopen(os.dup(fd), "wb") as stream:
            stream.write(content.encode("utf-8"))
            stream.flush()
            os.fsync(stream.fileno())
    except OSError as exc:
        raise _stage_failed(file, exc) from exc


@contextmanager
def candidate_file(file: Path, content: str, *, mode: int = 0o600, _direct: bool = False) -> Iterator[Path]:
    """Stage beside the original, privately unless an export requests a mode.

    Exclusive creation lets the OS apply the umask without changing the
    process-wide mask, which would also affect other threads' file writes.

    The sweepable name appears only when the file is complete and held for
    its lifetime: the copy is filled under a scratch name first and then
    renamed, so the sweep never sees a candidate no lock yet protects, and a
    killed writer's copies are recognizable at once (w5/719). Where renaming
    is forbidden the candidate is created in place instead, and the sweep
    may catch it between creation and locking — the existence check turns
    that into a retryable failure rather than a confusing one.
    """
    while True:
        scratch = file.parent / f".bea-{secrets.token_hex(8)}.staging"
        candidate = file.parent / f".bea-{secrets.token_hex(8)}.tmp"
        # Registered before it exists, so a termination signal at any point
        # from creation on removes it at once — even while a parse it cannot
        # interrupt is still running (w1/074).
        with stopping.staged(scratch):
            try:
                fd = os.open(candidate if _direct else scratch, os.O_RDWR | os.O_CREAT | os.O_EXCL, mode)
            except FileExistsError:
                continue
            except PermissionError as exc:
                # A raw Errno 13 read as a validation failure (w1/073); this is
                # the filesystem refusing, which callers treat as exit 3.
                raise AuthError(
                    f"Cannot stage a copy of {file.name} in {file.parent}: the directory is not writable. "
                    "bea validates a write on a staged copy beside each changed file; make the directory "
                    "writable before retrying. Nothing was written."
                ) from exc
            except OSError as exc:
                raise _stage_failed(file, exc) from exc
            fallback = False
            try:
                _fill_candidate(fd, content, file)
                if _direct:
                    try:
                        _hold_candidate(fd)
                    except OSError as exc:
                        raise _stage_failed(file, exc) from exc
                    if not candidate.exists():
                        raise _stage_failed(file, FileNotFoundError("removed by a concurrent sweep"))
                elif sys.platform == "win32":
                    # An open handle blocks renaming there, so the descriptor
                    # is closed and reopened around it; the sweep deletes,
                    # which an open handle blocks, so no flock call is needed.
                    # A sweep winning the nanosecond gap fails the reopen,
                    # which surfaces as a retryable staging failure.
                    os.close(fd)
                    try:
                        if not _publish_candidate(scratch, candidate, file):
                            continue
                    except _RenameDenied:
                        fallback = True
                    else:
                        try:
                            fd = os.open(candidate, os.O_RDWR)
                        except OSError as exc:
                            raise _stage_failed(file, exc) from exc
                else:
                    try:
                        _hold_candidate(fd)
                    except OSError as exc:
                        raise _stage_failed(file, exc) from exc
                    if candidate.exists():
                        # A 64-bit token collision; the finally below cleans the scratch.
                        continue
                    try:
                        if not _publish_candidate(scratch, candidate, file):
                            continue
                    except _RenameDenied:
                        fallback = True
                if not fallback:
                    sidecar: Path | None = None
                    try:
                        # The sidecar's name may import Beancount, so it is registered second.
                        sidecar = _sidecar_of(candidate)
                        with stopping.staged(candidate, fd):
                            with stopping.staged(sidecar) if sidecar else nullcontext():
                                yield candidate
                    finally:
                        if sidecar:
                            # In an unreachable load-cache directory there is no
                            # sidecar to remove; the load ran uncached (w5/312).
                            with suppress(OSError):
                                sidecar.unlink(missing_ok=True)
            finally:
                # Closed first: Windows cannot remove a file with an open handle.
                if not stopping.take_released(candidate):
                    with suppress(OSError):
                        os.close(fd)
                _discard_candidate(candidate)
                _discard_candidate(scratch)
            if fallback:
                # Directories that deny deletion forbid renaming: create the
                # candidate in place instead, once — the direct call never
                # falls back again (w5/719).
                with candidate_file(file, content, mode=mode, _direct=True) as placed:
                    yield placed
            return


def _stage_failed(file: Path, exc: OSError) -> EngineError:
    """A staged copy the filesystem would not take (a full disk, a size limit), in bea's words.

    Only a permission refusal had a sentence: the rest surfaced as `OSError:
    [Errno 27] File too large`, with nothing saying the file was untouched (w5/410).
    A read-only file system is the filesystem refusing, not a full disk: it
    exits 3 with the same sentence `require_writable` gives (w1/529).
    """
    if exc.errno == errno.EROFS:
        return read_only_refusal(file)
    return StagingFailed(
        f"Cannot write a staged copy of {file.name} in {file.parent} "
        f"({exc.strerror or type(exc).__name__}); nothing was written."
    )


def on_read_only_file_system(path: Path) -> bool:
    """Whether `path` is on a volume mounted read-only: a `:ro` container mount, a mounted backup or image.

    Its mode bits still say writable, and no chmod can change that, so it is
    told apart before the mode check. Windows has no `statvfs`.
    """
    if not hasattr(os, "statvfs"):
        return False
    try:
        return bool(os.statvfs(path).f_flag & os.ST_RDONLY)
    except OSError:
        return False


def read_only_refusal(file: Path) -> AuthError:
    """The one refusal for a write to a read-only file system, from the pre-check or the staged copy (w1/529).

    `add` and `update transaction` told the user to change permissions, which
    a read-only mount refuses too, while the batch writes and `format -i`
    called it a failed staged copy with the validation exit status.
    """
    return AuthError(
        f"Cannot write {file}: it is on a read-only file system. Nothing was written; use a writable disk "
        "or remount the volume read-write, then retry."
    )


#: What `link` answers on a filesystem without hard links: macOS's exFAT and
#: FAT say ENOTSUP, Linux's vfat EPERM.
_NO_HARD_LINKS = frozenset(
    code
    for name in ("ENOTSUP", "EOPNOTSUPP", "EPERM", "EXDEV", "ENOSYS", "EMLINK")
    if (code := getattr(errno, name, None))
)


def release_candidate(candidate: Path) -> None:
    """Let go of the candidate's open handle before renaming it into place.

    The commit installs the staged copy by `os.replace`, a rename, and Windows
    refuses to rename a file that has an open handle: every write into an
    existing ledger there ended "the filesystem refused to replace" the file,
    with nothing written, though the directory and the ledger were writable. A
    new file is installed by hard link, which an open handle does not block.
    Elsewhere the descriptor stays open, and its lock keeps marking the copy live.
    """
    if sys.platform == "win32":
        stopping.release_handle(candidate)


def claim_new_file(candidate: Path, target: Path) -> None:
    """Give a validated candidate the name `target`, which must not exist yet.

    A hard link claims the name atomically and refuses an existing file. FAT
    and exFAT, the filesystems of USB sticks and SD cards, have no hard links,
    so `bea init` and every write into a new file failed there with a raw
    `OSError: [Errno 45]` naming the staging file (w5/605). There the name is
    claimed by exclusive creation instead, and the candidate replaces that
    empty placeholder. `FileExistsError` and `PermissionError` reach the
    caller as they are; anything else is said in bea's words.
    """
    try:
        with stopping.committing():
            os.link(candidate, target)
        return
    except FileExistsError:
        raise
    except OSError as exc:
        if exc.errno not in _NO_HARD_LINKS:
            raise LedgerError(_create_failed(target, exc)) from exc
    # Inside the commit section, so no stop can leave the empty placeholder behind.
    placeholder: os.stat_result | None = None
    try:
        with stopping.committing():
            fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            try:
                placeholder = os.fstat(fd)
            finally:
                os.close(fd)
            release_candidate(candidate)
            os.replace(candidate, target)
    except BaseException as exc:
        # Only the empty placeholder this call made is removed, never a file
        # that took its place.
        if placeholder is not None:
            with suppress(OSError):
                if os.path.samestat(placeholder, os.stat(target)):
                    os.unlink(target)
        if isinstance(exc, OSError) and not isinstance(exc, (FileExistsError, PermissionError)):
            raise LedgerError(_create_failed(target, exc)) from exc
        raise


def _create_failed(target: Path, exc: OSError) -> str:
    return f"Cannot create {target} ({exc.strerror or type(exc).__name__}); nothing was written."


def _discard_candidate(candidate: Path) -> None:
    """Remove a staged copy, even one carrying the ledger's own deny-delete ACL.

    `keep_file_metadata` gives the copy the ledger's ACL before the rename, so
    when that ACL is what refused the rename it refuses this unlink too
    (w5/257): the copy stayed behind and its `Errno 13` replaced the refusal
    being reported. The copy is bea's own, so its ACL and flags are dropped
    and the unlink retried; a cleanup that still fails never masks the error
    that is already on its way out.

    A new file is installed by hard-linking the copy, so from then on the
    copy's name is a second name for the ledger itself, and an ACL the
    directory made both inherit must stay: only a copy nothing else links to
    is still bea's own to strip.
    """
    try:
        candidate.unlink(missing_ok=True)
        return
    except OSError:
        pass
    try:
        if candidate.lstat().st_nlink != 1:
            return
    except OSError:
        return
    if sys.platform == "darwin":
        _clear_acl_darwin(candidate)
    if hasattr(os, "chflags"):
        with suppress(OSError):
            os.chflags(candidate, 0)
    with suppress(OSError):
        candidate.unlink(missing_ok=True)


# How to date and reconcile an assertion being written, so not advice for one
# a write merely finds failing in books that were already broken (w5/396).
_BALANCE_DATE_HINT = (
    "Balance assertions run at the start of the day, before that day's transactions. "
    "For a statement closing balance, use the following day's date. "
    "Review missing or duplicate transactions and record known fees as transactions before adjusting."
)


def book_units(entries: list[Any], account: str, currency: str, date: datetime.date) -> Decimal:
    """Units of `currency` in `account` and its children when a `date` assertion runs.

    Assertions run at the start of the day, so only earlier postings count —
    including the padding Beancount already inserted for earlier pads.
    """
    from beancount.core.data import Transaction

    prefix = f"{account}:"
    total: Decimal | None = None
    for entry in entries:
        if not isinstance(entry, Transaction) or entry.date >= date:
            continue
        for posting in entry.postings:
            if (
                (posting.account == account or posting.account.startswith(prefix))
                and posting.units is not None
                and posting.units.currency == currency
                and posting.units.number is not None
            ):
                number = posting.units.number
                # The first amount as booked: `0 + x` rounded a 29-digit token
                # receipt before the return that leaves its residue (w5/1075).
                if total is None or not total:
                    total = number
                elif number:
                    total += number
    return total if total is not None else Decimal(0)


def credit_root(account: str, options: dict[str, Any]) -> str | None:
    """The root of a credit-normal account (liabilities, equity, income), whose balances are negative, or None."""
    from bea_engine.ledger.text import ledger_roots

    root = account.split(":", 1)[0]
    return root if root in ledger_roots(options)[1:4] else None


def negated_credit_hint(
    account: str, number: Decimal, held: Decimal, currency: str, options: dict[str, Any]
) -> str | None:
    """The sign hint for a credit-normal account asserted at exactly its balance negated, or None.

    A card statement prints the balance owed as positive, and Beancount holds
    it negative: `77.04 USD` against a book of `-77.04 USD` failed with advice
    about missing transactions, and with `--pad-from` was padded by 154.08 USD
    with exit 0 (w5/611). A positive balance is no debt: an overpaid card's
    site prints its 500.00 of credit as -500.00 (w1/713).
    """
    root = credit_root(account, options)
    if root is None or held == 0 or number != -held:
        return None
    if held > 0:
        from bea_engine.ledger.text import ledger_roots

        if root == ledger_roots(options)[1]:
            why = "it is in credit, and a credit balance is positive in Beancount"
        else:
            why = f"{root} balances are normally negative in Beancount, and this one is positive"
        return f"{account} holds {held:f} {currency}: {why}. Did you mean {held:f} {currency}?"
    return (
        f"{account} holds {held:f} {currency}: {root} balances are negative in Beancount, so a statement's "
        f"{abs(held):f} owed is {held:f} {currency}. Did you mean {held:f} {currency}?"
    )


def unsigned_credit_note(
    account: str,
    number: Decimal,
    held: Decimal,
    currency: str,
    tolerance: Decimal | None,
    options: dict[str, Any],
    *,
    empty_equity: bool = False,
) -> str | None:
    """How an amount owed is asserted, for a positive figure on an account that holds no credit; or None.

    A statement of `520.00 USD` on a card the books hold at -500.00 is not the
    balance negated, so `negated_credit_hint` stays silent, and the pad that
    made up the difference counted the debt toward net worth with no word
    (w1/713). A liability or income account in credit already can stay there,
    and equity swings either way: `empty_equity` notes only equity that holds
    nothing, as a written pad always has (w5/827).
    """
    from bea_engine.ledger.text import ledger_roots

    root = credit_root(account, options)
    if root is None or number <= 0 or held > 0:
        return None
    if root == ledger_roots(options)[2] and not (empty_equity and held == 0):
        return None
    within = f" ~ {tolerance:f}" if tolerance is not None else ""
    return (
        f"{root} balances are negative in Beancount, so an amount owed of {number:f}{within} {currency} is asserted "
        f"as {number.copy_negate():f}{within} {currency}"
    )


# A currency worth more than this many dollars, euros, pounds or francs is none: `AMD {162.50 USD}` is the share,
# not the Armenian dram, which has the same code (w1/766).
_DEAREST_CURRENCY = Decimal(5)
_HARD_CURRENCIES = frozenset({"CHF", "EUR", "GBP", "USD"})
#: As many holdings, or commands about them, as one message lists.
_LISTED_HOLDINGS = 5


@dataclass(frozen=True)
class HeldUnits:
    """The units of one commodity in one account, and how many an assertion there counts: its sub-accounts' too."""

    account: str
    commodity: str
    units: Decimal
    counted: Decimal


@dataclass(frozen=True)
class HoldingsBeside:
    """What an account holds beside the currency a balance asserts, which that assertion does not count (w1/766)."""

    balance: Any
    #: The day whose start the units are held at: the assertion's, or the next where its own postings reach the figure.
    day: datetime.date
    held: tuple[HeldUnits, ...]
    #: Whether the account had a posting in the asserted currency before, as an ordinary brokerage account has.
    cash_before: bool
    #: How the asserted figure is what the units are worth, or None when it is another figure.
    worth: str | None
    #: What the account would be worth with the figure as cash beside the units, when `worth` is set.
    doubled: str
    #: The price the figure gives, where the ledger has none for the statement's day, the one before `day`.
    price: Decimal | None

    @property
    def asserted(self) -> str:
        within = f" ~ {self.balance.tolerance:f}" if self.balance.tolerance is not None else ""
        return f"{self.balance.amount.number:f}{within} {self.balance.amount.currency}"

    @property
    def listed(self) -> str:
        """`20.500 VFIFX`, or `10 VFIFX in Assets:401k:PreTax, 5 VFIFX in Assets:401k:Roth`."""
        shown = ", ".join(
            f"{one.units:f} {one.commodity}" + ("" if one.account == self.balance.account else f" in {one.account}")
            for one in self.held[:_LISTED_HOLDINGS]
        )
        more = len(self.held) - _LISTED_HOLDINGS
        return f"{shown} and {more} more" if more > 0 else shown

    @property
    def why(self) -> str:
        """What the account holds, and that the asserted figure counts none of it."""
        account, currency, date = self.balance.account, self.balance.amount.currency, self.balance.date
        ended = f" at the end of {date}" if self.day != date else ""
        beside = f", {self.worth}" if self.worth is not None else f" and held no {currency} before {date}"
        return (
            f"{account} holds {self.listed}{ended}{beside}. A balance assertion in {currency} counts only the "
            f"{currency} held as cash, not what those units are worth."
        )

    def balances(self) -> list[Any]:
        """The assertions that the books meet: the units of each commodity in each account that holds it."""
        amount = self.balance.amount
        return [
            self.balance._replace(
                date=self.day,
                account=one.account,
                amount=amount._replace(number=one.counted, currency=one.commodity),
                tolerance=None,
            )
            for one in self.held
        ]

    def directives(self) -> str:
        """The assertions as an importer returns them."""
        lines = [
            f"`{one.date} balance {one.account} {one.amount.number:f} {one.amount.currency}`"
            for one in self.balances()[:_LISTED_HOLDINGS]
        ]
        more = len(self.held) - _LISTED_HOLDINGS
        return ", ".join(lines) + (f" and {more} more" if more > 0 else "")

    def commands(self, bea: str, into: str | None) -> list[str]:
        """The `bea add balance` commands that assert the units, then the `bea add price` that the figure gives."""

        def added(kind: str, day: datetime.date, option: str, subject: str, amount: str) -> str:
            target = ["--into", into] if into else []
            command = ["add", kind, "--date", day.isoformat(), option, subject, "--amount", amount, *target]
            return f"{bea} {shlex.join(command)}"

        lines = [
            added("balance", one.date, "-a", one.account, f"{one.amount.number:f} {one.amount.currency}")
            for one in self.balances()[:_LISTED_HOLDINGS]
        ]
        if (more := len(self.held) - _LISTED_HOLDINGS) > 0:
            listing = shlex.join(["balance", self.balance.account, "--conversion", "units"])
            lines.append(f"and the same for the other {more}, which {bea} {listing} lists")
        if self.price is not None:
            day, commodity = self.day - datetime.timedelta(days=1), self.held[0].commodity
            currency = self.balance.amount.currency
            lines.append(
                f"The ledger has no {commodity} price in {currency} on {day}. If the statement's value that day is "
                f"{self.asserted}, record it: " + added("price", day, "-c", commodity, f"{self.price:f} {currency}")
            )
        return lines

    def steps(self, bea: str, into: str | None) -> list[str]:
        """What is held and not counted, then the commands to run instead, one a line."""
        first, *rest = self.commands(bea, into)
        lead = "Assert" if self.worth is not None else f"If the statement says they are worth {self.asserted}, assert"
        return [self.why, f"{lead} the units instead: {first}", *rest]

    def corrected(self, assertion: str) -> list[str]:
        """The same where `assertion` is to be rewritten: one the ledger has, or one beside the units it needs."""
        lead = "Write" if self.worth is not None else f"If the statement says they are worth {self.asserted}, write"
        return [self.why, f"{lead} {self.directives()} in place of {assertion}."]


def _sum_units(lots: Iterable[Any]) -> Decimal:
    # The first amount as booked: `0 + x` rounds one of more than 28 digits (w5/1075).
    numbers: list[Decimal] = [lot.units.number for lot in lots]
    return sum(numbers[1:], numbers[0]) if numbers else Decimal(0)


@dataclass(frozen=True)
class _Held:
    """What an account and those under it hold when `day` starts."""

    day: datetime.date
    #: The lots by account and commodity, money left out.
    units: dict[tuple[str, str], list[Any]]
    #: The lots of other currencies than the asserted one.
    others: list[Any]
    cash: Decimal

    @property
    def lots(self) -> list[Any]:
        return [lot for held in self.units.values() for lot in held]


@dataclass(frozen=True)
class _FigureWorth:
    """How an asserted figure is what units are worth: in words, their worth, and whether any price says so."""

    said: str
    worth: Decimal
    priced: bool


class LedgerHoldings:
    """What the asset accounts of a loaded ledger hold beside the money a balance asserts (w1/766).

    A retirement statement leads with one figure, the account's value, and `bea
    balance` prints the same one. Asserted, it failed as "922.50 too little"
    beside 20.500 shares worth just that, and `--pad-from` put 922.50 USD of
    cash beside them: the account was worth double, exit 0.

    Money is no holding here: an operating currency, an ISO 4217 one, held at a
    cost or not, and units at no cost of a commodity that others are costed
    in. Units with neither a cost nor any price (vacation hours) are left out:
    nothing says what they are worth.

    The entries are read once, however many failing assertions ask.
    """

    def __init__(self, entries: list[Any], options: dict[str, Any]) -> None:
        self._entries, self._options = entries, options
        self._operating = [str(code) for code in options.get("operating_currency") or ()]
        self._legs: dict[str, list[tuple[Any, Any]]] = {}
        self._read = False
        self._costing: set[str] = set()
        self._quoted: set[str] = set()
        self._dear: set[str] = set()
        self._prices: Any = None

    def beside(self, balance: Any) -> HoldingsBeside | None:
        """What `balance`'s account holds that it does not count, or None where that is money alone.

        `worth` is set when the figure is what the units are worth, alone or
        with the account's cash. The statement's day is often the day before
        the assertion, so the price on either is tried, and then the whole at
        cost. Units that the assertion's own day brings count from the next
        day, as `closing_figure` reads a balance.
        """
        from bea_engine.ledger.text import ledger_roots

        account, date, currency = balance.account, balance.date, balance.amount.currency
        if not balance.amount.number or account.split(":", 1)[0] != ledger_roots(self._options)[0]:
            return None
        legs = self._legs_of(account)
        if all(leg.units.currency == currency for _, leg in legs) or self._excludes(account, currency):
            return None
        self._read_rates()
        if not self._money(currency):
            return None
        held = self._held(balance, date)
        before = date if date == datetime.date.min else date - datetime.timedelta(days=1)
        found = self._figure_as_worth(balance, held, [before, date])
        if found is None and date < datetime.date.max and any(entry.date == date for entry, _ in legs):
            ended = self._held(balance, date + datetime.timedelta(days=1))
            found = self._figure_as_worth(balance, ended, [date])
            held = held if found is None else ended
        if not held.units:
            return None
        cash_before = any(leg.units.currency == currency and entry.date < date for entry, leg in legs)
        doubled = "" if found is None else self._to_the_cent(balance, balance.amount.number + found.worth)
        return HoldingsBeside(
            balance=balance,
            day=held.day,
            held=tuple(self._held_units(balance, held)),
            cash_before=cash_before,
            worth=None if found is None else found.said,
            doubled=doubled,
            price=self._figure_price(balance, held, found),
        )

    def _excludes(self, account: str, currency: str) -> bool:
        """Whether the account's `open` leaves `currency` out, which has its own answer (w5/350)."""
        from beancount.core.data import Open

        return any(
            isinstance(entry, Open)
            and entry.account == account
            and bool(entry.currencies)
            and currency not in entry.currencies
            for entry in self._entries
        )

    def _legs_of(self, account: str) -> list[tuple[Any, Any]]:
        """The postings to `account` and under it, each with its transaction."""
        from beancount.core.data import Transaction

        if account not in self._legs:
            prefix = f"{account}:"
            self._legs[account] = [
                (entry, leg)
                for entry in self._entries
                if isinstance(entry, Transaction)
                for leg in entry.postings
                if (leg.account == account or leg.account.startswith(prefix))
                and leg.units is not None
                and isinstance(leg.units.number, Decimal)
            ]
        return self._legs[account]

    def _read_rates(self) -> None:
        """The ledger's prices, and what it uses as money."""
        from beancount.core.data import Price, Transaction
        from beancount.core.position import Cost

        from bea_engine.ledger.prices import settled_bql_price_map

        if self._read:
            return
        self._read = True

        def rated(commodity: str, rate: Any) -> None:
            self._quoted.add(commodity)
            if (
                rate.currency in _HARD_CURRENCIES
                and isinstance(rate.number, Decimal)
                and rate.number > _DEAREST_CURRENCY
            ):
                self._dear.add(commodity)

        for entry in self._entries:
            if isinstance(entry, Price):
                rated(entry.currency, entry.amount)
                self._quoted.add(entry.amount.currency)
            elif isinstance(entry, Transaction):
                for leg in entry.postings:
                    if leg.units is None:
                        continue
                    if isinstance(leg.cost, Cost):
                        self._costing.add(leg.cost.currency)
                        rated(leg.units.currency, leg.cost)
                    if leg.price is not None:
                        rated(leg.units.currency, leg.price)
        self._prices = settled_bql_price_map(self._entries)

    def money(self, code: str) -> bool:
        """Whether a commodity is money in this ledger, and no holding."""
        self._read_rates()
        return self._money(code)

    def _money(self, code: str, *, costed: bool = False) -> bool:
        from bea_engine.csv_mapper import _iso_currencies

        if code in self._operating or (code in _iso_currencies() and code not in self._dear):
            return True
        return not costed and code in self._costing

    def _held(self, balance: Any, day: datetime.date) -> _Held:
        from beancount.core.data import Pad
        from beancount.core.inventory import Inventory
        from beancount.core.position import Cost

        account, date = balance.account, balance.date
        # What a pad dated on the assertion's day inserts is for a later one, not a posting of the day.
        pads = padding_locations(
            entry
            for entry in (self._entries if day > date else ())
            if isinstance(entry, Pad) and entry.date == date and entry.account == account
        )
        found: dict[tuple[str, str], Any] = {}
        for entry, leg in self._legs_of(account):
            if entry.date < day and not is_padding(entry, pads):
                cost = leg.cost if isinstance(leg.cost, Cost) else None
                found.setdefault((leg.account, leg.units.currency), Inventory()).add_amount(leg.units, cost)
        units: dict[tuple[str, str], list[Any]] = {}
        others: list[Any] = []
        cash = Decimal(0)
        for (holder, code), lots in sorted(found.items()):
            costed = any(lot.cost is not None for lot in lots)
            if code == balance.amount.currency:
                cash += _sum_units(lots)
            elif self._money(code, costed=costed):
                others.extend(lots)
            elif (costed or code in self._quoted) and _sum_units(lots):
                units[holder, code] = list(lots)
        return _Held(day, units, others, cash)

    def _held_units(self, balance: Any, held: _Held) -> Iterator[HeldUnits]:
        for (holder, code), lots in held.units.items():
            under = [
                lot
                for (name, other), more in held.units.items()
                if other == code and f"{name}:".startswith(f"{holder}:")
                for lot in more
            ]
            own, counted = (self._asserted_units(balance, _sum_units(which), code) for which in (lots, under))
            yield HeldUnits(holder, code, own, counted)

    def _asserted_units(self, balance: Any, number: Decimal, commodity: str) -> Decimal:
        """`number` as an assertion writes it: at the ledger's precision when a division carried it to 28 digits."""
        from beancount.ops.balance import get_balance_tolerance

        from bea_engine.scoped import _at_ledger_precision, _is_division_artifact

        if not _is_division_artifact(number):
            return number
        rounded: Decimal | None = _at_ledger_precision(number, commodity, self._options.get("dcontext"))
        if rounded is None:
            return number
        near = balance._replace(amount=balance.amount._replace(number=rounded, currency=commodity), tolerance=None)
        within: Decimal = get_balance_tolerance(near, self._options)  # type: ignore[no-untyped-call]
        return rounded if abs(rounded - number) <= within else number

    def _rate(self, base: str, quote: str, at: datetime.date) -> Decimal | None:
        from beancount.core.prices import get_price

        found: Decimal | None = get_price(self._prices, (base, quote), at)[1]  # type: ignore[no-untyped-call]
        return found

    def _value(self, lot: Any, currency: str, at: datetime.date, at_cost: bool) -> tuple[Decimal | None, bool]:
        """What `lot` is worth, or None where the ledger cannot tell, and whether a price of its own says so.

        As the reports value it (`fava.core.conversion`): at the latest price in
        `currency`, else through the lot's cost currency (an operating one, for
        units at no cost), else at cost.
        """
        code, cost = lot.units.currency, lot.cost
        by_cost = at_cost and cost is not None
        if not by_cost and (direct := self._rate(code, currency, at)) is not None:
            return lot.units.number * direct, True
        for via in self._operating if cost is None else [cost.currency]:
            into = self._rate(via, currency, at)
            own = None if by_cost else self._rate(code, via, at)
            if into is not None and (own is not None or cost is not None):
                return lot.units.number * (cost.number if own is None else own) * into, own is not None
        return None, False

    def _total(
        self, lots: Iterable[Any], currency: str, at: datetime.date, at_cost: bool = False
    ) -> tuple[Decimal | None, set[bool]]:
        """What `lots` are worth together, or None where one cannot be valued, and whether prices, costs or both say."""
        worth, by_price = Decimal(0), set[bool]()
        for lot in lots:
            one, by = self._value(lot, currency, at, at_cost)
            if one is None:
                return None, set()
            worth += one
            by_price.add(by)
        return worth, by_price

    @staticmethod
    def _places(currency: str) -> int:
        """The decimals a statement prints `currency` to."""
        from bea_engine.csv_mapper import _ZERO_DECIMAL_CURRENCIES, _iso_currencies

        return 0 if currency in _ZERO_DECIMAL_CURRENCIES else 2 if currency in _iso_currencies() else 8

    def _step(self, balance: Any) -> Decimal:
        """The last digit's worth of a statement's figure: a cent, or less where `balance` is typed finer."""
        return Decimal(1).scaleb(min(_exponent(balance.amount.number), -self._places(balance.amount.currency)))

    def _to_the_cent(self, balance: Any, number: Decimal) -> str:
        with localcontext() as wide:
            wide.prec = 100
            return f"{number.quantize(self._step(balance), rounding=ROUND_HALF_UP):f} {balance.amount.currency}"

    def _figure_as_worth(self, balance: Any, held: _Held, days: list[datetime.date]) -> _FigureWorth | None:
        """How `balance` gives what the `held` units are worth on one of `days`, or at cost; or None."""
        from beancount.ops.balance import get_balance_tolerance

        if not held.units:
            return None
        figure, currency = balance.amount.number, balance.amount.currency
        allowed: Decimal = get_balance_tolerance(balance, self._options)  # type: ignore[no-untyped-call]
        # Each holding is rounded, and their total.
        off = max(allowed, self._step(balance) * (len(held.units) + len(held.others) + 1) / 2)
        for at, at_cost in [*((day, False) for day in days), (days[0], True)]:
            value, by_price = self._total(held.lots, currency, at, at_cost)
            if value is None or abs(value) <= off:
                continue
            basis = "at cost"
            if True in by_price:
                basis = f"at the latest price{'s' if len({code for _, code in held.units}) > 1 else ''}"
                basis += ", or at cost where there is none" if False in by_price else ""
            said = f"worth {self._to_the_cent(balance, value)} {basis}"
            if abs(figure - value) <= off:
                cash = self._to_the_cent(balance, held.cash) if held.cash else f"no {currency}"
                return _FigureWorth(f"{said}, and {cash}", value, True in by_price)
            exchanged, _ = self._total(held.others, currency, at)
            for more in (held.cash, held.cash + (exchanged or 0)):
                if more and abs(figure - value - more) <= off:
                    total = self._to_the_cent(balance, value + more)
                    return _FigureWorth(f"{said}, which makes {total} with its cash", value, True in by_price)
        return None

    def _figure_price(self, balance: Any, held: _Held, found: _FigureWorth | None) -> Decimal | None:
        """The price `balance` gives the one commodity held, where the ledger has none for the statement's day; or None.

        None too where a price made the figure, where lots at different costs
        did (it is their cost then, and no price), and where the figure gives a
        price so far from the last one, or from the cost, that it is no value
        of these units. A fund is priced to the cent or to four decimals. A
        figure to the cent says which price it was for ten units and more, or
        for a thousand; with fewer, any price near it gives the figure too.
        """
        codes, currency = {code for _, code in held.units}, balance.amount.currency
        if len(codes) != 1 or held.others or held.day == datetime.date.min:
            return None
        [code] = codes
        day = held.day - datetime.timedelta(days=1)
        units, last = _sum_units(held.lots), self._rate(code, currency, day)
        costs = {lot.cost and (lot.cost.number, lot.cost.currency) for lot in held.lots}
        near = [last] if last is not None else [cost[0] for cost in costs if cost and cost[1] == currency]
        quoted = any(on == day for on, _ in self._prices.get((code, currency), ()))
        if units <= 0 or not near or quoted or (found is not None and (found.priced or len(costs) != 1)):
            return None
        value = balance.amount.number if found is None else found.worth
        step, places = self._step(balance), self._places(currency)
        for digits in (places, places + 2):
            price: Decimal = (value / units).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP)
            if units.scaleb(-digits) >= step * 10 and abs(price * units - value) <= step / 2:
                return price if min(near) / 2 <= price <= max(near) * 2 else None
        return None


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


def _rewritten_in_place(original_lines: dict[Path, list[bytes]], written: dict[Path, list[bytes]]) -> set[Path]:
    """The files a write rewrites in place (an update): their original lines no longer stand at their start."""
    rewritten = set()
    for path, lines in written.items():
        kept = original_lines.get(path, [])
        if lines[: len(kept)] != kept:
            rewritten.add(path)
    return rewritten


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


def _posts_to(entry: Any | None, *, account: str, commodity: str) -> bool:
    """Whether `entry` has a leg on `account` in `commodity`."""
    return entry is not None and any(
        leg.account == account and getattr(leg.units, "currency", None) == commodity for leg in entry.postings
    )


def _described_change(entry: Any, appended: bool, filenames: dict[Path, Path], pads: frozenset[tuple[Any, Any]]) -> str:
    """A transaction a write adds or rewrites, as a hint names it: a pad's padding, or its location and title.

    Only the padding at one of the load's `pads` is a pad's: a transaction
    flagged `P` was called "the proposed pad of" its first leg (w1/618).
    """
    if is_padding(entry, pads):
        pad = entry.postings
        return f"the proposed pad of {pad[0].account} from {pad[1].account} dated {entry.date}"
    title = "".join(f' "{text}"' for text in (entry.payee, entry.narration) if text)
    kind = "the proposed transaction" if appended else f"the transaction rewritten at {_location(entry, filenames)}"
    return f"{kind}{title} dated {entry.date}"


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


class CandidateRejected(LedgerError):
    """A refused candidate, with the file and line of each error behind the refusal.

    The locations let a batch writer tell which of its appended rows failed
    from the one load it already paid for, instead of reloading per row.
    """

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


def _row_finder(original: bytes, texts: list[str]) -> Callable[[int], str]:
    """Which of `texts`, appended to `original`, holds a line of the result; the spans are read on first use."""
    firsts = cache(lambda: [first for first, _ in appended_spans(original, texts)])
    return lambda line: texts[max(bisect.bisect_right(firsts(), line) - 1, 0)]


def _exit_refusal(exc: PluginExited, filenames: Mapping[Path, Path]) -> CandidateRejected:
    """A candidate whose plugin ended the load, refused as the plugin's raised exception is (w1/526).

    The plugin may exit only on what the write adds, so its lines name the
    files the staged copies stand for, under the headline any other new
    error gets. The ledger as it stands is not loaded again to tell an exit
    the write caused from one it already had: that runs the plugin a second
    time, and neither one is a write `--allow-errors` can pass (w5/674).
    """
    records = []
    for error, line in zip(exc.errors, exc.details, strict=True):
        for staged, original in filenames.items():
            line = line.replace(str(staged), str(original))
        source = getattr(error, "source", None) or {}
        lineno = source.get("lineno")
        records.append(
            _ErrorRecord(
                getattr(error, "message", str(error)),
                line,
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


@dataclass(frozen=True)
class SelfCost:
    """A new posting booked at a cost in its own commodity: `self_rate_tail`'s words for it, and where it is."""

    account: str
    tail: str
    number: int  # 1-based, in the transaction's posting order
    source: Path
    lineno: int


class SelfCostRejected(CandidateRejected):
    """New postings that booked at a cost in their own commodity, which a write refuses (w1/355).

    `self_rate_tail` judges a parsed posting, where `{}`, `{2026-01-10}` and
    `{"lbl"}` name no currency yet. Booking then takes it from the other legs,
    and on a deposit or a card charge that is the units' own: the account
    held a USD lot at 1 USD beside its cash, which `report holdings` listed as
    an investment and no later plain posting reduced. The locations place each
    posting for a batch writer; `refused` lets a single write word it as it
    words the typed `{USD}`.
    """

    def __init__(self, refused: list[SelfCost]) -> None:
        records = [
            _ErrorRecord(
                item.tail, f"Proposed append (not written): {item.account} {item.tail}", item.lineno, [], item.source
            )
            for item in refused
        ]
        super().__init__(
            "A new posting would be held at a cost in its own commodity; nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in refused],
            records=records,
        )
        self.refused = refused


def _booked_self_costs(entries: list[Any], filenames: dict[Path, Path], target: Path, lines: int) -> list[SelfCost]:
    """The postings appended past `target`'s first `lines` lines that booked at a cost in their own commodity."""
    from beancount.core.data import Transaction
    from beancount.core.position import Cost

    from bea_engine import managed_load

    refused: list[SelfCost] = []
    for entry in entries:
        path = Path(entry.meta.get("filename", ""))
        source = filenames.get(path, path)
        line = entry.meta.get("lineno")
        if not isinstance(entry, Transaction) or not isinstance(line, int) or line <= lines:
            continue
        if source.resolve() != target:
            continue
        # Booking may regroup the postings by currency; their lines keep the order they were written in.
        order = sorted({at for posting in entry.postings if isinstance(at := (posting.meta or {}).get("lineno"), int)})
        for posting in entry.postings:
            at = (posting.meta or {}).get("lineno")
            if isinstance(posting.cost, Cost) and isinstance(at, int):
                tail = managed_load.self_rate_tail(posting)
                if tail is not None:
                    refused.append(SelfCost(posting.account, tail, order.index(at) + 1, source, at))
    return refused


@dataclass(frozen=True)
class LateLot:
    """A new posting that opens or adds to a lot dated after its own transaction (w1/549)."""

    account: str
    number: int  # 1-based, in the transaction's posting order
    lot: datetime.date
    date: datetime.date
    adds: bool
    source: Path
    lineno: int

    @property
    def tail(self) -> str:
        """What the posting does wrong, worded to follow the posting's name."""
        return (
            f"{'adds to' if self.adds else 'opens'} a lot dated {self.lot}, after its transaction's date "
            f"{self.date}. A lot's date is the day its units were acquired, so a sale before {self.lot} "
            "would report a negative holding period."
        )

    @property
    def hint(self) -> str:
        """Both ways to write it: the lot without its date, or the transaction on the lot's day."""
        return f"Drop the lot's date so booking dates it {self.date}, or date the transaction {self.lot}."


class LateLotRejected(CandidateRejected):
    """New postings that open or add to a lot dated after their own transaction, which a write refuses (w1/549).

    A lot dated before its entry is a transfer-in that keeps the original
    purchase date; one dated after the entry that buys it cannot happen, so
    it is almost always a mistyped year. Beancount accepts it, and a sale
    before that date then reported a negative holding period, filed under
    "One year or less". The locations place each posting for a batch writer.
    """

    def __init__(self, late: list[LateLot]) -> None:
        records = [
            _ErrorRecord(
                "lot dated after its transaction",
                f"Proposed append (not written): {item.account} {item.tail}",
                item.lineno,
                [item.hint],
                item.source,
            )
            for item in late
        ]
        super().__init__(
            "A new lot would be dated after the transaction that acquires it; nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in late],
            records=records,
        )
        self.late = late


def late_lots(entries: list[Any], filenames: Mapping[Path, Path], target: Path, lines: int) -> list[LateLot]:
    """The postings appended past `target`'s first `lines` lines that open or add to a lot dated after their entry.

    Booking keeps an augmenting posting's own lot date, so one later than
    the entry's is the date as typed. A reduction takes the date of the lot
    it selects, whatever that is, and stays: as Beancount's booking does, a
    posting reduces when its account holds that commodity with the opposite
    sign before it, the transaction's earlier postings included.
    """
    from beancount.core.data import Transaction
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    def own(entry: Any) -> bool:
        line = entry.meta.get("lineno")
        if not isinstance(entry, Transaction) or not isinstance(line, int) or line <= lines:
            return False
        path = Path(entry.meta.get("filename", ""))
        return filenames.get(path, path).resolve() == target

    def lot_date(entry: Any, posting: Any) -> datetime.date | None:
        # The lot date booking kept, when it is later than the entry's own.
        cost = posting.cost
        if isinstance(cost, Cost) and isinstance(cost.date, datetime.date) and cost.date > entry.date:
            return cost.date
        return None

    watched = {
        (posting.account, posting.units.currency)
        for entry in entries
        if own(entry)
        for posting in entry.postings
        if lot_date(entry, posting) is not None
    }
    if not watched:
        return []
    held: dict[tuple[str, str], Inventory] = {}
    late: list[LateLot] = []
    for entry in entries:
        if not isinstance(entry, Transaction):
            continue
        mine = own(entry)
        postings: list[Any] = entry.postings
        # Booking may regroup the postings by currency; their lines keep the order they were written in.
        order = sorted({at for posting in postings if isinstance(at := (posting.meta or {}).get("lineno"), int)})
        for posting in postings:
            units = posting.units
            key = (posting.account, getattr(units, "currency", None))
            if key not in watched or not isinstance(units.number, Decimal):
                continue
            lots = held.setdefault(key, Inventory())
            at = (posting.meta or {}).get("lineno")
            lot = lot_date(entry, posting) if mine else None
            if lot is not None and isinstance(at, int) and not lots.is_reduced_by(units):  # type: ignore[no-untyped-call]
                path = Path(entry.meta.get("filename", ""))
                adds = lots.get((units.currency, posting.cost)) is not None
                late.append(
                    LateLot(posting.account, order.index(at) + 1, lot, entry.date, adds, filenames.get(path, path), at)
                )
            lots.add_position(posting)
    return late


@dataclass(frozen=True)
class CurrencyLessCost:
    """A new posting adding units at a cost that names no currency, which booking found nowhere else (w1/637)."""

    account: str
    number: int  # 1-based, in the transaction's posting order
    cost: Any  # the parsed `CostSpec`: `{250.00}`, `{}` or `{250.00, "lot"}`
    currency: str  # the currency the refusal writes the cost in
    stated: tuple[str, ...]  # the currencies the other postings state
    others: tuple[int, ...]  # the other postings at a cost that names no currency either
    amountless: tuple[str, ...]  # the accounts of the postings left without an amount
    purchase: bool  # no other posting takes the commodity out, so the posting buys it
    source: Path
    lineno: int

    @property
    def why(self) -> str:
        """What is missing, and why the other postings do not give it."""
        if self.others:
            numbers = " and ".join(str(number) for number in self.others)
            if len(self.others) > 1:
                why = f"the costs on postings {numbers} name none either"
            else:
                why = f"the cost on posting {numbers} names none either"
        elif self.stated:
            why = f"the other postings state more than one ({', '.join(self.stated)})"
        else:
            why = "no other posting states one"
            if self.amountless:
                why += f" ({' and '.join(self.amountless)} {'have' if len(self.amountless) > 1 else 'has'} no amount)"
        return f"the cost {_cost_spec_text(self.cost)} has no currency, and {why}"

    @property
    def tail(self) -> str:
        """What is missing and what to write, worded to follow the posting's name and a colon."""
        alone = not self.stated and not self.others
        remedy = f"write '{_cost_spec_text(self.cost, self.currency)}'"
        if not isinstance(self.cost.number_per, Decimal):
            remedy = f"{'a purchase records its cost, so ' if self.purchase else ''}{remedy} with the cost per unit"
        if alone and self.amountless:
            own = "their amounts" if len(self.amountless) > 1 else "its amount"
            remedy += f", or give {' and '.join(self.amountless)} {own}"
        return f"{self.why}: {remedy}."


class CurrencyLessCostRejected(CandidateRejected):
    """New postings whose cost names no currency that booking could take from anywhere, which a write refuses (w1/637).

    A per-unit or empty cost with no currency (`{250.00}`, `{}`) takes the one
    the transaction's other postings state, or the one the account's lots are
    held in. On a first purchase beside a leg left without an amount there is
    neither, and upstream said only "Failed to categorize posting 1". The
    locations place each posting for a batch writer.
    """

    def __init__(self, costs: list[CurrencyLessCost]) -> None:
        records = [
            _ErrorRecord(
                "cost with no currency",
                f"Proposed append (not written): {item.account}: {item.tail}",
                item.lineno,
                [],
                item.source,
            )
            for item in costs
        ]
        super().__init__(
            "A new posting's cost names no currency, and nothing else gives one; nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in costs],
            records=records,
        )
        self.costs = costs


def currency_less_costs(
    entries: list[Any],
    errors: list[Any],
    options: Mapping[str, Any],
    filenames: Mapping[Path, Path],
    target: Path,
    lines: int,
) -> list[CurrencyLessCost]:
    """The postings appended past `target`'s first `lines` lines that add units at a cost booking gave no currency.

    Booking takes a missing cost currency from the transaction's other
    postings, when they state one currency and no other posting needs it, or
    from the lots the account holds, and drops the transaction with "Failed to
    categorize posting N" when neither gives one. Only a posting adding units
    is named here; one that gives them up is `lot_currencies`' to answer.
    """
    from beancount.core.data import Open
    from beancount.core.number import MISSING

    found: list[CurrencyLessCost] = []
    opened: dict[str, list[str]] | None = None
    for entry, number, source in _currency_less_postings(errors, filenames, target, lines):
        postings: list[Any] = list(entry.postings)
        posting = postings[number - 1]
        cost, units = posting.cost, posting.units
        if units.number <= 0:
            continue
        stated: list[str] = []
        others: list[int] = []
        amountless: list[str] = []
        for n, other in enumerate(postings, start=1):
            if n == number:
                continue
            currency = _bucket_currency(other)
            if isinstance(currency, str):
                stated.append(currency)
            elif other.units is MISSING and other.price is None:
                amountless.append(other.account)
            elif other.cost is not None:
                others.append(n)
        if opened is None:
            opened = {entry.account: list(entry.currencies or []) for entry in entries if isinstance(entry, Open)}
        allowed = [opened.get(account) or [] for account in amountless]
        operating = list(options.get("operating_currency") or [])
        suggested = [
            *stated,
            *(currencies[0] for currencies in allowed if len(currencies) == 1),
            *operating,
            "USD",
        ][0]
        purchase = not any(
            other is not posting
            and getattr(other.units, "currency", None) == units.currency
            and isinstance(getattr(other.units, "number", None), Decimal)
            and other.units.number < 0
            for other in postings
        )
        found.append(
            CurrencyLessCost(
                posting.account,
                number,
                cost,
                suggested,
                tuple(dict.fromkeys(stated)),
                tuple(others),
                tuple(amountless),
                purchase,
                source,
                posting.meta["lineno"],
            )
        )
    return found


def _currency_less_postings(
    errors: list[Any], filenames: Mapping[Path, Path], target: Path, lines: int
) -> Iterator[tuple[Any, int, Path]]:
    """Each posting appended past `target`'s first `lines` lines whose cost booking found no currency for.

    It comes as its transaction as written, its 1-based number there and its
    file. A total cost with no currency is refused before it is written.
    """
    from beancount.core.number import MISSING
    from beancount.parser.booking_full import CategorizationError

    for error in errors:
        if not isinstance(error, CategorizationError):
            continue
        meta = error.source or {}
        at = meta.get("lineno")
        path = Path(str(meta.get("filename", "")))
        source = filenames.get(path, path)
        if not isinstance(at, int) or at <= lines or source.resolve() != target:
            continue
        for number, posting in enumerate(error.entry.postings, start=1):
            if (posting.meta or {}).get("lineno") != at:
                continue
            cost: Any = posting.cost
            if (
                cost is not None
                and cost.currency is MISSING
                and not isinstance(cost.number_total, Decimal)
                and isinstance(getattr(posting.units, "number", None), Decimal)
            ):
                yield error.entry, number, source
            break


@dataclass(frozen=True)
class LotCurrency:
    """What to write in one posting of a transaction that reduces lots at a cost naming no currency (w1/698)."""

    account: str
    number: int  # 1-based, in the transaction's posting order
    tail: str  # what is missing and what to write, worded to follow the posting's name and a colon
    also: str  # the same after the transaction's first such posting, worded to follow "In posting N, "
    entry: Any  # the transaction, as written
    source: Path
    lineno: int


class LotCurrencyRejected(CandidateRejected):
    """A refused candidate where new postings reduce lots at a cost whose currency booking found nowhere (w1/698).

    Booking looks for the currency in everything the account holds, so in an
    account with a US fund and a euro fund two lots selected by date
    (`-10 VTI {2025-01-10}`) got upstream's bare "Failed to categorize
    posting 1". It carries every error the load found, as `CandidateRejected`
    does: another order of a batch's rows can still book it.
    """

    def __init__(self, transactions: list[list[LotCurrency]], message: str, **refused: Any) -> None:
        super().__init__(message, **refused)
        self.transactions = transactions

    @property
    def advice(self) -> str:
        """What to write in each such posting of the first transaction, worded to follow the first one's name."""
        first, *others = self.transactions[0]
        return " ".join([first.tail, *(f"In posting {item.number}, {item.also}" for item in others)])


#: How many ways to complete one transaction's costs are booked to find the ones that write.
_COST_TRIALS = 64


def _cost_choices(
    columns: Sequence[list[Any]], writes: Callable[[Sequence[Any]], bool]
) -> tuple[list[list[Any]], set[int]]:
    """The costs in each of `columns` a transaction `writes` with, one from every column; empty when none do.

    Any of the costs given for one column writes with any given for the
    others: `{USD}` or `{EUR}` for a sale either fits. Where that would not
    hold, as for two sales that cannot both take one lot, each column has
    the first cost that writes, and the positions of those with others left
    come back too.
    """
    first: Sequence[Any] | None = next(
        filter(writes, itertools.islice(itertools.product(*columns), _COST_TRIALS)), None
    )
    if first is None:
        return [], set()
    choices = [
        [cost for cost in column if writes((*first[:at], cost, *first[at + 1 :]))] for at, column in enumerate(columns)
    ]
    if math.prod(map(len, choices)) <= _COST_TRIALS and all(map(writes, itertools.product(*choices))):
        return choices, set()
    return [[cost] for cost in first], {at for at, costs in enumerate(choices) if len(costs) > 1}


def lot_currencies(
    entries: list[Any],
    errors: list[Any],
    options: Mapping[str, Any],
    filenames: Mapping[Path, Path],
    target: Path,
    lines: int,
    added: Iterable[CurrencyLessCost],
) -> list[list[LotCurrency]]:
    """What to write in each new transaction that reduces lots at a cost booking found no currency for (w1/698).

    Each such posting is matched to the lots of its own commodity, and gets
    the currency they are held in, or the whole cost of each lot it could
    take where the currency alone would not tell them apart. The transaction
    is booked with those costs, against what its accounts hold where it
    sorts, and only the ones it balances with are given. When none do, the
    refusal says what is still wrong. A posting that adds units at such a
    cost in the same transaction (one of `added`, or a short moved) takes a
    lot's own cost, as a transfer does, or its currency beside the number it
    states. A transaction whose every such posting adds units is
    `currency_less_costs`' to answer.

    A transaction after a refused one is judged as if that one were written
    with its costs, so a batch's next reduction is given the next lot.
    """
    from beancount.core.data import Booking, Open, Transaction, entry_sortkey
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost, CostSpec
    from beancount.ops import validation
    from beancount.parser import booking_full

    failed: dict[tuple[Any, Any], tuple[Any, Path, list[int]]] = {}
    for entry, number, source in _currency_less_postings(errors, filenames, target, lines):
        if entry.postings[number - 1].units.number:
            failed.setdefault(_meta_location(entry), (entry, source, []))[2].append(number)
    if not failed:
        return []
    additions = {item.lineno: item for item in added}
    default = options.get("booking_method") or Booking.STRICT
    methods: dict[str, Any] = defaultdict(lambda: default)
    held: dict[str, Any] = defaultdict(Inventory)

    def booked(entry: Any, costs: Mapping[int, Any]) -> tuple[list[Any], str | None]:
        # The entry's postings with these costs, by number, and what keeps it from writing.
        legs = [leg._replace(cost=costs.get(n, leg.cost)) for n, leg in enumerate(entry.postings, start=1)]
        balances = defaultdict(Inventory, {leg.account: Inventory(held[leg.account]) for leg in legs})
        try:
            loaded, wrong = booking_full.book([entry._replace(postings=legs)], options, methods, balances)  # type: ignore[no-untyped-call]
            wrong = wrong or validation.validate_check_transaction_balances(loaded, options)  # type: ignore[no-untyped-call]
        except InvalidOperation:
            return [], "it has to calculate an amount wider than the 28 significant digits Beancount keeps"
        if not wrong:
            return loaded[0].postings, None
        place = wrong[0].source or {}
        text = format_error(wrong[0]).removeprefix(f"{place.get('filename')}:{place.get('lineno')}: ")
        return [leg for one in loaded for leg in one.postings], text.rstrip(".")

    def whole(lot: MovedLot) -> Any:
        return CostSpec(lot.cost.number, None, lot.cost.currency, lot.cost.date, lot.cost.label, False)

    def selectors(entry: Any, leg: Any, lots: list[MovedLot]) -> list[Any]:
        # The costs that could select a posting's lots: as typed with each
        # currency they are in, or lot by lot where that would be ambiguous.
        # NONE booking matches nothing, so there the whole cost is the lot.
        found: list[Any] = []
        for currency in dict.fromkeys(lot.cost.currency for lot in lots):
            cost = leg.cost._replace(currency=currency)
            if methods[leg.account] is not Booking.NONE:
                if not booking_full.book_reductions(entry, [leg._replace(cost=cost)], held, methods)[1]:  # type: ignore[no-untyped-call]
                    found.append(cost)
                    continue
            group = [lot for lot in lots if lot.cost.currency == currency]
            found += map(whole, [lot for lot in group if lot.units >= abs(leg.units.number)] or group)
        return found

    def reducible(leg: Any) -> list[MovedLot]:
        # The lots of a posting's commodity that it could reduce, in the order its account's booking takes them.
        if leg.cost is None or not isinstance(getattr(leg.units, "number", None), Decimal):
            return []
        lots = [
            lot._replace(units=lot.units._replace(number=abs(lot.units.number)))
            for lot in held[leg.account]
            if lot.cost is not None
            and lot.units.currency == leg.units.currency
            and (lot.units.number > 0) != (leg.units.number > 0)
        ]
        return _lots_taken(leg.account, lots, Decimal("Infinity"), methods[leg.account])

    def judge(entry: Any, source: Path, numbers: list[int]) -> tuple[list[LotCurrency], list[Any]]:
        # The entry's refusal, empty when each such posting adds units, and its postings as they would book.
        legs = {number: entry.postings[number - 1] for number in numbers}
        sides = {number: lots for number, leg in legs.items() if (lots := reducible(leg))}
        matching = {n: [lot for lot in lots if _spec_matches(legs[n], lot.cost)] for n, lots in sides.items()}
        # Units added at a cost no short is held at are a purchase, not a cover.
        sides = {n: lots for n, lots in sides.items() if matching[n] or legs[n].units.number < 0}
        if not sides and all(leg.units.number > 0 for leg in legs.values()):
            return [], []
        taken = [lot for leg in entry.postings for lot in reducible(leg) if _spec_matches(leg, lot.cost)]
        stated = [currency for leg in entry.postings if (currency := _bucket_currency(leg)) is not None]

        def completed(number: int, leg: Any) -> list[Any]:
            # The costs a posting could have: a reduction's lots, or the lots the units it adds came from.
            if number in sides:
                return selectors(entry, leg, matching[number])
            own = [lot for lot in taken if lot.currency == leg.units.currency]
            if not isinstance(leg.cost.number_per, Decimal):
                return list(dict.fromkeys(whole(lot) for lot in own if _spec_matches(leg, lot.cost)))
            if not own and leg.units.number < 0:
                return []  # A sale from the wrong account, more likely than a short opened.
            currencies = dict.fromkeys([*(lot.cost.currency for lot in own or taken), *stated])
            return [leg.cost._replace(currency=currency) for currency in currencies]

        def writes(costs: Sequence[Any]) -> bool:
            return booked(entry, dict(zip(numbers, costs, strict=True)))[1] is None

        columns = [completed(number, leg) for number, leg in legs.items()]
        choices, ordered = _cost_choices(columns, writes)
        notes = [
            _taken_in_order(leg.account, len(sides[n]), leg.units.currency, methods[leg.account], "it takes")
            for at, (n, leg) in enumerate(legs.items())
            if at in ordered and n in sides
        ]
        if not choices and all(columns):
            # Something else is wrong too: only the currencies are given, with what that is.
            choices = [
                [leg.cost._replace(currency=c) for c in dict.fromkeys(lot.cost.currency for lot in matching[n])]
                if n in sides and methods[leg.account] is not Booking.NONE
                else column
                for (n, leg), column in zip(legs.items(), columns, strict=True)
            ]
        choices = choices or columns
        postings: list[Any] = []
        if all(choices):
            postings, wrong = booked(entry, {n: costs[0] for n, costs in zip(numbers, choices, strict=True)})
            if wrong is not None:
                notes.append(f"Beancount would still refuse the transaction: {wrong}.")

        def words(number: int, leg: Any, costs: list[Any]) -> tuple[str, str]:
            # What the first of the entry's postings is told, and what a later one is.
            account, commodity = leg.account, leg.units.currency
            unnamed = f"the cost {_cost_spec_text(leg.cost)} names no currency"
            write = f"write {' or '.join(shlex.quote(_cost_spec_text(cost)) for cost in costs)}"
            write += ", whichever lot it takes." if len(costs) > 1 else "."
            if number in sides and not costs:
                lots = " or ".join(dict.fromkeys(shlex.quote(lot.spec) for lot in sides[number]))
                none = f"{unnamed} and matches none of the {commodity} lots {account} holds"
                none += f": name the lot it takes, {lots}."
                return none, none
            if number in sides:
                held_in = dict.fromkeys(lot.cost.currency for lot in held[account] if lot.cost is not None)
                return f"{unnamed}, and {account} holds lots in {' and '.join(held_in)}: {write}", write
            if (item := additions.get(leg.meta["lineno"])) is not None:
                return (f"{item.why}: {write}", write) if costs else (item.tail, item.tail)
            none = f"{unnamed}, and {account} holds no {commodity} lots to take one from"
            if costs:
                return f"{none}: {write}", write
            none += (
                ": name the account that holds them, or write the cost with its number and currency to open a short."
            )
            return none, none

        said = [words(*leg, costs) for leg, costs in zip(legs.items(), choices, strict=True)]
        first, later = said[-1]
        said[-1] = " ".join([first, *dict.fromkeys(notes)]), " ".join([later, *dict.fromkeys(notes)])
        return [
            LotCurrency(leg.account, number, tail, also, entry, source, leg.meta["lineno"])
            for (number, leg), (tail, also) in zip(legs.items(), said, strict=True)
        ], postings

    watched = {leg.account for entry, _, _ in failed.values() for leg in entry.postings}
    found: list[list[LotCurrency]] = []
    dropped = sorted((entry for entry, _, _ in failed.values()), key=entry_sortkey)
    for entry in heapq.merge(entries, dropped, key=entry_sortkey):
        if isinstance(entry, Open) and entry.booking:
            methods[entry.account] = entry.booking
        if not isinstance(entry, Transaction):
            continue
        postings: Iterable[Any] = entry.postings
        if (place := _meta_location(entry)) in failed:
            items, postings = judge(*failed[place])
            if items:
                found.append(items)
        for leg in postings:
            counted = isinstance(getattr(leg.units, "number", None), Decimal)
            if leg.account in watched and isinstance(leg.cost, Cost | None) and counted:
                held[leg.account].add_position(leg)
    return found


def _bucket_currency(posting: Any) -> str | None:
    """The currency booking files a parsed posting under before it infers any, as upstream's categorizing does."""
    from beancount.core.number import MISSING

    cost = posting.cost.currency if posting.cost is not None else None
    price = posting.price.currency if posting.price is not None and posting.price is not MISSING else None
    if isinstance(cost, str):
        return cost
    if isinstance(price, str):
        return price
    if cost is None and price is None and posting.units is not MISSING:
        currency = posting.units.currency
        return currency if isinstance(currency, str) else None
    return None


def _cost_spec_text(spec: Any, currency: str | None = None) -> str:
    """A parsed cost as written, `{250.00}` or `{USD, 2025-01-10}`, or in `currency`: `{250.00 USD}`, `{NUMBER USD}`."""
    from beancount.utils.misc_utils import escape_string

    number = format(spec.number_per, "f") if isinstance(spec.number_per, Decimal) else None
    parts = []
    if currency is not None:
        parts.append(f"{number or 'NUMBER'} {currency}")
    elif stated := [part for part in (number, spec.currency) if isinstance(part, str)]:
        parts.append(" ".join(stated))
    if spec.date:
        parts.append(spec.date.isoformat())
    if spec.label:
        parts.append(f'"{escape_string(spec.label)}"')  # type: ignore[no-untyped-call]
    if spec.merge:
        parts.append("*")
    return "{" + ", ".join(parts) + "}"


@dataclass(frozen=True)
class MovedLot:
    """Units a move takes out of one lot: how many, from which account, and the lot's cost."""

    account: str
    units: Decimal  # given up, always positive
    currency: str
    cost: Any  # the lot's booked `Cost`

    @property
    def spec(self) -> str:
        """The lot's cost as a posting writes it: number, currency, date and label."""
        return _lot_spec(self.cost)


def _lot_spec(cost: Any, total: Decimal | str | None = None) -> str:
    """`cost` written per unit, or as `total` in the total-cost form, with its date and label."""
    from beancount.utils.misc_utils import escape_string

    number = total if isinstance(total, str) else format(cost.number if total is None else total, "f")
    parts = [f"{number} {cost.currency}"]
    if cost.date:
        parts.append(cost.date.isoformat())
    if cost.label:
        parts.append(f'"{escape_string(cost.label)}"')  # type: ignore[no-untyped-call]
    inner = ", ".join(parts)
    return f"{{{inner}}}" if total is None else f"{{{{{inner}}}}}"


def _total_cost_legs(account: str, units: Decimal, commodity: str, cost: Any, total: Decimal) -> list[str]:
    """Postings adding `units` of `commodity` for `total`, with `cost`'s currency, date and label (w1/556).

    The total-cost form when the total divided by the units ends. When it
    does not, booking carries the cost per unit to 28 digits, and the units
    times that miss the total by a fraction no posting's tolerance covers on
    a split, which has no posting in the cost currency. So the units become
    two lots whose costs sum to the total exactly: all but one unit at the
    cost per unit rounded down to the total's decimal places, and one unit
    carrying the rest (the last digit's worth, for a holding of one unit or
    less).
    """
    count = abs(units)
    sign = "-" if units < 0 else ""
    if _exact_quotient(total, count) is not None:
        return [f"{account} {sign}{format(count, 'f')} {commodity} {_lot_spec(cost, total)}"]
    rest = Decimal(1) if count > 1 else Decimal(1).scaleb(_exponent(count))
    # A lot's own 28-digit cost gives a total as long, which a cost per unit of that many places would overflow.
    per = (total / count).quantize(Decimal(1).scaleb(max(_exponent(total), -10)), rounding=ROUND_DOWN)
    with localcontext() as wide:
        wide.prec = 100
        last = (total - (count - rest) * per) / rest
    return [
        f"{account} {sign}{format(number, 'f')} {commodity} {_lot_spec(cost._replace(number=price))}"
        for number, price in ((count - rest, per), (rest, last))
    ]


# Below any amount a ledger writes: what a total cost's 28-digit rounding leaves (w1/556).
_DUST = Decimal("1e-20")


def _typed_posting(line: str) -> Any | None:
    """A posting's line as the parser reads it before booking, or None."""
    from bea_engine.amounts import parse_exact

    parsed, errors, _ = parse_exact(f'2000-01-01 * "probe"\n  {line.strip()}\n')
    return parsed[0].postings[0] if len(parsed) == 1 and not errors and parsed[0].postings else None


def _total_cost_dust(entry: Any, residual: Any, written: Callable[[Any], str | None]) -> list[str]:
    """Why a transaction off only by a total cost's rounding does not balance, and the lots that do (w1/556).

    Beancount turns `30 VTI {{1000.00 USD}}` into a cost per unit at 28
    significant digits and weighs the posting by the units times that, which
    misses a total that does not divide evenly by 1e-25. Only a posting whose
    units are in the cost currency sets a tolerance, and a split has none,
    so stock bean-check refuses the entry for that dust. The explanation is
    given only for an imbalance in one currency below 1e-20 that the
    postings' written totals cancel exactly; any other keeps upstream's words
    alone. `written` reads a posting's line as written, where its total stands.
    """
    from beancount.core import convert
    from beancount.core.position import Cost

    if len(residual.currencies()) != 1:
        return []
    currency = next(iter(residual.currencies()))
    off = residual.get_currency_units(currency).number
    if not off or abs(off) >= _DUST:
        return []
    dusty: dict[int, tuple[Any, Any, Decimal]] = {}
    for posting in entry.postings:
        units = getattr(posting.units, "number", None)
        if not (isinstance(posting.cost, Cost) and posting.cost.currency == currency and isinstance(units, Decimal)):
            continue
        line = written(posting)
        # bea writes a typed `{{1000.00 USD}}` as `{0 # 1000.00 USD}`.
        if not units or line is None or not ("{{" in line or "#" in line):
            continue
        spec = getattr(_typed_posting(line), "cost", None)
        total, per = getattr(spec, "number_total", None), getattr(spec, "number_per", None)
        # Either form parses with a per-unit 0 beside its total.
        if isinstance(total, Decimal) and not (isinstance(per, Decimal) and per):
            if _exact_quotient(total, abs(units)) is None:
                dusty[id(posting)] = (posting, spec, total if units > 0 else -total)
    if not dusty:
        return []
    weights = {id(posting): convert.get_weight(posting) for posting in entry.postings}  # type: ignore[no-untyped-call]
    with localcontext() as wide:
        wide.prec = 100
        exact = sum(
            (
                dusty[key][2] if key in dusty else weight.number
                for key, weight in weights.items()
                if weight.currency == currency and isinstance(weight.number, Decimal)
            ),
            Decimal(0),
        )
        missed = {key: abs(weights[key].number - signed) for key, (_, _, signed) in dusty.items()}
    if exact:
        return []
    hints = []
    for key, (posting, spec, signed) in dusty.items():
        units, commodity, total = posting.units.number, posting.units.currency, abs(signed)
        cost = Cost(posting.cost.number, currency, spec.date, spec.label)
        typed = f"{posting.account} {format(units, 'f')} {commodity} {_lot_spec(cost, total)}"
        legs = ", ".join(shlex.quote(leg) for leg in _total_cost_legs(posting.account, units, commodity, cost, total))
        hints.append(
            f"The posting {shlex.quote(typed)} costs {format(total, 'f')} {currency} for {format(abs(units), 'f')} "
            f"{commodity}, and {format(total, 'f')} / {format(abs(units), 'f')} does not end, so Beancount's cost "
            f"per unit, kept to 28 digits ({format(posting.cost.number, 'f')} {currency}), misses the total by "
            f"{format(missed[key], 'f')} {currency}. Write it as two lots whose costs sum to the total: {legs}."
        )
    return hints


# The most that a statement's rounding is held to come to, in the last digit its money is kept to: 0.50 USD, 50 JPY.
# Beancount allows at most the same 0.5 for rounded units under `infer_tolerance_from_cost`, and the smallest fees of
# a broker start near it: what is off by more may be a fee left out (w1/764).
_MOST_ROUNDING = 50
# In a posting closed up: the cost for each unit, and a price that ends it.
_UNIT_COST = re.compile(r'\{(?:"(?:[^"\\]|\\.)*"|[^"{}])*\}')
_UNIT_PRICE = re.compile(r"@.*")


@dataclass(frozen=True)
class _Rated:
    """Units at a cost or a price for each, as a statement prints both, and how far rounding may put them off."""

    posting: Any  # as booked
    typed: Any  # as the parser reads `text`
    text: str
    rate: Decimal
    extra: Decimal  # what `{45.65 # 9.95 USD}` adds to the units' cost
    currency: str
    units_off: Decimal  # in money; zero where the units are exact
    rate_off: Decimal

    @property
    def off(self) -> Decimal:
        return max(self.units_off, self.rate_off)

    @property
    def weight(self) -> Decimal:
        units: Decimal = self.typed.units.number
        return units * self.rate + self.extra

    @property
    def count(self) -> str:
        return f"{format(abs(self.typed.units.number), 'f')} {self.typed.units.currency}"

    @property
    def said(self) -> str:
        """`2.190 VFIFX at 45.6567 USD`."""
        plus = f" plus {format(self.extra, 'f')} {self.currency}" if self.extra else ""
        return f"{self.count} at {format(self.rate, 'f')} {self.currency}{plus}"

    def at_total(self, total: str) -> str:
        """The posting with `total` in place of the cost or price for each unit."""
        if self.typed.cost is None:
            return _UNIT_PRICE.sub(f"@@ {total} {self.currency}", self.text)
        spec = _lot_spec(self.typed.cost._replace(currency=self.currency), total)
        return _UNIT_COST.sub(lambda _: spec, self.text, count=1)

    def form(self, total: str, *, row: bool) -> str:
        """The same as an answer gives it: for the `row` of a batch as JSON, whose `amount` reads no total cost."""
        units, cost, price = self.typed.units, self.typed.cost, self.typed.price
        if not row or cost is None:
            return shlex.quote(self.at_total(total))
        made: dict[str, Any] = {"flag": self.typed.flag} if self.typed.flag else {}
        made |= {"account": self.typed.account}
        made |= {"units": {"number": format(units.number, "f"), "currency": units.currency}}
        made |= {"cost": {"number_total": total, "currency": self.currency}}
        made["cost"] |= {"date": cost.date.isoformat()} if cost.date else {}
        made["cost"] |= {"label": cost.label} if cost.label else {}
        made |= {"price": {"number": format(price.number, "f"), "currency": price.currency}} if price else {}
        return json.dumps(made, ensure_ascii=False)


def _rated(posting: Any, text: str, currency: str, cent: Decimal, *, exact: bool) -> _Rated | None:
    """A posting at a typed rate, or None where its text gives none.

    Units printed so finely that their last digit is worth at most half a cent
    are not what is off by cents, and an amount of money changed at a rate is
    `exact`: there the rate is the rounded figure. Whole units of anything
    else were counted, so a miss beside them is a mistake or a fee.
    """
    typed = _typed_posting(text)
    units = getattr(getattr(typed, "units", None), "number", None)
    if typed is None or not isinstance(units, Decimal):
        return None
    if typed.cost is None:
        rate, extra = getattr(typed.price, "number", None), Decimal(0)
    else:
        rate, extra = typed.cost.number_per, typed.cost.number_total or Decimal(0)
    if not isinstance(rate, Decimal) or not isinstance(extra, Decimal):
        return None
    step = rate.scaleb(_exponent(units)) if _exponent(units) < 0 and not exact else Decimal(0)
    turn = abs(units).scaleb(_exponent(rate)) if exact or 0 < step <= cent / 2 else Decimal(0)
    return _Rated(posting, typed, text, rate, extra, currency, units_off=step / 2, rate_off=turn / 2)


def _rounded_purchases(
    entry: Any,
    currency: str,
    written: Callable[[Any], str | None],
    money: Callable[[str], bool],
    covers: Callable[[Any], bool],
) -> tuple[list[_Rated], Decimal]:
    """The postings of an unbalanced entry whose rounding accounts for what is off, and the money paid for them.

    None of them where the miss is more than the rounding of those figures, where it is not money that the other
    postings leave for them, or where the entry moves a lot. A sale weighs at the cost of its lot, which its own
    statement does not change, so it is never one of them, nor is a posting that buys back a short.
    """
    from beancount.core import convert

    from bea_engine.amounts import split_total_cost, split_total_price
    from bea_engine.csv_mapper import _ZERO_DECIMAL_CURRENCIES
    from bea_engine.ledger.own_units import closed_up

    nothing: tuple[list[_Rated], Decimal] = [], Decimal(0)
    rated: list[tuple[Any, str]] = []
    stated: list[Decimal] = []
    paid = Decimal(0)
    for posting in entry.postings:
        weight = convert.get_weight(posting)  # type: ignore[no-untyped-call]
        if weight.currency != currency:
            continue
        units, number = posting.units, weight.number
        text = closed_up(written(posting))
        if posting.cost is None and posting.price is None:
            stated.append(number)
        elif posting.cost is None:
            if (total := split_total_price(text)) is not None:
                number = total[0].copy_sign(number)
                stated.append(number)
            elif units.number > 0 or money(units.currency):
                rated.append((posting, text))
                continue
        elif units.number < 0 and posting.price is None:
            return nothing  # The entry moves, splits or exchanges a lot.
        elif units.number > 0 and ((costed := split_total_cost(text)) is None or costed[0]) and not covers(posting):
            rated.append((posting, text))
            continue
        paid -= number
    if not stated:
        return nothing
    whole = currency in _ZERO_DECIMAL_CURRENCIES
    finest = Decimal(1).scaleb(min(0 if whole else -2, *map(_exponent, stated)))
    cent = Decimal(1) if whole else finest
    bought: list[_Rated] = []
    for posting, text in rated:
        one = _rated(posting, text, currency, cent, exact=money(posting.units.currency))
        if one is None:
            return nothing
        if one.off:
            bought.append(one)
        else:
            paid -= one.weight
    due = paid.quantize(finest)
    missed = abs(sum((one.weight for one in bought), -due))
    off = sum((one.off for one in bought), Decimal(0))
    explained = _DUST < missed <= off <= _MOST_ROUNDING * cent and abs(paid - due) < _DUST
    return (bought, due) if explained and all(one.weight * due > 0 for one in bought) else nothing


def _rounded_figures(
    entry: Any,
    residual: Any,
    written: Callable[[Any], str | None],
    options: dict[str, Any],
    *,
    money: Callable[[str], bool],
    covers: Callable[[Any], bool],
    by_date: Callable[[Any], bool],
    row: bool = False,
) -> list[str]:
    """Why a purchase typed as its statement prints it does not balance, and the form at what was paid (w1/764).

    A statement prints units, a price and the money that was paid. The money
    is exact and the units are rounded, so 2.190 units at 45.6567 USD miss
    100.00 USD by 0.0118. That is said only of a miss of at most half the last
    digit of the units at their price, which any wrong digit in the units
    exceeds, or, where the price is the rounded figure (`_rated`), half the
    last digit of the price times the units. With several such postings only
    the statement has the total of each.

    `money` says whether a commodity is money, `covers` whether a posting buys
    back a short, and `by_date` whether a sale can name its lot by the date.
    """
    from beancount.core import interpolate
    from beancount.core.position import Cost
    from beancount.parser import booking_full

    from bea_engine.ledger.rounded_legs import _and

    if len(residual.currencies()) != 1:
        return []
    currency = next(iter(residual.currencies()))
    with localcontext() as wide:
        wide.prec = 100
        bought, due = _rounded_purchases(entry, currency, written, money, covers)
        if not bought:
            return []
        weight = sum((one.weight for one in bought), Decimal(0))
        weight = weight.quantize(min(due, weight.normalize(), key=_exponent))
        lead = (
            f"{_and([one.said for one in bought])} come to {format(abs(weight), 'f')} {currency}, "
            f"and the other postings to {format(abs(due), 'f')} {currency}. That fits the rounding of"
        )
        if len(bought) > 1:
            off = sum((one.off for one in bought), Decimal(0))
            off = off.quantize(Decimal(1).scaleb(off.adjusted() - 1), rounding=ROUND_UP)
            return [
                f"{lead} those figures, at most {format(off, 'f')} {currency}. Write each at the total that the "
                f"statement prints for it: {', '.join(one.form('TOTAL', row=row) for one in bought)}."
            ]
        one = bought[0]
        units = abs(one.typed.units.number)
        for_units = abs(due - one.extra)
        by_units = abs(weight - due) <= one.units_off
        figure, exactly = (units, for_units / one.rate) if by_units else (one.rate, for_units / units)
        # Two digits past where the two part.
        exactly = exactly.quantize(Decimal(1).scaleb((exactly - figure).adjusted() - 1)).normalize()
    total, spent = format(abs(due), "f"), f"{format(for_units, 'f')} {currency}"
    why = (
        f"units: {spent} buys {format(exactly, 'f')} {one.typed.units.currency} at that price"
        if by_units
        else f"price: {spent} for {one.count} is {format(exactly, 'f')} {currency} each"
    )
    typed = _typed_posting(one.at_total(total))
    if typed is None:
        return []

    def balances(changed: Mapping[int, Any]) -> bool:
        postings = [changed.get(id(leg), leg) for leg in entry.postings]
        tolerances = interpolate.infer_tolerances(postings, options)  # type: ignore[no-untyped-call]
        return bool(interpolate.compute_residual(postings).is_small(tolerances))  # type: ignore[no-untyped-call]

    if typed.cost is None:
        changed = {id(one.posting): one.posting._replace(price=typed.price)}
        what = "the total in place of the price"
    else:
        each = booking_full.compute_cost_number(typed.cost, typed.units)  # type: ignore[no-untyped-call]
        cost = Cost(each, currency, one.posting.cost.date, one.posting.cost.label)
        changed = {id(one.posting): one.posting._replace(cost=cost)}
        what = "the lot at its total cost"
    forms = one.form(total, row=row)
    if not balances(changed):
        # The total over the units does not end, and whole amounts of money set no tolerance for its last digit.
        plain = [leg for leg in entry.postings if leg.cost is None and leg.price is None]
        cash = next((leg for leg in plain if leg.units.currency == currency), None)
        if cash is None:
            return []
        number = cash.units.number.quantize(min(due, Decimal("0.1"), key=_exponent))
        changed[id(cash)] = cash._replace(units=cash.units._replace(number=number))
        if not balances(changed):
            return []
        what += " and the money with decimals, which Beancount takes its tolerance from"
        flag = f"{cash.flag} " if cash.flag else ""
        forms += f", {shlex.quote(f'{flag}{cash.account} {number:f} {currency}')}"
    fee = "" if one.extra else " and any fee has its own posting,"
    hint = (
        f"{lead} the {why}, which a statement prints as {format(figure, 'f')}. If the statement shows {one.count} "
        f"for {total} {currency},{fee} write {what}: {forms}."
    )
    if typed.cost is not None and by_date(one.posting):
        day, rate = one.posting.cost.date, format(one.rate, "f")
        hint += f" A later sale takes that lot by its date, {{{day}}}, not by {rate} {currency}."
    return [hint]


@dataclass(frozen=True)
class UndatedMove:
    """A new posting that adds a commodity at a cost with no date beside a priceless reduction of it (w1/555)."""

    account: str
    currency: str
    number: int  # 1-based, in the transaction's posting order
    date: datetime.date
    lots: tuple[MovedLot, ...]
    legs: tuple[str, ...]  # the postings that keep the moved lots' dates
    source: Path
    lineno: int
    entry: int  # its transaction's line, which the entry's other such postings share
    uneven: tuple[str, ...] = ()  # totals the legs split in two, as `1000.00 USD over 30 VTI` (w1/556)
    restated: tuple[str, ...] = ()  # stated costs the legs replace, and what they missed by (w1/558)
    # Under NONE booking, the moving postings to write with their lot's date too,
    # or the lots none of them names alone, each a sentence (w1/565).
    sources: tuple[str, ...] = ()
    unmatched: tuple[str, ...] = ()

    @property
    def tail(self) -> str:
        """What the posting does wrong, worded to follow the posting's name."""
        said = (
            f"adds {self.currency} at a cost with no date while the same transaction moves {self.currency} out of "
            f"its lots without a price, so booking would date the new lot {self.date}, the transaction's own day, "
            "and a sale would count its holding period from that day."
        )
        dates = sorted({lot.cost.date.isoformat() for lot in self.lots if lot.cost.date})
        if not dates:
            return said
        when = dates[0] if len(dates) == 1 else f"{', '.join(dates[:-1])} and {dates[-1]}"
        moved = ", ".join(f"{format(lot.units, 'f')} {lot.currency} {lot.spec} from {lot.account}" for lot in self.lots)
        return f"{said} The moved units were acquired on {when}: {moved}."

    @property
    def hint(self) -> str:
        """The postings that keep the lots' dates, and how to start a new holding period on purpose."""
        return self.advice()

    def advice(self, others: Sequence[UndatedMove] = ()) -> str:
        """`hint`, with what to write for the `others` its transaction holds, so none is left half advised (w1/701)."""
        moves = [self, *others]
        said = list(dict.fromkeys(line for move in moves for line in move.unmatched))
        for move in moves:
            legs = ", ".join(shlex.quote(leg) for leg in move.legs)
            if move is not self:
                too = f"Posting {move.number} leaves its lot's date out too"
                said.append(f"{too}: write {legs}." if legs else f"{too}.")
            elif self.uneven:
                whose = "the lot's date" if len(self.lots) == 1 else "the lots' dates"
                said.append(f"Write it as {len(self.legs)} postings to keep {whose}: {legs}.")
            elif len(self.legs) == 1:
                said.append(f"Write the posting with the lot's date to keep it: {legs}.")
            elif legs:
                said.append(f"Write it as {len(self.legs)} postings, one per lot, to keep their dates: {legs}.")
        said += _rewritten_costs(
            [total for move in moves for total in move.uneven], [cost for move in moves for cost in move.restated]
        )
        said += dict.fromkeys(line for move in moves if not move.unmatched for line in move.sources)
        return " ".join([*said, f"To date the lot {self.date} on purpose, write that date in its cost."])


def _rewritten_costs(uneven: Sequence[str], restated: Sequence[str]) -> list[str]:
    """Why `_dated_legs` wrote other costs than the ones stated: its totals and what the stated ones missed by."""
    why = []
    if restated:
        cost = "cost per unit" if all(" at " in missed for missed in restated) else "cost"
        why.append(f"{' and '.join(restated)}, so the {cost} as stated would leave the transaction unbalanced.")
    if uneven:
        why.append(
            f"{' and '.join(uneven)} does not divide evenly, so those are lots whose costs sum to the "
            "total exactly; in the total-cost form, Beancount's 28-digit cost per unit would miss it and the "
            "transaction would not balance."
        )
    return why


def _with_lot_currencies(moves: list[UndatedMove], lots: list[list[LotCurrency]]) -> list[UndatedMove]:
    """`moves`, each told the currency its transaction's other costs need where booking found them none (w1/698)."""
    dated = {move.lineno for move in moves}
    needed: dict[int, list[str]] = {}
    for items in lots:
        others = [f"In posting {item.number}, {item.also}" for item in items if item.lineno not in dated]
        if others:
            told = ["Give the other costs a currency too, since booking finds none for them here.", *others]
            needed |= {leg.meta["lineno"]: told for leg in items[0].entry.postings}
    return [replace(move, sources=(*move.sources, *needed.get(move.lineno, ()))) for move in moves]


class UndatedMoveRejected(CandidateRejected):
    """Postings that move lots and re-date them to the move, which a write refuses (w1/555).

    A lot's date is the day its units were acquired, and an in-kind transfer
    or a split keeps it. Booking dates an augmentation whose cost names no
    date on its transaction's day, so `-10 VTI {}` beside `10 VTI {}` wrote
    at exit 0 and every later sale counted its holding period from the move.
    Into an account holding none of the commodity, the same move failed
    with upstream's bare "Failed to categorize posting 2" instead. Out of an
    account under NONE booking, which matches no lot, the moving posting
    needs the lot's date too, or it opens a short beside the lot (w1/565).
    The locations place each posting for a batch writer.
    """

    def __init__(self, moves: list[UndatedMove]) -> None:
        records = [
            _ErrorRecord(
                "lot re-dated by a move",
                f"Proposed append (not written): {item.account} {item.tail}",
                item.lineno,
                [item.hint],
                item.source,
            )
            for item in moves
        ]
        super().__init__(
            "A move would date its lot on the transaction's day instead of the day the units were acquired; "
            "nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in moves],
            records=records,
        )
        self.moves = moves

    @property
    def advice(self) -> str:
        """What the first posting does wrong, and the postings to write for all its transaction's (w1/701)."""
        first, *rest = self.moves
        return f"{first.tail} {first.advice([move for move in rest if move.entry == first.entry])}"


@dataclass(frozen=True)
class UndatedSwap:
    """New units with no lot date, for lots of another commodity given up at cost, in an entry that writes (w1/708).

    `-10 FB {}` beside `10 META {100.00 USD}` is a ticker change, which keeps
    the lot's date, or a swap at exactly the lot's cost, which does not.
    Nothing in the entry says which, so it writes and is told both.
    """

    entry: int  # its transaction's line
    date: datetime.date
    undated: tuple[Any, ...]  # the postings that add them
    lots: tuple[MovedLot, ...]  # given up
    legs: tuple[str, ...]  # the postings that keep the lots' dates; none where the entry leaves open which take which
    uneven: tuple[str, ...]  # as in `UndatedMove`

    @property
    def note(self) -> str:
        """What the entry does, and what to write if its new units keep the old ones' dates."""

        def listed(items: Iterable[str]) -> str:
            *most, last = items
            return f"{', '.join(most)} and {last}" if most else last

        one = len(self.undated) == 1
        added = listed(f"{format(abs(leg.units.number), 'f')} {leg.units.currency}" for leg in self.undated)
        given = listed(dict.fromkeys(lot.currency for lot in self.lots))
        dates = "date" if len({lot.cost.date for lot in self.lots}) == 1 else "dates"
        said = [
            f"The cost of the {added} added has no date, so {'the lot is' if one else 'those lots are'} dated "
            f"{self.date}, the transaction's own day, and a sale counts the holding period from then.",
            "If this is a ticker change, a merger or a spin-off that carries the holding period over, the new units "
            f"keep the {dates} of the {given} given up:",
        ]
        if self.legs:
            said.append(f"replace the posting{'' if one else 's'} with {listed(map(shlex.quote, self.legs))}.")
            said += _rewritten_costs(self.uneven, [])
        else:
            lots = listed(f"{format(lot.units, 'f')} {lot.currency} {lot.spec}" for lot in self.lots)
            said.append(f"write a posting for the units each lot became, with that lot's date. The lots are {lots}.")
        return " ".join(said)


def undated_moves(
    entries: list[Any],
    filenames: Mapping[Path, Path],
    candidate: Path,
    target: Path,
    lines: int,
    options: Mapping[str, Any],
    failed: Iterable[int] = (),
) -> tuple[list[UndatedMove], list[UndatedSwap]]:
    """The postings appended past `target`'s first `lines` lines that re-date the lots their transaction moves.

    A transaction moves a commodity when a posting with no price reduces
    lots of it, and one that also adds it at a cost whose date it leaves
    out would have booking date the new lot on the transaction's day. A
    reduction with a price is a sale, so buying the commodity back beside it
    is a purchase, as it is at another cost with the difference booked as
    income (`_books_difference`), which no return of capital or spin-off
    books (w1/704); a reduction of another commodity is a swap; a date in the
    cost, even the transaction's own, is the date meant. Each appended
    transaction is read as written, from `candidate`'s new lines, and its
    reductions are booked as Beancount books them, against what each account
    holds where it sorts among the loaded entries. That also judges one
    booking dropped: with nothing in the destination, `{}` there names no
    cost currency and upstream said only "Failed to categorize posting 2".
    A transaction with a line in `failed` has an error from the load, which
    says what is wrong with units that come back at another cost.

    Booking matches no lot in an account under NONE, so there a posting
    with no price reduces the account's net holding of the commodity
    (`_NoneMove`), the lot it moves being the one held at its cost number,
    and label or date when written, as `report capital-gains` reads such a
    reduction (w1/565). A `{}` takes the cost the other legs fill, when its
    entry booked. Such a posting cancels the lot only with the lot's date,
    so the refusal gives it dated too, or says that no one lot matches.

    Beside them come the transactions that give lots up the same way for units
    of another commodity (`_undated_swap`), which are no error (w1/708).
    """
    from beancount.core import data
    from beancount.core.data import Booking, Open, Transaction
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost
    from beancount.parser import booking_full, parser

    def suspects(entry: Any) -> bool:
        # A posting at a cost with no date, beside another of that commodity
        # at a cost with no price.
        return any(
            posting.cost is not None
            and posting.cost.date is None
            and any(
                other is not posting
                and other.cost is not None
                and other.price is None
                and getattr(other.units, "currency", None) == getattr(posting.units, "currency", None)
                for other in entry.postings
            )
            for posting in entry.postings
        )

    income, expenses = options.get("name_income", "Income"), options.get("name_expenses", "Expenses")

    def swaps_at_cost(entry: Any) -> bool:
        # Every posting is at a cost, one with no date among them, and none is a gain or an expense.
        return all(
            posting.cost is not None and posting.account.split(":", 1)[0] not in (income, expenses)
            for posting in entry.postings
        ) and any(posting.cost.date is None for posting in entry.postings)

    tail = b"\n".join(lexer_lines(candidate.read_bytes())[lines:]).decode("utf-8", errors="replace")
    written: list[Any] = []
    for entry in parser.parse_string(tail)[0]:
        if isinstance(entry, Transaction) and (suspects(entry) or swaps_at_cost(entry)):
            written.append(entry._replace(meta={**entry.meta, "lineno": lines + int(entry.meta["lineno"])}))
    if not written:
        return [], []
    source = next((real for staged, real in filenames.items() if real.resolve() == target), target)
    watched = {posting.account for entry in written for posting in entry.postings if posting.cost is not None}
    methods: dict[str, Any] = {}
    for entry in entries:
        if isinstance(entry, Open) and entry.booking:
            methods[entry.account] = entry.booking
    default = options.get("booking_method") or Booking.STRICT
    balances: dict[str, Any] = {}
    moves: list[UndatedMove] = []
    swaps: list[UndatedSwap] = []
    typed = tail.split("\n")
    filled: dict[int, Any] | None = None

    def filled_leg(at: int) -> Any:
        # The appended posting on line `at` as booking filled it, which for a
        # `{}` the other legs do; None when its entry did not book.
        nonlocal filled
        if filled is None:
            legs: dict[int, Any] = {}
            ours: dict[str, bool] = {}
            for entry in entries:
                name = str(entry.meta.get("filename", ""))
                if not isinstance(entry, Transaction) or entry.meta.get("lineno", 0) <= lines:
                    continue
                if name not in ours:
                    ours[name] = filenames.get(Path(name), Path(name)).resolve() == target
                if ours[name]:
                    for posting in entry.postings:
                        where = (posting.meta or {}).get("lineno")
                        if isinstance(posting.cost, Cost) and isinstance(where, int):
                            legs[where] = posting
            filled = legs
        return filled.get(at)

    def with_cost(posting: Any) -> Any:
        # `posting`, a `{}` at the cost booking gave it, if any.
        leg = filled_leg(lines + posting.meta["lineno"]) if _stated_cost(posting) is None else None
        if leg is None or not leg.cost.number:
            return posting
        return posting._replace(cost=posting.cost._replace(number_per=leg.cost.number, currency=leg.cost.currency))

    def none_moves(entry: Any, group: list[Any]) -> dict[str, _NoneMove]:
        # The postings with no price in accounts under NONE booking that reduce
        # the account's net holding of their commodity, which booking leaves
        # unmatched, each with the one held lot it names (w1/565). One larger
        # than the holding still opens a short, and is written as before.
        found: dict[str, _NoneMove] = {}
        held: dict[str, Any] = {}
        # Booking fills one missing number from the other legs, so a date alone names the lot once (w1/701).
        blank = [
            posting
            for posting in entry.postings
            if not isinstance(getattr(posting.units, "number", None), Decimal)
            or (posting.cost is not None and posting.cost.date and _stated_cost(posting) is None)
        ]
        for posting in group:
            if posting.price is not None or methods.get(posting.account, default) is not Booking.NONE:
                continue
            spec, units, account = posting.cost, posting.units, posting.account
            inventory = held.setdefault(account, Inventory(balances[account] if account in balances else None))
            named = spec.currency if isinstance(spec.currency, str) and spec.currency else None
            positions = [
                position
                for position in inventory
                if position.units.currency == units.currency
                and position.cost is not None
                and named in (None, position.cost.currency)
            ]
            net = sum((position.units.number for position in positions), Decimal(0))
            if not net or (net > 0) == (units.number > 0) or abs(units.number) > abs(net):
                continue
            lots = sorted(
                (position for position in positions if (position.units.number > 0) == (net > 0)),
                key=lambda position: (position.cost.date or datetime.date.min, position.cost.number),
            )
            if all(position.cost.date == entry.date for position in lots):
                continue  # Acquired that day, the date booking gives the new lot.
            line = posting.meta["lineno"]
            number = booking_full.compute_cost_number(spec, units)  # type: ignore[no-untyped-call]
            empty = number is None
            if empty and (leg := filled_leg(lines + line)) is not None:
                number = leg.cost.number
            matches = [
                position
                for position in lots
                if (number is None or position.cost.number == number)
                and (not spec.date or position.cost.date == spec.date)
                and (not spec.label or position.cost.label == spec.label)
            ]
            if (
                not matches
                and spec.date in (None, entry.date)
                and any(
                    other.account == account
                    and other.units.currency == units.currency
                    and (other.units.number > 0) != (units.number > 0)
                    and other.cost.date in (None, entry.date)
                    and (other.cost.currency, other.cost.label) == (spec.currency, spec.label)
                    and booking_full.compute_cost_number(other.cost, other.units) == number  # type: ignore[no-untyped-call]
                    for other in group
                )
            ):
                continue  # It gives up units the entry brings in, whose lot the same cost and day key (w1/762).
            move = found.setdefault(units.currency, _NoneMove(units.number > 0))
            move.lines.add(line)
            move.filled |= empty
            commodity = units.currency
            quoted = shlex.quote(" ".join(typed[line - 1].split()))
            count = f"{len(lots)} {commodity} lot{'' if len(lots) == 1 else 's'}"
            lead = (
                f"NONE booking never fills {{}} from a held lot, so a move names the lot it reduces, and {account} "
                f"holds {count}"
                if empty
                else f"{account} is booked NONE, which matches no lot, so a move names the lot it reduces by its "
                "cost and date"
            )
            if len(matches) == 1 and abs(matches[0].units.number) >= abs(units.number):
                lot = matches[0].cost
                inventory.add_amount(units, lot)
                move.lots[line] = MovedLot(account, abs(units.number), commodity, lot)
                if not spec.date or (number is None and len(blank) > 1):
                    dated = shlex.quote(f"{account} {format(units.number, 'f')} {commodity} {_lot_spec(lot)}")
                    if empty:
                        move.sources.append(f"{lead}: {dated}.")
                    else:
                        short = "short" if units.number < 0 else "position"
                        move.sources.append(
                            f"{lead}, and {quoted} opens a {commodity} {short} dated {entry.date} beside the lot "
                            f"instead: {dated}."
                        )
                continue
            if number is None:
                move.unknown = True
            else:
                # Only its number and currency count there, and every lot held is in that currency.
                move.costs.append(MovedLot(account, abs(units.number), commodity, lots[0].cost._replace(number=number)))
            listing = ", ".join(
                f"{format(position.units.number, 'f')} {commodity} {_lot_spec(position.cost)}" for position in lots
            )
            write = "Write the cost and date of the lot it moves in {}, one posting per lot."
            if empty:
                move.unmatched.append(f"{lead}: {listing}. {write.format(f'{quoted} and in this posting')}")
                continue
            how = "none of" if not matches else f"{len(matches)} of" if len(matches) > 1 else "only a smaller one of"
            move.unmatched.append(
                f"{lead}, and {quoted} matches {how} the {commodity} lots {account} holds: {listing}. "
                f"{write.format('that posting and in this one')}"
            )
        return found

    def swapped(entry: Any, reductions: list[Any], unbooked: dict[str, _NoneMove], moving: set[int]) -> None:
        # The new units with no date, where the entry gives up lots with no price and takes in units at cost alone.
        if any(none.unmatched for none in unbooked.values()):
            return
        given: dict[int, list[Any]] = {}
        arriving: dict[int, tuple[Any, Any]] = {}
        for posting in entry.postings:
            line = posting.meta["lineno"]
            if line in moving:
                given[line] = [leg for leg in reductions if leg.meta["lineno"] == line]
                given[line] += [
                    posting._replace(cost=none.lots[line].cost) for none in unbooked.values() if line in none.lots
                ]
                if posting.price is not None:
                    return
            elif (leg := filled_leg(lines + line)) is not None:
                cost = posting.cost._replace(currency=leg.cost.currency)
                arriving[line] = leg, posting._replace(units=leg.units, cost=cost)
            else:
                return
        if (swap := _undated_swap(entry, given, arriving, options)) is not None:
            swaps.append(swap)

    def judge(entry: Any) -> None:
        # Booking skips a posting with no number, so only the costed ones with one go in.
        group = [
            posting
            for posting in entry.postings
            if posting.cost is not None and isinstance(getattr(posting.units, "number", None), Decimal)
        ]
        accounts = {posting.account for posting in group}
        try:
            booked, errors = booking_full.book_reductions(  # type: ignore[no-untyped-call]
                entry,
                group,
                {account: balances[account] for account in accounts if account in balances},
                {account: methods.get(account, default) for account in accounts},
            )
        except Exception:  # noqa: BLE001 - a reduction upstream cannot book is the load's to report
            return
        if errors:
            return
        # A reduction books as one posting per lot it takes, each keeping its line.
        reducing = {posting.meta["lineno"] for posting in booked if isinstance(posting.cost, Cost)}
        order = [posting.meta["lineno"] for posting in entry.postings]
        reduced: dict[str, list[Any]] = {}
        for posting in booked:
            if isinstance(posting.cost, Cost) and posting.price is None:
                reduced.setdefault(posting.units.currency, []).append(posting)
        ours = {entry.meta["lineno"], *(lines + line for line in order)}
        unbooked = none_moves(entry, group)
        if swaps_at_cost(entry):
            taken = [leg for legs in reduced.values() for leg in legs]
            swapped(entry, taken, unbooked, reducing.union(*(none.lines for none in unbooked.values())))
        for currency in dict.fromkeys([*reduced, *unbooked]):
            reductions = reduced.get(currency, [])
            none = unbooked.get(currency, _NoneMove(False))
            lots = [*(_merged_lots(reductions) if reductions else []), *none.lots.values()]
            out = reductions[0].units.number > 0 if reductions else none.out
            moving = reducing | none.lines
            # What the move adds back: the other postings of the commodity, the other way.
            added = [
                posting
                for posting in group
                if posting.units.currency == currency
                and posting.meta["lineno"] not in moving
                and (posting.units.number < 0 if out else posting.units.number > 0)
            ]
            if not added:
                continue
            # What else is wrong with the entry is said first, in its own words (w1/704).
            told = none.filled or not ours.isdisjoint(failed)
            # With a lot no posting names alone, the refusal lists the lots held instead of legs.
            moved: list[MovedLot] = []
            sold = [*lots, *none.costs]
            bought: list[Any] = []
            if not none.unmatched:
                # In the order they leave, as the postings are written; one posting's lots oldest first.
                leaving = [
                    *(
                        (leg.meta["lineno"], MovedLot(leg.account, abs(leg.units.number), currency, leg.cost))
                        for leg in reductions
                    ),
                    *none.lots.items(),
                ]
                leaving.sort(key=lambda item: (item[0], item[1].cost.date or datetime.date.min))
                added = _whole_lots(added)
                if not told and _recosted(added, [lot for _, lot in leaving]):
                    leaving = _not_spent(entry, leaving, expenses)
                sold = moved = [lot for _, lot in leaving]
                if not (told or (none.sources and not _recosted(added, moved))):
                    bought = _bought_beside([with_cost(posting) for posting in added], moved) if moved else added
                    beside = {posting.meta["lineno"] for posting in bought}
                    added = [posting for posting in added if posting.meta["lineno"] not in beside]
                    if all(posting.cost.date for posting in added):
                        continue  # The postings that write a date take the moved units back.
                added, moved = _without_trades(entry, added, moved)
                places = {(lot.account, lot.cost) for lot in moved}
                lots = [lot for lot in lots if (lot.account, lot.cost) in places]
                if all(lot.cost.date == entry.date for lot in moved):
                    continue  # The units were acquired that day, the date booking gives the new lot.
            costed = [*(moved or lots), *none.costs]
            if none.unknown and any(
                booking_full.compute_cost_number(posting.cost, posting.units) is not None  # type: ignore[no-untyped-call]
                for posting in added
            ):
                continue  # A `{}` that names no lot alone, beside a stated cost: no telling what it moved.
            recosted = bool(costed) and _recosted(added, costed)
            if recosted and (told or _books_difference(entry, booked, added, sold, bought, income, expenses)):
                continue  # Bought back at another cost: a gain realized, as a sale with a price would.
            dated = [([], [], [])] * len(added) if none.unmatched else _dated_legs(added, moved, recosted=recosted)
            for posting, (keeping, uneven, restated) in zip(added, dated, strict=True):
                if posting.cost.date is None:
                    moves.append(
                        UndatedMove(
                            posting.account,
                            currency,
                            order.index(posting.meta["lineno"]) + 1,
                            entry.date,
                            tuple(lots),
                            tuple(keeping),
                            source,
                            lines + int(posting.meta["lineno"]),
                            entry.meta["lineno"],
                            tuple(uneven),
                            tuple(restated),
                            tuple(none.sources),
                            tuple(none.unmatched),
                        )
                    )

    pending = sorted(written, key=data.entry_sortkey)
    for entry in entries:
        if not isinstance(entry, Transaction):
            continue
        while pending and data.entry_sortkey(pending[0]) <= data.entry_sortkey(entry):
            judge(pending.pop(0))
        for posting in entry.postings:
            if posting.account in watched:
                balances.setdefault(posting.account, Inventory()).add_position(posting)
    for entry in pending:
        judge(entry)
    return moves, swaps


@dataclass
class _NoneMove:
    """What a transaction's postings with no price take out of accounts under NONE booking, in one commodity (w1/565).

    Booking matches no lot there, so these are judged by the lot each names.
    """

    out: bool  # the postings add units, reducing a short
    lines: set[int] = field(default_factory=set)  # each one's line, in the transaction as written
    lots: dict[int, MovedLot] = field(default_factory=dict)  # the one held lot each names, by line
    sources: list[str] = field(default_factory=list)  # each written with no date: the posting with the lot's
    unmatched: list[str] = field(default_factory=list)  # each naming no one lot that holds its units: the lots held
    costs: list[MovedLot] = field(default_factory=list)  # those, at their own cost number, for `_recosted`
    unknown: bool = False  # one of those is a `{}` booking never filled
    filled: bool = False  # one of the postings is a `{}`, refused for taking its cost from the other legs (w1/473)


def _merged_lots(reductions: list[Any]) -> list[MovedLot]:
    """Each lot the reductions take units from, once per account and cost, in the order booking took them."""
    merged: dict[tuple[str, Any], Decimal] = {}
    for posting in reductions:
        place = (posting.account, posting.cost)
        merged[place] = merged.get(place, Decimal(0)) + abs(posting.units.number)
    currency = reductions[0].units.currency
    return [MovedLot(account, units, currency, cost) for (account, cost), units in merged.items()]


def _cost_currency(posting: Any) -> str | None:
    """The currency a posting's cost names, if it names one."""
    currency = posting.cost.currency
    return currency if isinstance(currency, str) and currency else None


def _stated_cost(posting: Any) -> tuple[Decimal, Decimal] | None:
    """What a posting's units cost as its cost states it, and half that number's last digit; None for no number."""
    spec, units = posting.cost, abs(posting.units.number)
    per = spec.number_per if isinstance(spec.number_per, Decimal) else None
    total = spec.number_total if isinstance(spec.number_total, Decimal) else None
    if per is None and total is None:
        return None
    # `{{1000.00 USD}}` parses with a per-unit 0 beside its total.
    numbers = [(per, units)] if per is not None and (per or total is None) else []
    numbers += [(total, Decimal(1))] if total is not None else []
    return (
        sum((number * count for number, count in numbers), Decimal(0)),
        sum((count * Decimal(1).scaleb(_exponent(number)) / 2 for number, count in numbers), Decimal(0)),
    )


def _recosted(added: list[Any], lots: list[MovedLot]) -> bool:
    """Whether the postings adding the moved commodity back state another total cost than the lots carried.

    A transfer or a split keeps the total; one bought back at another cost
    realizes the difference, as a sale with a price and a repurchase does.
    A cost left for booking to fill takes it from the other legs, so only
    stated numbers count, each within half its last digit.
    """
    moved: dict[str, Decimal] = {}
    for lot in lots:
        moved[lot.cost.currency] = moved.get(lot.cost.currency, Decimal(0)) + lot.units * lot.cost.number
    stated: dict[str, Decimal] = {}
    slack: dict[str, Decimal] = {}
    for posting in added:
        currency = _cost_currency(posting) or next(iter(moved))
        if (cost := _stated_cost(posting)) is None:
            return False
        stated[currency] = stated.get(currency, Decimal(0)) + cost[0]
        slack[currency] = slack.get(currency, Decimal(0)) + cost[1]
    return any(
        abs(stated.get(currency, Decimal(0)) - moved.get(currency, Decimal(0))) > slack.get(currency, Decimal(0))
        for currency in {*moved, *stated}
    )


def _books_difference(
    entry: Any,
    booked: Iterable[Any],
    added: list[Any],
    lots: list[MovedLot],
    bought: list[Any],
    income: str,
    expenses: str,
) -> bool:
    """Whether an entry books as income what its units come back at over the cost of the `lots` that left (w1/704).

    Then the lots were sold and bought back. That difference is what selling
    them at the cost their units come back at realizes, and an income account
    takes it, or a loss an expense account: at least half of it, as the sale
    may be at another price than the purchase, or net of a fee. When cash,
    another lot or equity takes most of it, nothing is realized, and the
    units keep their dates: a return of capital, a spin-off, a cost restated.
    A dividend, a fee or the gain on a fraction beside one takes little of
    it, or goes the other way, and a dividend that pays for the units
    `bought` beside it takes none.

    `booked` is the entry's postings at cost, its reductions with their lots'.
    """

    def states(leg: Any) -> bool:
        # Asked of the leg, not by looking it up in a list: Beancount cannot
        # compare one given no amount with another of its account (w1/712).
        return isinstance(getattr(leg.units, "number", None), Decimal)

    legs = [*booked, *(leg for leg in entry.postings if leg.cost is None)]
    numbered = [leg for leg in legs if states(leg)]
    default = lots[0].cost.currency
    currencies = {lot.cost.currency for lot in lots} | {_cost_currency(posting) or default for posting in added}
    out, back = sum(lot.units for lot in lots), sum(posting.units.number for posting in added)
    cost = sum((_stated_cost(posting) or (Decimal(0),))[0] for posting in added)
    realized = Fraction(cost) * Fraction(out) / abs(Fraction(back))
    realized -= sum(Fraction(lot.units) * Fraction(lot.cost.number) for lot in lots)
    if back < 0:
        realized = -realized  # A short: bought back at more than it was sold for is a loss.
    paid = [stated for posting in bought if (stated := _stated_cost(posting))]
    for roots in ((income,), (income, expenses)):
        gains: dict[str, Decimal] = {}
        for leg in legs:
            if leg.account.split(":", 1)[0] not in roots:
                continue
            # A leg given no amount takes what the others leave.
            taken = _left_over([leg] if states(leg) else numbered)
            if taken is None:
                return True  # A cost or price left for booking to work out: no telling what the leg takes.
            for currency, number in taken.items():
                gain = -number if states(leg) else number
                digit = Decimal(1).scaleb(_exponent(number))
                if not any(abs(gain - price) <= slack + digit for price, slack in paid):
                    gains[currency] = gains.get(currency, Decimal(0)) + gain
        if len(currencies) > 1:
            if any(gains.values()):
                return True  # Bought back in another currency: no one difference to compare.
        elif realized and Fraction(gains.get(default, 0)) / realized >= Fraction(1, 2):
            return True
    return False


def _trimmed(total: Decimal) -> Decimal:
    """`total` without the zeros units times a 28-digit cost end in: `411.48`, not `411.4800000000000000000000000`."""
    if _exponent(total) >= -10:
        return total
    short = total.normalize()
    return short if _exponent(short) < -2 else short.quantize(Decimal("0.01"))


def _exponent(number: Decimal) -> int:
    """The power of ten of `number`'s last digit."""
    exponent = number.as_tuple().exponent
    return exponent if isinstance(exponent, int) else 0


def _whole_lots(added: list[Any]) -> list[Any]:
    """`added` with the two postings `_total_cost_legs` writes for a lot read as that lot (w1/701).

    The costs of `29 VTI {33.33 USD, 2025-01-10}` and `1 VTI {33.43 USD,
    2025-01-10}` are no lot's; the 1000.00 USD they come to is.
    """
    from beancount.core.amount import Amount
    from beancount.core.position import Cost, CostSpec

    whole: list[Any] = []
    for posting in added:
        pair, spec = [*whole[-1:], posting], posting.cost
        costs = [cost[0] for leg in pair if (cost := _stated_cost(leg)) is not None]
        if len(costs) == 2 and spec.date and _cost_currency(posting):
            units, total = sum((leg.units.number for leg in pair), Decimal(0)), sum(costs, Decimal(0))
            # The cost per unit is rounded to the total's last digit, so it says how the total was written.
            with suppress(InvalidOperation, TypeError):
                total = total.quantize(pair[0].cost.number_per) if total else total
            lot = Cost(Decimal(0), spec.currency, spec.date, spec.label)
            legs = _total_cost_legs(posting.account, units, posting.units.currency, lot, total) if units else []
            if [(leg.account, leg.units, leg.cost) for leg in _booked_legs(legs)] == [
                (leg.account, leg.units, Cost(leg.cost.number_per, leg.cost.currency, leg.cost.date, leg.cost.label))
                for leg in pair
            ]:
                spec = CostSpec(None, total, spec.currency, spec.date, spec.label, False)
                whole[-1] = posting._replace(units=Amount(units, posting.units.currency), cost=spec)
                continue
        whole.append(posting)
    return whole


#: How many mixes of lots are tried for the one a posting's cost averages.
_LOT_MIXES = 1000


@dataclass
class _LotShares:
    """The moved lots as they are handed out to the postings that add the commodity back (w1/701)."""

    added: list[Any]
    lots: list[MovedLot]  # in the order they leave
    left: list[Fraction]  # the units of each not handed out yet
    parts: list[dict[int, Fraction]]  # the units each posting takes, by lot
    transfer: bool  # each unit that arrives is one that left, as in a split it is not
    stated: list[tuple[Decimal, Decimal] | None]  # each posting's `_stated_cost`

    @classmethod
    def of(cls, added: list[Any], lots: list[MovedLot], transfer: bool | None = None) -> _LotShares:
        """None handed out yet, in a transfer when as many units arrive as leave or `transfer` says so."""
        if transfer is None:
            transfer = sum(lot.units for lot in lots) == sum(abs(posting.units.number) for posting in added)
        left = [Fraction(lot.units) for lot in lots]
        return cls(added, lots, left, [{} for _ in added], transfer, [_stated_cost(posting) for posting in added])

    def needs(self) -> dict[int, Fraction]:
        """The old units each posting with no lot yet stands for: its own units, or in a split its share of the rest."""
        asked = {at: Fraction(abs(self.added[at].units.number)) for at, taken in enumerate(self.parts) if not taken}
        if self.transfer:
            return asked
        ratio = sum(self.left) / (sum(asked.values()) or Fraction(1))
        return {at: units * ratio for at, units in asked.items()}

    def taken(self, part: Mapping[int, Fraction]) -> list[MovedLot]:
        """The lots in `part`, each of the size it takes."""
        sizes = {
            lot: self.lots[lot].units if units == self.lots[lot].units else Decimal(units.numerator) / units.denominator
            for lot, units in part.items()
        }
        return [replace(self.lots[lot], units=units) for lot, units in sizes.items()]

    def missed(self, at: int, part: Mapping[int, Fraction]) -> Fraction:
        """By how much a posting's stated cost, if it states one, misses what those units cost."""
        owed = sum((units * Fraction(self.lots[lot].cost.number) for lot, units in part.items()), Fraction(0))
        cost = self.stated[at]
        return Fraction(0) if cost is None else abs(Fraction(cost[0]) - owed)

    def costs(self, at: int, part: Mapping[int, Fraction]) -> bool:
        """Whether a posting's stated cost is what those units cost, within its last digit."""
        cost, currency = self.stated[at], _cost_currency(self.added[at])
        return (
            cost is not None
            and self.missed(at, part) <= cost[1]
            and all(currency in (None, self.lots[lot].cost.currency) for lot in part)
        )

    def named(self, at: int, lot: int) -> bool:
        """Whether a lot has the date and label a posting names, if it names any."""
        spec, held = self.added[at].cost, self.lots[lot].cost
        return (not spec.date or spec.date == held.date) and (not spec.label or spec.label == held.label)

    def draw(self, need: Fraction, order: Iterable[int]) -> dict[int, Fraction]:
        """`need` units from the lots in `order`, by lot; none when they hold too few."""
        # A split's new units are rounded where a share of them does not end, so a lot all but used up is.
        close = 0 if self.transfer else need / 100_000
        part: dict[int, Fraction] = {}
        for lot in order:
            if units := self.left[lot]:
                part[lot] = units if abs(units - need) <= close else min(need, units)
                need -= part[lot]
            if need <= close:
                break
        return {} if need > close else part

    def give(self, at: int, part: dict[int, Fraction]) -> None:
        """Hand a posting those units, if any."""
        self.parts[at] = part
        for lot, units in part.items():
            self.left[lot] -= units

    def give_named(self) -> None:
        """Hand out the lots that postings name by cost, date or label, and those a cost averages."""
        every = range(len(self.lots))
        dated = {at for at, posting in enumerate(self.added) if posting.cost.date or posting.cost.label}
        for by_cost, by_date in ((True, True), (True, False), (False, True)):
            needs = self.needs()
            found = {
                at: [
                    lot
                    for lot in every
                    if (self.costs(at, {lot: need}) if by_cost else at in dated)
                    and (self.named(at, lot) or not by_date)
                ]
                for at, need in needs.items()
            }
            # A date tells more than a cost, and the posting with the fewest lots to choose from goes first.
            for at in sorted(found, key=lambda at: (at not in dated, len(found[at]), at)):
                # Lots the cost cannot tell apart within its last digit stay in order, but for one it is exactly.
                missed = {lot: self.missed(at, {lot: needs[at]}) for lot in found[at]}
                nearest = sorted(missed, key=lambda lot: bool(missed[lot]) if by_cost else missed[lot])
                self.give(at, self.draw(needs[at], nearest))
        # A broker rounds a split's new units, so a total may be a whole lot's where the units are not its share.
        for at in self.needs():
            whole = [lot for lot in every if self.left[lot] == self.lots[lot].units]
            paid = [lot for lot in whole if self.costs(at, {lot: self.left[lot]})]
            if paid and not self.transfer:
                lot = min(paid, key=lambda lot: not self.named(at, lot))
                self.give(at, {lot: self.left[lot]})
        for at, need in self.needs().items():
            if self.stated[at] is None:
                continue
            mixes = itertools.chain.from_iterable(itertools.combinations(every, size) for size in every[2:])
            orders = itertools.chain((every[start:] for start in every), itertools.islice(mixes, _LOT_MIXES))
            parts = (self.draw(need, order) for order in orders)
            self.give(at, next((part for part in parts if part and self.costs(at, part)), {}))

    def give_rest(self) -> None:
        """Hand out what is left in the order it leaves."""
        for at, need in self.needs().items():
            self.give(at, self.draw(need, range(len(self.lots))))

    def give_ranked(self, whole_first: bool) -> None:
        """Hand out the lots postings name by date or label, then the cheapest to the posting at the least per unit.

        A cut per unit, or in proportion, leaves the lots in that order
        (w1/704). With `whole_first`, a posting takes a lot of just its units
        before others.
        """
        ranked = sorted(range(len(self.lots)), key=lambda lot: self.lots[lot].cost.number)
        for at, need in self.needs().items():
            if self.added[at].cost.date or self.added[at].cost.label:
                self.give(at, self.draw(need, [lot for lot in ranked if self.named(at, lot)]))
        needs = self.needs()
        for at in sorted(needs, key=lambda at: Fraction((self.stated[at] or (0,))[0]) / needs[at]):
            need = needs[at]
            order = sorted(ranked, key=lambda lot: self.left[lot] != need) if whole_first else ranked
            self.give(at, self.draw(need, order))

    @property
    def strain(self) -> Fraction:
        """How far the costs stated are from the lots', least where each unit's cost changed by the same amount."""
        return sum(
            (self.missed(at, part) ** 2 / sum(part.values()) for at, part in enumerate(self.parts) if part), Fraction(0)
        )

    @property
    def pieces(self) -> list[list[MovedLot]]:
        """The old units behind each posting, as the lots they come out of, oldest first."""
        pieces: list[list[MovedLot]] = []
        for part in self.parts:
            merged: dict[tuple[str, Any], MovedLot] = {}
            for lot in self.taken(part):
                place = (lot.account, lot.cost)
                merged[place] = replace(lot, units=merged[place].units + lot.units) if place in merged else lot
            pieces.append(sorted(merged.values(), key=lambda lot: lot.cost.date or datetime.date.min))
        return pieces

    @property
    def agreement(self) -> tuple[bool, int, int, int]:
        """How well the shares fit what the postings state: each takes a lot, at its cost, of its date, to the digit."""
        places = list(enumerate(self.parts))
        return (
            all(self.parts),
            sum(self.stated[at] is None or self.costs(at, part) for at, part in places),
            sum(all(self.named(at, lot) for lot in part) for at, part in places),
            sum(not self.missed(at, part) for at, part in places),
        )


def _best_shares(added: list[Any], lots: list[MovedLot], transfer: bool | None = None) -> _LotShares:
    """The moved `lots`, which come in the order they leave, handed out to the postings that add the commodity (w1/701).

    They go out in that order unless another way agrees better with the
    costs, dates and labels the postings state. That way, a posting takes the
    lot it names, or those its cost averages, and the ones that name none
    share the rest in order.
    """
    in_order, by_name = _LotShares.of(added, lots, transfer), _LotShares.of(added, lots, transfer)
    in_order.give_rest()
    by_name.give_named()
    by_name.give_rest()
    return max(in_order, by_name, key=lambda shares: shares.agreement)


def _not_spent(entry: Any, leaving: list[tuple[int, MovedLot]], expenses: str) -> list[tuple[int, MovedLot]]:
    """`leaving`, lots by the line of the posting that gives them up, less those an expense takes at cost (w1/704).

    A fee paid in the coin beside a purchase of it, or shares given away: they
    are gone, so what the entry adds does not bring them back.
    """
    spent = [
        leg.units.number
        for leg in entry.postings
        if leg.cost is None and leg.price is None and isinstance(getattr(leg.units, "number", None), Decimal)
        if leg.account.split(":", 1)[0] == expenses
    ]
    worth: dict[int, Decimal] = {}
    for line, lot in leaving:
        worth[line] = worth.get(line, Decimal(0)) + lot.units * lot.cost.number
    gone = {
        line
        for line, cost in worth.items()
        if any(abs(cost - number) <= Decimal(1).scaleb(_exponent(number)) / 2 for number in spent)
    }
    return [(line, lot) for line, lot in leaving if line not in gone]


def _nearest_shares(added: list[Any], lots: list[MovedLot]) -> _LotShares:
    """The moved `lots` handed out to postings that bring them back at other costs, each to the one nearest (w1/704).

    They go out in the order they leave unless a posting names its lot's date
    or label, or the lots taken by cost come nearer the costs stated.
    """
    ways = [_LotShares.of(added, lots) for _ in range(3)]
    ways[0].give_rest()
    ways[1].give_ranked(whole_first=True)
    ways[2].give_ranked(whole_first=False)
    return max(ways, key=lambda shares: (all(shares.parts), shares.agreement[2], -shares.strain))


def _bought_beside(added: list[Any], lots: list[MovedLot]) -> list[Any]:
    """The undated postings of `added` that buy units beside the move of `lots` (w1/704).

    A posting that writes a date stands for units that moved, or is a lot
    dated on purpose. Of the others, the ones that are part of the move are
    those with which the entry reads best: every posting costs what its lots
    did (a transfer or a split); else as many units come back as left, or one
    posting for each of several lots, all in one ratio; and of such readings,
    the one whose costs are nearest the lots'. Where there is none, a posting
    with a date leaves the others bought, and so does a cost above the lots';
    a split beside a return of capital costs less.
    """
    undated = [posting for posting in added if not posting.cost.date]
    whole, recosted = sum(lot.units for lot in lots), _recosted(added, lots)
    if (
        not undated
        or any(_stated_cost(posting) is None for posting in added)
        or (not recosted and sum(abs(posting.units.number) for posting in added) == whole)
    ):
        return []
    held: dict[tuple[str, Any], Decimal] = {}
    for lot in lots:
        held[lot.account, lot.cost] = held.get((lot.account, lot.cost), Decimal(0)) + lot.units

    def even(back: list[Any]) -> bool:
        units = sorted(abs(posting.units.number) for posting in back)
        ratios = {Fraction(new) / Fraction(old) for new, old in zip(units, sorted(held.values()), strict=False)}
        return sum(units) == whole or (len(units) == len(held) > 1 and len(ratios) == 1)

    def over(back: list[Any]) -> Decimal:
        stated = sum(cost[0] for posting in back if (cost := _stated_cost(posting)))
        return stated - sum((lot.units * lot.cost.number for lot in lots), Decimal(0))

    def reads(back: list[Any]) -> tuple[bool, bool, Fraction]:
        shares = _nearest_shares(back, lots)
        costs = enumerate(shares.stated)
        fits = all(cost and shares.missed(at, shares.parts[at]) <= 2 * cost[1] for at, cost in costs)
        return fits, even(back), -shares.strain

    if reads(added)[0]:
        return []
    ways = itertools.chain.from_iterable(itertools.combinations(undated, size) for size in range(len(added)))
    tried = [
        (bought, [posting for posting in added if not any(posting is other for other in bought)])
        for bought in itertools.islice(ways, _LOT_MIXES)
    ]
    clear = [(bought, back) for bought, back in tried if even(back) or not _recosted(back, lots)]
    # Each reading hands out every lot, so of many only those that cost about what the lots did are read.
    clear.sort(key=lambda way: abs(over(way[1])))
    limit = 1 + 100 * _LOT_MIXES // (len(added) * len(lots))
    readings = [(reads(back), bought) for bought, back in clear[:limit]]
    best, bought = max(readings, key=lambda reading: reading[0], default=((False, False), ()))
    if any(best[:2]):
        return list(bought)
    if not recosted:
        return []  # A split whose costs are rounded further than their digits.
    cheaper = [(reads(back), bought) for bought, back in tried[:limit] if over(back) <= 0]
    if not cheaper or len(undated) < len(added):
        return undated
    return list(max(cheaper, key=lambda reading: reading[0])[1])


def _without_trades(entry: Any, added: list[Any], lots: list[MovedLot]) -> tuple[list[Any], list[MovedLot]]:
    """`added` and `lots` less the units a transaction buys, or gives up for good, beside its move (w1/701).

    Counted in, they made the move a split: `10 VTI {}` beside `5 VTI {200.00
    USD}` bought for cash was told to carry two thirds of its lot's cost. A
    posting is a purchase when its cost is no moved lot's and either its date
    is none's too or the units arrive in full without it. Where fewer units
    arrive in other accounts than left, at costs that do not make up for it,
    and the legs without a cost take the difference, the rest is given up.
    """
    adding = sum((abs(posting.units.number) for posting in added), Decimal(0))
    over = sum((lot.units for lot in lots), Decimal(0)) - adding
    if not over:
        return added, lots
    shares = _best_shares(added, lots)
    strange = [
        posting
        for at, posting in enumerate(added)
        if shares.stated[at] is not None
        and not shares.costs(at, shares.parts[at])
        and posting.cost.date not in {lot.cost.date for lot in lots}
        and not any(shares.costs(at, {lot: Fraction(abs(posting.units.number))}) for lot in range(len(lots)))
    ]
    undated = [posting for posting in strange if not posting.cost.date]
    for bought in ([posting for posting in strange if posting.cost.date], undated):
        rest = [posting for posting in added if not any(posting is other for other in bought)]
        whole = over + sum(abs(posting.units.number) for posting in bought) == 0
        if bought and rest and (whole or bought is not undated):
            return _without_trades(entry, rest, lots)
    if over < 0 or not _pays_out(entry) or {leg.account for leg in added} & {lot.account for lot in lots}:
        return added, lots
    kept = _best_shares(added, lots, transfer=True)
    if (kept.agreement, -kept.strain) < (shares.agreement, -shares.strain):
        return added, lots  # The costs stated are a split's, or nearer one's.
    moved = [
        replace(lot, units=lot.units - Decimal(left.numerator) / left.denominator)
        for lot, left in zip(lots, kept.left, strict=True)
        if left != lot.units
    ]
    if all(not left or left == lot.units for lot, left in zip(lots, kept.left, strict=True)):
        return added, moved
    # What no posting takes is part of a lot, though whole lots may come to the difference: those are given up.
    every = range(len(lots))
    spent = itertools.chain.from_iterable(itertools.combinations(every, size) for size in every[1:])
    moves = [
        [lot for at, lot in enumerate(lots) if at not in gone]
        for gone in itertools.islice(spent, _LOT_MIXES)
        if sum(lots[at].units for at in gone) == over
    ]
    tried = moves[: _LOT_MIXES // len(lots)]
    return added, max(tried, key=lambda whole: _best_shares(added, whole).agreement, default=moved)


def _pays_out(entry: Any) -> bool:
    """Whether a transaction's legs with no cost take in or give out anything on their own."""
    totals: dict[str, Decimal] = {}
    for posting in entry.postings:
        if posting.cost is None:
            number = getattr(posting.units, "number", None)
            if posting.price is not None or not isinstance(number, Decimal):
                return True
            totals[posting.units.currency] = totals.get(posting.units.currency, Decimal(0)) + number
    return any(totals.values())


def _shared_costs(added: list[Any], lots: list[MovedLot], pieces: list[list[MovedLot]]) -> list[list[Decimal]]:
    """What each of the `pieces` cost, so that those of one lot sum to what it cost.

    A posting's share of a lot need not end: 20 of the 30 new units of a
    3-for-1 split stand for 6.67 of 10 old ones. Such a cost is rounded to
    the lot's last digit, or kept as the posting states it when that is as
    near, and the last posting with none takes the rest (w1/701).
    """
    costs = [[lot.units * lot.cost.number for lot in taken] for taken in pieces]
    places: dict[tuple[str, Any], list[tuple[int, int]]] = {}
    for at, taken in enumerate(pieces):
        for part, lot in enumerate(taken):
            places.setdefault((lot.account, lot.cost), []).append((at, part))
    for (account, cost), shares in places.items():
        if all(_exponent(pieces[at][part].units) > -20 for at, part in shares):
            continue
        owed = _trimmed(sum(lot.units for lot in lots if (lot.account, lot.cost) == (account, cost)) * cost.number)
        digit = Decimal(1).scaleb(max(_exponent(owed), -10))
        kept = {
            (at, part): cost_stated[0]
            for at, part in shares
            if len(pieces[at]) == 1
            and (cost_stated := _stated_cost(added[at])) is not None
            and abs(cost_stated[0] - costs[at][part]) < digit * len(shares)
        }
        if len(kept) == len(shares) and sum(kept.values()) != owed:
            kept = {place: stated for place, stated in kept.items() if added[place[0]].cost.date}
        *rounded, last = [place for place in shares if place not in kept] or [shares[-1]]
        kept |= {(at, part): costs[at][part].quantize(digit) for at, part in rounded}
        kept.setdefault(last, owed - sum(kept.values()))
        for (at, part), number in kept.items():
            costs[at][part] = number
    return costs


def _shared_units(posting: Any, taken: list[MovedLot]) -> list[Decimal]:
    """A posting's units shared out over the lots it takes, in proportion to what it takes of each."""
    units, old = abs(posting.units.number), sum((lot.units for lot in taken), Decimal(0))
    short = Decimal(1).scaleb(min(_exponent(units), 0) - 6)
    shares = [
        _exact_quotient(units * lot.units, old) or (units * lot.units / old).quantize(short) for lot in taken[:-1]
    ]
    return [*shares, units - sum(shares, Decimal(0))]


def _dated_legs(
    added: list[Any], lots: list[MovedLot], *, recosted: bool = False
) -> list[tuple[list[str], list[str], list[str]]]:
    """For each posting that adds the moved commodity, the postings that keep the moved lots' costs and dates.

    `_best_shares` says which of the `lots`, given in the order they leave,
    are behind each posting. A transfer adds what it moved, so each leg names
    its lot's cost per unit; a split adds another number of units for the
    same total, so each leg names that total in the total-cost form, or two
    lots whose costs sum to it where it does not divide evenly into the units
    (w1/556); those totals come back beside the legs. A posting that takes
    one lot and states its own cost keeps that cost, with the lot's date,
    unless it misses what the moved units cost, as `30 VTI {33.3333 USD}`
    misses 1000.00 USD by 0.0010: then the legs carry the lot's own cost, and
    what the stated one came to comes back beside them (w1/558). When the
    move is `recosted`, by a return of capital or a spin-off, each leg keeps
    the cost stated instead (w1/704).
    """
    if recosted:
        shares = _nearest_shares(added, lots)
        return [_recosted_legs(posting, taken) for posting, taken in zip(added, shares.pieces, strict=True)]
    shares = _best_shares(added, lots)
    transfer, pieces = shares.transfer, shares.pieces
    legs: list[tuple[list[str], list[str], list[str]]] = []
    for posting, taken, costs in zip(added, pieces, _shared_costs(added, lots, pieces), strict=True):
        commodity = posting.units.currency
        written: list[str] = []
        uneven: list[str] = []
        restated: list[str] = []
        for lot, owed, share in zip(taken, costs, _shared_units(posting, taken), strict=True):
            signed = -share if posting.units.number < 0 else share
            cost, total = lot.cost, None if transfer else owed
            typed = _typed_cost(posting.cost, lot.cost) if len(taken) == 1 else None
            if typed is not None:
                spec, whole = typed
                stated = spec.number * share if whole is None else whole
                # Booking spreads a total over the units, and that is the cost a lot bought for a total has.
                spread = whole is not None and whole / share * share == owed
                if spec.currency == lot.cost.currency and (stated == owed or (transfer and spread)):
                    cost, total = typed
                    if transfer and total is not None:
                        written.append(f"{posting.account} {format(signed, 'f')} {commodity} {_lot_spec(cost, total)}")
                        continue
                else:
                    cost = spec._replace(number=lot.cost.number, currency=lot.cost.currency)
                    how = f"at {format(spec.number, 'f')} {spec.currency} come to" if whole is None else "come to"
                    if spec.currency != lot.cost.currency or not spread:
                        restated.append(
                            f"{format(share, 'f')} {commodity} {how} {format(stated, 'f')} {spec.currency}"
                            f"{'' if whole is None else ' in all'}, not the {format(owed, 'f')} {lot.cost.currency} "
                            "the moved units cost"
                        )
            if total is None:
                written.append(f"{posting.account} {format(signed, 'f')} {commodity} {_lot_spec(cost)}")
                continue
            split = _total_cost_legs(posting.account, signed, commodity, cost, total)
            if len(split) > 1:
                uneven.append(f"{format(total, 'f')} {cost.currency} over {format(share, 'f')} {commodity}")
            written.extend(split)
        legs.append((written, uneven, restated))
    return legs


def _recosted_legs(posting: Any, taken: list[MovedLot]) -> tuple[list[str], list[str], list[str]]:
    """`_dated_legs` for one posting that states another cost than its lots `taken` had: that cost, with their dates."""
    spec, commodity = posting.cost, posting.units.currency
    (total, _), units = _stated_cost(posting) or (Decimal(0), None), abs(posting.units.number)
    given = Decimal(0)
    written: list[str] = []
    uneven: list[str] = []
    for lot, share in zip(taken, _shared_units(posting, taken), strict=True):
        cost = lot.cost._replace(
            currency=_cost_currency(posting) or lot.cost.currency, label=spec.label or lot.cost.label
        )
        signed = -share if posting.units.number < 0 else share
        if isinstance(spec.number_per, Decimal) and not isinstance(spec.number_total, Decimal):
            cost = cost._replace(number=spec.number_per)
            written.append(f"{posting.account} {format(signed, 'f')} {commodity} {_lot_spec(cost)}")
            continue
        owed = total - given if lot is taken[-1] else (total * share / units).quantize(total)
        given += owed
        split = _total_cost_legs(posting.account, signed, commodity, cost, owed)
        if len(split) > 1:
            uneven.append(f"{format(owed, 'f')} {cost.currency} over {format(share, 'f')} {commodity}")
        written.extend(split)
    return written, uneven, []


def _undated_swap(
    entry: Any, given: Mapping[int, list[Any]], arriving: Mapping[int, tuple[Any, Any]], options: Mapping[str, Any]
) -> UndatedSwap | None:
    """What `entry`, which gives lots up with no price for units at cost, is told of the dates of those units (w1/708).

    By line, `given` is what each posting takes out of its lots as booked, and
    `arriving` each other posting as booked and as written.

    None when every new unit of another commodity has a date or takes the
    place of a lot of the entry's own day, and when money is on either side: a
    currency held at cost, or units that cost exactly one each, as a money
    market fund or a stablecoin does. That is a purchase or a sale.
    """
    from beancount.core.interpolate import compute_residual, infer_tolerances

    from bea_engine.csv_mapper import _iso_currencies

    leaving = [leg for legs in given.values() for leg in sorted(legs, key=lambda leg: leg.cost.date)]
    old, new = {leg.units.currency for leg in leaving}, {leg.units.currency for leg, _ in arriving.values()}
    written = {line: leg for line, (_, leg) in arriving.items()}
    undated = [line for line, leg in written.items() if leg.units.currency not in old and not leg.cost.date]
    ways = [{leg.units.number.compare(0) for leg in legs} for legs in (leaving, written.values())]
    if (
        not undated
        or ways not in ([{-1}, {1}], [{1}, {-1}])
        or any(leg.cost.number == 1 for leg in (*leaving, *(leg for leg, _ in arriving.values())))
        or not (old | new).isdisjoint({*(options.get("operating_currency") or ()), *_iso_currencies()})
    ):
        return None
    lots: dict[tuple[Any, ...], MovedLot] = {}
    for leg in leaving:
        place = (leg.account, leg.units.currency, leg.cost)
        lot = MovedLot(leg.account, abs(leg.units.number), leg.units.currency, leg.cost)
        lots[place] = replace(lot, units=lot.units + lots[place].units) if place in lots else lot
    legs: list[str] = []
    uneven: list[str] = []
    # Of numbers too wide to share out, the lots alone are named.
    with suppress(ArithmeticError):
        shares = _swap_shares(list(lots.values()), written, undated)
        if shares is not None:
            if all(cost.date == entry.date for share in shares.values() for cost, _, _ in share):
                return None
            offered = {line: _carrying_legs(written[line], shares[line]) for line in undated}
            # In place of the postings typed, they balance as those do, to the last digit of a cost.
            postings: list[Any] = []
            for line in (posting.meta["lineno"] for posting in entry.postings):
                postings += given.get(line) or (
                    _booked_legs(offered[line][0]) if line in offered else [arriving[line][0]]
                )
            tolerances = infer_tolerances(postings, options)  # type: ignore[no-untyped-call]
            if compute_residual(postings).is_small(tolerances):  # type: ignore[no-untyped-call]
                legs = [leg for own, _ in offered.values() for leg in own]
                uneven = [total for _, totals in offered.values() for total in totals]
    return UndatedSwap(
        entry.meta["lineno"],
        entry.date,
        tuple(written[line] for line in undated),
        tuple(lots.values()),
        tuple(legs),
        tuple(uneven),
    )


# A lot behind new units, as its cost, with how many of the units are its own and what those cost in all.
_LotShare = tuple[Any, Decimal, Decimal]


def _swap_shares(
    lots: list[MovedLot], arriving: Mapping[int, Any], undated: Collection[int]
) -> dict[int, list[_LotShare]] | None:
    """The lots behind each of a swap's `undated` postings, by line; None where the entry does not say (w1/708).

    Each cost currency balances on its own, and where each account does too,
    as in one ticker change written for several accounts, its lots stay there.
    """
    shares: dict[int, list[_LotShare]] = {}
    for currency in {lot.cost.currency for lot in lots}:
        held = [lot for lot in lots if lot.cost.currency == currency]
        taken = {line: leg for line, leg in arriving.items() if leg.cost.currency == currency}
        sides = [
            (
                [lot for lot in held if lot.account == account],
                {line: leg for line, leg in taken.items() if leg.account == account},
            )
            for account in {lot.account for lot in held}
        ]
        if sum(len(legs) for _, legs in sides) < len(taken) or not all(_evens_out(*side) for side in sides):
            sides = [(held, taken)]
        for given, legs in sides:
            new = [line for line in legs if line in undated]
            found = _carried_shares(
                given, [leg for line, leg in legs.items() if line not in new], [legs[line] for line in new]
            )
            if found is None:
                return None
            shares |= zip(new, found, strict=True)
    return shares if len(shares) == len(undated) else None


def _evens_out(lots: list[MovedLot], arriving: Mapping[int, Any]) -> bool:
    """Whether units cost what `lots` did, within a last digit; one whose cost is left open takes the difference."""
    costs = [_stated_cost(leg) for leg in arriving.values()]
    off = sum((lot.units * lot.cost.number for lot in lots), Decimal(0)) - sum(cost[0] for cost in costs if cost)
    return bool(costs) and (None in costs or abs(off) <= sum(cost[1] for cost in costs if cost))


def _carried_shares(lots: list[MovedLot], dated: list[Any], undated: list[Any]) -> list[list[_LotShare]] | None:
    """`_swap_shares` for `lots` given up for `dated` and `undated` units that cost the same in all.

    Lots of one date give it to every posting. Otherwise the cost that comes
    back with a lot's date, as the old shares' does in a spin-off, is that
    lot's, and the rest of each lot goes over to the undated units: to the
    posting whose cost says so, or to them all alike, since each old share is
    given what the next one is.
    """
    stated = [_stated_cost(leg) for leg in undated]
    rest = [lot.units * lot.cost.number for lot in lots]
    returned = [(leg, _stated_cost(leg)) for leg in dated]
    # Booking fills the one cost left open with what the others leave.
    others = [cost for cost in [*stated, *(cost for _, cost in returned)] if cost]
    left = _to_cents(sum(rest, Decimal(0)) - sum(cost[0] for cost in others))
    totals = [left if cost is None else cost[0] for cost in stated]
    if len({lot.cost.date for lot in lots}) > 1:
        back = [Decimal(0)] * len(lots)
        beside: list[set[str]] = [set() for _ in lots]
        for leg, cost in returned:
            fits = [at for at, lot in enumerate(lots) if lot.cost.date == leg.cost.date]
            if len(fits) > 1:
                fits = [
                    at
                    for at in fits
                    if lots[at].account == leg.account and leg.cost.label in (None, lots[at].cost.label)
                ]
            if len(fits) != 1 or cost is None:
                return None
            rest[fits[0]] -= cost[0]
            beside[fits[0]].add(leg.units.currency)
            if leg.units.currency == lots[fits[0]].currency:
                back[fits[0]] += abs(leg.units.number)
        if min(rest) < -_DUST:
            return None
        kept = [at for at, cost in enumerate(rest) if cost > _DUST]
        alike = {(lots[at].currency, Fraction(back[at]) / Fraction(lots[at].units)) for at in kept}
        shared = any(leg.units.currency in beside[at] for at in kept for leg in undated)
        lots, rest = [lots[at] for at in kept], [rest[at] for at in kept]
        if len({lot.cost.date for lot in lots}) > 1 and (len(alike) > 1 or shared):
            return None
    if not lots:
        return None  # New units that cost nothing.
    if len({lot.cost.date for lot in lots}) == 1:
        cost = lots[0].cost if len(lots) == 1 else lots[0].cost._replace(label=None)
        return [[(cost, abs(leg.units.number), total)] for leg, total in zip(undated, totals, strict=True)]
    commodities = {leg.units.currency for leg in undated}
    if len(commodities) == 1 < len(undated):
        per = [_exact_quotient(cost, lot.units) for lot, cost in zip(lots, rest, strict=True)]
        if all(per):
            own = [replace(lot, cost=lot.cost._replace(number=number)) for lot, number in zip(lots, per, strict=True)]
            shares = _best_shares(undated, own)
            if shares.agreement[:2] == (True, len(undated)):
                pieces = shares.pieces
                costs = _shared_costs(undated, own, pieces)
                return [
                    [(lot.cost, *share) for lot, *share in zip(taken, _shared_units(leg, taken), paid, strict=True)]
                    for leg, taken, paid in zip(undated, pieces, costs, strict=True)
                ]
    elif len(commodities) < len(undated):
        return None
    split: list[list[Decimal]] = []
    for at, total in enumerate(totals):
        owed = [cost - sum(paid[lot] for paid in split) for lot, cost in enumerate(rest)]
        if at < len(totals) - 1:
            digit = Decimal(1).scaleb(max(-10, min(_exponent(total), -2)))
            owed = [(cost * total / sum(rest)).quantize(digit) for cost in rest[:-1]]
            owed.append(total - sum(owed))
        split.append(owed)
    if min(map(min, split)) <= 0:
        return None
    return [
        [(lot.cost, *share) for lot, *share in zip(lots, _shared_units(leg, lots), paid, strict=True)]
        for leg, paid in zip(undated, split, strict=True)
    ]


def _carrying_legs(leg: Any, shares: list[_LotShare]) -> tuple[list[str], list[str]]:
    """`leg` written once for each lot whose `shares` it is, with that lot's date, and the totals split in two (w1/708).

    One lot leaves the cost as typed.
    """
    written: list[str] = []
    uneven: list[str] = []
    for lot, units, total in shares:
        cost = lot._replace(label=leg.cost.label or lot.label)
        signed = f"{leg.account} {'-' if leg.units.number < 0 else ''}{format(units, 'f')} {leg.units.currency}"
        if len(shares) == 1 and (typed := _typed_cost(leg.cost, cost)) is not None:
            written.append(f"{signed} {_lot_spec(*typed)}")
            break
        total = _to_cents(total)
        each = _exact_quotient(total, units)
        if each is not None and _exponent(each.normalize()) >= -10:
            places = min(_exponent(each.normalize()), max(_exponent(total), -2))
            own = [f"{signed} {_lot_spec(cost._replace(number=each.quantize(Decimal(1).scaleb(places))))}"]
        else:
            own = _total_cost_legs(leg.account, units.copy_sign(leg.units.number), leg.units.currency, cost, total)
            if len(own) > 1:
                uneven.append(f"{format(total, 'f')} {cost.currency} over {format(units, 'f')} {leg.units.currency}")
        written += own
    if leg.price is not None and isinstance(leg.price.number, Decimal):
        written = [f"{posting} @ {format(leg.price.number, 'f')} {leg.price.currency}" for posting in written]
    return written, uneven


def _to_cents(number: Decimal) -> Decimal:
    """`number` without the zeros past its cents that multiplying leaves: `45.67`, not `45.67000`."""
    return number.quantize(Decimal(1).scaleb(min(_exponent(number.normalize()), max(_exponent(number), -2))))


def _lots_taken(account: str, held: Iterable[Any], units: Decimal, booking: Any) -> list[MovedLot]:
    """The lots a move of `units` out of `account` takes from the positions `held` there, until they are covered.

    They come in the order the account's booking reduces them, oldest first
    where it picks none (STRICT). Of the lots at one cost and date, the one
    with no label comes last: its spec matches the labeled ones too, so it
    names that lot alone only once they are gone (w1/463).
    """
    from beancount.core.data import Booking

    def order(position: Any) -> tuple[Any, ...]:
        cost = position.cost
        day = (cost.date or datetime.date.min).toordinal()
        first = {Booking.LIFO: -day, Booking.HIFO: -cost.number}.get(booking, day)
        return first, day, cost.number, cost.currency, cost.label is None, cost.label or ""

    taken: list[MovedLot] = []
    for position in sorted((lot for lot in held if lot.cost is not None and lot.units.number > 0), key=order):
        if units <= 0:
            break
        count = min(position.units.number, units)
        taken.append(MovedLot(account, count, position.units.currency, position.cost))
        units -= count
    return taken


def _move_legs(lots: Iterable[MovedLot], into: Iterable[tuple[str, Decimal]]) -> list[Any]:
    """The postings that move `lots` into accounts, each lot's units at its own cost and date on both sides (w1/696).

    `into` is what each account takes, filled lot by lot in the order given;
    a lot whose cost is None is units held with no cost, moved without one.
    A lot that several accounts share leaves in one posting, unless its cost
    per unit is so long that the parts, each rounded to 28 digits, would not
    sum to the whole; then it leaves in one posting for each.
    """
    from beancount.core.amount import Amount
    from beancount.core.data import Posting

    left = [(account, units) for account, units in into if units > 0]
    legs: list[Any] = []
    for lot in lots:
        parts: list[tuple[str, Decimal]] = []
        need = lot.units
        while need > 0 and left:
            account, units = left.pop(0)
            count = min(units, need)
            parts.append((account, count))
            need -= count
            if units > count:
                left.insert(0, (account, units - count))
        if not parts:
            break
        sent = lot.units - need if need else lot.units  # As typed when all of it arrives: `0.2`, not `0.2000`.
        groups = [(sent, parts)]
        if lot.cost is not None and sum((count * lot.cost.number for _, count in parts), -(sent * lot.cost.number)):
            groups = [(count, [(account, count)]) for account, count in parts]
        for out, received in groups:
            for account, number in [(lot.account, -out), *received]:
                legs.append(Posting(account, Amount(number, lot.currency), lot.cost, None, None, None))
    return legs


def _cut_lots(lots: Iterable[MovedLot], units: Decimal) -> tuple[list[MovedLot], list[MovedLot]]:
    """`lots` in two: the first `units` of them, and what is left (w1/703)."""
    first: list[MovedLot] = []
    rest: list[MovedLot] = []
    for lot in lots:
        count = min(lot.units, units)
        units -= count
        if count:
            first.append(replace(lot, units=count))
        if count < lot.units:
            rest.append(replace(lot, units=lot.units - count))
    return first, rest


def _leg_at_cost(leg: Any) -> str:
    """A posting `_move_legs` built, as written: its account, units and lot."""
    cost = "" if leg.cost is None else f" {_lot_spec(leg.cost)}"
    return f"{leg.account} {format(leg.units.number, 'f')} {leg.units.currency}{cost}"


def _transfer_form(legs: Sequence[Any], to: str = "") -> str:
    """The advice to write a transfer as `legs`, which `_move_legs` built, `to` saying which transfer (w1/696)."""
    written = [shlex.quote(_leg_at_cost(leg)) for leg in legs]
    if len({(leg.units.currency, leg.cost) for leg in legs if leg.cost is not None}) > 1:
        named = "each lot in its own postings"
    else:
        named = f"the lot in {'both postings' if len(legs) == 2 else 'each posting'}"
    return f"For a transfer{to}, name {named}: {', '.join(written[:-1])} and {written[-1]}."


def _taken_in_order(account: str, count: int, currency: str, booking: Any, how: str = "moved") -> str:
    """The note that a move's lots are the ones the account's booking takes first, `_lots_taken`'s order."""
    return (
        f"{account} holds {count} {currency} lots, taken here {_first_taken(booking)} first; name the lots that {how} "
        "if they are others."
    )


def _first_taken(booking: Any) -> str:
    """Which lots `_lots_taken` takes first under a booking method."""
    from beancount.core.data import Booking

    return {Booking.LIFO: "newest", Booking.HIFO: "highest cost"}.get(booking, "oldest")


def _names_no_lot(cost: Any) -> bool:
    """Whether a posting's cost as written says nothing about its lot: none at all, or `{}`."""
    return cost is None or not (cost.merge or any(part is not None for part in _cost_terms(cost, None)))


def _spec_matches(posting: Any, cost: Any) -> bool:
    """Whether booking could match a posting's cost, as written, to a lot held at `cost`; one that says nothing does."""
    wanted = _cost_terms(posting.cost, posting.units)
    held = (cost.number, cost.currency, cost.date, cost.label)
    return all(part is None or part == own for part, own in zip(wanted, held, strict=True))


@dataclass(frozen=True)
class _SharedLots:
    """Which lots each posting of a move takes, `given` and `into` in step as `_move_legs` reads them (w1/697)."""

    given: list[MovedLot]
    into: list[tuple[str, Decimal]]
    ordered: set[str]  # the accounts whose lots were picked in their booking's order, no posting naming them
    strayed: bool  # a posting names a lot that holds too few of the units it takes


def _share_lots(
    gives: list[Any], takes: list[Any], lots: list[MovedLot], *, opened_first: bool = True
) -> _SharedLots | None:
    """Share the `lots` held out to the postings that take a move's units in; None when they do not cover it.

    A posting that names a lot takes that lot while it lasts. The others take
    from the lots the move already opened, so a fee comes out of the lot its
    transfer moved, and then in the order given (`opened_first` False leaves
    only that order). A posting that names a cost no lot is held at buys the
    units back rather than moving them, and gets None.
    """
    left = [lot.units for lot in lots]
    owed = [-posting.units.number for posting in gives]
    parts: list[dict[str, Decimal]] = [{} for _ in lots]
    sources = sorted(range(len(gives)), key=lambda at: _names_no_lot(gives[at].cost))
    ordered: set[str] = set()

    def draw(taker: Any, need: Decimal, allowed: Callable[[MovedLot], bool]) -> Decimal:
        # Takes up to `need` units for `taker` from the allowed lots; what is still missing.
        for source in sources:
            posting = gives[source]
            fit = [
                at
                for at, lot in enumerate(lots)
                if left[at] and lot.account == posting.account and _spec_matches(posting, lot.cost) and allowed(lot)
            ]
            for at in sorted(fit, key=lambda at: opened_first and not parts[at]):
                count = min(need, owed[source], left[at])
                if count <= 0:
                    break
                if len(fit) > 1 and not parts[at]:
                    ordered.add(posting.account)
                parts[at][taker.account] = parts[at].get(taker.account, Decimal(0)) + count
                left[at] -= count
                owed[source] -= count
                need -= count
        return need

    rest: list[tuple[Any, Decimal]] = []
    strayed = False
    for posting in sorted(takes, key=lambda posting: _names_no_lot(posting.cost)):
        need = posting.units.number
        if not _names_no_lot(posting.cost):
            if not any(_spec_matches(posting, lot.cost) for lot in lots):
                return None
            need = draw(posting, need, lambda lot, posting=posting: _spec_matches(posting, lot.cost))  # type: ignore[misc]
            strayed |= need > 0
        rest.append((posting, need))
    if any(draw(posting, need, lambda lot: True) for posting, need in rest if need):
        return None
    shared = _SharedLots([], [], ordered, strayed)
    for lot, taken in zip(lots, parts, strict=True):
        if taken:
            units = sum(taken.values(), Decimal(0))
            # As typed where it can be: `4`, not the `4.0` that 3.9 and a fee of 0.1 add up to.
            typed = (-posting.units.number for posting in gives)
            shared.given.append(replace(lot, units=next((number for number in typed if number == units), units)))
            shared.into.extend(taken.items())
    return shared


def _split_lots(
    gives: list[Any], takes: list[Any], lots: list[MovedLot]
) -> tuple[_SharedLots, list[str], list[str]] | None:
    """The `lots` a split in one account takes, the postings that keep them, and notes on those (w1/699).

    A split gives up old units and takes new ones for the same total cost, so
    the old units behind each new posting are its share of them all. Where a
    broker rounded the new units, that is the share to the old units' last
    digit, or the old posting of the same rank. None when no lots cost what
    the new units do: units bought back at another cost, which is a sale
    beside a purchase.
    """
    out, back = [-leg.units.number for leg in gives], [leg.units.number for leg in takes]
    moved, adding = sum(out, Decimal(0)), sum(back, Decimal(0))
    digit = Decimal(1).scaleb(max(-12, min(_exponent(units) for units in (*out, *(lot.units for lot in lots)))))
    ways: list[list[Decimal | None]] = [
        [_exact_quotient(units * moved, adding) for units in back],
        [(units * moved / adding).quantize(digit) for units in back],
    ]
    if len(out) == len(back):
        ranks = {at: rank for rank, at in enumerate(sorted(range(len(back)), key=back.__getitem__))}
        ways.append([sorted(out)[ranks[at]] for at in range(len(back))])
    for shares in ways:
        olds = [units for units in shares if units]
        if len(olds) == len(takes) and sum(olds) == moved and (found := _split_by(gives, takes, olds, lots)):
            return found
    return None


def _split_by(
    gives: list[Any], takes: list[Any], olds: list[Decimal], lots: list[MovedLot]
) -> tuple[_SharedLots, list[str], list[str]] | None:
    """`_split_lots` with the old units behind each new posting given.

    Each new posting is read as a transfer of its old units, at the cost of
    the lot its own cost and date name, so `_share_lots` picks the lots. It
    keeps the cost typed, dated as its lot is; one that averages several lots
    becomes one posting per lot, each at its own lot's cost.
    """
    from beancount.core.amount import Amount
    from beancount.core.interpolate import compute_residual

    asked = [
        leg._replace(account=at, units=Amount(units, leg.units.currency), cost=_split_source(leg, units, lots))
        for at, (leg, units) in enumerate(zip(takes, olds, strict=True))
    ]
    asked.sort(key=lambda leg: sum(part is None for part in _cost_terms(leg.cost, None)))
    shared = _share_lots(gives, asked, lots, opened_first=False)
    if shared is None:
        return None
    pieces: list[list[MovedLot]] = [[] for _ in takes]
    parts: Iterator[tuple[Any, Decimal]] = iter(shared.into)
    for lot in shared.given:
        left = lot.units
        while left > 0:
            at, units = next(parts)
            pieces[at].append(replace(lot, units=units))
            left -= units
    if any(_recosted([leg], taken) for leg, taken in zip(takes, pieces, strict=True)):
        return None
    legs: list[str] = []
    notes: list[str] = []
    uneven: list[str] = []
    restated: list[str] = []
    for given in shared.given:
        legs.append(f"{given.account} -{format(given.units, 'f')} {given.currency} {given.spec}")
        for leg, taken in zip(takes, pieces, strict=True):
            if taken[-1].cost != given.cost:
                continue
            written, odd, missed = _new_units(leg, taken)
            legs += written
            uneven += odd
            restated += missed
            notes += _redated(leg, sorted({lot.cost.date for lot in taken}))
    if not compute_residual(_booked_legs(legs)).is_empty():  # type: ignore[no-untyped-call]
        return None  # Costs so long that no posting carries them exactly.
    # A posting whose lot holds too few of its units took others at the same cost, so none strayed.
    return replace(shared, strayed=False), legs, [*_rewritten_costs(uneven, restated), *notes]


def _new_units(leg: Any, taken: list[MovedLot]) -> tuple[list[str], list[str], list[str]]:
    """`leg`, a split's new posting, written for each of the old lots `taken`, with `_dated_legs`' notes on the costs.

    The cost typed is kept where it is what the lot's old units cost to the
    last digit. Otherwise the posting carries that cost.
    """
    from beancount.core.amount import Amount
    from beancount.core.position import CostSpec

    legs: list[str] = []
    uneven: list[str] = []
    restated: list[str] = []
    per, total, commodity = leg.cost.number_per, leg.cost.number_total, leg.units.currency
    left, old = leg.units.number, sum((lot.units for lot in taken), Decimal(0))
    for lot in taken:
        units, cost = left, lot.cost
        if lot is not taken[-1]:
            share = leg.units.number * lot.units
            units = _exact_quotient(share, old) or (share / old).quantize(Decimal("1e-6"))
            left -= units
        part = leg._replace(units=Amount(units, commodity))
        owed = _trimmed(lot.units * cost.number)
        stated, how = (
            (per * units, f" at {format(per, 'f')} {cost.currency}") if isinstance(per, Decimal) else (None, "")
        )
        if isinstance(total, Decimal):
            stated, how = None if per or len(taken) > 1 else total, ""
        if stated != owed:
            if stated is not None and not _recosted([part], [lot]):
                restated.append(
                    f"{format(units, 'f')} {commodity}{how} come to {format(stated, 'f')} {cost.currency}, not the "
                    f"{format(owed, 'f')} {cost.currency} the old units cost"
                )
            # Per unit where that is exact and short: a bulk row's `amount` cannot spell a total.
            each = cost.number if units == lot.units else _exact_quotient(owed, units)
            if each is not None and units != lot.units:
                places = min(_exponent(each), _exponent(owed))
                each = each.quantize(Decimal(1).scaleb(places)) if places >= -10 else None
            whole = owed if each is None else None
            part = part._replace(cost=CostSpec(each, whole, cost.currency, None, leg.cost.label, False))
        written, odd, _ = _dated_legs([part], [lot])[0]
        legs += written
        uneven += odd
    return legs, uneven, restated


def _split_source(leg: Any, units: Decimal, lots: list[MovedLot]) -> Any:
    """The cost that names the lot behind a split's new posting, `units` being the old units it stands for.

    The posting's total cost, to its last digit, says what those cost. Of the
    lots at such a cost, its date and label name one that has them, and then
    one that holds the units goes before one that does not. None when it
    names no lot: no cost is stated, nor a lot's date, or it averages several.
    """
    from beancount.core.position import CostSpec

    number, _, day, label = _cost_terms(leg.cost, leg.units)
    fits = [lot for lot in lots if not _recosted([leg], [replace(lot, units=units)])]
    if not fits:
        return None
    if dated := [lot for lot in fits if lot.cost.date == day]:
        fits = dated
    else:
        day = None
    if label and (labeled := [lot for lot in fits if lot.cost.label == label]):
        fits = labeled
    else:
        label = None
    currency = None
    if number is not None:
        total = number * leg.units.number
        near = min(fits, key=lambda lot: (lot.units < units, abs(total - units * lot.cost.number))).cost
        number, currency = near.number, near.currency
    return CostSpec(number, None, currency, day, label, False)


def _booked_legs(legs: Iterable[str]) -> list[Any]:
    """The postings `legs` write, each with a cost that names its number, currency and date, as booking reads them."""
    from beancount.core.position import Cost
    from beancount.parser import booking_full, parser

    entry: Any = parser.parse_string('2000-01-01 * ""\n' + "".join(f"  {leg}\n" for leg in legs))[0][0]
    booked = []
    for leg in entry.postings:
        number = booking_full.compute_cost_number(leg.cost, leg.units)  # type: ignore[no-untyped-call]
        booked.append(leg._replace(cost=Cost(number, leg.cost.currency, leg.cost.date, leg.cost.label)))
    return booked


def _split_form(legs: Sequence[str], count: int, what: str = "a split", new: str = "its date") -> str:
    """The advice to write a split of `count` lots, or `what` else, as `legs` (w1/699, w1/705).

    `new` is what the legs give the new units, empty when they are only the old ones.
    """
    *written, last = [shlex.quote(leg) for leg in legs]
    named = "the lot on the old units" if count == 1 else "each lot on its old units"
    named += f" and {new} on the new ones" if new else ""
    return f"For {what}, name {named}: {', '.join(written)}{' and ' if written else ''}{last}."


def _typed_cost(typed: Any, lot: Any) -> tuple[Any, Decimal | None] | None:
    """A cost spec as typed, with the moved `lot`'s date, and its total if typed so; None when it states no number."""
    per = typed.number_per if isinstance(typed.number_per, Decimal) else None
    total = typed.number_total if isinstance(typed.number_total, Decimal) else None
    if total is not None and not per:
        per = None  # `{{1000.00 USD}}` parses with a per-unit 0 beside its total.
    if (per is None) == (total is None):
        return None
    cost = lot._replace(
        number=per if per is not None else lot.number,
        currency=typed.currency if isinstance(typed.currency, str) and typed.currency else lot.currency,
        label=typed.label or lot.label,
    )
    return cost, total


@dataclass(frozen=True)
class EarlySale:
    """A new sale that books ahead of a same-day purchase of its lot, where it finds too little to sell (w1/402)."""

    account: str
    currency: str
    date: datetime.date
    source: Path
    lineno: int
    purchase: Path
    purchase_line: int


class EarlySaleRejected(CandidateRejected):
    """New sales that would book before a same-day purchase in another file, which a write refuses (w1/402).

    Beancount orders one day's transactions by line number alone, whatever
    file holds them, so a sale appended at line 5 of a short root books before
    a purchase at line 5 or later of an include. A full sale then opened a
    short that the purchase covered: exit 0, a passing check, and a
    capital-gains report that listed no sale and asked for a price on the
    purchase. A partial sale broke the purchase instead, and `{}` failed with
    a bare "Too many missing numbers". `--into` the purchase's file appends
    after it, which is the remedy; the destination is never picked silently.
    """

    def __init__(self, early: list[EarlySale], root: Path) -> None:
        records = []
        for item in early:
            into = os.path.relpath(item.purchase, root.parent)
            records.append(
                _ErrorRecord(
                    "early sale",
                    f"Proposed append (not written): The sale of {item.currency} from {item.account} on "
                    f"{item.date} would book ahead of that day's purchase at "
                    f"{item.purchase}:{item.purchase_line}. Beancount books one day's transactions by line "
                    "number, whichever file holds them, so the sale finds too little of the lot to sell there.",
                    item.lineno,
                    [f"Append it after that purchase: rerun with --into {shlex.quote(into)}."],
                    item.source,
                )
            )
        super().__init__(
            "A sale would book before a purchase made the same day in another file; nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in early],
            records=records,
        )


def _early_sales(
    entries: list[Any],
    errors: list[Any],
    filenames: Mapping[Path, Path],
    candidate: Path,
    target: Path,
    lines: int,
) -> list[EarlySale]:
    """The sales appended past `target`'s first `lines` lines that book ahead of a same-day purchase of their lot.

    One is refused when a transaction of the same date in another file sorts
    after it, buying into the account and commodity it sells at a cost its own
    can match, and the matching lots held before it come to less than it
    sells: a sale the earlier holdings cover books the same wherever it lands
    (w5/730), and a purchase of another lot could not fill it. Booking drops a
    posting group it could not book, so each side is read as written: the
    appended transactions from `candidate`'s new lines, an existing one from
    the entry a load error names, when there is one.
    """
    from beancount.core.data import Transaction
    from beancount.parser import parser

    appended: dict[int, Any] = {}
    tail = b"\n".join(lexer_lines(candidate.read_bytes())[lines:]).decode("utf-8", errors="replace")
    for entry in parser.parse_string(tail)[0]:
        if isinstance(entry, Transaction):
            appended[lines + int(entry.meta["lineno"])] = entry
    if not appended:
        return []
    resolved: dict[str, Path] = {}

    def source(entry: Any) -> Path:
        name = str(entry.meta.get("filename", ""))
        if name not in resolved:
            path = Path(name)
            resolved[name] = filenames.get(path, path).resolve()
        return resolved[name]

    def key(entry: Any) -> tuple[str, Any]:
        return str(entry.meta.get("filename", "")), entry.meta.get("lineno")

    written: dict[tuple[str, Any], Any] = {}
    for error in errors:
        named = getattr(error, "entry", None)
        if isinstance(named, Transaction):
            written.setdefault(key(named), named)

    def own(entry: Any) -> bool:
        return entry.meta.get("lineno") in appended and source(entry) == target

    def at_cost(entry: Any, negative: bool) -> list[Any]:
        # The entry's postings at cost that sell (negative) or buy, as written.
        as_written = appended[entry.meta["lineno"]] if own(entry) else written.get(key(entry), entry)
        return [
            posting
            for posting in as_written.postings
            if posting.cost is not None
            and isinstance(number := getattr(posting.units, "number", None), Decimal)
            and number
            and (number < 0) == negative
        ]

    transactions = [entry for entry in entries if isinstance(entry, Transaction)]
    sales = [
        (at, entry, sold) for at, entry in enumerate(transactions) if own(entry) and (sold := at_cost(entry, True))
    ]
    if not sales:
        return []
    dates = {entry.date for _, entry, _ in sales}
    # Same-day transactions in load order, then any an error alone still holds.
    position: dict[tuple[str, Any], int] = {}
    same_day: dict[tuple[str, Any], Any] = {}
    for at, entry in enumerate(transactions):
        if entry.date in dates:
            position[key(entry)] = at
            same_day[key(entry)] = entry
    for found, entry in written.items():
        if entry.date in dates:
            same_day.setdefault(found, entry)

    def sorts_after(other: Any, at: int, sale: Any) -> bool:
        placed = position.get(key(other))
        if placed is not None:
            return placed > at
        return int(other.meta.get("lineno") or 0) > int(sale.meta["lineno"])

    def buys(other: Any, sold: Any, wanted: tuple[Any, ...]) -> bool:
        return any(
            bought.account == sold.account
            and bought.units.currency == sold.units.currency
            and _lot_matches(wanted, _cost_terms(bought.cost, bought.units, other.date))
            for bought in at_cost(other, False)
        )

    # Each sold posting a same-day purchase of its lot sorts after, with the
    # last such purchase: appending after it books the sale after them all.
    pending: list[tuple[int, Any, Any, tuple[Any, ...], Any]] = []
    for at, sale, sold in sales:
        later = [
            other
            for other in same_day.values()
            if other.date == sale.date and not own(other) and sorts_after(other, at, sale)
        ]
        for posting in sold:
            wanted = _cost_terms(posting.cost, posting.units)
            buyers = [other for other in later if buys(other, posting, wanted)]
            if buyers:
                last = max(buyers, key=lambda other: (position.get(key(other), -1), int(other.meta.get("lineno") or 0)))
                pending.append((at, sale, posting, wanted, last))
    if not pending:
        return []
    # The booked lots ahead of the last such sale, in the accounts and commodities sold.
    watched = {(posting.account, posting.units.currency) for _, _, posting, _, _ in pending}
    history: dict[tuple[str, str], list[tuple[int, Any, datetime.date]]] = {}
    for at, entry in enumerate(transactions[: max(at for at, *_ in pending)]):
        for posting in entry.postings:
            lot = (posting.account, getattr(posting.units, "currency", ""))
            if (
                posting.cost is not None
                and lot in watched
                and isinstance(getattr(posting.units, "number", None), Decimal)
            ):
                history.setdefault(lot, []).append((at, posting, entry.date))
    early: list[EarlySale] = []
    for at, sale, posting, wanted, purchase in pending:
        held = sum(
            (
                lot.units.number
                for placed, lot, day in history.get((posting.account, posting.units.currency), [])
                if placed < at and _lot_matches(wanted, _cost_terms(lot.cost, lot.units, day))
            ),
            Decimal(0),
        )
        if held < -posting.units.number:
            early.append(
                EarlySale(
                    posting.account,
                    posting.units.currency,
                    sale.date,
                    source(sale),
                    int(sale.meta["lineno"]),
                    source(purchase),
                    int(purchase.meta["lineno"]),
                )
            )
    return early


# A position no lot matches, as `query._booking_message` words it, with the inventory held.
_NO_POSITION = re.compile(
    r"No position matches (?P<requested>\S+ (?P<currency>\S+)(?: \{.*?\})?) in (?P<account>[^\s;]+); "
    r"it holds \((?P<held>[^)]*)\)"
)
# A cost and a price in different currencies, as Beancount's grammar words it.
COST_AND_PRICE_CURRENCIES = "Cost and price currencies must match: "
# Why a priced leg with no cost is refused where its account holds lots:
# a sale that names no lot (w1/437), a purchase that names no cost (w1/440).
_UNCOSTED_SALE = (
    "sells {currency} {held} at cost for a price alone, which Beancount books as a new "
    "{currency} short beside the lot: the lot stays whole and no gain is booked."
)
_UNCOSTED_PURCHASE = (
    "buys {currency} that {account} holds at cost for a price alone, which Beancount books as {currency} "
    "with no cost basis beside the lot: a sale at cost cannot reduce those units and no gain is booked on them."
)
# A leg with neither a cost nor a price that Beancount balanced by filling a
# leg written without an amount with its units (w1/457).
_FILLED_SALE = (
    "sells {currency} {held} at cost with neither a lot nor a price, and Beancount balanced it by "
    "filling {filled}, which was given no amount, with {units}: the lot stays whole and no gain is booked."
)
# The same, filled into an expense: what was used up, or spent as a fee (w1/732).
_FILLED_EXPENSE = (
    "gives up {currency} that {account} holds at cost with neither a lot nor a price, and Beancount balanced it by "
    "filling {filled}, which was given no amount, with {units}: the lot stays whole and the expense has no value in "
    "money."
)
_FILLED_PURCHASE = (
    "buys {currency} that {account} holds at cost with neither a cost nor a price, and Beancount balanced it by "
    "filling {filled}, which was given no amount, with {units}: the units have no cost basis beside the lot and "
    "a sale at cost cannot reduce them."
)
# A leg with neither a cost nor a price whose units the transaction's other
# legs take in, with no cost either: a transfer, or a fee paid in kind (w1/696).
_UNCOSTED_MOVE = (
    "moves {currency} that {account} holds at cost to {into} with neither a cost nor a price, which Beancount books "
    "as a new {currency} short beside the lot: the lot stays whole, and the units arrive with no cost basis and no "
    "purchase date."
)
# A leg with neither a cost nor a price that pays for units another leg prices
# or costs in its commodity: a swap quoted in the coin paid (w1/703).
_UNCOSTED_PAYMENT = (
    "gives up {currency} that {account} holds at cost for {bought} quoted in {currency}, with neither a lot nor a "
    "price of its own, which Beancount books as a new {currency} short beside the lot: the lot stays whole and no gain "
    "is booked."
)
# A leg with neither a cost nor a price that takes in units another leg is
# quoted in: a purchase quoted in the coin received (w1/706).
_UNCOSTED_RECEIPT = (
    "buys {currency} that {account} holds at cost for {given} quoted in {currency}, with neither a cost nor a price "
    "of its own, which Beancount books as {currency} with no cost basis beside the lot: a sale at cost cannot reduce "
    "those units and no gain is booked on them."
)
# A leg quoted in units another leg takes in at a cost in the leg's own
# currency, or gives up at one (w1/711), balanced by one written without an
# amount (w1/710).
_STATED_TWICE = (
    "is quoted in {currency} that {account} already {moves} at a cost in {cost}. That states the {deal} twice, and "
    "Beancount {did}."
)
# What a sale form is for, where the transaction brings in none of the units itself.
_SALE_OF_HELD = "a sale of shares held at cost"
# A `{}` sale under NONE booking whose cost the other legs filled, which
# booking dates the sale's day and books beside the lots (w1/473).
_EMPTY_COST_SHORT = (
    "sells {currency} that {account} holds at cost with a {{}} the other legs fill, which Beancount books as a "
    "new {currency} short dated {date} instead of reducing a held lot."
)
# A part given up of what a transaction brings in, at `{}` or a date, a label
# or a currency alone, which the other legs filled a cost for (w1/770).
_FILLED_COST_SHORT = (
    "names no cost, so Beancount takes one from the other postings and books a new {currency} short at {{{cost}}} "
    "beside the lot that this transaction brings into {account}: the lot stays whole and no gain or loss is booked "
    "on it."
)
# A reduction the lots it matches cannot cover, as Beancount words it.
_NOT_ENOUGH_LOTS = re.compile(r'Not enough lots to reduce "-?[\d.,]+ (?P<currency>[^\s{"]+)')
# A `{}` reduction strict booking cannot place among several lots, as Beancount words it.
_AMBIGUOUS_EMPTY_COST = re.compile(r'Ambiguous matches for "(?P<number>-[\d.,]+) (?P<currency>[^\s{"]+) \{\}"')
_UNMATCHED_EMPTY_COST = re.compile(r"No position matches (?P<number>-[\d.,]+) (?P<currency>[^\s{]+) \{\} in ")


@dataclass(frozen=True)
class UncostedLeg:
    """A new leg with no cost in an account holding its commodity at cost (w1/437, w1/440, w1/457, w1/696, w1/703).

    Or one that takes units in beside a leg quoted in them (w1/706), a leg quoted in units another takes in or gives up
    at a cost (w1/710, w1/711), or a new `{}` sale that the other legs filled the cost of: under NONE booking (w1/473),
    or of units the transaction brings in (w1/770).
    """

    leg: str  # as written, `Assets:Broker -5 HOOL @ 120 USD`
    tail: str  # what it does, after the leg
    hint: str  # the sale form that reduces the lot, the purchase form that records the cost, or the move's legs
    number: int  # 1-based, in the transaction's posting order
    source: Path
    lineno: int
    sale: bool  # takes units away; a purchase adds them
    priced: bool = True  # a price alone; else neither a cost nor a price, balanced by a filled leg, or `{}`
    move: bool = False  # the transaction's other legs take the units in, so neither a sale nor a purchase
    more: tuple[str, ...] = ()  # what follows the hint, each on a line of its own: two transactions to paste (w1/762)


class UncostedLegRejected(CandidateRejected):
    """New legs priced with no cost where their account holds that commodity at cost, which a write refuses.

    Beancount books a leg with a price and no cost as a position of its
    own, beside the lots. `-5 HOOL @ 120 USD` beside a `10 HOOL {100 USD}`
    lot opened a 5 HOOL short with no cost: exit 0, a passing check, `report
    capital-gains` with no sale, and the next purchase at cost refused for a
    position nothing named (w1/437). `5 HOOL @ 120 USD` added 5 HOOL with no
    cost basis, which `report holdings` left out of the basis and a `{}` sale
    of the whole position was refused "Not enough lots" for (w1/440). Each
    carries the form that books against the lot, its price kept. A leg with
    neither a cost nor a price that a leg written without an amount balanced
    does the same, and leaves that leg holding the commodity (w1/457). So
    does a `{}` sale under NONE booking whose other legs state every amount:
    booking fills its cost from them and dates it the sale's day (w1/473).
    A transfer typed without its lot leaves that short beside the lot and
    gives the other account units with no cost and no date (w1/696). A split
    whose old units find no lot is told the lot, not a sale (w1/699), as are
    a return of capital, a ticker change and a merger (w1/705). Units that
    pay for others quoted in them leave the same short, and are told the sale
    form with what they buy at its value (w1/703); units received for others
    quoted in them are told the purchase form (w1/706). Units bought at a
    cost with cash quoted in them are bought twice, and a leg written without
    an amount takes both halves: that one is told to drop the price (w1/710).
    So is one that sells them at a cost for cash quoted in them (w1/711).
    Units a transaction gives up of those it brings in itself leave the same
    short in an account that held none before (w1/769), and one at the price
    they went for where a leg names their cost with no number (w1/770).
    """

    def __init__(self, legs: list[UncostedLeg]) -> None:
        records = [
            _ErrorRecord(
                "uncosted move" if item.move else "uncosted sale" if item.sale else "uncosted purchase",
                f"Proposed append (not written): {shlex.quote(item.leg)} {item.tail}",
                item.lineno,
                [item.hint, *item.more],
                item.source,
            )
            for item in legs
        ]
        sales = sum(item.sale for item in legs)
        priced = all(item.priced for item in legs)
        if all(item.move for item in legs):
            summary = "A move does not name the lot it takes"
        elif any(item.move for item in legs):
            summary = "A sale, purchase or move does not name its lot or cost"
        elif sales == len(legs):
            summary = "A sale names a price but not the lot it sells" if priced else "A sale does not name its lot"
        elif not sales:
            summary = "A purchase names a price but not its cost" if priced else "A purchase does not name its cost"
        elif priced:
            summary = "A sale names a price but not its lot, and a purchase not its cost"
        else:
            summary = "A sale does not name its lot, nor a purchase its cost"
        super().__init__(
            f"{summary}; nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in legs],
            records=records,
        )
        self.legs = legs


def _filled_with(entry: Any, posting: Any) -> Any:
    """The leg Beancount filled with `posting`'s commodity, one written without an amount; None if none (w1/457)."""
    currency = posting.units.currency
    return next(
        (
            other
            for other in entry.postings
            if (other.meta or {}).get("__automatic__")
            and other.cost is None
            and other.price is None
            and getattr(other.units, "currency", None) == currency
        ),
        None,
    )


def _with_costs(typed: Any, booked: Any) -> Any:
    """A transaction as written, each cost its units come in at filled in as booked where it leaves a number open.

    `100 ACME {}` beside the cash paid costs what booking works out (w1/769).
    """
    from beancount.core.number import MISSING
    from beancount.core.position import Cost

    costs = {(leg.meta or {}).get("lineno"): leg.cost for leg in booked.postings if isinstance(leg.cost, Cost)}
    postings = []
    for leg in typed.postings:
        cost, units = costs.get(leg.meta["lineno"]), getattr(leg.units, "number", None)
        if cost is not None and leg.cost is not None and isinstance(units, Decimal) and units > 0:
            spec = leg.cost._replace(currency=cost.currency)
            if MISSING in (spec.number_per, spec.number_total):
                spec = spec._replace(number_per=cost.number, number_total=None)
            leg = leg._replace(cost=spec)
        postings.append(leg)
    return typed._replace(postings=postings)


def _with_open_purchase(typed: Any, options: Mapping[str, Any]) -> Any:
    """A transaction as written, the cost its units come in at worked out where their sale leaves one open too.

    `100 ACME {}` beside `-40 ACME {} @ 160.00 USD` is two numbers to fill,
    which booking refuses. The price is what the units given up fetch, so the
    rest was paid for what comes in (w1/770).
    """
    from beancount.core.data import Booking
    from beancount.parser import booking_full

    accounts = {leg.account for leg in typed.postings if _open_cost(leg) and leg.price is not None}
    if not any(leg.account in accounts and _unknown_cost(leg) for leg in typed.postings):
        return typed
    priced = [leg._replace(cost=None) if _open_cost(leg) and leg.price is not None else leg for leg in typed.postings]
    methods = dict.fromkeys((leg.account for leg in priced), Booking.STRICT)
    booked, errors = booking_full.book([typed._replace(postings=priced)], options, methods)  # type: ignore[no-untyped-call]
    return typed if errors else _with_costs(typed, booked[0])


def _unknown_cost(posting: Any) -> bool:
    """Whether a posting takes units in at a cost whose number is left to fill."""
    from beancount.core.number import MISSING

    number = getattr(posting.units, "number", None)
    return (
        posting.cost is not None
        and isinstance(number, Decimal)
        and number > 0
        and MISSING in (posting.cost.number_per, posting.cost.number_total)
    )


def _fills_gains(entry: Any, fill: Any, income: str) -> bool:
    """Whether `fill` is a sale's gains leg: an income account given no amount that took the cash too (w1/457)."""
    return fill.account.split(":", 1)[0] == income and any(
        (other.meta or {}).get("__automatic__") and other.units.currency != fill.units.currency
        for other in entry.postings
    )


def _uncosted_legs(
    entries: list[Any],
    own: Callable[[Any], bool],
    booking_method: Any,
    assets: str | None = None,
    *,
    filled: bool = False,
    income: str = "Income",
) -> list[tuple[Any, Any]]:
    """The legs of `own` transactions priced with no cost where their account holds that commodity at cost.

    A sale takes units away (negative, priced, with no cost) in an account
    whose booking matches lots (anything but NONE) and that holds positive
    lots of that commodity at cost before the leg's transaction, more than
    the units it holds with no cost can cover (w1/437). With `assets`, the
    assets root, a purchase counts too: units added the same way to an
    account under that root, which books them beside the lots with no cost
    basis (w1/440). A price-only leg in a commodity the account holds no lots
    of stays: a currency exchange, an uncosted holding, a deliberate short,
    a foreign-currency expense. The transaction's own lots count for units it
    takes away where the account holds none before it: a purchase, a vest or
    an exercise with a part given up at once (`own_units.leaves_short`, w1/769).

    With `filled`, the legs are those written with neither a cost nor a
    price that Beancount balanced by filling a leg written without an amount
    with their commodity (`_filled_with`): a gains leg took the shares sold
    beside the cash, or a cash leg took the shares bought (w1/457). A leg so
    filled whose account takes that commodity is left to `_uncosted_moves`:
    one holding some before the transaction, or whose open lists it, is the
    other side of an in-kind transfer. One whose open lists only others is
    left to the load, which refuses it. A gains leg (`_fills_gains`, under
    the root `income`) stays a sale's whatever its account holds.
    """
    from beancount.core.data import Booking, Open, Transaction
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    from bea_engine.ledger.own_units import leaves_short

    def leg(entry: Any, posting: Any) -> Any:
        # `posting` when it is one of the legs, or with `filled` the leg
        # Beancount filled with its commodity; None when it is not one.
        number = getattr(posting.units, "number", None)
        if (
            posting.cost is not None
            or (posting.price is not None if filled else posting.price is None)
            or not isinstance(number, Decimal)
            or (posting.meta or {}).get("__automatic__")
            or not (number < 0 or (assets is not None and number > 0 and posting.account.split(":", 1)[0] == assets))
        ):
            return None
        return _filled_with(entry, posting) if filled else posting

    transactions: list[Any] = [entry for entry in entries if isinstance(entry, Transaction)]
    watched: set[tuple[str, str]] = set()
    for entry in transactions:
        if own(entry):
            for posting in entry.postings:
                if (other := leg(entry, posting)) is not None:
                    watched |= {(posting.account, posting.units.currency), (other.account, posting.units.currency)}
    if not watched:
        return []
    bookings: dict[str, Any] = {}
    currencies: dict[str, Any] = {}
    lots: dict[tuple[str, str], Inventory] = {}
    uncosted: dict[tuple[str, str], Decimal] = {}
    found: list[tuple[Any, Any]] = []
    for entry in entries:
        if isinstance(entry, Open):
            bookings[entry.account] = entry.booking
            currencies[entry.account] = entry.currencies
        if not isinstance(entry, Transaction):
            continue
        postings: list[Any] = entry.postings
        if own(entry):
            for posting in postings:
                other = leg(entry, posting)
                if other is None or (bookings.get(posting.account) or booking_method) is Booking.NONE:
                    continue
                key = (posting.account, posting.units.currency)
                if filled:
                    listed = currencies.get(other.account)
                    taken = (
                        listed
                        or any(lot.units.number for lot in lots.get((other.account, key[1]), ()))
                        or uncosted.get((other.account, key[1]))
                    )
                    if (listed and key[1] not in listed) or (taken and not _fills_gains(entry, other, income)):
                        continue
                held = [lot.units.number for lot in lots.get(key, ())]
                bought = posting.units.number > 0
                loose = uncosted.get(key, Decimal(0))
                if any(number > 0 for number in held):
                    if bought or loose + posting.units.number < 0:
                        found.append((entry, posting))
                elif not (bought or held) and leaves_short(postings, *key, loose):
                    found.append((entry, posting))
        for posting in postings:
            key = (posting.account, getattr(posting.units, "currency", ""))
            if key not in watched or not isinstance(getattr(posting.units, "number", None), Decimal):
                continue
            if isinstance(posting.cost, Cost):
                lots.setdefault(key, Inventory()).add_amount(posting.units, posting.cost)
            elif posting.cost is None:
                uncosted[key] = uncosted.get(key, Decimal(0)) + posting.units.number
    return found


@dataclass(frozen=True)
class _UncostedMove:
    """A new transaction that moves units held at cost without their lot, and the postings that keep it (w1/696).

    Or one that pays with them for units quoted in them (w1/703), or takes
    more of them in for units quoted in them (w1/706), at a cost as well
    (w1/710), as one that sells them may (w1/711).
    """

    entry: Any  # as loaded; as written, when the load found no lot for it
    posting: Any  # the first leg that takes such units away, or in with no cost
    into: tuple[str, ...]  # the accounts that take that leg's commodity in
    postings: tuple[Any, ...]  # the transaction's, with the move written lot by lot
    hint: str
    why: str = ""  # what is wrong, after the leg's name, where `into` does not say it: no lot found (w1/697, w1/710)
    # Each commodity it pays with, and the commodities bought that are priced or costed in it (w1/703).
    bought: Mapping[str, tuple[str, ...]] = field(default_factory=dict)
    # What is quoted in the units it takes in, for a purchase (w1/706), which may have a move beside it (w1/709).
    given: tuple[str, ...] = ()
    sale: bool = False  # what is stated twice gives the units up (w1/711)


# Where units go to no asset account: a donation, a fee, a purchase paid in kind (w1/696).
_GIVEN_AT_COST = (
    "That carries the units at what they cost and books no gain; for units sold or spent at their value, "
    "price the posting that gives them up and add a gains leg."
)


def _fills(entry: Any) -> list[Any]:
    """The legs Beancount filled in for the one written without an amount, one for each currency left over."""
    return [
        leg
        for leg in entry.postings
        if leg.cost is None and leg.price is None and (leg.meta or {}).get("__automatic__")
    ]


def _drop_price(legs: Sequence[str], priced_in: str, currency: str) -> str:
    """The advice to quote `legs`, amounts in `currency`, in nothing else: a price makes them weigh `priced_in`."""
    are, them = ("is", "it") if len(legs) == 1 else ("are", "them")
    return (
        f"drop the {priced_in} price from {' and '.join(map(shlex.quote, legs))}, which {are} already in {currency} "
        f"(the price makes {them} weigh {priced_in})"
    )


def _cost_not_income(account: str, expenses: str) -> str:
    """The note that `account`, an income one left to balance a purchase, takes a cost and no gain (w1/710)."""
    return (
        f"A purchase books no gain, and what {account} takes here is a cost: for a fee, name an expense account such "
        f"as '{expenses}:Fees' instead."
    )


def _sold_and_moved(lot: Sequence[Any], sent: Decimal) -> tuple[list[tuple[Any, MovedLot]], list[MovedLot], list[Any]]:
    """What postings at a cost sell, each with the units it sells, and what they move to other accounts (w1/711).

    `lot` are an entry's booked postings in one commodity. A posting with no
    price moves the units another one takes in at the same cost; what is left
    of it, where that is not all of it, comes back as a posting of its own.
    The last `sent` units of the others move as well, and come back as lots.
    """
    arriving: dict[Any, Decimal] = {}
    for leg in lot:
        if leg.units.number > 0:
            arriving[leg.cost] = arriving.get(leg.cost, Decimal(0)) + leg.units.number
    whole: set[int] = set()  # the postings that move all they give up
    for leg in lot:
        if leg.price is None and arriving.get(leg.cost) == -leg.units.number:
            whole.add(id(leg))
            del arriving[leg.cost]
    legs: list[tuple[Any, MovedLot]] = []
    apart: list[Any] = []
    for leg in lot:
        out = -leg.units.number
        if out <= 0 or id(leg) in whole:
            continue
        moved = min(out, arriving.get(leg.cost, Decimal(0))) if leg.price is None else Decimal(0)
        if moved:
            arriving[leg.cost] -= moved
        if moved < out:
            legs.append((leg, MovedLot(leg.account, out - moved, leg.units.currency, leg.cost)))
            if moved:
                apart.append(leg._replace(units=leg.units._replace(number=-moved)))
    left = sum((part.units for _, part in legs), Decimal(0)) - sent
    _, away = _cut_lots([part for _, part in legs], left)
    sold = []
    for leg, part in legs:
        count = min(part.units, left)
        left -= count
        if count:
            sold.append((leg, replace(part, units=count)))
    return sold, away, apart


def _unmatched(plain: Sequence[Any], quoted: Sequence[Any]) -> tuple[list[Any], list[Any]]:
    """Both lists without the pairs that balance by themselves (w1/711).

    `plain` are postings in a commodity with no cost or price, and `quoted`
    postings quoted in it: one of the first and one more of either, which
    give up and take in the same units.
    """
    from beancount.core.convert import get_weight

    left, paying = list(plain), list(quoted)
    for leg in plain:
        beside = (*paying, *left) if any(leg is one for one in left) else ()
        other = next((one for one in beside if round(get_weight(one).number + leg.units.number, 12) == 0), None)  # type: ignore[no-untyped-call]
        if other is not None:
            left = [one for one in left if one is not leg and one is not other]
            paying = [one for one in paying if one is not other]
    return left, paying


def _sale_prices(units: Sequence[Decimal], total: Decimal, currency: str) -> list[str]:
    """The price of each of a sale's postings, which fetched `total` in all for the `units` they give up (w1/711).

    One price per unit where it divides exactly, to the cents of the total at
    least. Else each posting has a `@@` total in cents, the last with what
    rounding leaves, so that they add up to what was paid.
    """
    count = sum(units, Decimal(0))
    each = _exact_quotient(total, count)
    if each is not None:
        each = each.quantize(Decimal(1).scaleb(min(_exponent(each), _exponent(total))))
        return [f"@ {format(each, 'f')} {currency}"] * len(units)
    shares = [(total * number / count).quantize(total) for number in units[:-1]]
    shares.append(total - sum(shares, Decimal(0)))
    return [f"@@ {format(share, 'f')} {currency}" for share in shares]


def _loaded_price(leg: Any) -> str:
    """The price of a loaded posting as written, a `@@` total where it was divided from one."""
    number, currency = leg.price.number, leg.price.currency
    if _exponent(number) < -12:
        return f"@@ {format(_trimmed(abs(leg.units.number) * number), 'f')} {currency}"
    return f"@ {format(number, 'f')} {currency}"


def _requoted_leg(leg: Any, currency: str, *, priced: bool, day: datetime.date, count: str | None = None) -> str:
    """A leg quoted in another commodity, as a form writes it in `currency`: priced where `priced` says so, else costed.

    One already in `currency` needs neither. A cost keeps its label, and a
    date other than `day`, the entry's own.
    """
    worth = f" @ PRICE {currency}" if priced else f" {{COST {currency}}}"
    if leg.units.currency == currency:
        worth = ""
    elif leg.cost is not None:
        spec = _lot_spec(leg.cost._replace(date=None) if leg.cost.date == day else leg.cost)
        worth = " " + spec.replace(f"{format(leg.cost.number, 'f')} {leg.cost.currency}", f"COST {currency}", 1)
    return f"{leg.account} {count or format(leg.units.number, 'f')} {leg.units.currency}{worth}"


def _payment_form(
    entry: Any,
    paid: Sequence[MovedLot],
    bought: Sequence[tuple[Any, bool]],
    spent: Sequence[tuple[str, Decimal]],
    moved: Sequence[Any],
    *,
    due: Decimal | None,
    income: str,
    gains: str | None,
) -> str:
    """The sale form for lots that pay for units quoted in them, `2 ETH @ 0.05 BTC` beside `-0.1 BTC` (w1/703).

    `paid` are the lots given up, and the units given up with no cost. A lot
    is reduced only at a price in its cost currency, so all the entry does is
    written in it: each leg of `bought` costed in it, or priced where its flag
    says so, and each account and count of `spent`, a fee in the same units,
    at its value. `moved` are postings that carry lots to another account.
    `due` is what `bought` cost in units paid, when known: where the entry
    buys that currency itself (`1100.00 USD @@ 1000.00 EUR`), it says the
    price. Anything else gets a placeholder.
    """
    from beancount.core.amount import Amount

    costed_in = list(dict.fromkeys(lot.cost.currency for lot in paid if lot.cost is not None))
    price, each = "@ PRICE", None
    if due and len(costed_in) == len(bought) == 1 and bought[0][0].units.currency == costed_in[0]:
        total = bought[0][0].units.number
        each = _exact_quotient(total, due)
        if each is not None:
            price = f"@ {format(each, 'f')}"
        elif len(paid) == 1 and not spent:
            price = f"@@ {format(total, 'f')}"
    beside = [
        f"{lot.account} -{format(lot.units, 'f')} {lot.currency} {price} {costed_in[0]}"
        for lot in paid
        if lot.cost is None
    ]
    beside += [_leg_at_cost(leg) for leg in moved]
    for currency in costed_in:
        for leg, priced in bought:
            count = None if len(costed_in) == 1 else "UNITS"
            beside.append(_requoted_leg(leg, currency, priced=priced, day=entry.date, count=count))
        for account, number in spent:
            beside.append(f"{account} {'VALUE' if each is None else format(number * each, 'f')} {currency}")
    sales = [
        entry.postings[0]._replace(account=lot.account, units=Amount(-lot.units, lot.currency), cost=lot.cost)
        for lot in paid
        if lot.cost is not None
    ]
    form = _sale_hint(
        entry,
        sales,
        lambda sale, _: ([(-sale.units.number, _lot_spec(sale.cost))], [], False),
        income=income,
        gains=gains,
        prices=[f"{price} {sale.cost.currency}" for sale in sales],
        beside=beside,
    )
    if price == "@ PRICE":
        form += (
            f" Give what is paid and what it buys the same total value in {' and in '.join(costed_in)}: Beancount "
            "reduces a lot only at a price in its cost currency."
        )
    if len(costed_in) > 1:
        form += f" Split the units bought between {' and '.join(costed_in)}, which those lots are costed in."
    return form


def _receipt_form(
    into: Sequence[tuple[Any, bool]],
    quoted: Sequence[tuple[Any, bool]],
    currency: str,
    total: Decimal | None,
    *,
    day: datetime.date,
    shared: Sequence[tuple[Any, bool]] = (),
    unstated: str | None = None,
    what: str = "a purchase",
) -> tuple[str, list[Any]]:
    """The purchase form for units received for others quoted in them, and its postings in those units (w1/706).

    `0.1 BTC` beside `-6000.00 USD @@ 0.1 BTC`: `into` are the postings that
    take the units in, one for each account, and `quoted` the legs quoted in
    them, each with whether it is priced and not costed. `shared` are the
    entry's other postings in those units, each with whether it keeps them at
    a price or is written as money, as a fee taken out of the coin bought is
    (w1/709); the account `unstated` keeps its posting with no amount, which
    then takes that money too (w1/710). All are written in `currency`, which the lots held are costed
    in. `total` is what was paid in it: the cost per unit where it divides
    exactly and puts the fee in cents, and otherwise a total for each posting,
    the last with what rounding leaves, and all in cents, since whole dollars
    have no tolerance to cover the unit cost's 28th digit. A fee worth less
    than a cent keeps two digits. Where the entry does not say what was paid,
    `total` is None: the form has placeholders, and the postings to cost are
    left out of those returned. `what` is what the cost is recorded for.
    """
    from beancount.core.convert import get_weight
    from beancount.core.position import Cost

    legs = [*shared, *into]
    units = sum((leg.units.number for leg, _ in legs), Decimal(0))
    worths: list[Decimal | None] = [None] * len(legs)
    whole = False
    if total is not None:
        cents = Decimal(1).scaleb(min(_exponent(total), -2))
        values = [total * leg.units.number / units for leg, _ in legs]
        shares = [
            _to_cents(value.quantize(cents if abs(value) >= cents else Decimal(1).scaleb(value.adjusted() - 1)))
            for value in values[: len(shared)]
        ]
        each = _exact_quotient(total, units)
        if each is None or any(
            share != value for share, value, (_, priced) in zip(shares, values, shared, strict=False) if not priced
        ):
            whole = True
            shares = [*shares, *(value.quantize(cents) for value in values[len(shared) :])][:-1]
            worths = [*shares, total.quantize(cents) - sum(shares, Decimal(0))]
            quoted = [
                (leg._replace(units=leg.units._replace(number=leg.units.number.quantize(cents))), priced)
                for leg, priced in quoted
            ]
        else:  # To the cents paid, at least: `60000.00`, not `60000.0`.
            each = each.quantize(Decimal(1).scaleb(min(_exponent(each), _exponent(total))))
            worths = [each if priced else share for share, (_, priced) in zip(shares, shared, strict=True)]
            worths += [each] * len(into)
    written: list[str] = []
    received: list[Any] = []
    for at, ((leg, priced), number) in enumerate(zip(legs, worths, strict=True)):
        name = "PRICE" if priced else "VALUE" if at < len(shared) else "COST"
        worth = f"{name if number is None else format(abs(number), 'f')} {currency}"
        if priced:
            written.append(f"{_leg_at_cost(leg)} {'@@' if whole else '@'} {worth}")
            received.append(leg)
        elif at < len(shared):
            stated = leg.account != unstated
            written.append(f"{leg.account} {'-' if leg.units.number < 0 else ''}{worth}" if stated else "")
        else:
            written.append(f"{_leg_at_cost(leg)} {f'{{{{{worth}}}}}' if whole else f'{{{worth}}}'}")
            if number is not None:
                cost = Cost(number / leg.units.number if whole else number, currency, day, None)
                received.append(leg._replace(cost=cost))
    coin = get_weight(quoted[0][0]).currency  # type: ignore[no-untyped-call]
    beside = [leg for leg in written[: len(shared)] if leg]
    others = f"the other postings in {coin}, and what is quoted in it," if beside else f"what is quoted in {coin}"
    beside += [_requoted_leg(leg, currency, priced=priced, day=day) for leg, priced in quoted]
    form = f"{_purchase_form(written[len(shared) :], total=whole, what=what)} " if into else ""
    form += f"Write {others} in {currency} instead: {' and '.join(map(shlex.quote, beside))}."
    if total is None:
        form += (
            f" Give what is paid and what it buys the same total value in {currency}, which the lots held are "
            "costed in."
        )
    return form, received


def _keep_others(unstated: str | None) -> str:
    """The note to keep a transfer's other postings, `unstated` being the account given no amount."""
    return f"Keep the other postings{f', {unstated} with no amount among them' if unstated else ''}."


def _written_moves(entry: Any, expenses: str) -> tuple[dict[str, tuple[list[Any], list[Any]]], Any]:
    """The commodities `entry`, as written, moves whole from some accounts to others, and its leg with no amount.

    Each comes with the postings that give it up and those that take it in,
    none with a price. The leg given no amount takes the units the others
    leave when it is an expense account and nothing else is in the entry: the
    transfer's fee. It is None then, and where there is none. An expense that
    takes them all is no transfer, but goods or a payment (w1/732).
    """
    from beancount.core.amount import Amount
    from beancount.core.number import MISSING

    stated = [leg for leg in entry.postings if isinstance(getattr(leg.units, "number", None), Decimal)]
    spare = [leg for leg in entry.postings if leg.units is MISSING]
    if len(stated) + len(spare) != len(entry.postings) or len(spare) > 1:
        return {}, None  # Units left for booking to work out: no telling what moves.
    unstated = next(iter(spare), None)
    groups: dict[str, list[Any]] = {}
    for leg in stated:
        if leg.price is None and isinstance(leg.units.currency, str):
            groups.setdefault(leg.units.currency, []).append(leg)
    moved: dict[str, tuple[list[Any], list[Any]]] = {}
    for currency, group in groups.items():
        gives = [leg for leg in group if leg.units.number < 0]
        takes = [leg for leg in group if leg.units.number > 0]
        rest = -sum((leg.units.number for leg in group), Decimal(0))
        if (
            rest > 0
            and takes
            and unstated is not None
            and group == stated
            and unstated.account.split(":", 1)[0] == expenses
        ):
            takes.append(unstated._replace(units=Amount(rest, currency)))
            unstated, rest = None, Decimal(0)
        if rest or not gives or all(leg.cost is None for leg in group):
            continue
        if {leg.account for leg in gives} & {leg.account for leg in takes}:
            continue  # A split, or one lot's cost restated.
        moved[currency] = gives, takes
    return moved, unstated


def _written_splits(entry: Any) -> list[tuple[list[Any], list[Any]]]:
    """What `entry`, as written, gives up of a commodity and takes back at cost in the same account, with no price.

    One pair of postings given up and taken in for each account, as a split
    of the units held there reads (w1/699). A commodity that also moves to
    another account, or that a posting prices, is no split.
    """
    from beancount.core.number import MISSING

    groups: dict[str, list[Any]] = {}
    for leg in entry.postings:
        if leg.units is MISSING:
            continue
        if not isinstance(leg.units.number, Decimal) or not isinstance(leg.units.currency, str):
            return []  # Units left for booking to work out: no telling what splits.
        groups.setdefault(leg.units.currency, []).append(leg)
    splits = []
    for group in groups.values():
        gives = [leg for leg in group if leg.units.number < 0]
        takes = [leg for leg in group if leg.units.number > 0]
        accounts = dict.fromkeys(leg.account for leg in gives)
        if (
            {leg.account for leg in takes} == set(accounts)
            and all(leg.price is None and not (leg.cost and leg.cost.merge) for leg in group)
            and all(leg.cost is not None for leg in takes)
        ):
            splits += [
                ([leg for leg in gives if leg.account == account], [leg for leg in takes if leg.account == account])
                for account in accounts
            ]
    return splits


def _written_sale(entry: Any) -> tuple[list[Any], list[str]] | None:
    """What `entry`, as written, sells at `{}` with no price for proceeds quoted in it, and the proceeds' currencies.

    Beancount reads the `{}` of `-0.1 BTC {}` beside `7000.00 USD @@ 0.1 BTC`
    as a cost in BTC, and finds no such lot (w1/711). None for any other
    entry, and for one that gives every posting an amount.
    """
    from beancount.core.number import MISSING

    stated = [leg for leg in entry.postings if leg.units is not MISSING]
    if len(stated) != len(entry.postings) - 1 or not all(isinstance(leg.units.number, Decimal) for leg in stated):
        return None
    sales = [
        leg
        for leg in stated
        if leg.units.number < 0 and leg.cost is not None and leg.price is None and _names_no_lot(leg.cost)
    ]
    sold = {leg.units.currency for leg in sales}
    paid_in = [
        leg.units.currency
        for leg in stated
        if leg.units.number > 0 and leg.cost is None and leg.price is not None and leg.price.currency in sold
    ]
    return (sales, list(dict.fromkeys(paid_in))) if len(sold) == 1 and paid_in else None


def _left_over(postings: list[Any]) -> dict[str, Decimal] | None:
    """What postings as written leave unbalanced, by currency; None when one leaves its cost or price to booking."""
    left: dict[str, Decimal] = {}
    for leg in postings:
        weight, currency = leg.units.number, leg.units.currency
        if leg.cost is not None:
            per, currency = _cost_terms(leg.cost, leg.units)[:2]
        elif leg.price is not None:
            per, currency = leg.price.number, leg.price.currency
        else:
            per = Decimal(1)
        if not isinstance(per, Decimal) or not isinstance(currency, str):
            return None
        left[currency] = left.get(currency, Decimal(0)) + weight * per
    return {currency: number for currency, number in left.items() if number}


def _lot_not_found(
    entry: Any,
    gives: list[Any],
    takes: list[Any],
    shared: _SharedLots,
    held: dict[str, Any],
    methods: dict[str, Any],
    booked: Mapping[Any, Any],
    says: str = "",
) -> tuple[Any, str] | None:
    """The posting of a move, as written, that Beancount finds no lot for, and why; None when it finds them all.

    `held` is what each account giving units up holds, `methods` how it is
    booked, and `booked` the cost the load gave each posting, by line. `says`
    is what the entry does with the units when it is no transfer or split.
    """
    from beancount.core.data import Booking
    from beancount.core.position import Cost
    from beancount.parser import booking_full

    into = " and ".join(dict.fromkeys(leg.account for leg in takes))
    split = bool(says) or into == gives[0].account

    def moves(leg: Any, how: str) -> tuple[Any, str]:
        if says:
            return leg, f"{says},{how}"
        if split:
            return leg, f"gives up {leg.units.currency} that {into} takes back at cost, as a split does,{how}"
        return leg, f"moves {leg.units.currency} that {leg.account} holds at cost to {into}{how}"

    if (bare := next((leg for leg in gives if leg.cost is None), None)) is not None:
        return moves(bare, " with no cost, so Beancount reduces no lot for it.")
    if (bare := next((leg for leg in takes if leg.cost is None), None)) is not None:
        lost = "has no cost, so the lot's cost and purchase date would not move with the units."
        return moves(gives[0], f", but the posting to {bare.account} {lost}")
    empty = next((leg for leg in gives if _names_no_lot(leg.cost)), None)
    if empty is None:
        return None
    for leg in gives:
        if _names_no_lot(leg.cost) and methods[leg.account] is Booking.NONE:
            cost = booked.get(leg.meta["lineno"])
            if any(lot.cost == cost and lot.units.number >= -leg.units.number for lot in held[leg.account]):
                return None  # Filled with the cost and date of a lot bought that day, which it reduces (w1/473).
            return moves(leg, " with a {}, which NONE booking never fills from a held lot.")
    method = methods[empty.account]
    reduced, errors = booking_full.book_reductions(entry, gives, held, methods)  # type: ignore[no-untyped-call]
    if errors:
        count = sum(lot.units.number > 0 for lot in held[empty.account])
        return moves(
            empty,
            f" with a {{}}, which {method.name} booking matches only to "
            f"{_empty_cost_matches(method, 'the old units' if split else 'the units moved')}, and "
            f"{empty.account} holds {count} "
            f"{empty.units.currency} lots.",
        )
    filled = _merged_lots([leg for leg in reduced if isinstance(leg.cost, Cost)])
    if not shared.strayed and {(lot.account, lot.cost, lot.units) for lot in filled} == {
        (lot.account, lot.cost, lot.units) for lot in shared.given
    }:
        return None
    found = " and ".join(
        f"{format(lot.units, 'f')} {lot.currency} {lot.spec}" for lot in filled if lot.account == empty.account
    )
    named = " and ".join(dict.fromkeys(leg.account for leg in takes if not _names_no_lot(leg.cost))) or into
    named = "the other postings fit" if says else "the new units name" if split else f"{named} names"
    return moves(empty, f" with a {{}}, which {method.name} booking fills from {found}, not from the lot {named}.")


def _empty_cost_matches(booking: Any, units: str = "the units sold") -> str:
    """What a `{}` reduction matches where an account booked STRICT or STRICT_WITH_SIZE holds several lots (w1/441)."""
    from beancount.core.data import Booking

    if booking is Booking.STRICT_WITH_SIZE:
        return f"an account's one lot, its whole holding, or a lot of exactly {units}"
    return "an account's one lot or its whole holding"


def _unfound_move(
    entry: Any,
    booked: Mapping[Any, Any],
    held: Callable[[str, str], Any],
    short: Callable[[str, str], bool],
    booking: Callable[[str], Any],
    *,
    assets: str,
    income: str,
    expenses: str,
) -> _UncostedMove | None:
    """The transfer that `entry`, as written, was meant as, when the load found no lot for it (w1/697).

    `-4 VTI {}` beside `4 VTI {100.00 USD, 2025-01-10}` is a transfer: the
    units one account gives up are the units others take in, no posting prices
    them, and no money comes in for them. Beancount's own words for one it
    cannot book, and the sale form, both led to a sale that never happened. The
    lot a posting names is the one moved; units no posting names a lot for
    leave in the order of the account's booking. None when the entry is no
    such move, when the lots held do not cover it, or when it failed for
    another reason, which keeps the load's words.
    """
    from beancount.core.amount import Amount
    from beancount.core.data import Booking

    moves, unstated = _written_moves(entry, expenses)
    legs: list[Any] = []
    notes: list[str] = []
    moved: dict[str, tuple[Any, str]] = {}  # each commodity moved, with the posting to blame and why
    taking: list[str] = []
    beside: dict[str, _SharedLots] = {}  # what moves whose lots the load would find take
    costed_in: set[str] = set()
    for currency, (gives, takes) in moves.items():
        holding = {leg.account: held(leg.account, currency) for leg in gives}
        methods = {account: booking(account) for account in holding}
        if any(short(leg.account, currency) for leg in takes) or Booking.AVERAGE in methods.values():
            continue
        lots = [
            lot
            for account, inventory in holding.items()
            for lot in _lots_taken(account, inventory, Decimal("Infinity"), methods[account])
        ]
        shared = _share_lots(gives, takes, lots)
        found = shared and _lot_not_found(entry, gives, takes, shared, holding, methods, booked)
        costed_in |= {lot.cost.currency for lot in shared.given} if shared else set()
        if shared and not found:
            beside[currency] = shared
        if not shared or not found:
            continue
        moved[currency] = found
        taking += [leg.account for leg in takes]
        legs += _move_legs(shared.given, shared.into)
        for account in holding:
            whole = [lot.units for lot in lots if lot.account == account]
            sent = sum((lot.units for lot in shared.given if lot.account == account), Decimal(0))
            if account in shared.ordered and sent < sum(whole):
                notes.append(_taken_in_order(account, len(whole), currency, methods[account]))
    if not moved:
        return None
    for currency, shared in beside.items():
        # Beside lots costed in another currency, a cost that names none is given whole too (w1/698).
        gives, takes = moves[currency]
        if len(costed_in) > 1 and any(not isinstance(leg.cost.currency, str) for leg in (*gives, *takes)):
            moved[currency] = gives[0], ""
            taking += [leg.account for leg in takes]
            legs += _move_legs(shared.given, shared.into)

    def root(leg: Any) -> str:
        return str(leg.account.split(":", 1)[0])

    kept = [
        leg
        for leg in entry.postings
        if isinstance(getattr(leg.units, "number", None), Decimal)
        and (leg.units.currency not in moved or leg.price is not None)
    ]
    left = _left_over(kept)
    if left and (unstated is None or root(unstated) == income):
        if any(root(leg) == assets and leg.units.number > 0 for leg in kept):
            return None  # Money comes in that only a gain explains: a sale.
    given_away = not any(account.split(":", 1)[0] == assets for account in taking)
    money = [leg for leg in kept if leg.cost is None]
    if unstated is not None:
        money += [unstated._replace(units=Amount(-number, currency)) for currency, number in (left or {}).items()]
    if any(root(leg) == assets and leg.units.number > 0 for leg in money) and any(
        leg.units.number < 0 and (leg.account in taking or (given_away and root(leg) != assets)) for leg in money
    ):
        return None  # Whoever takes the units pays for them, as trading accounts do: a sale.
    if given_away:
        notes.append(_GIVEN_AT_COST)
    spare = unstated is not None and left == {}
    if kept:
        notes.append(_keep_others(None if unstated is None or spare else unstated.account))
    if spare:
        notes.append(f"Leave out {unstated.account}: the postings balance without it.")
    posting, why = next(iter(moved.values()))
    into = tuple(dict.fromkeys(leg.account for leg in moves[posting.units.currency][1]))
    return _UncostedMove(entry, posting, into, (*legs, *kept), " ".join([_transfer_form(legs), *notes]), why)


def _unfound_split(
    entry: Any,
    booked: Mapping[Any, Any],
    held: Callable[[str, str], Any],
    short: Callable[[str, str], bool],
    booking: Callable[[str], Any],
    *,
    income: str,
    expenses: str,
    operating: str | None,
) -> _UncostedMove | None:
    """The split that `entry`, as written, was meant as, when the load found no lot for its old units (w1/699).

    `-10 VTI {}` beside `20 VTI {50.00 USD, 2025-01-10}` in the same account,
    which holds two lots, was told the sale form, and following it booked a
    gain nobody made. A split has no price, brings no money in and books no
    income: beside it stands at most a fee and what pays it. So an entry with
    a gains leg, cash that comes in, or a posting with no amount and nothing
    to take is a sale beside a purchase, and gets None, as does one whose new
    units cost other than the lots do. Every split in the entry is written out.

    `operating` is given for an entry that loaded, under NONE booking. There a
    `{}` is refused, as a sale's is, only when its lots are costed in the
    currency a sale's proceeds would come in; any other is written as before.
    """
    from beancount.core.amount import Amount
    from beancount.core.data import Booking
    from beancount.core.number import MISSING

    legs: list[str] = []
    notes: list[str] = []
    count = 0
    blamed: tuple[Any, str] | None = None
    splits = _written_splits(entry)
    for gives, takes in splits:
        account, currency = gives[0].account, gives[0].units.currency
        holding, method = held(account, currency), booking(account)
        if short(account, currency) or method is Booking.AVERAGE:
            return None
        lots = _lots_taken(account, holding, Decimal("Infinity"), method)
        found = _split_lots(gives, takes, lots)
        if found is None:
            return None
        shared, written, said = found
        if operating and _sale_proceeds(entry, gives[:1], income, operating)[0] != shared.given[0].cost.currency:
            return None
        blamed = blamed or _lot_not_found(entry, gives, takes, shared, {account: holding}, {account: method}, booked)
        legs += written
        notes += said
        count += len(shared.given)
        if shared.ordered and sum(lot.units for lot in shared.given) < sum(lot.units for lot in lots):
            notes.append(_taken_in_order(account, len(lots), currency, method, "split"))
    if blamed is None:
        return None
    own = {id(leg) for sides in splits for side in sides for leg in side}
    others = [leg for leg in entry.postings if id(leg) not in own]
    spare = [leg for leg in others if leg.units is MISSING]
    kept = [leg for leg in others if leg.units is not MISSING]
    left = _left_over(kept)
    if left is None or len(spare) > 1 or bool(left) != bool(spare):
        return None
    money = [leg for leg in kept if leg.cost is None]
    money += [leg._replace(units=Amount(-number, currency)) for leg in spare for currency, number in left.items()]
    for leg in money:
        root = leg.account.split(":", 1)[0]
        if root == income or (leg.units.number > 0 and root != expenses):
            return None
    if others:
        notes.append(_keep_others(spare[0].account if spare else None))
    posting, why = blamed
    hint = " ".join([_split_form(legs, count), *notes])
    return _UncostedMove(entry, posting, (posting.account,), (*_booked_legs(legs), *kept), hint, why)


@dataclass(frozen=True)
class _CarriedCost:
    """A transaction, as written, read as a corporate action: its new units keep the cost of the lots given up."""

    gives: list[Any]  # the postings that give units up
    says: str  # what they do, as a refusal words it
    shared: _SharedLots  # the lots
    postings: tuple[Any, ...]  # the transaction's, with the lots named
    hint: str
    certain: bool  # else it reads as a sale as well, and `hint` goes after the sale form
    price: str = ""  # what that sale would be priced at, where the new units' cost says it


@dataclass(frozen=True)
class _Exchange:
    """A transaction, as written, that gives up units naming no lot and says nothing of a sale (w1/705).

    No posting has a price or posts to an income account.
    """

    entry: Any
    commodity: str
    gives: list[Any]  # the postings that give it up
    kept: list[Any]  # the others that state an amount
    blank: Any  # the one that does not, or None
    lots: list[MovedLot]  # held by the accounts that give it up, in the order their booking takes them
    booking: Any  # the first such account's
    income: str
    expenses: str

    @classmethod
    def of(
        cls,
        entry: Any,
        held: Callable[[str, str], Any],
        short: Callable[[str, str], bool],
        booking: Callable[[str], Any],
        income: str,
        expenses: str,
    ) -> _Exchange | None:
        """`entry` read so, given what each account holds; None when it is no such transaction."""
        from beancount.core.data import Booking
        from beancount.core.number import MISSING

        stated = [leg for leg in entry.postings if leg.units is not MISSING]
        blank = [leg for leg in entry.postings if leg.units is MISSING]
        if (
            len(blank) > 1
            or any(leg.account.split(":", 1)[0] == income for leg in entry.postings)
            or any(leg.price is not None or (leg.cost is not None and leg.cost.merge) for leg in stated)
            or not all(isinstance(leg.units.number, Decimal) and isinstance(leg.units.currency, str) for leg in stated)
        ):
            return None
        out = [leg for leg in stated if leg.units.number < 0]
        unnamed = {leg.units.currency: leg for leg in out if _names_no_lot(leg.cost)}
        unnamed = {
            currency: leg for currency, leg in unnamed.items() if not held(leg.account, leg.units.currency).is_empty()
        }
        if len(unnamed) != 1:
            return None
        commodity = next(iter(unnamed))
        gives = [leg for leg in out if leg.units.currency == commodity]
        accounts = list(dict.fromkeys(leg.account for leg in gives))
        if any(
            short(leg.account, commodity) or booking(leg.account) is Booking.AVERAGE
            for leg in stated
            if leg.units.currency == commodity
        ):
            return None
        lots = [
            lot
            for account in accounts
            for lot in _lots_taken(account, held(account, commodity), Decimal("Infinity"), booking(account))
        ]
        costed_in = {lot.cost.currency for lot in lots}
        kept = []
        for leg in stated:
            if leg.units.number < 0 and leg.units.currency == commodity:
                continue
            stated_cost = leg.cost is not None and _stated_cost(leg) is not None
            if stated_cost and _cost_currency(leg) is None and len(costed_in) == 1:
                leg = leg._replace(cost=leg.cost._replace(currency=next(iter(costed_in))))
            kept.append(leg)
        return cls(entry, commodity, gives, kept, next(iter(blank), None), lots, booking(accounts[0]), income, expenses)

    @property
    def units(self) -> Decimal:
        """How many units are given up."""
        return -sum((leg.units.number for leg in self.gives), Decimal(0))

    def settles(self, given: Iterable[MovedLot]) -> bool:
        """Whether the entry balances with these lots at their cost, or leaves a posting with no amount one to take."""
        owed = _left_over([*self.kept, *_reductions(given)])
        if owed is None or self.blank is not None:
            return owed is not None and len(owed) <= 1
        # Beancount's tolerance: half the last digit of an amount with no cost.
        places = [leg.units for leg in self.kept if leg.cost is None and _exponent(leg.units.number) < 0]
        slack = {units.currency: Decimal(1).scaleb(_exponent(units.number)) / 2 for units in places}
        return all(abs(number) <= slack.get(currency, 0) for currency, number in owed.items())

    def realizes(self, given: list[MovedLot], units: list[Any], bought: Sequence[Any] = ()) -> bool:
        """Whether an expense takes the difference between what the lots `given` cost and their new `units` do."""
        others = self.entry._replace(postings=[*self.kept, *([] if self.blank is None else [self.blank])])
        booked = [*_reductions(given), *(leg for leg in self.kept if leg.cost is not None)]
        return _books_difference(others, booked, units, given, list(bought), self.income, self.expenses)

    def draws(self, back: list[Any], fits: Callable[[list[MovedLot]], bool]) -> list[_SharedLots]:
        """The ways the units can leave the lots held that `fits` accepts, in the order the lots are taken.

        They take the lots in order, or each posting one lot or several whole ones.
        So do the old units behind each posting of `back`, its share of them,
        out of the lots of the date it carries when there are any.
        """
        from beancount.core.amount import Amount
        from beancount.core.position import CostSpec

        Share = list[tuple[Decimal, MovedLot | None]]  # Units, and the lot they leave unless it is the next in order.

        def ways(units: Decimal, among: list[MovedLot]) -> list[Share]:
            sizes = range(2, len(among) + 1)
            mixes = itertools.chain.from_iterable(itertools.combinations(among, size) for size in sizes)
            whole = [mix for mix in itertools.islice(mixes, _LOT_MIXES) if sum(lot.units for lot in mix) == units]
            named: list[Share] = [[(units, lot)] for lot in among if lot.units >= units]
            named += [[(lot.units, lot) for lot in mix] for mix in whole]
            return [*named, [(units, None)]]

        choices: list[list[list[Share]]] = [
            [[[(self.units, None)]]],
            [ways(-leg.units.number, self.lots) for leg in self.gives],
        ]
        adding = sum((leg.units.number for leg in back), Decimal(0))
        olds = [_exact_quotient(leg.units.number * self.units, adding) for leg in back]
        if back and all(olds):
            of_day = [[lot for lot in self.lots if lot.cost.date == leg.cost.date] or self.lots for leg in back]
            choices.append([ways(units, among) for units, among in zip(olds, of_day, strict=True) if units])
        found: dict[Any, _SharedLots] = {}
        for pieces in choices:
            for way in itertools.islice(itertools.product(*pieces), _LOT_MIXES):
                parts = [part for piece in way for part in piece]
                named = [replace(lot, units=units) for units, lot in parts if lot]
                if len(named) == len(parts) and not fits(named):
                    continue
                asked = []
                for units, lot in parts:
                    cost = lot and CostSpec(
                        lot.cost.number, None, lot.cost.currency, lot.cost.date, lot.cost.label, False
                    )
                    asked.append(self.gives[0]._replace(units=Amount(units, self.commodity), cost=cost))
                shared = _share_lots(self.gives, asked, self.lots, opened_first=False)
                if shared and not shared.strayed and fits(shared.given):
                    found.setdefault(tuple((lot.account, lot.cost, lot.units) for lot in shared.given), shared)
        return list(found.values())

    def price(self, total: Decimal, currency: str) -> str:
        """The price of the units given up, sold for `total`, or a placeholder where it does not divide evenly."""
        each = _exact_quotient(total, self.units)
        return f"@ {'PRICE' if each is None else format(each, 'f')} {currency}"

    def fitting(self, fits: list[_SharedLots]) -> list[str]:
        """The note that says which lots fit the entry, when no one does alone."""
        if len(fits) == 1:
            return []
        names = [_named_lots(fit.given) for fit in fits]
        if len(names) > 4:
            names = [*names[:3], f"{len(names) - 3} others"]
        return [
            f"The other postings balance with {', '.join(names[:-1])} or {names[-1]}, taken here "
            f"{_first_taken(self.booking)} first; name the lots given up if they are others."
        ]

    def carried(
        self, says: str, form: str, shared: _SharedLots, new: list[str], kept: list[Any], notes: list[str], **how: Any
    ) -> _CarriedCost:
        """The answer: the lots `shared`, the `new` postings to write beside them and those `kept` as they are."""
        from beancount.core.position import Cost

        spare = self.blank is not None and not _left_over([*self.kept, *_reductions(shared.given)])
        if kept or self.blank is not None:
            notes = [*notes, _keep_others(None if self.blank is None or spare else self.blank.account)]
        if spare:
            notes = [*notes, f"Leave out {self.blank.account}: the postings balance without it."]
        booked = [
            leg if leg.cost is None else leg._replace(cost=Cost(*_cost_terms(leg.cost, leg.units, self.entry.date)))
            for leg in kept
        ]
        postings = (*_reductions(shared.given), *_booked_legs(new), *booked)
        return _CarriedCost(self.gives, says, shared, postings, " ".join([form, *notes]), **how)


def _named_lots(lots: Iterable[MovedLot]) -> str:
    """`lots` as a refusal names them: `10 VTI {100.00 USD, 2024-01-10}`."""
    return " and ".join(f"{format(lot.units, 'f')} {lot.currency} {lot.spec}" for lot in lots)


def _reductions(lots: Iterable[MovedLot]) -> list[Any]:
    """The postings that take `lots` out of the accounts that hold them."""
    from beancount.core.amount import Amount
    from beancount.core.data import Posting

    return [Posting(lot.account, Amount(-lot.units, lot.currency), lot.cost, None, None, None) for lot in lots]


def _redated(leg: Any, days: list[datetime.date]) -> list[str]:
    """The note that new units are given their lots' `days` and not the date typed, if one was."""
    if leg.cost.date is None or days == [leg.cost.date]:
        return []
    return [
        f"The new units are dated {' and '.join(map(str, days))}, when the old ones were acquired, not "
        f"{'all ' if leg.cost.date in days else ''}{leg.cost.date}, so a later sale counts its holding "
        "period from then; to start a new one on purpose, write that date."
    ]


def _recosted_exchange(exchange: _Exchange) -> _CarriedCost | None:
    """The return of capital or spin-off an exchange is: its units come back at another cost, and none is sold (w1/705).

    `-10 VTI {}` beside `10 VTI {95.00 USD, 2024-01-10}` and 50.00 USD in cash
    was told the sale form, at 5.00 USD a share. The lot given up is the one
    the entry balances with at its cost, and the refusal says so when several
    do. An expense that takes most of the difference says it was sold
    (`_books_difference`), as does a part of the units back at no more than
    each cost: cash came in for the rest. Cash left to fill balances with any
    lot, so only the date the new units carry says which, and with none the
    entry reads as a sale beside a purchase as well. When no lot balances it,
    the answer goes beside the sale form too, with the lot that comes nearest.
    """
    back = [leg for leg in exchange.kept if leg.units.currency == exchange.commodity]
    left = _left_over(exchange.kept)
    if left is None or not back or any(leg.cost is None or _stated_cost(leg) is None for leg in back):
        return None
    settled = exchange.draws(back, exchange.settles)
    fits: list[tuple[_SharedLots, list[Any]]] = []
    for shared in settled:
        bought = _bought_beside(back, shared.given)
        units = [leg for leg in back if not any(leg is other for other in bought)]
        if not units or not _recosted(units, shared.given) or exchange.realizes(shared.given, units, bought):
            continue
        old, new = exchange.units, sum(leg.units.number for leg in units)
        cost = sum(lot.units * lot.cost.number for lot in shared.given)
        if new >= old or sum((_stated_cost(leg) or (0,))[0] for leg in units) * old > cost * new:
            fits.append((shared, units))
    if not fits:
        return None if settled else _unsettled(exchange, left)

    def named(fit: tuple[_SharedLots, list[Any]]) -> tuple[bool, bool]:
        # Whether the lots have the dates, and the labels, their new units carry.
        costs = [lot.cost for lot in fit[0].given]
        return (
            {leg.cost.date for leg in fit[1] if leg.cost.date} <= {cost.date for cost in costs},
            {leg.cost.label for leg in fit[1] if leg.cost.label} <= {cost.label for cost in costs},
        )

    best = max(map(named, fits))
    fits = [fit for fit in fits if named(fit) == best]
    certain = exchange.blank is None or (best[0] and any(leg.cost.date for leg in fits[0][1]))
    if not certain:  # Cash left to fill would pay for a higher cost: sold and bought back.
        cost = sum(left.values())
        fits = [fit for fit in fits if sum(lot.units * lot.cost.number for lot in fit[0].given) >= cost]
        if not fits:
            return None
    shared, units = fits[0]
    legs: list[str] = []
    uneven: list[str] = []
    notes: list[str] = []
    kept = exchange.kept
    for leg, (written, odd, _) in zip(units, _dated_legs(units, shared.given, recosted=True), strict=True):
        days = sorted({lot.cost.date for lot in _booked_legs(written)})
        if len(written) > 1 or days != [leg.cost.date]:
            kept = [other for other in kept if other is not leg]
            legs += written
            uneven += odd
            notes += _redated(leg, days)
    into = " and ".join(dict.fromkeys(leg.account for leg in back))
    old_legs = [_leg_at_cost(leg) for leg in _reductions(shared.given)]
    return exchange.carried(
        f"gives up {exchange.commodity} that {into} takes back at another cost with no gain booked, as a return of "
        "capital does",
        _split_form([*old_legs, *legs], len(old_legs), "a return of capital or a spin-off", "its date" if legs else ""),
        shared,
        legs,
        kept,
        [*_rewritten_costs(uneven, []), *notes, *exchange.fitting([fit[0] for fit in fits])],
        certain=certain,
    )


def _unsettled(exchange: _Exchange, left: dict[str, Decimal]) -> _CarriedCost | None:
    """What a return of capital that no lot balances is told beside the sale form: what its lot has to cost (w1/705)."""
    if exchange.blank is not None or len(left) != 1 or len(exchange.gives) > 1:
        return None
    ((currency, owed),) = left.items()
    holding = [lot for lot in exchange.lots if lot.units >= exchange.units and lot.cost.currency == currency]
    if owed <= 0 or not holding:
        return None
    near = replace(min(holding, key=lambda lot: abs(exchange.units * lot.cost.number - owed)), units=exchange.units)
    cost = near.units * near.cost.number
    if abs(cost - owed) < _DUST:
        return None
    hint = (
        "If nothing was sold, as in a return of capital or a spin-off, the units given up cost what the other postings "
        f"add up to, {format(owed, 'f')} {currency}, and no one lot held did: the nearest, {_named_lots([near])}, cost "
        f"{format(_trimmed(cost), 'f')} {currency}. Correct the amounts, then name the lot on the old units."
    )
    # The sale form reads the cash alone as the proceeds, when what comes back is part of them.
    cash = any(leg.cost is None and leg.units.number > 0 for leg in exchange.kept)
    price = exchange.price(owed, currency) if cash else ""
    return _CarriedCost(exchange.gives, "", _SharedLots([near], [], set(), False), (), hint, certain=False, price=price)


def _renamed_exchange(exchange: _Exchange, money: Callable[[str], bool] | None) -> _CarriedCost | None:
    """The ticker change or share-for-share merger an exchange is: another commodity takes the lot's cost over (w1/705).

    `-10 FB` beside `10 META {100.00 USD, 2024-01-10}` is no sale: the new
    units cost in all what the lot did, and carry its date. Without that date
    they may have been bought for what the lot fetched, as shares paid for
    out of a money market fund are, so the answer goes beside the sale form.
    It does too where neither side has a cost and the write is read against
    the ledger's `money`: a currency, or units held with no cost, that is
    proceeds and no new share.
    """
    from beancount.core.amount import Amount
    from beancount.core.interpolate import compute_residual
    from beancount.core.position import CostSpec

    gives, kept = exchange.gives, exchange.kept
    if any(leg.units.currency == exchange.commodity for leg in kept):
        return None
    taken = [leg for leg in kept if leg.units.number > 0 and leg.account.split(":", 1)[0] != exchange.expenses]
    costed = [leg for leg in taken if leg.cost is not None and _stated_cost(leg) is not None]
    bare = [leg for leg in taken if _names_no_lot(leg.cost) and money is not None and not money(leg.units.currency)]
    new = [*costed, *bare]
    # Whether the entry is only the old units and the new, beside a fee and what pays it.
    beside = _left_over([leg for leg in kept if not any(leg is other for other in new)])
    alone = beside == {} and exchange.blank is None and len(new) == 1
    alone = alone and {leg.account for leg in gives} == {new[0].account}
    what = "a ticker change or a share-for-share merger"
    says, price, certain = "", "", False
    notes: list[str] = []
    if costed and not bare:
        if len({_cost_currency(leg) for leg in costed}) > 1 or _left_over(kept) is None:
            return None
        total = sum(((_stated_cost(leg) or (Decimal(0),))[0] for leg in costed), Decimal(0))
        cost = CostSpec(None, total, _cost_currency(costed[0]), None, None, False)
        worth = costed[0]._replace(units=Amount(exchange.units, exchange.commodity), cost=cost)
        fits = [
            way
            for way in exchange.draws(
                [], lambda given: exchange.settles(given) or (alone and not _recosted(costed, given))
            )
            if not exchange.realizes(way.given, [worth])
        ]
        days = {leg.cost.date for leg in costed if leg.cost.date and leg.cost.date < exchange.entry.date}
        dated = [way for way in fits if days & {lot.cost.date for lot in way.given}]
        certain, fits = bool(dated), dated or fits
        if not fits or not (certain or alone):
            return None
        shared, notes = fits[0], exchange.fitting(fits)
        over = dict.fromkeys(leg.units.currency for leg in costed if leg.cost.date in days or not certain)
        says = (
            f"gives up {exchange.commodity} for {' and '.join(over)} that takes its cost over, as a ticker change or a "
            "merger does"
        )
        if certain and exchange.settles(shared.given):
            old = [_leg_at_cost(leg) for leg in _reductions(shared.given)]
            return exchange.carried(says, _split_form(old, len(old), what, ""), shared, [], kept, notes, certain=True)
        price = exchange.price(total, str(_cost_currency(costed[0])))
    elif bare and alone:
        lots = [lot for lot in exchange.lots if _spec_matches(new[0], lot.cost)]
        shared = _SharedLots(_cut_lots(lots, exchange.units)[0], [], set(), False)
        covered = sum(lot.units for lot in shared.given) == exchange.units
        if not covered or not all(_names_no_lot(leg.cost) for leg in gives):
            return None
        if exchange.units < sum(lot.units for lot in lots) and len(lots) > 1:
            notes = [
                _taken_in_order(gives[0].account, len(lots), exchange.commodity, exchange.booking, "were exchanged")
            ]
    else:
        return None
    cost = new[0].cost or CostSpec(None, None, None, None, None, False)
    legs, uneven, restated = _new_units(new[0]._replace(cost=cost), shared.given)
    old = [_leg_at_cost(leg) for leg in _reductions(shared.given)]
    if not compute_residual([*_reductions(shared.given), *_booked_legs(legs)]).is_empty():  # type: ignore[no-untyped-call]
        return None  # Costs so long that no posting carries them exactly.
    form = _split_form(
        [*old, *legs],
        len(old),
        what if certain else f"{what} that carries the cost over",
        "its date" if certain else "its cost and date",
    )
    kept = [leg for leg in kept if leg is not new[0]]
    notes = [*_rewritten_costs(uneven, restated), *notes]
    return exchange.carried(says, form, shared, legs, kept, notes, certain=certain, price=price)


def _written_exchange(entry: Any) -> list[tuple[list[Any], list[Any]]]:
    """What `entry`, as written, gives up with no lot named and what it takes in at a cost, as `_Exchange` reads it.

    One pair of postings at most, only to say which accounts to follow (w1/705).
    """
    legs = [leg for leg in entry.postings if isinstance(getattr(leg.units, "number", None), Decimal)]
    gives = [leg for leg in legs if leg.units.number < 0 and _names_no_lot(leg.cost)]
    takes = [leg for leg in legs if leg.units.number > 0 and leg.cost is not None]
    return [(gives, takes)] if gives and takes else []


def _carried_cost(
    entry: Any,
    held: Callable[[str, str], Any],
    short: Callable[[str, str], bool],
    booking: Callable[[str], Any],
    *,
    income: str,
    expenses: str,
    money: Callable[[str], bool] | None = None,
) -> _CarriedCost | None:
    """The corporate action `entry`, as written, was meant as, where its old units name no lot (w1/705).

    None when it is a sale: a posting has a price, an income account stands
    beside it, or no units come back for the ones given up.
    """
    exchange = _Exchange.of(entry, held, short, booking, income, expenses)
    return None if exchange is None else _recosted_exchange(exchange) or _renamed_exchange(exchange, money)


def _unfound_exchange(
    entry: Any,
    booked: Mapping[Any, Any],
    held: Callable[[str, str], Any],
    short: Callable[[str, str], bool],
    booking: Callable[[str], Any],
    *,
    income: str,
    expenses: str,
) -> _UncostedMove | None:
    """The return of capital, spin-off, ticker change or merger that `entry`, as written, was meant as (w1/705).

    As `_unfound_split` does for a split, where the load found no lot for the
    old units. None too when it may be a sale as well: `_carried_cost` is
    asked again for what goes beside the sale form.
    """
    read = _carried_cost(entry, held, short, booking, income=income, expenses=expenses)
    if read is None or not read.certain:
        return None
    accounts = dict.fromkeys(leg.account for leg in read.gives)
    commodity = read.gives[0].units.currency
    holding = {account: held(account, commodity) for account in accounts}
    methods = {account: booking(account) for account in accounts}
    found = _lot_not_found(entry, read.gives, [], read.shared, holding, methods, booked, read.says)
    if found is None:
        return None
    posting, why = found
    return _UncostedMove(entry, posting, (posting.account,), read.postings, read.hint, why)


def _uncosted_moves(
    entries: list[Any],
    own: Callable[[Any], bool],
    booking_method: Any,
    *,
    assets: str,
    income: str,
    expenses: str,
    operating: str | None,
    written: Mapping[tuple[Any, Any], Any],
    failed: set[tuple[Any, Any]],
    refused: set[tuple[Any, Any]],
) -> list[_UncostedMove]:
    """The `own` transactions that move units held at cost to other accounts with neither a cost nor a price.

    `-4 VTI` beside `4 VTI` balances with no lot named, so Beancount reduces
    none: the old account keeps its lot whole beside a `-4 VTI` short, and
    the new one gets units with no cost and no date, whose sale books no gain
    (w1/696). A move is a commodity whose legs with neither a cost nor a price
    take units out of one account and into another, judged by what each account
    gives up or takes in all. It is refused when an account that holds lots at
    cost gives up more than the units it holds with no cost.

    A move that reduces no lot is written as before: cash or points held with
    no cost, a commodity the account holds no lots of (a short, a transfer
    undone from the account it went to), and an account under NONE or AVERAGE
    booking, which match no lot. So is one into an account that is short of
    the commodity, where a posting at cost would have to match that short. A
    leg Beancount filled counts on either side, except where `_uncosted_legs`
    reads the transaction as a sale: it is the gains leg, or the only leg
    taking units in, whose account held none and lists no currencies.

    A commodity another leg is priced or costed in is paid with, not moved:
    `-0.1 BTC` beside `2 ETH @ 0.05 BTC` leaves the same short beside the lot,
    and the swap's gain is never booked (w1/703). It is judged by the same
    count, and refused with the sale form, what the units buy at its value in
    the lot's cost currency. Units that arrive in another asset account beside
    such a payment take their lot with them.

    Where the legs quoted in it give up that value instead, the commodity is
    bought: `0.1 BTC` beside `-6000.00 USD @@ 0.1 BTC` books BTC with no cost
    beside the lot, as a purchase at a price alone does (`_uncosted_legs`),
    and is refused with the purchase form (w1/706). It is judged by what each
    account takes in all, beyond what an income leg in it or an account that
    holds it with no cost gives up, which may arrive with none: coins that
    pass through are written as before. The form has those at what the
    purchase cost, and a fee taken out of the coin as money (w1/709). Lots
    another account gives up beside the purchase are moved with their cost.
    A leg given no amount counts as what it was filled with there too: money,
    where its account never held the coin (w1/710). One of the entries
    `refused` for a leg of its own, by location, is judged so once that leg is
    rewritten.

    A purchase at a cost whose cash is quoted in the units bought states both
    sides twice, and a leg given no amount takes them: `0.1 BTC {60000.00
    USD}` beside `-6000.00 USD @@ 0.1 BTC` leaves it 0.1 BTC and -6000.00 USD.
    That is refused whatever the account holds, and told to drop the price
    (w1/710). So is a sale: `-0.1 BTC {} @ 70000.00 USD` beside `7000.00 USD
    @@ 0.1 BTC` leaves the gains leg 3000.00 USD and -0.1 BTC. Where it has no
    price it is told one as well, what the cash says the units fetched, or
    the one a gain stated in money makes; at `{}` the load then finds no lot,
    and it is judged as if it had. Units moved, or bought and sold with no
    cost for cash of their own, are left out of that sale (w1/711).

    A transaction after a refused one is judged as if that one were written
    with its lots, so a batch's next move out of the account is given the
    next lot, and a move on from the account it went to is refused with it.

    `written` holds the write's own transactions as written, by location. One
    that names a lot in only some of its postings, or `{}`, is judged so
    (`_unfound_move`) when its location is among those the load `failed`, or
    where booking filled the `{}` from the other postings (w1/697). So is one
    that takes the units back in the same account (`_unfound_split`, w1/699),
    and one that gives their cost to units at another cost, or of another
    commodity (`_unfound_exchange`, w1/705). A posting with no amount, filled
    with old units that have no cost, asks that last question too.
    """
    from beancount.core.amount import Amount
    from beancount.core.convert import get_weight
    from beancount.core.data import Booking, Open, Transaction, entry_sortkey
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    def root(account: str) -> str:
        return account.split(":", 1)[0]

    Quoted = dict[str, tuple[list[Any], list[Any]]]

    def moving(entry: Any) -> tuple[dict[str, list[Any]], Quoted, Quoted]:
        # Each commodity the entry moves so, with the legs that move it; each
        # it pays with, with those legs and the ones it pays for; and each it
        # receives, with those legs and the ones it is paid with.
        legs: dict[str, list[Any]] = {}
        quoted: dict[str, list[Any]] = {}
        for posting in entry.postings:
            if not isinstance(getattr(posting.units, "number", None), Decimal):
                continue
            if posting.cost is not None or posting.price is not None:
                quoted.setdefault(get_weight(posting).currency, []).append(posting)  # type: ignore[no-untyped-call]
            elif isinstance((posting.meta or {}).get("lineno"), int):  # A pad's posting has no line.
                legs.setdefault(posting.units.currency, []).append(posting)
        moved: dict[str, list[Any]] = {}
        paid: Quoted = {}
        received: Quoted = {}
        for currency, group in legs.items():
            bought = quoted.get(currency, [])
            due = sum((get_weight(leg).number for leg in bought), Decimal(0))  # type: ignore[no-untyped-call]
            if bought and (not due or any(leg.cost is not None and leg.units.number < 0 for leg in bought)):
                continue  # Nothing paid with them, or a lot costed in them sold, which no other currency can price.
            stated = [leg.units.number for leg in group if not leg.meta.get("__automatic__")]
            # Booking rounds what it fills in, to nothing for a small fee
            # (w1/657), so that leg counts for what the others leave.
            rest = -sum(stated, Decimal(0)) - due
            if bought:  # A `@@` total was divided to 28 digits, whose last ones are no amount written.
                with localcontext() as wide:
                    wide.prec = 100
                    rest = rest.quantize(Decimal(1).scaleb(due.adjusted() - 24)).normalize()
            filled = Amount(rest, currency)
            group = [leg._replace(units=filled) if leg.meta.get("__automatic__") else leg for leg in group]
            numbers = [leg.units.number for leg in group]
            if due < 0:
                received[currency] = group, bought
            elif bought and min(numbers) < 0:
                paid[currency] = group, bought
            elif min(numbers) < 0 < max(numbers):
                moved[currency] = group
        return moved, paid, received

    # A transaction the load refuses keeps that refusal: a move that does not
    # balance, or into an account that is not open or takes no such units.
    moves = {
        id(entry): moving(entry)
        for entry in entries
        if isinstance(entry, Transaction) and own(entry) and _meta_location(entry) not in failed
    }
    watched = (
        {
            (leg.account, leg.units.currency)
            for moved, *trades in moves.values()
            for group in (*moved.values(), *(side for trade in trades for sides in trade.values() for side in sides))
            for leg in group
        }
        | {  # The lots sold beside something quoted in their units (w1/711).
            (leg.account, leg.units.currency)
            for entry in entries
            if id(entry) in moves
            for leg in entry.postings
            if leg.cost is not None and any(leg.units.currency in trades for trades in moves[id(entry)][1:])
        }
    )
    asked: dict[tuple[Any, Any], Any] = {}
    for place, entry in written.items():
        for sides in [*_written_moves(entry, expenses)[0].values(), *_written_splits(entry), *_written_exchange(entry)]:
            asked[place] = entry
            watched |= {(leg.account, leg.units.currency) for side in sides for leg in side}
        if place in failed and (unlisted := _written_sale(entry)) is not None:
            asked[place] = entry
            watched |= {(leg.account, leg.units.currency) for leg in unlisted[0]}
    if not watched:
        return []
    opened: dict[str, Any] = {}
    lots: dict[tuple[str, str], Inventory] = {}
    uncosted: dict[tuple[str, str], Decimal] = {}

    def booking(account: str) -> Any:
        return getattr(opened.get(account), "booking", None) or booking_method

    def matches(account: str) -> bool:
        return booking(account) not in (Booking.NONE, Booking.AVERAGE)

    def short(account: str, currency: str) -> bool:
        # Whether a posting at cost would have to match a short there.
        owes = uncosted.get((account, currency), 0) < 0
        owes |= any(lot.units.number < 0 for lot in lots.get((account, currency), ()))
        return owes and booking(account) is not Booking.NONE

    def fills_from_others(entry: Any, written: Any) -> bool:
        # Whether booking filled a `{}` from the other postings, so the entry
        # loaded with no lot reduced: under NONE booking, or from an account
        # that holds none until a refused move is written.
        return any(
            isinstance(leg.cost, Cost) and leg.cost.currency == leg.units.currency for leg in entry.postings
        ) or any(
            leg.cost is not None and _names_no_lot(leg.cost) and booking(leg.account) is Booking.NONE
            for leg in written.postings
        )

    def known(account: str, currency: str) -> bool:
        # Whether the account takes the commodity: its open lists it (one that lists only others does not load),
        # or it held some before the transaction.
        key = (account, currency)
        listed = getattr(opened.get(account), "currencies", None)
        return bool(listed or any(lots.get(key, ())) or uncosted.get(key))

    def takes(entry: Any, currency: str, group: list[Any]) -> list[tuple[str, Decimal]]:
        # What each account takes in, empty when the entry is written as before or is a sale's to judge.
        net = nets(group)
        into = [(account, number) for account, number in net.items() if number > 0]
        fill = next((leg for leg in group if leg.meta.get("__automatic__") and net[leg.account] > 0), None)
        if fill is not None:
            if _fills_gains(entry, fill, income) or (len(into) == 1 and not known(fill.account, currency)):
                return []
        return [] if any(short(account, currency) for account, _ in into) else into

    def gives(
        entry: Any, currency: str, group: list[Any], notes: list[str], go: str = "move", how: str = "moved"
    ) -> list[MovedLot]:
        # The lots the accounts giving units up have to reduce, then what they
        # give up with no cost; empty when no lot has to be reduced. `go` and
        # `how` say in the notes what the units do.
        taken: list[MovedLot] = []
        free: list[MovedLot] = []
        for account in dict.fromkeys(leg.account for leg in group):
            out = -sum(leg.units.number for leg in group if leg.account == account)
            if out <= 0:
                continue
            held = Inventory(lots.get((account, currency)))
            for posting in entry.postings:  # A sale beside the move reduces the same lots.
                if (posting.account, posting.units.currency) == (account, currency) and isinstance(posting.cost, Cost):
                    if posting.units.number < 0:
                        held.add_amount(posting.units, posting.cost)
            count = sum(lot.units.number > 0 for lot in held)
            owed = out - max(uncosted.get((account, currency), Decimal(0)), Decimal(0))
            if owed <= 0 or not count or not matches(account):
                free.append(MovedLot(account, out, currency, None))
                continue
            if owed < out:
                free.append(MovedLot(account, out - owed, currency, None))
                notes.append(f"The {format(out - owed, 'f')} {currency} {account} holds with no cost {go} without one.")
            names = _lots_taken(account, held, owed, booking(account))
            taken += names
            covered = sum((lot.units for lot in names), Decimal(0))
            if covered < owed:
                notes.append(
                    f"{account} holds only {format(covered, 'f')} {currency} at cost, {format(owed - covered, 'f')} "
                    "fewer than it gives up here."
                )
            elif count > 1 and covered < sum(lot.units.number for lot in held if lot.units.number > 0):
                notes.append(_taken_in_order(account, count, currency, booking(account), how))
        return [*taken, *free] if taken else []

    def plain(leg: Any) -> bool:
        # Whether the leg's account holds its commodity, and only with no cost.
        key = (leg.account, leg.units.currency)
        return uncosted.get(key, Decimal(0)) > 0 and not any(lots.get(key, ()))

    def money(leg: Any) -> bool:
        # Whether a form prices a quoted leg, as what is given up, cash and what is held with no cost are.
        return leg.units.number < 0 or root(leg.account) != assets or leg.units.currency == operating or plain(leg)

    def leg_of(entry: Any, currency: str, account: str, number: Decimal) -> Any:
        # The account's units of a commodity as one posting, with neither a cost nor a price.
        return entry.postings[0]._replace(account=account, units=Amount(number, currency), cost=None, price=None)

    def nets(group: list[Any]) -> dict[str, Decimal]:
        # What each account takes in all, negative for what it gives up.
        net: dict[str, Decimal] = {}
        for leg in group:
            net[leg.account] = net.get(leg.account, Decimal(0)) + leg.units.number
        return net

    def trade(entry: Any, currency: str) -> tuple[list[Any], list[Any]]:
        # The legs that take in or give up a commodity something is quoted in, and the legs quoted in it.
        _, paid, received = moves[id(entry)]
        return paid[currency] if currency in paid else received[currency]

    def pays(entry: Any, currency: str, notes: list[str]) -> list[Any]:
        # The postings that give up the lots a payment has to reduce, with the
        # form for them in `notes`; empty when it is written as before.
        group, bought = moves[id(entry)][1][currency]
        gains = next((leg.account for leg in _fills(entry) if root(leg.account) == income), None)
        stated = [leg for leg in group if gains is None or not leg.meta.get("__automatic__")]
        net = nets(stated)
        into = [(account, number) for account, number in net.items() if number > 0 and root(account) == assets]
        given = gives(entry, currency, stated, notes, "go", "were given up")
        if not given or any(short(account, currency) for account, _ in into):
            return []
        out = -sum((number for number in net.values() if number < 0), Decimal(0))
        paid, sent = _cut_lots(given, out - sum((number for _, number in into), Decimal(0)))
        moved = _move_legs(sent, into)

        form = _payment_form(
            entry,
            paid,
            [(leg, leg.cost is None and money(leg)) for leg in bought],
            [(account, number) for account, number in net.items() if number > 0 and root(account) != assets],
            moved,
            due=-sum(net.values(), Decimal(0)) if len(stated) == len(group) else None,
            income=income,
            gains=gains,
        )
        notes.insert(0, form)
        return [
            *(
                group[0]._replace(account=lot.account, units=Amount(-lot.units, currency), cost=lot.cost)
                for lot in paid
            ),
            *moved,
        ]

    def costs(
        entry: Any,
        currency: str,
        legs: Sequence[Any],
        cost_in: str,
        total: Decimal | None,
        *,
        moved: Container[str] = (),
        what: str = "a purchase",
        quoted: Sequence[Any] | None = None,
    ) -> tuple[str, list[Any]]:
        # `_receipt_form` for `legs`, each account's units that have no lot. Income, expenses and the account that
        # was given no amount get money, that one unless it takes the commodity: with no amount still, where it
        # was left some of `cost_in` as well. `quoted` are the legs to write in it, where not all quoted in the units.
        group, every = trade(entry, currency)
        fill = next((leg.account for leg in group if leg.meta.get("__automatic__")), "")
        blank = None if known(fill, currency) else fill
        into = [leg for leg in legs if leg.units.number > 0 and root(leg.account) == assets]
        return _receipt_form(
            [(leg, plain(leg) and leg.account not in moved) for leg in into],
            [(leg, leg.cost is None and money(leg)) for leg in quoted or every],
            cost_in,
            total,
            day=entry.date,
            shared=[
                (leg, root(leg.account) not in (income, expenses) and leg.account != blank)
                for leg in legs
                if leg not in into
            ],
            unstated=blank if any(leg.units.currency == cost_in for leg in _fills(entry)) else None,
            what=what,
        )

    def beside(entry: Any, currency: str) -> list[Any]:
        # The entry's postings that the form for a purchase keeps as they are.
        traded = {id(leg) for leg in trade(entry, currency)[1]}
        return [
            leg
            for leg in entry.postings
            if id(leg) not in traded
            and (leg.cost is not None or leg.price is not None or getattr(leg.units, "currency", None) != currency)
        ]

    def held_in(account: str, currency: str, cost_in: str) -> list[Any]:
        # The lots of a commodity an account holds at a cost in one currency, oldest first.
        return [lot for lot in _positive_lots(lots.get((account, currency), ())) if lot.cost.currency == cost_in]

    def books_gain(leg: Any, currency: str) -> bool:
        # Whether a leg is income stated in a currency, as a gains leg with its amount is.
        plainly = leg.cost is None and leg.price is None and not (leg.meta or {}).get("__automatic__")
        return plainly and root(leg.account) == income and leg.units.currency == currency

    def sells(leg: Any) -> bool:
        # Whether a booked leg gives up units of a lot its account holds; else it opens a short.
        held = held_in(leg.account, leg.units.currency, leg.cost.currency)
        return leg.units.number < 0 and any(lot.cost == leg.cost for lot in held)

    def as_loaded(entry: Any) -> Any | None:
        # `entry`, a sale at `{}` with no price that the load found no lot for
        # (`_written_sale`), as it would book with a lot costed in what it was
        # paid in: the one its form names. None where no such lots cover it.
        sales, paid_in = _written_sale(entry) or ([], [])
        if not all(matches(leg.account) for leg in sales):
            return None
        for cost_in in paid_in:
            legs: list[Any] = []
            blank = None
            for leg in entry.postings:
                if not isinstance(getattr(leg.units, "number", None), Decimal):
                    blank = leg
                elif not any(leg is sale for sale in sales):
                    legs.append(leg)
                else:
                    held, out = held_in(leg.account, leg.units.currency, cost_in), -leg.units.number
                    named = {_lot_spec(lot.cost): lot.cost for lot in held}
                    parts = [
                        MovedLot(leg.account, count, leg.units.currency, named[spec])
                        for count, spec in _lots_to_sell(held, out, booking(leg.account))[0]
                        if spec in named
                    ] or _lots_taken(leg.account, held, out, booking(leg.account))
                    if sum((lot.units for lot in parts), Decimal(0)) < out:
                        break
                    legs += [leg._replace(units=Amount(-lot.units, lot.currency), cost=lot.cost) for lot in parts]
            else:
                left = _left_over(legs)
                if blank is None or left is None:
                    return None
                meta = {**blank.meta, "__automatic__": True}
                legs += [
                    blank._replace(units=Amount(-number, currency), cost=None, price=None, meta=meta)
                    for currency, number in left.items()
                ]
                return entry._replace(postings=legs)
        return None

    def left_for(account: str, left: Decimal, currency: str, others: Sequence[Any]) -> str:
        # What a posting given no amount takes once the entry is written as told, `others` being left over besides.
        held = [f"{format(left, 'f')} {currency}"] if left else []
        held += [f"the {leg.units.currency} left over" for leg in others]
        if held:
            return f" {account}, with no amount, then takes {' and '.join(held)}."
        return f" Nothing is then left for {account}: leave it out."

    def resold(
        entry: Any,
        lot: Sequence[Any],
        into: Sequence[tuple[str, Decimal]],
        fill: Any,
        cash: tuple[Decimal, Decimal, Sequence[Any]],
        spent: tuple[Decimal, Decimal | None],
        plain: Decimal,
        gains: Sequence[Any],
        others: Sequence[Any],
    ) -> str:
        # What the refusal of a sale stated twice says once its cash is in
        # money: the sale at a price, where it has none, and what the gains
        # leg takes. `lot` are the postings at a cost and `into` what goes to
        # other accounts with its lot; `cash` is what was received, the units
        # that is quoted at, and all the legs quoted in them; `spent` other
        # units and their worth, `plain` what the postings in money take, and
        # `gains` the income legs with an amount; `others` is what `fill`, the
        # leg given no amount, was left in other currencies. Where none of the
        # `gains` books the gain and that leg is a fee or the cash, it is told
        # its amounts, and the gain gets a posting.
        currency, cost_in = lot[0].units.currency, lot[0].cost.currency
        money, coin, quoted = cash
        rest, worth = spent
        cents = Decimal(1).scaleb(min(_exponent(money), -2))
        each = money / coin
        due = sum((get_weight(leg).number for leg in quoted), Decimal(0))  # type: ignore[no-untyped-call]
        sold, away, apart = _sold_and_moved(lot, sum((number for _, number in into), Decimal(0)))
        # What the entry says it brought in, beside units sold that no posting
        # takes. Those are worth what the cash paid for each, unless `plain` is
        # for them; a price rounded to six digits leaves some by itself.
        seen = money + plain + each * (due - coin) + (each * rest if worth is None else worth)
        out = sum((part.units for _, part in sold), Decimal(0))
        gap = out - due - rest
        gap = each * gap if abs(gap) * 10**6 > out else Decimal(0)
        own = root(fill.account) == income
        fetched = priced = sum((part.units * leg.price.number for leg, part in sold if leg.price), Decimal(0))
        if unpriced := any(leg.price is None for leg, _ in sold):
            beyond = max(plain, Decimal(0))
            if gap > (2 * beyond if own else beyond):
                beyond = gap
            elif gap < 0 and (gains or not own):
                beyond += gap  # The leg given no amount gave those up, and was not the gains leg.
            fetched = seen - plain + beyond
        fetched = fetched.quantize(cents)
        short = (fetched - seen).quantize(cents)
        short = short if abs(short) * 10**6 > fetched else Decimal(0)
        cost = sum((part.units * part.cost.number for _, part in sold), Decimal(0))
        gain = fetched - cost
        booked = sum((leg.units.number for leg in gains), Decimal(0))
        main = max(gains, key=lambda leg: abs(leg.units.number)).account if gains else None
        if all(2 * abs(booked + made) > abs(made) for made in (gain, each * out - cost)):
            main = None  # The gain is not among them: a rebate, say.
        rebates = sum((leg.units.number for leg in gains if leg.account != main), Decimal(0))
        if main and unpriced:
            # The gain is stated in money and gives the price, unless that
            # leaves the leg with no amount a cost below zero, or such income.
            left = cost - booked - seen
            fits = (left < 0) is own or root(fill.account) not in (income, expenses)
            if not left or (fits and abs(left) * 10**6 > fetched):
                gain, short, rebates = rebates - booked, left, Decimal(0)
                fetched = cost + gain
        said = ""
        if unpriced or not (own or main or not gain):
            legs: dict[Any, list[Any]] = {}  # each posting that sells: its account, units, lot and price
            typed = {leg.meta["lineno"]: leg for leg in getattr(written.get(_meta_location(entry)), "postings", ())}
            for leg, part in sold:
                line, key, spec = leg.meta["lineno"], len(legs), _lot_spec(part.cost)
                if line in typed and typed[line].cost and _names_no_lot(typed[line].cost) and not (into or apart):
                    held, number, method = (
                        held_in(part.account, currency, cost_in),
                        -typed[line].units.number,
                        booking(part.account),
                    )
                    if _lots_to_sell(held, number, method)[0] == [(number, "{}")]:
                        key, spec = -line, "{}"
                    else:
                        said = (
                            f" {method.name} booking matches {{}} only to {_empty_cost_matches(method)}, and "
                            f"{part.account} holds {len(held)} {currency} lots."
                        )
                price = _loaded_price(leg) if leg.price else ""
                legs.setdefault(key, [part.account, Decimal(0), spec, price])[1] += part.units
            open_units = [units for _, units, _, price in legs.values() if not price]
            total = max((fetched - priced).quantize(cents), cents)
            prices = iter(_sale_prices(open_units, total, cost_in) if open_units else ())
            sales = [leg_of(entry, currency, account, -units) for account, units, _, _ in legs.values()]
            specs = {id(sale): spec for sale, (_, _, spec, _) in zip(sales, legs.values(), strict=True)}
            beside = [_leg_at_cost(leg) for leg in (*apart, *_move_legs(away, into))]
            if main or not own:
                amounts = [(short, cost_in)] if short else []
                amounts += [(leg.units.number, leg.units.currency) for leg in others]
                beside += [f"{fill.account} {format(_to_cents(number), 'f')} {name}" for number, name in amounts]
            said += " " + _sale_hint(
                entry,
                sales,
                lambda sale, _: ([(-sale.units.number, specs[id(sale)])], [], False),
                income=income,
                gains=main or (fill.account if own else None),
                prices=[price or next(prices) for _, _, _, price in legs.values()],
                beside=beside,
            )
            if main or not own:
                if not amounts:
                    said += f" Nothing is then left for {fill.account}: leave it out."
                return said + left_for("The gains leg", _to_cents((-gain - rebates).quantize(cents)), cost_in, [])
        said += left_for(fill.account, _to_cents((short - gain - booked).quantize(cents)), cost_in, others)
        if own and not main and short * 10**4 > fetched:
            fee = shlex.quote(f"{expenses}:Fees {format(short, 'f')} {cost_in}")
            said += (
                f" That is {format(short, 'f')} {cost_in} less than the gain at the sale's price: for a fee, add {fee}."
            )
        return said

    def stated_twice(entry: Any, currency: str, *, unfound: bool = False) -> _UncostedMove | None:
        # The refusal of a purchase or sale stated by its cost and again by
        # what its cash is quoted in, where the leg given no amount took both.
        # It has to take most of each: another posting may pay for the lot, or
        # take the units the cash bought, and leave it only a difference. An
        # asset account may pay for the lot and take units of its own, bought
        # apart: it did where it took a tenth more than the lot, or, holding
        # such units already, a tenth fewer. What a sale leaves is judged by
        # its price, not by its cost, and without the gain (w1/711). `unfound`
        # says the load found no lot for it (`as_loaded`).
        group, quoted = trade(entry, currency)
        fill = next((leg for leg in group if leg.meta.get("__automatic__")), None)
        if fill is None:
            return None
        fills = [leg for leg in _fills(entry) if leg.meta["lineno"] == fill.meta["lineno"]]
        costed = [leg for leg in entry.postings if isinstance(leg.cost, Cost) and leg.units.currency == currency]
        for cost_in, way in itertools.product(dict.fromkeys(leg.cost.currency for leg in costed), (1, -1)):
            lot = [leg for leg in costed if leg.cost.currency == cost_in]
            paying, parts = list(quoted), [(leg, leg.units.number, leg.cost.number) for leg in lot]
            net = nets([leg for leg in group if leg is not fill])
            spare = [leg_of(entry, currency, account, number) for account, number in net.items() if number]
            if way < 0:
                # A sale leaves out units the entry moves at a cost, and those
                # with none that one other posting balances: a deal of its own.
                parts = [(leg, -part.units, leg.cost.number) for leg, part in _sold_and_moved(lot, Decimal(0))[0]]
                spare, paying = _unmatched(spare, quoted)
                if any(get_weight(leg).number < 0 for leg in paying):  # type: ignore[no-untyped-call]
                    continue  # Units it buys as well, not told apart.
            cash = [leg for leg in paying if leg.cost is None and leg.units.currency == cost_in]
            owed = sum((leg.units.number for leg in fills if leg.units.currency == cost_in), Decimal(0))
            count = sum((number for _, number, _ in parts), Decimal(0))
            cost = sum((number * each for _, number, each in parts), Decimal(0))
            paid = -sum((leg.units.number for leg in cash), Decimal(0))
            coin = -sum((get_weight(leg).number for leg in cash), Decimal(0))  # type: ignore[no-untyped-call]
            if min(way * count, way * paid, way * coin) <= 0:
                continue
            value, gains = cost, []
            if sale := way < 0 and any(sells(leg) for leg, _, _ in parts):
                value = sum((n * (leg.price.number if leg.price else paid / coin) for leg, n, _ in parts), Decimal(0))
                gains = [leg for leg in entry.postings if books_gain(leg, cost_in)]
            booked = sum((leg.units.number for leg in gains), Decimal(0))
            plain = -(cost + owed + booked)  # What the other postings take in that currency.
            if (
                way * value <= 0
                or 2 * way * (value + plain) <= min(way * value, way * paid)
                or 2 * way * fill.units.number <= min(way * count, way * coin)
            ):
                continue
            more, most = way * (fill.units.number - count), way * count
            if root(fill.account) == assets and 10 * (abs(more) if known(fill.account, currency) else more) > most:
                continue
            into: list[tuple[str, Decimal]] = []
            others = [leg for leg in fills if leg.units.currency not in (currency, cost_in)]
            if way < 0:
                arrived = [leg for leg in spare if leg.units.number > 0 and root(leg.account) == assets]
                over = sum((leg.units.number for leg in spare), Decimal(0))
                last = next((leg for leg in spare if round(leg.units.number - over - count + coin, 12) == 0), None)
                last = last if last in arrived or known(fill.account, currency) else None
                if not over:
                    spare = []  # They balance without the sale.
                elif last and root(fill.account) not in (income, expenses):
                    # The others balance: its units came from, or went to, the account given no amount.
                    others = [*others, leg_of(entry, currency, fill.account, -last.units.number)]
                    spare = [leg for leg in spare if leg is not last]
                elif sale and any(leg.price is None for leg, _, _ in parts):
                    # Units that arrive in another asset account take their lot along, as in a payment (w1/703).
                    into = [(leg.account, leg.units.number) for leg in arrived]
                    spare = [leg for leg in spare if leg not in arrived]
            rest = sum((leg.units.number for leg in spare), Decimal(0))
            worth: Decimal | None = Decimal(0)
            received: list[Any] = []
            if not spare and len(cash) == len(paying):
                form = _drop_price([_leg_at_cost(leg) for leg in cash], currency, cost_in)
                form = f"{form[0].upper()}{form[1:]}."
            else:
                # Units with neither a cost nor a price beside the lot are worth what the cash paid for each.
                worth = paid * rest / coin if len(cash) == len(paying) else Decimal(0)
                worth = _to_cents(worth.quantize(Decimal(1).scaleb(min(_exponent(paid), -2)))) or None
                form, received = costs(entry, currency, spare, cost_in, worth, quoted=paying)
            if sale:
                form += resold(entry, lot, into, fill, (-paid, -coin, paying), (rest, worth), plain, gains, others)
            elif worth is None:
                form += f" {_keep_others(fill.account)} Leave {fill.account} out if nothing is left for it."
            else:
                left = _to_cents(owed + paid - worth)
                form += left_for(fill.account, left, cost_in, others)
                if left > 0 and way > 0 and root(fill.account) == income:
                    form += f" {_cost_not_income(fill.account, expenses)}"
            took = [f"{format(fill.units.number, 'f')} {currency}"]
            took += [f"{format(_to_cents(owed), 'f')} {cost_in}"] if owed else []
            did = (
                f"balanced it by filling {fill.account}, which was given no amount, with "
                f"{'both: ' if owed else ''}{' and '.join(took)}"
            )
            if unfound:
                did = f"reads the {{}} of a sale with no price as a cost in {currency}, which no lot has"
            why = _STATED_TWICE.format(
                currency=currency,
                account=" and ".join(dict.fromkeys(leg.account for leg in lot if way > 0 or leg.units.number < 0)),
                moves="takes in" if way > 0 else "gives up",
                cost=cost_in,
                deal="purchase" if way > 0 else "sale",
                did=did,
            )
            kept = [leg for leg in quoted if leg.cost is None]
            carried = _move_legs(_sold_and_moved(lot, sum((n for _, n in into), Decimal(0)))[1], into) if into else []
            taken = [leg for leg in carried if leg.units.number > 0]
            postings = (*received, *taken, *kept, *beside(entry, currency))
            return _UncostedMove(entry, cash[0], (), postings, form, why, given=(cost_in,), sale=way < 0)
        return None

    def receives(entry: Any, currency: str) -> _UncostedMove | None:
        # The refusal of an entry that takes units in with no cost beside
        # their account's lots; None when it is written as before.
        group, quoted = moves[id(entry)][2][currency]
        net = {account: number for account, number in nets(group).items() if number}
        units = sum(net.values(), Decimal(0))
        into = [(account, number) for account, number in net.items() if number > 0 and root(account) == assets]
        if units <= 0 or any(short(account, currency) for account, _ in into):
            return None
        held = {
            account: [lot.cost.currency for lot in lots.get((account, currency), ()) if lot.units.number > 0]
            for account, _ in into
            if booking(account) is not Booking.NONE
        }
        # Lots another account gives up keep their cost, as in a move
        # (w1/696). Units it holds with none, and income in the coin, may
        # arrive with none too: only those beyond them were bought (w1/709).
        notes: list[str] = []
        given_up = gives(entry, currency, [leg for leg in group if root(leg.account) == assets], notes, "go")
        sent = [lot for lot in given_up if lot.cost is not None]
        if not sent and sum(number for account, number in net.items() if number < 0 or held.get(account)) <= 0:
            return None
        spent = [(account, number) for account, number in net.items() if number > 0 and root(account) != assets]
        moved = _move_legs(sent, [*into, *spent])
        carried = nets(moved)
        costed_in = [*(name for names in held.values() for name in names), *(lot.cost.currency for lot in sent)]
        given = tuple(dict.fromkeys(leg.units.currency for leg in quoted))
        total = None
        if len(given) == 1 and given[0] in costed_in:
            total = -sum((leg.units.number for leg in quoted), Decimal(0))
            if total <= 0:
                return None  # Nothing paid in all: no cost could balance it.
        cost_in = given[0] if total else next((name for name in costed_in if name == operating), costed_in[0])
        free = [leg_of(entry, currency, lot.account, -lot.units) for lot in given_up if lot.cost is None]
        free += [
            leg_of(entry, currency, account, number)
            for account, number in net.items()
            if number < 0 and (root(account) != assets or not given_up)
        ]
        if any(short(account, currency) for account, number in carried.items() if number > 0) or any(
            booking(leg.account) is Booking.AVERAGE and any(lots.get((leg.account, currency), ())) for leg in free
        ):
            return None  # No lot a posting could take, or match.
        # Each account's units with no lot, at what the purchase cost. An
        # account gives up no more than it holds, so no more than that arrives.
        left = units - sum((leg.units.number for leg in free), Decimal(0))
        bought: list[Any] = []
        for account, number in [*into, *spent]:
            count = min(number - carried.get(account, Decimal(0)), left)
            left -= count
            if count:
                bought.append(leg_of(entry, currency, account, count))
        what = "the units bought beside it" if sent else "a purchase"
        form, received = costs(entry, currency, [*bought, *free], cost_in, total, moved=carried, what=what)
        if sent:
            if not any(number > 0 and root(account) == assets for account, number in carried.items()):
                notes.append(_GIVEN_AT_COST)
            form = " ".join([_transfer_form(moved), *notes, form])
        # Past what a unit price rounds to: a fee typed beside the units it was taken out of.
        off = abs(round(units + sum(get_weight(leg).number for leg in quoted), 12))  # type: ignore[no-untyped-call]
        if len(net) > len(into) and 2 * off >= Decimal(1).scaleb(min(_exponent(leg.units.number) for leg in group)):
            form += (
                f" The {currency} that arrives and the {currency} paid for differ by {format(off.normalize(), 'f')}, "
                "which Beancount's tolerance hides: a fee taken out of what was bought leaves fewer units to receive."
            )
        posting = next(
            leg
            for leg in group
            if (
                leg.account in carried and leg.units.number < 0
                if sent
                else held.get(leg.account) and leg.units.number > 0
            )
        )
        taking = tuple(account for account, number in carried.items() if number > 0)
        fill = next((leg.account for leg in group if leg.meta.get("__automatic__")), "")
        if root(fill) == income and net.get(fill, 0) > 0 and all(leg.units.number >= 0 for leg in _fills(entry)):
            form += f" {_cost_not_income(fill, expenses)}"
        others = beside(entry, currency)
        if others:
            filled = next((leg.account for leg in others if (leg.meta or {}).get("__automatic__")), None)
            form += f" {_keep_others(filled)}"
        kept = [leg for leg in quoted if leg.cost is None]
        postings = (*moved, *received, *kept, *others)
        return _UncostedMove(entry, posting, taking, postings, form, given=given)

    def judge(entry: Any) -> _UncostedMove | None:
        # The entry's refusal, for every commodity it moves so; None when it is written as before.
        legs: list[Any] = []
        notes: list[str] = []
        moved: dict[str, tuple[str, ...]] = {}  # each commodity, and the accounts that take it in
        reduced: set[tuple[str, str]] = set()
        carried, payments, receipts = moves[id(entry)]
        for currency, group in carried.items():
            into = takes(entry, currency, group)
            given = gives(entry, currency, group, notes) if into else []
            if not given:
                continue
            moved[currency] = tuple(account for account, _ in into)
            reduced |= {(lot.account, currency) for lot in given if lot.cost is not None}
            legs += _move_legs(given, into)
            if out := -sum(leg.units.number for leg in group):
                notes.append(
                    f"The {currency} that leaves and the {currency} that arrives differ by {format(abs(out), 'f')}, "
                    "which Beancount's tolerance hides here but not at cost: give both sides the same units, a fee "
                    "in a posting of its own."
                )
        if moved:
            if not any(root(account) == assets for accounts in moved.values() for account in accounts):
                notes.append(_GIVEN_AT_COST)
            notes.insert(0, _transfer_form(legs))
        bought: dict[str, tuple[str, ...]] = {}  # each commodity paid with, and what it buys
        for currency, (_, quoted) in payments.items():
            said: list[str] = []
            if not (given_up := pays(entry, currency, said)):
                continue
            bought[currency] = tuple(dict.fromkeys(leg.units.currency for leg in quoted))
            reduced |= {(leg.account, currency) for leg in given_up if leg.cost is not None and leg.units.number < 0}
            legs += given_up
            notes += said
        if not reduced:
            if _meta_location(entry) in refused:
                return None
            found = (
                stated_twice(entry, currency) or (receives(entry, currency) if currency in receipts else None)
                for currency in (*receipts, *payments)
            )
            return next((move for move in found if move is not None), None)
        kept = [
            leg
            for leg in entry.postings
            if leg.cost is not None
            or leg.price is not None
            or getattr(leg.units, "currency", None) not in {*moved, *bought}
        ]
        others = kept
        filled: list[Any] = []
        if bought:
            # The form has what the units buy, at a cost no later row can name
            # yet, and leaves only the gains leg without an amount.
            priced = {id(leg) for currency in bought for leg in payments[currency][1]}
            fills = {id(leg) for leg in _fills(entry)}
            filled = [leg for leg in kept if id(leg) in fills]
            others = [leg for leg in kept if id(leg) not in priced | fills]
            kept = [leg for leg in kept if id(leg) not in priced or leg.cost is None]
        if others:
            notes.append(
                _keep_others(next((leg.account for leg in others if (leg.meta or {}).get("__automatic__")), None))
            )
        if filled and root(filled[0].account) != income:
            amounts = " and ".join(shlex.quote(_leg_at_cost(leg)) for leg in filled)
            notes.append(f"Only the gains leg goes without an amount, so write {amounts}.")
        posting = next(
            leg
            for group in (*carried.values(), *(group for group, _ in payments.values()))
            for leg in group
            if leg.units.number < 0 and (leg.account, leg.units.currency) in reduced
        )
        taking = moved.get(posting.units.currency, ())
        return _UncostedMove(entry, posting, taking, (*legs, *kept), " ".join(notes), bought=bought)

    # Booking drops a transaction it cannot file under a currency, so one
    # asked about may be missing: it stands where it would have loaded.
    loaded = {_meta_location(entry) for entry in entries if isinstance(entry, Transaction)} if asked else set()
    missing = sorted((entry for place, entry in asked.items() if place not in loaded), key=entry_sortkey)
    found: list[_UncostedMove] = []
    refilled: list[Any] = []
    for entry in heapq.merge(entries, missing, key=entry_sortkey) if missing else entries:
        if isinstance(entry, Open):
            opened[entry.account] = entry
        if not isinstance(entry, Transaction):
            continue
        postings: Iterable[Any] = entry.postings
        place = _meta_location(entry)
        move = None
        unfound = place in asked and (place in failed or fills_from_others(entry, asked[place]))
        # A posting given no amount takes the old units too, where they have no cost (w1/705).
        if unfound or (place in asked and _fills(entry)):
            booked = {(leg.meta or {}).get("lineno"): leg.cost for leg in entry.postings if isinstance(leg.cost, Cost)}
            written_as = (
                asked[place],
                booked,
                lambda account, currency: Inventory(lots.get((account, currency))),
                short,
                booking,
            )
            if unfound:
                move = _unfound_move(*written_as, assets=assets, income=income, expenses=expenses)
                move = move or _unfound_split(
                    *written_as, income=income, expenses=expenses, operating=None if place in failed else operating
                )
            move = move or _unfound_exchange(*written_as, income=income, expenses=expenses)
            if move is None and place in failed and (sale := as_loaded(asked[place])) is not None:
                moves[id(sale)] = moving(sale)
                refilled.append(sale)  # Kept, so that no later entry gets its id.
                quoted_in = itertools.chain(*moves[id(sale)][1:])
                move = next((twice for name in quoted_in if (twice := stated_twice(sale, name, unfound=True))), None)
            if move is None and asked[place] is entry:
                continue
        if move is None and any(moves.get(id(entry), ())):
            move = judge(entry)
        if move is not None:
            found.append(move)
            postings = move.postings
        for leg in postings:
            key = (leg.account, getattr(leg.units, "currency", ""))
            if key not in watched or not isinstance(getattr(leg.units, "number", None), Decimal):
                continue
            if isinstance(leg.cost, Cost):
                lots.setdefault(key, Inventory()).add_amount(leg.units, leg.cost)
            elif leg.cost is None:
                uncosted[key] = uncosted.get(key, Decimal(0)) + leg.units.number
    return found


def _exact_quotient(dividend: Decimal, divisor: Decimal) -> Decimal | None:
    """`dividend / divisor` when it terminates, else None.

    Multiplying back cannot tell: `1561 / 12` rounds to 28 digits, and that
    times 12 rounds back to 1561 (w1/441).
    """
    with localcontext() as context:
        context.clear_flags()
        quotient = dividend / divisor
        return None if context.flags[Inexact] else quotient


def _purchase_form(legs: Iterable[str], *, total: bool = False, what: str = "a purchase") -> str:
    """The advice to write a purchase as `legs`, each with its cost, or with `total` its total cost."""
    how = "total cost" if total else "cost per unit"
    return f"For {what}, record the {how}: {' and '.join(shlex.quote(leg) for leg in legs)}."


def _priced_purchase_hint(bought: str, units: Decimal, total: bool, number: Decimal, currency: str) -> str:
    """The purchase form for units bought at a price: that price as their cost (w1/440).

    `bought` is the leg without its price (`Assets:Broker 5 HOOL`). A `@@`
    total is the cost per unit when it divides exactly, and a `{{...}}` total
    cost otherwise, which a rounded per-unit cost would not balance.
    """
    if total:
        per_unit = _exact_quotient(number, units)
        if per_unit is None:
            cost = "{{" + f"{format(number, 'f')} {currency}" + "}}"
            return _purchase_form([f"{bought} {cost}"], total=True)
        number = per_unit
    cost = "{" + f"{format(number, 'f')} {currency}" + "}"
    return _purchase_form([f"{bought} {cost}"])


def _cost_terms(cost: Any, units: Any, date: datetime.date | None = None) -> tuple[Any, ...]:
    """A cost's per-unit number, currency, date and label, each None where it leaves that part open.

    A total is spread over the units as booking does, and a lot without a
    date takes `date`, its transaction's, as booking dates a new lot.
    """
    number = getattr(cost, "number", getattr(cost, "number_per", None))
    total = getattr(cost, "number_total", None)
    count = getattr(units, "number", None)
    if isinstance(total, Decimal) and isinstance(count, Decimal) and count:
        number = ((number if isinstance(number, Decimal) else Decimal(0)) * abs(count) + total) / abs(count)
    terms = (number, getattr(cost, "currency", None), getattr(cost, "date", None) or date, getattr(cost, "label", None))
    return tuple(term if isinstance(term, Decimal | str | datetime.date) and term != "" else None for term in terms)


def _lot_matches(wanted: tuple[Any, ...], held: tuple[Any, ...]) -> bool:
    """Whether a lot can be the one a sale's cost names: every part both name agrees."""
    return all(part is None or other is None or part == other for part, other in zip(wanted, held, strict=True))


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


#: What the text of an error starts with in place of a line that only the staged file has.
_NOT_WRITTEN = "Proposed append (not written): "


def _unlocated(record: _ErrorRecord) -> str:
    """The record's text after the location it starts with: what it says, wherever it is."""
    for prefix in (f"{record.source}:{record.lineno}: ", _NOT_WRITTEN, "Proposed change (not written): "):
        if record.message.startswith(prefix):
            return record.message[len(prefix) :]
    return record.message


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

#: The root every command reads by itself in the working directory.
_DEFAULT_ROOTS = ("main.bean", "main.beancount")
#: How far `including_roots` looks: the leaf's directory and this many above it.
_INCLUDER_LEVELS = 4
#: Distinct qualifying closures inspected during one root-resolution request.
_INCLUDER_CANDIDATES = 64
_INCLUDER_MAX_BYTES = 16 * 1024 * 1024
_INCLUDER_WORK = 8192
_INCLUDER_READS = 128
_INCLUDER_TOTAL_BYTES = 64 * 1024 * 1024


class IncompleteRootSearch(UsageError):
    """Discovery stopped before it could prove the ledger's validation scope."""


@dataclass
class _IncluderBudget:
    target: Path
    work: int = 0
    bytes_read: int = 0
    contents: dict[Path, bytes] = field(default_factory=dict)
    stats: dict[Path, os.stat_result] = field(default_factory=dict)
    listings: dict[Path, tuple[Path, ...]] = field(default_factory=dict)
    snapshots: dict[Path, LedgerSnapshot] = field(default_factory=dict)
    candidates: set[Path] = field(default_factory=set)
    probes: set[Path] = field(default_factory=set)
    own: set[tuple[int, int]] | None = None
    #: `init --existing` alone looks inside encrypted ledger files too (`roots_to_describe`).
    decrypts: bool = False
    #: The ledgers such a search could not see all of, and why.
    unread: dict[Path, str] = field(default_factory=dict)
    #: A search that only words a message never starts gpg, which can ask for a passphrase (w1/702).
    sealed: bool = False
    #: The encrypted files a sealed search met and left closed, and the ledgers near the target that include one.
    unopened: set[Path] = field(default_factory=set)
    holders: dict[Path, None] = field(default_factory=dict)
    #: What `defining_roots` found: the hint that names a root and the one for no root climb once.
    roots: dict[Path, list[Path]] = field(default_factory=dict)

    def incomplete(self, reason: str) -> IncompleteRootSearch:
        return IncompleteRootSearch(
            f"Automatic root discovery for {self.target} is incomplete: {reason}. Nothing was written. "
            "Select the governing root explicitly and the destination with --into: "
            f"bea --file ROOT <command> --into {shlex.quote(str(self.target))}."
        )

    def spend(self) -> None:
        self.work += 1
        if self.work > _INCLUDER_WORK:
            raise self.incomplete(f"the {_INCLUDER_WORK}-operation filesystem search budget was exhausted")

    def glob_work(self) -> None:
        # Native glob repeats the preflight's walk. Reserve both passes on
        # the checked tree; this is a work bound, not a filesystem I/O timeout.
        self.spend()
        self.spend()

    def glob_cycle(self) -> None:
        # check_glob stops ancestor cycles, while native recursive glob does
        # not. Discovery cannot safely run that unbounded second traversal.
        raise self.incomplete("a recursive include glob follows a directory cycle")

    def stat(self, path: Path) -> os.stat_result:
        if path not in self.stats:
            self.spend()
            self.stats[path] = path.stat()
        return self.stats[path]

    def entries(self, directory: Path) -> tuple[Path, ...]:
        if directory not in self.listings:
            self.spend()
            found = []
            with os.scandir(directory) as scanned:
                for entry in scanned:
                    self.spend()
                    found.append(Path(entry.path))
            self.listings[directory] = tuple(sorted(found))
        return self.listings[directory]

    def read(self, path: Path, *, probe: bool = False) -> bytes:
        """A file's bytes, read once; `probe` counts it against the nearby-file read budget.

        Only a probe — opening a nearby file to see whether it includes the
        target — counts: a candidate's closure is bounded by the work and byte
        budgets. With the closure counted too, a write named on one month file
        of a root holding more than 128 of them was refused (w1/424).
        """
        if path not in self.contents:
            status = self.stat(path)
            remaining = min(_INCLUDER_MAX_BYTES, _INCLUDER_TOTAL_BYTES - self.bytes_read)
            if (
                probe and path not in self.probes and len(self.probes) >= _INCLUDER_READS
            ) or status.st_size > remaining:
                raise self.incomplete("the ledger-file read/byte search budget was exhausted")
            if probe:
                self.probes.add(path)
            self.spend()
            with path.open("rb") as stream:
                content = stream.read(remaining + 1)
            if len(content) > remaining:
                raise self.incomplete("a ledger grew beyond the file/byte search budget")
            self.contents[path] = content
            self.bytes_read += len(content)
        return self.contents[path]

    def capture(self, path: Path) -> LedgerSnapshot:
        path = Path(os.path.abspath(path))
        if path not in self.snapshots:
            self.snapshots[path] = LedgerSnapshot.capture(path, discovery=self)
        return self.snapshots[path]

    def own_closure(self) -> set[tuple[int, int]]:
        """The files the target loads itself, by identity: none of them can be its includer.

        One that included the target back would be a `Duplicate include`. Read
        as nearby candidates, a root's own month files spent the read budget:
        once more than 128 sat beside it, every plain write was refused, and a
        read's errors were replaced by that refusal (w1/424). The closure is
        the ledger the command loads anyway, so it is read outside the budget,
        and its bytes serve the candidates that include it.
        """
        if self.own is None:
            self.own = set()
            try:
                snapshot = LedgerSnapshot.capture(self.target)
            except (OSError, UsageError, ValueError):
                # The command's own load reports it; nothing is skipped.
                return self.own
            self.snapshots.setdefault(snapshot.root, snapshot)
            for path, status in snapshot.stats.items():
                if status is not None:
                    self.stats.setdefault(path, status)
                    self.own.add((status.st_dev, status.st_ino))
            for path, content in snapshot.contents.items():
                self.contents.setdefault(path, content)
        return self.own

    def source(self, snapshot: LedgerSnapshot, path: Path) -> bytes:
        """A closure file as the loader reads it; empty for an encrypted one a sealed search would need gpg for."""
        from bea_engine.ledger.reader import is_decrypted

        if self.sealed and is_encrypted_member(path) and not is_decrypted(str(path)):
            self.unopened.add(path)
            return b""
        return snapshot.source(path)

    def texts(self, path: Path) -> dict[Path, bytes]:
        """The files of `path`'s closure as the loader reads them.

        `capture` decrypted an encrypted one for its includes. Judged by its
        ciphertext, a root whose accounts are opened there defined nothing, so
        a write on a file it includes was checked against that file alone (w1/702).
        """
        snapshot = self.capture(path)
        return {member: self.source(snapshot, member) for member in snapshot.contents}

    def folders(self, folder: Path) -> list[Path]:
        """The folder and the ones above it a root is looked for in, stopping at one that holds `.git`."""
        found: list[Path] = []
        for directory in [folder, *folder.parents][:_INCLUDER_LEVELS]:
            found.append(directory)
            self.spend()
            if (directory / ".git").exists():
                break
        return found

    def encrypted_ledgers(self, directory: Path) -> list[Path]:
        """The encrypted ledger files in a directory, one named `main` first; none is decrypted here."""
        found = []
        for path in self.entries(directory):
            if path.name.startswith("."):
                continue
            try:
                # A FIFO is never opened, not even for an armored head.
                if stat.S_ISREG(self.stat(path).st_mode) and is_encrypted_ledger(path):
                    found.append(path)
            except OSError:
                continue
        return sorted(found, key=lambda path: Path(path.stem).stem.lower() != "main")

    def decrypted(self, path: Path) -> bytes:
        """An encrypted ledger's text, held in memory; empty, and noted in `unread`, when gpg cannot decrypt it."""
        from bea_engine.ledger.reader import decrypted_text, decryption_failure

        reason = decryption_failure(str(path))
        if reason is not None:
            self.unread[path] = f"cannot be decrypted: {reason}"
        return (decrypted_text(str(path)) or "").encode()

    def note_unread_members(self, path: Path, members: Iterable[Path]) -> None:
        """Note in `unread` a ledger that includes a file gpg cannot decrypt, without naming that file (w1/695)."""
        from bea_engine.ledger.reader import decryption_failure

        for member in members:
            reason = decryption_failure(str(member)) if is_encrypted_member(member) else None
            if reason is not None:
                self.unread.setdefault(path, f"includes a file that cannot be decrypted: {reason}")

    def candidate(self, path: Path) -> None:
        if path not in self.candidates:
            if len(self.candidates) >= _INCLUDER_CANDIDATES:
                raise self.incomplete(f"the {_INCLUDER_CANDIDATES}-candidate search budget was exhausted")
            self.candidates.add(path)

    def same_file(self, left: Path, right: Path) -> bool:
        try:
            a, b = self.stat(left), self.stat(right)
        except OSError:
            return False
        return (a.st_dev, a.st_ino) == (b.st_dev, b.st_ino)


_INCLUDER_SEARCH: ContextVar[_IncluderBudget | None] = ContextVar("includer_search", default=None)


@contextmanager
def _includer_search(file: Path, *, sealed: bool = False) -> Iterator[_IncluderBudget]:
    """The search under way, or a new one; `sealed` for one that only words a message."""
    current = _INCLUDER_SEARCH.get()
    if current is not None:
        yield current
        return
    budget = _IncluderBudget(file.resolve(), sealed=sealed)
    token = _INCLUDER_SEARCH.set(budget)
    try:
        yield budget
    finally:
        _INCLUDER_SEARCH.reset(token)


def including_roots(file: Path) -> Iterator[Path]:
    """Every nearby ledger that includes `file`, nearest directory first.

    The leaf's directory and a few above it are searched, with their immediate
    subdirectories for a `../shared/x.bean` include. Candidate closures and all
    preparatory filesystem work share bounded discovery budgets; exhaustion
    cannot establish that the file has no including root.
    """
    return _scan_includers(file)


def _scan_includers(file: Path) -> Iterator[Path]:
    """Yield each nearby includer, refusing when the search is incomplete."""
    with _includer_search(file) as budget:
        target = file.resolve()
        directories = budget.folders(target.parent)
        near: list[Path] = []
        for directory in directories:
            near.append(directory)
            try:
                near.extend(
                    child
                    for child in budget.entries(directory)
                    if not child.name.startswith(".") and stat.S_ISDIR(budget.stat(child).st_mode)
                )
            except OSError:
                continue
        name = target.name.casefold().encode()
        own = budget.own_closure() if target == budget.target else set()
        for directory in dict.fromkeys(near):
            try:
                entries = budget.entries(directory)
            except OSError:
                continue
            # Retain native suffix ordering and case-insensitive recognition.
            files = [path for suffix in (".bean", ".beancount") for path in entries if path.suffix.lower() == suffix]
            # Never one in a folder beside: it may be someone else's ledger.
            decrypts = budget.decrypts and directory in directories
            encrypted = budget.encrypted_ledgers(directory) if decrypts else []
            for candidate in [*encrypted, *files]:
                try:
                    info = budget.stat(candidate)
                    # Never open a FIFO or device during discovery.
                    if (
                        not stat.S_ISREG(info.st_mode)
                        or (info.st_dev, info.st_ino) in own
                        or budget.same_file(candidate, target)
                    ):
                        continue
                    text = budget.read(candidate, probe=True)
                except OSError:
                    continue
                if candidate in encrypted:
                    text = budget.decrypted(candidate)
                # A glob, or an encrypted member whose own includes only its
                # plaintext names (w1/512), may reach the file under no name.
                if b"include" not in text or (
                    name not in text.lower()
                    and not any(c in text for c in (b"*", b"?", b"["))
                    and not any(suffix in text.lower() for suffix in (b".gpg", b".asc"))
                ):
                    continue
                # A link's own name says that its target is decrypted.
                resolved = candidate if candidate in encrypted else candidate.resolve()
                budget.candidate(resolved)
                try:
                    included = budget.capture(resolved).contents
                except IncompleteRootSearch:
                    raise
                except (OSError, UsageError, ValueError):
                    continue
                if decrypts:
                    budget.note_unread_members(candidate, included)
                if directory in directories and not budget.unopened.isdisjoint(included):
                    budget.holders[resolved] = None
                if any(budget.same_file(path, target) for path in included if not budget.same_file(path, candidate)):
                    yield resolved


def includer_patterns(file: Path) -> dict[str, tuple[str, Path]]:
    """Each include pattern of the nearby ledgers that include `file`: the include as written, and the file holding it.

    `file`'s own snapshot goes down only, so a copy written beside an included
    file joined the root through a glob nobody had read (w1/688). The search
    climbs again from each includer. One that cannot finish keeps what it
    found: this guards a destination, and proves nothing about the ledger.
    """
    from bea_engine.ledger.text import iter_includes
    from bea_engine.managed_prices import is_url_include_target

    patterns: dict[str, tuple[str, Path]] = {}
    pending = [file]
    seen = {file.resolve()}
    with _includer_search(file) as budget:
        try:
            while pending:
                for includer in including_roots(pending.pop()):
                    if includer in seen:
                        continue
                    seen.add(includer)
                    pending.append(includer)
                    snapshot = budget.capture(includer)
                    for path in snapshot.contents:
                        for span in iter_includes(snapshot.source(path)):
                            if not is_url_include_target(span.target):
                                patterns.setdefault(str(path.parent / span.target), (span.written, path))
        except IncompleteRootSearch:
            pass
    return patterns


def _same_file(left: Path, right: Path) -> bool:
    try:
        return os.path.samefile(left, right)
    except OSError:
        return False


def defining_roots(file: Path) -> list[Path]:
    """The highest includers that define what `file` reads, one per distinct root; empty for a root.

    Each step up must define what the file below it reads, and the first
    overlay ends the climb: climbing past the nearest includer to the topmost
    one put a leaf under a working ledger below a forecast overlay through the
    overlay, whose forecast entries then counted (w5/774). A step that defines
    nothing is a pass-through intermediate, which the climb continues past to
    the root above it (w5/346), unless it is an overlay (`_overlays`). A year
    index adds its other month files, which is not what an overlay adds; judged
    one, a write on a month was checked against that month alone (w1/375,
    w1/377). A climb that comes back to a file it already passed (an include
    cycle) has no other root to name: the hint told the user to run the
    command they had just run (w5/566).

    Every step branches over all of its nearest includers, not the leaf's
    alone (w5/775, w5/933). Following only the first includer of a year index
    that two roots, or a root and a forecast view over it, both include, the
    file that sorted first judged a write on a month file: a true balance was
    refused and a false one written with exit 0 (w1/384). A branch that climbs
    to no defining step adds nothing, so a root stays the answer unless a
    branch above it reaches a higher one.
    """
    with _includer_search(file) as budget:
        includers: dict[Path, list[Path]] = {}

        def above(current: Path, seen: frozenset[Path]) -> list[Path]:
            key = current.resolve()
            if key not in includers:
                includers[key] = _nearest_includers(current)
            tops: list[Path] = []
            for includer in includers[key]:
                step = includer.resolve()
                if step in seen:
                    continue
                try:
                    around = budget.texts(includer)
                    own = budget.texts(current)
                except IncompleteRootSearch:
                    raise
                except Exception:  # noqa: BLE001 - unreadable here is reported by the load itself
                    continue
                if _defines_in(around, own):
                    found = above(includer, seen | {step}) or [includer]
                elif _overlays(around, own):
                    continue
                else:
                    found = above(includer, seen | {step})
                for top in found:
                    if not any(_same_file(top, known) for known in tops):
                        tops.append(top)
            return tops

        target = file.resolve()
        if target not in budget.roots:
            budget.roots[target] = above(file, frozenset({target}))
        return list(budget.roots[target])


def roots_to_describe(snapshot: LedgerSnapshot) -> list[Path]:
    """The roots `init --existing` names instead of a file one of them includes: `defining_roots`, encrypted ones too.

    A plaintext include of `main.bean.gpg` was described as the whole ledger
    (w1/700). The encrypted ledger files in the file's folder and the ones
    above it are decrypted in memory. When gpg cannot decrypt one and no other
    root includes the file, nothing says it is a root, so it is refused. A
    `main.bean` that opens every account it uses is taken as the root every
    command reads it as, with no encrypted file opened: a `main.bean.gpg`
    beside it may be a backup under a key kept elsewhere. A search that cannot
    finish proves nothing.
    """
    file = snapshot.root
    name = file.stem if is_encrypted_member(file) else file.name
    texts = {path: snapshot.source(path) for path in snapshot.contents}
    with _includer_search(file) as budget:
        budget.decrypts = name not in _DEFAULT_ROOTS or _lacks_opens(texts)
        try:
            roots = defining_roots(file)
        except IncompleteRootSearch:
            roots = []
        if budget.unread and not roots:
            path, problem = next(iter(budget.unread.items()))
            raise UsageError(
                f"Ledger file '{path}' {problem}, so bea cannot tell whether it includes {file.name}. {_KEY_ADVICE}, "
                f"or move it out of {path.parent} if it is not part of this ledger. Nothing was written."
            )
        return roots


#: What the loader reads at the start of a line: a file's UTF-8 BOM, and a date
#: of any digit count (`2024-1-1`), which may touch its directive (`2024-01-01open`).
#: Matching only `\d{2}` and a space hid a root's opens from the leaf (w5/934).
_BOM = rb"^(?:\xef\xbb\xbf)?"
_DATE = _BOM + rb"\d{4}[-/]\d+[-/]\d+"
#: An account opened outside the file's own closure: a per-year file reads
#: the accounts its root opens.
_OPEN_LINE = re.compile(_DATE + rb"[ \t]*open[ \t]", re.MULTILINE)
#: Option and plugin names, to tell a repeated setting from a new definition. The string may
#: touch its keyword (`option"operating_currency""USD"`), as the lexer allows (w5/988).
_OPTION_NAME = re.compile(_BOM + rb'option[ \t]*"([a-z_]+)"', re.MULTILINE)
_PLUGIN_NAME = re.compile(_BOM + rb'plugin(?:[ \t]*"([^"]+)"|[ \t]+([A-Za-z_][\w.]*))', re.MULTILINE)
#: Options that never define what a file reads.
_REPEATED_OK = {b"title", b"render_commas"}
#: Accounts the closure opens, and accounts its entries post to. A name may
#: start with and contain non-ASCII letters (`Áctivos:Cash`).
_OPEN_ACCOUNT = re.compile(_DATE + rb"[ \t]*open[ \t]+(\S+)", re.MULTILINE)
_POSTED_ACCOUNT = re.compile(
    # A posting flag may precede the account: a symbol (`*`, `!`, `&`, `#`, `?`, `%`), glued or spaced, or a
    # capital letter (`P`) and a space (w5/989).
    rb"^[ \t]+(?:[*!&#?%][ \t]*|[A-Z][ \t]+)?([A-Z\x80-\xff][A-Za-z0-9_\x80-\xff-]*(?::[^:\s]+)+)(?=[ \t]|$)",
    re.MULTILINE,
)
_DIRECTIVE_ACCOUNT = re.compile(_DATE + rb"[ \t]*(?:balance|note|document|close)[ \t]+(\S+)", re.MULTILINE)
_PAD_ACCOUNTS = re.compile(_DATE + rb"[ \t]*pad[ \t]+(\S+)[ \t]+(\S+)", re.MULTILINE)


def _named_accounts(content: bytes) -> list[bytes]:
    """The accounts a file's entries post to, or name in a balance, note, document, close or pad."""
    named = list(_POSTED_ACCOUNT.findall(content))
    named.extend(_DIRECTIVE_ACCOUNT.findall(content))
    for first, second in _PAD_ACCOUNTS.findall(content):
        named.extend((first, second))
    return named


def _opened_accounts(closure: dict[Path, bytes]) -> set[bytes]:
    return {account for content in closure.values() for account in _OPEN_ACCOUNT.findall(content)}


def _posts_unopened(own: dict[Path, bytes]) -> bool:
    """Whether the closure posts to an account it never opens, needing a plugin's opens."""
    opened = _opened_accounts(own)
    return any(account not in opened for content in own.values() for account in _named_accounts(content))


def _lacks_opens(own: dict[Path, bytes]) -> bool:
    """Whether the closure posts to an account it never opens, with no plugin that could open it."""
    return _posts_unopened(own) and not any(_PLUGIN_NAME.search(content) for content in own.values())


def _opens_nothing(own: dict[Path, bytes]) -> bool:
    """Whether the closure opens no account, with no plugin that could: a new year's file, before its first entry."""
    return not _opened_accounts(own) and not any(_PLUGIN_NAME.search(content) for content in own.values())


def _defines_in(around: dict[Path, bytes], own: dict[Path, bytes]) -> bool:
    """Whether the files around a closure define what it reads, which makes the closure their leaf.

    A per-year file reads the accounts its root opens. A working ledger that a
    Fava or forecast overlay includes reads nothing from the overlay, which
    only adds to it: taken for its root, the overlay's forecast entries
    counted in validation and dedupe, a wrong balance was written and a real
    bank row skipped as a duplicate (w5/578). Only what the closure needs
    counts: an option or plugin it already sets is a repeat, not a
    definition, and a plugin counts only when it posts to an account it never
    opens (w5/774).
    """
    extra = [content for path, content in around.items() if path not in own]
    if any(_OPEN_LINE.search(content) for content in extra):
        return True
    own_options = {name for content in own.values() for name in _OPTION_NAME.findall(content)}
    for content in extra:
        if any(name not in _REPEATED_OK and name not in own_options for name in _OPTION_NAME.findall(content)):
            return True
    own_plugins = {quoted or bare for content in own.values() for quoted, bare in _PLUGIN_NAME.findall(content)}
    for content in extra:
        fresh = {
            quoted or bare for quoted, bare in _PLUGIN_NAME.findall(content) if (quoted or bare) not in own_plugins
        }
        if fresh and _posts_unopened(own):
            return True
    return False


def _overlays(around: dict[Path, bytes], own: dict[Path, bytes]) -> bool:
    """Whether an includer that defines nothing for `own` is an overlay on it, which ends the climb.

    A Fava or forecast overlay is a ledger of its own that adds to the working
    ledger it includes. It loads without a root above: a closure posting to an
    account it never opens, with no plugin that could open it, cannot, so a
    year index whose month files post to the root's accounts is no overlay
    (w1/375). And what it adds extends the ledger below: a plugin, or an entry
    naming an account that ledger opens (any account, when a plugin there could
    open it). A year index adds its other months instead, whose entries name
    the root's accounts or, for prices, events and commodities, none at all.
    Counting any dated line, an empty month file beside a sibling of prices
    took its index for an overlay: a conflicting price landed, and the
    unknown-account remedy wrote a duplicate open (w1/377).
    """
    if _lacks_opens(around):
        return False
    opened = _opened_accounts(own)
    any_account = any(_PLUGIN_NAME.search(content) for content in own.values())
    for path, content in around.items():
        if path in own:
            continue
        if _PLUGIN_NAME.search(content):
            return True
        named = _named_accounts(content)
        if any(account in opened for account in named) or (any_account and named):
            return True
    return False


def root_read_hint(file: Path) -> str | None:
    """For a read that failed on an included leaf: the root to read instead, or None.

    `check` and the reads refused a per-year file with `Pass --allow-errors`,
    which answers for part of the ledger, never naming the root that loads
    the accounts it uses (w5/348). A file that reads nothing from its
    includer is no leaf (w5/578). Under more than one root it names them
    all, never one picked by file-name order (w1/384). A search that cannot
    finish only says so: raised, its refusal replaced the read's own errors
    and exit code, and told a read that nothing was written (w1/424). An
    encrypted ledger near the file is named, never decrypted (w1/700).
    """
    with _includer_search(file, sealed=True):
        try:
            roots = defining_roots(file)
            unread = [] if roots else _unread_roots(LedgerSnapshot.capture(file))
        except IncompleteRootSearch:
            return (
                f"The search for a root ledger that includes {file.name} did not finish; if one does, run with "
                "--file and that root to read the whole ledger."
            )
    if unread:
        return (
            f"{_unread_clause(file, unread)}, run with --file {shlex.quote(str(unread[0]))} to read the whole ledger."
        )
    if not roots:
        return None
    if len(roots) > 1:
        listed = ", ".join(str(root) for root in roots)
        return (
            f"{file.name} is included by more than one root ledger: {listed}; on its own it lacks the accounts "
            f"and options a root provides. Run with --file and the root you mean, such as "
            f"--file {shlex.quote(str(roots[0]))}, to read the whole ledger."
        )
    return (
        f"{file.name} is included by {roots[0]}; on its own it lacks the accounts and options that root provides. "
        f"Run with --file {shlex.quote(str(roots[0]))} to read the whole ledger."
    )


def _unread_roots(own: LedgerSnapshot, *, writing: bool = False) -> list[Path]:
    """The ledgers near one that lacks opens that may be its root, for all bea knows without running gpg.

    The encrypted ones in its folder and the ones above it, and a plaintext one
    there that includes an encrypted file; one that another includes is not
    listed. A write counts one that opens nothing yet too, such as a new
    year's. None when a root is known, and none for a `main.bean`, which is a
    root by its name: the encrypted file is more likely its backup.
    """
    from bea_engine.ledger.reader import is_decrypted

    if own.root.name in _DEFAULT_ROOTS:
        return []
    texts = {path: own.source(path) for path in own.contents}
    if not _lacks_opens(texts) and not (writing and _opens_nothing(texts)):
        return []
    with _includer_search(own.root, sealed=True) as budget:
        if defining_roots(own.root):
            return []
        found: list[Path] = []
        for folder in budget.folders(own.root.parent):
            with suppress(OSError):
                found.extend(
                    path
                    for path in budget.encrypted_ledgers(folder)
                    if path not in own.contents and not is_decrypted(str(path))
                )
        included = {
            member.resolve()
            for path in budget.holders
            for member in budget.capture(path).contents
            if not budget.same_file(member, path)
        }
        return [path for path in [*found, *budget.holders] if path.resolve() not in included]


def _unread_clause(file: Path, unread: Sequence[Path]) -> str:
    """What is known of the ledgers that may include `file`, up to what to do if one does."""
    beside = all(_same_file(path.parent, file.parent) for path in unread)
    here = file.parent.resolve()
    names = [path.name if beside else os.path.relpath(path.parent.resolve() / path.name, here) for path in unread]
    one = len(unread) == 1
    encrypted = [is_encrypted_member(path) for path in unread]
    states = []
    if any(encrypted):
        states.append("is encrypted" if one else "are encrypted")
    if not all(encrypted):
        states.append("includes an encrypted file" if one else "include an encrypted file")
    return (
        f"{', '.join(names)}{f' beside {file.name}' if beside else ''} {' or '.join(states)}, and bea has not looked "
        f"inside; if {'it' if one else 'one of them'} includes {file.name}"
    )


def unread_root_hint(ledger: LedgerSnapshot, target: Path) -> str | None:
    """For a write into `target` that needs an account `ledger` does not open: the root that may open it, or None.

    A write on a plaintext include of `main.bean.gpg` is checked against that
    include alone. Its unknown-account advice was an `add open`, which opened
    the account a second time and left the root failing `check` (w1/702).
    """
    try:
        unread = _unread_roots(ledger, writing=True)
    except IncompleteRootSearch:
        return None
    if not unread:
        return None
    file, root = ledger.root, unread[0]
    into = os.path.relpath(target.resolve(), root.parent.resolve())
    return (
        f"{_unread_clause(file, unread)}, run against that root{', for example' if unread[1:] else ''}: bea --file "
        f"{shlex.quote(str(root))} <command> --into {shlex.quote(into)}. Otherwise {file.name} must open the accounts "
        "it uses."
    )


def _root_advice(ledger: Path, snapshot: LedgerSnapshot | None, target: Path) -> tuple[list[str], str | None]:
    """For a write that needs an account `ledger` does not open: `root_ledger_hints`, or else `unread_root_hint`."""
    with _includer_search(ledger, sealed=True):
        known = root_ledger_hints(ledger)
        return known, None if known or snapshot is None else unread_root_hint(snapshot, target)


def _unread_open_notes(texts: Iterable[str], ledger: LedgerSnapshot) -> list[str]:
    """Say when a root bea cannot read may already open an account that new text opens (w1/702).

    `ledger` is the one before the write, which may leave it lacking no open.
    """
    opened = list(dict.fromkeys(name.decode() for text in texts for name in _OPEN_ACCOUNT.findall(text.encode())))
    if not opened:
        return []
    try:
        unread = _unread_roots(ledger, writing=True)
    except IncompleteRootSearch:
        return []
    if not unread:
        return []
    more = f" and {len(opened) - 3} more" if len(opened) > 3 else ""
    return [
        f"{_unread_clause(ledger.root, unread)}, it may already open {', '.join(opened[:3])}{more}, and a second open "
        f"of an account is an error. To check, run bea --file {shlex.quote(str(unread[0]))} check."
    ]


def _nearest_includers(file: Path) -> list[Path]:
    """The ledgers that include `file` and include no other such ledger.

    The scan yields every ancestor in the include closure. A ledger that also
    includes another includer of the leaf, like a forecast view over the
    working ledger, is reached by climbing from that includer, where the
    overlay rule applies. Started on its own, its closure held the working
    ledger's opens, so it passed for a second defining root and the write was
    refused as ambiguous (w5/933). Two includers neither of which reaches the
    other are still two roots.
    """
    with _includer_search(file) as budget:
        found = list(including_roots(file))
        if len(found) < 2:
            return found
        closures: dict[Path, set[Path]] = {}
        for candidate in found:
            try:
                closures[candidate] = {path.resolve() for path in budget.capture(candidate).contents}
            except IncompleteRootSearch:
                raise
            except Exception:  # noqa: BLE001 - unreadable here is reported by the load itself
                closures[candidate] = set()
        nearest = [
            candidate
            for candidate in found
            if not any(other != candidate and other.resolve() in closures[candidate] for other in found)
        ]
        # An include cycle makes each the other's ancestor: keep them all.
        return nearest or found


def write_through_root(file: Path, into: Path | None) -> tuple[Path, Path | None, str | None]:
    """The root and `--into` a write aimed at an included leaf is validated through, and the note saying so.

    A write with `--file` on a leaf validated that file alone: every account
    the root opens looked unknown, a remedy said to `add open` one again, and
    following it wrote a duplicate `open` with exit 0 that broke the whole
    ledger; a balance or a close could contradict the root, and import
    dedupe missed rows booked there (w5/343, w5/346). The write still lands
    in the leaf, checked against the ledger that loads it — the `--into`
    recipe, applied rather than printed.

    The note is the caller's to report in its answer: printed here, it
    reached a person but never `--json` (w5/613).
    """
    with _includer_search(file):
        if into is not None:
            return file, into, None
        # The nearest includer may itself be included: a leaf under `sub/extra.bean`
        # was checked against `extra.bean` alone, and the root's own entries —
        # what a balance or a close contradicts, what import dedupes against —
        # stayed out of the check (w5/346). Climb past pass-through intermediates
        # to the highest defining root, stopping below an overlay (w5/774).
        tops = defining_roots(file)
        if len(tops) > 1:
            # Judged against whichever sorts first, a true balance was refused
            # and a false one written; the refusal never said which root
            # judged it. Ask instead (w5/775), whether the roots include the
            # leaf directly or through a shared year index (w1/384).
            # Both values are quoted as the read-side hints quote them: a root
            # under `My Books/` split into two words when copied (w1/387).
            listed = ", ".join(str(top) for top in tops)
            into_example = os.path.relpath(file.resolve(), tops[0].parent)
            raise UsageError(
                f"{file.name} is included by more than one root ledger: {listed}. Say which ledger "
                f"to check the write against: bea --file {shlex.quote(str(tops[0]))} <command> "
                f"--into {shlex.quote(into_example)}."
            )
        if not tops:
            return file, into, None
        root = tops[0]
        redirect = (
            f"{file.name} is included by {root}; the write goes to {file.name} "
            "and is checked against that whole ledger."
        )
        return root, Path(os.path.relpath(file.resolve(), root.parent)), redirect


def lookup_through_root(file: Path, into: Path | None) -> tuple[Path, str | None]:
    """The root an `update` started on an included leaf looks its entries up in, and the note saying so.

    The root is `write_through_root`'s, but its note is not: that one names the
    leaf as the destination, while an update changes each entry in the file
    that holds it, which may be another include (w1/690).
    """
    root, _, redirect = write_through_root(file, into)
    if redirect is None:
        return root, None
    return root, (
        f"{file.name} is included by {root}; entries are looked up in that whole ledger, "
        "and each is changed in the file that holds it."
    )


def root_ledger_hints(file: Path) -> list[str]:
    """The `--into` recipe when the invoked entry file is an included leaf.

    It names the root a write through the leaf is checked against. Judging
    only the nearest includer, a month file under a year index got no recipe
    at all (w1/375). Under more than one root it gives the recipe for each,
    never one root picked by file-name order (w1/384). They annotate a write
    already refused, so a search that cannot finish adds none instead of
    replacing that refusal (w1/424), and none runs gpg (w1/702).
    """
    with _includer_search(file, sealed=True):
        try:
            roots = defining_roots(file)
        except IncompleteRootSearch:
            return []
        if not roots:
            return []
        recipes = " or ".join(
            f"bea --file {shlex.quote(str(root))} <command> "
            f"--into {shlex.quote(os.path.relpath(file.resolve(), root.parent))}"
            for root in roots
        )
        if len(roots) > 1:
            listed = ", ".join(str(root) for root in roots)
            return [
                f"{file.name} is included by more than one root ledger: {listed}; on its own it lacks the "
                f"accounts and options a root provides. Run against the root you mean and pick the destination "
                f"with --into: {recipes}."
            ]
        return [
            f"{file.name} is included by {roots[0]}; on its own it lacks the accounts and options that root "
            f"provides. Run against the root and pick the destination with --into: {recipes}."
        ]


def _normal_form(text: str) -> str:
    """Name the normalization `text` is in, for a message that has to tell two apart."""
    for form in ("NFC", "NFD"):
        if unicodedata.is_normalized(form, text):
            return form
    return "a mixed form"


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


_PROSE_RE = re.compile(r'"(?:[^"\\]|\\.)*"|;[^\n]*|^\*[^\n]*', re.MULTILINE)
"""String literals, `;` comments, and org-mode `*` heading lines: text that names no account."""


def _account_tokens(text: str) -> set[str]:
    """Non-ASCII tokens shaped like an account name, outside strings and comments."""
    return {token for token in _PROSE_RE.sub(" ", text).split() if ":" in token.strip(":") and not token.isascii()}


def respelled_account_notes(texts: Iterable[str], snapshot: LedgerSnapshot) -> list[str]:
    """Say when new text spells an account in another normalization than the ledger does.

    `bea` reads the NFC and NFD spellings of one name as one account, and the
    writer emits NFC, so the write is valid here. Stock Beancount compares
    code points: on a ledger that spells the account NFD, the new NFC line
    refers to an account nobody opened, and `bean-check` fails on a file it
    passed before the write (w5/199). Existing bytes are never renormalized
    as a side effect, so the caller is told instead.

    The snapshot is the ledger before the write, so every such write is
    reported, not only the first one.
    """
    new = {token for text in texts for token in _account_tokens(text)}
    if not new:
        return []
    used: set[str] = set()
    for content in snapshot.contents.values():
        if not content.isascii():
            used |= _account_tokens(content.decode("utf-8", errors="ignore"))
    notes = []
    for account in sorted(new):
        canonical = unicodedata.normalize("NFC", account)
        other = next(
            (name for name in sorted(used) if name != account and unicodedata.normalize("NFC", name) == canonical),
            None,
        )
        if other is not None:
            notes.append(
                f"The new directive spells {canonical} as {ascii(account)} ({_normal_form(account)}) where the "
                f"ledger has {ascii(other)} ({_normal_form(other)}). bea reads both as one account, but other "
                f"Beancount tools such as bean-check read two and report the new line as an unknown account. "
                f"Re-save the ledger in Unicode NFC to keep it valid for them."
            )
    return notes


#: What a validation shows its caller of the load it makes: the entries, the file each staged copy stands for, and
#: the options.
type Inspect = Callable[[list[Any], dict[Path, Path], dict[str, Any]], None]


@dataclass
class Gains:
    """Asks a validation what the write does to the gains of the sales the ledger has, and holds the answer (w1/772)."""

    #: Whether the write follows, or this is a preview of it.
    written: bool
    #: What to warn of, and the lines that keep each gain, one item each; empty where none changes.
    said: list[str] = field(default_factory=list)


def validate_candidate(
    candidate: Path,
    file: Path,
    *,
    allow_errors: bool = False,
    snapshot: LedgerSnapshot | None = None,
    stages_pad: bool = False,
    stages_open: bool = False,
    pad_from: bool = False,
    pad_date_explicit: bool = False,
    operating_defaults: dict[int, list[str] | None] | None = None,
    inspect: Inspect | None = None,
    also: Mapping[Path, Path] | None = None,
    appended_costs: bool = False,
    appended_prices: bool = False,
    appended_fills: bool = False,
    appended_moves: bool = False,
    rounded: list[tuple[int, str]] | None = None,
    swapped: list[tuple[int, str]] | None = None,
    row_at: Callable[[int], str] | None = None,
    raw_text: bool = False,
    before: Before | None = None,
    gains: Gains | None = None,
) -> list[str]:
    """Refuse a candidate that fails validation, naming what it would break.

    `also` stages other files' candidates beside this one (see `staged`).

    `appended_costs` says the candidate is `file` with text added at its end
    that holds a cost, so every transaction past its original lines is the
    write's own, and one of those whose posting booked at a cost in its own
    commodity is refused (`SelfCostRejected`, w1/355), as is one opening or
    adding to a lot dated after itself (`LateLotRejected`, w1/549), one
    moving lots without a price that adds them back with no date, so booking
    re-dates them to the move (`UndatedMoveRejected`, w1/555), one reducing
    lots at a cost whose currency booking found nowhere
    (`LotCurrencyRejected`, w1/698), and one with a `{}` sale on an account
    under NONE booking that booked as a new short beside the account's lots
    (`UncostedLegRejected`, w1/473), or on any other beside a lot it brings in
    itself (w1/770). A rewrite moves existing entries past
    those lines and keeps it off; an append with no `{` cannot book a cost
    and pays for no walk of the entries.
    `appended_prices` says the same of an append holding an `@`: one of its
    transactions that sells units its account holds at cost for a price
    alone, naming no lot, is refused with the sale form that reduces the lot
    (w1/437), and one that buys more of them that way, naming no cost, with
    the purchase form that records the price as the cost (w1/440); both are
    `UncostedLegRejected`. `appended_fills` says the same of an append that
    leaves a posting's amount for Beancount to fill: a leg it adds with
    neither a cost nor a price, selling or buying units its account holds at
    cost, that the filled leg balanced is refused the same way (w1/457).
    `appended_moves` says it of an append with a leg that takes units away or
    leaves its amount out, or any leg beside a price, with neither a cost nor
    a price of its own: one of its transactions that moves units held at cost
    to another account that way is refused with the postings that carry the
    lot across (w1/696), one that pays with them for units quoted in them,
    with the sale form (w1/703), and one that takes more of them in for units
    quoted in them, with the purchase form (w1/706), also where a leg given
    no amount took some of them (w1/710). One that buys or sells such units at
    a cost as well is told to drop the price that states them twice, and what
    a sale fetched (w1/711). A return of capital, ticker change or merger that
    names no lot, bare or as `{}`, is refused with the lot, or told it after
    the sale form where it may be a sale (w1/705).

    `inspect` is handed the candidate's loaded entries, in the order every
    read sees them, so a caller can judge the write against the ledger as it
    would stand (which price wins a day) without loading it a second time,
    with each staged copy's path mapped to the file it stands for, and the
    load's options.

    `rounded` collects, for an append that passes, the line of each of its
    transactions with a filled-in amount Beancount rounded too coarsely, and
    what to say about it (w1/657). `swapped` does the same for those that
    `appended_costs` finds giving lots up for units of another commodity with
    no date (`UndatedSwap`, w1/708), or taking an older lot for units that
    they bring in themselves (w1/762); without it, that is in the answer.
    `row_at` gives the appended text that holds a line of the candidate, whose
    row (`RowText`) a duplicate of it is told (w1/716), and how two
    transactions to write instead of one are given: as commands, as rows, or
    with `raw_text` as ledger text (w1/762). `before` is the ledger as the
    caller loaded it, so that a refusal does not load it again (w1/736).
    `gains` is given what a write that passes does to older sales, for the
    last validation of a write alone: where a lot can reach one, it costs a
    load of the ledger before the write, and more to try the lines (w1/772).

    `--allow-errors` tolerates errors the ledger already had — a failing
    balance assertion stays failing — but nothing the write itself introduces:
    a new unknown account, currency violation, or balance failure refuses the
    write even with the flag, so an exit-0 write never leaves a ledger `check`
    rejects for reasons absent before it. Three categories always refuse, flag
    or no flag: syntax errors, pad references to unknown or inactive accounts,
    and newly introduced errors. A syntax error is text the lexer or grammar
    could not read; upstream's `ParserError` is not one — it is what a grammar
    action says about text that did parse (an invalid option, a duplicate
    metadata key, an unbalanced pushtag), so an existing one is tolerated like
    any other and only a new one refuses (w5/200). The one carve-out is a
    newly staged pad, whose `Unused Pad` the documented two-step
    pad-then-balance flow needs:
    `stages_pad` says the request appends nothing but pads, and only an unused
    pad inside that appended text is exempt. Any other write that leaves a pad
    unused — its own alongside a balance, or one that was valid before —
    introduced an error like any other (w5/081). A newly staged `open` on a
    ledger loading `nounused` is the same first half of a two-step: the plugin
    reports the account until something uses it, and nothing can use it before
    it is open. `stages_open` says the request appends nothing but opens, and
    only an `Unused account` on one of those is exempt (w5/221). `pad_from`
    says the pad is `add balance --pad-from`'s, not a directive the user wrote.
    `operating_defaults` names the proposed postings whose currency is a guess
    from the operating currency, so hints blame the guess instead of advising
    an exchange never made (w5/804).
    """
    from beancount.core import interpolate
    from beancount.core.data import Balance, Close, Commodity, Document, Open, Pad, Transaction
    from beancount.plugins.unique_prices import UniquePricesError

    from bea_engine import managed_load
    from bea_engine.ledger import own_units, rewrites, unheld_lots
    from bea_engine.ledger.text import (
        default_roots_cause,
        default_roots_hint,
        ledger_roots,
        reports_unused_accounts,
        unknown_root_message,
    )

    # The staged copy has a private name, so the guard inside the load would
    # name that; a `{filename}` cache pattern is about the ledger file itself.
    refuse_cache_over_ledger(file, snapshot.contents if snapshot else [file], snapshot.patterns if snapshot else ())
    # `file` is the write's destination; error locations come from the include
    # closure and plugin lines of the ledger being loaded, which an `--into`
    # file below the root cannot see (w1/275).
    ledger = snapshot.root if snapshot else file
    filenames = {candidate: file}
    try:
        if snapshot is None:
            entries, errors, options = managed_load.load_file(candidate)
            # `bea init` validates a candidate before the destination exists; treat
            # a missing original as zero lines so creation still works.
            original_lines = {file.resolve(): lexer_lines(file.read_bytes())} if file.exists() else {}
        else:
            with snapshot.staged(candidate, file, also) as (root, filenames):
                try:
                    entries, errors, options = managed_load.load_file(root)
                except UsageError:
                    # An encrypted member gpg cannot decrypt, named with the
                    # file that includes it rather than its staged copy (w1/504).
                    snapshot.refuse_undecryptable()
                    raise
            errors = [*errors, *snapshot.staged_include_errors(file)]
            original_lines = {
                path.resolve(): member_lines(path, content) for path, content in snapshot.contents.items()
            }
    except InvalidOperation as exc:
        # Booking quantizes an interpolated amount under the 28-digit decimal
        # context and raises, instead of reporting, when it does not fit (w5/263).
        raise UsageError(
            "Beancount cannot load the ledger with this write: it has to calculate an amount wider than the "
            "28 significant digits its arithmetic keeps, which happens when a posting's amount is left for it "
            "to infer beside a number that wide. Give every posting an explicit amount, or use a number of at "
            "most 28 significant digits. Nothing was written."
        ) from exc
    except PluginExited as exc:
        raise _exit_refusal(exc, filenames) from None
    if inspect is not None:
        inspect(entries, filenames, options)
    returned_by = managed_load.returning_plugins(errors, options)
    target = file.resolve()
    existing_lines = len(original_lines.get(target, []))

    targets: dict[str, bool] = {}

    def _appended(meta: Mapping[str, Any]) -> bool:
        # Whether an entry or an error placed at `meta` is in what the write appends to `file`.
        line = meta.get("lineno")
        if not isinstance(line, int) or line <= existing_lines:
            return False
        name = str(meta.get("filename", ""))
        if name not in targets:
            targets[name] = filenames.get(Path(name), Path(name)).resolve() == target
        return targets[name]

    def _own(entry: Any) -> bool:
        return _appended(entry.meta)

    # The write's own transactions as written, by their line in `file`,
    # parsed on first use.
    appended_transactions: dict[int, Any] | None = None

    def _as_written(name: str) -> dict[int, Any]:
        # Booking drops a currency group it cannot fill and fills the cost of
        # one it can, so only the text says a cost was written `{}`. `name` is
        # the path `file`'s loaded entries carry.
        nonlocal appended_transactions
        from beancount.parser import parser

        if appended_transactions is None:
            appended_transactions = {}
            tail = b"\n".join(lexer_lines(candidate.read_bytes())[existing_lines:]).decode("utf-8", errors="replace")

            def located(meta: Any) -> dict[str, Any]:
                return {**(meta or {}), "filename": name, "lineno": existing_lines + int(meta["lineno"])}

            for parsed in parser.parse_string(tail)[0]:
                if isinstance(parsed, Transaction):
                    appended_transactions[existing_lines + int(parsed.meta["lineno"])] = parsed._replace(
                        meta=located(parsed.meta),
                        postings=[posting._replace(meta=located(posting.meta)) for posting in parsed.postings],
                    )
        return appended_transactions

    def _typed_entry(entry: Any) -> Any | None:
        # One of the write's own loaded transactions, as written.
        return _as_written(str(entry.meta["filename"])).get(entry.meta["lineno"])

    def _typed_at(metadata: Mapping[str, Any]) -> Any | None:
        # The one of them that holds an error's line.
        written = _as_written(str(metadata.get("filename", "")))
        start = max((at for at in written if at <= metadata["lineno"]), default=None)
        return written[start] if start is not None else None

    # The moves the write adds that keep no lot, refused below with the
    # postings that do. One the load could not book is left out of the checks
    # that read its `{}` as a purchase's or a sale's (w1/696, w1/697).
    moves: list[_UncostedMove] = []
    assets, income = options.get("name_assets", "Assets"), options.get("name_income", "Income")
    booking_method = options.get("booking_method")
    # The legs it adds that are refused on their own, by their price or by the
    # leg Beancount filled to balance them (w1/440, w1/457).
    priced_legs = _uncosted_legs(entries, _own, booking_method, assets) if appended_prices else []
    filled_legs = (
        _uncosted_legs(entries, _own, booking_method, assets, filled=True, income=income) if appended_fills else []
    )
    if appended_moves or appended_costs:
        # Where something is quoted in the units, a filled leg counts as what
        # it was filled with (w1/710), but a sale's gains leg stays that.
        sold = {
            _meta_location(entry)
            for entry, leg in filled_legs
            if _filled_with(entry, leg).account.split(":", 1)[0] == income
        }
        sold -= {_meta_location(entry) for entry, leg in filled_legs if leg.units.number > 0}
        staged = next((path for path, real in filenames.items() if real.resolve() == target), target)
        moves = _uncosted_moves(
            entries,
            _own if appended_moves else lambda entry: False,
            booking_method,
            assets=assets,
            income=income,
            expenses=options.get("name_expenses", "Expenses"),
            operating=next(iter(options.get("operating_currency") or ()), None),
            written={_meta_location(entry): entry for entry in _as_written(str(staged)).values()}
            if appended_costs
            else {},
            failed={_meta_location(error.entry) for error in errors if isinstance(error.entry, Transaction)},
            refused=sold | {_meta_location(entry) for entry, _ in priced_legs},
        )
    unfound = {leg.meta["lineno"] for move in moves if move.why for leg in move.entry.postings}
    # The reductions the write adds whose cost names no currency and booking
    # found none for: worded with the load's errors below, by line (w1/698).
    lot_costs: list[list[LotCurrency]] = []
    swaps: list[UndatedSwap] = []
    if appended_costs:
        self_costs = _booked_self_costs(entries, filenames, target, existing_lines)
        if refused := [item for item in self_costs if item.lineno not in unfound]:
            raise SelfCostRejected(refused)
        # Ahead of the late lots, which a batch writer reads from the load
        # itself, so a batch holding both names each row (w1/555).
        failed = {error.source["lineno"] for error in errors if _appended(error.source or {})}
        moved, swaps = undated_moves(entries, filenames, candidate, target, existing_lines, options, failed)
        currency_less = currency_less_costs(entries, errors, options, filenames, target, existing_lines)
        unsettled = [error for error in errors if (error.source or {}).get("lineno") not in unfound]
        lot_costs = lot_currencies(entries, unsettled, options, filenames, target, existing_lines, currency_less)
        if moved:
            raise UndatedMoveRejected(_with_lot_currencies(moved, lot_costs))
        if late := late_lots(entries, filenames, target, existing_lines):
            raise LateLotRejected(late)
        # Judged before the load's errors are read: a sale booked ahead of its
        # purchase broke the purchase, or failed to infer its own cost, and
        # upstream's words for that blamed the wrong line (w1/402).
        if early := _early_sales(entries, errors, filenames, candidate, target, existing_lines):
            raise EarlySaleRejected(early, ledger)
        answered = {item.lineno for items in lot_costs for item in items}
        if bare := [item for item in currency_less if item.lineno not in unfound | answered]:
            raise CurrencyLessCostRejected(bare)
    lot_costs_at = {item.lineno: item for items in lot_costs for item in items}
    type_errors = managed_load.data_type_errors(entries, options)
    # A repeated entry is reported on the write's own copy, never at a line
    # only the staged file has (w1/716).
    placed, first_copies = _on_the_writes_copy(errors, _appended)
    returned_by |= {
        id(moved): returned_by[id(error)]
        for moved, error in zip(placed, errors, strict=True)
        if id(error) in returned_by
    }
    # What the write sells or moves from an account that holds none of it,
    # which Beancount books as a new short and says nothing of (w1/735).
    unheld: list[unheld_lots.UnheldLot] = []
    stranded: list[unheld_lots.Found] = []
    unbooked_entries = unheld_lots.unbooked_entries(placed)
    if appended_costs:
        given = unheld_lots.appended_unheld(entries, options, _own, _typed_entry, unbooked_entries)
        stranded = given.stranded
        unheld, answered_errors = unheld_lots.as_errors(given.refused, entries, placed, options, _typed_entry)
        placed = [error for error in placed if id(error) not in answered_errors]
    errors = _in_line_order([*placed, *type_errors, *unheld])
    original_line_counts = {path: len(lines) for path, lines in original_lines.items()}
    # The error set before the write, matched so the same failure after the
    # append reads as the same error. Appends land at end of file over
    # verbatim existing bytes, so a pre-existing error keeps its file and
    # line; anything unmatched in the after set is newly introduced. An
    # update rewrites lines in place, so the directive it edits is judged as
    # it would read (`_written_lines`), not as it did (w1/446).
    tolerated: dict[int, int] = {}
    before_entries: list[Any] = []
    before_errors: list[Any] | None = None
    if before is not None:
        before_entries = before.entries
        before_errors = [*before.errors, *managed_load.data_type_errors(before.entries, before.options)]
    existing_plugin_errors: dict[int, int] | None = None
    written_lines: dict[Path, list[bytes]] | None = None

    def _written_lines() -> dict[Path, list[bytes]]:
        # Every file the write changes, as it would stand, read only when an
        # error's anchor is about to excuse it.
        nonlocal written_lines
        if written_lines is None:
            written_lines = {
                path.resolve(): lexer_lines(stand_in.read_bytes())
                for path, stand_in in {file: candidate, **(also or {})}.items()
            }
        return written_lines

    located_lines: dict[Path, list[bytes]] | None = None

    def _located_lines() -> dict[Path, list[bytes]]:
        # Each file as an entry's line number reads it. An update that
        # collapses a two-line narration moves every later line up, so a file
        # it rewrites in place reads as written: read as it stood, the
        # assertion below the edit sat on another line and was blamed on a
        # plugin (w1/465). Every other file reads as it stood: an append keeps
        # those lines where they were, and its own stay past the original end.
        nonlocal located_lines
        if located_lines is None:
            written = _written_lines()
            located_lines = {
                **original_lines,
                **{path: written[path] for path in _rewritten_in_place(original_lines, written)},
            }
        return located_lines

    def _proposed() -> str:
        # What the user calls this write: an update appends nothing (w1/716).
        return "change" if _rewritten_in_place(original_lines, _written_lines()) else "append"

    def _first_copy(error: Any) -> tuple[str, bool] | None:
        # Where the first copy of the entry this write repeats is, and whether
        # that copy is the write's own too (w1/716).
        first = first_copies.get(id(error))
        if first is None:
            return None
        filename, line = first
        if not _appended({"filename": filename, "lineno": line}):
            return f"first entered at {filename}:{line}", False
        row = row_at(line) if row_at is not None else None
        if isinstance(row, RowText) and line != error.source["lineno"]:
            return f"the same as {row.row}", True
        return f"the same as another {type(error.entry).__name__.lower()} in this write", True

    def _duplicate_advice(plugin: str, error: Any, own: bool) -> str:
        # Two equal charges on one day are ordinary, and valid until a ledger
        # loads this plugin, so it is named, with the way to keep both (w1/716).
        # Nobody needs a second equal balance or note.
        kind = type(error.entry).__name__.lower()
        refuses = f"The ledger's plugin {plugin} refuses a second identical {kind}"
        if not isinstance(error.entry, Transaction):
            return f"{refuses}."
        row = row_at(error.source["lineno"]) if row_at is not None else None
        text = row.field if isinstance(row, RowText) else "narration"
        which = "one of them" if own else "the new one"
        return f"{refuses}; to keep both, give {which} another {text}."

    def _own_lifecycle_accounts() -> set[str]:
        # Accounts this write itself opens or closes, walked only when an
        # inactive-account error needs classifying: a valid ledger pays for
        # no extra entries walk (w5/772).
        return {
            entry.account
            for entry in entries
            if isinstance(entry, Open | Close) and _proposed_entry(entry, filenames, original_lines)
        }

    if allow_errors:
        if before_errors is None:
            before_entries, before_errors, _ = managed_load.load_file(ledger, snapshot=snapshot, check_types=True)
        tolerated = _preexisting_errors(
            errors, before_errors, filenames, original_lines, _own_lifecycle_accounts, _written_lines
        )
        existing_plugin_errors = tolerated
    accounts = [entry.account for entry in entries if isinstance(entry, Open)]
    on_disk_accounts: list[str] | None = None

    def _accounts_for(on_disk: bool) -> list[str]:
        # An error on a line already in the ledger is described by the ledger
        # as it is: "Did you mean" named the refused write's own account, and
        # "opened at" a line never written (w5/840).
        nonlocal on_disk_accounts
        if not on_disk:
            return accounts
        if on_disk_accounts is None:
            on_disk_accounts = [
                entry.account
                for entry in entries
                if isinstance(entry, Open) and not _proposed_entry(entry, filenames, original_lines)
            ]
        return on_disk_accounts

    def _before_errors() -> list[Any]:
        # The ledger as it stands, loaded once and shared by every
        # new-vs-pre-existing judgment below: two baselines that disagreed
        # would misclassify an error either way.
        nonlocal before_entries, before_errors
        if before_errors is None:
            root = snapshot.root if snapshot else file
            before_errors = []
            if root.exists():
                before_entries, before_errors, _ = managed_load.load_file(root, snapshot=snapshot, check_types=True)
        return before_errors

    # The assertions that held before the write, and the transactions the
    # write adds or rewrites: what an assertion the write itself breaks is
    # told instead of advice for writing a new one (w1/456).
    held_assertions: set[tuple[Any, ...]] | None = None
    changed_transactions: list[Change] | None = None
    rewriting: rewrites.Update | None = None

    def _rewrites() -> rewrites.Update | None:
        # What a write that rewrites a file in place does to the entries it leaves alone; None for an append (w1/736).
        nonlocal rewriting
        if rewriting is None and _rewritten_in_place(original_lines, _written_lines()):
            rewriting = rewrites.Update(_loaded())
        return rewriting

    def _loaded() -> rewrites.Load:
        stood = _before_errors()  # loads before_entries
        return rewrites.Load(
            entries=entries,
            errors=errors,
            before=before or rewrites.Before(before_entries, stood, options),
            filenames=filenames,
            original_lines=original_lines,
            written=_written_lines(),
        )

    def _tried(edits: Mapping[Path, Mapping[int, Sequence[str]]]) -> rewrites.Books | None:
        # The ledger with the write and with lines of it edited by hand, each given by its file and the line it has with
        # the write; None where it does not load (w1/761).
        if snapshot is None:
            return None
        names = {path.resolve(): path for path in snapshot.contents} | {target: file}
        stands = {file: candidate, **(also or {})}
        contents = {path.resolve(): stand.read_bytes() for path, stand in stands.items()}
        came: dict[Path, list[int]] = {}  # the line that each line of an edited file was
        for path, lines in edits.items():
            rows: list[bytes] = []
            came[path] = [0]
            for line, row in enumerate(
                (contents[path] if path in contents else snapshot.source(names[path])).split(b"\n"), start=1
            ):
                texts = [text.encode() for text in lines[line]] if line in lines else [row]
                rows += texts
                came[path] += [line] * len(texts)
            contents[path] = b"\n".join(rows)
        others = {names[path]: content for path, content in contents.items() if path != target}
        try:
            with snapshot.staged(contents[target], file, others) as (root, staged):
                loaded, found, loaded_options = managed_load.load_file(root)
        except (EngineError, InvalidOperation):
            return None
        paths: dict[str, Path] = {}

        def place(meta: Mapping[str, Any]) -> tuple[Path, int]:
            name, line = str(meta.get("filename", "")), meta.get("lineno")
            if name not in paths:
                paths[name] = staged.get(Path(name), Path(name)).resolve()
            line = line if isinstance(line, int) else 0
            return paths[name], came[paths[name]][line] if paths[name] in came else line

        found = [
            *found,
            *snapshot.staged_include_errors(file),
            *managed_load.data_type_errors(loaded, loaded_options),
        ]
        placed = [
            error._replace(source={**error.source, "lineno": place(error.source)[1]}) if error.source else error
            for error in found
        ]
        stood = _preexisting_errors(
            placed, _before_errors(), staged, original_lines, _own_lifecycle_accounts, _written_lines
        )
        return rewrites.Books(loaded, [error for n, error in enumerate(found) if n not in stood], place)

    rebooked: rewrites.Rebooked | None = None

    def _rebooked() -> rewrites.Rebooked:
        # The entries that booked until the write changed the lots of their accounts, and what they are told (w1/761).
        nonlocal rebooked
        if rebooked is None:
            update = _rewrites() or rewrites.Update(_loaded())
            stood = _preexisting_errors(
                errors, _before_errors(), filenames, original_lines, _own_lifecycle_accounts, _written_lines
            )
            needs_flag = bool(stood) and not allow_errors
            rebooked = rewrites.Rebooked(update, _tried, row_at, needs_flag=needs_flag, has_flag=allow_errors)
        return rebooked

    def _refigured(written: bool) -> list[str]:
        # What the write does to the gains of the sales the ledger had, and the lines that keep them (w1/772).
        try:
            if before is not None:
                if list(rewrites.costed(before.entries)) == list(rewrites.costed(entries)):
                    return []
            elif not appended_costs or not rewrites.reaches(entries, _own, _written_line, booking_method):
                return []
            update = _rewrites() or rewrites.Update(_loaded())
            told = {id(entry) for entry, *_ in stranded}  # below, as left with no lot
            return rewrites.Refigured(update, _tried, row_at, written=written, stranded=told).warning()
        except Exception:  # noqa: BLE001 - the write is valid, whatever cannot be said of it
            return []

    def _changed_transactions() -> list[Change]:
        nonlocal changed_transactions
        if changed_transactions is None:
            update = _rewrites()
            changed_transactions = (
                _appended_transactions(entries, filenames, original_lines) if update is None else update.changes
            )
        return changed_transactions

    def _breaks_held(balance: Any, location: str) -> str | None:
        nonlocal held_assertions
        if held_assertions is None:
            failing = {
                _assertion_key(error.entry)
                for error in _before_errors()
                if isinstance(error.entry, Balance) and "Balance failed" in getattr(error, "message", "")
            }
            held_assertions = {_assertion_key(entry) for entry in before_entries if isinstance(entry, Balance)}
            held_assertions -= failing
        if _assertion_key(balance) not in held_assertions:
            return None
        again = update.again if (update := _rewrites()) is not None else None
        return _broken_assertion_hint(balance, location, _changed_transactions(), filenames, _pads(), again)

    def _opened_by(opened: Any) -> str | None:
        return _plugin_origin(opened, "open", filenames, _located_lines())

    # What the per-error hints below look up, each built on first use and then
    # shared (w5/124). One mis-dated `open` makes thousands of errors, and a
    # pass over the whole ledger for each took a refusal from seconds to
    # minutes.
    account_suggestions: dict[str, str] = {}
    lifecycles: dict[str, list[Any]] | None = None
    declarations: dict[str, list[Any]] | None = None
    closes_by_location: dict[tuple[Any, Any, Any], Any] | None = None
    cost_holders: dict[str, set[int]] | None = None
    first_inactive_dates: dict[str, Any] | None = None
    last_inactive_dates: dict[str, Any] | None = None
    pad_locations: frozenset[tuple[Any, Any]] | None = None
    source_line_counts: dict[Path, int] = {}
    holdings = LedgerHoldings(entries, options)

    def _pads() -> frozenset[tuple[Any, Any]]:
        # Where the load's pads book their padding: what a `P` transaction must sit at to be one (w1/283).
        nonlocal pad_locations
        if pad_locations is None:
            pad_locations = padding_locations(entries)
        return pad_locations

    # Each account's postings at a cost, in load order, and its booking
    # method: what a sale hint needs to name a lot `{}` cannot (w1/398).
    lot_postings: dict[tuple[str, str], list[tuple[Any, Any]]] = {}
    bookings: dict[str, Any] = {}
    listed_currencies: dict[str, Sequence[str]] = {}

    def _held_at_cost(entry: Any) -> set[str]:
        # Commodities an entry other than `entry` holds at cost, so "held
        # elsewhere" is a lookup over an index built once per load.
        nonlocal cost_holders
        if cost_holders is None:
            cost_holders = {}
            for prior in entries:
                if isinstance(prior, Open):
                    bookings[prior.account] = prior.booking
                    listed_currencies[prior.account] = prior.currencies or ()
                for posting in getattr(prior, "postings", []) or []:
                    if posting.cost is not None and posting.units is not None:
                        cost_holders.setdefault(posting.units.currency, set()).add(id(prior))
                        lot_postings.setdefault((posting.account, posting.units.currency), []).append((prior, posting))
        return {currency for currency, holders in cost_holders.items() if holders != {id(entry)}}

    def _holding(entry: Any, account: str, commodity: str, *, settled: bool = False) -> Any:
        # What `account` holds of `commodity` at cost before `entry`, as an
        # inventory. `entry` may be a transaction as written, which stands
        # where its booked copy loaded. `settled` leaves out what the write
        # adds, for how an entry of the ledger booked before it.
        from beancount.core.inventory import Inventory
        from beancount.core.position import Cost

        _held_at_cost(entry)  # builds lot_postings and bookings
        inventory = Inventory()
        place = (entry.meta.get("filename"), entry.meta.get("lineno"))
        for prior, held in lot_postings.get((account, commodity), ()):
            if (
                prior is entry
                or prior.date > entry.date
                or (prior.date == entry.date and (prior.meta.get("filename"), prior.meta.get("lineno")) == place)
            ):
                break
            if isinstance(held.cost, Cost) and not (settled and _own(prior)):
                inventory.add_amount(held.units, held.cost)
        return inventory

    def _held_lots(entry: Any, posting: Any, currency: str | None) -> tuple[Any, list[Any], list[str]]:
        # The sale's account's booking method, the lots of its commodity it
        # holds at cost before `entry`, oldest first, and the cost currencies
        # of the lots it holds besides. A sale priced in `currency` reduces
        # only a lot costed in it: Beancount refuses a cost and a price in
        # different currencies, and books `{}` at a price as a cost in the
        # price's currency (w1/458). `entry` may be the write's own
        # transaction as written, which stands where its booked copy loaded.
        inventory = _holding(entry, posting.account, posting.units.currency)
        booking = bookings.get(posting.account) or options.get("booking_method")
        lots = _positive_lots(inventory)
        others = sorted({lot.cost.currency for lot in lots if currency and lot.cost.currency != currency})
        return booking, [lot for lot in lots if lot.cost.currency not in others], others

    def _sale_lots(entry: Any, posting: Any, currency: str | None) -> SaleLots:
        # The lots a sale example reduces, each with the units it gives up
        # (`_lots_to_sell`). Only lots costed in the sale's `currency` count;
        # where the account holds none, no lot is named, only the currencies
        # its lots are costed in (w1/458).
        booking, lots, others = _held_lots(entry, posting, currency)
        if not lots and others:
            return [], others, False
        legs, hidden = _lots_to_sell(lots, -posting.units.number, booking)
        return legs, [], hidden

    # Each account's units with no cost, by commodity, in load order.
    loose_units: dict[tuple[str, str], list[tuple[Any, Decimal]]] | None = None
    # The postings the write adds that are refused below for the units they give up: another one of the batch is
    # judged as if each named its lot (w1/769).
    given_up = {_meta_location(leg) for _, leg in (*priced_legs, *filled_legs) if leg.units.number < 0}

    def _loose_held(entry: Any, account: str, commodity: str) -> Decimal:
        # How many units of a commodity with no cost an account holds before `entry`.
        nonlocal loose_units
        if loose_units is None:
            loose_units = {}
            for prior in entries:
                legs: list[Any] = prior.postings if isinstance(prior, Transaction) else []
                for leg in legs:
                    if leg.cost is not None or _meta_location(leg) in given_up:
                        continue
                    if isinstance(getattr(leg.units, "number", None), Decimal):
                        loose_units.setdefault((leg.account, leg.units.currency), []).append((prior, leg.units.number))
        place = _meta_location(entry)
        loose = [
            number
            for prior, number in loose_units.get((account, commodity), ())
            if prior.date <= entry.date and _meta_location(prior) != place
        ]
        return sum(loose, Decimal(0))

    def _all_held(entry: Any, posting: Any) -> _Holding:
        # What a posting's account holds of its commodity before `entry`, at cost or else with none (w1/732).
        booking, lots, _ = _held_lots(entry, posting, None)
        currencies = {lot.cost.currency for lot in lots}
        for account, commodity in lot_postings:
            if account == posting.account and commodity != posting.units.currency:
                currencies |= {lot.cost.currency for lot in _holding(entry, account, commodity)}
        if lots:
            return _Holding(booking, lots, Decimal(0), currencies)
        return _Holding(booking, lots, _loose_held(entry, posting.account, posting.units.currency), currencies)

    def _expensed(entry: Any, sales: Sequence[Any]) -> str | None:
        # What units held at cost that an expense takes are told, or None (w1/732).
        # `sales` go with the entry's other postings that give up units held at cost with no lot named.
        from beancount.core.data import Booking

        nonlocal lifecycles
        root = options.get("name_expenses", "Expenses")
        if _own_units(entry) is not None:
            return None  # Shares withheld for tax are no goods written off (w1/762).
        if all(leg.account.split(":", 1)[0] != root for leg in entry.postings):
            return None
        _held_at_cost(entry)  # builds lot_postings
        given: list[Any] = []
        holdings: list[_Holding] = []
        for leg in entry.postings:
            sold = any(leg is sale for sale in sales)
            if sold or (
                isinstance(number := getattr(leg.units, "number", None), Decimal)
                and number < 0
                and leg.price is None
                and (_empty_cost(leg) if leg.cost else not (leg.meta or {}).get("__automatic__"))
            ):
                held = _all_held(entry, leg)
                if sold or held.lots:
                    given.append(leg)
                    holdings.append(held)
        hint = _expense_hint(
            entry,
            given,
            holdings,
            listed=lambda account: listed_currencies.get(account, ()),
            options=options,
        )
        if hint and any(held.lots and held.booking is Booking.AVERAGE for held in holdings):
            if lifecycles is None:
                lifecycles = _lifecycles(entries, original_lines)
            unbooked = _average_booking_suffix(SimpleNamespace(entry=entry), options, lifecycles)
            hint = f"{unbooked.removeprefix('. ')} {hint}"
        return hint

    # Each entry told what its expense takes, by place: a leg filled in two commodities is an error for each.
    told: set[tuple[Any, str]] = set()

    def _expensed_once(entry: Any, sales: Sequence[Any]) -> str | None:
        hint = _expensed(entry, sales)
        if hint is None:
            return None
        if (_meta_location(entry), hint) in told:
            return "The advice above covers them too."
        told.add((_meta_location(entry), hint))
        return hint

    candidate_lines: list[bytes] | None = None

    def _written_line(posting: Any) -> str | None:
        # A posting's line as written, the write's own read from the candidate.
        nonlocal candidate_lines
        path = Path(str((posting.meta or {}).get("filename", "")))
        path = filenames.get(path, path).resolve()
        lineno = (posting.meta or {}).get("lineno")
        lines = original_lines.get(path, [])
        if isinstance(lineno, int) and lineno > len(lines) and path == file.resolve():
            if candidate_lines is None:
                candidate_lines = lexer_lines(candidate.read_bytes())
            lines = candidate_lines
        if isinstance(lineno, int) and 0 < lineno <= len(lines):
            return lines[lineno - 1].decode("utf-8", errors="replace")
        return None

    # What each account holds of a commodity at cost before each entry, by the entry's place, and how often it is given
    # a lot of each date, read once however many purchases ask (w1/764).
    cost_flows: dict[tuple[str, str], tuple[dict[Any, Decimal], Counter[Any]]] = {}

    def _cost_flow(entry: Any, posting: Any) -> tuple[dict[Any, Decimal], Counter[Any]]:
        from beancount.core.position import Cost

        _held_at_cost(entry)  # builds lot_postings and bookings
        key = (posting.account, posting.units.currency)
        if key not in cost_flows:
            before: dict[Any, Decimal] = {}
            dates: Counter[Any] = Counter()
            total = Decimal(0)
            for prior, leg in lot_postings.get(key, ()):
                before.setdefault(_meta_location(prior), total)
                if isinstance(leg.cost, Cost):
                    total += leg.units.number
                    dates[leg.cost.date] += leg.units.number > 0
            cost_flows[key] = before, dates
        return cost_flows[key]

    def _rounded(entry: Any, residual: Any, metadata: Mapping[str, Any]) -> list[str]:
        # What a purchase of the write's own that a statement's rounding leaves unbalanced is told (w1/764).
        from beancount.core.data import Booking

        if not _appended(metadata):
            return []

        def by_date(posting: Any) -> bool:
            dates = _cost_flow(entry, posting)[1]
            booking = bookings.get(posting.account) or options.get("booking_method")
            return dates[posting.cost.date] == 1 and booking not in (Booking.NONE, Booking.AVERAGE)

        text = row_at(metadata["lineno"]) if row_at is not None else None
        return _rounded_figures(
            entry,
            residual,
            _written_line,
            options,
            money=holdings.money,
            covers=lambda posting: _cost_flow(entry, posting)[0].get(_meta_location(entry), 0) < 0,
            by_date=by_date,
            row=isinstance(text, RowText) and text.form == "rows",
        )

    def _written_price(posting: Any) -> tuple[str, Decimal, str]:
        # A leg's price as written, `@` or `@@`: a total stays a total, which
        # its divided unit price, repeating or rounded, would not balance.
        from bea_engine.amounts import split_total_price

        line = _written_line(posting)
        if line is not None and (total := split_total_price(line)) is not None:
            return "@@", total[0], total[1]
        return "@", posting.price.number, posting.price.currency

    # What each transaction the write adds that gives up units it brings in is told, by its first line (w1/762).
    own_advice: dict[int, own_units.OwnUnits | None] = {}
    own_told: set[tuple[Any, str]] = set()

    def _held_anywhere(entry: Any, commodity: str) -> bool:
        # Whether an account holds a lot of a commodity before `entry`.
        _held_at_cost(entry)  # builds lot_postings
        return any(
            held == commodity and _positive_lots(_holding(entry, account, commodity)) for account, held in lot_postings
        )

    def _own_units(entry: Any, how: Literal["postings"] | None = None) -> own_units.OwnUnits | None:
        from beancount.core.position import Cost

        lineno = entry.meta["lineno"]
        if how is None and lineno in own_advice:
            return own_advice[lineno]
        if _own(entry):
            typed = _typed_entry(entry)
        else:
            typed = _written_at(entry.meta) if how is not None else None
        if typed is None:
            return None
        typed = _with_costs(typed, entry)
        if appended_costs and _own(entry):
            typed = _with_open_purchase(typed, options)
        row = row_at(lineno) if row_at is not None else None
        # One of the ledger's that took the cost of `{}` from its other postings, until the write gave its account an
        # older lot, is read on what the account held without it.
        crowded = not _own(entry) and any(
            _holding(typed, *key) != _holding(typed, *key, settled=True)
            for key in {(leg.account, leg.units.currency) for leg in typed.postings if _open_cost(leg)}
        )
        advice = own_units.own_units(
            typed,
            own_units.Books(
                entries=entries,
                options=options,
                holding=cache(partial(_holding, typed, settled=crowded)),
                loose=partial(_loose_held, typed),
                booking=lambda account: bookings.get(account) or options.get("booking_method"),
                line=_written_line,
                price=_written_price,
                costs={leg.meta["lineno"]: leg.cost for leg in entry.postings if isinstance(leg.cost, Cost)},
                elsewhere=partial(_held_anywhere, typed),
            ),
            own_units.Surface(
                how or ("text" if raw_text else row.form if isinstance(row, RowText) else "commands"),
                bea_command(ledger),
                (
                    *(() if same_file(file, ledger) else ("--into", os.path.relpath(file, ledger.parent))),
                    *(("--allow-errors",) if allow_errors else ()),
                ),
            ),
        )
        if how is None:
            own_advice[lineno] = advice
        return advice

    def _brought(entry: Any, posting: Any) -> bool:
        # Whether the account held no lot of the units before, so that the lot in question is the entry's own (w1/769).
        return bool(_holding(entry, posting.account, posting.units.currency).is_empty())

    def _held_by(entry: Any, posting: Any) -> str:
        # Where the lot is that a posting should have named.
        into = posting.account
        return f"that this transaction brings into {into}" if _brought(entry, posting) else f"that {into} holds"

    def _sold_for(entry: Any, posting: Any = None) -> str:
        # What a sale form is for: beside the two transactions, only for lots held before (w1/762).
        how: Literal["postings"] | None = None if _own(entry) else "postings"
        own = _own_units(entry, how) if posting is None else _own_at(entry, posting, how)
        return own.older if own is not None else _SALE_OF_HELD

    def _own_at(entry: Any, posting: Any, how: Literal["postings"] | None = None) -> own_units.OwnUnits | None:
        # What an entry is told of the units one of its postings gives up, where they are or may be its own.
        own = _own_units(entry, how)
        return own if own is not None and (posting.meta or {}).get("lineno") in own.lines else None

    def _own_first(entry: Any, posting: Any, hint: str) -> tuple[str, tuple[str, ...]]:
        # A refused leg's hint, after the two transactions where the units it gives up are or may be the entry's own.
        if (own := _own_at(entry, posting)) is None:
            return hint, ()
        advice = [*_own_once(entry, own), *(() if own.certain else (hint,))]
        return advice[0], tuple(advice[1:])

    def _own_once(entry: Any, own: own_units.OwnUnits | None) -> Sequence[str]:
        # The two transactions, once for all the postings and errors of one that they stand for.
        if own is None:
            return ()
        if (place := _meta_location(entry)) in own_told:
            return ("The two transactions above cover it too.",)
        own_told.add(place)
        return own.advice

    def _uncosted_sale(entry: Any, posting: Any) -> tuple[str, str]:
        # A leg selling units held at cost for a price alone, as written, and
        # the sale form that reduces the lot at that price instead (w1/437).
        sign, number, currency = _written_price(posting)
        price = f"{sign} {format(number, 'f')} {currency}"
        leg = f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency} {price}"
        income = options.get("name_income", "Income")
        lots = partial(_sale_lots, entry)
        return leg, _sale_hint(entry, [posting], lots, income=income, prices=[price], what=_sold_for(entry, posting))

    def _uncosted_purchase(posting: Any) -> tuple[str, str]:
        # A leg buying units held at cost for a price alone, as written, and
        # the purchase form with that price as the cost instead (w1/440).
        sign, number, currency = _written_price(posting)
        bought = f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency}"
        leg = f"{bought} {sign} {format(number, 'f')} {currency}"
        return leg, _priced_purchase_hint(bought, posting.units.number, sign == "@@", number, currency)

    def _corporate_action(entry: Any) -> _CarriedCost | None:
        # The corporate action a transaction the write adds may be as well as
        # a sale, by what its accounts hold before it (w1/705).
        if not (appended_costs or appended_moves) or not _own(entry):
            return None
        written = _as_written(str(entry.meta["filename"])).get(entry.meta["lineno"])
        if written is None:
            return None
        held_at_cost = _held_at_cost(entry)  # builds bookings
        operating = options.get("operating_currency") or ()

        def money(currency: str) -> bool:
            # A currency, or a commodity the ledger holds with no cost: what a sale brings in, not a new share.
            from bea_engine.csv_mapper import _iso_currencies

            if currency in operating or (currency in _iso_currencies() and currency not in held_at_cost):
                return True
            return any(
                currency == getattr(amount, "currency", None)
                for prior in entries
                if isinstance(prior, Transaction) and not _own(prior)
                for leg in prior.postings
                for amount in (leg.cost, leg.price, None if leg.cost else leg.units)
            )

        return _carried_cost(
            written,
            lambda account, currency: _holding(written, account, currency),
            lambda account, currency: any(lot.units.number < 0 for lot in _holding(written, account, currency)),
            lambda account: bookings.get(account) or options.get("booking_method"),
            income=options.get("name_income", "Income"),
            expenses=options.get("name_expenses", "Expenses"),
            money=money,
        )

    def _filled_leg(entry: Any, posting: Any) -> tuple[str, str, str]:
        # A leg with neither a cost nor a price whose units Beancount filled
        # into a leg written without an amount, as written, what that did, and
        # the sale form worked from the cash or the purchase form (w1/457).
        from beancount.core.interpolate import compute_residual

        filled = _filled_with(entry, posting)
        units = posting.units
        leg = f"{posting.account} {format(units.number, 'f')} {units.currency}"
        # Booking quantizes what it fills (`3.000 VTI`); the leg's own number says it as written.
        took = -units.number if filled.units.number == -units.number else filled.units.number
        expense = None if units.number > 0 else _expensed(entry, [posting])
        tail = (_FILLED_EXPENSE if expense else _FILLED_SALE if units.number < 0 else _FILLED_PURCHASE).format(
            currency=units.currency,
            account=posting.account,
            held=_held_by(entry, posting),
            filled=filled.account,
            units=f"{format(took, 'f')} {units.currency}",
        )
        income = options.get("name_income", "Income")
        currency = next(iter(options.get("operating_currency") or ()), None)
        if units.number > 0:
            stated = [other for other in entry.postings if not (other.meta or {}).get("__automatic__")]
            return leg, tail, _purchase_hint([posting], compute_residual(stated), currency=currency)  # type: ignore[no-untyped-call]
        # The leg Beancount filled is the gains leg when it is income, and
        # otherwise the cash, which needs the proceeds written.
        gains = filled.account.split(":", 1)[0] == income
        hint = expense or _sale_hint(
            entry,
            [posting],
            partial(_sale_lots, entry),
            income=income,
            currency=currency,
            gains=filled.account if gains else None,
            cash=None if gains else filled.account,
            what=_sold_for(entry, posting),
        )
        fills = sum(bool((other.meta or {}).get("__automatic__")) for other in entry.postings)
        if fills == 1 and filled.account.split(":", 1)[0] == options.get("name_assets", "Assets"):
            # With no cash stated, it reads as a transfer just as well (w1/696).
            moved = _lots_taken(
                posting.account, _holding(entry, posting.account, units.currency), -units.number,
                bookings.get(posting.account) or options.get("booking_method"),
            )  # fmt: skip
            legs = _move_legs(moved, [(filled.account, -units.number)])
            hint += " " + _transfer_form(legs, f" to {filled.account} instead")
        if (action := _corporate_action(entry)) is not None:
            hint += " " + action.hint
        return leg, tail, hint

    def _moved_leg(move: _UncostedMove) -> tuple[str, str, str]:
        # A leg moving units held at cost with no cost, as written, what that
        # does, and the postings that carry the lot across (w1/696).
        account, units = move.posting.account, move.posting.units
        if move.why:
            line = _written_line(move.posting) or account
            return " ".join(re.sub(r';[^"]*$', "", line).split()), move.why, move.hint
        tail = _UNCOSTED_MOVE.format(currency=units.currency, account=account, into=" and ".join(move.into))
        if bought := move.bought.get(units.currency):
            tail = _UNCOSTED_PAYMENT.format(currency=units.currency, account=account, bought=" and ".join(bought))
        elif move.given and not move.into:
            tail = _UNCOSTED_RECEIPT.format(currency=units.currency, account=account, given=" and ".join(move.given))
        if (move.posting.meta or {}).get("__automatic__"):
            tail = (
                f"was given no amount, so Beancount filled in {format(units.number, 'f')} {units.currency}. That {tail}"
            )
            return account, tail, move.hint
        return f"{account} {format(units.number, 'f')} {units.currency}", tail, move.hint

    # The legs the write adds that book beside their account's lots, refused
    # once every check below has named its own (w1/437, w1/457, w1/473, w1/696).
    uncosted: list[UncostedLeg] = []
    if appended_prices or appended_fills or moves:
        moved_at = {_meta_location(move.entry) for move in moves}
        # What a payment buys is costed in the form it gets, never in the units paid (w1/703).
        paid_in = {_meta_location(move.entry): move.bought for move in moves}
        unbooked = [
            (entry, posting)
            for entry, posting in priced_legs
            if posting.units.number < 0 or posting.price.currency not in paid_in.get(_meta_location(entry), ())
        ]
        priced = bool(unbooked)
        if not unbooked:
            unbooked = [(entry, posting) for entry, posting in filled_legs if _meta_location(entry) not in moved_at]
        for entry, posting, move in [
            *((entry, posting, None) for entry, posting in unbooked),
            *((move.entry, move.posting, move) for move in moves),
        ]:
            if move is None and _brought(entry, posting) and _own_at(entry, posting) is None:
                continue  # No lot is there to name, neither one held nor one it brings in.
            order = _posting_order(entry)
            # A lot moved beside a purchase books no gain that a leg given no amount could take (w1/709).
            sale = move.sale if move is not None and move.given else posting.units.number < 0
            if move is not None:
                leg, tail, hint = _moved_leg(move)
            elif priced:
                leg, hint = _uncosted_sale(entry, posting) if sale else _uncosted_purchase(posting)
                tail = (_UNCOSTED_SALE if sale else _UNCOSTED_PURCHASE).format(
                    currency=posting.units.currency, account=posting.account, held=_held_by(entry, posting)
                )
            else:
                leg, tail, hint = _filled_leg(entry, posting)
            path = Path(str(entry.meta.get("filename", "")))
            source = filenames.get(path, path)
            written = posting.meta["lineno"]
            by_price = priced and move is None
            moves_on = (
                move is not None and posting.units.currency not in move.bought and bool(move.into or not move.given)
            )
            at = order.index(written) + 1
            hint, more = _own_first(entry, posting, hint) if move is None else (hint, ())
            uncosted.append(UncostedLeg(leg, tail, hint, at, source, written, sale, by_price, moves_on, more))

    def _short_origins(entry: Any, message: str) -> list[str]:
        # A position no lot matches, where the account holds a short with no
        # cost: name each priced sale that opened it beside a lot, and the
        # form that would have reduced the lot instead (w1/437).
        found = _NO_POSITION.search(message)
        if found is None or not isinstance(entry, Transaction):
            return []
        account, currency = found["account"], found["currency"]
        if not re.search(rf"(?:^|, )-[\d.,]+ {re.escape(currency)}(?=, |$)", found["held"]):
            return []
        origins = _uncosted_legs(
            entries,
            lambda prior: (
                prior is not entry
                and prior.date <= entry.date
                and any(leg.account == account for leg in prior.postings)
            ),
            options.get("booking_method"),
        )
        hints = []
        told: set[tuple[Any, Any]] = set()  # the entries whose own two transactions stand for all their postings
        for prior, posting in origins:
            if (
                posting.account == account
                and posting.units.currency == currency
                and not _proposed_entry(prior, filenames, original_lines)
                and _meta_location(prior) not in told
            ):
                leg, sale = _uncosted_sale(prior, posting)
                rewrite = f"Rewrite that leg there, then retry. {sale}"
                if (own := _own_at(prior, posting, "postings")) is not None:
                    told.add(_meta_location(prior))
                    advice = [*own.advice, *(() if own.certain else (sale,))]
                    rewrite = f"Rewrite that transaction there, then retry. {' '.join(advice)}"
                elif _brought(prior, posting):
                    continue
                hints.append(
                    f"The {currency} short with no cost comes from {_location(posting, filenames)}, "
                    f"{shlex.quote(leg)}: a price alone booked a new short beside the lot instead of reducing it. "
                    f"{rewrite}"
                )
        return hints

    def _filled_short(entry: Any, commodity: str) -> list[str]:
        # Where an account an entry posts to is short of a commodity since a transaction of the ledger gave up a part of
        # what it brought in with no cost named: that posting, and the two transactions that book it (w1/770).
        if not isinstance(entry, Transaction):
            return []
        _held_at_cost(entry)  # builds lot_postings
        hints = []
        accounts = (leg.account for leg in entry.postings if getattr(leg.units, "currency", None) == commodity)
        for account in dict.fromkeys(accounts):
            shorts = {lot.cost for lot in _holding(entry, account, commodity) if lot.units.number < 0}
            for prior, posting in lot_postings.get((account, commodity), ()):
                if (
                    posting.cost not in shorts
                    or not _gives_at_filled_cost(posting)
                    or (own := _own_at(prior, posting, "postings")) is None
                ):
                    continue
                place, there = _location(posting, filenames), " there"
                if _own(prior):
                    place, there = f"the transaction of {prior.date} in this write", ""
                hints.append(
                    f"The {commodity} short at {{{own_units.about(posting.cost)}}} comes from {place}, "
                    f"{shlex.quote(own_units.closed_up(_written_line(posting)))}: it names no cost, so Beancount took "
                    f"one from the other postings and booked a new short beside the lot. Rewrite that transaction"
                    f"{there}, then retry. {' '.join(own.advice)}"
                )
        return hints

    def _sale_terms(entry: Any, posting: Any, gains: str | None = None) -> _SaleTerms:
        # A `{}` sale's price as written, the currency its proceeds are told
        # in, the one its lot must be costed in, and the legs it leaves
        # without an amount. Upstream matches `{}` only to lots costed in the
        # price's currency, or with no price the proceeds' (w1/458). `gains`
        # is a gains leg the sale states an amount for, which the form leaves
        # without one.
        income = options.get("name_income", "Income")
        unfilled = [
            other.account for other in entry.postings if not isinstance(getattr(other.units, "number", None), Decimal)
        ]
        prices = []
        currency = next(iter(options.get("operating_currency") or ()), None)
        if posting.price is not None:
            sign, total, currency = _written_price(posting)
            prices = [f"{sign} {format(total, 'f')} {currency}"]
        elif (action := _corporate_action(entry)) is not None and action.price:
            prices, currency = [action.price], action.price.split()[-1]
        return _SaleTerms(
            income=income,
            prices=prices,
            currency=currency,
            costed_in=currency if prices else _sale_proceeds(entry, [posting], income, currency)[0],
            gains=next((account for account in unfilled if account.split(":", 1)[0] == income), gains),
            cash=next((account for account in unfilled if account.split(":", 1)[0] != income), None),
        )

    def _sale_form(entry: Any, posting: Any, terms: _SaleTerms) -> str:
        # The sale form that reduces what `posting`'s account holds (w1/398).
        if not terms.prices and (expense := _expensed(entry, [posting])) is not None:
            return expense
        return _sale_hint(
            entry,
            [posting],
            partial(_sale_lots, entry),
            income=terms.income,
            currency=terms.currency,
            gains=terms.gains,
            cash=terms.cash,
            prices=terms.prices,
            what=_sold_for(entry, posting),
        )

    def _empty_cost_sale(entry: Any, posting: Any, gains: str | None = None) -> list[str]:
        # A `{}` sale booking cannot place: the lot that covers it, or one leg
        # per lot until it is covered, at the sale's own price (w1/441). STRICT
        # finds it ambiguous among several lots; NONE never fills it from a
        # lot at all (w1/472). A sale larger than the holding gets nothing,
        # since no lot it could name would book.
        from beancount.core.data import Booking

        terms = _sale_terms(entry, posting, gains)
        costed_in = terms.costed_in
        booking, lots, others = _held_lots(entry, posting, costed_in)
        if sum(lot.units.number for lot in lots) < -posting.units.number:
            return []
        legs = _sale_lots(entry, posting, costed_in)[0]
        if all(lot == "{}" for _, lot in legs):
            return []
        sale = _sale_form(entry, posting, terms)
        held = f"{len(lots)} {posting.units.currency} lot{'' if len(lots) == 1 else 's'}"
        if others:
            held += f" at a cost in {costed_in}"
        if booking is Booking.NONE:
            return [
                f"NONE booking never fills {{}} from a held lot, so a sale names the lot it reduces, and "
                f"{posting.account} holds {held}. {sale}"
            ]
        matched = _empty_cost_matches(booking)
        return [f"{booking.name} booking matches {{}} only to {matched}, and {posting.account} holds {held}. {sale}"]

    def _or_corporate_action(entry: Any, posting: Any, sale: list[str]) -> list[str]:
        # A `{}` sale's advice, and after it the corporate action the entry may be instead (w1/705).
        if (action := _corporate_action(entry)) is None:
            return sale
        return [*(sale or [_sale_form(entry, posting, _sale_terms(entry, posting))]), action.hint]

    def _ambiguous_sale(entry: Any, message: str) -> list[str]:
        # The `{}` sale strict booking found ambiguous, which upstream names
        # by its units (w1/441).
        # So does one no lot matches because it is grouped with the units bare
        # beside it, as a ticker change written with neither cost (w1/705).
        found = _AMBIGUOUS_EMPTY_COST.search(message) or _UNMATCHED_EMPTY_COST.search(message)
        if found is None or not isinstance(entry, Transaction):
            return []
        number = Decimal(found["number"].replace(",", ""))
        for posting in entry.postings:
            if (
                _empty_cost(posting)
                and getattr(posting.units, "currency", None) == found["currency"]
                and getattr(posting.units, "number", None) == number
            ):
                sale = _empty_cost_sale(entry, posting) if found.re is _AMBIGUOUS_EMPTY_COST else []
                return _or_corporate_action(entry, posting, sale)
        return []

    def _unfilled_sale(metadata: Mapping[str, Any]) -> list[str]:
        # An appended transaction whose currency group had too many numbers
        # to fill, where a `{}` sale left its cost one of them: on an account
        # under NONE booking, which books every posting at cost as a new lot,
        # so `{}` never takes the cost of one held (w1/472), or on one holding
        # none of the commodity (w1/550). Booking drops the group, and
        # upstream names the posting, not the entry, so the transaction is
        # read as written.
        from beancount.core.data import Booking

        name = str(metadata.get("filename", ""))
        lineno = metadata.get("lineno")
        if not isinstance(lineno, int) or filenames.get(Path(name), Path(name)).resolve() != target:
            return []
        written = _as_written(name)
        start = max((at for at in written if at <= lineno), default=None)
        if start is None:
            return []
        entry = written[start]
        _held_at_cost(entry)  # builds bookings
        for posting in entry.postings:
            if (
                _empty_cost(posting)
                and (bookings.get(posting.account) or options.get("booking_method")) is Booking.NONE
                and (advice := _empty_cost_sale(entry, posting))
            ):
                return _or_corporate_action(entry, posting, advice)
        for posting in entry.postings:
            if _open_cost(posting) and (advice := _no_lot_sale(entry, posting)):
                return advice
        return []

    def _no_lot_sale(entry: Any, posting: Any) -> list[str]:
        # A `{}` sale from an account that holds none of its commodity, under
        # any booking: with nothing to reduce, booking reads it as opening a
        # short, whose cost and gains leg are both left to fill, and upstream
        # says only "Too many missing numbers" (w1/550). Names the accounts
        # that hold the commodity in a lot the sale's price could reduce, and
        # both ways on: sell from one of them, or state the short's cost. A lot
        # named by its date, label or currency alone comes first (w1/735), and
        # one beside units that come back to the account (w1/737).
        commodity = posting.units.currency
        if not _holding(entry, posting.account, commodity).is_empty():
            return []
        if not _empty_cost(posting) or unheld_lots.brings_back(entry, posting):
            missing = _no_lot(entry, entry, unheld_lots.given_up(entry, posting))
            missing = replace(missing, told=_meta_location(entry) in own_told)
            return [f"{missing.lead}. {missing.advice}"]
        terms = _sale_terms(entry, posting)
        sold = -posting.units.number
        quoted = f"{format(posting.units.number, 'f')} {commodity} {{}}"
        hints = [f'{posting.account} holds no {commodity} on {entry.date}, so "{quoted}" has no lot to sell.']
        holders: dict[str, list[Any]] = {}
        for account, held in sorted(lot_postings):
            if held == commodity and account != posting.account:
                if lots := _held_lots(entry, posting._replace(account=account), terms.costed_in)[1]:
                    holders[account] = lots
        costed = f"at a cost in {terms.costed_in}" if terms.costed_in else "at cost"
        if holders:
            where = "; ".join(f"{account}: {', '.join(map(str, lots))}" for account, lots in holders.items())
            hints.append(f"{commodity} is held {costed} in {where}.")
            # One account whose lots cover the sale gets its sale form; any
            # other form would oversell or pick an account for the user.
            holder, lots = next(iter(holders.items()))
            if len(holders) == 1 and sum(lot.units.number for lot in lots) >= sold:
                moved = posting._replace(account=holder)
                retyped = entry._replace(postings=[moved if leg is posting else leg for leg in entry.postings])
                hints.append(f"To sell from {holder}, name it in the leg. {_sale_form(retyped, moved, terms)}")
            else:
                hints.append("To sell from one of them, name that account in the leg.")
        else:
            hints.append(f"No account holds {commodity} {costed} on {entry.date}.")
        hints.append(_short_form(entry, [posting], terms.gains))
        return [" ".join(hints)]

    def _short_form(entry: Any, sales: Sequence[Any], gains: str | None) -> str:
        # How to open the short on purpose that sales from an account holding
        # none of the commodity would be. A short is opened at the price it
        # sells for: its cost is that price, or the proceeds per unit, and it
        # books no gain.
        legs = []
        sold = -sum(posting.units.number for posting in sales)
        priced = any(posting.price is not None for posting in sales)
        for posting in sales:
            terms = _sale_terms(entry, posting, gains)
            cost = f"COST {terms.costed_in or 'CURRENCY'}"
            if terms.prices:
                sign, number, currency = terms.prices[0].split()
                cost = f"{{{number} {currency}}}" if sign == "@@" else f"{number} {currency}"
            elif terms.costed_in and not priced:
                stated = _sale_proceeds(entry, sales, terms.income, terms.costed_in)[1]
                per_unit = None if stated is None else _exact_quotient(stated, sold)
                if per_unit is not None:
                    cost = f"{format(per_unit, 'f')} {terms.costed_in}"
            units = f"{format(posting.units.number, 'f')} {posting.units.currency}"
            legs.append(shlex.quote(" ".join([posting.account, units, f"{{{cost}}}", *terms.prices])))
        dropped = f" and leave out {gains}, since opening a short books no gain" if gains else ""
        return f"To open a short in {sales[0].account} on purpose, state its cost{dropped}: {' and '.join(legs)}."

    def _no_lot(entry: Any, typed: Any, legs: Sequence[Any], booked: Any = None) -> unheld_lots.NoLot:
        # What the postings `legs` are told, which give up units of a commodity
        # their account holds none of (w1/735).
        _held_at_cost(entry)  # builds lot_postings, bookings and listed_currencies

        def unbooked(entry: Any, sale: Any) -> str:
            nonlocal lifecycles
            from beancount.core.data import Booking

            if (bookings.get(sale.account) or options.get("booking_method")) is not Booking.AVERAGE:
                return ""
            if lifecycles is None:
                lifecycles = _lifecycles(entries, original_lines)
            alone = SimpleNamespace(entry=entry._replace(postings=[sale]))
            return _average_booking_suffix(alone, options, lifecycles).removeprefix(". ")

        books = unheld_lots.Books(
            options=options,
            holding=_holding,
            lots=lot_postings,
            settled=lambda entry: not _own(entry),
            unbooked_entries=unbooked_entries,
            booking=lambda account: bookings.get(account) or options.get("booking_method"),
            allows=lambda account, currency: currency in (listed_currencies.get(account) or (currency,)),
            price=_written_price,
            sale_form=lambda entry, sale, gains: _sale_form(entry, sale, _sale_terms(entry, sale, gains)),
            short_form=_short_form,
            unbooked=unbooked,
        )
        return unheld_lots.NoLot(books, entry, typed, legs, booked)

    # Each file's transactions as the write leaves it, by their first line,
    # parsed on first use.
    parsed_files: dict[Path, dict[int, Any]] = {}

    def _written_at(metadata: Mapping[str, Any]) -> Any:
        # The transaction holding an error's line, its own first or a
        # posting's, as the write leaves its file, or None. Booking drops the postings of a group it cannot
        # fill, so only the text still has them.
        from beancount.parser import parser

        name = str(metadata.get("filename", ""))
        lineno = metadata.get("lineno")
        if not isinstance(lineno, int):
            return None
        path = filenames.get(Path(name), Path(name)).resolve()
        if path not in parsed_files:
            parsed_files[path] = {}
            lines = _located_lines().get(path)
            if lines is not None:
                for parsed in parser.parse_string(b"\n".join(lines).decode("utf-8", errors="replace"))[0]:
                    if isinstance(parsed, Transaction):
                        meta = {**parsed.meta, "filename": name}
                        parsed_files[path][parsed.meta["lineno"]] = parsed._replace(
                            meta=meta,
                            postings=[p._replace(meta={**(p.meta or {}), "filename": name}) for p in parsed.postings],
                        )
        written = parsed_files[path]
        start = max((at for at in written if at <= lineno), default=None)
        if start is None or lineno not in {start, *((leg.meta or {}).get("lineno") for leg in written[start].postings)}:
            return None
        return written[start]

    def _repriced(entry: Any, posting: Any) -> str | None:
        # What a sale only its price's currency keeps from its lot is told (w1/707).
        booking, lots, _ = _held_lots(entry, posting, None)
        return _foreign_price_advice(posting, lots, booking, _sold_for(entry, posting))

    def _priced_in_another_currency(error: Any, message: str) -> tuple[str, str] | None:
        # A posting no lot matches only for its price's currency, worded so
        # with the lots held, and its advice: upstream says no position
        # matches and lists the lot that does (w1/707).
        entry, posting = getattr(error, "entry", None), unmatched_posting(error)
        found = _NO_POSITION.search(message)
        if found is None or posting is None or posting.price is None or (advice := _repriced(entry, posting)) is None:
            return None
        sign, number, currency = _written_price(posting)
        leg = f"{posting.account} {found['requested']} {sign} {format(number, 'f')} {currency}"
        said = f"{shlex.quote(leg)} is not priced in the currency of the lot it sells; "
        said += f"{posting.account} holds ({found['held']})"
        return message[: found.start()] + said + message[found.end() :], advice

    def _cost_in_another_currency(metadata: Mapping[str, Any]) -> list[str]:
        # The same advice for a sale whose cost is typed in its lot's currency
        # beside a price in another, which the grammar refuses by its line (w1/707).
        if not _appended(metadata):
            return []
        line = metadata["lineno"]
        for entry in _as_written(str(metadata["filename"])).values():
            for posting in entry.postings:
                if posting.meta["lineno"] == line and (advice := _repriced(entry, posting)) is not None:
                    return [advice]
        return []

    def _lost_lot(metadata: Mapping[str, Any]) -> list[str]:
        # A `{}` sale already in the ledger whose account a sale added ahead of
        # it leaves holding none of its commodity. Upstream blames the sale's
        # line, which the write never touched, so the hint names the change
        # that did it (w1/550). A sale that held nothing before the write
        # keeps upstream's words.
        sale = _written_at(metadata)
        if sale is None:
            return []
        for posting in sale.postings:
            if not _open_cost(posting):
                continue
            account, commodity = posting.account, posting.units.currency
            if not _holding(sale, account, commodity).is_empty():
                continue
            causes = [
                change
                for change in _changed_transactions()
                if change.entry.date <= sale.date and _posts_to(change.entry, account=account, commodity=commodity)
            ]
            if not causes:
                continue
            shown = "; ".join(_described_change(change.entry, True, filenames, _pads()) for change in causes[:3])
            quoted = f"{format(posting.units.number, 'f')} {commodity} {unheld_lots.spec_text(posting.cost)}"
            cause = unheld_lots.taken_text(sale, quoted, account, commodity, shown, _location(sale, filenames))
            return [f"{cause} Leave this change out, or change that sale to match."]
        return []

    if appended_costs:
        # A `{}` sale the write adds on an account under NONE booking, every
        # other amount stated: booking fills the cost from the other legs and
        # dates it the sale's day, so the sale opens a short beside the lots
        # instead of reducing one. It gets the advice the same sale with its
        # gains leg left open gets (w1/472), naming that gains leg (w1/473).
        # One whose filled cost and date key a held lot that covers it did
        # reduce that lot.
        from beancount.core.data import Booking
        from beancount.core.position import Cost

        income = options.get("name_income", "Income")
        for entry in entries:
            if not isinstance(entry, Transaction) or not _own(entry):
                continue
            name = str(entry.meta["filename"])
            written = _as_written(name).get(entry.meta["lineno"])
            if written is None:
                continue
            for number, posting in enumerate(written.postings, 1):
                at = posting.meta["lineno"]
                if at in unfound:
                    continue
                booked: Any = next(
                    (
                        other
                        for other in entry.postings
                        if isinstance(other.cost, Cost) and (other.meta or {}).get("lineno") == at
                    ),
                    None,
                )
                if booked is None or not _empty_cost(posting):
                    continue
                _held_at_cost(entry)  # builds bookings
                if (bookings.get(posting.account) or options.get("booking_method")) is not Booking.NONE:
                    continue
                lots = _held_lots(entry, booked, booked.cost.currency)[1]
                if any(lot.cost == booked.cost and lot.units.number >= -booked.units.number for lot in lots):
                    continue
                gain_to = next(
                    (other.account for other in written.postings if other.account.split(":", 1)[0] == income), None
                )
                advice = _empty_cost_sale(written, posting, gain_to)
                if not advice:
                    continue
                advice = _or_corporate_action(written, posting, advice)
                leg = f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency} {{}}"
                if posting.price is not None:
                    sign, price, currency = _written_price(posting)
                    leg += f" {sign} {format(price, 'f')} {currency}"
                tail = _EMPTY_COST_SHORT.format(
                    currency=posting.units.currency, account=posting.account, date=entry.date
                )
                path = Path(name)
                hint, more = _own_first(written, posting, " ".join(advice))
                uncosted.append(
                    UncostedLeg(leg, tail, hint, number, filenames.get(path, path), at, True, False, more=more)
                )
        # So is one that gives up a part of what the write's own transaction
        # brings in, under any booking that matches lots: with none held
        # before, booking opens a short at the cost that the other legs give,
        # and the lot stays whole (w1/770). Units that went at the lot's cost
        # reduce it, and a cost off by the amounts' rounding is only warned of.
        # One told below that another lot is meant keeps that answer, unless
        # the amounts say it is the entry's own.
        answered_apart = {_meta_location(error.typed) for error in unheld}
        for entry in entries:
            if not isinstance(entry, Transaction) or not _own(entry) or (place := _meta_location(entry)) in own_told:
                continue
            legs: list[Any] = entry.postings
            if not (shorts := [leg for leg in legs if _gives_at_filled_cost(leg)]):
                continue
            own = _own_units(entry)
            if own is None or own.rounded or (place in answered_apart and not own.certain):
                continue
            order = _posting_order(_typed_entry(entry))
            for posting in shorts:
                at = posting.meta["lineno"]
                if at not in own.filled:
                    continue
                if (bookings.get(posting.account) or options.get("booking_method")) is Booking.NONE:
                    continue
                leg = own_units.closed_up(_written_line(posting))
                tail = _FILLED_COST_SHORT.format(
                    currency=posting.units.currency, account=posting.account, cost=own_units.about(posting.cost)
                )
                hint, more = _own_first(
                    entry,
                    posting,
                    f"If they are from a lot that {posting.account} held before, record first what brought it in.",
                )
                path = Path(str(entry.meta["filename"]))
                number = order.index(at) + 1
                uncosted.append(
                    UncostedLeg(leg, tail, hint, number, filenames.get(path, path), at, True, False, more=more)
                )
    if uncosted:
        raise UncostedLegRejected(sorted(uncosted, key=lambda item: item.lineno))

    # Each account's postings with no cost, in load order: where the units a
    # sale at cost cannot reduce came from, built on first use (w1/440).
    uncosted_postings: dict[tuple[str, str], list[tuple[Any, Any]]] | None = None

    def _uncosted_origins(entry: Any, message: str) -> list[str]:
        # A sale at cost more than its lots hold, where the account also holds
        # units with no cost basis: name each purchase priced with no cost
        # that added them, and the cost it should have recorded (w1/440).
        nonlocal uncosted_postings
        found = _NOT_ENOUGH_LOTS.search(message)
        if found is None or not isinstance(entry, Transaction):
            return []
        currency = found["currency"]
        if uncosted_postings is None:
            uncosted_postings = {}
            for prior in entries:
                for posting in getattr(prior, "postings", None) or []:
                    if posting.cost is None and isinstance(getattr(posting.units, "number", None), Decimal):
                        key = (posting.account, posting.units.currency)
                        uncosted_postings.setdefault(key, []).append((prior, posting))
        postings: list[Any] = entry.postings
        sellers = [
            posting.account
            for posting in postings
            if posting.cost is not None
            and getattr(posting.units, "currency", None) == currency
            and isinstance(getattr(posting.units, "number", None), Decimal)
            and posting.units.number < 0
        ]
        hints = []
        for account in dict.fromkeys(sellers):
            held = Decimal(0)
            bought = []
            for prior, posting in uncosted_postings.get((account, currency), ()):
                if prior.date > entry.date:
                    break
                if prior is entry:
                    continue
                held += posting.units.number
                if (
                    posting.units.number > 0
                    and posting.price is not None
                    and not (posting.meta or {}).get("__automatic__")
                    and not _proposed_entry(prior, filenames, original_lines)
                ):
                    bought.append(posting)
            if held <= 0:
                continue
            for posting in bought:
                leg, purchase = _uncosted_purchase(posting)
                hints.append(
                    f"The {currency} with no cost basis in {account} comes from {_location(posting, filenames)}, "
                    f"{shlex.quote(leg)}: a price alone recorded those units beside the lot, where a sale at cost "
                    f"cannot reduce them. Rewrite that leg there, then retry. {purchase}"
                )
        return hints

    roots = ledger_roots(options)
    records: list[_ErrorRecord] = []
    # Each record's text as the loader worded it, before any hint joined it,
    # and where its balance recovery hints sit: what a refusal swaps for the
    # ledger's own wording (w1/376).
    worded: list[str] = []
    recovery_spans: dict[int, tuple[int, int]] = {}
    locations: list[tuple[Path, int | None]] = []
    # Each pad hint once: two inactive accounts on one pad are two errors (w5/395).
    pad_hints: set[str] = set()
    # Currencies check_commodity reported before the write (w5/398).
    missing_before: set[str] | None = None
    # The last error told what the rewritten transactions do to it (w1/736).
    judged: int | None = None
    # Finding an including root lexes every sibling ledger's include closure,
    # so it is looked up once, on the first unknown account, not per error.
    root_advice = cache(lambda: _root_advice(ledger, snapshot, file))

    def unread_hint() -> str | None:
        """The ledger bea cannot read that may open the account, named instead of advising `add open` (w1/702)."""
        return root_advice()[1]

    per_file_hinted: set[Path] = set()
    pad_invalid = any(is_invalid_pad_account(error) for error in errors)
    syntax_errors = [error for error in errors if is_syntax_error(error)]

    def _on_appended_line(error: Any) -> bool:
        source = Path((error.source or {}).get("filename", str(candidate)))
        lineno = (error.source or {}).get("lineno")
        return isinstance(lineno, int) and lineno > original_line_counts.get(
            filenames.get(source, source).resolve(), lineno
        )

    def _is_introduced(index: int, error: Any) -> bool:
        # A staged pad's `Unused Pad` is the documented carve-out — the
        # two-step pad-then-balance flow cannot start without it. A staged
        # open's `Unused account` is the other, for the same reason.
        if not allow_errors or index in tolerated:
            return False
        exempt = (stages_pad and "Unused Pad" in getattr(error, "message", "")) or (
            stages_open and is_unused_open(error)
        )
        return not (on_appended[index] and exempt)

    on_appended = [_on_appended_line(error) for error in errors]
    introduced = [_is_introduced(index, error) for index, error in enumerate(errors)]
    # Settled before any hint is worded: an accepted write's warnings describe
    # the ledger as written, never the append as "not written" (w1/691).
    is_refused = bool(errors) and (not allow_errors or bool(syntax_errors) or pad_invalid or any(introduced))
    duplicate_opens = {
        error.entry.account
        for error in errors
        if isinstance(error.entry, Open) and str(getattr(error, "message", "")).startswith("Duplicate open directive")
    }
    conflicting_balances = {
        (error.entry.date, error.entry.account, error.entry.amount.currency)
        for error in errors
        if isinstance(error.entry, Balance)
        and str(getattr(error, "message", "")).startswith("Duplicate balance assertion")
    }

    def _unstaged(error: Any) -> Any:
        # The include walk reads the real files: a file loaded twice is
        # quoted at its staged path, which the walk never reaches (w1/273).
        if not is_unlocated_include(error):
            return error
        unstaged = error.message
        for staged, original in filenames.items():
            unstaged = unstaged.replace(str(staged), str(original))
        return error._replace(message=unstaged)

    shown = [_unstaged(error) for error in errors]
    # Identical include errors are told apart once their paths are the real ones (w1/395).
    occurrences = unlocated_occurrences(shown)
    for index, error in enumerate(shown):
        hints = []
        note: str | None = None
        rebooking = rewrites.UNTOLD
        first_copy = _first_copy(errors[index])
        message = duplicate_message(error, error.message, first_copy[0]) if first_copy is not None else None
        if message is None:
            message = format_error(error, ledger_file=ledger, occurrence=occurrences[index])
        for staged, original in filenames.items():
            message = message.replace(str(staged), str(original))
        worded.append(message)
        metadata = error.source or {}
        source = Path(metadata.get("filename", str(candidate)))
        source = filenames.get(source, source)
        lineno = metadata.get("lineno")
        appended, is_new = on_appended[index], introduced[index]
        unused_open = is_unused_open(error)
        named = lot_costs_at.get(lineno) if appended and lineno is not None and source.resolve() == target else None
        if named is not None:
            message = f"{source}:{lineno}: Posting {named.number}, {named.account}: {named.tail}"
        # Candidate validation invents line numbers past EOF when the append
        # is rejected. Do not send agents to a line that will not exist.
        if appended and (not allow_errors or is_new):
            prefix = f"{source}:{lineno}: "
            if message.startswith(prefix):
                message = "Proposed append (not written): " + message[len(prefix) :]
            else:
                message = f"Proposed append (not written): {message}"
        plugin = _plugin_behind(error, returned_by.get(id(errors[index])))
        trigger: str | None = None
        if plugin is not None and appended:
            if first_copy is not None and (not allow_errors or is_new):
                message += f" {_duplicate_advice(plugin, error, first_copy[1])}"
            elif not allow_errors or is_new:
                trigger = f"The ledger's plugin {plugin} reports this error."
        elif plugin is not None:
            # A backdated entry can make a plugin fail at an existing line.
            # Keep that real location, but identify this write as the trigger
            # only when the error was absent before it (w5/666).
            if existing_plugin_errors is None:
                existing_plugin_errors = _preexisting_errors(
                    errors, _before_errors(), filenames, original_lines, _own_lifecycle_accounts, _written_lines
                )
            if index not in existing_plugin_errors:
                trigger = f"The proposed {_proposed()} (not written) triggers this error from plugin {plugin}."
                if not _unanchored(error):
                    hints.append(trigger)
                    trigger = None
        if _unanchored(error) and (missing := _MISSING_COMMODITY.search(message)):
            # check_commodity reports against no line, so the location test
            # above cannot tell the write's own currency from one the books
            # already lacked; the ledger before the write can (w5/398).
            message = message.removeprefix(f"{metadata.get('filename')}:{lineno}: ")
            if missing_before is None:
                missing_before = {
                    found.group(1)
                    for before in _before_errors()
                    if _unanchored(before) and (found := _MISSING_COMMODITY.search(getattr(before, "message", "")))
                }
            if missing.group(1) not in missing_before:
                message = f"Proposed {_proposed()} (not written): {message}"
            hints.append(
                "Plugin check_commodity requires a commodity directive for every currency the ledger uses. "
                f"Declare it first: {bea_command(snapshot.root if snapshot else file)} add commodity "
                f"--date YYYY-MM-DD --currency {missing.group(1)}, then retry."
            )
        if "unknown account '" in message:
            account = message.split("unknown account '", 1)[1].split("'", 1)[0]
            pool = _accounts_for(not appended)
            suggestion = account_suggestions.get(f"{appended}:{account}")
            if suggestion is None:
                suggestion = unknown_account_is_normalization(account, pool)
                if suggestion is None:
                    matches = difflib.get_close_matches(account, pool, n=3, cutoff=0.6)
                    suggestion = f" Did you mean {', '.join(matches)}?" if matches else ""
                    # An `open` under a root the ledger does not use can never
                    # load, so the remedy is the root, not the directive (w5/154).
                    if (problem := new_account_format_problem(account)) is not None:
                        suggestion += f" {problem}"
                    elif account.split(":", 1)[0] in roots and unread_hint() is None:
                        # Pasted, a bare `bea add open` opened the account in
                        # whatever ledger cwd discovery found (w5/619).
                        suggestion += (
                            f" To create it, use {bea_command(snapshot.root if snapshot else file)} add open "
                            f"--account {shlex.quote(account)} --date YYYY-MM-DD"
                        )
                        # Under `nounused` the plain command is refused: the
                        # open is an error until this very write uses it.
                        if reports_unused_accounts(options):
                            suggestion += (
                                " --allow-errors, then retry; this ledger's nounused plugin reports the open"
                                " until the account is used"
                            )
                        suggestion += "."
                    elif account.split(":", 1)[0] not in roots:
                        suggestion += f" {unknown_root_message(account, roots)}"
                account_suggestions[f"{appended}:{account}"] = suggestion
            message += suggestion
            known, note = root_advice()
            hints.extend(known)
        if (
            "Invalid account name: " in message
            and source != (snapshot.root if snapshot else file)
            and source not in per_file_hinted
        ):
            account = message.split("Invalid account name: ", 1)[1].split()[0].rstrip(".")
            renamed = default_roots_cause(account, roots)
            if renamed:
                per_file_hinted.add(source)
                # Upstream checks names against the options of the file being
                # parsed, so an include reads the default roots (w5/462).
                hints.append(default_roots_hint(source, renamed))
        if "AVERAGE method is not supported" in message:
            if lifecycles is None:
                lifecycles = _lifecycles(entries, original_lines)
            message += _average_booking_suffix(error, options, lifecycles)
        own = None
        if _UNBOOKED.search(message) and (appended or _rewrites() is None):
            # Beancount looked among the lots held before for units the entry brings in, whatever it says it missed. One
            # already in the ledger booked until the write gave its account others (w1/762).
            typed = _typed_at(metadata) if appended else _written_at(metadata)
            own = _own_units(typed, None if appended else "postings") if typed is not None else None
            hints.extend(_own_once(typed, own))
        their_own = own is not None and own.certain
        if (missed := _MISSED.search(message)) is not None:
            hints.extend(_filled_short(getattr(error, "entry", None), missed["currency"]))
        if "No position matches " in message and not their_own:
            origins = _short_origins(getattr(error, "entry", None), message)
            if appended and (repriced := _priced_in_another_currency(error, message)) is not None:
                message, form = repriced
                hints.append(form)
            hints.extend(origins)
        if appended and COST_AND_PRICE_CURRENCIES in message:
            hints.extend(_cost_in_another_currency(metadata))
        if "Not enough lots to reduce " in message and not their_own:
            hints.extend(_uncosted_origins(getattr(error, "entry", None), message))
        if appended and not their_own and ("Ambiguous matches for " in message or "No position matches " in message):
            hints.extend(_ambiguous_sale(getattr(error, "entry", None), message))
        guessed = list(hints)  # from the entry and what its accounts hold, not from what it took before the write
        if (
            "Too many missing numbers for currency group " in message
            and not their_own
            and (appended or _rewrites() is None)
        ):
            hints.extend(_unfilled_sale(metadata) if appended else _lost_lot(metadata))
        if not appended and _UNBOOKED.search(message) and (update := _rewrites()) is not None:
            if (lot_advice := update.advice(metadata)) is not None:
                hints.extend(lot_advice)
                judged = index
        if is_refused and not appended and hints == guessed and _UNBOOKED.search(message):
            rebooking = _rebooked().told(metadata)
            if rebooking != rewrites.UNTOLD:
                hints = list(rebooking.hints)
        if isinstance(error, unheld_lots.UnheldLot):
            hints.append(_no_lot(error.filled, error.typed, error.legs, error.entry).advice)
        if "inactive account '" in message:
            account = message.split("inactive account '", 1)[1].split("'", 1)[0]
            if lifecycles is None:
                lifecycles = _lifecycles(entries, original_lines)
            # A plugin's open or close is not a line anyone can edit (w5/222).
            # Left as is, the remedy is for a written open dated after the entry.
            default_remedy = remedy = "edit that directive"
            moved_close = None
            for entry in lifecycles.get(account, []):
                word, state = ("open", "opened") if isinstance(entry, Open) else ("close", "closed")
                if isinstance(entry, Open) and _proposed_entry(entry, filenames, original_lines):
                    if first_inactive_dates is None:
                        first_inactive_dates, last_inactive_dates = _inactive_bounds(errors)
                    message += (
                        f" The proposed open would open {account} on {entry.date}; date it on or before "
                        f"{first_inactive_dates[account]}."
                    )
                    remedy = "correct the proposed open date"
                    continue
                if isinstance(entry, Close) and _proposed_entry(entry, filenames, original_lines):
                    if last_inactive_dates is None:
                        first_inactive_dates, last_inactive_dates = _inactive_bounds(errors)
                    message += (
                        f" The proposed close would close {account} on {entry.date}; date it on or after "
                        f"{last_inactive_dates[account]}."
                    )
                    remedy = "correct the proposed close date"
                    continue
                if isinstance(entry, Close) and (
                    with_ancestor := _proposed_ancestor_close(entry, lifecycles, filenames, _located_lines())
                ):
                    # close_tree closes a descendant with the proposed close of
                    # its ancestor, so that close's date is the one to move (w1/338).
                    if last_inactive_dates is None:
                        first_inactive_dates, last_inactive_dates = _inactive_bounds(errors)
                    ancestor, closer = with_ancestor
                    message += (
                        f" The proposed close would close {ancestor.account} on {entry.date}, and {closer} "
                        f"closes {account} with it; date that close on or after {last_inactive_dates[account]}."
                    )
                    remedy = "correct the proposed close date"
                    continue
                if isinstance(entry, Close) and (
                    closing_hint := _plugin_close_hint(entry, lifecycles, filenames, _located_lines())
                ):
                    description, remedy = closing_hint
                    message += f" Account {description}."
                    continue
                origin = _plugin_origin(entry, word, filenames, _located_lines())
                if origin is None:
                    message += f" Account {state} {entry.date} at {_location(entry, filenames)}."
                    if isinstance(entry, Close) and error.entry is not None and error.entry.date > entry.date:
                        # The written close is what makes the entry late, so it
                        # is the line to move; `bea init --date` only sets an
                        # opening date and cannot move a close (w1/359).
                        if last_inactive_dates is None:
                            first_inactive_dates, last_inactive_dates = _inactive_bounds(errors)
                        moved_close = (
                            f"move the close at {_location(entry, filenames)} to on or after "
                            f"{last_inactive_dates[account]}"
                        )
                    continue
                message += f" Account {state} {entry.date} by {origin}, not by a line in the ledger"
                remedy = "change the ledger lines that plugin reads"
                message += "."
            # Named for the directive that failed: a note or a pad is no transaction (w5/393).
            # A pad's own padding transaction is the pad the user wrote, and
            # naming both alike keeps them one paragraph (w1/118).
            # A `P` flag alone does not make one: any transaction may carry
            # it, so only the one at a pad's own line is that pad's (w1/283).
            noun = type(error.entry).__name__.lower() if error.entry is not None else "directive"
            if is_padding(error.entry, _pads()):
                noun = "pad"
            discovered = _discovered_document(error.entry)
            if discovered is not None:
                # No directive to edit: the file was auto-discovered, so name
                # it and the option, and offer moving it instead of dating it (w5/765).
                dirs = " ".join(f'"{name}"' for name in options.get("documents") or [])
                through = f'option "documents" {dirs}'.rstrip()
                message += (
                    f" {discovered} is auto-discovered through {through}, so the account must "
                    "be open on the file's date."
                )
                fix = "Move the file out of the documents folder"
            else:
                fix = f"Correct the {noun} date"
            if moved_close is not None:
                message += f" {fix}, or {moved_close}."
            elif remedy == default_remedy:
                message += f" {fix} or {remedy}; for new books use bea init --date YYYY-MM-DD."
            else:
                # `bea init --date` sets only a new ledger's opening date: it
                # cannot move a proposed or plugin-made open or close (w1/405).
                message += f" {fix} or {remedy}."
        if isinstance(error.entry, Close) and error.message.endswith(" is being closed"):
            # Upstream calls the account unopened whether it never was or
            # opens after the close; say which, as every other directive's
            # refusal does (w5/394).
            if lifecycles is None:
                lifecycles = _lifecycles(entries, original_lines)
            opened = next(
                (
                    e
                    for e in lifecycles.get(error.entry.account, [])
                    if isinstance(e, Open) and (appended or not _proposed_entry(e, filenames, original_lines))
                ),
                None,
            )
            if closing_hint := _plugin_close_hint(error.entry, lifecycles, filenames, _located_lines()):
                description, _ = closing_hint
                message = message.removeprefix(f"{metadata.get('filename')}:{lineno}: ")
                message += (
                    f". Account {description}. Open {error.entry.account} on or before {error.entry.date}, "
                    "or open it under another parent."
                )
            elif opened is not None:
                message += (
                    f". Account opened {opened.date} at {_location(opened, filenames)}; "
                    f"date the close on or after {opened.date}."
                )
            else:
                matches = difflib.get_close_matches(error.entry.account, _accounts_for(not appended), n=3, cutoff=0.6)
                if matches:
                    message += f". Did you mean {', '.join(matches)}?"
                note = unread_hint()
                if not (matches or note):
                    message += f". The ledger never opens {error.entry.account}; check the account name."
        if isinstance(error.entry, Transaction) and (invalid := _POSTING_CURRENCY.fullmatch(error.message)):
            if lifecycles is None:
                lifecycles = _lifecycles(entries, original_lines)
            opened = next((e for e in lifecycles.get(invalid["account"], []) if isinstance(e, Open)), None)
            if invalid["account"] in duplicate_opens:
                # Beancount checks postings against the account's last open:
                # the proposed one, so the existing postings fail (w5/488).
                hints.append(f"This follows from the duplicate open of {invalid['account']} above.")
            elif opened is not None and opened.currencies:
                pad_leg = _pad_leg_currency_hint(
                    error.entry,
                    invalid["account"],
                    invalid["currency"],
                    opened,
                    entries,
                    filenames,
                    _located_lines(),
                    pad_from=pad_from,
                )
                if pad_leg is not None:
                    hints.append(pad_leg)
                else:
                    purchases = _purchase_legs(error.entry.postings, options)
                    interpolated = _interpolated_leg_hint(
                        error.entry,
                        invalid["account"],
                        invalid["currency"],
                        opened,
                        operating_defaults=operating_defaults if appended else None,
                        purchases=purchases,
                        held_at_cost=_held_at_cost(error.entry),
                        sale_lots=_sale_lots,
                        expensed=_expensed_once,
                        income=options.get("name_income", "Income"),
                        what=_sold_for(error.entry),
                    )
                    own = _own_units(error.entry) if appended and interpolated else None
                    hints.extend(_own_once(error.entry, own))
                    if own is None or not own.certain:
                        hints.append(
                            interpolated
                            or _currency_widen_hint(invalid["currency"], opened, filenames, _located_lines())
                        )
        if isinstance(error.entry, Open) and error.message.startswith("Duplicate open directive for "):
            if lifecycles is None:
                lifecycles = _lifecycles(entries, original_lines)
            opens = [e for e in lifecycles.get(error.entry.account, []) if isinstance(e, Open)]
            existing = None
            duplicate = None
            for opened in opens:
                path = Path(opened.meta.get("filename", ""))
                original = filenames.get(path, path).resolve()
                line = opened.meta.get("lineno")
                # Beancount blames the later-dated open, which can be the
                # existing one. Only an entry within the original bytes is
                # an open the user can edit (w5/658).
                if isinstance(line, int) and 1 <= line <= original_line_counts.get(original, 0):
                    if existing is None:
                        existing = opened
                elif duplicate is None or opened is error.entry:
                    duplicate = opened
            # With pre-existing duplicates, merge the newly proposed open's
            # currencies, rather than those of another persisted open.
            if duplicate is None:
                duplicate = next((e for e in opens if e is not existing), None)
            if existing is not None and duplicate is not None:
                closed = next(
                    (
                        entry
                        for entry in lifecycles.get(error.entry.account, [])
                        if isinstance(entry, Close) and _within_original(entry, filenames, original_line_counts)
                    ),
                    None,
                )
                hints.append(_duplicate_open_hint(existing, duplicate, filenames, closed))
        if isinstance(error.entry, Close) and error.message.startswith("Duplicate close directive for "):
            if lifecycles is None:
                lifecycles = _lifecycles(entries, original_lines)
            closes = [e for e in lifecycles.get(error.entry.account, []) if isinstance(e, Close)]
            existing_close = None
            duplicate_close = None
            for closed in closes:
                # As with opens, Beancount blames the later-dated close, which
                # can be the existing one (w5/658).
                if _within_original(closed, filenames, original_line_counts):
                    if existing_close is None:
                        existing_close = closed
                elif duplicate_close is None or closed is error.entry:
                    duplicate_close = closed
            if (
                existing_close is not None
                and duplicate_close is not None
                and _proposed_entry(duplicate_close, filenames, original_lines)
            ):
                hints.append(_duplicate_close_hint(existing_close, duplicate_close, filenames))
        if isinstance(error.entry, Commodity) and error.message.startswith("Duplicate commodity directives for "):
            if declarations is None:
                declarations = {}
                for entry in entries:
                    if isinstance(entry, Commodity):
                        declarations.setdefault(entry.currency, []).append(entry)
            declared = declarations.get(error.entry.currency, [])
            # As with opens, Beancount blames the later-dated declaration,
            # which can be the existing one (w5/658).
            existing = next((e for e in declared if _within_original(e, filenames, original_line_counts)), None)
            proposed = next((e for e in declared if _proposed_entry(e, filenames, original_lines)), None)
            if existing is not None and proposed is not None:
                hints.append(_duplicate_commodity_hint(existing, proposed, filenames))
        if isinstance(error, UniquePricesError):
            hints.append(_unique_prices_hint(error.entry, filenames, _located_lines()))
        if is_invalid_pad_account(error):
            # Worded by how the pad arrived: `add balance --pad-from` wrote no
            # pad directive, and the flag is news only to who passed it (w5/395).
            if pad_from and f"'{error.entry.source_account}'" in error.message:
                pad_hint = f"The --pad-from account must be open on the pad date, {error.entry.date}" + (
                    ", even with --allow-errors." if allow_errors else "."
                )
            elif pad_from and (opened_on := _opened_after(error.entry.account, error.entry.date, entries)):
                if pad_date_explicit:
                    # Moving the balance cannot move a pad date the caller
                    # supplied. Change that date too, keeping it before the
                    # assertion (w5/688).
                    pad_hint = (
                        f"The pad date {error.entry.date} is before {error.entry.account} opens ({opened_on}); "
                        f"pass --pad-date {opened_on} or later, with a balance --date later than the pad date."
                    )
                else:
                    # The pad date was derived, the day before the balance;
                    # moving the balance moves both dates (w5/513).
                    pad_hint = (
                        f"{error.entry.account} opens {opened_on}, after the pad date {error.entry.date}: --pad-from "
                        "pads the day before the balance. Date the balance after the open, for example --date "
                        f"{opened_on + datetime.timedelta(days=1)}."
                    )
            elif allow_errors:
                pad_hint = "Pad accounts must be active, even with --allow-errors."
            else:
                pad_hint = f"Pad accounts must be open on the pad date, {error.entry.date}."
            if pad_hint not in pad_hints:
                pad_hints.add(pad_hint)
                hints.append(pad_hint)
        if isinstance(error.entry, Transaction) and "does not balance" in error.message and not their_own:
            residual = interpolate.compute_residual(error.entry.postings)  # type: ignore[no-untyped-call]
            if len(residual.currencies()) > 1:
                redirect = (
                    _operating_default_balance_hint(error.entry, residual, operating_defaults)
                    if appended and operating_defaults
                    else None
                )
                if redirect is not None:
                    hints.append(redirect)
                else:
                    held_with_cost = _held_at_cost(error.entry)
                    # Only a leg taking units away reduces a lot: a bare leg
                    # adding them is a purchase, whose cost the hint names
                    # instead of a sale example (w1/396). A price alone books
                    # a sale as a new uncosted short beside the lot, so the
                    # sale form names the lot and a gains leg (w1/398).
                    sales = [
                        posting
                        for posting in _bare_reductions(error.entry.postings)
                        if posting.units.currency in held_with_cost
                    ]
                    purchases = _purchase_legs(error.entry.postings, options)
                    exchange = (
                        "For a currency exchange, use a price annotation with the actual exchange rate: "
                        "for example, '100 EUR @ 1.08 USD' balances against '-108 USD'."
                    )
                    if sales:
                        hints.append(
                            _expensed(error.entry, sales)
                            or _sale_hint(
                                error.entry,
                                sales,
                                partial(_sale_lots, error.entry),
                                income=options.get("name_income", "Income"),
                                currency=next(iter(options.get("operating_currency") or ()), None),
                                what=_sold_for(error.entry),
                            )
                        )
                        if (action := _corporate_action(error.entry)) is not None:
                            hints.append(action.hint)
                    elif purchases:
                        hints.append(_purchase_hint(purchases, residual))
                        # A first purchase reads exactly like an exchange; more
                        # of a commodity already held at cost does not.
                        if not all(posting.units.currency in held_with_cost for posting in purchases):
                            hints.append(exchange)
                    else:
                        hints.append(exchange)
            else:
                # A split's `{{1000.00 USD}}` over 30 units: dust no tolerance covers (w1/556).
                dust = _total_cost_dust(error.entry, residual, _written_line)
                hints.extend(dust or _rounded(error.entry, residual, metadata))
        if isinstance(error.entry, Document) and "File does not exist" in error.message:
            hints.append(
                f"Relative document paths resolve from {source.parent}, the directory containing {source.name}."
            )
        if unused_open:
            if not appended:
                hints.append(
                    "The account is open but nothing uses it yet, which this ledger's nounused plugin reports."
                    " Add its first transaction."
                )
            elif not allow_errors:
                hints.append(
                    "This ledger's nounused plugin reports an account until something uses it."
                    " Stage the open with --allow-errors, then add the account's first transaction."
                )
            elif not is_new:
                hints.append("Staged: add the account's first transaction to clear this.")
        if "Unused Pad" in message and not (pad_from and appended and pad_invalid):
            # A `--pad-from` pad on a date its account is not open is unused
            # because of that: the hint's "the assertion at line N already
            # holds" cited the proposed append, past the end of the file (w5/513).
            pad_entry = error.entry if isinstance(error.entry, Pad) else None
            # Beancount's "Unused Pad entry" has no full stop; every hint starts with a space.
            message = (
                message.rstrip(".")
                + "."
                + _unused_pad_hint(
                    pad_entry,
                    entries,
                    errors,
                    filenames,
                    appended=appended,
                    staged=not appended or (allow_errors and not is_new),
                    command=bea_command(ledger),
                    into=None if same_file(file, ledger) else os.path.relpath(file, ledger.parent),
                    refused=is_refused,
                    proposed=lambda entry: _proposed_entry(entry, filenames, original_lines),
                    # What stays wrong once this pad is filled, short of what a refusal keeps out.
                    others=any(
                        other != index and not (is_refused and added) for other, added in enumerate(on_appended)
                    ),
                    checks_first=raw_checks_unpadded(options),
                )
            )
        elif isinstance(error.entry, Balance) and "Balance failed" in error.message:
            if not allow_errors and closes_by_location is None:
                closes_by_location = {
                    (entry.account, entry.meta.get("filename"), entry.meta.get("lineno")): entry
                    for entry in entries
                    if isinstance(entry, Close)
                }
            closing = (closes_by_location or {}).get(
                (error.entry.account, error.entry.meta.get("filename"), error.entry.meta.get("lineno"))
            )
            if allow_errors:
                hints.append(
                    "Review this assertion and missing transactions before further writes; it still fails validation."
                )
            elif closing is not None:
                # check_drained can inherit a close_tree close's pseudo-file;
                # the assertion still comes from check_drained (w5/666).
                hints.append(_drained_close_hint(error.entry, closing, error.message, options, entries))
            elif origin := _plugin_origin(error.entry, "balance", filenames, _located_lines()):
                # Nothing at that location is an assertion to edit (w5/222).
                hints.append(
                    f"This assertion is generated by {origin}; it is not a balance written in the ledger. "
                    f"Review the transactions on {error.entry.account} before {error.entry.date}, "
                    "or the ledger line the plugin reads."
                )
            elif (error.entry.date, error.entry.account, error.entry.amount.currency) in conflicting_balances:
                hints.append(
                    f"The {error.entry.date} assertions for {error.entry.account} in "
                    f"{error.entry.amount.currency} disagree. Remove or correct the conflicting assertion; "
                    "an opening adjustment cannot resolve conflicting same-day assertions."
                )
            elif broken := _breaks_held(error.entry, f"{source}:{error.entry.meta.get('lineno')}"):
                if (update := _rewrites()) is not None:
                    hints.extend(update.moving(error.entry))
                    judged = index
                hints.append(broken)
            else:
                start = len(hints)
                hints.extend(
                    _balance_recovery_hints(
                        error.entry,
                        source,
                        snapshot.root if snapshot else file,
                        entries,
                        options,
                        snapshot,
                        source_line_counts,
                        filenames,
                        unread_hint,
                        _opened_by,
                        holdings=holdings,
                    )
                )
                recovery_spans[index] = (start, len(hints))
        if trigger is not None and not (plugin and _names_plugin(plugin, [message, *hints])):
            # Last, for a hint above may name the plugin in its own advice.
            hints.append(trigger)
        kind = getattr(error, "message", str(error))
        if isinstance(error, unheld_lots.UnheldLot):
            kind = unheld_lots.NO_LOT_HELD
        records.append(_ErrorRecord(kind, message, lineno, hints, source, note, rebooking.advice, rebooking.causes))
        locations.append((source, lineno if isinstance(lineno, int) else None))
    # A transaction the write leaves without its lot that Beancount takes, and that explains no error, is said last.
    if judged is not None and (update := _rewrites()) is not None and (rest := update.unsaid()):
        records[judged] = replace(records[judged], note=rest[0])
    messages = _collapse_repeats(records)

    def _on_disk(pairs: dict[int, int]) -> list[_ErrorRecord]:
        # A refusal of errors the ledger already had quotes them as it holds
        # them: read from the proposal, a failing assertion the refused row
        # moved said 95.00 USD where the books hold 100.00 (w1/376). Where
        # the write moves an assertion, a hint labelled as the proposal's
        # says by how much. The other hints stay, except an assertion's
        # recovery advice, which weighed the proposal's balance and is taken
        # again from the books.
        before = _before_errors()
        stood = LedgerHoldings(before_entries, options)
        described = list(records)
        for index, position in pairs.items():
            current, record = before[position], records[index]
            # An include error is already worded from the files on disk, and
            # identical ones pair last to first, so its own wording stands (w1/395).
            if is_unlocated_include(current):
                continue
            text = format_error(current, ledger_file=ledger)
            if text == worded[index] or worded[index] not in record.message:
                continue
            failing = isinstance(current.entry, Balance) and "Balance failed" in current.message
            hints = record.hints
            if index in recovery_spans:
                start, end = recovery_spans[index]
                recovery = []
                if failing:
                    recovery = _balance_recovery_hints(
                        current.entry,
                        record.source,
                        ledger,
                        before_entries,
                        options,
                        snapshot,
                        source_line_counts,
                        filenames,
                        unread_hint,
                        _opened_by,
                        holdings=stood,
                    )
                hints = [*hints[:start], *recovery, *hints[end:]]
            if failing and "Balance failed" in record.kind:
                moved = record.kind.split("': ", 1)[-1]
                hints = [f"With the proposed write (not written), it would read: {moved}.", *hints]
            source = (current.source or {}).get("filename")
            described[index] = replace(
                record,
                kind=getattr(current, "message", str(current)),
                message=record.message.replace(worded[index], text, 1),
                lineno=(current.source or {}).get("lineno"),
                hints=hints,
                source=Path(source) if source else record.source,
            )
        return described

    new_records = [record for record, is_new in zip(records, introduced, strict=True) if is_new]
    if is_refused:
        if not allow_errors and type_errors and not (syntax_errors or pad_invalid):
            if _preexisting_errors(
                type_errors, _before_errors(), filenames, original_lines, _own_lifecycle_accounts, _written_lines
            ):
                described = _on_disk(
                    _preexisting_errors(
                        errors, _before_errors(), filenames, original_lines, _own_lifecycle_accounts, _written_lines
                    )
                )
                raise CandidateRejected(
                    f"The ledger already has {len(_before_errors())} error(s); nothing was written. "
                    "Pass --allow-errors to tolerate existing errors; new errors are still refused.",
                    details=_collapse_repeats(described),
                    locations=locations,
                    records=described,
                    preexisting_only=True,
                )
        # An error on an appended line is the write's own; only books whose
        # every error sits elsewhere are worth a load of the version before.
        if not allow_errors and not any(on_appended):
            pairs = _preexisting_errors(
                errors, _before_errors(), filenames, original_lines, _own_lifecycle_accounts, _written_lines
            )
            if len(pairs) == len(errors):
                # The write adds nothing wrong; the books were already broken,
                # which is the case --allow-errors exists for, unless a syntax
                # error or an inactive pad is among them (w1/282). The repair
                # hints for those errors stand; advice on dating a new
                # assertion does not (w5/396).
                plain = [
                    replace(record, hints=[hint for hint in record.hints if hint != _BALANCE_DATE_HINT])
                    for record in _on_disk(pairs)
                ]
                raise CandidateRejected(
                    _preexisting_headline(errors, len(errors)),
                    details=_collapse_repeats(plain),
                    locations=locations,
                    records=plain,
                    preexisting_only=True,
                )
        rejected = partial(LotCurrencyRejected, lot_costs) if lot_costs else CandidateRejected
        # Beancount calls that ledger valid, so the headline does not call it anything else (w1/735).
        only_unheld = all(record.kind == unheld_lots.NO_LOT_HELD for record in (new_records or records))
        if not allow_errors:
            raise rejected(
                unheld_lots.HEADLINE
                if only_unheld
                else "The change would leave the ledger invalid; nothing was written.",
                details=messages,
                locations=locations,
                records=records,
                every_error=True,
            )
        # A refused `--allow-errors` write names what forced the refusal —
        # the introduced errors, any syntax failure, any invalid pad — and
        # not the pre-existing errors the flag tolerates.
        blocking = [
            index
            for index, (error, is_new) in enumerate(zip(errors, introduced, strict=True))
            if is_new or is_syntax_error(error) or is_invalid_pad_account(error)
        ]
        if new_records and only_unheld:
            message = unheld_lots.HEADLINE
        elif new_records:
            message = f"The change would introduce {len(new_records)} new ledger error(s); nothing was written."
        else:
            # Nothing the write adds is wrong: every blocking error is a syntax
            # error or an inactive pad the flag tolerated as already there, and
            # no flag writes past either (w1/282).
            message = _preexisting_headline([errors[index] for index in blocking], len(tolerated))
        # The errors the flag tolerated travel with the refusal, so a `--json`
        # caller still learns the ledger was already broken (w5/461). Nothing
        # was written, so they are the ledger's as it stands: read from the
        # proposal, an assertion the rejected row would have moved said 92
        # where the books hold 100, or vanished (w5/1058).
        standing = _in_line_order(before_errors or [])
        current = [
            _ErrorRecord(
                getattr(error, "message", str(error)),
                format_error(error, ledger_file=ledger, occurrence=occurrence),
                (error.source or {}).get("lineno"),
                [],
                Path((error.source or {}).get("filename", str(file))),
            )
            for error, occurrence in zip(standing, unlocated_occurrences(standing), strict=True)
        ]
        raise rejected(
            message,
            details=_collapse_repeats([records[index] for index in blocking]),
            locations=[locations[index] for index in blocking],
            records=[records[index] for index in blocking],
            ledger_errors=_collapse_repeats(current),
            preexisting_only=not new_records,
            every_error=True,
        )
    if gains is not None:
        gains.said.extend(_refigured(gains.written))
    noted = [(swap.entry, swap.note) for swap in swaps]
    for entry in entries if appended_costs else ():
        if isinstance(entry, Transaction) and _own(entry) and (own := _own_units(entry, "postings")) is not None:
            noted += [(entry.meta["lineno"], note) for note in own_units.took_others(entry, own, _written_line)]
    messages = [
        *messages,
        *_average_inheritance_warnings(entries, options, filenames, original_lines),
        *_held_back_warnings(options, filenames, original_lines),
        *unheld_lots.stranded_warnings(stranded, entries, options, _own, bea_command(ledger), filenames),
    ]
    if rounded is not None and appended_fills:
        from bea_engine.ledger.rounded_legs import rounded_leg_notes

        for entry in entries:
            if isinstance(entry, Transaction) and _own(entry):
                rounded.extend((entry.meta["lineno"], note) for note in rounded_leg_notes(entry, options))
    if swapped is None:
        return [*messages, *(note for _, note in noted)]
    swapped.extend(noted)
    return messages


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


_MISSING_COMMODITY = re.compile(r"Missing Commodity directive for '([^']+)'")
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


def _proposed_entry(entry: Any, filenames: dict[Path, Path], original_lines: dict[Path, list[bytes]]) -> bool:
    """Whether the entry points into this write's unpersisted append."""
    path = Path(entry.meta.get("filename", ""))
    original = filenames.get(path, path).resolve()
    line = entry.meta.get("lineno")
    return original in original_lines and isinstance(line, int) and line > len(original_lines[original])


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


def _plugin_origin(
    entry: Any, directive_type: str, filenames: dict[Path, Path], located_lines: dict[Path, list[bytes]]
) -> str | None:
    """Name the plugin behind a synthesized entry; None when the ledger declares it.

    A plugin's entry points either at no file (`<beancount.plugins.close_tree>:0`)
    or at a real line that declares something else (`check_drained` stamps its
    balance with the `close` it checks). Neither is a directive to edit. Text
    this write appends is past the original end of file and is never a plugin's.

    The line is read from `located_lines`, each file as the entry's line
    number reads it: the staged copy is gone by now, and a file an update
    rewrites in place no longer holds the original's lines at the same
    numbers (w1/465).
    """
    from bea_engine.ledger.reader import line_declares

    filename = str(entry.meta.get("filename", ""))
    if filename.startswith("<") and filename.endswith(">"):
        return f"plugin {filename[1:-1]}"
    source = filenames.get(Path(filename), Path(filename))
    lines = located_lines.get(source.resolve())
    lineno = entry.meta.get("lineno")
    if lines is None or not isinstance(lineno, int) or not 1 <= lineno <= len(lines):
        return None
    # The reader drops a byte order mark glued to the first line.
    line = lines[lineno - 1].decode("utf-8", errors="replace")
    if line_declares(line.removeprefix("\ufeff") if lineno == 1 else line, entry.date, directive_type):
        return None
    words = lines[lineno - 1].split()
    kind = words[1].decode() if len(words) > 1 and words[1].isalpha() else "line"
    return f"a plugin reading the {kind} at {source}:{lineno}"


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


def _within_original(entry: Any, filenames: dict[Path, Path], original_line_counts: dict[Path, int]) -> bool:
    """Whether the entry sits within the ledger's original bytes, so the user can edit it."""
    path = Path(entry.meta.get("filename", ""))
    original = filenames.get(path, path).resolve()
    line = entry.meta.get("lineno")
    return isinstance(line, int) and 1 <= line <= original_line_counts.get(original, 0)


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


def _purchase_legs(postings: Iterable[Any], options: Mapping[str, Any]) -> list[Any]:
    """Legs that read as a purchase written without its cost (w1/396).

    A purchase adds units of a commodity to an asset account with neither a
    cost nor a price. A foreign-currency expense is not one, and neither is a
    leg in an operating currency, which is cash.
    """
    operating = set(options.get("operating_currency") or ())
    assets = options.get("name_assets", "Assets")
    return [
        posting
        for posting in postings
        if posting.units is not None
        and isinstance(posting.units.number, Decimal)
        and posting.units.number > 0
        and posting.cost is None
        and posting.price is None
        and not (posting.meta or {}).get("__automatic__")
        and posting.units.currency not in operating
        and posting.account.split(":", 1)[0] == assets
    ]


def _purchase_hint(purchases: Sequence[Any], residual: Any, *, currency: str | None = None) -> str:
    """Name the cost a purchase should carry, worked out from the cash when it can be.

    A price alone leaves shares with no cost basis, so a later sale of them
    cannot reduce a lot (w1/396). One purchase against one cash currency gets
    the cash stated divided by its units, when that divides exactly. Anything
    else gets a placeholder: a rounded cost would not balance either. With no
    cash stated, the cost is in `currency` when given (w1/457).
    """
    bought = {posting.units.currency for posting in purchases}
    paid = {
        name: -number
        for name in residual.currencies()
        if name not in bought and (number := residual.get_currency_units(name).number) < 0
    }
    cash = next(iter(paid)) if len(paid) == 1 else (currency if currency and not paid else "CURRENCY")
    legs = [f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency}" for posting in purchases]
    costs = [f"COST {cash}"] * len(legs)
    if len(purchases) == 1 and len(paid) == 1 and len(residual.currencies()) == 2:
        units = purchases[0].units
        per_unit = _exact_quotient(paid[cash], units.number)
        if residual.get_currency_units(units.currency).number == units.number and per_unit is not None:
            costs = [f"{format(per_unit, 'f')} {cash}"]
    return _purchase_form(f"{leg} {{{cost}}}" for leg, cost in zip(legs, costs, strict=True))


def _bare_reductions(postings: Iterable[Any]) -> list[Any]:
    """Legs the user wrote that take units away with neither a cost nor a price (w1/398)."""
    return [
        posting
        for posting in postings
        if posting.units is not None
        and isinstance(posting.units.number, Decimal)
        and posting.units.number < 0
        and posting.cost is None
        and posting.price is None
        and not (posting.meta or {}).get("__automatic__")
    ]


def _open_cost(posting: Any) -> bool:
    """Whether a posting as written gives units up at a cost with no number: `{}`, or a date, label or currency."""
    from beancount.core.number import MISSING
    from beancount.core.position import CostSpec

    cost = posting.cost
    return (
        isinstance(cost, CostSpec)
        and getattr(cost, "number_per", None) is MISSING
        and getattr(cost, "number_total", None) in (None, MISSING)
        and isinstance(number := getattr(posting.units, "number", None), Decimal)
        and number < 0
    )


def _gives_at_filled_cost(posting: Any) -> bool:
    """Whether a booked posting gives units up at a cost that booking took from the others: it matched no lot held."""
    from beancount.core.position import Cost

    return (
        isinstance(posting.cost, Cost)
        and posting.units.number < 0
        and bool((posting.meta or {}).get("__automatic__"))
        and "lineno" in posting.meta
    )


def _empty_cost(posting: Any) -> bool:
    """Whether a posting as written gives units up at `{}`: its cost has no number, currency, date or label."""
    from beancount.core.number import MISSING

    cost = posting.cost
    return _open_cost(posting) and cost.currency is MISSING and cost.date is None and cost.label is None


# The legs a sale takes from its lots, each the units it gives up and the
# lot's cost spec; where the account holds no lot costed in the sale's
# currency, the currencies its lots are costed in instead (w1/458); and
# whether the legs split a sale one lot holds, since a spec with no label
# names that lot only with the labeled lots at its cost and date (w1/463).
SaleLots = tuple[list[tuple[Decimal, str]], list[str], bool]


@dataclass(frozen=True)
class _SaleTerms:
    """A `{}` sale as written: its income root and price, the currency its proceeds are told in and its
    lot must be costed in, and the gains and cash legs it leaves without an amount."""

    income: str
    prices: list[str]
    currency: str | None
    costed_in: str | None
    gains: str | None
    cash: str | None


def _sale_proceeds(
    entry: Any, sales: Sequence[Any], income: str, currency: str | None
) -> tuple[str | None, Decimal | None]:
    """The currency a sale's proceeds come in and, when it is the only one the other legs receive, their total.

    The legs counted are those other than the sales and the gains leg that
    state an amount. Where they receive no one currency, `currency` (the
    operating currency, or None) stands in, with no total (w1/398).
    """
    from beancount.core.convert import get_weight

    sold = {posting.units.currency for posting in sales}
    received: dict[str, Decimal] = {}
    for posting in entry.postings:
        if (
            any(posting is sale for sale in sales)
            or (posting.meta or {}).get("__automatic__")
            or not isinstance(getattr(posting.units, "number", None), Decimal)
            or posting.account.split(":", 1)[0] == income
        ):
            continue
        weight = get_weight(posting)  # type: ignore[no-untyped-call]
        if weight.currency not in sold:
            received[weight.currency] = received.get(weight.currency, Decimal(0)) + weight.number
    paid = [name for name, number in received.items() if number > 0]
    if len(paid) == 1:
        return paid[0], received[paid[0]]
    return currency, None


def _by_lot(hidden: bool) -> str:
    """How a sale no one leg can take from its lots is written, and why (w1/441, w1/463)."""
    why = "no single lot holds the units sold"
    if hidden:
        why = (
            "the lot that holds the units sold has no label and shares its cost and date with a labeled lot, so a leg "
            "naming it alone is ambiguous"
        )
    return f"the lots oldest first, one priced leg each, since {why}"


def _only_costed_in(sale: Any, currencies: Iterable[str]) -> str:
    """That a sale's account holds its commodity at cost in no currency but `currencies` (w1/458)."""
    return f"{sale.account} holds {sale.units.currency} only at a cost in {' or '.join(currencies)}"


def _priced_elsewhere(costed: str, priced_in: str | None, currencies: Iterable[str], what: str = _SALE_OF_HELD) -> str:
    """The advice for a sale priced in `priced_in` whose lots, as `costed` says, are costed in `currencies` (w1/458)."""
    held = " or ".join(currencies)
    return (
        f"For {what}, price it in its lot's currency: {costed}, and Beancount reduces a lot "
        f"only at a price in its cost currency, not at one in {priced_in}. Price the sale in {held}, and the "
        f"{priced_in} proceeds at their {held} rate, with a gains leg to balance."
    )


def _lots_to_sell(lots: Sequence[Any], sold: Decimal, booking: Any) -> tuple[list[tuple[Decimal, str]], bool]:
    """The legs that sell `sold` units from `lots`, oldest first: the units each takes and its lot's cost spec.

    `{}` books against the only lot, the whole holding, or the lot
    FIFO-like booking picks. STRICT booking finds it ambiguous among
    several lots and NONE never accepts it, so those name a held lot, the
    oldest that covers the sale (w1/398). Where none covers it, STRICT
    refuses one lot asked for more than it holds ("Not enough lots"), so
    the sale takes one leg per lot, oldest first, until it is covered
    (w1/441). NONE accepts that one lot and opens a short at its cost and
    date for the excess, so it takes the same legs (w1/472). A sale
    larger than the holding keeps the oldest lot one leg can name: no
    split can cover it. A spec with no label matches every lot at its cost
    and date, labeled or not, so under STRICT an unlabeled lot that shares
    them with a labeled lot is named only with that group, whole, or after
    its labeled lots are sold (w1/463); the flag says one such lot holds the
    whole sale. NONE matches nothing by spec: a leg's cost, date and label
    reduce the one lot they key, so every lot is named alone.
    """
    from beancount.core.data import Booking

    if booking not in (Booking.STRICT, Booking.STRICT_WITH_SIZE, Booking.NONE):
        return [(sold, "{}")], False
    held = sum(lot.units.number for lot in lots)
    if not lots or ((len(lots) == 1 or held == sold) and booking is not Booking.NONE):
        return [(sold, "{}")], False
    # The lots at each cost and date, oldest first, and the unlabeled one
    # among them when they are several: under STRICT its spec matches them
    # all. Inventory merges unlabeled lots of one cost, so there is at most one.
    groups: dict[Any, list[Any]] = {}
    for lot in lots:
        groups.setdefault(lot.cost._replace(label=None), []).append(lot)
    parts = [
        (
            group,
            next((lot for lot in group if not lot.cost.label), None)
            if len(group) > 1 and booking is not Booking.NONE
            else None,
        )
        for group in groups.values()
    ]
    # What one leg can name, and whether it covers the sale: a lot its spec
    # matches alone, or a group whole, which STRICT reduces only entirely.
    named = []
    for group, bare in parts:
        named += [(lot.units.number >= sold, _lot_spec(lot.cost)) for lot in group if lot is not bare]
        if bare is not None:
            named.append((sum(lot.units.number for lot in group) == sold, _lot_spec(bare.cost)))
    covering = next((name for covers, name in named if covers), None)
    if covering is not None or held < sold:
        return [(sold, covering or named[0][1])], False
    # Whether one lot holds the sale, unlabeled beside a labeled lot.
    hidden = any(lot.units.number >= sold for lot in lots)
    legs = []
    for group, bare in parts:
        total = sum(lot.units.number for lot in group)
        if bare is not None and sold >= total:
            legs.append((total, _lot_spec(bare.cost)))
            sold -= total
        else:
            # Labeled lots first: sold whole, they leave the unlabeled lot
            # the only one its spec matches.
            for lot in sorted(group, key=lambda lot: lot is bare):
                taken = min(lot.units.number, sold)
                legs.append((taken, _lot_spec(lot.cost)))
                sold -= taken
                if not sold:
                    break
        if not sold:
            break
    return legs, hidden


def _foreign_price_advice(sale: Any, lots: Sequence[Any], booking: Any, what: str = _SALE_OF_HELD) -> str | None:
    """The advice for a posting as written that only its price's currency keeps from selling its lot (w1/707).

    `-0.1 BTC {} @ 50000.00 EUR` beside `0.5 BTC {30000.00 USD}`: Beancount
    reads the `{}` as a cost in the price's currency, and refuses a cost
    typed in another. `lots` are the positive lots of its commodity the
    account holds, oldest first. None where a price in no other currency
    would sell them: a posting that takes units in, a cost, date or label no
    lot has, or lots that match but hold less than it sells. None too where
    the account holds a lot in the price's currency, which is then the one
    meant, unless the cost typed names another. Where the cost typed, priced
    so, still leaves several lots to pick from, the lot is named, or a
    posting for each.
    """
    from beancount.core.data import Booking

    number, commodity = getattr(sale.units, "number", None), getattr(sale.units, "currency", None)
    priced_in = getattr(sale.price, "currency", None)
    if sale.cost is None or not isinstance(number, Decimal) or number >= 0 or not isinstance(priced_in, str):
        return None
    wanted = _cost_terms(sale.cost, sale.units)
    costed_in = wanted[1]
    held = sorted({lot.cost.currency for lot in lots})
    if priced_in == costed_in or (costed_in is None and priced_in in held):
        return None
    matched: dict[str, list[Any]] = {}
    for lot in lots:
        terms = _cost_terms(lot.cost, lot.units)
        if all(part is None or part == own for part, own in zip(wanted, terms, strict=True)):
            matched.setdefault(lot.cost.currency, []).append(lot)
    covering = {name: own for name, own in sorted(matched.items()) if sum(lot.units.number for lot in own) >= -number}
    if not covering:
        return None
    costed = _only_costed_in(sale, held)
    if priced_in in held:
        costed = f"the {commodity} lot named is at a cost in {' or '.join(covering)}"
    advice = [_priced_elsewhere(costed, priced_in, covering, what)]
    for name, own in covering.items():
        legs, hidden = _lots_to_sell(own, -number, booking)
        # Under NONE, a cost typed in full already names its lot.
        named = booking is Booking.NONE and any(
            _cost_terms(lot.cost, lot.units) == wanted and lot.units.number >= -number for lot in own
        )
        if named or legs == [(-number, "{}")]:
            continue
        forms = [
            shlex.quote(f"{sale.account} {format(-taken, 'f')} {commodity} {spec} @ PRICE {name}")
            for taken, spec in legs
        ]
        if len(forms) > 1:
            advice.append(f"Reduce {_by_lot(hidden)}: {', '.join(forms[:-1])} and {forms[-1]}.")
        elif booking is Booking.NONE:
            advice.append(f"NONE booking reduces a lot only by its cost, date and any label in full: {forms[0]}.")
        else:
            advice.append(f"{len(own)} lots match, so name the one sold: {forms[0]}.")
    return " ".join(advice)


def foreign_price_advice(
    entries: Iterable[Any], options: Mapping[str, Any], sale: Any, date: datetime.date
) -> str | None:
    """`_foreign_price_advice` for a posting not yet written, dated `date` on the loaded ledger `entries` (w1/707)."""
    from beancount.core.data import Open, Transaction
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    account = unicodedata.normalize("NFC", sale.account)
    commodity = getattr(sale.units, "currency", None)
    booking = options.get("booking_method")
    inventory = Inventory()
    for entry in entries:
        if isinstance(entry, Open) and entry.account == account:
            booking = entry.booking or booking
        elif isinstance(entry, Transaction) and entry.date <= date:
            postings: list[Any] = entry.postings
            for held in postings:
                if held.account == account and isinstance(held.cost, Cost) and held.units.currency == commodity:
                    inventory.add_amount(held.units, held.cost)
    return _foreign_price_advice(sale._replace(account=account), _positive_lots(inventory), booking)


def _positive_lots(inventory: Iterable[Any]) -> list[Any]:
    """The lots at cost an inventory holds more than none of, oldest first."""
    lots = [lot for lot in inventory if lot.cost is not None and lot.units.number > 0]
    return sorted(lots, key=lambda lot: lot.cost.date or datetime.date.min)


def _sale_hint(
    entry: Any,
    sales: Sequence[Any],
    lots: Callable[[Any, str | None], SaleLots],
    *,
    income: str,
    currency: str | None = None,
    gains: str | None = None,
    cash: str | None = None,
    prices: Sequence[str] = (),
    beside: Sequence[str] = (),
    what: str = _SALE_OF_HELD,
) -> str:
    """Name the sale form the guides use: the lot, the sale price, and a gains leg with no amount (w1/398).

    A price alone (`-4 HOOL @ 120 USD`) books a new uncosted short beside the
    lot, so the sale reduces nothing and its gain is never booked.
    `lots(sale, currency)` gives each sale its lots, the units it takes from
    each and the lot's cost spec, one leg per lot: strict booking refuses one
    lot asked for more than it holds (w1/441). The currency is the sale's
    price's, or the proceeds', since a lot is reduced only at a price in its
    cost currency; a sale whose account holds no lot costed in it is told to
    price the sale in the lots' currency instead (w1/458). One sale against
    one proceeds currency gets the proceeds stated divided by its units, when
    that divides exactly; anything else gets a placeholder, in `currency`
    when no leg states the proceeds. `gains` is a gains leg already written
    without an amount; `cash` is a leg Beancount filled in, which needs the
    proceeds written so the gains leg can take the rest. `prices` are the
    sales' own prices as written (`@ 120 USD`, `@@ 480 USD`), kept in place of
    any worked out (w1/437). A total cannot be split across legs, so a sale
    split across lots takes it as a unit price when it divides exactly and a
    placeholder otherwise. `beside` are other legs the form writes with the
    sales, as a swap's (w1/703). `what` is what the form is for.
    """
    paid_in, stated = _sale_proceeds(entry, sales, income, currency)
    proceeds = paid_in or "CURRENCY"
    worked = [f"@ PRICE {proceeds}"] * len(sales)
    if len(sales) == 1 and stated is not None:
        per_unit = _exact_quotient(stated, -sales[0].units.number)
        if per_unit is not None:
            worked = [f"@ {format(per_unit, 'f')} {proceeds}"]
    legs = []
    split = False
    hidden = False
    elsewhere = []
    for sale, price in zip(sales, prices or worked, strict=True):
        costed_in = price.split()[-1] if prices else paid_in
        sale_lots, others, shared = lots(sale, costed_in)
        if others:
            elsewhere.append(_priced_elsewhere(_only_costed_in(sale, others), costed_in, others, what))
            continue
        split |= len(sale_lots) > 1
        hidden |= shared
        if len(sale_lots) > 1 and price.startswith("@@ "):
            _, total, priced_in = price.split()
            per_unit = _exact_quotient(Decimal(total), -sale.units.number)
            price = f"@ {'PRICE' if per_unit is None else format(per_unit, 'f')} {priced_in}"
        legs += [
            shlex.quote(f"{sale.account} {format(-taken, 'f')} {sale.units.currency} {lot} {price}")
            for taken, lot in sale_lots
        ]
    if elsewhere:
        return " ".join(elsewhere)
    legs += [shlex.quote(leg) for leg in beside]
    if cash is not None:
        legs.append(shlex.quote(f"{cash} PROCEEDS {proceeds}"))
    legs.append(f"'{gains}' with no amount" if gains else f"an income account such as '{income}:Gains' with no amount")
    remedy = "reduce each lot and price it" if beside and len(sales) > 1 else "reduce the lot and price it"
    if split or hidden:
        remedy = f"reduce {_by_lot(hidden)}"
    return f"For {what}, {remedy}, with a gains leg to balance: {', '.join(legs[:-1])} and {legs[-1]}."


@dataclass(frozen=True)
class _Holding:
    """What an account holds of a commodity when an entry gives some of it up (w1/732)."""

    booking: Any
    lots: list[Any]  # at cost, oldest first
    loose: Decimal  # with no cost, counted only where there are no lots
    currencies: set[str]  # what all the account's lots are costed in, whatever their commodity


@dataclass(frozen=True)
class _SpentLots:
    """The lots that units an expense takes leave, and what those units cost (w1/732)."""

    legs: dict[int, list[tuple[Decimal, str]]]  # by each sale's id, the units it takes from each lot and its cost spec
    cost: Decimal
    currency: str
    costed: list[str]  # every currency the lots are costed in
    hidden: bool  # as `_lots_to_sell` says


def _spent_lots(
    day: datetime.date,
    sales: Sequence[Any],
    holdings: Sequence[_Holding],
    wanted: Iterable[str],
    beside: Collection[str],
    is_cost: Callable[[str, Decimal], bool],
) -> _SpentLots | str | None:
    """The lots `sales` take at their cost, or why their accounts, which hold `holdings` on `day`, cannot give them.

    The lots are costed in the first currency of `wanted` that every account
    has some in, and it is None where they have none in common. They are the
    ones the account's booking takes, or for one sale another lot whose units
    cost what the entry says, as `is_cost` judges. Beancount gives `{}` with
    no price the currency of the entry's other postings, `beside`, or that of
    the account's lots. Unless both are the one wanted, the lots are named in
    full, as they are under AVERAGE booking, which reduces nothing until the
    account's open names another method.
    """
    from beancount.core.data import Booking

    costed = list(dict.fromkeys(lot.cost.currency for holding in holdings for lot in holding.lots))
    shared = [
        name
        for name in costed
        if all(any(lot.cost.currency == name for lot in own.lots) for own in holdings if own.lots)
    ]
    if costed and not shared:
        return None
    currency = next((name for name in (*wanted, *shared) if name in shared), "")
    legs: dict[int, list[tuple[Decimal, str]]] = {}
    cost, hidden = Decimal(0), False
    gone: dict[tuple[str, Any], Decimal] = {}  # what the sales before one take from each lot
    for sale, holding in zip(sales, holdings, strict=True):
        units = -sale.units.number
        lots = [
            lot._replace(units=lot.units._replace(number=left))
            for lot in holding.lots
            if lot.cost.currency == currency
            and (left := lot.units.number - gone.get((sale.account, lot.cost), Decimal(0))) > 0
        ]
        holds = sum((lot.units.number for lot in lots), Decimal(0))
        if holds < units:
            where = f"a cost in {currency}" if len(costed) > 1 else "cost"
            has, fix = (format(holds, "f"), "correct the units") if holds else ("no", "name the account that has them")
            return (
                f"{sale.account} holds {has} {sale.units.currency} at {where} on {day}, not the "
                f"{format(units, 'f')} given up: {fix}, or record the purchase that is missing first."
            )
        named = holding.booking is Booking.AVERAGE or {*beside, *holding.currencies} != {currency}
        booking = Booking.STRICT if named and holding.booking is not Booking.NONE else holding.booking
        found, alone = _lots_to_sell(lots, units, booking)
        if named and found[0][1] == "{}":
            found = [(lot.units, _lot_spec(lot.cost)) for lot in _lots_taken(sale.account, lots, units, booking)]
        costs = {_lot_spec(lot.cost): lot.cost for lot in lots}
        taken = [(number, costs[spec]) for number, spec in found if spec != "{}"]
        if not taken:
            # `{}` takes them as Beancount sorts them, lots of one day in the order they came in.
            picked = sorted(
                lots,
                key=lambda lot: lot.cost.number if booking is Booking.HIFO else lot.cost.date,
                reverse=booking in (Booking.LIFO, Booking.HIFO),
            )
            left = units
            for lot in picked:
                taken.append((min(lot.units.number, left), lot.cost))
                left -= taken[-1][0]
        if len(sales) == 1 and not is_cost(currency, sum(number * lot.number for number, lot in taken)):
            for lot in (lot for lot in lots if lot.units.number >= units):
                if is_cost(currency, units * lot.cost.number):
                    if sum(other.cost._replace(label=lot.cost.label) == lot.cost for other in lots) == 1:
                        found, taken = [(units, _lot_spec(lot.cost))], [(units, lot.cost)]
                        break
        legs[id(sale)] = found
        hidden |= alone
        for number, lot_cost in taken:
            cost += number * lot_cost.number
            gone[sale.account, lot_cost] = gone.get((sale.account, lot_cost), Decimal(0)) + number
    return _SpentLots(legs, cost, currency, costed, hidden)


def _expense_hint(
    entry: Any,
    sales: Sequence[Any],
    holdings: Sequence[_Holding],
    *,
    listed: Callable[[str], Sequence[str]],
    options: Mapping[str, Any],
) -> str | None:
    """The advice for units held at cost that an expense takes, `-20 MUG` beside `Expenses:COGS`, else None (w1/732).

    Goods sold, written off or given away are an expense at what they cost:
    the lot with no price, and the expense with no amount. The sale form made
    the expense what they sold for, and a capital gain of the rest. A fee or a
    purchase paid in tokens or shares is worth their value and does need that
    form, so it comes second. An expense that already states what the units
    cost keeps its amount, and is told the lot alone.

    An expense takes the units when its amount is their cost, when it is the
    posting given no amount, or when the other postings bring in no money
    that no income explains: `475 USD` beside `Expenses:Fees 5 USD` is a sale.
    `sales` are all the postings that give up units at a cost they do not say,
    and `holdings` what each one's account holds.
    `listed(account)` gives the currencies an account's open lists. Units the
    lots do not cover get no form, since Beancount would refuse it.
    """
    from beancount.core.convert import get_weight
    from beancount.core.interpolate import infer_tolerances

    assets, income, expenses = (options.get(f"name_{root.lower()}", root) for root in ("Assets", "Income", "Expenses"))
    blanks: set[str] = set()
    money: dict[str, list[tuple[str, Decimal]]] = {}
    for posting in entry.postings:
        if any(posting is sale for sale in sales):
            continue
        if (posting.meta or {}).get("__automatic__") or not isinstance(getattr(posting.units, "number", None), Decimal):
            blanks.add(posting.account)
            continue
        weight = get_weight(posting)  # type: ignore[no-untyped-call]
        money.setdefault(weight.currency, []).append((posting.account, weight.number))
    unsettled = [name for name, legs in money.items() if sum(number for _, number in legs)]
    if len(unsettled) > 1 or any(sale.units.currency in money for sale in sales):
        return None
    paid_in = unsettled[0] if unsettled else ""
    legs = money.get(paid_in, [])
    spent = [(account, number) for account, number in legs if number > 0 and account.split(":", 1)[0] == expenses]
    blank = next(iter(blanks)) if len(blanks) == 1 else ""
    blank = blank if blank.split(":", 1)[0] == expenses else ""
    if not (blank or spent):
        return None
    left = sum((number for _, number in legs), Decimal(0))
    stated = sum((number for _, number in spent), Decimal(0))
    earned = -sum((number for account, number in legs if account.split(":", 1)[0] == income), Decimal(0))
    unexplained = left - stated  # the money brought in, less the income stated
    unpaid = earned > 0 and unexplained + earned <= 0  # income stated, and no money brought in for it
    takes = bool(blank) or (not blanks and unexplained <= 0 < left and not unpaid)
    tolerance = infer_tolerances(entry.postings, options).get(paid_in, Decimal(0))  # type: ignore[no-untyped-call]
    amounts = [number for _, number in spent]
    if spent and (not earned or unexplained + earned == 0):
        amounts.append(stated)  # Several expenses share the cost; beside both sides of a sale, only `left` is it.
    if spent and takes:
        amounts.append(left)

    def is_cost(currency: str, cost: Decimal) -> bool:
        return currency == paid_in and any(abs(number - cost) <= tolerance for number in amounts)

    def written(forms: Sequence[str]) -> str:
        return f"{', '.join(forms[:-1])} and {forms[-1]}" if len(forms) > 1 else forms[0]

    def other_side(number: Decimal) -> list[str]:
        # The posting the entry leaves out: what the goods sold for, as income or as the money received.
        account, kind = (f"{income}:Sales", "an income") if number < 0 else (f"{assets}:Bank", "an asset")
        return [f"{kind} account such as {shlex.quote(f'{account} {format(number, "f")} {paid_in}')}"] if number else []

    listing = listed(blank or spent[0][0])
    operating = options.get("operating_currency") or ()
    loose = [
        not holding.lots and holding.loose >= -sale.units.number for sale, holding in zip(sales, holdings, strict=True)
    ]
    each = _exact_quotient(left, -sales[0].units.number) if len(sales) == 1 and not blank else None
    price = "PRICE" if each is None else format(each, "f")
    if any(loose):
        if not (takes and all(loose)):
            return None
        price += f" {paid_in or next(iter((*listing, *operating)), 'CURRENCY')}"
        priced = [f"{sale.account} {format(sale.units.number, 'f')} {sale.units.currency} @ {price}" for sale in sales]
        return f"Units held with no cost are given up at a price alone: {written([*map(shlex.quote, priced)])}."
    lots = _spent_lots(entry.date, sales, holdings, [paid_in, *listing, *operating], money, is_cost)
    if lots is None or isinstance(lots, str):
        return lots if takes else None

    at_cost = [
        shlex.quote(f"{sale.account} {format(-units, 'f')} {sale.units.currency} {spec}")
        for sale in sales
        for units, spec in lots.legs[id(sale)]
    ]
    several = any(len(found) > 1 for found in lots.legs.values())
    if is_cost(lots.currency, lots.cost):
        amount = next(number for number in amounts if abs(number - lots.cost) <= tolerance)
        missing = Decimal(0) if blanks or abs(left - lots.cost) <= tolerance else _to_cents(lots.cost - left)
        what = f"{format(-sales[0].units.number, 'f')} {sales[0].units.currency}" if len(sales) == 1 else "those units"
        name = "name each lot, oldest first," if several else "name the lot"
        return (
            f"{format(amount, 'f')} {paid_in} is what {what} cost, so {name} and leave the rest as it is: "
            f"{written([*at_cost, *other_side(missing)])}."
        )
    if not takes:
        return None

    # At what they cost: the expense that takes them is left for Beancount to fill, beside what the entry leaves out.
    account, number = (blank, Decimal(0)) if blank else max(spent, key=lambda leg: (leg[1] == left, leg[1]))
    missing = -unexplained if blank and (unexplained > 0 or unpaid) else Decimal(0)
    beside = left - number + missing
    takes_lots = not listing or lots.currency in listing
    if beside > (lots.cost if paid_in == lots.currency else 0) or (beside and not takes_lots):
        return None
    expense = f"'{account}' with no amount"
    if not takes_lots:
        expense = f"an expense account that takes {lots.currency} in place of '{account}', with no amount"
    cost = "" if blank else f", {format(_to_cents(lots.cost), 'f')} {lots.currency}"
    order = ", one posting for each lot, oldest first" if several else ""
    goods = (
        f"For goods sold, written off or given away, the expense is what they cost{cost}{order}: "
        f"{written([*at_cost, *other_side(missing), expense])}."
    )
    # At their value: the sale form, with what the expense states as what the units fetched.
    priced_in = paid_in if number else lots.currency if takes_lots else listing[0]
    commodities = " and ".join(dict.fromkeys(sale.units.currency for sale in sales))
    what, worth = f"a fee or a purchase paid in {commodities}, at its value", "PROCEEDS"
    if missing < 0:
        what, worth = "a sale of shares held at cost", "FEE"  # Money came in, so the expense is what the sale cost.
    value = _sale_hint(
        entry,
        sales,
        lambda sale, currency: (
            (lots.legs[id(sale)], [], lots.hidden) if currency == lots.currency else ([], sorted(lots.costed), False)
        ),
        income=income,
        prices=[f"@ {price} {priced_in}"] * len(sales),
        beside=[] if number else [f"{account} {worth} {priced_in}"],
        what=what,
    )
    return f"{goods} {value}"


def _interpolated_leg_hint(
    entry: Any,
    account: str,
    currency: str,
    opened: Any,
    *,
    operating_defaults: dict[int, list[str] | None] | None = None,
    purchases: Sequence[Any] = (),
    held_at_cost: set[str] | frozenset[str] = frozenset(),
    sale_lots: Callable[[Any, Any, str | None], SaleLots] | None = None,
    expensed: Callable[[Any, Sequence[Any]], str | None] | None = None,
    income: str = "Income",
    what: str = _SALE_OF_HELD,
) -> str | None:
    """Advice for a leg Beancount filled in, in a currency its account does not take.

    A card charged for a meal priced in EUR is the usual case: the card leg had
    no amount, so the EUR came from the other legs, and widening the card's
    open is the wrong fix. The right one is a price on the leg the user wrote
    (w5/488). When the fill came from a leg whose own currency is an operating
    default, naming that guess beats pricing advice (w5/804). A leg among
    `purchases` is shares bought for cash and is told to record its cost; the
    price stays as the alternative only while its commodity is not already in
    `held_at_cost` (w1/396). A bare leg taking away units of a commodity in
    `held_at_cost` is a sale, told to reduce the lots `sale_lots(entry, leg,
    currency)` names, priced, with a gains leg under `income`; a price alone
    would leave the lot whole (w1/398). Where an expense takes those units,
    `expensed(entry, legs)` words them at their cost first (w1/732).
    """
    from beancount.core.convert import get_weight
    from beancount.utils.misc_utils import escape_string

    legs = [p for p in entry.postings if p.account == account and p.units is not None and p.units.currency == currency]
    if not legs or not all((p.meta or {}).get("__automatic__") for p in legs):
        return None
    if len(opened.currencies) == 1 and operating_defaults:
        carriers = [
            (number, posting)
            for number, posting in enumerate(entry.postings, start=1)
            if all(posting is not own for own in legs)
            and posting.units is not None
            and posting.units.currency == currency
            and isinstance(posting.units.number, Decimal)
        ]
        if len(carriers) == 1 and carriers[0][0] in operating_defaults:
            number, source = carriers[0]
            allowed = operating_defaults[number]
            target = opened.currencies[0]
            if source.cost is None and source.price is None and (allowed is None or target in allowed):
                bare = f"{source.account} {format(source.units.number, 'f')}"
                read = f"{format(source.units.number, 'f')} {currency}"
                return (
                    f"{account} was given no amount, so Beancount filled in {currency} from the other legs. "
                    f"That {currency} came from '{bare}', read as {read} "
                    f"(the operating currency). If that posting was meant in {target}, "
                    f"write '{bare} {target}' instead."
                )
    target = opened.currencies[0] if len(opened.currencies) == 1 else "CURRENCY"
    prefix = (
        f"{account} was given no amount, so Beancount filled in {currency} from the other legs. If it was charged "
        f"in {target}, "
    )
    remedies = []
    sales = []
    for posting in entry.postings:
        if (
            (posting.meta or {}).get("__automatic__")
            or posting.units is None
            or not isinstance(posting.units.number, Decimal)
        ):
            continue
        weight = get_weight(posting)  # type: ignore[no-untyped-call]
        if weight.currency != currency:
            continue
        leg = f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency}"
        if posting.cost is not None:
            keep_lot = (
                f"keep the recorded {posting.cost.currency} cost of an existing {posting.account} lot "
                f"and use explicit settlement and FX postings for the {target} cash movement"
            )
            if posting.units.number < 0:
                remedies.append(keep_lot)
                continue
            details = [f"COST {target}"]
            if posting.cost.date:
                details.append(posting.cost.date.isoformat())
            if posting.cost.label:
                label = escape_string(posting.cost.label)  # type: ignore[no-untyped-call]
                details.append(f'"{label}"')
            example = shlex.quote(f"{leg} {{{', '.join(details)}}}")
            remedies.append(
                f"for a new lot, record the cost in {target} at the actual per-unit cost: {example}; {keep_lot}"
            )
        elif any(posting is bought for bought in purchases):
            remedies.append(f"for a purchase, record the cost per unit: {shlex.quote(f'{leg} {{COST {target}}}')}")
            if posting.units.currency not in held_at_cost:
                example = shlex.quote(f"{leg} @ RATE {target}")
                remedies.append(
                    f"for a currency exchange, price the {posting.units.currency} leg at the rate paid: {example}"
                )
        elif posting.units.number < 0 and posting.price is None and posting.units.currency in held_at_cost:
            sales.append(posting)
        elif posting.price is not None and posting.units.currency == target:
            # Re-pricing a leg already in the target cannot help: its price is
            # what moved the weight out of the target (w1/276).
            priced_in = posting.price.currency
            example = shlex.quote(f"{posting.account} NUMBER {priced_in} @ RATE {target}")
            remedies.append(
                f"{_drop_price([leg], priced_in, target)}; if the amount was in {priced_in}, write {example}"
            )
        else:
            example = shlex.quote(f"{leg} @ RATE {target}")
            remedies.append(f"price the {posting.units.currency} leg at the rate paid: {example}")
    if sales:
        # The leg Beancount filled is the gains leg when it is income, and
        # otherwise the cash, which needs the proceeds written.
        own_income = account.split(":", 1)[0] == income
        sale = (expensed and expensed(entry, sales)) or _sale_hint(
            entry,
            sales,
            partial(sale_lots, entry) if sale_lots else lambda sale, _: ([(-sale.units.number, "{}")], [], False),
            income=income,
            currency=None if target == "CURRENCY" else target,
            gains=account if own_income else None,
            cash=None if own_income else account,
            what=what,
        )
        if not remedies:
            return f"{account} was given no amount, so Beancount filled in {currency} from the other legs. {sale}"
        return prefix + "; ".join(remedies) + ". " + sale
    return prefix + ("; ".join(remedies) + "." if remedies else f"review the other legs' prices and costs in {target}.")


def _lifecycles(entries: list[Any], sources: Iterable[Path] = ()) -> dict[str, list[Any]]:
    """Account lifecycles, retaining written parent closes close_tree removes."""
    from beancount.core.data import Close, Open

    from bea_engine.ledger.reader import _spelled_entries

    lifecycles: dict[str, list[Any]] = {}
    generated_close = False
    for entry in entries:
        if isinstance(entry, Open | Close):
            lifecycles.setdefault(entry.account, []).append(entry)
            generated_close |= isinstance(entry, Close) and str(entry.meta.get("filename", "")).startswith("<")
    if generated_close:
        # close_tree drops a parent's close when the parent itself was never
        # opened. Recover that real remedy from the plugin-free source parse,
        # once for the whole load rather than once per error/import row.
        for source in sources:
            for entry in _spelled_entries(str(source)).values():
                if isinstance(entry, Close):
                    entry = entry._replace(account=unicodedata.normalize("NFC", entry.account))
                    group = lifecycles.setdefault(entry.account, [])
                    if not any(isinstance(other, Close) and other.date == entry.date for other in group):
                        group.append(entry._replace(meta={**entry.meta, "filename": str(source)}))
    return lifecycles


def _location(entry: Any, filenames: dict[Path, Path]) -> str:
    """An entry's `file:line`, naming the real file rather than its staged copy."""
    filename = str(entry.meta.get("filename", ""))
    for staged, original in filenames.items():
        filename = filename.replace(str(staged), str(original))
    return f"{filename}:{entry.meta.get('lineno')}"


def _posting_order(entry: Any) -> list[int]:
    """The lines of a transaction's postings as written. Booking may regroup them by currency."""
    return sorted({at for leg in entry.postings if isinstance(at := (leg.meta or {}).get("lineno"), int)})


def _meta_location(entry: Any) -> tuple[Any, Any]:
    """An entry's `(filename, lineno)` as loaded: a padding transaction carries its pad's."""
    meta = entry.meta or {}
    return meta.get("filename"), meta.get("lineno")


def _error_key(error: Any, filenames: dict[Path, Path]) -> tuple[str, int | None, str]:
    """Identity of one loader error across the before/after loads of a write.

    The raw message, not the augmented display text: hints like close account
    matches depend on the entry set, which is what the write changes. Staged
    paths map back to the files they stand in for so both loads key alike.

    Balance failures key by assertion rather than by amount: an append to the
    asserted account moves the accumulated total, so the same still-failing
    assertion would otherwise read as a new error and block every import into
    a book mid-reconciliation. The warning text still shows the new amounts.
    """
    from beancount.core.data import Balance

    metadata = error.source or {}
    source = Path(metadata.get("filename", ""))
    try:
        name = str(filenames.get(source, source).resolve())
    except OSError:
        name = str(filenames.get(source, source))
    entry = getattr(error, "entry", None)
    if isinstance(entry, Balance) and str(getattr(error, "message", "")).startswith("Balance failed"):
        message = f"Balance failed for {entry.account} on {entry.date}"
    else:
        message = getattr(error, "message", str(error))
        # Some messages embed a path (a posting's repr with its `meta`, a
        # duplicate include); the after-load reads staged copies, so map those
        # back too or every such pre-existing error reads as new.
        for staged, original in filenames.items():
            message = message.replace(str(staged), str(original))
    return (name, metadata.get("lineno"), message)


def _preexisting_errors(
    after: list[Any],
    before: list[Any],
    filenames: dict[Path, Path],
    original_lines: dict[Path, list[bytes]],
    own_accounts: Callable[[], set[str]] | None = None,
    written: Callable[[], dict[Path, list[bytes]]] | None = None,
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
    rewrites, so an anchor stands only while its directive reads in `written`
    — the changed files as they would stand — as it did: moving a leg off a
    closed account onto a typo traded one invalid reference for another on
    the same line, and the typo was written as the old error (w1/446). Errors
    on appended lines or without a line have no such anchor; they match what
    is still left by the looser identity of an account-level plugin error the
    append moved (w5/153).
    """

    def anchor(error: Any, key: tuple[str, int | None, str]) -> tuple[str, int, str] | None:
        name, lineno = key[0], key[1]
        lines = original_lines.get(Path(name), [])
        if _unanchored(error) or not isinstance(lineno, int) or lineno > len(lines):
            return None
        # Upstream reports some failures at a posting and others at the
        # transaction, so anchor both to the directive's first line.
        while lineno > 1 and lines[lineno - 1][:1] in (b" ", b"\t"):
            lineno -= 1
        return (name, lineno, _error_kind(error))

    remaining: dict[tuple[str, int | None, str], list[tuple[int, tuple[str, int, str] | None, tuple[str, str]]]] = {}
    for position, error in enumerate(before):
        key = _error_key(error, {})
        remaining.setdefault(key, []).append((position, anchor(error, key), _moved_error_key(error)))
    matched: dict[int, int] = {}
    unmatched: list[tuple[int, tuple[str, int, str]]] = []
    unanchored: list[tuple[int, tuple[str, str]]] = []
    own: set[str] | None = None
    for index, error in enumerate(after):
        message = getattr(error, "message", "")
        if own_accounts is not None and "inactive account '" in message:
            if own is None:
                own = own_accounts()
            named = message.split("inactive account '", 1)[1].split("'", 1)[0]
            if named in own:
                # The write opens or closes this account, so the failure is
                # its own dating, not a pre-existing error reworded (w5/772).
                continue
        key = _error_key(error, filenames)
        if remaining.get(key):
            matched[index] = remaining[key].pop()[0]
        elif (anchored := anchor(error, key)) is not None:
            unmatched.append((index, anchored))
        else:
            unanchored.append((index, _moved_error_key(error)))
    left = [entry for entries in remaining.values() for entry in entries]
    anchors: dict[tuple[str, int, str], list[int]] = {}
    for position, anchored, _ in left:
        if anchored is not None:
            anchors.setdefault(anchored, []).append(position)

    def unchanged(anchored: tuple[str, int, str]) -> bool:
        name, lineno = Path(anchored[0]), anchored[1]
        rewritten = written().get(name) if written is not None else None
        return rewritten is None or _directive_text(rewritten, lineno) == _directive_text(
            original_lines.get(name, []), lineno
        )

    for index, anchored in unmatched:
        if anchors.get(anchored) and unchanged(anchored):
            matched[index] = anchors[anchored].pop()
    # Only a before-error no anchored after-error spent can have moved.
    unspent = {position for positions in anchors.values() for position in positions}
    moved: dict[tuple[str, str], list[int]] = {}
    for position, anchored, moved_key in left:
        if anchored is None or position in unspent:
            moved.setdefault(moved_key, []).append(position)
    for index, moved_key in unanchored:
        if moved.get(moved_key):
            matched[index] = moved[moved_key].pop()
    return matched


def _directive_text(lines: list[bytes], lineno: int) -> list[bytes]:
    """The directive on 1-based `lineno` with its indented lines, its first line read without a byte-order mark.

    A batch update judges its rows on copies without the mark, and leaving
    it off edits no directive.
    """
    end = lineno
    while end < len(lines) and lines[end][:1] in (b" ", b"\t"):
        end += 1
    text = lines[lineno - 1 : end]
    if lineno == 1 and text:
        text[0] = text[0].removeprefix(b"\xef\xbb\xbf")
    return text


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


def destination_indent(lines: list[str], postings: set[int]) -> str:
    """Posting indentation observed in the existing entries; two spaces when there are none.

    Only the posting lines vote. Posting metadata is nested at twice the
    indent, so counting every indented line let two metadata lines outvote the
    postings they sit under and doubled the indent of the next entry (w5/231).
    A tab is not a style to follow: `bea format` rewrites it as two spaces.

    Amount columns are not measured here: `appended_content` hands the whole
    draft to bean-format's aligner and keeps its rendering of the new lines.
    """
    indents: Counter[str] = Counter()
    for index in sorted(postings):
        indent = lines[index][: len(lines[index]) - len(lines[index].lstrip(" \t"))]
        if "\t" not in indent:
            indents[indent] += 1
    return indents.most_common(1)[0][0] if indents else "  "


def _lines(text: str) -> list[str]:
    """Lines as the lexer counts them: split on `\n` alone, any `\r` folded in first.

    `str.splitlines` also breaks on U+2028, U+2029 and friends, which inside
    a string turned one written line into two (w1/136).
    """
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    return lines[:-1] if lines[-1] == "" else lines


def _indent_width(line: str) -> int:
    """Columns of leading whitespace, a tab counting as a tab stop."""
    return len(line.expandtabs()) - len(line.expandtabs().lstrip())


def _indent_block(texts: list[str], indent: str) -> list[str]:
    """Re-indent appended entries to the destination's style without touching it.

    Posting lines keep a two-space gap before their amount; `appended_content`
    aligns the amounts afterwards with the code `bea format` runs. A line that
    continues a multi-line string is string content and stays verbatim. A line
    indented deeper than the entry's shallowest indented line — posting
    metadata, which the printer nests under its posting — keeps that nesting
    at twice the destination indent, so it still reads as the posting's.
    """
    from bea_engine.ledger.formatting import string_continuation_lines

    rendered = []
    for text in texts:
        block = text.rstrip()
        verbatim = string_continuation_lines(block)
        source = _lines(block)
        depths = [
            _indent_width(line)
            for index, line in enumerate(source)
            if index > 0 and index not in verbatim and line.strip() and line[0].isspace()
        ]
        base = min(depths, default=0)
        lines = []
        for index, line in enumerate(source):
            match = None if index == 0 else re.match(r"^\s*(\S+)(  +)(\S.*)$", line)
            if index in verbatim:
                lines.append(line)
            elif match and ":" in match.group(1) and not match.group(1).endswith(":"):
                lines.append(f"{indent}{match.group(1)}  {match.group(3)}")
            elif index == 0 or not line.strip() or not line[0].isspace():
                # A continuation at column zero is content (a wrapped note
                # comment), not structure: only re-indent indented lines.
                lines.append(line)
            else:
                nested = indent * 2 if _indent_width(line) > base else indent
                lines.append(f"{nested}{line.strip()}")
        rendered.append("\n".join(lines))
    return rendered


def appended_spans(original: bytes, texts: list[str]) -> list[tuple[int, int]]:
    """The first and last line, 1-based, each of `texts` occupies in `appended_content(original, texts)`.

    Each entry follows a blank line, and the aligner keeps the line count.
    """
    line = len(_lines(original.decode("utf-8", errors="replace")))
    spans = []
    for text in texts:
        count = len(_lines(text.rstrip())) or 1
        spans.append((line + 2, line + 1 + count))
        line += 1 + count
    return spans


def appended_content(original: bytes, texts: list[str]) -> str:
    """The destination with `texts` appended, the new lines aligned as `bea format` would leave them.

    Existing bytes stay verbatim. The whole draft goes through bean-format's
    aligner and only its rendering of the appended lines is kept, so a
    formatted file is still formatted after an append, and `bea format` can
    never touch a line written here: when a new line is wider than any before
    it, the older lines are what a later format realigns.

    New lines use the file's dominant ending, so a CRLF ledger stays CRLF
    throughout instead of mixing; a missing final newline is repaired as part
    of the same write rather than gluing the first appended line to the last
    existing one.
    """
    if not texts:
        return original.decode("utf-8")
    text = original.decode("utf-8")
    if text == "\ufeff":
        # A file holding only a byte-order mark is empty: the mark read as an
        # unterminated line, and its first entry got two leading newlines (w5/843).
        return text + appended_content(b"", texts)
    ending = _dominant_ending(original)
    from bea_engine.ledger.formatting import align_protected, posting_lines

    # The lexer and the aligner both read universal newlines.
    existing = text.replace("\r\n", "\n").replace("\r", "\n")
    postings = posting_lines(existing)
    indent = destination_indent(existing.split("\n"), postings)
    blocks = _indent_block(texts, indent)
    # Terminate the last line first: otherwise the separator's newline only
    # ends it, and the first entry lands with no blank line before it (w1/100).
    # A lone EOF carriage return is content, not a completed newline.
    terminated = text if not text or text.endswith("\n") else text + "\n"
    draft = terminated + "".join("\n" + block + "\n" for block in blocks)
    kept = len(_lines(text))
    tail = _lines(draft)[kept:]
    try:
        # The aligner emits one line per input line, so the appended lines are
        # the tail of its output. Line endings are normalised first because its
        # own whitespace-only safety check cannot account for a carriage return,
        # and string content is kept out of its reach (w1/136). Existing
        # postings are aligned from the indent `bea format` would give them:
        # upstream settles on the most frequent indent length, and a tab is
        # one character, so tab-indented entries pulled the new one to a
        # single space.
        aligning = draft.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        for index in postings:
            aligning[index] = indent + aligning[index].lstrip(" \t")
        aligned = align_protected("\n".join(aligning))
        tail = _lines(aligned)[kept:]
    except AssertionError:
        pass  # The aligner refused the text; alignment is cosmetic, the append is not.
    head = text if text.endswith("\n") or not text else text + ending
    return head + ending.join(tail) + ending


def appended_lines(original: bytes, texts: list[str]) -> str:
    """Only the lines `appended_content` adds, LF-terminated: what a write preview shows.

    The aligner rewrites indentation and spacing, so text a caller proposed is
    not the text that lands; a confirmation built from the proposal showed tab
    indentation as `\\x09` and then wrote aligned spaces (w5/374).
    """
    head = original.decode("utf-8")
    added = appended_content(original, texts)[len(head) :]
    return added.replace("\r\n", "\n").strip("\n") + "\n"


def _dominant_ending(content: bytes) -> str:
    """The line ending new lines should use: CRLF only when CRLF lines win.

    A tie or no newlines at all answers LF, the default for new ledgers; a
    mixed file keeps its existing bytes verbatim either way — only the
    appended lines follow the dominant ending.
    """
    crlf = content.count(b"\r\n")
    return "\r\n" if crlf > content.count(b"\n") - crlf else "\n"


def decoded_append(target: Path, original: bytes, texts: list[str]) -> str:
    """The append candidate, or a decode failure naming path, offset, and encoding.

    A ledger that is not UTF-8 cannot take an append, and the raw codec error
    names none of what the caller needs to fix it: the import preview died
    with a bare `UnicodeDecodeError` (w5/441). The ledger itself is left
    untouched either way: this runs before any candidate is written. UTF-16
    without a byte-order mark decodes when its text is ASCII, and its lexer
    errors were reported as the ledger's own syntax errors (w1/420).
    """
    from bea_engine.ledger.text import decode_error_message, wide_encoding

    if wide_encoding(original) is not None:
        raise LedgerError(decode_error_message(target, None, original))
    try:
        return appended_content(original, texts)
    except UnicodeDecodeError as exc:
        raise LedgerError(decode_error_message(target, exc)) from exc


def _appended_or_report(target: Path, original: bytes, texts: list[str]) -> str:
    """The append candidate, refusing invalid UTF-8, original lexer errors or an open push."""
    content = decoded_append(target, original, texts)
    _refuse_unsafe_append_context(target, original)
    return content


def new_include_seed(snapshot: LedgerSnapshot, target: Path) -> bytes:
    """The root's `name_*` option lines, for an include this write is about to create; else nothing.

    Beancount applies these options per file while parsing, so a new glob
    member started without them read the default roots, and every entry naming
    a renamed root was refused as an invalid account (w5/462).
    """
    if snapshot.stats.get(target.resolve(), os.stat_result((0,) * 10)) is not None:
        return b""
    text = snapshot.contents.get(snapshot.root, b"").decode("utf-8", errors="replace")
    lines = (f'option "{key}" "{name}"' for key, name in root_name_options(text).items())
    return "".join(f"{line}\n" for line in lines).encode()


def open_pushes(text: str, *, builder: LexBuilder | None = None) -> list[tuple[int, str]]:
    """The `pushtag`/`pushmeta` directives still open at the end of `text`, as (line, directive)."""
    from beancount.parser import lexer

    open_: dict[tuple[str, str], list[int]] = {}
    pending: str | None = None
    text = unicodedata.normalize("NFC", text.removeprefix("\ufeff"))
    for kind, line, _, value in lexer.lex_iter_string(text, builder=builder):  # type: ignore[no-untyped-call]
        if pending is not None and kind in {"TAG", "KEY"}:
            key = ("tag" if kind == "TAG" else "meta", str(value))
            if pending.startswith("PUSH"):
                open_.setdefault(key, []).append(line)
            elif open_.get(key):
                open_[key].pop()
        pending = kind if kind in {"PUSHTAG", "POPTAG", "PUSHMETA", "POPMETA"} else None
    return sorted(
        (line, f"pushtag #{name}" if kind == "tag" else f"pushmeta {name}:")
        for (kind, name), lines in open_.items()
        for line in lines
    )


def _refuse_unsafe_append_context(target: Path, original: bytes) -> None:
    """Refuse original lexer errors or a `pushtag`/`pushmeta` the file never closes.

    An appended quote can close an original unterminated string, shifting its
    lexer error into the proposed entry (w5/711). An open push silently gives
    the entry tags or metadata nobody asked for (w5/464). Neither is safe even
    under `--allow-errors`; scan the original without parsing or loading it.
    """
    from beancount.parser import lexer

    builder = lexer.LexBuilder()
    pushes = open_pushes(original.decode("utf-8"), builder=builder)
    if builder.errors:
        details = [f"{target}:{error.source.get('lineno', 0)}: {error.message}" for error in builder.errors]
        raise preexisting_refusal(builder.errors, details)
    if not pushes:
        return
    named = ", ".join(f"`{directive}` at line {line}" for line, directive in pushes)
    raise UsageError(
        f"{target} ends inside {named}, so an entry appended there would silently inherit it. "
        "Nothing was written. Close it first (`poptag #tag` or `popmeta key:`), or write to another file."
    )


#: Lexer kinds of the lines that configure a ledger rather than record into it.
CONFIG_TOKENS = frozenset({"INCLUDE", "PLUGIN", "OPTION", "PUSHTAG", "POPTAG", "PUSHMETA", "POPMETA"})


def require_one_entry_each(texts: list[str]) -> None:
    """Refuse a rendered directive that reads back as anything but one directive.

    Every writer renders one requested directive per text. A field that slipped
    a line break or a second token past its own validation would print as
    extra directives — or an option, include or plugin — that a whole-ledger
    check happily accepts, since the injected text is itself valid. Reading
    each text back on its own is the last line of defence: it costs one parse
    per directive and never consults the ledger.
    """
    for number, text in enumerate(texts, start=1):
        problem = one_entry_problem(text)
        if problem is not None:
            raise UsageError(f"Directive {number} of {len(texts)} {problem} Nothing was written.")


def one_entry_problem(text: str) -> str | None:
    """Why a rendered directive would not read back as exactly one, or None when it would.

    A predicate phrase, for a caller that can name the directive itself: bulk
    rows ask per row, so one unreadable row is rejected as that row instead of
    refusing the batch with a usage error no `--partial` can recover (w5/184).
    """
    from beancount.parser import lexer, parser

    from bea_engine.ledger.text import without_root_name_errors

    entries, errors, _ = parser.parse_string(text)
    kinds = {kind for kind, *_ in lexer.lex_iter_string(text)}  # type: ignore[no-untyped-call]
    if len(entries) == 1 and not kinds & CONFIG_TOKENS:
        return None
    # The parser's own reason names the offending token; a renamed root is
    # never it, since that leaves the directive intact.
    reasons = [error.message for error in without_root_name_errors(errors)]
    return (
        f"would be written as {len(entries)} directive(s)"
        f"{' plus ledger configuration' if kinds & CONFIG_TOKENS else ''}; a field holds a line break "
        f"or a value that is not one token{f' (Beancount: {reasons[0]})' if reasons else ''}."
    )


def validate_append(
    file: Path,
    texts: list[str],
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: LedgerSnapshot | None = None,
    one_entry_each: bool = True,
    stages_pad: bool = False,
    inspect: Inspect | None = None,
    swapped: list[tuple[int, str]] | None = None,
    gains: Gains | None = None,
) -> list[str]:
    """Validate the append without writing; returns the errors `allow_errors` tolerated.

    Each text is one requested directive unless `one_entry_each` is off, which
    only raw directive text (`bea-engine append`) does: it counts its own.
    `stages_pad` is the staged-pad carve-out, and only `add pad` passes it: a
    pad-only batch from anywhere else — an import, a raw append — introduced
    its unused pad like any other error (w5/798). `swapped` and `gains` are
    `validate_candidate`'s.
    """
    if one_entry_each:
        require_one_entry_each(texts)
    snapshot = snapshot or LedgerSnapshot.capture(file)
    target = destination(file, into)
    original = snapshot.require_target(target, into=into)
    seeded = new_include_seed(snapshot, target) + original
    with candidate_file(target, _appended_or_report(target, seeded, texts)) as candidate:
        warnings = validate_candidate(
            candidate,
            target,
            allow_errors=allow_errors,
            snapshot=snapshot,
            stages_pad=stages_pad,
            stages_open=_only_opens(texts),
            inspect=inspect,
            appended_costs=_holds_cost(texts),
            appended_prices=_holds_price(texts),
            appended_fills=_leaves_amount(texts),
            appended_moves=_moves_units(texts),
            swapped=swapped,
            row_at=_row_finder(seeded, texts) if texts else None,
            raw_text=not one_entry_each,
            gains=gains,
        )
    snapshot.verify()
    return warnings + _unread_open_notes(texts, snapshot) + respelled_account_notes(texts, snapshot)


_OPEN_TEXT = re.compile(r"\s*\d{4}[-/]\d+[-/]\d+\s*open\b")


def _holds_cost(texts: list[str]) -> bool:
    """Whether appended text may book a cost: only a `{` opens one."""
    return any("{" in text for text in texts)


def _holds_price(texts: list[str]) -> bool:
    """Whether appended text may price a leg: only an `@` writes a price."""
    return any("@" in text for text in texts)


# An indented line whose first token (after a flag) holds a colon, and what
# follows it up to a comment: a posting's account and amount, or a metadata
# line, which only costs the check a walk.
_POSTING_REST = re.compile(r"^[ \t]+(?:[!&#?%*A-Z][ \t]+)?\S*:\S*(?P<rest>[^;\n]*)", re.MULTILINE)


def _leaves_amount(texts: list[str]) -> bool:
    """Whether appended text may leave a posting's amount for Beancount to fill: no number after its account."""
    return any(
        not any(char.isdigit() for char in found["rest"]) for text in texts for found in _POSTING_REST.finditer(text)
    )


def _moves_units(texts: list[str]) -> bool:
    """Whether appended text may move units with neither a cost nor a price: a `-` or no amount after an account.

    Beside a price, any amount may: units bought by a leg quoted in them (w1/706).
    """
    return any(
        "{" not in rest and "@" not in rest and ("-" in rest or "@" in text or not any(char.isdigit() for char in rest))
        for text in texts
        for rest in (found["rest"] for found in _POSTING_REST.finditer(text))
    )


def _only_opens(texts: list[str]) -> bool:
    """Whether a request appends opens and nothing else — an account staged ahead of its first use."""
    return bool(texts) and all(_OPEN_TEXT.match(text) for text in texts)


def require_writable(file: Path) -> None:
    """Respect file permissions even though rename only needs directory access."""
    if on_read_only_file_system(file):
        raise read_only_refusal(file)
    if not file.stat().st_mode & (stat.S_IWUSR | stat.S_IWGRP | stat.S_IWOTH) or not os.access(file, os.W_OK):
        raise AuthError(
            f"Ledger file is read-only or not writable: {file}. "
            "Change its permissions explicitly before retrying; nothing was written."
        )


#: User file flags a replacement carries over (`nodump`, `hidden`, `opaque`).
#: `uchg`/`uappnd` would make the staged copy itself impossible to rename, and
#: a ledger carrying them cannot be replaced anyway; system flags need root.
_KEPT_FILE_FLAGS = 0x00000001 | 0x00000008 | 0x00008000

#: copyfile(3) flags: COPYFILE_ACL | COPYFILE_XATTR.
_COPYFILE_ACL_XATTR = (1 << 0) | (1 << 2)


def keep_file_metadata(file: Path, candidate: Path, original_stat: os.stat_result) -> None:
    """Give the staged replacement everything about `file` but its bytes and times.

    A rename installs a new inode, so whatever the old one carried beyond
    its mode — its group, ACL entries, extended attributes, file flags — was
    silently dropped (w1/099): group members lost access and a deny ACL
    disappeared. The group is required, so a group this user cannot assign
    refuses the write (exit 3) rather than changing who may read the ledger.
    """
    if hasattr(os, "chown") and candidate.stat().st_gid != original_stat.st_gid:
        try:
            os.chown(candidate, -1, original_stat.st_gid)
        except PermissionError as exc:
            raise AuthError(
                f"Cannot keep {file}'s group (gid {original_stat.st_gid}) on the rewritten file: this user "
                "may not assign it. Nothing was written; write as a member of that group or change the "
                "file's group explicitly."
            ) from exc
    # After chown, which may clear setgid.
    candidate.chmod(stat.S_IMODE(original_stat.st_mode))
    if sys.platform == "darwin":
        _copy_acl_and_xattrs_darwin(file, candidate)
    elif sys.platform == "linux":
        _copy_xattrs_linux(file, candidate)
    flags = getattr(original_stat, "st_flags", 0) & _KEPT_FILE_FLAGS
    if flags and hasattr(os, "chflags"):
        try:
            os.chflags(candidate, getattr(os.stat(candidate), "st_flags", 0) | flags)
        except OSError as exc:
            raise AuthError(f"Cannot keep {file}'s file flags on the rewritten file; nothing was written.") from exc


def _copy_acl_and_xattrs_darwin(file: Path, candidate: Path) -> None:
    import ctypes

    libc = ctypes.CDLL("libc.dylib", use_errno=True)
    copyfile = libc.copyfile
    copyfile.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_void_p, ctypes.c_uint32]
    copyfile.restype = ctypes.c_int
    if copyfile(os.fsencode(file), os.fsencode(candidate), None, _COPYFILE_ACL_XATTR) < 0:
        number = ctypes.get_errno()
        raise AuthError(
            f"Cannot keep {file}'s ACL and extended attributes on the rewritten file "
            f"({os.strerror(number)}); nothing was written."
        )


def _clear_acl_darwin(candidate: Path) -> None:
    """Best effort: an ACL that stays simply leaves the unlink refused as before."""
    import ctypes

    libc = ctypes.CDLL("libc.dylib", use_errno=True)
    libc.acl_init.argtypes = [ctypes.c_int]
    libc.acl_init.restype = ctypes.c_void_p
    libc.acl_set_file.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.c_void_p]
    libc.acl_set_file.restype = ctypes.c_int
    libc.acl_free.argtypes = [ctypes.c_void_p]
    libc.acl_free.restype = ctypes.c_int
    empty = libc.acl_init(0)
    if empty:
        # ACL_TYPE_EXTENDED, the only type macOS has.
        libc.acl_set_file(os.fsencode(candidate), 0x00000100, empty)
        libc.acl_free(empty)


def _copy_xattrs_linux(file: Path, candidate: Path) -> None:
    """User attributes and POSIX ACLs, which Linux stores as `system.posix_acl_*` attributes."""
    import errno

    if sys.platform != "linux":
        return

    try:
        names = os.listxattr(file)
    except OSError as exc:
        if exc.errno in (errno.ENOTSUP, errno.EOPNOTSUPP):
            return
        raise
    for name in names:
        if not name.startswith(("user.", "system.posix_acl_")):
            continue
        try:
            os.setxattr(candidate, name, os.getxattr(file, name))
        except OSError as exc:
            raise AuthError(
                f"Cannot keep {file}'s extended attribute {name} on the rewritten file; nothing was written."
            ) from exc


def replace_checked(file: Path, candidate: Path, original: bytes, original_stat: os.stat_result) -> None:
    """Refuse to overwrite an edit made while validation was running."""
    require_writable(file)
    current = file.stat()
    if (current.st_ino, current.st_mtime_ns, current.st_size, current.st_mode) != (
        original_stat.st_ino,
        original_stat.st_mtime_ns,
        original_stat.st_size,
        original_stat.st_mode,
    ) or file.read_bytes() != original:
        raise ConflictError(
            "The ledger changed while the operation was running; nothing was written. Retry the command."
        )
    if original_stat.st_nlink > 1:
        # The validated copy is installed by rename, so the other names would
        # keep the old bytes: a ledger hard-linked into a backup folder
        # silently diverged on the first write (w5/391). Like a group bea
        # cannot keep (w1/099), a property the write would drop is refused.
        others = original_stat.st_nlink - 1
        raise AuthError(
            f"{file} has {others} other hard link{'s' if others > 1 else ''}; bea writes a ledger by replacing it "
            "with a validated copy, which would leave the other name holding the old ledger. Nothing was written. "
            "Replace the extra name with a symbolic link (writes land in the real file) or remove it, then retry."
        )
    keep_file_metadata(file, candidate, original_stat)
    try:
        with stopping.committing():
            release_candidate(candidate)
            os.replace(candidate, file)
    except PermissionError as exc:
        raise AuthError(
            f"The filesystem refused to replace {file} (an ACL, file flag or directory permission "
            "forbids it); nothing was written."
        ) from exc
    except OSError as exc:
        raise LedgerError(
            f"Could not replace {file} with its validated copy ({exc.strerror or type(exc).__name__}); "
            "nothing was written."
        ) from exc


def append(
    file: Path,
    texts: list[str],
    *,
    allow_errors: bool = False,
    expected: bytes | None = None,
    into: Path | None = None,
    snapshot: LedgerSnapshot | None = None,
    one_entry_each: bool = True,
    pad_from: bool = False,
    pad_date_explicit: bool = False,
    validated: list[str] | None = None,
    stages_pad: bool = False,
    operating_defaults: dict[int, list[str] | None] | None = None,
    rounded: list[tuple[int, str]] | None = None,
    swapped: list[tuple[int, str]] | None = None,
    gains: bool = True,
) -> list[str]:
    """Append `texts` to the ledger, validated and written under the lock.

    `stages_pad` is the staged-pad carve-out, passed only by `add pad` (w5/798).
    `operating_defaults` maps 1-based posting numbers to what their account
    allows (None when unconstrained), for postings whose currency fell back
    to the operating currency; hints name them when the guess fails (w5/804).
    `rounded` collects the filled-in amounts booking rounded, and `swapped`
    the lots given up for units with no date (see `validate_candidate`).

    What the write does to the gains of older sales is answered with the
    warnings, unless `gains` is off for a caller that has asked (w1/772).

    `validated` is the answer `validate_append` already gave for these texts
    against this same `snapshot`. The snapshot is verified unchanged here, so
    that answer still holds and the candidate is not loaded a second time: an
    `import --apply` validated it twice, three full loads for one row (w5/577).
    """
    if not texts:
        return []
    if one_entry_each:
        require_one_entry_each(texts)
    file = Path(os.path.abspath(file))
    target = destination(file, into)
    with ExitStack() as stack:
        if not _HELD_LOCKS and not _HELD_DIRECTORIES:
            # Outermost writer: no deciding lock above us. Lock the whole
            # graph this write reads in one ordered pass, so a `bea` write
            # to an include in another directory queues instead of tripping
            # the verify below with exit 4 (w5/718). A snapshot handed in
            # may predate the locks: re-verify it, adopting the fresh one
            # when this call still owns validation, and refusing like
            # before when the caller pre-validated (import re-decides
            # under its own lock).
            fresh = stack.enter_context(locked_graph(file, target, deciding=True))
            if snapshot is not None:
                try:
                    snapshot.verify()
                except ConflictError:
                    if validated is not None:
                        raise
                    snapshot = fresh
            else:
                snapshot = fresh
        else:
            stack.enter_context(lock_files([file, target]))
        snapshot = snapshot or LedgerSnapshot.capture(file)
        # Every directory the write stages into, not just the target's: the
        # validation stages a copy beside each includer too, and orphaned
        # copies in an unswept directory would never be cleared (w5/719).
        for directory in dict.fromkeys([target.parent, *(path.parent for path in snapshot.contents)]):
            sweep_abandoned_candidates(directory)
        original = snapshot.require_target(target, into=into)
        snapshot.verify()
        original_stat = target.stat() if target.exists() else None
        if original_stat is not None:
            require_writable(target)
        if expected is not None and original != expected:
            raise ConflictError("The ledger changed since the preview was prepared; nothing was written. Retry.")
        seeded = new_include_seed(snapshot, target) + original
        older = Gains(written=True)
        with candidate_file(target, _appended_or_report(target, seeded, texts)) as candidate:
            if validated is None:
                warnings = validate_candidate(
                    candidate,
                    target,
                    allow_errors=allow_errors,
                    snapshot=snapshot,
                    stages_pad=stages_pad,
                    stages_open=_only_opens(texts),
                    pad_from=pad_from,
                    pad_date_explicit=pad_date_explicit,
                    operating_defaults=operating_defaults,
                    appended_costs=_holds_cost(texts),
                    appended_prices=_holds_price(texts),
                    appended_fills=_leaves_amount(texts),
                    appended_moves=_moves_units(texts),
                    rounded=rounded,
                    swapped=swapped,
                    row_at=_row_finder(seeded, texts),
                    gains=older if gains else None,
                )
            snapshot.verify()
            if original_stat is None:
                stopping.check()
                try:
                    claim_new_file(candidate, target)
                except FileExistsError as exc:
                    raise ConflictError(f"Already exists: {target}; nothing was overwritten.") from exc
                except PermissionError as exc:
                    raise AuthError(f"The filesystem refused to create {target}; nothing was written.") from exc
            else:
                replace_checked(target, candidate, original, original_stat)
            _COMMITS[0] += 1
    if validated is not None:
        return validated
    return [*warnings, *older.said, *_unread_open_notes(texts, snapshot), *respelled_account_notes(texts, snapshot)]


def _is_marked_float(value: Any) -> bool:
    from bea_engine.amounts import JsonFloat

    return isinstance(value, JsonFloat)


def _exact_metadata_number(number: Any) -> Any:
    """Refuse a JSON float in typed metadata: `Decimal(0.1)` would persist its binary expansion."""
    if isinstance(number, bool):
        raise ValueError(f"expected a decimal string, got {number!r}")
    from bea_engine.amounts import decimal_string_hint, with_ascii_sign

    if _is_marked_float(number):
        raise ValueError(
            f"JSON float {number.literal} cannot represent a decimal exactly. {decimal_string_hint(number, 'number')}"
        )
    if isinstance(number, float):
        raise ValueError(
            f"JSON float {number!r} cannot represent a decimal exactly. {decimal_string_hint(number, 'number')}"
        )
    if isinstance(number, str):
        # Validation reads a leading U+2212 as `-`, as every amount does (w1/397); Decimal cannot.
        return with_ascii_sign(number)
    return number


def metadata_for_write(meta: dict[str, Any]) -> dict[str, Any]:
    """Restore typed JSON metadata; source locations never become ledger metadata."""
    from decimal import Decimal, InvalidOperation

    from beancount.core.amount import Amount

    from bea_engine.ledger.text import parse_iso_date

    result = {}
    for key, value in meta.items():
        if key in {"filename", "lineno"} or key.startswith("__"):
            continue
        if isinstance(value, dict):
            kind = value.get("kind")
            try:
                if kind == "number":
                    value = Decimal(_exact_metadata_number(value["value"]))
                elif kind == "date":
                    value = parse_iso_date(value["value"])
                elif kind == "amount":
                    value = Amount(Decimal(_exact_metadata_number(value["number"])), value["currency"])
                else:
                    raise LedgerError(f"Unsupported metadata value for {key!r}.")
            except InvalidOperation as exc:
                # Decimal's own message is a bare exception class list.
                raise LedgerError(
                    f"Invalid {kind!r} metadata for {key!r}: expected a decimal string such as '1.25'."
                ) from exc
            except TypeError as exc:
                # A non-string where a string belongs: the raw TypeError names
                # Python types, not the tagged shape (w5/738).
                expected = "'YYYY-MM-DD' string" if kind == "date" else "decimal string such as '1.25'"
                raise LedgerError(f"Invalid {kind!r} metadata for {key!r}: expected a {expected}.") from exc
            except (KeyError, ValueError) as exc:
                raise LedgerError(f"Invalid {kind!r} metadata for {key!r}: {exc}") from exc
        elif isinstance(value, bool):
            pass
        elif _is_marked_float(value):
            # A marked float refused as one: quoting the literal, not the
            # double's expansion (w5/735). Plain floats keep the historical
            # coercion below; only parsed JSON carries the mark.
            _exact_metadata_number(value)
        elif isinstance(value, int | float):
            # JSON numbers arrive as int/float; Beancount's printer only accepts Decimal.
            value = Decimal(str(value))
        result[key] = value
    return result

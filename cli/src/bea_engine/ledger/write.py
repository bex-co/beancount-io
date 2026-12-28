"""The files of a write: the include closure it reads, stages and replaces, their locks, and the text it appends."""

from __future__ import annotations

import errno
import fnmatch
import glob
import hashlib
import logging
import operator
import os
import re
import secrets
import shlex
import stat
import sys
import time
import unicodedata
from collections import Counter
from collections.abc import Callable, Container, Iterable, Iterator, Mapping, Sequence
from contextlib import ExitStack, contextmanager, nullcontext, suppress
from contextvars import ContextVar
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import TYPE_CHECKING, Any

from bea_engine import stopping
from bea_engine.include_glob import (
    check_glob,
    stray_include_message,
    stray_matches,
    typed_backslash,
    unmatchable_folder_cause,
)
from bea_engine.ledger.text import (
    is_encrypted_ledger,
    is_encrypted_member,
    lexer_lines,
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
    StagingFailed,
    UndecodableLedger,
    UsageError,
    notice,
)
from bea_engine.query import same_file

if TYPE_CHECKING:
    from beancount.parser.lexer import LexBuilder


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


#: Lexer kinds of the lines that configure a ledger rather than record into it.
CONFIG_TOKENS = frozenset({"INCLUDE", "PLUGIN", "OPTION", "PUSHTAG", "POPTAG", "PUSHMETA", "POPMETA"})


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

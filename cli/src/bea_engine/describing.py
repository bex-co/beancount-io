"""What an existing ledger is made of, for `bea init --existing` (w1/m42).

A ledger `bea` did not create arrives with its own root name, `include`
tree and plugins. Coding agents need those facts written down, and a newcomer
needs to know which plugins will not load under the managed engine before an
agent's first `bea check` fails on them. This module reads them from one load
and writes nothing.

A plugin that fails to import is classified by where its module would come
from, because each has a different next step:

- `beancount`: a module under `beancount.` that this Beancount does not ship,
  which is what a Beancount 2 plugin removed or renamed in Beancount 3 looks
  like. When bea bundles a drop-in replacement for it, `replacement` names it
  (w1/362);
- `beside-ledger`: a module in the ledger's own folder. The engine never
  imports from the working directory (w1/098), so it loads only through
  `PYTHONPATH`, or `option "insert_pythonpath" "TRUE"` in a file beside it.
  `needs_pythonpath` is true when no such option loads it;
- `package`: anything else, a package the managed engine does not include.

A module the engine did find can still fail over its own imports, and then no
path helps: `import_cause` gives the reason, whatever the source.

`AGENTS.md` is plain text that is kept, and usually committed, beside the
ledger, so `init --existing` asks for a description that withholds what only
an encrypted file declares (w1/695): names are counted instead, and an error
that can quote such a file is located without its text.
"""

from __future__ import annotations

import importlib.util
import io
import os
import re
import sys
from collections.abc import Iterable, Iterator, Sequence
from contextlib import contextmanager, nullcontext
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from bea_engine.ledger.write import LedgerSnapshot

_UNKNOWN_OPTION = re.compile(r"^Invalid option: '([^']*)'$")

#: Stands in for the text of an error that can quote an encrypted file.
WITHHELD_ERROR = "error not shown here, because it can quote an encrypted file of this ledger"


def describe_one_of(files: Sequence[Path], *, withhold_encrypted: bool = False) -> dict[str, Any]:
    """`describe` for the one of a folder's ledger files that none of the others includes (w1/700).

    The frontend decrypts nothing, so beside an encrypted root it offers the
    root's plaintext includes too. When several are left with every include
    line read, the answer is those `roots` alone, with the ledgers around the
    folder that include one of them in `included_by`.
    """
    if len(files) == 1:
        return describe(files[0], withhold_encrypted=withhold_encrypted)
    snapshots = [_capture(file, withhold_encrypted) for file in files]
    identities = [
        {(status.st_dev, status.st_ino) for path, status in snapshot.stats.items() if status and path != snapshot.root}
        for snapshot in snapshots
    ]
    left = []
    for snapshot in snapshots:
        status = snapshot.stats[snapshot.root]
        if status is None or not any((status.st_dev, status.st_ino) in others for others in identities):
            left.append(snapshot)
    # Every one of an include cycle is included.
    left = left or snapshots
    if len(left) == 1:
        return describe(left[0].root, withhold_encrypted=withhold_encrypted)
    return {
        "roots": [str(snapshot.root) for snapshot in left],
        "included_by": list(dict.fromkeys(root for snapshot in left for root in _included_by(snapshot))),
    }


def _capture(file: Path, withhold_encrypted: bool) -> LedgerSnapshot:
    """The ledger's files, refused when gpg cannot decrypt one: in gpg's own words, which quote no file."""
    from bea_engine.ledger.write import LedgerSnapshot
    from bea_engine.protocol import UsageError

    with _reason_withheld(file) if withhold_encrypted else nullcontext():
        snapshot = LedgerSnapshot.capture(file)
    try:
        snapshot.refuse_undecryptable(_named_only_encrypted(snapshot, file.parent) if withhold_encrypted else ())
    except UsageError as refused:
        raise UsageError(f"{refused} Nothing was written.") from None
    return snapshot


def describe(file: Path, *, withhold_encrypted: bool = False) -> dict[str, Any]:
    """Describe the ledger rooted at `file`; never raises for ledger errors.

    `withhold_encrypted` leaves out what only an encrypted file declares:
    `unlisted` counts it, and such a plugin's `name` is None.
    """
    from beancount.core.data import Close, Open

    from bea_engine.ledger.text import is_encrypted_member
    from bea_engine.managed_load import _duplicate_members, data_type_errors
    from bea_engine.protocol import capturing
    from bea_engine.query import (
        default_root_errors,
        format_error,
        plugin_directive,
        plugin_failure,
        plugin_import_cause,
        unlocated_occurrences,
    )
    from fava.core.loader import load_file

    snapshot = _capture(file, withhold_encrypted)
    encrypted = {path for path in snapshot.contents if is_encrypted_member(path)}
    withheld = withhold_encrypted and bool(encrypted)
    # A plugin may print the entries it reads.
    with _reason_withheld(file) if withheld else nullcontext(), capturing(io.StringIO()) if withheld else nullcontext():
        loaded = load_file(str(file))
    entries: list[Any] = list(loaded[0])
    errors: list[Any] = list(loaded[1])
    options: dict[str, Any] = dict(loaded[2])
    folder = file.parent
    # Not `options["include"]`: the loader lists no encrypted file there, and
    # lists a managed feed's cache, which takes no entries.
    duplicates = _duplicate_members(snapshot)
    members = [path for path in snapshot.contents if path not in duplicates]
    root_encrypted = snapshot.root in encrypted
    unnamed = _named_only_encrypted(snapshot, folder) if withheld else set()
    files = sorted(path for path in members if path != snapshot.root and path not in unnamed)
    opened = {str(entry.account) for entry in entries if isinstance(entry, Open)}
    closed = {str(entry.account) for entry in entries if isinstance(entry, Close)}
    accounts = sorted(opened - closed)
    currencies = [str(value) for value in options.get("operating_currency") or ()]
    unlisted = {"files": len(unnamed), "operating_currencies": 0, "open_accounts": 0, "plugins": 0}
    if withheld:
        declared = _Declared(path for path in members if path not in encrypted)
        inside = {
            str(entry.account)
            for entry in entries
            if isinstance(entry, Open) and Path(str(entry.meta.get("filename"))) in encrypted
        }
        # A plugin opens accounts too, `auto_accounts` one for each name it meets.
        listed = declared.opened | (declared.used - inside)
        unlisted["open_accounts"] = sum(account not in listed for account in accounts)
        accounts = [account for account in accounts if account in listed]
        unlisted["operating_currencies"] = sum(value not in declared.currencies for value in currencies)
        currencies = [value for value in currencies if value in declared.currencies]
    failures: dict[str, tuple[bool, str, str | None]] = {}
    others: list[Any] = []
    for error in errors:
        failure = plugin_failure(error)
        if failure is None:
            others.append(error)
        else:
            worded = format_error(error, ledger_file=file)
            failures.setdefault(failure[1], (failure[0], worded, plugin_import_cause(error)))
    # Beancount keeps only the root's options, so only its `plugin` lines count.
    on_path = [Path(path) for path in options.get("pythonpath") or ()]
    plugins = [
        _plugin(name, plugin_directive(file, name, config), failures.get(name), folder, on_path)
        for name, config in options.get("plugin") or ()
    ]
    others += data_type_errors(entries, options)
    renamed = default_root_errors(others, file)
    described = [
        _error(error, file, occurrence, renamed[index][1] if index in renamed else None, unnamed)
        for index, (error, occurrence) in enumerate(zip(others, unlocated_occurrences(others), strict=True))
    ]
    if withheld:
        unlisted["plugins"] = len(plugins) if root_encrypted else 0
        for plugin in plugins:
            if root_encrypted:
                plugin.update(name=None, replacement=None)
                if plugin["import_cause"] is not None:
                    plugin["import_cause"] = WITHHELD_ERROR
            if plugin["error"] is not None and (root_encrypted or plugin["failed_while_running"]):
                plugin["error"] = WITHHELD_ERROR
        for item, error in zip(described, others, strict=True):
            path = Path(item["file"])
            if path not in snapshot.contents or path in unnamed:
                item.update(file=str(file), line=0)
            elif path not in encrypted and _quotes_only_its_file(error):
                if root_encrypted:
                    item["root_options"] = None
                continue
            item.update(message=WITHHELD_ERROR, option=None, root_options=None)
    from beancount import __version__ as beancount_version

    return {
        "root": str(file),
        "root_encrypted": root_encrypted,
        "files": [_relative(path, folder) for path in files],
        "encrypted_files": [_relative(path, folder) for path in files if path in encrypted],
        "operating_currencies": currencies,
        "open_accounts": accounts,
        "unlisted": unlisted,
        "plugins": plugins,
        "errors": described,
        "beancount_version": beancount_version,
        "included_by": _included_by(snapshot),
    }


class _Declared:
    """What the given files declare in their own text: the accounts they open and use, and their currencies."""

    def __init__(self, files: Iterable[Path]) -> None:
        from beancount.core.data import Open
        from beancount.core.getters import get_accounts
        from beancount.parser import parser

        self.opened: set[str] = set()
        self.used: set[str] = set()
        self.currencies: set[str] = set()
        for path in files:
            entries, _, options = parser.parse_file(str(path))
            self.opened.update(str(entry.account) for entry in entries if isinstance(entry, Open))
            self.used.update(get_accounts(entries))
            self.currencies.update(map(str, options["operating_currency"]))


def _quotes_only_its_file(error: Any) -> bool:
    """Whether an error's text comes from the file it is located in alone.

    The parser reads one file at a time, and an include quotes its own line.
    Any later step sees every file's entries: a failed `balance` states the
    sum over all of them.
    """
    from bea_engine.query import is_unlocated_include

    parsed = type(error).__module__ in {"beancount.parser.lexer", "beancount.parser.grammar"}
    return parsed or is_unlocated_include(error)


def _named_only_encrypted(snapshot: LedgerSnapshot, folder: Path) -> set[Path]:
    """The files outside `folder` whose path only an encrypted file states.

    A file in the folder is seen beside `AGENTS.md` whatever includes it.
    """
    from bea_engine.ledger.text import is_encrypted_member

    unnamed: set[Path] = set()
    # In the order the loader reaches them, so an includer comes before what it includes.
    for path in snapshot.contents:
        includer = snapshot.includers.get(path)
        if includer is None or not (includer in unnamed or is_encrypted_member(includer)):
            continue
        name = _relative(path, folder)
        if name.startswith("../") or Path(name).is_absolute():
            unnamed.add(path)
    return unnamed


@contextmanager
def _reason_withheld(file: Path) -> Iterator[None]:
    """Refuse a ledger that cannot be loaded without the reason, when it holds an encrypted file.

    The reason can quote that file: a path it includes, or an entry a plugin exits over.
    """
    from bea_engine.ledger.text import bea_command, is_encrypted_member
    from bea_engine.protocol import EngineError
    from bea_engine.query import _include_walk

    try:
        yield
    except Exception as exc:
        encrypted = next((path for path in _include_walk(file).loaded if is_encrypted_member(path)), None)
        if encrypted is None:
            raise
        refusal = EngineError(
            "bea could not load this ledger. The reason is not shown here, because it can quote the encrypted file "
            f"{encrypted}. See it with: {bea_command(file)} check. Nothing was written."
        )
        if isinstance(exc, EngineError):
            refusal.category, refusal.exit_code = exc.category, exc.exit_code
        raise refusal from None


def _included_by(snapshot: LedgerSnapshot) -> list[str]:
    """The root ledgers that include this one and define what it reads; empty for a root (w1/486).

    `init --existing` on a per-year file wrote agent files saying the ledger
    was that one file with no accounts. The same climb names the root for a
    read on that file (`root_read_hint`).
    """
    from bea_engine.ledger.write import roots_to_describe

    return [str(root) for root in roots_to_describe(snapshot)]


def _error(
    error: Any,
    root: Path,
    occurrence: tuple[int, int] | None,
    root_options: list[str] | None,
    unnamed: set[Path],
) -> dict[str, Any]:
    """One loader error as `{file, line, message, option, root_options}`, read from the error, not its rendering.

    `option` names an option this Beancount does not know, which is how a
    Beancount 2 option removed in Beancount 3 reads. `root_options`, on an
    included file's first account under a root the root file renames, are
    the `option "name_*"` lines it must repeat (w1/600). An include the loader
    reports at `<load>:0` is located at the include that wrote it, and the
    paths its message names read as "Needs attention" names locations (w1/284),
    each of several identical ones at its own include (`occurrence`, w1/395).
    A `pushtag` or `pushmeta` never closed is located at the push (w1/345),
    a documents folder or file at its `option "documents"`, and a
    `check_closing` assertion at its `closing:` posting (w1/459). No message
    names a file of `unnamed`.
    """
    from bea_engine.query import closing_assertion, documents_error, format_error, include_error, unclosed_push

    def show(path: str) -> str:
        return "a file that only an encrypted one names" if Path(path) in unnamed else _shown(path, root.parent)

    located = (
        include_error(error, root, show=show, occurrence=occurrence)
        or unclosed_push(error)
        or documents_error(error, occurrence)
        or closing_assertion(error, root)
    )
    if located is not None:
        filename, line, message = located
    else:
        source = getattr(error, "source", None) or {}
        filename, line = str(source.get("filename") or root), int(source.get("lineno") or 0)
        prefix = f"{source.get('filename', '<ledger>')}:{source.get('lineno', 0)}: "
        message = format_error(error, root, occurrence).removeprefix(prefix)
    raw = getattr(error, "message", None)
    match = _UNKNOWN_OPTION.match(raw) if isinstance(raw, str) else None
    return {
        "file": filename,
        "line": line,
        "message": message,
        "option": match[1] if match else None,
        "root_options": root_options,
    }


def _shown(path: str, folder: Path) -> str:
    """`path` relative to the ledger folder when it is inside it, else whole, as `init` shows a location."""
    try:
        shown = os.path.relpath(path, folder)
    except ValueError:
        return path
    return path if shown.startswith("..") else shown


def _relative(path: Path, folder: Path) -> str:
    """`path` as the root's folder would name it: `../shared/prices.beancount` for a file beside it (w1/270).

    `AGENTS.md` travels with the folder, so an absolute path would name nothing
    once it is cloned or moved. Only a file on another Windows drive, which no
    relative path reaches, keeps its absolute path.
    """
    try:
        return Path(os.path.relpath(path, folder)).as_posix()
    except ValueError:
        return str(path)


def _plugin(
    name: str,
    location: tuple[str, int] | None,
    failure: tuple[bool, str, str | None] | None,
    folder: Path,
    on_path: list[Path],
) -> dict[str, Any]:
    """One `plugin` line; `on_path` is the folders the ledger's own `insert_pythonpath` options add."""
    from bea_engine.query import bundled_replacement, module_beside

    top = name.split(".", 1)[0]
    if top == "beancount":
        source = "beancount"
    elif module_beside(top, folder) or _loaded_from(top, folder):
        source = "beside-ledger"
    else:
        source = "package"
    return {
        "name": name,
        "file": location[0] if location else None,
        "line": location[1] if location else None,
        "loaded": failure is None,
        "source": source,
        "needs_pythonpath": source == "beside-ledger" and not any(module_beside(top, path) for path in on_path),
        "error": failure[1] if failure is not None else None,
        "import_cause": failure[2] if failure is not None else None,
        "failed_while_running": failure is not None and failure[0],
        "replacement": bundled_replacement(name, failure[1]) if failure is not None and not failure[0] else None,
    }


def _loaded_from(top: str, folder: Path) -> bool:
    """Whether an imported module `top` came from inside `folder` (found through `PYTHONPATH`)."""
    module = sys.modules.get(top)
    origin = getattr(module, "__file__", None)
    if origin is None:
        try:
            spec = importlib.util.find_spec(top)
        except (ImportError, ValueError):
            return False
        origin = spec.origin if spec is not None else None
    if not origin:
        return False
    try:
        return Path(os.path.abspath(origin)).is_relative_to(Path(os.path.abspath(folder)))
    except OSError:
        return False

"""The `AGENTS.md` / `CLAUDE.md` pair `bea init` writes beside a ledger.

`bea init --agent-files` writes `AGENTS_TEMPLATE` beside a new ledger
(w21/1021); `bea init --existing` writes `EXISTING_TEMPLATE` beside a ledger
bea did not create, from what `bea-engine describe` read out of it (w1/m42).
Both texts are the templates in the `beancount-init` skill
(`skills/beancount-init/references/agents-template.md`); `tests/test_init_agent_files.py`
and `tests/test_init_existing.py` fail when they drift. Files are created
exclusively, so an existing one is never overwritten, even by a racing writer,
and the pair is written whole or not at all (w1/481). A name that holds a
dangling link or a folder is reported as such, never followed (w1/484).
"""

from __future__ import annotations

import errno
import os
import re
from contextlib import suppress
from pathlib import Path
from typing import Any

from cli.errors import AuthError, BeaError, LedgerError
from cli.utils import CURRENCY_SYMBOL, inert_line, inert_text, shell_path

AGENTS_TEMPLATE = """\
# Ledger instructions

This folder is a Beancount ledger. The root file is `{root}`; put new
entries where its `include` lines point (today everything is in `{root}`
itself).

- Operating currency: {currency}. Accounts opened: {accounts}.
- Propose every write first and wait for an explicit yes before changing
  files.
- After any change, run `{check}` from this folder. The
  root check must pass before anything counts as done.
- Import rules and per-source mappings live in the
  `;; beancount-import config` block at the top of `{root}`, recorded
  there when imports start.
- Ledger workflow skills (init, add, trade, property, import,
  importer-author, reconcile, migrate, ask, close, options, roll-forward,
  accruals, invoices, report-pack, business-metrics):
  https://github.com/bex-co/beancount-io/tree/main/skills
"""

EXISTING_TEMPLATE = """\
# Ledger instructions

This folder holds an existing Beancount ledger. The root file is
`{root}`{files}. {destination}

- Operating currency: {currencies}. Open accounts: {accounts}.
- Plugins: {plugins}.
- Propose every write first and wait for an explicit yes before changing
  files.
- After any change, run `{check}` from this folder. {baseline}
- Import rules and per-source mappings live in the
  `;; beancount-import config` block at the top of `{root}`, recorded
  there when imports start.
- Ledger workflow skills (init, add, trade, property, import,
  importer-author, reconcile, migrate, ask, close, options, roll-forward,
  accruals, invoices, report-pack, business-metrics):
  https://github.com/bex-co/beancount-io/tree/main/skills
"""

CLAUDE_BRIDGE = "@AGENTS.md\n"

#: How many included files and open accounts `AGENTS.md` names before it
#: counts the rest and says how to list them.
LISTED_FILES = 10
LISTED_ACCOUNTS = 30


class AgentFilesRefused(Exception):
    """The filesystem refused one of the pair (a full disk, a size limit); neither is left in place.

    `outcome` maps the refused file to `failed` and the other to `skipped`.
    """

    def __init__(self, path: Path, cause: OSError, outcome: dict[str, str]) -> None:
        super().__init__(f"{path}: {cause}")
        self.path = path
        self.cause = cause
        self.outcome = outcome

    def says(self, unwritten: str) -> str:
        """`Cannot write PATH (reason); ` and then `unwritten`, the part of the pair not left behind."""
        why = f"Cannot write {self.path} ({self.cause.strerror or type(self.cause).__name__})"
        if self.path.name == "CLAUDE.md":
            return f"{why}; the AGENTS.md written before it was removed, so {unwritten}"
        return f"{why}; {unwritten}"

    def error(self, message: str, *, result: dict[str, Any] | None = None) -> BeaError:
        """`message` as a permission failure (exit 3) or the catch-all (exit 1), as the export writer says it.

        A read-only file system is the filesystem refusing too (w1/529).
        """
        refused = isinstance(self.cause, PermissionError) or self.cause.errno == errno.EROFS
        kind = AuthError if refused else LedgerError
        return kind(message, result=result)


def _create(path: Path, text: str) -> os.stat_result | None:
    """Write `text` to a new file, whole or not at all; None when the name is taken.

    A write the disk or a size limit cut short left a partial file, which the
    next run kept as the user's own (w1/481): the file this call made is
    removed before the error goes on.
    """
    try:
        handle = path.open("x", encoding="utf-8")
    except FileExistsError:
        return None
    made = os.fstat(handle.fileno())
    try:
        with handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
    except BaseException:
        _remove_made(path, made)
        raise
    return made


def _remove_made(path: Path, made: os.stat_result) -> None:
    """Remove the file this run made at `path`, never one that took its place."""
    with suppress(OSError):
        if os.path.samestat(made, path.lstat()):
            path.unlink()


#: What `entry_state` calls a name that holds something an agent cannot read as a file.
UNREADABLE_ENTRIES = frozenset({"broken-link", "not-a-file"})


def entry_state(path: Path) -> str:
    """`file` (a link to one counts), `missing`, `broken-link`, or `not-a-file` (a folder, say).

    A dangling link or a folder is neither a file to keep nor a free name to
    write: `doctor guidance` called it missing and `init --existing` kept it,
    each sending the user to the other (w1/484).
    """
    if path.is_file():
        return "file"
    if not os.path.lexists(path):
        return "missing"
    return "broken-link" if path.is_symlink() and not path.exists() else "not-a-file"


def entry_problem(path: Path, then: str) -> tuple[str, str]:
    """What stands at `path` instead of a file, and how to clear it before `then` (w1/484).

    `("is a broken symbolic link to ../shared/AGENTS.md", "Restore its target,
    or remove the link and THEN")`: the second is a sentence of its own. Neither
    command follows or replaces the entry: writing through a dangling link
    lands outside the ledger's folder.
    """
    if path.is_symlink():
        with suppress(OSError):
            # The target comes from the filesystem, not the user's arguments (w5/887).
            target = inert_text(os.readlink(path))
            if not path.exists():
                return f"is a broken symbolic link to {target}", f"Restore its target, or remove the link and {then}"
            return (
                f"is a symbolic link to {target}, which is not a file",
                f"Point it at a file, or remove the link and {then}",
            )
    kind = "is a folder" if path.is_dir() else "is not a regular file"
    return kind, f"Rename or remove it, then {then}"


def write_agent_files(ledger: Path, currency: str, accounts: list[str]) -> dict[str, str]:
    """Create `AGENTS.md` and the one-line `CLAUDE.md` bridge beside a new `ledger`.

    The check command quotes the root as `--existing` does: `My Ledger.bean`
    bare split into two arguments and the copied command failed (w1/387).
    """
    agents = AGENTS_TEMPLATE.format(
        root=ledger.name,
        check=check_command(ledger.name, pythonpath=False),
        currency=currency,
        accounts=", ".join(accounts) or "none",
    )
    return _write_pair(ledger.parent, agents)


def _write_pair(folder: Path, agents: str) -> dict[str, str]:
    """Create `AGENTS.md`, then the bridge; never replace either.

    An existing `AGENTS.md` is left untouched and the bridge is not written
    unasked; an existing `CLAUDE.md` is never replaced. The result maps each
    file to `created`, `kept` or `skipped`, or, for a name that holds a
    dangling link or a folder (left as it is), `broken-link` or `not-a-file`.
    When the filesystem refuses either write, `AgentFilesRefused` says which
    and nothing this call made is left: an `AGENTS.md` without its bridge
    would be kept as the user's on a retry.
    """
    agents_path, claude_path = folder / "AGENTS.md", folder / "CLAUDE.md"
    try:
        made = _create(agents_path, agents)
    except OSError as exc:
        raise AgentFilesRefused(agents_path, exc, {"AGENTS.md": "failed", "CLAUDE.md": "skipped"}) from exc
    if made is None:
        return {"AGENTS.md": _taken(agents_path), "CLAUDE.md": "skipped"}
    try:
        bridge = _create(claude_path, CLAUDE_BRIDGE)
    except BaseException as exc:
        _remove_made(agents_path, made)
        if isinstance(exc, OSError):
            raise AgentFilesRefused(claude_path, exc, {"AGENTS.md": "skipped", "CLAUDE.md": "failed"}) from exc
        raise
    return {"AGENTS.md": "created", "CLAUDE.md": "created" if bridge is not None else _taken(claude_path)}


def _taken(path: Path) -> str:
    """What `_write_pair` reports for a name it could not create: `kept`, unless no file stands there."""
    state = entry_state(path)
    return state if state in UNREADABLE_ENTRIES else "kept"


def beside_ledger_plugins(description: dict[str, Any]) -> list[str]:
    """Plugins whose module is in the ledger's folder, so a check needs `PYTHONPATH=.` there."""
    return [plugin["name"] for plugin in description["plugins"] if plugin["source"] == "beside-ledger"]


def check_command(root: str, *, pythonpath: bool) -> str:
    """The command `AGENTS.md` gives for checking this ledger from its folder."""
    return f"{_bea(root, pythonpath=pythonpath)} check"


def _bea(root: str, *, pythonpath: bool) -> str:
    """`bea --file ROOT`, run from the ledger's folder, with `PYTHONPATH=.` when a plugin lives there."""
    command = f"bea --file {shell_path(root)}"
    return f"PYTHONPATH=. {command}" if pythonpath else command


def error_count(description: dict[str, Any]) -> int:
    """The described load's errors, each plugin that did not load included: what `bea check` counts."""
    return len(description["errors"]) + sum(1 for plugin in description["plugins"] if not plugin["loaded"])


def baseline_errors(description: dict[str, Any]) -> int | None:
    """The error count `AGENTS.md` and `bea init --existing` may state, or None when it was not measured.

    A plugin kept beside the ledger that failed to import loads only under the
    `PYTHONPATH=.` the check command sets, so whatever it reports there was
    never counted here. One that imported and then raised was measured.
    """
    unmeasured = any(
        plugin["source"] == "beside-ledger" and not plugin["loaded"] and not plugin["failed_while_running"]
        for plugin in description["plugins"]
    )
    return None if unmeasured else error_count(description)


def _example_destination(files: list[str]) -> str:
    """The `--into` example: the first included file inside the ledger's folder, else the first one (w1/270)."""
    inside = (name for name in files if not name.startswith("../") and not Path(name).is_absolute())
    return next(inside, files[0])


#: A dotted Python module path. A hyphen is allowed: `plugin "my-plugin"` loads `my-plugin.py`.
_MODULE_NAME = re.compile(r"[\w-]+(?:\.[\w-]+)*")


def _one_line(text: str) -> str:
    """`inert_line`, with the Unicode line and paragraph separators escaped too."""
    return inert_line(text).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


def _code(text: str) -> str:
    """`text` as one Markdown code span on one line, fenced longer than any backtick run it holds."""
    text = _one_line(text)
    if "`" not in text:
        return f"`{text}`"
    fence = "`" * (max(map(len, re.findall("`+", text))) + 1)
    return f"{fence} {text} {fence}"


def _listed(shown: list[str], unlisted: int, kind: str) -> str:
    """`shown` joined, then how many values were left out because they are not `kind`."""
    if unlisted:
        shown = [*shown, f"{unlisted} not listed (not {kind})"]
    return ", ".join(shown)


def existing_agents_text(description: dict[str, Any], *, today: str) -> str:
    """`EXISTING_TEMPLATE` filled in from `bea-engine describe`'s answer.

    Agents read this file as instructions and the ledger may be someone
    else's, so its text stays data: each value keeps to the line it is on, and
    a currency or plugin that is not a name is counted instead of quoted.
    """
    name = Path(description["root"]).name
    root = _one_line(name)
    files = description["files"]
    if not files:
        listed = ", which includes no other files"
        destination = f"Put new entries in `{root}`."
    else:
        names = ", ".join(_code(file) for file in files[:LISTED_FILES])
        more = f", and {len(files) - LISTED_FILES} more" if len(files) > LISTED_FILES else ""
        listed = f"; it includes {len(files)} other file{'s' if len(files) != 1 else ''}: {names}{more}"
        destination = (
            f"New entries go into `{root}` unless a write names an included file with `--into` "
            f"(for example {_code(f'--into {shell_path(_example_destination(files))}')})."
        )
    operating = description["operating_currencies"]
    symbols = [value for value in operating if CURRENCY_SYMBOL.fullmatch(value)]
    currencies = (
        _listed(symbols, len(operating) - len(symbols), "a commodity name")
        or 'none set (no `option "operating_currency"` line)'
    )
    beside = beside_ledger_plugins(description)
    accounts = description["open_accounts"]
    if len(accounts) > LISTED_ACCOUNTS:
        shown = ", ".join(accounts[:LISTED_ACCOUNTS])
        # Not `list open`: it also lists the opens of accounts closed since.
        every = f'{_bea(name, pythonpath=bool(beside))} query "SELECT account FROM #accounts WHERE close IS NULL"'
        account_text = f"{len(accounts)}, including {shown} (run `{_one_line(every)}` for all)"
    else:
        account_text = ", ".join(accounts) or "none"
    declared = [plugin["name"] for plugin in description["plugins"]]
    modules_named = [f"`{plugin}`" for plugin in declared if _MODULE_NAME.fullmatch(plugin)]
    plugins = _listed(modules_named, len(declared) - len(modules_named), "a module name") or "none"
    tops = list(dict.fromkeys(plugin.split(".", 1)[0] for plugin in beside if _MODULE_NAME.fullmatch(plugin)))
    if tops:
        modules = ", ".join(f"`{top}`" for top in tops)
        kind = "is a module" if len(tops) == 1 else "are modules"
        plugins += f" ({modules} {kind} in this folder, loaded through `PYTHONPATH=.`)"
    count = baseline_errors(description)
    if count is None:
        baseline = "Run it before the first change; afterwards it must report no error it did not report then."
    elif count:
        baseline = f"On {today} it reported {count} error{'s' if count != 1 else ''}; a change must not add any."
    else:
        baseline = "The root check must pass before anything counts as done."
    return EXISTING_TEMPLATE.format(
        root=root,
        files=listed,
        destination=destination,
        currencies=currencies,
        accounts=account_text,
        plugins=plugins,
        check=_one_line(check_command(name, pythonpath=bool(beside))),
        baseline=baseline,
    )


def write_existing_agent_files(description: dict[str, Any], *, today: str) -> dict[str, str]:
    """Create the pair beside an existing ledger's root, describing that ledger."""
    return _write_pair(Path(description["root"]).parent, existing_agents_text(description, today=today))


#: Claude Code's memory import: ``@path`` at the start of the text or after
#: whitespace, anywhere in a line; a backslash escapes a space in the path.
_CLAUDE_IMPORT = re.compile(r"(?:^|(?<=\s))@((?:[^\s\\]|\\ )+)")
#: A Markdown fence opener or closer; imports inside a fence are not read.
_FENCE = re.compile(r"^\s{0,3}(`{3,}|~{3,})")
#: An inline code span; imports inside one are not read.
_CODE_SPAN = re.compile(r"(`+).+?\1")


def _same_file(first: Path, second: Path) -> bool:
    try:
        return os.path.samefile(first, second)
    except OSError:
        # AGENTS.md may be missing (that draws its own warning): compare paths.
        return first.resolve() == second.resolve()


def claude_reads_agents(claude: Path, agents: Path) -> bool:
    """Whether Claude Code reads AGENTS.md through CLAUDE.md (unreadable means no).

    True when CLAUDE.md is AGENTS.md (a symlink or hard link), or when it
    imports it through any ``@`` path outside code that resolves, against
    CLAUDE.md's directory, to AGENTS.md: ``@AGENTS.md``, ``@./AGENTS.md``,
    or an import inside a sentence.
    """
    if _same_file(claude, agents):
        return True
    try:
        # utf-8-sig: Windows tools save "UTF-8 with BOM", and Python's `\s` does
        # not match U+FEFF, so a kept mark would hide a first-line import (w1/586).
        text = claude.read_text(encoding="utf-8-sig")
    except (OSError, UnicodeDecodeError):
        return False
    fence: str | None = None
    for line in text.splitlines():
        opener = _FENCE.match(line)
        if opener:
            marker = opener.group(1)
            if fence is None:
                fence = marker
            elif marker[0] == fence[0] and len(marker) >= len(fence) and not line.strip(marker[0] + " \t"):
                fence = None
            continue
        if fence is not None:
            continue
        for match in _CLAUDE_IMPORT.finditer(_CODE_SPAN.sub(" ", line)):
            target = Path(match.group(1).replace("\\ ", " ")).expanduser()
            if _same_file(claude.parent / target, agents):
                return True
    return False

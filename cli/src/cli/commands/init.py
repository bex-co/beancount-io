"""Create a small, usable personal ledger without installing another tool.

Starter content, alignment, validation, and atomic creation run in
`bea-engine init`. This module owns prompts, option checks, and next-step UX.
"""

from __future__ import annotations

import datetime
import functools
import os
import re
import shlex
from collections.abc import Callable
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Any, NamedTuple, NoReturn

import typer

from cli import context, existing_report, output
from cli.agent_guidance import (
    ENCRYPTED_ONLY,
    UNREADABLE_ENTRIES,
    AgentFilesRefused,
    baseline_errors,
    check_command,
    claude_reads_agents,
    entry_problem,
    entry_state,
    every_account_command,
    needs_pythonpath,
    write_agent_files,
    write_existing_agent_files,
)
from cli.amounts import (
    code_first_advice,
    code_first_amounts,
    currency_sign_advice,
    parse_decimal_number,
    signed_amount,
    space_joined_numbers,
    space_joined_refusal,
    ungrouped,
)
from cli.completion import fixed_values
from cli.errors import AuthError, BeaError, ConflictError, UsageError
from cli.paths import expand_path
from cli.utils import CURRENCY_SYMBOL, inert_line, on_read_only_file_system, parse_date, read_only_refusal, shell_path

# Must match `bea_engine.initiating.ACCOUNTS` — the engine builds the template;
# the frontend only uses this list to validate interactive opening balances.
_ACCOUNTS = (
    "Assets:Checking",
    "Assets:Savings",
    "Assets:Cash",
    "Liabilities:CreditCard",
    "Income:Salary",
    "Income:Interest",
    "Expenses:Groceries",
    "Expenses:Dining",
    "Expenses:Rent",
    "Expenses:Transport",
    "Expenses:Utilities",
    "Expenses:Fees",
    "Expenses:Uncategorized",
    "Equity:OpeningBalances",
)


#: The lexer reads these words as literals, never as commodity symbols, so an
#: `open ... TRUE` line is a syntax error. Only the exact words: `TRUE1` is a
#: symbol (w5/935).
_RESERVED_WORDS = frozenset({"TRUE", "FALSE", "NULL"})


def _currency(value: str) -> str:
    currency = value.strip().upper()
    if currency in _RESERVED_WORDS:
        raise typer.BadParameter(
            f"Invalid operating currency: {currency!r} is a reserved word in ledger syntax, not a commodity "
            "symbol. Use a symbol such as USD or EUR."
        )
    if not CURRENCY_SYMBOL.fullmatch(currency):
        raise typer.BadParameter(f"Invalid operating currency: {currency!r}. Use a symbol such as USD or EUR.")
    return currency


def _refuse_uncreatable(file: Path) -> None:
    """Refuse, before the first question, a ledger whose directory cannot be made or written.

    The engine's creation check said so only after all three prompts were
    answered (w5/813); its messages are repeated here so the refusal reads
    the same either way.
    """
    parent = file.parent
    try:
        blocker = next((path for path in (parent, *parent.parents) if os.path.lexists(path)), None)
        if blocker is None:
            return
        try:
            os.stat(blocker)
        except FileNotFoundError:
            raise UsageError(
                f"Cannot create a ledger in {parent}: {blocker} is a broken symbolic link to "
                f"{os.readlink(blocker)}. Reconnect what it points to, or choose another directory. "
                "Nothing was written."
            ) from None
        if not blocker.is_dir():
            raise UsageError(
                f"Cannot create a ledger in {parent}: {blocker} is a file, not a directory. "
                "Choose another directory. Nothing was written."
            )
        if os.access(blocker, os.W_OK | os.X_OK):
            return
    except OSError:
        # Unstatable: the engine's creation check reports it (w5/793, w5/795).
        return
    if on_read_only_file_system(blocker):
        # A read-only mount, where "make the directory writable" cannot work (w1/532).
        raise read_only_refusal(file)
    if blocker == parent:
        raise AuthError(
            f"Cannot stage a copy of {file.name} in {parent}: the directory is not writable. bea validates a "
            "write on a staged copy beside each changed file; make the directory writable before retrying. "
            "Nothing was written."
        )
    raise AuthError(f"Cannot create {parent}: the directory {blocker} is not writable. Nothing was written.")


@functools.cache
def _setup_catalog() -> dict[str, Any]:
    """The engine's copy of the setup catalog, read once per process."""
    import json

    from cli.engine.paths import helper_source_root

    path = helper_source_root() / "bea_engine" / "setup_catalog.json"
    return json.loads(path.read_text(encoding="utf-8"))  # type: ignore[no-any-return]


@functools.cache
def _supported_currencies() -> tuple[str, ...]:
    """The operating currencies a preset ledger takes, from the engine's copy of the catalog's list."""
    import json

    from cli.engine.paths import helper_source_root

    path = helper_source_root() / "bea_engine" / "setup_currencies.json"
    return tuple(json.loads(path.read_text(encoding="utf-8"))["supportedCurrencies"])


# `--preset`, `--module` and `--currency` on `bea init` and `bea cloud ledger
# create` offer the catalog's ids and currencies, read from the files their
# validators read, and only when a shell asks; they completed as file names
# (w1/483). Without a preset, `init --currency` still takes any symbol typed.
complete_preset = fixed_values(lambda: [entry["id"] for entry in _setup_catalog()["presets"]])
complete_module = fixed_values(lambda: [entry["id"] for entry in _setup_catalog()["modules"]])
complete_currency = fixed_values(_supported_currencies)


def _preset_accounts(preset: str) -> tuple[str, ...]:
    """Account names of a setup-catalog preset, from the engine's catalog copy.

    The frontend reads the same JSON the engine builds from, so the two can
    never disagree about which accounts a preset opens. An unknown preset is
    the caller's mistake, refused before anything is created.
    """
    catalog = _setup_catalog()
    for entry in catalog["presets"]:
        if entry["id"] == preset:
            return tuple(account["name"] for account in entry["accounts"])
    known = ", ".join(sorted(entry["id"] for entry in catalog["presets"]))
    raise UsageError(f"--preset {preset!r}: Unknown preset. Choose one of: {known}. Nothing was created.")


_PROPERTY_WITHOUT_RENTAL = (
    "--property-name names the rental-property@1 module; add --module rental-property@1. Nothing was created."
)


class ModuleSelection(NamedTuple):
    """The accounts the selected modules add, and the module that takes `--property-name`."""

    accounts: tuple[str, ...]
    property_module: str | None


def module_accounts(preset: str | None, modules: list[str] | None, property_name: str | None) -> ModuleSelection:
    """The setup-catalog modules' accounts, refusing a bad selection before anything is created.

    Reads the engine's catalog copy, like `_preset_accounts`, and applies the
    hosted builder's rules (ADR026): modules only with a preset that lists
    them, each once, and `--property-name` only with the module that declares
    it. Shared by `bea init` and `bea cloud ledger create`.
    """
    if not modules:
        if property_name is not None:
            raise UsageError(_PROPERTY_WITHOUT_RENTAL)
        return ModuleSelection((), None)
    if preset is None:
        raise UsageError(
            "--module adds accounts to a --preset personal@1 ledger; add --preset personal@1. Nothing was created."
        )
    known = {entry["id"]: entry for entry in _setup_catalog()["modules"]}
    names: list[str] = []
    seen: set[str] = set()
    property_module = None
    for module_id in modules:
        entry = known.get(module_id)
        if entry is None:
            choices = ", ".join(sorted(known))
            raise UsageError(f"--module {module_id!r}: Unknown module. Choose one of: {choices}. Nothing was created.")
        if preset not in entry["allowedPresets"]:
            allowed = ", ".join(entry["allowedPresets"])
            raise UsageError(
                f"--module {module_id!r} is accepted only with --preset {allowed}, not {preset!r}. Nothing was created."
            )
        if module_id in seen:
            raise UsageError(f"--module {module_id!r} is given more than once. Nothing was created.")
        seen.add(module_id)
        parameter = next((p for p in entry["parameters"] if p["id"] == "propertyName"), None)
        if parameter is None:
            names += [account["name"] for account in entry["accounts"]]
            continue
        property_module = module_id
        name = property_name if property_name is not None else parameter["default"]
        if not re.fullmatch(parameter["pattern"], name):
            raise UsageError(f"--property-name {name!r}: {parameter['description']}. Nothing was created.")
        names += [account["name"].replace(parameter["placeholder"], name) for account in entry["accounts"]]
    if property_name is not None and property_module is None:
        raise UsageError(_PROPERTY_WITHOUT_RENTAL)
    return ModuleSelection(tuple(names), property_module)


def preset_currency(value: str) -> str:
    """A currency the setup catalog supports, from the engine's copy of its list (w5/878).

    A preset ledger takes only catalog currencies; checking just the symbol
    grammar let `BTC` through to a refusal after every question was answered.
    Shared by `bea init` and `bea cloud ledger create`.
    """
    currency = _currency(value)
    if currency not in _supported_currencies():
        raise typer.BadParameter(f"Unsupported operating currency {currency!r} for a preset ledger.")
    return currency


#: The hosted setup builder's `SETUP_TITLE_MAX` (backend-v2 `build-ledger.ts`).
_SETUP_TITLE_MAX = 200
#: Unicode's `Cc` category, the builder's `\p{Cc}`: C0, DEL and C1.
_UNICODE_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")


def preset_title(title: str) -> str:
    """A preset ledger's `--title`, refused by the hosted setup builder's rules (w1/449).

    A control character, line breaks included, or more than 200 characters
    (counted as the builder's JavaScript counts them, in UTF-16 units) is
    refused in its wording; an argv byte that is not UTF-8 is refused as
    `bea add` refuses one (w5/650). A pasted CR or form feed crashed the
    engine's aligner with the whole ledger as the message, a line break or
    ESC was written into the file raw, and the byte failed as a raw encode
    error. Shared by `bea init` and `bea cloud ledger create`.
    """
    surrogate = re.search(r"[\ud800-\udfff]", title)
    if surrogate is not None:
        code = ord(surrogate[0])
        if 0xDC80 <= code <= 0xDCFF:  # how Python hands over an argv byte it cannot decode
            raise UsageError(
                f"--title is not valid UTF-8 (byte 0x{code - 0xDC00:02x} at position {surrogate.start()}); "
                "re-type it in a UTF-8 terminal. Nothing was created."
            )
        raise UsageError(
            f"--title holds an unpaired surrogate (\\u{code:04x}), which cannot be written as UTF-8; "
            "send the whole character or remove it. Nothing was created."
        )
    if len(title.encode("utf-16-le")) // 2 > _SETUP_TITLE_MAX:
        raise UsageError(f"--title must be at most {_SETUP_TITLE_MAX} characters. Nothing was created.")
    control = _UNICODE_CONTROL.search(title)
    if control is not None:
        raise UsageError(
            "--title must not contain line breaks or other control characters; "
            f"it holds {control[0]!r} at position {control.start()}. Nothing was created."
        )
    return title


def _opening_amount(value: str) -> Decimal:
    try:
        return parse_decimal_number(value)
    except UsageError as exc:
        # Typer retries this question for an invalid interactive answer.
        raise typer.BadParameter(str(exc)) from exc


def _prompted_opening_amount(currency: str) -> Callable[[str], Decimal]:
    """The checking-balance answer: a number, which may name the operating currency after it (w1/367).

    Read as `--opening-balance` reads its amount. A word after the number was
    refused as a bad thousands separator whenever the number had a comma.
    """

    def parse(value: str) -> Decimal:
        joined = space_joined_numbers(value)
        if joined:
            # `1 250,50` is one number an ordinary space splits, named whole (w1/607).
            raise typer.BadParameter(space_joined_refusal(joined[0]))
        try:
            # `1<U+202F>250.00` is one number grouped in threes, not two words (w1/399).
            parts = ungrouped(value, repr(value.strip())).split()
        except UsageError as exc:
            raise typer.BadParameter(str(exc)) from None
        if len(parts) == 2 and parts[1][0].isalpha():
            if parts[1].upper() != currency:
                raise typer.BadParameter(
                    f"The opening balance is in the operating currency {currency}, not {parts[1].upper()}; "
                    "type the number alone, such as 1000.50."
                )
            value = parts[0]
        return _opening_amount(value)

    return parse


def _in_credit_warning(account: str, amount: Decimal, currency: str) -> str:
    """The note for a liability that an unsigned positive number opens in credit (w1/285).

    Beancount keeps the sign, so a card statement's 250 owed is -250. Typing
    the statement figure opened the card 250 in credit, net worth 500 too
    high, with no word, where the pad already says so (w5/827). An explicit
    `+` is a deliberate credit balance, as the hosted setup reads it.
    """
    number = f"{amount:f}"
    return (
        f"Liabilities balances are negative in Beancount, so an amount owed of {number} {currency} is entered as "
        f"-{number}; {account} opens at +{number} {currency}, in credit, which counts toward net worth. "
        f"To open it in credit on purpose, write +{number}."
    )


def _balance_accounts(accounts: tuple[str, ...]) -> list[str]:
    """The accounts among these that can take an opening balance: assets and liabilities."""
    return [name for name in accounts if name.startswith(("Assets:", "Liabilities:"))]


def _no_opening_accounts(preset: str, account: str, opens_any: bool, currency: str | None, day: datetime.date) -> str:
    """Why `preset` takes no `--opening-balance`, and what to run instead (w1/448).

    `blank@1` opens no account, so the list of accepted accounts was empty
    (`Opening balances accept: .`). Opening the account after creation always
    works; the alternative is a chart that opens it, or failing that one whose
    accounts take opening balances.
    """
    presets = _setup_catalog()["presets"]
    charts = [
        entry["id"]
        for entry in presets
        if account in _balance_accounts(tuple(item["name"] for item in entry["accounts"]))
    ]
    if charts:
        listed = charts[0] if len(charts) == 1 else f"{', '.join(charts[:-1])} or {charts[-1]}"
        instead = f"choose a preset that opens {account}: {listed}"
    elif account in _balance_accounts(_ACCOUNTS):
        instead = f"leave out --preset {preset}: the fixed chart opens {account}"
    else:
        personal = _balance_accounts(_preset_accounts("personal@1"))
        instead = f"choose a preset whose accounts take opening balances, such as personal@1 ({', '.join(personal)})"
    step = f"bea add open --account {account}" + (f" --currency {currency}" if currency else "")
    what = "asset or liability accounts" if opens_any else "accounts"
    return (
        f"{preset} opens no {what}, so it takes no --opening-balance. Create the ledger without --opening-balance, "
        f"then open {account} ({step} --date {day.isoformat()}) and record its opening balance; or {instead}."
    )


def _opening_balance_parts(
    balance: str,
    currency: str | None,
    allowed: tuple[str, ...],
    check_currency: Callable[[str], str],
    *,
    preset: str | None,
    day: datetime.date,
) -> tuple[str, str]:
    """Split one `--opening-balance` value into its account and number.

    Each way the value can be wrong gets its own message (w1/262): the shape,
    a currency other than the operating one, and an account the new ledger
    does not open as an asset or liability, which lists the ones it does. A
    preset that opens none of them says so and names the next step instead
    (w1/448).
    """
    prefix = f"--opening-balance {balance!r}:"
    words = balance.split(None, 1)
    signed = signed_amount(words[1]) if len(words) == 2 else None
    if signed is not None:
        # `$1000` was told to use ASCII digits, which it does (w1/602).
        operating = [currency] if currency else []
        advice = currency_sign_advice(signed, lambda: operating, bare=lambda: currency)
        raise UsageError(f"{prefix} {advice}")
    code_first = code_first_amounts(words[1]) if len(words) == 2 else []
    if code_first and code_first[0].typed == words[1].strip():
        # `EUR 100` was read as the number 'EUR' and the currency '100' (w1/604).
        raise UsageError(f"{prefix} {code_first_advice(code_first[0].typed, code_first[0].written)}")
    joined = space_joined_numbers(words[1]) if len(words) == 2 else []
    if joined:
        # `ACCOUNT 1 250,50` took `250,50` for the currency (w1/607).
        raise UsageError(f"{prefix} {space_joined_refusal(joined[0])}")
    # `ACCOUNT 1<U+202F>250.00` is an account and one number grouped in
    # threes: split there, the group after the space was read as the
    # currency (w1/399).
    parts = ungrouped(balance, f"--opening-balance {balance!r}").split()
    if len(parts) == 3:
        # `ACCOUNT NUMBER CUR` is the natural amount form; the amount is
        # always in the operating currency, so only that currency is allowed.
        # `CUR` is read as `--currency` is read, so `eur` is EUR, and one that
        # `--currency` would refuse is refused here for the same reason: every
        # `--currency` these messages suggest then works (w1/367).
        try:
            stated = check_currency(parts[2])
        except typer.BadParameter as exc:
            raise UsageError(f"{prefix} {exc.message}") from None
        if currency is None:
            raise UsageError(
                f"{prefix} Give the amount without a currency ('ACCOUNT NUMBER'); it is in the operating "
                f"currency. To write {stated!r}, also pass --currency {stated}."
            )
        if stated != currency:
            raise UsageError(
                f"{prefix} Opening balances are in the operating currency {currency}, not {stated}. "
                f"Use --currency {stated}, or give the amount in {currency}."
            )
        parts = parts[:2]
    if len(parts) != 2:
        raise UsageError(
            f"{prefix} Expected 'ACCOUNT NUMBER' with the amount in the operating currency, "
            "e.g. 'Assets:Checking 1000'."
        )
    account, number = parts
    accepted = _balance_accounts(allowed)
    if not accepted and preset is not None:
        raise UsageError(f"{prefix} {_no_opening_accounts(preset, account, bool(allowed), currency, day)}")
    if account not in accepted:
        problem = (
            "is not an asset or liability account" if account in allowed else "is not an account the new ledger opens"
        )
        raise UsageError(f"{prefix} {account} {problem}. Opening balances accept: {', '.join(accepted)}.")
    return account, number


def _in_working_directory(file: Path) -> bool:
    """Whether `file` is the `main.bean` a bare `bea` run here would discover.

    A working directory that was deleted or cannot be read holds no ledger;
    the one just created is then reached by its path.
    """
    try:
        return file == Path.cwd() / "main.bean"
    except OSError:
        return False


def _refuse_joining_ledger(file: Path) -> None:
    """Refuse a new ledger file an existing ledger's `include` would load (w1/585).

    `bea init 2026` beside a `main.bean` that includes `2026/*.bean` wrote
    `2026/main.bean` into the books, exit 0, and the next check failed on a
    duplicate `open`. The ledgers are the working one, when it is not the
    target, and those `output.nearby_ledgers` finds around the target.
    """
    ctx = context.current()
    ledgers = output.nearby_ledgers(file.parent)
    if ctx.file is None:
        try:
            ledgers.insert(0, ctx.entry_file())
        except BeaError:
            pass
    for ledger in ledgers:
        claim = output.include_claim(file, ledger)
        if claim is not None:
            include, member = claim
            raise ConflictError(
                f'Init would create {file}, which would become part of an existing ledger: include "{include}" '
                f"in {member} matches that path. Choose a path outside its includes, or set up that ledger for "
                f"bea and coding agents without changing it: bea init --existing {shell_path(str(ledger))}. "
                "Nothing was created."
            )


def _refuse_shadowed_root(file: Path) -> None:
    """Refuse a new `main.bean` or `main.beancount` beside a root ledger with another name (w1/585).

    Cwd discovery reads the default name first, so `bea init .` beside
    `household.beancount` left every bare command in that folder reading the
    new empty ledger. The folder's roots are those `output.folder_roots`
    names: its ledger files that no other includes, or the ledger nearby that
    includes them. A folder that holds no ledger file is not refused; one that
    holds only an encrypted ledger is (w1/700).
    """
    found = output.folder_roots(file.parent)
    if found is None:
        return
    root = found.roots[0]
    if found.where == "including":
        holds = f"The ledger files in {file.parent} are part of the ledger whose root is {root}"
    elif found.roots[1:]:
        what = "ledger files" if found.unread else "root ledgers"
        holds = f"Already exists: {output.listed_roots(found.roots, whole=True)}, the {what} in {file.parent}"
    else:
        holds = f"Already exists: {root}, the root ledger in {file.parent}"
    raise ConflictError(
        f"{holds}. Init would create {file} and cwd discovery there would read it instead — choose a new "
        "path; init never shadows an existing root ledger. To set up that ledger for bea and coding agents "
        f"without changing it: bea init --existing {shell_path(str(root))}"
    )


def _folds_case(directory: Path) -> bool:
    """Whether names in this existing directory differ only by case and still name one file.

    On a case-insensitive volume `main.BEAN` is `main.bean`, so creating it
    takes the default name beside an existing `main.beancount`; where case
    counts it is just another file (w5/945). Probed on a name that exists.
    """
    try:
        for entry in directory.iterdir():
            swapped = entry.name.swapcase()
            if swapped != entry.name:
                return (directory / swapped).exists()
    except OSError:
        pass
    return False


def _existing_roots(directory: Path) -> list[Path]:
    """The root ledger `--existing` describes: named outright, or the one a directory holds.

    `--file` or a file argument names it; a directory goes through
    `_roots_in_directory`, whose several candidates the engine tells apart.
    Never guessed (w1/m42/t001). Refused as every other command refuses it,
    before the engine reads it (w1/528).
    """
    ctx = context.current()
    if ctx.file is not None:
        if directory != Path("."):
            raise UsageError("Choose either --file or an init directory, not both.")
        candidate, source = expand_path(ctx.file, "--file").absolute(), "--file"
    else:
        target = expand_path(directory, "init directory").absolute()
        # `.`, typed or not, is where cwd discovery looks, and named as it names it.
        source = "the working directory" if directory == Path(".") else "the init argument"
        try:
            folder = target.is_dir()
        except PermissionError:
            # Under a folder without search permission: refused below.
            folder = False
        if folder:
            candidates = _roots_in_directory(target)
            for candidate in candidates:
                _refuse_unloadable(candidate, source)
            return candidates
        candidate = target
    _refuse_unloadable(candidate, source)
    return [candidate]


def _refuse_unloadable(candidate: Path, source: str) -> None:
    """Refuse a root the engine could not load, or would load as another file."""
    try:
        present, regular = candidate.exists(), candidate.is_file()
    except PermissionError:
        # An ancestor without search permission (w5/793), as `--file` refuses it.
        context.refuse_unreadable_ledger(candidate, f" (from {source})", " Nothing was written.")
        raise
    if not present:
        raise UsageError(f"No ledger file at '{candidate}' (from {source}). Nothing was written.")
    if not regular:
        raise UsageError(f"Ledger path '{candidate}' (from {source}) is not a regular file. Nothing was written.")
    context.refuse_unreadable_ledger(candidate, f" (from {source})", " Nothing was written.")
    # As plain `init` does: the loader expands `$VAR` in a root path, so it
    # would describe another ledger than the one the agent files sit beside.
    context.refuse_expanding_ledger_path(str(candidate))


def _roots_in_directory(target: Path) -> list[Path]:
    """bea's own default names, else the one ledger file there that no other file includes.

    Several when an encrypted ledger there or above may include them: only the
    engine, which decrypts what it describes, can say which is the root (w1/700).
    """
    from cli.config import default_entry

    default = default_entry(target)
    if default is not None:
        return [default]
    # Suffixes in any case (w5/865), read from the include lines; the other
    # commands' directory hints name the same root (w1/361).
    roots = output.ledger_roots(target)
    if not roots:
        raise UsageError(f"No .bean or .beancount ledger in {target}. Name the root file: bea init --existing PATH.")
    if len(roots) > 1:
        # One root goes to the engine, whose `included_by` tells an overlay
        # from a root (w5/578); several may all be another ledger's leaves.
        above = output.including_ledgers(roots)
        if above:
            _refuse_included(f"The ledger files in {target} are", [str(path) for path in above])
        if not output.encrypted_ledger_around(target):
            _refuse_several(target, roots)
    return roots


def _refuse_several(target: Path, roots: list[Path]) -> NoReturn:
    """Ask which of a folder's ledger files is the root when no include line says so."""
    raise UsageError(
        f"{target} holds several ledger files that no other file includes ({output.listed_roots(roots)}) "
        f"and no main.bean. "
        f"Name the root: bea init --existing {shell_path(str(target))}/{shell_path(roots[0].name)}"
    )


def _refuse_included(subject: str, roots: list[str]) -> NoReturn:
    """Refuse to describe part of a ledger as the whole of it, naming the root that includes it (w1/486).

    The `AGENTS.md` written for a month file said the ledger was that one
    file with no open accounts, and told agents to put new entries there.
    """
    example = f"bea init --existing {shell_path(roots[0])}"
    if roots[1:]:
        raise UsageError(
            f"{subject} included by more than one root ledger ({', '.join(roots)}). "
            f"Name the root you mean, for example {example}. Nothing was written."
        )
    raise UsageError(
        f"{subject} included by {roots[0]}, the root of the ledger. "
        f"Run {example} to describe the whole ledger. Nothing was written."
    )


def _init_existing(directory: Path) -> None:
    """`bea init --existing`: describe a ledger bea did not create and write its agent files."""
    from cli.engine import launch

    ctx = context.current()
    candidates = _existing_roots(directory)
    # AGENTS.md and this output are plain text that can be kept and shared (w1/695).
    asked = ["describe", "--withhold-encrypted"]
    for candidate in candidates:
        asked += ["--file", str(candidate)]
    description = launch.helper_json(asked)
    included_by = description.pop("included_by", None)
    if "roots" in description:
        # Several are left once every include line is read.
        target = candidates[0].parent
        if included_by:
            _refuse_included(f"The ledger files in {target} are", included_by)
        _refuse_several(target, [Path(path) for path in description["roots"]])
    root = Path(description["root"]) if candidates[1:] else candidates[0]
    if included_by:
        _refuse_included(f"{root.name} is", included_by)
    # `PYTHONPATH=.` names the ledger's folder only from inside it.
    pythonpath = needs_pythonpath(description)
    folder, named = (f"cd {shell_path(str(root.parent))} && ", root.name) if pythonpath else ("", str(root))
    check = folder + check_command(named, pythonpath=pythonpath)
    items = existing_report.attention(description, check)
    try:
        agent_files = write_existing_agent_files(description, today=datetime.date.today().isoformat())
    except AgentFilesRefused as refused:
        # Not stdout's "Could not write output" (w1/481).
        raise refused.error(refused.says("nothing was written.")) from refused
    data: dict[str, Any] = {**description, "attention": items, "agent_files": agent_files}
    if ctx.json_output:
        output.emit(data, target=output.file_target(root))
        return
    unlisted = description["unlisted"]
    files = len(description["files"]) + unlisted["files"] + 1
    accounts = len(description["open_accounts"]) + unlisted["open_accounts"]
    currencies = ", ".join(description["operating_currencies"]) or (
        "operating currency not shown" if unlisted["operating_currencies"] else "no operating currency set"
    )
    output.success(
        f"Read {root.name}: {files} file{'s' if files != 1 else ''}, {accounts} open "
        f"account{'s' if accounts != 1 else ''}, {currencies}. No ledger file was changed."
    )
    _report_agent_files(data["agent_files"], Path(description["root"]).parent, root)
    if any(unlisted.values()):
        where = "here or in AGENTS.md" if agent_files["AGENTS.md"] == "created" else "here"
        _report_unlisted(unlisted, where, folder + every_account_command(named, pythonpath=pythonpath))
    # None when a plugin kept beside the ledger did not load: the report says
    # how to load it, and what the ledger reports then was not measured here.
    count = baseline_errors(description)
    if count:
        # Only an AGENTS.md this run wrote records the baseline (w1/263).
        asks = "; AGENTS.md asks agents to add none" if data["agent_files"]["AGENTS.md"] == "created" else ""
        output.note(f"The ledger loads with {count} error{'s' if count != 1 else ''} today{asks}.")
    for line in existing_report.render(items, check):
        # Paths and plugin names come from the user's files (w5/887), and a
        # path can hold a line break (w1/589).
        typer.echo(inert_line(line))


def _report_unlisted(unlisted: dict[str, int], where: str, every_account: str) -> None:
    """Say how much only an encrypted file declares: neither this output nor `AGENTS.md` names it (w1/695)."""
    nouns = {
        "files": ("included file", "included files"),
        "operating_currencies": ("operating currency", "operating currencies"),
        "open_accounts": ("open account", "open accounts"),
        "plugins": ("plugin", "plugins"),
    }
    counts = [f"{count} {nouns[kind][count != 1]}" for kind, count in unlisted.items() if count]
    lists = f" Every open account: {every_account}" if unlisted["open_accounts"] else ""
    output.note(f"Not named {where}, because {ENCRYPTED_ONLY}: {', '.join(counts)}.{lists}")


def _report_agent_files(result: dict[str, str], folder: Path, ledger: Path) -> None:
    """Say which agent files were written and which already existed.

    A CLAUDE.md bea did not write gets the `bea doctor guidance` import check,
    so a user learns when Claude Code will not read AGENTS.md (w1/263). A kept
    AGENTS.md with no CLAUDE.md gets the bridge as a next step, not written
    unasked (w1/389). A name holding a dangling link or a folder is named as
    what it is, with the step `doctor guidance` gives for it (w1/484).
    """
    made = [name for name, state in result.items() if state == "created"]
    if made:
        output.success(f"Wrote {' and '.join(made)} beside the ledger.")
    agents, claude = folder / "AGENTS.md", folder / "CLAUDE.md"
    bridge = "add a CLAUDE.md containing exactly @AGENTS.md."
    if result["AGENTS.md"] in UNREADABLE_ENTRIES:
        what, fix = entry_problem(agents, f"run: bea init --existing {shell_path(str(ledger))}")
        output.note(f"AGENTS.md {what}, so no agent file was written. {fix}")
    elif result["AGENTS.md"] == "kept":
        if claude.is_file():
            then = ""
        elif entry_state(claude) in UNREADABLE_ENTRIES:
            what, fix = entry_problem(claude, bridge)
            then = f" CLAUDE.md {what}. {fix}"
        else:
            then = f" For Claude Code, {bridge}"
        output.note(f"AGENTS.md already exists; left unchanged, and CLAUDE.md was not written.{then}")
    elif result["CLAUDE.md"] == "kept":
        output.note("CLAUDE.md already exists; left unchanged.")
    elif result["CLAUDE.md"] in UNREADABLE_ENTRIES:
        what, fix = entry_problem(claude, bridge)
        output.note(f"CLAUDE.md {what}, so Claude Code does not read AGENTS.md. {fix}")
    if result["CLAUDE.md"] != "created" and claude.is_file() and not claude_reads_agents(claude, folder / "AGENTS.md"):
        output.note(
            "CLAUDE.md does not import AGENTS.md, so Claude Code reads different instructions than other agents. "
            "Add a line containing exactly @AGENTS.md."
        )


def init(
    directory: Annotated[Path, typer.Argument(help="New ledger directory, or a .bean/.beancount file")] = Path("."),
    currency: Annotated[
        str | None,
        typer.Option("--currency", "-c", help="Operating currency, e.g. USD or EUR", autocompletion=complete_currency),
    ] = None,
    date: Annotated[
        str | None,
        typer.Option("--date", help="Earliest history/opening date YYYY-MM-DD; prompts interactively, otherwise today"),
    ] = None,
    opening_balance: Annotated[
        list[str] | None,
        typer.Option("--opening-balance", help="'ACCOUNT NUMBER' in the operating currency; repeat for each account"),
    ] = None,
    preset: Annotated[
        str | None,
        typer.Option(
            "--preset",
            help="Setup-catalog preset id, e.g. personal@1 (ADR026); replaces the fixed chart",
            autocompletion=complete_preset,
        ),
    ] = None,
    title: Annotated[str | None, typer.Option("--title", help="Ledger title; only with --preset")] = None,
    module: Annotated[
        list[str] | None,
        typer.Option(
            "--module",
            help="Also track investments@1, rental-property@1, or side-business@1 in a --preset personal@1 ledger; "
            "repeat for each",
            autocompletion=complete_module,
        ),
    ] = None,
    property_name: Annotated[
        str | None,
        typer.Option("--property-name", help="Account name for the rental property, e.g. OakSt (default Property1)"),
    ] = None,
    agent_files: Annotated[
        bool,
        typer.Option(
            "--agent-files",
            help="Also write AGENTS.md (and a CLAUDE.md that imports it) for coding agents; "
            "an existing file is never replaced",
        ),
    ] = False,
    existing: Annotated[
        bool,
        typer.Option(
            "--existing",
            help="Set up a ledger bea did not create: describe it and write AGENTS.md and CLAUDE.md beside its "
            "root; no ledger file is changed. This loads the ledger, which runs its plugins: use it only on books "
            "you trust",
        ),
    ] = False,
) -> None:
    """Create main.bean with common accounts.

    Optional opening balances included. For unattended use:
    bea --no-input init books --currency USD.
    Credit card debt uses a negative opening balance.
    New ledger files are private (0600 on POSIX); chmod explicitly to share.
    With --existing, describe an existing ledger instead and write only its agent files.
    """
    from cli.config import DEFAULT_ENTRY_FILE_FALLBACKS
    from cli.engine import launch

    ctx = context.current()
    if existing:
        new_ledger_options = {
            "--currency": currency,
            "--date": date,
            "--opening-balance": opening_balance,
            "--preset": preset,
            "--title": title,
            "--module": module,
            "--property-name": property_name,
        }
        given = [name for name, value in new_ledger_options.items() if value is not None]
        if given:
            raise UsageError(
                f"{', '.join(given)} only {'applies' if len(given) == 1 else 'apply'} to a new ledger; "
                "--existing describes the ledger as it is. Nothing was written."
            )
        _init_existing(directory)
        return
    if ctx.file is not None:
        if directory != Path("."):
            raise UsageError("Choose either --file or an init directory, not both.")
        file = expand_path(ctx.file, "--file").absolute()
    else:
        directory = expand_path(directory, "init directory").absolute()
        try:
            directory_is_dir = directory.is_dir()
        except OSError:
            # Unstatable, so uncreatable under: the engine's creation check
            # reports it (w5/793, w5/795).
            directory_is_dir = False
        file = (
            directory
            if directory.suffix in {".bean", ".beancount"} and not directory_is_dir
            else directory / "main.bean"
        )
    # Before anything is created: every later command refuses such a path
    # (w5/315), and `$HOME/books` left an empty `./$HOME/books/` behind (w5/579).
    context.refuse_expanding_ledger_path(str(file))
    try:
        if ctx.file is not None and file.is_dir():
            raise UsageError(
                f"Ledger path '{file}' (from --file) is a directory; expected a ledger file. "
                f"Use bea init {shlex.quote(str(file))} for a directory target, "
                f"or --file {shlex.quote(str(file / 'main.bean'))} for a file target."
            )
        if file.exists() or file.is_symlink():
            raise ConflictError(
                f"Already exists: {file}. Choose a new path; init never overwrites a ledger. "
                f"To set up this ledger for bea and coding agents without changing it: "
                f"bea init --existing {shell_path(str(file))}"
            )
        # Refuse shadowing a sibling default root ledger (cwd discovery prefers main.bean).
        default_names = {name.name for name in DEFAULT_ENTRY_FILE_FALLBACKS}
        discovered = file.name in default_names or (file.name.casefold() in default_names and _folds_case(file.parent))
        if discovered:
            for sibling_name in DEFAULT_ENTRY_FILE_FALLBACKS:
                sibling = file.with_name(sibling_name.name)
                if sibling == file:
                    continue
                if sibling.exists() or sibling.is_symlink():
                    # `--existing` cannot read a dangling link or a folder of that name (w1/677).
                    adopt = (
                        " To set up that ledger for bea and coding agents without changing it: "
                        f"bea init --existing {shell_path(str(sibling))}"
                        if sibling.is_file()
                        else ""
                    )
                    raise ConflictError(
                        f"Already exists: {sibling}. Init would create {file} and cwd discovery "
                        f"would prefer main.bean over main.beancount — choose a new path; init never "
                        f"shadows an existing root ledger.{adopt}"
                    )
        _refuse_joining_ledger(file)
        if discovered:
            _refuse_shadowed_root(file)
    except OSError:
        # Unstatable (an ancestor without search permission, a symlink
        # loop, an overlong or illegal name): nothing here can be checked,
        # and nothing can be created under it either, so the engine's
        # creation check reports it (w5/793, w5/795).
        pass
    _refuse_uncreatable(file)
    # Every option is checked before the first question, naming itself: a bad
    # `--date` or `--opening-balance` was refused only after the prompts were
    # answered, as `Invalid value: …` with no option named (w5/588).
    check_currency = _currency if preset is None else preset_currency
    if currency is not None:
        try:
            currency = check_currency(currency)
        except typer.BadParameter as exc:
            raise UsageError(f"--currency {currency!r}: {exc.message}") from None
    given_day = None
    if date is not None:
        try:
            given_day = parse_date(date)
        except typer.BadParameter as exc:
            raise UsageError(f"--date {date!r}: {exc.message}") from None
    preset_accounts: tuple[str, ...] | None = None
    if preset is not None:
        preset_accounts = _preset_accounts(preset)
    elif title is not None:
        raise UsageError("--title is only meaningful with --preset. Nothing was created.")
    if title is not None:
        title = preset_title(title)
    added = module_accounts(preset, module, property_name).accounts
    allowed_opening = (*preset_accounts, *added) if preset_accounts is not None else _ACCOUNTS
    balances: dict[str, Decimal] = {}
    # Unsigned positive liability openings; the `+` that marks a deliberate
    # credit is gone once the number is parsed.
    in_credit: list[str] = []
    for balance in opening_balance or []:
        account, number = _opening_balance_parts(
            balance,
            currency,
            allowed_opening,
            check_currency,
            preset=preset,
            day=given_day or datetime.date.today(),
        )
        if account in balances:
            raise UsageError(f"--opening-balance {balance!r}: Opening balance specified twice for {account}.")
        try:
            balances[account] = _opening_amount(number)
        except typer.BadParameter as exc:
            raise UsageError(f"--opening-balance {balance!r}: {exc.message}") from None
        if account.startswith("Liabilities:") and balances[account] > 0 and not number.startswith("+"):
            in_credit.append(account)
    prompted = currency is None
    if currency is None:
        if not ctx.can_prompt:
            raise UsageError("Choose an operating currency with --currency USD (or EUR, etc.).")
        currency = ctx.prompt("Operating currency", default="USD", value_proc=check_currency)
    currency = check_currency(currency)
    warnings = []
    if not re.fullmatch(r"[A-Z]{3}", currency):
        warnings.append(
            f"Operating currency {currency!r} is a valid Beancount symbol but is not three uppercase letters. "
            "Check for a typo (for example, USD). Custom and crypto symbols are supported."
        )
        if prompted:
            # Beside the answer it is about, before the next question, so a
            # typo can be caught before the ledger exists.
            output.note(warnings[-1])
    noted = len(warnings) if prompted else 0
    warnings += [_in_credit_warning(account, balances[account], currency) for account in in_credit]
    if date is None and ctx.can_prompt:
        day = ctx.prompt(
            "Earliest date you will record (opening balances must be as of this date)",
            default=datetime.date.today().isoformat(),
            value_proc=parse_date,
        )
    else:
        day = given_day or datetime.date.today()
    if ctx.can_prompt and opening_balance is None and preset is None:
        balances["Assets:Checking"] = ctx.prompt(
            f"Checking opening balance on {day} (negative for an overdraft)",
            default="0",
            value_proc=_prompted_opening_amount(currency),
        )

    argv = ["init", "--file", str(file), "--currency", currency, "--date", day.isoformat()]
    if preset is not None:
        argv += ["--preset", preset]
        if title is not None:
            argv += ["--title", title]
        for module_id in module or []:
            argv += ["--module", module_id]
        if property_name is not None:
            argv += ["--property-name", property_name]
    for account, amount in balances.items():
        # A preset keeps a confirmed zero as a zero assertion; the fixed
        # template only ever posts nonzero openings (w5/876).
        if amount or preset is not None:
            argv += ["--opening-balance", f"{account} {amount:f}"]
    data = launch.helper_json(argv, writes=True)
    if warnings:
        data["warnings"] = warnings
    # A preset may open nothing; only a result without the key is the fixed chart.
    accounts = list(data["accounts"]) if "accounts" in data else list(_ACCOUNTS)
    created = f"Created {file} with {len(accounts)} accounts in {currency}."
    if agent_files:
        try:
            data["agent_files"] = write_agent_files(file, currency, accounts)
        except AgentFilesRefused as refused:
            # The ledger stands; say so, and how to write the pair (w1/481).
            data["agent_files"] = refused.outcome
            if not ctx.json_output:
                for warning in warnings[noted:]:
                    output.note(warning)
            raise refused.error(
                f"{created} {refused.says('no agent file was written.')} "
                f"Write them with: bea init --existing {shell_path(str(file))}",
                result=data,
            ) from refused
    if ctx.json_output:
        output.emit(data, target=output.file_target(file))
    else:
        for warning in warnings[noted:]:
            output.note(warning)
        output.success(created)
        if agent_files:
            _report_agent_files(data["agent_files"], file.parent, file)
        try:
            shown = f"~/{file.relative_to(Path.home())}"
        except ValueError:
            shown = str(file)
        # Use the same target in every hint. A custom filename needs --file,
        # as does BEA_FILE overriding discovery after the suggested cd.
        bea = f"bea --file {shell_path(shown)}" if os.environ.get("BEA_FILE") or file.name != "main.bean" else "bea"
        if bea != "bea":
            next_command = f"{bea} check"
        elif _in_working_directory(file):
            next_command = "bea check"
        else:
            next_command = f"cd {shell_path(shown.rpartition('/')[0])} && bea check"
        typer.echo(f"Next: {next_command}")
        if accounts:
            # The preset builder opens accounts the day before the boundary when it posts an opening balance.
            typer.echo(
                f"Accounts open on {data.get('opened', day)}. To record earlier history, edit their open dates; "
                "new ledgers can use init --date YYYY-MM-DD."
            )
            typer.echo(f"Record purchases with {bea} add transaction, or preview a bank export with {bea} import.")
        else:
            # add transaction and import both refuse an account that is not open (w1/450).
            typer.echo(
                f"Open the accounts you need first, for example {bea} add open --account Assets:Checking "
                f"--currency {shlex.quote(currency)} --date {day.isoformat()}; "
                f"then record purchases with {bea} add transaction or preview a bank export with {bea} import."
            )

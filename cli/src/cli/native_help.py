"""Pinned upstream interfaces, available without provisioning or frontend imports."""

from __future__ import annotations

import json
import re
from functools import cache
from pathlib import Path


@cache
def _commands() -> dict[str, str]:
    data = json.loads((Path(__file__).parent / "engine/native-help.json").read_text())
    return dict(data["commands"])


#: Options bea reads out of the forwarded arguments itself. They are not
#: declared parameters, so this text is the only place help, the generated
#: reference and shell completion can list them; keep it in step with the
#: command's own parsing.
_BEA_OPTIONS = {
    "price": (
        "bea options (bea price export; read by bea, not forwarded):\n\n\b\n"
        "  -o, --output DIR  Export into DIR (default: <ledger>-export/ beside the ledger).\n"
        "  --allow-errors    Export even when a managed source is unavailable (its marker only)\n"
        "                    or a URL include was refused (written as a comment).\n"
        "  --force           Overwrite files already at the paths the export writes."
    ),
    "example": ("bea options (read by bea, not forwarded):\n\n\b\n  --force  Overwrite an existing -o/--output file."),
    "treeify": (
        "bea options (read by bea, not forwarded):\n\n\b\n"
        "  --force  Overwrite an existing .bean/.beancount file named by -o/--output."
    ),
}


#: One option a help text lists: its names, and the first sentence of its help.
Declared = tuple[tuple[str, ...], str]

# Click and argparse both list an option on a line indented two spaces that
# starts with its names; its help follows after two spaces, or on the more
# deeply indented lines below.
_OPTION_LINE = re.compile(r"  (-[^ ].*?)(?: {2,}(.*))?")
_NAMES = re.compile(r"(?:^|, )(--?[A-Za-z][\w-]*)")


def _declared(text: str) -> tuple[Declared, ...]:
    """The options a help text declares, read from its option lines and not its prose.

    Prose that mentions an option is not a declaration: Beangulp archive's
    description names a `--force` it does not take, and bean-price's breaks
    `--update-rate` across two lines.
    """
    options: list[tuple[tuple[str, ...], list[str]]] = []
    help_lines: list[str] | None = None
    for line in text.splitlines():
        match = _OPTION_LINE.fullmatch(line)
        if match:
            help_lines = [match.group(2) or ""]
            options.append((tuple(_NAMES.findall(match.group(1))), help_lines))
        elif help_lines is not None and line.startswith("   ") and line.strip():
            help_lines.append(line)
        else:
            help_lines = None
    declared = []
    for names, lines in options:
        summary = re.split(r"(?<=\.) ", " ".join(" ".join(lines).split()), maxsplit=1)[0]
        declared.append((names, re.sub(r" \(default: .*", "", summary)))
    return tuple(declared)


@cache
def native_declared(command: str) -> tuple[Declared, ...]:
    """The options a forwarded upstream command defines, read from its pinned help."""
    return _declared(_commands().get(command, ""))


@cache
def bea_declared(command: str) -> tuple[Declared, ...]:
    """The options bea reads out of `command`'s forwarded arguments itself, as its help lists them.

    For `price` these are `price export`'s.
    """
    return _declared(_BEA_OPTIONS.get(command, ""))


@cache
def native_options(command: str) -> frozenset[str]:
    """The option names a forwarded upstream command defines, read from its pinned help."""
    return frozenset(name for names, _ in native_declared(command) for name in names)


@cache
def native_value_options(command: str) -> frozenset[str]:
    """The option names of a forwarded upstream command that take a value, read from its pinned help.

    Help lists such an option with its metavar, `-d DATE, --date DATE`; Click
    gives it to the last spelling only, `-o, --output FILE`, so the metavar
    marks every name on the line.
    """
    names: set[str] = set()
    for line in _commands().get(command, "").splitlines():
        match = _OPTION_LINE.fullmatch(line)
        if match and any(" " in spelling for spelling in match.group(1).split(", ")):
            names.update(_NAMES.findall(match.group(1)))
    return frozenset(names)


def native_help(command: str) -> str:
    """Append upstream usage verbatim while keeping bea's own options above it."""
    note = "Native interface (arguments/options are forwarded by bea):"
    if command == "check":
        note = "Native interface: FILENAME comes from bea --file; use global --json for bea's JSON envelope."
    if command == "price":
        note = (
            "Native interface (arguments/options are forwarded by bea): with no sources and no -e, "
            "the source is the ledger bea reads (bea --file, BEA_FILE, or ./main.bean)."
        )
    own = _BEA_OPTIONS.get(command)
    if own is not None:
        note = own + "\n\n" + note
    return note + "\n\n\b\n" + _commands()[command].replace("\n\n", "\n\n\b\n")

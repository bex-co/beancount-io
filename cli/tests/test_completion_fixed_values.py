"""Every parameter with a fixed vocabulary completes its values, and fish gets one candidate per line (w5/421).

`--format`, `--shell`, `--booking`, `--flag`, `engine enable` and the `price`
verbs completed as file names, and Typer's fish formatter wrapped long option
help onto lines without a tab, which fish offered as candidates. Driven
through the Click/Typer completion protocol; nothing is installed.

In bash the `--flag` value `*` still became the folder's file names: Typer's
script globs its candidates, and bash globs the inserted word again when the
command runs. Bash gets the value backslash-escaped instead (w1/404), checked
in a real `bash --norc`.

`list transaction --flag`, the filter for the review queue `bea import` leaves,
had no completion at all and still offered file names (w1/412).

`--conversion`, `--preset`, `--module`, the preset `--currency` and
`import --delimiter` still did too (w1/483): the cases here were a hand list,
and an option missing from it went unnoticed. The parameters are now walked
from the command tree. Each one that offers words is driven through the real
zsh and bash protocols, and each one that still falls back to file names must
take free text, a number or a file name (`FREE_TEXT`), so a plain-string
option with a fixed vocabulary fails here the day it is added.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest
import typer

from cli.main import app

ROOT = Path(__file__).resolve().parents[1]
BEA = shutil.which("bea", path=str(ROOT / ".venv" / "bin"))
BASH = shutil.which("bash")

pytestmark = pytest.mark.skipif(BEA is None, reason="needs the bea console script")

#: Parameters whose value is the user's own text, a number or a file name,
#: and so rightly completes as file names. A new one that takes a fixed set of
#: words belongs in a `typer` choice or `cli.completion.fixed_values`, not here.
FREE_TEXT = {
    # Accounts, commodities, amounts and dates of the user's own ledger.
    *"account accounts --account --default-account --pad-from --currency --amount --opening-balance".split(),
    *"--posting --date --pad-date --from-date --to-date --time".split(),
    # Words the user writes or picks out of their ledger.
    *"--payee --narration narration_arg --comment --description --title --tag --link --meta --type".split(),
    *"--value --search --id --id-key --property-name query_string question name full_name".split(),
    # Import settings for the user's own files and importers.
    *"--csv --date-format --importer".split(),
    # Numbers.
    *"--limit --page --prefix-width --num-width --currency-column".split(),
    # File names taken as plain strings.
    *"ledger --filename --source".split(),
}


def _name(param: Any) -> str:
    return str(param.opts[0] if param.param_type_name == "option" else param.name)


def _walk(command: Any, path: tuple[str, ...], words: dict[tuple[str, ...], list[str]], free: set[str]) -> None:
    """Sort every visible parameter that takes a value: the words it offers, or none.

    `words` is keyed by the command line that precedes the value, ready to
    complete, so an argument after other arguments gets a placeholder for each.
    """
    ctx = typer.Context(command, info_name=path[-1] if path else "bea")
    arguments = 0
    for param in command.params:
        if getattr(param, "hidden", False) or getattr(param, "is_flag", False):
            continue
        is_option = param.param_type_name == "option"
        line = (*path, param.opts[0]) if is_option else (*path, *["x"] * arguments)
        arguments += not is_option
        if param.type.name == "path":
            continue
        offered = [item.value for item in param.shell_complete(ctx, "")]
        if offered:
            words[line] = offered
        else:
            free.add(_name(param))
    if hasattr(command, "list_commands"):
        for name in command.list_commands(ctx):
            sub = command.get_command(ctx, name)
            if sub is not None and not sub.hidden:
                _walk(sub, (*path, name), words, free)


VOCABULARIES: dict[tuple[str, ...], list[str]] = {}
FALLS_BACK: set[str] = set()
_walk(typer.main.get_command(app), (), VOCABULARIES, FALLS_BACK)


def _run(env: dict[str, str]) -> str:
    base = {k: v for k, v in os.environ.items() if k not in ("COLUMNS", "TERMINAL_WIDTH")}
    assert BEA is not None
    return subprocess.run(
        [BEA],
        env={**base, "BEA_NO_UPDATE_NOTIFIER": "1", **env},
        capture_output=True,
        text=True,
        timeout=60,
        stdin=subprocess.DEVNULL,
    ).stdout


def _complete(shell: str, line: str) -> str:
    env = {"_BEA_COMPLETE": f"complete_{shell}", "_TYPER_COMPLETE_ARGS": line}
    if shell == "fish":
        env["_TYPER_COMPLETE_FISH_ACTION"] = "get-args"
    return _run(env)


def _zsh_values(line: tuple[str, ...]) -> list[str] | None:
    """The values zsh is offered for the next word, or None where it falls back to `_files`."""
    out = _complete("zsh", " ".join(("bea", *line, "")))
    if out.strip() == "_files":
        return None
    body = out.strip().removeprefix("_arguments '*: :((").removesuffix("))'")
    candidates = [re.match(r'"((?:[^"]|"")*)"', row) for row in body.splitlines()]
    assert all(candidates), out
    return [m.group(1).replace('""', '"').replace("''", "'") for m in candidates if m]


def _bash_values(line: tuple[str, ...]) -> list[str]:
    """The values bash is offered for the next word, as the script passes COMP_WORDS, backslashes removed."""
    words = ("bea", *line, "")
    out = _run({"_BEA_COMPLETE": "complete_bash", "COMP_WORDS": " ".join(words), "COMP_CWORD": str(len(words) - 1)})
    return [re.sub(r"\\(.)", r"\1", row) for row in out.splitlines()]


def test_the_walk_reaches_every_vocabulary() -> None:
    # A walk that found nothing would make the checks below vacuous.
    assert {
        ("--shell",),
        ("query", "--format"),
        ("add", "open", "--booking"),
        ("add", "transaction", "--flag"),
        ("update", "transaction", "--flag"),
        ("list", "transaction", "--flag"),
        ("list", "transaction", "--sort"),
        ("engine", "enable"),
        ("balance", "--conversion"),
        ("report", "holdings", "--conversion"),
        ("report", "holdings", "--group-by"),
        ("report", "income-statement", "--interval"),
        ("init", "--preset"),
        ("init", "--module"),
        ("init", "--currency"),
        ("cloud", "ledger", "create", "--preset"),
        ("cloud", "ledger", "create", "--module"),
        ("cloud", "ledger", "create", "--currency"),
        ("import", "--delimiter"),
    } <= set(VOCABULARIES)


def test_only_free_text_completes_as_file_names() -> None:
    # Equal sets: a fixed-vocabulary option left without completion fails the
    # first comparison, and a name kept here after its option gained words, or
    # went away, fails the second.
    assert FALLS_BACK - FREE_TEXT == set()
    assert FREE_TEXT - FALLS_BACK == set()


@pytest.mark.parametrize("line", list(VOCABULARIES), ids=lambda line: " ".join(line) or "bea")
def test_every_vocabulary_completes_in_zsh_and_bash(line: tuple[str, ...]) -> None:
    assert _zsh_values(line) == VOCABULARIES[line]
    assert _bash_values(line) == VOCABULARIES[line]


def test_each_new_vocabulary_is_what_its_validator_accepts() -> None:
    from bea_engine.report import CONVERSIONS
    from cli.api.rest_client.models.create_ledger_body_setup_type_0_preset import CreateLedgerBodySetupType0Preset
    from cli.csv_mapper import parse_delimiter

    engine = ROOT / "src" / "bea_engine"
    catalog = json.loads((engine / "setup_catalog.json").read_text(encoding="utf-8"))
    presets = [preset["id"] for preset in catalog["presets"]]
    modules = [module["id"] for module in catalog["modules"]]
    currencies = json.loads((engine / "setup_currencies.json").read_text(encoding="utf-8"))["supportedCurrencies"]
    for command in (("init",), ("cloud", "ledger", "create")):
        assert VOCABULARIES[(*command, "--preset")] == presets
        assert VOCABULARIES[(*command, "--module")] == modules
        assert VOCABULARIES[(*command, "--currency")] == currencies
    # `cloud ledger create` checks --preset against the REST contract's enum.
    assert sorted(presets) == sorted(str(member) for member in CreateLedgerBodySetupType0Preset)
    # Every report that takes --conversion, wherever the tree has one.
    conversions = {line[:-1] for line, words in VOCABULARIES.items() if line[-1] == "--conversion"}
    assert {("balance",), ("report", "balance-sheet"), ("report", "register")} <= conversions
    for command in conversions:
        assert VOCABULARIES[(*command, "--conversion")] == list(CONVERSIONS)
    delimiters = VOCABULARIES[("import", "--delimiter")]
    assert sorted(parse_delimiter(word) for word in delimiters) == sorted([",", ";", "\t", "|"])


@pytest.mark.parametrize(
    ("line", "values"),
    [
        ("bea query --format c", ["csv"]),
        ("bea report balance-sheet -x at_", ["at_cost", "at_value"]),
        ("bea init --preset personal@1 --module r", ["rental-property@1"]),
    ],
)
def test_a_prefix_narrows_the_values(line: str, values: list[str]) -> None:
    candidates = "\n".join(f'"{value}"' for value in values)
    assert _complete("zsh", line).strip() == f"_arguments '*: :(({candidates}))'"


def test_the_price_verbs_complete() -> None:
    offered = _complete("zsh", "bea price ")
    for verb in ("status", "refresh", "export"):
        assert f'"{verb}":' in offered, offered


def test_fish_gets_one_candidate_per_line() -> None:
    lines = [line for line in _complete("fish", "bea list transaction --").splitlines() if line]
    assert lines
    assert all("\t" in line for line in lines), [line for line in lines if "\t" not in line]


# Each line: the candidates bash keeps in COMPREPLY. The last line runs the
# first `--flag` candidate the way bash runs a completed command line.
_BASH_COMPLETIONS = r"""
eval "$(bea --show-completion --shell bash)"
offer() { COMP_WORDS=("$@"); COMP_CWORD=$(($# - 1)); _bea_completion bea; echo "${COMPREPLY[*]}"; }
offer bea query --format ''
offer bea add transaction --flag ''
offer bea update transaction --flag ''
offer bea list transaction --flag ''
eval "set -- --flag ${COMPREPLY[0]}"
echo "$# $2"
"""


@pytest.mark.skipif(BASH is None, reason="needs bash")
def test_bash_keeps_the_flag_values_literal_in_a_folder_of_files(tmp_path: Path) -> None:
    for name in ("AGENTS.md", "CLAUDE.md", "main.bean"):
        (tmp_path / name).touch()
    assert BASH is not None and BEA is not None
    env = {**os.environ, "PATH": f"{Path(BEA).parent}{os.pathsep}{os.environ['PATH']}", "BEA_NO_UPDATE_NOTIFIER": "1"}
    result = subprocess.run(
        [BASH, "--norc", "--noprofile", "-c", _BASH_COMPLETIONS],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == ["text csv beancount", r"\* !", r"\* !", r"\* !", "2 *"], result.stderr

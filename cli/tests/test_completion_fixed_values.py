"""Options with a fixed vocabulary complete their values, and fish gets one candidate per line (w5/421).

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
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

BEA = shutil.which("bea", path=str(Path(__file__).resolve().parents[1] / ".venv" / "bin"))
BASH = shutil.which("bash")

pytestmark = pytest.mark.skipif(BEA is None, reason="needs the bea console script")


def _complete(shell: str, line: str) -> str:
    env = {k: v for k, v in os.environ.items() if k not in ("COLUMNS", "TERMINAL_WIDTH")}
    env.update(_BEA_COMPLETE=f"complete_{shell}", _TYPER_COMPLETE_ARGS=line, BEA_NO_UPDATE_NOTIFIER="1")
    if shell == "fish":
        env["_TYPER_COMPLETE_FISH_ACTION"] = "get-args"
    assert BEA is not None
    return subprocess.run([BEA], env=env, capture_output=True, text=True, timeout=60, stdin=subprocess.DEVNULL).stdout


@pytest.mark.parametrize(
    ("line", "values"),
    [
        ("bea query --format ", ["text", "csv", "beancount"]),
        ("bea --shell ", ["bash", "zsh", "fish", "powershell", "pwsh"]),
        ("bea add open --booking ", ["STRICT", "STRICT_WITH_SIZE", "NONE", "FIFO", "LIFO", "HIFO"]),
        ("bea add transaction --flag ", ["*", "!"]),
        ("bea update transaction --flag ", ["*", "!"]),
        ("bea list transaction --flag ", ["*", "!"]),
        ("bea engine enable ", ["beangulp", "beanprice"]),
        ("bea price ", ["status", "refresh", "export"]),
    ],
    ids=["format", "shell", "booking", "flag", "update-flag", "list-flag", "engine-enable", "price"],
)
def test_a_fixed_vocabulary_completes_its_values(line: str, values: list[str]) -> None:
    offered = _complete("zsh", line)
    assert "_files" not in offered
    for value in values:
        assert f'"{value}"' in offered, offered


def test_a_prefix_narrows_the_values() -> None:
    assert _complete("zsh", "bea query --format c").strip() == """_arguments '*: :(("csv"))'"""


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

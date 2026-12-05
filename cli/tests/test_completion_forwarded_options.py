"""After a forwarding command, an option prefix completes the options its `--help` lists (w1/523).

`check`, `example`, `treeify`, `price`, the `doctor` operations and the
`ingest` steps forward their arguments to an upstream tool, so neither bea's
own options there (`--force`, `price export -o/--allow-errors/--force`) nor the
upstream's (`--seed`, `--no-cache`, …) are declared to Click. Completion
offered `--help` alone, and a prefix such as `--se` fell back to file names.

Every forwarding command in the tree is completed in-process and compared with
the option lines of its rendered `--help`, so an option that help lists and
completion misses (or the reverse) fails here, whichever command gains it.
The note's own lines are then driven through the zsh, bash, fish and
PowerShell protocols, and through a real `bash --norc`. Nothing is installed.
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
from typer._completion_classes import BashComplete
from typer.testing import CliRunner

from cli.main import app
from cli.native_command import ForwardingCommand

ROOT = Path(__file__).resolve().parents[1]
BEA = shutil.which("bea", path=str(ROOT / ".venv" / "bin"))
BASH = shutil.which("bash")
CLI = typer.main.get_command(app)
runner = CliRunner()


def _walk(command: Any, path: tuple[str, ...], found: list[tuple[str, ...]]) -> None:
    if isinstance(command, ForwardingCommand):
        found.append(path)
    if hasattr(command, "list_commands"):
        ctx = typer.Context(command, info_name=path[-1] if path else "bea")
        for name in command.list_commands(ctx):
            sub = command.get_command(ctx, name)
            if sub is not None:
                _walk(sub, (*path, name), found)


FORWARDING: list[tuple[str, ...]] = []
_walk(CLI, (), FORWARDING)


def _help_options(path: tuple[str, ...]) -> dict[str, set[str]]:
    """The names on each option line of `bea <path> --help`: Click's, bea's own, and the native tool's."""
    result = runner.invoke(app, [*path, "--help"])
    assert result.exit_code == 0, result.output
    sections: dict[str, set[str]] = {"click": set(), "bea": set(), "native": set()}
    section = "click"
    for line in result.output.splitlines():
        text = line.strip()
        if text.startswith("bea options"):
            section = "bea"
        elif text.startswith("Native interface"):
            section = "native"
        elif text.startswith("-"):
            declaration = re.split(r" {2,}", text)[0]
            sections[section] |= set(re.findall(r"(?:^|, )(--?[A-Za-z][\w-]*)", declaration))
    return sections


def _offered(path: tuple[str, ...], incomplete: str = "-") -> set[str]:
    completion = BashComplete(CLI, {}, "bea", "_BEA_COMPLETE")
    return {item.value for item in completion.get_completions(list(path), incomplete)}


def test_the_walk_reaches_every_forwarding_command() -> None:
    expected = {("check",), ("example",), ("treeify",), ("price",), ("doctor", "lex"), ("doctor", "region")}
    assert expected | {("ingest", "extract"), ("ingest", "archive")} <= set(FORWARDING)
    # Completion finds a command's upstream options under its command path.
    pinned = json.loads((ROOT / "src/cli/engine/native-help.json").read_text())["commands"]
    assert {" ".join(path) for path in FORWARDING} <= set(pinned)


@pytest.mark.parametrize("path", FORWARDING, ids=" ".join)
def test_an_option_prefix_offers_every_option_help_lists(path: tuple[str, ...]) -> None:
    listed = _help_options(path)
    assert listed["native"], "the walk would check nothing upstream defines"
    if path == ("price",):
        # bea's own options are `price export`'s; bare `price` forwards to bean-price.
        assert _offered(path) == listed["click"] | listed["native"]
        assert _offered(("price", "export")) == listed["click"] | listed["bea"]
        assert _offered(("price", "status")) == _offered(("price", "refresh")) == listed["click"]
    else:
        assert _offered(path) == listed["click"] | listed["bea"] | listed["native"]


def test_prose_naming_an_option_is_not_offered() -> None:
    # Beangulp archive's description names a `--force` it does not take, and
    # bean-price's help breaks `--update-rate` across a line as `--update-`.
    assert "--force" not in _offered(("ingest", "archive"))
    assert "--update-" not in _offered(("price",))


def _run(env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    base = {k: v for k, v in os.environ.items() if k not in ("COLUMNS", "TERMINAL_WIDTH")}
    assert BEA is not None
    return subprocess.run(
        [BEA],
        env={**base, "BEA_NO_UPDATE_NOTIFIER": "1", **env},
        capture_output=True,
        text=True,
        timeout=60,
        stdin=subprocess.DEVNULL,
    )


def _candidates(shell: str, line: str) -> list[str] | None:
    """What `shell` is offered for the last word of `line`, or None where it falls back to file names."""
    words = line.split(" ")
    if shell == "bash":
        out = _run({"_BEA_COMPLETE": "complete_bash", "COMP_WORDS": line, "COMP_CWORD": str(len(words) - 1)})
        return [row for row in out.stdout.splitlines() if row] or None
    env = {"_BEA_COMPLETE": f"complete_{shell}", "_TYPER_COMPLETE_ARGS": line}
    if shell == "fish":
        if _run({**env, "_TYPER_COMPLETE_FISH_ACTION": "is-args"}).returncode != 0:
            return None
        out = _run({**env, "_TYPER_COMPLETE_FISH_ACTION": "get-args"}).stdout
        return [row.split("\t")[0] for row in out.splitlines()]
    if shell == "powershell":
        env["_TYPER_COMPLETE_WORD_TO_COMPLETE"] = words[-1]
        out = _run(env).stdout
        return [row.split(":::")[0] for row in out.splitlines() if row] or None
    out = _run(env).stdout.strip()
    if out == "_files":
        return None
    return re.findall(r'^"((?:[^"]|"")*)"', out.removeprefix("_arguments '*: :(("), re.MULTILINE)


SHELLS = ("zsh", "bash", "fish", "powershell")


@pytest.mark.skipif(BEA is None, reason="needs the bea console script")
@pytest.mark.parametrize("shell", SHELLS)
@pytest.mark.parametrize(
    ("line", "includes"),
    [
        ("bea price export --", {"--output", "--allow-errors", "--force"}),
        ("bea example --", {"--force", "--seed", "--date-begin", "--date-end", "--output"}),
        ("bea treeify --", {"--force", "--filenames", "--pattern"}),
        ("bea check --", {"--no-cache", "--cache-filename", "--auto", "--verbose"}),
        ("bea doctor region --", {"--conversion"}),
        ("bea price --", {"--no-cache", "--date", "--dry-run"}),
    ],
)
def test_the_forwarded_options_complete_in_every_shell(shell: str, line: str, includes: set[str]) -> None:
    offered = _candidates(shell, line)
    assert offered is not None and includes <= set(offered), offered


@pytest.mark.skipif(BEA is None, reason="needs the bea console script")
@pytest.mark.parametrize("shell", SHELLS)
@pytest.mark.parametrize(
    ("line", "offered"),
    [
        ("bea price export --o", ["--output"]),
        ("bea example --se", ["--seed"]),
        ("bea price status --", ["--help"]),
        # A prefix no option has still falls back to file names.
        ("bea example --zz", None),
    ],
)
def test_a_prefix_narrows_the_options(shell: str, line: str, offered: list[str] | None) -> None:
    assert _candidates(shell, line) == offered


@pytest.mark.skipif(BASH is None or BEA is None, reason="needs bash and the bea console script")
def test_a_real_bash_completes_the_forwarded_options(tmp_path: Path) -> None:
    (tmp_path / "seed.txt").touch()
    script = (
        'eval "$(bea --show-completion --shell bash)"\n'
        'offer() { COMP_WORDS=("$@"); COMP_CWORD=$(($# - 1)); _bea_completion bea; echo "${COMPREPLY[*]}"; }\n'
        "offer bea example --se\n"
        "offer bea price export --o\n"
        "offer bea treeify --fil\n"
    )
    assert BASH is not None and BEA is not None
    env = {**os.environ, "PATH": f"{Path(BEA).parent}{os.pathsep}{os.environ['PATH']}", "BEA_NO_UPDATE_NOTIFIER": "1"}
    result = subprocess.run(
        [BASH, "--norc", "--noprofile", "-c", script],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == ["--seed", "--output", "--filenames --filler"], result.stderr

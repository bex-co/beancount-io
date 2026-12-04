"""bea's own text survives `-OO` and an inherited `PYTHONOPTIMIZE=2` (w1/507).

Level 2 drops docstrings, and bea writes much of its help, its completion
candidates and `bea ask`'s tool contract as docstrings that Typer and
pydantic-ai read: `bea --help` printed bare command names, `bea add
transaction --help` lost its description and examples, and the model was
sent `run_bql_query`, `write_directive` and `get_skill_body` with empty
descriptions. The engine's children already ignore the setting (w1/502); the
console script now runs the command again without it.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from cli import entry
from tests.conftest import StubModel

ROOT = Path(__file__).resolve().parents[1]
BEA = ROOT / ".venv" / "bin" / "bea"


def _env(tmp_path: Path, **extra: str) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "PYTHONOPTIMIZE"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONDONTWRITEBYTECODE="1",
        TERM="dumb",
        NO_COLOR="1",
        COLUMNS="100",
    )
    env.update(extra)
    return env


def _run(tmp_path: Path, command: list[str], **extra: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        command,
        env=_env(tmp_path, **extra),
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=120,
        check=False,
    )


@pytest.mark.parametrize(
    ("prefix", "extra"),
    [([str(BEA)], {"PYTHONOPTIMIZE": "2"}), ([sys.executable, "-OO", str(BEA)], {})],
    ids=["PYTHONOPTIMIZE=2", "python -OO"],
)
def test_help_reads_the_same_under_optimize_level_two(tmp_path: Path, prefix: list[str], extra: dict[str, str]) -> None:
    args = ["add", "transaction", "--help"]
    plain = _run(tmp_path, [str(BEA), *args])

    optimized = _run(tmp_path, [*prefix, *args], **extra)

    assert plain.returncode == 0, plain.stderr
    assert "Append a transaction directive." in plain.stdout
    assert (optimized.returncode, optimized.stdout, optimized.stderr) == (0, plain.stdout, plain.stderr)


def test_ask_sends_its_tool_contract_under_inherited_optimize(tmp_path: Path, stub_model: StubModel) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text('option "operating_currency" "USD"\n2026-01-01 open Assets:Cash USD\n')
    ask = [str(BEA), "--file", str(ledger), "ask", "--print", "What is my balance?"]
    proxy = {"BEA_API_URL": stub_model.url, "BEA_TOKEN": "stub-token", "NO_PROXY": "127.0.0.1,localhost"}

    plain = _run(tmp_path, ask, **proxy)
    optimized = _run(tmp_path, ask, PYTHONOPTIMIZE="2", **proxy)

    assert plain.returncode == 0, plain.stderr
    assert optimized.returncode == 0, optimized.stderr
    assert stub_model.count == 2
    tools = [request["tools"] for request in stub_model.requests]
    functions = {tool["function"]["name"]: tool["function"] for tool in tools[0]}
    assert sorted(functions) == ["get_skill_body", "run_bql_query", "write_directive"]
    assert all(function["description"] for function in functions.values())
    assert functions["run_bql_query"]["parameters"]["properties"]["query"]["description"]
    assert tools[1] == tools[0]


@pytest.mark.parametrize(
    ("orig_argv", "argv", "expected"),
    [
        (["py", "-OO", "/bin/bea", "--help"], ["/bin/bea", "--help"], ["/bin/bea", "--help"]),
        (["py", "-O", "-B", "-O", "/bin/bea"], ["/bin/bea"], ["-B", "/bin/bea"]),
        (["py", "-BOOs", "bea.exe", "-O"], ["bea", "-O"], ["-Bs", "bea.exe", "-O"]),
        (["py", "-OOXpycache_prefix=/Out", "-W", "error", "s"], ["s"], ["-Xpycache_prefix=/Out", "-W", "error", "s"]),
        (["py", "-OO", "-c", "code", "-O"], ["-c", "-O"], ["-c", "code", "-O"]),
        (["py", "-OO", "-c", "code"], ["bea", "--version"], None),
    ],
    ids=["script", "separate", "cluster", "option-values", "command", "argv-rewritten"],
)
def test_the_restart_drops_only_the_optimize_flags(
    orig_argv: list[str], argv: list[str], expected: list[str] | None
) -> None:
    assert entry._command_without_optimize(orig_argv, argv) == expected


def test_the_restart_clears_the_setting_and_marks_itself(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[str, list[str], dict[str, str]]] = []

    def execve(path: str, args: list[str], env: dict[str, str]) -> None:
        calls.append((path, args, env))
        raise SystemExit(0)

    monkeypatch.setattr(os, "execve", execve)
    monkeypatch.setattr(sys, "orig_argv", ["python", "-OO", "/bin/bea", "--help"])
    monkeypatch.setattr(sys, "argv", ["/bin/bea", "--help"])
    monkeypatch.setenv("PYTHONOPTIMIZE", "2")

    with pytest.raises(SystemExit):
        entry._restart_with_docstrings()

    [(path, args, env)] = calls
    assert args == [path, "/bin/bea", "--help"]
    assert "PYTHONOPTIMIZE" not in env
    assert env[entry._RESTARTED] == "1"


@pytest.mark.parametrize("waits", [[7], [KeyboardInterrupt(), 130]], ids=["status", "ctrl-c"])
def test_windows_exits_with_the_restarted_childs_status(monkeypatch: pytest.MonkeyPatch, waits: list[object]) -> None:
    class Child:
        def __init__(self, args: list[str], env: dict[str, str]) -> None:
            self.args = args

        def wait(self) -> object:
            outcome = waits.pop(0)
            if isinstance(outcome, BaseException):
                raise outcome
            return outcome

    expected = waits[-1]
    monkeypatch.setattr(os, "name", "nt")
    monkeypatch.setattr(subprocess, "Popen", Child)
    monkeypatch.setattr(sys, "orig_argv", ["python", "-OO", "bea.exe"])
    monkeypatch.setattr(sys, "argv", ["bea"])

    with pytest.raises(SystemExit) as exited:
        entry._restart_with_docstrings()

    assert exited.value.code == expected

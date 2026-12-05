"""Helper arguments too long for a command line travel on stdin (w1/518).

A query piped to `bea query` went back onto the engine's command line, as did
the files `bea format` walked in a folder. Past the system's limit — on Linux
128 KiB for one argument, on macOS 1 MiB for every argument and the
environment together — the spawn failed with a raw `[Errno 7] Argument list
too long` naming the engine's interpreter, exit 1. The payloads here pass both
limits, so every test below fails with the transport reverted.
"""

from __future__ import annotations

import errno
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.engine import launch
from cli.errors import BeaError
from cli.main import app

ROOT = Path(__file__).resolve().parents[1]
BEA = ROOT / ".venv" / "bin" / "bea"
LEDGER = '2026-01-01 open Assets:Cash\n2026-01-02 * "hit"\n  Assets:Cash  1 USD\n  Assets:Cash  -1 USD\n'
#: Past Linux's 128 KiB for one argument and macOS's 1 MiB for all of them.
OVER_EVERY_LIMIT = 1024 * 1024 + 64 * 1024
#: A query answering one row per posting, padded past both limits with blanks.
QUERY = "SELECT narration WHERE narration = 'hit'" + " " * OVER_EVERY_LIMIT + "\n"


def _env(tmp_path: Path) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return env


def _bea(tmp_path: Path, *args: str, stdin: str | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [str(BEA), *args],
        env=_env(tmp_path),
        cwd=tmp_path,
        input=stdin,
        stdin=None if stdin is not None else subprocess.DEVNULL,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=300,
        check=False,
    )


def _ledger(tmp_path: Path) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER, encoding="utf-8")
    return ledger


def test_short_arguments_stay_on_the_command_line() -> None:
    line, stdin = launch._delivered(["python", "-m", "bea_engine"], ["query", "--", "-x"], "request")

    assert line == ["python", "-m", "bea_engine", "query", "--", "-x"]
    assert stdin == "request"


def test_long_arguments_go_on_stdin_ahead_of_the_request() -> None:
    args = ["add", "--request", "-", "--", "q" * (launch._ARGUMENT_BUDGET + 1)]

    line, stdin = launch._delivered(["python", "-m", "bea_engine"], args, '{"type": "open"}')

    assert line == ["python", "-m", "bea_engine", "--arguments-on-stdin"]
    assert stdin is not None
    first, rest = stdin.split("\n", 1)
    assert json.loads(first) == args
    assert rest == '{"type": "open"}'


def test_the_engine_restores_its_arguments_and_leaves_the_rest_of_stdin() -> None:
    ragged = '2026-01-01 open Assets:Cash\n2026-01-02 * "t"\n  Assets:Cash      1 USD\n  Assets:Cash  -1 USD\n'

    result = subprocess.run(
        [sys.executable, "-P", "-m", "bea_engine", "--arguments-on-stdin"],
        input=json.dumps(["format", "--render", "-"]) + "\n" + ragged,
        env={**os.environ, "PYTHONPATH": str(ROOT / "src")},
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads(result.stdout)["data"]["text"].endswith("  Assets:Cash   1 USD\n  Assets:Cash  -1 USD\n")


def test_a_streamed_child_that_exits_without_reading_its_arguments_keeps_its_status() -> None:
    code = launch._run_inherited(
        [sys.executable, "-c", "raise SystemExit(3)"], None, None, stdin="q" * OVER_EVERY_LIMIT
    )

    assert code == 3


def test_a_malformed_argument_line_is_a_usage_envelope() -> None:
    result = subprocess.run(
        [sys.executable, "-P", "-m", "bea_engine", "--arguments-on-stdin"],
        input='{"not": "a list"}\n',
        env={**os.environ, "PYTHONPATH": str(ROOT / "src")},
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )

    assert result.returncode == 2, result.stdout + result.stderr
    error = json.loads(result.stdout)["error"]
    assert error["category"] == "usage"
    assert "JSON array of strings" in error["message"]


@pytest.mark.parametrize(
    "args", [["query"], ["--json", "query"], ["query", "--source"]], ids=["file", "json", "source"]
)
def test_a_piped_query_past_every_argument_limit_answers(tmp_path: Path, args: list[str]) -> None:
    ledger = _ledger(tmp_path)
    argv = [*args, str(ledger)] if args[-1] == "--source" else ["--file", str(ledger), *args]

    result = _bea(tmp_path, *argv, stdin=QUERY)

    assert result.returncode == 0, result.stderr[:2000]
    assert result.stdout.count("hit") == 2, result.stdout
    assert result.stderr == ""


@pytest.mark.parametrize("source", [False, True], ids=["file", "source"])
def test_a_piped_query_past_every_argument_limit_writes_its_output(tmp_path: Path, source: bool) -> None:
    ledger = _ledger(tmp_path)
    out = tmp_path / "out.csv"
    argv = ["query", "--source", str(ledger)] if source else ["--file", str(ledger), "query"]

    result = _bea(tmp_path, *argv, "-o", str(out), stdin=QUERY)

    assert result.returncode == 0, result.stderr[:2000]
    assert out.read_text(encoding="utf-8").splitlines() == ["narration", "hit", "hit"]


def test_a_captured_source_query_past_every_argument_limit_answers(tmp_path: Path) -> None:
    # In-process output has no descriptor, so the streamed engine runs captured.
    ledger = _ledger(tmp_path)

    result = CliRunner().invoke(app, ["query", "--source", str(ledger), "-f", "csv"], input=QUERY)

    assert result.exit_code == 0, result.output
    assert result.stdout.splitlines() == ["narration", "hit", "hit"]


def test_a_long_query_that_starts_with_a_dash_is_still_a_query(tmp_path: Path) -> None:
    # The model's BQL tool sends its query this way; `--` must still end the options.
    ledger = _ledger(tmp_path)
    query = "-- " + "x" * OVER_EVERY_LIMIT + "\nSELECT account"

    with pytest.raises(BeaError) as raised:
        launch.helper_json(["query", "--file", str(ledger), "--format", "json", "--", query])

    assert "syntax error" in str(raised.value)
    assert "No such option" not in str(raised.value)


def test_a_long_piped_query_holding_a_nul_is_still_refused(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    result = CliRunner().invoke(app, ["--file", str(ledger), "query"], input=QUERY + "\x00")

    assert result.exit_code == 2, result.output
    assert "looks like UTF-16" in result.stderr


def test_format_reports_every_file_of_a_folder_past_the_argument_limit(tmp_path: Path) -> None:
    # Deep, long names keep the file count low while the walked paths add up
    # past this system's limit, which counts every argument together.
    books = tmp_path / "books"
    folder = books / ("d" * 250) / ("e" * 250)
    folder.mkdir(parents=True)
    name = "f{:05d}" + "x" * 238 + ".bean"
    path_bytes = len(os.fsencode(folder / name.format(0))) + 1
    limit = min(os.sysconf("SC_ARG_MAX"), 4 * 1024 * 1024) if hasattr(os, "sysconf") else 32 * 1024
    count = limit // path_bytes + 64
    for index in range(count):
        (folder / name.format(index)).write_text("2026-01-01 open Assets:Cash\n", encoding="utf-8")

    result = _bea(tmp_path, "--json", "format", "--check", str(books))

    assert result.returncode == 0, result.stderr[:2000]
    data = json.loads(result.stdout)["data"]
    assert data["scanned"] == count
    assert data["failed"] == [] and data["formatted"] == []


def test_an_argument_list_the_system_refuses_is_named_in_one_line(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(*_args: object, **_kwargs: object) -> None:
        raise OSError(errno.E2BIG, os.strerror(errno.E2BIG))

    monkeypatch.setattr(launch.subprocess, "Popen", refuse)

    with pytest.raises(BeaError) as raised:
        launch._popen(["/opt/engine/bin/python", "-P", "-m", "bea_engine", "check"], stdout=subprocess.PIPE)

    message = str(raised.value)
    assert message.startswith("Could not start the Beancount engine (")
    assert "ARG_MAX" in message and "\n" not in message and "[Errno" not in message

"""A stop that lands after a write committed never ends bea silently (w5/825).

The engine handed its stop handlers back to the default disposition as soon
as the command returned, and its answer sat in the pipe buffer until
interpreter shutdown: a stop in those milliseconds killed it, the frontend
saw no exit 0 and died by the signal over a write that had landed, and a
retry recorded the entry twice. The frontend did the same to itself: it
handed its handlers back once the command closed, and a stop during its own
shutdown, after the result had printed, ended it by the signal. A multi-file
`format -i` only noted a stop after its first rewrite, rewrote on until the
frontend's grace period ended in SIGKILL, and nothing said which files had
changed.

Each `sitecustomize` below holds a process at one of those moments and drops
a marker; the stop is sent to `bea` then.
"""

from __future__ import annotations

import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = 'option "operating_currency" "USD"\n2026-01-01 open Assets:Checking USD\n2026-01-01 open Expenses:Food USD\n'
ADD = ["add", "transaction", "Coffee", "--date", "2026-01-05", "-p", "Expenses:Food 3 USD", "-p", "Assets:Checking"]
MISALIGNED = LEDGER + "".join(
    f'2026-01-{day:02d} * "lunch"\n  Expenses:Food   {day}.00 USD\n  Assets:Checking\n' for day in range(2, 9)
)
HOLD_AFTER_ANSWER = """\
import atexit
import os
import sys
import time
from pathlib import Path


def hold():
    if "bea_engine" in sys.argv[0]:
        Path(os.environ["TEST_MARKER"]).write_text("answered\\n")
        time.sleep(1.0)


atexit.register(hold)
"""
HOLD_FRONTEND_AT_EXIT = """\
import atexit
import os
import sys
import time
from pathlib import Path


def hold():
    if sys.argv[0].endswith(os.path.join("cli", "main.py")):
        Path(os.environ["TEST_MARKER"]).write_text("closed\\n")
        time.sleep(1.0)


atexit.register(hold)
"""
HOLD_AFTER_EACH_REPLACE = """\
import os
import sys
import time
from pathlib import Path

_replace = os.replace


def replace(source, target, *args, **kwargs):
    _replace(source, target, *args, **kwargs)
    if "bea_engine" in sys.argv[0] and Path(target).suffix == ".bean":
        Path(os.environ["TEST_MARKER"]).write_text("replaced\\n")
        time.sleep(float(os.environ["TEST_HOLD"]))


os.replace = replace
"""
#: Holds the batch's first write after its copy is staged, ahead of the commit.
HOLD_BEFORE_REPLACE = """\
import os
import sys
import time
from pathlib import Path

_chmod = Path.chmod


def chmod(self, *args, **kwargs):
    _chmod(self, *args, **kwargs)
    if "bea_engine" in sys.argv[0] and self.name.startswith(".bea-"):
        Path(os.environ["TEST_MARKER"]).write_text("staged\\n")
        time.sleep(30)


Path.chmod = chmod
"""

pytestmark = pytest.mark.skipif(os.name != "posix", reason="POSIX signals")


def _stopped(
    tmp_path: Path, shim_source: str, args: list[str], stop: signal.Signals, hold: float = 0
) -> subprocess.CompletedProcess[str]:
    shim = tmp_path / "shim"
    shim.mkdir()
    (shim / "sitecustomize.py").write_text(shim_source)
    marker = tmp_path / "held.marker"
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=os.pathsep.join([str(ROOT / "src"), str(shim)]),
        NO_COLOR="1",
        TERM="dumb",
        TEST_MARKER=str(marker),
        TEST_HOLD=str(hold),
    )
    bea = subprocess.Popen(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    deadline = time.monotonic() + 60
    while not marker.exists() and bea.poll() is None and time.monotonic() < deadline:
        time.sleep(0.01)
    assert marker.exists(), bea.communicate(timeout=60)
    bea.send_signal(stop)
    out, err = bea.communicate(timeout=60)
    return subprocess.CompletedProcess(bea.args, bea.returncode, out, err)


@pytest.mark.parametrize("stop", [signal.SIGTERM, signal.SIGHUP, signal.SIGINT], ids=["SIGTERM", "SIGHUP", "SIGINT"])
def test_a_stop_after_the_engine_answered_reports_the_write(tmp_path: Path, stop: signal.Signals) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)

    result = _stopped(tmp_path, HOLD_AFTER_ANSWER, ["-f", str(ledger), *ADD], stop)

    assert result.returncode == 0, (result.returncode, result.stdout, result.stderr)
    assert "Added" in result.stdout
    assert f"Stopped ({stop.name}) after the write had completed; its result stands" in result.stderr
    assert ledger.read_text().count('"Coffee"') == 1


def test_a_stop_while_bea_itself_exits_keeps_the_write_reported(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)

    result = _stopped(tmp_path, HOLD_FRONTEND_AT_EXIT, ["-f", str(ledger), *ADD], signal.SIGTERM)

    assert result.returncode == 0, (result.returncode, result.stdout, result.stderr)
    assert "Added" in result.stdout
    assert ledger.read_text().count('"Coffee"') == 1


def test_a_stop_after_the_engine_answered_keeps_the_json_result(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)

    result = _stopped(tmp_path, HOLD_AFTER_ANSWER, ["--json", "-f", str(ledger), *ADD], signal.SIGTERM)

    assert result.returncode == 0, (result.returncode, result.stdout, result.stderr)
    assert json.loads(result.stdout)["data"]
    assert ledger.read_text().count('"Coffee"') == 1


@pytest.mark.parametrize("structured", [False, True], ids=["text", "json"])
def test_a_stopped_multi_file_format_ends_before_the_next_file_and_names_both(tmp_path: Path, structured: bool) -> None:
    books = tmp_path / "books"
    books.mkdir()
    files = [books / f"{name}.bean" for name in ("a", "b", "c", "d")]
    for file in files:
        file.write_text(MISALIGNED)
    # Each rewrite is held for 3 s: going on to the next file would outrun
    # the frontend's 5 s grace period and end in SIGKILL.
    args = [*(["--json"] if structured else []), "format", "-i", str(books)]

    result = _stopped(tmp_path, HOLD_AFTER_EACH_REPLACE, args, signal.SIGTERM, hold=3.0)

    assert result.returncode == 1, (result.returncode, result.stdout, result.stderr)
    first, *rest = sorted(str(file.resolve()) for file in files)
    if structured:
        error = json.loads(result.stderr)["error"]
        assert "Stopped (SIGTERM) after 1 file(s) formatted; 3 file(s) not attempted" in error["message"]
        assert error["result"]["formatted"] == [first]
        assert error["result"]["not_attempted"] == rest
    else:
        flat = " ".join(result.stderr.split())
        assert "Stopped (SIGTERM) after 1 file(s) formatted; 3 file(s) not attempted" in flat
        assert f"formatted: {first}" in flat
        assert "after the write had completed" not in flat
        for name in rest:
            assert f"not attempted: {name}" in flat
    assert [Path(name).read_text() == MISALIGNED for name in [first, *rest]] == [False, True, True, True]


def _batch(tmp_path: Path, *names: str) -> tuple[list[Path], list[str]]:
    """A root including one `!` entry per name, and the arguments flagging each `*`."""
    root = tmp_path / "main.bean"
    root.write_text("".join(f'include "{name}.bean"\n' for name in names) + LEDGER)
    files = [tmp_path / f"{name}.bean" for name in names]
    for file in files:
        file.write_text(
            f'2026-01-05 ! "lunch"\n  import-id: "{file.stem}"\n  Expenses:Food  3.00 USD\n  Assets:Checking\n'
        )
    rows = tmp_path / "rows.csv"
    rows.write_text("id,flag\n" + "".join(f"{name},*\n" for name in reversed(names)))
    return files, ["-f", str(root), "update", "transactions", "--from", str(rows), "--apply"]


@pytest.mark.parametrize("stop", [signal.SIGTERM, signal.SIGINT], ids=["SIGTERM", "SIGINT"])
@pytest.mark.parametrize("structured", [False, True], ids=["text", "json"])
def test_a_stopped_batch_update_ends_before_the_next_file_and_names_its_rows(
    tmp_path: Path, structured: bool, stop: signal.Signals
) -> None:
    files, args = _batch(tmp_path, "a", "b", "c")

    result = _stopped(tmp_path, HOLD_AFTER_EACH_REPLACE, [*(["--json"] if structured else []), *args], stop, hold=1.0)

    assert result.returncode == 1, (result.returncode, result.stdout, result.stderr)
    # Files are written in path order; the mapping names them in reverse.
    told = (
        f"Stopped ({stop.name}) before the next file. 1 of 3 rows were already written (rows 3); "
        "rows 1, 2 were not. Run the same mapping again to apply the rest."
    )
    if structured:
        error = json.loads(result.stderr)["error"]
        assert error["message"] == told
        assert error["result"] == {
            "stopped": stop.name,
            "written": 1,
            "written_rows": [2],
            "unwritten_rows": [0, 1],
            "rejected_rows": [],
        }
    else:
        flat = " ".join(result.stderr.split())
        assert told in flat
        assert "after the write had completed" not in flat
    assert [" * " in file.read_text() for file in files] == [True, False, False]
    assert not list(tmp_path.glob(".bea-*"))

    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
    )
    again = subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert again.returncode == 0, again.stderr
    assert [" * " in file.read_text() for file in files] == [True, True, True]


def test_a_stop_during_a_one_file_batch_update_reports_the_finished_write(tmp_path: Path) -> None:
    files, args = _batch(tmp_path, "a")

    result = _stopped(tmp_path, HOLD_AFTER_EACH_REPLACE, args, signal.SIGTERM, hold=1.0)

    assert result.returncode == 0, (result.returncode, result.stdout, result.stderr)
    assert "Updated 1 of 1 transactions" in result.stdout
    assert "Stopped (SIGTERM) after the write had completed; its result stands" in result.stderr
    assert " * " in files[0].read_text()


def test_a_stop_before_the_first_replace_of_a_batch_update_writes_nothing(tmp_path: Path) -> None:
    files, args = _batch(tmp_path, "a", "b")
    before = [file.read_bytes() for file in files]

    result = _stopped(tmp_path, HOLD_BEFORE_REPLACE, args, signal.SIGTERM)

    assert result.returncode == -signal.SIGTERM, (result.returncode, result.stdout, result.stderr)
    assert [file.read_bytes() for file in files] == before
    assert not list(tmp_path.glob(".bea-*"))


def test_a_writer_killed_after_the_grace_period_reports_an_unknown_outcome(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)

    # Held past the grace period after the commit, before any answer.
    result = _stopped(tmp_path, HOLD_AFTER_EACH_REPLACE, ["-f", str(ledger), *ADD], signal.SIGTERM, hold=8.0)

    assert result.returncode == 4, (result.returncode, result.stdout, result.stderr)
    assert "outcome is unknown" in result.stderr
    assert "Inspect the file before retrying" in result.stderr
    assert "bea stopped it: it had not finished 5 seconds after the stop" in " ".join(result.stderr.split())
    assert "came from outside" not in result.stderr
    assert ledger.read_text().count('"Coffee"') == 1

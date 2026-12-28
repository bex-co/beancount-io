"""A stopped `doctor roundtrip` leaves none of its scratch files, and removes nobody else's (w1/694).

Upstream prints the ledger to two files beside it. bea creates them, private,
and removed them in a `finally` that SIGTERM and SIGHUP skipped: once the
child was gone, bea died of the signal at once. The two copies of the books
stayed, for a sync client or `git add .` to pick up, and the next run refused
with exit 4 because it "would overwrite and then delete" them.
"""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

from cli.commands import doctor

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "insert_pythonpath" "TRUE"
plugin "parks"
2026-01-01 open Assets:Cash USD
2026-01-02 note Assets:Cash "in the books"
"""
#: Holds upstream's comparison once the copy PARK_AT names is written, and says so in PARKED.
PARKS = """\
import os, time
__plugins__ = ["park"]
def park(entries, options):
    from beancount.parser import printer
    write = printer.print_entries
    def print_entries(entries, file):
        write(entries, file=file)
        file.flush()
        if os.environ.get("PARK_AT") == os.path.basename(file.name):
            with open(os.environ["PARKED"] + ".new", "w") as out:
                out.write(str(os.getpid()))
            os.replace(os.environ["PARKED"] + ".new", os.environ["PARKED"])
            time.sleep(600)
    printer.print_entries = print_entries
    return entries, []
"""

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="POSIX signal semantics")


def _env(tmp_path: Path, **extra: str) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith(("BEA_", "BEANCOUNT_")) and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
        **extra,
    )
    return env


def _gone(pid: int) -> bool:
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        time.sleep(0.05)
    return False


@pytest.mark.parametrize("copy", ["main.roundtrip1.bean", "main.roundtrip2.bean"])
@pytest.mark.parametrize("name", ["SIGTERM", "SIGHUP", "SIGINT"])
def test_a_stopped_run_leaves_no_copy_and_the_next_one_succeeds(tmp_path: Path, name: str, copy: str) -> None:
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text(LEDGER)
    (books / "parks.py").write_text(PARKS)
    (books / "main.roundtrip3.bean").write_text("; the user's own\n")
    before = {path.name: path.read_bytes() for path in books.iterdir()}
    parked = tmp_path / "parked.pid"
    command = [sys.executable, "-m", "cli.main", "doctor", "roundtrip", "main.bean"]
    number = getattr(signal, name)

    # Its own session, so the signal reaches bea and nothing else.
    with subprocess.Popen(
        command,
        env=_env(tmp_path, PARK_AT=copy, PARKED=str(parked)),
        cwd=books,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        start_new_session=True,
    ) as process:
        try:
            deadline = time.monotonic() + 120
            while not parked.exists():
                assert process.poll() is None, process.communicate()
                assert time.monotonic() < deadline, "the comparison never got that far"
                time.sleep(0.02)
            assert "in the books" in (books / copy).read_text(), "the copy must be there to be left behind"
            process.send_signal(number)
            out, err = process.communicate(timeout=120)
        finally:
            process.kill()

    # The status each signal always had; Ctrl-C is the documented silent 130.
    assert process.returncode == (130 if name == "SIGINT" else -number)
    assert (out, err) == ("", "")
    assert _gone(int(parked.read_text())), "the engine outlived bea"
    assert {path.name: path.read_bytes() for path in books.iterdir()} == before

    again = subprocess.run(
        command,
        env=_env(tmp_path),
        cwd=books,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert again.returncode == 0, again.stderr
    assert "Entries are the same. Congratulations." in again.stderr
    assert {path.name: path.read_bytes() for path in books.iterdir()} == before


#: Runs the command once for each line of `doctor` and `launch` it executes, sending the signal at that line.
#: A stand-in for the engine writes both copies and removes neither, as one killed midway does.
SWEEP = """\
import os, signal, sys, types
from pathlib import Path
import typer
from cli.commands import doctor
from cli.engine import launch
from cli.errors import UsageError

number, taken, home = getattr(signal, sys.argv[1]), sys.argv[2] == "taken", Path(sys.argv[3])
ENGINE = "import sys\\nfor name in sys.argv[1:]: open(name, 'w').write('the books')"
FINISHED, SWALLOWED = 0, 98


def attempt(books, at):
    os.chdir(books)
    copies = [str(path) for path in doctor._roundtrip_artifacts("main.bean")]
    command = [sys.executable, "-S", "-c", ENGINE, *copies]
    launch.prepared_engine = lambda argv: lambda: launch._run_helper(command, None, None)
    doctor._closure_syntax_errors_of = lambda ledger: []
    if taken:  # As if the file appeared once the refusal had looked.
        doctor._refuse_roundtrip_collisions = lambda ledger: None
    reached = 0

    def trace(frame, event, _arg):
        nonlocal reached
        if frame.f_code.co_filename not in (doctor.__file__, launch.__file__):
            return None
        if event == "line":
            reached += 1
            if reached == at:
                os.kill(os.getpid(), number)
        return trace

    sys.settrace(trace)
    try:
        doctor._forward_roundtrip(types.SimpleNamespace(args=["main.bean"]))
    except KeyboardInterrupt:
        os._exit(130)
    except (typer.Exit, UsageError):
        sys.settrace(None)
        os._exit(FINISHED if reached < at else SWALLOWED)


at, ended = 0, False
while not ended:
    runs = []
    for at in range(at + 1, at + 9):
        books = home / str(at)
        books.mkdir()
        (books / "main.bean").write_text("; books\\n")
        if taken:
            (books / "main.roundtrip2.bean").write_text("; the user's own\\n")
        child = os.fork()
        if child == 0:
            try:
                attempt(books, at)
            finally:
                os._exit(99)
        runs.append((at, books, child))
    for line, books, child in runs:
        code = os.waitstatus_to_exitcode(os.waitpid(child, 0)[1])
        left = {path.name: path.read_text() for path in sorted(books.iterdir())}
        print(line, code, left, sep="\\t", flush=True)  # A child would flush what is left in the buffer again.
        ended = ended or code == FINISHED
"""


@pytest.mark.parametrize("names", ["free", "taken"])
@pytest.mark.parametrize("name", ["SIGTERM", "SIGHUP", "SIGINT"])
def test_a_signal_at_any_line_removes_beas_files_and_only_them(tmp_path: Path, name: str, names: str) -> None:
    script, home = tmp_path / "sweep.py", tmp_path / "runs"
    script.write_text(SWEEP)
    home.mkdir()

    swept = subprocess.run(
        [sys.executable, str(script), name, names, str(home)],
        env=_env(tmp_path),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=600,
        check=False,
    )

    assert swept.returncode == 0, swept.stderr
    kept = {"main.bean": "; books\n"}
    if names == "taken":
        kept["main.roundtrip2.bean"] = "; the user's own\n"
    runs = [line.split("\t") for line in swept.stdout.splitlines()]
    assert [(line, left) for line, _, left in runs if left != str(kept)] == []
    stopped = "130" if name == "SIGINT" else str(-getattr(signal, name))
    codes = [code for _, code, _ in runs]
    assert set(codes) == {stopped, "0"}, "a signal was swallowed, or the run crashed"
    assert codes.count(stopped) > (100 if names == "free" else 40), "the sweep must cross the whole section"


def test_a_stop_noted_before_the_engine_starts_is_passed_to_it(tmp_path: Path) -> None:
    """Otherwise the stop would wait for the whole comparison to finish."""
    script = (
        "import signal, sys\n"
        "from pathlib import Path\n"
        "from cli.engine import launch\n"
        "with launch.stops_held():\n"
        "    signal.raise_signal(signal.SIGTERM)\n"
        "    launch._run_helper([sys.executable, '-c', 'import time; time.sleep(600)'], None, None)\n"
        "    Path('cleaned').touch()\n"
        "Path('survived').touch()\n"
    )

    stopped = subprocess.run(
        [sys.executable, "-c", script], env=_env(tmp_path), cwd=tmp_path, timeout=120, stdin=subprocess.DEVNULL
    )

    assert stopped.returncode == -signal.SIGTERM
    assert (tmp_path / "cleaned").exists()
    assert not (tmp_path / "survived").exists()


def test_a_file_that_takes_a_copys_name_during_the_run_is_kept(tmp_path: Path) -> None:
    """Upstream removes each copy itself; another run, or the user, can use the name before bea looks."""
    (tmp_path / "main.bean").write_text("; books\n")
    scratch = doctor._private_roundtrip_artifacts(str(tmp_path / "main.bean"))
    first, second = (path for path, _ in scratch)
    first.unlink()
    first.write_text("; the user's own\n")

    doctor._remove_scratch(scratch)

    assert first.read_text() == "; the user's own\n"
    assert not second.exists()

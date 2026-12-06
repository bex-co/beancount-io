"""Regressions from installed 0.2.0 QA: exports, discoverable help and shell output."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Income:Salary USD
2026-01-01 * "QA" "Salary"
  Assets:Checking  100.00 USD
  Income:Salary
"""


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    file = tmp_path / "main.bean"
    file.write_text(LEDGER)
    return file


def environment(tmp_path: Path) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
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


def bea(tmp_path: Path, *args: str, stdin: str = "") -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=environment(tmp_path),
        cwd=tmp_path,
        input=stdin,
        capture_output=True,
        text=True,
        timeout=30,
    )


def test_json_export_replaces_stale_file_and_numberifies(ledger: Path) -> None:
    destination = ledger.parent / "result.json"
    destination.write_text("STALE RESULT")
    query = "SELECT account, sum(position) GROUP BY account"
    result = bea(ledger.parent, "--json", "--file", str(ledger), "query", query, "--numberify", "-o", str(destination))
    assert result.returncode == 0, result.stderr
    assert result.stdout == ""
    data = json.loads(destination.read_text())
    assert data["target"]["file"] == str(ledger)
    assert data["data"]["columns"][1]["type"] == "Decimal"
    assert data["data"]["rows"] == [["Assets:Checking", "100.00"], ["Income:Salary", "-100.00"]]
    assert not list(ledger.parent.glob(".bea-*.tmp"))


@pytest.mark.parametrize("failure", ["query", "ledger", "readonly", "missing-parent", "directory"])
def test_failed_json_export_preserves_existing_file(ledger: Path, failure: str) -> None:
    destination = ledger.parent / "result.json"
    destination.write_text("KEEP")
    query = "SELECT 1"
    if failure == "query":
        query = "SELECT nonexistent_column"
    if failure == "ledger":
        ledger.write_text(LEDGER + "\n2026-01-02 balance Assets:Checking 999 USD\n")
    if failure == "readonly":
        destination.chmod(0o444)
    target = destination
    if failure == "missing-parent":
        target = ledger.parent / "missing/result.json"
    if failure == "directory":
        target = ledger.parent
    try:
        result = bea(ledger.parent, "--json", "--file", str(ledger), "query", query, "-o", str(target))
        assert result.returncode != 0, result.stdout
        assert result.stdout == ""
        assert "error" in json.loads(result.stderr)
        assert destination.read_text() == "KEEP"
        assert not list(ledger.parent.glob(".bea-*.tmp"))
    finally:
        destination.chmod(0o644)


def test_json_stdout_and_csv_controls(ledger: Path) -> None:
    args = ["--json", "--file", str(ledger), "query", "SELECT account"]
    stdout = bea(ledger.parent, *args)
    dash = bea(ledger.parent, *args, "-o", "-")
    assert stdout.returncode == dash.returncode == 0
    assert json.loads(stdout.stdout) == json.loads(dash.stdout)
    destination = ledger.parent / "result.csv"
    result = bea(ledger.parent, "--file", str(ledger), "query", "SELECT account", "-f", "csv", "-o", str(destination))
    assert result.returncode == 0, result.stderr
    assert destination.read_text().splitlines() == ["account", "Assets:Checking", "Income:Salary"]


@pytest.mark.parametrize(
    ("command", "expected"),
    [
        (["example"], ["--date-begin", "--seed", "--output"]),
        (["treeify"], ["--pattern", "--filler", "input"]),
        (["doctor", "region"], ["FILENAME", "REGION"]),
        (["doctor", "context"], ["FILENAME", "LOCATION"]),
        (["price"], ["--no-cache", "--date", "sources", "bea engine enable beanprice"]),
        (["ingest", "archive"], ["--config", "--destination", "--dry-run", "[SRC]"]),
        (["check"], ["--cache-filename", "global --json"]),
    ],
)
def test_help_exposes_native_interface_without_engine(tmp_path: Path, command: list[str], expected: list[str]) -> None:
    result = bea(tmp_path, *command, "--help")
    assert result.returncode == 0, result.stderr
    for text in expected:
        assert text in result.stdout
    assert not (tmp_path / "data").exists()


def test_native_help_matches_runtime_pins() -> None:
    manifest = json.loads((ROOT / "src/cli/engine/manifest.json").read_text())
    captured = json.loads((ROOT / "src/cli/engine/native-help.json").read_text())
    requirements = manifest["requirements"] + [r for f in manifest["optional"].values() for r in f["requirements"]]
    for package, version in captured["versions"].items():
        assert f"{package}=={version}" in requirements, "Regenerate native help for changed upstream pins"


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX PTY; Windows export/help covered separately")
@pytest.mark.parametrize("failure", ["missing-parent", "directory", "readonly-file", "readonly-directory"])
def test_shell_redirect_reset_and_failed_redirect_keep_session_usable(ledger: Path, failure: str) -> None:
    import pty
    import select

    from tests.query_terminal import kill_session

    instrument = ledger.parent / "instrument"
    instrument.mkdir()
    # Only redirect upstream's hard-coded user state; do not patch handlers.
    (instrument / "sitecustomize.py").write_text(
        'import sys\nif "shell" in sys.argv:\n import beanquery.shell as s\n'
        f" s.HISTORY_FILENAME={str(ledger.parent / 'history')!r}\n"
        f" s.INIT_FILENAME={str(ledger.parent / 'no-init')!r}\n"
    )
    env = environment(ledger.parent)
    env["PYTHONPATH"] += os.pathsep + str(instrument)
    failed_target = ledger.parent / "absent/out.txt"
    readonly = ledger.parent / "readonly"
    if failure == "directory":
        failed_target = ledger.parent
    elif failure == "readonly-file":
        readonly.write_text("KEEP")
        readonly.chmod(0o444)
        failed_target = readonly
    elif failure == "readonly-directory":
        readonly.mkdir()
        readonly.chmod(0o555)
        failed_target = readonly / "out.txt"
    if failure.startswith("readonly") and os.access(readonly, os.W_OK):
        pytest.skip("This user can write read-only paths")
    master, slave = pty.openpty()
    proc = subprocess.Popen(
        [sys.executable, "-m", "cli.main", "--file", str(ledger), "query"],
        cwd=ledger.parent,
        env=env,
        stdin=slave,
        stdout=slave,
        stderr=slave,
        start_new_session=True,
    )
    os.close(slave)

    def prompt() -> str:
        output = b""
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if select.select([master], [], [], 0.1)[0]:
                output += os.read(master, 65536)
                if output.endswith(b"beanquery> "):
                    return output.decode(errors="replace")
        pytest.fail(f"Shell did not return prompt: {output!r}")

    def command(line: str) -> str:
        os.write(master, (line + "\n").encode())
        return prompt()

    try:
        prompt()
        command(".set pager false")
        destination = ledger.parent / "out.txt"
        command(f".output {destination}")
        command("SELECT account;")
        assert "Traceback" not in command(".output")
        assert "Assets:Checking" in destination.read_text()
        assert "Traceback" not in command(".output")
        assert "Assets:Checking" in command("SELECT account;")
        # Failure to open a new target must leave the current stream usable.
        failed = command(f".output {failed_target}")
        assert "Cannot write to" in failed and "Traceback" not in failed
        assert str(failed_target) in failed
        assert "Assets:Checking" in command("SELECT account;")
        # The same failure must preserve a previously redirected file, too.
        command(f".output {destination}")
        failed = command(f".output {failed_target}")
        assert "Cannot write to" in failed and "Traceback" not in failed
        command("SELECT account;")
        command(".output")
        assert "Assets:Checking" in destination.read_text()
        assert "Cannot write" not in destination.read_text()
        if failure == "readonly-file":
            assert readonly.read_text() == "KEEP"
        elif failure in {"missing-parent", "readonly-directory"}:
            assert not failed_target.exists()
        for line in [".reload", ".format csv", ".run"]:
            assert "Traceback" not in command(line)
        os.write(master, b".quit\n")
        tail = b""
        deadline = time.monotonic() + 10
        while proc.poll() is None and time.monotonic() < deadline:
            if select.select([master], [], [], 0.1)[0]:
                try:
                    tail += os.read(master, 65536)
                except OSError:
                    break
        assert proc.wait(timeout=1) == 0, tail
    finally:
        kill_session(proc)
        proc.wait()
        os.close(master)
        if readonly.exists():
            readonly.chmod(0o755 if readonly.is_dir() else 0o644)


UNALIGNED = '2026-01-02 * "Food"\n Assets:Checking -1 USD\n Expenses:Food 1 USD\n'


def test_format_reads_the_pipe_its_documentation_promises(tmp_path: Path) -> None:
    """Bare `bea format` is upstream's stdin filter, by name or by default (w5/002)."""
    bare = bea(tmp_path, "format", stdin=UNALIGNED)
    assert bare.returncode == 0, bare.stderr
    assert bare.stderr == "" and "Assets:Checking" in bare.stdout and "Expenses:Food" in bare.stdout
    # It aligned the amounts rather than echoing the pipe back.
    assert bare.stdout != UNALIGNED
    # Alignment is a fixed point, so the filter's own output survives a second pass.
    assert bea(tmp_path, "format", stdin=bare.stdout).stdout == bare.stdout

    named = bea(tmp_path, "format", "-", stdin=UNALIGNED)
    assert named.returncode == 0, named.stderr
    assert named.stdout == bare.stdout

    destination = tmp_path / "piped.bean"
    to_file = bea(tmp_path, "format", "--output", str(destination), stdin=UNALIGNED)
    assert to_file.returncode == 0, to_file.stderr
    assert to_file.stdout == "" and destination.read_text() == bare.stdout

    mixed = bea(tmp_path, "format", "-", "main.bean", stdin=UNALIGNED)
    assert mixed.returncode == 2 and "not both" in mixed.stderr


def test_json_format_reports_the_file_it_wrote(ledger: Path) -> None:
    """A successful `--output` is a result, and JSON mode has to state it (w5/001)."""
    destination = ledger.parent / "clean.bean"
    written = bea(ledger.parent, "--json", "format", str(ledger), "--output", str(destination))
    assert written.returncode == 0, written.stderr
    envelope = json.loads(written.stdout)
    assert envelope["target"] == {"file": str(ledger)}
    assert envelope["data"] == {"scanned": 1, "output": str(destination)}
    # The destination holds the formatted ledger; the source is left alone.
    assert "Assets:Checking" in destination.read_text() and ledger.read_text() == LEDGER

    piped = bea(ledger.parent, "--json", "format", "--output", str(destination), stdin=UNALIGNED)
    assert piped.returncode == 0, piped.stderr
    envelope = json.loads(piped.stdout)
    assert envelope["target"] == {"stdin": "-"} and envelope["data"] == {"scanned": 0, "output": str(destination)}


def test_json_format_refuses_a_destination_that_is_the_json_stream(ledger: Path) -> None:
    """`--output -` and no destination at all both take the stream the envelope owns (w5/001)."""
    for extra in (["--output", "-"], []):
        result = bea(ledger.parent, "--json", "format", str(ledger), *extra)
        assert result.returncode == 2, result.stdout
        assert result.stdout == ""
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage" and "--json" in error["message"]

    # A pipe gets the same refusal as JSON, not the formatter's own plain text.
    piped = bea(ledger.parent, "--json", "format", stdin=UNALIGNED)
    assert piped.returncode == 2 and piped.stdout == ""
    assert json.loads(piped.stderr)["error"]["category"] == "usage"

    # Without --json, - stays the documented way to export the text.
    text = bea(ledger.parent, "format", str(ledger), "--output", "-")
    assert text.returncode == 0, text.stderr
    assert "Assets:Checking" in text.stdout


@pytest.mark.parametrize("recursive", [False, True])
@pytest.mark.parametrize("json_output", [False, True])
@pytest.mark.parametrize("debug", [False, True])
def test_in_place_format_failure_reports_partial_changes(
    tmp_path: Path, recursive: bool, json_output: bool, debug: bool
) -> None:
    files = [tmp_path / name for name in ("a.bean", "b.bean", "c.bean")]
    for file in files:
        file.write_text(UNALIGNED)
    readonly = files[1]
    readonly.chmod(0o444)
    if os.access(readonly, os.W_OK):
        pytest.skip("This user can write read-only files")
    try:
        result = bea(
            tmp_path,
            *(["--json"] if json_output else []),
            *(["--debug"] if debug else []),
            "format",
            str(tmp_path if recursive else readonly),
            "-i",
        )
    finally:
        readonly.chmod(0o644)
    # A read-only file is the filesystem refusing, which is exit 3 for every
    # writer here now that `format -i` replaces the file itself (w3-routine/m47).
    assert result.returncode == 3
    assert result.stdout == ""
    assert str(readonly) in result.stderr
    assert ("Traceback (most recent call last)" in result.stderr) is debug
    changed = [str(files[0])] if recursive else []
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "auth"
        assert error["result"]["formatted"] == changed
        assert error["result"]["in_place"] is True
        assert ("traceback" in error) is debug
    else:
        assert (f"formatted: {files[0]}" in result.stderr) is recursive
    assert (files[0].read_text() != UNALIGNED) is recursive
    assert files[1].read_text() == files[2].read_text() == UNALIGNED


LINKED_LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-02 * "Lunch" ^coffee-jan
  Assets:Checking  -5 USD
  Expenses:Food  5 USD
"""


def _linked(tmp_path: Path) -> Path:
    file = tmp_path / "linked.bean"
    file.write_text(LINKED_LEDGER)
    return file


@pytest.mark.parametrize("op", ["parse", "lex", "roundtrip"])
def test_doctor_parse_family_fails_on_unparseable_ledgers(tmp_path: Path, ledger: Path, op: str) -> None:
    half = tmp_path / "half.bean"
    half.write_text("2026-01-01 open\n")
    bad = bea(tmp_path, "doctor", op, str(half))
    assert bad.returncode == 1, bad.stderr
    assert str(half) in bad.stderr
    good = bea(tmp_path, "doctor", op, str(ledger))
    assert good.returncode == 0, good.stderr


def test_doctor_roundtrip_prints_no_congratulations_on_invalid_input(tmp_path: Path) -> None:
    half = tmp_path / "half.bean"
    half.write_text("2026-01-01 open\n")
    bad = bea(tmp_path, "doctor", "roundtrip", str(half))
    assert bad.returncode == 1, bad.stderr
    assert "Congratulations" not in bad.stdout + bad.stderr


def test_doctor_print_options_refuses_files_that_do_not_parse(tmp_path: Path, ledger: Path) -> None:
    half = tmp_path / "half.bean"
    half.write_text("2026-01-01 open\n")
    bad = bea(tmp_path, "doctor", "print-options", str(half))
    assert bad.returncode == 1, bad.stderr
    assert bad.stdout == ""
    assert "cannot load" in bad.stderr
    good = bea(tmp_path, "doctor", "print-options", str(ledger))
    assert good.returncode == 0, good.stderr
    assert "operating_currency" in good.stdout


def test_doctor_linked_and_region_fail_on_empty_scope(tmp_path: Path) -> None:
    book = _linked(tmp_path)
    missing = bea(tmp_path, "doctor", "linked", str(book), "^does-not-exist")
    assert missing.returncode == 1, missing.stderr
    assert "^does-not-exist" in missing.stderr
    assert "Net Income: ()" in missing.stdout
    valid = bea(tmp_path, "doctor", "linked", str(book), "^coffee-jan")
    assert valid.returncode == 0, valid.stderr
    assert "Net Income: (-5 USD)" in valid.stdout
    region = bea(tmp_path, "doctor", "region", str(book), "999:999")
    assert region.returncode == 1, region.stderr
    assert "999:999" in region.stderr


def test_doctor_linked_zero_net_scope_is_not_empty(tmp_path: Path) -> None:
    book = tmp_path / "zero.bean"
    book.write_text(
        "2026-01-01 open Assets:A USD\n"
        "2026-01-01 open Assets:B USD\n"
        '2026-02-01 * "x" ^zero\n'
        "  Assets:A -5 USD\n"
        "  Assets:B 5 USD\n"
        '2026-02-02 * "y" ^zero\n'
        "  Assets:A 5 USD\n"
        "  Assets:B -5 USD\n"
    )
    result = bea(tmp_path, "doctor", "linked", str(book), "^zero")
    assert result.returncode == 0, result.stderr
    assert "Net Income: ()" in result.stdout


def test_doctor_missing_open_names_pre_closed_accounts(tmp_path: Path) -> None:
    closed_only = tmp_path / "closed-only.bean"
    closed_only.write_text(
        "2026-01-01 open Assets:Bank:Checking USD\n"
        "2026-01-01 open Expenses:Food USD\n"
        "2026-06-01 close Assets:Bank:Checking\n"
        '2026-07-01 * "late"\n'
        "  Assets:Bank:Checking -1 USD\n"
        "  Expenses:Food 1 USD\n"
    )
    result = bea(tmp_path, "doctor", "missing-open", str(closed_only))
    assert result.returncode == 1, result.stderr
    # Diagnostics on stderr: stdout holds only appendable `open` lines (w5/567).
    assert "Assets:Bank:Checking" in result.stderr and result.stdout == ""
    mixed = tmp_path / "mixed.bean"
    mixed.write_text(
        "2026-01-01 open Assets:Bank:Checking USD\n"
        "2026-06-01 close Assets:Bank:Checking\n"
        '2026-07-01 * "late"\n'
        "  Assets:Bank:Checking -1 USD\n"
        "  Equity:Open 1 USD\n"
    )
    both = bea(tmp_path, "doctor", "missing-open", str(mixed))
    assert both.returncode == 1, both.stderr
    assert "open Equity:Open" in both.stdout
    assert "Assets:Bank:Checking" in both.stderr and "Assets:Bank:Checking" not in both.stdout


def test_doctor_directories_maps_error_lines_to_exit_status(tmp_path: Path, ledger: Path) -> None:
    bad_tree = tmp_path / "docs_bad"
    (bad_tree / "Wrong" / "Account").mkdir(parents=True)
    bad = bea(tmp_path, "doctor", "directories", str(ledger), str(bad_tree))
    assert bad.returncode == 1, bad.stderr
    assert "Wrong:Account" in bad.stdout
    good_tree = tmp_path / "docs_ok"
    (good_tree / "Assets" / "Checking").mkdir(parents=True)
    good = bea(tmp_path, "doctor", "directories", str(ledger), str(good_tree))
    assert good.returncode == 0, good.stderr

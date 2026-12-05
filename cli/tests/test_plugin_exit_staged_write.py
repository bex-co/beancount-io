"""A write whose staged load fails names the ledger's files, never the staged copy (w1/526).

Writes validate a hidden `.bea-<hex>.tmp` copy of the ledger. A plugin that
calls `sys.exit` only on the entry a write adds ended that load, and the
refusal named the copy, gone by the time the command returned, without
saying nothing was written. A file the parser could not decode was named as
the copy too, with a byte offset into it.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
REFUSED = "The change would leave the ledger invalid; nothing was written."
IMPORT_REFUSED = "Import would leave the ledger invalid; nothing was written."
EXIT = "p_cond: narration 'Forbidden' is not allowed"
PLUGIN = f"""import sys
from beancount.core import data
__plugins__ = ["run"]
def run(entries, options):
    for entry in entries:
        if isinstance(entry, data.Transaction) and entry.narration == "Forbidden":
            sys.exit({EXIT!r})
    return entries, []
"""
ADD = ["add", "transaction", "Forbidden", "--date", "2026-01-03", "-p", "Expenses:Food 1.00 USD", "-p", "Assets:Cash"]
UPDATE = ["update", "transaction", "--id", "main.bean:7", "--narration", "Forbidden"]
IMPORT = ["import", "bank.csv", "--account", "Assets:Cash", "--csv", "date=date,narration=description,amount=amount"]
SURFACES = {
    "add": (ADD, REFUSED),
    "add-json-allow-errors": ([*ADD, "--allow-errors"], REFUSED),
    "add-transactions": (["add", "transactions", "--from", "rows.json"], REFUSED),
    "update": (UPDATE, REFUSED),
    "update-json-apply": ([*UPDATE, "--apply"], REFUSED),
    # An unopened account makes the import load the ledger as it would leave it, to see what opens it.
    "import-unopened": (IMPORT, IMPORT_REFUSED),
    "import-unopened-apply": ([*IMPORT, "--apply"], IMPORT_REFUSED),
    "import-json-apply": ([*IMPORT, "--apply"], IMPORT_REFUSED),
}


def _books(directory: Path, *, plugin: str = PLUGIN, opened: bool = False) -> Path:
    (directory / "p_cond.py").write_text(plugin)
    ledger = directory / "main.bean"
    ledger.write_text(
        'plugin "p_cond"\n'
        'option "operating_currency" "USD"\n'
        'option "insert_pythonpath" "TRUE"\n'
        "2026-01-01 open Assets:Cash USD\n"
        "2026-01-01 open Expenses:Food USD\n"
        + ("2026-01-01 open Expenses:Uncategorized USD\n" if opened else "; nothing opens the import's account\n")
        + '2026-01-02 * "Shop" "Food"\n  Expenses:Food 3.00 USD\n  Assets:Cash\n'
    )
    (directory / "bank.csv").write_text("date,description,amount\n2026-01-04,Forbidden,-2.00\n")
    row = {
        "date": "2026-01-05",
        "narration": "Forbidden",
        "postings": [{"account": "Expenses:Food", "amount": "1.00 USD"}, {"account": "Assets:Cash"}],
    }
    (directory / "rows.json").write_text(json.dumps([row]))
    return ledger


def _bea(directory: Path, ledger: Path, *args: str, structured: bool = False) -> subprocess.CompletedProcess[str]:
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("BEA_") and key not in {"CI", "BEANCOUNT_LOAD_CACHE_FILENAME"}
    }
    env.update(
        BEA_CONFIG_DIR=str(directory / "config"),
        BEA_ENGINE_DIR=str(directory / "engine"),
        BEA_NO_UPDATE_NOTIFIER="1",
        XDG_CACHE_HOME=str(directory / "cache"),
        XDG_DATA_HOME=str(directory / "data"),
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    command = [sys.executable, "-m", "cli.main", "--no-input", *(["--json"] if structured else [])]
    return subprocess.run(
        [*command, "--file", str(ledger), *args],
        cwd=directory,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _refusal(result: subprocess.CompletedProcess[str], *, structured: bool) -> tuple[str, list[str]]:
    """The refusal's headline and detail lines, in text or `--json`."""
    assert result.returncode == 1, result.stdout + result.stderr
    if structured:
        error = json.loads(result.stderr)["error"]
        assert (error["category"], error["exit_code"]) == ("validation", 1), error
        return error["message"], error.get("details", [])
    lines = result.stderr.splitlines()
    headline = next(line for line in lines if line.startswith("Error: "))
    return headline.removeprefix("Error: "), [line.strip() for line in lines[lines.index(headline) + 1 :]]


def _staged_copies(directory: Path) -> list[str]:
    return sorted(path.name for path in directory.iterdir() if path.name.startswith(".bea-"))


@pytest.mark.parametrize("surface", SURFACES)
def test_an_exit_on_the_written_entry_names_the_ledger_and_writes_nothing(tmp_path: Path, surface: str) -> None:
    ledger = _books(tmp_path, opened=surface == "import-json-apply")
    assert ledger.read_text().splitlines()[6] == '2026-01-02 * "Shop" "Food"'
    before = ledger.read_bytes()
    args, headline = SURFACES[surface]
    structured = "json" in surface

    result = _bea(tmp_path, ledger, *args, structured=structured)

    message, details = _refusal(result, structured=structured)
    assert message == headline
    assert f'{ledger}:1: Plugin "p_cond" failed while running: SystemExit: {EXIT}.' in details
    assert ".bea-" not in result.stdout + result.stderr
    assert ledger.read_bytes() == before
    assert _staged_copies(tmp_path) == []


def test_an_exit_the_ledger_already_had_names_the_ledger_too(tmp_path: Path) -> None:
    always = 'import sys\n__plugins__ = ["run"]\ndef run(entries, options):\n    sys.exit("p_cond: always")\n'
    ledger = _books(tmp_path, plugin=always)
    before = ledger.read_bytes()
    line = f'{ledger}:1: Plugin "p_cond" failed while running: SystemExit: p_cond: always.'

    added = _bea(tmp_path, ledger, "add", "open", "--date", "2026-02-01", "--account", "Assets:New")
    checked = _bea(tmp_path, ledger, "check")

    assert _refusal(added, structured=False) == (REFUSED, [line])
    assert _refusal(checked, structured=False) == (f"{ledger}: 1 plugin(s) terminated while loading.", [line])
    assert ".bea-" not in added.stdout + added.stderr
    assert ledger.read_bytes() == before
    assert _staged_copies(tmp_path) == []


def test_an_undecodable_includer_is_quoted_from_the_file_itself(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_bytes(
        b'option "operating_currency" "USD"\ninclude "sub.bean"\n2026-01-01 open Assets:Cash USD\n'
        b'2026-01-02 * "Caf\xe9" "Food"\n  Assets:Cash 1.00 USD\n  Assets:Cash\n'
    )
    sub = tmp_path / "sub.bean"
    sub.write_text("2026-01-01 open Expenses:Rent USD\n")
    before = (ledger.read_bytes(), sub.read_bytes())

    checked = _bea(tmp_path, ledger, "check")
    added = _bea(tmp_path, ledger, "add", "open", "--date", "2026-02-01", "--account", "Assets:New", "--into", str(sub))

    read, _ = _refusal(checked, structured=False)
    # The offset is the file's own; the staged copy's absolute include line is longer.
    offset = ledger.read_bytes().index(0xE9)
    assert read == (
        f"Cannot decode '{ledger}' as UTF-8: invalid continuation byte at byte {offset}. "
        "Re-save the file as UTF-8 and retry."
    )
    assert _refusal(added, structured=False) == (read, [])
    assert (ledger.read_bytes(), sub.read_bytes()) == before
    assert _staged_copies(tmp_path) == []


def test_any_staged_load_failure_names_what_the_copies_stand_for(tmp_path: Path) -> None:
    from bea_engine.ledger.write import LedgerSnapshot, candidate_file
    from bea_engine.protocol import StagingFailed

    root = tmp_path / "main.bean"
    root.write_text('include "parts/*.bean"\n')
    (tmp_path / "parts").mkdir()
    target = tmp_path / "parts/a.bean"
    target.write_text("2026-01-01 open Assets:A USD\n")
    (tmp_path / "parts/b.bean").write_text("2026-01-01 open Assets:B USD\n")
    snapshot = LedgerSnapshot.capture(root)

    with candidate_file(target, "2026-01-01 open Assets:A USD\n2026-01-02 open Assets:C USD\n") as candidate:
        with pytest.raises(StagingFailed) as caught, snapshot.staged(candidate, target) as (staged, _):
            # Two matches: the staged root includes a staged listing of both.
            included = re.fullmatch(r'include "(.+)"\n', staged.read_text())
            assert included is not None
            listing = Path(included[1])
            assert listing.name.startswith(".bea-") and listing.parent == tmp_path
            raise StagingFailed(
                f"Cannot write a staged copy of {staged.name} in {staged.parent} (No space left on device)",
                details=[f"{staged}:1: include failed", f"included from '{listing}'"],
            )

    assert str(caught.value) == f"Cannot write a staged copy of main.bean in {tmp_path} (No space left on device)"
    assert caught.value.details == [f"{root}:1: include failed", f"included from '{root}'"]

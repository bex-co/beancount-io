"""A row whose date cell states a time of day is not taken for an entry at another time (w1/416).

A generated `import-id` hashes the date alone. Two real purchases at one
merchant, for one amount, on one day therefore share an id across exports: a
statement cut at noon put the 15:30 coffee in the evening export, which matched
the 09:15 coffee the morning export had booked. It was reported as an exact
duplicate, `--apply` exited 0, and the account was short by that purchase with
nothing to review, though the export itself said 09:15 and 15:30.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = (
    'option "operating_currency" "USD"\n'
    "2026-01-01 open Assets:Checking USD\n"
    "2026-01-01 open Expenses:Uncategorized\n"
    "2026-01-01 open Expenses:Dining\n"
)
MORNING = "Date,Description,Amount\n2026-02-28 18:00:00,GROCER,-20.00\n2026-03-01 09:15:00,COFFEE SHOP,-4.50\n"
EVENING = "Date,Description,Amount\n2026-03-01 15:30:00,COFFEE SHOP,-4.50\n2026-03-02 08:00:00,BAKERY,-3.00\n"
# The canonical digest of `2026-03-01|-4.5 USD|COFFEE SHOP|Assets:Checking`.
COFFEE_ID = "csv:sha256:25b68b4f6b9b10f9"


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


def _import(tmp_path: Path, name: str, body: str, *extra: str) -> subprocess.CompletedProcess[str]:
    ledger = tmp_path / "main.bean"
    if not ledger.exists():
        ledger.write_text(LEDGER)
    (tmp_path / name).write_text(body, encoding="utf-8")
    return _bea(tmp_path, "--json", "--file", str(ledger), "import", name, "--account", "Assets:Checking", *extra)


def _rows(result: subprocess.CompletedProcess[str]) -> list[dict[str, Any]]:
    assert result.returncode == 0, result.stdout + result.stderr
    rows: list[dict[str, Any]] = json.loads(result.stdout)["data"]["rows"]
    return rows


def _coffees(ledger: Path) -> list[str]:
    """The `time` metadata of each COFFEE SHOP entry, in file order."""
    blocks = ledger.read_text().split("\n\n")
    return [
        next((line.strip() for line in block.splitlines() if line.strip().startswith("time:")), "no time")
        for block in blocks
        if '"COFFEE SHOP"' in block
    ]


def test_a_later_export_at_another_time_is_held_as_a_possible_duplicate(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    assert _rows(_import(tmp_path, "morning.csv", MORNING, "--apply"))
    before = ledger.read_bytes()

    preview = _rows(_import(tmp_path, "evening.csv", EVENING))
    refused = _import(tmp_path, "evening.csv", EVENING, "--apply")

    assert [row["status"] for row in preview] == ["possible_duplicate", "new"]
    reason = preview[0]["reason"]
    # It names the entry it may repeat, and both times.
    assert COFFEE_ID in reason and f"{ledger}:" in reason, reason
    assert "09:15:00" in reason and "15:30:00" in reason, reason
    assert preview[0]["match"]["entry"].splitlines()[1].strip() == 'time: "09:15:00"'
    assert refused.returncode == 4, refused.stdout + refused.stderr
    assert "15:30:00" in refused.stdout + refused.stderr
    assert ledger.read_bytes() == before

    included = _rows(_import(tmp_path, "evening.csv", EVENING, "--duplicates", "include", "--apply"))

    assert [row["status"] for row in included] == ["possible_duplicate", "new"]
    assert _coffees(ledger) == ['time: "09:15:00"', 'time: "15:30:00"']


def test_re_importing_either_export_after_applying_it_skips_every_row(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    _rows(_import(tmp_path, "morning.csv", MORNING, "--apply"))
    _rows(_import(tmp_path, "evening.csv", EVENING, "--duplicates", "include", "--apply"))
    applied = ledger.read_bytes()

    for name, body in (("morning.csv", MORNING), ("evening.csv", EVENING)):
        result = _import(tmp_path, name, body, "--apply")
        assert {row["status"] for row in _rows(result)} == {"duplicate"}, name
        assert json.loads(result.stdout)["data"]["written"] == 0
    assert ledger.read_bytes() == applied


def test_a_partial_export_finds_the_purchase_one_file_listed_second(tmp_path: Path) -> None:
    """A file listing both coffees numbers the second one; a later file listing it alone numbers it first."""
    ledger = tmp_path / "main.bean"
    day = "Date,Description,Amount\n2026-03-01 09:15:00,COFFEE SHOP,-4.50\n2026-03-01 15:30:00,COFFEE SHOP,-4.50\n"
    _rows(_import(tmp_path, "day.csv", day, "--duplicates", "include", "--apply"))
    applied = ledger.read_bytes()

    late = _rows(_import(tmp_path, "late.csv", "Date,Description,Amount\n2026-03-01 15:30:00,COFFEE SHOP,-4.50\n"))
    early = _rows(_import(tmp_path, "early.csv", "Date,Description,Amount\n2026-03-01 09:15:00,COFFEE SHOP,-4.50\n"))

    assert [row["status"] for row in late] == ["duplicate"]
    assert 'time: "15:30:00"' in late[0]["match"]["entry"]
    assert [row["status"] for row in early] == ["duplicate"]
    assert 'time: "09:15:00"' in early[0]["match"]["entry"]
    assert ledger.read_bytes() == applied


@pytest.mark.parametrize(
    ("written", "status"),
    [
        # Booked from a date-only export, or before times were kept.
        ("", "duplicate"),
        ('  time: "09:15"\n', "duplicate"),
        ('  time: "09:15:00+02:00"\n', "duplicate"),
        ('  time: "15:30:00"\n', "possible_duplicate"),
    ],
)
def test_an_entry_under_the_id_matches_unless_it_states_another_time(tmp_path: Path, written: str, status: str) -> None:
    (tmp_path / "main.bean").write_text(
        f'{LEDGER}\n2026-03-01 ! "COFFEE SHOP"\n{written}  import-id: "{COFFEE_ID}"\n'
        "  Assets:Checking  -4.50 USD\n  Expenses:Uncategorized  4.50 USD\n"
    )

    rows = _rows(_import(tmp_path, "bank.csv", "Date,Description,Amount\n2026-03-01 09:15:00,COFFEE SHOP,-4.50\n"))

    assert [row["status"] for row in rows] == [status]


@pytest.mark.parametrize(
    ("cell", "time"),
    [
        ("2026-03-01 09:15:00", "09:15:00"),
        ("03/01/2026 09:15", "09:15:00"),
        ("3/1/2026 9:15 PM", "21:15:00"),
        ("2026-03-01T09:15:00.25Z", "09:15:00.250000+00:00"),
        ("2026-03-01T23:30:00-08:00", "23:30:00-08:00"),
    ],
)
def test_the_time_the_cell_states_is_written_as_metadata(tmp_path: Path, cell: str, time: str) -> None:
    rows = _rows(_import(tmp_path, "bank.csv", f"Date,Description,Amount\n{cell},COFFEE SHOP,-4.50\n", "--apply"))

    assert rows[0]["date"] == "2026-03-01"
    assert f'time: "{time}"' in rows[0]["entry"]
    # The id still hashes the date alone, as the skills and migrated history do.
    assert f'import-id: "{COFFEE_ID}"' in rows[0]["entry"]
    assert _coffees(tmp_path / "main.bean") == [f'time: "{time}"']


def test_a_date_only_export_writes_no_time_and_keeps_todays_behaviour(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    first = _rows(_import(tmp_path, "a.csv", "Date,Description,Amount\n2026-03-01,COFFEE SHOP,-4.50\n", "--apply"))
    again = _rows(_import(tmp_path, "b.csv", "Date,Description,Amount\n2026-03-01,COFFEE SHOP,-4.50\n", "--apply"))

    assert "time:" not in first[0]["entry"]
    assert f'import-id: "{COFFEE_ID}"' in first[0]["entry"]
    assert [row["status"] for row in again] == ["duplicate"]
    assert _coffees(ledger) == ["no time"]


def test_an_explicit_date_format_with_a_time_writes_it_too(tmp_path: Path) -> None:
    rows = _rows(
        _import(
            tmp_path,
            "bank.csv",
            "Date,Description,Amount\n01.03.2026 09:15,COFFEE SHOP,-4.50\n",
            "--date-format",
            "%d.%m.%Y %H:%M",
        )
    )

    assert 'time: "09:15:00"' in rows[0]["entry"]


def test_recategorizing_keeps_the_time(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    body = "Date,Description,Amount\n2026-03-01 09:15:00,COFFEE SHOP,-4.50\n2026-03-02 12:00:00,DINER,-12.00\n"
    rows = _rows(_import(tmp_path, "bank.csv", body, "--apply"))
    diner = next(line for line in rows[1]["entry"].splitlines() if "import-id" in line).split('"')[1]

    single = _bea(
        tmp_path, "--file", str(ledger), "update", "transaction", "--id", COFFEE_ID, "--account", "Expenses:Dining",
        "--flag", "*", "--apply",
    )  # fmt: skip
    (tmp_path / "batch.json").write_text(json.dumps([{"id": diner, "account": "Expenses:Dining", "flag": "*"}]))
    batch = _bea(tmp_path, "--file", str(ledger), "update", "transactions", "--from", "batch.json", "--apply")

    assert single.returncode == 0, single.stdout + single.stderr
    assert batch.returncode == 0, batch.stdout + batch.stderr
    text = ledger.read_text()
    assert text.count("Expenses:Dining") == 3  # the open and both retargeted postings
    assert 'time: "09:15:00"' in text and 'time: "12:00:00"' in text
    # Re-importing the export still skips both rows.
    assert {row["status"] for row in _rows(_import(tmp_path, "bank.csv", body))} == {"duplicate"}

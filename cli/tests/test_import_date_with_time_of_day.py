"""A CSV date cell that also gives the time of day is read without --date-format (w1/415).

Revolut writes `2026-03-01 09:15:00`, Coinbase and most API exports ISO 8601
`2026-03-01T09:15:00Z`, and a spreadsheet re-save `3/1/2026 9:15`. Inference
tried only date-only formats, so every such export stopped at the date column
with "cannot parse date … with any date format bea recognizes" — and the
refusal's fixed example, `--date-format %d.%m.%y`, could not read the cell.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

import pytest

from cli.csv_mapper import example_date_format, inspect_date_column, matches_known_date

ROOT = Path(__file__).resolve().parents[1]
LEDGER = (
    'option "operating_currency" "USD"\n2026-01-01 open Assets:Checking USD\n2026-01-01 open Expenses:Uncategorized\n'
)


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


def _import(tmp_path: Path, body: str, *extra: str) -> subprocess.CompletedProcess[str]:
    ledger = tmp_path / "main.bean"
    if not ledger.exists():
        ledger.write_text(LEDGER)
    (tmp_path / "bank.csv").write_text("Date,Description,Amount\n" + body, encoding="utf-8")
    return _bea(tmp_path, "--json", "--file", str(ledger), "import", "bank.csv", "--account", "Assets:Checking", *extra)


@pytest.mark.parametrize(
    ("cell", "read"),
    [
        ("2026-03-01T09:15:00", "%Y-%m-%dT%H:%M:%S"),
        ("2026-03-01 09:15:00", "%Y-%m-%d %H:%M:%S"),
        ("2026-03-01T09:15:00Z", "%Y-%m-%dT%H:%M:%S%z"),
        ("03/01/2026 09:15", "%m/%d/%Y %H:%M"),
        ("2026-03-01T09:15:00.123+05:30", "%Y-%m-%dT%H:%M:%S.%f%z"),
        ("3/1/2026 9:15 PM", "%m/%d/%Y %I:%M %p"),
        # Booked on the date written, never converted to another zone's day.
        ("2026-03-01T23:30:00-08:00", "%Y-%m-%dT%H:%M:%S%z"),
    ],
)
def test_a_timestamped_date_column_is_read_without_a_flag(tmp_path: Path, cell: str, read: str) -> None:
    result = _import(tmp_path, f"{cell},COFFEE SHOP,-4.50\n")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert [row["date"] for row in data["rows"]] == ["2026-03-01"]
    assert data["date_format"] == read
    # Printed as a paste-ready flag: quoted when the format holds a space.
    flag = f"--date-format '{read}'" if " " in read else f"--date-format {read}"
    assert any(flag in note for note in data["notes"]), data["notes"]


def test_a_written_entry_keeps_the_date_in_the_cell(tmp_path: Path) -> None:
    result = _import(tmp_path, "2026-03-01T23:30:00-08:00,LATE DINNER,-30.00\n", "--apply")

    assert result.returncode == 0, result.stderr
    assert '2026-03-01 ! "LATE DINNER"' in (tmp_path / "main.bean").read_text()


def test_a_day_past_the_twelfth_settles_a_timestamped_column_day_first(tmp_path: Path) -> None:
    result = _import(tmp_path, "03/01/2026 09:15,A,-1.00\n13/01/2026 18:40,B,-2.00\n")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert data["date_format"] == "%d/%m/%Y %H:%M"
    assert [row["date"] for row in data["rows"]] == ["2026-01-03", "2026-01-13"]


def test_a_day_first_proof_decides_a_later_timestamped_export(tmp_path: Path) -> None:
    source = tmp_path / "later.csv"
    source.write_text("Date,Description,Amount\n03/01/2026 09:15,A,-1.00\n", encoding="utf-8")

    assert inspect_date_column(source, "Date") == ("%m/%d/%Y %H:%M", True, None)
    assert inspect_date_column(source, "Date", prefer="%d/%m/%Y") == ("%d/%m/%Y %H:%M", True, None)


@pytest.mark.parametrize(
    ("body", "value"),
    [
        ("2026-03-01,A,-1.00\n2026-03-02 18:00:00,B,-2.00\n", "2026-03-02 18:00:00"),
        ("2026-03-01 09:00:00,A,-1.00\n2026-03-02,B,-2.00\n", "2026-03-02"),
        ("2026-03-01T09:00:00Z,A,-1.00\n2026-03-02 18:00:00,B,-2.00\n", "2026-03-02 18:00:00"),
    ],
    ids=["time-appears", "time-disappears", "separator-changes"],
)
def test_a_column_mixing_shapes_is_refused_at_the_row_that_differs(tmp_path: Path, body: str, value: str) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)
    before = (tmp_path / "main.bean").read_bytes()

    result = _import(tmp_path, body, "--apply")

    assert result.returncode == 2, result.stdout
    message = json.loads(result.stderr)["error"]["message"]
    assert message.startswith(f"Row 2 (line 3): cannot parse date {value!r} in column 'Date'"), message
    assert "not a data row" not in message
    assert (tmp_path / "main.bean").read_bytes() == before


def test_the_refusal_example_reads_the_refused_cell(tmp_path: Path) -> None:
    refused = _import(tmp_path, "2026.03.01 09:15:00,A,-1.00\n")

    assert refused.returncode == 2, refused.stdout
    message = json.loads(refused.stderr)["error"]["message"]
    assert "%d.%m.%y" not in message
    assert "(for example --date-format '%Y.%m.%d %H:%M:%S')" in message

    taken = _import(tmp_path, "2026.03.01 09:15:00,A,-1.00\n", "--date-format", "%Y.%m.%d %H:%M:%S")
    assert taken.returncode == 0, taken.stderr
    assert [row["date"] for row in json.loads(taken.stdout)["data"]["rows"]] == ["2026-03-01"]


def test_a_cell_no_example_reads_gets_no_example(tmp_path: Path) -> None:
    result = _import(tmp_path, "15 Mär 2026 10:00,A,-1.00\n")

    assert result.returncode == 2, result.stdout
    message = json.loads(result.stderr)["error"]["message"]
    assert "for example" not in message
    assert "%d for the day" in message


@pytest.mark.parametrize(
    ("cell", "spelled"),
    [
        ("15.03.26", "%d.%m.%y"),
        ("2026.03.01 09:15:00", "%Y.%m.%d %H:%M:%S"),
        ("1 March 2026", "%d %B %Y"),
        ("Mar 1 2026", "%b %d %Y"),
        ("01-Mar-26", "%d-%b-%y"),
        ("03.04.2026T9:15Z", "%m.%d.%YT%H:%M%z"),
        ("2026-03-01T09:15:00.1234567Z", None),
        ("31/02/2026", None),
        ("15 Mär 2026", None),
        ("Total", None),
    ],
)
def test_an_example_is_spelled_only_when_it_reads_its_cell(cell: str, spelled: str | None) -> None:
    assert example_date_format(cell) == spelled
    if spelled is not None:
        datetime.strptime(cell, spelled)


@pytest.mark.parametrize(
    ("cell", "known"),
    [
        ("2026-03-02 18:00:00", True),
        ("2026-03-02T18:00:00Z", True),
        ("31/02/2026 09:00", True),
        ("Total 09:15", False),
        ("Exported 2026-03-01 09:15", False),
    ],
)
def test_a_timestamped_cell_is_a_data_row_not_a_footer(cell: str, known: bool) -> None:
    assert matches_known_date(cell) is known

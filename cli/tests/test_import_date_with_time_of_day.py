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

    assert inspect_date_column(source, "Date")[:3] == ("%m/%d/%Y %H:%M", True, None)
    assert inspect_date_column(source, "Date", prefer="%d/%m/%Y")[:3] == ("%d/%m/%Y %H:%M", True, None)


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


# w1/417: the time of day is read row by row, apart from the date. PostgreSQL's
# text output and Python's `str(datetime)` leave a zero fraction out
# (`09:15:00`, then `18:40:12.25`), and `timestamptz` writes an hours-only UTC
# offset that changes with daylight saving time (`-05`, then `-04`). No single
# strptime format reads either, so every such export stopped at the date column
# and no `--date-format` got past it.

PER_ROW = "Read each row's time of day in column 'Date' on its own"


@pytest.mark.parametrize(
    ("body", "dates", "times"),
    [
        (
            "2026-03-01 09:15:00,COFFEE SHOP,-4.50\n2026-03-02 18:40:12.25,BAKERY,-3.00\n",
            ["2026-03-01", "2026-03-02"],
            ["09:15:00", "18:40:12.250000"],
        ),
        (
            "2026-03-01 09:15:00-05,COFFEE SHOP,-4.50\n2026-03-09 18:40:12-04,BAKERY,-3.00\n",
            ["2026-03-01", "2026-03-09"],
            ["09:15:00-05:00", "18:40:12-04:00"],
        ),
        (
            "2026-03-01 09:15:00+00,COFFEE SHOP,-4.50\n2026-03-02 18:40:12+00,BAKERY,-3.00\n",
            ["2026-03-01", "2026-03-02"],
            ["09:15:00+00:00", "18:40:12+00:00"],
        ),
        (
            "2026-03-01T09:15:00+00:00,COFFEE SHOP,-4.50\n2026-03-02T18:40:12.250000+00:00,BAKERY,-3.00\n",
            ["2026-03-01", "2026-03-02"],
            ["09:15:00+00:00", "18:40:12.250000+00:00"],
        ),
        (
            # An AM/PM, seconds and an offset that come and go row by row.
            "3/1/2026 9:15 PM,COFFEE SHOP,-4.50\n3/2/2026 21:40:05+0530,BAKERY,-3.00\n",
            ["2026-03-01", "2026-03-02"],
            ["21:15:00", "21:40:05+05:30"],
        ),
    ],
    ids=["fraction-comes-and-goes", "hours-only-offset-changes", "hours-only-utc", "python-isoformat", "mixed-clock"],
)
def test_each_row_s_time_is_read_on_its_own(tmp_path: Path, body: str, dates: list[str], times: list[str]) -> None:
    preview = _import(tmp_path, body)

    assert preview.returncode == 0, preview.stderr
    data = json.loads(preview.stdout)["data"]
    assert [row["date"] for row in data["rows"]] == dates
    assert data["ready"] == 2, data
    # No format to paste refuses a row: the note says to leave it unset.
    per_row = [note for note in data["notes"] if note.startswith(PER_ROW)]
    assert len(per_row) == 1, data["notes"]
    assert "leave --date-format unset" in per_row[0]
    header = next(note for note in data["notes"] if note.startswith("Read the column mapping"))
    assert "--date-format" not in header, header

    applied = _import(tmp_path, body, "--apply")

    assert applied.returncode == 0, applied.stderr
    ledger = (tmp_path / "main.bean").read_text()
    for date, time in zip(dates, times, strict=True):
        assert f'{date} ! "' in ledger
        assert f'  time: "{time}"\n' in ledger, ledger
    checked = _bea(tmp_path, "--file", str(tmp_path / "main.bean"), "check")
    assert checked.returncode == 0, checked.stdout + checked.stderr


def test_a_reimported_per_row_export_is_an_exact_duplicate(tmp_path: Path) -> None:
    first = _import(tmp_path, "2026-03-01 09:15:00,COFFEE SHOP,-4.50\n2026-03-02 18:40:12.25,BAKERY,-3.00\n", "--apply")
    assert first.returncode == 0, first.stderr
    before = (tmp_path / "main.bean").read_bytes()

    # The same purchases, with the seconds now left out where they are zero:
    # `09:15` is still the `09:15:00` already booked (w1/416).
    again = _import(tmp_path, "2026-03-01 09:15,COFFEE SHOP,-4.50\n2026-03-02 18:40:12.25,BAKERY,-3.00\n", "--apply")

    assert again.returncode == 0, again.stderr
    data = json.loads(again.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == ["duplicate", "duplicate"]
    assert data["written"] == 0
    assert (tmp_path / "main.bean").read_bytes() == before


def test_a_column_one_format_reads_still_offers_it(tmp_path: Path) -> None:
    result = _import(tmp_path, "2026-03-01 09:15:00,A,-1.00\n2026-03-02 18:40:12,B,-2.00\n")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert data["date_format"] == "%Y-%m-%d %H:%M:%S"
    assert not any(note.startswith(PER_ROW) for note in data["notes"]), data["notes"]
    assert any("--date-format '%Y-%m-%d %H:%M:%S'" in note for note in data["notes"]), data["notes"]


def test_a_typed_date_format_stays_exact(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)
    before = (tmp_path / "main.bean").read_bytes()

    result = _import(
        tmp_path,
        "2026-03-01 09:15:00,A,-1.00\n2026-03-02 18:40:12.25,B,-2.00\n",
        "--date-format",
        "%Y-%m-%d %H:%M:%S",
        "--apply",
    )

    assert result.returncode == 2, result.stdout
    message = json.loads(result.stderr)["error"]["message"]
    assert message.startswith("Row 2 (line 3): cannot parse date '2026-03-02 18:40:12.25'"), message
    assert (tmp_path / "main.bean").read_bytes() == before


@pytest.mark.parametrize(
    ("body", "value"),
    [
        ("2026-03-01 09:15:00,A,-1.00\n2026-03-02,B,-2.00\n", "2026-03-02"),
        ("2026-03-01,A,-1.00\n2026-03-02 18:40:12.25,B,-2.00\n", "2026-03-02 18:40:12.25"),
        ("2026-03-01 09:15:00,A,-1.00\n2026-03-02T18:40:12,B,-2.00\n", "2026-03-02T18:40:12"),
        ("13/01/2026,A,-1.00\n01/13/2026,B,-2.00\n", "01/13/2026"),
    ],
    ids=["time-disappears", "time-appears", "separator-changes", "day-first-then-month-first"],
)
def test_a_refusal_offers_no_example_a_row_above_fails(tmp_path: Path, body: str, value: str) -> None:
    result = _import(tmp_path, body)

    assert result.returncode == 2, result.stdout
    message = json.loads(result.stderr)["error"]["message"]
    assert message.startswith(f"Row 2 (line 3): cannot parse date {value!r} in column 'Date'"), message
    assert "for example" not in message
    assert "no single --date-format reads it and the rows above alike" in message


def test_a_time_that_cannot_be_is_refused_at_its_row(tmp_path: Path) -> None:
    result = _import(tmp_path, "2026-03-01 09:15:00,A,-1.00\n2026-03-02 25:00:00,B,-2.00\n")

    assert result.returncode == 2, result.stdout
    message = json.loads(result.stderr)["error"]["message"]
    assert message.startswith("Row 2 (line 3): cannot parse date '2026-03-02 25:00:00' in column 'Date'"), message


@pytest.mark.parametrize(
    "cell",
    [
        " 09:15",
        "T09:15:00",
        " 18:40:12.25",
        " 18:40:12.250000",
        " 9:15 PM",
        " 12:05am",
        "T09:15:00Z",
        " 09:15:00-05",
        " 09:15:00+0530",
        "T09:15:00-08:00",
        " 25:00",
        " 13:00 PM",
        " 0:00 AM",
        " 09:61",
        " 09:15:60",
        " 09:15+24",
        " 09:15+05:75",
    ],
)
def test_the_frontend_and_engine_read_a_time_the_same_way(cell: str) -> None:
    from bea_engine import csv_mapper as engine
    from cli import csv_mapper as frontend

    assert engine._TIME_OF_DAY.pattern == frontend._TIME_OF_DAY.pattern
    match = frontend._TIME_OF_DAY.search(cell)
    assert match is not None
    read = frontend._clock(match)
    assert read == engine._clock(match)
    # Where one strptime suffix reads the cell, it reads the same time: a
    # column one format reads books as it did before (w1/415, w1/416).
    suffix = frontend._time_format(f"2026-03-01{cell}")
    assert suffix is not None
    try:
        stamp = datetime.strptime(cell, suffix)
    except ValueError:
        stamp = None
    if stamp is not None:
        assert read is not None
        assert read.isoformat() == stamp.timetz().isoformat()
    if cell.strip() in {"25:00", "13:00 PM", "0:00 AM", "09:61", "09:15:60", "09:15+24", "09:15+05:75"}:
        assert read is None

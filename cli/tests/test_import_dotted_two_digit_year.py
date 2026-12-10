"""`bea import` reads DKB's dates, `15.01.26`, without `--date-format` (w1/567).

DKB dates its exports day first with a two-digit year. No date format bea
infers read that, so the export was refused (`cannot parse date '15.01.26' …
with any date format bea recognizes`) until the user typed
`--date-format %d.%m.%y`. `%d.%m.%y` is now inferred beside `%d.%m.%Y`, and
dashboard Smart Import reads the same cells with the same year pivot, so the
two readers book the same day.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from cli.csv_mapper import infer_date_format

ROOT = Path(__file__).resolve().parents[1]
DKB = Path(__file__).parent / "fixtures" / "dkb.csv"
DKB_MAPPING = "skip=4,date=Buchungsdatum,amount=Betrag (€),payee=Zahlungsempfänger*in,narration=Verwendungszweck"
LEDGER = """option "operating_currency" "EUR"
1960-01-01 open Assets:DKB
1960-01-01 open Expenses:Uncategorized
"""


def _bea(home: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(home / "config"),
        XDG_CACHE_HOME=str(home / "cache"),
        XDG_DATA_HOME=str(home / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--json", "--no-input", "--file", str(home / "main.bean"), *args],
        env=env,
        cwd=home,
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
        timeout=120,
    )


def _import(home: Path, body: str, mapping: str, *extra: str) -> subprocess.CompletedProcess[str]:
    home.mkdir(exist_ok=True)
    (home / "main.bean").write_text(LEDGER, encoding="utf-8")
    (home / "bank.csv").write_text(body, encoding="utf-8")
    return _bea(home, "import", "bank.csv", "--account", "Assets:DKB", "--csv", mapping, *extra)


def _dates(result: subprocess.CompletedProcess[str]) -> list[str]:
    assert result.returncode == 0, result.stderr
    return [row["date"] for row in json.loads(result.stdout)["data"]["rows"]]


@pytest.mark.parametrize("column", ["Buchungsdatum", "Wertstellung"])
def test_the_dkb_columns_infer_day_first_with_a_two_digit_year(column: str) -> None:
    assert infer_date_format(DKB, column, skip=4) == ("%d.%m.%y", False)


def test_the_dkb_export_imports_without_a_date_format(tmp_path: Path) -> None:
    body = DKB.read_text(encoding="utf-8")

    inferred = _import(tmp_path / "inferred", body, DKB_MAPPING, "--apply")
    typed = _import(tmp_path / "typed", body, DKB_MAPPING, "--date-format", "%d.%m.%y", "--apply")

    assert _dates(inferred) == _dates(typed) == ["2026-01-15", "2026-01-28"]
    assert json.loads(inferred.stdout)["data"]["written"] == 2
    ledger = (tmp_path / "inferred" / "main.bean").read_text(encoding="utf-8")
    assert '2026-01-15 ! "Example Grocer" "Card purchase 0001"' in ledger
    assert "Assets:DKB               1500.00 EUR" in ledger
    # The inferred format books exactly what the typed one does.
    assert ledger == (tmp_path / "typed" / "main.bean").read_text(encoding="utf-8")


def test_a_day_and_month_that_read_either_way_are_read_day_first(tmp_path: Path) -> None:
    result = _import(tmp_path, "Datum;Text;Betrag\n03.04.26;Kaffee;-4,50\n", "date=Datum,amount=Betrag,narration=Text")

    assert _dates(result) == ["2026-04-03"]


def test_the_two_digit_year_pivots_as_smart_import_reads_it(tmp_path: Path) -> None:
    """`csv-validator.ts` `fullYear` pins the same pivot: 69–99 are the 1900s."""
    result = _import(
        tmp_path,
        "Datum;Text;Betrag\n31.12.68;a;-1,00\n01.01.69;b;-2,00\n",
        "date=Datum,amount=Betrag,narration=Text",
    )

    assert _dates(result) == ["2068-12-31", "1969-01-01"]


def test_a_column_mixing_two_and_four_digit_years_is_still_refused(tmp_path: Path) -> None:
    before = LEDGER

    result = _import(
        tmp_path,
        "Datum;Text;Betrag\n15.01.26;a;-1,00\n16.01.2026;b;-2,00\n",
        "date=Datum,amount=Betrag,narration=Text",
        "--apply",
    )

    assert result.returncode == 2, result.stdout
    message = json.loads(result.stderr)["error"]["message"]
    assert message.startswith("Row 2 (line 3): cannot parse date '16.01.2026' in column 'Datum'")
    assert (tmp_path / "main.bean").read_text(encoding="utf-8") == before

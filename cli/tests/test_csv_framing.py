"""Bank-export framing imports: preamble skip, sep= line, repeated headers, footers (w5/758).

A preamble, an Excel `sep=;` first line, a header repeated per page, and a
footer line each refused with advice that could not work (`--csv` naming
columns the file "lacks", `--date-format` for a footer), and a duplicated
column name was offered a `--csv` line that was then refused.

`--csv skip=N` now starts the header after N leading records (remembered and
replayed like the other reading keys); exact header repeats are skipped with
a note; a row no known date format reads is refused as not a data row; and
identical column names get rename advice instead of an example.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

LEDGER = """option "operating_currency" "USD"
2020-01-01 open Assets:Checking USD
2020-01-01 open Expenses:Uncategorized
"""

SPEC = "date=Date,amount=Amount,narration=Description"

PREAMBLE = """Account Number: ****1234
Statement Period: Jan 2024

Date,Description,Amount
2024-01-05,Salary,1995.50
"""

SEP = """sep=;
Date;Description;Amount
2024-01-05;Salary;1995.50
"""

REPEAT = """Date,Description,Amount
2024-01-05,Salary,1995.50
Date,Description,Amount
2024-01-06,Bonus,100.00
"""

FOOTER = """Date,Description,Amount
2024-01-05,Salary,1995.50
End of statement,,
"""

DUP = """Date,Description,Amount,Description
2024-01-05,Salary,1995.50,X
"""

ROOT = Path(__file__).resolve().parents[1]


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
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
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _write(tmp_path: Path, name: str, content: str) -> Path:
    path = tmp_path / name
    path.write_text(content)
    return path


def test_preamble_hint_names_line_and_skip(tmp_path: Path) -> None:
    ledger = _write(tmp_path, "main.bean", LEDGER)
    csv = _write(tmp_path, "pa.csv", PREAMBLE)
    proc = _bea(tmp_path, "--file", str(ledger), "import", str(csv), "--account", "Assets:Checking")
    assert proc.returncode == 2
    assert "Line 4 of pa.csv looks like the header row. Pass --csv skip=3 to start there." in proc.stderr


def test_preamble_auto_hint_names_line_and_skip(tmp_path: Path) -> None:
    ledger = _write(tmp_path, "main.bean", LEDGER)
    csv = _write(tmp_path, "pa.csv", PREAMBLE)
    proc = _bea(tmp_path, "--file", str(ledger), "import", str(csv), "--account", "Assets:Checking", "--csv", "auto")
    assert proc.returncode == 2
    assert (
        "Cannot read a column mapping from line 1 of pa.csv: line 4 looks like the header row. "
        "Pass --csv skip=3 to start there." in proc.stderr
    )


def test_preamble_explicit_mapping_hint_names_line(tmp_path: Path) -> None:
    ledger = _write(tmp_path, "main.bean", LEDGER)
    csv = _write(tmp_path, "pa.csv", PREAMBLE)
    proc = _bea(tmp_path, "--file", str(ledger), "import", str(csv), "--account", "Assets:Checking", "--csv", SPEC)
    assert proc.returncode == 2
    assert "but pa.csv has 'Date' on line 4. Pass --csv skip=3 to start the header there." in proc.stderr


def test_preamble_skip_imports_and_replays(tmp_path: Path) -> None:
    ledger = _write(tmp_path, "main.bean", LEDGER)
    csv = _write(tmp_path, "pa.csv", PREAMBLE)
    proc = _bea(
        tmp_path,
        "--file",
        str(ledger),
        "import",
        str(csv),
        "--account",
        "Assets:Checking",
        "--csv",
        f"{SPEC},skip=3",
        "--apply",
    )
    assert proc.returncode == 0, proc.stderr
    assert "Wrote 1 entry" in proc.stderr + proc.stdout
    replay = _bea(tmp_path, "--file", str(ledger), "import", str(csv), "--account", "Assets:Checking")
    assert replay.returncode == 0, replay.stderr
    assert "skip=3" in replay.stderr + replay.stdout
    assert "Nothing new to import." in replay.stderr + replay.stdout


def test_sep_line_hint_and_skip(tmp_path: Path) -> None:
    ledger = _write(tmp_path, "main.bean", LEDGER)
    csv = _write(tmp_path, "sep.csv", SEP)
    hint = _bea(tmp_path, "--file", str(ledger), "import", str(csv), "--account", "Assets:Checking")
    assert hint.returncode == 2
    assert "Line 2 of sep.csv looks like the header row. Pass --csv skip=1 to start there." in hint.stderr
    proc = _bea(
        tmp_path,
        "--file",
        str(ledger),
        "import",
        str(csv),
        "--account",
        "Assets:Checking",
        "--csv",
        f"{SPEC},skip=1",
        "--apply",
    )
    assert proc.returncode == 0, proc.stderr
    assert "Wrote 1 entry" in proc.stderr + proc.stdout


CHASE_PREAMBLE = """Some bank preamble
Another preamble line
Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #
DEBIT,09/13/2026,"Online Transfer to Savings",-2500.00,ACCT_XFER,4325.75,,
CREDIT,09/12/2026,"Payroll Example Corp",3100.00,ACH_CREDIT,6825.75,,
"""

DETAILSONLY_PREAMBLE = """Some bank preamble
Details,Posting Date,Amount
DEBIT,09/13/2026,-2500.00
CREDIT,09/12/2026,3100.00
"""


def test_chase_preamble_hint_names_skip_that_imports(tmp_path: Path) -> None:
    # A direction-word column never claims the narration (t002), so the
    # header search must judge the header the same guarded way: unguarded,
    # Details spoils Description into an ambiguity and the hint goes missing.
    ledger = _write(tmp_path, "main.bean", LEDGER)
    csv = _write(tmp_path, "chase_pre.csv", CHASE_PREAMBLE)
    hint = _bea(tmp_path, "--file", str(ledger), "import", str(csv), "--account", "Assets:Checking", "--csv", "auto")
    assert hint.returncode == 2
    assert "line 3 looks like the header row. Pass --csv skip=2 to start there." in hint.stderr
    proc = _bea(
        tmp_path,
        "--file",
        str(ledger),
        "import",
        str(csv),
        "--account",
        "Assets:Checking",
        "--csv",
        "skip=2",
        "--apply",
    )
    assert proc.returncode == 0, proc.stderr
    assert "Online Transfer to Savings" in proc.stderr + proc.stdout


def test_details_only_preamble_hint_does_not_loop(tmp_path: Path) -> None:
    # Details is the only narration word here, so no guarded mapping reads
    # this header: suggesting its bare skip would refuse again on the same
    # file. Its columns are listed with the skip instead (w1/609).
    ledger = _write(tmp_path, "main.bean", LEDGER)
    csv = _write(tmp_path, "detailsonly_pre.csv", DETAILSONLY_PREAMBLE)
    hint = _bea(tmp_path, "--file", str(ledger), "import", str(csv), "--account", "Assets:Checking", "--csv", "auto")
    assert hint.returncode == 2
    assert "Pass --csv skip=1" not in hint.stderr
    assert (
        "line 2 looks like the header row. Its columns are: Details, Posting Date, Amount. "
        "Name them with --csv 'date=Posting Date,amount=Amount,narration=COLUMN,skip=1' --account Assets:Checking."
        in hint.stderr
    )
    followed = _bea(
        tmp_path,
        "--file",
        str(ledger),
        "import",
        str(csv),
        "--account",
        "Assets:Checking",
        "--csv",
        "date=Posting Date,amount=Amount,narration=Details,skip=1",
    )
    assert followed.returncode == 0, followed.stderr
    assert "2 ready" in followed.stderr + followed.stdout


# ING's German export (Umsatzanzeige): 14 records of account details above
# its header, more than the 10 both hints used to search (w1/609).
ING_DE = """Umsatzanzeige;Datei erstellt am: 20.01.2026 10:00
;Letztes Update: aktuell

IBAN;DE00 5001 0517 0000 0000 00
Kontoname;Girokonto
Bank;ING
Kunde;Erika Mustermann
Zeitraum;01.01.2026 - 20.01.2026
Saldo;3.464,45;EUR

Sortierung;Datum absteigend

In der CSV-Datei finden Sie alle bereits gebuchten Umsätze. Die vorgemerkten Umsätze werden nicht aufgenommen.

Buchung;Wertstellungsdatum;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;Saldo;Währung;Betrag;Währung
17.01.2026;17.01.2026;Deutsche Bahn;Lastschrift;Fahrkarte;3.464,45;EUR;-12,10;EUR
16.01.2026;16.01.2026;Arbeitgeber GmbH;Gehalt/Rente;Gehalt Januar;3.476,55;EUR;2.500,00;EUR
15.01.2026;15.01.2026;REWE Markt;Lastschrift;REWE SAGT DANKE;976,55;EUR;-23,45;EUR
"""

ING_LEDGER = """option "operating_currency" "EUR"
2026-01-01 open Assets:Bank:ING EUR
2026-01-01 open Expenses:Uncategorized
"""

ING_SPEC = "date=Buchung,payee=Auftraggeber/Empfänger,narration=Verwendungszweck,amount=Betrag"

ING_COLUMNS = (
    "Its columns are: Buchung, Wertstellungsdatum, Auftraggeber/Empfänger, Buchungstext, Verwendungszweck, "
    "Saldo, Währung, Betrag, Währung"
)

#: `Währung` twice is no one currency column, so it stays out.
ING_NAME_THEM = (
    "Name them with --csv 'date=COLUMN,amount=Betrag,payee=Auftraggeber/Empfänger,narration=Verwendungszweck,"
    "skip=14' --account Assets:Bank:ING."
)


@pytest.mark.parametrize(
    ("csv_args", "expected"),
    [
        (
            ("--csv", ING_SPEC),
            "The mapping names column 'Buchung' for date, which ingde.csv's header lacks — but ingde.csv has "
            "'Buchung' on line 15. Pass --csv skip=14 to start the header there.",
        ),
        (
            ("--csv", "auto"),
            "Cannot read a column mapping from line 1 of ingde.csv: line 15 looks like the header row. "
            f"{ING_COLUMNS} (delimiter ';'). {ING_NAME_THEM}",
        ),
        ((), f"Line 15 of ingde.csv looks like the header row. {ING_COLUMNS}. {ING_NAME_THEM}"),
    ],
    ids=["mapping", "auto", "no-importer"],
)
def test_ing_preamble_past_ten_records_names_line_15_and_skip_14(
    tmp_path: Path, csv_args: tuple[str, ...], expected: str
) -> None:
    ledger = _write(tmp_path, "main.bean", ING_LEDGER)
    csv = _write(tmp_path, "ingde.csv", ING_DE)
    args = ("--file", str(ledger), "import", str(csv), "--account", "Assets:Bank:ING", *csv_args)
    text = _bea(tmp_path, *args)
    assert text.returncode == 2
    assert expected in text.stderr
    assert "Umsatzanzeige" not in text.stderr
    as_json = _bea(tmp_path, "--json", *args)
    assert as_json.returncode == 2
    error = json.loads(as_json.stderr)["error"]
    assert error["category"] == "usage"
    assert expected in error["message"]
    assert ledger.read_text() == ING_LEDGER


def test_ing_skip_from_the_hint_previews_the_rows(tmp_path: Path) -> None:
    ledger = _write(tmp_path, "main.bean", ING_LEDGER)
    csv = _write(tmp_path, "ingde.csv", ING_DE)
    proc = _bea(
        tmp_path,
        "--file",
        str(ledger),
        "import",
        str(csv),
        "--account",
        "Assets:Bank:ING",
        "--csv",
        f"{ING_SPEC},skip=14",
    )
    assert proc.returncode == 0, proc.stderr
    out = proc.stderr + proc.stdout
    assert "3 ready" in out
    for amount in ("-12.10 EUR", "2500.00 EUR", "-23.45 EUR"):
        assert amount in out


@pytest.mark.parametrize("records", [9, 10, 11, 40])
def test_preamble_hints_reach_past_ten_records(tmp_path: Path, records: int) -> None:
    ledger = _write(tmp_path, "main.bean", LEDGER)
    preamble = "".join(f"Statement line {number},x\n" for number in range(1, records + 1))
    csv = _write(tmp_path, "long.csv", f"{preamble}Date,Description,Amount\n2024-01-05,Salary,1995.50\n")
    line = records + 1
    base = ("--file", str(ledger), "import", str(csv), "--account", "Assets:Checking")
    advice = _bea(tmp_path, *base)
    auto = _bea(tmp_path, *base, "--csv", "auto")
    mapping = _bea(tmp_path, *base, "--csv", SPEC)
    assert f"Line {line} of long.csv looks like the header row. Pass --csv skip={records} to start there." in (
        advice.stderr
    )
    assert (
        f"Cannot read a column mapping from line 1 of long.csv: line {line} looks like the header row. "
        f"Pass --csv skip={records} to start there." in auto.stderr
    )
    assert (
        f"but long.csv has 'Date' on line {line}. Pass --csv skip={records} to start the header there."
        in mapping.stderr
    )
    for proc in (advice, auto, mapping):
        assert proc.returncode == 2
        assert "Its columns are: Statement line 1" not in proc.stderr
        assert "which long.csv lacks" not in proc.stderr


def test_a_typed_skip_rides_along_in_the_columns_advice(tmp_path: Path) -> None:
    # With the skip typed, the header is read but no mapping reads off it:
    # the --csv line to fill in keeps the skip, or following it read line 1.
    ledger = _write(tmp_path, "main.bean", ING_LEDGER)
    csv = _write(tmp_path, "ingde.csv", ING_DE)
    proc = _bea(tmp_path, "--file", str(ledger), "import", str(csv), "--account", "Assets:Bank:ING", "--csv", "skip=14")
    assert proc.returncode == 2
    assert f"Cannot read a column mapping from the header row of ingde.csv. {ING_COLUMNS}" in proc.stderr
    assert ING_NAME_THEM in proc.stderr


def test_the_frontend_and_engine_search_the_same_head() -> None:
    from bea_engine import csv_mapper as engine
    from cli import csv_mapper as frontend

    assert frontend._HEADER_SEARCH_RECORDS == engine._HEADER_SEARCH_RECORDS


def test_repeated_header_skipped_with_note(tmp_path: Path) -> None:
    ledger = _write(tmp_path, "main.bean", LEDGER)
    csv = _write(tmp_path, "repeat.csv", REPEAT)
    proc = _bea(tmp_path, "--file", str(ledger), "import", str(csv), "--account", "Assets:Checking", "--apply")
    assert proc.returncode == 0, proc.stderr
    out = proc.stderr + proc.stdout
    assert "Skipped 1 repeated header line(s) (3); they are page breaks, not data." in out
    assert "Wrote 2 entries" in out


def test_recall_does_not_replay_skip_across_header_lines(tmp_path: Path) -> None:
    ledger = _write(tmp_path, "main.bean", LEDGER)
    sep = _write(tmp_path, "sep.csv", SEP)
    first = _bea(
        tmp_path,
        "--file",
        str(ledger),
        "import",
        str(sep),
        "--account",
        "Assets:Checking",
        "--csv",
        f"{SPEC},skip=1",
        "--apply",
    )
    assert first.returncode == 0, first.stderr
    # Same header text at line 1 must not replay sep.csv's skip=1.
    lined = _write(
        tmp_path,
        "lined.csv",
        "Date,Description,Amount\n2024-01-05,Salary,1995.50\n2024-01-06,Bonus,100.00\n",
    )
    proc = _bea(tmp_path, "--file", str(ledger), "import", str(lined), "--account", "Assets:Checking")
    assert proc.returncode == 0, proc.stderr
    assert "skip=1" not in proc.stderr + proc.stdout


def test_footer_refused_as_not_a_data_row(tmp_path: Path) -> None:
    ledger = _write(tmp_path, "main.bean", LEDGER)
    csv = _write(tmp_path, "foot.csv", FOOTER)
    proc = _bea(tmp_path, "--file", str(ledger), "import", str(csv), "--account", "Assets:Checking")
    assert proc.returncode == 2
    assert (
        "Row 2 (line 3): 'End of statement' in column 'Date' is not a data row. "
        "Remove the line and import again." in proc.stderr
    )
    assert "pass --date-format" not in proc.stderr


def test_duplicate_column_advises_rename_without_example(tmp_path: Path) -> None:
    ledger = _write(tmp_path, "main.bean", LEDGER)
    csv = _write(tmp_path, "dup.csv", DUP)
    proc = _bea(tmp_path, "--file", str(ledger), "import", str(csv), "--account", "Assets:Checking")
    assert proc.returncode == 2
    assert "rename the duplicates so each mapped column is unique" in proc.stderr
    assert "For example:" not in proc.stderr


def test_bad_skip_refused_before_reading(tmp_path: Path) -> None:
    ledger = _write(tmp_path, "main.bean", LEDGER)
    csv = _write(tmp_path, "pa.csv", PREAMBLE)
    bad = _bea(
        tmp_path,
        "--file",
        str(ledger),
        "import",
        str(csv),
        "--account",
        "Assets:Checking",
        "--csv",
        f"{SPEC},skip=x",
    )
    assert bad.returncode == 2
    assert "Bad --csv skip 'x': use a whole number of leading rows." in bad.stderr
    past_end = _bea(
        tmp_path,
        "--file",
        str(ledger),
        "import",
        str(csv),
        "--account",
        "Assets:Checking",
        "--csv",
        f"{SPEC},skip=9",
    )
    assert past_end.returncode == 2
    assert "skip=9 skips every record of pa.csv" in past_end.stderr

"""A German bank's not-posted status is left out, and a status bea cannot read is named (w1/597).

DKB marks a charge that has not posted `Vorgemerkt` in its `Status` column,
and Sparkasse's CSV-CAMT export `Umsatz vorgemerkt` in its `Info` column. The
status words were English only, so with `status=Status` mapped a hotel hold
was imported as posted and, once it posted at its final amount, booked twice
with exit 0; unmapped, the column got no `status=` hint. A mapped status
column whose values bea reads as neither pending nor posted was ignored
without a word.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from typer.testing import CliRunner

from bea_engine import csv_mapper as engine
from cli import csv_mapper as frontend
from cli.main import app

runner = CliRunner()
LEDGER = 'option "operating_currency" "EUR"\n2026-01-01 open Assets:DKB\n2026-01-01 open Expenses:Uncategorized\n'
DKB_HEADER = (
    '"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";'
    '"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n'
)
DKB_MAPPING = "date=Buchungsdatum,amount=Betrag (€),payee=Zahlungsempfänger*in,narration=Verwendungszweck"
SPARKASSE_HEADER = (
    '"Auftragskonto";"Buchungstag";"Valutadatum";"Buchungstext";"Verwendungszweck";'
    '"Beguenstigter/Zahlungspflichtiger";"Betrag";"Waehrung";"Info"\n'
)
SPARKASSE_MAPPING = "date=Buchungstag,amount=Betrag,payee=Beguenstigter/Zahlungspflichtiger,narration=Verwendungszweck"


def _dkb_row(day: str, status: str, payee: str, amount: str) -> str:
    return f'"{day}";"{day}";"{status}";"Max Muster";"{payee}";"Kaution";"Ausgang";"DE00";"{amount}";"";"";""\n'


def _sparkasse_row(day: str, payee: str, amount: str, info: str) -> str:
    return f'"DE00";"{day}";"{day}";"KARTENZAHLUNG";"Tankstelle";"{payee}";"{amount}";"EUR";"{info}"\n'


def _import(tmp_path: Path, body: str, mapping: str, *flags: str, json_mode: bool = True) -> Any:
    if not (tmp_path / "main.bean").exists():
        (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "bank.csv").write_text(body, encoding="utf-8")
    result = runner.invoke(
        app,
        [*(["--json"] if json_mode else []), "--no-input", "--file", str(tmp_path / "main.bean")]
        + ["import", str(tmp_path / "bank.csv"), "--csv", mapping, "--account", "Assets:DKB", *flags],
    )
    assert result.exit_code == 0, result.output
    return json.loads(result.stdout)["data"] if json_mode else result.output


def test_a_dkb_hold_is_left_out_and_books_once_when_it_posts(tmp_path: Path, bea_config_dir: Path) -> None:
    jan = DKB_HEADER + _dkb_row("16.01.26", "Vorgemerkt", "Hotel Adlon", "-200,00")
    jan += _dkb_row("15.01.26", "Gebucht", "Bäckerei", "-4,50")

    data = _import(tmp_path, jan, f"{DKB_MAPPING},status=Status", "--apply")

    assert [row["payee"] for row in data["rows"]] == ["Bäckerei"]
    assert data["skipped_pending"] == 1
    assert any("Left out 1 pending row(s) (16.01.26 Hotel Adlon Kaution -200,00)" in note for note in data["notes"]), (
        data["notes"]
    )
    assert not any("does not read as pending or posted" in note for note in data["notes"]), data["notes"]
    feb = DKB_HEADER + _dkb_row("18.01.26", "Gebucht", "Hotel Adlon", "-180,00")
    assert _import(tmp_path, feb, f"{DKB_MAPPING},status=Status", "--apply")["written"] == 1
    ledger = (tmp_path / "main.bean").read_text()
    assert "-180.00 EUR" in ledger
    assert "-200.00 EUR" not in ledger


def test_the_dkb_preview_text_names_the_hold(tmp_path: Path, bea_config_dir: Path) -> None:
    body = DKB_HEADER + _dkb_row("16.01.26", "vorgemerkt", "Hotel Adlon", "-200,00")

    output = _import(tmp_path, body, f"{DKB_MAPPING},status=Status", json_mode=False)

    assert "Left out 1 pending row(s) (16.01.26 Hotel Adlon Kaution -200,00)" in output
    assert "0 ready" in output
    assert "1 pending row left out" in output


def test_a_sparkasse_info_column_reads_as_status(tmp_path: Path, bea_config_dir: Path) -> None:
    body = SPARKASSE_HEADER + _sparkasse_row("16.01.26", "Aral", "-80,00", "Umsatz vorgemerkt")
    body += _sparkasse_row("15.01.26", "Shell", "-60,00", "Umsatz gebucht")

    mapped = _import(tmp_path, body, f"{SPARKASSE_MAPPING},status=Info")
    unmapped = _import(tmp_path, body, SPARKASSE_MAPPING)

    assert [row["payee"] for row in mapped["rows"]] == ["Shell"]
    assert mapped["skipped_pending"] == 1
    assert not any("does not read as pending or posted" in note for note in mapped["notes"]), mapped["notes"]
    assert unmapped["ready"] == 2
    assert any("Column 'Info' marks 1 row(s) pending" in note for note in unmapped["notes"]), unmapped["notes"]


def test_an_unmapped_vorgemerkt_column_suggests_status(tmp_path: Path, bea_config_dir: Path) -> None:
    body = DKB_HEADER + _dkb_row("16.01.26", "Vorgemerkt", "Hotel Adlon", "-200,00")

    data = _import(tmp_path, body, DKB_MAPPING)

    assert data["ready"] == 1
    assert data["skipped_pending"] == 0
    assert any(
        "Column 'Status' marks 1 row(s) pending" in note and "Add status=Status" in note for note in data["notes"]
    ), data["notes"]


def test_a_status_bea_cannot_read_is_named(tmp_path: Path, bea_config_dir: Path) -> None:
    body = DKB_HEADER + _dkb_row("16.01.26", "Reservado", "Hotel Adlon", "-200,00")
    body += _dkb_row("17.01.26", "Gebucht", "Bäckerei", "-4,50")
    body += _dkb_row("18.01.26", "Reservado", "Hotel Adlon", "-20,00")
    body += _dkb_row("19.01.26", "In Bearbeitung", "Taxi", "-12,00")

    data = _import(tmp_path, body, f"{DKB_MAPPING},status=Status")
    output = _import(tmp_path, body, f"{DKB_MAPPING},status=Status", json_mode=False)

    note = (
        "Column 'Status' holds 'Reservado', 'In Bearbeitung', which bea does not read as pending or posted; "
        "those rows are imported as posted."
    )
    assert data["ready"] == 4
    assert data["skipped_pending"] == 0
    assert note in data["notes"]
    assert note in output


def test_posted_and_blank_status_columns_stay_quiet(tmp_path: Path, bea_config_dir: Path) -> None:
    header = "Date,Description,Amount,Status\n"
    for statuses in (["Posted", "Completed", "Cleared"], ["Gebucht", "GEBUCHT", "Umsatz gebucht"], ["", " ", ""]):
        body = header + "".join(f"2026-01-1{index},R{index},-1.00,{status}\n" for index, status in enumerate(statuses))

        data = _import(tmp_path, body, "date=Date,narration=Description,amount=Amount,status=Status")

        assert data["ready"] == 3, statuses
        assert data["notes"] == ["Using column mapping (--csv)."], (statuses, data["notes"])


def test_the_english_words_still_lead(tmp_path: Path, bea_config_dir: Path) -> None:
    body = DKB_HEADER + _dkb_row("16.01.26", "Pending", "Hotel Adlon", "-200,00")

    mapped = _import(tmp_path, body, f"{DKB_MAPPING},status=Status")
    unmapped = _import(tmp_path, body, DKB_MAPPING)

    assert mapped["skipped_pending"] == 1
    assert any("Left out 1 pending row(s)" in note for note in mapped["notes"]), mapped["notes"]
    assert any("Column 'Status' marks 1 row(s) pending" in note for note in unmapped["notes"]), unmapped["notes"]


def test_the_frontend_and_engine_read_the_german_words() -> None:
    for word in ["Vorgemerkt", "VORGEMERKT", " Umsatz vorgemerkt "]:
        assert engine.is_pending(word), word
        assert frontend.is_unposted(word), word
    for word in ["Gebucht", "Umsatz gebucht", "Posted", ""]:
        assert not engine.is_pending(word), word
        assert not engine.is_unread_status(word), word
    assert engine.is_unread_status("Reservado")
    assert not engine.POSTED_STATUSES & (engine.PENDING_STATUSES | engine.NEVER_POSTED_STATUSES)

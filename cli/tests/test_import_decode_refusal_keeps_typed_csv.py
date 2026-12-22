"""The `--csv` text a decode refusal prints keeps what was typed beside it (w1/648).

`--csv sign=ledger` or `decimal=comma` on a cp1252 export was told to pass
`--csv encoding=cp1252`; followed, the preview exited 0 with the wrong sign or
scale. The remembered-sign refusal and notes, and the inferred mapping's echo of
`delimiter=comma`, dropped typed keys the same way. Each test takes the text
out of the output, runs it, and compares the rows.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from tests.test_import_header_refusal_keeps_reading_keys import _books, _import, _printed, _refusal, _rows
from tests.test_import_source_facts import _bea

CP1252 = "Date;Description;Amount\n2026-03-14;Café;4,50\n"
COLUMNS = "date=Date,amount=Amount,narration=Description"


def _offered(message: str) -> str:
    """The `--csv` value offered, the message cut before the prose that follows it."""
    return _printed(message.split(" only if ")[0].split(" if that is ")[0])


@pytest.mark.parametrize(
    ("csv", "typed", "offered", "rows"),
    [
        (CP1252, "sign=ledger", "sign=ledger,encoding=cp1252", [("Café", "-4.50 EUR")]),
        (
            CP1252.replace("4,50", "1.234"),
            "decimal=comma",
            "decimal=comma,encoding=cp1252",
            [("Café", "1234 EUR")],
        ),
        (
            CP1252,
            "delimiter=;,encoding=utf-8,sign=ledger",
            "delimiter=;,sign=ledger,encoding=cp1252",
            [("Café", "-4.50 EUR")],
        ),
        (f"Report\n{CP1252}", "skip=1,sign=ledger", "skip=1,sign=ledger,encoding=cp1252", [("Café", "-4.50 EUR")]),
        (
            "Day;Text to show;In;Memo\n2026-03-14;Café;4,50;x\n",
            "date=Day,amount=In,narration=Text to show,sign=ledger",
            "date=Day,amount=In,narration=Text to show,sign=ledger,encoding=cp1252",
            [("Café", "-4.50 EUR")],
        ),
        (
            "2026-03-14;Café;4,50\n",
            "header=none,date=1,narration=2,amount=3,sign=ledger",
            "header=none,date=1,narration=2,amount=3,sign=ledger,encoding=cp1252",
            [("Café", "-4.50 EUR")],
        ),
    ],
    ids=["sign", "decimal", "delimiter-and-utf-8", "skip", "columns", "positions"],
)
def test_the_offered_encoding_keeps_what_was_typed(
    tmp_path: Path, csv: str, typed: str, offered: str, rows: list[tuple[str, str]]
) -> None:
    _books(tmp_path, csv, "cp1252")
    line = _offered(_refusal(tmp_path, typed))

    assert line == offered
    assert _rows(tmp_path, line) == rows


def test_a_mapping_only_the_engine_would_decode_keeps_its_columns(tmp_path: Path) -> None:
    """With the separator and the date format typed, nothing before the engine read the file."""
    _books(tmp_path, CP1252, "cp1252")
    run = ("import", "bank.csv", "--account", "Assets:Bank", "--date-format", "%Y-%m-%d", "--csv")
    refused = _bea(tmp_path, *run, f"{COLUMNS},sign=ledger,delimiter=;")
    assert refused.returncode == 2, refused.stdout
    line = _offered(json.loads(refused.stderr)["error"]["message"])

    assert line == f"{COLUMNS},sign=ledger,delimiter=;,encoding=cp1252"
    followed = _bea(tmp_path, *run, line)
    assert followed.returncode == 0, followed.stderr
    assert [row["amount"] for row in json.loads(followed.stdout)["data"]["rows"]] == ["-4.50 EUR"]


def test_the_latin_1_offer_keeps_what_was_typed(tmp_path: Path) -> None:
    # 0x81 is no cp1252 character.
    _books(tmp_path, "Date,Description,Amount\n2026-03-14,Caf\x81,4.50\n", "latin-1")
    line = _offered(_refusal(tmp_path, "sign=ledger"))

    assert line == "sign=ledger,encoding=latin-1"
    assert [amount for _narration, amount in _rows(tmp_path, line)] == ["-4.50 EUR"]


@pytest.mark.parametrize("typed", ["auto", "encoding=utf-8", None])
def test_with_nothing_typed_to_keep_the_offer_is_the_encoding_alone(tmp_path: Path, typed: str | None) -> None:
    _books(tmp_path, CP1252, "cp1252")
    result = _bea(tmp_path, "import", "bank.csv", "--account", "Assets:Bank", *(["--csv", typed] if typed else []))

    assert result.returncode == 2, result.stdout
    assert "or pass --csv encoding=cp1252 only if" in json.loads(result.stderr)["error"]["message"]


def _notes(result: subprocess.CompletedProcess[str]) -> list[str]:
    assert result.returncode == 0, result.stderr
    return [str(note) for note in json.loads(result.stdout)["data"]["notes"]]


def test_keys_over_a_remembered_mapping_are_kept(tmp_path: Path) -> None:
    _books(tmp_path, "Date,Description,Amount\n2026-03-14,Cafe,4.50\n")
    assert _import(tmp_path, COLUMNS).returncode == 0
    (tmp_path / "bank.csv").write_text("Date,Description,Amount\n2026-04-14,Café,4.50\n", encoding="cp1252")
    line = _offered(_refusal(tmp_path, "sign=ledger"))

    assert line == "sign=ledger,encoding=cp1252"
    assert _rows(tmp_path, line) == [("Café", "-4.50 EUR")]


def test_the_refusal_of_a_changed_ledger_signed_file_keeps_the_typed_keys(tmp_path: Path) -> None:
    _books(tmp_path, "Date,Description,Amount\n2026-03-14,Cafe,4.50\n")
    assert _import(tmp_path, f"{COLUMNS},sign=ledger").returncode == 0
    (tmp_path / "bank.csv").write_text("Date,Description,Amount\n2026-04-14,Café,1.234\n", encoding="cp1252")
    message = _refusal(tmp_path, "encoding=cp1252,decimal=comma")
    assert "sign=ledger was chosen for it" in message
    line = _printed(message.split(" to confirm ")[0])

    assert line == "encoding=cp1252,decimal=comma,sign=ledger"
    assert _rows(tmp_path, line) == [("Café", "-1234 EUR")]


def test_the_note_that_sign_is_not_carried_keeps_the_typed_keys(tmp_path: Path) -> None:
    _books(tmp_path, "Date,Description,Amount\n2026-03-14,Cafe,4.50\n")
    assert _import(tmp_path, "sign=ledger").returncode == 0
    (tmp_path / "april.csv").write_text("Date,Description,Amount\n2026-04-14,Taxi,1.234\n")
    run = ("import", "april.csv", "--csv")
    (note,) = [note for note in _notes(_bea(tmp_path, *run, "decimal=comma")) if "never carried" in note]
    line = _printed(note.split(" if it is ledger-signed")[0])

    assert line == "decimal=comma,sign=ledger"
    followed = _bea(tmp_path, *run, line)
    assert followed.returncode == 0, followed.stderr
    assert [row["amount"] for row in json.loads(followed.stdout)["data"]["rows"]] == ["-1234 EUR"]


def test_the_remembered_encoding_notice_keeps_the_typed_keys(tmp_path: Path) -> None:
    _books(tmp_path, CP1252, "cp1252")
    assert _import(tmp_path, "encoding=cp1252").returncode == 0
    (note,) = [note for note in _notes(_import(tmp_path, "sign=ledger")) if "may misread" in note]

    assert "pass --csv sign=ledger,encoding=cp1252 explicitly" in note


def test_the_mapping_read_off_a_header_keeps_a_comma_detection_would_not_choose(tmp_path: Path) -> None:
    """The echoed mapping, pasted without `delimiter=comma`, was refused as naming columns the file lacks."""
    _books(tmp_path, "Date,Description,Amount,N;o;t;e;s\n2026-03-14,Rent,4.50,a;b;c;d;e\n")
    refused = _bea(tmp_path, "import", "bank.csv", "--csv", "delimiter=comma")
    assert refused.returncode == 2, refused.stdout
    message = json.loads(refused.stderr)["error"]["message"]
    line = _printed(message.split("), but not which account")[0])

    assert line == f"{COLUMNS},delimiter=comma"
    assert _rows(tmp_path, line) == [("Rent", "4.50 EUR")]

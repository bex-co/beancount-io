"""`bea import` reads a Volksbank or Raiffeisenbank export's Soll/Haben as its direction (w1/624).

The cooperative banks' older export gives every `Umsatz` unsigned and says
each row's direction in a `Soll/Haben` column: `S` (Soll, money out) or `H`
(Haben, money in). bea read neither `Umsatz` as the amount nor `S`/`H` as
directions, so the mapping its refusal asked for booked the debit as money
in, exit 0, and `direction=Soll/Haben` refused `S`. Now `Umsatz` is the
amount, `direction=` reads S/H and Soll/Haben, and the unmapped column is
refused while the amounts carry no sign: Soll/Haben under any header, S/H
only under a header shaped like a direction column, so a Size column of S
and H is left alone. All rows are synthetic, in the layout as publicly
described.
"""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import pytest

from cli.csv_mapper import infer_mapping
from tests.test_import_amount_header_currency import _text_run
from tests.test_import_out_in_direction_words import WORDS
from tests.test_import_source_facts import _bea, _written

LEDGER = (
    'option "operating_currency" "EUR"\n'
    "2025-01-01 open Assets:Girokonto EUR\n"
    "2025-01-01 open Expenses:Uncategorized EUR\n"
)
HEADER = ["Buchungstag", "Vorgang/Verwendungszweck", "Währung", "Umsatz", "Soll/Haben"]
SPEC = "date=Buchungstag,amount=Umsatz,narration=Vorgang/Verwendungszweck,currency=Währung"


def _vr(column: str = "Soll/Haben", words: tuple[str, str] = ("S", "H")) -> str:
    return (
        f"Buchungstag;Vorgang/Verwendungszweck;Währung;Umsatz;{column}\n"
        f"15.01.2025;REWE Markt;EUR;12,50;{words[0]}\n"
        f"16.01.2025;Gehalt Januar;EUR;2.500,00;{words[1]}\n"
    )


#: The export as downloaded: 15 lines before the header, Windows-1252, CRLF,
#: and a free text that runs over two lines.
PREAMBLE = [
    '"Volksbank Musterstadt eG"',
    "",
    '"Umsatzanzeige"',
    "",
    '"BLZ:";"10000000";;"Datum:";"20.01.2025"',
    '"Konto:";"1234567";;"Uhrzeit:";"10:00:00"',
    '"Abfrage von:";"Max Mustermann";;"Kontoinhaber:";"Max Mustermann"',
    "",
    '"Zeitraum:";;"von:";"01.01.2025";"bis:";"20.01.2025"',
    '"Betrag in EUR:";;"von:";" ";"bis:";" "',
    '"Sortiert nach:";"Buchungstag";"absteigend"',
    "",
    "",
    "",
    "",
]
FULL = "\r\n".join(
    [
        *PREAMBLE,
        '"Buchungstag";"Valuta";"Textschlüssel";"Primanota";"Zahlungsempfänger";"ZahlungsempfängerKto";'
        '"ZahlungsempfängerBLZ";"Vorgang/Verwendungszweck";"Währung";"Umsatz";"Soll/Haben"',
        '"15.01.2025";"15.01.2025";"005";"9201";"REWE Markt";"DE00000000000000000001";"BIC1";'
        '"Lastschrift\nREWE SAGT DANKE";"EUR";"12,50";"S"',
        '"16.01.2025";"16.01.2025";"051";"9202";"Muster GmbH";"DE00000000000000000002";"BIC2";'
        '"Gehalt\nJanuar";"EUR";"2.500,00";"H"',
        "",
    ]
)


def _book(tmp_path: Path, body: str | bytes, name: str = "vr.csv") -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    (tmp_path / name).write_bytes(body if isinstance(body, bytes) else body.encode("utf-8"))
    return ledger


def _import(tmp_path: Path, *args: str, name: str = "vr.csv") -> subprocess.CompletedProcess[str]:
    return _bea(tmp_path, "import", name, "--account", "Assets:Girokonto", *args)


def _rows(result: subprocess.CompletedProcess[str]) -> list[dict[str, str]]:
    assert result.returncode == 0, result.stderr or result.stdout
    rows: list[dict[str, str]] = json.loads(result.stdout)["data"]["rows"]
    return rows


def _error(result: subprocess.CompletedProcess[str]) -> str:
    assert result.returncode == 2, result.stdout
    message: str = json.loads(result.stderr)["error"]["message"]
    return message


def test_umsatz_is_the_amount() -> None:
    inferred = infer_mapping(HEADER)

    assert inferred is not None
    assert inferred.spec == SPEC


@pytest.mark.parametrize("mapping", ["inferred", "auto", "explicit"])
def test_an_unmapped_soll_haben_column_is_refused_naming_it(tmp_path: Path, mapping: str) -> None:
    ledger = _book(tmp_path, _vr())
    before = ledger.read_bytes()
    args = {"inferred": [], "auto": ["--csv", "auto"], "explicit": ["--csv", SPEC]}[mapping]

    for apply in ([], ["--apply"]):
        message = _error(_import(tmp_path, *args, *apply))

        assert "Column 'Soll/Haben' looks like a direction column ('S', ...)" in message
        assert f"Add direction=Soll/Haben to the --csv mapping ({WORDS})." in message
        assert ledger.read_bytes() == before

    text = _text_run(tmp_path, "import", "vr.csv", "--account", "Assets:Girokonto", *args, "--apply")
    assert text.returncode == 2, text.stdout
    assert "Add direction=Soll/Haben to the --csv mapping" in " ".join(text.stderr.split())
    assert ledger.read_bytes() == before


@pytest.mark.parametrize(
    ("column", "words"),
    [
        ("Soll/Haben", ("S", "H")),
        ("Soll/Haben", ("Soll", "Haben")),
        ("S/H", ("s", "h")),
        ("Soll-/Haben-Kennzeichen", ("S", "H")),
    ],
)
def test_direction_reads_soll_and_haben(tmp_path: Path, column: str, words: tuple[str, str]) -> None:
    _book(tmp_path, _vr(column, words))
    mapping = f"{SPEC},direction={column}"

    assert [row["amount"] for row in _rows(_import(tmp_path, "--csv", mapping))] == ["-12.50 EUR", "2500.00 EUR"]
    preview = _text_run(tmp_path, "import", "vr.csv", "--account", "Assets:Girokonto", "--csv", mapping)
    assert preview.returncode == 0, preview.stderr
    assert re.search(r"REWE Markt\s+-12\.50 EUR.*\n.*Gehalt Januar\s+2500\.00 EUR", preview.stdout), preview.stdout

    assert _written(_import(tmp_path, "--csv", mapping, "--apply")) == 2
    balance = _text_run(tmp_path, "balance", "Girokonto")
    assert balance.returncode == 0, balance.stderr
    assert re.search(r"Girokonto\s+2,487\.50 EUR", balance.stdout), balance.stdout
    assert _bea(tmp_path, "check").returncode == 0


@pytest.mark.parametrize(
    ("column", "words"),
    [
        ("S/H", ("S", "H")),
        ("Soll-/Haben-Kennzeichen", ("S", "H")),
        # The full words count under any header, as DEBIT/CREDIT do.
        ("Buchungsart", ("Soll", "Haben")),
    ],
)
def test_soll_haben_under_another_header_is_refused_naming_it(
    tmp_path: Path, column: str, words: tuple[str, str]
) -> None:
    ledger = _book(tmp_path, _vr(column, words))
    before = ledger.read_bytes()

    message = _error(_import(tmp_path))

    assert f"Column {column!r} looks like a direction column ({words[0]!r}, ...)" in message
    assert f"Add direction={column} to the --csv mapping" in message
    assert ledger.read_bytes() == before


def test_a_size_column_of_s_and_h_imports_as_before(tmp_path: Path) -> None:
    _book(tmp_path, "Date,Description,Amount,Size\n2025-01-15,Shirt,12.50,S\n2025-01-16,Coat,80.00,H\n", "size.csv")

    rows = _rows(_import(tmp_path, name="size.csv"))

    assert [row["amount"] for row in rows] == ["12.50 EUR", "80.00 EUR"]
    assert [row["narration"] for row in rows] == ["Shirt", "Coat"]


def test_the_export_as_downloaded_is_refused_then_read_with_its_direction(tmp_path: Path) -> None:
    ledger = _book(tmp_path, FULL.encode("cp1252"))
    before = ledger.read_bytes()

    message = _error(_import(tmp_path, "--csv", "skip=15,encoding=cp1252"))
    assert "Column 'Soll/Haben' looks like a direction column ('S', ...)" in message
    assert ledger.read_bytes() == before

    mapping = (
        "date=Buchungstag,amount=Umsatz,payee=Zahlungsempfänger,narration=Vorgang/Verwendungszweck,"
        "currency=Währung,direction=Soll/Haben,skip=15,encoding=cp1252"
    )
    rows = _rows(_import(tmp_path, "--csv", mapping))
    assert [(row["payee"], row["amount"]) for row in rows] == [
        ("REWE Markt", "-12.50 EUR"),
        ("Muster GmbH", "2500.00 EUR"),
    ]
    assert _written(_import(tmp_path, "--csv", mapping, "--apply")) == 2
    balance = _text_run(tmp_path, "balance", "Girokonto")
    assert re.search(r"Girokonto\s+2,487\.50 EUR", balance.stdout), balance.stdout

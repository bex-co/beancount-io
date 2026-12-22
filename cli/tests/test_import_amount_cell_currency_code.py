"""An amount cell's ISO 4217 code is read like a currency symbol (w1/582).

mBank writes each amount with its code after it and a space between
thousands: `-1 234,56 PLN`. A one-character symbol (`4,50 €`, `$4.50`) was
stripped and checked, a code was not, so row 1 was refused as unparseable and
nothing imported, whatever `--csv` said. The code is now stripped on either
side of the number and checked against the row's commodity like `€`; any other
word beside the number is still refused, and the refusal names it.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from tests.test_import_source_facts import _bea, _written

PLN = 'option "operating_currency" "PLN"\n2026-01-01 open Assets:Checking PLN\n2026-01-01 open Expenses:Uncategorized\n'
USD = PLN.replace("PLN", "USD")
# An mBank account history, shortened, with synthetic rows.
MBANK = (
    "#Data operacji;#Opis operacji;#Rachunek;#Kategoria;#Kwota;#Saldo po operacji;\n"
    '2026-01-05;"QA SYNTHETIC SKLEP";"eKonto 0000";"Zakupy";{first};8 765,44 PLN;\n'
    '2026-01-09;"QA SYNTHETIC WYPLATA";"eKonto 0000";"Wynagrodzenie";{second};13 765,44 PLN;\n'
)
MAPPING = "date=#Data operacji,narration=#Opis operacji,amount=#Kwota"
IMPORT = ["import", "lista.csv", "--account", "Assets:Checking"]


def _books(tmp_path: Path, csv: str, ledger: str = PLN) -> bytes:
    (tmp_path / "main.bean").write_text(ledger)
    (tmp_path / "lista.csv").write_text(csv, encoding="utf-8")
    return (tmp_path / "main.bean").read_bytes()


def _mbank(first: str = "-1 234,56 PLN", second: str = "5 000,00 PLN") -> str:
    return MBANK.format(first=first, second=second)


def _refusal(result: subprocess.CompletedProcess[str]) -> str:
    assert result.returncode == 2, result.stdout
    return " ".join(str(json.loads(result.stderr)["error"]["message"]).split())


def _source_postings(tmp_path: Path) -> list[str]:
    return [
        " ".join(line.split()[1:])
        for line in (tmp_path / "main.bean").read_text().splitlines()
        if line.startswith("  Assets:Checking ")
    ]


@pytest.mark.parametrize("extra", ["", ",currency=PLN", ",decimal=comma"], ids=["bare", "currency", "decimal"])
def test_the_mbank_export_previews_and_applies_in_pln(tmp_path: Path, extra: str) -> None:
    before = _books(tmp_path, _mbank())

    preview = _bea(tmp_path, *IMPORT, "--csv", MAPPING + extra)

    assert preview.returncode == 0, preview.stderr
    data = json.loads(preview.stdout)["data"]
    assert data["ready"] == 2
    assert [row["amount"] for row in data["rows"]] == ["-1234.56 PLN", "5000.00 PLN"]
    assert (tmp_path / "main.bean").read_bytes() == before

    assert _written(_bea(tmp_path, *IMPORT, "--csv", MAPPING + extra, "--apply")) == 2
    assert _source_postings(tmp_path) == ["-1234.56 PLN", "5000.00 PLN"]
    assert _bea(tmp_path, "check").returncode == 0
    # The same file again is the same two rows, not two new ones.
    assert _written(_bea(tmp_path, *IMPORT, "--csv", MAPPING + extra, "--apply", "--duplicates", "skip")) == 0


@pytest.mark.parametrize(
    "first",
    ["PLN -1 234,56", "PLN-1 234,56", "-1 234,56PLN", "(1 234,56) PLN", "PLN (1 234,56)", "1 234,56- PLN"],
)
def test_the_code_reads_on_either_side_of_the_number_and_its_sign(tmp_path: Path, first: str) -> None:
    _books(tmp_path, _mbank(first=first, second="PLN 5 000,00"))

    assert _written(_bea(tmp_path, *IMPORT, "--csv", MAPPING, "--apply")) == 2
    assert _source_postings(tmp_path) == ["-1234.56 PLN", "5000.00 PLN"]


def test_a_point_decimal_column_with_a_symbol_and_a_code_reads_too(tmp_path: Path) -> None:
    _books(tmp_path, _mbank(first="-$1,234.56 USD", second="USD 5,000.00"), ledger=USD)

    assert _written(_bea(tmp_path, *IMPORT, "--csv", MAPPING, "--apply")) == 2
    assert _source_postings(tmp_path) == ["-1234.56 USD", "5000.00 USD"]


@pytest.mark.parametrize("first", ["-12,50 EUR", "EUR -12,50"])
def test_a_code_that_contradicts_the_row_is_refused_like_the_euro_sign(tmp_path: Path, first: str) -> None:
    before = _books(tmp_path, _mbank(first=first))

    for flags in ([], ["--apply"]):
        message = _refusal(_bea(tmp_path, *IMPORT, "--csv", MAPPING, *flags))

        assert message.startswith(
            "Row 1 (line 2): column '#Kwota' carries EUR, but the row would post PLN, and Assets:Checking is "
            "open for PLN only. "
        )
        assert ",currency=EUR',delimiter=';'" in message
        assert "(bea add open --account ACCOUNT --currency EUR --date YYYY-MM-DD opens one)" in message
        assert "Import the file into an account open for EUR with --account ACCOUNT " in message
        assert (tmp_path / "main.bean").read_bytes() == before


def test_the_euro_sign_control_is_refused_with_the_same_remedies(tmp_path: Path) -> None:
    before = _books(tmp_path, _mbank(first="-12,50 €"))

    message = _refusal(_bea(tmp_path, *IMPORT, "--csv", MAPPING, "--apply"))

    assert message.startswith(
        "Row 1 (line 2): column '#Kwota' carries '€' (EUR), but the row would post PLN, and Assets:Checking is "
        "open for PLN only. "
    )
    assert ",currency=EUR',delimiter=';'" in message
    assert "(bea add open --account ACCOUNT --currency EUR --date YYYY-MM-DD opens one)" in message
    assert (tmp_path / "main.bean").read_bytes() == before


def test_a_code_in_a_debit_column_is_checked_too(tmp_path: Path) -> None:
    before = _books(tmp_path, "Date;Payee;Debit;Credit\n2026-01-05;QA SYNTHETIC SKLEP;12,50 EUR;\n")

    message = _refusal(_bea(tmp_path, *IMPORT, "--csv", "date=Date,payee=Payee,debit=Debit,credit=Credit"))

    assert "column 'Debit' carries EUR, but the row would post PLN" in message
    assert (tmp_path / "main.bean").read_bytes() == before


def test_a_source_account_opened_for_the_code_imports_in_it(tmp_path: Path) -> None:
    ledger = PLN.replace("Assets:Checking PLN", "Assets:Checking EUR")
    _books(tmp_path, _mbank(first="-12,50 EUR", second="5 000,00 EUR"), ledger=ledger)

    assert _written(_bea(tmp_path, *IMPORT, "--csv", MAPPING, "--apply")) == 2
    assert _source_postings(tmp_path) == ["-12.50 EUR", "5000.00 EUR"]


@pytest.mark.parametrize("word", ["zł", "abc", "pln", "PLNX"])
def test_any_other_word_beside_the_number_is_refused_naming_it(tmp_path: Path, word: str) -> None:
    cell = f"-1 234,56 {word}"
    before = _books(tmp_path, _mbank(first=cell))

    for flags in ([], ["--apply"]):
        message = _refusal(_bea(tmp_path, *IMPORT, "--csv", MAPPING, *flags))

        assert message.startswith(
            f"Row 1 (line 2): cannot parse amount '{cell}' in column '#Kwota': '{word}' is not an ISO 4217 "
            "currency code. Accepted: plain decimals (1000.50), a currency symbol ($, €) or ISO 4217 code "
            "(EUR, PLN) on either side,"
        )
        assert (tmp_path / "main.bean").read_bytes() == before


def test_a_cell_that_is_only_words_names_none(tmp_path: Path) -> None:
    _books(tmp_path, _mbank(first="QA SYNTHETIC PENDING"))

    message = _refusal(_bea(tmp_path, *IMPORT, "--csv", MAPPING))

    assert "cannot parse amount 'QA SYNTHETIC PENDING' in column '#Kwota'. Accepted:" in message
    assert "is not an ISO 4217" not in message

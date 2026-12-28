"""`bea import` refuses a direction column whose header is blank, giving the mapping by position (w1/625).

A Volksbank or Raiffeisenbank export can head its `S`/`H` column with a
space or nothing at all. The check that refuses an unmapped direction column
beside unsigned amounts counted S/H only under a header that names a
direction, and a blank one names nothing, so every debit was written as money
in with exit 0. With `Soll`/`Haben` there, the refusal told the user to add
`direction=` with an empty name, which `--csv` refuses. Now a blank header
counts as direction-shaped, and since no `--csv` name reaches the column, the
refusal gives the whole mapping by position. All rows are synthetic, in the
layout as publicly described.
"""

from __future__ import annotations

import re
import shlex
from pathlib import Path

import pytest

from tests.test_import_amount_header_currency import _text_run
from tests.test_import_out_in_direction_words import WORDS
from tests.test_import_soll_haben_direction_words import PREAMBLE, SPEC, _book, _error, _import, _rows
from tests.test_import_source_facts import _written

#: What the refusal gives for `_vr()`, pasted back as the `--csv` value.
POSITIONAL = "header=none,skip=1,date=1,amount=4,narration=2,currency=3,direction=5,delimiter=;"


def _vr(column: str = " ", words: tuple[str, str] = ("S", "H"), extra: str = "") -> str:
    return (
        f"Buchungstag;Vorgang/Verwendungszweck;Währung;Umsatz;{column}{extra}\n"
        f"15.01.2025;REWE Markt;EUR;12,50;{words[0]}{extra}\n"
        f"16.01.2025;Gehalt Januar;EUR;2.500,00;{words[1]}{extra}\n"
    )


def _given(message: str) -> str:
    """The `--csv` value the refusal gives, as a shell would pass it."""
    found = re.search(r"--csv (\S+)\.$", message)
    assert found is not None, message
    [spec] = shlex.split(found[1])
    return spec


def _books_both_ways(tmp_path: Path, spec: str, name: str = "vr.csv") -> None:
    """The given mapping previews and writes the debit as money out."""
    rows = _rows(_import(tmp_path, "--csv", spec, name=name))
    assert [row["amount"] for row in rows] == ["-12.50 EUR", "2500.00 EUR"]
    assert _written(_import(tmp_path, "--csv", spec, "--apply", name=name)) == 2
    balance = _text_run(tmp_path, "balance", "Girokonto")
    assert balance.returncode == 0, balance.stderr
    assert re.search(r"Girokonto\s+2,487\.50 EUR", balance.stdout), balance.stdout


@pytest.mark.parametrize("mapping", ["inferred", "auto", "explicit"])
@pytest.mark.parametrize("column", [" ", "", '""'])
def test_a_blank_headed_s_h_column_is_refused_with_the_positional_mapping(
    tmp_path: Path, mapping: str, column: str
) -> None:
    ledger = _book(tmp_path, _vr(column))
    before = ledger.read_bytes()
    args = {"inferred": [], "auto": ["--csv", "auto"], "explicit": ["--csv", SPEC]}[mapping]

    for apply in ([], ["--apply"]):
        message = _error(_import(tmp_path, *args, *apply))

        assert "Column 5 looks like a direction column ('S', ...)" in message
        assert f"map the file by position, counting from 1, with direction=5 ({WORDS})" in message
        assert _given(message) == POSITIONAL
        assert ledger.read_bytes() == before

    text = _text_run(tmp_path, "import", "vr.csv", "--account", "Assets:Girokonto", *args, "--apply")
    assert text.returncode == 2, text.stdout
    assert _given(text.stderr.strip()) == POSITIONAL
    assert ledger.read_bytes() == before

    _books_both_ways(tmp_path, POSITIONAL)


def test_full_words_under_a_blank_header_give_the_positional_mapping_not_an_empty_name(tmp_path: Path) -> None:
    ledger = _book(tmp_path, _vr("", ("Soll", "Haben")))
    before = ledger.read_bytes()

    message = _error(_import(tmp_path))

    assert "Column 5 looks like a direction column ('Soll', ...)" in message
    assert "Column ''" not in message
    assert "direction= " not in message
    assert _given(message) == POSITIONAL
    assert ledger.read_bytes() == before
    _books_both_ways(tmp_path, POSITIONAL)


def test_two_blank_headers_are_read_by_position(tmp_path: Path) -> None:
    # A trailing extra blank column: keyed by name, the two blank headers
    # share one, and the S/H cells were hidden behind the empty last ones.
    ledger = _book(tmp_path, _vr("", extra=";"))
    before = ledger.read_bytes()

    message = _error(_import(tmp_path))

    assert "Column 5 looks like a direction column ('S', ...)" in message
    assert _given(message) == POSITIONAL
    assert ledger.read_bytes() == before
    _books_both_ways(tmp_path, POSITIONAL)


def test_sign_ledger_gives_way_to_the_positional_direction(tmp_path: Path) -> None:
    ledger = _book(tmp_path, _vr())
    before = ledger.read_bytes()

    message = _error(_import(tmp_path, "--csv", f"{SPEC},sign=ledger"))

    assert "so a column of words should decide each row's direction" in message
    assert "with direction=5 in place of sign=ledger" in message
    assert _given(message) == POSITIONAL
    assert ledger.read_bytes() == before


def test_the_export_as_downloaded_is_refused_with_its_skip_and_encoding(tmp_path: Path) -> None:
    full = "\r\n".join(
        [
            *PREAMBLE,
            '"Buchungstag";"Valuta";"Textschlüssel";"Primanota";"Zahlungsempfänger";"ZahlungsempfängerKto";'
            '"ZahlungsempfängerBLZ";"Vorgang/Verwendungszweck";"Währung";"Umsatz";" "',
            '"15.01.2025";"15.01.2025";"005";"9201";"REWE Markt";"DE00000000000000000001";"BIC1";'
            '"Lastschrift\nREWE SAGT DANKE";"EUR";"12,50";"S"',
            '"16.01.2025";"16.01.2025";"051";"9202";"Muster GmbH";"DE00000000000000000002";"BIC2";'
            '"Gehalt\nJanuar";"EUR";"2.500,00";"H"',
            "",
        ]
    )
    ledger = _book(tmp_path, full.encode("cp1252"))
    before = ledger.read_bytes()
    # The mapping IMPORTING.md gives for this export.
    documented = (
        "date=Buchungstag,amount=Umsatz,payee=Zahlungsempfänger,narration=Vorgang/Verwendungszweck,"
        "currency=Währung,skip=15,encoding=cp1252"
    )

    message = _error(_import(tmp_path, "--csv", documented))

    assert "Column 11 looks like a direction column ('S', ...)" in message
    given = _given(message)
    assert given == (
        "header=none,skip=16,date=1,amount=10,payee=5,narration=8,currency=9,direction=11,encoding=cp1252,delimiter=;"
    )
    assert ledger.read_bytes() == before
    rows = _rows(_import(tmp_path, "--csv", given))
    assert [(row["payee"], row["amount"]) for row in rows] == [
        ("REWE Markt", "-12.50 EUR"),
        ("Muster GmbH", "2500.00 EUR"),
    ]
    _books_both_ways(tmp_path, given)


def test_a_constant_currency_and_a_category_column_keep_their_reading(tmp_path: Path) -> None:
    _book(
        tmp_path,
        "Date\tDescription\tAmount\tCategory\t\n"
        "2025-01-15\tREWE Markt\t12.50\tExpenses:Uncategorized\tD\n"
        "2025-01-16\tGehalt Januar\t2500.00\tExpenses:Uncategorized\tC\n",
        "vr.tsv",
    )

    message = _error(
        _import(tmp_path, "--csv", "date=Date,narration=Description,amount=Amount,currency=EUR", name="vr.tsv")
    )

    given = _given(message)
    assert given == "header=none,skip=1,date=1,narration=2,amount=3,currency=EUR,category=4,direction=5,delimiter=tab"
    _books_both_ways(tmp_path, given, name="vr.tsv")


@pytest.mark.parametrize(
    ("body", "amounts"),
    [
        # Signed amounts carry their own direction.
        (
            "Date;Description;Amount; \n2025-01-15;REWE Markt;-12,50;S\n2025-01-16;Gehalt;2500,00;H\n",
            ["-12.50 EUR", "2500.00 EUR"],
        ),
        # A blank-headed column of other values says nothing about direction.
        (
            "Date;Description;Amount; \n2025-01-15;REWE Markt;12,50;X\n2025-01-16;Gehalt;2500,00;Y\n",
            ["12.50 EUR", "2500.00 EUR"],
        ),
        # A trailing separator heads an empty column.
        (
            "Date;Description;Amount;\n2025-01-15;REWE Markt;12,50;\n2025-01-16;Gehalt;2500,00;\n",
            ["12.50 EUR", "2500.00 EUR"],
        ),
    ],
)
def test_a_blank_header_that_decides_nothing_imports_as_before(tmp_path: Path, body: str, amounts: list[str]) -> None:
    _book(tmp_path, body, "bank.csv")

    rows = _rows(_import(tmp_path, name="bank.csv"))

    assert [row["amount"] for row in rows] == amounts

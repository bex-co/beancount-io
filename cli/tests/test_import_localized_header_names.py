"""`bea import` reads a header row in the languages Smart Import reads (w1/605).

Header inference knew English names only, so a Sparkasse, Spanish, French or
Dutch export that dashboard Smart Import maps was refused, and the `--csv`
line the refusal offered left the currency column out: filled in for a
Sparkasse export, its euro rows were written as dollars with exit 0. The CLI
now reads the names `csv-validator.ts` reads (`HEADER_ALIASES`,
`CURRENCY_HEADERS`, `PAYER_HEADERS`), and the tests below read that file so
the two lists cannot drift apart again. All rows are synthetic.
"""

from __future__ import annotations

import csv
import json
import re
import shlex
import shutil
from pathlib import Path

import pytest

from cli.csv_mapper import _FALLBACK_SYNONYMS, _HEADER_SYNONYMS, _header_name, infer_mapping
from tests.test_import_amount_header_currency import _text_run
from tests.test_import_source_facts import _bea

VALIDATOR = Path(__file__).resolve().parents[2] / "dashboard/src/features/importer/utils/csv-validator.ts"
DKB = Path(__file__).parent / "fixtures" / "dkb.csv"
#: Synthetic rows in ING's (Netherlands) account export layout; the
#: dashboard's parser tests read the same file
#: (`dashboard/src/features/importer/hooks/__tests__/fixtures/ing.csv`).
ING = Path(__file__).parent / "fixtures" / "ing.csv"
ING_SPEC = "date=Datum,amount=Bedrag (EUR),payee=Naam / Omschrijving,narration=Mededelingen"
#: The line bea reports for ING's header before asking for its `Af Bij` direction.
ING_READ = f"--csv {shlex.quote(ING_SPEC)},delimiter=';' --date-format %Y%m%d."
#: Smart Import's fields under the CLI's role names.
ROLES = {"date": "date", "payee": "payee", "description": "narration", "amount": "amount"}
#: English names `bea import` read before Smart Import had an alias table;
#: Smart Import reads none of them as these roles.
CLI_ONLY = {
    "amount": {"transaction amount"},
    "narration": {"particulars", "transaction description", "original description", "orig description"},
}
SPARKASSE = (
    '"Auftragskonto";"Buchungstag";"Valutadatum";"Buchungstext";"Verwendungszweck";'
    '"Beguenstigter/Zahlungspflichtiger";"Kontonummer/IBAN";"BIC (SWIFT-Code)";"Betrag";"Waehrung";"Info"\n'
    '"DE00123";"05.01.26";"05.01.26";"KARTENZAHLUNG";"Edeka sagt danke";"EDEKA";"DE99";"BIC";"-23,40";"EUR";'
    '"Umsatz gebucht"\n'
)
SPARKASSE_SPEC = (
    "date=Buchungstag,amount=Betrag,payee=Beguenstigter/Zahlungspflichtiger,narration=Verwendungszweck,"
    "currency=Waehrung"
)


def _strings(block: str) -> list[str]:
    return re.findall(r'"((?:[^"\\]|\\.)*)"', re.sub(r"//[^\n]*", "", block))


def _smart_import() -> dict[str, dict[str, int]]:
    """Each CLI role's names in Smart Import, folded as the CLI folds them, with Smart Import's rank."""
    source = VALIDATOR.read_text(encoding="utf-8")
    table = re.search(r"const HEADER_ALIASES = new Map<string, HeaderAlias>\(\[(.*?)\n\]\);", source, re.S)
    assert table is not None, "HEADER_ALIASES moved: point this test at it"
    names: dict[str, dict[str, int]] = {role: {} for role in (*ROLES.values(), "currency", "payer")}
    groups = re.findall(r'\.\.\.aliases\("(\w+)", (\d+), \[(.*?)\]\)', table[1], re.S)
    assert {field for field, _rank, _block in groups} == ROLES.keys()
    for field, rank, block in groups:
        for name in _strings(block):
            names[ROLES[field]][_header_name(name)] = int(rank)
    for constant, role in (("CURRENCY_HEADERS", "currency"), ("PAYER_HEADERS", "payer")):
        found = re.search(rf"const {constant} = new Set\(\s*\[(.*?)\]\.map\(headerName\)", source, re.S)
        assert found is not None, f"{constant} moved: point this test at it"
        names[role] = dict.fromkeys(map(_header_name, _strings(found[1])), 0)
    return names


SMART_IMPORT = _smart_import()


def _cli_key(role: str, name: str) -> tuple[int, int]:
    """How early the CLI takes a name: a fallback name after every other, then by its place in the list."""
    return (name in _FALLBACK_SYNONYMS.get(role, frozenset()), _HEADER_SYNONYMS[role].index(name))


@pytest.mark.parametrize("role", sorted(SMART_IMPORT))
def test_the_cli_reads_the_names_smart_import_reads(role: str) -> None:
    smart = set(SMART_IMPORT[role])
    cli = set(_HEADER_SYNONYMS[role])

    assert smart - cli == set(), "Smart Import reads these names; add them to `_HEADER_SYNONYMS`"
    assert cli - smart == CLI_ONLY.get(role, set()), "Smart Import does not read these names; add them there too"


@pytest.mark.parametrize("role", sorted(SMART_IMPORT))
def test_the_cli_never_prefers_a_name_smart_import_ranks_later(role: str) -> None:
    # Where Smart Import takes one column over another, the CLI takes the same
    # one or reports both and names that one first in its example.
    ranks = SMART_IMPORT[role]
    for first, rank in ranks.items():
        for later in (name for name, other in ranks.items() if other > rank):
            assert _cli_key(role, first) < _cli_key(role, later), (first, later)


@pytest.mark.parametrize(
    ("header", "spec"),
    [
        (["Fecha", "Concepto", "Importe"], "date=Fecha,amount=Importe,narration=Concepto"),
        (["Datum", "Beschreibung", "Betrag"], "date=Datum,amount=Betrag,narration=Beschreibung"),
        (["Date", "Libellé", "Montant"], "date=Date,amount=Montant,narration=Libellé"),
        (["Datum", "Omschrijving", "Bedrag"], "date=Datum,amount=Bedrag,narration=Omschrijving"),
        # Folded as Smart Import folds them: accents, case, width, a gender star.
        (["FECHA", "Descripcion", "Importe"], "date=FECHA,amount=Importe,narration=Descripcion"),
        (["Ｄａｔｕｍ", "Text", "Betrag", "Empfänger*in"], "date=Ｄａｔｕｍ,amount=Betrag,payee=Empfänger*in"),
        (["Date", "Payee", "Amount", "Description"], "date=Date,amount=Amount,payee=Payee,narration=Description"),
    ],
)
def test_a_localized_header_infers_its_mapping(header: list[str], spec: str) -> None:
    inferred = infer_mapping(header)

    assert inferred is not None
    assert inferred.spec == spec
    assert inferred.ambiguities == []


def test_a_persian_payee_header_spelled_with_a_space_is_the_payee() -> None:
    # Smart Import folds the zero-width non-joiner in `دریافت‌کننده` to a
    # space (`csv-validator.ts` `headerName`, via `foldArabicScript`), so it
    # also reads the same header spelled with an ordinary space. `_header_name`
    # dropped the joiner instead, folding the alias to `دریافتکننده`, and a
    # space-spelled header inferred no payee at all.
    for header in ("دریافت کننده", "دریافت\u200cکننده"):
        inferred = infer_mapping(["تاریخ", header, "مبلغ"])

        assert inferred is not None
        assert inferred.spec == f"date=تاریخ,amount=مبلغ,payee={header}"
        assert inferred.ambiguities == []


def test_a_transaction_date_beside_a_booking_date_stays_ambiguous_naming_the_transaction_date() -> None:
    inferred = infer_mapping(["Buchungstag", "Datum", "Verwendungszweck", "Betrag"])

    assert inferred is not None and inferred.spec is None
    assert inferred.ambiguities == ["date (Buchungstag, Datum)"]
    assert inferred.example == "date=Datum,amount=Betrag,narration=Verwendungszweck"


def test_who_paid_is_read_only_beside_a_payee() -> None:
    inferred = infer_mapping(["Buchungsdatum", "Zahlungspflichtige*r", "Verwendungszweck", "Betrag (€)"])

    assert inferred is not None
    assert inferred.spec == "date=Buchungsdatum,amount=Betrag (€),narration=Verwendungszweck"


def _ledger(tmp_path: Path, currency: str) -> None:
    (tmp_path / "main.bean").write_text(
        f'option "operating_currency" "{currency}"\n'
        "2026-01-01 open Assets:Giro\n2026-01-01 open Expenses:Uncategorized\n"
    )


def _import(tmp_path: Path, *args: str) -> tuple[int, dict]:
    result = _bea(tmp_path, "import", *args, "--account", "Assets:Giro")
    return result.returncode, json.loads(result.stdout or result.stderr)


def _rows(payload: dict) -> list[tuple[str, str | None, str, str]]:
    return [(row["date"], row.get("payee"), row["narration"], row["amount"]) for row in payload["data"]["rows"]]


@pytest.mark.parametrize("mapping", [["--csv", "auto"], []])
def test_a_sparkasse_export_reads_its_currency_column(tmp_path: Path, mapping: list[str]) -> None:
    # A USD ledger whose account takes any currency: the rows are euros.
    _ledger(tmp_path, "USD")
    (tmp_path / "s.csv").write_text(SPARKASSE, encoding="utf-8")

    code, payload = _import(tmp_path, "s.csv", *mapping)

    assert code == 0, payload
    assert f"--csv {SPARKASSE_SPEC},delimiter=';' --date-format %d.%m.%y." in " ".join(payload["data"]["notes"])
    assert _rows(payload) == [("2026-01-05", "EDEKA", "Edeka sagt danke", "-23.40 EUR")]


@pytest.mark.parametrize(
    ("body", "spec", "rows"),
    [
        (
            "Fecha Operación;Fecha Valor;Concepto;Importe;Divisa;Saldo\n"
            "15/01/2026;15/01/2026;Mercadona;-23,40;EUR;100,00\n",
            "date=Fecha Operación,amount=Importe,narration=Concepto,currency=Divisa",
            [("2026-01-15", None, "Mercadona", "-23.40 EUR")],
        ),
        (
            "Date opération;Date valeur;Libellé;Montant;Devise\n15/01/2026;16/01/2026;CARTE MONOPRIX;-23,40;EUR\n",
            "date=Date opération,amount=Montant,narration=Libellé,currency=Devise",
            [("2026-01-15", None, "CARTE MONOPRIX", "-23.40 EUR")],
        ),
        (
            "Datum;Naam;Omschrijving;Bedrag;Munt\n15-01-2026;Albert Heijn;Pinbetaling;-23,40;EUR\n",
            "date=Datum,amount=Bedrag,payee=Naam,narration=Omschrijving,currency=Munt",
            [("2026-01-15", "Albert Heijn", "Pinbetaling", "-23.40 EUR")],
        ),
    ],
    ids=["spanish", "french", "dutch"],
)
def test_a_localized_export_previews_its_mapping_and_commodity(
    tmp_path: Path, body: str, spec: str, rows: list[tuple[str, str | None, str, str]]
) -> None:
    _ledger(tmp_path, "USD")
    (tmp_path / "bank.csv").write_text(body, encoding="utf-8")

    code, payload = _import(tmp_path, "bank.csv", "--csv", "auto")

    assert code == 0, payload
    assert f"--csv {shlex.quote(spec)},delimiter=';'" in " ".join(payload["data"]["notes"])
    assert _rows(payload) == rows


def test_a_dkb_export_reads_its_payee_and_who_paid(tmp_path: Path) -> None:
    _ledger(tmp_path, "EUR")
    shutil.copy(DKB, tmp_path / DKB.name)

    code, payload = _import(tmp_path, DKB.name, "--csv", "skip=4")

    assert code == 0, payload
    notes = " ".join(payload["data"]["notes"])
    assert (
        "--csv 'date=Buchungsdatum,amount=Betrag (€),payee=Zahlungsempfänger*in,payer=Zahlungspflichtige*r,"
        "narration=Verwendungszweck,status=Status,skip=4'"
    ) in notes
    assert _rows(payload) == [
        ("2026-01-15", "Example Grocer", "Card purchase 0001", "-12.34 EUR"),
        ("2026-01-28", "Example Employer GmbH", "Salary January", "1500.00 EUR"),
    ]


def test_a_dkb_export_on_a_dollar_ledger_is_refused_by_its_amount_header(tmp_path: Path) -> None:
    # `Betrag (€)` says each amount is in euros, as w1/566 reads it.
    _ledger(tmp_path, "USD")
    shutil.copy(DKB, tmp_path / DKB.name)

    code, payload = _import(tmp_path, DKB.name, "--csv", "skip=4")

    assert code == 2
    assert (
        "column 'Betrag (€)' names '€' (EUR) in its header, but the row would post USD" in (payload["error"]["message"])
    )


def test_a_refused_header_keeps_its_currency_column_in_the_line_to_fill_in(tmp_path: Path) -> None:
    _ledger(tmp_path, "USD")
    (tmp_path / "bank.csv").write_text("Fecha;Concepto;Cantidad;Moneda\n05/01/2026;Mercadona;-23,40;EUR\n")

    code, payload = _import(tmp_path, "bank.csv", "--csv", "auto")

    assert code == 2
    assert (
        "Name them with --csv date=Fecha,amount=COLUMN,narration=Concepto,currency=Moneda --account Assets:Giro."
        in (payload["error"]["message"])
    )


def test_ings_counterparty_column_is_the_payee() -> None:
    # ING puts the shop or counterparty under `Naam / Omschrijving` and only a
    # card's sequence number, date and terminal under `Mededelingen` (w1/610).
    with ING.open(encoding="utf-8", newline="") as source:
        header = next(csv.reader(source, delimiter=";"))

    inferred = infer_mapping(header)

    assert inferred is not None
    assert inferred.spec == ING_SPEC
    assert inferred.ambiguities == []


@pytest.mark.parametrize("mapping", [["--csv", "auto"], []])
def test_an_ing_export_reports_its_payee_before_asking_for_its_direction(tmp_path: Path, mapping: list[str]) -> None:
    _ledger(tmp_path, "EUR")
    shutil.copy(ING, tmp_path / ING.name)

    shown = _text_run(tmp_path, "import", ING.name, *mapping, "--account", "Assets:Giro")
    code, payload = _import(tmp_path, ING.name, *mapping)

    assert shown.returncode == 2, shown.stdout
    assert f"Read the column mapping from the header row: {ING_READ}" in shown.stdout + shown.stderr
    assert "Add direction=Af Bij to the --csv mapping" in shown.stderr
    assert code == 2
    assert any(ING_READ in detail for detail in payload["error"]["details"])


def _as_read_with_its_direction(tmp_path: Path) -> list[str]:
    """The `--csv` and `--date-format` bea read off ING's header, plus the `direction=` its refusal asks for."""
    _code, payload = _import(tmp_path, ING.name, "--csv", "auto")
    read = next(detail for detail in payload["error"]["details"] if detail.startswith("Read the column mapping"))
    advised = shlex.split(read.removeprefix("Read the column mapping from the header row: ").split(". Pass")[0])
    assert advised[0] == "--csv"
    advised[1] += ",direction=Af Bij"
    return advised


@pytest.mark.parametrize("output", ["text", "json"])
def test_an_ing_export_writes_each_rows_counterparty_as_its_payee(tmp_path: Path, output: str) -> None:
    _ledger(tmp_path, "EUR")
    shutil.copy(ING, tmp_path / ING.name)
    args = [ING.name, *_as_read_with_its_direction(tmp_path), "--apply"]

    if output == "text":
        shown = _text_run(tmp_path, "import", *args, "--account", "Assets:Giro")
        assert shown.returncode == 0, shown.stderr
        assert "Albert Heijn 1234 / Pasvolgnr: 001 15-01-2026 12:34" in shown.stdout
    else:
        code, payload = _import(tmp_path, *args)
        assert code == 0, payload
        assert _rows(payload) == [
            ("2026-01-15", "Albert Heijn 1234", "Pasvolgnr: 001 15-01-2026 12:34", "-23.45 EUR"),
            ("2026-01-16", "Werkgever BV", "Salaris januari", "2500.00 EUR"),
            ("2026-01-17", "NS Reizigers", "Treinkaartje", "-12.10 EUR"),
        ]
    ledger = (tmp_path / "main.bean").read_text()
    assert '2026-01-15 ! "Albert Heijn 1234" "Pasvolgnr: 001 15-01-2026 12:34"\n' in ledger
    assert '2026-01-16 ! "Werkgever BV" "Salaris januari"\n' in ledger
    assert '2026-01-17 ! "NS Reizigers" "Treinkaartje"\n' in ledger
    assert _bea(tmp_path, "check").returncode == 0

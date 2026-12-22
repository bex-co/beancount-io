"""An amount column whose header names its currency is read as that currency (w1/559).

N26 heads its amount column `Amount (EUR)`, Apple Card `Amount (USD)`, German
banks `Betrag (EUR)`. The header was never read: inference refused the file
generically, and following that advice booked every euro row as dollars on a
USD ledger, exit 0 with a green `bea check`, where a `-23.40 €` cell is
refused because its `€` is read.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

from cli.csv_mapper import infer_mapping
from tests.test_import_source_facts import ROOT, _bea, _written

USD = 'option "operating_currency" "USD"\n2025-01-01 open Expenses:Uncategorized\n'
N26 = "Date,Payee,Amount (EUR)\n2025-03-01,REWE,-23.40\n2025-03-02,Arbeitgeber GmbH,2500.00\n"
N26_MAPPING = "date=Date,payee=Payee,amount=Amount (EUR)"
IMPORT = ["import", "bank.csv", "--account", "Assets:N26"]
APPLE_HEADER = [
    "Transaction Date",
    "Clearing Date",
    "Description",
    "Merchant",
    "Category",
    "Type",
    "Amount (USD)",
    "Purchased By",
]
APPLE_SPEC = "date=Transaction Date,amount=Amount (USD),payee=Merchant,narration=Description,category=Category"


def _books(tmp_path: Path, csv: str, *, account: str = "2025-01-01 open Assets:N26\n", extra: str = "") -> bytes:
    (tmp_path / "main.bean").write_text(USD + account + extra)
    (tmp_path / "bank.csv").write_text(csv, encoding="utf-8")
    return (tmp_path / "main.bean").read_bytes()


def _text_run(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    """`bea` as a person runs it: no --json."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
        COLUMNS="400",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", "-f", str(tmp_path / "main.bean"), *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


def _posts(tmp_path: Path, amount: str, account: str = "Assets:N26") -> bool:
    """Whether the ledger posts `amount` to the source account, however the columns align."""
    ledger = (tmp_path / "main.bean").read_text()
    return re.search(rf"^  {re.escape(account)} +{re.escape(amount)}$", ledger, re.M) is not None


def _refusal(result: subprocess.CompletedProcess[str]) -> str:
    assert result.returncode == 2, result.stdout
    return str(json.loads(result.stderr)["error"]["message"])


def test_the_n26_repro_is_refused_naming_the_column_the_code_and_the_remedies(tmp_path: Path) -> None:
    before = _books(tmp_path, N26)

    for flags in ([], ["--apply"]):
        result = _text_run(tmp_path, *IMPORT, "--csv", N26_MAPPING, *flags)

        assert result.returncode == 2, result.stdout
        message = " ".join(result.stderr.split())
        assert "Row 1 (line 2): column 'Amount (EUR)' names EUR in its header, but the row would post USD." in message
        assert (
            f"--csv '{N26_MAPPING},currency=EUR' (after bea add commodity --date YYYY-MM-DD --currency EUR)" in message
        )
        assert "import the file into an account open for EUR with --account ACCOUNT. Nothing was written." in message
        assert (tmp_path / "main.bean").read_bytes() == before
    assert _bea(tmp_path, "check").returncode == 0


def test_the_n26_export_maps_itself_and_reaches_the_currency_refusal_under_json(tmp_path: Path) -> None:
    before = _books(tmp_path, N26)

    result = _bea(tmp_path, *IMPORT, "--apply")

    assert "column 'Amount (EUR)' names EUR in its header, but the row would post USD" in _refusal(result)
    details = " ".join(json.loads(result.stderr)["error"]["details"])
    assert "--csv 'date=Date,amount=Amount (EUR),payee=Payee'" in details
    assert (tmp_path / "main.bean").read_bytes() == before


@pytest.mark.parametrize(
    ("header", "cells"),
    [
        ("EUR", ("-23.40", "2500.00")),
        ("Amount EUR", ("-23.40", "2500.00")),
        ("Betrag (EUR)", ("-23,40", "2500,00")),
        ("Amount (EUR)", ("-23.40", "2500.00")),
    ],
)
def test_every_header_form_that_names_the_code_is_read(tmp_path: Path, header: str, cells: tuple[str, str]) -> None:
    rows = "".join(f'2025-03-0{day},Shop,"{cell}"\n' for day, cell in enumerate(cells, start=1))
    before = _books(tmp_path, f'Date,Payee,"{header}"\n{rows}')

    result = _bea(tmp_path, *IMPORT, "--csv", f'date=Date,payee=Payee,amount="{header}"', "--apply")

    assert f"column '{header}' names EUR in its header, but the row would post USD" in _refusal(result)
    assert (tmp_path / "main.bean").read_bytes() == before


def test_a_debit_credit_pair_headed_with_a_code_is_read(tmp_path: Path) -> None:
    before = _books(tmp_path, "Date,Payee,Debit (EUR),Credit (EUR)\n2025-03-01,REWE,23.40,\n")

    result = _bea(tmp_path, *IMPORT, "--csv", "date=Date,payee=Payee,debit=Debit (EUR),credit=Credit (EUR)")

    assert "column 'Debit (EUR)' names EUR in its header, but the row would post USD" in _refusal(result)
    assert (tmp_path / "main.bean").read_bytes() == before


def test_a_commodity_the_ledger_knows_counts_and_an_unknown_word_does_not(tmp_path: Path) -> None:
    _books(tmp_path, "Date,Payee,Amount (BTC)\n2025-03-01,Shop,-0.5\n", extra="2025-01-01 commodity BTC\n")

    result = _bea(tmp_path, *IMPORT, "--csv", "date=Date,payee=Payee,amount=Amount (BTC)")

    assert "column 'Amount (BTC)' names BTC in its header, but the row would post USD" in _refusal(result)
    assert "add commodity" not in _refusal(result)

    _books(tmp_path, "Date,Payee,Amount (QQQ)\n2025-03-01,Shop,-5.00\n")
    applied = _bea(tmp_path, *IMPORT, "--csv", "date=Date,payee=Payee,amount=Amount (QQQ)", "--apply")
    assert _written(applied) == 1
    assert _posts(tmp_path, "-5.00 USD")


# Controls: a header that agrees with the row, or names no code, imports as before.


@pytest.mark.parametrize("header", ["Amount (USD)", "Amount (Foreign Currency)", "Amount (net)", "Amount"])
def test_a_matching_code_or_no_code_imports_as_before(tmp_path: Path, header: str) -> None:
    _books(tmp_path, f"Date,Payee,{header}\n2025-03-01,REWE,-23.40\n")

    applied = _bea(tmp_path, *IMPORT, "--csv", f"date=Date,payee=Payee,amount={header}", "--apply")

    assert _written(applied) == 1
    assert _posts(tmp_path, "-23.40 USD")


def test_an_account_opened_for_eur_books_euros(tmp_path: Path) -> None:
    _books(tmp_path, N26, account="2025-01-01 open Assets:N26 EUR\n")

    applied = _bea(tmp_path, *IMPORT, "--apply")

    assert _written(applied) == 2
    assert _posts(tmp_path, "-23.40 EUR") and _posts(tmp_path, "2500.00 EUR")
    assert _bea(tmp_path, "check").returncode == 0


def test_following_the_currency_remedy_books_euros(tmp_path: Path) -> None:
    _books(tmp_path, N26)
    declared = _bea(tmp_path, "add", "commodity", "--date", "2025-01-01", "--currency", "EUR")
    assert declared.returncode == 0, declared.stderr

    applied = _bea(tmp_path, *IMPORT, "--csv", f"{N26_MAPPING},currency=EUR", "--apply")

    assert _written(applied) == 2
    assert _posts(tmp_path, "-23.40 EUR") and _posts(tmp_path, "2500.00 EUR")
    assert _bea(tmp_path, "check").returncode == 0


def test_the_cell_symbol_refusal_is_unchanged(tmp_path: Path) -> None:
    before = _books(tmp_path, "Date,Payee,Amount\n2025-03-01,REWE,-23.40 €\n")

    result = _bea(tmp_path, *IMPORT, "--csv", "date=Date,payee=Payee,amount=Amount")

    assert _refusal(result) == (
        "Row 1 (line 2): column 'Amount' carries '€' (EUR), but the row would post USD. Name the commodity "
        "with --csv date=Date,payee=Payee,amount=Amount,currency=EUR (after bea add commodity --date YYYY-MM-DD "
        "--currency EUR), or import the file into an account open for EUR with --account ACCOUNT. Nothing was written."
    )
    assert (tmp_path / "main.bean").read_bytes() == before


# Inference: a coded amount header claims the amount role.


def test_the_apple_card_header_maps_with_no_csv() -> None:
    inferred = infer_mapping(APPLE_HEADER)

    assert inferred is not None
    assert inferred.spec == APPLE_SPEC
    assert inferred.ambiguities == []


def test_an_apple_card_export_previews_with_no_csv(tmp_path: Path) -> None:
    _books(
        tmp_path,
        ",".join(APPLE_HEADER) + "\n03/14/2025,03/15/2025,BLUE BOTTLE COFFEE,Blue Bottle,Restaurants,Purchase,"
        "4.50,Jane Doe\n",
        account="2025-01-01 open Liabilities:AppleCard USD\n",
    )

    result = _bea(tmp_path, "import", "bank.csv", "--account", "Liabilities:AppleCard")

    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)
    assert f"--csv '{APPLE_SPEC}'" in " ".join(payload["data"]["notes"])
    assert [row["amount"] for row in payload["data"]["rows"]] == ["4.50 USD"]


@pytest.mark.parametrize(
    ("header", "spec"),
    [
        (["Date", "Description", "Debit (EUR)", "Credit (EUR)"], "date=Date,debit=Debit (EUR),credit=Credit (EUR)"),
        (["Date", "Description", "Amount (EUR)", "Amount (Foreign Currency)"], "date=Date,amount=Amount (EUR)"),
    ],
)
def test_a_coded_money_header_claims_its_role(header: list[str], spec: str) -> None:
    inferred = infer_mapping(header)

    assert inferred is not None and inferred.spec == f"{spec},narration=Description"


@pytest.mark.parametrize("header", ["Amount (net)", "Amount (USD, net)", "Payee (EUR)", "Amount (eur)"])
def test_a_header_with_no_code_or_on_a_text_role_claims_no_amount(header: str) -> None:
    inferred = infer_mapping(["Date", "Description", header])

    assert inferred is not None and "amount=" not in inferred.example


def test_a_plain_and_a_coded_amount_column_are_ambiguous() -> None:
    inferred = infer_mapping(["Date", "Description", "Amount", "Amount (EUR)"])

    assert inferred is not None and inferred.spec is None
    assert inferred.ambiguities == ["amount (Amount, Amount (EUR))"]


# Symbols (w1/566): DKB heads its amounts `Betrag (€)`. The header's symbol says
# of every cell what the same symbol in a cell says, and nothing more.

DKB = Path(__file__).parent / "fixtures" / "dkb.csv"
DKB_IMPORT = ["import", "bank.csv", "--account", "Assets:DKB", "--date-format", "%d.%m.%y"]
DKB_MAPPING = "skip=4,date=Buchungsdatum,amount=Betrag (€),payee=Zahlungsempfänger*in,narration=Verwendungszweck"
EURO_REFUSAL = (
    "Row 1 (line 6): column 'Betrag (€)' names '€' (EUR) in its header, but the row would post USD. Name the "
    "commodity with --csv 'date=Buchungsdatum,amount=Betrag (€),payee=Zahlungsempfänger*in,"
    "narration=Verwendungszweck,currency=EUR,skip=4',delimiter=';' (after bea add commodity --date YYYY-MM-DD "
    "--currency EUR), or import the file into an account open for EUR with --account ACCOUNT. Nothing was written."
)
POUND_LISTING = "GBP, GIP, FKP, SHP, or EGP"


def _dkb(tmp_path: Path, *, account: str = "2025-01-01 open Assets:DKB\n") -> bytes:
    return _books(tmp_path, DKB.read_text(encoding="utf-8"), account=account)


def test_the_dkb_export_is_refused_naming_the_column_the_symbol_and_the_remedies(tmp_path: Path) -> None:
    before = _dkb(tmp_path)

    for flags in ([], ["--apply"]):
        result = _text_run(tmp_path, *DKB_IMPORT, "--csv", DKB_MAPPING, *flags)

        assert result.returncode == 2, result.stdout
        assert EURO_REFUSAL in " ".join(result.stderr.split())
        assert (tmp_path / "main.bean").read_bytes() == before
    assert _refusal(_bea(tmp_path, *DKB_IMPORT, "--csv", DKB_MAPPING)) == EURO_REFUSAL
    assert (tmp_path / "main.bean").read_bytes() == before
    assert _bea(tmp_path, "check").returncode == 0


@pytest.mark.parametrize("header", ["Betrag (€)", "Betrag(€)", "Betrag €", "€", "Betrag ( € )"])
def test_every_header_form_that_holds_the_symbol_is_read(tmp_path: Path, header: str) -> None:
    before = _books(tmp_path, f"Date;Payee;{header}\n2025-03-01;Shop;-23,40\n")

    result = _bea(tmp_path, *IMPORT, "--csv", f'date=Date,payee=Payee,amount="{header}"', "--apply")

    assert f"column '{header}' names '€' (EUR) in its header, but the row would post USD" in _refusal(result)
    assert (tmp_path / "main.bean").read_bytes() == before


def test_a_debit_credit_pair_headed_with_a_symbol_is_read(tmp_path: Path) -> None:
    before = _books(tmp_path, "Datum;Text;Soll (€);Haben (€)\n2025-03-01;Einkauf;12,34;\n")

    result = _bea(tmp_path, *IMPORT, "--csv", "date=Datum,narration=Text,debit=Soll (€),credit=Haben (€)")

    assert "column 'Soll (€)' names '€' (EUR) in its header, but the row would post USD" in _refusal(result)
    assert (tmp_path / "main.bean").read_bytes() == before


def test_a_pound_header_is_refused_listing_every_commodity_it_names(tmp_path: Path) -> None:
    before = _books(tmp_path, "Date,Amount (£),Description\n2025-03-01,-12.34,Tesco\n")

    result = _bea(tmp_path, *IMPORT, "--csv", "date=Date,amount=Amount (£),narration=Description")

    assert _refusal(result) == (
        f"Row 1 (line 2): column 'Amount (£)' names '£' ({POUND_LISTING}) in its header, but the row would post "
        "USD. Name the commodity with --csv 'date=Date,amount=Amount (£),narration=Description,currency=GBP' (after "
        "bea add commodity --date YYYY-MM-DD --currency GBP), or import the file into an account open for one of "
        f"{POUND_LISTING} with --account ACCOUNT. Nothing was written."
    )
    assert (tmp_path / "main.bean").read_bytes() == before


@pytest.mark.parametrize("commodity", ["GBP", "GIP"])
def test_a_pound_header_imports_in_any_commodity_it_names(tmp_path: Path, commodity: str) -> None:
    _books(
        tmp_path,
        "Date,Amount (£),Description\n2025-03-01,-12.34,Tesco\n",
        account=f"2025-01-01 open Assets:N26 {commodity}\n",
    )

    applied = _bea(tmp_path, *IMPORT, "--csv", "date=Date,amount=Amount (£),narration=Description", "--apply")

    assert _written(applied) == 1
    assert _posts(tmp_path, f"-12.34 {commodity}")
    assert _bea(tmp_path, "check").returncode == 0


# Controls: the euro file in euros, and the symbols that name no single commodity.


def test_the_dkb_export_books_euros_into_an_account_opened_for_eur(tmp_path: Path) -> None:
    _dkb(tmp_path, account="2025-01-01 open Assets:DKB EUR\n")

    applied = _bea(tmp_path, *DKB_IMPORT, "--csv", DKB_MAPPING, "--apply")

    assert _written(applied) == 2
    assert _posts(tmp_path, "-12.34 EUR", "Assets:DKB") and _posts(tmp_path, "1500.00 EUR", "Assets:DKB")
    assert _bea(tmp_path, "check").returncode == 0


def test_the_dkb_export_follows_the_currency_remedy(tmp_path: Path) -> None:
    _dkb(tmp_path)
    declared = _bea(tmp_path, "add", "commodity", "--date", "2025-01-01", "--currency", "EUR")
    assert declared.returncode == 0, declared.stderr

    applied = _bea(tmp_path, *DKB_IMPORT, "--csv", f"{DKB_MAPPING},currency=EUR", "--apply")

    assert _written(applied) == 2
    assert _posts(tmp_path, "-12.34 EUR", "Assets:DKB")


def test_a_euro_ledger_books_the_dkb_export_as_written(tmp_path: Path) -> None:
    _dkb(tmp_path)
    (tmp_path / "main.bean").write_text((tmp_path / "main.bean").read_text().replace('"USD"', '"EUR"'))

    applied = _bea(tmp_path, *DKB_IMPORT, "--csv", DKB_MAPPING, "--apply")

    assert _written(applied) == 2
    assert _posts(tmp_path, "1500.00 EUR", "Assets:DKB")


@pytest.mark.parametrize("header", ["Amount ($)", "Amount (¥)", "Amount (€uro)"])
def test_a_symbol_that_names_no_single_commodity_changes_nothing(tmp_path: Path, header: str) -> None:
    _books(tmp_path, f"Date,Payee,{header}\n2025-03-01,Shop,-23.40\n")

    applied = _bea(tmp_path, *IMPORT, "--csv", f"date=Date,payee=Payee,amount={header}", "--apply")

    assert _written(applied) == 1
    assert _posts(tmp_path, "-23.40 USD")


# Inference: a symbol claims the role as a code does, and reaches the same refusal.


def test_the_inferred_symbols_are_the_engine_symbols() -> None:
    from bea_engine.amounts import SYMBOL_CURRENCIES as engine_table
    from bea_engine.csv_mapper import _SYMBOL_CURRENCIES
    from cli.amounts import SYMBOL_CURRENCIES
    from cli.csv_mapper import _NAMING_SYMBOLS

    assert sorted(_NAMING_SYMBOLS) == sorted(_SYMBOL_CURRENCIES)
    # `bea add` names a sign's commodity from the frontend's copy (w1/602).
    assert SYMBOL_CURRENCIES == engine_table == _SYMBOL_CURRENCIES


def test_a_symbol_headed_amount_maps_with_no_csv_and_is_refused(tmp_path: Path) -> None:
    before = _books(tmp_path, "Date,Description,Amount (€)\n2025-03-01,Coffee,-4.50\n")

    result = _bea(tmp_path, *IMPORT, "--apply")

    assert "column 'Amount (€)' names '€' (EUR) in its header, but the row would post USD" in _refusal(result)
    assert (tmp_path / "main.bean").read_bytes() == before


@pytest.mark.parametrize(
    ("header", "spec"),
    [
        (["Date", "Description", "Amount(€)"], "date=Date,amount=Amount(€)"),
        (["Date", "Description", "Debit (£)", "Credit (£)"], "date=Date,debit=Debit (£),credit=Credit (£)"),
    ],
)
def test_a_symbol_headed_money_column_claims_its_role(header: list[str], spec: str) -> None:
    inferred = infer_mapping(header)

    assert inferred is not None and inferred.spec == f"{spec},narration=Description"


@pytest.mark.parametrize("header", ["Amount ($)", "Amount (¥)", "Payee (€)"])
def test_a_symbol_that_names_nothing_or_a_text_role_claims_no_amount(header: str) -> None:
    inferred = infer_mapping(["Date", "Description", header])

    assert inferred is not None and "amount=" not in inferred.example


def test_a_plain_and_a_symbol_headed_amount_column_are_ambiguous() -> None:
    inferred = infer_mapping(["Date", "Description", "Amount", "Amount (€)"])

    assert inferred is not None and inferred.spec is None
    assert inferred.ambiguities == ["amount (Amount, Amount (€))"]

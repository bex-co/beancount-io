"""`bea import` reads a Wise statement's `Description` as the narration (w1/574).

w1/562 made N26's `Payment Reference` a narration synonym. A Wise statement
carries that column beside `Description`, so the two tied and the narration
was dropped, while `Merchant`, filled on card rows only, let the import go
ahead: every transfer booked with no text, exit 0, and the mapping was
remembered. The corrected re-import then met those blank entries on no text
and booked each transfer a second time. The fixture is synthetic rows under
Wise's statement header.
"""

from __future__ import annotations

import csv
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from cli.csv_mapper import infer_mapping
from tests.test_import_source_facts import _bea, _written

WISE = Path(__file__).parent / "fixtures" / "wise.csv"
SPEC = "date=Date,amount=Amount,payee=Merchant,narration=Description,currency=Currency"
#: What a run between w1/562 and this fix inferred, and remembered.
NO_NARRATION = "date=Date,amount=Amount,payee=Merchant,currency=Currency"
ROWS = [
    ("2026-01-15", "Example Cafe", "Card transaction of 12.50 EUR issued by Example Cafe", "-12.50 EUR"),
    ("2026-01-20", None, "Sent money to Example Landlord", "-500.00 EUR"),
    ("2026-01-25", None, "Received money from Example Employer GmbH with reference SALARY", "2000.00 EUR"),
]


def _book(tmp_path: Path, *lines: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(
        'option "operating_currency" "EUR"\n2026-01-01 open Assets:Wise EUR\n2026-01-01 open Expenses:Uncategorized\n'
        + "".join(lines)
    )
    shutil.copy(WISE, tmp_path / WISE.name)
    return ledger


def _import(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return _bea(tmp_path, "import", WISE.name, "--account", "Assets:Wise", *args)


def test_the_wise_header_maps_description_and_leaves_payment_reference_out() -> None:
    with WISE.open(newline="") as stream:
        header = next(csv.reader(stream))

    inferred = infer_mapping(header)

    assert inferred is not None
    assert inferred.spec == SPEC
    assert inferred.ambiguities == []


@pytest.mark.parametrize("mapping", [[], ["--csv", "auto"]])
def test_a_wise_statement_books_every_transfer_with_its_description(tmp_path: Path, mapping: list[str]) -> None:
    _book(tmp_path)

    result = _import(tmp_path, *mapping)

    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)["data"]
    assert f"--csv {SPEC} " in " ".join(payload["notes"])
    assert not any("Several columns" in note for note in payload["notes"])
    assert [(row["date"], row["payee"], row["narration"], row["amount"]) for row in payload["rows"]] == ROWS


def test_a_remembered_wise_mapping_keeps_the_description(tmp_path: Path) -> None:
    ledger = _book(tmp_path)
    assert _import(tmp_path).returncode == 0

    result = _import(tmp_path, "--apply")

    assert _written(result) == 3
    notes = " ".join(json.loads(result.stdout)["data"]["notes"])
    assert f"Using remembered settings for {WISE.name}: --csv {SPEC} " in notes
    text = ledger.read_text()
    assert '2026-01-20 ! "Sent money to Example Landlord"' in text
    assert '2026-01-25 ! "Received money from Example Employer GmbH with reference SALARY"' in text


def test_a_tied_narration_is_refused_even_when_a_payee_column_was_read(tmp_path: Path) -> None:
    # Only some rows name a payee: dropping the narration booked the rest
    # with no text at all.
    ledger = _book(tmp_path)
    (tmp_path / "bank.csv").write_text(
        "Date,Name,Description,Memo,Amount\n"
        "2026-01-15,Example Cafe,Card purchase,Lunch,-12.50\n"
        "2026-01-20,,Sent money to Example Landlord,Rent January,-500.00\n"
    )
    before = ledger.read_bytes()

    # Twice: the refusal remembers nothing, so the second run is refused alike.
    for _ in range(2):
        result = _bea(tmp_path, "import", "bank.csv", "--account", "Assets:Wise", "--apply")

        assert result.returncode == 2, result.stdout
        details = " ".join(json.loads(result.stderr)["error"]["details"])
        assert "Several columns could be narration (Description, Memo); none was chosen." in details
        assert "--csv date=Date,amount=Amount,payee=Name,narration=Description" in details
        assert ledger.read_bytes() == before


def test_the_corrected_reimport_over_blank_entries_asks_before_booking_them_again(tmp_path: Path) -> None:
    ledger = _book(tmp_path)
    assert _written(_import(tmp_path, "--csv", NO_NARRATION, "--apply")) == 3
    before = ledger.read_bytes()

    preview = _import(tmp_path, "--csv", SPEC)

    rows = json.loads(preview.stdout)["data"]["rows"]
    assert [row["status"] for row in rows] == ["possible_duplicate"] * 3
    assert rows[1]["reason"] == (
        "Date and source amount match the ledger entry, which has no payee or narration; neither has a bank ID."
    )
    review = _import(tmp_path, "--csv", SPEC, "--apply")
    assert review.returncode == 4, review.stdout
    assert "--duplicates" in json.loads(review.stderr)["error"]["message"]
    assert _written(_import(tmp_path, "--csv", SPEC, "--duplicates", "skip", "--apply")) == 0
    assert ledger.read_bytes() == before


def test_an_entry_with_other_text_on_the_same_day_and_amount_is_no_twin(tmp_path: Path) -> None:
    _book(
        tmp_path,
        '2026-01-20 * "Example Plumber" "Boiler repair"\n  Assets:Wise  -500.00 EUR\n  Expenses:Uncategorized\n',
    )

    result = _import(tmp_path, "--csv", SPEC)

    assert result.returncode == 0, result.stderr
    assert [row["status"] for row in json.loads(result.stdout)["data"]["rows"]] == ["new"] * 3

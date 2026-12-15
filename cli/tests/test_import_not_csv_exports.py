"""An MT940, HTML-as-`.xls`, JSON or PDF export is named for what it is, never mapped as CSV (w1/593).

w5/627 and w5/846 named QIF, OFX and XML files. Every other text export that
is not CSV was still read as a CSV whose one column was its first line:
`--csv auto` listed `:20:STARTUMSE` or `<!DOCTYPE html>` as "its columns", an
explicit mapping said the file "lacks" `Date`, a PDF was told to re-save as
UTF-8, and none of that advice could ever read the file.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()
LEDGER = 'option "operating_currency" "EUR"\n2026-01-01 open Assets:Checking EUR\n'
MAPPING = "date=Date,amount=Amount,narration=Description"
IMPORTER = "use a Python importer that reads it (--config FILE)"
EXPORT_AS_CSV = f"export the statement from the bank as CSV instead, or {IMPORTER}"

#: name, bytes, what the refusal calls it, and the way forward it gives.
EXPORTS = {
    "mt940": (
        "umsatz.sta",
        b":20:STARTUMSE\r\n:25:10020030/1234567890\r\n:28C:00001/001\r\n:60F:C260101EUR1000,00\r\n"
        b":61:2601150115DR42,10NMSCNONREF\r\n:86:105?00SEPA-LASTSCHRIFT?20ACME MARKET\r\n"
        b":62F:C260115EUR957,90\r\n-\r\n",
        "an MT940 statement",
        EXPORT_AS_CSV,
    ),
    "mt940-swift-block": (
        "statement.mt940",
        b"{1:F01BANKDEFFAXXX0000000000}{2:I940BANKDEFFXXXXN}{4:\r\n:20:STARTUMSE\r\n:25:10020030/1234567890\r\n-}\r\n",
        "an MT940 statement",
        EXPORT_AS_CSV,
    ),
    "html": (
        "statement.xls",
        b"<!DOCTYPE html>\n<html><body><table>\n<tr><th>Date</th><th>Description</th><th>Amount</th></tr>\n"
        b"<tr><td>2026-01-15</td><td>ACME</td><td>-42.10</td></tr>\n</table></body></html>\n",
        "an HTML page",
        "open it in a spreadsheet and save it as CSV UTF-8, " + EXPORT_AS_CSV,
    ),
    "html-bare-table": (
        "export.xls",
        b"\xef\xbb\xbf\n<table border=1>\n<tr><td>Date</td><td>Description</td><td>Amount</td></tr>\n</table>\n",
        "an HTML page",
        "open it in a spreadsheet and save it as CSV UTF-8, " + EXPORT_AS_CSV,
    ),
    "json": (
        "export.json",
        b'[{"date":"2026-01-15","description":"ACME","amount":"-42.10"}]\n',
        "a JSON file",
        f"export the transactions as CSV instead, or {IMPORTER}",
    ),
    "json-pretty": (
        "transactions.json",
        b'{\n  "transactions": [\n    {"date": "2026-01-15", "amount": "-42.10"}\n  ]\n}\n',
        "a JSON file",
        f"export the transactions as CSV instead, or {IMPORTER}",
    ),
    "pdf": (
        "statement.pdf",
        b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n",
        "a PDF document",
        EXPORT_AS_CSV,
    ),
    # Controls: the kinds w5/627 and w5/846 already named keep their answer.
    "qif": (
        "bank.qif",
        b"!Type:Bank\nD01/15/2026\nT-42.10\nPACME\n^\n",
        "a QIF file",
        "use a Python importer that reads it",
    ),
    "camt": (
        "camt.xml",
        b'<?xml version="1.0"?>\n<Document><BkToCstmrStmt></BkToCstmrStmt></Document>\n',
        "an XML file",
        "use a Python importer that reads it",
    ),
}
FORMS = {"no-csv": [], "auto": ["--csv", "auto"], "mapping": ["--csv", MAPPING]}


def _import(tmp_path: Path, name: str, *options: str, json_output: bool = False) -> tuple[int, str]:
    ledger = tmp_path / "main.bean"
    result = runner.invoke(
        app,
        [*(["--json"] if json_output else []), "--no-input", "-f", str(ledger), "import", str(tmp_path / name)]
        + ["--account", "Assets:Checking", *options],
    )
    message = json.loads(result.stderr)["error"]["message"] if json_output else result.stderr
    return result.exit_code, " ".join(message.split())


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize("form", sorted(FORMS))
@pytest.mark.parametrize("kind", sorted(EXPORTS))
def test_an_export_that_is_not_csv_is_named_for_what_it_is(
    tmp_path: Path, kind: str, form: str, json_output: bool
) -> None:
    name, body, called, remedy = EXPORTS[kind]
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / name).write_bytes(body)

    code, said = _import(tmp_path, name, *FORMS[form], json_output=json_output)

    assert code == 2, said
    assert f"{name} looks like {called}, not a CSV export, so it has no columns to map: {remedy}." in said
    for advice in ("Its columns are", "lacks", "Name them with --csv", "map the columns", "UTF-8 ("):
        assert advice not in said
    assert (tmp_path / "main.bean").read_text() == LEDGER


@pytest.mark.parametrize("form", ["no-csv", "auto"])
def test_a_real_one_column_header_still_names_its_column(tmp_path: Path, form: str) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "one.csv").write_text("Description\nACME\n")

    code, said = _import(tmp_path, "one.csv", *FORMS[form])

    assert code == 2, said
    assert "Cannot read a column mapping from the header row of one.csv. Its columns are: Description." in said
    assert "not a CSV export" not in said


def test_a_bracketed_csv_header_is_not_taken_for_json(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER + "2026-01-01 open Expenses:Uncategorized\n")
    (tmp_path / "bank.csv").write_text("[Date],[Description],[Amount]\n2026-01-15,ACME,-42.10\n")

    result = runner.invoke(
        app,
        ["--no-input", "-f", str(tmp_path / "main.bean"), "import", str(tmp_path / "bank.csv")]
        + ["--account", "Assets:Checking", "--csv", "date=[Date],amount=[Amount],narration=[Description]"],
    )

    assert result.exit_code == 0, result.output
    assert "1 ready" in result.stdout

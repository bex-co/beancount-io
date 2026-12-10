"""A batch-update CSV mapping reads as a spreadsheet saved it (w1/563).

Excel, Numbers and LibreOffice save "CSV" with `;` wherever the comma is the
decimal mark, and a TSV download uses tabs. The mapping was read comma-only
with exact header names, so `id;account;flag`, `id<TAB>account<TAB>flag` and
`ID,Account,Flag` were each refused as unknown columns with advice to use the
columns they already named.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.main import app
from tests.test_update_batch import LEDGER, _ledger

runner = CliRunner()

COMMA = "id,account,flag\r\naaa,Expenses:Groceries,*\r\nbbb,Expenses:Dining,*\r\n"

SAVED = {
    "semicolon": "\ufeffid;account;flag\r\naaa;Expenses:Groceries;*\r\nbbb;Expenses:Dining;*\r\n",
    "tab": "id\taccount\tflag\naaa\tExpenses:Groceries\t*\nbbb\tExpenses:Dining\t*\n",
    "pipe": "id|account|flag\naaa|Expenses:Groceries|*\nbbb|Expenses:Dining|*\n",
    "capitalized": "ID,Account,Flag\naaa,Expenses:Groceries,*\nbbb,Expenses:Dining,*\n",
    "semicolon-spaced": " Id ; ACCOUNT ;flag\naaa;Expenses:Groceries;*\nbbb;Expenses:Dining;*\n",
}


def _invoke(ledger: Path, mapping: Path, body: str, *, stdin: bool, json_output: bool, apply: bool):
    mapping.write_text(body, newline="")
    source = ["--from", "-"] if stdin else ["--from", str(mapping)]
    return runner.invoke(
        app,
        [
            *(["--json"] if json_output else []),
            "--file",
            str(ledger),
            "update",
            "transactions",
            *source,
            *(["--apply"] if apply else []),
        ],
        input=body if stdin else None,
    )


@pytest.mark.parametrize("form", list(SAVED))
@pytest.mark.parametrize("stdin", [False, True], ids=["file", "stdin"])
@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_a_saved_mapping_previews_as_the_comma_form(tmp_path: Path, form: str, stdin: bool, json_output: bool) -> None:
    ledger = _ledger(tmp_path)
    control = _invoke(ledger, tmp_path / "comma.csv", COMMA, stdin=stdin, json_output=json_output, apply=False)
    assert control.exit_code == 0, control.output

    result = _invoke(ledger, tmp_path / "saved.csv", SAVED[form], stdin=stdin, json_output=json_output, apply=False)

    assert result.exit_code == 0, result.output
    assert result.output == control.output
    if json_output:
        assert [row["status"] for row in json.loads(result.output)["data"]["rows"]] == ["ok", "ok"]
    assert ledger.read_text() == LEDGER


@pytest.mark.parametrize("form", list(SAVED))
@pytest.mark.parametrize("stdin", [False, True], ids=["file", "stdin"])
def test_a_saved_mapping_applies_as_the_comma_form(tmp_path: Path, form: str, stdin: bool) -> None:
    (tmp_path / "comma").mkdir()
    (tmp_path / "saved").mkdir()
    control_ledger = _ledger(tmp_path / "comma")
    ledger = _ledger(tmp_path / "saved")
    control = _invoke(control_ledger, tmp_path / "comma.csv", COMMA, stdin=stdin, json_output=False, apply=True)
    assert control.exit_code == 0, control.output

    result = _invoke(ledger, tmp_path / "saved.csv", SAVED[form], stdin=stdin, json_output=False, apply=True)

    assert result.exit_code == 0, result.output
    assert ledger.read_text() == control_ledger.read_text()
    assert "Expenses:Groceries      9.99 USD" in ledger.read_text()
    assert "Expenses:Dining         5.00 USD" in ledger.read_text()


def test_semicolon_cells_may_hold_commas(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER.replace('"aaa"', '"REWE, Berlin 1,23"'))
    body = 'id;account;flag\r\nREWE, Berlin 1,23;Expenses:Groceries;*\r\n"bbb";"Expenses:Dining";*\r\n'

    result = _invoke(ledger, tmp_path / "map.csv", body, stdin=False, json_output=False, apply=True)

    assert result.exit_code == 0, result.output
    assert "Expenses:Groceries      9.99 USD" in ledger.read_text()
    assert "Expenses:Dining         5.00 USD" in ledger.read_text()


@pytest.mark.parametrize("stdin", [False, True], ids=["file", "stdin"])
@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_an_unknown_column_is_named_as_written_under_its_own_separator(
    tmp_path: Path, stdin: bool, json_output: bool
) -> None:
    ledger = _ledger(tmp_path)
    body = "ID;Konto;Flag\r\naaa;Expenses:Groceries;*\r\n"

    result = _invoke(ledger, tmp_path / "map.csv", body, stdin=stdin, json_output=json_output, apply=True)

    assert result.exit_code == 2, result.output
    message = json.loads(result.output)["error"]["message"] if json_output else result.output
    assert "has unknown column 'Konto'; use id, account, flag." in message
    assert "ID;Konto;Flag" not in message
    assert ledger.read_text() == LEDGER


def test_a_case_folded_repeat_is_still_refused(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    result = _invoke(
        ledger,
        tmp_path / "map.csv",
        "ID;account;id\naaa;Expenses:Groceries;bbb\n",
        stdin=False,
        json_output=False,
        apply=True,
    )

    assert result.exit_code == 2, result.output
    assert "repeats column 'id'" in result.output
    assert ledger.read_text() == LEDGER

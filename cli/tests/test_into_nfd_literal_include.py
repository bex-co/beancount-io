"""`--into` reaches the file a literal include spells in another Unicode form (w1/426).

An `include` line pasted from Finder spells its file NFD. `--into` took the NFC
name, so before the file existed it read as not included, and the advice was
the include the root already had; once the file existed, either spelling was
refused as a respelling of the include's, and the advice was a spelling that
got the same refusal. Now a new file takes the include's spelling, which the
include finds on any volume, and an existing one takes writes in either form.
A case-only respelling keeps its refusal (w5/434).
"""

from __future__ import annotations

import os
import unicodedata
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

NFC = unicodedata.normalize("NFC", "Café.bean")
NFD = unicodedata.normalize("NFD", "Café.bean")
ROOT = 'option "operating_currency" "EUR"\n2026-01-01 open Assets:Cash EUR\n2026-01-01 open Expenses:Food\n'
ADD = ["add", "transaction", "Lunch", "--date", "2026-02-01", "-p", "Expenses:Food 10.00 EUR", "-p", "Assets:Cash"]
SPELLINGS = pytest.mark.parametrize("into", [NFD, NFC], ids=["as-included-nfd", "typed-nfc"])


def _books(tmp_path: Path) -> Path:
    root = tmp_path / "main.bean"
    root.write_text(ROOT + f'include "{NFD}"\n')
    return root


def _add(root: Path, into: str) -> Any:
    return runner.invoke(app, ["--file", str(root), *ADD, "--into", into])


def _import(root: Path, into: str) -> Any:
    csv = root.parent / "bank.csv"
    csv.write_text("Date,Description,Amount\n2026-02-03,Bakery,-4.50\n")
    args = ["--file", str(root), "import", str(csv), "--csv", "auto", "--account", "Assets:Cash"]
    return runner.invoke(app, [*args, "--into", into, "--apply"])


def _ledger_files(tmp_path: Path) -> list[str]:
    return sorted(name for name in os.listdir(tmp_path) if name.endswith(".bean") and name != "main.bean")


def _check(root: Path) -> None:
    result = runner.invoke(app, ["--file", str(root), "check"])
    assert result.exit_code == 0, result.output


@SPELLINGS
def test_a_new_file_takes_the_include_lines_spelling(tmp_path: Path, into: str) -> None:
    root = _books(tmp_path)

    first = _add(root, into)

    assert first.exit_code == 0, first.output
    assert "add include" not in first.output
    # The include's own spelling, which the include finds on a volume that
    # tells the two forms apart as much as on one that does not.
    assert _ledger_files(tmp_path) == [NFD]
    assert '2026-02-01 * "Lunch"' in (tmp_path / NFD).read_text()

    other = NFC if into == NFD else NFD
    second = _add(root, other)

    assert second.exit_code == 0, second.output
    assert _ledger_files(tmp_path) == [NFD]
    assert (tmp_path / NFD).read_text().count('"Lunch"') == 2
    _check(root)


@SPELLINGS
def test_an_existing_file_typed_nfc_takes_writes_in_either_form(tmp_path: Path, into: str) -> None:
    root = _books(tmp_path)
    (tmp_path / NFC).write_text("")
    if not (tmp_path / NFD).exists():
        pytest.skip("this file system tells NFC and NFD names apart, so the include does not load the NFC file")
    _check(root)

    result = _add(root, into)

    assert result.exit_code == 0, result.output
    assert "spelled in another letter case or Unicode form" not in result.output
    assert _ledger_files(tmp_path) == [NFC]
    assert '2026-02-01 * "Lunch"' in (tmp_path / NFC).read_text()
    _check(root)


@SPELLINGS
@pytest.mark.parametrize("exists", [False, True], ids=["new-file", "existing-nfc-file"])
def test_import_apply_reaches_the_included_file(tmp_path: Path, into: str, exists: bool) -> None:
    root = _books(tmp_path)
    root.write_text(root.read_text() + "2026-01-01 open Expenses:Uncategorized\n")
    if exists:
        (tmp_path / NFC).write_text("")
        if not (tmp_path / NFD).exists():
            pytest.skip("this file system tells NFC and NFD names apart, so the include does not load the NFC file")

    result = _import(root, into)

    assert result.exit_code == 0, result.output
    [name] = _ledger_files(tmp_path)
    assert name == (NFC if exists else NFD)
    assert '"Bakery"' in (tmp_path / name).read_text()
    _check(root)


def test_a_case_only_respelling_is_still_refused(tmp_path: Path) -> None:
    root = _books(tmp_path)
    (tmp_path / NFD).write_text("")
    upper = unicodedata.normalize("NFD", "CAFÉ.bean")
    if not (tmp_path / upper).exists():
        pytest.skip("needs a case-insensitive volume")

    result = _add(root, upper)

    assert result.exit_code == 2, result.output
    flat = " ".join(result.output.split())
    assert "spelled in another letter case or Unicode form" in flat
    assert (tmp_path / NFD).read_text() == ""

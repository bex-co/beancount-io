"""`add document` and `import` in raw plugin mode, where the documents plugin runs only when listed (w1/640).

Beancount finds the files of an `option "documents"` folder and checks that
each document's file exists in `beancount.ops.documents`, which
`option "plugin_processing_mode" "raw"` runs only when the ledger lists
`plugin "beancount.ops.documents"`. `add document` searched the folder itself
whatever the mode, so a statement no read lists was answered "already listed"
and nothing was written (or refused with `--tag`), and a path naming no file
was written with no word, by `bea import` too, where it is refused otherwise.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from tests.test_add_balance_pad_from_raw_mode import RAW, _bea

DOCUMENTS = 'option "documents" "docs"\n'
DOCUMENTS_PLUGIN = 'plugin "beancount.ops.documents"\n'
STATEMENT = "docs/Assets/Checking/2026-01-20.statement.pdf"
IMPORTER = """
import datetime
from beancount.core.data import Document, new_metadata

class Statement:
    name = "statement"

    def identify(self, file):
        return str(file).endswith(".txt")

    def account(self, file):
        return "Assets:Checking"

    def extract(self, file, existing_entries=None):
        name = open(file).read().strip()
        meta = new_metadata(str(file), 1)
        return [Document(meta, datetime.date(2026, 1, 6), "Assets:Checking", name, frozenset(), frozenset())]

CONFIG = [Statement()]
"""
MODES = {
    "default": 'option "operating_currency" "USD"\n' + DOCUMENTS,
    "raw": 'option "operating_currency" "USD"\n' + RAW + DOCUMENTS,
    "raw+documents": 'option "operating_currency" "USD"\n' + RAW + DOCUMENTS + DOCUMENTS_PLUGIN,
}
CHECKED = ["default", "raw+documents"]


def _ledger(tmp_path: Path, mode: str) -> str:
    folder = tmp_path / "docs" / "Assets" / "Checking"
    folder.mkdir(parents=True)
    (folder / "2026-01-20.statement.pdf").write_bytes(b"%PDF-1.4\n")
    (tmp_path / "receipt.pdf").write_bytes(b"%PDF-1.4\n")
    text = MODES[mode] + "\n2026-01-01 open Assets:Checking USD\n"
    (tmp_path / "main.bean").write_text(text)
    return text


def _add(tmp_path: Path, path: str, *extra: str, date: str = "2026-01-20") -> subprocess.CompletedProcess[str]:
    json_flag = [flag for flag in extra if flag == "--json"]
    rest = [flag for flag in extra if flag != "--json"]
    return _bea(
        tmp_path, *json_flag, "add", "document", "--date", date, "-a", "Assets:Checking", "--path", path, *rest
    )  # fmt: skip


def _unchecked(tmp_path: Path, name: str) -> str:
    return (
        'option "plugin_processing_mode" "raw" skips Beancount\u2019s document checks, so '
        f'"{name}" is not checked: no file exists at {tmp_path / name}; '
        'list plugin "beancount.ops.documents" or drop the raw mode to check document files.'
    )


def _listed(tmp_path: Path) -> tuple[list[str], list[str]]:
    """The files `list document` and BQL list, each read as JSON."""
    listed = json.loads(_bea(tmp_path, "--json", "list", "document").stdout)["data"]
    queried = json.loads(_bea(tmp_path, "--json", "query", "SELECT filename FROM #documents").stdout)["data"]
    return [row["filename"] for row in listed], [row[0] for row in queried["rows"]]


def _import(tmp_path: Path, name: str, flag: str) -> subprocess.CompletedProcess[str]:
    """Preview under `--json`, or `--apply` in text, of one importer row naming `name`."""
    (tmp_path / "statement.txt").write_text(name + "\n")
    (tmp_path / "importer.py").write_text(IMPORTER)
    command = ["import", "statement.txt", "--config", "importer.py"]
    return _bea(tmp_path, "--json", *command) if flag == "--json" else _bea(tmp_path, *command, flag)


# --------------------------------------------------------------------------- #
# A statement in the documents folder
# --------------------------------------------------------------------------- #


def test_a_folder_statement_raw_mode_does_not_list_is_written_and_listed_once(tmp_path: Path) -> None:
    _ledger(tmp_path, "raw")
    assert _listed(tmp_path) == ([], [])

    result = _add(tmp_path, STATEMENT, "--json")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert (data["written"], data["duplicate"], data["source"], data["warnings"]) == (1, False, None, [])
    assert f'2026-01-20 document Assets:Checking "{STATEMENT}"' in (tmp_path / "main.bean").read_text()
    assert _listed(tmp_path) == ([STATEMENT], [str(tmp_path / STATEMENT)])


def test_a_tagged_folder_statement_raw_mode_does_not_list_is_written(tmp_path: Path) -> None:
    _ledger(tmp_path, "raw")

    result = _add(tmp_path, STATEMENT, "--tag", "tax")

    assert result.returncode == 0, result.stderr
    assert "Added 1 document to" in result.stdout
    assert f'2026-01-20 document Assets:Checking "{STATEMENT}" #tax' in (tmp_path / "main.bean").read_text()


@pytest.mark.parametrize("mode", CHECKED)
def test_a_folder_statement_the_documents_plugin_lists_is_still_answered_already_listed(
    tmp_path: Path, mode: str
) -> None:
    before = _ledger(tmp_path, mode)

    plain = _add(tmp_path, STATEMENT, "--json")
    tagged = _add(tmp_path, STATEMENT, "--tag", "tax")

    assert plain.returncode == 0, plain.stderr
    data = json.loads(plain.stdout)["data"]
    assert (data["written"], data["duplicate"], data["source"]["option"]) == (0, True, "documents")
    assert tagged.returncode == 2, tagged.stderr
    assert 'option "documents" "docs" at ' in tagged.stderr
    assert "would list the file a second time" in tagged.stderr
    assert (tmp_path / "main.bean").read_text() == before
    assert _listed(tmp_path) == ([STATEMENT], [str(tmp_path / STATEMENT)])


# --------------------------------------------------------------------------- #
# A path that names no file
# --------------------------------------------------------------------------- #


def test_a_missing_file_raw_mode_does_not_check_is_written_with_a_warning(tmp_path: Path) -> None:
    _ledger(tmp_path, "raw")

    result = _add(tmp_path, "missing.pdf", date="2026-01-06")

    assert result.returncode == 0, result.stderr
    assert "Added 1 document to" in result.stdout
    assert _unchecked(tmp_path, "missing.pdf") in result.stderr
    assert '2026-01-06 document Assets:Checking "missing.pdf"' in (tmp_path / "main.bean").read_text()


def test_a_missing_file_raw_mode_does_not_check_warns_under_json(tmp_path: Path) -> None:
    _ledger(tmp_path, "raw")

    result = _add(tmp_path, "missing.pdf", "--json", date="2026-01-06")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert (data["written"], data["warnings"]) == (1, [_unchecked(tmp_path, "missing.pdf")])


def test_a_file_that_exists_in_raw_mode_warns_nothing(tmp_path: Path) -> None:
    _ledger(tmp_path, "raw")

    result = _add(tmp_path, "receipt.pdf", "--json", date="2026-01-06")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert (data["written"], data["warnings"]) == (1, [])


def test_a_missing_file_into_an_include_resolves_from_the_include_folder(tmp_path: Path) -> None:
    _ledger(tmp_path, "raw")
    (tmp_path / "years").mkdir()
    (tmp_path / "years" / "2026.bean").write_text("")
    (tmp_path / "years" / "receipt.pdf").write_bytes(b"%PDF-1.4\n")
    with (tmp_path / "main.bean").open("a") as ledger:
        ledger.write('include "years/2026.bean"\n')

    beside = _add(tmp_path, "receipt.pdf", "--json", "--into", "years/2026.bean", date="2026-01-06")
    missing = _add(tmp_path, "gone.pdf", "--json", "--into", "years/2026.bean", date="2026-01-07")

    assert json.loads(beside.stdout)["data"]["warnings"] == []
    assert json.loads(missing.stdout)["data"]["warnings"] == [_unchecked(tmp_path / "years", "gone.pdf")]


@pytest.mark.parametrize("mode", CHECKED)
def test_a_missing_file_the_documents_plugin_checks_is_still_refused(tmp_path: Path, mode: str) -> None:
    before = _ledger(tmp_path, mode)

    result = _add(tmp_path, "missing.pdf", date="2026-01-06")

    assert result.returncode == 1, result.stderr
    assert f'File does not exist: "{tmp_path / "missing.pdf"}"' in result.stderr
    assert "Relative document paths resolve from" in result.stderr
    assert "document checks" not in result.stderr
    assert (tmp_path / "main.bean").read_text() == before


# --------------------------------------------------------------------------- #
# import
# --------------------------------------------------------------------------- #


def test_an_imported_missing_file_raw_mode_does_not_check_warns_and_is_written(tmp_path: Path) -> None:
    _ledger(tmp_path, "raw")

    preview = _import(tmp_path, "missing.pdf", "--json")
    applied = _import(tmp_path, "missing.pdf", "--apply")

    assert preview.returncode == 0, preview.stderr
    data = json.loads(preview.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == ["new"]
    assert data["validation_warnings"] == [f"Row 1: {_unchecked(tmp_path, 'missing.pdf')}"]
    assert applied.returncode == 0, applied.stderr
    assert "Wrote 1 entry to" in applied.stdout
    assert f"Row 1: {_unchecked(tmp_path, 'missing.pdf')}" in applied.stderr
    assert '2026-01-06 document Assets:Checking "missing.pdf"' in (tmp_path / "main.bean").read_text()


def test_an_imported_file_that_exists_in_raw_mode_warns_nothing(tmp_path: Path) -> None:
    _ledger(tmp_path, "raw")

    preview = _import(tmp_path, "receipt.pdf", "--json")

    assert preview.returncode == 0, preview.stderr
    data = json.loads(preview.stdout)["data"]
    assert ([row["status"] for row in data["rows"]], data["validation_warnings"]) == (["new"], [])


@pytest.mark.parametrize("mode", CHECKED)
def test_an_imported_missing_file_the_documents_plugin_checks_is_still_refused(tmp_path: Path, mode: str) -> None:
    before = _ledger(tmp_path, mode)

    preview = _import(tmp_path, "missing.pdf", "--json")
    applied = _import(tmp_path, "missing.pdf", "--apply")

    assert [row["status"] for row in json.loads(preview.stdout)["data"]["rows"]] == ["invalid"]
    assert json.loads(preview.stdout)["data"]["validation_warnings"] == []
    assert applied.returncode == 1, applied.stderr
    assert f'File does not exist: "{tmp_path / "missing.pdf"}"' in applied.stderr
    assert (tmp_path / "main.bean").read_text() == before

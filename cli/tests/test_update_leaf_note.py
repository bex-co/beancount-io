"""An update started on an included file does not name that file as where the change goes (w1/690).

The note was written for `add` and `import`, which do land in the named file.
An update looks its entry up in the whole ledger and changes it where it is, so
`the write goes to 01.bean` was printed while `02.bean` changed, and `--json`
carried it beside a `target` that said otherwise.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()
MAIN = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
include "2026/*.bean"
"""
FLAG_IT = ("--flag", "!")


@pytest.fixture
def books(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    (tmp_path / ".git").mkdir()
    (tmp_path / "2026").mkdir()
    (tmp_path / "main.bean").write_text(MAIN)
    for month in ("01", "02", "03"):
        (tmp_path / "2026" / f"{month}.bean").write_text(
            f'2026-{month}-02 * "Meal {month}"\n  Expenses:Food  5.00 USD\n  Assets:Checking\n'
        )
    monkeypatch.chdir(tmp_path)
    return tmp_path


def _update(books: Path, *args: str, ledger: str = "2026/01.bean", as_json: bool = False) -> Any:
    options = ["--json"] if as_json else []
    return runner.invoke(app, [*options, "--no-input", "--file", str(books / ledger), "update", *args])


def _note(books: Path) -> str:
    return (
        f"01.bean is included by {books / 'main.bean'}; entries are looked up in that whole ledger, "
        "and each is changed in the file that holds it."
    )


def _flagged(books: Path) -> list[str]:
    """The month files whose entry now carries `!`."""
    return [path.name for path in sorted((books / "2026").iterdir()) if ' ! "Meal' in path.read_text()]


def _mapping(books: Path, *ids: str) -> str:
    path = books / "map.json"
    path.write_text(json.dumps([{"id": entry_id, "flag": "!"} for entry_id in ids]))
    return str(path)


@pytest.mark.parametrize("apply", [False, True])
@pytest.mark.parametrize("batch", [False, True])
def test_an_update_of_sibling_entries_names_the_root_and_no_destination(books: Path, batch: bool, apply: bool) -> None:
    if batch:
        args = ["transactions", "--from", _mapping(books, "2026/02.bean:1", "2026/03.bean:1")]
        changed = ["02.bean", "03.bean"]
    else:
        args = ["transaction", "--id", "2026/02.bean:1", *FLAG_IT]
        changed = ["02.bean"]
    if apply:
        args.append("--apply")
    before = {path: path.read_bytes() for path in (books / "2026").iterdir()}

    text = _update(books, *args)

    assert text.exit_code == 0, text.output
    assert _note(books) in " ".join(text.stderr.split())
    assert "the write goes to" not in text.output
    assert _flagged(books) == (changed if apply else [])

    for path, content in before.items():
        path.write_bytes(content)
    answer = _update(books, *args, as_json=True)

    assert answer.exit_code == 0, answer.output
    payload = json.loads(answer.stdout)
    assert payload["data"]["warnings"] == [_note(books)]
    assert payload["target"]["file"] == str(books / "main.bean")
    if not batch:
        assert payload["target"]["into"] == str(books / "2026" / "02.bean")
    assert _flagged(books) == (changed if apply else [])


def test_a_refused_update_names_the_root_and_no_destination(books: Path) -> None:
    args = ["transaction", "--id", "2026/02.bean:9", *FLAG_IT, "--apply"]

    text = _update(books, *args)
    answer = _update(books, *args, as_json=True)

    assert text.exit_code == answer.exit_code == 2, text.output + answer.output
    assert "No transaction at 2026/02.bean:9" in text.stderr
    assert _note(books) in " ".join(text.stderr.split())
    assert _note(books) in json.loads(answer.stderr)["error"]["details"]
    assert "the write goes to" not in text.output + answer.output
    assert _flagged(books) == []


def test_a_partly_refused_batch_names_the_root_and_no_destination(books: Path) -> None:
    mapping = _mapping(books, "2026/02.bean:1", "2026/03.bean:9")

    answer = _update(books, "transactions", "--from", mapping, "--apply", as_json=True)

    assert answer.exit_code == 1, answer.output
    error = json.loads(answer.stderr)["error"]
    assert error["result"]["warnings"] == [_note(books)]
    assert _note(books) in error["details"]
    assert "the write goes to" not in answer.output
    assert _flagged(books) == ["02.bean"]


def test_an_update_started_on_the_root_has_no_note(books: Path) -> None:
    answer = _update(
        books, "transaction", "--id", "2026/02.bean:1", *FLAG_IT, "--apply", ledger="main.bean", as_json=True
    )

    assert answer.exit_code == 0, answer.output
    assert "warnings" not in json.loads(answer.stdout)["data"]
    assert _flagged(books) == ["02.bean"]

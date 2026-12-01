"""An update's diff applies to the file it describes (w5/1115).

`splitlines` broke the file at U+2028/U+2029 (ordinary characters in a quoted
memo), the patch lost the `\\ No newline at end of file` marker, and a leading
byte-order mark never reached the first line. `git apply --check` refused each.

The text preview printed a tab-indented ledger's tabs as `\\x09`, so the diff a
person reviews (and may save) no longer applied, while `--json`'s did (w1/403).
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app
from tests.test_update_batch import batch

LEDGER = (
    'option "operating_currency" "USD"\n'
    "2026-01-01 open Assets:Cash USD\n"
    "2026-01-01 open Expenses:Food USD\n"
    '2026-01-02 * "First"\n'
    '  import-id: "t1"\n'
    "  Expenses:Food 5.00 USD\n"
    "  Assets:Cash\n"
    '    memo: "line{sep}two"\n'
    '2026-01-03 * "Second"\n'
    '  import-id: "t2"\n'
    "  Expenses:Food 7.00 USD\n"
    "  Assets:Cash"
)
ROWS = [{"id": "t2", "flag": "!"}]
TAB_LEDGER = (
    'option "operating_currency" "USD"\n'
    "2026-01-01 open Assets:Cash USD\n"
    "2026-01-01 open Expenses:Food USD\n"
    "2026-01-01 open Expenses:Uncategorized USD\n"
    "{comment}\n"
    '2026-02-04 ! "Bakery" "Bread"\n'
    '\timport-id: "t2"\n'
    "\tExpenses:Uncategorized\t3.00 USD\n"
    "\tAssets:Cash\n"
)

pytestmark = pytest.mark.skipif(shutil.which("git") is None, reason="needs git to validate the patch")


def _applies(tmp_path: Path, ledger: Path, diff: str) -> None:
    repo = tmp_path / "repo"
    repo.mkdir(exist_ok=True)
    shutil.copy(ledger, repo / "main.bean")
    patch = diff.replace(str(ledger), "main.bean")
    checked = subprocess.run(
        ["git", "apply", "--check", "-"], cwd=repo, input=patch, capture_output=True, text=True, check=False
    )
    assert checked.returncode == 0, checked.stderr + patch


def _preview(ledger: Path, rows: list[dict[str, str]] = ROWS) -> dict[str, Any]:
    done = batch(ledger, rows)
    assert done.returncode == 0, done.stdout
    return json.loads(done.stdout)["data"]  # type: ignore[no-any-return]


@pytest.mark.parametrize("sep", [" ", " ", " "], ids=["u2028", "u2029", "space"])
def test_a_unicode_line_separator_in_a_memo_does_not_corrupt_the_patch(tmp_path: Path, sep: str) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER.format(sep=sep) + "\n", encoding="utf-8")

    data = _preview(ledger)

    _applies(tmp_path, ledger, data["diff"])
    _applies(tmp_path, ledger, data["rows"][0]["diff"])


def test_a_file_without_a_final_newline_gets_the_marker(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER.format(sep=" "), encoding="utf-8")

    data = _preview(ledger)

    assert "\\ No newline at end of file" in data["diff"]
    _applies(tmp_path, ledger, data["diff"])


def test_a_byte_order_mark_is_kept_on_the_first_line(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_bytes(b"\xef\xbb\xbf" + (LEDGER.format(sep=" ") + "\n").encode())

    # The first transaction sits within three lines of the first line, so that line is hunk context.
    data = _preview(ledger, [{"id": "t1", "flag": "!"}])

    assert "﻿option" in data["diff"]
    _applies(tmp_path, ledger, data["diff"])


def _text_preview(tmp_path: Path, comment: str, from_map: bool) -> tuple[str, Path]:
    """The diff exactly as the text preview prints it, from its header to the line before `Preview only`."""
    ledger = tmp_path / "main.bean"
    ledger.write_text(TAB_LEDGER.format(comment=comment), encoding="utf-8")
    rows = tmp_path / "map.json"
    rows.write_text(json.dumps([{"id": "t2", "account": "Expenses:Food"}]))
    form = (
        ["transactions", "--from", str(rows)]
        if from_map
        else ["transaction", "--id", "t2", "--account", "Expenses:Food"]
    )
    # `color=True` stands in for a terminal: without it Click strips escape
    # sequences from a captured stream, which is not what a PTY receives.
    result = CliRunner().invoke(app, ["--no-input", "--file", str(ledger), "update", *form], color=True)
    assert result.exit_code == 0, result.output
    out = result.stdout
    return out[out.index(f"--- {ledger}\n") :].split("\nPreview only")[0], ledger


FORMS = pytest.mark.parametrize("from_map", [False, True], ids=["transaction", "transactions-from"])


@FORMS
def test_a_tab_indented_ledger_text_preview_applies(tmp_path: Path, from_map: bool) -> None:
    diff, ledger = _text_preview(tmp_path, "; reviewed", from_map)

    assert "\\x09" not in diff
    assert ' \timport-id: "t2"\n-\tExpenses:Uncategorized\t3.00 USD\n' in diff
    _applies(tmp_path, ledger, diff)


@FORMS
def test_the_text_preview_still_escapes_every_other_control(tmp_path: Path, from_map: bool) -> None:
    diff, _ = _text_preview(tmp_path, "; reviewed\x1b[2K\x07", from_map)

    assert "\x1b" not in diff
    assert "\x07" not in diff
    assert " ; reviewed\\x1b[2K\\x07\n" in diff
    assert "-\tExpenses:Uncategorized\t3.00 USD\n" in diff


def test_a_refused_preview_prints_its_diff_with_tabs(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(TAB_LEDGER.format(comment="; reviewed"), encoding="utf-8")

    argv = ["--no-input", "--file", str(ledger), "update", "transaction", "--id", "t2", "--account", "Expenses:Nope"]
    result = CliRunner().invoke(app, argv)

    assert result.exit_code == 1, result.output
    assert "\\x09" not in result.stdout
    assert ' \timport-id: "t2"\n-\tExpenses:Uncategorized\t3.00 USD\n' in result.stdout

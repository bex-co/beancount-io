"""`add pad` and `import` in raw plugin mode say what Beancount skips (w1/639).

Under `option "plugin_processing_mode" "raw"` Beancount runs exactly the
`plugin` lines a ledger lists, so without `beancount.ops.pad` a pad inserts
nothing and without `beancount.ops.balance` no assertion is checked. Only
`add balance` said so (w1/638): a lone `add pad` was written with no word,
where it is refused as `Unused Pad` otherwise, and an imported balance row
the book does not meet was previewed `new` and written with exit 0, beside a
pad row that inserts nothing.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from bea_engine.ledger.text import raw_mode_options, raw_skips
from tests.test_add_balance_pad_from_raw_mode import BALANCE_PLUGIN, LEDGER, PAD_PLUGIN, RAW, _bea

INSERTS_NOTHING = (
    'option "plugin_processing_mode" "raw" skips Beancount\u2019s pad processing, so this pad inserts nothing; '
    'list plugin "beancount.ops.pad" or drop the raw mode to pad balances.'
)
UNCHECKED = (
    'option "plugin_processing_mode" "raw" skips Beancount\u2019s balance checks, so this assertion is not checked: '
    "Assets:Checking holds 988.00 USD, not the asserted 900.00 USD."
)
IMPORTER = """
import datetime
from decimal import Decimal as D
from beancount.core.amount import Amount
from beancount.core.data import Balance, Pad, new_metadata

class Statement:
    name = "statement"

    def identify(self, file):
        return str(file).endswith(".txt")

    def account(self, file):
        return "Assets:Checking"

    def extract(self, file, existing_entries=None):
        out = []
        for i, line in enumerate(open(file).read().splitlines()):
            parts = line.split()
            meta = new_metadata(str(file), i + 1)
            if parts[0] == "pad":
                out.append(Pad(meta, datetime.date.fromisoformat(parts[1]), "Assets:Checking", "Equity:Opening"))
            else:
                amount = Amount(D(parts[1]), "USD")
                out.append(Balance(meta, datetime.date.fromisoformat(parts[0]), "Assets:Checking", amount, None, None))
        return out

CONFIG = [Statement()]
"""


def _ledger(tmp_path: Path, *plugins: str, raw: bool = True) -> str:
    text = LEDGER.replace(RAW, RAW + "".join(plugins)) if raw else LEDGER.replace(RAW, "")
    (tmp_path / "main.bean").write_text(text)
    return text


def _add_pad(tmp_path: Path, *extra: str) -> subprocess.CompletedProcess[str]:
    return _bea(
        tmp_path, *extra, "add", "pad", "--date", "2026-01-09", "-a", "Assets:Checking", "--source", "Equity:Opening"
    )  # fmt: skip


def _import(tmp_path: Path, statement: str, flag: str) -> subprocess.CompletedProcess[str]:
    """Preview under `--json`, or `--apply` in text."""
    (tmp_path / "statement.txt").write_text(statement)
    (tmp_path / "importer.py").write_text(IMPORTER)
    command = ["import", "statement.txt", "--config", "importer.py"]
    return _bea(tmp_path, "--json", *command) if flag == "--json" else _bea(tmp_path, *command, flag)


def _statuses(result: subprocess.CompletedProcess[str]) -> list[str]:
    return [row["status"] for row in json.loads(result.stdout)["data"]["rows"]]


# --------------------------------------------------------------------------- #
# add pad
# --------------------------------------------------------------------------- #


def test_a_lone_pad_in_raw_mode_is_written_with_a_warning(tmp_path: Path) -> None:
    _ledger(tmp_path)

    result = _add_pad(tmp_path)

    assert result.returncode == 0, result.stderr
    assert "Added 1 pad to" in result.stdout
    assert INSERTS_NOTHING in result.stderr
    assert "2026-01-09 pad Assets:Checking Equity:Opening" in (tmp_path / "main.bean").read_text()


def test_a_lone_pad_in_raw_mode_warns_under_json(tmp_path: Path) -> None:
    _ledger(tmp_path)

    result = _add_pad(tmp_path, "--json")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert (data["written"], data["warnings"]) == (1, [INSERTS_NOTHING])


@pytest.mark.parametrize("raw", [False, True], ids=["default", "raw+pad"])
def test_a_lone_pad_where_pads_are_processed_is_still_refused(tmp_path: Path, raw: bool) -> None:
    before = _ledger(tmp_path, PAD_PLUGIN, raw=raw)

    result = _add_pad(tmp_path)

    assert result.returncode == 1, result.stderr
    assert "Unused Pad entry" in result.stderr
    assert "bea add balance --account Assets:Checking --pad-from Equity:Opening --pad-date 2026-01-09" in (
        result.stderr
    )
    assert "inserts nothing" not in result.stderr
    assert (tmp_path / "main.bean").read_text() == before


# --------------------------------------------------------------------------- #
# import
# --------------------------------------------------------------------------- #


def test_an_imported_assertion_raw_mode_does_not_check_previews_new_with_a_warning(tmp_path: Path) -> None:
    _ledger(tmp_path)

    result = _import(tmp_path, "2026-01-10 900.00\n", "--json")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert _statuses(result) == ["new"]
    assert data["validation_warnings"] == [f"Row 1: {UNCHECKED}"]


def test_an_imported_assertion_raw_mode_does_not_check_is_written_with_the_warning(tmp_path: Path) -> None:
    _ledger(tmp_path)

    result = _import(tmp_path, "2026-01-10 900.00\n", "--apply")

    assert result.returncode == 0, result.stderr
    assert "Wrote 1 entry to" in result.stdout
    assert f"Row 1: {UNCHECKED}" in result.stderr
    assert "2026-01-10 balance Assets:Checking" in (tmp_path / "main.bean").read_text()


def test_an_imported_pad_and_assertion_in_raw_mode_warn_on_both_rows(tmp_path: Path) -> None:
    _ledger(tmp_path)

    preview = _import(tmp_path, "pad 2026-01-09\n2026-01-10 900.00\n", "--json")

    assert preview.returncode == 0, preview.stderr
    assert _statuses(preview) == ["new", "new"]
    assert json.loads(preview.stdout)["data"]["validation_warnings"] == [
        f"Row 1: {INSERTS_NOTHING}",
        'Row 2: option "plugin_processing_mode" "raw" skips Beancount\u2019s pad processing, so the pad in row 1 '
        "inserts nothing: Assets:Checking stays at 988.00 USD, not the asserted 900.00 USD; list plugin "
        '"beancount.ops.pad" or drop the raw mode to pad balances.',
    ]
    applied = _import(tmp_path, "pad 2026-01-09\n2026-01-10 900.00\n", "--apply")
    assert applied.returncode == 0, applied.stderr
    assert "Wrote 2 entries to" in applied.stdout
    assert f"Row 1: {INSERTS_NOTHING}" in applied.stderr
    assert "988.00 USD, not the asserted 900.00 USD" in applied.stderr


def test_an_imported_assertion_the_book_meets_in_raw_mode_warns_nothing(tmp_path: Path) -> None:
    _ledger(tmp_path)

    result = _import(tmp_path, "2026-01-10 988.00\n", "--json")

    assert result.returncode == 0, result.stderr
    assert _statuses(result) == ["new"]
    assert json.loads(result.stdout)["data"]["validation_warnings"] == []


def test_an_imported_pad_raw_mode_processes_fills_the_assertion_with_no_warning(tmp_path: Path) -> None:
    _ledger(tmp_path, PAD_PLUGIN)

    result = _import(tmp_path, "pad 2026-01-09\n2026-01-10 900.00\n", "--json")

    assert result.returncode == 0, result.stderr
    assert _statuses(result) == ["new", "new"]
    assert json.loads(result.stdout)["data"]["validation_warnings"] == []


@pytest.mark.parametrize("raw", [False, True], ids=["default", "raw+balance"])
def test_an_imported_assertion_that_is_checked_is_still_refused(tmp_path: Path, raw: bool) -> None:
    before = _ledger(tmp_path, BALANCE_PLUGIN, raw=raw)

    preview = _import(tmp_path, "2026-01-10 900.00\n", "--json")
    applied = _import(tmp_path, "2026-01-10 900.00\n", "--apply")

    assert _statuses(preview) == ["invalid"]
    assert json.loads(preview.stdout)["data"]["validation_warnings"] == []
    assert applied.returncode == 1, applied.stderr
    assert "Balance failed for 'Assets:Checking'" in applied.stderr
    assert (tmp_path / "main.bean").read_text() == before


# --------------------------------------------------------------------------- #
# Reading the mode from the root file without loading it
# --------------------------------------------------------------------------- #


def test_the_root_text_gives_the_mode_and_plugins_as_a_load_does() -> None:
    from beancount.parser import parser

    text = (
        'option "plugin_processing_mode" "raw"\n'
        'plugin "beancount.ops.pad"\n'
        'plugin "beancount.ops.balance" "config"\n'
        '; plugin "beancount.ops.documents"\n'
        '2026-01-01 open Assets:Cash\n  note: "plugin \\"x\\""\n'
    )

    options = raw_mode_options(text)

    assert options == {k: v for k, v in parser.parse_string(text)[2].items() if k in options}
    assert options["plugin"] == [("beancount.ops.pad", None), ("beancount.ops.balance", "config")]
    assert not raw_skips(options, "beancount.ops.pad")
    assert raw_skips(options, "beancount.ops.documents")


@pytest.mark.parametrize(
    ("text", "raw"),
    [
        ("2026-01-01 open Assets:Cash\n", False),
        ('option "plugin_processing_mode" "raw"\noption "plugin_processing_mode" "bogus"\n', True),
        ('option "plugin_processing_mode" "raw"\noption "plugin_processing_mode" "default"\n', False),
        (r'option "plugin\_processing_mode" "raw"' + "\n", True),
        ('\ufeffoption "plugin_processing_mode" "raw"', True),
    ],
    ids=["none", "invalid-keeps-last-valid", "last-wins", "lexer-escape", "bom-eof"],
)
def test_the_root_text_reads_the_mode_as_the_loader_does(text: str, raw: bool) -> None:
    assert raw_skips(raw_mode_options(text), "beancount.ops.pad") is raw

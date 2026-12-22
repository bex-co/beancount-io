"""Raw mode where a pad cannot fill an assertion: used pads, and checks listed before pads (w1/643).

`add balance` and `import` refused an assertion because a pad an earlier one
used "would silently insert" the gap, though raw mode without
`beancount.ops.pad` processes no pads, and offered a `--pad-from` that inserts
nothing. Raw mode also runs its plugins in the order listed: with
`beancount.ops.balance` before `beancount.ops.pad` the assertion is checked
first, and `--pad-from` met a bare `Balance failed`.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from bea_engine import managed_load
from bea_engine.ledger.text import pads_fill_assertions, raw_checks_unpadded
from tests.test_add_balance_pad_from_raw_mode import BALANCE_PLUGIN, PAD_PLUGIN, RAW, _bea
from tests.test_raw_mode_add_pad_and_import import IMPORTER

DOCUMENTS_PLUGIN = 'plugin "beancount.ops.documents"\n'
OPENING = """
2026-01-01 open Assets:Checking
2026-01-01 open Equity:Opening
2026-01-01 open Expenses:Food
2026-01-01 open Liabilities:Card

2026-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Equity:Opening

2026-01-03 * "Dinner"
  Liabilities:Card  -77.00 USD
  Expenses:Food
"""
EURO = """
2026-01-08 * "Euro"
  Assets:Checking  50.00 EUR
  Equity:Opening
"""
IGNORED_PAD = (
    "inserts nothing: Assets:Checking stays at 50.00 EUR, not the asserted 70.00 EUR; "
    'list plugin "beancount.ops.pad" or drop the raw mode to pad balances.'
)
BALANCE_FAILED = "Balance failed for 'Assets:Checking': expected 70.00 EUR != accumulated 50.00 EUR"
PADDING = [
    pytest.param("", id="default"),
    pytest.param(RAW + PAD_PLUGIN, id="raw+pad"),
    pytest.param(RAW + PAD_PLUGIN + BALANCE_PLUGIN, id="raw+pad+balance"),
]
CHECKS_FIRST = RAW + BALANCE_PLUGIN + PAD_PLUGIN


def _write(tmp_path: Path, header: str, *, used_pad: str | None = None) -> str:
    """The ledger, with a pad and the assertion of `used_pad` USD that used it."""
    text = header + OPENING
    if used_pad is not None:
        text += f"\n2026-01-05 pad Assets:Checking Equity:Opening\n2026-01-06 balance Assets:Checking {used_pad} USD\n"
    text += EURO
    (tmp_path / "main.bean").write_text(text)
    return text


def _balance(
    tmp_path: Path, *extra: str, json_flag: tuple[str, ...] = (), **values: str
) -> subprocess.CompletedProcess[str]:
    row = {"date": "2026-01-10", "account": "Assets:Checking", "amount": "70.00 EUR"} | values
    return _bea(
        tmp_path,
        *json_flag,
        "add",
        "balance",
        *(word for key, value in row.items() for word in (f"--{key}", value)),
        *extra,
    )


def _import(tmp_path: Path, *extra: str, json_flag: tuple[str, ...] = ()) -> subprocess.CompletedProcess[str]:
    (tmp_path / "statement.txt").write_text("2026-01-10 70.00\n")
    (tmp_path / "importer.py").write_text(IMPORTER.replace('"USD"', '"EUR"'))
    return _bea(tmp_path, *json_flag, "import", "statement.txt", "--config", "importer.py", *extra)


def _pad_line(text: str) -> int:
    return next(number for number, line in enumerate(text.splitlines(), 1) if " pad " in line)


# --------------------------------------------------------------------------- #
# A used pad raw mode does not process
# --------------------------------------------------------------------------- #


def test_a_used_pad_raw_mode_skips_does_not_refuse_the_assertion(tmp_path: Path) -> None:
    before = _write(tmp_path, RAW, used_pad="1100.00")

    result = _balance(tmp_path, json_flag=("--json",))

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert (data["written"], data["pad"]) == (1, None)
    (warning,) = data["warnings"]
    assert f"main.bean:{_pad_line(before)} {IGNORED_PAD}" in warning
    after = (tmp_path / "main.bean").read_text()
    assert after.count(" pad ") == 1
    assert "2026-01-10 balance Assets:Checking" in after


def test_a_used_pad_raw_mode_skips_warns_in_text(tmp_path: Path) -> None:
    _write(tmp_path, RAW, used_pad="1100.00")

    result = _balance(tmp_path)

    assert result.returncode == 0, result.stderr
    assert IGNORED_PAD in result.stderr


def test_a_used_pad_raw_mode_skips_does_not_block_an_imported_row(tmp_path: Path) -> None:
    before = _write(tmp_path, RAW, used_pad="1100.00")

    preview = _import(tmp_path, json_flag=("--json",))
    applied = _import(tmp_path, "--apply")

    data = json.loads(preview.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == ["new"]
    (warning,) = data["validation_warnings"]
    assert warning.startswith("Row 1: ")
    assert f"main.bean:{_pad_line(before)} {IGNORED_PAD}" in warning
    assert applied.returncode == 0, applied.stderr
    assert IGNORED_PAD in applied.stderr
    assert "2026-01-10 balance Assets:Checking" in (tmp_path / "main.bean").read_text()


def test_a_used_pad_where_raw_mode_only_checks_leaves_the_balance_failure(tmp_path: Path) -> None:
    before = _write(tmp_path, RAW + BALANCE_PLUGIN, used_pad="1000.00")

    added = _balance(tmp_path)
    preview = _import(tmp_path, json_flag=("--json",))
    applied = _import(tmp_path, "--apply")

    assert (added.returncode, applied.returncode) == (1, 1)
    assert [row["status"] for row in json.loads(preview.stdout)["data"]["rows"]] == ["invalid"]
    for output in (added.stderr, preview.stdout, applied.stderr):
        assert BALANCE_FAILED in output
        assert "insert" not in output
        assert "--pad-from" not in output
    assert (tmp_path / "main.bean").read_text() == before


@pytest.mark.parametrize("header", PADDING)
def test_a_used_pad_that_is_processed_still_refuses(tmp_path: Path, header: str) -> None:
    before = _write(tmp_path, header, used_pad="1100.00")

    added = _balance(tmp_path)
    applied = _import(tmp_path, "--apply")

    assert (added.returncode, applied.returncode) == (1, 4)
    for output in (added.stderr, applied.stderr):
        assert "would silently insert the 20.00 EUR difference" in output
        assert "--pad-from Equity:Opening" in output
    assert (tmp_path / "main.bean").read_text() == before


# --------------------------------------------------------------------------- #
# Checks listed before pads
# --------------------------------------------------------------------------- #


def test_pad_from_where_the_checks_run_first_is_refused_naming_the_order(tmp_path: Path) -> None:
    before = _write(tmp_path, CHECKS_FIRST)

    result = _balance(tmp_path, "--pad-from", "Equity:Opening")

    assert result.returncode == 1
    assert 'runs plugin "beancount.ops.balance" before "beancount.ops.pad", as listed' in result.stderr
    assert "Assets:Checking is still at 50.00 EUR, not the asserted 70.00 EUR" in result.stderr
    assert 'List plugin "beancount.ops.pad" before plugin "beancount.ops.balance"' in result.stderr
    assert (tmp_path / "main.bean").read_text() == before


def test_pad_from_where_the_pads_run_first_still_pads(tmp_path: Path) -> None:
    _write(tmp_path, RAW + PAD_PLUGIN + BALANCE_PLUGIN)

    result = _balance(tmp_path, "--pad-from", "Equity:Opening")

    assert result.returncode == 0, result.stderr
    assert "the pad inserts 20.00 EUR" in result.stdout


def test_pad_from_on_a_book_that_matches_where_the_checks_run_first_writes_the_assertion(tmp_path: Path) -> None:
    _write(tmp_path, CHECKS_FIRST)

    result = _balance(tmp_path, "--pad-from", "Equity:Opening", amount="50.00 EUR")

    assert result.returncode == 0, result.stderr
    after = (tmp_path / "main.bean").read_text()
    assert " pad " not in after
    assert "2026-01-10 balance Assets:Checking" in after


def test_no_advice_offers_pad_from_where_the_checks_run_first(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(CHECKS_FIRST + OPENING + "2026-01-01 open Assets:Savings\n")
    opening = _balance(tmp_path, account="Assets:Savings", amount="5.00 USD")
    lone = _bea(
        tmp_path, "add", "pad", "--date", "2026-01-09", "-a", "Assets:Checking", "--source", "Equity:Opening"
    )  # fmt: skip

    assert (opening.returncode, lone.returncode) == (1, 1)
    assert "Balance failed for 'Assets:Savings'" in opening.stderr
    assert "Unused Pad entry" in lone.stderr
    for output in (opening.stderr, lone.stderr):
        assert "runs the balance checks before the pads, as listed" in output
        assert "add balance" not in output


# --------------------------------------------------------------------------- #
# `--pad-from`'s other refusals
# --------------------------------------------------------------------------- #

SIGN = {"account": "Liabilities:Card", "amount": "77.00 USD"}
SAME_DAY = {"date": "2026-01-08", "amount": "50.00 EUR"}


@pytest.mark.parametrize(("values", "reason"), [(SIGN, "Did you mean -77.00 USD?"), (SAME_DAY, "--date 2026-01-09")])
@pytest.mark.parametrize(
    ("header", "force"),
    [(RAW, True), (RAW + BALANCE_PLUGIN, False), (CHECKS_FIRST, False)],
    ids=["raw", "raw+balance", "checks-first"],
)
def test_a_pad_from_refusal_claims_no_insertion_where_no_pad_fills(
    tmp_path: Path, header: str, force: bool, values: dict[str, str], reason: str
) -> None:
    _write(tmp_path, header)

    result = _balance(tmp_path, "--pad-from", "Equity:Opening", **values)

    assert result.returncode == 2, result.stderr
    assert reason in result.stderr
    assert "would insert" not in result.stderr
    # --force gets past this refusal only where nothing checks the assertion.
    assert ("Pass --force to assert" in result.stderr) is force


# --------------------------------------------------------------------------- #
# The helpers, and the cached load's documents
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("mode", "plugins", "unpadded", "fills"),
    [
        ("default", [], False, True),
        ("default", ["balance", "pad"], False, True),
        ("raw", [], False, False),
        ("raw", ["pad"], False, True),
        ("raw", ["balance"], True, False),
        ("raw", ["pad", "balance"], False, True),
        ("raw", ["balance", "pad"], True, False),
        ("raw", ["balance", "pad", "balance"], True, False),
    ],
)
def test_the_plugin_order_decides_whether_a_pad_fills(
    mode: str, plugins: list[str], unpadded: bool, fills: bool
) -> None:
    options = {"plugin_processing_mode": mode, "plugin": [(f"beancount.ops.{name}", None) for name in plugins]}

    assert (raw_checks_unpadded(options), pads_fill_assertions(options)) == (unpadded, fills)


@pytest.mark.parametrize("header", ["", RAW, RAW + DOCUMENTS_PLUGIN], ids=["default", "raw", "raw+documents"])
def test_a_load_made_just_now_holds_its_document_findings(tmp_path: Path, header: str) -> None:
    ledger = tmp_path / "main.bean"
    filed = tmp_path / "docs" / "Assets" / "Checking" / "2026-01-03.statement.txt"
    filed.parent.mkdir(parents=True)
    filed.write_text("statement")
    ledger.write_text(
        header + 'option "documents" "docs"\n' + OPENING + '2026-01-04 document Assets:Checking "missing.pdf"\n'
    )

    assert not managed_load._documents_moved(*managed_load.load_file(ledger))

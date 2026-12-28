"""A purchase at a cost that names no currency, with nowhere to take one from, is refused naming it (w1/637).

Booking gives `{250.00}` or `{}` the currency the transaction's other postings
state, or the one the account's lots are held in. On an account's first
purchase beside a cash leg left without an amount there is neither, and the
write failed with Beancount's bare "Failed to categorize posting 1", exit 1,
in `add transaction`, `--json` and `add transactions` alike.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol
from bea_engine.ledger import appending
from tests.report_helpers import bea, write_ledger

LEDGER = """\
option "operating_currency" "USD"

2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Euro EUR
2026-01-01 open Assets:Brokerage
2026-01-01 open Equity:Opening

2026-01-02 * "Deposit"
  Assets:Checking  5000.00 USD
  Assets:Euro  5000.00 EUR
  Equity:Opening
"""

HELD = f"""{LEDGER}
2026-01-03 * "Buy VTI"
  Assets:Brokerage  2 VTI {{240.00 USD}}
  Assets:Checking
"""

ELIDED = "and no other posting states one (Assets:Checking has no amount)"
PER_UNIT = f"the cost {{250.00}} has no currency, {ELIDED}: write '{{250.00 USD}}', or give Assets:Checking its amount."


def _add(ledger: Path, *postings: str, json_output: bool = False) -> Any:
    flags = [part for posting in postings for part in ("-p", posting)]
    head = ["--json"] if json_output else []
    argv = [*head, "--no-input", "--file", str(ledger), "add", "transaction", "Buy VTI", "--date", "2026-01-05"]
    return bea([*argv, *flags], ledger.parent)


def _message(result: Any, json_output: bool) -> str:
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        return str(error["message"])
    return " ".join(result.stderr.split()).removeprefix("Error: ")


@pytest.mark.parametrize("json_output", [False, True])
@pytest.mark.parametrize(
    ("typed", "tail"),
    [
        ("10 VTI {250.00}", PER_UNIT),
        (
            "10 VTI {}",
            f"the cost {{}} has no currency, {ELIDED}: a purchase records its cost, so write '{{NUMBER USD}}' "
            "with the cost per unit, or give Assets:Checking its amount.",
        ),
        (
            '10 VTI {250.00, "lot"}',
            f'the cost {{250.00, "lot"}} has no currency, {ELIDED}: write \'{{250.00 USD, "lot"}}\', '
            "or give Assets:Checking its amount.",
        ),
    ],
)
def test_a_first_purchase_beside_an_amountless_leg_is_refused_naming_the_cost(
    tmp_path: Path, typed: str, tail: str, json_output: bool
) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    result = _add(ledger, f"Assets:Brokerage {typed}", "Assets:Checking", json_output=json_output)
    assert result.returncode == 2, result.stderr
    assert _message(result, json_output) == f"--posting 1: {tail} Nothing was written."
    assert ledger.read_text() == LEDGER


@pytest.mark.parametrize(
    ("postings", "tail"),
    [
        (
            ("Assets:Brokerage 10 VTI {250.00}", "Assets:Checking -2000.00 USD", "Assets:Euro -500.00 EUR"),
            "the cost {250.00} has no currency, and the other postings state more than one (USD, EUR): "
            "write '{250.00 USD}'.",
        ),
        (
            ("Assets:Brokerage 10 VTI {250.00}", "Assets:Brokerage 5 VEA {50.00}", "Assets:Checking -2750.00 USD"),
            "the cost {250.00} has no currency, and the cost on posting 2 names none either: write '{250.00 USD}'.",
        ),
    ],
)
def test_other_legs_that_settle_no_currency_are_named(tmp_path: Path, postings: tuple[str, ...], tail: str) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    result = _add(ledger, *postings)
    assert result.returncode == 2, result.stderr
    assert _message(result, False) == f"--posting 1: {tail} Nothing was written."
    assert ledger.read_text() == LEDGER


@pytest.mark.parametrize(
    ("ledger_text", "postings", "written"),
    [
        # The cash leg's amount gives the cost its currency.
        (LEDGER, ("Assets:Brokerage 10 VTI {250.00}", "Assets:Checking -2500.00 USD"), "10 VTI {250.00}"),
        # The cost names its own.
        (LEDGER, ("Assets:Brokerage 10 VTI {250.00 USD}", "Assets:Checking"), "10 VTI {250.00 USD}"),
        # The account's lots are held in USD.
        (HELD, ("Assets:Brokerage 10 VTI {250.00}", "Assets:Checking"), "10 VTI {250.00}"),
    ],
)
def test_a_cost_whose_currency_booking_can_infer_still_writes(
    tmp_path: Path, ledger_text: str, postings: tuple[str, ...], written: str
) -> None:
    ledger = write_ledger(tmp_path, ledger_text)
    result = _add(ledger, *postings)
    assert result.returncode == 0, result.stderr
    assert written in ledger.read_text()[len(ledger_text) :]
    check = bea(["--no-input", "--file", str(ledger), "check"], tmp_path)
    assert check.returncode == 0, check.stdout + check.stderr


def test_a_bulk_row_is_refused_at_its_cost_and_partial_writes_the_rest(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    rows = [
        {
            "date": "2026-01-05",
            "narration": "Buy VTI",
            "postings": [{"account": "Assets:Brokerage", "amount": "10 VTI {250.00}"}, {"account": "Assets:Checking"}],
        },
        {
            "date": "2026-01-06",
            "narration": "Fee",
            "postings": [
                {"account": "Assets:Checking", "amount": "-5.00 USD"},
                {"account": "Equity:Opening", "amount": "5.00 USD"},
            ],
        },
    ]
    source = tmp_path / "rows.json"
    source.write_text(json.dumps(rows))
    argv = ["--no-input", "--file", str(ledger), "add", "transactions", "--from", str(source)]
    expected = f"Row 1, postings.0.cost: {PER_UNIT}"

    whole = bea(["--json", *argv], tmp_path)
    assert whole.returncode == 1, whole.stderr
    error = json.loads(whole.stderr)["error"]
    assert error["message"].startswith("1 of 2 row(s) failed validation; nothing was written.")
    assert error["details"] == [expected]
    assert ledger.read_text() == LEDGER

    partial = bea(["--json", *argv, "--partial"], tmp_path)
    assert partial.returncode == 1, partial.stderr
    error = json.loads(partial.stderr)["error"]
    assert error["details"] == [expected]
    assert error["result"]["written_rows"] == [1]
    assert error["result"]["rejected_rows"] == [0]
    written = ledger.read_text()[len(LEDGER) :]
    assert '"Fee"' in written and "VTI" not in written


def test_ask_text_buying_at_a_cost_without_currency_is_refused(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    text = '2026-01-05 * "Buy VTI"\n  Assets:Brokerage  10 VTI {250.00}\n  Assets:Checking\n'
    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, text, dry_run=True)
    assert str(refused.value) == f"Write rejected: Assets:Brokerage: {PER_UNIT}"
    assert ledger.read_text() == LEDGER

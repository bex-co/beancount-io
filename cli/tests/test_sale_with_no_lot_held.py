"""A `{}` sale whose account holds none of the commodity says so, instead of "Too many missing numbers" (w1/550).

`bea add transaction --help` documents a sale as `-p 'Assets:Stock -2 AAPL {} @ 120 USD'` with a gains leg
left without an amount. Written against an account that holds no lot (the IRA instead of the taxable account),
or left without one by an update that retargets the purchase, booking reads it as opening a short whose cost
and gains leg are both missing, and bea relayed Beancount's bare "Too many missing numbers for currency group
'USD'", which names no account, commodity or lot, and for an update blames the sale's line, not the edit.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
{option}
2025-01-01 open Assets:Cash USD
2025-01-01 open Assets:Broker:Taxable
2025-01-01 open Assets:Broker:IRA{booking}
2025-01-01 open Income:Gains USD
2025-01-01 open Equity:Opening USD

2025-01-01 * "Start"
  Assets:Cash  1000.00 USD
  Equity:Opening

2025-01-02 * "Buy"
  ref: "buy-1"
  Assets:Broker:Taxable  2 HOOL {{100.00 USD}}
  Assets:Cash  -200.00 USD

2025-03-01 * "Sell"
  ref: "sell-1"
  Assets:Broker:Taxable  -1 HOOL {{}} @ 120.00 USD
  Assets:Cash  120.00 USD
  Income:Gains
"""
CONTENT = LEDGER.format(option="", booking="")
BARE = "Too many missing numbers for currency group 'USD'"
LEAD = 'Assets:Broker:IRA holds no HOOL on 2025-04-01, so "-1 HOOL {}" has no lot to sell.'
HELD = "HOOL is held at a cost in USD in Assets:Broker:Taxable: 1 HOOL {100.00 USD, 2025-01-02}."
SELL = (
    "To sell from Assets:Broker:Taxable, name it in the leg. For a sale of shares held at cost, reduce the lot and "
    "price it, with a gains leg to balance: 'Assets:Broker:Taxable -1 HOOL {} @ 130.00 USD' and 'Income:Gains' "
    "with no amount."
)
SHORT = (
    "To open a short in Assets:Broker:IRA on purpose, state its cost and leave out Income:Gains, since opening a "
    "short books no gain: 'Assets:Broker:IRA -1 HOOL {130.00 USD} @ 130.00 USD'."
)
TAKEN = 'This write takes the lot out from under the sale at {ledger}:18 "Sell" dated 2025-03-01'
MOVE = "Retarget that sale to Assets:Broker:IRA in the same bea update transactions batch"
RETARGET = "Assets:Broker:Taxable=Assets:Broker:IRA"


def _bea(tmp_path: Path, *args: str, stdin: str | None = None) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        input=stdin,
        stdin=None if stdin is not None else subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _ledger(tmp_path: Path, content: str = CONTENT) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(content)
    return ledger


def _text(result: subprocess.CompletedProcess[str]) -> str:
    return " ".join((result.stdout + result.stderr).split())


def _error(result: subprocess.CompletedProcess[str]) -> dict[str, object]:
    # A refusal under --json: whole lines, where text output wraps a long path.
    return json.loads(result.stderr)["error"]  # type: ignore[no-any-return]


def _add(ledger: Path, *postings: str, date: str = "2025-04-01") -> tuple[int, str]:
    args = ["--file", str(ledger), "add", "transaction", "Sell", "--date", date]
    for posting in postings:
        args += ["--posting", posting]
    result = _bea(ledger.parent, *args)
    return result.returncode, _text(result)


@pytest.mark.parametrize(
    ("option", "booking"),
    [("", ""), ('option "booking_method" "FIFO"', ""), ("", ' "NONE"')],
    ids=["strict", "fifo", "none"],
)
def test_the_documented_sale_from_an_account_holding_none_names_the_holder_and_both_ways_on(
    tmp_path: Path, option: str, booking: str
) -> None:
    content = LEDGER.format(option=option, booking=booking)
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Broker:IRA -1 HOOL {} @ 130.00 USD", "Assets:Cash 130.00 USD", "Income:Gains")

    assert code == 1, text
    assert BARE in text
    assert f"{LEAD} {HELD} {SELL} {SHORT}" in text
    assert ledger.read_text() == content


@pytest.mark.parametrize(
    ("sale", "said"),
    [
        # No price: the short is costed at the proceeds per unit.
        (
            "Assets:Broker:IRA -1 HOOL {}",
            "state its cost and leave out Income:Gains, since opening a short books "
            "no gain: 'Assets:Broker:IRA -1 HOOL {130.00 USD}'.",
        ),
        # A total price stays a total, as a total cost.
        ("Assets:Broker:IRA -1 HOOL {} @@ 130.00 USD", "'Assets:Broker:IRA -1 HOOL {{130.00 USD}} @@ 130.00 USD'."),
        # Held nowhere: nothing to name but the short.
        (
            "Assets:Broker:IRA -1 GOOG {} @ 130.00 USD",
            'Assets:Broker:IRA holds no GOOG on 2025-04-01, so "-1 GOOG '
            '{}" has no lot to sell. No account holds GOOG at a cost in USD on 2025-04-01. To open a short',
        ),
    ],
    ids=["no-price", "total-price", "held-nowhere"],
)
def test_other_sale_forms_from_an_account_holding_none(tmp_path: Path, sale: str, said: str) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, sale, "Assets:Cash 130.00 USD", "Income:Gains")

    assert code == 1, text
    assert said in text
    assert ledger.read_text() == CONTENT


@pytest.mark.parametrize(
    "postings",
    [
        ("Assets:Broker:Taxable -1 HOOL {} @ 130.00 USD", "Assets:Cash 130.00 USD", "Income:Gains"),
        ("Assets:Broker:IRA -1 HOOL {130.00 USD} @ 130.00 USD", "Assets:Cash 130.00 USD"),
    ],
    ids=["sell-from-the-holder", "open-the-short"],
)
def test_either_way_on_writes(tmp_path: Path, postings: tuple[str, ...]) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, *postings)

    assert code == 0, text
    assert ledger.read_text() != CONTENT


def test_json_details_carry_the_advice(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    args = ["--json", "--file", str(ledger), "add", "transaction", "Sell", "--date", "2025-04-01"]
    sale = ["-p", "Assets:Broker:IRA -1 HOOL {} @ 130.00 USD", "-p", "Assets:Cash 130.00 USD", "-p", "Income:Gains"]

    result = _bea(tmp_path, *args, *sale)

    assert result.returncode == 1, result.stderr
    error = _error(result)
    assert error["category"] == "validation"
    assert error["details"] == [f"Proposed append (not written): {BARE}", f"{LEAD} {HELD} {SELL} {SHORT}"]


@pytest.mark.parametrize("partial", [False, True], ids=["all-or-nothing", "partial"])
def test_a_bulk_row_gets_the_advice(tmp_path: Path, partial: bool) -> None:
    ledger = _ledger(tmp_path)
    sale = [
        {"account": "Assets:Broker:IRA", "amount": "-1 HOOL {} @ 130.00 USD"},
        {"account": "Assets:Cash", "amount": "130.00 USD"},
        {"account": "Income:Gains"},
    ]
    deposit = [{"account": "Assets:Cash", "amount": "5.00 USD"}, {"account": "Equity:Opening"}]
    rows = [
        {"date": "2025-04-01", "narration": "Sell", "postings": sale},
        {"date": "2025-04-02", "narration": "Deposit", "postings": deposit},
    ]

    args = ["--file", str(ledger), "add", "transactions", "--from", "-", *(["--partial"] if partial else [])]
    result = _bea(tmp_path, *args, stdin=json.dumps(rows))
    text = _text(result)

    assert result.returncode == 1, text
    assert f"Row 1: Proposed append (not written): {BARE}" in text
    assert f"{LEAD} {HELD} {SELL} {SHORT}" in text
    written = ledger.read_text()
    assert ("Deposit" in written) is partial
    assert "Assets:Broker:IRA" not in written.split('2025-03-01 * "Sell"', 1)[1]


def test_an_update_that_moves_the_lot_names_the_sale_and_the_edit(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    args = ["--json", "--file", str(ledger), "update", "transaction", "--id", "buy-1", "--account", RETARGET]
    result = _bea(tmp_path, *args, "--apply")

    assert result.returncode == 1, result.stderr
    # Upstream's line, the sale's, stays first; the hint names the edit.
    assert _error(result)["details"] == [
        f"{ledger}:20: {BARE}",
        f'{TAKEN.format(ledger=ledger)}, which sells "-1 HOOL {{}}" from Assets:Broker:Taxable: with the transaction '
        f'rewritten at {ledger}:13 "Buy" dated 2025-01-02, Assets:Broker:Taxable holds no HOOL on 2025-03-01, so '
        f"that sale has no lot to sell. {MOVE}, one row each, or leave the rewritten transaction's leg in "
        "Assets:Broker:Taxable.",
    ]
    assert ledger.read_text() == CONTENT


def test_a_batch_row_names_it_and_the_batch_that_moves_both_writes(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    args = ["--json", "--file", str(ledger), "update", "transactions", "--from", "-", "--apply"]

    alone = _bea(tmp_path, *args, stdin=json.dumps([{"id": "buy-1", "account": RETARGET}]))

    assert alone.returncode == 1, alone.stderr
    details = _error(alone)["details"]
    assert details[:2] == ["Row 1: The change would leave the ledger invalid.", f"{ledger}:20: {BARE}"]
    assert details[2].startswith(TAKEN.format(ledger=ledger))
    assert MOVE in details[2]
    assert ledger.read_text() == CONTENT

    # The remedy: both rows in one batch.
    both = [{"id": "buy-1", "account": RETARGET}, {"id": "sell-1", "account": RETARGET}]
    moved = _bea(tmp_path, *args, stdin=json.dumps(both))

    assert moved.returncode == 0, moved.stderr
    assert "Assets:Broker:Taxable" not in ledger.read_text().split('"Start"', 1)[1]


def test_a_sale_added_ahead_that_takes_the_lot_is_named(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    args = ["--json", "--file", str(ledger), "add", "transaction", "Sell all", "--date", "2025-02-01"]
    sale = ["-p", "Assets:Broker:Taxable -2 HOOL {} @ 110.00 USD", "-p", "Assets:Cash 220.00 USD", "-p", "Income:Gains"]

    result = _bea(tmp_path, *args, *sale)

    assert result.returncode == 1, result.stderr
    assert _error(result)["details"] == [
        f"{ledger}:20: {BARE}",
        f'{TAKEN.format(ledger=ledger)}, which sells "-1 HOOL {{}}" from Assets:Broker:Taxable: with the proposed '
        'transaction "Sell all" dated 2025-02-01, Assets:Broker:Taxable holds no HOOL on 2025-03-01, so that sale '
        "has no lot to sell. Leave this change out, or change that sale to match.",
    ]
    assert ledger.read_text() == CONTENT


# Controls: refusals with another cause keep their wording.


def test_an_oversell_keeps_not_enough_lots(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, "Assets:Broker:Taxable -5 HOOL {} @ 130.00 USD", "Assets:Cash 650.00 USD", "Income:Gains")

    assert code == 1, text
    assert 'Not enough lots to reduce "-5 HOOL {}": 1 HOOL {100.00 USD, 2025-01-02}' in text
    assert "holds no" not in text
    assert ledger.read_text() == CONTENT


def test_a_purchase_cost_left_blank_beside_a_leg_with_no_amount_keeps_the_bare_line(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    code, text = _add(ledger, "Assets:Broker:IRA 2 HOOL {}", "Assets:Cash -200.00 USD", "Income:Gains")

    assert code == 1, text
    assert text.endswith(f"Proposed append (not written): {BARE}"), text
    assert ledger.read_text() == CONTENT


def test_a_sale_that_held_nothing_before_the_write_is_not_blamed_on_it(tmp_path: Path) -> None:
    content = CONTENT.replace("Assets:Broker:Taxable  -1 HOOL {}", "Assets:Broker:IRA  -1 HOOL {}")
    ledger = _ledger(tmp_path, content)

    args = ["--file", str(ledger), "update", "transaction", "--id", "buy-1", "--narration", "Bought"]
    result = _bea(tmp_path, *args, "--allow-errors")
    text = _text(result)

    assert result.returncode == 0, text
    assert text.endswith(f":20: {BARE}"), text
    assert "takes the lot" not in text
    assert ledger.read_text() == content

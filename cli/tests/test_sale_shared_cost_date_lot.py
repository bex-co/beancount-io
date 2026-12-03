"""A sale hint never names an unlabeled lot that a labeled lot's cost and date make ambiguous (w1/463).

A spec with no label matches every lot at its cost and date, labeled or not.
Beside an RSU vest labeled `"grant-b"`, an ESPP purchase on the same day at
the same price was named `{100 USD, 2026-01-03}`. That leg matches both lots,
so under STRICT booking the advice, followed, was refused "Ambiguous matches".
The hint now passes over such a lot: it names a lot its spec picks out alone,
the group whole, or the unlabeled lot only after the labeled ones are sold.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Broker
2026-01-01 open Assets:Cash USD
2026-01-01 open Income:Gains USD
2026-01-01 open Equity:Opening USD

2026-01-01 * "Fund"
  Assets:Cash  5000 USD
  Equity:Opening
{first}
2026-01-03 * "ESPP purchase"
  Assets:Broker  5 HOOL {{100 USD}}
  Assets:Cash  -500 USD

2026-01-03 * "RSU vest"
  Assets:Broker  4 HOOL {{100 USD, "grant-b"}}
  Assets:Cash  -400 USD
{later}"""
BUY = """
2026-01-{day:02d} * "Buy"
  Assets:Broker  {units} HOOL {{100 USD}}
  Assets:Cash  -{cost} USD
"""


def _content(first: int = 0, later: int = 0) -> str:
    return LEDGER.format(
        first=BUY.format(day=2, units=first, cost=first * 100) if first else "",
        later=BUY.format(day=4, units=later, cost=later * 100) if later else "",
    )


GRANT = 'HOOL {100 USD, 2026-01-03, "grant-b"} @ 130 USD'
GROUP = "HOOL {100 USD, 2026-01-03} @ 130 USD"
SPLIT = "reduce the lots oldest first, one priced leg each, since no single lot holds the units sold"
HIDDEN = (
    "reduce the lots oldest first, one priced leg each, since the lot that holds the units sold has no label and "
    "shares its cost and date with a labeled lot, so a leg naming it alone is ambiguous"
)


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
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
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _ledger(tmp_path: Path, content: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(content)
    return ledger


def _add(ledger: Path, *postings: str, json_output: bool = False) -> tuple[int, str]:
    args = ["--json"] if json_output else []
    args += ["--file", str(ledger), "add", "transaction", "Sell", "--date", "2026-03-01"]
    for posting in postings:
        args += ["--posting", posting]
    result = _bea(ledger.parent, *args)
    # A failure's JSON envelope goes to stderr.
    return result.returncode, result.stderr if json_output else " ".join((result.stdout + result.stderr).split())


def _legs(text: str) -> list[str]:
    # The sale legs the hint names, in order.
    hint = text.split("with a gains leg to balance: ", 1)[1]
    return re.findall(r"'(Assets:Broker [^']+)'", hint)


def _books(ledger: Path, legs: list[str], cash: int) -> None:
    # The advice, followed, writes and leaves the ledger clean.
    written, text = _add(ledger, *legs, f"Assets:Cash {cash} USD", "Income:Gains")
    assert written == 0, text
    check = _bea(ledger.parent, "--file", str(ledger), "check")
    assert check.returncode == 0, check.stdout + check.stderr


@pytest.mark.parametrize(
    ("first", "units", "legs"),
    [
        # The unlabeled lot of the same day is passed over for the labeled lot.
        (2, 3, [f"Assets:Broker -3 {GRANT}"]),
        # The split's second leg takes the labeled lot, not the ambiguous one.
        (10, 12, ["Assets:Broker -10 HOOL {100 USD, 2026-01-02} @ 130 USD", f"Assets:Broker -2 {GRANT}"]),
    ],
    ids=["one-lot", "split"],
)
@pytest.mark.parametrize(
    ("form", "code"),
    [
        # A price and no lot: the w1/437 refusal.
        ("Assets:Broker -{units} HOOL @ 130 USD", 2),
        # The `{}` form STRICT finds ambiguous: the w1/441 hint.
        ("Assets:Broker -{units} HOOL {{}} @ 130 USD", 1),
        # No cost and no price: the w1/398 hint on the filled-in gains leg.
        ("Assets:Broker -{units} HOOL", 1),
    ],
    ids=["price-no-lot", "empty-cost", "bare"],
)
def test_every_sale_hint_names_a_lot_its_spec_picks_out_alone(
    tmp_path: Path, form: str, code: int, first: int, units: int, legs: list[str]
) -> None:
    content = _content(first=first)
    ledger = _ledger(tmp_path, content)
    cash = units * 130

    refused, text = _add(ledger, form.format(units=units), f"Assets:Cash {cash} USD", "Income:Gains")

    assert refused == code, text
    assert _legs(text) == legs
    assert ledger.read_text() == content
    _books(ledger, legs, cash)


def test_the_json_answer_carries_the_same_leg(tmp_path: Path) -> None:
    content = _content(first=2)
    ledger = _ledger(tmp_path, content)

    code, out = _add(
        ledger, "Assets:Broker -3 HOOL {} @ 130 USD", "Assets:Cash 390 USD", "Income:Gains", json_output=True
    )

    assert code == 1, out
    details = json.loads(out)["error"]["details"]
    assert any(f"'Assets:Broker -3 {GRANT}' and 'Income:Gains' with no amount." in detail for detail in details)
    assert not any(f"-3 {GROUP}" in detail for detail in details)
    assert ledger.read_text() == content


@pytest.mark.parametrize(
    ("units", "remedy", "legs"),
    [
        # A sale of the whole group names its cost and date once, for both lots.
        (9, "reduce the lot and price it", [f"Assets:Broker -9 {GROUP}"]),
        # The group used up inside a split is still one leg.
        (
            13,
            SPLIT,
            [
                "Assets:Broker -2 HOOL {100 USD, 2026-01-02} @ 130 USD",
                f"Assets:Broker -9 {GROUP}",
                "Assets:Broker -2 HOOL {100 USD, 2026-01-04} @ 130 USD",
            ],
        ),
        # Part of the group: the labeled lot first, which leaves the unlabeled
        # lot the only one its spec matches.
        (
            10,
            SPLIT,
            [
                "Assets:Broker -2 HOOL {100 USD, 2026-01-02} @ 130 USD",
                f"Assets:Broker -4 {GRANT}",
                f"Assets:Broker -4 {GROUP}",
            ],
        ),
        # Only the unlabeled lot holds the sale, so the advice splits and says why.
        (
            5,
            HIDDEN,
            ["Assets:Broker -2 HOOL {100 USD, 2026-01-02} @ 130 USD", f"Assets:Broker -3 {GRANT}"],
        ),
    ],
    ids=["group-whole", "group-whole-in-split", "labeled-first", "hidden-lot"],
)
def test_a_shared_cost_and_date_is_named_whole_or_after_its_labeled_lots(
    tmp_path: Path, units: int, remedy: str, legs: list[str]
) -> None:
    content = _content(first=2, later=3)
    ledger = _ledger(tmp_path, content)
    cash = units * 130

    code, text = _add(ledger, f"Assets:Broker -{units} HOOL @ 130 USD", f"Assets:Cash {cash} USD", "Income:Gains")

    assert code == 2, text
    assert f"For a sale of shares held at cost, {remedy}, with a gains leg to balance: " in text
    assert _legs(text) == legs
    assert ledger.read_text() == content
    _books(ledger, legs, cash)


def test_a_sale_larger_than_the_holding_never_names_the_ambiguous_lot(tmp_path: Path) -> None:
    content = _content()
    ledger = _ledger(tmp_path, content)

    code, text = _add(ledger, "Assets:Broker -20 HOOL @ 130 USD", "Assets:Cash 2600 USD", "Income:Gains")

    assert code == 2, text
    assert _legs(text) == [f"Assets:Broker -20 {GRANT}"]
    assert ledger.read_text() == content

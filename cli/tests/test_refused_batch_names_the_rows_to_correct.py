"""A refused batch says which rows to correct, and which only fail because of them (w1/767).

A purchase with a typo was named by its row, but not once a later row of the
same batch sold what it buys: `Transaction does not balance: (-0.90 USD)`, no
row, no `rejected_rows`, and for a second typo a line of a file that was never
written. Whoever then "corrects" the sale, which is right, books something that
never happened, so the two are told apart.
"""

from __future__ import annotations

import json
import os
import random
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding, appending, updating

ROOT = Path(__file__).resolve().parents[1]
OPENS = "".join(
    f"2024-01-01 open {account}\n"
    for account in (
        "Assets:Broker",
        "Assets:Roth",
        "Assets:Old",
        "Assets:Bank",
        "Income:Salary",
        "Income:Gains",
        "Expenses:Food",
    )
)
NOT_WRITTEN = "Proposed append (not written): "
OFF = f"{NOT_WRITTEN}Transaction does not balance: (-0.90 USD)"
INVALID = "The change would leave the ledger invalid; nothing was written."
VALIDATE = " Pass --partial to append the rows that validate."
BROKEN = '2024-02-01 * "Old"\n  Expenses:Food  5.00 USD\n  Assets:Bank  -4.00 USD\n'
#: A sale of the ledger that leaves its lot open, and a dividend entered late that makes it ambiguous (w1/761).
OPEN_SALE = """\
2024-02-15 * "Buy"
  Assets:Broker  10 VTI {200.00 USD}
  Assets:Bank

2024-11-15 * "Sell"
  Assets:Broker  -10 VTI {} @ 280.00 USD
  Assets:Bank  2800.00 USD
  Income:Gains
"""

Row = dict[str, Any]


def _row(date: str, narration: str, *legs: str) -> Row:
    postings = []
    for leg in legs:
        account, _, amount = leg.partition(" ")
        postings.append({"account": account, **({"amount": amount} if amount else {})})
    return {"date": date, "narration": narration, "postings": postings}


def _buy(date: str = "2024-07-02", cash: str = "-91.20", account: str = "Assets:Broker", cost: str = "45.60") -> Row:
    return _row(date, "Buy fund", f"{account} 2 VFIFX {{{cost} USD}}", f"Assets:Bank {cash} USD")


def _sell(
    date: str = "2024-08-05",
    lot: str = "45.60 USD, 2024-07-02",
    account: str = "Assets:Broker",
    *,
    gain: str = "",
    cash: str = "92.00",
    what: str = "VFIFX",
) -> Row:
    leg = f"{account} -2 {what} {{{lot}}} @ 46.00 USD"
    return _row(date, "Sell fund", leg, f"Assets:Bank {cash} USD", f"Income:Gains {gain}".strip())


def _sell_one(date: str, lot: str = "45.60 USD, 2024-07-02") -> Row:
    leg = f"Assets:Broker -1 VFIFX {{{lot}}} @ 46.00 USD"
    return _row(date, "Sell fund", leg, "Assets:Bank 46.00 USD", "Income:Gains")


def _move(date: str, source: str, target: str, lot: str = "45.60 USD, 2024-07-02") -> Row:
    came = "45.60 USD, 2024-07-02"
    return _row(date, "Move fund", f"Assets:{source} -2 VFIFX {{{lot}}}", f"Assets:{target} 2 VFIFX {{{came}}}")


def _lunch(day: int = 3) -> Row:
    return _row(f"2024-07-{day:02d}", "Groceries", "Expenses:Food 40.00 USD", "Assets:Bank")


SALARY = _row("2024-07-01", "Salary", "Assets:Bank 3000.00 USD", "Income:Salary")
TYPO = _buy(cash="-92.10")
NO_COST = _row("2024-07-02", "Buy fund", "Assets:Broker 2 VFIFX", "Assets:Bank -91.20 USD")
LATE_DIVIDEND = _row("2024-03-20", "Dividend", "Assets:Broker 0.5 VTI {250.00 USD}", "Income:Salary -125.00 USD")


def _ledger(folder: Path, more: str = "", name: str = "main.bean") -> Path:
    ledger = folder / name
    ledger.write_text(OPENS + more)
    return ledger


def _refused(ledger: Path, rows: list[Row], **options: Any) -> tuple[str, list[str], dict[str, Any]]:
    """The message, details and result of a batch that must be refused, with nothing written."""
    before = ledger.read_bytes()
    with pytest.raises(protocol.LedgerError) as raised:
        adding.answer(ledger, "transactions", {"rows": rows}, **options)
    assert ledger.read_bytes() == before
    assert raised.value.exit_code == 1
    details = [line.replace(f"{ledger.parent}/", "") for line in raised.value.details]
    _no_line_past_the_end(ledger, details)
    return str(raised.value), details, dict(raised.value.result or {})


def _no_line_past_the_end(ledger: Path, details: list[str]) -> None:
    lines = len(ledger.read_text().splitlines())
    assert all(int(line) <= lines for line in re.findall(r"main\.bean:(\d+)", " ".join(details))), details
    assert not any("more line" in detail for detail in details), details


def _partial(ledger: Path, rows: list[Row], **options: Any) -> tuple[list[str], dict[str, Any]]:
    """The details and result of the same batch with `--partial`, which has to refuse some of it."""
    with pytest.raises(protocol.LedgerError) as raised:
        adding.answer(ledger, "transactions", {"rows": rows, "partial": True}, **options)
    return [line.replace(f"{ledger.parent}/", "") for line in raised.value.details], dict(raised.value.result or {})


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
        COLUMNS="400",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


# --------------------------------------------------------------------------- #
# the row to correct, and the rows that wait for it
# --------------------------------------------------------------------------- #


def test_a_typo_in_a_purchase_that_a_later_row_sells(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    (tmp_path / "rows.json").write_text(json.dumps([SALARY, TYPO, _lunch(), _sell()]))
    add = ("-f", "main.bean", "add", "transactions", "--from", "rows.json")

    text = _bea(tmp_path, *add)
    asked = _bea(tmp_path, "--json", *add)

    assert (text.returncode, asked.returncode) == (1, 1)
    named = f"Row 2: {OFF}"
    waits = "Row 4 fails only because of row 2. Correct row 2, and change row 4 only if it still fails then."
    assert text.stderr.index(named) < text.stderr.index(waits)
    error = json.loads(asked.stderr)["error"]
    assert error["message"] == INVALID + VALIDATE
    assert error["details"] == [named, waits]
    assert error["result"]["rejected_rows"] == [1]
    assert error["result"]["unwritten_rows"] == [0, 1, 2, 3]
    assert ledger.read_text() == OPENS


CASES: dict[str, tuple[list[Row], list[int], list[str]]] = {
    "a chain": (
        [TYPO, _move("2024-07-20", "Broker", "Roth"), _sell(account="Assets:Roth"), _lunch()],
        [0],
        ["Rows 2 and 3 fail only because of row 1."],
    ),
    "a transfer from the wrong lot": (
        [
            _buy(),
            _move("2024-07-20", "Broker", "Roth", lot="45.60 USD, 2024-07-03"),
            _sell(account="Assets:Roth"),
            _lunch(),
        ],
        [1],
        ["Row 3 fails only because of row 2."],
    ),
    "a mistyped account": (
        [_buy(account="Assets:Brokre"), _lunch(), _sell()],
        [0],
        ["Row 3 fails only because of row 1."],
    ),
    "a mistyped account and an open sale": (
        [_buy(account="Assets:Brokre"), _lunch(), _sell(lot="")],
        [0],
        ["Row 3 fails only because of row 1."],
    ),
    "a wrong cost": ([_buy(cost="46.50"), _lunch(), _sell()], [0], ["Row 3 fails only because of row 1."]),
    "a wrong cost and an open sale": (
        [_buy(cost="46.50"), _lunch(), _sell(lot="")],
        [0],
        ["Row 3 fails only because of row 1."],
    ),
    "a wrong cost and an open sale with its gain": (
        [_buy(cost="46.50"), _lunch(), _sell(lot="", gain="-0.80 USD")],
        [0],
        ["Row 3 fails only because of row 1."],
    ),
    "a purchase that forgot its cost": ([NO_COST, _lunch(), _sell()], [0], ["Row 3 fails only because of row 1."]),
    "a purchase that forgot its cost and an open sale": (
        [NO_COST, _lunch(), _sell(lot="")],
        [0],
        ["Row 3 fails only because of row 1."],
    ),
    "a purchase for two accounts that forgot its cost": (
        [
            _row("2024-07-02", "Buy", "Assets:Broker 1 VFIFX", "Assets:Roth 1 VFIFX", "Assets:Bank -91.20 USD"),
            _sell_one("2024-08-05"),
            _lunch(),
        ],
        [0],
        ["Row 2 fails only because of row 1."],
    ),
    "a purchase that forgot its cost and a chain": (
        [NO_COST, _move("2024-07-20", "Broker", "Roth"), _sell(account="Assets:Roth"), _lunch()],
        [0],
        ["Rows 2 and 3 fail only because of row 1."],
    ),
    "newest first": ([_sell(), _lunch(), TYPO], [2], ["Row 1 fails only because of row 3."]),
    "two equal typos": (
        [TYPO, _buy("2024-07-05", cash="-92.10"), _sell(), _lunch(), _sell("2024-08-06", "45.60 USD, 2024-07-05")],
        [0, 1],
        ["Row 3 fails only because of row 1.", "Row 5 fails only because of row 2."],
    ),
    "a sale of too many": (
        [
            _buy(),
            _row(
                "2024-08-01",
                "Sell fund",
                "Assets:Broker -2 VFIFX {} @ 46.00 USD",
                "Assets:Bank 46.00 USD",
                "Income:Gains -0.40 USD",
            ),
            _row(
                "2024-08-05", "Sell", "Assets:Broker -1 VFIFX {} @ 46.00 USD", "Assets:Bank 46.00 USD", "Income:Gains"
            ),
        ],
        [1],
        ["Row 3 may fail only because of row 2."],
    ),
    "a sale of too many out of a purchase with a typo": (
        [
            TYPO,
            _row(
                "2024-08-01",
                "Sell fund",
                "Assets:Broker -2 VFIFX {} @ 46.00 USD",
                "Assets:Bank 46.00 USD",
                "Income:Gains -0.40 USD",
            ),
            _row(
                "2024-08-05", "Sell", "Assets:Broker -1 VFIFX {} @ 46.00 USD", "Assets:Bank 46.00 USD", "Income:Gains"
            ),
        ],
        [0, 1],
        ["Row 3 may fail only because of row 2."],
    ),
    "a wrong cost and an open sale of half of it": (
        [
            _row("2024-07-02", "Buy", "Assets:Broker 4 VFIFX {46.50 USD}", "Assets:Bank -182.40 USD"),
            _lunch(),
            _sell(lot="", gain="-0.80 USD"),
        ],
        [0],
        ["Row 3 fails only because of row 1."],
    ),
    "a purchase of too few": (
        [_row("2024-07-02", "Buy", "Assets:Broker 1 VFIFX {45.60 USD}", "Assets:Bank -91.20 USD"), _sell()],
        [0],
        ["Row 2 may fail only because of row 1."],
    ),
    "a purchase of too few for two sales": (
        [
            _row("2024-07-02", "Buy", "Assets:Broker 1 VFIFX {45.60 USD}", "Assets:Bank -91.20 USD"),
            _sell_one("2024-08-05"),
            _sell_one("2024-08-06"),
        ],
        [0],
        ["Row 2 fails only because of row 1.", "Row 3 may fail only because of row 1."],
    ),
}


@pytest.mark.parametrize("case", CASES)
def test_rows_to_correct_are_told_apart_from_those_that_wait(tmp_path: Path, case: str) -> None:
    rows, at_fault, waits = CASES[case]
    ledger = _ledger(tmp_path)

    _, details, result = _refused(ledger, rows)

    assert result["rejected_rows"] == at_fault
    own, waiting = details[: len(at_fault)], details[len(at_fault) :]
    assert [line.partition(": Proposed append")[0] for line in own] == [f"Row {row + 1}" for row in at_fault]
    assert [line.partition(" Correct ")[0] for line in waiting] == waits
    # The same rows are not written with --partial, which keeps telling each of them.
    said, partial = _partial(ledger, rows)
    assert said == details
    assert partial["rejected_rows"] == sorted(partial["rejected_rows"])
    assert set(at_fault) < set(partial["rejected_rows"])


TOO_MANY = _row(
    "2024-08-05",
    "Sell fund",
    "Assets:Broker -3 VFIFX {45.60 USD, 2024-07-02} @ 46.00 USD",
    "Assets:Bank 138.00 USD",
    "Income:Gains",
)
WRONG_MOVE = _move("2024-07-20", "Broker", "Roth", lot="45.60 USD, 2023-07-02")
#: Batches in which each row that is refused has a mistake of its own, though another of them is near.
EACH_ITS_OWN: dict[str, tuple[list[Row], list[int]]] = {
    "a sale at another cost": ([TYPO, _sell(lot="47.00 USD, 2024-07-02")], [0, 1]),
    "a sale at another cost than the forgotten one": ([NO_COST, _sell(lot="46.50 USD, 2024-07-02")], [0, 1]),
    "an open sale of another fund than the one without its cost": ([NO_COST, _sell(lot="", what="VTI")], [0, 1]),
    "a sale that forgot its cost and another": (
        [_row("2024-07-02", "Sell", "Assets:Broker -2 VFIFX", "Assets:Bank 91.20 USD"), _sell()],
        [0, 1],
    ),
    "a sale of too many of a purchase that leaves its cost open": (
        [_row("2024-07-02", "Buy", "Assets:Broker 2 VFIFX {}", "Assets:Bakn -91.20 USD"), TOO_MANY],
        [0, 1],
    ),
    "a sale of another fund": ([TYPO, _sell(what="VTI")], [0, 1]),
    "a sale before the purchase": ([_sell("2024-07-01", "45.60 USD"), TYPO], [0, 1]),
    "an open sale for the wrong total": ([TYPO, _sell(lot="", cash="93.00", gain="-0.80 USD")], [0, 1]),
    "a transfer that changes the cost": (
        [
            TYPO,
            _row(
                "2024-07-20",
                "Move",
                "Assets:Broker -2 VFIFX {45.60 USD, 2024-07-02}",
                "Assets:Roth 2 VFIFX {46.60 USD, 2024-07-02}",
            ),
        ],
        [0, 1],
    ),
    "the same wrong lot twice": (
        [_buy(), _sell(lot="45.60 USD, 2024-06-02"), _sell("2024-08-06", "45.60 USD, 2024-06-02")],
        [1, 2],
    ),
    "a wrong day after a wrong transfer": ([_buy(), WRONG_MOVE, _sell(lot="2023-07-02", gain="-0.80 USD")], [1, 2]),
    "two open sales of two lots": (
        [
            _buy(),
            _buy("2024-07-03", cost="50.00", cash="-100.00"),
            _row(
                "2024-08-01", "Sell", "Assets:Broker -1 VFIFX {} @ 46.00 USD", "Assets:Bank 46.00 USD", "Income:Gains"
            ),
            _row(
                "2024-08-02", "Sell", "Assets:Broker -1 VFIFX {} @ 46.00 USD", "Assets:Bank 46.00 USD", "Income:Gains"
            ),
        ],
        [2, 3],
    ),
    "an open sale beside a typo in one of its lots": (
        [_buy("2024-07-01", cost="50.00", cash="-100.00"), TYPO, _sell(lot="")],
        [1, 2],
    ),
    "an open sale on another account": (
        [
            _buy(),
            WRONG_MOVE,
            _buy("2024-07-03", account="Assets:Old"),
            _buy("2024-07-04", account="Assets:Old", cost="50.00", cash="-100.00"),
            _sell(lot="", account="Assets:Old"),
        ],
        [1, 4],
    ),
    "a sale for the wrong cash after a wrong transfer": (
        [_buy(), WRONG_MOVE, _sell(cash="93.00", gain="-0.80 USD")],
        [1, 2],
    ),
    "three open sales for the wrong total": (
        [
            _row("2024-07-02", "Buy", "Assets:Broker 3 VFIFX {45.60 USD}", "Assets:Bank -136.80 USD"),
            *(
                _row(
                    f"2024-08-0{day}",
                    "Sell",
                    "Assets:Broker -1 VFIFX {} @ 46.00 USD",
                    "Assets:Bank 46.00 USD",
                    "Income:Gains 0.40 USD",
                )
                for day in (1, 2, 3)
            ),
        ],
        [1, 2, 3],
    ),
    "a sale of too many beside a wrong transfer of another lot": (
        [
            _buy(),
            _row("2024-07-20", "Move", *(f"Assets:{leg} VFIFX {{51.00 USD}}" for leg in ("Roth -2", "Broker 2"))),
            TOO_MANY,
        ],
        [1, 2],
    ),
    "a sale of too many beside a typo in another lot": (
        [_buy(), _buy("2024-07-03", cost="50.00", cash="-101.00"), TOO_MANY],
        [1, 2],
    ),
    "a sale of too many of a purchase with a typo": ([TYPO, TOO_MANY], [0, 1]),
    "a sale of too many of a purchase from a mistyped account": (
        [
            _row("2024-07-02", "Buy", "Assets:Broker 2 VFIFX {45.60 USD}", "Assets:Bakn -91.20 USD"),
            _row(
                "2024-08-05",
                "Sell",
                "Assets:Broker -3 VFIFX {2024-07-02} @ 46.00 USD",
                "Assets:Bank",
                "Income:Gains 1 USD",
            ),
        ],
        [0, 1],
    ),
    "a sale of too many beside a purchase of too few of another lot": (
        [_buy(), _row("2024-07-03", "Buy", "Assets:Broker 1 VFIFX {50.00 USD}", "Assets:Bank -100.00 USD"), TOO_MANY],
        [1, 2],
    ),
    "a sale of too many beside a purchase of too few on another account": (
        [_buy(), _row("2024-07-02", "Buy", "Assets:Roth 1 VFIFX {45.60 USD}", "Assets:Bank -91.20 USD"), TOO_MANY],
        [1, 2],
    ),
    "a purchase without its cost": (
        [_buy(), WRONG_MOVE, _row("2024-07-22", "Buy", "Assets:Broker 2 VFIFX {}", "Assets:Bank")],
        [1, 2],
    ),
}


@pytest.mark.parametrize("case", EACH_ITS_OWN)
def test_rows_with_their_own_mistakes_are_all_named(tmp_path: Path, case: str) -> None:
    rows, at_fault = EACH_ITS_OWN[case]

    _, details, result = _refused(_ledger(tmp_path), rows)

    assert result["rejected_rows"] == at_fault
    assert [line.partition(": Proposed append")[0] for line in details] == [f"Row {row + 1}" for row in at_fault]


def test_a_row_that_waits_validates_once_the_other_is_corrected(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    rows, (at_fault, *_), _ = CASES["a chain"]
    corrected = [_buy() if number == at_fault else row for number, row in enumerate(rows)]

    assert adding.answer(ledger, "transactions", {"rows": corrected})["written"] == 4
    assert managed_load.load_file(ledger)[1] == []


def test_a_row_with_its_own_mistake_is_named_beside_the_one_it_needs(tmp_path: Path) -> None:
    """Beancount says nothing of its account until the lot is there."""
    sale = _row(
        "2024-08-05",
        "Sell fund",
        "Assets:Broker -2 VFIFX {45.60 USD, 2024-07-04} @ 46.00 USD",
        "Assets:Bank 92.00 USD",
        "Income:Gains",
    )

    _, details, result = _refused(_ledger(tmp_path), [TYPO, _buy("2024-07-03"), sale])

    assert result["rejected_rows"] == [0, 2]
    assert details[0] == f"Row 1: {OFF}"
    assert details[1].startswith(f"Row 3: {NOT_WRITTEN}No position matches -2 VFIFX {{45.60 USD, 2024-07-04}}")


#: A sale whose lot never came goes short, and the purchase after it no longer books.
SHORT = _sell("2024-07-05", lot="", gain="-0.80 USD")


def test_a_purchase_behind_a_short_position_is_not_blamed(tmp_path: Path) -> None:
    rows = [
        _buy(account="Assets:Brokre"),
        SHORT,
        _buy("2024-07-08", cost="50.00", cash="-100.00"),
        _sell(lot="50.00 USD, 2024-07-08"),
    ]

    message, details, result = _refused(_ledger(tmp_path), rows)

    # Without the short position rows 3 and 4 book, so `--partial` writes more than the one row that no error names.
    assert message == f"{INVALID} Pass --partial to append the rows that validate."
    assert result["rejected_rows"] == [0]
    assert [line.partition(" Correct ")[0] for line in details[1:]] == ["Rows 2 and 4 fail only because of row 1."]


def test_a_mistake_behind_a_short_position_is_found(tmp_path: Path) -> None:
    rows = [
        _buy(account="Assets:Brokre"),
        SHORT,
        _buy("2024-07-08", cost="51.00", cash="-100.00"),
        _sell(lot="50.00 USD, 2024-07-08"),
    ]

    _, details, result = _refused(_ledger(tmp_path), rows)

    assert result["rejected_rows"] == [0, 2]
    assert details[1] == f"Row 3: {NOT_WRITTEN}Transaction does not balance: (2.00 USD)"
    assert [line.partition(" Correct ")[0] for line in details[2:]] == [
        "Row 2 fails only because of row 1.",
        "Row 4 fails only because of row 3.",
    ]


def test_a_mistyped_account_behind_a_short_position_is_found(tmp_path: Path) -> None:
    """The purchase did not book beside the short position, which hid it."""
    late = _row("2024-08-07", "Buy", "Assets:Roth 2 VFIFX {50.00 USD}", "Assets:Bakn -100.00 USD")

    _, details, result = _refused(_ledger(tmp_path), [_buy(), WRONG_MOVE, _sell(account="Assets:Roth"), late])

    assert result["rejected_rows"] == [1, 3]
    assert details[1].startswith(f"Row 4: {NOT_WRITTEN}Invalid reference to unknown account 'Assets:Bakn'")
    assert details[2].startswith("Row 3 fails only because of row 2.")


def test_a_wrong_lot_after_a_sale_with_a_typo_is_told_what_that_sale_leaves(tmp_path: Path) -> None:
    """The sale is right to take the units, so what it leaves is what there is once it is corrected."""
    rows = [_buy(), _sell("2024-08-01", gain="-0.80 USD", cash="93.00"), _sell(lot="45.99 USD")]

    _, details, result = _refused(_ledger(tmp_path), rows)

    assert result["rejected_rows"] == [1, 2]
    assert details[1].startswith(f"Row 3: {NOT_WRITTEN}Assets:Broker holds no VFIFX on 2024-08-05")


def test_a_wrong_lot_behind_a_short_position_is_told_what_is_held(tmp_path: Path) -> None:
    """Beside the short position nothing is held, but that is not what is wrong with the sale."""
    rows = [
        _buy(account="Assets:Brokre"),
        _sell(),
        _buy("2024-08-07", cost="50.00", cash="-100.00"),
        _sell("2024-08-20", lot="51.00 USD, 2024-08-07"),
    ]

    _, details, result = _refused(_ledger(tmp_path), rows)

    assert result["rejected_rows"] == [0, 3]
    assert details[1] == (
        f"Row 4: {NOT_WRITTEN}No position matches -2 VFIFX {{51.00 USD, 2024-08-07}} in Assets:Broker; "
        "it holds (2 VFIFX {50.00 USD, 2024-08-07})"
    )


def test_a_short_position_left_by_a_mistake_makes_later_rows_unsure(tmp_path: Path) -> None:
    """The second sale of what was never held goes short after the first, and hides whether the last one is right."""
    rows = [
        _sell("2024-07-20", "44.00 USD, 2024-07-02", "Assets:Roth"),
        _sell("2024-07-22", "47.00 USD, 2024-07-02", "Assets:Roth"),
        _buy("2024-07-24", account="Assets:Roth", cost="50.00", cash="-100.00"),
        _sell(lot="50.00 USD, 2024-07-24", account="Assets:Roth"),
    ]

    _, details, result = _refused(_ledger(tmp_path), rows)

    assert result["rejected_rows"] == [0, 1]
    assert [line.partition(" Correct ")[0] for line in details[2:]] == ["Row 4 may fail only because of row 2."]


def test_partial_does_not_tell_of_a_row_that_it_writes(tmp_path: Path) -> None:
    """The refused batch cannot say that the last sale is right; the row-by-row search can."""
    ledger = _ledger(tmp_path)
    rows = [
        TYPO,
        SHORT,
        _buy("2024-07-08", cost="50.00", cash="-100.00"),
        _sell(lot="50.00 USD, 2024-07-08"),
    ]

    _, refused, _ = _refused(ledger, rows)
    details, result = _partial(ledger, rows)

    assert [line.partition(" Correct ")[0] for line in refused[1:]] == [
        "Row 2 fails only because of row 1.",
        "Row 4 may fail only because of row 1.",
    ]
    assert details == refused[:2]
    assert (result["written_rows"], result["rejected_rows"]) == ([2, 3], [0, 1])


def test_a_mistake_that_only_shows_without_the_named_rows_may_be_a_consequence(tmp_path: Path) -> None:
    """The transfer names another cost than its lot has, on an account that a sale without its lot left short."""
    rows = [
        _buy(account="Assets:Brokre"),
        _sell("2024-07-05"),
        _buy("2024-07-08", account="Assets:Old", cost="50.00", cash="-100.00"),
        _row(
            "2024-07-20",
            "Move",
            "Assets:Old -2 VFIFX {51.00 USD, 2024-07-08}",
            "Assets:Broker 2 VFIFX {50.00 USD, 2024-07-08}",
        ),
    ]

    _, details, result = _refused(_ledger(tmp_path), rows)

    assert result["rejected_rows"] == [0]
    assert [line.partition(" Correct ")[0] for line in details[1:]] == [
        "Row 2 fails only because of row 1.",
        "Row 4 may fail only because of row 1.",
    ]


def test_an_open_sale_takes_another_lot_without_the_named_purchase(tmp_path: Path) -> None:
    """Under FIFO it books at the cost of the next lot then, and misses by what that is worth."""
    later = '2024-07-10 * "Buy"\n  Assets:Broker  2 VFIFX {50.00 USD}\n  Assets:Bank\n'
    ledger = _ledger(tmp_path, f'option "booking_method" "FIFO"\n{later}')

    _, details, result = _refused(ledger, [TYPO, _sell(lot="", gain="-0.80 USD")])

    assert result["rejected_rows"] == [0]
    assert details[1].startswith("Row 2 fails only because of row 1.")


def test_an_open_sale_waits_for_the_purchase_of_its_lot_alone(tmp_path: Path) -> None:
    """Another refused purchase of the same fund, on another account, has nothing to do with it."""
    ledger = _ledger(tmp_path, 'option "booking_method" "FIFO"\n')
    rows = [
        TYPO,
        _buy("2024-07-02", cash="-92.10", account="Assets:Roth"),
        _buy("2024-07-10", cost="50.00", cash="-100.00"),
        _sell(lot="", gain="-0.80 USD"),
    ]

    _, details, result = _refused(ledger, rows)

    assert result["rejected_rows"] == [0, 1]
    assert details[2].startswith("Row 4 fails only because of row 1.")


def test_an_open_sale_takes_the_lot_before_without_the_named_sale(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, 'option "booking_method" "FIFO"\n')
    dear = _buy("2024-07-03", cost="50.00", cash="-100.00")
    typo = _sell("2024-08-01", lot="", gain="-0.80 USD", cash="93.00")

    _, details, result = _refused(ledger, [_buy(), dear, typo, _sell(lot="", gain="8.00 USD")])

    assert result["rejected_rows"] == [2]
    assert details[1].startswith("Row 4 may fail only because of row 3.")


def test_an_open_sale_that_took_another_lot_than_the_mistyped_purchase_brings(tmp_path: Path) -> None:
    """It misses by the difference, which may be a mistake of its own."""
    ledger = _ledger(tmp_path, 'option "booking_method" "FIFO"\n')
    dear = _buy("2024-07-03", cost="50.00", cash="-100.00")

    _, details, result = _refused(ledger, [_buy(account="Assets:Brokre"), dear, _sell(lot="", gain="-0.80 USD")])

    assert result["rejected_rows"] == [0]
    assert details[1].startswith("Row 3 may fail only because of row 1.")


def test_an_open_sale_that_took_another_lot_than_a_purchase_without_its_cost(tmp_path: Path) -> None:
    held = '2024-06-01 * "Buy"\n  Assets:Broker  2 VFIFX {50.00 USD}\n  Assets:Bank\n'
    ledger = _ledger(tmp_path, held)

    _, details, result = _refused(ledger, [NO_COST, _sell(lot="", gain="-0.80 USD")])

    assert result["rejected_rows"] == [0]
    assert details[0].startswith(f"Row 1: {NOT_WRITTEN}Transaction does not balance: (-91.20 USD, 2 VFIFX)")
    assert details[1].startswith("Row 2 may fail only because of row 1.")


def test_an_open_sale_that_takes_the_lot_of_another_without_the_named_purchase(tmp_path: Path) -> None:
    """It still books, so only the sale it leaves too few for is refused, and that one is right."""
    ledger = _ledger(tmp_path, 'option "booking_method" "FIFO"\n')
    dear = _buy("2024-07-03", cost="50.00", cash="-100.00")

    later = _buy("2024-08-20", cash="-92.10")
    rows = [TYPO, dear, _sell(lot=""), _sell("2024-08-06", "50.00 USD, 2024-07-03"), later]

    _, details, result = _refused(ledger, rows)

    assert result["rejected_rows"] == [0, 4]
    assert [line.partition(" Correct ")[0] for line in details[2:]] == ["Row 4 fails only because of row 1."]


def test_a_row_does_not_wait_for_one_that_is_right(tmp_path: Path) -> None:
    """Without the wrong transfer the next one fails as well, but nothing is to correct there."""
    ledger = _ledger(tmp_path, 'option "booking_method" "FIFO"\n')
    dear = "50.00 USD, 2024-08-07"
    bought = _row("2024-07-02", "Buy", "Assets:Roth 4 VFIFX {45.60 USD}", "Assets:Bank -184.20 USD")
    rows = [
        bought,
        _move("2024-07-20", "Roht", "Broker"),
        _sell("2024-08-05"),
        _sell("2024-08-06", account="Assets:Roth"),
        _buy("2024-08-07", cost="50.00", cash="-100.00"),
        _row("2024-08-08", "Move", f"Assets:Broker -2 VFIFX {{{dear}}}", f"Assets:Roth 2 VFIFX {{{dear}}}"),
        _sell("2024-08-09", lot="", gain="8.00 USD", account="Assets:Roth"),
    ]

    _, details, result = _refused(ledger, rows)

    assert result["rejected_rows"] == [0, 1]
    assert sorted(line.partition(" Correct ")[0] for line in details[2:]) == [
        "Row 3 fails only because of row 2.",
        "Row 4 fails only because of row 1.",
        "Row 7 may fail only because of row 2.",
    ]
    bought["postings"][1]["amount"] = "-182.40 USD"
    rows[1] = _move("2024-07-20", "Roth", "Broker")
    assert adding.answer(ledger, "transactions", {"rows": rows})["written"] == 7


def test_a_sale_of_too_many_is_named_though_its_lot_came_with_a_row_that_waits(tmp_path: Path) -> None:
    """Every row before it is in the ledger when it is refused, so none of them is why."""
    ledger = _ledger(tmp_path)
    dear = "50.00 USD, 2024-08-07"
    moved = _move("2024-07-20", "Broker", "Roth")
    sold = _sell("2024-08-09", lot=dear, account="Assets:Old")
    rows = [
        _buy(),
        {**moved, "postings": [*moved["postings"], {"account": "Assets:Bank", "amount": "0.90 USD"}]},
        _sell("2024-08-01"),
        _sell("2024-08-05", account="Assets:Roth"),
        _buy("2024-08-07", cost="50.00", cash="-100.00", account="Assets:Roth"),
        _row("2024-08-08", "Move", f"Assets:Roth -2 VFIFX {{{dear}}}", f"Assets:Old 2 VFIFX {{{dear}}}"),
        {**sold, "postings": [{**sold["postings"][0], "amount": f"-3 VFIFX {{{dear}}}"}, *sold["postings"][1:]]},
    ]

    _, details, result = _refused(ledger, rows)

    assert result["rejected_rows"] == [1, 6]
    assert details[1].startswith(f'Row 7: {NOT_WRITTEN}Not enough lots to reduce "-3 VFIFX')


def test_a_doubt_goes_along_the_chain(tmp_path: Path) -> None:
    """What a sale of too many leaves too few for may be wrong itself, and with it the row that builds on that."""
    ledger = _ledger(tmp_path)
    half = "-1 VFIFX {45.60 USD, 2024-07-02}"
    sold = _row("2024-08-01", "Sell", "Assets:Broker -2 VFIFX {} @ 46.00 USD", "Assets:Bank 46.00 USD", "Income:Gains")
    sold["postings"][2]["amount"] = "-0.40 USD"
    rows = [
        _buy(),
        sold,
        _row("2024-08-02", "Move", f"Assets:Broker {half}", f"Assets:Roth {half[1:]}"),
        _row("2024-08-05", "Sell", f"Assets:Roth {half} @ 46.00 USD", "Assets:Bank 46.00 USD", "Income:Gains"),
    ]

    _, details, result = _refused(ledger, rows)

    assert result["rejected_rows"] == [1]
    assert [line.partition(" Correct ")[0] for line in details[1:]] == ["Rows 3 and 4 may fail only because of row 2."]
    sold["postings"][0]["amount"] = "-1 VFIFX {} @ 46.00 USD"
    assert adding.answer(ledger, "transactions", {"rows": rows})["written"] == 4


def test_a_mistyped_commodity(tmp_path: Path) -> None:
    """Where the account's open lists what it takes, the refusal names the commodity it does not know."""
    ledger = _ledger(tmp_path, "2024-01-01 open Assets:Fund VFIFX\n")
    bought = _row("2024-07-02", "Buy", "Assets:Fund 2 VFIX {45.60 USD}", "Assets:Bank -91.20 USD")

    _, details, result = _refused(ledger, [bought, _sell(account="Assets:Fund"), _lunch()])

    assert result["rejected_rows"] == [0]
    assert details[0].startswith(f"Row 1: {NOT_WRITTEN}Invalid currency VFIX for account 'Assets:Fund'")
    assert details[1].startswith("Row 2 fails only because of row 1.")


@pytest.mark.parametrize("day", ["2024-03-01", "2024-04-01"])
def test_an_old_sale_left_open_only_without_the_named_row(tmp_path: Path, day: str) -> None:
    """The late dividend is right: the old lot is gone once the sale of it is corrected."""
    old = OPEN_SALE.replace("-10 VTI {} @ 280.00 USD", "-0.5 VTI {} @ 280.00 USD").replace("2800.00", "140.00")
    ledger = _ledger(tmp_path, old)
    whole = _row(
        day,
        "Sell all",
        "Assets:Broker -10 VTI {200.00 USD, 2024-02-15} @ 240.00 USD",
        "Assets:Bank 2400.90 USD",
        "Income:Gains -400.00 USD",
    )

    _, details, result = _refused(ledger, [whole, LATE_DIVIDEND])

    assert result["rejected_rows"] == [0]
    assert details[1:] == [
        "Row 2 fails only because of row 1. Correct row 1, and change row 2 only if it still fails then."
    ]
    whole["postings"][1]["amount"] = "2400.00 USD"
    assert adding.answer(ledger, "transactions", {"rows": [whole, LATE_DIVIDEND]})["written"] == 2


def test_a_lot_chosen_among_what_another_row_left_may_fail_because_of_it(tmp_path: Path) -> None:
    """`{}` is ambiguous where the transfer before it did not take its lot away; it may be wrong as well."""
    ledger = _ledger(tmp_path)
    rows = [
        _buy(),
        _buy("2024-07-03", cost="50.00", cash="-100.00"),
        _move("2024-07-20", "Broker", "Roth", lot="45.60 USD, 2023-07-02"),
        _sell(lot=""),
        _sell("2024-08-06", account="Assets:Roth"),
    ]

    _, details, result = _refused(ledger, rows)

    assert result["rejected_rows"] == [2]
    assert sorted(details[1:]) == [
        "Row 4 may fail only because of row 3. Correct row 3, and change row 4 only if it still fails then.",
        "Row 5 fails only because of row 3. Correct row 3, and change row 5 only if it still fails then.",
    ]
    rows[2] = _move("2024-07-20", "Broker", "Roth")
    assert adding.answer(ledger, "transactions", {"rows": rows})["written"] == 5


def test_an_open_sale_after_one_from_a_mistyped_account(tmp_path: Path) -> None:
    rows = [_buy(), _buy("2024-07-03", cost="50.00", cash="-100.00"), _sell(account="Assets:Brokre")]

    _, details, result = _refused(_ledger(tmp_path), [*rows, _sell("2024-08-06", lot="")])

    assert result["rejected_rows"] == [2]
    assert details[1].startswith("Row 4 may fail only because of row 3.")


def test_a_long_chain_ends_with_other_rows(tmp_path: Path, loads: list[Path]) -> None:
    """Each link of it takes a load, so they are followed only so far."""
    accounts = ["Broker", "Old"] * 6
    moves = [
        _move(f"2024-07-{10 + number:02d}", source, target)
        for number, (source, target) in enumerate(zip(accounts, accounts[1:], strict=False))
    ]
    ledger = _ledger(tmp_path, OPEN_SALE.replace("VTI", "VFIFX").partition("\n2024-11-15")[0])

    _, details, result = _refused(ledger, [TYPO, *moves, _lunch()])

    assert result["rejected_rows"] == [0]
    assert details[-1] == "Other rows may fail for the same reason."
    assert len(loads) <= 6


# --------------------------------------------------------------------------- #
# what no row is to blame for
# --------------------------------------------------------------------------- #


def test_an_assertion_the_batch_breaks_keeps_its_text(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "2024-07-31 balance Assets:Bank 0.00 USD\n")

    message, details, result = _refused(ledger, [_lunch(), _lunch(4)])

    assert message == INVALID + VALIDATE
    assert details[0].startswith("main.bean:8: Balance failed for 'Assets:Bank'")
    assert not any("Row " in line for line in details)
    assert "rejected_rows" not in result


def test_an_assertion_broken_beside_a_typo_comes_after_the_row(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "2024-07-31 balance Assets:Bank -131.20 USD\n")

    message, details, result = _refused(ledger, [TYPO, _lunch(), _sell()])

    assert details[0] == f"Row 1: {OFF}"
    assert details[1].startswith("Row 3 fails only because of row 1.")
    assert details[2].startswith("main.bean:8: Balance failed for 'Assets:Bank'")
    assert result["rejected_rows"] == [0]
    assert message.startswith(INVALID)
    corrected = adding.answer(ledger, "transactions", {"rows": [_buy(), _lunch(), _sell()]})
    assert corrected["written"] == 3


def test_a_ledger_that_was_broken_before(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BROKEN)
    old = "main.bean:8: Transaction does not balance: (1.00 USD)"

    # Nothing can be written to it, with or without --partial, so that is not advised.
    message, details, result = _refused(ledger, [TYPO, _lunch(), _sell()])
    assert message == INVALID
    assert details[0] == f"Row 1: {OFF}"
    assert details[-1] == old
    assert result["rejected_rows"] == [0]
    assert _partial(ledger, [TYPO, _lunch(), _sell()])[1]["written"] == 0

    # Rows with nothing wrong are not blamed for it (w5/725).
    message, details, result = _refused(ledger, [_lunch(), _lunch(4)])
    assert (details, "rejected_rows" in result) == ([old], False)
    assert "--partial" not in message

    message, details, result = _refused(ledger, [TYPO, _lunch(), _sell()], allow_errors=True)
    assert message == f"The change would introduce 1 new ledger error(s); nothing was written.{VALIDATE}"
    assert details[0] == f"Row 1: {OFF}"
    assert details[1].startswith("Row 3 fails only because of row 1.")
    assert _partial(ledger, [TYPO, _lunch(), _sell()], allow_errors=True)[1]["written_rows"] == [1]


def _one_at_a_time(folder: Path) -> Path:
    """A ledger with a plugin that stops at the first row it refuses, and so names the next only without it."""
    (folder / "one_big_row_at_a_time_767.py").write_text(
        "from collections import namedtuple\n"
        "from beancount.core.data import Transaction\n"
        '__plugins__ = ("check",)\n'
        'Big = namedtuple("Big", "source message entry")\n'
        "def check(entries, options):\n"
        "    for entry in entries:\n"
        "        if isinstance(entry, Transaction) and any(leg.units.number > 500 for leg in entry.postings):\n"
        '            return entries, [Big(entry.meta, f"{entry.narration} needs a receipt", entry)]\n'
        "    return entries, []\n"
    )
    ledger = folder / "main.bean"
    ledger.write_text(f'option "insert_pythonpath" "TRUE"\nplugin "one_big_row_at_a_time_767"\n{OPENS}')
    return ledger


REPORTS = "The ledger's plugin one_big_row_at_a_time_767 reports this error."
FRIDGE = _row("2024-07-04", "Fridge", "Expenses:Food 900.00 USD", "Assets:Old")
OVEN = _row("2024-07-05", "Oven", "Expenses:Food 800.00 USD", "Assets:Old")


def test_a_plugins_own_reason_is_kept(tmp_path: Path) -> None:
    _, details, result = _refused(_one_at_a_time(tmp_path), [FRIDGE, OVEN, TYPO, _sell()])

    assert result["rejected_rows"] == [0, 2]
    assert details[:2] == [f"Row 1: {NOT_WRITTEN}Fridge needs a receipt; {REPORTS}", f"Row 3: {OFF}"]
    assert sorted(details[2:]) == [
        f"Row 2 fails only without row 1: Oven needs a receipt; {REPORTS}",
        "Row 4 fails only because of row 3. Correct row 3, and change row 4 only if it still fails then.",
    ]


def test_a_trial_refused_before_its_other_errors_are_read_proves_nothing(tmp_path: Path) -> None:
    """Without the transfer, a sale comes ahead of its purchase in an included file, and no other row is judged."""
    held = '2024-06-01 * "Buy"\n  Assets:Roth  2 VFIFX {45.60 USD}\n  Assets:Bank\n'
    ledger = _ledger(tmp_path, held)
    ledger.write_text(f'include "bought.bean"\n{ledger.read_text()}')
    bought = '2024-07-02 * "Buy"\n  Assets:Broker  2 VFIFX {45.60 USD}\n  Assets:Bank\n'
    (tmp_path / "bought.bean").write_text("; a line\n" * 60 + bought)
    lot = "{45.60 USD, 2024-06-01}"
    moved = _row("2024-07-01", "Move", f"Assets:Roth -2 VFIFX {lot}", f"Assets:Broker 2 VFIFX {lot}")
    moved["postings"].append({"account": "Assets:Bank", "amount": "0.90 USD"})
    rows = [moved, _sell("2024-07-02", lot="45.60 USD"), _sell(lot="45.99 USD", account="Assets:Roth")]

    _, details, result = _refused(ledger, rows)

    assert result["rejected_rows"] == [0, 2]
    assert details[1].startswith(f"Row 3: {NOT_WRITTEN}Assets:Roth holds no VFIFX")
    assert details[2].startswith("Row 2 fails only without row 1: The sale of VFIFX from Assets:Broker")


def test_a_batch_refused_before_its_other_errors_are_read(tmp_path: Path) -> None:
    """A sale ahead of its purchase in an included file is refused first, so what is said after it is not its doing."""
    ledger = _one_at_a_time(tmp_path)
    ledger.write_text(f'include "bought.bean"\n{ledger.read_text()}')
    bought = '2024-07-02 * "Buy"\n  Assets:Broker  2 VFIFX {45.60 USD}\n  Assets:Bank\n'
    (tmp_path / "bought.bean").write_text("; a line\n" * 60 + bought)

    _, details, result = _refused(ledger, [_sell("2024-07-02"), FRIDGE, OVEN])

    assert result["rejected_rows"] == [0, 1]
    assert details[0].startswith(f"Row 1: {NOT_WRITTEN}The sale of VFIFX from Assets:Broker on 2024-07-02 would book")
    assert details[-2:] == [
        f"Row 2: {NOT_WRITTEN}Fridge needs a receipt; {REPORTS}",
        f"Row 3 fails only without row 2: Oven needs a receipt; {REPORTS}",
    ]


# --------------------------------------------------------------------------- #
# lines that belong under a row
# --------------------------------------------------------------------------- #


def test_an_old_sale_left_open_stays_under_the_row_that_opens_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPEN_SALE)

    _, details, result = _refused(ledger, [LATE_DIVIDEND, TYPO, _sell(), _lunch()])

    assert result["rejected_rows"] == [0, 1]
    assert details[0].startswith('Row 1: main.bean:12: Ambiguous matches for "-10 VTI {}"')
    assert details[1:3] == [
        "In place of main.bean:13, write:",
        "  Assets:Broker  -10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD",
    ]
    assert details[3] == f"Row 2: {OFF}"
    assert details[4].startswith("Row 3 fails only because of row 2.")
    assert len(details) == 5


def test_two_rows_that_break_one_old_sale_are_both_to_correct(tmp_path: Path) -> None:
    """Together they leave it nothing to take, which is told of one of them; without that one, the other shows too."""
    ledger = _ledger(tmp_path, OPEN_SALE)
    half = _row(
        "2024-06-01",
        "Sold",
        "Assets:Broker -5 VTI {200.00 USD} @ 270.00 USD",
        "Assets:Bank 1350.00 USD",
        "Income:Gains",
    )

    _, details, result = _refused(ledger, [half, LATE_DIVIDEND, _lunch()])

    assert result["rejected_rows"] == [0, 1]
    assert [line.partition(": ")[0] for line in details if line.startswith("Row ")] == ["Row 1", "Row 2"]
    assert "This write takes the lot out from under the sale at main.bean:12" in details[0]
    assert "Row 2 of this batch adds 0.5 VTI" in " ".join(details)
    assert not any("only because of" in line for line in details)


def test_a_rounded_purchase_keeps_its_advice_once(tmp_path: Path) -> None:
    rounded = _row("2024-01-16", "Fund", "Assets:Roth 2.190 VFIFX {45.6567 USD}", "Assets:Bank -100.00 USD")
    sold = _row(
        "2024-06-03",
        "Sell",
        "Assets:Roth -2.190 VFIFX {45.6567 USD, 2024-01-16} @ 50.00 USD",
        "Assets:Bank 109.50 USD",
        "Income:Gains",
    )

    _, details, result = _refused(_ledger(tmp_path), [rounded, sold, _lunch()])

    assert result["rejected_rows"] == [0]
    assert [line.count("the rounding of the units") for line in details] == [1, 0]
    assert details[0].startswith(f"Row 1: {NOT_WRITTEN}Transaction does not balance")
    assert details[1].startswith("Row 2 fails only because of row 1.")


# --------------------------------------------------------------------------- #
# the count of valid rows, and what it costs
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    "rows",
    [[TYPO, _lunch(), _lunch(4)], [TYPO, _lunch()], [_buy(account="Assets:Brokre"), _lunch(), _sell(), _lunch(4)]],
    ids=["two", "one", "beside a row that waits"],
)
def test_the_number_of_valid_rows_is_what_partial_appends(tmp_path: Path, rows: list[Row]) -> None:
    ledger = _ledger(tmp_path)

    message, _, _ = _refused(ledger, rows)

    counted = re.search(r"Pass --partial to append the (\d+) valid rows?\.$", message)
    assert counted, message
    assert _partial(ledger, rows)[1]["written"] == int(counted[1])


def test_nothing_to_append_is_not_advised(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    message, details, _ = _refused(ledger, [TYPO, _sell()])

    assert message == INVALID
    assert len(details) == 2
    assert _partial(ledger, [TYPO, _sell()])[1]["written"] == 0


@pytest.fixture
def loads(monkeypatch: pytest.MonkeyPatch) -> list[Path]:
    seen: list[Path] = []
    real = managed_load.load_file

    def counting(path: Any, *args: Any, **kwargs: Any) -> Any:
        seen.append(Path(path))
        return real(path, *args, **kwargs)

    monkeypatch.setattr(managed_load, "load_file", counting)
    return seen


@pytest.mark.parametrize("sales", [1, 20])
def test_the_loads_do_not_grow_with_the_rows(tmp_path: Path, loads: list[Path], sales: int) -> None:
    """One names the row, one the rows that wait for it, one says that no more do (w5/123, w5/537)."""
    sold = [
        _row(
            f"2024-08-{number + 1:02d}",
            "Sell fund",
            "Assets:Broker -0.1 VFIFX {45.60 USD, 2024-07-02} @ 46.00 USD",
            "Assets:Bank 4.60 USD",
            "Income:Gains",
        )
        for number in range(sales)
    ]
    rows = [TYPO, *(_lunch(day % 28 + 1) for day in range(30)), *sold]

    _, details, _ = _refused(_ledger(tmp_path), rows)

    assert len(details) == 2
    assert len(loads) == 3


def test_a_sale_of_what_a_refused_transfer_brings_costs_no_trial(tmp_path: Path, loads: list[Path]) -> None:
    """The transfer takes units as well, but it brings the very lot that the sale misses."""
    there = _move("2024-07-20", "Roth", "Brokre")
    back = _move("2024-07-22", "Broker", "Roth")

    _, details, result = _refused(_ledger(tmp_path), [_buy(account="Assets:Roth"), there, back, _lunch()])

    assert result["rejected_rows"] == [1]
    assert details[1].startswith("Row 3 fails only because of row 2.")
    assert len(loads) == 2


def test_rows_that_all_name_a_wrong_lot_cost_no_load_more(tmp_path: Path, loads: list[Path]) -> None:
    """None of them books, so none can take a lot from another."""
    ledger = _ledger(tmp_path, OPEN_SALE.replace("VTI", "VFIFX"))

    _, _, result = _refused(ledger, [_sell(f"2024-08-0{day}", "45.60 USD, 2024-07-02") for day in range(1, 6)])

    assert result["rejected_rows"] == [0, 1, 2, 3, 4]
    assert len(loads) == 1


def test_many_waiting_rows_are_counted_after_twenty(tmp_path: Path) -> None:
    sold = [
        _row(
            f"2024-08-{number + 1:02d}",
            "Sell fund",
            "Assets:Broker -0.05 VFIFX {45.60 USD, 2024-07-02} @ 46.00 USD",
            "Assets:Bank 2.30 USD",
            "Income:Gains",
        )
        for number in range(22)
    ]

    _, details, _ = _refused(_ledger(tmp_path), [TYPO, *sold[:20]])
    assert details[1].startswith("Rows 2, 3, 4,") and " 20 and 21 fail only because of row 1." in details[1]

    _, details, _ = _refused(_ledger(tmp_path), [TYPO, *sold])
    assert " 20, 21 and 2 more fail only because of row 1." in details[1]


# --------------------------------------------------------------------------- #
# the other commands that write several entries at once
# --------------------------------------------------------------------------- #


def test_import_calls_a_row_that_waits_invalid_and_says_why(tmp_path: Path, bea_config_dir: Path) -> None:
    ledger = _ledger(tmp_path, "2024-07-31 balance Assets:Bank 0.00 USD\n")
    before = ledger.read_bytes()
    lunch = _row("2024-07-01", "Groceries", "Assets:Bank -40.00 USD", "Expenses:Food 40.00 USD")
    entries = "\n".join(
        f'{row["date"]} * "{row["narration"]}"\n'
        + "".join(f"  {leg['account']}  {leg.get('amount', '')}\n" for leg in row["postings"])
        for row in [lunch, TYPO, _sell()]
    )
    (tmp_path / "importer_767.py").write_text(
        "from beancount.parser import parser\n"
        "class Broker:\n"
        '    name = "broker"\n'
        "    def identify(self, path):\n"
        "        return True\n"
        "    def account(self, path):\n"
        '        return "Assets:Bank"\n'
        "    def extract(self, path, existing):\n"
        "        return parser.parse_string(open(path).read())[0]\n"
        "CONFIG = [Broker()]\n"
    )
    (tmp_path / "statement.txt").write_text(entries)
    command = ("--json", "--file", "main.bean", "import", "statement.txt", "--config", "importer_767.py")

    preview = _bea(tmp_path, *command)
    applied = _bea(tmp_path, *command, "--apply")

    waits = "Row 3 fails only because of row 2. Correct row 2, and change row 3 only if it still fails then."
    assert preview.returncode == 0, preview.stderr
    data = json.loads(preview.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == ["new", "invalid", "invalid"]
    assert data["rows"][2]["reason"] == waits
    assert data["validation_errors"][0].startswith(
        "Row 2: Transaction does not balance: (-0.90 USD). The importer gives "
    )
    assert data["validation_errors"][1] == waits
    assert "Balance failed for 'Assets:Bank'" in data["validation_errors"][2]
    assert applied.returncode == 1
    assert json.loads(applied.stderr)["error"]["details"] == data["validation_errors"]
    assert ledger.read_bytes() == before


@pytest.mark.parametrize("broken_alike", [False, True])
def test_append_gives_no_line_of_the_text_it_did_not_write(tmp_path: Path, broken_alike: bool) -> None:
    nope = '2024-07-0{day} * "Lunch"\n  Expenses:Nope  1.00 USD\n  Assets:Bank\n'
    ledger = _ledger(tmp_path, nope.format(day=1) + nope.format(day=2) if broken_alike else "")
    before = ledger.read_bytes()

    with pytest.raises(protocol.LedgerError) as raised:
        appending.answer(ledger, "\n".join(nope.format(day=day) for day in (3, 4, 5)), into=None, allow_errors=False)

    (said,) = raised.value.details
    assert ledger.read_bytes() == before
    if broken_alike:
        # Lines of a file that exists are still given.
        assert said.startswith(f"{ledger}:8: Invalid reference to unknown account 'Expenses:Nope'")
        assert said.endswith(" Same problem on 1 more line: 11. Same problem in 3 more places of the proposed append.")
    else:
        assert said.startswith(f"{NOT_WRITTEN}Invalid reference to unknown account 'Expenses:Nope'")
        assert said.endswith(" Same problem in 2 more places of the proposed append.")


def test_bulk_update_still_names_each_row(tmp_path: Path) -> None:
    ledger = _ledger(
        tmp_path,
        "".join(
            f'2024-07-0{day} * "Lunch"\n  import-id: "id-{day}"\n  Expenses:Food  1.00 USD\n  Assets:Bank\n'
            for day in (1, 2, 3)
        ),
    )
    rows = [{"id": "id-1", "account": "Expenses:Nope"}, {"id": "id-3", "account": "Expenses:Nope"}]

    with pytest.raises(protocol.LedgerError) as raised:
        updating.answer(ledger, "transactions", {"rows": rows}, apply=True)

    assert (raised.value.result or {})["rejected_rows"] == [0, 1]
    assert [line.partition(":")[0] for line in raised.value.details][:2] == ["Row 1", "Row 2"]


# --------------------------------------------------------------------------- #
# generated batches
# --------------------------------------------------------------------------- #


def _batch(rng: random.Random) -> tuple[list[Row], dict[int, Row]]:
    """A valid batch of purchases that are moved and sold, and some of its purchases with a mistake."""
    rows, wrong = [], {}
    for number in range(rng.randint(2, 5)):
        units, cents, month = rng.randint(1, 20), rng.randint(500, 30000), rng.randint(2, 6)
        commodity, bought = f"FUND{number}", f"2024-{month:02d}-{rng.randint(1, 28):02d}"
        cost, total = f"{cents // 100}.{cents % 100:02d}", units * cents

        def buy(cash: int, account: str = "Assets:Broker", *, bought: str = bought, leg: str = "") -> Row:
            return _row(bought, "Buy", f"{account} {leg}", f"Assets:Bank -{cash // 100}.{cash % 100:02d} USD")

        leg = f"{units} {commodity} {{{cost} USD}}"
        at = len(rows)
        rows.append(buy(total, leg=leg))
        mistakes = [
            buy(total + rng.choice([-90, 90, 900]), leg=leg),
            buy(total, "Assets:Brokre", leg=leg),
            buy(total, leg=f"{units} {commodity} {{{cents // 100 + 1}.{cents % 100:02d} USD}}"),
        ]
        if rng.random() < 0.5 or number == 0:
            wrong[at] = rng.choice(mistakes)
        lot, held = f"{{{cost} USD, {bought}}}", "Assets:Broker"
        if rng.random() < 0.5:
            moved = f"{units} {commodity} {lot}"
            rows.append(_row(f"2024-07-{rng.randint(1, 28):02d}", "Move", f"{held} -{moved}", f"Assets:Roth {moved}"))
            held = "Assets:Roth"
        if rng.random() < 0.7:
            sold = f"{held} -{units} {commodity} {rng.choice([lot, '{}'])} @ {cost} USD"
            cash = f"Assets:Bank {total // 100}.{total % 100:02d} USD"
            rows.append(_row(f"2024-08-{rng.randint(1, 28):02d}", "Sell", sold, cash, "Income:Gains 0.00 USD"))
        if rng.random() < 0.3:
            rows.append(_lunch(rng.randint(1, 28)))
    order = list(range(len(rows)))
    if rng.random() < 0.3:
        rng.shuffle(order)
    return [rows[at] for at in order], {order.index(at): row for at, row in wrong.items()}


@pytest.mark.parametrize("seed", range(25))
def test_the_rows_named_are_those_with_a_mistake(tmp_path: Path, seed: int) -> None:
    rows, wrong = _batch(random.Random(seed))
    ledger = _ledger(tmp_path)

    message, details, result = _refused(ledger, [wrong.get(at, row) for at, row in enumerate(rows)])

    assert result["rejected_rows"] == sorted(wrong)
    named = [int(found[1]) - 1 for line in details if (found := re.match(r"Row (\d+): ", line))]
    assert named == sorted(wrong)
    # The rest needs no correction: with those rows right, all of it is written.
    assert adding.answer(ledger, "transactions", {"rows": rows})["written"] == len(rows)
    assert managed_load.load_file(ledger)[1] == []
    # A number of valid rows is the number that --partial writes.
    if counted := re.search(r"append the (\d+) valid", message):
        other = _ledger(tmp_path, name="other.bean")
        assert _partial(other, [wrong.get(at, row) for at, row in enumerate(rows)])[1]["written"] == int(counted[1])

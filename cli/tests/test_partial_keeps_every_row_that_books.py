"""`add transactions --partial` writes every row that can be booked, whichever way round the file is (w1/773).

A trial of the rows in input order refused a sale whose purchase came later in
the file, as it does in an export that lists the newest first, and told its
user to record that lot by hand, which booked the shares twice. The rows that
did load were written even where one took another lot because the purchase
before it was left out, and nothing said so.
"""

from __future__ import annotations

import datetime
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
from bea_engine.ledger import adding, commit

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
#: A lot of the ledger that a sale of the batch can take in place of the one it means.
HELD = '2024-02-01 * "Old"\n  Assets:Broker  5 VFIFX {40.00 USD}\n  Assets:Bank  -200.00 USD\n'

Row = dict[str, Any]


def _row(date: str, narration: str, *legs: str) -> Row:
    postings = []
    for leg in legs:
        account, _, amount = leg.partition(" ")
        postings.append({"account": account, **({"amount": amount} if amount else {})})
    return {"date": date, "narration": narration, "postings": postings}


def _buy(date: str = "2024-07-02", cash: str = "-91.20", account: str = "Assets:Broker", cost: str = "45.60") -> Row:
    return _row(date, "Buy fund", f"{account} 2 VFIFX {{{cost} USD}}", f"Assets:Bank {cash} USD")


def _sell(date: str = "2024-08-05", lot: str = "{45.60 USD, 2024-07-02}", account: str = "Assets:Broker") -> Row:
    return _row(date, "Sell fund", f"{account} -2 VFIFX {lot} @ 46.00 USD", "Assets:Bank 92.00 USD", "Income:Gains")


def _move(date: str, source: str, target: str, bought: str = "2024-07-02", cost: str = "45.60") -> Row:
    lot = f"VFIFX {{{cost} USD, {bought}}}"
    return _row(date, "Move fund", f"Assets:{source} -2 {lot}", f"Assets:{target} 2 {lot}")


def _lunch(day: int = 3) -> Row:
    return _row(f"2024-07-{day:02d}", "Groceries", "Expenses:Food 40.00 USD", "Assets:Bank -40.00 USD")


TYPO = _buy(cash="-92.10")
#: A sale whose lot never came goes short, and a purchase after it does not book.
SHORT = _row(
    "2024-07-06",
    "Sell fund",
    "Assets:Broker -2 VFIFX {} @ 46.00 USD",
    "Assets:Bank 92.00 USD",
    "Income:Gains -0.80 USD",
)
HOOL = _row("2024-07-01", "Buy HOOL", "Assets:Broker 3 HOOL {100.00 USD}", "Assets:Bank -300.00 USD")
HOOL_SOLD = _row(
    "2024-09-02",
    "Sell HOOL",
    "Assets:Broker -3 HOOL {100.00 USD, 2024-07-01} @ 110.00 USD",
    "Assets:Bank 330.00 USD",
    "Income:Gains",
)


def _ledger(folder: Path, more: str = "", method: str = "") -> Path:
    ledger = folder / "main.bean"
    ledger.write_text((f'option "booking_method" "{method}"\n' if method else "") + OPENS + more)
    return ledger


def _partial(ledger: Path, rows: list[Row]) -> tuple[list[str], dict[str, Any]]:
    """The details and result of a batch with `--partial`, which has to leave some of it out."""
    with pytest.raises(protocol.LedgerError) as raised:
        adding.answer(ledger, "transactions", {"rows": rows, "partial": True})
    assert raised.value.exit_code == 1
    result = dict(raised.value.result or {})
    assert result["written"] == len(result["written_rows"]) == len(rows) - len(result["rejected_rows"])
    assert sorted([*result["written_rows"], *result["rejected_rows"]]) == list(range(len(rows)))
    assert managed_load.load_file(ledger)[1] == []
    return [line.replace(f"{ledger.parent}/", "") for line in raised.value.details], result


def _booked(ledger: Path) -> list[tuple[Any, ...]]:
    """Each transaction of a ledger as Beancount books it, whatever their order in the file."""
    entries, errors, _ = managed_load.load_file(ledger)
    assert errors == []
    return sorted(
        (
            entry.date.isoformat(),
            entry.narration,
            *((leg.account, str(leg.units), str(leg.cost and leg.cost[:3])) for leg in entry.postings),
        )
        for entry in entries
        if hasattr(entry, "postings")
    )


def _lot_sold(ledger: Path, narration: str) -> str:
    """The cost of the lot that a sale took."""
    (sale,) = [entry for entry in managed_load.load_file(ledger)[0] if getattr(entry, "narration", "") == narration]
    return str(sale.postings[0].cost.number)


@pytest.fixture
def loads(monkeypatch: pytest.MonkeyPatch) -> list[int]:
    seen: list[int] = []
    real = commit.validate_append

    def counting(*args: Any, **kwargs: Any) -> Any:
        seen.append(1)
        return real(*args, **kwargs)

    monkeypatch.setattr(commit, "validate_append", counting)
    return seen


# --------------------------------------------------------------------------- #
# the order of the file
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize("newest_first", [True, False], ids=["newest-first", "oldest-first"])
def test_a_right_purchase_and_its_sale_are_written_beside_a_typo(tmp_path: Path, newest_first: bool) -> None:
    rows = [HOOL, TYPO, _sell(), HOOL_SOLD]
    bad, waits = (3, 2) if newest_first else (2, 3)
    ledger = _ledger(tmp_path)
    (tmp_path / "rows.json").write_text(json.dumps(rows[::-1] if newest_first else rows))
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
    before = ledger.read_bytes()

    def add(*options: str) -> subprocess.CompletedProcess[str]:
        ledger.write_bytes(before)
        command = [*options, "-f", "main.bean", "add", "transactions", "--from", "rows.json", "--partial"]
        return subprocess.run(
            [sys.executable, "-m", "cli.main", *command],
            env=env,
            cwd=tmp_path,
            capture_output=True,
            text=True,
            timeout=120,
            stdin=subprocess.DEVNULL,
        )

    text, asked = add(), add("--json")

    lines = [
        f"Row {bad}: {OFF}",
        f"Row {waits} fails only because of row {bad}. "
        f"Correct row {bad}, and change row {waits} only if it still fails then.",
    ]
    assert (text.returncode, asked.returncode) == (1, 1)
    assert [line.strip() for line in text.stderr.splitlines()] == [
        "Error: Added 2 of 4 transactions; 2 rows were rejected.",
        *lines,
    ]
    error = json.loads(asked.stderr)["error"]
    assert error["details"] == lines
    assert error["result"] == {"written": 2, "written_rows": [0, 3], "rejected_rows": sorted([bad - 1, waits - 1])}
    written = ["Buy HOOL", "Sell HOOL"]
    assert re.findall(r'\* "(.*)"', ledger.read_text()) == (written[::-1] if newest_first else written)


def test_a_transfer_in_between_goes_with_its_own_chain(tmp_path: Path) -> None:
    """Two chains of three, interleaved: the one that starts with a typo is left out whole, the other written whole."""
    good = [
        _buy("2024-07-03", cost="50.00", cash="-100.00"),
        _move("2024-07-20", "Broker", "Roth", "2024-07-03", "50.00"),
        _sell("2024-08-06", "{50.00 USD, 2024-07-03}", "Assets:Roth"),
    ]
    wrong = [TYPO, _move("2024-07-21", "Broker", "Roth"), _sell(account="Assets:Roth")]
    rows = [row for pair in zip(good, wrong, strict=True) for row in pair]
    for order in (list(range(6)), list(range(6))[::-1], [4, 1, 5, 0, 3, 2]):
        details, result = _partial(_ledger(tmp_path), [rows[at] for at in order])

        assert [order[at] for at in result["written_rows"]] == [at for at in order if at % 2 == 0]
        at_fault, waiting = order.index(1) + 1, sorted((order.index(3) + 1, order.index(5) + 1))
        assert details == [
            f"Row {at_fault}: {OFF}",
            f"Rows {waiting[0]} and {waiting[1]} fail only because of row {at_fault}. "
            f"Correct row {at_fault}, and change them only if they still fail then.",
        ]


def test_forty_sales_of_one_purchase_cost_two_loads(tmp_path: Path, loads: list[int]) -> None:
    """One round names the purchase, and the next all the sales that wait for it; a load for each took a minute."""
    first = _row("2024-07-02", "Buy", "Assets:Broker 40 VFIFX {45.60 USD}", "Assets:Bank -1824.90 USD")
    day = datetime.date(2024, 8, 1)
    sales = [
        _row(
            (day + datetime.timedelta(n)).isoformat(),
            "Sell",
            "Assets:Broker -1 VFIFX {45.60 USD, 2024-07-02} @ 46.00 USD",
            "Assets:Bank 46.00 USD",
            "Income:Gains",
        )
        for n in range(40)
    ]

    details, result = _partial(_ledger(tmp_path), [*sales, _lunch(), first])

    assert result["written_rows"] == [40]
    assert len(details) == 2
    assert details[1].startswith("Rows 1, 2, 3, ") and "fail only because of row 42" in details[1]
    assert len(loads) <= 4  # the batch, without its typo, without the sales, and the write itself


def test_a_purchase_behind_a_short_position_is_written(tmp_path: Path) -> None:
    late = [_buy("2024-07-08", cost="50.00", cash="-100.00"), _sell(lot="{50.00 USD, 2024-07-08}")]

    details, result = _partial(_ledger(tmp_path), [_buy(account="Assets:Brokre"), SHORT, *late])

    assert result["written_rows"] == [2, 3]
    assert details[0].startswith(f"Row 1: {NOT_WRITTEN}Invalid reference to unknown account 'Assets:Brokre'")
    assert details[1:] == [
        "Row 2 fails only because of row 1. Correct row 1, and change row 2 only if it still fails then."
    ]


def test_what_a_purchase_behind_a_short_position_gives_is_written_too(tmp_path: Path) -> None:
    """The transfer does not find its lot only as long as the short position is there."""
    chain = [
        _buy("2024-07-08", cost="50.00", cash="-100.00"),
        _move("2024-07-09", "Broker", "Roth", "2024-07-08", "50.00"),
        _sell(lot="{50.00 USD, 2024-07-08}", account="Assets:Roth"),
    ]

    details, result = _partial(_ledger(tmp_path), [*chain[::-1], SHORT, _buy(account="Assets:Brokre")])

    assert result["written_rows"] == [0, 1, 2]
    assert [line.partition(":")[0] for line in details[:1]] == ["Row 5"]
    assert details[1:] == [
        "Row 4 fails only because of row 5. Correct row 5, and change row 4 only if it still fails then."
    ]


# --------------------------------------------------------------------------- #
# another lot
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("method", "cost", "takes"),
    [
        ("FIFO", "39.00", "39.00"),
        ("LIFO", "45.60", "45.60"),
        ("HIFO", "45.60", "45.60"),
        ("FIFO", "45.60", "40.00"),
        ("LIFO", "39.00", "40.00"),
        ("HIFO", "39.00", "40.00"),
    ],
)
@pytest.mark.parametrize("mistake", ["cash", "account", "schema"])
def test_a_sale_that_would_take_another_lot_is_left_out(
    tmp_path: Path, method: str, cost: str, takes: str, mistake: str
) -> None:
    """Without the purchase that the booking method takes first, `{}` books the older lot at another cost in silence."""
    bought = "2024-01-15" if cost == "39.00" else "2024-07-02"
    cash = f"-{2 * float(cost):.2f}"
    right = _buy(bought, cash, cost=cost)
    wrong = {
        "cash": _buy(bought, f"-{2 * float(cost) - 1.2:.2f}", cost=cost),
        "account": _buy(bought, cash, "Assets:Brokre", cost),
        "schema": {**_buy(bought, cash, cost=cost), "narration": 7},
    }[mistake]
    sale = _sell(lot="{}")
    ledger = _ledger(tmp_path, HELD, method)

    details, result = _partial(ledger, [_lunch(), sale, wrong])

    if takes == "40.00":
        # The older lot goes first with the purchase there as well.
        assert result["written_rows"] == [0, 1]
        assert not any(line.startswith("Row 2") for line in details)
    else:
        assert result["written_rows"] == [0]
        assert details[-1] == (
            "Row 2 may take another lot without row 3, so it is left out too. Correct row 3, and send both again."
        )
    rest = [row for row, at in ((sale, 1), (right, 2)) if at in result["rejected_rows"]]
    assert adding.answer(ledger, "transactions", {"rows": rest})["written"] == len(rest)
    assert _lot_sold(ledger, "Sell fund") == takes


@pytest.mark.parametrize(
    "bought",
    [
        {**_buy(), "narration": 7},
        _row("2024-07-02", "Buy", "Assets:Broker 2 VFIFX {45.60 , USD}", "Assets:Bank -91.20 USD"),
    ],
    ids=["readable", "unreadable"],
)
@pytest.mark.parametrize("held", ["", HELD], ids=["none-held", "others-held"])
def test_a_wrong_sale_is_not_told_to_record_what_an_unread_row_buys(tmp_path: Path, bought: Row, held: str) -> None:
    """Row 3 names another day. Recorded as it says, its lot would be there twice once row 1 is corrected."""
    details, result = _partial(_ledger(tmp_path, held), [bought, _lunch(), _sell(lot="{45.60 USD, 2024-07-01}")])

    assert result["written_rows"] == [1]
    if held:
        lots = "it holds (5 VFIFX {40.00 USD, 2024-02-01})"
        missed = "No position matches -2 VFIFX {45.60 USD, 2024-07-01} in Assets:Broker"
        assert details[-1] == f"Row 3: {NOT_WRITTEN}{missed}; {lots}"
    else:
        assert details[-1] == (
            "Row 3 may fail only because of row 1. Correct row 1, and change row 3 only if it still fails then."
        )


def test_a_mistyped_sale_does_not_wait_for_a_row_that_cannot_be_read(tmp_path: Path) -> None:
    unreadable = _row("2024-07-02", "Buy", "Assets:Broker 2 VFIFX {45.60 , USD}", "Assets:Bank -91.20 USD")
    sale = _row(
        "2024-08-05",
        "Sell fund",
        "Assets:Broker -2 VFIFX {40.00 USD} @ 46.00 USD",
        "Assets:Bank 93.00 USD",
        "Income:Gains -12.00 USD",
    )

    details, result = _partial(_ledger(tmp_path, HELD), [unreadable, _lunch(), sale])

    assert result["written_rows"] == [1]
    assert details[-1] == f"Row 3: {NOT_WRITTEN}Transaction does not balance: (1.00 USD)"


def test_a_sale_behind_two_short_positions_waits_for_an_unreadable_purchase(tmp_path: Path) -> None:
    """The second short position shows only without the first, and then hides the purchase that row 4 needs."""
    unreadable = _row("2024-07-08", "Buy", "Assets:Broker 2 VFIFX {45.60 , USD}", "Assets:Bank -91.20 USD")
    rows = [SHORT, {**SHORT, "date": "2024-07-07"}, _lunch(), _sell(lot="{45.60 USD, 2024-07-08}"), unreadable]

    details, result = _partial(_ledger(tmp_path), rows)

    assert result["written_rows"] == [2]
    assert "record first" not in " ".join(line for line in details if line.startswith("Row 4"))
    assert details[-1] == (
        "Row 4 may fail only because of row 5. Correct row 5, and change row 4 only if it still fails then."
    )


def test_a_sale_is_not_told_to_choose_a_lot_that_an_unreadable_one_leaves(tmp_path: Path) -> None:
    """With the five shares of row 2 sold, `{}` has one lot to take."""
    sold = _row("2024-07-01", "Sell", "Assets:Broker -5 VFIFX {40.00 , USD}", "Assets:Bank 200.00 USD")

    details, result = _partial(_ledger(tmp_path, HELD), [_sell(lot="{}"), sold, _buy()])

    assert result["written_rows"] == [2]
    assert details[-1] == (
        "Row 1 may fail only because of row 2. Correct row 2, and change row 1 only if it still fails then."
    )


@pytest.mark.parametrize("gain", ["-0.80", "-4.00"], ids=["same-cost", "another-cost"])
def test_a_sale_that_a_short_position_hid_does_not_wait_for_an_unreadable_row(tmp_path: Path, gain: str) -> None:
    """It names its lot in full, so it takes no other once row 4 is corrected."""
    short = {**SHORT, "postings": [*SHORT["postings"][:2], {"account": "Income:Gains", "amount": f"{gain} USD"}]}
    unreadable = _row("2024-07-08", "Buy", "Assets:Broker 2 VFIFX {45.60 , USD}", "Assets:Bank -91.20 USD")
    rows = [short, _buy("2024-07-07"), _sell(lot="{45.60 USD, 2024-07-07}"), unreadable]

    assert _partial(_ledger(tmp_path, method="FIFO"), rows)[1]["written_rows"] == [1, 2]


def test_a_commodity_that_is_mistyped_twice_is_still_mistyped(tmp_path: Path) -> None:
    """Row 2 leaves two shares behind, which `{}` takes, though a row that cannot be read names the same commodity."""
    first = _row("2024-07-10", "Sell", "Assets:Broker -2 VFIXF {} @ 46.00 USD", "Assets:Bank 92.00 USD", "Income:Gains")
    second = _row("2024-07-11", "Sell", "Assets:Broker -1 VFIXF {40.00 , USD}", "Assets:Bank 40.00 USD")
    later = _row(
        "2024-07-20", "Sell on", "Assets:Broker -4 VFIFX {} @ 46.00 USD", "Assets:Bank 184.00 USD", "Income:Gains"
    )

    details, result = _partial(_ledger(tmp_path, HELD, "FIFO"), [later, first, second, _buy()])

    assert result["written_rows"] == [3]
    assert details[-1].startswith("Row 1 may take another lot without row 2, so it is left out too.")


@pytest.mark.parametrize(
    ("unreadable", "lot", "waits"),
    [
        ("Assets:Broker 2 VFIFX {45.60 , USD}", "{}", True),
        ("Assets:Broker -2 VFIFX {40.00 , USD}", "{}", True),
        ("Assets:Broker 2 VFIFX {45.60 , USD}", "{40.00 USD, 2024-02-01}", False),
        ("Assets:Roth 2 VFIFX {45.60 , USD}", "{}", False),
        ("Assets:Broker 2 HOOL {45.60 , USD}", "{}", False),
    ],
    ids=["purchase", "sale", "named-in-full", "another-account", "another-commodity"],
)
def test_a_sale_waits_for_an_unreadable_row_that_may_change_its_lot(
    tmp_path: Path, unreadable: str, lot: str, waits: bool
) -> None:
    rows = [_lunch(), _sell(lot=lot), _row("2024-07-02", "Fund", unreadable, "Assets:Bank")]

    details, result = _partial(_ledger(tmp_path, HELD, "FIFO"), rows)

    assert result["written_rows"] == ([0] if waits else [0, 1])
    assert details[-1].startswith("Row 2 may take another lot without row 3, so it is left out too.") == waits


@pytest.mark.parametrize(
    ("wrong", "spec"),
    [
        ("Assets:Borker -2 VFIFX {}", "{}"),
        ("Assets:Borker -2 VFIFX {40.00 USD}", "{40.00 USD}"),
        ("Assets:Broker -2 VFIXF {}", "{}"),
        ("Assets:Broker -2 VFIXF {40.00 USD}", "{40.00 USD}"),
        ("Assets:Broker -2 VFIFX {41.00 USD}", "{40.00 USD}"),
        ("Assets:Broker -2 VFIFX {2024-02-10}", "{2024-02-01}"),
        ("Assets:Broker -2 VFIFX {40.00 USD, 2024-02-10}", "{40.00 USD, 2024-02-01}"),
    ],
)
def test_a_sale_after_one_that_names_it_wrongly_is_left_out(tmp_path: Path, wrong: str, spec: str) -> None:
    """The first sale leaves two shares behind, which FIFO gives to the next one in place of the purchase's."""
    first = _row("2024-07-10", "Sell fund", f"{wrong} @ 46.00 USD", "Assets:Bank 92.00 USD", "Income:Gains")
    right = _sell("2024-07-10", spec)
    later = _row(
        "2024-07-20", "Sell on", "Assets:Broker -4 VFIFX {} @ 46.00 USD", "Assets:Bank 184.00 USD", "Income:Gains"
    )
    ledger = _ledger(tmp_path, HELD, "FIFO")

    details, result = _partial(ledger, [later, first, _buy()])

    assert result["written_rows"] == [2]
    assert details[0].startswith("Row 2: ")
    assert details[1:] == [
        "Row 1 may take another lot without row 2, so it is left out too. Correct row 2, and send both again."
    ]
    assert adding.answer(ledger, "transactions", {"rows": [later, right]})["written"] == 2
    assert [leg[1:] for line in _booked(ledger) if line[1] == "Sell on" for leg in line[2:4]] == [
        ("-3 VFIFX", "(Decimal('40.00'), 'USD', datetime.date(2024, 2, 1))"),
        ("-1 VFIFX", "(Decimal('45.60'), 'USD', datetime.date(2024, 7, 2))"),
    ]


def test_a_sale_waits_for_a_purchase_whose_total_makes_it_the_dearest(tmp_path: Path) -> None:
    """At the cost as typed the older lot goes first under HIFO, but not at the 45.00 USD a share that was paid."""
    rows = [_buy(cost="39.00", cash="-90.00"), _sell(lot="{}")]

    details, result = _partial(_ledger(tmp_path, HELD, "HIFO"), rows)

    assert result["written_rows"] == []
    assert details[1].startswith("Row 2 may take another lot without row 1, so it is left out too.")


def test_a_later_sale_is_written_where_the_one_before_it_is_left_out(tmp_path: Path) -> None:
    """Row 3 took the older lot whole, and does so again once row 2, which means the purchase of row 1, is gone."""
    later = _row(
        "2024-08-10", "Sell", "Assets:Broker -5 VFIFX {} @ 46.00 USD", "Assets:Bank 230.00 USD", "Income:Gains"
    )
    rows = [_buy("2024-01-15", "-77.00", cost="39.00"), _sell(lot="{}"), later, _buy()]
    ledger = _ledger(tmp_path, HELD, "FIFO")

    details, result = _partial(ledger, rows)

    assert result["written_rows"] == [2, 3]
    assert details[1:] == [
        "Row 2 may take another lot without row 1, so it is left out too. Correct row 1, and send both again."
    ]
    assert _lot_sold(ledger, "Sell") == "40.00"


def test_a_sale_waits_for_one_of_its_day_that_finds_too_few_units(tmp_path: Path) -> None:
    """Were five meant in row 2, they go first on that day, and `{}` takes the purchase."""
    any_lot = _row(
        "2024-07-10", "Sell", "Assets:Broker -2 VFIFX {} @ 46.00 USD", "Assets:Bank 92.00 USD", "Income:Gains"
    )
    many = _row(
        "2024-07-10",
        "Sell many",
        "Assets:Broker -6 VFIFX {40.00 USD, 2024-02-01} @ 46.00 USD",
        "Assets:Bank 276.00 USD",
        "Income:Gains",
    )

    details, result = _partial(_ledger(tmp_path, HELD, "FIFO"), [any_lot, many, _buy()])

    assert result["written_rows"] == [2]
    assert details[1:] == [
        "Row 1 may take another lot without row 2, so it is left out too. Correct row 2, and send both again."
    ]


def test_what_two_wrong_sales_take_together_is_counted(tmp_path: Path) -> None:
    """With both there the older lot is gone, so `{}` means the purchase. One did book beside it, and one did not."""
    paid = _row(
        "2024-07-09", "Sell some", "Assets:Broker -3 VFIFX {} @ 46.00 USD", "Assets:Bakn 138.00 USD", "Income:Gains"
    )
    dated = _sell("2024-07-10", "{40.00 USD, 2024-02-10}")
    ledger = _ledger(tmp_path, HELD, "FIFO")

    details, result = _partial(ledger, [_buy(), paid, dated, _sell(lot="{}")])

    assert result["written_rows"] == [0]
    assert details[-1] == (
        "Row 4 may take another lot without rows 2 and 3, so it is left out too. "
        "Correct rows 2 and 3, and send all of them again."
    )


def test_shares_sent_there_and_back_wait_for_their_purchase(tmp_path: Path) -> None:
    """Each account takes in on that day what it gives up, so Beancount's errors say nothing of the short it leaves."""
    day = "2024-08-05"
    trip = [_move(day, "Broker", "Roth"), _move(day, "Roth", "Broker"), _sell(day)]
    ledger = _ledger(tmp_path)

    details, result = _partial(
        ledger, [_lunch(), _buy(cash="-91.20", account="Assets:Broker") | {"narration": 7}, *trip]
    )

    assert result["written_rows"] == [0]
    assert "record first" not in " ".join(details)
    assert adding.answer(ledger, "transactions", {"rows": [_buy(), *trip]})["written"] == 4


@pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])
def test_a_sale_is_not_told_to_choose_a_lot_that_a_mistyped_one_leaves(tmp_path: Path, partial: bool) -> None:
    """`{}` is the one lot there is, once the sale before it is on the account that it means."""
    first = _row(
        "2024-07-01", "Sell old", "Assets:Borker -5 VFIFX {} @ 46.00 USD", "Assets:Bank 230.00 USD", "Income:Gains"
    )
    ledger = _ledger(tmp_path, HELD)
    rows = [_sell(lot="{}"), _buy(), first]

    if partial:
        details, result = _partial(ledger, rows)
        assert result["written_rows"] == [1]
    else:
        with pytest.raises(protocol.LedgerError) as raised:
            adding.answer(ledger, "transactions", {"rows": rows})
        details, result = raised.value.details, raised.value.result or {}
        assert result["rejected_rows"] == [2]
    assert details[0].startswith("Row 3: ")
    assert details[1:] == [
        "Row 1 may fail only because of row 3. Correct row 3, and change row 1 only if it still fails then."
    ]


@pytest.mark.parametrize(
    ("wrong", "sale"),
    [
        ("Assets:Borker -2 VFIFX {}", "Assets:Broker -3 VFIFX {}"),
        ("Assets:Broker -2 VFIFX {45.60 USD, 2023-07-02}", "Assets:Broker -5 VFIFX {}"),
        ("Assets:Borker -2 VFIFX {}", "Assets:Broker -5 VFIFX {40.00 USD, 2024-02-01}"),
    ],
    ids=["enough-left", "another-lot", "named-in-full"],
)
def test_a_sale_that_a_wrong_one_cannot_change_is_written(tmp_path: Path, wrong: str, sale: str) -> None:
    """The lot has units for both, or the wrong sale cannot mean it, or this one names it."""
    first = _row("2024-07-10", "Sell fund", f"{wrong} @ 46.00 USD", "Assets:Bank 92.00 USD", "Income:Gains")
    later = _row("2024-07-20", "Sell on", f"{sale} @ 46.00 USD", "Assets:Bank 100.00 USD", "Income:Gains")
    ledger = _ledger(tmp_path, HELD, "FIFO")

    details, result = _partial(ledger, [later, first, _buy()])

    assert result["written_rows"] == [0, 2]
    assert [line.partition(":")[0] for line in details] == ["Row 2"]
    assert _lot_sold(ledger, "Sell on") == "40.00"


@pytest.mark.parametrize(
    "bought",
    [_buy(account="Assets:Brokre"), _row("2024-07-02", "Buy", "Assets:Broker 2 VFIFX {45.60 , USD}", "Assets:Bank")],
    ids=["account", "unreadable"],
)
def test_a_right_row_that_missed_a_lot_beside_a_row_held_back_is_written(tmp_path: Path, bought: Row) -> None:
    """Under LIFO, `{}` means the purchase that is left out; beside its sale row 4 found one share too few."""
    rows = [
        bought,
        _sell("2024-07-10", "{}"),
        _lunch(12),
        _row(
            "2024-08-01",
            "Sell old",
            "Assets:Broker -5 VFIFX {40.00 USD, 2024-02-01} @ 41.00 USD",
            "Assets:Bank 205.00 USD",
            "Income:Gains",
        ),
    ]

    details, result = _partial(_ledger(tmp_path, HELD, "LIFO"), rows)

    assert result["written_rows"] == [2, 3]
    assert not any(line.startswith(("Row 3", "Row 4")) for line in details)
    assert details[-1] == (
        "Row 2 may take another lot without row 1, so it is left out too. Correct row 1, and send both again."
    )


@pytest.mark.parametrize(
    ("bought", "waits"),
    [
        ({**_buy(), "date": "2024-07-32"}, True),
        (_row("2024-07-02", "Buy", "Assets:Broker 2 VFIFX {45.60 , USD}", "Assets:Bank -91.20 USD"), True),
        (_row("2024-07-02", "Buy", "Assets:Brokre 2 VFIFX {45.60 , USD}", "Assets:Bank -91.20 USD"), True),
        (_row("2024-07-02", "Buy", "Assets:Roth 2 VFIFX {45.60 , USD}", "Assets:Bank -91.20 USD"), False),
        (_row("2024-07-02", "Sell", "Assets:Broker -2 VFIFX {45.60 , USD}", "Assets:Bank 91.20 USD"), False),
    ],
    ids=["date", "amount", "amount-and-account", "another-account", "sale"],
)
def test_a_sale_for_a_price_alone_waits_for_the_purchase_at_a_cost(tmp_path: Path, bought: Row, waits: bool) -> None:
    """Without the purchase nothing is wrong with it, and it would be written as a sale of units without a cost."""
    ledger = _ledger(tmp_path)
    sale = _row("2024-08-05", "Sell", "Assets:Broker -2 VFIFX @ 46.00 USD", "Assets:Bank 92.00 USD")

    details, result = _partial(ledger, [sale, _lunch(), bought])

    assert result["written_rows"] == ([1] if waits else [0, 1])
    assert details[-1].startswith("Row 1 may take another lot without row 3, so it is left out too.") == waits


def test_a_sale_waits_for_a_purchase_of_its_day_that_is_listed_later(tmp_path: Path) -> None:
    """With its account mistyped, the purchase is not known to be the one that goes before the sale."""
    details, result = _partial(_ledger(tmp_path), [_sell("2024-07-02"), _lunch(), _buy(account="Assets:Brokre")])

    assert result["written_rows"] == [1]
    assert details[1:] == [
        "Row 1 fails only because of row 3. Correct row 3, and change row 1 only if it still fails then."
    ]


@pytest.mark.parametrize("way", ["newest", "oldest"])
def test_a_sale_of_a_row_that_the_schema_refuses_waits_for_it(tmp_path: Path, way: str) -> None:
    rows = [{**_buy(), "narration": 7}, _sell(), HOOL, HOOL_SOLD]
    order = [3, 2, 1, 0] if way == "newest" else [0, 1, 2, 3]

    details, result = _partial(_ledger(tmp_path), [rows[at] for at in order])

    bad, waits = order.index(0) + 1, order.index(1) + 1
    assert sorted(order[at] for at in result["written_rows"]) == [2, 3]
    assert details[-1] == (
        f"Row {waits} fails only because of row {bad}. "
        f"Correct row {bad}, and change row {waits} only if it still fails then."
    )
    assert "record first" not in " ".join(details)


@pytest.mark.parametrize(
    ("date", "leg", "fails"),
    [
        ("2024-13-02", {"amount": "2 VFIFX {45.60 USD}"}, "fails"),
        ("2024-07-02", {"amount": "2 VFIFX {45.60 , USD}"}, "may fail"),
        (
            "2024-07-02",
            {"units": {"number": "2", "currency": "VFIFX"}, "cost": {"number": "45,60", "currency": "USD"}},
            "may fail",
        ),
        ("2024-07-02", {"account": "Assets:Brokre", "amount": "2 VFIFX {45.60 , USD}"}, "may fail"),
        ("2024-13-02", {"amount": "2 VFIFX {45.60 , USD}"}, "may fail"),
        ("2024-07-03", {"amount": "2 VFIFX {45.60 , USD, 2024-07-02}"}, "may fail"),
    ],
    ids=["date", "amount", "cost", "amount-and-account", "amount-and-date", "amount-of-an-older-lot"],
)
@pytest.mark.parametrize("held", ["", HELD], ids=["none-held", "others-held"])
def test_a_sale_waits_for_a_purchase_that_cannot_be_read(
    tmp_path: Path, date: str, leg: Row, fails: str, held: str
) -> None:
    postings = [{"account": "Assets:Broker", **leg}, {"account": "Assets:Bank", "amount": "-91.20 USD"}]
    bought = {"date": date, "narration": "Buy fund", "postings": postings}

    details, result = _partial(_ledger(tmp_path, held), [_sell(), _lunch(), bought])

    assert result["written_rows"] == [1]
    assert details[-1] == (
        f"Row 1 {fails} only because of row 3. Correct row 3, and change row 1 only if it still fails then."
    )


@pytest.mark.parametrize(
    "leg",
    [
        {"account": "Assets:Broker", "amount": "-2 VFIFX {45.60 , USD}"},
        {
            "account": "Assets:Broker",
            "units": {"number": "-2", "currency": "VFIFX"},
            "cost": {"number": "45,60", "currency": "USD"},
        },
        {"account": "Assets:Roth", "amount": "2 VFIFX {45.60 , USD}"},
    ],
    ids=["sale", "sale-by-units", "another-account"],
)
def test_a_sale_does_not_wait_for_an_unreadable_row_that_brings_it_nothing(tmp_path: Path, leg: Row) -> None:
    other = {"date": "2024-07-02", "narration": "Other", "postings": [leg, {"account": "Assets:Bank"}]}

    details, result = _partial(_ledger(tmp_path, HELD), [_sell(lot="{2024-02-10}"), _lunch(), other])

    assert result["written_rows"] == [1]
    held = "it holds (5 VFIFX {40.00 USD, 2024-02-01})"
    assert details[-1] == f"Row 1: {NOT_WRITTEN}No position matches -2 VFIFX {{2024-02-10}} in Assets:Broker; {held}"


def test_a_row_that_misses_one_held_back_waits_as_well(tmp_path: Path) -> None:
    """The batch was refused for neither. Told that its account holds none of the fund, its user would record it."""
    unread = {**_row("2024-06-03", "Buy", "Assets:Broker 1 VFIFX {41.00 USD}", "Assets:Bank -41.00 USD"), "payee": 7}
    moved = _row("2024-07-01", "Move", "Assets:Broker -5 VFIFX {}", "Assets:Roth 5 VFIFX {40.00 USD, 2024-02-01}")
    sale = _sell("2024-08-05", "{40.00 USD, 2024-02-01}", "Assets:Roth")

    details, result = _partial(_ledger(tmp_path, HELD), [sale, _buy(), moved, unread])

    assert result["written_rows"] == [1]
    assert sorted(details[-2:]) == [
        "Row 1 fails only because of row 4. Correct row 4, and change row 1 only if it still fails then.",
        "Row 3 may take another lot without row 4, so it is left out too. Correct row 4, and send both again.",
    ]


@pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])
def test_a_typo_does_not_change_the_order_of_a_day(tmp_path: Path, loads: list[int], partial: bool) -> None:
    """The sale that names its lot goes first on that day, or `{}` takes one of the shares it needs."""
    named = _row(
        "2024-07-10",
        "Sell named",
        "Assets:Broker -2 VFIFX {45.60 USD, 2024-07-02} @ 46.00 USD",
        "Assets:Bank 92.00 USD",
        "Income:Gains",
    )
    rows = [
        _row("2024-07-12", "Groceries", "Expenses:Fodo 40.00 USD", "Assets:Bank -40.00 USD"),
        _row("2024-07-10", "Sell", "Assets:Broker -1 VFIFX {} @ 46.00 USD", "Assets:Bank 46.00 USD", "Income:Gains"),
        named,
        _buy(),
    ]
    ledger = _ledger(tmp_path, HELD, "LIFO")

    if partial:
        details, result = _partial(ledger, rows)
        assert result["written_rows"] == [1, 2, 3]
        assert _lot_sold(ledger, "Sell") == "40.00"
    else:
        with pytest.raises(protocol.LedgerError, match="append the 3 valid rows") as raised:
            adding.answer(ledger, "transactions", {"rows": rows})
        details, result = raised.value.details, raised.value.result or {}
    assert result["rejected_rows"] == [0]
    assert len(details) == 1
    assert len(loads) <= 7


@pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])
@pytest.mark.parametrize("name", ["Food", "Fodo"])
def test_the_order_of_a_day_is_the_one_with_the_fewest_mistakes(tmp_path: Path, partial: bool, name: str) -> None:
    """No order finds the lot that row 2 mistypes, but the sale of more than was held before that day has one."""
    rows = [
        _row("2024-07-15", "Groceries", f"Expenses:{name} 40.00 USD", "Assets:Bank -40.00 USD"),
        _sell("2024-07-14", "{45.60 USD, 2023-07-10}"),
        _row(
            "2024-07-10", "Sell all", "Assets:Broker -7 VFIFX {} @ 46.00 USD", "Assets:Bank 322.00 USD", "Income:Gains"
        ),
        _buy("2024-07-10"),
        _buy("2024-07-12"),
    ]
    ledger = _ledger(tmp_path, HELD, "FIFO")

    if partial:
        details, result = _partial(ledger, rows)
        assert result["written_rows"] == [*([0] if name == "Food" else []), 2, 3, 4]
    else:
        with pytest.raises(protocol.LedgerError) as raised:
            adding.answer(ledger, "transactions", {"rows": rows})
        details, result = raised.value.details, raised.value.result or {}
    assert result["rejected_rows"] == ([1] if name == "Food" else [0, 1])
    assert [line[:6] for line in details] == [f"Row {at + 1}:" for at in result["rejected_rows"]]


# --------------------------------------------------------------------------- #
# errors that name no row
# --------------------------------------------------------------------------- #


def test_an_assertion_that_the_batch_breaks_refuses_the_row_behind_it(tmp_path: Path) -> None:
    """Its sale waits for it; the purchase and the sale of another lot are not looked at for it."""
    ledger = _ledger(tmp_path, "2024-07-31 balance Assets:Broker 0 VFIFX\n")

    details, result = _partial(ledger, [HOOL_SOLD, _sell(), _lunch(), _buy(), HOOL])

    assert result["written_rows"] == [0, 2, 4]
    assert details[0].startswith("Row 4: main.bean:8: Balance failed for 'Assets:Broker'")
    assert details[1:] == [
        "Row 2 fails only because of row 4. Correct row 4, and change row 2 only if it still fails then."
    ]


def test_a_purchase_whose_sale_meets_another_assertion_is_kept(tmp_path: Path) -> None:
    """Up to the lunch, the ledger misses the sale after it, which is no fault of the purchase."""
    ledger = _ledger(tmp_path, "2024-09-01 balance Assets:Broker 0 VFIFX\n2024-09-01 balance Expenses:Food 0 USD\n")

    details, result = _partial(ledger, [_sell(), _lunch(), _buy()])

    assert result["written_rows"] == [0, 2]
    assert len(details) == 1
    assert details[0].startswith("Row 2: main.bean:9: Balance failed for 'Expenses:Food'")


def test_a_transfer_that_waits_for_the_row_searched_for_does_not_hide_it(tmp_path: Path) -> None:
    """The transfer moves no money, so it is there in every trial, and fails in those without its purchase."""
    ledger = _ledger(tmp_path, "2024-12-31 balance Assets:Bank 0 USD\n")
    paid = _row("2024-07-01", "Pay", "Assets:Bank 40.00 USD", "Income:Salary -40.00 USD")

    details, result = _partial(ledger, [_move("2024-07-06", "Broker", "Roth"), _buy("2024-07-02"), _lunch(1), paid])

    assert result["written_rows"] == [2, 3]
    assert details[0].startswith("Row 2: main.bean:8: Balance failed for 'Assets:Bank'")
    assert details[1:] == [
        "Row 1 fails only because of row 2. Correct row 2, and change row 1 only if it still fails then."
    ]


@pytest.mark.parametrize("case", ["units", "cash", "another account", "many"])
def test_what_a_wrong_row_is_off_by_explains_an_assertion(tmp_path: Path, case: str) -> None:
    """The assertion fails beside the wrong rows as well, which says nothing against the last row."""
    held = f"{HELD}2024-12-31 balance Assets:Broker 5 VFIFX\n"
    more, *rows = {
        "units": (
            held,
            _row("2024-07-02", "Buy fund", "Assets:Broker 3 VFIFX {45.60 USD}", "Assets:Bank -91.20 USD"),
            _sell(lot="{40.00 USD, 2024-02-01}"),
        ),
        "cash": (
            "2024-12-31 balance Assets:Bank 0 USD\n",
            _row("2024-07-02", "Groceries", "Expenses:Food 40.00 USD", "Assets:Bank -49.00 USD"),
            _row("2024-07-03", "Pay", "Assets:Bank 40.00 USD", "Income:Salary -40.00 USD"),
        ),
        "another account": (
            held,
            _sell(lot="{}", account="Assets:Borker"),
            _buy(account="Assets:Roht", cost="50.00", cash="-100.00"),
            _buy(),
        ),
        "many": (
            held,
            *(
                _row(
                    f"2024-08-{units:02d}",
                    "Sell some",
                    f"Assets:Broker -{units} VFIFX {{45.60 USD, 2023-07-02}} @ 46.00 USD",
                    f"Assets:Bank {46 * units}.00 USD",
                    "Income:Gains",
                )
                for units in range(1, 9)
            ),
            _row("2024-07-02", "Buy fund", "Assets:Broker 36 VFIFX {45.60 USD}", "Assets:Bank -1641.60 USD"),
        ),
    }[case]

    details, result = _partial(_ledger(tmp_path, more), rows)

    assert result["written_rows"] == []
    assert details[-1].startswith(f"Row {len(rows)} fails only without row")
    assert "Balance failed" in details[-1]


def test_a_row_that_breaks_an_assertion_beside_a_wrong_one_is_to_correct(tmp_path: Path) -> None:
    """The row with the typo counts for it too, but does not make up for this one."""
    typo = _row("2024-07-02", "Groceries", "Expenses:Food 40.00 USD", "Assets:Bank -49.00 USD")

    details, result = _partial(_ledger(tmp_path, "2024-12-31 balance Expenses:Food 0 USD\n"), [typo, _lunch(), HOOL])

    assert result["written_rows"] == [2]
    assert details[0].startswith(f"Row 1: {NOT_WRITTEN}Transaction does not balance")
    assert details[1].startswith("Row 2: main.bean:8: Balance failed for 'Expenses:Food'")


def test_an_assertion_that_misses_a_row_is_told_from_one_that_the_batch_breaks(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "2024-12-31 balance Assets:Broker 0 VFIFX\n2024-12-31 balance Expenses:Food 0 USD\n")

    details, result = _partial(ledger, [_sell(lot="{45.60 USD, 2023-07-02}"), _lunch(), HOOL, _buy()])

    assert result["written_rows"] == [2]
    assert details[1].startswith("Row 2: main.bean:9: Balance failed for 'Expenses:Food'")
    assert details[2].startswith("Row 4 fails only without row 1: main.bean:8: Balance failed for 'Assets:Broker'")


@pytest.mark.parametrize("mistake", ["Assets:Bakn", "lot"])
def test_an_assertion_that_misses_a_row_left_out_costs_no_more_than_it_counts(
    tmp_path: Path, loads: list[int], mistake: str
) -> None:
    """The second purchase waits for its sale, which has a typo; the first one is kept with its own."""
    ledger = _ledger(tmp_path, "2024-12-31 balance Assets:Broker 0 VFIFX\n")
    second = [_buy("2024-08-20"), _sell("2024-08-25", "{45.60 USD, 2024-08-20}")]
    if mistake == "lot":
        second[1] = _sell("2024-08-25", "{45.60 USD, 2023-08-20}")
    else:
        second[1]["postings"][1]["account"] = mistake
    two_hool = _row("2024-09-01", "Buy HOOL", "Assets:Broker 2 HOOL {99.00 USD}", "Assets:Bank -198.00 USD")
    uncounted = [HOOL, two_hool, _buy("2025-01-02")]
    rows = [*uncounted, *(_lunch(day) for day in range(4, 24)), _buy(), _sell(), *second]
    for order in (rows, rows[::-1]):
        ledger.write_text(f"{OPENS}2024-12-31 balance Assets:Broker 0 VFIFX\n")
        loads.clear()

        details, result = _partial(ledger, order)

        purchase, sale = order.index(second[0]), order.index(second[1])
        assert sorted(result["rejected_rows"]) == sorted([purchase, sale])
        assert details[0].startswith(f"Row {sale + 1}: ")
        assert details[1].startswith(
            f"Row {purchase + 1} fails only without row {sale + 1}: main.bean:8: Balance failed"
        )
        assert "(2 too much)" in details[1]
        assert len(loads) <= 6


@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest", "newest"])
def test_a_purchase_and_its_sale_after_the_one_that_misses_its_own_are_kept(
    tmp_path: Path, loads: list[int], newest_first: bool
) -> None:
    """Of three purchases of two shares, the assertion holds without the one that the sale with the typo names."""
    days = ("2024-08-31", "2024-12-31")
    ledger = _ledger(tmp_path, "".join(f"{day} balance Assets:Broker 0 VFIFX\n" for day in days))
    typo = _sell("2024-08-20", "{45.60 USD, 2024-07-12}")
    typo["postings"][1]["account"] = "Assets:Bakn"
    rows = [
        _buy("2024-07-10"),
        _buy("2024-07-12"),
        _buy("2024-07-14"),
        typo,
        _sell("2024-08-21", "{45.60 USD, 2024-07-10}"),
        _sell("2024-08-22", "{45.60 USD, 2024-07-14}"),
    ]
    order = rows[::-1] if newest_first else rows

    details, result = _partial(ledger, order)

    assert sorted(result["rejected_rows"]) == sorted([order.index(rows[1]), order.index(typo)])
    assert "fails only without row" in details[1]
    assert len(loads) <= 4


def test_an_assertion_on_an_account_counts_those_below_it(tmp_path: Path, loads: list[int]) -> None:
    ledger = _ledger(tmp_path, "2024-01-01 open Assets:Old:Fund\n2024-12-31 balance Assets:Old 0 VFIFX\n")
    typo = _sell(account="Assets:Old:Fund")
    typo["postings"][1]["account"] = "Assets:Bakn"

    details, result = _partial(ledger, [typo, *(_lunch(day) for day in range(4, 24)), _buy(account="Assets:Old:Fund")])

    assert result["rejected_rows"] == [0, 21]
    assert details[1].startswith("Row 22 fails only without row 1: main.bean:9: Balance failed")
    assert len(loads) <= 4


def test_a_ledger_that_waits_for_the_batch_takes_none_of_it(tmp_path: Path, loads: list[int]) -> None:
    """The bank's figure is entered already, and holds only with every row, so no trial of fewer rows can load."""
    ledger = _ledger(tmp_path, "2024-07-31 balance Assets:Bank -400.00 USD\n")
    before = ledger.read_bytes()
    rows = [*(_lunch(day) for day in range(1, 11)), {**_lunch(), "date": "2024-08-05"}]
    rows[3]["postings"][0]["account"] = "Expenses:Fodo"

    with pytest.raises(protocol.LedgerError) as raised:
        adding.answer(ledger, "transactions", {"rows": rows, "partial": True})

    assert ledger.read_bytes() == before
    assert (raised.value.result or {})["written"] == 0
    said = raised.value.details
    assert [line.partition(":")[0] for line in said] == [
        "Row 4",
        "Rows 1, 2, 3, 5, 6, 7, 8, 9, 10 and 11 fail only without row 4",
    ]
    assert len(loads) <= 5


def test_many_rows_that_a_plugin_refuses_unnamed_cost_no_more_than_one_load_each(
    tmp_path: Path, loads: list[int]
) -> None:
    """Halving finds one bad row in a few loads, and costs more than trying each where every other one is bad."""
    (tmp_path / "no_meals_out_773.py").write_text(
        "from collections import namedtuple\n"
        '__plugins__ = ("check",)\n'
        'Out = namedtuple("Out", "source message entry")\n'
        "def check(entries, options):\n"
        '    out = any(getattr(e, "narration", "") == "Meal out" for e in entries)\n'
        '    return entries, [Out({"filename": "<meals>", "lineno": 0}, "No meals out", None)] if out else []\n'
    )
    ledger = _ledger(tmp_path)
    ledger.write_text(f'option "insert_pythonpath" "TRUE"\nplugin "no_meals_out_773"\n{ledger.read_text()}')
    rows = [{**_lunch(day), "narration": name} for day in range(1, 31) for name in ("Groceries", "Meal out")]

    out = {**_buy("2024-08-01"), "narration": "Meal out"}
    details, result = _partial(ledger, [*rows, out, _sell(lot="{45.60 USD, 2024-08-01}")])

    assert result["written_rows"] == list(range(0, 60, 2))
    assert len(details) == 32
    assert details[-1] == (
        "Row 62 fails only because of row 61. Correct row 61, and change row 62 only if it still fails then."
    )
    assert len(loads) <= 93


def test_what_a_plugin_says_of_no_row_is_still_searched_for(tmp_path: Path) -> None:
    (tmp_path / "at_most_two_meals_773.py").write_text(
        "from collections import namedtuple\n"
        "from beancount.core.data import Transaction\n"
        '__plugins__ = ("check",)\n'
        'Many = namedtuple("Many", "source message entry")\n'
        "def check(entries, options):\n"
        '    meals = [e for e in entries if isinstance(e, Transaction) and e.narration == "Groceries"]\n'
        '    found = [Many({"filename": "<meals>", "lineno": 0}, "Too many meals", None)]\n'
        "    return entries, found if len(meals) > 2 else []\n"
    )
    ledger = _ledger(tmp_path)
    ledger.write_text(f'option "insert_pythonpath" "TRUE"\nplugin "at_most_two_meals_773"\n{ledger.read_text()}')
    rows = [HOOL_SOLD, _sell(), _lunch(9), _lunch(8), TYPO, _lunch(7), HOOL, _lunch(6)]

    details, result = _partial(ledger, rows)

    # The rows of a file that lists the newest first are taken by date as well.
    assert result["written_rows"] == [0, 5, 6, 7]
    assert {line.partition(":")[0] for line in details if "meals" in line} == {"Row 3", "Row 4"}


# --------------------------------------------------------------------------- #
# what is written, and what is sent afterwards
# --------------------------------------------------------------------------- #


def test_an_old_sale_is_mentioned_only_where_a_written_row_changes_it(tmp_path: Path) -> None:
    """A row left out changes no gain of the ledger, so nothing is said for it (w1/772)."""
    sold = '2024-09-15 * "Sell"\n  Assets:{} -1 VFIFX {{}} @ 50.00 USD\n  Assets:Bank  50.00 USD\n  Income:Gains\n'
    held = '2024-06-01 * "Held"\n  Assets:{}  5 VFIFX {{48.00 USD}}\n  Assets:Bank\n'
    more = "".join(text.format(account) for account in ("Broker", "Roth") for text in (held, sold))
    dated = ["{45.60 USD, 2024-01-10}", "{44.00 USD, 2024-01-11}"]

    def bought(lot: str, account: str, cash: str) -> Row:
        return _row("2024-07-02", "Transfer in", f"{account} 2 VFIFX {lot}", f"Assets:Bank {cash} USD")

    rows = [bought(dated[0], "Assets:Broker", "-92.10"), bought(dated[1], "Assets:Roth", "-88.00")]
    ledger = _ledger(tmp_path, more, "FIFO")

    with pytest.raises(protocol.LedgerError) as raised:
        adding.answer(ledger, "transactions", {"rows": rows, "partial": True})

    assert (raised.value.result or {})["written_rows"] == [1]
    said = " ".join(raised.value.ledger_errors)
    assert "Assets:Roth" in said and "Assets:Broker" not in said


def _batch(rng: random.Random) -> tuple[list[Row], dict[int, Row]]:
    """A valid batch of lots that are moved and sold, one commodity to several of them, and some rows with a mistake."""
    rows, wrong, held = [], {}, []
    day = datetime.date(2024, 3, 1)
    for number in range(rng.randint(5, 10)):
        day += datetime.timedelta(rng.randint(1, 9))
        date, kind = day.isoformat(), rng.choice(["buy", "sell", "sell", "move", "eat"])
        if kind == "buy" or not held:
            units, cost, account = rng.randint(1, 9), f"{rng.randint(10, 90)}.{rng.randint(10, 99)}", "Assets:Broker"
            total = round(units * float(cost), 2)
            leg = f"{account} {units} VFIFX {{{cost} USD}}"
            held.append((account, units, cost, date))
            row = _row(date, f"Buy {number}", leg, f"Assets:Bank -{total:.2f} USD")
            mistakes = [
                _row(date, f"Buy {number}", leg, f"Assets:Bank -{total + 9:.2f} USD"),
                _row(date, f"Buy {number}", leg.replace("Broker", "Brokre"), f"Assets:Bank -{total:.2f} USD"),
                {**row, "narration": 7},
            ]
        elif kind == "eat":
            row = _row(date, f"Eat {number}", "Expenses:Food 40.00 USD", "Assets:Bank -40.00 USD")
            mistakes = [_row(date, f"Eat {number}", "Expenses:Fodo 40.00 USD", "Assets:Bank -40.00 USD")]
        else:
            account, units, cost, bought = held.pop(rng.randrange(len(held)))
            lot = f"{units} VFIFX {{{cost} USD, {bought}}}"
            alone = not any(other[0] == account for other in held)
            alone = alone and kind == "sell" and rng.random() < 0.7  # a transfer names its lot in both postings
            taken = f"{account} -{units} VFIFX {{}}" if alone else f"{account} -{lot}"
            legs = ["Assets:Bank 10.00 USD", "Income:Gains"]
            if kind == "move":
                account = "Assets:Roth" if account == "Assets:Broker" else "Assets:Broker"
                legs = [f"{account} {lot}"]
                held.append((account, units, cost, bought))
            row = _row(date, f"{kind} {number}", taken if kind == "move" else f"{taken} @ 50.00 USD", *legs)
            mistakes = [_row(date, f"{kind} {number}", taken.replace("Assets:", "Assets:X"), *legs)]
        if rng.random() < 0.25:
            wrong[len(rows)] = rng.choice(mistakes)
        rows.append(row)
    wrong = wrong or {0: mistakes[0] if len(rows) == 1 else {**rows[0], "narration": 7}}
    return rows, wrong


@pytest.mark.parametrize("seed", range(20))
def test_the_rows_written_are_those_of_the_right_batch(tmp_path: Path, seed: int) -> None:
    """Whichever way round they come, and the rest, once corrected, completes it."""
    rng = random.Random(seed)
    rows, wrong = _batch(rng)
    method = ["STRICT", "FIFO", "LIFO", "HIFO"][seed % 4]
    ledger = _ledger(tmp_path, method=method)
    assert adding.answer(ledger, "transactions", {"rows": rows})["written"] == len(rows)
    right = _booked(ledger)
    kept = []
    for order in (list(range(len(rows))), list(range(len(rows)))[::-1], rng.sample(range(len(rows)), len(rows))):
        ledger = _ledger(tmp_path, method=method)

        details, result = _partial(ledger, [wrong.get(at, rows[at]) for at in order])

        out = [order[at] for at in result["rejected_rows"]]
        kept.append(sorted(order[at] for at in result["written_rows"]))
        assert wrong.keys() <= set(out)
        assert {
            order[int(found[1]) - 1] for line in details if (found := re.match(r"Row (\d+)[:,]", line))
        } == wrong.keys()
        assert "record first" not in " ".join(details)
        # Each row that was written books as it does in the right batch.
        assert [line for line in right if line in _booked(ledger)] == _booked(ledger)
        assert adding.answer(ledger, "transactions", {"rows": [rows[at] for at in sorted(out)]})["written"] == len(out)
        assert _booked(ledger) == right
    assert kept[0] == kept[1] == kept[2]

"""A row that keeps an entry of the ledger from booking is the one to correct, not the rows after it (w1/779).

A forgotten sale leaves an old one of two funds without its lot, and Beancount then drops that whole entry, with the
fund that nothing is wrong with. A later, right sale of that fund took another lot than there is, and the batch ended
in `KeyError`. An old entry that fails is put down to the rows that make it fail, and every other row is judged by the
ledger without them.
"""

from __future__ import annotations

import datetime
import json
import random
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding, appending
from tests.test_import_balance_pad_flips_debt_sign import _import
from tests.test_partial_keeps_every_row_that_books import Row, _partial, _row, loads
from tests.test_uncosted_sale_refused import _bea

__all__ = ["loads"]

OPENS = "".join(
    f"2024-01-01 open {account}\n"
    for account in ("Assets:Bank", "Assets:Roth", "Income:Gains", "Expenses:COGS", "Expenses:Food")
)
BOUGHT = """2024-01-10 * "Purchases"
  Assets:Broker   10 VXUS {60.00 USD}
  Assets:Broker   10 VTI {200.00 USD}
  Assets:Bank

2024-02-10 * "Buy VTI"
  Assets:Broker   20 VTI {210.00 USD}
  Assets:Bank

"""
REBALANCE = """2024-03-01 * "Rebalance"
  Assets:Broker   -8 VXUS {} @ 61.00 USD
  Assets:Broker  -10 VTI {} @ 220.00 USD
  Assets:Bank   2688.00 USD
  Income:Gains
"""
#: The same with nothing but the cost, as for goods, left to fill in.
USED = """2024-03-01 * "Rebalance"
  Assets:Broker   -8 VXUS {}
  Assets:Broker  -10 VTI {}
  Expenses:COGS
"""
#: What one fund paid for: another, at the price of that day.
SWITCH = """2024-03-01 * "Rebalance"
  Assets:Broker   -8 VXUS {} @ 61.00 USD
  Assets:Broker    5 BND {90.00 USD}
  Assets:Bank   38.00 USD
  Income:Gains
"""
#: The same as a conversion, at what the shares given up cost.
CONVERTED = """2024-03-01 * "Rebalance"
  Assets:Broker   -8 VXUS {}
  Assets:Broker    5 BND {}
"""


def _sale(date: str, title: str, units: int, fund: str, lot: str = "{}", gain: str = "") -> Row:
    legs = f"Assets:Broker -{units} {fund} {lot} @ 100.00 USD", f"Assets:Bank {units}00.00 USD"
    return _row(date, title, *legs, f"Income:Gains{gain}")


FORGOTTEN = _sale("2024-02-01", "Forgotten sale", 8, "VXUS")
NEXT = _sale("2024-04-01", "Next sale", 7, "VTI")
LUNCH = _row("2024-04-02", "Lunch", "Expenses:Food 9.00 USD", "Assets:Bank")
UNDONE = (
    'main.bean:16: Not enough lots to reduce "-8 VXUS {}": 2 VXUS {60.00 USD, 2024-01-10}; This write takes the lot '
    'out from under the sale at main.bean:16 "Rebalance" dated 2024-03-01, which sells "-8 VXUS {}" from '
    'Assets:Broker: with the proposed transaction "Forgotten sale" dated 2024-02-01, Assets:Broker no longer holds '
    "8 VXUS {60.00 USD, 2024-01-10} on 2024-03-01, so that sale has no such lot to sell. Leave this change out, or "
    "change that sale to match."
)
ONLY = "Row 2 fails only because of row 1. Correct row 1, and change row 2 only if it still fails then."
MAY = ONLY.replace("fails only", "may fail only", 1)
HELD = "Row 2 may take another lot without row 1, so it is left out too. Correct row 1, and send both again."


def _content(old: str = REBALANCE, method: str = "FIFO", bought: str = BOUGHT) -> str:
    return f'2024-01-01 open Assets:Broker "{method}"\n{OPENS}{bought}{old}'


#: Two lots of a fund, of which `NAMED` is the one that the old sale took.
NAMED = "{60.00 USD, 2024-01-10}"
MORE = BOUGHT + '2024-01-20 * "More"\n  Assets:Broker   20 VXUS {70.00 USD}\n  Assets:Bank\n\n'


def _rebalanced(lot: str = "{}", gain: str = "") -> str:
    return (
        f'2024-03-01 * "Rebalance"\n  Assets:Broker  -8 VXUS {lot} @ 61.00 USD\n  Assets:Bank  488.00 USD\n'
        f"  Income:Gains{gain}\n"
    )


def _ledger(folder: Path, content: str) -> Path:
    ledger = folder / "main.bean"
    ledger.write_text(content)
    return ledger


def _refused(ledger: Path, rows: list[Row]) -> tuple[str, list[str], list[int]]:
    """What a batch is refused with, and the rows it names to correct."""
    before = ledger.read_bytes()
    with pytest.raises(protocol.LedgerError) as raised:
        adding.answer(ledger, "transactions", {"rows": rows})
    assert ledger.read_bytes() == before
    said = [line.replace(f"{ledger.parent}/", "") for line in raised.value.details]
    return str(raised.value), said, (raised.value.result or {})["rejected_rows"]


def _legs(ledger: Path) -> dict[str, list[str]]:
    """The postings of each transaction by its title, in a ledger that loads."""
    entries, errors, _ = managed_load.load_file(ledger)
    assert errors == []
    return _titled(entries)


def _titled(entries: list[Any]) -> dict[str, list[str]]:
    return {
        entry.narration: sorted(
            f"{leg.account} {leg.units} {leg.cost and (leg.cost.number, str(leg.cost.date))}" for leg in entry.postings
        )
        for entry in entries
        if isinstance(entry, Transaction)
    }


def _alone(folder: Path, content: str, *rows: Row) -> dict[str, list[str]]:
    """How the ledger books with these rows and no others."""
    ledger = _ledger(folder, content)
    assert adding.answer(ledger, "transactions", {"rows": list(rows)})["written"] == len(rows)
    return _legs(ledger)


@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest", "newest"])
@pytest.mark.parametrize("old", [REBALANCE, USED], ids=["gain", "goods"])
@pytest.mark.parametrize("method", ["FIFO", "LIFO", "HIFO"])
def test_a_right_sale_is_written_and_the_row_that_undoes_the_old_one_named(
    tmp_path: Path, method: str, old: str, newest_first: bool
) -> None:
    # The lot that the method takes first is the one that the old sale used up, so the next sale takes the other.
    lots = {"FIFO": BOUGHT}.get(method, BOUGHT.replace("20 VTI", "10 VTI").replace("10 VTI {200", "20 VTI {200"))
    content = _content(old, method, lots)
    alone = _alone(tmp_path, content, NEXT)
    _, [said], _ = _refused(_ledger(tmp_path, content), [FORGOTTEN])
    rows, at = [FORGOTTEN, NEXT], 0
    if newest_first:
        rows, at = rows[::-1], 1
    ledger = _ledger(tmp_path, content)

    message, details, named = _refused(ledger, rows)
    told, result = _partial(ledger, rows)

    assert message.endswith("nothing was written. Pass --partial to append the 1 valid row.")
    assert details == told == [said.replace("Row 1", f"Row {at + 1}")]
    assert named == result["rejected_rows"] == [at]
    assert _legs(ledger) == alone
    lot = "(Decimal('210.00'), '2024-02-10')" if method == "FIFO" else "(Decimal('200.00'), '2024-01-10')"
    assert f"Assets:Broker -7 VTI {lot}" in alone["Next sale"]
    if old == REBALANCE:
        assert said == f"Row 1: {UNDONE}"


def test_the_command_names_the_row_in_text_and_in_json(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _content())
    before = ledger.read_text()
    (tmp_path / "rows.json").write_text(json.dumps([FORGOTTEN, NEXT]))
    command = ("--file", "main.bean", "add", "transactions", "--from", "rows.json")

    text, machine = _bea(tmp_path, *command), _bea(tmp_path, "--json", *command)
    assert ledger.read_text() == before
    partial = _bea(tmp_path, "--json", *command, "--partial")

    assert (text.returncode, machine.returncode, partial.returncode) == (1, 1, 1)
    error, written = (json.loads(run.stderr)["error"] for run in (machine, partial))
    said = " ".join(text.stderr.split())
    for shown in (said, " ".join(error["details"]), " ".join(written["details"])):
        assert "KeyError" not in shown and "Row 2" not in shown
        assert 'Row 1: main.bean:16: Not enough lots to reduce "-8 VXUS {}"' in shown.replace(f"{tmp_path}/", "")
    assert error["result"]["rejected_rows"] == written["result"]["rejected_rows"] == [0]
    assert written["result"]["written_rows"] == [1]
    assert "Assets:Broker -7 VTI (Decimal('210.00'), '2024-02-10')" in _legs(ledger)["Next sale"]


def _statement(*rows: Row) -> str:
    return "\n".join(
        f'{row["date"]} * "{row["narration"]}"\n'
        + "".join(f"  {leg['account']}  {leg.get('amount', '')}\n" for leg in row["postings"])
        for row in rows
    )


def test_an_import_calls_only_the_row_that_undoes_the_old_sale_invalid(tmp_path: Path, bea_config_dir: Path) -> None:
    typed = _sale("2024-04-01", "Typed gain", 7, "VTI", gain=" 770.00 USD")
    rows = _statement(FORGOTTEN, typed, _sale("2024-04-03", "Next sale", 7, "VTI"))

    preview = _import(tmp_path, _content(), rows, account="Assets:Broker")
    applied = _import(tmp_path, _content(), rows, "--apply", account="Assets:Broker")

    assert preview.exit_code == 0, preview.stderr
    data = json.loads(preview.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == ["invalid", "invalid", "new"]
    assert data["rows"][1]["reason"] == ONLY
    assert applied.exit_code == 1 and "KeyError" not in applied.stderr
    for said in (data["validation_errors"], json.loads(applied.stderr)["error"]["details"]):
        assert said[0].replace(f"{tmp_path}/", "").startswith("Row 1: main.bean:16: Not enough lots to reduce")
        assert said[1:] == [ONLY]


def test_entries_appended_as_text_give_the_same_reason(tmp_path: Path) -> None:
    """They are no rows, so they are written together or not at all."""
    ledger = _ledger(tmp_path, _content())
    with pytest.raises(protocol.LedgerError) as raised:
        appending.answer(ledger, _statement(FORGOTTEN, NEXT))
    assert [line.replace(f"{tmp_path}/", "") for line in raised.value.details] == UNDONE.split("; ", 1)


@pytest.mark.parametrize(
    ("old", "row", "more"),
    [
        (SWITCH, _sale("2024-04-01", "Next sale", 5, "BND"), [ONLY]),
        # Beside the old sale that failed, it takes the lot of 200.00 and is off by that.
        (REBALANCE, _sale("2024-04-01", "Next sale", 7, "VTI", gain=" 770.00 USD"), [ONLY]),
        # That there is no such lot is not among what the refusal of the batch gives.
        (SWITCH, _sale("2024-04-01", "Next sale", 3, "BND", "{90.00 USD, 2024-03-01}"), []),
        (
            SWITCH,
            _row(
                "2024-04-01",
                "Next sale",
                "Assets:Broker -5 BND {90.00 USD, 2024-03-01}",
                "Assets:Roth 5 BND {90.00 USD, 2024-03-01}",
            ),
            [],
        ),
    ],
    ids=["what-it-bought", "typed-gain", "named-lot", "transfer"],
)
def test_a_row_that_misses_only_what_the_old_entry_moves_is_written(
    tmp_path: Path, old: str, row: Row, more: list[str]
) -> None:
    """It was told to record a lot, or another gain, where nothing is wrong with it."""
    content = _content(old)
    alone = _alone(tmp_path, content, row)
    ledger = _ledger(tmp_path, content)

    _, details, named = _refused(ledger, [FORGOTTEN, row])
    told, result = _partial(ledger, [FORGOTTEN, row])

    assert named == result["rejected_rows"] == [0]
    assert details == [f"Row 1: {UNDONE}", *more]
    assert told == details[:1]
    assert _legs(ledger) == alone


@pytest.mark.parametrize(
    ("old", "row"),
    [
        # It sells the same fund, of which a corrected row 1 may take some first.
        (REBALANCE, _sale("2024-04-01", "Next sale", 2, "VXUS")),
        # The lot it sells costs what the shares given up for it did.
        (CONVERTED, _sale("2024-04-01", "Next sale", 5, "BND")),
    ],
    ids=["same-fund", "cost-of-a-conversion"],
)
def test_a_row_that_a_corrected_one_can_change_waits_for_it(tmp_path: Path, old: str, row: Row) -> None:
    more = BOUGHT + '2024-01-20 * "More"\n  Assets:Broker   9 VXUS {70.00 USD}\n  Assets:Bank\n\n'
    sold = _sale("2024-02-01", "Forgotten sale", 18, "VXUS")
    ledger = _ledger(tmp_path, _content(old, bought=more))

    _, details, named = _refused(ledger, [sold, row, LUNCH])
    told, result = _partial(ledger, [sold, row, LUNCH])

    assert named == [0]
    assert result["written_rows"] == [2]
    assert details == told
    assert details[0].startswith("Row 1: ") and details[1:] == [MAY]


def test_a_row_that_no_correction_changes_does_not_wait(tmp_path: Path) -> None:
    """Of a third row's two reasons to be left out, only the one of its own counts, and only for that row."""
    after = _sale("2024-04-03", "Another sale", 2, "VXUS")
    ledger = _ledger(tmp_path, _content())

    details, result = _partial(ledger, [NEXT, FORGOTTEN, after])

    assert (result["written_rows"], result["rejected_rows"]) == ([0], [1, 2])
    assert details == [f"Row 2: {UNDONE}", HELD.replace("Row 2", "Row 3").replace("row 1", "row 2")]


def test_a_row_that_undoes_an_old_entry_of_its_own_is_named_as_well(tmp_path: Path) -> None:
    """It was said to fail only because of row 1, before which it does the same."""
    later = (
        '2024-05-01 * "Later"\n  Assets:Broker  -15 VTI {} @ 230.00 USD\n  Assets:Bank\n  Income:Gains  -300.00 USD\n'
    )
    ledger = _ledger(tmp_path, _content(REBALANCE + later))
    rows = [FORGOTTEN, _sale("2024-04-01", "Next sale", 15, "VTI"), LUNCH]

    _, details, named = _refused(ledger, rows)
    told, result = _partial(ledger, rows)

    assert named == result["rejected_rows"] == [0, 1]
    assert details == told
    assert details[1].startswith('Row 2: main.bean:21: Not enough lots to reduce "-15 VTI {}": 5 VTI {210.00 USD')
    assert '"Next sale" dated 2024-04-01, Assets:Broker no longer holds 15 VTI' in details[1]


def test_rows_that_each_undo_an_old_sale_are_named_at_once(tmp_path: Path, loads: list[int]) -> None:
    """A statement sent twice: only the first of its sales was named, and `--partial` looked for each of the others."""
    funds = [f"F{letter}" for letter in "ABCDEF"]
    bought = "".join(
        f'2024-01-{day} * "Buy {fund}"\n  Assets:Broker  10 {fund} {{{day}.00 USD}}\n  Assets:Bank\n'
        for fund in funds
        for day in (10, 20)
    )
    old = "".join(
        f'2024-03-0{day} * "Old {fund} {day}"\n  Assets:Broker  -10 {fund} {{}}\n  Expenses:COGS\n'
        for fund in funds
        for day in (1, 2)
    )
    rows = [_sale(f"2024-02-{at + 10}", f"Again {fund}", 10, fund) for at, fund in enumerate(funds)]
    ledger = _ledger(tmp_path, _content(old, bought=bought))

    _, details, named = _refused(ledger, [*rows, LUNCH])
    asked = len(loads)
    told, result = _partial(ledger, [*rows, LUNCH])

    assert named == result["rejected_rows"] == [0, 1, 2, 3, 4, 5]
    assert details == told
    for at, (fund, line) in enumerate(zip(funds, told, strict=True)):
        assert line.startswith(f"Row {at + 1}: ")
        assert f'"Old {fund} 2" dated 2024-03-02' in line and f'"Again {fund}" dated' in line
    assert (asked, len(loads) - asked) == (2, 2)


@pytest.mark.parametrize(
    ("typo", "right", "said"),
    [("Brokre", "Broker", "Invalid reference to unknown account"), ("58,OO", "58.00", "")],
    ids=["account", "cost"],
)
def test_a_sale_waits_for_a_mistyped_purchase_that_can_make_up_for_it(
    tmp_path: Path, typo: str, right: str, said: str
) -> None:
    """The old sale books with both rows once the purchase does."""
    bought = _row("2024-01-05", "Buy VXUS", "Assets:Broker 8 VXUS {58.00 USD}".replace(right, typo), "Assets:Bank")
    ledger = _ledger(tmp_path, _content())

    details, result = _partial(ledger, [bought, FORGOTTEN, NEXT])

    assert result["written_rows"] == [2]
    assert details[0].startswith("Row 1") and said in details[0]
    assert [line for line in details if line.startswith("Row 2")] == [MAY]
    rows = json.loads(json.dumps([bought, FORGOTTEN, NEXT]).replace(typo, right))
    assert adding.answer(_ledger(tmp_path, _content()), "transactions", {"rows": rows})["written"] == 3


def test_a_sale_waits_for_a_purchase_whose_payment_is_mistyped(tmp_path: Path) -> None:
    """It undoes the old sale only where the shares that it would sell are left out."""
    bought = _row("2024-01-15", "Buy VXUS", "Assets:Broker 6 VXUS {58.00 USD}", "Assets:Bank -384.00 USD")
    ledger = _ledger(tmp_path, _content(_rebalanced(NAMED), "LIFO"))

    _, details, named = _refused(ledger, [bought, _sale("2024-02-01", "Forgotten sale", 3, "VXUS")])

    assert named == [0]
    assert details[0].startswith("Row 1: Proposed append (not written): Transaction does not balance: (-36.00 USD)")
    assert details[1:] == [ONLY]


@pytest.mark.parametrize(
    ("old", "bought"),
    [
        ("{}", ("2024-03-05", "Assets:Brokre 8 VXUS {58.00 USD}", "Assets:Bank")),
        ("{}", ("2024-01-05", "Assets:Broker 3 VXUS {58.00 USD}", "Assets:Bank -58.00 USD")),
        ("{60.00 USD}", ("2024-01-05", "Assets:Brokre 8 VTI {190.00 USD}", "Assets:Bank")),
    ],
    ids=["later", "booked", "another-fund"],
)
def test_a_sale_does_not_wait_for_a_mistyped_purchase_that_cannot(
    tmp_path: Path, old: str, bought: tuple[str, str, str]
) -> None:
    ledger = _ledger(tmp_path, _content(_rebalanced(old)))

    _, details, named = _refused(ledger, [_row(bought[0], "Buy", *bought[1:]), FORGOTTEN])

    assert named == [0, 1]
    assert 'Not enough lots to reduce "-8 VXUS' in details[1] and '"Forgotten sale" dated 2024-02-01' in details[1]


@pytest.mark.parametrize(
    ("bought", "gain"), [("2024-01-05", " -9.00 USD"), ("2024-03-03", "")], ids=["gain", "between"]
)
def test_a_sale_does_not_wait_for_a_mistyped_purchase_that_leaves_something_wrong(
    tmp_path: Path, bought: str, gain: str
) -> None:
    """A gain of its own that is wrong, or the first of two old sales, dated before the purchase."""
    old = "".join(
        f'2024-03-0{day} * "Old {day}"\n  Assets:Broker  -5 VXUS {{}} @ 61.00 USD\n  Assets:Bank  305.00 USD\n'
        "  Income:Gains\n\n"
        for day in (1, 5)
    )
    typo = _row(bought, "Buy", "Assets:Brokre 8 VXUS {58.00 USD}", "Assets:Bank")
    rows = [typo, _sale("2024-02-01", "Forgotten sale", 8, "VXUS", gain=gain)]

    _, details, named = _refused(_ledger(tmp_path, _content(old)), rows)

    assert named == [0, 1]
    assert details[1].startswith("Row 2: ") and "may fail only" not in details[1]


def test_a_sale_does_not_wait_for_a_purchase_where_the_old_one_needs_its_lot(tmp_path: Path) -> None:
    """Its typed gain is that of the shares which row 2 sells first; no other shares make up for them."""
    bought = _row("2024-01-15", "Buy", "Assets:Brokre 8 VXUS {58.00 USD}", "Assets:Bank")
    ledger = _ledger(tmp_path, _content(_rebalanced(gain="  -8.00 USD"), bought=MORE))

    _, details, named = _refused(ledger, [bought, FORGOTTEN])

    assert named == [0, 1]
    assert details[1].startswith("Row 2: main.bean:20: Transaction does not balance: (-60.00 USD)")


def test_a_sale_of_another_fund_is_not_what_the_old_one_lacks_its_lot_for(tmp_path: Path) -> None:
    """Of two funds that the rows took units of, the old sale's typed gain hangs on one."""
    old = """2024-03-01 * "Used"
  Assets:Broker  -10 VTI {}
  Expenses:COGS

2024-03-02 * "Rebalance"
  Assets:Broker   -8 VXUS {} @ 61.00 USD
  Assets:Broker   -5 VTI {} @ 220.00 USD
  Assets:Bank   1588.00 USD
  Income:Gains  -58.00 USD
"""
    more = BOUGHT.replace("20 VTI", "12 VTI") + (
        '2024-02-15 * "More"\n  Assets:Broker   5 VTI {250.00 USD}\n'
        "  Assets:Broker   4 VXUS {70.00 USD}\n  Assets:Bank\n\n"
    )
    first = _sale("2024-02-20", "Sell the newest", 4, "VXUS", "{70.00 USD, 2024-02-15}")
    undoes = _sale("2024-02-21", "Forgotten sale", 10, "VTI")
    ledger = _ledger(tmp_path, _content(old, bought=more))

    details, result = _partial(ledger, [first, undoes])

    assert result["rejected_rows"] == [1]
    assert "; Row 2 of this batch takes 10 VTI {200.00 USD, 2024-01-10} out of Assets:Broker before " in details[0]


@pytest.mark.parametrize(
    ("method", "lot", "reason", "left_out"),
    [
        ("LIFO", "{}", "Transaction does not balance: ", MAY),
        ("STRICT", "{75.00 USD, 2024-02-15}", 'Ambiguous matches for "-8 VXUS {}"', ONLY),
    ],
    ids=["LIFO", "STRICT"],
)
def test_a_sale_of_shares_bought_beside_it_waits_for_the_purchase_that_undoes_an_old_one(
    tmp_path: Path, method: str, lot: str, reason: str, left_out: str
) -> None:
    """Of a purchase that an old `{}` sale now takes and a sale of some of it, the purchase is the one to correct."""
    bought = _row("2024-02-15", "Dividend", "Assets:Broker 5 VXUS {75.00 USD}", "Income:Gains")
    sold = _sale("2024-02-20", "Sell some", 2, "VXUS", lot)
    ledger = _ledger(tmp_path, _content(_rebalanced(gain="  -8.00 USD"), method))

    _, details, named = _refused(ledger, [bought, sold])
    told, result = _partial(ledger, [bought, sold, LUNCH])

    assert named == [0]
    assert details[0].startswith(f"Row 1: main.bean:16: {reason}")
    assert (details[-1], told[-1]) == (ONLY, left_out)
    assert result["written_rows"] == [2]


@pytest.mark.parametrize("units", [(10,), (5, 5), (10, 8)], ids=["one", "two", "again"])
def test_rows_that_leave_an_old_sale_with_no_lot_at_all_are_named(
    tmp_path: Path, loads: list[int], units: tuple[int, ...]
) -> None:
    """Beancount says that numbers are missing then, at the line of a posting, and no row was named for it."""
    lot = "{60.00 USD, 2024-01-10}"
    rows = [_sale(f"2024-02-0{day}", f"Sale {day}", held, "VXUS", lot) for day, held in enumerate(units, start=1)]
    ledger = _ledger(tmp_path, _content())
    at = list(range(len(rows)))

    _, details, named = _refused(ledger, [*rows, NEXT])
    asked = len(loads)
    told, result = _partial(ledger, [*rows, NEXT])

    assert named == result["rejected_rows"] == at
    assert details == told
    for number, line in enumerate(details, start=1):
        assert line.startswith(f"Row {number}: main.bean:17: Too many missing numbers for currency group 'USD'")
        assert f'"Sale {number}" dated 2024-02-0{number}' in line
    assert (asked, len(loads) - asked) == (2, 2)


SHORT = '2024-01-10 * "Short"\n  Assets:Broker  -10 VXUS {60.00 USD}\n  Assets:Bank\n\n'
COVER = '2024-03-01 * "Rebalance"\n  Assets:Broker  8 VXUS {} @ 50.00 USD\n  Assets:Bank  -400.00 USD\n  Income:Gains\n'
HARVEST = _row(
    "2024-02-01",
    "Harvest",
    f"Assets:Broker -5 VXUS {NAMED} @ 50.00 USD",
    "Assets:Broker 5 VXUS {50.00 USD}",
    "Income:Gains",
)


def _cover(date: str, title: str, units: int) -> Row:
    paid = f"Assets:Bank -{units * 50}.00 USD"
    return _row(date, title, f"Assets:Broker {units} VXUS {{}} @ 50.00 USD", paid, "Income:Gains")


@pytest.mark.parametrize("last", [False, True], ids=["first", "last"])
@pytest.mark.parametrize(
    ("content", "fits", "undoes"),
    [
        (_content(), _sale("2024-02-01", "Fits", 2, "VXUS"), _sale("2024-02-02", "Undoes", 5, "VXUS")),
        (
            _content(_rebalanced(NAMED), bought=MORE),
            _sale("2024-02-01", "Fits", 2, "VXUS", NAMED),
            _sale("2024-02-02", "Undoes", 5, "VXUS", NAMED),
        ),
        (
            _content(_rebalanced(gain="  -8.00 USD"), bought=MORE),
            _sale("2024-02-01", "Fits", 2, "VXUS"),
            _sale("2024-02-02", "Undoes", 5, "VXUS"),
        ),
        (
            _content(_rebalanced(gain="  -8.00 USD")),
            _row("2024-02-01", "Dividend", "Assets:Broker 5 VXUS {75.00 USD}", "Income:Gains"),
            _sale("2024-02-02", "Undoes", 5, "VXUS"),
        ),
        (_content(), HARVEST, _sale("2024-02-02", "Undoes", 5, "VXUS", NAMED)),
        (_content(COVER, bought=SHORT), _cover("2024-02-01", "Fits", 2), _cover("2024-02-02", "Undoes", 5)),
    ],
    ids=["any-lot", "named-lot", "typed-gain", "newer-lot", "same-fund-back", "short"],
)
def test_a_row_that_leaves_an_old_sale_enough_is_written(
    tmp_path: Path, content: str, fits: Row, undoes: Row, last: bool
) -> None:
    """Both take units ahead of it, and one of them leaves as many as it needs, so the other is to correct."""
    rows, at = ([undoes, fits], 0) if last else ([fits, undoes], 1)
    ledger = _ledger(tmp_path, content)

    _, details, named = _refused(ledger, [*rows, LUNCH])
    told, result = _partial(ledger, [*rows, LUNCH])

    assert named == result["rejected_rows"] == [at]
    assert details[0].startswith(f"Row {at + 1}: ")
    assert details[-1] == (
        f"Row {2 - at} fails only because of row {at + 1}. Correct row {at + 1}, and change row {2 - at} only if it "
        "still fails then."
    )
    assert told == details[:-1]


def test_a_sale_of_another_lot_is_not_what_an_old_one_lacks_its_own_for(tmp_path: Path) -> None:
    other = _sale("2024-02-01", "Newer", 1, "VXUS", "{70.00 USD, 2024-01-20}")
    ledger = _ledger(tmp_path, _content(_rebalanced(NAMED), bought=MORE))

    _, details, named = _refused(ledger, [other, FORGOTTEN])

    assert named == [1]
    assert len(details) == 1 and '"Forgotten sale"' in details[0] and '"Newer"' not in details[0]


def test_an_old_sale_that_books_again_once_an_older_one_does_is_no_row_s_mistake(tmp_path: Path) -> None:
    """It misses what the older one bought. The gain that it was told to state holds only while that is missing."""
    bought = BOUGHT + '2024-01-15 * "Buy BND"\n  Assets:Broker  10 BND {80.00 USD}\n  Assets:Bank\n\n'
    later = (
        '2024-03-10 * "Later"\n  Assets:Broker  -6 BND {} @ 100.00 USD\n  Assets:Bank  600.00 USD\n'
        "  Income:Gains  -70.00 USD\n"
    )
    between = '2024-03-05 * "Between"\n  Assets:Broker  -20 VTI {}\n  Expenses:COGS\n'
    one = _sale("2024-02-05", "Sell one", 1, "BND", "{80.00 USD, 2024-01-15}")
    ledger = _ledger(tmp_path, _content(SWITCH + between + later, "LIFO", bought))

    _, details, named = _refused(ledger, [FORGOTTEN, one, _sale("2024-02-15", "Sell VTI", 15, "VTI")])
    told, result = _partial(ledger, [FORGOTTEN, one])

    assert named == [0, 2]
    assert details[2:] == ["main.bean:28: Transaction does not balance: (50.00 USD)"]
    assert (told, result["written_rows"]) == (details[:1], [1])


def test_a_sale_waits_for_a_mistyped_purchase_and_not_for_the_row_that_undoes_an_old_one(tmp_path: Path) -> None:
    """Corrected, the purchase is the first lot that the sale takes, which no load of the batch shows."""
    bought = _row("2024-01-05", "Buy VTI", "Assets:Brokre 5 VTI {190.00 USD}", "Assets:Bank")
    ledger = _ledger(tmp_path, _content())

    details, result = _partial(ledger, [FORGOTTEN, bought, NEXT, LUNCH])

    assert result["written_rows"] == [3]
    assert [line.partition(":")[0] for line in details[:2]] == ["Row 1", "Row 2"]
    assert details[2:] == [HELD.replace("Row 2", "Row 3").replace("row 1", "row 2")]


def test_a_row_that_fits_is_written_where_one_beside_it_undoes_a_later_old_sale(tmp_path: Path) -> None:
    """The first old sale fails in the whole batch, and leaves the second enough: that shows once row 1 is out."""
    later = (
        '2024-05-01 * "Later"\n  Assets:Broker  -15 VTI {} @ 230.00 USD\n  Assets:Bank  3450.00 USD\n  Income:Gains\n'
    )
    fits, undoes = _sale("2024-04-01", "Fits", 2, "VTI"), _sale("2024-04-02", "Undoes the later one", 8, "VTI")
    ledger = _ledger(tmp_path, _content(REBALANCE + later))

    details, result = _partial(ledger, [FORGOTTEN, fits, undoes, LUNCH])

    assert (result["written_rows"], result["rejected_rows"]) == ([1, 3], [0, 2])
    assert details[0] == f"Row 1: {UNDONE}"
    assert details[1].startswith('Row 3: main.bean:21: Not enough lots to reduce "-15 VTI {}": 10 VTI')


def test_a_row_that_undoes_an_old_sale_is_told_so_behind_two_that_do(tmp_path: Path) -> None:
    """Row 1 leaves no lot, so that nothing but that is said of the others until it is out."""
    rows = [
        _sale("2024-01-12", "Forgotten sale", 10, "VXUS", NAMED),
        _sale("2024-01-14", "Small sale", 3, "VXUS", NAMED),
        _sale("2024-01-22", "Another sale", 5, "VXUS", NAMED),
        LUNCH,
    ]

    details, result = _partial(_ledger(tmp_path, _content(_rebalanced(NAMED), bought=MORE)), rows)

    assert result["written_rows"] == [3]
    assert details[2].startswith("Row 3: main.bean:")


def test_one_line_of_the_ledger_is_given_one_figure(tmp_path: Path) -> None:
    """Row 2 changes the second old sale only where the first one books, and row 1 is told the gain with neither."""
    old = """2024-03-01 * "First"
  Assets:Broker  -4 VTI {200.00 USD, 2024-01-10} @ 220.00 USD
  Assets:Broker  -3 VXUS {} @ 61.00 USD
  Assets:Bank  1063.00 USD
  Income:Gains

2024-05-01 * "Second"
  Assets:Broker  -2 VTI {} @ 220.00 USD
  Assets:Broker  -5 VXUS {} @ 100.00 USD
  Assets:Bank  940.00 USD
  Income:Gains  -240.00 USD
"""
    rows = [_sale("2024-02-01", "First again", 9, "VTI"), _sale("2024-04-15", "Four", 4, "VXUS"), LUNCH]
    ledger = _ledger(tmp_path, _content(old, bought=MORE))

    _, details, named = _refused(ledger, rows)
    told, result = _partial(ledger, rows)

    assert named == [0]
    assert result["written_rows"] == [2]
    assert details == told
    assert details[0].startswith('Row 1: main.bean:20: Not enough lots to reduce "-4 VTI')
    assert details[1:] == ["In place of main.bean:30, write:", "  Income:Gains  -230.00 USD", MAY]


def test_a_sale_that_only_a_mistyped_purchase_makes_up_for_waits_where_its_error_is_hidden(tmp_path: Path) -> None:
    """Beancount gives one error for an old sale of two funds: the first row's, until that one is left out."""
    bought = _row("2024-01-20", "Buy VTI", "Assets:Brokre 10 VTI {205.00 USD}", "Assets:Bank")
    sold = _sale("2024-02-15", "Sell VTI", 25, "VTI")
    ledger = _ledger(tmp_path, _content())

    _, details, named = _refused(ledger, [FORGOTTEN, bought, sold])
    told, result = _partial(ledger, [FORGOTTEN, bought, sold, LUNCH])

    assert named == [0, 1]
    assert details == told
    assert details[2:] == [MAY.replace("ow 2", "ow 3").replace("row 1", "row 2")]
    assert result["written_rows"] == [3]


def test_a_mistyped_lot_is_told_what_the_account_holds_beside_the_old_sale(tmp_path: Path) -> None:
    """With row 1 there, the old sale gives its shares back, and the refusal listed lots that are sold."""
    wrong = _sale("2024-04-01", "Wrong date", 2, "VXUS", "{60.00 USD, 2023-01-10}")
    ledger = _ledger(tmp_path, _content())

    _, details, named = _refused(ledger, [FORGOTTEN, wrong])

    assert named == [0, 1]
    assert details[1] == (
        "Row 2: Proposed append (not written): No position matches -2 VXUS {60.00 USD, 2023-01-10} in Assets:Broker; "
        "it holds (20 VTI {210.00 USD, 2024-02-10}, 2 VXUS {60.00 USD, 2024-01-10})"
    )


def test_a_transfer_that_finds_a_choice_of_lots_waits_for_the_row_that_left_one(tmp_path: Path) -> None:
    """Under `STRICT`, `{}` is the one lot there is. The sale of the other is held back here, for row 1."""
    bought = '2024-01-10 * "Buy"\n  Assets:Broker   10 VXUS {60.00 USD}\n  Assets:Bank\n\n'
    newer = '2024-04-10 * "Newer"\n  Assets:Broker   5 VXUS {75.00 USD}\n  Assets:Bank\n'
    moved = "Assets:Broker -1 VXUS {}", "Assets:Roth 1 VXUS {75.00 USD, 2024-04-10}"
    ledger = _ledger(tmp_path, _content(_rebalanced(NAMED) + newer, "STRICT", bought))
    rows = [FORGOTTEN, _sale("2024-04-01", "Rest", 2, "VXUS"), _row("2024-05-01", "Move", *moved), LUNCH]

    details, result = _partial(ledger, rows)

    assert result["written_rows"] == [3]
    assert details[0].startswith("Row 1: ")
    assert details[1] == HELD
    assert details[2].startswith("Row 3 fails only without row 1: 'Assets:Broker -1 VXUS {}' moves VXUS that")


@pytest.mark.parametrize(
    ("bought", "forgotten", "units", "said"),
    [
        (BOUGHT, ["-3 VXUS {}"], "-4 VXUS {}", 'Not enough lots to reduce "-4 VXUS {}": 2 VXUS {60.00 USD, '),
        (
            BOUGHT.partition('2024-02-10 * "Buy VTI"')[0],
            ["-8 VXUS {}", "-1 VTI {}"],
            "-7 VTI {}",
            "Too many missing numbers for currency group 'USD'; Assets:Broker holds no VTI on 2024-04-01, so "
            '"-7 VTI {}" has no lot to sell. ',
        ),
    ],
    ids=["too-few", "none"],
)
def test_a_sale_of_what_the_old_one_sold_is_a_mistake_of_its_own(
    tmp_path: Path, bought: str, forgotten: list[str], units: str, said: str
) -> None:
    """Row 1 takes some of that lot too, and yet nothing that is done about it makes room for this one."""
    ledger = _ledger(tmp_path, _content(bought=bought))
    legs = [f"Assets:Broker {sold} @ 59.00 USD" for sold in forgotten]
    late = f"Assets:Broker {units} @ 230.00 USD"
    rows = [
        _row("2024-02-01", "Forgotten sale", *legs, "Assets:Bank 177.00 USD", "Income:Gains"),
        _row("2024-04-01", "Next sale", late, "Assets:Bank 920.00 USD", "Income:Gains"),
        LUNCH,
    ]

    _, asked, named = _refused(ledger, rows)
    told, result = _partial(ledger, rows)

    assert named == result["rejected_rows"] == [0, 1]
    assert asked == told
    assert len(told) == 2
    assert told[1].startswith(f"Row 2: Proposed append (not written): {said}")


def test_a_sale_that_names_no_lot_is_a_mistake_of_its_own_beside_a_row_of_another_fund(tmp_path: Path) -> None:
    """The switch that row 1 undoes brought in the second lot, so the sale found one lot without it."""
    bought = BOUGHT + '2024-01-15 * "Buy BND"\n  Assets:Broker  10 BND {80.00 USD}\n  Assets:Bank\n\n'
    ledger = _ledger(tmp_path, _content(SWITCH, "STRICT", bought))

    told, result = _partial(ledger, [FORGOTTEN, _sale("2024-04-01", "Next sale", 5, "BND"), LUNCH])

    assert result["rejected_rows"] == [0, 1]
    assert told[1].startswith('Row 2: Proposed append (not written): Ambiguous matches for "-5 BND {}": 10 BND {80.00 ')


def test_a_row_that_undoes_the_old_sale_by_itself_is_told_so_beside_another(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _content())
    rows = [FORGOTTEN, _sale("2024-02-05", "Another sale", 6, "VXUS"), LUNCH]

    _, asked, named = _refused(ledger, rows)

    other = UNDONE.replace('"Forgotten sale" dated 2024-02-01', '"Another sale" dated 2024-02-05')
    assert asked == [f"Row 1: {UNDONE}", f"Row 2: {other.replace(': 2 VXUS {', ': 4 VXUS {')}"]
    assert named == [0, 1]


def _sold_dear(units: int, gain: int) -> str:
    """An old sale of the dearer lot first, with its gain typed."""
    legs = f"  Assets:Broker  -{units} VTI {{}} @ 100.00 USD\n  Assets:Bank  {units}00.00 USD\n"
    return f'2024-03-01 * "Rebalance"\n{legs}  Income:Gains  {gain}.00 USD\n'


def test_rows_that_undo_an_old_sale_together_get_one_reason(tmp_path: Path) -> None:
    """By itself, row 2 would leave it enough units and only change its gain, and row 1 would not."""
    ledger = _ledger(tmp_path, _content(_sold_dear(25, 2700), "HIFO"))
    rows = [_sale("2024-02-11", "Forgotten sale", 9, "VTI"), _sale("2024-02-12", "Another sale", 2, "VTI"), LUNCH]

    _, asked, named = _refused(ledger, rows)

    assert named == [0, 1]
    assert asked[0].startswith('Row 1: main.bean:16: Not enough lots to reduce "-25 VTI {}": ')
    assert asked[1] == asked[0].replace("Row 1", "Row 2", 1)


def test_a_row_is_not_told_another_figure_than_the_one_before_it(tmp_path: Path) -> None:
    """Without row 1, row 2 changes the gain of the old sale to another one than row 1 does."""
    ledger = _ledger(tmp_path, _content(_sold_dear(5, 550), "HIFO"))
    rows = [_sale("2024-02-11", "Forgotten sale", 20, "VTI"), _sale("2024-02-12", "Another sale", 16, "VTI"), LUNCH]

    _, asked, named = _refused(ledger, rows)

    assert named == [0, 1]
    assert asked[2:] == [
        "  Income:Gains  500.00 USD",
        'Row 2: Proposed append (not written): Not enough lots to reduce "-16 VTI {}": 10 VTI {200.00 USD, 2024-01-10}',
    ]


def test_a_row_that_misses_what_one_old_entry_after_another_brings_is_written(tmp_path: Path) -> None:
    """Row 1 undoes the first, the second gives up what that brought, and the row sells what the second bought."""
    swap = '2024-03-20 * "Swap"\n  Assets:Broker  -5 BND {}\n  Assets:Broker   3 GLD {150.00 USD}\n'
    ledger = _ledger(tmp_path, _content(SWITCH + swap))

    details, result = _partial(ledger, [FORGOTTEN, _sale("2024-04-01", "Sell gold", 3, "GLD"), LUNCH])

    assert details == [f"Row 1: {UNDONE}"]
    assert result["written_rows"] == [1, 2]


def test_rows_with_mistakes_of_their_own_take_no_more_loads(tmp_path: Path, loads: list[int]) -> None:
    typos = [
        _row("2024-04-02", f"Lunch {cash}", "Expenses:Food 9.00 USD", f"Assets:Bank {cash} USD") for cash in (-8, -7)
    ]
    legs = "Assets:Broker -2 VTI {} @ 9.00 USD", "Assets:Bank 18.00 USD", "Income:Gain"
    typos.append(_row("2024-04-03", "Next sale", *legs))
    ledger = _ledger(tmp_path, _content())

    _, details, named = _refused(ledger, [FORGOTTEN, *typos, LUNCH])
    asked = len(loads)
    told, result = _partial(ledger, [FORGOTTEN, *typos, LUNCH])

    assert named == result["rejected_rows"] == [0, 1, 2, 3]
    assert details == told
    assert (asked, len(loads) - asked) == (2, 2)


def test_a_row_found_only_once_a_typo_is_out_takes_no_load_to_compare(tmp_path: Path, loads: list[int]) -> None:
    """The unknown account hides what the batch does to the ledger, so nothing shows how it books with the old sale."""
    lot = "{200.00 USD, 2024-01-10}"
    typo = _row("2024-02-16", "Typo", f"Assets:Broker -7 VTI {lot} @ 9.00 USD", "Assets:Bank 63.00 USD", "Income:Gain")
    rows = [typo, _sale("2024-04-12", "Next sale", 2, "VXUS", NAMED), _sale("2024-02-14", "Forgotten", 3, "VTI", lot)]
    old = REBALANCE.replace("Income:Gains\n", "Income:Gains  -208.00 USD\n")
    bought = BOUGHT.partition('2024-02-10 * "Buy VTI"')[0]

    _, result = _partial(_ledger(tmp_path, _content(old, bought=bought)), rows)

    assert result["rejected_rows"] == [0, 2]
    assert len(loads) == 3


def test_the_load_to_compare_with_is_made_once(tmp_path: Path, loads: list[int]) -> None:
    """Row 2 is judged beside both others, then beside the one that is left, against the same load."""
    old = _rebalanced().replace("-8 VXUS", "-4 VXUS").replace("488.00", "244.00")
    rows = [
        _sale("2024-02-01", "Forgotten sale", 7, "VXUS"),
        _sale("2024-04-10", "Next sale", 3, "VXUS"),
        _sale("2024-02-22", "Another sale", 6, "VXUS"),
    ]

    _partial(_ledger(tmp_path, _content(old)), rows)

    assert len(loads) == 6


def test_a_sale_of_a_lot_from_before_a_conversion_does_not_wait_for_its_cost(tmp_path: Path) -> None:
    """The shares of the conversion cost another amount once row 1 is corrected, and this sale takes none of them."""
    bought = BOUGHT + '2024-01-15 * "Buy BND"\n  Assets:Broker  10 BND {80.00 USD}\n  Assets:Bank\n\n'
    ledger = _ledger(tmp_path, _content(CONVERTED, bought=bought))

    _, result = _partial(ledger, [FORGOTTEN, _sale("2024-04-01", "Next sale", 5, "BND")])

    assert result["written_rows"] == [1]


def test_what_an_old_sale_takes_now_is_not_what_it_takes_once_its_lot_is_named(tmp_path: Path) -> None:
    """A later `{}` sale booked the same beside a dividend and without it, and not once the old lot is named as told."""
    bought = (
        '2024-01-10 * "Buy"\n  Assets:Broker  8 VTI {214.00 USD}\n  Assets:Bank\n\n'
        '2024-01-26 * "Buy"\n  Assets:Broker  13 VTI {210.00 USD}\n  Assets:Bank\n\n'
    )
    old = '2024-06-12 * "Used"\n  Assets:Broker  -8 VTI {}\n  Expenses:COGS  1680.00 USD\n'
    dividend = _row("2024-05-22", "Dividend", "Assets:Broker 12 VTI {27.00 USD}", "Income:Gains")
    first, second = (_sale(date, f"Sale {date}", 5, "VTI") for date in ("2024-06-17", "2024-09-03"))
    content = _content(old, "LIFO", bought)
    ledger = _ledger(tmp_path, content)

    details, result = _partial(ledger, [dividend, first, second, LUNCH])

    assert result["written_rows"] == [3]
    assert details[-1] == (
        "Rows 2 and 3 may take other lots without row 1, so they are left out too. Correct row 1, and send all of them "
        "again."
    )
    # What the refusal says to write gives each of them the lot of the dividend.
    assert "  Assets:Broker  -8 VTI {210.00 USD, 2024-01-26}" in details
    named = _content(old.replace("{}", "{210.00 USD, 2024-01-26}"), "LIFO", bought)
    legs = _alone(tmp_path, named, dividend, first, second)
    for sale in (first, second):
        assert "Assets:Broker -5 VTI (Decimal('27.00'), '2024-05-22')" in legs[sale["narration"]]


# Batches at random beside old entries of two or three commodities.


FUNDS = ("BND", "VTI", "VXUS")


def _is_old(title: str | None) -> bool:
    return str(title).startswith("old")


class _World:
    """A ledger, a batch that it takes, and rows that each make one of its old entries fail."""

    def __init__(self, seed: int) -> None:
        self.rng = rng = random.Random(seed)
        self.method = ("FIFO", "LIFO", "HIFO", "STRICT")[seed % 4]
        self.old: list[Row] = []
        self.rows: list[Row] = []
        self.days: set[datetime.date] = set()
        for _ in range(rng.randint(1, 3)):
            self._add(self.old, self._buy(self._day(0, 30)))
        for _ in range(rng.randint(1, 3)):
            for _ in range(6):
                if self._add(self.old, self._give(self._day(40, 100))):
                    break
        for at, row in enumerate(self.old):
            row["narration"] = f"old {at}"
        for _ in range(rng.randint(1, 5)):
            self._add(
                self.rows, self._buy(self._day(10, 220)) if rng.random() < 0.35 else self._give(self._day(10, 220))
            )
        self.undoing: list[Row] = []
        wanted = rng.randint(1, 3)
        for _ in range(60):
            row = self._give(self._day(10, 130)) if rng.random() < 0.8 else self._buy(self._day(10, 130))
            if row is None or len(self.undoing) == wanted:
                continue
            wrong = self._wrong([*self.old, row | {"narration": "x"}])
            if wrong and all(map(_is_old, wrong)) and not self.short:
                self.undoing.append(row | {"narration": f"undoing {len(self.undoing)}"})
        for at, row in enumerate(self.rows):
            row["narration"] = f"right {at}"

    def _day(self, first: int, span: int) -> str:
        while True:
            day = datetime.date(2024, 1, 5) + datetime.timedelta(first + self.rng.randrange(span))
            span += 1
            if day not in self.days:
                self.days.add(day)
                return day.isoformat()

    def text(self, rows: list[Row]) -> str:
        way = f' "{self.method}"'
        head = f"2024-01-01 open Assets:Broker{way}\n2024-01-01 open Assets:Roth{way}\n"
        return head + OPENS.replace("2024-01-01 open Assets:Roth\n", "") + _statement(*rows)

    def load(self, rows: list[Row]) -> tuple[list[Any], list[Any]]:
        entries, errors, _ = loader.load_string(self.text(rows))
        return entries, errors

    def _wrong(self, rows: list[Row]) -> set[str]:
        """The titles of what fails, or takes more of a lot than there is."""
        entries, errors = self.load(rows)
        held: dict[Any, Decimal] = {}
        self.short = set()
        for entry in entries:
            for leg in getattr(entry, "postings", ()):
                if leg.cost is not None:
                    lot = leg.account, leg.units.currency, leg.cost
                    held[lot] = held.get(lot, Decimal(0)) + leg.units.number
                    if held[lot] < 0:
                        self.short.add(entry.narration)
        return {getattr(error.entry, "narration", None) for error in errors} | self.short

    def _add(self, rows: list[Row], row: Row | None) -> bool:
        if row is None or self._wrong([*self.old, *self.rows, row]):
            return False
        rows.append(row)
        return True

    def _buy(self, day: str) -> Row:
        funds = self.rng.sample(FUNDS, self.rng.choice([1, 2, 2, 3]))
        legs = [
            f"Assets:Broker {self.rng.randint(4, 20)} {fund} {{{self.rng.randint(1000, 9999) / 100:.2f} USD}}"
            for fund in funds
        ]
        return _row(day, f"Buy {day}", *legs, "Assets:Bank")

    def _give(self, day: str) -> Row | None:
        """A sale, a use or a transfer of some of what the ledger holds on a day, by its lots or whichever go first."""
        rng = self.rng
        held: dict[tuple[str, str], dict[Any, Decimal]] = {}
        for entry in self.load([*self.old, *self.rows])[0]:
            if isinstance(entry, Transaction) and entry.date.isoformat() < day:
                for leg in entry.postings:
                    if leg.cost is not None:
                        lots = held.setdefault((leg.account, leg.units.currency), {})
                        lots[leg.cost] = lots.get(leg.cost, Decimal(0)) + leg.units.number
        held = {key: left for key, lots in held.items() if (left := {lot: n for lot, n in lots.items() if n > 0})}
        if not held:
            return None
        account = rng.choice(sorted(held))[0]
        funds = sorted(fund for name, fund in held if name == account)
        kind, taken = rng.choice(["sale", "sale", "use", "move"]), []
        for fund in rng.sample(funds, min(len(funds), rng.choice([1, 2, 2, 3]))):
            lot, most = rng.choice(sorted(held[account, fund].items(), key=str))
            named = f"{{{lot.number} USD, {lot.date}}}"
            free = kind != "move" and rng.random() < 0.7
            units = int(most) if rng.random() < 0.4 else rng.randint(1, int(most))
            taken.append((units, fund, "{}" if free else named))
        legs = [f"{account} -{units} {fund} {lot}" for units, fund, lot in taken]
        if kind == "move":
            to = "Assets:Broker" if account == "Assets:Roth" else "Assets:Roth"
            return _row(day, f"Move {day}", *legs, *(f"{to} {units} {fund} {lot}" for units, fund, lot in taken))
        if kind == "use":
            return _row(day, f"Use {day}", *legs, "Expenses:COGS")
        row = _row(
            day,
            f"Sell {day}",
            *(f"{leg} @ 50.00 USD" for leg in legs),
            f"Assets:Bank {sum(units for units, *_ in taken) * 50}.00 USD",
            "Income:Gains",
        )
        if rng.random() < 0.5:  # typed, as from a statement, so that it holds only for the lots that it was
            entries, errors = self.load([*self.old, *self.rows, row | {"narration": "x"}])
            gain = [
                leg.units
                for entry in entries
                if getattr(entry, "narration", "") == "x"
                for leg in entry.postings
                if leg.account == "Income:Gains"
            ]
            if not errors and gain:
                row["postings"][-1]["amount"] = str(gain[0])
        return row


@pytest.mark.parametrize("group", range(8))
def test_batches_beside_old_entries_of_several_funds(tmp_path: Path, group: int) -> None:
    """None ends in an internal error, each kept row books as it should, and each row left out is told why."""
    worlds = {seed: world for seed in range(group * 8, group * 8 + 8) if (world := _World(seed)).undoing}
    assert len(worlds) >= 4
    for seed, world in worlds.items():
        _judge(tmp_path, seed, world)


def _judge(tmp_path: Path, seed: int, world: _World) -> None:
    right = _titled(world.load([*world.old, *world.rows])[0])
    fails = [error.entry.narration for error in world.load([*world.old, *world.rows, *world.undoing])[1] if error.entry]
    kept = []
    for order in ("oldest", "newest", "shuffled"):
        rows = sorted([*world.rows, *world.undoing], key=lambda row: str(row["date"]))
        if order != "oldest":
            rows.reverse() if order == "newest" else world.rng.shuffle(rows)
        ledger = _ledger(tmp_path, world.text(world.old))

        named = _refused(ledger, rows)[2]
        details, result = _partial(ledger, rows)

        said = "\n".join(details)
        titles = [row["narration"] for row in rows]
        written = {titles[at] for at in result["written_rows"]}
        kept.append(written)
        assert named, (seed, order)
        # What is written books as the ledger and those rows do by themselves, and as beside the other right ones.
        booked = _titled(world.load([*world.old, *(row for row in rows if row["narration"] in written)])[0])
        assert _legs(ledger) == booked
        assert {title: right[title] for title in written if title in right} == {
            title: booked[title] for title in written if title in right
        }, (seed, order)
        # Each row left out is to correct for an old entry that it helps to undo, or waits for one that is.
        waiting = {
            int(at)
            for line in details
            if (found := re.match(r"Rows? ([\d, and]+) (?:may|fail)", line))
            for at in re.findall(r"\d+", found[1])
        }
        told = {int(found[1]) for line in details if (found := re.match(r"Row (\d+): ", line))}
        assert waiting.isdisjoint(told) and {at + 1 for at in result["rejected_rows"]} == waiting | told, said
        for line in details:
            found = re.match(r"Row (\d+): ", line)
            if found and titles[int(found[1]) - 1].startswith("right") and any(map(_is_old, fails)):
                assert re.search(r"; This write takes|Rows [\d, and]+ of this batch|edits under row", line), line
    assert kept[0] == kept[1] == kept[2]

"""A lot entered late, which leaves an old `{}` sale open between two, is told what to write on that sale (w1/761).

A dividend reinvested in March and forgotten, added after the sale of November was, made that sale fail with only
Beancount's `Ambiguous matches for "-10 VTI {}"`, at a line nobody had touched. The refusal now says that the lot
added is why and gives the line that names the lot the sale takes today. Here every line it gives is written where
it says, the same command is run again, and the old entries have to book as they did.
"""

from __future__ import annotations

import collections
import json
import random
import re
import shlex
from collections.abc import Callable
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core import realization
from beancount.core.data import Transaction

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding, appending, updating
from tests.test_import_balance_pad_flips_debt_sign import _import
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "USD"
2024-01-01 open Assets:Broker
2024-01-01 open Assets:Other
2024-01-01 open Assets:Bank
2024-01-01 open Income:Dividends
2024-01-01 open Income:Gains
2024-01-01 open Expenses:Fees
2024-01-01 open Expenses:Used
"""
FIFO = OPENS.replace("Assets:Broker", 'Assets:Broker "FIFO"')
DIVIDEND = ("2024-03-20", "Dividend", "Assets:Broker 0.5 VTI {250.00 USD}", "Income:Dividends")
AGAIN = "then run the same command again"
STAYS = f"Name the lot it takes today, so that its gain stays as it is, {AGAIN}"
ROWS = " with the rows that were not written"

Row = tuple[str, ...]


def _entry(day: str, title: str, *legs: str) -> str:
    return f'{day} * "{title}"\n' + "".join(f"  {leg}\n" for leg in legs)


def _buy(day: str, units: str, cost: str, account: str = "Assets:Broker") -> str:
    return _entry(day, f"Buy {day}", f"{account}  {units} VTI {cost}", "Assets:Bank")


def _sell(day: str, units: str, spec: str = "{}", gain: str = "") -> str:
    legs = f"Assets:Broker  -{units} VTI {spec} @ 280.00 USD", f"Assets:Bank  {Decimal(units) * 280:.2f} USD"
    return _entry(day, f"Sell {day}", *legs, f"Income:Gains{gain}")


BOUGHT = OPENS + _buy("2024-02-15", "10", "{200.00 USD}")
SOLD = BOUGHT + _sell("2024-11-15", "10")


def _write(folder: Path, content: str, **included: str) -> Path:
    for name, text in included.items():
        (folder / f"{name}.bean").write_text(text)
        content += f'include "{name}.bean"\n'
    ledger = folder / "main.bean"
    ledger.write_text(content)
    return ledger


def _lines(ledger: Path, ask: Callable[[], Any]) -> list[str]:
    """What a refusal says, line by line with the ledger's folder left out, or nothing for a write that is made."""
    try:
        ask()
    except protocol.LedgerError as error:
        folder = ledger.parent
        said = [str(error), *error.details]
        return [line.replace(f"{folder.resolve()}/", "").replace(f"{folder}/", "") for line in said]
    return []


def _add(ledger: Path, row: Row, **kw: Any) -> list[str]:
    day, title, *legs = row
    asked = {"date": day, "narration": title, "postings": legs}
    kw = {"into": None, "allow_errors": False} | kw
    return _lines(ledger, lambda: adding.answer(ledger, "transaction", asked, **kw))


def _bulk(ledger: Path, *rows: Row, partial: bool = False) -> list[str]:
    asked = [
        {
            "date": day,
            "narration": title,
            "postings": [
                {"account": account, **({"amount": amount} if amount else {})}
                for account, _, amount in (leg.partition(" ") for leg in legs)
            ],
        }
        for day, title, *legs in rows
    ]
    request = {"rows": asked, "partial": partial}
    return _lines(ledger, lambda: adding.answer(ledger, "transactions", request, into=None, allow_errors=False))


def _append(ledger: Path, row: Row) -> list[str]:
    return _lines(ledger, lambda: appending.answer(ledger, _entry(*row)))


def _booked(ledger: Path) -> dict[str, Any]:
    """What each transaction books, by its narration, in a ledger with no error."""
    entries, errors, _ = managed_load.load_file(ledger)
    assert not errors, [error.message for error in errors]
    return {
        entry.narration: collections.Counter((leg.account, leg.units, leg.cost, leg.price) for leg in entry.postings)
        for entry in entries
        if isinstance(entry, Transaction)
    }


def _ways(said: list[str]) -> list[list[tuple[str, int, list[str]]]]:
    """The edits of each way on: the file, the line, and what to write there."""
    ways: list[list[tuple[str, int, list[str]]]] = [[]]
    for line in said:
        if line.startswith("Or state the gain"):
            ways.append([])
        elif found := re.fullmatch(r"In place of ([\w./]+):(\d+)(?:, in the \w+ dated [\d-]+)?, write:", line):
            ways[-1].append((found[1], int(found[2]), []))
        elif line.startswith("  ") and ways[-1]:
            ways[-1][-1][2].append(line[2:])
    return ways


def _edit(ledger: Path, way: list[tuple[str, int, list[str]]]) -> None:
    """Write the lines of a refusal where it says, in its order, each as a posting."""
    assert way
    for name, number, texts in way:
        file = ledger.parent / name
        lines = file.read_text().split("\n")
        assert lines[number - 1].startswith("  "), lines[number - 1]
        lines[number - 1 : number] = [f"  {text}" for text in texts]
        file.write_text("\n".join(lines))


def _follow(ledger: Path, ask: Callable[[], list[str]], *, runs: int = 1) -> list[str]:
    """Do what the refusals say until the write is made, after which the ledger's own entries book as they did."""
    before = _booked(ledger)
    first = said = ask()
    for _ in range(runs):
        _edit(ledger, _ways(said)[0])
        assert {title: legs for title, legs in _booked(ledger).items() if title in before} == before
        said = ask()
    assert not said, said
    assert {title: legs for title, legs in _booked(ledger).items() if title in before} == before
    return first


def test_the_line_to_write_on_the_old_sale_is_given_and_the_same_command_then_writes(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD)
    gains = ("--file", str(ledger), "report", "capital-gains")
    filed = re.findall(r"[\d,.]+ USD", _bea(tmp_path, *gains).stdout)
    assert filed == ["2,800.00 USD", "2,000.00 USD", "800.00 USD", "800.00 USD"]
    day, title, *legs = DIVIDEND
    command = ("add", "transaction", title, "--date", day, *(part for leg in legs for part in ("--posting", leg)))

    refused = _bea(tmp_path, "--file", str(ledger), *command)
    as_json = _bea(tmp_path, "--json", "--file", str(ledger), *command)

    at = f"{ledger}:12"
    advice = [
        f'{at}: Ambiguous matches for "-10 VTI {{}}": '
        "10 VTI {200.00 USD, 2024-02-15}, 0.5 VTI {250.00 USD, 2024-03-20}",
        f"This write adds 0.5 VTI {{250.00 USD, 2024-03-20}} to Assets:Broker before the sale at {at} "
        f'"Sell 2024-11-15" dated 2024-11-15, so "-10 VTI {{}}" there no longer says which lot it takes. {STAYS}.',
        f"In place of {ledger}:13, write:",
        "  Assets:Broker  -10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD",
    ]
    assert refused.returncode == as_json.returncode == 1
    assert json.loads(as_json.stderr)["error"]["details"] == advice
    assert refused.stderr.splitlines()[1:] == [f"  {line}" for line in advice]
    assert ledger.read_text() == SOLD

    ledger.write_text(SOLD.replace("  Assets:Broker  -10 VTI {} @ 280.00 USD", advice[-1]))
    assert _bea(tmp_path, "--file", str(ledger), *command).returncode == 0
    assert re.findall(r"[\d,.]+ USD", _bea(tmp_path, *gains).stdout) == filed


USED = _entry("2024-11-15", "Used", "Assets:Broker  -10 VTI {}", "Expenses:Used")
TWO_LOTS = BOUGHT + _buy("2024-04-15", "5", "{220.00 USD}")
MOVED_IN = _entry("2024-02-20", "Move", "Assets:Other  -10 VTI {}", "Assets:Broker  10 VTI {200.00 USD, 2023-05-05}")
CASES = {
    "two whole lots": (
        TWO_LOTS + _sell("2024-11-15", "15"),
        ["-10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD", "-5 VTI {220.00 USD, 2024-04-15} @ 280.00 USD"],
    ),
    "two lots for a total": (
        TWO_LOTS + _sell("2024-11-15", "15").replace("@ 280.00 USD", "@@ 4200.00 USD ; all of it"),
        ["-10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD ; all of it", "-5 VTI {220.00 USD, 2024-04-15} @ 280.00 USD"],
    ),
    "a label beside none": (
        OPENS
        + _buy("2024-02-15", "10", "{200.00 USD}")
        + _buy("2024-02-15", "4", '{200.00 USD, "a"}').replace("Buy", "Vest")
        + _sell("2024-11-15", "14"),
        ['-4 VTI {200.00 USD, 2024-02-15, "a"} @ 280.00 USD', "-10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD"],
    ),
    "a transfer": (
        BOUGHT + _entry("2024-11-15", "Move", "Assets:Broker  -10 VTI {}", "Assets:Other  10 VTI {200.00 USD}"),
        ["-10 VTI {200.00 USD, 2024-02-15}"],
    ),
    "units used up": (BOUGHT + USED, ["-10 VTI {200.00 USD, 2024-02-15}"]),
    "a total cost": (
        OPENS + _buy("2024-02-15", "7", "{{1000.00 USD}}") + _sell("2024-11-15", "3"),
        ["-3 VTI {142.8571428571428571428571429 USD, 2024-02-15} @ 280.00 USD"],
    ),
    "a lot moved in with its first date": (
        OPENS
        + _buy("2023-05-05", "10", "{200.00 USD}", "Assets:Other")
        .replace("2023-05-05 *", "2024-02-15 *")
        .replace("{200.00 USD}", "{200.00 USD, 2023-05-05}")
        + MOVED_IN
        + _sell("2024-11-15", "10"),
        ["-10 VTI {200.00 USD, 2023-05-05} @ 280.00 USD"],
    ),
    "a label with a quote": (
        OPENS + _buy("2024-02-15", "10", r'{200.00 USD, "Tom\"s; {lot}"}') + _sell("2024-11-15", "10"),
        [r'-10 VTI {200.00 USD, 2024-02-15, "Tom\"s; {lot}"} @ 280.00 USD'],
    ),
    "a wash sale": (
        BOUGHT
        + _entry(
            "2024-11-15",
            "Wash",
            "Assets:Broker  -10 VTI {} @ 280.00 USD",
            "Assets:Broker  10 VTI {285.00 USD}",
            "Assets:Bank  -50.00 USD",
            "Income:Gains",
        ),
        ["-10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD"],
    ),
}


@pytest.mark.parametrize("case", CASES)
def test_the_lots_the_old_entry_takes_today_are_named(tmp_path: Path, case: str) -> None:
    content, texts = CASES[case]
    ledger = _write(tmp_path, content)

    said = _follow(ledger, lambda: _add(ledger, DIVIDEND))

    lots = "lots" if len(texts) > 1 else "lot"
    stays = "its gain stays as it is" if "@" in texts[0] else "it books as it did"
    assert f"there no longer says which {lots} it takes. Name the {lots} it takes today, so that {stays}" in said[2]
    assert [text.removeprefix("  Assets:Broker  ") for text in said[4:]] == texts


def test_the_rest_of_the_line_stays_as_typed(tmp_path: Path) -> None:
    line = "  ! Assets:Broker   (-20/2) VTI { } @ 280.00 USD;all of it"
    ledger = _write(tmp_path, SOLD.replace("  Assets:Broker  -10 VTI {} @ 280.00 USD", f'{line}\n    lot: "x"'))
    said = _follow(ledger, lambda: _add(ledger, DIVIDEND))
    assert said[-1] == "  ! Assets:Broker   (-20/2) VTI {200.00 USD, 2024-02-15} @ 280.00 USD;all of it"


@pytest.mark.parametrize(
    ("spec", "lot"),
    [
        ("{200.00 USD}", "{200.00 USD}"),
        ("{2024-02-15}", "{201.00 USD, 2024-02-15}"),
        ("{USD}", "{250.00 USD}"),
    ],
)
def test_a_spec_that_said_enough_until_now_is_completed(tmp_path: Path, spec: str, lot: str) -> None:
    ledger = _write(tmp_path, BOUGHT + _sell("2024-11-15", "10", spec))
    row = ("2024-03-20", "Dividend", f"Assets:Broker 2 VTI {lot}", "Income:Dividends")
    said = _follow(ledger, lambda: _add(ledger, row))
    assert f'so "-10 VTI {spec}" there no longer says' in said[2]


def test_a_sale_that_says_which_lot_it_takes_is_left_alone(tmp_path: Path) -> None:
    content = BOUGHT + _sell("2024-05-15", "10") + _buy("2024-06-01", "5", "{220.00 USD}")
    ledger = _write(tmp_path, content + _sell("2024-11-15", "5", "{220.00 USD}"))
    said = _follow(ledger, lambda: _add(ledger, DIVIDEND))
    assert [line for _, line, _ in _ways(said)[0]] == [13]


def test_only_the_posting_that_is_left_open_is_edited(tmp_path: Path) -> None:
    both = _sell("2024-11-15", "10", "{200.00 USD}").replace(
        "  Assets:Bank", "  Assets:Broker  -5 VTI {220.00 USD} @ 280.00 USD\n  Assets:Bank"
    )
    ledger = _write(tmp_path, TWO_LOTS + both.replace("2800", "4200"))
    row = ("2024-03-20", "Dividend", "Assets:Broker 2 VTI {220.00 USD}", "Income:Dividends")
    said = _follow(ledger, lambda: _add(ledger, row))
    assert 'so "-5 VTI {220.00 USD}" there no longer says' in said[2]
    assert said[4:] == ["  Assets:Broker  -5 VTI {220.00 USD, 2024-04-15} @ 280.00 USD"]


def test_a_posting_that_names_its_lot_in_full_stays(tmp_path: Path) -> None:
    """More of that very lot leaves some of it over, which the `{}` beside it then can take too."""
    both = _sell("2024-11-15", "10", "{200.00 USD, 2024-02-15}").replace(
        "  Assets:Bank", "  Assets:Broker  -5 VTI {} @ 280.00 USD\n  Assets:Bank"
    )
    ledger = _write(tmp_path, TWO_LOTS + both.replace("2800", "4200"))
    row = ("2024-02-15", "Vest", "Assets:Broker 2 VTI {200.00 USD}", "Income:Dividends")
    said = _follow(ledger, lambda: _add(ledger, row))
    assert 'so "-5 VTI {}" there no longer says which lot it takes. ' in said[2]
    assert said[4:] == ["  Assets:Broker  -5 VTI {220.00 USD, 2024-04-15} @ 280.00 USD"]


def test_both_postings_that_are_left_open_are_edited(tmp_path: Path) -> None:
    both = _sell("2024-11-15", "10", "{2024-02-15}").replace(
        "  Assets:Bank", "  Assets:Broker  -5 VTI {220.00 USD} @ 280.00 USD\n  Assets:Bank"
    )
    ledger = _write(tmp_path, TWO_LOTS + both.replace("2800", "4200"))
    rows = [
        ("2024-02-15", "Vest", "Assets:Broker 1 VTI {201.00 USD}", "Income:Dividends"),
        ("2024-03-20", "Dividend", "Assets:Broker 1 VTI {220.00 USD}", "Income:Dividends"),
    ]
    said = _follow(ledger, lambda: _bulk(ledger, *rows))
    assert 'so "-10 VTI {2024-02-15}" and "-5 VTI {220.00 USD}" there no longer say which lots they take. ' in said[1]
    assert [line for _, line, _ in _ways(said)[0]] == [16, 17]


def test_a_lot_at_a_cost_in_another_currency(tmp_path: Path) -> None:
    ledger = _write(tmp_path, BOUGHT + USED)
    said = _follow(
        ledger, lambda: _add(ledger, ("2024-03-20", "Vest", "Assets:Broker 2 VTI {180.00 EUR}", "Income:Dividends"))
    )
    assert "Failed to categorize posting" in said[1]


def test_a_short_covered_late(tmp_path: Path) -> None:
    short = _entry("2024-02-15", "Short", "Assets:Broker  -10 VTI {200.00 USD}", "Assets:Bank")
    cover = _entry(
        "2024-11-15", "Cover", "Assets:Broker  10 VTI {} @ 180.00 USD", "Assets:Bank  -1800.00 USD", "Income:Gains"
    )
    ledger = _write(tmp_path, OPENS + short + cover)
    row = ("2024-03-20", "Short", "Assets:Broker -2 VTI {210.00 USD}", "Assets:Bank")
    said = _follow(ledger, lambda: _add(ledger, (row[0], "Another", *row[2:])))
    assert "This write adds -2 VTI {210.00 USD, 2024-03-20} to Assets:Broker" in said[2]


def test_the_old_sale_in_another_file(tmp_path: Path) -> None:
    ledger = _write(tmp_path, TWO_LOTS, sales=_sell("2024-11-15", "15") + _sell("2024-12-15", "3"))
    ledger.write_text(ledger.read_text() + _buy("2024-12-01", "3", "{300.00 USD}"))
    said = _follow(ledger, lambda: _add(ledger, DIVIDEND))
    assert "before 2 transactions that booked until now, so they no longer say which lots they take." in said[3]
    assert "Name the lots they take today, so that their gains stay as they are, then run" in said[3]
    # The first edit adds a line, so the other comes before it.
    assert said[3].endswith("again. Edit from the last line up, as here, so that the line numbers stay right.")
    assert [line for line in said if line.startswith("In place of")] == [
        "In place of sales.bean:6, in the sale dated 2024-12-15, write:",
        "In place of sales.bean:2, in the sale dated 2024-11-15, write:",
    ]


@pytest.mark.parametrize("name", ["old.bean.gpg", "old.bean"])
def test_the_old_sale_in_an_encrypted_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, name: str) -> None:
    plain = tmp_path / "plain" / name
    plain.parent.mkdir()
    plain.write_text(_sell("2024-11-15", "15"))
    encrypted = name.endswith(".gpg")
    (tmp_path / name).write_bytes(b"\x85\x01\x0c\x00\xff ciphertext" if encrypted else plain.read_bytes())
    gpg = tmp_path / "bin" / "gpg"
    gpg.parent.mkdir()
    gpg.write_text(
        f'#!/bin/sh\nfor arg; do last=$arg; done\nexec /bin/cat {shlex.quote(str(plain.parent))}/"${{last##*/}}"\n'
    )
    gpg.chmod(0o755)
    monkeypatch.setenv("PATH", f"{gpg.parent}:/usr/bin:/bin")
    ledger = _write(tmp_path, f'include "{name}"\n' + TWO_LOTS)

    said = _add(ledger, DIVIDEND)

    assert said[3:] == [
        f"In place of {name}:2, write:",
        "  Assets:Broker  -10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD",
        "  Assets:Broker  -5 VTI {220.00 USD, 2024-04-15} @ 280.00 USD",
    ]


@pytest.mark.parametrize("sales", [2, 20, 27])
def test_many_later_sales_are_named_twenty_at_a_time(tmp_path: Path, sales: int) -> None:
    days = [str(date(2024, 5, 1) + timedelta(n)) for n in range(sales)]
    ledger = _write(tmp_path, BOUGHT + "".join(_sell(day, "0.2") for day in days))
    said = _follow(ledger, lambda: _add(ledger, DIVIDEND), runs=1 if sales <= 20 else 2)
    assert len(_ways(said)[0]) == min(sales, 20)
    capped = f"These are the first 20 of {sales}: that command then names the next."
    assert [capped] * (sales > 20) == re.findall(r"These are.*next\.", "\n".join(said))


METHODS = {  # the method, the lots, the lot added, the gain that the sale then makes
    "FIFO": ("{200.00 USD}", "{150.00 USD, 2024-02-01}", "-850.00"),
    "LIFO": ("{200.00 USD}", "{170.00 USD, 2024-03-01}", "-830.00"),
    "HIFO": ("{200.00 USD}", "{300.00 USD, 2024-03-01}", "-700.00"),
}


@pytest.mark.parametrize("way", [0, 1])
@pytest.mark.parametrize("method", METHODS)
def test_a_typed_gain_has_two_ways_on_where_the_method_picks_the_lots(tmp_path: Path, method: str, way: int) -> None:
    cost, lot, gain = METHODS[method]
    opens = OPENS.replace("Assets:Broker", f'Assets:Broker "{method}"')
    ledger = _write(tmp_path, opens + _buy("2024-02-15", "10", cost) + _sell("2024-11-15", "10", gain="  -800.00 USD"))
    before = _booked(ledger)
    row = ("2024-03-20", "Vest", f"Assets:Broker 1 VTI {lot}", "Income:Dividends")

    said = _add(ledger, row)

    assert re.fullmatch(r"main.bean:12: Transaction does not balance: \(-?\d+.00 USD\)", said[1])
    assert said[2] == (
        f"This write adds 1 VTI {lot} to Assets:Broker before the sale at main.bean:12 "
        f'"Sell 2024-11-15" dated 2024-11-15, which under {method} booking then takes other lots than until now and no '
        f"longer balances. Do one of two things, {AGAIN}. So that its gain stays as it is, name the lot it takes today."
    )
    assert said[3:] == [
        "In place of main.bean:13, write:",
        "  Assets:Broker  -10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD",
        f"Or state the gain that {method} booking now makes.",
        "In place of main.bean:15, write:",
        f"  Income:Gains  {gain} USD",
    ]
    _edit(ledger, _ways(said)[way])
    assert _add(ledger, row) == []
    assert (_booked(ledger)["Sell 2024-11-15"] == before["Sell 2024-11-15"]) is (way == 0)


OLDER = ("2024-02-01", "Vest", "Assets:Broker 1 VTI {150.50 USD}", "Income:Dividends")
STATED = {  # the cost of the lot added, what the sale states beside its cash, and what is offered there
    "to the cents": ("150.50", ["Income:Gains  -800.00 USD"], ["  Income:Gains  -849.50 USD"]),
    "to the dollar": ("150.50", ["Income:Gains  -800 USD ; long"], ["  Income:Gains  -849.50 USD ; long"]),
    "a cost with more places": ("142.857143", ["Income:Gains  -800.00 USD"], ["  Income:Gains  -857.14 USD"]),
    "two gains": ("150.50", ["Income:Gains  -500.00 USD", "Income:Gains  -300.00 USD"], []),
    "an income of another kind": (
        "150.50",
        ["Expenses:Fees  -800.00 USD", "Assets:Bank  5.00 EUR", "Income:Dividends  -5.00 EUR"],
        [],
    ),
}


@pytest.mark.parametrize("case", STATED)
def test_a_gain_is_offered_only_where_one_posting_states_it(tmp_path: Path, case: str) -> None:
    cost, legs, offered = STATED[case]
    sale = _sell("2024-11-15", "10").replace("  Income:Gains\n", "".join(f"  {leg}\n" for leg in legs))
    ledger = _write(tmp_path, FIFO + _buy("2024-02-15", "10", "{200.00 USD}") + sale)
    row = (*OLDER[:2], OLDER[2].replace("150.50", cost), OLDER[3])
    said = _follow(ledger, lambda: _add(ledger, row))
    assert said[7:] == offered
    assert (f"{STAYS}." in said[2]) is not offered


def test_units_used_up_have_no_gain_to_state(tmp_path: Path) -> None:
    gift = _entry(
        "2024-11-15", "Gift", "Assets:Broker  -10 VTI {}", "Expenses:Used  2100.00 USD", "Income:Gains  -100.00 USD"
    )
    ledger = _write(tmp_path, FIFO + _buy("2024-02-15", "10", "{200.00 USD}") + gift)
    said = _follow(ledger, lambda: _add(ledger, OLDER))
    assert "before the transaction at main.bean:12" in said[2] and len(said) == 5
    assert said[2].endswith(f"Name the lot it takes today, so that it books as it did, {AGAIN}.")


def test_a_ledger_whose_income_has_another_name(tmp_path: Path) -> None:
    content = FIFO + _buy("2024-02-15", "10", "{200.00 USD}") + _sell("2024-11-15", "10", gain="  -800.00 USD")
    content = 'option "name_income" "Revenue"\n' + content.replace("Income:", "Revenue:")
    said = _add(_write(tmp_path, content), (*OLDER[:3], "Revenue:Dividends"))
    assert said[-1] == "  Revenue:Gains  -849.50 USD"


@pytest.mark.parametrize(
    ("method", "days", "lots"),
    [
        ("FIFO", ("2024-03-01", "2024-02-01"), ("1 VTI {160.00 USD", "1 VTI {150.00 USD")),
        ("LIFO", ("2024-02-01", "2024-03-01"), ("1 VTI {160.00 USD", "1 VTI {150.00 USD")),
        ("HIFO", ("2024-02-01", "2024-03-01"), ("1 VTI {160.00 USD", "1 VTI {300.00 USD")),
        ("STRICT_WITH_SIZE", ("2024-02-01", "2024-02-02"), ("3 VTI {160.00 USD", "10 VTI {150.00 USD")),
    ],
)
def test_only_the_row_whose_lot_the_method_takes_is_refused(
    tmp_path: Path, method: str, days: tuple[str, str], lots: tuple[str, str]
) -> None:
    opens = OPENS.replace("Assets:Broker", f'Assets:Broker "{method}"')
    sale = _sell("2024-11-15", "10", gain="  -800.00 USD")
    ledger = _write(tmp_path, opens + _buy("2024-02-15", "10", "{200.00 USD}") + sale)
    rows = [
        (day, f"Vest {day}", f"Assets:Broker {lot}}}", "Income:Dividends") for day, lot in zip(days, lots, strict=True)
    ]
    said = _bulk(ledger, *rows, partial=True)
    assert said[0] == "Added 1 of 2 transactions; 1 row was rejected."
    assert said[1].startswith("Row 2: ") and f"Row 2 of this batch adds {lots[1]}, {days[1]}}} to" in said[1]


def test_a_lot_that_an_earlier_sale_takes_is_why_a_later_one_shifts(tmp_path: Path) -> None:
    # The sale of October leaves its gain blank and takes the vest, so the next one has to take more of the old lot.
    content = FIFO + _buy("2024-02-15", "4", "{200.00 USD}") + _buy("2024-02-16", "6", "{210.00 USD}")
    content += _sell("2024-10-15", "4") + _sell("2024-11-15", "4", gain="  -280.00 USD")
    ledger = _write(tmp_path, content)
    rows = [("2024-03-01", "Later", "Assets:Broker 1 VTI {160.00 USD}", "Income:Dividends"), OLDER]
    said = _bulk(ledger, *rows)
    assert said[1].startswith("Row 2: ")
    assert "Row 2 of this batch adds 1 VTI {150.50 USD, 2024-02-01} to Assets:Broker before 2 trans" in said[1]
    before = _booked(ledger)
    _edit(ledger, _ways(said)[0])
    assert _bulk(ledger, *rows) == []
    assert {title: legs for title, legs in _booked(ledger).items() if title in before} == before


def test_a_sale_that_the_lot_never_reaches_is_left_alone(tmp_path: Path) -> None:
    # Under LIFO booking the sale of November takes the lot of June, whichever the two of May take.
    content = OPENS.replace("Assets:Broker", 'Assets:Broker "LIFO"') + _buy("2024-02-15", "10", "{200.00 USD}")
    content += "".join(_sell(f"2024-05-{day}", "4", gain="  -320.00 USD") for day in (15, 16))
    content += _buy("2024-06-01", "10", "{210.00 USD}") + _sell("2024-11-15", "4", gain="  -280.00 USD")
    ledger = _write(tmp_path, content)
    said = _follow(ledger, lambda: _add(ledger, ("2024-03-20", *DIVIDEND[1:])))
    assert [line for _, line, _ in _ways(said)[0]] == [13, 17]


def test_a_sale_by_its_cost_is_left_alone_where_all_the_later_ones_are_named(tmp_path: Path) -> None:
    content = FIFO + _buy("2024-02-15", "10", "{200.00 USD}")
    content += "".join(_sell(f"2024-05-{day}", "0.2", gain="  -16.00 USD") for day in range(11, 19))
    content += _sell("2024-06-15", "1", "{200.00 USD}", gain="  -80.00 USD")
    ledger = _write(tmp_path, content)
    row = ("2024-02-01", "Vest", "Assets:Broker 0.3 VTI {150.50 USD}", "Income:Dividends")
    said = _follow(ledger, lambda: _add(ledger, row))
    assert len(_ways(said)[0]) == 8


def test_an_edit_that_adds_a_line_ahead_of_the_next_sale(tmp_path: Path) -> None:
    # The next sale fails only once this one names its two lots, and then at a line further down.
    content = (
        FIFO
        + _buy("2024-02-15", "4", "{200.00 USD}")
        + _buy("2024-02-16", "6", "{210.00 USD}")
        + _sell("2024-10-15", "5", gain="  -390.00 USD")
        + _sell("2024-11-15", "5", gain="  -350.00 USD")
    )
    ledger = _write(tmp_path, content)
    said = _follow(ledger, lambda: _add(ledger, OLDER))
    named, stated = _ways(said)
    assert [(line, len(texts)) for _, line, texts in named] == [(20, 1), (16, 2)]
    assert [line for _, line, _ in stated] == [18]
    assert "until they are answered too" not in said[2]


def test_a_small_lot_that_would_reach_each_sale_in_turn(tmp_path: Path) -> None:
    # Naming the lot of one sale leaves the new one to the next, so all of them are named at once.
    days = [str(date(2024, 5, 1) + timedelta(n)) for n in range(26)]
    content = FIFO + _buy("2024-02-15", "10", "{200.00 USD}")
    content += "".join(_sell(day, "0.2", gain="  -16.00 USD") for day in days)
    row = ("2024-02-01", "Vest", "Assets:Broker 0.5 VTI {250.00 USD}", "Income:Dividends")
    ledger = _write(tmp_path, content)
    said = _follow(ledger, lambda: _add(ledger, row), runs=2)
    assert "before 26 transactions that booked until now, which under FIFO booking can then take other lots" in "".join(
        said
    )
    named, stated = _ways(said)
    assert (len(named), len(stated)) == (20, 3)
    assert "Or state the gains that FIFO booking now makes." in said

    ledger.write_text(content)
    _edit(ledger, stated)
    assert _add(ledger, row) == []
    _booked(ledger)


@pytest.mark.parametrize("way", [0, 1])
def test_a_sale_with_a_blank_gain_that_the_edits_would_move_is_named_too(tmp_path: Path, way: int) -> None:
    # The first sale takes the vest, and once it names its own lot, the second would without a word.
    content = (
        FIFO
        + _buy("2024-02-15", "10", "{200.00 USD}")
        + _sell("2024-05-15", "4", gain="  -320.00 USD")
        + _sell("2024-06-15", "4")
    )
    ledger = _write(tmp_path, content)
    before = _booked(ledger)
    said = _add(ledger, OLDER)
    assert (
        "before 2 transactions that booked until now, which under FIFO booking can then take other lots, and those "
        f"that state every amount no longer balance. Do one of two things, {AGAIN}. So that their gains stay as they "
        "are, name the lots they take today."
    ) in said[2]
    assert [[line for _, line, _ in edits] for edits in _ways(said)] == [[13, 17], [15]]
    _edit(ledger, _ways(said)[way])
    assert _add(ledger, OLDER) == []
    after = _booked(ledger)
    assert after["Sell 2024-06-15"] == before["Sell 2024-06-15"]
    assert (after["Sell 2024-05-15"] == before["Sell 2024-05-15"]) is (way == 0)


@pytest.mark.parametrize("way", [0, 1])
def test_many_typed_gains_are_named_or_stated_twenty_at_a_time(tmp_path: Path, way: int) -> None:
    days = [str(date(2024, 5, 1) + timedelta(n)) for n in range(23)]
    sales = "".join(_sell(day, "0.2", gain="  -16.00 USD") for day in days)
    ledger = _write(tmp_path, FIFO + _buy("2024-02-15", "10", "{200.00 USD}") + sales)
    before = _booked(ledger)
    row = ("2024-02-01", "Vest", "Assets:Broker 9 VTI {150.00 USD}", "Income:Dividends")
    said = _add(ledger, row)
    assert [len(edits) for edits in _ways(said)] == [20, 20]
    capped = "These are the first 20 of 23: that command then names the next."
    assert capped in said[2] and f"Or state the gains that FIFO booking now makes. {capped}" in said
    _edit(ledger, _ways(said)[way])
    said = _add(ledger, row)
    assert [len(edits) for edits in _ways(said)] == [3, 3]
    _edit(ledger, _ways(said)[way])
    assert _add(ledger, row) == []
    after = _booked(ledger)
    assert all((after[title] == legs) is (way == 0) for title, legs in before.items() if title.startswith("Sell"))


def test_a_blank_gain_is_worked_out_again_and_the_write_is_made(tmp_path: Path) -> None:
    ledger = _write(tmp_path, FIFO + SOLD.removeprefix(OPENS))
    before = _booked(ledger)
    assert _add(ledger, ("2024-02-01", "Vest", "Assets:Broker 1 VTI {150.00 USD}", "Income:Dividends")) == []
    assert _booked(ledger)["Sell 2024-11-15"] != before["Sell 2024-11-15"]


def test_booking_by_size_takes_the_lot_of_that_size(tmp_path: Path) -> None:
    opens = OPENS.replace("Assets:Broker", 'Assets:Broker "STRICT_WITH_SIZE"')
    content = opens + _buy("2024-02-15", "10", "{200.00 USD}") + _sell("2024-11-15", "10", gain="  -800.00 USD")
    ledger = _write(tmp_path, content)
    assert _add(ledger, DIVIDEND) == []  # of another size
    ledger.write_text(content)
    said = _follow(
        ledger, lambda: _add(ledger, ("2024-02-01", "Vest", "Assets:Broker 10 VTI {150.00 USD}", "Income:Dividends"))
    )
    assert "which under STRICT_WITH_SIZE booking then takes other lots" in said[2]


def test_no_lot_added_changes_what_is_booked_with_no_method(tmp_path: Path) -> None:
    opens = OPENS.replace("Assets:Broker", 'Assets:Broker "NONE"')
    ledger = _write(
        tmp_path, opens + _buy("2024-02-15", "10", "{200.00 USD}") + _sell("2024-11-15", "10", gain="  -800.00 USD")
    )
    before = _booked(ledger)
    assert _add(ledger, DIVIDEND) == []
    assert _booked(ledger)["Sell 2024-11-15"] == before["Sell 2024-11-15"]


SPLIT = ("2024-06-01", "Split", "Assets:Broker -10 VTI {200.00 USD}", "Assets:Broker 20 VTI {100.00 USD, 2024-02-15}")


def test_a_split_entered_late_leaves_only_the_gains_to_state(tmp_path: Path) -> None:
    sales = _sell("2024-11-15", "4", gain="  -320.00 USD") + _sell("2024-12-15", "6", gain="  -480.00 USD")
    ledger = _write(tmp_path, BOUGHT + sales)
    said = _add(ledger, SPLIT)
    assert said[3] == (
        "This write adds 20 VTI {100.00 USD, 2024-02-15} to Assets:Broker and takes 10 VTI {200.00 USD, 2024-02-15} "
        "out of Assets:Broker before 2 transactions that booked until now, which can then take other lots and no "
        f"longer balance. State the gains they now make, {AGAIN}."
    )
    assert [texts for _, _, texts in _ways(said)[0]] == [["Income:Gains  -720.00 USD"], ["Income:Gains  -1080.00 USD"]]
    _edit(ledger, _ways(said)[0])
    assert _add(ledger, SPLIT) == []
    _booked(ledger)


def test_a_split_before_many_sales_states_their_gains_twenty_at_a_time(tmp_path: Path) -> None:
    days = [str(date(2024, 7, 1) + timedelta(n)) for n in range(21)]
    ledger = _write(tmp_path, BOUGHT + "".join(_sell(day, "0.2", gain="  -16.00 USD") for day in days))
    said = _add(ledger, SPLIT)
    assert said[2].endswith(f"{AGAIN}. These are the first 20 of 21: that command then names the next.")
    _edit(ledger, _ways(said)[0])
    said = _add(ledger, SPLIT)
    assert "These are" not in said[2] and len(_ways(said)[0]) == 1
    _edit(ledger, _ways(said)[0])
    assert _add(ledger, SPLIT) == []


def test_a_wash_sale_whose_lot_is_sold_first_states_its_gain(tmp_path: Path) -> None:
    content = FIFO + _buy("2024-02-15", "10", "{200.00 USD}") + _buy("2024-02-16", "10", "{210.00 USD}")
    wash = _entry(
        "2024-11-15",
        "Wash",
        "Assets:Broker  -10 VTI {} @ 280.00 USD",
        "Assets:Broker  10 VTI {285.00 USD}",
        "Assets:Bank  -50.00 USD",
        "Income:Gains  -800.00 USD",
    )
    ledger = _write(tmp_path, content + wash)
    row = ("2024-10-15", "Sold", "Assets:Broker -1 VTI {} @ 270 USD", "Assets:Bank 270 USD", "Income:Gains")
    said = _add(ledger, row)
    assert said[2] == (
        "This write takes 1 VTI {200.00 USD, 2024-02-15} out of Assets:Broker before the sale at main.bean:15 "
        '"Wash" dated 2024-11-15, which under FIFO booking then takes other lots than until now and no longer '
        f"balances. State the gain that FIFO booking now makes, {AGAIN}."
    )
    assert said[3:] == ["In place of main.bean:19, write:", "  Income:Gains  -790.00 USD"]
    _edit(ledger, _ways(said)[0])
    assert _add(ledger, row) == []


def test_a_lot_that_another_old_sale_then_takes(tmp_path: Path) -> None:
    lots = ((15, "200.00"), (16, "210.00"), (17, "220.00"))
    content = FIFO + "".join(_buy(f"2024-02-{day}", "10", f"{{{cost} USD}}") for day, cost in lots)
    ledger = _write(tmp_path, content + _sell("2024-11-15", "10") + _sell("2024-12-15", "10", "{210.00 USD}"))
    row = ("2024-10-15", "Sold", "Assets:Broker -10 VTI {} @ 270 USD", "Assets:Bank 2700 USD", "Income:Gains")
    said = _add(ledger, row)
    assert "No position matches" in said[1]
    assert said[2].endswith(
        "Assets:Broker no longer holds 10 VTI {210.00 USD, 2024-02-16} on 2024-12-15, so that sale has no such lot to "
        "sell. Leave this change out, or change that sale to match."
    )


def test_a_sale_that_can_name_its_lots_once_the_one_before_it_does(tmp_path: Path) -> None:
    # Of two lots alike but for a label, the one without it can be named when the other is used up.
    lots = _entry("2024-02-09", "Grant", 'Assets:Broker  6 VTI {178.00 USD, "a"}', "Assets:Bank")
    lots += _buy("2024-02-09", "9", "{178.00 USD}")
    sales = _sell("2024-03-11", "4") + _sell("2024-03-31", "7", gain="  -714.00 USD")
    ledger = _write(tmp_path, OPENS.replace("Assets:Broker", 'Assets:Broker "HIFO"') + lots + sales)
    row = ("2024-02-20", "Vest", "Assets:Broker 5 VTI {397.00 USD}", "Income:Dividends")
    said = _follow(ledger, lambda: _add(ledger, row))
    assert [texts for _, _, texts in _ways(said)[0]] == [
        [
            'Assets:Broker  -2 VTI {178.00 USD, 2024-02-09, "a"} @ 280.00 USD',
            "Assets:Broker  -5 VTI {178.00 USD, 2024-02-09} @ 280.00 USD",
        ],
        ['Assets:Broker  -4 VTI {178.00 USD, 2024-02-09, "a"} @ 280.00 USD'],
    ]


def test_a_gain_is_stated_as_it_is_with_what_is_told(tmp_path: Path) -> None:
    # The first sale could name its lot, but has no error to be told so at: it is booked again, and the gain of the
    # second, whose lot cannot be named beside the grant, is the one it makes with that.
    lots = _buy("2024-02-08", "4", "{200.00 USD}") + _buy("2024-02-09", "9", "{178.00 USD, 2024-02-01}")
    sales = _sell("2024-03-11", "4") + _sell("2024-03-31", "5", gain="  -510.00 USD")
    ledger = _write(tmp_path, OPENS.replace("Assets:Broker", 'Assets:Broker "HIFO"') + lots + sales)
    rows = [
        ("2024-02-01", "Grant", 'Assets:Broker 5 VTI {178.00 USD, "grant"}', "Income:Dividends"),
        ("2024-02-20", "Vest", "Assets:Broker 6 VTI {397.00 USD}", "Income:Dividends"),
    ]
    said = _bulk(ledger, *rows)
    assert [texts for _, _, texts in _ways(said)[0]] == [["Income:Gains  -6.00 USD"]]
    _edit(ledger, _ways(said)[0])
    assert _bulk(ledger, *rows) == []


def test_what_a_row_only_shifts_is_not_laid_to_it(tmp_path: Path) -> None:
    opens = OPENS.replace("Assets:Broker", 'Assets:Broker "LIFO"')
    sale = _sell("2024-11-15", "10", gain="  -800.00 USD")
    ledger = _write(tmp_path, opens + _buy("2024-02-15", "20", "{200.00 USD}") + sale)
    rows = [
        ("2024-02-20", "Sold", "Assets:Broker -5 VTI {} @ 270 USD", "Assets:Bank 1350 USD", "Income:Gains"),
        ("2024-03-20", "Vest", "Assets:Broker 1 VTI {150.00 USD}", "Income:Dividends"),
    ]
    said = _bulk(ledger, *rows)
    assert "Row 2 of this batch adds 1 VTI {150.00 USD, 2024-03-20} to Assets:Broker before the sale" in said[1]


def test_the_gain_of_one_is_stated_as_it_is_once_the_other_names_its_lot(tmp_path: Path) -> None:
    # The older sale can name its lot, which leaves the vest to the younger one, whose own lot the added sale took.
    content = (
        FIFO
        + _buy("2024-02-15", "4", "{200.00 USD}")
        + _buy("2024-02-16", "5", "{210.00 USD}")
        + _sell("2024-10-15", "4", gain="  -320.00 USD")
        + _sell("2024-11-15", "5", gain="  -350.00 USD")
    )
    ledger = _write(tmp_path, content)
    rows = [
        ("2024-02-01", "Vest", "Assets:Broker 3 VTI {100.00 USD}", "Income:Dividends"),
        (
            "2024-09-01",
            "Sale",
            "Assets:Broker -3 VTI {210.00 USD, 2024-02-16} @ 280 USD",
            "Assets:Bank 840 USD",
            "Income:Gains",
        ),
    ]
    said = _bulk(ledger, *rows)
    _edit(ledger, [edit for edit in _ways(said)[0]])
    assert _bulk(ledger, *rows) == []
    booked = _booked(ledger)
    assert ("Income:Gains", "-320.00") in {(leg[0], str(leg[1].number)) for leg in booked["Sell 2024-10-15"]}


def test_a_lot_with_no_label_beside_one_that_has_one_cannot_be_named(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD)
    row = ("2024-02-15", "Vest", 'Assets:Broker 2 VTI {200.00 USD, "grant"}', "Income:Dividends")
    said = _add(ledger, row)
    assert len(said) == 3 and said[2].endswith(
        "there no longer says which lot it takes. The lot it takes today has no label, and Beancount cannot name it "
        "beside one that has a label and the same cost and date. Leave the label out of the new posting, which makes "
        "the two one lot, or label the older one too, where it was bought and in that sale."
    )
    assert _add(ledger, (*row[:2], "Assets:Broker 2 VTI {200.00 USD}", row[3])) == []
    ledger.write_text(
        SOLD.replace("10 VTI {200.00 USD}", '10 VTI {200.00 USD, "old"}').replace("-10 VTI {}", '-10 VTI {"old"}')
    )
    assert _add(ledger, row) == []


TAKEN = {
    "a part of its lot": (BOUGHT + _sell("2024-11-15", "10"), "Assets:Broker -5 VTI {} @ 270.00 USD", "-10 VTI {}"),
    "a lot by its cost": (
        TWO_LOTS + _sell("2024-11-15", "10", "{200.00 USD}"),
        "Assets:Broker -10 VTI {200.00 USD} @ 270.00 USD",
        "-10 VTI {200.00 USD}",
    ),
    "one of the two it all took": (
        TWO_LOTS + _buy("2024-04-16", "1", "{230.00 USD}") + _sell("2024-11-15", "16"),
        "Assets:Broker -10 VTI {200.00 USD} @ 270.00 USD",
        "-16 VTI {}",
    ),
}


@pytest.mark.parametrize("case", TAKEN)
def test_a_sale_entered_late_takes_the_lot_of_another(tmp_path: Path, case: str) -> None:
    content, leg, spec = TAKEN[case]
    ledger = _write(tmp_path, content)
    cash = 270 * int(re.findall(r"-(\d+) VTI", leg)[0])
    said = _add(ledger, ("2024-10-15", "Sold", leg, f"Assets:Bank {cash} USD", "Income:Gains"))
    at = re.match(r"main\.bean:\d+", said[1])
    assert at is not None and re.search("Not enough lots|No position matches|Ambiguous matches", said[1])
    assert said[2:] == [
        f'This write takes the lot out from under the sale at {at[0]} "Sell 2024-11-15" dated 2024-11-15, which sells '
        f'"{spec}" from Assets:Broker: with the proposed transaction "Sold" dated 2024-10-15, Assets:Broker no longer '
        "holds 10 VTI {200.00 USD, 2024-02-15} on 2024-11-15, so that sale has no such lot to sell. Leave this change "
        "out, or change that sale to match."
    ]


def test_a_purchase_that_is_refused_in_turn_is_not_missed(tmp_path: Path) -> None:
    # The sale of March loses its lot, and by its typed gain opens a short, which stops the purchase after it. The
    # units used up last then have no lot either, though this write takes none of theirs.
    content = BOUGHT + _sell("2024-03-15", "10", gain="  -800.00 USD") + _buy("2024-04-15", "5", "{220.00 USD}")
    ledger = _write(tmp_path, content + USED.replace("-10", "-5"))
    said = _add(
        ledger, ("2024-02-20", "Sold", "Assets:Broker -10 VTI {} @ 270.00 USD", "Assets:Bank 2700 USD", "Income:Gains")
    )
    assert [re.sub(r"(?<=:\d\d: ).*", "", line) for line in said[1:]] == ["main.bean:16: ", "main.bean:20: "], said


def test_a_row_dated_after_the_sale_is_no_reason(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD)
    said = _bulk(
        ledger, ("2024-12-01", "Vest", "Assets:Broker 1 VTI {300.00 USD}", "Income:Dividends"), DIVIDEND, partial=True
    )
    assert said[0] == "Added 1 of 2 transactions; 1 row was rejected."
    assert said[1].startswith("Row 2: ") and "Row 2 of this batch adds 0.5 VTI {250.00 USD, 2024-03-20} to" in said[1]


def test_an_error_of_the_text_itself_is_not_laid_to_the_sale_before_it(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD)
    text = _entry(*DIVIDEND) + _entry("2024-12-01", "Rent", "Assets:Bank  -10 USD", "Expenses:Fees  9 USD")
    said = _lines(ledger, lambda: appending.answer(ledger, text))
    assert any("Transaction does not balance: (-1 USD)" in line for line in said)
    advice = next(line for line in said if line.startswith("This write adds"))
    assert 'so "-10 VTI {}" there no longer says which lot it takes. ' in advice
    assert advice.endswith(f"{STAYS}. The other errors here stay until they are answered too.")


def test_units_that_an_entry_took_from_its_account_are_not_read_as_its_own(tmp_path: Path) -> None:
    again = _entry(
        "2024-11-15", "Relabel", "Assets:Broker  -10 VTI {200.00 USD}", "Assets:Broker  10 VTI {200.00 USD, 2024-02-15}"
    )
    said = _add(_write(tmp_path, BOUGHT + again), SPLIT)
    assert said[2].startswith("This write takes the lot out from under") and len(said) == 3


def test_a_first_purchase_entered_late(tmp_path: Path) -> None:
    # The sale had none to take: it made up a cost from its own gain, and opened a short.
    ledger = _write(tmp_path, OPENS + _sell("2024-11-15", "10", gain="  -800.00 USD"))
    bought = [(f"2024-02-1{n}", f"Buy {n}", f"Assets:Broker 10 VTI {{19{n}.00 USD}}", "Assets:Bank") for n in (0, 5)]
    said = _bulk(ledger, *bought)
    assert "It had none to take until now. Name it there, as {190.00 USD, 2024-02-10}, and the gain, then" in said[1]
    said = _add(ledger, bought[0])
    assert said[2].endswith(
        "which had no lot to take until now, and no longer balances with this one. "
        f"State the gain it now makes, {AGAIN}."
    )
    _edit(ledger, _ways(said)[0])
    assert _add(ledger, bought[0]) == []
    assert ("Income:Gains", "-900.00") in {(leg[0], str(leg[1].number)) for leg in _booked(ledger)["Sell 2024-11-15"]}


def test_a_sale_that_did_not_balance_before_is_given_no_edit(tmp_path: Path) -> None:
    # Its gain was wrong already, so there is none to keep as it was filed.
    ledger = _write(tmp_path, BOUGHT + _sell("2024-11-15", "10", gain="  -700.00 USD"))
    said = _add(ledger, DIVIDEND)
    assert said[1].startswith("main.bean:12: ") and _ways(said) == [[]] and "adds" not in "".join(said)


def test_an_entry_that_failed_before_is_told_what_it_was(tmp_path: Path) -> None:
    ledger = _write(tmp_path, BOUGHT + _sell("2024-11-15", "12"))
    at = 'main.bean:12: Not enough lots to reduce "-12 VTI {}": 10 VTI {200.00 USD, 2024-02-15}'
    assert _add(ledger, DIVIDEND) == [
        "The ledger already has 1 error(s); nothing was written. Pass --allow-errors to write anyway.",
        at,
    ]
    assert _add(ledger, DIVIDEND, allow_errors=True) == []


def test_a_ledger_with_an_older_error_too(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD + _entry("2024-12-01", "Typo", "Assets:Bank  -10 USD", "Expenses:Fees  9 USD"))
    said = _add(ledger, DIVIDEND)
    assert said[2] == "main.bean:16: Transaction does not balance: (-1 USD)"
    assert said[3].endswith(f"{STAYS} with --allow-errors for the errors that the ledger had before.")
    tolerant = _add(ledger, DIVIDEND, allow_errors=True)
    assert not any("main.bean:16" in line for line in tolerant)
    assert tolerant[2].endswith(f"{STAYS}.")
    _edit(ledger, _ways(tolerant)[0])
    assert _add(ledger, DIVIDEND, allow_errors=True) == []


def test_a_failing_assertion_below_the_sale_is_not_an_error_of_the_sale(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD + "2024-12-31 balance Assets:Bank 5.00 USD\n")
    said = _add(ledger, DIVIDEND, allow_errors=True)
    assert _ways(said)[0]
    _edit(ledger, _ways(said)[0])
    assert _add(ledger, DIVIDEND, allow_errors=True) == []


def test_another_error_of_the_write_stays(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD + "2024-12-31 balance Assets:Broker 0 VTI\n")
    said = _add(ledger, DIVIDEND)
    assert "The existing assertion at main.bean:16 held at 0 VTI before this write" in "\n".join(said)
    advice = next(line for line in said if line.startswith("This write adds"))
    assert advice.endswith(f"{STAYS}. The other errors here stay until they are answered too.")


RENT = ("2024-12-01", "Rent", "Assets:Bank -10 USD", "Expenses:Fees")
MORE = [
    (f"2024-0{month}-20", f"Dividend {month}", f"Assets:Broker 0.{month} VTI {{250.00 USD}}", "Income:Dividends")
    for month in (3, 5, 6, 8)
]


@pytest.mark.parametrize("partial", [False, True])
def test_bulk_input_names_the_rows_that_bring_the_lots(tmp_path: Path, partial: bool) -> None:
    ledger = _write(tmp_path, BOUGHT + _sell("2024-04-15", "4") + _sell("2024-11-15", "6"))
    rows = [RENT, *MORE]
    said = _bulk(ledger, *rows, partial=partial)

    if partial:
        assert said[0] == "Added 1 of 5 transactions; 4 rows were rejected."
    else:
        assert said[0].endswith("Pass --partial to append the 1 valid row.")
    assert said[1].startswith('Row 2: main.bean:12: Ambiguous matches for "-4 VTI {}"')
    assert (
        "Rows 2, 3, 4 and 5 of this batch add 0.3 VTI {250.00 USD, 2024-03-20}, 0.5 VTI {250.00 USD, 2024-05-20}, "
        "0.6 VTI {250.00 USD, 2024-06-20} and 1 more to Assets:Broker before 2 transactions that booked until now"
    ) in said[1]
    assert said[1].endswith(f"{AGAIN}{ROWS}.")
    assert [line[:14] for line in said[2:6]] == ["In place of ma", "  Assets:Broke"] * 2
    # What to write is given once, under the first row it is for.
    assert [re.sub(r"main.*?; ", "", line) for line in said[6:]] == [
        f"Row {row}: The edits under row 2 are for this row too." for row in (3, 4, 5)
    ]
    _edit(ledger, _ways(said)[0])
    assert _bulk(ledger, *(rows[1:] if partial else rows), partial=partial) == []
    assert sorted(_booked(ledger)) == sorted(
        ["Buy 2024-02-15", "Sell 2024-04-15", "Sell 2024-11-15", *(row[1] for row in rows)]
    )


def test_each_row_of_a_batch_answers_for_its_own(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD)
    unknown = ("2024-12-01", "Rent", "Assets:Bank -10 USD", "Expenses:Rent")
    said = _bulk(ledger, unknown, DIVIDEND, partial=True)
    assert said[0] == "Added 0 of 2 transactions; 2 rows were rejected."
    assert "unknown account 'Expenses:Rent'" in said[1]
    assert said[2].startswith("Row 2: main.bean:12: Ambiguous matches") and "Row 2 of this batch adds" in said[2]
    both = _bulk(
        ledger,
        DIVIDEND,
        ("2024-06-01", "Sold", "Assets:Broker -5 VTI {200.00 USD} @ 270 USD", "Assets:Bank 1350 USD", "Income:Gains"),
        partial=True,
    )
    assert "Row 1 of this batch adds" in both[1]
    assert both[4].startswith("Row 2: ") and 'with the proposed transaction "Sold" dated 2024-06-01' in both[4]


def test_a_batch_beside_an_entry_that_does_not_balance_is_judged_row_by_row(tmp_path: Path) -> None:
    # The scan starts with no row at all, and an error of the ledger was looked up among the rows.
    ledger = _write(
        tmp_path,
        BOUGHT + _sell("2024-11-15", "10", gain="  -700.00 USD") + "2024-12-31 balance Assets:Bank 800.00 USD\n",
    )
    said = _bulk(ledger, RENT, (*RENT[:1], "More", *RENT[2:]), partial=True)
    assert said[0] == "Added 0 of 2 transactions; 2 rows were rejected."


def test_an_import_names_the_rows_that_bring_the_lots(tmp_path: Path) -> None:
    rows = "\n".join(
        _entry(day, f"Reinvested {day}", f"Assets:Broker  {units} VTI {{250.00 USD}}", f"Income:Dividends  {paid} USD")
        for day, units, paid in (("2024-03-20", "0.5", "-125.00"), ("2024-06-20", "0.6", "-150.00"))
    )
    preview = _import(tmp_path, SOLD, rows, account="Assets:Broker")
    data = json.loads(preview.stdout)["data"]
    ledger = tmp_path / "main.bean"
    edit = [f"In place of {ledger}:13, write:", "  Assets:Broker  -10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD"]
    assert [row["status"] for row in data["rows"]] == ["invalid"] * 2
    first, *lines, second = data["validation_errors"]
    assert first.startswith(f"Row 1: {ledger}:12: Ambiguous matches") and lines == edit
    assert "Rows 1 and 2 of this import add 0.5 VTI" in first and first.endswith(f"{AGAIN}.")
    assert second.startswith("Row 2: ") and second.endswith(" The edits under row 1 are for this row too.")
    assert data["rows"][0]["reason"] == " ".join([first.removeprefix("Row 1: "), edit[0], edit[1].strip()])

    applied = _import(tmp_path, SOLD, rows, "--apply", account="Assets:Broker")
    assert applied.exit_code == 1 and json.loads(applied.stderr)["error"]["details"] == data["validation_errors"]
    named = SOLD.replace("  Assets:Broker  -10 VTI {} @ 280.00 USD", edit[1])
    assert _import(tmp_path, named, rows, "--apply", account="Assets:Broker").exit_code == 0


def test_text_appended_as_it_is(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD)
    assert _follow(ledger, lambda: _append(ledger, DIVIDEND))[2].startswith("This write adds 0.5 VTI")


def _update(ledger: Path, *rows: tuple[int, str]) -> list[str]:
    asked = [{"id": f"{ledger}:{line}", "account": account} for line, account in rows]
    if len(asked) == 1:
        return _lines(ledger, lambda: updating.answer(ledger, "transaction", asked[0], apply=True))
    return _lines(ledger, lambda: updating.answer(ledger, "transactions", {"rows": asked}, apply=True))


@pytest.mark.parametrize("batch", [False, True])
def test_an_update_that_moves_a_lot_ahead_of_the_sale(tmp_path: Path, batch: bool) -> None:
    dividend = _entry("2024-03-20", "Dividend", "Assets:Other  0.5 VTI {250.00 USD}", "Income:Dividends")
    # Written after the sale that it comes before, so the lines added there move it.
    ledger = _write(tmp_path, TWO_LOTS + _sell("2024-11-15", "15") + dividend + _entry(*RENT))
    moves = [(19, "Assets:Other=Assets:Broker"), *([(22, "Expenses:Fees=Expenses:Used")] * batch)]
    said = _update(ledger, *moves)
    advice = next(line for line in said if " adds " in line)
    assert advice.startswith(
        'The transaction rewritten at main.bean:19 "Dividend" dated 2024-03-20 adds 0.5 VTI {250.00 USD, 2024-03-20} '
        "to Assets:Broker before the sale at main.bean:15"
    )
    assert advice.endswith(f"{AGAIN}{ROWS * batch}. The transaction at main.bean:19 is then at line 20.")
    _edit(ledger, _ways(said)[0])
    command = ("update", "transaction", "--id", f"{ledger}:20", "--account", moves[0][1], "--apply")
    again = _bea(tmp_path, "--file", str(ledger), *command)
    assert again.returncode == 0, again.stderr
    assert re.search(r"Assets:Broker +0\.5 VTI \{250\.00 USD\}", ledger.read_text())


def test_an_update_that_gives_the_units_back(tmp_path: Path) -> None:
    lots = _buy("2024-02-01", "1", "{150.00 USD}") + _buy("2024-02-01", "1", "{150.00 USD}", "Assets:Other")
    used = _entry("2024-02-10", "Used", "Assets:Broker  -1 VTI {}", "Expenses:Used")
    sale = _buy("2024-02-15", "10", "{200.00 USD}") + _sell("2024-11-15", "10", gain="  -800.00 USD")
    ledger = _write(tmp_path, FIFO + lots + used + sale)
    said = _update(ledger, (15, "Assets:Broker=Assets:Other"))
    assert said[2].startswith(
        'The transaction rewritten at main.bean:15 "Used" dated 2024-02-10 adds 1 VTI {150.00 USD, 2024-02-01} to '
        "Assets:Broker before the sale at main.bean:21"
    )
    assert [texts for way in _ways(said) for _, _, texts in way] == [
        ["Assets:Broker  -10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD"],
        ["Income:Gains  -850.00 USD"],
    ]


def test_a_sale_that_the_same_batch_retargets_is_given_no_edit(tmp_path: Path) -> None:
    # Its line stands for the account it had, which the batch is changing.
    content = OPENS.replace("Assets:Broker", 'Assets:Broker "FIFO"').replace("Assets:Other", 'Assets:Other "FIFO"')
    content += _entry("2024-02-01", "Vest", "Assets:Other  1 VTI {150.00 USD}", "Income:Dividends")
    content += _buy("2024-02-15", "10", "{200.00 USD}") + _buy("2024-02-16", "10", "{210.00 USD}", "Assets:Other")
    content += _sell("2024-05-15", "4", gain="  -320.00 USD") + _sell("2024-06-15", "4")
    ledger = _write(tmp_path, content)
    said = _update(ledger, (9, "Assets:Other=Assets:Broker"), (22, "Assets:Broker=Assets:Other"))
    assert "Row 1: " in said[1] and [line for _, line, _ in _ways(said)[0]] == [19]


def test_an_update_that_takes_the_lot_of_one_sale_and_shifts_the_next(tmp_path: Path) -> None:
    content = FIFO + _buy("2024-02-15", "10", "{200.00 USD}") + _buy("2024-02-16", "5", "{230.00 USD}")
    content += _sell("2024-03-15", "12") + _buy("2024-04-15", "20", "{220.00 USD}")
    ledger = _write(tmp_path, content + _sell("2024-11-15", "8", gain="  -450.00 USD"))
    said = _update(ledger, (9, "Assets:Broker=Assets:Other"))
    # The first has no lot left and is told so once; the gain is still a way on for the other.
    assert sum("main.bean:15 " in line for line in said) == 1
    assert any("Do one of two things" in line for line in said) and len(_ways(said)) == 2


def _loads(monkeypatch: pytest.MonkeyPatch) -> list[tuple[list[Any], list[Any]]]:
    """The entries and errors of each load from now on."""
    loads = []
    load_file = managed_load.load_file

    def kept(*args: Any, **kw: Any) -> Any:
        loaded = load_file(*args, **kw)
        loads.append((loaded[0], loaded[1]))
        return loaded

    monkeypatch.setattr(managed_load, "load_file", kept)
    return loads


TWO_SALES = BOUGHT + _sell("2024-10-15", "4") + _sell("2024-11-15", "6")
LOADS = {  # with the write, before it, and with the edits where there are some
    "a lot added": (TWO_SALES, DIVIDEND, 2, 3),
    "a lot taken": (
        TWO_SALES,
        (
            "2024-03-20",
            "Sold",
            "Assets:Broker -5 VTI {200.00 USD} @ 270.00 USD",
            "Assets:Bank 1350 USD",
            "Income:Gains",
        ),
        0,
        2,
    ),
    # The first sale cannot name its lot beside the grant, so the edit of the second is tried again by itself.
    "a lot like one that is held": (
        BOUGHT + _sell("2024-05-15", "10") + _buy("2024-06-01", "5", "{220.00 USD}") + _sell("2024-11-15", "5"),
        ("2024-02-15", "Grant", 'Assets:Broker 2 VTI {200.00 USD, "grant"}', "Income:Dividends"),
        1,
        5,  # one is for the labels of the ledger, which a label in the command is compared with
    ),
    # The sale of July takes the new lot without a word, and has none left to name.
    "a lot split": (
        OPENS
        + _buy("2024-02-15", "4", "{200.00 USD}")
        + _sell("2024-07-15", "4")
        + _buy("2024-08-15", "10", "{220.00 USD}")
        + _sell("2024-11-15", "10"),
        ("2024-06-01", "Split", "Assets:Broker -4 VTI {200.00 USD}", "Assets:Broker 8 VTI {100.00 USD, 2024-02-15}"),
        1,
        3,
    ),
}


@pytest.mark.parametrize("case", LOADS)
def test_the_edits_cost_one_more_load(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, case: str) -> None:
    content, row, edits, expected = LOADS[case]
    ledger = _write(tmp_path, content)
    loads = _loads(monkeypatch)
    said = _add(ledger, row)
    assert len(said) > 1 and len(_ways(said)[0]) == edits
    assert len(loads) == expected


def test_no_line_is_given_that_could_not_be_tried(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    ledger = _write(tmp_path, SOLD)
    load_file = managed_load.load_file

    def load(root: Path, *args: Any, **kw: Any) -> Any:
        if "-10 VTI {200.00 USD, 2024-02-15}" in Path(root).read_text():
            raise protocol.LedgerError("not this one")
        return load_file(root, *args, **kw)

    monkeypatch.setattr(managed_load, "load_file", load)
    said = _add(ledger, DIVIDEND)
    assert len(said) == 3 and said[2].endswith(" Leave this change out, or change that sale to match.")


def test_the_edits_are_tried_beside_the_other_files_of_a_batch(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    dividend = _entry("2024-03-20", "Dividend", "Assets:Other  0.5 VTI {250.00 USD}", "Income:Dividends")
    ledger = _write(tmp_path, SOLD, a=_entry(*RENT), b=dividend)
    rows = [("a", "Expenses:Fees=Expenses:Used"), ("b", "Assets:Other=Assets:Broker")]
    asked = [{"id": f"{tmp_path / name}.bean:1", "account": account} for name, account in rows]
    loads = _loads(monkeypatch)
    said = _lines(ledger, lambda: updating.answer(ledger, "transactions", {"rows": asked}, apply=True))
    assert _ways(said)[0]
    tried = []
    for entries, errors in loads:
        booked = {entry.narration: entry for entry in entries if isinstance(entry, Transaction)}
        if not errors and booked["Dividend"].postings[0].account == "Assets:Broker":
            tried.append(booked["Rent"].postings[1].account)
    assert "Expenses:Used" in tried


def _generated(pick: random.Random) -> tuple[str, list[Row]]:
    """A ledger's lots, sales and units used up, each kept only where the ledger loads, and what was forgotten."""
    method = pick.choice(["", "", ' "FIFO"', ' "LIFO"', ' "HIFO"', ' "STRICT_WITH_SIZE"'])
    content = OPENS.replace("Assets:Broker", f"Assets:Broker{method}")
    costs, day = [f"{pick.randint(100, 400)}.00" for _ in range(3)], date(2024, 1, 10)

    def bought(when: date) -> str:
        label = pick.choice(["", "", "", ', "a"', ', "b"'])
        total = pick.choice(
            [f"{{{pick.choice(costs)} USD{label}}}"] * 4 + [f"{{{{{pick.randint(100, 4000)} USD{label}}}}}"]
        )
        return f"Assets:Broker  {pick.randint(1, 9)} VTI {total}"

    for number in range(pick.randint(3, 9)):
        day += timedelta(pick.choice([0, 1, 20, 30]))
        for _ in range(5):
            units, spec = pick.randint(1, 12), pick.choice(["{}"] * 4 + [f"{{{pick.choice(costs)} USD}}"])
            text = pick.choice(
                [
                    _entry(str(day), f"Old {number}", bought(day), "Assets:Bank"),
                    _sell(str(day), str(units), spec).replace("Sell", f"Old {number} sell"),
                    _entry(str(day), f"Old {number}", f"Assets:Broker  -{units} VTI {spec}", "Expenses:Used"),
                ]
            )
            entries, errors, _ = loader.load_string(content + text)
            held = realization.compute_balance(realization.realize(entries))
            if not errors and not any(lot.cost is not None and lot.units.number < 0 for lot in held):
                content += text
                break
    rows = []
    for number in range(pick.choice([1, 1, 2])):
        when = date(2024, 1, 10) + timedelta(pick.randint(0, max(1, (day - date(2024, 1, 10)).days)))
        rows.append(
            (str(when), f"Forgotten {number}", bought(when).replace("{{", "{").replace("}}", "}"), "Income:Dividends")
        )
    return content, rows


@pytest.mark.parametrize("group", range(8))
def test_what_is_said_of_any_ledger_leads_to_the_write(tmp_path: Path, group: int) -> None:
    ways = collections.Counter(_followed(tmp_path / str(seed), seed) for seed in range(group * 30, group * 30 + 30))
    assert ways["named"] and ways["written at once"], ways


def _followed(folder: Path, seed: int) -> str:
    """Do what is said of a generated ledger until the write is made, and what that took."""
    folder.mkdir()
    pick = random.Random(seed)
    content, rows = _generated(pick)
    # A gain is typed as Beancount works it out, so that a sale can stop balancing.
    ledger = _write(folder, content)
    before = _booked(ledger)
    lines = content.split("\n")
    for at, line in enumerate(lines):
        if line == "  Income:Gains" and pick.random() < 0.6:
            title = next(text for text in reversed(lines[:at]) if text.startswith("20")).split('"')[1]
            made = [leg[1].number for leg in before[title] if leg[0] == "Income:Gains"]
            if made and made[0].as_tuple().exponent >= -4:
                lines[at] += f"  {made[0]} USD"
    ledger.write_text("\n".join(lines))
    before = _booked(ledger)

    way = "written at once"
    for _ in range(4):
        said = _bulk(ledger, *rows) if len(rows) > 1 else _add(ledger, rows[0])
        if not said:
            break
        if "has no label" in " ".join(said):
            return "no label"
        [edits, *_] = _ways(said)
        assert edits, (seed, said)
        _edit(ledger, edits)
        if way != "stated":
            way = "stated" if any("Income:Gains" in text for _, _, texts in edits for text in texts) else "named"
        if way == "named":
            assert {title: legs for title, legs in _booked(ledger).items() if title in before} == before, seed
    else:
        raise AssertionError((seed, said))
    after = _booked(ledger)
    moved = [title for title in before if after[title] != before[title]]
    # With no edit asked for, a gain left blank, or units used up, are worked out again where a method picks the lots.
    assert way != "named" or not moved, (seed, moved)
    for title in moved if way == "written at once" else ():
        entry = ledger.read_text().split(f'"{title}"')[1].split("\n20")[0]
        filed, now = ([leg for leg in legs[title] if leg[0] == "Income:Gains"] for legs in (before, after))
        assert 'Assets:Broker "' in ledger.read_text(), (seed, title)
        assert filed == now or "Income:Gains  " not in entry, (seed, title, entry)
    return way

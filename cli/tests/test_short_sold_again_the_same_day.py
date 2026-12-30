"""A short covered and sold again on one day at one cost takes no lot from the sale that opened it (w1/793).

The second sale of the day was written with a warning that it "takes the lot out from under" the first one, and to take
it out: the check had counted the units of the cover as a lot. The first sale never had one. A sale that does lose its
lot to a write is named as before, also on a day that has both.
"""

from __future__ import annotations

import json
import random
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction
from beancount.core.inventory import Inventory
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import adding, appending, updating
from cli.main import app
from tests.test_uncosted_sale_refused import _bea

METHODS = ["STRICT", "FIFO", "LIFO", "HIFO"]
OPENS = """option "operating_currency" "USD"
2026-01-01 open Assets:Cash
2026-01-01 open Assets:RH
2026-01-01 open Assets:IB
2026-01-01 open Liabilities:Margin
2026-01-01 open Income:Premium
2026-01-01 open Expenses:Fees
2026-01-01 open Expenses:Gifts
"""
BEFORE, DAY, NEXT, LATER = "2026-04-20", "2026-05-01", "2026-05-02", "2026-06-20"
GAINS = "Income:Premium"


def _entry(date: str, title: str, *postings: str) -> str:
    return f'\n{date} * "{title}"\n' + "".join(f"  {posting}\n" for posting in postings)


def _trade(units: int, cost: str = "150.00 USD", price: str = "", *, at: str = "RH", cash: str = "") -> tuple[str, ...]:
    """The postings that sell or buy PUT; with a price, the gain is left to be filled in."""
    paid = cash or f"{-units * Decimal(price or cost.split()[0]):.2f}"
    priced = f" @ {price} USD" if price else ""
    return f"Assets:Cash {paid} USD", f"Assets:{at} {units} PUT {{{cost}}}{priced}", *([GAINS] if price else [])


def _moved(units: int, cost: str, source: str, target: str) -> tuple[str, ...]:
    return f"Assets:{source} {-units} PUT {{{cost}}}", f"Assets:{target} {units} PUT {{{cost}}}"


OPENED, COVERED = _entry(DAY, "Open", *_trade(-1)), _entry(DAY, "Cover", *_trade(1, price="100.00"))
AGAIN = _entry(DAY, "Again", *_trade(-1))
BOUGHT, SOLD = _entry(DAY, "Buy", *_trade(1)), _entry(DAY, "Sell", *_trade(-1, price="170.00"))
SHORTED, BACK = (
    ("Assets:Cash 5000.00 USD", "Assets:RH -100 HOOL {50.00 USD}"),
    "Assets:RH 100 HOOL {50.00 USD} @ 48.00 USD",
)


def _ledger(tmp_path: Path, content: str, method: str = "STRICT") -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(f'option "booking_method" "{method}"\n{OPENS}{content}')
    return ledger


def _add(ledger: Path, *postings: str, date: str = DAY, **options: Any) -> list[str]:
    """What an entry is written with a warning of, the ledger's folder left out."""
    request = {"date": date, "narration": "New", "postings": list(postings)}
    said = adding.answer(ledger, "transaction", request, **options)["warnings"]
    return [line.replace(f"{ledger.parent.resolve()}/", "").replace(f"{ledger.parent}/", "") for line in said]


def _lots(ledger: Path) -> dict[str, str]:
    """What each account holds at cost, checking that the ledger loads."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    held: dict[str, Inventory] = defaultdict(Inventory)
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is not None:
                held[leg.account.removeprefix("Assets:")].add_position(leg)
    return {
        name: ", ".join(sorted(f"{lot.units.number:f} {lot.units.currency} {lot.cost.number:f}" for lot in lots))
        for name, lots in held.items()
        if not lots.is_empty()
    }


SHORT = {"RH": "-1 PUT 150.00"}
#: A day on which a short was covered, the sale entered next, and the lots that are left.
SOLD_AGAIN: dict[str, tuple[str, tuple[str, ...], dict[str, str]]] = {
    "the report": (OPENED + COVERED, _trade(-1), SHORT),
    "covered with {}": (OPENED + _entry(DAY, "Cover", *_trade(1, "", "100.00")), _trade(-1), SHORT),
    "the lot's date in the cover": (
        OPENED + _entry(DAY, "Cover", *_trade(1, f"150.00 USD, {DAY}", "100.00")), _trade(-1), SHORT,
    ),
    "a label on both": (
        _entry(DAY, "Open", *_trade(-1, '150.00 USD, "am"')) + _entry(DAY, "Cover", *_trade(1, '"am"', "100.00")),
        _trade(-1, '150.00 USD, "am"'), SHORT,
    ),
    "expired": (OPENED + _entry(DAY, "Expired", "Assets:RH 1 PUT {150.00 USD} @ 0.00 USD", GAINS), _trade(-1), SHORT),
    "expired, no price": (OPENED + _entry(DAY, "Expired", "Assets:RH 1 PUT {150.00 USD}", GAINS), _trade(-1), SHORT),
    "assigned": (
        OPENED + _entry(
            DAY, "Assigned", "Assets:Cash -15000.00 USD", "Assets:RH 1 PUT {150.00 USD}",
            "Assets:RH 100 HOOL {148.50 USD}",
        ),
        _trade(-1), {"RH": "-1 PUT 150.00, 100 HOOL 148.50"},
    ),
    "covered for what it was sold at": (OPENED + _entry(DAY, "Cover", *_trade(1)), _trade(-1), SHORT),
    "two sold, one covered": (
        _entry(DAY, "Open", *_trade(-2)) + COVERED, _trade(-1), {"RH": "-2 PUT 150.00"},
    ),
    "two sales, one covered": (OPENED + AGAIN + COVERED, _trade(-1), {"RH": "-2 PUT 150.00"}),
    "two sold again": (OPENED + COVERED, _trade(-2), {"RH": "-2 PUT 150.00"}),
    "a third time": (
        OPENED + COVERED + AGAIN + _entry(DAY, "Cover again", *_trade(1, price="90.00")), _trade(-1), SHORT,
    ),
    "a day trade in it before": (BOUGHT + SOLD + OPENED + COVERED, _trade(-1), SHORT),
    "a day trade in it after": (OPENED + COVERED + BOUGHT + SOLD, _trade(-1), SHORT),
    "an older short": (
        _entry(BEFORE, "Older", *_trade(-1)) + OPENED
        + _entry(DAY, "Cover", *_trade(1, f"150.00 USD, {DAY}", "100.00")),
        _trade(-1), {"RH": "-1 PUT 150.00, -1 PUT 150.00"},
    ),
    "a day trade before, newest first": (
        _entry(BEFORE, "Sell", *_trade(-1, price="170.00")) + _entry(BEFORE, "Buy", *_trade(1)) + OPENED + COVERED,
        _trade(-1), SHORT,
    ),
    "shares held beside it": (
        _entry(BEFORE, "Stock", "Assets:Cash -15000.00 USD", "Assets:RH 100 HOOL {150.00 USD}") + OPENED + COVERED,
        _trade(-1), {"RH": "-1 PUT 150.00, 100 HOOL 150.00"},
    ),
    "its price beside its cost": (
        _entry(DAY, "Open", *_trade(-1, price="150.00")[:2]) + COVERED, _trade(-1, price="150.00")[:2], SHORT,
    ),
    "a fee, on margin": (
        _entry(DAY, "Open", "Liabilities:Margin 149.35 USD", "Expenses:Fees 0.65 USD", _trade(-1)[1]) + COVERED,
        ("Liabilities:Margin 149.35 USD", "Expenses:Fees 0.65 USD", _trade(-1)[1]), SHORT,
    ),
    "its trade day in the lot": (
        _entry(DAY, "Open", *_trade(-1, "150.00 USD, 2026-04-30"))
        + _entry(DAY, "Cover", *_trade(1, "", "100.00")),
        _trade(-1), SHORT,
    ),
    "opened in a roll": (
        _entry(BEFORE, "Older", *_trade(-1, "120.00 USD"))
        + _entry(
            DAY, "Roll", "Assets:RH 1 PUT {120.00 USD} @ 130.00 USD", "Assets:RH -1 PUT {150.00 USD}",
            "Assets:Cash 20.00 USD", GAINS,
        ) + COVERED,
        _trade(-1), SHORT,
    ),
    "moved, and covered there": (
        OPENED + _entry(DAY, "Move", *_moved(-1, "150.00 USD", "RH", "IB"))
        + _entry(DAY, "Cover", *_trade(1, price="100.00", at="IB")),
        _trade(-1), SHORT,
    ),
    "moved, and sold again there": (
        OPENED + _entry(DAY, "Move", *_moved(-1, "150.00 USD", "RH", "IB"))
        + _entry(DAY, "Cover", *_trade(1, price="100.00", at="IB")),
        _trade(-1, at="IB"), {"IB": "-1 PUT 150.00"},
    ),
    "long at the other broker": (
        _entry(BEFORE, "Buy", *_trade(1, at="IB")) + OPENED + COVERED, _trade(-1), {"IB": "1 PUT 150.00", **SHORT},
    ),
    "shares": (
        _entry(DAY, "Open", *SHORTED) + _entry(DAY, "Cover", "Assets:Cash -4800.00 USD", BACK, GAINS), SHORTED,
        {"RH": "-100 HOOL 50.00"},
    ),
    "the cover undone": (OPENED + COVERED, _trade(-1, f"150.00 USD, {DAY}", "100.00"), SHORT),
    "sold and covered in one entry": (
        OPENED + COVERED,
        ("Assets:RH -1 PUT {150.00 USD}", "Assets:RH 1 PUT {150.00 USD} @ 90.00 USD", "Assets:Cash 60.00 USD", GAINS),
        {},
    ),
}  # fmt: skip


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize(("day", "postings", "left"), SOLD_AGAIN.values(), ids=SOLD_AGAIN)
def test_a_short_sold_again_is_written_without_a_word(
    tmp_path: Path, day: str, postings: tuple[str, ...], left: dict[str, str], method: str
) -> None:
    ledger = _ledger(tmp_path, day, method)

    assert _add(ledger, *postings) == []
    assert _lots(ledger) == left


def test_the_commands_of_the_report_in_text_and_json(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPENED + COVERED)
    legs = [part for posting in _trade(-1) for part in ("-p", posting)]
    command = ("--file", str(ledger), "--no-input", "add", "transaction", "Again", "--date", DAY, *legs)

    done = _bea(tmp_path, *command)
    assert (done.returncode, done.stderr) == (0, "")
    assert "This write takes" not in done.stdout

    _ledger(tmp_path, OPENED + COVERED)
    done = _bea(tmp_path, "--json", *command)
    assert done.returncode == 0, done.stdout
    assert json.loads(done.stdout)["data"]["warnings"] == []

    legs = ["-p", "Assets:RH 1 PUT {150.00 USD} @ 0.00 USD", "-p", GAINS]
    assert _bea(tmp_path, *command[:5], "Expired", "--date", LATER, *legs).returncode == 0
    report = _bea(tmp_path, "--json", "--file", str(ledger), "report", "capital-gains", "--time", "2026")
    assert [row["gain"]["number"] for row in json.loads(report.stdout)["data"]["rows"]] == ["50.00", "150.00"]


ROWS = {
    "Open": _trade(-1),
    "Cover": _trade(1, price="100.00"),
    "Again": _trade(-1),
    "Cover again": _trade(1, "", "90.00"),
    "Third": _trade(-1),
}


def _posting(leg: str) -> dict[str, str]:
    account, _, amount = leg.partition(" ")
    return {"account": account, "amount": amount} if amount else {"account": account}


@pytest.mark.parametrize("partial", [False, True], ids=["whole", "partial"])
@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest first", "newest first"])
@pytest.mark.parametrize("there", range(6))
def test_the_round_trips_of_a_day_as_rows(tmp_path: Path, there: int, newest_first: bool, partial: bool) -> None:
    """The first ones are in the ledger, the rest come in a batch, after a row of the day before."""
    trades = list(ROWS.items())
    ledger = _ledger(tmp_path, "".join(_entry(NEXT, title, *legs) for title, legs in trades[:there]))
    rows = [
        {"date": date, "narration": title, "postings": [_posting(leg) for leg in legs]}
        for date, title, legs in [
            (DAY, "Fee", ("Assets:Cash -1.00 USD", "Expenses:Fees 1.00 USD")),
            *((NEXT, title, legs) for title, legs in trades[there:]),
        ]
    ]

    done = adding.answer(ledger, "transactions", {"rows": rows[::-1] if newest_first else rows, "partial": partial})

    assert done["warnings"] == []
    assert _lots(ledger) == SHORT


def test_a_sale_written_between_the_trades_of_the_day(tmp_path: Path) -> None:
    """The rest of the day is in an included file, further down than the end of the ledger's own."""
    options = tmp_path / "options.bean"
    options.write_text("\n" * 60 + AGAIN)
    ledger = _ledger(tmp_path, '\ninclude "options.bean"\n' + OPENED + COVERED)
    assert _add(ledger, *_trade(-1)) == []
    assert _lots(ledger) == {"RH": "-2 PUT 150.00"}

    options.write_text("\n" * 60 + OPENED + COVERED)
    ledger = _ledger(tmp_path, '\ninclude "options.bean"\n')
    assert _add(ledger, *_trade(-1), into=options) == []
    assert _lots(ledger) == SHORT


def test_a_sale_entered_late_whose_lot_the_cover_takes(tmp_path: Path) -> None:
    """The short of the day before is the first that FIFO closes: at one cost, so that no gain changes."""
    ledger = _ledger(tmp_path, OPENED + COVERED + AGAIN, "FIFO")
    assert _add(ledger, *_trade(-1), date=BEFORE) == []

    # At another cost it does, and that alone is said (w1/772).
    ledger = _ledger(tmp_path, OPENED + _entry(DAY, "Cover", *_trade(1, "", "100.00")), "FIFO")
    said = _add(ledger, *_trade(-1, "120.00 USD"), date=BEFORE)
    assert "its gain goes from 50.00 USD to 20.00 USD" in said[0]
    assert "takes the lot out" not in " ".join(said)


@pytest.mark.parametrize("again", [DAY, NEXT, LATER])
@pytest.mark.parametrize("premium", ["150.00", "160.00"])
@pytest.mark.parametrize("cost", ["150.00 USD", "", f"150.00 USD, {BEFORE}"])
def test_a_short_that_is_recorded_after_its_cover(tmp_path: Path, cost: str, premium: str, again: str) -> None:
    """The cover, at a gain, brings no lot that the next short could have sold."""
    cover = _entry(DAY, "Cover", *_trade(1, cost, "100.00"))
    ledger = _ledger(tmp_path, cover + _entry(again, "Again", *_trade(-1, f"{premium} USD")))

    assert _add(ledger, *_trade(-1), date=BEFORE) == []
    assert _lots(ledger) == {"RH": f"-1 PUT {premium}"}


@pytest.mark.parametrize("sold", [DAY, LATER])
def test_a_purchase_that_a_late_short_takes_is_not_its_cover(tmp_path: Path, sold: str) -> None:
    ledger = _ledger(tmp_path, BOUGHT + _entry(sold, "Sell", *_trade(-1)))

    [said] = _add(ledger, *_trade(-1), date=BEFORE)

    assert f'takes the lot out from under the sale at main.bean:{_line(ledger, "Sell")} "Sell" dated {sold}' in said


def test_text_that_the_engine_appends_and_an_import(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPENED + COVERED)
    assert appending.answer(ledger, AGAIN)["warnings"] == []
    assert _lots(ledger) == SHORT

    _ledger(tmp_path, OPENED + COVERED)
    (tmp_path / "broker.txt").write_text("broker")
    (tmp_path / "imp.py").write_text(
        "from beancount.parser import parser\n\n\n"
        "class Broker:\n"
        "    name = 'broker'\n\n"
        "    def identify(self, filepath):\n        return filepath.endswith('broker.txt')\n\n"
        "    def account(self, filepath):\n        return 'Assets:RH'\n\n"
        "    def date(self, filepath):\n        return None\n\n"
        "    def filename(self, filepath):\n        return None\n\n"
        "    def extract(self, filepath, existing):\n"
        f"        return parser.parse_string({AGAIN!r})[0]\n\n\n"
        "CONFIG = [Broker()]\n"
    )
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "broker.txt")]
    args += ["--config", str(tmp_path / "imp.py"), "--duplicates", "include", "--apply"]
    done = CliRunner().invoke(app, args)
    assert done.exit_code == 0, done.stdout + done.stderr
    assert "takes the lot out" not in done.stdout + done.stderr
    assert _lots(ledger) == SHORT


def _line(ledger: Path, title: str) -> int:
    return next(number for number, line in enumerate(ledger.read_text().split("\n"), 1) if f'"{title}"' in line)


LATE_SALE = _entry(LATER, "Late", *_trade(-1, price="170.00"))
GIVEN = _entry(LATER, "Late", "Assets:RH -1 PUT {150.00 USD}", "Expenses:Gifts 150.00 USD")
FIRST = _entry(DAY, "First", *_trade(-1, price="170.00"))
AWAY = _moved(1, "150.00 USD", "RH", "IB")
#: What does lose a lot: the ledger, the write, the sale that is named, its day, and what it does.
LOSES: dict[str, tuple[str, tuple[str, ...], str, str, str, str]] = {
    "a later sale": (_entry(BEFORE, "Buy", *_trade(1)) + LATE_SALE, _trade(-1), "Late", LATER, "sale", "sells"),
    "a later sale at its cost": (
        _entry(BEFORE, "Buy", *_trade(1)) + _entry(LATER, "Late", *_trade(-1)), _trade(-1, price="160.00"),
        "Late", LATER, "sale", "sells",
    ),
    "a purchase after a short that is listed newest first": (
        _entry(BEFORE, "Cover", *_trade(1, price="100.00")) + _entry(BEFORE, "Open", *_trade(-1))
        + _entry(BEFORE, "Buy", *_trade(1)) + _entry(LATER, "Late", *_trade(-1)),
        _trade(-1, price="160.00"), "Late", LATER, "sale", "sells",
    ),
    "a later gift": (_entry(BEFORE, "Buy", *_trade(1)) + GIVEN, _trade(-1), "Late", LATER, "transaction", "gives up"),
    "a lot bought after a short of the day": (
        OPENED + COVERED + BOUGHT + LATE_SALE, _trade(-1), "Late", LATER, "sale", "sells",
    ),
    "a lot moved on the day of a short": (OPENED + COVERED + BOUGHT + LATE_SALE, AWAY, "Late", LATER, "sale", "sells"),
    "a short at the other broker": (
        _entry(BEFORE, "Buy", *_trade(1)) + LATE_SALE + _entry(DAY, "Open", *_trade(-1, at="IB"))
        + _entry(DAY, "Cover", *_trade(1, price="100.00", at="IB")),
        _trade(-1), "Late", LATER, "sale", "sells",
    ),
    # Day trades of a long lot, in a file that lists the newest first.
    "a day trade": (
        FIRST + _entry(DAY, "Buy again", *_trade(1)) + SOLD + BOUGHT, _trade(-1, price="165.00"),
        "First", DAY, "sale", "sells",
    ),
    "a day trade, a short for the write": (FIRST + BOUGHT, _trade(-1), "First", DAY, "sale", "sells"),
    "a transfer above its purchase": (
        _entry(DAY, "First", *AWAY) + BOUGHT, _trade(-1), "First", DAY, "transfer", "moves",
    ),
    "a gift above its purchase": (
        _entry(DAY, "First", "Assets:RH -1 PUT {150.00 USD}", "Expenses:Gifts 150.00 USD") + BOUGHT, _trade(-1),
        "First", DAY, "transaction", "gives up",
    ),
}  # fmt: skip


@pytest.mark.parametrize(("content", "postings", "title", "date", "noun", "does"), LOSES.values(), ids=LOSES)
def test_the_sale_that_loses_its_lot_is_named_as_before(
    tmp_path: Path, content: str, postings: tuple[str, ...], title: str, date: str, noun: str, does: str
) -> None:
    ledger = _ledger(tmp_path, content)

    said = [line for line in _add(ledger, *postings) if "takes the lot out" in line]

    does_it = {"sells": "sell", "moves": "move", "gives up": "give up"}[does]
    end = f"Change that {noun} to match, or take the new transaction out if it repeats it."
    if postings == AWAY:
        end = f"Retarget it to Assets:IB: bea --file {tmp_path.resolve()}/main.bean update transaction --id "
        end = end.replace(f"{tmp_path.resolve()}/", "") + f"main.bean:{_line(ledger, title)} "
        end += "--account Assets:RH=Assets:IB --apply."
    assert said == [
        f"This write takes the lot out from under the {noun} at main.bean:{_line(ledger, title)} "
        f'"{title}" dated {date}, which {does} "-1 PUT {{150.00 USD, {date}}}" from Assets:RH: '
        f'with the new transaction "New" dated {DAY}, '
        f"Assets:RH holds no PUT on {date}, so that {noun} has no lot to {does_it}. {end}"
    ]


def test_each_sale_that_loses_its_lot_is_named(tmp_path: Path) -> None:
    """One at a gain and one at its cost, which has the form of a short."""
    sold = _entry(LATER, "Late", *_trade(-1, price="170.00")) + _entry(LATER, "Later", *_trade(-1))
    ledger = _ledger(tmp_path, _entry(BEFORE, "Buy", *_trade(2)) + sold)

    said = " ".join(_add(ledger, *_trade(-2)))

    assert "takes the lot out from under" in said
    assert f'main.bean:{_line(ledger, "Late")} "Late"' in said
    assert f'main.bean:{_line(ledger, "Later")} "Later"' in said


def test_a_sale_that_had_no_lot_before_the_write_is_not_named(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, LATE_SALE)
    assert _add(ledger, *_trade(-1)) == []


def test_the_lost_lot_is_named_and_not_the_short_in_a_later_file(tmp_path: Path) -> None:
    """The write lands between the purchase and its sale, which Beancount books in the order of the lines."""
    (tmp_path / "sales.bean").write_text("\n" * 60 + SOLD)
    ledger = _ledger(tmp_path, '\ninclude "sales.bean"\n' + OPENED + COVERED + BOUGHT)

    [said] = _add(ledger, *_trade(-1))

    assert f'the sale at sales.bean:62 "Sell" dated {DAY}, which sells "-1 PUT {{150.00 USD, {DAY}}}"' in said


@pytest.mark.parametrize(
    "sold",
    [
        ("Assets:Free -1 PUT {150.00 USD} @ 170.00 USD", "Assets:Cash 170.00 USD", GAINS),
        ("Assets:RH -1 PUT {150.00 USD}", "Equity:Other 150.00 USD"),
    ],
    ids=["an account booked NONE", "a posting to equity"],
)
def test_what_may_go_short_loses_no_lot(tmp_path: Path, sold: tuple[str, ...]) -> None:
    """The same two files, where the second sale needs no lot."""
    (tmp_path / "sales.bean").write_text("\n" * 60 + _entry(DAY, "Sell", *sold))
    opened = '2026-01-01 open Assets:Free USD,PUT "NONE"\n2026-01-01 open Equity:Other\n\ninclude "sales.bean"\n'
    account = sold[0].split()[0]
    bought = _entry(DAY, "Buy", "Assets:Cash -150.00 USD", f"{account} 1 PUT {{150.00 USD}}")
    ledger = _ledger(tmp_path, opened + OPENED + COVERED + bought)

    assert _add(ledger, "Assets:Cash 300.00 USD", _trade(-1)[1], f"{account} -1 PUT {{150.00 USD}}") == []


def test_a_wrong_sale_is_refused_or_written_as_before(tmp_path: Path) -> None:
    sale = _trade(-1, "140.00 USD", "170.00")
    with pytest.raises(protocol.EngineError, match="gives up a lot its account does not hold"):
        _add(_ledger(tmp_path, OPENED + COVERED), *sale, date=NEXT)
    with pytest.raises(protocol.EngineError, match="gives up a lot its account does not hold"):
        _add(_ledger(tmp_path, BOUGHT + SOLD), *_trade(-1, price="170.00"))
    assert _add(_ledger(tmp_path, OPENED + COVERED), *sale) == []


def _update(ledger: Path, *moves: tuple[str, str]) -> str:
    """What an update that gives each titled entry's leg to another account is refused with."""
    rows = [{"id": f"{ledger}:{_line(ledger, title)}", "account": account} for title, account in moves]
    try:
        if len(rows) == 1:
            updating.answer(ledger, "transaction", rows[0], apply=True)
        else:
            done = updating.answer(ledger, "transactions", {"rows": rows}, apply=True)
            assert done["written"] == len(rows)
    except protocol.EngineError as error:
        text = " ".join([str(error), *(str(line) for line in error.details or [])])
        return text.replace(f"{ledger.parent.resolve()}/", "").replace(f"{ledger.parent}/", "")
    return ""


TO_IB, TO_RH = "Assets:RH=Assets:IB", "Assets:IB=Assets:RH"
THERE = _entry(DAY, "Again", *_trade(-1, at="IB"))
OLDER = _entry(BEFORE, "Older", *_trade(-1))
COVERS_OLDER = _entry(DAY, "Cover", *_trade(1, f"150.00 USD, {BEFORE}", "100.00"))
#: Entries of a day whose account is corrected, and the lots that are left.
CORRECTED: dict[str, tuple[str, tuple[tuple[str, str], ...], dict[str, str]]] = {
    "the second sale, to the day's short": (OPENED + COVERED + THERE, (("Again", TO_RH),), SHORT),
    "the second sale, above the day's short": (THERE + OPENED + COVERED, (("Again", TO_RH),), SHORT),
    "the second sale, away from it": (OPENED + COVERED + AGAIN, (("Again", TO_IB),), {"IB": "-1 PUT 150.00"}),
    "the short and its cover": (OPENED + COVERED + AGAIN, (("Open", TO_IB), ("Cover", TO_IB)), SHORT),
    "the short to its cover": (OPENED.replace("RH", "IB") + COVERED + AGAIN, (("Open", TO_RH),), SHORT),
    "an older short to its cover": (
        _entry(BEFORE, "Open", *_trade(-1, at="IB")) + COVERED + AGAIN, (("Open", TO_RH),), SHORT,
    ),
    "a short, with a day trade before its cover": (
        OPENED.replace("RH", "IB") + BOUGHT + SOLD + COVERED, (("Open", TO_RH),), {},
    ),
    "the cover of an older short, to the one it closed": (
        OLDER + OLDER.replace("RH", "IB") + COVERS_OLDER + AGAIN, (("Cover", TO_IB),),
        {"RH": "-1 PUT 150.00, -1 PUT 150.00"},
    ),
    "one of two sales": (OPENED + AGAIN + COVERED, (("Again", TO_IB),), {"IB": "-1 PUT 150.00"}),
}  # fmt: skip


@pytest.mark.parametrize(("content", "moves", "left"), CORRECTED.values(), ids=CORRECTED)
def test_the_account_of_a_short_is_corrected(
    tmp_path: Path, content: str, moves: tuple[tuple[str, str], ...], left: dict[str, str]
) -> None:
    ledger = _ledger(tmp_path, content)

    assert _update(ledger, *moves) == ""
    assert _lots(ledger) == left


#: Updates that part a short from its cover, or take a lot away, with what their refusal says. The last two were
#: refused too, for the sale that opened the short.
PARTED: dict[str, tuple[str, tuple[tuple[str, str], ...], str]] = {
    "the cover": (OPENED + COVERED, (("Cover", TO_IB),), 'the sale at main.bean:{Open} "Open" dated 2026-05-01'),
    "the short": (
        OPENED + COVERED, (("Open", TO_IB),), 'of the sale "Open" dated 2026-05-01 from Assets:RH to Assets:IB',
    ),
    "the second short": (
        OPENED + COVERED + AGAIN + _entry(DAY, "Cover again", *_trade(1, price="90.00")), (("Again", TO_IB),),
        'of the sale "Again" dated 2026-05-01 from Assets:RH to Assets:IB',
    ),
    "the cover, sold again": (OPENED + COVERED + AGAIN, (("Cover", TO_IB),), '"Again" dated 2026-05-01, which sells'),
    "the cover, to an older short": (
        OLDER.replace("RH", "IB") + OPENED + COVERED + AGAIN, (("Cover", TO_IB),), '"Again" dated 2026-05-01',
    ),
    "the cover, to another short of the day": (
        THERE + OPENED + COVERED, (("Cover", TO_IB),), 'the sale at main.bean:{Open} "Open" dated 2026-05-01',
    ),
    "the cover, with another short": (
        OPENED + _entry(DAY, "Dearer", *_trade(-1, "160.00 USD")) + _entry(DAY, "Cover", *_trade(1, "", "100.00")),
        (("Dearer", TO_IB), ("Cover", TO_IB)), 'the sale at main.bean:{Open} "Open" dated 2026-05-01',
    ),
    "a purchase": (
        BOUGHT + SOLD + OPENED + COVERED, (("Buy", TO_IB),), 'the sale at main.bean:{Sell} "Sell" dated 2026-05-01',
    ),
    "a sale onto a lot": (
        OPENED + COVERED + BOUGHT + THERE + SOLD, (("Again", TO_RH),),
        'the sale at main.bean:{Sell} "Sell" dated 2026-05-01',
    ),
}  # fmt: skip


@pytest.mark.parametrize(("content", "moves", "named"), PARTED.values(), ids=PARTED)
def test_an_update_that_does_take_a_lot_or_a_short_away_is_refused(
    tmp_path: Path, content: str, moves: tuple[tuple[str, str], ...], named: str
) -> None:
    ledger = _ledger(tmp_path, content, "FIFO")
    before = ledger.read_text()

    said = _update(ledger, *moves)

    assert "has no lot to sell" in said
    assert named.format(**{name: _line(ledger, name) for name in ("Open", "Sell") if f'"{name}"' in before}) in said
    # A batch writes its other row.
    assert ledger.read_text() == before if len(moves) == 1 else _lots(ledger) == {"IB": "-1 PUT 160.00"}


def _closed(ledger: Path) -> dict[str, bool]:
    """Of each entry that gives PUT up, whether its account held some, as Beancount books the file."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    held: dict[str, Decimal] = defaultdict(Decimal)
    closed = {}
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is not None:
                if leg.units.number < 0:
                    closed[entry.narration] = held[leg.account] > 0
                held[leg.account] += leg.units.number
    return closed


@pytest.mark.parametrize("seed", range(40))
def test_what_is_named_is_what_loses_its_lot(tmp_path: Path, seed: int) -> None:
    """Three days of trades in one contract, long and short, and one more sale on one of them."""
    chance = random.Random(seed)
    text, held = "", 0
    after = {}
    for date in (BEFORE, DAY, NEXT):
        for _ in range(chance.choice((2, 4, 5))):
            title = f"T{text.count('*')}"
            if held:
                text += _entry(date, title, *_trade(-held, "150.00 USD", chance.choice(("100.00", "170.00"))))
                held = 0
            else:
                held = chance.choice((1, -1, -1))
                text += _entry(date, title, *_trade(held))
        after[date] = held
    ledger = _ledger(tmp_path, text, "FIFO")
    date = chance.choice([day for day, units in after.items() if units <= 0 or day != NEXT])
    was = _closed(ledger)

    said = _add(ledger, *_trade(-1), date=date)

    now = _closed(ledger)
    lost = [title for title in was if was[title] and not now[title]]
    assert all(any(f'"{title}"' in line for title in lost) for line in said if "takes the lot out" in line)
    # One that a later purchase of the day supplies is told of by its gain (w1/772).
    assert not lost or any(f'"{title}"' in line for title in lost for line in said)

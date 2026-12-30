"""A short sold again from the root file is written when that day's cover is in an included one (w1/795).

Beancount books a day by line number, whichever file holds an entry, so the new sale books ahead of the cover, which the
check of w1/402 took for a purchase. The lots and gains are those of the same trades in one file. A sale that a purchase
of the day does have to come before is refused as it was, with the same command.
"""

from __future__ import annotations

import json
import random
import re
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction

from bea_engine import protocol
from bea_engine.ledger import adding, appending
from tests.test_short_sold_again_the_same_day import (
    AGAIN,
    BEFORE,
    BOUGHT,
    COVERED,
    DAY,
    GAINS,
    LATER,
    METHODS,
    NEXT,
    OPENED,
    OPENS,
    SOLD,
    _entry,
    _line,
    _lots,
    _moved,
    _posting,
    _trade,
)
from tests.test_uncosted_sale_refused import _bea

#: The included files start further down than the root file ends, as those of a day trader do.
DOWN = "\n" * 60
OLDER = _entry(BEFORE, "Older", *_trade(-1))
OLDER_COVERED = _entry(DAY, "Cover", *_trade(1, f"150.00 USD, {BEFORE}", "100.00"))
OLDER_COVERED_AT_COST = _entry(DAY, "Cover", *_trade(1, price="100.00"))
OLDER_COVERED_OPEN = _entry(DAY, "Cover", *_trade(1, "", "100.00"))
SALE = _trade(-1)
GAIN = _trade(-1, price="170.00")


def _split(tmp_path: Path, *files: str, method: str = "STRICT", includes: str = "", down: str = DOWN) -> Path:
    """A root file with only options, opens and includes, and the trades in the files it includes."""
    for number, content in enumerate(files, 1):
        (tmp_path / f"trades{number}.bean").write_text(down + content)
    includes = includes or "".join(f'include "trades{number}.bean"\n' for number in range(1, len(files) + 1))
    ledger = tmp_path / "main.bean"
    ledger.write_text(f'option "booking_method" "{method}"\n{includes}{OPENS}')
    return ledger


def _write(ledger: Path, *postings: str, **options: Any) -> list[str]:
    done = adding.answer(
        ledger, "transaction", {"date": DAY, "narration": "New", "postings": list(postings)}, **options
    )
    return done["warnings"]  # type: ignore[no-any-return]


def _refusal(ledger: Path, *postings: str, **options: Any) -> str:
    with pytest.raises(protocol.EngineError) as refused:
        _write(ledger, *postings, **options)
    said = " ".join([str(refused.value), *(str(line) for line in refused.value.details or [])])
    return said.replace(f"{ledger.parent.resolve()}/", "").replace(f"{ledger.parent}/", "")


def _booked(ledger: Path) -> list[tuple[str, list[str]]]:
    """Each entry with the lots it takes or brings and the gain it books, checking that the ledger loads."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    return sorted(
        (entry.narration, sorted(f"{leg.account} {leg.units} {leg.cost} {leg.price}" for leg in entry.postings))
        for entry in entries
        if isinstance(entry, Transaction)
    )


def _in_one_file(tmp_path: Path, content: str, *postings: str, method: str = "STRICT") -> list[tuple[str, list[str]]]:
    """The same trades in the order of trading, the new one the last of its day."""
    entries = [f"\n{text}" for text in re.split(r"\n(?=\d{4}-)", content) if text.strip()]
    entries.append(_entry(DAY, "New", *postings))
    ledger = tmp_path / "one.bean"
    ordered = sorted(entries, key=lambda text: text.lstrip()[:10])
    ledger.write_text(f'option "booking_method" "{method}"\n{OPENS}' + "\n".join(ordered))
    return _booked(ledger)


def _files(tmp_path: Path) -> dict[str, str]:
    return {path.name: path.read_text() for path in sorted(tmp_path.rglob("*.bean"))}


def test_the_commands_of_the_report_in_text_and_json(tmp_path: Path) -> None:
    legs = [part for posting in SALE for part in ("-p", posting)]
    for flags in ((), ("--json",)):
        ledger = _split(tmp_path, OPENED + COVERED)
        command = (*flags, "--file", str(ledger), "--no-input")

        done = _bea(tmp_path, *command, "add", "transaction", "Again", "--date", DAY, *legs)

        assert (done.returncode, done.stderr) == (0, "")
        assert '"Again"' in ledger.read_text()
        if flags:
            assert json.loads(done.stdout)["data"]["warnings"] == []
        else:
            assert done.stdout == f"Added 1 transaction to {ledger}.\n"
        assert _lots(ledger) == {"RH": "-1 PUT 150.00"}
        report = _bea(tmp_path, "--json", "--file", str(ledger), "report", "capital-gains", "--time", "2026")
        assert [row["gain"]["number"] for row in json.loads(report.stdout)["data"]["rows"]] == ["50.00"]


#: The files that hold the day, and the sale entered from the root file.
WRITTEN: dict[str, tuple[tuple[str, ...], tuple[str, ...]]] = {
    "the report": ((OPENED + COVERED,), SALE),
    "the short and its cover in two files": ((OPENED, DOWN + COVERED), SALE),
    "covered with {}": ((OPENED + _entry(DAY, "Cover", *_trade(1, "", "100.00")),), SALE),
    "the lot's date in the cover": (
        (OPENED + _entry(DAY, "Cover", *_trade(1, f"150.00 USD, {DAY}", "100.00")),), SALE,
    ),
    "expired": ((OPENED + _entry(DAY, "Expired", "Assets:RH 1 PUT {150.00 USD} @ 0.00 USD", GAINS),), SALE),
    "expired, no price": ((OPENED + _entry(DAY, "Expired", "Assets:RH 1 PUT {150.00 USD}", GAINS),), SALE),
    "assigned": (
        (OPENED + _entry(
            DAY, "Assigned", "Assets:Cash -14850.00 USD", "Assets:RH 1 PUT {150.00 USD}",
            "Assets:RH 100 HOOL {147.00 USD}",
        ),),
        SALE,
    ),
    "covered for what it was sold at": ((OPENED + _entry(DAY, "Cover", *_trade(1)),), SALE),
    "two sold, one covered": ((_entry(DAY, "Open", *_trade(-2)) + COVERED,), SALE),
    "two sold again": ((OPENED + COVERED,), _trade(-2)),
    "a third time": (
        (OPENED + COVERED + AGAIN, DOWN + _entry(DAY, "Cover again", *_trade(1, price="90.00"))), SALE,
    ),
    "an older short is covered by its date": ((OLDER + OLDER_COVERED,), SALE),
    "an older short is covered, and one of the day": ((OLDER + OPENED + OLDER_COVERED,), SALE),
    "long at the other broker": ((_entry(BEFORE, "Buy", *_trade(1, at="IB")) + OPENED + COVERED,), SALE),
    "sold at another premium on a later day": (
        (OPENED + COVERED + _entry(LATER, "Later", *_trade(-1, "120.00 USD")),), SALE,
    ),
    "a fee, on margin": (
        (OPENED + COVERED,), ("Liabilities:Margin 149.35 USD", "Expenses:Fees 0.65 USD", _trade(-1)[1]),
    ),
    "its price beside its cost": ((OPENED + COVERED,), _trade(-1, price="150.00")[:2]),
    "its day in the lot": ((OPENED + COVERED,), _trade(-1, f"150.00 USD, {DAY}")),
    "a total cost": ((OPENED + COVERED,), ("Assets:Cash 300.00 USD", "Assets:RH -2 PUT {{300.00 USD}}")),
    "{} in the sale": ((OPENED + COVERED,), ("Assets:Cash 150.00 USD", "Assets:RH -1 PUT {}")),
    "a roll": (
        (_entry(BEFORE, "Call", "Assets:Cash 80.00 USD", "Assets:RH -1 CALL {80.00 USD}") + OPENED + COVERED,),
        ("Assets:RH 1 CALL {80.00 USD} @ 60.00 USD", _trade(-1)[1], "Assets:Cash 90.00 USD", GAINS),
    ),
}  # fmt: skip


#: NONE fills no {} from a lot, so a cover typed so does not load there.
BOOKED = [(name, method) for method in METHODS for name in WRITTEN]
BOOKED += [(name, "NONE") for name in WRITTEN if name != "covered with {}"]


@pytest.mark.parametrize(("name", "method"), BOOKED)
def test_a_short_sold_again_books_as_in_one_file(tmp_path: Path, name: str, method: str) -> None:
    files, postings = WRITTEN[name]
    ledger = _split(tmp_path, *files, method=method)

    assert _write(ledger, *postings) == []

    assert '"New"' in ledger.read_text()
    assert _booked(ledger) == _in_one_file(tmp_path, "".join(files), *postings, method=method)


@pytest.mark.parametrize("lines", [0, 4, 8, 12, 16, 20])
def test_the_new_sale_lands_before_between_or_after_the_trades(tmp_path: Path, lines: int) -> None:
    """The root file ends in line 10; the included one goes on for ten lines from there, or ends above it."""
    ledger = _split(tmp_path, OPENED + COVERED, down="\n" * lines)

    assert _write(ledger, *SALE) == []

    assert _booked(ledger) == _in_one_file(tmp_path, OPENED + COVERED, *SALE)


def test_a_lot_bought_and_sold_ahead_of_the_new_sale(tmp_path: Path) -> None:
    """That lot is gone where the sale lands, and the short of the day is in a file further down."""
    ledger = _split(tmp_path, BOUGHT + SOLD, DOWN + OPENED + COVERED, down="")

    assert _write(ledger, *SALE) == []

    assert _booked(ledger) == _in_one_file(tmp_path, BOUGHT + SOLD + OPENED + COVERED, *SALE)


def test_files_matched_by_a_glob_and_a_sale_into_one_of_them(tmp_path: Path) -> None:
    ledger = _split(tmp_path, OPENED + COVERED, includes='include "trades*.bean"\n')
    assert _write(ledger, *SALE) == []
    assert _lots(ledger) == {"RH": "-1 PUT 150.00"}

    # The day is in the root file now, and the sale goes into an included one that is shorter.
    notes = tmp_path / "trades2.bean"
    notes.write_text("")
    ledger = _split(tmp_path, includes='include "trades2.bean"\n')
    ledger.write_text(ledger.read_text() + DOWN + OPENED + COVERED)
    assert _write(ledger, *SALE, into=notes) == []
    assert '"New"' in notes.read_text()
    assert _booked(ledger) == _in_one_file(tmp_path, OPENED + COVERED, *SALE)


def _early(ledger: Path, buyer: str) -> str:
    """The refusal of w1/402 in full, naming the purchase titled `buyer`."""
    [bought] = [path for path in ledger.parent.glob("trades*.bean") if f'"{buyer}"' in path.read_text()]
    return (
        "A sale would book before a purchase made the same day in another file; nothing was written. "
        f"Proposed append (not written): The sale of PUT from Assets:RH on {DAY} would book ahead of that day's "
        f"purchase at {bought.name}:{_line(bought, buyer)}. Beancount books one day's transactions by line number, "
        "whichever file holds them, so the sale finds too little of the lot to sell there. "
        f"Append it after that purchase: rerun with --into {bought.name}."
    )


#: What a purchase of the day has to come before, or what is no short: the files, the entry, and the purchase named.
REFUSED: dict[str, tuple[tuple[str, ...], tuple[str, ...], str]] = {
    "a lot of the day": ((BOUGHT,), GAIN, "Buy"),
    "a lot of the day, for what it cost": ((BOUGHT,), SALE, "Buy"),
    "a lot of the day, {}": ((BOUGHT,), _trade(-1, "", "170.00"), "Buy"),
    "a lot bought after a short was covered": ((OPENED + COVERED + BOUGHT,), SALE, "Buy"),
    "a lot in one file, the cover in another": ((OPENED + COVERED, DOWN + BOUGHT), SALE, "Buy"),
    "a lot in one file, the cover further down in another": ((OPENED + BOUGHT, DOWN + COVERED), SALE, "Cover"),
    "a lot, and the cover of an older short": ((OLDER + OLDER_COVERED + BOUGHT,), SALE, "Buy"),
    "a cover larger than the short": (
        (OPENED + _entry(
            DAY, "Cover", *("Assets:RH 1 PUT {150.00 USD} @ 100.00 USD",) * 2, "Assets:Cash -200.00 USD", GAINS,
        ),),
        SALE, "Cover",
    ),
    "a long lot sold and bought again": (
        (_entry(BEFORE, "First", *_trade(1, "140.00 USD")) + _entry(DAY, "Sell", *_trade(-1, "", "170.00")) + BOUGHT,),
        GAIN, "Buy",
    ),
    "a day trade ahead of the short": ((BOUGHT + SOLD + OPENED + COVERED,), SALE, "Cover"),
    "a gain where only a short was covered": ((OPENED + COVERED,), GAIN, "Cover"),
    "income with no price": (
        (OPENED + COVERED,), ("Assets:RH -1 PUT {150.00 USD}", "Assets:Cash 170.00 USD", GAINS), "Cover",
    ),
    "a gift": ((OPENED + COVERED,), ("Assets:RH -1 PUT {150.00 USD}", "Expenses:Gifts 150.00 USD"), "Cover"),
    "a transfer": ((OPENED + COVERED,), _moved(1, "150.00 USD", "RH", "IB"), "Cover"),
    "a short and a gain in one entry": (
        (OPENED + COVERED,),
        ("Assets:RH -1 PUT {150.00 USD}", *_trade(-1, price="170.00", cash="320.00")), "Cover",
    ),
    "the lot of an older short": ((OLDER + OLDER_COVERED,), _trade(-1, f"150.00 USD, {BEFORE}"), "Cover"),
}  # fmt: skip


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize(("files", "postings", "buyer"), REFUSED.values(), ids=REFUSED)
def test_a_sale_that_a_purchase_has_to_come_before_is_refused_as_it_was(
    tmp_path: Path, files: tuple[str, ...], postings: tuple[str, ...], buyer: str, method: str
) -> None:
    ledger = _split(tmp_path, *files, method=method)
    before = _files(tmp_path)

    assert _refusal(ledger, *postings) == _early(ledger, buyer)

    assert _files(tmp_path) == before


def test_each_lot_of_a_sale_is_asked_about(tmp_path: Path) -> None:
    """Under NONE an account can be long and short of one contract: what is short at one cost covers no other."""
    bought = _entry(DAY, "Open", *_trade(-2, "160.00 USD")) + BOUGHT
    ledger = _split(tmp_path, bought, method="NONE")

    two = ("Assets:RH -1 PUT {150.00 USD}", "Assets:RH -1 PUT {160.00 USD}", "Assets:Cash 310.00 USD")

    assert _refusal(ledger, *two) == _early(ledger, "Buy")


#: Of those, the ones that sell a lot: with the command that the refusal gives, that lot is sold.
SELLS = [name for name, (_, _, buyer) in REFUSED.items() if buyer == "Buy"]


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("name", SELLS)
def test_the_command_that_the_refusal_gives_sells_the_lot(tmp_path: Path, name: str, method: str) -> None:
    files, postings, _ = REFUSED[name]
    ledger = _split(tmp_path, *files, method=method)

    into = re.search(r"--into (\S+)\.$", _refusal(ledger, *postings))
    assert into
    assert _write(ledger, *postings, into=tmp_path / into[1]) == []

    assert _booked(ledger) == _in_one_file(tmp_path, "".join(files), *postings, method=method)


DEARER = _entry(DAY, "Dearer", *_trade(-1, "170.00 USD"))
#: Days on which the new sale books ahead of a cover that may close it, and the methods under which it does, or under
#: which Beancount can't tell.
TAKEN = {
    "an older short, by its cost": (OLDER + OLDER_COVERED_AT_COST, METHODS, ["STRICT", "LIFO"]),
    "an older short, {}": (OLDER + OLDER_COVERED_OPEN, METHODS, ["STRICT", "LIFO"]),
    "a dearer short, {} on a later day": (
        OPENED + COVERED + DEARER + AGAIN + _entry(LATER, "Later", *_trade(1, "", "50.00")),
        ["FIFO", "LIFO", "HIFO"],
        ["FIFO", "LIFO"],
    ),
}


@pytest.mark.parametrize(("name", "method"), [(name, method) for name in TAKEN for method in TAKEN[name][1]])
def test_a_sale_whose_lot_an_older_cover_would_take_is_refused(tmp_path: Path, name: str, method: str) -> None:
    day, _, taken = TAKEN[name]
    ledger = _split(tmp_path, day, method=method)

    if method in taken:
        assert _refusal(ledger, *SALE) == _early(ledger, "Cover")
        assert _write(ledger, *SALE, into=tmp_path / "trades1.bean") == []
    else:
        assert _write(ledger, *SALE) == []

    assert _booked(ledger) == _in_one_file(tmp_path, day, *SALE, method=method)


def _row(title: str, date: str, *postings: str) -> dict[str, Any]:
    return {"date": date, "narration": title, "postings": [_posting(leg) for leg in postings]}


def _rows(ledger: Path, *rows: dict[str, Any], **options: Any) -> dict[str, Any]:
    partial = options.pop("partial", False)
    return adding.answer(ledger, "transactions", {"rows": list(rows), "partial": partial}, **options)


@pytest.mark.parametrize("partial", [False, True], ids=["whole", "partial"])
def test_a_batch_that_sells_again_and_covers(tmp_path: Path, partial: bool) -> None:
    """In any order of the rows, with a cover on the day and one on the next."""
    rows = [
        _row("Again", DAY, *SALE),
        _row("Cover again", DAY, *_trade(1, price="90.00")),
        _row("Third", DAY, *SALE),
        _row("Cover the third", NEXT, *_trade(1, price="80.00")),
        _row("Fee", BEFORE, "Assets:Cash -1.00 USD", "Expenses:Fees 1.00 USD"),
    ]
    for seed in range(6):
        random.Random(seed).shuffle(rows)
        ledger = _split(tmp_path, OPENED + COVERED)

        assert _rows(ledger, *rows, partial=partial)["warnings"] == []

        assert _lots(ledger) == {}
        gains = [line for _, legs in _booked(ledger) for line in legs if line.startswith(GAINS)]
        assert sorted(line.split()[1] for line in gains) == ["-50.00", "-60.00", "-70.00"]


def test_the_wrong_row_of_a_batch_is_named_and_the_others_are_written(tmp_path: Path) -> None:
    ledger = _split(tmp_path, OPENED + COVERED + _entry(DAY, "Buy", *_trade(1, "160.00 USD", at="IB")))
    before = _files(tmp_path)
    rows = [_row("Again", DAY, *SALE), _row("Sell", DAY, *_trade(-1, "160.00 USD", "170.00", at="IB"))]

    with pytest.raises(protocol.EngineError) as refused:
        _rows(ledger, *rows)
    assert _files(tmp_path) == before
    [said] = refused.value.details or []
    assert said.startswith("Row 2: Proposed append (not written): The sale of PUT from Assets:IB on ")

    with pytest.raises(protocol.EngineError) as refused:
        _rows(ledger, *rows, partial=True)
    assert "Added 1 of 2 transactions; 1 row was rejected." in str(refused.value)
    assert _lots(ledger) == {"RH": "-1 PUT 150.00", "IB": "1 PUT 160.00"}


def test_text_that_the_engine_appends_and_an_import(tmp_path: Path) -> None:
    ledger = _split(tmp_path, OPENED + COVERED)
    assert appending.answer(ledger, AGAIN)["warnings"] == []
    assert _lots(ledger) == {"RH": "-1 PUT 150.00"}
    with pytest.raises(protocol.EngineError, match="A sale would book before a purchase"):
        appending.answer(_split(tmp_path, BOUGHT), AGAIN)

    ledger = _split(tmp_path, OPENED + COVERED)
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
    command = ("--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "broker.txt"))
    command += ("--config", str(tmp_path / "imp.py"), "--duplicates", "include", "--apply")

    done = _bea(tmp_path, *command)

    assert done.returncode == 0, done.stdout + done.stderr
    assert _lots(ledger) == {"RH": "-1 PUT 150.00"}

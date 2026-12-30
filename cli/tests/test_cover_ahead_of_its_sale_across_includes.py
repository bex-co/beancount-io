"""A cover entered ahead of that day's sale in another file is refused, with where to put it (w1/796).

Beancount books a day by line number, whichever file holds an entry, so a cover appended to a short root file came ahead
of the sale in an included one: it opened a long lot, which the sale then closed. The books looked right, and `report
capital-gains` listed neither. It is the mirror of the sale ahead of its purchase that w1/402 refuses. What is a
purchase wherever it stands, and what closes a short that the account had before that day, is written as it was.
"""

from __future__ import annotations

import json
import random
import re
import shlex
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol, report
from bea_engine.ledger import appending
from bea_engine.ledger.proposal import Proposal
from tests.test_short_sold_again_across_includes import (
    DOWN,
    _booked,
    _files,
    _in_one_file,
    _refusal,
    _row,
    _rows,
    _split,
    _write,
)
from tests.test_short_sold_again_the_same_day import BEFORE, DAY, GAINS, METHODS, NEXT, _entry, _line, _lots, _trade
from tests.test_uncosted_sale_refused import _bea

HEADLINE = (
    "A posting would close a short before the sale that opens it, made the same day in another file; nothing was "
    "written."
)
WHY = (
    "Beancount books one day's transactions by line number, whichever file holds them, so it finds too little of the "
    "short to close there."
)
ALL = [*METHODS, "NONE"]


def _deal(units: int, cost: str = "150.00 USD", price: str = "", *, at: str = "RH", what: str = "PUT150") -> Any:
    """The postings that sell or buy a contract; with a price, the gain is left to be filled in."""
    return tuple(leg.replace(" PUT ", f" {what} ") for leg in _trade(units, cost, price, at=at))


STO, BTC = _entry(DAY, "Open", *_deal(-1)), _deal(1, price="100.00")
STO_DEARER = _entry(DAY, "Dearer", *_deal(-1, "170.00 USD"))
OLDER = _entry(BEFORE, "Older", *_deal(-1))
OLDER_DEARER = _entry(BEFORE, "Older", *_deal(-1, "190.00 USD"))
SHORTED = _entry(DAY, "Open", *_deal(-10, "100.00 USD", what="HOOL"))
SHARES_BACK = _deal(10, "100.00 USD", "85.00", what="HOOL")


def _ahead(ledger: Path, postings: Sequence[str], sale: str, *, deed: str = "sale", into: str = "") -> str:
    """The refusal in full of the first of `postings` with a cost, naming the entry titled `sale`."""
    [holder] = [path for path in ledger.parent.rglob("*.bean") if f'"{sale}"' in path.read_text()]
    name = str(holder.relative_to(ledger.parent))
    account, units, commodity, rest = next(leg for leg in postings if "{" in leg).split(" ", 3)
    cost = rest[: rest.rindex("}") + 1]
    return (
        f'{HEADLINE} Proposed append (not written): The posting "{units} {commodity} {cost}" in {account} on {DAY} '
        f"would book ahead of that day's {deed} at {name}:{_line(holder, sale)}. {WHY} "
        f"Append it after that {deed}: rerun with --into {into or shlex.quote(name)}."
    )


def _pasted(said: str) -> Path:
    """The file that a refusal or a warning says to write into, as a shell reads it."""
    [command] = {rest.split(" instead", 1)[0].removesuffix(".") for rest in said.split("--into ")[1:]}
    [into] = shlex.split(command)
    return Path(into)


def _gains(ledger: Path) -> list[str]:
    """What the capital-gains report says of the ledger: each gain, and each reduction that it does not count."""
    found = report.answer(ledger, "capital-gains")
    rows = [f"{row['commodity']} {row['quantity']['number']:f}: {row['gain']['number']:.2f}" for row in found["rows"]]
    return sorted(rows) + [f"not counted: {one['commodity']}" for one in found["unpriced_reductions"]]


def _gains_in_one_file(tmp_path: Path) -> list[str]:
    return _gains(tmp_path / "one.bean")  # that `_in_one_file` wrote


@pytest.mark.parametrize("cost", ["{150.00 USD}", "{}", f"{{150.00 USD, {DAY}}}"], ids=["cost", "open", "dated"])
def test_the_commands_of_the_report_in_text_and_json(tmp_path: Path, cost: str) -> None:
    postings = ("Assets:Cash -100.00 USD", f"Assets:RH 1 PUT150 {cost} @ 100.00 USD", GAINS)
    typed = [part for posting in postings for part in ("-p", posting)]
    ledger = _split(tmp_path, STO)
    before = _files(tmp_path)
    where = f"{ledger.parent}/trades1.bean:{_line(tmp_path / 'trades1.bean', 'Open')}"
    lead = f'The posting "1 PUT150 {cost}" in Assets:RH on {DAY} would book ahead of that day\'s sale at {where}.'
    detail = f"Proposed append (not written): {lead} {WHY}"
    hint = "Append it after that sale: rerun with --into trades1.bean."

    for flags in ((), ("--json",)):
        command = (*flags, "--file", str(ledger), "--no-input", "add", "transaction", "Cover", "--date", DAY, *typed)
        refused = _bea(tmp_path, *command)

        assert (refused.returncode, refused.stdout) == (1, "")
        if flags:
            error = json.loads(refused.stderr)["error"]
            assert (error["message"], error["details"]) == (HEADLINE, [detail, hint])
        else:
            assert refused.stderr == f"Error: {HEADLINE}\n  {detail}\n  {hint}\n"
        assert _files(tmp_path) == before

    done = _bea(tmp_path, *command, "--into", "trades1.bean")

    assert (done.returncode, done.stderr) == (0, "")
    assert json.loads(done.stdout)["data"]["warnings"] == []
    assert _gains(ledger) == ["PUT150 1: 50.00"]


#: The files that hold the day, the cover entered from the root file, and the entry that it has to come after.
REFUSED: dict[str, tuple[tuple[str, ...], tuple[str, ...], str]] = {
    "the report": ((STO,), BTC, "Open"),
    "at its day": ((STO,), _deal(1, f"150.00 USD, {DAY}", "100.00"), "Open"),
    "a total cost": ((STO,), (BTC[0], "Assets:RH 1 PUT150 {{150.00 USD}} @ 100.00 USD", GAINS), "Open"),
    "expired": ((STO,), ("Assets:RH 1 PUT150 {150.00 USD} @ 0.00 USD", GAINS), "Open"),
    "a loss": ((STO,), _deal(1, price="180.00"), "Open"),
    "a fee, on margin": (
        (STO,), ("Liabilities:Margin -100.65 USD", "Expenses:Fees 0.65 USD", *BTC[1:]), "Open",
    ),
    "a roll": (
        (STO,), (BTC[1], "Assets:RH -1 PUT140 {120.00 USD}", "Assets:Cash 20.00 USD", GAINS), "Open",
    ),
    "the sale's own price beside its cost": (
        (_entry(DAY, "Open", "Assets:Cash 150.00 USD", "Assets:RH -1 PUT150 {150.00 USD} @ 150.00 USD"),), BTC, "Open",
    ),
    "a label in the sale": ((_entry(DAY, "Open", *_deal(-1, '150.00 USD, "a"')),), BTC, "Open"),
    "one of two": ((_entry(DAY, "Open", *_deal(-2)),), BTC, "Open"),
    "one of two, the other covered there": (
        (_entry(DAY, "Open", *_deal(-2)) + _entry(DAY, "Cover", *_deal(1, price="90.00")),), BTC, "Open",
    ),
    "two that were sold one by one": (
        (STO + _entry(DAY, "Second", *_deal(-1)),), _deal(2, price="100.00"), "Second",
    ),
    "one of two at their own costs": ((STO + STO_DEARER,), BTC, "Open"),
    "a short that was moved in": (
        (
            _entry(BEFORE, "Older", *_deal(-1, at="IB"))
            + _entry(
                DAY, "Move", f"Assets:IB 1 PUT150 {{150.00 USD, {BEFORE}}}",
                f"Assets:RH -1 PUT150 {{150.00 USD, {BEFORE}}}",
            ),
        ),
        BTC, "Move",
    ),
    "a second round trip": (
        (STO + _entry(DAY, "Cover", *_deal(1, price="90.00")) + _entry(DAY, "Again", *_deal(-1)),), BTC, "Again",
    ),
    "a third one, over two files": (
        (
            STO + _entry(DAY, "Cover", *_deal(1, price="90.00")) + _entry(DAY, "Again", *_deal(-1)),
            DOWN + _entry(DAY, "Cover again", *_deal(1, price="80.00")) + _entry(DAY, "Third", *_deal(-1)),
        ),
        BTC, "Third",
    ),
}  # fmt: skip
#: The same where a lot that is held is matched, so NONE books none of them so.
MATCHED: dict[str, tuple[tuple[str, ...], tuple[str, ...], str]] = {
    "{}": ((STO,), _deal(1, "", "100.00"), "Open"),
    "expired, {}": ((STO,), ("Assets:RH 1 PUT150 {} @ 0.00 USD", GAINS), "Open"),
    "assigned, {} and the cash left out": (
        (STO,), ("Assets:Cash", "Assets:RH 1 PUT150 {}", "Assets:RH 100 AAPL {148.50 USD}"), "Open",
    ),
    "one of an older day and one of this": ((OLDER + STO,), _deal(2, price="100.00"), "Open"),
    "the one of this day, {} for both": ((OLDER + STO,), _deal(2, "", "100.00"), "Open"),
    "beside an older one at another cost": ((OLDER_DEARER + STO,), BTC, "Open"),
    "the one of this day, by its date": ((OLDER + STO,), _deal(1, f"150.00 USD, {DAY}", "100.00"), "Open"),
    "one of two, bought back for its cost": ((_entry(DAY, "Open", *_deal(-2)),), _deal(1), "Open"),
    "one of two, expired with no price": (
        (_entry(DAY, "Open", *_deal(-2)),), ("Assets:RH 1 PUT150 {150.00 USD}", GAINS), "Open",
    ),
    "shares, {}": ((SHORTED,), _deal(10, "", "85.00", what="HOOL"), "Open"),
    "shares, {} and the cash left out": ((SHORTED,), ("Assets:Cash", "Assets:RH 10 HOOL {}"), "Open"),
    "a part of the shares": ((SHORTED,), _deal(4, "100.00 USD", "85.00", what="HOOL"), "Open"),
}  # fmt: skip


@pytest.mark.parametrize(
    ("name", "method"),
    [(name, method) for name in REFUSED for method in ALL] + [(name, method) for name in MATCHED for method in METHODS],
)
def test_a_cover_ahead_of_its_sale_is_refused_and_the_command_given_books_it(
    tmp_path: Path, name: str, method: str
) -> None:
    files, postings, sale = (REFUSED | MATCHED)[name]
    ledger = _split(tmp_path, *files, method=method)
    before = _files(tmp_path)

    said = _refusal(ledger, *postings)

    assert said == _ahead(ledger, postings, sale, deed="transfer" if sale == "Move" else "sale")
    assert _files(tmp_path) == before
    assert _write(ledger, *postings, into=_pasted(said)) == []
    assert _booked(ledger) == _in_one_file(tmp_path, "".join(files), *postings, method=method)
    assert _gains(ledger) == _gains_in_one_file(tmp_path)


#: Where the sale stands: the include line of the root file, the files, and what `--into` is told.
PLACES = {
    "two includes deep": ("sub/year.bean", {"sub/year.bean": 'include "q2/may.bean"\n', "sub/q2/may.bean": DOWN + STO}),
    "matched by a glob": ("y/*.bean", {"y/1.bean": "", "y/2.bean": DOWN + STO, "y/3.bean": DOWN + DOWN}),
    "a space in its name": ("my trades.bean", {"my trades.bean": DOWN + STO}),
    "a quote in its name": ("tom's.bean", {"tom's.bean": DOWN + STO}),
    "no last newline, and CRLF": ("t.bean", {"t.bean": (DOWN + STO).rstrip("\n").replace("\n", "\r\n")}),
    "a byte-order mark": ("t.bean", {"t.bean": "\ufeff" + DOWN + STO}),
    "a file that includes others below it": ("t.bean", {"t.bean": DOWN + STO + 'include "u.bean"\n', "u.bean": DOWN}),
}


@pytest.mark.parametrize("name", PLACES)
def test_the_command_reaches_the_file_of_the_sale(tmp_path: Path, name: str) -> None:
    included, files = PLACES[name]
    for path, content in files.items():
        (tmp_path / path).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / path).write_bytes(content.encode())
    ledger = _split(tmp_path, includes=f'include "{included}"\n')

    said = _refusal(ledger, *BTC)

    assert said == _ahead(ledger, BTC, "Open")
    typed = [part for posting in BTC for part in ("-p", posting)]
    into = shlex.split(said[said.index("--into ") :].removesuffix("."))
    done = _bea(
        tmp_path, "--file", str(ledger), "--no-input", "add", "transaction", "New", "--date", DAY, *typed, *into
    )
    assert (done.returncode, done.stderr) == (0, "")
    assert _gains(ledger) == ["PUT150 1: 50.00"]


@pytest.mark.parametrize("last", [0, 1], ids=["the first file goes further", "the second file goes further"])
def test_sales_of_the_day_in_two_files(tmp_path: Path, last: int) -> None:
    """Each cover goes behind its own sale, and one of both behind the one further down, whichever file that is in."""
    files = [STO, _entry(DAY, "Second", *_deal(-1))]
    files[last] = DOWN + files[last]
    ledger = _split(tmp_path, *files)
    both = _deal(2, price="100.00")

    said = _refusal(ledger, *both)

    assert said == _ahead(ledger, both, ["Open", "Second"][last])
    assert _write(ledger, *both, into=_pasted(said)) == []
    assert _gains(ledger) == ["PUT150 2: 100.00"]

    ledger = _split(tmp_path, STO, DOWN + STO_DEARER)
    for cover, sale in ((BTC, "Open"), (_deal(1, "170.00 USD", "120.00"), "Dearer")):
        said = _refusal(ledger, *cover)
        assert said == _ahead(ledger, cover, sale)
        assert _write(ledger, *cover, into=_pasted(said)) == []
    assert _gains(ledger) == ["PUT150 1: 50.00", "PUT150 1: 50.00"]


@pytest.mark.parametrize("last", [0, 1], ids=["the put further down", "the call further down"])
def test_two_shorts_of_two_files_bought_back_in_one_entry(tmp_path: Path, last: int) -> None:
    files = [STO, _entry(DAY, "Call", *_deal(-1, "90.00 USD", what="CALL90"))]
    files[last] = DOWN + files[last]
    ledger = _split(tmp_path, *files)
    both = ("Assets:Cash -150.00 USD", BTC[1], "Assets:RH 1 CALL90 {90.00 USD} @ 50.00 USD", GAINS)

    said = _refusal(ledger, *both)

    for name, sale in (("trades1.bean", "Open"), ("trades2.bean", "Call")):
        assert f"would book ahead of that day's sale at {name}:{_line(tmp_path / name, sale)}." in said
    into = f"trades{last + 1}.bean"
    assert said.count("--into ") == said.count(f"rerun with --into {into}.") == 2
    assert _write(ledger, *both, into=Path(into)) == []
    assert _gains(ledger) == ["CALL90 1: 40.00", "PUT150 1: 50.00"]


def test_a_short_that_is_covered_there_already(tmp_path: Path) -> None:
    """A second cover closes nothing behind the sale either, so no place is named for it."""
    ledger = _split(tmp_path, STO + _entry(DAY, "Cover", *BTC))

    assert "ahead of that day" not in " ".join(_write(ledger, *BTC))

    # Nor where the cover that is there would find nothing left to close.
    ledger = _split(tmp_path, STO, DOWN + _entry(DAY, "Cover", *_deal(1, "", "100.00")))
    said = _refusal(ledger, *BTC)
    assert "trades2.bean" in said
    assert HEADLINE not in said


def test_the_sale_in_the_root_file_or_the_cover_in_a_new_one(tmp_path: Path) -> None:
    trades = tmp_path / "trades.bean"
    trades.write_text("")
    ledger = _split(tmp_path, includes='include "trades.bean"\n')
    ledger.write_text(ledger.read_text() + DOWN + STO)

    said = _refusal(ledger, *BTC, into=trades)

    assert said == _ahead(ledger, BTC, "Open")
    assert _pasted(said) == Path("main.bean")
    assert _write(ledger, *BTC, into=Path("main.bean")) == []
    assert _gains(ledger) == ["PUT150 1: 50.00"]

    ledger = _split(tmp_path, STO, includes='include "trades*.bean"\n')
    new = tmp_path / "trades2.bean"

    assert _refusal(ledger, *BTC, into=new) == _ahead(ledger, BTC, "Open")
    assert not new.exists()


@pytest.mark.parametrize("lines", [0, 6, *range(8, 14), 24])
def test_the_cover_lands_before_between_or_after_the_trades(tmp_path: Path, lines: int) -> None:
    """The root file ends in line 10. A cover below its sale there is written, and it is told of one above it."""
    day = STO + _entry(DAY, "Lunch", "Assets:Cash -9.00 USD", "Expenses:Fees 9.00 USD") + STO_DEARER
    ledger = _split(tmp_path, day, down="\n" * lines)
    sold = _line(tmp_path / "trades1.bean", "Open")

    if sold < len(ledger.read_text().splitlines()) + 2:
        assert _write(ledger, *BTC) == []
    else:
        assert _write(ledger, *BTC, into=_pasted(_refusal(ledger, *BTC))) == []

    assert _gains(ledger) == ["PUT150 1: 50.00"]


#: What is written without a word: the same wherever it stands, or right ahead of the sale only.
WRITTEN: dict[str, tuple[tuple[str, ...], tuple[str, ...]]] = {
    "an older short, by its date": ((OLDER + STO,), _deal(1, f"150.00 USD, {BEFORE}", "100.00")),
    "an older short at another cost": ((OLDER_DEARER + STO,), _deal(1, "190.00 USD", "100.00")),
    "a sale at another cost": ((STO_DEARER, DOWN + OLDER), BTC),
    "a sale of the next day": ((OLDER + _entry(NEXT, "Later", *_deal(-1)),), BTC),
    "a sale at the other broker": ((OLDER + _entry(DAY, "Other", *_deal(-1, at="IB")),), BTC),
    "a sale of another contract": ((OLDER + _entry(DAY, "Other", *_deal(-1, what="PUT140")),), BTC),
    "bought back for what it was sold at": ((STO,), _deal(1)),
    "a contract bought, and sold at a gain that day": (
        (_entry(DAY, "Sell", *_deal(-1, price="170.00")),), _deal(1),
    ),
    "shares bought, and sold that day": (
        (_entry(DAY, "Sell", *_deal(-10, "100.00 USD", "105.00", what="HOOL")),), _deal(10, "100.00 USD", what="HOOL"),
    ),
    "shares bought at a price that is their cost": (
        (_entry(DAY, "Sell", *_deal(-4, "100.00 USD", "105.00", what="HOOL")),),
        _deal(10, "100.00 USD", "100.00", what="HOOL")[:2],
    ),
    "shares that vest, with some sold for the tax": (
        (_entry(DAY, "Sell", *_deal(-4, "100.00 USD", "100.00", what="HOOL")[:2]),),
        ("Assets:RH 10 HOOL {100.00 USD}", GAINS),
    ),
    "shares that vest, with their price beside their cost": (
        (_entry(DAY, "Sell", *_deal(-10, "100.00 USD", "105.00", what="HOOL")),),
        ("Assets:RH 10 HOOL {100.00 USD} @ 100.00 USD", GAINS),
    ),
    "shares of an employee plan, some of them sold": (
        (_entry(DAY, "Sell", *_deal(-4, "100.00 USD", "100.00", what="HOOL")[:2]),), SHARES_BACK,
    ),
    "shares bought where a short of them is older": (
        (_entry(BEFORE, "Older", *_deal(-10, "100.00 USD", what="HOOL")) + SHORTED,),
        _deal(10, f"100.00 USD, {BEFORE}", "85.00", what="HOOL"),
    ),
}  # fmt: skip


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("name", WRITTEN)
def test_what_is_no_cover_of_that_sale_is_written_without_a_word(tmp_path: Path, name: str, method: str) -> None:
    files, postings = WRITTEN[name]
    ledger = _split(tmp_path, *files, method=method)

    assert _write(ledger, *postings) == []

    # As in one file where it is entered ahead of that sale, and no lot of the wrong sign is left.
    assert _booked(ledger)
    ahead = tmp_path / "ahead.bean"
    ahead.write_text(re.sub(r"include .*\n", "", ledger.read_text()) + "".join(files))
    assert _booked(ledger) == _booked(ahead)
    assert _gains(ledger) == _gains(ahead)


@pytest.mark.parametrize("price", ["", " @ 100.00 USD"], ids=["no price", "at its cost"])
def test_more_shares_sold_than_bought_is_refused_as_before(tmp_path: Path, price: str) -> None:
    """The rest may be another purchase, still to be entered: no word of a short."""
    ledger = _split(tmp_path, SHORTED)

    said = _refusal(ledger, "Assets:Cash -400.00 USD", f"Assets:RH 4 HOOL {{100.00 USD}}{price}")

    assert 'Not enough lots to reduce "-10 HOOL {100.00 USD}"' in said
    assert "short" not in said


#: What is written with a warning, and what the report asks for or lists then.
WARNED: dict[str, tuple[str, tuple[str, ...], str]] = {
    "expired, no price": (STO, ("Assets:RH 1 PUT150 {150.00 USD}", GAINS), "price"),
    "bought back, no price": (STO, ("Assets:Cash -100.00 USD", "Assets:RH 1 PUT150 {150.00 USD}", GAINS), "price"),
    "assigned": (
        STO,
        ("Assets:Cash -15000.00 USD", "Assets:RH 1 PUT150 {150.00 USD}", "Assets:RH 100 AAPL {148.50 USD}"),
        "price",
    ),
    "shares": (SHORTED, SHARES_BACK, "cover"),
}
SAID = {
    "price": (
        "the lots and the income are right, but `report capital-gains` asks for the price of that sale. To have it "
        "ask for this one's, move it below that sale, or write it with --into trades1.bean instead."
    ),
    "cover": (
        "if it closes the short opened there, `report capital-gains` lists no cover, so move it below that sale, or "
        "write it with --into trades1.bean instead. If the units given up there are these, nothing is missing."
    ),
}


@pytest.mark.parametrize("method", ALL)
@pytest.mark.parametrize("name", WARNED)
def test_what_may_be_right_ahead_of_the_sale_is_written_with_a_warning(tmp_path: Path, name: str, method: str) -> None:
    day, postings, about = WARNED[name]
    ledger = _split(tmp_path, day, method=method)

    [warned] = _write(ledger, *postings)

    said = _ahead(ledger, postings, "Open")
    lead = said[said.index("The posting") : said.index(f". {WHY}")].replace("would book", "books")
    assert warned.replace(f"{tmp_path.resolve()}/", "") == f"{lead}, which then closes it: {SAID[about]}"
    lots = _lots(ledger)
    # Written where the warning says, it is right and nothing is said.
    ledger = _split(tmp_path, day, method=method)
    assert _write(ledger, *postings, into=_pasted(warned)) == []
    assert _lots(ledger) == lots
    assert _booked(ledger) == _in_one_file(tmp_path, day, *postings, method=method)


def _cover(price: str, title: str = "Cover") -> dict[str, Any]:
    return _row(title, DAY, *_deal(1, price=price))


SELL_AGAIN = _row("Again", DAY, *_deal(-1))
LUNCH = _row("Lunch", DAY, "Assets:Cash -9.00 USD", "Expenses:Fees 9.00 USD")


def _refused_rows(ledger: Path, *rows: dict[str, Any], **options: Any) -> str:
    with pytest.raises(protocol.EngineError) as refused:
        _rows(ledger, *rows, **options)
    said = " ".join([str(refused.value), *(str(line) for line in refused.value.details or [])])
    return said.replace(f"{ledger.parent.resolve()}/", "")


def test_the_cover_in_a_batch(tmp_path: Path) -> None:
    ledger = _split(tmp_path, STO)
    before = _files(tmp_path)

    said = _refused_rows(ledger, LUNCH, _cover("100.00"))

    assert said.startswith(
        f"{HEADLINE} Pass --partial to append the 1 valid row. Row 2: Proposed append (not written):"
    )
    assert _files(tmp_path) == before
    assert _rows(ledger, LUNCH, _cover("100.00"), into=_pasted(said))["warnings"] == []
    assert _gains(ledger) == ["PUT150 1: 50.00"]

    ledger = _split(tmp_path, STO)
    said = _refused_rows(ledger, LUNCH, _cover("100.00"), partial=True)

    assert said.startswith("Added 1 of 2 transactions; 1 row was rejected. Row 2: Proposed append (not written):")
    assert '"Lunch"' in ledger.read_text()
    assert _write(ledger, *BTC, into=_pasted(said)) == []
    assert _gains(ledger) == ["PUT150 1: 50.00"]

    # What closes the same lot in either place goes along.
    ledger = _split(tmp_path, OLDER + STO)
    rows = [_row("Older cover", DAY, *_deal(1, f"150.00 USD, {BEFORE}", "80.00")), _cover("100.00")]
    said = _refused_rows(ledger, *rows)
    assert said.endswith("Append it after that sale: rerun with --into trades1.bean.")
    assert _rows(ledger, *rows, into=_pasted(said))["warnings"] == []
    assert _gains(ledger) == ["PUT150 1: 50.00", "PUT150 1: 70.00"]


SHORT = {"RH": "-1 PUT150 150.00"}


@pytest.mark.parametrize("partial", [False, True], ids=["whole", "partial"])
def test_a_batch_that_brings_the_sale_books_in_either_order(tmp_path: Path, partial: bool) -> None:
    """Its own rows are put in order (w1/790), beside a sale of the day in another file as without one."""
    for rows in ([SELL_AGAIN, _cover("100.00")], [_cover("100.00"), SELL_AGAIN]):
        # In the last ledger, the sale there stands between the lines of the two rows.
        for there, down, left in (("", DOWN, {}), (STO, DOWN, SHORT), (STO, "\n" * 13, SHORT)):
            ledger = _split(tmp_path, there, down=down)

            assert _rows(ledger, *rows, partial=partial)["warnings"] == []

            assert _gains(ledger) == ["PUT150 1: 50.00"]
            assert _lots(ledger) == left


def test_a_batch_that_covers_on_two_days(tmp_path: Path) -> None:
    """Each row is told of the sale of its own day, and both go to the file of the one further down."""
    ledger = _split(tmp_path, STO, DOWN + _entry(NEXT, "Next", *_deal(-1)))
    rows = [_cover("100.00"), _row("Cover next", NEXT, *_deal(1, price="80.00"))]

    said = _refused_rows(ledger, *rows)

    for number, day, name, sale in ((1, DAY, "trades1.bean", "Open"), (2, NEXT, "trades2.bean", "Next")):
        [row] = re.findall(rf"Row {number}: (.*?)rerun", said)
        assert f"on {day} would book ahead of that day's sale at {name}:{_line(tmp_path / name, sale)}." in row
    assert said.count("--into ") == said.count("rerun with --into trades2.bean.") == 2
    assert _rows(ledger, *rows, into=Path("trades2.bean"))["warnings"] == []
    assert _gains(ledger) == ["PUT150 1: 50.00", "PUT150 1: 70.00"]


def test_a_row_that_fails_beside_a_purchase_is_the_one_refused(tmp_path: Path) -> None:
    ledger = _split(tmp_path, STO)

    said = _refused_rows(ledger, _row("Bought", DAY, *_deal(1)), _row("Sell", DAY, *_deal(-2, price="170.00")))

    assert "Row 2: " in said
    assert "Row 1: " not in said
    assert HEADLINE not in said

    ledger = _split(tmp_path, STO + _entry(DAY, "Calls", *_deal(-2, "90.00 USD", what="CALL90")))
    rows = [_row("Bought", DAY, *_deal(1)), _row("One of two", DAY, *_deal(1, "90.00 USD", what="CALL90"))]
    said = _refused_rows(ledger, *rows)
    assert said.startswith(f"{HEADLINE} Pass --partial to append the 1 valid row. Row 2: ")
    assert "Row 1: " not in said


def test_a_batch_that_covers_sells_again_and_covers(tmp_path: Path) -> None:
    rows = [_cover("100.00"), SELL_AGAIN, _cover("80.00", "Cover again"), LUNCH]
    for seed in range(4):
        random.Random(seed).shuffle(rows)
        ledger = _split(tmp_path, STO)

        said = _refused_rows(ledger, *rows)
        assert _rows(ledger, *rows, into=_pasted(said))["warnings"] == []
        assert _gains(ledger) == ["PUT150 1: 50.00", "PUT150 1: 70.00"]

        ledger = _split(tmp_path, STO)
        said = _refused_rows(ledger, *rows, partial=True)
        assert "Added 3 of 4 transactions; 1 row was rejected." in said
        [left] = [row for row in rows if f'"{row["narration"]}"' not in ledger.read_text()]
        assert _rows(ledger, left, into=_pasted(said))["warnings"] == []
        assert _gains(ledger) == ["PUT150 1: 50.00", "PUT150 1: 70.00"]


@pytest.mark.parametrize(
    ("bought", "sold"),
    [
        (("Assets:RH 10 HOOL {100.00 USD}", GAINS), _deal(-4, "100.00 USD", "105.00", what="HOOL")),
        (SHARES_BACK, _deal(-10, "100.00 USD", "105.00", what="HOOL")),
        (_deal(1, "120.00 USD", what="PUT140"), _deal(-1, "120.00 USD", "130.00", what="PUT140")),
    ],
    ids=["a vest", "an employee plan", "a contract"],
)
def test_a_cover_beside_a_purchase_that_has_to_stay_ahead_goes_by_itself(
    tmp_path: Path, bought: tuple[str, ...], sold: tuple[str, ...]
) -> None:
    """With `--into` for the whole batch, the purchase would come after the sale of what it bought."""
    day = STO + _entry(DAY, "Sell", *sold)
    ledger, one = _split(tmp_path, day), tmp_path / "one.bean"
    one.write_text(
        ledger.read_text().replace('include "trades1.bean"\n', "")
        + "".join([_entry(DAY, "Bought", *bought), day, _entry(DAY, "New", *BTC)])
    )
    rows = [_row("Bought", DAY, *bought), _cover("100.00")]

    said = _refused_rows(ledger, *rows)

    assert "Row 2: " in said
    assert said.endswith("Append it after that sale: rerun it by itself with --into trades1.bean.")
    assert _refused_rows(ledger, *rows, partial=True).endswith(said[said.index("Append it") :])
    assert '"Bought"' in ledger.read_text()
    assert _write(ledger, *BTC, into=_pasted(said)) == []
    assert _booked(ledger) == _booked(one)
    assert _gains(ledger) == _gains(one)
    assert "PUT150 1: 50.00" in _gains(ledger)


def test_text_that_the_engine_appends(tmp_path: Path) -> None:
    ledger, cover = _split(tmp_path, STO), _entry(DAY, "New", *BTC)

    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(ledger, cover)
    assert str(refused.value) == HEADLINE
    assert (refused.value.details or [])[-1] == "Append it after that sale: rerun with --into trades1.bean."
    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(ledger, _entry(DAY, "New", "Assets:Cash -90.00 USD", BTC[1], "Income:Premium -50.00 USD"))
    assert "Transaction does not balance" in str(refused.value.details)
    assert str(refused.value) != HEADLINE

    assert appending.answer(ledger, cover, into=Path("trades1.bean"))["warnings"] == []
    assert _gains(ledger) == ["PUT150 1: 50.00"]


def _imported(tmp_path: Path, ledger: Path, entry: str, *flags: str) -> Any:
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
        f"        return parser.parse_string({entry!r})[0]\n\n\n"
        "CONFIG = [Broker()]\n"
    )
    command = ("--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "broker.txt"))
    command += ("--config", str(tmp_path / "imp.py"), "--duplicates", "include", "--apply", *flags)
    return _bea(tmp_path, *command)


def test_an_import_writes_what_it_wrote_and_warns(tmp_path: Path) -> None:
    ledger = _split(tmp_path, STO)

    done = _imported(tmp_path, ledger, _entry(DAY, "New", *BTC))

    assert done.returncode == 0, done.stdout + done.stderr
    [warned] = [line for line in json.loads(done.stdout)["data"]["validation_warnings"] if "ahead of" in line]
    assert warned.endswith(
        ", which then closes it: `report capital-gains` lists no cover. To have it listed, move it below that sale, or "
        "write it with --into trades1.bean instead."
    )
    assert _gains(ledger) == ["not counted: PUT150"]

    # One that Beancount refused, blaming its cost, is refused for its place.
    ledger = _split(tmp_path, STO)
    done = _imported(tmp_path, ledger, _entry(DAY, "New", *_deal(1, "", "100.00")))
    assert done.returncode == 1
    assert "rerun with --into trades1.bean" in done.stderr + done.stdout

    done = _imported(tmp_path, ledger, _entry(DAY, "New", *_deal(1, "", "100.00")), "--into", "trades1.bean")
    assert done.returncode == 0, done.stdout + done.stderr
    assert _gains(ledger) == ["PUT150 1: 50.00"]


def test_a_ledger_that_has_a_cover_ahead_of_its_sale_is_written_to_without_a_word_of_it(tmp_path: Path) -> None:
    ledger = _split(tmp_path, STO + STO_DEARER)
    ledger.write_text(ledger.read_text() + _entry(DAY, "Cover", *BTC))

    assert _rows(ledger, LUNCH)["warnings"] == []
    assert _write(ledger, *_deal(10, "100.00 USD", what="HOOL")) == []
    assert _write(ledger, *_deal(-1, "120.00 USD", what="PUT140")) == []
    dearer = _deal(1, "170.00 USD", "120.00")
    assert _refusal(ledger, *dearer) == _ahead(ledger, dearer, "Dearer")


def test_errors_that_the_ledger_has_already(tmp_path: Path) -> None:
    """They are no reason to take the place of the cover for right, and `--allow-errors` does not write it there."""
    wrong = _entry("2026-02-01", "Wrong", "Assets:Cash 5.00 USD", "Expenses:Fees -4.00 USD")
    ledger = _split(tmp_path, wrong + STO)

    for allow_errors in (False, True):
        assert _refusal(ledger, *BTC, allow_errors=allow_errors) == _ahead(ledger, BTC, "Open")
    assert _write(ledger, *BTC, into=Path("trades1.bean"), allow_errors=True)
    assert "PUT150 1: 50.00" in _gains_with_errors(ledger)

    # A cover with a mistake of its own is told of that.
    said = _refusal(ledger, "Assets:Nowhere -100.00 USD", *BTC[1:])
    assert "Invalid reference to unknown account 'Assets:Nowhere'" in said
    assert HEADLINE not in said
    said = _refusal(ledger, "Assets:Cash -90.00 USD", BTC[1], "Income:Premium -50.00 USD")
    assert "Transaction does not balance" in said
    assert HEADLINE not in said
    said = _refusal(ledger, *BTC, "Assets:RH -5 FUND {} @ 3.00 EUR", "Assets:Cash 15.00 EUR")
    assert "Too many missing numbers for currency group 'EUR'" in said
    assert HEADLINE not in said


def test_a_sale_that_failed_already_says_nothing_of_a_purchase(tmp_path: Path) -> None:
    ledger = _split(tmp_path, STO + _entry(DAY, "Wrong", *_deal(-1, "", "170.00")))

    said = " ".join(_write(ledger, *_deal(1), allow_errors=True))

    assert "Too many missing numbers" in said
    assert "ahead of that day" not in said


def _gains_with_errors(ledger: Path) -> list[str]:
    found = report.answer(ledger, "capital-gains", allow_errors=True)
    return [f"{row['commodity']} {row['quantity']['number']:f}: {row['gain']['number']:.2f}" for row in found["rows"]]


def test_income_under_another_name(tmp_path: Path) -> None:
    named = 'option "name_income" "Einnahmen"\n'
    ledger = _split(tmp_path, STO)
    ledger.write_text(named + ledger.read_text().replace("Income:", "Einnahmen:"))
    (tmp_path / "trades1.bean").write_text(named + DOWN + STO)
    cover = (*BTC[:2], "Einnahmen:Premium")

    assert _refusal(ledger, *cover) == _ahead(ledger, cover, "Open")

    assert _write(ledger, *cover, into=Path("trades1.bean")) == []
    assert _gains(ledger) == ["PUT150 1: 50.00"]


def test_a_sale_in_an_encrypted_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """No command writes there. A fake `gpg` on PATH stands in for the real decryption."""
    (tmp_path / "bin").mkdir()
    (tmp_path / "plain.txt").write_text(DOWN + STO)
    gpg = tmp_path / "bin" / "gpg"
    gpg.write_text(f"#!/bin/sh\nexec /bin/cat {shlex.quote(str(tmp_path / 'plain.txt'))}\n")
    gpg.chmod(0o755)
    monkeypatch.setenv("PATH", str(tmp_path / "bin"), prepend=":")
    (tmp_path / "trades.bean.asc").write_text(
        "-----BEGIN PGP MESSAGE-----\n\nhQEMA0opaque\n-----END PGP MESSAGE-----\n"
    )
    ledger = _split(tmp_path, includes='include "trades.bean.asc"\n')

    said = _refusal(ledger, *BTC)

    assert said.endswith(
        "Append it after that sale: trades.bean.asc is encrypted, and bea does not write to it, so add it there by "
        "hand."
    )


@pytest.mark.parametrize(
    ("day", "postings", "tried"),
    [
        (DOWN + STO, BTC, [Path("trades1.bean")]),
        (STO + _entry(DAY, "Cover", *BTC), _deal(1), []),
        (DOWN + _entry(DAY, "Other", *_deal(-1, what="PUT140")), _deal(1), []),
        (DOWN + _entry(DAY, "Bought", *_deal(1)), _deal(1), []),
        (DOWN + OLDER + STO, _deal(1, f"150.00 USD, {BEFORE}", "100.00"), []),
        (DOWN + SHORTED, _deal(10, "100.00 USD", what="HOOL"), []),
        (DOWN + STO, _deal(-1), []),
    ],
    ids=[
        "ahead of its sale",
        "sold and covered above it",
        "another contract sold",
        "bought there too",
        "an older short",
        "shares bought",
        "sold again",
    ],
)
def test_only_a_cover_ahead_of_a_sale_pays_for_a_load_behind_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, day: str, postings: tuple[str, ...], tried: list[Path]
) -> None:
    ledger, seen, load = _split(tmp_path, day, down=""), list[Path](), Proposal.appended_to

    def noted(proposal: Proposal, path: Path) -> Any:
        seen.append(path.relative_to(tmp_path.resolve()))
        return load(proposal, path)

    monkeypatch.setattr(Proposal, "appended_to", noted)
    if tried:
        _refusal(ledger, *postings)
    else:
        assert _write(ledger, *postings) == []

    assert seen == tried


@pytest.mark.parametrize("seed", range(12))
def test_a_day_entered_from_the_root_file_books_as_it_was_traded(tmp_path: Path, seed: int) -> None:
    """Round trips of two contracts, at two premiums, in one to three files; the last cover comes from the root file,
    or goes where it is told."""
    rng = random.Random(seed)
    trades: list[tuple[str, str, int, str]] = []
    for what in ("PUT150", "CALL90"):
        for _ in range(rng.randint(1, 3)):
            cost = rng.choice(("150.00 USD", "120.00 USD"))
            trades += [(what, cost, -1, ""), (what, cost, 1, rng.choice(("100.00", "0.00", "200.00")))]
    while trades and trades[-1][2] < 0:
        trades.pop()
    *done, last = trades
    texts = [
        _entry(DAY, f"Trade {number}", *_deal(units, cost, price, what=what))
        for number, (what, cost, units, price) in enumerate(done)
    ]
    cuts = sorted(rng.sample(range(len(texts) + 1), min(2, len(texts))))
    files = ["".join(texts[start:end]) for start, end in zip([0, *cuts], [*cuts, None], strict=True)]
    ledger = _split(tmp_path, *(DOWN * number + text for number, text in enumerate(files)))
    what, cost, units, price = last
    cover = _deal(units, cost, price, what=what)

    said = _refusal(ledger, *cover)

    assert said.startswith(HEADLINE)
    assert _write(ledger, *cover, into=_pasted(said)) == []
    assert _booked(ledger) == _in_one_file(tmp_path, "".join(files), *cover)
    assert _gains(ledger) == _gains_in_one_file(tmp_path)

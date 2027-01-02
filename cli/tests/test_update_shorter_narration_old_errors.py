"""A narration typed over several lines is written on one, and the errors below it stay the ones they were (w1/807).

`bea update` puts every line below such an entry one or more up. The errors of the ledger before and after a write
were compared by the line they are on, so each old error below read as one that the change makes: a month that does
not reconcile yet refused the new words with "would introduce 1 new ledger error(s)", `--allow-errors` or not.
Lines are now compared by the number they had. What a message names is the line in the file as its reader finds it:
as written, or as it was where nothing is written.
"""

from __future__ import annotations

import itertools
import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from typer.testing import CliRunner

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding, rewrites, updating, write
from bea_engine.ledger.entry_places import line_after, line_before
from cli.main import app
from tests.test_backdated_lot_names_the_old_sale import BOUGHT, FIFO, TWO_LOTS, _buy, _sell
from tests.test_backdated_lot_names_the_old_sale import OPENS as DATED_OPENS
from tests.test_backdated_lot_names_the_old_sale import _entry as _dated
from tests.test_late_lot_names_the_changed_gain import ELSEWHERE, MOVES, _bare, _booked, _edit, _ways
from tests.test_update_names_what_loses_its_lot import BUY, MORE, MOVED, SOLD, TO_KRAKEN
from tests.test_update_names_what_loses_its_lot import OPENS as CRYPTO_OPENS

ACCOUNTS = ["Assets:Checking USD", "Assets:Savings USD", "Expenses:Food", "Expenses:Uncategorized"]
OPENS = 'option "operating_currency" "USD"\n' + "".join(f"2026-01-01 open {account}\n" for account in ACCOUNTS)
OPENS += "2025-01-01 open Expenses:Gone\n2025-12-31 close Expenses:Gone\n"
TWO_LINES = '"Card 1234\nfor the party"'
TYPO = "Invalid reference to unknown account 'Expenses:Fod'"
OLD_TYPO = '2026-02-03 * "Bus"\n  Assets:Checking  -3.00 USD\n  Expenses:Transport\n'
SHORT = {"id": "T-2", "narration": "Party"}


def _entry(ref: str = "T-2", words: str = TWO_LINES, account: str = "Expenses:Food", day: str = "2026-01-06") -> str:
    return f'{day} * "Market" {words}\n  ref: "{ref}"\n  Assets:Checking  -40.00 USD\n  {account}  40.00 USD\n'


def _holds(units: str, day: str = "2026-02-01") -> str:
    return f"{day} balance Assets:Checking  {units} USD\n"


def _write(folder: Path, *parts: str, **included: str) -> Path:
    for name, text in included.items():
        (folder / f"{name}.bean").write_text(text)
    ledger = folder / "main.bean"
    ledger.write_text("".join([OPENS, *(f'include "{name}.bean"\n' for name in included), *parts]))
    return ledger


def _errors(ledger: Path) -> list[str]:
    """Where Beancount by itself finds the errors, read at a path of its own: it can answer a path as it was before."""
    text = ledger.read_bytes()
    for copy in (ledger.with_name(f"read-{number}.bean") for number in itertools.count()):
        if not copy.exists():
            copy.write_bytes(text)
            return [
                f"{Path(error.source['filename']).name.replace(copy.name, ledger.name)}:{error.source['lineno']}"
                for error in loader.load_file(str(copy))[1]
            ]
    raise AssertionError


def _at(ledger: Path, start: str, name: str = "main.bean") -> str:
    """The place of the one line that starts so, as the file stands."""
    lines = (ledger.parent / name).read_text("utf-8-sig").split("\n")
    [number] = [number for number, line in enumerate(lines, 1) if line.startswith(start)]
    return f"{name}:{number}"


def _run(ledger: Path, *rows: dict[str, Any], apply: bool = True, allow: bool = True) -> dict[str, Any]:
    """What one row or a batch answers, its refusal included, without the folder's name."""
    request: dict[str, Any] = {"rows": list(rows)} if len(rows) > 1 else rows[0]
    kind = "transactions" if len(rows) > 1 else "transaction"
    try:
        answer = updating.answer(ledger, kind, request, apply=apply, allow_errors=allow)
    except protocol.LedgerError as exc:
        answer = {"message": str(exc), "details": exc.details, **(exc.result or {})}
    return json.loads(json.dumps(answer).replace(f"{ledger.parent.resolve()}/", "").replace(f"{ledger.parent}/", ""))


def _named(texts: list[str]) -> list[str]:
    """The places that lines start with."""
    return [place[0] for text in texts if (place := re.match(r"[\w.]+:\d+(?=: )", text))]


@pytest.mark.parametrize("batch", [False, True])
@pytest.mark.parametrize("as_json", [False, True])
def test_a_month_that_does_not_reconcile_takes_shorter_words(tmp_path: Path, batch: bool, as_json: bool) -> None:
    ledger = _write(tmp_path, _entry(account="Expenses:Uncategorized"), "\n", _holds("900.00"))
    text = ledger.read_text()
    row = {**SHORT, **({"account": "Expenses:Food", "flag": "!"} if batch else {})}
    (tmp_path / "fix.json").write_text(json.dumps([row]))
    one = ("transaction", "--id", "T-2", "--narration", "Party")
    asked = ("transactions", "--from", str(tmp_path / "fix.json")) if batch else one

    def bea(*more: str) -> Any:
        flags = ["--json"] if as_json else []
        return CliRunner().invoke(app, [*flags, "--file", str(ledger), "update", *asked, *more])

    was = _at(ledger, "2026-02-01 balance")
    refused = bea("--apply")
    assert refused.exit_code == 1 and "The ledger already has 1 error(s)" in refused.output
    assert f"{was}: Balance failed" in refused.output
    shown = bea("--allow-errors")
    assert shown.exit_code == 0, shown.output
    assert ledger.read_text() == text
    written = bea("--allow-errors", "--apply")
    assert written.exit_code == 0, written.output
    assert '"Market" "Party"\n' in ledger.read_text()
    now = _at(ledger, "2026-02-01 balance")
    assert now != was and _errors(ledger) == [now]
    assert f"{now}: Balance failed for 'Assets:Checking'" in written.output and "new ledger error" not in written.output
    assert was not in written.output
    if not batch:  # a batch's preview does not repeat what the ledger has
        assert f"{was}: Balance failed for 'Assets:Checking'" in shown.output and now not in shown.output


def _with_mark(text: bytes) -> bytes:
    return b"\xef\xbb\xbf" + text


def _as_it_is(text: bytes) -> bytes:
    return text


@pytest.mark.parametrize(
    "shape",
    [_as_it_is, _with_mark, lambda text: text.replace(b"\n", b"\r\n"), lambda text: text.rstrip(b"\n")],
    ids=["plain", "byte-order mark", "line endings", "no last newline"],
)
@pytest.mark.parametrize(
    "words",
    [
        TWO_LINES,
        '"one\ntwo\nthree"',
        '"one\n\n  Assets:Checking  1.00 USD\n\n2026-01-09 open Assets:Other\n; end"',
        '"Card 1234\n2026-02-01 balance Assets:Checking  900.00 USD"',
    ],
    ids=["two", "three", "blank and like a directive", "like the assertion"],
)
def test_every_shape_of_a_file(tmp_path: Path, words: str, shape: Callable[[bytes], bytes]) -> None:
    """The old errors are an assertion, an entry with an account never opened, and one whose posting is at fault."""
    sale = '2026-02-04 * "Two amounts left out"\n  Assets:Checking\n  Assets:Savings\n  Expenses:Food  1.00 USD\n'
    ledger = _write(tmp_path, _entry("T-1"), _entry(words=words), _holds("900.00"), OLD_TYPO, sale)
    ledger.write_bytes(shape(ledger.read_bytes()))
    was = _errors(ledger)
    assert len(was) == 3
    answer = _run(ledger, {**SHORT, "narration": "Party for the whole street"})
    assert "message" not in answer, answer
    now = _errors(ledger)
    dropped = words.count("\n")
    assert [int(at.split(":")[1]) + dropped for at in now] == [int(at.split(":")[1]) for at in was]
    assert sorted(_named(answer["warnings"])) == sorted(now)


BATCH = [{"id": ref, "narration": words} for ref, words in (("T-1", "Up"), ("T-2", "Party"), ("T-3", "Down"))]


@pytest.mark.parametrize("rows", itertools.permutations(BATCH, 3))
def test_several_entries_of_a_batch_with_errors_between_and_below(tmp_path: Path, rows: tuple[Any, ...]) -> None:
    jan = _entry("T-1") + _holds("7.00", "2026-01-20") + _entry("T-2", '"a\nb\nc"') + OLD_TYPO + _holds("8.00")
    feb = _entry("T-3") + _holds("9.00", "2026-03-01")
    ledger = _write(tmp_path, _holds("6.00", "2026-04-01"), jan=jan, feb=feb)
    headers = {ref: "jan.bean" if ref != "T-3" else "feb.bean" for ref in ("T-1", "T-2", "T-3")}

    def lines(answer: dict[str, Any]) -> dict[str, int]:
        return {row["id"]: row["lineno"] for row in answer["rows"]}

    preview = _run(ledger, *rows, apply=False)
    assert (preview["rejected"], preview["ready"]) == (0, 3)
    assert lines(preview) == {"T-1": 1, "T-2": 7, "T-3": 1}
    answer = _run(ledger, *rows)
    assert "message" not in answer, answer
    # Each old error is told once, where it is when all of the files are written.
    assert sorted(_named(answer["warnings"])) == sorted(_errors(ledger))
    assert lines(answer) == {"T-1": 1, "T-2": 6, "T-3": 1}
    for ref, name in headers.items():
        text = (tmp_path / name).read_text().split("\n")
        assert text[lines(answer)[ref]] == f'  ref: "{ref}"'


def test_an_include_that_the_ledger_loads_twice_and_a_plugins_error_without_a_line(tmp_path: Path) -> None:
    (tmp_path / "x.bean").write_text('2026-01-02 note Assets:Checking "x"\n')
    plugin = 'plugin "beancount.plugins.check_commodity"\n'
    ledger = _write(tmp_path, plugin, _entry(), _holds("900.00"), 'include "x.bean"\ninclude "x.bean"\n')
    answer = _run(ledger, SHORT)
    assert "message" not in answer, answer
    [twice] = [line for line in answer["warnings"] if "already included" in line]
    last = len(ledger.read_text().split("\n")) - 1
    assert twice.startswith(f"main.bean:{last}: ") and twice.endswith(f"already included at main.bean:{last - 1}")
    assert any("Missing Commodity directive for 'USD'" in line for line in answer["warnings"])


def test_the_entrys_own_old_error_does_not_stop_its_words(tmp_path: Path) -> None:
    """It is the same error with the same account; one names the line of its posting, which moves as well."""
    ledger = _write(tmp_path, _entry(account="Expenses:Gone"))
    answer = _run(ledger, SHORT)
    assert "message" not in answer and _named(answer["warnings"]) == [_at(ledger, "2026-01-06")]

    lots = '2026-01-01 open Assets:Broker "FIFO"\n2026-01-02 * "Buy"\n  Assets:Broker  1 VTI {100.00 USD}\n'
    sale = f'2026-01-06 * "Sell" {TWO_LINES}\n  ref: "T-2"\n  Assets:Broker  -1 VTI {{200.00 USD}}\n  Assets:Checking\n'
    (tmp_path / "sale").mkdir()
    ledger = _write(tmp_path / "sale", lots, "  Assets:Checking\n", sale)
    answer = _run(ledger, SHORT)
    assert "message" not in answer, answer
    assert answer["warnings"][0].startswith(f"{_at(ledger, '2026-01-06')}: No position matches")


def _refused(ledger: Path, count: int, places: list[str], *rows: dict[str, Any]) -> list[str]:
    """Refuse the one row or the whole batch for so many new errors, at places of the file as it is, by every way."""
    texts = {file: file.read_bytes() for file in ledger.parent.glob("*.bean")}
    for apply in (False, True):
        answer = _run(ledger, *rows, apply=apply)
        said = [answer] if len(rows) == 1 else [row for row in answer["rows"] if row["status"] == "rejected"]
        details = [line for row in said for line in row["details"]]
        words = [answer["message"]] if len(rows) == 1 else [row["reason"] for row in said]
        assert all(f"would introduce {count} new ledger error(s)" in text for text in words) and words, answer
        assert sorted(set(_named(details))) == sorted(places)
    assert {file: file.read_bytes() for file in texts} == texts
    return details


class TestAnErrorThatTheChangeMakes:
    """It is refused beside an old one that the same change moves, and named where the file has it now."""

    def test_below_the_entry(self, tmp_path: Path) -> None:
        ledger = _write(tmp_path, _entry(), _holds("-40.00"), _holds("900.00", "2026-03-01"))
        row = {**SHORT, "account": "Assets:Checking=Assets:Savings"}
        below = _at(ledger, "2026-02-01")
        said = _refused(ledger, 1, [below], row)
        assert f"The existing assertion at {below} held at -40.00 USD before this write" in said[1]
        assert f"rewritten at {_at(ledger, '2026-01-06')} " in said[1]

    @pytest.mark.parametrize("narration", [{}, {"narration": "Party"}], ids=["words as they are", "new words"])
    def test_in_the_entry_which_has_an_old_one(self, tmp_path: Path, narration: dict[str, str]) -> None:
        """The old words read as the directive's only line, so the typo passed for the account that is closed."""
        ledger = _write(tmp_path, _entry(account="Expenses:Gone"), _holds("900.00"))
        row = {"id": "T-2", "account": "Expenses:Gone=Expenses:Fod", **narration}
        assert TYPO in _refused(ledger, 1, [_at(ledger, "2026-01-06")], row)[0]

    def test_above_the_entry_and_between_two_that_get_shorter(self, tmp_path: Path) -> None:
        middle = [_entry("M-1", '"Above"', day="2026-01-02"), _entry("T-1", day="2026-01-03")]
        middle += [_entry("M-2", '"Between"', day="2026-01-04"), _entry("T-2")]
        ledger = _write(tmp_path, *middle, _entry("M-3", '"Below"', day="2026-01-08"), _holds("900.00"))
        days = {"M-1": "2026-01-02", "M-2": "2026-01-04", "M-3": "2026-01-08"}
        was = {ref: _at(ledger, day) for ref, day in days.items()}
        answer = _run(ledger, *BATCH[:2], *({"id": ref, "account": "Expenses:Food=Expenses:Fod"} for ref in days))
        assert answer["written"] == 2
        refused = {row["id"]: row for row in answer["rows"] if row["status"] == "rejected"}
        assert list(refused) == list(days)
        for ref, day in days.items():
            assert "would introduce 1 new ledger error(s)" in refused[ref]["reason"]
            # The two others are written, so the lines are those of the file as they left it.
            assert refused[ref]["details"][0].startswith(f"{_at(ledger, day)}: {TYPO}")
        assert _at(ledger, days["M-1"]) == was["M-1"] and _at(ledger, days["M-3"]) != was["M-3"]

    def test_on_the_line_number_that_an_old_one_had(self, tmp_path: Path) -> None:
        """The batch mends one entry and breaks the next, which moves onto the first one's number."""
        entries = [_entry(words='"a\nb\nc\nd\ne"'), _entry("T-3", '"Wrong"', "Expenses:Fod"), _entry("T-4", '"Right"')]
        ledger = _write(tmp_path, *entries)
        was = int(_errors(ledger)[0].split(":")[1])
        mend, spoil = {"id": "T-3", "account": "Expenses:Fod=Expenses:Food"}, "Expenses:Food=Expenses:Fod"
        assert int(_at(ledger, '2026-01-06 * "Market" "Right"').split(":")[1]) - 4 == was
        answer = _run(ledger, SHORT, mend, {"id": "T-4", "account": spoil})
        assert [row["status"] for row in answer["rows"]] == ["ok", "ok", "rejected"]
        assert answer["rows"][2]["details"][0].startswith(f"main.bean:{was}: {TYPO}")
        assert _errors(ledger) == []

    def test_an_equal_assertion_of_another_day(self, tmp_path: Path) -> None:
        """The one that failed before is not counted for the two that the change breaks."""
        entries = _entry() + _entry("T-3", '"Next"', day="2026-01-07")
        ledger = _write(
            tmp_path, entries, *(_holds("-80.00", day) for day in ("2026-01-07", "2026-02-01", "2026-03-01"))
        )
        row = {**SHORT, "account": "Assets:Checking=Assets:Savings"}
        _refused(ledger, 2, [_at(ledger, "2026-02-01"), _at(ledger, "2026-03-01")], row)

    def test_lines_that_a_refusal_lists_by_their_number(self, tmp_path: Path) -> None:
        """Two equal assertions of one day are one problem on two lines, which a row above moves if it is written."""
        disagree = [_holds(units, "2026-01-06") for units in ("0.00", "-80.00", "-80.00")]
        ledger = _write(tmp_path, _entry("T-1", day="2026-01-04"), _entry(day="2026-01-05"), *disagree)
        row = {**SHORT, "account": "Assets:Checking=Assets:Savings"}

        def told(detail: str) -> int:
            first = int(_at(ledger, "2026-01-06 balance Assets:Checking  0.00").split(":")[1]) + 1
            assert detail.startswith(f"main.bean:{first}: Balance failed")
            assert detail.endswith(f"Same problem on 1 more line: {first + 1}.")
            return first

        was = told(_run(ledger, row)["details"][0])
        answer = _run(ledger, BATCH[0], row)
        assert [line["status"] for line in answer["rows"]] == ["ok", "rejected"]
        assert told(answer["rows"][1]["details"][0]) == was - 1


BROKERS = '2026-01-01 open Assets:Broker "FIFO"\n2026-01-01 open Assets:Other\n'
SALE = f'2026-03-01 * "sell" {TWO_LINES}\n  Assets:Broker  -30 VTI {{}} @ 150.00 USD\n  Assets:Checking\n'
LOT = f'2026-02-10 * "buy" {TWO_LINES}\n  Assets:Other  10 VTI {{110.00 USD}}\n  Assets:Checking\n'
BROUGHT = {"narration": "Party", "account": "Assets:Other=Assets:Broker"}


class TestASaleThatFailsInOtherWordsThen:
    """A purchase before it changes what is short. The sale reads as it did, and its error is the old one (w5/150)."""

    def _stands(self, warnings: list[str], place: str) -> None:
        assert any(f'{place}: Not enough lots to reduce "-30 VTI {{}}": 10 VTI' in line for line in warnings)

    def test_by_a_purchase_that_is_added(self, tmp_path: Path) -> None:
        ledger = _write(tmp_path, BROKERS, SALE)
        legs = ["Assets:Broker 10 VTI {110.00 USD}", "Assets:Checking"]
        asked = {"date": "2026-02-10", "narration": "buy", "postings": legs}
        answer = adding.answer(ledger, "transaction", asked, into=None, allow_errors=True)
        self._stands(answer["warnings"], _at(ledger, "2026-03-01"))

    def test_by_an_update_that_moves_the_sale_up(self, tmp_path: Path) -> None:
        ledger = _write(tmp_path, BROKERS, LOT.replace(TWO_LINES, '"1\n2\n3\n4\n5\n6\n7"'), SALE)
        answer = _run(ledger, {"id": _at(ledger, "2026-02-10"), **BROUGHT})
        assert "message" not in answer, answer
        self._stands(answer["warnings"], _at(ledger, "2026-03-01"))

    def test_by_a_batch_where_it_is_on_the_first_line_after_a_mark(self, tmp_path: Path) -> None:
        """The rows are judged on copies that have no byte-order mark."""
        ledger = _write(tmp_path, BROKERS, trades=SALE + LOT + _entry())
        (tmp_path / "trades.bean").write_bytes(_with_mark((SALE + LOT + _entry()).encode()))
        answer = _run(ledger, {"id": _at(ledger, "2026-02-10", "trades.bean"), **BROUGHT}, SHORT)
        assert "message" not in answer, answer
        self._stands(answer["warnings"], "trades.bean:1")


def test_the_lines_of_legs_that_an_answer_gives_as_ids(tmp_path: Path) -> None:
    legs = "  Expenses:Uncategorized  30.00 USD\n  Expenses:Uncategorized  10.00 USD\n"
    entry = f'2026-01-06 * "Market" {TWO_LINES}\n  ref: "T-2"\n  Assets:Checking  -40.00 USD\n{legs}'
    ledger = _write(tmp_path, entry)
    row = {**SHORT, "account": "Expenses:Uncategorized=Expenses:Food"}
    head = int(_at(ledger, "2026-01-06").split(":")[1])
    for apply, first in ((False, head + 4), (True, head + 3)):
        [note] = _run(ledger, row, apply=apply)["warnings"]
        assert note.endswith(f"name its own line as the id: main.bean:{first}, main.bean:{first + 1}.")
    assert ledger.read_text().split("\n")[head + 2].startswith("  Expenses:Food")


def test_the_places_in_a_reason_are_those_of_the_file_with_the_other_rows_in_it(tmp_path: Path) -> None:
    ledger = _write(tmp_path, _entry("T-1", day="2026-01-03"), _entry(words='"Lunch"'))
    accounts = ("Expenses:Uncategorized=Expenses:Food", "Expenses:Food=Assets:Savings")
    rows = [
        BATCH[0],
        *({"id": "T-2", "account": account} for account in accounts),
        {"id": "main.bean:999", "flag": "!"},
    ]
    answer = _run(ledger, *rows)
    entry = _at(ledger, "2026-01-06")
    leg = f"main.bean:{int(entry.split(':')[1]) + 3}"
    assert answer["rows"][2]["reason"].startswith(
        f"Row 3 retargets the posting at {leg} in the entry at {entry} against row 2 "
    )
    # An id is quoted as it was typed, though the file has fewer lines now.
    assert answer["rows"][3]["reason"].startswith("Row 4: No transaction at main.bean:999; ")


ABOVE = f'2024-01-01 * "Above" {TWO_LINES}\n  ref: "T-1"\n'


def test_the_line_that_an_entry_is_at_after_an_edit_by_hand(tmp_path: Path) -> None:
    """The sale needs one line more, above the entry that the refused row moves; the row above it is written."""
    dividend = _dated("2024-03-20", "Dividend", "Assets:Other  0.5 VTI {250.00 USD}", "Income:Dividends")
    text = TWO_LOTS + ABOVE + _sell("2024-11-15", "15") + dividend
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    at = int(_at(ledger, '2024-03-20 * "Dividend"').split(":")[1])
    answer = _run(ledger, BATCH[0], {"id": f"main.bean:{at}", "account": "Assets:Other=Assets:Broker"}, allow=False)
    assert answer["written"] == 1, answer
    now = int(_at(ledger, '2024-03-20 * "Dividend"').split(":")[1])
    assert now == at - 1
    [told] = [line for line in answer["rows"][1]["details"] if "is then at line" in line]
    assert told.endswith(f" The transaction at main.bean:{now} is then at line {now + 1}.")


def test_the_same_after_a_write_that_changes_a_gain(tmp_path: Path) -> None:
    """Both rows are written. The sale took two lots, and naming them takes one line more, above the purchase."""
    lots = BOUGHT.removeprefix(DATED_OPENS) + _buy("2024-04-15", "5", "{220.00 USD}")
    late = _buy("2024-01-20", "5", "{150.00 USD}", "Assets:Other")
    ledger = tmp_path / "main.bean"
    ledger.write_text(FIFO + ABOVE + lots + _sell("2024-11-15", "15") + late)
    purchase = {"id": _at(ledger, '2024-01-20 * "Buy'), "account": MOVES[1]}
    for apply in (False, True):
        said = _run(ledger, BATCH[0], purchase, apply=apply, allow=False)["warnings"]
        now = int(_at(ledger, '2024-01-20 * "Buy').split(":")[1])
        assert said[1].endswith(f" The transaction at main.bean:{now} is then at line {now + 1}.")
        assert said[2] == f"In place of {_at(ledger, '  Assets:Broker  -15 VTI')}, write:"


@pytest.mark.parametrize("batch", [False, True])
@pytest.mark.parametrize(
    ("rest", "said"),
    [
        (MOVED + SOLD, "This write takes the lot out from under the transfer at main.bean:"),
        (MORE + MOVED + SOLD, "No position matches -0.10 BTC"),
    ],
    ids=["no lot left", "another lot"],
)
def test_what_loses_its_lot_is_named_as_below_an_entry_on_one_line(
    tmp_path: Path, rest: str, said: str, batch: bool
) -> None:
    """The entries are as long as the lines that are dropped, so each one moves to where another began."""
    told = []
    for number, words in enumerate(('"Buy BTC"', '"Buy BTC\n1\n2\n3"')):
        ledger = tmp_path / str(number) / "main.bean"
        ledger.parent.mkdir()
        ledger.write_text(CRYPTO_OPENS + BUY.replace('"Buy BTC"', words) + rest)
        row = {"id": _at(ledger, "2026-01-10"), "account": TO_KRAKEN, "narration": "Bought"}
        answer = _run(ledger, row, *([{"id": _at(ledger, "2026-01-01 * "), "flag": "!"}] * batch), apply=False)
        details = answer["rows"][0]["details"] if batch else answer["details"]
        below = int(_at(ledger, rest.split("\n")[0]).split(":")[1])

        def moved(place: re.Match[str], below: int = below, number: int = number) -> str:
            return str(int(place[0]) - 3 * number * (int(place[0]) >= below))

        told.append([re.sub(r"(?<=main\.bean:)\d+", moved, line).replace("\n1\n2\n3", "") for line in details])
    assert told[0] == told[1] and said in told[0][0], told


def test_only_the_rewritten_entry_differs_from_those_before(tmp_path: Path) -> None:
    """How a lot can follow its purchase is worked out from the ledger before, whose lines are not those of the text."""
    ledger = tmp_path / "main.bean"
    ledger.write_text(CRYPTO_OPENS + BUY.replace('"Buy BTC"', '"Buy BTC\n1\n2\n3"') + MORE + MOVED + SOLD)
    before = rewrites.Before(*managed_load.load_file(ledger))
    texts = {ledger.resolve(): CRYPTO_OPENS + BUY + MORE + MOVED + SOLD}
    update = updating._following(before, write.LedgerSnapshot.capture(ledger), texts)
    assert [(change.rewritten, change.entry.narration) for change in update.changes] == [(True, "Buy BTC\n1\n2\n3")]


def test_an_old_error_costs_no_load_more_than_below_an_entry_on_one_line(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The rows of a file are judged together, and not one at a time as where one of them makes an error."""
    loads: list[int] = []
    load = managed_load.load_file

    def counted(*args: Any, **kw: Any) -> Any:
        loads[-1] += 1
        return load(*args, **kw)

    monkeypatch.setattr(managed_load, "load_file", counted)
    for number, words in enumerate(('"One line"', TWO_LINES)):
        (tmp_path / str(number)).mkdir()
        ledger = _write(tmp_path / str(number), *(_entry(row["id"], words) for row in BATCH), _holds("900.00"))
        loads.append(0)
        assert _run(ledger, *BATCH)["written"] == 3
    assert loads[0] == loads[1]


def test_the_edit_that_keeps_an_older_gain_is_at_its_line(tmp_path: Path) -> None:
    """The purchase that the update moves is above the sale whose line is to be edited by hand."""
    text = ELSEWHERE.replace('"Buy 2024-01-20"', '"Buy 2024-01-20\nby standing order"')
    for apply in (False, True):
        ledger = tmp_path / f"{apply}.bean"
        ledger.write_text(text)
        before = _booked(ledger)["Sell 2024-11-15"]
        asked = {"id": f"{ledger}:9", "account": MOVES[1], "narration": "Buy"}
        said = _bare(ledger, updating.answer(ledger, "transaction", asked, apply=apply)["warnings"])
        # Booked at a path of its own, with the change and the edit that is told.
        made = tmp_path / "main.bean"
        made.write_text(ledger.read_text())
        _edit(made, _ways([line.replace(ledger.name, made.name) for line in said])[0])
        assert "-10 VTI {200.00 USD, 2024-02-15}" in made.read_text()
        if apply:
            assert _booked(made)["Sell 2024-11-15"] == before


def test_the_gain_that_a_batch_changes_is_told_beside_an_old_error(tmp_path: Path) -> None:
    """Both the purchase and the sale get shorter; the edit is one to a posting of the sale."""
    text = ELSEWHERE.replace('"Buy 2024-01-20"', '"Buy 2024-01-20\nby standing order"')
    text = text.replace('"Sell 2024-11-15"', '"Sell 2024-11-15\nat the open"')
    ledger = tmp_path / "main.bean"
    ledger.write_text(text + "2024-12-31 balance Assets:Bank  7.00 USD\n")
    rows = [
        {"id": "main.bean:9", "account": MOVES[1], "narration": "Buy"},
        {"id": _at(ledger, "2024-11-15"), "narration": "Sold"},
    ]
    for apply in (False, True):
        said = _run(ledger, *rows, apply=apply)["warnings"]
        [gain] = [line for line in said if "its gain goes from 800.00 USD to 1050.00 USD" in line]
        assert f"before the sale at {_at(ledger, '2024-11-15')} " in gain
        assert f"In place of {_at(ledger, '  Assets:Broker  -10 VTI')}, write:" in said


def _plugin(folder: Path, monkeypatch: pytest.MonkeyPatch, name: str, otherwise: str) -> str:
    """A plugin that does something else once an entry has the new words; its line for the ledger."""
    (folder / f"{name}.py").write_text(
        'import sys\n\n__plugins__ = ["run"]\n\n\ndef run(entries, options):\n'
        f'    if any(getattr(entry, "narration", "") == "Party" for entry in entries):\n        {otherwise}\n'
        "    return entries, []\n"
    )
    monkeypatch.syspath_prepend(str(folder))
    return f'plugin "{name}"\n'


def test_a_plugin_that_ends_the_load_over_the_new_words(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Nothing is written, so the plugin is named at its line in the file as it is."""
    ledger = _write(tmp_path, _entry(), _plugin(tmp_path, monkeypatch, "ends_w1_807", 'sys.exit("no party")'))
    answer = _run(ledger, SHORT)
    assert "no party" in " ".join([answer["message"], *answer["details"]]), answer
    assert _named(answer["details"]) == [_at(ledger, "plugin")]


def test_an_entry_that_a_plugin_leaves_out_over_the_new_words(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The load has no such entry, so its line is worked out from the text."""
    leaves = 'entries = [entry for entry in entries if getattr(entry, "narration", "") != "Bus"]'
    bus = '2026-01-08 * "Bus"\n  Assets:Checking  -3.00 USD\n  Expenses:Food\n'
    parts = (_entry(), bus, _holds("-43.00"))
    ledger = _write(tmp_path, _plugin(tmp_path, monkeypatch, "leaves_w1_807", leaves), *parts)
    answer = _run(ledger, SHORT)
    assert any(f'the transaction at {_at(ledger, "2026-01-08")} "Bus"' in line for line in answer["details"]), answer


def test_the_line_before_and_after() -> None:
    """Against a file of 12 lines, for every set of up to four lines that are dropped."""
    for count in range(5):
        for dropped in itertools.combinations(range(2, 13), count):
            left = [line for line in range(1, 13) if line not in dropped]
            assert [line_before(dropped, number) for number in range(1, len(left) + 1)] == left
            assert [line_after(dropped, line) for line in left] == list(range(1, len(left) + 1))

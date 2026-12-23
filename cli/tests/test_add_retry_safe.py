"""A retried single-directive add is reported, not appended again or refused (w1/419, w1/430).

`add price` and `add balance` answered a repeat with the existing line. A note,
event, document or custom appended one more exact copy per retry, exit 0, and
`bea check` accepted every copy, so an agent retrying after a timeout or an
exit 4 filled the ledger with duplicates nothing flagged. A retried open,
commodity, close or pad was refused as an invalid write, exit 1, though the
books already held exactly what was asked.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import cast

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
include "inc/sub.bean"
include "other.bean"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
"""
ADDS = {
    "note": ["note", "--date", "2026-03-20", "-a", "Assets:Checking", "-m", "Called bank about fee"],
    "event": ["event", "--date", "2026-03-15", "-t", "location", "-d", "Paris"],
    "document": ["document", "--date", "2026-03-22", "-a", "Assets:Checking", "--path", "receipts/r.pdf"],
    "custom": [
        "custom",
        "--date",
        "2026-04-01",
        "-t",
        "budget",
        "-v",
        "account:Expenses:Food",
        "-v",
        "text:monthly",
        "-v",
        "amount:300.00 USD",
    ],
}


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    books = tmp_path / "books"
    (books / "receipts").mkdir(parents=True)
    (books / "inc").mkdir()
    (books / "receipts" / "r.pdf").write_text("pdf")
    (books / "inc" / "sub.bean").write_text("")
    (books / "other.bean").write_text("")
    file = books / "main.bean"
    file.write_text(LEDGER)
    return file


def _bea(ledger: Path, *args: str) -> subprocess.CompletedProcess[str]:
    tmp_path = ledger.parent.parent
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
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
        [sys.executable, "-m", "cli.main", "--file", str(ledger), *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=60,
        stdin=subprocess.DEVNULL,
    )


def _added(ledger: Path, *args: str) -> dict[str, object]:
    result = _bea(ledger, "--json", "add", *args)
    assert result.returncode == 0, result.stderr
    data: dict[str, object] = json.loads(result.stdout)["data"]
    return data


def _line_of(file: Path, *texts: str) -> int:
    lines = enumerate(file.read_text().splitlines(), start=1)
    (lineno,) = [number for number, line in lines if all(text in line for text in texts)]
    return lineno


@pytest.mark.parametrize("kind", ADDS)
def test_a_repeat_writes_nothing_and_names_the_first_copy(ledger: Path, kind: str) -> None:
    first = _added(ledger, *ADDS[kind])
    assert first["written"] == 1
    assert first["duplicate"] is False
    assert first["source"] is None
    written = ledger.read_bytes()
    lineno = _line_of(ledger, f" {kind} ")

    again = _bea(ledger, "add", *ADDS[kind])
    assert again.returncode == 0, again.stderr
    assert again.stdout.strip() == (f"{kind.capitalize()} already recorded at {ledger}:{lineno}; nothing was written.")
    retried = _added(ledger, *ADDS[kind])
    assert retried["written"] == 0
    assert retried["duplicate"] is True
    assert retried["source"] == {"filename": str(ledger), "lineno": lineno}
    assert retried["directive"] == first["directive"]
    assert ledger.read_bytes() == written


@pytest.mark.parametrize(
    ("kind", "option", "other"),
    [
        ("note", "-m", "Called bank about the fee"),
        ("note", "--date", "2026-03-21"),
        ("event", "-d", "Berlin"),
        ("document", "--path", "receipts/s.pdf"),
        ("custom", "-v", "amount:301 USD"),
    ],
)
def test_a_changed_field_still_writes(ledger: Path, kind: str, option: str, other: str) -> None:
    (ledger.parent / "receipts" / "s.pdf").write_text("pdf")
    assert _added(ledger, *ADDS[kind])["written"] == 1
    args = list(ADDS[kind])
    # The last occurrence: a custom's amount is its last --value.
    position = len(args) - 1 - args[::-1].index(option)
    args[position + 1] = other

    changed = _added(ledger, *args)
    assert changed["written"] == 1
    assert changed["duplicate"] is False
    assert ledger.read_text().count(f" {kind} ") == 2


def test_a_match_in_an_include_is_found_writing_into_another_file(ledger: Path) -> None:
    sub = ledger.parent / "inc" / "sub.bean"
    sub.write_text('2026-03-20 note Assets:Checking "Called bank about fee"\n')

    retried = _added(ledger, *ADDS["note"], "--into", "other.bean")
    assert retried["written"] == 0
    assert retried["source"] == {"filename": str(sub), "lineno": 1}
    assert (ledger.parent / "other.bean").read_text() == ""


def test_a_document_path_resolves_against_its_own_directives_folder(ledger: Path) -> None:
    sub = ledger.parent / "inc" / "sub.bean"
    (ledger.parent / "inc" / "r.pdf").write_text("pdf")
    sub.write_text('2026-03-22 document Assets:Checking "r.pdf"\n')
    root, included = ledger.read_bytes(), sub.read_bytes()
    document = ["document", "--date", "2026-03-22", "-a", "Assets:Checking", "--path"]

    for spelling in (["inc/r.pdf"], ["./inc/../inc/r.pdf"], ["r.pdf", "--into", "inc/sub.bean"]):
        retried = _added(ledger, *document, *spelling)
        assert retried["written"] == 0, spelling
        assert retried["source"] == {"filename": str(sub), "lineno": 1}
    assert (ledger.read_bytes(), sub.read_bytes()) == (root, included)
    # Tags count: the same file with a tag is another document.
    assert _added(ledger, *document, "inc/r.pdf", "--tag", "trip")["written"] == 1


def test_an_escaped_comment_repeats_as_written(ledger: Path) -> None:
    comment = 'quote " back \\ tab\tsplit\nline'
    args = ["note", "--date", "2026-03-23", "-a", "Assets:Checking", "-m", comment]
    assert _added(ledger, *args)["written"] == 1
    assert _added(ledger, *args)["written"] == 0
    assert ledger.read_text().count(" note ") == 1


def test_a_tagged_note_is_not_repeated_by_an_untagged_one(ledger: Path) -> None:
    ledger.write_text(LEDGER + '2026-03-20 note Assets:Checking "Called bank about fee" #call\n')
    assert _added(ledger, *ADDS["note"])["written"] == 1


# A value of each other kind, as the ledger spells it and as `-v` writes it.
NOT_AMOUNTS = [
    ('"x"', "text:x"),
    ("5", "number:5"),
    ("TRUE", "bool:TRUE"),
    ("2026-01-01", "date:2026-01-01"),
    ("Assets:Checking", "account:Assets:Checking"),
]


@pytest.mark.parametrize(("spelled", "value"), NOT_AMOUNTS)
@pytest.mark.parametrize("amount_declared", [True, False], ids=["amount-declared", "amount-written"])
def test_a_custom_value_of_another_type_is_no_repeat(
    ledger: Path, spelled: str, value: str, amount_declared: bool
) -> None:
    # Beancount's Amount.__eq__ raised on any other type, so an amount in one
    # custom where the other had text, a number, a bool, a date or an account
    # crashed the write, exit 1 as a validation failure (w1/439).
    declared, written = ("5.00 USD", value) if amount_declared else (spelled, "amount:5.00 USD")
    ledger.write_text(LEDGER + f'2026-04-01 custom "probe" {declared}\n')

    added = _added(ledger, "custom", "--date", "2026-04-01", "-t", "probe", "-v", written)
    assert (added["written"], added["duplicate"], added["source"]) == (1, False, None)
    assert ledger.read_text().count(' custom "probe" ') == 2


def test_a_budget_the_report_ignored_is_corrected_on_its_own_date(ledger: Path) -> None:
    ledger.write_text(LEDGER + '2026-01-01 custom "budget" Expenses:Food "monthly" 300\n')
    budget = ["custom", "--date", "2026-01-01", "-t", "budget", "-v", "account:Expenses:Food", "-v", "text:monthly"]

    corrected = _bea(ledger, "add", *budget, "-v", "amount:300.00 USD")
    assert corrected.returncode == 0, corrected.stderr
    assert corrected.stdout.strip() == f"Added 1 custom to {ledger}."
    assert ledger.read_text().endswith('2026-01-01 custom "budget" Expenses:Food "monthly" 300.00 USD\n')
    # An amount still repeats an equal amount however it is spelled.
    retried = _added(ledger, *budget, "-v", "amount:300 USD")
    assert (retried["written"], retried["duplicate"]) == (0, True)
    assert retried["source"] == {"filename": str(ledger), "lineno": _line_of(ledger, "300.00 USD")}


# --------------------------------------------------------------------------- #
# open, commodity, close, pad: a repeat was refused as an invalid write (w1/430)
# --------------------------------------------------------------------------- #

BOOKS = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Savings USD
2026-01-01 open Equity:Opening USD
2026-01-01 open Equity:Other USD
"""
LIFECYCLE = {
    "open": (
        ["open", "--date", "2026-01-01", "-a", "Assets:Cash", "-c", "USD", "-c", "EUR", "--booking", "FIFO"]
        + ["--meta", "cash-flow-role:cash", "--meta", "limit:500 USD"],
        "open Assets:Cash",
    ),
    "commodity": (["commodity", "--date", "2026-01-01", "-c", "HOOL", "--meta", "name:Hooli"], "commodity HOOL"),
    "close": (["close", "--date", "2026-06-30", "-a", "Assets:Savings"], "close Assets:Savings"),
    # A lone pad is staged with --allow-errors until its balance follows.
    "pad": (
        ["pad", "--date", "2026-01-31", "-a", "Assets:Checking", "-s", "Equity:Opening", "--allow-errors"],
        "pad Assets:Checking",
    ),
}


@pytest.fixture
def books(tmp_path: Path) -> Path:
    (tmp_path / "books").mkdir()
    file = tmp_path / "books" / "main.bean"
    file.write_text(BOOKS)
    return file


def _refused(ledger: Path, *args: str) -> str:
    """The refusal of a write that must leave the ledger as it was, its text flattened."""
    before = ledger.read_bytes()
    result = _bea(ledger, "add", *args)
    assert result.returncode == 1, result.stdout + result.stderr
    assert ledger.read_bytes() == before
    return " ".join((result.stdout + result.stderr).split())


@pytest.mark.parametrize("kind", LIFECYCLE)
def test_a_repeated_open_commodity_close_or_pad_names_the_first_copy(books: Path, kind: str) -> None:
    args, text = LIFECYCLE[kind]
    first = _added(books, *args)
    assert (first["written"], first["duplicate"], first["source"]) == (1, False, None)
    written = books.read_bytes()
    lineno = _line_of(books, text)

    again = _bea(books, "add", *args)
    assert again.returncode == 0, again.stderr
    assert again.stdout.strip() == f"{kind.capitalize()} already recorded at {books}:{lineno}; nothing was written."
    assert "invalid" not in again.stderr
    retried = _added(books, *args)
    assert (retried["written"], retried["duplicate"]) == (0, True)
    assert retried["source"] == {"filename": str(books), "lineno": lineno}
    assert retried["directive"] == first["directive"]
    assert books.read_bytes() == written


def test_the_pad_a_pad_from_balance_wrote_is_already_recorded(books: Path) -> None:
    balance = ["balance", "--date", "2026-02-01", "-a", "Assets:Checking", "--amount", "100.00 USD"]
    assert _added(books, *balance, "--pad-from", "Equity:Opening")["written"] == 2
    written = books.read_bytes()

    retried = _added(books, "pad", "--date", "2026-01-31", "-a", "Assets:Checking", "-s", "Equity:Opening")
    assert (retried["written"], retried["duplicate"]) == (0, True)
    assert retried["source"] == {"filename": str(books), "lineno": _line_of(books, "pad Assets:Checking")}
    assert books.read_bytes() == written


def test_an_open_repeats_whatever_the_currency_order_and_the_metadata_already_there(books: Path) -> None:
    books.write_text(BOOKS + '2026-01-01 open Assets:Cash EUR,USD "FIFO"\n  cash-flow-role: "cash"\n  bank: "x"\n')
    same = ["open", "--date", "2026-01-01", "-a", "Assets:Cash", "-c", "USD", "-c", "EUR", "--booking", "fifo"]

    for meta in ([], ["--meta", "cash-flow-role:cash"]):
        retried = _added(books, *same, *meta)
        assert (retried["written"], retried["source"]) == (0, {"filename": str(books), "lineno": 6}), meta


@pytest.mark.parametrize(
    ("value", "other"),
    [
        ("2026-01-01", "2026-01-02"),
        ("EUR", "GBP"),
        ("FIFO", "LIFO"),
        ("limit:500 USD", "limit:600 USD"),
        ("cash-flow-role:cash", "bank:Revolut"),
    ],
)
def test_an_open_that_differs_is_still_refused(books: Path, value: str, other: str) -> None:
    args, _ = LIFECYCLE["open"]
    assert _added(books, *args)["written"] == 1
    changed = [other if item == value else item for item in args]

    refusal = _refused(books, *changed)
    assert "Duplicate open directive for Assets:Cash" in refusal
    assert f"Assets:Cash is already opened at {books}:{_line_of(books, 'open Assets:Cash')}" in refusal
    if ":" in value:
        assert "edit that open's metadata" in refusal


def test_a_metadata_value_of_another_type_is_no_repeat(books: Path) -> None:
    books.write_text(BOOKS + "2026-01-01 commodity HOOL\n  listed: 1\n")
    refusal = _refused(books, "commodity", "--date", "2026-01-01", "-c", "HOOL", "--meta", "listed:TRUE")
    assert "HOOL is already declared at" in refusal


@pytest.mark.parametrize("change", [["--date", "2026-01-02"], ["--meta", "name:Hooli Inc"]])
def test_a_commodity_that_differs_is_still_refused(books: Path, change: list[str]) -> None:
    args, _ = LIFECYCLE["commodity"]
    assert _added(books, *args)["written"] == 1
    changed = list(args)
    changed[changed.index(change[0]) + 1] = change[1]

    lineno = _line_of(books, "commodity HOOL")
    assert f"HOOL is already declared at {books}:{lineno}; a commodity is declared once." in _refused(books, *changed)


def test_a_forced_close_repeats_too(books: Path) -> None:
    close = ["close", "--date", "2026-06-30", "-a", "Assets:Savings", "--force"]
    assert _added(books, *close)["written"] == 1
    assert _added(books, *close)["source"] == {"filename": str(books), "lineno": _line_of(books, "close Assets")}


def test_a_close_on_another_date_names_both_and_says_to_keep_one(books: Path) -> None:
    args, _ = LIFECYCLE["close"]
    assert _added(books, *args)["written"] == 1
    lineno = _line_of(books, "close Assets:Savings")

    refusal = _refused(books, "close", "--date", "2026-07-31", "-a", "Assets:Savings")
    assert (
        f"The proposed close would close Assets:Savings on 2026-07-31, but it is already closed 2026-06-30 at "
        f"{books}:{lineno}; an account closes once, so keep one of the two dates: leave that close to keep "
        "2026-06-30, or change its date to 2026-07-31 (bea add close cannot change an existing close)."
    ) in refusal
    assert "edit that close's date" not in refusal


def test_a_close_tree_close_is_not_a_repeat(books: Path) -> None:
    # The plugin closes the child with its parent; an explicit close of the
    # child on that day replaces the generated one and is written.
    books.write_text(
        'plugin "beancount.plugins.close_tree"\n'
        + BOOKS
        + "2026-01-01 open Assets:Savings:Jar USD\n2026-06-30 close Assets:Savings\n"
    )
    added = _added(books, "close", "--date", "2026-06-30", "-a", "Assets:Savings:Jar")
    assert (added["written"], added["duplicate"]) == (1, False)


def test_a_pad_from_another_source_names_the_proposed_pad_not_a_line_past_the_file(books: Path) -> None:
    balance = ["balance", "--date", "2026-02-01", "-a", "Assets:Checking", "--amount", "100.00 USD"]
    assert _added(books, *balance, "--pad-from", "Equity:Opening")["written"] == 2
    pad = _line_of(books, "pad Assets:Checking")
    lines = len(books.read_text().splitlines())

    refusal = _refused(books, "pad", "--date", "2026-01-31", "-a", "Assets:Checking", "-s", "Equity:Other")
    assert (
        f"{books}:{pad}: Unused Pad entry. The proposed pad (not written) would take over the assertions after it, "
        "leaving this pad nothing to fill; keep one of the two pads."
    ) in refusal
    cited = [int(number) for number in re.findall(rf"{re.escape(str(books))}:(\d+)", refusal)]
    assert cited
    assert max(cited) <= lines


CHECKING, SAVINGS = "Assets:Checking", "Assets:Savings"
STAGED = re.compile(
    r"(?P<file>\S+):(?P<line>\d+): Unused Pad entry\. Staged: add its balance"
    r"(?:, dated after (?P<after>\S+) and no later than (?P<until>\S+) \(the next pad, at (?P<next>\S+)\),)? "
    r"with bea add balance(?P<flag> --allow-errors)? \(without --pad-from\), or remove the pad\."
    r"(?: Same problem on 1 more line: (?P<more>\d+)\.)?"
)


def _pad(date: str, *options: str, account: str = CHECKING, source: str = "Equity:Opening") -> list[str]:
    return ["pad", "--date", date, "-a", account, "-s", source, *options, "--allow-errors"]


def _staged_pads(warnings: list[str]) -> list[tuple[str, str, str | None, list[str]]]:
    """Each staged pad's date, account, last balance date and balance flags, as the warnings give them."""
    pads = []
    for warning in warnings:
        found = STAGED.fullmatch(warning)
        assert found is not None, warning
        for lineno in filter(None, (found["line"], found["more"])):
            date, _, account, _ = Path(found["file"]).read_text().splitlines()[int(lineno) - 1].split()
            pads.append((date, account, found["until"], (found["flag"] or "").split()))
        if found["after"]:
            assert found["after"] == date
            file, _, lineno = found["next"].rpartition(":")
            assert Path(file).read_text().splitlines()[int(lineno) - 1].startswith(f"{found['until']} pad {account} ")
    return pads


@pytest.mark.parametrize(
    ("pads", "windows"),
    [
        pytest.param([("2026-01-31",)], {"2026-01-31": None}, id="one"),
        pytest.param([("2026-01-31",), ("2026-02-28",)], {"2026-01-31": "2026-02-28", "2026-02-28": None}, id="two"),
        pytest.param(
            [("2026-02-28",), ("2026-01-31",)], {"2026-01-31": "2026-02-28", "2026-02-28": None}, id="two reversed"
        ),
        pytest.param(
            [("2026-01-31",), ("2026-03-31",), ("2026-02-28",)],
            {"2026-01-31": "2026-02-28", "2026-02-28": "2026-03-31", "2026-03-31": None},
            id="three",
        ),
        pytest.param(
            [("2026-01-31",), ("2026-02-01",)], {"2026-01-31": "2026-02-01", "2026-02-01": None}, id="one-day window"
        ),
        pytest.param(
            [("2026-01-31",), ("2026-02-28", "--into", "sub.bean")],
            {"2026-01-31": "2026-02-28", "2026-02-28": None},
            id="included file",
        ),
    ],
)
def test_staged_pads_on_one_account_each_get_the_dates_that_fill_them(
    books: Path, pads: list[tuple[str, ...]], windows: dict[str, str | None]
) -> None:
    # Two pads awaiting a month each were told to keep one of the two, the
    # second as "not written" by the write that had just written it (w1/691).
    (books.parent / "sub.bean").write_text("")
    books.write_text(BOOKS + 'include "sub.bean"\n')
    for pad in pads:
        added = _added(books, *_pad(*pad))
        assert added["written"] == 1
    staged = _staged_pads(cast("list[str]", added["warnings"]))
    assert {date: until for date, _, until, _ in staged} == windows

    for number, (_, account, until, flags) in enumerate(staged, start=1):
        balance = ["balance", "--date", until or "2026-04-15", "-a", account, "--amount", f"{number}00.00 USD"]
        assert _added(books, *balance, *flags)["written"] == 1
    checked = _bea(books, "check")
    assert checked.returncode == 0, checked.stdout + checked.stderr


def test_staged_pads_on_two_accounts_say_how_to_get_past_each_other(books: Path) -> None:
    _added(books, *_pad("2026-01-31"))
    added = _added(books, *_pad("2026-01-31", account=SAVINGS))
    staged = _staged_pads(cast("list[str]", added["warnings"]))
    assert staged == [
        ("2026-01-31", CHECKING, None, ["--allow-errors"]),
        ("2026-01-31", SAVINGS, None, ["--allow-errors"]),
    ]

    remaining: object = None
    for _, account, _, flags in staged:
        balance = ["balance", "--date", "2026-02-01", "-a", account, "--amount", "10.00 USD"]
        remaining = _added(books, *balance, *flags)["warnings"]
    assert remaining == []
    assert _bea(books, "check").returncode == 0


def test_an_accepted_second_pad_reads_the_same_in_text(books: Path) -> None:
    _added(books, *_pad("2026-01-31"))
    result = _bea(books, "add", *_pad("2026-02-28"))
    assert result.returncode == 0, result.stderr
    text = " ".join((result.stdout + result.stderr).split())
    first, second = _line_of(books, "2026-01-31 pad"), _line_of(books, "2026-02-28 pad")
    assert (
        f"{books}:{first}: Unused Pad entry. Staged: add its balance, dated after 2026-01-31 and no later than "
        f"2026-02-28 (the next pad, at {books}:{second}), with bea add balance --allow-errors (without --pad-from), "
        "or remove the pad."
    ) in text
    assert "not written" not in text
    assert "keep one of the two pads" not in text


def test_a_refused_second_pad_is_still_named_as_not_written(books: Path) -> None:
    _added(books, *_pad("2026-01-31"))
    refusal = _refused(books, *_pad("2026-02-28")[:-1])
    assert (
        f"{books}:{_line_of(books, '2026-01-31 pad')}: Unused Pad entry. The proposed pad (not written) would take "
        "over the assertions after it, leaving this pad nothing to fill; keep one of the two pads."
    ) in refusal


def test_two_accepted_pads_on_one_day_keep_one_and_name_the_written_line(books: Path) -> None:
    # No balance can fall between them, so here one of the two does go.
    _added(books, *_pad("2026-01-31"))
    first, _ = cast("list[str]", _added(books, *_pad("2026-01-31", source="Equity:Other"))["warnings"])
    assert first == (
        f"{books}:{_line_of(books, 'Equity:Opening', 'pad')}: Unused Pad entry. The later pad at "
        f"{books}:{_line_of(books, 'Equity:Other', 'pad')} takes over the assertions after it, leaving this pad "
        "nothing to fill; keep one of the two pads."
    )


def test_an_accepted_pad_before_an_assertion_that_holds_is_described_as_written(books: Path) -> None:
    books.write_text(BOOKS + "2026-02-01 balance Assets:Checking 0.00 USD\n")
    (warning,) = cast("list[str]", _added(books, *_pad("2026-01-31"))["warnings"])
    assert warning == (
        f"{books}:{_line_of(books, '2026-01-31 pad')}: Unused Pad entry. The 2026-02-01 assertion at "
        f"{books}:{_line_of(books, 'balance')} already holds, so this pad has nothing to fill; remove it."
    )


def test_a_staged_pad_no_balance_can_fill_names_the_plugin_order(books: Path) -> None:
    plugins = 'plugin "beancount.ops.balance"\nplugin "beancount.ops.pad"\n'
    books.write_text('option "plugin_processing_mode" "raw"\n' + plugins + BOOKS)
    (warning,) = cast("list[str]", _added(books, *_pad("2026-01-31"))["warnings"])
    assert "Staged" not in warning
    assert 'list plugin "beancount.ops.pad" before plugin "beancount.ops.balance"' in warning

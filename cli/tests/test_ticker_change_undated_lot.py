"""New shares with no lot date, taken in for lots of another commodity at their cost, write with a warning (w1/708).

`-10 FB {}` beside `10 META {100.00 USD}` is a ticker change, which keeps the
day FB was bought, or a swap at exactly its cost, which does not. It was
written without a word, and META held 17 months sold as "30 days (short)". It
still writes, byte for byte, and names the postings that keep the date.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import managed_load
from bea_engine.ledger import adding, appending
from cli.main import app
from tests.report_helpers import bea, write_ledger

JAN, FEB, MAR, DAY = "2024-01-10", "2024-02-10", "2024-03-10", "2025-06-01"
TICKER, META = "Assets:Broker -10 FB {}", "Assets:Broker 10 META {100.00 USD}"
KEPT = f"Assets:Broker 10 META {{100.00 USD, {JAN}}}"
NOTE = (
    "The cost of the 10 META added has no date, so the lot is dated 2025-06-01, the transaction's own day, and a sale "
    "counts the holding period from then. If this is a ticker change, a merger or a spin-off that carries the holding "
    f"period over, the new units keep the date of the FB given up: replace the posting with '{KEPT}'."
)


def _books(*lots: str, booking: str = "", option: str = "") -> str:
    """A ledger that holds `lots`, each written `DATE POSTING`."""
    accounts = ["Assets:Other", "Assets:Cash", "Assets:Euros", "Income:Gains", "Expenses:Fees", "Equity:Opening"]
    opens = f"2024-01-01 open Assets:Broker{booking and f' "{booking}"'}\n"
    opens += "".join(f"2024-01-01 open {account}\n" for account in accounts)
    buys = [f'{day} * "Buy"\n  {posting}\n  Equity:Opening\n' for day, posting in (lot.split(" ", 1) for lot in lots)]
    return f'option "operating_currency" "USD"\n{option}{opens}{"".join(buys)}'


FB = f"{JAN} Assets:Broker  10 FB {{100.00 USD}}"
TWO = _books(FB, f"{FEB} Assets:Broker  10 FB {{150.00 USD}}")
FIVES = _books(f"{JAN} Assets:Broker  5 FB {{100.00 USD}}", f"{FEB} Assets:Broker  5 FB {{120.00 USD}}")
BOTH = "Assets:Broker -20 FB {}"


def _add(ledger: Path, *postings: str, flags: tuple[str, ...] = (), date: str = DAY) -> Any:
    typed = [part for posting in postings for part in ("-p", posting)]
    argv = [*flags, "--no-input", "--file", str(ledger), "add", "transaction", "Entry", "--date", date, *typed]
    return bea(argv, ledger.parent)


def _said(ledger: Path, *postings: str, date: str = DAY) -> list[str]:
    """The warnings `add transaction` answers with, in process, for an entry that writes."""
    before = ledger.read_text()
    answer = adding.answer(ledger, "transaction", {"postings": list(postings), "date": date, "narration": "Entry"})
    assert ledger.read_text() != before
    return list(answer["warnings"])


def _advised(note: str) -> list[str]:
    return re.findall(r"'([^']*)'", note.split(" given up: ", 1)[1])


# The ledger, the entry, the postings to write in place of the undated ones, and the date and gain of each sale of
# the new units at 180.00 USD a month later.
KEEPS: dict[str, tuple[str, list[str], list[str], list[tuple[str, str]]]] = {
    "ticker-change": (_books(FB), [TICKER, META], [KEPT], [(JAN, "800.00")]),
    "cost-left-open": (_books(FB), [TICKER, "Assets:Broker 10 META {}"], [KEPT], [(JAN, "800.00")]),
    "merger": (
        _books(FB),
        [TICKER, "Assets:Broker 5 META {200.00 USD}"],
        [f"Assets:Broker 5 META {{200.00 USD, {JAN}}}"],
        [(JAN, "-100.00")],
    ),
    "spin-off": (
        _books(FB),
        [TICKER, f"Assets:Broker 10 FB {{90.00 USD, {JAN}}}", "Assets:Broker 2 SPN {50.00 USD}"],
        [f"Assets:Broker 2 SPN {{50.00 USD, {JAN}}}"],
        [(JAN, "260.00")],
    ),
    "two-lots": (
        TWO,
        [BOTH, "Assets:Broker 20 META {125.00 USD}"],
        [KEPT, f"Assets:Broker 10 META {{150.00 USD, {FEB}}}"],
        [(JAN, "800.00"), (FEB, "300.00")],
    ),
    # Three new shares for ten: 500.00 USD and 600.00 USD over 1.5 META each.
    "uneven-ratio-of-two-lots": (
        FIVES,
        [TICKER, "Assets:Broker 3 META {}"],
        [
            f"Assets:Broker 0.5 META {{333.33 USD, {JAN}}}",
            f"Assets:Broker 1 META {{333.335 USD, {JAN}}}",
            f"Assets:Broker 1.5 META {{400.00 USD, {FEB}}}",
        ],
        [(JAN, "-76.665"), (JAN, "-153.335"), (FEB, "-330.00")],
    ),
    # What each FB lot did not take back is the cost of its share of SPN.
    "spin-off-of-two-lots": (
        FIVES,
        [
            TICKER,
            f"Assets:Broker 5 FB {{90.00 USD, {JAN}}}",
            f"Assets:Broker 5 FB {{108.00 USD, {FEB}}}",
            "Assets:Broker 2 SPN {55.00 USD}",
        ],
        [f"Assets:Broker 1 SPN {{50.00 USD, {JAN}}}", f"Assets:Broker 1 SPN {{60.00 USD, {FEB}}}"],
        [(JAN, "130.00"), (FEB, "120.00")],
    ),
}


@pytest.mark.parametrize("name", KEEPS)
def test_the_entry_writes_and_the_posting_offered_keeps_the_holding_period(tmp_path: Path, name: str) -> None:
    text, postings, legs, sales = KEEPS[name]
    ledger = write_ledger(tmp_path, text)

    written = _add(ledger, *postings)
    assert written.returncode == 0, written.stderr
    said = " ".join(written.stderr.split())
    assert said.count("has no date") == 1
    assert _advised(said) == legs
    entry = ledger.read_text().removeprefix(text)
    assert [" ".join(line.split()) for line in entry.splitlines()[2:]] == postings

    # Written in place of the undated posting, they say nothing more, and the sale is long-term.
    ledger.write_text(text)
    rewritten = [leg for typed in postings for leg in (legs if typed == postings[-1] else [typed])]
    assert _said(ledger, *rewritten) == []
    units = sum(Decimal(leg.split()[1]) for leg in legs)
    sold = [re.sub(r"(\S+) (\S+) (\S+) (\{.*\})", r"\1 -\2 \3 \4 @ 180.00 USD", leg) for leg in legs]
    assert _said(ledger, *sold, f"Assets:Cash {units * 180} USD", "Income:Gains", date="2025-07-01") == []
    report = bea(["--json", "--file", str(ledger), "report", "capital-gains"], tmp_path)
    data = json.loads(report.stdout)["data"]
    assert sorted((row["acquired"], Decimal(row["gain"]["number"])) for row in data["rows"]) == sorted(
        (day, Decimal(gain)) for day, gain in sales
    )
    assert all(row["long_held"] for row in data["rows"])
    assert list(data["totals"]["more_than_one_year"]) == ["USD"] and not data["totals"]["one_year_or_less"]


def test_the_warning_is_said_once_in_text_and_under_warnings_in_json(tmp_path: Path) -> None:
    text = _books(FB)
    ledger = write_ledger(tmp_path, text)

    as_text = _add(ledger, TICKER, META)
    assert (as_text.returncode, " ".join(as_text.stderr.split())) == (0, NOTE)
    assert as_text.stdout.startswith("Added 1 transaction to ")
    written = ledger.read_text()

    ledger.write_text(text)
    as_json = _add(ledger, TICKER, META, flags=("--json",))
    assert (as_json.returncode, as_json.stderr) == (0, "")
    assert json.loads(as_json.stdout)["data"]["warnings"] == [NOTE]
    assert ledger.read_text() == written


@pytest.mark.parametrize(
    ("text", "postings", "legs"),
    [
        # The lot named by its cost, or in full, and the new posting first.
        (_books(FB), [META, "Assets:Broker -10 FB {100.00 USD}"], [KEPT]),
        (_books(FB), [f"Assets:Broker -10 FB {{100.00 USD, {JAN}}}", META], [KEPT]),
        # The cost as typed, in total, with a label or a price; the lot's label where none is typed.
        (
            _books(FB),
            [TICKER, "Assets:Broker 10 META {{1000.00 USD}}"],
            [f"Assets:Broker 10 META {{{{1000.00 USD, {JAN}}}}}"],
        ),
        (
            _books(FB),
            [TICKER, 'Assets:Broker 10 META {100.00 USD, "new"} @ 180.00 USD'],
            [f'Assets:Broker 10 META {{100.00 USD, {JAN}, "new"}} @ 180.00 USD'],
        ),
        (
            _books(f'{JAN} Assets:Broker  10 FB {{100.00 USD, "rsu"}}'),
            [TICKER, META],
            [f'Assets:Broker 10 META {{100.00 USD, {JAN}, "rsu"}}'],
        ),
        # A total that three units do not share evenly, typed as the two lots that do.
        (
            _books(FB),
            [TICKER, "Assets:Broker 2 META {333.33 USD}", "Assets:Broker 1 META {333.34 USD}"],
            [f"Assets:Broker 2 META {{333.33 USD, {JAN}}}", f"Assets:Broker 1 META {{333.34 USD, {JAN}}}"],
        ),
        # The lots booking takes: the oldest first, or none matched, so the one named.
        (
            TWO.replace("Assets:Broker\n", 'Assets:Broker "FIFO"\n', 1),
            ["Assets:Broker -15 FB {}", "Assets:Broker 15 META {}"],
            [KEPT, f"Assets:Broker 5 META {{150.00 USD, {FEB}}}"],
        ),
        (_books(FB, booking="NONE"), [f"Assets:Broker -10 FB {{100.00 USD, {JAN}}}", META], [KEPT]),
        # Each new posting takes the lot its cost says, the one left by a posting that has a date, or its share of both.
        (
            TWO,
            [BOTH, "Assets:Broker 10 META {150.00 USD}", META],
            [f"Assets:Broker 10 META {{150.00 USD, {FEB}}}", KEPT],
        ),
        (
            TWO,
            [BOTH, KEPT, "Assets:Broker 10 META {150.00 USD}"],
            [f"Assets:Broker 10 META {{150.00 USD, {FEB}}}"],
        ),
        (
            FIVES,
            [TICKER, "Assets:Broker 10 NEWA {70.00 USD}", "Assets:Broker 2 NEWB {200.00 USD}"],
            [
                f"Assets:Broker 5 NEWA {{63.636 USD, {JAN}}}",
                f"Assets:Broker 5 NEWA {{76.364 USD, {FEB}}}",
                f"Assets:Broker 1 NEWB {{181.82 USD, {JAN}}}",
                f"Assets:Broker 1 NEWB {{218.18 USD, {FEB}}}",
            ],
        ),
        # One entry for two accounts: the lots stay in their own, though both cost the same.
        (
            _books(FB, f"{FEB} Assets:Other  10 FB {{100.00 USD}}"),
            ["Assets:Other -10 FB {}", TICKER, META, "Assets:Other 10 META {100.00 USD}"],
            [KEPT, f"Assets:Other 10 META {{100.00 USD, {FEB}}}"],
        ),
    ],
    ids=[
        "lot-named-by-its-cost",
        "lot-named-in-full",
        "total-cost",
        "label-and-price",
        "label-of-the-lot",
        "two-lots-of-one-date",
        "fifo",
        "none-booking",
        "each-cost-names-a-lot",
        "one-lot-already-dated",
        "two-companies-share-two-lots",
        "two-accounts",
    ],
)
def test_the_postings_offered_take_the_lots_the_entry_gives_up(
    tmp_path: Path, text: str, postings: list[str], legs: list[str]
) -> None:
    ledger = write_ledger(tmp_path, text)

    (note,) = _said(ledger, *postings)

    assert _advised(note) == legs
    # They balance: the entry writes with them, and the lots leave with their dates.
    ledger.write_text(text)
    undated = [leg for leg in postings if re.search(r" (META|NEW.) ", leg) and "2024" not in leg]
    assert _said(ledger, *[leg for leg in postings if leg not in undated], *legs) == []


def test_lots_that_no_posting_tells_apart_are_named_with_their_dates(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, _books(FB, f"{MAR} Assets:Broker  10 OLD {{50.00 USD}}"))

    (note,) = _said(ledger, TICKER, "Assets:Broker -10 OLD {}", META, "Assets:Broker 10 NEW {50.00 USD}")

    # Several commodities given up for others may be goods made from parts, whose lot is new (w1/776).
    assert note.startswith(
        "The lots of 10 META and 10 NEW are dated 2025-06-01, which is right for goods made that day."
    )
    assert note.endswith(
        "a merger or a split-up, keep the dates of the FB and OLD given up: write a posting for the units each lot "
        f"became, with that lot's date. The lots are 10 FB {{100.00 USD, {JAN}}} and 10 OLD {{50.00 USD, {MAR}}}."
    )


@pytest.mark.parametrize(
    ("lots", "postings"),
    [
        ([FB], [TICKER, KEPT]),
        ([FB], [TICKER, f"Assets:Broker 10 META {{100.00 USD, {DAY}}}"]),
        ([FB.replace(JAN, DAY)], [TICKER, META]),
        ([FB], [f"{TICKER} @ 100.00 USD", META]),
        ([FB], [f"{TICKER} @ 180.00 USD", "Assets:Broker 10 META {180.00 USD}", "Income:Gains"]),
        ([FB], [TICKER, "Assets:Broker 10 META {180.00 USD}", "Income:Gains -800.00 USD"]),
        ([FB], [TICKER, META, "Income:Gains"]),
        ([FB], [TICKER, "Assets:Broker 9 META {100.00 USD}", "Expenses:Fees 100.00 USD"]),
        ([FB], [TICKER, "Assets:Broker 9 META {100.00 USD}", "Assets:Cash 100.00 USD"]),
        ([FB], [META, "Assets:Cash -1000.00 USD"]),
        ([], [META, "Equity:Opening"]),
        ([FB], [TICKER, f"Assets:Other 10 FB {{100.00 USD, {JAN}}}"]),
        ([FB], [TICKER, f"Assets:Broker 20 FB {{50.00 USD, {JAN}}}"]),
        # Units that cost one each and currencies are money, held at cost or not.
        ([f"{JAN} Assets:Broker  2000 VMFXX {{1.00 USD}}"], ["Assets:Broker -1000 VMFXX {}", META]),
        ([FB], [TICKER, "Assets:Broker 1000 VMFXX {1.00 USD}"]),
        (
            [f"{JAN} Assets:Euros  2000.00 EUR {{1.05 USD}}"],
            ["Assets:Euros -1000.00 EUR {}", "Assets:Broker 10 META {105.00 USD}"],
        ),
    ],
    ids=[
        "lot-date-written",
        "own-date-written",
        "lot-of-that-day",
        "priced-sale",
        "priced-sale-with-a-gain",
        "swap-with-a-gain",
        "swap-with-a-gain-to-fill",
        "swap-with-an-expense",
        "merger-with-cash",
        "purchase",
        "opening-entry",
        "transfer",
        "split",
        "paid-from-a-money-fund",
        "sold-into-a-money-fund",
        "paid-in-euros-held-at-cost",
    ],
)
def test_an_entry_that_carries_no_lot_over_says_nothing(tmp_path: Path, lots: list[str], postings: list[str]) -> None:
    assert _said(write_ledger(tmp_path, _books(*lots)), *postings) == []


def _row(date: str, *postings: str) -> dict[str, Any]:
    typed = [dict(zip(("account", "amount"), posting.split(" ", 1), strict=False)) for posting in postings]
    return {"date": date, "narration": "Entry", "postings": typed}


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_bulk_names_each_row_concerned_once(tmp_path: Path, json_output: bool) -> None:
    ledger = write_ledger(tmp_path, _books(FB))
    rows = [
        _row("2025-05-01", "Expenses:Fees 5.00 USD", "Assets:Cash -5.00 USD"),
        _row(DAY, "Assets:Broker -4 FB {}", "Assets:Broker 4 META {100.00 USD}"),
        # The rest of the lot, with its date, and then the new lot renamed again.
        _row(DAY, "Assets:Broker -6 FB {}", f"Assets:Other 6 META {{100.00 USD, {JAN}}}"),
        _row("2025-06-02", "Assets:Other -6 META {}", "Assets:Other 3 MTX {200.00 USD}"),
    ]
    source = tmp_path / "rows.json"
    source.write_text(json.dumps(rows))
    flags = ["--json"] if json_output else []

    added = bea([*flags, "--no-input", "--file", str(ledger), "add", "transactions", "--from", str(source)], tmp_path)

    assert added.returncode == 0, added.stderr
    said = json.loads(added.stdout)["data"]["warnings"] if json_output else added.stderr.splitlines()
    assert [line.split(": ", 1)[0] for line in said] == ["Row 2", "Row 4"]
    assert _advised(said[0]) == [f"Assets:Broker 4 META {{100.00 USD, {JAN}}}"]
    assert _advised(said[1]) == [f"Assets:Other 3 MTX {{200.00 USD, {JAN}}}"]


IMPORTER = """\
import datetime
from beancount.core import data
from beancount.parser import parser


class Actions:
    name = "actions"

    def identify(self, filepath):
        return filepath.endswith("actions.txt")

    def account(self, filepath):
        return "Assets:Broker"

    def extract(self, filepath, existing):
        entries, _, _ = parser.parse_file(filepath)
        return entries


CONFIG = [Actions()]
"""


@pytest.mark.parametrize("into", [None, "2025.bean"], ids=["main", "new-include"])
def test_import_names_the_row_in_the_preview_and_when_it_applies(tmp_path: Path, into: str | None) -> None:
    text = _books(FB) + ('include "20*.bean"\n' if into else "")
    ledger = write_ledger(tmp_path, text)
    (tmp_path / "imp.py").write_text(IMPORTER)
    fee = '2025-05-01 * "Fee"\n  Expenses:Fees  5.00 USD\n  Assets:Broker  -5.00 USD\n'
    (tmp_path / "actions.txt").write_text(f'{fee}\n{DAY} * "Ticker change"\n  {TICKER}\n  {META}\n')
    args = ["--no-input", "--file", str(ledger), "import", str(tmp_path / "actions.txt")]
    args += ["--config", str(tmp_path / "imp.py"), *(["--into", into] if into else [])]

    def answered(*flags: str) -> Any:
        result = CliRunner().invoke(app, ["--json", *args, *flags])
        assert result.exit_code == 0, result.output
        return json.loads(result.stdout)["data"]

    preview = answered()
    assert preview["validation_warnings"] == [f"Row 2: {NOTE}"]
    assert ledger.read_text() == text
    as_text = CliRunner().invoke(app, args)
    assert " ".join(as_text.stderr.split()).count(f"Row 2: {NOTE}") == 1
    assert NOTE not in " ".join(as_text.stdout.split())
    applied = answered("--apply")
    assert (applied["written"], applied["validation_warnings"]) == (2, [f"Row 2: {NOTE}"])
    # Imported again, both rows are on record already: nothing is written, and nothing said.
    target = tmp_path / into if into else ledger
    written = target.read_text()
    again = answered("--apply")
    assert (again["written"], again["validation_warnings"]) == (0, [])
    assert target.read_text() == written


def test_ask_shows_it_in_the_preview_of_the_text_it_proposes(tmp_path: Path) -> None:
    text = _books(FB)
    ledger = write_ledger(tmp_path, text)
    proposed = f'2025-05-01 open Assets:New\n\n{DAY} * "Ticker change"\n  {TICKER}  ; renamed\n  {META}\n'

    preview = appending.answer(ledger, proposed, dry_run=True)

    assert preview["warnings"] == [NOTE]
    assert ledger.read_text() == text
    assert appending.answer(ledger, proposed, token=preview["token"])["written"] == 2
    _, errors, _ = managed_load.load_file(ledger)
    assert not errors

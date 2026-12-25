"""A row an opening balance already counts is held back, not booked a second time (w1/738).

USAGE's recipe for a new year sums the old one up in one `S` entry per account,
import IDs included. The first download of the year usually reaches back a few
days, and its December rows read `new`: the bank was 778.98 USD too high after
two documented steps, with `bea check` passing. Only the opening `bea init`
writes was recognised, by its words, and only for a row its account's `open`
already blocked.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import importing, initiating
from bea_engine.protocol import EngineError
from cli.main import app
from tests.test_import_ofx_purchase_date import _QFX

runner = CliRunner()

USD = 'option "operating_currency" "USD"\n'
OPENS = "".join(
    f"2025-01-01 open {name}\n"
    for name in (
        "Assets:Bank",
        "Assets:Savings",
        "Liabilities:Card",
        "Expenses:Food",
        "Expenses:Uncategorized",
        "Income:Rent",
        "Equity:Opening-Balances",
        "Equity:OpeningBalances",
    )
)
SUMMED = "2025-12-31 S \"Opening balance for 'Assets:Bank' (Summarization)\"\n"
OPENED = f"{SUMMED}  Assets:Bank  1000.00 USD\n  Equity:Opening-Balances\n"
RENT = '2025-06-01 * "Rent"\n  Assets:Bank  1000.00 USD\n  Income:Rent\n'
#: The year's first download: two rows of the old year, and two of the new one.
ROWS = ["2025-12-29,JOES PLUMBING,-471.02", "2025-12-31,ZELLE FROM BOB,1250.00"]
ROWS += ["2026-01-01,CITY WATER,-55.02", "2026-01-02,ZELLE FROM ALICE,1500.00"]
HELD, NEW = "possible_duplicate", "new"
SUMS = (
    "The opening balance of {} dated {} (at {}) sums the account through that day, so it already counts this row. "
    "Write the row only if that balance misses it."
)
COUNTS = (
    "The opening balance of {} dated {} (at {}) already counts this row. Leave the row out, or move that transaction "
    "to the row's date or earlier, with the balance the account had then."
)


def _typed(
    day: str = "2026-01-01",
    text: str = "Eröffnung",
    equity: str = "Equity:Opening-Balances",
    amount: str = "1000.00 USD",
    account: str = "Assets:Bank",
) -> str:
    return f'{day} * "{text}"\n  {account}  {amount}\n  {equity}\n'


def _files(folder: Path, ledger: str, rows: list[str], **others: str) -> tuple[Path, Path]:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "main.bean").write_text(ledger)
    for name, text in others.items():
        (folder / name.replace("_", ".")).write_text(text)
    source = folder / "january.csv"
    source.write_text("Date,Description,Amount,Account\n" + "".join(f"{row}\n" for row in rows))
    return folder / "main.bean", source


def _answer(ledger: Path, source: Path, **settings: Any) -> dict[str, Any]:
    """The preview, or what `--apply` refused; the counts always account for every row."""
    if "config" not in settings:
        settings = {
            "csv_mapping": "date=Date,narration=Description,amount=Amount,category=Account",
            "csv_account": "Assets:Bank",
            "default_account": "Expenses:Uncategorized",
        } | settings
    try:
        answer = importing.answer(ledger, source, **settings)
    except EngineError as refused:
        assert refused.result is not None, refused
        answer = refused.result
    statuses = [row["status"] for row in answer["rows"]]
    for name, status in (("duplicates", "duplicate"), ("possible_duplicates", HELD), ("blocked", "blocked")):
        assert answer[name] == statuses.count(status)
    assert answer["ready"] == sum(row["include"] for row in answer["rows"])
    return answer


def _statuses(folder: Path, ledger: str, rows: list[str] | None = None, **settings: Any) -> list[str]:
    ledger = ledger if ledger.startswith("option") else USD + OPENS + ledger
    others = {name: settings.pop(name) for name in list(settings) if name.endswith(("_bean", "_py"))}
    answer = _answer(*_files(folder, ledger, ROWS if rows is None else rows, **others), **settings)
    return [row["status"] for row in answer["rows"]]


def _place(path: Path, text: str) -> str:
    line = next(number for number, line in enumerate(path.read_text().splitlines(), 1) if text in line)
    return f"{path}:{line}"


def _balance(ledger: Path, account: str = "Assets:Bank") -> str:
    query = f"SELECT sum(number) WHERE account = '{account}'"
    result = runner.invoke(app, ["--json", "--file", str(ledger), "query", query])
    assert result.exit_code == 0, result.output
    total: str = json.loads(result.stdout)["data"]["rows"][0][0]
    return total


@pytest.fixture
def new_year(tmp_path: Path, bea_config_dir: Path) -> tuple[Path, Path, Path]:
    """The old year's file, the new one made from it with USAGE's recipe, and January's download."""
    old, new = tmp_path / "main.bean", tmp_path / "2026.bean"
    old.write_text(USD + OPENS + _typed("2025-01-01"))
    december, january = tmp_path / "december.csv", tmp_path / "january.csv"
    head = "Date,Description,Amount\n"
    december.write_text(head + "\n".join(["2025-12-01,ZELLE FROM ALICE,1500.00", *ROWS[:2]]) + "\n")
    january.write_text(head + "\n".join(ROWS) + "\n")
    done = runner.invoke(
        app, ["--file", str(old), "import", str(december), "--account", "Assets:Bank", "--csv", CSV, "--apply"]
    )
    assert done.exit_code == 0, done.output
    done = runner.invoke(app, ["--file", str(old), "query", "PRINT FROM OPEN ON 2026-01-01", "-o", str(new)])
    assert done.exit_code == 0, done.output
    new.write_text(USD + new.read_text())
    return old, new, january


CSV = "date=Date,narration=Description,amount=Amount"


def _command(ledger: Path, source: Path, *more: str) -> list[str]:
    return ["--file", str(ledger), "import", str(source), "--account", "Assets:Bank", "--csv", CSV, *more]


@pytest.mark.parametrize(
    ("choice", "code", "written", "bank"),
    [("review", 4, 0, "3278.98"), ("skip", 0, 2, "4723.96"), ("include", 0, 4, "5502.94")],
)
def test_januarys_download_into_the_file_the_recipe_makes(
    new_year: tuple[Path, Path, Path], choice: str, code: int, written: int, bank: str
) -> None:
    _, ledger, january = new_year
    before = ledger.read_bytes()
    command = _command(ledger, january, "--duplicates", choice)

    preview = runner.invoke(app, ["--json", *command])
    shown = runner.invoke(app, command)

    assert preview.exit_code == shown.exit_code == 0 and ledger.read_bytes() == before
    data = json.loads(preview.stdout)["data"]
    include = choice == "include"
    assert (data["ready"], data["duplicates"], data["possible_duplicates"]) == (4 if include else 2, 0, 2)
    assert [(row["status"], row["include"]) for row in data["rows"]] == [(HELD, include)] * 2 + [(NEW, True)] * 2
    place = _place(ledger, "Opening balance for 'Assets:Bank'")
    reason = SUMS.format("Assets:Bank", "2025-12-31", place)
    for row in data["rows"][:2]:
        assert row["reason"] == reason
        assert f"{row['match']['filename']}:{row['match']['lineno']}" == place and row["match"]["row"] is None
        assert "Assets:Bank               3278.98 USD" in row["match"]["entry"]
        assert f"Row {row['row']}: {reason}\nExisting entry at {place}:\n2025-12-31 S " in shown.stdout
    assert f"{4 if include else 2} ready, 0 exact duplicates, 2 possible duplicates" in shown.stdout
    assert ("choose --duplicates skip/include" in shown.stdout) == (choice == "review")

    applied = runner.invoke(app, [*command, "--apply"])

    assert applied.exit_code == code, applied.output
    if code:
        assert "Import needs review; nothing was written. Choose --duplicates skip/include" in applied.stderr
        assert [f"Row {row} ({HELD}): {reason}" in applied.stderr for row in (1, 2, 3)] == [True, True, False]
        assert ledger.read_bytes() == before
    else:
        assert f"Wrote {written} entries" in applied.output
    assert _balance(ledger) == bank


def test_the_old_file_takes_the_same_download_as_before(new_year: tuple[Path, Path, Path]) -> None:
    old, _, january = new_year

    result = runner.invoke(app, ["--json", *_command(old, january, "--apply")])

    assert result.exit_code == 0, result.output
    assert [row["status"] for row in json.loads(result.stdout)["data"]["rows"]] == ["duplicate", "duplicate", NEW, NEW]
    assert _balance(old) == "4723.96"


def test_a_row_the_opening_missed_is_written_and_the_others_stay_held(new_year: tuple[Path, Path, Path]) -> None:
    """The last days' rows often post after the old year's last download. The next export reaches back again."""
    _, ledger, january = new_year
    whole = january.read_text()
    late = "2025-12-30,LATE FEE,-10.00\n"
    january.write_text("Date,Description,Amount\n" + late)
    written = runner.invoke(app, [*_command(ledger, january, "--duplicates", "include", "--apply")])
    assert written.exit_code == 0, written.output
    january.write_text(whole + late)

    data = json.loads(runner.invoke(app, ["--json", *_command(ledger, january)]).stdout)["data"]
    assert [row["status"] for row in data["rows"]] == [HELD, HELD, NEW, NEW, "duplicate"]
    skipped = runner.invoke(app, [*_command(ledger, january, "--duplicates", "skip", "--apply")])
    assert skipped.exit_code == 0 and _balance(ledger) == "4713.96"


@pytest.mark.parametrize(
    ("body", "expected"),
    [
        (OPENED, [HELD, HELD, NEW, NEW]),
        (_typed("2025-12-31"), [HELD, NEW, NEW, NEW]),
        (_typed("2026-01-01"), [HELD, HELD, NEW, NEW]),
        (_typed("2025-12-31") + "2026-01-01 balance Assets:Bank  1000 USD\n", [HELD, HELD, NEW, NEW]),
        (_typed("2025-12-31") + "2026-01-02 balance Assets:Bank  1000 USD\n", [HELD, NEW, NEW, NEW]),
        (_typed("2025-12-31") + "2026-01-01 balance Assets:Bank  0 EUR\n", [HELD, NEW, NEW, NEW]),
        (
            _typed("2025-12-31") + RENT.replace("06-01", "12-31") + "2026-01-01 balance Assets:Bank  2000 USD\n",
            [HELD, NEW, NEW, NEW],
        ),
    ],
    ids=[
        "summed",
        "typed-on-the-last-day",
        "typed-on-the-first",
        "asserted-next-day",
        "asserted-later",
        "other-money",
        "another-amount-asserted",
    ],
)
def test_which_days_an_opening_counts(tmp_path: Path, body: str, expected: list[str]) -> None:
    """A sum counts its own day; a typed balance may be from the start of it, unless the next day repeats it."""
    assert _statuses(tmp_path, body) == expected


@pytest.mark.parametrize(
    "ledger",
    [
        _typed(text=""),
        _typed(equity="Equity:OpeningBalances"),
        _typed(equity="Equity:Opening-Balances:Bank") + "2025-01-01 open Equity:Opening-Balances:Bank\n",
        'option "account_previous_balances" "Vortrag"\n2025-01-01 open Equity:Vortrag\n'
        + _typed(equity="Equity:Vortrag"),
        USD
        + 'option "name_equity" "Eigenkapital"\n'
        + (OPENS + _typed(text="Opening balances")).replace("Equity:", "Eigenkapital:"),
        _typed() + '2026-01-01 * "Lunch"\n  Expenses:Food  5.00 USD\n  Assets:Bank\n',
        _typed() + _typed(amount="1000.00 EUR"),
        '2026-01-01 * "Eröffnung"\n  Assets:Bank  1000.00 USD\n  Liabilities:Card  -40.00 USD\n'
        "  Equity:Opening-Balances\n",
        USD + 'plugin "beancount.plugins.auto_accounts"\n' + _typed(),
    ],
    ids=[
        "no-words",
        "inits-account",
        "an-account-under-it",
        "the-ledgers-own-name",
        "renamed-root",
        "a-purchase-that-day",
        "one-for-each-currency",
        "one-for-several-accounts",
        "opened-by-a-plugin",
    ],
)
def test_an_opening_is_told_by_its_accounts(tmp_path: Path, ledger: str) -> None:
    ledger = ledger if ledger.startswith('option "operating') else USD + OPENS + ledger
    path, source = _files(tmp_path, ledger, ROWS)

    rows = _answer(path, source)["rows"]

    assert [row["status"] for row in rows] == [HELD, HELD, NEW, NEW]
    place = f"{path}:{rows[0]['match']['lineno']}"
    assert [row["reason"] for row in rows[:2]] == [COUNTS.format("Assets:Bank", "2026-01-01", place)] * 2
    assert "1000.00 USD" in rows[0]["match"]["entry"]


SUMMER = """import datetime
from beancount.ops import summarize

__plugins__ = ["run"]


def run(entries, options):
    return summarize.open_opt(entries, datetime.date(2026, 1, 1), options)[0], []
"""
DROPPER = """from beancount.core.data import Transaction

__plugins__ = ["run"]


def run(entries, options):
    return [entry for entry in entries if not isinstance(entry, Transaction) or entry.flag != "S"], []
"""
LOCAL = 'option "insert_pythonpath" "TRUE"\n'
EARNED = "2025-01-01 open Equity:Earnings:Previous\n"


@pytest.mark.parametrize(
    "ledger",
    [
        "",
        RENT + _typed(text="Opening balance"),
        _typed("2025-06-01") + _typed(text="Opening balance"),
        _typed(equity="Equity:Capital", text="Opening balance") + "2025-01-01 open Equity:Capital\n",
        '2026-01-01 * "Opening balance"\n  Assets:Bank  1000.00 USD\n  Expenses:Food  5.00 USD\n'
        "  Equity:Opening-Balances\n",
        '2026-01-01 S "Opening balance"\n  Expenses:Food  5.00 USD\n  Assets:Bank\n',
        '2026-01-01 S "Opening balance"\n  Assets:Savings  5.00 USD\n  Assets:Bank\n',
        "2025-01-01 pad Assets:Bank Equity:Opening-Balances\n2026-01-03 balance Assets:Bank  1000.00 USD\n",
        "2025-01-01 pad Assets:Bank Equity:Opening-Balances\n2025-12-28 balance Assets:Bank  1000.00 USD\n" + _typed(),
        RENT + OPENED,
        RENT + '2025-12-31 * "Abschluss"\n  Assets:Bank  -1000.00 USD\n  Equity:Opening-Balances\n' + OPENED,
        f'{USD}{LOCAL}plugin "summer"\n{OPENS}{EARNED}{RENT}',
        f'{USD}{LOCAL}plugin "dropper"\n{OPENS}{OPENED}',
        OPENED.replace("Assets:Bank", "Assets:Savings"),
        _typed(account="Assets:Savings"),
    ],
    ids=[
        "no-opening",
        "a-later-correction",
        "a-second-opening",
        "another-equity-account",
        "an-expense-in-it",
        "a-purchase-flagged-S",
        "a-transfer-flagged-S",
        "a-pad",
        "a-correction-after-a-pad",
        "a-sum-beside-the-year-it-sums",
        "a-sum-after-the-year-was-closed",
        "a-plugins-sum",
        "a-sum-a-plugin-drops",
        "another-accounts-sum",
        "another-accounts-opening",
    ],
)
def test_what_is_no_opening_holds_no_row(tmp_path: Path, ledger: str) -> None:
    assert _statuses(tmp_path, ledger, summer_py=SUMMER, dropper_py=DROPPER) == [NEW] * 4


@pytest.mark.parametrize(("old", "expected"), [(RENT, [NEW] * 4), ("", [HELD, HELD, NEW, NEW])], ids=["both", "one"])
def test_split_year_files_under_one_root(tmp_path: Path, old: str, expected: list[str]) -> None:
    root = f'{USD}{OPENS}include "old.bean"\ninclude "new.bean"\n'

    path, source = _files(tmp_path, root, ROWS, old_bean=old, new_bean=OPENED)
    rows = _answer(path, source)["rows"]

    assert [row["status"] for row in rows] == expected
    if not old:
        assert rows[0]["reason"] == SUMS.format("Assets:Bank", "2025-12-31", f"{tmp_path / 'new.bean'}:1")


@pytest.mark.parametrize(("body", "old"), [(OPENED, HELD), (_typed(), NEW)], ids=["summed", "typed"])
def test_a_row_in_a_currency_the_opening_does_not_state(tmp_path: Path, body: str, old: str) -> None:
    """A sum counts whatever the account held, also nothing. A typed balance says nothing of other money."""
    ledger = USD + 'option "operating_currency" "EUR"\n' + OPENS + body

    path, source = _files(tmp_path, ledger, ROWS)
    rows = _answer(path, source, csv_mapping="date=Date,narration=Description,amount=Amount,currency=EUR")["rows"]

    assert [row["status"] for row in rows] == [old, old, NEW, NEW]


def test_a_card_is_opened_like_a_bank(tmp_path: Path) -> None:
    ledger = OPENED.replace("Assets:Bank", "Liabilities:Card").replace("1000.00", "-40.00")

    assert _statuses(tmp_path, ledger, csv_account="Liabilities:Card") == [HELD, HELD, NEW, NEW]
    assert _statuses(tmp_path, ledger) == [NEW] * 4


@pytest.mark.parametrize(("choice", "status"), [("review", HELD), ("skip", HELD), ("include", "blocked")])
def test_a_category_opened_in_the_new_year_blocks_only_a_row_that_is_written(
    tmp_path: Path, choice: str, status: str
) -> None:
    """The remedy was to re-date that open, which then booked the row twice."""
    body = OPENED + "2026-01-01 open Expenses:Repairs\n"
    rows = ["2025-12-29,JOES PLUMBING,-471.02,Expenses:Repairs", "2026-01-02,JOES PLUMBING,-20.00,Expenses:Repairs"]

    assert _statuses(tmp_path, body, rows, duplicates=choice) == [status, NEW]


def test_what_a_row_repeats_is_said_before_the_opening(tmp_path: Path) -> None:
    """The opening is what is left when neither an ID nor the text finds an entry."""
    body = OPENED + (
        '2025-12-29 * "JOES PLUMBING"\n  Assets:Bank  -471.02 USD\n  Expenses:Food\n'
        '2026-01-02 * "Move"\n  Assets:Savings  -1250.00 USD\n  Assets:Bank\n'
    )

    rows = _answer(*_files(tmp_path, USD + OPENS + body, ROWS))["rows"]

    assert [row["status"] for row in rows] == [HELD, HELD, NEW, NEW]
    assert rows[0]["reason"].startswith("Date, narration and source amount match")
    assert rows[1]["reason"].startswith("A transfer from Assets:Savings dated 2 days later already posts 1250.00 USD")


def test_a_transfer_to_an_account_opened_later_is_new(tmp_path: Path) -> None:
    """Only the imported account's opening says the row is booked: savings' balance says nothing of the bank's."""
    body = RENT + _typed(account="Assets:Savings")

    assert _statuses(tmp_path, body, ["2025-12-29,TO SAVINGS,-50.00,Assets:Savings"]) == [NEW]


def test_a_reference_of_a_row_left_out_is_free_for_the_next(tmp_path: Path) -> None:
    """Held back like a transfer's other side: next month's standing order under its reference is new (w1/727)."""
    folder = _files(tmp_path, USD + OPENS + OPENED, [])[0].parent
    source = folder / "january.csv"
    source.write_text(
        "Date,Description,Amount,Ref\n2025-12-29,RENT,-900.00,SO1\n2025-12-29,RENT,-900.00,SO1\n"
        "2026-01-29,RENT,-900.00,SO1\n"
    )

    rows = _answer(folder / "main.bean", source, csv_mapping=f"{CSV},id=Ref")["rows"]

    assert [row["status"] for row in rows] == [HELD, "duplicate", NEW]
    assert rows[1]["reason"] == "Repeats row 1 of this import."


def _init(folder: Path, preset: str | None) -> tuple[Path, dict[str, Any]]:
    folder.mkdir()
    ledger, account = folder / "main.bean", "Assets:Bank" if preset else "Assets:Checking"
    opening = {"currency": "USD", "date": "2026-01-01", "opening_balances": [f"{account} 1000.00"]}
    if preset:
        initiating.answer_preset(ledger, preset=preset, **opening)
    else:
        initiating.answer(ledger, **opening)
    counter = "Expenses:Other" if preset else "Expenses:Dining"
    return ledger, {"csv_account": account, "default_account": counter, "csv_mapping": CSV}


@pytest.mark.parametrize(
    ("preset", "day", "words"),
    [(None, "2026-01-01", "Opening balances"), ("personal@1", "2025-12-31", "Opening balance")],
    ids=["plain", "preset"],
)
def test_init_and_its_presets_until_the_advice_is_followed(
    tmp_path: Path, preset: str | None, day: str, words: str
) -> None:
    ledger, settings = _init(tmp_path / "books", preset)
    source = _files(tmp_path / "rows", USD, ROWS)[1]
    place = _place(ledger, f'* "{words}"')

    rows = _answer(ledger, source, **settings)["rows"]

    # The preset opens its accounts the day before the start, and asserts the balance on it.
    assert [row["status"] for row in rows] == ["blocked", HELD if preset else "blocked", NEW, NEW]
    review = f"Review the '{words}' transaction dated {day} (at {place}): move or restate it to describe the balance "
    assert f"Re-date that open to 2025-12-29 or earlier. {review}before the imported history" in rows[0]["reason"]
    checked = ""
    if preset:
        check = _place(ledger, "2026-01-01 balance")
        checked = f" The balance check at {check} then fails until the rows are in, so pass --allow-errors."
    assert f"counting that history twice.{checked} Account" in rows[0]["reason"]

    # The first half of that advice alone used to book both rows beside the opening.
    ledger.write_text(re.sub(r"(?m)^\S+ open ", "2025-12-29 open ", ledger.read_text()))
    rows = _answer(ledger, source, **settings)["rows"]
    counts = COUNTS.format(settings["csv_account"], day, place)
    assert [(row["status"], row["reason"]) for row in rows[:2]] == [(HELD, counts + checked)] * 2

    # And the second half, as the held rows' reason words it: 221.02 is the balance before the two rows.
    head, opening = ledger.read_text().split(f'{day} * "{words}"')
    ledger.write_text(f'{head}2025-12-29 * "{words}"{opening.replace("1000.00", "221.02", 2)}')
    answer = _answer(ledger, source, **settings, apply=True, allow_errors=bool(checked))
    assert [row["status"] for row in answer["rows"]] == [NEW] * 4 and answer["written"] == 4
    assert runner.invoke(app, ["--file", str(ledger), "check"]).exit_code == 0
    assert _balance(ledger, settings["csv_account"]) == "2444.98"


IMPORTER = """import csv, datetime
from decimal import Decimal
from beancount.core import amount, data


class Broker:
    name = "broker"

    def identify(self, filepath):
        return filepath.endswith(".csv")

    def account(self, filepath):
        return "Assets:Broker"

    def extract(self, filepath, existing):
        entries = []
        with open(filepath, newline="") as stream:
            for line, row in enumerate(csv.DictReader(stream), start=2):
                number = amount.Amount(Decimal(row["Amount"]), "USD")
                legs = [
                    data.Posting(row["Account"], number, None, None, None, None),
                    data.Posting("Expenses:Uncategorized", -number, None, None, None, None),
                ]
                day = datetime.date.fromisoformat(row["Date"])
                meta, tags = data.new_metadata(filepath, line), frozenset()
                entries.append(data.Transaction(meta, day, "*", None, row["Description"], tags, tags, legs))
        return entries


CONFIG = [Broker()]
"""


def test_a_python_importers_rows_go_by_the_account_they_post_to(tmp_path: Path) -> None:
    """`Assets:Broker` files the statement, and its cash is opened with a balance: its other account is not."""
    body = "2025-01-01 open Assets:Broker:Cash\n2025-01-01 open Assets:Broker:Sweep\n"
    body += _typed(account="Assets:Broker:Cash")
    rows = [f"2025-12-{day},FEE,-1.00,Assets:Broker:{name}" for day, name in (("29", "Cash"), ("30", "Sweep"))]
    path, source = _files(tmp_path, USD + OPENS + body, rows, config_py=IMPORTER)

    held, new = _answer(path, source, config=tmp_path / "config.py")["rows"]

    assert (held["status"], new["status"]) == (HELD, NEW)
    assert held["reason"] == COUNTS.format("Assets:Broker:Cash", "2026-01-01", _place(path, "Eröffnung"))


def test_an_ofx_statement_that_reaches_back(
    tmp_path: Path, bea_config_dir: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    ledger, _ = _files(tmp_path, USD + OPENS + OPENED, [])
    line = "<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>{}<TRNAMT>-5.00<FITID>{}<NAME>CAFE</STMTTRN>\n"
    source = tmp_path / "bank.qfx"
    source.write_text(_QFX.format(rows=line.format("20251231", "F1") + line.format("20260102", "F2")))

    result = runner.invoke(
        app, ["--json", "--file", str(ledger), "import", str(source), "--ofx", "--account", "Assets:Bank"]
    )

    assert result.exit_code == 0, result.output
    rows = json.loads(result.stdout)["data"]["rows"]
    assert [row["status"] for row in rows] == [HELD, NEW]
    assert rows[0]["reason"] == SUMS.format("Assets:Bank", "2025-12-31", _place(ledger, "(Summarization)"))

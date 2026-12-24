"""An import row older than an open a plugin made is not blocked by that open's date (w1/722).

`auto_accounts` opens an account on the day of its first entry, so an older row
moves the open back. `bea import` read the date before the import instead, and
refused last year's export with "Re-date that open", at `<auto_accounts>:0`, a
line in no file, while `bea add transaction` wrote the same entry. The ledger as
the import would leave it now decides. An open a file holds blocks as before.
"""

from __future__ import annotations

import json
import re
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from typer.testing import CliRunner

from bea_engine import importing, managed_load
from cli.main import app

runner = CliRunner()

USD = 'option "operating_currency" "USD"\n'
AUTO = USD + 'plugin "beancount.plugins.auto_accounts"\n'
BODY = (
    '2026-01-02 * "Opening"\n  Assets:Bank  1000.00 USD\n  Equity:Opening\n'
    '2026-01-03 * "Food"\n  Expenses:Food  5.00 USD\n  Assets:Bank\n'
)
OPENS = "2026-01-02 open Assets:Bank\n2026-01-02 open Equity:Opening\n2026-01-02 open Expenses:Food\n"
OLD, NEW = "2025-12-30,GROCER,-20.00", "2026-01-05,CAFE,-4.00"
RULES = '[[rule]]\nmatch = "grocer"\naccount = "Expenses:Food"\n'
BY_PLUGIN = (
    "Account '{}' opens {} by {}, not by a line in the ledger, after this row's {}. Correct the row date, change the "
    "ledger lines that plugin reads, or import into an account that is open by then."
)
BY_HAND = (
    "Account '{}' opens 2026-01-02 (at {}), after this row's 2025-12-30. Re-date that open to 2025-12-30 or earlier."
)
#: Opens what nothing opens, or moves the written opens, in the ways a person's own plugin does.
OPENER = """import datetime
from beancount.core import data, getters

__plugins__ = ["run"]


def run(entries, options, config):
    if config == "fails" and entries[0].date.year < 2026:
        raise ValueError("no year before 2026")
    first = {}
    for entry in entries:
        for account in getters.get_entry_accounts(entry):
            if not isinstance(entry, data.Open):
                first.setdefault(account, entry)
    opened = {entry.account: entry for entry in entries if isinstance(entry, data.Open)}
    if config == "earliest":
        moved = [entry._replace(date=first[account].date) for account, entry in opened.items()]
        entries = [*moved, *(entry for entry in entries if not isinstance(entry, data.Open))]
    new = []
    for account, entry in first.items():
        parent = opened.get(account.rpartition(":")[0])
        if account in opened:
            continue
        meta, day = data.new_metadata("<opener>", 3), entry.date
        if config == "line":
            meta = dict(entry.meta)
        elif config == "file":
            meta = data.new_metadata(__file__, 0)
        elif config == "year":
            day = datetime.date(entry.date.year, 1, 1)
        elif config == "day-four":
            day = datetime.date(2026, 1, 4)
        elif config == "parent" and parent is not None:
            meta, day = dict(parent.meta), parent.date
        new.append(data.Open(meta, day, account, None, None))
    return sorted([*new, *entries], key=data.entry_sortkey), []
"""
#: Returns the directives a statement written as Beancount text holds.
IMPORTER = """from pathlib import Path
from beancount.core import data
from beancount.parser import parser


class Statement:
    name = "statement"

    def identify(self, path):
        return str(path).endswith(".bank")

    def account(self, path):
        return "Assets:Bank"

    def extract(self, path, existing=None):
        entries, errors, options = parser.parse_string(Path(str(path)).read_text())
        assert not errors, errors
        rows = sorted(entries, key=lambda entry: entry.meta["lineno"])
        return [row._replace(meta=data.new_metadata(str(path), row.meta["lineno"])) for row in rows]


CONFIG = [Statement()]
"""
GROCER = '2025-12-30 * "GROCER"\n  Assets:Bank  -20.00 USD\n  Expenses:Food  20.00 USD\n'
CAFE = '2026-01-05 * "CAFE"\n  Assets:Bank  -4.00 USD\n  Expenses:Food  4.00 USD\n'


@pytest.fixture(autouse=True)
def _own_plugin(bea_config_dir: Path) -> Iterator[None]:
    yield
    sys.modules.pop("opener", None)


def _opener(books: Path, config: str) -> str:
    (books / "opener.py").write_text(OPENER)
    return USD + f'option "insert_pythonpath" "TRUE"\nplugin "opener" "{config}"\n'


def _csv(books: Path, ledger: str, *rows: str, default: str = "Expenses:Food", rules: str = "") -> list[str]:
    (books / "main.bean").write_text(ledger)
    (books / "bank.csv").write_text("\n".join(["Date,Description,Amount", *(rows or (OLD, NEW)), ""]))
    (books / "rules.toml").write_text(rules)
    return [
        *("import", str(books / "bank.csv"), "--csv", "auto", "--account", "Assets:Bank"),
        *("--default-account", default, *(["--rules", str(books / "rules.toml")] if rules else [])),
    ]


def _statement(books: Path, ledger: str, *directives: str) -> list[str]:
    (books / "main.bean").write_text(ledger)
    (books / "s.bank").write_text("".join(directives))
    (books / "importers.py").write_text(IMPORTER)
    return ["import", str(books / "s.bank"), "--config", str(books / "importers.py")]


def _import(books: Path, command: list[str], code: int) -> list[tuple[str, str | None]]:
    """Each row's status and reason: the same in the preview and with --apply, in text and under --json.

    `code` is what --apply exits with. It writes a ledger that `bea check` and
    stock Beancount accept, or nothing.
    """
    before = {path: path.read_bytes() for path in books.rglob("*.bean")}
    ledger = books / "main.bean"

    def run(*args: str) -> Any:
        return runner.invoke(app, ["--no-input", *args])

    shown = run("--file", str(ledger), *command)
    preview = run("--json", "--file", str(ledger), *command)
    assert shown.exit_code == preview.exit_code == 0, (shown.output, preview.output)
    data = json.loads(preview.stdout)["data"]
    assert {path: path.read_bytes() for path in books.rglob("*.bean")} == before

    applied = run("--json", "--file", str(ledger), *command, "--apply")
    assert applied.exit_code == code, applied.output
    if code == 0:
        written = json.loads(applied.stdout)["data"]
        assert written["written"] == len(written["rows"])
        assert loader.load_file(str(ledger))[1] == []
        assert run("--file", str(ledger), "check").exit_code == 0
    else:
        written = json.loads(applied.stderr)["error"]["result"]
        assert {path: path.read_bytes() for path in books.rglob("*.bean")} == before
    rows = [(row["status"], row["reason"]) for row in data["rows"]]
    assert [(row["status"], row["reason"]) for row in written["rows"]] == rows
    assert not re.search(r"<[\w.]+>", shown.output), shown.output
    text = " ".join(shown.output.split())
    assert all(" ".join(reason.split()) in text for _, reason in rows if reason), text
    return [(status, reason and reason.replace(f"{books}/", "")) for status, reason in rows]


BOTH_NEW = [("new", None), ("new", None)]


def test_a_row_older_than_the_first_use_is_written_as_add_writes_it(tmp_path: Path) -> None:
    assert _import(tmp_path, _csv(tmp_path, AUTO + BODY), 0) == BOTH_NEW

    (tmp_path / "main.bean").write_text(AUTO + BODY)
    legs = ["-p", "Assets:Bank -20.00 USD", "-p", "Expenses:Food"]
    add = ["add", "transaction", "GROCER", "--date", "2025-12-30", *legs]
    added = runner.invoke(app, ["--no-input", "--file", str(tmp_path / "main.bean"), *add])
    assert added.exit_code == 0, added.output


def test_an_account_not_in_use_yet_answers_the_same(tmp_path: Path) -> None:
    assert _import(tmp_path, _csv(tmp_path, AUTO + BODY, default="Expenses:New"), 0) == BOTH_NEW


@pytest.mark.parametrize("head", [USD, AUTO], ids=["no-plugin", "auto_accounts"])
@pytest.mark.parametrize("place", ["main.bean", "accounts.bean"])
def test_an_open_a_file_holds_blocks_with_the_same_words(tmp_path: Path, head: str, place: str) -> None:
    ledger, line = head + OPENS + BODY, len(head.splitlines())
    if place != "main.bean":
        (tmp_path / place).write_text(OPENS)
        ledger, line = head + f'include "{place}"\n' + BODY, 0

    rows = _import(tmp_path, _csv(tmp_path, ledger), 4)

    bank, food = (BY_HAND.format("Assets:Bank", f"{place}:{line + 1}"), f"{place}:{line + 3}")
    assert rows == [("blocked", f"{bank} {BY_HAND.format('Expenses:Food', food)}"), ("new", None)]


def test_a_row_names_only_the_written_open_beside_one_the_plugin_made(tmp_path: Path) -> None:
    ledger = AUTO + "2026-01-02 open Expenses:Food\n" + BODY
    rent = "2025-12-31,RENT,-7.00"

    rows = _import(tmp_path, _csv(tmp_path, ledger, OLD, rent, NEW, default="Expenses:Rent", rules=RULES), 4)

    assert rows == [("blocked", BY_HAND.format("Expenses:Food", "main.bean:3")), ("new", None), ("new", None)]


def test_the_plugins_account_closed_in_a_file_blocks_the_rows_after_the_close(tmp_path: Path) -> None:
    ledger = AUTO + BODY + "2026-01-04 close Expenses:Food\n"
    closed = (
        "Account 'Expenses:Food' was closed 2026-01-04 (at main.bean:9), before this row's 2026-01-05. Point the rule, "
        "category or --default-account at an open account, or re-date the close."
    )

    assert _import(tmp_path, _csv(tmp_path, ledger), 4) == [("new", None), ("blocked", closed)]
    assert _import(tmp_path, _csv(tmp_path, ledger, OLD), 0) == [("new", None)]


def test_a_rule_that_picks_an_account_in_use(tmp_path: Path) -> None:
    ledger = AUTO + BODY + '2026-01-03 * "Etc"\n  Expenses:Other  1.00 USD\n  Assets:Bank\n'
    command = _csv(tmp_path, ledger, default="Expenses:Other", rules=RULES)

    assert _import(tmp_path, command, 0) == BOTH_NEW
    assert re.search(r'2025-12-30 \* "GROCER"(\n  .*)*\n  Expenses:Food', (tmp_path / "main.bean").read_text())


def test_the_rows_go_into_an_included_file(tmp_path: Path) -> None:
    (tmp_path / "2025.bean").write_text("; last year\n")
    ledger = AUTO + 'include "2025.bean"\ninclude "2026.bean"\n'
    (tmp_path / "2026.bean").write_text(BODY)

    assert _import(tmp_path, [*_csv(tmp_path, ledger), "--into", str(tmp_path / "2025.bean")], 0) == BOTH_NEW
    assert (tmp_path / "main.bean").read_text() == ledger
    assert "GROCER" in (tmp_path / "2025.bean").read_text()


@pytest.mark.parametrize("config", ["first", "line", "file", "year"])
def test_the_users_own_plugin_can_open_accounts_on_first_use(tmp_path: Path, config: str) -> None:
    assert _import(tmp_path, _csv(tmp_path, _opener(tmp_path, config) + BODY), 0) == BOTH_NEW


def test_a_written_open_the_plugin_moves_to_the_first_use(tmp_path: Path) -> None:
    ledger = _opener(tmp_path, "earliest") + OPENS.replace("2026-01-02", "2026-02-01") + BODY
    assert _import(tmp_path, _csv(tmp_path, ledger), 0) == BOTH_NEW


def test_a_plugin_that_opens_on_a_fixed_day_refuses_the_rows_before_it(tmp_path: Path) -> None:
    ledger = _opener(tmp_path, "day-four") + "2025-01-01 open Assets:Bank\n" + BODY.replace("2026-01", "2026-02")
    ledger = ledger.replace("2026-02-02", "2026-02-01")

    rows = _import(tmp_path, _csv(tmp_path, ledger, OLD, "2026-01-03,BAKER,-3.00", "2026-01-04,BAR,-6.00", NEW), 4)

    late = [
        BY_PLUGIN.format("Expenses:Food", "2026-01-04", "plugin opener", day) for day in ("2025-12-30", "2026-01-03")
    ]
    assert rows == [("blocked", late[0]), ("blocked", late[1]), ("new", None), ("new", None)]


def test_an_open_copied_to_a_subaccount_is_the_plugins(tmp_path: Path) -> None:
    """The line it cites opens the parent account, on the same day."""
    ledger = _opener(tmp_path, "parent") + "2025-01-01 open Assets:Bank\n2026-01-02 open Expenses:Food\n" + BODY
    ledger += '2026-01-04 * "Bar"\n  Expenses:Food:Out  5.00 USD\n  Assets:Bank\n'

    rows = _import(tmp_path, _csv(tmp_path, ledger, default="Expenses:Food:Out"), 4)

    by = "a plugin reading the open at main.bean:5"
    reason = BY_PLUGIN.format("Expenses:Food:Out", "2026-01-02", by, "2025-12-30")
    assert rows == [("blocked", reason), ("new", None)]


def test_a_plugin_that_fails_on_the_older_row_does_not_ask_for_an_open(tmp_path: Path) -> None:
    rows = _import(tmp_path, _csv(tmp_path, _opener(tmp_path, "fails") + BODY), 4)

    bank = BY_PLUGIN.format("Assets:Bank", "2026-01-02", "plugin opener", "2025-12-30")
    food = BY_PLUGIN.format("Expenses:Food", "2026-01-03", "plugin opener", "2025-12-30")
    assert rows == [("blocked", f"{bank} {food}"), ("new", None)]


def test_an_importers_older_balance_is_checked_by_the_write(tmp_path: Path) -> None:
    pad = "2025-12-29 pad Assets:Bank Equity:Opening\n"
    held, wrong = (f"2025-12-31 balance Assets:Bank {amount} USD\n" for amount in ("-20.00", "-30.00"))

    assert _import(tmp_path, _statement(tmp_path, AUTO + BODY, GROCER, held, CAFE), 0) == [*BOTH_NEW, ("new", None)]
    padded = _statement(tmp_path, AUTO + BODY, pad, GROCER, wrong, CAFE)
    assert _import(tmp_path, padded, 0) == [*BOTH_NEW, *BOTH_NEW]
    rows = _import(tmp_path, _statement(tmp_path, AUTO + BODY, GROCER, wrong, CAFE), 1)

    assert [status for status, _ in rows] == ["new", "invalid", "new"]
    assert str(rows[1][1]).startswith("Balance failed for 'Assets:Bank': expected -30.00 USD != accumulated -20.00 USD")


def test_an_older_row_let_in_counts_toward_a_balance_a_used_pad_covers(tmp_path: Path) -> None:
    ledger = AUTO + (
        "2026-01-02 pad Assets:Bank Equity:Opening\n2026-01-03 balance Assets:Bank 100.00 USD\n"
        '2026-01-04 * "Trip"\n  Assets:Bank  200.00 EUR\n  Equity:Opening\n'
    )
    row = GROCER.replace("USD", "EUR")

    held = _statement(tmp_path, ledger, "2026-01-06 balance Assets:Bank 180.00 EUR\n", row)
    assert _import(tmp_path, held, 0) == BOTH_NEW
    rows = _import(tmp_path, _statement(tmp_path, ledger, "2026-01-06 balance Assets:Bank 200.00 EUR\n", row), 4)

    assert [status for status, _ in rows] == ["blocked", "new"]
    assert str(rows[0][1]).startswith("Assets:Bank holds 180.00 EUR on 2026-01-06 but this row asserts 200.00; the pad")


def test_an_importers_close_before_the_ledgers_first_use_stays_blocked(tmp_path: Path) -> None:
    """It moves the open back like any entry, but the ledger posts to the account later. It closes nothing for a row."""
    rows = _import(tmp_path, _statement(tmp_path, AUTO + BODY, "2025-12-20 close Expenses:Food\n", GROCER, CAFE), 4)

    reason = BY_PLUGIN.format("Expenses:Food", "2026-01-03", "plugin auto_accounts", "2025-12-20")
    assert rows == [("blocked", reason), *BOTH_NEW]


def test_an_opening_balance_the_older_rows_may_repeat_is_named(tmp_path: Path) -> None:
    """The block said to review it. The rows are written now, so a note says it."""
    ledger = AUTO + BODY.replace('"Opening"', '"Opening balances"').replace("Equity:Opening", "Equity:OpeningBalances")
    command = _csv(tmp_path, ledger)
    result = runner.invoke(app, ["--json", "--no-input", "--file", str(tmp_path / "main.bean"), *command])

    review = [note for note in json.loads(result.stdout)["data"]["notes"] if "Opening balances" in note]
    assert review == [
        f"Review the 'Opening balances' transaction dated 2026-01-02 (at {tmp_path / 'main.bean'}:3): move or restate "
        "it to describe the balance before the imported history and avoid counting that history twice."
    ]
    assert _import(tmp_path, command, 0) == BOTH_NEW


@pytest.mark.parametrize(
    ("ledger", "rows", "loads"),
    [(AUTO + BODY, (OLD, NEW), 3), (AUTO + BODY, (NEW,), 2), (USD + OPENS + BODY, (OLD, NEW), 2)],
    ids=["an-older-row", "no-older-row", "opened-by-hand"],
)
def test_only_a_plugins_later_open_costs_one_more_load(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, ledger: str, rows: tuple[str, ...], loads: int
) -> None:
    seen: list[Any] = []
    load = managed_load.load_file

    def counting(path: Any, *args: Any, **kwargs: Any) -> Any:
        seen.append(path)
        return load(path, *args, **kwargs)

    monkeypatch.setattr(managed_load, "load_file", counting)
    _csv(tmp_path, ledger, *rows)
    preview = importing.answer(
        tmp_path / "main.bean",
        tmp_path / "bank.csv",
        csv_mapping="date=Date,narration=Description,amount=Amount",
        csv_account="Assets:Bank",
        default_account="Expenses:Food",
    )

    assert len(preview["rows"]) == len(rows)
    assert len(seen) == loads, seen

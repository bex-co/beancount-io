"""A new row that may be the second side of a transfer the opening balances count is named in a note (w1/740).

A card payment sent on 30 December is in the old year's file on both accounts.
USAGE's recipe sums both up, so the card's row of 2 January meets no entry and
booked the 500.00 USD again, with nothing said. A transfer really made that day
looks the same, so the row stays `new` and only the note is added.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest

from bea_engine import importing
from cli.main import app
from tests.test_import_ofx_purchase_date import _QFX
from tests.test_import_row_an_opening_counts import (
    CSV,
    HELD,
    NEW,
    OPENS,
    USD,
    _answer,
    _balance,
    _files,
    _init,
    _place,
    _typed,
    runner,
)

BANK, CARD, SAVINGS = "Assets:Bank", "Liabilities:Card", "Assets:Savings"
RULES = (
    '[[rule]]\nmatch = "CARD PAYMENT"\naccount = "Liabilities:Card"\n\n'
    '[[rule]]\nmatch = "PAYMENT RECEIVED"\naccount = "Assets:Bank"\n\n'
    '[[rule]]\nmatch = "SAVINGS"\naccount = "Assets:Savings"\n\n'
    '[[rule]]\nmatch = "CHECKING"\naccount = "Assets:Bank"\n'
)
NOTE = "opening balance may already count"


def _summed(account: str = BANK, amount: str = "4500.00 USD", day: str = "2025-12-31") -> str:
    """The entry `PRINT FROM OPEN ON` writes for an account that held money."""
    head = f"{day} S \"Opening balance for '{account}' (Summarization)\"\n"
    return f"{head}  {account}  {amount}\n  Equity:Opening-Balances\n"


def _said(answer: dict[str, Any]) -> str | None:
    notes = [note for note in answer["notes"] if NOTE in note]
    assert len(notes) <= 1
    return notes[0] if notes else None


def _named(answer: dict[str, Any]) -> dict[str, list[int]]:
    """The rows the note names, by the account whose opening balance may count them."""
    found = re.findall(r"rows? ([\d, ]+) with ([^,]+), which opens", _said(answer) or "")
    return {account: [int(row) for row in rows.split(",")] for rows, account in found}


def _rows(folder: Path, body: str, rows: list[str], account: str = CARD, **settings: Any) -> dict[str, list[int]]:
    """Every row is new, as without the note; what the note names."""
    ledger = body if body.startswith("option") else USD + OPENS + body
    others = {name: settings.pop(name) for name in list(settings) if name.endswith(("_bean", "_py"))}
    answer = _answer(*_files(folder, ledger, rows, **others), **{"csv_account": account} | settings)
    assert [(row["status"], row["reason"], row["include"]) for row in answer["rows"]] == [(NEW, None, True)] * len(rows)
    return _named(answer)


PAID = "2026-01-02,PAYMENT RECEIVED,500.00,Assets:Bank"


def _run(ledger: Path, source: Path, account: str, *more: str, as_json: bool = False) -> Any:
    command = ["--file", str(ledger), "import", str(source), "--account", account, "--csv", CSV]
    return runner.invoke(
        app, [*(["--json"] if as_json else []), *command, "--rules", str(ledger.parent / "rules.toml"), *more]
    )


@pytest.mark.parametrize(
    ("sender", "receiver", "sent", "got", "opening", "balances"),
    [
        (BANK, CARD, "CARD PAYMENT,-500.00", "PAYMENT RECEIVED,500.00", "-500.00", ("4500.00", "-20.00")),
        (BANK, CARD, "CARD PAYMENT,-500.00", "PAYMENT RECEIVED,500.00", "-900.00", ("4500.00", "-420.00")),
        (CARD, BANK, "PAYMENT RECEIVED,500.00", "CARD PAYMENT,-500.00", "-900.00", ("4480.00", "-400.00")),
        (BANK, SAVINGS, "TO SAVINGS,-500.00", "FROM CHECKING,500.00", "0.00", ("4500.00", "480.00")),
        (SAVINGS, BANK, "TO CHECKING,-500.00", "FROM SAVINGS,500.00", "900.00", ("5480.00", "400.00")),
    ],
    ids=["card-paid-to-zero", "card", "bank-dates-it-later", "savings", "from-savings"],
)
def test_the_second_side_in_the_file_the_recipe_makes(
    tmp_path: Path,
    bea_config_dir: Path,
    sender: str,
    receiver: str,
    sent: str,
    got: str,
    opening: str,
    balances: tuple[str, str],
) -> None:
    """Followed as printed, the note leaves both accounts as the old file has them after the same download."""
    old, new = tmp_path / "main.bean", tmp_path / "2026.bean"
    other = SAVINGS if SAVINGS in (sender, receiver) else CARD
    start = _typed("2025-01-01", amount="5000.00 USD") + _typed("2025-01-01", account=other, amount=f"{opening} USD")
    old.write_text(USD + OPENS + start)
    (tmp_path / "rules.toml").write_text(RULES)
    december, january = tmp_path / "december.csv", tmp_path / "january.csv"
    december.write_text(f"Date,Description,Amount\n2025-12-30,{sent}\n")
    head, second, later = "Date,Description,Amount\n", f"2026-01-02,{got}\n", "2026-01-09,CORNER MARKET,-20.00\n"
    january.write_text(head + second + later)
    assert _run(old, december, sender, "--apply").exit_code == 0
    done = runner.invoke(app, ["--file", str(old), "query", "PRINT FROM OPEN ON 2026-01-01", "-o", str(new)])
    assert done.exit_code == 0, done.output
    new.write_text(USD + new.read_text())
    before = new.read_text()
    place = _place(new, f"Opening balance for '{sender}'")
    note = (
        f"1 row(s) are transfers that an {NOTE}: row 1 with {sender}, which opens with the sum of an older ledger "
        f"through 2025-12-31 (at {place}). Look in that ledger for the same transfer between the two accounts within a "
        "few days of the row's date. If it is there, the row books it twice: delete the row from january.csv, or its "
        "entry once it is written. If not, keep the row."
    )

    shown, seen = _run(new, january, receiver), _run(new, january, receiver, as_json=True)

    assert shown.exit_code == seen.exit_code == 0 and new.read_text() == before
    assert shown.stderr.count(note) == 1 and note not in shown.stdout
    assert "2 ready, 0 exact duplicates, 0 possible duplicates" in shown.stdout
    data = json.loads(seen.stdout)["data"]
    assert data["notes"].count(note) == 1
    assert [(row["status"], row["reason"], row["match"]) for row in data["rows"]] == [(NEW, None, None)] * 2

    # Written all the same, and the note is there to act on: its entry can go.
    applied = _run(new, january, receiver, "--apply", as_json=True)
    assert applied.exit_code == 0, applied.output
    assert json.loads(applied.stdout)["data"]["written"] == 2 and note in json.loads(applied.stdout)["data"]["notes"]
    left, deleted = re.subn(r"(?m)^2026-01-02 \* .*\n(?:  .*\n)+", "", new.read_text())
    assert deleted == 1
    new.write_text(left)
    assert (_balance(new), _balance(new, other)) == balances

    # Or its row, before.
    new.write_text(before)
    january.write_text(head + later)
    applied = _run(new, january, receiver, "--apply")
    assert applied.exit_code == 0 and NOTE not in applied.output
    assert (_balance(new), _balance(new, other)) == balances

    # The old file has the transfer to compare with, so it holds the row back and needs no note.
    january.write_text(head + second + later)
    control = _run(old, january, receiver, "--duplicates", "skip", "--apply", as_json=True)
    data = json.loads(control.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == [HELD, NEW] and _said({"notes": data.get("notes", [])}) is None
    assert (_balance(old), _balance(old, other)) == balances


def test_the_days_the_two_sides_are_paired_within(tmp_path: Path) -> None:
    """Three days after the balance is as far as the old file would pair them; an older row it counts for sure."""
    days = ["2025-12-05", "2025-12-31", "2026-01-01", "2026-01-03", "2026-01-04", "2026-01-07"]
    assert importing._COUNTERPART_DAYS == 3

    assert _rows(tmp_path, _summed(), [f"{day},PAID,500.00,Assets:Bank" for day in days]) == {BANK: [1, 2, 3, 4]}


def test_one_note_names_every_row_and_account(tmp_path: Path) -> None:
    rows = [PAID, "2026-01-02,CAFE,-5.00,Expenses:Food", "2026-01-03,FROM SAVINGS,40.00,Assets:Savings"]
    rows.append("2026-01-03,PAYMENT RECEIVED,75.00,Assets:Bank")
    path, source = _files(tmp_path, USD + OPENS + _summed() + _summed(SAVINGS, "10.00 USD"), rows)

    answer = _answer(path, source, csv_account=CARD)

    assert _named(answer) == {BANK: [1, 4], SAVINGS: [3]}
    bank, savings = (_place(path, f"'{account}'") for account in (BANK, SAVINGS))
    summed = "which opens with the sum of an older ledger through 2025-12-31"
    assert f"3 row(s) are transfers that an {NOTE}: rows 1, 4 with {BANK}, {summed} (at {bank}); " in str(_said(answer))
    assert f"; row 3 with {SAVINGS}, {summed} (at {savings}). Look in that ledger" in str(_said(answer))


@pytest.mark.parametrize(
    ("body", "row"),
    [
        (_summed(), "2026-01-02,CAFE,-5.00,Expenses:Food"),
        (_summed(), "2026-01-02,PAYMENT RECEIVED,500.00,"),
        ("", PAID),
        (_summed(SAVINGS), PAID),
        (_summed(day="2025-06-30"), PAID),
        (_typed("2025-12-31"), PAID),
        (_typed("2025-12-31") + "2026-01-01 balance Assets:Bank  1000.00 USD\n", PAID),
        ('2025-06-01 * "Rent"\n  Assets:Bank  4500.00 USD\n  Income:Rent\n' + _summed(), PAID),
        ('2025-12-31 S "Move"\n  Assets:Bank  5.00 USD\n  Assets:Savings\n', PAID),
        (_typed("2025-12-31") + _summed(amount="1000.00 USD"), PAID),
        ("2025-01-01 open Equity:Draws\n" + _summed("Equity:Draws"), "2026-01-02,PAID BY OWNER,500.00,Equity:Draws"),
    ],
    ids=[
        "an-expense",
        "no-rule-matched",
        "no-opening",
        "the-other-account-stood-at-zero",
        "an-opening-of-another-day",
        "typed",
        "typed-and-asserted",
        "the-old-year-beside-it",
        "a-transfer-flagged-S",
        "the-old-years-opening-beside-it",
        "equity",
    ],
)
def test_where_nothing_is_known_nothing_is_said(tmp_path: Path, body: str, row: str) -> None:
    assert _rows(tmp_path, body, [row]) == {}


@pytest.mark.parametrize(("preset", "account"), [(None, "Assets:Checking"), ("personal@1", BANK)])
def test_an_opening_init_wrote_says_nothing(tmp_path: Path, preset: str | None, account: str) -> None:
    """It holds what each bank said that day, and a payment under way is in one of the two at most."""
    ledger, settings = _init(tmp_path / "books", preset)
    ledger.write_text(ledger.read_text() + "2025-01-01 open Liabilities:Visa\n")
    source = _files(tmp_path / "rows", USD, [f"2026-01-02,PAYMENT RECEIVED,500.00,{account}"])[1]

    settings |= {"csv_account": "Liabilities:Visa", "csv_mapping": f"{CSV},category=Account"}
    answer = _answer(ledger, source, **settings)

    assert [row["status"] for row in answer["rows"]] == [NEW] and _said(answer) is None


@pytest.mark.parametrize(
    ("opened", "expected"),
    [
        ("2025-12-31 open Assets:Broker\n", {BANK: [1]}),
        ("2026-01-01 open Assets:Broker\n", {}),
        ('plugin "beancount.plugins.auto_accounts"\n', {}),
    ],
    ids=["by-then", "since", "by-this-import"],
)
def test_an_account_opened_in_the_new_year_was_in_no_old_transfer(
    tmp_path: Path, opened: str, expected: dict[str, list[int]]
) -> None:
    assert _rows(tmp_path, opened + _summed(), ["2026-01-02,DEPOSIT,500.00,Assets:Bank"], "Assets:Broker") == expected


def test_another_currency_and_renamed_roots(tmp_path: Path) -> None:
    """The sum counts what the account held in every currency, also one that stood at nothing."""
    ledger = 'option "name_assets" "Vermögen"\noption "name_liabilities" "Schulden"\n'
    ledger += 'option "operating_currency" "EUR"\n'
    ledger += (USD + OPENS + _summed()).replace("Assets:", "Vermögen:").replace("Liabilities:", "Schulden:")
    row = "2026-01-02,PAYMENT RECEIVED,500.00,Vermögen:Bank"

    named = _rows(tmp_path, ledger, [row], "Schulden:Card", csv_mapping=f"{CSV},category=Account,currency=EUR")

    assert named == {"Vermögen:Bank": [1]}


@pytest.mark.parametrize("choice", ["review", "skip", "include"])
def test_rows_that_are_not_new_are_answered_as_before(tmp_path: Path, choice: str) -> None:
    """A row its own opening counts keeps its reason (w1/738), and so do a repeat, a blocked row and a paired one."""
    body = _summed() + _summed(CARD, "-500.00 USD") + "2026-01-02 close Assets:Savings\n" + _summed(SAVINGS, "1.00 USD")
    body += '2026-01-01 * "CARD PAYMENT"\n  Assets:Bank  -75.00 USD\n  Liabilities:Card\n'
    rows = ["2025-12-30,PAYMENT RECEIVED,20.00,Assets:Bank", "2026-01-02,PAYMENT RECEIVED,75.00,Assets:Bank"]
    rows += ["2026-01-03,FROM SAVINGS,30.00,Assets:Savings", PAID]

    answer = _answer(*_files(tmp_path, USD + OPENS + body, rows), csv_account=CARD, duplicates=choice)

    assert [row["status"] for row in answer["rows"]] == [HELD, HELD, "blocked", NEW]
    assert answer["rows"][0]["reason"].startswith("The opening balance of Liabilities:Card dated 2025-12-31")
    assert answer["rows"][1]["reason"].startswith("A transfer from Assets:Bank dated 1 day earlier already posts")
    assert _named(answer) == {BANK: [4]}


IMPORTER = """from beancount.parser import parser


class Broker:
    name = "broker"

    def identify(self, filepath):
        return True

    def account(self, filepath):
        return "Assets:Broker"

    def extract(self, filepath, existing):
        return parser.parse_file(filepath)[0]


CONFIG = [Broker()]
"""
SENT = """2026-01-02 * "Shares bought"
  Assets:Broker:Cash  -50.00 USD
  Assets:Fund  5 HOOL {10.00 USD}

2026-01-02 * "Kept in the account"
  Assets:Broker:Cash  -50.00 USD
  Assets:Broker:Sweep  50.00 USD

2026-01-02 * "Deposit less a fee"
  Assets:Broker:Cash  498.00 USD
  Expenses:Food  2.00 USD
  Assets:Bank  -300.00 USD
  Assets:Bank  -100.00 USD
  Assets:Savings  -100.00 USD

2026-01-02 * "Shares moved in"
  Assets:Broker:HOOL  5 HOOL {10.00 USD, 2025-03-01}
  Assets:Fund  -5 HOOL {10.00 USD, 2025-03-01}
"""


def test_a_python_importers_rows(tmp_path: Path) -> None:
    """Money and shares moved in may be under way; what they bought is not, nor is the account's own other side."""
    accounts = ("Broker:Cash", "Broker:Sweep", "Broker:HOOL", "Fund")
    body = "".join(f"2025-01-01 open Assets:{name}\n" for name in accounts) + _summed()
    body += _summed("Assets:Fund", "9 HOOL {10.00 USD, 2025-03-01}")
    body += _summed("Assets:Broker:Sweep", "1.00 USD") + _summed(SAVINGS, "100.00 USD")
    ledger, source = _files(tmp_path, USD + OPENS + body, [], config_py=IMPORTER)
    source.write_text(SENT)

    answer = _answer(ledger, source, config=tmp_path / "config.py")

    assert [row["status"] for row in answer["rows"]] == [NEW] * 4 and answer["validation_errors"] == []
    assert _named(answer) == {BANK: [3], SAVINGS: [3], "Assets:Fund": [4]}
    assert str(_said(answer)).startswith("2 row(s) are transfers")


def test_an_ofx_payment_received_in_january(
    tmp_path: Path, bea_config_dir: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    ledger, _ = _files(tmp_path, USD + OPENS + _summed(), [])
    rules, source = tmp_path / "rules.toml", tmp_path / "card.qfx"
    rules.write_text(RULES)
    line = "<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>{}<TRNAMT>{}<FITID>{}<NAME>{}</STMTTRN>\n"
    paid = line.format("20260102", "500.00", "F1", "PAYMENT RECEIVED")
    later = line.format("20260109", "-20.00", "F2", "CORNER MARKET")
    source.write_text(_QFX.format(rows=paid + later))
    command = ["--json", "--file", str(ledger), "import", str(source), "--ofx", "--account", CARD]
    command += ["--rules", str(rules)]

    result = runner.invoke(app, command)

    assert result.exit_code == 0, result.output
    data = json.loads(result.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == [NEW, NEW] and _named(data) == {BANK: [1]}

    # Followed as printed: the row deleted from the file, and the rest imported.
    source.write_text(_QFX.format(rows=later))
    result = runner.invoke(app, [*command, "--apply"])
    assert result.exit_code == 0 and json.loads(result.stdout)["data"]["written"] == 1
    assert (_balance(ledger), _balance(ledger, CARD)) == ("4500.00", "-20.00")

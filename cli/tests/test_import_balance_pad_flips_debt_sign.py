"""`bea import` does not let a pad turn a debt into an asset without a word (w1/720).

The follow-up to w1/713: `add balance` refuses a statement's positive figure
that is the account's own balance with its sign dropped, also when a pad would
make it hold. An importer's `balance` row went through the batch validation,
which the pad passes: 520.00 owed was written as `520.00 USD`, padded by
1,040.00 and counted toward net worth, exit 0. The preview showed such a row as
a date alone.
"""

from __future__ import annotations

import json
import re
import shlex
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.commands.import_ import _row_text
from cli.main import app
from tests.test_add_balance_pad_flips_debt_sign import LOSS, _padded

runner = CliRunner()

IMPORTER = """from pathlib import Path
from beancount.core import data
from beancount.parser import parser

class Rows:
    \"\"\"A statement written as Beancount text, its rows returned in the order of the file.\"\"\"

    name = "rows"

    def identify(self, path):
        return str(path).endswith(".bank")

    def account(self, path):
        return Path(str(path)).read_text().split("\\n")[0].removeprefix("; ")

    def extract(self, path, existing=None):
        entries, errors, options = parser.parse_string(Path(str(path)).read_text())
        errors = [error for error in errors if "Invalid account name" not in error.message]
        assert not errors, errors
        rows = sorted(entries, key=lambda entry: entry.meta["lineno"])
        return [row._replace(meta=data.new_metadata(str(path), row.meta["lineno"])) for row in rows]

CONFIG = [Rows()]
"""
OPENS = """option "operating_currency" "USD"
2025-01-01 open Liabilities:Card
2025-01-01 open Liabilities:Card:Travel
2025-01-01 open Liabilities:Loan
2025-01-01 open Assets:Bank
2025-01-01 open Expenses:Food
2025-01-01 open Income:Salary
2025-01-01 open Equity:Opening
2025-01-01 open Equity:Draw
"""


def _booked(account: str, amount: str, date: str = "2025-12-31") -> str:
    return f'{date} * "Shop" "Item"\n  {account}  {amount}\n  Equity:Opening\n'


def _balance(amount: str, date: str = "2026-02-01", account: str = "Liabilities:Card") -> str:
    return f"{date} balance {account} {amount}\n"


# The card owes 500.00 USD, and 520.00 with the statement's own purchase.
CARD = OPENS + _booked("Liabilities:Card", "-500.00 USD")
GROCER = '2026-01-02 * "GROCER"\n  Liabilities:Card  -20.00 USD\n  Expenses:Food  20.00 USD\n'
SAME_DAY = GROCER.replace("2026-01-02", "2026-02-01")
PAD = "2026-01-31 pad Liabilities:Card Equity:Opening\n"
IN_CREDIT = OPENS + _booked("Liabilities:Card", "500.00 USD")
SALARY = OPENS + _booked("Income:Salary", "-500.00 USD")
RENAMED = 'option "name_liabilities" "Debts"\n' + CARD.replace("Liabilities:", "Debts:")
EUROS = _booked("Liabilities:Card", "-30.00 EUR")
RAW = 'option "plugin_processing_mode" "raw"\n'
# A pad already in the ledger is an `Unused Pad` until a balance uses it, so the import needs the flag.
WAITING = ("--allow-errors",)
UNUSED = (
    "the books already hold that balance, so the pad has nothing left to fill, and Beancount reports an unused pad "
    "as an error"
)


def _import(
    tmp_path: Path, ledger: str, rows: str, *flags: str, account: str = "Liabilities:Card", json_output: bool = True
) -> Any:
    """`bea import` of `rows`, a statement for `account`, into a fresh `ledger`."""
    (tmp_path / "main.bean").write_text(ledger)
    (tmp_path / "s.bank").write_text(f"; {account}\n{rows}")
    (tmp_path / "rows.py").write_text(IMPORTER)
    command = ["--no-input", "--file", str(tmp_path / "main.bean"), "import", str(tmp_path / "s.bank")]
    command += ["--config", str(tmp_path / "rows.py"), *flags]
    return runner.invoke(app, ["--json", *command] if json_output else command)


def _run(tmp_path: Path, *command: str) -> Any:
    return runner.invoke(app, ["--no-input", "--file", str(tmp_path / "main.bean"), *command])


def _net_worth(tmp_path: Path) -> dict[str, str]:
    """The ledger passes `bea check`; its net worth in `report overview`."""
    assert _run(tmp_path, "check").exit_code == 0
    overview = runner.invoke(app, ["--json", "--file", str(tmp_path / "main.bean"), "report", "overview"])
    worth: dict[str, str] = json.loads(overview.stdout)["data"]["totals"]["net_worth"]
    return worth


@pytest.mark.parametrize(
    ("ledger", "rows", "flags", "account", "refused"),
    [
        (CARD, GROCER + PAD + _balance("520.00 USD"), (), "Liabilities:Card", ("-520.00 USD", "1040.00 USD", 3, 2)),
        (CARD, _balance("520.00 USD") + PAD + GROCER, (), "Liabilities:Card", ("-520.00 USD", "1040.00 USD", 1, 2)),
        (CARD + PAD, GROCER + _balance("520.00 USD"), WAITING, "Liabilities:Card",
         ("-520.00 USD", "1040.00 USD", 2, None)),
        (CARD, PAD + _balance("500.00 ~ 1.00 USD"), (), "Liabilities:Card",
         ("-500.00 ~ 1.00 USD", "1000.00 USD", 2, 1)),
        (OPENS + _booked("Liabilities:Card:Travel", "-500.00 USD"), PAD + _balance("500.00 USD"), (),
         "Liabilities:Card", ("-500.00 USD", "1000.00 USD", 2, 1)),
        (IN_CREDIT + EUROS, PAD + _balance("30.00 EUR"), (), "Liabilities:Card", ("-30.00 EUR", "60.00 EUR", 2, 1)),
        (SALARY, PAD.replace("Liabilities:Card", "Income:Salary") + _balance("500.00 USD", account="Income:Salary"),
         (), "Income:Salary", ("-500.00 USD", "1000.00 USD", 2, 1)),
        (RENAMED, (PAD + _balance("500.00 USD")).replace("Liabilities:", "Debts:"), (), "Debts:Card",
         ("-500.00 USD", "1000.00 USD", 2, 1)),
        # Opened by the statement itself, and a leg whose amount Beancount fills in.
        (OPENS.replace("2025-01-01 open Liabilities:Card\n", ""),
         "2025-12-01 open Liabilities:Card\n" + GROCER.replace("  20.00 USD", "") + PAD + _balance("20.00 USD"), (),
         "Liabilities:Card", ("-20.00 USD", "40.00 USD", 4, 3)),
    ],
    ids=[
        "pad-in-the-batch", "newest-first", "waiting-pad", "tolerance", "subaccount", "second-currency", "income",
        "renamed-liabilities", "opened-by-the-statement",
    ],
)  # fmt: skip
def test_a_figure_with_its_sign_dropped_is_refused(
    tmp_path: Path,
    bea_config_dir: Path,
    ledger: str,
    rows: str,
    flags: tuple[str, ...],
    account: str,
    refused: tuple[str, str, int, int | None],
) -> None:
    owed, inserted, number, pad_row = refused
    currency, asserted = owed.split()[-1], owed.removeprefix("-")
    held = f"{owed.split()[0]} {currency}"

    preview = _import(tmp_path, ledger, rows, *flags, account=account)
    applied = _import(tmp_path, ledger, rows, *flags, "--apply", account=account)

    assert preview.exit_code == 0, preview.output
    data = json.loads(preview.stdout)["data"]
    row = data["rows"][number - 1]
    assert (row["status"], row["include"]) == ("invalid", False)
    assert row["reason"].startswith(
        f"{account} holds {held}: {account.split(':')[0]} balances are negative in Beancount, so a statement's "
        f"{held.split()[0].removeprefix('-')} owed is {held}. Did you mean {held}? "
    )
    where = f"in row {pad_row}" if pad_row else f"at {tmp_path / 'main.bean'}:{ledger.count(chr(10))}"
    assert (
        f"The pad {where} (2026-01-31 from Equity:Opening) would insert {inserted} to reach {asserted}. "
        in row["reason"]
    )
    if pad_row is None:
        assert f"Have the importer return {owed}, and delete that pad before importing: {UNUSED}." in row["reason"]
    else:
        assert f"Have the importer return {owed} and leave out that pad: {UNUSED}." in row["reason"]
        pad = data["rows"][pad_row - 1]
        assert (pad["status"], pad["include"]) == ("invalid", False)
        assert pad["reason"] == (
            f"This pad has nothing to fill without the balance in row {number}, which is refused, and Beancount "
            "reports an unused pad as an error."
        )
    invalid = [found for found in data["rows"] if found["status"] == "invalid"]
    assert data["validation_errors"] == [f"Row {found['row']}: {found['reason']}" for found in invalid]
    assert (data["invalid"], data["ready"]) == (len(invalid), len(data["rows"]) - len(invalid))
    assert not any("negative in Beancount" in warning for warning in data["validation_warnings"])

    assert applied.exit_code == 1, applied.output
    error = json.loads(applied.stderr)["error"]
    assert error["message"] == "Import would leave the ledger invalid; nothing was written."
    assert error["details"] == data["validation_errors"]
    assert error["result"]["written"] == 0
    assert (tmp_path / "main.bean").read_text() == ledger


def test_a_figure_the_assertion_days_own_rows_reach_names_the_following_day(
    tmp_path: Path, bea_config_dir: Path
) -> None:
    """Beancount checks a balance at the start of its day, so a closing balance belongs on the next one."""
    result = _import(tmp_path, CARD, PAD + _balance("520.00 USD") + SAME_DAY, "--apply")

    assert result.exit_code == 1, result.output
    pad, reason = json.loads(result.stderr)["error"]["details"]
    assert pad.startswith("Row 1: This pad has nothing to fill without the balance in row 2")
    assert reason.startswith(
        "Row 2: Liabilities:Card holds -500.00 USD at the start of 2026-02-01 and -520.00 USD at its end: Liabilities "
        "balances are negative in Beancount, so a statement's 520.00 USD is -520.00 USD, which that day's own "
        "postings reach. Balance assertions run at the start of the day, before that day's transactions. The pad in "
        "row 1 (2026-01-31 from Equity:Opening) would insert 1020.00 USD to reach 520.00 USD. Have the importer "
        f"return -520.00 USD dated 2026-02-02 (the following day) and leave out that pad: {UNUSED}."
    )
    assert (tmp_path / "main.bean").read_text() == CARD

    fixed = _import(tmp_path, CARD, _balance("-520.00 USD", "2026-02-02") + SAME_DAY, "--apply")
    assert fixed.exit_code == 0, fixed.output
    assert _net_worth(tmp_path) == {"USD": "-520.00"}


@pytest.mark.parametrize("waiting", [False, True], ids=["pad-in-the-batch", "waiting-pad"])
def test_each_way_out_that_the_refusal_names_works(tmp_path: Path, bea_config_dir: Path, waiting: bool) -> None:
    ledger, pad, flags = (CARD + PAD, "", WAITING) if waiting else (CARD, PAD, ())
    refused = _import(tmp_path, ledger, GROCER + pad + _balance("520.00 USD"), *flags, "--apply")
    command = re.search(r" and run bea (.* --force)\.$", json.loads(refused.stderr)["error"]["details"][-1])
    assert command is not None

    signed = _import(tmp_path, CARD, GROCER + _balance("-520.00 USD"), "--apply")
    assert signed.exit_code == 0, signed.output
    assert _net_worth(tmp_path) == {"USD": "-520.00"}

    # A figure that is right all the same: the rest is imported, then the balance is forced.
    rest = _import(tmp_path, ledger, GROCER, *flags, "--apply")
    assert rest.exit_code == 0, rest.output
    argv = shlex.split(command.group(1))
    forced = runner.invoke(app, argv if argv[0] == "--file" else ["--file", str(tmp_path / "main.bean"), *argv])
    assert forced.exit_code == 0, forced.output
    assert _net_worth(tmp_path) == {"USD": "520.00"}


@pytest.mark.parametrize(
    ("ledger", "rows", "flags", "account", "warning"),
    [
        (CARD, GROCER + PAD + _balance("600.00 USD"), (), "Liabilities:Card", _padded("600.00 USD")),
        (CARD, GROCER + PAD + _balance("520.01 USD"), (), "Liabilities:Card", _padded("520.01 USD")),
        (CARD + PAD, GROCER + _balance("600.00 USD"), WAITING, "Liabilities:Card", _padded("600.00 USD")),
        # Only rows dated before the assertion count: the books hold -500.00 there.
        (CARD, GROCER.replace("2026-01-02", "2026-02-03") + PAD + _balance("520.00 USD"), (), "Liabilities:Card",
         _padded("520.00 USD")),
        (OPENS, PAD + _balance("520.00 USD"), (), "Liabilities:Card", _padded("520.00 USD")),
        (SALARY, PAD.replace("Liabilities:Card", "Income:Salary") + _balance("600.00 USD", account="Income:Salary"),
         (), "Income:Salary", _padded("600.00 USD", "Income:Salary", LOSS)),
    ],
    ids=["another-figure", "off-by-a-cent", "waiting-pad", "purchase-after-it", "nothing-held", "income"],
)  # fmt: skip
def test_any_other_change_of_side_is_written_with_a_warning(
    tmp_path: Path,
    bea_config_dir: Path,
    ledger: str,
    rows: str,
    flags: tuple[str, ...],
    account: str,
    warning: str,
) -> None:
    # Nothing is written by a preview, so the account "is" padded there and in the import that follows it.
    warning = warning.replace(" was padded to ", " is padded to ")

    preview = _import(tmp_path, ledger, rows, *flags, account=account)
    applied = _import(tmp_path, ledger, rows, *flags, "--apply", account=account)

    for result in (preview, applied):
        assert result.exit_code == 0, result.output
        data = json.loads(result.stdout)["data"]
        (row,) = [found for found in data["rows"] if " balance " in found["entry"]]
        assert (row["status"], row["include"], row["reason"]) == ("new", True, warning)
        assert [line for line in data["validation_warnings"] if "negative" in line] == [f"Row {row['row']}: {warning}"]
        assert all(found["reason"] is None for found in data["rows"] if found is not row)
    assert data["written"] == len(data["rows"])
    assert _run(tmp_path, "check").exit_code == 0

    text = _import(tmp_path, ledger, rows, *flags, account=account, json_output=False)
    assert f"Row {row['row']}: {warning}" in " ".join(text.output.split())


@pytest.mark.parametrize(
    ("ledger", "rows", "account"),
    [
        (CARD, GROCER + PAD + _balance("-540.00 USD"), "Liabilities:Card"),
        (CARD, GROCER + _balance("-520.00 USD"), "Liabilities:Card"),
        (CARD, PAD + _balance("-530.00 USD") + SAME_DAY, "Liabilities:Card"),
        (CARD, GROCER + PAD + _balance("0.00 USD"), "Liabilities:Card"),
        (IN_CREDIT, GROCER + PAD + _balance("470.00 USD"), "Liabilities:Card"),
        (IN_CREDIT, PAD + _balance("-500.00 USD"), "Liabilities:Card"),
        *(
            (
                OPENS + _booked(account, "-500.00 USD"),
                PAD.replace("Liabilities:Card", account) + _balance("500.00 USD", account=account),
                account,
            )
            for account in ("Assets:Bank", "Expenses:Food", "Equity:Draw")
        ),
        # A pad that fills another account's balance says nothing about this one.
        (
            CARD,
            PAD.replace("Card", "Loan") + _balance("-5.00 USD", account="Liabilities:Loan") + _balance("-500.00 USD"),
            "Liabilities:Card",
        ),
        # Where raw mode processes no pad, nothing is padded: its own warning names the balance the card keeps.
        (RAW + CARD, GROCER + PAD + _balance("520.00 USD"), "Liabilities:Card"),
    ],
    ids=[
        "right-sign", "no-pad", "right-sign-own-day", "zero", "in-credit", "in-credit-negated", "assets", "expenses",
        "equity", "pad-on-another-account", "raw-mode",
    ],
)  # fmt: skip
def test_nothing_new_is_said_where_no_debt_changes_side(
    tmp_path: Path, bea_config_dir: Path, ledger: str, rows: str, account: str
) -> None:
    result = _import(tmp_path, ledger, rows, "--apply", account=account)

    assert result.exit_code == 0, result.output
    data = json.loads(result.stdout)["data"]
    assert all(row["reason"] is None for row in data["rows"])
    assert "negative in Beancount" not in result.output


def test_a_figure_within_tolerance_is_not_said_to_be_padded(tmp_path: Path, bea_config_dir: Path) -> None:
    """The books meet the assertion as they are, so the waiting pad inserts nothing."""
    result = _import(tmp_path, CARD + PAD, _balance("100.00 ~ 1000.00 USD"), *WAITING, "--apply")

    assert result.exit_code == 0, result.output
    assert json.loads(result.stdout)["data"]["rows"][0]["reason"] is None
    assert "negative in Beancount" not in result.output


def test_a_balance_already_recorded_is_skipped_without_a_word(tmp_path: Path, bea_config_dir: Path) -> None:
    rows = GROCER + PAD + _balance("600.00 USD")
    _import(tmp_path, CARD, rows, "--apply")
    written = (tmp_path / "main.bean").read_text()

    again = _import(tmp_path, written, rows, "--apply")

    assert again.exit_code == 0, again.output
    data = json.loads(again.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == ["duplicate"] * 3
    assert data["validation_warnings"] == []
    assert (tmp_path / "main.bean").read_text() == written


def test_two_statements_under_one_pad_are_both_told_the_sign(tmp_path: Path, bea_config_dir: Path) -> None:
    """The pad fills the first alone. The second is judged by the books, not by what the pad inserted."""
    march = _booked("Liabilities:Card", "-30.00 USD", "2026-02-10") + _balance("550.00 USD", "2026-03-01")

    result = _import(tmp_path, CARD, GROCER + PAD + _balance("520.00 USD") + march, "--apply")

    assert result.exit_code == 1, result.output
    pad, first, second = json.loads(result.stderr)["error"]["details"]
    assert pad.startswith("Row 2: This pad has nothing to fill without the balance in row 3")
    assert first.startswith("Row 3: Liabilities:Card holds -520.00 USD")
    assert second.startswith("Row 5: ") and "Did you mean -550.00 USD?" in second


def test_a_pad_another_currency_still_needs_stays(tmp_path: Path, bea_config_dir: Path) -> None:
    """Only the USD figure has its sign dropped. The pad fills the EUR balance as well, so it is not refused."""
    opens = OPENS.replace("2025-01-01 open Liabilities:Card\n", "")
    rows = "2025-12-01 open Liabilities:Card\n" + GROCER + PAD + _balance("20.00 USD") + _balance("-5.00 EUR")

    result = _import(tmp_path, opens, rows)

    data = json.loads(result.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == ["new", "new", "new", "invalid", "new"]
    reason = data["rows"][3]["reason"]
    assert "Have the importer return -20.00 USD. If Liabilities:Card really holds 20.00 USD, leave this row" in reason
    assert "--pad-from" not in reason
    fixed = _import(tmp_path, opens, rows.replace(" 20.00 USD\n2026-02-01", " -20.00 USD\n2026-02-01"), "--apply")
    assert fixed.exit_code == 0, fixed.output
    assert _run(tmp_path, "check").exit_code == 0


def test_an_earlier_pad_of_the_batch_counts_as_the_balance_it_leaves(tmp_path: Path, bea_config_dir: Path) -> None:
    """The first statement is right and moves the books to -540.00, which the second prints without its sign."""
    second = "2026-02-15 pad Liabilities:Card Equity:Opening\n" + _balance("540.00 USD", "2026-03-01")

    result = _import(tmp_path, CARD, PAD + _balance("-540.00 USD") + second)

    rows = json.loads(result.stdout)["data"]["rows"]
    assert [row["status"] for row in rows] == ["new", "new", "invalid", "invalid"]
    assert rows[3]["reason"].startswith("Liabilities:Card holds -540.00 USD")
    assert "The pad in row 3 (2026-02-15 from Equity:Opening) would insert 1080.00 USD" in rows[3]["reason"]


def test_the_table_says_what_a_balance_and_a_pad_row_is(tmp_path: Path, bea_config_dir: Path) -> None:
    result = _import(tmp_path, CARD, GROCER + PAD + _balance("520.00 USD"), json_output=False)

    assert result.exit_code == 0, result.output
    table = [
        re.split(r" {2,}", line.strip()) for line in result.output.splitlines() if re.match(r"\d +\w+ +2026", line)
    ]
    assert table == [
        ["1", "new", "2026-01-02", "GROCER", "-20.00 USD", "hash"],
        ["2", "invalid", "2026-01-31", "pad Liabilities:Card Equity:Opening"],
        ["3", "invalid", "2026-02-01", "balance Liabilities:Card 520.00 USD"],
    ]
    said = " ".join(result.output.split())
    assert "Row 3: Liabilities:Card holds -520.00 USD" in said
    assert "The import would leave the ledger invalid; fix the errors above before --apply." in said


@pytest.mark.parametrize(
    ("entry", "text"),
    [
        ('2026-01-02 * "Cafe" "Latte"\n  Assets:Bank  -4.00 USD\n', "Cafe / Latte"),
        ('2026-01-02 P "Cafe" "Latte"\n', "Cafe / Latte"),
        ('2026-01-02 txn "Cafe" "Latte"\n', "Cafe / Latte"),
        ("2026-01-02 open Assets:New USD\n", "open Assets:New USD"),
        ('2026-01-02 note Assets:Bank "Called them"\n  by: "me"\n', 'note Assets:Bank "Called them"'),
    ],
)
def test_the_text_of_a_row(entry: str, text: str) -> None:
    """A transaction keeps its payee and narration; any other directive is named as the ledger writes it."""
    assert _row_text({"entry": entry, "payee": "Cafe", "narration": "Latte"}) == text

"""`add balance` says so when a pad would turn a debt into an asset (w1/713).

A statement prints the amount owed as positive, and Beancount holds it
negative. The sign was caught when the figure was exactly the balance negated
(w5/611) or the account held nothing (w5/827). People reach for `--pad-from`
because the statement and the books differ, and there 500.00 owed, asserted at
`520.00 USD`, was padded by 1,020.00 USD and counted toward net worth with
exit 0 and no word. A pad already in the ledger did the same to a plain
assertion, even at the exact negation.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

OPENS = """option "operating_currency" "USD"
2025-01-01 open Liabilities:Card USD, EUR
2025-01-01 open Assets:Cash
2025-01-01 open Expenses:Food
2025-01-01 open Income:Salary
2025-01-01 open Equity:OpeningBalances
2025-01-01 open Equity:Drawings
"""
# The card owes 500.00 USD.
CARD = OPENS + '2025-01-10 * "Food"\n  Expenses:Food  500.00 USD\n  Liabilities:Card\n'
# And 520.00 USD by the end of the assertion's own day.
SAME_DAY = CARD + '2025-02-01 * "Shop" "Snack"\n  Expenses:Food  20.00 USD\n  Liabilities:Card\n'
PAD = "2025-01-31 pad Liabilities:Card Equity:OpeningBalances\n"
IN_CREDIT = OPENS + '2025-01-10 * "Overpaid"\n  Liabilities:Card  500.00 USD\n  Assets:Cash\n'
SALARY = OPENS + '2025-01-10 * "Pay"\n  Assets:Cash  500.00 USD\n  Income:Salary\n'
PARENT = (
    CARD.replace("Liabilities:Card USD, EUR", "Liabilities:Cards")
    .replace("2025-01-01 open Assets", "2025-01-01 open Liabilities:Cards:A USD\n2025-01-01 open Assets")
    .replace("  Liabilities:Card\n", "  Liabilities:Cards:A\n")
)
BONUS = SALARY + '2025-02-01 * "Bonus"\n  Assets:Cash  20.00 USD\n  Income:Salary\n'
SHOPPING = PARENT + '2025-02-01 * "Shop"\n  Expenses:Food  20.00 USD\n  Liabilities:Cards:A\n'
RENAMED = 'option "name_liabilities" "Debts"\noption "name_income" "Earnings"\n' + (
    CARD + SALARY[len(OPENS) :]
).replace("Liabilities:", "Debts:").replace("Income:", "Earnings:")
# 500.00 USD owed, and 80.00 EUR in credit.
TWO_CURRENCIES = CARD + '2025-01-11 * "Refund"\n  Liabilities:Card  80.00 EUR\n  Expenses:Food\n'
PAD_FROM = ("--pad-from", "Equity:OpeningBalances")
LOSS = "counts against net profit"
START_OF_DAY = (
    "Balance assertions run at the start of the day, before that day's transactions. For a statement closing "
    "balance, use the following day's date. Review missing or duplicate transactions and record known fees as "
    "transactions before adjusting."
)


def _owed(amount: str, root: str = "Liabilities") -> str:
    return f"{root} balances are negative in Beancount, so an amount owed of {amount} is asserted as -{amount}"


def _padded(amount: str, account: str = "Liabilities:Card", effect: str = "counts toward net worth") -> str:
    number, currency = amount.split()[0], amount.split()[-1]
    return (
        f"{_owed(amount, account.split(':')[0])}; {account} was padded to +{number} {currency} as asserted, "
        f"which {effect}."
    )


def _ledger(tmp_path: Path, text: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    return ledger


def _add(
    ledger: Path, amount: str, *options: str, account: str = "Liabilities:Card", date: str = "2025-02-01"
) -> tuple[int, dict[str, Any]]:
    """The command under `--json`: its exit code, and its `data` or its `error`."""
    command = ["add", "balance", "--date", date, "--account", account, "--amount", amount, *options]
    result = runner.invoke(app, ["--json", "--no-input", "--file", str(ledger), *command])
    answer = json.loads(result.stdout if result.exit_code == 0 else result.stderr)
    return result.exit_code, answer["data"] if result.exit_code == 0 else answer["error"]


def _text(ledger: Path, amount: str, *options: str, account: str = "Liabilities:Card") -> tuple[int, str]:
    """The same command for a person: its exit code, and what it prints, unwrapped."""
    command = ["add", "balance", "--date", "2025-02-01", "--account", account, "--amount", amount, *options]
    result = runner.invoke(app, ["--no-input", "--file", str(ledger), *command])
    return result.exit_code, " ".join((result.stdout + result.stderr).split())


def _check(ledger: Path) -> None:
    checked = runner.invoke(app, ["--no-input", "--file", str(ledger), "check"])
    assert checked.exit_code == 0, checked.output


def _net_worth(ledger: Path) -> dict[str, str]:
    """The ledger passes `bea check`; its net worth in `report overview`."""
    _check(ledger)
    overview = runner.invoke(app, ["--json", "--no-input", "--file", str(ledger), "report", "overview"])
    worth: dict[str, str] = json.loads(overview.stdout)["data"]["totals"]["net_worth"]
    return worth


@pytest.mark.parametrize(
    ("text", "account", "amount", "options", "warning"),
    [
        (CARD, "Liabilities:Card", "520.00 USD", PAD_FROM, _padded("520.00 USD")),
        (CARD, "Liabilities:Card", "520.00 ~ 1.00 USD", PAD_FROM, _padded("520.00 ~ 1.00 USD")),
        (CARD, "Liabilities:Card", "500.00 USD", (*PAD_FROM, "--force"), _padded("500.00 USD")),
        (SAME_DAY, "Liabilities:Card", "520.00 USD", (*PAD_FROM, "--force"), _padded("520.00 USD")),
        (TWO_CURRENCIES, "Liabilities:Card", "520.00 USD", PAD_FROM, _padded("520.00 USD")),
        (PARENT, "Liabilities:Cards", "520.00 USD", PAD_FROM, _padded("520.00 USD", "Liabilities:Cards")),
        (RENAMED, "Debts:Card", "520.00 USD", PAD_FROM, _padded("520.00 USD", "Debts:Card")),
        (SALARY, "Income:Salary", "520.00 USD", PAD_FROM, _padded("520.00 USD", "Income:Salary", LOSS)),
        (RENAMED, "Earnings:Salary", "520.00 USD", PAD_FROM, _padded("520.00 USD", "Earnings:Salary", LOSS)),
        (CARD + PAD, "Liabilities:Card", "520.00 USD", (), _padded("520.00 USD")),
        (CARD + PAD, "Liabilities:Card", "500.00 USD", ("--force",), _padded("500.00 USD")),
        (OPENS + PAD, "Liabilities:Card", "520.00 USD", (), _padded("520.00 USD")),
    ],
    ids=[
        "card", "tolerance", "exact-forced", "closing-forced", "one-currency-of-two", "parent", "renamed-liabilities",
        "income", "renamed-income", "waiting-pad", "waiting-pad-exact-forced", "waiting-pad-nothing-held",
    ],
)  # fmt: skip
def test_a_pad_that_turns_a_debt_positive_says_so(
    tmp_path: Path, text: str, account: str, amount: str, options: tuple[str, ...], warning: str
) -> None:
    ledger = _ledger(tmp_path, text)
    code, data = _add(ledger, amount, *options, account=account)

    assert code == 0, data
    assert data["warnings"] == [warning]
    written = ledger.read_text()

    # The assertion is recorded: the retry answers as it did, with no second opinion on the sign.
    code, again = _add(ledger, amount, *options, account=account)
    assert (code, again["written"], again["duplicate"]) == (0, 0, True)
    assert not any("negative in Beancount" in line for line in again["warnings"])
    assert ledger.read_text() == written

    code, message = _text(_ledger(tmp_path, text), amount, *options, account=account)
    assert code == 0, message
    assert warning in message
    assert ledger.read_text() == written


def test_the_padded_debt_does_count_toward_net_worth(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, CARD)
    assert _add(ledger, "520.00 USD", *PAD_FROM)[0] == 0
    assert _net_worth(ledger) == {"USD": "520.00"}

    # As the warning says, the amount owed is asserted negative.
    ledger = _ledger(tmp_path, CARD)
    assert _add(ledger, "-520.00 USD", *PAD_FROM)[0] == 0
    assert _net_worth(ledger) == {"USD": "-520.00"}


@pytest.mark.parametrize(
    ("text", "account", "amount"),
    [
        (CARD, "Liabilities:Card", "-520.00 USD"),
        (CARD, "Liabilities:Card", "0.00 USD"),
        (IN_CREDIT, "Liabilities:Card", "520.00 USD"),
        (IN_CREDIT, "Liabilities:Card", "-300.00 USD"),
        (TWO_CURRENCIES, "Liabilities:Card", "100.00 EUR"),
        (CARD.replace("Liabilities:Card\n", "Assets:Cash\n"), "Assets:Cash", "520.00 USD"),
        (IN_CREDIT.replace("Liabilities:Card  500", "Expenses:Food  -500"), "Expenses:Food", "520.00 USD"),
        (SALARY.replace("  Income:Salary", "  Equity:Drawings"), "Equity:Drawings", "520.00 USD"),
    ],
    ids=["owed", "zero", "more-credit", "credit-to-debt", "other-currency-in-credit", "asset", "expense", "equity"],
)
def test_other_pads_say_nothing_about_the_sign(tmp_path: Path, text: str, account: str, amount: str) -> None:
    code, data = _add(_ledger(tmp_path, text), amount, *PAD_FROM, account=account)

    assert code == 0, data
    assert (data["written"], data["warnings"]) == (2, [])


def test_a_figure_the_book_meets_within_tolerance_pads_nothing_and_warns_of_nothing(tmp_path: Path) -> None:
    code, data = _add(_ledger(tmp_path, CARD), "1.00 ~ 600 USD", *PAD_FROM)

    assert code == 0, data
    assert data["written"] == 1
    assert not any("negative in Beancount" in line for line in data["warnings"])


CLOSING = (
    "Liabilities:Card holds -500.00 USD at the start of 2025-02-01 and -520.00 USD at its end: Liabilities balances "
    "are negative in Beancount, so a statement's 520.00 USD is -520.00 USD, which that day's own postings reach. "
    "Balance assertions run at the start of the day, before that day's transactions. For a statement's closing "
    "balance, use the following day's date and the negative amount: --date 2025-02-02 --amount '-520.00 USD' needs "
    "no pad. "
)


def test_a_closing_balance_typed_positive_is_told_the_sign_and_the_next_day(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, SAME_DAY)

    code, error = _add(ledger, "520.00 USD", *PAD_FROM)

    assert (code, error["category"]) == (2, "usage")
    assert error["message"] == (
        CLOSING + "Padding to 520.00 USD would insert 1020.00 USD. Pass --force to pad anyway. Nothing was written."
    )
    assert error["details"] == [f"{ledger}:11 Shop: -20.00 USD"]
    assert ledger.read_text() == SAME_DAY
    code, message = _text(ledger, "520.00 USD", *PAD_FROM)
    assert (code, CLOSING.strip() in message) == (2, True)
    assert ledger.read_text() == SAME_DAY

    # The retry it names writes, with or without the pad source left on the command.
    code, data = _add(ledger, "-520.00 USD", *PAD_FROM, date="2025-02-02")
    assert (code, data["written"], data["pad"]) == (0, 1, None)
    assert _net_worth(ledger) == {"USD": "-520.00"}


@pytest.mark.parametrize(
    ("text", "account", "amount", "said"),
    [
        (OPENS + SAME_DAY[len(CARD) :], "Liabilities:Card", "20.00 USD", "--amount '-20.00 USD' needs no pad"),
        (SAME_DAY, "Liabilities:Card", "520.00 ~ 1.00 USD", "--amount '-520.00 ~ 1.00 USD' needs no pad"),
        (BONUS, "Income:Salary", "520.00 USD", "Income balances are negative"),
        (SHOPPING, "Liabilities:Cards", "520.00 USD", "Liabilities:Cards holds -500.00 USD at the start"),
    ],
    ids=["first-day", "tolerance", "income", "parent"],
)  # fmt: skip
def test_other_closing_balances_typed_positive_are_refused_too(
    tmp_path: Path, text: str, account: str, amount: str, said: str
) -> None:
    ledger = _ledger(tmp_path, text)

    code, error = _add(ledger, amount, *PAD_FROM, account=account)

    assert code == 2, error
    assert said in error["message"]
    assert "--date 2025-02-02" in error["message"]
    assert ledger.read_text() == text


def test_equity_closing_at_the_figure_negated_is_padded_as_before(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BONUS.replace("  Income:Salary", "  Equity:Drawings"))

    code, data = _add(ledger, "520.00 USD", *PAD_FROM, account="Equity:Drawings")

    assert (code, data["warnings"]) == (0, [])


def test_the_exact_negation_is_refused_where_a_waiting_pad_would_fill_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, CARD + PAD)

    code, error = _add(ledger, "500.00 USD")

    assert (code, error["category"]) == (2, "usage")
    assert error["message"] == (
        "Liabilities:Card holds -500.00 USD: Liabilities balances are negative in Beancount, so a statement's 500.00 "
        f"owed is -500.00 USD. Did you mean -500.00 USD? The pad at {ledger}:11 (2025-01-31 from "
        "Equity:OpeningBalances) would insert 1000.00 USD to reach 500.00 USD. Pass --force to assert it anyway. "
        "Nothing was written."
    )
    assert error["details"] == [
        f"Before asserting -500.00 USD, delete the pad at {ledger}:11: the books already hold that balance, so the "
        "pad has nothing left to fill, and Beancount reports an unused pad as an error."
    ]
    code, message = _text(ledger, "500.00 USD")
    assert code == 2
    assert "Did you mean -500.00 USD?" in message
    assert "delete the pad" in message
    assert ledger.read_text() == CARD + PAD

    ledger.write_text(CARD)
    code, data = _add(ledger, "-500.00 USD")
    assert (code, data["written"], data["warnings"]) == (0, 1, [])
    assert _net_worth(ledger) == {"USD": "-500.00"}


def test_a_waiting_pad_and_a_closing_balance_typed_positive(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, SAME_DAY + PAD)

    code, error = _add(ledger, "520.00 USD")

    assert code == 2, error
    assert error["message"].startswith(CLOSING + f"The pad at {ledger}:14 ")
    posting, first = error["details"]
    assert posting == f"{ledger}:11 Shop: -20.00 USD"
    assert first.startswith(f"Before asserting -520.00 USD, delete the pad at {ledger}:14: ")
    assert ledger.read_text() == SAME_DAY + PAD


def test_a_pad_a_later_assertion_uses_is_not_to_be_deleted(tmp_path: Path) -> None:
    text = (
        CARD
        + '2025-01-11 * "Abroad"\n  Expenses:Food  10.00 EUR\n  Liabilities:Card\n'
        + PAD
        + "2025-03-01 balance Liabilities:Card  -12.00 EUR\n"
    )
    ledger = _ledger(tmp_path, text)

    code, error = _add(ledger, "500.00 USD")
    assert (code, error.get("details")) == (2, None)

    # The pad --pad-from leaves out for it takes the card positive just the same.
    code, data = _add(ledger, "520.00 USD", *PAD_FROM)
    assert (code, data["written"]) == (0, 1)
    assert "fills this assertion, inserting 1020.00 USD" in data["warnings"][0]
    assert data["warnings"][1:] == [_padded("520.00 USD")]

    ledger = _ledger(tmp_path, text)
    code, data = _add(ledger, "-500.00 USD")
    assert (code, data["warnings"]) == (0, [])
    _check(ledger)


def test_a_write_another_fault_refuses_keeps_that_refusal(tmp_path: Path) -> None:
    # --force cannot get past a staged pad beside --pad-from, so it is not offered.
    ledger = _ledger(tmp_path, SAME_DAY + PAD)

    code, error = _add(ledger, "520.00 USD", *PAD_FROM)

    assert (code, error["category"]) == (1, "validation")
    assert error["message"].startswith("The ledger has a staged pad still waiting for its balance assertion")


@pytest.mark.parametrize(
    ("text", "account", "amount", "root"),
    [
        (CARD, "Liabilities:Card", "520.00 USD", "Liabilities"),
        (CARD, "Liabilities:Card", "520.00 ~ 1.00 USD", "Liabilities"),
        (CARD, "Liabilities:Card", "100.00 EUR", "Liabilities"),
        (PARENT, "Liabilities:Cards", "520.00 USD", "Liabilities"),
        (SALARY, "Income:Salary", "520.00 USD", "Income"),
        (RENAMED, "Debts:Card", "520.00 USD", "Debts"),
    ],
    ids=["card", "tolerance", "currency-never-held", "parent", "income", "renamed"],
)
def test_the_failed_assertion_says_how_an_amount_owed_is_asserted(
    tmp_path: Path, text: str, account: str, amount: str, root: str
) -> None:
    ledger = _ledger(tmp_path, text)

    code, error = _add(ledger, amount, account=account)

    assert code == 1, error
    assert error["details"][1:] == [f"{_owed(amount, root)}.", START_OF_DAY]
    code, message = _text(ledger, amount, account=account)
    assert (code, f"{_owed(amount, root)}." in message) == (1, True)
    assert ledger.read_text() == text


@pytest.mark.parametrize(
    ("text", "account", "amount"),
    [
        (CARD, "Liabilities:Card", "-520.00 USD"),
        (CARD, "Liabilities:Card", "0.00 USD"),
        (IN_CREDIT, "Liabilities:Card", "300.00 USD"),
        (SALARY.replace("  Income:Salary", "  Equity:Drawings"), "Equity:Drawings", "520.00 USD"),
        (CARD.replace("Liabilities:Card\n", "Assets:Cash\n"), "Assets:Cash", "520.00 USD"),
    ],
    ids=["owed", "zero", "credit", "equity", "asset"],
)
def test_other_failed_assertions_read_as_before(tmp_path: Path, text: str, account: str, amount: str) -> None:
    code, error = _add(_ledger(tmp_path, text), amount, account=account)

    assert (code, error["details"][1:]) == (1, [START_OF_DAY])


@pytest.mark.parametrize(
    ("text", "account", "said"),
    [
        (IN_CREDIT, "Liabilities:Card", "it is in credit, and a credit balance is positive in Beancount"),
        (
            IN_CREDIT.replace("Liabilities:Card  500", "Equity:Drawings  500"),
            "Equity:Drawings",
            "Equity balances are normally negative in Beancount, and this one is positive",
        ),
    ],
    ids=["card", "equity"],
)
def test_a_positive_balance_asserted_negative_is_not_called_owed(
    tmp_path: Path, text: str, account: str, said: str
) -> None:
    ledger = _ledger(tmp_path, text)
    hint = f"{account} holds 500.00 USD: {said}. Did you mean 500.00 USD?"

    code, error = _add(ledger, "-500.00 USD", account=account)
    assert (code, error["details"][1:]) == (1, [hint, START_OF_DAY])

    code, error = _add(ledger, "-500.00 USD", *PAD_FROM, account=account)
    assert (code, error["message"]) == (
        2,
        f"{hint} Padding to -500.00 USD would insert -1000.00 USD. Pass --force to pad to it anyway. "
        "Nothing was written.",
    )
    assert ledger.read_text() == text


def test_raw_mode_that_checks_but_does_not_pad_names_the_sign(tmp_path: Path) -> None:
    text = 'option "plugin_processing_mode" "raw"\nplugin "beancount.ops.balance"\n' + CARD
    ledger = _ledger(tmp_path, text)

    code, error = _add(ledger, "520.00 USD", *PAD_FROM)

    assert code == 1, error
    assert error["details"][-1] == f"{_owed('520.00 USD')}."
    assert ledger.read_text() == text


def test_raw_mode_that_does_not_pad_names_only_the_sign(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, 'option "plugin_processing_mode" "raw"\n' + CARD)

    code, data = _add(ledger, "520.00 USD", *PAD_FROM)

    assert code == 0, data
    assert "inserts nothing" in data["warnings"][0]
    assert data["warnings"][1:] == [f"{_owed('520.00 USD')}."]

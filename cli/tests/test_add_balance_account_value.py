"""A statement's total asserted on an account that holds units is told to assert the units (w1/766).

A retirement statement leads with what the account is worth, and `bea balance`
prints the same figure. A balance assertion counts only the money held as cash,
so 922.50 USD on 20.500 VFIFX at 45.00 was "922.50 too little", with advice on
missing transactions. `--pad-from` then put 922.50 USD of cash beside the
shares: the account was worth 1,845.00 USD, exit 0 and `bea check` clean.
"""

from __future__ import annotations

import datetime
import json
import re
import shlex
from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding, appending
from cli.main import app
from tests.test_import_balance_pad_flips_debt_sign import UNUSED, _import, runner

ACCOUNT = "Assets:Plan"
OPENS = """option "operating_currency" "USD"
2024-01-01 open Assets:Plan
2024-01-01 open Assets:Plan:PreTax
2024-01-01 open Assets:Plan:Roth
2024-01-01 open Assets:Bank
2024-01-01 open Liabilities:Card
2024-01-01 open Income:Salary
2024-01-01 open Equity:Opening
"""
#: What a statement of 30 June gives, asserted when 1 July starts.
DAY = "2024-07-01"
PRICE = "2024-06-30 price VFIFX 45.00 USD\n"
PAD = "2024-06-30 pad Assets:Plan Equity:Opening\n"
OLDER = (
    "Balance assertions run at the start of the day, before that day's transactions. For a statement closing balance, "
    "use the following day's date. Review missing or duplicate transactions and record known fees as transactions "
    "before adjusting."
)
COUNTS = "A balance assertion in USD counts only the USD held as cash, not what those units are worth."


def _bought(*legs: str, date: str = "2024-01-10") -> str:
    return "\n".join([f'{date} * "Contribution"', *(f"  Assets:Plan{leg}" for leg in legs), "  Income:Salary"]) + "\n"


SHARES = _bought("  20.500 VFIFX {45.00 USD}")
PLAN = OPENS + SHARES + PRICE
DIVIDEND = '2024-02-01 * "Dividend"\n  Assets:Plan  12.34 USD\n  Income:Salary\n'


def _ledger(tmp_path: Path, text: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    return ledger


def _add(ledger: Path, amount: str, *, date: str = DAY, account: str = ACCOUNT, **request: Any) -> dict[str, Any]:
    return adding.answer(ledger, "balance", {"date": date, "account": account, "amount": amount, **request})


def _pad(ledger: Path, amount: str, *, date: str = DAY, **request: Any) -> dict[str, Any]:
    before = datetime.date.fromisoformat(date) - datetime.timedelta(days=1)
    padded = {"pad_from": "Equity:Opening", "pad_date": before.isoformat(), "pad_date_explicit": False}
    return _add(ledger, amount, date=date, **{**padded, **request})


def _refused(ledger: Path, amount: str, kind: type[protocol.EngineError], *, pad: bool, **more: Any) -> Any:
    before = ledger.read_text()
    with pytest.raises(protocol.EngineError) as refused:
        (_pad if pad else _add)(ledger, amount, **more)
    assert isinstance(refused.value, kind), refused.value.details
    assert ledger.read_text() == before
    return refused.value


def _commands(details: list[str]) -> list[list[str]]:
    """The arguments of each `bea add` command that `details` print."""
    return [shlex.split(found) for line in details for found in re.findall(r"\bbea (?:--file \S+ )?(add .+)", line)]


def _follow(ledger: Path, details: list[str]) -> list[str]:
    """Run each printed command as printed; what they assert or record, each written and the ledger clean."""
    done = []
    for _, kind, *options in _commands(details):
        given = dict(zip(options[::2], options[1::2], strict=True))
        amount = given["--amount"]
        if kind == "balance":
            answer = _add(ledger, amount, date=given["--date"], account=given["-a"])
            done.append(f"{given['--date']} {given['-a']} {amount}")
        else:
            number, currency = amount.split()
            price = {"date": given["--date"], "currency": given["-c"], "number": number, "amount_currency": currency}
            answer = adding.answer(ledger, "price", price)
            done.append(f"{given['--date']} price {given['-c']} {amount}")
        assert (answer["written"], answer["warnings"]) == (1, [])
    assert managed_load.load_file(ledger)[1] == []
    return done


# ── as a person meets it ───────────────────────────────────────────────────────────


def test_the_statement_total_is_answered_with_the_shares_to_assert(tmp_path: Path, bea_config_dir: Path) -> None:
    ledger = _ledger(tmp_path, PLAN)
    command = ["add", "balance", "--date", DAY, "-a", ACCOUNT, "--amount", "922.50 USD"]

    def bea(*arguments: str) -> Any:
        return runner.invoke(app, ["--no-input", "--file", str(ledger), *arguments])

    plain, padded = bea(*command), bea(*command, "--pad-from", "Equity:Opening")
    worth = f"Assets:Plan holds 20.500 VFIFX, worth 922.50 USD at the latest price, and no USD. {COUNTS}"
    assert plain.exit_code == 1
    assert worth in plain.stderr
    assert "too little" in plain.stderr
    assert "missing" not in plain.stderr
    assert padded.exit_code == 2
    assert padded.stderr.startswith(
        f"Error: {worth} Padding to 922.50 USD would insert 922.50 USD of cash, and Assets:Plan would be worth 1845.00 "
        "USD. Pass --force to pad anyway. Nothing was written.\n"
    )
    assert ledger.read_text() == PLAN

    # The command both print, run as printed.
    [first], [second] = _commands([plain.stderr]), _commands([padded.stderr])
    assert first == second == ["add", "balance", "--date", DAY, "-a", ACCOUNT, "--amount", "20.500 VFIFX"]
    written = bea(*first)
    assert (written.exit_code, written.stderr) == (0, "")
    assert bea("check").exit_code == 0
    assert "922.50 USD" in bea("balance", "Plan").stdout


def test_json_carries_the_command_in_details_and_force_pads(tmp_path: Path, bea_config_dir: Path) -> None:
    ledger = _ledger(tmp_path, PLAN)
    command = ["--json", "--no-input", "--file", str(ledger), "add", "balance", "--date", DAY, "-a", ACCOUNT]
    command += ["--amount", "922.50 USD", "--pad-from", "Equity:Opening"]
    refused = json.loads(runner.invoke(app, command).stderr)["error"]
    assert (refused["category"], refused["exit_code"]) == ("usage", 2)
    [step] = refused["details"]
    assert step.startswith("Assert the units instead: bea ")
    assert _commands([step])[0][-1] == "20.500 VFIFX"

    forced = runner.invoke(app, [*command, "--force"])
    assert forced.exit_code == 0
    data = json.loads(forced.stdout)["data"]
    assert (data["written"], data["pad"]["amount"]) == (2, {"number": "922.50", "currency": "USD"})
    [warning] = data["warnings"]
    assert warning.startswith("The pad puts 922.50 USD of cash beside 20.500 VFIFX: Assets:Plan held no USD before")


# ── the figures that are what the units are worth ──────────────────────────────────

EURO = "  10.000 IWDA {80.00 EUR}"
TWO_FUNDS = _bought("  10.000 VFIFX {40.00 USD}", "  2.0 VTI {200.00 USD}")
SPLIT = """2024-03-01 * "Split"
  Assets:Plan  -10.00 ACME {}
  Assets:Plan  13.33333333333333333333333333 ACME {30 USD}
  Equity:Opening
"""
VALUED = {
    "price": (SHARES + PRICE, "922.50 USD", "20.500 VFIFX, worth 922.50 USD at the latest price, and no USD",
              ["20.500 VFIFX"]),
    "at-cost-without-a-price": (SHARES, "922.50 USD", "20.500 VFIFX, worth 922.50 USD at cost, and no USD",
                                ["20.500 VFIFX", "price VFIFX 45.00 USD"]),
    "at-cost-beside-a-price": (SHARES + PRICE.replace("45.00", "47.00"), "922.50 USD",
                               "20.500 VFIFX, worth 922.50 USD at cost, and no USD", ["20.500 VFIFX"]),
    # The day before the assertion is the statement's, and the assertion's own day may be meant all the same.
    "the-day-before": (SHARES + PRICE + "2024-07-01 price VFIFX 46.00 USD\n", "922.50 USD",
                       "20.500 VFIFX, worth 922.50 USD at the latest price, and no USD", ["20.500 VFIFX"]),
    "the-day-itself": (SHARES + PRICE + "2024-07-01 price VFIFX 46.00 USD\n", "943.00 USD",
                       "20.500 VFIFX, worth 943.00 USD at the latest price, and no USD", ["20.500 VFIFX"]),
    "an-older-price": (SHARES + PRICE.replace("06-30", "03-31"), "922.50 USD",
                       "20.500 VFIFX, worth 922.50 USD at the latest price, and no USD", ["20.500 VFIFX"]),
    "rounded-to-the-cent": (_bought("  20.123 VFIFX {45.00 USD}") + PRICE.replace("45.00", "45.1234"), "908.02 USD",
                            "20.123 VFIFX, worth 908.02 USD at the latest price, and no USD", ["20.123 VFIFX"]),
    "cut-to-the-cent": (_bought("  20.123 VFIFX {45.00 USD}") + PRICE.replace("45.00", "45.1239"), "908.02 USD",
                        "20.123 VFIFX, worth 908.03 USD at the latest price, and no USD", ["20.123 VFIFX"]),
    "within-its-tolerance": (SHARES + PRICE, "923 ~ 1 USD",
                             "20.500 VFIFX, worth 922.50 USD at the latest price, and no USD", ["20.500 VFIFX"]),
    "two-funds": (TWO_FUNDS + PRICE, "850.00 USD",
                  "10.000 VFIFX, 2.0 VTI, worth 850.00 USD at the latest prices, or at cost where there is none, and "
                  "no USD", ["10.000 VFIFX", "2.0 VTI"]),
    "with-its-cash": (SHARES + PRICE + DIVIDEND, "934.84 USD",
                      "20.500 VFIFX, worth 922.50 USD at the latest price, which makes 934.84 USD with its cash",
                      ["20.500 VFIFX"]),
    "with-its-cash-at-cost": (SHARES + DIVIDEND, "934.84 USD",
                              "20.500 VFIFX, worth 922.50 USD at cost, which makes 934.84 USD with its cash",
                              ["20.500 VFIFX", "price VFIFX 45.00 USD"]),
    "beside-its-cash": (SHARES + PRICE + DIVIDEND, "922.50 USD",
                        "20.500 VFIFX, worth 922.50 USD at the latest price, and 12.34 USD", ["20.500 VFIFX"]),
    "with-cash-and-euros": (SHARES + PRICE + DIVIDEND + _bought("  10.00 EUR") + "2024-06-01 price EUR 1.10 USD\n",
                            "945.84 USD", "20.500 VFIFX, worth 922.50 USD at the latest price, which makes 945.84 USD "
                            "with its cash", ["20.500 VFIFX"]),
    "through-the-cost-currency": (_bought(EURO) + "2024-06-28 price IWDA 90.00 EUR\n2024-06-30 price EUR 1.10 USD\n",
                                  "990.00 USD", "10.000 IWDA, worth 990.00 USD at the latest price, and no USD",
                                  ["10.000 IWDA"]),
    "a-direct-price-first": (_bought(EURO) + "2024-06-28 price IWDA 90.00 EUR\n2024-06-30 price EUR 1.10 USD\n"
                             "2024-06-30 price IWDA 100.00 USD\n", "1000.00 USD",
                             "10.000 IWDA, worth 1000.00 USD at the latest price, and no USD", ["10.000 IWDA"]),
    "cost-converted": (_bought(EURO) + "2024-06-30 price EUR 1.10 USD\n", "880.00 USD",
                       "10.000 IWDA, worth 880.00 USD at cost, and no USD", ["10.000 IWDA"]),
    "units-without-a-cost": (_bought("  0.5 COIN") + "2024-06-30 price COIN 60000 USD\n", "30000.00 USD",
                             "0.5 COIN, worth 30000.00 USD at the latest price, and no USD", ["0.5 COIN"]),
    "a-price-the-other-way": (_bought("  0.5 COIN") + "2024-06-30 price USD 0.00002 COIN\n", "25000.00 USD",
                              "0.5 COIN, worth 25000.00 USD at the latest price, and no USD", ["0.5 COIN"]),
    "each-fund-rounded": (_bought(*(f"  1 FUND{letter} {{10.005 USD}}" for letter in "ABC")), "30.03 USD",
                          "1 FUNDA, 1 FUNDB, 1 FUNDC, worth 30.02 USD at cost, and no USD",
                          ["1 FUNDA", "1 FUNDB", "1 FUNDC"]),
    "a-ticker-that-is-a-currency-code": (
        _bought("  10 AMD {162.50 USD}"), "1625.00 USD", "10 AMD, worth 1625.00 USD at cost, and no USD",
        ["10 AMD", "price AMD 162.50 USD"]),
    "a-short-position": (_bought("  -10 ACME {5.00 USD}"), "-50.00 USD",
                         "-10 ACME, worth -50.00 USD at cost, and no USD", ["-10 ACME"]),
    "two-cost-currencies": (_bought("  5 ACME {10.00 USD}", "  5 ACME {9.00 EUR}") + "2024-06-01 price EUR 1.10 USD\n",
                            "99.50 USD", "10 ACME, worth 99.50 USD at cost, and no USD", ["10 ACME"]),
    "units-of-28-digits": (_bought("  10.00 ACME {40.00 USD}") + SPLIT + DIVIDEND, "400.00 USD",
                           "13.33 ACME, worth 400.00 USD at cost, and 12.34 USD",
                           ["13.33 ACME", "price ACME 30.00 USD"]),
}  # fmt: skip


@pytest.mark.parametrize("case", VALUED)
def test_a_figure_that_is_what_the_units_are_worth_is_refused_and_its_commands_write(tmp_path: Path, case: str) -> None:
    books, amount, held, printed = VALUED[case]
    ledger = _ledger(tmp_path, OPENS + books)
    error = _refused(ledger, amount, protocol.UsageError, pad=True)

    assert str(error).startswith(f"Assets:Plan holds {held}. {COUNTS} Padding to {amount} would insert ")
    assert str(error).endswith(" Pass --force to pad anyway. Nothing was written.")
    failed = _refused(ledger, amount, protocol.LedgerError, pad=False).details
    # Nothing is missing where the account never held the currency; elsewhere a deposit may be.
    ever_cash = "12.34 USD" in books
    assert failed[1:] == [f"Assets:Plan holds {held}. {COUNTS}", *error.details, *([OLDER] if ever_cash else [])]

    expected = [f"{DAY} {ACCOUNT} {one}" if "price" not in one else f"2024-06-30 {one}" for one in printed]
    assert _follow(ledger, error.details) == expected
    # What the refusal names is written with --force, as before.
    ledger = _ledger(tmp_path, OPENS + books)
    assert _pad(ledger, amount, force=True)["written"] == 2
    assert managed_load.load_file(ledger)[1] == []


def test_a_forced_pad_makes_the_account_worth_what_the_refusal_says(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, PLAN + DIVIDEND)
    message = str(_refused(ledger, "934.84 USD", protocol.UsageError, pad=True))
    assert "would insert 922.50 USD of cash, and Assets:Plan would be worth 1857.34 USD." in message


def test_a_yen_statement_is_rounded_to_the_yen(tmp_path: Path) -> None:
    books = OPENS.replace('"USD"', '"JPY"') + _bought("  1.234 FUND {10001 JPY}")
    error = _refused(_ledger(tmp_path, books), "12341 JPY", protocol.UsageError, pad=True)
    assert "1.234 FUND, worth 12341 JPY at cost, and no JPY" in str(error)


def test_units_are_asserted_per_fund_and_per_account(tmp_path: Path) -> None:
    pretax, roth, other = "  10.000 VFIFX {45.00 USD}", "  5.000 VFIFX {45.00 USD}", "  2.0 VTI {200.00 USD}"
    books = OPENS + _bought(f":PreTax{pretax}", f":Roth{roth}", f":Roth{other}")
    ledger = _ledger(tmp_path, books)
    error = _refused(ledger, "1075.00 USD", protocol.UsageError, pad=True)
    assert str(error).startswith(
        "Assets:Plan holds 10.000 VFIFX in Assets:Plan:PreTax, 5.000 VFIFX in Assets:Plan:Roth, 2.0 VTI in "
        "Assets:Plan:Roth, worth 1075.00 USD at cost"
    )
    assert _follow(ledger, error.details) == [
        f"{DAY} Assets:Plan:PreTax 10.000 VFIFX", f"{DAY} Assets:Plan:Roth 5.000 VFIFX",
        f"{DAY} Assets:Plan:Roth 2.0 VTI",
    ]  # fmt: skip

    # An assertion on an account counts its sub-accounts, so the one on the parent asserts both.
    ledger = _ledger(tmp_path, OPENS + _bought(pretax, f":Roth{roth}"))
    error = _refused(ledger, "675.00 USD", protocol.UsageError, pad=True)
    assert "holds 10.000 VFIFX, 5.000 VFIFX in Assets:Plan:Roth, worth 675.00 USD" in str(error)
    assert [line.split(" ", 1)[1] for line in _follow(ledger, error.details)[:2]] == [
        "Assets:Plan 15.000 VFIFX", "Assets:Plan:Roth 5.000 VFIFX",
    ]  # fmt: skip


def test_five_of_many_funds_are_listed(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPENS + _bought(*(f"  1 FUND{letter} {{10.00 USD}}" for letter in "ABCDEFG")))
    error = _refused(ledger, "70.00 USD", protocol.UsageError, pad=True)
    assert "holds 1 FUNDA, 1 FUNDB, 1 FUNDC, 1 FUNDD, 1 FUNDE and 2 more, worth 70.00 USD" in str(error)
    assert len(_commands(error.details)) == 5
    assert re.fullmatch(
        r"and the same for the other 2, which bea .*balance Assets:Plan --conversion units lists", error.details[-1]
    )


def test_what_a_pad_of_the_statement_day_inserts_is_not_held_that_day(tmp_path: Path) -> None:
    later = PAD + "2024-07-10 balance Assets:Plan 100.00 USD\n"
    ledger = _ledger(tmp_path, OPENS + _bought("  20.500 VFIFX {45.00 USD}", date="2024-06-30") + PRICE + later)
    details = _refused(ledger, "922.50 USD", protocol.LedgerError, pad=False, date="2024-06-30").details
    held = "Assets:Plan holds 20.500 VFIFX at the end of 2024-06-30, worth 922.50 USD at the latest price, and no USD."
    assert [line for line in details if line.startswith(held)]


@pytest.mark.parametrize("pad", [True, False], ids=["pad-from", "plain"])
def test_units_that_the_statement_day_brings_are_asserted_the_next_day(tmp_path: Path, pad: bool) -> None:
    books = OPENS + SHARES + _bought("  2.000 VFIFX {45.00 USD}", date="2024-06-30") + PRICE
    ledger = _ledger(tmp_path, books)
    kind = protocol.UsageError if pad else protocol.LedgerError
    error = _refused(ledger, "1012.50 USD", kind, pad=pad, date="2024-06-30")
    said = [str(error), *error.details]
    held = "Assets:Plan holds 22.500 VFIFX at the end of 2024-06-30, worth 1012.50 USD at the latest price, and no USD."
    assert any(line.startswith(held) for line in said)
    assert _follow(ledger, error.details) == [f"{DAY} {ACCOUNT} 22.500 VFIFX"]


def test_the_commands_write_to_the_file_that_into_names(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPENS + SHARES + 'include "plan.bean"\n')
    (tmp_path / "plan.bean").write_text("")
    for pad in (True, False):
        request = {"date": DAY, "account": ACCOUNT, "amount": "922.50 USD"}
        if pad:
            request |= {"pad_from": "Equity:Opening", "pad_date": "2024-06-30"}
        with pytest.raises(protocol.EngineError) as refused:
            adding.answer(ledger, "balance", request, into=Path("plan.bean"))
        commands = _commands(refused.value.details or [])
        assert [(command[1], command[-2:]) for command in commands] == [
            ("balance", ["--into", "plan.bean"]), ("price", ["--into", "plan.bean"]),
        ]  # fmt: skip


# ── a pad that is in the ledger already ────────────────────────────────────────────


def test_a_waiting_pad_is_deleted_before_the_units_are_asserted(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, PLAN + PAD)
    error = _refused(ledger, "922.50 USD", protocol.UsageError, pad=False)
    at = f"{ledger}:13"
    assert f"The pad at {at} (2024-06-30 from Equity:Opening) would insert 922.50 USD of cash" in str(error)
    assert str(error).endswith("Pass --force to assert it anyway. Nothing was written.")
    assert error.details[0] == f"Before asserting the units, delete the pad at {at}: {UNUSED}."
    ledger.write_text(PLAN)
    assert _follow(ledger, error.details) == [f"{DAY} {ACCOUNT} 20.500 VFIFX"]

    ledger.write_text(PLAN + PAD)
    answer = _add(ledger, "922.50 USD", force=True)
    assert answer["written"] == 1
    [warning] = answer["warnings"]
    assert warning.startswith("The pad puts 922.50 USD of cash beside 20.500 VFIFX")
    assert managed_load.load_file(ledger)[1] == []


def test_a_used_pad_leads_to_the_units_and_not_to_pad_from(tmp_path: Path) -> None:
    used = "2024-06-15 pad Assets:Plan Equity:Opening\n2024-06-16 balance Assets:Plan 5.00 EUR\n"
    ledger = _ledger(tmp_path, PLAN + used)
    error = _refused(ledger, "922.50 USD", protocol.UsageError, pad=False)
    assert "Before asserting the units" not in "".join(error.details)
    assert _follow(ledger, error.details) == [f"{DAY} {ACCOUNT} 20.500 VFIFX"]
    # Another figure keeps the answer of w5/796.
    error = _refused(_ledger(tmp_path, PLAN + used), "943.00 USD", protocol.LedgerError, pad=False)
    assert "would silently insert the 943.00 USD difference" in str(error)


def test_a_pad_from_that_an_existing_pad_makes_needless_is_refused_too(tmp_path: Path) -> None:
    used = "2024-06-15 pad Assets:Plan Equity:Opening\n2024-06-16 balance Assets:Plan 5.00 EUR\n"
    ledger = _ledger(tmp_path, PLAN + used)
    before = {"pad_date": "2024-06-10", "pad_date_explicit": True}
    _refused(ledger, "922.50 USD", protocol.UsageError, pad=True, **before)
    [filled, beside] = _pad(ledger, "943.00 USD", **before)["warnings"]
    assert "omitted the pad from --pad-from" in filled
    assert beside.startswith("The pad puts 943.00 USD of cash beside 20.500 VFIFX")


def test_raw_mode_says_nothing_of_a_pad_that_inserts_nothing(tmp_path: Path) -> None:
    raw = 'option "plugin_processing_mode" "raw"\n' + PLAN
    message = str(_refused(_ledger(tmp_path, raw), "922.50 USD", protocol.UsageError, pad=True))
    assert message.endswith(f"{COUNTS} Pass --force to assert 922.50 USD anyway. Nothing was written.")
    [warning] = _pad(_ledger(tmp_path, raw), "943.00 USD")["warnings"]
    assert "inserts nothing" in warning


# ── another figure ─────────────────────────────────────────────────────────────────


def test_a_pad_to_another_figure_is_written_and_warned_of(tmp_path: Path) -> None:
    # Cash that comes later says nothing of the statement's day.
    ledger = _ledger(tmp_path, PLAN + DIVIDEND.replace("02-01", "08-01"))
    answer = _pad(ledger, "950.00 USD")
    assert answer["written"] == 2
    [warning] = answer["warnings"]
    said, _, command = warning.partition(" assert the units instead: ")
    assert said == (
        "The pad puts 950.00 USD of cash beside 20.500 VFIFX: Assets:Plan held no USD before 2024-07-01. If 950.00 USD "
        "is what the statement says those units are worth, take out the pad and this balance, and"
    )
    ledger.write_text(PLAN)
    assert _follow(ledger, [command]) == [f"{DAY} {ACCOUNT} 20.500 VFIFX"]


def test_a_failed_assertion_of_another_figure_keeps_the_older_advice(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, PLAN)
    details = _refused(ledger, "950.00 USD", protocol.LedgerError, pad=False).details
    assert details[1] == f"Assets:Plan holds 20.500 VFIFX and held no USD before 2024-07-01. {COUNTS}"
    assert details[2].startswith("If the statement says they are worth 950.00 USD, assert the units instead: bea ")
    assert details[3:] == [OLDER]
    assert _follow(ledger, details) == [f"{DAY} {ACCOUNT} 20.500 VFIFX"]


@pytest.mark.parametrize(
    ("books", "amount", "price"),
    [
        (SHARES + PRICE.replace("06-30", "05-31"), "943.00 USD", "46.00"),
        (_bought("  1234.567 VFIFX {45.00 USD}"), "56482.30 USD", "45.7507"),
        # The day has a price, which another would contradict.
        (SHARES + PRICE, "943.00 USD", None),
        # No price to the cent, or to four decimals, gives the figure, or many do.
        (SHARES, "943.07 USD", None),
        (_bought("  123.456 VFIFX {45.00 USD}"), "5570.71 USD", None),
        (_bought("  0.250 VFIFX {45.00 USD}"), "11.50 USD", None),
        # No value of these units: something else is wrong.
        (SHARES, "4100.00 USD", None),
        # At their cost, the lots tell no price.
        (_bought("  10.000 VFIFX {40.00 USD}", "  10.000 VFIFX {42.00 USD}"), "820.00 USD", None),
        (TWO_FUNDS, "900.00 USD", None),
        (_bought(EURO), "990.00 USD", None),
    ],
    ids=["to-the-cent", "four-decimals", "the-day-has-one", "none-gives-it", "three-decimals", "many-give-it",
         "far-off", "two-costs", "two-funds", "quoted-in-euros"],
)  # fmt: skip
def test_a_price_is_offered_only_where_the_figure_gives_it(
    tmp_path: Path, books: str, amount: str, price: str | None
) -> None:
    ledger = _ledger(tmp_path, OPENS + books)
    done = _follow(ledger, _refused(ledger, amount, protocol.LedgerError, pad=False).details)
    prices = [one for one in done if "price" in one]
    assert prices == ([] if price is None else [f"2024-06-30 price VFIFX {price} USD"])


# ── what stays as it is ────────────────────────────────────────────────────────────

SAME = {
    "cash-off-by-a-fee": (SHARES + PRICE + DIVIDEND, "13.34 USD", ACCOUNT),
    "cash-spent-again": (SHARES + PRICE + DIVIDEND + DIVIDEND.replace("12.34", "-12.34"), "20.00 USD", ACCOUNT),
    "cash-in-a-sub-account": (SHARES + PRICE + DIVIDEND.replace("Plan", "Plan:Roth"), "13.34 USD", ACCOUNT),
    "euros-at-a-cost-in-dollars": (_bought("  100 EUR {1.10 USD}"), "110.00 USD", ACCOUNT),
    "euros-at-a-price-in-dollars": (_bought("  100 EUR") + "2024-06-30 price EUR 1.10 USD\n", "110.00 USD", ACCOUNT),
    "dollars-beside-euros": (_bought("  100 EUR {1.10 USD}") + DIVIDEND, "122.34 USD", ACCOUNT),
    "shares-of-another-fund": (SHARES + PRICE, "5 VTI", ACCOUNT),
    "euros-off": (_bought("  100 EUR"), "90.00 EUR", ACCOUNT),
    "money-others-are-costed-in": (_bought("  0.5 BTC") + _bought("  2 ETH {0.05 BTC}").replace("Plan", "Bank")
                                   + "2024-06-30 price BTC 60000 USD\n", "30000.00 USD", ACCOUNT),
    "hours-nothing-values": (_bought("  40 VACHR"), "500.00 USD", ACCOUNT),
    "sold-out": (_bought("  10 ACME {5.00 USD}") + '2024-02-01 * "Out"\n  Assets:Plan  -10 ACME {}\n  Assets:Bank\n',
                 "50.00 USD", ACCOUNT),
    "bought-later": (_bought("  10 ACME {5.00 USD}", date="2024-07-02"), "50.00 USD", ACCOUNT),
    "an-empty-account": ("", "500.00 USD", ACCOUNT),
    "a-bank": (_bought("  500.00 USD").replace("Plan", "Bank"), "510.00 USD", "Assets:Bank"),
    "a-card": (_bought("  -10 ACME {5.00 USD}").replace("Assets:Plan", "Liabilities:Card"), "-50.00 USD",
               "Liabilities:Card"),
}  # fmt: skip


@pytest.mark.parametrize("case", SAME)
def test_other_accounts_are_padded_and_refused_as_before(tmp_path: Path, case: str) -> None:
    books, amount, account = SAME[case]
    ledger = _ledger(tmp_path, OPENS + books)
    details = _refused(ledger, amount, protocol.LedgerError, pad=False, account=account).details
    assert not [line for line in details if "counts only" in line or "the units" in line]
    assert OLDER in details
    answer = _pad(ledger, amount, account=account)
    assert (answer["written"], answer["warnings"]) == (2, [])


def test_right_cash_and_right_units_are_written(tmp_path: Path) -> None:
    for amount in ("12.34 USD", "20.500 VFIFX"):
        assert _add(_ledger(tmp_path, PLAN + DIVIDEND), amount)["warnings"] == []


def test_an_open_that_leaves_the_currency_out_keeps_its_answer(tmp_path: Path) -> None:
    only = PLAN.replace("open Assets:Plan\n", "open Assets:Plan VFIFX\n")
    details = _refused(_ledger(tmp_path, only), "922.50 USD", protocol.LedgerError, pad=False).details
    assert any("Assets:Plan's open allows VFIFX only" in line for line in details)
    assert not [line for line in details if "counts only" in line]
    padded = _refused(_ledger(tmp_path, only), "922.50 USD", protocol.LedgerError, pad=True)
    assert "Invalid currency USD for account 'Assets:Plan'" in padded.details[0]
    with pytest.raises(protocol.EngineError) as proposed:
        appending.answer(_ledger(tmp_path, only), PAD + VALUE)
    assert isinstance(proposed.value, protocol.LedgerError)
    assert "Invalid currency USD for account 'Assets:Plan'" in (proposed.value.details or [""])[0]


# ── an assertion that the ledger has already ───────────────────────────────────────


def test_an_assertion_typed_by_hand_is_rewritten_in_place(tmp_path: Path) -> None:
    typed = "2024-07-01 balance Assets:Plan {} USD\n"
    other = "If the statement says they are worth 950.00 USD, write"
    for figure, lead, older in (("922.50", "Write", 0), ("950.00", other, 1)):
        ledger = _ledger(tmp_path, PLAN + typed.format(figure))
        with pytest.raises(protocol.LedgerError) as refused:
            adding.answer(ledger, "note", {"date": "2024-07-02", "account": ACCOUNT, "comment": "read"})
        details = refused.value.details or []
        fixed = f"{lead} `2024-07-01 balance Assets:Plan 20.500 VFIFX` in place of the assertion at {ledger}:13."
        assert details[2] == fixed
        assert sum("Correct missing transactions" in line for line in details) == older
        ledger.write_text(PLAN + "2024-07-01 balance Assets:Plan 20.500 VFIFX\n")
        assert managed_load.load_file(ledger)[1] == []


def test_every_failing_assertion_reads_the_ledger_once(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from bea_engine.ledger import prices

    settled = []
    settle = prices.settled_bql_price_map
    monkeypatch.setattr(prices, "settled_bql_price_map", lambda entries: settled.append(1) or settle(entries))
    typed = "".join(f"2024-07-{day:02d} balance Assets:Plan 9{day}.00 USD\n" for day in range(1, 21))
    with pytest.raises(protocol.LedgerError) as refused:
        adding.answer(_ledger(tmp_path, PLAN + typed), "note", {"date": DAY, "account": ACCOUNT, "comment": "read"})
    assert sum("held no USD before" in line for line in refused.value.details or []) == 20
    assert len(settled) <= 2


# ── bea import, and text to append ─────────────────────────────────────────────────

VALUE = f"{DAY} balance {ACCOUNT} 922.50 USD\n"
OTHER = VALUE.replace("922.50", "950.00")
UNITS = "`2024-07-01 balance Assets:Plan 20.500 VFIFX`"
PURCHASE = SHARES.replace("Income:Salary", "Income:Salary  -922.50 USD")
WORTH = f"Assets:Plan holds 20.500 VFIFX, worth 922.50 USD at the latest price, and no USD. {COUNTS} "
WARNED = (
    "The pad puts 950.00 USD of cash beside 20.500 VFIFX: Assets:Plan held no USD before 2024-07-01. If 950.00 USD is "
    "what the statement says those units are worth, take out the pad and this balance, and assert the units instead: "
    f"{UNITS}."
)


def _rows(tmp_path: Path, ledger: str, rows: str, *flags: str) -> list[dict[str, Any]]:
    result = _import(tmp_path, ledger, rows, *flags, account=ACCOUNT)
    assert result.exit_code == 0, result.output
    data = json.loads(result.stdout)["data"]
    return [{**row, "warned": data["validation_warnings"]} for row in data["rows"]]


@pytest.mark.parametrize("batch", [False, True], ids=["held", "bought-in-the-batch"])
def test_an_imported_total_with_its_pad_is_refused(tmp_path: Path, bea_config_dir: Path, batch: bool) -> None:
    books, bought = (OPENS + PRICE, PURCHASE) if batch else (PLAN, "")
    *_, pad, balance = _rows(tmp_path, books, bought + PAD + VALUE)
    assert (pad["status"], balance["status"]) == ("invalid", "invalid")
    where = f"row {2 if batch else 1} (2024-06-30 from Equity:Opening)"
    assert balance["reason"].startswith(
        f"{WORTH}The pad in {where} would insert 922.50 USD of cash, and Assets:Plan would be worth 1845.00 USD. Have "
        f"the importer return {UNITS} instead and leave out that pad: {UNUSED}. If Assets:Plan really holds 922.50 USD "
        "as cash, leave both rows out of the import and run bea"
    )
    assert balance["reason"].endswith("--pad-from Equity:Opening --pad-date 2024-06-30 --force.")
    # What it says to return.
    rows = _rows(tmp_path, books, bought + UNITS.strip("`") + "\n", "--apply")
    assert {row["status"] for row in rows} == {"new"}
    assert managed_load.load_file(tmp_path / "main.bean")[1] == []


def test_an_imported_total_that_a_ledger_pad_fills_is_refused(tmp_path: Path, bea_config_dir: Path) -> None:
    [balance] = _rows(tmp_path, PLAN + PAD, VALUE, "--allow-errors")
    assert balance["status"] == "invalid"
    assert f"Have the importer return {UNITS} instead, and delete that pad before importing" in balance["reason"]


@pytest.mark.parametrize("batch", [False, True], ids=["held", "bought-in-the-batch"])
def test_an_imported_total_that_fails_names_the_units(tmp_path: Path, bea_config_dir: Path, batch: bool) -> None:
    books, bought = (OPENS + PRICE, PURCHASE) if batch else (PLAN, "")
    balance = _rows(tmp_path, books, bought + VALUE)[-1]
    assert balance["status"] == "invalid"
    assert WORTH.strip() in balance["reason"]
    # The command writes only once the ledger holds the units.
    assert (f"Write {UNITS} in place of that assertion." in balance["reason"]) is batch
    assert ("Assert the units instead: bea " in balance["reason"]) is not batch


def test_an_imported_pad_beside_units_is_warned_of(tmp_path: Path, bea_config_dir: Path) -> None:
    *_, balance = _rows(tmp_path, PLAN, PAD + OTHER)
    assert (balance["status"], balance["warned"]) == ("new", [f"Row 2: {WARNED}"])
    *_, balance = _rows(tmp_path, PLAN + DIVIDEND, PAD + OTHER)
    assert (balance["status"], balance["warned"]) == ("new", [])


def test_a_total_in_appended_text_is_refused_with_the_directive_to_propose(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, PLAN)
    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, PAD + VALUE)
    assert str(refused.value) == (
        f"Write rejected: {WORTH}The proposed pad (2024-06-30 from Equity:Opening) would insert 922.50 USD of cash, "
        f"and Assets:Plan would be worth 1845.00 USD. Propose the text again with {UNITS} in place of that balance and "
        f"without that pad: {UNUSED}. If Assets:Plan really holds 922.50 USD as cash, ask the user to record it with "
        "bea add balance."
    )
    assert ledger.read_text() == PLAN
    assert appending.answer(ledger, PAD + OTHER, dry_run=True)["warnings"] == [WARNED]
    assert appending.answer(ledger, UNITS.strip("`") + "\n")["warnings"] == []
    assert managed_load.load_file(ledger)[1] == []


def test_appended_text_is_told_to_assert_each_fund(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPENS + TWO_FUNDS + PRICE)
    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, PAD + VALUE.replace("922.50", "850.00"))
    funds = ["2024-07-01 balance Assets:Plan 10.000 VFIFX", "2024-07-01 balance Assets:Plan 2.0 VTI"]
    assert f"Propose the text again with `{funds[0]}`, `{funds[1]}` in place of that balance" in str(refused.value)
    assert appending.answer(ledger, "\n".join(funds) + "\n")["warnings"] == []
    assert managed_load.load_file(ledger)[1] == []


def test_a_later_assertion_that_needs_the_cash_keeps_the_pad(tmp_path: Path) -> None:
    # The ledger itself says that the cash was there: 922.50 USD less what was spent.
    spent = '2024-07-10 * "Out"\n  Assets:Plan  -22.50 USD\n  Assets:Bank\n2024-08-01 balance Assets:Plan 900.00 USD\n'
    ledger = _ledger(tmp_path, PLAN + spent)
    assert appending.answer(ledger, PAD + VALUE, dry_run=True)["count"] == 2

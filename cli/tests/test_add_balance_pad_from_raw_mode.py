"""`add balance` in raw mode, where pads never process (w5/766, w1/636, w1/638).

`option "plugin_processing_mode" "raw"` skips pad processing with the
balance checks, so the pad was recorded with exit 0 and silently inserted
nothing. The write still succeeds, but says so (w5/766). Beside that
warning it still said "the pad inserts -88.00 USD", and `--json` carried
the amount; beside a pad already waiting for the assertion it appended a
second one, which fails as unused once the raw mode is dropped (w1/636).

Raw mode runs exactly the plugins the ledger lists, so `plugin
"beancount.ops.pad"` turns padding back on: bea still said the pad inserted
nothing and skipped the at-cost refusal. A loan padded in raw mode was also
said to be "padded to +5000 USD", and a plain assertion the book does not
meet was written with no word (w1/638).

With `plugin "beancount.ops.balance"` alone the checks run and pads do not,
so `--pad-from` met a bare `Balance failed`, and the refusal of an opening
balance offered the same `--pad-from` command again (w1/639).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
RAW = 'option "plugin_processing_mode" "raw"\n'
LEDGER = f"""option "operating_currency" "USD"
{RAW}
2026-01-01 open Assets:Checking USD,EUR
2026-01-01 open Equity:Opening
2026-01-01 open Equity:Other
2026-01-01 open Expenses:Food USD

2026-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Equity:Opening

2026-01-08 * "Lunch"
  Expenses:Food  12.00 USD
  Assets:Checking
"""
PAD = "2026-01-09 pad Assets:Checking Equity:Opening\n"


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "-f", str(tmp_path / "main.bean"), *args],
        cwd=tmp_path,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _pad_to(tmp_path: Path, amount: str, *extra: str) -> subprocess.CompletedProcess[str]:
    return _bea(
        tmp_path, *extra, "add", "balance", "--date", "2026-01-10", "-a", "Assets:Checking", "--amount", amount,
        "--pad-from", "Equity:Opening",
    )  # fmt: skip


def _pads(tmp_path: Path) -> list[str]:
    return [line for line in (tmp_path / "main.bean").read_text().splitlines() if " pad " in line]


def _without_raw_mode_checks(tmp_path: Path) -> subprocess.CompletedProcess[str]:
    ledger = tmp_path / "main.bean"
    ledger.write_text(ledger.read_text().replace(RAW, ""))
    return _bea(tmp_path, "check")


def test_pad_from_in_raw_mode_warns_and_reports_no_insertion(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)

    result = _pad_to(tmp_path, "900.00 USD")

    assert result.returncode == 0, result.stderr
    out = result.stderr + result.stdout
    assert 'option "plugin_processing_mode" "raw"' in out
    assert "the pad is recorded but inserts nothing" in out
    assert "Assets:Checking stays at 988.00 USD, not the asserted 900.00 USD" in out
    assert "inserts -88.00" not in out
    assert "Added 1 pad and 1 balance to" in result.stdout
    assert _pads(tmp_path) == ["2026-01-09 pad Assets:Checking Equity:Opening"]
    assert "2026-01-10 balance Assets:Checking" in (tmp_path / "main.bean").read_text()


def test_pad_from_in_raw_mode_answers_no_amount_under_json(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)

    result = _pad_to(tmp_path, "900.00 USD", "--json")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert data["written"] == 2
    assert data["pad"]["source_account"] == "Equity:Opening"
    assert data["pad"]["amount"] is None
    assert any("inserts nothing" in warning and "988.00 USD" in warning for warning in data["warnings"])


def test_an_existing_pad_in_raw_mode_is_not_written_twice(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER + PAD)

    result = _pad_to(tmp_path, "900.00 USD")

    assert result.returncode == 0, result.stderr
    assert _pads(tmp_path) == ["2026-01-09 pad Assets:Checking Equity:Opening"]
    assert "2026-01-10 balance Assets:Checking" in (tmp_path / "main.bean").read_text()
    assert "Added 1 balance to" in result.stdout
    assert "omitted the pad from --pad-from and wrote the assertion alone" in result.stderr
    assert "main.bean:16 (2026-01-09 from Equity:Opening)" in result.stderr
    assert "inserts nothing: Assets:Checking stays at 988.00 USD" in result.stderr
    # Once pads process again, that one pad fills the assertion.
    assert _without_raw_mode_checks(tmp_path).returncode == 0
    assert "900.00 USD" in _bea(tmp_path, "balance", "Checking").stdout


def test_an_existing_pad_in_raw_mode_answers_no_pad_under_json(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER + PAD)

    result = _pad_to(tmp_path, "900.00 USD", "--json")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert (data["written"], data["pad"]) == (1, None)
    assert _pads(tmp_path) == ["2026-01-09 pad Assets:Checking Equity:Opening"]


def test_an_existing_pad_from_another_source_in_raw_mode_refuses(tmp_path: Path) -> None:
    before = LEDGER + "2026-01-09 pad Assets:Checking Equity:Other\n"
    (tmp_path / "main.bean").write_text(before)

    result = _pad_to(tmp_path, "900.00 USD")

    assert result.returncode == 1, result.stderr
    assert "(2026-01-09 from Equity:Other) is already waiting for this assertion" in result.stderr
    assert "a pad from Equity:Opening would leave one of them unused" in result.stderr
    assert (tmp_path / "main.bean").read_text() == before


def test_a_pad_an_earlier_assertion_uses_in_raw_mode_leaves_the_new_pad_to_write(tmp_path: Path) -> None:
    # The EUR assertion uses the earlier pad, so the new pad fills USD.
    (tmp_path / "main.bean").write_text(
        LEDGER + "2026-01-03 pad Assets:Checking Equity:Other\n2026-01-05 balance Assets:Checking  50 EUR\n"
    )

    result = _pad_to(tmp_path, "900.00 USD")

    assert result.returncode == 0, result.stderr
    assert _pads(tmp_path) == [
        "2026-01-03 pad Assets:Checking Equity:Other",
        "2026-01-09 pad Assets:Checking Equity:Opening",
    ]
    assert _without_raw_mode_checks(tmp_path).returncode == 0


def test_a_book_that_already_matches_in_raw_mode_writes_no_pad(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)

    result = _pad_to(tmp_path, "988.00 USD")

    assert result.returncode == 0, result.stderr
    assert "Book balance already matches 988.00 USD; omitted the pad" in result.stderr
    assert _pads(tmp_path) == []
    assert _without_raw_mode_checks(tmp_path).returncode == 0


def test_pad_from_in_default_mode_says_what_it_inserts(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER.replace(RAW, ""))

    result = _pad_to(tmp_path, "900.00 USD")

    assert result.returncode == 0, result.stderr
    assert "the pad inserts -88.00 USD into Assets:Checking from Equity:Opening" in result.stdout
    assert "inserts nothing" not in result.stderr + result.stdout
    assert "900.00 USD" in _bea(tmp_path, "balance", "Checking").stdout


PAD_PLUGIN = 'plugin "beancount.ops.pad"\n'
BALANCE_PLUGIN = 'plugin "beancount.ops.balance"\n'
LOAN = "2026-01-01 open Liabilities:Loan USD\n"
BROKER = """2026-01-01 open Assets:Broker

2026-01-02 * "Buy"
  Assets:Broker  5 ACME {10 USD}
  Equity:Opening
"""


def _with_plugins(*plugins: str) -> str:
    return LEDGER.replace(RAW, RAW + "".join(plugins))


def _assert(tmp_path: Path, amount: str, *extra: str) -> subprocess.CompletedProcess[str]:
    return _bea(tmp_path, *extra, "add", "balance", "--date", "2026-01-10", "-a", "Assets:Checking", "--amount", amount)


def _pad_loan(tmp_path: Path) -> subprocess.CompletedProcess[str]:
    return _bea(
        tmp_path, "add", "balance", "--date", "2026-01-10", "-a", "Liabilities:Loan", "--amount", "5000 USD",
        "--pad-from", "Equity:Opening",
    )  # fmt: skip


def test_a_loan_padded_in_raw_mode_is_not_said_to_be_padded(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER + LOAN)

    result = _pad_loan(tmp_path)

    assert result.returncode == 0, result.stderr
    assert "Liabilities:Loan stays at 0 USD, not the asserted 5000 USD" in result.stderr
    assert "an amount owed of 5000 USD is asserted as -5000 USD." in result.stderr
    assert "was padded" not in result.stderr + result.stdout


def test_a_loan_padded_in_default_mode_still_says_what_it_was_padded_to(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER.replace(RAW, "") + LOAN)

    result = _pad_loan(tmp_path)

    assert result.returncode == 0, result.stderr
    assert "the pad inserts 5000 USD into Liabilities:Loan" in result.stdout
    assert "Liabilities:Loan was padded to +5000 USD as asserted, which counts toward net worth." in result.stderr


@pytest.mark.parametrize("plugins", [(PAD_PLUGIN, BALANCE_PLUGIN), (PAD_PLUGIN,)], ids=["pad+balance", "pad"])
def test_pad_from_in_raw_mode_with_the_pad_plugin_says_what_it_inserts(tmp_path: Path, plugins: tuple[str]) -> None:
    (tmp_path / "main.bean").write_text(_with_plugins(*plugins))

    result = _pad_to(tmp_path, "900.00 USD", "--json")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert data["pad"]["amount"] == {"number": "-88.00", "currency": "USD"}
    assert data["warnings"] == []
    assert "900.00 USD" in _bea(tmp_path, "balance", "Checking").stdout


def test_pad_from_in_raw_mode_with_the_pad_plugin_prints_what_it_inserts(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(_with_plugins(PAD_PLUGIN, BALANCE_PLUGIN))

    result = _pad_to(tmp_path, "900.00 USD")

    assert result.returncode == 0, result.stderr
    assert "the pad inserts -88.00 USD into Assets:Checking from Equity:Opening" in result.stdout
    assert "inserts nothing" not in result.stderr


def test_a_pad_beside_lots_at_cost_in_raw_mode_with_the_pad_plugin_is_refused_with_advice(tmp_path: Path) -> None:
    before = _with_plugins(PAD_PLUGIN, BALANCE_PLUGIN) + BROKER
    (tmp_path / "main.bean").write_text(before)

    result = _bea(
        tmp_path, "add", "balance", "--date", "2026-01-10", "-a", "Assets:Broker", "--amount", "7 ACME",
        "--pad-from", "Equity:Opening",
    )  # fmt: skip

    assert result.returncode == 1, result.stderr
    assert "Assets:Broker holds ACME in lots at cost (5 ACME {10 USD, 2026-01-02})" in result.stderr
    assert "A pad would add the 2 ACME missing from the books" in result.stderr
    assert "bea add transaction --date 2026-01-09" in result.stderr
    assert (tmp_path / "main.bean").read_text() == before


def test_an_assertion_raw_mode_does_not_check_is_written_with_a_warning(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)

    result = _assert(tmp_path, "900.00 USD")

    assert result.returncode == 0, result.stderr
    assert "Added 1 balance to" in result.stdout
    assert "skips Beancount\u2019s balance checks, so this assertion is not checked" in result.stderr
    assert "Assets:Checking holds 988.00 USD, not the asserted 900.00 USD." in result.stderr
    assert "2026-01-10 balance Assets:Checking" in (tmp_path / "main.bean").read_text()


def test_an_assertion_raw_mode_does_not_check_warns_under_json(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)

    result = _assert(tmp_path, "900.00 USD", "--json")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert data["written"] == 1
    assert [w for w in data["warnings"] if "988.00 USD, not the asserted 900.00 USD" in w]


def test_an_assertion_the_book_meets_in_raw_mode_warns_nothing(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)

    result = _assert(tmp_path, "988.00 USD", "--json")

    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"]["warnings"] == []


def test_an_assertion_over_a_raw_mode_pad_names_the_pad_that_inserts_nothing(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER + PAD)

    result = _assert(tmp_path, "900.00 USD")

    assert result.returncode == 0, result.stderr
    assert "so the pad at " in result.stderr
    assert "main.bean:16 inserts nothing: Assets:Checking stays at 988.00 USD, not the asserted 900.00 USD" in (
        result.stderr
    )


def test_an_assertion_in_raw_mode_with_the_balance_plugin_is_still_refused(tmp_path: Path) -> None:
    before = _with_plugins(BALANCE_PLUGIN)
    (tmp_path / "main.bean").write_text(before)

    result = _assert(tmp_path, "900.00 USD")

    assert result.returncode == 1, result.stderr
    assert "Balance failed for 'Assets:Checking'" in result.stderr
    assert "not checked" not in result.stderr
    assert (tmp_path / "main.bean").read_text() == before


def _assert_loan(tmp_path: Path, amount: str, *extra: str) -> subprocess.CompletedProcess[str]:
    return _bea(
        tmp_path, "add", "balance", "--date", "2026-01-10", "-a", "Liabilities:Loan", "--amount", amount, *extra
    )  # fmt: skip


def test_pad_from_where_raw_mode_checks_but_does_not_pad_is_refused_naming_the_pad_plugin(tmp_path: Path) -> None:
    before = _with_plugins(BALANCE_PLUGIN)
    (tmp_path / "main.bean").write_text(before)

    result = _pad_to(tmp_path, "900.00 USD", "--json")

    assert result.returncode == 1, result.stderr
    error = json.loads(result.stderr)["error"]
    assert error["message"] == (
        'option "plugin_processing_mode" "raw" runs plugin "beancount.ops.balance" but not "beancount.ops.pad", so '
        "the pad inserts nothing and Assets:Checking stays at 988.00 USD, not the asserted 900.00 USD, which the "
        "balance check refuses. Nothing was written."
    )
    assert any('List plugin "beancount.ops.pad" before plugin "beancount.ops.balance"' in d for d in error["details"])
    assert (tmp_path / "main.bean").read_text() == before


def test_a_book_that_already_matches_where_raw_mode_checks_but_does_not_pad_writes_the_assertion(
    tmp_path: Path,
) -> None:
    (tmp_path / "main.bean").write_text(_with_plugins(BALANCE_PLUGIN))

    result = _pad_to(tmp_path, "988.00 USD")

    assert result.returncode == 0, result.stderr
    assert "Added 1 balance to" in result.stdout
    assert _pads(tmp_path) == []


@pytest.mark.parametrize(
    "args",
    [
        ("-5000 USD",),
        ("-5000 USD", "--pad-from", "Equity:Opening"),
        ("5000 USD", "--pad-from", "Equity:Opening", "--force"),
    ],
    ids=["plain", "pad-from", "owed-forced"],
)
def test_a_loan_where_raw_mode_checks_but_does_not_pad_is_offered_no_pad_from_command(
    tmp_path: Path, args: tuple[str, ...]
) -> None:
    before = _with_plugins(BALANCE_PLUGIN) + LOAN
    (tmp_path / "main.bean").write_text(before)

    result = _assert_loan(tmp_path, *args)

    assert result.returncode == 1, result.stderr
    assert "--pad-from SOURCE_ACCOUNT" not in result.stderr
    assert "Opening adjustment command" not in result.stderr
    assert "beancount.ops.pad" in result.stderr
    assert "Liabilities:Loan" in result.stderr
    assert (tmp_path / "main.bean").read_text() == before


def test_a_plain_loan_refusal_where_raw_mode_checks_but_does_not_pad_says_why(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(_with_plugins(BALANCE_PLUGIN) + LOAN)

    result = _assert_loan(tmp_path, "5000 USD")

    assert result.returncode == 1, result.stderr
    assert "Balance failed for 'Liabilities:Loan'" in result.stderr
    assert (
        "skips Beancount\u2019s pad processing, so an opening adjustment with --pad-from would insert nothing"
        in result.stderr
    )
    owed = "Liabilities balances are negative in Beancount, so an amount owed of 5000 USD is asserted as -5000 USD."
    assert owed in result.stderr


def test_a_loan_refusal_in_default_mode_still_offers_the_pad_from_command(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER.replace(RAW, "") + LOAN)

    result = _assert_loan(tmp_path, "-5000 USD")

    assert result.returncode == 1, result.stderr
    assert "Opening adjustment command: bea --file" in result.stderr
    assert "--amount '-5000 USD' --pad-from SOURCE_ACCOUNT" in result.stderr

"""A counter account equal to `--account` is refused, skipped or reviewed, never written (w5/468).

The row was written as `-100 USD` and `+100 USD` on the source account, with
exit 0: `bea check` passed and the bank movement vanished from the balance.
A rule naming the source account is left out of that import with a note, so
one rules file serves every account of a ledger (w1/619): the card's payment
rule names the checking account, and the checking's names the card.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

from tests.conftest import write_ofx

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Savings USD
2026-01-01 open Expenses:Uncategorized USD
"""
EXPORT = "Date,Description,Amount\n2026-02-01,TRANSFER TO SAVINGS,-100.00\n2026-02-02,COFFEE,-3.00\n"
CATEGORIZED = (
    "Date,Description,Amount,Category\n"
    "2026-02-01,TRANSFER TO SAVINGS,-100.00,Assets:Checking\n"
    "2026-02-02,COFFEE,-3.00,Expenses:Uncategorized\n"
)
CARD_LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Liabilities:CreditCard USD
2026-01-01 open Expenses:Groceries USD
2026-01-01 open Expenses:Uncategorized USD
"""
GROCERIES = '[[rule]]\nmatch = "whole foods"\naccount = "Expenses:Groceries"\n'
CARD_PAYMENT = '[[rule]]\nmatch = "payment thank you"\naccount = "Assets:Checking"\n'
CHECKING_PAYMENT = '[[rule]]\nmatch = "card autopay"\naccount = "Liabilities:CreditCard"\n'
CARD_EXPORT = "Date,Description,Amount\n2026-02-03,WHOLE FOODS 123,-54.20\n2026-02-10,PAYMENT THANK YOU,300.00\n"
CHECKING_EXPORT = "Date,Description,Amount\n2026-02-10,CARD AUTOPAY,-300.00\n"
SKIPPED = (
    "{rule} names {account}, the account being imported; it was not applied to this import, since a row it "
    "matched would post against its own source and cancel out."
)


def _import(tmp_path: Path, *args: str, engine: str | None = None) -> subprocess.CompletedProcess[str]:
    flags = [arg for arg in args if arg == "--json"]
    rest = [arg for arg in args if arg != "--json"]
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    if engine is not None:
        env["BEA_ENGINE_PYTHON"] = engine
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *flags, "-f", str(tmp_path / "main.bean"), "import", *rest],
        cwd=tmp_path,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _remembered(tmp_path: Path) -> list[Path]:
    return sorted((tmp_path / "config").glob("importers/*.json"))


def _entries(ledger: Path) -> list[list[str]]:
    """Each written transaction's header and postings, without its metadata (`import-id`, `fitid`)."""
    blocks = ledger.read_text().split("\n\n")[1:]
    return [[line for line in block.splitlines() if not re.match(r"\s+[a-z][\w-]*:", line)] for block in blocks]


def _posts_against_itself(entry: list[str]) -> bool:
    accounts = [line.split()[0] for line in entry[1:]]
    return len(accounts) != len(set(accounts))


def test_a_rule_naming_the_source_account_is_left_out_and_its_row_reviewed(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "s.csv").write_text(EXPORT)
    (tmp_path / "rules.toml").write_text('[[rule]]\nmatch = "transfer"\naccount = "Assets:Checking"\n')

    result = _import(tmp_path, "s.csv", "--account", "Assets:Checking", "--rules", "rules.toml", "--apply")

    assert result.returncode == 0, result.stdout + result.stderr
    note = SKIPPED.format(rule="Rule 1 (match 'transfer')", account="Assets:Checking")
    assert note in " ".join(result.stderr.split())
    transfer = _entries(tmp_path / "main.bean")[0]
    assert transfer == [
        '2026-02-01 ! "TRANSFER TO SAVINGS"',
        "  Assets:Checking         -100.00 USD",
        "  Expenses:Uncategorized   100.00 USD",
    ]


def test_one_rules_file_imports_both_sides_of_a_card_payment(tmp_path: Path) -> None:
    """Each export skips the rule meant for the other, and the second side is found as the transfer."""
    (tmp_path / "main.bean").write_text(CARD_LEDGER)
    (tmp_path / "card.csv").write_text(CARD_EXPORT)
    (tmp_path / "checking.csv").write_text(CHECKING_EXPORT)
    (tmp_path / "rules.toml").write_text("\n".join([GROCERIES, CARD_PAYMENT, CHECKING_PAYMENT]))

    card = _import(
        tmp_path, "--json", "card.csv", "--account", "Liabilities:CreditCard", "--rules", "rules.toml", "--apply"
    )

    assert card.returncode == 0, card.stdout + card.stderr
    skipped = SKIPPED.format(rule="Rule 3 (match 'card autopay')", account="Liabilities:CreditCard")
    assert skipped in json.loads(card.stdout)["data"]["notes"]
    assert _entries(tmp_path / "main.bean") == [
        [
            '2026-02-03 * "WHOLE FOODS 123"',
            "  Liabilities:CreditCard   -54.20 USD",
            "  Expenses:Groceries        54.20 USD",
        ],
        [
            '2026-02-10 * "PAYMENT THANK YOU"',
            "  Liabilities:CreditCard   300.00 USD",
            "  Assets:Checking         -300.00 USD",
        ],
    ]

    written = (tmp_path / "main.bean").read_text()
    checking = _import(tmp_path, "checking.csv", "--account", "Assets:Checking", "--rules", "rules.toml")

    assert checking.returncode == 0, checking.stdout + checking.stderr
    skipped = SKIPPED.format(rule="Rule 2 (match 'payment thank you')", account="Assets:Checking")
    assert skipped in " ".join(checking.stderr.split())
    assert "possible_duplicate" in checking.stdout
    assert "card autopay" in checking.stdout
    assert (tmp_path / "main.bean").read_text() == written


def test_a_broad_rule_naming_the_source_account_leaves_the_row_to_the_next_rule(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(CARD_LEDGER)
    (tmp_path / "card.csv").write_text(CARD_EXPORT)
    broad = '[[rule]]\nmatch = "payment|autopay"\naccount = "Liabilities:CreditCard"\n'
    (tmp_path / "rules.toml").write_text("\n".join([GROCERIES, broad, CARD_PAYMENT]))

    result = _import(tmp_path, "card.csv", "--account", "Liabilities:CreditCard", "--rules", "rules.toml", "--apply")

    assert result.returncode == 0, result.stdout + result.stderr
    skipped = SKIPPED.format(rule="Rule 2 (match 'payment|autopay')", account="Liabilities:CreditCard")
    assert skipped in " ".join(result.stderr.split())
    entries = _entries(tmp_path / "main.bean")
    assert entries[1] == [
        '2026-02-10 * "PAYMENT THANK YOU"',
        "  Liabilities:CreditCard   300.00 USD",
        "  Assets:Checking         -300.00 USD",
    ]
    assert not any(_posts_against_itself(entry) for entry in entries)


def test_several_rules_naming_the_source_account_share_one_note(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(CARD_LEDGER)
    (tmp_path / "checking.csv").write_text(CHECKING_EXPORT)
    other = '[[rule]]\nmatch = "refund"\naccount = "Assets:Checking"\n'
    (tmp_path / "rules.toml").write_text("\n".join([CARD_PAYMENT, GROCERIES, other, CHECKING_PAYMENT]))

    result = _import(tmp_path, "--json", "checking.csv", "--account", "Assets:Checking", "--rules", "rules.toml")

    assert result.returncode == 0, result.stdout + result.stderr
    notes = json.loads(result.stdout)["data"]["notes"]
    assert (
        "Rule 1 (match 'payment thank you') and rule 3 (match 'refund') name Assets:Checking, the account being "
        "imported; they were not applied to this import, since a row they matched would post against its own "
        "source and cancel out."
    ) in notes


def test_an_ofx_import_leaves_out_the_rule_naming_its_own_account(tmp_path: Path, beangulp_engine: str) -> None:
    (tmp_path / "main.bean").write_text(CARD_LEDGER)
    write_ofx(tmp_path / "checking.ofx", [("DEBIT", "20260210", "-300.00", "TXN-1", "CARD AUTOPAY", None)])
    (tmp_path / "rules.toml").write_text("\n".join([GROCERIES, CARD_PAYMENT, CHECKING_PAYMENT]))

    result = _import(
        tmp_path,
        "checking.ofx",
        "--account",
        "Assets:Checking",
        "--rules",
        "rules.toml",
        "--apply",
        engine=beangulp_engine,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    skipped = SKIPPED.format(rule="Rule 2 (match 'payment thank you')", account="Assets:Checking")
    assert skipped in " ".join(result.stderr.split())
    assert _entries(tmp_path / "main.bean") == [
        [
            '2026-02-10 * "CARD AUTOPAY"',
            "  Assets:Checking         -300.00 USD",
            "  Liabilities:CreditCard   300.00 USD",
        ]
    ]


def test_a_default_account_naming_the_source_account_is_refused(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "s.csv").write_text(EXPORT)

    result = _import(
        tmp_path, "s.csv", "--account", "Assets:Checking", "--default-account", "Assets:Checking", "--apply"
    )

    assert result.returncode == 2, result.stdout + result.stderr
    assert "--default-account Assets:Checking is the --account being imported" in result.stderr
    assert (tmp_path / "main.bean").read_text() == LEDGER
    assert _remembered(tmp_path) == []


def test_a_category_cell_naming_the_source_account_goes_to_review(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "c.csv").write_text(CATEGORIZED)
    mapping = "date=Date,amount=Amount,narration=Description,category=Category"

    result = _import(tmp_path, "--json", "c.csv", "--account", "Assets:Checking", "--csv", mapping, "--apply")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert [row["rule"] for row in data["rows"]] == ["unmatched", "Expenses:Uncategorized"]
    assert any("1 row(s) carry the category Assets:Checking, the account being imported" in n for n in data["notes"])
    transfer = (tmp_path / "main.bean").read_text().split("\n\n")[1]
    assert transfer.startswith('2026-02-01 ! "TRANSFER TO SAVINGS"\n')
    assert transfer.splitlines()[-2:] == [
        "  Assets:Checking         -100.00 USD",
        "  Expenses:Uncategorized   100.00 USD",
    ]

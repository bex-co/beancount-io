"""`bea import --csv payer=Column` books who paid as an incoming row's payee (w1/568).

DKB heads who paid `Zahlungspflichtige*r` and who was paid
`Zahlungsempfänger*in`, and the account holder fills one of the two on every
row. Mapped as `payee=Zahlungsempfänger*in`, every incoming row was booked to
the account holder's own name. With `payer=`, a row that moves money into the
account takes its payee from who paid, as dashboard Smart Import reads DKB's
export (`csv-validator.ts` `PAYER_HEADERS`).
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DKB = Path(__file__).parent / "fixtures" / "dkb.csv"
DKB_MAPPING = "skip=4,date=Buchungsdatum,amount=Betrag (€),payee=Zahlungsempfänger*in,narration=Verwendungszweck"
PAYER = "payer=Zahlungspflichtige*r"
LEDGER = """option "operating_currency" "EUR"
1960-01-01 open Assets:DKB
1960-01-01 open Expenses:Uncategorized
1960-01-01 open Income:Salary
"""


def _import(home: Path, body: str, mapping: str, *extra: str) -> subprocess.CompletedProcess[str]:
    home.mkdir(exist_ok=True)
    (home / "main.bean").write_text(LEDGER, encoding="utf-8")
    (home / "bank.csv").write_text(body, encoding="utf-8")
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(home / "config"),
        XDG_CACHE_HOME=str(home / "cache"),
        XDG_DATA_HOME=str(home / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [
            sys.executable,
            "-m",
            "cli.main",
            "--json",
            "--no-input",
            "--file",
            str(home / "main.bean"),
            "import",
            "bank.csv",
            "--account",
            "Assets:DKB",
            "--csv",
            mapping,
            *extra,
        ],
        env=env,
        cwd=home,
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
        timeout=120,
    )


def _payees(result: subprocess.CompletedProcess[str]) -> list[str | None]:
    assert result.returncode == 0, result.stderr
    return [row["payee"] for row in json.loads(result.stdout)["data"]["rows"]]


def test_the_dkb_export_books_each_rows_counterparty_never_the_account_holder(tmp_path: Path) -> None:
    body = DKB.read_text(encoding="utf-8")

    without = _import(tmp_path / "without", body, DKB_MAPPING)
    result = _import(tmp_path / "with", body, f"{DKB_MAPPING},{PAYER}", "--apply")

    # The account holder was the payee of every incoming row.
    assert _payees(without) == ["Example Grocer", "Erika Example"]
    assert _payees(result) == ["Example Grocer", "Example Employer GmbH"]
    ledger = (tmp_path / "with" / "main.bean").read_text(encoding="utf-8")
    assert '2026-01-15 ! "Example Grocer" "Card purchase 0001"' in ledger
    assert '2026-01-28 ! "Example Employer GmbH" "Salary January"' in ledger
    assert "Erika Example" not in ledger


def test_rules_match_who_paid_an_incoming_row(tmp_path: Path) -> None:
    rules = tmp_path / "rules.toml"
    rules.write_text('[[rule]]\nmatch = "example employer"\naccount = "Income:Salary"\n', encoding="utf-8")

    result = _import(
        tmp_path, DKB.read_text(encoding="utf-8"), f"{DKB_MAPPING},{PAYER}", "--rules", str(rules), "--apply"
    )

    assert result.returncode == 0, result.stderr
    ledger = (tmp_path / "main.bean").read_text(encoding="utf-8")
    assert re.search(r"^  Income:Salary +-1500\.00 EUR$", ledger, re.MULTILINE)


def test_the_direction_is_the_posted_one(tmp_path: Path) -> None:
    """A zero row keeps who was paid; under `sign=ledger` a negative cell is money in."""
    body = (
        "Datum;Von;An;Text;Betrag\n"
        "01.02.26;Example Employer GmbH;Example Grocer;Zero;0,00\n"
        "02.02.26;Example Employer GmbH;Example Grocer;Out;12,34\n"
        "03.02.26;Example Employer GmbH;Example Grocer;In;-5,00\n"
    )

    result = _import(tmp_path, body, "date=Datum,amount=Betrag,payee=An,payer=Von,narration=Text,sign=ledger")

    assert _payees(result) == ["Example Grocer", "Example Grocer", "Example Employer GmbH"]


def test_a_blank_payer_cell_leaves_an_incoming_row_without_a_payee(tmp_path: Path) -> None:
    body = "Datum;Von;An;Text;Betrag\n01.02.26;;Erika Example;Interest;0,12\n"

    result = _import(tmp_path, body, "date=Datum,amount=Betrag,payee=An,payer=Von,narration=Text")

    assert _payees(result) == [None]


def test_payer_without_payee_is_refused_and_nothing_is_written(tmp_path: Path) -> None:
    result = _import(
        tmp_path,
        DKB.read_text(encoding="utf-8"),
        "skip=4,date=Buchungsdatum,amount=Betrag (€),payer=Zahlungspflichtige*r,narration=Verwendungszweck",
        "--apply",
    )

    assert result.returncode == 2, result.stdout
    message = json.loads(result.stderr)["error"]["message"]
    assert message.startswith("--csv payer=Column needs payee=Column")
    assert (tmp_path / "main.bean").read_text(encoding="utf-8") == LEDGER

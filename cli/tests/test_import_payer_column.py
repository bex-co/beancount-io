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
    if not (home / "main.bean").exists():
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


def _statuses(result: subprocess.CompletedProcess[str]) -> list[tuple[str, str | None]]:
    assert result.returncode == 0, result.stderr
    return [(row["status"], row["payee"]) for row in json.loads(result.stdout)["data"]["rows"]]


def _reimported(home: Path, first: str, then: str, body: str | None = None) -> tuple[str, list[tuple[str, str | None]]]:
    """Import the DKB export under `first`, then preview and apply `then`; the ledger between, and the preview."""
    body = body if body is not None else DKB.read_text(encoding="utf-8")
    assert _import(home, body, first, "--apply").returncode == 0
    before = (home / "main.bean").read_text(encoding="utf-8")
    preview = _statuses(_import(home, body, then))
    applied = _import(home, body, then, "--apply")
    assert applied.returncode == 0, applied.stderr
    return before, preview


def test_switching_an_import_to_payer_keeps_its_earlier_rows_ids(tmp_path: Path) -> None:
    """The salary imported under `payee=` alone is not booked again under who paid (w1/571)."""
    before, preview = _reimported(tmp_path, DKB_MAPPING, f"{DKB_MAPPING},{PAYER}")

    assert preview == [("duplicate", "Example Grocer"), ("duplicate", "Example Employer GmbH")]
    assert (tmp_path / "main.bean").read_text(encoding="utf-8") == before


def test_a_row_only_in_the_newer_export_is_new_under_who_paid(tmp_path: Path) -> None:
    body = DKB.read_text(encoding="utf-8")
    refund = '"30.01.26";"30.01.26";"Gebucht";"Example Shop";"Erika Example";"Refund 0002";"Eingang";"DE00";"9,99"'
    newer = f'{body}{refund};"";"";""\n'
    assert _import(tmp_path, body, DKB_MAPPING, "--apply").returncode == 0

    preview = _statuses(_import(tmp_path, newer, f"{DKB_MAPPING},{PAYER}"))
    applied = _import(tmp_path, newer, f"{DKB_MAPPING},{PAYER}", "--apply")

    assert preview == [
        ("duplicate", "Example Grocer"),
        ("duplicate", "Example Employer GmbH"),
        ("new", "Example Shop"),
    ]
    assert applied.returncode == 0, applied.stderr
    ledger = (tmp_path / "main.bean").read_text(encoding="utf-8")
    assert ledger.count("Salary January") == 1
    assert '2026-01-30 ! "Example Shop" "Refund 0002"' in ledger


def test_an_import_made_with_payer_skips_every_row_on_its_own_reimport(tmp_path: Path) -> None:
    payer = f"{DKB_MAPPING},{PAYER}"
    before, preview = _reimported(tmp_path, payer, payer)

    assert preview == [("duplicate", "Example Grocer"), ("duplicate", "Example Employer GmbH")]
    assert (tmp_path / "main.bean").read_text(encoding="utf-8") == before


def test_the_account_holders_own_transfer_in_keeps_the_entry_its_id_names(tmp_path: Path) -> None:
    """Read under `payee=`, a new row ahead of it in the export has its id; the row stays new."""
    mapping = "date=Datum,amount=Betrag,payee=An,payer=Von,narration=Text"
    own = "01.02.26;Erika Example;Erika Example;Transfer;50,00\n"
    newer = f"Datum;Von;An;Text;Betrag\n01.02.26;Example Employer GmbH;Erika Example;Transfer;50,00\n{own}"
    assert _import(tmp_path, f"Datum;Von;An;Text;Betrag\n{own}", mapping, "--apply").returncode == 0

    preview = _statuses(_import(tmp_path, newer, mapping))
    applied = _import(tmp_path, newer, mapping, "--apply")

    assert preview == [("new", "Example Employer GmbH"), ("duplicate", "Erika Example")]
    assert applied.returncode == 0, applied.stderr
    ledger = (tmp_path / "main.bean").read_text(encoding="utf-8")
    assert ledger.count('"Erika Example" "Transfer"') == 1
    assert ledger.count('"Example Employer GmbH" "Transfer"') == 1


def test_a_blank_payee_cell_finds_the_one_description_id(tmp_path: Path) -> None:
    body = "Datum;Von;An;Text;Betrag\n01.02.26;Example Bank;;Interest;0,12\n"

    before, preview = _reimported(
        tmp_path,
        "date=Datum,amount=Betrag,payee=An,narration=Text",
        "date=Datum,amount=Betrag,payee=An,payer=Von,narration=Text",
        body,
    )

    assert preview == [("duplicate", "Example Bank")]
    assert (tmp_path / "main.bean").read_text(encoding="utf-8") == before


def test_a_description_with_a_bar_is_compared_with_the_payee_it_was_written_with(tmp_path: Path) -> None:
    """A `|` makes an id compare payee and narration too (w5/900): the earlier entry's payee is the `payee=` cell."""
    body = "Datum;Von;An;Text;Betrag\n01.02.26;Example Employer GmbH;Erika Example;Salary | February;1500,00\n"
    mapping = "date=Datum,amount=Betrag,payee=An,narration=Text"

    before, preview = _reimported(tmp_path, mapping, f"{mapping},payer=Von", body)

    assert preview == [("duplicate", "Example Employer GmbH")]
    assert (tmp_path / "main.bean").read_text(encoding="utf-8") == before

"""The register and capital gains name a lot's label, as `list transaction` does (w1/407).

A label (`{100.00 USD, "grant-1"}`) is how Beancount tells apart lots with
the same cost and date, such as two RSU grants vested on one day. The
register's COST and capital gains' ACQUIRED showed only cost and date, so
the two sales printed as identical rows in text, `--json` and CSV.
"""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path
from typing import Any

import pytest

from tests.report_helpers import bea, write_ledger

# The note's repro: one sale from each of two grants vested the same day.
GRANTS = """\
option "operating_currency" "USD"
2024-01-01 open Assets:Cash USD
2024-01-01 open Assets:Broker
2024-01-01 open Income:Gains USD
2024-01-01 open Income:Comp USD

2024-02-01 * "Vest grant-1"
  Assets:Broker  2 HOOL {100.00 USD, "grant-1"}
  Income:Comp  -200.00 USD

2024-02-01 * "Vest grant-2"
  Assets:Broker  2 HOOL {100.00 USD, "grant-2"}
  Income:Comp  -200.00 USD

2024-03-01 * "Sell"
  Assets:Broker  -1 HOOL {"grant-1"} @ 120.00 USD
  Assets:Broker  -1 HOOL {"grant-2"} @ 120.00 USD
  Assets:Cash  240.00 USD
  Income:Gains
"""

# A `"NONE"` account: the priced sale names only the cost, so its lot is the
# one held lot at that cost, label and all; line 20 is a sale without a price.
NONE_BOOKED = """\
option "operating_currency" "USD"
2024-01-01 open Assets:Cash USD
2024-01-01 open Assets:Broker HOOL "NONE"
2024-01-01 open Income:Gains USD
2024-01-01 open Income:Comp USD

2024-02-01 * "Vest grant-1"
  Assets:Broker  2 HOOL {100.00 USD, 2024-02-01, "grant-1"}
  Income:Comp  -200.00 USD

2024-02-01 * "Vest other"
  Assets:Broker  2 HOOL {90.00 USD, 2024-02-01}
  Income:Comp  -180.00 USD

2024-03-01 * "Sell by cost"
  Assets:Broker  -1 HOOL {100.00 USD} @ 120.00 USD
  Assets:Cash  120.00 USD
  Income:Gains  -20.00 USD

2024-03-02 * "Sell without price"
  Assets:Broker  -1 HOOL {100.00 USD, 2024-02-01, "grant-1"}
  Assets:Cash  110.00 USD
  Income:Gains  -10.00 USD
"""

UNLABELED = """\
option "operating_currency" "USD"
2024-01-01 open Assets:Cash USD
2024-01-01 open Assets:Broker
2024-01-01 open Income:Gains USD
2024-01-10 * "Buy"
  Assets:Broker  2 HOOL {100.00 USD}
  Assets:Cash
2024-03-01 * "Sell"
  Assets:Broker  -1 HOOL {100.00 USD} @ 120.00 USD
  Assets:Cash  120.00 USD
  Income:Gains
"""


def _out(tmp_path: Path, text: str, *args: str) -> str:
    ledger = write_ledger(tmp_path, text)
    proc = bea(["--file", str(ledger), "report", *args], tmp_path)
    assert proc.returncode == 0, proc.stderr
    return proc.stdout


def _data(tmp_path: Path, text: str, *args: str) -> dict[str, Any]:
    ledger = write_ledger(tmp_path, text)
    proc = bea(["--file", str(ledger), "--json", "report", *args], tmp_path)
    assert proc.returncode == 0, proc.stderr
    data: dict[str, Any] = json.loads(proc.stdout)["data"]
    return data


def _csv(tmp_path: Path, text: str, *args: str) -> list[dict[str, str]]:
    return list(csv.DictReader(io.StringIO(_out(tmp_path, text, *args, "--format", "csv"))))


def _with_label(label: str) -> str:
    """The grants ledger with grant-1's label replaced by `label`, spelled as a Beancount string."""
    spelled = '"' + label.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return GRANTS.replace('"grant-1"', spelled)


REGISTER = ("register", "Assets:Broker", "-x", "units")


def test_register_text_names_each_lot(tmp_path: Path) -> None:
    out = _out(tmp_path, GRANTS, *REGISTER)

    sells = [line for line in out.splitlines() if line.startswith("2024-03-01")]
    assert len(sells) == 2
    assert '-1 HOOL  100.00 USD (2024-02-01, "grant-1")  3 HOOL' in sells[0]
    assert '-1 HOOL  100.00 USD (2024-02-01, "grant-2")  2 HOOL' in sells[1]


def test_register_json_and_csv_carry_the_label(tmp_path: Path) -> None:
    rows = _data(tmp_path, GRANTS, *REGISTER)["rows"]
    assert [row["cost"] for row in rows[2:]] == [
        {"number": "100.00", "currency": "USD", "date": "2024-02-01", "label": "grant-1"},
        {"number": "100.00", "currency": "USD", "date": "2024-02-01", "label": "grant-2"},
    ]

    table = _csv(tmp_path, GRANTS, *REGISTER)
    assert [(row["narration"], row["cost_date"], row["cost_label"]) for row in table] == [
        ("Vest grant-1", "2024-02-01", "grant-1"),
        ("Vest grant-2", "2024-02-01", "grant-2"),
        ("Sell", "2024-02-01", "grant-1"),
        ("Sell", "2024-02-01", "grant-2"),
    ]


def test_capital_gains_text_names_each_lot(tmp_path: Path) -> None:
    out = _out(tmp_path, GRANTS, "capital-gains")

    sales = [line for line in out.splitlines() if line.startswith("2024-03-01")]
    assert len(sales) == 2
    assert 'HOOL       2024-02-01 "grant-1"  29 days (short)' in sales[0]
    assert 'HOOL       2024-02-01 "grant-2"  29 days (short)' in sales[1]


def test_capital_gains_json_and_csv_carry_the_label(tmp_path: Path) -> None:
    rows = _data(tmp_path, GRANTS, "capital-gains")["rows"]
    assert [(row["acquired"], row["label"]) for row in rows] == [("2024-02-01", "grant-1"), ("2024-02-01", "grant-2")]

    table = _csv(tmp_path, GRANTS, "capital-gains")
    assert [(row["acquired"], row["label"], row["gain"]) for row in table] == [
        ("2024-02-01", "grant-1", "20.00"),
        ("2024-02-01", "grant-2", "20.00"),
    ]


def test_a_none_booked_sale_by_cost_takes_the_named_lots_label(tmp_path: Path) -> None:
    data = _data(tmp_path, NONE_BOOKED, "capital-gains")
    assert [(row["sold"], row["acquired"], row["label"]) for row in data["rows"]] == [
        ("2024-03-01", "2024-02-01", "grant-1")
    ]
    # A reduction without a price names its lot the same way, in JSON and CSV.
    assert [(item["line"], item["acquired"], item["label"]) for item in data["unpriced_reductions"]] == [
        (20, "2024-02-01", "grant-1")
    ]
    unpriced = [row for row in _csv(tmp_path, NONE_BOOKED, "capital-gains") if row["unpriced_at"]]
    assert [(row["acquired"], row["label"]) for row in unpriced] == [("2024-02-01", "grant-1")]


@pytest.mark.parametrize(
    ("label", "spelled"),
    [('lot "A"', r'"lot \"A\""'), ("lot\\A", r'"lot\\A"')],
    ids=["quote", "backslash"],
)
def test_text_spells_the_label_as_list_transaction_does(tmp_path: Path, label: str, spelled: str) -> None:
    ledger_text = _with_label(label)

    assert f"(2024-02-01, {spelled})" in _out(tmp_path, ledger_text, *REGISTER)
    assert f"2024-02-01 {spelled}" in _out(tmp_path, ledger_text, "capital-gains")
    ledger = write_ledger(tmp_path, ledger_text)
    listed = bea(["--file", str(ledger), "list", "transaction", "--search", "Sell"], tmp_path)
    assert listed.returncode == 0, listed.stderr
    assert f"{{100.00 USD, 2024-02-01, {spelled}}}" in listed.stdout

    # JSON and CSV keep the label itself.
    assert _data(tmp_path, ledger_text, "capital-gains")["rows"][0]["label"] == label
    assert _csv(tmp_path, ledger_text, "capital-gains")[0]["label"] == label


def test_spreadsheet_safe_neutralizes_a_formula_label(tmp_path: Path) -> None:
    ledger_text = _with_label("=HYPERLINK(1)")

    assert _csv(tmp_path, ledger_text, "capital-gains")[0]["label"] == "=HYPERLINK(1)"
    safe = _csv(tmp_path, ledger_text, "capital-gains", "--spreadsheet-safe")
    assert safe[0]["label"] == "'=HYPERLINK(1)"
    register = _csv(tmp_path, ledger_text, *REGISTER, "--spreadsheet-safe")
    assert register[0]["cost_label"] == "'=HYPERLINK(1)"


def test_a_lot_without_a_label_reads_as_before(tmp_path: Path) -> None:
    register = _out(tmp_path, UNLABELED, *REGISTER)
    assert "-1 HOOL  100.00 USD (2024-01-10)  1 HOOL" in register
    assert '"' not in register

    gains = _out(tmp_path, UNLABELED, "capital-gains")
    assert "HOOL       2024-01-10  51 days (short)" in gains
    assert '"' not in gains

    assert _data(tmp_path, UNLABELED, *REGISTER)["rows"][1]["cost"]["label"] is None
    assert _data(tmp_path, UNLABELED, "capital-gains")["rows"][0]["label"] is None
    assert [row["cost_label"] for row in _csv(tmp_path, UNLABELED, *REGISTER)] == ["", ""]
    assert [row["label"] for row in _csv(tmp_path, UNLABELED, "capital-gains")] == [""]

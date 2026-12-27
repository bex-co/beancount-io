"""Capital Gains says which accounts to ask for when `--account` names the gain's or the cash's (w1/768).

The filter selects the account that held what was sold. For `Income:Gains:Taxable`,
which had booked 500.00 USD of gains, the report said `No sales.` with
`account_filter_empty: false`, as it does for a year without any.
"""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path
from typing import Any

import pytest

from bea_engine import report
from tests.report_helpers import bea, write_ledger

LEDGER = """\
2023-01-01 custom "fava-option" "fiscal-year-end" "03-31"
2023-01-01 open Assets:Bank
2023-01-01 open Assets:Broker
2023-01-01 open Assets:IRA
2023-01-01 open Assets:Moved
2023-01-01 open Income:Gains:Taxable
2023-01-01 open Income:Gains:Retirement
2023-01-01 open Income:Dividends
2023-01-01 open Income:Salary
2023-01-01 open Expenses:Fees
2023-01-01 open Expenses:Losses
2023-01-01 open Equity:Opening

2023-01-02 * "Opening"
  Assets:Broker   40 VTI {100.00 USD}
  Assets:IRA      20 VTI {100.00 USD}
  Assets:IRA       5 BND {60.00 USD}
  Equity:Opening

2024-02-01 * "Pay"
  Assets:Bank   900.00 USD
  Income:Salary

2024-02-02 * "A transfer, no sale"
  Assets:Broker   -2 VTI {100.00 USD, 2023-01-02}
  Assets:Moved     2 VTI {100.00 USD, 2023-01-02}

2024-02-03 * "A split beside a dividend, no sale"
  Assets:IRA      -5 BND {60.00 USD, 2023-01-02}
  Assets:IRA      10 BND {30.00 USD, 2023-01-02}
  Assets:IRA       4.00 USD
  Income:Dividends

2024-03-01 * "A sale with a fee"
  Assets:Broker  -10 VTI {100.00 USD, 2023-01-02} @ 150.00 USD
  Assets:Bank   1490.00 USD
  Expenses:Fees   10.00 USD
  Income:Gains:Taxable

2024-06-04 * "A sale inside the IRA"
  Assets:IRA     -10 VTI {100.00 USD, 2023-01-02} @ 151.00 USD
  Assets:IRA    1510.00 USD
  Income:Gains:Retirement

2025-03-03 * "A sale without its price"
  Assets:Broker   -4 VTI {100.00 USD, 2023-01-02}
  Assets:Bank    640.00 USD
  Income:Gains:Taxable

2025-06-02 * "A sale at a loss"
  Assets:IRA      -1 VTI {100.00 USD, 2023-01-02} @ 90.00 USD
  Assets:IRA      90.00 USD
  Expenses:Losses

2026-01-05 * "The sale inside the IRA is undone"
  Assets:IRA      10 VTI {100.00 USD, 2023-01-02} @ 151.00 USD
  Assets:IRA   -1510.00 USD
  Income:Gains:Retirement
"""

SALES, UNPRICED = "Sales", "Lot reductions without a price"
BOTH = "Sales and lot reductions without a price"


def _line(account: str, what: str, holders: str) -> str:
    return (
        f"No sales from {account}: --account selects the account that held what was sold. "
        f"{what} that post to {account} are listed under {holders}."
    )


def _answer(ledger: Path, **options: str) -> dict[str, Any]:
    return report.answer(ledger, "capital-gains", **options)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("options", "what", "holders"),
    [
        ({"account": "Income:Gains:Taxable", "time": "2024"}, SALES, ["Assets:Broker"]),
        ({"account": "Income:Gains:Taxable", "time": "2025"}, UNPRICED, ["Assets:Broker"]),
        ({"account": "Income:Gains:Taxable"}, BOTH, ["Assets:Broker"]),
        ({"account": "Income", "time": "2024"}, SALES, ["Assets:Broker", "Assets:IRA"]),
        ({"account": "Income:Gains", "time": "FY2024"}, SALES, ["Assets:Broker"]),
        ({"account": "Income:Gains", "from_date": "2024-06-04", "to_date": "2024-06-04"}, SALES, ["Assets:IRA"]),
        ({"account": "gains:(taxable|other)", "time": "2024"}, SALES, ["Assets:Broker"]),
        ({"account": "Assets:Bank", "time": "2024"}, SALES, ["Assets:Broker"]),
        ({"account": "Expenses:Fees"}, SALES, ["Assets:Broker"]),
        ({"account": "Expenses:Losses"}, SALES, ["Assets:IRA"]),
        ({"account": "Income:Gains", "time": "2026"}, SALES, ["Assets:IRA"]),
    ],
    ids=str,
)
def test_an_account_the_sales_post_to_names_those_that_held_the_lots(
    tmp_path: Path, options: dict[str, str], what: str, holders: list[str]
) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    answer = _answer(ledger, **options)
    assert (answer["rows"], answer["unpriced_reductions"], answer["account_filter_empty"]) == ([], [], False)
    assert answer["warnings"] == [_line(options["account"], what, " and ".join(holders))]
    # Each account it names has what the line says it has.
    for holder in holders:
        asked = _answer(ledger, **{**options, "account": holder})
        assert (asked["rows"] or what == UNPRICED) and (asked["unpriced_reductions"] or what == SALES)
        assert asked["warnings"] == []


@pytest.mark.parametrize(
    ("options", "listed"),
    [
        ({}, 5),
        ({"account": "Assets:Broker", "time": "2024"}, 1),
        ({"account": "Assets:Broker", "time": "2025"}, 1),
        # A filter that finds a sale answers with it, whatever else it matches.
        ({"account": "Broker|Gains", "time": "2024"}, 1),
        ({"account": "Broker|Losses", "time": "2025"}, 1),
        ({"account": "Assets", "time": "2024"}, 2),
        # Held lots, and sold none in the period.
        ({"account": "Assets:IRA", "time": "2023"}, 0),
        ({"account": "Income:Gains:Taxable", "time": "2023"}, 0),
        ({"account": "Income:Gains:Taxable", "from_date": "2024-03-02", "to_date": "2025-03-02"}, 0),
        # Took part in a transfer, in a split, in no entry with a lot, and matches nothing.
        ({"account": "Assets:Moved"}, 0),
        ({"account": "Income:Dividends"}, 0),
        ({"account": "Income:Salary"}, 0),
        ({"account": "Income:Gains:Taxible"}, 0),
    ],
    ids=str,
)
def test_an_answer_with_sales_or_without_any_behind_it_warns_of_nothing(
    tmp_path: Path, options: dict[str, str], listed: int
) -> None:
    answer = _answer(write_ledger(tmp_path, LEDGER), **options)
    assert (len(answer["rows"]) + len(answer["unpriced_reductions"]), answer["warnings"]) == (listed, [])


def test_text_json_and_csv_carry_the_line(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    argv = ["--file", str(ledger), "report", "capital-gains", "-t", "2024", "-a", "Income:Gains:Taxable"]
    line = _line("Income:Gains:Taxable", SALES, "Assets:Broker")

    text = bea(argv, tmp_path)
    assert (text.returncode, text.stderr) == (0, "")
    assert text.stdout.splitlines()[3:] == [line]

    data = json.loads(bea(["--json", *argv], tmp_path).stdout)["data"]
    assert (data["rows"], data["warnings"], data["account_filter_empty"]) == ([], [line], False)

    table = bea([*argv, "--format", "csv"], tmp_path)
    assert (table.returncode, table.stderr) == (0, line + "\n")
    assert len(list(csv.reader(io.StringIO(table.stdout)))) == 1

    saved = bea([*argv, "-o", "gains.csv"], tmp_path)
    assert (saved.returncode, saved.stdout, saved.stderr) == (0, "", line + "\n")
    assert (tmp_path / "gains.csv").read_text() == table.stdout

    # A bare `No sales.` where there were none.
    quiet = bea([*argv[:-1], "Income:Salary"], tmp_path)
    assert (quiet.returncode, quiet.stderr, quiet.stdout.splitlines()[3:]) == (0, "", ["No sales."])


def test_a_control_character_in_the_filter_stays_inert(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    proc = bea(["--file", str(ledger), "report", "capital-gains", "-a", "Taxable|\x1bK"], tmp_path)
    assert proc.returncode == 0 and "\x1b" not in proc.stdout
    assert r"No sales from Taxable|\x1bK: " in proc.stdout


@pytest.mark.parametrize(
    ("count", "listed"),
    [
        (3, "Aktywa:Łódź1, Aktywa:Łódź2 and Aktywa:Łódź3"),
        (5, "Aktywa:Łódź1, Aktywa:Łódź2, Aktywa:Łódź3, Aktywa:Łódź4 and Aktywa:Łódź5"),
        (
            7,
            "Aktywa:Łódź1, Aktywa:Łódź2, Aktywa:Łódź3, Aktywa:Łódź4, Aktywa:Łódź5 and 2 more "
            "(leave out --account to list them all)",
        ),
    ],
)
def test_the_accounts_named_are_bounded_and_keep_their_own_names(tmp_path: Path, count: int, listed: str) -> None:
    text = (
        'option "name_assets" "Aktywa"\noption "name_income" "Dochód"\n'
        "2023-01-01 open Aktywa:Bank\n2023-01-01 open Dochód:Zyski\n"
    )
    for number in range(count, 0, -1):
        text += (
            f'2023-01-01 open Aktywa:Łódź{number}\n2023-01-02 * "Buy"\n  Aktywa:Łódź{number}  1 VTI {{100.00 USD}}\n'
            f'  Aktywa:Bank\n2024-01-0{number} * "Sell"\n  Aktywa:Łódź{number}  -1 VTI {{}} @ 150.00 USD\n'
            "  Aktywa:Bank  150.00 USD\n  Dochód:Zyski\n"
        )
    ledger = write_ledger(tmp_path, text)
    for account in ("Dochód", "Dochód:Zyski"):
        assert _answer(ledger, account=account)["warnings"] == [_line(account, SALES, listed)]

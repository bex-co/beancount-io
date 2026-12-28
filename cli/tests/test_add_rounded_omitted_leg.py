"""An omitted amount Beancount rounded coarser than the entry is written says so (w1/657).

`12.34 USD` and `2.5 USD` with `Assets:Checking` left open took 14.8 from
checking, not 14.84, with exit 0 and `warnings: []`; only a later balance
assertion showed it. Rounding the entry asks for, to the cent, stays quiet.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from beancount import loader
from beancount.core.data import Transaction

from bea_engine.ledger.rounded_legs import rounded_leg_notes
from tests.test_uncosted_sale_refused import _bea

LEDGER = """2024-01-01 open Assets:Checking
2024-01-01 open Assets:Cash
2024-01-01 open Assets:Broker "FIFO"
2024-01-01 open Expenses:Food
2024-01-01 open Expenses:Tips
2024-01-01 open Income:Gains
2024-01-01 open Equity:Opening

2024-01-02 * "Lots"
  Assets:Broker  10 AAA {64.31 USD}
  Assets:Broker  100 FUND {31.2345 USD}
  Equity:Opening
"""
DINNER = ("Expenses:Food 12.34 USD", "Expenses:Tips 2.5 USD", "Assets:Checking")
DINNER_NOTE = (
    "Beancount rounded the omitted Assets:Checking amount to -14.8 USD because 2.5 USD is written to one decimal "
    "place; the exact amount is -14.84 USD. Write 2.50 USD, or give Assets:Checking its amount."
)
SALE = ("Assets:Broker -1 AAA {} @ 85.3 USD", "Assets:Cash 85.3 USD", "Income:Gains")


def _add(ledger: Path, *postings: str, json_output: bool = True) -> tuple[str, str]:
    args = ["--json"] if json_output else []
    args += ["--file", str(ledger), "add", "transaction", "Dinner", "--date", "2024-05-01"]
    for posting in postings:
        args += ["-p", posting]
    result = _bea(ledger.parent, *args)
    assert result.returncode == 0, result.stdout + result.stderr
    return result.stdout, result.stderr


def _notes(*postings: str, options: str = "") -> list[str]:
    body = "".join(f"  {posting}\n" for posting in postings)
    entries, errors, options_map = loader.load_string(f'{options}{LEDGER}\n2024-05-01 * "Entry"\n{body}')
    assert not errors
    entry = next(entry for entry in entries if isinstance(entry, Transaction) and entry.narration == "Entry")
    return rounded_leg_notes(entry, options_map)


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(LEDGER)
    return path


def test_the_warning_is_printed_and_the_entry_written_as_typed(ledger: Path) -> None:
    out, err = _add(ledger, *DINNER, json_output=False)

    assert " ".join(err.split()) == DINNER_NOTE
    assert "Added 1 transaction" in out
    written = ledger.read_text()
    assert "2.5 USD" in written
    assert "2.50" not in written
    assert written.rstrip().endswith("Assets:Checking")


def test_json_carries_the_warning(ledger: Path) -> None:
    out, _ = _add(ledger, *DINNER)
    assert json.loads(out)["data"]["warnings"] == [DINNER_NOTE]


def test_a_sale_names_its_gains_leg(ledger: Path) -> None:
    (warning,) = json.loads(_add(ledger, *SALE)[0])["data"]["warnings"]
    assert "omitted Income:Gains amount to -21.0 USD because 85.3 USD" in warning
    assert "the exact amount is -20.99 USD. Write 85.30 USD" in warning


@pytest.mark.parametrize("partial", [False, True])
def test_a_bulk_row_is_named(ledger: Path, partial: bool) -> None:
    def row(tip: str, day: str = "2024-05-01") -> dict[str, object]:
        amounts = {"Expenses:Food": "12.34 USD", "Expenses:Tips": tip, "Assets:Checking": None}
        postings = [{"account": name, **({"amount": amount} if amount else {})} for name, amount in amounts.items()]
        return {"date": day, "narration": "Dinner", "postings": postings}

    rows = [row("2.50 USD"), row("2.5 USD"), row("2 USD")]
    if partial:
        rows.insert(0, row("2.5 USD", day="never"))
    source = ledger.parent / "rows.json"
    source.write_text(json.dumps(rows))
    flags = ["--partial"] if partial else []

    result = _bea(ledger.parent, "--file", str(ledger), "add", "transactions", "--from", str(source), *flags)

    assert result.returncode == (1 if partial else 0), result.stdout + result.stderr
    text = " ".join(result.stderr.split())
    assert f"Row {3 if partial else 2}: {DINNER_NOTE}" in text
    assert text.count("Beancount rounded") == 1


@pytest.mark.parametrize(
    ("postings", "said"),
    [
        (
            [*(f"Expenses:Food {price} USD" for price in ("3.99", "4.49", "1.29", "2.5")), "Assets:Checking"],
            "to -12.3 USD because 2.5 USD is written to one decimal place; the exact amount is -12.27 USD. Write 2.50 ",
        ),
        (
            ["Expenses:Food 12.34 USD", "Expenses:Tips 2.5 USD", "Expenses:Tips 3.5 USD", "Assets:Checking"],
            "because 2.5 USD and 3.5 USD are written to one decimal place; the exact amount is -18.34 USD. "
            "Write 2.50 USD and 3.50 USD, or give",
        ),
        # Crypto precision: the network fee must not round the coins.
        (
            ["Assets:Cash 0.12345678 BTC", "Expenses:Tips 0.0001 BTC", "Assets:Checking"],
            "to -0.1236 BTC because 0.0001 BTC is written to 4 decimal places; the exact amount is -0.12355678 BTC. "
            "Write 0.00010000 BTC, or",
        ),
        # A purchase with a one-decimal commission is off by cents too.
        (
            ["Assets:Broker 3 AAA {64.31 USD}", "Expenses:Tips 2.5 USD", "Assets:Checking"],
            "to -195.4 USD because 2.5 USD is written to one decimal place; the exact amount is -195.43 USD.",
        ),
        (
            ["Assets:Broker 3 AAA {{100.01 USD}}", "Expenses:Tips 2.5 USD", "Assets:Checking"],
            "the exact amount is -102.51 USD.",
        ),
    ],
)
def test_a_leg_that_is_off_is_noted(postings: list[str], said: str) -> None:
    (note,) = _notes(*postings)
    assert said in note


@pytest.mark.parametrize(
    "postings",
    [
        ["Expenses:Food 12.34 USD", "Expenses:Tips 2.50 USD", "Assets:Checking"],
        ["Expenses:Food 12.34 USD", "Expenses:Tips 2 USD", "Assets:Checking"],
        ["Expenses:Food 12.34 USD", "Expenses:Tips 2.5 USD", "Assets:Checking -14.84 USD"],
        # One decimal throughout, and a sum one decimal holds exactly.
        ["Expenses:Food 12.3 USD", "Expenses:Tips 2.5 USD", "Assets:Checking"],
        ["Expenses:Food 12.30 USD", "Expenses:Tips 2.5 USD", "Assets:Checking"],
        # A foreign amount at a rate, rounded to the cents beside it.
        ["Expenses:Food 80.00 EUR @ 1.0937 USD", "Expenses:Tips 5.00 USD", "Assets:Checking"],
        ["Expenses:Food 12.34 USD @ 149.875 JPY", "Expenses:Tips 200 JPY", "Assets:Checking"],
        ["Expenses:Food 7.00 EUR @@ 7.61 USD", "Expenses:Tips 5.00 USD", "Assets:Checking"],
        # The 28-digit residue of a total cost.
        ["Assets:Broker 3 VTI {{1000.00 USD}}", "Assets:Checking"],
        ["Assets:Broker 3 VTI {{1000.00 USD}}", "Expenses:Tips 2.5 USD", "Assets:Checking"],
        # A fund's four-decimal price is meant to be rounded to the cent.
        ["Assets:Broker 1.234 FUND {31.2345 USD}", "Expenses:Tips 4.95 USD", "Assets:Checking"],
        ["Assets:Broker -1.234 FUND {} @ 33.4567 USD", "Assets:Cash 41.29 USD", "Income:Gains"],
    ],
)
def test_an_ordinary_leg_is_quiet(postings: list[str]) -> None:
    assert _notes(*postings) == []


def test_the_ledgers_own_tolerance_options_decide() -> None:
    mills = ("Expenses:Food 12.3456 USD", "Assets:Checking")
    assert _notes(*mills, options='option "inferred_tolerance_default" "*:0.005"\n') == []
    assert _notes(*DINNER, options='option "inferred_tolerance_default" "*:0.005"\n') == [DINNER_NOTE]
    assert _notes(*DINNER, options='option "use_precise_interpolation" "TRUE"\n') == []

    bought = ("Assets:Broker 10.5 VTI {100.33 USD}", "Assets:Checking")
    assert _notes(*bought, options='option "infer_tolerance_from_cost" "TRUE"\n') == [
        "Beancount rounded the omitted Assets:Checking amount to -1053 USD because of the ledger's tolerance options; "
        "the exact amount is -1053.465 USD. Give Assets:Checking its amount."
    ]


def test_an_entry_added_to_an_included_file_warns_too(ledger: Path) -> None:
    (ledger.parent / "more.bean").write_text("")
    ledger.write_text(f'include "more.bean"\n{LEDGER}')
    args = ["--json", "--file", str(ledger), "add", "transaction", "Dinner", "--into", str(ledger.parent / "more.bean")]
    result = _bea(ledger.parent, *args, "--date", "2024-05-01", *(arg for leg in DINNER for arg in ("-p", leg)))
    assert json.loads(result.stdout)["data"]["warnings"] == [DINNER_NOTE]

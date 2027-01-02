"""An update never moves a review leg onto the entry's own source account (w1/328).

`--account Assets:Checking` on a row imported from Assets:Checking moved the
`Expenses:Uncategorized` leg there: the entry posted `+5` and `-5` to one
account, exited 0 and passed `check`, and the charge was gone from the
balance. `bea import` already refuses a counter account equal to its source
(w5/468); the review queue's other door now does too.

Only what cancels out is refused (w1/801). A stock split, an exchange and a
purchase with the account's own cash post to one account rightly, and a leg of
one typed at a wrong account has to come back to it.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from beancount.core.inventory import Inventory

from bea_engine import managed_load, protocol
from bea_engine.ledger import checks, updating
from tests.test_import_source_facts import _bea

LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Uncategorized USD
2026-01-01 open Equity:Opening USD
2026-01-02 * "open"
  Assets:Checking  100.00 USD
  Equity:Opening
2026-07-01 ! "Mystery 1"
  import-id: "id-1"
  Expenses:Uncategorized  5.00 USD
  Assets:Checking
2026-07-02 ! "Mystery 2"
  import-id: "id-2"
  Expenses:Uncategorized  7.00 USD
  Assets:Checking
2026-07-03 ! "Split"
  import-id: "id-3"
  Expenses:Food  3.00 USD
  Expenses:Uncategorized  5.00 USD
  Assets:Checking
"""

REASON = "would post against its own source and cancel out. Name the account its money goes to or comes from."


def _checking(tmp_path: Path) -> str:
    totals = _bea(tmp_path, "query", "SELECT sum(number) WHERE account = 'Assets:Checking'")
    return json.loads(totals.stdout)["data"]["rows"][0][0]


@pytest.mark.parametrize(
    "account", ["Assets:Checking", "Expenses:Uncategorized=Assets:Checking"], ids=["bare", "old-new"]
)
@pytest.mark.parametrize("apply", [False, True], ids=["preview", "apply"])
def test_the_single_form_refuses_and_writes_nothing(tmp_path: Path, account: str, apply: bool) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    args = ["update", "transaction", "--id", "id-1", "--account", account, "--flag", "*"]

    completed = _bea(tmp_path, *args, *(["--apply"] if apply else []))

    assert completed.returncode == 2, completed.stderr
    message = json.loads(completed.stderr)["error"]["message"]
    assert f"{ledger}:9 already posts to Assets:Checking" in message
    assert REASON in message
    assert message.endswith("Nothing was written.")
    assert ledger.read_text() == LEDGER
    assert _checking(tmp_path) == "80.00"


def test_a_batch_rejects_only_the_cancelling_row(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    (tmp_path / "queue.csv").write_text("id,account,flag\nid-2,Assets:Checking,*\nid-1,Expenses:Food,*\n")

    applied = _bea(tmp_path, "update", "transactions", "--from", str(tmp_path / "queue.csv"), "--apply")

    assert applied.returncode == 1, applied.stderr
    result = json.loads(applied.stderr)["error"]["result"]
    assert result["written_rows"] == [1]
    assert result["rejected_rows"] == [0]
    assert REASON in result["rows"][0]["reason"]
    assert "Nothing was written" not in result["rows"][0]["reason"]
    assert '2026-07-02 ! "Mystery 2"\n  import-id: "id-2"\n  Expenses:Uncategorized  7.00 USD' in ledger.read_text()
    assert '2026-07-01 * "Mystery 1"\n  import-id: "id-1"\n  Expenses:Food             5.00 USD' in ledger.read_text()
    assert _checking(tmp_path) == "80.00"


def test_merging_into_another_leg_beside_the_source_still_writes(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)

    applied = _bea(tmp_path, "update", "transaction", "--id", "id-3", "--account", "Expenses:Food", "--apply")

    assert applied.returncode == 0, applied.stderr
    assert json.loads(applied.stdout)["data"]["written"] == 1
    assert "  Expenses:Food  3.00 USD\n  Expenses:Food             5.00 USD\n  Assets:Checking\n" in ledger.read_text()
    assert _checking(tmp_path) == "80.00"


OPENS = """option "operating_currency" "USD"
2024-01-01 open Assets:Alpha
2024-01-01 open Assets:Beta
2024-01-01 open Assets:Usd USD
2024-01-01 open Assets:Fifo "FIFO"
2024-01-01 open Expenses:Uncategorized
2024-01-01 open Expenses:Fees
2024-01-01 open Income:Gains
2024-01-01 open Equity:Opening
2025-01-02 * "Opening"
  Assets:Alpha   100 ACME {60.00 USD, 2024-03-03}
  Assets:Alpha   50 ACME {70.00 USD, 2024-04-04}
  Assets:Beta    100 ACME {60.00 USD, 2024-03-03}
  Assets:Fifo    100 ACME {60.00 USD, 2024-03-03}
  Assets:Fifo    50 ACME {70.00 USD, 2024-04-04}
  Assets:Alpha   50000.00 USD
  Assets:Beta    50000.00 USD
  Assets:Alpha   50000.00 EUR
  Assets:Usd     5000.00 USD
  Equity:Opening
"""
#: The line of an entry's header below `OPENS`.
HEADER = OPENS.count("\n") + 1

SPLIT = ["Assets:Alpha -100 ACME {60.00 USD, 2024-03-03}", "[Assets:Beta] 200 ACME {30.00 USD, 2024-03-03}"]

# Entries on one account, each leg in brackets typed at the account they name.
LEAVES_SOMETHING = {
    "split": SPLIT,
    "split, the shares out": [
        "[Assets:Beta] -100 ACME {60.00 USD, 2024-03-03}",
        "Assets:Alpha 200 ACME {30.00 USD, 2024-03-03}",
    ],
    "split, total cost": ["Assets:Alpha -100 ACME {60.00 USD}", "[Assets:Beta] 200 ACME {{6000.00 USD, 2024-03-03}}"],
    "split, cost left out": ["Assets:Alpha -100 ACME {60.00 USD}", "[Assets:Beta] 200 ACME {2024-03-03}"],
    "split in two lots": [
        "Assets:Alpha -50 ACME {70.00 USD}",
        "Assets:Alpha 50 ACME {35.00 USD, 2024-04-04}",
        "[Assets:Beta] 50 ACME {35.00 USD, 2024-04-04}",
    ],
    "ticker": ["Assets:Alpha -50 ACME {70.00 USD}", "[Expenses:Uncategorized] 50 ACMX {70.00 USD, 2024-04-04}"],
    "lots merged at their average": [
        "Assets:Alpha -50 ACME {60.00 USD}",
        "Assets:Alpha -50 ACME {60.00 USD}",
        "Assets:Alpha -50 ACME {70.00 USD}",
        "[Assets:Beta] 150 ACME {{9500.00 USD, 2024-03-03}}",
    ],
    "return of capital": [
        "Assets:Alpha -100 ACME {60.00 USD}",
        "[Assets:Beta] 100 ACME {58.00 USD, 2024-03-03}",
        "Assets:Alpha 200.00 USD",
    ],
    "another date": ["Assets:Alpha -50 ACME {70.00 USD}", "[Assets:Beta] 50 ACME {70.00 USD, 2024-02-02}"],
    "the entry's own date": ["Assets:Alpha -50 ACME {70.00 USD}", "[Assets:Beta] 50 ACME {2026-02-02, 70.00 USD}"],
    "a label": ["Assets:Alpha -50 ACME {70.00 USD}", '[Assets:Beta] 50 ACME {70.00 USD, 2024-04-04, "x"}'],
    "the lot out is found in its account": [
        "[Expenses:Uncategorized] -50 ACME {70.00 USD}",
        "Assets:Alpha 50 ACME {70.00 USD, 2026-02-02}",
    ],
    "exchange": ["Assets:Alpha -540.00 USD", "[Expenses:Uncategorized] 500.00 EUR @ 1.08 USD"],
    "exchange, total price": ["Assets:Alpha -540.00 USD", "[Expenses:Uncategorized] 500.00 EUR @@ 540.00 USD"],
    "exchange, no amount": ["[Expenses:Uncategorized] 500.00 EUR @ 1.08 USD", "Assets:Alpha"],
    "exchange, no amount on the moved leg": ["Assets:Alpha 500.00 EUR @ 1.08 USD", "[Expenses:Uncategorized]"],
    "purchase": ["[Assets:Beta] 10 VTI {250.00 USD}", "Assets:Alpha -2500.00 USD"],
    "purchase, no amount": ["[Assets:Beta] 10 VTI {250.00 USD}", "Assets:Alpha"],
    "sale at cost": ["Assets:Alpha -50 ACME {70.00 USD}", "[Expenses:Uncategorized] 3500.00 USD"],
    "a fee netted from what arrived": ["Assets:Alpha -1.5 ETH @@ 2920.00 USD", "[Assets:Beta] 1.46 ETH @ 2000 USD"],
}

CANCELS = {
    "no amount": ["[Expenses:Uncategorized] 5.00 USD", "Assets:Alpha"],
    "no amount on the moved leg": ["Assets:Alpha -5.00 USD", "[Expenses:Uncategorized]"],
    "arithmetic": ["[Expenses:Uncategorized] (15.00 / 3) USD", "Assets:Alpha -2.50 * 2 USD"],
    "two currencies, one leg without an amount": [
        "[Expenses:Uncategorized] 5.00 USD",
        "[Expenses:Uncategorized] 3.00 EUR",
        "Assets:Alpha",
    ],
    "within the tolerance": ["[Expenses:Uncategorized] 5.004 USD", "Assets:Alpha -5.00 USD"],
    "one price": ["[Expenses:Uncategorized] 5.00 EUR @ 1.10 USD", "Assets:Alpha -5.00 EUR @ 1.10 USD"],
    "a transfer of lots": ["Assets:Alpha -50 ACME {70.00 USD}", "[Assets:Beta] 50 ACME {70.00 USD, 2024-04-04}"],
    "a transfer of two lots": [
        "Assets:Fifo -150 ACME {}",
        "[Assets:Beta] 100 ACME {60.00 USD, 2024-03-03}",
        "[Assets:Beta] 50 ACME {70.00 USD, 2024-04-04}",
    ],
    # `bea add` refuses lots put back with no date: booking would date them anew.
    "a transfer of lots, no date": ["Assets:Alpha -50 ACME {70.00 USD}", "[Assets:Beta] 50 ACME {70.00 USD}"],
    "a transfer of lots, a label like a date": [
        "Assets:Alpha -50 ACME {70.00 USD}",
        '[Assets:Beta] 50 ACME {70.00 USD, "2024-01-01"} ; {2024-01-01}',
    ],
    "a transfer of lots, the lots out": [
        "[Assets:Beta] -50 ACME {60.00 USD}",
        "Assets:Alpha 50 ACME {60.00 USD, 2024-03-03}",
    ],
}


def _typed(legs: list[str], *, right: bool) -> str:
    """An entry of `legs`, with the legs in brackets where they belong when `right`."""
    account = next(leg.split()[0] for leg in legs if not leg.startswith("["))
    lines = [re.sub(r"^\[(.+?)\]", account if right else r"\1", leg) for leg in legs]
    return '2026-02-02 ! "Case"\n' + "".join(f"  {line.replace(' ', '  ', 1)}\n" for line in lines)


def _move(legs: list[str]) -> str:
    """The `--account` that moves the legs in brackets to the account of the others."""
    wrong = next(leg[1:].split("]")[0] for leg in legs if leg.startswith("["))
    return f"{wrong}={next(leg.split()[0] for leg in legs if not leg.startswith('['))}"


def _books(folder: Path, text: str) -> dict[str, list[str]]:
    """What each account holds, lot by lot, in a ledger of this text, which must load."""
    folder.mkdir()
    (folder / "main.bean").write_text(text)
    entries, errors, _options = managed_load.load_file(folder / "main.bean")
    assert not errors
    held: dict[str, Any] = {}
    for entry in entries:
        for posting in getattr(entry, "postings", ()):
            held.setdefault(posting.account, Inventory()).add_position(posting)
    return {account: sorted(map(str, lots)) for account, lots in held.items() if not lots.is_empty()}


@pytest.mark.parametrize("legs", LEAVES_SOMETHING.values(), ids=LEAVES_SOMETHING)
def test_an_entry_that_leaves_something_on_its_account_moves_there(tmp_path: Path, legs: list[str]) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(OPENS + _typed(legs, right=False))
    request = {"id": f"{ledger}:{HEADER}", "account": _move(legs)}

    preview = updating.answer(ledger, "transaction", request)
    assert preview["diff"]
    assert ledger.read_text() == OPENS + _typed(legs, right=False)
    assert updating.answer(ledger, "transaction", request, apply=True)["written"] == 1

    right = OPENS + _typed(legs, right=True)
    assert ledger.read_text().split() == right.split()
    assert _books(tmp_path / "moved", ledger.read_text()) == _books(tmp_path / "right", right)


@pytest.mark.parametrize("apply", [False, True], ids=["preview", "apply"])
@pytest.mark.parametrize("legs", CANCELS.values(), ids=CANCELS)
def test_an_entry_that_cancels_out_is_refused_however_it_is_written(
    tmp_path: Path, legs: list[str], apply: bool
) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(before := OPENS + _typed(legs, right=False))
    old, new = _move(legs).split("=")

    with pytest.raises(protocol.UsageError) as refused:
        updating.answer(ledger, "transaction", {"id": f"{ledger}:{HEADER}", "account": f"{old}={new}"}, apply=apply)

    assert str(refused.value) == (
        f"The entry at {ledger}:{HEADER} already posts to {new}; moving {old} there leaves every posting on {new}, "
        f"so the entry {REASON} Nothing was written."
    )
    assert ledger.read_text() == before


@pytest.mark.parametrize(
    ("legs", "rest", "said"),
    [
        (["Assets:Usd -540.00 USD", "[Expenses:Uncategorized] 500.00 EUR @ 1.08 USD"], "", "Invalid currency EUR"),
        (["Assets:Alpha 120 ACME {30.00 USD, 2024-03-03}", "[Assets:Beta] -60 ACME {}"], "", "Ambiguous matches"),
        (
            ["[Assets:Beta] 10 VTI {250.00 USD}", "Assets:Alpha -2500.00 USD"],
            "2026-03-03 balance Assets:Beta  10 VTI\n",
            "Balance failed for 'Assets:Beta'",
        ),
        (
            ["[Assets:Beta] 10 VTI {250.00 USD}", "Assets:Alpha -2500.00 USD"],
            '2026-03-03 * "Sale"\n  Assets:Beta  -10 VTI {250.00 USD}\n  Assets:Beta  2500.00 USD\n',
            "takes the lot out from under the sale",
        ),
    ],
    ids=["currency", "two lots", "assertion", "later sale"],
)
def test_the_ledger_still_refuses_what_it_cannot_hold(tmp_path: Path, legs: list[str], rest: str, said: str) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(before := OPENS + _typed(legs, right=False) + rest)

    with pytest.raises(protocol.LedgerError) as refused:
        updating.answer(ledger, "transaction", {"id": f"{ledger}:{HEADER}", "account": _move(legs)}, apply=True)

    assert said in "\n".join(refused.value.details)
    assert "cancel out" not in str(refused.value)
    assert ledger.read_text() == before


@pytest.mark.parametrize("name", ["two currencies, one leg without an amount", "a transfer of two lots"])
def test_a_leg_that_books_several_amounts_is_judged_without_a_load(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(OPENS + _typed(CANCELS[name], right=False))
    monkeypatch.setattr(checks, "validate_candidate", lambda *args, **kwargs: pytest.fail("loaded the edit"))

    with pytest.raises(protocol.UsageError, match="cancel out"):
        updating.answer(ledger, "transaction", {"id": f"{ledger}:{HEADER}", "account": _move(CANCELS[name])})


def test_an_entry_on_one_account_already_stays_there_or_moves_whole(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(OPENS + _typed(["Assets:Alpha 5.00 USD", "Assets:Alpha -5.00 USD"], right=True))

    def update(account: str) -> Any:
        request = {"id": f"{ledger}:{HEADER}", "account": account}
        return updating.answer(ledger, "transaction", request, apply=True)["written"]

    assert update("Assets:Alpha") == update("Assets:Alpha=Assets:Alpha") == 0
    assert update("Assets:Alpha=Assets:Beta") == 1
    assert ledger.read_text().split()[-6:] == "Assets:Beta 5.00 USD Assets:Beta -5.00 USD".split()


def test_a_row_that_cancels_out_says_so_before_an_assertion_it_breaks(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    legs = ["Assets:Alpha -50 ACME {70.00 USD}", "[Assets:Beta] 50 ACME {70.00 USD}"]
    ledger.write_text(OPENS + _typed(legs, right=False) + "2026-03-03 balance Assets:Beta  150 ACME\n")

    with pytest.raises(protocol.UsageError, match="cancel out"):
        updating.answer(ledger, "transaction", {"id": f"{ledger}:{HEADER}", "account": _move(legs)})


def test_the_moved_leg_keeps_its_place_its_comment_and_its_metadata(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    entry = """2026-02-02 ! "Changed 540 USD into 500 EUR" ; at the counter
  import-id: "fx-1"
  Expenses:Uncategorized   500.00 EUR @ 1.08 USD ; what came in
    rate: "1.08"
  ; what went out
  Assets:Alpha            -540.00 USD
"""
    ledger.write_text(OPENS + entry)

    applied = _bea(
        tmp_path, "update", "transaction", "--id", "fx-1", "--account", "Assets:Alpha", "--flag", "*", "--apply"
    )

    assert applied.returncode == 0, applied.stderr
    assert json.loads(applied.stdout)["data"]["written"] == 1
    right = entry.replace("02 !", "02 *").replace("Expenses:Uncategorized", "Assets:Alpha")
    assert [line.split() for line in ledger.read_text().removeprefix(OPENS).splitlines()] == [
        line.split() for line in right.splitlines()
    ]


def test_a_batch_writes_the_entries_that_leave_something_and_rejects_the_bank_row(tmp_path: Path) -> None:
    entries = [
        SPLIT,
        ["Assets:Alpha -540.00 USD", "[Expenses:Uncategorized] 500.00 EUR @ 1.08 USD"],
        ["Assets:Alpha -5.00 USD", "[Expenses:Uncategorized] 5.00 USD"],
        ["[Assets:Beta] 10 VTI {250.00 USD}", "Assets:Alpha -2500.00 USD"],
    ]
    ledger = tmp_path / "main.bean"
    ledger.write_text(OPENS + "".join(_typed(legs, right=False) for legs in entries))
    accounts = [_move(SPLIT), "Assets:Alpha", "Assets:Alpha", _move(entries[3])]
    rows = "".join(f"main.bean:{HEADER + 3 * number},{account}\n" for number, account in enumerate(accounts))
    (tmp_path / "fix.csv").write_text(f"id,account\n{rows}")

    preview = _bea(tmp_path, "update", "transactions", "--from", "fix.csv")
    applied = _bea(tmp_path, "update", "transactions", "--from", "fix.csv", "--apply")

    assert preview.returncode == 0, preview.stderr
    assert [row["status"] for row in json.loads(preview.stdout)["data"]["rows"]] == ["ok", "ok", "rejected", "ok"]
    assert applied.returncode == 1, applied.stderr
    result = json.loads(applied.stderr)["error"]["result"]
    assert (result["written_rows"], result["rejected_rows"]) == ([0, 1, 3], [2])
    assert result["rows"][2]["reason"].endswith(REASON)
    right = OPENS + "".join(_typed(legs, right=number != 2) for number, legs in enumerate(entries))
    assert ledger.read_text().split() == right.split()
    assert _books(tmp_path / "moved", ledger.read_text()) == _books(tmp_path / "right", right)


@pytest.mark.parametrize(
    ("accounts", "moving"),
    [
        (
            ["Expenses:Fees=Assets:Alpha", "Expenses:Uncategorized=Assets:Alpha"],
            "already posts to Assets:Alpha; moving Expenses:Fees and Expenses:Uncategorized there",
        ),
        (
            ["Expenses:Fees=Assets:Beta", "Expenses:Uncategorized=Assets:Beta", "Assets:Alpha=Assets:Beta"],
            "moved from Expenses:Fees and Expenses:Uncategorized and Assets:Alpha to Assets:Beta",
        ),
    ],
    ids=["onto the source", "onto a third account"],
)
def test_rows_that_cancel_an_entry_out_only_together_are_all_refused(
    tmp_path: Path, accounts: list[str], moving: str
) -> None:
    """Each row leaves a leg elsewhere, so each is fine alone, and nothing tells which of them is wrong (w1/808)."""
    (tmp_path / "main.bean").write_text(OPENS + 'include "sub/*.bean"\n')
    part = tmp_path / "sub" / "part.bean"
    part.parent.mkdir()
    part.write_text(
        '2026-02-02 ! "A memo\nover two lines"\n'
        "  Expenses:Fees  1.00 USD\n  Expenses:Uncategorized  4.00 USD\n  Assets:Alpha  -5.00 USD\n"
        '2026-02-03 ! "Other"\n  Expenses:Uncategorized  5.00 USD\n  Assets:Alpha\n'
    )
    rows: list[dict[str, Any]] = [
        {"id": f"{part}:{line}", "account": account} for line, account in enumerate(accounts, start=3)
    ]
    rows[0]["narration"] = "On one line"
    rows.append({"id": f"{part}:6", "account": "Expenses:Fees"})

    data = updating.answer(tmp_path / "main.bean", "transactions", {"rows": rows})

    assert [row["status"] for row in data["rows"]] == [*["rejected"] * len(accounts), "ok"]
    for number, row in enumerate(data["rows"][:-1], start=1):
        others = " and ".join(f"row {other}" for other in range(1, len(accounts) + 1) if other != number)
        fate = "neither is" if len(accounts) == 2 else "none of them is"
        assert row["reason"].startswith(f"Row {number}: fails together with {others}, so {fate} written: The entry at ")
        assert f"{part}:1 {moving} leaves every posting on " in row["reason"]
        assert row["reason"].endswith(REASON)


def test_an_entry_a_plugin_taxes_cancels_out_once_it_is_back_on_its_source(tmp_path: Path) -> None:
    """Loaded, the two written legs are `-5.00` and `4.00`; on the source account no tax is taken out."""
    (tmp_path / "self_cancel_tax.py").write_text(
        """from decimal import Decimal
from beancount.core.amount import Amount
__plugins__ = ["run"]
def run(entries, options):
    out = []
    for entry in entries:
        for leg in list(getattr(entry, "postings", None) or ()):
            if leg.account == "Expenses:Uncategorized":
                rest = leg._replace(units=Amount(Decimal("4.00"), "USD"))
                tax = leg._replace(account="Expenses:Fees", units=Amount(Decimal("1.00"), "USD"), meta=None)
                entry = entry._replace(postings=[p for p in entry.postings if p is not leg] + [rest, tax])
        out.append(entry)
    return out, []
"""
    )
    ledger = tmp_path / "main.bean"
    legs = ["Assets:Alpha -5.00 USD", "[Expenses:Uncategorized] 5.00 USD"]
    ledger.write_text(before := OPENS + 'plugin "self_cancel_tax"\n' + _typed(legs, right=False))

    refused = _bea(
        tmp_path,
        *["update", "transaction", "--id", f"main.bean:{HEADER + 1}", "--account", "Assets:Alpha", "--apply"],
        pythonpath=tmp_path,
    )

    assert refused.returncode == 2, refused.stdout
    assert REASON in json.loads(refused.stderr)["error"]["message"]
    assert ledger.read_text() == before

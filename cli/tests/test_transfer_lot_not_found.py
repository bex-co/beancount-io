"""A transfer the load finds no lot for is told the transfer form, not a sale's (w1/697).

`-4 VTI {}` beside `4 VTI {100.00 USD, 2025-01-10}`, out of an account that
holds two lots, was refused "Ambiguous matches" with the advice for a sale:
adding the `@ PRICE` it asked for wrote with exit 0 and a capital gain nobody
made. With `{}` or no cost on the other posting, the refusal gave no form that
leads to the transfer. A real sale keeps its advice.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import appending
from cli.main import app
from tests.test_uncosted_sale_refused import _bea
from tests.test_uncosted_transfer_refused import (
    BUY,
    BUY_LATER,
    GIFT,
    IMPORTER,
    LABELED,
    LATER,
    LOT,
    OTHER_SOURCE,
    PAIR,
    _add,
    _advised,
    _books,
    _entry,
    _holdings,
    _ledger,
    _refusal,
    _row,
    _write,
)

EMPTY = "Assets:Old -4 VTI {}"
LATER_PAIR = [f"Assets:Old -4 VTI {LATER}", f"Assets:New 4 VTI {LATER}"]
MOVES = "moves VTI that Assets:Old holds at cost to Assets:New"
STRICT = (
    f"{MOVES} with a {{}}, which STRICT booking matches only to an account's one lot or its whole holding, and "
    "Assets:Old holds 2 VTI lots."
)
NO_COST = (
    f"{MOVES}, but the posting to Assets:New has no cost, so the lot's cost and purchase date would not move with "
    "the units."
)
FORM = f"For a transfer, name the lot in both postings: '{PAIR[0]}' and '{PAIR[1]}'."
OLDEST = "Assets:Old holds 2 VTI lots, taken here oldest first; name the lots that moved if they are others."
TWO = [BUY, BUY_LATER]


def _sales(ledger: Path) -> list[dict[str, Any]]:
    answer = _bea(ledger.parent, "--file", str(ledger), "--json", "report", "capital-gains")
    return list(json.loads(answer.stdout)["data"]["rows"])


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize(
    ("entries", "booking", "into", "refusal"),
    [
        (TWO, "", f"Assets:New 4 VTI {LOT}", f"{STRICT} {FORM}"),
        (TWO, "", "Assets:New 4 VTI {}", f"{STRICT} {FORM} {OLDEST}"),
        (TWO, "", "Assets:New 4 VTI", f"{NO_COST} {FORM} {OLDEST}"),
        ([BUY], "", "Assets:New 4 VTI", f"{NO_COST} {FORM}"),
        (TWO, ' "FIFO"', "Assets:New 4 VTI", f"{NO_COST} {FORM} {OLDEST}"),
        ([BUY], ' "FIFO"', "Assets:New 4 VTI", f"{NO_COST} {FORM}"),
    ],
    ids=["lot-named", "both-empty", "no-cost", "no-cost-one-lot", "no-cost-fifo", "no-cost-fifo-one-lot"],
)
def test_the_refusal_gives_the_transfer_which_writes_and_books_no_sale(
    tmp_path: Path, entries: list[str], booking: str, into: str, refusal: str, json_output: bool
) -> None:
    content = _books(*entries, old=booking)
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, EMPTY, into, json_output=json_output)

    assert result.returncode == 2, result.stdout + result.stderr
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        message = error["message"]
    else:
        message = " ".join(result.stderr.split()).removeprefix("Error: ")
    assert message == f"--posting 1 '{EMPTY}' {refusal} Nothing was written."
    assert ledger.read_text() == content

    moved = _add(ledger, *_advised(message))
    assert moved.returncode == 0, moved.stderr
    assert _holdings(ledger)["Assets:New"] == [f"4 VTI {LOT}"]
    assert f"6 VTI {LOT}" in _holdings(ledger)["Assets:Old"]
    assert _sales(ledger) == []


@pytest.mark.parametrize(("entries", "booking"), [([BUY], ""), ([BUY], ' "FIFO"'), (TWO, ' "FIFO"')])
def test_a_transfer_whose_empty_cost_finds_the_lot_named_is_still_written(
    tmp_path: Path, entries: list[str], booking: str
) -> None:
    ledger = _ledger(tmp_path, _books(*entries, old=booking))

    _write(ledger, EMPTY, PAIR[1])

    assert _holdings(ledger)["Assets:New"] == [f"4 VTI {LOT}"]
    assert f"6 VTI {LOT}" in _holdings(ledger)["Assets:Old"]


FEE = [f"Assets:Old -4 VTI {LATER}", f"Assets:New 3.9 VTI {LATER}", f"Expenses:Fees 0.1 VTI {LATER}"]
BOTH = [
    f"Assets:Old -10 VTI {LOT}",
    f"Assets:New 10 VTI {LOT}",
    f"Assets:Old -4 VTI {LATER}",
    f"Assets:New 4 VTI {LATER}",
]
BONDS = _entry("2025-03-10", "Assets:Old  5 BND {70.00 USD}", "Assets:Cash  -350.00 USD")
SAME_DAY = _entry("2025-06-01", "Assets:Old  10 VTI {100.00 USD}", "Assets:Cash  -1000.00 USD")


@pytest.mark.parametrize(
    ("content", "postings", "advised", "says", "kept"),
    [
        (_books(*TWO), [EMPTY, LATER_PAIR[1]], LATER_PAIR, STRICT, []),
        (_books(*TWO), [EMPTY, "Assets:New 4 VTI {2025-02-10}"], LATER_PAIR, STRICT, []),
        (_books(*TWO), [EMPTY, "Assets:New 4 VTI {{600.00 USD, 2025-02-10}}"], LATER_PAIR, STRICT, []),
        (
            _books(*TWO, old=' "FIFO"'),
            [EMPTY, LATER_PAIR[1]],
            LATER_PAIR,
            f"which FIFO booking fills from 4 VTI {LOT}, not from the lot Assets:New names.",
            [],
        ),
        (
            _books(*TWO, old=' "STRICT_WITH_SIZE"'),
            [EMPTY, "Assets:New 4 VTI {}"],
            PAIR,
            "its whole holding, or a lot of exactly the units moved, and Assets:Old holds 2 VTI lots.",
            [],
        ),
        (_books(BUY, old=' "NONE"'), [EMPTY, PAIR[1]], PAIR, "NONE booking never fills from a held lot.", []),
        (_books(BUY, old=' "NONE"'), [EMPTY, "Assets:New 4 VTI"], PAIR, NO_COST, []),
        # The fee comes out of the lot the transfer names.
        (_books(*TWO), [EMPTY, f"Assets:New 3.9 VTI {LATER}", "Expenses:Fees 0.1 VTI"], FEE, "has no cost", []),
        (_books(*TWO), [EMPTY, f"Assets:New 3.9 VTI {LATER}", "Expenses:Fees 0.1 VTI {}"], FEE, "STRICT", []),
        (
            _books(*TWO),
            [EMPTY, f"Assets:New 3.9 VTI {LATER}", "Expenses:Fees"],
            FEE,
            "Assets:New and Expenses:Fees",
            [],
        ),
        # A lot named for more than it holds is moved whole, and the rest comes from the next.
        (_books(*TWO), ["Assets:Old -14 VTI {}", f"Assets:New 14 VTI {LOT}"], BOTH, "STRICT", []),
        (
            _books(*TWO),
            ["Assets:Old -14 VTI {}", f"Assets:New 10 VTI {LOT}", f"Assets:New 4 VTI {LATER}"],
            BOTH,
            "name each lot in its own postings",
            [],
        ),
        # Only one posting named the lot, as when the advice is half followed.
        (_books(*TWO), [PAIR[0], "Assets:New 4 VTI"], PAIR, "the posting to Assets:New has no cost", []),
        (_books(*TWO), ["Assets:Old -4 VTI", PAIR[1]], PAIR, "with no cost, so Beancount reduces no lot", []),
        (_books(BUY, GIFT), ["Assets:Old -4 VTI", PAIR[1]], PAIR, "with no cost, so Beancount reduces no lot", []),
        (
            _books(BUY, OTHER_SOURCE),
            [EMPTY, "Assets:Old2 -3 VTI {}", "Assets:New 7 VTI"],
            [*PAIR, "Assets:Old2 -3 VTI {120.00 USD, 2025-02-10}", "Assets:New 3 VTI {120.00 USD, 2025-02-10}"],
            "has no cost",
            [],
        ),
        (
            _books(LABELED),
            ["Assets:Old -5 VTI {}", "Assets:New 5 VTI {}"],
            [
                'Assets:Old -3 VTI {100.00 USD, 2025-01-10, "rsu"}',
                'Assets:New 3 VTI {100.00 USD, 2025-01-10, "rsu"}',
                f"Assets:Old -2 VTI {LOT}",
                f"Assets:New 2 VTI {LOT}",
            ],
            "Assets:Old holds 2 VTI lots.",
            [],
        ),
        (
            _books(*TWO),
            [EMPTY, PAIR[1], "Expenses:Fees 5 USD", "Assets:Cash"],
            PAIR,
            "Keep the other postings, Assets:Cash with no amount among them.",
            ["Expenses:Fees 5 USD", "Assets:Cash"],
        ),
        (
            _books(*TWO),
            [EMPTY, PAIR[1], "Expenses:Fees 5 USD", "Assets:Cash -5 USD", "Income:Gains"],
            PAIR,
            "Keep the other postings. Leave out Income:Gains: the postings balance without it.",
            ["Expenses:Fees 5 USD", "Assets:Cash -5 USD"],
        ),
        (
            _books(*TWO, BONDS),
            [EMPTY, PAIR[1], "Assets:Old -2 BND {}", "Assets:New 2 BND {70.00 USD, 2025-03-10}"],
            PAIR,
            "Keep the other postings.",
            ["Assets:Old -2 BND {}", "Assets:New 2 BND {70.00 USD, 2025-03-10}"],
        ),
        (
            _books(*TWO),
            [EMPTY, "Expenses:Fees 4 VTI"],
            [PAIR[0], f"Expenses:Fees 4 VTI {LOT}"],
            "books no gain; for units sold or spent at their value, price the posting",
            [],
        ),
    ],
    ids=[
        "later-lot",
        "lot-by-date",
        "lot-at-a-total-cost",
        "fifo-takes-another-lot",
        "strict-with-size",
        "none-booking",
        "none-booking-no-cost",
        "fee-with-no-cost",
        "fee-with-an-empty-cost",
        "fee-given-no-amount",
        "lot-too-small",
        "both-lots-named",
        "source-lot-named",
        "source-with-no-cost",
        "source-with-no-cost-beside-uncosted-units",
        "two-sources",
        "labeled-lots",
        "cash-fee",
        "gains-leg-with-nothing-to-take",
        "beside-a-transfer-that-books",
        "given-away",
    ],
)
def test_each_refused_transfer_is_given_postings_that_write(
    tmp_path: Path, content: str, postings: list[str], advised: list[str], says: str, kept: list[str]
) -> None:
    ledger = _ledger(tmp_path, content)

    message = _refusal(ledger, *postings)

    assert _advised(message) == advised
    assert says in message
    assert "sale" not in message
    _write(ledger, *advised, *kept)
    held = [lot for account, lots in _holdings(ledger).items() if account.startswith("Assets:") for lot in lots]
    assert [lot for lot in held if "{" not in lot] == (["3 VTI"] if GIFT in content else [])
    assert not [lot for lot in held if lot.startswith("-") or "2025-06-01" in lot]
    assert _sales(ledger) == []


SHORT = _entry("2025-03-10", "Assets:New  -2 VTI {200.00 USD}", "Assets:Cash  400.00 USD")
SALE = "For a sale of shares held at cost, reduce the lot and price it, with a gains leg to balance: "
SOLD = f"'Assets:Old -4 VTI {LOT} @ 180 USD' and 'Income:Gains' with no amount."
TRADED = f"'Assets:Old -4 VTI {LOT} @ PRICE USD' and an income account"
PROCEEDS = f"'Assets:Old -4 VTI {LOT} @ PRICE USD', 'Assets:Cash PROCEEDS USD' and an income account"


@pytest.mark.parametrize(
    ("postings", "advice"),
    [
        ([f"{EMPTY} @ 180 USD", "Assets:Cash 720 USD", "Income:Gains"], SOLD),
        ([EMPTY, "Assets:Cash 720 USD", "Income:Gains"], SOLD),
        # Bought back at another cost, or paid for: a gain, whatever the units do.
        (
            [EMPTY, "Assets:New 4 VTI {180.00 USD}", "Income:Gains"],
            f"'Assets:Old -4 VTI {LOT} @ PRICE USD' and 'Income:Gains' with no amount.",
        ),
        ([EMPTY, PAIR[1], "Assets:Cash 720 USD", "Income:Gains"], "and 'Income:Gains' with no amount."),
        ([f"{EMPTY} @ 180 USD", PAIR[1], "Income:Gains"], SOLD),
        # Trading accounts take the units and pay for them.
        ([EMPTY, "Assets:Cash 720 USD", "Equity:Trading 4 VTI", "Equity:Trading -720 USD"], TRADED),
        ([EMPTY, "Assets:Cash", "Equity:Trading 4 VTI", "Equity:Trading -720 USD"], PROCEEDS),
        ([EMPTY, "Assets:Cash 600 EUR @ 1.20 USD", "Equity:Trading 4 VTI", "Equity:Trading -720 USD"], TRADED),
        (
            [EMPTY, "Assets:Cash 720 USD", "Equity:Trading 4 VTI", "Income:Gains -720 USD"],
            TRADED.replace("PRICE", "180"),
        ),
        ([EMPTY, "Assets:Cash 720 USD", "Assets:New 4 VTI", "Assets:New -720 USD"], TRADED),
    ],
    ids=[
        "priced",
        "cash",
        "bought-back",
        "cash-beside-the-units",
        "priced-beside-the-units",
        "trading-account",
        "trading-account-cash-filled",
        "trading-account-other-currency",
        "two-trading-accounts",
        "sold-to-the-other-account",
    ],
)
def test_a_sale_keeps_its_advice(tmp_path: Path, postings: list[str], advice: str) -> None:
    content = _books(*TWO) + "\n2025-01-01 open Equity:Trading\n"
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, *postings)

    text = " ".join(result.stderr.split())
    assert result.returncode == 1, text
    lead = (
        "STRICT booking matches {} only to an account's one lot or its whole holding, and Assets:Old holds 2 VTI lots."
    )
    assert 'Ambiguous matches for "-4 VTI {}' in text
    assert f"{lead} {SALE}" in text
    assert advice in text
    assert "For a transfer" not in text
    assert ledger.read_text() == content


@pytest.mark.parametrize(
    ("content", "postings", "says"),
    [
        (_books(BUY), [EMPTY, "Assets:Nowhere 4 VTI {100.00 USD, 2025-01-10}"], "unknown account 'Assets:Nowhere'"),
        (_books(BUY), ["Assets:Old -14 VTI {}", f"Assets:New 14 VTI {LOT}"], "Not enough lots to reduce"),
        (_books(BUY), ["Assets:Old2 -4 VTI {}", "Assets:New 4 VTI"], "held at a cost in its own commodity VTI"),
        (_books(*TWO, SHORT), [EMPTY, "Assets:New 4 VTI"], "No position matches"),
        (_books(BUY, old=' "AVERAGE"'), [EMPTY, PAIR[1]], "AVERAGE method is not supported"),
        (_books(*TWO), [EMPTY, "Assets:New 3 VTI"], "No position matches"),
    ],
    ids=["unknown-account", "more-than-held", "no-lots", "into-a-short", "average-booking", "units-differ"],
)
def test_a_transfer_no_lot_would_mend_keeps_its_refusal(
    tmp_path: Path, content: str, postings: list[str], says: str
) -> None:
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, *postings)

    text = " ".join(result.stderr.split())
    assert result.returncode in (1, 2), text
    assert says in text
    assert "For a transfer" not in text
    assert ledger.read_text() == content


def test_an_empty_cost_none_booking_fills_with_the_lot_of_that_day_is_still_written(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(SAME_DAY, old=' "NONE"'))

    _write(ledger, EMPTY, "Assets:New 4 VTI {100.00 USD, 2025-06-01}")

    assert _holdings(ledger)["Assets:Old"] == ["6 VTI {100.00 USD, 2025-06-01}"]


def test_bulk_rows_are_given_the_lots_left_and_partial_writes_the_rest(tmp_path: Path) -> None:
    content = _books(*TWO)
    ledger = _ledger(tmp_path, content)
    rows = tmp_path / "rows.json"
    moves = [
        _row("2025-06-01", ("Assets:Old", "-8 VTI {}"), ("Assets:New", "8 VTI {}")),
        _row("2025-06-02", ("Expenses:Fees", "5 USD"), ("Assets:Cash", "-5 USD")),
        _row("2025-06-03", ("Assets:Old", "-8 VTI {}"), ("Assets:New", "8 VTI")),
        _row("2025-06-04", ("Assets:Old", "-4 VTI"), ("Assets:Third", "4 VTI")),
        _row("2025-06-05", ("Assets:New", "-4 VTI {}"), ("Assets:Third", "4 VTI")),
    ]
    rows.write_text(json.dumps(moves))
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(rows)]

    refused = _bea(tmp_path, *args)
    assert refused.returncode == 1, refused.stdout
    details = json.loads(refused.stderr)["error"]["details"]
    assert [detail.split(":", 1)[0] for detail in details] == [f"Row {n}, postings.0" for n in (1, 3, 4, 5)]
    assert ledger.read_text() == content
    partial = _bea(tmp_path, *args, "--partial")
    error = json.loads(partial.stderr)["error"]
    assert partial.returncode == 1, partial.stdout
    assert error["result"]["written_rows"] == [1]
    assert "VTI" not in ledger.read_text()[len(content) :]

    ledger.write_text(content)
    for number, detail in zip((0, 2, 3, 4), details, strict=True):
        legs = [leg.split(" ", 1) for leg in _advised(detail)]
        moves[number] = _row(moves[number]["date"], *[(account, amount) for account, amount in legs])
    rows.write_text(json.dumps(moves))
    written = _bea(tmp_path, *args)

    assert written.returncode == 0, written.stderr
    assert _holdings(ledger) == {
        "Assets:New": [f"6 VTI {LOT}", f"6 VTI {LATER}"],
        "Assets:Third": [f"4 VTI {LOT}", f"4 VTI {LATER}"],
    }
    assert _sales(ledger) == []


def test_import_marks_the_transfer_invalid_and_ask_refuses_its_preview(tmp_path: Path) -> None:
    content = _books(*TWO)
    ledger = _ledger(tmp_path, content)
    importer = IMPORTER.replace(
        "from beancount.core import amount, data\n",
        "from beancount.core import amount, data\n"
        "from beancount.core.number import MISSING\n"
        "from beancount.core.position import CostSpec\n\n"
        "EMPTY = CostSpec(MISSING, None, MISSING, None, None, False)\n",
    ).replace('"VTI"), None, None', '"VTI"), EMPTY, None')
    assert importer.count("EMPTY") == 2
    (tmp_path / "imp.py").write_text(importer)
    (tmp_path / "moves.txt").write_text("VTI")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "moves.txt")]
    args += ["--config", str(tmp_path / "imp.py")]

    payload = json.loads(CliRunner().invoke(app, args).stdout)
    data = payload.get("data") or payload["error"]["result"]
    assert [row["status"] for row in data["rows"]] == ["invalid"]
    assert f"'{EMPTY}' {STRICT} {FORM} {OLDEST}" in data["rows"][0]["reason"]

    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, _entry("2025-06-01", f"{EMPTY}  ; to the new broker", PAIR[1]), dry_run=True)
    assert str(refused.value) == f"Write rejected: {EMPTY} {STRICT} {FORM}"
    assert ledger.read_text() == content

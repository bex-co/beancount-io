"""A split whose old units find no lot is told the lot, not a sale (w1/699).

`-10 VTI {}` beside `20 VTI {50.00 USD, 2025-01-10}` in an account that holds
two lots was refused "Ambiguous matches" with the advice for a sale: adding the
`@ PRICE` it asked for wrote with exit 0 and a capital gain nobody made. A
sale, and a sale beside a purchase of the same fund, keep that advice.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import appending
from cli.main import app
from tests.test_transfer_lot_not_found import _sales
from tests.test_uncosted_sale_refused import _bea
from tests.test_uncosted_transfer_refused import (
    BUY,
    BUY_LATER,
    IMPORTER,
    LABELED,
    LATER,
    LOT,
    OTHER_SOURCE,
    _add,
    _books,
    _entry,
    _holdings,
    _ledger,
    _refusal,
    _row,
    _write,
)

EMPTY = "Assets:Old -10 VTI {}"
JAN = [f"Assets:Old -10 VTI {LOT}", "Assets:Old 20 VTI {50.00 USD, 2025-01-10}"]
FEB = [f"Assets:Old -10 VTI {LATER}", "Assets:Old 20 VTI {75.00 USD, 2025-02-10}"]
SPLIT_JAN, SPLIT_FEB = "20 VTI {50.00 USD, 2025-01-10}", "20 VTI {75.00 USD, 2025-02-10}"
TWO = [BUY, BUY_LATER]
GIVES = "gives up VTI that Assets:Old takes back at cost, as a split does, with"
STRICT = (
    f"{GIVES} a {{}}, which STRICT booking matches only to an account's one lot or its whole holding, and Assets:Old "
    "holds 2 VTI lots."
)
ONE = "For a split, name the lot on the old units and its date on the new ones:"
EACH = "For a split, name each lot on its old units and its date on the new ones:"
OLDEST = "Assets:Old holds 2 VTI lots, taken here oldest first; name the lots that split if they are others."


def _advised(message: str) -> list[str]:
    advice = re.search(r"on the new ones: ('[^']*'(?:(?:, | and )'[^']*')*)\.", message)
    assert advice is not None, message
    return re.findall(r"'([^']*)'", advice[1])


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize(
    ("postings", "form", "held"),
    [
        ([EMPTY, JAN[1]], f"{ONE} '{JAN[0]}' and '{JAN[1]}'.", [SPLIT_JAN, f"10 VTI {LATER}"]),
        # The cost per unit times the units is what the lot cost, so it names the lot, and the date comes from there.
        (
            [EMPTY, "Assets:Old 20 VTI {50.00 USD}"],
            f"{ONE} '{JAN[0]}' and '{JAN[1]}'.",
            [SPLIT_JAN, f"10 VTI {LATER}"],
        ),
        (
            [EMPTY, JAN[1], EMPTY, FEB[1]],
            f"{EACH} '{JAN[0]}', '{JAN[1]}', '{FEB[0]}' and '{FEB[1]}'.",
            [SPLIT_JAN, SPLIT_FEB],
        ),
        (
            [EMPTY, "Assets:Old 5 VTI {200.00 USD}"],
            f"{ONE} '{JAN[0]}' and 'Assets:Old 5 VTI {{200.00 USD, 2025-01-10}}'.",
            [f"10 VTI {LATER}", "5 VTI {200.00 USD, 2025-01-10}"],
        ),
    ],
    ids=["dated", "no-date", "both-lots", "reverse-split"],
)
def test_the_refusal_gives_the_split_which_writes_and_books_no_sale(
    tmp_path: Path, postings: list[str], form: str, held: list[str], json_output: bool
) -> None:
    content = _books(*TWO)
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, *postings, json_output=json_output)

    assert result.returncode == 2, result.stdout + result.stderr
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        message = error["message"]
    else:
        message = " ".join(result.stderr.split()).removeprefix("Error: ")
    assert message == f"--posting 1 '{EMPTY}' {STRICT} {form} Nothing was written."
    assert ledger.read_text() == content

    split = _add(ledger, *_advised(message))
    assert split.returncode == 0, split.stderr
    assert _holdings(ledger) == {"Assets:Old": sorted(held)}
    assert _sales(ledger) == []


SAME_COST = _entry("2025-02-10", "Assets:Old  10 VTI {100.00 USD}", "Assets:Cash  -1000.00 USD")
UNEVEN = _entry("2025-02-10", "Assets:Old  10 VTI {99.99 USD}", "Assets:Cash  -999.90 USD")
BONDS = _entry("2025-03-10", "Assets:Old  5 BND {70.00 USD}", "Assets:Cash  -350.00 USD")
EUROS = _entry("2025-03-10", "Assets:Old  10 VTI {90.00 EUR}", "Assets:Cash  -900.00 EUR")
THIRDS = [
    _entry("2025-01-10", "Assets:Old  3.333 VTI {90.00 USD}", "Assets:Cash  -299.97 USD"),
    _entry("2025-02-10", "Assets:Old  7.777 VTI {120.00 USD}", "Assets:Cash  -933.24 USD"),
    _entry("2025-03-10", "Assets:Old  1 VTI {130.00 USD}", "Assets:Cash  -130.00 USD"),
]
WHOLE = _entry("2025-01-10", "Assets:Old  7 VTI {{1000.00 USD}}", "Assets:Cash  -1000.00 USD")
LONG = "{142.8571428571428571428571429 USD, 2025-01-10}"


@pytest.mark.parametrize(
    ("content", "postings", "advised", "says", "kept"),
    [
        (_books(*TWO), [EMPTY, "Assets:Old 20 VTI {75.00 USD}"], FEB, STRICT, []),
        (_books(*TWO), [EMPTY, "Assets:Old 20 VTI {50.00}"], JAN, STRICT, []),
        (
            _books(*TWO),
            [EMPTY, "Assets:Old 20 VTI {{1500.00 USD}}"],
            [FEB[0], "Assets:Old 20 VTI {{1500.00 USD, 2025-02-10}}"],
            STRICT,
            [],
        ),
        (
            _books(*TWO),
            [EMPTY, "Assets:Old 20 VTI {2025-02-10}"],
            FEB,
            STRICT,
            [],
        ),
        # Nothing names the lot: the oldest, and the refusal says so.
        (
            _books(*TWO),
            [EMPTY, "Assets:Old 20 VTI {}"],
            JAN,
            OLDEST,
            [],
        ),
        (_books(BUY, SAME_COST), [EMPTY, "Assets:Old 20 VTI {50.00 USD}"], JAN, OLDEST, []),
        (
            _books(BUY, SAME_COST),
            [EMPTY, "Assets:Old 20 VTI {50.00 USD, 2025-02-10}"],
            ["Assets:Old -10 VTI {100.00 USD, 2025-02-10}", "Assets:Old 20 VTI {50.00 USD, 2025-02-10}"],
            STRICT,
            [],
        ),
        # A cost rounded to the cent names the lot whose date is typed, and its total balances.
        (
            _books(BUY, UNEVEN),
            [EMPTY, "Assets:Old 20 VTI {50.00 USD, 2025-02-10}"],
            ["Assets:Old -10 VTI {99.99 USD, 2025-02-10}", "Assets:Old 20 VTI {49.995 USD, 2025-02-10}"],
            "20 VTI at 50.00 USD come to 1000.00 USD, not the 999.90 USD the old units cost",
            [],
        ),
        (
            _books(*TWO),
            [EMPTY, "Assets:Old 30 VTI {33.3333 USD, 2025-01-10}"],
            [JAN[0], "Assets:Old 29 VTI {33.33 USD, 2025-01-10}", "Assets:Old 1 VTI {33.43 USD, 2025-01-10}"],
            "1000.00 USD over 30 VTI does not divide evenly",
            [],
        ),
        # The date is the lot's, whatever was typed.
        (_books(*TWO), [EMPTY, "Assets:Old 20 VTI {50.00 USD, 2025-06-01}"], JAN, "not 2025-06-01, so a later", []),
        (_books(*TWO), [EMPTY, "Assets:Old 20 VTI {50.00 USD, 2025-02-10}"], JAN, "not 2025-02-10, so a later", []),
        # Half of a lot, and one posting for two lots at their average.
        (
            _books(*TWO),
            ["Assets:Old -5 VTI {}", "Assets:Old 10 VTI {75.00 USD}"],
            [f"Assets:Old -5 VTI {LATER}", "Assets:Old 10 VTI {75.00 USD, 2025-02-10}"],
            STRICT,
            [],
        ),
        (
            _books(*TWO),
            [EMPTY, EMPTY, "Assets:Old 40 VTI {62.50 USD, 2025-01-10}"],
            [JAN[0], FEB[0], JAN[1], FEB[1]],
            "not all 2025-01-10",
            [],
        ),
        (_books(*TWO), [EMPTY, *JAN[1:], *FEB], [*JAN, *FEB], STRICT, []),
        (_books(*TWO), ["Assets:Old -10 VTI", JAN[1]], JAN, f"{GIVES} no cost, so Beancount reduces no lot", []),
        # 3:2, each new holding rounded to a thousandth.
        (
            _books(*THIRDS),
            ["Assets:Old -11.110 VTI {}", "Assets:Old 5.000 VTI {59.994 USD}", "Assets:Old 11.666 VTI {79.9966 USD}"],
            [
                "Assets:Old -3.333 VTI {90.00 USD, 2025-01-10}",
                "Assets:Old 5.000 VTI {59.994 USD, 2025-01-10}",
                "Assets:Old -7.777 VTI {120.00 USD, 2025-02-10}",
                "Assets:Old 10.666 VTI {79.99657 USD, 2025-02-10}",
                "Assets:Old 1 VTI {79.99658438 USD, 2025-02-10}",
            ],
            "holds 3 VTI lots",
            [],
        ),
        (
            _books(LABELED),
            ["Assets:Old -5 VTI {}", "Assets:Old 10 VTI {50.00 USD}"],
            [
                'Assets:Old -3 VTI {100.00 USD, 2025-01-10, "rsu"}',
                f"Assets:Old -2 VTI {LOT}",
                'Assets:Old 6 VTI {50.00 USD, 2025-01-10, "rsu"}',
                "Assets:Old 4 VTI {50.00 USD, 2025-01-10}",
            ],
            "Assets:Old holds 2 VTI lots.",
            [],
        ),
        (
            _books(WHOLE, BUY_LATER),
            ["Assets:Old -7 VTI {}", "Assets:Old 14 VTI {71.428571 USD}"],
            [
                f"Assets:Old -7 VTI {LONG}",
                "Assets:Old 13 VTI {71.42 USD, 2025-01-10}",
                "Assets:Old 1 VTI {71.54 USD, 2025-01-10}",
            ],
            "not the 1000.00 USD the old units cost",
            [],
        ),
        (_books(*TWO, EUROS), [EMPTY, "Assets:Old 20 VTI {50.00 USD}"], JAN, "holds 3 VTI lots", []),
        (
            _books(*TWO, old=' "FIFO"'),
            [EMPTY, "Assets:Old 20 VTI {75.00 USD}"],
            FEB,
            f"{GIVES} a {{}}, which FIFO booking fills from 10 VTI {LOT}, not from the lot the new units name.",
            [],
        ),
        (
            _books(*TWO, old=' "STRICT_WITH_SIZE"'),
            ["Assets:Old -4 VTI {}", "Assets:Old 8 VTI {50.00 USD}"],
            [f"Assets:Old -4 VTI {LOT}", "Assets:Old 8 VTI {50.00 USD, 2025-01-10}"],
            "its whole holding, or a lot of exactly the old units, and Assets:Old holds 2 VTI lots.",
            [],
        ),
        (_books(BUY, old=' "NONE"'), [EMPTY, JAN[1]], JAN, "NONE booking never fills from a held lot.", []),
        (_books(*TWO, old=' "NONE"'), [EMPTY, JAN[1], EMPTY, FEB[1]], [*JAN, *FEB], "NONE booking never fills", []),
        (
            _books(*TWO, OTHER_SOURCE),
            [EMPTY, JAN[1], "Assets:Old2 -5 VTI {}", "Assets:Old2 10 VTI {60.00 USD, 2025-02-10}"],
            [*JAN, "Assets:Old2 -5 VTI {120.00 USD, 2025-02-10}", "Assets:Old2 10 VTI {60.00 USD, 2025-02-10}"],
            EACH,
            [],
        ),
        (
            _books(*TWO, BONDS),
            [EMPTY, JAN[1], "Assets:Old -5 BND {}", "Assets:Old 10 BND {35.00 USD, 2025-03-10}"],
            [*JAN, "Assets:Old -5 BND {70.00 USD, 2025-03-10}", "Assets:Old 10 BND {35.00 USD, 2025-03-10}"],
            EACH,
            [],
        ),
        (
            _books(*TWO),
            [EMPTY, JAN[1], "Expenses:Fees 5 USD", "Assets:Cash"],
            JAN,
            "Keep the other postings, Assets:Cash with no amount among them.",
            ["Expenses:Fees 5 USD", "Assets:Cash"],
        ),
        (
            _books(*TWO),
            [EMPTY, JAN[1], "Expenses:Fees 5 USD", "Assets:Cash -5 USD"],
            JAN,
            "Keep the other postings.",
            ["Expenses:Fees 5 USD", "Assets:Cash -5 USD"],
        ),
    ],
    ids=[
        "later-lot-by-cost",
        "no-cost-currency",
        "later-lot-by-total-cost",
        "later-lot-by-date",
        "no-lot-named",
        "same-cost",
        "same-cost-dated",
        "cost-rounded-to-the-cent",
        "cost-that-does-not-divide",
        "dated-the-split",
        "dated-the-other-lot",
        "part-of-a-lot",
        "average-of-two-lots",
        "one-old-posting-names-its-lot",
        "old-units-with-no-cost",
        "rounded-units",
        "labeled-lots",
        "lot-with-a-long-cost",
        "lot-in-another-currency",
        "fifo-takes-another-lot",
        "strict-with-size",
        "none-booking",
        "none-booking-both-lots",
        "two-accounts",
        "two-funds",
        "cash-fee",
        "cash-fee-stated",
    ],
)
def test_each_refused_split_is_given_postings_that_write(
    tmp_path: Path, content: str, postings: list[str], advised: list[str], says: str, kept: list[str]
) -> None:
    ledger = _ledger(tmp_path, content)
    dates = {re.findall(r"\d{4}-\d\d-\d\d", lot)[0] for lots in _holdings(ledger).values() for lot in lots}

    message = _refusal(ledger, *postings)

    assert _advised(message) == advised
    assert says in message
    assert "PRICE" not in message and "Income:" not in message
    _write(ledger, *advised, *kept)
    held = [lot for lots in _holdings(ledger).values() for lot in lots]
    assert {re.findall(r"\d{4}-\d\d-\d\d", lot)[0] for lot in held} == dates
    assert not [lot for lot in held if lot.startswith("-")]
    assert _sales(ledger) == []


SALE = "For a sale of shares held at cost, reduce the lot and price it, with a gains leg to balance: "
AT_PRICE = f"'Assets:Old -10 VTI {LOT} @ PRICE USD' and 'Income:Gains' with no amount."
AT_180 = f"'Assets:Old -10 VTI {LOT} @ 180 USD' and 'Income:Gains' with no amount."


@pytest.mark.parametrize(
    ("postings", "advice"),
    [
        ([f"{EMPTY} @ 180 USD", "Assets:Cash 1800 USD", "Income:Gains"], AT_180),
        # A wash sale: the fund sold and bought back in one transaction, at what a lot happens to have cost.
        ([f"{EMPTY} @ 180 USD", "Assets:Old 10 VTI {150.00 USD}", "Assets:Cash 300 USD", "Income:Gains"], AT_180),
        ([f"{EMPTY} @ 180 USD", JAN[1], "Assets:Cash 800 USD", "Income:Gains"], AT_180),
        ([EMPTY, "Assets:Old 10 VTI {150.00 USD}", "Income:Gains"], AT_PRICE),
        ([EMPTY, "Assets:Old 5 VTI {180.00 USD}", "Assets:Cash 900 USD", "Income:Gains"], "'Income:Gains' with no"),
        ([EMPTY, "Assets:Old 10 VTI {150.00 USD}", "Assets:Cash 300 USD", "Income:Gains -300 USD"], "@ 30 USD'"),
        ([EMPTY, "Assets:Old 10 VTI {150.00 USD}", "Assets:Cash"], "'Assets:Cash PROCEEDS USD'"),
        ([EMPTY, "Assets:Old 10 VTI {150.00 USD}", "Expenses:Fees 5 USD", "Income:Gains -5 USD"], "@ 0.5 USD'"),
        # Bought back at another cost, which realizes the difference.
        ([EMPTY, "Assets:Old 20 VTI {60.00 USD}"], f"'Assets:Old -10 VTI {LOT} @ PRICE USD' and an income account"),
    ],
    ids=[
        "priced",
        "wash-sale",
        "wash-sale-at-a-lots-cost",
        "gains-leg",
        "cash-comes-in",
        "gain-stated",
        "cash-to-fill",
        "fee-out-of-the-gain",
        "another-cost",
    ],
)
def test_a_sale_beside_a_purchase_keeps_its_advice(tmp_path: Path, postings: list[str], advice: str) -> None:
    content = _books(*TWO)
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, *postings)

    text = " ".join(result.stderr.split())
    assert result.returncode == 1, text
    assert f'Ambiguous matches for "{EMPTY.removeprefix("Assets:Old ")}' in text
    assert f"Assets:Old holds 2 VTI lots. {SALE}" in text
    assert advice in text
    assert "For a split" not in text
    assert ledger.read_text() == content


FRACTIONS = [
    _entry("2025-01-10", "Assets:Old  3.333 VTI {150.00 USD}", "Assets:Cash  -499.95 USD"),
    _entry("2025-02-10", "Assets:Old  12.3456 VTI {100.00 USD}", "Assets:Cash  -1234.56 USD"),
]


@pytest.mark.parametrize(
    ("content", "postings", "held"),
    [
        (_books(*TWO), JAN, [SPLIT_JAN, f"10 VTI {LATER}"]),
        (_books(*TWO), ["Assets:Old -20 VTI {}", JAN[1], FEB[1]], [SPLIT_JAN, SPLIT_FEB]),
        (_books(BUY), [EMPTY, JAN[1]], [SPLIT_JAN]),
        (_books(*TWO, old=' "FIFO"'), [EMPTY, JAN[1]], [SPLIT_JAN, f"10 VTI {LATER}"]),
        (
            _books(*TWO),
            [JAN[0], "Assets:Old 20 VTI {50.00 USD, 2025-06-01}"],
            ["20 VTI {50.00 USD, 2025-06-01}", f"10 VTI {LATER}"],
        ),
        # Shares of a total that long crashed the check for a lot's date.
        (
            _books(*FRACTIONS, old=' "STRICT_WITH_SIZE"'),
            [
                "Assets:Old -3.333 VTI {}",
                "Assets:Old 6.666 VTI {75.00 USD, 2025-01-10}",
                "Assets:Old -12.3456 VTI {}",
                "Assets:Old 24.691 VTI {{1234.56 USD, 2025-02-10}}",
            ],
            None,
        ),
    ],
    ids=["lot-named", "whole-holding", "one-lot", "fifo", "dated-on-purpose", "fractions"],
)
def test_a_split_that_finds_its_lot_is_still_written(
    tmp_path: Path, content: str, postings: list[str], held: list[str] | None
) -> None:
    ledger = _ledger(tmp_path, content)

    _write(ledger, *postings)

    if held is not None:
        assert _holdings(ledger) == {"Assets:Old": sorted(held)}
    assert _sales(ledger) == []


def test_bulk_rows_are_given_the_lots_left_and_partial_writes_the_rest(tmp_path: Path) -> None:
    content = _books(*TWO)
    ledger = _ledger(tmp_path, content)
    rows = tmp_path / "rows.json"
    splits = [
        _row("2025-06-01", ("Assets:Old", "-10 VTI {}"), ("Assets:Old", "20 VTI {}")),
        _row("2025-06-02", ("Expenses:Fees", "5 USD"), ("Assets:Cash", "-5 USD")),
        _row("2025-06-03", ("Assets:Old", "-10 VTI {}"), ("Assets:Old", "20 VTI {75.00 USD}")),
        _row("2025-06-04", ("Assets:Old", "-20 VTI"), ("Assets:New", "20 VTI")),
    ]
    rows.write_text(json.dumps(splits))
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(rows)]

    refused = _bea(tmp_path, *args)
    assert refused.returncode == 1, refused.stdout
    details = json.loads(refused.stderr)["error"]["details"]
    assert [detail.split(":", 1)[0] for detail in details] == [f"Row {n}, postings.0" for n in (1, 3, 4)]
    assert ledger.read_text() == content
    partial = _bea(tmp_path, *args, "--partial")
    error = json.loads(partial.stderr)["error"]
    assert partial.returncode == 1, partial.stdout
    assert error["result"]["written_rows"] == [1]
    assert "VTI" not in ledger.read_text()[len(content) :]

    ledger.write_text(content)
    # The transfer is given the lot the first split left, at its new cost.
    moved = [
        f"Assets:{account} {sign}20 VTI {{50.00 USD, 2025-01-10}}" for account, sign in (("Old", "-"), ("New", ""))
    ]
    assert f"'{moved[0]}' and '{moved[1]}'" in details[2]
    for number, legs in zip((0, 2, 3), (_advised(details[0]), _advised(details[1]), moved), strict=True):
        splits[number] = _row(splits[number]["date"], *[tuple(leg.split(" ", 1)) for leg in legs])
    rows.write_text(json.dumps(splits))
    written = _bea(tmp_path, *args)

    assert written.returncode == 0, written.stderr
    assert _holdings(ledger) == {"Assets:Old": [SPLIT_FEB], "Assets:New": ["20 VTI {50.00 USD, 2025-01-10}"]}
    assert _sales(ledger) == []


def test_import_marks_the_split_invalid_and_ask_refuses_its_preview(tmp_path: Path) -> None:
    content = _books(*TWO)
    ledger = _ledger(tmp_path, content)
    importer = IMPORTER.replace(
        "from beancount.core import amount, data\n",
        "from beancount.core import amount, data\n"
        "from beancount.core.number import MISSING\n"
        "from beancount.core.position import CostSpec\n\n"
        "OLD = CostSpec(MISSING, None, MISSING, None, None, False)\n"
        "NEW = CostSpec(Decimal('50.00'), None, 'USD', None, None, False)\n",
    )
    importer = importer.replace('"VTI"), None, None', '"VTI"), cost, None').replace(
        "for account, number in", "for account, number, cost in"
    )
    importer = importer.replace(
        '("Assets:Old", "-4"), ("Assets:New", "4")', '("Assets:Old", "-10", OLD), ("Assets:Old", "20", NEW)'
    )
    (tmp_path / "imp.py").write_text(importer)
    (tmp_path / "moves.txt").write_text("VTI")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "moves.txt")]
    args += ["--config", str(tmp_path / "imp.py")]
    refusal = f"{STRICT} {ONE} '{JAN[0]}' and '{JAN[1]}'."

    payload = json.loads(CliRunner().invoke(app, args).stdout)
    data = payload.get("data") or payload["error"]["result"]
    assert [row["status"] for row in data["rows"]] == ["invalid"]
    assert f"'{EMPTY}' {refusal}" in data["rows"][0]["reason"]

    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, _entry("2025-06-01", f"{EMPTY}  ; two for one", JAN[1]), dry_run=True)
    assert str(refused.value) == f"Write rejected: {EMPTY} {refusal}"
    assert ledger.read_text() == content

"""Lots selected at a cost with no currency are named with it where the account holds two currencies (w1/698).

Beancount takes a missing cost currency from everything the account holds, not
from the lots of the posting's own commodity. With a US fund and a euro fund in
one account, `-10 VTI {2025-01-10}` beside another such reduction found none,
and a split, a transfer or a sale of two lots was refused with upstream's bare
"Failed to categorize posting 1" and "posting 3".
"""

from __future__ import annotations

import itertools
import json
import re
import shlex
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding, appending
from cli.main import app
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "USD"

2025-01-01 open Assets:Broker{booking}
2025-01-01 open Assets:New
2025-01-01 open Assets:Cash
2025-01-01 open Expenses:Fees
2025-01-01 open Income:Gains

"""


def _buy(date: str, lot: str, *, account: str = "Assets:Broker") -> str:
    units, cost = lot.split(" {")
    number, currency = cost.rstrip("}").split(",")[0].split()
    paid = -float(units.split()[0]) * float(number)
    return f'{date} * "Buy"\n  {account}  {lot}\n  Assets:Cash  {paid:.2f} {currency}\n\n'


JAN = _buy("2025-01-10", "10 VTI {100.00 USD}")
FEB = _buy("2025-02-10", "10 VTI {150.00 USD}")
EURO_FUND = _buy("2025-03-10", "10 VWCE {90.00 EUR}")
EURO_VTI = _buy("2025-04-10", "10 VTI {80.00 EUR}")


def _books(*entries: str, booking: str = "") -> str:
    return OPENS.format(booking=booking) + "".join(entries)


BOOKS = _books(JAN, FEB, EURO_FUND)
OLD = "Assets:Broker -10 VTI"
SPLIT = [
    f"{OLD} {{2025-01-10}}",
    "Assets:Broker 20 VTI {50.00 USD, 2025-01-10}",
    f"{OLD} {{2025-02-10}}",
    "Assets:Broker 20 VTI {75.00 USD, 2025-02-10}",
]
MOVE = [
    f"{OLD} {{2025-01-10}}",
    "Assets:New 10 VTI {100.00 USD, 2025-01-10}",
    f"{OLD} {{2025-02-10}}",
    "Assets:New 10 VTI {150.00 USD, 2025-02-10}",
]
SALE = [f"{OLD} {{2025-01-10}}", f"{OLD} {{2025-02-10}}", "Assets:Cash 3000.00 USD", "Income:Gains"]
HELD_IN = "names no currency, and Assets:Broker holds lots in USD and EUR"
TWO_DATES = (
    f"the cost {{2025-01-10}} {HELD_IN}: write '{{USD, 2025-01-10}}'. In posting 3, write '{{USD, 2025-02-10}}'."
)


def _by_number(postings: list[str]) -> list[str]:
    """`postings` with each lot selected by its cost number instead of its date."""
    numbers = {f"{OLD} {{2025-01-10}}": f"{OLD} {{100.00}}", f"{OLD} {{2025-02-10}}": f"{OLD} {{150.00}}"}
    return [numbers.get(posting, posting) for posting in postings]


def _ledger(tmp_path: Path, content: str = BOOKS) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(content)
    return ledger


def _add(ledger: Path, postings: list[str], *, json_output: bool = False) -> Any:
    args = ["--json"] if json_output else []
    args += ["--file", str(ledger), "add", "transaction", "Entry", "--date", "2025-06-02"]
    return _bea(ledger.parent, *args, *[arg for posting in postings for arg in ("--posting", posting)])


def _write(ledger: Path, postings: list[str]) -> None:
    adding.answer(ledger, "transaction", {"date": "2025-06-02", "narration": "Entry", "postings": postings})


def _refusal(ledger: Path, postings: list[str]) -> str:
    before = ledger.read_text()
    with pytest.raises(protocol.UsageError) as refused:
        _write(ledger, postings)
    assert ledger.read_text() == before
    message = str(refused.value)
    assert "Failed to categorize" not in message
    return message


def _advised(message: str, postings: list[str]) -> list[list[str]]:
    """`postings` rewritten as a single add's refusal says to, once for every choice of lots it gives."""
    parts = re.split(r"(?:--posting |In posting )(\d+)(?:: |, )", message)[1:]
    forms: dict[int, list[str]] = {}
    for number, said in zip(parts[::2], parts[1::2], strict=True):
        write = re.search(r"write ('.*?')(?:, whichever lot it takes)?\.(?: |$)", said)
        assert write is not None, said
        forms[int(number) - 1] = [form for form in shlex.split(write[1]) if form != "or"]
    rewritten = []
    for choice in itertools.product(*forms.values()):
        costs = dict(zip(forms, choice, strict=True))
        rewritten.append(
            [f"{posting.split(' {')[0]} {costs[at]}" if at in costs else posting for at, posting in enumerate(postings)]
        )
    return rewritten


def _booked(ledger: Path) -> dict[str, list[str]]:
    """The lots each account holds, in a ledger that loads with no errors."""
    from beancount.core.data import Transaction
    from beancount.core.inventory import Inventory

    entries, errors, _ = managed_load.load_file(ledger)
    assert not errors, errors
    held: dict[str, Inventory] = {}
    for entry in entries:
        for posting in entry.postings if isinstance(entry, Transaction) else ():
            if posting.cost is not None:
                held.setdefault(posting.account, Inventory()).add_position(posting)
    return {account: sorted(map(str, lots)) for account, lots in held.items() if not lots.is_empty()}


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_a_split_of_two_lots_by_date_is_given_their_currency_and_following_it_writes(
    tmp_path: Path, json_output: bool
) -> None:
    ledger = _ledger(tmp_path)

    result = _add(ledger, SPLIT, json_output=json_output)

    assert result.returncode == 2, result.stdout + result.stderr
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        message = error["message"]
    else:
        message = " ".join(result.stderr.split()).removeprefix("Error: ")
    assert message == f"--posting 1: {TWO_DATES} Nothing was written."
    assert ledger.read_text() == BOOKS

    [advised] = _advised(message, SPLIT)
    written = _add(ledger, advised)
    assert written.returncode == 0, written.stderr
    assert _bea(tmp_path, "--file", str(ledger), "check").returncode == 0
    assert _booked(ledger)["Assets:Broker"] == [
        "10 VWCE {90.00 EUR, 2025-03-10}",
        "20 VTI {50.00 USD, 2025-01-10}",
        "20 VTI {75.00 USD, 2025-02-10}",
    ]


@pytest.mark.parametrize("booking", ["", ' "FIFO"', ' "NONE"'], ids=["strict", "fifo", "none"])
@pytest.mark.parametrize("by_number", [False, True], ids=["date", "number"])
@pytest.mark.parametrize("postings", [SPLIT, MOVE, SALE], ids=["split", "transfer", "sale"])
def test_two_lots_by_date_or_number_are_given_what_books_the_same_as_with_no_euro_fund(
    tmp_path: Path, postings: list[str], by_number: bool, booking: str
) -> None:
    typed = _by_number(postings) if by_number else postings
    ledger = _ledger(tmp_path, _books(JAN, FEB, EURO_FUND, booking=booking))

    message = _refusal(ledger, typed)
    [advised] = _advised(message, typed)
    _write(ledger, advised)

    # NONE booking matches no lot, so there only the whole cost reduces it.
    first = "{100.00 USD, 2025-01-10}" if "NONE" in booking else "{100.00 USD}" if by_number else "{USD, 2025-01-10}"
    assert advised[0] == f"{OLD} {first}"
    alone = tmp_path / "alone"
    alone.mkdir()
    control = _ledger(alone, _books(JAN, FEB))
    _write(control, postings)
    euro_fund = "10 VWCE {90.00 EUR, 2025-03-10}"
    assert _booked(ledger).pop("Assets:Broker") == sorted([*_booked(control).get("Assets:Broker", []), euro_fund])
    assert _booked(ledger).get("Assets:New") == _booked(control).get("Assets:New")


SAME_DAY = _buy("2025-01-10", "10 VTI {110.00 USD}")
EURO_SAME_DAY = _buy("2025-01-10", "10 VTI {80.00 EUR}")
LABELED = _buy("2025-01-10", '10 VTI {100.00 USD, "Ann\'s"}')
SHORTS = _buy("2025-01-10", "-10 VTI {100.00 USD}") + _buy("2025-02-10", "-10 VTI {150.00 USD}")
BOTH = f"{HELD_IN}: write"


@pytest.mark.parametrize(
    ("content", "postings", "says"),
    [
        # VTI itself is held in both currencies: the lot that matches says which.
        (_books(JAN, FEB, EURO_VTI), SPLIT, TWO_DATES),
        # The other postings say which of two lots bought that day it is.
        (
            _books(JAN, EURO_SAME_DAY, FEB),
            [*MOVE[2:], f"{OLD} {{2025-01-10}}", "Assets:New 10 VTI {80.00 EUR, 2025-01-10}"],
            f"the cost {{2025-02-10}} {BOTH} '{{USD, 2025-02-10}}'. In posting 3, write '{{EUR, 2025-01-10}}'.",
        ),
        # A sale balances with either, so both are given.
        (
            _books(JAN, EURO_SAME_DAY, FEB),
            SALE,
            f"the cost {{2025-01-10}} {BOTH} '{{EUR, 2025-01-10}}' or '{{USD, 2025-01-10}}', whichever lot it takes. "
            "In posting 2, write '{USD, 2025-02-10}'.",
        ),
        # The currency alone leaves two lots bought that day.
        (
            _books(JAN, SAME_DAY, FEB, EURO_FUND),
            SALE,
            f"the cost {{2025-01-10}} {BOTH} '{{100.00 USD, 2025-01-10}}' or '{{110.00 USD, 2025-01-10}}', whichever "
            "lot it takes. In posting 2, write '{USD, 2025-02-10}'.",
        ),
        # Two sales cannot both take one lot, so each is given its own.
        (
            _books(JAN, FEB, _buy("2025-02-20", "10 VTI {160.00 USD}"), EURO_FUND),
            [f"{OLD} {{}}", f"{OLD} {{}}", *SALE[2:]],
            f"the cost {{}} {BOTH} '{{100.00 USD, 2025-01-10}}'. In posting 2, write '{{150.00 USD, 2025-02-10}}'. "
            "Assets:Broker holds 3 VTI lots, taken here oldest first; name the lots that it takes if they are others.",
        ),
        # One reduction, beside postings in two currencies.
        (
            BOOKS,
            [SALE[0], "Assets:Cash 1500.00 USD", "Expenses:Fees 2.00 EUR", "Assets:Cash -2.00 EUR", "Income:Gains"],
            f"the cost {{2025-01-10}} {BOTH} '{{USD, 2025-01-10}}'.",
        ),
        # The units arrive at the lot's own cost.
        (
            BOOKS,
            [MOVE[0], "Assets:New 10 VTI {2025-01-10}", MOVE[2], "Assets:New 10 VTI {150.00, 2025-02-10}"],
            f"the cost {{2025-01-10}} {BOTH} '{{USD, 2025-01-10}}'. In posting 2, write '{{100.00 USD, 2025-01-10}}'. "
            "In posting 3, write '{USD, 2025-02-10}'. In posting 4, write '{150.00 USD, 2025-02-10}'.",
        ),
        (
            _books(LABELED, FEB, EURO_FUND),
            [f'{OLD} {{"Ann\'s"}}', *SALE[1:]],
            f"the cost {{\"Ann's\"}} {BOTH} '{{USD, \"Ann'\"'\"'s\"}}'. In posting 2, write '{{USD, 2025-02-10}}'.",
        ),
        # Units bought back reduce a short.
        (
            _books(SHORTS, EURO_FUND),
            [
                "Assets:Broker 10 VTI {2025-01-10}",
                "Assets:Broker 10 VTI {150.00}",
                "Assets:Cash -2000.00 USD",
                "Income:Gains",
            ],
            f"the cost {{2025-01-10}} {BOTH} '{{USD, 2025-01-10}}'. In posting 2, write '{{150.00 USD}}'.",
        ),
    ],
    ids=[
        "both-currencies",
        "transfer-settles-it",
        "either-currency",
        "either-lot",
        "one-lot-each",
        "one-reduction",
        "both-sides",
        "label",
        "short",
    ],
)
def test_every_cost_the_refusal_gives_writes(tmp_path: Path, content: str, postings: list[str], says: str) -> None:
    ledger = _ledger(tmp_path, content)

    message = _refusal(ledger, postings)

    assert message == f"--posting 1: {says} Nothing was written."
    for advised in _advised(message, postings):
        ledger.write_text(content)
        _write(ledger, advised)
        _booked(ledger)


@pytest.mark.parametrize(
    ("content", "postings", "says"),
    [
        (
            BOOKS,
            [f"{OLD} {{2025-01-11}}", *SALE[1:]],
            "the cost {2025-01-11} names no currency and matches none of the VTI lots Assets:Broker holds: name the "
            "lot it takes, '{100.00 USD, 2025-01-10}' or '{150.00 USD, 2025-02-10}'. In posting 2, write "
            "'{USD, 2025-02-10}'.",
        ),
        (
            BOOKS,
            ["Assets:New -10 VTI {2025-01-10}", "Assets:New -10 VTI {2025-02-10}", *SALE[2:]],
            "the cost {2025-01-10} names no currency, and Assets:New holds no VTI lots to take one from: name the "
            "account that holds them, or write the cost with its number and currency to open a short.",
        ),
        (
            BOOKS,
            [*SPLIT, "Expenses:Fees 7.00 USD"],
            f"{TWO_DATES} Beancount would still refuse the transaction: Transaction does not balance: (7.00 USD).",
        ),
        (
            BOOKS,
            ["Assets:Broker -15 VTI {2025-01-10}", *SALE[1:]],
            f"the cost {{2025-01-10}} {HELD_IN}: write '{{USD, 2025-01-10}}'. In posting 2, write "
            "'{USD, 2025-02-10}'. Beancount would still refuse the transaction: Not enough lots to reduce "
            '"-15 VTI {2025-01-10}": 10 VTI {100.00 USD, 2025-01-10}.',
        ),
    ],
    ids=["no-such-lot", "no-lots", "unbalanced", "more-than-held"],
)
def test_what_a_currency_alone_would_not_mend_is_said(
    tmp_path: Path, content: str, postings: list[str], says: str
) -> None:
    assert f"--posting 1: {says}" in _refusal(_ledger(tmp_path, content), postings)


@pytest.mark.parametrize(
    ("content", "postings"),
    [
        (_books(JAN, FEB), SPLIT),
        (_books(JAN, FEB), MOVE),
        (_books(JAN, FEB), SALE),
        (_books(JAN, FEB), _by_number(SPLIT)),
        (BOOKS, SPLIT[:2]),
        (BOOKS, [posting.replace("{2025", "{USD, 2025") for posting in SPLIT]),
        (BOOKS, [f"{SALE[0]} @ 150.00 USD", f"{SALE[1]} @ 150.00 USD", *SALE[2:]]),
        (BOOKS, ["Assets:Broker 5 VTI {160.00}", "Assets:Cash -800.00 USD"]),
    ],
    ids=["split", "transfer", "sale", "number", "one-lot", "currency-named", "priced-sale", "purchase"],
)
def test_what_booking_can_settle_is_written_as_typed(tmp_path: Path, content: str, postings: list[str]) -> None:
    ledger = _ledger(tmp_path, content)

    _write(ledger, postings)

    written = " ".join(ledger.read_text()[len(content) :].split())
    assert all(" ".join(posting.split()) in written for posting in postings)
    _booked(ledger)


def test_a_transfer_that_would_redate_its_lot_is_told_the_other_currencies_with_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    typed = [MOVE[0], "Assets:New 10 VTI {100.00 USD}", *MOVE[2:]]

    message = _refusal(ledger, typed)

    assert "with the lot's date to keep it: 'Assets:New 10 VTI {100.00 USD, 2025-01-10}'." in message
    assert (
        "Give the other costs a currency too, since booking finds none for them here. In posting 1, write "
        "'{USD, 2025-01-10}'. In posting 3, write '{USD, 2025-02-10}'." in message
    )


def test_a_transfer_that_names_no_lot_carries_the_euro_fund_moved_beside_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    euro = "{90.00 EUR, 2025-03-10}"
    typed = [f"{OLD} {{}}", MOVE[1], "Assets:Broker -10 VWCE {2025-03-10}", f"Assets:New 10 VWCE {euro}"]

    message = _refusal(ledger, typed)

    form = re.search(r"For a transfer.*?: ('.*?')\.(?: |$)", message)
    assert form is not None, message
    advised = re.findall(r"'([^']*)'", form[1])
    assert advised == [
        f"{OLD} {{100.00 USD, 2025-01-10}}",
        MOVE[1],
        f"Assets:Broker -10 VWCE {euro}",
        f"Assets:New 10 VWCE {euro}",
    ]
    _write(ledger, advised)
    assert _booked(ledger)["Assets:Broker"] == ["10 VTI {150.00 USD, 2025-02-10}"]


def _row(postings: list[str], narration: str, date: str = "2025-06-02") -> dict[str, Any]:
    legs = [posting.partition(" ") for posting in postings]
    parts = [{"account": account, "amount": amount} if amount else {"account": account} for account, _, amount in legs]
    return {"date": date, "narration": narration, "postings": parts}


FEE = ["Expenses:Fees 5.00 USD", "Assets:Cash -5.00 USD"]


@pytest.mark.parametrize(
    ("postings", "costs"),
    [
        (SPLIT, {0: ("{2025-01-10}", "{USD, 2025-01-10}"), 2: ("{2025-02-10}", "{USD, 2025-02-10}")}),
        (MOVE, {0: ("{2025-01-10}", "{USD, 2025-01-10}"), 2: ("{2025-02-10}", "{USD, 2025-02-10}")}),
        (_by_number(SALE), {0: ("{100.00}", "{100.00 USD}"), 1: ("{150.00}", "{150.00 USD}")}),
    ],
    ids=["split", "transfer", "sale-by-number"],
)
def test_bulk_names_each_posting_and_partial_writes_the_other_rows(
    tmp_path: Path, postings: list[str], costs: dict[int, tuple[str, str]]
) -> None:
    ledger = _ledger(tmp_path)
    source = tmp_path / "rows.json"
    source.write_text(
        json.dumps([_row(FEE, "Fee"), _row(postings, "Lots"), _row([*FEE, "Assets:Cash 1.00 USD"], "Bad")])
    )
    argv = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(source)]
    expected = [
        *[f"Row 2, postings.{at}.cost: the cost {old} {HELD_IN}: write '{new}'." for at, (old, new) in costs.items()],
        "Row 3: Proposed append (not written): Transaction does not balance: (1.00 USD)",
    ]

    whole = _bea(tmp_path, *argv)
    assert whole.returncode == 1, whole.stdout
    error = json.loads(whole.stderr)["error"]
    assert error["details"] == expected
    assert error["message"].endswith("Pass --partial to append the 1 valid row.")
    assert ledger.read_text() == BOOKS

    partial = _bea(tmp_path, *argv, "--partial")
    assert partial.returncode == 1, partial.stdout
    error = json.loads(partial.stderr)["error"]
    assert error["details"] == expected
    assert (error["result"]["written_rows"], error["result"]["rejected_rows"]) == ([0], [1, 2])
    assert "VTI" not in ledger.read_text()[len(BOOKS) :]

    for at, (old, new) in costs.items():
        postings = [posting.replace(old, new) if at == n else posting for n, posting in enumerate(postings)]
    source.write_text(json.dumps([_row(postings, "Lots")]))
    assert _bea(tmp_path, *argv).returncode == 0
    assert _bea(tmp_path, "--file", str(ledger), "check").returncode == 0


def _bulk(ledger: Path, *rows: dict[str, Any]) -> list[str]:
    """The detail lines a batch is refused with; empty when it is written."""
    try:
        adding.answer(ledger, "transactions", {"rows": list(rows)})
    except protocol.LedgerError as refused:
        return refused.details
    return []


def test_bulk_still_finds_the_order_that_books_such_a_row(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    sold = _row(["Assets:Broker -10 VWCE {90.00 EUR} @ 90.00 EUR", "Assets:Cash 900.00 EUR"], "Sell the euro fund")

    # Booked after the euro fund is gone, every lot left is in dollars.
    assert _bulk(ledger, _row(SPLIT, "Split"), sold) == []

    written = ledger.read_text()[len(BOOKS) :]
    assert written.index("Sell the euro fund") < written.index("Split")
    assert _booked(ledger)["Assets:Broker"] == ["20 VTI {50.00 USD, 2025-01-10}", "20 VTI {75.00 USD, 2025-02-10}"]


def test_bulk_judges_a_later_row_by_what_the_first_leaves(tmp_path: Path) -> None:
    content = _books(JAN, SAME_DAY, FEB, EURO_FUND)
    ledger = _ledger(tmp_path, content)
    first = [f"{OLD} {{100.00}}", MOVE[1], *MOVE[2:]]
    second = [f"{OLD} {{2025-01-10}}", "Assets:Cash 1500.00 USD", "Expenses:Fees 2.00 EUR", "Assets:Cash -2.00 EUR"]

    details = _bulk(ledger, _row(first, "Move"), _row([*second, "Income:Gains"], "Sell", "2025-06-03"))

    # Alone, `{USD, 2025-01-10}` would match both lots of that day; the first row moves one of them.
    assert [detail.partition(": ")[0] for detail in details] == [
        "Row 1, postings.0.cost",
        "Row 1, postings.2.cost",
        "Row 2, postings.0.cost",
    ]
    assert details[2].endswith("write '{USD, 2025-01-10}'.")
    fixed = [_row([posting.replace("{2025", "{USD, 2025") for posting in first], "Move")]
    fixed[0]["postings"][0]["amount"] = "-10 VTI {100.00 USD}"
    fixed.append(_row([second[0].replace("{2025", "{USD, 2025"), *second[1:], "Income:Gains"], "Sell", "2025-06-03"))
    assert _bulk(ledger, *fixed) == []


def test_ask_is_told_every_posting_to_rewrite(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    text = '2025-06-02 * "Split"\n' + "".join(f"  {posting}\n" for posting in SPLIT)

    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, text, dry_run=True)

    assert str(refused.value) == f"Write rejected: posting 1, Assets:Broker: {TWO_DATES}"
    assert ledger.read_text() == BOOKS


IMPORTER = """\
from beancount.parser import parser


class Splits:
    name = "splits"

    def identify(self, filepath):
        return filepath.endswith("split.txt")

    def account(self, filepath):
        return "Assets:Broker"

    def extract(self, filepath, existing):
        return parser.parse_file(filepath)[0]


CONFIG = [Splits()]
"""


def test_import_marks_the_split_invalid_with_every_posting_to_rewrite(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "split.txt").write_text('2025-06-02 * "Split"\n' + "".join(f"  {posting}\n" for posting in SPLIT))
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "split.txt")]
    args += ["--config", str(tmp_path / "imp.py")]

    payload = json.loads(CliRunner().invoke(app, args).stdout)

    [row] = (payload.get("data") or payload["error"]["result"])["rows"]
    assert row["status"] == "invalid"
    assert "write '{USD, 2025-01-10}'" in row["reason"]
    assert "write '{USD, 2025-02-10}'" in row["reason"]
    assert "Failed to categorize" not in row["reason"]
    assert CliRunner().invoke(app, [*args, "--apply"]).exit_code == 1
    assert ledger.read_text() == BOOKS

"""A sale that names a lot its account does not hold is answered when it posts to one account twice (w1/743).

The refusal of w1/735 stopped with `AttributeError: type object 'MISSING' has no attribute 'number'` where one of the
two postings had no amount. It compared postings with `==` and `in`, field by field: with the accounts equal Beancount
compares the amounts, and reads `.number` of the bare `MISSING` class that stands for one left open.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, NoReturn

import pytest
from beancount import loader
from beancount.core import data
from typer.testing import CliRunner

from bea_engine.ledger import appending
from cli.main import app
from tests.test_lot_named_where_none_is_held import _add, _forms, _ledger, _refused, _row, _said
from tests.test_uncosted_sale_refused import _bea

BOOKS = """option "operating_currency" "USD"
2024-01-01 open Assets:Schwab
2024-01-01 open Assets:Vanguard
2024-01-01 open Assets:Cash USD
2024-01-01 open Income:Gains
2024-01-01 open Income:Interest
2024-01-01 open Expenses:Fees
2024-01-01 open Equity:Opening-Balances

2024-01-05 * "Buy"
  Assets:Schwab  10 HOOL {100.00 USD, "X"}
  Equity:Opening-Balances
"""
MORE = '\n2024-01-09 * "Buy"\n  Assets:Schwab  10 HOOL {110.00 USD}\n  Equity:Opening-Balances\n'
DAY = "2024-03-01"
LOT, HALF = "{100.00 USD, 2024-01-05}", "{50.00 USD, 2024-01-05}"
SOLD, CASH = "Assets:Vanguard -10 HOOL {2024-01-05}", "Assets:Cash 1200.00 USD"
TYPED, GAINS = "Income:Gains -50.00 USD", "Income:Gains"
LEAD = f'Assets:Vanguard holds no HOOL on {DAY}, so "-10 HOOL {{2024-01-05}}" has no lot to sell'
FROM_SCHWAB = "To sell from Assets:Schwab, name it in the leg: "
IN_SCHWAB = "To record it in Assets:Schwab, name that account in each posting: "
RIGHT = "'Assets:Schwab -10 HOOL {2024-01-05} @ 120.00 USD'"
HAD_IT = " If Assets:Vanguard had it by then"
NOTHING_LEFT = ", and leave out the Income:Gains with no amount, since nothing is left for it."


def _booked(ledger: Path) -> list[str]:
    """The postings of the ledger's last transaction as Beancount books them, checking that it loads."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    return sorted(f"{leg.account} {leg.units}" for leg in entries[-1].postings)


def test_the_commands_of_the_report_in_text_and_json(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    add = ["add", "transaction", "Sell HOOL", "--date", DAY]
    postings = [arg for posting in (SOLD, CASH, TYPED, GAINS) for arg in ("-p", posting)]

    text = _bea(tmp_path, "--file", str(ledger), *add, *postings)
    as_json = _bea(tmp_path, "--json", "--file", str(ledger), *add, *postings)
    control = _bea(tmp_path, "--file", str(ledger), *add, "-p", SOLD, "-p", CASH, "-p", GAINS)

    assert text.returncode == as_json.returncode == control.returncode == 1, text.stdout + as_json.stdout
    assert "MISSING" not in text.stderr
    assert text.stderr == control.stderr
    assert f"{LEAD}. HOOL is held at cost in Assets:Schwab: 10 HOOL " in " ".join(text.stderr.split())
    error = json.loads(as_json.stderr)["error"]
    assert error["category"] == "validation"
    assert f"{FROM_SCHWAB}{RIGHT}.{HAD_IT}" in " ".join(error["details"])
    assert ledger.read_text() == BOOKS

    # Followed as printed beside the postings kept, it is what the broker that holds the lot takes.
    kept = [arg.replace("Assets:Vanguard -10 HOOL {2024-01-05}", RIGHT.strip("'")) for arg in postings]
    assert _bea(tmp_path, "--file", str(ledger), *add, *kept).returncode == 0
    assert _booked(ledger) == [
        "Assets:Cash 1200.00 USD",
        "Assets:Schwab -10 HOOL",
        "Income:Gains -150.00 USD",
        "Income:Gains -50.00 USD",
    ]


@pytest.mark.parametrize("cost", ["{2024-01-05}", '{"X"}', "{USD}", LOT])
@pytest.mark.parametrize("last", [True, False], ids=["open-last", "open-first"])
def test_the_answer_is_that_of_one_gains_posting_and_keeps_the_amount_typed(
    tmp_path: Path, cost: str, last: bool
) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    sold = f"Assets:Vanguard -10 HOOL {cost}"
    others = [CASH, TYPED, GAINS] if last else [GAINS, CASH, TYPED]

    said = _refused(ledger, *([sold, *others] if last else [*others, sold]), date=DAY)

    assert said == _refused(ledger, sold, CASH, GAINS, date=DAY)
    sale = _forms(said, FROM_SCHWAB)
    assert sale == [f"Assets:Schwab -10 HOOL {cost} @ 120.00 USD"]
    assert _add(ledger, *others, *sale, date=DAY) == ""
    assert [leg for leg in _booked(ledger) if GAINS in leg] == ["Income:Gains -150.00 USD", "Income:Gains -50.00 USD"]


@pytest.mark.parametrize(
    ("others", "inferred"),
    [
        ((TYPED, "Assets:Cash 1195.00 USD", "Expenses:Fees 5.00 USD", "Expenses:Fees"), "Expenses:Fees -150.00 USD"),
        (("Assets:Cash", CASH, TYPED), "Assets:Cash -150.00 USD"),
        ((CASH, TYPED, "Assets:Cash"), "Assets:Cash -150.00 USD"),
        (("Assets:Vanguard", "Assets:Vanguard 1200.00 USD", TYPED), "Assets:Vanguard -150.00 USD"),
        ((CASH, TYPED, TYPED, GAINS), "Income:Gains -100.00 USD"),
        ((GAINS, "Income:Interest -50.00 USD", CASH), "Income:Gains -150.00 USD"),
        (("Assets:Cash 995.00 USD", "Expenses:Fees"), "Expenses:Fees 5.00 USD"),
    ],
    ids=[
        "fees",
        "cash-open-first",
        "cash-open-last",
        "cash-at-the-broker",
        "one-gain-typed-twice",
        "two-accounts",
        "fee-alone",
    ],
)
def test_whichever_account_is_posted_twice_the_postings_kept_are_all_booked(
    tmp_path: Path, others: tuple[str, ...], inferred: str
) -> None:
    ledger = _ledger(tmp_path, BOOKS)

    said = _refused(ledger, SOLD, *others, date=DAY)

    assert LEAD in said
    [sale] = _forms(said, FROM_SCHWAB)
    assert f"'{sale}'.{HAD_IT}" in said
    # Money with no amount is some of what they went for, so the price is not known (w1/797).
    assert ("PRICE" in sale) is (TYPED in others and GAINS not in others)
    assert _add(ledger, sale.replace("PRICE", "120.00"), *others, date=DAY) == ""
    stated = [posting for posting in others if " " in posting]
    assert _booked(ledger) == sorted(["Assets:Schwab -10 HOOL", inferred, *stated])


def test_two_equal_sales_are_two(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    half = "Assets:Vanguard -5 HOOL {USD}"

    said = _refused(ledger, half, half, CASH, TYPED, GAINS, date=DAY)

    assert '"-5 HOOL {USD}" and "-5 HOOL {USD}" have no lots to sell' in said
    sales = _forms(said, "To sell from Assets:Schwab, name it in each leg: ")
    assert sales == ["Assets:Schwab -5 HOOL {USD} @ 120.00 USD"] * 2
    assert _add(ledger, *sales, CASH, TYPED, GAINS, date=DAY) == ""
    assert _booked(ledger).count("Assets:Schwab -5 HOOL") == 2


def test_ask_text_with_a_currency_and_no_number(tmp_path: Path) -> None:
    def asked(*postings: str) -> str:
        ledger = _ledger(tmp_path, BOOKS)
        text = f'\n{DAY} * "Sell"\n' + "".join(f"  {posting}\n" for posting in postings)
        return _said(lambda: appending.answer(ledger, text), ledger)

    # Two are open in the end, so nothing is said of either.
    said = asked(SOLD, CASH, "Income:Gains USD", GAINS)
    assert f"{LEAD}. " in said
    assert f"{FROM_SCHWAB}{RIGHT}.{HAD_IT}" in said

    said = asked(f"Assets:Vanguard -10 HOOL {LOT}", f"Assets:Vanguard HOOL {HALF}", "Assets:Vanguard 5.00 USD")
    assert (
        f"{IN_SCHWAB}'Assets:Schwab -10 HOOL {LOT}', 'Assets:Schwab HOOL {HALF}' and 'Assets:Schwab 5.00 USD'." in said
    )


@pytest.mark.parametrize("last", [True, False], ids=["open-last", "open-first"])
def test_the_open_posting_is_left_out_only_where_nothing_is_left_for_it(tmp_path: Path, last: bool) -> None:
    def sale(cash: str, *gains: str) -> list[str]:
        return ["Assets:Vanguard -10 HOOL {USD}", f"Assets:Cash {cash} USD", *(gains if last else reversed(gains))]

    # Two lots, so that the form states the cost: every amount is then written, and bea refuses an open one of 0.
    ledger = _ledger(tmp_path, BOOKS + MORE)
    [form] = _forms(
        said := _refused(ledger, *sale("1200.00", "Income:Gains -200.00 USD", GAINS), date=DAY), FROM_SCHWAB
    )
    assert f"'{form}'{NOTHING_LEFT}{HAD_IT}" in said
    assert _add(ledger, form, CASH, "Income:Gains -200.00 USD", date=DAY) == ""

    # Sold at cost: the open one takes the other's amount back, and leaving both out would lose what was typed.
    ledger.write_text(BOOKS + MORE)
    [form] = _forms(said := _refused(ledger, *sale("1000.00", TYPED, GAINS), date=DAY), FROM_SCHWAB)
    assert f"'{form}'.{HAD_IT}" in said
    assert _add(ledger, form, "Assets:Cash 1000.00 USD", TYPED, GAINS, date=DAY) == ""
    assert "Income:Gains 50.00 USD" in _booked(ledger)

    # As before with one gains posting, which a sale at cost does not need.
    ledger.write_text(BOOKS + MORE)
    said = _refused(ledger, *sale("1000.00", GAINS), date=DAY)
    assert f", and leave out Income:Gains, since it books no gain.{HAD_IT}" in said


@pytest.mark.parametrize(
    ("beside", "moved", "keep"),
    [
        (
            ("Assets:Vanguard 5.00 USD", "Assets:Vanguard"),
            ", 'Assets:Schwab 5.00 USD' and Assets:Schwab with no amount.",
            "",
        ),
        (("Income:Gains -5.00 USD", GAINS), ".", " Keep the other postings, Income:Gains with no amount among them."),
        ((GAINS, "Income:Gains -5.00 USD"), ".", " Keep the other postings, Income:Gains with no amount among them."),
        (("Assets:Schwab", "Assets:Schwab 5.00 USD"), ".", " Keep the other postings, Assets:Schwab with no amount"),
    ],
    ids=["cash-at-the-broker", "gains", "gains-open-first", "cash-where-the-lot-is"],
)
def test_a_split_recorded_where_the_lot_is_takes_the_open_posting_along(
    tmp_path: Path, beside: tuple[str, ...], moved: str, keep: str
) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    old, new = f"-10 HOOL {LOT}", f"20 HOOL {HALF}"

    said = _refused(ledger, f"Assets:Vanguard {old}", f"Assets:Vanguard {new}", *beside, date=DAY)

    joined = ", " if keep == "" else " and "
    assert f"{IN_SCHWAB}'Assets:Schwab {old}'{joined}'Assets:Schwab {new}'{moved}{keep}" in said
    beside = tuple(posting.replace("Vanguard", "Schwab") for posting in beside)
    assert _add(ledger, f"Assets:Schwab {old}", f"Assets:Schwab {new}", *beside, date=DAY) == ""
    assert {"Assets:Schwab 20 HOOL", next(posting for posting in beside if " " in posting)} <= set(_booked(ledger))


@pytest.mark.parametrize("partial", [False, True], ids=["all-or-nothing", "partial"])
def test_bulk_rows(tmp_path: Path, partial: bool) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    source = tmp_path / "rows.json"
    sale = _row(
        DAY, "Sell", *((name, amount) for name, _, amount in (p.partition(" ") for p in (SOLD, CASH, TYPED, GAINS)))
    )
    food = _row("2024-02-01", "Food", ("Expenses:Fees", "5.00 USD"), ("Assets:Cash", ""))
    source.write_text(json.dumps([food, sale]))

    args = ["add", "transactions", "--from", str(source), *["--partial"] * partial]
    refused = _bea(tmp_path, "--json", "--file", str(ledger), *args)

    assert refused.returncode == 1, refused.stdout
    error = json.loads(refused.stderr)["error"]
    [detail] = [line for line in error["details"] if line.startswith("Row ")]
    assert detail.startswith("Row 2: ")
    assert LEAD in detail
    assert f"{FROM_SCHWAB}{RIGHT}.{HAD_IT}" in detail
    assert error["result"]["written"] == int(partial)
    assert ("Food" in ledger.read_text()) is partial


IMPORTER = """\
import datetime
from decimal import Decimal
from beancount.core import amount, data, position
from beancount.core.number import MISSING


class Broker:
    name = "broker"

    def identify(self, filepath):
        return filepath.endswith("broker.txt")

    def account(self, filepath):
        return "Assets:Vanguard"

    def date(self, filepath):
        return datetime.date(2024, 3, 1)

    def filename(self, filepath):
        return None

    def extract(self, filepath, existing):
        def entry(line, title, *legs):
            postings = [data.Posting(account, units, cost, None, None, None) for account, units, cost in legs]
            meta, day = data.new_metadata(filepath, line), datetime.date(2024, 3, 1)
            return data.Transaction(meta, day, "*", None, title, frozenset(), frozenset(), postings)

        def usd(number):
            return amount.Amount(Decimal(number), "USD")

        lot = position.CostSpec(MISSING, None, MISSING, datetime.date(2024, 1, 5), None, False)
        return [
            entry(1, "Fee", ("Assets:Vanguard", usd("-5.00"), None), ("Expenses:Fees", usd("5.00"), None)),
            entry(
                2,
                "Sell",
                ("Assets:Vanguard", amount.Amount(Decimal("-10"), "HOOL"), lot),
                ("Assets:Cash", usd("1200.00"), None),
                ("Income:Gains", usd("-50.00"), None),
                ("Income:Gains", None, None),
            ),
        ]


CONFIG = [Broker()]
"""


def test_ask_text_and_an_import_that_also_has_a_good_row(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    text = f'\n{DAY} * "Sell"\n  {SOLD}\n  {CASH}\n  {TYPED}\n  {GAINS}\n'
    assert f"{LEAD}. HOOL is held at cost" in _said(lambda: appending.answer(ledger, text), ledger)

    (tmp_path / "broker_743.py").write_text(IMPORTER)
    (tmp_path / "broker.txt").write_text("sale")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "broker.txt")]
    preview = CliRunner().invoke(app, [*args, "--config", str(tmp_path / "broker_743.py")])

    assert preview.exit_code == 0, preview.stdout + preview.stderr
    fee, sale = json.loads(preview.stdout)["data"]["rows"]
    assert (fee["status"], sale["status"]) == ("new", "invalid")
    assert LEAD in sale["reason"]
    assert f"{FROM_SCHWAB}{RIGHT}.{HAD_IT}" in sale["reason"]
    assert ledger.read_text() == BOOKS


@pytest.fixture
def by_identity(monkeypatch: pytest.MonkeyPatch) -> None:
    """Fail where two postings are compared by value: one may be open, and two alike are still two."""

    def compared(self: Any, other: Any) -> NoReturn:
        raise AssertionError(f"compared {self} with {other}")

    monkeypatch.setattr(data.Posting, "__eq__", compared)
    monkeypatch.setattr(data.Posting, "__ne__", compared)


@pytest.mark.usefixtures("by_identity")
@pytest.mark.parametrize("last", [True, False], ids=["open-last", "open-first"])
@pytest.mark.parametrize(
    "entry",
    [
        (SOLD, CASH),
        (f"Assets:Vanguard -10 HOOL {LOT}", CASH),
        (SOLD, f"Assets:Vanguard 10 GOOX {LOT}"),
        (SOLD, f"Assets:Vanguard 20 HOOL {HALF}"),
        ("Assets:Vanguard -10 HOOL {}", f"Assets:Vanguard 20 HOOL {HALF}"),
        ("Assets:Vanguard -10 HOOL {100.00 USD}", "Assets:Vanguard 20 HOOL {50.00 USD}"),
        (SOLD, f"Assets:Schwab 10 HOOL {LOT}"),
    ],
    ids=["sale", "sale-at-its-cost", "ticker-change", "split", "split-with-braces", "undated-split", "transfer"],
)
def test_no_two_postings_are_compared_by_value(tmp_path: Path, entry: tuple[str, ...], last: bool) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    for account in (GAINS, "Assets:Cash", "Assets:Vanguard", "Assets:Schwab", "Expenses:Fees"):
        legs = [*entry, *[f"{account} -5.00 USD"] * 2, account]
        assert "holds no HOOL" in _refused(ledger, *(legs if last else reversed(legs)), date=DAY)


@pytest.mark.usefixtures("by_identity")
def test_two_equal_sales_a_plugin_moves_to_another_account(tmp_path: Path) -> None:
    (tmp_path / "rename_743.py").write_text(
        "from beancount.core import data\n"
        "__plugins__ = ['rename']\n"
        "def rename(entries, options):\n"
        "    def there(leg):\n"
        "        return leg._replace(account=leg.account.replace('Vanguard', 'Fidelity'))\n"
        "    def renamed(entry):\n"
        "        if not isinstance(entry, data.Transaction):\n"
        "            return entry\n"
        "        return entry._replace(postings=[there(leg) for leg in entry.postings])\n"
        "    return [renamed(entry) for entry in entries], []\n"
    )
    plugged = 'option "insert_pythonpath" "TRUE"\nplugin "rename_743"\n2024-01-01 open Assets:Fidelity\n'
    half = f"-5 HOOL {LOT}"

    said = _refused(_ledger(tmp_path, plugged + BOOKS), *[f"Assets:Vanguard {half}"] * 2, CASH, TYPED, GAINS, date=DAY)

    assert f'Assets:Fidelity holds no HOOL on {DAY}, so "{half}" and "{half}" have no lots to sell' in said

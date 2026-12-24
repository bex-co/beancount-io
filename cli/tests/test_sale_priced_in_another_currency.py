"""A sale kept from its lot only by its price's currency is told so, with the way to write it (w1/707).

`-0.1 BTC {} @ 50000.00 EUR` beside `0.5 BTC {30000.00 USD}` was refused "No
position matches -0.1 BTC {} …; it holds (0.5 BTC {30000.00 USD, …})", which
lists the lot that does match and gives no way on. With the lot's cost typed
(`{30000.00 USD} @ 50000.00 EUR`) it was "Cost and price currencies must
match", with none either. The same sale with no `{}` was already told to price
it in USD (w1/458). A sale that really matches nothing keeps its words.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import AgentInfo, FunctionModel
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import adding, appending
from bea_engine.ledger.models import _FRAGMENT_HELP
from cli.ask.agent import BqlDeps, WritePermission, make_agent
from cli.main import app
from tests.test_uncosted_payment_refused import (
    COINS,
    EURO_COINS,
    IMPORTER,
    LATER_COINS,
    _add,
    _books,
    _entry,
    _gains,
    _holdings,
    _ledger,
    _row,
)
from tests.test_uncosted_sale_refused import _bea

NO_LOT = "Proposed append (not written): No position matches "
MISMATCH = "Cost and price currencies must match: USD != EUR"
EUROS = "Assets:Euros 5000.00 EUR"
HELD = "0.5 BTC {30000.00 USD, 2025-01-10}"
ADVICE = (
    "For a sale of shares held at cost, price it in its lot's currency: Assets:Exchange holds BTC only at a cost in "
    "{held}, and Beancount reduces a lot only at a price in its cost currency, not at one in EUR. Price the sale in "
    "{price_in}, and the EUR proceeds at their {price_in} rate, with a gains leg to balance."
)
IN_USD = ADVICE.format(held="USD", price_in="USD")

SMALL = _entry("2025-01-10", "Assets:Exchange  0.05 BTC {30000.00 USD}", "Assets:Cash  -1500.00 USD")
POUNDS = _entry("2025-02-10", "Assets:Exchange  0.5 BTC {25000.00 GBP}", "Equity:Opening  -12500.00 GBP")
COLD = _entry("2025-01-10", 'Assets:Exchange  0.5 BTC {30000.00 USD, "cold"}', "Assets:Cash  -15000.00 USD")
BESIDE_COLD = _entry(
    "2025-01-10",
    'Assets:Exchange  0.05 BTC {30000.00 USD, "cold"}',
    "Assets:Exchange  0.5 BTC {30000.00 USD}",
    "Assets:Cash  -16500.00 USD",
)
SHORT = _entry("2025-01-10", "Assets:Exchange  -0.5 BTC {30000.00 USD}", "Assets:Cash  15000.00 USD")
ETH = _entry("2025-01-10", "Assets:Stock  5 ETH {2000.00 USD}", "Assets:Cash  -10000.00 USD")


def _sale(cost: str, units: str = "-0.1 BTC", price: str = "@ 50000.00 EUR") -> str:
    return f"Assets:Exchange {units} {cost} {price}"


def _not_priced(cost: str, held: str = HELD, **sale: str) -> str:
    return f"'{_sale(cost, **sale)}' is not priced in the currency of the lot it sells; Assets:Exchange holds ({held})"


def _refused(ledger: Path, *legs: str) -> str:
    """What the engine refuses `legs` for as raw text, as `bea ask` sends them: its details, or its message."""
    before = ledger.read_text()
    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(ledger, _entry("2025-06-01", *legs))
    assert ledger.read_text() == before
    return " ".join(refused.value.details or [str(refused.value)])


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize(
    ("content", "legs", "code", "says"),
    [
        (_books(COINS), [_sale("{}"), EUROS, "Income:Gains"], 1, f"{_not_priced('{}')} {IN_USD}"),
        (
            _books(COINS, booking=' "FIFO"'),
            [_sale("{}"), EUROS, "Income:Gains"],
            1,
            f"{_not_priced('{}')} {IN_USD}",
        ),
        (
            _books(COINS, LATER_COINS),
            [_sale("{}"), EUROS, "Income:Gains"],
            1,
            f"{_not_priced('{}', f'{HELD}, 0.5 BTC {{40000.00 USD, 2025-02-10}}')} {IN_USD} 2 lots match, so name the "
            "one sold: 'Assets:Exchange -0.1 BTC {30000.00 USD, 2025-01-10} @ PRICE USD'.",
        ),
        (
            _books(COINS),
            [_sale("{2025-01-10}"), EUROS, "Income:Gains"],
            1,
            f"{_not_priced('{2025-01-10}')} {IN_USD}",
        ),
        (_books(COINS), [_sale("{30000.00 USD}"), EUROS, "Income:Gains"], 2, f"{MISMATCH}. {IN_USD}"),
        (
            _books(ETH),
            ["Assets:Stock -2 ETH {} @ 0.05 BTC", "Assets:Exchange 0.1 BTC", "Income:Gains"],
            1,
            "'Assets:Stock -2 ETH {} @ 0.05 BTC' is not priced in the currency of the lot it sells; Assets:Stock holds "
            "(5 ETH {2000.00 USD, 2025-01-10}) "
            + IN_USD.replace("Assets:Exchange holds BTC", "Assets:Stock holds ETH").replace("EUR", "BTC"),
        ),
    ],
    ids=["one-lot", "fifo", "two-lots", "by-date", "by-cost", "swap"],
)
def test_the_refusal_says_why_and_how_to_write_the_sale(
    tmp_path: Path, content: str, legs: list[str], code: int, says: str, json_output: bool
) -> None:
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, *legs, json_output=json_output)

    assert result.returncode == code, result.stdout + result.stderr
    if json_output:
        text = " ".join(json.loads(result.stderr)["error"]["details"])
    else:
        text = " ".join(result.stderr.split())
    assert text.endswith(says)
    assert "No position matches" not in text
    assert ledger.read_text() == content


NAMED = "Assets:Exchange -{units} BTC {{{cost}}} @ PRICE USD"
LATER = "40000.00 USD, 2025-02-10"
FIRST = "30000.00 USD, 2025-01-10"
COLD_LOT = f'{FIRST}, "cold"'
BY_LOT = "Reduce the lots oldest first, one priced leg each, since "


@pytest.mark.parametrize(
    ("content", "units", "cost", "says", "forms", "gain", "left"),
    [
        # One lot matches: the posting as typed, priced in dollars.
        *(
            (_books(COINS, booking=booking), "0.1", cost, "", [], "2500", [f"0.4 BTC {{{FIRST}}}"])
            for booking in ("", ' "FIFO"', ' "LIFO"')
            for cost in ("{}", "{2025-01-10}", "{30000.00}", "{30000.00 USD}", f"{{{FIRST}}}")
        ),
        (_books(COLD), "0.1", '{"cold"}', "", [], "2500", [f"0.4 BTC {{{COLD_LOT}}}"]),
        (_books(COINS, LATER_COINS), "0.1", "{2025-02-10}", "", [], "1500", None),
        # Several do: the booking picks, or the lot is named, or each lot gets its posting.
        (_books(SMALL, LATER_COINS, booking=' "FIFO"'), "0.1", "{}", "", [], "2000", [f"0.45 BTC {{{LATER}}}"]),
        (_books(SMALL, LATER_COINS, booking=' "LIFO"'), "0.1", "{}", "", [], "1500", None),
        (_books(SMALL, LATER_COINS), "0.55", "{}", "", [], "8750", []),
        (
            _books(SMALL, LATER_COINS),
            "0.1",
            "{}",
            "2 lots match, so name the one sold: ",
            [NAMED.format(units="0.1", cost=LATER)],
            "1500",
            None,
        ),
        (
            _books(SMALL, LATER_COINS),
            "0.52",
            "{}",
            f"{BY_LOT}no single lot holds the units sold: ",
            [NAMED.format(units="0.05", cost=FIRST), NAMED.format(units="0.47", cost=LATER)],
            "8300",
            [f"0.03 BTC {{{LATER}}}"],
        ),
        *(
            (
                _books(BESIDE_COLD),
                "0.1",
                cost,
                f"{BY_LOT}the lot that holds the units sold has no label",
                [NAMED.format(units="0.05", cost=COLD_LOT), NAMED.format(units="0.05", cost=FIRST)],
                "2500",
                [f"0.45 BTC {{{FIRST}}}"],
            )
            for cost in ("{}", f"{{{FIRST}}}")
        ),
        # NONE booking reduces only a lot named in full.
        (
            _books(COINS, booking=' "NONE"'),
            "0.1",
            "{30000.00 USD}",
            "NONE booking reduces a lot only by its cost, date and any label in full: ",
            [NAMED.format(units="0.1", cost=FIRST)],
            "2500",
            [f"0.4 BTC {{{FIRST}}}"],
        ),
        (_books(COINS, booking=' "NONE"'), "0.1", f"{{{FIRST}}}", "", [], "2500", [f"0.4 BTC {{{FIRST}}}"]),
        # A lot in euros beside it is not the one the cost names.
        (_books(COINS, EURO_COINS), "0.1", "{30000.00 USD}", "the BTC lot named is at a cost in USD", [], "2500", None),
    ],
    ids=[
        *(
            f"{booking}-{cost}"
            for booking in ("strict", "fifo", "lifo")
            for cost in ("empty", "date", "number", "cost", "full")
        ),
        "label",
        "one-of-two",
        "two-fifo",
        "two-lifo",
        "two-whole",
        "two-named",
        "two-split",
        "shared-cost-date",
        "shared-cost-date-typed",
        "none",
        "none-full",
        "beside-a-euro-lot",
    ],
)
def test_the_advice_followed_writes_and_books_the_gain(
    tmp_path: Path, content: str, units: str, cost: str, says: str, forms: list[str], gain: str, left: list[str] | None
) -> None:
    ledger = _ledger(tmp_path, content)
    euros = Decimal(units) * 50000

    message = _refused(ledger, _sale(cost, f"-{units} BTC"), f"Assets:Euros {euros} EUR", "Income:Gains")

    assert "Price the sale in USD, and the EUR proceeds at their USD rate, with a gains leg to balance." in message
    assert says in message
    assert re.findall(r"'([^']* @ PRICE USD)'", message) == forms
    sales = [form.replace("PRICE", "55000.00") for form in forms] or [_sale(cost, f"-{units} BTC", "@ 55000.00 USD")]
    appending.answer(ledger, _entry("2025-06-01", *sales, f"Assets:Euros {euros} EUR @ 1.10 USD", "Income:Gains"))
    assert _gains(ledger)[0] == Decimal(gain)
    if left is not None:
        assert _holdings(ledger).get("Assets:Exchange", []) == left


def test_lots_in_two_other_currencies_are_each_a_way_to_write_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(COINS, POUNDS))
    legs = [EUROS, "Income:Gains"]

    assert ADVICE.format(held="GBP or USD", price_in="GBP or USD") in _refused(ledger, _sale("{}"), *legs)
    # A cost that names one lot is priced in that lot's currency alone.
    for cost in ("{2025-01-10}", "{30000.00 USD}"):
        assert ADVICE.format(held="GBP or USD", price_in="USD") in _refused(ledger, _sale(cost), *legs)


@pytest.mark.parametrize(
    ("content", "sale", "says"),
    [
        # The cost, date or label is no lot's, or the lots it matches hold too little.
        (_books(COINS), _sale("{31000.00 EUR}"), f"-0.1 BTC {{31000.00 EUR}} in Assets:Exchange; it holds ({HELD})"),
        (_books(COINS), _sale("{31000.00}"), f"-0.1 BTC {{31000.00}} in Assets:Exchange; it holds ({HELD})"),
        (_books(COINS), _sale("{2025-01-11}"), f"-0.1 BTC {{2025-01-11}} in Assets:Exchange; it holds ({HELD})"),
        (_books(COINS), _sale('{"hot"}'), f'-0.1 BTC {{"hot"}} in Assets:Exchange; it holds ({HELD})'),
        (
            _books(COLD),
            _sale('{"hot"}'),
            '-0.1 BTC {"hot"} in Assets:Exchange; it holds (0.5 BTC {30000.00 USD, 2025-01-10, "cold"})',
        ),
        (_books(COINS), _sale("{}", "-2 BTC"), f"-2 BTC {{}} in Assets:Exchange; it holds ({HELD})"),
        (
            _books(COINS),
            _sale("{31000.00 USD}", price="@ 50000.00 USD"),
            f"-0.1 BTC {{31000.00 USD}} in Assets:Exchange; it holds ({HELD})",
        ),
        # A lot in euros too: the date names the dollar one, but the price fits the other.
        (
            _books(COINS, EURO_COINS),
            _sale("{2025-01-10}"),
            "-0.1 BTC {2025-01-10} in Assets:Exchange; it holds (0.5 BTC {28000.00 EUR, 2025-02-10}, " + HELD + ")",
        ),
        # Units bought back for a short, and a sale with no price.
        (
            _books(SHORT),
            _sale("{}", "0.1 BTC"),
            "0.1 BTC {} in Assets:Exchange; it holds (-0.5 BTC {30000.00 USD, 2025-01-10})",
        ),
        (_books(COINS), "Assets:Exchange -0.1 BTC {}", f"-0.1 BTC {{}} in Assets:Exchange; it holds ({HELD})"),
    ],
    ids=[
        "cost",
        "cost-without-currency",
        "date",
        "label-of-an-unlabeled-lot",
        "label",
        "oversold",
        "cost-in-the-lots-currency",
        "a-lot-in-the-prices-currency",
        "cover",
        "no-price",
    ],
)
def test_a_sale_no_lot_matches_keeps_its_words(tmp_path: Path, content: str, sale: str, says: str) -> None:
    proceeds = "Assets:Euros -5000.00 EUR" if " 0.1 BTC" in sale else EUROS

    assert _refused(_ledger(tmp_path, content), sale, proceeds, "Income:Gains") == NO_LOT + says


def test_a_commodity_not_held_and_a_short_keep_their_words(tmp_path: Path) -> None:
    missing = "Proposed append (not written): Too many missing numbers for currency group 'EUR'"
    ledger = _ledger(tmp_path, _books(COINS))

    message = _refused(ledger, _sale("{}", "-2 ETH", "@ 2500.00 EUR"), EUROS, "Income:Gains")
    assert message.startswith(f"{missing} Assets:Exchange holds no ETH on 2025-06-01")
    ledger.write_text(_books(SHORT))
    assert _refused(ledger, _sale("{}"), EUROS, "Income:Gains") == missing


@pytest.mark.parametrize(
    ("content", "sale"),
    [
        (_books(COINS), _sale("{30000.00 USD}", "0.1 BTC")),
        (_books(), _sale("{30000.00 USD}", "0.1 BTC")),
        (_books(), _sale("{30000.00 USD}")),
        (_books(SHORT), _sale("{30000.00 USD}")),
        (_books(SHORT), _sale("{30000.00 USD}", "0.1 BTC")),
        (_books(COINS), _sale("{31000.00 USD}")),
        (_books(COINS), _sale("{30000.00 USD}", "-2 BTC")),
        (_books(COINS).replace("2025-01-10", "2025-07-01"), _sale("{30000.00 USD}")),
    ],
    ids=["purchase", "first-purchase", "short", "more-of-a-short", "cover", "other-cost", "oversold", "bought-later"],
)
def test_a_mismatch_that_sells_no_lot_gets_no_sale_advice(tmp_path: Path, content: str, sale: str) -> None:
    ledger = _ledger(tmp_path, content)
    legs = [sale, "Assets:Euros 5000.00 EUR", "Income:Gains"]
    request = {"date": "2025-06-01", "narration": "Trade", "postings": legs}
    row = _row("2025-06-01", ("Assets:Exchange", sale.split(" ", 1)[1]), ("Assets:Euros", "5000.00 EUR"))

    assert _refused(ledger, *legs) == f"Write rejected: <string>:2: {MISMATCH}"
    with pytest.raises(protocol.UsageError) as single:
        adding.answer(ledger, "transaction", request)
    assert single.value.details == [f"--posting 1: {MISMATCH}"]
    with pytest.raises(protocol.LedgerError) as bulk:
        adding.answer(ledger, "transactions", {"rows": [row]})
    assert bulk.value.details[0].endswith(f"{MISMATCH}. {_FRAGMENT_HELP}")


def test_bulk_rows_are_each_told_and_partial_writes_the_rest(tmp_path: Path) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    rows = tmp_path / "rows.json"
    rest = [("Assets:Euros", "5000.00 EUR"), ("Income:Gains", None)]
    fields = _row("2025-06-05", ("Assets:Exchange", None), *rest)
    fields["postings"][0] |= {
        "units": {"number": "-0.1", "currency": "BTC"},
        "cost": {"number": "30000.00", "currency": "USD"},
        "price": {"number": "50000.00", "currency": "EUR"},
    }
    fields["postings"][0].pop("amount", None)
    rows.write_text(
        json.dumps(
            [
                _row("2025-06-01", ("Expenses:Fees", "5 USD"), ("Assets:Cash", "-5 USD")),
                _row("2025-06-02", ("Assets:Exchange", "-0.1 BTC {} @ 50000.00 EUR"), *rest),
                _row("2025-06-03", ("Assets:Exchange", "-0.1 BTC {30000.00 USD} @ 50000.00 EUR"), *rest),
                fields,
                _row("2025-06-04", ("Assets:Exchange", "-0.1 BTC {2025-01-11} @ 50000.00 EUR"), *rest),
            ]
        )
    )

    result = _bea(tmp_path, "--json", "--file", str(ledger), "add", "transactions", "--from", str(rows), "--partial")

    error = json.loads(result.stderr)["error"]
    assert result.returncode == 1, result.stdout
    assert error["result"]["written_rows"] == [0]
    details = {line.split(":")[0].split(",")[0]: line for line in error["details"]}
    assert details["Row 2"] == f"Row 2: Proposed append (not written): {_not_priced('{}')}; {IN_USD}"
    assert details["Row 3"].startswith("Row 3, postings.0: ")
    assert MISMATCH in details["Row 3"] and details["Row 3"].endswith(IN_USD)
    assert details["Row 4"] == f"Row 4: Proposed append (not written): {MISMATCH}; {IN_USD}"
    assert details["Row 5"] == f"Row 5: {NO_LOT}-0.1 BTC {{2025-01-11}} in Assets:Exchange; it holds ({HELD})"
    assert "BTC" not in ledger.read_text()[len(content) :]


@pytest.mark.parametrize("cost", ["{}", "{30000.00 USD}"])
def test_import_marks_the_sale_invalid_with_the_advice(tmp_path: Path, cost: str) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "swap.txt").write_text(_entry("2025-06-01", _sale(cost), EUROS, "Income:Gains"))
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "swap.txt")]
    args += ["--config", str(tmp_path / "imp.py")]
    runner = CliRunner()

    payload: dict[str, Any] = json.loads(runner.invoke(app, args).stdout)

    [row] = (payload.get("data") or payload["error"]["result"])["rows"]
    assert row["status"] == "invalid"
    assert IN_USD in row["reason"]
    assert "No position matches" not in row["reason"]
    assert runner.invoke(app, [*args, "--apply"]).exit_code == 1
    assert ledger.read_text() == content


@pytest.mark.parametrize("cost", ["{}", "{30000.00 USD}"])
def test_ask_tells_the_model_the_currency_and_writes_the_sale(tmp_path: Path, cost: str) -> None:
    ledger = _ledger(tmp_path, _books(COINS))
    results: list[str] = []

    def reply(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        results[:] = [
            str(part.content) for message in messages for part in message.parts if isinstance(part, ToolReturnPart)
        ]
        if len(results) == 2:
            return ModelResponse(parts=[TextPart("done")])
        legs = [_sale(cost), EUROS] if not results else [_sale(cost, price="@ 55000.00 USD"), f"{EUROS} @ 1.10 USD"]
        directive = _entry("2025-06-01", *legs, "Income:Gains", narration="Sell")
        return ModelResponse(parts=[ToolCallPart("write_directive", {"directive": directive})])

    agent = make_agent("model", base_url="http://127.0.0.1:9", api_key="test")
    deps = BqlDeps(file=ledger, write_permission=WritePermission(confirm_fn=lambda *_: "y"))
    with agent.override(model=FunctionModel(reply)):
        agent.run_sync("I sold 0.1 BTC for 5000 euros", deps=deps)

    assert IN_USD in results[0]
    assert results[1] == f"Added 1 directive(s) to {ledger}."
    assert _gains(ledger) == (Decimal("2500"), ["2025-01-10"])


def test_a_ledger_that_already_holds_such_a_sale_is_checked_as_before(tmp_path: Path) -> None:
    sale = _entry("2025-06-01", _sale("{}"), EUROS, "Income:Gains")
    ledger = _ledger(tmp_path, _books(COINS, sale))

    result = _bea(tmp_path, "--file", str(ledger), "check")
    added = _bea(
        tmp_path, "--file", str(ledger), "add", "transaction", "Fee", "--date", "2025-06-02",
        "--posting", "Expenses:Fees 5 USD", "--posting", "Assets:Cash -5 USD",
    )  # fmt: skip

    assert result.returncode == added.returncode == 1
    assert 'No position matches "Posting(' in result.stdout + result.stderr
    assert f"No position matches -0.1 BTC {{}} in Assets:Exchange; it holds ({HELD})" in " ".join(added.stderr.split())
    for output in (result, added):
        assert "price it in its lot's currency" not in output.stdout + output.stderr


def test_a_ticker_change_with_no_lot_keeps_its_own_form(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(ETH))

    message = _refused(ledger, "Assets:Stock -5 ETH {}", "Assets:Stock 5 ETC")

    assert message.startswith(f"{NO_LOT}-5 ETH {{}} in Assets:Stock; it holds (5 ETH {{2000.00 USD, 2025-01-10}})")
    assert "For a ticker change or a share-for-share merger that carries the cost over" in message

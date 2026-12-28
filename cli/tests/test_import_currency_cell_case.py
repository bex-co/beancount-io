"""A currency cell is read whatever its case, and a currency column left out of the mapping is said (w1/757).

Stripe writes `usd` and `eur` in its reports. `bea import` offered `currency=currency` for them and refused the first
cell: "'usd' is not one commodity". The way on that a person finds, leaving the column out, booked a `eur` sale of
38.59 as 38.59 USD with exit 0 and no word.
"""

from __future__ import annotations

import json
import random
import re
import shlex
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from bea_engine import csv_mapper, importing
from bea_engine.ledger import adding
from bea_engine.protocol import UsageError
from cli.csv_mapper import _HEADER_SYNONYMS
from tests.test_import_amount_header_currency import _text_run
from tests.test_import_source_facts import _bea, _written

STRIPE = "Assets:Stripe"
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Stripe
2026-01-01 open Assets:Bank
2026-01-01 open Income:Sales
2026-01-01 open Expenses:Uncategorized
"""
BOTH = LEDGER.replace("Assets:Stripe", "Assets:Stripe USD,EUR")
USD_ONLY = LEDGER.replace("Assets:Stripe", "Assets:Stripe USD")
REPORT = """balance_transaction_id,created,available_on,currency,gross,fee,net,reporting_category,description
txn_1A,2026-01-05 17:12:09,2026-01-07 00:00:00,usd,50.00,1.75,48.25,charge,Order 1001
txn_1B,2026-01-19 02:02:41,2026-01-21 00:00:00,eur,40.00,1.41,38.59,charge,Order 1002
"""
CAPITALS = REPORT.replace(",usd,", ",USD,").replace(",eur,", ",EUR,")
MAPPING = "date=created,amount=net,narration=description"
FULL = f"{MAPPING},currency=currency"
READ = "Read 'usd' as USD, 'eur' as EUR in column 'currency': commodities are written in capitals."
SIMPLE = "date=Date,amount=Amount,narration=Text"

Books = Callable[..., dict[str, Any]]


@pytest.fixture
def book(tmp_path: Path) -> Books:
    """Imports a CSV text in this process: `book(csv, mapping, ledger=TEXT)` starts new books, without it goes on."""

    def run(text: str, mapping: str = FULL, *, ledger: str | None = None, **options: Any) -> dict[str, Any]:
        main, source = tmp_path / "main.bean", tmp_path / "file.csv"
        if ledger is not None:
            main.write_text(ledger)
        source.write_text(text, encoding="utf-8")
        options.setdefault("csv_account", STRIPE)
        options.setdefault("date_format", "%Y-%m-%d %H:%M:%S" if "created" in mapping else "%Y-%m-%d")
        return importing.answer(main, source, csv_mapping=mapping, **options)

    return run


def _simple(*cells: str, header: str = "Currency") -> str:
    rows = [f'2026-02-{day:02},Order {day},{day}.00,"{cell}"' for day, cell in enumerate(cells, 1)]
    return "\n".join([f"Date,Text,Amount,{header}", *rows, ""])


def _amounts(answer: dict[str, Any]) -> list[str]:
    return [row["amount"] for row in answer["rows"]]


def _facts(answer: dict[str, Any]) -> list[tuple[Any, ...]]:
    """What was decided on each row and why, the text it is written as, and the entry it was held against."""
    return [(row["status"], row["reason"], row["entry"], row["match"]) for row in answer["rows"]]


def _said(answer: dict[str, Any], *words: str) -> list[str]:
    return [note for note in answer["notes"] if any(word in note for word in words)]


def _unread(answer: dict[str, Any]) -> list[str]:
    return _said(answer, "which the --csv mapping leaves out")


def _printed_mapping(message: str) -> str:
    """The `--csv` value a message prints, as a shell passes it on."""
    found = re.search(r"--csv (?=\S+=)((?:'[^']*'|[^\s'])+)", message)
    assert found is not None, message
    return shlex.split(found[1].rstrip(".,"))[0]


# --- A person with Stripe's report ---------------------------------------------------------------------------------


def test_the_line_a_stripe_report_is_offered_books_both_currencies_and_the_next_month_needs_no_flags(
    tmp_path: Path,
) -> None:
    (tmp_path / "main.bean").write_text(BOTH)
    (tmp_path / "january.csv").write_text(REPORT)
    refused = json.loads(_bea(tmp_path, "import", "january.csv", "--account", STRIPE).stderr)["error"]["message"]
    offered = _printed_mapping(refused)
    assert offered == "date=COLUMN,amount=COLUMN,narration=description,currency=currency"
    filled = offered.replace("date=COLUMN", "date=created").replace("amount=COLUMN", "amount=net")

    first = _bea(tmp_path, "import", "january.csv", "--csv", filled, "--account", STRIPE, "--apply")

    assert _written(first) == 2
    assert json.loads(first.stdout)["data"]["notes"].count(READ) == 1
    (tmp_path / "february.csv").write_text(REPORT.replace("2026-01", "2026-02").replace("Order 1", "Order 2"))
    shown = _text_run(tmp_path, "import", "february.csv")
    assert shown.returncode == 0, shown.stderr
    assert " ".join((shown.stdout + shown.stderr).split()).count(READ) == 1
    assert _written(_bea(tmp_path, "import", "february.csv", "--apply")) == 2
    assert _bea(tmp_path, "check").returncode == 0
    query = f"SELECT currency, sum(number) WHERE account = '{STRIPE}' GROUP BY currency ORDER BY currency"
    assert json.loads(_bea(tmp_path, "query", query).stdout)["data"]["rows"] == [["EUR", "77.18"], ["USD", "96.50"]]


def test_the_ledger_is_the_one_that_a_report_in_capitals_gives(tmp_path: Path, book: Books) -> None:
    written = {}
    for text in (REPORT, CAPITALS):
        assert book(text, f"{FULL},id=balance_transaction_id", ledger=BOTH, apply=True)["written"] == 2
        written[text] = (tmp_path / "main.bean").read_text()
    assert written[REPORT] == written[CAPITALS]
    assert "38.59 EUR" in written[REPORT] and "eur" not in written[REPORT]


# --- Which cells are read ------------------------------------------------------------------------------------------


@pytest.mark.parametrize("cell", ["usd", "Usd", "uSD", " usd "])
def test_a_cell_that_is_a_code_but_for_its_case_is_that_code(book: Books, cell: str) -> None:
    answer = book(_simple(cell, "EUR"), f"{SIMPLE},currency=Currency", ledger=BOTH)

    assert _amounts(answer) == ["1.00 USD", "2.00 EUR"]
    assert _said(answer, "Read '") == [
        f"Read '{cell.strip()}' as USD in column 'Currency': commodities are written in capitals."
    ]


@pytest.mark.parametrize(
    "known",
    [
        "2026-01-01 commodity VFINX\n",
        "2026-01-01 open Assets:Fund VFINX\n",
        "2026-01-01 price VFINX 400.00 USD\n",
        '2026-01-01 * "Buy"\n  Assets:Bank  1 VFINX\n  Income:Sales  -1 VFINX\n',
    ],
    ids=["commodity", "open", "price", "posting"],
)
def test_a_code_that_only_the_ledger_knows_is_read_too(book: Books, known: str) -> None:
    text = _simple("vfinx", "VFINX")
    assert _amounts(book(text, f"{SIMPLE},currency=Currency", ledger=LEDGER + known)) == ["1.00 VFINX", "2.00 VFINX"]
    with pytest.raises(UsageError):
        book(text, f"{SIMPLE},currency=Currency", ledger=LEDGER)


def test_cells_in_capitals_and_empty_ones_are_read_as_before_and_nothing_is_said(book: Books) -> None:
    # BTC is no ISO 4217 code and the ledger does not know it: in capitals it was, and is, taken as written.
    answer = book(_simple("USD", "", "BTC"), f"{SIMPLE},currency=Currency", ledger=LEDGER)

    assert _amounts(answer) == ["1.00 USD", "2.00 USD", "3.00 BTC"]
    assert _said(answer, "Read '", "post", "Currency") == []


def test_the_note_names_three_cells_and_each_only_once(book: Books) -> None:
    answer = book(_simple("usd", "eur", "usd", "gbp", "sek"), f"{SIMPLE},currency=Currency", ledger=LEDGER)

    assert _amounts(answer) == ["1.00 USD", "2.00 EUR", "3.00 USD", "4.00 GBP", "5.00 SEK"]
    assert _said(answer, "Read '") == [
        "Read 'usd' as USD, 'eur' as EUR, 'gbp' as GBP, … in column 'Currency': commodities are written in capitals."
    ]


# --- Which cells are refused, and the way on -----------------------------------------------------------------------


def _refusal(book: Books, *args: Any, **options: Any) -> str:
    with pytest.raises(UsageError) as refused:
        book(*args, **options)
    return str(refused.value)


@pytest.mark.parametrize(("cell", "code"), [("points", "POINTS"), ("btc", "BTC"), ("Usdc", "USDC")])
def test_a_code_that_nobody_knows_is_not_guessed_and_the_command_that_makes_it_known_works(
    tmp_path: Path, book: Books, cell: str, code: str
) -> None:
    text = _simple("usd", cell)
    message = _refusal(book, text, f"{SIMPLE},currency=Currency", ledger=LEDGER, apply=True)

    assert message.startswith(f"Row 2 (line 3), column 'Currency': '{cell}' is not one commodity; use capital letters")
    assert f"Did you mean '{code}'? Neither this ledger nor ISO 4217 knows it" in message
    assert "Otherwise write its commodity in the row's 'Currency' cell of the export." in message
    assert (tmp_path / "main.bean").read_text() == LEDGER
    assert f"add commodity --date YYYY-MM-DD --currency {code}, and bea reads '{cell}' as it." in message
    adding.answer(tmp_path / "main.bean", "commodity", {"date": "2026-01-01", "currency": code})
    assert _amounts(book(text, f"{SIMPLE},currency=Currency")) == ["1.00 USD", f"2.00 {code}"]


@pytest.mark.parametrize("cell", ["US dollars", "usd\neur", "usd,eur", "€", "ınr", "usd."])
def test_a_cell_that_is_no_code_in_capitals_either_is_refused(tmp_path: Path, book: Books, cell: str) -> None:
    message = _refusal(book, _simple("usd", cell), f"{SIMPLE},currency=Currency", ledger=LEDGER, apply=True)

    assert message.startswith(f"Row 2 (line 3), column 'Currency': {cell!r} is not one commodity;")
    # The first row names another currency, which `currency=CODE` would relabel.
    assert message.endswith("Write its commodity in the row's 'Currency' cell of the export. Nothing was written.")
    assert (tmp_path / "main.bean").read_text() == LEDGER


def test_a_file_that_words_its_one_currency_is_offered_a_line_that_reads_it(book: Books) -> None:
    text = _simple("US dollars", "", "US dollars")
    message = _refusal(book, text, f"{SIMPLE},currency=Currency", ledger=LEDGER)

    assert "or, if every row is in one commodity, pass --csv " in message
    offered = _printed_mapping(message)
    assert offered == f"{SIMPLE},currency=CODE"
    assert _amounts(book(text, offered.replace("CODE", "USD"))) == ["1.00 USD", "2.00 USD", "3.00 USD"]


def test_a_malformed_operating_currency_is_not_blamed_on_the_column_whose_cell_is_empty(book: Books) -> None:
    message = _refusal(book, _simple("eur", ""), f"{SIMPLE},currency=Currency", ledger=LEDGER.replace('"USD"', '"usd"'))

    assert message.startswith("Row 2 (line 3), the ledger's operating_currency: 'usd' is not one commodity;")


# --- The checks that see the commodity -----------------------------------------------------------------------------


@pytest.mark.parametrize("amount", ["€1.00", "1.00 EUR"])
def test_an_amount_that_states_another_currency_still_refuses_the_row(book: Books, amount: str) -> None:
    text = _simple("usd").replace("1.00", amount)
    message = _refusal(book, text, f"{SIMPLE},currency=Currency", ledger=BOTH)

    assert "column 'Amount' carries" in message and "but the row would post USD" in message
    assert "Write EUR in the row's 'Currency' cell of the export." in message
    assert _amounts(book(text.replace('"usd"', '"eur"'), f"{SIMPLE},currency=Currency")) == ["1.00 EUR"]


def test_an_account_open_for_one_currency_refuses_the_other_with_its_own_text(book: Books) -> None:
    lower, upper = (book(text, ledger=USD_ONLY) for text in (REPORT, CAPITALS))

    assert [row["status"] for row in lower["rows"]] == ["new", "blocked"]
    reason = lower["rows"][1]["reason"]
    assert reason.startswith(
        "Cannot post EUR to 'Assets:Stripe' (open for USD only). The export's currency column names EUR for this row;"
    )
    assert _facts(lower) == _facts(upper)


def test_a_row_the_status_leaves_out_is_not_read(book: Books) -> None:
    text = (
        "Date,Text,Amount,Currency,Status,ID\n"
        "2026-02-01,Order 1,1.00,points,pending,a1\n"
        "2026-02-02,Order 2,2.00,eur,posted,a2\n"
    )
    answer = book(text, f"{SIMPLE},currency=Currency,status=Status,id=ID", ledger=BOTH)

    assert [(row["status"], row["amount"]) for row in answer["rows"]] == [("new", "2.00 EUR")]
    assert 'import-id: "bank:a2"' in answer["rows"][0]["entry"]


# --- One row, one identity -----------------------------------------------------------------------------------------


@pytest.mark.parametrize("identity", ["", ",id=balance_transaction_id"], ids=["hash", "id"])
@pytest.mark.parametrize("texts", [(CAPITALS, REPORT), (REPORT, CAPITALS)], ids=["capitals first", "lowercase first"])
def test_a_file_that_overlaps_one_in_the_other_case_adds_nothing(
    book: Books, texts: tuple[str, str], identity: str
) -> None:
    first, second = texts
    assert book(first, FULL + identity, ledger=BOTH, apply=True)["written"] == 2

    assert [row["status"] for row in book(second, FULL + identity)["rows"]] == ["duplicate", "duplicate"]


def _cased(rng: random.Random, code: str) -> str:
    return rng.choice([code.lower(), code.title(), code, "".join(rng.choice([c, c.lower()]) for c in code)])


@pytest.mark.parametrize("seed", range(12))
def test_every_decision_is_the_one_that_capitals_get(tmp_path: Path, book: Books, seed: int) -> None:
    """Two accounts' files, overlapping, with repeats and transfers: the case of the currency decides nothing."""
    rng = random.Random(seed)
    ids = rng.random() < 0.5
    mapping = "date=Date,amount=Amount,narration=Text,currency=Currency" + (",id=ID" if ids else "")
    rules = tmp_path / "rules.toml"
    rules.write_text(
        '[[rule]]\nmatch = "payout"\naccount = "Assets:Bank"\n\n'
        '[[rule]]\nmatch = "transfer"\naccount = "Assets:Stripe"\n'
    )
    sales, bank = [], []
    for number in range(14):
        code, day = rng.choice(["USD", "EUR", "GBP"]), rng.randint(1, 20)
        amount = rng.choice(["12.00", "20.00", "33.10"])
        if rng.random() < 0.3:
            sales.append((f"2026-02-{day:02}", "Payout", f"-{amount}", code, f"p{number}"))
            bank.append((f"2026-02-{day + rng.randint(0, 2):02}", "Transfer", amount, code, f"b{number}"))
        else:
            sales.append((f"2026-02-{day:02}", rng.choice(["Order", "Refund"]), amount, code, f"s{number}"))
    files = [(STRIPE, sales[:9]), ("Assets:Bank", bank), (STRIPE, sales[5:]), (STRIPE, sales[:9])]
    outcomes = []
    for recase in (str, lambda code: _cased(rng, code)):
        ledger: str | None = LEDGER
        facts = []
        for account, rows in files:
            lines = [",".join([day, text, amount, recase(code), ref]) for day, text, amount, code, ref in rows]
            text = "\n".join(["Date,Text,Amount,Currency,ID", *lines, ""])
            answer = book(
                text, mapping, ledger=ledger, csv_account=account, rules_file=rules, apply=True, duplicates="skip"
            )
            facts.append((answer["written"], _facts(answer)))
            ledger = None
        outcomes.append((facts, (tmp_path / "main.bean").read_text()))
    assert outcomes[0] == outcomes[1]
    assert {status for _written, facts in outcomes[0][0] for status, *_ in facts} > {"new"}


# --- A currency column that the mapping leaves out -----------------------------------------------------------------


def test_a_mapping_without_the_currency_column_says_what_the_column_says(book: Books) -> None:
    answer = book(REPORT, MAPPING, ledger=BOTH)

    assert _amounts(answer) == ["48.25 USD", "38.59 USD"]
    assert _unread(answer) == [
        "1 row(s) post in USD, but column 'currency', which the --csv mapping leaves out, says EUR there (row 2). If "
        f"that is the currency of the amounts, pass --csv {MAPPING},currency=currency. If they are in USD, as on a "
        "card that writes a purchase's own currency beside the settled amount, pass currency=USD in its place."
    ]
    # Either line is one that runs, and it answers the question.
    offered = _printed_mapping(_unread(answer)[0])
    read = book(REPORT, offered)
    assert _amounts(read) == ["48.25 USD", "38.59 EUR"]
    assert _unread(read) == []
    settled = book(REPORT, offered.replace("currency=currency", "currency=USD"))
    assert _amounts(settled) == ["48.25 USD", "38.59 USD"]
    assert _said(settled, "currency") == [
        "currency=USD names no column of file.csv, so every row posts in USD, row 2 included, where column "
        "'currency' says EUR."
    ]


def test_the_note_is_in_the_text_too_and_a_remembered_mapping_repeats_its_account(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(BOTH)
    (tmp_path / "january.csv").write_text(REPORT)
    typed = _text_run(tmp_path, "import", "january.csv", "--csv", MAPPING, "--account", STRIPE)
    recalled = _text_run(tmp_path, "import", "january.csv")

    for run, line in ((typed, "currency=currency."), (recalled, f"currency=currency --account {STRIPE}.")):
        assert run.returncode == 0, run.stderr
        text = " ".join((run.stdout + run.stderr).split())
        assert text.count("which the --csv mapping leaves out, says EUR there (row 2)") == 1
        assert f"pass --csv {MAPPING},{line}" in text


@pytest.mark.parametrize(
    ("header", "row", "amount", "column"),
    [
        # The file's one currency column, in the words bea maps it by, or with a word for whose it is.
        ("Amount,Currency", "5.00,EUR", "Amount", "Currency"),
        ("Betrag,Währung", "5.00,eur", "Betrag", "Währung"),
        ("Amount,currency_code", "5.00,EUR", "Amount", "currency_code"),
        ("Amount,Settlement Currency", "5.00,EUR", "Amount", "Settlement Currency"),
        # A name that says nothing, and a code in every row.
        ("Amount,WKZ", "5.00,EUR", "Amount", "WKZ"),
        # Of two, the one that goes with the amount.
        ("Amount,Currency,Converted Amount,Converted Currency", "5.00,EUR,6.00,USD", "Amount", "Currency"),
        (
            "Amount,Currency,Converted Amount,Converted Currency",
            "5.00,USD,6.00,EUR",
            "Converted Amount",
            "Converted Currency",
        ),
        ("net,currency,customer_facing_currency", "5.00,EUR,USD", "net", "currency"),
        ("Local amount,Local currency,Currency", "5.00,EUR,USD", "Local amount", "Local currency"),
        # A column named so comes before one that only holds codes, and an empty one hides none.
        ("Amount,Currency,Wallet", "5.00,EUR,USD", "Amount", "Currency"),
        ("Amount,Currency,Settlement Currency", "5.00,,EUR", "Amount", "Settlement Currency"),
    ],
)
def test_the_column_that_names_the_amounts_currency_is_found(
    book: Books, header: str, row: str, amount: str, column: str
) -> None:
    text = f"Date,Text,{header}\n2026-02-01,Shop,{row}\n"
    answer = book(text, f"date=Date,narration=Text,amount={amount}", ledger=LEDGER)

    (note,) = _unread(answer)
    assert note.startswith(f"1 row(s) post in USD, but column '{column}', which the --csv mapping leaves out, says EUR")
    offered = _printed_mapping(note)
    assert offered.endswith(f",currency={column}")
    assert _amounts(book(text, offered))[0].endswith(" EUR")


@pytest.mark.parametrize(
    ("header", "row", "amount"),
    [
        # It names the currency that the rows are booked in, or none.
        ("Amount,Currency", "5.00,USD", "Amount"),
        ("Amount,Currency", "5.00,usd", "Amount"),
        ("Amount,Currency", "5.00,", "Amount"),
        ("Amount,Currency", "5.00,n/a", "Amount"),
        ("Amount,Currency Rate", "5.00,1.08", "Amount"),
        # It names the purchase's own currency, or a fee's, and says so.
        ("Amount,Original Amount,Original Currency", "5.00,4.60,EUR", "Amount"),
        ("Amount,Foreign Currency", "5.00,EUR", "Amount"),
        ("Amount,Originalwährung", "5.00,EUR", "Amount"),
        ("Amount,Currency,Local amount,Local currency", "5.00,USD,4.60,EUR", "Amount"),
        ("Amount,Fee Currency", "5.00,EUR", "Amount"),
        # Two that may be meant, and one agrees.
        ("Amount,Transaction Currency,Settlement Currency", "5.00,EUR,USD", "Amount"),
        # The amount's own column says the currency.
        ("Amount (USD),Currency", "5.00,EUR", "Amount (USD)"),
        ("Amount,Currency", "5.00 USD,EUR", "Amount"),
        # Other columns.
        ("Amount,reporting_category", "5.00,charge", "Amount"),
        ("Amount,Country", "5.00,DEU", "Amount"),
        ("Amount,Country", "5.00,FR", "Amount"),
        ("Amount,Note", "5.00,All", "Amount"),
        ("Amount,Symbol", "5.00,VTI", "Amount"),
        # No `--csv` line can name this one.
        ("Amount,", "5.00,EUR", "Amount"),
    ],
)
def test_nothing_is_said_where_no_column_contradicts_the_amounts(
    book: Books, header: str, row: str, amount: str
) -> None:
    text = f"Date,Text,{header}\n2026-02-01,Shop,{row}\n"
    answer = book(
        text, f"date=Date,narration=Text,amount={amount}", ledger=f"{LEDGER}2026-01-01 price VTI 300.00 USD\n"
    )

    assert _amounts(answer) == ["5.00 USD"]
    assert _said(answer, "urrency", "EUR") == []


def test_nothing_is_said_of_another_currency_column_once_one_is_mapped(book: Books) -> None:
    text = "Date,Text,Amount,Currency,Settlement Currency\n2026-02-01,Shop,5.00,USD,EUR\n2026-02-02,Cafe,6.00,,EUR\n"
    answer = book(text, f"{SIMPLE},currency=Currency", ledger=LEDGER)

    assert _amounts(answer) == ["5.00 USD", "6.00 USD"]
    assert _said(answer, "urrency", "EUR") == []


@pytest.mark.parametrize("cells", [("TOP", "", "TOP"), ("TOP", "OTHER", "ALL")], ids=["blank", "word"])
def test_a_column_named_for_something_else_needs_a_code_in_every_row(book: Books, cells: tuple[str, ...]) -> None:
    assert _unread(book(_simple(*cells, header="Kind"), SIMPLE, ledger=LEDGER)) == []
    assert "says EUR there (row 1)" in _unread(book(_simple("eur", "", "n/a"), SIMPLE, ledger=LEDGER))[0]


def test_a_column_the_mapping_reads_as_something_else_is_not_left_out(book: Books) -> None:
    text = "Date,Wallet,Amount\n2026-02-01,EUR,5.00\n"

    assert _unread(book(text, "date=Date,amount=Amount,narration=Wallet", ledger=LEDGER)) == []


def test_a_commodity_that_no_column_contradicts_has_its_note_as_before(book: Books) -> None:
    said = "currency=USD names no column of file.csv, so every row posts in USD."
    for text in (_simple("USD", "usd", ""), "Date,Text,Amount\n2026-02-01,Shop,5.00\n"):
        assert _said(book(text, f"{SIMPLE},currency=USD", ledger=LEDGER), "currency") == [said]


def test_a_repeated_currency_column_is_told_with_the_step_that_makes_it_mappable(book: Books) -> None:
    text = "Date,Text,Amount,Currency,Fee,Currency\n2026-02-01,Shop,5.00,EUR,0.10,EUR\n"
    (note,) = _unread(book(text, SIMPLE, ledger=LEDGER))

    assert "If that is the currency of the amounts, rename the other column of that name, then pass --csv " in note
    renamed = text.replace("Fee,Currency", "Fee,Fee Currency")
    assert _amounts(book(renamed, _printed_mapping(note))) == ["5.00 EUR"]


def test_a_pair_of_money_columns_and_a_file_without_a_header_are_told_too(book: Books) -> None:
    pair = "Date,Text,Paid out,Paid in,Currency\n2026-02-01,A,1.00,,eur\n2026-02-02,B,,2.00,usd\n"
    answer = book(pair, "date=Date,narration=Text,debit=Paid out,credit=Paid in", ledger=LEDGER)
    assert "says EUR there (row 1)" in _unread(answer)[0]

    bare = "2026-02-01,A,1.00,eur\n2026-02-02,B,2.00,usd\n"
    positions = "date=1,narration=2,amount=3"
    (note,) = _unread(book(bare, positions, ledger=LEDGER, headerless=True))
    assert "column '4', which the --csv mapping leaves out, says EUR there (row 1)" in note
    assert _printed_mapping(note) == f"header=none,{positions},currency=4"
    assert _amounts(book(bare, f"{positions},currency=4", headerless=True)) == ["1.00 EUR", "2.00 USD"]


def test_the_note_counts_every_row_and_names_five_with_three_currencies(book: Books) -> None:
    answer = book(_simple("eur", "usd", "gbp", "SEK", "nok", "eur", "eur"), SIMPLE, ledger=LEDGER)

    (note,) = _unread(answer)
    assert note.startswith("6 row(s) post in USD, but column 'Currency',")
    assert "says EUR, GBP, SEK, … there (rows 1, 3, 4, 5, 6, …)." in note


def test_a_column_whose_name_needs_quotes_is_offered_quoted(book: Books) -> None:
    text = _simple("eur", header='"Currency, ISO"')
    offered = _printed_mapping(_unread(book(text, SIMPLE, ledger=LEDGER))[0])

    assert offered == f'{SIMPLE},currency="Currency, ISO"'
    assert _amounts(book(text, offered)) == ["1.00 EUR"]


def test_rows_with_no_other_currency_to_post_in_are_sent_to_the_column(book: Books) -> None:
    two = LEDGER.replace('"USD"', '"USD"\noption "operating_currency" "EUR"')
    message = _refusal(book, _simple("usd", "eur"), SIMPLE, ledger=two)

    assert message.startswith("Row 1 (line 2): the --csv mapping leaves out column 'Currency', and neither the source")
    assert _amounts(book(_simple("usd", "eur"), _printed_mapping(message))) == ["1.00 USD", "2.00 EUR"]


def test_the_words_that_head_a_currency_column_are_the_ones_the_mapping_is_read_from() -> None:
    synonyms = {word for name in _HEADER_SYNONYMS["currency"] for word in name.split()}

    assert synonyms - {"code"} == csv_mapper._CURRENCY_WORDS
    for name in ("Währung", "WÄHRUNG", "Валюта", "通貨", "통화", "ارز", "Currency_Code"):
        assert not csv_mapper._header_words(name).isdisjoint(csv_mapper._CURRENCY_WORDS), name

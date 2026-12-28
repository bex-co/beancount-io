"""A row that PayPal marks `Memo` moved no money, so an import leaves it out and names it (w1/759).

PayPal's `Balance Impact` holds `Credit`, `Debit` or `Memo`. A memo row, such as an invoice sent, stands in the file
with its full amount and leaves the balance as it is. bea asked for `direction=Balance Impact`, then refused the first
file with a memo row in it, "use one of DEBIT/CREDIT"; without the mapping the invoice was booked as income of 200.00
when it was sent and again when it was paid. The files are synthetic, under the headers that PayPal describes.
"""

from __future__ import annotations

import csv
import json
import random
import re
import shlex
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from bea_engine import csv_mapper as engine
from bea_engine import importing
from bea_engine.protocol import UsageError
from cli.csv_mapper import NO_MONEY_WORDS, inspect_date_column
from tests.test_import_amount_header_currency import _text_run
from tests.test_import_source_facts import _bea, _written

PAYPAL = "Assets:PayPal"
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:PayPal
2026-01-01 open Income:Sales
2026-01-01 open Expenses:Uncategorized
"""
RULES = '[[rule]]\nmatch = "payment|refund|invoice|authorization"\naccount = "Income:Sales"\n'
HEADER = "Date,Name,Type,Status,Currency,Gross,Fee,Net,Transaction ID,Balance,Balance Impact\n"
JANUARY = (
    HEADER
    + "01/05/2026,Ana Lopez,Website Payment,Completed,USD,50.00,-1.95,48.05,TX1,48.05,Credit\n"
    + "01/19/2026,Bo Chen,Website Payment,Completed,USD,120.00,-4.67,115.33,TX2,163.38,Credit\n"
)
INVOICE_SENT = "02/02/2026,Cy Dahl,Invoice Sent,Completed,USD,200.00,0.00,200.00,TX3,163.38,Memo\n"
FEBRUARY = (
    HEADER
    + INVOICE_SENT
    + "02/06/2026,Cy Dahl,Invoice Payment,Completed,USD,200.00,-7.47,192.53,TX4,355.91,Credit\n"
    + "02/20/2026,Bo Chen,Payment Refund,Completed,USD,-20.00,0.70,-19.30,TX5,336.61,Debit\n"
)
MARCH = HEADER + "03/20/2026,Di Eber,Invoice Sent,Completed,USD,75.00,0.00,75.00,TX6,336.61,Memo\n"
MAPPING = "date=Date,amount=Net,payee=Name,narration=Type,currency=Currency,id=Transaction ID,status=Status"
IMPACT = "direction=Balance Impact"
LEFT_OUT = (
    "Left out 1 row(s) that move no money, as column 'Balance Impact' says: line 2 (02/02/2026 Cy Dahl Invoice Sent "
    "200.00)."
)
SIMPLE = "date=Date,amount=Amount,narration=Text"

Books = Callable[..., dict[str, Any]]


@pytest.fixture
def book(tmp_path: Path) -> Books:
    """Imports a CSV text in this process: `book(csv, mapping, ledger=TEXT)` starts new books, without it goes on."""

    def run(text: str, mapping: str, *, ledger: str | None = None, **options: Any) -> dict[str, Any]:
        main, source = tmp_path / "main.bean", tmp_path / "file.csv"
        if ledger is not None:
            main.write_text(ledger)
        source.write_text(text, encoding="utf-8")
        options.setdefault("csv_account", PAYPAL)
        options.setdefault("date_format", "%m/%d/%Y" if text.startswith(HEADER) else "%Y-%m-%d")
        return importing.answer(main, source, csv_mapping=mapping, **options)

    return run


def _rows(*rows: str, header: str = "Balance Impact") -> str:
    """A small file: each row is `AMOUNT WORD`, and its text says which row it is."""
    cells = [row.partition(" ") for row in rows]
    lines = [f'2026-02-{day:02},Row {day},{amount},"{word}"' for day, (amount, _, word) in enumerate(cells, 1)]
    return "\n".join([f"Date,Text,Amount,{header}", *lines, ""])


def _amounts(answer: dict[str, Any]) -> list[str]:
    return [row["amount"].removesuffix(" USD") for row in answer["rows"]]


def _said(answer: dict[str, Any], *words: str) -> list[str]:
    return [note for note in answer["notes"] if any(word in note for word in words)]


def _refusal(book: Books, *args: Any, **options: Any) -> str:
    with pytest.raises(UsageError) as refused:
        book(*args, **options)
    return str(refused.value)


def _offered(message: str) -> list[str]:
    """The options a refusal prints after "pass", as a shell passes them on."""
    found = re.search(r"To leave them out, pass (--csv .*?)\. (?:That takes|Nothing was written)", message)
    assert found is not None, message
    return shlex.split(found[1])


def _balance(tmp_path: Path) -> str:
    query = f"SELECT sum(number) WHERE account = '{PAYPAL}'"
    return str(json.loads(_bea(tmp_path, "query", query).stdout)["data"]["rows"][0][0])


def _shop(tmp_path: Path) -> bytes:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "rules.toml").write_text(RULES)
    for name, text in (("jan", JANUARY), ("feb", FEBRUARY), ("mar", MARCH)):
        (tmp_path / f"{name}.csv").write_text(text)
    return (tmp_path / "main.bean").read_bytes()


# --- A person who sells through PayPal -----------------------------------------------------------------------------


@pytest.mark.parametrize("months", [("jan", "feb"), ("feb", "jan")], ids=" then ".join)
def test_the_mapping_that_bea_asks_for_imports_every_month_to_the_files_own_balance(
    tmp_path: Path, months: tuple[str, str]
) -> None:
    before = _shop(tmp_path)
    first, second = months
    account = ("--account", PAYPAL, "--rules", "rules.toml")
    # Sales only: no amount has a sign, and bea asks for the column. With a refund in it, the memo row does.
    refused = _bea(tmp_path, "import", f"{first}.csv", "--csv", MAPPING, *account, "--apply")
    assert refused.returncode == 2
    asked = json.loads(refused.stderr)["error"]["message"]
    assert (f"Add {IMPACT} to the --csv mapping" if first == "jan" else f"{MAPPING},{IMPACT}") in asked
    assert (tmp_path / "main.bean").read_bytes() == before

    told = _bea(tmp_path, "import", f"{first}.csv", "--csv", f"{MAPPING},{IMPACT}", *account, "--apply")
    assert _written(told) == 2
    assert _balance(tmp_path) == {"jan": "163.38", "feb": "173.23"}[first]
    # From here on nothing needs a flag, a month with nothing but a memo row included.
    assert _written(_bea(tmp_path, "import", f"{second}.csv", "--apply")) == 2
    assert _balance(tmp_path) == "336.61"
    march = json.loads(_bea(tmp_path, "import", "mar.csv", "--apply").stdout)["data"]
    assert (march["ready"], march["written"], march["skipped_no_money"]) == (0, 0, 1)
    assert "Invoice Sent" not in (tmp_path / "main.bean").read_text()
    assert _bea(tmp_path, "check").returncode == 0


def test_the_preview_names_the_rows_and_counts_them_in_text_and_json(tmp_path: Path) -> None:
    _shop(tmp_path)
    args = ("import", "feb.csv", "--csv", f"{MAPPING},{IMPACT}", "--account", PAYPAL)

    data = json.loads(_bea(tmp_path, *args).stdout)["data"]
    assert (data["ready"], data["skipped_no_money"], data["skipped_pending"], data["skipped_blank"]) == (2, 1, 0, 0)
    assert [(row["row"], row["amount"]) for row in data["rows"]] == [(1, "192.53 USD"), (2, "-19.30 USD")]
    assert data["notes"].count(LEFT_OUT) == 1
    shown = _text_run(tmp_path, *args)
    assert shown.returncode == 0, shown.stderr
    text = " ".join((shown.stdout + shown.stderr).split())
    assert text.count(LEFT_OUT) == 1
    assert "2 ready, 0 exact duplicates, 0 possible duplicates, 1 row that moves no money left out" in text


def test_a_seller_who_never_mapped_the_column_is_told_and_the_line_to_paste_works(tmp_path: Path) -> None:
    before = _shop(tmp_path)
    # A month from before PayPal's column held a word: this mapping is remembered.
    (tmp_path / "old.csv").write_text(
        HEADER + "12/28/2025,Al Roy,Website Payment,Completed,USD,9.00,0.00,9.00,T0,9.00,\n"
    )
    remembered = _bea(tmp_path, "import", "old.csv", "--csv", MAPPING, "--account", PAYPAL, "--rules", "rules.toml")
    assert remembered.returncode == 0, remembered.stderr

    refused = _bea(tmp_path, "import", "feb.csv", "--apply")
    assert refused.returncode == 2
    message = json.loads(refused.stderr)["error"]["message"]
    assert message.startswith(
        "Column 'Balance Impact' marks 1 row(s) 'Memo', a word for a row that moves no money, and this mapping would "
        "book them: line 2 (02/02/2026 Cy Dahl Invoice Sent 200.00). To leave them out, pass --csv "
    )
    assert "That takes" not in message
    assert (tmp_path / "main.bean").read_bytes() == before
    shown = _text_run(tmp_path, "import", "feb.csv")
    assert shown.returncode == 2 and " ".join(message.split()) in " ".join(shown.stderr.split())

    options = _offered(message)
    assert options[:4] == ["--csv", f"{MAPPING},{IMPACT}", "--account", PAYPAL]
    assert _written(_bea(tmp_path, "import", "feb.csv", *options, "--apply")) == 2
    assert _balance(tmp_path) == "173.23"
    assert (tmp_path / "main.bean").read_text().count("Income:Sales  ") == 2


# --- Which rows are left out ---------------------------------------------------------------------------------------


@pytest.mark.parametrize("word", ["Memo", "MEMO", "memo", " Memo "])
@pytest.mark.parametrize("amount", ["200.00", "-200.00", "0.00", ""])
def test_the_words_case_and_the_rows_amount_do_not_matter(book: Books, word: str, amount: str) -> None:
    answer = book(_rows("5.00 Credit", f"{amount} {word}", "3.00 Debit"), f"{SIMPLE},{IMPACT}", ledger=LEDGER)

    assert _amounts(answer) == ["5.00", "-3.00"]
    assert answer["skipped_no_money"] == 1
    assert _said(answer, "Left out") == [
        "Left out 1 row(s) that move no money, as column 'Balance Impact' says: line 3 "
        f"({' '.join(['2026-02-02 Row 2', amount]).strip()})."
    ]


def test_every_left_out_row_is_named_by_its_line(book: Books) -> None:
    answer = book(_rows("5.00 Credit", *["7.00 Memo"] * 5, "3.00 Debit"), f"{SIMPLE},{IMPACT}", ledger=LEDGER)

    assert _amounts(answer) == ["5.00", "-3.00"]
    assert _said(answer, "Left out") == [
        "Left out 5 row(s) that move no money, as column 'Balance Impact' says: line 3 (2026-02-02 Row 2 7.00); "
        "line 4 (2026-02-03 Row 3 7.00); line 5 (2026-02-04 Row 4 7.00); and lines 6, 7."
    ]


def test_a_file_with_nothing_but_memo_rows(tmp_path: Path, book: Books) -> None:
    text = _rows("7.00 Memo", "8.00 memo")
    answer = book(text, f"{SIMPLE},{IMPACT}", ledger=LEDGER, apply=True)
    assert (answer["rows"], answer["written"], answer["skipped_no_money"]) == ([], 0, 2)

    # PayPal's header says what the word means, so nothing has to stand beside it. Another header does not.
    message = _refusal(book, text, SIMPLE, apply=True)
    assert "marks 2 row(s) 'Memo'" in message and "line 2 (2026-02-01 Row 1 7.00); line 3" in message
    assert _offered(message) == ["--csv", f"{SIMPLE},{IMPACT}"]
    assert (tmp_path / "main.bean").read_text() == LEDGER
    other = book(text.replace("Balance Impact", "Type"), SIMPLE)
    assert _amounts(other) == ["7.00", "8.00"]
    assert (other["skipped_no_money"], other["notes"]) == (0, [])


@pytest.mark.parametrize(
    ("header", "words"),
    [
        ("Memo", ("Lunch", "memo", "Rent")),
        ("Memo", ("", "Memo", "")),
        ("Type", ("Payment", "Memo", "Credit")),
        ("Type", ("Credit Memo", "Memo", "Debit Memo")),
        ("Note", ("In", "Memo", "Out")),
        ("Direction", ("IN", "NEUTRAL", "OUT")),
        ("Balance Impact", ("Credit", "NEUTRAL", "Debit")),
        ("Balance Impact", ("Credit", "", "Debit")),
    ],
)
def test_a_column_that_says_nothing_of_the_kind_is_left_alone(
    book: Books, header: str, words: tuple[str, str, str]
) -> None:
    text = _rows(f"5.00 {words[0]}", f"7.00 {words[1]}", f"-3.00 {words[2]}", header=header)
    answer = book(text, SIMPLE, ledger=LEDGER)

    assert _amounts(answer) == ["5.00", "7.00", "-3.00"]
    assert (answer["skipped_no_money"], answer["notes"]) == (0, [])


def test_a_memo_column_can_be_the_narration(book: Books) -> None:
    text = "Date,Memo,Amount,Type\n2026-02-01,memo,5.00,Credit\n2026-02-02,Lunch,3.00,Debit\n"
    answer = book(text, "date=Date,amount=Amount,narration=Memo,direction=Type", ledger=LEDGER)

    assert [row["narration"] for row in answer["rows"]] == ["memo", "Lunch"]
    assert _amounts(answer) == ["5.00", "-3.00"]
    assert answer["skipped_no_money"] == 0


def test_nothing_else_of_a_left_out_row_is_read(tmp_path: Path, book: Books) -> None:
    """Its date, amount, currency and status are not the import's business, and no note counts it."""
    memo = "sent,Row 1,€1.000,points,Reserved,Memo"
    posted = "2026-02-13,Row 2,5.00,USD,Completed,Credit\n2026-02-14,Row 3,3.00,USD,Completed,Debit"
    text = f"Date,Text,Amount,Currency,Status,Balance Impact\n{memo}\n{posted}\n"
    mapping = f"{SIMPLE},{IMPACT}"
    for more in ("", ",currency=Currency", ",status=Status", ",currency=Currency,status=Status"):
        answer = book(text, mapping + more, ledger=LEDGER)
        assert _amounts(answer) == ["5.00", "-3.00"]
        assert len(answer["notes"]) == 1 and answer["skipped_no_money"] == 1

    # The date format is read without it, and a date that cannot be read is named by the preview's row.
    columns = {"date": "Date", "amount": "Amount", "narration": "Text", "direction": "Balance Impact"}
    reading = inspect_date_column(tmp_path / "file.csv", "Date", mapped_columns=columns)
    assert (reading.date_format, reading.rejection) == ("%Y-%m-%d", None)
    (tmp_path / "file.csv").write_text(text.replace("2026-02-14", "soon"))
    rejection = inspect_date_column(tmp_path / "file.csv", "Date", mapped_columns=columns).rejection
    assert rejection is not None and (rejection.row, rejection.line) == (2, 4)


def test_status_still_leaves_out_its_own_rows_and_each_row_counts_once(book: Books) -> None:
    text = (
        "Date,Text,Amount,Status,Balance Impact\n"
        "2026-02-01,Invoice,7.00,Pending,Memo\n"
        "2026-02-02,Hold,8.00,Pending,Debit\n"
        "2026-02-03,Estimate,9.00,Completed,Memo\n"
        "2026-02-04,Sale,5.00,Completed,Credit\n"
    )
    mapped = book(text, f"{SIMPLE},{IMPACT},status=Status", ledger=LEDGER)
    assert _amounts(mapped) == ["5.00"]
    assert (mapped["skipped_pending"], mapped["skipped_no_money"]) == (2, 1)
    assert len(_said(mapped, "Left out 2 pending row(s)", "line 4 (2026-02-03 Estimate 9.00).")) == 2

    # Without `status=` the note on pending rows counts the one that is imported.
    unmapped = book(text, f"{SIMPLE},{IMPACT}")
    assert _amounts(unmapped) == ["-8.00", "5.00"]
    assert unmapped["skipped_no_money"] == 2
    assert len(_said(unmapped, "Column 'Status' marks 1 row(s) pending")) == 1


# --- One row, one identity -----------------------------------------------------------------------------------------


@pytest.mark.parametrize("identity", ["", ",id=ID"], ids=["hash", "id"])
@pytest.mark.parametrize("seed", range(6))
def test_a_download_of_the_balance_affecting_rows_gives_the_same_ledger(
    tmp_path: Path, book: Books, seed: int, identity: str
) -> None:
    """Overlapping files with equal rows, in signs or in words: a memo row beside them decides nothing."""
    rng = random.Random(seed)
    rows, balance = [], 0
    for number in range(24):
        word = rng.choice(["Credit", "Credit", "Debit", "Memo"])
        cents = rng.choice([500, 700]) * (-1 if word == "Debit" else 1)
        balance += 0 if word == "Memo" else cents
        rows.append((f"2026-02-{number // 5 + 1:02},{rng.choice(['Sale', 'Fee'])},{cents / 100:.2f},T{number}", word))
        rows[-1] = (f"{rows[-1][0]},{balance / 100:.2f}", word)
    signed = rng.random() < 0.5
    ledgers = []
    for keep in ({"Credit", "Debit", "Memo"}, {"Credit", "Debit"}):
        ledger: str | None = LEDGER
        written = []
        for part in (rows[:15], rows[10:], rows):
            lines = [f"{cells},{word}" for cells, word in part if word in keep]
            text = "\n".join(["Date,Text,Amount,ID,Balance,Balance Impact", *lines, ""])
            answer = book(
                text if signed else text.replace(",-", ","),
                f"{SIMPLE},{IMPACT}{identity}",
                ledger=ledger,
                apply=True,
                # Rows that are equal but for their IDs are asked about; every one of these is real.
                duplicates="include" if identity else "skip",
            )
            assert answer["skipped_no_money"] == sum(word == "Memo" for _, word in part if "Memo" in keep)
            written.append((answer["written"], [(row["status"], row["entry"]) for row in answer["rows"]]))
            ledger = None
        ledgers.append((written, (tmp_path / "main.bean").read_text()))
    assert ledgers[0] == ledgers[1]
    if identity:
        posted = re.findall(rf"^  {PAYPAL} +(-?[\d.]+) USD$", ledgers[0][1], re.M)
        assert sum(round(float(amount) * 100) for amount in posted) == balance


def test_rows_booked_before_the_column_was_mapped_are_found_again(book: Books) -> None:
    lines = _rows("5.00 Credit", "-3.00 Debit")
    assert book(lines, SIMPLE, ledger=LEDGER, apply=True)["written"] == 2

    again = book(_rows("5.00 Credit", "-3.00 Debit", "7.00 Memo"), f"{SIMPLE},{IMPACT}")
    assert [row["status"] for row in again["rows"]] == ["duplicate", "duplicate"]


# --- The column is not mapped --------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("header", "row", "mapping", "offered"),
    [
        (
            "Date,Text,Amount,Balance Impact",
            "{day},{text},{amount},{word}",
            f"{SIMPLE},sign=bank",
            f"{SIMPLE},{IMPACT}",
        ),
        (
            'Date,Text,Amount,"Impact, on balance"',
            "{day},{text},{amount},{word}",
            f"{SIMPLE},currency=USD",
            f'{SIMPLE},currency=USD,direction="Impact, on balance"',
        ),
        (
            "Date;Text;Amount;Balance Impact",
            "{day};{text};{amount};{word}",
            f"{SIMPLE},delimiter=;",
            f"{SIMPLE},{IMPACT},delimiter=;",
        ),
        # A blank header has no name to map: the whole mapping goes by position.
        (
            "Date,Text,Amount,",
            "{day},{text},{amount},{word}",
            SIMPLE,
            "header=none,skip=1,date=1,amount=3,narration=2,direction=4",
        ),
        (
            None,
            "{day},{text},{amount},{word}",
            "header=none,date=1,amount=3,narration=2",
            "header=none,date=1,amount=3,narration=2,direction=4",
        ),
    ],
    ids=["named", "comma", "semicolon", "blank", "headerless"],
)
def test_the_line_that_the_refusal_prints_reads_the_file(
    tmp_path: Path, header: str | None, row: str, mapping: str, offered: str
) -> None:
    cells = [("Sale", "5.00", "Credit"), ("Invoice", "7.00", "Memo"), ("Refund", "-3.00", "Debit")]
    lines = [
        row.format(day=f"2026-02-{day:02}", text=text, amount=amount, word=word)
        for day, (text, amount, word) in enumerate(cells, 13)
    ]
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "file.csv").write_text("\n".join([*([header] if header else []), *lines, ""]))
    refused = _bea(tmp_path, "import", "file.csv", "--csv", mapping, "--account", PAYPAL)
    assert refused.returncode == 2, refused.stdout
    message = json.loads(refused.stderr)["error"]["message"]
    column = next(csv.reader([header], delimiter=";" if ";" in header else ","))[-1] if header else "4"
    assert message.startswith(f"Column {repr(column) if column else 4} marks 1 row(s) 'Memo'")
    assert f"line {3 if header else 2} (2026-02-14 Invoice 7.00)" in message

    assert _offered(message) == ["--csv", offered]
    read = _bea(tmp_path, "import", "file.csv", *_offered(message), "--account", PAYPAL)
    assert read.returncode == 0, read.stderr
    assert _amounts(json.loads(read.stdout)["data"]) == ["5.00", "-3.00"]


def test_a_line_that_turns_signs_says_so_and_gives_the_other_way(book: Books) -> None:
    """A card that writes a purchase without a minus: its words and its signs do not say the same."""
    text = _rows("25.00 Debit", "7.00 Memo", "-90.00 Credit")
    message = _refusal(book, text, SIMPLE, ledger=LEDGER)

    assert (
        "That takes every amount's sign from the column too, which changes 2 of them (line 2, 'Debit', posts -25.00 "
        "and not 25.00, …): if the signs are right as they are, delete the 'Memo' lines from the export instead. "
        "Nothing was written." in message
    )
    assert _amounts(book(text, _offered(message)[1])) == ["-25.00", "90.00"]
    assert _amounts(book(text.replace('2026-02-02,Row 2,7.00,"Memo"\n', ""), SIMPLE)) == ["25.00", "-90.00"]
    # With `sign=ledger` the two agree, and `direction=` takes its place.
    agreed = _refusal(book, text, f"{SIMPLE},sign=ledger")
    assert "That takes" not in agreed
    assert _offered(agreed) == ["--csv", f"{SIMPLE},{IMPACT}"]


def test_another_column_of_direction_words_does_not_hide_the_one_with_the_memo_rows(book: Books) -> None:
    text = (
        "Date,Text,Amount,Type,Balance Impact\n"
        "2026-02-01,Sale,5.00,Credit,Credit\n"
        "2026-02-02,Invoice,7.00,Credit,Memo\n"
        "2026-02-03,Refund,-3.00,Debit,Debit\n"
    )
    message = _refusal(book, text, SIMPLE, ledger=LEDGER)

    assert message.startswith("Column 'Balance Impact' marks 1 row(s) 'Memo'")
    assert _amounts(book(text, _offered(message)[1])) == ["5.00", "-3.00"]


def test_a_row_without_an_amount_is_refused_for_that_as_before(book: Books) -> None:
    message = _refusal(book, _rows("5.00 Credit", " Credit", "-3.00 Debit"), SIMPLE, ledger=LEDGER)

    assert message.startswith(
        "Row 2 (line 3): column 'Amount' is empty (2026-02-02 Row 2), so there is nothing to book."
    )


def test_a_memo_row_of_nothing_does_not_stop_a_column_of_fees(book: Books) -> None:
    """The fees of the same file, imported by themselves: a fee is money out on a row that is money in."""
    answer = book(FEBRUARY, MAPPING.replace("amount=Net", "amount=Fee"), ledger=LEDGER)

    assert _amounts(answer) == ["0.00", "-7.47", "0.70"]
    assert _said(answer, "Memo", "no money") == []


def test_amounts_without_a_sign_are_refused_as_before_whatever_stands_beside_them(book: Books) -> None:
    message = _refusal(book, _rows("5.00 Credit", "7.00 Memo"), SIMPLE, ledger=LEDGER)

    assert message.startswith("Column 'Balance Impact' looks like a direction column ('Credit', ...)")
    assert f"Add {IMPACT} to the --csv mapping" in message
    # The header names a direction, so short words count under it as they do under `Type`.
    assert "looks like a direction column ('C', ...)" in _refusal(book, _rows("5.00 C", "3.00 D"), SIMPLE)
    assert _amounts(book(_rows("5.00 C", "3.00 D", "7.00 Memo", header="Grade"), SIMPLE)) == ["5.00", "3.00", "7.00"]


# --- Rows that have no direction and can have moved money ----------------------------------------------------------


@pytest.mark.parametrize(
    ("header", "neutral", "beside", "words"),
    [
        ("Direction", "NEUTRAL", ("OUT", "IN"), ("OUT", "IN")),
        ("收/支", "不计收支", ("支出", "收入"), ("支出", "收入")),
        ("收/支", "/", ("支出", "收入"), ("支出", "收入")),
        ("Type", "Neutral", ("Debit", "Credit"), ("DEBIT", "CREDIT")),
        # One of the pair, or none, stands in the file.
        ("Type", "Neutral", ("Debit", "Debit"), ("DEBIT", "CREDIT")),
        ("收/支", "/", ("支出", "支出"), ("支出", "收入")),
        ("Direction", "NEUTRAL", ("neutral", "NEUTRAL"), ("OUT", "IN")),
        ("收/支", "/", ("/", "/"), ("支出", "收入")),
    ],
)
def test_a_row_without_a_direction_is_refused_in_the_files_words_and_either_way_on_works(
    tmp_path: Path, book: Books, header: str, neutral: str, beside: tuple[str, str], words: tuple[str, str]
) -> None:
    text = _rows(f"5.00 {beside[0]}", f"7.00 {neutral}", f"3.00 {beside[1]}", header=header)
    mapping = f"{SIMPLE},direction={header}"
    message = _refusal(book, text, mapping, ledger=LEDGER, apply=True)
    row, line = (1, 2) if beside[0].casefold() == neutral.casefold() else (2, 3)

    assert message.startswith(
        f"Row {row} (line {line}): '{beside[0] if row == 1 else neutral}' in column '{header}' says neither money out "
        "nor money in, but such a row can have moved money"
    )
    out, into = words
    assert (
        f"In the export, write {out} in that cell if the amount left {PAYPAL} or {into} if it came in, or delete the "
        "line if it did neither." in message
    )
    assert re.findall(r"The file has .*?\)\.", message) == (
        ["The file has 3 such rows (lines 2, 3, 4)."] if row == 1 else []
    )
    assert "use one of" not in message
    assert (tmp_path / "main.bean").read_text() == LEDGER
    if row == 2:
        assert _amounts(book(text.replace(f'"{neutral}"', f'"{out}"'), mapping))[1] == "-7.00"
        assert _amounts(book(text.replace(f'"{neutral}"', f'"{into}"'), mapping))[1] == "7.00"
        assert len(book(text.replace(f'2026-02-02,Row 2,7.00,"{neutral}"\n', ""), mapping)["rows"]) == 2


@pytest.mark.parametrize(("cell", "said"), [("Hold", "unknown direction 'Hold'"), ("", "empty direction")])
def test_a_word_that_bea_does_not_know_is_refused_with_a_way_on(book: Books, cell: str, said: str) -> None:
    message = _refusal(book, _rows("7.00 Memo", f"5.00 {cell}", "3.00 Credit"), f"{SIMPLE},{IMPACT}", ledger=LEDGER)
    assert message.startswith(f"Row 1 (line 3): {said} in column 'Balance Impact'; ")
    assert message.endswith(
        "DEBIT/CREDIT, D/C, Dr/Cr, Af/Bij, OUT/IN, 支出/收入, Soll/Haben, S/H. Write the one it means in that cell of "
        "the export, or delete the line if the row moved no money. Nothing was written."
    )
    for beside in ("7.00 Memo", "3.00 Credit"):
        assert "Write the one it means in that cell" in _refusal(
            book, _rows(beside, f"5.00 {cell}"), f"{SIMPLE},{IMPACT}"
        )


def test_a_column_with_no_direction_in_it_is_not_to_be_filled_in(book: Books) -> None:
    message = _refusal(book, FEBRUARY, f"{MAPPING},direction=Type", ledger=LEDGER)

    assert message.startswith("Row 1 (line 2): unknown direction 'Invoice Sent' in column 'Type'; use one of ")
    assert message.endswith(
        "No cell of that column is one of them: map the column that says each row's direction, or leave direction= out "
        "if the amounts carry signs. Nothing was written."
    )


def test_the_frontend_and_the_engine_know_the_same_words() -> None:
    assert NO_MONEY_WORDS == engine._NO_MONEY_WORDS
    assert engine._NO_MONEY_WORDS.isdisjoint(engine._UNDIRECTED_WORDS)

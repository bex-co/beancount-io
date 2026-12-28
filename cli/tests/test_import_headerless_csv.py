"""A bank CSV with no header row imports by position, and never loses its first row (w1/540).

Wells Fargo's account-activity download starts with the first transaction:
five quoted columns (date, amount, `*`, an empty check number, description).
The refusals listed that transaction's cells as "its columns" and said to name
them with `--csv`. Doing so read the transaction as the header, and `--apply`
wrote every row but the first with exit 0. Nothing could map such a file.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.commands.import_ import _no_header_advice
from cli.csv_mapper import first_transaction, header_row, parse_mapping
from cli.errors import UsageError
from cli.main import app

LEDGER = """option "operating_currency" "USD"
2025-01-01 open Assets:Checking USD
2025-01-01 open Expenses:Uncategorized
"""
WELLS_FARGO = (
    '"01/15/2025","-5.25","*","","STARBUCKS STORE 123"\n'
    '"01/16/2025","2000.00","*","","ACME PAYROLL"\n'
    '"01/17/2025","-40.00","*","","SHELL OIL"\n'
)
NEXT_MONTH = '"02/03/2025","-12.00","*","","CORNER CAFE"\n"02/04/2025","-3.50","*","","BUS FARE"\n'
POSITIONAL = "header=none,date=1,amount=2,narration=5"


@pytest.fixture
def ledger(tmp_path: Path, bea_config_dir: Path) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(LEDGER)
    (tmp_path / "wf.csv").write_text(WELLS_FARGO)
    return path


def _import(ledger: Path, source: str, *extra: str) -> tuple[int, dict, str]:
    result = CliRunner().invoke(
        app, ["--json", "--no-input", "--file", str(ledger), "import", str(ledger.parent / source), *extra]
    )
    payload = json.loads(result.stdout) if result.exit_code == 0 else json.loads(result.stderr)
    message = payload["error"]["message"] if result.exit_code else ""
    return result.exit_code, payload, " ".join(message.split())


@pytest.mark.parametrize("csv", [(), ("--csv", "auto")], ids=["no-csv", "csv-auto"])
def test_the_refusal_says_there_is_no_header_row_and_gives_the_positional_line(
    ledger: Path, csv: tuple[str, ...]
) -> None:
    code, _payload, message = _import(ledger, "wf.csv", "--account", "Assets:Checking", *csv)

    assert code == 2, message
    assert "Its columns are" not in message
    assert "looks like it has no header row, since line 1 (01/15/2025, -5.25, *, , STARBUCKS STORE 123)" in message
    assert f"--csv {POSITIONAL} --account Assets:Checking." in message


def test_the_positional_mapping_writes_every_row_the_first_included(ledger: Path) -> None:
    code, payload, message = _import(ledger, "wf.csv", "--account", "Assets:Checking", "--csv", POSITIONAL, "--apply")

    assert code == 0, message
    data = payload["data"]
    assert data["written"] == 3
    assert [(row["date"], row["amount"]) for row in data["rows"]] == [
        ("2025-01-15", "-5.25 USD"),
        ("2025-01-16", "2000.00 USD"),
        ("2025-01-17", "-40.00 USD"),
    ]
    assert '2025-01-15 ! "STARBUCKS STORE 123"' in ledger.read_text()


def test_a_mapping_named_by_the_first_rows_cells_is_refused_and_writes_nothing(ledger: Path) -> None:
    before = ledger.read_bytes()

    code, _payload, message = _import(
        ledger,
        "wf.csv",
        "--account",
        "Assets:Checking",
        "--csv",
        "date=01/15/2025,amount=-5.25,narration=STARBUCKS STORE 123",
        "--apply",
    )

    assert code == 2
    assert "--csv names its columns by the cells of line 1 of wf.csv" in message
    assert "it would never be imported" in message
    assert f"--csv {POSITIONAL} --account Assets:Checking. Nothing was written." in message
    assert ledger.read_bytes() == before


def test_the_mapping_is_remembered_by_shape_not_by_the_first_row(ledger: Path) -> None:
    code, _payload, message = _import(ledger, "wf.csv", "--account", "Assets:Checking", "--csv", POSITIONAL, "--apply")
    assert code == 0, message
    (ledger.parent / "wf-feb.csv").write_text(NEXT_MONTH)
    (ledger.parent / "headed.csv").write_text("Date,Amount,Flag,Check,Description\n2025-03-01,-1.00,*,,TEA\n")

    code, payload, message = _import(ledger, "wf-feb.csv", "--apply")

    assert code == 0, message
    assert payload["data"]["written"] == 2
    assert f"Using settings remembered from wf.csv for wf-feb.csv: --csv {POSITIONAL}" in " ".join(
        payload["data"]["notes"]
    )
    # A headed export of the same width is read by its own header, not claimed by the headerless memory.
    code, payload, message = _import(ledger, "headed.csv", "--account", "Assets:Checking")
    assert code == 0, message
    assert "Read the column mapping from the header row" in " ".join(payload["data"]["notes"])


def test_a_position_past_the_files_width_is_refused_naming_the_width(ledger: Path) -> None:
    code, _payload, message = _import(
        ledger, "wf.csv", "--account", "Assets:Checking", "--csv", "header=none,date=1,amount=2,narration=7"
    )

    assert code == 2
    assert "names column 7 for narration, but the rows of wf.csv have 5 columns" in message


def test_a_position_without_header_none_points_at_it(ledger: Path) -> None:
    code, _payload, message = _import(
        ledger, "wf.csv", "--account", "Assets:Checking", "--csv", "date=1,amount=2,narration=5"
    )

    assert code == 2
    assert "add header=none to --csv" in message


def test_header_none_maps_positions_and_a_constant_currency() -> None:
    mapping = parse_mapping("header=none,date=1,amount=2,narration=5,currency=EUR")

    assert mapping.headerless
    assert mapping.columns == {"date": "1", "amount": "2", "narration": "5", "currency": "EUR"}
    assert not parse_mapping("date=Date,amount=Amount,narration=Memo").headerless


@pytest.mark.parametrize(
    ("spec", "refusal"),
    [
        ("header=none,date=Date,amount=2,narration=5", "names each column by its position"),
        ("header=none,date=01,amount=2,narration=5", "names each column by its position"),
        ("header=none,date=1,amount=2,narration=5,currency=0", "names each column by its position"),
        ("header=yes,date=1,amount=2,narration=5", "Bad --csv header"),
        ("header=none,header=none,date=1,amount=2,narration=5", "Duplicate --csv field 'header'"),
    ],
)
def test_header_none_refuses_what_is_not_a_position(spec: str, refusal: str) -> None:
    with pytest.raises(UsageError, match=refusal):
        parse_mapping(spec)


@pytest.mark.parametrize(
    "first",
    [
        "Date,Amount,Flag,Check,Description",
        "Date,Amount,Description",
        "Posted Date,Reference Number,Payee,Address,Amount",
        "Account statement,January 2025",
        "01/15/2025,*,STARBUCKS",
    ],
)
def test_a_header_or_preamble_line_is_no_transaction(tmp_path: Path, first: str) -> None:
    source = tmp_path / "head.csv"
    source.write_text(f"{first}\n")

    assert first_transaction(source, delimiter=",", encoding="utf-8") is None


def test_a_transaction_line_names_its_positions(tmp_path: Path) -> None:
    source = tmp_path / "wf.csv"
    source.write_text("\n" + WELLS_FARGO)

    found = first_transaction(source, delimiter=None, encoding="utf-8")

    assert found is not None
    assert (found.line, found.example) == (2, POSITIONAL)


# w1/553: a first transaction whose description is spelled like a column name
# (a branch deposit Wells Fargo lists as plain `DEPOSIT`) was read as the
# header again, on every path w1/540 fixed. Its date and amount decide it.
WORD_DESCRIPTIONS = ["DEPOSIT", "WITHDRAWAL", "Memo"]


def _starting_with(description: str) -> str:
    return (
        f'"02/01/2025","1500.00","*","","{description}"\n'
        '"02/03/2025","-4.00","*","","STARBUCKS"\n'
        '"02/04/2025","-9.00","*","","SHELL"\n'
    )


@pytest.mark.parametrize("description", WORD_DESCRIPTIONS)
def test_a_description_spelled_like_a_column_name_still_reads_as_a_transaction(
    tmp_path: Path, description: str
) -> None:
    source = tmp_path / "feb.csv"
    source.write_text(_starting_with(description))

    found = first_transaction(source, delimiter=None, encoding="utf-8")

    assert found is not None
    assert (found.line, found.example) == (1, POSITIONAL)


@pytest.mark.parametrize("csv", [(), ("--csv", "auto")], ids=["no-csv", "csv-auto"])
@pytest.mark.parametrize("description", WORD_DESCRIPTIONS)
def test_a_word_description_first_row_gets_the_no_header_refusal(
    ledger: Path, description: str, csv: tuple[str, ...]
) -> None:
    (ledger.parent / "feb.csv").write_text(_starting_with(description))

    code, _payload, message = _import(ledger, "feb.csv", "--account", "Assets:Checking", *csv)

    assert code == 2, message
    assert "Its columns are" not in message
    assert f"looks like it has no header row, since line 1 (02/01/2025, 1500.00, *, , {description})" in message
    assert f"--csv {POSITIONAL} --account Assets:Checking." in message


@pytest.mark.parametrize("description", WORD_DESCRIPTIONS)
def test_a_word_description_first_row_recalls_the_remembered_positions(ledger: Path, description: str) -> None:
    code, _payload, message = _import(ledger, "wf.csv", "--account", "Assets:Checking", "--csv", POSITIONAL, "--apply")
    assert code == 0, message
    (ledger.parent / "feb.csv").write_text(_starting_with(description))

    code, payload, message = _import(ledger, "feb.csv", "--apply")

    assert code == 0, message
    notes = " ".join(payload["data"]["notes"])
    assert f"Using settings remembered from wf.csv for feb.csv: --csv {POSITIONAL}" in notes
    assert payload["data"]["written"] == 3
    assert f'2025-02-01 ! "{description}"' in ledger.read_text()


@pytest.mark.parametrize("description", WORD_DESCRIPTIONS)
def test_a_mapping_named_by_a_word_description_row_is_refused(ledger: Path, description: str) -> None:
    (ledger.parent / "feb.csv").write_text(_starting_with(description))
    before = ledger.read_bytes()

    code, _payload, message = _import(
        ledger,
        "feb.csv",
        "--account",
        "Assets:Checking",
        "--csv",
        f"date=02/01/2025,amount=1500.00,narration={description}",
        "--apply",
    )

    assert code == 2, message
    assert "--csv names its columns by the cells of line 1 of feb.csv" in message
    assert f"--csv {POSITIONAL} --account Assets:Checking. Nothing was written." in message
    assert ledger.read_bytes() == before


@pytest.mark.parametrize(
    "header", ["Date,Amount,Flag,Check,Description", "Posted Date,Reference Number,Payee,Address,Amount"]
)
def test_a_real_header_of_the_same_width_is_not_claimed_by_the_positions(ledger: Path, header: str) -> None:
    code, _payload, message = _import(ledger, "wf.csv", "--account", "Assets:Checking", "--csv", POSITIONAL, "--apply")
    assert code == 0, message
    rows = {
        "Date,Amount,Flag,Check,Description": "2025-03-01,-1.00,*,,DEPOSIT\n",
        "Posted Date,Reference Number,Payee,Address,Amount": "03/01/2025,24492155,DEPOSIT,,-1.00\n",
    }
    (ledger.parent / "headed.csv").write_text(f"{header}\n{rows[header]}")

    code, payload, message = _import(ledger, "headed.csv", "--account", "Assets:Checking", "--apply")

    assert code == 0, message
    assert "Read the column mapping from the header row" in " ".join(payload["data"]["notes"])
    assert payload["data"]["written"] == 1


def test_a_title_line_with_a_date_and_an_amount_above_the_header_keeps_the_skip_hint(ledger: Path) -> None:
    (ledger.parent / "titled.csv").write_text(
        "Opening balance,Date,01/01/2025,1000.00\nDate,Amount,Description\n2025-01-02,-5.00,COFFEE\n"
    )

    for csv in ((), ("--csv", "auto")):
        code, _payload, message = _import(ledger, "titled.csv", "--account", "Assets:Checking", *csv)

        assert code == 2, message
        assert "line 2 looks like the header row. Pass --csv skip=1 to start there." in message.replace("Line", "line")
        assert "no header row" not in message


# w1/554: the reverse mistake. `header=none` on a file that has a header row
# read the header as the first transaction, and its `Date` was refused with
# advice to pass --date-format, which no format could satisfy.
HEADED = {
    "Date,Amount,Description": (
        "01/15/2025,-5.25,STARBUCKS\n01/16/2025,-7.00,SHELL\n",
        "header=none,date=1,amount=2,narration=3",
        "date=Date,amount=Amount,narration=Description",
    ),
    "Posted Date,Reference Number,Payee,Address,Amount": (
        "01/15/2025,24492155,STARBUCKS,SEATTLE WA,-5.25\n01/16/2025,24492156,SHELL,TACOMA WA,-7.00\n",
        "header=none,date=1,amount=5,narration=3",
        "'date=Posted Date,amount=Amount,narration=Payee'",
    ),
}


@pytest.mark.parametrize("date_format", [(), ("--date-format", "%m/%d/%Y")], ids=["inferred", "date-format"])
@pytest.mark.parametrize("header", list(HEADED))
def test_header_none_on_a_headed_file_names_the_header_row_and_both_ways_to_read_it(
    ledger: Path, header: str, date_format: tuple[str, ...]
) -> None:
    rows, positional, named = HEADED[header]
    (ledger.parent / "headed.csv").write_text(f"{header}\n{rows}")
    before = ledger.read_bytes()

    code, payload, message = _import(
        ledger, "headed.csv", "--account", "Assets:Checking", "--csv", positional, *date_format, "--apply"
    )

    assert code == 2, message
    assert payload["error"]["category"] == "usage"
    assert f"headed.csv has a header row: line 1 ({', '.join(header.split(','))}) names its columns" in message
    assert f"Name the columns by it: --csv {named} --account Assets:Checking" in message
    assert f"skip that line: --csv {positional},skip=1 --account Assets:Checking. Nothing was written." in message
    assert "date-format" not in message
    assert ledger.read_bytes() == before


@pytest.mark.parametrize("header", list(HEADED))
def test_both_ways_the_header_row_refusal_gives_read_every_row(ledger: Path, header: str) -> None:
    rows, positional, named = HEADED[header]
    (ledger.parent / "headed.csv").write_text(f"{header}\n{rows}")

    for spec in (named.strip("'"), f"{positional},skip=1"):
        code, payload, message = _import(ledger, "headed.csv", "--account", "Assets:Checking", "--csv", spec)

        assert code == 0, message
        assert [(row["date"], row["amount"]) for row in payload["data"]["rows"]] == [
            ("2025-01-15", "-5.25 USD"),
            ("2025-01-16", "-7.00 USD"),
        ]


def test_a_headerless_file_whose_first_date_is_malformed_keeps_the_date_format_advice(ledger: Path) -> None:
    (ledger.parent / "typo.csv").write_text("15-Jxn-2025,-5.25,STARBUCKS\n01/16/2025,-7.00,SHELL\n")

    code, _payload, message = _import(
        ledger, "typo.csv", "--account", "Assets:Checking", "--csv", "header=none,date=1,amount=2,narration=3"
    )

    assert code == 2, message
    assert "cannot parse date '15-Jxn-2025' in column '1'" in message
    assert "pass --date-format" in message
    assert "header row" not in message


def test_the_header_row_skip_counts_blank_lines_and_keeps_constants(tmp_path: Path) -> None:
    source = tmp_path / "headed.csv"
    source.write_text('Exported 2025\n\nDate,Amount,"Memo, long"\n01/15/2025,-5.25,TEA\n')
    spec = "header=none,date=1,amount=2,narration=3,currency=EUR,skip=1"

    found = header_row(source, spec, parse_mapping(spec), delimiter=None, encoding="utf-8", skip=1)

    assert found is not None
    assert (found.line, found.skip) == (3, 3)
    assert found.named == 'date=Date,amount=Amount,narration="Memo, long",currency=EUR,skip=1'


@pytest.mark.parametrize(
    ("first", "spec", "named"),
    [
        # A position past the header's width has no name: only the skip reads the file.
        ("Date,Amount,Description", "header=none,date=1,amount=2,narration=7", None),
        # A complete header read off the record, though the date position misses it.
        (
            "Amount,Date,Description",
            "header=none,date=1,amount=2,narration=3",
            "date=Amount,amount=Date,narration=Description",
        ),
    ],
)
def test_a_header_row_is_found_by_its_date_name_or_by_its_mapping(
    tmp_path: Path, first: str, spec: str, named: str | None
) -> None:
    source = tmp_path / "headed.csv"
    source.write_text(f"{first}\n-5.25,01/15/2025,TEA\n")

    found = header_row(source, spec, parse_mapping(spec), delimiter=None, encoding="utf-8")

    assert found is not None
    assert found.named == named


@pytest.mark.parametrize(
    ("first", "spec"),
    [
        # A transaction, though the cell at its mapped date position says Date: a header row holds no date.
        ("01/15/2025,-5.25,Date", "header=none,date=3,amount=2,narration=1"),
        # A title line names no date column and reads no mapping.
        ("Opening balance,2025,Total", "header=none,date=1,amount=2,narration=3"),
    ],
)
def test_a_transaction_or_title_line_is_no_header_row(tmp_path: Path, first: str, spec: str) -> None:
    source = tmp_path / "head.csv"
    source.write_text(f"{first}\n")

    assert header_row(source, spec, parse_mapping(spec), delimiter=",", encoding="utf-8") is None


# w1/581: the positional line took the first number on the first line as the
# amount. ABN AMRO's tab download leads with the account number (account,
# currency, date, opening and closing balance, value date, amount,
# description), so the pasted line wrote every row as 123456789 EUR with exit
# 0. The account number here and every row are synthetic.
ABN_AMRO = (
    "123456789\tEUR\t20260105\t1234,56\t1222,06\t20260105\t-12,50\tBEA   NR:QA0000   05.01.26/12.00 QA SYNTHETIC CAFE\n"
    "123456789\tEUR\t20260109\t1222,06\t3722,06\t20260109\t2500,00\tSEPA OVERBOEKING QA SYNTHETIC SALARY\n"
)
ABN_POSITIONAL = "header=none,date=3,amount=7,narration=8"
ROW_NUMBERED = (
    '1,"01/15/2025","-5.25","STARBUCKS STORE 123"\n'
    '2,"01/16/2025","2000.00","ACME PAYROLL"\n'
    '3,"01/17/2025","-40.00","SHELL OIL"\n'
)
# Commonwealth Bank: date, signed amount, description, signed running balance.
COMMONWEALTH = (
    '15/01/2026,"-12.50","QA SYNTHETIC CAFE","+1234.56"\n16/01/2026,"+2500.00","QA SYNTHETIC SALARY","+3734.56"\n'
)
SHAPES = {
    "abn.tab": (ABN_AMRO, ABN_POSITIONAL, [("2026-01-05", "-12.50 USD"), ("2026-01-09", "2500.00 USD")]),
    "numbered.csv": (
        ROW_NUMBERED,
        "header=none,date=2,amount=3,narration=4",
        [("2025-01-15", "-5.25 USD"), ("2025-01-16", "2000.00 USD"), ("2025-01-17", "-40.00 USD")],
    ),
    "wf.csv": (
        WELLS_FARGO,
        POSITIONAL,
        [("2025-01-15", "-5.25 USD"), ("2025-01-16", "2000.00 USD"), ("2025-01-17", "-40.00 USD")],
    ),
    "cba.csv": (
        COMMONWEALTH,
        "header=none,date=1,amount=2,narration=3",
        [("2026-01-15", "-12.50 USD"), ("2026-01-16", "2500.00 USD")],
    ),
}


@pytest.mark.parametrize("csv", [(), ("--csv", "auto")], ids=["no-csv", "csv-auto"])
@pytest.mark.parametrize("name", list(SHAPES))
def test_the_advice_names_the_amount_column_not_the_first_number_and_reads_every_row(
    ledger: Path, name: str, csv: tuple[str, ...]
) -> None:
    content, positional, rows = SHAPES[name]
    (ledger.parent / name).write_text(content)

    code, _payload, message = _import(ledger, name, "--account", "Assets:Checking", *csv)

    assert code == 2, message
    assert f"--csv {positional} --account Assets:Checking." in message
    assert "Replace N" not in message
    # The line pasted reads each row's amount.
    code, payload, message = _import(ledger, name, "--account", "Assets:Checking", "--csv", positional)
    assert code == 0, message
    assert [(row["date"], row["amount"]) for row in payload["data"]["rows"]] == rows


@pytest.mark.parametrize(
    ("content", "example", "amounts"),
    [
        # One line: the two balances and the amount all have a decimal part,
        # and no sign changes from line to line yet. The account number and
        # the value date are bare digits beside them.
        (ABN_AMRO.splitlines(keepends=True)[0], "header=none,date=3,amount=N,narration=8", (4, 5, 7)),
        # Every amount the same: no column changes from line to line.
        ("01/15/2025,-5.00,TEA\n01/16/2025,-5.00,TEA\n", "header=none,date=1,amount=N,narration=3", (2,)),
        # Amount and balance both change sign.
        (
            "01/15/2025,-5.25,-0.25,TEA\n01/16/2025,2000.00,1999.75,PAYROLL\n",
            "header=none,date=1,amount=N,narration=4",
            (2, 3),
        ),
        # A footer line with no date under the date column is no transaction:
        # read, its `Total` would make the account number vary.
        (
            "123456789,01/15/2025,-5.25,QA SYNTHETIC CAFE\n123456789,01/16/2025,-7.00,QA SYNTHETIC BAKERY\n"
            "Total,,-12.25,\n",
            "header=none,date=2,amount=3,narration=4",
            (),
        ),
    ],
    ids=["one-abn-line", "same-amount", "both-change-sign", "footer-line"],
)
def test_when_no_number_column_stands_out_the_amount_stays_n(
    tmp_path: Path, content: str, example: str, amounts: tuple[int, ...]
) -> None:
    source = tmp_path / "statement.csv"
    source.write_text(content)

    found = first_transaction(source, delimiter=None, encoding="utf-8")

    assert found is not None
    assert (found.example, found.amounts) == (example, amounts)


@pytest.mark.parametrize("csv", [(), ("--csv", "auto"), ("--csv", "header=none")], ids=["no-csv", "auto", "none"])
def test_the_advice_names_the_candidate_positions_when_it_cannot_tell_the_amount(
    ledger: Path, csv: tuple[str, ...]
) -> None:
    (ledger.parent / "abn.tab").write_text(ABN_AMRO.splitlines(keepends=True)[0])
    (ledger.parent / "bare.csv").write_text("01/15/2025,-5.25,12.00\n")

    code, _payload, message = _import(ledger, "abn.tab", "--account", "Assets:Checking", *csv)

    assert code == 2, message
    assert (
        "--csv header=none,date=3,amount=N,narration=8 --account Assets:Checking. Replace N with the position of "
        "the amount column, which bea does not guess: numbers stand in columns 4, 5 and 7."
    ) in message
    code, _payload, message = _import(ledger, "bare.csv", "--account", "Assets:Checking", *csv)
    assert code == 2, message
    assert (
        "--csv header=none,date=1,amount=N,narration=N --account Assets:Checking. Replace amount=N with the "
        "position of the amount column, which bea does not guess: numbers stand in columns 2 and 3. Replace "
        "narration=N with the position of the description column."
    ) in message


# w1/719: with money out and in in separate columns, the line named the running
# balance once an overdraft changed its sign, and the debit column alone while
# the file held no deposit yet. Pasted, it wrote the balances, or purchases as
# money in, with exit 0. The balance's own steps say which numbers are the money.
SWAP = "if the preview shows the signs reversed, swap them."
SIGNS = "if money out shows as positive, add sign=ledger to --csv."
CHECKING, CARD = "Assets:Checking", "Liabilities:Card"
OVERDRAWN = "01/02/2026,GROCER,20.00,,20.00\n01/13/2026,RENT,100.00,,-80.00\n01/14/2026,PAYROLL,,300.00,220.00\n"
PURCHASES = "2026-01-02,GROCER,20.00,\n2026-01-14,CAFE,5.00,\n"
#: Each file, its account, the mapping the line names, the sentence after it, and the account's change.
SPLIT = {
    "overdrawn": (OVERDRAWN, CHECKING, "date=1,debit=3,credit=4,narration=2", "", "180.00"),
    "purchases-only": (PURCHASES, CHECKING, "date=1,debit=3,credit=4,narration=2", SWAP, "-25.00"),
    "one-deposit": (
        f"{PURCHASES}2026-01-15,PAYROLL,,300.00\n",
        CHECKING,
        "date=1,debit=3,credit=4,narration=2",
        SWAP,
        "275.00",
    ),
    "credit-first": (
        "01/02/2026,GROCER,,20.00,980.00\n01/13/2026,RENT,,100.00,880.00\n01/14/2026,PAYROLL,300.00,,1180.00\n",
        CHECKING,
        "date=1,debit=4,credit=3,narration=2",
        "",
        "180.00",
    ),
    "card-number": (
        "2026-01-02,GROCER,20.00,,4500123412341234\n2026-01-03,PAYMENT,,120.00,4500123412341234\n",
        CARD,
        "date=1,debit=3,credit=4,narration=2",
        SWAP,
        "100.00",
    ),
    # What a card owes rises with a purchase, so its steps have the other sign.
    "card-owed": (
        "01/02/2026,GROCER,20.00,,520.00\n01/13/2026,CAFE,5.00,,525.00\n01/14/2026,PAYMENT,,300.00,225.00\n",
        CARD,
        "date=1,debit=3,credit=4,narration=2",
        SWAP,
        "275.00",
    ),
    "european-newest-first": (
        "14.01.2026;LOHN;;3.300,00;4.179,50\n13.01.2026;MIETE;1.100,50;;879,50\n02.01.2026;MARKT;20,00;;1.980,00\n",
        CHECKING,
        "date=1,debit=3,credit=4,narration=2",
        "",
        "2179.50",
    ),
}


def _advised(message: str) -> tuple[str, str]:
    """The `--csv` value a refusal prints to paste, and what it says after the line."""
    found = re.search(r"counting from 1: --csv (\S+) --account \S+\.(.*)", message)
    assert found is not None, message
    return found[1], found[2].strip()


@pytest.fixture
def two_accounts(ledger: Path) -> Path:
    ledger.write_text(LEDGER + "2025-01-01 open Liabilities:Card USD\n")
    return ledger


@pytest.mark.parametrize("name", list(SPLIT))
def test_the_advice_maps_separate_debit_and_credit_columns_and_the_pasted_line_books_the_files_change(
    two_accounts: Path, name: str
) -> None:
    content, account, mapping, said, change = SPLIT[name]
    (two_accounts.parent / "bank.csv").write_text(content)

    for csv in ((), ("--csv", "auto")):
        code, _payload, message = _import(two_accounts, "bank.csv", "--account", account, *csv)

        assert code == 2, message
        spec, after = _advised(message)
        assert spec == f"header=none,{mapping}"
        assert after.endswith(said) and bool(after) == bool(said), after
    code, payload, message = _import(two_accounts, "bank.csv", "--account", account, "--csv", spec)
    assert code == 0, message
    assert sum(Decimal(row["amount"].split()[0]) for row in payload["data"]["rows"]) == Decimal(change)


def test_an_opening_line_with_only_a_balance_leaves_the_signed_column_the_amount(ledger: Path) -> None:
    """The amount is blank on the first line, and the balance beside it is not taken for it."""
    rows = "2026-01-02,GROCER,-20.00,20.00\n2026-01-03,PAYROLL,300.00,320.00\n"
    (ledger.parent / "bank.csv").write_text(f"2026-01-01,Opening balance,,40.00\n{rows}")

    _code, _payload, message = _import(ledger, "bank.csv", "--account", CHECKING)
    spec, after = _advised(message)
    assert (spec, after) == ("header=none,date=1,amount=3,narration=2", "")
    # The import refuses that line, and reads the others once it is gone.
    code, _payload, message = _import(ledger, "bank.csv", "--account", CHECKING, "--csv", spec)
    assert code == 2
    assert "column '3' is empty (2026-01-01 Opening balance)" in message
    (ledger.parent / "bank.csv").write_text(rows)
    code, payload, message = _import(ledger, "bank.csv", "--account", CHECKING, "--csv", spec)
    assert code == 0, message
    assert [row["amount"] for row in payload["data"]["rows"]] == ["-20.00 USD", "300.00 USD"]


def _advice(tmp_path: Path, content: str, account: str | None = CHECKING, keys: str = "") -> tuple[str, str]:
    source = tmp_path / "bank.csv"
    source.write_text(content)
    found = first_transaction(
        source, delimiter=None, encoding="utf-8", account=account, ledger_sign="sign=ledger" in keys
    )
    assert found is not None
    return _advised(_no_header_advice(found, account, name=source.name, keys=keys))


@pytest.mark.parametrize(
    ("content", "money"),
    [
        # A balance before the amounts, and one that is overdrawn.
        ("01/02/2026,20.00,20.00,,A\n01/03/2026,-80.00,100.00,,B\n01/04/2026,220.00,,300.00,C\n", "debit=3,credit=4"),
        # Several rows a day, whose dates cannot say which way the file runs.
        (
            "01/02/2026,20.00,,980.00,A\n01/02/2026,100.00,,880.00,B\n01/02/2026,,300.00,1180.00,PAYROLL\n",
            "debit=2,credit=3",
        ),
        (
            "01/02/2026,,300.00,1180.00,PAYROLL\n01/02/2026,100.00,,880.00,B\n01/02/2026,20.00,,980.00,A\n",
            "debit=2,credit=3",
        ),
        # A balance printed once a day.
        ("01/02/2026,20.00,,,A\n01/02/2026,30.00,,950.00,B\n01/03/2026,,300.00,1250.00,C\n", "debit=2,credit=3"),
        # `0.00` in place of a blank, and a debit column that prints its minus.
        ("01/02/2026,-20.00,0.00,980.00,A\n01/03/2026,0.00,300.00,1280.00,B\n", "debit=2,credit=3"),
        # Grouped thousands.
        ('01/02/2026,"1,200.00",,"8,800.00",A\n01/03/2026,,"3,300.00","12,100.00",B\n', "debit=2,credit=3"),
        # Only purchases, both of one amount, and only deposits.
        ("01/02/2026,20.00,,980.00,A\n01/03/2026,20.00,,960.00,B\n", "debit=2,credit=3"),
        ("01/02/2026,,300.00,1300.00,A\n01/03/2026,,50.00,1350.00,B\n", "debit=2,credit=3"),
        # A check number, on the purchases that have one, beside whole amounts.
        ("01/02/2026,1042,20,,980,A\n01/03/2026,,100,,880,B\n01/04/2026,,,300,1180,C\n", "debit=3,credit=4"),
        # One signed amount whose balance crosses zero with it.
        ("01/02/2026,-5.00,3.00,A\n01/03/2026,-7.00,-4.00,B\n01/04/2026,9.00,5.00,C\n", "amount=2"),
        # Signed purchases only, both of one amount.
        ("01/02/2026,-5.00,995.00,A\n01/03/2026,-5.00,990.00,B\n01/04/2026,-5.00,985.00,C\n", "amount=2"),
    ],
)
def test_the_balances_steps_settle_which_columns_are_the_money(tmp_path: Path, content: str, money: str) -> None:
    spec, after = _advice(tmp_path, content)

    assert re.fullmatch(rf"header=none,date=1,{money},narration=\d", spec), spec
    assert after == ""


@pytest.mark.parametrize(
    ("content", "money"),
    [
        ("01/02/2026,A,20.00,\n", "debit=3,credit=4"),
        ("01/02/2026,A,,20.00\n", "debit=3,credit=4"),
        ("01/02/2026,A,20.00,0.00\n01/03/2026,B,5.00,0.00\n", "debit=3,credit=4"),
        ("01/02/2026,A,-20.00,\n01/03/2026,B,,300.00\n", "debit=3,credit=4"),
        # A check number is on no deposit either, but its bare digits are no amount.
        ("01/02/2026,A,1042,20.00,\n01/03/2026,B,1043,5.00,\n01/04/2026,C,,,300.00\n", "debit=4,credit=5"),
        # Two check numbers one apart are no balance moved by the 1.00 between them.
        ("01/02/2026,A,1040,7.00,\n01/03/2026,B,1041,,1.00\n01/04/2026,C,,5.00,\n", "debit=4,credit=5"),
        # Newest day first, and each day oldest first: the balance's steps do not all follow.
        (
            "01/03/2026,A,,300.00,1150.00\n01/03/2026,B,50.00,,1100.00\n"
            "01/02/2026,C,100.00,,900.00\n01/02/2026,D,50.00,,850.00\n",
            "debit=3,credit=4",
        ),
    ],
)
def test_a_pair_no_balance_settles_is_named_with_the_swap(tmp_path: Path, content: str, money: str) -> None:
    spec, after = _advice(tmp_path, content)

    assert spec == f"header=none,date=1,{money},narration=2"
    out, into = re.findall(r"\d", money)
    assert after == f"Column {out} was taken as money out and column {into} as money in: {SWAP}"


@pytest.mark.parametrize(
    ("content", "columns"),
    [
        # One line: the balance has made no step.
        ("01/02/2026,A,20.00,,980.00\n", "columns 3 and 5"),
        # Both numbers fit as the balance of the other.
        ("01/02/2026,A,20.00,,20.00\n01/03/2026,B,100.00,,-80.00\n", "columns 3 and 5"),
        # Purchases of one amount: what is left is the balance, or a reference number.
        ("01/02/2026,A,-5.00,995.00\n01/03/2026,B,-5.00,990.00\n", "columns 3 and 4"),
        ("01/02/2026,A,8,360604584\n01/03/2026,B,8,376727029\n", "columns 3 and 4"),
        # An empty column on either side of the one filled.
        ("01/02/2026,A,,20.00,\n01/03/2026,B,,5.00,\n", "column 4"),
        # Whole amounts and check numbers are the same digits.
        ("01/02/2026,A,1042,20,\n01/03/2026,B,1043,5,\n01/04/2026,C,,,300\n", "columns 3, 4 and 5"),
        ("01/02/2026,A,1040,,1810\n01/03/2026,B,1041,1470,\n", "columns 3, 4 and 5"),
        # Purchases only, and a balance printed for the day on each of its rows.
        (
            "01/02/2026,A,-2.00,5.00\n01/02/2026,B,-3.00,5.00\n01/03/2026,C,-1.00,-1.00\n01/03/2026,D,-5.00,-1.00\n",
            "columns 3 and 4",
        ),
    ],
)
def test_what_nothing_settles_stays_n_and_mentions_the_pair(tmp_path: Path, content: str, columns: str) -> None:
    spec, after = _advice(tmp_path, content)

    assert spec == "header=none,date=1,amount=N,narration=2"
    assert f"numbers stand in {columns}. When money out and in are separate columns, map them with " in after
    assert after.endswith("debit=N,credit=N in place of amount=N.")


@pytest.mark.parametrize(
    ("content", "account", "keys", "money", "after"),
    [
        # The balance goes up by what the column shows as negative.
        (
            "01/02/2026,A,5.00,995.00\n01/03/2026,B,7.00,988.00\n01/04/2026,C,-9.00,997.00\n",
            CHECKING,
            "",
            "amount=3",
            SIGNS,
        ),
        (
            "01/02/2026,A,5.00,995.00\n01/03/2026,B,7.00,988.00\n01/04/2026,C,-9.00,997.00\n",
            CHECKING,
            "sign=ledger",
            "amount=3,sign=ledger",
            "",
        ),
        (
            "01/02/2026,A,-5.00,995.00\n01/03/2026,B,-7.00,988.00\n01/04/2026,C,9.00,997.00\n",
            CHECKING,
            "sign=ledger",
            "amount=3,sign=ledger",
            "if money out shows as positive, leave sign=ledger out of --csv.",
        ),
        # A card's balance may be what is owed, so it does not say which sign a purchase has.
        (
            "01/02/2026,A,20.00,520.00\n01/03/2026,B,5.00,525.00\n01/04/2026,C,-300.00,225.00\n",
            CARD,
            "",
            "amount=3",
            SIGNS,
        ),
        # Two lines that fit with either column as the balance of the other.
        (
            "01/02/2026,A,-20.00,20.00\n01/03/2026,B,300.00,320.00\n",
            CHECKING,
            "",
            "amount=3",
            "Column 4 fits as the amount too, with column 3 as its balance: check that the preview shows the amounts.",
        ),
        # No account typed: a bank account's balance, with the swap for a card.
        (OVERDRAWN, None, "", "debit=3,credit=4", SWAP),
        # The pair says which way the money goes, and a typed sign=ledger would turn it around.
        (OVERDRAWN, CHECKING, "sign=ledger", "debit=3,credit=4", ""),
        # The amounts have no sign, and an overdrawn balance is not taken for them.
        (
            "01/02/2026,A,5.00,D,3.00\n01/03/2026,B,7.00,D,-4.00\n01/04/2026,C,9.00,C,5.00\n",
            CHECKING,
            "",
            "amount=3",
            "(D, C): if they say which way each amount went, add direction=4 to --csv.",
        ),
        (
            "01/02/2026,A,5.00,3.00\n01/03/2026,B,7.00,-4.00\n01/04/2026,C,9.00,5.00\n",
            CHECKING,
            "",
            "amount=N",
            "so amount=3 would book money out as money in: write the minus signs into the file first.",
        ),
    ],
    ids=[
        "reversed",
        "reversed-ledger",
        "bank-ledger",
        "card",
        "either-way",
        "no-account",
        "pair-ledger",
        "direction",
        "no-direction",
    ],
)
def test_the_line_says_what_to_check_when_the_sign_is_open(
    tmp_path: Path, content: str, account: str | None, keys: str, money: str, after: str
) -> None:
    spec, said = _advice(tmp_path, content, account, keys)

    mapped, _, key = money.partition(",sign=")
    assert spec == f"header=none,date=1,{mapped},narration=2" + (f",sign={key}" if key else "")
    assert said.endswith(after) and bool(said) == bool(after), said


def test_a_direction_letter_column_the_line_points_at_books_each_row_its_way(ledger: Path) -> None:
    """The import takes one-letter words for a direction only where a mapping says so."""
    (ledger.parent / "bank.csv").write_text("01/02/2026,A,5.00,D\n01/03/2026,B,7.00,C\n")

    _code, _payload, message = _import(ledger, "bank.csv", "--account", CHECKING)
    spec, after = _advised(message)
    assert "add direction=4 to --csv." in after
    code, payload, message = _import(ledger, "bank.csv", "--account", CHECKING, "--csv", f"{spec},direction=4")
    assert code == 0, message
    assert [row["amount"] for row in payload["data"]["rows"]] == ["-5.00 USD", "7.00 USD"]


def test_a_deposit_past_the_lines_read_still_has_its_column(tmp_path: Path) -> None:
    rows = "".join(f"2026-0{1 + day // 28}-{1 + day % 28:02d},CAFE,{day + 1}.25,\n" for day in range(60))

    spec, _after = _advice(tmp_path, f"{rows}2026-04-01,PAYROLL,,5000.00\n")

    assert spec == "header=none,date=1,debit=3,credit=4,narration=2"

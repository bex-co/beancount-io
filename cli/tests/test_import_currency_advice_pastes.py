"""The options a currency refusal prints are ones the next run accepts (w1/644).

`bea import n26.csv` on a USD ledger advised `--csv currency=EUR`, which was
refused as `--csv needs date=Column`; with the whole mapping typed, the blocked
row said to post USD, and `currency=USD` returned the first refusal. Each test
takes the options out of the printed message and runs them.
"""

from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

from tests.test_import_source_facts import ROOT, _bea

N26 = '"Booking Date","Partner Name","Payment Reference","Amount (EUR)"\n2026-01-22,Shop,,-5.00\n'
N26_MAPPING = "date=Booking Date,amount=Amount (EUR),payee=Partner Name,narration=Payment Reference"
CELL = "Date,Description,Amount\n2026-01-22,Shop,€-5.00\n"
CELL_MAPPING = "date=Date,amount=Amount,narration=Description"
USD = 'option "operating_currency" "USD"\n'
OPENS = "2026-01-01 open Assets:Bank\n2026-01-01 open Expenses:Uncategorized\n"
RUN = ["import", "bank.csv", "--account", "Assets:Bank"]
#: One shell word, quoted stretches included, then the options that follow it.
_WORD = r"(?:'[^']*'|[^\s'])+"


def _books(tmp_path: Path, csv: str, ledger: str = USD + OPENS, *, encoding: str = "utf-8") -> bytes:
    (tmp_path / "main.bean").write_text(ledger)
    (tmp_path / "bank.csv").write_text(csv, encoding=encoding)
    return (tmp_path / "main.bean").read_bytes()


def _refusal(result: subprocess.CompletedProcess[str]) -> str:
    assert result.returncode == 2, result.stdout
    return str(json.loads(result.stderr)["error"]["message"])


def _rows(result: subprocess.CompletedProcess[str]) -> list[tuple[str, str]]:
    assert result.returncode == 0, result.stderr
    return [(row["status"], row["amount"]) for row in json.loads(result.stdout)["data"]["rows"]]


def _reason(result: subprocess.CompletedProcess[str]) -> str:
    assert result.returncode == 0, result.stderr
    (row,) = json.loads(result.stdout)["data"]["rows"]
    assert row["status"] == "blocked"
    return str(row["reason"])


def _printed(message: str, *, last: bool = False, **fill: str) -> list[str]:
    """The options the message prints, its first run of them or its last, with placeholders filled in."""
    runs = re.findall(rf"(?<=with )--(?:csv|account) {_WORD}(?: --[a-z-]+ {_WORD})*", message)
    assert runs, message
    text = runs[-1 if last else 0].rstrip(".,")
    for placeholder, value in fill.items():
        assert placeholder in text, text
        text = text.replace(placeholder, value)
    return shlex.split(text)


def _with(run: list[str], options: list[str]) -> list[str]:
    """`run` with the printed options in place of the ones it typed: bea refuses two values for one."""
    kept = list(run)
    for flag in options[::2]:
        if flag in kept:
            del kept[kept.index(flag) : kept.index(flag) + 2]
    return [*kept, *options]


def _declare(tmp_path: Path) -> None:
    declared = _bea(tmp_path, "add", "commodity", "--date", "2026-01-01", "--currency", "EUR")
    assert declared.returncode == 0, declared.stderr


@pytest.mark.parametrize(("csv", "mapping"), [(N26, N26_MAPPING), (CELL, CELL_MAPPING)], ids=["header", "cell"])
@pytest.mark.parametrize("typed", [False, True], ids=["inferred", "typed"])
def test_the_printed_currency_setting_previews_euros(tmp_path: Path, csv: str, mapping: str, typed: bool) -> None:
    before = _books(tmp_path, csv)
    spec = ["--csv", mapping] if typed else []
    message = _refusal(_bea(tmp_path, *RUN, *spec))
    assert "(after bea add commodity --date YYYY-MM-DD --currency EUR)" in message
    assert (tmp_path / "main.bean").read_bytes() == before

    _declare(tmp_path)
    options = _printed(message)

    assert options == ["--csv", f"{mapping},currency=EUR"]
    assert _rows(_bea(tmp_path, *RUN, *options)) == [("new", "-5.00 EUR")]


@pytest.mark.parametrize("csv", [N26, CELL], ids=["header", "cell"])
def test_the_printed_line_works_for_a_remembered_mapping(tmp_path: Path, csv: str) -> None:
    """Memory's date format, rules and account come along: a pasted --csv replays none of them."""
    _books(tmp_path, csv.replace("€", "").replace("2026-01-22", "02|01|2026"))
    if csv is N26:
        # Learned while the ledger was in euros.
        (tmp_path / "main.bean").write_text(OPENS + 'option "operating_currency" "EUR"\n')
    (tmp_path / "my rules.toml").write_text('[[rule]]\nmatch = "Shop"\naccount = "Expenses:Food"\n')
    learned = _bea(tmp_path, *RUN, "--date-format", "%d|%m|%Y", "--rules", "my rules.toml")
    assert learned.returncode == 0, learned.stderr
    (tmp_path / "main.bean").write_text(USD + OPENS + "2026-01-01 open Expenses:Food\n")
    (tmp_path / "y.csv").write_text(csv.replace("2026-01-22", "02|01|2026"), encoding="utf-8")
    message = _refusal(_bea(tmp_path, "import", "y.csv"))
    _declare(tmp_path)

    options = _printed(message)
    followed = _bea(tmp_path, "import", "y.csv", *options)

    assert options[2:4] == ["--account", "Assets:Bank"]
    (row,) = json.loads(followed.stdout)["data"]["rows"]
    assert (row["status"], row["amount"], row["date"]) == ("new", "-5.00 EUR", "2026-01-02")
    assert row["accounts"] == ["Assets:Bank", "Expenses:Food"]


def test_the_account_remedy_works_for_a_remembered_mapping_no_header_names(tmp_path: Path) -> None:
    """`--account` alone recalls no mapping, and this header reads as none."""
    csv = "Wann,Was,Wieviel\n2026-01-22,Shop,-5.00\n"
    _books(tmp_path, csv, USD + OPENS.replace("Assets:Bank", "Assets:Bank USD") + "2026-01-01 open Assets:Euro EUR\n")
    learned = _bea(tmp_path, *RUN, "--csv", "date=Wann,amount=Wieviel,narration=Was")
    assert learned.returncode == 0, learned.stderr
    (tmp_path / "bank.csv").write_text(csv.replace("-5.00", "€-5.00"), encoding="utf-8")

    message = _refusal(_bea(tmp_path, "import", "bank.csv"))
    options = _printed(message, ACCOUNT="Assets:Euro")

    assert _rows(_bea(tmp_path, "import", "bank.csv", *options)) == [("new", "-5.00 EUR")]


def test_no_step_on_a_default_ledger_leads_back_to_another_refusal(tmp_path: Path) -> None:
    made = subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", "init", "books", "--currency", "USD", "--date", "2026-01-01"],
        env={**os.environ, "BEA_CONFIG_DIR": str(tmp_path / "config"), "PYTHONPATH": str(ROOT / "src")},
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )
    assert made.returncode == 0, made.stderr
    (tmp_path / "n26.csv").write_text(N26)
    ledger = "books/main.bean"
    run = ["import", "n26.csv", "--account", "Assets:Checking"]

    first = _refusal(_bea(tmp_path, *run, ledger=ledger))
    typed = _refusal(_bea(tmp_path, *run, "--csv", f"{N26_MAPPING},currency=USD", ledger=ledger))
    for message in (first, typed):
        assert "Assets:Checking is open for USD only. Import the file into an account open for EUR" in message

    # The other remedy: EUR in the account's `open`, then the printed --csv.
    main = tmp_path / ledger
    text = main.read_text()
    widened, count = re.subn(r"(open Assets:Checking\s+)USD", r"\1USD,EUR", text)
    assert count == 1, text
    main.write_text(widened)
    for message in (first, typed):
        assert _rows(_bea(tmp_path, *_with(run, _printed(message, last=True)), ledger=ledger)) == [("new", "-5.00 EUR")]
    main.write_text(text)

    declared = _bea(tmp_path, "add", "commodity", "--date", "2026-01-01", "--currency", "EUR", ledger=ledger)
    assert declared.returncode == 0, declared.stderr
    named = [*run, "--csv", f"{N26_MAPPING},currency=EUR"]
    blocked = _reason(_bea(tmp_path, *named, ledger=ledger))
    assert blocked == (
        "Cannot post EUR to 'Assets:Checking' (open for USD only). The export's Amount (EUR) column names EUR for "
        "this row; import EUR rows into an account open for EUR with --account ACCOUNT, or add EUR to its open "
        "directive."
    )

    opened = _bea(
        tmp_path, "add", "open", "--account", "Assets:N26", "--currency", "EUR", "--date", "2026-01-01", ledger=ledger
    )
    assert opened.returncode == 0, opened.stderr
    for earlier, message in ((run, first), (run, typed), (named, blocked)):
        followed = _bea(tmp_path, *_with(earlier, _printed(message, ACCOUNT="Assets:N26")), ledger=ledger)
        assert _rows(followed) == [("new", "-5.00 EUR")]


@pytest.mark.parametrize("ledger", [OPENS, OPENS + "2026-01-01 commodity EUR\n"], ids=["no-commodity", "no-operating"])
def test_the_line_for_a_ledger_with_no_operating_currency_runs_once_filled_in(tmp_path: Path, ledger: str) -> None:
    _books(tmp_path, CELL, ledger)
    message = _refusal(_bea(tmp_path, *RUN))
    if "commodity" not in ledger:
        _declare(tmp_path)

    assert _rows(_bea(tmp_path, *_with(RUN, _printed(message, CODE="EUR")))) == [("new", "-5.00 EUR")]


def test_the_line_keeps_how_the_file_is_read(tmp_path: Path) -> None:
    """A quoted header, the preamble, the code page, the separator, the decimals and the sign."""
    csv = 'Konto 1\nTag;"Betrag, ""netto""";Text\n2026-01-22;1,500 €;Bäcker\n'
    _books(tmp_path, csv, encoding="cp1252")
    mapping = (
        'date=Tag,amount="Betrag, ""netto""",narration=Text,skip=1,encoding=cp1252,delimiter=;,decimal=comma,'
        "sign=ledger"
    )
    message = _refusal(_bea(tmp_path, *RUN, "--csv", mapping))
    _declare(tmp_path)

    followed = _bea(tmp_path, *_with(RUN, _printed(message)))

    assert _rows(followed) == [("new", "-1.500 EUR")]
    assert json.loads(followed.stdout)["data"]["rows"][0]["narration"] == "Bäcker"


def test_the_line_keeps_positions_for_a_file_with_no_header_row(tmp_path: Path) -> None:
    _books(tmp_path, "2026-01-22,Shop,€-5.00\n")
    message = _refusal(_bea(tmp_path, *RUN, "--csv", "header=none,date=1,amount=3,narration=2"))
    _declare(tmp_path)

    assert _rows(_bea(tmp_path, *_with(RUN, _printed(message)))) == [("new", "-5.00 EUR")]


def test_a_forced_comma_that_detection_would_not_choose_is_kept(tmp_path: Path) -> None:
    _books(tmp_path, "Date,Amount;x;y,Text\n2026-01-22,€-5.00,a;b;c\n2026-01-23,€-6.00,a;b;c\n")
    message = _refusal(_bea(tmp_path, *RUN, "--delimiter", ",", "--csv", "date=Date,amount=Amount;x;y,narration=Text"))
    _declare(tmp_path)

    assert _rows(_bea(tmp_path, *_with(RUN, _printed(message)))) == [("new", "-5.00 EUR"), ("new", "-6.00 EUR")]


def test_a_symbol_several_currencies_share_offers_no_code_and_an_account_that_works(tmp_path: Path) -> None:
    _books(tmp_path, CELL.replace("€", "£"), USD + OPENS + "2026-01-01 open Assets:Pound GIP\n")
    message = _refusal(_bea(tmp_path, *RUN, "--csv", f"{CELL_MAPPING},currency=USD"))

    assert "currency=GBP" not in message and f"--csv {CELL_MAPPING},currency=COLUMN" in message
    assert _rows(_bea(tmp_path, *_with(RUN, _printed(message, ACCOUNT="Assets:Pound")))) == [("new", "-5.00 GIP")]


@pytest.mark.parametrize(
    ("symbol", "opened", "code"), [("£", "USD,GBP", "GBP"), ("£", "GBP,USD", "GBP"), ("₩", "USD,KRW", "KRW")]
)
def test_a_shared_symbol_is_told_the_one_code_its_account_allows(
    tmp_path: Path, symbol: str, opened: str, code: str
) -> None:
    """The advice was an account open for GBP, which the account in use already is (w1/645)."""
    ledger = USD + OPENS.replace("Assets:Bank", f"Assets:Bank {opened}")
    _books(tmp_path, CELL.replace("€-5.00", f"-{symbol}5.00"), ledger)
    message = _refusal(_bea(tmp_path, *RUN))
    options = _printed(message)

    assert options == ["--csv", f"{CELL_MAPPING},currency={code}"]
    assert "account open for" not in message
    assert _rows(_bea(tmp_path, *_with(RUN, options))) == [("new", f"-5.00 {code}")]

    # The other remedy, once the export has a currency column to map.
    (tmp_path / "bank.csv").write_text(f"Date,Description,Amount,Cur\n2026-01-22,Shop,-{symbol}5.00,{code}\n")
    mapped = _printed(message, last=True, COLUMN="Cur")
    assert _rows(_bea(tmp_path, *_with(RUN, mapped))) == [("new", f"-5.00 {code}")]


@pytest.mark.parametrize("opened", ["", "USD", "GBP,GIP"], ids=["any", "none-allowed", "two-allowed"])
def test_a_shared_symbol_is_offered_no_code_the_account_does_not_settle(tmp_path: Path, opened: str) -> None:
    ledger = USD + OPENS.replace("Assets:Bank", f"Assets:Bank {opened}") + "2026-01-01 open Assets:Pound GBP\n"
    _books(tmp_path, CELL.replace("€", "£"), ledger)
    message = _refusal(_bea(tmp_path, *RUN))

    assert re.findall(r"currency=(\w+)", message) == ["COLUMN"]
    assert _rows(_bea(tmp_path, *_with(RUN, _printed(message, ACCOUNT="Assets:Pound")))) == [("new", "-5.00 GBP")]


def test_a_shared_symbol_on_a_remembered_mapping_keeps_the_remembered_flags(tmp_path: Path) -> None:
    """Both remedies: a pasted --csv replays neither the account nor the date format (w1/645)."""
    csv = "Date,Description,Amount,Cur\n02|01|2026,Shop,-5.00,\n"
    _books(tmp_path, csv, USD + OPENS.replace("Assets:Bank", "Assets:Bank USD,GBP"))
    learned = _bea(tmp_path, *RUN, "--csv", CELL_MAPPING, "--date-format", "%d|%m|%Y")
    assert learned.returncode == 0, learned.stderr
    (tmp_path / "bank.csv").write_text(csv.replace("-5.00", "-£5.00"), encoding="utf-8")
    message = _refusal(_bea(tmp_path, "import", "bank.csv"))

    assert _rows(_bea(tmp_path, "import", "bank.csv", *_printed(message))) == [("new", "-5.00 GBP")]

    (tmp_path / "bank.csv").write_text(csv.replace("-5.00,", "-£5.00,GBP"), encoding="utf-8")
    mapped = _printed(message, last=True, COLUMN="Cur")
    assert _rows(_bea(tmp_path, "import", "bank.csv", *mapped)) == [("new", "-5.00 GBP")]


def test_a_constant_the_file_does_not_back_up_is_told_the_currency_to_post(tmp_path: Path) -> None:
    ledger = USD + OPENS.replace("Assets:Bank", "Assets:Bank USD") + "2026-01-01 commodity EUR\n"
    _books(tmp_path, CELL.replace("€", ""), ledger)
    reason = _reason(_bea(tmp_path, *RUN, "--csv", f"{CELL_MAPPING},currency=EUR"))

    assert "Post USD instead" in reason
    assert _rows(_bea(tmp_path, *_with(RUN, _printed(reason)))) == [("new", "-5.00 USD")]


@pytest.mark.parametrize("cell", ["", "USD"])
def test_a_currency_column_is_never_replaced_by_a_constant(tmp_path: Path, cell: str) -> None:
    """`currency=EUR` in its place would relabel the rows that column names (w1/280)."""
    csv = f"Date,Description,Amount,Currency\n2026-01-21,Tea,-1.00,USD\n2026-01-22,Shop,€-5.00,{cell}\n"
    _books(tmp_path, csv)
    message = _refusal(_bea(tmp_path, *RUN))

    assert "--csv" not in message and "Write EUR in the row's 'Currency' cell of the export." in message

    (tmp_path / "bank.csv").write_text(csv.replace(f"€-5.00,{cell}", "€-5.00,EUR"), encoding="utf-8")
    assert _rows(_bea(tmp_path, *RUN)) == [("new", "-1.00 USD"), ("new", "-5.00 EUR")]


def test_a_blank_currency_column_takes_the_constant(tmp_path: Path) -> None:
    _books(tmp_path, "Date,Description,Amount,Currency\n2026-01-22,Shop,€-5.00,\n")
    message = _refusal(_bea(tmp_path, *RUN))
    _declare(tmp_path)

    assert _rows(_bea(tmp_path, *_with(RUN, _printed(message)))) == [("new", "-5.00 EUR")]


def test_a_csv_that_holds_only_the_currency_is_still_refused(tmp_path: Path) -> None:
    _books(tmp_path, N26, USD + OPENS + "2026-01-01 commodity EUR\n")

    assert _refusal(_bea(tmp_path, *RUN, "--csv", "currency=EUR")) == "--csv needs date=Column; got 'currency=EUR'."

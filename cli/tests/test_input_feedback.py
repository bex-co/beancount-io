"""Untrusted text, option diagnostics, and formatting as an automation gate."""

import csv
import datetime
import json
import shlex
from decimal import Decimal
from pathlib import Path

import pytest
from beancount import loader
from beancount.core.data import Open, Transaction
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()
CONFIG = Path(__file__).resolve().parents[1] / "docs/examples/csv_importers.py"
PAYLOAD = 'innocent"\r\n2026-01-01 open Assets:Evil USD ;"\rtail\nend'
NORMALIZED = 'innocent" 2026-01-01 open Assets:Evil USD ;" tail end'


@pytest.fixture
def book(tmp_path: Path) -> Path:
    file = tmp_path / "main.bean"
    file.write_text(
        'option "operating_currency" "USD"\n2020-01-01 open Assets:Checking USD\n2020-01-01 open Expenses:Food USD\n'
    )
    return file


def invoke(book: Path, *args: str):
    return runner.invoke(app, ["--json", "-f", str(book), *args])


@pytest.mark.parametrize("bulk", [False, True])
def test_add_flattens_untrusted_strings_without_changing_escaping(book: Path, bulk: bool) -> None:
    if bulk:
        source = book.parent / "entries.json"
        source.write_text(
            json.dumps(
                [
                    {
                        "date": "2026-01-02",
                        "payee": PAYLOAD,
                        "narration": PAYLOAD,
                        "meta": {"note": PAYLOAD},
                        "postings": [
                            {"account": "Assets:Checking", "amount": "-1 USD", "meta": {"receipt": PAYLOAD}},
                            {"account": "Expenses:Food"},
                        ],
                    }
                ]
            )
        )
        result = invoke(book, "add", "transactions", "--from", str(source))
    else:
        result = invoke(
            book,
            "add",
            "transaction",
            "--date",
            "2026-01-02",
            "--payee",
            PAYLOAD,
            "-n",
            PAYLOAD,
            "--meta",
            f"note:{PAYLOAD}",
            "-p",
            "Assets:Checking -1 USD",
            "-p",
            "Expenses:Food",
        )
    assert result.exit_code == 0, result.output
    entries, errors, _ = loader.load_file(book)
    assert not errors
    transaction = next(e for e in entries if isinstance(e, Transaction))
    assert transaction.payee == transaction.narration == transaction.meta["note"] == NORMALIZED
    if bulk:
        assert transaction.postings[0].meta["receipt"] == NORMALIZED
    assert not any(e.account == "Assets:Evil" for e in entries if isinstance(e, Open))
    assert not any(line.startswith("2026-01-01 open Assets:Evil") for line in book.read_text().splitlines())
    assert b"\r" not in book.read_bytes()
    listed = runner.invoke(app, ["-f", str(book), "list", "transaction"])
    assert listed.exit_code == 0, listed.output
    assert len(listed.stdout.splitlines()) == 3


def test_csv_newlines_are_flattened_in_preview_and_stored_ids_remain_idempotent(book: Path) -> None:
    source = book.parent / "bank.csv"
    with source.open("w", newline="") as stream:
        csv.writer(stream).writerows(
            [
                ["Date", "Payee", "Narration", "Amount", "Currency", "Category", "BankID"],
                ["2026-01-02", PAYLOAD, PAYLOAD, "-1", "USD", "Expenses:Food", "bank\r\n001"],
            ]
        )
    args = ("import", str(source), "--config", str(CONFIG))
    before = book.read_bytes()
    preview = invoke(book, *args)
    assert preview.exit_code == 0, preview.output
    row = json.loads(preview.stdout)["data"]["rows"][0]
    assert row["payee"] == row["narration"] == NORMALIZED
    assert book.read_bytes() == before
    applied = invoke(book, *args, "--apply")
    assert applied.exit_code == 0, applied.output
    entries, errors, _ = loader.load_file(book)
    assert not errors
    transaction = next(e for e in entries if isinstance(e, Transaction))
    assert transaction.payee == transaction.narration == NORMALIZED
    assert transaction.meta["bank_id"] == "bank 001"
    before = book.read_bytes()
    repeated = invoke(book, *args, "--apply")
    assert repeated.exit_code == 0, repeated.output
    assert json.loads(repeated.stdout)["data"]["written"] == 0
    # Re-download with a different byte representation still matches the bank ID.
    source.write_bytes(source.read_bytes().replace(b"\r\n", b"\n"))
    repeated = invoke(book, *args, "--apply")
    assert repeated.exit_code == 0, repeated.output
    assert json.loads(repeated.stdout)["data"]["written"] == 0
    assert book.read_bytes() == before


def test_existing_multiline_text_stays_in_one_table_row(book: Path) -> None:
    with book.open("a") as stream:
        stream.write('2026-01-02 * "Cafe\nDiner" "Coffee\r\nCake"\n  Assets:Checking -1 USD\n  Expenses:Food 1 USD\n')
    before = book.read_bytes()
    result = runner.invoke(app, ["-f", str(book), "list", "transaction"])
    assert result.exit_code == 0, result.output
    assert "Cafe Diner" in result.stdout and "Coffee Cake" in result.stdout
    assert len(result.stdout.splitlines()) == 3
    assert book.read_bytes() == before


def test_bare_metadata_and_explicit_strings_keep_their_types(book: Path) -> None:
    values = [
        "note:hello",
        "receipt:IMG_1234.jpg",
        'memo:Joe "The Chef" Diner',
        r"path:C:\receipts\1.pdf",
        'literal:"1e3"',
        'empty:""',
        "reviewed:TRUE",
        "rate:1.125",
        "received:2026-01-01",
        "fee:0.25 USD",
    ]
    args = ["add", "transaction", "--date", "2026-01-02", "-p", "Assets:Checking -1 USD", "-p", "Expenses:Food"]
    for value in values:
        args += ["--meta", value]
    result = invoke(book, *args)
    assert result.exit_code == 0, result.output
    entries, errors, _ = loader.load_file(book)
    assert not errors
    meta = next(e for e in entries if isinstance(e, Transaction)).meta
    assert meta["note"] == "hello" and meta["receipt"] == "IMG_1234.jpg"
    assert meta["memo"] == 'Joe "The Chef" Diner' and meta["path"] == r"C:\receipts\1.pdf"
    assert meta["literal"] == "1e3" and meta["empty"] == ""
    assert meta["reviewed"] is True and meta["rate"] == Decimal("1.125")
    assert meta["received"] == datetime.date(2026, 1, 1) and meta["fee"].number == Decimal("0.25")


@pytest.mark.parametrize(
    "args, hint",
    [
        (
            ["add", "transaction", "-p", "Assets:Checking -1 USD", "-p", "Expenses:Food", "--meta", 'note:"unfinished'],
            "--meta",
        ),
        (["add", "transaction", "-p", "Assets:Checking -1e3 USD", "-p", "Expenses:Food"], "decimal notation"),
        (["add", "transaction", "-p", "Assets:Checking -1E+3 USD", "-p", "Expenses:Food"], "decimal notation"),
        (["add", "transaction", "-p", "Assets:Checking 1 USD {bad}", "-p", "Expenses:Food"], "--posting"),
        (
            ["add", "balance", "--date", "2026-01-02", "-a", "Assets:Checking", "--amount", "1e3 USD"],
            "decimal notation",
        ),
        (["add", "price", "--date", "2026-01-02", "-c", "EUR", "--amount", "1e3 USD"], "decimal notation"),
        (["add", "open", "--date", "2026-01-02", "-a", "assets:lower"], "Account names"),
        (["add", "transaction", "-p", "assets:lower -1 USD", "-p", "Expenses:Food"], "Account names"),
    ],
)
def test_invalid_options_are_actionable_and_never_expose_parse_buffers(book: Path, args: list[str], hint: str) -> None:
    before = book.read_bytes()
    result = invoke(book, *args)
    assert result.exit_code == 2, result.output
    assert hint in result.stderr
    assert "<string>" not in result.stderr and str(book) not in result.stderr
    assert result.stdout == "" and book.read_bytes() == before


def test_account_validation_accepts_configured_roots_unicode_digits_and_plugins(book: Path) -> None:
    book.write_text('option "name_assets" "Actif"\nplugin "beancount.plugins.auto_accounts"\n')
    opened = invoke(book, "add", "open", "--date", "2020-01-01", "-a", "Actif:Épargne:401k-1E3", "-c", "USD")
    assert opened.exit_code == 0, opened.output
    result = invoke(
        book,
        "add",
        "transaction",
        "-p",
        "Actif:Épargne:401k-1E3 -42 USD",
        "-p",
        "Expenses:Food (84/2) USD",
        "--meta",
        'label:"1e3"',
    )
    assert result.exit_code == 0, result.output
    entries, errors, _ = loader.load_file(book)
    assert not errors and any(e.account == "Expenses:Food" for e in entries if isinstance(e, Open))


def test_format_check_gates_ci_and_dry_run_remains_a_preview(book: Path) -> None:
    with book.open("a") as stream:
        stream.write('2026-01-02 * "Food"\n Assets:Checking -1 USD\n Expenses:Food 1 USD\n')
    before = book.read_bytes()
    dry_run = invoke(book, "format", str(book), "--dry-run")
    assert dry_run.exit_code == 0, dry_run.output
    assert json.loads(dry_run.stdout)["data"]["formatted"] == [str(book)]
    check = invoke(book, "format", str(book), "--check")
    assert check.exit_code == 1, check.output
    assert check.stdout == ""
    error = json.loads(check.stderr)["error"]
    assert error["result"]["formatted"] == [str(book)] and error["result"]["check"] is True
    assert book.read_bytes() == before
    assert invoke(book, "format", str(book), "--in-place").exit_code == 0
    assert invoke(book, "format", str(book), "--check").exit_code == 0


def test_format_check_detects_misalignment_and_in_place_fixes_it(book: Path) -> None:
    misaligned = book.parent / "misaligned.beancount"
    misaligned.write_text('2026-01-01 * "Food"\n Assets:Checking -1 USD\n Expenses:Food 1 USD\n')
    before = misaligned.read_bytes()
    check = invoke(book, "format", str(misaligned), "--check")
    assert check.exit_code == 1, check.output
    assert misaligned.read_bytes() == before
    error = json.loads(check.stderr)["error"]
    assert error["result"]["formatted"] == [str(misaligned)] and error["result"]["check"] is True
    dry_run = invoke(book, "format", str(misaligned), "--dry-run")
    assert dry_run.exit_code == 0, dry_run.output
    assert json.loads(dry_run.stdout)["data"]["formatted"] == [str(misaligned)]
    assert invoke(book, "format", str(misaligned), "--in-place").exit_code == 0
    assert misaligned.read_bytes() != before
    assert invoke(book, "format", str(misaligned), "--check").exit_code == 0
    # The parser rejects a lowercase account outright, so --check fails it
    # instead of echoing it back as "already formatted".
    bad_account = book.parent / "bad-account.beancount"
    bad_account.write_text("2026-01-01 open assets:lower USD\n")
    before_bad = bad_account.read_bytes()
    bad_check = invoke(book, "format", str(bad_account), "--check")
    assert bad_check.exit_code == 1, bad_check.output
    failed = json.loads(bad_check.stderr)["error"]["result"]["failed"]
    assert [entry["file"] for entry in failed] == [str(bad_account)]
    bad_place = invoke(book, "format", str(bad_account), "--in-place")
    assert bad_place.exit_code == 1, bad_place.output
    assert bad_account.read_bytes() == before_bad


def _remedy(message: str) -> list[str]:
    """The argv of the command a failing `format --check` tells the reader to run."""
    assert " Run " in message and message.endswith(" to apply."), message
    argv = shlex.split(message.split(" Run ", 1)[1].removesuffix(" to apply."))
    assert argv[:2] == ["bea", "format"], argv
    return argv[1:]


UNALIGNED = '2026-01-02 * "Food"\n  Assets:Checking -1.00 USD\n  Expenses:Food 1.00 USD\n'


@pytest.mark.parametrize(
    ("alignment", "nested"),
    [
        (["-w", "40"], False),
        (["--num-width", "12"], False),
        (["-c", "60"], False),
        (["-w", "40", "-W", "12", "-c", "70"], False),
        (["-c", "60"], True),
    ],
)
def test_format_check_remedy_run_verbatim_clears_the_same_gate(
    tmp_path: Path, alignment: list[str], nested: bool
) -> None:
    books = tmp_path / "my books"
    (books / "a").mkdir(parents=True)
    files = [books / "a" / "x.bean", books / "b.bean"] if nested else [books / "main.bean"]
    for file in files:
        file.write_text(UNALIGNED)
    target = str(books if nested else files[0])
    assert runner.invoke(app, ["format", "-i", target]).exit_code == 0
    # The options really change the layout: the default-formatted files fail the gate.
    gate = ["--json", "format", target, "--check", *alignment]
    failed = runner.invoke(app, gate)
    assert failed.exit_code == 1, failed.output
    remedy = _remedy(json.loads(failed.stderr)["error"]["message"])

    applied = runner.invoke(app, remedy)
    assert applied.exit_code == 0, applied.output
    passed = runner.invoke(app, gate)
    assert passed.exit_code == 0, passed.output
    assert json.loads(passed.stdout)["data"]["formatted"] == []


@pytest.mark.parametrize("flag", ["-w", "--prefix-width", "-W", "--num-width", "-c", "--currency-column"])
@pytest.mark.parametrize("mode", [[], ["--check"], ["--in-place"]])
def test_format_rejects_negative_alignment_as_usage_error(book: Path, flag: str, mode: list[str]) -> None:
    before = book.read_bytes()
    result = runner.invoke(app, ["format", str(book), *mode, flag, "-5"])
    assert result.exit_code == 2, result.output
    assert "must be nonnegative" in result.stderr and "Traceback" not in result.output
    assert book.read_bytes() == before
    machine = runner.invoke(app, ["--json", "format", str(book), "--check", flag, "-5"])
    error = json.loads(machine.stderr)["error"]
    assert machine.exit_code == 2 and error["category"] == "usage"
    assert "must be nonnegative" in error["message"]
    assert runner.invoke(app, ["format", str(book), flag, "0"]).exit_code == 0


def test_formatting_split_files_does_not_require_root_options_or_account_opens(book: Path) -> None:
    book.write_text('option "operating_currency" "USD"\ninclude "year.bean"\n')
    year = book.parent / "year.bean"
    year.write_text('2026-01-02 * "Food"\n Assets:Checking -1 USD\n Expenses:Food 1 USD\n')
    result = invoke(book, "format", str(book.parent), "--in-place")
    assert result.exit_code == 0, result.output
    assert invoke(book, "format", str(book.parent), "--check").exit_code == 0


@pytest.mark.parametrize(
    ("command", "flag"),
    [
        (("list", "transaction"), "--search"),
        (("list", "transaction"), "--account"),
        (("list", "transaction"), "--tag"),
        (("list", "transaction"), "--link"),
        (("list", "transaction"), "--flag"),
        (("list", "balance"), "--account"),
        (("list", "price"), "--currency"),
        (("list", "event"), "--type"),
        (("report", "trial-balance"), "--account"),
        (("report", "trial-balance"), "--time"),
        (("report", "trial-balance"), "--conversion"),
        (("balance",), "--conversion"),
        (("balance",), "--time"),
    ],
)
@pytest.mark.parametrize("blank", ["", "   "])
def test_blank_filter_value_is_usage_error(book: Path, command: tuple[str, ...], flag: str, blank: str) -> None:
    result = invoke(book, *command, flag, blank)

    assert result.exit_code == 2, result.output
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "usage"
    assert flag in error["message"]
    human = runner.invoke(app, ["-f", str(book), *command, flag, blank])
    assert human.exit_code == 2, human.output
    assert flag in human.stderr


def test_blank_balance_account_is_usage_error(book: Path) -> None:
    result = invoke(book, "balance", "")

    assert result.exit_code == 2, result.output
    assert "ACCOUNT argument 1 is empty" in json.loads(result.stderr)["error"]["message"]


def test_blank_filter_in_combination_refuses_without_querying(book: Path) -> None:
    with book.open("a") as stream:
        stream.write('2026-01-01 * "Lunch"\n  Expenses:Food 10.00 USD\n  Assets:Checking\n')
    result = invoke(book, "list", "transaction", "--search", "Lunch", "--tag", "")

    assert result.exit_code == 2, result.output
    assert "--tag" in json.loads(result.stderr)["error"]["message"]


def test_single_character_filters_still_work(book: Path) -> None:
    with book.open("a") as stream:
        stream.write('2026-01-01 * "Lunch"\n  Expenses:Food 10.00 USD\n  Assets:Checking\n')

    result = invoke(book, "list", "transaction", "--search", "u")
    assert result.exit_code == 0, result.output
    assert len(json.loads(result.stdout)["data"]) == 1

    assert invoke(book, "balance", "E").exit_code == 0


def test_non_utf8_json_input_reports_path_offset_and_encoding(book: Path, tmp_path: Path) -> None:
    bad = tmp_path / "rows.json"
    # Not `ff fe`: a UTF-16 byte-order mark is named instead of an offset (w1/420).
    bad.write_bytes(b"\xff[]")

    result = invoke(book, "add", "transactions", "--from", str(bad))

    assert result.exit_code == 2, result.output
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "usage"
    for expected in (str(bad), "byte 0", "UTF-8", "Re-save"):
        assert expected in error["message"], error["message"]
    human = runner.invoke(app, ["-f", str(book), "add", "transactions", "--from", str(bad)])
    assert human.exit_code == 2, human.output
    assert str(bad) in human.stderr


def test_non_utf8_bean_in_format_tree_reports_offset(tmp_path: Path) -> None:
    tree = tmp_path / "tree"
    tree.mkdir()
    bad = tree / "bin.bean"
    raw = b"2020-01-01 open Assets:Cash USD\n\xff"
    bad.write_bytes(raw)

    result = runner.invoke(app, ["--json", "format", str(tree), "--check"])

    assert result.exit_code == 1, result.output
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "validation"
    for expected in (str(bad), f"byte {raw.index(0xFF)}", "UTF-8", "Re-save"):
        assert expected in error["message"], error["message"]


def test_add_to_non_utf8_ledger_reports_and_writes_nothing(book: Path) -> None:
    raw = book.read_bytes() + "; café\n".encode("latin-1")
    book.write_bytes(raw)
    offset = raw.index(b"\xe9")

    result = invoke(
        book,
        "add",
        "transaction",
        "--date",
        "2026-03-01",
        "--narration",
        "Tea",
        "-p",
        "Expenses:Food 2 USD",
        "-p",
        "Assets:Checking",
    )

    assert result.exit_code == 1, result.output
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "validation"
    for expected in (str(book), f"byte {offset}", "UTF-8", "Re-save"):
        assert expected in error["message"], error["message"]
    assert book.read_bytes() == raw


TAGGED = '2026-01-02 * "tagged" #trip ^ref\n  Expenses:Food 1.00 USD\n  Assets:Checking\n'


@pytest.mark.parametrize(
    ("flag", "filters"),
    [
        ("--tag", ["--tag", "#"]),
        ("--tag", ["--tag", "trip", "--tag", "#"]),
        ("--tag", ["--tag", "##"]),
        ("--tag", ["--tag", "# "]),
        ("--link", ["--link", "^"]),
        ("--link", ["--link", "ref", "--link", "^"]),
    ],
    ids=["tag", "tag-combined", "tag-doubled", "tag-space", "link", "link-combined"],
)
@pytest.mark.parametrize("json_mode", [True, False], ids=["json", "human"])
def test_sigil_only_tag_or_link_filter_is_usage_error(
    book: Path, flag: str, filters: list[str], json_mode: bool
) -> None:
    """w5/064: `"#${TAG}"` with TAG unset passed the blank check and matched nothing, at exit 0."""
    with book.open("a") as stream:
        stream.write(TAGGED)
    before = book.read_bytes()
    argv = ["-f", str(book), "list", "transaction", *filters]

    result = runner.invoke(app, ["--json", *argv] if json_mode else argv)

    assert result.exit_code == 2, result.output
    assert result.stdout == ""
    message = json.loads(result.stderr)["error"]["message"] if json_mode else result.stderr
    assert f"{flag} needs a non-empty value" in message
    assert book.read_bytes() == before


@pytest.mark.parametrize(
    "filters",
    [
        ["--tag", "trip"],
        ["--tag", "#trip"],
        ["--link", "ref"],
        ["--link", "^ref"],
        ["--tag", "#trip", "--link", "^ref"],
    ],
)
def test_named_tag_and_link_filters_still_match_with_or_without_sigils(book: Path, filters: list[str]) -> None:
    with book.open("a") as stream:
        stream.write(TAGGED)

    result = invoke(book, "list", "transaction", *filters)

    assert result.exit_code == 0, result.output
    assert [row["narration"] for row in json.loads(result.stdout)["data"]] == ["tagged"]

"""An OFX row's DTUSER purchase date counts when matching possible duplicates (w1/545, w1/548).

A card's QFX row is booked on its DTPOSTED day, often days after the
purchase its DTUSER states. The same purchase, already in the ledger on the
purchase day from the card's CSV export or a receipt, was never its possible
duplicate, so `--apply` booked it a second time with exit 0 (w1/545). The
other order did the same: the QFX entry kept no DTUSER, so the card's CSV
imported afterwards found nothing on the purchase day (w1/548). The row keeps
its DTPOSTED date and records DTUSER as `dtuser` metadata. Every case drives
`bea import` through a beangulp-enabled engine. Synthetic card, merchant and
amounts.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

LEDGER = """\
option "operating_currency" "USD"
2025-01-01 open Liabilities:Card USD
2025-01-01 open Expenses:Uncategorized USD
"""

CARD_CSV = "Trans. Date,Post Date,Description,Amount\n01/31/2025,02/03/2025,SHELL OIL,-40.00\n"
CSV_MAPPING = "date=Trans. Date,amount=Amount,narration=Description"

_QFX = """\
OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20250210<LANGUAGE>ENG</SONRS></SIGNONMSGSRSV1>
<CREDITCARDMSGSRSV1>
<CCSTMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>
<CCSTMTRS>
<CURDEF>USD
<CCACCTFROM><ACCTID>4111111111111111</CCACCTFROM>
<BANKTRANLIST><DTSTART>20250101<DTEND>20250210
{rows}
</BANKTRANLIST>
<LEDGERBAL><BALAMT>-40.00<DTASOF>20250210</LEDGERBAL>
</CCSTMTRS></CCSTMTTRNRS>
</CREDITCARDMSGSRSV1>
</OFX>
"""

PURCHASE_DAY_REASON = (
    "Date, narration and source amount match the entry dated 2025-01-31, this row's purchase date "
    "(DTUSER; it posted 2025-02-03); only one of them carries a bank ID."
)
ENTRY_PURCHASE_DAY_REASON = (
    "Date, narration and source amount match the entry dated 2025-02-03, whose purchase date "
    "(DTUSER) is this row's 2025-01-31; only one of them carries a bank ID."
)
QFX_ENTRY = (
    '2025-02-03 ! "SHELL OIL"\n  fitid: "CC-1"\n  dtuser: 2025-01-31\n  import-id: "ofx:CC-1"\n  Liabilities:Card'
)


def _row(posted: str, user: str | None = None, *, fitid: str = "CC-1") -> str:
    dtuser = f"<DTUSER>{user}" if user is not None else ""
    return f"<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>{posted}{dtuser}<TRNAMT>-40.00<FITID>{fitid}<NAME>SHELL OIL</STMTTRN>"


def _qfx(path: Path, *rows: str) -> Path:
    path.write_text(_QFX.format(rows="\n".join(rows)))
    return path


@pytest.fixture
def books(tmp_path: Path, bea_config_dir: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    return ledger


def _bea(ledger: Path, *args: str, json_output: bool = False) -> Any:
    return runner.invoke(app, [*(["--json"] if json_output else []), "--no-input", "--file", str(ledger), *args])


def _import(ledger: Path, source: Path, *args: str, json_output: bool = False) -> Any:
    return _bea(ledger, "import", str(source), "--account", "Liabilities:Card", *args, json_output=json_output)


def _card_csv(ledger: Path) -> Path:
    csv = ledger.parent / "card.csv"
    csv.write_text(CARD_CSV)
    return csv


def _book_from_csv(ledger: Path) -> None:
    result = _import(ledger, _card_csv(ledger), "--csv", CSV_MAPPING, "--apply")
    assert result.exit_code == 0, result.output
    assert '2025-01-31 ! "SHELL OIL"' in ledger.read_text()


def _book_from_receipt(ledger: Path) -> None:
    result = _bea(
        ledger,
        "add",
        "transaction",
        "SHELL OIL",
        "--date",
        "2025-01-31",
        "-p",
        "Expenses:Uncategorized 40.00 USD",
        "-p",
        "Liabilities:Card",
    )
    assert result.exit_code == 0, result.output
    assert '2025-01-31 * "SHELL OIL"' in ledger.read_text()


@pytest.mark.parametrize("book", [_book_from_csv, _book_from_receipt], ids=["card-csv", "receipt"])
@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_a_purchase_already_booked_on_its_dtuser_day_is_a_possible_duplicate(
    books: Path, book: Any, json_output: bool
) -> None:
    book(books)
    qfx = _qfx(books.parent / "card.qfx", _row("20250203", "20250131"))

    preview = _import(books, qfx, json_output=json_output)

    assert preview.exit_code == 0, preview.output
    if json_output:
        data = json.loads(preview.stdout)["data"]
        assert (data["ready"], data["duplicates"], data["possible_duplicates"]) == (0, 0, 1)
        (row,) = data["rows"]
        assert row["status"] == "possible_duplicate"
        assert row["date"] == "2025-02-03"
        assert row["reason"] == PURCHASE_DAY_REASON
        assert row["match"]["entry"].startswith("2025-01-31 ")
    else:
        assert "1 possible duplicates" in preview.stdout
        assert f"Row 1: {PURCHASE_DAY_REASON}" in preview.stdout
    before = books.read_bytes()

    applied = _import(books, qfx, "--apply", json_output=json_output)

    assert applied.exit_code == 4, applied.output
    assert books.read_bytes() == before
    skipped = _import(books, qfx, "--apply", "--duplicates", "skip", json_output=json_output)
    assert skipped.exit_code == 0, skipped.output
    assert books.read_bytes() == before


def test_an_included_row_keeps_its_posted_date_and_records_its_purchase_date(books: Path) -> None:
    _book_from_csv(books)
    qfx = _qfx(books.parent / "card.qfx", _row("20250203", "20250131"))

    included = _import(books, qfx, "--apply", "--duplicates", "include")

    assert included.exit_code == 0, included.output
    assert QFX_ENTRY in books.read_text()
    assert _bea(books, "check").exit_code == 0
    # The FITID still makes the re-import an exact duplicate.
    again = _import(books, qfx, json_output=True)
    assert again.exit_code == 0, again.output
    (row,) = json.loads(again.stdout)["data"]["rows"]
    assert row["status"] == "duplicate"


def test_a_row_posted_on_the_purchase_day_reads_as_before(books: Path) -> None:
    """The control: no DTUSER, or one on the DTPOSTED day, matches on that day alone."""
    _book_from_csv(books)
    for name, row in (("posted.qfx", _row("20250131")), ("same-day.qfx", _row("20250131", "20250131"))):
        result = _import(books, _qfx(books.parent / name, row), json_output=True)
        assert result.exit_code == 0, result.output
        (only,) = json.loads(result.stdout)["data"]["rows"]
        assert only["status"] == "possible_duplicate"
        assert only["reason"] == "Date, narration and source amount match; only one of them carries a bank ID."
        assert "dtuser" not in only["entry"]


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_the_card_csv_imported_after_the_qfx_meets_the_purchase_on_its_dtuser_day(
    books: Path, json_output: bool
) -> None:
    """The other order (w1/548): the QFX entry records DTUSER, which the card's CSV row is dated by."""
    booked = _import(books, _qfx(books.parent / "card.qfx", _row("20250203", "20250131")), "--apply")
    assert booked.exit_code == 0, booked.output
    assert QFX_ENTRY in books.read_text()
    csv = _card_csv(books)

    preview = _import(books, csv, "--csv", CSV_MAPPING, json_output=json_output)

    assert preview.exit_code == 0, preview.output
    if json_output:
        data = json.loads(preview.stdout)["data"]
        assert (data["ready"], data["duplicates"], data["possible_duplicates"]) == (0, 0, 1)
        (row,) = data["rows"]
        assert (row["status"], row["date"]) == ("possible_duplicate", "2025-01-31")
        assert row["reason"] == ENTRY_PURCHASE_DAY_REASON
        assert row["match"]["entry"].startswith("2025-02-03 ")
    else:
        assert "1 possible duplicates" in preview.stdout
        assert f"Row 1: {ENTRY_PURCHASE_DAY_REASON}" in preview.stdout
    before = books.read_bytes()

    applied = _import(books, csv, "--csv", CSV_MAPPING, "--apply", json_output=json_output)

    assert applied.exit_code == 4, applied.output
    assert books.read_bytes() == before
    skipped = _import(books, csv, "--csv", CSV_MAPPING, "--apply", "--duplicates", "skip", json_output=json_output)
    assert skipped.exit_code == 0, skipped.output
    assert books.read_bytes() == before


def test_a_card_csv_row_on_another_day_than_the_recorded_purchase_is_new(books: Path) -> None:
    """The QFX entry's DTUSER is 2025-02-01, so the CSV's 2025-01-31 purchase is another one."""
    booked = _import(books, _qfx(books.parent / "card.qfx", _row("20250203", "20250201")), "--apply")
    assert booked.exit_code == 0, booked.output

    result = _import(books, _card_csv(books), "--csv", CSV_MAPPING, json_output=True)

    assert result.exit_code == 0, result.output
    (row,) = json.loads(result.stdout)["data"]["rows"]
    assert (row["status"], row["date"]) == ("new", "2025-01-31")


@pytest.mark.parametrize("user", [None, "20250201", "NOTADATE"], ids=["no-dtuser", "other-day", "unreadable"])
def test_a_row_whose_purchase_day_holds_no_twin_is_new(books: Path, user: str | None) -> None:
    _book_from_csv(books)
    qfx = _qfx(books.parent / "card.qfx", _row("20250203", user))

    result = _import(books, qfx, json_output=True)

    assert result.exit_code == 0, result.output
    (row,) = json.loads(result.stdout)["data"]["rows"]
    assert (row["status"], row["date"]) == ("new", "2025-02-03")


def test_another_row_of_the_statement_on_the_purchase_day_is_not_a_twin(books: Path) -> None:
    """Two purchases the bank listed apart, one posted on the other's purchase day, are both new."""
    qfx = _qfx(
        books.parent / "card.qfx",
        _row("20250131", fitid="CC-0"),
        _row("20250203", "20250131", fitid="CC-1"),
    )

    result = _import(books, qfx, "--apply")

    assert result.exit_code == 0, result.output
    assert "Wrote 2 entries" in result.stdout

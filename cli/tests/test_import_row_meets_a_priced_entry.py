"""A bank row is the entry someone typed, whatever price or cost they put on the bank's own posting (w1/741).

A currency exchange or a foreign purchase typed by hand often carries the price
on the account's own line, `-1000.00 USD @@ 920.00 EUR`. The bank's row states
only `-1000.00 USD`. The two were compared price and all, so the row was `new`,
`--duplicates skip` booked the exchange a second time with exit 0, and the
row's own entry became a conflict once its price was added. A row that does
state a price or a lot is still compared with the booked one.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import importing
from bea_engine.ledger import reader
from bea_engine.protocol import EngineError
from cli.main import app
from tests.test_import_ofx_purchase_date import _QFX

runner = CliRunner()

HEAD = 'option "operating_currency" "USD"\noption "booking_method" "FIFO"\n' + "".join(
    f"2026-01-01 open {name}\n"
    for name in (
        "Assets:Bank",
        "Assets:Bank:Vault",
        "Assets:Bank:Purse",
        "Assets:Savings",
        "Assets:Wise",
        "Expenses:Travel",
        "Expenses:Uncategorized",
        "Income:Gains",
    )
)
MAPPING = "date=Date,payee=Payee,narration=Text,amount=Amount,currency=Cur,id=Ref"
HELD, NEW, DONE, CLASH = "possible_duplicate", "new", "duplicate", "conflict"
# An importer whose export is Beancount text: its rows may state a price or a lot.
IMPORTER = """
from pathlib import Path
from beancount.core.number import MISSING
from beancount.parser import parser

class Statement:
    name = "statement"
    def identify(self, filepath): return True
    def account(self, filepath): return "Assets:Bank"
    def extract(self, filepath, existing):
        entries, errors, _ = parser.parse_string(Path(filepath).read_text(), report_filename=filepath)
        assert not errors, errors
        return [e._replace(postings=[p._replace(units=None) if p.units is MISSING else p for p in e.postings])
                for e in entries]

CONFIG = [Statement()]
"""


def _entry(*legs: str, text: str = '"Wise"', day: int = 5, meta: str = "") -> str:
    return f"2026-01-{day:02d} * {text}\n{meta}" + "".join(f"  {leg}\n" for leg in legs)


def _exchange(price: str = "@@ 920.00 EUR", euros: str = "920.00", **more: Any) -> str:
    return _entry(f"Assets:Bank  -1000.00 USD {price}", f"Assets:Wise  {euros} EUR", **more)


def _row(amount: str = "-1000.00 USD", text: str = "Wise", day: int = 5, ref: str = "", payee: str = "") -> str:
    number, currency = amount.split()
    return f"2026-01-{day:02d},{payee},{text},{number},{currency},{ref}"


def _files(folder: Path, body: str, rows: list[str]) -> tuple[Path, Path]:
    folder.mkdir(parents=True, exist_ok=True)
    ledger, source = folder / "main.bean", folder / "bank.csv"
    ledger.write_text(HEAD + body)
    source.write_text("Date,Payee,Text,Amount,Cur,Ref\n" + "".join(f"{row}\n" for row in rows))
    return ledger, source


def _answer(ledger: Path, source: Path, **settings: Any) -> list[dict[str, Any]]:
    """Each row as the preview answers it, or as a refused `--apply` does."""
    reader.forget_source_lines()
    if "config" not in settings:
        settings = {
            "csv_mapping": MAPPING,
            "csv_account": "Assets:Bank",
            "default_account": "Expenses:Uncategorized",
            **settings,
        }
    try:
        answer = importing.answer(ledger, source, **settings)
    except EngineError as refused:
        assert refused.result is not None, refused
        answer = refused.result
    rows: list[dict[str, Any]] = answer["rows"]
    return rows


def _seen(folder: Path, body: str, rows: list[str], **settings: Any) -> list[tuple[str, str | None]]:
    """Each row's status, and the source posting of the ledger entry it is compared with."""
    return _shown(_answer(*_files(folder, body, rows), **settings))


def _shown(rows: list[dict[str, Any]]) -> list[tuple[str, str | None]]:
    def source_leg(row: dict[str, Any]) -> str | None:
        if row["match"] is None or row["match"]["row"] is not None:
            return None
        legs = [line.split() for line in row["match"]["entry"].splitlines() if line.startswith("  Assets:Bank")]
        return " ".join(legs[0][1:])

    return [(row["status"], source_leg(row)) for row in rows]


def _statuses(folder: Path, body: str, rows: list[str], **settings: Any) -> list[str]:
    return [status for status, _ in _seen(folder, body, rows, **settings)]


def _from_importer(folder: Path, body: str, rows: str, **settings: Any) -> list[str]:
    ledger, source = _files(folder, body, [])
    (folder / "statement_config.py").write_text(IMPORTER)
    source.write_text(rows)
    return [row["status"] for row in _answer(ledger, source, config=folder / "statement_config.py", **settings)]


def _held_units(ledger: Path, account: str = "Assets:Bank") -> list[list[str]]:
    result = runner.invoke(
        app,
        [
            "--json",
            "--file",
            str(ledger),
            "query",
            f"SELECT currency, sum(number) WHERE account = '{account}' GROUP BY 1",
        ],
    )
    assert result.exit_code == 0, result.output
    rows: list[list[str]] = json.loads(result.stdout)["data"]["rows"]
    return rows


@pytest.mark.parametrize(
    ("choice", "code", "written", "bank"),
    [("review", 4, 0, "-1212.00"), ("skip", 0, 0, "-1212.00"), ("include", 0, 2, "-2424.00")],
)
def test_a_typed_exchange_and_a_foreign_purchase_wait_for_a_choice(
    tmp_path: Path, bea_config_dir: Path, choice: str, code: int, written: int, bank: str
) -> None:
    hotel = _entry("Assets:Bank  -212.00 USD @ 0.92 EUR", "Expenses:Travel  195.04 EUR", text='"Hotel"', day=6)
    rows = [_row(), _row("-212.00 USD", "Hotel", 6)]
    ledger, source = _files(tmp_path, _exchange() + hotel, rows)
    before = ledger.read_text()
    command = ["--file", str(ledger), "import", str(source), "--csv", MAPPING, "--account", "Assets:Bank"]
    command += ["--default-account", "Expenses:Uncategorized", "--duplicates", choice]

    shown = runner.invoke(app, command)
    applied = runner.invoke(app, ["--json", *command, "--apply"])

    assert shown.exit_code == 0, shown.output
    assert f"{written} ready, 0 exact duplicates, 2 possible duplicates" in shown.stdout
    assert "Row 1: Date, narration and source amount match; neither has a bank ID.\n" in shown.stdout
    assert '2026-01-05 * "Wise"\n  Assets:Bank  -1000.00 USD @ 0.92 EUR\n' in shown.stdout
    assert applied.exit_code == code, applied.output
    if code == 0:
        assert json.loads(applied.stdout)["data"]["written"] == written
    if not written:
        assert ledger.read_text() == before
    assert _held_units(ledger) == [["USD", bank]]


@pytest.mark.parametrize(
    ("legs", "amount"),
    [
        (("Assets:Bank  -1000.00 USD @ 0.92 EUR", "Assets:Wise  920.00 EUR"), "-1000.00 USD"),
        (("Assets:Bank  -212.00 USD @@ 195.04 EUR", "Expenses:Travel  195.04 EUR"), "-212.00 USD"),
        (("Assets:Bank  920.00 EUR @@ 1000.00 USD", "Assets:Savings  -1000.00 USD"), "920.00 EUR"),
        (("Assets:Bank  -11.20 EUR @ 1.11 USD", "Expenses:Travel"), "-11.20 EUR"),
        (("Assets:Bank  920.00 EUR {1.09 USD}", "Assets:Savings"), "920.00 EUR"),
        (("Assets:Bank  920.00 EUR {{1000.00 USD}}", "Assets:Savings"), "920.00 EUR"),
        (('Assets:Bank  920.00 EUR {1.09 USD, "trip"} @ 1.10 USD', "Assets:Savings"), "920.00 EUR"),
        (("Assets:Savings  920.00 EUR", "Assets:Bank  -1000.00 USD @@ 920.00 EUR"), "-1000.00 USD"),
        # The account's own lines are summed, priced or not.
        (("Assets:Bank  -600.00 USD @ 0.92 EUR", "Assets:Bank  -400.00 USD", "Assets:Wise"), "-1000.00 USD"),
        (("Assets:Bank  6 EUR {1.09 USD}", "Assets:Bank  4 EUR {1.10 USD}", "Assets:Savings"), "10 EUR"),
    ],
)
def test_a_price_or_cost_on_the_banks_line_is_no_difference(tmp_path: Path, legs: tuple[str, ...], amount: str) -> None:
    assert _statuses(tmp_path, _entry(*legs), [_row(amount)], duplicates="skip") == [HELD]


@pytest.mark.parametrize(
    "row",
    [
        _row("-1000.01 USD"),
        _row("1000.00 USD"),
        _row("-1000.00 EUR"),
        _row("-920.00 EUR"),
        _row(day=6),
        _row(text="Revolut"),
        _row("-600.00 USD"),
    ],
    ids=["amount", "direction", "currency", "the price's own amount", "day", "words", "one of two lines"],
)
def test_another_amount_day_or_name_is_another_payment(tmp_path: Path, row: str) -> None:
    split = _entry("Assets:Bank  -600.00 USD @ 0.92 EUR", "Assets:Bank  -400.00 USD", "Assets:Wise")
    assert _statuses(tmp_path / "one", _exchange(), [row], duplicates="skip") == [NEW]
    assert _statuses(tmp_path / "two", split, [row], duplicates="skip") == [NEW]


def test_the_other_account_of_the_exchange_has_its_own_row(tmp_path: Path) -> None:
    """The euro account's -920.00 is no side of an exchange that brought it 920.00."""
    ledger, source = _files(tmp_path, _exchange(), [_row("-920.00 EUR"), _row("920.00 EUR")])

    assert [row["status"] for row in _answer(ledger, source, csv_account="Assets:Wise")] == [NEW, HELD]


# ---- several entries and several rows


FIRST, SECOND = _exchange("@@ 920.00 EUR", "920.00"), _exchange("@@ 910.00 EUR", "910.00")
UNPRICED = _entry("Assets:Bank  -1000.00 USD", "Expenses:Travel")


def test_two_exchanges_of_one_day_and_amount_are_each_shown_to_one_row(tmp_path: Path) -> None:
    earlier, later = (HELD, "-1000.00 USD @ 0.92 EUR"), (HELD, "-1000.00 USD @ 0.91 EUR")

    assert _seen(tmp_path / "1", FIRST + SECOND, [_row()]) == [later]
    assert _seen(tmp_path / "2", FIRST + SECOND, [_row()] * 2) == [later, earlier]
    assert [status for status, _ in _seen(tmp_path / "3", FIRST + SECOND, [_row()] * 3)] == [HELD] * 3


@pytest.mark.parametrize("body", [FIRST + UNPRICED, UNPRICED + FIRST], ids=["priced first", "priced last"])
def test_the_entry_that_agrees_as_written_comes_first(tmp_path: Path, body: str) -> None:
    exact, priced = (HELD, "-1000.00 USD"), (HELD, "-1000.00 USD @ 0.92 EUR")

    assert _seen(tmp_path / "1", body, [_row()]) == [exact]
    assert _seen(tmp_path / "2", body, [_row()] * 2) == [exact, priced]


def test_a_transfer_beside_the_exchange_keeps_its_own_row(tmp_path: Path) -> None:
    """The exchange accounts for one row, so the transfer from savings is the other's, and a third row is new."""
    transfer = _entry("Assets:Savings  1000.00 USD", "Assets:Bank  -1000.00 USD", text='"Move"')
    rows = [_row(), _row(text="TO SAVINGS"), _row(text="Rent")]

    assert _statuses(tmp_path / "skip", _exchange() + transfer, rows, duplicates="skip") == [HELD, HELD, NEW]
    assert _statuses(tmp_path / "alone", transfer, rows, duplicates="skip") == [HELD, NEW, NEW]


# ---- the row's own entry, by its ID


@pytest.mark.parametrize(
    "legs",
    [
        ("Assets:Bank  -212.00 USD @@ 195.04 EUR", "Expenses:Travel  195.04 EUR"),
        ("Assets:Bank  -212.00 USD @ 0.92 EUR", "Expenses:Travel  100.00 EUR", "Expenses:Uncategorized  95.04 EUR"),
        ("Assets:Bank  -200.00 USD @ 0.92 EUR", "Assets:Bank  -12.00 USD", "Expenses:Travel"),
        ("Assets:Bank  -212.00 USD {0.92 EUR}", "Expenses:Travel"),
    ],
    ids=["price", "price and a split", "two lines", "cost"],
)
def test_a_price_added_to_an_imported_entry_leaves_it_the_same_row(
    tmp_path: Path, bea_config_dir: Path, legs: tuple[str, ...]
) -> None:
    ledger, source = _files(tmp_path, "", [_row("-212.00 USD", "Hotel", ref="TX-1")])
    command = ["--json", "--file", str(ledger), "import", str(source), "--csv", MAPPING, "--account", "Assets:Bank"]
    command += ["--default-account", "Expenses:Uncategorized", "--apply"]
    assert runner.invoke(app, command).exit_code == 0
    written = ledger.read_text()
    kept = written[: written.index("  Assets:Bank   ")]
    ledger.write_text(kept + "".join(f"  {leg}\n" for leg in legs))
    with source.open("a") as export:
        export.write(_row("-9.00 USD", "Deli", 6, "TX-2") + "\n")

    again = runner.invoke(app, command)

    assert again.exit_code == 0, again.output
    data = json.loads(again.stdout)["data"]
    assert [(row["status"], row["reason"]) for row in data["rows"]] == [
        (DONE, "import-id bank:TX-1 is already in the ledger."),
        (NEW, None),
    ]
    assert data["written"] == 1


@pytest.mark.parametrize(
    ("posting", "status"),
    [
        ("Assets:Bank  -213.00 USD @@ 195.04 EUR", CLASH),
        ("Assets:Bank  -212.00 CAD @@ 195.04 EUR", CLASH),
        ("Assets:Bank  212.00 USD @@ 195.04 EUR", CLASH),
        ("Assets:Bank  -212.00 USD @@ 195.04 EUR", DONE),
    ],
)
def test_an_edited_amount_or_commodity_is_still_a_conflict(tmp_path: Path, posting: str, status: str) -> None:
    body = _entry(posting, "Expenses:Travel", text='"Hotel"', meta='  bank_id: "TX-1"\n')

    assert _statuses(tmp_path, body, [_row("-212.00 USD", "Hotel", ref="TX-1")]) == [status]


def test_a_reused_reference_finds_the_entry_nearest_the_row(tmp_path: Path) -> None:
    """Of the entries under one reference, those with the row's amount, though each has its own price."""
    body = _exchange(meta='  bank_id: "FX"\n', day=5) + _exchange(
        "@ 0.90 EUR", "900.00", meta='  bank_id: "FX"\n', day=20
    )
    body += _entry("Assets:Bank  -50.00 USD", "Expenses:Travel", meta='  bank_id: "FX"\n', day=30)

    rows = _answer(*_files(tmp_path, body, [_row(day=5, ref="FX"), _row(day=20, ref="FX"), _row(day=29, ref="FX")]))

    assert [row["status"] for row in rows] == [DONE, DONE, HELD]
    assert rows[2]["reason"].startswith(
        "Stable ID bank:FX is already in the ledger on 2026-01-20, 9 days from this row;"
    )


def test_an_older_generated_id_still_names_its_row(tmp_path: Path) -> None:
    """An id of the amount in two decimals is checked against the entry, which a price does not make another."""
    base = importing._hash_base("2026-01-05", "-1000.00", "WISE", "Assets:Bank")
    held = _exchange(meta=f'  import-id: "{importing._digest_import_id(base, 1)}"\n')

    assert _statuses(tmp_path / "same", held, [_row()]) == [DONE]
    assert _statuses(tmp_path / "amount", held.replace("-1000.00 USD", "-1001.00 USD"), [_row()]) == [NEW]


def test_an_entry_another_row_owns_by_its_id_is_no_twin(tmp_path: Path) -> None:
    """A price on it changed nothing about whose it is: the other row, which names a payee, was dropped by `skip`."""
    base = importing._hash_base("2026-01-05", "-1000 USD", "WISE", "Assets:Bank")
    meta = f'  import-id: "{importing._digest_import_id(base, 1)}"\n'
    rows = [_row(payee="Anna"), _row()]

    for name, held in (
        ("priced", _exchange(meta=meta)),
        ("plain", _exchange("", "1000.00", meta=meta).replace("EUR", "USD")),
    ):
        assert _statuses(tmp_path / name, held, rows, duplicates="skip") == [NEW, DONE]


def test_a_row_who_paid_was_read_for_later_finds_its_priced_entry(tmp_path: Path) -> None:
    """Imported under its `payee=` cell, then given a price, and imported again with `payer=` (w1/571)."""
    ledger, source = _files(tmp_path, "", [_row("920.00 EUR", payee="Me", ref="Anna")])
    columns = "date=Date,payee=Payee,narration=Text,amount=Amount,currency=Cur"
    _answer(ledger, source, csv_mapping=columns, apply=True)
    written = ledger.read_text()
    kept = written[: written.index("  Assets:Bank   ")]
    ledger.write_text(kept + "  Assets:Bank  920.00 EUR @@ 1000.00 USD\n  Assets:Savings  -1000.00 USD\n")

    assert [row["status"] for row in _answer(ledger, source, csv_mapping=f"{columns},payer=Ref")] == [DONE]


# ---- a row that states a price or a lot


@pytest.mark.parametrize(
    ("booked", "stated", "status"),
    [
        ("-10 HOOL @ 150 USD", "-10 HOOL @ 151 USD", NEW),
        ("-10 HOOL @ 150 USD", "-10 HOOL @ 150 USD", HELD),
        ("10 HOOL {100 USD}", "10 HOOL {120 USD}", NEW),
        ("10 HOOL {{1000 USD}}", "10 HOOL {100 USD}", HELD),
        ("10 HOOL", "10 HOOL {100 USD}", NEW),
        ("10 HOOL {100 USD} @ 101 USD", "10 HOOL {100 USD}", NEW),
        ("10 HOOL {100 USD}", "10 HOOL", HELD),
    ],
)
def test_a_row_that_states_a_price_or_lot_is_compared_with_it(
    tmp_path: Path, booked: str, stated: str, status: str
) -> None:
    def trade(units: str, meta: str = "") -> str:
        return _entry(f"Assets:Bank  {units}", "Income:Gains", text='"Trade"', meta=meta)

    ref = '  bank_id: "TX-1"\n'

    assert _from_importer(tmp_path / "typed", trade(booked), trade(stated)) == [status]
    by_id = DONE if status == HELD else CLASH
    assert _from_importer(tmp_path / "by id", trade(booked, ref), trade(stated, ref)) == [by_id]


def test_a_sale_booked_across_lots_is_the_brokers_one_row(tmp_path: Path) -> None:
    """The lots a booked `{}` took are summed, for a row that leaves the lot open and for one that names no lot."""
    held = _entry("Assets:Bank  10 HOOL {150 USD}", "Assets:Savings", text='"Buy"', day=2)
    held += _entry("Assets:Bank  40 HOOL {155 USD}", "Assets:Savings", text='"Buy"', day=3)
    legs = ("Assets:Savings  3200 USD", "Income:Gains")
    held += _entry("Assets:Bank  -20 HOOL {} @ 160 USD", *legs, text='"Sell"')

    for name, units in (("open", "-20 HOOL {}"), ("none", "-20 HOOL"), ("priced", "-20 HOOL {} @ 160 USD")):
        assert _from_importer(tmp_path / name, held, _entry(f"Assets:Bank  {units}", *legs, text='"Sell"')) == [HELD]
    for name, units in (("other", "-20 HOOL {} @ 161 USD"), ("fewer", "-19 HOOL {}")):
        assert _from_importer(tmp_path / name, held, _entry(f"Assets:Bank  {units}", *legs, text='"Sell"')) == [NEW]


def test_an_open_lot_is_not_an_entry_that_holds_none(tmp_path: Path) -> None:
    held = _entry("Assets:Bank  10 HOOL {150 USD}", "Assets:Savings", text='"Buy"', day=2)
    held += _entry("Assets:Bank  -10 HOOL", "Assets:Savings", text='"Sell"')
    sale = _entry("Assets:Bank  -10 HOOL {}", "Assets:Savings  1600 USD", "Income:Gains", text='"Sell"')

    assert _from_importer(tmp_path, held, sale) == [NEW]


@pytest.mark.parametrize("meta", ["", '  bank_id: "TX-1"\n'], ids=["no id", "one id"])
def test_rows_of_one_export_with_and_without_a_price_stay_apart(tmp_path: Path, meta: str) -> None:
    """The bank listed them as two; only an entry in the ledger can have had its price added by hand."""
    rows = [
        _exchange(meta=meta),
        _exchange("@@ 910.00 EUR", "910.00", meta=meta),
        _entry("Assets:Bank  -1000.00 USD", "Assets:Savings", meta=meta),
    ]
    later = CLASH if meta else NEW

    assert _from_importer(tmp_path / "priced first", "", "".join(rows)) == [NEW, later, later]
    assert _from_importer(tmp_path / "priced last", "", "".join(rows[::-1])) == [NEW, later, later]


def test_a_priced_row_written_under_a_reused_reference_is_not_a_plain_rows_entry(tmp_path: Path) -> None:
    """The plain row is measured against the ledger's entry, not the priced row beside it."""
    meta = '  bank_id: "FX"\n'
    held = _exchange(meta=f'{meta}  import-id: "bank:FX"\n')
    plain = _entry("Assets:Bank  -1000.00 USD", "Assets:Savings", meta=meta, day=21)
    ledger, source = _files(tmp_path, held, [])
    (tmp_path / "statement_config.py").write_text(IMPORTER)
    source.write_text(_exchange(meta=meta, day=20) + plain)

    rows = _answer(ledger, source, config=tmp_path / "statement_config.py", duplicates="include")

    assert [(row["status"], row["include"]) for row in rows] == [(HELD, True)] * 2
    assert "is already in the ledger on 2026-01-05, 16 days from this row;" in rows[1]["reason"]


@pytest.mark.parametrize(("child", "status"), [("Vault", HELD), ("Purse", NEW)])
def test_the_sub_account_an_importer_posts_to_still_counts(tmp_path: Path, child: str, status: str) -> None:
    held = _entry("Assets:Bank:Vault  -1000.00 USD @@ 920.00 EUR", "Assets:Wise  920.00 EUR")

    assert _from_importer(tmp_path / child, held, _entry(f"Assets:Bank:{child}  -1000.00 USD", "Assets:Wise")) == [
        status
    ]
    assert _statuses(tmp_path / "parent", held, [_row()]) == [NEW]


# ---- the other ways an entry is met


def test_an_entry_a_plugin_renames_is_met_as_its_line_writes_it(tmp_path: Path) -> None:
    (tmp_path / "rename_wise_entries.py").write_text(
        "from beancount.core.data import Transaction\n"
        "__plugins__ = ['rename']\n"
        "def rename(entries, options):\n"
        "    return [e._replace(narration='Tidy') if isinstance(e, Transaction) else e for e in entries], []\n"
    )
    ledger, source = _files(tmp_path, _exchange(meta='  bank_id: "TX-1"\n') + _exchange(day=6), [])
    ledger.write_text('option "insert_pythonpath" "TRUE"\nplugin "rename_wise_entries"\n' + ledger.read_text())
    source.write_text("\n".join(["Date,Payee,Text,Amount,Cur,Ref", _row(ref="TX-1"), _row(day=6)]) + "\n")

    assert [row["status"] for row in _answer(ledger, source)] == [DONE, HELD]


def test_an_ofx_row_meets_a_priced_entry_by_its_text_purchase_day_and_fitid(
    tmp_path: Path, bea_config_dir: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    body = _exchange() + _exchange(day=7, text='"Hotel"') + _exchange(day=9, meta='  fitid: "F3"\n')
    ledger, _ = _files(tmp_path, body, [])
    row = "<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>202601{}<TRNAMT>-1000.00<FITID>{}<NAME>{}</STMTTRN>"
    rows = [
        row.format("05", "F1", "Wise"),
        row.format("08<DTUSER>20260107", "F2", "Hotel"),
        row.format("09", "F3", "Wise"),
    ]
    source = tmp_path / "bank.qfx"
    source.write_text(_QFX.format(rows="\n".join(rows)))

    result = runner.invoke(
        app, ["--json", "--file", str(ledger), "import", str(source), "--ofx", "--account", "Assets:Bank"]
    )

    assert result.exit_code == 0, result.output
    assert [row["status"] for row in json.loads(result.stdout)["data"]["rows"]] == [HELD, HELD, DONE]

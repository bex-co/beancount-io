"""Import compares a row with what the ledger's lines write, whatever a plugin makes of them (w1/726).

Content matches read the loaded entries and left out one whose payee no longer
read like its line. So a purchase typed by hand was booked a second time, as
`new` with no word, when a plugin tidied its payee, dropped it, or edited it and
added a copy. The same ledger without its `plugin` line held the row back. Each
case here is judged against that ledger. A forecast's template is no payment, so
the rows it predicts stay new (w5/325, w5/662).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import importing
from cli.main import app
from tests.test_import_ofx_purchase_date import _QFX

runner = CliRunner()

#: Does to each transaction whose payee or only text is `Cafe` what its config names, and nothing to the others.
PLUGIN = """import datetime
from beancount.core import data

__plugins__ = ["bank_edits"]


def shared_out(entry, parts):
    return [p._replace(units=p.units._replace(number=p.units.number / parts)) for p in entry.postings]


def renamed(entry, old, new):
    return [p._replace(account=p.account.replace(old, new)) for p in entry.postings]


def monthly(entry, months, parts=1, text="due"):
    postings = shared_out(entry, parts)
    return [
        entry._replace(date=entry.date.replace(month=month), narration=text, postings=postings) for month in months
    ]


def stamped(entry):
    entry.meta["seen"] = "yes"
    entry.postings[:] = renamed(entry, "Food", "Uncategorized")
    return entry._replace(payee="Tidy")


def fee(entry):
    legs = [data.Posting(p.account, p.units._replace(number=p.units.number / 5), None, None, None, None)
            for p in entry.postings]
    return entry._replace(payee="Broker", narration="fee", postings=legs)


EDITS = {
    "nothing": lambda e: [e],
    "payee": lambda e: [e._replace(payee="Cafe Milano")],
    "narration": lambda e: [e._replace(payee=None, narration="tidy")],
    "in place": lambda e: [stamped(e)],
    "edit and copy": lambda e: [e._replace(payee="Tidy"), e._replace(payee="Tidy", narration="copy")],
    "copy": lambda e: [e._replace(narration="copy"), e],
    "twice": lambda e: [e, e],
    "drop": lambda e: [],
    "drop the second": lambda e: [] if e.narration == "cake" else [e],
    "rebuild nowhere": lambda e: [e._replace(meta=data.new_metadata("<tidy>", 0))],
    "move": lambda e: [e._replace(date=e.date + datetime.timedelta(days=4))],
    "halve": lambda e: [e._replace(postings=shared_out(e, 2))],
    "split": lambda e: [e._replace(narration=n, postings=shared_out(e, 2)) for n in ("a", "b")],
    "recategorize": lambda e: [e._replace(postings=renamed(e, "Food", "Uncategorized"))],
    "amortize": lambda e: monthly(e, (1, 2, 3, 4), 4),
    "bank account": lambda e: [e._replace(payee="Tidy", postings=renamed(e, "Assets:Bank", "Assets:Main"))],
    "fee": lambda e: [e, fee(e)],
    "forecast": lambda e: monthly(e, (1, 2, 3)),
    "forecast after the first": lambda e: [e._replace(tags=frozenset(["due"])), *monthly(e, (2, 3))],
    "copies after the first": lambda e: [e, *monthly(e, (2, 3))],
    "forecast nowhere": lambda e: [m._replace(meta=data.new_metadata("<due>", 0)) for m in monthly(e, (1, 2, 3))],
    "forecast from next month": lambda e: monthly(e, (2, 3)),
}


def bank_edits(entries, options_map, config):
    out = []
    for entry in entries:
        chosen = isinstance(entry, data.Transaction) and "Cafe" in (entry.payee, entry.payee or entry.narration)
        out += EDITS[config](entry) if chosen else [entry]
    return out, []
"""
HEAD = 'option "operating_currency" "USD"\noption "insert_pythonpath" "TRUE"\n'
OPENS = "".join(
    f"2026-01-01 open {name}\n"
    for name in ("Assets:Bank", "Assets:Main", "Assets:Savings", "Expenses:Food", "Expenses:Uncategorized")
)
COFFEE = '2026-01-05 * "Cafe" "coffee"\n  Expenses:Food   5.00 USD\n  Assets:Bank    -5.00 USD\n'
#: Savings' own import wrote it: its other side is a row of the bank's export, in the bank's words.
MOVED = '2026-01-05 * "Cafe" "TO CHECKING"\n  Assets:Savings  -5.00 USD\n  Assets:Bank      5.00 USD\n'
ROW = "2026-01-05,Cafe,-5.00,"
#: How a plugin can leave the coffee that the file holds.
EDITED = [
    "payee", "narration", "in place", "edit and copy", "copy", "twice", "drop", "rebuild nowhere", "move", "halve",
    "split", "recategorize", "amortize", "fee", "forecast after the first", "copies after the first", "nothing",
]  # fmt: skip
FORECASTS = ["forecast", "forecast from next month"]


def _books(folder: Path, edit: str, body: str, *, plugin: bool = True, included: bool = False) -> Path:
    """A ledger whose `Cafe` entries the plugin edits; without `plugin`, its line is a comment."""
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "bank_edits.py").write_text(PLUGIN)
    root = folder / "main.bean"
    head = HEAD + ("" if plugin else "; ") + f'plugin "bank_edits" "{edit}"\n' + OPENS
    root.write_text(head + ('include "more.bean"\n' if included else body))
    if included:
        (folder / "more.bean").write_text("; typed by hand\n" + body)
    return root


def _import(root: Path, *rows: str, **settings: Any) -> dict[str, Any]:
    source = root.parent / "bank.csv"
    source.write_text("Date,Description,Amount,Ref\n" + "".join(f"{row}\n" for row in rows))
    ids = ",id=Ref" if any(not row.endswith(",") for row in rows) else ""
    return importing.answer(
        root,
        source,
        csv_mapping="date=Date,narration=Description,amount=Amount" + ids,
        csv_account=settings.pop("account", "Assets:Bank"),
        default_account="Expenses:Uncategorized",
        **settings,
    )


def _seen(answer: dict[str, Any], root: Path) -> list[tuple[Any, ...]]:
    """Each row's status, reason and match, wherever the ledger is."""
    told = json.loads(json.dumps(answer["rows"]).replace(str(root.parent), ""))
    return [(row["status"], row["reason"], row["match"], row["include"]) for row in told]


def _both(tmp_path: Path, edit: str, body: str, *rows: str, **settings: Any) -> list[tuple[Any, ...]]:
    """What the import says with the plugin, after checking that it is what it says without."""
    found = []
    for name, plugin in (("with", True), ("without", False)):
        root = _books(tmp_path / name, edit, body, plugin=plugin)
        found.append(_seen(_import(root, *rows, **settings), root))
    assert found[0] == found[1]
    return found[0]


def _bea(root: Path, *flags: str) -> Any:
    (root.parent / "bank.csv").write_text(f"Date,Description,Amount\n{ROW[:-1]}\n")
    return runner.invoke(
        app,
        [
            "--file", str(root), "import", str(root.parent / "bank.csv"), "--csv",
            "date=Date,narration=Description,amount=Amount", "--account", "Assets:Bank",
            "--default-account", "Expenses:Uncategorized", *flags,
        ],
    )  # fmt: skip


@pytest.mark.parametrize("edit", EDITED)
def test_a_payment_the_file_holds_is_a_possible_duplicate_whatever_a_plugin_makes_of_it(
    tmp_path: Path, edit: str
) -> None:
    ((status, reason, match, include),) = _both(tmp_path, edit, COFFEE, ROW)

    assert (status, include) == ("possible_duplicate", False)
    assert reason == (
        "Date and source amount match the ledger entry, and this row's narration is its payee; neither has a bank ID."
    )
    assert (match["filename"], match["lineno"]) == ("/main.bean", 9)
    assert [line.split() for line in match["entry"].splitlines()] == [line.split() for line in COFFEE.splitlines()]


@pytest.mark.parametrize("edit", ["payee", "edit and copy", "drop"])
def test_the_command_writes_nothing_and_cites_the_line_of_the_file_that_holds_it(tmp_path: Path, edit: str) -> None:
    root = _books(tmp_path, edit, COFFEE, included=True)
    before = {path: path.read_bytes() for path in tmp_path.glob("*.bean")}

    preview = _bea(root)

    assert preview.exit_code == 0, preview.output
    cited = f'Existing entry at {tmp_path / "more.bean"}:2:\n2026-01-05 * "Cafe" "coffee"\n  Expenses:Food'
    assert cited in preview.stdout
    assert "Milano" not in preview.output and "Tidy" not in preview.output
    refused = _bea(root, "--apply")
    assert refused.exit_code == 4 and "Row 1 (possible_duplicate)" in refused.output
    skipped = _bea(root, "--apply", "--duplicates", "skip")
    assert skipped.exit_code == 0, skipped.output
    assert {path: path.read_bytes() for path in tmp_path.glob("*.bean")} == before
    assert _bea(root, "--apply", "--duplicates", "include").exit_code == 0
    assert root.read_text().endswith("Assets:Bank             -5.00 USD\n  Expenses:Uncategorized   5.00 USD\n")


@pytest.mark.parametrize(
    ("edit", "row"),
    [
        ("payee", "2026-01-05,Cafe Milano,-5.00,"),
        ("halve", "2026-01-05,Cafe,-2.50,"),
        ("split", "2026-01-05,Cafe,-2.50,"),
        ("amortize", "2026-01-05,Cafe,-1.25,"),
        ("amortize", "2026-02-05,Cafe,-1.25,"),
        ("move", "2026-01-09,Cafe,-5.00,"),
        ("edit and copy", "2026-01-05,copy,-5.00,"),
        ("fee", "2026-01-05,Broker,-1.00,"),
    ],
)
def test_a_payment_only_a_plugin_tells_of_is_new(tmp_path: Path, edit: str, row: str) -> None:
    """No line holds it, so `--duplicates skip` must not drop the real one."""
    assert _both(tmp_path, edit, COFFEE, row, duplicates="skip") == [("new", None, None, True)]


@pytest.mark.parametrize("edit", [*EDITED, "drop the second", *FORECASTS])
@pytest.mark.parametrize("choice", ["skip", "include"])
def test_two_equal_purchases_answer_for_the_rows_they_do_without_the_plugin(
    tmp_path: Path, edit: str, choice: str
) -> None:
    second = COFFEE.replace("coffee", "cake")
    for count in (1, 2, 3):
        books = tmp_path / str(count)
        if edit in FORECASTS:
            root = _books(books, edit, COFFEE + second)
            rows = _import(root, *[ROW] * count, duplicates=choice)["rows"]
            assert [row["status"] for row in rows] == ["new", *["possible_duplicate"] * (count - 1)]
            assert {row["match"]["row"] for row in rows[1:]} <= {1, 2}
            continue
        seen = _both(books, edit, COFFEE + second, *[ROW] * count, duplicates=choice)
        assert [status for status, *_ in seen] == ["possible_duplicate"] * count
        assert seen[0][2]["lineno"] == 12


@pytest.mark.parametrize("edit", EDITED)
@pytest.mark.parametrize("reference", ["", "T1"], ids=["by amount", "by shared id"])
def test_a_transfer_answers_for_one_row_once(tmp_path: Path, edit: str, reference: str) -> None:
    """A plugin may leave the transfer under its ID in one form and by its content in another."""
    body = MOVED.replace('CHECKING"\n', 'CHECKING"\n  bank_id: "T1"\n') if reference else MOVED
    rows = [f"2026-01-06,FROM SAVINGS,5.00,{reference}", "2026-01-06,A GIFT,5.00,"]
    held = {row: [] for row in range(2)}
    for name, plugin in (("with", True), ("without", False)):
        root = _books(tmp_path / name, edit, body, plugin=plugin)
        for row, (status, _, match, _) in enumerate(_seen(_import(root, *rows, duplicates="skip"), root)):
            held[row].append((status, match and match["lineno"], match and match["entry"]))

    assert held[0][0] == held[0][1] and held[0][0][:2] == ("possible_duplicate", 9)
    assert held[1] == [("new", None, None)] * 2


@pytest.mark.parametrize("included", [False, True])
@pytest.mark.parametrize(
    ("edit", "body"),
    [
        ("forecast", COFFEE),
        ("forecast from next month", COFFEE),
        ("forecast", MOVED),
        ("forecast from next month", MOVED),
        ("narration", COFFEE.replace("coffee", "coffee [YEARLY]")),
        ("drop", COFFEE.replace("*", "#")),
        ("drop", MOVED.replace("*", "#")),
    ],
    ids=["own", "own-later", "own-transfer", "own-later-transfer", "marker", "flag", "flag-transfer"],
)
def test_a_plan_a_plugin_spends_is_no_payment(tmp_path: Path, edit: str, body: str, included: bool) -> None:
    """Matched, the first real payment was dropped by `--duplicates skip`, on the plan's own date too."""
    root = _books(tmp_path, edit, body, included=included)
    amount = "5.00" if "Assets:Savings" in body else "-5.00"

    rows = _import(root, f"2026-01-05,Cafe,{amount},", f"2026-02-05,Cafe,{amount},", duplicates="skip")["rows"]

    assert [(row["status"], row["match"]) for row in rows] == [("new", None)] * 2


@pytest.mark.parametrize("marker", ["[MONTHLY REPEAT 3 TIMES]", "[MONTHLY REPEAT 1 TIMES]", "[YEARLY]"])
@pytest.mark.parametrize("body", [COFFEE, MOVED], ids=["purchase", "transfer"])
def test_the_bundled_forecast_with_a_plugin_that_tidies_payees(tmp_path: Path, marker: str, body: str) -> None:
    """One copy or three, before the other plugin or after: a template answers for no row, a payment beside it does."""
    header, *legs = body.replace("*", "#").splitlines(keepends=True)
    template = header.rstrip('"\n') + f' {marker}"\n' + "".join(legs)
    paid = COFFEE.replace("-05", "-07")
    amount = "-5.00" if body is COFFEE else "5.00"
    for order, swap in (("before", False), ("after", True)):
        root = _books(tmp_path / order, "payee", template + paid)
        lines = root.read_text().splitlines()
        lines.insert(3 if swap else 2, 'plugin "fava.plugins.forecast"')
        root.write_text("\n".join(lines) + "\n")

        rows = _import(root, f"2026-01-05,Cafe,{amount},", "2026-01-07,Cafe,-5.00,", duplicates="skip")["rows"]

        assert [row["status"] for row in rows] == ["new", "possible_duplicate"]
        assert rows[1]["match"]["lineno"] == 13


def test_a_forecast_that_keeps_no_line_is_not_known_for_one(tmp_path: Path) -> None:
    """Nothing ties its copies to the line it dropped, so the row is asked about, not booked unasked."""
    root = _books(tmp_path, "forecast nowhere", COFFEE)

    (row,) = _import(root, ROW)["rows"]

    assert (row["status"], row["match"]["lineno"]) == ("possible_duplicate", 9)


def test_an_account_a_plugin_renames_is_found_under_either_name(tmp_path: Path) -> None:
    """The export's account may be named as the file writes it or as the ledger reads it."""
    root = _books(tmp_path, "bank account", COFFEE)

    for account in ("Assets:Bank", "Assets:Main"):
        (row,) = _import(root, ROW, account=account)["rows"]
        assert row["status"] == "possible_duplicate"
        assert (row["match"]["lineno"], row["match"]["entry"].splitlines()[0]) == (9, COFFEE.splitlines()[0])
        assert "Assets:Bank" in row["match"]["entry"]


@pytest.mark.parametrize("edit", ["payee", "in place", "recategorize", "copy", "drop", "edit and copy"])
def test_an_id_still_makes_an_exact_duplicate_shown_as_its_lines_write_it(tmp_path: Path, edit: str) -> None:
    body = COFFEE.replace('coffee"\n', 'coffee"\n  bank_id: "B1"\n')
    rows = ["2026-01-05,Reworded,-5.00,B1", "2026-01-06,Cafe,-7.00,B1", "2026-01-05,Cafe,-5.00,B2"]

    seen = _both(tmp_path, edit, body, *rows, duplicates="skip")

    assert [status for status, *_ in seen] == ["duplicate", "conflict", "possible_duplicate"]
    assert {match["entry"].splitlines()[0] for _, _, match, _ in seen} == {COFFEE.splitlines()[0]}


@pytest.mark.parametrize("edit", ["in place", "narration", "recategorize", "nothing"])
def test_an_entry_one_row_owns_by_its_id_is_no_other_rows_duplicate(tmp_path: Path, edit: str) -> None:
    """The bank now names payees too: the row that still names none is the one imported before (w5/602)."""
    for name, plugin in (("with", True), ("without", False)):
        root = _books(tmp_path / name, edit, "", plugin=plugin)
        assert _import(root, ROW, apply=True)["written"] == 1
        export = root.parent / "named.csv"
        export.write_text("Date,Payee,Description,Amount\n2026-01-05,Peets,Cafe,-5.00\n2026-01-05,,Cafe,-5.00\n")

        rows = importing.answer(
            root,
            export,
            csv_mapping="date=Date,payee=Payee,narration=Description,amount=Amount",
            csv_account="Assets:Bank",
            default_account="Expenses:Uncategorized",
        )["rows"]

        assert [row["status"] for row in rows] == ["new", "duplicate"]


IMPORTER = """import csv, datetime
from decimal import Decimal
from beancount.core import data
from beancount.core.amount import Amount


class Bank:
    name = "bank"

    def identify(self, path):
        return path.endswith(".csv")

    def account(self, path):
        return "Assets:Bank"

    def extract(self, path, existing=None):
        rows = []
        for line, row in enumerate(csv.DictReader(open(path)), start=2):
            units = Amount(Decimal(row["Amount"]), "USD")
            legs = [data.Posting("Assets:Bank", units, None, None, None, None),
                    data.Posting("Expenses:Uncategorized", -units, None, None, None, None)]
            rows.append(data.Transaction(data.new_metadata(path, line), datetime.date.fromisoformat(row["Date"]), "*",
                                         row["Description"], "card", frozenset(), frozenset(), legs))
        return rows


CONFIG = [Bank()]
"""


def test_an_ofx_row_is_judged_alike_on_the_day_it_posted_and_the_day_of_the_purchase(
    tmp_path: Path, bea_config_dir: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    root = _books(tmp_path, "payee", COFFEE)
    source = tmp_path / "bank.qfx"
    rows = ("20260105", "20260108<DTUSER>20260105")
    source.write_text(
        _QFX.format(
            rows="\n".join(
                f"<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>{days}<TRNAMT>-5.00<FITID>C-{n}<NAME>Cafe</STMTTRN>"
                for n, days in enumerate(rows)
            )
        )
    )

    result = runner.invoke(
        app, ["--json", "--file", str(root), "import", str(source), "--ofx", "--account", "Assets:Bank"]
    )

    assert result.exit_code == 0, result.output
    seen = json.loads(result.stdout)["data"]["rows"]
    assert [(row["status"], row["match"]["lineno"]) for row in seen] == [("possible_duplicate", 9)] * 2
    assert "this row's purchase date (DTUSER; it posted 2026-01-08)" in seen[1]["reason"]


@pytest.mark.parametrize("edit", ["payee", "edit and copy", "drop"])
def test_a_python_importers_row_is_judged_alike(tmp_path: Path, edit: str) -> None:
    root = _books(tmp_path, edit, COFFEE)
    (tmp_path / "bank_config.py").write_text(IMPORTER)
    (tmp_path / "bank.csv").write_text(f"Date,Description,Amount\n{ROW[:-1]}\n2026-01-06,Deli,-7.00\n")

    rows = importing.answer(root, tmp_path / "bank.csv", config=tmp_path / "bank_config.py")["rows"]

    assert [row["status"] for row in rows] == ["possible_duplicate", "new"]
    assert rows[0]["reason"] == "Date, payee and source amount match; neither has a bank ID."
    assert rows[0]["match"]["entry"].startswith('2026-01-05 * "Cafe" "coffee"\n')

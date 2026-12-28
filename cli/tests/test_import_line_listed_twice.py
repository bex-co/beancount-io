"""A line an export lists twice is its first row again, whatever became of that row (w1/727).

An export joined from two overlapping downloads holds a line twice. A row's ID
was remembered only when the row was written, so when row 1 was the other side
of a transfer already in the ledger, `--duplicates skip` left it out and booked
row 2, the same line, as `new` with exit 0. It also took part in the pairing of
transfers with rows, and could take the next transfer from that one's own row.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import importing
from bea_engine.protocol import EngineError
from cli.main import app
from tests.test_import_ofx_purchase_date import _QFX

runner = CliRunner()

HEAD = 'option "operating_currency" "USD"\n' + "".join(
    f"2026-01-01 open {name}\n" for name in ("Assets:Bank", "Assets:Savings", "Expenses:Uncategorized", "Income:Gift")
)
REPEATS = "Repeats row {} of this import."
SHARED = "Stable ID bank:T1 is on the other side of a transfer from Assets:Savings dated the same day"
REUSED = "a reference shared by separate transactions is not a unique ID."


def _transfer(day: str = "05", ref: str = "T1", text: str = "Move", key: str = "bank_id") -> str:
    """A transfer that savings' own import wrote; its other side is a row of the bank's export."""
    return f'2026-01-{day} * "{text}"\n  {key}: "{ref}"\n  Assets:Savings  -50.00 USD\n  Assets:Bank      50.00 USD\n'


def _typed(day: str = "05", meta: str = "") -> str:
    return f'2026-01-{day} * "XFER"\n{meta}  Assets:Bank   50.00 USD\n  Income:Gift  -50.00 USD\n'


def _row(ref: str = "T1", day: str = "05", text: str = "XFER", amount: str = "50.00", account: str = "") -> str:
    return f"2026-01-{day},{text},{amount},{ref},{account}"


def _files(folder: Path, body: str, rows: list[str]) -> tuple[Path, Path]:
    folder.mkdir(parents=True, exist_ok=True)
    ledger, source = folder / "main.bean", folder / "bank.csv"
    ledger.write_text(HEAD + body)
    source.write_text("Date,Description,Amount,Ref,Account\n" + "".join(f"{row}\n" for row in rows))
    return ledger, source


def _answer(ledger: Path, source: Path, **settings: Any) -> dict[str, Any]:
    """The preview, or what `--apply` refused; the counts always account for every row."""
    if "config" not in settings:
        settings |= {
            "csv_mapping": "date=Date,narration=Description,amount=Amount,id=Ref,category=Account",
            "csv_account": "Assets:Bank",
            "default_account": "Expenses:Uncategorized",
        }
    try:
        answer = importing.answer(ledger, source, **settings)
    except EngineError as refused:
        assert refused.result is not None, refused
        answer = refused.result
    statuses = [row["status"] for row in answer["rows"]]
    assert answer["duplicates"] == statuses.count("duplicate")
    assert answer["possible_duplicates"] == statuses.count("possible_duplicate")
    assert answer["ready"] == sum(row["include"] for row in answer["rows"])
    return answer


def _seen(folder: Path, body: str, rows: list[str], duplicates: str = "skip") -> list[tuple[str, int | None]]:
    """Each row's status, and the row of this import it is compared with."""
    answer = _answer(*_files(folder, body, rows), duplicates=duplicates)
    return [(row["status"], (row["match"] or {}).get("row")) for row in answer["rows"]]


def _bank(ledger: Path) -> str:
    result = runner.invoke(
        app, ["--json", "--file", str(ledger), "query", "SELECT sum(number) WHERE account = 'Assets:Bank'"]
    )
    assert result.exit_code == 0, result.output
    total: str = json.loads(result.stdout)["data"]["rows"][0][0]
    return total


HELD, AGAIN, NEW = ("possible_duplicate", None), ("duplicate", 1), ("new", None)


@pytest.mark.parametrize("text", ["Move", "XFER"], ids=["other words", "the rows' words"])
@pytest.mark.parametrize(
    ("choice", "code", "written", "bank"),
    [("review", 4, 0, "50.00"), ("skip", 0, 0, "50.00"), ("include", 0, 1, "100.00")],
)
def test_the_second_line_is_the_first_whether_that_is_written_or_held_back(
    tmp_path: Path, bea_config_dir: Path, text: str, choice: str, code: int, written: int, bank: str
) -> None:
    ledger, source = _files(tmp_path, _transfer(text=text), [_row(), _row()])
    command = ["--file", str(ledger), "import", str(source), "--account", "Assets:Bank", "--duplicates", choice]
    command += ["--csv", "date=Date,narration=Description,amount=Amount,id=Ref"]
    command += ["--default-account", "Expenses:Uncategorized"]

    preview = runner.invoke(app, ["--json", *command])
    shown = runner.invoke(app, command)
    applied = runner.invoke(app, ["--json", *command, "--apply"])

    assert preview.exit_code == shown.exit_code == 0
    data = json.loads(preview.stdout)["data"]
    assert (data["ready"], data["duplicates"], data["possible_duplicates"]) == (written, 1, 1)
    first, second = data["rows"]
    assert first["status"] == "possible_duplicate" and first["reason"].startswith(SHARED)
    assert (second["status"], second["reason"], second["include"]) == ("duplicate", REPEATS.format(1), False)
    assert second["match"] == {"filename": str(source), "lineno": 2, "row": 1, "entry": first["entry"]}
    assert f"{written} ready, 1 exact duplicates, 1 possible duplicates" in shown.stdout
    assert f"Row 2: {REPEATS.format(1)}\nMatches row 1 of this import:\n{first['entry']}" in shown.stdout
    assert applied.exit_code == code, applied.output
    if code == 0:
        assert json.loads(applied.stdout)["data"]["written"] == written
    else:
        assert "Row 1 (possible_duplicate)" in applied.output and "Row 2" not in applied.output
    assert _bank(ledger) == bank


@pytest.mark.parametrize("choice", ["review", "skip", "include"])
def test_every_further_line_is_the_first(tmp_path: Path, choice: str) -> None:
    assert _seen(tmp_path, _transfer(), [_row()] * 3, choice) == [HELD, AGAIN, AGAIN]
    assert _seen(tmp_path, "", [_row()] * 3, choice) == [NEW, AGAIN, AGAIN]


def test_two_transfers_each_listed_twice(tmp_path: Path) -> None:
    body = _transfer() + _transfer("06", "T2")
    rows = [_row(), _row("T2", "06")]

    assert _seen(tmp_path, body, rows * 2) == [HELD, HELD, AGAIN, ("duplicate", 2)]
    assert _seen(tmp_path, body, [rows[0], *rows, rows[1]]) == [HELD, AGAIN, HELD, ("duplicate", 3)]


@pytest.mark.parametrize("choice", ["skip", "include"])
@pytest.mark.parametrize("first", [_transfer(), _transfer(ref="C-1"), _typed()], ids=["shared", "own", "typed"])
def test_a_line_listed_again_leaves_the_next_transfer_to_its_own_row(tmp_path: Path, first: str, choice: str) -> None:
    """A day from the second transfer like the row that is its other side, and listed before it."""
    body = first + _transfer("06", "C-9")
    line, side = _row(), _row("S-9", "07", "FROM SAVINGS")

    assert _seen(tmp_path / "once", body, [line, side], choice) == [HELD, HELD]
    assert _seen(tmp_path / "twice", body, [line, line, side], choice) == [HELD, AGAIN, HELD]


def test_a_row_held_back_for_another_reason_is_remembered_too(tmp_path: Path) -> None:
    typed = _seen(tmp_path / "typed", _typed(), [_row(), _row()])
    reused = _seen(tmp_path / "ledger", _typed("25", '  bank_id: "T1"\n'), [_row(), _row()])
    here = _seen(tmp_path / "export", "", [_row(), _row(day="20"), _row(), _row(day="20")])

    assert typed == reused == [HELD, AGAIN]
    assert here == [NEW, ("possible_duplicate", 1), AGAIN, ("duplicate", 2)]


def test_a_row_to_an_unopened_account_is_blocked_once(tmp_path: Path) -> None:
    lines = [_row(account="Expenses:Nowhere")] * 2

    assert _seen(tmp_path / "new", "", lines) == [("blocked", None), AGAIN]
    # Not written, so its account does not matter: the second line used to block the import.
    assert _seen(tmp_path / "side", _transfer(), lines) == [HELD, AGAIN]


def test_what_the_ledger_says_of_the_id_it_says_of_both_rows(tmp_path: Path) -> None:
    held = _files(tmp_path / "same", _typed(meta='  bank_id: "T1"\n'), [_row(), _row()])
    changed = _files(tmp_path / "changed", _typed(meta='  bank_id: "T1"\n'), [_row(amount="60.00")] * 2)

    assert [row["reason"] for row in _answer(*held)["rows"]] == ["import-id bank:T1 is already in the ledger."] * 2
    assert [row["status"] for row in _answer(*changed)["rows"]] == ["conflict"] * 2
    # And of a row that disagrees with an earlier one, as each needs the fix.
    assert _seen(tmp_path / "export", "", [_row(), *[_row(amount="60.00")] * 2]) == [NEW, *[("conflict", 1)] * 2]


@pytest.mark.parametrize(
    "other",
    [
        _row("T9"),
        _row(day="06"),
        _row(amount="60.00"),
        _row(text="BIRTHDAY GIFT"),
    ],
    ids=["another reference", "another date", "another amount", "another text"],
)
@pytest.mark.parametrize("lines", [1, 2])
def test_a_row_that_shares_less_is_another_payment_beside_the_transfer(tmp_path: Path, other: str, lines: int) -> None:
    """One is the transfer's other side; the row beside it is written, as before (w5/821, w5/882, w5/976)."""
    expected = [HELD, *[AGAIN] * (lines - 1), NEW]

    assert _seen(tmp_path, _transfer(), [_row()] * lines + [other]) == expected


def test_a_line_listed_again_after_another_amount_is_no_conflict(tmp_path: Path) -> None:
    assert _seen(tmp_path, _transfer(), [_row(), _row(amount="60.00"), _row()]) == [HELD, NEW, AGAIN]


def test_equal_rows_without_a_reference_are_separate_payments(tmp_path: Path) -> None:
    assert _seen(tmp_path, _transfer(), [_row(""), _row("")]) == [HELD, NEW]
    assert _seen(tmp_path, _transfer(), [_row(""), _row(""), _row("")]) == [HELD, NEW, ("possible_duplicate", 2)]


def test_without_a_transfer_a_shared_reference_answers_as_before(tmp_path: Path) -> None:
    ledger, source = _files(tmp_path, "", [_row(), _row(day="06"), _row(amount="60.00"), _row(text="Xfer (tidy)")])

    rows = _answer(ledger, source)["rows"]

    assert [row["status"] for row in rows] == ["new", "possible_duplicate", "conflict", "duplicate"]
    assert rows[1]["reason"].endswith(REUSED)
    assert rows[2]["reason"] == "Stable ID bank:T1 repeats row 1 of this import with different transaction data."
    assert rows[3]["reason"] == REPEATS.format(1)


def test_two_transfers_of_one_day_and_reference_are_two_lines(tmp_path: Path) -> None:
    """The ledger tells the two lines apart, so the deposit beside them is no transfer's side."""
    body = _transfer(text="First") + _transfer(text="Second")
    deposit = _row("S-9", "06", "BIRTHDAY GIFT")

    assert _seen(tmp_path, body, [_row(), _row(), deposit]) == [HELD, HELD, NEW]
    assert _seen(tmp_path, body, [_row(), _row(), _row(), deposit]) == [HELD, HELD, AGAIN, NEW]
    # On two days they are two occurrences of the reference, and the line is one of them.
    apart = _transfer() + _transfer("09")
    assert _seen(tmp_path, apart, [_row(), _row(), _row("S-9", "09")]) == [HELD, AGAIN, HELD]


@pytest.mark.parametrize(
    ("body", "says"),
    [
        (_transfer(text="XFER"), "both carry the bank ID T1"),
        (_transfer(text="XFER", ref="bank:T1", key="import-id"), "both carry the bank ID T1"),
        (_transfer(text="XFER", key="fitid"), "both carry the bank ID T1"),
        (_transfer(text="XFER", ref="T2"), "their bank IDs differ, which does not rule out a duplicate"),
    ],
    ids=["bank_id", "import-id", "fitid", "another"],
)
def test_the_reason_compares_two_ids_before_it_says_they_differ(tmp_path: Path, body: str, says: str) -> None:
    """The row posting back to savings takes the transfer, so its words are all the first row shares with it."""
    ledger, source = _files(tmp_path, body, [_row(), _row(day="06", text="FROM SAVINGS", account="Assets:Savings")])

    first = _answer(ledger, source)["rows"][0]

    assert first["reason"] == f"Date, narration and source amount match; {says}."


IMPORTER = '''import datetime, json
from decimal import Decimal

from beancount.core import data
from beancount.core.amount import Amount


class Bank:
    """Rows as JSON: their metadata, and a counter price or a duplicate mark when they have one."""

    name = "bank"

    def identify(self, path):
        return True

    def account(self, path):
        return "Assets:Bank"

    def extract(self, path, existing=None):
        rows = []
        for line, row in enumerate(json.loads(open(path).read()), start=1):
            meta = data.new_metadata(path, line)
            meta.update(row)
            rate = Amount(Decimal(meta.pop("rate")), "USD") if "rate" in row else None
            legs = [data.Posting("Assets:Bank", Amount(Decimal(50), "USD"), None, None, None, None),
                    data.Posting("Expenses:Uncategorized", Amount(Decimal(-50), "USD"), None, rate, None, None)]
            rows.append(data.Transaction(meta, datetime.date(2026, 1, 5), "*", None, "XFER", frozenset(), frozenset(),
                                         legs))
        return rows


CONFIG = [Bank()]
'''
HASHED = "csv:sha256:0123456789abcdef"


@pytest.mark.parametrize(
    ("first", "second", "expected"),
    [
        ({"import-id": "bank:T1"}, {"import-id": "bank:T1"}, AGAIN),
        ({"import-id": "4711"}, {"import-id": "4711"}, AGAIN),
        ({"bank_id": "T1"}, {"import-id": "bank:T1"}, AGAIN),
        ({"import-id": "L1", "bank_id": "T1"}, {"import-id": "L2", "bank_id": "T1"}, AGAIN),
        ({"bank_id": "r\u00e9f"}, {"bank_id": "re\u0301f"}, AGAIN),
        ({"bank_id": 7}, {"bank_id": "7"}, AGAIN),
        ({"import-id": HASHED}, {"import-id": HASHED}, AGAIN),
        # A reference is one payment at any time; an ID hashed from the row's text is not (w1/416).
        ({"bank_id": "T1", "time": "09:15"}, {"bank_id": "T1", "time": "15:30"}, AGAIN),
        ({"import-id": HASHED, "time": "09:15"}, {"import-id": HASHED, "time": "15:30"}, NEW),
        ({"__duplicate__": True, "bank_id": "T1"}, {"bank_id": "T1"}, AGAIN),
        ({"import-id": "L1"}, {"import-id": "L2"}, NEW),
        ({}, {}, NEW),
    ],
)
def test_a_python_importers_rows_are_judged_alike(
    tmp_path: Path, first: dict[str, Any], second: dict[str, Any], expected: tuple[str, int | None]
) -> None:
    ledger, source = _files(tmp_path, _transfer(), [])
    (tmp_path / "bank_config.py").write_text(IMPORTER)
    source.write_text(json.dumps([first, second]))

    rows = _answer(ledger, source, config=tmp_path / "bank_config.py", duplicates="skip")["rows"]

    assert rows[0]["status"] == "possible_duplicate"
    assert (rows[1]["status"], (rows[1]["match"] or {}).get("row")) == expected


def test_a_row_the_ledger_would_refuse_is_named_once(tmp_path: Path) -> None:
    """As a row blocked or refused later on is: the fix is at the first line."""
    ledger, source = _files(tmp_path, "", [])
    (tmp_path / "bank_config.py").write_text(IMPORTER)
    source.write_text(json.dumps([{"bank_id": "T1", "rate": 2}] * 2))

    rows = _answer(ledger, source, config=tmp_path / "bank_config.py")["rows"]

    assert [row["status"] for row in rows] == ["invalid", "duplicate"]


def test_a_row_merged_by_hand_is_remembered_by_its_other_id(tmp_path: Path) -> None:
    """The transfer holds the first row's `import-id`, which the second does not carry."""
    merged = _transfer(ref="C-1").replace("  Assets:Savings", '  import-id-2: "L1"\n  Assets:Savings')
    ledger, source = _files(tmp_path, merged, [])
    (tmp_path / "bank_config.py").write_text(IMPORTER)
    source.write_text(json.dumps([{"import-id": "L1", "bank_id": "T1"}, {"import-id": "L2", "bank_id": "T1"}]))

    rows = _answer(ledger, source, config=tmp_path / "bank_config.py")["rows"]

    assert [row["reason"] for row in rows] == ["import-id L1 is already in the ledger.", REPEATS.format(1)]


def test_an_ofx_statement_that_lists_a_fitid_twice(
    tmp_path: Path, bea_config_dir: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    ledger, _ = _files(tmp_path, _transfer(key="fitid"), [])
    line = "<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260105<TRNAMT>50.00<FITID>T1<NAME>XFER</STMTTRN>\n"
    source = tmp_path / "bank.qfx"
    source.write_text(_QFX.format(rows=line * 2))

    result = runner.invoke(
        app, ["--json", "--file", str(ledger), "import", str(source), "--ofx", "--account", "Assets:Bank"]
    )

    assert result.exit_code == 0, result.output
    rows = json.loads(result.stdout)["data"]["rows"]
    assert [row["status"] for row in rows] == ["possible_duplicate", "duplicate"]
    assert rows[1]["reason"] == REPEATS.format(1)

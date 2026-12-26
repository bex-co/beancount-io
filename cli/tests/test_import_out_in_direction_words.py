"""`bea import` reads Wise's OUT/IN and Alipay's and WeChat Pay's 支出/收入 as directions (w1/623).

These exports give unsigned amounts and say each row's direction in another
column: Wise's `Direction` holds `OUT`/`IN`, and Alipay's and WeChat Pay's
`收/支` holds `支出`/`收入`. `direction=` knew only DEBIT/CREDIT, D/C, Dr/Cr
and Af/Bij, and so did the check that refuses an unmapped direction column,
so bea read the amount, ignored the column, and wrote every payment as money
in with exit 0. Now `direction=` reads those words, and the unmapped column
is refused: `支出`/`收入` under any header, `OUT`/`IN` under a header shaped
like a direction column, so a Note column of In/Out is left alone. A row
that has no direction (`NEUTRAL`, `不计收支`, `/`) is refused by row under
`direction=`, and does not clear the column of the suspicion. All
rows are synthetic, under the headers as publicly described.
"""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import pytest

from bea_engine import csv_mapper as engine
from tests.test_import_amount_header_currency import _text_run
from tests.test_import_source_facts import _bea, _written

VALIDATOR = Path(__file__).resolve().parents[2] / "dashboard/src/features/importer/utils/csv-validator.ts"
LEDGER = (
    'option "operating_currency" "EUR"\n2026-01-01 open Assets:Wise EUR\n2026-01-01 open Expenses:Uncategorized EUR\n'
)
OUT_IN = "Date,Description,Amount,Direction\n2026-01-15,Rent Jan,99.50,OUT\n2026-01-16,Salary,2000.00,IN\n"
CHINESE = "日期,描述,金额,收/支\n2026-01-15,房租,99.50,支出\n2026-01-16,工资,2000.00,收入\n"
FILES = {
    "in-out.csv": (OUT_IN, "date=Date,amount=Amount,narration=Description", "Direction", "OUT"),
    "zh.csv": (CHINESE, "date=日期,amount=金额,narration=描述", "收/支", "支出"),
}
WORDS = "DEBIT/CREDIT, D/C, Dr/Cr, Af/Bij, OUT/IN, 支出/收入, Soll/Haben, S/H"


def _book(tmp_path: Path, name: str, body: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    (tmp_path / name).write_text(body, encoding="utf-8")
    return ledger


def _import(tmp_path: Path, name: str, *args: str) -> subprocess.CompletedProcess[str]:
    return _bea(tmp_path, "import", name, "--account", "Assets:Wise", *args)


def _amounts(result: subprocess.CompletedProcess[str]) -> list[str]:
    assert result.returncode == 0, result.stderr or result.stdout
    return [row["amount"] for row in json.loads(result.stdout)["data"]["rows"]]


def _error(result: subprocess.CompletedProcess[str]) -> str:
    assert result.returncode == 2, result.stdout
    message: str = json.loads(result.stderr)["error"]["message"]
    return message


@pytest.mark.parametrize("mapping", ["inferred", "auto", "explicit"])
@pytest.mark.parametrize("name", FILES)
def test_an_unmapped_out_in_column_is_refused_naming_it(tmp_path: Path, name: str, mapping: str) -> None:
    body, spec, column, word = FILES[name]
    ledger = _book(tmp_path, name, body)
    before = ledger.read_bytes()
    args = {"inferred": [], "auto": ["--csv", "auto"], "explicit": ["--csv", spec]}[mapping]

    # Twice: the refusal remembers nothing, so the second run is refused alike.
    for _ in range(2):
        message = _error(_import(tmp_path, name, *args, "--apply"))

        assert f"Column {column!r} looks like a direction column ({word!r}, ...)" in message
        assert f"Add direction={column} to the --csv mapping ({WORDS})." in message
        assert ledger.read_bytes() == before

    text = _text_run(tmp_path, "import", name, "--account", "Assets:Wise", *args)
    assert text.returncode == 2, text.stdout
    assert f"Add direction={column} to the --csv mapping" in " ".join(text.stderr.split())
    assert ledger.read_bytes() == before


@pytest.mark.parametrize("name", FILES)
def test_direction_reads_out_in_and_the_chinese_words(tmp_path: Path, name: str) -> None:
    body, spec, column, _word = FILES[name]
    _book(tmp_path, name, body)
    mapping = f"{spec},direction={column}"

    assert _amounts(_import(tmp_path, name, "--csv", mapping)) == ["-99.50 EUR", "2000.00 EUR"]
    preview = _text_run(tmp_path, "import", name, "--account", "Assets:Wise", "--csv", mapping)
    assert preview.returncode == 0, preview.stderr
    assert re.search(r"-99\.50 EUR.*\n.*2000\.00 EUR", preview.stdout)

    assert _written(_import(tmp_path, name, "--csv", mapping, "--apply")) == 2
    balance = _text_run(tmp_path, "balance", "Wise")
    assert balance.returncode == 0, balance.stderr
    assert re.search(r"Wise\s+1,900\.50 EUR", balance.stdout), balance.stdout
    assert _bea(tmp_path, "check").returncode == 0


def test_in_out_under_a_header_that_names_no_direction_imports_as_before(tmp_path: Path) -> None:
    _book(
        tmp_path,
        "note.csv",
        "Date,Description,Amount,Note\n2026-01-15,Rent Jan,99.50,Out\n2026-01-16,Salary,2000.00,In\n",
    )

    result = _import(tmp_path, "note.csv")

    assert _amounts(result) == ["99.50 EUR", "2000.00 EUR"]
    assert [row["narration"] for row in json.loads(result.stdout)["data"]["rows"]] == ["Rent Jan", "Salary"]


@pytest.mark.parametrize(
    ("header", "words", "neutral"),
    [
        ("Direction", ("OUT", "IN"), "NEUTRAL"),
        ("收/支", ("支出", "收入"), "不计收支"),
        ("收/支", ("支出", "收入"), "/"),
    ],
)
def test_a_neutral_row_is_refused_by_row_and_does_not_clear_the_column(
    tmp_path: Path, header: str, words: tuple[str, str], neutral: str
) -> None:
    ledger = _book(
        tmp_path,
        "bank.csv",
        f"Date,Description,Amount,{header}\n"
        f"2026-01-15,Rent Jan,99.50,{words[0]}\n"
        f"2026-01-16,Salary,2000.00,{words[1]}\n"
        f"2026-01-17,Own transfer,10.00,{neutral}\n",
    )
    before = ledger.read_bytes()

    unmapped = _error(_import(tmp_path, "bank.csv"))
    assert f"Column {header!r} looks like a direction column ({words[0]!r}, ...)" in unmapped

    mapped = _error(
        _import(tmp_path, "bank.csv", "--csv", f"date=Date,amount=Amount,narration=Description,direction={header}")
    )
    assert f"Row 3 (line 4): {neutral!r} in column {header!r} says neither money out nor money in" in mapped
    assert f"write {words[0]} in that cell if the amount left Assets:Wise or {words[1]} if it came in" in mapped
    assert ledger.read_bytes() == before


def test_a_column_of_only_neutral_words_is_no_direction_column(tmp_path: Path) -> None:
    _book(
        tmp_path,
        "bank.csv",
        "Date,Description,Amount,Direction\n2026-01-15,Fee,1.50,NEUTRAL\n2026-01-16,Fee,2.50,NEUTRAL\n",
    )

    assert _amounts(_import(tmp_path, "bank.csv")) == ["1.50 EUR", "2.50 EUR"]


def _ts_set(source: str, name: str) -> frozenset[str]:
    found = re.search(rf"const {name} = new Set\(\s*\[(.*?)\]\s*\);", source, re.S)
    assert found is not None, f"{name} moved: point this test at it"
    return frozenset(re.findall(r'"((?:[^"\\]|\\.)*)"', re.sub(r"//[^\n]*", "", found[1])))


def test_smart_import_reads_the_engines_direction_words() -> None:
    source = VALIDATOR.read_text(encoding="utf-8")

    assert _ts_set(source, "DIRECTION_HEADERS") == engine._DIRECTION_HEADERS
    assert _ts_set(source, "DIRECTION_WORDS") == engine._DIRECTION_WORDS
    assert _ts_set(source, "FULL_DIRECTION_WORDS") == engine._FULL_DIRECTION_WORDS
    assert _ts_set(source, "NEUTRAL_DIRECTION_WORDS") == engine._NEUTRAL_DIRECTION_WORDS

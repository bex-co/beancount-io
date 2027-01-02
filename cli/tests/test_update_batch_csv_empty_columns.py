"""A batch-update CSV mapping may have empty columns, as a spreadsheet saves them (w1/810).

A sheet keeps its width after the notes beside the mapping are cleared, so each
line of its CSV has one separator more. `id,account,flag,` was refused as
`unknown column ''`, and a comma more in the rows alone as `more values than
headers`. Nothing is in such a column; where something is, the mapping stays
refused and the message says where.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from tests.test_update_batch import LEDGER, _ledger
from tests.test_update_batch_csv_delimiters import COMMA, _invoke

SEPARATORS = {"comma": ",", "semicolon": ";", "tab": "\t", "pipe": "|"}

# `,` stands for the separator. Each says what COMMA says.
EMPTY = {
    "last": "id,account,flag,\r\naaa,Expenses:Groceries,*,\r\nbbb,Expenses:Dining,*,\r\n",
    "three-last": "id,account,flag,,,\naaa,Expenses:Groceries,*,,,\nbbb,Expenses:Dining,*,,,\n",
    "first": ",id,account,flag\n,aaa,Expenses:Groceries,*\n,bbb,Expenses:Dining,*\n",
    "between": "id,,account,flag\naaa,,Expenses:Groceries,*\nbbb,,Expenses:Dining,*\n",
    "everywhere": ",id,,account,,flag,\n,aaa,,Expenses:Groceries,,*,\n,bbb,,Expenses:Dining,,*,\n",
    "header-only": "id,account,flag,,\naaa,Expenses:Groceries,*\nbbb,Expenses:Dining,*\n",
    "rows-only": "id,account,flag\naaa,Expenses:Groceries,*,\nbbb,Expenses:Dining,*,,,\n",
    "quoted": '"id","account","flag",""\n"aaa","Expenses:Groceries","*",""\n"bbb","Expenses:Dining","*",""\n',
    "blanks": 'id,account,flag,  ,"\n"\naaa,Expenses:Groceries,*,\u00a0,"\r\n"\nbbb,Expenses:Dining,*, ,\n',
    "blank-rows": ",,,\nid,account,flag,\n,,,\naaa,Expenses:Groceries,*,\n\nbbb,Expenses:Dining,*,\n,,,\n,,,\n",
}


@pytest.mark.parametrize("form", list(EMPTY))
@pytest.mark.parametrize("separator", list(SEPARATORS))
def test_an_empty_column_is_passed_over(tmp_path: Path, form: str, separator: str) -> None:
    (tmp_path / "plain").mkdir()
    (tmp_path / "saved").mkdir()
    control_ledger = _ledger(tmp_path / "plain")
    ledger = _ledger(tmp_path / "saved")
    control = _invoke(control_ledger, tmp_path / "comma.csv", COMMA, stdin=False, json_output=False, apply=True)
    assert control.exit_code == 0, control.output
    body = EMPTY[form].replace(",", SEPARATORS[separator])

    result = _invoke(ledger, tmp_path / "saved.csv", body, stdin=False, json_output=False, apply=True)

    assert result.exit_code == 0, result.output
    assert "Updated 2 of 2 transactions" in result.output
    assert ledger.read_text() == control_ledger.read_text() != LEDGER


@pytest.mark.parametrize("separator", list(SEPARATORS))
def test_one_named_column_beside_an_empty_one_splits_on_its_separator(tmp_path: Path, separator: str) -> None:
    """Trimmed, `id<TAB>` is a known name under the comma too; the id then kept the tab and matched nothing."""
    ledger = _ledger(tmp_path)
    body = "id,\naaa,\n".replace(",", SEPARATORS[separator])

    result = _invoke(ledger, tmp_path / "map.csv", body, stdin=False, json_output=True, apply=False)

    assert [row["id"] for row in json.loads(result.output)["data"]["rows"]] == ["aaa"]


# The sheet's own row number: blank rows count, as they do on the screen.
STRAY = {
    "under-an-empty-heading": (
        "id,account,flag,\naaa,Expenses:Groceries,*,\nbbb,Expenses:Dining,*,ask Ann\n",
        "row 3 (the headings are row 1) has 'ask Ann' in column 4, which has no heading; clear that column. ",
    ),
    "between": (
        "id,,account\naaa,Ann,Expenses:Groceries\nbbb,,Expenses:Dining\n",
        "row 2 (the headings are row 1) has 'Ann' in column 2, which has no heading; "
        "name that column flag, or clear that column. ",
    ),
    "after-blank-rows": (
        ",,,\nid,account,flag,\n,,,\n\naaa,Expenses:Groceries,*,\nbbb,Expenses:Dining,*,ask Ann\n",
        "row 6 (the headings are row 2) has 'ask Ann' in column 4, which has no heading; clear that column. ",
    ),
    "on-a-row-of-its-own": (
        "id,account,flag,\naaa,Expenses:Groceries,*,\n,,,ask Ann\n",
        "row 3 (the headings are row 1) has 'ask Ann' in column 4, which has no heading; clear that column. ",
    ),
    "beyond-the-last-heading": (
        "id,account,flag\naaa,Expenses:Groceries,*\nbbb,Expenses:Dining,*,,ask Ann\n",
        "row 3 (the headings are row 1) has 'ask Ann' in column 5, which has no heading; "
        "clear that column, or put quotes around a value that holds ','. ",
    ),
    "a-heading-left-out": (
        "id,account\naaa,Expenses:Groceries,*\n",
        "row 2 (the headings are row 1) has '*' in column 3, which has no heading; "
        "name that column flag, or clear that column, or put quotes around a value that holds ','. ",
    ),
    "a-long-value": (
        f"id,account,flag,\naaa,Expenses:Groceries,*,{'Ann ' * 40}\n",
        f"has '{'Ann ' * 9}A...' in column 4, which has no heading; ",
    ),
}


@pytest.mark.parametrize("case", list(STRAY))
@pytest.mark.parametrize("apply", [False, True], ids=["preview", "apply"])
def test_a_value_under_no_heading_is_refused_with_its_place(tmp_path: Path, case: str, apply: bool) -> None:
    ledger = _ledger(tmp_path)
    body, said = STRAY[case]

    result = _invoke(ledger, tmp_path / "map.csv", body, stdin=False, json_output=True, apply=apply)

    assert result.exit_code == 2, result.output
    message = json.loads(result.output)["error"]["message"]
    assert said in message
    assert message.endswith("Nothing was written.")
    assert ledger.read_text() == LEDGER


@pytest.mark.parametrize("separator", list(SEPARATORS))
@pytest.mark.parametrize(
    ("header", "said"),
    [
        ("id,acount,flag,", "has unknown column 'acount'; use id, account, flag."),
        (",id,,Notes", "has unknown column 'Notes'; use id, account, flag."),
        ("id,,ID,", "repeats column 'id'; give each column once. Nothing was written."),
        (",account,flag,", "needs an 'id' column; use id, account, flag."),
    ],
    ids=["misspelt", "other", "doubled", "no-id"],
)
def test_a_wrong_heading_beside_an_empty_column_is_still_refused(
    tmp_path: Path, header: str, said: str, separator: str
) -> None:
    ledger = _ledger(tmp_path)
    body = f"{header}\naaa,Expenses:Groceries,*,\n".replace(",", SEPARATORS[separator])

    result = _invoke(ledger, tmp_path / "map.csv", body, stdin=False, json_output=True, apply=True)

    assert result.exit_code == 2, result.output
    assert said in json.loads(result.output)["error"]["message"]
    assert ledger.read_text() == LEDGER

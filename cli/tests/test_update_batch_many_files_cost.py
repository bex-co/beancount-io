"""A sound batch loads the ledger as often for many files as for two (w1/661).

The preview loaded the whole ledger once per file touched, and `--apply` once
more per file. The batch is now tried whole, but only where every check reads
one file's edits at most: the files are written one by one, and a stop between
two must leave a ledger `bea check` passes. These tests count loads.
"""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any
from unittest import mock

import pytest

from bea_engine import managed_load, protocol
from bea_engine.ledger import reader, updating
from bea_engine.ledger import write as ledger_write

OPENS = "".join(
    f"2020-01-01 open {account}\n"
    for account in ("Assets:Checking", "Assets:Stock", "Expenses:Uncategorized", "Expenses:Food", "Expenses:Home")
)


def _entry(name: str, posting: str = "Expenses:Uncategorized  5.00 USD", day: int = 2) -> str:
    return f'2021-01-{day:02d} ! "Shop {name}"\n  import-id: "{name}"\n  {posting}\n  Assets:Checking\n'


def _ledger(tmp_path: Path, files: list[str], root: str = "") -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(root + OPENS + 'include "m/*.bean"\n')
    (tmp_path / "m").mkdir()
    for number, text in enumerate(files):
        (tmp_path / "m" / f"{number:02d}.bean").write_text(text)
    return ledger


def _rows(count: int, account: str = "Expenses:Uncategorized=Expenses:Food") -> list[dict[str, str]]:
    return [{"id": f"n{number}", "account": account, "flag": "*"} for number in range(count)]


@pytest.fixture
def loads(monkeypatch: pytest.MonkeyPatch) -> Iterator[mock.Mock]:
    counted = mock.Mock(wraps=managed_load.load_file)
    monkeypatch.setattr(managed_load, "load_file", counted)
    yield counted


def _answer(ledger: Path, rows: list[dict[str, str]], *, apply: bool = False, **options: Any) -> dict[str, Any]:
    reader.forget_source_lines()
    return updating.answer(ledger, "transactions", {"rows": rows}, apply=apply, **options)


def _statuses(data: dict[str, Any]) -> list[str]:
    return [row["status"] for row in data["rows"]]


@pytest.mark.parametrize(
    "root",
    [
        "",
        'plugin "beancount.plugins.auto_accounts"\nplugin "beancount.plugins.implicit_prices"\n',
        "2021-02-01 balance Assets:Checking  0.00 USD\n",
    ],
    ids=["plain", "entrywise-plugins", "assertion-no-edit-moves"],
)
@pytest.mark.parametrize("count", [2, 12])
def test_a_sound_batch_loads_the_ledger_twice_whatever_its_files(
    tmp_path: Path, loads: mock.Mock, count: int, root: str
) -> None:
    root = root.replace("0.00", f"{-5 * count}.00")
    ledger = _ledger(tmp_path, [_entry(f"n{number}") for number in range(count)], root)
    marked = tmp_path / "m" / "01.bean"
    marked.write_bytes(b"\xef\xbb\xbf" + marked.read_bytes().replace(b"\n", b"\r\n"))

    assert _answer(ledger, _rows(count))["ready"] == count
    # To plan the rows, and to judge them all.
    assert loads.call_count == 2

    loads.reset_mock()
    assert _answer(ledger, _rows(count), apply=True)["written"] == count
    assert loads.call_count == 2
    assert all("Expenses:Food" in file.read_text() for file in (tmp_path / "m").iterdir())


def test_apply_does_not_load_again_what_judging_file_by_file_accepted(tmp_path: Path, loads: mock.Mock) -> None:
    # `nounused` reads the whole ledger, so each file is judged in its turn, once.
    ledger = _ledger(
        tmp_path,
        [_entry(f"n{number}") for number in range(4)]
        + [_entry("used", "Expenses:Uncategorized  1.00 USD") + _entry("home", "Expenses:Home  1.00 USD")]
        + ["2021-01-01 close Assets:Stock\n" + _entry("food", "Expenses:Food  1.00 USD")],
        'plugin "beancount.plugins.nounused"\n',
    )
    (tmp_path / "m" / "stock.bean").write_text(
        '2020-06-01 * "Stock"\n  Assets:Stock  1.00 USD\n  Assets:Checking\n'
        '2020-06-02 * "Stock"\n  Assets:Stock  -1.00 USD\n  Assets:Checking\n'
    )

    assert _answer(ledger, _rows(4), apply=True)["written"] == 4

    assert loads.call_count == 1 + 4


def test_one_bad_row_is_the_only_one_rejected(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, [_entry(f"n{number}") for number in range(5)])
    rows = _rows(5)
    rows[2]["account"] = "Expenses:Typo"

    data = _answer(ledger, rows)

    assert _statuses(data) == ["ok", "ok", "rejected", "ok", "ok"]
    assert data["rows"][2]["reason"] == "Row 3: The change would leave the ledger invalid."
    with pytest.raises(protocol.LedgerError, match="Updated 4 of 5 transactions; 1 row was rejected"):
        _answer(ledger, rows, apply=True)


SWAP = [
    {"id": "n0", "account": "Expenses:Food=Expenses:Home"},
    {"id": "n1", "account": "Expenses:Home=Expenses:Food"},
]
FOOD, HOME = "Expenses:Food  5.00 USD", "Expenses:Home  5.00 USD"


@pytest.mark.parametrize(
    ("root", "files", "rows"),
    [
        pytest.param(
            "2021-02-01 balance Expenses:Food  5.00 USD\n", [_entry("n0", FOOD), _entry("n1", HOME)], SWAP, id="balance"
        ),
        pytest.param(
            "2020-02-01 pad Expenses:Food Assets:Checking\n2021-02-01 balance Expenses:Food  10.00 USD\n",
            [_entry("n0"), _entry("n1", FOOD)],
            [
                {"id": "n0", "account": "Expenses:Uncategorized=Expenses:Food"},
                {"id": "n1", "account": "Expenses:Food=Expenses:Home"},
            ],
            id="pad-left-unused",
        ),
        pytest.param(
            'plugin "beancount.plugins.nounused"\n'
            '2020-02-01 * "Used"\n  Assets:Stock  1.00 USD\n  Expenses:Uncategorized\n',
            [_entry("n0", FOOD), _entry("n1", HOME)],
            SWAP,
            id="plugin",
        ),
        pytest.param(
            "",
            # Each amount takes the currency its account holds, so Food must hold one by then.
            [
                _entry("n0", FOOD) + '2021-01-09 * "Refund"\n  Expenses:Food  -1.00\n  Assets:Checking  1.00\n',
                _entry("n1", HOME),
            ],
            SWAP,
            id="currency-the-account-holds",
        ),
        pytest.param(
            "",
            [
                _entry("n0", "Expenses:Food  1 HOOL {5.00 USD}")
                + '2021-01-01 * "Other lot"\n  Expenses:Food  1 HOOL {9.00 USD}\n  Assets:Checking\n'
                + '2021-01-09 * "Sale"\n  Expenses:Food  -1 HOOL {5.00 USD}\n  Assets:Checking\n',
                _entry("n1", "Expenses:Home  1 HOOL {5.00 USD}"),
            ],
            SWAP,
            id="lot",
        ),
    ],
)
def test_edits_that_only_offset_each_other_across_files_never_leave_an_invalid_ledger(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, root: str, files: list[str], rows: list[dict[str, str]]
) -> None:
    ledger = _ledger(tmp_path, files, root)
    assert managed_load.load_file(ledger)[1] == []
    left: list[list[Any]] = []
    real = ledger_write.replace_checked

    def replace_then_check(*args: Any) -> None:
        real(*args)
        reader.forget_source_lines()
        left.append(managed_load.load_file(ledger)[1])

    monkeypatch.setattr(ledger_write, "replace_checked", replace_then_check)
    preview = _answer(ledger, rows)
    # The first file's edit alone breaks the ledger, so a stop after it would leave that.
    assert _statuses(preview)[0] == "rejected"
    with pytest.raises(protocol.LedgerError) as caught:
        _answer(ledger, rows, apply=True)

    assert caught.value.result is not None
    assert _statuses(caught.value.result) == _statuses(preview)
    assert all(errors == [] for errors in left)

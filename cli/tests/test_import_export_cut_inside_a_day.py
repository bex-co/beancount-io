"""An entry that a row of the import is by its bank ID is no other row's possible duplicate (w1/760).

A download ends at the hour it is made, so the next one starts with sales the
ledger has. With one price in the shop, the day's new sales were held as the
one that the same file lists under the entry's own ID. `--duplicates skip`,
which a payout in the file needed, lost them with exit 0.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from itertools import permutations
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app
from tests.conftest import OfxRow, write_ofx
from tests.test_import_equal_rows_with_ids import (
    CHOICES,
    DIFFER,
    IMPORTER,
    MAPPING,
    _answer,
    _balances,
    _files,
    _sale,
    _transfer,
)

runner = CliRunner()

WRITTEN = re.compile(r'bank_id: "(.*)"')


def _entry(ref: str, *more: str, day: str = "05", text: str = "SALE", account: str = "Income:Sales") -> str:
    """A sale the ledger has under the ID the shop gave it."""
    meta = [f'import-id: "bank:{ref}"', f'bank_id: "{ref}"', *more] if ref else [*more]
    lines = "".join(f"  {line}\n" for line in meta)
    return f'\n2026-02-{day} * "{text}"\n{lines}  Assets:Shop   9.00 USD\n  {account}  -9.00 USD\n'


def _statuses(folder: Path, body: str, rows: list[str], choice: str = "review", **settings: Any) -> list[str]:
    """`dup`, `held` or `new` for each row."""
    answer = _answer(*_files(folder, body, rows), duplicates=choice, **settings)
    return [
        {"duplicate": "dup", "possible_duplicate": "held"}.get(row["status"], row["status"]) for row in answer["rows"]
    ]


def _reasons(folder: Path, body: str, rows: list[str]) -> list[str | None]:
    return [row["reason"] for row in _answer(*_files(folder, body, rows))["rows"]]


def _held_at(folder: Path, body: str, rows: list[str]) -> list[str | None]:
    """The bank ID, or else the first line, of the entry each row is held as."""
    entries = [
        (row["match"] or {}).get("entry") if row["status"] == "possible_duplicate" else None
        for row in _answer(*_files(folder, body, rows))["rows"]
    ]
    return [entry and next(iter(WRITTEN.findall(entry)), entry.splitlines()[0]) for entry in entries]


@pytest.mark.parametrize(("choice", "payouts"), [("skip", 1), ("include", 2)])
def test_the_next_download_starts_with_the_day_the_last_one_ended_in(tmp_path: Path, choice: str, payouts: int) -> None:
    ledger, first = _files(tmp_path, _transfer("18.00", "08"), [_sale("T1")])
    _answer(ledger, first, duplicates="skip", apply=True)
    second = tmp_path / "second.csv"
    second.write_text(first.read_text() + f"{_sale('T2')}\n{_sale('P1', '07', 'PAYOUT', '-18.00')}\n")

    rows = _answer(ledger, second, duplicates=choice, apply=True)["rows"]

    assert [row["status"] for row in rows] == ["duplicate", "new", "possible_duplicate"]
    assert (rows[1]["reason"], rows[1]["match"]) == (None, None)
    assert rows[2]["reason"].startswith("A transfer from Assets:Bank dated 1 day later already posts -18.00 USD")
    left = Decimal("18.00") * (payouts - 1)
    assert _balances(ledger)["Income:Sales"] == Decimal("-18.00") + left
    assert _balances(ledger)["Assets:Shop"] == -left
    again = _answer(ledger, second, duplicates="skip")["rows"]
    assert [row["status"] for row in again[:2]] == ["duplicate", "duplicate"]


def test_apply_asks_for_no_choice(tmp_path: Path, bea_config_dir: Path) -> None:
    ledger, source = _files(tmp_path, _entry("T1"), [_sale("T1"), _sale("T2"), _sale("T3")])
    command = ["--json", "--file", str(ledger), "import", str(source), "--csv", MAPPING, "--account", "Assets:Shop"]

    applied = runner.invoke(app, [*command, "--default-account", "Income:Sales", "--apply"])

    assert applied.exit_code == 0, applied.output
    data = json.loads(applied.stdout)["data"]
    assert (data["written"], data["duplicates"], data["possible_duplicates"]) == (2, 1, 0)
    assert WRITTEN.findall(ledger.read_text()) == ["T1", "T2", "T3"]


@pytest.mark.parametrize(
    "downloads",
    [[(0, 2), (0, 5), (3, 8), (6, 12)], [(8, 12), (2, 9), (0, 3)]],
    ids=["each starts with the day the last one ended in", "newer ones first, starting inside a day"],
)
def test_downloads_cut_inside_days_book_each_sale_once(tmp_path: Path, downloads: list[tuple[int, int]]) -> None:
    """Three sales a day at one price."""
    sales = [_sale(f"T{day}{number}", f"0{day}") for day in (5, 6, 7, 8) for number in (1, 2, 3)]
    ledger, _ = _files(tmp_path, "", [])

    for number, (first, end) in enumerate(downloads):
        _, source = _files(tmp_path / str(number), "", sales[first:end])
        _answer(ledger, source, duplicates="skip", apply=True)

    assert sorted(WRITTEN.findall(ledger.read_text())) == sorted(sale.rsplit(",", 1)[1] for sale in sales)


@pytest.mark.parametrize("choice", CHOICES)
@pytest.mark.parametrize("known", [("T1",), ("T2",), ("T1", "T3")], ids="+".join)
def test_three_equal_sales_of_which_the_ledger_has_some(tmp_path: Path, known: tuple[str, ...], choice: str) -> None:
    body = "".join(_entry(ref) for ref in known)

    for order in permutations(("T1", "T2", "T3")):
        statuses = _statuses(tmp_path, body, [_sale(ref) for ref in order], choice)
        assert statuses == ["dup" if ref in known else "new" for ref in order], order


@pytest.mark.parametrize(
    "entry",
    [
        _entry("T1", account="Income:Sales:Web"),
        _entry("T1", text="Tidied"),
        _entry("T1", day="06"),
        _entry("T1", 'import-id-2: "bank:T9"'),
        '\n2026-02-05 * "SALE"\n  bank_id: "T1"\n  Assets:Shop   9.00 USD\n  Income:Sales  -9.00 USD\n',
    ],
    ids=["other account", "other text", "other day", "a second ID", "no import-id"],
)
def test_the_entry_was_edited_since(tmp_path: Path, entry: str) -> None:
    opened = "2026-01-01 open Income:Sales:Web USD\n"

    assert _statuses(tmp_path, opened + entry, [_sale("T1"), _sale("T2"), _sale("T3", "06")]) == ["dup", "new", "new"]


def test_an_entry_whose_id_no_row_has_is_still_asked_about(tmp_path: Path) -> None:
    """The bank can have given one of the rows a new ID."""
    rows = [_sale("T1"), _sale("T2"), _sale("T3")]

    alone = _reasons(tmp_path / "alone", _entry("T9"), rows)
    assert alone == [f"Date, narration and source amount match; {DIFFER}"] * 3
    for number, body in enumerate((_entry("T9") + _entry("T1"), _entry("T1") + _entry("T9"))):
        assert _held_at(tmp_path / str(number), body, rows) == [None, "T9", "T9"]
    assert _held_at(tmp_path / "typed", _entry("") + _entry("T1"), rows) == [None, *['2026-02-05 * "SALE"'] * 2]


@pytest.mark.parametrize("choice", CHOICES)
def test_a_row_without_an_id_stays_one_question(tmp_path: Path, choice: str) -> None:
    for order in permutations(("T1", "T2", "")):
        statuses = _statuses(tmp_path, _entry("T1"), [_sale(ref) for ref in order], choice)
        assert statuses == [{"T1": "dup", "T2": "new", "": "held"}[ref] for ref in order], order
    assert _statuses(tmp_path, _entry("T1"), [_sale("T1"), _sale(""), _sale("")], choice) == ["dup", "held", "held"]


@pytest.mark.parametrize("choice", CHOICES)
def test_an_id_that_another_transaction_has_too_tells_nothing(tmp_path: Path, choice: str) -> None:
    """A branch number `R`: of the row that is asked about, or of the row that the entry is."""
    other = _sale("R", "06", "ELSE")

    asked = _statuses(tmp_path, _entry("T1"), [_sale("T1"), _sale("R"), other], choice)
    owner = _statuses(tmp_path, _entry("R"), [_sale("R"), _sale("T2"), other], choice)

    assert asked[:2] == ["dup", "held"]
    assert owner[:2] == ["dup", "held"]


@pytest.mark.parametrize(
    ("entry", "expected"), [({"fitid": "F1"}, "new"), ({"bank_id": "R"}, "possible_duplicate")], ids=["own", "shared"]
)
def test_the_id_that_the_entry_has_is_the_one_that_counts(tmp_path: Path, entry: dict[str, str], expected: str) -> None:
    """The first row has an ID of its own beside a branch number; the entry can have either."""
    ((key, value),) = entry.items()
    ledger, source = _files(tmp_path, _entry("", f'{key}: "{value}"'), [])
    (tmp_path / "cut_day_two_ids.py").write_text(IMPORTER)
    rows = [{"bank_id": "R", "fitid": "F1"}, {"fitid": "F2"}, {"bank_id": "R", "fitid": "F3", "day": 6}]
    source.write_text(json.dumps(rows))

    answer = _answer(ledger, source, config=tmp_path / "cut_day_two_ids.py")

    assert [row["status"] for row in answer["rows"][:2]] == ["duplicate", expected]


@pytest.mark.parametrize(
    ("entry", "rows"),
    [
        ('bank_id: "A"', [{"bank_id": "B", "fitid": "F1"}, {"bank_id": "A", "fitid": "F1"}]),
        ('fitid: "A"\n  bank_id: "T1"', [{"bank_id": "A"}, {"bank_id": "T1"}]),
    ],
    ids=["with the row that is the entry", "with the entry"],
)
def test_a_row_that_shares_an_id_is_still_asked_about(tmp_path: Path, entry: str, rows: list[dict[str, str]]) -> None:
    ledger, source = _files(tmp_path, _entry("", entry), [])
    (tmp_path / "cut_day_shared_id.py").write_text(IMPORTER)
    source.write_text(json.dumps(rows))

    answer = _answer(ledger, source, config=tmp_path / "cut_day_shared_id.py")

    assert [row["status"] for row in answer["rows"]] == ["possible_duplicate", "duplicate"]


def test_a_line_listed_twice_is_one_sale(tmp_path: Path) -> None:
    lines = [_sale("T1"), _sale("T1"), _sale("T2"), _sale("T2")]

    assert _statuses(tmp_path / "once", _entry("T1"), lines) == ["dup", "dup", "new", "dup"]
    # A second entry under the ID is no row's of its own, so it is asked about as before.
    assert _statuses(tmp_path / "twice", _entry("T1") * 2, lines) == ["dup", "dup", "held", "dup"]


def test_an_entry_with_the_ids_of_two_rows_is_both(tmp_path: Path) -> None:
    body = _entry("T1", 'import-id-2: "bank:T2"')

    assert _statuses(tmp_path, body, [_sale("T1"), _sale("T2"), _sale("T3")]) == ["dup", "dup", "new"]


def test_an_entry_that_a_row_only_may_be_is_not_that_row(tmp_path: Path) -> None:
    """The ID is a reference used again a week later, so nothing says which transaction the entry was."""
    rows = [_sale("T1", "12"), _sale("T2")]

    assert _statuses(tmp_path / "reused", _entry("T1"), rows) == ["held", "held"]
    # So does the row whose amount is another one now; the import is refused until that is settled.
    assert _statuses(tmp_path / "amount", _entry("T1"), [_sale("T1", amount="4.00"), _sale("T2")]) == [
        "conflict",
        "held",
    ]
    # Less than a week apart it is the row, dated by hand.
    assert _statuses(tmp_path / "dated", _entry("T1"), [_sale("T1", "08"), _sale("T2")]) == ["dup", "new"]


def test_an_entry_that_a_row_without_an_id_is(tmp_path: Path) -> None:
    """Its hash says so, for a row with an ID (w1/750). Without that row, the entry can be either (w1/754)."""
    ledger, first = _files(tmp_path, "", [_sale("")])
    _answer(ledger, first, apply=True)

    for rows, expected in (
        ([_sale(""), _sale("T2")], ["duplicate", "new"]),
        ([_sale("T1"), _sale("T2")], ["possible_duplicate", "new"]),
    ):
        _, second = _files(tmp_path / "next", "", rows)
        assert [row["status"] for row in _answer(ledger, second)["rows"]] == expected


def _payouts(*refs: str) -> list[str]:
    return [_sale(ref, "06", "SHOP TRANSFER", "-9.00") for ref in refs]


OWN_PAYOUT = (
    '\n2026-02-06 * "SHOP TRANSFER"\n  import-id: "bank:P1"\n  bank_id: "P1"\n'
    "  Assets:Shop  -9.00 USD\n  Assets:Bank   9.00 USD\n"
)


@pytest.mark.parametrize("choice", CHOICES)
def test_two_equal_payouts_of_which_the_ledger_has_one(tmp_path: Path, choice: str) -> None:
    """The second one is new, or the other side of the transfer that the bank's own import wrote."""
    bank = _transfer("9.00", "07").replace("SHOP TRANSFER", "DEPOSIT")

    assert _statuses(tmp_path / "alone", OWN_PAYOUT, _payouts("P1", "P2"), choice) == ["dup", "new"]
    assert _statuses(tmp_path / "bank", OWN_PAYOUT + bank, _payouts("P1", "P2", "P3"), choice) == ["dup", "held", "new"]
    assert _held_at(tmp_path / "named", OWN_PAYOUT + bank, _payouts("P2", "P1")) == ["B7", None]


def test_a_transfer_with_the_ids_of_both_accounts_is_the_row_of_this_one(tmp_path: Path) -> None:
    merged = _transfer("9.00").replace('"B7"\n', '"B7"\n  import-id: "bank:B7"\n  import-id-2: "bank:P1"\n')

    assert _statuses(tmp_path / "both", merged, _payouts("P1", "P2")) == ["dup", "new"]
    # The bank's own ID names no row here, and a reference both banks give is no proof.
    assert _statuses(tmp_path / "bank", _transfer("9.00"), _payouts("P1", "P2")) == ["held", "held"]
    assert _statuses(tmp_path / "shared", _transfer("9.00"), _payouts("B7", "P2")) == ["held", "held"]


def test_the_day_an_entry_was_bought_on(tmp_path: Path) -> None:
    """It posted on the 6th, and the file has another sale of the 5th."""
    body = _entry("T1", "dtuser: 2026-02-05", day="06")

    assert _statuses(tmp_path / "row", body, [_sale("T1", "06"), _sale("T2")]) == ["dup", "new"]
    assert _statuses(tmp_path / "no row", body, [_sale("T3", "06", "ELSE"), _sale("T2")]) == ["new", "held"]


@pytest.mark.parametrize("choice", CHOICES)
def test_a_ledger_that_refuses_equal_entries_still_does(tmp_path: Path, choice: str) -> None:
    ledger, source = _files(tmp_path, _entry("T1").replace("*", "!"), [_sale("T1"), _sale("T2")])
    ledger.write_text('plugin "beancount.plugins.noduplicates"\n' + ledger.read_text())
    before = ledger.read_bytes()

    rows = _answer(ledger, source, duplicates=choice, apply=True)["rows"]

    assert [row["status"] for row in rows] == ["duplicate", "invalid"]
    assert "beancount.plugins.noduplicates refuses a second identical transaction" in rows[1]["reason"]
    assert ledger.read_bytes() == before


@pytest.mark.parametrize(
    ("first", "second", "expected"),
    [
        ({"bank_id": "T1"}, {"bank_id": "T2"}, "new"),
        ({"import-id": "feed:T1"}, {"import-id": "feed:T2"}, "new"),
        # The importer's own hash finds the entry, which has the row's bank ID as well.
        (
            {"import-id": "csv:sha256:0123456789abcdef", "bank_id": "T1"},
            {"import-id": "csv:sha256:fedcba9876543210", "bank_id": "T2"},
            "new",
        ),
        ({"import-id": "csv:sha256:0123456789abcdef"}, {"bank_id": "T2"}, "possible_duplicate"),
        ({"bank_id": "T1"}, {"import-id": "csv:sha256:fedcba9876543210"}, "possible_duplicate"),
    ],
)
def test_a_python_importers_ids(tmp_path: Path, first: dict[str, Any], second: dict[str, Any], expected: str) -> None:
    ledger, source = _files(tmp_path, "", [])
    config = tmp_path / "cut_day_config.py"
    config.write_text(IMPORTER)
    source.write_text(json.dumps([first]))
    _answer(ledger, source, config=config, apply=True)
    source.write_text(json.dumps([first, second]))

    rows = _answer(ledger, source, config=config)["rows"]

    assert [row["status"] for row in rows] == ["duplicate", expected]


def test_an_importers_own_duplicate_rule_still_asks(tmp_path: Path) -> None:
    """Its author can know the posted copy of a charge that the file still lists as pending."""
    ledger, source = _files(tmp_path, _entry("T1"), [])
    config = tmp_path / "cut_day_rule.py"
    rule = "    def deduplicate(self, entries, existing):\n        entries[1].meta['__duplicate__'] = existing[-1]\n"
    config.write_text(IMPORTER.replace("\n\nCONFIG", f"\n{rule}\n\nCONFIG"))
    source.write_text(json.dumps([{"bank_id": "T1"}, {"bank_id": "T2"}, {"bank_id": "T3"}]))

    rows = _answer(ledger, source, config=config)["rows"]

    assert [row["status"] for row in rows] == ["duplicate", "possible_duplicate", "new"]
    assert rows[1]["reason"].startswith("The duplicate rule of importer shop matches the entry at ")


def test_a_card_statement_that_starts_inside_a_day(
    tmp_path: Path, bea_config_dir: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    ledger, _ = _files(tmp_path, "", [])
    fares: list[OfxRow] = [("DEBIT", "20260203", "-2.90", ref, "METRO FARE", None) for ref in ("F1", "F2", "F3")]
    seen = []
    for number, rows in enumerate((fares[:1], fares[1:], fares)):
        statement = write_ofx(tmp_path / f"card{number}.ofx", rows)
        command = ["--json", "--file", str(ledger), "import", str(statement), "--ofx", "--account", "Assets:Shop"]
        result = runner.invoke(app, [*command, "--default-account", "Income:Sales", "--duplicates", "skip", "--apply"])
        assert result.exit_code == 0, result.output
        seen.append([row["status"] for row in json.loads(result.stdout)["data"]["rows"]])

    # The second statement does not list the fare that the ledger has, so it asks. The third one does.
    assert seen == [["new"], ["possible_duplicate"] * 2, ["duplicate", "new", "new"]]
    assert re.findall(r'import-id: "(.*)"', ledger.read_text()) == ["ofx:F1", "ofx:F2", "ofx:F3"]

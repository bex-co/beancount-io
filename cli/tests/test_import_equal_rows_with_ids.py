"""Equal rows of one import whose IDs differ are as many transactions (w1/758).

A shop with one price has equal sales every day, each with its own ID. They
were held as possible duplicates of each other. `--duplicates` is one answer
for the run, so with a payout the bank had already brought in the same file,
`skip` lost three of five sales and `include` booked the payout twice, both
with exit 0.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from decimal import Decimal
from itertools import permutations
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import importing
from bea_engine.protocol import EngineError
from cli.main import app
from tests.conftest import OfxRow, write_ofx

runner = CliRunner()

HEAD = 'option "operating_currency" "USD"\n' + "".join(
    f"2026-01-01 open {name} USD\n" for name in ("Assets:Shop", "Assets:Bank", "Income:Sales")
)
MAPPING = "date=Date,narration=Description,amount=Amount,id=Ref"
DIFFER = "their bank IDs differ, which does not rule out a duplicate."
SHARED = "their bank IDs differ, but another transaction of this import has one of them too."
CHOICES = ["review", "skip", "include"]


def _sale(ref: str = "", day: str = "05", text: str = "SALE", amount: str = "9.00") -> str:
    return f"2026-02-{day},{text},{amount},{ref}"


def _entry(meta: str = "", text: str = "SALE") -> str:
    return f'\n2026-02-05 * "{text}"\n{meta}  Assets:Shop   9.00 USD\n  Income:Sales  -9.00 USD\n'


def _transfer(amount: str, day: str = "06") -> str:
    """The payout as the bank's own import wrote it: money that left the shop's account."""
    return f'\n2026-02-{day} * "SHOP TRANSFER"\n  bank_id: "B7"\n  Assets:Bank  {amount} USD\n  Assets:Shop\n'


def _files(folder: Path, body: str, rows: list[str]) -> tuple[Path, Path]:
    folder.mkdir(parents=True, exist_ok=True)
    ledger, source = folder / "main.bean", folder / "shop.csv"
    ledger.write_text(HEAD + body)
    source.write_text("Date,Description,Amount,Ref\n" + "".join(f"{row}\n" for row in rows))
    return ledger, source


def _answer(ledger: Path, source: Path, **settings: Any) -> dict[str, Any]:
    """The preview, or what `--apply` refused; the counts account for every row."""
    if "config" not in settings:
        settings = {"csv_mapping": MAPPING, "csv_account": "Assets:Shop", "default_account": "Income:Sales"} | settings
    try:
        answer = importing.answer(ledger, source, **settings)
    except EngineError as refused:
        assert refused.result is not None, refused
        answer = refused.result
    statuses = [row["status"] for row in answer["rows"]]
    assert answer["possible_duplicates"] == statuses.count("possible_duplicate")
    assert answer["ready"] == sum(row["include"] for row in answer["rows"])
    return answer


def _seen(folder: Path, rows: list[str], body: str = "", choice: str = "review") -> list[tuple[str, int | None]]:
    """Each row's status, and the row of this import it is compared with."""
    answer = _answer(*_files(folder, body, rows), duplicates=choice)
    return [(row["status"], (row["match"] or {}).get("row")) for row in answer["rows"]]


def _balances(ledger: Path) -> dict[str, Decimal]:
    """What the ledger's lines add up to, for entries that write each amount."""
    from beancount import loader

    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors
    totals: Counter[str] = Counter()
    for entry in entries:
        for posting in getattr(entry, "postings", []):
            totals[posting.account] += posting.units.number
    return dict(totals)


NEW, HELD = ("new", None), ("possible_duplicate", None)


def _month(folder: Path) -> tuple[Path, Path]:
    rows = [_sale("txn_1"), _sale("txn_2"), _sale("txn_3"), _sale("txn_4", "06"), _sale("txn_5", "06")]
    return _files(folder, _transfer("45.00", "08"), [*rows, _sale("txn_6", "07", "PAYOUT", "-45.00")])


@pytest.mark.parametrize(("choice", "payouts"), [("skip", 1), ("include", 2)])
def test_a_months_equal_sales_are_booked_beside_a_payout_the_bank_brought(
    tmp_path: Path, choice: str, payouts: int
) -> None:
    ledger, source = _month(tmp_path)

    rows = _answer(ledger, source, duplicates=choice, apply=True)["rows"]

    assert [row["status"] for row in rows] == ["new"] * 5 + ["possible_duplicate"]
    assert rows[5]["reason"].startswith("A transfer from Assets:Bank dated 1 day later already posts -45.00 USD")
    left = Decimal("45.00") * (payouts - 1)
    assert _balances(ledger)["Income:Sales"] == Decimal("-45.00") + left
    assert _balances(ledger)["Assets:Shop"] == -left
    again = _answer(ledger, source, duplicates="skip")["rows"]
    assert [row["status"] for row in again[:5]] == ["duplicate"] * 5


def test_apply_asks_for_no_choice_when_only_such_rows_are_equal(tmp_path: Path, bea_config_dir: Path) -> None:
    ledger, source = _files(tmp_path, "", [_sale("T1"), _sale("T2"), _sale("T3")])
    command = ["--file", str(ledger), "import", str(source), "--csv", MAPPING, "--account", "Assets:Shop"]
    command += ["--default-account", "Income:Sales"]

    shown = runner.invoke(app, command)
    preview = runner.invoke(app, ["--json", *command])
    applied = runner.invoke(app, ["--json", *command, "--apply"])

    assert shown.exit_code == preview.exit_code == 0, shown.output + preview.output
    assert "3 ready, 0 exact duplicates, 0 possible duplicates" in shown.stdout
    assert "Review the entries, then repeat with --apply to write." in shown.stdout
    data = json.loads(preview.stdout)["data"]
    assert (data["ready"], data["duplicates"], data["possible_duplicates"]) == (3, 0, 0)
    assert [(row["reason"], row["match"], row["id_source"]) for row in data["rows"]] == [(None, None, "bank")] * 3
    assert applied.exit_code == 0, applied.output
    assert json.loads(applied.stdout)["data"]["written"] == 3
    assert re.findall(r'import-id: "(.*)"', ledger.read_text()) == ["bank:T1", "bank:T2", "bank:T3"]


@pytest.mark.parametrize("apart", [False, True], ids=["neighbours", "apart"])
@pytest.mark.parametrize(
    ("refs", "questions"),
    [
        (("T1", "T2", ""), 1),
        (("T1", "", ""), 2),
        (("T1", "T2", "", ""), 2),
        (("", "", ""), 2),
        (("T1", "T2", "T3"), 0),
        (("R", "T2", "T3"), 1),
        (("R", "T2", ""), 2),
    ],
    ids=lambda value: "+".join(ref or "none" for ref in value) if isinstance(value, tuple) else None,
)
def test_each_row_without_an_id_is_one_question_in_any_order(
    tmp_path: Path, refs: tuple[str, ...], questions: int, apart: bool
) -> None:
    """The rows with IDs are as many transactions. `R` is no such ID: a row of another day has it too."""
    for number, order in enumerate(sorted(set(permutations(refs)))):
        rows = [_sale(ref) for ref in order]
        if apart:
            rows = [line for at, row in enumerate(rows) for line in (row, _sale(f"X{at}", text=f"OTHER {at}"))]
        rows += [_sale("R", "20", "ELSE")] if "R" in refs else []
        for choice in CHOICES:
            answer = _answer(*_files(tmp_path / f"{number}{choice}", "", rows), duplicates=choice)
            held = [row for row in answer["rows"][: len(rows) - ("R" in refs)] if row["status"] != "new"]
            assert [row["status"] for row in held] == ["possible_duplicate"] * questions, (order, choice)
            assert all(row["match"]["row"] < row["row"] for row in held)


def test_the_row_that_is_asked_about_and_why(tmp_path: Path) -> None:
    listed = "Date, narration and source amount match row 1 of this import; "

    assert _seen(tmp_path / "last", [_sale("T1"), _sale("T2"), _sale("")]) == [NEW, NEW, ("possible_duplicate", 2)]
    # The row without an ID is one of the two at most, so the second of them is not asked about.
    first = _files(tmp_path / "first", "", [_sale(""), _sale("T1"), _sale("T2")])
    assert [row["reason"] for row in _answer(*first)["rows"]] == [
        None,
        f"{listed}only one of them carries a bank ID.",
        None,
    ]
    assert _seen(tmp_path / "blanks", [_sale("T1"), _sale(""), _sale("")])[1:] == [("possible_duplicate", 1)] * 2
    # The latest one that no row was compared with yet, or else the latest.
    mixed = _seen(tmp_path / "mixed", [_sale(ref) for ref in ("", "T1", "T2", "", "")])
    assert [row for _, row in mixed] == [None, 1, None, 3, 3]


@pytest.mark.parametrize(
    "other",
    [_sale("001", "20"), _sale("001", "04"), _sale("002", "20")],
    ids=["the first row's", "on an earlier day", "the second row's"],
)
def test_an_id_that_another_transaction_has_tells_no_rows_apart(tmp_path: Path, other: str) -> None:
    """A branch number, or a counter that starts again each day."""
    rows = _answer(*_files(tmp_path, "", [_sale("001"), _sale("002"), other]))["rows"]

    assert (rows[1]["status"], rows[1]["match"]["row"]) == ("possible_duplicate", 1)
    assert rows[1]["reason"] == f"Date, narration and source amount match row 1 of this import; {SHARED}"


def test_an_id_with_two_amounts_tells_no_rows_apart(tmp_path: Path) -> None:
    """The import is refused for the conflict; the equal row is asked about as before."""
    seen = _seen(tmp_path, [_sale("001"), _sale("002"), _sale("001", amount="4.00")])

    assert seen == [NEW, ("possible_duplicate", 1), ("conflict", 1)]


def test_an_id_listed_again_still_names_one_transaction(tmp_path: Path) -> None:
    """A line of two overlapping downloads, or the same sale with a tidier description."""
    again = _seen(tmp_path / "again", [_sale("T1"), _sale("T1"), _sale("T2"), _sale("T1")])
    tidy = _seen(tmp_path / "tidy", [_sale("T1"), _sale("T1", text="SALE (web)"), _sale("T2")])

    assert again == [NEW, ("duplicate", 1), NEW, ("duplicate", 1)]
    assert tidy == [NEW, ("duplicate", 1), NEW]


@pytest.mark.parametrize("choice", CHOICES)
@pytest.mark.parametrize(
    ("meta", "says"),
    [
        ('  import-id: "bank:T9"\n  bank_id: "T9"\n', DIFFER),
        ('  import-id: "bank:T1"\n  bank_id: "T1"\n', DIFFER),
        ("", "only one of them carries a bank ID."),
    ],
    ids=["another ID", "the ID of a row", "no ID"],
)
def test_a_row_equal_to_a_ledger_entry_is_asked_about_as_before(
    tmp_path: Path, meta: str, says: str, choice: str
) -> None:
    ledger, source = _files(tmp_path, _entry(meta), [_sale("T1"), _sale("T2"), _sale("T3")])

    rows = _answer(ledger, source, duplicates=choice)["rows"]

    known = "T1" in meta
    assert [row["status"] for row in rows] == ["duplicate" if known else "possible_duplicate"] + [
        "possible_duplicate"
    ] * 2
    for row in rows[known:]:
        assert row["reason"] == f"Date, narration and source amount match; {says}"
        assert row["match"]["row"] is None


@pytest.mark.parametrize("choice", CHOICES)
def test_an_entry_imported_before_the_bank_gave_ids_is_one_row(tmp_path: Path, choice: str) -> None:
    """Under `include` the second row was a question about the first (w1/750)."""
    digest = hashlib.sha256(b"2026-02-05|9 USD|SALE|Assets:Shop").hexdigest()[:16]
    body = _entry(f'  import-id: "csv:sha256:{digest}"\n')

    assert _seen(tmp_path, [_sale("T1"), _sale("T2")], body, choice) == [HELD, NEW]


@pytest.mark.parametrize("choice", CHOICES)
@pytest.mark.parametrize("first", ["", "S1"], ids=["no ID", "an ID"])
def test_one_of_equal_rows_is_a_transfers_other_side(tmp_path: Path, first: str, choice: str) -> None:
    """The others are new with any choice: a held row was only compared with them under `include`."""
    rows = [_sale(first, "06"), _sale("S2", "06"), _sale("S3", "06")]

    assert _seen(tmp_path, rows, _transfer("-9.00"), choice) == [HELD, NEW, NEW]


def test_the_next_download_repeats_the_same_ids(tmp_path: Path) -> None:
    ledger, source = _files(tmp_path, "", [_sale("T1"), _sale("T2")])
    _answer(ledger, source, duplicates="skip", apply=True)

    _, overlap = _files(tmp_path / "next", "", [_sale("T2"), _sale("T1"), _sale("T3", "06"), _sale("T4", "06")])
    rows = _answer(ledger, overlap, duplicates="skip", apply=True)["rows"]

    assert [row["status"] for row in rows] == ["duplicate", "duplicate", "new", "new"]
    assert re.findall(r'bank_id: "(.*)"', ledger.read_text()) == ["T1", "T2", "T3", "T4"]


@pytest.mark.parametrize("choice", CHOICES)
def test_a_ledger_that_refuses_equal_entries_still_does(tmp_path: Path, choice: str) -> None:
    ledger, source = _files(tmp_path, "", [_sale("T1"), _sale("T2")])
    ledger.write_text('plugin "beancount.plugins.noduplicates"\n' + ledger.read_text())
    before = ledger.read_bytes()

    rows = _answer(ledger, source, duplicates=choice, apply=True)["rows"]

    assert [row["status"] for row in rows] == ["new", "invalid"]
    assert "beancount.plugins.noduplicates refuses a second identical transaction" in rows[1]["reason"]
    assert "give one of them another description" in rows[1]["reason"]
    assert ledger.read_bytes() == before


IMPORTER = '''import datetime, json
from decimal import Decimal

from beancount.core import data
from beancount.core.amount import Amount


class Shop:
    """Rows as JSON, one metadata dictionary each; `day` is the row's date."""

    name = "shop"

    def identify(self, path):
        return True

    def account(self, path):
        return "Assets:Shop"

    def extract(self, path, existing=None):
        rows = []
        for line, row in enumerate(json.loads(open(path).read()), start=1):
            meta = data.new_metadata(path, line)
            meta.update(row)
            day = datetime.date(2026, 2, meta.pop("day", 5))
            legs = [data.Posting("Assets:Shop", Amount(Decimal(9), "USD"), None, None, None, None),
                    data.Posting("Income:Sales", Amount(Decimal(-9), "USD"), None, None, None, None)]
            rows.append(data.Transaction(meta, day, "*", None, "SALE", frozenset(), frozenset(), legs))
        return rows


CONFIG = [Shop()]
'''


@pytest.mark.parametrize(
    ("first", "second", "expected"),
    [
        ({"bank_id": "T1"}, {"bank_id": "T2"}, "new"),
        ({"bank_id": 1}, {"bank_id": 2}, "new"),
        ({"fitid": "T1"}, {"transaction_id": "T2"}, "new"),
        ({"import-id": "feed:T1"}, {"import-id": "feed:T2"}, "new"),
        (
            {"import-id": "csv:sha256:0123456789abcdef"},
            {"import-id": "csv:sha256:fedcba9876543210"},
            "possible_duplicate",
        ),
        ({"import-id": "csv:sha256:0123456789abcdef"}, {"bank_id": "T2"}, "possible_duplicate"),
        ({"bank_id": "T1"}, {"bank_id": ""}, "possible_duplicate"),
        ({"order": "T1"}, {"order": "T2"}, "possible_duplicate"),
    ],
)
def test_a_python_importers_ids(tmp_path: Path, first: dict[str, Any], second: dict[str, Any], expected: str) -> None:
    ledger, source = _files(tmp_path, "", [])
    (tmp_path / "equal_rows_config.py").write_text(IMPORTER)
    source.write_text(json.dumps([first, second]))

    rows = _answer(ledger, source, config=tmp_path / "equal_rows_config.py")["rows"]

    assert [row["status"] for row in rows] == ["new", expected]


def test_one_id_of_its_own_is_enough(tmp_path: Path) -> None:
    """The reference that the first row shares with a row of another day does not matter then."""
    ledger, source = _files(tmp_path, "", [])
    (tmp_path / "equal_rows_two_ids.py").write_text(IMPORTER)
    shared = [{"bank_id": "R", "fitid": "F1"}, {"bank_id": "T2"}, {"bank_id": "R", "fitid": "F3", "day": 20}]
    source.write_text(json.dumps(shared))

    rows = _answer(ledger, source, config=tmp_path / "equal_rows_two_ids.py")["rows"]

    assert [row["status"] for row in rows] == ["new", "new", "possible_duplicate"]
    assert rows[2]["reason"].startswith("Stable ID bank:R repeats row 1 of this import on a different date")


def test_one_id_under_two_keys_is_no_difference(tmp_path: Path) -> None:
    ledger, source = _files(tmp_path, "", [])
    (tmp_path / "equal_rows_two_keys.py").write_text(IMPORTER)
    source.write_text(json.dumps([{"bank_id": "T1"}, {"fitid": "T1"}]))

    rows = _answer(ledger, source, config=tmp_path / "equal_rows_two_keys.py")["rows"]

    assert [row["status"] for row in rows] == ["new", "possible_duplicate"]
    assert rows[1]["reason"].endswith("; both carry the bank ID T1.")


def test_the_key_that_id_key_names_counts(tmp_path: Path) -> None:
    ledger, source = _files(tmp_path, "", [])
    (tmp_path / "equal_rows_keys.py").write_text(IMPORTER)
    source.write_text(json.dumps([{"order": "T1"}, {"order": "T2"}]))

    rows = _answer(ledger, source, config=tmp_path / "equal_rows_keys.py", id_keys=["order"])["rows"]

    assert [row["status"] for row in rows] == ["new", "new"]


def test_equal_fares_of_an_ofx_statement(
    tmp_path: Path, bea_config_dir: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    ledger, _ = _files(tmp_path, "", [])
    fares: list[OfxRow] = [("DEBIT", "20260203", "-2.90", ref, "METRO FARE", None) for ref in ("F1", "F2", None)]
    statement = write_ofx(tmp_path / "card.ofx", fares)
    command = ["--json", "--file", str(ledger), "import", str(statement), "--ofx", "--account", "Assets:Shop"]

    result = runner.invoke(app, [*command, "--default-account", "Income:Sales", "--duplicates", "skip", "--apply"])

    assert result.exit_code == 0, result.output
    data = json.loads(result.stdout)["data"]
    assert [(row["status"], (row["match"] or {}).get("row")) for row in data["rows"]] == [
        NEW,
        NEW,
        ("possible_duplicate", 2),
    ]
    assert re.findall(r'import-id: "(.*)"', ledger.read_text()) == ["ofx:F1", "ofx:F2"]


def test_a_charge_listed_as_pending_and_as_posted(tmp_path: Path) -> None:
    """Two IDs make it two rows; the note names the column that leaves the pending one out."""
    ledger, source = _files(tmp_path, "", [])
    source.write_text(
        "Date,Description,Amount,Ref,Status\n2026-02-05,SALE,9.00,A1,Pending\n2026-02-05,SALE,9.00,T1,Posted\n"
    )

    plain, mapped = _answer(ledger, source), _answer(ledger, source, csv_mapping=f"{MAPPING},status=Status")

    assert [row["status"] for row in plain["rows"]] == ["new", "new"]
    (note,) = [note for note in plain["notes"] if "pending" in note]
    assert "a pending charge that is listed again when it posts is then booked twice. Add status=Status" in note
    assert [row["status"] for row in mapped["rows"]] == ["new"]
    assert mapped["skipped_pending"] == 1

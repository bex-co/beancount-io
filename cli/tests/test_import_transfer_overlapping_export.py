"""A row the ledger already holds is never a transfer's other side (w1/654).

Transfers were paired with every row of the export by date and amount, so in an
export overlapping the last one a row already imported could take the pairing.
The row that was the transfer's other side then read as `new` and was booked a
second time, with exit 0 and "0 possible duplicates".
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from tests.test_import_source_facts import _bea

OPENS = (
    "2024-01-01 open Assets:Checking USD\n2024-01-01 open Assets:Savings USD\n"
    "2024-01-01 open Expenses:Uncategorized USD\n2024-01-01 open Income:Gift USD\n"
)
RULES = (
    '[[rule]]\nmatch = "transfer to savings"\naccount = "Assets:Savings"\n'
    '[[rule]]\nmatch = "transfer from checking"\naccount = "Assets:Checking"\n'
    '[[rule]]\nmatch = "zelle"\naccount = "Income:Gift"\n'
)
PLAIN = "date=Date,narration=Description,amount=Amount"

Row = tuple[str, str, str, str]
TO = "TRANSFER TO SAVINGS"
FROM = "TRANSFER FROM CHECKING"
MOM = "ZELLE FROM MOM"


class Books:
    def __init__(self, folder: Path, *, ids: bool) -> None:
        self.folder = folder
        self.mapping = f"{PLAIN},id=Reference" if ids else PLAIN
        (folder / "main.bean").write_text(OPENS)
        (folder / "rules.toml").write_text(RULES)

    def append(self, text: str) -> None:
        with (self.folder / "main.bean").open("a") as ledger:
            ledger.write(text)

    def run(self, account: str, rows: list[Row], *flags: str) -> tuple[int, dict[str, object]]:
        lines = [f"2024-02-{day},{text},{amount},{reference}\n" for day, text, amount, reference in rows]
        (self.folder / "export.csv").write_text("Date,Description,Amount,Reference\n" + "".join(lines))
        result = _bea(
            self.folder,
            *("import", "export.csv", "--csv", self.mapping),
            *("--account", f"Assets:{account}", "--rules", "rules.toml", *flags),
        )
        return result.returncode, json.loads(result.stdout or "{}").get("data") or {}

    def book(self, account: str, rows: list[Row]) -> int:
        code, data = self.run(account, rows, "--apply", "--duplicates", "skip")
        assert code == 0
        written = data["written"]
        assert isinstance(written, int)
        return written

    def statuses(self, account: str, rows: list[Row]) -> list[str]:
        """Each row's status, in the order `rows` lists them."""
        code, data = self.run(account, rows)
        assert code == 0
        found = data["rows"]
        assert isinstance(found, list)
        return [row["status"] for row in found]

    def totals(self) -> dict[str, str]:
        result = _bea(self.folder, "query", "SELECT account, sum(number) GROUP BY account ORDER BY account")
        return {account.split(":")[1]: total for account, total in json.loads(result.stdout)["data"]["rows"]}


def _ordered[T](rows: list[T], reverse: bool) -> list[T]:
    return rows[::-1] if reverse else rows


both_orders = pytest.mark.parametrize("reverse", [False, True], ids=["oldest-first", "newest-first"])
with_ids = pytest.mark.parametrize("ids", [False, True], ids=["hashed", "bank-ids"])


@both_orders
@with_ids
def test_the_overlap_row_does_not_take_the_next_transfer(tmp_path: Path, ids: bool, reverse: bool) -> None:
    books = Books(tmp_path, ids=ids)
    overlap = ("02", FROM, "200.00", "S-1")
    assert books.book("Savings", [overlap]) == 1
    assert books.book("Checking", [("01", TO, "-200.00", "C-1"), ("03", TO, "-200.00", "C-2")]) == 1
    export = _ordered([overlap, ("05", FROM, "200.00", "S-2")], reverse)
    before = (tmp_path / "main.bean").read_bytes()

    assert books.statuses("Savings", export) == _ordered(["duplicate", "possible_duplicate"], reverse)
    assert books.run("Savings", export, "--apply")[0] == 4
    assert books.book("Savings", export) == 0

    assert (tmp_path / "main.bean").read_bytes() == before
    assert books.totals() == {"Checking": "-400.00", "Savings": "400.00"}


@both_orders
@with_ids
def test_a_deposit_already_imported_does_not_take_the_transfer(tmp_path: Path, ids: bool, reverse: bool) -> None:
    books = Books(tmp_path, ids=ids)
    deposit = ("03", MOM, "200.00", "S-1")
    assert books.book("Savings", [deposit]) == 1
    assert books.book("Checking", [("03", TO, "-200.00", "C-1")]) == 1

    assert books.book("Savings", _ordered([deposit, ("04", FROM, "200.00", "S-2")], reverse)) == 0

    assert books.totals() == {"Checking": "-200.00", "Savings": "400.00", "Gift": "-200.00"}


@both_orders
def test_a_deposit_entered_by_hand_gives_way_to_the_transfer(tmp_path: Path, reverse: bool) -> None:
    books = Books(tmp_path, ids=False)
    books.append(f'2024-02-03 * "{MOM}"\n  Assets:Savings  200.00 USD\n  Income:Gift\n')
    assert books.book("Checking", [("03", TO, "-200.00", "")]) == 1
    export = _ordered([("03", MOM, "200.00", ""), ("04", FROM, "200.00", "")], reverse)

    assert books.statuses("Savings", export) == ["possible_duplicate", "possible_duplicate"]
    assert books.book("Savings", export) == 0

    assert books.totals() == {"Checking": "-200.00", "Savings": "400.00", "Gift": "-200.00"}


@both_orders
def test_one_hand_entry_accounts_for_one_row_only(tmp_path: Path, reverse: bool) -> None:
    """Two alike rows and one hand entry: the other row is the transfer's side, so the later deposit is new."""
    books = Books(tmp_path, ids=False)
    books.append('2024-02-03 * "ONLINE CREDIT"\n  Assets:Savings  200.00 USD\n  Income:Gift\n')
    assert books.book("Checking", [("03", TO, "-200.00", "")]) == 1
    alike = ("03", "ONLINE CREDIT", "200.00", "")
    export = _ordered([alike, alike, ("05", MOM, "200.00", "")], reverse)

    assert books.statuses("Savings", export) == _ordered(["possible_duplicate"] * 2 + ["new"], reverse)


@both_orders
@with_ids
def test_a_transfer_its_second_id_settles_is_offered_to_no_other_row(tmp_path: Path, ids: bool, reverse: bool) -> None:
    """`import-id-2` names the transfer's savings row, so the deposit beside it is a real one."""
    books = Books(tmp_path, ids=ids)
    settled = ("05", FROM, "200.00", "S-1")
    # Let the CLI spell the row's own id, then move it onto the checking entry.
    assert books.book("Savings", [settled]) == 1
    ledger = (tmp_path / "main.bean").read_text()
    own = next(line.split('"')[1] for line in ledger.splitlines() if line.strip().startswith("import-id:"))
    (tmp_path / "main.bean").write_text(
        OPENS + f'2024-02-03 * "{TO}"\n  import-id: "bank:C-1"\n  import-id-2: "{own}"\n'
        "  Assets:Checking  -200.00 USD\n  Assets:Savings  200.00 USD\n"
    )
    # The deposit sits nearer the transfer than the row that is its other side.
    export = _ordered([("03", MOM, "200.00", "S-2"), settled], reverse)

    assert books.statuses("Savings", export) == _ordered(["new", "duplicate"], reverse)
    assert books.book("Savings", export) == 1

    assert books.totals() == {"Checking": "-200.00", "Savings": "400.00", "Gift": "-200.00"}


@both_orders
def test_the_deposit_of_an_overlapping_export_is_still_written(tmp_path: Path, reverse: bool) -> None:
    """The other direction: the overlap frees the transfer for its own row, not for every row."""
    books = Books(tmp_path, ids=False)
    overlap = ("02", FROM, "200.00", "")
    assert books.book("Savings", [overlap]) == 1
    assert books.book("Checking", [("01", TO, "-200.00", ""), ("03", TO, "-200.00", "")]) == 1
    export = _ordered([overlap, ("04", FROM, "200.00", ""), ("05", MOM, "200.00", "")], reverse)

    assert books.statuses("Savings", export) == _ordered(["duplicate", "possible_duplicate", "new"], reverse)
    assert books.book("Savings", export) == 1

    assert books.totals() == {"Checking": "-400.00", "Savings": "600.00", "Gift": "-200.00"}


@both_orders
def test_a_reused_reference_is_not_settled_by_an_earlier_month(tmp_path: Path, reverse: bool) -> None:
    """w5/599: the id found on January's entry says nothing of February's row, which keeps its transfer."""
    books = Books(tmp_path, ids=True)
    books.append(
        f'2024-01-02 * "{FROM}"\n  import-id: "bank:MONTHLY"\n'
        "  Assets:Savings  200.00 USD\n  Assets:Checking  -200.00 USD\n"
    )
    assert books.book("Checking", [("03", TO, "-200.00", "C-1")]) == 1
    export = _ordered([("04", FROM, "200.00", "MONTHLY"), ("05", MOM, "200.00", "S-9")], reverse)

    assert books.statuses("Savings", export) == _ordered(["possible_duplicate", "new"], reverse)
    assert books.book("Savings", export) == 1

    assert books.totals() == {"Checking": "-400.00", "Savings": "600.00", "Gift": "-200.00"}


@both_orders
def test_a_row_worded_as_the_transfer_keeps_it_beside_a_same_day_deposit(tmp_path: Path, reverse: bool) -> None:
    books = Books(tmp_path, ids=False)
    books.append(
        '2024-02-03 * "ONLINE TRANSFER"\n  import-id: "bank:C-1"\n'
        "  Assets:Checking  -200.00 USD\n  Assets:Savings  200.00 USD\n"
    )
    export = _ordered([("03", MOM, "200.00", ""), ("03", "ONLINE TRANSFER", "200.00", "")], reverse)

    assert books.statuses("Savings", export) == _ordered(["new", "possible_duplicate"], reverse)

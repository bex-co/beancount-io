"""A recategorization leaves a formatted ledger formatted (w1/391).

`bea update transaction --account` swapped only the account token and kept the
old spacing, so the amount moved by the difference in name length. The ledger
still checked clean, but `bea format --check` (the shipped `bea-format`
pre-commit hook) failed after every row cleared from the review queue. A
retargeted posting line is now written where `bea format` would put it in the
edited file, as `bea add` writes a new one.
"""

from __future__ import annotations

import difflib
import json
import random
from pathlib import Path

import pytest

from bea_engine.ledger.formatting import PostingColumns, align_protected, posting_lines
from bea_engine.ledger.write import destination_indent
from tests.test_import_source_facts import _bea

FORMATTED = """\
option "operating_currency" "USD"

2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Gas USD
2026-01-01 open Expenses:Groceries USD
2026-01-01 open Expenses:Household-Supplies USD
2026-01-01 open Expenses:Household-Supplies-And-Things USD
2026-01-01 open Expenses:Uncategorized USD

2026-01-05 ! "Whole Foods" "groceries"
  import-id: "demo-1"
  Assets:Checking         -20.00 USD
  Expenses:Uncategorized   20.00 USD

2026-01-06 ! "Shell" "gas"
  import-id: "demo-2"
  Assets:Checking         -40.00 USD
  Expenses:Uncategorized   40.00 USD
"""

# A wider account elsewhere sets the column, so a retarget to a name longer
# than the queue leg's still fits under it.
WIDEST = """
2026-01-07 * "Hardware"
  Assets:Checking -9.00 USD
  Expenses:Household-Supplies-And-Things 9.00 USD
"""


def _format(tmp_path: Path, text: str) -> str:
    """`text` as `bea format -i` leaves it in main.bean."""
    (tmp_path / "main.bean").write_text(text)
    assert _bea(tmp_path, "format", "-i", "main.bean").returncode == 0
    return (tmp_path / "main.bean").read_text()


def _formatted(tmp_path: Path) -> bool:
    completed = _bea(tmp_path, "format", "--check", "main.bean")
    assert completed.returncode in (0, 1), completed.stderr
    return completed.returncode == 0


def _update(tmp_path: Path, account: str, *, batch: bool, flag: str | None = "*") -> None:
    if batch:
        row = {"id": "demo-1", "account": account, **({"flag": flag} if flag else {})}
        (tmp_path / "queue.json").write_text(json.dumps([row]))
        args = ["update", "transactions", "--from", "queue.json", "--apply"]
    else:
        args = ["update", "transaction", "--id", "demo-1", "--account", account, "--apply"]
        args += ["--flag", flag] if flag else []
    completed = _bea(tmp_path, *args)
    assert completed.returncode == 0, completed.stderr


def _changed(before: str, after: str) -> list[str]:
    """The lines `after` has in place of `before`'s, as a diff reports them."""
    return [
        line[1:]
        for line in difflib.unified_diff(before.split("\n"), after.split("\n"), lineterm="", n=0)
        if line.startswith("+") and not line.startswith("+++")
    ]


@pytest.mark.parametrize("batch", [False, True], ids=["single", "batch"])
@pytest.mark.parametrize(
    ("account", "widest", "line"),
    [
        ("Expenses:Groceries", "", "  Expenses:Groceries       20.00 USD"),
        ("Expenses:Household-Supplies", WIDEST, "  Expenses:Household-Supplies              20.00 USD"),
    ],
    ids=["shorter", "longer"],
)
def test_a_formatted_ledger_stays_formatted(tmp_path: Path, batch: bool, account: str, widest: str, line: str) -> None:
    ledger = tmp_path / "main.bean"
    before = _format(tmp_path, FORMATTED + widest)
    assert before == FORMATTED or widest  # The plain fixture is already formatted.

    _update(tmp_path, account, batch=batch)

    after = ledger.read_text()
    assert _changed(before, after) == ['2026-01-05 * "Whole Foods" "groceries"', line]
    assert _formatted(tmp_path)
    assert _bea(tmp_path, "check").returncode == 0


@pytest.mark.parametrize("batch", [False, True], ids=["single", "batch"])
def test_an_unformatted_ledger_changes_only_the_retargeted_line(tmp_path: Path, batch: bool) -> None:
    source = (
        'option "operating_currency" "USD"\n'
        "2026-01-01 open Assets:Checking USD\n"
        "2026-01-01 open Expenses:Groceries USD\n"
        "2026-01-01 open Expenses:Uncategorized USD\n"
        '2026-01-05 ! "Whole Foods"\n'
        '  import-id: "demo-1"\n'
        "  Expenses:Uncategorized 20.00 USD ; from the card\n"
        "  Assets:Checking\n"
        '2026-01-06 ! "Shell"\n'
        '  import-id: "demo-2"\n'
        "  Expenses:Uncategorized\t40.00 USD\n"
        "  Assets:Checking  -40.00 USD\n"
    )
    ledger = tmp_path / "main.bean"
    ledger.write_text(source)

    _update(tmp_path, "Expenses:Groceries", batch=batch, flag=None)

    after = ledger.read_text()
    # Every other line keeps its bytes; the comment rides along with the amount.
    assert _changed(source, after) == ["  Expenses:Groceries       20.00 USD ; from the card"]
    assert after.replace("  Expenses:Groceries       20.00", "  Expenses:Uncategorized 20.00") == source


def test_the_preview_diff_shows_the_line_the_apply_writes(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(FORMATTED)

    preview = _bea(tmp_path, "update", "transaction", "--id", "demo-1", "--account", "Expenses:Groceries")

    assert preview.returncode == 0, preview.stderr
    assert "\n+  Expenses:Groceries       20.00 USD\n" in json.loads(preview.stdout)["data"]["diff"]
    assert ledger.read_text() == FORMATTED


def test_a_crlf_ledger_gets_the_same_line_with_its_own_ending(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_bytes(FORMATTED.replace("\n", "\r\n").encode())

    _update(tmp_path, "Expenses:Groceries", batch=False)

    raw = ledger.read_bytes()
    assert b"\r\n  Expenses:Groceries       20.00 USD\r\n" in raw
    assert raw.count(b"\n") == raw.count(b"\r\n")


@pytest.mark.parametrize(
    ("other", "account", "line"),
    [
        # A new account wider than any before it: the column widens.
        (
            "Expenses:Household-Supplies",
            "Expenses:Household-Supplies-And-Things",
            "  Expenses:Household-Supplies-And-Things   20.00 USD",
        ),
        # The last of the widest prefix retargeted away: the column narrows.
        ("Expenses:Groceries", "Expenses:Gas", "  Expenses:Gas         20.00 USD"),
    ],
    ids=["wider-than-any", "widest-retargeted-away"],
)
def test_out_of_reach_the_line_is_where_a_format_leaves_it(tmp_path: Path, other: str, account: str, line: str) -> None:
    # Keeping the file formatted here would mean realigning other entries.
    # The line is written where `bea format` puts it, so a later format
    # moves only the older lines.
    ledger = tmp_path / "main.bean"
    _format(tmp_path, FORMATTED.replace("Expenses:Uncategorized   40.00", f"{other} 40.00"))

    _update(tmp_path, account, batch=False)

    assert f"\n{line}\n" in ledger.read_text()
    assert not _formatted(tmp_path)
    assert _bea(tmp_path, "format", "-i", "main.bean").returncode == 0
    assert f"\n{line}\n" in ledger.read_text()


def _reference(lines: list[str], edits: dict[int, str | None], realign: list[int]) -> dict[int, str]:
    """Each `realign` line as aligning the whole edited file renders it, the way `appended_content` aligns."""
    edited: list[str | None] = list(lines)
    for index, line in edits.items():
        edited[index] = line
    kept = [line for line in edited if line is not None]
    position, row = {}, 0
    for index, line in enumerate(edited):
        position[index] = row
        row += 0 if line is None else line.count("\n") + 1
    text = "\n".join(kept).replace("\r\n", "\n")
    physical = text.split("\n")
    postings = posting_lines(text)
    indent = destination_indent(physical, postings)
    for index in postings:
        physical[index] = indent + physical[index].lstrip(" \t")
    aligned = align_protected("\n".join(physical)).split("\n")
    return {index: aligned[position[index]] for index in realign}


ACCOUNTS = ["Assets:Cash", "Expenses:Food", "Expenses:Uncategorized", "Expenses:Household-Supplies-And-Things", "X:Y"]
AMOUNTS = ["1 USD", "-20.00 USD", "1234567.891 USD", "(2 * 3) USD", "5.00 USD @ 1.2 EUR", ""]


def _ledger(generator: random.Random) -> tuple[list[str], list[tuple[int, list[int]]]]:
    """Random ledger lines, and each entry's header index with its posting lines' indices."""
    lines = ['option "operating_currency" "USD"']
    indent = generator.choice(["  ", "    ", "\t"])
    entries = []
    for number in range(generator.randint(1, 12)):
        kind = generator.random()
        if kind < 0.15:
            account = generator.choice(ACCOUNTS)
            lines.append(f"2026-01-01 balance {account} {generator.choice(['1', '-12345.5'])} USD")
            continue
        if kind < 0.2:
            lines.append("2026-01-01 balance Assets:Cash 190.00 ~ 5.00 USD")
            continue
        narration = '"two\n    Expenses:Uncategorized-Like-A-Very-Long-Line 1 USD\nlines"'
        header = f'2026-01-{number % 28 + 1:02d} ! "Shop" ' + (narration if generator.random() < 0.2 else '"one"')
        start = len(lines)
        lines.extend(header.split("\n"))
        if generator.random() < 0.3:
            # A string continuation shaped like a wide posting.
            lines.append(f'{indent}memo: "x')
            lines.append(f'{indent}Expenses:Food 99999999 USD"')
        postings = []
        for _ in range(generator.randint(1, 3)):
            own = indent if generator.random() < 0.8 else generator.choice(["  ", "    ", "\t"])
            flag = generator.choice(["", "", "", "! "])
            gap = generator.choice([" ", "  ", "     ", "\t"])
            amount = generator.choice(AMOUNTS)
            comment = generator.choice(["", "", " ; note"])
            postings.append(len(lines))
            lines.append(f"{own}{flag}{generator.choice(ACCOUNTS)}{gap if amount else ''}{amount}{comment}".rstrip())
        entries.append((start, postings))
        lines.append("")
    if generator.random() < 0.3:
        lines = [line + "\r" for line in lines]
    return lines, entries


def test_the_measured_columns_match_aligning_the_whole_edited_file() -> None:
    # The file is measured once and each edit's widths are derived from it;
    # aligning the whole edited file is the definition they must agree with.
    generator = random.Random(391)
    checked = 0
    for _ in range(600):
        lines, entries = _ledger(generator)
        if not entries:
            continue
        columns = PostingColumns(lines)
        for start, postings in generator.sample(entries, min(3, len(entries))):
            edits: dict[int, str | None] = {}
            if generator.random() < 0.5:
                edits[start] = lines[start].replace(" ! ", " * ", 1)
            realign = generator.sample(postings, generator.randint(1, len(postings)))
            for index in realign:
                old = lines[index]
                body = old.lstrip(" \t")
                lead = old[: len(old) - len(body)]
                flag = "! " if body.startswith("! ") else ""
                account = body[len(flag) :].split()[0].split(";")[0]
                edits[index] = lead + flag + generator.choice(ACCOUNTS) + body[len(flag) + len(account) :]
            got = columns.aligned(edits, realign)
            expected = _reference(lines, edits, realign)
            assert {index: line.removesuffix("\r") for index, line in got.items()} == expected, (lines, edits)
            assert all(line.endswith("\r") == lines[index].endswith("\r") for index, line in got.items())
            checked += 1
    assert checked > 500

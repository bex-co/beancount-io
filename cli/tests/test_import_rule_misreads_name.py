"""A rule written with a merchant's own text says so when its pattern reads that text otherwise (w1/784).

`UBER *EATS` never matched its own row, so the next rule, `uber`, booked the
meal to transport, and `TST*` booked PetSmart to dining: both cleared, exit 0,
and no word. The note names a row and a `match` to paste, so most tests here
paste it and look at where the row goes.
"""

from __future__ import annotations

import csv
import json
import re
import tomllib
import unicodedata
import warnings
from collections.abc import Sequence
from pathlib import Path
from typing import Any, NamedTuple

import pytest
from typer.testing import CliRunner

from bea_engine import csv_mapper, importing
from bea_engine.protocol import UsageError
from cli.main import app
from tests.conftest import OfxRow, write_ofx

runner = CliRunner()

CARD, CHECKING = "Liabilities:Card", "Assets:Checking"
DINING, TRANSPORT, FUEL = "Expenses:Dining", "Expenses:Transport", "Expenses:Fuel"
QUEUE = "Expenses:Uncategorized"
LEDGER = 'option "operating_currency" "USD"\n' + "".join(
    f"2025-01-01 open {name}\n" for name in (CARD, CHECKING, DINING, TRANSPORT, FUEL, QUEUE)
)
COUNT = "in a rule, `*` repeats the character before it or leaves it out."


class Imported(NamedTuple):
    accounts: list[str]  # each row's other account
    rules: list[str]  # each row's RULE column
    notes: list[str]


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    return ledger


def _match(pattern: str) -> str:
    """A `match` line for a pattern as it is, however TOML has to spell it."""
    return f"match = {json.dumps(pattern, ensure_ascii=False)}"


def _write_rules(book: Path, *rules: tuple[str, ...]) -> Path:
    """Rules as (match line, account[, client])."""
    path = book.parent / "rules.toml"
    path.write_text(
        "\n".join(
            f'[[rule]]\n{line}\naccount = "{account}"\n' + "".join(f'client = "{name}"\n' for name in client)
            for line, account, *client in rules
        ),
        encoding="utf-8",
    )
    return path


def _write_rows(book: Path, rows: Sequence[Sequence[str]]) -> Path:
    """Rows as (payee[, narration[, category]]), one a day."""
    path = book.parent / "card.csv"
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["Date", "Payee", "Memo", "Category", "Amount"])
        for day, row in enumerate(rows, start=1):
            writer.writerow([f"2026-01-{day:02d}", *row, *[""] * (3 - len(row)), f"-{day}.25"])
    return path


def _import(book: Path, rows: Sequence[Sequence[str]], *rules: tuple[str, ...], account: str = CARD) -> Imported:
    """The preview, from the engine in this process."""
    data = importing.answer(
        book,
        _write_rows(book, rows),
        csv_mapping="date=Date,amount=Amount,payee=Payee,narration=Memo,category=Category",
        csv_account=account,
        rules_file=_write_rules(book, *rules),
    )
    return Imported(
        [next(name for name in row["accounts"] if name != account) for row in data["rows"]],
        [row["rule"] for row in data["rows"]],
        [note for note in data["notes"] if "match" in note or "misread" in note or "--rules" in note],
    )


def _pasted(note: str) -> str:
    """The line a note prints to write into the rules file."""
    printed = re.search(r"For the text itself, write (match = .+)\.\Z", note)
    assert printed is not None, note
    return printed[1]


FIVE = [["UBER *EATS HELP.UBER.COM"], ["UBER *TRIP HELP.UBER.COM"], ["TST* JOE'S"], ["PETSMART # 0123"], ["SPORTS CO"]]
COPIED = [(_match("UBER *EATS"), DINING), (_match("uber"), TRANSPORT), (_match("TST*"), DINING)]
FIVE_NOTES = [
    f"Rule 1 (match 'UBER *EATS') does not match row 1, which holds that text: {COUNT} "
    r"For the text itself, write match = 'UBER \*EATS'.",
    f"Rule 3 (match 'TST*') takes row 4, which does not hold that text: {COUNT} "
    r"For the text itself, write match = 'TST\*'.",
]


@pytest.mark.parametrize("structured", [False, True])
@pytest.mark.parametrize("apply", [False, True])
def test_both_kinds_are_told_and_the_import_is_as_before(book: Path, apply: bool, structured: bool) -> None:
    command = ["--no-input", "--file", str(book), "import", str(_write_rows(book, FIVE)), "--account", CARD]
    options = ["--rules", str(_write_rules(book, *COPIED)), *(["--apply"] if apply else [])]
    result = runner.invoke(app, [*(["--json"] if structured else []), *command, *options])

    assert result.exit_code == 0, result.output
    # What is booked is what the rules say, right or wrong.
    assert book.read_text().count(f"  {DINING}") == (3 if apply else 0)
    if structured:
        data = json.loads(result.stdout)["data"]
        told = data["notes"]
        assert [row["rule"] for row in data["rows"]] == ["uber", "uber", "TST*", "TST*", "TST*"]
        assert (data["ready"], data["written"], data["blocked"]) == (5, 5 if apply else 0, 0)
    else:
        told = result.stderr.splitlines()
        assert "in a rule" not in result.stdout
    assert [line for line in told if line.startswith("Rule ")] == FIVE_NOTES


def test_the_printed_lines_put_the_rows_right(book: Path) -> None:
    before = _import(book, FIVE, *COPIED)
    first, third = map(_pasted, before.notes)
    after = _import(book, FIVE, (first, DINING), COPIED[1], (third, DINING))
    assert before.accounts == [TRANSPORT, TRANSPORT, DINING, DINING, DINING]
    assert after == (
        [DINING, TRANSPORT, DINING, QUEUE, QUEUE],
        [r"UBER \*EATS", "uber", r"TST\*", *["unmatched"] * 2],
        [],
    )


NAMES = {
    # name in the rule and in the row: the reason and the line to paste
    "SQ *BLUE BOTTLE": ("`*` repeats the character before it or leaves it out", r"match = 'SQ \*BLUE BOTTLE'"),
    "A+ TUTORING": ("`+` repeats the character before it", r"match = 'A\+ TUTORING'"),
    "WHERE? CAFE": ("`?` makes the character before it optional", r"match = 'WHERE\? CAFE'"),
    "$5 PIZZA": ("`$` stands for the end of the text", r"match = '\$5 PIZZA'"),
    "^UP BAR": ("`^` stands for the start of the text", r"match = '\^UP BAR'"),
    "C&A (Berlin)": ("`(` and `)` only group what is between them", r"match = 'C&A \(Berlin\)'"),
    "A[1] SHOP": ("`[1]` stands for a single character", r"match = 'A\[1] SHOP'"),
    "GYM {2} GO": ("`{2}` says how often the character before it comes", r"match = 'GYM \{2} GO'"),
    "ACME\\DEPOT": ("`\\` changes what the character after it means", r"match = 'ACME\\DEPOT'"),
    # The first character that does it is named, not the first there is.
    "D.R. {B} #1-A & CO *X": (
        "`*` repeats the character before it or leaves it out",
        r"match = 'D\.R\. \{B} #1-A & CO \*X'",
    ),
    "SALE(?!) CO": ("some of its characters have a meaning of their own", r"match = 'SALE\(\?!\) CO'"),
    # What single quotes cannot hold, and what nobody would see in them.
    "TST* JOE'S PIZZA": (
        "`*` repeats the character before it or leaves it out",
        r'''match = "TST\\* JOE'S PIZZA"''',
    ),
    'JOE\'S "BIG\\DOG" *1': (
        "`\\` changes what the character after it means",
        r'''match = "JOE'S \"BIG\\\\DOG\" \\*1"''',
    ),
    "NB\u00a0SP *X \U000e0041": (
        "`*` repeats the character before it or leaves it out",
        r'match = "NB\u00a0SP \\*X \U000e0041"',
    ),
    "東京カフェ (株)": ("`(` and `)` only group what is between them", r"match = '東京カフェ \(株\)'"),
}


@pytest.mark.parametrize("name", NAMES)
def test_each_special_character_is_told_truly_and_its_line_takes_the_row(book: Path, name: str) -> None:
    reason, line = NAMES[name]
    rows = [["Grocer"], [f"POS {name.lower()} 8005"]]
    before = _import(book, rows, (_match(name), DINING))
    assert before.accounts == [QUEUE, QUEUE]
    (note,) = before.notes
    assert f") does not match row 2, which holds that text: in a rule, {reason}. For the text" in note
    assert _pasted(note) == line
    # The rule is quoted as the line to paste is, so nothing in it is doubled that the file has once.
    assert tomllib.loads("shown = " + note.split("(match ", 1)[1].split(") does not", 1)[0])["shown"] == name
    assert _import(book, rows, (line, DINING)) == ([QUEUE, DINING], ["unmatched", tomllib.loads(line)["match"]], [])


@pytest.mark.parametrize(
    ("name", "other", "reason"),
    [
        ("SQ *", "MOSQUITO JOE", "`*` repeats the character before it or leaves it out"),
        ("DISNEY+", "DISNEY STORE", "`+` repeats the character before it"),
        ("WHO?", "WHOLE FOODS", "`?` makes the character before it optional"),
        ("(SALE)", "WHOLESALE CO", "`(` and `)` only group what is between them"),
        ("E*TRADE", "TRADER JOE'S", "`*` repeats the character before it or leaves it out"),
        ("FOO|BAR", "BARBER", "`|` separates alternatives"),
        # Neither the parentheses nor the star would take that row alone, so neither is named.
        ("(TST*)", "PETSMART", "some of its characters have a meaning of their own"),
    ],
)
def test_a_rule_that_matches_its_name_by_luck_is_told_of_the_other_row(
    book: Path, name: str, other: str, reason: str
) -> None:
    rows = [[f"{name} 12"], ["Grocer"], [other]]
    before = _import(book, rows, (_match(name), DINING))
    assert before.accounts == [DINING, QUEUE, DINING]
    (note,) = before.notes
    assert note.startswith(f"Rule 1 (match '{name}') takes row 3, which does not hold that text: in a rule, {reason}. ")
    assert _import(book, rows, (_pasted(note), DINING)).accounts == [DINING, QUEUE, QUEUE]

    # One half of that says nothing: no row with the text, or no row without it.
    assert _import(book, rows[1:], (_match(name), DINING)).notes == []
    assert _import(book, rows[:2], (_match(name), DINING)).notes == []


def test_a_rule_that_misses_its_name_and_takes_another_row_says_both(book: Path) -> None:
    rows = [["UBER EATS"], ["UBER *EATS"]]
    (note,) = _import(book, rows, (_match("UBER *EATS"), DINING)).notes
    assert ") does not match row 2, which holds that text, and takes row 1, which does not: in a rule, " in note


@pytest.mark.parametrize(
    "pattern",
    [
        "colou*r",
        "ab*",
        ".*",
        r"\d*5",
        "[0-9]*5",
        "(foo)*bar",
        "amazon.*prime",
        "shell|chevron",
        "HELP.UBER.COM",
        "^uber",
    ]
    + [r"UBER \*EATS", r"\bshell\b", "whole foods?", "a.b.c.", "shop$", "[*]eats", "(sq|tst) ?[*]", "uber .?eats"],
)
def test_a_pattern_that_is_meant_as_one_gets_no_note(book: Path, pattern: str) -> None:
    rows = [["UBER *EATS HELP.UBER.COM"], ["HELP UBER COM"], ["COLOUR SHOP"], ["Amazon Prime"], ["SHELL 55"], ["ABBA"]]
    rows += [["WHOLE FOOD"], ["A.B.C. TOYS"], ["ADBECF"], ["FOOBAR (X)"], ["$1.50 [0-9] {2} A+ ^B | C"], ["SQ *CAFE"]]
    assert _import(book, rows, (_match(pattern), DINING)).notes == []


EATS = _match("UBER *EATS")
ESCAPED = _match(r"UBER \*EATS")


@pytest.mark.parametrize(
    ("rules", "told"),
    [
        # An earlier rule takes the row, whatever this one says.
        ([(_match("uber"), TRANSPORT), (EATS, DINING)], []),
        ([(ESCAPED, DINING), (EATS, TRANSPORT)], []),
        # A later one books it the same way.
        ([(EATS, DINING), (_match("eats"), DINING)], []),
        ([(EATS, DINING, "acme"), (_match("eats"), DINING, "acme")], []),
        ([(EATS, DINING, "acme"), (_match("eats"), DINING)], [1]),
        ([(EATS, DINING), (_match(".*"), FUEL)], [1]),
        # The name is spelled out further down, and that rule takes the row.
        ([(EATS, DINING), (ESCAPED, TRANSPORT)], []),
        ([(EATS, DINING), (_match(r"^UBER \*EATS 8005|x"), TRANSPORT)], []),
        # Spelled out in vain, after a rule that takes the row.
        ([(EATS, DINING), (_match("uber"), TRANSPORT), (ESCAPED, DINING)], [1]),
        # Two rules for the row: the second has it only once the first is still wrong.
        ([(EATS, DINING), (EATS, FUEL)], [1]),
        ([(EATS, DINING), (_match("UBER *EATS 8005"), FUEL)], [1]),
        ([(_match("UBER *EATS 8005"), DINING), (_match("UBER *EATS 9"), FUEL), (EATS, FUEL)], [1]),
        # The rule of the account that is imported takes no part.
        ([(EATS, CARD)], []),
        ([(_match("grocer"), CARD), (EATS, DINING)], [2]),
    ],
)
def test_a_name_counts_only_where_its_rule_would_change_the_row(
    book: Path, rules: list[tuple[str, ...]], told: list[int]
) -> None:
    notes = [note for note in _import(book, [["UBER *EATS 8005"]], *rules).notes if "the account being" not in note]
    assert [int(note.split()[1]) for note in notes] == told


@pytest.mark.parametrize(
    ("rows", "rules"),
    [
        # Both spellings side by side: the plain one is for the rows without the star.
        ([["UBER *EATS"], ["UBER EATS"]], [(ESCAPED, DINING), (EATS, DINING)]),
        # The same broker without its star, and any character for a point.
        ([["E*TRADE"], ["ETRADE ACH"], ["E TRADE"]], [(_match("E*TRADE"), DINING)]),
        ([["ST. JOHN+"], ["ST  JOHN+"]], [(_match("ST. JOHN+"), DINING)]),
        ([["C&A (Berlin)"], ["C&A Berlin"]], [(_match(r"C&A \(Berlin\)"), DINING), (_match("C&A (Berlin)"), DINING)]),
        # The bank's own category is that account.
        ([["UBER *EATS", "", DINING]], [(_match("UBER *EATS"), DINING)]),
        # Another rule would book the row the same way.
        ([["TST* JOE"], ["PETSMART"]], [(_match("TST*"), DINING), (_match("petsmart"), DINING)]),
    ],
)
def test_a_row_that_is_like_the_name_or_right_anyway_is_no_reason(
    book: Path, rows: list[list[str]], rules: list[tuple[str, ...]]
) -> None:
    assert _import(book, rows, *rules).notes == []


def test_a_copy_of_the_rule_further_down_is_no_excuse(book: Path) -> None:
    rules = [(_match("TST*"), DINING), (_match("tst*"), DINING)]
    assert len(_import(book, [["TST* JOE"], ["PETSMART"]], *rules).notes) == 1


@pytest.mark.parametrize(
    ("pattern", "rows", "says", "line"),
    [
        ("UBER *EATS|DOORDASH", ["UBER *EATS", "DOORDASH"], "('UBER *EATS' in its match) does not match row 1", 0),
        ("DOORDASH|UBER *EATS", ["DOORDASH 1", "UBER *EATS"], "('UBER *EATS' in its match) does not match row 2", 1),
        ("TST*|DOORDASH", ["TST* JOE", "DOORDASH", "PETSMART"], "('TST*' in its match) takes row 3", 2),
        ("(sq|tst) x|A+ B|SQ *C|D *E", ["SQ *C", "A+ B"], "('SQ *C' in its match) does not match row 1", 3),
        ("SQ *A|B", ["SQ *A|B CO", "SQ *A", "B"], "(match 'SQ *A|B') takes row 3", 4),
        # Both names stand in the file; the note is about the one that took the row.
        ("GYM+|TST*", ["GYM+ A", "TST* JOE", "PETSMART"], "('TST*' in its match) takes row 3", 6),
        ("(lyft|UBER *EATS|x)$", ["LYFT", "UBER *EATS"], "('UBER *EATS' in its match) does not match row 2", 5),
    ],
)
def test_a_name_in_a_list_counts_and_the_whole_list_is_printed(
    book: Path, pattern: str, rows: list[str], says: str, line: int
) -> None:
    lines = [
        r"match = 'UBER \*EATS|DOORDASH'",
        r"match = 'DOORDASH|UBER \*EATS'",
        r"match = 'TST\*|DOORDASH'",
        # Only the names that stand in the file: `(sq|tst) x` may be meant, and `D *E` is not shown to be a name.
        r"match = '(sq|tst) x|A\+ B|SQ \*C|D *E'",
        r"match = 'SQ \*A\|B'",
        r"match = '(lyft|UBER \*EATS|x)$'",
        r"match = 'GYM\+|TST\*'",
    ]
    (note,) = _import(book, [[row] for row in rows], (_match(pattern), DINING)).notes
    assert note.startswith(f"Rule 1 {says}, ")
    # The rows that the other names of the list take are no part of it.
    assert "and takes row" not in note
    assert _pasted(note) == lines[line]
    assert _import(book, [[row] for row in rows], (_pasted(note), DINING)).notes == []


def test_one_note_for_each_rule_and_one_for_all_after_the_fifth(book: Path) -> None:
    names = [f"SQ *SHOP {letter}" for letter in "ABCDEFGH"]
    rows = [[name] for name in names for _ in range(3)]
    *notes, last = _import(book, rows, *[(_match(name), DINING) for name in names]).notes
    # The first of each rule's three rows.
    assert [re.findall(r"^Rule \d|match row \d+", note) for note in notes] == [
        [f"Rule {number}", f"match row {3 * number - 2}"] for number in range(1, 6)
    ]
    assert last == (
        "3 more rule(s) misread a name in the same way: 6, 7, 8. In single quotes, put a backslash before every "
        "\\ . * + ? ^ $ | ( ) [ { that is part of a name."
    )


def test_the_name_is_found_in_every_text_that_rules_read(book: Path) -> None:
    rows = [["Grocer", "SQ *BLUE"], ["Grocer", "", "Health (Fitness)"], ["Cafe\u0301 *U\u0308nal"], ["TWO\r\nLINES *X"]]
    rules = [(_match(name), DINING) for name in ("sq *blue", "health (fitness)", "CAFÉ *ÜNAL", "two lines *x")]
    before = _import(book, rows, *rules)
    assert [note.split("match row ")[1][0] for note in before.notes if note.startswith("Rule ")] == ["1", "2", "3", "4"]
    pasted = [(_pasted(note), DINING) for note in before.notes if note.startswith("Rule ")]
    assert _import(book, rows, *pasted).accounts == [DINING] * 4


def test_the_case_of_letters_is_ignored_as_a_rule_ignores_it(book: Path) -> None:
    # `casefold` makes `ß` and `ss` one, and a regular expression does not: such a line would not take the row.
    assert _import(book, [["STRASSE *X"]], (_match("straße *x"), DINING)).notes == []
    (note,) = _import(book, [["İSTANBUL *X"]], (_match("istanbul *x"), DINING)).notes
    assert _import(book, [["İSTANBUL *X"]], (_pasted(note), DINING)).accounts == [DINING]


def test_a_label_of_the_bank_is_spelled_by_the_note_that_asks_for_a_rule(book: Path) -> None:
    rows = [["Gym", "", "Groceries"], ["Gym", "", "Health (Fitness)"]]
    asked = (
        "Categorize them with --rules (a rule for 'Health (Fitness)' needs match = 'Health \\(Fitness\\)'), or map a "
    )
    (note,) = _import(book, rows, (_match("x"), DINING)).notes
    assert asked in note
    # With a rule of just the label, the note on that rule says it, once.
    label, misread = _import(book, rows, (_match("Health (Fitness)"), DINING)).notes
    assert "Categorize them with --rules, or map a column" in label
    assert _pasted(misread) == "match = 'Health \\(Fitness\\)'"
    assert _import(book, rows, (_pasted(misread), DINING)).accounts == [QUEUE, DINING]
    # A label that matches itself needs nothing.
    (note,) = _import(book, [["Gym", "", "Food & Drink, Misc."]], (_match("x"), DINING)).notes
    assert "Categorize them with --rules, or map a column" in note


@pytest.mark.parametrize(
    ("name", "line"),
    [
        ("*STAR CAFE", r"match = '\*STAR CAFE'"),
        ("CAFE (BERLIN", r"match = 'CAFE \(BERLIN'"),
        ("BERLIN) CAFE", r"match = 'BERLIN\) CAFE'"),
        ("A[1", r"match = 'A\[1'"),
        ("C++ SCHOOL**", r"match = 'C\+\+ SCHOOL\*\*'"),
        ("JOE'S (NY", r'''match = "JOE'S \\(NY"'''),
        ("SHOP [[X", r"match = 'SHOP \[\[X'"),
        ("ACME\\TOOLS", r"match = 'ACME\\TOOLS'"),
        # Of a list only what is no pattern: `amazon.*prime` stays one.
        ("amazon.*prime|CAFE (X", r"match = 'amazon.*prime|CAFE \(X'"),
    ],
)
def test_a_name_that_is_no_pattern_is_refused_with_its_spelling(book: Path, name: str, line: str) -> None:
    # Python's own warning of a `[[` would stand on the screen beside the refusal.
    with warnings.catch_warnings(action="error"), pytest.raises(UsageError) as refused:
        _import(book, [["Grocer"]], (_match(name), DINING))
    said = str(refused.value)
    assert f"Rule 1 has an invalid regex {name!r}: " in said
    assert said.endswith(f" For a name with such characters in it, write {line}.")
    text = name.rpartition("|")[2]
    assert _import(book, [[f"POS {text} 1"]], (line, DINING)).accounts == [DINING]


@pytest.mark.parametrize("pattern", [r"\bshell(", "costco (|"])
def test_a_broken_pattern_that_is_no_name_gets_no_spelling(pattern: str) -> None:
    with pytest.raises(UsageError, match="has an invalid regex") as refused:
        csv_mapper.CsvRule.compile(0, {"match": pattern, "account": DINING})
    assert "For a name" not in str(refused.value)


def test_the_row_is_the_previews_whatever_becomes_of_it(book: Path) -> None:
    """Numbered past blank and pending rows; a row the ledger has and one it blocks count too."""
    ledger = book.read_text().replace("2025-01-01 open Liabilities:Card\n", "2026-01-02 open Liabilities:Card USD\n")
    book.write_text(ledger)
    export = book.parent / "card.csv"
    export.write_text(
        "Date,Payee,Status,Amount\n2025-12-30,SQ *A,Posted,-1.00\n,,,\n2026-01-03,SQ *B,Pending,-2.00\n"
        "2026-01-04,SQ *B,Posted,3.00\n"
    )
    rules = _write_rules(book, (_match("SQ *B"), DINING), (_match("SQ *A"), DINING), (_match("x"), DINING))
    options: dict[str, Any] = {
        "csv_mapping": "date=Date,amount=Amount,payee=Payee,status=Status",
        "csv_account": CARD,
        "rules_file": rules,
    }

    def rows_told(answer: dict[str, Any]) -> tuple[list[str], list[str]]:
        told = [re.findall(r"match row (\d+)", note) for note in answer["notes"] if note.startswith("Rule ")]
        return [row["status"] for row in answer["rows"]], [number for numbers in told for number in numbers]

    assert rows_told(importing.answer(book, export, **options)) == (["blocked", "new"], ["2", "1"])
    export.write_text(export.read_text().replace("2025-12-30,SQ *A,Posted,-1.00\n", ""))
    importing.answer(book, export, **options, apply=True)
    assert rows_told(importing.answer(book, export, **options)) == (["duplicate"], ["1"])


def test_next_months_import_from_memory_says_it_too(book: Path) -> None:
    export, rules = _write_rows(book, FIVE), _write_rules(book, *COPIED)
    first = ["--account", CARD, "--rules", str(rules)]
    for flags in (first, []):
        result = runner.invoke(app, ["--json", "--no-input", "--file", str(book), "import", str(export), *flags])
        assert result.exit_code == 0, result.output
        notes = json.loads(result.stdout)["data"]["notes"]
        assert [note for note in notes if note.startswith("Rule ")] == FIVE_NOTES


def test_an_ofx_statement_is_read_the_same_way(
    book: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    names = ["GROCER", "SQ *BLUE BOTTLE", "PETSMART", "TST* JOE"]
    rows: list[OfxRow] = [("DEBIT", f"2026080{n}", f"-{n}.50", f"T-{n}", name, None) for n, name in enumerate(names, 1)]
    export = write_ofx(book.parent / "card.ofx", rows)

    def notes_and_rules(*lines: str) -> tuple[list[str], list[str]]:
        rules = _write_rules(book, *[(line, DINING) for line in lines])
        command = ["--json", "--no-input", "--file", str(book), "import", str(export), "--account", CARD]
        result = runner.invoke(app, [*command, "--rules", str(rules)])
        assert result.exit_code == 0, result.output
        data = json.loads(result.stdout)["data"]
        return [note for note in data["notes"] if "For the text" in note], [row["rule"] for row in data["rows"]]

    notes, _ = notes_and_rules(_match("SQ *BLUE"), _match("TST*"))
    assert [re.findall(r"^Rule \d|row \d", note) for note in notes] == [["Rule 1", "row 2"], ["Rule 2", "row 3"]]
    notes, taken = notes_and_rules(*map(_pasted, notes))
    assert (notes, taken) == ([], ["unmatched", r"SQ \*BLUE", "unmatched", r"TST\*"])


def test_the_text_of_a_name_is_compared_composed(book: Path) -> None:
    decomposed = unicodedata.normalize("NFD", "Café *Ünal")
    (note,) = _import(book, [["CAFÉ *ÜNAL"]], (_match(decomposed), DINING)).notes
    assert _import(book, [["CAFÉ *ÜNAL"]], (_pasted(note), DINING)).accounts == [DINING]

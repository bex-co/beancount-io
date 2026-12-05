"""A piped or saved answer reads as the model wrote it (w1/531).

`bea ask QUESTION --print > FILE` sized its console to the widest source line
(w5/750). Markdown joins a paragraph's lines, so the joined line was
hard-wrapped where the model never broke it, a bullet, a quote, a code block
or a link's target pushed a line past that width the same way, and Rich padded
every line with spaces to the console width. Off a terminal, each line the
model wrote is now one line, laid out wide enough that nothing wraps, with no
padding. A terminal still reflows paragraphs to its own width.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from cli.ask.render import print_answer
from tests.conftest import StubModel, model_answer
from tests.test_into_glob_create import _env

LEDGER = 'option "operating_currency" "EUR"\n2026-01-01 open Assets:Bank EUR\n'
LONG = "The only food purchase was Lunch at Cafe on 2026-01-06, paid from Assets:Bank."
ANSWER = f"Total spent on food: 12.50 EUR.\n{LONG}\n\nNo other food entries.\n"
URL = "https://example.com/reports/2026/january/food-and-dining/lunch-at-cafe-receipt"
COMMAND = "bea add transaction 2026-01-06 'Cafe' --posting 'Expenses:Food 12.50 EUR' --posting Assets:Bank"
WIDE_A = "Expenses:Food:Restaurants:Lunch-at-Cafe"
WIDE_B = "Assets:Bank:Checking:Joint-Account-Main"


def _padded(shown: str) -> list[str]:
    return [line for line in shown.splitlines() if line != line.rstrip()]


@pytest.mark.parametrize("into", ["file", "pipe"])
def test_print_keeps_the_lines_the_model_wrote(tmp_path: Path, stub_model: StubModel, into: str) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER, encoding="utf-8")
    stub_model.reply = lambda n: model_answer(ANSWER)
    env = _env(tmp_path)
    env.update(BEA_TOKEN="stub-token", BEA_API_URL=stub_model.url, NO_PROXY="127.0.0.1,localhost")
    env.pop("COLUMNS", None)
    saved = tmp_path / "answer.txt"
    with saved.open("w", encoding="utf-8") as file:
        result = subprocess.run(
            [sys.executable, "-m", "cli.main", "--file", str(ledger), "ask", "probe", "--print"],
            env=env,
            cwd=tmp_path,
            stdin=subprocess.DEVNULL,
            stdout=file if into == "file" else subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=60,
        )
    shown = saved.read_text(encoding="utf-8") if into == "file" else result.stdout

    assert result.returncode == 0, result.stderr
    # Not re-wrapped at the widest source line, and not padded to it.
    assert shown == ANSWER, shown


@pytest.mark.parametrize(
    ("answer", "whole"),
    [
        (f"- {LONG}\n- short\n", f"• {LONG}"),
        (f"- top\n  - {LONG}\n", f"• {LONG}"),
        (f"> {LONG}\n", LONG),
        (f"Run:\n\n```\n{COMMAND}\n```\n", COMMAND),
        (f"See <{URL}>.\n", f"See {URL} ({URL})."),
        (f"See [the receipt][r] now.\n\n[r]: {URL}\n", f"See the receipt ({URL}) now."),
        ("Payee was \x1b[31m Cafe on 2026-01-06.\n", "Payee was \\x1b[31m Cafe on 2026-01-06."),
    ],
    ids=["bullet", "nested-bullet", "quote", "code-block", "autolink", "reference-link", "escaped-control"],
)
def test_a_piped_answer_wraps_no_line(answer: str, whole: str, capsys: pytest.CaptureFixture[str]) -> None:
    print_answer(answer)
    shown = capsys.readouterr().out

    assert whole in shown, shown
    assert not _padded(shown), shown


def test_a_piped_table_is_as_wide_as_its_widest_cells(capsys: pytest.CaptureFixture[str]) -> None:
    # The widest cells sit in different rows, so no source line is as wide
    # as the table: sized by its lines, the table folded both of them.
    print_answer(f"| From | To |\n|---|---|\n| {WIDE_A} | x |\n| y | {WIDE_B} |\n")
    shown = capsys.readouterr().out

    rows = [line.split() for line in shown.splitlines()]
    assert [WIDE_A, "x"] in rows, shown
    assert ["y", WIDE_B] in rows, shown
    assert not _padded(shown), shown


def test_a_piped_heading_and_rule_add_no_padding(capsys: pytest.CaptureFixture[str]) -> None:
    print_answer(f"# Food in January\n\n{LONG}\n\n---\n\nNo other food entries.\n")
    shown = capsys.readouterr().out.splitlines()

    # Not centered, nor a rule stretched across a width nobody chose.
    assert shown[0] == "Food in January", shown
    assert "---" in shown, shown
    assert not _padded("\n".join(shown)), shown


def test_a_terminal_still_reflows_a_paragraph(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("COLUMNS", "120")
    monkeypatch.setenv("NO_COLOR", "1")
    monkeypatch.setattr(sys.stdout, "isatty", lambda: True)

    print_answer(ANSWER)

    assert f"Total spent on food: 12.50 EUR. {LONG}" in capsys.readouterr().out

"""A refusal at the `bea query` prompt gives the one-shot's reason and recipes (w1/653).

The explanations lived behind the one-shot path, so the prompt printed
Beanquery's internals (`missing: "None"`, `"Column(name='tags')"`) and no
advice, and `.explain … FROM accounts` planned a table the query does not read.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

from tests.query_terminal import QueryTerminal

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-05 * "Cafe" "Coffee" #trip
  Expenses:Food  4.00 USD
  Assets:Checking
2026-01-06 query "bytag" "SELECT tags, count(*) GROUP BY tags"
"""
INTERNALS = ("Column(", "Function(", "<class", '"None"', "Traceback")
UNGROUPED = "SELECT account, sum(position) GROUP BY account ORDER BY date"
# What is typed, the reason it is refused for, and one line of the advice under it.
REFUSALS = [
    ("SELECT tags, count(*) GROUP BY tags", "BQL cannot group by tags (set)", "Counts per combination: SELECT joinstr"),
    (UNGROUPED, "it orders by date, which it does not group by", "GROUP BY account, date"),
    ("SELECT account, count(*), 2 AS weight GROUP BY account", "it selects 2, which", "GROUP BY account, 3"),
    ("SELECT date WHERE 'x' = ANY(payee)", "ANY needs a set, a list or a subquery, not payee (str)", "IN tags"),
    ("SELECT acount", 'column "acount" not found', "Did you mean account, accounts, other_accounts?"),
    (".run bytag", "BQL cannot group by tags (set)", "Counts per combination: SELECT joinstr"),
    (f".explain {UNGROUPED}", "it orders by date, which it does not group by", "GROUP BY account, date"),
    (".explain SELECT date WHERE date = 2026-02-30", "invalid date literal", "Write dates as YYYY-MM-DD"),
    (".explain SELECT length(accounts)", "BQL cannot apply length to accounts", "Select accounts without the function"),
]
SHELLS = pytest.mark.parametrize("native", [False, True], ids=["file", "source"])


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(LEDGER, encoding="utf-8")
    return path


def _shell_args(ledger: Path, native: bool) -> list[str]:
    return ["query", "--source", str(ledger)] if native else ["--file", str(ledger), "query"]


def _one_shot(tmp_path: Path, ledger: Path, native: bool, line: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        HOME=str(tmp_path / "home"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        NO_COLOR="1",
    )
    return subprocess.run(
        [str(ROOT / ".venv/bin/bea"), *_shell_args(ledger, native), line],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


def _caret_target(reply: str, shown: str) -> str:
    """The text of the line ending in `shown` that the caret line right under it starts at."""
    lines = reply.splitlines()
    index = next(i for i, line in enumerate(lines) if set(line.strip("| ")) == {"^"})
    assert lines[index - 1].endswith(shown)
    return lines[index - 1][lines[index].index("^") :]


@SHELLS
def test_the_prompt_gives_the_reason_and_the_recipe(tmp_path: Path, ledger: Path, native: bool) -> None:
    with QueryTerminal(tmp_path, _shell_args(ledger, native)) as shell:
        shell.read("beanquery>")
        for line, reason, advice in REFUSALS:
            shell.send(line)
            reply = shell.read("beanquery>")
            assert reason in reply, line
            assert advice in reply, line
            assert not [text for text in INTERNALS if text in reply], line

        shell.send("SELECT count(*) AS n")
        assert "\n2\n" in shell.read("beanquery>"), "the session keeps answering afterwards"
        assert shell.finish() == 0


@SHELLS
def test_the_prompt_says_every_line_the_one_shot_says(tmp_path: Path, ledger: Path, native: bool) -> None:
    done = _one_shot(tmp_path, ledger, native, UNGROUPED)
    assert done.returncode == 2
    said = [line.strip() for line in done.stderr.splitlines() if line.strip()]
    said[0] = said[0].split(": ", 1)[1]

    with QueryTerminal(tmp_path, _shell_args(ledger, native)) as shell:
        shell.read("beanquery>")
        shell.send(UNGROUPED)
        reply = shell.read("beanquery>").splitlines()
    assert [line for line in reply if line.strip() and UNGROUPED not in line] == [*said, "beanquery> "]


@SHELLS
def test_the_tables_hint_is_the_command_the_prompt_takes(tmp_path: Path, ledger: Path, native: bool) -> None:
    with QueryTerminal(tmp_path, _shell_args(ledger, native)) as shell:
        shell.read("beanquery>")
        shell.send("SELECT acount")
        reply = shell.read("beanquery>")
    assert 'error: column "acount" not found in table "postings"\n| SELECT acount\n|        ^^^^^^\n' in reply
    assert "\nRun .tables to list what you can query.\n" in reply


@SHELLS
@pytest.mark.parametrize(
    ("line", "at"),
    [(".explain SELECT acount", "acount"), (".parse SELECT nope nope", "nope")],
    ids=["explain", "parse"],
)
def test_the_caret_is_counted_from_the_bql(tmp_path: Path, ledger: Path, native: bool, line: str, at: str) -> None:
    done = _one_shot(tmp_path, ledger, native, line)
    assert done.returncode == 2
    assert _caret_target(done.stderr, line.split(" ", 1)[1]) == at

    with QueryTerminal(tmp_path, _shell_args(ledger, native)) as shell:
        shell.read("beanquery>")
        shell.send(line)
        assert _caret_target(shell.read("beanquery>"), line.split(" ", 1)[1]) == at


@SHELLS
def test_explain_plans_the_table_the_query_reads(tmp_path: Path, ledger: Path, native: bool) -> None:
    """`--source` keeps upstream's reading of `FROM accounts`: a filter on postings."""
    table = "PostingsTable" if native else "AccountsTable"
    line = ".explain SELECT count(*) FROM accounts"
    assert table in _one_shot(tmp_path, ledger, native, line).stdout

    with QueryTerminal(tmp_path, _shell_args(ledger, native)) as shell:
        shell.read("beanquery>")
        shell.send(line)
        assert table in shell.read("beanquery>")
        shell.send(".parse SELECT count(*) FROM accounts")
        assert ("from-clause: (table" in shell.read("beanquery>")) is not native
        assert shell.finish() == 0


@SHELLS
def test_debug_adds_the_stack_under_the_caret_and_the_advice(tmp_path: Path, ledger: Path, native: bool) -> None:
    with QueryTerminal(tmp_path, ["--debug", *_shell_args(ledger, native)]) as shell:
        shell.read("beanquery>")
        shell.send(".explain SELECT acount")
        reply = shell.read("beanquery>")
    assert (
        reply.index("^^^^^^") < reply.index("Did you mean account") < reply.index("Traceback (most recent call last)")
    )

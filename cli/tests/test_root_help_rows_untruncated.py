"""Every `--help` command list prints each summary whole (w5/264, w5/752, w1/482).

click cuts a summary that overruns the row at a word boundary and appends
`...`. The root list is the first thing a newcomer reads, and five commands
added after the summaries were first shortened had grown past the limit again
(w5/264); thirteen sub-group rows had too (w5/752).

The pages are rendered by the real executable in a subprocess, at the width a
terminal gets. click formats help at `min(COLUMNS, 80) - 2`, so 78 columns on
any terminal at least 80 wide, but `CliRunner` pins every page at 80. That gave
each row two characters the real CLI does not have: a 67-character `cloud
logout` summary passed here and printed cut in a terminal (w1/482). The groups
are walked from the command tree rather than listed by hand, so a new group,
like `update` was, is covered the day it is added.
"""

from __future__ import annotations

import functools
import os
import subprocess
import sys
from typing import Any

import pytest
import typer

from cli.main import app


def _walk(command: Any, path: tuple[str, ...], found: dict[tuple[str, ...], dict[str, str]]) -> None:
    """Record each group's visible subcommands with the summary each declares, whole."""
    if not hasattr(command, "list_commands"):
        return
    ctx = typer.Context(command, info_name=path[-1] if path else "bea")
    members = {
        name: sub for name in command.list_commands(ctx) if (sub := command.get_command(ctx, name)) and not sub.hidden
    }
    found[path] = {name: sub.get_short_help_str(limit=sys.maxsize) for name, sub in members.items()}
    for name, sub in members.items():
        _walk(sub, (*path, name), found)


GROUPS: dict[tuple[str, ...], dict[str, str]] = {}
_walk(typer.main.get_command(app), (), GROUPS)


@functools.cache
def _help_page(path: tuple[str, ...], columns: int) -> str:
    """`bea <path> --help` as the real executable prints it for a terminal `columns` wide."""
    result = subprocess.run(
        [sys.executable, "-m", "cli.main", *path, "--help"],
        env={**os.environ, "COLUMNS": str(columns)},
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    return result.stdout


def _rows(path: tuple[str, ...], columns: int = 80) -> dict[str, str]:
    """Each command row's summary on a help page, keyed by name."""
    rows: dict[str, str] = {}
    in_panel = False
    for line in _help_page(path, columns).splitlines():
        if not line.startswith(" "):
            # Panel titles name the commands' home; `Options:` rows are not commands.
            in_panel = line.endswith(":") and not line.startswith(("Usage", "Options"))
        elif in_panel and line.strip():
            name, _, summary = line.strip().partition(" ")
            rows[name] = summary.strip()
    return rows


def test_the_walk_reaches_every_group() -> None:
    # A walk that found nothing would make the check below vacuous.
    assert {
        (),
        ("add",),
        ("update",),
        ("list",),
        ("report",),
        ("doctor",),
        ("ingest",),
        ("engine",),
        ("cloud",),
        ("cloud", "ledger"),
        ("cloud", "git"),
    } <= set(GROUPS)


@pytest.mark.parametrize("path", list(GROUPS), ids=lambda path: " ".join(path) or "bea")
@pytest.mark.parametrize("columns", [80, 200])
def test_every_command_row_prints_its_whole_summary(path: tuple[str, ...], columns: int) -> None:
    # Equal key sets prove the rows read are the real ones, each on one line;
    # equal values prove no summary lost its tail to `...`.
    assert _rows(path, columns) == GROUPS[path]


@pytest.mark.parametrize(
    ("path", "command", "summary"),
    [
        # The root list (w5/264).
        ((), "init", "Create main.bean with common accounts."),
        ((), "import", "Preview bank-export entries; write with --apply."),
        ((), "query", "Run BQL queries against a local ledger."),
        ((), "ask", "Ask about a local ledger via hosted AI."),
        ((), "cloud", "Hosted ledgers and AI proxy; see 'cloud login'."),
        ((), "price", "Inspect managed price includes, or fetch bean-price quotes."),
        ((), "example", "Generate an example ledger (delegates to bean-example)."),
        ((), "treeify", "Render a column as an ASCII tree (delegates to treeify)."),
        ((), "ingest", "Run Beangulp identify/extract/archive via your ingest script."),
        ((), "engine", "Manage the Beancount engine and its optional features."),
        # The sub-groups (w5/752).
        (("list",), "transaction", "List recent transactions and their amounts."),
        (("report",), "income-statement", "Income, expenses, and profit by interval."),
        (("report",), "balance-sheet", "Assets, liabilities, and equity."),
        (("report",), "trial-balance", "All five account types, with signed balances."),
        (("add",), "close", "Append a close directive."),
        (("add",), "balance", "Append a balance assertion, or pad from another account."),
        (("add",), "price", "Append a price directive."),
        (("engine",), "status", "Show which engine serves local commands."),
        (("engine",), "enable", "Install a reviewed optional package."),
        (("cloud",), "login", "Log in by device flow."),
        (("cloud",), "status", "Show the current login."),
        (("cloud", "ledger"), "list", "List accessible ledgers."),
        (("ingest",), "identify", "Identify which importer matches each document."),
        (("ingest",), "extract", "Extract raw entries from documents."),
        # Grown past the row again after w5/752 (w1/482).
        (("update",), "transactions", "Recategorize many transactions from a JSON or CSV mapping."),
        (("cloud",), "logout", "Log out: revoke the session and the Git token."),
    ],
)
def test_the_shortened_summaries_print_whole(path: tuple[str, ...], command: str, summary: str) -> None:
    assert _rows(path)[command] == summary


@pytest.mark.parametrize(
    ("path", "detail"),
    [
        (("ingest",), "Requires 'bea engine enable beangulp'."),
        (("report", "balance-sheet"), "Includes current earnings and valuation adjustments."),
        (("add", "price"), "An exact ledger-authored date/commodity/amount match is reported"),
        (("engine", "status"), "which optional features are enabled"),
        (("engine", "enable"), "never into the bea frontend"),
        (("cloud", "login"), "$BEA_CONFIG_DIR, $XDG_CONFIG_HOME/bea or ~/.config/bea"),
        (("cloud", "logout"), "and clears the stored credentials"),
        (("cloud", "status"), "where the credential came from, the server it is for"),
        (("cloud", "ledger", "list"), "restricted to the credential's ledger pin when present"),
        (("ingest", "extract"), "This is not bea import --apply."),
    ],
)
def test_the_detail_that_left_the_row_survives_in_the_body(path: tuple[str, ...], detail: str) -> None:
    # Shortening a row must move its meaning down the page, never delete it.
    # Whitespace is collapsed first: line wraps are rendering, not content.
    assert detail in " ".join(_help_page(path, 80).split())


@pytest.mark.parametrize("columns", [80, 200])
def test_the_csv_example_never_splits_a_field_mid_word(columns: int) -> None:
    # The mapping example is one 52-character token without spaces, so click
    # could only wrap it mid-word; spaces after the commas give it breakpoints.
    # (At widths narrower than the token itself no breakpoint can help.)
    assert any("narration=Description" in line for line in _help_page(("import",), columns).splitlines())

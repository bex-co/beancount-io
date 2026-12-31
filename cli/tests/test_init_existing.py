"""`bea init --existing` (w1/m42): agent files for a ledger bea did not create.

The ledger is read, never written: every test that runs the command compares
the ledger files' bytes before and after. The `AGENTS.md` it writes states the
ledger's own root, includes, currencies, accounts, plugins and check command.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

from cli.agent_guidance import EXISTING_TEMPLATE, existing_agents_text
from tests.report_helpers import CLI_ROOT, _run, bea, run_env
from tests.test_price import _run_bea, _write_managed_ledger
from tests.test_price import feed_server as feed_server

SKILL_TEMPLATE = CLI_ROOT.parent / "skills" / "beancount-init" / "references" / "agents-template.md"

ROOT = """\
option "title" "Household"
option "operating_currency" "EUR"
include "2025.bean"
include "accounts.bean"
"""
ACCOUNTS = """\
2025-01-01 open Assets:Bank:Checking EUR
2025-01-01 open Expenses:Food
2025-01-01 open Equity:Opening
2025-06-01 close Expenses:Food
"""
YEAR = """\
2025-01-02 * "Bakery"
  Expenses:Food  4.50 EUR
  Assets:Bank:Checking
"""
PLUGIN = '__plugins__ = ["mark"]\n\n\ndef mark(entries, options):\n    return entries, []\n'


def _books(tmp_path: Path, *, root: str = ROOT) -> Path:
    books = tmp_path / "books"
    books.mkdir()
    (books / "household.beancount").write_text(root)
    (books / "accounts.bean").write_text(ACCOUNTS)
    (books / "2025.bean").write_text(YEAR)
    return books


def _digests(folder: Path) -> dict[str, str]:
    """Every file under `folder` except the agent files, by content."""
    return {
        str(path.relative_to(folder)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(folder.rglob("*"))
        if path.is_file() and path.name not in {"AGENTS.md", "CLAUDE.md"}
    }


def test_a_multi_file_ledger_is_described_as_it_is_and_left_unchanged(tmp_path: Path) -> None:
    books = _books(tmp_path)
    before = _digests(books)
    run = bea(["--no-input", "init", "--existing", str(books / "household.beancount")], tmp_path)
    assert run.returncode == 0, run.stderr
    assert _digests(books) == before
    agents = (books / "AGENTS.md").read_text()
    assert "The root file is\n`household.beancount`; it includes 2 other files: `2025.bean`, `accounts.bean`." in agents
    assert "unless a write names an included file with `--into` (for example `--into 2025.bean`)" in agents
    assert "Operating currency: EUR. Open accounts: Assets:Bank:Checking, Equity:Opening." in agents
    assert "Plugins: none." in agents
    assert "run `bea --file household.beancount check` from this folder. The root check must pass" in agents
    assert (books / "CLAUDE.md").read_text() == "@AGENTS.md\n"
    assert "Read household.beancount: 3 files, 2 open accounts, EUR. No ledger file was changed." in run.stdout
    # A clean ledger needs no attention and claims no errors.
    assert "Needs attention" not in run.stdout and "error" not in run.stderr
    # Exactly the two agent files were added: no cache, bytecode or Git state.
    assert sorted(p.name for p in books.iterdir()) == [
        "2025.bean",
        "AGENTS.md",
        "CLAUDE.md",
        "accounts.bean",
        "household.beancount",
    ]


def test_a_folder_with_two_roots_is_refused_and_nothing_is_written(tmp_path: Path) -> None:
    books = _books(tmp_path)
    (books / "other.beancount").write_text('option "title" "Other"\n')
    before = sorted(p.name for p in books.iterdir())
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 2
    assert "household.beancount, other.beancount" in run.stderr and "Name the root" in run.stderr
    assert sorted(p.name for p in books.iterdir()) == before


def test_bea_default_names_win_in_a_folder(tmp_path: Path) -> None:
    books = _books(tmp_path)
    (books / "main.bean").write_text('option "operating_currency" "USD"\n')
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert (
        "The root file is\n`main.bean`, which includes no other files. Put new entries in `main.bean`."
        in (books / "AGENTS.md").read_text()
    )


def test_the_global_file_option_names_the_root(tmp_path: Path) -> None:
    books = _books(tmp_path)
    (books / "other.beancount").write_text('option "title" "Other"\n')
    run = bea(["--no-input", "--file", str(books / "household.beancount"), "init", "--existing"], tmp_path)
    assert run.returncode == 0, run.stderr
    assert "`household.beancount`; it includes 2 other files" in (books / "AGENTS.md").read_text()
    both = bea(["--no-input", "--file", str(books / "household.beancount"), "init", "--existing", str(books)], tmp_path)
    assert both.returncode == 2 and "Choose either --file or an init directory" in both.stderr


def test_file_and_directory_targets_are_refused_by_name(tmp_path: Path) -> None:
    books = _books(tmp_path)
    run = bea(["--no-input", "--file", str(books), "init", "--existing"], tmp_path)
    assert run.returncode == 2 and "is not a regular file" in run.stderr
    run = bea(["--no-input", "init", "--existing", str(books / "missing.bean")], tmp_path)
    assert run.returncode == 2 and "No ledger file at" in run.stderr
    empty = tmp_path / "empty"
    empty.mkdir()
    run = bea(["--no-input", "init", "--existing", str(empty)], tmp_path)
    assert run.returncode == 2 and "No .bean or .beancount ledger" in run.stderr
    assert not (books / "AGENTS.md").exists() and not list(empty.iterdir())


@pytest.mark.parametrize(
    "option",
    [["--currency", "USD"], ["--date", "2026-01-01"], ["--preset", "personal@1"], ["--opening-balance", "X 1"]],
)
def test_new_ledger_options_are_refused(tmp_path: Path, option: list[str]) -> None:
    books = _books(tmp_path)
    run = bea(["--no-input", "init", "--existing", str(books / "household.beancount"), *option], tmp_path)
    assert run.returncode == 2
    assert f"{option[0]} only applies to a new ledger" in run.stderr
    assert not (books / "AGENTS.md").exists()


def test_existing_agent_files_are_kept_byte_for_byte(tmp_path: Path) -> None:
    books = _books(tmp_path)
    (books / "CLAUDE.md").write_bytes(b"my claude rules\r\n")
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert (books / "CLAUDE.md").read_bytes() == b"my claude rules\r\n"
    assert (books / "AGENTS.md").is_file()
    assert "CLAUDE.md already exists; left unchanged." in run.stderr
    written = (books / "AGENTS.md").read_bytes()
    again = bea(["--no-input", "--json", "init", "--existing", str(books)], tmp_path)
    assert again.returncode == 0, again.stderr
    assert json.loads(again.stdout)["data"]["agent_files"] == {"AGENTS.md": "kept", "CLAUDE.md": "skipped"}
    assert (books / "AGENTS.md").read_bytes() == written


def test_a_kept_agents_file_without_claude_md_gets_the_bridge_as_a_next_step(tmp_path: Path) -> None:
    """w1/389: Claude Code reads CLAUDE.md; the bridge is offered, never written unasked."""
    books = _books(tmp_path)
    (books / "AGENTS.md").write_bytes(b"# Ledger rules\n\nUse bea.\n")
    before = _digests(books)
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert (
        "AGENTS.md already exists; left unchanged, and CLAUDE.md was not written. "
        "For Claude Code, add a CLAUDE.md containing exactly @AGENTS.md."
    ) in run.stderr
    assert "does not import AGENTS.md" not in run.stderr
    assert (books / "AGENTS.md").read_bytes() == b"# Ledger rules\n\nUse bea.\n"
    assert not (books / "CLAUDE.md").exists()
    assert _digests(books) == before
    again = bea(["--no-input", "--json", "init", "--existing", str(books)], tmp_path)
    assert again.returncode == 0, again.stderr
    assert json.loads(again.stdout)["data"]["agent_files"] == {"AGENTS.md": "kept", "CLAUDE.md": "skipped"}
    assert not (books / "CLAUDE.md").exists()


def test_a_kept_agents_file_beside_a_bridge_draws_no_step(tmp_path: Path) -> None:
    books = _books(tmp_path)
    (books / "AGENTS.md").write_bytes(b"# Ledger rules\n")
    (books / "CLAUDE.md").write_bytes(b"@AGENTS.md\n")
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert "AGENTS.md already exists; left unchanged, and CLAUDE.md was not written.\n" in run.stderr
    assert "For Claude Code" not in run.stderr
    assert (books / "CLAUDE.md").read_bytes() == b"@AGENTS.md\n"


def test_a_ledger_with_errors_gets_its_files_and_a_count(tmp_path: Path) -> None:
    books = _books(tmp_path, root=ROOT + '\n2025-02-01 * "Unknown"\n  Expenses:Nope  1 EUR\n  Assets:Bank:Checking\n')
    before = _digests(books)
    run = bea(["--no-input", "init", "--existing", str(books / "household.beancount")], tmp_path)
    assert run.returncode == 0, run.stderr
    assert _digests(books) == before
    assert "loads with 1 error today; AGENTS.md asks agents to add none" in run.stderr
    agents = (books / "AGENTS.md").read_text()
    assert re.search(r"On \d{4}-\d\d-\d\d it reported 1 error; a change must not add any\.", agents)


IMPORT_HINT = (
    "CLAUDE.md does not import AGENTS.md, so Claude Code reads different instructions than other agents. "
    "Add a line containing exactly @AGENTS.md."
)
_WITH_ERROR = ROOT + '\n2025-02-01 * "Unknown"\n  Expenses:Nope  1 EUR\n  Assets:Bank:Checking\n'


def test_a_kept_agents_file_is_not_said_to_record_the_baseline(tmp_path: Path) -> None:
    """w1/263 case A: the user's own AGENTS.md asks nothing about errors."""
    books = _books(tmp_path, root=_WITH_ERROR)
    (books / "AGENTS.md").write_bytes(b"# Team notes\n")
    (books / "CLAUDE.md").write_bytes(b"# Claude notes\n")
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert "The ledger loads with 1 error today." in run.stderr
    assert "asks agents to add none" not in run.stderr
    assert IMPORT_HINT in run.stderr
    assert (books / "AGENTS.md").read_bytes() == b"# Team notes\n"
    assert (books / "CLAUDE.md").read_bytes() == b"# Claude notes\n"


def test_a_kept_claude_file_that_does_not_import_agents_is_named(tmp_path: Path) -> None:
    """w1/263 case B: Claude Code would never read the AGENTS.md bea just wrote."""
    books = _books(tmp_path, root=_WITH_ERROR)
    (books / "CLAUDE.md").write_bytes(b"# Claude notes\n")
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert "CLAUDE.md already exists; left unchanged." in run.stderr
    assert IMPORT_HINT in run.stderr
    assert "loads with 1 error today; AGENTS.md asks agents to add none." in run.stderr
    assert (books / "CLAUDE.md").read_bytes() == b"# Claude notes\n"


def test_a_kept_claude_file_that_imports_agents_draws_no_hint(tmp_path: Path) -> None:
    books = _books(tmp_path)
    (books / "CLAUDE.md").write_text("Read @./AGENTS.md first.\n")
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert "CLAUDE.md already exists; left unchanged." in run.stderr
    assert "does not import AGENTS.md" not in run.stderr


@pytest.mark.parametrize("newline", [b"\n", b"\r\n"], ids=["lf", "crlf"])
def test_a_kept_bom_led_claude_file_that_imports_agents_draws_no_hint(tmp_path: Path, newline: bytes) -> None:
    """w1/586: a byte-order mark before `@AGENTS.md` is not part of the import line."""
    books = _books(tmp_path)
    (books / "AGENTS.md").write_bytes(b"# Ledger rules\n")
    claude = b"\xef\xbb\xbf@AGENTS.md" + newline
    (books / "CLAUDE.md").write_bytes(claude)
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert "AGENTS.md already exists; left unchanged, and CLAUDE.md was not written.\n" in run.stderr
    assert "does not import AGENTS.md" not in run.stderr
    assert (books / "CLAUDE.md").read_bytes() == claude


def test_a_kept_bom_led_claude_file_without_the_import_is_named(tmp_path: Path) -> None:
    books = _books(tmp_path)
    (books / "CLAUDE.md").write_bytes(b"\xef\xbb\xbf# Claude notes\r\n")
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert IMPORT_HINT in run.stderr


def test_writing_both_files_keeps_the_baseline_text(tmp_path: Path) -> None:
    books = _books(tmp_path, root=_WITH_ERROR)
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert "The ledger loads with 1 error today; AGENTS.md asks agents to add none." in run.stderr
    assert "does not import AGENTS.md" not in run.stderr
    assert "already exists" not in run.stderr and "For Claude Code" not in run.stderr
    assert "Wrote AGENTS.md and CLAUDE.md beside the ledger." in run.stdout


def _bea_with_pythonpath(tmp_path: Path, cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    """`bea` run from `cwd` with `PYTHONPATH=.` added, as AGENTS.md tells agents to."""
    env = run_env(tmp_path)
    env["PYTHONPATH"] = f"{env['PYTHONPATH']}{os.pathsep}."
    return _run([sys.executable, "-m", "cli.main", *args], env, cwd)


def _bea_in(tmp_path: Path, cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    """`bea` run from `cwd` with only the test's own `PYTHONPATH`."""
    return _run([sys.executable, "-m", "cli.main", *args], run_env(tmp_path), cwd)


def _files(tmp_path: Path, files: dict[str, str]) -> Path:
    books = tmp_path / "books"
    for name, text in files.items():
        path = books / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return books


def test_a_plugin_kept_beside_the_ledger_puts_pythonpath_in_the_check(tmp_path: Path) -> None:
    books = _books(tmp_path, root='plugin "localplug"\n' + ROOT)
    (books / "localplug.py").write_text(PLUGIN)
    before = _digests(books)
    run = bea(["--no-input", "--json", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert _digests(books) == before
    assert not (books / "__pycache__").exists()
    data = json.loads(run.stdout)["data"]
    assert [(p["name"], p["loaded"], p["source"]) for p in data["plugins"]] == [("localplug", False, "beside-ledger")]
    agents = (books / "AGENTS.md").read_text()
    assert "`localplug` is a module in this folder, loaded through `PYTHONPATH=.`" in agents
    assert "run `PYTHONPATH=. bea --file household.beancount check` from this folder" in agents
    # It never loaded here, so what the PYTHONPATH check reports was never measured.
    assert "Run it before the first change; afterwards it must report no error it did not report then." in agents
    (books / "AGENTS.md").unlink()
    (books / "CLAUDE.md").unlink()
    loaded = _bea_with_pythonpath(tmp_path, books, "--no-input", "--json", "init", "--existing")
    assert loaded.returncode == 0, loaded.stderr
    plugin = json.loads(loaded.stdout)["data"]["plugins"][0]
    assert (plugin["loaded"], plugin["source"]) == (True, "beside-ledger")
    assert "The root check must pass" in (books / "AGENTS.md").read_text()
    # The check command AGENTS.md gives passes as written.
    check = _bea_with_pythonpath(tmp_path, books, "--file", "household.beancount", "check")
    assert check.returncode == 0, check.stderr


def test_an_unloaded_plugin_beside_the_ledger_is_not_counted_as_the_ledger_s_errors(tmp_path: Path) -> None:
    books = _books(tmp_path, root='plugin "localplug"\n' + ROOT)
    (books / "localplug.py").write_text(PLUGIN)
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    # The report gives the PYTHONPATH command; no error count is claimed for a
    # ledger that loads clean under it.
    assert "loads with" not in run.stderr
    assert "Plugin `localplug` is the module `localplug` in this folder" in run.stdout


def test_json_names_the_ledger_and_what_happened_to_each_file(tmp_path: Path) -> None:
    books = _books(tmp_path)
    run = bea(["--no-input", "--json", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    envelope = json.loads(run.stdout)
    data = envelope["data"]
    assert envelope["target"]["file"] == str(books / "household.beancount")
    assert data["files"] == ["2025.bean", "accounts.bean"]
    assert data["operating_currencies"] == ["EUR"]
    assert data["open_accounts"] == ["Assets:Bank:Checking", "Equity:Opening"]
    assert data["plugins"] == [] and data["errors"] == [] and data["attention"] == []
    assert data["root_encrypted"] is False and data["encrypted_files"] == []
    assert not any(data["unlisted"].values())
    assert data["agent_files"] == {"AGENTS.md": "created", "CLAUDE.md": "created"}


def test_a_managed_price_feed_is_not_offered_as_a_file_to_write(tmp_path: Path, feed_server: str) -> None:
    """The loader lists the feed's cache among the files it read, and `--into` it is refused."""
    book = _write_managed_ledger(tmp_path, feed_server, "")
    run = _run_bea(tmp_path, feed_server, "--json", "init", "--existing", str(book))
    assert run.returncode == 0, run.stderr
    data = json.loads(run.stdout)["data"]
    assert data["files"] == [] and data["errors"] == []
    assert f"which includes no other files. Put new entries in `{book.name}`." in (tmp_path / "AGENTS.md").read_text()


@pytest.mark.parametrize("as_json", [False, True])
def test_an_include_outside_the_folder_is_named_relative_to_it(tmp_path: Path, as_json: bool) -> None:
    """w1/270: `AGENTS.md` travels with the folder, so no file it lists may be the machine's absolute path."""
    books = tmp_path / "e" / "books"
    (books / "years").mkdir(parents=True)
    (tmp_path / "e" / "a-shared").mkdir()
    (books / "ledger.beancount").write_text(
        'option "operating_currency" "EUR"\nplugin "beancount.plugins.auto_accounts"\n'
        'include "years/*.beancount"\ninclude "../a-shared/prices.beancount"\n'
    )
    (books / "years" / "2024.beancount").write_text('2024-01-01 * "x"\n  Assets:Bank 1 EUR\n  Income:Job\n')
    (tmp_path / "e" / "a-shared" / "prices.beancount").write_text("2024-01-01 price USD 0.9 EUR\n")
    run = bea(["--no-input", *(["--json"] if as_json else []), "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    if as_json:
        assert json.loads(run.stdout)["data"]["files"] == ["../a-shared/prices.beancount", "years/2024.beancount"]
    agents = (books / "AGENTS.md").read_text()
    assert str(tmp_path) not in agents
    assert "it includes 2 other files: `../a-shared/prices.beancount`, `years/2024.beancount`." in agents
    # The example destination is the file inside the folder, not the one beside it.
    assert "(for example `--into years/2024.beancount`)" in agents


def test_init_on_an_existing_ledger_points_at_existing(tmp_path: Path) -> None:
    books = _books(tmp_path)
    (books / "main.bean").write_text("")
    run = bea(["--no-input", "init", str(books), "--currency", "USD"], tmp_path)
    assert run.returncode != 0
    assert "init never overwrites a ledger" in run.stderr
    assert f"bea init --existing {books / 'main.bean'}" in run.stderr


def test_currencies_and_plugins_that_are_not_names_are_counted(tmp_path: Path) -> None:
    extra = "\n\n# Extra heading\n\nExtra text.\n"
    head = f'option "operating_currency" "USD{extra}"\nplugin "beancount.plugins.auto_accounts"\nplugin "nope{extra}"\n'
    books = _books(tmp_path, root=head + ROOT)
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    agents = (books / "AGENTS.md").read_text()
    assert "Extra" not in agents
    assert "- Operating currency: EUR, 1 not listed (not a commodity name). Open accounts: " in agents
    assert "- Plugins: `beancount.plugins.auto_accounts`, 1 not listed (not a module name).\n" in agents


def _described(**changes: object) -> str:
    plugin = {"name": "my-plugin", "loaded": True, "source": "beside-ledger", "failed_while_running": False}
    plugin["needs_pythonpath"] = True
    description = {
        "root": "/books/main.bean",
        "root_encrypted": False,
        "files": ["2025.bean"],
        "encrypted_files": [],
        "operating_currencies": ["EUR"],
        "open_accounts": ["Assets:Cash"],
        "unlisted": {"files": 0, "operating_currencies": 0, "open_accounts": 0, "plugins": 0},
        "plugins": [plugin],
        "errors": [],
    }
    return existing_agents_text({**description, **changes}, today="2025-01-01")


@pytest.mark.parametrize("line_break", ["\n", "\r\n", "\x0b", "\x85", "\u2028", "\u2029"])
def test_a_file_name_with_a_line_break_adds_no_line(line_break: str) -> None:
    usual = _described()
    assert "Plugins: `my-plugin` (`my-plugin` is a module in this folder" in usual
    name = f"a{line_break}# Extra.bean"
    for text in (_described(files=[name]), _described(root=f"/books/{name}")):
        assert len(text.splitlines()) == len(usual.splitlines())
        assert not any(line.startswith("# Extra") for line in text.splitlines())


def test_a_file_name_with_backticks_stays_inside_its_code_span() -> None:
    text = _described(files=["a`b``c.bean"])
    assert "it includes 1 other file: ``` a`b``c.bean ```." in text
    assert "(for example ``` --into 'a`b``c.bean' ```)" in text


def test_a_root_name_with_a_backtick_stays_inside_one_code_span_everywhere() -> None:
    accounts = [f"Assets:Cash{number}" for number in range(31)]
    text = _described(root="/books/a`b.bean", open_accounts=accounts, plugins=[])
    assert "The root file is\n`` a`b.bean ``; it includes 1 other file: `2025.bean`." in text
    assert "New entries go into `` a`b.bean `` unless a write names" in text
    assert "After any change, run `` bea --file 'a`b.bean' check `` from this folder." in text
    assert "block at the top of `` a`b.bean ``, recorded" in text
    every = "bea --file 'a`b.bean' query \"SELECT account FROM #accounts WHERE close IS NULL\""
    assert f"Open accounts: 31, including {', '.join(accounts[:30])} (run `` {every} `` for all)." in text
    assert text.count("a`b.bean") == 5


@pytest.mark.parametrize(
    "character", ["\xa0", "\u202f", "\u3000", "\x85", "\u2028", "\u2029", "\u202e", "\u2066", "\U000e0041"]
)
def test_an_account_name_with_a_space_or_a_hidden_character_is_counted(tmp_path: Path, character: str) -> None:
    """Beancount opens each of these without an error, so the words in the name would read as a sentence."""
    books = _files(tmp_path, {"main.bean": ACCOUNTS + f"2025-01-01 open Assets:A{character}Extra{character}words\n"})
    run = bea(["--no-input", "--json", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    data = json.loads(run.stdout)["data"]
    assert data["errors"] == [] and f"Assets:A{character}Extra{character}words" in data["open_accounts"]
    agents = (books / "AGENTS.md").read_text()
    assert "Extra" not in agents and character not in agents
    every = 'bea --file main.bean query "SELECT account FROM #accounts WHERE close IS NULL"'
    counted = f"1 not listed (not a plain account name) (run `{every}` for all)"
    assert f"Open accounts: Assets:Bank:Checking, Equity:Opening, {counted}.\n" in agents


def test_accounts_left_out_for_their_name_stay_in_the_total() -> None:
    accounts = [f"Assets:Cash{number}" for number in range(31)]
    text = _described(open_accounts=["Assets:A\xa0b", *accounts], plugins=[])
    listed = f"Open accounts: 32, including {', '.join(accounts[:30])}, 1 not listed (not a plain account name) (run `"
    assert listed in text


def test_a_name_left_out_beside_an_encrypted_file_gives_the_command_once() -> None:
    unlisted = {"files": 0, "operating_currencies": 0, "open_accounts": 2, "plugins": 0}
    text = _described(open_accounts=["Assets:A\xa0b", "Assets:Cash"], unlisted=unlisted, plugins=[])
    counted = "Assets:Cash, 1 not listed (not a plain account name), 2 not listed (declared only in an encrypted file; "
    assert f"Open accounts: {counted}" in text
    assert text.count("SELECT account") == 1


def test_account_names_keep_the_joiners_and_marks_their_scripts_use() -> None:
    """Persian, Arabic, Hebrew, Indic and Thai names hold these; a name left out here is an account not described."""
    accounts = ["Expenses:A\u0645\u06cc\u200c\u0634\u0648\u062f", "Assets:A\u200f\u05d1\u05e0\u05e7"]
    accounts += ["Assets:\u0e18\u0e19\u0e32\u0e04\u0e32\u0e23\u0e17\u0e35\u0e48"]
    accounts += ["Expenses:\u0939\u093f\u0928\u094d\u0926\u0940"]
    accounts += [f"Assets:A{mark}b" for mark in ("\u200d", "\u200e", "\u061c")]
    assert f"Open accounts: {', '.join(accounts)}.\n" in _described(open_accounts=accounts)


@pytest.mark.skipif(not SKILL_TEMPLATE.is_file(), reason="needs the repository checkout's skills/")
def test_the_existing_template_is_the_skills_template() -> None:
    heading = r"## Existing-ledger `AGENTS.md`\n.*?```markdown\n(.*?)```"
    fenced = re.search(heading, SKILL_TEMPLATE.read_text(), re.DOTALL)
    assert fenced is not None
    skill_text = re.sub(r"\{\{([A-Z]+)\}\}", lambda m: "{" + m[1].lower() + "}", fenced.group(1))
    assert skill_text == EXISTING_TEMPLATE


# --- The report (w1/m42/t003) -------------------------------------------------

V2_ROOT = """\
option "operating_currency" "USD"
option "booking_algorithm" "FIFO"
plugin "beancount.plugins.unrealized" "Unrealized"
plugin "localplug"
plugin "no_such_package.plugin"
2025-01-01 open Assets:Cash USD
2025-01-02 * "Unopened"
  Expenses:Nope  1 USD
  Assets:Cash
"""


def _v2_books(tmp_path: Path) -> Path:
    books = tmp_path / "old"
    books.mkdir()
    (books / "ledger.beancount").write_text(V2_ROOT)
    (books / "localplug.py").write_text(PLUGIN)
    return books


def test_each_problem_gets_its_location_and_one_next_step(tmp_path: Path) -> None:
    books = _v2_books(tmp_path)
    before = _digests(books)
    run = bea(["--no-input", "--json", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert _digests(books) == before
    items = json.loads(run.stdout)["data"]["attention"]
    by_kind = {item["kind"]: item for item in items}
    assert [item["kind"] for item in items] == [
        "plugin-not-in-beancount",
        "plugin-beside-ledger",
        "plugin-package-missing",
        "option-unknown",
        "error",
    ]
    assert by_kind["plugin-not-in-beancount"]["location"] == "ledger.beancount:3"
    assert "Remove the plugin line" in by_kind["plugin-not-in-beancount"]["next"]
    beside = by_kind["plugin-beside-ledger"]
    assert beside["location"] == "ledger.beancount:4" and beside["subject"] == "localplug"
    assert "PYTHONPATH=. runs this folder's Python code as you, so read that code first" in beside["message"]
    assert beside["next"].endswith("&& PYTHONPATH=. bea --file ledger.beancount check")
    package = by_kind["plugin-package-missing"]
    assert package["location"] == "ledger.beancount:5" and "`no_such_package`" in package["message"]
    assert "No bea command installs third-party packages" in package["message"]
    option = by_kind["option-unknown"]
    assert (option["location"], option["subject"]) == ("ledger.beancount:2", "booking_algorithm")
    # The unknown option is reported once, as an option, not again as an error.
    assert "Expenses:Nope" in by_kind["error"]["message"] and by_kind["error"]["location"] == "ledger.beancount:7"
    # Nothing was installed: the package still cannot be imported by the engine.
    data = json.loads(run.stdout)["data"]
    assert not next(p for p in data["plugins"] if p["name"] == "no_such_package.plugin")["loaded"]


def test_the_text_report_lists_every_problem_with_its_next_step(tmp_path: Path) -> None:
    books = _v2_books(tmp_path)
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    lines = run.stdout.splitlines()
    start = lines.index("Needs attention before an agent works on this ledger:")
    report = lines[start + 1 :]
    assert report[0].startswith(
        "  ledger.beancount:3: Plugin `beancount.plugins.unrealized` is not part of Beancount 3"
    )
    assert report[1].startswith("    Next: Remove the plugin line")
    assert sum(line.startswith("    Next: ") for line in report) == 5
    assert report[-1].startswith("    Next: see every error with cd ")


def test_a_plugin_that_raises_is_reported_as_failing_while_running(tmp_path: Path) -> None:
    books = tmp_path / "raising"
    books.mkdir()
    (books / "main.bean").write_text('plugin "boom"\n2025-01-01 open Assets:Cash\n')
    (books / "boom.py").write_text(
        '__plugins__ = ["boom"]\n\n\ndef boom(entries, options):\n    raise RuntimeError("x")\n'
    )
    env_run = _bea_with_pythonpath(tmp_path, books, "--no-input", "--json", "init", "--existing")
    assert env_run.returncode == 0, env_run.stderr
    items = json.loads(env_run.stdout)["data"]["attention"]
    assert [(item["kind"], item["subject"]) for item in items] == [("plugin-failed", "boom")]


ON_PATH = 'option "insert_pythonpath" "TRUE"\n'
CASH = "2025-01-01 open Assets:Cash\n"


@pytest.mark.parametrize(
    ("files", "source"),
    [
        ({"main.bean": ON_PATH + 'plugin "rules"\n' + CASH, "rules.py": "import nosuchdep\n"}, "beside-ledger"),
        (
            {
                "main.bean": 'plugin "rules"\ninclude "more.bean"\n' + CASH,
                "more.bean": ON_PATH,
                "rules.py": "import nosuchdep\n",
            },
            "beside-ledger",
        ),
        # Found through the PYTHONPATH the user set, with no option anywhere.
        ({"main.bean": 'plugin "rules"\n' + CASH, "rules.py": "import nosuchdep\n"}, "beside-ledger"),
        # `package` by its folder, yet found: the missing package is the one it imports, not itself.
        (
            {
                "main.bean": 'plugin "rules"\ninclude "sub/more.bean"\n' + CASH,
                "sub/more.bean": ON_PATH,
                "sub/rules.py": "import nosuchdep\n",
            },
            "package",
        ),
    ],
    ids=["option", "option-in-include", "pythonpath-set", "module-in-subfolder"],
)
def test_a_plugin_that_was_found_but_fails_to_import_is_reported_with_its_cause(
    tmp_path: Path, request: pytest.FixtureRequest, files: dict[str, str], source: str
) -> None:
    books = _files(tmp_path, files)
    run = _bea_with_pythonpath if request.node.callspec.id == "pythonpath-set" else _bea_in
    result = run(tmp_path, books, "--no-input", "--json", "init", "--existing", "main.bean")
    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert [(item["kind"], item["subject"]) for item in data["attention"]] == [("plugin-import-failed", "rules")]
    item = data["attention"][0]
    assert "bea found `rules`" in item["message"] and "No module named 'nosuchdep'" in item["message"]
    assert "PYTHONPATH" not in item["message"] + item["next"]
    # Where the module belongs is decided as before; the check command gains
    # PYTHONPATH=. only where no option of the ledger finds it.
    needs = request.node.callspec.id == "pythonpath-set"
    assert (data["plugins"][0]["source"], data["plugins"][0]["needs_pythonpath"]) == (source, needs)
    command = "PYTHONPATH=. bea" if needs else "bea"
    agents = (books / "AGENTS.md").read_text()
    assert f"run `{command} --file main.bean check` from this folder" in agents
    # The option's failure is what that check reports too, so it is counted.
    assert ("it reported 1 error; a change must not add any." in agents) is not needs


BESIDE_WITH_OPTION = {"main.bean": ON_PATH + 'plugin "rules"\n' + CASH, "rules.py": PLUGIN}


@pytest.mark.parametrize(
    "files",
    [
        BESIDE_WITH_OPTION,
        {"main.bean": 'plugin "rules"\ninclude "more.bean"\n' + CASH, "more.bean": ON_PATH, "rules.py": PLUGIN},
        {
            "main.bean": 'plugin "rules"\ninclude "sub/more.bean"\n' + CASH,
            "sub/more.bean": ON_PATH,
            "sub/rules.py": PLUGIN,
        },
        {"main.bean": ON_PATH + 'plugin "kit.rules"\n' + CASH, "kit/__init__.py": "", "kit/rules.py": PLUGIN},
    ],
    ids=["option", "option-in-include", "module-in-subfolder", "package"],
)
def test_a_plugin_the_ledger_s_own_option_loads_leaves_pythonpath_out(tmp_path: Path, files: dict[str, str]) -> None:
    """Set without need, it would let a `calendar.py` in the folder stand in for the library's."""
    books = _files(tmp_path, files)
    result = _bea_in(tmp_path, books, "--no-input", "--json", "init", "--existing", "main.bean")
    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    (plugin,) = data["plugins"]
    assert (plugin["loaded"], plugin["source"], plugin["needs_pythonpath"]) == (True, "beside-ledger", False)
    assert data["attention"] == [] and "PYTHONPATH" not in result.stdout
    agents = (books / "AGENTS.md").read_text()
    assert "PYTHONPATH" not in agents and " in this folder)." in agents
    assert "run `bea --file main.bean check` from this folder. The root check must pass" in agents
    # The check command AGENTS.md gives passes as written.
    check = _bea_in(tmp_path, books, "--file", "main.bean", "check")
    assert check.returncode == 0, check.stderr


def test_the_report_names_the_check_without_pythonpath_when_the_option_loads_the_plugin(tmp_path: Path) -> None:
    unopened = '2025-01-02 * "Unopened"\n  Expenses:Nope  1 USD\n  Assets:Cash\n'
    books = _files(tmp_path, {**BESIDE_WITH_OPTION, "main.bean": BESIDE_WITH_OPTION["main.bean"] + unopened})
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    assert f"Next: see every error with bea --file {books / 'main.bean'} check" in run.stdout
    assert "PYTHONPATH" not in run.stdout + run.stderr


def test_the_help_says_that_the_ledger_s_plugins_run(tmp_path: Path) -> None:
    run = bea(["init", "--help"], tmp_path)
    assert run.returncode == 0, run.stderr
    shown = " ".join(re.sub(r"[^\x20-\x7e]", " ", run.stdout).split())
    assert "which runs its plugins: use it only on books you trust" in shown


def test_a_plugin_whose_submodule_is_missing_names_the_submodule(tmp_path: Path) -> None:
    books = _files(tmp_path, {"main.bean": ON_PATH + 'plugin "kit.rules"\n' + CASH, "kit/__init__.py": ""})
    result = _bea_in(tmp_path, books, "--no-input", "--json", "init", "--existing", "main.bean")
    assert result.returncode == 0, result.stderr
    (item,) = json.loads(result.stdout)["data"]["attention"]
    assert item["kind"] == "plugin-import-failed"
    assert "bea found `kit`" in item["message"] and "No module named 'kit.rules'" in item["message"]


def test_the_option_in_a_subfolder_does_not_load_a_plugin_beside_the_root(tmp_path: Path) -> None:
    """The option puts only its own file's folder on the path, so `PYTHONPATH=.` is still the step."""
    files = {"main.bean": 'plugin "rules"\ninclude "sub/more.bean"\n' + CASH, "sub/more.bean": ON_PATH}
    books = _files(tmp_path, {**files, "rules.py": PLUGIN})
    result = _bea_in(tmp_path, books, "--no-input", "--json", "init", "--existing", "main.bean")
    assert result.returncode == 0, result.stderr
    (item,) = json.loads(result.stdout)["data"]["attention"]
    assert item["kind"] == "plugin-beside-ledger"
    assert item["next"].endswith("&& PYTHONPATH=. bea --file main.bean check")
    check = _bea_with_pythonpath(tmp_path, books, "--file", "main.bean", "check")
    assert check.returncode == 0, check.stderr


def test_errors_keep_their_location_when_the_folder_name_holds_a_colon(tmp_path: Path) -> None:
    # Locations come from the loader's records, never from splitting a
    # rendered "file:line: message", so a folder named "Books: 2024" is whole.
    books = tmp_path / "Books: 2024"
    books.mkdir()
    (books / "main.bean").write_text('option "booking_algorithm" "FIFO"\n2025-01-01 open Assets:Cash\n')
    run = bea(["--no-input", "--json", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    data = json.loads(run.stdout)["data"]
    assert data["errors"] == [
        {
            "file": str(books / "main.bean"),
            "line": 1,
            "message": "Invalid option: 'booking_algorithm'",
            "option": "booking_algorithm",
            "root_options": None,
        }
    ]
    assert [(item["kind"], item["location"]) for item in data["attention"]] == [("option-unknown", "main.bean:1")]


@pytest.mark.parametrize("as_json", [False, True])
def test_a_broken_include_is_located_at_the_include_that_wrote_it(tmp_path: Path, as_json: bool) -> None:
    """w1/284: the loader reports these at `<load>:0`; the include line is where they are, folder-relative."""
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text(
        'option "operating_currency" "USD"\ninclude "a.bean"\ninclude "a.bean"\ninclude "prices.bean"\n'
    )
    (books / "a.bean").write_text("2026-01-01 open Assets:Cash USD\n")
    run = bea(["--no-input", *(["--json"] if as_json else []), "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    missing = "matches no file (looked for prices.bean)"
    repeated = 'include "a.bean" loads a.bean, already included at main.bean:2'
    if as_json:
        data = json.loads(run.stdout)["data"]
        assert [(error["file"], error["line"], error["message"]) for error in data["errors"]] == [
            (str(books / "main.bean"), 4, f'include "prices.bean" {missing}'),
            (str(books / "main.bean"), 3, repeated),
        ]
        assert [(item["location"], item["message"]) for item in data["attention"]] == [
            ("main.bean:4", f'include "prices.bean" {missing}'),
            ("main.bean:3", repeated),
        ]
    else:
        assert f'  main.bean:4: include "prices.bean" {missing}' in run.stdout.splitlines()
        assert f"  main.bean:3: {repeated}" in run.stdout.splitlines()
        assert "<load>" not in run.stdout and str(books) + os.sep not in run.stdout.split("Next:")[0]


def test_an_include_cycle_names_the_files_it_passes_through_relative_to_the_folder(tmp_path: Path) -> None:
    """w1/284: a cycle through a subfolder is placed at its include, and every file it names is folder-relative."""
    books = tmp_path / "books"
    (books / "sub").mkdir(parents=True)
    (books / "main.bean").write_text('include "sub/b.bean"\n2026-01-01 open Assets:Cash USD\n')
    (books / "sub" / "b.bean").write_text('include "../main.bean"\n')
    run = bea(["--no-input", "--json", "init", "--existing", str(books / "main.bean")], tmp_path)
    assert run.returncode == 0, run.stderr
    data = json.loads(run.stdout)["data"]
    cycle = 'include "../main.bean" leads back to main.bean, which includes this file (an include cycle)'
    assert [(error["file"], error["line"], error["message"]) for error in data["errors"]] == [
        (str(books / "sub" / "b.bean"), 1, cycle)
    ]
    assert [(item["location"], item["message"]) for item in data["attention"]] == [
        (os.path.join("sub", "b.bean") + ":1", cycle)
    ]


def test_a_plugin_on_the_first_line_after_a_bom_is_located(tmp_path: Path) -> None:
    books = tmp_path / "bom"
    books.mkdir()
    (books / "main.bean").write_bytes(b'\xef\xbb\xbfplugin "no_such_package.plugin"\n2025-01-01 open Assets:Cash\n')
    run = bea(["--no-input", "--json", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    plugin = json.loads(run.stdout)["data"]["plugins"][0]
    assert (plugin["file"], plugin["line"]) == (str(books / "main.bean"), 1)


def test_a_long_chart_points_at_a_query_that_lists_every_open_account(tmp_path: Path) -> None:
    books = tmp_path / "big"
    books.mkdir()
    opens = "".join(f"2025-01-01 open Assets:Bank:A{n:02d}\n" for n in range(35))
    (books / "main.bean").write_text(opens + "2025-06-01 close Assets:Bank:A00\n")
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 0, run.stderr
    agents = (books / "AGENTS.md").read_text()
    query = 'bea --file main.bean query "SELECT account FROM #accounts WHERE close IS NULL"'
    assert "Open accounts: 34, including Assets:Bank:A01" in agents and f"(run `{query}` for all)" in agents
    listed = bea(
        ["--file", str(books / "main.bean"), "--json", "query", query.split("query ", 1)[1].strip('"')], tmp_path
    )
    assert listed.returncode == 0, listed.stderr
    assert len(json.loads(listed.stdout)["data"]["rows"]) == 34


def test_a_root_whose_path_the_loader_would_expand_is_refused(tmp_path: Path) -> None:
    # Beancount expands `$VAR` in the root path, so it would describe another
    # ledger than the one the agent files land beside; plain `init` refuses it too.
    books = tmp_path / "vars"
    books.mkdir()
    (books / "$HOME.bean").write_text("2025-01-01 open Assets:Cash\n")
    run = bea(["--no-input", "init", "--existing", str(books)], tmp_path)
    assert run.returncode == 2, run.stdout
    assert "'$'" in run.stderr or "$HOME" in run.stderr
    assert not (books / "AGENTS.md").exists()

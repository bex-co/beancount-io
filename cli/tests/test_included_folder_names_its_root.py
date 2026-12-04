"""A folder of included files is pointed at the ledger that includes it (w1/486).

The existing-ledger guide's sample keeps its entries in `2026/01.beancount`
and `2026/02.beancount`, which `household.beancount` includes. From inside
`2026/`, every hint named a month file as the root ledger, and
`bea init --existing 01.beancount` then wrote an `AGENTS.md` there saying the
ledger was that one file with no open accounts. From an empty folder inside
the books, the hint was `bea init books`, which nests new books in them.
Discovery itself is unchanged: only the hints and `init --existing` name the
root above.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT.parent / "docs" / "skills" / "examples" / "existing-ledger"
INIT_HINT = "To start new books, run bea init books --currency USD."
INCLUDED = (
    "The ledger files here are included by ../household.beancount: pass --file ../household.beancount, or set BEA_FILE."
)


def _bea(tmp_path: Path, cwd: Path, *args: str, **extra: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        NO_COLOR="1",
    )
    env.update(extra)
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        cwd=cwd,
        env=env,
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
        timeout=120,
    )


def _household(tmp_path: Path) -> Path:
    """The existing-ledger guide's sample books, with the `documents` folder books often keep."""
    books = tmp_path / "hh"
    shutil.copytree(SAMPLE, books)
    (books / "documents").mkdir()
    return books


def _snapshot(books: Path) -> dict[str, bytes]:
    return {str(path.relative_to(books)): path.read_bytes() for path in sorted(books.rglob("*")) if path.is_file()}


def _main_bean_books(tmp_path: Path) -> Path:
    books = tmp_path / "books"
    (books / "2026").mkdir(parents=True)
    (books / "main.bean").write_text(
        'option "operating_currency" "USD"\n'
        "2026-01-01 open Assets:Cash USD\n"
        "2026-01-01 open Expenses:Food USD\n"
        'include "2026/01.bean"\n'
    )
    (books / "2026" / "01.bean").write_text('2026-01-05 * "Lunch"\n  Expenses:Food  12.00 USD\n  Assets:Cash\n')
    return books


def test_commands_inside_an_included_folder_name_the_root_above(tmp_path: Path) -> None:
    books = _household(tmp_path)
    months = books / "2026"
    before = _snapshot(books)

    for command in (("check",), ("report", "overview"), ("list", "transaction")):
        result = _bea(tmp_path, months, *command)

        assert result.returncode == 2, (command, result.stderr)
        assert "No ledger file at 'main.bean' (from the working directory)." in result.stderr
        assert INCLUDED in result.stderr
        assert "01.beancount" not in result.stderr
        assert "init" not in result.stderr
    as_json = _bea(tmp_path, months, "--json", "check")
    assert json.loads(as_json.stdout or as_json.stderr)["error"]["message"].endswith(INCLUDED)
    # The named command loads the whole ledger: with the plugin kept beside
    # it on the path, the check passes.
    plugin_path = f"{ROOT / 'src'}{os.pathsep}{books}"
    followed = _bea(tmp_path, months, "--file", "../household.beancount", "check", PYTHONPATH=plugin_path)
    assert followed.returncode == 0, followed.stderr
    assert _snapshot(books) == before


def test_the_folder_given_as_the_ledger_names_the_root_above(tmp_path: Path) -> None:
    books = _household(tmp_path)
    months = books / "2026"

    here = _bea(tmp_path, months, "--file", ".", "check")
    from_above = _bea(tmp_path, tmp_path, "--file", "hh/2026", "check")
    from_env = _bea(tmp_path, tmp_path, "check", BEA_FILE=str(months))
    doctor = _bea(tmp_path, months, "doctor", "lex", ".")

    assert here.returncode == 2
    assert here.stderr.strip() == (
        "Error: Ledger path '.' (from --file) is a directory; expected a ledger file. Point --file to its root "
        "ledger, the one that includes the ledger files there, for example --file ../household.beancount."
    )
    assert "for example --file hh/household.beancount." in from_above.stderr
    assert f"for example --file {books / 'household.beancount'}." in from_env.stderr
    assert doctor.returncode == 2
    assert doctor.stderr.strip().endswith("for example bea doctor lex ../household.beancount.")
    followed = _bea(tmp_path, months, "doctor", "lex", "../household.beancount")
    assert followed.returncode == 0, followed.stderr


def test_init_existing_refuses_an_included_folder_or_file(tmp_path: Path) -> None:
    books = _household(tmp_path)
    months = books / "2026"
    before = _snapshot(books)
    root = books / "household.beancount"
    remedy = (
        f"included by {root}, the root of the ledger. Run bea init --existing {root} to describe the whole "
        "ledger. Nothing was written."
    )

    folder = _bea(tmp_path, months, "init", "--existing", ".")
    leaf = _bea(tmp_path, months, "init", "--existing", "01.beancount")
    named = _bea(tmp_path, months, "--file", "02.beancount", "init", "--existing")
    as_json = _bea(tmp_path, months, "--json", "init", "--existing", "01.beancount")

    assert folder.returncode == 2, folder.stderr
    assert folder.stderr.strip() == f"Error: The ledger files in {months} are {remedy}"
    assert "several ledger files" not in folder.stderr
    assert leaf.returncode == 2, leaf.stderr
    assert leaf.stderr.strip() == f"Error: 01.beancount is {remedy}"
    assert named.returncode == 2, named.stderr
    assert named.stderr.strip() == f"Error: 02.beancount is {remedy}"
    envelope = json.loads(as_json.stdout or as_json.stderr)["error"]
    assert envelope["exit_code"] == 2
    assert envelope["message"] == f"01.beancount is {remedy}"
    assert not (months / "AGENTS.md").exists()
    assert not (months / "CLAUDE.md").exists()
    assert _snapshot(books) == before
    # The command it names describes the whole ledger.
    followed = _bea(tmp_path, months, "--json", "init", "--existing", str(root))
    assert followed.returncode == 0, followed.stderr
    data = json.loads(followed.stdout)["data"]
    assert data["root"] == str(root)
    assert data["operating_currencies"] == ["USD"]
    assert "included_by" not in data
    assert data["agent_files"] == {"AGENTS.md": "created", "CLAUDE.md": "created"}
    assert (books / "AGENTS.md").is_file()
    assert not (months / "AGENTS.md").exists()


def test_a_folder_holding_one_included_file_is_refused_by_the_engine_check(tmp_path: Path) -> None:
    books = _main_bean_books(tmp_path)
    months = books / "2026"

    plain = _bea(tmp_path, months, "check")
    init = _bea(tmp_path, months, "init", "--existing", ".")

    assert plain.returncode == 2
    assert "The ledger files here are included by ../main.bean: run cd .., or pass --file ../main.bean." in (
        plain.stderr
    )
    assert init.returncode == 2, init.stderr
    assert init.stderr.strip() == (
        f"Error: 01.bean is included by {books / 'main.bean'}, the root of the ledger. "
        f"Run bea init --existing {books / 'main.bean'} to describe the whole ledger. Nothing was written."
    )
    assert sorted(path.name for path in months.iterdir()) == ["01.bean"]
    followed = _bea(tmp_path, months, "--file", "../main.bean", "check")
    assert followed.returncode == 0, followed.stderr


def test_an_empty_folder_inside_the_books_names_their_root_not_new_books(tmp_path: Path) -> None:
    books = _household(tmp_path)
    documents = books / "documents"
    plain = _bea(tmp_path, documents, "check")
    directory = _bea(tmp_path, tmp_path, "--file", "hh/documents", "check")
    nested = _main_bean_books(tmp_path)
    (nested / "2027").mkdir()
    next_year = _bea(tmp_path, nested / "2027", "check")

    assert plain.returncode == 2
    assert plain.stderr.strip().endswith(
        "This folder is inside the books whose root is ../household.beancount: "
        "pass --file ../household.beancount, or set BEA_FILE."
    )
    assert "init books" not in plain.stderr
    assert directory.stderr.strip().endswith(
        "Point --file to its root ledger, the one in a folder above it, for example --file hh/household.beancount."
    )
    assert next_year.stderr.strip().endswith(
        "This folder is inside the books whose root is ../main.bean: run cd .., or pass --file ../main.bean."
    )
    assert not (nested / "2027" / "books").exists()


def test_the_search_above_stops_at_a_git_folder(tmp_path: Path) -> None:
    outer = tmp_path / "outer"
    (outer / "repo" / ".git").mkdir(parents=True)
    (outer / "main.bean").write_text("2026-01-01 open Assets:Cash USD\n")

    result = _bea(tmp_path, outer / "repo", "check")

    assert result.returncode == 2
    assert result.stderr.strip().endswith(INIT_HINT)


def test_every_root_that_includes_the_folder_is_named(tmp_path: Path) -> None:
    books = tmp_path / "shared"
    (books / "2026").mkdir(parents=True)
    for name in ("household", "business"):
        (books / f"{name}.bean").write_text(
            f'option "title" "{name}"\n2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food USD\n'
            'include "2026/*.bean"\n'
        )
    for month in ("01", "02"):
        (books / "2026" / f"{month}.bean").write_text(
            f'2026-{month}-05 * "Lunch"\n  Expenses:Food  12.00 USD\n  Assets:Cash\n'
        )

    plain = _bea(tmp_path, books / "2026", "check")
    init = _bea(tmp_path, books / "2026", "init", "--existing", ".")

    assert plain.returncode == 2
    assert (
        "The ledger files here are included by more than one root ledger (../business.bean, ../household.bean): "
        "pass the one you mean with --file, for example --file ../business.bean."
    ) in plain.stderr
    assert init.returncode == 2
    assert init.stderr.strip() == (
        f"Error: The ledger files in {books / '2026'} are included by more than one root ledger "
        f"({books / 'business.bean'}, {books / 'household.bean'}). Name the root you mean, for example "
        f"bea init --existing {books / 'business.bean'}. Nothing was written."
    )
    assert not (books / "2026" / "AGENTS.md").exists()


def test_a_working_ledger_under_an_overlay_is_still_described(tmp_path: Path) -> None:
    # A forecast view above the working ledger adds to it and defines nothing
    # it reads: the working ledger is a root of its own, as for writes (w5/578).
    books = tmp_path / "books"
    books.mkdir()
    (books / "ledger.bean").write_text(
        'option "operating_currency" "USD"\n2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food USD\n'
    )
    (tmp_path / "forecast.bean").write_text(
        'include "books/ledger.bean"\n2026-03-01 * "Forecast lunch"\n  Expenses:Food  12.00 USD\n  Assets:Cash\n'
    )

    folder = _bea(tmp_path, tmp_path, "--json", "init", "--existing", "books")

    assert folder.returncode == 0, folder.stderr
    data = json.loads(folder.stdout)["data"]
    assert data["root"] == str(books / "ledger.bean")
    assert data["agent_files"]["AGENTS.md"] == "created"

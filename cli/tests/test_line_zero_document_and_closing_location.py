"""Documents and `check_closing` errors are reported at the line behind them (w1/459).

Beancount reports a missing `option "documents"` folder, and a file in one
whose dated name is no date, at line 0 of the root (`main.bean:0`), naming
such a file without its account folder; `check_closing` stamps the zero
balance it asserts `<check_closing>:0`, a file that does not exist. Every
surface now names the option's line, the file's path, and the posting marked
`closing: TRUE`: `check`, `--json check`, strict-read refusals, `--allow-errors`
warnings, write refusals and `init --existing`. bean-check's own options keep
its words, as they do for an unclosed push (w1/345).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

from bea_engine.query import closing_assertion, documents_error, format_error, format_errors

ROOT = Path(__file__).resolve().parents[1]

ACCOUNTS = (
    "2026-01-01 open Assets:Checking USD\n2026-01-01 open Assets:Savings USD\n2026-01-01 open Expenses:Food USD\n"
)


def _main(documents: str) -> str:
    return (
        'option "operating_currency" "USD"\n'
        'option "title" "Docs"\n'
        'include "accounts.bean"\n'
        f'option "documents" "{documents}"\n'
        '2026-01-05 * "x"\n'
        "  Expenses:Food  10.00 USD\n"
        "  Assets:Checking\n"
    )


CLOSING = (
    'option "operating_currency" "USD"\n'
    'plugin "beancount.plugins.check_closing"\n'
    "2026-01-01 open Assets:Checking USD\n"
    "2026-01-01 open Assets:OldBank USD\n"
    "2026-01-01 open Equity:Opening\n"
    '2026-01-02 * "Open"\n'
    "  Assets:OldBank  100.00 USD\n"
    "  Equity:Opening\n"
    '2026-02-01 * "Move out"\n'
    "  Assets:OldBank  -90.00 USD\n"
    "    closing: TRUE\n"
    "  Assets:Checking\n"
)
CLOSING_FAILURE = (
    "Balance failed for 'Assets:OldBank': expected 0 USD != accumulated 10.00 USD (10.00 too much). "
    "This posting's closing: TRUE makes plugin check_closing assert a zero balance on 2026-02-02, the next day."
)


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path / "books",
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _books(tmp_path: Path, documents: str = "statements") -> Path:
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text(_main(documents))
    (books / "accounts.bean").write_text(ACCOUNTS)
    return books.resolve()


def _missing(folder: Path) -> str:
    return (
        f"Document root '{folder}' does not exist. Create the folder (mkdir -p {folder}), "
        "or correct or remove this option."
    )


@pytest.mark.parametrize("absolute", [False, True], ids=["relative", "absolute"])
def test_a_missing_documents_folder_is_named_at_its_option(tmp_path: Path, absolute: bool) -> None:
    folder = (tmp_path / "elsewhere" / "statements").resolve() if absolute else None
    books = _books(tmp_path, str(folder) if folder else "statements")
    folder = folder or books / "statements"
    located = f"{books / 'main.bean'}:4: {_missing(folder)}"
    before = (books / "main.bean").read_bytes()

    as_json = _bea(tmp_path, "--json", "check")
    plain = _bea(tmp_path, "check")
    read = _bea(tmp_path, "list", "transaction")
    write = _bea(tmp_path, "add", "note", "--date", "2026-01-06", "-a", "Assets:Checking", "-m", "hi")

    assert as_json.returncode == 1, as_json.stderr
    assert json.loads(as_json.stderr)["error"]["details"] == [located]
    assert plain.returncode == 1
    assert plain.stderr.splitlines() == [f"Error: {books / 'main.bean'}: 1 error(s).", f"  {located}"]
    assert read.returncode == 1
    assert f"  {located}" in read.stderr.splitlines()
    assert write.returncode == 1
    assert f"  {located}" in write.stderr.splitlines()
    assert ":0:" not in plain.stderr + read.stderr + write.stderr
    assert (books / "main.bean").read_bytes() == before


@pytest.mark.parametrize(
    "spelling",
    ['option"documents""statements"', 'option"documents" "statements"', 'option "documents""statements"'],
    ids=["touching-both", "touching-name", "touching-value"],
)
def test_a_missing_documents_folder_is_named_at_its_option_when_strings_touch(tmp_path: Path, spelling: str) -> None:
    # Beancount's lexer needs no space between a keyword and its strings
    # (`include"x"`), and both sides read the option (w5/988): the engine
    # must name a touching spelling's line too, not leave the error at line 0.
    books = _books(tmp_path)
    main = books / "main.bean"
    main.write_text(main.read_text().replace('option "documents" "statements"', spelling))

    result = _bea(tmp_path, "--json", "check")

    assert result.returncode == 1, result.stderr
    assert json.loads(result.stderr)["error"]["details"] == [f"{main}:4: {_missing(books / 'statements')}"]


def test_init_existing_records_and_shows_the_documents_option_line(tmp_path: Path) -> None:
    books = _books(tmp_path)

    described = _bea(tmp_path, "--json", "init", "--existing", "main.bean")

    assert described.returncode == 0, described.stderr
    data = json.loads(described.stdout)["data"]
    expected = _missing(books / "statements")
    assert data["errors"] == [
        {"file": str(books / "main.bean"), "line": 4, "message": expected, "option": None, "root_options": None}
    ]
    assert data["attention"][0]["location"] == "main.bean:4"

    (books / "AGENTS.md").unlink()
    (books / "CLAUDE.md").unlink()
    shown = _bea(tmp_path, "init", "--existing", "main.bean")

    assert shown.returncode == 0, shown.stderr
    assert f"  main.bean:4: {expected}" in shown.stdout.splitlines()


def test_a_misdated_document_file_is_named_by_its_path_at_its_option(tmp_path: Path) -> None:
    books = _books(tmp_path)
    for account in ("Checking", "Savings"):
        (books / "statements" / "Assets" / account).mkdir(parents=True)
    (books / "statements/Assets/Checking/2026-01-31.stmt.pdf").touch()
    (books / "statements/Assets/Savings/2026-02-30.stmt.pdf").touch()
    located = (
        f"{books / 'main.bean'}:4: Invalid date on document file "
        "'statements/Assets/Savings/2026-02-30.stmt.pdf': day is out of range for month"
    )

    as_json = _bea(tmp_path, "--json", "check")
    plain = _bea(tmp_path, "check")
    allowed = _bea(tmp_path, "list", "document", "--allow-errors")

    assert as_json.returncode == 1, as_json.stderr
    assert json.loads(as_json.stderr)["error"]["details"] == [located]
    assert plain.returncode == 1
    assert plain.stderr.splitlines() == [f"Error: {books / 'main.bean'}: 1 error(s).", f"  {located}"]
    assert allowed.returncode == 0, allowed.stderr
    assert located in allowed.stderr.splitlines()
    assert "statements/Assets/Checking/2026-01-31.stmt.pdf" in allowed.stdout


def test_one_misdated_name_in_two_account_folders_names_each_file(tmp_path: Path) -> None:
    books = _books(tmp_path)
    for account in ("Checking", "Savings"):
        (books / "statements" / "Assets" / account).mkdir(parents=True)
        (books / "statements" / "Assets" / account / "2026-02-30.pdf").touch()

    result = _bea(tmp_path, "--json", "check")

    assert result.returncode == 1, result.stderr
    assert json.loads(result.stderr)["error"]["details"] == [
        f"{books / 'main.bean'}:4: Invalid date on document file 'statements/Assets/{account}/2026-02-30.pdf': "
        "day is out of range for month"
        for account in ("Checking", "Savings")
    ]


def test_a_check_closing_failure_is_named_at_its_closing_posting(tmp_path: Path) -> None:
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text(CLOSING)
    books = books.resolve()
    located = f"{books / 'main.bean'}:10: {CLOSING_FAILURE}"
    before = (books / "main.bean").read_bytes()

    as_json = _bea(tmp_path, "--json", "check")
    plain = _bea(tmp_path, "check")
    allowed = _bea(tmp_path, "list", "transaction", "--allow-errors")
    write = _bea(tmp_path, "add", "note", "--date", "2026-03-01", "-a", "Assets:Checking", "-m", "hi")
    described = _bea(tmp_path, "--json", "init", "--existing", "main.bean")

    assert as_json.returncode == 1, as_json.stderr
    assert json.loads(as_json.stderr)["error"]["details"] == [located]
    assert plain.returncode == 1
    assert plain.stderr.splitlines() == [f"Error: {books / 'main.bean'}: 1 error(s).", f"  {located}"]
    assert allowed.returncode == 0, allowed.stderr
    assert located in allowed.stderr.splitlines()
    assert write.returncode == 1
    assert f"  {located}" in write.stderr.splitlines()
    assert "<check_closing>" not in as_json.stderr + plain.stderr + allowed.stderr + write.stderr
    assert (books / "main.bean").read_bytes() == before
    assert described.returncode == 0, described.stderr
    data = json.loads(described.stdout)["data"]
    assert data["errors"] == [
        {
            "file": str(books / "main.bean"),
            "line": 10,
            "message": CLOSING_FAILURE,
            "option": None,
            "root_options": None,
        }
    ]


@pytest.mark.parametrize("case", ["documents", "closing"])
def test_native_options_keep_bean_check_output(tmp_path: Path, case: str) -> None:
    books = _books(tmp_path)
    if case == "closing":
        (books / "main.bean").write_text(CLOSING)

    result = _bea(tmp_path, "check", "--json")

    assert result.returncode == 1
    (error,) = json.loads(result.stdout)["errors"]
    assert error["lineno"] == 0
    assert error["filename"] == ("<check_closing>" if case == "closing" else str(books / "main.bean"))


def test_a_document_in_a_child_account_folder_is_named_by_its_path(tmp_path: Path) -> None:
    # Only a strict `find_documents` reports these; the loader's is not strict.
    root = tmp_path / "main.bean"
    root.write_text(_main("docs"))
    (tmp_path / "docs/Assets/Checking/Old").mkdir(parents=True)
    (tmp_path / "docs/Assets/Checking/Old/2026-01-31.pdf").touch()
    error = SimpleNamespace(
        source={"filename": str(root), "lineno": 0},
        message="Document '2026-01-31.pdf' found in child account Assets:Checking:Old",
    )

    assert format_error(error) == (
        f"{root}:4: Document 'docs/Assets/Checking/Old/2026-01-31.pdf' found in child account Assets:Checking:Old"
    )


def test_two_options_naming_one_missing_folder_are_each_named(tmp_path: Path) -> None:
    root = tmp_path / "main.bean"
    root.write_text(_main("statements") + 'option "documents" "./statements"\n')
    folder = str(tmp_path / "statements")
    errors = [
        SimpleNamespace(source={"filename": str(root), "lineno": 0}, message=f"Document root '{folder}' does not exist")
    ] * 2

    assert format_errors(errors) == [f"{root}:4: {_missing(Path(folder))}", f"{root}:8: {_missing(Path(folder))}"]


def test_what_cannot_be_found_again_keeps_its_location(tmp_path: Path) -> None:
    gone = str(tmp_path / "gone.bean")
    missing = SimpleNamespace(source={"filename": gone, "lineno": 0}, message="Document root '/x' does not exist")
    vanished = SimpleNamespace(
        source={"filename": gone, "lineno": 0}, message="Invalid date on document file '2026-02-30.pdf': bad"
    )
    balance = SimpleNamespace(source={"filename": "<check_closing>", "lineno": 0}, message="Balance failed", entry=None)

    assert documents_error(missing) is None
    assert documents_error(vanished) is None
    assert closing_assertion(balance, gone) is None
    assert format_error(missing) == f"{gone}:0: Document root '/x' does not exist"
    assert format_error(balance) == "<check_closing>:0: Balance failed"

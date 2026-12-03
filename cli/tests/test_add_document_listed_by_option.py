"""`add document` writes no second listing for a file `option "documents"` already lists (w1/460).

With `option "documents" "statements"`, Beancount lists
`statements/Assets/Checking/2026-01-31.stmt.pdf` as a document of
`Assets:Checking` dated 2026-01-31 with no directive. `add document` for that
file, account and date wrote a directive anyway, exit 0 and no warning, and
`list document`, BQL and every journal then showed the statement twice while
`bea check` stayed green. Untagged, the write is now reported at the option's
line and writes nothing; with a tag or link, which a listed file cannot carry,
it is refused. Another account or date, an undated name and a file outside the
folder still write.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
STATEMENT = "statements/Assets/Checking/2026-01-31.stmt.pdf"
LEDGER = """option "operating_currency" "USD"
include "inc/sub.bean"
option "documents" "statements"
2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Savings USD
"""
OPTION_LINE = 3
ADD = ["add", "document", "--date", "2026-01-31", "-a", "Assets:Checking", "--path"]


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    books = tmp_path / "books"
    (books / "statements" / "Assets" / "Checking").mkdir(parents=True)
    (books / "inc").mkdir()
    (books / "other").mkdir()
    for name in (STATEMENT, "statements/Assets/Checking/statement-jan.pdf", "other/2026-01-31.stmt.pdf"):
        (books / name).write_text("pdf")
    (books / "inc" / "sub.bean").write_text("")
    file = books / "main.bean"
    file.write_text(LEDGER)
    return file


def _bea(ledger: Path, *args: str) -> subprocess.CompletedProcess[str]:
    tmp_path = ledger.parent.parent
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
        COLUMNS="200",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--file", str(ledger), *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=60,
        stdin=subprocess.DEVNULL,
    )


def _listed(ledger: Path) -> list[tuple[str, str, str]]:
    result = _bea(ledger, "--json", "list", "document")
    assert result.returncode == 0, result.stderr
    rows = json.loads(result.stdout)["data"]
    return sorted((row["date"], row["account"], row["filename"]) for row in rows)


def _files(ledger: Path) -> tuple[bytes, bytes]:
    return ledger.read_bytes(), (ledger.parent / "inc" / "sub.bean").read_bytes()


@pytest.mark.parametrize(
    "path",
    [
        [STATEMENT],
        [f"./statements/Assets/../Assets/Checking/{STATEMENT.rsplit('/', 1)[1]}"],
        [f"../{STATEMENT}", "--into", "inc/sub.bean"],
    ],
    ids=["as-listed", "another-spelling", "into-an-include"],
)
def test_a_file_the_option_lists_is_reported_at_the_option_and_not_written(ledger: Path, path: list[str]) -> None:
    before = _files(ledger)
    assert _listed(ledger) == [("2026-01-31", "Assets:Checking", STATEMENT)]

    text = _bea(ledger, *ADD, *path)
    assert text.returncode == 0, text.stderr
    assert text.stdout.strip() == (
        f'Document already listed by option "documents" at {ledger}:{OPTION_LINE} '
        f"({path[0]}, Assets:Checking, 2026-01-31); nothing was written."
    )
    answer = _bea(ledger, "--json", *ADD, *path)
    assert answer.returncode == 0, answer.stderr
    data = json.loads(answer.stdout)["data"]
    assert data["written"] == 0
    assert data["duplicate"] is True
    assert data["warnings"] == []
    assert data["source"] == {"filename": str(ledger), "lineno": OPTION_LINE, "option": "documents"}
    assert data["directive"]["filename"] == path[0]

    assert _files(ledger) == before
    assert _listed(ledger) == [("2026-01-31", "Assets:Checking", STATEMENT)]
    assert _bea(ledger, "check").returncode == 0


@pytest.mark.parametrize("option", [["--tag", "trip"], ["--link", "inv-1"]], ids=["tag", "link"])
@pytest.mark.parametrize("path", [[STATEMENT], [f"../{STATEMENT}", "--into", "inc/sub.bean"]], ids=["root", "into"])
def test_a_tagged_or_linked_directive_for_a_listed_file_is_refused(
    ledger: Path, option: list[str], path: list[str]
) -> None:
    before = _files(ledger)
    expected = (
        f'option "documents" "statements" at {ledger}:{OPTION_LINE} already lists {path[0]!r} as a document '
        "of Assets:Checking on 2026-01-31, and a document it lists carries no tag or link, so a --tag or "
        "--link directive would list the file a second time. Keep a tagged or linked document outside that "
        "dated layout: in a folder outside the option's tree, or under a name that does not start with the "
        "date. Nothing was written."
    )

    text = _bea(ledger, *ADD, *path, *option)
    assert text.returncode == 2, text.stdout
    assert " ".join(text.stderr.split()) == f"Error: {expected}"
    answer = _bea(ledger, "--json", *ADD, *path, *option)
    assert answer.returncode == 2
    error = json.loads(answer.stderr)["error"]
    assert (error["category"], error["message"]) == ("usage", expected)
    assert _files(ledger) == before


@pytest.mark.parametrize(
    ("account", "date", "path"),
    [
        ("Assets:Savings", "2026-01-31", STATEMENT),
        ("Assets:Checking", "2026-02-01", STATEMENT),
        ("Assets:Checking", "2026-01-31", "statements/Assets/Checking/statement-jan.pdf"),
        ("Assets:Checking", "2026-01-31", "other/2026-01-31.stmt.pdf"),
    ],
    ids=["another-account", "another-date", "undated-name", "outside-the-folder"],
)
def test_a_file_the_option_does_not_list_for_that_account_and_date_is_written(
    ledger: Path, account: str, date: str, path: str
) -> None:
    for option in ([], ["--tag", "trip"]):
        answer = _bea(ledger, "--json", "add", "document", "--date", date, "-a", account, "--path", path, *option)
        assert answer.returncode == 0, answer.stderr
        data = json.loads(answer.stdout)["data"]
        assert (data["written"], data["duplicate"], data["source"]) == (1, False, None)
    assert ledger.read_text().count(f'document {account} "{path}"') == 2
    assert (date, account, path) in _listed(ledger)


def test_a_ledger_with_no_documents_option_writes_the_dated_file(ledger: Path) -> None:
    ledger.write_text(LEDGER.replace('option "documents" "statements"\n', ""))
    data = json.loads(_bea(ledger, "--json", *ADD, STATEMENT).stdout)["data"]
    assert (data["written"], data["duplicate"]) == (1, False)
    assert _listed(ledger) == [("2026-01-31", "Assets:Checking", STATEMENT)]


def test_an_authored_repeat_of_a_listed_file_is_still_cited_at_its_own_line(ledger: Path) -> None:
    # A directive written before this check existed is the exact repeat a
    # retry meets first, tags included (w1/419).
    ledger.write_text(LEDGER + f'2026-01-31 document Assets:Checking "{STATEMENT}" #trip\n')
    data = json.loads(_bea(ledger, "--json", *ADD, STATEMENT, "--tag", "trip").stdout)["data"]
    assert (data["written"], data["duplicate"]) == (0, True)
    assert data["source"] == {"filename": str(ledger), "lineno": 6}

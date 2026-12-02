"""The human summary of `init --preset` describes the files it wrote (w5/877).

A blank preset opens nothing but was reported as the 14-account chart, and an
opening balance moves the opens to the day before the boundary while the text
still said the boundary date. Its last line also sent a newcomer to `add
transaction` and `import`, both of which refuse an account that is not open
(w1/450).
"""

from __future__ import annotations

import json
import os
import re
import shlex
from pathlib import Path

from tests.test_init_preset import _bea

FLAGS = ["--currency", "USD", "--date", "2024-02-01"]
RECORD = "Record purchases with bea add transaction, or preview a bank export with bea import."


def _opens(tmp_path: Path, name: str) -> list[dict]:
    listed = _bea(tmp_path, "--json", "--file", str(tmp_path / name / "main.bean"), "list", "open")
    assert listed.returncode == 0, listed.stderr
    return json.loads(listed.stdout)["data"]


def _init(tmp_path: Path, name: str, *args: str) -> str:
    created = _bea(tmp_path, "init", str(tmp_path / name), *args)
    assert created.returncode == 0, created.stderr or created.stdout
    return created.stdout


def test_a_blank_preset_claims_no_accounts(tmp_path: Path) -> None:
    said = _init(tmp_path, "blank", "--preset", "blank@1", *FLAGS)

    assert _opens(tmp_path, "blank") == []
    assert "with 0 accounts" in said
    assert "Accounts open on" not in said


def _open_hint(said: str) -> list[str]:
    """The `add open` example the summary's last line gives, as argv without its leading `bea`."""
    last = said.splitlines()[-1]
    assert last.startswith("Open the accounts you need first, for example "), said
    assert "Record purchases with" not in said
    example = last.removeprefix("Open the accounts you need first, for example ").partition(";")[0]
    argv = [os.path.expanduser(word) for word in shlex.split(example)]
    assert argv[0] == "bea", last
    return argv[1:]


def test_a_blank_preset_names_the_open_step_first(tmp_path: Path) -> None:
    created = _bea(tmp_path, "init", str(tmp_path), "--preset", "blank@1", *FLAGS)
    assert created.returncode == 0, created.stderr or created.stdout

    assert created.stdout.splitlines()[-1] == (
        "Open the accounts you need first, for example bea add open --account Assets:Checking "
        "--currency USD --date 2024-02-01; then record purchases with bea add transaction "
        "or preview a bank export with bea import."
    )
    # Run as printed, in the ledger's directory, it opens the account on the new ledger.
    opened = _bea(tmp_path, *_open_hint(created.stdout))
    assert opened.returncode == 0, opened.stderr or opened.stdout
    listed = _bea(tmp_path, "--json", "list", "open")
    assert listed.returncode == 0, listed.stderr
    rows = json.loads(listed.stdout)["data"]
    assert [(row["account"], row["date"]) for row in rows] == [("Assets:Checking", "2024-02-01")]


def test_a_blank_preset_in_a_custom_file_names_it_in_every_hint(tmp_path: Path) -> None:
    ledger = tmp_path / "books" / "ledger.bean"
    created = _bea(tmp_path, "init", str(ledger), "--preset", "blank@1", "--currency", "EUR", "--date", "2025-03-04")
    assert created.returncode == 0, created.stderr or created.stdout

    last = created.stdout.splitlines()[-1]
    assert last.count("bea --file ") == 3, last
    argv = _open_hint(created.stdout)
    assert argv[:2] == ["--file", str(ledger)]
    assert argv[2:] == ["add", "open", "--account", "Assets:Checking", "--currency", "EUR", "--date", "2025-03-04"]
    # From a directory without a ledger of its own, it still writes the new one.
    opened = _bea(tmp_path, *argv)
    assert opened.returncode == 0, opened.stderr or opened.stdout
    assert "2025-03-04 open Assets:Checking" in ledger.read_text()


def test_a_clean_preset_counts_and_dates_match_the_listing(tmp_path: Path) -> None:
    said = _init(tmp_path, "personal", "--preset", "personal@1", *FLAGS)

    opens = _opens(tmp_path, "personal")
    assert f"with {len(opens)} accounts" in said
    assert {row["date"] for row in opens} == {"2024-02-01"}
    assert "Accounts open on 2024-02-01." in said
    assert said.splitlines()[-1] == RECORD


def test_a_known_opening_reports_the_day_the_accounts_open(tmp_path: Path) -> None:
    said = _init(tmp_path, "known", "--preset", "personal@1", *FLAGS, "--opening-balance", "Assets:Cash 100")

    opens = _opens(tmp_path, "known")
    assert f"with {len(opens)} accounts" in said
    assert {row["date"] for row in opens} == {"2024-01-31"}
    assert "Accounts open on 2024-01-31." in said


def test_the_fixed_chart_keeps_its_summary(tmp_path: Path) -> None:
    said = _init(tmp_path, "legacy", *FLAGS)

    assert re.search(r"with 14 accounts", said)
    assert "Accounts open on 2024-02-01." in said
    assert said.splitlines()[-1] == RECORD

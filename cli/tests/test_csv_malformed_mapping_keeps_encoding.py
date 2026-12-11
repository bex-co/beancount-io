"""A malformed `--csv` mapping is named on a cp1252 export, not its encoding (w1/573).

The typed `encoding=cp1252` was validated and then dropped when the rest of
the mapping did not parse, so the file was read as UTF-8 and refused with
"pass --csv encoding=cp1252" — the key already passed — while the real
mistake went unnamed.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from cli.csv_mapper import parse_mapping
from cli.errors import UsageError

ROOT = Path(__file__).resolve().parents[1]
LEDGER = (
    'option "operating_currency" "GBP"\n2026-01-01 open Assets:Nationwide GBP\n2026-01-01 open Expenses:Uncategorized\n'
)
# A Nationwide-style export: `£` and `É` are single cp1252 bytes, invalid as UTF-8.
EXPORT = (
    '"Date","Transaction type","Description","Paid out","Paid in","Balance"\r\n'
    '"15 Jan 2026","Contactless payment","CAFÉ NERO","£3.40","","£996.60"\r\n'
    '"16 Jan 2026","Bank credit","ACME LTD SALARY","","£2,500.00","£3,496.60"\r\n'
)


def _import(books: Path, *args: str, json_output: bool = False) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(books / "config"),
        XDG_CACHE_HOME=str(books / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [
            sys.executable,
            "-m",
            "cli.main",
            *(["--json"] if json_output else []),
            "--no-input",
            "-f",
            "main.bean",
            "import",
            *args,
            "--account",
            "Assets:Nationwide",
        ],
        env=env,
        cwd=books,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


@pytest.fixture
def books(tmp_path: Path) -> Path:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "statement.csv").write_bytes(EXPORT.encode("cp1252"))
    return tmp_path


@pytest.mark.parametrize(
    ("spec", "refusal"),
    [
        (
            "date=Date,debit=Paid out,narration=Description,encoding=cp1252",
            "--csv needs both debit=A and credit=B together.",
        ),
        (
            "date=Date,amount=Paid out,credit=Paid in,narration=Description,encoding=cp1252",
            "--csv needs amount=Column or debit=A,credit=B (exactly one of the two).",
        ),
        ("Date,encoding=cp1252", "Bad --csv mapping 'Date'"),
        (
            "auto,encoding=cp1252",
            "Bad --csv mapping 'auto': auto takes no other keys, and the keys alone read the header row "
            "like auto: --csv encoding=cp1252",
        ),
    ],
)
def test_the_mapping_mistake_is_named_on_a_cp1252_export(books: Path, spec: str, refusal: str) -> None:
    result = _import(books, "statement.csv", "--csv", spec)
    message = " ".join(result.stderr.split())
    assert result.returncode == 2, result.stderr
    assert refusal in message
    assert "not valid UTF-8" not in message
    assert (books / "main.bean").read_text() == LEDGER


def test_the_json_envelope_names_the_mapping_mistake(books: Path) -> None:
    spec = "date=Date,debit=Paid out,narration=Description,encoding=cp1252"
    result = _import(books, "statement.csv", "--csv", spec, json_output=True)
    error = json.loads(result.stderr)["error"]
    assert result.returncode == 2
    assert error["category"] == "usage"
    assert error["message"] == "--csv needs both debit=A and credit=B together."


def test_the_advised_keys_alone_read_the_export(books: Path) -> None:
    result = _import(books, "statement.csv", "--csv", "encoding=cp1252")
    assert result.returncode == 0, result.stderr
    assert "CAFÉ NERO" in result.stdout
    assert "-3.40 GBP" in result.stdout


@pytest.mark.parametrize(
    ("spec", "advice"),
    [
        ("auto,skip=0", "--csv skip=0"),
        ("AUTO,encoding=cp1252,sign=ledger", "--csv encoding=cp1252,sign=ledger"),
        ("auto,delimiter=;", "--csv 'delimiter=;'"),
    ],
)
def test_auto_with_keys_names_the_keys_alone(spec: str, advice: str) -> None:
    with pytest.raises(UsageError) as refused:
        parse_mapping(spec)
    assert str(refused.value).startswith("Bad --csv mapping 'auto': auto takes no other keys")
    assert str(refused.value).endswith(advice)


@pytest.mark.parametrize("spec", ["auto,date=Date", "auto,header=none"])
def test_auto_with_columns_is_not_offered_the_keys_alone(spec: str) -> None:
    # Neither reads like `auto` without it: columns replace inference, and
    # header=none names no header row to read.
    with pytest.raises(UsageError, match="auto stands alone") as refused:
        parse_mapping(spec)
    assert "the keys alone" not in str(refused.value)

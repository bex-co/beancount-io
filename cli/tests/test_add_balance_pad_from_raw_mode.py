"""`add balance --pad-from` in raw mode, where pads never process (w5/766, w1/636).

`option "plugin_processing_mode" "raw"` skips pad processing with the
balance checks, so the pad was recorded with exit 0 and silently inserted
nothing. The write still succeeds, but says so (w5/766). Beside that
warning it still said "the pad inserts -88.00 USD", and `--json` carried
the amount; beside a pad already waiting for the assertion it appended a
second one, which fails as unused once the raw mode is dropped (w1/636).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = 'option "plugin_processing_mode" "raw"\n'
LEDGER = f"""option "operating_currency" "USD"
{RAW}
2026-01-01 open Assets:Checking USD,EUR
2026-01-01 open Equity:Opening
2026-01-01 open Equity:Other
2026-01-01 open Expenses:Food USD

2026-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Equity:Opening

2026-01-08 * "Lunch"
  Expenses:Food  12.00 USD
  Assets:Checking
"""
PAD = "2026-01-09 pad Assets:Checking Equity:Opening\n"


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "-f", str(tmp_path / "main.bean"), *args],
        cwd=tmp_path,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _pad_to(tmp_path: Path, amount: str, *extra: str) -> subprocess.CompletedProcess[str]:
    return _bea(
        tmp_path, *extra, "add", "balance", "--date", "2026-01-10", "-a", "Assets:Checking", "--amount", amount,
        "--pad-from", "Equity:Opening",
    )  # fmt: skip


def _pads(tmp_path: Path) -> list[str]:
    return [line for line in (tmp_path / "main.bean").read_text().splitlines() if " pad " in line]


def _without_raw_mode_checks(tmp_path: Path) -> subprocess.CompletedProcess[str]:
    ledger = tmp_path / "main.bean"
    ledger.write_text(ledger.read_text().replace(RAW, ""))
    return _bea(tmp_path, "check")


def test_pad_from_in_raw_mode_warns_and_reports_no_insertion(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)

    result = _pad_to(tmp_path, "900.00 USD")

    assert result.returncode == 0, result.stderr
    out = result.stderr + result.stdout
    assert 'option "plugin_processing_mode" "raw"' in out
    assert "the pad is recorded but inserts nothing" in out
    assert "Assets:Checking stays at 988.00 USD, not the asserted 900.00 USD" in out
    assert "inserts -88.00" not in out
    assert "Added 1 pad and 1 balance to" in result.stdout
    assert _pads(tmp_path) == ["2026-01-09 pad Assets:Checking Equity:Opening"]
    assert "2026-01-10 balance Assets:Checking" in (tmp_path / "main.bean").read_text()


def test_pad_from_in_raw_mode_answers_no_amount_under_json(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)

    result = _pad_to(tmp_path, "900.00 USD", "--json")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert data["written"] == 2
    assert data["pad"]["source_account"] == "Equity:Opening"
    assert data["pad"]["amount"] is None
    assert any("inserts nothing" in warning and "988.00 USD" in warning for warning in data["warnings"])


def test_an_existing_pad_in_raw_mode_is_not_written_twice(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER + PAD)

    result = _pad_to(tmp_path, "900.00 USD")

    assert result.returncode == 0, result.stderr
    assert _pads(tmp_path) == ["2026-01-09 pad Assets:Checking Equity:Opening"]
    assert "2026-01-10 balance Assets:Checking" in (tmp_path / "main.bean").read_text()
    assert "Added 1 balance to" in result.stdout
    assert "omitted the pad from --pad-from and wrote the assertion alone" in result.stderr
    assert "main.bean:16 (2026-01-09 from Equity:Opening)" in result.stderr
    assert "inserts nothing: Assets:Checking stays at 988.00 USD" in result.stderr
    # Once pads process again, that one pad fills the assertion.
    assert _without_raw_mode_checks(tmp_path).returncode == 0
    assert "900.00 USD" in _bea(tmp_path, "balance", "Checking").stdout


def test_an_existing_pad_in_raw_mode_answers_no_pad_under_json(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER + PAD)

    result = _pad_to(tmp_path, "900.00 USD", "--json")

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert (data["written"], data["pad"]) == (1, None)
    assert _pads(tmp_path) == ["2026-01-09 pad Assets:Checking Equity:Opening"]


def test_an_existing_pad_from_another_source_in_raw_mode_refuses(tmp_path: Path) -> None:
    before = LEDGER + "2026-01-09 pad Assets:Checking Equity:Other\n"
    (tmp_path / "main.bean").write_text(before)

    result = _pad_to(tmp_path, "900.00 USD")

    assert result.returncode == 1, result.stderr
    assert "(2026-01-09 from Equity:Other) is already waiting for this assertion" in result.stderr
    assert "a pad from Equity:Opening would leave one of them unused" in result.stderr
    assert (tmp_path / "main.bean").read_text() == before


def test_a_pad_an_earlier_assertion_uses_in_raw_mode_leaves_the_new_pad_to_write(tmp_path: Path) -> None:
    # The EUR assertion uses the earlier pad, so the new pad fills USD.
    (tmp_path / "main.bean").write_text(
        LEDGER + "2026-01-03 pad Assets:Checking Equity:Other\n2026-01-05 balance Assets:Checking  50 EUR\n"
    )

    result = _pad_to(tmp_path, "900.00 USD")

    assert result.returncode == 0, result.stderr
    assert _pads(tmp_path) == [
        "2026-01-03 pad Assets:Checking Equity:Other",
        "2026-01-09 pad Assets:Checking Equity:Opening",
    ]
    assert _without_raw_mode_checks(tmp_path).returncode == 0


def test_a_book_that_already_matches_in_raw_mode_writes_no_pad(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)

    result = _pad_to(tmp_path, "988.00 USD")

    assert result.returncode == 0, result.stderr
    assert "Book balance already matches 988.00 USD; omitted the pad" in result.stderr
    assert _pads(tmp_path) == []
    assert _without_raw_mode_checks(tmp_path).returncode == 0


def test_pad_from_in_default_mode_says_what_it_inserts(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER.replace(RAW, ""))

    result = _pad_to(tmp_path, "900.00 USD")

    assert result.returncode == 0, result.stderr
    assert "the pad inserts -88.00 USD into Assets:Checking from Equity:Opening" in result.stdout
    assert "inserts nothing" not in result.stderr + result.stdout
    assert "900.00 USD" in _bea(tmp_path, "balance", "Checking").stdout

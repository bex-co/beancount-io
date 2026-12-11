"""The bean-price forward reads the ledger bea selects when no source is named (w1/587).

`bea -f main.bean price -n`, `BEA_FILE` and `./main.bean` discovery all reached
bean-price with no source, so it answered "the following arguments are
required: sources" (exit 2), and `bea price -f main.bean -n` was told to move
`-f` in front of the command, into that same error.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
from unittest.mock import Mock

import pytest
from typer.testing import CliRunner

from cli.commands.price import _names_sources
from cli.engine import launch
from cli.main import app

ROOT = Path(__file__).resolve().parents[1]

LEDGER = """\
option "operating_currency" "USD"
2026-01-01 commodity VTI
  price: "USD:yahoo/VTI"
2026-01-01 commodity EUR
  price: "USD:ecbrates/EUR-USD"
2026-01-01 open Assets:Broker
2026-01-01 open Equity:Opening
2026-01-02 * "seed"
  Assets:Broker 2 VTI {200 USD}
  Assets:Broker 10 EUR @ 1.1 USD
  Equity:Opening
"""

# bean-price's dry run lists its jobs without fetching anything.
BOTH_JOBS = ("beanprice.sources.ecbrates(EUR-USD)", "beanprice.sources.yahoo(VTI)")


@pytest.fixture
def books(tmp_path: Path) -> Path:
    (tmp_path / "main.bean").write_text(LEDGER)
    return tmp_path


def _bea(books: Path, engine: Path, *args: str, **env: str) -> subprocess.CompletedProcess[str]:
    environment = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    environment.update(
        BEA_CONFIG_DIR=str(books / "config"),
        XDG_CACHE_HOME=str(books / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        BEA_ENGINE_PYTHON=str(engine),
        PYTHONPATH=str(ROOT / "src"),
        NO_COLOR="1",
        **env,
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=environment,
        cwd=books,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
        check=False,
    )


def _jobs(done: subprocess.CompletedProcess[str]) -> list[str]:
    assert done.returncode == 0, done.stderr
    return [job for job in BOTH_JOBS if job in done.stdout]


@pytest.mark.parametrize(
    ("args", "env"),
    [
        (["-f", "{ledger}", "price", "-n"], {}),
        (["price", "-n"], {"BEA_FILE": "{ledger}"}),
        (["price", "-n"], {}),
        (["price", "-d", "2026-01-05", "-n"], {}),
        (["price", "-n", "main.bean"], {}),
    ],
    ids=["global-file", "bea-file", "discovered", "option-value-is-no-source", "named-source"],
)
def test_the_selected_ledger_is_the_default_source(
    books: Path, optional_engine_python: Path, args: list[str], env: dict[str, str]
) -> None:
    ledger = str(books / "main.bean")
    done = _bea(
        books,
        optional_engine_python,
        *(arg.format(ledger=ledger) for arg in args),
        **{key: value.format(ledger=ledger) for key, value in env.items()},
    )

    assert _jobs(done) == list(BOTH_JOBS)


def test_the_placement_hint_for_file_leads_to_a_working_form(books: Path, optional_engine_python: Path) -> None:
    refused = _bea(books, optional_engine_python, "price", "-f", "main.bean", "-n")

    assert refused.returncode == 2
    assert "Place -f before the command" in refused.stderr
    assert _jobs(_bea(books, optional_engine_python, "-f", "main.bean", "price", "-n")) == list(BOTH_JOBS)


def test_an_expression_is_still_its_own_source(books: Path, optional_engine_python: Path) -> None:
    done = _bea(books, optional_engine_python, "price", "-e", "USD:yahoo/VTI", "-n")

    assert _jobs(done) == ["beanprice.sources.yahoo(VTI)"]


# ── reading the forwarded argv, no engine needed ─────────────────────────


@pytest.mark.parametrize(
    ("args", "named"),
    [
        ([], False),
        (["-n"], False),
        (["-n", "-v", "-v", "--no-cache", "--update", "-a"], False),
        (["-d", "2026-01-05", "-n"], False),
        (["-d2026-01-05"], False),
        (["-nd", "2026-01-05"], False),
        (["-nd2026-01-05"], False),
        (["--date", "2026-01-05", "--update-rate", "weekly", "--update-compress", "3"], False),
        (["-w", "4", "--workers=4", "--cache", "prices.db"], False),
        (["--dat", "2026-01-05", "--work", "2"], False),  # argparse's unique prefixes
        (["-n", "--"], False),
        (["main.bean"], True),
        (["-n", "main.bean"], True),
        (["-d", "2026-01-05", "main.bean"], True),
        (["--date=2026-01-05", "main.bean"], True),
        (["-n", "--", "-odd.bean"], True),
        (["-"], True),
        (["-e"], True),
        (["-e", "USD:yahoo/VTI"], True),
        (["-eUSD:yahoo/VTI"], True),
        (["-ne"], True),
        (["--expression"], True),
        (["--expr"], True),
    ],
)
def test_what_names_a_source(args: list[str], named: bool) -> None:
    assert _names_sources(args) is named


@pytest.fixture
def forwarded(monkeypatch: pytest.MonkeyPatch) -> Mock:
    call = Mock(return_value=0)
    monkeypatch.setattr(launch, "run_optional_native", call)
    return call


def test_the_selected_ledger_leads_the_forward_and_places_its_load_cache(
    books: Path, monkeypatch: pytest.MonkeyPatch, forwarded: Mock
) -> None:
    monkeypatch.chdir(books)
    ledger = str(books / "main.bean")

    result = CliRunner().invoke(app, ["price", "-d", "2026-01-05", "-n"])

    assert result.exit_code == 0, result.output
    forwarded.assert_called_once_with("beanprice", "bean-price", [ledger, "-d", "2026-01-05", "-n"], ledger=ledger)


def test_with_no_ledger_selected_or_found_bean_price_answers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, forwarded: Mock
) -> None:
    # Its own "the following arguments are required: sources", as before.
    monkeypatch.chdir(tmp_path)

    result = CliRunner().invoke(app, ["price", "-n"])

    assert result.exit_code == 0, result.output
    forwarded.assert_called_once_with("beanprice", "bean-price", ["-n"])


def test_a_selected_ledger_that_is_missing_is_refused(books: Path, forwarded: Mock) -> None:
    result = CliRunner().invoke(app, ["--file", str(books / "missing.bean"), "price", "-n"])

    assert result.exit_code == 2
    assert "No ledger file at" in result.stderr
    forwarded.assert_not_called()

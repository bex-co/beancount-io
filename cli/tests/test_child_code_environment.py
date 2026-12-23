"""Plugins, importers and ingest scripts run without the hosted credential, and managed prices still load with it."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
TOKEN = "synthetic-child-environment-token"

#: Only HTTPS is faked: the engine's own fetcher builds and sends the request.
TRANSPORT = """
import io, os, urllib.request, urllib.response

class Transport:
    def open(self, request, **kwargs):
        with open(os.environ["PROBE_BEARER"], "a") as f:
            f.write(f"{request.get_header('Authorization')}\\n")
        body = b"; alias: BTC-USD\\n; commodity: BTC\\n; quote: USD\\n2026-09-11 price BTC 92000 USD\\n"
        return urllib.response.addinfourl(io.BytesIO(body), {}, request.full_url, 200)

urllib.request.build_opener = lambda *args, **kwargs: Transport()
"""

#: Records the names of variables holding the token, in this process and in one it starts.
RECORD = f"""
import os, subprocess, sys
_NAMES = "import os; print(*sorted(k for k, v in os.environ.items() if {TOKEN!r} in v or k == 'BEA_TOKEN'))"
with open(os.environ["PROBE_SEEN"], "a") as _f:
    _own = sorted(k for k, v in os.environ.items() if {TOKEN!r} in v or k == "BEA_TOKEN")
    _child = subprocess.run([sys.executable, "-S", "-c", _NAMES], capture_output=True, text=True, check=True)
    _f.write(f"own={{_own}} child={{_child.stdout.split()}}\\n")
"""
CLEAN = "own=[] child=[]"

PLUGIN = RECORD + "\n__plugins__ = ('noop',)\n\ndef noop(entries, options_map):\n    return entries, []\n"

IMPORTER = RECORD + textwrap.dedent("""
    import datetime
    from beancount.core import amount, data
    from beancount.core.number import D

    class Bank:
        name = "bank"

        def identify(self, filepath):
            return True

        def account(self, filepath):
            return "Assets:Bank"

        def extract(self, filepath, existing=None):
            units = amount.Amount(D("5"), "USD")
            return [data.Transaction(
                data.new_metadata(filepath, 1), datetime.date(2026, 2, 1), "*", "Shop", "", frozenset(), frozenset(),
                [data.Posting("Assets:Bank", -units, None, None, None, None),
                 data.Posting("Expenses:Food", units, None, None, None, None)])]

    IMPORTERS = CONFIG = [Bank()]
""")

LEDGER = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank
2026-01-01 open Expenses:Food
2026-01-01 open Equity:Opening
2026-01-02 * "Opening"
  Assets:Bank  0.5 BTC
  Equity:Opening
"""


class Books:
    def __init__(self, folder: Path, *, stored: bool) -> None:
        self.folder = folder
        self.seen = folder / "seen.txt"
        self.bearer = folder / "bearer.txt"
        self.ledger = folder / "main.bean"
        self.ledger.write_text(LEDGER)
        transport = folder / "transport"
        transport.mkdir()
        (transport / "sitecustomize.py").write_text(TRANSPORT)
        config = folder / "config"
        config.mkdir()
        self.env = {
            k: v
            for k, v in os.environ.items()
            if k == "BEA_ENGINE_PYTHON" or not k.startswith(("BEA_", "MANAGED_PRICE_"))
        }
        self.env.update(
            BEA_CONFIG_DIR=str(config),
            BEA_NO_UPDATE_NOTIFIER="1",
            XDG_CACHE_HOME=str(folder / "cache"),
            PYTHONPATH=os.pathsep.join([str(ROOT / "src"), str(transport)]),
            PROBE_SEEN=str(self.seen),
            PROBE_BEARER=str(self.bearer),
        )
        if stored:
            login = {"token": TOKEN, "expireAt": "2099-01-01T00:00:00Z"}
            (config / "credentials.json").write_text(json.dumps(login))
        else:
            self.env["BEA_TOKEN"] = TOKEN

    def bea(self, *args: str) -> subprocess.CompletedProcess[str]:
        done = subprocess.run(
            [sys.executable, "-m", "cli.main", "--file", str(self.ledger), *args],
            env=self.env,
            cwd=self.folder,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        assert done.returncode == 0, done.stdout + done.stderr
        return done

    def records(self) -> set[str]:
        return set(self.seen.read_text().splitlines())


@pytest.fixture(params=[False, True], ids=["BEA_TOKEN", "stored-login"])
def books(tmp_path: Path, request: pytest.FixtureRequest) -> Books:
    return Books(tmp_path, stored=request.param)


def _with_plugin(books: Books, *, managed: bool) -> None:
    (books.folder / "recorder.py").write_text(PLUGIN)
    include = 'include "https://beancount.io/prices/BTC-USD"\n' if managed else ""
    books.ledger.write_text('option "insert_pythonpath" "TRUE"\nplugin "recorder"\n' + include + LEDGER)


def test_a_plugin_sees_no_credential_while_the_same_load_fetches_prices_with_it(books: Books) -> None:
    _with_plugin(books, managed=True)

    done = books.bea("--json", "balance", "Assets", "--conversion", "USD")

    assert float(json.loads(done.stdout)["data"]["assets"]["balance_children"]["USD"]) == 46000
    assert set(books.bearer.read_text().splitlines()) == {f"Bearer {TOKEN}"}
    assert books.records() == {CLEAN}


@pytest.mark.parametrize("args", [("check",), ("doctor", "missing-open", "main.bean")], ids=" ".join)
def test_a_plugin_in_an_upstream_program_sees_no_credential(books: Books, args: tuple[str, ...]) -> None:
    _with_plugin(books, managed=False)

    books.bea(*args)

    assert books.records() == {CLEAN}


def test_an_importer_configuration_sees_no_credential(books: Books) -> None:
    config = books.folder / "importers.py"
    config.write_text(IMPORTER)
    source = books.folder / "bank.csv"
    source.write_text("row\n")

    books.bea("import", str(source), "--config", str(config))

    assert books.records() == {CLEAN}


def test_an_ingest_script_sees_no_credential(books: Books, beangulp_engine: str) -> None:
    books.env["BEA_ENGINE_PYTHON"] = beangulp_engine
    script = books.folder / "ingest.py"
    script.write_text(RECORD + "\nfrom beangulp import Ingest\n\nif __name__ == '__main__':\n    Ingest([])()\n")

    books.bea("ingest", "identify", "--config", str(script), str(books.folder / "transport"))

    assert books.records() == {CLEAN}


def test_no_credential_variable_reaches_an_engine_child_that_fetches_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    """Including values the caller's own shell exported under the relay's names."""
    from cli.engine.launch import _helper_env, _native_env

    names = ("BEA_TOKEN", "BEA_MANAGED_PRICE_TOKEN", "BEA_MANAGED_PRICE_AUTH_ERROR", "BEA_MANAGED_PRICE_OTHER_SERVER")
    for name in names:
        monkeypatch.setenv(name, TOKEN)

    script = _helper_env(relay_credential=False)

    assert script is not None
    # Names only: a failing assertion must not print the environment.
    assert [name for name in names if name in script] == []
    assert [name for name in names if name in _native_env()] == []

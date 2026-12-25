"""An importer file from Beancount 2 is told how to port it, not to install `beancount.ingest` (w1/742).

Beancount 3 has no `beancount.ingest`, `beancount.query` or `beancount.prices`,
and no package adds them back. The refusal for a missing package sent the user
to install one into the engine. Whether a part is missing is the engine's own
answer, so another absent `beancount.…` module is refused the same way.
"""

from __future__ import annotations

import importlib.util
import json
import subprocess
from pathlib import Path

import pytest
from typer.testing import CliRunner

from bea_engine.importing import _SUCCESSORS
from cli.engine import provision
from cli.main import app

runner = CliRunner()
DEPENDENCY = "Importer dependency is unavailable"
LEDGER = """\
option "operating_currency" "USD"
2024-01-01 open Assets:Checking USD
2024-01-01 open Expenses:Uncategorized
"""
ENABLE = "run 'bea engine enable beangulp', then import from beangulp instead of beancount.ingest"
WRAP = "wrap each importer in CONFIG as beangulp.Adapter(...)"
CSV = "--csv auto --account ACCOUNT"


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path) -> Path:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "march.csv").write_text("Date,Description,Amount\n2024-03-06,Deli,-9.00\n")
    return tmp_path / "main.bean"


def _refused(book: Path, config: str, *leading: str) -> tuple[int, str]:
    """The exit code and unwrapped text of an import that must write nothing."""
    path = book.parent / "config.py"
    path.write_text(config)
    result = runner.invoke(app, [*leading, "--no-input", *_command(book, path), "--apply"])
    assert book.read_text() == LEDGER
    return result.exit_code, " ".join(result.stderr.split())


def _command(book: Path, config: Path) -> list[str]:
    return ["--file", str(book), "import", str(book.parent / "march.csv"), "--config", str(config)]


BANK = """\
from beancount.ingest import importer


class Bank(importer.ImporterProtocol):
    def name(self):
        return "bank"


CONFIG = [Bank()]
"""


@pytest.mark.parametrize(
    "config",
    [
        BANK,
        "from beancount.ingest.importers import csv\nCONFIG = [csv.Importer({}, 'Assets:Checking', 'USD')]\n",
        "import importlib\nimportlib.import_module('beancount.ingest.importer')\nCONFIG = []\n",
    ],
    ids=["protocol", "configured-csv", "import-module"],
)
def test_a_beancount_2_importer_is_told_how_to_port_it(book: Path, config: str) -> None:
    code, text = _refused(book, config)

    assert code == 2, text
    assert "config.py was written for Beancount 2: it imports beancount.ingest, which Beancount 3." in text
    assert "no package can be installed to add it" in text
    assert ENABLE in text and WRAP in text and CSV in text and "--ofx --account ACCOUNT" in text
    assert DEPENDENCY not in text and "has to be installed" not in text


def test_json_carries_the_same_text_and_debug_the_traceback(book: Path) -> None:
    _, text = _refused(book, BANK)
    code, answered = _refused(book, BANK, "--json", "--debug")

    error = json.loads(answered)["error"]
    assert code == error["exit_code"] == 2
    assert error["message"].startswith("config.py was written for Beancount 2")
    assert error["message"] in text
    assert "ModuleNotFoundError: No module named 'beancount.ingest'" in error["traceback"]


@pytest.mark.parametrize(
    ("line", "said"),
    [
        (
            "from beancount.query import query",
            "was written for Beancount 2: it imports beancount.query, which Beancount 3.",
        ),
        (
            "from beancount.query import query",
            "The successor of beancount.query is beanquery: import from beanquery instead",
        ),
        ("from beancount.prices import source", "run 'bea engine enable beanprice', then import from beanprice"),
        ("from beancount.utils.file_type import guess_file_type", "then import from beangulp.file_type."),
        (
            "from beancount.utils.date_utils import parse_date_liberally",
            "import parse_date from beangulp.date_utils in",
        ),
        ("from beancount.reports import base", "config.py imports beancount.reports, which Beancount 3."),
        ("import beancount.cor.data", "Check that the name is spelled right"),
    ],
)
def test_another_absent_part_of_beancount_is_not_a_package_to_install(book: Path, line: str, said: str) -> None:
    code, text = _refused(book, f"{line}\nCONFIG = []\n")

    assert code == 2, text
    assert said in text
    assert "no package can be installed to add it" in text
    assert DEPENDENCY not in text and "has to be installed" not in text
    assert "Adapter" not in text and CSV not in text


def test_the_file_with_the_import_is_named(book: Path) -> None:
    (book.parent / "importers").mkdir()
    (book.parent / "importers" / "bank_w1742.py").write_text(BANK)

    code, text = _refused(book, "from importers.bank_w1742 import CONFIG\n")

    assert code == 2, text
    assert f"{Path('importers', 'bank_w1742.py')} was written for Beancount 2" in text
    assert "config.py was" not in text
    assert ENABLE in text


def test_an_installed_package_is_not_the_users_file_to_edit(book: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    package = book.parent / "env" / "site-packages" / "oldbank_w1742"
    package.mkdir(parents=True)
    (package / "__init__.py").write_text("")
    (package / "checking.py").write_text(BANK)
    monkeypatch.setenv("PYTHONPATH", str(package.parent))

    code, text = _refused(book, "from oldbank_w1742.checking import CONFIG\n")

    assert code == 2, text
    assert (
        "oldbank_w1742/checking.py, which config.py loads from an installed package, was written for Beancount 2"
    ) in text
    assert "Look for a release of oldbank_w1742 made for Beancount 3, or leave it out of config.py." in text
    assert "import from beangulp" not in text and "Adapter" not in text
    assert CSV in text


@pytest.mark.parametrize(
    "config",
    [
        "try:\n    from beangulp import importer\nexcept ImportError:\n    from beancount.ingest import importer\n",
        "try:\n    from beancount.ingest import importer\nexcept ImportError:\n    from beangulp import importer\n",
        "import beangulp\n",
    ],
    ids=["beangulp-first", "beancount-2-first", "beangulp"],
)
def test_a_file_that_also_runs_with_beangulp_lacks_only_beangulp(book: Path, config: str) -> None:
    if importlib.util.find_spec("beangulp") is not None:
        pytest.skip("the project environment has beangulp")

    code, text = _refused(book, f"{config}CONFIG = []\n")

    assert code == 2, text
    assert f"{DEPENDENCY}: No module named 'beangulp'. " in text
    assert "Beancount 2" not in text


def test_the_other_import_failures_keep_their_text(book: Path) -> None:
    code, text = _refused(book, "import ofxparse_w1742\nCONFIG = []\n")
    assert code == 2 and f"{DEPENDENCY}: No module named 'ofxparse_w1742'. " in text

    code, text = _refused(book, "from beancount.core import nope\nCONFIG = []\n")
    assert code == 1 and "Importer failed (ImportError): cannot import name 'nope'" in text

    # A folder of that name beside the configuration may be what the import meant.
    (book.parent / "beancount").mkdir()
    code, text = _refused(book, BANK)
    assert code == 1 and "Importer failed (ModuleNotFoundError): No module named 'beancount.ingest'" in text
    assert "imported by its plain name" in text


def test_the_named_successors_can_be_had_as_printed() -> None:
    """Every feature the refusal prints is one `bea engine enable` takes; beanquery is in the engine already."""
    assert {feature for _, feature, _ in _SUCCESSORS.values() if feature} <= set(provision.optional_features())
    assert importlib.util.find_spec("beanquery") is not None
    result = runner.invoke(app, ["engine", "enable", "--help"])
    assert "beangulp or beanprice" in " ".join(result.output.split())


PROTOCOL = """\
import csv
import datetime

from beancount.core import amount, data
from beancount.core.number import D
from beancount.ingest import importer


class Bank(importer.ImporterProtocol):
    def name(self):
        return "bank"

    def identify(self, file):
        return file.name.endswith(".csv")

    def file_account(self, file):
        return "Assets:Checking"

    def extract(self, file, existing_entries=None):
        entries = []
        for number, row in enumerate(csv.DictReader(file.contents().splitlines()), 2):
            units = amount.Amount(D(row["Amount"]), "USD")
            legs = [data.Posting("Assets:Checking", units, None, None, None, None)]
            legs.append(data.Posting("Expenses:Uncategorized", -units, None, None, None, None))
            date = datetime.date.fromisoformat(row["Date"])
            meta = data.new_metadata(file.name, number)
            entries.append(
                data.Transaction(meta, date, "*", None, row["Description"], data.EMPTY_SET, data.EMPTY_SET, legs)
            )
        return entries


CONFIG = [Bank()]
"""
CONFIGURED_CSV = """\
from beancount.core import data
from beancount.ingest.importers import csv


def categorize(txn):
    units = -txn.postings[0].units
    txn.postings.append(data.Posting("Expenses:Uncategorized", units, None, None, None, None))
    return txn


Col = csv.Col
COLUMNS = {Col.DATE: "Date", Col.NARRATION: "Description", Col.AMOUNT: "Amount"}
CONFIG = [csv.Importer(COLUMNS, "Assets:Checking", "USD", categorizer=categorize)]
"""


@pytest.mark.parametrize(
    ("config", "status", "reason"),
    [
        (PROTOCOL, "new", None),
        (CONFIGURED_CSV, "new", None),
        # The bank's side alone, as Beancount 2 printed it to be finished by hand: IMPORTING.md sends it to --csv.
        (
            CONFIGURED_CSV.replace(", categorizer=categorize", ""),
            "invalid",
            "Transaction does not balance: (-9.00 USD)",
        ),
    ],
    ids=["protocol", "configured-csv", "configured-csv-one-sided"],
)
def test_a_file_ported_as_the_refusal_says_imports_its_row(
    book: Path, config: str, status: str, reason: str | None, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    code, text = _refused(book, config)
    assert code == 2, text
    # Beangulp is in this engine, so there is nothing to enable.
    assert "of beancount.ingest is Beangulp: import from beangulp instead of beancount.ingest, then wrap" in text

    head, _, entry = config.replace("beancount.ingest", "beangulp").partition("CONFIG = [")
    ported = f"import beangulp\n{head}CONFIG = [beangulp.Adapter({entry.rstrip().removesuffix(']')})]\n"
    path = book.parent / "config.py"
    path.write_text(ported)
    result = runner.invoke(app, ["--json", *_command(book, path)])

    assert result.exit_code == 0, result.output
    (row,) = json.loads(result.stdout)["data"]["rows"]
    assert (row["status"], row.get("reason")) == (status, reason)


def test_the_named_beangulp_modules_exist(beangulp_engine: str) -> None:
    names = "from beangulp.date_utils import parse_date\n"
    names += "from beangulp.file_type import guess_file_type\nimport beangulp.csv_utils\n"
    done = subprocess.run([beangulp_engine, "-c", names], capture_output=True, text=True, timeout=120, check=False)

    assert done.returncode == 0, done.stderr

"""An ingest script given to `bea import --config` is told the line that adds `CONFIG` (w1/612).

`bea ingest` runs a Beangulp ingest script whatever it names its importer
list (`importers` in `Ingest(importers, hooks=None)`). The same script given
to `--config` was refused with the bare `CONFIG = [importer, ...]` contract
and a `docs/IMPORTING.md` the installed CLI does not ship, and w5/634's advice
for an unguarded script led straight to that refusal.
"""

from __future__ import annotations

import re
import textwrap
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()
GUIDE = "https://github.com/bex-co/beancount-io/blob/main/cli/docs/IMPORTING.md"
#: The script's importer; the test engine carries no beangulp, so only the
#: guarded `__main__` block, which `--config` never runs, imports it.
BANK = textwrap.dedent("""
    import datetime
    from decimal import Decimal as D
    from beancount.core import amount, data

    class Bank:
        name = "bank"

        def identify(self, filepath):
            return True

        def account(self, filepath):
            return "Assets:Checking"

        def extract(self, filepath, existing):
            legs = [data.Posting(a, amount.Amount(D(n), "USD"), None, None, None, None)
                    for a, n in (("Assets:Checking", "-20.00"), ("Expenses:Groceries", "20.00"))]
            meta = data.new_metadata(filepath, 2)
            return [data.Transaction(meta, datetime.date(2026, 3, 15), "*", "PENDING GROCER", "",
                                     data.EMPTY_SET, data.EMPTY_SET, legs)]
""")
NAMED = 'importers = [Bank()]\n\nif __name__ == "__main__":\n    import beangulp\n    beangulp.Ingest(importers)()\n'
INLINE = 'if __name__ == "__main__":\n    import beangulp\n    beangulp.Ingest([Bank()])()\n'


def _import(tmp_path: Path, script: str) -> tuple[int, str]:
    (tmp_path / "main.bean").write_text("2026-01-01 open Assets:Checking USD\n2026-01-01 open Expenses:Groceries USD\n")
    (tmp_path / "a.csv").write_text("Date,Payee,Amount\n2026-03-15,PENDING GROCER,-20.00\n")
    (tmp_path / "ingest.py").write_text(BANK + script)
    before = (tmp_path / "main.bean").read_bytes()
    result = runner.invoke(
        app,
        ["--no-input", "--file", str(tmp_path / "main.bean"), "import", str(tmp_path / "a.csv")]
        + ["--config", str(tmp_path / "ingest.py")],
    )
    assert (tmp_path / "main.bean").read_bytes() == before
    return result.exit_code, " ".join((result.stdout + result.stderr).split())


def test_a_list_under_another_name_is_named_with_the_line_that_adds_config(
    tmp_path: Path, bea_config_dir: Path
) -> None:
    code, text = _import(tmp_path, NAMED)

    assert code == 2, text
    assert (
        "ingest.py keeps its importers in 'importers', but bea import reads them from CONFIG: "
        "add CONFIG = importers after that list."
    ) in text

    code, text = _import(
        tmp_path, NAMED.replace("importers = [Bank()]\n", "importers = [Bank()]\nCONFIG = importers\n")
    )

    assert code == 0, text
    assert "1 ready" in text


def test_a_list_built_inside_the_ingest_call_is_told_to_bind_config(tmp_path: Path, bea_config_dir: Path) -> None:
    code, text = _import(tmp_path, INLINE)

    assert code == 2, text
    assert "ingest.py builds its importer list inside the beangulp.Ingest(...) call" in text
    assert "bind the list at module level, CONFIG = [importer, ...], and pass CONFIG to beangulp.Ingest." in text

    code, text = _import(tmp_path, "CONFIG = [Bank()]\n\n" + INLINE.replace("[Bank()])()", "CONFIG)()"))

    assert code == 0, text
    assert "1 ready" in text


@pytest.mark.parametrize(
    "script",
    [
        "CONFIG = Bank()\n",
        # An `Ingest(` in a comment calls nothing, so no list was built inside it.
        "# beangulp.Ingest([Bank()])()\n",
        # Two lists: which one is the configuration is the user's to say.
        "checking = [Bank()]\ncards = [Bank()]\n",
    ],
    ids=["not-a-list", "ingest-in-a-comment", "two-lists"],
)
def test_otherwise_the_contract_is_given_with_the_public_guide(
    tmp_path: Path, bea_config_dir: Path, script: str
) -> None:
    code, text = _import(tmp_path, script)

    assert code == 2, text
    assert f"must export CONFIG = [importer, ...]. See {GUIDE}#a-python-importer---config." in text


@pytest.mark.parametrize("script", [NAMED, INLINE, "CONFIG = Bank()\n"], ids=["named", "inline", "not-a-list"])
def test_no_refusal_cites_the_unshipped_doc_path(tmp_path: Path, bea_config_dir: Path, script: str) -> None:
    _code, text = _import(tmp_path, script)

    assert "docs/IMPORTING.md" not in text.replace(GUIDE, "")


def _github_anchor(heading: str) -> str:
    """The id GitHub gives a Markdown heading: lowercased, punctuation dropped, spaces as dashes."""
    return re.sub(r"[^\w\- ]", "", heading.strip().lower()).replace(" ", "-")


def test_the_guide_anchors_bea_cites_exist() -> None:
    guide = Path(__file__).resolve().parents[1] / "docs" / "IMPORTING.md"
    anchors = {_github_anchor(line.lstrip("#")) for line in guide.read_text().splitlines() if line.startswith("## ")}

    assert {"a-python-importer---config", "python-dependencies-and-metadata"} <= anchors

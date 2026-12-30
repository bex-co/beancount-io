"""`bea ingest --config` refuses two different scripts, like every other scalar option.

`ingest identify|extract|archive` forward unknown options to Beangulp, but
`--config` is bea's own: it names the ingest script. Its command class used
the forwarding parser alone, so `--config a.py --config b.py` kept `b.py`
with exit 0 past parsing and dropped `a.py` without a word — the one scalar
option in the CLI that did not hold one value.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()


@pytest.mark.parametrize("operation", ["identify", "extract", "archive"])
def test_conflicting_config_repeats_are_refused_naming_both(operation: str) -> None:
    result = runner.invoke(app, ["ingest", operation, "--config", "a.py", "--config", "b.py"])

    assert result.exit_code == 2, result.output
    assert "Conflicting values for one option: --config 'a.py' and --config 'b.py'. Pass it once." in result.stderr


def test_the_same_config_twice_still_passes_parsing(tmp_path: Path) -> None:
    script = tmp_path / "ingest.py"
    script.write_text("import beangulp\n\nbeangulp.Ingest([])()\n")

    result = runner.invoke(app, ["ingest", "identify", "--config", str(script), "--config", str(script), str(tmp_path)])

    assert "Conflicting values for one option" not in result.output
    # Parsing passed; the run then stops at the beangulp feature gate, as a
    # single --config does (see test_ingest.py's TestIngestFeatureGate).
    assert "bea engine enable beangulp" in result.output

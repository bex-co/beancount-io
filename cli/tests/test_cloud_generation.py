"""The spec-driven generation chain: committed output, annotation gate, drift check.

`bea cloud`'s mechanical commands and the REST client under them are generated
from `openapi/v1.json`; these tests pin the properties that make that chain
trustworthy — the committed output matches what the generators produce today,
an under-annotated operation cannot become a command, and a stale pin cannot
pass the gate.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from typer.testing import CliRunner

from cli.main import app

CLI_DIR = Path(__file__).parent.parent
GENERATOR = CLI_DIR / "scripts" / "gen_cloud_commands.py"
SPEC = CLI_DIR / "openapi" / "v1.json"
COMMITTED = CLI_DIR / "src" / "cli" / "commands" / "cloud" / "generated"
REST_CLIENT = CLI_DIR / "src" / "cli" / "api" / "rest_client"

runner = CliRunner()


def generate(spec: Path, out: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(GENERATOR), "--spec", str(spec), "--out", str(out)],
        capture_output=True,
        text=True,
    )


def test_the_committed_output_matches_the_generator(tmp_path: Path) -> None:
    """A hand-edit to a generated file, or a forgotten `make codegen`, fails here."""
    result = generate(SPEC, tmp_path)

    assert result.returncode == 0, result.stderr
    # `make codegen` also runs ruff format over the output; normalize the same
    # way before comparing, so this asserts content rather than formatting.
    subprocess.run(
        [sys.executable, "-m", "ruff", "format", "--quiet", str(tmp_path)],
        check=True,
        capture_output=True,
    )
    for committed_file in COMMITTED.glob("*.py"):
        assert (tmp_path / committed_file.name).read_text() == committed_file.read_text(), (
            f"{committed_file.name} is stale — run 'make codegen' and commit the diff"
        )


def _tree(root: Path) -> dict[str, str]:
    return {
        path.relative_to(root).as_posix(): path.read_text()
        for path in sorted(root.rglob("*"))
        if path.is_file() and not {"__pycache__", ".ruff_cache"} & set(path.relative_to(root).parts)
    }


def test_the_committed_rest_client_matches_the_generator(tmp_path: Path) -> None:
    """A hand-edit under src/cli/api/rest_client/, or a forgotten `make codegen`, fails here."""
    out = tmp_path / "rest_client"
    # `make codegen` lets the generator run ruff in place, where cli/pyproject.toml
    # applies; outside cli/ it would not, so run the same hooks with that config.
    config = tmp_path / "codegen.json"
    config.write_text('{"post_hooks": []}')
    command = ["generate", "--path", str(SPEC), "--output-path", str(out), "--meta", "none", "--overwrite"]
    generated = subprocess.run(
        [sys.executable, "-m", "openapi_python_client", *command, "--config", str(config)],
        capture_output=True,
        text=True,
    )
    assert generated.returncode == 0, generated.stdout + generated.stderr
    settings = ["--config", str(CLI_DIR / "pyproject.toml"), "--no-cache", "--quiet", str(out)]
    for hook in (["check", "--fix-only", "--extend-select=I"], ["format"]):
        subprocess.run([sys.executable, "-m", "ruff", *hook, *settings], check=True, capture_output=True)

    expected, committed = _tree(out), _tree(REST_CLIENT)
    stale = sorted(name for name in expected.keys() | committed.keys() if expected.get(name) != committed.get(name))
    assert not stale, (
        "src/cli/api/rest_client/ is generated from openapi/v1.json; do not hand-edit it. Change the backend's "
        "v1 surface, then run 'make spec-sync && make codegen' and commit the diff. Differs: " + ", ".join(stale)
    )


def test_an_unannotated_operation_cannot_become_a_command(tmp_path: Path) -> None:
    spec = json.loads(SPEC.read_text())
    del spec["paths"]["/api-gateway/v1/ledgers/{owner}/{name}"]["delete"]["description"]
    scratch = tmp_path / "scratch.json"
    scratch.write_text(json.dumps(spec))

    result = generate(scratch, tmp_path / "out")

    assert result.returncode != 0
    assert "deleteLedger" in result.stderr
    assert "description" in result.stderr


def test_generated_help_carries_the_spec_annotations() -> None:
    result = runner.invoke(app, ["cloud", "ledger", "show", "--help"])

    assert result.exit_code == 0
    assert "Get one ledger" in result.stdout
    # The parameter help comes through the curated owner/name collapse.
    assert "username/my-ledger" in result.stdout


def test_a_drifted_pin_fails_spec_check(tmp_path: Path) -> None:
    drifted = tmp_path / "canonical.json"
    drifted.write_text("{}")

    result = subprocess.run(
        ["make", "spec-check", f"CANONICAL_SPEC={drifted}"],
        cwd=CLI_DIR,
        capture_output=True,
        text=True,
    )

    assert result.returncode != 0
    assert "spec-sync" in result.stdout + result.stderr

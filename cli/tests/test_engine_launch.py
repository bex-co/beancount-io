"""The frontend's side of the boundary: resolving an engine, calling it, and staying out of Beancount.

The promise being tested is ADR014's: `bea` never loads Beancount, Beanquery or
Fava. `TestFrontendIsolation` is the one that proves it, in a subprocess,
because a module the rest of the suite already imported would be in
`sys.modules` no matter what this code does.

Provisioning is tested without a network. A real provision downloads Beancount,
so `uv` is stubbed and what gets checked is this module's own logic: that an
environment is published only once it is complete, that a half-built one is
never trusted, and that a finished one is reused.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tomllib
from pathlib import Path

import pytest

from cli.engine import launch, paths, provision
from cli.errors import BeaError, LedgerError, UsageError

CLI_ROOT = Path(__file__).parent.parent
SOURCE_ROOT = CLI_ROOT / "src"
FIXTURES = Path(__file__).parent / "fixtures"

VALID = (FIXTURES / "valid.bean").read_text()
INVALID = (FIXTURES / "invalid.bean").read_text()

# Packages that call a model or run an agent loop, by the start of their name.
AI_SDK = re.compile(
    r"openai|anthropic|claude-|pydantic-ai|langchain|langgraph|llama-|litellm|google-(genai|generativeai|adk)"
    r"|mistralai|cohere|groq|ollama|huggingface|transformers|smolagents|crewai"
)


@pytest.fixture(autouse=True)
def engine_on_the_path(monkeypatch: pytest.MonkeyPatch) -> None:
    """Let a child process find `bea_engine` however this checkout was installed."""
    monkeypatch.setenv("PYTHONPATH", str(SOURCE_ROOT))


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(VALID)
    return path


@pytest.fixture
def broken_ledger(tmp_path: Path) -> Path:
    path = tmp_path / "broken.bean"
    path.write_text(INVALID)
    return path


def fake_venv(root: Path) -> Path:
    """The parts of a provisioned environment that `paths.is_provisioned` looks for."""
    (root / "bin").mkdir(parents=True, exist_ok=True)
    (root / "bin" / "python").write_text("")
    for package in ("beancount", "beanquery"):
        (root / "lib" / "python3.12" / "site-packages" / package).mkdir(parents=True, exist_ok=True)
    return root


class TestHelperJson:
    def test_a_valid_ledger_comes_back_as_data(self, ledger: Path) -> None:
        assert launch.helper_json(["check", "--file", str(ledger)]) == {"valid": True, "errors": []}

    def test_a_ledger_failure_arrives_as_the_frontends_own_error(self, broken_ledger: Path) -> None:
        """A category crosses the boundary without being translated into a second vocabulary."""
        with pytest.raises(LedgerError) as raised:
            launch.helper_json(["check", "--file", str(broken_ledger)])

        assert raised.value.exit_code == 1
        assert any("does not balance" in detail for detail in raised.value.details)
        assert str(broken_ledger) in str(raised.value)

    def test_a_usage_failure_keeps_its_usage_category(self, tmp_path: Path) -> None:
        with pytest.raises(UsageError) as raised:
            launch.helper_json(["check", "--file", str(tmp_path / "absent.bean")])

        assert raised.value.exit_code == 2

    def test_the_version_command_answers_the_provisioned_version(self) -> None:
        assert launch.helper_json(["version"]) == {"version": paths.engine_version()}

    def test_an_engine_that_answers_nothing_is_reported_with_its_own_output(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A missing envelope must not surface as a JSONDecodeError from inside the launcher."""
        monkeypatch.setattr(launch, "helper_command", lambda: ([sys.executable, "-c", "import sys; sys.exit(9)"], None))

        with pytest.raises(BeaError) as raised:
            launch.helper_json(["check", "--file", "main.bean"])

        assert "did not answer" in str(raised.value)
        assert "exit 9" in str(raised.value)

    def test_a_writer_that_answers_nothing_reports_an_unknown_outcome(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """A write whose envelope never arrived may already have happened (w3-routine/414).

        Reporting it as a plain failure invited the retry that appended the
        directive a second time; exit 4 is the documented "outcome unknown".
        """
        monkeypatch.setattr(launch, "helper_command", lambda: ([sys.executable, "-c", "import sys; sys.exit(9)"], None))

        with pytest.raises(BeaError) as raised:
            launch.helper_json(["add", "--file", "main.bean"], writes=True)

        assert raised.value.exit_code == 4
        assert raised.value.category == "conflict"
        assert "outcome is unknown" in str(raised.value)


class TestRunEngineArgv:
    def test_it_returns_the_engines_exit_code(self, ledger: Path, broken_ledger: Path) -> None:
        assert launch.run_engine_argv(["check", "--file", str(ledger)]) == 0
        assert launch.run_engine_argv(["check", "--file", str(broken_ledger)]) == 1

    def test_a_child_killed_by_a_signal_is_reported_inside_the_exit_table(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A child that dies on a signal writes nothing, so forwarding the shell's
        128+N reported a failure with an undocumented status and no explanation."""
        monkeypatch.setattr(
            launch,
            "helper_command",
            lambda: ([sys.executable, "-c", "import os, signal; os.kill(os.getpid(), signal.SIGTERM)"], None),
        )

        with pytest.raises(BeaError) as raised:
            launch.run_engine_argv([])

        assert raised.value.exit_code == 1
        assert "SIGTERM" in str(raised.value)

    def test_an_interrupted_child_keeps_the_shells_code(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """Ctrl-C is the one case where 128+N is right: the user ended the run themselves."""
        monkeypatch.setattr(
            launch,
            "helper_command",
            lambda: ([sys.executable, "-c", "import os, signal; os.kill(os.getpid(), signal.SIGINT)"], None),
        )

        assert launch.run_engine_argv([]) == 128 + 2


class TestResolution:
    def test_an_explicit_interpreter_wins(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        monkeypatch.setenv(paths.PYTHON_ENV, sys.executable)
        monkeypatch.setenv(paths.DIR_ENV, str(fake_venv(tmp_path / "engine")))

        command, _env = launch.helper_command()

        assert command == [sys.executable, "-P", "-m", "bea_engine"]

    def test_a_provisioned_engine_beats_the_checkout(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        root = fake_venv(tmp_path / "engine")
        monkeypatch.setenv(paths.DIR_ENV, str(root))

        command, env = launch.helper_command()

        assert command == [str(root / "bin" / "python"), "-P", "-m", "bea_engine"]
        # Live checkout source still wins for the helper module itself.
        assert env is not None
        assert str(SOURCE_ROOT) in env["PYTHONPATH"]

    def test_a_checkout_runs_the_helper_from_the_source_tree(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """The transition path: a separate process, but no provisioning needed to use it."""
        monkeypatch.setenv(paths.DIR_ENV, str(Path("/nonexistent/engine")))

        command, env = launch.helper_command()

        assert command == [sys.executable, "-P", "-m", "bea_engine"]
        assert env is not None
        assert str(SOURCE_ROOT) in env["PYTHONPATH"]

    def test_a_missing_explicit_interpreter_says_so_plainly(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setenv(paths.PYTHON_ENV, "/nonexistent/python")

        with pytest.raises(BeaError, match=paths.PYTHON_ENV):
            launch.helper_command()

    def test_an_installed_frontend_has_no_checkout_to_fall_back_on(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """`checkout_source_root` is what switches off the transition path in a wheel."""
        monkeypatch.setattr(paths, "_IMPORT_ROOT", Path("/nonexistent/site-packages"))

        assert paths.checkout_source_root() is None

    def test_a_checkout_is_recognised_by_its_files(self) -> None:
        assert paths.checkout_source_root() == SOURCE_ROOT
        assert paths.helper_source_root() == SOURCE_ROOT

    def test_an_installed_bea_engine_is_not_mistaken_for_a_checkout(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        """`bea_engine` alone in site-packages is not a checkout.

        Finding that package must not switch off provisioning: only a checkout
        has the engine project beside the sources.
        """
        (tmp_path / "site-packages" / "beanquery").mkdir(parents=True)
        (tmp_path / "site-packages" / "beanquery" / "main.py").write_text("")
        monkeypatch.setattr(paths, "_IMPORT_ROOT", tmp_path / "site-packages")

        assert paths.checkout_source_root() is None


class TestPaths:
    def test_the_engine_root_is_versioned_under_the_data_directory(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        """An upgrade provisions a sibling instead of mutating the engine in use."""
        monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path))

        assert paths.engine_root() == tmp_path / "bea" / "engine" / paths.engine_version()

    def test_the_directory_override_is_used_as_given(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        monkeypatch.setenv(paths.DIR_ENV, str(tmp_path / "elsewhere"))

        assert paths.engine_root() == tmp_path / "elsewhere"

    def test_a_half_installed_environment_does_not_count_as_provisioned(self, tmp_path: Path) -> None:
        """An interpreter with no helper beside it would fail later, confusingly."""
        root = tmp_path / "engine"
        (root / "bin").mkdir(parents=True)
        (root / "bin" / "python").write_text("")

        assert paths.is_provisioned(root) is False
        assert paths.is_provisioned(fake_venv(root)) is True

    def test_an_engine_missing_beancount_is_damaged_not_provisioned(self, tmp_path: Path) -> None:
        """w1/122: every command printed an import traceback while status said yes."""
        root = fake_venv(tmp_path / "engine")
        (root / "lib" / "python3.12" / "site-packages" / "beancount").rmdir()

        assert paths.is_provisioned(root) is False

    def test_a_damaged_engine_is_rebuilt_by_the_next_command(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        root = fake_venv(tmp_path / "engine")
        (root / "lib" / "python3.12" / "site-packages" / "beancount").rmdir()
        monkeypatch.setenv(paths.DIR_ENV, str(root))
        rebuilt: list[Path] = []
        monkeypatch.setattr(provision, "provision", lambda target: rebuilt.append(fake_venv(target)))

        assert provision.ensure_engine() == root / "bin" / "python"
        assert rebuilt == [root]

    def test_executables_are_resolved_beside_the_interpreter(self, tmp_path: Path) -> None:
        """`bean-check` comes from the engine, never from whatever `PATH` offers."""
        assert paths.bin_dir_for(tmp_path / "engine" / "bin" / "python") == tmp_path / "engine" / "bin"


class TestProvision:
    def test_it_publishes_the_environment_only_once_it_is_complete(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        root = tmp_path / "engine"
        steps: list[list[str]] = []

        def fake_run(command: list[str], *, failure: str) -> None:
            steps.append(command)
            if command[1] == "venv":
                fake_venv(Path(command[-1]))

        monkeypatch.setattr(provision, "_find_uv", lambda: "uv")
        monkeypatch.setattr(provision, "_run", fake_run)

        provision.provision(root)

        assert paths.is_provisioned(root)
        assert [step[1] for step in steps] == ["venv", "pip"]
        assert not list(tmp_path.glob("*.partial*")), "a finished provision left scratch directories behind"
        # Installing under one name and publishing under another is only safe
        # for a relocatable venv: otherwise every console script's shebang
        # names the `.partial` directory, and `bean-check` dies with a missing
        # interpreter the moment the rename happens.
        assert "--relocatable" in steps[0]
        assert str(root) not in steps[0], "installed straight into the published path, losing atomicity"

    def test_a_failed_install_leaves_nothing_behind_to_be_trusted(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        """The whole point of building in `.partial`: a broken engine is never published."""
        root = tmp_path / "engine"

        def fail_after_the_venv(command: list[str], *, failure: str) -> None:
            if command[1] == "venv":
                fake_venv(Path(command[-1]))
                return
            raise BeaError(failure)

        monkeypatch.setattr(provision, "_find_uv", lambda: "uv")
        monkeypatch.setattr(provision, "_run", fail_after_the_venv)

        with pytest.raises(BeaError):
            provision.provision(root)

        assert not root.exists()
        assert not list(tmp_path.glob("*.partial*"))

    def test_a_failed_rebuild_keeps_the_working_engine_and_its_features(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        """w1/119: an offline rebuild deleted the engine before building its replacement."""
        root = fake_venv(tmp_path / "engine")
        features = root / provision.FEATURES_FILE
        features.write_text(json.dumps({"enabled": ["beanprice"]}))

        def offline(command: list[str], *, failure: str) -> None:
            raise BeaError(failure)

        monkeypatch.setattr(provision, "_find_uv", lambda: "uv")
        monkeypatch.setattr(provision, "_run", offline)

        with pytest.raises(BeaError):
            provision.provision(root)

        assert paths.is_provisioned(root)
        assert json.loads(features.read_text()) == {"enabled": ["beanprice"]}
        assert sorted(path.name for path in tmp_path.iterdir()) == ["engine"]

    def test_an_unusable_existing_environment_is_replaced(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        root = tmp_path / "engine"
        (root / "lib").mkdir(parents=True)
        (root / "leftover").write_text("junk")

        def fake_run(command: list[str], *, failure: str) -> None:
            if command[1] == "venv":
                fake_venv(Path(command[-1]))

        monkeypatch.setattr(provision, "_find_uv", lambda: "uv")
        monkeypatch.setattr(provision, "_run", fake_run)

        provision.provision(root)

        assert paths.is_provisioned(root)
        assert not (root / "leftover").exists()

    def test_a_provisioned_engine_is_reused_rather_than_rebuilt(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        """Reuse is what makes every command after the first one work offline."""
        root = fake_venv(tmp_path / "engine")
        monkeypatch.setenv(paths.DIR_ENV, str(root))
        monkeypatch.setattr(
            provision, "provision", lambda _root: pytest.fail("reprovisioned an engine that was already installed")
        )

        assert provision.ensure_engine() == root / "bin" / "python"

    def test_an_explicit_interpreter_skips_provisioning_entirely(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setenv(paths.PYTHON_ENV, sys.executable)
        monkeypatch.setattr(provision, "provision", lambda _root: pytest.fail("provisioned despite an override"))

        assert provision.ensure_engine() == Path(sys.executable)

    def test_it_installs_the_pinned_versions_and_a_checkouts_own_helper(self) -> None:
        requirements = provision._requirements()
        manifest = paths.manifest()

        assert requirements == manifest["requirements"]
        assert "beancount==" in " ".join(requirements)
        assert all("beancount-io" not in requirement for requirement in requirements)

    def test_a_missing_uv_explains_how_to_get_one(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        monkeypatch.delenv(provision.UV_ENV, raising=False)
        monkeypatch.setenv("PATH", str(tmp_path))

        with pytest.raises(BeaError, match="uv"):
            provision._find_uv()

    def test_a_uv_override_naming_nothing_is_reported_against_its_variable(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        """Left to subprocess this surfaced as a bare errno that never named BEA_UV."""
        monkeypatch.setenv(provision.UV_ENV, str(tmp_path / "absent-uv"))

        with pytest.raises(BeaError) as raised:
            provision._find_uv()

        assert provision.UV_ENV in str(raised.value)
        assert "does not exist" in str(raised.value)
        # The same situation for the sibling override exits 1; the pair agrees.
        assert raised.value.exit_code == 1

    def test_a_uv_override_that_exists_is_used(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        override = tmp_path / "uv"
        override.touch(mode=0o755)
        monkeypatch.setenv(provision.UV_ENV, str(override))

        assert provision._find_uv() == str(override)


class _ZippedLock:
    """A package resource that is not a real file, as in a zipped install."""

    def __init__(self, data: bytes) -> None:
        self.data = data

    def joinpath(self, name: str) -> _ZippedLock:
        return self

    def is_file(self) -> bool:
        return True

    def read_bytes(self) -> bytes:
        return self.data


class TestReleaseLocks:
    """w1/121: an installed artifact's lock must reach uv, or the install must stop."""

    LOCK = "engine-requirements.lock"
    SHIPPED = b"beancount==3.2.3 --hash=sha256:abc\n"

    @pytest.fixture(autouse=True)
    def installed(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
        monkeypatch.setattr(paths, "checkout_source_root", lambda: None)
        root = tmp_path / "engines" / "0.3.1"
        monkeypatch.setenv(paths.DIR_ENV, str(root))
        stale = root.parent / self.LOCK
        stale.parent.mkdir(parents=True)
        stale.write_bytes(b"# a different bea version's lock\n")
        stale.chmod(0o444)
        return root

    def test_a_lock_inside_the_installed_package_is_used_in_place(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        package = tmp_path / "site-packages" / "cli"
        package.mkdir(parents=True)
        (package / self.LOCK).write_bytes(self.SHIPPED)
        monkeypatch.setattr(provision.resources, "files", lambda _name: package)

        assert provision._lockfile() == package / self.LOCK

    def test_a_zipped_lock_is_materialized_beside_a_stale_read_only_copy(
        self, monkeypatch: pytest.MonkeyPatch, installed: Path
    ) -> None:
        monkeypatch.setattr(provision.resources, "files", lambda _name: _ZippedLock(self.SHIPPED))

        lock = provision._lockfile()

        assert lock is not None
        assert lock.read_bytes() == self.SHIPPED
        assert lock.parent == installed.parent

    @pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="needs POSIX permissions")
    def test_a_lock_that_cannot_be_materialized_refuses_the_unhashed_fallback(
        self, monkeypatch: pytest.MonkeyPatch, installed: Path
    ) -> None:
        monkeypatch.setattr(provision.resources, "files", lambda _name: _ZippedLock(self.SHIPPED))
        installed.parent.chmod(0o555)
        try:
            with pytest.raises(BeaError, match="hash-pinned"):
                provision._lockfile()
        finally:
            installed.parent.chmod(0o755)


class TestFrontendIsolation:
    """ADR014's central promise, checked where it can actually fail: a fresh process."""

    def probe(self, *argv: str) -> dict[str, object]:
        """Run `bea` in a subprocess and report what the frontend process loaded."""
        script = (
            "import json, sys\n"
            "from typer.testing import CliRunner\n"
            "from cli.main import app\n"
            f"result = CliRunner().invoke(app, {list(argv)!r})\n"
            "engine = [m for m in ('beancount', 'beanquery', 'fava', 'bea_engine', 'beangulp', 'beanprice') "
            "if m in sys.modules]\n"
            "print(json.dumps({'exit_code': result.exit_code, 'loaded': engine, 'output': result.output}))\n"
        )
        completed = subprocess.run(
            [sys.executable, "-c", script],
            capture_output=True,
            text=True,
            check=True,
            cwd=CLI_ROOT,
            env={**os.environ, "PYTHONPATH": str(SOURCE_ROOT)},
        )
        return json.loads(completed.stdout)  # type: ignore[no-any-return]

    def assert_isolated(self, answered: dict[str, object], *, exit_code: int | None = None) -> None:
        if exit_code is not None:
            assert answered["exit_code"] == exit_code, answered["output"]
        assert answered["loaded"] == [], f"frontend loaded {answered['loaded']}: {answered['output']}"

    def test_a_successful_check_never_loads_beancount_in_the_frontend(self, ledger: Path) -> None:
        answered = self.probe("--file", str(ledger), "--json", "check")

        self.assert_isolated(answered, exit_code=0)
        assert json.loads(str(answered["output"]))["data"] == {"valid": True, "errors": []}

    def test_a_failing_check_never_loads_beancount_in_the_frontend(self, broken_ledger: Path) -> None:
        """The error path reports the loader's errors without holding a loader."""
        answered = self.probe("--file", str(broken_ledger), "check")

        self.assert_isolated(answered, exit_code=1)

    def test_format_never_loads_engine_code_in_the_frontend(self, ledger: Path) -> None:
        answered = self.probe("--file", str(ledger), "format", "--check")
        assert answered["exit_code"] in (0, 1), answered["output"]
        self.assert_isolated(answered)

    def test_query_never_loads_engine_code_in_the_frontend(self, ledger: Path) -> None:
        answered = self.probe("--file", str(ledger), "--json", "query", "SELECT account")
        self.assert_isolated(answered, exit_code=0)

    def test_list_never_loads_engine_code_in_the_frontend(self, ledger: Path) -> None:
        self.assert_isolated(self.probe("--file", str(ledger), "--json", "list", "transaction"), exit_code=0)

    def test_report_never_loads_engine_code_in_the_frontend(self, ledger: Path) -> None:
        self.assert_isolated(self.probe("--file", str(ledger), "--json", "balance"), exit_code=0)

    def test_init_never_loads_engine_code_in_the_frontend(self, tmp_path: Path) -> None:
        target = tmp_path / "new-ledger"
        self.assert_isolated(self.probe("init", str(target), "--currency", "USD"), exit_code=0)

    def test_import_never_loads_engine_code_in_the_frontend(self, ledger: Path, tmp_path: Path) -> None:
        csv = tmp_path / "bank.csv"
        csv.write_text("Date,Amount,Description,Currency\n2024-01-02,-4.00,Coffee,USD\n")
        answered = self.probe(
            "--file",
            str(ledger),
            "import",
            str(csv),
            "--csv",
            "date=Date,amount=Amount,narration=Description,currency=Currency",
            "--account",
            "Assets:Cash",
        )
        # Preview may exit 0 or report duplicates; isolation is the gate here.
        assert answered["exit_code"] in (0, 1), answered["output"]
        self.assert_isolated(answered)

    def test_add_never_loads_engine_code_in_the_frontend(self, ledger: Path) -> None:
        answered = self.probe(
            "--file",
            str(ledger),
            "add",
            "transaction",
            "Coffee",
            "--date",
            "2024-03-01",
            "-p",
            "Expenses:Food 4.00 USD",
            "-p",
            "Assets:Cash",
        )
        self.assert_isolated(answered, exit_code=0)

    def test_ingest_and_price_never_load_optional_packages_in_the_frontend(self) -> None:
        self.assert_isolated(self.probe("ingest", "--help"), exit_code=0)
        self.assert_isolated(self.probe("price", "--help"), exit_code=0)

    def test_the_engine_client_modules_import_no_accounting_code(self) -> None:
        probe = (
            "import sys, cli.engine.launch, cli.engine.paths, cli.engine.provision, cli.commands.check;"
            "mods=('beancount','beanquery','fava','bea_engine','beangulp','beanprice');"
            "print(','.join(m for m in mods if m in sys.modules))"
        )
        completed = subprocess.run(
            [sys.executable, "-c", probe],
            capture_output=True,
            text=True,
            check=True,
            env={**os.environ, "PYTHONPATH": str(SOURCE_ROOT)},
        )

        assert completed.stdout.strip() == "", f"the engine client imported: {completed.stdout.strip()}"


class TestFrontendPackaging:
    """t023: the published frontend graph must not declare or ship the engine stack."""

    def test_frontend_runtime_deps_exclude_engine_packages(self) -> None:
        project = tomllib.loads((CLI_ROOT / "pyproject.toml").read_text())
        required = " ".join(project["project"]["dependencies"])

        for name in ("beancount", "beanquery", "ply", "pyexcel", "python-dateutil", "beangulp", "beanprice"):
            assert name not in required, f"{name} must stay off the customer frontend graph"

    def test_no_install_of_bea_brings_an_ai_sdk(self) -> None:
        """bea never calls a model (.pm/DO_NOT_DO.md): not by default, through an extra, or in its engine."""
        project = tomllib.loads((CLI_ROOT / "pyproject.toml").read_text())["project"]
        manifest = json.loads((SOURCE_ROOT / "cli/engine/manifest.json").read_text())
        groups = {
            "dependencies": project["dependencies"],
            **project.get("optional-dependencies", {}),
            "engine": manifest["requirements"],
            **{f"engine {name}": feature["requirements"] for name, feature in manifest["optional"].items()},
        }

        found = {
            group: [requirement for requirement in requirements if AI_SDK.match(requirement.replace("_", "-").lower())]
            for group, requirements in groups.items()
        }

        assert {group: names for group, names in found.items() if names} == {}

    def test_frontend_wheel_packages_only_cli(self) -> None:
        project = tomllib.loads((CLI_ROOT / "pyproject.toml").read_text())
        packaged = project["tool"]["hatch"]["build"]["targets"]["wheel"]["packages"]

        assert packaged == ["src/cli"]
        assert "src/bea_engine" not in packaged
        assert "src/fava" not in packaged

    def test_sdist_carries_notice_and_engine_source_link(self) -> None:
        project = tomllib.loads((CLI_ROOT / "pyproject.toml").read_text())
        sdist = project["tool"]["hatch"]["build"]["targets"]["sdist"]
        only = sdist["only-include"]

        assert "NOTICE.fava" in only
        assert "LICENSE.engine" in only
        assert "src" in only


@pytest.mark.parametrize("platform", ["linux", "darwin", "win32"])
def test_managed_engine_layout_and_native_executable(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, platform: str
) -> None:
    monkeypatch.setattr(sys, "platform", platform)
    root = tmp_path / "engine"
    python = paths.venv_python(root)
    python.parent.mkdir(parents=True)
    python.touch()
    site = root / ("Lib/site-packages" if platform == "win32" else "lib/python3.12/site-packages")
    (site / "beanquery").mkdir(parents=True)
    (site / "beancount").mkdir()
    command = python.parent / ("bean-check.exe" if platform == "win32" else "bean-check")
    command.touch()
    # An installed tool is executable; one that is not cannot run (w5/863).
    command.chmod(0o755)
    monkeypatch.setenv("BEA_ENGINE_DIR", str(root))
    monkeypatch.delenv("BEA_ENGINE_PYTHON", raising=False)
    assert paths.is_provisioned(root)
    assert launch.native_command("bean-check") == command


class TestMissingNativeExecutable:
    """Which installation the remedy blames has to be the one that was consulted."""

    def test_an_override_without_the_tool_points_at_its_own_variable(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        """The managed engine is a different, working installation — never advise deleting it."""
        override = tmp_path / "elsewhere" / "bin" / "python3"
        override.parent.mkdir(parents=True)
        override.touch()
        monkeypatch.setenv(paths.PYTHON_ENV, str(override))

        with pytest.raises(BeaError) as raised:
            launch.native_command("bean-check")

        message = str(raised.value)
        assert paths.PYTHON_ENV in message
        assert str(override) in message
        # Deleting the managed engine fixes nothing here and destroys a healthy
        # install: the override would still point where it did.
        assert "Remove" not in message
        assert str(paths.engine_root()) not in message

    def test_a_managed_engine_without_the_tool_still_advises_reprovisioning(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        """The original advice is right when the managed engine really is the broken one."""
        root = tmp_path / "engine"
        python = paths.venv_python(root)
        python.parent.mkdir(parents=True)
        python.touch()
        for package in ("beancount", "beanquery"):
            (root / "lib" / "python3.12" / "site-packages" / package).mkdir(parents=True)
        monkeypatch.setenv("BEA_ENGINE_DIR", str(root))
        monkeypatch.delenv(paths.PYTHON_ENV, raising=False)
        # An installed copy, not a checkout: otherwise the developer's own
        # bean-check answers and nothing fails.
        monkeypatch.setattr(paths, "checkout_source_root", lambda: None)

        with pytest.raises(BeaError) as raised:
            launch.native_command("bean-check")

        message = str(raised.value)
        assert "Remove" in message
        assert str(root) in message
        assert paths.PYTHON_ENV not in message


class TestCheckNative:
    def _completed(self, code: int, out: str, err: str) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(["treeify"], code, out, err)

    def test_success_passes_through_silently(self) -> None:
        assert launch.check_native(self._completed(0, "tree\n", "warning\n"), "treeify") is None

    def test_traceback_becomes_a_one_line_error(self) -> None:
        err = 'Traceback (most recent call last):\n  File "x", line 1\nFileNotFoundError: [Errno 2] No such file\n'
        with pytest.raises(BeaError) as caught:
            launch.check_native(self._completed(1, "", err), "treeify")
        message = str(caught.value)
        assert "treeify failed (exit 1)" in message
        assert "FileNotFoundError" in message
        assert "Traceback" not in message
        assert all("Traceback" not in detail for detail in caught.value.details)
        assert caught.value.traceback is not None and "Traceback" in caught.value.traceback

    def test_plain_stderr_keeps_a_tail_in_details(self) -> None:
        with pytest.raises(BeaError) as caught:
            launch.check_native(self._completed(2, "", "first problem\nsecond problem\n"), "bean-x")
        assert str(caught.value) == "bean-x failed (exit 2): second problem"
        assert caught.value.details == ["first problem"]
        assert caught.value.traceback is None

    def test_empty_stderr_names_the_exit(self) -> None:
        with pytest.raises(BeaError) as caught:
            launch.check_native(self._completed(3, "", ""), "bean-x")
        assert str(caught.value) == "bean-x failed (exit 3): No diagnostic was returned."


def _bea_native(tmp_path: Path, *args: str, stdin: str | None = None) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(SOURCE_ROOT),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        input=stdin,
        capture_output=True,
        text=True,
        timeout=60,
    )


class TestNativeMisuse:
    def test_treeify_missing_path_has_no_traceback(self, tmp_path: Path) -> None:
        result = _bea_native(tmp_path, "treeify", "/no/such/file.txt")
        assert result.returncode != 0
        assert "Traceback" not in result.stderr
        assert "/no/such/file.txt" in result.stderr

    def test_treeify_missing_path_debug_shows_traceback(self, tmp_path: Path) -> None:
        result = _bea_native(tmp_path, "--debug", "treeify", "/no/such/file.txt")
        assert result.returncode != 0
        assert "Traceback" in result.stderr

    def test_treeify_stdin_still_works(self, tmp_path: Path) -> None:
        result = _bea_native(tmp_path, "treeify", stdin="Assets:Cash 1\n")
        assert result.returncode == 0, result.stderr
        assert "Assets" in result.stdout

    def test_example_inverted_dates_is_usage_error(self, tmp_path: Path) -> None:
        target = tmp_path / "ex.bean"
        result = _bea_native(
            tmp_path,
            "example",
            "--date-begin",
            "2020-12-01",
            "--date-end",
            "2020-01-01",
            "-o",
            str(target),
        )
        assert result.returncode == 2, result.stderr
        assert "begin must be on or before end" in result.stderr
        assert "Traceback" not in result.stderr
        assert not target.exists()

    @pytest.mark.parametrize(
        ("args", "reason"),
        [
            (["--date-end", "2001-06-01"], "begin must be on or before end"),
            (["--date-begin", "2999-12-01"], "begin must be on or before end"),
            (["--date-begin", "2024-01-01", "--date-end", "2024-01-01"], "needs at least 31"),
            (["--date-begin", "2020-01-01", "--date-end", "2020-01-16"], "needs at least 31"),
        ],
        ids=["end-only", "begin-only", "same-day", "short-span"],
    )
    def test_example_unusable_ranges_are_usage_errors(self, tmp_path: Path, args: list[str], reason: str) -> None:
        """A missing side takes upstream's default before comparing (w1/086)."""
        result = _bea_native(tmp_path, "example", *args)
        assert result.returncode == 2, result.stderr
        assert reason in result.stderr
        assert "Traceback" not in result.stderr
        assert result.stdout == ""

    def test_example_valid_range_still_works(self, tmp_path: Path) -> None:
        target = tmp_path / "ex.bean"
        # Seeded: an unseeded bean-example history sometimes trips its own
        # "Cash balance is negative" check (CI run 44928948112), which is not
        # what this pins.
        result = _bea_native(
            tmp_path,
            "example",
            "--seed",
            "1",
            "--date-begin",
            "2020-01-01",
            "--date-end",
            "2020-02-01",
            "-o",
            str(target),
        )
        assert result.returncode == 0, result.stderr
        assert target.exists()

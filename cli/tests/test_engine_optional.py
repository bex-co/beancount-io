"""Optional engine features: Beangulp / Beanprice stay out of base and frontend.

Provisioning is stubbed (no network) the same way as TestProvision: we assert
bea's own enablement logic, not that PyPI resolves. A separate check proves the
base requirement list and frontend metadata never name the optional packages.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tomllib
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.engine import launch, paths, provision
from cli.errors import UsageError
from cli.main import app

CLI_ROOT = Path(__file__).parent.parent
SOURCE_ROOT = CLI_ROOT / "src"


def fake_venv(root: Path) -> Path:
    (root / "bin").mkdir(parents=True, exist_ok=True)
    (root / "bin" / "python").write_text("")
    for package in ("beancount", "beanquery"):
        (root / "lib" / "python3.12" / "site-packages" / package).mkdir(parents=True, exist_ok=True)
    return root


class TestOptionalManifest:
    def test_base_requirements_exclude_optional_packages(self) -> None:
        manifest = paths.manifest()
        joined = " ".join(str(item) for item in manifest["requirements"])
        assert "beangulp" not in joined
        assert "beanprice" not in joined
        optional = provision.optional_features()
        assert set(optional) == {"beangulp", "beanprice"}
        assert optional["beangulp"]["license"] == "GPL-2.0-only"
        assert optional["beanprice"]["license"] == "GPL-2.0-only"

    def test_engine_extras_are_declared_and_frontend_does_not_depend_on_them(self) -> None:
        frontend = tomllib.loads((CLI_ROOT / "pyproject.toml").read_text())
        extras = paths.manifest()["optional"]
        assert "beangulp==0.2.0" in extras["beangulp"]["requirements"]
        assert "beanprice==2.1.0" in extras["beanprice"]["requirements"]
        frontend_deps = " ".join(frontend["project"]["dependencies"])
        assert "beangulp" not in frontend_deps
        assert "beanprice" not in frontend_deps
        for extra_deps in (frontend.get("project", {}).get("optional-dependencies") or {}).values():
            joined = " ".join(extra_deps)
            assert "beangulp" not in joined
            assert "beanprice" not in joined

    def test_release_packaging_ships_optional_locks(self) -> None:
        frontend = tomllib.loads((CLI_ROOT / "pyproject.toml").read_text())
        sdist = frontend["tool"]["hatch"]["build"]["targets"]["sdist"]["only-include"]
        assert "engine-optional-beangulp.lock" in sdist
        assert "engine-optional-beanprice.lock" in sdist
        # Actual wheel lock contents are checked in TestDistribution.


class TestEnableFeature:
    def test_enable_installs_into_the_managed_engine_and_records_the_feature(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        root = fake_venv(tmp_path / "engine")
        monkeypatch.setenv(paths.DIR_ENV, str(root))
        monkeypatch.delenv(paths.PYTHON_ENV, raising=False)
        steps: list[list[str]] = []

        def fake_run(command: list[str], *, failure: str) -> None:
            steps.append(command)

        monkeypatch.setattr(provision, "_find_uv", lambda: "uv")
        monkeypatch.setattr(provision, "_run", fake_run)
        monkeypatch.setattr(provision, "_feature_present", lambda _root, _name: True)
        # The fake venv stands in for a working engine; the base probe (w5/785)
        # would find its empty interpreter cannot import the helper.
        monkeypatch.setattr(launch, "engine_load_failure", lambda _python: None)

        changed, enabled = provision.enable_feature("beangulp")

        assert changed is True
        assert enabled == {"beangulp"}
        assert (root / provision.FEATURES_FILE).is_file()
        assert json.loads((root / provision.FEATURES_FILE).read_text())["enabled"] == ["beangulp"]
        assert steps and steps[0][1:3] == ["pip", "install"]
        assert str(root / "bin" / "python") in steps[0]
        assert any("beangulp==" in part for part in steps[0]) or any(
            part.endswith("engine-optional-beangulp.lock") for part in steps[0]
        )

    def test_enable_is_idempotent_when_already_present(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        root = fake_venv(tmp_path / "engine")
        monkeypatch.setenv(paths.DIR_ENV, str(root))
        monkeypatch.delenv(paths.PYTHON_ENV, raising=False)
        steps: list[list[str]] = []

        def fake_run(command: list[str], *, failure: str) -> None:
            steps.append(command)

        monkeypatch.setattr(provision, "_find_uv", lambda: "uv")
        monkeypatch.setattr(provision, "_run", fake_run)
        monkeypatch.setattr(provision, "_feature_present", lambda _root, _name: True)
        # The fake venv stands in for a working engine; the base probe (w5/785)
        # would find its empty interpreter cannot import the helper.
        monkeypatch.setattr(launch, "engine_load_failure", lambda _python: None)

        first_changed, first = provision.enable_feature("beanprice")
        steps.clear()
        second_changed, second = provision.enable_feature("beanprice")

        assert first_changed is True
        assert second_changed is False
        assert first == second == {"beanprice"}
        assert steps == []  # no second install when already present

        monkeypatch.setenv(paths.PYTHON_ENV, sys.executable)
        monkeypatch.setenv(paths.DIR_ENV, str(tmp_path / "engine"))

        with pytest.raises(UsageError, match=paths.PYTHON_ENV):
            provision.enable_feature("beanprice")

    def test_enable_rejects_unknown_features(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        monkeypatch.setenv(paths.DIR_ENV, str(fake_venv(tmp_path / "engine")))
        monkeypatch.delenv(paths.PYTHON_ENV, raising=False)

        with pytest.raises(UsageError, match="Unknown engine feature"):
            provision.enable_feature("not-a-feature")

    def test_a_rebuild_reapplies_enabled_features_before_publishing(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        root = fake_venv(tmp_path / "engine")
        (root / provision.FEATURES_FILE).write_text(json.dumps({"enabled": ["beanprice"]}))
        reapplied: list[tuple[Path, str]] = []

        def fake_run(command: list[str], *, failure: str) -> None:
            if command[1] == "venv":
                fake_venv(Path(command[-1]))

        def fake_install(target: Path, name: str) -> None:
            reapplied.append((target, name))

        monkeypatch.setattr(provision, "_find_uv", lambda: "uv")
        monkeypatch.setattr(provision, "_run", fake_run)
        monkeypatch.setattr(provision, "_install_feature", fake_install)

        provision.provision(root)

        # Installed into the replacement, not into the engine being replaced.
        assert [(target.name.split(".partial.")[0], name) for target, name in reapplied] == [("engine", "beanprice")]
        assert reapplied[0][0] != root
        assert provision.enabled_features(root) == {"beanprice"}

    def test_base_provision_requirements_never_include_optional_packages(self) -> None:
        requirements = provision._requirements()
        joined = " ".join(requirements)
        assert "beangulp" not in joined
        assert "beanprice" not in joined


class TestEngineCommand:
    def test_status_and_enable_via_cli(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        root = fake_venv(tmp_path / "engine")
        monkeypatch.setenv(paths.DIR_ENV, str(root))
        monkeypatch.delenv(paths.PYTHON_ENV, raising=False)
        monkeypatch.setattr(provision, "_find_uv", lambda: "uv")
        monkeypatch.setattr(provision, "_run", lambda *_args, **_kwargs: None)
        monkeypatch.setattr(provision, "_feature_present", lambda _root, _name: True)
        # The fake venv stands in for a working engine; the base probe (w5/785)
        # would find its empty interpreter cannot import the helper.
        monkeypatch.setattr(launch, "engine_load_failure", lambda _python: None)

        runner = CliRunner()
        status = runner.invoke(app, ["--json", "engine", "status"])
        assert status.exit_code == 0, status.output
        payload = json.loads(status.output)["data"]
        assert payload["provisioned"] is True
        assert payload["features"]["beangulp"]["enabled"] is False

        enable = runner.invoke(app, ["--json", "engine", "enable", "beangulp"])
        assert enable.exit_code == 0, enable.output
        enabled = json.loads(enable.output)["data"]
        assert enabled["feature"] == "beangulp"
        assert "beangulp" in enabled["enabled"]


class TestEngineStatusReportsTheServingTier:
    """`bea engine status` names the tier `launch.resolve_engine` picks, in text and in JSON."""

    @staticmethod
    def status(*global_options: str) -> str:
        result = CliRunner().invoke(app, [*global_options, "engine", "status"])
        assert result.exit_code == 0, result.output
        return result.output

    def serving(self) -> object:
        return json.loads(self.status("--json"))["data"]["serving"]

    def test_an_explicit_interpreter(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        monkeypatch.setenv(paths.PYTHON_ENV, sys.executable)
        monkeypatch.setenv(paths.DIR_ENV, str(fake_venv(tmp_path / "engine")))
        monkeypatch.setattr(provision, "_packages_importable", lambda _python, _packages: False)

        assert f"Serving from: {paths.PYTHON_ENV} override ({sys.executable})" in self.status()
        assert self.serving() == {"tier": "override", "location": sys.executable}

    def test_a_provisioned_managed_engine(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        root = fake_venv(tmp_path / "engine")
        monkeypatch.setenv(paths.DIR_ENV, str(root))
        monkeypatch.delenv(paths.PYTHON_ENV, raising=False)
        monkeypatch.setattr(provision, "_feature_present", lambda _root, _name: False)
        # The fake venv stands in for a working engine; the load probe (w5/320)
        # would find it cannot import the helper.
        monkeypatch.setattr(launch, "engine_load_failure", lambda _python: None)

        text = self.status()
        assert "Provisioned: yes" in text
        assert f"Serving from: managed engine ({root})" in text
        assert self.serving() == {"tier": "managed", "location": str(root)}

    def test_a_damaged_managed_engine_is_reported_as_incomplete(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        root = fake_venv(tmp_path / "engine")
        (root / "lib" / "python3.12" / "site-packages" / "beancount").rmdir()
        (root / provision.ENGINE_MARKER).write_text("bea engine 0.0.0\n")
        monkeypatch.setenv(paths.DIR_ENV, str(root))
        monkeypatch.delenv(paths.PYTHON_ENV, raising=False)
        monkeypatch.setattr(paths, "_IMPORT_ROOT", tmp_path / "site-packages")
        monkeypatch.setattr(provision, "provision", lambda _root: pytest.fail("status must not provision"))

        text = self.status()
        assert "Provisioned: no (the engine there is incomplete; the next local command rebuilds it)" in text
        assert self.serving() == {"tier": "first-use", "location": str(root)}

    def test_a_checkout_without_a_managed_engine(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        monkeypatch.setenv(paths.DIR_ENV, str(tmp_path / "absent"))
        monkeypatch.delenv(paths.PYTHON_ENV, raising=False)
        monkeypatch.setattr(provision, "_packages_importable", lambda _python, _packages: False)

        text = self.status()
        assert "Provisioned: no" in text
        assert f"Serving from: checkout ({SOURCE_ROOT})" in text
        assert self.serving() == {"tier": "checkout", "location": str(SOURCE_ROOT)}

    def test_nothing_installed_provisions_on_first_use(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        root = tmp_path / "absent"
        monkeypatch.setenv(paths.DIR_ENV, str(root))
        monkeypatch.delenv(paths.PYTHON_ENV, raising=False)
        monkeypatch.setattr(paths, "_IMPORT_ROOT", tmp_path / "site-packages")
        monkeypatch.setattr(provision, "provision", lambda _root: pytest.fail("status must not provision"))

        text = self.status()
        assert "Provisioned: no" in text
        assert f"Serving from: not provisioned; provisions on first use ({root})" in text
        assert self.serving() == {"tier": "first-use", "location": str(root)}
        assert not root.exists()


class TestFrontendNeverImportsOptional:
    def test_engine_status_does_not_load_optional_packages_in_the_frontend(self) -> None:
        script = (
            "import json, sys\n"
            "from typer.testing import CliRunner\n"
            "from cli.main import app\n"
            "result = CliRunner().invoke(app, ['--json', 'engine', 'status'])\n"
            "forbidden = [m for m in ('beancount', 'beanquery', 'fava', 'bea_engine', 'beangulp', 'beanprice') "
            "if m in sys.modules]\n"
            "print(json.dumps({'exit_code': result.exit_code, 'loaded': forbidden, 'output': result.output}))\n"
        )
        completed = subprocess.run(
            [sys.executable, "-c", script],
            capture_output=True,
            text=True,
            check=True,
            cwd=CLI_ROOT,
            env={**os.environ, "PYTHONPATH": str(SOURCE_ROOT)},
        )
        answered = json.loads(completed.stdout)
        assert answered["exit_code"] == 0, answered["output"]
        assert answered["loaded"] == [], answered

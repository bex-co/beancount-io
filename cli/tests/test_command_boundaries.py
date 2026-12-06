"""The local/cloud boundary: hosted plumbing is only reachable from `bea cloud`.

`--help` promises that everything outside the cloud panel works on local .bean
files. That promise is only as good as the import graph, so this walks the AST
of every frontend module outside `commands/cloud/` — a lazy in-function import
or a helper module crosses the boundary just as much as a top-level import in a
command. The rule is capability-level, not package-level:
loading an existing credential is the sanctioned shape for a local verb that
authenticates an outbound call (`bea ask` today), while the API gateway
client, the interactive login ceremony, and server settings belong to `cloud`
alone. Startup *cost* (nothing heavy at module import time) is covered
separately by the contract suite's subprocess probe.
"""

from __future__ import annotations

import ast
import functools
from pathlib import Path

SRC = Path(__file__).parent.parent / "src"
FRONTEND = SRC / "cli"

# Import prefixes only `bea cloud` command modules may touch.
# `cli.auth.credentials` is deliberately absent: any command may read a stored
# credential to authenticate a call, but only cloud commands may create one
# (device_flow) or speak to the API gateway (cli.api). `cli.settings` is the
# direct server-settings door; the lazy accessor `cli.config.settings()` cannot
# be guarded at import level and is policed by review instead.
CLOUD_ONLY = ("cli.api", "cli.auth.device_flow", "cli.settings")

# Paths under src/cli/ that may import CLOUD_ONLY: the cloud commands and the
# plumbing's own modules.
CLOUD_SIDE = ("commands/cloud/", "api/", "auth/device_flow.py", "settings.py")

# Other modules allowed one CLOUD_ONLY import each. It may only shrink.
# config.py holds that lazy accessor, which imports Settings inside the function
# so `bea --help` never pays for pydantic-settings.
ALLOWED = {("config.py", "cli.settings.Settings")}


def frontend_modules_outside_cloud() -> list[Path]:
    modules = [p for p in FRONTEND.rglob("*.py") if not p.relative_to(FRONTEND).as_posix().startswith(CLOUD_SIDE)]
    assert modules, f"no frontend modules found under {FRONTEND}"
    return modules


def imported_names(source: str, package: str = "") -> set[str]:
    """Every `module.name` SOURCE imports, resolving relative imports against PACKAGE."""
    names: set[str] = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            names.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            module = node.module
            if node.level:
                parts = package.split(".")[: len(package.split(".")) - node.level + 1] if package else []
                module = ".".join([*parts, node.module] if node.module else parts) or None
            if module:
                names.update(f"{module}.{alias.name}" for alias in node.names)
    return names


@functools.cache
def module_imports(module: Path) -> frozenset[str]:
    package = ".".join(module.relative_to(SRC).with_suffix("").parts[:-1])
    return frozenset(imported_names(module.read_text(), package))


def cloud_crossings() -> set[tuple[str, str]]:
    return {
        (module.relative_to(FRONTEND).as_posix(), name)
        for module in frontend_modules_outside_cloud()
        for name in module_imports(module)
        if name.startswith(CLOUD_ONLY)
    }


def test_only_bea_cloud_reaches_cloud_only_plumbing() -> None:
    violations = sorted(cloud_crossings() - ALLOWED)
    assert not violations, (
        "outside src/cli/commands/cloud/, frontend modules must not import the API gateway client (cli.api), "
        "the login ceremony (cli.auth.device_flow) or server settings (cli.settings). A local verb that "
        "authenticates an outbound call reads the stored credential through cli.auth.credentials; anything "
        "else hosted belongs under `bea cloud`, and a local verb that gains a remote capability grows an "
        "option instead of moving there:\n" + "\n".join(f"src/cli/{path} imports {name}" for path, name in violations)
    )


def test_the_allowlist_holds_only_real_crossings() -> None:
    stale = ALLOWED - cloud_crossings()
    assert not stale, f"remove these ALLOWED entries; the imports are gone: {sorted(stale)}"


def test_the_rule_separates_credential_loading_from_the_login_ceremony() -> None:
    """The distinction the whole boundary rests on, pinned explicitly."""
    assert not "cli.auth.credentials.require_credentials".startswith(CLOUD_ONLY)
    assert "cli.auth.device_flow.run_device_flow".startswith(CLOUD_ONLY)
    assert "cli.api.client.make_client".startswith(CLOUD_ONLY)


def test_the_checker_sees_lazy_function_level_imports() -> None:
    names = imported_names("def f():\n    from cli.api.client import make_client\n")
    assert "cli.api.client.make_client" in names


def test_the_checker_resolves_relative_imports() -> None:
    assert imported_names("from ..api import client\n", "cli.commands") == {"cli.api.client"}
    assert imported_names("from . import settings\n", "cli") == {"cli.settings"}
    assert imported_names("from .client import make_client\n", "cli.api") == {"cli.api.client.make_client"}


def test_the_scan_covers_helpers_but_not_the_cloud_side() -> None:
    scanned = {p.relative_to(FRONTEND).as_posix() for p in frontend_modules_outside_cloud()}
    assert {"main.py", "output.py", "auth/credentials.py", "commands/ask.py"} <= scanned
    assert not {"commands/cloud/app.py", "api/client.py", "auth/device_flow.py", "settings.py"} & scanned

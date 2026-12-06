"""The frontend must not import the accounting engine.

``bea`` (``src/cli``) runs in the customer's frontend installation, which holds
no Beancount: ``beancount``, ``beanquery``, ``beangulp`` and ``beanprice`` live
only in the managed engine environment, and ``bea_engine`` and the vendored
``fava`` run only in its child processes (ADR014). An import of any of them
works in a development checkout, where everything is installed, and breaks for
every customer. ``TestFrontendIsolation`` (test_engine_launch.py) probes what a
few commands load at run time; this scans every frontend module, so a lazy
import on a rarely run path fails too. The reverse direction is
``test_engine_never_imports_frontend.py``.
"""

from __future__ import annotations

import ast
from pathlib import Path

FRONTEND = Path(__file__).resolve().parents[1] / "src" / "cli"
ENGINE_ONLY = ("beancount", "beanquery", "beangulp", "beanprice", "fava", "bea_engine")
DYNAMIC_IMPORTS = ("import_module", "__import__")


def _is_engine(name: str) -> bool:
    return any(name == package or name.startswith(f"{package}.") for package in ENGINE_ONLY)


def _engine_imports(path: Path) -> list[str]:
    found: list[str] = []
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"), filename=str(path))):
        names: list[str] = []
        if isinstance(node, ast.Import):
            names = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            names = [node.module]
        elif (
            isinstance(node, ast.Call)
            and getattr(node.func, "attr", getattr(node.func, "id", None)) in DYNAMIC_IMPORTS
            and node.args
            and isinstance(node.args[0], ast.Constant)
            and isinstance(node.args[0].value, str)
        ):
            names = [node.args[0].value]
        found += [f"line {node.lineno}: {name}" for name in names if _is_engine(name)]
    return found


def test_no_frontend_module_imports_the_engine() -> None:
    offenders = {
        str(path.relative_to(FRONTEND.parent)): hits
        for path in sorted(FRONTEND.rglob("*.py"))
        if (hits := _engine_imports(path))
    }
    assert offenders == {}, (
        "the bea frontend (src/cli) must not import beancount, beanquery, beangulp, beanprice, fava or "
        "bea_engine, even inside a function: customers' frontend installs do not have them. Put the "
        "Beancount-dependent part in src/bea_engine as a command answering one JSON envelope (contract: "
        "src/bea_engine/README.md), call it with cli.engine.launch.helper_json, and render the result "
        f"through cli.output: {offenders}"
    )


def test_the_scan_sees_lazy_and_dynamic_engine_imports(tmp_path: Path) -> None:
    """A scanner that matched nothing would pass the test above for the wrong reason."""
    module = tmp_path / "bad.py"
    module.write_text(
        "import importlib\n"
        "def f():\n"
        "    from beancount.core import data\n"
        "    import fava.core\n"
        "    importlib.import_module('beanquery')\n"
        "    __import__('bea_engine.ledger')\n"
        "    import beancount_like, favicon\n"
        "    importlib.import_module('json')\n"
    )
    assert sorted(_engine_imports(module)) == [
        "line 3: beancount.core",
        "line 4: fava.core",
        "line 5: beanquery",
        "line 6: bea_engine.ledger",
    ]

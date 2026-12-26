"""Where the managed engine environment lives, and how to find things inside it.

Layout questions only: no subprocesses, no installing, and nothing that imports
Beancount. `provision` creates what these paths name and `launch` runs it.

Three overrides, each resolved on every call rather than at import, because the
environment is what tests and CI jobs set:

- `$BEA_ENGINE_PYTHON` names an interpreter directly and skips provisioning
  entirely. This is how the test suite points at an environment it prepared.
- `$BEA_ENGINE_DIR` relocates the managed environment.
- `$XDG_DATA_HOME` moves the default root, the same way the rest of `bea`
  honors the XDG variables (see `cli.config`).
"""

from __future__ import annotations

import json
import os
import sys
from functools import cache
from pathlib import Path
from typing import Any

from cli.config import data_dir
from cli.errors import BeaError, UsageError
from cli.paths import expand_path

PYTHON_ENV = "BEA_ENGINE_PYTHON"
DIR_ENV = "BEA_ENGINE_DIR"

#: Hosted credentials and the state of one, which no engine program or installer inherits.
#: `launch._helper_env` alone relays a price credential, and only to the helper.
_CLOUD_VARIABLES = frozenset(
    {"BEA_TOKEN", "BEA_MANAGED_PRICE_TOKEN", "BEA_MANAGED_PRICE_AUTH_ERROR", "BEA_MANAGED_PRICE_OTHER_SERVER"}
)

MANIFEST = Path(__file__).parent / "manifest.json"

# The checkout this frontend was imported from, if it is one: `src/cli/engine`
# -> `src`. In an installed wheel this points at `site-packages`, where no
# `bea_engine` will be found, which is exactly how the checkout path below
# switches itself off.
_IMPORT_ROOT = Path(__file__).resolve().parents[2]


@cache
def manifest() -> dict[str, Any]:
    """The pinned engine combination, shipped inside the frontend package.

    Cached: it is a small read-only file that provisioning, version reporting
    and path resolution all consult.
    """
    return json.loads(MANIFEST.read_text())  # type: ignore[no-any-return]


def engine_version() -> str:
    return str(manifest()["engine_version"])


def engine_root() -> Path:
    """The managed environment's directory, versioned by the engine it holds.

    The version in the path is what makes an upgrade safe: a new engine
    provisions a sibling directory instead of mutating the one a running
    command is using.
    """
    override = os.environ.get(DIR_ENV)
    if override:
        root = expand_path(Path(override), f"${DIR_ENV}")
        # Checked like BEA_CONFIG_DIR: a relative value would provision a
        # whole engine into every working directory, and a file can never
        # hold one, though status said the next command would rebuild it (w5/412).
        if not root.is_absolute():
            raise UsageError(
                f"{DIR_ENV} must be an absolute path, got {override!r}. "
                "A relative one would install a separate engine in every working directory."
            )
        if os.path.lexists(root) and not root.is_dir():
            raise UsageError(
                f"{DIR_ENV} points at '{root}', which is not a directory, so no engine can live there. "
                f"Correct or unset {DIR_ENV}."
            )
        return root
    return data_dir() / "engine" / engine_version()


def python_override() -> Path | None:
    """An interpreter named outright, bypassing provisioning.

    Validated here rather than at the point of use: a typo in this variable
    would otherwise surface as whatever `subprocess` says about a missing
    executable, several layers from the thing that is actually wrong.
    """
    value = os.environ.get(PYTHON_ENV)
    if not value:
        return None
    python = expand_path(Path(value), f"${PYTHON_ENV}")
    if not python.exists():
        raise BeaError(f"{PYTHON_ENV} points at '{python}', which does not exist.")
    # A directory or a file without the execute bit surfaced as a bare
    # `[Errno 13] Permission denied` that named no variable (w5/309).
    if not python.is_file() or not os.access(python, os.X_OK):
        raise BeaError(
            f"{PYTHON_ENV} points at '{python}', which is not an executable file. Correct or unset {PYTHON_ENV}."
        )
    return python


def venv_python(root: Path) -> Path:
    return bin_dir(root) / ("python.exe" if sys.platform == "win32" else "python")


def bin_dir(root: Path) -> Path:
    return root / ("Scripts" if sys.platform == "win32" else "bin")


def bin_dir_for(python: Path) -> Path:
    """Where an interpreter's sibling executables live — `bean-check` and friends.

    Derived from the interpreter rather than from `engine_root()`, so it is
    right for both a provisioned environment and a `$BEA_ENGINE_PYTHON` that
    points somewhere else entirely.
    """
    return python.parent


#: Upstream packages every engine command imports. A root missing one is
#: damaged, not provisioned: the next command rebuilds it rather than running
#: an interpreter that can only print an import traceback.
_CORE_PACKAGES = ("beancount", "beanquery")


def is_provisioned(root: Path) -> bool:
    """Whether `root` holds a usable engine.

    The interpreter and the core upstream packages must be present. Helper
    sources belong to the beancount-io installation, not this dependency
    environment.
    """
    python = venv_python(root)
    if not python.exists():
        return False
    if sys.platform == "win32":
        site_packages = [root / "Lib" / "site-packages"]
    else:
        site_packages = list(root.glob("lib/python*/site-packages"))
    return any(all((directory / name).is_dir() for name in _CORE_PACKAGES) for directory in site_packages)


def checkout_source_root() -> Path | None:
    """The `cli/src` directory when running from a checkout, else None.

    A checkout has the engine's sources sitting beside the frontend's, so the
    transition can run the helper out of the tree without provisioning
    anything. Decided by looking for the files rather than by trying to import
    `bea_engine`, so it answers the same way whether or not the frontend was
    installed editable.

    Only a checkout has the source tree and the project pyproject.toml together.
    Installed helper resources are nested under cli/_runtime instead.
    """
    if (_IMPORT_ROOT / "bea_engine" / "main.py").is_file() and (_IMPORT_ROOT.parent / "pyproject.toml").is_file():
        return _IMPORT_ROOT
    return None


def child_environment() -> dict[str, str]:
    """This process's environment for an engine program or installer, without hosted credentials.

    Engine programs run the user's plugins, importers and ingest scripts, and an
    installer can run a package's build code; none needs a beancount.io session.
    """
    return {name: value for name, value in os.environ.items() if name.upper() not in _CLOUD_VARIABLES}


def helper_source_root() -> Path:
    """Sources shipped with this release, exposed only to the child interpreter."""
    checkout = checkout_source_root()
    if checkout is not None:
        return checkout
    bundled = Path(__file__).resolve().parents[1] / "_runtime"
    if not (bundled / "bea_engine" / "main.py").is_file():
        raise BeaError(
            "The installed beancount-io package is missing its bundled ledger helper. Reinstall beancount-io."
        )
    return bundled

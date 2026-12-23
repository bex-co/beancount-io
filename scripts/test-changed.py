#!/usr/bin/env python3
"""Run the tests a change can affect, instead of a package's whole suite.

    python3 scripts/test-changed.py <package> [--base REF] [--list]
    python3 scripts/test-changed.py <package> --full [--shard I/N]

Packages: cli, dashboard, backend-v2, ledger, mobile. The change is everything
since the merge base with REF (default origin/main): commits, the working tree
and untracked files.

- dashboard, backend-v2, ledger: the runner's own import graph, plus every test
  that reads files or starts processes, which that graph cannot see.
- cli: most tests start `bea` in a subprocess, so no import graph reaches the
  engine. A source file selects the tests that import it, that are named after
  it, and that past commits changed together with it. A document, or another
  package's file, selects the tests that name it.
- mobile: always everything. Most of its tests read source files and the whole
  suite takes two minutes.

Whatever cannot be mapped (a lockfile, a test config, a shared fixture, a file
no test is known to cover, an unknown base) runs the full suite. The scheduled
`CI full (...)` workflows run everything on main, so a test this misses is
still run there. TEST_SELECTION=full turns selection off.

Outside CI one run at a time holds a machine-wide lock and uses half the cores,
so parallel agents queue instead of starving each other.
"""

from __future__ import annotations

import argparse
import contextlib
import os
import re
import subprocess
import sys
import tempfile
from collections.abc import Iterator
from pathlib import Path

try:
    import fcntl
except ImportError:  # Windows: no lock
    fcntl = None

ROOT = Path(__file__).resolve().parents[1]
PACKAGES = {
    "cli": "cli",
    "dashboard": "dashboard",
    "backend-v2": "backend-cluster/backend-v2",
    "ledger": "backend-cluster/ledger",
    "mobile": "mobile",
}
JS_TEST = re.compile(r"\.(test|spec)\.[jt]sx?$")
JS_SOURCE = re.compile(r"\.([cm]?[jt]sx?|json)$")
# Reads the import graph cannot follow.
UNSEEN_INPUT = re.compile(r"readFile|readdir|import\.meta\.glob|globSync|child_process")
CLI_TEST = re.compile(r"^cli/tests/(?:.*/)?test_[^/]*\.py$")
# Shared by every CLI test, or deciding how all of them run.
CLI_SHARED = re.compile(r"^cli/(pyproject\.toml|uv\.lock|\.python-version|tests/.*)$")
PROSE = re.compile(r"\.(md|txt)$|(^|/)LICENSE")
# Co-change history: how far back, and the size above which a commit is a sweep that relates nothing.
HISTORY_COMMITS = 1500
HISTORY_MAX_FILES = 40
# A module this share of the tests imports (the Typer app) is how they start, not what they test.
HUB_SHARE = 0.15


def git(*args: str) -> str:
    done = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=False)
    if done.returncode != 0:
        raise LookupError(done.stderr.strip() or f"git {args[0]} failed")
    return done.stdout


def changed_files(base: str) -> tuple[str, list[str]]:
    """The merge base and every path that differs from it, deletions included."""
    start = git("merge-base", base, "HEAD").strip()
    paths = git("diff", "--name-only", "--no-renames", "-z", start).split("\0")
    paths += git("ls-files", "--others", "--exclude-standard", "-z").split("\0")
    return start, sorted({p for p in paths if p})


def cochanged(start: str) -> dict[str, set[str]]:
    """Each cli file -> the test files past commits changed together with it."""
    log = git(
        "log", "--no-merges", "--no-renames", f"-{HISTORY_COMMITS}", "--format=%x01", "--name-only", start, "--", "cli"
    )
    related: dict[str, set[str]] = {}
    for commit in log.split("\x01"):
        files = commit.split()
        if len(files) > HISTORY_MAX_FILES:
            continue
        tests = {f for f in files if CLI_TEST.match(f)}
        for path in files:
            related.setdefault(path, set()).update(tests)
    return related


def cli_owners(path: str, tests: dict[str, str]) -> set[str]:
    """Tests that import the module at PATH or carry its name."""
    if not re.match(r"^cli/src/.*\.py$", path):
        return set()
    module = path[len("cli/src/") : -len(".py")].replace("/", ".").removesuffix(".__init__")
    parent, _, leaf = module.rpartition(".")
    name = leaf.strip("_")
    imported = re.compile(rf"from {re.escape(parent)} import .*\b{re.escape(leaf)}\b") if parent else None
    dotted = re.compile(rf"\b{re.escape(module)}\b") if parent else None
    named = {test for test in tests if f"_{name}_" in f"_{Path(test).stem.removeprefix('test_')}_"}
    importers = {
        test
        for test, text in tests.items()
        if (dotted and dotted.search(text)) or (imported and imported.search(text))
    }
    return named if len(importers) > HUB_SHARE * len(tests) else named | importers


def select_cli(changed: list[str], tests: dict[str, str], related: dict[str, set[str]]) -> tuple[set[str] | None, str]:
    """The CLI tests to run, or None for all of them, and why."""
    selected: set[str] = set()
    for path in changed:
        if CLI_TEST.match(path):
            selected |= {path} & tests.keys()
            continue
        if PROSE.search(path) or not path.startswith("cli/"):
            selected |= {test for test, text in tests.items() if Path(path).name in text}
            continue
        if CLI_SHARED.match(path):
            return None, f"{path} is shared by the whole suite"
        found = (cli_owners(path, tests) | related.get(path, set())) & tests.keys()
        if not found:
            return None, f"no test is known to cover {path}"
        selected |= found
    return selected, f"{len(changed)} changed file(s)"


def select_js(home: str, changed: list[str], unseen: set[str]) -> tuple[set[str] | None, str]:
    """Files to hand the runner's related-tests mode, or None for all tests, and why."""
    inputs = set(unseen)
    for path in changed:
        if not path.startswith(f"{home}/"):
            continue  # another package's file: only a file-reading test can depend on it
        inside = path[len(home) + 1 :]
        if PROSE.search(path) or inside.startswith("docs/"):
            continue
        if not inside.startswith(("src/", "scripts/")):
            return None, f"{path} is outside the import graph"
        if not JS_SOURCE.search(path):
            continue  # styles and templates: covered by the file-reading tests
        if not (ROOT / path).exists():
            if not JS_TEST.search(path):
                return None, f"{path} was deleted"
            continue
        inputs.add(path)
    return inputs, f"{len(changed)} changed file(s)"


def shard(files: list[str], spec: str) -> list[str]:
    index, count = (int(part) for part in spec.split("/"))
    if not 1 <= index <= count:
        raise ValueError(f"--shard {spec}: want I/N with 1 <= I <= N")
    return sorted(files)[index - 1 :: count]


def command(package: str, files: list[str] | None, workers: int) -> list[str]:
    """The runner's command line; FILES None means the whole suite."""
    home = PACKAGES[package]
    inside = [f[len(home) + 1 :] for f in files or []]
    if package == "cli":
        return ["uv", "run", "pytest", *(inside or ["tests/"]), "-n", str(workers)]
    if package == "mobile":
        return ["yarn", "test:unit"]
    limit = f"--maxWorkers={workers}"
    if files is None:
        return ["yarn", "test", limit]
    if package == "dashboard":
        return ["yarn", "vitest", "related", "--run", "--passWithNoTests", limit, *inside]
    return ["yarn", "test", limit, "--passWithNoTests", "--findRelatedTests", *inside]


@contextlib.contextmanager
def machine_lock() -> Iterator[None]:
    if fcntl is None or os.environ.get("CI"):
        yield
        return
    with open(Path(tempfile.gettempdir()) / "beancount-io-tests.lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("test-changed: waiting for another test run on this machine", flush=True)
            fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def plan(package: str, base: str) -> tuple[list[str] | None, str]:
    home = PACKAGES[package]
    if package == "mobile":
        return None, "mobile always runs its whole suite"
    if os.environ.get("TEST_SELECTION") == "full":
        return None, "TEST_SELECTION=full"
    try:
        start, changed = changed_files(base)
    except LookupError as error:
        return None, f"cannot compare with {base!r}: {error}"
    tracked = git("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", home).split("\0")
    if package == "cli":
        tests = {p: (ROOT / p).read_text() for p in tracked if CLI_TEST.match(p) and (ROOT / p).exists()}
        chosen, why = select_cli(changed, tests, cochanged(start))
        total = len(tests)
    else:
        tests = [p for p in tracked if JS_TEST.search(p) and ".integration." not in p and (ROOT / p).exists()]
        unseen = {p for p in tests if UNSEEN_INPUT.search((ROOT / p).read_text())}
        chosen, why = select_js(home, changed, unseen)
        total = len(tests)
    if chosen is None:
        return None, why
    what = "test files" if package == "cli" else "inputs to the import graph"
    return sorted(chosen), f"{why} -> {len(chosen)} {what} ({total} test files in all)"


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the tests a change can affect.")
    parser.add_argument("package", choices=PACKAGES)
    parser.add_argument("--base", default="origin/main")
    parser.add_argument("--full", action="store_true", help="run the whole suite")
    parser.add_argument("--shard", metavar="I/N", help="with --full, for cli: run one part of the suite")
    parser.add_argument("--list", action="store_true", help="print the selection and run nothing")
    args = parser.parse_args()
    if args.shard and not (args.full and args.package == "cli"):
        parser.error("--shard needs cli --full")

    files, why = (None, "--full") if args.full else plan(args.package, args.base)
    if args.shard:
        every = [p for p in git("ls-files", "--", "cli/tests").splitlines() if CLI_TEST.match(p)]
        files, why = shard(every, args.shard), f"shard {args.shard}"
    print(f"test-changed: {args.package}: {'full suite' if files is None else 'selected'}: {why}", flush=True)
    if args.list:
        print("\n".join(files or []))
        return 0
    if files == []:
        return 0
    cores = os.cpu_count() or 2
    workers = cores if os.environ.get("CI") else max(2, cores // 2)
    env = {**os.environ, "JEST_LITE_MAX_WORKERS": str(workers)}
    with machine_lock():
        return subprocess.run(command(args.package, files, workers), cwd=ROOT / PACKAGES[args.package], env=env, check=False).returncode


if __name__ == "__main__":
    sys.exit(main())

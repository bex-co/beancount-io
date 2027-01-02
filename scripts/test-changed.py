#!/usr/bin/env python3
"""Run the tests a change can affect, instead of a package's whole suite.

    python3 scripts/test-changed.py <package> [--base REF] [--list]
    python3 scripts/test-changed.py <package> --full
    python3 scripts/test-changed.py cli [--base REF | --full] [--stage S] [--shard I/N]
    python3 scripts/test-changed.py cli [--base REF] --matrix

Packages: cli, dashboard, backend-v2, ledger, mobile. The change is everything
since the merge base with REF (default origin/main): commits, the working tree
and untracked files.

- dashboard, backend-v2, ledger: the runner's own import graph, plus every test
  that reads files or starts processes, which that graph cannot see. For the
  dashboard also every test that reaches a route file whose page holds the
  change: the graph ends at a route, whose page is split off. A changed
  stylesheet also selects the tests that reach a helper that reads it.
- cli: most tests start `bea` in a subprocess, so no import graph reaches the
  engine. A source file selects the tests that import it, that are named after
  it, and that past commits changed together with it. A file of the generated
  API client also selects every test that names the client, imports what wraps
  it, or mentions `bea cloud`, the commands that use it. A document, or another
  package's file, selects the tests that name it. So does a file in
  `cli/scripts/`, by its own name or its `.test.sh` suite's, and history adds to
  those but never stands in for them. `--stage direct` leaves out the tests only
  history relates, `--stage history` runs just those. Locally the direct tests
  run first and a failure there ends the run. CI runs both at once, split into
  the jobs `--matrix` prints.
- mobile: always everything. Most of its tests read source files and the whole
  suite takes two minutes.
- dashboard and mobile: a changed GraphQL document also runs, first, the
  backend-v2 tests that check every client document (each operation is a listed
  metric name and passes the gateway's limits). They need backend-v2's
  node_modules. In CI they are `CI (backend parity)`'s.

Whatever cannot be mapped (a lockfile, a test config, a shared fixture, a file
no test is known to cover, an unknown base) runs the full suite. The scheduled
`CI full (...)` workflows run everything on main, so a test this misses is
still run there. TEST_SELECTION=full turns selection off.

Outside CI one run at a time holds a machine-wide lock and uses half the cores
(two thirds for cli, whose tests mostly wait on processes), so parallel agents
queue instead of starving each other.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import math
import os
import posixpath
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
# What a backend-v2 test imports to read every GraphQL document the clients send.
CLIENT_DOCUMENTS = "helpers/client-documents"
# Reads the import graph cannot follow.
UNSEEN_INPUT = re.compile(rf"readFile|readdir|import\.meta\.glob|globSync|child_process|\?raw[\"']|{CLIENT_DOCUMENTS}")
# A source that reads a stylesheet. Loading one by URL (`style.css?url`) gives its address, not its rules.
READS_STYLES = re.compile(r"readFile[\s\S]*\.css[\"']")
# The router plugin (`autoCodeSplitting` in dashboard/vitest.config.ts) turns the page of a file in here into
# `import("./route.tsx?tsr-split=component")`, and `vitest related` drops a path that carries a query.
SPLIT_ROUTES = "dashboard/src/routes/"
# What a source imports, re-exports or loads with import(), without a query. Types are erased before the graph.
JS_IMPORT = re.compile(
    r"""^\s*(?:import|export)\s+type\b[^"';]*["'][^"']*["']|\b(?:from|import)\s*\(?\s*["']([^"'?]+)""", re.MULTILINE
)
JS_ENDINGS = ("", ".ts", ".tsx", ".js", "/index.ts", "/index.tsx")
CLI_TEST = re.compile(r"^cli/tests/(?:.*/)?test_[^/]*\.py$")
# Shared by every CLI test, or deciding how all of them run.
CLI_SHARED = re.compile(r"^cli/(pyproject\.toml|uv\.lock|\.python-version|tests/.*)$")
CLI_SCRIPTS = "cli/scripts/"
# The generated API client. Which operation a spawned `bea` calls is out of sight, but only `bea cloud`
# may use the client (`cli/tests/test_command_boundaries.py`), so a test that reaches it holds one of these.
CLI_CLIENT = "cli/src/cli/api/rest_client/"
REACHES_CLIENT = {"rest_client", "cli.api", "cloud"}
PROSE = re.compile(r"\.(md|txt)$|(^|/)LICENSE")
# Co-change history: how far back, and the size above which a commit is a sweep that relates nothing.
HISTORY_COMMITS = 1500
HISTORY_MAX_FILES = 40
# CI splits a CLI selection into jobs of about this many seconds of tests (measured on a
# laptop core; a hosted runner's four take about 5 minutes for them), at most MAX_SHARDS in all.
SHARD_SECONDS = 600
MAX_SHARDS = 8
# Seconds of the slowest CLI test files, and "usual" for any other. It only balances jobs, so a
# stale one costs time, never a test. `--timings LOG` rewrites it from the output of
# `pytest --durations=0 --durations-min=0`.
TIMINGS = ROOT / "scripts/cli-slow-tests.json"
SLOW_FILES = 150
DURATION = re.compile(r"^([\d.]+)s (?:call|setup|teardown)\s+(tests/\S+?)::", re.MULTILINE)
# A module this share of the tests imports (the Typer app) is how they start, not what they test.
HUB_SHARE = 0.15
# An entry of yarn.lock: the `name@range` list it answers and its version, which Yarn 1 quotes and Yarn 4 does not.
LOCKED = re.compile(r'^(\S.*):\n(?:  .*\n)*?  version:? "?([^"\n]+)"?$', re.MULTILINE)
LOCKED_NAME = re.compile(r"(?:^|, )(@?[^@,\s]+)@")
# The version Yarn 4 gives a workspace or a linked folder: it is not installed, so it has no version to compare.
LOCAL_PACKAGE = "0.0.0-use.local"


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


def naming(names: set[str], tests: dict[str, str]) -> set[str]:
    """Tests whose text holds one of the file NAMES."""
    return {test for test, text in tests.items() if any(name in text for name in names)}


def cli_owners(path: str, tests: dict[str, str]) -> set[str]:
    """Tests that import the module at PATH, carry its name or reach its API client, or name the script at PATH."""
    if path.startswith(CLI_SCRIPTS):
        script = Path(path)
        return naming({script.name, f"{script.stem}.test.sh"}, tests)
    if not re.match(r"^cli/src/.*\.py$", path):
        return set()
    module = path[len("cli/src/") : -len(".py")].replace("/", ".").removesuffix(".__init__")
    parent, _, leaf = module.rpartition(".")
    name = leaf.strip("_")
    imported = re.compile(rf"from {re.escape(parent)} import .*\b{re.escape(leaf)}\b") if parent else None
    dotted = re.compile(rf"\b{re.escape(module)}\b") if parent else None
    named = {test for test in tests if f"_{name}_" in f"_{Path(test).stem.removeprefix('test_')}_"}
    if path.startswith(CLI_CLIENT):
        named |= naming(REACHES_CLIENT, tests)
    importers = {
        test
        for test, text in tests.items()
        if (dotted and dotted.search(text)) or (imported and imported.search(text))
    }
    return named if len(importers) > HUB_SHARE * len(tests) else named | importers


def direct_cli(changed: list[str], tests: dict[str, str]) -> set[str]:
    """The changed tests, and those that import, are named after, or name a changed file."""
    return set().union(*(select_cli([path], tests, {})[0] or () for path in changed))


def select_cli(changed: list[str], tests: dict[str, str], related: dict[str, set[str]]) -> tuple[set[str] | None, str]:
    """The CLI tests to run, or None for all of them, and why."""
    selected: set[str] = set()
    for path in changed:
        if CLI_TEST.match(path):
            selected |= {path} & tests.keys()
            continue
        if PROSE.search(path) or not path.startswith("cli/"):
            selected |= naming({Path(path).name}, tests)
            continue
        if CLI_SHARED.match(path):
            return None, f"{path} is shared by the whole suite"
        owners = cli_owners(path, tests)
        found = (owners | related.get(path, set())) & tests.keys()
        # Tests start a script by its file name: when none does, history alone is no proof of cover.
        if not found or (path.startswith(CLI_SCRIPTS) and not owners):
            return None, f"no test is known to cover {path}"
        selected |= found
    return selected, f"{len(changed)} changed file(s)"


def dashboard_importers() -> dict[str, set[str]]:
    """Each source of the dashboard -> the sources that import it, by their text."""
    files = {p.relative_to(ROOT).as_posix(): p for p in (ROOT / "dashboard/src").rglob("*") if JS_SOURCE.search(p.name)}
    importers: dict[str, set[str]] = {}
    for path, file in files.items():
        for name in JS_IMPORT.findall(file.read_text()):
            if not name.startswith(("@/", ".")):
                continue  # a package, or the type import the pattern skips
            start = "dashboard/src" if name.startswith("@/") else posixpath.dirname(path)
            target = posixpath.normpath(posixpath.join(start, name.removeprefix("@/")))
            found = next((target + ending for ending in JS_ENDINGS if target + ending in files), None)
            if found:
                importers.setdefault(found, set()).add(path)
    return importers


def split_routes(changed: set[str], importers: dict[str, set[str]]) -> set[str]:
    """The route files that reach a CHANGED file, through the page split off them or not."""
    reached, todo = set(changed), list(changed)
    while todo:
        new = importers.get(todo.pop(), set()) - reached
        reached |= new
        todo += new
    return {path for path in reached if path.startswith(SPLIT_ROUTES) and not JS_TEST.search(path)}


def style_readers(home: str) -> set[str]:
    """The helpers of a package's tests that read its stylesheet: src/style.css, which imports every other one."""
    sources = (p for p in (ROOT / home / "src").rglob("*") if JS_SOURCE.search(p.name) and not JS_TEST.search(p.name))
    return {p.relative_to(ROOT).as_posix() for p in sources if READS_STYLES.search(p.read_text())}


def select_js(home: str, changed: list[str], unseen: set[str]) -> tuple[set[str] | None, str]:
    """Files to hand the runner's related-tests mode, or None for all tests, and why."""
    inputs = set(unseen)
    for path in changed:
        if not path.startswith(f"{home}/"):
            continue  # another package's file: only a file-reading test can depend on it
        inside = path[len(home) + 1 :]
        if PROSE.search(path) or inside.startswith("docs/"):
            continue
        if inside == "api-gateway.graphql":
            continue  # only codegen and file-reading tests read it, and what codegen writes is in src/
        if not inside.startswith(("src/", "scripts/")):
            return None, f"{path} is outside the import graph"
        if path.endswith(".css"):
            inputs |= style_readers(home)
        if not JS_SOURCE.search(path):
            continue  # styles and templates: otherwise covered by the file-reading tests
        if not (ROOT / path).exists():
            if not JS_TEST.search(path):
                return None, f"{path} was deleted"
            continue
        inputs.add(path)
    if home == PACKAGES["dashboard"]:
        inputs |= split_routes(inputs - unseen, dashboard_importers())
    return inputs, f"{len(changed)} changed file(s)"


def holds_document(path: str) -> bool:
    """Whether the client source at PATH is a GraphQL document or has one inline."""
    file = ROOT / path
    return path.endswith(".graphql") or (path.endswith((".ts", ".tsx")) and file.exists() and "gql`" in file.read_text())


def document_tests(package: str, base: str) -> list[str]:
    """The backend-v2 tests that read every client document, when the change to a client PACKAGE holds one."""
    if package not in ("dashboard", "mobile"):
        return []
    try:
        changed = changed_files(base)[1]
    except LookupError:
        changed = None  # an unknown change may hold one
    if changed is not None and not any(p.startswith(f"{package}/src/") and holds_document(p) for p in changed):
        return []
    return git("grep", "-l", CLIENT_DOCUMENTS, "--", f"{PACKAGES['backend-v2']}/src/*.test.ts").split()


def seconds() -> dict[str, float]:
    return json.loads(TIMINGS.read_text()) if TIMINGS.exists() else {}


def timings(log: str) -> dict[str, float]:
    """What TIMINGS holds, from the durations pytest printed."""
    total: dict[str, float] = {}
    for took, file in DURATION.findall(log):
        total[f"cli/{file}"] = total.get(f"cli/{file}", 0.0) + float(took)
    ranked = sorted(total, key=lambda file: (-total[file], file))
    slowest, rest = ranked[:SLOW_FILES], ranked[SLOW_FILES:]
    usual = sum(total[file] for file in rest) / max(1, len(rest))
    return {"usual": round(usual, 1), **{file: round(total[file], 1) for file in sorted(slowest)}}


def cost(files: list[str], slow: dict[str, float]) -> float:
    usual = slow.get("usual", 1.0)
    return sum(slow.get(file, usual) for file in files)


def shard(files: list[str], spec: str, slow: dict[str, float] | None = None) -> list[str]:
    """Part I of N, the slowest files dealt first, each to the part with the least work."""
    index, count = (int(part) for part in spec.split("/"))
    if not 1 <= index <= count:
        raise ValueError(f"--shard {spec}: want I/N with 1 <= I <= N")
    slow = slow or {}
    parts: list[list[str]] = [[] for _ in range(count)]
    loads = [0.0] * count
    for file in sorted(files, key=lambda file: (-cost([file], slow), file)):
        least = loads.index(min(loads))
        parts[least].append(file)
        loads[least] += cost([file], slow)
    return sorted(parts[index - 1])


def matrix(stages: dict[str, list[str]], slow: dict[str, float]) -> list[dict[str, str]]:
    """The CI jobs for STAGES: each stage in proportion to its work, never an empty job."""
    work = {stage: cost(files, slow) for stage, files in stages.items() if files}
    size = max(SHARD_SECONDS, sum(work.values()) / max(1, MAX_SHARDS - len(work) + 1))
    jobs = []
    for stage, load in work.items():
        # A stage the timings price at zero (a rewritten timings file whose
        # log named no ordinary file) still gets its one job: the timings
        # balance jobs, so they must never cost a stage its job.
        count = max(1, min(math.ceil(load / size), len(stages[stage])))
        jobs += [{"stage": stage, "shard": f"{index}/{count}"} for index in range(1, count + 1)]
    return jobs


def package_name(given: str) -> str:
    """The package GIVEN by its name or by its path from the repo root."""
    path = given.rstrip("/")
    return next((name for name, home in PACKAGES.items() if home == path), given)


def command(package: str, files: list[str] | None, workers: int) -> list[str]:
    """The runner's command line; FILES None means the whole suite."""
    home = PACKAGES[package]
    inside = [f[len(home) + 1 :] for f in files or []]
    if package == "cli":
        return ["uv", "run", "pytest", *(inside or ["tests/"]), "-n", str(workers), "--dist", "worksteal"]
    if package == "mobile":
        return ["yarn", "test:unit"]
    limit = f"--maxWorkers={workers}"
    if files is None:
        return ["yarn", "test", limit]
    if package == "dashboard":
        return ["yarn", "vitest", "related", "--run", "--passWithNoTests", limit, *inside]
    return ["yarn", "test", limit, "--passWithNoTests", "--findRelatedTests", *inside]


def satisfies(version: str, wanted: str) -> bool:
    """Whether Node VERSION is in WANTED, an `engines` range made of `^a.b.c` and `>=a.b.c`."""
    have = tuple(int(part) for part in re.findall(r"\d+", version)[:3])
    for part in wanted.split("||"):
        found = re.fullmatch(r"(\^|>=)(\d+)\.(\d+)\.(\d+)", part.strip())
        if not found:
            return True  # a form this does not read: claim nothing
        least = tuple(int(number) for number in found.groups()[1:])
        if have >= least and (found[1] == ">=" or have[0] == least[0]):
            return True
    return False


def node_note(package: str) -> str | None:
    """What to say when PACKAGE's tests failed on a Node that its `engines` leaves out.

    Not a reason to stop beforehand: most tests pass on a slightly older Node. Those that
    need a newer API fail with an error that does not name Node.
    """
    manifest = ROOT / PACKAGES[package] / "package.json"
    wanted = json.loads(manifest.read_text()).get("engines", {}).get("node") if manifest.exists() else None
    if not wanted:
        return None
    version = subprocess.run(["node", "--version"], capture_output=True, text=True, check=False).stdout.strip()
    if satisfies(version, wanted):
        return None
    return (
        f"test-changed: this machine runs Node {version}, but {package} needs {wanted} "
        f"(`engines` in {PACKAGES[package]}/package.json). Failures above may come from that alone: "
        "install a Node in that range and run again."
    )


def locked_versions(lockfile: str) -> dict[str, set[str]]:
    """Each name a Yarn 1 or Yarn 4 LOCKFILE installs a package under -> the versions it lists for that name."""
    versions: dict[str, set[str]] = {}
    for header, version in LOCKED.findall(lockfile):
        if version == LOCAL_PACKAGE:
            continue
        for name in LOCKED_NAME.findall(header.replace('"', "")):
            versions.setdefault(name, set()).add(version)
    return versions


def install_note(package: str) -> str | None:
    """What to say when PACKAGE's tests failed on a `node_modules` that its yarn.lock has moved on from.

    Like `node_note`, not a reason to stop. It compares every package at the top level, because a transitive
    one can be stale while all direct ones are current. Two things are normal and not reported: a transitive
    package that is absent (it may be for another platform) and a leftover that the lockfile does not name.
    """
    home = ROOT / PACKAGES[package]
    modules, lockfile = home / "node_modules", home / "yarn.lock"
    if not modules.is_dir() or not lockfile.exists():
        return None
    locked = lockfile.read_text()
    manifest = json.loads((home / "package.json").read_text())
    wrong = []
    for name, versions in locked_versions(locked).items():
        try:
            found = json.loads((modules / name / "package.json").read_text()).get("version")
        except (OSError, ValueError):
            continue
        if found and found not in versions:
            wrong.append(f"{name} {found} (locked: {' or '.join(sorted(versions))})")
    direct = {**manifest.get("dependencies", {}), **manifest.get("devDependencies", {})}
    wrong += [f"{name} (not installed)" for name in direct if not (modules / name / "package.json").exists()]
    if not wrong:
        return None
    more = f" and {len(wrong) - 3} more" if len(wrong) > 3 else ""
    frozen = "--immutable" if "\n__metadata:\n" in locked else "--frozen-lockfile"
    return (
        f"test-changed: {PACKAGES[package]}/node_modules is not what its yarn.lock lists: "
        f"{', '.join(wrong[:3])}{more}. Failures above may come from that alone: "
        f"run `cd {PACKAGES[package]} && yarn install {frozen}` and test again."
    )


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


def cli_stages(base: str, full: bool) -> tuple[dict[str, list[str]], str]:
    """The CLI's tests to run by stage, in the order to run them, and why."""
    listed = git("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "cli/tests").split("\0")
    every = [p for p in listed if CLI_TEST.match(p) and (ROOT / p).exists()]
    files, why = (None, "--full") if full else plan("cli", base)
    if files is None:
        return {"all": every}, f"full suite: {why}"
    direct = direct_cli(changed_files(base)[1], {p: (ROOT / p).read_text() for p in every}) & set(files)
    return {"direct": sorted(direct), "history": sorted(set(files) - direct)}, f"selected: {why}"


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the tests a change can affect.")
    parser.add_argument("package", type=package_name, choices=PACKAGES, help="its name, or its path from the repo root")
    parser.add_argument("--base", default="origin/main")
    parser.add_argument("--full", action="store_true", help="run the whole suite")
    parser.add_argument("--stage", choices=("all", "direct", "history"), default="all", help="cli: run one stage")
    parser.add_argument("--shard", metavar="I/N", help="cli: run one part of the tests")
    parser.add_argument("--matrix", action="store_true", help="cli: print the CI jobs and run nothing")
    parser.add_argument("--timings", metavar="LOG", type=Path, help="cli: rewrite the slowest files' times and run nothing")
    parser.add_argument("--list", action="store_true", help="print the selection and run nothing")
    args = parser.parse_args()
    if args.package != "cli" and (args.shard or args.matrix or args.timings or args.stage != "all"):
        parser.error("--stage, --shard, --matrix and --timings are for cli")
    if args.timings:
        TIMINGS.write_text(json.dumps(timings(args.timings.read_text()), indent=2) + "\n")
        return 0

    if args.package == "cli":
        stages, why = cli_stages(args.base, args.full)
        slow = seconds()
        if args.matrix:
            print(f"matrix={json.dumps(matrix(stages, slow))}")
            return 0
        if args.stage != "all":
            # A stage the plan did not make (the whole suite has none) is an error, never an empty pass.
            if args.stage not in stages:
                parser.error(f"--stage {args.stage}: this change runs the {why}")
            stages = {args.stage: stages[args.stage]}
        if args.shard:
            stages = {"+".join(stages): shard(sum(stages.values(), []), args.shard, slow)}
        runs: list[list[str] | None] = list(stages.values())
        why = f"{why}; " + ", ".join(f"{len(files)} {stage}" for stage, files in stages.items())
    else:
        files, why = (None, "--full") if args.full else plan(args.package, args.base)
        runs = [files]
        why = f"{'full suite' if files is None else 'selected'}: {why}"
    print(f"test-changed: {args.package}: {why}", flush=True)
    jobs = [(args.package, files) for files in runs if files != []]
    documents = [] if os.environ.get("CI") else document_tests(args.package, args.base)
    if documents:
        print(f"test-changed: backend-v2: {len(documents)} tests check the GraphQL documents {args.package} sends", flush=True)
        jobs.insert(0, ("backend-v2", documents))
    if args.list:
        print("\n".join(file for _, files in jobs for file in files or []))
        return 0
    backend = ROOT / PACKAGES["backend-v2"]
    if documents and not (backend / "node_modules").is_dir():
        inside = " ".join(str((ROOT / file).relative_to(backend)) for file in documents)
        print(
            "test-changed: backend-v2 is not installed here, so its tests are left to CI. To run them:\n"
            f"  cd {PACKAGES['backend-v2']} && yarn install --frozen-lockfile && yarn test --runTestsByPath {inside}",
            flush=True,
        )
        jobs.pop(0)
    cores = os.cpu_count() or 2
    spare = cores * 2 // 3 if args.package == "cli" else cores // 2
    workers = cores if os.environ.get("CI") else max(2, spare)
    env = {**os.environ, "JEST_LITE_MAX_WORKERS": str(workers)}
    if not jobs:
        return 0
    with machine_lock():
        for package, files in jobs:
            done = subprocess.run(command(package, files, workers), cwd=ROOT / PACKAGES[package], env=env, check=False)
            if done.returncode != 0:
                for note in (install_note(package), node_note(package)):
                    if note:
                        print(note, flush=True)
                return done.returncode
    return 0


if __name__ == "__main__":
    sys.exit(main())

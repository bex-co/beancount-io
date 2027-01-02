#!/usr/bin/env python3
"""Known vulnerabilities in the runtime dependencies of every package.

    python3 scripts/audit-dependencies.py [package ...]

Finds each committed lockfile and asks the audit of its own package manager,
which needs no install. Fails on a high or critical advisory, and on any for
Python, whose advisories carry no severity. accepted-advisories.json lists the
ones that no release we can take fixes, each with the reason; an entry that no
longer applies fails as well, so the list only holds what is still true.
"""

from __future__ import annotations

import json
import subprocess
import sys
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import NamedTuple

ROOT = Path(__file__).resolve().parents[1]
ACCEPTED = Path(__file__).with_name("accepted-advisories.json")
LOCKFILES = ("yarn.lock", "package-lock.json", "uv.lock")
SEVERE = ("high", "critical")
PIP_AUDIT = "pip-audit==2.10.1"


class Advisory(NamedTuple):
    id: str
    name: str
    severity: str
    title: str


class AuditFailed(Exception):
    """The audit itself did not run, which says nothing about the packages."""


def run(command: list[str], cwd: Path, stdin: str | None = None) -> str:
    """The command's output. Audits exit non-zero both for findings and for failures."""
    done = subprocess.run(command, cwd=cwd, input=stdin, capture_output=True, text=True, check=False)
    if done.returncode and not done.stdout.strip():
        raise AuditFailed(f"{' '.join(command)}: {done.stderr.strip()[-400:]}")
    return done.stdout


def rows(output: str) -> list[dict]:
    try:
        return [json.loads(line) for line in output.splitlines() if line.strip()]
    except json.JSONDecodeError as error:
        raise AuditFailed(f"not JSON: {output.strip()[:400]}") from error


def advisory_id(url: str) -> str:
    return url.rsplit("/", 1)[-1]


def yarn_berry(output: str) -> Iterator[Advisory]:
    for row in rows(output):
        if "children" not in row:
            raise AuditFailed(str(row)[:400])
        found = row["children"]
        yield Advisory(advisory_id(found["URL"]), row["value"], found["Severity"], found["Issue"])


def yarn_classic(output: str) -> Iterator[Advisory]:
    found = rows(output)
    if not any(row["type"] == "auditSummary" for row in found):
        raise AuditFailed(output.strip()[:400])
    for row in found:
        if row["type"] == "auditAdvisory":
            advisory = row["data"]["advisory"]
            yield Advisory(
                advisory["github_advisory_id"], advisory["module_name"], advisory["severity"], advisory["title"]
            )


def npm(output: str) -> Iterator[Advisory]:
    report = json.loads(output)
    if "vulnerabilities" not in report:
        raise AuditFailed(output.strip()[:400])
    for package in report["vulnerabilities"].values():
        for via in package["via"]:
            if isinstance(via, dict):  # a string names another package of the report
                yield Advisory(advisory_id(via["url"]), via["name"], via["severity"], via["title"])


def pip_audit(output: str) -> Iterator[Advisory]:
    for package in json.loads(output)["dependencies"]:
        for found in package.get("vulns", ()):
            yield Advisory(found["id"], package["name"], "high", found.get("description", "")[:120])


def audit(lockfile: Path) -> set[Advisory]:
    """The severe advisories for what the package of this lockfile runs with."""
    package = lockfile.parent
    if lockfile.name == "uv.lock":
        pins = run(["uv", "export", "--frozen", "--no-dev", "--no-emit-project", "--quiet"], package)
        command = ["uvx", PIP_AUDIT, "--requirement", "/dev/stdin", "--disable-pip", "--format", "json"]
        found = pip_audit(run(command, package, pins))
    elif lockfile.name == "package-lock.json":
        found = npm(run(["npm", "audit", "--omit=dev", "--package-lock-only", "--json"], package))
    elif "\n__metadata:" in lockfile.read_text():
        command = "corepack yarn npm audit --recursive --environment production --no-deprecations --json".split()
        found = yarn_berry(run(command, package))
    else:
        found = yarn_classic(run(["corepack", "yarn", "audit", "--groups", "dependencies", "--json"], package))
    return {advisory for advisory in found if advisory.severity in SEVERE}


def problems(found: set[Advisory], accepted: dict[str, str]) -> list[str]:
    ids = {advisory.id for advisory in found}
    return [
        *(f"{a.severity} {a.name}: {a.title} ({a.id})" for a in sorted(found) if a.id not in accepted),
        *(f"{name} no longer applies: remove it from {ACCEPTED.name}" for name in sorted(accepted.keys() - ids)),
    ]


def check(lockfile: Path, accepted: dict[str, str]) -> list[str]:
    try:
        return problems(audit(lockfile), accepted)
    except (AuditFailed, OSError, ValueError, KeyError) as error:
        return [f"the audit failed: {error!r}"]


def lockfiles() -> dict[str, Path]:
    tracked = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True)
    paths = (ROOT / line for line in tracked.stdout.splitlines() if line.rsplit("/", 1)[-1] in LOCKFILES)
    return {path.parent.relative_to(ROOT).as_posix(): path for path in paths}


def main(names: list[str]) -> int:
    packages = lockfiles()
    accepted = json.loads(ACCEPTED.read_text())
    if unknown := (accepted.keys() | set(names)) - packages.keys():
        print(f"no lockfile of ours: {', '.join(sorted(unknown))}", file=sys.stderr)
        return 2
    chosen = names or sorted(packages)
    with ThreadPoolExecutor() as pool:
        results = pool.map(lambda name: check(packages[name], accepted.get(name, {})), chosen)
        failed = [bool(print_result(name, result)) for name, result in zip(chosen, results)]
    return int(any(failed))


def print_result(name: str, result: list[str]) -> list[str]:
    print(f"{'FAIL' if result else 'OK'} {name}", *(f"  {line}" for line in result), sep="\n", flush=True)
    return result


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

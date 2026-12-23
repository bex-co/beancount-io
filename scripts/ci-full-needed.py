#!/usr/bin/env python3
"""Decide whether a scheduled full run has anything new to test.

    python3 scripts/ci-full-needed.py <workflow file> <path>...

Prints `run=false` when no PATH changed since the commit of the workflow's last
successful run on main, else `run=true`. Red is never skipped: after a failure
the last success is older than the change that broke it. Any doubt runs.
"""

from __future__ import annotations

import os
import subprocess
import sys


def needed(workflow: str, paths: list[str]) -> bool:
    if os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch":
        return True
    last = subprocess.run(
        [
            "gh", "run", "list", "--workflow", workflow, "--branch", "main", "--status", "success",
            "--limit", "1", "--json", "headSha", "--jq", ".[0].headSha // empty",
        ],
        capture_output=True, text=True, check=False,
    )
    sha = last.stdout.strip()
    if last.returncode != 0 or not sha:
        return True
    return subprocess.run(["git", "diff", "--quiet", sha, "HEAD", "--", *paths], check=False).returncode != 0


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    print(f"run={str(needed(sys.argv[1], sys.argv[2:])).lower()}")

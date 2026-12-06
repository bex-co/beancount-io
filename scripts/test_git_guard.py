#!/usr/bin/env python3
"""Tests for scripts/git-guard.py."""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("git-guard.py")
SPEC = importlib.util.spec_from_file_location("git_guard", SCRIPT)
guard = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(guard)


def bash(command: str) -> str | None:
    return guard.verdict({"tool_name": "Bash", "tool_input": {"command": command}})


class GitGuardTest(unittest.TestCase):
    def test_refuses_worktree_add(self) -> None:
        for command in (
            "git worktree add ../wt main",
            "cd /repo && git worktree add -b x ../wt",
            "git -C /repo worktree add ../wt",
            "GIT_DIR=.git git worktree add ../wt",
        ):
            self.assertEqual(bash(command), guard.WORKTREE, command)

    def test_allows_other_worktree_commands(self) -> None:
        for command in ("git worktree list", "git worktree remove ../wt", "git worktree prune", "echo git worktree add"):
            self.assertIsNone(bash(command), command)

    def test_refuses_worktree_tools(self) -> None:
        self.assertEqual(guard.verdict({"tool_name": "EnterWorktree", "tool_input": {}}), guard.WORKTREE)
        self.assertEqual(
            guard.verdict({"tool_name": "Agent", "tool_input": {"prompt": "x", "isolation": "worktree"}}),
            guard.WORKTREE,
        )
        self.assertIsNone(guard.verdict({"tool_name": "Agent", "tool_input": {"prompt": "x"}}))

    def test_refuses_no_verify(self) -> None:
        for command in (
            "git commit --no-verify -m x",
            "git commit -nm 'x'",
            "git commit -n -m x",
            "git add -A && git commit -m x --no-verify && git push",
            "git push --no-verify origin main",
            "git -c core.hooksPath=x rebase --no-verify main",
        ):
            self.assertEqual(bash(command), guard.NO_VERIFY, command)

    def test_allows_ordinary_git(self) -> None:
        for command in (
            "git commit -m 'no-verify is mentioned only in the message'",
            "git push -n origin main",  # push -n is --dry-run
            "git log -n 3",
            "git commit -am x",
            "cat <<'EOF' > notes.md\ngit commit --no-verify\nEOF",
            "grep -- --no-verify scripts/*.py",
        ):
            self.assertIsNone(bash(command), command)

    def test_hook_protocol(self) -> None:
        payload = {"tool_name": "Bash", "tool_input": {"command": "git worktree add ../x"}}
        out = subprocess.run([sys.executable, str(SCRIPT)], input=json.dumps(payload), capture_output=True, text=True)
        decision = json.loads(out.stdout)["hookSpecificOutput"]
        self.assertEqual(decision["permissionDecision"], "deny")
        quiet = subprocess.run(
            [sys.executable, str(SCRIPT)], input=json.dumps({"tool_name": "Bash", "tool_input": {"command": "ls"}}),
            capture_output=True, text=True,
        )
        self.assertEqual(quiet.stdout, "")
        garbage = subprocess.run([sys.executable, str(SCRIPT)], input="not json", capture_output=True, text=True)
        self.assertEqual((garbage.returncode, garbage.stdout), (0, ""))


if __name__ == "__main__":
    unittest.main(verbosity=1)

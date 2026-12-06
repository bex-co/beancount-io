#!/usr/bin/env python3
"""Refuse two git moves this repository forbids, before they run.

Claude Code platform note: a `PreToolUse` hook on Bash, EnterWorktree and Agent,
registered in `.claude/settings.json`. Codex has no such hook. Its loopx workers
get the no-verify rule from `.agents/skills/loopx/worker.md`; the worktree rule
has no Codex counterpart since the root process lines were pruned (ablation,
2026-12-04).

1. A new git worktree — `git worktree add`, the EnterWorktree tool, or a subagent
   with `isolation: "worktree"`. Work there is invisible from the checkout the
   user is looking at, `/land` cannot run there, and gitignored `.env` files and
   installed dependencies are missing. Only the user starts one.
2. Skipping hooks — `--no-verify` on commit, push, merge, rebase, cherry-pick or
   am, and `git commit -n`. A failing check is fixed or reported, never skipped.

Anything the hook cannot parse is let through.
"""

from __future__ import annotations

import json
import re
import shlex
import sys

SEPARATORS = {";", "&&", "||", "|", "&", "(", ")", "\n"}
HEREDOC = re.compile(r"<<-?\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\1")
GIT_GLOBAL_WITH_VALUE = {"-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"}
NO_VERIFY_SUBCOMMANDS = {"commit", "push", "merge", "rebase", "cherry-pick", "am", "pull"}

WORKTREE = (
    "Refused before it ran: this repository works in the checkout the session started in — no new git "
    "worktrees (work there is invisible to the user, /land cannot run there, and .env and installed "
    "dependencies are missing). Parallel work uses separate clones the user sets up. If the user asked "
    "for a worktree in this conversation, tell them this hook blocks agents and ask them to run "
    "`! git worktree add …` themselves."
)
NO_VERIFY = (
    "Refused before it ran: hooks are never skipped here. A check your change turned red is yours to fix; "
    "one that was already red goes in its own commit or a .pm inbox note — never --no-verify."
)


def strip_heredocs(command: str) -> str:
    kept: list[str] = []
    waiting: list[str] = []
    for line in command.split("\n"):
        if waiting:
            if line.lstrip("\t") == waiting[0]:
                waiting.pop(0)
            continue
        kept.append(line)
        waiting.extend(m.group(2) for m in HEREDOC.finditer(line))
    return "\n".join(kept)


def segments(command: str) -> list[list[str]] | None:
    lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|()\n")
    lexer.whitespace = " \t\r"
    lexer.whitespace_split = True
    try:
        tokens = list(lexer)
    except ValueError:
        return None
    out: list[list[str]] = [[]]
    for token in tokens:
        if token in SEPARATORS or (token and set(token) <= set(";&|()\n")):
            out.append([])
        else:
            out[-1].append(token)
    return [s for s in out if s]


def git_call(words: list[str]) -> tuple[str, list[str]] | None:
    """(subcommand, its arguments) when WORDS run git, after env assignments and git's global options."""
    i = 0
    while i < len(words) and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[i]):
        i += 1
    if i < len(words) and words[i] in {"command", "exec", "sudo", "env", "nohup", "time"}:
        i += 1
    if i >= len(words) or words[i].rsplit("/", 1)[-1] != "git":
        return None
    i += 1
    while i < len(words) and words[i].startswith("-"):
        i += 2 if words[i] in GIT_GLOBAL_WITH_VALUE else 1
    if i >= len(words):
        return None
    return words[i], words[i + 1 :]


def bash_verdict(command: str) -> str | None:
    if "git" not in command:
        return None
    parsed = segments(strip_heredocs(command))
    if parsed is None:
        return None
    for words in parsed:
        call = git_call(words)
        if call is None:
            continue
        sub, args = call
        if sub == "worktree" and args[:1] == ["add"]:
            return WORKTREE
        if sub in NO_VERIFY_SUBCOMMANDS:
            if "--no-verify" in args:
                return NO_VERIFY
            if sub == "commit" and any(re.fullmatch(r"-[A-Za-z]*n[A-Za-z]*", a) for a in args if not a.startswith("--")):
                return NO_VERIFY
    return None


def verdict(payload: dict) -> str | None:
    tool = payload.get("tool_name")
    tool_input = payload.get("tool_input") or {}
    if tool == "EnterWorktree":
        return WORKTREE
    if tool in {"Agent", "Task"} and tool_input.get("isolation") == "worktree":
        return WORKTREE
    if tool == "Bash" and isinstance(tool_input.get("command"), str):
        return bash_verdict(tool_input["command"])
    return None


def main() -> None:
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return
    if not isinstance(payload, dict):
        return
    reason = verdict(payload)
    if reason:
        print(
            json.dumps(
                {
                    "hookSpecificOutput": {
                        "hookEventName": "PreToolUse",
                        "permissionDecision": "deny",
                        "permissionDecisionReason": reason,
                    }
                }
            )
        )


if __name__ == "__main__":
    main()

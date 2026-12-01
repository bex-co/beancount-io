#!/usr/bin/env python3
"""Refuse `rm` shapes that would hold a background agent forever.

Claude Code platform note: this is a `PreToolUse` hook on the Bash tool,
registered in `.claude/settings.json`. Codex has no such hook; its agents follow
the same rule as written in `.agents/skills/loopx/worker.md` and the QA contract.

Claude Code runs a "dangerous removal" safety check on every Bash command. Some
`rm` targets it cannot place before the command runs, and those it holds for an
explicit approval, even in bypass-permissions mode. A foreground session shows
that prompt to a person. A background agent (a `/loopx` worker, a QA routine)
has nobody to answer it, so its tool call waits until someone stops the agent.
Two `/loopx w1` routine runs were lost that way, for four hours and then for
almost four days, on `cd …; rm -rf *` and `cd hh/2026; … rm -rf ../../hh2`.

The hook refuses the shapes that check holds, before they run, and says how to
write the command instead. A refusal costs the agent one rewrite; the prompt
cost the whole run. The shapes:

- a relative glob target (`*`, `?`, `[`) after a `cd` or `pushd` in the same
  command: the check cannot resolve it;
- a relative target that climbs with `..` after a `cd` or `pushd`;
- a target that combines `..` with a glob, or globs across more than one
  directory level;
- a relative glob whose folder is the project directory or one of its parents;
- a target that starts with a variable this command does not set and goes at
  most one folder deeper (`"$PWD/$D"`, `$TMPDIR/x`): if the variable is empty,
  the rm reaches `/` or a top-level folder. `R=/abs; rm -rf $R/x` passes.

Replaying the 274 `rm`-bearing Bash commands in this checkout's local worker
transcripts refuses exactly the two that stalled. The check also has a rule for targets built from a command
substitution (`rm -rf "$(cat path)"`), but this build ran such a command in
seconds, so it is not refused here. Anything the hook cannot parse is let
through: Claude Code's own check still runs.

    echo '{"tool_name":"Bash","tool_input":{"command":"cd x; rm -rf *"}}' \\
      | python3 scripts/bash-rm-guard.py
"""

from __future__ import annotations

import json
import os
import re
import shlex
import sys

# shlex groups adjacent punctuation (`()`, `);`, `&&`), so any run of these is a separator.
PUNCTUATION = set(";&|()\n")
# Words that leave the next word in command position.
TRANSPARENT = {"{", "}", "!", "if", "then", "else", "elif", "do", "while", "until", "time", "nohup",
               "sudo", "command", "builtin", "exec"}
ASSIGNMENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=")
GLOB = re.compile(r"[*?[]")
# A target that starts with a variable expansion: the variable, and what follows it.
EXPANSION = re.compile(r"\$(?:\{([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?!$-])\}|([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?!$-]))(.*)", re.S)

REWRITE = (
    "Claude Code would hold this command for a safety approval, and a background agent "
    "cannot answer one, so it would wait until someone stops it. Remove a literal absolute "
    "path instead (for example `rm -rf /abs/path/.internal/<job>/<name>`): no glob after a "
    "`cd`, and no `..`. For repeated probes, make each one a fresh folder with "
    "`mktemp -d /abs/path/.internal/<job>/probe.XXXX` rather than deleting and recreating one."
)


def words(command: str) -> list[str] | None:
    """Shell words with separators as their own tokens, or None when unparsable."""
    lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|()\n")
    lexer.whitespace = " \t\r"
    lexer.whitespace_split = True
    try:
        return list(lexer)
    except ValueError:
        return None


def is_separator(token: str) -> bool:
    return bool(token) and set(token) <= PUNCTUATION


def removals(tokens: list[str]) -> list[tuple[bool, frozenset[str], list[str]]]:
    """Each `rm`/`rmdir` in TOKENS: whether a `cd` came before it, the variables
    assigned before it, and its operands."""
    found: list[tuple[bool, frozenset[str], list[str]]] = []
    moved = False
    assigned: set[str] = set()
    at_command = True
    i = 0
    while i < len(tokens):
        token = tokens[i]
        if ASSIGNMENT.match(token):  # NAME=value, also after export, local, or readonly
            assigned.add(token.split("=", 1)[0])
        if is_separator(token):
            at_command = True
            i += 1
            continue
        if not at_command:
            i += 1
            continue
        if token in TRANSPARENT or ASSIGNMENT.match(token):
            i += 1
            continue
        at_command = False
        name = token.rsplit("/", 1)[-1]
        if name in ("cd", "pushd"):
            moved = True
        elif name in ("rm", "rmdir"):
            operands: list[str] = []
            flags_done = False
            i += 1
            while i < len(tokens) and not is_separator(tokens[i]):
                arg = tokens[i]
                i += 1
                if not flags_done and arg == "--":
                    flags_done = True
                elif not flags_done and arg.startswith("-") and arg != "-":
                    continue
                elif "<" in arg or ">" in arg or arg == "$":
                    continue  # a redirection, or the `$` of a split `$(`
                else:
                    operands.append(arg)
            found.append((moved, frozenset(assigned), operands))
            continue
        i += 1
    return found


def problem(target: str, moved: bool, cwd: str, project: str, assigned: frozenset[str] = frozenset()) -> str | None:
    """Why Claude Code's check would hold this target, or None."""
    expansion = EXPANSION.fullmatch(target)
    if expansion:
        name = expansion.group(1) or expansion.group(2)
        rest = expansion.group(3)
        if name not in assigned and re.fullmatch(r"/?|/[^/]+/?", rest):
            return (
                f"it starts with ${name}, which this command does not set, so if that is empty "
                "the rm reaches `/` or a top-level folder"
            )
    relative = not target.startswith(("/", "~", "$"))
    has_glob = bool(GLOB.search(target))
    climbs = ".." in target.split("/")
    if moved and relative and has_glob:
        return "the command changes directory first, so this relative glob cannot be resolved before it runs"
    if moved and relative and climbs:
        return "the command changes directory first, so this `..` path cannot be placed before it runs"
    if climbs and has_glob:
        return "it combines `..` with a glob"
    if sum(1 for part in target.split("/") if GLOB.search(part)) > 1:
        return "its glob spans more than one directory level"
    if relative and has_glob and cwd and project:
        folder = os.path.normpath(os.path.join(cwd, os.path.dirname(target) or "."))
        root = os.path.normpath(project)
        if root == folder or root.startswith(folder.rstrip("/") + "/"):
            return "it empties the project directory or one of its parents"
    return None


def verdict(payload: dict) -> str | None:
    """The refusal reason for a Bash tool call, or None to let it run."""
    if payload.get("tool_name") != "Bash":
        return None
    command = (payload.get("tool_input") or {}).get("command")
    if not isinstance(command, str) or "rm" not in command:
        return None
    tokens = words(command)
    if tokens is None:
        return None
    cwd = payload.get("cwd") if isinstance(payload.get("cwd"), str) else ""
    project = os.environ.get("CLAUDE_PROJECT_DIR", "")
    for moved, assigned, operands in removals(tokens):
        for target in operands:
            why = problem(target, moved, cwd, project, assigned)
            if why:
                return f"Refused before it ran: `rm` target '{target}': {why}. {REWRITE}"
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

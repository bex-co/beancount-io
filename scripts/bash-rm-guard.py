#!/usr/bin/env python3
"""Refuse Bash shapes that would hold a background agent forever: risky `rm`
targets, zsh parameter-expansion flags, and a foreground command that ends in `&`.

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
  the rm reaches `/` or a top-level folder. `R=/abs; rm -rf $R/x` passes;
- a target that starts with two variables in a row and goes on (`$P/$d/x`), set
  or not. Well supported: the local transcripts hold three, and all three were
  held. `$R/$d` and `$R/apk/$d` pass;
- a recursive `rm` whose whole target is a command substitution
  (`rm -rf $(ls -d /abs/x.*)`, `rm -rf "$(cat path)"/*`): nothing of the path is
  known. A `/loopx` worker stalled on one (2026-12-31). `rm -f`, `rmdir` and a
  target with a literal part (`/abs/$(date +%s)`) pass.

The same holds for a zsh parameter-expansion flag such as `${(s: :)args}`:
Claude Code cannot check the command, so it asks. The only two worker commands
in the local transcripts that used one both stalled (cli-qa, 2026-12-01), so a
command containing `${(` is refused too.

A foreground command that ends in `&` is refused as a likely cause, not a proven
one: the local transcripts hold a single such call, and it waited 15 minutes until
the worker was stopped (2026-12-30). More than a thousand commands with a
statement after the `&` ran, so `… & echo started` passes, and so does a trailing
`&` with `run_in_background`.

Replaying the local worker transcripts refuses the commands that stalled on
these shapes, and one that ran: `rm -rf "$(cat path)"` passed in seconds once
(2026-11-27), so Claude Code does not hold that shape every time. Four held
commands fit none of these shapes and stay unexplained (2027-01-01). Anything the
hook cannot parse is let through: Claude Code's own check still runs.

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
# A here-document marker (`<<EOF`, `<<-'EOF'`), not a here-string (`<<<`).
HEREDOC = re.compile(r"(?<!<)<<(?!<)-?\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\1")
# A zsh parameter-expansion flag: `${(s: :)name}`, `${(f)"$(cmd)"}`, `${(j:,:)arr}`.
ZSH_FLAG = "${("
ZSH_REWRITE = (
    "Claude Code cannot check a zsh parameter-expansion flag, so it holds the command for an "
    "approval that a background agent cannot answer (two /loopx QA runs stalled on "
    "`${(s: :)…}`). Split the words without it: assign an array first "
    "(`args=(-v account:X -v text:monthly)`) and pass `\"${args[@]}\"`, or write the loop to a "
    "script under .internal/ and run it as `zsh /abs/path/probe.zsh`."
)
# A command whose last word is the background operator: not `&&`, `2>&1`, `\&` or `& echo x`.
ENDS_IN_BACKGROUND = re.compile(r"(?<![&\\])&\s*$")
BACKGROUND_REWRITE = (
    "Claude Code would probably hold it for an approval that a background agent cannot answer "
    "(a /loopx worker waited 15 minutes on one). Drop the `&` and any `nohup` and pass "
    "`run_in_background: true`, or end with another statement (`… & echo started`)."
)
# A target that starts with two variables in a row and goes on: `$A/$B/rest`.
TWO_VARIABLES = re.compile(r"(?:\$(?:\{\w+\}|\w+)/){2}.", re.S)
# An innermost command substitution, and a target that is nothing else.
SUBSTITUTION = re.compile(r"\$\([^()]*\)|`[^`]*`")
SUBSTITUTED = "__SUBSTITUTED__"
ONLY_SUBSTITUTED = re.compile(rf"(?:{SUBSTITUTED}[/*.]*)+")
# A target that starts with a variable expansion: the variable, and what follows it.
EXPANSION = re.compile(r"\$(?:\{([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?!$-])\}|([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?!$-]))(.*)", re.S)

REWRITE = (
    "Claude Code would hold this command for a safety approval, and a background agent "
    "cannot answer one, so it would wait until someone stops it. Remove a literal absolute "
    "path instead (for example `rm -rf /abs/path/.internal/<job>/<name>`): no glob after a "
    "`cd`, and no `..`. For repeated probes, make each one a fresh folder with "
    "`mktemp -d /abs/path/.internal/<job>/probe.XXXX` rather than deleting and recreating one."
)


def strip_heredocs(command: str) -> str:
    """COMMAND without here-document bodies: text written to a file is not run here."""
    kept: list[str] = []
    waiting: list[str] = []
    for line in command.split("\n"):
        if waiting:
            if line.lstrip("\t") == waiting[0]:
                waiting.pop(0)
            continue
        kept.append(line)
        waiting.extend(found.group(2) for found in HEREDOC.finditer(line))
    return "\n".join(kept)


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


def collapse_substitutions(command: str) -> str:
    """COMMAND with each `$(...)` and `` `...` `` as one word, which `words` would split."""
    before = None
    while before != command:
        before, command = command, SUBSTITUTION.sub(SUBSTITUTED, command)
    return command


def removals(tokens: list[str]) -> list[tuple[bool, frozenset[str], bool, list[str]]]:
    """Each `rm`/`rmdir` in TOKENS: whether a `cd` came before it, the variables
    assigned before it, whether it is recursive, and its operands."""
    found: list[tuple[bool, frozenset[str], bool, list[str]]] = []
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
            flags_done = recursive = False
            i += 1
            while i < len(tokens) and not is_separator(tokens[i]):
                arg = tokens[i]
                i += 1
                if not flags_done and arg == "--":
                    flags_done = True
                elif not flags_done and arg.startswith("-") and arg != "-":
                    recursive |= bool(re.match(r"--r|-[A-Za-z]*[rR]", arg))
                elif "<" in arg or ">" in arg or arg == "$":
                    continue  # a redirection, or the `$` of a split `$(`
                else:
                    operands.append(arg)
            found.append((moved, frozenset(assigned), recursive, operands))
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
    if TWO_VARIABLES.match(target):
        return "it starts with two variables in a row, so its folder cannot be placed before it runs"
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
    tool_input = payload.get("tool_input") or {}
    command = tool_input.get("command")
    if not isinstance(command, str):
        return None
    command = strip_heredocs(command)
    if ENDS_IN_BACKGROUND.search(command) and not tool_input.get("run_in_background"):
        return f"Refused before it ran: the command ends in `&`. {BACKGROUND_REWRITE}"
    if ZSH_FLAG in command:
        return f"Refused before it ran: the command uses a zsh parameter-expansion flag (`${{(…)…}}`). {ZSH_REWRITE}"
    if "rm" not in command:
        return None
    tokens = words(command)
    if tokens is None:
        return None
    cwd = payload.get("cwd") if isinstance(payload.get("cwd"), str) else ""
    project = os.environ.get("CLAUDE_PROJECT_DIR", "")
    for moved, assigned, _, operands in removals(tokens):
        for target in operands:
            why = problem(target, moved, cwd, project, assigned)
            if why:
                return f"Refused before it ran: `rm` target '{target}': {why}. {REWRITE}"
    for _, _, recursive, operands in removals(words(collapse_substitutions(command)) or []):
        if recursive and any(ONLY_SUBSTITUTED.fullmatch(target) for target in operands):
            return (
                "Refused before it ran: an `rm` target is only a command substitution, so what it "
                "removes is not known. Run the command inside it first, then remove the paths it "
                f"printed. {REWRITE}"
            )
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

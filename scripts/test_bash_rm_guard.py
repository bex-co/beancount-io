#!/usr/bin/env python3
"""Tests for bash-rm-guard.py, the PreToolUse hook that keeps background agents
from stalling on Claude Code's dangerous-removal approval prompt.

Each case runs the real script with a hook payload on stdin, the way Claude
Code runs it.

    python3 scripts/test_bash_rm_guard.py
"""

from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import unittest

HOOK = pathlib.Path(__file__).resolve().parent / "bash-rm-guard.py"
PROJECT = "/work/repo"


def run_hook(payload: object, raw: str | None = None) -> subprocess.CompletedProcess:
    env = {**os.environ, "CLAUDE_PROJECT_DIR": PROJECT}
    return subprocess.run(
        [sys.executable, str(HOOK)],
        input=raw if raw is not None else json.dumps(payload),
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )


def reason(command: str, cwd: str = f"{PROJECT}/.internal/qa", **options: object) -> str | None:
    """The refusal reason for COMMAND, or None when the hook lets it run."""
    result = run_hook({"tool_name": "Bash", "tool_input": {"command": command, **options}, "cwd": cwd})
    assert result.returncode == 0, result.stderr
    if not result.stdout.strip():
        return None
    output = json.loads(result.stdout)["hookSpecificOutput"]
    assert output["hookEventName"] == "PreToolUse"
    assert output["permissionDecision"] == "deny"
    return output["permissionDecisionReason"]


class RefusedTest(unittest.TestCase):
    """Shapes Claude Code holds for an approval nobody answers in a background agent."""

    def test_the_two_commands_that_stalled_loopx_routines(self) -> None:
        # w1 cli-qa, 2026-11-27: each waited until the worker was stopped.
        first = reason(
            'B() { bea "$@" </dev/null; }; cd hh/2026; B --file 01.beancount check; '
            "rm -rf ../../hh2; cp -R ../../hh ../../hh2; cd ../../hh2/2026; B init --existing ."
        )
        self.assertIn("'../../hh2'", first)
        second = reason("R=/work/repo/.internal/qa; mkdir -p $R/pipe; cd $R/pipe; rm -rf *; pq init")
        self.assertIn("'*'", second)

    def test_a_relative_glob_after_cd(self) -> None:
        for command in ("cd build && rm -rf ./*", "(cd sub && rm -f *.log)", "pushd x; rm -r dist/*"):
            with self.subTest(command=command):
                self.assertIn("changes directory first", reason(command))

    def test_a_cd_on_an_earlier_line_counts(self) -> None:
        self.assertIsNotNone(reason("cd /tmp/x\nrm -rf *"))

    def test_a_parent_path_after_cd(self) -> None:
        self.assertIn("`..` path", reason("cd a/b; rm -rf ../c"))

    def test_dotdot_with_a_glob_anywhere(self) -> None:
        self.assertIn("combines `..` with a glob", reason("rm -rf ../*"))

    def test_a_glob_across_directory_levels(self) -> None:
        self.assertIn("more than one directory level", reason("rm -rf /work/repo/.internal/*/out/*"))

    def test_emptying_the_project_directory(self) -> None:
        self.assertIn("project directory", reason("rm -rf *", cwd=PROJECT))
        self.assertIn("project directory", reason("rm -rf ./*", cwd="/work"))  # a parent of it

    def test_the_refusal_says_how_to_rewrite_it(self) -> None:
        text = reason("cd x; rm -rf *")
        self.assertIn("literal absolute path", text)
        self.assertIn("mktemp -d", text)
        self.assertIn("background agent", text)

    def test_a_variable_this_command_does_not_set(self) -> None:
        # The orchestrator's own cleanup stalled on the first one (2026-12-01).
        for command, name in (
            ('D=.internal/x; rm -rf "$PWD/$D"', "$PWD"),
            ("rm -rf $TMPDIR/scratch", "$TMPDIR"),
            ('rm -rf "${HOME}"', "$HOME"),
            ("cleanup() { rm -rf $1/; }", "$1"),
        ):
            with self.subTest(command=command):
                self.assertIn(f"starts with {name}, which this command does not set", reason(command))

    def test_a_zsh_parameter_expansion_flag(self) -> None:
        # Both cli-qa stalls of 2026-12-01 split words this way inside a for loop.
        stalled = (
            'for args in "-v account:X -v amount:300.00_USD"; do '
            "$B add custom -t budget ${(s: :)args//_/ }; done"
        )
        for command in (stalled, 'print -l ${(f)"$(ls)"}', "echo ${(j:,:)names}"):
            with self.subTest(command=command):
                text = reason(command)
                self.assertIn("zsh parameter-expansion flag", text)
                self.assertIn('"${args[@]}"', text)

    def test_a_recursive_target_that_is_only_a_command_substitution(self) -> None:
        for command in (
            # A /loopx worker waited 16 minutes on this one (2026-12-31).
            "rm -rf $(ls -d /work/repo/.internal/session-end.*) && git fetch -q origin",
            'rm -rf "$(cat /work/repo/.internal/a.path)" "$(cat /work/repo/.internal/b.path)"',
            "rm -rf `cat /work/repo/.internal/a.path`",
            'rm --recursive -f "$(cat a.path)"/*',
            "rm -R /work/repo/.internal/a $(cat b.path)",
            'rm -rf -- "$(ls -td "$(pwd)"/a | head -1)"',
        ):
            with self.subTest(command=command):
                text = reason(command)
                self.assertIn("only a command substitution", text)
                self.assertIn("literal absolute path", text)

    def test_a_foreground_command_that_ends_in_the_background_operator(self) -> None:
        for command in (
            "sleep 1 &",
            "sleep 1 &\n",
            "(cd /work/repo && make serve)&",
            # A /loopx worker waited 15 minutes on this shape (2026-12-30).
            "cat > run.sh <<'EOF'\nmake check\nEOF\nsh run.sh > log 2>&1 &",
            "nohup python3 - > log 2>&1 <<'EOF' &\nprint(1)\nEOF",
        ):
            with self.subTest(command=command):
                text = reason(command)
                self.assertIn("ends in `&`", text)
                self.assertIn("run_in_background: true", text)
                self.assertIn("& echo started", text)
        self.assertIsNotNone(reason("sleep 1 &", run_in_background=False))

    def test_a_target_that_starts_with_two_variables_and_goes_on(self) -> None:
        for command in (
            "J=.x; rm -rf $PWD/$J/next",
            "for d in a b; do rm $P/$d/AGENTS.md; done",
            'P=/work/p; for d in a b; do rm -f "${P}/${d}/AGENTS.md"; done',
        ):
            with self.subTest(command=command):
                text = reason(command)
                self.assertIn("starts with two variables in a row", text)
                self.assertIn("literal absolute path", text)

    def test_sudo_and_flags_do_not_hide_the_target(self) -> None:
        self.assertIsNotNone(reason("cd x && sudo rm -rf -- *"))


class AllowedTest(unittest.TestCase):
    """Everything else runs untouched."""

    def test_literal_and_variable_absolute_paths(self) -> None:
        for command in (
            "rm -rf /work/repo/.internal/qa/hh",
            "R=/work/repo/.internal/qa; rm -rf $R/hh $R/run-*.log",
            'rm -rf "$R/sub/books"',
            "cd /work/repo && rm -rf /work/repo/.internal/qa/x",
        ):
            with self.subTest(command=command):
                self.assertIsNone(reason(command))

    def test_a_variable_set_in_the_command_or_a_deeper_path(self) -> None:
        for command in (
            "export R=/work/repo/.internal/qa; rm -rf \"$R/sub\"",
            "rm -rf $HOME/.cache/bea-test",
        ):
            with self.subTest(command=command):
                self.assertIsNone(reason(command))

    def test_one_variable_in_the_folder_or_nothing_below_the_second(self) -> None:
        for command in (
            "J=/abs/x; rm -rf $J/apk/$v",
            "J=/abs/x; for v in old new; do rm -rf $J/$v; done",
            "P=/work/p; for d in a b; do cat $P/$d/AGENTS.md; done; rm -f $P/list",
        ):
            with self.subTest(command=command):
                self.assertIsNone(reason(command))

    def test_an_ampersand_that_does_not_end_a_foreground_command(self) -> None:
        self.assertIsNone(reason("sh run.sh > log 2>&1 &", run_in_background=True))
        for command in (
            "sh run.sh > log 2>&1 & echo started",
            "sh a.sh & sh b.sh & wait",
            "make a && make b 2>&1",
            "cat > run.sh <<'EOF'\nsleep 1 &\nEOF",
            "echo 'R&D &'",
            "echo R \\&",
        ):
            with self.subTest(command=command):
                self.assertIsNone(reason(command))

    def test_a_here_document_body_is_text_not_commands(self) -> None:
        # A cli-qa worker writing its cleanup script was refused before this (2026-12-01).
        script = (
            "cat > /work/repo/.internal/cleanup.zsh <<'EOF'\n"
            "while IFS= read -r p; do /bin/rm -rf -- \"$p\"; done < list\n"
            "print -l ${(f)\"$(cat list)\"}\n"
            "EOF\n"
            "zsh /work/repo/.internal/cleanup.zsh"
        )
        self.assertIsNone(reason(script))
        self.assertIsNone(reason("python3 - <<-EOF\n\trm -rf *\n\tEOF"))

    def test_commands_after_a_here_document_are_still_checked(self) -> None:
        self.assertIn("changes directory first", reason("cat > f <<'EOF'\nx\nEOF\ncd y; rm -rf *"))
        self.assertIsNotNone(reason('grep x <<< "$v"; cd y && rm -rf ./*'))

    def test_ordinary_parameter_expansions(self) -> None:
        for command in ('bea "${args[@]}"', "echo ${#names} ${name:-x} ${name//_/ }", 'echo "${HOME}/x"'):
            with self.subTest(command=command):
                self.assertIsNone(reason(command))

    def test_relative_paths_without_a_glob_or_parent_climb(self) -> None:
        self.assertIsNone(reason("cd dashboard && rm -rf node_modules"))
        self.assertIsNone(reason("rm -rf hh init/pty1"))

    def test_a_relative_glob_without_cd_outside_the_project_root(self) -> None:
        self.assertIsNone(reason("rm -f *.log"))

    def test_a_command_substitution_that_claude_code_does_not_hold(self) -> None:
        for command in (
            'rm -f "$(cat a.path)"',
            'rmdir "$(cat a.path)"',
            'rm -rf "$(mktemp -d)/x"',
            'D=$(mktemp -d); rm -rf "$D"',
            "rm -rf /work/repo/.internal/qa/$(date +%s)",
            "rm -rf /work/repo/.internal/qa/a && git log $(git merge-base a b)..b",
            "git rm -r \"$(cat a.path)\"",
            "grep -n 'rm -rf $(cat a.path)' notes.md",
            "git commit -m \"$(cat <<'EOF'\nfix: `rm -rf $(ls)` waits\nEOF\n)\"",
        ):
            with self.subTest(command=command):
                self.assertIsNone(reason(command))

    def test_rm_that_is_not_in_command_position(self) -> None:
        for command in ("echo rm -rf *", "git rm -r --cached '*.pyc'", "grep -n 'rm -rf ../*' notes.md"):
            with self.subTest(command=command):
                self.assertIsNone(reason(command))

    def test_redirections_are_not_targets(self) -> None:
        self.assertIsNone(reason("cd x; rm -f out.txt 2>../err.log"))

    def test_other_tools_and_bad_input_pass(self) -> None:
        self.assertEqual(run_hook({"tool_name": "Write", "tool_input": {"file_path": "*"}}).stdout, "")
        self.assertEqual(run_hook(None, raw="not json").stdout, "")
        self.assertEqual(run_hook({"tool_name": "Bash", "tool_input": {}}).stdout, "")

    def test_an_unparsable_command_is_left_to_claude_codes_own_check(self) -> None:
        self.assertIsNone(reason("cd x; rm -rf * 'unterminated"))


if __name__ == "__main__":
    unittest.main(verbosity=2)

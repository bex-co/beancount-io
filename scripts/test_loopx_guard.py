#!/usr/bin/env python3
"""Tests for loopx-guard.py: each loop guard belongs to the session that armed it.

Every case runs the real script as a subprocess, the way Claude Code runs it:
`start`/`end` through a Bash tool call that carries CLAUDE_CODE_SESSION_ID, and
the Stop and SessionEnd hooks with a JSON payload on stdin.

    python3 scripts/test_loopx_guard.py
"""

from __future__ import annotations

import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

GUARD = pathlib.Path(__file__).resolve().parent / "loopx-guard.py"
A, B = "session-a", "session-b"


def reap(proc: subprocess.Popen) -> None:
    """Stop a background guard process and close its pipes."""
    proc.kill()
    proc.communicate()


def close(proc: subprocess.Popen) -> None:
    """Stop a background guard process if it still runs, and close its pipes either way."""
    if proc.poll() is None:
        proc.kill()
    for stream in (proc.stdout, proc.stderr):
        if stream is not None and not stream.closed:
            stream.close()
    proc.wait()


class GuardFixture(unittest.TestCase):
    """A checkout with a w2 and a w5 board; no remote."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.repo = pathlib.Path(self._tmp.name)
        (self.repo / ".git").mkdir()
        self.board("w2", milestones=["m53"], notes=["089.md"])
        self.board("w5", notes=["779.md"])

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def board(self, workstream: str, milestones=(), notes=()) -> None:
        root = self.repo / ".pm" / workstream
        root.mkdir(parents=True, exist_ok=True)
        (root / "README.md").write_text(f"# {workstream}\n")
        for name in milestones:
            (root / name).mkdir()
        for name in notes:
            (root / name).write_text("note\n")

    def run_guard(self, *args: str, session: str | None = None, payload: dict | None = None):
        env = {k: v for k, v in os.environ.items() if k != "CLAUDE_CODE_SESSION_ID"}
        env["CLAUDE_PROJECT_DIR"] = str(self.repo)
        if session is not None:
            env["CLAUDE_CODE_SESSION_ID"] = session
        return subprocess.run(
            [sys.executable, str(GUARD), *args],
            input=json.dumps(payload) if payload is not None else "",
            capture_output=True,
            text=True,
            env=env,
            check=False,
        )

    def stop(self, session: str) -> dict:
        result = self.run_guard(payload={"session_id": session, "hook_event_name": "Stop"})
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def marks(self) -> list[str]:
        directory = self.repo / ".git" / "loopx"
        return sorted(p.stem for p in directory.glob("*.json")) if directory.is_dir() else []

    def mark(self, session: str) -> dict:
        return json.loads((self.repo / ".git" / "loopx" / f"{session}.json").read_text())

    def save_mark(self, session: str, state: dict) -> None:
        (self.repo / ".git" / "loopx" / f"{session}.json").write_text(json.dumps(state))

    def task(self, rel: str, status: str = "todo", depends_on=()) -> None:
        """Write a task file such as `w2/m60/t001.md` with real frontmatter."""
        path = self.repo / ".pm" / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(task_text(rel, status, depends_on))

    def fake_listener(self) -> int:
        """A live process whose command line reads like a running `wait`."""
        proc = subprocess.Popen(
            [sys.executable, "-c", "import time; time.sleep(120)", "loopx-guard.py", "wait", "w2"]
        )
        self.addCleanup(lambda: (proc.kill(), proc.wait()))
        return proc.pid


def task_text(rel: str, status: str = "todo", depends_on=()) -> str:
    task_id = rel.removesuffix(".md").replace("/done/", "/").replace("/blocked/", "/")
    return (
        f"---\nid: {task_id}\ntitle: \"a task\"\nworker: worker1\nstatus: {status}\n"
        f"estimate: 30m\ndepends_on: [{', '.join(depends_on)}]\n---\n\n## Objective\n\nstatus: not frontmatter\n"
    )


class GuardTest(GuardFixture):

    def test_start_binds_to_the_calling_session_and_blocks_its_stop(self) -> None:
        self.assertIn("armed for w2", self.run_guard("start", "w2", session=A).stdout)
        decision = self.stop(A)
        self.assertEqual(decision["decision"], "block")
        self.assertIn("the next pick is w2/m53", decision["reason"])

    def test_another_session_in_the_same_checkout_is_never_blocked(self) -> None:
        # The bug this fixes: B stopped first and was held to A's loop.
        self.run_guard("start", "w2", session=A)
        self.assertEqual(self.stop(B), {})
        self.assertEqual(self.marks(), [A])
        self.assertEqual(self.stop(A)["decision"], "block")

    def test_two_sessions_run_independent_loops(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.run_guard("start", "w5", session=B)
        self.assertIn("w2/m53", self.stop(A)["reason"])
        self.assertIn("w5/779.md", self.stop(B)["reason"])

    def test_start_outside_claude_code_arms_nothing(self) -> None:
        result = self.run_guard("start", "w2")
        self.assertEqual(result.returncode, 0)
        self.assertIn("not armed", result.stdout)
        self.assertEqual(self.marks(), [])
        self.assertEqual(self.stop(A), {})

    def test_end_clears_only_the_calling_session(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.run_guard("start", "w5", session=B)
        self.assertIn("cleared", self.run_guard("end", session=A).stdout)
        self.assertEqual(self.stop(A), {})
        self.assertEqual(self.marks(), [B])
        self.assertIn("was not armed", self.run_guard("end", session=A).stdout)

    def test_session_end_hook_forgets_that_session(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.run_guard("start", "w5", session=B)
        result = self.run_guard("forget", payload={"session_id": A, "hook_event_name": "SessionEnd"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.marks(), [B])

    def drain_w2(self) -> None:
        (self.repo / ".pm" / "w2" / "m53").rmdir()
        (self.repo / ".pm" / "w2" / "089.md").unlink()

    def write_listener(self, workstream: str, **state) -> None:
        directory = self.repo / ".git" / "loopx"
        directory.mkdir(exist_ok=True)
        (directory / f"wait-{workstream}.state").write_text(json.dumps(state))

    def test_drained_no_listen_workstream_lets_the_stop_through_and_clears_the_mark(self) -> None:
        self.assertIn("ends when drained", self.run_guard("start", "w2", "--no-listen", session=A).stdout)
        self.drain_w2()
        self.assertEqual(self.stop(A), {})
        self.assertEqual(self.marks(), [])

    def test_files_beside_the_notes_are_not_work(self) -> None:
        self.run_guard("start", "w5", "--no-listen", session=A)
        root = self.repo / ".pm" / "w5"
        (root / "report.md").write_text("the source report the notes came from\n")
        (root / "DO_NOT_DO.md").write_text("never this\n")
        self.assertIn("the next pick is w5/779.md", self.stop(A)["reason"])
        (root / "779.md").unlink()
        self.assertEqual(self.stop(A), {})  # only reference files are left: drained
        self.assertEqual(self.marks(), [])

    def test_drained_listening_loop_is_held_until_a_wait_runs(self) -> None:
        self.assertIn("listens when drained", self.run_guard("start", "w2", session=A).stdout)
        self.drain_w2()
        decision = self.stop(A)
        self.assertEqual(decision["decision"], "block")
        self.assertIn("loopx-guard.py wait w2", decision["reason"])
        self.assertEqual(self.marks(), [A])

    def test_live_wait_lets_the_stop_through_and_keeps_the_mark(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.drain_w2()
        self.write_listener("w2", since=time.time(), pid=self.fake_listener())
        for _ in range(30):  # never counted toward the stand-down limit
            self.assertEqual(self.stop(A), {})
        self.assertEqual(self.marks(), [A])

    def test_a_live_pid_that_is_not_a_listener_does_not_count(self) -> None:
        # After a reboot the recorded pid belongs to some other process.
        self.run_guard("start", "w2", session=A)
        self.drain_w2()
        self.write_listener("w2", since=time.time(), pid=os.getpid())
        self.assertEqual(self.stop(A)["decision"], "block")

    def test_dead_wait_pid_does_not_count_as_listening(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.drain_w2()
        dead = subprocess.Popen([sys.executable, "-c", "pass"])
        dead.wait()
        self.write_listener("w2", since=time.time(), pid=dead.pid)
        self.assertEqual(self.stop(A)["decision"], "block")

    def test_expired_listen_window_ends_the_loop(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.drain_w2()
        self.write_listener("w2", since=0, gave_up=True)
        self.assertEqual(self.stop(A), {})
        self.assertEqual(self.marks(), [])
        self.assertFalse((self.repo / ".git" / "loopx" / "wait-w2.state").exists())

    def test_start_resets_the_idle_window(self) -> None:
        self.write_listener("w2", since=0, gave_up=True)
        self.run_guard("start", "w2", session=A)
        self.assertFalse((self.repo / ".git" / "loopx" / "wait-w2.state").exists())

    def test_start_warns_when_another_session_runs_the_same_workstream(self) -> None:
        self.run_guard("start", "w2", session=B)
        result = self.run_guard("start", "w2", session=A)
        self.assertIn("warning", result.stdout)
        self.assertIn(B, result.stdout)
        self.assertNotIn("warning", self.run_guard("start", "w5", session=A).stdout)

    def test_stands_down_after_repeated_stops_without_progress(self) -> None:
        self.run_guard("start", "w2", session=A)
        for _ in range(25):
            self.assertEqual(self.stop(A)["decision"], "block")
        final = self.stop(A)
        self.assertNotIn("decision", final)
        self.assertIn("stood down", final["systemMessage"])

    def test_progress_resets_the_spin_counter(self) -> None:
        self.run_guard("start", "w2", session=A)
        for _ in range(20):
            self.stop(A)
        (self.repo / ".pm" / "w2" / "m53").rmdir()  # one item landed
        for _ in range(20):
            self.assertEqual(self.stop(A)["decision"], "block")

    def test_unsafe_session_ids_never_touch_the_filesystem(self) -> None:
        self.assertIn("not armed", self.run_guard("start", "w2", session="../../escape").stdout)
        self.assertEqual(self.stop("../../escape"), {})
        self.assertFalse((self.repo / "escape.json").exists())
        self.assertEqual(self.marks(), [])

    def test_rejects_a_workstream_that_is_not_an_id(self) -> None:
        for bad in ("../w2", "w3-", "w3-Routine", "w3_routine", "routine"):
            result = self.run_guard("start", bad, session=A)
            self.assertEqual(result.returncode, 2, bad)
        self.assertEqual(self.marks(), [])

    def test_a_named_workstream_loops_like_a_numbered_one(self) -> None:
        self.board("w3-routine", notes=["658.md"])
        self.assertIn("armed for w3-routine", self.run_guard("start", "w3-routine", session=A).stdout)
        self.assertIn("the next pick is w3-routine/658", self.stop(A)["reason"])
        said = self.run_guard("dispatch", "w3-routine/658", session=A)
        self.assertEqual(said.returncode, 0, said.stderr)
        self.assertEqual(self.mark(A)["inflight"]["label"], "w3-routine/658")

    def test_unreadable_mark_is_cleared_rather_than_blocking(self) -> None:
        directory = self.repo / ".git" / "loopx"
        directory.mkdir()
        (directory / f"{A}.json").write_text("{not json")
        self.assertEqual(self.stop(A), {})
        self.assertEqual(self.marks(), [])

    def test_old_repository_wide_mark_is_ignored_and_swept(self) -> None:
        legacy = self.repo / ".git" / "loopx-active.json"
        legacy.write_text(json.dumps({"workstream": "w2", "session_id": B, "blocks": 0}))
        self.assertEqual(self.stop(B), {})
        self.run_guard("start", "w5", session=A)
        self.assertFalse(legacy.exists())

    def test_start_sweeps_marks_left_by_crashed_sessions(self) -> None:
        self.run_guard("start", "w2", session=B)
        old = time.time() - 8 * 24 * 3600
        os.utime(self.repo / ".git" / "loopx" / f"{B}.json", (old, old))
        self.run_guard("start", "w5", session=A)
        self.assertEqual(self.marks(), [A])


class DependencyTest(GuardFixture):
    """A milestone whose tasks all wait on unfinished work is not actionable."""

    def setUp(self) -> None:
        super().setUp()
        (self.repo / ".pm" / "w2" / "m53").rmdir()
        (self.repo / ".pm" / "w2" / "089.md").unlink()
        self.task("w2/m60/t001.md", depends_on=["w5/m9/t003"])
        self.task("w2/m60/t002.md", depends_on=["w2/m60/t001"])
        self.task("w5/m9/t003.md")

    def test_a_waiting_milestone_does_not_hold_the_loop(self) -> None:
        self.run_guard("start", "w2", "--no-listen", session=A)
        self.assertEqual(self.stop(A), {})  # nothing ready: with --no-listen that is an exit
        self.assertEqual(self.marks(), [])

    def test_a_waiting_milestone_still_needs_a_listener(self) -> None:
        self.run_guard("start", "w2", session=A)
        reason = self.stop(A)["reason"]
        self.assertIn("nothing ready", reason)
        self.assertNotIn("next pick", reason)

    def test_it_becomes_actionable_when_the_work_it_names_is_done(self) -> None:
        self.run_guard("start", "w2", session=A)
        done = self.repo / ".pm" / "w5" / "m9" / "done"
        done.mkdir()
        (self.repo / ".pm" / "w5" / "m9" / "t003.md").rename(done / "t003.md")
        self.assertIn("the next pick is w2/m60", self.stop(A)["reason"])

    def test_a_dependency_under_blocked_is_unfinished(self) -> None:
        self.run_guard("start", "w2", "--no-listen", session=A)
        blocked = self.repo / ".pm" / "w5" / "blocked"
        blocked.mkdir()
        (self.repo / ".pm" / "w5" / "m9").rename(blocked / "m9")
        self.assertEqual(self.stop(A), {})

    def test_a_dependency_in_a_named_workstream_holds_the_milestone(self) -> None:
        self.task("w2/m60/t001.md", depends_on=["w3-routine/m9/t003"])
        self.task("w3-routine/m9/t003.md")
        self.run_guard("start", "w2", session=A)
        self.assertIn("nothing ready", self.stop(A)["reason"])
        (self.repo / ".pm" / "w3-routine" / "m9" / "t003.md").unlink()  # dropped
        self.assertIn("the next pick is w2/m60", self.stop(A)["reason"])

    def test_a_dependency_that_names_nothing_holds_nothing_back(self) -> None:
        self.run_guard("start", "w2", session=A)
        (self.repo / ".pm" / "w5" / "m9" / "t003.md").unlink()  # dropped
        self.assertIn("the next pick is w2/m60", self.stop(A)["reason"])

    def test_milestone_and_note_dependencies_count_too(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.task("w2/m60/t001.md", depends_on=["w5/779", '"w5/m9"'])
        self.task("w5/m9/done/t003.md", status="done")
        (self.repo / ".pm" / "w5" / "m9" / "t003.md").unlink()
        self.assertIn("nothing ready", self.stop(A)["reason"])  # note w5/779 and milestone w5/m9 are open
        (self.repo / ".pm" / "w5" / "779.md").unlink()
        self.assertIn("nothing ready", self.stop(A)["reason"])  # the milestone directory is still open
        done = self.repo / ".pm" / "w5" / "done"
        done.mkdir()
        (self.repo / ".pm" / "w5" / "m9").rename(done / "m9")
        self.assertIn("the next pick is w2/m60", self.stop(A)["reason"])

    def test_a_dependency_on_a_file_that_is_not_a_note_holds_nothing_back(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.task("w2/m60/t001.md", depends_on=["w5/2026-review"])
        (self.repo / ".pm" / "w5" / "2026-review.md").write_text("a source report\n")
        self.assertIn("the next pick is w2/m60", self.stop(A)["reason"])

    def test_one_workable_task_makes_the_milestone_actionable(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.task("w2/m60/t003.md", status="blocked")
        self.assertIn("nothing ready", self.stop(A)["reason"])
        self.task("w2/m60/t004.md")  # no dependencies
        self.assertIn("the next pick is w2/m60", self.stop(A)["reason"])

    def test_a_milestone_with_only_finished_tasks_needs_its_closeout(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.task("w2/m60/t001.md", status="done", depends_on=["w5/m9/t003"])
        self.task("w2/m60/t002.md", status="done")
        self.assertIn("the next pick is w2/m60", self.stop(A)["reason"])

    def test_picks_follow_numeric_order(self) -> None:
        self.board("w2", milestones=["m100", "m9"], notes=["1014.md", "089.md"])
        self.run_guard("start", "w2", session=A)
        self.assertIn("the next pick is w2/m9", self.stop(A)["reason"])
        (self.repo / ".pm" / "w2" / "m9").rmdir()
        (self.repo / ".pm" / "w2" / "m100").rmdir()
        self.assertIn("the next pick is w2/089.md", self.stop(A)["reason"])


GIT_ENV = {
    "GIT_AUTHOR_NAME": "loopx test",
    "GIT_AUTHOR_EMAIL": "loopx@example.invalid",
    "GIT_COMMITTER_NAME": "loopx test",
    "GIT_COMMITTER_EMAIL": "loopx@example.invalid",
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_CONFIG_NOSYSTEM": "1",
}
# Fast timings: polls every few ms instead of minutes.
FAST = ["--min", "0.02", "--max", "0.05"]


class RemoteFixture(unittest.TestCase):
    """A checkout with a real origin, and a second clone that pushes board changes."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        root = pathlib.Path(self._tmp.name)
        self.origin = root / "origin.git"
        self.repo = root / "work"  # the loop's checkout
        self.other = root / "other"  # another worker pushing board changes
        self.git(root, "init", "-q", "--bare", "-b", "main", str(self.origin))
        self.git(root, "clone", "-q", str(self.origin), str(self.other))
        self.write(".pm/w2/README.md", "# w2\n")
        self.write(".pm/w2/done/001.md", "done\n")
        self.push("seed")
        self.git(root, "clone", "-q", str(self.origin), str(self.repo))

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def git(self, cwd: pathlib.Path, *args: str) -> str:
        result = subprocess.run(
            ["git", *args], cwd=cwd, capture_output=True, text=True,
            env={**os.environ, **GIT_ENV}, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def write(self, rel: str, text: str) -> None:
        path = self.other / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def push(self, message: str) -> None:
        self.git(self.other, "add", "-A")
        self.git(self.other, "commit", "-q", "-m", message)
        self.git(self.other, "push", "-q", "origin", "HEAD:main")

    def guard_env(self, session: str | None = None) -> dict:
        env = {k: v for k, v in os.environ.items() if k != "CLAUDE_CODE_SESSION_ID"}
        env.update(GIT_ENV, CLAUDE_PROJECT_DIR=str(self.repo))
        env.update(getattr(self, "extra_env", {}))
        if session is not None:
            env["CLAUDE_CODE_SESSION_ID"] = session
        return env

    def run_guard(self, *args: str, timeout: float = 30, session: str | None = None, payload: dict | None = None):
        return subprocess.run(
            [sys.executable, str(GUARD), *args], capture_output=True, text=True,
            input=json.dumps(payload) if payload is not None else "",
            env=self.guard_env(session), timeout=timeout, check=False,
        )

    def stop(self, session: str) -> dict:
        result = self.run_guard(payload={"session_id": session, "hook_event_name": "Stop"})
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def mark(self, session: str) -> dict:
        return json.loads((self.repo / ".git" / "loopx" / f"{session}.json").read_text())

    def pull(self) -> None:
        self.git(self.repo, "pull", "-q", "--rebase", "origin", "main")

    def local_commit(self, rel: str, text: str, push: bool = True) -> str:
        """A commit made in the loop's own checkout, as a worker would."""
        path = self.repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        self.git(self.repo, "add", "-A")
        self.git(self.repo, "commit", "-q", "-m", f"change {rel}")
        if push:
            self.git(self.repo, "push", "-q", "origin", "HEAD:main")
        return self.git(self.repo, "rev-parse", "HEAD").strip()

    def listener(self) -> dict:
        path = self.repo / ".git" / "loopx" / "wait-w2.state"
        return json.loads(path.read_text()) if path.exists() else {}


class RemoteTest(RemoteFixture):
    """`wait` and `outcome` read origin/main, so these run against a real remote."""

    def test_wait_wakes_when_a_note_lands_on_origin(self) -> None:
        self.write(".pm/w2/007.md", "new note\n")
        self.push("add note")
        result = self.run_guard("wait", "w2", *FAST)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("next pick w2/007.md", result.stdout)
        self.assertNotIn("since", self.listener())
        self.assertNotIn("pid", self.listener())
        # It only reports; the checkout is not touched until the loop pulls.
        self.assertFalse((self.repo / ".pm" / "w2" / "007.md").exists())

    def test_wait_wakes_while_running_and_prefers_milestones(self) -> None:
        proc = subprocess.Popen(
            [sys.executable, str(GUARD), "wait", "w2", *FAST, "--give-up", "20"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            env={**os.environ, **GIT_ENV, "CLAUDE_PROJECT_DIR": str(self.repo)},
        )
        time.sleep(0.3)
        self.assertIsNone(proc.poll(), "wait exited before any work landed")
        self.assertEqual(self.listener().get("pid"), proc.pid)
        self.write(".pm/w2/009.md", "note\n")
        self.write(".pm/w2/m4/README.md", "milestone\n")
        self.push("add work")
        out, err = proc.communicate(timeout=20)
        self.assertEqual(proc.returncode, 0, err)
        self.assertIn("next pick w2/m4", out)

    def test_moves_into_done_or_blocked_do_not_wake(self) -> None:
        self.write(".pm/w2/done/002.md", "done\n")
        self.write(".pm/w2/blocked/m3/README.md", "blocked\n")
        self.write(".pm/w5/010.md", "other workstream\n")
        self.push("unrelated board moves")
        result = self.run_guard("wait", "w2", *FAST, "--chunk", "0.2")
        self.assertEqual(result.returncode, 10, result.stdout + result.stderr)

    def test_chunks_share_one_idle_window_until_it_expires(self) -> None:
        # The chunks use a window they cannot outlast, however slow the machine is.
        first = self.run_guard("wait", "w2", *FAST, "--chunk", "0.1", "--give-up", "600")
        self.assertEqual(first.returncode, 10, first.stderr)
        since = self.listener()["since"]
        self.assertNotIn("pid", self.listener())
        second = self.run_guard("wait", "w2", *FAST, "--chunk", "0.1", "--give-up", "600")
        self.assertEqual(second.returncode, 10, second.stderr)
        self.assertEqual(self.listener()["since"], since)
        time.sleep(0.3)
        final = self.run_guard("wait", "w2", *FAST, "--give-up", "0.2")  # measured from the first chunk
        self.assertEqual(final.returncode, 3, final.stderr)
        self.assertIn("listen window is over", final.stdout)
        self.assertTrue(self.listener()["gave_up"])

    def test_wait_stops_when_fetch_keeps_failing(self) -> None:
        self.git(self.repo, "remote", "set-url", "origin", str(self.origin) + "-missing")
        result = self.run_guard("wait", "w2", *FAST, "--fetch-give-up", "0.3")
        self.assertEqual(result.returncode, 4)
        self.assertIn("has failed for", result.stdout)

    def test_a_fetch_outage_shorter_than_the_limit_does_not_end_the_listener(self) -> None:
        self.git(self.repo, "remote", "set-url", "origin", str(self.origin) + "-missing")
        proc = subprocess.Popen(
            [sys.executable, str(GUARD), "wait", "w2", *FAST, "--fetch-give-up", "30"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=self.guard_env(),
        )
        self.addCleanup(reap, proc)
        time.sleep(0.6)  # dozens of failed polls: the old count-based limit would have quit
        self.assertIsNone(proc.poll(), "the listener gave up during a short outage")
        self.git(self.repo, "remote", "set-url", "origin", str(self.origin))
        self.write(".pm/w2/012.md", "note\n")
        self.push("work lands after the outage")
        out, err = proc.communicate(timeout=20)
        self.assertEqual(proc.returncode, 0, err)
        self.assertIn("next pick w2/012.md", out)

    def test_only_one_listener_runs_per_workstream(self) -> None:
        first = subprocess.Popen(
            [sys.executable, str(GUARD), "wait", "w2", *FAST, "--give-up", "30"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=self.guard_env(),
        )
        self.addCleanup(reap, first)
        time.sleep(0.4)
        second = self.run_guard("wait", "w2", *FAST)
        self.assertEqual(second.returncode, 11, second.stdout + second.stderr)
        self.assertIn("already running", second.stdout)
        self.assertEqual(self.listener().get("pid"), first.pid)  # the first one's state is untouched
        self.assertIsNone(first.poll())

    def test_a_waiting_milestone_does_not_wake_the_listener_until_its_dependency_is_done(self) -> None:
        self.write(".pm/w2/m7/README.md", "milestone\n")
        self.write(".pm/w2/m7/t001.md", task_text("w2/m7/t001.md", depends_on=["w9/m1/t004"]))
        self.write(".pm/w9/m1/t004.md", task_text("w9/m1/t004.md"))
        self.push("a milestone that waits on another queue")
        idle = self.run_guard("wait", "w2", *FAST, "--chunk", "0.2")
        self.assertEqual(idle.returncode, 10, idle.stdout + idle.stderr)
        (self.other / ".pm/w9/m1/done").mkdir()
        self.git(self.other, "mv", ".pm/w9/m1/t004.md", ".pm/w9/m1/done/t004.md")
        self.push("the other queue finishes it")
        woke = self.run_guard("wait", "w2", *FAST)
        self.assertEqual(woke.returncode, 0, woke.stdout + woke.stderr)
        self.assertIn("next pick w2/m7", woke.stdout)

    def test_wait_rejects_bad_arguments(self) -> None:
        self.assertEqual(self.run_guard("wait", "../w2").returncode, 2)
        self.assertEqual(self.run_guard("wait", "w2", "--min").returncode, 2)
        self.assertEqual(self.run_guard("wait", "w2", "--bogus", "1").returncode, 2)

    def outcome(self, item: str) -> dict:
        result = self.run_guard("outcome", "w2", item)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_outcome_reports_where_an_item_sits_on_origin(self) -> None:
        self.write(".pm/w2/m4/README.md", "open\n")
        self.write(".pm/w2/blocked/m3/README.md", "blocked\n")
        self.write(".pm/w2/008-slugged-note.md", "open note\n")
        self.push("board")
        self.assertEqual(self.outcome("m4")["where"], "open")
        self.assertEqual(self.outcome("m3")["where"], "blocked")
        self.assertEqual(self.outcome("001")["where"], "done")
        self.assertEqual(self.outcome("001.md")["where"], "done")
        self.assertEqual(self.outcome("008")["where"], "open")
        self.assertEqual(self.outcome("m9")["where"], "absent")

    def test_outcome_reports_unpushed_and_dirty_checkouts(self) -> None:
        self.write(".pm/w2/m4/README.md", "open\n")
        self.push("board")
        behind = self.outcome("m4")
        self.assertTrue(behind["fetched"])
        # Another loop pushed and origin/main moved ahead: nothing here is unpushed.
        self.assertTrue(behind["pushed"])
        sha = self.local_commit("notes.txt", "local work\n", push=False)
        unpushed = self.outcome("001")
        self.assertFalse(unpushed["pushed"])
        self.assertFalse(unpushed["ok"])
        self.git(self.repo, "pull", "-q", "--rebase", "origin", "main")
        self.git(self.repo, "push", "-q", "origin", "HEAD:main")
        self.assertTrue(self.outcome("001")["pushed"])
        self.assertTrue(self.outcome("001")["ok"])
        self.assertNotEqual(sha, "")
        (self.repo / "scratch.txt").write_text("partial work\n")
        dirty = self.outcome("001")
        self.assertFalse(dirty["clean"])
        self.assertFalse(dirty["ok"])

    def test_outcome_checks_the_commits_a_worker_lists(self) -> None:
        sha = self.local_commit("notes.txt", "shipped\n")
        ok = json.loads(self.run_guard("outcome", "w2", "001", sha[:9]).stdout)
        self.assertTrue(ok["ok"])
        self.assertEqual(ok["missing_commits"], [])
        pushes = json.loads((self.repo / ".git" / "loopx" / "ci-w2.state").read_text())["pushes"]
        self.assertEqual([p["sha"] for p in pushes], [sha])  # remembered for the CI check
        unknown = json.loads(self.run_guard("outcome", "w2", "001", "deadbeef1").stdout)
        self.assertEqual(unknown["missing_commits"], ["deadbeef1"])
        self.assertFalse(unknown["ok"])
        self.assertEqual(self.run_guard("outcome", "w2", "001", "not-a-sha").returncode, 2)

    def test_an_item_still_open_is_never_ok(self) -> None:
        self.write(".pm/w2/m4/README.md", "open\n")
        self.push("board")
        self.pull()
        self.assertFalse(self.outcome("m4")["ok"])

    def test_outcome_verifies_workers_that_have_no_board_item(self) -> None:
        sha = self.local_commit("notes.txt", "routine fix\n")
        result = json.loads(self.run_guard("outcome", "w2", "routine:cli-qa", sha).stdout)
        self.assertEqual((result["item"], result["where"], result["ok"]), ("routine:cli-qa", "n/a", True))
        self.assertTrue(json.loads(self.run_guard("outcome", "w2", "ci:ci-cli").stdout)["ok"])
        self.assertEqual(self.run_guard("outcome", "w2", "routine:../x").returncode, 2)

    def test_a_verified_outcome_clears_the_matching_inflight_mark(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.run_guard("dispatch", "w2/001.md", session=A)
        other = json.loads(self.run_guard("outcome", "w2", "m9", session=A).stdout)
        self.assertFalse(other["settled"])  # a different item: the mark stays
        self.assertIn("inflight", self.mark(A))
        verified = json.loads(self.run_guard("outcome", "w2", "001", session=A).stdout)
        self.assertTrue(verified["ok"])
        self.assertTrue(verified["settled"])
        self.assertNotIn("inflight", self.mark(A))

    def test_outcome_rejects_unsafe_ids(self) -> None:
        self.assertEqual(self.run_guard("outcome", "w2", "../m4").returncode, 2)


class InflightTest(GuardFixture):
    """`dispatch` lets turns end while a background worker runs."""

    def test_inflight_worker_lets_stops_through_until_settled(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.assertIn("in flight", self.run_guard("dispatch", "w2/m53", session=A).stdout)
        for _ in range(30):  # never counted toward the stand-down limit
            self.assertEqual(self.stop(A), {})
        self.assertEqual(self.marks(), [A])
        self.assertIn("settled w2/m53", self.run_guard("settle", session=A).stdout)
        self.assertEqual(self.stop(A)["decision"], "block")

    def test_inflight_belongs_to_the_dispatching_session(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.run_guard("start", "w5", session=B)
        self.run_guard("dispatch", "w2/m53", session=A)
        self.assertEqual(self.stop(A), {})
        self.assertEqual(self.stop(B)["decision"], "block")

    def test_a_lost_worker_expires_and_the_loop_is_held_again(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.run_guard("dispatch", "w2/m53", session=A)
        mark = self.repo / ".git" / "loopx" / f"{A}.json"
        state = json.loads(mark.read_text())
        state["inflight"]["since"] = time.time() - 13 * 3600
        mark.write_text(json.dumps(state))
        self.assertEqual(self.stop(A)["decision"], "block")
        self.assertNotIn("inflight", json.loads(mark.read_text()))

    def test_dispatch_refuses_a_label_nothing_settles(self) -> None:
        self.run_guard("start", "w2", session=A)
        for label in ("m53", "routine-cli-qa", "w2/routine:", "w2/../m4", "w2/ci:CI (cli)"):
            self.assertEqual(self.run_guard("dispatch", label, session=A).returncode, 2, label)
        self.assertNotIn("inflight", self.mark(A))
        self.run_guard("dispatch", "w2/ci:ci-cli", session=A)
        self.assertEqual(self.mark(A)["inflight"]["label"], "ci:ci-cli")

    def test_dispatch_without_a_loop_is_a_no_op(self) -> None:
        self.assertIn("no loop armed", self.run_guard("dispatch", "w2/m53", session=A).stdout)
        self.assertIn("no loop armed", self.run_guard("settle", session=A).stdout)
        self.assertEqual(self.marks(), [])

    def test_the_hook_never_asks_for_a_second_worker(self) -> None:
        # Forgetting `dispatch` used to be answered with "dispatch it to a worker".
        self.run_guard("start", "w2", session=A)
        reason = self.stop(A)["reason"]
        self.assertIn("If a worker for w2/m53 is already running", reason)
        self.assertIn("never launch a second worker", reason)

    def test_a_worker_without_a_board_item_is_released_by_a_timer(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.run_guard("dispatch", "routine:cli-qa", session=A)
        self.assertEqual(self.stop(A), {})
        state = self.mark(A)
        self.assertFalse(state["inflight"]["was_open"])
        state["inflight"]["since"] = time.time() - 4 * 3600
        self.save_mark(A, state)
        reason = self.stop(A)["reason"]
        self.assertIn("routine:cli-qa ran out", reason)
        self.assertNotIn("inflight", self.mark(A))

    def test_an_item_that_was_not_open_at_dispatch_gives_no_board_signal(self) -> None:
        # Reviving a blocked item: its worker's first step moves it into the open tree.
        blocked = self.repo / ".pm" / "w2" / "blocked"
        blocked.mkdir()
        (blocked / "113.md").write_text("blocked note\n")
        self.run_guard("start", "w2", session=A)
        self.run_guard("dispatch", "w2/113", session=A)
        self.assertEqual(self.stop(A), {})  # not "left the open tree": it was never in it

    def test_an_item_gone_without_a_landing_is_lost_after_the_grace_period(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.run_guard("dispatch", "w2/089.md", session=A)
        (self.repo / ".pm" / "w2" / "089.md").unlink()  # the worker moved it, then went quiet
        self.assertEqual(self.stop(A), {})  # still inside the grace period
        state = self.mark(A)
        self.assertIn("gone_since", state["inflight"])
        state["inflight"]["gone_since"] = time.time() - 3600
        self.save_mark(A, state)
        self.assertIn("w2/089.md ran out", self.stop(A)["reason"])


class FinishedWorkerTest(RemoteFixture):
    """The Stop hook sees a worker finish from the board and git, not from `settle`."""

    def setUp(self) -> None:
        super().setUp()
        self.write(".pm/w2/007.md", "a note\n")
        self.write(".pm/w2/008.md", "another note\n")
        self.push("two notes")
        self.pull()
        self.run_guard("start", "w2", session=A)
        self.run_guard("dispatch", "w2/007.md", session=A)

    def test_the_loop_is_held_again_once_the_item_is_landed(self) -> None:
        self.assertEqual(self.stop(A), {})  # the item is still open: the worker is running
        (self.repo / ".pm/w2/done").mkdir(exist_ok=True)
        self.git(self.repo, "mv", ".pm/w2/007.md", ".pm/w2/done/007.md")
        self.assertEqual(self.stop(A), {})  # moved but not committed: still landing
        self.git(self.repo, "commit", "-q", "-m", "close w2/007")
        self.assertEqual(self.stop(A), {})  # committed but not pushed
        self.git(self.repo, "push", "-q", "origin", "HEAD:main")
        decision = self.stop(A)  # nobody ran `settle`
        self.assertEqual(decision["decision"], "block")
        self.assertIn("The worker for w2/007.md is finished", decision["reason"])
        self.assertIn("the next pick is w2/008.md", decision["reason"])
        self.assertNotIn("inflight", self.mark(A))

    def test_another_loop_pushing_meanwhile_does_not_hide_the_finish(self) -> None:
        (self.repo / ".pm/w2/done").mkdir(exist_ok=True)
        self.git(self.repo, "mv", ".pm/w2/007.md", ".pm/w2/done/007.md")
        self.git(self.repo, "commit", "-q", "-m", "close w2/007")
        self.git(self.repo, "push", "-q", "origin", "HEAD:main")
        self.git(self.other, "pull", "-q", "--rebase", "origin", "main")
        self.write("elsewhere.txt", "another queue's push\n")
        self.push("unrelated push")
        self.git(self.repo, "fetch", "-q", "origin", "main")  # origin/main is now ahead of HEAD
        self.assertIn("is finished", self.stop(A)["reason"])


ROUTINES = """# w2 routines

Budget: 2 runs/day

| name | command | every | when | paths |
| --- | --- | --- | --- | --- |
| cli-dead-code | `/rt-dead-code-removal cli` | 24h | changed | cli |
| dashboard-flaky | `/rt-flaky-test-fixer dashboard` | 3d | changed | dashboard |
"""


class RoutineTest(RemoteFixture):
    """Routine scheduling reads origin/main and keeps its state in .git/loopx/."""

    def setUp(self) -> None:
        super().setUp()
        self.write("cli/app.py", "print(1)\n")
        self.write("dashboard/app.ts", "1\n")
        self.write(".pm/w2/routine/README.md", ROUTINES)
        self.push("routines")

    def due(self) -> dict:
        result = self.run_guard("routine-due", "w2")
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def done(self, name: str, result: str):
        return self.run_guard("routine-done", "w2", name, result)

    def state(self) -> dict:
        return json.loads((self.repo / ".git" / "loopx" / "routine-w2.state").read_text())

    def save(self, state: dict) -> None:
        (self.repo / ".git" / "loopx" / "routine-w2.state").write_text(json.dumps(state))

    def fetch(self) -> None:
        self.git(self.repo, "fetch", "-q", "origin", "main")

    def schedule(self, table: str, budget: str = "") -> None:
        header = "| name | command | every | when | paths |\n| --- | --- | --- | --- | --- |\n"
        self.write(".pm/w2/routine/README.md", budget + header + table)
        self.push("schedule")
        self.fetch()

    def test_never_run_routines_are_due_in_list_order(self) -> None:
        self.fetch()
        self.assertEqual(self.due()["due"], {
            "name": "cli-dead-code", "command": "/rt-dead-code-removal cli",
            "when": "changed", "paths": ["cli"], "interval_hours": 24.0,
        })
        self.done("cli-dead-code", "empty")
        self.assertEqual(self.due()["due"]["name"], "dashboard-flaky")

    def test_any_command_is_a_routine(self) -> None:
        self.schedule(
            "| links | python3 scripts/check-links.py --fix | 1d | | |\n"
            "| triage | Read open CI failures and file each as an inbox note | 2d | always | |\n"
            "| simplify | `/simplify` | 1w | changed | |\n"
        )
        reply = self.due()
        self.assertEqual(reply["problems"], [])
        self.assertEqual(reply["due"]["command"], "python3 scripts/check-links.py --fix")
        self.assertEqual(reply["due"]["when"], "always")
        self.done("links", "empty")
        self.assertEqual(self.due()["due"]["command"], "Read open CI failures and file each as an inbox note")

    def test_a_ran_routine_waits_for_its_interval_and_a_path_change(self) -> None:
        self.fetch()
        self.done("cli-dead-code", "found")
        self.done("dashboard-flaky", "found")
        self.assertIsNone(self.due()["due"])
        # Interval elapsed, but cli/ has not changed: still not due.
        state = self.state()
        for entry in state["routines"].values():
            entry["last_run"] -= 4 * 86400
        state["runs"] = []
        self.save(state)
        reply = self.due()
        self.assertIsNone(reply["due"])
        self.assertIn("no change since", reply["reason"])
        # A commit outside cli/ does not count; one inside does.
        self.write("mobile/app.ts", "1\n")
        self.push("mobile change")
        self.fetch()
        self.assertIsNone(self.due()["due"])
        self.write("cli/app.py", "print(2)\n")
        self.push("cli change")
        self.fetch()
        self.assertEqual(self.due()["due"]["name"], "cli-dead-code")

    def test_a_changed_row_without_paths_waits_for_any_commit(self) -> None:
        self.schedule("| any | /simplify | 1m | changed | |\n")
        self.done("any", "found")
        state = self.state()
        state["routines"]["any"]["last_run"] -= 120
        self.save(state)
        self.assertIsNone(self.due()["due"])
        self.write("mobile/app.ts", "2\n")
        self.push("any change")
        self.fetch()
        self.assertEqual(self.due()["due"]["name"], "any")

    def test_empty_runs_double_the_interval_and_a_find_resets_it(self) -> None:
        self.fetch()
        key = "cli-dead-code"
        self.done(key, "empty")
        self.assertEqual(self.state()["routines"][key]["interval"], 2 * 86400)
        self.done(key, "empty")
        self.assertEqual(self.state()["routines"][key]["interval"], 4 * 86400)
        self.assertEqual(self.state()["routines"][key]["empty_runs"], 2)
        for _ in range(6):
            self.done(key, "empty")
        self.assertEqual(self.state()["routines"][key]["interval"], 14 * 86400)  # capped
        self.done(key, "found")
        self.assertEqual(self.state()["routines"][key]["interval"], 86400)
        self.assertEqual(self.state()["routines"][key]["empty_runs"], 0)

    def test_the_daily_budget_stops_further_runs(self) -> None:
        self.fetch()
        self.done("cli-dead-code", "found")
        self.done("dashboard-flaky", "found")
        state = self.state()
        for entry in state["routines"].values():
            entry["last_run"] -= 4 * 86400
            entry["last_sha"] = ""
        self.save(state)
        reply = self.due()
        self.assertIsNone(reply["due"])
        self.assertIn("budget of 2", reply["reason"])

    def test_wait_exits_5_for_a_due_routine_and_board_work_comes_first(self) -> None:
        result = self.run_guard("wait", "w2", *FAST)
        self.assertEqual(result.returncode, 5, result.stdout + result.stderr)
        self.assertIn("cli-dead-code (/rt-dead-code-removal cli)", result.stdout)
        self.assertNotIn("since", self.listener())
        self.write(".pm/w2/011.md", "note\n")
        self.push("board work")
        result = self.run_guard("wait", "w2", *FAST)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_wait_idles_once_every_routine_is_waiting(self) -> None:
        self.fetch()
        self.done("cli-dead-code", "found")
        self.done("dashboard-flaky", "found")
        result = self.run_guard("wait", "w2", *FAST, "--chunk", "0.2")
        self.assertEqual(result.returncode, 10, result.stdout + result.stderr)

    def test_bad_rows_are_reported_and_skipped(self) -> None:
        self.schedule(
            "| Bad_Name | /x | 24h | | |\n"
            "| often | /x | often | | |\n"
            "| nocmd |  | 1d | | |\n"
            "| gone | /x | 1d | changed | nowhere |\n"
            "| escape | /x | 1d | changed | ../etc |\n"
            "| short | /x |\n"
            "| twice | /x | 1d | | |\n"
            "| twice | /y | 1d | | |\n"
        )
        reply = self.due()
        problems = " ".join(reply["problems"])
        self.assertIn("'Bad_Name' is not a routine name", problems)
        self.assertIn("'often' is not an interval", problems)
        self.assertIn("nocmd: no command", problems)
        self.assertIn("gone: no nowhere on origin/main", problems)
        self.assertIn("escape: paths must be repository-relative", problems)
        self.assertIn("'short': a row needs name, command, and every", problems)
        self.assertIn("twice: listed twice", problems)
        self.assertEqual(reply["due"]["name"], "twice")  # the first copy still runs

    def test_no_routine_list_means_nothing_due(self) -> None:
        self.git(self.other, "rm", "-q", "-r", ".pm/w2/routine")
        self.git(self.other, "commit", "-q", "-m", "no routines")
        self.git(self.other, "push", "-q", "origin", "HEAD:main")
        self.fetch()
        self.assertEqual(self.due(), {"due": None, "reason": "no routine list", "problems": [], "next_in": None})

    def test_always_rows_run_on_a_fixed_cadence_without_a_change_gate(self) -> None:
        self.schedule("| cli-qa | /qa-find-bugs-cli w2 LAND=1 | 30m | always | cli |\n", budget="Budget: 48 runs/day\n\n")
        self.assertEqual(self.due()["due"], {
            "name": "cli-qa", "command": "/qa-find-bugs-cli w2 LAND=1",
            "when": "always", "paths": ["cli"], "interval_hours": 0.5,
        })
        for _ in range(3):  # empty runs never back off
            self.done("cli-qa", "empty")
            self.assertEqual(self.state()["routines"]["cli-qa"]["interval"], 1800)
        self.assertIsNone(self.due()["due"])  # ran just now
        state = self.state()
        state["routines"]["cli-qa"]["last_run"] -= 1801
        self.save(state)
        # Nothing under cli/ changed since the last run, yet it is due again.
        self.assertEqual(self.due()["due"]["name"], "cli-qa")

    def test_a_row_without_when_runs_on_its_schedule(self) -> None:
        self.schedule("| cli-qa | /qa-find-bugs-cli w2 LAND=1 | 30m |\n")
        self.assertEqual(self.due()["due"]["when"], "always")
        self.done("cli-qa", "empty")
        reply = self.due()
        self.assertIsNone(reply["due"])
        self.assertAlmostEqual(reply["next_in"], 1800, delta=60)
        self.assertEqual(self.state()["routines"]["cli-qa"]["interval"], 1800)  # no backoff

    def test_wait_wakes_on_the_routine_schedule_not_the_backed_off_poll(self) -> None:
        self.schedule("| cli-qa | /qa-find-bugs-cli w2 LAND=1 | 0.03m | always |\n")  # due 1.8 s after a run
        self.done("cli-qa", "empty")
        started = time.time()
        # The board poll alone would not look again for 20 s.
        result = self.run_guard("wait", "w2", "--min", "20", "--max", "20", "--give-up", "60")
        self.assertEqual(result.returncode, 5, result.stdout + result.stderr)
        self.assertLess(time.time() - started, 10)

    def test_a_scheduled_routine_outlasts_the_idle_limit(self) -> None:
        self.schedule("| cli-qa | /qa-find-bugs-cli w2 LAND=1 | 0.03m | always |\n")
        self.done("cli-qa", "empty")
        result = self.run_guard("wait", "w2", "--min", "20", "--max", "20", "--give-up", "0.1")
        self.assertEqual(result.returncode, 5, result.stdout + result.stderr)

    def test_board_work_wins_over_a_due_routine(self) -> None:
        self.schedule("| cli-qa | /qa-find-bugs-cli w2 LAND=1 | 30m | always |\n")
        self.assertIsNotNone(self.due()["due"])
        self.write(".pm/w2/m9/README.md", "milestone\n")
        self.push("board work")
        result = self.run_guard("wait", "w2", *FAST)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("next pick w2/m9", result.stdout)

    def test_a_spent_budget_says_when_it_frees_up(self) -> None:
        self.schedule("| cli-qa | /qa-find-bugs-cli w2 LAND=1 | 1m |\n", budget="Budget: 1 runs/day\n\n")
        self.done("cli-qa", "found")
        reply = self.due()
        self.assertIn("budget of 1", reply["reason"])
        self.assertAlmostEqual(reply["next_in"], 86400, delta=60)

    def test_rejects_an_unknown_when(self) -> None:
        self.schedule("| cli-dead-code | /rt-dead-code-removal cli | 1d | sometimes |\n")
        self.assertIn("when must be changed or always", " ".join(self.due()["problems"]))

    def test_three_failed_runs_drop_a_routine_to_one_try_a_day(self) -> None:
        self.schedule("| cli-qa | `/qa-find-bugs-cli w2 LAND=1` | 30m | always | cli |\n", budget="Budget: 48 runs/day\n\n")
        for count in (1, 2):
            out = self.done("cli-qa", "failed").stdout
            self.assertNotIn("/pm add", out)
            entry = self.state()["routines"]["cli-qa"]
            self.assertEqual((entry["failures"], entry["interval"]), (count, 1800))  # still on its cadence
        third = self.done("cli-qa", "failed").stdout
        self.assertIn("failed 3 runs in a row", third)
        self.assertIn("/pm add", third)  # one note, when the pause starts
        self.assertEqual(self.state()["routines"]["cli-qa"]["interval"], 86400)
        reply = self.due()
        self.assertIsNone(reply["due"])
        self.assertAlmostEqual(reply["next_in"], 86400, delta=60)
        self.assertNotIn("/pm add", self.done("cli-qa", "failed").stdout)  # not a note per failure
        # A day later it is tried again, and one good run restores the schedule.
        state = self.state()
        state["routines"]["cli-qa"]["last_run"] -= 86401
        self.save(state)
        self.assertEqual(self.due()["due"]["name"], "cli-qa")
        self.done("cli-qa", "empty")
        entry = self.state()["routines"]["cli-qa"]
        self.assertEqual((entry["failures"], entry["interval"]), (0, 1800))

    def test_a_failed_run_does_not_move_a_changed_rows_gate(self) -> None:
        self.fetch()
        self.done("cli-dead-code", "found")
        entry = self.state()["routines"]["cli-dead-code"]
        self.write("cli/app.py", "print(2)\n")
        self.push("cli change")
        self.fetch()
        self.done("cli-dead-code", "failed")  # it never looked at the new commit
        after = self.state()["routines"]["cli-dead-code"]
        self.assertEqual(after["last_sha"], entry["last_sha"])
        self.assertEqual(after["interval"], entry["interval"])  # no backoff either

    def test_recording_a_routine_run_clears_its_inflight_mark(self) -> None:
        self.fetch()
        self.run_guard("start", "w2", session=A)
        self.run_guard("dispatch", "routine:cli-dead-code", session=A)
        self.run_guard("routine-done", "w2", "cli-dead-code", "empty", session=A)
        self.assertNotIn("inflight", self.mark(A))

    def test_a_routine_dispatched_under_its_workstream_still_settles(self) -> None:
        # `dispatch w3-routine/routine:dashboard-qa` used to be marked as written; `routine-done`
        # settles `routine:dashboard-qa`, so the mark stayed until its timer ran out.
        self.fetch()
        self.run_guard("start", "w2", session=A)
        said = self.run_guard("dispatch", "w2/routine:cli-dead-code", session=A).stdout
        self.assertIn("as routine:cli-dead-code", said)
        self.assertEqual(self.mark(A)["inflight"]["label"], "routine:cli-dead-code")
        self.run_guard("routine-done", "w2", "cli-dead-code", "empty", session=A)
        self.assertNotIn("inflight", self.mark(A))

    def test_routine_done_rejects_unlisted_or_malformed_runs(self) -> None:
        self.fetch()
        self.assertEqual(self.done("not-listed", "found").returncode, 2)
        self.assertEqual(self.done("cli-dead-code", "maybe").returncode, 2)
        self.assertEqual(self.done("../x", "found").returncode, 2)
        self.assertEqual(self.run_guard("routine-done", "w2", "rt-dead-code-removal", "cli", "found").returncode, 2)


class BoardTest(RemoteFixture):
    """`board` hands the orchestrator the facts for a pick in one call."""

    def setUp(self) -> None:
        super().setUp()
        self.write(".pm/w2/m4/README.md", "milestone\n")
        self.write(".pm/w2/m7/README.md", "milestone\n")
        self.write(".pm/w2/m7/t001.md", task_text("w2/m7/t001.md", depends_on=["w2/m4"]))
        self.write(".pm/w2/010.md", "note\n")
        self.write(".pm/w2/blocked/113.md", "blocked: needs an upstream release\n")
        self.write(".pm/w2/blocked/m3/README.md", "blocked milestone\n")
        self.push("board")
        self.pull()

    def board(self, workstream: str = "w2") -> dict:
        result = self.run_guard("board", workstream)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_lists_ready_and_waiting_items_and_the_default_next(self) -> None:
        facts = self.board()
        self.assertEqual(facts["ready"], ["m4", "010.md"])
        self.assertEqual(facts["waiting"], {"m7": ["w2/m4"]})
        self.assertEqual(facts["next"], "w2/m4")
        self.assertEqual(facts["ci"]["checked"], False)  # nothing pushed by this loop yet

    def test_blocked_items_are_listed_once_then_only_when_they_change(self) -> None:
        self.assertEqual(self.board()["blocked"], {"review": ["113.md", "m3"], "unchanged": 0})
        self.assertEqual(self.board()["blocked"], {"review": [], "unchanged": 2})
        self.write(".pm/w2/blocked/113.md", "blocked: the release shipped, unblock condition holds\n")
        self.push("the owner updates a blocker")
        self.pull()
        self.assertEqual(self.board()["blocked"], {"review": ["113.md"], "unchanged": 1})
        self.run_guard("start", "w2")  # a new run reviews every blocked item once
        self.assertEqual(self.board()["blocked"]["review"], ["113.md", "m3"])

    def test_files_beside_the_notes_are_neither_ready_nor_blocked(self) -> None:
        self.write(".pm/w3/README.md", "# w3\n")
        self.write(".pm/w3/001.md", "note\n")
        self.write(".pm/w3/report.md", "the source report the notes came from\n")
        self.write(".pm/w3/DO_NOT_DO.md", "never this\n")
        self.write(".pm/w3/blocked/002.md", "blocked: needs the owner\n")
        self.write(".pm/w3/blocked/report.md", "evidence for 002\n")
        self.push("a workstream with its source report")
        self.pull()
        facts = self.board("w3")
        self.assertEqual((facts["ready"], facts["next"]), (["001.md"], "w3/001.md"))
        self.assertEqual(facts["blocked"], {"review": ["002.md"], "unchanged": 0})

    def test_a_note_past_999_is_still_a_note(self) -> None:
        self.write(".pm/w2/1000.md", "note\n")
        self.push("note 1000")
        self.pull()
        self.assertEqual(self.board()["ready"], ["m4", "010.md", "1000.md"])

    def test_a_due_routine_is_next_only_when_nothing_is_ready(self) -> None:
        self.write(".pm/w2/routine/README.md", "| name | command | every |\n| --- | --- | --- |\n| cli-qa | `/qa-find-bugs-cli w2 LAND=1` | 30m |\n")
        self.push("a routine")
        self.pull()
        facts = self.board()
        self.assertEqual(facts["next"], "w2/m4")  # board work first
        self.assertEqual(facts["routine"]["due"]["name"], "cli-qa")
        for path in (".pm/w2/m4", ".pm/w2/m7", ".pm/w2/010.md"):
            self.git(self.other, "rm", "-q", "-r", path)
        self.push("drain the board")
        self.pull()
        self.assertEqual(self.board()["next"], "routine:cli-qa")
        self.run_guard("routine-done", "w2", "cli-qa", "empty")
        self.assertIsNone(self.board()["next"])  # nothing to do: listen


FAKE_GH = """#!/usr/bin/env python3
import json, os, pathlib, re, sys
here = pathlib.Path(os.environ["FAKE_GH_DIR"])
here.joinpath("calls").open("a").write(" ".join(sys.argv[1:]) + "\\n")
if sys.argv[1:2] == ["api"]:
    # One run attempt's jobs, projected as the guard's --jq asks.
    found = re.search(r"/runs/(\\d+)/attempts/(\\d+)/jobs", " ".join(sys.argv))
    jobs = here / ("jobs-%s-%s.json" % found.groups()) if found else None
    if jobs is None or not jobs.exists():
        sys.stderr.write("gh: Not Found (HTTP 404)\\n")
        sys.exit(1)
    for job in json.loads(jobs.read_text()):
        steps, runner = len(job.get("steps") or []), job.get("runner_name") or ""
        print(json.dumps({"name": job["name"], "conclusion": job["conclusion"], "steps": steps, "runner": runner}))
    sys.exit(0)
runs = here / "runs.json"
if not runs.exists():
    sys.stderr.write("gh: not signed in\\n")
    sys.exit(1)
sys.stdout.write(runs.read_text())
"""

RETRY_WORKFLOW = GUARD.parent.parent / ".github" / "workflows" / "ci-cli-runner-retry.yml"


def job(name: str, conclusion: str, started: bool = True) -> dict:
    """A job as GitHub's REST API lists it: one never given a runner has no steps and no runner name."""
    return {
        "name": name, "conclusion": conclusion,
        "steps": [{"name": "Set up job", "conclusion": conclusion}] if started else [],
        "runner_name": "GitHub Actions 7" if started else None,
    }


# The w1/510 outage: macOS legs cancelled after 15 minutes without ever getting a runner.
STARVED = [
    job("cli", "success"),
    job("installation / macos-latest Python 3.12 sdist", "cancelled", started=False),
    job("installation / Homebrew (macos-latest)", "cancelled", started=False),
    job("publish", "skipped", started=False),
]


class CITest(RemoteFixture):
    """The loop reads CI for its own pushes, through `gh`, and only reports red it caused."""

    def setUp(self) -> None:
        super().setUp()
        self.gh_dir = pathlib.Path(self._tmp.name) / "fake-gh"
        self.gh_dir.mkdir()
        gh = self.gh_dir / "gh"
        gh.write_text(FAKE_GH)
        gh.chmod(0o755)
        self.extra_env = {"PATH": f"{self.gh_dir}{os.pathsep}{os.environ['PATH']}", "FAKE_GH_DIR": str(self.gh_dir)}
        self.theirs = self.git(self.repo, "rev-parse", "HEAD").strip()  # someone else's commit
        self.ours = self.local_commit("cli/app.py", "print(1)\n")
        self.clock = 0

    def run_on(self, workflow: str, sha: str, conclusion: str | None, jobs: list | None = None) -> dict:
        """A run; a failed one has a job that started and failed unless JOBS says otherwise."""
        self.clock += 1
        run = {
            "databaseId": 1000 + self.clock, "workflowName": workflow, "headSha": sha,
            "status": "completed" if conclusion else "in_progress", "conclusion": conclusion or "", "attempt": 1,
            "createdAt": f"2026-11-14T10:{self.clock:02d}:00Z", "url": f"https://example.invalid/runs/{1000 + self.clock}",
        }
        if conclusion == "failure":
            self.jobs_say(run, jobs if jobs is not None else [job("cli", "failure")])
        return run

    def jobs_say(self, run: dict, jobs: list) -> None:
        (self.gh_dir / f"jobs-{run['databaseId']}-{run['attempt']}.json").write_text(json.dumps(jobs))

    def own(self, owned: dict) -> None:
        """Owned workflows as a guard from before starved runs were told apart recorded them."""
        path = self.repo / ".git" / "loopx" / "ci-w2.state"
        path.write_text(json.dumps({**json.loads(path.read_text()), "owned": owned}))

    def gh_says(self, *runs: dict) -> None:
        (self.gh_dir / "runs.json").write_text(json.dumps(list(reversed(runs))))  # gh lists newest first

    def gh_calls(self) -> int:
        calls = self.gh_dir / "calls"
        return len(calls.read_text().splitlines()) if calls.exists() else 0

    def pushed(self, *shas: str) -> None:
        result = json.loads(self.run_guard("outcome", "w2", "routine:cli-qa", *shas).stdout)
        self.assertTrue(result["ok"], result)

    def ci(self) -> dict:
        return json.loads(self.run_guard("board", "w2").stdout)["ci"]

    def test_gh_is_not_called_until_the_loop_has_pushed_something(self) -> None:
        self.gh_says(self.run_on("CI (cli)", self.ours, "failure"))
        ci = self.ci()
        self.assertEqual((ci["checked"], ci["own_failures"]), (False, []))
        self.assertEqual(self.gh_calls(), 0)

    def test_a_workflow_our_push_turned_red_is_reported_once(self) -> None:
        self.pushed(self.ours)
        self.gh_says(self.run_on("CI (cli)", self.theirs, "success"), self.run_on("CI (cli)", self.ours, "failure"))
        facts = json.loads(self.run_guard("board", "w2").stdout)
        failure = facts["ci"]["own_failures"][0]
        self.assertEqual((failure["workflow"], failure["label"], failure["attempt"]), ("CI (cli)", "ci:ci-cli", 1))
        self.assertEqual(failure["since"], self.ours[:9])
        self.assertEqual(facts["next"], "ci:ci-cli")  # ahead of any board item
        again = self.ci()
        self.assertEqual(again["own_failures"], [])  # reported once
        self.assertEqual(again["still_red"], ["CI (cli)"])  # but not forgotten

    def test_red_that_started_on_someone_elses_commit_is_not_ours(self) -> None:
        self.pushed(self.ours)
        self.gh_says(self.run_on("CI (cli)", self.theirs, "failure"), self.run_on("CI (cli)", self.ours, "failure"))
        ci = self.ci()
        self.assertTrue(ci["checked"])
        self.assertEqual((ci["own_failures"], ci["still_red"]), ([], []))

    def test_cancelled_and_running_runs_are_not_verdicts(self) -> None:
        self.pushed(self.ours)
        self.gh_says(
            self.run_on("CI (cli)", self.theirs, "success"),
            self.run_on("CI (cli)", self.ours, "cancelled"),
            self.run_on("CI (dashboard)", self.ours, None),
        )
        ci = self.ci()
        self.assertEqual(ci["own_failures"], [])
        self.assertEqual(ci["pending"], 1)

    def test_a_failed_fix_is_reported_again_and_a_passing_one_ends_it(self) -> None:
        self.pushed(self.ours)
        history = [self.run_on("CI (cli)", self.theirs, "success"), self.run_on("CI (cli)", self.ours, "failure")]
        self.gh_says(*history)
        self.assertEqual(len(self.ci()["own_failures"]), 1)
        # Someone else pushes while it is red: still ours, but nothing new to report.
        history.append(self.run_on("CI (cli)", "f" * 40, "failure"))
        self.gh_says(*history)
        self.assertEqual(self.ci()["own_failures"], [])
        fix = self.local_commit("cli/app.py", "print(2)\n")
        self.pushed(fix)
        history.append(self.run_on("CI (cli)", fix, "failure"))
        self.gh_says(*history)
        second = self.ci()["own_failures"]
        self.assertEqual((len(second), second[0]["attempt"], second[0]["since"]), (1, 2, self.ours[:9]))
        history.append(self.run_on("CI full (cli)", "e" * 40, "success"))
        self.gh_says(*history)
        green = self.ci()
        self.assertEqual((green["own_failures"], green["still_red"]), ([], []))

    def test_a_pass_on_someone_elses_commit_does_not_hide_our_selected_red(self) -> None:
        """`CI (cli)` runs only the tests a push affects: another push's pass may never have run ours."""
        self.pushed(self.ours)
        history = [
            self.run_on("CI (cli)", self.theirs, "success"),
            self.run_on("CI (cli)", self.ours, "failure"),
            self.run_on("CI (cli)", "f" * 40, "success"),
        ]
        self.gh_says(*history)
        self.assertEqual([f["since"] for f in self.ci()["own_failures"]], [self.ours[:9]])
        history.append(self.run_on("CI full (cli)", "e" * 40, "success"))
        self.gh_says(*history)
        self.assertEqual(self.ci()["still_red"], [])

    def test_a_red_full_run_is_ours_when_our_commit_is_in_its_batch(self) -> None:
        self.pushed(self.ours)
        tip = self.local_commit("docs/other.md", "x\n")  # someone else's, on top of ours
        history = [self.run_on("CI full (cli)", self.theirs, "success"), self.run_on("CI full (cli)", tip, "failure")]
        self.gh_says(*history)
        first = self.ci()["own_failures"]
        self.assertEqual([(f["workflow"], f["attempt"], f["since"]) for f in first], [("CI full (cli)", 1, tip[:9])])
        # The next scheduled run is still red with nothing new of ours in it: not another attempt.
        history.append(self.run_on("CI full (cli)", self.local_commit("docs/other.md", "y\n"), "failure"))
        self.gh_says(*history)
        self.assertEqual(self.ci()["own_failures"], [])
        fix = self.local_commit("cli/app.py", "print(2)\n")
        self.pushed(fix)
        history.append(self.run_on("CI full (cli)", fix, "failure"))
        self.gh_says(*history)
        self.assertEqual([f["attempt"] for f in self.ci()["own_failures"]], [2])

    def test_a_red_full_run_is_not_ours_without_our_paths_or_after_a_pass(self) -> None:
        self.pushed(self.ours)
        tip = self.local_commit("docs/other.md", "x\n")
        self.gh_says(
            self.run_on("CI full (dashboard)", self.theirs, "success"),
            self.run_on("CI full (dashboard)", tip, "failure"),  # ours touched only cli/
            self.run_on("CI full (cli)", self.ours, "success"),
            self.run_on("CI full (cli)", tip, "failure"),  # ours had already passed
        )
        ci = self.ci()
        self.assertEqual((ci["own_failures"], ci["still_red"]), ([], []))

    def test_without_a_working_gh_the_check_is_skipped_and_says_so(self) -> None:
        self.pushed(self.ours)  # no runs.json: the fake gh exits 1, as when not signed in
        ci = self.ci()
        self.assertFalse(ci["checked"])
        self.assertIn("CI was not checked", ci["reason"])
        self.assertEqual(self.gh_calls(), 1)

    def test_the_listener_wakes_for_an_own_failure_until_board_has_reported_it(self) -> None:
        self.pushed(self.ours)
        self.gh_says(self.run_on("CI (cli)", self.theirs, "success"), self.run_on("CI (cli)", self.ours, "failure"))
        woke = self.run_guard("wait", "w2", *FAST)
        self.assertEqual(woke.returncode, 6, woke.stdout + woke.stderr)
        self.assertIn("CI (cli)", woke.stdout)
        self.assertEqual(self.run_guard("wait", "w2", *FAST).returncode, 6)  # waiting does not consume it
        self.assertEqual(len(self.ci()["own_failures"]), 1)  # board reports it
        idle = self.run_guard("wait", "w2", *FAST, "--chunk", "0.2")
        self.assertEqual(idle.returncode, 10, idle.stdout + idle.stderr)

    def test_a_run_whose_failed_jobs_never_got_a_runner_is_starved_not_failed(self) -> None:
        self.pushed(self.ours)
        base, starved = self.run_on("CI (cli)", self.theirs, "success"), self.run_on("CI (cli)", self.ours, "failure", jobs=STARVED)
        self.gh_says(base, starved)
        facts = json.loads(self.run_guard("board", "w2").stdout)
        self.assertEqual((facts["ci"]["own_failures"], facts["ci"]["still_red"], facts["next"]), ([], [], None))
        listed = {
            "workflow": "CI (cli)", "run": starved["databaseId"], "url": starved["url"], "sha": self.ours[:9],
            "jobs": ["installation / macos-latest Python 3.12 sdist", "installation / Homebrew (macos-latest)"],
        }
        self.assertEqual(facts["ci"]["starved"], [listed])
        # The guard reads the jobs exactly as the runner-retry workflow does, so both call the same runs starved.
        projection = re.search(r"--jq '([^']+)'", RETRY_WORKFLOW.read_text()).group(1)
        self.assertIn(f"--jq {projection}", (self.gh_dir / "calls").read_text())
        self.assertEqual(self.run_guard("wait", "w2", *FAST, "--chunk", "0.2").returncode, 10)  # no wake-up
        calls = self.gh_calls()
        self.assertEqual(self.ci()["starved"], [listed])  # listed until a later run passes,
        self.assertEqual(self.gh_calls(), calls + 1)  # with its jobs read only once
        self.gh_says(base, starved, self.run_on("CI full (cli)", "e" * 40, "success"))
        self.assertEqual(self.ci()["starved"], [])

    def test_a_job_that_started_or_got_a_runner_keeps_the_run_a_failure(self) -> None:
        self.pushed(self.ours)
        cases = {
            "starved legs beside a real failure": [*STARVED, job("installation / ubuntu-latest", "failure")],
            "cancelled after it started": [job("cli", "cancelled")],
            "cancelled with a runner": [{**job("cli", "cancelled", started=False), "runner_name": "GitHub Actions 9"}],
            "failed before any step": [job("cli", "failure", started=False)],
            "no job failed": [job("cli", "success")],
        }
        runs = []
        for case, jobs in cases.items():
            runs += [self.run_on(case, self.theirs, "success"), self.run_on(case, self.ours, "failure", jobs=jobs)]
        self.gh_says(*runs)
        ci = self.ci()
        self.assertEqual(sorted(f["workflow"] for f in ci["own_failures"]), sorted(cases))
        self.assertEqual(ci["starved"], [])

    def test_a_starved_fix_neither_counts_as_an_attempt_nor_ends_the_red(self) -> None:
        self.pushed(self.ours)
        history = [self.run_on("CI (cli)", self.theirs, "success"), self.run_on("CI (cli)", self.ours, "failure")]
        self.gh_says(*history)
        self.assertEqual(self.ci()["own_failures"][0]["attempt"], 1)
        fix = self.local_commit("cli/app.py", "print(2)\n")
        self.pushed(fix)
        history.append(self.run_on("CI (cli)", fix, "failure", jobs=STARVED))
        self.gh_says(*history)
        ci = self.ci()
        self.assertEqual((ci["own_failures"], ci["still_red"]), ([], ["CI (cli)"]))
        self.assertEqual([s["sha"] for s in ci["starved"]], [fix[:9]])
        again = self.local_commit("cli/app.py", "print(3)\n")
        self.pushed(again)
        history.append(self.run_on("CI (cli)", again, "failure"))
        self.gh_says(*history)
        second = self.ci()["own_failures"]
        self.assertEqual((second[0]["attempt"], second[0]["since"]), (2, self.ours[:9]))

    def test_red_after_someone_elses_starved_run_begins_at_our_real_failure(self) -> None:
        self.pushed(self.ours)
        self.gh_says(
            self.run_on("CI (cli)", self.theirs, "success"),
            self.run_on("CI (cli)", "f" * 40, "failure", jobs=STARVED),
            self.run_on("CI (cli)", self.ours, "failure"),
        )
        ci = self.ci()
        self.assertEqual([f["since"] for f in ci["own_failures"]], [self.ours[:9]])
        self.assertEqual(ci["starved"], [])  # only this loop's starved runs are listed

    def test_a_rerun_that_fails_for_real_is_a_failure(self) -> None:
        self.pushed(self.ours)
        base, starved = self.run_on("CI (cli)", self.theirs, "success"), self.run_on("CI (cli)", self.ours, "failure", jobs=STARVED)
        self.gh_says(base, starved)
        self.assertEqual(len(self.ci()["starved"]), 1)
        rerun = {**starved, "attempt": 2}  # the runner-retry workflow re-ran the cancelled legs
        self.jobs_say(rerun, [job("cli", "success"), job("installation / macos-latest Python 3.12 sdist", "failure")])
        self.gh_says(base, rerun)
        ci = self.ci()
        self.assertEqual(([f["run"] for f in ci["own_failures"]], ci["starved"]), ([starved["databaseId"]], []))

    def test_a_run_whose_jobs_cannot_be_read_counts_as_failed(self) -> None:
        self.pushed(self.ours)
        base, failed = self.run_on("CI (cli)", self.theirs, "success"), self.run_on("CI (cli)", self.ours, "failure", jobs=STARVED)
        (self.gh_dir / f"jobs-{failed['databaseId']}-1.json").unlink()
        self.gh_says(base, failed)
        self.assertEqual(len(self.ci()["own_failures"]), 1)
        calls = self.gh_calls()
        self.ci()
        self.assertEqual(self.gh_calls(), calls + 2)  # no answer was cached: the jobs are asked for again

    def test_state_that_counted_starved_runs_is_corrected(self) -> None:
        """A guard from before this distinction recorded starved runs as own failures and attempts."""
        self.pushed(self.ours)
        fix = self.local_commit("cli/app.py", "print(2)\n")
        self.pushed(fix)
        history = [
            self.run_on("CI (cli)", self.theirs, "success"),
            self.run_on("CI (cli)", self.ours, "failure", jobs=STARVED),
            self.run_on("CI (cli)", fix, "failure", jobs=STARVED),
        ]
        self.own({"CI (cli)": {"since": self.ours, "reported": [r["databaseId"] for r in history[1:]], "at": time.time()}})
        history.append(self.run_on("CI (cli)", "f" * 40, "failure"))  # then a real failure that is not ours
        self.gh_says(*history)
        ci = self.ci()
        self.assertEqual((ci["own_failures"], ci["still_red"]), ([], []))  # its red began on a starved run
        # A real red streak keeps its entry, but its starved runs stop counting as attempts.
        history = [self.run_on("CI (cli)", self.theirs, "success"), self.run_on("CI (cli)", self.ours, "failure")]
        history.append(self.run_on("CI (cli)", fix, "failure", jobs=STARVED))
        self.own({"CI (cli)": {"since": self.ours, "reported": [r["databaseId"] for r in history[1:]], "at": time.time()}})
        again = self.local_commit("cli/app.py", "print(3)\n")
        self.pushed(again)
        history.append(self.run_on("CI (cli)", again, "failure"))
        self.gh_says(*history)
        failure = self.ci()["own_failures"][0]
        self.assertEqual((failure["attempt"], failure["since"]), (2, self.ours[:9]))



def iso_ago(seconds: float) -> str:
    """A Claude Code transcript timestamp SECONDS in the past."""
    from datetime import datetime, timezone

    return datetime.fromtimestamp(time.time() - seconds, timezone.utc).isoformat().replace("+00:00", "Z")


def record(kind: str, blocks: list, seconds_ago: float = 0, stop: str | None = None) -> str:
    message = {"role": kind, "content": blocks} | ({"stop_reason": stop} if stop else {})
    return json.dumps({"type": kind, "timestamp": iso_ago(seconds_ago), "message": message})


def tool_use(call_id: str, name: str = "Bash", command: str = "make check") -> dict:
    return {"type": "tool_use", "id": call_id, "name": name, "input": {"command": command}}


def tool_result(call_id: str) -> dict:
    return {"type": "tool_result", "tool_use_id": call_id, "content": "ok"}


STALLED_CALL = "cd $R/pipe; rm -rf *; pq init"


class WatchFixture(GuardFixture):
    """A loop with a routine worker in flight, and that worker's transcript."""

    def setUp(self) -> None:
        super().setUp()
        self.run_guard("start", "w2", session=A)
        self.run_guard("dispatch", "routine:cli-qa", session=A)
        self.transcript = self.repo / "worker.output"

    def write_transcript(self, *lines: str, quiet_for: float = 0) -> None:
        self.transcript.write_text("\n".join(lines) + "\n")
        if quiet_for:
            stamp = time.time() - quiet_for
            os.utime(self.transcript, (stamp, stamp))

    def stalled(self) -> None:
        self.write_transcript(
            record("assistant", [tool_use("t1")], 1500, stop="tool_use"),
            record("user", [tool_result("t1")], 1490),
            record("assistant", [{"type": "text", "text": "Testing a non-TTY stdin."}, tool_use("t2", command=STALLED_CALL)], 1200, stop="tool_use"),
        )

    def watch(self, *extra: str, label: str = "routine:cli-qa") -> subprocess.CompletedProcess:
        """A foreground `watch`, bounded so a watch that never wakes fails instead of hanging."""
        env = {k: v for k, v in os.environ.items() if k != "CLAUDE_CODE_SESSION_ID"}
        env.update(CLAUDE_PROJECT_DIR=str(self.repo), CLAUDE_CODE_SESSION_ID=A)
        try:
            return subprocess.run(
                [sys.executable, str(GUARD), "watch", label, str(self.transcript), "--poll", "0.05", *extra],
                capture_output=True, text=True, env=env, timeout=30, check=False,
            )
        except subprocess.TimeoutExpired:
            self.fail("watch did not wake within 30 s")

    def watch_in_background(self, *extra: str) -> subprocess.Popen:
        env = {k: v for k, v in os.environ.items() if k != "CLAUDE_CODE_SESSION_ID"}
        env.update(CLAUDE_PROJECT_DIR=str(self.repo), CLAUDE_CODE_SESSION_ID=A)
        proc = subprocess.Popen(
            [sys.executable, str(GUARD), "watch", "routine:cli-qa", str(self.transcript), "--poll", "0.05", *extra],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env,
        )
        self.addCleanup(close, proc)
        return proc

    def wait_for_transcript_recorded(self) -> None:
        for _ in range(100):
            if self.mark(A).get("inflight", {}).get("transcript"):
                return
            time.sleep(0.02)
        self.fail("watch never recorded the transcript")


class WatchTest(WatchFixture):
    """`watch` wakes the orchestrator when its worker is stuck, and exits quietly once settled."""

    def test_a_tool_call_that_never_returns_wakes_the_loop(self) -> None:
        self.stalled()
        result = self.watch()
        self.assertEqual(result.returncode, 7, result.stdout + result.stderr)
        self.assertIn("20 min on a Bash call that never returned", result.stdout)
        self.assertIn(STALLED_CALL, result.stdout)
        self.assertIn("diagnose", result.stdout)
        self.assertEqual(self.mark(A)["inflight"]["transcript"], str(self.transcript))
        self.assertIn("inflight", self.mark(A))  # it reports; the orchestrator decides

    def test_a_long_agent_call_is_not_a_stall(self) -> None:
        self.write_transcript(record("assistant", [tool_use("t1", name="Agent")], 1200, stop="tool_use"))
        proc = self.watch_in_background()
        self.wait_for_transcript_recorded()
        self.assertIsNone(proc.poll())
        self.run_guard("settle", session=A)
        out, _ = proc.communicate(timeout=30)
        self.assertEqual(proc.returncode, 0, out)

    def test_a_result_holding_a_unicode_line_separator_still_answers_its_call(self) -> None:
        # json.dumps escapes U+2028; Claude Code writes it raw, and splitlines() breaks on it.
        answer = record("user", [tool_result("t1")], 1100).replace('"ok"', '"memo\u2028line\u2029end"')
        self.assertIn("\u2028", answer)
        self.write_transcript(record("assistant", [tool_use("t1")], 1200, stop="tool_use"), answer)
        result = self.run_guard("diagnose", str(self.transcript), session=A)
        self.assertEqual(json.loads(result.stdout)["open_calls"], [])

    def test_a_recent_open_call_is_not_a_stall_yet(self) -> None:
        self.write_transcript(record("assistant", [tool_use("t1")], 300, stop="tool_use"))
        proc = self.watch_in_background()
        self.wait_for_transcript_recorded()
        time.sleep(0.2)
        self.assertIsNone(proc.poll())

    def test_a_call_queued_behind_returning_siblings_is_not_a_stall(self) -> None:
        # Claude Code runs one message's calls in turn: the last starts when the others return.
        self.write_transcript(
            record("assistant", [tool_use(f"t{i}", command=f"pytest chunk {i}") for i in (1, 2, 3)], 1200, stop="tool_use"),
            record("user", [tool_result("t1")], 1000),
            record("user", [tool_result("t2")], 300),
        )
        proc = self.watch_in_background()
        self.wait_for_transcript_recorded()
        time.sleep(0.2)
        self.assertIsNone(proc.poll())
        facts = json.loads(self.run_guard("diagnose", str(self.transcript), session=A).stdout)
        self.assertEqual(facts["state"], "active")
        self.assertEqual([(c["command"], round(c["waited_min"])) for c in facts["open_calls"]], [("pytest chunk 3", 5)])

    def test_a_queued_call_stalls_once_its_siblings_stop_returning(self) -> None:
        self.write_transcript(
            record("assistant", [tool_use("t1"), tool_use("t2", command=STALLED_CALL)], 1500, stop="tool_use"),
            record("user", [tool_result("t1")], 1200),
        )
        result = self.watch()
        self.assertEqual(result.returncode, 7, result.stdout + result.stderr)
        self.assertIn("20 min on a Bash call that never returned", result.stdout)
        self.assertIn(STALLED_CALL, result.stdout)

    def test_a_quiet_transcript_wakes_the_loop(self) -> None:
        self.write_transcript(
            record("assistant", [tool_use("t1")], 7300, stop="tool_use"),
            record("user", [tool_result("t1")], 7200),
            quiet_for=7200,
        )
        result = self.watch()
        self.assertEqual(result.returncode, 8, result.stdout + result.stderr)
        self.assertIn("has written nothing for 120 min", result.stdout)

    def test_thresholds_are_options(self) -> None:
        self.write_transcript(record("assistant", [tool_use("t1")], 300, stop="tool_use"))
        self.assertEqual(self.watch("--stall", "60").returncode, 7)

    def test_settling_the_mark_ends_the_watch(self) -> None:
        self.write_transcript(record("assistant", [tool_use("t1")], 5, stop="tool_use"))
        proc = self.watch_in_background()
        self.wait_for_transcript_recorded()
        outcome = self.run_guard("routine-done", "w2", "cli-qa", "found", session=A)
        self.assertEqual(outcome.returncode, 2)  # no routine list in this fixture
        self.run_guard("settle", session=A)
        out, _ = proc.communicate(timeout=30)
        self.assertEqual(proc.returncode, 0)
        self.assertIn("no longer in flight", out)

    def test_the_in_flight_limit_ends_the_watch(self) -> None:
        self.write_transcript(record("assistant", [tool_use("t1")], 5, stop="tool_use"))
        state = self.mark(A)
        state["inflight"]["since"] = time.time() - 4 * 3600
        self.save_mark(A, state)
        result = self.watch()
        self.assertEqual(result.returncode, 9, result.stdout + result.stderr)
        self.assertIn("in flight for 4.0 h", result.stdout)

    def test_an_unreadable_transcript_leaves_only_the_timer(self) -> None:
        proc = self.watch_in_background()  # the file does not exist
        self.wait_for_transcript_recorded()
        time.sleep(0.2)
        self.assertIsNone(proc.poll())
        self.run_guard("settle", session=A)
        self.assertEqual(proc.wait(timeout=30), 0)

    def test_a_label_that_is_not_in_flight_has_nothing_to_watch(self) -> None:
        self.stalled()
        result = self.watch(label="w2/m53")
        self.assertEqual(result.returncode, 0)
        self.assertIn("not in flight", result.stdout)
        self.assertEqual(self.run_guard("watch", "w2/m53", "x", session=B).returncode, 0)  # no loop there

    def test_rejects_bad_options(self) -> None:
        self.assertEqual(self.watch("--poll", "-1").returncode, 2)
        self.assertEqual(self.watch("--every", "5").returncode, 2)


class MarkWriteTest(unittest.TestCase):
    """Rewriting a mark must never let a concurrent reader see it half-written.

    `watch` republishes its session's mark from a background process while
    `wait_for_transcript_recorded` polls it from the test; truncating the
    file in place let that poll read it empty (JSONDecodeError at char 0,
    once in CI). The writer here is a separate process hammering the guard's
    own `write_json`, and the reader is deliberately raw — `json.loads` of
    `read_text`, like `mark()` above — over a payload large enough to widen
    the window a truncating writer leaves open.
    """

    def test_a_concurrent_reader_never_sees_a_half_written_mark(self) -> None:
        writer = (
            "import importlib.util, pathlib, sys\n"
            "spec = importlib.util.spec_from_file_location('guard', sys.argv[1])\n"
            "mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)\n"
            "path = pathlib.Path(sys.argv[2]); blob = 'x' * 300_000\n"
            "for i in range(300):\n"
            "    mod.write_json(path, {'blob': blob, 'n': i})\n"
        )
        with tempfile.TemporaryDirectory() as directory:
            mark = pathlib.Path(directory) / "session-a.json"
            mark.write_text(json.dumps({"blob": "x" * 300_000, "n": -1}))
            proc = subprocess.Popen([sys.executable, "-c", writer, str(GUARD), str(mark)])
            failures: list[str] = []
            reads = 0
            while proc.poll() is None:
                try:
                    json.loads(mark.read_text())
                    reads += 1
                except (OSError, ValueError) as error:  # a reader must never land here
                    failures.append(repr(error))
            self.assertEqual(proc.wait(), 0)
            self.assertGreater(reads, 0)
            self.assertEqual(failures, [])
            self.assertEqual(json.loads(mark.read_text())["n"], 299)


class DiagnoseTest(WatchFixture):
    """`diagnose` says what the worker's transcript means, without reading it into context."""

    def diagnose(self, *args: str) -> dict:
        result = self.run_guard("diagnose", *args, session=A)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_names_the_stalled_call_and_what_to_do(self) -> None:
        self.stalled()
        self.watch()
        facts = self.diagnose()
        self.assertEqual((facts["label"], facts["in_flight"], facts["state"]), ("routine:cli-qa", True, "stalled"))
        self.assertEqual([c["command"] for c in facts["open_calls"]], [STALLED_CALL])
        self.assertEqual(facts["last_text"], "Testing a non-TTY stdin.")
        self.assertIn("TaskStop", facts["advice"])

    def test_a_long_stalled_command_shows_its_start_and_its_end(self) -> None:
        # What holds a long command is often its last line: here, the trailing `&` (2026-12-30).
        start, end = "W=/work/repo/.internal/p; cat > $W/run.sh <<'EOF'\n", "\nEOF\nrm -f $W/log; sh $W/run.sh > $W/log 2>&1 &"
        command = start + "make check\n" * 350 + end
        self.write_transcript(record("assistant", [tool_use("t1", command=command)], 1200, stop="tool_use"))
        woken = self.watch()
        self.assertEqual(woken.returncode, 7, woken.stdout + woken.stderr)
        self.assertIn(repr(end)[1:-1], woken.stdout)
        shown = self.diagnose()["open_calls"][0]["command"]
        self.assertTrue(shown.startswith(start), shown)
        self.assertTrue(shown.endswith(end), shown)
        cut = re.search(r" \.\.\.\[(\d+) characters cut\]\.\.\. ", shown)
        self.assertIsNotNone(cut, shown)
        self.assertEqual(len(shown) - len(cut.group(0)) + int(cut.group(1)), len(command))
        self.assertLess(len(shown), 1000)

    def test_still_reads_the_last_worker_after_its_mark_is_gone(self) -> None:
        self.stalled()
        self.watch()
        self.run_guard("settle", session=A)
        facts = self.diagnose()
        self.assertEqual((facts["label"], facts["in_flight"], facts["state"]), ("routine:cli-qa", False, "stalled"))

    def test_a_worker_that_ended_its_turn(self) -> None:
        self.write_transcript(
            record("assistant", [tool_use("t1")], 60, stop="tool_use"),
            record("user", [tool_result("t1")], 50),
            record("assistant", [{"type": "text", "text": "Waiting on the suite."}], 40, stop="end_turn"),
        )
        facts = self.diagnose(str(self.transcript))
        self.assertEqual((facts["state"], facts["open_calls"]), ("ended", []))

    def test_an_active_worker_and_a_missing_transcript(self) -> None:
        self.write_transcript(record("assistant", [tool_use("t1")], 30, stop="tool_use"))
        self.assertEqual(self.diagnose(str(self.transcript))["state"], "active")
        self.assertEqual(self.diagnose(str(self.repo / "missing.output"))["state"], "unknown")

    def test_only_the_tail_of_a_large_transcript_is_read(self) -> None:
        filler = record("user", [{"type": "text", "text": "x" * 1000}], 3000)
        lines = [filler] * 2500 + [record("assistant", [tool_use("t9", command="sleep 1")], 1200, stop="tool_use")]
        self.write_transcript(*lines)
        self.assertGreater(self.transcript.stat().st_size, 2 * 1024 * 1024)
        facts = self.diagnose(str(self.transcript))
        self.assertEqual((facts["state"], facts["open_calls"][0]["command"]), ("stalled", "sleep 1"))

    def test_the_stop_hook_points_a_lost_worker_at_diagnose(self) -> None:
        self.stalled()
        self.watch()
        state = self.mark(A)
        state["inflight"]["since"] = time.time() - 4 * 3600
        self.save_mark(A, state)
        reason = self.stop(A)["reason"]
        self.assertIn("routine:cli-qa ran out without a finished outcome. It was dispatched 4.0 h ago", reason)
        self.assertIn("a Bash call has waited 20 min for a result, most likely an approval prompt", reason)
        self.assertIn("loopx-guard.py diagnose", reason)
        self.assertEqual(self.mark(A)["last_inflight"]["label"], "routine:cli-qa")


class CheckOnlyOutcomeTest(RemoteFixture):
    """A worker shares its orchestrator's session: its own check must not settle the mark."""

    def test_check_only_never_settles_and_says_why(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.run_guard("dispatch", "w2/001.md", session=A)
        sha = self.local_commit("notes.txt", "a worker's change\n")
        checked = json.loads(self.run_guard("outcome", "w2", "001", sha, "--check", session=A).stdout)
        self.assertTrue(checked["ok"])
        self.assertFalse(checked["settled"])
        self.assertIn("check only", checked["settled_reason"])
        self.assertIn("inflight", self.mark(A))
        self.assertFalse((self.repo / ".git" / "loopx" / "ci-w2.state").exists())  # pushes not recorded
        verified = json.loads(self.run_guard("outcome", "w2", "001", sha, session=A).stdout)
        self.assertEqual((verified["settled"], verified["settled_reason"]), (True, "settled"))
        again = json.loads(self.run_guard("outcome", "w2", "001", sha, session=A).stdout)
        self.assertEqual(again["settled"], False)
        self.assertIn("already settled", again["settled_reason"])

    def test_an_unverified_outcome_keeps_the_mark_and_says_so(self) -> None:
        self.run_guard("start", "w2", session=A)
        self.run_guard("dispatch", "w2/m9", session=A)
        self.write(".pm/w2/m9/README.md", "still open\n")
        self.push("m9 stays open")
        result = json.loads(self.run_guard("outcome", "w2", "m9", session=A).stdout)
        self.assertEqual((result["ok"], result["settled"]), (False, False))
        self.assertIn("not verified", result["settled_reason"])
        other = json.loads(self.run_guard("outcome", "w2", "001", session=A).stdout)
        self.assertIn("w2/m9 is in flight, not w2/001", other["settled_reason"])


class EnvTest(BoardTest):
    """Host facts reach every dispatch, and clear themselves once their check passes."""

    def env(self, *args: str) -> subprocess.CompletedProcess:
        return self.run_guard("env", "w2", *args)

    def test_a_recorded_fact_is_listed_by_board_until_dropped(self) -> None:
        self.assertEqual(self.board()["env"], [])
        self.assertIn("only the user", self.env("set", "codex-auth", "--user", "Codex", "is", "signed", "out").stdout)
        self.env("set", "path-bea", "a stale bea 0.3.1 is first on PATH")
        self.assertEqual(
            self.board()["env"],
            [
                {"key": "codex-auth", "text": "Codex is signed out", "user": True},
                {"key": "path-bea", "text": "a stale bea 0.3.1 is first on PATH", "user": False},
            ],
        )
        self.assertIn("dropped path-bea", self.env("drop", "path-bea").stdout)
        self.assertEqual([f["key"] for f in self.board()["env"]], ["codex-auth"])

    def test_a_passing_check_clears_the_fact_and_reviews_every_blocked_item_again(self) -> None:
        flag = self.repo / ".git" / "signed-in"
        self.env("set", "codex-auth", "--user", "--check", f"test -e '{flag}'", "Codex is signed out")
        self.assertEqual(self.board()["blocked"]["review"], ["113.md", "m3"])
        self.assertEqual(self.board()["blocked"]["review"], [])  # still signed out
        self.assertNotIn("env_cleared", self.board())
        flag.write_text("")
        facts = self.board()
        self.assertEqual((facts["env"], facts["env_cleared"]), ([], ["codex-auth"]))
        self.assertEqual(facts["blocked"]["review"], ["113.md", "m3"])

    def test_a_listening_loop_wakes_when_a_fact_clears(self) -> None:
        for path in (".pm/w2/m4", ".pm/w2/m7", ".pm/w2/010.md"):
            self.git(self.other, "rm", "-q", "-r", path)
        self.push("drain the board")
        self.pull()
        flag = self.repo / ".git" / "signed-in"
        self.env("set", "codex-auth", "--check", f"test -e '{flag}'", "Codex is signed out")
        self.assertEqual(self.run_guard("wait", "w2", *FAST, "--chunk", "0.2").returncode, 10)
        flag.write_text("")
        woke = self.run_guard("wait", "w2", *FAST, "--chunk", "5")
        self.assertEqual(woke.returncode, 0, woke.stdout + woke.stderr)
        self.assertIn("codex-auth cleared", woke.stdout)

    def test_an_old_fact_expires(self) -> None:
        self.env("set", "path-bea", "a stale bea is first on PATH")
        path = self.repo / ".git" / "loopx" / "env-w2.state"
        state = json.loads(path.read_text())
        state["facts"]["path-bea"]["since"] = time.time() - 4 * 86400
        path.write_text(json.dumps(state))
        self.assertEqual(self.board()["env"], [])

    def test_rejects_malformed_facts(self) -> None:
        self.assertEqual(self.env("set", "Bad Key", "text").returncode, 2)
        self.assertEqual(self.env("set", "codex-auth").returncode, 2)
        self.assertEqual(self.env("forget", "codex-auth").returncode, 2)
        self.assertEqual(self.run_guard("env", "../w2").returncode, 2)


PRIVATE = ".internal/.pm/w1"
GIT_GUARD = GUARD.parent / "git-guard.py"


class PrivateBoardTest(RemoteFixture):
    """A gitignored `.internal/.pm` board: read from the working tree, and never named by a public commit."""

    def setUp(self) -> None:
        super().setUp()
        self.write(".gitignore", ".internal\n")
        self.push("ignore .internal")
        self.pull()
        self.private("README.md", "# private w1\n")
        self.private("m3/README.md", "milestone\n")
        self.private("m3/t001.md", task_text("w1/m3/t001.md"))
        self.private("m4/README.md", "milestone\n")
        self.private("m4/t001.md", task_text("w1/m4/t001.md", depends_on=["w1/m3"]))
        self.private("005.md", "note\n")
        self.private("blocked/007.md", "blocked: needs the owner\n")

    def private(self, rel: str, text: str, workstream: str = PRIVATE) -> pathlib.Path:
        path = self.repo / workstream / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def commit(self, rel: str, text: str, message: str, push: bool = True) -> str:
        path = self.repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        self.git(self.repo, "add", "--", rel)
        self.git(self.repo, "commit", "-q", "-m", message)
        if push:
            self.git(self.repo, "push", "-q", "origin", "HEAD:main")
        return self.git(self.repo, "rev-parse", "HEAD").strip()

    def json_of(self, *args: str, session: str | None = None) -> dict:
        result = self.run_guard(*args, session=session)
        self.assertIn(result.returncode, (0, 1), result.stderr)
        return json.loads(result.stdout)

    def test_board_reads_the_private_working_tree(self) -> None:
        facts = self.json_of("board", PRIVATE)
        self.assertTrue(facts["private"])
        self.assertEqual(facts["ready"], ["m3", "005.md"])
        self.assertEqual(facts["waiting"], {"m4": ["w1/m3"]})  # a dependency names work on the same board
        self.assertEqual(facts["next"], f"{PRIVATE}/m3")
        self.assertEqual(facts["blocked"]["review"], ["007.md"])
        self.assertEqual(self.json_of("board", PRIVATE)["blocked"]["review"], [])
        self.private("blocked/007.md", "blocked: the owner answered\n")
        self.assertEqual(self.json_of("board", PRIVATE)["blocked"]["review"], ["007.md"])
        self.assertEqual(self.json_of("board", "w1")["ready"], [])  # the public w1 is another queue
        self.assertTrue((self.repo / ".git" / "loopx" / "board-internal-w1.state").exists())

    def test_files_beside_the_private_notes_are_neither_work_nor_tidied(self) -> None:
        report = self.private("report.md", "the source report\n\n**Resolved** findings are listed last\n")
        self.private("DO_NOT_DO.md", "never this\n")
        self.private("blocked/report.md", "evidence for 007\n")
        facts = self.json_of("board", PRIVATE)
        self.assertEqual(facts["ready"], ["m3", "005.md"])
        self.assertEqual(facts["blocked"]["review"], ["007.md"])
        self.assertNotIn("tidied", facts)
        self.assertTrue(report.is_file())

    def test_refuses_a_private_board_that_git_would_track(self) -> None:
        (self.repo / ".gitignore").write_text("")
        refused = self.run_guard("board", PRIVATE)
        self.assertEqual(refused.returncode, 2)
        self.assertIn("not gitignored", refused.stderr)
        self.assertEqual(self.run_guard("start", PRIVATE, session=A).returncode, 2)
        self.assertEqual(self.run_guard("board", ".internal/.pm/../w1").returncode, 2)

    def move_private_folder_to(self, target: pathlib.Path) -> None:
        """Keep the private folder at TARGET, with a symbolic link in its place."""
        target.parent.mkdir(parents=True, exist_ok=True)
        (self.repo / ".internal").rename(target)
        (self.repo / ".internal").symlink_to(target)

    def test_a_private_board_behind_a_link_out_of_the_checkout_works(self) -> None:
        with tempfile.TemporaryDirectory() as outside:
            self.move_private_folder_to(pathlib.Path(outside) / "scratch")
            self.assertEqual(self.json_of("board", PRIVATE)["ready"], ["m3", "005.md"])
            self.private("005.md", "note\n\n---\n\n**Resolved 2026-01-02** \u2014 fixed\n")
            self.assertEqual(self.json_of("board", PRIVATE)["ready"], ["m3"])  # finished work is still swept
            self.assertTrue((self.repo / PRIVATE / "done/005.md").is_file())
            self.assertEqual(self.run_guard("start", PRIVATE, session=A).returncode, 0)

    def test_refuses_a_linked_private_board_that_a_repository_would_track(self) -> None:
        with tempfile.TemporaryDirectory() as outside:
            other = pathlib.Path(outside) / "other"
            other.mkdir()
            self.git(other, "init", "-q")
            self.move_private_folder_to(other / "scratch")
            refused = self.run_guard("board", PRIVATE)
            self.assertEqual(refused.returncode, 2)
            self.assertIn("another git repository", refused.stderr)
            (other / ".gitignore").write_text("scratch\n")
            self.assertEqual(self.json_of("board", PRIVATE)["ready"], ["m3", "005.md"])
            (self.repo / ".gitignore").write_text(".internal" + "/\n")  # a folder pattern misses a link
            refused = self.run_guard("board", PRIVATE)
            self.assertEqual(refused.returncode, 2)
            self.assertIn("not gitignored", refused.stderr)

    def test_refuses_a_linked_private_board_that_is_gone(self) -> None:
        with tempfile.TemporaryDirectory() as outside:
            self.move_private_folder_to(pathlib.Path(outside) / "scratch")
            (self.repo / ".internal").unlink()
            (self.repo / ".internal").symlink_to(pathlib.Path(outside) / "missing")
            refused = self.run_guard("board", PRIVATE)
            self.assertEqual(refused.returncode, 2)
            self.assertIn("leads to no w1 folder", refused.stderr)

    def test_the_stop_hook_and_the_listener_follow_the_private_board(self) -> None:
        self.run_guard("start", PRIVATE, session=A)
        self.assertIn(f"the next pick is {PRIVATE}/m3", self.stop(A)["reason"])
        self.assertIn(f"{PRIVATE}/m3 in flight", self.run_guard("dispatch", f"{PRIVATE}/m3", session=A).stdout)
        self.assertEqual(self.stop(A), {})  # its worker is running
        woke = self.run_guard("wait", PRIVATE, *FAST)
        self.assertEqual(woke.returncode, 0, woke.stderr)
        self.assertIn("on the private board", woke.stdout)

    def test_outcome_reads_the_private_board_and_reports_leaks_already_public(self) -> None:
        self.run_guard("start", PRIVATE, session=A)
        self.run_guard("dispatch", f"{PRIVATE}/005.md", session=A)
        clean = self.commit("cli/fix.py", "host = 'ledger.internal'\n", "fix(cli): tighten input handling")
        self.assertEqual(self.json_of("outcome", PRIVATE, "005", clean, "--check", session=A)["where"], "open")
        (self.repo / PRIVATE / "005.md").rename(self.private("done/005.md", ""))
        checked = self.json_of("outcome", PRIVATE, "005", clean, "--check", session=A)
        self.assertEqual((checked["ok"], checked["where"], checked["leaks"]), (True, "done", []))
        leaky = self.commit("cli/notes.txt", "see .internal/.pm/w1/done/005.md\n", "fix(cli): the bug (w1/005)")
        verified = self.json_of("outcome", PRIVATE, "005", clean, leaky, session=A)
        self.assertTrue(verified["ok"])  # the outcome stands: the leak is reported, not undone
        self.assertTrue(verified["settled"])
        self.assertEqual([(leak["sha"], leak["in"]) for leak in verified["leaks"]], [(leaky[:9], "message"), (leaky[:9], "diff")])
        self.assertNotIn("leaks", self.json_of("outcome", "w2", "001", clean))  # a public board is not checked

    def test_leaks_checks_unpushed_commits_before_the_push(self) -> None:
        self.run_guard("start", PRIVATE, session=A)
        self.run_guard("dispatch", f"{PRIVATE}/m3", session=A)
        self.commit("cli/fix.py", "x = 1\n", "fix(cli): a crash (w1/m3)", push=False)
        leaked = self.run_guard("leaks", session=A)
        self.assertEqual(leaked.returncode, 1, leaked.stderr)
        self.assertEqual(json.loads(leaked.stdout)["leaks"][0]["in"], "message")
        self.assertEqual(self.run_guard("leaks", PRIVATE, "m3").returncode, 1)
        self.git(self.repo, "commit", "-q", "--amend", "-m", "fix(cli): handle an empty row")
        self.assertEqual(self.run_guard("leaks", session=A).returncode, 0)
        # Public loops, and sessions with no loop, are not checked; a public workstream is not a target.
        self.run_guard("start", "w2", session=B)
        self.assertFalse(json.loads(self.run_guard("leaks", session=B).stdout)["checked"])
        self.assertEqual(self.run_guard("leaks", "w2").returncode, 2)

    def test_git_guard_refuses_a_push_that_would_publish_the_private_board(self) -> None:
        def push_verdict(session: str) -> dict:
            result = subprocess.run(
                [sys.executable, str(GIT_GUARD)], capture_output=True, text=True, env=self.guard_env(), check=False,
                input=json.dumps({"session_id": session, "tool_name": "Bash", "tool_input": {"command": "git push origin main"}}),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout) if result.stdout.strip() else {}

        self.run_guard("start", PRIVATE, session=A)
        self.run_guard("start", "w2", session=B)
        self.commit("cli/notes.txt", "evidence in .internal/qa-run/out.txt\n", "fix(cli): a crash", push=False)
        refused = push_verdict(A)["hookSpecificOutput"]
        self.assertEqual(refused["permissionDecision"], "deny")
        self.assertIn("private board", refused["permissionDecisionReason"])
        self.assertEqual(push_verdict(B), {})  # a public loop may cite .internal evidence, as it does today
        (self.repo / "cli/notes.txt").write_text("evidence kept locally\n")
        self.git(self.repo, "commit", "-q", "--amend", "-a", "-m", "fix(cli): a crash")
        self.assertEqual(push_verdict(A), {})

    def test_board_moves_finished_private_work_into_done(self) -> None:
        self.private(
            "README.md",
            "# private w1\n\n- [ ] **m3** — [Build](./m3/README.md) (2 tasks)\n- [ ] **m4** — [Ship](./m4/README.md) (1 task)\n\n"
            "## Inbox\n\n- [005](./005.md) — a fixed bug\n- [006](./006.md) — an open bug, after [005](./005.md)\n",
        )
        self.private(
            "m3/README.md",
            "# w1 · m3\n\n**Worker:** worker1 **Status:** todo\n\n| id | title | est | depends_on |\n| --- | --- | --- | --- |\n"
            "| t001 | Build it | 1h | — |\n| t002 | Closeout | 15m | t001 |\n",
        )
        self.private("m3/t001.md", task_text("w1/m3/t001.md", status="done"))
        self.private("m3/t002.md", task_text("w1/m3/t002.md", depends_on=["w1/m3/t001"]))
        self.private("005.md", "a bug\n\n---\n\n**Resolved 2026-12-22** — fixed in `abc1234` (`cli`)\n")
        self.private("006.md", "an open bug that cites a **Resolved** one\n")
        root = self.repo / PRIVATE

        facts = self.json_of("board", PRIVATE)
        self.assertEqual(facts["tidied"], {"moved": ["m3/t001.md -> m3/done/t001.md", "005.md -> done/005.md"], "skipped": []})
        self.assertEqual(facts["ready"], ["m3", "006.md"])  # t002's dependency is done once t001 sits in done/
        self.assertEqual(facts["waiting"], {"m4": ["w1/m3"]})
        self.assertIn("| t001 | Build it — **DONE** | 1h | — |\n| t002 | Closeout | 15m | t001 |", (root / "m3/README.md").read_text())
        readme = (root / "README.md").read_text()
        self.assertNotIn("- [005]", readme)
        self.assertIn("- [006](./006.md) — an open bug, after [005](./done/005.md)", readme)
        self.assertNotIn("tidied", self.json_of("board", PRIVATE))  # nothing left to move

        self.private("m3/t002.md", task_text("w1/m3/t002.md", status="done", depends_on=["w1/m3/t001"]))
        facts = self.json_of("board", PRIVATE)
        self.assertEqual(facts["tidied"]["moved"], ["m3/t002.md -> m3/done/t002.md", "m3 -> done/m3"])
        self.assertEqual((facts["ready"], facts["waiting"]), (["m4", "006.md"], {}))
        self.assertFalse((root / "m3").exists())
        self.assertEqual(sorted(p.name for p in (root / "done/m3/done").iterdir()), ["t001.md", "t002.md"])
        milestone = (root / "done/m3/README.md").read_text()
        self.assertIn("**Worker:** worker1 **Status:** done\n", milestone)
        self.assertIn("| t002 | Closeout — **DONE** | 15m | t001 |", milestone)
        self.assertIn("- [x] **m3** — [Build](./done/m3/README.md)", (root / "README.md").read_text())
        self.assertIn("- [ ] **m4** — [Ship](./m4/README.md)", (root / "README.md").read_text())

        # An existing destination is reported, never overwritten; an empty milestone is left for triage.
        self.private("done/006.md", "an older note\n")
        self.private("006.md", "an open bug\n\n**Resolved 2026-12-22** — fixed\n")
        self.private("m9/README.md", "milestone with no tasks yet\n")
        facts = self.json_of("board", PRIVATE)
        self.assertEqual(facts["tidied"], {"moved": [], "skipped": ["006.md: done/006.md already exists"]})
        self.assertEqual((root / "done/006.md").read_text(), "an older note\n")
        self.assertIn("m9", facts["ready"])

        # The public board is never tidied: its moves are /pm's commits.
        self.assertEqual(self.run_guard("tidy", "w2").returncode, 2)
        (root / "done/006.md").unlink()
        tidy = self.run_guard("tidy", PRIVATE)
        self.assertEqual(tidy.returncode, 0, tidy.stderr)
        self.assertEqual(json.loads(tidy.stdout), {"moved": ["006.md -> done/006.md"], "skipped": []})

    def test_outcome_finishes_a_move_the_worker_left_half_made(self) -> None:
        self.run_guard("start", PRIVATE, session=A)
        self.run_guard("dispatch", f"{PRIVATE}/005.md", session=A)
        fix = self.commit("cli/fix.py", "x = 1\n", "fix(cli): handle an empty row")
        self.private("005.md", "a bug\n\n---\n\n**Resolved 2026-12-22** — fixed\n")  # resolved, never moved
        verified = self.json_of("outcome", PRIVATE, "005", fix, session=A)
        self.assertEqual((verified["ok"], verified["where"], verified["settled"]), (True, "done", True))
        self.assertEqual(verified["tidied"]["moved"], ["005.md -> done/005.md"])

    def test_find_private_lists_open_and_blocked_items_of_every_private_workstream(self) -> None:
        older = f"{pathlib.PurePosixPath(PRIVATE).parent}/w2"
        self.private("README.md", "# private w2\n", older)
        self.private("003.md", "Throttle logins in `auth/session.py`\n", older)
        self.private("blocked/m2/README.md", "# w2 · m2 — Harden sessions\n\nSee AUTH/SESSION.PY\n", older)
        self.private("blocked/m2/t001.md", task_text("w2/m2/t001.md") + "rotate_signing_key\n", older)
        self.private("report.md", "the source report on auth/session.py\n", older)  # reference, not an item
        self.private("done/004.md", "Expire sessions in auth/session.py\n\n**Resolved 2026-12-01** — fixed\n", older)
        self.private("done/m1/README.md", "# w2 · m1 — expire_session_token\n", older)
        self.private("m5/README.md", "# w2 · m5 — Audit\n", older)
        self.private("m5/done/t001.md", task_text("w2/m5/t001.md", status="done") + "expire_session_token\n", older)
        self.private("005.md", "Log failed logins\n")

        found = self.run_guard("find-private", "auth/session.py", "rotate_signing_key", "failed logins")
        self.assertEqual((found.returncode, found.stderr), (0, ""))
        self.assertEqual(
            found.stdout.splitlines(),
            [
                f"{PRIVATE}/005: Log failed logins [failed logins]",
                f"{older}/003: Throttle logins in `auth/session.py` [auth/session.py]",
                f"{older}/m2 (blocked): w2 · m2 — Harden sessions [auth/session.py]",
                f"{older}/m2/t001 (blocked): a task [rotate_signing_key]",
            ],
        )
        only_done = self.run_guard("find-private", "expire_session_token")
        self.assertEqual((only_done.returncode, only_done.stdout), (0, ""))
        self.assertEqual(self.run_guard("find-private", " ").returncode, 2)

    def test_find_private_without_a_private_board_prints_nothing(self) -> None:
        shutil.rmtree((self.repo / PRIVATE).parents[1])
        found = self.run_guard("find-private", "auth/session.py")
        self.assertEqual((found.returncode, found.stdout, found.stderr), (0, "", ""))

    def test_a_private_routine_list_is_read_from_the_working_tree(self) -> None:
        shutil.rmtree(self.repo / PRIVATE / "m3")
        shutil.rmtree(self.repo / PRIVATE / "m4")
        (self.repo / PRIVATE / "005.md").unlink()
        self.private("routine/README.md", "| name | command | every |\n| --- | --- | --- |\n| audit | review the auth paths | 1d |\n")
        self.assertEqual(self.json_of("board", PRIVATE)["next"], "routine:audit")
        done = self.run_guard("routine-done", PRIVATE, "audit", "empty")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIsNone(self.json_of("board", PRIVATE)["next"])
        self.assertTrue((self.repo / ".git" / "loopx" / "routine-internal-w1.state").exists())


if __name__ == "__main__":
    unittest.main()

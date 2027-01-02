#!/usr/bin/env python3
"""Keep `/loopx` running while its workstream still has actionable work.

The rule — never stop while a next pick exists — is stated four times in
`.agents/skills/loopx/SKILL.md`, and was still broken once: the loop wrote an
end-of-run summary and treated writing it as a turn boundary, naming the next
pick in the same breath. Prose cannot enforce itself. This can.

This script answers questions of fact and keeps time; it never judges. What
"actionable" means, in every mode:

- An open inbox note (`.pm/<wN>/NNN.md`) is actionable. Only a name `/pm`
  numbers is a note: any other file beside the notes (a source report,
  `DO_NOT_DO.md`, the README) is reference, and is never listed or dispatched.
- An open milestone (`.pm/<wN>/mN/`) is actionable when at least one of its
  open tasks has every written `depends_on` done. A milestone whose tasks all
  wait on unfinished work elsewhere is *waiting*: it neither holds the loop
  nor wakes the listener, and becomes actionable by itself once the work it
  names is done. Anything under `done/` or `blocked/` never counts.

Each mark belongs to the Claude Code session that armed it: `start` reads the
caller's `CLAUDE_CODE_SESSION_ID`, and the Stop hook consults only the mark of
the session that is stopping. Several sessions can therefore share one
checkout, each running its own loop or none, without blocking each other.

A drained loop listens by default: `wait` polls `origin/main` with `git fetch`
and exponential backoff, costs no model tokens, and exits when the workstream
gains actionable work, a routine falls due, one of the loop's own pushes
turned CI red, the idle limit passes, or fetch has failed for two hours
straight. One listener runs per workstream; a second `wait` exits at once.
While a listener is alive the Stop hook lets the turn end and keeps the mark;
a drained loop that is *not* listening is held until it starts one.
`--no-listen` restores the old behaviour: drained means done.

While the orchestrator waits for a background worker, `dispatch <label>` marks
the loop in flight and the Stop hook lets turns end. For a board item the hook
checks the facts itself: once the item has left the open tree and everything
is pushed, the worker is finished and the loop is held again, whether or not
anyone ran `settle`. Marks without a board signal (routines, CI fixes) expire
on a timer.

The hook only runs when a turn ends, and a session waiting on a worker ends
no turns: a worker stuck on an approval prompt that nobody can answer in the
background once held a loop for almost four days. So `watch <label>
<transcript>` runs in the background beside every worker. It reads the tail of
the worker's transcript each minute and exits, waking the session, when a tool
call has gone 15 minutes without a result (foreground Bash is capped at 10;
a call queued in a batch counts from its siblings' latest result), when the
transcript has been quiet for 90 minutes, or when the in-flight limit
passes. It exits 0 once the mark is settled. `diagnose` reads the same facts
and says what they mean. Both only report; neither stops a worker.

A worker shares its orchestrator's session, so it checks its own landing with
`outcome --check`, which never settles the orchestrator's mark.

Facts about the host rather than the repository (a CLI that is signed out, a
stale tool first on PATH) would otherwise be rediscovered by every worker.
`env <wN> set` records one, `board` lists them for the next dispatch, and a
fact recorded with `--check <command>` clears itself once that command
succeeds. A cleared fact puts every blocked item back under review, and wakes
a listening loop.

A drained workstream may also run routines listed in
`.pm/<wN>/routine/README.md` on origin/main. A routine is a named row holding
any command: a slash command with its arguments, a shell command, or a task in
plain words; the guard schedules it and never interprets it. `wait` exits 5
when one is due: its interval has passed, and the day's routine budget is not
spent. A row runs on its own schedule: `when: always` (the default) means
every interval, whatever changed; `when: changed` also requires one of the
row's `paths` (any path when it lists none) to have changed since the last
run, and `routine-done` doubles such a row's interval after an empty run
(capped at 14 days), resetting it after a run that landed something. A row
that fails three runs in a row drops to one try a day until a run succeeds.
`wait` never sleeps past the next routine's due time, so a schedule holds even
while the board poll is backed off; board work still wins whenever both are
ready. Run state stays in `.git/loopx/`, never on the public board.

`/land` ends at the push and nobody reads CI afterwards, so the guard does:
`outcome` records the commits a worker pushed, and `board` and `wait` ask `gh`
whether one of those commits is where a workflow on main first went red, or is
in the batch a scheduled full run went red on.
Red that started on someone else's commit is not reported. A run whose only
failures are jobs GitHub never gave a runner is not red either: `board` lists
it under `ci.starved`. Without `gh` the check is skipped and says so.

A workstream can also live on the private board, `.internal/.pm/`: the same
conventions, gitignored, never pushed. It is named by its path wherever a mode
takes `<wN>` (`board .internal/.pm/w1`, `dispatch .internal/.pm/w1/m3`), its
state files by `internal-w1`, and it is read from the working tree, because
origin/main never has it; every mode refuses it while git would track it. Its
work still lands in public commits, which must not give it away: `leaks` checks
the unpushed commits for a path under `.internal/` (message or added line) or
the private item's id (message), and `scripts/git-guard.py` runs it before
every push in a session that loops on a private board. `outcome` reports
`leaks` too, once they are already public. Its moves are never staged, so no
index check catches one `/pm` left half-made: `board`, `outcome` and `tidy`
first move its finished tasks, milestones and notes into their `done/` folders.
No public check sees one private workstream's work from another, so
`find-private` lists every private workstream's open and blocked items that
mention given terms, and `/pm` runs it before filing there.

Modes:

    loopx-guard.py start <wN> [--no-listen]
                                arm a loop for the calling Claude Code session
    loopx-guard.py end          disarm the calling session's loop (a genuine Exit)
    loopx-guard.py board <wN>   the facts for the next pick (JSON): own CI
                                failures, ready and waiting items, blocked
                                items changed since they were last listed,
                                the due routine, and the default next step
    loopx-guard.py dispatch <label>
                                mark the calling session's loop as waiting on
                                a background worker (Stop hook lets turns end);
                                <label> is <wN>/<id>, routine:<name>, or
                                ci:<slug> (a <wN>/ before those is dropped)
    loopx-guard.py watch <label> <transcript> [--poll S] [--stall S] [--idle S]
                                watch a dispatched worker's transcript; exit 0
                                once its mark is settled, 7 a tool call never
                                returned, 8 the transcript went quiet, 9 the
                                in-flight limit passed
    loopx-guard.py diagnose [<transcript>]
                                what the in-flight (or last settled) worker's
                                transcript says (JSON): state, open tool
                                calls, how long it has been quiet, advice
    loopx-guard.py outcome <wN> <id> [<sha>...] [--check]
                                verify a worker's result (JSON): where <id>
                                sits on origin/main, whether the listed
                                commits are there, nothing unpushed, tree
                                clean; clears the in-flight mark when it holds,
                                unless --check (a worker checking itself).
                                <id> is an item, `routine:<name>`, or `ci:<slug>`
    loopx-guard.py leaks [.internal/.pm/<wN> [<id>]]
                                before a push: the unpushed commits that give a
                                private board away (JSON), exit 1 when any does;
                                with no workstream, the calling session's loop
                                and its in-flight item, if it is private
    loopx-guard.py tidy .internal/.pm/<wN>
                                move the private board's finished work into
                                its done/ folders (JSON: moved, skipped);
                                `board` and `outcome` do it first by themselves
    loopx-guard.py find-private <term>...
                                before filing on the private board: the open
                                and blocked notes, milestones and tasks of
                                every private workstream whose text holds any
                                term (case ignored), one line each,
                                `<workstream>/<id>: <title> [terms]`; done/ is
                                skipped, and no private board prints nothing
    loopx-guard.py settle       clear the in-flight mark by hand
    loopx-guard.py env <wN> [set <key> [--user] [--check <cmd>] <text...> | drop <key>]
                                list, record, or drop facts about the host
                                that every worker should know (JSON when listing)
    loopx-guard.py routine-due <wN>
                                the next due routine on origin/main (JSON)
    loopx-guard.py routine-done <wN> <name> found|empty|failed
                                record a routine run and reschedule it
    loopx-guard.py wait <wN> [--min S] [--max S] [--give-up S] [--chunk S]
                     [--fetch-give-up S]
                                block until origin/main gives <wN> something to
                                do; exit 0 board work, 5 routine due, 6 own CI
                                failure, 3 idle limit, 4 fetch failing,
                                10 chunk elapsed (call again), 11 another
                                listener is already running
    loopx-guard.py              Stop hook: reads the hook payload on stdin and
                                blocks the stop while this session's loop has work
    loopx-guard.py forget       SessionEnd hook: drop the ending session's mark

Outside Claude Code there is no session id and no Stop hook (Codex has
neither), so `start` arms nothing and says so; `board`, `outcome`, `wait` and
the routine modes work the same everywhere, and the skill's exit rules still
apply.
"""

from __future__ import annotations

import hashlib
import json
import os
import pathlib
import random
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime

# A stop attempt that makes no progress may repeat; bound it rather than spin.
MAX_BLOCKS_WITHOUT_PROGRESS = 25
# A mark this old belongs to a session that ended without SessionEnd (a crash).
STALE_SECONDS = 7 * 24 * 3600

# `wait` defaults: 2 min first poll, doubling, capped at 30 min, 24 h idle limit.
WAIT_MIN = 120.0
WAIT_MAX = 1800.0
WAIT_GIVE_UP = 24 * 3600.0
# Fetch may fail this long in a row (a sleeping laptop, a flaky network) before
# the listener gives up; it keeps backing off normally meanwhile.
WAIT_FETCH_GIVE_UP = 2 * 3600.0
EXIT_WORK, EXIT_GAVE_UP, EXIT_FETCH, EXIT_ROUTINE, EXIT_CI, EXIT_CHUNK, EXIT_BUSY = 0, 3, 4, 5, 6, 10, 11

# A board item's worker marked in flight longer than this is presumed lost.
INFLIGHT_MAX = 12 * 3600.0
# A routine or CI-fix worker has no board signal, so only this timer ends its mark.
INFLIGHT_UNTRACKED_MAX = 3 * 3600.0
# Once an item has left the open tree, its worker has this long to finish landing.
INFLIGHT_LAND_GRACE = 30 * 60.0
# `watch` exits: the mark was settled, a tool call never returned, the
# transcript went quiet, the in-flight limit passed.
EXIT_SETTLED, EXIT_STALLED, EXIT_IDLE, EXIT_LOST = 0, 7, 8, 9
WATCH_POLL = 60.0
# A tool call open this long is stuck: foreground Bash is capped at 10 minutes.
WATCH_STALL = 15 * 60.0
# A transcript quiet this long belongs to a worker that is not getting anywhere.
WATCH_IDLE = 90 * 60.0
# Tools whose calls may legitimately stay open for a long time.
LONG_TOOLS = frozenset({"Agent", "Task"})
TRANSCRIPT_TAIL = 2 * 1024 * 1024
# How much of a long command's start, and of its end, a report quotes.
SUMMARY_END = 400
# Host facts: their key, how long one lasts unless set again, and its check's time limit.
ENV_KEY = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
ENV_MAX = 3 * 24 * 3600.0
ENV_CHECK_TIMEOUT = 30
# A routine that failed this many runs in a row retries once per paused interval.
ROUTINE_FAILURES_BEFORE_PAUSE = 3
ROUTINE_PAUSED_INTERVAL = 24 * 3600.0
# CI: how long a pushed commit is watched, and how many runs one `gh` call reads.
# The window outlasts the six hours between scheduled full runs, plus the run itself.
CI_WINDOW = 12 * 3600.0
CI_RUNS = 300
# Workflows that test a batch of commits on a schedule, and the paths they cover:
# their red belongs to whoever pushed such a path since the previous verdict.
BATCH_RUNS = {
    "CI full (cli)": ("cli", "backend-cluster/backend-v2/docs/openapi/v1.json"),
    "CI full (dashboard)": ("dashboard",),
    "CI full (skills)": ("cli",),
    "CI (cli install)": ("cli",),
}
# Workflows that run only the tests a push affects, and the full run of each. A
# pass on another commit may never have run the test that failed on ours.
SELECTED_RUNS = {"CI (cli)": "CI full (cli)", "CI (dashboard)": "CI full (dashboard)"}
# While a pushed commit's CI is still running, poll at least this often.
CI_WATCH_PAUSE = 300.0
# A red workflow that has not run again for this long is no longer tracked.
CI_OWNED_MAX = 7 * 24 * 3600.0
# Routines: runs allowed per rolling 24 h, and the cap for a backed-off interval.
ROUTINE_BUDGET = 4
ROUTINE_MAX_INTERVAL = 14 * 24 * 3600.0
# A routine row's name: its identity in run state and in `routine-done`.
ROUTINE_NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
WHEN = ("changed", "always")
DURATION = re.compile(r"(\d+(?:\.\d+)?)\s*(m|h|d|w)")
DURATION_UNITS = {"m": 60, "h": 3600, "d": 86400, "w": 7 * 86400}

SESSION_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
# A workstream: `w<N>`, optionally named with lowercase slug words (`w3-routine`).
WS = r"w\d+(?:-[a-z0-9]+)*"
# The private board: `.pm/`'s conventions, gitignored, never pushed. Its
# workstreams are named by their path, `.internal/.pm/w1`.
PRIVATE_BOARD = ".internal/.pm"
# A path into the gitignored `.internal/`, which public commits never name.
PRIVATE_PATH = re.compile(r"(?<![\w.-])\.internal/")
WS_NAME = rf"(?:\.internal/\.pm/)?{WS}"
WORKSTREAM = re.compile(WS_NAME)
ITEM_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")
# A worker with no board item: `routine:<name>` or `ci:<workflow slug>`.
PSEUDO_ID = re.compile(r"(?:routine|ci):[a-z0-9][a-z0-9-]{0,63}")
ITEM_LABEL = re.compile(rf"({WS_NAME})/([A-Za-z0-9][A-Za-z0-9_.-]{{0,127}})")
COMMIT = re.compile(r"[0-9a-fA-F]{7,40}")
TASK_FILE = re.compile(r"t\d+[\w.-]*\.md")
# An inbox note, numbered as `/pm` numbers it: 001.md to 999.md, then 1000.md.
NOTE_FILE = re.compile(r"\d{3,}\.md")
DEP_TASK = re.compile(rf"({WS})/(m[\w.]+)/(t[\w.-]+)")
DEP_MILESTONE = re.compile(rf"({WS})/(m[\w.]+)")
DEP_NOTE = re.compile(rf"({WS})/(\d[\w.-]*)")
REMOTE_REF = "origin/main"


def project_dir() -> pathlib.Path:
    return pathlib.Path(os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd())


def private(workstream: str) -> bool:
    """True for a workstream on the private board (`.internal/.pm/w1`)."""
    return workstream.startswith(f"{PRIVATE_BOARD}/")


def ws_dir(workstream: str) -> str:
    """The workstream's directory, relative to the repository."""
    return workstream if private(workstream) else f".pm/{workstream}"


def state_name(workstream: str) -> str:
    """WORKSTREAM as a state file name: `.internal/.pm/w1` is `internal-w1`."""
    return workstream.replace(f"{PRIVATE_BOARD}/", "internal-")


def state_dir() -> pathlib.Path:
    """Runtime state, never project content: `.git/` is inherently untracked."""
    git = project_dir() / ".git"
    if git.is_dir():
        return git / "loopx"
    # Worktrees and odd checkouts: fall back to a per-repo temp directory.
    import tempfile

    key = hashlib.sha256(str(project_dir()).encode()).hexdigest()[:16]
    return pathlib.Path(tempfile.gettempdir()) / f"loopx-{key}"


def mark_path(session: object) -> pathlib.Path | None:
    """The session's mark, or None for a missing or unsafe session id."""
    if not isinstance(session, str) or not SESSION_ID.fullmatch(session):
        return None
    return state_dir() / f"{session}.json"


def wait_path(workstream: str) -> pathlib.Path:
    """The listener's state for a workstream: idle start, pid, gave_up."""
    return state_dir() / f"wait-{state_name(workstream)}.state"


def board_state_path(workstream: str) -> pathlib.Path:
    """Which blocked items `board` has already listed, by content hash."""
    return state_dir() / f"board-{state_name(workstream)}.state"


def ci_state_path(workstream: str) -> pathlib.Path:
    """The loop's recent pushes, and the workflows one of them turned red."""
    return state_dir() / f"ci-{state_name(workstream)}.state"


def env_path(workstream: str) -> pathlib.Path:
    """Facts about the host that every worker of this workstream should know."""
    return state_dir() / f"env-{state_name(workstream)}.state"


def calling_session() -> pathlib.Path | None:
    return mark_path(os.environ.get("CLAUDE_CODE_SESSION_ID"))


def read_json(path: pathlib.Path) -> dict:
    try:
        data = json.loads(path.read_text())
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


def write_json(path: pathlib.Path, data: dict) -> None:
    # Write beside the target and rename over it: hooks, `watch` and readers
    # poll these files from other processes, and truncating in place lets a
    # concurrent reader open the file between the truncate and the write and
    # see it empty or half-written.
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_text(json.dumps(data))
        os.replace(tmp, path)
    except OSError:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


def sweep() -> None:
    """Drop marks left by crashed sessions, and the old one-per-repo mark."""
    legacy = project_dir() / ".git" / "loopx-active.json"
    stale = [legacy]
    if state_dir().is_dir():
        cutoff = time.time() - STALE_SECONDS
        stale += [p for p in state_dir().glob("*.json") if p.stat().st_mtime < cutoff]
    for path in stale:
        try:
            path.unlink()
        except OSError:
            pass


def natural(name: str) -> list:
    """Sort key that orders m9 before m10 and 089.md before 1014.md."""
    return [int(part) if part.isdigit() else part for part in re.split(r"(\d+)", name)]


def classify(entries: list[tuple[str, bool]]) -> tuple[list[str], list[str]]:
    """Open milestones and inbox notes among (name, is_dir) top-level entries.

    `done/` and `blocked/` are directories that are not `m*`, so work that
    moved there never counts.
    """
    milestones = sorted((name for name, is_dir in entries if is_dir and name.startswith("m")), key=natural)
    notes = sorted((name for name, is_dir in entries if not is_dir and NOTE_FILE.fullmatch(name)), key=natural)
    return milestones, notes


def git(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", *args],
        cwd=project_dir(),
        capture_output=True,
        text=True,
        check=False,
    )


class Tree:
    """Everything under a board (`.pm/` by default): in the working tree, or at a git ref."""

    def __init__(self, ref: str | None = None, base: str = ".pm") -> None:
        self.ref = ref
        self.base = base
        self.ok = True
        self.files: set[str] = set()
        self.kids: dict[str, dict[str, bool]] = {}
        if ref is None:
            top = project_dir()
            for dirpath, dirnames, filenames in os.walk(top / base):
                rel = pathlib.Path(dirpath).relative_to(top).as_posix()
                for name in dirnames:  # an empty directory is still an item
                    self._add(f"{rel}/{name}", True)
                for name in filenames:
                    self._add(f"{rel}/{name}", False)
            return
        listed = git("ls-tree", "-r", "-z", "--name-only", ref, "--", f"{base}/")
        if listed.returncode != 0:
            self.ok = False
            return
        for path in listed.stdout.split("\0"):
            if path:
                self._add(path, False)

    def _add(self, path: str, is_dir: bool) -> None:
        if not is_dir:
            self.files.add(path)
        parent, _, name = path.rpartition("/")
        while parent:
            siblings = self.kids.setdefault(parent, {})
            siblings[name] = siblings.get(name, False) or is_dir
            is_dir = True
            parent, _, name = parent.rpartition("/")

    def children(self, directory: str) -> list[tuple[str, bool]]:
        """(name, is_dir) for each entry directly inside DIRECTORY."""
        return sorted(self.kids.get(directory, {}).items())

    def has_dir(self, path: str) -> bool:
        parent, _, name = path.rpartition("/")
        return self.kids.get(parent, {}).get(name) is True

    def read_many(self, paths: list[str]) -> dict[str, str]:
        """The text of each of PATHS that exists."""
        if not paths:
            return {}
        texts: dict[str, str] = {}
        if self.ref is None:
            for path in paths:
                try:
                    texts[path] = (project_dir() / path).read_text(encoding="utf-8", errors="replace")
                except OSError:
                    pass
            return texts
        batch = subprocess.run(
            ["git", "cat-file", "--batch"],
            cwd=project_dir(),
            input="".join(f"{self.ref}:{path}\n" for path in paths).encode(),
            capture_output=True,
            check=False,
        )
        data, at = batch.stdout, 0
        for path in paths:
            newline = data.find(b"\n", at)
            if newline < 0:
                break
            header = data[at:newline].split()
            at = newline + 1
            if len(header) != 3:  # "<name> missing"
                continue
            size = int(header[2])
            texts[path] = data[at : at + size].decode("utf-8", "replace")
            at += size + 1
        return texts


def board_tree(workstream: str, ref: str | None = None) -> Tree:
    """WORKSTREAM's board at REF. A private board is never in git: its working tree is the only copy."""
    return Tree(None, PRIVATE_BOARD) if private(workstream) else Tree(ref)


def frontmatter(text: str) -> dict[str, str]:
    """The leading `---` block's keys; a YAML list becomes comma-separated."""
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}
    meta: dict[str, str] = {}
    key = None
    for line in lines[1:80]:
        if line.strip() == "---":
            break
        found = re.match(r"([A-Za-z_]+):\s*(.*)$", line)
        if found:
            key = found.group(1)
            meta[key] = found.group(2).strip()
        elif key and line.strip().startswith("- "):
            meta[key] += "," + line.strip()[2:]
    return meta


def dep_ids(value: str) -> list[str]:
    ids = (part.strip().strip("\"'") for part in value.strip().strip("[]").split(","))
    return [dep for dep in ids if dep]


def dep_unmet(tree: Tree, dep: str) -> bool:
    """True while the task, milestone, or note DEP names is still open or blocked.

    DEP names work on the same board as the task that depends on it. A name
    that resolves to nothing (dropped, renamed, mistyped) never holds work
    back: the worker's triage deals with it.
    """
    base = tree.base
    found = DEP_TASK.fullmatch(dep)
    if found:
        queue, milestone, task = found.groups()
        return any(
            f"{base}/{queue}/{place}{milestone}/{task}.md" in tree.files for place in ("", "blocked/")
        )
    found = DEP_MILESTONE.fullmatch(dep)
    if found:
        queue, milestone = found.groups()
        return any(tree.has_dir(f"{base}/{queue}/{place}{milestone}") for place in ("", "blocked/"))
    found = DEP_NOTE.fullmatch(dep)
    if found:
        queue, note = found.groups()
        note = f"{note.removesuffix('.md')}.md"
        return bool(NOTE_FILE.fullmatch(note)) and any(
            f"{base}/{queue}/{place}{note}" in tree.files for place in ("", "blocked/")
        )
    return False


def board(tree: Tree, workstream: str) -> dict:
    """Ready milestones and notes in pick order, and what each waiting milestone waits on."""
    root = ws_dir(workstream)
    milestones: dict[str, list[str]] = {}
    notes: list[str] = []
    for name, is_dir in tree.children(root):
        if is_dir and name.startswith("m"):
            milestones[name] = [
                task for task, nested in tree.children(f"{root}/{name}") if not nested and TASK_FILE.fullmatch(task)
            ]
        elif not is_dir and NOTE_FILE.fullmatch(name):
            notes.append(name)
    texts = tree.read_many([f"{root}/{name}/{task}" for name, tasks in milestones.items() for task in tasks])

    ready: list[str] = []
    waiting: dict[str, list[str]] = {}
    for name, tasks in milestones.items():
        held: list[str] = []
        live = 0
        workable = False
        for task in tasks:
            meta = frontmatter(texts.get(f"{root}/{name}/{task}", ""))
            status = meta.get("status", "todo").lower()
            if status in ("done", "abandoned"):
                continue
            live += 1
            if status == "blocked":
                held.append(f"{workstream}/{name}/{task.removesuffix('.md')} (blocked)")
                continue
            unmet = [dep for dep in dep_ids(meta.get("depends_on", "")) if dep_unmet(tree, dep)]
            if not unmet:
                workable = True
                break
            held += unmet
        # No live task at all (no task files, or every one finished) still needs
        # a worker: to triage it, or to close it out.
        if workable or not live:
            ready.append(name)
        else:
            waiting[name] = sorted(set(held))
    return {
        "milestones": sorted(ready, key=natural),
        "notes": sorted(notes, key=natural),
        "waiting": {name: waiting[name] for name in sorted(waiting, key=natural)},
    }


def actionable(workstream: str) -> tuple[list[str], list[str]]:
    """Ready milestones and open inbox notes in the working tree, in pick order."""
    try:
        facts = board(board_tree(workstream), workstream)
        return facts["milestones"], facts["notes"]
    except Exception:
        # Never let a parsing surprise release the loop: fall back to "it exists".
        root = project_dir() / ws_dir(workstream)
        if not root.is_dir():
            return [], []
        return classify([(p.name, p.is_dir()) for p in root.iterdir()])


def actionable_at(ref: str, workstream: str) -> dict | None:
    """`board` facts at REF (a private board's working tree), or None when git cannot read it."""
    tree = board_tree(workstream, ref)
    return board(tree, workstream) if tree.ok else None


def next_pick(workstream: str, milestones: list[str], notes: list[str]) -> str:
    return f"{workstream}/{milestones[0]}" if milestones else f"{workstream}/{notes[0]}"


# A closed inbox note carries the paragraph `/pm done` appends.
RESOLVED = re.compile(r"^\*\*Resolved\b", re.M)
# A milestone README's status field, up to the next bold field on its line.
STATUS_FIELD = re.compile(r"(\*\*Status:\*\*)[^\n]*?(?=[ \t]+\*\*[A-Z][\w ]*:\*\*|[ \t]*$)", re.M)


def is_done(path: pathlib.Path) -> bool:
    """A task or note `/pm done` finished: `status: done`, or a note's **Resolved** paragraph."""
    text = path.read_text(encoding="utf-8", errors="replace")
    if frontmatter(text).get("status", "").lower() == "done":
        return True
    return bool(NOTE_FILE.fullmatch(path.name)) and bool(RESOLVED.search(text))


def task_files(directory: pathlib.Path) -> list[pathlib.Path]:
    if not directory.is_dir():
        return []
    return sorted((p for p in directory.iterdir() if p.is_file() and TASK_FILE.fullmatch(p.name)), key=lambda p: natural(p.name))


def rewrite(path: pathlib.Path, *changes: tuple[str, object]) -> None:
    """Apply (pattern, replacement) substitutions to PATH, multiline, writing only on change."""
    if not path.is_file():
        return
    before = path.read_text(encoding="utf-8")
    after = before
    for pattern, replacement in changes:
        after = re.sub(pattern, replacement, after, flags=re.M)
    if after != before:
        path.write_text(after, encoding="utf-8")


def tidy(workstream: str) -> dict:
    """Move a private board's finished work into its `done/` folders: the moves `/pm done` makes.

    Nothing checks a private board's moves, because none are staged, and
    finished work left in the open tree misleads every later pick: a done task
    there still holds back the tasks that depend on it, and a finished
    milestone is dispatched again. So `board`, `outcome` and `tidy` move
    - a task whose `status:` is done to `mN/done/`, marking its table row DONE;
    - a milestone with no open task left and at least one done to `done/mN/`,
      with `**Status:** done` and its workstream checkbox checked;
    - an inbox note with its `**Resolved` paragraph (or `status: done`) to
      `done/`, dropping its workstream bullet.
    A move whose destination already exists is skipped and reported, never
    overwritten. The public board is never touched: its moves are commits.
    """
    moved: list[str] = []
    skipped: list[str] = []
    root = project_dir() / ws_dir(workstream)
    if not private(workstream) or not root.is_dir():
        return {"moved": moved, "skipped": skipped}

    def free(source: pathlib.Path, target: pathlib.Path) -> bool:
        if target.exists():
            skipped.append(f"{source.relative_to(root).as_posix()}: {target.relative_to(root).as_posix()} already exists")
            return False
        return True

    def move(source: pathlib.Path, target: pathlib.Path) -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        source.rename(target)
        moved.append(f"{source.relative_to(root).as_posix()} -> {target.relative_to(root).as_posix()}")

    def done_row(found: re.Match) -> str:
        head, title, tail = found.groups()
        return found.group(0) if "**DONE**" in title else f"{head}{title} — **DONE**{tail}"

    readme = root / "README.md"
    for milestone in sorted((p for p in root.iterdir() if p.is_dir() and p.name.startswith("m")), key=lambda p: natural(p.name)):
        for task in task_files(milestone):
            target = milestone / "done" / task.name
            if is_done(task) and free(task, target):
                move(task, target)
                task_id = re.escape(re.match(r"t\d+", task.name).group(0))
                rewrite(milestone / "README.md", (rf"^(\|\s*{task_id}\s*\|)([^|\n]*?)(\s*\|)", done_row))
        target = root / "done" / milestone.name
        if task_files(milestone) or not task_files(milestone / "done") or not free(milestone, target):
            continue
        rewrite(milestone / "README.md", (STATUS_FIELD.pattern, r"\1 done"))
        move(milestone, target)
        name = re.escape(milestone.name)
        rewrite(
            readme,
            (rf"^([ \t]*- \[) (\][ \t]+\*\*{name}\*\*)", r"\1x\2"),
            (rf"\]\((\./)?{name}/", rf"](\g<1>done/{milestone.name}/"),
        )
    for note in sorted((p for p in root.iterdir() if p.is_file() and NOTE_FILE.fullmatch(p.name)), key=lambda p: natural(p.name)):
        target = root / "done" / note.name
        if is_done(note) and free(note, target):
            move(note, target)
            name = re.escape(note.name)
            rewrite(
                readme,
                (rf"^- \[{re.escape(note.stem)}\]\((\./)?{name}\)[^\n]*\n?", ""),
                (rf"\]\((\./)?{name}\)", rf"](\g<1>done/{note.name})"),
            )
    return {"moved": moved, "skipped": skipped}


def tidied(workstream: str) -> dict:
    """`tidy`'s report for a JSON payload: empty when nothing moved; a failure is reported, never raised."""
    try:
        report = tidy(workstream)
    except (OSError, UnicodeError) as error:
        report = {"moved": [], "skipped": [f"tidy stopped: {error}"]}
    return {"tidied": report} if report["moved"] or report["skipped"] else {}


def title_line(text: str) -> str:
    """An item's title: a task's `title:`, else its first line of text without the heading `#`s."""
    title = frontmatter(text).get("title", "").strip("\"' ")
    first = next((line.strip().lstrip("#").strip() for line in text.splitlines() if line.strip()), "")
    return (title or first)[:160]


def find_private(terms: list[str]) -> list[str]:
    """Every private workstream's open and blocked items whose text holds any of TERMS, case ignored.

    Whoever files on one private workstream sees only that one, and public
    checks read origin/main, which never has the private board: a new
    workstream once got four items an older one already held, decisions and
    all. So list each note (`<workstream>/NNN`), milestone README
    (`<workstream>/mN`) and task (`<workstream>/mN/tNNN`) that holds a term,
    marked `(blocked)` when parked, with its title and the terms it holds.
    Work under `done/` is history and reference files are not items: neither
    is listed. No private board lists nothing.
    """
    tree = Tree(None, PRIVATE_BOARD)

    def kids(directory: str) -> list[tuple[str, bool]]:
        return sorted(tree.children(directory), key=lambda kid: natural(kid[0]))

    items: list[tuple[str, str]] = []  # (label, path)
    for queue, is_dir in kids(PRIVATE_BOARD):
        if not is_dir or not re.fullmatch(WS, queue):
            continue
        label = f"{PRIVATE_BOARD}/{queue}"
        for place, mark in ((label, ""), (f"{label}/blocked", " (blocked)")):
            for name, nested in kids(place):
                if not nested and NOTE_FILE.fullmatch(name):
                    items.append((f"{label}/{name.removesuffix('.md')}{mark}", f"{place}/{name}"))
                elif nested and name.startswith("m"):
                    for task, deeper in kids(f"{place}/{name}"):
                        if not deeper and (task == "README.md" or TASK_FILE.fullmatch(task)):
                            item = name if task == "README.md" else f"{name}/{task.removesuffix('.md')}"
                            items.append((f"{label}/{item}{mark}", f"{place}/{name}/{task}"))
    texts = tree.read_many([path for _, path in items])
    found: list[str] = []
    for label, path in items:
        text = texts.get(path, "")
        folded = text.casefold()
        held = [term for term in terms if term.casefold() in folded]
        if held:
            found.append(f"{label}: {title_line(text)} [{', '.join(held)}]")
    return found


def pid_alive(pid: object) -> bool:
    if not isinstance(pid, int) or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False
    return True


def listener_alive(state: dict) -> bool:
    """True when the pid in a listener's state is a running `wait`.

    A bare pid check is not enough: after a reboot or a long uptime the number
    belongs to some other process, and the loop would wait on it forever.
    """
    pid = state.get("pid")
    if not pid_alive(pid):
        return False
    try:
        shown = subprocess.run(
            ["ps", "-o", "command=", "-p", str(pid)], capture_output=True, text=True, timeout=5, check=False
        )
    except Exception:
        return True  # no `ps` here: the pid check is all there is
    return shown.returncode == 0 and "loopx-guard" in shown.stdout and " wait" in shown.stdout


def item_open_locally(workstream: str, item: str) -> bool:
    root = project_dir() / ws_dir(workstream)
    stem = item.removesuffix(".md")
    return (root / stem).is_dir() or (root / f"{stem}.md").is_file() or any(root.glob(f"{stem}-*"))


def nothing_unpushed() -> bool:
    """True when every local commit is already on origin/main (as last fetched)."""
    return git("merge-base", "--is-ancestor", "HEAD", REMOTE_REF).returncode == 0


def tree_clean() -> bool:
    status = git("status", "--porcelain")
    return status.returncode == 0 and not status.stdout.strip()


def inflight_verdict(inflight: dict) -> str:
    """`running`, `finished`, or `lost` for a dispatched worker.

    Mutates INFLIGHT to remember when its item was first seen gone.
    """
    now = time.time()
    since = inflight.get("since")
    if not isinstance(since, (int, float)):
        return "lost"
    age = now - since
    found = ITEM_LABEL.fullmatch(str(inflight.get("label", "")))
    if not found or not inflight.get("was_open"):
        # A routine, a CI fix, or an item that was not open when dispatched
        # (a blocked one being revived): no board signal, only the timer.
        limit = INFLIGHT_MAX if found else INFLIGHT_UNTRACKED_MAX
        return "running" if age < limit else "lost"
    if age >= INFLIGHT_MAX:
        return "lost"
    if item_open_locally(*found.groups()):
        return "running"
    gone = inflight.get("gone_since")
    if not isinstance(gone, (int, float)):
        gone = inflight["gone_since"] = now
    if tree_clean() and nothing_unpushed():
        return "finished"
    return "running" if now - gone < INFLIGHT_LAND_GRACE else "lost"


def same_label(a: object, b: str) -> bool:
    return isinstance(a, str) and bool(a) and a.removesuffix(".md") == b.removesuffix(".md")


def drop_inflight(state: dict) -> dict | None:
    """Remove STATE's in-flight mark, keeping it as `last_inflight` for `diagnose`."""
    inflight = state.pop("inflight", None)
    if isinstance(inflight, dict):
        state["last_inflight"] = inflight
    return inflight


def settle_label(label: str) -> tuple[bool, str]:
    """Clear the calling session's in-flight mark if it is for LABEL, and say why not."""
    path = calling_session()
    if path is None or not path.is_file():
        return False, "no loop is armed in this session"
    state = read_json(path)
    current = (state.get("inflight") or {}).get("label")
    if not current:
        return False, "nothing was in flight: the mark was already settled"
    if not same_label(current, label):
        return False, f"{current} is in flight, not {label}"
    drop_inflight(state)
    write_json(path, state)
    return True, "settled"


def parse_time(text: object) -> float | None:
    if not isinstance(text, str) or not text:
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def call_summary(tool_input: object) -> str:
    """The call for a report: a long command keeps its start and its end, where the part that
    holds it often is (a trailing `&`, an `rm` after a here-document)."""
    if isinstance(tool_input, dict) and isinstance(tool_input.get("command"), str):
        command = tool_input["command"]
        cut = len(command) - 2 * SUMMARY_END
        if cut <= 0:
            return command
        return f"{command[:SUMMARY_END]} ...[{cut} characters cut]... {command[-SUMMARY_END:]}"
    try:
        return json.dumps(tool_input)[:300]
    except (TypeError, ValueError):
        return ""


def read_transcript(path: object) -> dict:
    """What a worker's transcript says: how long it has been quiet, its open tool calls, how it ended.

    Reads only the tail of the JSONL file Claude Code writes for a background
    agent. The format is Claude Code's own: whatever cannot be read degrades
    to the file's age alone, and nothing here ever stops a worker.
    """
    now = time.time()
    facts: dict = {"readable": False, "quiet_for": None, "pending": [], "ended": False, "last_text": ""}
    if not isinstance(path, str) or not path:
        return facts
    file = pathlib.Path(path)
    try:
        stat = file.stat()
        with file.open("rb") as handle:
            if stat.st_size > TRANSCRIPT_TAIL:
                handle.seek(stat.st_size - TRANSCRIPT_TAIL)
                handle.readline()  # drop the partial first line
            # One record per "\n". Never splitlines(): JSON strings may hold a raw
            # U+2028 or U+2029, which splitlines() would break a record on.
            lines = handle.read().decode("utf-8", "replace").split("\n")
    except OSError:
        return facts
    facts["readable"] = True
    facts["quiet_for"] = max(now - stat.st_mtime, 0.0)
    calls: dict[str, dict] = {}
    answered: set[str] = set()
    last_result_at: float | None = None
    for line in lines:
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if not isinstance(record, dict) or record.get("type") not in ("assistant", "user"):
            continue
        message = record.get("message")
        if not isinstance(message, dict):
            continue
        facts["ended"] = record["type"] == "assistant" and message.get("stop_reason") == "end_turn"
        content = message.get("content")
        for block in content if isinstance(content, list) else []:
            if not isinstance(block, dict):
                continue
            kind = block.get("type")
            if kind == "tool_use" and isinstance(block.get("id"), str):
                calls[block["id"]] = {
                    "tool": str(block.get("name", "")),
                    "input": block.get("input"),
                    "at": parse_time(record.get("timestamp")),
                }
            elif kind == "tool_result" and isinstance(block.get("tool_use_id"), str):
                answered.add(block["tool_use_id"])
                at = parse_time(record.get("timestamp"))
                if at is not None and (last_result_at is None or at > last_result_at):
                    last_result_at = at
            elif kind == "text" and record["type"] == "assistant":
                facts["last_text"] = str(block.get("text", ""))[:300]
    for call_id, call in calls.items():
        if call_id not in answered:
            # Claude Code runs a batch's calls one after another, so a queued call starts only
            # when its siblings return: count its wait from the latest result, not its own write.
            since = call["at"]
            if since is not None and last_result_at is not None:
                since = max(since, last_result_at)
            waited = now - since if since is not None else facts["quiet_for"]
            facts["pending"].append(
                {"tool": call["tool"], "waited": max(waited, 0.0), "command": call_summary(call["input"])}
            )
    return facts


def stuck_calls(facts: dict, stall: float = WATCH_STALL) -> list[dict]:
    return [p for p in facts["pending"] if p["tool"] not in LONG_TOOLS and p["waited"] >= stall]


def worker_state(facts: dict, stall: float = WATCH_STALL, idle: float = WATCH_IDLE) -> str:
    """`stalled`, `idle`, `ended`, `active`, or `unknown`, from `read_transcript` facts."""
    if not facts["readable"]:
        return "unknown"
    if stuck_calls(facts, stall):
        return "stalled"
    if facts["quiet_for"] >= idle:
        return "idle"
    return "ended" if facts["ended"] else "active"


WORKER_ADVICE = {
    "stalled": (
        "A tool call never returned: almost always an approval prompt nobody can answer in "
        "the background. Stop the worker (TaskStop), stash any leftovers, and dispatch the "
        "same label once more with the stalled call quoted and how to avoid it. A second "
        "stall ends it: block the item (a routine: record the run failed)."
    ),
    "idle": (
        "Nothing written for a long time. If its last message says it waits on its own "
        "background work, send it one follow-up asking for its result; otherwise handle it "
        "like a stall."
    ),
    "ended": (
        "The worker ended its turn. If no result block reached you, it waits on its own "
        "background work: keep waiting, or send one follow-up if that work should be done."
    ),
    "active": "The worker is still making progress. Keep waiting.",
    "unknown": (
        "No readable transcript. Pass the worker's output file (`diagnose <path>`), or judge "
        "by the in-flight age."
    ),
}


def parse_duration(text: str) -> float | None:
    match = DURATION.fullmatch(text.strip().lower())
    if not match:
        return None
    seconds = float(match.group(1)) * DURATION_UNITS[match.group(2)]
    return seconds if seconds > 0 else None


def parse_routines(text: str) -> tuple[list[dict], int, list[str]]:
    """Routines, the daily budget, and problems from a routine README.

    Rows look like `| cli-qa | /qa-find-bugs-cli w1 LAND=1 | 30m | always | |`:
    a name, any command, an interval, an optional `when` (`always`, the
    default, or `changed`), and optional comma-separated `paths` that gate a
    `changed` row. A line like `Budget: 4 runs/day` overrides the default
    budget. The command is opaque here: the routine worker runs it.
    """
    routines, problems, seen = [], [], set()
    budget = ROUTINE_BUDGET
    for line in text.splitlines():
        found = re.match(r"\s*\**budget:?\**:?\s*(\d+)", line, re.IGNORECASE)
        if found:
            budget = int(found.group(1))
            continue
        if not line.strip().startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        name = cells[0].strip("`")
        if name.lower() == "name" or not name or set(name) <= set("-: "):
            continue  # the header or its separator
        if len(cells) < 3:
            problems.append(f"{name!r}: a row needs name, command, and every")
            continue
        command = cells[1].strip("`").strip()
        every = cells[2].strip("`")
        when = (cells[3].strip("`") if len(cells) > 3 and cells[3] else "always").lower()
        paths = [p.strip().strip("`").rstrip("/") for p in (cells[4] if len(cells) > 4 else "").split(",")]
        paths = [p for p in paths if p]
        interval = parse_duration(every)
        if not ROUTINE_NAME.fullmatch(name):
            problems.append(f"{name!r} is not a routine name like cli-qa (lowercase, digits, dashes)")
        elif not command:
            problems.append(f"{name}: no command")
        elif interval is None:
            problems.append(f"{name}: {every!r} is not an interval like 24h or 3d")
        elif when not in WHEN:
            problems.append(f"{name}: when must be changed or always, not {when!r}")
        elif any(p.startswith(("/", "-")) or ".." in p.split("/") for p in paths):
            problems.append(f"{name}: paths must be repository-relative, not {', '.join(paths)!r}")
        elif name in seen:
            problems.append(f"{name}: listed twice")
        else:
            seen.add(name)
            routines.append({"name": name, "command": command, "every": interval, "when": when, "paths": paths})
    return routines, budget, problems


def routine_state_path(workstream: str) -> pathlib.Path:
    return state_dir() / f"routine-{state_name(workstream)}.state"


def routine_list(workstream: str, ref: str = REMOTE_REF) -> str | None:
    """The workstream's routine README at REF (a private board's from its working tree), or None."""
    rel = f"{ws_dir(workstream)}/routine/README.md"
    if private(workstream):
        try:
            return (project_dir() / rel).read_text(encoding="utf-8", errors="replace")
        except OSError:
            return None
    shown = git("show", f"{ref}:{rel}")
    return shown.stdout if shown.returncode == 0 else None


def due_routine(workstream: str, ref: str = REMOTE_REF) -> dict:
    """The first due routine at REF, or why none is: {"due": {...} | None, ...}."""
    listed = routine_list(workstream, ref)
    if listed is None:
        return {"due": None, "reason": "no routine list", "problems": [], "next_in": None}
    routines, budget, problems = parse_routines(listed)
    if not routines:
        return {"due": None, "reason": "routine list is empty", "problems": problems, "next_in": None}

    state = read_json(routine_state_path(workstream))
    now = time.time()
    runs = [t for t in state.get("runs", []) if isinstance(t, (int, float)) and now - t < 86400]
    if len(runs) >= budget:
        return {
            "due": None,
            "reason": f"daily budget of {budget} routine runs is spent",
            "problems": problems,
            # The budget frees up as the oldest run in the window ages out.
            "next_in": max(min(runs) + 86400 - now, 0.0),
        }

    entries = state.get("routines", {}) if isinstance(state.get("routines"), dict) else {}
    waiting = []
    next_in = None  # seconds until the soonest routine's interval passes
    for routine in routines:
        name, paths = routine["name"], routine["paths"]
        missing = [p for p in paths if git("cat-file", "-e", f"{ref}:{p}").returncode != 0]
        if missing:
            problems.append(f"{name}: no {', '.join(missing)} on {ref}")
            continue
        entry = entries.get(name, {})
        interval = entry.get("interval") if isinstance(entry.get("interval"), (int, float)) else routine["every"]
        if routine["when"] == "always":
            interval = routine["every"]  # fixed cadence: no backoff
        if int(entry.get("failures", 0)) >= ROUTINE_FAILURES_BEFORE_PAUSE:
            interval = max(interval, ROUTINE_PAUSED_INTERVAL)  # it keeps failing: one try a day
        last_run, last_sha = entry.get("last_run"), entry.get("last_sha")
        if isinstance(last_run, (int, float)) and now - last_run < interval:
            remaining = interval - (now - last_run)
            next_in = remaining if next_in is None else min(next_in, remaining)
            waiting.append(f"{name}: next in {remaining / 3600:.1f} h")
            continue
        if routine["when"] == "changed" and isinstance(last_sha, str) and last_sha:
            changed = git("log", "-1", "--format=%H", f"{last_sha}..{ref}", "--", *paths)
            # An unknown SHA (history rewritten, shallow clone) counts as changed.
            if changed.returncode == 0 and not changed.stdout.strip():
                waiting.append(f"{name}: no change since {last_sha[:9]}")
                continue
        return {
            "due": {
                "name": name,
                "command": routine["command"],
                "when": routine["when"],
                "paths": paths,
                "interval_hours": round(interval / 3600, 2),
            },
            "problems": problems,
        }
    # A `changed` row waiting only for a commit has no time to wake for: the
    # board poll notices the commit.
    return {"due": None, "reason": "; ".join(waiting) or "nothing due", "problems": problems, "next_in": next_in}


def record_pushes(workstream: str, shas: list[str]) -> None:
    """Remember commits this loop pushed, so their CI results get read."""
    full = []
    for sha in shas:
        resolved = git("rev-parse", "--verify", "-q", f"{sha}^{{commit}}")
        if resolved.returncode == 0 and resolved.stdout.strip():
            full.append(resolved.stdout.strip())
    if not full:
        return
    path = ci_state_path(workstream)
    state = read_json(path)
    now = time.time()
    pushes = [p for p in state.get("pushes", []) if isinstance(p, dict) and now - p.get("at", 0) < CI_WINDOW]
    known = {p.get("sha") for p in pushes}
    pushes += [{"sha": sha, "at": now} for sha in full if sha not in known]
    state["pushes"] = pushes
    write_json(path, state)


def ci_slug(workflow: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", workflow.lower()).strip("-")[:60] or "workflow"


def gh_runs() -> list | None:
    """Recent workflow runs on main, oldest first; None when `gh` cannot say."""
    if not shutil.which("gh"):
        return None
    try:
        listed = subprocess.run(
            [
                "gh", "run", "list", "--branch", "main", "--limit", str(CI_RUNS),
                "--json", "databaseId,workflowName,headSha,status,conclusion,attempt,createdAt,url",
            ],
            cwd=project_dir(), capture_output=True, text=True, timeout=45, check=False,
        )
        runs = json.loads(listed.stdout) if listed.returncode == 0 else None
    except Exception:
        return None
    if not isinstance(runs, list):
        return None
    return sorted((r for r in runs if isinstance(r, dict)), key=lambda r: str(r.get("createdAt", "")))


# The job fields `.github/workflows/ci-cli-runner-retry.yml` reads, projected
# the same way, so the guard and the retry agree on which runs were starved.
JOBS_JQ = '.jobs[] | {name, conclusion, steps: ((.steps // []) | length), runner: (.runner_name // "")}'


def starved_jobs(run: dict, cache: dict) -> list[str]:
    """The jobs that never got a runner, when they are all a failed run's failures.

    This is the retry workflow's test: every job that neither passed nor was
    skipped was cancelled with no steps and no runner ("The job was not
    acquired by Runner of type hosted even after multiple attempts"). Such a
    run is a hosted-runner outage, not a verdict on its commit. An empty list
    means a real failure, which is also the answer when `gh` cannot list the
    jobs; only a definite answer is cached, keyed by run and attempt, since a
    re-run attempt can end differently.
    """
    run_id, attempt = run.get("databaseId"), run.get("attempt") or 1
    if not isinstance(run_id, int) or not isinstance(attempt, int):
        return []
    key = f"{run_id}:{attempt}"
    if isinstance(cache.get(key), list):
        return cache[key]
    try:
        listed = subprocess.run(
            [
                "gh", "api", "--paginate",
                f"repos/{{owner}}/{{repo}}/actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100",
                "--jq", JOBS_JQ,
            ],
            cwd=project_dir(), capture_output=True, text=True, timeout=30, check=False,
        )
        jobs = [json.loads(line) for line in listed.stdout.splitlines() if line.strip()] if listed.returncode == 0 else []
    except Exception:
        jobs = []
    if not jobs or not all(isinstance(job, dict) for job in jobs):
        return []
    failed = [job for job in jobs if job.get("conclusion") not in ("success", "skipped")]
    unassigned = [
        job for job in failed if job.get("conclusion") == "cancelled" and job.get("steps") == 0 and job.get("runner") == ""
    ]
    cache[key] = [str(job.get("name", "")) for job in unassigned] if len(unassigned) == len(failed) else []
    return cache[key]


def carries_ours(workflow: str, run: dict, after: str, ours: set) -> bool:
    """Whether RUN is a verdict on a commit in OURS.

    A push run judges its head commit. A batch run judges every commit since
    AFTER, the commit of the verdict before it, that touches its paths.
    """
    head = str(run.get("headSha", ""))
    if workflow not in BATCH_RUNS:
        return head in ours

    def reaches(sha: str, tip: str) -> bool:
        return bool(tip) and git("merge-base", "--is-ancestor", sha, tip).returncode == 0

    return any(
        reaches(sha, head)
        and not reaches(sha, after)
        and git("show", "--format=", "--name-only", sha, "--", *BATCH_RUNS[workflow]).stdout.strip()
        for sha in ours
    )


def verdicts(workflow: str, by_workflow: dict[str, list[dict]], ours: set) -> list[dict]:
    """WORKFLOW's runs, oldest first, that can say whether it is red.

    Once a selected workflow failed on our commit, a pass on someone else's
    commit is dropped, and a pass of its full run counts instead.
    """
    sequence = by_workflow[workflow]
    if workflow not in SELECTED_RUNS:
        return sequence
    failed = [r for r in sequence if r.get("conclusion") == "failure" and r.get("headSha") in ours]
    if not failed:
        return sequence
    since = str(failed[0].get("createdAt", ""))
    kept = [
        r for r in sequence
        if r.get("conclusion") != "success" or r.get("headSha") in ours or str(r.get("createdAt", "")) < since
    ]
    kept += [r for r in by_workflow.get(SELECTED_RUNS[workflow], []) if r.get("conclusion") == "success"]
    return sorted(kept, key=lambda r: str(r.get("createdAt", "")))


def own_ci(workstream: str, mark: bool = False) -> dict:
    """Workflows on main that one of this loop's pushes turned red.

    A workflow is *ours* when the first failing run of its current red streak
    is on a commit this loop pushed. It stays ours until a run passes, and is
    reported again only when another of our commits (a fix attempt) fails too.
    Red that began on someone else's commit is theirs: never reported here.
    `carries_ours` and `verdicts` say how scheduled and selected runs count.
    A failed run whose failed jobs all never got a runner (`starved_jobs`) is
    no verdict: it is left out of the streak, so it neither starts one nor
    counts as another attempt, and when it is on our commit it is listed under
    `starved` while no later run has passed.
    With MARK the reported runs are remembered, so the next call is quiet.
    """
    path = ci_state_path(workstream)
    state = read_json(path)
    now = time.time()
    pushes = [p for p in state.get("pushes", []) if isinstance(p, dict) and now - p.get("at", 0) < CI_WINDOW]
    owned = state.get("owned") if isinstance(state.get("owned"), dict) else {}
    owned = {
        workflow: entry
        for workflow, entry in owned.items()
        if isinstance(entry, dict) and isinstance(entry.get("reported"), list) and now - entry.get("at", now) < CI_OWNED_MAX
    }
    quiet = {"own_failures": [], "still_red": sorted(owned), "starved": [], "pending": 0, "watch": False}
    if not pushes and not owned:
        return {"checked": False, "reason": "no pushes to watch", **quiet}
    runs = gh_runs()
    if runs is None:
        return {"checked": False, "reason": "gh is missing or not signed in: CI was not checked", **quiet}

    ours = {p.get("sha") for p in pushes}
    jobs = state.get("jobs") if isinstance(state.get("jobs"), dict) else {}
    by_workflow: dict[str, list[dict]] = {}
    for run in runs:
        by_workflow.setdefault(str(run.get("workflowName", "")), []).append(run)
    failures = []
    starved = []
    pending = 0
    for workflow in by_workflow:
        sequence = verdicts(workflow, by_workflow, ours)
        pending += sum(1 for r in sequence if r.get("status") != "completed" and r.get("headSha") in ours)
        settled = [r for r in sequence if r.get("status") == "completed" and r.get("conclusion") in ("success", "failure")]
        trailing: list[dict] = []
        for run in reversed(settled):
            if run.get("conclusion") != "failure":
                break
            trailing.insert(0, run)
        judged = str(settled[-len(trailing) - 1].get("headSha", "")) if len(settled) > len(trailing) else ""
        if trailing and workflow not in owned and not any(carries_ours(workflow, r, judged, ours) for r in trailing):
            continue  # red with none of our commits in it: no need to read its jobs
        streak: list[dict] = []
        no_verdict: dict[object, str] = {}  # starved run id -> its commit
        mine = set()  # runs that judge a commit of ours
        for run in trailing:
            names = starved_jobs(run, jobs)
            is_mine = carries_ours(workflow, run, judged, ours)
            if not names:
                streak.append(run)
                judged = str(run.get("headSha", ""))
                if is_mine:
                    mine.add(run.get("databaseId"))
                continue
            no_verdict[run.get("databaseId")] = run.get("headSha", "")
            if is_mine:
                starved.append(
                    {
                        "workflow": workflow,
                        "run": run.get("databaseId"),
                        "url": run.get("url", ""),
                        "sha": str(run.get("headSha", ""))[:9],
                        "jobs": names,
                    }
                )
        if not streak:
            if settled:
                owned.pop(workflow, None)  # green again, or red only for want of a runner
            continue
        entry = owned.get(workflow)
        if isinstance(entry, dict):
            # State written before starved runs were told apart may hold them: forget them.
            entry["reported"] = [r for r in entry["reported"] if r not in no_verdict]
            if entry.get("since") in set(no_verdict.values()) - {r.get("headSha") for r in streak}:
                del owned[workflow]  # its red began on a starved run, so it never was red
                entry = None
        if not isinstance(entry, dict):
            if streak[0].get("databaseId") not in mine:
                continue  # it went red on someone else's commit
            entry = owned[workflow] = {"since": streak[0].get("headSha", ""), "reported": [], "at": now}
        fresh = [r for r in streak if r.get("databaseId") in mine and r.get("databaseId") not in entry["reported"]]
        if fresh:
            failures.append(
                {
                    "workflow": workflow,
                    "label": f"ci:{ci_slug(workflow)}",
                    "since": str(entry.get("since", ""))[:9],
                    "run": fresh[-1].get("databaseId"),
                    "url": fresh[-1].get("url", ""),
                    "attempt": len(entry["reported"]) + 1,
                }
            )
            if mark:
                entry["reported"] += [r.get("databaseId") for r in fresh]
    state["pushes"] = pushes
    state["owned"] = owned
    listed = {str(run.get("databaseId")) for run in runs}
    state["jobs"] = {key: names for key, names in jobs.items() if key.split(":")[0] in listed}
    write_json(path, state)
    recent = any(now - p.get("at", 0) < 1200 for p in pushes)
    return {
        "checked": True,
        "own_failures": failures,
        "still_red": sorted(owned),
        "starved": starved,
        "pending": pending,
        "watch": bool(pending or recent),
    }


def blocked_review(workstream: str) -> tuple[list[str], int]:
    """Blocked items whose content changed since `board` last listed them, and the count of the rest."""
    current: dict[str, str] = {}
    blocked = f"{ws_dir(workstream)}/blocked"

    def item(name: str, is_dir: bool) -> bool:
        """A blocked milestone (`mN/`) or inbox note (`NNN.md`), not a reference file parked beside them."""
        return name.startswith("m") if is_dir else bool(NOTE_FILE.fullmatch(name))

    if private(workstream):
        # Not in git, so no blob or tree hashes: digest each item's files instead.
        top = project_dir() / blocked
        for entry in sorted(top.iterdir()) if top.is_dir() else []:
            if not item(entry.name, entry.is_dir()):
                continue
            digest = hashlib.sha1()
            for file in sorted(p for p in [entry, *entry.rglob("*")] if p.is_file()):
                try:
                    digest.update(file.relative_to(top).as_posix().encode() + b"\0" + file.read_bytes())
                except OSError:
                    pass
            current[entry.name] = digest.hexdigest()
    else:
        listed = git("ls-tree", "HEAD", "--", f"{blocked}/")
        if listed.returncode == 0:
            for line in listed.stdout.splitlines():
                meta, _, path = line.partition("\t")
                parts = meta.split()
                name = path.rsplit("/", 1)[-1]
                if len(parts) >= 3 and path and item(name, parts[1] == "tree"):
                    current[name] = parts[2]
    path = board_state_path(workstream)
    seen = read_json(path).get("blocked")
    seen = seen if isinstance(seen, dict) else {}
    review = sorted((name for name, sha in current.items() if seen.get(name) != sha), key=natural)
    write_json(path, {"blocked": current})
    return review, len(current) - len(review)


def env_facts(workstream: str) -> tuple[list[dict], list[str]]:
    """The workstream's live host facts, and the keys whose check just passed.

    A fact older than ENV_MAX is dropped unless set again. A fact with a check
    is dropped once its check exits 0, and then every blocked item is listed
    for review again: one of them may have been waiting on exactly that.
    """
    path = env_path(workstream)
    stored = read_json(path).get("facts")
    stored = stored if isinstance(stored, dict) else {}
    now = time.time()
    kept: dict[str, dict] = {}
    cleared: list[str] = []
    for key, fact in stored.items():
        if not ENV_KEY.fullmatch(str(key)) or not isinstance(fact, dict):
            continue
        since = fact.get("since")
        if not isinstance(since, (int, float)) or now - since >= ENV_MAX:
            continue
        check = fact.get("check")
        if isinstance(check, str) and check.strip():
            try:
                passed = subprocess.run(
                    check, shell=True, cwd=project_dir(), stdin=subprocess.DEVNULL,
                    capture_output=True, timeout=ENV_CHECK_TIMEOUT, check=False,
                ).returncode == 0
            except Exception:
                passed = False
            if passed:
                cleared.append(key)
                continue
        kept[key] = fact
    if len(kept) != len(stored):
        write_json(path, {"facts": kept})
    if cleared:
        try:
            board_state_path(workstream).unlink()
        except OSError:
            pass
    listing = [
        {"key": key, "text": str(fact.get("text", "")), "user": bool(fact.get("user"))}
        | ({"check": fact["check"]} if fact.get("check") else {})
        for key, fact in sorted(kept.items())
    ]
    return listing, cleared


def allow(path: pathlib.Path | None = None) -> None:
    """Let the stop through, removing PATH (the session's mark) when given."""
    if path is not None:
        try:
            path.unlink()
        except OSError:
            pass
    print("{}")
    sys.exit(0)


def read_payload() -> dict:
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return {}
    return payload if isinstance(payload, dict) else {}


def check_workstream(workstream: str) -> None:
    if not WORKSTREAM.fullmatch(workstream):
        print(
            f"loopx guard: {workstream!r} is not a workstream id like w2, w3-routine, or {PRIVATE_BOARD}/w1",
            file=sys.stderr,
        )
        sys.exit(2)
    if private(workstream):
        # The private board must never reach a commit: refuse it the moment git would track it.
        exposed = private_exposure(workstream)
        if exposed:
            print(
                f"loopx guard: {PRIVATE_BOARD} is not safely private here: {exposed}. Fix that before looping on it.",
                file=sys.stderr,
            )
            sys.exit(2)


def private_exposure(workstream: str) -> str | None:
    """Why git would track WORKSTREAM's private board, or None while it cannot.

    The board may live outside the checkout, behind a symbolic link. Git never
    follows one, so there it is the link that must be ignored, and the folder
    it leads to must not be in a repository that would track it instead.
    """
    tracked = git("ls-files", "--", ".internal").stdout.strip()
    if tracked:
        return f"git tracks {tracked.splitlines()[0]}"
    path = pathlib.PurePosixPath(workstream)
    link = next((p for p in (*reversed(tuple(path.parents)[:-1]), path) if (project_dir() / p).is_symlink()), None)
    if git("check-ignore", "-q", "--", str(link or path / "README.md")).returncode != 0:
        return ".internal is not gitignored"
    if link is None:
        return None
    board = (project_dir() / path).resolve()
    if not board.is_dir():
        return f"{link} is a link that leads to no {path.name} folder"
    if git("-C", str(board), "rev-parse", "--is-inside-work-tree").stdout.strip() != "true":
        return None
    listed = git("-C", str(board), "ls-files", "--", ".").stdout.strip()
    if listed or git("-C", str(board), "check-ignore", "-q", "--", str(board / "README.md")).returncode != 0:
        return f"{link} is a link into another git repository that does not ignore it"
    return None


def private_leaks(workstream: str, item: str | None, shas: list[str]) -> list[dict]:
    """Where commits SHAS give WORKSTREAM's private board away.

    Its work ships in public commits, so none may name a path under
    `.internal/`, in the message or in an added line, and no message may name
    the private item (`w1/m3`, as the public board's items are cited). A
    hostname such as `ledger.internal` is not a path, and passes.
    """
    named = None
    if item and not PSEUDO_ID.fullmatch(item):
        bare = f"{workstream.removeprefix(f'{PRIVATE_BOARD}/')}/{item.removesuffix('.md')}"
        named = re.compile(rf"(?<![\w./-]){re.escape(bare)}(?![\w-])")
    found: list[dict] = []
    for sha in shas:
        message = git("log", "-1", "--format=%B", sha).stdout.splitlines()
        added = [line for line in git("show", "--format=", "--no-color", "--unified=0", sha).stdout.splitlines() if line.startswith("+")]
        hits = [("message", line) for line in message if PRIVATE_PATH.search(line) or (named and named.search(line))]
        hits += [("diff", line) for line in added if PRIVATE_PATH.search(line)]
        found += [{"sha": sha[:9], "in": where, "text": text.strip()[:160]} for where, text in hits]
    return found


def cmd_start(workstream: str, listen: bool) -> None:
    check_workstream(workstream)
    sweep()
    # A new run starts a fresh idle window and reviews every blocked item once.
    for stale in (wait_path(workstream), board_state_path(workstream)):
        try:
            stale.unlink()
        except OSError:
            pass
    path = calling_session()
    if path is None:
        print(
            "loopx guard not armed: no Claude Code session id here, so no Stop hook "
            "can hold this loop. Follow the skill's exit rules."
        )
        return
    others = [
        p.stem
        for p in state_dir().glob("*.json")
        if p != path and read_json(p).get("workstream") == workstream
    ] if state_dir().is_dir() else []
    if others:
        print(
            f"loopx guard warning: another session ({', '.join(sorted(others))}) has a "
            f"loop armed on {workstream}; two loops on one queue will race for the "
            "same items."
        )
    write_json(
        path,
        {
            "workstream": workstream,
            "started": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "listen": listen,
            "blocks": 0,
            "remaining": None,
        },
    )
    mode = "listens when drained" if listen else "ends when drained (--no-listen)"
    print(f"loopx guard armed for {workstream} in this session only; it {mode}")


def cmd_end() -> None:
    sweep()
    path = calling_session()
    if path is not None and path.is_file():
        workstream = read_json(path).get("workstream")
        path.unlink()
        if isinstance(workstream, str) and WORKSTREAM.fullmatch(workstream):
            try:
                wait_path(workstream).unlink()
            except OSError:
                pass
        print("loopx guard cleared for this session")
    else:
        print("loopx guard was not armed in this session")


def cmd_forget() -> None:
    path = mark_path(read_payload().get("session_id"))
    allow(path)


def worker_label(label: str) -> str | None:
    """LABEL as `outcome` and `routine-done` settle it, or None when no worker has it.

    A routine or CI fix belongs to no workstream: `w3-routine/routine:dashboard-qa` is
    `routine:dashboard-qa`. A mark kept under the longer form never settled,
    and every routine run ended on the in-flight timer instead.
    """
    if ITEM_LABEL.fullmatch(label):
        return label
    bare = re.sub(rf"^{WS_NAME}/", "", label)
    return bare if PSEUDO_ID.fullmatch(bare) else None


def cmd_dispatch(label: str) -> None:
    given, label = label, worker_label(label)
    if label is None:
        print(
            f"loopx guard: {given!r} is not a worker label: use <wN>/<id> for an item, "
            "routine:<name>, or ci:<slug>",
            file=sys.stderr,
        )
        sys.exit(2)
    path = calling_session()
    if path is None or not path.is_file():
        print("loopx guard: no loop armed in this session; nothing marked in flight")
        return
    if label != given:
        print(f"loopx guard: marking {given} as {label}, the label `outcome` and `routine-done` settle")
    state = read_json(path)
    found = ITEM_LABEL.fullmatch(label)
    state["inflight"] = {
        "label": label,
        "since": time.time(),
        # Only an item that is open now can later be seen leaving the open tree.
        "was_open": bool(found) and item_open_locally(*found.groups()),
    }
    state["blocks"] = 0
    write_json(path, state)
    print(f"loopx guard: {label} in flight; launch its worker, then end the turn")


def cmd_settle() -> None:
    path = calling_session()
    if path is None or not path.is_file():
        print("loopx guard: no loop armed in this session")
        return
    state = read_json(path)
    label = (drop_inflight(state) or {}).get("label")
    write_json(path, state)
    print(f"loopx guard: settled {label}" if label else "loopx guard: nothing was in flight")


def cmd_watch(label: str, transcript: str, options: dict[str, float]) -> None:
    label = worker_label(label) or label  # the same label `dispatch` marked
    path = calling_session()
    if path is None or not path.is_file():
        print("loopx watch: no loop is armed in this session; nothing to watch")
        sys.exit(EXIT_SETTLED)

    def inflight_now() -> dict | None:
        inflight = read_json(path).get("inflight") if path.is_file() else None
        return inflight if isinstance(inflight, dict) and same_label(inflight.get("label"), label) else None

    if inflight_now() is None:
        print(f"loopx watch: {label} is not in flight in this session; run `dispatch {label}` first")
        sys.exit(EXIT_SETTLED)
    state = read_json(path)
    state["inflight"]["transcript"] = str(pathlib.Path(transcript).expanduser().absolute())
    write_json(path, state)

    recover = (
        f" Run `python3 scripts/loopx-guard.py diagnose` for the details, then follow "
        "\"A stalled worker\" in `.agents/skills/loopx/SKILL.md`."
    )
    while True:
        inflight = inflight_now()
        if inflight is None:
            print(f"loopx watch: {label} is no longer in flight (verified or settled); nothing to do.")
            sys.exit(EXIT_SETTLED)
        facts = read_transcript(inflight.get("transcript"))
        state_now = worker_state(facts, options["stall"], options["idle"])
        if state_now == "stalled":
            call = max(stuck_calls(facts, options["stall"]), key=lambda c: c["waited"])
            print(
                f"loopx watch: the worker for {label} has waited {call['waited'] / 60:.0f} min on a "
                f"{call['tool']} call that never returned, most likely an approval prompt nobody "
                f"can answer in the background. The call: {call['command']!r}." + recover
            )
            sys.exit(EXIT_STALLED)
        if state_now == "idle":
            print(
                f"loopx watch: the worker for {label} has written nothing for "
                f"{facts['quiet_for'] / 60:.0f} min." + recover
            )
            sys.exit(EXIT_IDLE)
        if inflight_verdict(dict(inflight)) == "lost":
            age = time.time() - float(inflight.get("since") or 0)
            print(f"loopx watch: {label} has been in flight for {age / 3600:.1f} h, past its limit." + recover)
            sys.exit(EXIT_LOST)
        time.sleep(options["poll"])


def cmd_diagnose(transcript: str | None) -> None:
    path = calling_session()
    state = read_json(path) if path is not None and path.is_file() else {}
    live = isinstance(state.get("inflight"), dict)
    inflight = state.get("inflight") if live else state.get("last_inflight")
    inflight = inflight if isinstance(inflight, dict) else {}
    source = transcript or inflight.get("transcript")
    facts = read_transcript(source)
    worker = worker_state(facts)
    since = inflight.get("since")
    print(
        json.dumps(
            {
                "label": inflight.get("label"),
                "in_flight": live,
                "transcript": source,
                "state": worker,
                "dispatched_min_ago": round((time.time() - since) / 60) if isinstance(since, (int, float)) else None,
                "quiet_min": round(facts["quiet_for"] / 60, 1) if facts["quiet_for"] is not None else None,
                "open_calls": [
                    {"tool": c["tool"], "waited_min": round(c["waited"] / 60, 1), "command": c["command"]}
                    for c in facts["pending"]
                ],
                "last_text": facts["last_text"],
                "advice": WORKER_ADVICE[worker],
            }
        )
    )


def cmd_env(workstream: str, args: list[str]) -> None:
    check_workstream(workstream)
    if not args:
        listing, cleared = env_facts(workstream)
        print(json.dumps({"env": listing, "cleared": cleared}))
        return
    path = env_path(workstream)
    stored = read_json(path).get("facts")
    stored = stored if isinstance(stored, dict) else {}
    action, key, rest = args[0], (args[1] if len(args) > 1 else ""), args[2:]
    if not ENV_KEY.fullmatch(key) or action not in ("set", "drop") or (action == "drop" and rest):
        print("loopx guard: usage: env <wN> [set <key> [--user] [--check <cmd>] <text...> | drop <key>]", file=sys.stderr)
        sys.exit(2)
    if action == "drop":
        found = stored.pop(key, None) is not None
        write_json(path, {"facts": stored})
        print(f"loopx guard: dropped {key}" if found else f"loopx guard: {key} was not recorded")
        return
    user, check = False, None
    while rest and rest[0] in ("--user", "--check"):
        if rest[0] == "--user":
            user, rest = True, rest[1:]
        elif len(rest) >= 2:
            check, rest = rest[1], rest[2:]
        else:
            rest = []
    text = " ".join(rest).strip()
    if not text:
        print("loopx guard: env set needs the fact's text", file=sys.stderr)
        sys.exit(2)
    stored[key] = {"text": text, "user": user, "check": check, "since": time.time()}
    write_json(path, {"facts": stored})
    print(f"loopx guard: recorded {key}" + (" (only the user can clear it)" if user else ""))


def cmd_routine_due(workstream: str) -> None:
    check_workstream(workstream)
    print(json.dumps(due_routine(workstream)))


def cmd_routine_done(workstream: str, name: str, result: str) -> None:
    check_workstream(workstream)
    if not ROUTINE_NAME.fullmatch(name) or result not in ("found", "empty", "failed"):
        print("loopx guard: usage: routine-done <wN> <name> found|empty|failed", file=sys.stderr)
        sys.exit(2)
    listed = routine_list(workstream)
    routines, _, _ = parse_routines(listed) if listed is not None else ([], 0, [])
    row = next((r for r in routines if r["name"] == name), None)
    if row is None:
        print(f"loopx guard: {name} is not in {ws_dir(workstream)}/routine/README.md", file=sys.stderr)
        sys.exit(2)

    base = row["every"]
    path = routine_state_path(workstream)
    state = read_json(path)
    now = time.time()
    entries = state.get("routines") if isinstance(state.get("routines"), dict) else {}
    entry = entries.get(name, {})
    previous = entry.get("interval") if isinstance(entry.get("interval"), (int, float)) else base
    failures = int(entry.get("failures", 0)) + 1 if result == "failed" else 0
    if result == "failed":
        # The run never really happened: keep the cadence, and the last SHA a
        # `changed` row is gated on. Three in a row drops it to one try a day.
        interval = base if row["when"] == "always" else max(previous, base)
        if failures >= ROUTINE_FAILURES_BEFORE_PAUSE:
            interval = max(interval, ROUTINE_PAUSED_INTERVAL)
        sha = entry.get("last_sha", "")
        empty_runs = int(entry.get("empty_runs", 0))
    else:
        if row["when"] == "always" or result == "found":
            interval = base
        else:
            interval = min(max(previous, base) * 2, ROUTINE_MAX_INTERVAL)
        sha = git("rev-parse", REMOTE_REF).stdout.strip()
        empty_runs = 0 if result == "found" else int(entry.get("empty_runs", 0)) + 1
    entries[name] = {
        "last_run": now,
        "last_sha": sha,
        "interval": interval,
        "empty_runs": empty_runs,
        "failures": failures,
    }
    runs = [t for t in state.get("runs", []) if isinstance(t, (int, float)) and now - t < 86400]
    write_json(path, {"routines": entries, "runs": [*runs, now]})
    settle_label(f"routine:{name}")
    if result == "failed" and failures >= ROUTINE_FAILURES_BEFORE_PAUSE:
        print(
            f"loopx guard: {name} failed {failures} runs in a row; it now retries once every "
            f"{interval / 3600:.0f} h until a run succeeds. "
            + ("File one inbox note for it with /pm add." if failures == ROUTINE_FAILURES_BEFORE_PAUSE else "")
        )
        return
    if row["when"] == "always" or result == "failed":
        gate = ""
    else:
        gate = f" and only after {', '.join(row['paths']) or 'the repository'} changes"
    print(f"loopx guard: {name} recorded as {result}; next eligible in {interval / 3600:.1f} h{gate}")


def cmd_wait(workstream: str, options: dict[str, float]) -> None:
    check_workstream(workstream)
    floor, cap = options["min"], max(options["max"], options["min"])
    give_up, chunk = options["give-up"], options["chunk"]
    fetch_give_up = options["fetch-give-up"]

    state_file = wait_path(workstream)
    state = read_json(state_file)
    if state.get("pid") != os.getpid() and listener_alive(state):
        print(
            f"loopx wait: a listener (pid {state.get('pid')}) is already running for "
            f"{workstream} and will wake the loop. Do not start another; end the turn."
        )
        sys.exit(EXIT_BUSY)
    now = time.time()  # wall clock: a sleeping laptop still ages the idle window
    since = state.get("since") if isinstance(state.get("since"), (int, float)) else now
    state = {"since": since, "pid": os.getpid()}
    write_json(state_file, state)

    def finish(code: int, message: str, **extra: object) -> None:
        latest = read_json(state_file)
        latest.pop("pid", None)
        latest.update(extra)
        if code in (EXIT_WORK, EXIT_ROUTINE, EXIT_CI):
            latest.pop("since", None)
        write_json(state_file, latest)
        print(message)
        sys.exit(code)

    started = time.time()
    delay = floor
    failing_since = None
    while True:
        routine_in = None
        watch_ci = False
        facts = actionable_at(REMOTE_REF, workstream) if git("fetch", "-q", "origin", "main").returncode == 0 else None
        if facts is None:
            # Offline: keep backing off, and do not pace on a stale routine schedule.
            failing_since = failing_since or time.time()
            down = time.time() - failing_since
            if down >= fetch_give_up:
                finish(
                    EXIT_FETCH,
                    f"loopx wait: git fetch origin main has failed for {down / 60:.0f} min "
                    "straight; check network and push credentials.",
                )
        else:
            failing_since = None
            ci = own_ci(workstream)
            if ci["own_failures"]:
                first = ci["own_failures"][0]
                finish(
                    EXIT_CI,
                    f"loopx wait: one of this loop's pushes turned CI red: {first['workflow']} "
                    f"since {first['since']} ({first['url']}). Run `git pull --rebase`, then "
                    f"`board {workstream}`, and fix it before anything else.",
                )
            watch_ci = ci["watch"]
            milestones, notes = facts["milestones"], facts["notes"]
            if milestones or notes:
                count = len(milestones) + len(notes)
                finish(
                    EXIT_WORK,
                    f"loopx wait: {workstream} has {count} actionable item(s) on "
                    f"{'the private board' if private(workstream) else REMOTE_REF}; "
                    f"next pick {next_pick(workstream, milestones, notes)}. "
                    "Run `git pull --rebase`, then pick it.",
                )
            _, cleared = env_facts(workstream)
            if cleared:
                finish(
                    EXIT_WORK,
                    f"loopx wait: host fact(s) {', '.join(cleared)} cleared for {workstream}, so a "
                    f"blocked item may proceed now. Run `git pull --rebase`, then `board {workstream}`, "
                    "and review every blocked item it lists.",
                )
            # Board work was checked first and always wins; only then a routine.
            schedule = due_routine(workstream)
            due = schedule["due"]
            routine_in = schedule.get("next_in")
            if due:
                finish(
                    EXIT_ROUTINE,
                    f"loopx wait: routine due for {workstream}: {due['name']} ({due['command']}). "
                    "Run `git pull --rebase`, recheck the board, then dispatch it.",
                )

        now = time.time()
        idle = now - since
        if idle >= give_up and routine_in is None and failing_since is None:
            finish(
                EXIT_GAVE_UP,
                f"loopx wait: {workstream} stayed idle for {idle / 3600:.1f} h; "
                "the listen window is over.",
                gave_up=True,
            )
        spent = now - started
        if chunk > 0 and spent >= chunk:
            finish(
                EXIT_CHUNK,
                f"loopx wait: no work for {workstream} after this {chunk:.0f} s chunk "
                f"(idle {idle / 60:.0f} min); run wait again.",
            )

        pause = delay * random.uniform(0.8, 1.2)
        if routine_in is not None:
            # Never sleep past a routine's due time; the backoff only paces the board poll.
            pause = min(pause, routine_in + 1.0)
        elif failing_since is None:
            pause = min(pause, give_up - idle)
        else:
            pause = min(pause, fetch_give_up - (now - failing_since))
        if watch_ci:
            pause = min(pause, CI_WATCH_PAUSE)  # a pushed commit's CI is still running
        if chunk > 0:
            pause = min(pause, chunk - spent)
        time.sleep(max(pause, 0.0))
        delay = min(delay * 2, cap)


def cmd_outcome(workstream: str, item: str, shas: list[str], check: bool = False) -> None:
    check_workstream(workstream)
    pseudo = bool(PSEUDO_ID.fullmatch(item))
    if not pseudo and not ITEM_ID.fullmatch(item):
        print(f"loopx guard: {item!r} is not an item id like m12 or 089, or routine:<name>, or ci:<slug>", file=sys.stderr)
        sys.exit(2)
    if any(not COMMIT.fullmatch(sha) for sha in shas):
        print("loopx guard: commits must be 7-40 hex digits", file=sys.stderr)
        sys.exit(2)
    fetched = git("fetch", "-q", "origin", "main").returncode == 0

    where = "n/a"
    swept: dict = {}
    if not pseudo:
        stem = item.removesuffix(".md")

        def matches(name: str) -> bool:
            return name == stem or name.removesuffix(".md") == stem or name.startswith(f"{stem}-")

        swept = tidied(workstream)  # a private item `/pm` left half-moved
        tree = board_tree(workstream, REMOTE_REF)
        root = ws_dir(workstream)
        where = "absent"
        for place, directory in (("open", root), ("done", f"{root}/done"), ("blocked", f"{root}/blocked")):
            if any(matches(name) for name, _ in tree.children(directory)):
                where = place
                break

    missing = [sha for sha in shas if git("merge-base", "--is-ancestor", sha, REMOTE_REF).returncode != 0]
    head = git("rev-parse", "HEAD").stdout.strip()
    # "Pushed" means nothing local is missing from origin/main. Another loop
    # pushing in the meantime moves origin/main ahead, and that is fine.
    pushed = bool(head) and nothing_unpushed()
    clean = tree_clean()
    ok = fetched and pushed and clean and not missing and where != "open"
    label = item if pseudo else f"{workstream}/{item}"
    # Already public when found here; it is reported, and the outcome still stands.
    leaked = private_leaks(workstream, item, [s for s in shas if s not in missing]) if private(workstream) else None
    if check:
        # A worker checking its own landing: it shares the orchestrator's
        # session, so settling here would clear the orchestrator's mark.
        settled, reason = False, "check only: the orchestrator's own outcome settles the mark"
    else:
        if shas and not missing:
            record_pushes(workstream, shas)
        settled, reason = settle_label(label) if ok else (False, "not verified: the mark stays")
    print(
        json.dumps(
            {
                "item": label,
                "ok": ok,
                "where": where,
                "fetched": fetched,
                "pushed": pushed,
                "clean": clean,
                "missing_commits": missing,
                "head": head[:12],
                "settled": settled,
                "settled_reason": reason,
            }
            | ({"leaks": leaked} if leaked is not None else {})
            | swept
        )
    )


def cmd_leaks(args: list[str]) -> None:
    """Before a push: do the unpushed commits give a private board away? Exit 1 when they do."""
    if args:
        workstream, item = args[0], (args[1] if len(args) > 1 else None)
        check_workstream(workstream)
        if not private(workstream) or (item is not None and not (ITEM_ID.fullmatch(item) or PSEUDO_ID.fullmatch(item))):
            print(f"loopx guard: usage: leaks [{PRIVATE_BOARD}/<wN> [<id>]]", file=sys.stderr)
            sys.exit(2)
    else:
        # The calling session's loop (`git-guard.py` asks before every push).
        path = calling_session()
        state = read_json(path) if path is not None and path.is_file() else {}
        workstream = state.get("workstream")
        if not isinstance(workstream, str) or not WORKSTREAM.fullmatch(workstream) or not private(workstream):
            print(json.dumps({"ok": True, "checked": False, "reason": "no private-board loop in this session"}))
            return
        found = ITEM_LABEL.fullmatch(str((state.get("inflight") or {}).get("label", "")))
        item = found.group(2) if found and found.group(1) == workstream else None
    listed = git("rev-list", f"{REMOTE_REF}..HEAD")
    shas = listed.stdout.split() if listed.returncode == 0 else []
    leaked = private_leaks(workstream, item, shas)
    print(json.dumps({"ok": not leaked, "checked": True, "commits": [sha[:9] for sha in shas], "leaks": leaked}))
    sys.exit(1 if leaked else 0)


def cmd_board(workstream: str) -> None:
    check_workstream(workstream)
    swept = tidied(workstream)  # before reading: finished work must not be picked again
    facts = board(board_tree(workstream), workstream)
    ci = own_ci(workstream, mark=True)
    env, env_cleared = env_facts(workstream)  # before the review: a cleared fact resets it
    review, unchanged = blocked_review(workstream)
    schedule = due_routine(workstream)
    due = schedule["due"]

    if ci["own_failures"]:
        nxt = ci["own_failures"][0]["label"]
    elif facts["milestones"] or facts["notes"]:
        nxt = next_pick(workstream, facts["milestones"], facts["notes"])
    elif due:
        nxt = f"routine:{due['name']}"
    else:
        nxt = None
    routine = {"due": due, "next_in": schedule.get("next_in")}
    if schedule.get("problems"):
        routine["problems"] = schedule["problems"]
    print(
        json.dumps(
            {
                "workstream": workstream,
                "private": private(workstream),
                "next": nxt,
                "ci": {k: ci[k] for k in ("checked", "own_failures", "still_red", "starved", "pending") if k in ci}
                | ({"reason": ci["reason"]} if "reason" in ci else {}),
                "ready": [*facts["milestones"], *facts["notes"]],
                "waiting": facts["waiting"],
                "blocked": {"review": review, "unchanged": unchanged},
                "routine": routine,
                "env": [{k: fact[k] for k in ("key", "text", "user")} for fact in env],
            }
            | ({"env_cleared": env_cleared} if env_cleared else {})
            | swept
        )
    )


def cmd_tidy(workstream: str) -> None:
    check_workstream(workstream)
    if not private(workstream):
        print("loopx guard: tidy is for the private board; the public board's moves are /pm's commits", file=sys.stderr)
        sys.exit(2)
    print(json.dumps(tidied(workstream).get("tidied", {"moved": [], "skipped": []})))


def cmd_find_private(terms: list[str]) -> None:
    """Read-only: print `find_private`'s lines, nothing when no item (or no private board) matches."""
    terms = [term for term in terms if term.strip()]
    if not terms:
        usage()
    for line in find_private(terms):
        print(line)


def cmd_hook() -> None:
    path = mark_path(read_payload().get("session_id"))
    if path is None or not path.is_file():
        allow()  # this session runs no loop

    try:
        state = json.loads(path.read_text())
        workstream = state["workstream"]
        if not WORKSTREAM.fullmatch(workstream):
            raise ValueError(workstream)
    except Exception:
        allow(path)

    note = ""
    inflight = state.get("inflight")
    if isinstance(inflight, dict):
        verdict = inflight_verdict(inflight)
        if verdict == "running":
            state["blocks"] = 0
            write_json(path, state)
            print("{}")  # a background worker is running; its notification wakes the loop
            sys.exit(0)
        label = inflight.get("label", "the worker")
        drop_inflight(state)
        if verdict == "finished":
            note = (
                f"The worker for {label} is finished: its item left the open tree and "
                "everything is pushed. Verify it with `outcome` if you have not, then continue. "
            )
        else:
            since = inflight.get("since")
            detail = f" It was dispatched {(time.time() - since) / 3600:.1f} h ago" if isinstance(since, (int, float)) else ""
            facts = read_transcript(inflight.get("transcript"))
            if facts["readable"]:
                detail += f"; its transcript was last written {facts['quiet_for'] / 60:.0f} min ago"
                stuck = stuck_calls(facts)
                if stuck:
                    detail += (
                        f"; a {stuck[0]['tool']} call has waited {stuck[0]['waited'] / 60:.0f} min "
                        "for a result, most likely an approval prompt nobody can answer"
                    )
            note = (
                f"The in-flight mark for {label} ran out without a finished outcome."
                + (f"{detail}. " if detail else " ")
                + "Check on that worker before anything else: run `python3 scripts/loopx-guard.py "
                "diagnose`, then verify with `outcome`, or stop that worker and dispatch again. "
            )

    listen = state.get("listen", True) is not False
    milestones, notes = actionable(workstream)
    remaining = len(milestones) + len(notes)

    if remaining == 0:
        if not listen:
            allow(path)  # genuinely Done, or only waiting and blocked work is left
        listener = read_json(wait_path(workstream))
        if listener.get("gave_up"):
            try:
                wait_path(workstream).unlink()
            except OSError:
                pass
            allow(path)  # the listen window ran out: Done
        if listener_alive(listener):
            state["blocks"] = 0
            state["remaining"] = 0
            write_json(path, state)
            print("{}")  # listening: the background wait wakes this session
            sys.exit(0)

    # Reset the spin counter whenever the queue actually got shorter.
    previous = state.get("remaining")
    blocks = 0 if previous is None or remaining < previous else int(state.get("blocks", 0))
    blocks += 1
    if blocks > MAX_BLOCKS_WITHOUT_PROGRESS:
        # Something is wrong beyond a missed pick; let the turn end and say so.
        print(
            json.dumps(
                {
                    "systemMessage": (
                        f"loopx guard stood down after {blocks} stop attempts with no "
                        f"progress on {workstream}. Clear it with "
                        "`python3 scripts/loopx-guard.py end`."
                    )
                }
            )
        )
        sys.exit(0)

    state["blocks"] = blocks
    state["remaining"] = remaining
    write_json(path, state)

    if remaining == 0:
        reason = (
            f"/loopx {workstream} has nothing ready on the board and is not listening. "
            f"Run `python3 scripts/loopx-guard.py board {workstream}` and follow its `next`: "
            "an own CI failure or a due routine comes first. If it names nothing, write the "
            f"drained report, start `python3 scripts/loopx-guard.py wait {workstream}` as a "
            "background command, and end the turn; it wakes this session when work lands. "
            "If the loop genuinely ends, run `python3 scripts/loopx-guard.py end`."
        )
    else:
        nxt = next_pick(workstream, milestones, notes)
        reason = (
            f"/loopx {workstream} is still running: {remaining} item(s) are ready "
            f"and the next pick is {nxt}. This is not one of the three exits, and a "
            f"progress summary is not an exit. If a worker for {nxt} is already running, "
            f"run `python3 scripts/loopx-guard.py dispatch {nxt}` and end the turn; never "
            "launch a second worker for the same item. Otherwise mark it with `dispatch`, "
            "launch its worker, and end the turn. An item that cannot proceed is blocked "
            "by its worker through /pm block; when the loop genuinely ends, run "
            "`python3 scripts/loopx-guard.py end`."
        )
    print(json.dumps({"decision": "block", "reason": note + reason}))


def parse_wait_options(args: list[str]) -> dict[str, float]:
    return parse_options(
        args,
        {
            "min": WAIT_MIN,
            "max": WAIT_MAX,
            "give-up": WAIT_GIVE_UP,
            "chunk": 0.0,
            "fetch-give-up": WAIT_FETCH_GIVE_UP,
        },
    )


def parse_options(args: list[str], options: dict[str, float]) -> dict[str, float]:
    """`--name seconds` pairs over OPTIONS' defaults; ValueError on anything else."""
    options = dict(options)
    it = iter(args)
    for flag in it:
        key = flag.removeprefix("--")
        if not flag.startswith("--") or key not in options:
            raise ValueError(flag)
        value = float(next(it))
        if value < 0:
            raise ValueError(flag)
        options[key] = value
    return options


def usage() -> None:
    print(__doc__, file=sys.stderr)
    sys.exit(2)


def main() -> None:
    args = sys.argv[1:]
    if not args:
        cmd_hook()
    elif args[0] == "start" and len(args) == 2:
        cmd_start(args[1], listen=True)
    elif args[0] == "start" and len(args) == 3 and args[2] == "--no-listen":
        cmd_start(args[1], listen=False)
    elif args == ["end"]:
        cmd_end()
    elif args == ["forget"]:
        cmd_forget()
    elif args[0] == "wait" and len(args) >= 2:
        try:
            options = parse_wait_options(args[2:])
        except (ValueError, StopIteration):
            usage()
        cmd_wait(args[1], options)
    elif args[0] == "outcome" and len([a for a in args if a != "--check"]) >= 3:
        rest = [a for a in args[1:] if a != "--check"]
        cmd_outcome(rest[0], rest[1], rest[2:], check="--check" in args)
    elif args[0] == "watch" and len(args) >= 3:
        try:
            options = parse_options(args[3:], {"poll": WATCH_POLL, "stall": WATCH_STALL, "idle": WATCH_IDLE})
        except (ValueError, StopIteration):
            usage()
        cmd_watch(args[1], args[2], options)
    elif args[0] == "diagnose" and len(args) <= 2:
        cmd_diagnose(args[1] if len(args) == 2 else None)
    elif args[0] == "env" and len(args) >= 2:
        cmd_env(args[1], args[2:])
    elif args[0] == "board" and len(args) == 2:
        cmd_board(args[1])
    elif args[0] == "tidy" and len(args) == 2:
        cmd_tidy(args[1])
    elif args[0] == "find-private" and len(args) >= 2:
        cmd_find_private(args[1:])
    elif args[0] == "leaks" and len(args) <= 3:
        cmd_leaks(args[1:])
    elif args[0] == "dispatch" and len(args) == 2:
        cmd_dispatch(args[1])
    elif args == ["settle"]:
        cmd_settle()
    elif args[0] == "routine-due" and len(args) == 2:
        cmd_routine_due(args[1])
    elif args[0] == "routine-done" and len(args) == 4:
        cmd_routine_done(*args[1:])
    else:
        usage()


if __name__ == "__main__":
    main()

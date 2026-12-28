---
name: pmx
description: "Add one piece of work to a named .pm workstream through /pm, land that board change, then run /loopx on the same workstream. Use only when the user explicitly invokes $pmx <work> to <wN> or asks to queue specific work and then work that queue."
metadata: {"internal": true}
---

# Task: Route work onto a worker's queue, then drain it

Usage: `/pmx <work> to <wN> [--no-listen]` — e.g. `/pmx make bea doctor print a fix hint for every failed check to w3-routine`. `<wN>` may also be a path on the private board: see [Private workstreams](#private-workstreams).

`/pmx` is `/pm` → `/land` → `/loopx <wN>` as one command: put the work on worker `<wN>`'s queue, land the board addition by itself, then drain the whole queue. It adds no board conventions and no loop rules of its own. [`.agents/skills/pm/SKILL.md`](../pm/SKILL.md) stays the canonical board definition and [`.agents/skills/loopx/SKILL.md`](../loopx/SKILL.md) stays the canonical loop; read both when this file and your memory of them disagree. `/pm` remains the only writer to `.pm/`, so this skill never edits a board file by hand.

## 0. Parse the arguments

`$ARGUMENTS` must end in ` to <wN>` (an optional trailing `worker` is allowed: `to w3-routine worker`), optionally followed by `--no-listen`, which is passed through to `/loopx` in step 5. The work is everything before the last ` to w<digits>` (with its optional `-<slug>` suffix, as in `w3-routine`), or before the last ` to ` when a private board path follows it; the worker is that `wN` or path.

- No work text, or no trailing `wN`: **STOP** and ask. Never guess a worker, and never pick one by topic — workers are general-purpose queues.
- `.pm/<wN>/README.md` must exist. If it does not, **STOP** and report; when the private board has that `<wN>`, name its path, but never switch to it yourself. Creating a workstream is a deliberate `/pm new workstream`, not a side effect of routing.
- The work may be a sentence or a pointer (a QA report, an issue, a path). Resolve a pointer into what it says, so the board entry stands on its own. The board is public: carry no secrets, user data, or private-repository references into it. An unfixed security hole aimed at a public worker: **STOP** and point to the private board.

## 1. Preconditions (before anything is written)

1. `git branch --show-current` is `main`; if not, STOP and ask (same rule as `/land`).
2. `git status` is clean. A tree dirty with work you did not do is surfaced and asked about, because the board addition lands alone in step 4.
3. Read `.pm/DO_NOT_DO.md`. If the work conflicts with a rule there, **STOP**, cite the rule, and write nothing. Routing is not a way around an anti-goal.

A refusal here leaves the tree untouched, so no half-routed state needs cleaning up.

## 2. Look for the work already on the board

Search `.pm/` for the work — its commands, paths, and distinctive nouns — across open items, `done/`, `blocked/`, and `## Dropped` tombstones in every workstream.

| Found | Do |
| --- | --- |
| Open in `<wN>` and covering the request | Add nothing. Name the covering item, skip to step 5, and say so in the report. |
| Open in another workstream, under `done/`, under `blocked/`, or dropped | **STOP** and report the path and its state or tombstone reason. Moving, reviving, or re-adding it is the user's decision, and a duplicate would only be triaged back out. |
| Nothing | Continue. |

## 3. Materialize it with `/pm`

The user's request is the scope; do not widen it. Apply `/pm`'s **sizing rule** and invoke the matching subcommand:

- **≤ ~1h:** `/pm add <wN> <idea>` — one inbox note. Write what is wrong or wanted, the observable end state, and the paths or commands that are known. Make the acceptance testable.
- **> ~1h and more than one task:** `/pm new milestone <wN> <title>` — tasks from `/pm`'s template, followed by the standing closing tasks it defines (Adoption surface when the work ships something a user or coding agent touches, then Simplify, Test coverage, Closeout). Fill `## Source + Goal linkage` with the source, the A1/A2/A3 pillar, the expected outcome, and why now.
- **Several independent deliverables:** one item for each, so every one can land on its own later.

Provenance records that the user routed the work, in the form existing board lines already use: the note ends with `Routed to <wN> by the user via /pmx, <YYYY-MM-DD>.`, and the milestone's workstream line ends `← user request via /pmx, <YYYY-MM-DD>; user routed to <wN>`. `/loopx` reads `user routed to` as an explicit user decision, so triage blocks the item with a question instead of deleting it on suspicion.

If you cannot write a testable acceptance criterion from the request, that is a question for the user — ask it once, before writing anything, rather than adding a vague item.

Before moving on, confirm that each new file sits at its expected path, that its number is the next free one, and that the workstream `README.md` links to it.

## 4. Land the board addition

Run `python3 scripts/scan-secrets.py` and read the result before landing; the board is public. Then invoke `/land` for the `.pm/` addition alone: `chore(pm): add <wN>/<id> — <title>`.

It lands alone because `/loopx` expects a clean tree and lands exactly one outcome per commit. Left unlanded, the addition would ride along inside whichever item `/loopx` picks first.

If the scan reports anything, or `/land` fails (a rebase conflict it cannot resolve, a rejected push), **STOP** and report; do not start `/loopx` on top of an unlanded board commit. A push failure would block every later landing anyway.

## 5. Drain with `/loopx <wN>`

Say in one line what was routed (the id and path) and the landed SHA, then invoke `/loopx <wN>` (with `--no-listen` if it was given). From here the whole contract is `/loopx`'s — arm the guard, dispatch each item to a fresh-context worker, verify its outcome, keep going until its Exit. `/pmx` does not stop early, add checkpoints, or tell the user to resume.

Three consequences of composing literally, which the report should state plainly:

- `/loopx` drains the **whole** workstream, not just the item you added. It picks the lowest-numbered actionable milestone, then the lowest open inbox note, so older pending items in `<wN>` may run before the routed work.
- The routed item goes through triage like any other. It can come out landed, closed as already done, blocked, or deleted, with evidence for the outcome.
- Draining is not the end. Unless `--no-listen` was given, `/loopx` writes a drained report, then runs the workstream's due routines (if it lists any) and listens for new items on `origin/main` for up to 24 idle hours, so its final Exit can arrive a day later. The drained report already carries the routed item's outcome.

## Private workstreams

A worker given as a path on the [private board](../loopx/SKILL.md#the-private-board), in the form `/loopx` takes, keeps the work off the public board. A bare `<wN>` is always public. Read `<wN>` and `.pm/<wN>/` in the steps as that path, with these changes:

- **Step 0:** the `README.md` that must exist is the private one. The entry may describe an unfixed security hole.
- **Step 1:** also read the private board's own `DO_NOT_DO.md`, if it has one.
- **Step 2:** also run `python3 scripts/loopx-guard.py find-private <term>...` with the work's distinctive terms, then grep the private board for done and dropped items, which that command omits. The table applies to what either board holds.
- **Step 4:** skip it. The addition is never committed, so there is no secret scan, no `/land` and no SHA; the reports say so in place of the SHA.
- **Step 5:** invoke `/loopx` with the same path.
- **Nothing public names it.** No commit, code or public board entry names the path or the item. The report to the user may.

## Final report

Put a routing header above `/loopx`'s **first drained report** (or above its Exit report, if the run exits before it ever drains, e.g. with `--no-listen` or a hard stop). Later drained and exit reports in the same run need no header:

- what was routed — id, path, and why it is a note or a milestone;
- the board-addition SHA from step 4, or the covering item when step 2 added nothing;
- where the routed item ended — the landed SHA, the close evidence, or the blocker and its **Unblock:** condition;
- everything else `/loopx` handled in the run, per its own report.

## Guardrails

- **Literal composition.** Nothing here overrides `/pm` or `/loopx`; if they change, follow them.
- **Never guess the worker.** No `wN` means ask.
- **Route, then drain.** No code changes before `/loopx`'s triage. The only change `/pmx` makes itself is the board addition.
- **One request, one board-addition landing.** Never fold it into an implementation commit.
- **`/pm` owns the board.** No hand edits to `.pm/`.
- **The board is public.** Nothing in a note, milestone, commit message, or report may contain secrets, user data, or references to private repositories.
- **No early exit.** Only `/loopx`'s Done, Blocked, or hard-stop exits end the run; a drained queue listens rather than exits.

## Arguments

$ARGUMENTS

---
name: recap-fix-by-the-way
description: "Recap the current session and list the high-value fixes it surfaced in passing: verified on origin/main, deduped against the .pm board, ranked. Use for /recap-fix-by-the-way; it lists only and files nothing."
disable-model-invocation: true
metadata: {"internal": true}
---

# Recap: what is worth fixing by the way

`/recap-fix-by-the-way [focus]` (Codex: `$recap-fix-by-the-way`). Look back over this session and list every high-value fix it surfaced beside its main task: bugs seen in passing, workarounds, friction, misleading docs or checks, promised follow-ups. The output is a ranked list in the reply. Write, commit and file nothing during the recap; the user picks what happens next.

With `[focus]` (e.g. `cli`, `dashboard`, `ci`, `skills`), keep to that area.

## 1. Harvest from the session

The conversation is the primary evidence. Walk it from the start and collect candidates from:

- **What went wrong:** errors, failed or retried commands, flaky or red tests and CI, timeouts, and how each was got past: a retry, a manual step, a workaround, a skipped gate.
- **What was set aside:** anything called unrelated, pre-existing, out of scope, a TODO, or "separately"; review findings marked nit, pre-existing or skipped.
- **What misled:** an AGENTS.md rule, skill step, ADR, doc, script message or check that was wrong or stale, or that took several attempts to follow.
- **What the work left open:** a path left untested, a twin left unfixed (`bea` and the hosted ledger, dashboard and mobile, REST, GraphQL and MCP), a follow-up promised in a commit message or report but not filed. Read `git log` and `git diff` for what this session landed.
- **What the user corrected:** each correction is a candidate for a check, test or skill fix, so the next session does not repeat it. Prefer a check to more prose.

## 2. Verify each candidate

- **Still real:** `git fetch origin main`, then read the code at `origin/main` (`git show origin/main:<path>`). Drop what is already fixed. Cite `path:line` at that SHA.
- **Not already owned:** `git grep -niE '<terms>' origin/main -- .pm`, with the commands, paths and distinctive nouns. An open or blocked item that covers it drops the candidate, unless the session adds evidence that item lacks; then list it as "add evidence to wN/…". A `## Dropped` tombstone means the work was declined: drop the candidate too.
- **Not an anti-goal:** check `.pm/DO_NOT_DO.md`, and the package's own `.pm/DO_NOT_DO.md` when it has one.
- **Reproduced cheaply when possible,** with commands that change no tracked file and no remote state. Otherwise mark it unverified and say what would confirm it.

Do not pad: no speculative refactors, style preferences, or problems the session's own task already fixed.

## 3. Rank by value

Value is impact times the chance it recurs, over the cost to fix. In order:

1. Wrong numbers, ledger data loss, security holes, and other bugs a user can hit.
2. Traps for the next session: wrong docs, skills or check messages, flaky gates, broken scripts agents run.
3. A guard that turns a user correction into a check.
4. Cleanups that take minutes and are clearly positive.

Drop the rest, and say in one line how many were dropped and why.

## 4. Report

Lead with the list, highest value first. Per item:

- **N. Title**: what is wrong in one sentence, and the moment in the session that surfaced it.
- **Evidence**: `path:line` at the SHA, a command's output, or a board id. Verified or unverified.
- **Why it is worth it**: who hits it next, and how.
- **Fix**: the gist and where; size (~minutes, ~hours, or milestone-sized). Name a worker queue only when the user or this session already works in one; queues are general-purpose, so topic does not pick one.

Close with a **Summary (priority order)**, one line each: `N. <title> (~size) — one-line outcome`. Then the hand-off, with the exact command per item: `/pm add wN <note>` to file work of about an hour or less, `/pm new milestone wN <title>` for more, or `/pmx <work> to wN` to file, land and drain that queue in one step. For an item marked private, give the same command with the worker's path on the private board (see [Limits](#limits)) in place of `wN`. Leave `wN` for the user to fill in when no queue is known. The user may instead say "fix 1 and 2" here; fixing commits nothing until they run `/land`.

If nothing survives verification, say so plainly.

## Limits

- Read-only until the user picks: no edits, board writes, commits, deploys or remote writes.
- The repository is public and the list may reach the board: no secrets, user data, or references to private repositories. Mark an unfixed security hole as private, and hand it off to `.internal/.pm/` instead of the public board.

## Focus

$ARGUMENTS

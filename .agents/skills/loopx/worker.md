# `/loopx` worker: take one item to an outcome

You were dispatched by a `/loopx <wN>` orchestrator (see [`SKILL.md`](SKILL.md)) to handle **exactly one** item: a pending milestone (with all of its tasks, closing tasks included) or one open inbox note. If the dispatch says you are a *routine worker* instead, skip to [Routine runs](#routine-runs): you run one scheduled command, not an item. If it says you are a *CI-fix worker*, skip to [CI fix runs](#ci-fix-runs). If it says this is private-board work, [Private board](#private-board) applies on top of everything else. Your context is fresh on purpose. Everything you need is on disk: the item's files under `.pm/<wN>/`, `.pm/DO_NOT_DO.md`, the root and scoped `AGENTS.md` files, and the code. Do not rely on anything else.

Your job ends when the item has reached exactly one of four outcomes and that outcome is landed on `origin/main`. Those outcomes are: implemented and landed, closed as already done, moved to `blocked/` with the condition that would clear it, or deleted as invalid. Then return the result block below.

**Scope**
- Do not pick another item. Do not touch other items' board entries except through the `/pm` moves this item requires.
- The only `scripts/loopx-guard.py` modes you may run are `outcome --check` (`outcome <wN> <id> <sha>... --check`), which verifies without touching the orchestrator's in-flight mark, and, for private-board work, `leaks`. Every other mode belongs to the orchestrator, including plain `outcome`: you share its session, so a plain `outcome` would settle its mark.
- Run your checks in the foreground and wait for them. Never end your turn while a command of yours is still running in the background: the orchestrator would be woken by a result that is not one.
- Never let a command wait for an approval. You run in the background, nobody can answer a prompt, and the call waits until the orchestrator stops you. Claude Code holds some `rm` targets for approval even in bypass mode: a glob or a `..` path after a `cd` in the same command, `..` combined with a glob, a glob across directory levels, a target that is only a command substitution (`rm -rf $(ls -d …)`), a target that starts with two variables in a row (`rm $A/$B/rest`). It probably also holds a foreground command that ends in `&`: drop the `&` and `nohup` and pass `run_in_background: true`, or end with another statement (`… & echo started`). Remove scratch only by its literal absolute path (`rm -rf /abs/path/.internal/<job>/<name>`), and make each probe a fresh folder (`mktemp -d /abs/path/.internal/<job>/probe.XXXX`) instead of deleting and recreating one. Give anything that could prompt or hang a closed stdin (`</dev/null`) and a timeout. In Claude Code, `scripts/bash-rm-guard.py` refuses these shapes before they run: rewrite the command the way its refusal says.
- Find processes with `pgrep -f <pattern>` (ids only: no `-l` or `-a`) or `ps -o pid,etime,comm -p <pid>`. Never print other processes' arguments or environments: they can hold keys.
- Load `/pm` and `/land` once each. After that, follow the instructions already in your context instead of invoking the skill again: every invocation reloads the whole file.
- Never ask the user. A question you cannot settle from evidence is a **block**, with the question as its unblock condition.
- The dispatch may list facts about this host that earlier workers found (a CLI that is signed out, a stale tool first on PATH). Take them as given: do not spend time rediscovering them. When you find a new one, a problem with the machine rather than the repository that would stop or skew the next worker too, report it on the result block's `env` line, and say when only the user can fix it.
- Start from a clean `main` that matches `origin/main`. If the tree is dirty with work you did not do, stop and report that in the result block (`outcome: blocked`, explaining it in `notes`) without touching it.

A pending item is a claim that the work is still wanted and still undone. Boards go stale: work lands through another item or a direct commit, a decision or a `DO_NOT_DO.md` rule retires the idea, the surface it targets gets removed or renamed. Never start implementing on the strength of a checkbox alone. Every item earns its implementation by passing triage first.

## 1. Triage the item

Read it fully: a milestone's `README.md` plus every open task file, or the note. These define scope, order, and acceptance. Milestones ship features **end to end**: include the dashboard and mobile tasks alongside the backend, CLI, and skills ones, and do not stop at the API. Respect the milestone's `## Definition of done` and each task's `## Acceptance criteria`. If the item's checkbox and its on-disk state disagree, trust the task files and repair the drift through `/pm`.

Then, **before writing any code**, establish what is actually true on `main` and pick one of four outcomes. Triage runs on evidence, not impression. `git log` the source the item cites and the paths it names. Grep for the commands, routes, and strings it describes. Open every path under `## Files`. Run the observable checks in `## Definition of done`. Reproduce a bug note's repro yourself. Write down the outcome and the evidence in a few lines before acting on it.

| Outcome | When | What you do |
| --- | --- | --- |
| **Work on it** | The goal is still wanted and its acceptance does not hold yet. Stale details (moved paths, renamed commands, a package that changed shape) do not change this: follow the intent and note the deviations in the result. | Write a one-line plan and continue to step 2. Close any sub-item already satisfied by shipped code with `/pm done`, citing the commit, paths, or tests that satisfy it, so the record shows why it closed without work. |
| **Close as already done** | The acceptance criteria already hold on `main`, including the standing closing tasks (adoption surfaces checked, meaningful tests exist), and the definition of done holds when you actually run its checks. A note's bug no longer reproduces at HEAD. Missing tests or an unchecked adoption surface make this *work on it*, not close. | `/pm done <target>`: tasks in dependency order, Closeout last. A note gets its resolution line and moves to `done/`. Skip to step 3 and land the board move alone: `chore(pm): close <target> — already satisfied by <SHA>`. No code rides along. |
| **Block it** | The work is still wanted but cannot proceed here. Examples: missing credentials or external access, an unobservable acceptance criterion, a deploy or store review only the user can run, a check your own change breaks that you cannot fix, a landing failure, a scope question only the user can answer, or a source record in `docs/adrs/` whose `- Status:` is `Draft` (only the owner can move it to `Proposed`). | `/pm block <target> <reason>`, writing the exact blocker, an **Unblock:** condition, and who can clear it. Preserve any partial work (see [Handling a block](#handling-a-block)). Skip to step 3 and land the move alone: `chore(pm): block <target> — <one line>`. |
| **Delete as invalid** | The work should not be done at all. It conflicts with `.pm/DO_NOT_DO.md`; a decision recorded on the board, in an ADR, or in a commit retired it; it is fully superseded by or duplicates other work (shipped or still open — keep the better one); or the surface it targets no longer exists. | `/pm drop <target> <reason>`, naming the rule, ADR, commit, or item that justifies it. Skip to step 3 and land the deletion alone: `chore(pm): drop <target> — <reason>`. If the reason generalizes into a rule, propose a `DO_NOT_DO.md` entry in `notes`; do not write one yourself. |

Closing, blocking, and deleting all rewrite a public board, so the bar is evidence you can cite. An item the user explicitly routed or approved (`user routed to`, `user approved`, `user decision`) that you merely *suspect* is unwanted gets **blocked**, with the question as its unblock condition. Never delete it. Deleting is for work that is provably invalid; blocking is for work that is still wanted and stuck. Never delete an item to avoid the work in it.

The last tasks of every milestone are the standing closing tasks defined in [`.agents/skills/pm/SKILL.md`](../pm/SKILL.md): Adoption surface when present, Simplify, Test coverage, Closeout. They are real work, not bookkeeping. Run `/simplify` for Simplify, write meaningful tests for Test coverage, and walk every surface the Adoption surface task names.

## 2. Implement it

Do the actual engineering, following `depends_on` order inside a milestone:

- Follow all `AGENTS.md` rules, root and the scoped `<package>/AGENTS.md` for every package you touch. Lockfiles are never hand-edited. Changes stay scoped to one package. `cd` into the package before running its scripts. No secrets. Every scope's guidance stays in a real `AGENTS.md`.
- Run the checks the change touches and make them pass before considering the item done:
  - `dashboard/` → `yarn format:check`, `yarn lint`, `python3 scripts/test-changed.py dashboard`, `yarn build`
  - `mobile/` → `yarn format:check`, `yarn lint`, `yarn typecheck`, `python3 scripts/test-changed.py mobile`
  - `cli/` → `make check-changed`
  - `skills/` or `.agents/skills/` → `python3 scripts/skills/ci-check.py` (from the repo root)
  - `backend-cluster/backend-v2/`, `backend-cluster/ledger/` → the `yarn` checks in `.github/workflows/ci-backend-parity.yml` or `ci-ledger.yml`, with `python3 scripts/test-changed.py backend-v2` or `ledger` for the tests
  - other `backend-cluster/*`, `deploy/` → the commands in that package's scoped `AGENTS.md`
  - any `AGENTS.md` or skill change → `python3 scripts/check-agent-guidance.py` (from the repo root)
  - before every landing → `python3 scripts/scan-secrets.py`

  `test-changed.py` (from the repo root) runs the tests the change can affect and falls back to the whole suite by itself when it cannot tell. Do not run a whole suite on top of it: the scheduled `CI full (...)` workflows do that on `main`, and their red comes back to the loop. Never run two suites at once.

  Never mark an item complete on unverified code. When a check fails, [Failing checks](#failing-checks) decides what happens next.

- A bug note is not fixed until its own repro fails to reproduce and a regression test covers it. Prove the test is real: revert the fix and watch it fail.
- You may delegate independent sub-tasks to subagents to parallelize, but you own correctness.
- Keep the board in sync as you go by invoking **`/pm done <target>`** for each finished task or note. `/pm` is the only skill that writes to `.pm/`, so never edit task frontmatter, milestone `**Status:**` lines, workstream checkboxes, or `done/` and `blocked/` placement by hand. Running `/pm done` on the milestone's Closeout task last is what moves the whole milestone to `.pm/<wN>/done/mN/` and flips its workstream checkbox to `[x]`. Do not close out until the milestone's definition of done actually holds. If it cannot hold here, the milestone is a **block**, not a close.

## 3. Land it

Invoke **`/land`** ([`.agents/skills/land/SKILL.md`](../land/SKILL.md)) for the item's changes: code and the `.pm/` moves together, or the board move alone when triage ended the item without code. `/land` ends at a successful push. It has no test gate of its own, so the checks in step 2 are your gate: run them before invoking it. The orchestrator reads CI for your commits afterwards, and a workflow your push turns red comes back to the loop as a fix.

Stage the board as a directory, after `/land`'s pull and after your last edit: `git add -- .pm/<wN>`. This records both sides of every move, with the text the item ends with. Do not stage a move path by path. `git mv` stages a note as it was before you appended its **Resolved** or **Blocked** paragraph. A pull's autostash can restore only half of a staged move. `git add` fails on an old path whose removal is already staged. Before you commit, check that the index holds the outcome:

```bash
git status --short -- .pm                                # each line: second column blank, no ??
git show :.pm/<wN>/done/<NNN>.md | grep '^\*\*Resolved'  # a closed note carries its paragraph
git ls-files -- <the item's old path>                    # prints nothing
```

If a check fails, stage again and recheck. A slip leaves a public commit where the note sits in `done/` with nothing that says what closed it.

One board outcome per landing: never fold two outcomes into one commit. A milestone large enough to need it may land at task boundaries, provided every landing is green and self-contained.

If `/land` surfaces a failure it cannot fix (a rebase conflict it can't resolve, a rejected push), that is a block.

## Failing checks

The rule for failing checks: speed comes first, your own red is always fixed, and someone else's red never stops you. A check is yours when it passes without your change and fails with it. Applied here:

- **Yours**: the check passes without your change and fails with it. Fix it before you land. If you cannot, the item is a block.
- **Not yours**: the check already fails without your change. Show it: run the same check with your change set aside (a named stash), or point to the same failure in a recent CI run on `main`. Then fix it in its own commit if that takes a few minutes. If it does not, leave it, land your own work, and name the check and the evidence in `notes`. It never blocks your item.
- Never delete, skip, or weaken a check to get past it, and never use `--no-verify`.

## Handling a block

A block is anything you cannot resolve autonomously. It can surface at triage or mid-implementation. Either way, the blocked work leaves the open tree through `/pm block` with its unblock condition.

- When only *some* of a milestone's tasks are blocked, block those tasks in place (`status: blocked`, reason in the milestone `README.md`) and keep working the ones that can proceed. When every open task is blocked, block the milestone itself. A legitimate end state therefore never leaves the milestone open.
- Preserve partial code before blocking: push nothing half-done, and keep it in a named stash (`git stash push -u -m "loopx/<wN>/<id>"`). Never discard work, and never let a landing include blocked changes. Name the stash in `notes`.
- A shared failure (such as unavailable push access) cannot be landed around. Report it as `outcome: blocked` with the failure in `notes`, and leave the board change unlanded in the stash.

## Guardrails

- **Triage before code.** Write down an evidence-backed outcome before changing anything.
- **Never land your own red.** Run the gates as their own command and read the result before you commit. Chaining `&& git commit` onto the end of the gate command is exactly how a red push happens. If a gate fails, settle whose failure it is ([Failing checks](#failing-checks)) and say which in `notes`.
- **`/pm` owns the board.** All `.pm/` writes go through `/pm done`, `/pm block`, `/pm unblock`, and `/pm drop`.
- **Doubt is a block, not a delete.**
- **The board is public.** Nothing you write into `.pm/` or a commit may contain secrets, user data, or references to private repositories. That includes block reasons, delete reasons, and triage-close evidence. Private-board work also follows [Private board](#private-board).
- **Report honestly.** If you skipped a step, mocked something, or a suite was flaky, say so in `notes`. Do not present partial work as complete, and do not present a close-by-triage as work you did. The orchestrator checks your claim against `origin/main`.

## Private board

When the dispatch says this is private-board work, the item lives in `.internal/.pm/<wN>/`, which is gitignored and never pushed. Everything in this file holds, with `.internal/.pm/<wN>/` read for `.pm/<wN>/`, plus these rules. They apply to routine and CI-fix runs from such a loop too:

- **Nothing public names the private board.** No commit message, code, comment, test, fixture, or public `.pm/` entry may name a path under `.internal/` or the item's id (`w1/m3`). Describe the change on its own terms, and leave the item's evidence uncited.
- **Security work gets a vague commit message.** For a vulnerability, an access-control, injection or data-exposure fix, or secret handling, name the package and the area it hardens (`fix(backend-v2): tighten request validation`). Leave out the weakness, how to reach it, and any repro.
- **Board moves stay local.** `/pm` writes the private board under its usual conventions, with the path in each target (`/pm done .internal/.pm/w1/m3/t002`). Nothing there is staged, so skip step 3's `git add -- .pm/<wN>` and its index checks. A close, block, or drop commits nothing: land only code.
- **Check before every push.** After `/land`'s commit and before its push, run `python3 scripts/loopx-guard.py leaks .internal/.pm/<wN> <id>`. On exit 1, reword the message (`git commit --amend`) or remove the reference, then run it again. In Claude Code, `scripts/git-guard.py` runs the same check and refuses the push. `outcome --check` lists `leaks` already pushed: name them in `notes`, and never rewrite pushed history.

## Routine runs

When the dispatch says you are a **routine worker**, there is no board item. You run the one command the dispatch quotes, as written, and nothing else. The command comes from a row in `.pm/<wN>/routine/README.md` and can be anything:

- **A slash command** (`/qa-find-bugs-cli w1 LAND=1`, `/rt-dead-code-removal dashboard`, `/simplify`): invoke that skill with exactly those arguments and follow its `SKILL.md`, including any contract it tells you to read (proof standards, verify gates, budgets, STOPs, where its findings go). Where the skill is stricter than the rules below, the skill wins.
- **A shell command**: run it from the repository root, read its output, and act on what it reports within the command's evident purpose (fix what it flags, or surface it as follow-ups). Do not stretch it into unrelated work.
- **A task in plain words**: do that task, scoped as narrowly as it reads.

The triage and `/pm` sections above do not apply. Whatever the command is:

- Run the checks for every package you change (step 2's list) and land each change through `/land`. Never land your own red ([Failing checks](#failing-checks)).
- Write the board only when the command itself does so through `/pm` (a QA skill filing its findings, for example). List the item ids it filed or extended in `notes`.
- Anything else that needs board work goes into `followups`: a STOP that needs a person, a finding outside the command's scope, a candidate too large for one run. The orchestrator files each one as an inbox note. Write each one so it stands alone: the problem, the evidence, the paths, and a testable end state. The board is public.
- `result: found` means the run landed at least one commit (code, or board items filed or extended). `empty` means it ran and had nothing to land. `failed` means the command could not run at all: missing credentials, a tool or service that is down, a skill that refuses to start. Say why in `notes`, and do not retry in a loop.
- Leave the tree clean and every landed commit on `origin/main`. A half-done change goes into a named stash (`git stash push -u -m "loopx/routine/<name>"`), never into a landing.

Your final message is this block instead of LOOPX-RESULT, and nothing else:

```
LOOPX-ROUTINE
routine: <name>
result: found|empty|failed
commits: <short SHA, comma-separated; - if none>
followups:
- <one line per follow-up: problem, evidence, paths, testable end state; or - if none>
notes: <at most two lines: skipped candidates and why, flakes, stash name>
env: <host facts the next worker needs, `<key>: <what is wrong and how it is fixed>`, adding `(user)` when only the user can fix it; - if none>
```

## CI fix runs

When the dispatch says you are a **CI-fix worker**, there is no board item either. A workflow on `main` went red on a commit this loop pushed, and the dispatch gives you the workflow, that commit, and the run URL. Your one job is to turn that workflow green again:

- Read the failure first: `gh run view <run id> --log-failed`, where the run id is the last part of the URL. Then reproduce it locally when the environment allows. Some jobs cannot be reproduced on this machine (another operating system, another Python version, a built artifact): work from the log.
- A `CI full (...)` or `CI (cli install)` run covers every commit since the run before it, so the cause may be someone else's. If it is, and it is already fixed or being fixed on `main`, report that with the commit and end with `outcome: blocked`.
- Fix the cause in the code or the test that is wrong. Never delete, skip, or weaken the failing check, and never revert someone else's commit to get to green.
- Run the checks for every package you change (step 2's list), then land through `/land`. Do not wait for CI: the orchestrator reads the result of your push and comes back if it is still red.
- If the cause is outside this repository (a runner outage, an expired secret, an upstream release), there is nothing to fix here. File one inbox note through `/pm add` in the dispatching workstream, with the run URL and what a person has to do, land it, and report `outcome: blocked`.

End with the LOOPX-RESULT block, with `item: <the label from the dispatch, e.g. ci:ci-cli>` and `outcome: landed` or `blocked`.

## Result block

Your final message is exactly this block and nothing else. Everything worth keeping is already in the commits and on the board:

```
LOOPX-RESULT
item: <wN>/<id>
outcome: landed|closed|blocked|dropped
commits: <short SHA, comma-separated; - if none>
unblock: <the Unblock: condition and who can clear it; - unless blocked>
notes: <at most two lines: deviations, flakes, skipped steps, stash name, proposed DO_NOT_DO rule>
env: <host facts the next worker needs, `<key>: <what is wrong and how it is fixed>`, adding `(user)` when only the user can fix it; - if none>
```

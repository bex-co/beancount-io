# rt-* shared contract

Every `/rt-*` skill is an autonomous maintenance pass over this monorepo:
**discover → prove → fix → verify → land**, one finding at a time. This file is
the shared contract; each skill's `SKILL.md` adds only what is specific to its
defect class.

## Preconditions (verify once, up front)

1. `git branch --show-current` is `main`. If not, STOP and ask (same rule as `/land`).
2. `git status` — note pre-existing uncommitted changes. If the tree is dirty
   with work you didn't do, surface it and ask before starting; never sweep
   unrelated changes into a routine's landing.
3. Read the root `.pm/DO_NOT_DO.md` and the target package's `.pm/DO_NOT_DO.md`
   when it exists (e.g. `mobile/.pm/DO_NOT_DO.md`). Anything they forbid is a
   hard STOP for any finding that would conflict.

## Scope resolution

`$ARGUMENTS` may name a package (`mobile`, `dashboard`, `cli`, `skills`,
`backend-v2`, `ledger`, `idl`, `deploy`) or a path — scope the run
to it. When empty, survey in the default order `mobile → dashboard → cli →
backend-v2 → ledger → skills`, pick the single highest-value target, and
announce the pick with a one-line plan before doing work. Every finding stays
within one package (repo rule: scope changes to one package).

## Proof standard

Never fix on suspicion. A detector hit, a grep match, or a hunch is a
*candidate*; each skill defines what counts as *proof* (a failing test, a
still-green sabotaged test, a reference sweep that comes up empty, …). No proof
→ no fix; report the candidate as skipped instead.

A fix to one of two copies that a boundary keeps apart (another package, or
ADR014's engine/frontend split in `cli/`) lands with a drift guard in the same
commit, whichever routine finds it; see "Guard every twin" in
[`rt-dup-unifier`](../rt-dup-unifier/SKILL.md).

## Value bar (the tidy routines)

`rt-dup-unifier`, `rt-logic-simplifier`, `rt-abstraction-improver`,
`rt-abstraction-police`, `rt-useless-test-pruner`, `rt-dead-code-removal`,
and `rt-shipped-feature-inliner` exist to find the bugs that drifted copies,
hidden state, dead code, hollow tests, and crossed boundaries cause, and to
remove the hazards that cause them. Tidier code is a by-product, not a
finding. On top of the proof standard, a finding counts only when it:

- fixes or prevents a concrete bug, or
- removes a real hazard: copies that must change together and can drift
  apart, or a structure that has already caused a bug, or
- makes a unit that is genuinely hard to change clearly safer to change.

These never count on their own: a rename, removing an alias, binding a
repeated expression to a local, naming a condition, extracting a helper that
is called once, moving code without reducing coupling, deduplicating a few
stable lines. That a change provably preserves behavior is what makes it
safe, not what makes it worth landing. Spend the run searching for a finding
that clears this bar instead of landing the first provable one. Zero findings
beats a cosmetic one.

- **Batch cleanup & minimum threshold:** for pure cleanup/refactor runs (no
  user-visible bug fix), sweep the target package completely and deliver all
  confirmed items in **one batched PR** (rather than opening separate tiny PRs
  per file). If the entire sweep yields only a single isolated non-bug cleanup
  of `<=15` changed lines, skip it and land nothing.
- **Whole-invariant & no-bug threshold (`rt-logic-bugfixer`):** when fixing an
  invariant, check every sibling projection, caller, upstream/downstream
  pipeline stage, and engine/frontend twin of the same contract in the same run
  so one invariant is not split across follow-up PRs. If an audit finds **no
  real behavioral bug**, leave the working tree clean, make no commit, and open
  **no PR** — never ship `test-only` padding PRs, comment-only edits, routine
  `ledger.md` additions/edits, or synthetic edge cases that an upstream layer
  already rejects with no reachable user/crash/DoS path.
- **Never bend production code to appease an existing test:** if a fix fails an
  existing test, inspect whether the test is stale/flawed or whether intent
  genuinely conflicts. Never add magic-number carve-outs (e.g. exempting a
  single sentinel value like `I64_MAX`) or spurious production side effects
  solely to avoid updating an old test; either fix the test (when the old
  expectation is demonstrably wrong) or STOP and report the conflict.
- **Changing what a test pins is a contract change, not a fixture repair.** If
  your fix needs an existing assertion to change, or a fixture rewritten so the
  assertion means something else (e.g. distinct ids replacing repeated ones so
  a refusal no longer covers repeats), find who decided the old behavior:
  `git log -S'<assertion text>' -- <test file>`, then the `.pm` task or ADR that
  commit names. Unless that decision was plainly a mistake, report the finding
  as skipped and ship nothing for it.

## History & Deduplication (Git-First, No `ledger.md`)

Routine `ledger.md` files are retired — **never create or edit
`.agents/skills/rt-shared/ledger.md` (or any other routine `ledger.md`).** Use
git history directly so every routine stays stateless, merge-conflict-free, and
works in any sandbox (even when `gh` is disabled):

- **Check recent `origin/main` history before discovering:** run
  `git log origin/main --since=14.days --author='bex agent' --stat --oneline`
  (and `git log origin/main --since=7.days --oneline -- <path>` on candidate
  files). Skip areas or invariants already fixed recently unless production code
  under that path changed *after* that commit.
- **Read what was rejected before discovering.** A closed, unmerged
  `bex-agent/*` PR was rejected for a reason, and that reason lives only in its
  closing comment, not in git. Bex automations have `gh`, but it refuses GitHub
  search (HTTP 403), which is what `--author` and `--search` send: never pass
  them. List the past 14 days' rejections:
  `gh pr list --state closed --limit 300 --json number,title,mergedAt,closedAt,headRefName,files --jq '.[] | select(.mergedAt == null and (.headRefName | startswith("bex-agent/")) and .closedAt > (now - 14 * 86400 | todate)) | "#\(.number) \(.title): \([.files[].path] | join(" "))"'`.
  For any whose files or invariant overlap your candidate, read why:
  `gh pr view <n> --json comments --jq '.comments[-1].body'`. A rejected
  approach stays rejected, narrower or wider redos included. Drop the candidate
  unless your change removes the reason it was closed. Only skip this when
  `gh` is absent. `scripts/rt-pre-pr-check.sh` enforces it: it fails on any
  overlap until a commit trailer `Addresses-closed: #<n>` answers it, and the PR
  body must say how.
- **Check open `bex-agent/*` PRs before discovering.**
  `gh pr list --state open --json number,title,headRefName,files`.
  If one already changes your candidate's production files or invariant, it is
  triage's: pick another target or ship nothing. Several runs on one vein while
  the first PR waits produce duplicates and stacked follow-ups (#369 then #372).
  A genuinely different finding in the same files carries a commit trailer
  `Overlaps-open: #<n>`, and the PR body says why it is distinct. The gate
  enforces it for production files; tests, fixtures and locale catalogs don't
  count.
- **Rotate across packages/units when `$ARGUMENTS` is empty:** because empty
  runs leave no commit in git history, never deterministically inspect the exact
  same package or unit on every run. Filter out units already fixed by
  `bex agent` in the past 7 days (unless production code changed since) and
  rotate across the remaining candidates by UTC time slot (e.g., index
  `$(date -u +%H) % N`) so consecutive runs cover distinct areas.
- **No persistent Deferred/Skipped files:** a run with no qualifying code
  changes leaves the working tree clean, makes no commit, opens no PR, and lists
  any Deferred/Skipped notes in its summary only. When you are already landing a
  fix and confirm a deliberate design invariant in that file, document it in a
  concise code comment rather than a rolling ledger.

## Settled decisions (do not reopen without new evidence)

Each of these has already cost one or more PRs in triage. A candidate that
reopens one needs evidence the earlier decision lacked (bea or Fava behavior
for that exact surface, a reachable caller path, a production report), named
in the PR body. Otherwise skip it.

- **Plain account filters fold as bea's `fold_account` does** (NFC, `casefold`,
  dotted and dotless I as `i`): `ß`/`ẞ` read as `ss` (#364, #369). Other
  `casefold` expansions (ligatures, long s, the Kelvin sign, Armenian
  ligatures) need evidence that real account names carry them. Any change to
  pattern flags must keep the `i`-only reading for a pattern the `u` flag
  refuses, such as `Assets\:Bank` (#372).
- **Ledger query parameters:** `beancount-ledger` is a private service whose
  only caller is backend-v2, which refuses malformed values at its public
  edges. A guard for input backend-v2 never forwards is an unreachable-input
  guard (#325, #327, #328).
- **Receipt dates before year 100** stay refused in both receipt validators
  (#340, #343).
- **The Merchants directory sorts with `localeCompare`**, not code-point order
  (#324).
- **Smart Import mirrors `bea import --csv`:** an amount spelling bea refuses
  (exponents) is refused, and a grouping mark bea reads (U+2019) is read (#374,
  #375).

## Board items are not routine work

- **Never work a `.pm` board item.** The board is `/loopx`'s queue, and a
  routine that takes an item races the worker it was filed for. Find your own
  candidates in the code and git history. When a bug you found is already filed
  on the board, leave it to that worker: skip it and name the item in your
  summary.

## Freshness

- **Check it is still open.** Before fixing any candidate, read its current
  lines on `origin/main`, and run `git log origin/main --since=24.hours --oneline`
  for the files it names. If it is gone or already fixed, skip it with that
  reason.
- **Check again before you push.** Main moves while you work. Right before you
  push or open the PR, run `git fetch origin main` and
  `git log HEAD..origin/main --oneline` for the files your finding names. If a
  commit on main already fixed it, push nothing and report it as superseded by
  that commit. Then ship from a fresh rebase: `git rebase origin/main` and rerun
  your checks before you push. Never merge `main` into the branch: every commit
  in the range must be this run's own work on top of the current base. The gate
  refuses merge commits and a branch not based on its base. To update your own
  open PR after `main` moved, rebase and `git push --force-with-lease` to its
  `bex-agent/*` branch; never force-push `main`.

## Verify gates (never land your own red)

Run the checks the change touches and make them pass before landing — always
`cd` into the package first. A check that already fails without your change is
not yours and is not a reason to stop: fix it in its own commit when that is
quick, otherwise carry on and name it in the summary. Never delete, skip, or weaken a check to get past it.

- **Pre-push / pre-PR fast gate (mandatory before pushing or opening/updating a PR):**
  run `bash scripts/rt-pre-pr-check.sh origin/main` from the repo root.
  Routines whose job is the tests themselves (`rt-useless-test-pruner`,
  `rt-flaky-test-fixer`) pass `--allow-test-only`. It rejects empty diffs and
  any retired routine `ledger.md` additions/edits. Without the flag it rejects
  a diff that changes only tests. It rejects a diff that overlaps a closed,
  unmerged `bex-agent/*` PR from the past 14 days, printing that PR's closing
  reason, until a commit trailer `Addresses-closed: #<n>` answers it, and a
  diff whose production files an open `bex-agent/*` PR already changes, until a
  trailer `Overlaps-open: #<n>` answers it. It reads those PRs through `gh`,
  else from the public API, and fails when neither answers: then open no PR, and
  report the error. It rejects merge commits in the range and a branch not
  based on the base. It enforces **`yarn lint`** in
  every touched
  JS/TS package (including `backend-cluster/ledger` and
  `backend-cluster/backend-v2`), fails if
  `eslint --fix` leaves uncommitted rewrites, rejects mangled `Bearer [REDACTED]`
  redactor artifacts in added production source lines, and runs agent-guidance,
  skill, and secret checks when applicable.
- `dashboard/` → `yarn format:check`, `yarn lint`, `python3 scripts/test-changed.py dashboard`, `yarn build`
- `mobile/` → `yarn format:check`, `yarn lint`, `yarn typecheck`, `python3 scripts/test-changed.py mobile`
- `backend-cluster/ledger/` → **`yarn lint`**, `yarn typecheck`, `yarn test`,
  `yarn verify:rustledger`
- `backend-cluster/backend-v2/` → **`yarn lint`**, `yarn format:check`,
  `yarn typecheck`, `yarn test`. For both packages and `mobile/`, run `yarn lint` before
  pushing: it applies ESLint fixes, while CI's `yarn lint:check` only reports
  them.
- `cli/` → `make check-changed`
- `skills/` or `.agents/skills/` → `python3 scripts/skills/ci-check.py` (from the repo root)
- other `backend-cluster/*`, `deploy/` → the commands in that package's scoped `AGENTS.md` (including `yarn lint` whenever the package defines one)
- any `AGENTS.md` or skill change → `python3 scripts/check-agent-guidance.py` (from the repo root)
- before every landing → `python3 scripts/scan-secrets.py` (from the repo root)

**If no automated check covers the changed behavior**, STOP and report the
finding instead of landing it.

## Land protocol

Before pushing any branch or opening/updating a PR, run
`bash scripts/rt-pre-pr-check.sh origin/main` and confirm it prints
`rt-pre-pr-check: OK` (if `yarn lint` auto-fixed files, review and commit the
diff, then re-run the check).

Each proven, verified finding lands by composing `/land`
(`.agents/skills/land/SKILL.md`). You made the changes this session, so
`/land` runs session-aware: stage exactly the files you touched, message from
session knowledge. `/land` has no test gate of its own — the gates above are the
only gate. **One finding per landing for bug fixes**; for pure cleanup/refactor
runs (useless-test pruning, dead-code removal, duplication/abstraction
cleanups), batch the target package's confirmed items into a single PR/landing
instead of opening separate tiny PRs per file. Do not start the next finding
until `/land` reports the landed HEAD SHA.

## Budget

Default budget: **3 landed findings per invocation**, then stop and summarize:

- **candidates** — every candidate you examined, one line each (file:line,
  what it is, verdict). List them all, the ones you dropped at a glance
  included: this list is how the run's search is judged
- **landed** — SHA + what it changes for a user or maintainer (not "cleaner")
- **found but skipped** — with the reason (no proof, below the value bar, STOP
  condition, out of budget)
- **deferred** — out-of-class or ambiguous findings left for follow-up, naming
  the owning routine (reported in this summary only; never written to a ledger
  file)
- **nothing found** — say so plainly; an empty pass is a valid result

## Universal STOPs

- The fix needs a **new dependency** (repo rule: ask first). `npx --yes`
  one-offs that touch no manifest or lockfile are fine.
- The fix changes a **cross-package API contract** (GraphQL schema fields,
  OpenAPI/IDL specs, generated clients' shapes) — report, don't fix.
- The finding conflicts with any `DO_NOT_DO.md`.
- The fix changes behavior that no test pins and that cannot be safely pinned first.
- Your change turns a check red and you cannot root-cause it.

## Never touch

- Lockfiles (`yarn.lock`, `uv.lock`) — never hand-edit.
- `src/generated-graphql/` or any codegen output — regenerate, never hand-edit.
- `.pm/` — routines never write the board (`/pm` is its only writer).
- `.env*` files and anything secret-shaped.
- Vendored third-party code (the CLI's vendored `fava`).
- `AGENTS.md` files and the `.claude/skills` symlink.

## Symptom → owner

When you find something outside your defect class:

- **A real bug you can prove** — behavior a user or caller can observe is
  wrong, and a failing test shows it — is fixed in this run, whichever routine
  owns the class. It is one finding with its own landing, its test included, and
  it outranks this routine's own findings. `rt-logic-bugfixer`'s rules still
  apply to it: the intent must be documented, and an ambiguous intent is a
  STOP.
- **Anything else** is reported under **deferred** in your summary, naming its
  owning routine (never written to a ledger file):

| Symptom | Owner |
| --- | --- |
| Code nothing can reach | `rt-dead-code-removal` |
| Dead branch behind a feature flag | `rt-shipped-feature-inliner` |
| Two live copies of the same logic | `rt-dup-unifier` |
| One implementation behind needless indirection | `rt-abstraction-improver` |
| Import crossing a stated boundary the wrong way | `rt-abstraction-police` |
| Live, single, reachable, but convoluted | `rt-logic-simplifier` |
| Behavior provably wrong (including crashes) | `rt-logic-bugfixer` |
| A test that can never fail | `rt-useless-test-pruner` |
| A test that sometimes fails | `rt-flaky-test-fixer` |
| Tests of code being deleted | travel with their code, whichever routine deletes it |

---
name: rt-useless-test-pruner
description: "Maintenance routine: delete tests that cannot fail, proven by breaking the covered behavior and watching them stay green, landing via /land. Use only when the user explicitly invokes /rt-useless-test-pruner or asks to prune useless tests."
metadata: {"internal": true}
---

# Task: Delete tests that cannot fail

Usage: `/rt-useless-test-pruner [package-or-path]`

Find tests that pass no matter what the code does, prove it by sabotaging the
covered behavior and watching them stay green, delete them, and land via
`/land`.

## Contract

Read `.agents/skills/rt-shared/contract.md` first — preconditions,
scope resolution, verify gates, land protocol, budget, universal STOPs. Floor
even without it: never land red; one finding per landing; anything in a
`DO_NOT_DO.md` is a hard STOP.
This routine's diffs are tests by design, so run the pre-PR gate as
`bash scripts/rt-pre-pr-check.sh --allow-test-only origin/main`.

## Workflow

### 1. Scope

Resolve scope per the contract. Test roots: `mobile/src/__tests__/` (run by the
jest-lite runner), dashboard and backend `__tests__/` beside features, cli's
pytest suite.

### 2. Discover

Read test files for the shapes that can't fail:

- No meaningful assertion (only "doesn't throw" on code that can't throw).
- Tautologies — asserting a mock returns the value the test just told it to
  return.
- Mock-everything tests where the unit under test is itself mocked away.
- Exact or near-exact duplicates of a neighboring test.

### 3. Prove it — mechanically, every time

For each candidate: temporarily break the behavior the test claims to cover
(invert the condition, corrupt the return value), run the test, and observe it
**still green**. Then revert the sabotage immediately. A test that went red is
a real test — leave it and move on. Reading alone is never proof.

### 4. Fix

Default: delete the test. Replace it with a real assertion only when the
intended behavior is unambiguous from the test's own name/context and the
replacement is a few lines — otherwise deletion is the honest change.

### 5. Verify

- **`git diff` must show only test changes — every sabotage fully reverted.**
  This check is part of the finding, not cleanup; a landed sabotage is the
  worst outcome this routine has.
- Owning package's full gate green.

### 6. Land

Compose `/land` for this one pruning. Loop within budget.

## What NOT to do

- Never delete a test that went red under sabotage, however ugly it looks.
- Never prune a test for being slow, intermittent (`rt-flaky-test-fixer`),
  or attached to code some other routine is deleting.
- Never leave sabotage in the tree — verify the revert with `git diff` before
  staging, every time.
- Don't batch prunings across files into one landing; each finding stays
  reviewable on its own.

## Arguments

$ARGUMENTS

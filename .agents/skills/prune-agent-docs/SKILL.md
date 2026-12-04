---
name: prune-agent-docs
description: Audit unstructured agent-facing prose (AGENTS.md files, skills, cursor rules, architecture/spec markdown) and replace as much as possible with executable code, types, lints, and tests, then prove empirically which text earns its context window. Use only when the user explicitly invokes /prune-agent-docs or asks to audit, prune, or evaluate agent instructions and skills.
metadata: {"internal": true}
---

# Task: Prune agent-facing docs down to what earns its context window

Usage: `/prune-agent-docs [scope-path]`

Audit all unstructured agent-facing text in scope and replace as much of it
as possible with executable code, types, lints, and tests. Then prove
empirically what text actually earns its context window.

With no scope argument, cover the whole repo. With a scope path, cover that
package only.

## 0. Baseline

Before changing anything, record the baseline: list every doc, rule, and
skill file in scope with its byte size. In this repo that means the root
`AGENTS.md`, per-package `AGENTS.md` files, `.agents/skills/*/SKILL.md`,
`skills/*/SKILL.md`, `skills/AGENTS.md`, cursor rules (for example
`backend-cluster/backend-v2/.cursor/`), and architecture/spec markdown under
`docs/`. Never touch the skills symlink, `AGENTS.md` files outside your
landing plan, lockfiles, codegen output, or `.env*`.

## 1. Inventory and classify

Classify each claim in the inventoried files into exactly one bucket:

- **Restates code or types** — the prose repeats something the code, types,
  or schema already says. Mark for deletion.
- **Mechanically enforceable** — the rule can become a linter, compiler
  check, typed API, or test. Convert it first, then delete the prose.
- **Irreducible judgment call** — no check can decide it; it needs taste,
  tradeoff, or project intent. Candidate to keep, only if concise.

Output the inventory as a table: file, byte size, claim, bucket.

## 2. Prune and enforce

Move enforceable rules into CI, lints, or tests first — extend
`scripts/check-agent-guidance.py`, `scripts/skills/ci-check.py`, or the
owning package's checks, never a new unenforced script without a CI caller.
Then delete the dead prose and shrink root instructions to only what
automated checks cannot catch. Land deletions per `/land`, one finding per
landing, never land red: the owning package's checks gate every push.

## 3. Ablation eval before keeping anything

Before keeping any remaining instruction or skill, run a blinded ablation
eval:

- Pick 1 to 2 representative real tasks from this repo with an objective
  rubric and stress tests.
- Pre-register a prune rule before running (for example: drop the larger
  text set unless its median beats the smaller set by at least 2 points).
- Run 3 fresh isolated replicates per condition on clean commits that differ
  ONLY in the text under test:
  - **A**: full current instructions/skills
  - **B**: domain-only instructions
  - **C**: minimal root instructions only (0 skills/extra docs)
- Audit transcripts for leaks (verify which files were actually opened vs
  just sitting in the system prompt).
- Grade blinded diffs + built artifacts only (strip branch names, SHAs, and
  notes) using a separate judge model + automated probe tests.

## 4. Report and delete

Report the scorecard, which docs/skills were never opened, and where extra
text hurt or helped. Delete everything that fails the pre-registered prune
rule. Turn any recurring failure modes into tests or lints, not new prose.

STOPs: new prose to replace deleted prose, changes to `AGENTS.md` files
outside the landed scope, and any deletion that makes an owning package's
checks red.

# Repository Development Skills

Internal workflows for developing and maintaining this monorepo. Follow the [root guide](../AGENTS.md) for repository-wide rules.

The canonical implementations live in the real directory `.agents/skills/` relative to the repository root. Codex reads that directory; Claude Code reads the same files through `.claude/skills -> ../.agents/skills`. Edit the canonical files and keep the link relative.

Customer-facing `beancount-*` ledger skills belong in [`skills/<name>/`](../skills), documented in [`skills/AGENTS.md`](../skills/AGENTS.md). Keep them separate from this development suite.

## Skills

| Skill | Purpose |
| ----- | ------- |
| `dont-code-but-answer` | Investigate and answer questions without file changes or state-changing commands; explicit invocation only. |
| `mermaid` | Draw and syntax-check architecture and dependency diagrams. |
| `pm` | Maintain the public `.pm` board; canonical board conventions and the only workflow that writes board state (create, close, drop). |
| `pm-brainstorm` | Propose roadmap work as text for `/pm` to materialize: at most three candidates, each backed by evidence that a user needs it, plus what to remove and what stays imagined. |
| `pmx` | Route one specific piece of work onto a named workstream through `/pm`, land that board addition on its own, then run `/loopx` on the same workstream (`/pmx <work> to <wN>`). |
| `unblock` | Guide the owner in Chinese through concrete actions and decisions that let a worker resume, using quick choices or focused discussion and recording outcomes through `/pm`. |
| `loopx` | Drain a workstream item by item — triage every pending milestone, task, and inbox note, then work and land it, close it as already done, block it with an unblock condition, or delete it as invalid. Each item runs in a fresh-context worker; once drained, it runs routines from `.pm/<wN>/routine/README.md` on schedule (new board items always first; daily budget) and otherwise a zero-token background listener waits up to 24 h for new items (`--no-listen` exits instead). |
| `land` | Rebase, commit, and push the current `main` branch. |
| `mobile-release` | Prepare and publish mobile store releases and localized listings. |
| `qa-find-bugs-cli` | Exercise real `bea` commands against isolated synthetic ledgers. |
| `qa-find-bugs-dashboard` | Exercise dashboard journeys with Playwright and reproduce findings. |
| `qa-find-bugs-mobile` | Exercise native mobile journeys with Expo MCP and reproduce findings. |
| `qa-find-bugs-mcp` | Exercise the remote MCP endpoint with JSON-RPC and real clients, check the envelope against REST/GraphQL controls, and reproduce findings. |
| `loop-to-meet-webby-award-bar` | Review named dashboard or website pages at several viewport sizes against user experience and the Webby judging criteria, redesign or polish them, and repeat until they pass or the round limit is reached; changes stay uncommitted in the working tree. |
| `rt-logic-simplifier` | Simplify convoluted logic with behavior pinned by tests. |
| `rt-logic-bugfixer` | Prove and fix bugs in tricky logic with regression tests. |
| `rt-dup-unifier` | Merge equivalent duplicated implementations within a package. |
| `rt-dead-code-removal` | Verify detector findings and remove unreachable code. |
| `rt-useless-test-pruner` | Prove tests cannot detect broken behavior, then remove them. |
| `rt-shipped-feature-inliner` | Remove obsolete gates for fully shipped features. |
| `rt-flaky-test-fixer` | Reproduce and fix nondeterministic CI tests. |
| `rt-abstraction-improver` | Flatten unnecessary indirection. |
| `rt-abstraction-police` | Fix imports that violate documented architectural boundaries. |
| `prune-agent-docs` | Audit agent-facing prose, enforce what is enforceable, and prove what text earns its context window. |

The `rt-shared/` and `qa-shared/` directories contain shared contracts and helpers; they have no `SKILL.md` and are not independently invokable skills. Each routine reads [its shared contract](skills/rt-shared/contract.md) first; each QA skill reads [the QA contract](skills/qa-shared/contract.md).

## Conventions

Each skill lives at `.agents/skills/<name>/SKILL.md` with `name` and `description` frontmatter. Use `references/`, `evals/`, `scripts/`, or `agents/` only when the workflow needs them. Keep sibling references relative so the Claude Code alias resolves them too. Use canonical `.agents/skills/` paths for repository-root commands and GitHub links.

When adding a development skill, update this catalog and run the checks below. Use the repo-root `.internal/` for scratch work; it is gitignored. Use the `skill-creator` workflow when iterating on skill behavior.

### Shared suite conventions — rt-*

The `rt-*` skills are autonomous maintenance passes over this monorepo (discover → prove → fix → verify → land). Their shared contract lives canonically at `.agents/skills/rt-shared/contract.md` (not a skill — no `SKILL.md`); every routine reads it first. The invariants it defines:

- **One finding per `/land`, never batched**; the next finding waits for the landed SHA.
- **Never land your own red**: the owning package's checks (the same list as in `loopx`'s worker contract) are the gate before a push — `/land` has none. A check that already fails without your change is not yours: fix it separately when that is quick, otherwise carry on (root `AGENTS.md`, "Failing checks"). A package with no covering automated check (backend-v2, deploy) means STOP, not land.
- **Proof over suspicion**: a detector hit or grep match is a candidate; each skill defines its proof (failing test, still-green sabotage, empty reference sweep).
- **Budget**: 3 landed findings per invocation, then a summary of landed / skipped / nothing-found.
- **Universal STOPs**: new dependencies, cross-package API-contract changes, `DO_NOT_DO.md` conflicts, unpinnable behavior changes, a red check your own change causes and you cannot explain.
- **Never touch**: lockfiles, codegen output, `.pm/` (routines never write the board), `.env*`, vendored fava, `AGENTS.md` files, the skills symlink.
- **Scope argument**: `/rt-* [package-or-path]`; empty means survey, pick one target, announce it. The contract's symptom→owner table keeps the nine skills' territories disjoint.

### Validation

From the repository root, using the existing CLI environment for Beancount fixtures:

```zsh
python3 scripts/check-agent-guidance.py
python3 scripts/skills/ci-check.py
python3 scripts/skills/test_ci_check.py
node --test .agents/skills/qa-shared/scripts/qa-login.test.mjs .agents/skills/qa-shared/scripts/qa-mcp.test.mjs .agents/skills/qa-shared/scripts/qa-contract-replay.test.mjs
```

The skills CI workflow covers both skill trees. Instruction changes must keep every scope's guidance in a real `AGENTS.md`; this repo has no `CLAUDE.md` files.

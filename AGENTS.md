# Beancount.io Monorepo

Monorepo for [Beancount.io](https://beancount.io/) — double-entry bookkeeping made easy.

This file holds repo-wide rules. Per-package guidance lives next to the code:

- `cli/AGENTS.md` — Python CLI (`bea` with a bundled subprocess helper)
- `dashboard/AGENTS.md` — web client
- `mobile/AGENTS.md` — React Native app
- `backend-cluster/backend-v2/AGENTS.md` — API gateway and background services
- `backend-cluster/ledger/AGENTS.md` — rustledger-WASM ledger service
- `backend-cluster/idl/AGENTS.md` — OpenAPI contracts and generated clients
- `deploy/AGENTS.md` — local and hosted deployment targets
- `skills/AGENTS.md` — customer-facing Beancount skills package
- `.agents/AGENTS.md` — internal repository development skills

## Codex and Claude Code compatibility

- `AGENTS.md` is the single instruction file at every scope — a real file, never a symlink. There is no `CLAUDE.md` anywhere in this repo; never add one, and never keep a parallel copy of a scope's instructions under another name.
- Claude Code reads `AGENTS.md` through its built-in [`agents-md`](https://github.com/anthropics/claude-code/tree/main/mods/agents-md) plugin. The repo commits that setting in `.claude/settings.json` (`pluginConfigs["agents-md@builtin"].options.instructionFiles = "claude-md-or-agents-md"`), so a fresh clone picks up the guidance without local configuration. Codex reads `AGENTS.md` natively.
- Internal development skills live in the real directory `.agents/skills/` (Codex). The root `.claude/skills` must be a relative symlink to `../.agents/skills` so Claude Code reads the same implementations. Edit `.agents/skills/` only; do not create platform-specific copies.
- Customer-facing `beancount-*` skills live separately, each at `skills/<name>/SKILL.md`. Their guides and examples live in `docs/skills/` and their installer, checks, and tests in `scripts/skills/`; all three belong to the skills package documented by `skills/AGENTS.md`, and `skills/` itself holds nothing but skill folders, `README.md`, `AGENTS.md`, and the shared MIT-0 `LICENSE`. Keep ledger workflows there and repository maintenance, QA, PM, and release workflows in `.agents/skills/`; do not mix the two trees or link the customer suite into the repository's development skill directory.
- Slash commands are skills. Every internal `/name` workflow lives at `.agents/skills/<name>/SKILL.md` (with `allowed-tools` in its frontmatter when it needs pre-approved tools); there is no `.claude/commands/` at the root. A command there would be invisible to Codex, and Claude Code lets a same-named skill shadow it anyway.
- Write instructions and skills using behavior supported by both Claude Code and Codex. If platform-specific configuration or tooling is unavoidable, label it clearly and provide equivalent behavior for the other agent.
- After changing instruction files, skills, or the shared-skill symlink, run `python3 scripts/check-agent-guidance.py`. It verifies every tracked scope is a real `AGENTS.md`, including nested feature guides, that no `CLAUDE.md` has crept back in, and that the development-skills link and separate customer skill directory are intact.

## Packages

| Path               | Status | Description                                                                                                                                                                                                |
| ------------------ | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dashboard/`       | active | Web client (React 19, TanStack Start, Apollo, TypeScript)                                                                                                                                                  |
| `mobile/`          | active | React Native iOS/Android app (Expo, Apollo, TypeScript)                                                                                                                                                    |
| `cli/`             | active | `beancount-io` — the `bea` command: directives, native check/format/query/doctor/example/treeify, BQL, reports, local-ledger ask, existing-ledger setup `bea init --existing` (Python, Typer). Frontend never loads Beancount; managed engine via Homebrew install-time dual venv or PyPI first-use. Ships to PyPI and the `bex-co/homebrew-tap` Homebrew tap on `cli-v*` tags |
| `backend-cluster/` | active | Backend services: `backend-v2` (GraphQL/REST/MCP API), `ledger` (rustledger-WASM ledger service), `idl` (OpenAPI specs + generated clients)                                                             |
| `skills/`          | active | Customer-facing `beancount-*` ledger skills: init, add, trade, property, import, importer-author, reconcile, migrate, ask, roll-forward, accruals, invoices, report-pack, business-metrics, close, options, each at `skills/<name>/`; guides in `docs/skills/`, tooling in `scripts/skills/` (see `skills/AGENTS.md`) |
| `.agents/skills/`  | active | Internal development skills: `rt-*` code maintenance, `qa-find-bugs-*`, mermaid, pm, pm-brainstorm, pmx, unblock, loopx, loop-to-meet-webby-award-bar, mobile-release, land, dont-code-but-answer (see `.agents/AGENTS.md`) |
| `deploy/`          | active | Deployment targets: `deploy/docker-mac/` (Docker Compose, full stack locally), `deploy/docker/` (single-host production), `deploy/docker-single-psql/` (the same with Gitea and backend-v2 on one PostgreSQL server), and `deploy/bex/` (bex PaaS: one managed Postgres, Gitea on a persistent disk — Blueprint at root `bex.yaml`) |
| `docs/`            | active | Documentation content; `docs/adrs/` centralizes every package's Architecture Decision Records (`ADR<NNN>-<package>-<slug>.md`; a number is unique across all packages, so a new record takes the next number after the highest in `docs/adrs/README.md`; each record is `Draft`, `Proposed`, `Done`, or `Rejected` as that README defines, new records start as `Draft`, and only `Proposed` records feed `/pm-brainstorm`); `docs/skills/` holds the customer skill suite's guides                                                                             |

There is no root `package.json`. Each package owns its own dependencies and scripts. Dashboard, mobile, ledger, and CLI also own their tracked lockfiles; backend-v2 and the small IDL clients currently do not have one. CI is path-filtered for dashboard, mobile, CLI, skills, ledger (unit suites plus the live engine verification), backend-v2 (parity/contract suite plus the authz model) (see [Tooling](#tooling)).

When a new package gets real code, add a `<package>/AGENTS.md` documenting its tech stack and conventions.

## Roadmap board (`.pm/`)

`.pm/` is the public TPM board for growing adoption in the open-source and agentic-coding community (workstreams → milestones → tasks). Conventions live canonically in `.agents/skills/pm/SKILL.md`; `/pm` is the **only** skill that writes to `.pm/`, `/pm-brainstorm` proposes work as text, and `/loopx <wN>` drains a workstream item by item — every pending milestone, task, and inbox note is triaged, then implemented and landed, closed as already done (`/pm done`), parked with its unblock condition (`/pm block`), or deleted as invalid (`/pm drop`), one `/land` per outcome; each item goes to a fresh-context worker, and a drained queue runs the workstream's routines (`.pm/<wN>/routine/README.md`) on schedule, yielding to new board items, and otherwise listens for new items on `origin/main` for up to 24 idle hours (`--no-listen` exits instead). `/pmx <work> to <wN>` composes the two for one request: it adds the work to `<wN>` through `/pm`, lands that board addition alone, then runs `/loopx <wN>`. Read `.pm/DO_NOT_DO.md` before proposing roadmap work. The board is public — no secrets, no private-repo references.

## Repo-wide rules

### Keep REST, GraphQL, and MCP in parity

- Every customer-facing API capability must be available through REST, GraphQL, and MCP wherever the protocol and existing credential policy permit. Additions, behavior changes, fixes, and deprecations must update all eligible surfaces in the same change, including backend API work prompted by dashboard, mobile, or CLI changes.
- Parity covers accepted inputs and defaults, results, side effects, authorization, and failure behavior. MCP reads may use resources; writes and administrative actions use tools. A registry entry alone does not prove parity.
- Follow the [backend API parity requirements](backend-cluster/backend-v2/AGENTS.md#required-api-parity-workflow) and its existing CI gate. Keep eligible gaps at zero; do not hide missing adapters behind exemptions, changed eligibility, or weakened tests. Preserve documented protocol and credential-policy exceptions.

### Never hand-edit a lockfile

- Tracked lockfiles are `dashboard/yarn.lock`, `mobile/yarn.lock`, `backend-cluster/ledger/yarn.lock`, and `cli/uv.lock`. The CLI also tracks generated `engine-requirements.lock` and `engine-optional-*.lock` runtime dependency snapshots.
- Lockfiles are generated — manual edits cause dependency drift.
- If deps need updating, run the owning package's package manager from inside that package. Ask the user before adding new dependencies.

### Scope changes to one package

- Always `cd` into the package directory before running scripts (`yarn`, `tsc`, `uv`, etc.).
- Don't introduce new cross-package imports — packages are otherwise independent.
- If unsure which package a change belongs to, ask.

### Work in the checkout you were started in

- Do not create a git worktree (`git worktree add`, a built-in worktree tool, or worktree isolation for a subagent) unless the user asks for one in the current conversation. Work done there is invisible from the checkout the user is looking at, `/land` cannot run there because `main` is already checked out, and gitignored local files such as `.env` and installed dependencies are missing.
- If the tree holds changes you did not make, stop and ask. Do not move elsewhere to work around them.
- Parallel work, such as several `/loopx` queues at once, runs in separate clones the user sets up, not in worktrees.
- A session the user starts inside a worktree is fine; this rule covers agents creating one.

### Failing checks: fix your own, do not stop for others'

Speed comes first. A red check that someone else caused must not stall your work, and a red check that you caused is always yours to fix.

- **Yours:** a check that passes without your change and fails with it. Fix it before you push. A CI run that your push turned red is yours too: fix it next, ahead of new work.
- **Not yours:** a check that already fails without your change. Fix it in its own commit when that is quick. When it is not, carry on with your own change and record the failure where the next person will see it: a `.pm` inbox note through `/pm`, or your hand-off.
- **Going around a failure means not waiting for it, never hiding it.** Do not delete, skip, or weaken a check to get past it, and do not push with `--no-verify`.

### The public website lives in a separate repository

The marketing site, docs, blog, `/llms.txt`, `/openapi.json` and the `/mcp` page are served by a separate website (CMS) repository, not by this monorepo. A copy may be checked out under `.internal/` (the gitignored local workspace that also holds scratch work; read-only for reference; the layout is the mirror of the website's own `./beancount-io` convention).

- Public copy there cites things this repo owns by name: MCP tool names, `bea` commands and flags, pricing, `.well-known` paths. A rename or removal here is a change to that copy too.
- MCP tool names reach the website through a committed snapshot of the deployed `/.well-known/mcp.json`, refreshed by the website's own sync (best-effort on its `yarn dev`, plus a scheduled pull request). Renaming or removing a tool therefore needs no edit here, but expect that pull request, and when a renamed tool is one the website cites, its owner picks the replacement wording.
- Keep website work in its own repository. Do not import from it or commit its files here.
- One exception to read-only: `/loop-to-meet-webby-award-bar` may edit website pages inside that checkout. Those edits belong to the website repository and stay uncommitted in its working tree; nothing from it enters this repository.

### Never commit secrets

- This is a public repo. Real credentials live only in gitignored `.env` files (the root `.gitignore` covers `.env`, `.env.local`, `.env.*.local`). Commit only `.env.example` with placeholder values.
- A gitleaks secret scan (`.github/workflows/secret-scan.yml`) gates every push and PR. Scan what git would publish before pushing:
  ```zsh
  python3 scripts/scan-secrets.py
  ```
  A bare `gitleaks dir .` also reads gitignored local files (a real `.env`, QA artifacts under `.internal/`, `Pods/`, bytecode caches) and reports them, which CI's clean checkout never sees; the script scans the tracked and unignored files with the repository's `.gitleaks.toml` and allowlists nothing.
- See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for the full policy.

### Temporary files

- Put every temporary file under the gitignored repo-root `.internal/`, in a folder named for the job (`.internal/qa-<date>/`, `.internal/routing/`, `.internal/<package>-<task>/`). Do not create `.tmp/`, and do not drop scratch files at the repo root or inside a package. (Build and CI tooling that writes its own `tmp/` output keeps working; the root `.gitignore` still covers `tmp/`.)
- Run evidence is scratch too: logs, screenshots, transcripts, rehearsal and release-check records stay in `.internal/` and are never committed. Nothing tracked — guides, skills, `AGENTS.md`, code, or `.pm` — may link to or depend on them. When a milestone needs proof, write the few facts that matter (versions, date, result, how to reproduce) into its task or closeout text.
- Clean up when no longer needed.

## Tooling

- Node ≥ 20 (`mobile/package.json` sets `engines.node >= 20.19.4`); Node CI jobs run Node 22. Anything that runs a server — backend-v2, ledger, the dashboard image — needs a Node with the CVE-2026-111497 Brotli fix: 22.23.4, 24.22.1, 26.12.1 or later (backend-v2 and ledger `engines` enforce it). The Dockerfiles pin exact base-image versions for the same reason; a floating tag lets a cached, unpatched image survive `docker compose up --build`.
- Packages pin different Yarn majors — always run Yarn from inside the package directory so its local configuration wins:
  - `dashboard/` → Yarn 4.17.0 (Berry); installs with `yarn install --immutable`.
  - `mobile/` → Yarn 1.22.22 (Classic); installs with `yarn install --frozen-lockfile`.
  - `backend-cluster/ledger/` → Yarn 4.17.0 (Berry); installs with `yarn install --immutable`.
  - `backend-cluster/backend-v2/` (Yarn Classic, `yarn install`) and the IDL clients use their package-local setup; none currently has a tracked lockfile.
- Python package `cli/` uses [uv](https://docs.astral.sh/uv/): `uv sync --all-groups`, then `make check-all`.
- Every JavaScript/TypeScript package exposes `lint:deadcode` (detect unused files, exports, and exported types) and `lint:deadcode:fix` (apply Knip's removals, including orphan files). Detection is part of each package's normal lint gate. Review the fix command's diff before keeping it.
- The Python CLI exposes `make deadcode` for high-confidence Vulture detection and `make deadcode-fix` for Ruff-removable unused imports/variables; `make check-all` includes detection.
- From the repository root, `scripts/lint-deadcode.sh` runs every package's detector plus Vulture over the root and skills support scripts; `scripts/fix-deadcode.sh` applies every package's safe fixes. The latter can delete files; always review its diff and run the native package checks afterward.
- CI — path-filtered workflows on push/PR to `main`:
  - `.github/workflows/ci.yml` (`CI`) → `mobile/**`: `yarn format:check`, `yarn lint`, `yarn typecheck`, `yarn test:unit`; a macOS job runs `yarn metadata:validate`, `yarn screenshots:build`, and `yarn screenshots:validate` for Apple and Play listing assets.
  - `.github/workflows/ci-dashboard.yml` (`CI (dashboard)`) → `dashboard/**`: `yarn format:check`, `yarn lint`, `yarn test`, `yarn build`.
  - `.github/workflows/ci-cli.yml` (`CI (cli)`) → `cli/**`: `make check-all`, then the installation matrix (`cli-install.yml`). `.github/workflows/ci-cli-runner-retry.yml` re-runs a failed push run on `main` once when every failed job is one GitHub never gave a runner (cancelled with no runner and no steps, as hosted macOS arm64 capacity does), unless a newer run exists; a job that started and failed is never retried, so a real macOS failure stays red.
  - `.github/workflows/ci-skills.yml` (`CI (skills)`) → `skills/**`, `scripts/skills/**`, `docs/skills/**`, `.agents/**`, `.claude/skills`: `python3 scripts/skills/ci-check.py` (the `skills/` layout and the checkout paths customer guides cite; both skill trees: SKILL.md frontmatter, evals.json, fixture paths, Python syntax, bean-check and `bea check` on `*ledger.beancount`), checker unit tests, customer-suite installer and first-query tests, and the QA helper's Node tests; a `windows-latest` job runs the installer lifecycle and the guide's PowerShell steps (`python scripts/skills/test_beancount_skills.py --installer`, installer evidence only, no `bea` or model calls).
  - `.github/workflows/ci-ledger.yml` (`CI (ledger)`) → `backend-cluster/ledger/**`: `yarn typecheck`, `yarn lint:deadcode`, `yarn test`, and `yarn verify:rustledger` — the live `@rustledger/wasm` checks jest cannot host (its ESM/WASM loader needs `--experimental-vm-modules`), including the regression that a trapped engine instance is replaced instead of reused for every later request.
  - `.github/workflows/ci-authz-model.yml` (`CI (authz model)`) → `backend-cluster/backend-v2/authz/**`: OpenFGA CLI `fga model validate` + `fga model test` on the declarative authorization model.
  - `.github/workflows/ci-backend-parity.yml` (`CI (backend parity)`) → `backend-cluster/backend-v2/**`: `yarn typecheck`, `yarn lint:deadcode`, `yarn format:check`, `yarn test` (includes the surface-parity zero-debt gate and op-class coverage), and an OpenAPI snapshot drift check via `yarn generate-v1-openapi`.
- Deploy: `.github/workflows/ci-deploy.yml` (`CI (deploy)`) → `bex.yaml`, `deploy/bex/**`, `deploy/docker/**`, `deploy/docker-single-psql/**`, `deploy/docker-mac/**`: `scripts/check-bex-blueprint.py` (the bex Blueprint writes no hostname, internal service address, `sync: false` input, or per-service `repo`/`branch`, so it deploys for any workspace), its tests (`scripts/test_check_bex_blueprint.py`), and `deploy/bex/gitea/test-entrypoint.sh` (the Gitea wrapper creates its own schema, against a real Postgres in Docker); and for the Docker targets, `scripts/check-docker-targets.py` (the two production targets derive the OAuth signing key from `AUTH_SECRET` for new installs; all three, `docker-mac` included, serve Git over HTTP(S) through backend-v2's proxy), its tests (`scripts/test_check_docker_targets.py`), and the Compose renders with `.env.example`.
- Agent guidance: `.github/workflows/ci-agent-guidance.yml` validates the `AGENTS.md` scopes and the shared-skill symlink, and runs the `/loopx` stop-guard tests (`scripts/test_loopx_guard.py`) and the tests of the Claude Code `PreToolUse` hook that refuses `rm` shapes a background agent would stall on (`scripts/test_bash_rm_guard.py`), whenever those surfaces change.
- The remaining backend package (`idl`) has no package-wide GitHub Actions test workflow, and the deploy targets have only the narrow checks above; run the commands in their scoped `AGENTS.md` files before handing off changes. Note that `CI (ledger)` runs Knip's dead-code gate but not ESLint: the package's `yarn lint` script passes `--fix`, which in CI would rewrite files and pass instead of reporting.
- Secret scan: `.github/workflows/secret-scan.yml` runs gitleaks over the whole tree on every push/PR — not path-filtered.
- Release (cli): `.github/workflows/release-cli.yml` (workflow name `Release (cli)`) runs on `cli-v<version>` tags. It validates the tag against `cli/pyproject.toml`, runs `make check-all`, and tests the exact sdist through a clean Homebrew installation on macOS. After those checks pass, it publishes the sdist and wheel to PyPI through trusted publishing, creates the GitHub Release, and pushes `Formula/bea.rb` to `bex-co/homebrew-tap`. A tag release requires `BEA_TAP_PUSH_KEY` before either channel publishes. `workflow_dispatch` with `test` rehearses the checks against TestPyPI without requiring the tap key or publishing to the tap. See `cli/docs/RELEASING.md` for the tagging procedure.
- Release (mobile): `.github/workflows/deploy.yml` (workflow name `Release (mobile)`) runs on every `mobile/**` push to `main` and verifies checks, but deploys only when `mobile/package.json`'s version has no `mobile-v<version>` git tag yet (i.e. after `yarn bump`): it ships the OTA update, runs the Expo EAS build/submit, then pushes the tag and a GitHub Release. A push without a version bump deploys nothing. Tag-after-success makes failed releases retry automatically on the next push.
- Publish (mcp registry): `.github/workflows/publish-mcp-registry.yml` (workflow name `Publish (mcp registry)`) validates `backend-cluster/backend-v2/server.json` with `mcp-publisher` on every pull request or push that touches it, and publishes the listing (`io.beancount/beancount`) to the official MCP Registry on a push to `main` whose commits changed `server.json`, or on a `workflow_dispatch` with `publish` set; a push that edits only the workflow validates and stops. Publishing signs in with the registry's domain proof — `MCP_REGISTRY_PRIVATE_KEY`, an environment secret on `mcp-registry-publish` (restricted to `main`, required reviewer) — against the matching public record: the HTTP one at `/.well-known/mcp-registry-auth` (`MCP_REGISTRY_AUTH_PROOF`) when production serves it, otherwise the `beancount.io` apex TXT record in Cloudflare DNS. Published versions are immutable, so a listing change must bump `version`; the job refuses to republish one the registry already has. See `backend-cluster/backend-v2/docs/mcp.md`.
- Publish (clawhub): `.github/workflows/publish-clawhub.yml` builds and previews one customer-suite bundle plugin, `@puncsky/beancount-io`, with pinned ClawHub CLI 0.23.3. Only an explicit main dispatch publishes through the protected `clawhub-publish` environment and existing publisher credentials. Its version is shared with the Claude Code/Codex suite manifests; identical public releases are skipped by file hash, while conflicting or ambiguous state fails closed. The thirteen legacy individual listings are retired through owner soft-delete; existing local copies are retained. Do not restore or republish them as routine releases. See `skills/AGENTS.md` and `docs/skills/suite-distribution.md` for the release contract and host limits.
- Other skill catalogs: root `skills.sh.json` presents the complete customer suite before repository development workflows. `CI (skills)` checks both inventories and runs when this configuration changes. Git-copy channels install all customer skills from `skills/`; third-party per-skill index pages are not separate Beancount.io releases. See `docs/skills/suite-distribution.md` for the channel audit and pending index refreshes.

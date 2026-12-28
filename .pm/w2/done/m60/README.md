# w2 · m60 — The self-host backend image carries only what the server runs

**Worker:** worker2 **Goal:** someone who builds the self-host stack no longer downloads and stores the backend's test, lint and evaluation tools **Status:** done

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| [t001](./done/t001.md) | Install only runtime dependencies in the backend image — **DONE** | 15m | — |
| [t002](./done/t002.md) | Refuse a runtime import that is not a runtime dependency — **DONE** | 10m | t001 |
| [t003](./done/t003.md) | Start the Compose targets on the new image — **DONE** | 30m | t001 |
| [t004](./done/t004.md) | Do the same for the ledger image — **DONE** | 15m | t001 |
| [t005](./done/t005.md) | Adoption surface — **DONE** | 10m | t002, t003, t004 |
| [t006](./done/t006.md) | Simplify — **DONE** | 15m | t005 |
| [t007](./done/t007.md) | Test coverage — **DONE** | 15m | t006 |
| [t008](./done/t008.md) | Closeout — **DONE** | 10m | t007 |

Estimates are an agent's time, most of it image builds.

## Closeout

2026-12-27, measured on arm64 with an empty 10 GB disk. The measurements are in [t001](./done/t001.md), [t003](./done/t003.md) and [t004](./done/t004.md).

- **Backend image:** 678 MB, down from 4.09 GB. Its dependency layer is 271 MB, down from 2.89 GB, with no `promptfoo`, `@anthropic-ai/claude-agent-sdk` or `@openai/codex`.
- **Ledger image:** 329 MB, down from 772 MB.
- **First boot:** `docker compose up -d --build` peaks at about 4.3 GB of disk, base images and build layers included. The guide now asks for 10 GB of free disk instead of 20.
- **Download:** the backend install fetches 0.8 GB of packages instead of 9.3 GB (unpacked). Yarn 1's `--production` alone would have kept the 9.3 GB.
- **Kept that way:** `yarn lint:deps` fails when runtime code imports a package `dependencies` lacks, or when `dependencies` names one nothing uses. CI also starts the server, and runs the ledger's engine checks, on runtime dependencies alone.

`DO_NOT_DO.md` still says the backend image installs `@anthropic-ai/claude-agent-sdk`. That is no longer so; the rule against published images stands on its other reasons, and its text is the owner's to change.

## Definition of done

- The dependency layer of the backend-v2 image is 500 MB or less (`docker history`), and the image holds no `promptfoo`, `@anthropic-ai/claude-agent-sdk` or `@openai/codex`.
- `deploy/docker` and `deploy/docker-single-psql` build from a clean checkout, migrate, and serve sign-up, ledger creation and a query. `deploy/docker-mac` builds and starts. `python3 scripts/check-docker-targets.py` and `python3 scripts/check-bex-blueprint.py` pass; bex builds the same Dockerfile.
- A check in CI fails when backend-v2's or the ledger service's runtime code imports a package that only `devDependencies` names.
- The disk figures in `deploy/docker/README.md` are the measured ones.
- No route, schema, setting or start command changes.

## Source + Goal linkage

- **Source:** `/pm-brainstorm quality improvement and simplifications (do not change features or user experiences)`, 2026-12-27, candidate 2; user request via /pmx, 2026-12-27; user routed to w2.
- **Evidence:** [issue #161](https://github.com/bex-co/beancount-io/issues/161) asks for self-hosting (2026-01-20, 4 reactions). `deploy/docker` had 11 unique visitors in the 14 days to 2026-12-26, among the most visited folders of the repository. Its README asks for 20 GB of free disk and says the backend image carries about 4.5 GB. Measured 2026-12-27 in `node:22.23.4-alpine`: the full install is 2,776 MB of `node_modules`, a runtime-only one 376 MB, and on the second the server loads and stops only at its own `AUTH_SECRET` check. Nobody has complained about the image's size as such.
- **Goal linkage:** **A2 — Frictionless onboarding:** the first self-host build needs less disk and less download, with the same commands.
- **Expected outcome:** a self-hoster completes `docker compose up -d --build` on a host with 10 GB of free disk. Self-hosted stacks send no telemetry, so the user-side signal is what people report in issues.
- **Why now:** the repository's daily unique visitors rose from about 40 to 283 (2026-12-13 to 12-26), and `c770630f0` just made the install reproducible, so the runtime set can be measured once and kept. `DO_NOT_DO.md` keeps "making that build smaller" in scope while it rules out published images. Adoption surface is included because the self-host guide states the disk need.

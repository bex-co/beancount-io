# w5 · m18 — Release the `bea` fixes made since 0.5.0

**Worker:** worker1 **Goal:** people who install or upgrade `bea` get the fixes that are only on `main` today **Status:** todo

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Make the full CLI suite green again | 20m | — |
| t002 | Check the upgrade steps against the code | 30m | t001 |
| t003 | Prepare the release commit | 45m | t002, w1/779, w2/m61 |
| t004 | Validate the exact release artifacts | 40m | t003 |
| t005 | Publish, and check both public channels (owner approves) | 30m | t004 |
| t006 | Adoption surface | 20m | t005 |
| t007 | Simplify | 15m | t006 |
| t008 | Test coverage | 25m | t006, t007 |
| t009 | Closeout | 10m | t008 |

Estimates are an agent's time, most of it test and install runs. Waiting for the owner and for the other queues comes on top.

## Definition of done

- PyPI and the public Homebrew tap serve a version newer than 0.5.0, built from a commit on `main` that holds the w1/779 fix and the finished w2/m61.
- `CI full (cli)` is green on that commit, and the release run's post-publication installs pass.
- The GitHub Release opens with upgrade steps that were each tried against the code.
- The release check fails when a file that carries the version is left behind.

## Source + Goal linkage

- **Source:** `/pm-brainstorm for simplification and quality improvment and performance improvment`, 2026-12-27, candidate 1, checked again by an independent agent; user request via /pmx, 2026-12-27; user routed to w5.
- **Evidence:** PyPI still serves 0.5.0, published 2026-11-20. Since tag `cli-v0.5.0`, 479 `fix` commits touch `cli/src`; by blame, 266 of them mostly change lines 0.5.0 shipped. Of 11 sampled fixes whose fault was run against the 0.5.0 source, 10 fail there too, for example [w1/745](../../w1/done/745.md). PyPI counts 354 downloads in the last month, CI and mirrors included.
- **Goal linkage:** **A1 — Agent-native accounting** and **A2 — Frictionless onboarding:** a new user or their agent starts with the `bea` that has these faults fixed.
- **Expected outcome:** someone who runs `bea upgrade` or a first install gets the corrected imports and writes. Within two weeks, PyPI's per-version downloads show the new version ahead of 0.5.0.
- **Why now:** each week adds fixes nobody can install and makes the upgrade larger. Adoption surface is included because the CLI, its release notes and its install steps are what users and agents touch.

## Sequencing

- t001 and t002 can start at once. t003 waits for [w1/779](../../w1/779.md) and [w2/m61](../../w2/m61/README.md), which stay in their own queues: do not move or copy them here.
- t005 needs the owner: the version number, the `BEA_TAP_PUSH_KEY` secret, and approval of the tag and the `production` publish job.

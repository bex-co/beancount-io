# w5 · m18 — Release the `bea` fixes made since 0.5.0

**Worker:** worker1 **Goal:** people who install or upgrade `bea` get the fixes that are only on `main` today **Status:** blocked — see [Blocked](#blocked) (t001, t002 done; t003 waits for w1/779 and w2/m61)

## Blocked

**Blocked 2026-12-28.** t001 and t002 are done and on `main`. Every other task follows t003, the release commit, which cannot start yet.

- **Blocker:** [w1/779](../../../w1/779.md), a crash no release has, is open, and [w2/m61](../../../w2/m61/README.md) is still moving the write checks between files. Both belong to other queues.
- **Unblock:** w1/779 is in `.pm/w1/done/` and w2/m61 is in `.pm/w2/done/`.
- **Who can clear it:** the w1 and w2 workers.
- **Next step once cleared:** `/pm unblock w5/m18`, then look through the `cli/` changes since `0cd1fef4f` for any that need an upgrade step, and do t003.

A second stop follows at t005, where only the owner can decide. These can be answered at any time:

1. Is the version 0.6.0?
2. Is the `BEA_TAP_PUSH_KEY` secret still valid? `gh secret list` showed it neither for the repository nor for the `production` environment on 2026-12-28. Without it a tag run stops before PyPI.
3. May the worker push the tag, and will the owner approve the `production` publish job?

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Make the full CLI suite green again — **DONE** | 20m | — |
| t002 | Check the upgrade steps against the code — **DONE** | 30m | t001 |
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
- **Evidence:** PyPI still serves 0.5.0, published 2026-11-20. Since tag `cli-v0.5.0`, 479 `fix` commits touch `cli/src`; by blame, 266 of them mostly change lines 0.5.0 shipped. Of 11 sampled fixes whose fault was run against the 0.5.0 source, 10 fail there too, for example [w1/745](../../../w1/done/745.md). PyPI counts 354 downloads in the last month, CI and mirrors included.
- **Goal linkage:** **A1 — Agent-native accounting** and **A2 — Frictionless onboarding:** a new user or their agent starts with the `bea` that has these faults fixed.
- **Expected outcome:** someone who runs `bea upgrade` or a first install gets the corrected imports and writes. Within two weeks, PyPI's per-version downloads show the new version ahead of 0.5.0.
- **Why now:** each week adds fixes nobody can install and makes the upgrade larger. Adoption surface is included because the CLI, its release notes and its install steps are what users and agents touch.

## Sequencing

- t001 and t002 can start at once. t003 waits for [w1/779](../../../w1/779.md) and [w2/m61](../../../w2/m61/README.md), which stay in their own queues: do not move or copy them here.
- t005 needs the owner: the version number, the `BEA_TAP_PUSH_KEY` secret, and approval of the tag and the `production` publish job.

## Evidence

- **t001:** the tests were stale, not the code. `82fcf68db` refuses a ledger name that starts with a hyphen, as the service does. `0cd1fef4f` passes the help token as a description instead, and tests the refusal of such a name separately. With the network check broken for help tokens, 8 of the tests fail; with the name rule off, 4 do. `CI full (cli)` run [52248865124](https://github.com/bex-co/beancount-io/actions/runs/52248865124) on `0cd1fef4f` is green. The whole suite ran there, not locally; the static half of `make check-all` ran locally.
- **t002** (`65843bac0`)**:** each step was run on synthetic ledgers with the published 0.5.0 and with a wheel built from `0cd1fef4f`. The five existing steps do what they say; `431444b44` then corrected one piece of advice these runs did not question, to delete `skills/` from the configuration directory. About 340 commands compared on both versions, and a read of the 516 commit titles since the tag, gave five more steps: misread bank files, reports over several currencies, share trades without a cost, report columns and fields, and the login of a self-hosted server.

Changes since 0.5.0 that need no step:

- Most new refusals stop input that was already wrong or had no effect, and the message gives the correction: a budget the report would ignore, a second different balance for one day with `--force` (0.5.0 refused it too, one check later), an unquoted `-t` range, a CSV with two possible date columns, a pad that would hide a wrong sign, and an output path inside a ledger's includes. A CSV mapping that 0.5.0 remembered is still used.
- `cloud git setup` asks before it uses a Git host unrelated to the server. Every shipped deployment serves Git from the server's own host.
- An exact repeat of `add note`, `add event` and similar now reports the existing entry and exits 0. New JSON fields only add to the output.
- Shell completion set up by 0.5.0 keeps working. Running `--install-completion` again only makes the first TAB in a new zsh work.

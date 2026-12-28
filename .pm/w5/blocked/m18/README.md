# w5 · m18 — Release the `bea` fixes made since 0.5.0

**Worker:** worker1 **Goal:** people who install or upgrade `bea` get the fixes that are only on `main` today **Status:** blocked — see [Blocked](#blocked) (t001–t004 done; t005 waits for the owner)

## Blocked

**Blocked 2026-12-28 at t005.** The release commit is on `main` and validated. Nothing is tagged or published.

- **Blocker:** the release cannot reach PyPI without a secret that is missing, and the tag needs the owner's yes:
  1. **Decided 2026-12-28:** the owner confirmed the version is 0.6.0. The release commit already carries it.
  2. The `BEA_TAP_PUSH_KEY` secret is missing: checked 2026-12-28, it is not among the repository, `production` or organization secrets. Without it a tag run stops before PyPI. It has to be the private half of a write deploy key on `bex-co/homebrew-tap`.
  3. May the worker push the tag, and will the owner approve the `production` publish job?
- **Unblock:** `gh secret list --env production` (or the repository list) shows `BEA_TAP_PUSH_KEY`, and the owner says yes to the tag and to approving the publish job.
- **Who can clear it:** the owner.
- **Next step once cleared:** `/pm unblock w5/m18`, then t005. The validated commit is `7dbcac58ec15f721ce4336bd3bb834728123ec65`: tag exactly that one. To ship `cli/` changes that landed after it, look through them for upgrade steps and do t004 again on the newer commit.
- **Until then:** the ledger-check action and its example on `main` name 0.6.0, which PyPI does not have, so someone who copies the example from `main` gets a failed install.

An earlier block, on 2026-12-28, waited for [w1/779](../../../w1/done/779.md) and [w2/m61](../../../w2/done/m61/README.md); `6f6297e13` and `77434a635` cleared it.

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Make the full CLI suite green again — **DONE** | 20m | — |
| t002 | Check the upgrade steps against the code — **DONE** | 30m | t001 |
| t003 | Prepare the release commit — **DONE** | 45m | t002, w1/779, w2/m61 |
| t004 | Validate the exact release artifacts — **DONE** | 40m | t003 |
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

- t001 and t002 can start at once. t003 waits for [w1/779](../../../w1/done/779.md) and [w2/m61](../../../w2/done/m61/README.md), which stay in their own queues: do not move or copy them here.
- t005 needs the owner: the version number, the `BEA_TAP_PUSH_KEY` secret, and approval of the tag and the `production` publish job.

## Evidence

- **t001:** the tests were stale, not the code. `82fcf68db` refuses a ledger name that starts with a hyphen, as the service does. `0cd1fef4f` passes the help token as a description instead, and tests the refusal of such a name separately. With the network check broken for help tokens, 8 of the tests fail; with the name rule off, 4 do. `CI full (cli)` run [52248865124](https://github.com/bex-co/beancount-io/actions/runs/52248865124) on `0cd1fef4f` is green. The whole suite ran there, not locally; the static half of `make check-all` ran locally.
- **t002** (`65843bac0`)**:** each step was run on synthetic ledgers with the published 0.5.0 and with a wheel built from `0cd1fef4f`. The five existing steps do what they say; `431444b44` then corrected one piece of advice these runs did not question, to delete `skills/` from the configuration directory. About 340 commands compared on both versions, and a read of the 516 commit titles since the tag, gave five more steps: misread bank files, reports over several currencies, share trades without a cost, report columns and fields, and the login of a self-hosted server.
- **t003** (`7dbcac58e`)**:** prepared as **0.6.0, a proposed number that the owner has not confirmed**; another number means doing t003 and t004 again. `make -s release-check` prints 0.6.0, and so does the check that a tag runs. The previewed notes open with the ten upgrade steps. What still says 0.5.0 describes that version, or is the commit pin of the ledger-check action, which can only move once the new release has a tagged commit. The recorded write refusals of w2/m61 held bea's version and would have failed at every release; they no longer hold it.

  The `cli/` changes from `0cd1fef4f` to `0aed71f62` need no further step: w2/m61 keeps every answer as it was, w1/779 repairs a fault no release has, and #414 makes `bea treeify` find the account column of a file with Windows line endings.
- **t004:** validated commit **`7dbcac58ec15f721ce4336bd3bb834728123ec65`**.
  - **CI on that commit:** [`CI full (cli)` 52292363112](https://github.com/bex-co/beancount-io/actions/runs/52292363112) and `CI (cli)` 52292364657 are green. So is `CI (cli install)` 52292364523: wheel and sdist on Linux, macOS and Windows, and Homebrew on Linux and macOS.
  - **`make check-all`, locally:** run as its two halves at the same time. The static checks pass. The suite gave 22,864 passed, 3 skipped and 19 failed. All 19 test Ctrl-C or a hangup, and the run had been started with `nohup` in the background, where both signals are ignored. Their seven files, run again with normal signals, pass (135 tests).
  - **Artifacts** from `make release-artifacts`, sha256; the release run builds its own:
    - wheel `e1852173258ad0fecf5cec97dc00fdbc0cfec2a33b499446a4af40c84bedf1d9`
    - sdist `ce3a0ccbf3f07ceda60258e4805563497914a65a46bf800c9e09fb4496c03a82`
  - **Install tests:** `test-install.py` passes on the wheel and on the sdist (93 commands each), and `test-homebrew.sh` on the sdist. `test-install.py` was run from a clean export of the commit. In the checkout it failed all three times: it installs under `cli/tmp`, where a repeat of the same steps stopped because the search for the ledger's root file ran out of budget among old scratch ledgers.
  - **`check_served_routes.py`:** the hosted API serves all 13 routes.
  - **w1/779 repro on the installed wheel:** row 1 is named with its reason, and `--partial` writes row 2 with a gain of 140.00 USD.
  - **[w2/145](../../../w2/done/145.md)** (`--allow-errors` refuses a write that the plain command makes) is not a regression: the published 0.5.0 gives the same answers to its repro. It does not hold up the tag and stays in w2.

Changes since 0.5.0 that need no step:

- Most new refusals stop input that was already wrong or had no effect, and the message gives the correction: a budget the report would ignore, a second different balance for one day with `--force` (0.5.0 refused it too, one check later), an unquoted `-t` range, a CSV with two possible date columns, a pad that would hide a wrong sign, and an output path inside a ledger's includes. A CSV mapping that 0.5.0 remembered is still used.
- `cloud git setup` asks before it uses a Git host unrelated to the server. Every shipped deployment serves Git from the server's own host.
- An exact repeat of `add note`, `add event` and similar now reports the existing entry and exits 0. New JSON fields only add to the output.
- Shell completion set up by 0.5.0 keeps working. Running `--install-completion` again only makes the first TAB in a new zsh work.

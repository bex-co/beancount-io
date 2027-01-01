# w5 · m18 — Release the `bea` fixes made since 0.5.0

**Worker:** worker1 **Goal:** people who install or upgrade `bea` get the fixes that are only on `main` today **Status:** done

## Released

**0.6.0 was published on 2027-01-01** from `e6fbe7891` (tag `cli-v0.6.0`): [PyPI](https://pypi.org/project/beancount-io/0.6.0/), [GitHub Release](https://github.com/bex-co/beancount-io/releases/tag/cli-v0.6.0) and `bex-co/homebrew-tap`.

It was blocked from 2026-12-28 to 2027-01-01 at t005: the `BEA_TAP_PUSH_KEY` secret was missing, and the tag and the publish job needed the owner's yes. The owner had confirmed the version, 0.6.0, on 2026-12-28. On 2027-01-01 a new write deploy key for the tap went into the `production` environment, and the owner approved the publish job. The tag is on a later commit than `7dbcac58e`, which t004 validated first; the new one was validated the same way. An earlier block, on 2026-12-28, waited for [w1/779](../../../w1/done/779.md) and [w2/m61](../../../w2/done/m61/README.md); `6f6297e13` and `77434a635` cleared it.

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Make the full CLI suite green again — **DONE** | 20m | — |
| t002 | Check the upgrade steps against the code — **DONE** | 30m | t001 |
| t003 | Prepare the release commit — **DONE** | 45m | t002, w1/779, w2/m61 |
| t004 | Validate the exact release artifacts — **DONE** | 40m | t003 |
| t005 | Publish, and check both public channels (owner approves) — **DONE** | 30m | t004 |
| t006 | Adoption surface — **DONE** | 20m | t005 |
| t007 | Simplify — **DONE** | 15m | t006 |
| t008 | Test coverage — **DONE** | 25m | t006, t007 |
| t009 | Closeout — **DONE** | 10m | t008 |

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
- **t005:** [release run 53085064750](https://github.com/bex-co/beancount-io/actions/runs/53085064750) on `e6fbe7891` is green, with its post-publication installs: PyPI on Linux, macOS and Windows, Homebrew on Linux and macOS. So are `CI full (cli)` 52872002350 and `CI (cli)` 52864995102 on that commit.
  - **One set of files.** PyPI, the GitHub Release and a separate local build of the commit have the same sha256: wheel `fa033faaeae3b105fe525512c2d047f278b9a9e30b736bd6e7acf83f5e5f4682`, sdist `daf93badd31dc4505bb497524e49db548fc9e0264c5a610ea1eef6fad726c09b`. `Formula/bea.rb` pins that sdist.
  - **Installed from public PyPI** in isolated folders on macOS arm64, as a wheel, as an sdist, and over an installed 0.5.0: the released `smoke-installed.py` passes each time (93 commands).
  - The GitHub Release opens with the upgrade steps.
  - Known in this release and fixed after it: [w1/799](../../../w1/done/799.md) to [w1/806](../../../w1/done/806.md), of which [w1/803](../../../w1/done/803.md) can show a wrong gain. 0.5.0 has that one too.
- **t006:** the ledger-check example and its guide pin the commit of `cli-v0.6.0`. The action's own commands, run with the published 0.6.0 and uv 0.12.15, give the exits in the guide's table. The README's install and upgrade steps work as written; `bea upgrade` on an install with an exact pin (`beancount-io==0.5.0`) changes nothing and passes on uv's advice to run `uv tool install beancount-io@latest`. No page recommends `bea ask`. `skills/beancount-ask` still names it, to say that questions about it are not for that skill. That sentence stays: taking it out needs the paid routing run, and people on 0.5.0 still have the command.
- **t007:** read through the milestone's changes, by hand and without `/simplify`: version numbers, guides and tests. Nothing to simplify.
- **t008:** each file that carries the version was set back to 0.5.0 in a copy, one at a time, and a check failed each time. `ledger-check.md` was the only one that nothing read; `test_guide_names_the_same_release_and_pin_as_the_example` now does. `uv sync --locked` covers `uv.lock`, and `make docs-check` covers `REFERENCE.md`. The tests of t001 and w1/779 are in the suite.

Changes since 0.5.0 that need no step:

- Most new refusals stop input that was already wrong or had no effect, and the message gives the correction: a budget the report would ignore, a second different balance for one day with `--force` (0.5.0 refused it too, one check later), an unquoted `-t` range, a CSV with two possible date columns, a pad that would hide a wrong sign, and an output path inside a ledger's includes. A CSV mapping that 0.5.0 remembered is still used.
- `cloud git setup` asks before it uses a Git host unrelated to the server. Every shipped deployment serves Git from the server's own host.
- An exact repeat of `add note`, `add event` and similar now reports the existing entry and exits 0. New JSON fields only add to the output.
- Shell completion set up by 0.5.0 keeps working. Running `--install-completion` again only makes the first TAB in a new zsh work.

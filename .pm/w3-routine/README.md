# w3-routine — General adoption worker queue (worker3)

**Worker:** worker3 — general-purpose adoption worker; accepts the next highest-impact milestone across packages, topics, and A1/A2/A3 rather than owning a permanent specialty. Existing milestones retain their historical order and source.

## Milestones

- [x] **m34** — Preserve decimal amounts in native multi-posting drafts (6 tasks) ← from native QA 2026-09-11

- [x] **m1** — [Budget read-only: Home panel + /budget page](./done/m1/README.md) (13 tasks) ← from budget-on-mobile PM spec 2026-08-09
- [x] **m2** — [Budget management: add, update, delete from mobile](./done/m2/README.md) (9 tasks) ← from budget-on-mobile PM spec 2026-08-09 — sequenced after m1
- [x] **m3** — Budget localization & analytics-driven iteration (7 tasks) ← from budget-on-mobile PM spec 2026-08-09 — sequenced after m2
- [x] **m4** — Beancount MCP endpoint: make it connectable and keep it conformant (7 tasks) ← from `backend-cluster/backend-v2/docs/ADR0007-mcp-surface.md`
- [x] **m5** — Surface parity groundwork: honest counts and the MCP resource layer (8 tasks) ← from `backend-cluster/backend-v2/docs/ADR0008-surface-parity.md`
- [x] **m6** — Port the ledger vocabulary reads to REST and MCP together (7 tasks) ← from `backend-cluster/backend-v2/docs/ADR0008-surface-parity.md`
- [x] **m7** — Port the report and journal reads to REST and MCP (8 tasks) ← from `backend-cluster/backend-v2/docs/ADR0008-surface-parity.md`
- [x] **m8** — Port the bank-import family to REST and MCP (8 tasks) ← from `backend-cluster/backend-v2/docs/ADR0008-surface-parity.md`
- [x] **m9** — Restore defense in depth on the Plaid services (5 tasks) ← prerequisite of m8, found in w3-routine/m8/t001
- [x] **m10** — Dashboard personal access tokens: create, verify, and document the API-key path (7 tasks) ← direct user request, 2026-08-29
- [x] **m11** — Reliable entry context for public-ledger readers (7 tasks) ← dashboard QA, 2026-09-07
- [x] **m12** — Execute and restore the BQL query shown in the editor (6 tasks) ← dashboard QA, 2026-09-07
- [x] **m13** — Make account journal filters affect the returned entries (8 tasks) ← repeated dashboard QA, 2026-09-07
- [x] **m14** — Make Statistics postings counts honor the active filters (8 tasks) ← repeated dashboard QA, 2026-09-08
- [x] **m15** — Keep ledger filters consistent with navigation and history (7 tasks) ← repeated dashboard QA, 2026-09-08
- [x] **m16** — Preserve parent-account postings in Cash Flow (6 tasks) ← repeated dashboard QA, 2026-09-08
- [x] **m17** — Make commit file links reach deferred and virtualized diffs (6 tasks) ← repeated dashboard QA, 2026-09-08
- [x] **m18** — Keep lot reductions from replacing current market prices (7 tasks) ← repeated dashboard QA, 2026-09-08 — **ABANDONED** 2026-09-10, blocked on an upstream engine fix that does not exist; carried forward as [113](./blocked/113.md)
- [x] **m19** — Keep import values valid from parsing through configuration (8 tasks) ← promoted038 and repeated dashboard QA, 2026-09-08
- [x] **m20** — Expose reporting filters on Cash Flow and narrow layouts (7 tasks) ← promoted004 and repeated dashboard QA, 2026-09-08
- [x] **m21** — Continue profile social lists beyond the first page (7 tasks) ← repeated dashboard QA, 2026-09-08
- [x] **m22** — Localize relative timestamps and date calendars (8 tasks) ← repeated dashboard QA, 2026-09-08
- [x] **m23** — Restore focus after Journal, Budget and Account dialogs (8 tasks) ← promoted050 and repeated dashboard QA, 2026-09-08
- [x] **m24** — Keep typed dates consistent with submitted entries (6 tasks) ← repeated dashboard QA, 2026-09-08
- [x] **m25** — Preserve table structure while keeping row actions accessible (6 tasks) ← repeated dashboard QA, 2026-09-08
- [x] **m26** — Prepare complete transaction amounts from eligible postings (6 tasks) ← promoted067 and repeated dashboard QA, 2026-09-08
- [x] **m27** — Preserve explicit amounts when a posting omits currency (6 tasks) ← repeated dashboard QA and verified upstream fix, 2026-09-08
- [x] **m28** — Keep BQL values connected to their columns (6 tasks) ← promoted028 and repeated dashboard QA, 2026-09-08
- [x] **m29** — Protect file drafts during navigation and cancellation (6 tasks) ← promoted041 and repeated dashboard QA, 2026-09-08

- [x] **m30** — Apply shared account filters to account-journal reads (8 tasks) ← continuous dashboard QA, 2026-09-11

- [x] **m31** — Complete the Entry Context keyboard journey (6 tasks) ← continuous dashboard QA,2026-09-11

- [x] **m32** — Expose statement hierarchy tables to assistive technology (6 tasks) ← continuous dashboard QA,2026-09-11

- [x] **m33** — Preserve import configuration across Back (6 tasks) ← continuous dashboard QA,2026-09-11

- [x] **m35** — Keep report results and exports tied to their completed request (8 tasks) ← promoted129 and pending-conversion QA; extended 2026-09-12 with the ledger-switch case (t008)

- [x] **m36** — Reject lossy CSV amount conversions before import (6 tasks) ← residual m19 validation boundary, dashboard QA2026-09-11

- [x] **m37** — Render BQL inventory results as amounts, not raw JSON (7 tasks) ← continuous dashboard QA, 2026-09-12

- [x] **m38** — Give Accounts and Budget the head metadata every other ledger route has (6 tasks) ← continuous dashboard QA, 2026-09-12

- [x] **m39** — Make the primary sidebar a navigation landmark and let keyboard users skip it (6 tasks) ← continuous dashboard QA, 2026-09-12

- [x] **m40** — Make the account journal's "Units" column mean units (6 tasks) ← continuous dashboard QA, 2026-09-12

- [x] **m41** — Confirm before deleting a transaction (6 tasks) ← continuous dashboard QA, 2026-09-12

- [x] **m42** — Accept dates in the user's own date order (6 tasks) ← continuous dashboard QA, 2026-09-12

- [x] **m44** — One introspection endpoint for all three credential kinds (10 tasks) ← direct user request, 2026-09-18

- [x] **m45** — Keep generated import identities exact across amounts and currencies (6 tasks) ← continuous CLI QA, 2026-09-21

- [x] **m46** — [Harden REST v1 ledger path params (validate + encode + fail-closed)](./done/m46/README.md) (8 tasks) ← continuous CLI QA, 2026-09-26

- [x] **m47** — Make `bea format --in-place` a locked, atomic write (6 tasks) ← continuous CLI QA, 2026-09-26; consolidates notes 434 + 435

- [x] **m48** — Refuse output destinations that would destroy files the command was not given (6 tasks) ← continuous CLI QA, 2026-09-26; consolidates notes 431 + 436

- [x] **m49** — Write the money the user asked for (8 tasks) ← continuous CLI QA, 2026-09-25/26; consolidates notes 414 + 416 + 421 + 424 + 430

- [x] **m50** — Make the `ask` consent surface honest and its session survivable (9 tasks) ← continuous CLI QA, 2026-09-26; consolidates notes 451 + 452 + 449 (which absorbed 453) + 454

- [x] **m51** — Answer from bounded, unambiguous query results (9 tasks) ← continuous CLI QA, 2026-09-26; consolidates notes 447 + 455 + 448 + the CLI half of 446

- [x] **m52** — [Make Ask-AI proxy limits and failures truthful](./done/m52/README.md) (7 tasks) ← promoted 446

- [x] **m53** — [Ledger creation: setup specification, catalog, and builder across hosted surfaces and `bea init`](./done/m53/README.md) (9 tasks) ← `/pm-brainstorm w3-routine` 2026-10-20 candidate 1, from PRFAQ001 + ADR021

- [x] **m54** — [Ledger creation: staged creation flow on dashboard and mobile](./done/m54/README.md) (7 tasks) ← `/pm-brainstorm w3-routine` 2026-10-20 candidate 2, from PRFAQ001 + ADR021 — sequenced after m53

- [x] **m55** — [`beancount-roll-forward`: explain how a balance-sheet account moved](./done/m55/README.md) (6 tasks) ← `/pm-brainstorm w3-routine` 2026-10-20 candidate 3, from ADR020 P1

- [x] **m56** — [Variance explanation in `beancount-ask`, reused by `beancount-close`](./done/m56/README.md) (6 tasks) ← `/pm-brainstorm w3-routine` 2026-10-20 candidate 4, from ADR020 P1

- [x] **m57** — [`beancount-accruals`: supported accrual drafts with explicit period policy](./done/m57/README.md) (7 tasks) ← `/pm-brainstorm w3-routine` 2026-10-20 candidate 5, from ADR020 P1 — sequenced after m55, m56

- [x] **m59** — [Ledger creation: personal modules in the setup specification, builder, and CLI](./done/m59/README.md) (8 tasks) ← PRFAQ001 §3–§5 + Appendix A.9 and ADR021, modules adopted 2026-10-27 — sequenced after m53, before the flow rework in 649

- [x] **m60** — [Ledger creation: the two-step flow with modules and the ADR026 currency suggestion](./done/m60/README.md) (9 tasks) ← promoted from 649 (PRFAQ001 §3, ADR021 revision 2026-10-27, ADR026 phase 3) — sequenced after m59

- [x] **m61** — [Retry-safe entry writes: one `requestId` contract across REST, GraphQL, and MCP](./done/m61/README.md) (8 tasks) ← promoted 003 (owner decision 2026-11-02)

- [x] **m62** — [Ledger creation: a prefilled Currency field, backward compatible](./done/m62/README.md) (7 tasks) ← user request via /pmx, 2026-11-12; user routed to w3-routine

- [x] **m68** — [Git over HTTPS: personal access tokens instead of the account password](./done/m68/README.md) (7 tasks) ← user request via /pmx, 2026-11-15; user routed to w3-routine

- [x] **m69** — [Commodities honours the Time filter on every surface](./done/m69/README.md) (7 tasks) ← promoted 683 (routine `dashboard-qa` 2026-12-06)

- [x] **m70** — [A profile's ledgers: search, sort and pages from the server, on every surface](./done/m70/README.md) (7 tasks) ← promoted 667 (routine `dashboard-qa` follow-up 2026-12-04, unblocked 2026-12-09 by w5/1236)

## Inbox

- [650](./done/650.md) — Saving a file shows "Out of date — click to refresh" for the user's own write (≤1h) ← user report 2026-11-01 — **done** 2026-11-01 (`2ef426039`)
- [648](./done/648.md) — Fix the web Starter copy promising an example transaction and rename the create button from Save (≤1h) ← `/pm-brainstorm w3-routine` 2026-10-20 candidate 7, from ADR021 — **done** 2026-10-20 (`2f11faa72`)

## Dropped

- ~~**667**~~ — A public profile's ledger sort and search see only the 50 ledgers the API returns — dropped 2026-12-09: promotion completed; carried as [m70](./done/m70/README.md) with its full record in `source-667.md`.
- ~~**683**~~ — The Commodities page ignores the Time filter, and its price read accepts no time window on any surface — dropped 2026-12-06: promotion completed; carried as [m69](./done/m69/README.md) with its full record in `source-683.md`.
- ~~**668**~~ — Check whether Bank Sync's transaction filter cuts long bank or account names mid-letter — dropped 2026-12-04: it reproduces, and it duplicates the shared `SelectTrigger` fix in w5/1410, whose Blast radius already names this caller. The bank filter (`TransactionFilterSelect`, `w-45`) passes nothing to `SelectValue`, so it gets the shared rule: in headless Chromium, "American Express Bank" reads "American Express Ba", cut mid-letter (130px of value box for 152px of text, `display: flex`, `text-overflow: clip`). With the value made a truncating block as w5/1410 proposes, the same trigger reads "American Express …", so no change of its own is needed; the dropdown already lists full names. The account filter (`TransactionMultiFilterSelect`) is a `Button` with a `truncate` span and already ends in "…".
- ~~**666**~~ — Triage: ledger-card initials on profile pages fall just under 4.5:1 contrast — dropped 2026-12-04: the initials are decorative, so the text-contrast rule does not apply (WCAG 1.4.3 exempts pure decoration). Their badge is `aria-hidden="true"` in `dashboard/src/features/user-profile/components/repository-list-item.tsx` (since `5855c32a6`, so the deployed build has it too), and the same card shows the ledger name as its heading text, which also names the link.
- ~~**665**~~ — Triage: the Events search does not match the dates it shows — dropped 2026-12-04: matching dates is not the dashboard's search convention. No other list search matches its displayed date: Journal has no local text search (its topbar filter takes tags and payees, dates go in the separate Time field), Documents filters by account only, there is no Notes page, and the Plaid review and import mapping tables show a date column but match only name/merchant or description/payee. Events already takes the topbar Time filter (`events` in `dashboard/src/common/components/ledger-layout/ledger-filter-pages.ts`), which narrows the list to a year such as `2016`.
- ~~**m58**~~ — Reconciliation exception register in `beancount-reconcile`, summarized by `beancount-close` — dropped 2026-11-14: the owner cleared every pending w3-routine milestone; ADR020's exception register is unscheduled again.
- ~~**m63**~~ — List the local `bea mcp` server on the official MCP Registry — dropped 2026-11-14: the owner removed `bea mcp` from the CLI (no evidence of use; coding agents call `bea` directly).
- ~~**m64**~~ — Give the local `bea mcp` server resources and read-only prompts — dropped 2026-11-14: same reason as m63.
- ~~**m65**~~ — Add a read-only review reference to `beancount-report-pack` — dropped 2026-11-14: the owner cleared every pending w3-routine milestone; ADR020's `beancount-report-review` stays unscheduled.
- ~~**m66**~~ — `beancount-investor-update` — dropped 2026-11-14: the owner cleared every pending w3-routine milestone; ADR020's candidate stays unscheduled.
- ~~**m67**~~ — Port the CLI to typer 0.29 and lift the version cap — dropped 2026-11-14: the owner cleared every pending w3-routine milestone; [w1/241](../w1/blocked/241.md) returns to blocked.
- ~~**003**~~ — Bulk entry writes are not retry-safe after a false timeout — dropped 2026-11-03: promotion completed; carried as [m61](./done/m61/README.md) with its full record in `source-003.md`.

- ~~**649**~~ — Rework the shipped creation flow to the 2026-10-27 design — dropped 2026-11-01: promotion completed; the work shipped as [m60](./done/m60/README.md).
- ~~**446**~~ — Ask-AI quota/cap mismatch — superseded 2026-10-02 by [m52](./done/m52/README.md); the complete evidence is retained in its source note, and m52 shipped 2026-11-02: refusals name the account monthly quota or shared service capacity.

- ~~**439**~~ — `--offline` with no cached revision reports the cause as `None` — dropped 2026-09-26: not a separate defect. Same six lines of `cli/src/bea_engine/managed_load.py` (~399–405) as [433](./done/433.md), which now carries both symptoms and the full record; one fix covers both.
- ~~**453**~~ — One server-side failure ends the whole `bea ask` session — dropped 2026-09-26: not a separate defect. Same five lines of `cli/src/cli/ask/repl.py` (225–233) as [449](./done/449.md), which now carries both triggers and the full record; both notes already said they belonged in one pass.

## Blocked

Blocked milestones and inbox notes live under [`blocked/`](./blocked/) with their reason and **Unblock:** condition; they keep their IDs and return to the open tree when work can resume.

- [113](./blocked/113.md) — Lot reductions replace current market prices — **blocked:** upstream `@rustledger/wasm` 0.25.0 (2026-12-06) still prices cost-only reductions at lot cost; vendoring forbidden.

- [x] **m43** — Open shared native transaction links in a browser (6 tasks) ← native QA Sep13
- [484](./blocked/484.md) — Remove production verification probes from the public `open_ledger/example` showcase — **blocked:** runbook done; deleting the two files needs write access to `open_ledger/example` (the QA account is pull-only)
- [656](./blocked/656.md) — Six legacy dashboard alias paths 404 on the website instead of redirecting — **blocked:** the hosted edge routes them to the website; needs an edge or website routing change, or an owner decision to retire the aliases
- [645](./blocked/645.md) — Creating a pull request fails with an opaque "Gitea 500" — **blocked:** the main-only branch policy refuses the `pr-patch-*` branch; owner kept the policy 2026-11-02 (w23-routine/m17 dropped)
- [662](./blocked/662.md) — The dashboard's Query CSV hides an amount's minus sign behind an apostrophe; the CLI keeps it (30–60m once decided) ← routine `dashboard-qa` follow-up 2026-12-03 — **blocked:** the owner must pick the rule for amount cells (keep the sign, keep the apostrophe and explain it, or split number and currency); none is on record
- [663](./blocked/663.md) — Audit production for public ledgers whose owner has no Beancount.io account (30–60m for the operator) ← routine `dashboard-qa` follow-up 2026-12-04 — **blocked:** needs production Gitea and backend-v2 database access, which this repository lacks and no admin route or script provides; waits on the operator to run the audit and record the outcome without names
- [696](./blocked/696.md) — Check m70 on production, then remove the profile Ledgers tab's deploy-order fallback (≤1h after deploy) ← m70 closeout follow-up 2026-12-10 — **blocked:** production does not serve `getUserRepositories` yet; waits on the owner deploying backend-v2 and the dashboard
- [697](./blocked/697.md) — Mobile receipt capture books a foreign receipt in the ledger's currency (≤1h once unblocked) ← routine `dashboard-qa` follow-up 2026-12-10 — **blocked:** needs `ReceiptParseResult.currency` from w5/1638

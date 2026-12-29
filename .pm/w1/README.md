# w1 — General adoption worker queue (worker1)

**Worker:** worker1 — general-purpose adoption worker; accepts the next highest-impact milestone across packages, topics, and A1/A2/A3 rather than owning a permanent specialty. Existing milestones retain their historical order and source.

## Milestones

Milestones m1–m23 are complete; no pending ADR014 follow-up milestones remain from that run. The block m23–m27 and m29 was materialized on 2026-09-16 from `/pm-brainstorm for w1`: five of them absorb the 2026-09-15/16 continuous CLI QA sweep by shared root cause rather than one note at a time, and m29 carries promoted work from w2/027. m23–m27 and m29 have shipped. There is no m28 — see `## Dropped`. The block m30–m34 plus note [170](./done/170.md) was materialized on 2026-10-06 from `/pm-brainstorm for w1`: it implements [ADR 019](../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md) D2–D9, the technical prerequisites for curated MCP directory listings (Claude, ChatGPT, Muse).

**Suggested order:** m30 → m31 → m34, with m32, m33, and note 170 in parallel. ADR 019 requires D3 and D4 (m30) before D6 (m31): enabling CIMD first breaks Claude Code's sign-in. m34 drives real hosts and needs m30, m31, and m33 on production. Every milestone's production checks wait on an operator deploy of backend-v2 (and dashboard for m30).

m39–m40 were materialized on 2026-10-18 from [PRFAQ005](../../docs/prfaqs/PRFAQ005-plan-changes-and-yearly-billing.md) stages 1–2, at the user's request. They are the in-product half of the plan-change experience; the marketing pricing page's half is served and tracked outside this repository.

- **The pricing page must not break.** `beancount.io/pricing` already checks out against this backend, so both milestones keep everything it relies on working until it changes: `createSubscriptionSession` and every price it sells (including the $99.99 Premium yearly price), `subscriptionStatus.hasActiveSubscription`, `/settings/general` as its "Manage subscription" destination, and the sign-up `next` round trip.
- **Suggested order:** m39 → m40, after m38's top-priority directory work. m40/t003 and t004 can start alongside m39.
- **Stripe operator work:** the worker has had live Stripe access through the CLI since 2026-10-18 and did m39/t004 itself. That included the 100%-off production coupons for the QA payment tests (m39/t015, m40/t014).
- **Production payment tests:** by user decision on 2026-10-18, each milestone ends with a real payment test in production. It uses the QA account from `beancount-io/.env` and two 100%-off coupons, before closeout.
- **Not on the board:** PRFAQ005's stage 3, its growth experiments, waits for four weeks of stage 1–2 metrics.

m42–m45 and note [238](./done/238.md) were materialized on 2026-11-13 from `/pm-brainstorm for w1` items 1–5, routed by the user via `/pmx`. m43, m44 and m45 carry the three write primitives [228](./done/228.md) left undecided (account rename, an atomic move between files, bulk source reads), so that note is resolved. **Suggested order:** m42 and note 238 are independent of the rest; m44 before m45. The hosted checks in m43/t006 and m45/t005 passed on 2026-12-20, after [w23-routine/242](../w23-routine/done/242.md) fixed `revertCommit` in production (resolved 2026-12-14).

m46–m48 were materialized on 2026-11-14 from `/pm-brainstorm for w1` items 1, 3 and 5, routed by the user via `/pmx`. They implement [ADR029](../../docs/adrs/ADR029-deploy-self-hosting-contract.md) Decisions 3 (first half), 4 and 5: self-hosted stacks stop pointing ledgers at beancount.io's Git host, say the truth when they cannot send mail, and report missing operator setup in one shape. Each is verifiable on `deploy/docker-mac/` with no hosted deploy. **Not on the board:** cloning over HTTPS when SSH is not served (ADR029 D3, second half) conflicts on its face with `DO_NOT_DO.md`'s "No hosted-ledger export without SSH setup" and waits for the owner. **Suggested order:** independent; m46 first.

### Open

- [x] **m46** — [Ledger clone addresses come from the deployment, never beancount.io](./done/m46/README.md) (8 tasks) ← user request via /pmx, 2026-11-14 (`/pm-brainstorm for w1` item 1, ADR029 D3); user routed to w1
- [x] **m47** — [A mail-less self-hosted stack says so on forgot-password, and the operator has a tested way to restore access](./done/m47/README.md) (8 tasks) ← user request via /pmx, 2026-11-14 (`/pm-brainstorm for w1` item 3, ADR029 D4); user routed to w1
- [x] **m48** — ["The operator has not set this up" fails one way on REST, GraphQL and MCP](./done/m48/README.md) (8 tasks) ← user request via /pmx, 2026-11-14 (`/pm-brainstorm for w1` item 5, ADR029 D5); user routed to w1
- [x] **m49** — [A period's income and expenses have one value, whatever the interval](./done/m49/README.md) (7 tasks) ← promoted from inbox note w1/336 (routine cli-qa, 2026-11-20): the income statement valued flows at the as-of rate in the headline and at each interval's rate in the rows
- [x] **m50** — [A batch recategorization costs one ledger load, not one per row](./done/m50/README.md) (6 tasks) ← promoted from inbox note w1/374 (routine cli-qa, 2026-11-23): `bea update transactions` reloaded the ledger once per row when one row was rejected (134 s against 11 s for 500 rows) and rescanned and rediffed the whole ledger per row
- [x] **m51** — [Ledger pages respond sooner after they appear on a phone connection](./done/m51/README.md) (10 tasks) ← `/pm-brainstorm performance optimization` 2026-12-13, candidate 1 (dashboard-qa w5/1437–1440, 1585, 1586: on Fast 3G + 4× CPU, ledger pages accept a click 6.5–7.3 s after they are drawn); user routed to w1 via `/pm`, 2026-12-14
- [x] **m42** — [Bring an existing Beancount ledger to `bea` and a coding agent](./done/m42/README.md) (10 tasks) ← user request via /pmx, 2026-11-13 (`/pm-brainstorm for w1` item 1); user routed to w1
- [x] **m43** — [Rename an account across a hosted ledger in one previewed commit](./done/m43/README.md) (10 tasks) ← user request via /pmx, 2026-11-13 (`/pm-brainstorm for w1` item 2, from [228](./done/228.md)); user routed to w1
- [x] **m44** — [List entries with their source text in one call](./done/m44/README.md) (7 tasks) ← user request via /pmx, 2026-11-13 (`/pm-brainstorm for w1` item 3, from [228](./done/228.md)); user routed to w1
- [x] **m45** — [Move entries to another file in one atomic commit](./done/m45/README.md) (9 tasks) ← user request via /pmx, 2026-11-13 (`/pm-brainstorm for w1` item 4, from [228](./done/228.md)); user routed to w1
- [x] **m41** — [Saving a file answers as soon as the write lands](./done/m41/README.md) (8 tasks) ← user report 2026-11-02: saving `main.bean` takes 5–10s; measured about 2s, gated on a serial `GetLedgerErrors` and two extra whole-file transfers
- [x] **m38** — [One MCP tool per operation, so the ChatGPT app directory accepts every tool](./done/m38/README.md) (11 tasks) ← OpenAI Plugins dashboard scan 2026-10-18: seven grouped tools flagged for operations "not individually exposed"; reverses ADR 0008 D3 — **top priority** (directory listing)
- [x] **m39** — [Reach yearly billing from inside the product](./done/m39/README.md) (14 tasks) ← PRFAQ005 stage 1, user request 2026-10-17: server-side change preview, charging at the previewed amount, in-place bank authentication, a Billing tab with "Pay yearly", the Checkout confirmation and the $143.88 Premium yearly price, without breaking the pricing page's checkout
- [x] **m40** — [Downgrade, switch to monthly and survive a failed renewal without losing paid time](./done/m40/README.md) (14 tasks) ← PRFAQ005 stage 2, user request 2026-10-17: scheduled downgrades with undo, the cancel sheet, paid limits while past due, the ledger-count and collaborator-limit fixes; after m39
- [ ] **m37** — [Retire the Stripe test tenant and resolve each paid plan from its own subscription](./blocked/m37/README.md) (11 tasks) ← user request 2026-10-17; remove the built-in test billing tenant, correct tier/customer binding and renewal-cache writes, backfill existing users, and verify dashboard/CLI quotas — **blocked:** code shipped/deployed; t011 needs a verified production execution entry for the actual cohort repair
- [x] **m36** — [Trim the MCP surface to what the Claude and ChatGPT directories accept](./done/m36/README.md) (10 tasks) ← user decision 2026-10-09: a public listing in Claude's and ChatGPT's directories outranks every other goal; ADR 019 follow-up — **top priority**
- [x] **m30** — [Every named MCP host can register and reach a consent page that says who is asking](./done/m30/README.md) (11 tasks) ← `/pm-brainstorm for w1` 2026-10-06 item 1; ADR 019 D3 + D4 + D8
- [x] **m31** — [Advertise CIMD so Claude and ChatGPT identify themselves without registering](./done/m31/README.md) (8 tasks) ← `/pm-brainstorm for w1` 2026-10-06 item 2; ADR 019 D6, after m30
- [x] **m32** — [A connector stays connected while it is used](./done/m32/README.md) (9 tasks) ← `/pm-brainstorm for w1` 2026-10-06 item 3; ADR 019 D5
- [x] **m33** — [Tools-only hosts can finish the bank flow and key management](./done/m33/README.md) (10 tasks) ← `/pm-brainstorm for w1` 2026-10-06 item 4; ADR 019 D7 + D2
- [ ] **m34** — [Drive every named host through a real sign-in on the hosted endpoint](./blocked/m34/README.md) (8 tasks) ← `/pm-brainstorm for w1` 2026-10-06 item 6; after m30, m31, m33 are on production — **blocked:** the deploy landed (2026-10-08); needs the user for browser consent with each host account
- [x] **m35** — [Verify and resolve the review findings on the ADR 019 work](./done/m35/README.md) (12 tasks) ← code review of `main` 2026-10-07 (w1/m30–m33); each finding is verified, then fixed or abandoned with evidence
- [x] **m25** — [Every failure is a JSON envelope, and empty inputs are errors](./done/m25/README.md) (9 tasks) ← `/pm-brainstorm for w1` 2026-09-16 item 3; absorbs 24 CLI QA notes from w3-routine plus w5/004
- [x] **m26** — [Ledgers survive Windows editors and Unicode](./done/m26/README.md) (9 tasks) ← `/pm-brainstorm for w1` 2026-09-16 item 4; absorbs 9 CLI QA notes from w3-routine
- [x] **m27** — [Amounts are exact on the way in and out](./done/m27/README.md) (10 tasks) ← `/pm-brainstorm for w1` 2026-09-16 item 5; absorbs 10 CLI QA notes from w3-routine
- [x] **m29** — [`bea` resolves managed price includes locally](./done/m29/README.md) (10 tasks) ← promoted [w2/027](../w2/done/027.md); ADR 015 + PRFAQ002

## Dropped

- ~~**544**~~ — `bea import` books every purchase backwards from a card CSV that lists purchases as positive (Discover, Amex, Apple Card), with no hint — dropped 2026-12-28: the owner approved option (b), a hint, in `bea` and in the dashboard; promoted to [w32/002](../w32/002.md) and [w32/003](../w32/003.md) via `/pmx`. Full text at `32823c8b2`.

- ~~**560**~~ — `bea import` drops an unmapped Fee column without a word, so the account drifts from the bank's balance by every fee — dropped 2026-12-28: the owner approved option (b), a note and no new field; promoted to [w32/004](../w32/004.md) via `/pmx`, which gives the note only where the file's balance proves the fee was left out. Full text at `32823c8b2`.

- ~~**599**~~ — `bea report cash-flow` reports legs in commodities no cash account holds (`VACHR`, `IRAUSD`) as cash flows — dropped 2026-12-15: duplicates [blocked/584](./blocked/584.md), which waits on the same owner decision with the same two options, (a) report only the legs in a currency the transaction's cash legs move, on both surfaces, or (b) keep every leg of a cash-touching transaction and say so, for the same cause (`_cash_flow` in `cli/src/bea_engine/report.py`; `cashActivityFilter` on the dashboard). Reproduced unchanged at `f2bb758cb`: the `bea example` ledger's `-t 2024` prints `Total operating: -18,500.00 IRAUSD  44,728.57 USD  130 VACHR`. One detail 584 does not name: under (b), the report header "Row amounts are cash impact" (`cli/src/cli/commands/report.py`) needs the same rewording as `cli/docs/USAGE.md`.

- ~~**178**~~ — Give the server-side `purchase` its traffic source — dropped 2026-10-20: purchases are recorded in the browser, which carries the traffic source natively, and the server-side reporter is retired ([w2/m54](../w2/blocked/m54/README.md)).

- ~~**m28**~~ — Read-after-delete consistency for hosted slice deletes — dropped 2026-09-16: proposed by `/pm-brainstorm for w1` as a promotion of `w1/033`, but never materialized as open work. Triage the same day established that every layer of the delete path in this monorepo already applies synchronously — backend-v2 awaits the ledger-service call, the ledger service awaits a Gitea CAS commit with bounded retry, reads resolve live HEAD per load, and backend-v2 caches no journal or context read — so there is no async-apply code here to fix and no in-monorepo change can be proven against the acceptance. The work is still wanted and waits with its full record and **Unblock:** condition at [blocked/033](./blocked/033.md), which needs hosted diagnosis naming the lagging layer. Promoting it into a milestone would have duplicated that note and put unbuildable work in the open tree.

### Complete

- [x] **m24** — [Bank CSVs import as exported: delimiters, amounts, encodings, IDs](./done/m24/README.md) (12 tasks) ← `/pm-brainstorm for w1` 2026-09-16 item 2; absorbs 15 CLI QA notes from w3-routine plus w5/003
- [x] **m23** — [Exit status tells the truth: no success without the effect](./done/m23/README.md) (11 tasks) ← `/pm-brainstorm for w1` 2026-09-16 item 1; absorbs 24 CLI QA notes from w3-routine
- [x] **m22** — [Fix published CLI exports, native help, and shell output reset](./done/m22/README.md) (7 tasks) ← published 0.2.0 QA, 2026-09-12; user routed to w1

- [x] **m19** — [Independent Beancount engine and complete bea command parity](./done/m19/README.md) (23 tasks) ← ADR014 replan, 2026-09-11; license resolution, complete engine separation, and installed-artifact proof
- [x] **m20** — [Optional accounting tools in the independent engine](./done/m20/README.md) (8 tasks) ← ADR014 replan, 2026-09-11; after m19; optional tools stay in the engine
- [x] **m21** — [Ledger skills follow the one-install engine design](./done/m21/README.md) (8 tasks) ← ADR014 replan, 2026-09-11; after m20; follow-up to completed m18

- [x] **m1** — Ask-page quick wins: focus, preset questions, stop & retry (9 tasks) ← from `/pm` invocation capturing the AI-chat UX review (2026-07-31)
- [x] **m2** — Scope useLedgerMeta to the selected ledger (fix wrong currency display) (5 tasks) ← from `/pm` invocation capturing the expo-mcp currency investigation (2026-07-31)
- [x] **m3** — Drag-to-resize left sidebar (7 tasks) ← from `/pm` invocation capturing the sidebar-resize research spike (2026-08-16)
- [x] **m4** — Connect the mobile app to a self-hosted server (9 tasks) ← from `/pm` invocation capturing the runtime server URL discussion (2026-08-22)
- [x] **m5** — OAuth 2.1-aligned native mobile authentication (15 tasks) ← from `/pm` handoff of the mobile OAuth migration investigation (2026-08-22)
- [x] **m6** — Native sign-up lands on registration; welcome screen loses the browser explainer (9 tasks) ← from `/pm-brainstorm` 2026-08-27 (mobile sign-up reproduced broken against the hosted service)
- [x] **m8** — Awesome Plain Text Accounting decision tool (8 tasks) ← from `w1/004` product review (2026-08-29)
- [x] **m9** — Email templates match the dashboard theme and visual language (8 tasks) ← from `/pm` request to polish email styling (2026-08-29)
- [x] **m10** — [Complete REST, MCP, and GraphQL operation and behavior parity](./done/m10/README.md) (34 tasks) ← explicit user request after MCP/parity audit (2026-09-06)
- [x] **m11** — Split the CLI into top-level local verbs + a `bea cloud` namespace (8 tasks) ← from `/pm` invocation capturing the CLI command-tree design discussion (2026-09-07)
- [x] **m12** — Migrate `bea cloud` from GraphQL to REST driven by the v1 OpenAPI spec (11 tasks) ← from `/pm` invocation capturing the CLI transport decision (2026-09-07) — sequenced after m11 (the cloud namespace is the generation target)
- [x] **m13** — Reads and reports: strict for automation, lenient for people (8 tasks) ← from CLI UX review 2026-09-08 (developer and beancount-user walkthrough of `cli/` docs and `bea 0.1.0`); user routed to w1
- [x] **m14** — Ledger writes stay git-friendly: `import-id` convention and append-only alignment (6 tasks) ← from CLI UX review 2026-09-08 (developer and beancount-user walkthrough of `cli/` docs and `bea 0.1.0`); user routed to w1 — sequenced before the w2/m25 release closeout
- [x] **m15** — Daily-use ergonomics for `bea`: search, balance, positional narration, terminal-width tables, small fixes (9 tasks) ← from CLI UX review 2026-09-08 (developer and beancount-user walkthrough of `cli/` docs and `bea 0.1.0`); user routed to w1
- [x] **m16** — No-code CSV import: column mapping and rules without a Python importer (8 tasks) ← from CLI UX review 2026-09-08 (developer and beancount-user walkthrough of `cli/` docs and `bea 0.1.0`); user routed to w1 — sequenced after m14
- [x] **m17** — CLI docs from one source: landing README, generated reference, executable examples, first-month tutorial (8 tasks) ← from CLI UX review 2026-09-08 (developer and beancount-user walkthrough of `cli/` docs and `bea 0.1.0`); user routed to w1 — sequenced after m13, m15, m16
- [x] **m18** — [Ledger skills converge on `bea`](./done/m18/README.md) (8 tasks) ← CLI UX review 2026-09-08; completed baseline; ADR014 installation/skills follow-up is tracked in m21

## Inbox

- [788](./788.md) — `bea add transactions` refuses a split and a sale of the same stock on one day, listed newest first, with "has no lot to split", and the advice it gives books the shares twice; new since 0.5.0, so it would go out with 0.6.0 (A1; routine cli-qa, 2026-12-29)
- [789](./789.md) — A split written with `{}` is refused in a newest-first batch that also buys the stock that day, because the row is judged before the batch is put in order; new since 0.5.0, so it would go out with 0.6.0 (A1; routine cli-qa, 2026-12-29)
- [790](./790.md) — A right batch that sells an option to open and buys it back the same day is written with the cover first: the gain is missing from `report capital-gains`, and a LIFO or HIFO account closes the wrong lot (A1; routine cli-qa, 2026-12-29)
- [791](./791.md) — A cover, expiry or assignment that names a short its account does not hold (another strike, the other broker) is written as a new long contract with a gain, while the short stays open; the same slip with a long is refused (A1; routine cli-qa, 2026-12-29)
- [792](./792.md) — A short option bought back at a price with no cost is refused as "zero-net", and the amount it asks for books an uncosted contract beside the short, with no gain (A1; routine cli-qa, 2026-12-29)
- [793](./793.md) — Selling an option again after covering it the same day at the same premium warns that the first sale "has no lot to sell" and says to take the new entry out, though all is right; new since 0.5.0 (A1; routine cli-qa, 2026-12-29)
- [634](./blocked/634.md) — Hosted capital gains (REST, GraphQL, MCP) share the same-commodity `offsetInEntry` rule; mirror whatever 633 settles (A1; routine cli-qa, 2026-12-21; hosted half of 633, read from code) — **blocked:** fixed in `ae8fa8bbd`; the live MCP/REST/GraphQL check waits on a backend-v2 deploy
- [632](./blocked/632.md) — Hosted capital gains (REST, GraphQL, MCP) have the same whole-number fallback from `4e6ae3c48`; mirror whatever 631 settles (A1; routine cli-qa, 2026-12-21; hosted half of 631, read from code) — **blocked:** fixed in `cbe2d51be`; the live MCP/REST/GraphQL check waits on a backend-v2 deploy
- [622](./blocked/622.md) — Hosted capital gains (REST, GraphQL, MCP) have the same `{{total}}` running split and compound-cost gap from `203daf0be`; mirror whatever 621 settles (A1; routine cli-qa, 2026-12-20; hosted half of 621, read from code) — **blocked:** fixed in `4e6ae3c48`; the live MCP/REST/GraphQL check waits on a backend-v2 deploy
- [241](./blocked/241.md) — Port the CLI off typer's private click so typer 0.29+ can install (A2; follow-up to the 239 stopgap) — **blocked:** its 2026-11-14 promotion (w3-routine/m67) was dropped the same day; owner re-funds the port or drops the note


The three MCP QA findings filed on 2026-09-21/22 were drained on 2026-09-23: [035](./done/035.md), [036](./done/036.md), and [037](./done/037.md) shipped with regression coverage.

The four mobile QA findings filed on 2026-09-16 were drained the same day: [031](./done/031.md), [032](./done/032.md), and [034](./done/034.md) shipped with regression coverage, and [033](./blocked/033.md) is blocked.

## Blocked

Blocked notes live under [`blocked/`](./blocked/) with their reason and **Unblock:** condition; they keep their IDs and return to the open tree when work can resume.

- [596](./blocked/596.md) — Re-measure w5/1438's control table on production after the w1/m51 deploy (A2; closeout of m51) — **blocked:** production has not been confirmed to serve `d341a08d3`. **Unblock:** a dashboard deploy at or after `d341a08d3` is live; then measure and record the table. Cleared by the user or the deploying operator.
- [033](./blocked/033.md) — Slice-delete success precedes removal by minutes; a refetch resurrects the row — **blocked:** no async-apply code exists in this monorepo and the acceptance cannot be proven here. **Unblock:** hosted diagnosis naming the lagging layer, or a local full-stack repro. Cleared by the user (hosted access plus QA credentials).
- [210](./blocked/210.md) — GraphQL file writes skip the bean-check gate and have no preview — **blocked:** gating them changes how the dashboard and mobile file editors save a mid-edit invalid state (reproduced live 2026-12-10). **Unblock:** the user picks (a) the editors pass `allowInvalid: true`, or (b) refuse-then-confirm. Cleared by the user.

## Absorbed CLI QA notes (m23–m27)

The 2026-09-15/16 continuous CLI QA sweep filed 151 findings in `w3-routine`. Eighty-two of them share five root-cause classes and are absorbed by m23–m27 rather than drained one at a time; each absorbed note carries a **Promoted** disposition line naming its milestone and task, and stays open in `w3-routine` as the reproducer of record until that milestone's closeout closes it with `/pm done`. The remaining `w3-routine` notes have heterogeneous causes and stay in that queue for `/loopx w3-routine`.

**Coordination with `/loopx w3-routine`.** A concurrent drain of `w3-routine` is fixing some of these notes individually, which is fine and is not wasted work — but it means an absorbed note may already be shipped by the time its milestone is picked up. The rule: before starting any task in m23–m27, check whether its absorbed notes already sit in `w3-routine/done/`; if one does, read the shipped fix and its regression test first, then narrow the task to what is genuinely left. At closeout, a task whose work landed that way is closed with a `## Closed by triage` section citing the commit and tests, per `.agents/skills/pm/SKILL.md`. A milestone keeps its value even when most of its notes arrive pre-fixed, because the shared contract, the matrix test and the documentation are the parts no individual note fix delivers — but if every note in a cluster is fixed and that contract already holds, close the milestone rather than inventing work for it.

Already fixed by `/loopx w3-routine` as of 2026-09-16 (fourteen of the eighty-two, plus w5/003 and w5/004, all now in their queues' `done/`): m23 — w3-routine/236, 249. m24 — w3-routine/226, 227, 237. m25 — w3-routine/233, 234, 238, 239, 250. m26 — w3-routine/248, 251, 252. m27 — w3-routine/240. This list is a snapshot, not a ledger; re-check `w3-routine/done/` at pickup time.

| Milestone | Absorbed notes |
| --- | --- |
| m23 | w3-routine/236, 249, 262, 269, 273, 277, 282, 300, 301, 317, 318, 319, 320, 321, 323, 332, 336, 338, 345, 363, 364, 369, 370, 371 |
| m24 | w3-routine/226, 227, 237, 256, 263, 265, 276, 279, 280, 281, 308, 310, 311, 342, 368; w5/003 |
| m25 | w3-routine/233, 234, 238, 239, 250, 268, 270, 274, 286, 287, 294, 296, 298, 299, 302, 312, 314, 327, 328, 333, 335, 358, 359, 360; w5/004 |
| m26 | w3-routine/248, 251, 252, 257, 258, 266, 275, 278, 283 |
| m27 | w3-routine/240, 259, 260, 272, 291, 297, 304, 309, 365, 367 |

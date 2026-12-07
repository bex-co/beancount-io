# w4 · m63 — Cash Flow and Overview count every cash account for the period you picked

**Worker:** worker1 **Goal:** a reader closing a month gets the same opening cash, closing cash and money in/out on the Overview card, its diagram, its "View all" page and the Cash Flow page, with a sub-account under Checking, a CD declared investing, a fiscal year ending 5 April, or a typed relative filter. **Status:** todo (t001–t004, t006–t008 done)

**Severity:** major (wrong amounts on screen and in exports, with no warning). **Estimate:** ~3½h of implementation, ~1½h of closing tasks. Dashboard only, client only; no API change.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | A cash account with sub-accounts counts its own balance (w5/1288) — **DONE** | 40m | — |
| [t002](./done/t002.md) | Overview's diagram uses the Cash Flow page's per-account cash rule (w5/1289) — **DONE** | 45m | t001 |
| [t003](./done/t003.md) | Overview's links and diagram read the ledger's fiscal-year-end (w5/1280) — **DONE** | 45m | — |
| [t004](./done/t004.md) | Relative Time filters resolve to dates before Overview compares them with the month (w5/1322) — **DONE** | 60m | t003 |
| [t005](./t005.md) | Production check after the deploy | 20m | t001, t002, t003, t004 |
| [t006](./done/t006.md) | Adoption surface — **DONE** | 15m | t002, t004 |
| [t007](./done/t007.md) | Simplify — **DONE** | 20m | t006 |
| [t008](./done/t008.md) | Test coverage — **DONE** | 40m | t006 |
| [t009](./t009.md) | Closeout | 15m | t005, t008 |

## Definition of done

- Cash Flow and its exports count the money held directly in a cash account that has sub-accounts, without counting anything twice.
- Overview's diagram decides cash account by account, so an investing account under a cash-named parent is drawn, and its figures match the Cash Flow page.
- Overview's links and diagram cover the same dates as its cards for `FY…` filters (using `fiscal-year-end`) and for relative filters.
- Tests fail on the pre-fix code, dashboard gates pass, and the four repros give matching figures on production.

## Source + Goal linkage

- **Source:** `/pm-brainstorm more for w4` candidate 2, 2026-12-06, verified against `main` at `0adde2024` and routed to w4 by the user via `/pmx`. It promotes four w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1288.md](./source-w5-1288.md), [source-w5-1289.md](./source-w5-1289.md), [source-w5-1280.md](./source-w5-1280.md) and [source-w5-1322.md](./source-w5-1322.md).
- **Evidence:** four majors reproduced live on production between 2026-11-30 and 2026-12-01, on disposable QA ledgers and on the public `open_ledger/example`. Each breaks a rule a shipped milestone set: [w3-routine/145](../../w3-routine/done/145.md), [w3-routine/m16](../../w3-routine/done/m16/README.md), [w4/m3](../done/m3/README.md) and [w4/m21](../done/m21/README.md). All causes re-verified in source on 2026-12-06.
- **Goal linkage:** **A2 — Frictionless onboarding.** Splitting a savings goal out of checking is an ordinary early step, and people moving from Fava keep their relative filters. The moment is month close; the feeling is the relief of a close whose pages agree.
- **Expected outcome:** after the deploy, the four repros agree across card, diagram, "View all" and Cash Flow; over the following two weeks, no QA or user report finds an Overview card disagreeing with the page it opens.
- **Why now:** the cash figures go out wrong in exports with nothing to warn the reader, and the net change still adds up, so nobody notices. Adoption surface is included because the change is on pages a user reads; no copy change is expected.

## Scope and dedupe

[w5/1267](../../w5/1267.md) (the Cash Flow cash list leaves out accounts that end empty) stays in w5.

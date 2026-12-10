# w4 · m63 — Cash Flow and Overview count every cash account for the period you picked

**Worker:** worker1 **Goal:** a reader closing a month gets the same opening cash, closing cash and money in/out on the Overview card, its diagram, its "View all" page and the Cash Flow page, with a sub-account under Checking, a CD declared investing, a fiscal year ending 5 April, or a typed relative filter. **Status:** done

**Severity:** major (wrong amounts on screen and in exports, with no warning). **Estimate:** ~3½h of implementation, ~1½h of closing tasks. Dashboard only, client only; no API change.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | A cash account with sub-accounts counts its own balance (w5/1288) — **DONE** | 40m | — |
| [t002](./done/t002.md) | Overview's diagram uses the Cash Flow page's per-account cash rule (w5/1289) — **DONE** | 45m | t001 |
| [t003](./done/t003.md) | Overview's links and diagram read the ledger's fiscal-year-end (w5/1280) — **DONE** | 45m | — |
| [t004](./done/t004.md) | Relative Time filters resolve to dates before Overview compares them with the month (w5/1322) — **DONE** | 60m | t003 |
| [t005](./done/t005.md) | Production check after the deploy — **DONE** | 20m | t001, t002, t003, t004 |
| [t006](./done/t006.md) | Adoption surface — **DONE** | 15m | t002, t004 |
| [t007](./done/t007.md) | Simplify — **DONE** | 20m | t006 |
| [t008](./done/t008.md) | Test coverage — **DONE** | 40m | t006 |
| [t009](./done/t009.md) | Closeout — **DONE** | 15m | t005, t008 |

## Definition of done

- Cash Flow and its exports count the money held directly in a cash account that has sub-accounts, without counting anything twice.
- Overview's diagram decides cash account by account, so an investing account under a cash-named parent is drawn, and its figures match the Cash Flow page.
- Overview's links and diagram cover the same dates as its cards for `FY…` filters (using `fiscal-year-end`) and for relative filters.
- Tests fail on the pre-fix code, dashboard gates pass, and the four repros give matching figures on production.

## Unblocked

**Unblocked 2026-12-09** — Chromium verified the four deployed Cash Flow and Overview checks in [t005](./done/t005.md).

History of the block:

**Blocked 2026-12-07.** Every implementation and closing task that can run here is done. What is left is the production check, t005, and the Closeout, t009, which depends on it.

- **Blocker:** production does not carry the change. Production does not deploy from `main` automatically. On 2026-12-07 at 07:07 UTC `https://beancount.io` still served the entry chunk `main-ieMZqlva.js`, which lacks the relative-word pattern (`fiscal_quarter|fiscal_year|quarter|month|week|year|day`) that a build of `82326cae6` carries in its entry chunk.
- **Landed on `main`:** the dashboard in `82326cae6` (t001–t004), with the closing tasks t006–t008 recorded in the same commit. The PRFAQ appendix and `src/features/reports/AGENTS.md` describe the shared cash rule.
- **Unblock:** the owner deploys the dashboard from `main` at or after `82326cae6`. **Who can clear it:** the owner, who runs production deploys.
- **Next step once deployed:** run t005 as written:
  - Check that the served entry chunk carries `82326cae6`: it contains the relative-word pattern above.
  - Rerun w5/1288 and w5/1289 on a disposable QA ledger and w5/1280 on a QA ledger with a 5 April year end, then remove the directives the runs added.
  - Rerun w5/1322 on `open_ledger/example`. The ledger service now reads three-digit offsets only (see t004), so use `week-N` or `(month-N)-D` ranges that reach 2016, such as the `week` that is 2016-W09 that day, rather than the note's four-digit `day-3973`.
  - Then run t009.

## Source + Goal linkage

- **Source:** `/pm-brainstorm more for w4` candidate 2, 2026-12-06, verified against `main` at `0adde2024` and routed to w4 by the user via `/pmx`. It promotes four w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1288.md](./source-w5-1288.md), [source-w5-1289.md](./source-w5-1289.md), [source-w5-1280.md](./source-w5-1280.md) and [source-w5-1322.md](./source-w5-1322.md).
- **Evidence:** four majors reproduced live on production between 2026-11-30 and 2026-12-01, on disposable QA ledgers and on the public `open_ledger/example`. Each breaks a rule a shipped milestone set: [w3-routine/145](../../../w3-routine/done/145.md), [w3-routine/m16](../../../w3-routine/done/m16/README.md), [w4/m3](../m3/README.md) and [w4/m21](../m21/README.md). All causes re-verified in source on 2026-12-06.
- **Goal linkage:** **A2 — Frictionless onboarding.** Splitting a savings goal out of checking is an ordinary early step, and people moving from Fava keep their relative filters. The moment is month close; the feeling is the relief of a close whose pages agree.
- **Expected outcome:** after the deploy, the four repros agree across card, diagram, "View all" and Cash Flow; over the following two weeks, no QA or user report finds an Overview card disagreeing with the page it opens.
- **Why now:** the cash figures go out wrong in exports with nothing to warn the reader, and the net change still adds up, so nobody notices. Adoption surface is included because the change is on pages a user reads; no copy change is expected.

## Scope and dedupe

[w5/1267](../../../w5/done/1267.md) (the Cash Flow cash list leaves out accounts that end empty) stays in w5.

## Verification

The December 9 hosted dashboard serves `main-Bjor81eP.js`, including the fiscal and relative Time recognition. On the disposable QA ledger, the March Cash Flow statement held 100.00 USD opening and 70.00 USD closing cash with the empty Vacation sub-account. With both accounts funded in April it showed 70.00 opening, 110.00 closing and 40.00 net change. The declared CD appeared as a 500.00 USD investing flow each way. March and April's diagram said “To cash” 200.00 and 100.00 USD respectively, matching the Cash Flow statement.

The 5 April fiscal-year fixture's Money out cards, diagram and clicked View all Income Statement matched at 110.00 USD for 6–30 April 2024, 90.00 USD for September 2024 and 210.00 USD for 1–5 April 2025. The last case was checked at 390px. The public demo's relative `week-562` and explicit `2016-W09` produced the same March 1–6 report links and diagram, including the 2,540.33 USD of spending. The synthetic ledger was restored byte for byte.

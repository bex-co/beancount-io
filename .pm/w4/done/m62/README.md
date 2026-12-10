# w4 · m62 — Bank Sync's AI Fill fills only what you'd accept, on the row it was made for

**Worker:** worker1 **Goal:** a user turning their weekly bank feed into ledger entries can press AI Fill and trust that every account it fills belongs to that row, that a guess they would reject stays blank, and that a target they picked meanwhile is kept; Bank Sync's AI stays inside the plan's AI allowance. **Status:** done

**Severity:** major (wrong accounts are filled with a success toast, and Submit writes them to the ledger; Bank Sync's model spend is unbounded). **Estimate:** ~3½h of implementation, ~1½h of closing tasks. backend-v2 and dashboard; each suggestion gains one field on GraphQL, REST and MCP.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Each Bank Sync category suggestion names its transaction on GraphQL, REST and MCP (w5/1411) — **DONE** | 45m | — |
| [t002](./done/t002.md) | Bank Sync's model calls stay inside the plan's AI allowance, 500 rows at a time (w5/1447) — **DONE** | 60m | t001 |
| [t003](./done/t003.md) | AI Fill fills its own row, keeps your picks, and skips low-confidence guesses (w5/1411) — **DONE** | 45m | t001 |
| [t004](./done/t004.md) | Submit and Delete show the server's reason and hold the table while they write (w5/1412) — **DONE** | 45m | — |
| [t005](./done/t005.md) | Production check after the deploy — **DONE** | 20m | t002, t003, t004 |
| [t006](./done/t006.md) | Adoption surface — **DONE** | 15m | t002, t003, t004 |
| [t007](./done/t007.md) | Simplify — **DONE** | 20m | t006 |
| [t008](./done/t008.md) | Test coverage — **DONE** | 40m | t006 |
| [t009](./done/t009.md) | Closeout — **DONE** | 15m | t005, t008 |

## Definition of done

- A Bank Sync category suggestion on GraphQL, REST and MCP names the `transactionId` of the row it was made for, and keeps `rowIndex`.
- AI Fill fills each row with its own suggestion even when the queue changed since the page loaded, keeps a target picked while it runs, fills only confidence ≥ 0.5, and counts the rows it filled.
- Bank Sync's three model calls check, reserve and settle the caller's AI allowance, refuse a spent allowance the way Smart Import does on all three surfaces, and send at most 500 rows per call. ADR011 records the decision.
- A refused Submit or Delete shows the server's reason, and the table cannot change while a write runs.
- Tests fail on the pre-fix code, the backend-v2 and dashboard gates pass, and t005's checks pass on production.

## Unblocked

**Unblocked 2026-12-09** — the hosted dashboard and gateway passed both the Bank Sync simulation and the published contract checks in [t005](./done/t005.md).

History of the block:

**Blocked 2026-12-07.** Every implementation and closing task that can run here is done. What is left is the production check, t005, and the Closeout, t009, which depends on it.

- **Blocker:** production does not carry the change. Production does not deploy from `main` automatically. On 2026-12-07 at 06:13 UTC the published `https://beancount.io/api-gateway/v1/openapi.json` still described `GET …/bank-transactions/suggested-categories` as "Category suggestions drawn from the ledger's own history", and it had no `BankCategorySuggestion` schema.
- **Landed on `main`:**
  - backend-v2 and the CLI's pinned spec and client: `2b0153a51` (t001 and t002). It covers `transactionId` on all three surfaces, the shared allowance accounting with 500-row batches, the corrected descriptions, and ADR011's decision.
  - Dashboard: `4b97285ec` (t003 and t004). AI Fill pairs by `transactionId`, keeps picks and skips guesses below 0.5. Submit and Delete lock the table and say why they were refused.
  - Board: `8033f0326` (t006–t008).
- **Unblock:** the owner deploys backend-v2 and the dashboard from `main` at or after `4b97285ec`. **Who can clear it:** the owner, who runs production deploys.
- **Next step once deployed:** run t005 as written:
  - Check that the served entry chunk carries `4b97285ec`.
  - Rerun w5/1411's browser simulation (pick kept, 0.2 guess skipped, every suggestion on its own row, the toast counting rows filled) and a refused Submit held in the browser.
  - Read the published OpenAPI document and the MCP `bankSuggestedCategories` description for `transactionId` and the allowance.
  - Then run t009.

## Source + Goal linkage

- **Source:** `/pm-brainstorm more for w4` candidate 1, 2026-12-06, verified against `main` at `0adde2024` and routed to w4 by the user via `/pmx`. It promotes three w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1411.md](./source-w5-1411.md), [source-w5-1447.md](./source-w5-1447.md) and [source-w5-1412.md](./source-w5-1412.md).
- **Evidence:** Bank Sync is in weekly real use. Two user reports on 2026-11-08: one asked to give every selected staged row one target ([w22/m10](../../../w22/blocked/m10/README.md)), the other runs a weekly bank import from claude.ai through MCP ([w23-routine/m44](../../../w23-routine/blocked/m44/README.md)). w5/1411 (major, 2026-12-04) reproduced on the production build, by browser simulation, a payroll deposit filled as groceries, an erased pick and a filled 0.2 guess. w5/1447 (major, 2026-12-05) traced in source that Bank Sync is the only AI caller outside the plan's allowance. w5/1412 (minor, 2026-12-04) is the same table's refused writes. All causes re-verified in source on 2026-12-06.
- **Goal linkage:** **A2 — Frictionless onboarding** (a bank feed becomes ledger entries) and **A1 — Agent-native accounting** (agents read the same suggestions over MCP). The moment is the weekly import; the feeling it protects is trust that AI Fill only fills what it was sure of, on the row it was asked about.
- **Expected outcome:** after the deploy, w5/1411's simulation fills every row with its own suggestion and keeps the reader's picks, and REST and MCP clients can pair suggestions by `transactionId`. Once a sandbox bank can be linked (w22/m10), an AI Fill raises the account's `aiCfoTokensUsed`.
- **Why now:** the defect writes wrong accounts into a ledger a user imports into every week, under a success toast; and the one AI path outside the plan's allowance is also the one whose prompt grows with the queue. Adoption surface is included because the suggestion shape changes on GraphQL, REST and MCP and the page's copy is read in 15 languages.

## Scope and dedupe

The owner decision recorded in t002 answers ADR011's open Follow-up on the Plaid call sites. [w22/m10](../../../w22/blocked/m10/README.md) (Set for selected, blocked on the Plaid sandbox) stays where it is; t003 keeps its fill-blank default working.

## Verification

On December 9, the hosted dashboard (`main-Bjor81eP.js`) passed the Bank Sync check using the dedicated synthetic QA ledger and browser-held Plaid reads and responses. A suggestion for a row absent from the review was ignored, the reordered suggestion reached its own transaction ID, the 0.2-confidence guess stayed blank, and the Payroll account picked during the request stayed `Income:Salary`. The toast counted exactly one filled row. Select all reported a mixed state after one row was selected. During simulated Submit the target controls locked. The simulated missing-target-file refusal displayed beside the preserved picks. No bank was connected, no AI request was sent, and no ledger mutation reached the server.

The hosted OpenAPI operation and the hosted MCP `bankSuggestedCategories` resource template both describe `transactionId` and the AI allowance. Neither describes the ledger's own history as the source of suggestions. The temporary read-only QA key used to list MCP templates was revoked immediately after the check.

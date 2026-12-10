# Bank Sync's AI Fill erases a target the reader picks while it runs, fills guesses Smart Import would refuse (confidence 0.2), and pairs each suggestion with a row by its position in a list the server reads again, so one new bank row puts every suggestion on the wrong transaction: a +2,500.00 payroll deposit gets Expenses:Food:Groceries

**Severity:** major. The wrong accounts are filled in silently, the toast says it worked, and Submit writes them to the ledger. **Owner:** `dashboard` (`features/plaid/components/transaction-review-table.tsx`) and `backend-cluster/backend-v2` (`features/plaid`, the category suggestion shape on GraphQL, REST and MCP). **Estimate:** 50–75 minutes with tests, both packages. **A2:** Bank Sync's review table is how a paying user turns a bank feed into ledger entries, and AI Fill is its one-click way to fill it.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-04 (23:50–23:58 UTC) against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`, isolated headless Chromium, 1440×1000, English, signed in as the QA account (Growth). Local HEAD `a3f2f654a`. `handleAICategorize` pairs and stores suggestions the same way on `main` as when the dashboard was imported (only its failure text changed, in w1/m48), so this is not deployment lag.

**What was real and what was simulated.** No bank may be connected on the QA ledgers (bank connections are outside the QA write authorization, and w22/m10 is blocked on the same missing Plaid sandbox). So the page was the real `/ledger/<qa-owner>/mcp-agent-eval/link` page with the ledger's real accounts, but its Plaid reads (`GetPlaidItems`, `GetPlaidAccountsForLedger`, `GetUnsyncedPlaidTransactions`) and the AI answer (`SuggestPlaidTransactionCategories`, held 8 s) were answered in the browser with schema-complete synthetic data. Every mutation was stopped in the browser; nothing reached the server.

## Repro (simulation, one load each)

Staged rows, newest first as the server returns them: `qa-20261204 Coffee House` −4.50 USD, `qa-20261204 Grocer` −45.67 USD, `qa-20261204 Payroll` +2,500.00 USD, source `Assets:Bank:Checking`.

| Steps | Result |
| --- | --- |
| Select all, press **AI Fill**. While it shows "AI...", pick **Income:Salary** as Payroll's target. AI answers row 0 → Expenses:Food:Coffee (0.95), row 1 → Expenses:Food:Groceries (0.2), nothing for row 2 | Coffee House → Expenses:Food:Coffee, Grocer → **Expenses:Food:Groceries** (a 0.2 guess), Payroll → **empty**: the reader's own pick is gone though AI suggested nothing for that row. Toast: "AI suggested accounts for 2 transactions." |
| Same three rows on screen; the server's queue has since gained a newer row (a 2026-12-04 purchase), so its answer indexes four rows: 0 → Streaming, 1 → Coffee, 2 → Groceries, 3 → Income:Salary (all ≥ 0.9) | Coffee House → **Expenses:Entertainment:Streaming**, Grocer → **Expenses:Food:Coffee**, Payroll +2,500.00 → **Expenses:Food:Groceries**. Toast: "AI suggested accounts for **4** transactions." with three rows on screen |

Control: Smart Import's AI Fill keeps a target changed while it is pending (w4/323), fills only suggestions with confidence ≥ 0.5 and counts the rows it actually filled (w4/324).

## Cause

- `transaction-review-table.tsx:175` starts from `new Map(targetAccounts)`, the state captured when AI Fill was pressed, and `setTargetAccounts` replaces the whole map with it. Every target picked, or applied with **Set for selected**, while the request runs is reverted, on rows AI answered and rows it didn't.
- `:177-182` applies every suggestion whatever its confidence, and `:190` reports `suggestions.length`, not the rows filled.
- `:178` pairs a suggestion with `transactions[suggestion.rowIndex]`, the client's copy of the queue. The server builds its own copy when AI Fill runs: `plaid-item-service.ts` `suggestCategories` reads the unsynced rows again (its comment at `:481-483` says the frontend "maps AI suggestions back onto rows purely by array index"), and `plaid-mapper.ts:12` numbers them `rowIndex: index`, newest first (`plaid-transaction-model/postgres-impl.ts:89`, `:112`). The queue changes without the page knowing: Plaid's `SYNC_UPDATES_AVAILABLE` webhook adds rows in the background (`plaid-webhook-service.ts:163-174`), and another tab, the API or an agent can submit or delete rows. One added row shifts every suggestion down by one.
- The suggestion carries no transaction id on any surface: GraphQL `CategorySuggestion` has `rowIndex`, `targetAccount`, `confidence`, `source`, `reasoning` (`features/llm/api/ai-categorization-resolver.types.ts:22-37`); REST `GET …/bank-transactions/suggested-categories` (`features/ledger/api/rest/v1/banks-handler.ts:187`) and the MCP resource (`features/ai-agent/api/mcp-resources.ts:394-400`) return the same objects, so an API or MCP client has to pair them by position too.

## Fix

1. **backend-v2:** give each bank category suggestion the Plaid `transactionId` of the row it was made for (the id the review rows already carry and Submit sends), on GraphQL, REST and MCP in the same change. Keep `rowIndex` for compatibility. Smart Import's `suggestTransactionCategories`, which numbers rows the client sent, is unchanged.
2. **dashboard:** pair each suggestion with the row whose `transactionId` matches and ignore one whose row is no longer on screen. Snapshot each row's target when AI Fill starts and fill a row only if it still holds that value, as Smart Import does (w4/323). Fill only suggestions with confidence ≥ 0.5 (w4/324), and report the rows actually filled. Keep Set for selected's fill-blank default (w22/m10) working with both.

## Definition of done

- With the simulation above, the pick made while AI Fill runs survives, the 0.2 guess is not filled, a queue that gained a row before AI Fill fills Coffee House, Grocer and Payroll with their own suggestions, and the toast counts the rows it filled.
- A GraphQL, REST and MCP bank category suggestion each name the transaction they belong to; the backend-v2 parity and contract suites cover the new field.
- Dashboard tests for: a target picked while pending is kept; a below-threshold suggestion is not filled; suggestions answered for a reordered or longer queue land on their own rows; the count. Each fails on the current code.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`; `yarn typecheck`, `yarn lint:deadcode`, `yarn format:check` and `yarn test` pass in `backend-cluster/backend-v2/` with no OpenAPI snapshot drift left uncommitted.

## Blast radius

`TransactionReviewTable` is used only by the Bank Sync page (`/link`, `plaid-management-state.tsx:105`). Smart Import's AI Fill is the working control and is not changed. **Adjacent:** [w5/1412](./source-w5-1412.md) covers Submit and Delete in the same table.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for AI Fill, `rowIndex`, `suggestPlaidTransactionCategories`, `transaction-review-table` and Bank Sync with suggestion or categor. w4/323 and w4/324 (done) fixed the same three behaviors in Smart Import only. [w22/m10](../../../w22/blocked/m10/README.md) (blocked) added Set for selected and keeps AI Fill as it is. No item covers Bank Sync's AI Fill.

**Unverified:** a real Plaid connection and a real AI answer (simulated as described), 390px, right-to-left locales.

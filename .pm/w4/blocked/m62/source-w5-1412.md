# Bank Sync's Submit and Delete throw away the server's reason ("Failed to submit transactions. Please try again."), leave the whole table editable while the write runs, so an account changed mid-submit is not the one sent, and drop keyboard focus to the page; Select all never says "partly selected" (gap in w4/280 and w3-routine/136)

**Severity:** minor (a refused write gives no way to fix it; keyboard and screen readers). **Owner:** `dashboard` (`features/plaid/components/transaction-review-table.tsx`). No API change. **Estimate:** 40–55 minutes with tests and translations. **A2:** Bank Sync's review table is how a paying user turns a bank feed into ledger entries; when the ledger refuses a batch, the server already says which row and why.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-04 (23:55–00:05 UTC) against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`, isolated headless Chromium, 1440×1000, English, signed in as the QA account (Growth). Local HEAD `a3f2f654a`; the cited lines are on `main` and were shipped before that build, so this is not deployment lag.

**What was real and what was simulated.** As in [w5/1411](./source-w5-1411.md): the real `/ledger/<qa-owner>/mcp-agent-eval/link` page and the ledger's real accounts, with the Plaid reads answered in the browser by synthetic rows (no bank may be connected on the QA ledgers). `SubmitPlaidTransactionsToLedger` and `DeletePlaidTransactions` were held in the browser for 4–5 s and then answered with a GraphQL `BAD_USER_INPUT` refusal of the kind the server sends; neither reached the server. Each action was started by focusing its button and pressing Enter.

## Repro (simulation, one load each)

Rows: `qa-20261204 Coffee House` −4.50, `qa-20261204 Grocer` −45.67, `qa-20261204 Payroll` +2,500.00 USD.

| Steps | Result |
| --- | --- |
| Tick Coffee House only | the header **Select all** checkbox reports `aria-checked="false"` (`data-state="unchecked"`), so a screen reader hears "not checked" with one of three rows selected |
| Select all, give the rows Coffee, Groceries and Income:Salary, press **Submit**; while "Submitting..." shows, change Payroll's target to Assets:Bank:Savings | while pending: focus is on `<body>`; the three row checkboxes, Select all, all six account fields, **Set for selected**, **AI Fill** and **Delete** are enabled. The request sent `Income:Salary` for Payroll, but the field now reads `Assets:Bank:Savings` |
| The submit is refused | toast: "Submission Failed: Failed to submit transactions. Please try again." The server's message is not shown anywhere, and Payroll still shows the account that was never sent |
| Tick Coffee House, **Delete**, confirm with Enter; the delete is refused after 4 s | the confirmation closes at once, focus is on `<body>`, **Submit** stays enabled for the rows being deleted, and the toast says only "Deletion Failed: Failed to delete transactions. Please try again." |

Real refusals this hides, all `BAD_USER_INPUT` from `plaid-sync-service.ts` `submitTransactionsToLedger` (`:742-800`): "Transaction … already synced to ledger" with the hint that an import that timed out may already have landed, "Target file "…" not found in ledger", "Account … not mapped to ledger account", plus the ledger's own refusal of an account that isn't open.

Controls: Smart Import locks its source, currency, row checkboxes, targets and AI Fill while Import runs (w4/280) and shows Select all as partly selected (w3-routine/136).

## Cause

- `transaction-review-table.tsx:263-271` (submit) and `:297-305` (delete) catch the error and show a fixed sentence; `formatError` is in scope (`:124`) but unused there.
- While submitting, only Submit (`:609`) and the file picker (`:563`) are disabled. Rows, Select all, the account fields (`:867`, `:887` depend only on `isSelected`), Set for selected, AI Fill (`:742`) and Delete (`:570`) stay live; Delete is disabled only while deleting, and Submit only while submitting. Neither runs through `usePendingAction`, so a disabled button drops focus to `<body>` and nothing gives it back.
- Delete's `AlertDialogAction` (`:598-603`) closes the dialog as soon as it is pressed.
- Select all (`:697-705`) passes `checked={allSelected}`, a boolean, and only restyles a partial selection; Radix reports `mixed` only for `checked="indeterminate"`, which Smart Import's `account-mapping-table.tsx:276-283` passes.

`dashboard/AGENTS.md`: a form that writes holds one save at a time through `usePendingAction`, locks its fields while pending, and keeps a failed write's error beside the control that started it, with focus returned there.

## Fix

- Run Submit and Delete through `usePendingAction`. While either is pending, disable the row checkboxes, Select all, both account fields, Set for selected, AI Fill, the file picker, and the other of Submit/Delete, keeping their values readable.
- Show a failure in the card next to Submit (an alert with the server's message through `formatError`, including any hint), keep every selection and account, and return focus to the button that started it. Clear it on the next attempt.
- Keep the Delete confirmation open with a busy Delete until the request settles (hold Escape and outside clicks, as `delete-budget-dialog.tsx` does), show a failure inside it, and close it on success with focus on Submit or the table.
- Pass `checked={someSelected ? "indeterminate" : allSelected}` to Select all.

## Definition of done

- With the simulation above: a refused submit or delete shows the server's sentence beside the button that started it, focus is on that button, and every selection and account is unchanged; while either runs, nothing in the table can be changed and the other action is disabled; one of three rows ticked makes Select all report `mixed`.
- Rendered tests cover the locked table while pending, the refusal text and focus for Submit and Delete, the Delete confirmation staying open while pending, and the partial Select all. Each fails on the current code. New text is translated into all 15 languages.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

`TransactionReviewTable` is used only on the Bank Sync page (`plaid-management-state.tsx:105`). The success path (selection reset and refetch) is unchanged. [w5/1411](./source-w5-1411.md) changes AI Fill in the same file; [w22/m10](../../../w22/blocked/m10/README.md) (blocked) owns Set for selected and its browser check. Not checked: Manage accounts (`plaid-connections`) and Sync, which have their own handlers.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `transaction-review-table`, Bank Sync or Plaid with submit, delete, pending, focus, indeterminate and "Failed to submit". w4/280 (pending lock) and w3-routine/136 (partial Select all) are done for Smart Import only; [w5/1276](../../done/m61/source-w5-1276.md) (open) is Smart Import's "Import Failed" screen. No item covers the Bank Sync table's writes.

**Unverified:** a real Plaid connection and real refusals (simulated as described), the success path, 390px, right-to-left locales, screen readers (the `aria-checked` value was read from the DOM).

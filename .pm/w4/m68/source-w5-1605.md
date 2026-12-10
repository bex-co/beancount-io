# Since w5/1495, the Balance Sheet and Income Statement name the accounts they leave out on screen, but their Markdown and Print / Save as PDF exports do not: the exported Balance Sheet is 3,000.00 out of balance and sends the reader to "unclosed earnings, partial filters, valuation or conversion effects, and ledger errors" instead

**Severity:** minor. The figures are the same as on screen, but the exported statement is the one handed to someone else, and it is the only copy that does not say why it fails to balance. **Owner:** `dashboard` (`features/reports/export`). **Estimate:** under an hour with tests. **A2:** an included file copied from a German, French or Spanish ledger keeps its own `option "name_assets" …`, so its accounts sit outside the entry file's roots (w5/462, w5/463, w5/1495); a newcomer splitting a ledger into files meets this early.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-09, local production build of HEAD `8264a8240` (includes `1cea8a6ba`) with production APIs, headless Chromium 1440×1000 and 390×844, English and Persian, signed in as the QA owner on its designated disposable ledger `<qa-owner>/mcp-agent-eval`. A probe file was included and removed again; `main.bean` was restored byte for byte (blob `f1a0b83c`, 2,817 bytes). **Local simulation:** production's gateway does not serve `unrootedAccounts` or `otherHierarchyData` yet (`3dc4df92a` and `e0d81ed33` are not deployed), so the run sent the statement queries without the new fields and added what HEAD's gateway returns for this ledger, `unrootedAccounts: ["Vermögen:Qa-20261209:Girokonto"]`. Every other figure is production's.

## Repro

Use the synthetic fixture `backend-cluster/backend-v2/evals/mcp-agent/fixtures/main.bean` with `include "qa-names.bean"` appended, and this `qa-names.bean`:

```beancount
option "name_assets" "Vermögen"

2026-01-01 open Vermögen:Qa-20261209:Girokonto USD

2026-10-01 * "qa-20261209 Arbeitgeber" "qa-20261209 Gehalt"
  Vermögen:Qa-20261209:Girokonto  3000.00 USD
  Income:Salary  -3000.00 USD
```

1. Open `/balance-sheet` (At Cost). Under the heading the page reads "This statement excludes accounts outside the main ledger’s root categories (Vermögen:Qa-20261209:Girokonto)." (Persian too, at 1440 and 390 px.)
2. Export → **Markdown report**. Its **Important notices** list "The accounting equation does not reconcile for one or more units. Review unclosed earnings, partial filters, valuation or conversion effects, and ledger errors before external use.", and its summary reads Total Assets 17,251.76, Total Liabilities and Equity 20,251.76, Reconciliation Difference (3,000.00). The account outside the roots is not named anywhere in the file.
3. Export → **Print / Save as PDF**: the print view hides the page (`statement-print.css`, `body:has(> .statement-print-root) > *:not(.statement-print-root)`), notice included, and the printable statement's own **Important notices** do not name the account either.
4. The Income Statement's Markdown export likewise drops the notice. By the same code, an included file that renames `Income` or `Expenses` would leave those accounts out of the exported net profit without a word (not exercised).

`bea report balance-sheet` on the same files prints "Not shown: 1 account(s) outside the root ledger's account roots: Vermögen:Qa-20261209:Girokonto …" and an "Accounts outside the roots: 3,000.00 USD" line.

**Expected:** the Markdown and printed Balance Sheet and Income Statement carry the same sentence the page shows, naming the accounts, in **Important notices** (and the export locale), whenever `unrootedAccounts` is non-empty; ledgers without such accounts export exactly as before.

## Cause

`1cea8a6ba` renders `UnrootedAccountsNotice` beside the statement (`features/reports/balance-sheet/balance-sheet-content.tsx:244`, `income-statement/income-statement-content.tsx:275`), but the export document is built without it (`balance-sheet-content.tsx:183–210` → `export/model.ts:291` `buildBalanceSheetDocument`; `export/model.ts:321` `buildProfitAndLossDocument`), and the two notice lists (`export/markdown.ts:243–292`, `export/printable-statement.tsx:88–135`) have no entry for it.

## Fix

Pass the statement's `unrootedAccounts` into `buildBalanceSheetDocument` and `buildProfitAndLossDocument`, and add one notice to both lists, in the export locales (the export locale is the one the reader chose for the file, `export/export-locale.ts`). Test: a Balance Sheet document with one unrooted account exports a Markdown notice naming it, and the printable statement shows it; a document without one is unchanged. CSV carries no notices for any statement and stays as is.

## Dedupe

Searched `.pm/**` (done and blocked included) for unrooted, "outside the root", `name_assets`, "does not reconcile" and export notices. w5/1495 (closed by `1cea8a6ba`) put the notice on the pages and recorded exports as unexercised; w3-routine/686 fixed the CLI report pack's check. No open item covers the dashboard exports. Not deployment lag: no commit after `1cea8a6ba` touches `features/reports/export`.

## Unverified

The Trial Balance has no export. The Income Statement exports were read in English only, and the printable statement was checked through print media rather than a PDF.

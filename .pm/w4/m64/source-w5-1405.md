# At 1280px, the Balance Sheet cuts its main amount column in half: Adyen's Assets read "14,724,103" for 14,724,103,000.00 EUR, and the EUR heading is gone, because one long account name widens every statement table past its card

**Severity:** major (a balance reads as a different number). The amount in the page is right; the card shows its first digits and hides the rest and the currency heading, so `14,724,103,000.00` reads as fourteen million. **Owner:** `dashboard` (`features/reports/balance-sheet/hierarchy-list.tsx`, shared by Balance Sheet, Income Statement, Cash Flow and Trial Balance). No API change. **Estimate:** 45–60 minutes including a rendered check. **A2:** the Balance Sheet is the first statement a newcomer opens, and 1280px is an ordinary laptop window. One long account name anywhere in a card cuts every amount in that card.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-04 against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js` (the table markup below is unchanged on `main` since 2026-11-23), isolated headless Chromium 158, English, light theme. Public ledgers, signed out. Repeated from fresh loads.

## Repro

1. At 1280×800 open `/ledger/open_ledger/adyen/balance-sheet`. In **Assets List**, the header row shows only **Account**. The rows read `Assets 14,724,103`, `Current 13,971,790`, `CashAndCashEquivalents 12,392,812`, `IncomeTaxReceivables 15,327`, `Inventories 49,671`. The amounts are `14,724,103,000.00`, `13,971,790,000.00`, `12,392,812,000.00`, `15,327,000.00` and `49,671,000.00` EUR. The card's scroll region is 474px wide and the table inside it 608px: the EUR column ends 77px past the edge and Other 134px past it.
2. Same width, `/ledger/open_ledger/coinbase/balance-sheet`, **Liabilities List**: `Liabilities -13,445` and `ClientFundObligations -4,46`, for `-13,445.133` and `-4,462.31` MUSD. The MUSD column ends 43px past the card edge.
3. At 1280 the main amount column is also cut on the Balance Sheet of `open_ledger/minimax`, `circle`, `accenture` and `nvidia` (10–18px), on `robinhood` by 1px, and on `nvidia`'s Income Statement by 52px. `open_ledger/example` is not affected. 7 of the 8 ledgers sampled are cut.
4. Wider windows narrow the problem but don't end it. Adyen's EUR column is cut by 34px at 1366 and fits at 1536, where Other is cut by 6px. A ledger with a long account name shows it at 1440 too: an account named `Assets:…:Vanguard:TotalInternationalStockIndexFundAdmiralShares:JointTaxable` (a QA write on the disposable ledger, since removed) cut the Assets List's USD column at 1440, with `17,251.76` reading `17,2`.

Nothing in the card says the row continues. Headless Chromium draws no scrollbar, and macOS overlay scrollbars are hidden until the reader scrolls. The region can be scrolled by keyboard since w0/014.

**Expected:** every amount column of a statement card fits inside the card at 1024px and wider. A long account label gives way first: it wraps or truncates inside the Account column, with its whole name still available.

## Cause

- `hierarchy-list.tsx:508` lays the table out as `w-full table-auto`. The amount cells are `w-px whitespace-nowrap` (`:185`, `:192`, headers `:523`, `:529`), so they keep their natural width.
- The account label is a `truncate` span (`:278`, `:281`) inside a `min-w-0` row header (`:236-240`). In an auto-layout table, a column can't shrink below its cells' min-content width. A `nowrap` label's min-content width is its whole text, so the Account column is as wide as the longest label plus its indent, and `truncate` never engages. The comment at `:346` ("account names truncate") describes behavior that never happens.
- The table then grows wider than its half-width card (`lg:grid-cols-2`: `balance-sheet-content.tsx:414`, `income-statement-content.tsx:400`, `cash-flow-content.tsx:347`), and the `overflow-x-auto` region at `:496-500` hides whatever lies to the right. Those are the amount columns.
- Checked in the live page: adding `width: 100%; max-width: 0` to the Account column's cells, or letting the label wrap (`white-space: normal; overflow-wrap: anywhere`), brings Adyen's table to 474px. With either change, EUR and Other are whole at 1280.

## Fix

Owned by `dashboard`, in `HierarchyList`; every statement gets the fix through it.

- Let the Account column shrink below its longest label, so the amount columns always keep their natural width inside the card. One option: `w-full max-w-0` on the Account header and row-header cells. Another: let the label wrap.
- Keep labels that share a prefix distinguishable. Truncated, `OtherFinancialAssets` and `OtherFinancialAssetsAtAmortizedCost` both read `OtherFinancialAss…`. So either wrap the label, or truncate it and give it the whole account name as a `title`. The link and the toggle's accessible name stay the full account.
- Keep the scrollable, focusable region from w0/014 for the rare row whose amounts alone are wider than the card, and keep w2/136's right-to-left mirroring.
- Test: a rendered (Playwright or layout-aware) check that a `HierarchyList` with a 60-character leaf and a `14,724,103,000.00` amount, in a 474px container, has `scrollWidth <= clientWidth`. jsdom has no layout, so a unit test can only pin the class contract.

## Definition of done

- At 1280×800, `/ledger/open_ledger/adyen/balance-sheet` shows **EUR** and **Other** in the Assets List header, and the Assets row reads `14,724,103,000.00`.
- At 1280×800, the Balance Sheet of `coinbase`, `minimax`, `robinhood`, `circle`, `accenture` and `nvidia`, and `nvidia`'s Income Statement, have no statement table wider than its card.
- `open_ledger/example` at 1440 and 390 looks as it does today.
- Dashboard gates pass.

## Blast radius

`HierarchyList` renders every statement card: Balance Sheet (Assets, Liabilities, Equity lists), Income Statement (Income, Expenses, Net Profit), Cash Flow and Trial Balance. Trial Balance and Cash Flow were not cut on the ledgers sampled, but they go through the same table. At 390px the cards stack full width, and horizontal scrolling there is the existing design (w0/014).

## Dedupe

- w0/014 (done) made the overflowing region keyboard-scrollable for the **Other** column, with the table then at a fixed `min-w-[40rem]`. That minimum width is gone. What cuts the table now is the label, and it cuts the main currency column.
- w4/081 (done) is the "+N more" disclosure. w5/1241 (open) is the Statistics cards' account column breaking mid-word, a different component. w5/1215 (open) is `AccountName` wrapping at `<wbr>` in the Journal.
- Searched `.pm/**` for `hierarchy-scroll`, `40rem`, `Assets List`, `1280` with statement names, and "amount column" with cut/clipped: nothing else covers this.

**Unverified:** Windows and Linux classic scrollbars, which would at least show that the card scrolls; dark theme; locales with wider digit groups.

---

**Extended 2026-12-05 (`dashboard-qa` routine, production `main-Dw0TwE7V.js`, headless Chromium 158, signed in, English, light).** At **1024×768**, tablet landscape and the narrowest width where the statement cards sit side by side, the cut reaches `open_ledger/example`, the ledger this note's definition of done keeps "as it does today":

- Income Statement: the **Income List** and **Expenses List** tables are 472px and 470px wide in 450px cards. The Other column ends 22px and 20px past the card edge: its header reads `Othe` and `-54,500 IRAUSD` reads `-54,500 IRAUS`. The Account columns are 219px and 234px wide, sized by the leaf `GroupTermLife` plus its indent.
- Cash Flow: the first card's table is 469px in 450px; Other ends 19px past the edge.
- Balance Sheet and Trial Balance fit at 1024. The page itself never scrolls sideways (document `scrollWidth` 1024).
- The same live-page check as above: with `width: 100%; max-width: 0` on the Account header and row-header cells, all four Income Statement and Cash Flow tables measure 450px and every column fits.

Repeated from a fresh context. One more check for the definition of done: at 1024×768, `/ledger/open_ledger/example/income-statement` and `/cash-flow` show **Other** whole in every card, and no statement table is wider than its card.

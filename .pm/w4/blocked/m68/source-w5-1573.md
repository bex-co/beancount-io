# Printing the Journal or an account register on landscape paper cuts narrations, payees and accounts with "…": A4 landscape prints "Investing 60% of cash in R…", "Liabilities:US:Cha… :Slate" and "Expenses:Fo… :Restaurant", which portrait paper prints in full

**Severity:** minor. Nothing is lost on screen, but a printed or PDF register, the copy that goes to an accountant, cannot say which account or transaction a row is. **Owner:** `dashboard` (`features/journal`, print CSS). No API change, no new translation key. **Estimate:** 30–45 minutes including a rendered test. **A3:** printing is the paper and PDF copy of a ledger's journal.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-08. Local production build of `8a098d9fc` served on `http://localhost:5174` against `https://beancount.io`'s API, isolated headless Chromium 153, signed out, English, public ledger `open_ledger/example`. Read-only. The journal-lines markup has not changed since production's build, so this is not deployment lag.

## Repro

1. Open `/ledger/open_ledger/example/account/Assets:US:Vanguard?time=2016` (or `/ledger/open_ledger/example/journal?time=2016-08`) at 1440×1000.
2. Print with print media to a PDF: `page.pdf({ format: "A4", landscape: true, margin: 0.4in })` (the browser's own Print fires the same `beforeprint` and print layout; `page.pdf` fires `beforeprint` too).
3. `pdftotext -layout` of the A4 landscape register reads `2016-08-01 * Investing 60% of cash in R… Assets:US:Vangu… :Cash Assets:US:Vangu… :RGAGX 0.00 USD 54,000.00 USD`; the Journal reads `Chichipotle Eating out after work Liabilities:US:Cha… :Slate Expenses:Fo… :Restaurant -30.66 USD` and `Hoogle Payroll Income:US:Ho… :Salary Assets:US:B…:Checking`.

| Capture | Register (Vanguard, 2016) | Journal (2016-08) |
| --- | --- | --- |
| Letter portrait | 0 cut | 0 cut |
| A4 portrait | 0 cut | 0 cut |
| Letter landscape | 17 "…" | 1 "…" (`Transfering accumulated savings to other ac…`) |
| A4 landscape | 20 "…" | 18 "…" |

Control: portrait paper drops to the stacked layout and prints `Investing 60% of cash in RGAGX` and `Transfering accumulated savings to other account` whole. Repeated from a fresh load.

## Cause

- `dashboard/src/features/journal/components/journal-lines.tsx:55` gives the entry opener (narration/payee) `truncate`, and lines 279, 299, 326, 362, 370, 387, 465 and 471 truncate the payee, narration and account segments for the wide container layout. On screen the full text is one click or hover away; on paper it is gone.
- `dashboard/src/common/components/ledger-layout/ledger-print.css` releases the shell's height and overflow for print but nothing in the Journal's cells, so the screen's `text-overflow: ellipsis` survives into the print tree whenever the paper is wide enough for the line layout.

## Fix

Owned by `dashboard`. Under `@media print`, the Journal and account register wrap instead of truncating: the opener, payee, narration and account spans get `white-space: normal; overflow: visible; text-overflow: clip` (for example `print:whitespace-normal print:overflow-visible` on those classes, or one rule scoped to the journal table in `ledger-print.css`), and long account names may break at `:`. Screen rendering is unchanged.

## Definition of done

- The A4 and Letter landscape PDFs of `/ledger/open_ledger/example/account/Assets:US:Vanguard?time=2016` and `/journal?time=2016-08` contain no "…" in any row, and `pdftotext` finds `Investing 60% of cash in RGAGX`, `Liabilities:US:Chase:Slate` and `Transfering accumulated savings to other account` whole. Portrait output and the on-screen layout at 1440px and 390px are unchanged.
- A rendered test asserts the print rule on the journal row's opener and account spans (or the computed print style), and fails on the current code. Dashboard gates pass: `yarn format:check`, `yarn lint`, `yarn test`, `yarn build`.

## Dedupe

Searched `.pm/**` for print with journal/register and ellipsis, truncate, landscape: no item. [w5/1518](../../../w5/done/1518.md) is a compact note row cutting its comment on screen (not print). [w4/289](../../done/289.md) kept long amount digits in portrait statement prints. [w5/1395](../../../w5/done/1395.md) is the Query page's print, now fixed in `a327ced22`.

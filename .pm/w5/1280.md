# Overview reads `FY2025` as calendar 2025 whatever the ledger's `fiscal-year-end`: with a 5 April year end, April's Money out says 2,416.78 USD, "View all" opens 7,382.52, and Cash Flow draws 10,828.24 of income under "Money in —" (residual of w3-routine/145)

**Severity:** major (wrong amounts on screen), with a narrow reach: a ledger whose fiscal year ends mid-month, an `FY…` Time filter, and the fiscal year's first or last month. **Owner:** `dashboard` (client only). **Estimate:** 35–50 minutes including tests. **A3:** 5 April is the end of the UK personal tax year, so a UK reader who filters by `FY2025` gets an Overview that contradicts itself. The cards count 1–5 April, but their links and the diagram below them count all of April. w3-routine/145 requires a card and the detail opened from it to cover the same dates. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-11-30 (2026-12-01 UTC) against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`. Local HEAD `13a62dded` has the same code, so this is not deployment lag. Isolated headless Chromium 158, English, signed in as the QA account, on its disposable synthetic ledger `<qa-owner>/qa-20261026-lifecycle`.

## Repro

The ledger holds the generated example data (2023-01-01 to 2025-10-12, USD). The run appended one directive, and the API then returned `fiscalYearEnd: { month: 4, day: 5 }`:

```beancount
2023-01-01 custom "fava-option" "fiscal-year-end" "04-05"
```

`FY2025` is now 2024-04-06 to 2025-04-05.

1. Open `/ledger/<owner>/<ledger>?time=FY2025&month=2025-04`. Financial position reads "Apr 5, 2025", Money in reads `—`, and Money out reads `2,416.78 USD`. Those are the totals for 1–5 April.
2. Look at the Cash Flow diagram under those cards. It draws income of 10,828.24 USD (Hooli 10,479.40 + ETrade 348.84). Its expenses add up to 7,382.52: Taxes 3,984.40, Home 2,591.91, Food 452.61, Health 193.80, Transport 120.00 and Financial 39.80. The page requests `GetLedgerOverview` with `time: "2025-04"`.
3. Choose the first **View all** under Money movement. It opens `/income-statement?time=2025-04`, where Expenses is `7,382.52`. The Top spending rows link to the whole month too, for example `/account/Expenses:Home:Rent?time=2025-04&month=2025-04`.
4. Open `?time=FY2025&month=2024-04`, the fiscal year's first month. Money out reads `5,066.01 USD`, but View all links to `/income-statement?time=2024-04`.

Step 1's Money out repeated on four fresh loads at 1440×1000, and each load also showed the whole month in its links, its request or its diagram. The diagram itself was inspected on one of them. The amount and links repeated at 390×844. The View all click in step 3 was made once. Step 4's link repeated on two fresh loads, and its Money out amount was read on one.

**API control.** Expenses in USD from `getLedgerIncomeStatement`, HTTP 200:

| `time` | Expenses | |
| --- | --- | --- |
| `2025-04-01 - 2025-04-05` | 2,416.78 (no income) | matches the card |
| `2025-04` | 7,382.52 (income 10,828.24) | matches the link and the diagram |
| `2024-04-06 - 2024-04-30` | 5,066.01 | matches the card |
| `2024-04` | 7,542.73 | what the link asks for |

**Working controls, same ledger and option:**

- The same days as explicit dates, `?time=2024-04-06 - 2025-04-05`, narrow both months correctly. For April 2025, Money in and Money out are the same as under `FY2025`, the links use `2025-04-01 - 2025-04-05`, and the diagram draws 2,416.78 of expenses and no income. For April 2024, the links use `2024-04-06 - 2024-04-30`.
- An interior month, `?time=FY2025&month=2024-09`, correctly uses `2024-09`.
- The Financial position card shows the same date, net worth and assets total under `FY2025` as under the explicit dates, in both edge months. Its figures are **not** affected.

## Root cause

`parseConcreteTimeFilter(timeFilter, fiscalYearEnd = 12-31)` (`dashboard/src/features/reports/export/reporting-period.ts:168`) needs the ledger's year end to resolve an `FY` token. `resolveMovementTimeFilter` takes no year end, and calls `parseConcreteTimeFilter(existing)` without one (`overview/lib/overview-utils.ts:497,506`). It therefore reads `FY2025` as 2025-01-01 to 2025-12-31, while the server uses the ledger's option:

- **Last month, April 2025:** calendar 2025 contains all of April, so the overlap is the whole month, `2025-04`.
- **First month, April 2024:** it does not overlap calendar 2025, so the "disjoint" fallback returns the whole month, `2024-04`.

Running the checkout's own parser confirms both the cause and the fix. `FY2025` resolves to calendar 2025 by default and to `2024-04-06`–`2025-04-05` with `{ month: 4, day: 5 }`. Intersecting that second range with each month gives `2024-04-06 - 2024-04-30` and `2025-04-01 - 2025-04-05`, which are the explicit-date control's links.

A fiscal year that ends on a month's last day (12-31, 06-30) does not show the bug. Its edges fall on month boundaries, so the whole-month fallback happens to be right. That, and tests that use only calendar dates, explains why it went unnoticed. w5/1176 (`aa4e38dfa`) gave `financialPositionPeriod` the year end, but its call to this helper does not pass it on.

## Fix

- Give `resolveMovementTimeFilter` the ledger's `fiscalYearEnd` and pass it to `parseConcreteTimeFilter(existing, fiscalYearEnd)`. The derived month is always a concrete calendar range, so it needs no year end. Keep today's rules for full, contained, current, disjoint and unparseable ranges.
- Pass the year end from both callers:
  - `useOverviewMonth` (`overview/hooks/use-overview-month.ts:113`) needs a new argument. In `overview/index.tsx`, read `ledgerData.favaOptions?.fiscalYearEnd` before the hook call at line 241; it is read after it today. This fixes the links (`money-movement-section.tsx:186,241`) and the diagram (`index.tsx:539` → `month-cash-flow.tsx`).
  - `financialPositionPeriod` (`overview/lib/overview-month.ts:127`) already receives it and only needs to pass it on. `overview/loader.ts` uses the same function with the year end, so its preloaded query keeps matching the page's. No wrong figure was seen from this call, but its balance sheet link is also the whole month (`time=2024-04` where the control has `2024-04-06 - 2024-04-30`).
- Make the new parameter required (`FiscalYearEnd | undefined`), so a later caller cannot leave it out by accident. Reuse the existing parser. No API, schema or translation change.

Tests:

- In `overview/lib/__tests__/movement-time-filter.test.ts`, with `{ month: 4, day: 5 }` and `FY2025`: April 2025 gives `2025-04-01 - 2025-04-05`, April 2024 gives `2024-04-06 - 2024-04-30`, and September 2024 gives `2024-09`. The two April cases fail today.
- Keep 12-31 and 06-30 controls. Fix `now` as the existing cases do.
- Add a rendered Overview case that a 5 April year end reaches both the View all link and the diagram's query variables, so that missing the hook's argument also fails.

## Definition of done

On a ledger with `fiscal-year-end "04-05"`, under `?time=FY2025`:

- For April 2025, both View all links, the Top spending links and the Cash Flow diagram's query use `2025-04-01 - 2025-04-05`. The Income Statement's Expenses and the diagram's expenses both equal the Money out card, and the diagram shows no income. This still holds after a reload and at 390px.
- For April 2024, they use `2024-04-06 - 2024-04-30`, and the Income Statement's Expenses equal that month's Money out card.
- September 2024 still uses `2024-09`. Explicit date ranges, 12-31 and 06-30 year ends, and the Financial position card's figures are unchanged.
- The new tests pass, and fail with the fix reverted. Dashboard gates pass (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`).

## Blast radius

All callers of `parseConcreteTimeFilter` were checked:

- **Pass the year end:** `resolveReportingPeriod`, for which the Balance Sheet, Income Statement and Cash Flow pages supply it; `account-balances-card.tsx:286`; and the current-month branch at `overview-month.ts:113`.
- **Does not need it:** `dayBeforeTimeFilter` (`hierarchy-change.ts:71`). Its only caller passes the month's filter after narrowing, never the raw `FY` token.
- **Leaves it out:** `resolveMovementTimeFilter`, whose only callers are the two above.

Mobile has no fiscal-year handling in `mobile/src` or `mobile/app`. The server resolved the period correctly, so REST, GraphQL and MCP need no change.

**Adjacent states:** loading, empty, error and signed-out states do not change, because only the date range passed to existing links and queries does.

**Related open notes:** w5/1255 changes which month Overview opens on, and w5/1256 changes where Financial position rows link. Both touch nearby code, but neither fixes this. If w5/1256 lands first, check its new links against an `FY` filter.

## Dedupe

Searched all of `.pm/**`, including `done/` and `blocked/`, for `resolveMovementTimeFilter`, `dayBeforeTimeFilter`, `fiscal` with Overview, `tax year`, `04-05`, `FY2025` and `FY2026`, and checked `git log -S` for the helper and for `fiscalYearEnd` under `overview/`. w3-routine/145 (done, `86ca45311`) added the overlap rule for explicit date ranges, and this is the case it missed. w5/1255 lists fiscal-year Time filters as unverified, for a different defect. w5/147, 329, 807, 808, 809 and 966 are about the CLI's fiscal periods. w3-routine/568 covers the Accounts card, which already passes the year end.

## Unverified

- The Income Statement was not opened for April 2024. Its total above comes from the API. That month's diagram was not inspected either, although the page did request `time: "2024-04"`.
- The Top spending links' addresses were read, but the links were not opened.
- Not tried: relative fiscal filters (such as `fiscal_year-1`), which this parser does not resolve and so follow its whole-month fallback; filters that join two fiscal years; a year end of 28 or 29 February; account or text filters combined with `FY`; other languages; and the patched behaviour in a browser.
- These pages also logged React error #418. So did the public example with no filter, while the browser's date was 30 November and the server's was 1 December. That matches the condition in open w5/1217, but the error was not traced, and it is not counted as part of this bug.

The probe directive was removed afterwards. `main.bean` was restored byte for byte (same git blob and SHA-256), the year end reads 12-31 again, and the ledger reports only the two missing-include errors it had before. Two extra commits, the probe and its restore, remain in that ledger's history.

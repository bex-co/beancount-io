# With a relative day or week filter, Overview's cash flow diagram and "View all" cover the whole month, not the filtered days: Money in says 5,239.70 USD, but the diagram and the Income Statement it opens say 10,479.40 (gap in w3-routine/145)

**Severity:** major (wrong amounts on screen), with a narrow reach. It needs a relative Time filter that starts or ends partway through a month, such as `day-30 - day` or a `week-N` that crosses into another month. The Time field suggests only years, so these filters have to be typed or come from a link. **Owner:** `dashboard` (client only). **Estimate:** 45–60 minutes with tests. **A2:** Fava accepts these filters, so people moving from it can keep using them. Here, Overview then contradicts itself. [w3-routine/145](../../../w3-routine/done/145.md) says a card and the page it opens must cover the same dates. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-01 (21:00–21:07 UTC) against `https://beancount.io`, entry chunk `main-BBmi61Hs.js`. Local HEAD was `fadded4c7`. Isolated headless browser on macOS, English, UTC, light theme, signed out, on the public `open_ledger/example`, with a fresh browser context for each case. There were no page errors. A filter was set to block mutations and counted none, but it wasn't tested on a real one. Nothing was written.

**Not deployment lag.** The served source maps match local source exactly for `overview-utils.ts`, `overview-month.ts`, `use-overview-month.ts`, `hierarchy-change.ts`, `month-cash-flow.tsx`, `money-movement-section.tsx` and `reporting-period.ts`. The served `overview/index.tsx` is missing only the change from #279, which picks the file for new entries and doesn't affect this.

## Repro

The example's entries end in 2017, so this uses large offsets. **They change every day.** On 2026-12-01, `day-3973 - day-3942` meant 2016-01-15 to 2016-02-15. On another day, use the number of days from each of those dates to today.

1. Open `/ledger/open_ledger/example`. Type `day-3973 - day-3942` into the Time field, then press Enter and Tab. The page shows February 2016.
2. Under Money movement, Money in says **5,239.70 USD**. That's the total for 1–15 February, so it's right.
3. Open **Flows** under the cash flow diagram. Its income rows add up to **10,479.40** (48.64 + 1,200.00 + 9,230.76), which is all of February. The card shows Salary as 4,615.38, but Flows shows 9,230.76.
4. Choose **View all** under Money in. It opens the Income Statement with `time=2016-02`, where Income is **-10,479.40**. Income is negative there by design.

Amounts are in USD. The "Flows" columns are the sums of its income and expense rows:

| Time filter | Month | Money in / out | Flows income / expenses | View all opens | Statement income / expenses |
| --- | --- | --- | --- | --- | --- |
| `day-3973 - day-3942` | Feb 2016 | 5,239.70 / 4,802.25 | **10,479.40 / 7,423.52** | `2016-02` | **-10,479.40 / 7,423.52** |
| Control: `2016-01-15 - 2016-02-15` | Feb 2016 | 5,239.70 / 4,802.25 | 5,239.70 / 4,802.25 | `2016-02-01 - 2016-02-15` | -5,239.70 / 4,802.25 |
| `day-3973 - day-3942` | Jan 2016 | 5,839.70 / 2,647.92 | **10,479.40 / 7,428.69** | `2016-01` | **-10,479.40 / 7,428.69** |
| Control: `2016-01-15 - 2016-02-15` | Jan 2016 | 5,839.70 / 2,647.92 | 5,839.70 / 2,647.92 | `2016-01-15 - 2016-01-31` | -5,839.70 / 2,647.92 |
| `week-561` (2016-W09, 29 Feb – 6 Mar) | Mar 2016 | — / 2,540.33 | **10,516.76 / 7,858.88** | `2016-03` | **-10,516.76 / 7,858.88** |
| Control: `2016-W09` | Mar 2016 | — / 2,540.33 | none / 2,540.33 | `2016-03-01 - 2016-03-06` | none / 2,540.33 |
| Control: `month-130` (all of February) | Feb 2016 | 10,479.40 / 7,423.52 | 10,479.40 / 7,423.52 | `2016-02` | -10,479.40 / 7,423.52 |

The diagram's `GetLedgerOverview` requests ask for the same period as the links: `2016-02`, `2016-01` and `2016-03` for the relative filters.

**How often each case was run:**

- **February with the day filter:** four fresh loads, three at 1440×1000 and one at 390×844. All four showed the same Money in, links and diagram requests. One 1440px load typed the filter, and the others used the address. Money out, Flows income and the statement's Income were read on three of them, including the typed one and 390px. Flows expenses and the statement's Expenses were read on two. The typed load showed the same cards and links after a reload, and its **View all** was clicked after that reload.
- **January with the day filter:** two fresh loads at 1440px for Money in, the links and the requests. The other amounts come from one load.
- **`week-561`, `2016-W09` and `month-130`:** one load each, at 1440px.
- **The explicit day range:** three fresh loads for February and two for January, at 1440px. Flows income and the statement's Income were read on two of the February loads and one of the January loads. Both expense figures come from one load per month.
- In 1440px screenshots of the day filter in February and the week filter in March, the diagram's labels match the Flows rows that are visible.

Only Money in's **View all** was clicked. Money out's **View all** link has the same period. So do the Top sources and Top spending links for the day filter in both months, but none of those links were opened.

**The server reads the relative filter correctly.** `getLedgerIncomeStatement` returned the same totals for `day-3973 - day-3942` and `2016-01-15 - 2016-02-15`: income -11,079.40, expenses 7,450.17 (HTTP 200, one read each). Separate reads for the four month and part-month ranges match the statement totals above. `2016-01` also has -18,000 IRAUSD of income, which isn't in the table.

**Expected:** a relative filter and the same dates written out give the same diagram and links.

## Root cause

- `resolveMovementTimeFilter` limits the selected month to the Time filter (`dashboard/src/features/reports/overview/lib/overview-utils.ts:497`). It reads the filter with `parseConcreteTimeFilter` (`:506`), which understands only concrete dates and periods (`features/reports/export/reporting-period.ts:120`, `:168`). For a relative filter, that returns null, and line 508 falls back to the whole month.
- `useOverviewMonth` passes the result on (`overview/hooks/use-overview-month.ts:113`). It sets the card links (`money-movement-section.tsx:186`, `:241`) and the diagram's period (`overview/index.tsx:531`, `:539`).
- The cards don't use it. Their totals come from the page's own read, which sends the reader's filter to the server. The server replaces relative words with dates before it reads the range (`backend-cluster/ledger/src/foundation/rustledger/directive-filter.ts:1321`, `:1414`).
- For a filter made only of whole calendar months, like `month-130`, the whole-month fallback happens to be right, so the bug doesn't show. The same goes for `quarter-N` and `year-N`, by source.

w3-routine/145 added this overlap rule for explicit dates and kept the fallback for filters it couldn't read. Relative filters are the case it left out.

## Fix

- **Turn relative words into dates before comparing the filter with the month.** Add a small pure function that follows the server's `substitute`: `day`, `week` (ISO weeks), `month`, `quarter`, `year`, `fiscal_year` and `fiscal_quarter`, each with an optional `+N` or `-N`, with or without parentheses, and in ranges. Use it in `resolveMovementTimeFilter`, then parse the result as today. If it can't be read, keep the whole-month fallback. Write it in the dashboard, because packages can't import from each other.
- **Use the server's day as "today".** The cards use it, and a browser can be on a different day (see [w5/1217](../../../w5/1217.md)). With the wrong day, the links could be a day off from the cards. By source, the server uses its own local date (`directive-filter.ts:1500`), and no time zone setting was found in the deploy files that were searched. So use the UTC date for this step, on both the server render and in the browser. Before relying on that, confirm that the hosted server uses UTC. In this run, UTC and the test Mac were on the same date, so it couldn't be told apart. Don't change the `today` that the rest of Overview uses.
- **Don't change `parseConcreteTimeFilter` itself.** Exports use its null result to say "Reporting date unavailable", which [w4/114](../../done/114.md) chose on purpose (`reporting-period.ts:287`).
- **Don't put the relative words in the links instead,** as in `2016-02-01 - day-3942`. By source, the server can read that, but the diagram also needs a concrete start date for its opening balances. `dayBeforeTimeFilter` would return null for a mixed range like that (`hierarchy-change.ts:70`), so the opening read would be skipped (`month-cash-flow.tsx:47-54`). The diagram would then treat every balance as that month's movement.
- **[w5/1280](./source-w5-1280.md) (open) changes the same function** so that it uses the ledger's fiscal year end. The fiscal words need that too. Whichever note is done second should keep both changes.

**Alternative:** have the API return the dates it used. That would be exact in any time zone, and exports could use it too. But it would mean changing GraphQL, REST and MCP together, which is more than this note covers.

This fix has not been tried. The explicit-date controls show the result it should give.

## Done when

- With offsets recalculated for the day of the test, the day filter in step 1 gives the same Flows amounts, links and Income Statement totals as `2016-01-15 - 2016-02-15`, for both January and February. This also holds after a reload, and at 390px.
- The week filter for 2016-W09 gives the same results as `2016-W09` for March. Both **View all** links and the Top sources and Top spending links have the filtered period.
- Filters for whole months, explicit dates, an empty filter, the current month and a filter that can't be read all behave as they do now.
- Exports with a relative filter still say "Reporting date unavailable" (w4/114).
- New cases in `overview/lib/__tests__/movement-time-filter.test.ts` use a fixed date of 2026-12-01: `day-3973 - day-3942` gives `2016-01-15 - 2016-01-31` and `2016-02-01 - 2016-02-15`, `week-561` gives `2016-03-01 - 2016-03-06` for March, and `month-130` gives `2016-02`. The day and week cases fail on the current code. Cover a range that mixes words and dates, the fiscal words, ISO weeks around New Year, and a time when the UTC and local dates differ.
- A rendered Overview test checks that the limited period reaches a **View all** link and both of the diagram's reads, including the opening day. It fails on the current code.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

- A search of `dashboard/src` (without tests) found `resolveMovementTimeFilter` called in two places: `useOverviewMonth`, above, and `financialPositionPeriod` (`overview/lib/overview-month.ts:127`). The second sets the period for the Financial position balances. Those are closing balances. In both months, the six account rows that were read had the same amounts under the day filter and the explicit dates.
- `account-balances-card.tsx` also calls `parseConcreteTimeFilter`, but only for a description that isn't shown when the card has a date. Overview gives it one when it has a date to show.
- `mobile/src` and `mobile/app` don't use these helpers. Their other uses of relative filters weren't checked.
- The server's results are right, so REST, GraphQL and MCP don't change.
- **Other states:** the fix doesn't change the loading, empty, access-denied, expired-session or network-error states. They weren't tested.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `resolveMovementTimeFilter`, `dayBeforeTimeFilter`, `MonthCashFlow`, `overview-month`, rolling and "last 30 days" ranges, and relative filters on Overview or near Money movement and the cash flow diagram. `git log -S` shows `resolveMovementTimeFilter` was added in `a462057cf`. Nothing covers this.

- [w3-routine/145](../../../w3-routine/done/145.md) (done) and [w5/1280](./source-w5-1280.md) (open) are described above. w5/1280 has a different cause: an `FY…` filter is read, but with the wrong year end. It keeps the fallback and lists relative fiscal filters as untried.
- [w4/114](../../done/114.md) (done) is about the dates on exports. It avoided a second relative-date parser for that fix, but its choice doesn't cover these links.
- [w5/1255](../../../w5/1255.md) (open) is about which month Overview opens on, and [w5/1256](../../../w5/1256.md) (open) is about where Financial position rows link.
- [w5/1289](./source-w5-1289.md) (open) is about which accounts the diagram includes.
- [w21/148](../../../w21/done/148.md) (done) is a similar mix of server and device dates, in mobile's Budget.

## Unverified

- **An everyday filter such as `day-30 - day`.** The disposable test ledgers have no recent income or spending, and nothing was written to add some.
- Relative fiscal filters, mixed ranges such as `2016-02-01 - day`, `+N` offsets, and a relative range that includes the current month.
- Which time zone the hosted server uses, and what happens when its date differs from the browser's.
- Relative filters combined with an account or text filter. Signed-in readers and private ledgers.
- The week filter at 390px, and its February part.
- Other languages, the dark theme, real phones, Firefox and Safari.

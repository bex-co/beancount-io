# A hierarchy chart goes blank when its section nets to the opposite sign: American Airlines' Equity draws nothing and says "0 MUSD (0.0%)" with no account, above a table that reads 4,912; a mixed section that still draws claims shares of 219.2% and 126.6%

**Severity:** major. On public ledgers, with no filter, the chart shows nothing and its tooltip states a false zero. The table below it is right, and no data is changed. **Owner:** `dashboard` (client only). **Estimate:** 45–60 minutes including tests. **A3:** public company ledgers are a main way visitors meet the product, and a company with a shareholders' deficit gets an empty Equity chart. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-11-30 (2026-12-01 UTC) against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`, local HEAD `7e8d31209`. The served chunk `utils-CasywyoO.js` has the same net-total and zero-check code, so this is not deployment lag. Isolated headless Chrome 158, English, light theme, At Cost. Read-only: nothing was written for this finding.

## Repro

Each chart was hovered at 30 points across its whole area (24 on the first `example` load and on the control). Signed in as the QA account, which does not own these ledgers.

1. Open `/ledger/open_ledger/american-airlines/trial-balance?view=equity`. The chart under **Equity Hierarchy** is empty. Every point reads **`0 MUSD (0.0%)`** with no account name. There is no "No Data Available" message. The table reads Equity **4,912** (Adjustments 688, CommonStockAndAPIC −7,431, OtherComprehensiveIncome 4,343, RetainedEarnings 7,312).
2. Open `/ledger/open_ledger/example/trial-balance?account=Liabilities%3AUS%3AChase%3ASlate&time=2016-05&view=assets`. **Assets Hierarchy** is empty, and every point reads `0 USD (0.0%)`. The table reads Assets −10,240.11.
3. Open `/ledger/open_ledger/appfolio/trial-balance?view=equity`. This section nets to its usual sign, so the chart draws, but only two tiles fill it: **`560.92 MUSD (219.2%)`** RetainedEarnings and **`324.12 MUSD (126.6%)`** CommonStockAndAPIC.

| Page | Net in the table | Chart | Fresh loads |
| --- | --- | --- | --- |
| American Airlines, Trial Balance Equity | 4,912 | blank | 2 at 1440px, 1 at 390px |
| American Airlines, Balance Sheet `?view=equityBreakdown` | 4,224 | blank | 1 |
| AutoZone, Trial Balance Equity | 15,193.951 | blank | 2 |
| Airbnb, Trial Balance Equity | 3,505 | blank | 1 |
| `example`, Assets (step 2) | −10,240.11 | blank | 2 |
| AppFolio, Trial Balance Equity | −255.934 | draws, shares over 100% | 2 |

It does not matter whether the children share one sign (AutoZone) or have mixed signs (American Airlines, Airbnb).

**How common it is.** An API read of 20 public company ledgers (`getLedgerTrialBalance`, at cost) found 7 whose Equity nets to a debit and has children of both signs: American Airlines, Allegion, Airbnb, Best Buy, Blackstone, Cal-Maine Foods and Adobe. Only American Airlines and Airbnb were opened in the browser. AutoZone was not in that scan.

**Control.** `/ledger/open_ledger/example/trial-balance?filter=%23trip-boston-2017&view=liabilities` nets to its usual sign and draws normally: `539.25 USD (100.0%) Liabilities:US:Chase:Slate`. No console errors were recorded there or in step 2. Console errors were not collected on the other pages.

## Root cause

`dashboard/src/features/reports/balance-sheet/hierarchy-tree-map.tsx` gives every node its **net** total (line 123) with the section's display sign (line 145). A tile's size cannot be negative:

- **Blank chart.** ECharts 6.0.0 changes a value below 0 to 0 (`TreemapSeries.js:335`). The section's root is the only item in `data` (line 208), so it is the only child of ECharts' unnamed top node. With that child at 0, `initChildren` finds a sum of 0 and draws no children (`treemapLayout.js:242-243`), whatever the accounts hold. The unnamed tooltip fits that top node, which has the name `""` and the value 0.
- **No empty message.** The check at line 155 only catches a net of exactly 0, so a negative net gets past it. The reverse is also wrong: +100 and −100 net to 0, so that chart is treated as having no data.
- **Shares over 100%.** The share is the tile's value divided by the net (lines 162 and 184-185). Accounts with the opposite sign reduce the net but have no tile, so the drawn tiles add up to more than 100%.

A local simulation ran the installed ECharts layout on plain data. With today's values, American Airlines' figures and a single −10,240.11 account both gave a top node of 0 and no tiles. This was not patched dashboard code.

Fava picks one sign per chart from the root's net balance, keeps the balances with that sign, and uses `+` when the net is 0 (`hierarchies()` in `frontend/src/charts/hierarchy.ts`, upstream `main`, read 2026-11-30).

## Fix

In `HierarchyTreeMap`:

- Pick the chart's sign from the section's displayed net, after `inverse`. Use `+` when the net is 0.
- Size each account by its own balance when it has that sign, and by 0 otherwise. Leave group values unset, so ECharts adds up their children (`completeTreeValue`). An account with children needs its own tile for its own balance, or that money disappears. That part is [1284](./source-w5-1284.md), so do the two together or do 1284 first.
- Keep the signed amount separate from the size. The tooltip shows the amount with the display sign it has now, so American Airlines' RetainedEarnings reads −7,312. When a group's tooltip shows, it keeps the group's net amount from the table.
- Divide shares by the total of the drawn tiles. A group's share is its drawn size over the same total.
- Show "No Data Available" only when there is nothing to draw, not when the net is 0.

As in Fava, accounts with the other sign get no tile. The table still lists them. Colors, labels, disabled clicks (w3-routine/125) and localized percentages (w2/133) stay the same. No API, schema, dependency or translation change is needed.

In the simulation, this sizing gave American Airlines three tiles: RetainedEarnings (59%), OtherComprehensiveIncome (35%) and Adjustments (6%). The all-negative case drew one full tile, +100/−100 drew the +100 account, and an ordinary 300/100 section stayed at 75%/25%.

**Tests.** In `balance-sheet/__tests__/hierarchy-tree-map.test.tsx`, cover an all-negative section, a mixed section that nets negative, a mixed section that nets positive, one that nets to 0, and an ordinary one, each with and without `inverse`. Some current fixtures will need to change:

- "should negate values when inverse is true" expects a root value of −500, which is the value that blanks the chart.
- Several fixtures set only `balanceChildren`. They need real own balances. `overview/components/__tests__/persian-percent.test.tsx` also tests this tooltip.

The tests mock the chart, so they cannot show a blank canvas. Also run the real ECharts layout (`react-echarts/__tests__/runtime.test.ts` already builds a treemap) and do the browser check below.

## Definition of done

- American Airlines' Equity draws RetainedEarnings (59.2%), OtherComprehensiveIncome (35.2%) and Adjustments (5.6%) on Trial Balance, at 1440px and 390px. Its Balance Sheet Equity breakdown, AutoZone's and Airbnb's Equity, and the `example` Assets link in step 2 all draw tiles. No tooltip is unnamed or reads 0 for a section that has money.
- AppFolio's Equity reads 63.4% and 36.6%. On every page above, the shares of the tiles add up to 100%, apart from rounding.
- A section whose accounts cancel out still draws. One with no balances still says "No Data Available".
- The Boston trip control does not change.
- The new tests fail with the fix reverted, and the dashboard gates pass (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`).

## Blast radius

`HierarchyVisualizationCard` is the only production caller of `HierarchyTreeMap`. It draws ten charts: the five Trial Balance tabs, Income and Expenses on Income Statement, and Assets, Liabilities and Equity on Balance Sheet. The line and bar charts and the statement tables use other code. Mobile has no treemap. REST, GraphQL and MCP return the right balances.

**Adjacent states:** loading, denied, expired session and failed reads do not change, because the chart only draws data that has already loaded.

**Related:** [1284](./source-w5-1284.md), [1285](./source-w5-1285.md) and [1286](./source-w5-1286.md) are separate bugs in the same component, each with its own cause. They touch the same lines, so land them one after another. Open [1271](../../../w5/done/1271.md) also has a share of the wrong total, but on the Overview's "Top spending", which is different code.

## Dedupe

Searched all of `.pm/**`, including `done/` and `blocked/`, for `HierarchyTreeMap`, `hierarchy-tree-map`, "treemap", "tree map" and blank or empty charts. No existing item covers this. The nearest are w3-routine/125 (clicks moved the chart off-screen), w2/133 (percent format), w5/1268 (printing) and w4/997 (stacked charts that started with every unit hidden). The net total dates from the dashboard's import (`af5339de0`).

## Unverified

- The other five ledgers from the scan, in the browser.
- A nested group that nets to the opposite sign inside a section that draws. From the code it would get no tile, but no page was checked.
- Other conversions, other languages, dark theme, other browsers, and signed-out visitors. The data is public.
- The fix in real dashboard code.

# Hierarchy charts say "No Data Available" when a section has money but none in the main currency: the public example's 401k income reads empty above a table showing −18,000 IRAUSD, and a chart that does draw never says which units it leaves out (gap in w4/997)

**Severity:** minor. The chart says a section is empty when it is not. The table is right, and no data is changed. **Owner:** `dashboard` (client only). **Estimate:** 30–45 minutes including tests. **A2:** foreign-currency income, retirement units and vacation hours are ordinary Beancount, and an empty chart tells the reader they have none. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-11-30 (2026-12-01 UTC) against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`. Local HEAD `7e8d31209` has the same code path: the served chunk `utils-CasywyoO.js` has the same zero check, so this is not deployment lag. Isolated headless Chrome 158, English, light theme, 1440×1000, At Cost, signed in as the QA account, which does not own the public ledger. Read-only: nothing was written for this finding.

## Repro

1. Open `/ledger/open_ledger/example/trial-balance?time=2016&view=income&account=Income%3AUS%3AFederal`. Under **Income Hierarchy** and "Visual representation of example income composition", the chart area says **No Data Available**. The table on the same page reads Income, Federal and PreTax401k, each at **−18,000 IRAUSD**. Two fresh loads gave the same result.
2. Open `/ledger/open_ledger/example/income-statement?time=2016&view=incomeBreakdown&account=Income%3AUS%3AFederal`. It also says **No Data Available**, and its Income table shows the same −18,000 IRAUSD (one fresh load).
3. Open the page from step 1 without the account filter. The chart draws USD only. The table reads Income −129,974.58 USD, **−18,000 IRAUSD** and **−130 VACHR**, but the chart's panel does not mention IRAUSD or VACHR.

**The same thing happens without a filter.** On the QA account's synthetic ledger `<qa-owner>/qa-20261102-units-by-cost` (USD operating currency, in its original state), Trial Balance → Income says **No Data Available**, and the table reads Income and Dividends −12.00 EUR (one fresh load).

**Controls:**

- On that ledger, Liabilities has no balance in any unit. Its chart also says "No Data Available", which is right.
- In step 3, the chart draws its USD accounts normally.

## Root cause

All three report pages pass the ledger's `primaryCurrency` to the chart (`trial-balance-content.tsx`, `income-statement-content.tsx`, `balance-sheet-content.tsx`). In `dashboard/src/features/reports/balance-sheet/hierarchy-tree-map.tsx`, `slimSerializableTreeNode` (line 33, called at line 77) drops every other unit. The total is then 0, so line 155 returns no series (line 157), and the shared `ReactECharts` wrapper shows `ChartEmpty`. The chart never checks for another unit, and the page never lists what was left out.

Other charts already handle this:

- w4/997 fixed stacked charts that hid their only unit: use the operating currency when the data has it, otherwise a unit that the data does have.
- The Overview picks one unit per chart with `chooseDisplayUnit`, and `ChartUnitScope` names the rest: "Amounts are shown in {unit}. Balances in {others} are not included." That text is already translated.

Fava shows one unit at a time too, but it only offers units that have a balance, and it starts on the first of those (`HierarchyChart` in `frontend/src/charts/hierarchy.ts`, upstream `main`, read 2026-11-30).

## Fix

- Choose one unit for each chart from the section's own nonzero balances. Use the primary currency when it has any. Otherwise use `chooseDisplayUnit`'s existing rule, so the choice does not depend on key order. Count each account's own `balance` once, never `balanceChildren`, and never add units together.
- Use that unit for the tile sizes, the total and the tooltip. Pages that already draw in the primary currency keep doing so.
- When other units have a balance, show the existing unit note under the chart. It shows nothing when there is only one unit.
- Show "No Data Available" only when no unit has a balance.
- Reuse the current helpers and the translated message. The chart and the Overview are both in the reports feature, so if the shared code has to move, move it within that feature (for example to `reports/lib` and `reports/components`). Do not copy it.

Choosing the unit in the reader's browser, as Fava does, is out of scope. Conversion, the statement tables and the exports do not change, and neither does the API.

If [1283](./source-w5-1283.md) has landed, a unit counts as present when any account has a nonzero balance in it, even if the section's net is 0. Its sign rule then applies to the unit that was chosen.

**Tests.** In `balance-sheet/__tests__/hierarchy-tree-map.test.tsx` and a rendered `HierarchyVisualizationCard` test, cover:

- a section with only IRAUSD on a USD ledger: it draws in IRAUSD, and its tooltip says IRAUSD;
- USD, IRAUSD and VACHR together: it draws USD, and the note names the other two;
- EUR and GBP with no USD: it always picks the same unit, whatever the key order, and the note names the other;
- one unit only: no note;
- no balance in any unit, or only zero balances: "No Data Available" and no note.

The current test named "should handle multiple currencies by using only specified currency" still holds, because that currency is present.

## Definition of done

- Steps 1 and 2 draw `Income:US:Federal:PreTax401k` in IRAUSD, and the tooltip shows its 18,000 in IRAUSD. Neither page says "No Data Available".
- Step 3 still draws USD, and the note says that IRAUSD and VACHR are not included. This holds at 1440px and 390px, and in one non-English language.
- A USD ledger whose only income is 12.00 EUR draws that income in EUR.
- A section with no balance in any unit still says "No Data Available", with no unit note.
- The new tests fail with the fix reverted, and the dashboard gates pass (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`).

## Blast radius

`HierarchyVisualizationCard` is the only production caller. Its ten charts are the five Trial Balance tabs, Income and Expenses on Income Statement, and Assets, Liabilities and Equity on Balance Sheet. Trial Balance Income and the Income Statement Income breakdown were reproduced, and the other charts come from the code. If the Overview's unit helpers move, rerun the tests for the three charts that show the note (`cash-flow-sankey.tsx`, `month-hero-chart.tsx` and `income-expenses-chart.tsx`) and for anything else that imports them. Mobile has no treemap. REST, GraphQL and MCP return every unit.

**Adjacent states:** loading, denied, expired session and failed reads do not change. Only a chart whose data has loaded can choose another unit or show the note.

**Related:** [1283](./source-w5-1283.md), [1284](./source-w5-1284.md) and [1285](./source-w5-1285.md) are separate bugs in this component. They touch the same lines, so land them one after another. 1283 also covers a net of exactly 0, which reaches the same message for a different reason.

## Dedupe

Searched all of `.pm/**`, including `done/` and `blocked/`, for `HierarchyTreeMap`, `hierarchy-tree-map`, "treemap", "tree map", "No Data Available", "primary currency", `ChartUnitScope`, `chooseDisplayUnit` and empty or blank charts. No existing item covers this. Nearest:

- w4/997 covers stacked bar charts, w4/146 and w4/m21 cover the Overview, and w5/1207 covers the Overview's month chart. None of them changes this component.
- w5/1173 lets the reader convert to any operating currency. It does not change which unit this chart draws.
- w4/1030 quotes the same message, but there the cause was missing parent balances on the Overview.

## Unverified

- Assets, Liabilities, Expenses and Equity in this state. They use the same code.
- Signed-out visitors. The data is public.
- Other conversions, narrow widths, other languages, dark theme and other browsers.
- The fix in real dashboard code.

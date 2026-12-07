# Hierarchy charts leave out money posted to an account that has sub-accounts: with 900 USD on Food and 100 on Food:Restaurants, Restaurants (5%) fills half of the Expenses chart and the 900 has no tile (gap in w4/1030)

**Severity:** minor. The chart gives a small account a large area and hides a larger one, with no note. The table is right, and no data is changed. **Owner:** `dashboard` (client only). **Estimate:** 25–40 minutes including tests. **A2:** posting some entries to `Expenses:Food` and others to `Expenses:Food:Restaurants` is ordinary Beancount, and the chart is there to show where the money went. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-11-30 (2026-12-01 UTC) against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`, local HEAD `7e8d31209`. The served chunk `utils-CasywyoO.js` has the same code, so this is not deployment lag. Isolated headless Chrome 158, English, light theme, signed in as the QA account (owner), on its disposable synthetic ledger `<qa-owner>/qa-20261102-units-by-cost`.

## Repro

1. On a USD ledger with no other expenses, add:

   ```beancount
   2026-01-01 open Expenses:Qa-20261130-Food
   2026-01-01 open Expenses:Qa-20261130-Food:Restaurants
   2026-01-01 open Expenses:Qa-20261130-Rent
   2026-11-02 * "qa-20261130-grocer" "qa-20261130- groceries on the parent account"
     Expenses:Qa-20261130-Food               900.00 USD
     Equity:Opening
   2026-11-03 * "qa-20261130-cafe" "qa-20261130- dinner on the child account"
     Expenses:Qa-20261130-Food:Restaurants   100.00 USD
     Equity:Opening
   2026-11-04 * "qa-20261130-landlord" "qa-20261130- rent"
     Expenses:Qa-20261130-Rent              1000.00 USD
     Equity:Opening
   ```

   The ledger has no errors.
2. Open Trial Balance → Expenses (`?view=expenses`) at 1440px. The chart has two equal tiles, **Rent** and **Restaurants**. At 30 points across the chart, 15 read `1,000 USD (50.0%) …Rent` and 15 read **`100 USD (5.0%) …Food:Restaurants`**. No point showed Food, and its own 900 USD (45% of the total) has no tile.
3. Open Income Statement → Expenses breakdown (`?view=expensesBreakdown`). It shows the same two tiles, 15 points each. At 390px, Trial Balance also shows only those two accounts (10 and 20 points).

Each of the three views was one fresh load. The table on the Trial Balance page is right: Food 1,000.00, Restaurants 100.00, Rent 1,000.00. So is the API: in `expensesHierarchyData`, Food has `balance` 900.00 and `balanceChildren` 1000.00, and Restaurants has 100.00 for both.

**Controls:**

- **Rent** has no sub-accounts, and its tile has the right size (50%).
- **A parent whose child holds another unit is fine.** On `/ledger/open_ledger/example/trial-balance?time=2016&view=expenses`, `Expenses:Taxes:Y2016:US:Federal` holds USD and its sub-account `PreTax401k` holds IRAUSD. Federal gets its own tile, `27,635.92 USD (29.3%)`, because its child is 0 in USD. The bug needs a parent and a child with balances in the same unit.
- **No public example found.** API reads of 30 public ledgers, 24 company ledgers and 6 examples, found no parent with this pattern. The company scan covered all five sections. The example scan left out Equity.

The fixture was removed. `main.bean` is byte-for-byte as it was before the run (blob `64a178bd`, 3,008 bytes), and the ledger has no errors.

## Root cause

`dashboard/src/features/reports/balance-sheet/hierarchy-tree-map.tsx:123-145` gives each node its `balanceChildren` total and adds its children, but never adds the parent's own `balance`. ECharts 6.0.0 fills a parent's whole area with its children, sized by each child's share of the children's total (`treemapLayout.js`, `initChildren`). Restaurants is Food's only child, so it fills all of Food's area, even though Food's value (1,000) includes the 900 that has no tile.

Fava handles this on purpose. Its treemap only draws accounts without children, so "for accounts that have both children and a balance, we want to duplicate them as leaf nodes" (`add_internal_nodes_as_leaves` in `frontend/src/charts/hierarchy.ts`, upstream `main`, read 2026-11-30).

The dashboard has fixed this mistake elsewhere: w4/1030 for the Overview cards and distributions, and w3-routine/m16 for Cash Flow. Neither covered this chart.

## Fix

- When an account has children and a nonzero own balance in the chart's unit, add one extra tile for that balance, inside the account's area. Give it the account's own name. Its label is the last part of that name, its tooltip shows the account's own amount, and it keeps the color family of the account's children.
- Count each balance once. The extra tile uses `balance`, never `balanceChildren`. If group values stay unset, ECharts adds up their children, as [1283](./source-w5-1283.md) suggests.
- Accounts without children, and parents with no balance of their own, do not change.
- Clicks stay disabled (w3-routine/125). No API, schema, dependency or translation change is needed.

In a local simulation that ran the installed ECharts layout on these numbers, today's values gave Restaurants 50% of the area. With the extra tile, Rent had 50%, Food 45% and Restaurants 5%. This was not patched dashboard code.

**Tests.** In `balance-sheet/__tests__/hierarchy-tree-map.test.tsx`, check that:

- a parent with its own balance and one child in the same unit gets a tile for each, and the sizes add up to the parent's total;
- a parent with no balance of its own gets no extra tile;
- a parent whose own balance is in another unit gets no extra tile in this unit;
- a section root with its own balance gets a tile for it;
- in a three-level tree, each balance is counted once.

Current fixtures often set only `balanceChildren`. Give accounts without children a matching own `balance`.

## Definition of done

- With the fixture above, Trial Balance and the Income Statement Expenses breakdown show Rent at 50.0%, Food's own 900 USD at 45.0% and Restaurants at 5.0%. Tile areas match those shares at 1440px and 390px, and the Food tile's tooltip names `Expenses:Qa-20261130-Food`.
- On the `example` page above, Federal still has one tile, and it still reads 27,635.92 USD (29.3%).
- An account with no balance of its own in the chart's unit gets no extra tile.
- The new tests fail with the fix reverted, and the dashboard gates pass (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`).

## Blast radius

`HierarchyVisualizationCard` is the only production caller. Its ten charts are the five Trial Balance tabs, Income and Expenses on Income Statement, and Assets, Liabilities and Equity on Balance Sheet. All ten use the same tree builder. Trial Balance Expenses and the Income Statement Expenses breakdown were reproduced, and the other eight come from the code. Mobile has no treemap. REST, GraphQL and MCP return the right balances.

**Adjacent states:** loading, empty, denied, expired session and failed reads do not change.

**Related:** [1283](./source-w5-1283.md), [1285](./source-w5-1285.md) and [1286](./source-w5-1286.md) are separate bugs in this component. 1283 changes the same sizing code and needs this extra tile, so do the two together or do this one first.

## Dedupe

Searched all of `.pm/**`, including `done/` and `blocked/`, for `HierarchyTreeMap`, `hierarchy-tree-map`, "treemap", "tree map", `add_internal_nodes_as_leaves` (and its older camel-case name), "own balance" and "internal nodes". No existing item covers this. w4/1030 fixed `flattenHierarchy`, which this chart does not use, and w3-routine/m16 fixed the Cash Flow model and tree. Other notes that mention treemaps cover clicks, print and number format. The code dates from the dashboard's import (`af5339de0`).

## Unverified

- Income, Assets, Liabilities and Equity charts with this kind of account. They use the same code.
- A parent and child with opposite signs. The sizing rule for that is in 1283.
- Other conversions, languages, dark theme and browsers.
- The fix in real dashboard code.

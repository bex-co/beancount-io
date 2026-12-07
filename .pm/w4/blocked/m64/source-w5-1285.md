# Hierarchy chart tooltips round every amount to two decimals and drop trailing zeros: a wallet holding 0.00412345 BTC reads "0 BTC (3.2%)", and public pages show "28,800 USD" for 28,800.00 and "324.12 MUSD" for 324.118 (gap in w4/m52)

**Severity:** minor. A small balance reads as 0, and other amounts do not match the table on the same page. No data is changed. **Owner:** `dashboard` (client only). **Estimate:** 20–35 minutes including tests. **A2:** the tooltip is the only place the chart gives an amount. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-11-30 (2026-12-01 UTC) against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`, local HEAD `7e8d31209`. The served chunk `utils-CasywyoO.js` has the same `Math.round(d*100)/100`, so this is not deployment lag. Isolated headless Chrome 158, English, 1440×1000, At Cost.

## Repro

**Public, no sign-in needed.** Open `/ledger/open_ledger/example/trial-balance?time=2016&view=expenses` and hover over the chart. Then open the same page without `view=expenses` for Assets. Compare each tooltip with that account's row in the table:

| Account | Tooltip | Table |
| --- | --- | --- |
| `Expenses:Home:Rent` | `28,800 USD` | 28,800.00 |
| `Expenses:Taxes:Y2016:US` | `51,477.2 USD` | 51,477.20 |
| `Expenses:Health:Vision:Insurance` | `1,099.8 USD` | 1,099.80 |
| `Assets:US:ETrade:VEA` | `4,959.5 USD` | 4,959.50 |
| `Assets:US:Vanguard` | `54,000 USD` | 54,000.00 |

Those were read while signed in. A fresh signed-out context also read `28,800 USD` for Rent.

`/ledger/open_ledger/appfolio/trial-balance?view=equity` changes the number itself: CommonStockAndAPIC reads `324.12 MUSD` for −324.118 in the table, and RetainedEarnings reads `560.92 MUSD` for −560.917 (two fresh loads). The chart flips the sign of Equity on purpose, so only the digits are wrong. The shares on that page are also wrong, which is [1283](./source-w5-1283.md).

**A small balance reads as 0.** This used the QA account's disposable synthetic ledger `<qa-owner>/qa-20261102-units-by-cost`. The run made BTC its first operating currency and added `Assets:Qa-20261130-WalletA` with 0.00412345 BTC and `Assets:Qa-20261130-WalletB` with 0.12567890 BTC. The ledger had no errors.

| View (one fresh load each) | WalletA tooltip | WalletB tooltip |
| --- | --- | --- |
| Trial Balance, Assets | **`0 BTC (0.2%)`** | `0.13 BTC (5.9%)` |
| The same page with `?account=Assets%3AQa-20261130-Wallet.*` | **`0 BTC (3.2%)`** | `0.13 BTC (96.8%)` |

In both views, the table reads 0.00412345 and 0.1256789. That is the table's own formatting for BTC, and this note does not cover it.

**Control.** Amounts with two nonzero decimals match the table: `27,635.92 USD` for `…US:Federal` and `4,398.86 USD` for Restaurant, both on the `example` page above.

Both changes to the ledger were removed. `main.bean` is byte-for-byte as it was before the run (blob `64a178bd`, 3,008 bytes), and the ledger has no errors.

## Root cause

`dashboard/src/features/reports/balance-sheet/hierarchy-tree-map.tsx` turns each amount into a double (line 125). The tooltip then formats it with `formatNum(Math.round(numValue * 100) / 100)` (line 189). That call goes wrong in two ways:

- It always rounds to two decimals, whatever the unit. This turns 0.00412345 BTC into 0.
- It passes no currency, so `formatNumber` does not use the currency's usual decimal places. This is why 28,800.00 USD loses its zeros.

`dashboard/AGENTS.md` sets the rule: use `useFormatNumber()(value, currency, fractionDigitsOf(source))`, pass the API's decimal string where the amount must stay exact, and keep the source's digits for commodities. Other report charts follow it, including `line-chart.tsx` in the same folder. This tooltip was missed.

## Fix

- Keep each node's exact decimal string for the tooltip, and use the double only to size its tile. An account without children uses its own `balance`, and a group uses `balanceChildren`. If [1284](./source-w5-1284.md) has landed, a parent's extra tile uses that parent's own `balance`.
- When `inverse` is set, change the sign with `negateDecimalNumber` (`common/lib/beancount/decimal-number.ts`).
- Format it with `formatNum(amount, currency, fractionDigitsOf(amount))`, and remove the rounding. Keep the existing sign rules and the localized share (w2/133).
- If a node has no exact amount in this unit, show 0 in that unit's format. Never show `NaN`.

No API, schema, dependency or translation change is needed.

**Tests.** In `balance-sheet/__tests__/hierarchy-tree-map.test.tsx`, call the real tooltip formatter with:

- `28800.00` USD, which must read `28,800.00 USD`;
- `324.118` MUSD, with and without `inverse`;
- `0.00412345` BTC, which must not read 0;
- a JPY amount, which has no decimal places;
- `9007199254740993` USD, which a double cannot hold exactly;
- a node with no balance in this unit.

Run one case with `render_commas` off, and one in German or Persian. `overview/components/__tests__/persian-percent.test.tsx` calls this formatter with only `name` and `value`. Update it to pass whatever the new formatter reads, and keep its share checks.

## Definition of done

- On the two `example` pages, the five amounts in the table above match their table rows, with two decimals. AppFolio's tooltips read `324.118 MUSD` and `560.917 MUSD`.
- On a BTC ledger with those wallets, WalletA reads `0.00412345 BTC` and WalletB shows its value without rounding.
- `27,635.92 USD` and `4,398.86 USD` do not change. Shares do not change, except where 1283 fixes them.
- The new tests fail with the fix reverted, and the dashboard gates pass (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`).

## Blast radius

`HierarchyVisualizationCard` is the only production caller. Its ten charts are the five Trial Balance tabs, Income and Expenses on Income Statement, and Assets, Liabilities and Equity on Balance Sheet, and all use this tooltip. Trial Balance was checked live, and the other pages come from the code. A search of `dashboard/src` for this `Math.round(… * 100) / 100` pattern, leaving out tests, found only this line. The API returns exact strings, so REST, GraphQL and MCP are not involved. Mobile has no treemap.

**Adjacent states:** loading, empty, denied, expired session and failed reads do not change.

**Related:** [1283](./source-w5-1283.md), [1284](./source-w5-1284.md) and [1286](./source-w5-1286.md) are separate bugs in this component. They touch the same lines, so land them one after another.

## Dedupe

Searched all of `.pm/**`, including `done/` and `blocked/`, for `HierarchyTreeMap`, `hierarchy-tree-map`, "treemap", "tree map" and `Math.round(numValue`, and checked every title that mentions a tooltip. No existing item covers this. Nearest:

- w2/133 changed this tooltip's share, not its amount.
- w3-routine/110 gave it an explicit locale.
- w5/1204 fixed missing zeros in the Income Statement's Period data.
- w4/126 and w4/254 fixed digits in the account and BQL chart tooltips.
- w4/m52 and w4/m53 set the exact-digits rule. Neither milestone's README mentions this chart.

## Unverified

- Income Statement and Balance Sheet tooltips in the browser. They use the same component.
- Other languages, `render_commas` off, currencies with zero or three decimal places, and very large amounts.
- The fix in real dashboard code.

# Converted to a token recorded past eight decimals, the statements cut that token's own recorded balance to eight places: an account holding 1.234567890123456788 QAETHX reads "1.23456789 QAETHX" on the Balance Sheet, Trial Balance and Period data, where Units and `bea report balance-sheet -x QAETHX` keep every digit (gap in w5/1507, `a4ec4850a`)

**Severity:** minor (financial presentation: no stored amount changes, but a recorded quantity loses ten digits only in the conversion that names its own commodity). **Owner:** `dashboard` (`features/reports/lib/display-amount.ts`). No API change. **Estimate:** 30–45 minutes including tests. **A1/A2:** `conversion-currencies` lists the commodities a holder wants statements in, and an ETH holder lists ETH. On-chain exports and agent-written ledgers record ETH and ERC-20 amounts to 18 decimals (wei), so their ETH accounts read differently in the ETH view than in every other view and in `bea`.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-09, 05:35–06:05 UTC, checking `a4ec4850a` (w5/1507). Local production build of `main` at `f4890d8c3`, served on loopback against the production API, because production still serves `main-ieMZqlva.js`, which predates `a4ec4850a`. QA-owned headless Chromium, 1440×1000, English, light theme, no filters. Signed in as the QA owner on its disposable `qa-` ledger. The fixture below was appended to `main.bean` (ledger commit `6bda0e1`) and removed afterwards (`517ea28`, same blob `64a178bd` as the pre-run snapshot).

## Repro

1. Append to a USD ledger:

   ```beancount
   2026-01-01 custom "fava-option" "conversion-currencies" "USD BTC JPY KWD QAETHX"
   2026-01-01 open Assets:Eth
   2026-01-01 open Assets:Usd
   2026-01-01 open Equity:Opening
   2026-10-01 * "opening"
     Assets:Eth        1.234567890123456789 QAETHX
     Equity:Opening   -1.234567890123456789 QAETHX
   2026-10-01 * "cash"
     Assets:Usd        99.00 USD
     Equity:Opening   -99.00 USD
   2026-11-01 price QAETHX 3456.78 USD
   ```

2. Open **Balance Sheet** and choose **Converted to QAETHX**, then the same on **Trial Balance**, and open **Period data**.

| Row | Units / At Cost / Converted to BTC | Converted to QAETHX (dashboard) | `bea report balance-sheet -x QAETHX --allow-errors` |
| --- | --- | --- | --- |
| `Assets:Eth` (recorded, nothing to convert) | `1.234567890123456788 QAETHX` | `1.23456789 QAETHX` | `1.234567890123456788 QAETHX` |
| `Assets:Usd` (converted) | `99.00 USD` | `0.02863937 QAETHX` | `0.028639369586725218 QAETHX` |

The same 18-digit account reads in full under every other conversion, so the precision depends on which view the reader picked, not on the ledger. Converted to BTC (recorded at 8 places) shows no loss, which is why w5/1507's BTC fixture did not catch it. A tiny balance survives (`0.000000000000000001 QAETHX` keeps all 18 places, because the bound widens for leading zeros), so a large recorded balance in the same view is cut while a dust balance is not.

## Cause

- `features/reports/lib/display-amount.ts:14-30` `boundConvertedCommodityAmount` rounds every balance in the conversion unit to `quotientFractionDigits` (8 places, `common/lib/format/format-derived-decimal.ts:12-15`) whenever the conversion names a non-ISO unit. It cannot tell a converted quotient from a balance that was already in that unit, and the unit's recorded precision is not consulted.
- Callers: `features/reports/balance-sheet/hierarchy-list.tsx:492` (Balance Sheet, Income Statement, Trial Balance and Cash Flow account lists), `features/reports/components/use-period-amount.ts:19` (Period data and the chart text built from it), `features/reports/export/amount.ts:15` (Markdown and print), and `features/reports/trial-balance/lib/trial-balance-summary.ts:52` (Trial Balance valuation lines). The lists and Period data were observed; the exports and valuation lines share the helper and were not exercised.

## Fix

Bound a named non-ISO conversion at no fewer places than the unit is recorded with in the ledger: `max(quotientFractionDigits(value), recorded places of the unit)`. The recorded places can come from the units view of the same statement (the hierarchy's unconverted balances in that unit) or from the ledger's postings, as Holdings already reads `unit_places` through BQL (`features/ledger-data/holdings/holdings-statement.ts:23-25`). Keep the 8-place bound for units recorded at 8 or fewer places, so w5/1507's BTC case still reads `3.02233333 BTC`. Tests: an 18-decimal unit named as the conversion keeps its recorded balance digit for digit in the list, Period data and Markdown, a converted quotient in the same unit is bounded at the recorded places, and BTC keeps its existing bound.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `boundConverted`, `quotientFractionDigits`, `Converted to ETH`, `8 decimals`, `eight decimals` and `recorded precision`. w5/1507 (done, `a4ec4850a`) introduced the bound and tested BTC only. w21/594, w21/782 and w31-routine/147 (done) fixed 18-decimal quantities read through a double, a different path. w5/1361 (done) bounds `{{…}}` / `@@` quotients. Not deployment lag: the bound is on `main`.

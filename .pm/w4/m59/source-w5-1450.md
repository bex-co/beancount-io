# Holdings fails with "The service is temporarily unavailable" on any ledger that holds a lot at a zero cost (a stock grant or airdrop at `{0 USD}`) or an asset or liability account whose only posting is a zero amount (a `0.00 EUR` statement line, as on the public `open_ledger/adyen` today), and every hosted holdings read fails with it, for every account: BQL `cost(sum(position))` over a group whose costs add up to nothing crashes the w31-routine/358 guard, which reads `positions[0].units` of an empty inventory

**Severity:** major (regression). The three main Holdings views stop loading, and the error says the service is down, so the reader keeps pressing Try Again. Hosted holdings on GraphQL and REST answer `SERVICE_UNAVAILABLE` for the whole ledger, even for an account that holds no such lot. Before the 2026-12-05 backend deploy, the same lots loaded as rows with an empty Book Value (w5/1432). The hosted read also answered then, though it left the lots out. w31-routine/354's fix, which counts them, shipped in the same deploy and now never gets to answer. **Owner:** `ledger` (`backend-cluster/ledger/src/foundation/rustledger/inventory-cost-guard.ts`). No API shape change. **Estimate:** 20–30 minutes including tests. **A1/A2:** employee stock grants, RSUs and crypto airdrops are booked at `{0 USD}`. Holdings is the page a newcomer opens to see their portfolio, and the hosted holdings read is what an agent calls for it.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-05 against `https://beancount.io`. The served entry chunk was `main-Dw0TwE7V.js` and the backend was the one redeployed that day. Local HEAD was `c8c3e7002`. Isolated headless Chromium at 1440×1000, en-US, UTC, signed in as the QA owner of the disposable synthetic ledger `<qa-owner>/mcp-agent-eval`. The probe was committed in `9104c046` and removed in `9ad22ef2`. `main.bean` is back to blob `f1a0b83c` (2,817 bytes) with 0 errors.

## Repro (synthetic, appended to the ledger, then restored)

```beancount
2026-07-01 open Assets:Qa:Brokerage
2026-07-01 open Assets:Qa:Wallet
2026-07-01 open Income:Qa:Grants
2026-07-01 open Equity:Qa:Contrib

2026-09-01 * "qa" "zero-cost stock grant"
  Assets:Qa:Brokerage   100 QAZC {0 USD}
  Income:Qa:Grants        0 USD

2026-09-02 * "qa" "bought lot"
  Assets:Qa:Brokerage    10 QAZC {5.00 USD}
  Equity:Qa:Contrib    -50.00 USD

2026-09-03 * "qa" "zero-cost airdrop"
  Assets:Qa:Wallet      100 QAAD {0 USD}
  Income:Qa:Grants        0 USD

2026-11-01 price QAZC 7.50 USD
2026-11-01 price QAAD 2.00 USD
```

(Observed with `Qa20261205w3p` in place of `Qa` in the account names. The probe also held unrelated entries for other checks.)

1. Open `/ledger/<owner>/<ledger>/holdings`, then **Holdings by Account** and **Holdings by Currency**. Each one shows **Error loading data** and "The service is temporarily unavailable. Please try again shortly." **Try Again** gives the same result. Its `QueryShell` request answers HTTP 200 with `errors[0].extensions.code` `SERVICE_UNAVAILABLE`, "Ledger API is temporarily unavailable". **Holdings by Cost Currency** loads, because its book value is `sum(cost(position))`.
2. The same through GraphQL `queryShell` and `queryShellText`, which REST `query`/`query-text` and MCP `runBqlQuery`/`runBqlQueryStructured` share:

   | Query | Answer |
   | --- | --- |
   | `SELECT account, cost(sum(position)) WHERE account = "Assets:Qa:Wallet" GROUP BY account` | `SERVICE_UNAVAILABLE` |
   | the same `WHERE account ~ "Grants"` (only `0 USD` postings) | `SERVICE_UNAVAILABLE` |
   | `SELECT account, cost(sum(position)) GROUP BY account` (whole ledger) | `SERVICE_UNAVAILABLE` |
   | the same `WHERE account = "Assets:Qa:Brokerage"` (zero-cost lot beside a 5.00 lot) | `50.00 USD` |
   | `sum(cost(position))`, `units(sum(position))`, `value(sum(position), today())` over the Wallet | `{}`, `100 QAAD`, `200.00 USD` |

3. Hosted holdings: GraphQL `getLedgerHoldings(account: "Assets:Bank", groupBy: "account")` answers `SERVICE_UNAVAILABLE`, and REST `GET /api-gateway/v1/ledgers/<owner>/<ledger>/holdings?account=Assets:Bank` answers `503` `SERVICE_UNAVAILABLE`, for an account that holds no such lot. The detail query (`backend-v2/src/features/ledger/utils/holdings.ts:79` `holdingsDetailQuery`) groups the whole ledger by lot, so one zero-cost lot anywhere fails every holdings read. The MCP `holdings` resource reads the same `LedgerFinanceService.getHoldings`; it was not exercised.

**Controls:** the same queries answer on the public `open_ledger/example` and `open_ledger/crypto-example`, which hold no zero-cost lot. `getLedgerHoldings` on `open_ledger/example` answers too. With the probe in place, Overview, Balance Sheet, Trial Balance, Income Statement, Statistics, Commodities, Accounts, Cash Flow, Journal and the probe's account pages all loaded with no API error. They value lots in TypeScript, not through this guard. Each failure repeated from a fresh page load or request, and the Wallet's `cost(sum(position))` failed on all four separate requests.

## Cause

Reproduced in process at HEAD `c8c3e7002` through `queryLedgerFilesResultInProcess` (`engine.ts`) on the repro: `TypeError: Cannot read properties of undefined (reading 'units')` at `inventory-cost-guard.ts:175` (`currencyOf` in `oneLabel`), called from `wrongSum` (`:127–130`).

- For `cost(sum(position))`, the guard runs the SELECT again with `sum(cost(position))` added and checks each group with `oneLabel(cell.positions)`.
- A zero-cost lot's cost and a `0 USD` posting add nothing to that probe, so the probe cell is `{"positions": []}`.
- `oneLabel` reads `currencyOf(positions[0])` before `every()`, so an empty array throws.
- The TypeError escapes as a 500, and backend-v2 reports it as a dependency outage.

The guard came in with `f13541538` (w31-routine/358) and went live in the 2026-12-05 deploy. The guard it replaced (`cost-of-sum-guard.ts`, `currencyCount`) counted the currencies of an empty inventory as zero. `__tests__/inventory-cost-guard.test.ts` has no case for an empty probe cell. A group whose units net to zero is not affected: the engine keeps a zero position there, so `oneLabel` gets one.

## Fix

- `oneLabel([])` is `true`. An inventory with no positions holds no units, so the engine's one Amount cannot add other currencies under its name. The query then answers as it did before the deploy: the Wallet's `book_value` is `{}`, which stock beanquery 0.2.0 also returns as an empty inventory (w31-routine/354). `inventory-calls.ts` and `inventory-value-guard.ts` have no other `positions[0]` read.
- Tests: add a jest case in `inventory-cost-guard.test.ts` whose probe row holds `{ positions: [] }`. It must answer rather than refuse or throw, and it fails with the change reverted. Add a live case to `verify:rustledger` or the `scripts/bql-oracle` corpus: a zero-cost lot alone, an account with only `0 USD` postings, and a zero-cost lot beside a costed one, each with `cost(sum(position)) … GROUP BY account` against stock.

## Definition of done

- On production, with the repro on a disposable ledger, Holdings, Holdings by Account and Holdings by Currency load at 1440×1000. The Wallet row reads 100 QAAD and 200.00 USD of market value; its Book Value presentation is w5/1432's. The queries in step 2 answer. Restore the ledger afterwards.
- `getLedgerHoldings` and REST `…/holdings` answer for `Assets:Bank` as without the probe. With the airdrop alone, they read 100 QAAD at a 0 USD basis and 200.00 USD of market value, which is w31-routine/354's done criterion.
- Read-only on production: `/ledger/open_ledger/adyen/holdings?view=holdings` and `?view=by-account` load for a signed-out visitor at 1440×1000, with an `Assets:Current:OtherFinancialAssets` row that holds nothing rather than an error; `getLedgerHoldings(ledgerId: "open_ledger/adyen", groupBy: "account")` and REST `GET /api-gateway/v1/ledgers/open_ledger/adyen/holdings` answer instead of `SERVICE_UNAVAILABLE`/503.
- The new tests fail with the fix reverted. In `backend-cluster/ledger`: `yarn typecheck`, `yarn lint`, `yarn test` and `yarn verify:rustledger` pass.

## Blast radius

Callers of `cost(sum(position))` were searched:

- dashboard `features/ledger-data/holdings/holdings-statement.ts:28,39,49,51`. These are the default, By Account and By Currency views; By Currency also uses it inside `only(…)` for the average cost.
- backend-v2 `features/ledger/utils/holdings.ts:84`, behind MCP, REST and GraphQL holdings.
- Any user query on the Query page, MCP, REST or GraphQL.
- None in `mobile/`, `cli/` or `skills/`.

`balancesCorrect` (the `cost(balance)` path) skips a cell that is not an Amount and was not seen to fail. `value(sum(position))` over the same group answered, so the w31-routine/360 guard was not seen to fail.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `reading 'units'`, `oneLabel`, `inventory-cost-guard`, `cost-of-sum-guard`, `collapsedInventoryCostError`, and `temporarily unavailable`/`SERVICE_UNAVAILABLE` with holdings or zero cost. Nothing covers this.

- w31-routine/358 (done) introduced the guard.
- w31-routine/354 (done) made hosted holdings count zero-cost lots, and that now fails as described here.
- w5/1432 (open) is the presentation of the `{}` Book Value. It becomes observable again once this is fixed.
- w31-routine/188 (done) is a different engine panic with the same message.

Not deployment lag: HEAD fails the same way in process. Rechecked `origin/main` at `c8c3e7002` before filing.

## Unverified

The MCP `holdings` resource and `runBqlQuery`, which share the same code but were not called. The mobile app, which reads no holdings query. Narrow viewports, where the error view is the same.

## Also on a public gallery ledger, no write needed (2026-12-05)

Extended by `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-05 against `https://beancount.io`, entry chunk `main-Dw0TwE7V.js`, local HEAD `19b2c5b2a`, isolated headless Chromium at 1440×1000, en-US, UTC, both signed in and signed out. Every read below is read-only.

The trigger is wider than a zero-cost lot: any `Assets`/`Liabilities` group whose postings are all zero amounts gives the same empty probe cell. The public `open_ledger/adyen` books one balance-sheet line as `Assets:Current:OtherFinancialAssets  0.00 EUR` (`main.bean:103`, the 2021-12-31 statement), and that one posting breaks its Holdings today:

| Read | Answer |
| --- | --- |
| `/ledger/open_ledger/adyen/holdings?view=holdings` and `?view=by-account` (signed out, and as the QA owner) | **Error loading data**, "The service is temporarily unavailable"; `QueryShell` HTTP 200 with `SERVICE_UNAVAILABLE` |
| `?view=by-currency`, `?view=by-cost-currency` | load (grouping by currency folds the zero line into the EUR cash) |
| `SELECT account, cost(sum(position)) WHERE account = "Assets:Current:OtherFinancialAssets" GROUP BY account` | `SERVICE_UNAVAILABLE`, twice |
| the same for `Assets:Current:TradeReceivables` and `Liabilities:NonCurrent:CashSettledShareBased`, which net to zero after a `pad` | `{}`: an account that nets to zero is not a trigger |
| GraphQL `getLedgerHoldings(ledgerId: "open_ledger/adyen", groupBy: "account")`; REST `GET /api-gateway/v1/ledgers/open_ledger/adyen/holdings` | `SERVICE_UNAVAILABLE`; `503` |

In process at HEAD `19b2c5b2a`, a three-account ledger with `Assets:OtherFinancialAssets 0.00 EUR` in its opening statement throws `TypeError: Cannot read properties of undefined (reading 'units')` at `inventory-cost-guard.ts:175` for `cost(sum(position)) … GROUP BY account`, both for that account alone and for `WHERE account ~ "^Assets"`; `sum(cost(position))` over it is `{"positions": []}`. A receivable of `200.00 EUR` collected later answers `0.00 EUR`. The fix above covers it; add an all-zero asset account to the new tests.

Sweep of all 263 `open_ledger/*` ledgers, read-only: the four Holdings statements, `getLedgerBalanceSheet` (`at_cost`, `at_value`, `units_by_cost`, monthly), `getLedgerIncomeStatement` (`at_cost`, `at_value`), `getLedgerCommodities` with `getLedgerManagedPrices`, and `getLedgerJournal`. Only `adyen` failed, and only on the two Holdings statements above. On `example`, `stock-example`, `crypto-example`, `real-estate-example` and `adyen`, the Balance Sheet and Income Statement account trees (at cost, at market value, in units), the net worth's last point, the commodity price lists and the register's per-date running balance of every account that holds no lot at cost match Fava 1.31 on the same files. The Holdings statements match Fava's BQL on `example` and `stock-example` row for row.

## MCP confirmation: the hosted holdings read fails on 24 public ledgers (2026-12-05)

Extended by `/qa-find-bugs-mcp` (`mcp-qa` routine, w31-routine) on 2026-12-05 against `https://beancount.io/api-gateway/mcp` (`beancount-mcp` 1.0.0, protocol `2025-11-25`, unpinned read/write API key, read-only calls on public ledgers), local HEAD `edb05cae6`.

The hosted holdings read fails on more ledgers than the dashboard's Holdings statements. backend-v2's `holdingsDetailQuery` (`holdings.ts:79`) runs `cost(sum(position)) … GROUP BY account, currency, …` over the whole ledger with no `WHERE`, so any account whose postings are all zero amounts trips the guard, Income and Expenses included. A company ledger that writes an empty income-statement line, such as `Expenses:ResearchAndDevelopment  0 MUSD` in `open_ledger/autozone` (`FY2024/FY2024.bean:77`), loses its holdings read although it holds no lot at all.

| Read | Answer |
| --- | --- |
| MCP `resources/read beancount://open_ledger/<name>/holdings` and REST `GET /api-gateway/v1/ledgers/open_ledger/<name>/holdings`, for each of `adyen`, `alaska-air`, `autozone`, `berkshire-hathaway`, `best-buy`, `delta-air-lines`, `dicks-sporting-goods`, `disney`, `dollar-general`, `estee-lauder`, `fedex`, `gamestop`, `home-depot`, `kroger`, `levi-strauss`, `lowes`, `lululemon`, `minimax`, `nike`, `quantumscape`, `starbucks`, `target`, `tjx`, `walmart` | JSON-RPC `-32000` `SERVICE_UNAVAILABLE` "Ledger API is temporarily unavailable" with the "A dependency is down" hint; REST `503` |
| the same on `open_ledger/3m` and `open_ledger/example` (controls) | answer (0 and 7 groups) |
| MCP `runBqlQuery` `SELECT account, cost(sum(position)) AS c GROUP BY account ORDER BY account` on `open_ledger/autozone` | `SERVICE_UNAVAILABLE`; `units(sum(position))` in its place answers 21 rows |

The 24 are every ledger of the 263 `open_ledger/*` ledgers on which that `runBqlQuery` text fails in process at HEAD (`TypeError … (reading 'units')` at `inventory-cost-guard.ts:175`); stock beanquery 0.2.0 answers it on all 263, with `()` for each zero-only account. Minimal synthetic repro, no lot anywhere:

```beancount
2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Zero USD
2026-01-01 open Equity:Opening
2026-02-01 * "zero"
  Expenses:Zero   0 USD
  Assets:Cash    10 USD
  Equity:Opening
```

`SELECT account, cost(sum(position)) GROUP BY account` throws at HEAD; stock answers `Assets:Cash (10 USD)`, `Equity:Opening (-10 USD)`, `Expenses:Zero ()`. `docs/mcp.md` (line 2082) teaches agents `cost(sum(position))` for a total cost, so an agent following it on such a ledger is told to retry a dependency that is up.

**Add to the Definition of done:** the MCP `holdings` resource, REST `…/holdings` and `getLedgerHoldings` answer on the 24 ledgers above (read-only, no write needed), and the new tests include an Expenses account whose only posting is `0 USD`. The rest of the same sweep (each ledger's load errors and 44 BQL queries against stock 3.2.3 and beanquery 0.2.0) found only differences already on record.

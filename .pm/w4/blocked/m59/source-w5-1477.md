# A ledger with a managed price include loses every feed price once two of its files hold same-day lots, pads or balances: `open_ledger/crypto-example` values BTC at its 2026-09-15 buy (75,637.79 USD) instead of the feed's 46,610.17, Holdings shows a −7.47% loss where the ledger's own prices give −36.35%, and Commodities still reads every feed "Up to date" (regression from w31-routine/369)

**Severity:** major (regression). Market values, unrealized gains and `getprice` are wrong without a word: the feed is fetched and validated, the page says it is current, and the books never see it. **Owner:** `backend-cluster/ledger` (`foundation/rustledger/source-slice.ts`, `foundation/rustledger/cross-file-lots.ts`). No API shape change. **Estimate:** 30–45 minutes including tests. **A1/A3:** `open_ledger/crypto-example` is the public showcase for managed price includes, and Holdings is the page a visitor opens on it. An agent that reads hosted holdings, `value()` or `getprice` for a crypto or stock ledger gets the last purchase price as today's quote.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-06, 12:50–13:20 UTC, against `https://beancount.io`, production entry chunk `main-ieMZqlva.js` with the redeployed backend. Local HEAD `1d81749e5`. Isolated headless Chromium at 1440×1000, en-US, UTC, signed in as the QA account, every mutation blocked. Everything here is read-only on public ledgers. The oracle was `bea` 0.5.0 on a copy of the ledger's files (read through `getLedgerFile`), with `prices/live.bean`'s nine includes pointed at local copies of the feeds fetched at 12:57 UTC.

## Repro (production, read-only)

1. Open `/ledger/open_ledger/crypto-example/commodities`. **Managed price sources** lists BTC/USD, ETH/USD, SOL/USD, ADA/USD, UNI/USD, COMP/USD, USDC/USD, DAI/USD and USDT/USD, each **Up to date · Latest price Dec 6, 2026**. GraphQL `getLedgerManagedPrices` agrees: `freshness: "recent"`, `latestPriceDate: "2026-12-06"`, `error: null` for all nine. The price-history list under it has AETH, ARTNFT, CUSDC, STETH, UNIV2ETHUSDC and WETH, but no BTC/USD or any other feed pair.
2. Signed in, `GET https://beancount.io/prices/BTC-USD` ends with `2026-12-06 price BTC 46610.17 USD` (133 points). ADA's last point is 0.12782 USD.
3. Open `/ledger/open_ledger/crypto-example/holdings`. `Assets:Crypto:Coinbase:BTC` 0.10 BTC (bought 2026-09-15 at 75,637.79) reads Price **75637.79**, Market Value 7563.7790 USD, Unrealized 0. `Assets:Crypto:Binance:ADA` 8000 ADA reads Price 0.2872, its own cost.
4. Query: `SELECT getprice("BTC", "USD", 2026-12-06), getprice("ADA", "USD", 2026-12-06), getprice("BTC", "USD", 2026-11-16)` returns `75637.79`, `0.2872`, `75637.79`.
5. `getLedgerBalanceSheet(conversion: "at_value")` gives `Assets:Crypto:Coinbase:BTC` `{"USD":"13863.7790"}`, its cost basis.

| Holdings view (2026-12-06) | Page | `bea` with the feeds |
| --- | --- | --- |
| By Currency, BTC: price / market value / unrealized | 75637.79 / 25,111.75 USD / −15.97% | 46610.17 / 15,474.58 USD / −48.22% |
| By Currency, ETH | 2418.09 / 17,107.87 USD / +21.77% | 1435.40 / 10,155.38 USD / −27.72% |
| By Cost Currency, all USD-cost holdings | 76,231.32 USD / −7.47% | 52,433.66 USD / −36.35% |

Units, cost and book value agree row for row. The same comparison on `open_ledger/stock-example`, `open_ledger/example` and `open_ledger/real-estate-example`, which have no managed include, matches `bea` exactly in all four Holdings views. That is the working control.

## Synthetic repro (local, ledger service at `1d81749e5`)

`parseLedgerFilesInProcess` and `queryLedgerFiles` over this file map, with the overlay's virtual key written by hand:

```beancount
; main.bean
option "operating_currency" "USD"
include "https://beancount.io/prices/BTC-USD"
include "b.bean"

2024-01-01 open Assets:Broker
2024-01-01 open Assets:Cash

2024-03-01 * "buy in main.bean"
  Assets:Broker   1 QAX {10 USD}
  Assets:Cash   -10 USD

2024-03-02 * "buy BTC"
  Assets:Broker   0.1 BTC {50000 USD}
  Assets:Cash   -5000 USD

; b.bean
2024-03-01 * "buy in b.bean"
  Assets:Broker   1 QAX {11 USD}
  Assets:Cash   -11 USD

; "https:/beancount.io/prices/BTC-USD" (the managed-price overlay's key)
2026-12-05 price BTC 46000.00 USD
2026-12-06 price BTC 46610.17 USD
```

- As written: the snapshot has **no** BTC price, no error, `getprice("BTC", "USD", 2026-12-06)` is `50000` (the buy) and the BTC holding is valued at 5000.0 USD.
- Control, with `b.bean`'s buy moved to 2024-03-04: both feed prices are there, `getprice` is `46610.17` and the holding is 4661.017 USD.
- The raw engine (`Ledger.fromFiles`) lists the feed prices in both cases. On `crypto-example`'s own files it lists 1,410 directives with the nine feeds' 2026-12-06 points, and the snapshot keeps 254, none of them from a feed.

## Cause

- `cross-file-lots.ts` `stockOrderedSource` (w31-routine/178, w31-routine/331, w31-routine/375) books a ledger whose same-day lots, pads or balances sit in two files a second time, from one file in stock's order. It writes the dated entries of `loadedFiles(files, entryPoint)`. `source-slice.ts` `includedBy` skips every URL include (`if (isUrlIncludeTarget(target)) continue;`, line 972), so the managed-price overlay's virtual files (`prices/https:/beancount.io/prices/BTC-USD` on `crypto-example`) are never written into that file. `crypto-example`'s files trigger the second booking (`stockOrderedSource` returns a source of 978 lines, with derived STETH prices and 0 feed prices).
- Since w31-routine/369 (`866fbbbbb`, 2026-12-05), `rebookInStockOrder` returns `withStockBookedPrices(directives, stock.directives)` (`cross-file-lots.ts:503`), which makes the snapshot's price set equal to the second run's. Its comment says "Both parses list each written price, so only drawn ones differ", and "one that only `directives` lists goes". A feed price is listed only by the first parse, so every one goes. Before w31-routine/369 the first parse's prices were kept, and w5/blocked/1136 recorded signed-in Holdings valuing BTC at the feed's 64,183.60 on 2026-11-16.
- Every hosted read is built on that snapshot: Holdings, BQL (the materialized stream is written from `snapshot.directives`), statements at market value, the Overview net worth, and the Commodities price list.

## Fix

The overlay's virtual files are part of what the engine loads, so the source helpers should load them too. In `source-slice.ts` `includedBy`, follow a URL include when its resolved key (`resolveIncludeTarget(file, target)`) is present in `files`. The overlay adds a key only for a validated feed, and a missing one is still reported by `reportUrlIncludes`. Then `loadedFiles` and `stockLoadOrder` list the feed file, `stockOrderedSource` writes its prices, and `withStockBookedPrices` sees them in both runs. The same blind spot makes `stock-implicit-prices.ts` `writtenPrices` and `refused-implicit-prices.ts` count feed prices as prices the engine drew under `plugin "beancount.plugins.implicit_prices"` (not reproduced). Check those callers with the change. A narrower fix that only keeps first-run prices from `managedPricePaths` in `withStockBookedPrices` would leave those two wrong.

## Definition of done

- The synthetic repro above, as a ledger test: with same-day lots in two files and a URL include whose virtual key holds the feed, the snapshot lists both feed prices, `getprice("BTC", "USD", 2026-12-06)` is `46610.17`, and the holding is valued at 4661.017 USD. The control (lots on different days) is unchanged, and w31-routine/369's own tests still pass.
- After the next ledger deploy, `/ledger/open_ledger/crypto-example/holdings` shows `Assets:Crypto:Coinbase:BTC` at the BTC feed's latest point, the By Cost Currency market value matches `bea` on the same files and feeds within the feeds' refresh window, and Commodities lists BTC/USD price history.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `withStockBookedPrices`, `stockOrderedSource`, `rebookInStockOrder`, `stock-ordered`, `managed price`, `crypto-example`, `live.bean` and `prices/BTC-USD`. [w5/blocked/1136](../../../w5/blocked/1136.md) is the anonymous `/prices` refresh hitting the login gate, a different cause: here the feed is fetched, validated and reported current. [w31-routine/done/369](../../../w31-routine/done/369.md), [w31-routine/done/178](../../../w31-routine/done/178.md), [w31-routine/done/331](../../../w31-routine/done/331.md) and [w31-routine/done/375](../../../w31-routine/done/375.md) built the second booking. None of them has a managed price include in its tests. [w5/1231](./source-w5-1231.md) is Holdings drawing a price from a purchase where no quote exists. When it was filed, every `crypto-example` commodity had a quote newer than its last purchase. `git log -S withStockBookedPrices` shows only `866fbbbbb`, which predates the live backend (w31-routine/377–389 are deployed). The ledger service at HEAD drops the feed the same way, so this is not deployment lag.

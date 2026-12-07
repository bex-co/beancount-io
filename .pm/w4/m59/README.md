# w4 · m59 — Holdings loads and values every ledger by its own prices

**Worker:** worker1 **Goal:** someone checking what their investments are worth on Holdings, or an agent reading hosted holdings over MCP, REST or GraphQL, gets a complete answer that matches `bea`, instead of "The service is temporarily unavailable" or a price the ledger never stated. **Status:** in progress (t001–t003, t005–t007 done)

**Severity:** major (two production regressions from the 2026-12-05 deploy, plus one dashboard-only valuation gap). **Estimate:** ~2¾h of implementation and verification, ~1½h of closing tasks. Packages: `backend-cluster/ledger` (t001, t002) and `dashboard` (t003). No API shape change; REST, GraphQL and MCP share the one holdings read, so they stay in parity.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | The inventory-cost guard answers an empty probe cell instead of throwing (w5/1450) — **DONE** | 30m | — |
| [t002](./done/t002.md) | Managed feed prices survive same-day lots, pads or balances in two files (w5/1477) — **DONE** | 45m | — |
| [t003](./done/t003.md) | Dashboard Holdings prices from `price` directives only, as the holdings read does (w5/1231) — **DONE** | 60m | — |
| [t004](./t004.md) | Production check after deploy: holdings match `bea` on every surface | 30m | t001, t002, t003 |
| [t005](./done/t005.md) | Adoption surface — **DONE** | 15m | t001, t002, t003 |
| [t006](./done/t006.md) | Simplify — **DONE** | 20m | t005 |
| [t007](./done/t007.md) | Test coverage — **DONE** | 40m | t005 |
| [t008](./t008.md) | Closeout | 15m | t004, t007 |

## Definition of done

- On production, GraphQL `getLedgerHoldings`, REST `/holdings` and the MCP `holdings` resource answer, with no `SERVICE_UNAVAILABLE`, on every one of the 24 public ledgers that failed on 2026-12-05, and on a ledger holding a zero-cost lot or an all-zero account. A costed group holding more than one currency is still refused.
- On `open_ledger/crypto-example`, the managed feed pairs reach the price database: `getprice("BTC", "USD", today)` equals the day's feed close, and all four Holdings views match `bea` run with the feeds.
- Dashboard Holdings values the w5/1231 fixture at cost, with no price for a pair the ledger never quoted, matching Balance Sheet At Market Value and `bea report holdings`. Explicit quotes, inverse pairs and the exclusion of future-dated quotes are unchanged.
- The controls `open_ledger/example`, `stock-example` and `real-estate-example` match `bea` exactly, as before.
- Ledger and dashboard gates pass, and each behaviour has a test that fails on the pre-fix code.

## Source + Goal linkage

- **Source:** `/pm-brainstorm for w4` candidate 1, 2026-12-06, verified against `main` at `774ca3992` and routed to w4 by the user via `/pmx`. It promotes three w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1450.md](./source-w5-1450.md), [source-w5-1477.md](./source-w5-1477.md) and [source-w5-1231.md](./source-w5-1231.md).
- **Evidence:** failures on the shipped production surface.
  - w5/1450 was found 2026-12-05 by `dashboard-qa`, and the same day, independently, by `mcp-qa`: the hosted holdings read fails on 24 public ledgers over MCP and REST.
  - w5/1477 was found 2026-12-06: `open_ledger/crypto-example`, the public showcase for managed price includes, values BTC at its 75,637.79 purchase instead of the feed's 46,610.17.
  - w5/1231 was found 2026-11-27: Holdings invents a price and a gain from the ledger's own purchases.
  - All three re-verified 2026-12-06: 1450 and 1477 reproduced in process at `774ca3992`, 1231 by running the dashboard's own query.
- **Goal linkage:** **A1 — Agent-native accounting.** An agent reading hosted holdings, `value()` or `getprice` gets the ledger's answer, not a refusal or a purchase price. **A2:** a newcomer's first month (two fund purchases, no `price` lines) shows no gain that isn't there.
- **Expected outcome:** readers and agents get complete holdings that agree with the Balance Sheet and `bea`. Production logs show no holdings `SERVICE_UNAVAILABLE` for two weeks after the deploy.
- **Why now:** two of the three are live regressions from yesterday's deploy, on public gallery ledgers and on all three API surfaces. Each day they stay, every agent holdings read on an affected ledger fails. Adoption surface is included because Holdings and the hosted holdings read are surfaces users and agents touch.

## Scope and dedupe

[w5/1432](../../w5/1432.md) (how Holdings presents a zero-cost lot's empty Book Value) and [w31-routine/blocked/185](../../w31-routine/blocked/185.md) (engine `value()` with no price path) stay separate. [w4/1031](../blocked/1031.md) owns Overview's Net Worth disclosure. t004 needs the owner's deploy of ledger, backend-v2 and the dashboard at or after t001–t003.

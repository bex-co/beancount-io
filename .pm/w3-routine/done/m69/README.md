# w3-routine · m69 — Commodities honours the Time filter on every surface

**Worker:** worker3 **Goal:** the commodities read takes an optional Fava `time` window in the ledger service, on REST, GraphQL and MCP, and on the dashboard's Commodities page, and keeps the price points Fava 1.31 keeps for that window. **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Ledger service: keep only the price points inside the `time` window, as Fava's filtered `prices()` does — **DONE** | 30m | — |
| t002 | backend-v2: optional `time` on the commodities read across GraphQL, REST and MCP — **DONE** | 45m | t001 |
| t003 | Dashboard: Commodities shows the Time field and reads prices for it — **DONE** | 45m | t002 |
| t004 | Adoption surface — **DONE** | 15m | t003 |
| t005 | Simplify — **DONE** | 15m | t004 |
| t006 | Test coverage — **DONE** | 30m | t004 |
| t007 | Closeout — **DONE** | 10m | t005, t006 |

## Definition of done

- On a copy of the public `open_ledger/example` ledger, the ledger service's commodities read with `time=2016` returns the pairs and points Fava 1.31's `api/commodities?time=2016` returns: 53 per pair. `2016-03`, a range, a fiscal quarter and a window with no prices (no pairs at all) agree with Fava too. With no `time`, or an empty one, the result is unchanged: 141 per pair. An expression Fava cannot parse is a 400.
- GraphQL `getLedgerCommodities(ledgerId, time)`, REST `GET /api-gateway/v1/ledgers/{owner}/{name}/commodities?time=…` and the MCP `ledgerCommodities` resource (`…/commodities{?time}`) all accept the argument and return the same result. Adapter tests prove it on each surface. The parity suite passes with no new exemption, and `docs/openapi/v1.json` carries the new query parameter.
- The dashboard's Commodities page shows the Time field (and not Account or Filter, which do not narrow prices in Fava either). It sends the URL's `time` with its commodities read, and the managed-price "Reload charts" re-reads the same window.
- Ledger, backend-v2 and dashboard gates pass.
- The live check (production page and API with `time=2016`) happens after the next backend and dashboard deploys. It is not part of this closeout.

## Source + Goal linkage

- **Source:** inbox note 683, kept here as [`source-683.md`](./source-683.md), filed by the 2026-12-06 `dashboard-qa` routine.
- **Evidence:** `/ledger/open_ledger/example/commodities?time=2016` showed 141 points per pair where Fava 1.31 shows 53. No surface takes a `time` argument for this read, the ledger service reads every price, and the dashboard leaves the page out of `FILTERED_PAGES`. Reproduced at `3d0dee3c4` against Fava 1.31 on a copy of the example ledger.
- **Goal linkage:** A1 — an agent asking the API or MCP for one year's prices gets that year, as it would from Fava. A2 — a Fava user moving to Beancount.io finds the Commodities page honouring the Time filter as Fava's does.
- **Expected outcome:** a reader filtering to a year sees that year's price history on Commodities, and an API or MCP client can ask for the same window.
- **Why now:** every other report page and read already takes the Time filter. Commodities is the one page that still reports the whole history under a stated period. Adoption surface is included because the page and the public API change.

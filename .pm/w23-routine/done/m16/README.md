# w23-routine · m16 — Disclose unpriced report conversions

**Worker:** worker1 **Goal:** summary reports that could not convert say so, holdings-style, on REST, MCP and GraphQL **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Derive missing-price legs from converted balances — **DONE** | 40m | — |
| t002 | Summary shapes carry missingPrices (REST and MCP) — **DONE** | 50m | t001 |
| t004 | Docs: report conversion disclosure — **DONE** | 20m | t002 |
| t005 | Adoption surface — **DONE** | 20m | t004 |
| t006 | Simplify — **DONE** | 30m | t005 |
| t007 | Test coverage — **DONE** | 45m | t005 |
| t008 | Closeout — **DONE** | 15m | t006, t007 |

## Dropped

- ~~t003~~ — GraphQL report types carry missingPrices — dropped 2026-10-30: GraphQL returns the raw Fava payload (no summary shape), `w23-routine/050`'s parity test pins it equal to the raw `shape=fava` payload, and its currency-keyed balances already name the unconverted currencies; the silent case was the summary shapes.

## Definition of done

- The balance-sheet, income-statement, overview and interval-totals summaries (REST and the MCP resources) carry missingPrices (a list of from/to legs, present only when non-empty): a conversion target the ledger has no price path for lists the currencies that were not converted, and a fully priced conversion omits it.
- Report values are unchanged; the field is additive. Raw payloads (shape=fava, trial balance, account journal, hierarchy) are documented as already exposing the unconverted currencies through their currency-keyed balances.
- OpenAPI snapshot, CLI client, docs and package gates are green.

## Source + Goal linkage

- **Source:** promoted from `w23-routine/180` (2026-10-30, owner chose holdings-style disclosure); follows w23-routine/156.
- **Goal linkage:** A1 (agent-native accounting) — an agent no longer reads unconverted units as target-currency amounts.
- **Expected outcome:** an agent asking for a EUR report on a USD-priced ledger sees which legs were not converted.
- **Why now:** the silent fallback is the one remaining way a report reads as honest while mixing currencies. Adoption surface included — agent-facing report payloads change.

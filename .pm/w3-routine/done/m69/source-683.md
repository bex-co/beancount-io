# The Commodities page ignores the Time filter, and its price read accepts no time window on any surface

**Severity:** minor (a report ignores the stated period). **Owner:** `backend-cluster/ledger` and `backend-cluster/backend-v2` (REST, GraphQL and MCP parity), then `dashboard`. **Estimate:** over an hour across three packages; promote to a milestone when picked up. Follow-up from the 2026-12-06 `dashboard-qa` routine run that filed w5/1478 (`a826b09be`), on production `main-ieMZqlva.js`.

## Evidence

- `/ledger/open_ledger/example/commodities?time=2016` still shows "Price history with 141 data points" for each pair. Fava 1.31's `api/commodities?time=2016` on the same file returns 53.
- None of the three reads takes a `time` argument:
  - GraphQL `getLedgerCommodities` (`backend-cluster/backend-v2`, `ledger-data-resolver.query.ts` around line 322);
  - REST `commodities`;
  - the matching MCP read (`vocabulary-handler.ts`).
- The ledger service's `getCommodities` (`backend-cluster/ledger/src/features/ledger/service/ledger-data-service.ts`) reads every price.
- The dashboard leaves the page out of `FILTERED_PAGES`, so it neither shows nor honours the Time field.

## What to do

1. Accept an optional `time` on the commodities read in the ledger service, filtering prices the way Fava's filtered `prices()` does.
2. Add the argument to REST, GraphQL and MCP in the same change, following the parity workflow in `backend-cluster/backend-v2/AGENTS.md`.
3. Add the page to `FILTERED_PAGES` and pass the time filter through.

## Done when

- With `time=2016`, `open_ledger/example`'s Commodities page and all three API surfaces return the same price points as Fava 1.31 (53 per pair).
- With no time filter, the result is unchanged.
- The parity suite passes with no new exemption.

## Related

- w5/1278 is the same gap for Documents, but there it is dashboard-only.
- w5/1216, w5/1320 and w5/1358 cover the Commodities charts, not filtering.
- w5/1477 (feed prices dropped from the books) is separate.

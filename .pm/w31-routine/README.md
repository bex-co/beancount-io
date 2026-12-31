# w31-routine — General adoption worker queue (worker1)

**Worker:** worker1 — general-purpose adoption worker; accepts the next highest-impact milestone across packages, topics, and A1/A2/A3 rather than owning a permanent specialty.

## Milestones

- [x] **m1** — [Give GraphQL's nested Fava options, bcio options and bank last-sync reads their REST and MCP twins](./done/m1/README.md) (7 tasks; A1) ← from `/qa-find-bugs-mcp w31-routine LAND=1` (routine `mcp-qa`), 2026-12-06
- [x] **m3** — [Report pages keep what they show when a Refresh fails](./done/m3/README.md) (8 tasks; A2) ← from w31-routine/696, 2026-12-31

## Dropped

- ~~**m2**~~ — Gate GraphQL file writes on new bean-check errors, as REST and MCP do — dropped 2026-12-10: duplicate of blocked [w1/210](../w1/blocked/210.md), which still waits on the owner's choice of how the dashboard and mobile file editors behave once gated. m2's live repro and plan were merged into w1/210 (plan readable at `ac9164891`).
- ~~**002**~~ — Production `/.well-known/mcp.json` reports `revision: "unknown"` — dropped 2026-11-15: the deployed-revision report it asked the owner to feed was removed (see `w22` Dropped, m11), so the field and its variable no longer exist.
- ~~**652**~~ — BQL `sum()` reads NULL for a group whose values are all NULL, where stock reads `0` — dropped 2026-12-27: now an accepted engine difference. The fix (`8499a5f12`, `stock-null-sums.ts`) was removed by the owner's `1bf7cf2b5` with the rest of the stock-compatibility layer, so its live check cannot pass and the rewrite is not to be rebuilt. On main and on production (MCP and REST, 2026-12-27) `HAVING sum(cost_number) = 0` lists no account, and `coalesce(sum(cost_number), 0)`, in `HAVING` too, lists all 12 on the QA ledger. Documented in [the ledger README](../../backend-cluster/ledger/README.md#bql-answers-that-differ-from-stock) and backend-v2 `docs/mcp.md` (`ce8839fb1`, `3c0eed19b`). The note is readable at `ce8839fb1`.
- ~~**653**~~ — BQL `round(x, n)` does not pad to `n` places: `round(12.5, 2)` reads `12.5`, where stock reads `12.50` — dropped 2026-12-27: now an accepted engine difference. The fix (`975bfe748`, `stock-round-places.ts`) was removed by the owner's `1bf7cf2b5` with the rest of the stock-compatibility layer, so its live check cannot pass and the rewrite is not to be rebuilt. The value is the same; only the places differ. On main and on production (MCP and REST, 2026-12-27) `round(12.5, 2)` reads `12.5`, and `round(12.5, 2) + 0.00` reads `12.50`, as stock does. Documented in [the ledger README](../../backend-cluster/ledger/README.md#bql-answers-that-differ-from-stock) and backend-v2 `docs/mcp.md` (`ce8839fb1`, `a275fe8de`). The note is readable at `6ea9fa5a2`.
- ~~**687**~~ — Bank Sync shows a staged CAD row as `-12.50 USD` while the accounts query is loading or has failed — dropped 2026-12-30: fixed by [691](done/691.md) (`9f4bb2620`) without the backend field it waited for. A row whose account was not read shows its number alone, and a failed read offers Try Again. Taking the row's own `currency` (w31-routine/681) would only show that currency a little sooner.

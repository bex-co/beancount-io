# w31-routine — General adoption worker queue (worker1)

**Worker:** worker1 — general-purpose adoption worker; accepts the next highest-impact milestone across packages, topics, and A1/A2/A3 rather than owning a permanent specialty.

## Milestones

- [x] **m1** — [Give GraphQL's nested Fava options, bcio options and bank last-sync reads their REST and MCP twins](./done/m1/README.md) (7 tasks; A1) ← from `/qa-find-bugs-mcp w31-routine LAND=1` (routine `mcp-qa`), 2026-12-06

## Dropped

- ~~**m2**~~ — Gate GraphQL file writes on new bean-check errors, as REST and MCP do — dropped 2026-12-10: duplicate of blocked [w1/210](../w1/blocked/210.md), which still waits on the owner's choice of how the dashboard and mobile file editors behave once gated. m2's live repro and plan were merged into w1/210 (plan readable at `ac9164891`).
- ~~**002**~~ — Production `/.well-known/mcp.json` reports `revision: "unknown"` — dropped 2026-11-15: the deployed-revision report it asked the owner to feed was removed (see `w22` Dropped, m11), so the field and its variable no longer exist.

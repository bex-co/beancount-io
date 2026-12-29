# w5 · m20 — Remove the three legacy REST routes

**Worker:** worker1 **Goal:** someone reading the REST API finds one way to add an entry, read the journal and read a ledger's metadata **Status:** done

## Unblocked

**Unblocked 2026-12-28** by the owner's decision: approve the ADR008 amendment and remove the routes now, without waiting for the traffic reading. The block, set the same day, had asked for 30 days of production traffic because the routes are in the public OpenAPI file. That traffic was never read, so an outside caller, if there is one, gets a 404 after the next backend-v2 deploy.

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Record the contract change — **DONE** | 20m | — |
| t002 | Remove the routes, and keep GraphQL as it is — **DONE** | 60m | t001 |
| t003 | Regenerate the `bea` REST client — **DONE** | 30m | t002 |
| t004 | Adoption surface — **DONE** | 15m | t003 |
| t005 | Simplify — **DONE** | 15m | t004 |
| t006 | Test coverage — **DONE** | 20m | t004, t005 |
| t007 | Closeout — **DONE** | 10m | t006 |

## Definition of done

- The three paths answer as any unknown API path does.
- `git grep -nE "v1/legacy/|v1_legacy_"` finds nothing outside `.pm/` and the history in ADRs and release notes.
- GraphQL `addEntries`, `ledgerMeta` and `journalEntries` behave as before, and their tests pass.
- The checks of backend-v2 and `cli/` pass, the parity suite and `make spec-check` included, with `parity-baseline.json` unchanged.

## Evidence

- On the v1 test server, the three paths give the same answer as an unknown path.
- The 20,287 affected backend-v2 tests, its typecheck and its lint pass. In `cli/`, the static checks, `make spec-check` and 2,073 tests of the REST client and cloud commands pass.
- `legacy-entries-graphql.test.ts` and `legacy-reads-graphql.test.ts` keep what the parity tests proved about GraphQL. Breaking `requestId`, the amount conversion, the pin, the first-ledger choice, the authorization or the refusal wording turns them red, each on its own.
- `decimalQuery`, which only the journal route used, went with it.
- Production still serves the routes until the next backend-v2 deploy.

## Source + Goal linkage

- **Source:** `/pm-brainstorm code deletion and simplification`, 2026-12-28, item 2; user routed to w5.
- **Evidence:**
  - The routes arrived on 2026-09-07 in `d3445ed9c`, to complete API parity. The baseline frozen the day before gives these operations a GraphQL binding only.
  - ADR008's 2026-09-09 amendment keeps the REST routes for "older clients". No client from before 2026-09-07 can have used them. The same amendment took their MCP twins away.
  - In this repository only `bea`'s generated client names them. No hand-written `bea` code calls it, on `main` or in 0.5.0.
  - Not known: callers outside this repository. The owner accepted that risk.
- **Goal linkage:** **A1 — Agent-native accounting:** an agent that reads the OpenAPI file no longer has to choose between a canonical operation and its legacy spelling.
- **Expected outcome:** a developer or agent who writes an entry over REST meets one documented way to do it.
- **Why now:** the owner decided on 2026-12-28. Each week the routes stay in the public contract is another chance for a new caller to adopt them. Adoption surface is included because the public REST contract changes.

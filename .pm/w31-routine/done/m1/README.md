# w31-routine · m1 — Give GraphQL's nested Fava options, bcio options and bank last-sync reads their REST and MCP twins

**Worker:** worker1 **Goal:** An agent or API client reads a ledger's Fava options (fiscal year end, conversion currencies, upcoming-events horizon, …), its beancount.io file-routing options and a bank connection's last sync over REST and MCP, as the dashboard already does over GraphQL, and the parity gate notices the next nested field that has no twin. **Status:** done

**Severity:** minor. **Owner:** `backend-cluster/backend-v2` (adapters, op table, docs), with the OpenAPI snapshot consumers in `cli/` and `backend-cluster/idl/`. **Estimate:** about 3.5–4 hours across seven tasks, following the w6/m3 precedent for `Ledger.options`.

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Root twins, REST routes and MCP resources for Fava options and bcio options — **DONE** | 75m | — |
| t002 | Bank connection rows carry their last sync on REST and MCP — **DONE** | 40m | — |
| t003 | A parity guard for GraphQL nested field resolvers — **DONE** | 30m | t001, t002 |
| t004 | Adoption surface — **DONE** | 20m | t003 |
| t005 | Simplify — **DONE** | 15m | t004 |
| t006 | Test coverage — **DONE** | 35m | t004, t005 |
| t007 | Closeout — **DONE** | 10m | t006 |

## Unblocked

**Unblocked 2026-12-09** — a backend-v2 deploy at or after `5be67368e` cleared it. On 2026-12-09 production's `https://beancount.io/.well-known/mcp.json` and MCP `resources/templates/list` (69 templates, 67 at the live finding) list `beancount://{owner}/{name}/fava-options` and `…/bcio-options`, and the served `/api-gateway/v1/openapi.json` carries both REST paths and the `BankConnection` schema with `lastSync`, all added in `5be67368e`. Production also answers w31-routine/420 (landed later on 2026-12-06) with the member path, so the deploy is newer than this milestone's commit. t007 then reran the live check, recorded in [t007](./done/t007.md), and closed the milestone.

History of the block:

**Milestone blocked 2026-12-06.** Everything except the live check is shipped and green on `main`:
- `5be67368e` (backend-v2): the root twins, the REST routes and resources, `lastSync` on every bank row, the nested-resolver guard, the docs, and the parity tests.
- `f58ce76bc` (cli): the re-pinned spec and regenerated client.

The Definition of done's last bullet can only be observed on production, and production backend-v2 was last redeployed around 2026-12-04, before these commits.

**Unblock:** backend-v2 deployed to production at or after `5be67368e`. Then the worker reruns steps 2 and 3 of the live finding against the QA ledger:
- MCP `resources/read` of `beancount://<qa-owner>/mcp-agent-eval/fava-options` and `…/bcio-options` return the values GraphQL `getLedger { favaOptions bcioOptions }` returns, and `resources/templates/list` lists both templates;
- REST `GET /api-gateway/v1/ledgers/<qa-owner>/mcp-agent-eval/fava-options` and `…/bcio-options` answer 200 with the same values.

With the date recorded, the worker closes t007. **Who can clear it:** the operator (backend-v2 deploy).

## Live finding

Found by `/loopx w31-routine` routine `mcp-qa` (`/qa-find-bugs-mcp w31-routine LAND=1`) on 2026-12-06 against `https://beancount.io`: `beancount-mcp 1.0.0`, protocol `2025-11-25`, an unpinned read/write `bcio_` key on the QA account, the designated synthetic ledger `<qa-owner>/mcp-agent-eval`. Local HEAD `92100fb30`. Read-only; nothing was written. `mcp:conformance` passed 19/19 and the contract replay showed 0 mismatches in the same run.

backend-v2 has six GraphQL field resolvers, five on `Ledger` and one on `PlaidItemType`. `Ledger.attributes` and `Ledger.options` have root twins (`getLedgerAttributes`, `getLedgerOptions`) that REST and MCP bind to; `isStarred` is a documented direct-only action. Three reads have no twin anywhere outside GraphQL:

| Read (GraphQL) | What it holds | REST | MCP |
| --- | --- | --- | --- |
| `Ledger.favaOptions` (`ledger-resolver.query.ts:175`) | the ledger's `custom "fava-option"` values with Fava's defaults: `fiscalYearEnd`, `conversionCurrencies`, `upcomingEvents`, `currencyColumn`, `indent`, `invertIncomeLiabilitiesEquity`, `collapsePattern`, `showClosedAccounts`, … (19 fields) | none | none |
| `Ledger.bcioOptions` (`:188`) | the `custom "beancountio-option"` routing: `defaultFile`, `transactionFile`, `accountFile`, `priceFile`, `balanceFile`, `noteFile`, `padFile`, `budgetFile`, `documentFile`, `receiptBaseFolder`, `receiptStorage` | none | none |
| `PlaidItemType.lastSync` (`plaid-resolver.query.ts:42`) | the connection's last sync: `status`, `timestamp`, `transactionsAdded`, `errorMessage` | absent from `GET …/banks` rows | absent from the `banks` resource and `listBankConnections` rows |

Reproduced in fresh requests:

1. GraphQL `getLedger(ledgerId: "<qa-owner>/mcp-agent-eval") { favaOptions { fiscalYearEnd { month day } conversionCurrencies upcomingEvents currencyColumn } bcioOptions { defaultFile transactionFile } }` → 200, `fiscalYearEnd {12, 31}`, `conversionCurrencies: []`, `upcomingEvents: 7`, `currencyColumn: 61`, `defaultFile: "main.bean"`, `transactionFile: null`.
2. MCP `resources/read` of `beancount://<qa-owner>/mcp-agent-eval/fava-options` (also `favaOptions`, `bcio-options`) → JSON-RPC `-32002` `NOT_FOUND` "No resource template matches that URI". `resources/templates/list` returns 67 templates; the only options one is `beancount://{owner}/{name}/options` (the ten core fields). No tool returns these values.
3. REST `GET /api-gateway/v1/ledgers/<qa-owner>/mcp-agent-eval/fava-options` (also `bcio-options`) → 404 "No such endpoint". `docs/openapi/v1.json` has no such path, and `GET …/options` and the legacy `GET /api-gateway/v1/legacy/ledger-meta` carry neither set.
4. GraphQL introspection of `PlaidItemType` lists `lastSync: PlaidLastSync`. REST `GET …/banks`, MCP `beancount://…/banks` and `listBankConnections` build their rows with `toItemResult` (`plaid-item-service.ts:1269`), which has no such field; the value comes only from the GraphQL loader `plaidSyncLogsByItemId` (`src/server/graphql/loaders.ts`). The QA account has no linked bank, so every surface returns `[]` live; the gap is shown by the schema and source.

What it costs an agent: `docs/mcp.md` says `interval` takes `fiscal_year` only "on a ledger whose `fiscal-year-end` Fava option is not `12-31`", and `fiscal_quarter` only when that year starts on the first of a month, and that `addLedgerEntries` routes each directive "to the file the ledger's own `bcio` options assign". An MCP or REST client cannot read either option; it has to find and parse `custom` lines in the source files itself, which w6/m3 already ruled is not an equivalent API contract. An agent asked whether a bank feed is current sees the connection's status but not when it last synced or what that sync reported, which the dashboard's bank page shows.

## Root cause and repair boundary

The op table (`src/server/api/op-class.ts`) binds root operations only, so a nested field has no op id and the zero-gap parity gate cannot see it. w6/m3 fixed `Ledger.options` this way and scoped these fields out ("Fava UI preferences, fiscal-calendar settings on the separate Fava-options field … are outside this milestone"; its t005 skipped "a nested-field parity guard for `Ledger.favaOptions` / `Ledger.bcioOptions`"). No later item picked them up.

Follow the w6/m3 shape. `LedgerWorkflow.getLedgerFavaOptions` and `getLedgerBcioOptions` already make the access decision and map the ledger service's `fava-options` and `beancountio-options` reads; every new entry point delegates to them, with no second option parser and no new default. Add root twins `Query.getLedgerFavaOptions(ledgerId)` and `Query.getLedgerBcioOptions(ledgerId)`, REST `GET /api-gateway/v1/ledgers/{owner}/{name}/fava-options` and `…/bcio-options`, and MCP resources `beancount://{owner}/{name}/fava-options` and `…/bcio-options` (resources, as `ledgerOptions` is, with the same ADR 0008 D2 `mcpExempt` reason). For `lastSync`, return the same four fields on the REST and MCP bank rows from the same sync-log read, so all three surfaces agree on the value and on `null` for a connection that never synced. Keep the nested GraphQL fields and their values unchanged.

## Definition of done

- On a ledger with `custom "fava-option" "fiscal-year-end" "03-31"`, `"conversion-currencies" "USD EUR"`, `"upcoming-events" "3"` and `custom "beancountio-option" "transaction_file" "txns/{year}.bean"`, the GraphQL root twin, the nested field, REST `GET …/fava-options` / `…/bcio-options` and the MCP resources return the same values field for field; on a ledger with none they return the same defaults (`fiscalYearEnd {12, 31}`, `upcomingEvents 7`, `defaultFile "main.bean"`). Each surface refuses a ledger the credential cannot read the way `options` does, and a pinned key naming another ledger is refused.
- A bank connection with a sync log reads the same `lastSync` on GraphQL, REST `GET …/banks` and `GET …/banks/{itemId}`, the MCP `banks` resources and `listBankConnections`; one with no sync reads `null` on all of them.
- A test fails when a GraphQL `@FieldResolver` on a type a root query returns has no root twin bound in the op table and no written exemption; `Ledger.isStarred` is the one exemption, with its existing reason.
- `docs/mcp.md` and `docs/api-parity.md` name the new reads; `yarn generate-v1-openapi` output is committed; `cli/` `make spec-sync && make codegen` and `backend-cluster/idl/beancount-ledger-cli` `bash codegen.sh` are rerun; `yarn typecheck`, `yarn lint:deadcode`, `yarn format:check` and `yarn test` pass in `backend-cluster/backend-v2`, and the surface-parity debt stays zero.
- Live after a backend-v2 deploy: step 2 and step 3 of the finding return the QA ledger's values instead of `NOT_FOUND` / 404.

## Source + Goal linkage

- **Source:** live MCP QA, `/qa-find-bugs-mcp w31-routine LAND=1` (routine `mcp-qa`), 2026-12-06; the prior scope cut is `.pm/w6/done/m3/README.md` and `.pm/w6/done/m3/done/t005.md`.
- **Evidence:** the four observations under Live finding, each repeated in a fresh request on production, plus the source call sites. Dedupe: `.pm/**` (with `done/` and `blocked/`) searched for `favaOptions`, `bcioOptions`, `fava-options`, `beancountio-option` with REST/MCP, `lastSync` and `nested field`; only w6/m3 names these fields, as out of its scope. Open dashboard notes (w5/1227, w5/1228, w5/1262, w5/1280, w5/1453) read `favaOptions` over GraphQL and ask for no API change. `git log -S getLedgerFavaOptions`, `-S lastSync` and `-S bcio-options` in backend-v2 show no work toward a twin.
- **Goal linkage:** A1 — the root `AGENTS.md` rule that every customer-facing capability reaches REST, GraphQL and MCP; an agent that maintains a ledger needs its fiscal calendar, its conversion currencies, where new entries go, and whether its bank feed is current.
- **Expected outcome:** a Claude Code or Codex session on the hosted MCP reads `beancount://{owner}/{name}/fava-options` before asking for `interval=fiscal_quarter`, reads `bcio-options` before choosing a `path` for `addLedgerEntries`, and sees each bank connection's last sync time and result without a browser; a REST client gets the same from `GET …/fava-options`, `…/bcio-options` and `…/banks`.
- **Why now:** the fiscal-interval and fiscal-year-end refusals (w31-routine/222, w31-routine/326) and the routing rules in `docs/mcp.md` already tell agents to depend on these options, and the parity gate cannot catch this class until the nested-field guard exists. Adoption surface is included: the change adds reads that agents and API clients discover through `resources/templates/list` and the OpenAPI document.

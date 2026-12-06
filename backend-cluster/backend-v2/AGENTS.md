# backend-v2

The GraphQL, REST and MCP API gateway, git proxy and scheduled jobs; `src/__tests__/architecture.test.ts` enforces the import rules, and its allowlists only shrink.

## Dependency and layer rules

- Layers point one way: `api/` adapters → `workflow/` or `service/` → models (`data/`) or client factories. The architecture test fails on imports that point the other way.
- A resolver or handler calls one service; coordinating several services, a transaction or a lock is a workflow, never a resolver, service or `operations/` function.
- Models persist one aggregate: no tier rules, cross-model workflows or cache policy. Redis-backed token and session models are persistence, not caches.
- Depend on the narrowest contract (`I<Name>`, `Pick<IModels, …>`, `Pick<AppConfig, …>`); pass identity and ledger ID as method input, never through services in GraphQL context.
- Protected service and workflow methods take the resolved `Identity` and call the PDP (`src/server/api/authorization/`) before domain work; adapters add no authority of their own (`authz/README.md`).
- A semantic relationship change updates `authz/model.fga` in the same PR.

## Conventions

- Cache keys and TTLs come from `CACHE_KEYS` and `TTL` (`@/shared/cache`); no ad-hoc key strings or raw duration literals.
- Log through a module-scoped child logger from `@/shared/logger` (no `console.*`, no `[module]` tags); never log secrets, tokens or user financial data.
- Tests assert the error class and `category`/`metadata`, not message prose, unless the text is a published contract.
- Ledger-service deadlines live in `src/foundation/fava/api-client.ts`; never add a second timeout in a transport adapter.
- Read ADR 0007 (`../../docs/adrs/ADR007-backend-v2-mcp-surface.md`) before changing `mcp-route.ts`; each rule there fixed a production break.
- Add an env var only for a secret or a deployment-varying value (otherwise a typed default in `src/config/config.ts`); document it in `.env.example` and `README.md`, with placeholders in `deploy/docker-mac` and root `bex.yaml` when they need it.
- Never hand-edit generated clients. After a source contract changes, run `yarn codegen`: the admin spec, the Fava and Gitea clients and the dashboard's agent tool types have no CI drift check.
- `yarn eval*` and `yarn mcp:agent-eval` make billed model calls: run them by hand, never in CI. For agent-eval follow `docs/mcp-agent-eval.md`, never provision a stack, and change `journeys.json` with its oracle test.
- `yarn mcp:conformance <base-url>` only observes, so it is safe against production; it reads QA tokens from the root `.env`, so keep tokens off argv.

## Required API parity workflow

Every customer-facing API capability ships on REST, GraphQL and MCP together — same inputs and defaults, results, side effects, authorization and failures — including backend work a dashboard, mobile or CLI change needs. `docs/api-parity.md` is the contract; ADR 0008 decides which verbs belong on which surface.

- Before editing, find the op's `VERB_TABLE` row in `src/server/api/op-class.ts` and every binding (REST route, GraphQL field, MCP tool or resource). Eligibility comes from `isReachableOn`, not exemption prose or the rate class.
- Every eligible adapter delegates to the same service or workflow method and canonical PDP action; an approximate BQL query or raw-file workaround does not close a gap.
- Don't game the gate: never raise `surface-parity` counts, drop bindings, narrow eligibility, broaden credential permissions or write filler exemptions. `parity-baseline.json` is frozen; never regenerate it.
- A new protocol or credential-policy exception needs a concrete reason in the row's `*Exempt` field and a documented contract change in `docs/api-parity.md` and ADR 0008.
- Prove each eligible surface through its real adapter (HTTP REST, GraphQL execution, an MCP client); mocks showing that adapters call a service prove nothing.
- v1 REST (`src/features/ledger/api/rest/v1/`) is the public API: keep it curl-friendly, and address a ledger as `{owner}/{name}`, never one `{ledgerId}` segment (`%2F` breaks behind Cloudflare and Caddy).

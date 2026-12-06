# beancount-ledger-v2

The ledger service on the GPL `@rustledger/wasm` engine, serving the retired Python service's HTTP contract (`../idl/beancount-ledger.openapi.json`).

- GPL containment: never add `@rustledger/wasm` to a package whose image is published or that ships to a browser, and never commit rustledger's bytes (source, `.wasm`). Publishing this service's own source is fine.
- Responses keep the Python envelope `{"success": true, "data": …}` and the Python `ErrorResponse` shape and codes, never backend-v2's `{ok:false}`; path spellings (`/income-statement`, `/account_last_entries`) stay exact.
- Authority arrives only on `Authorization` and `x-directive-limit-exempt` (`src/server/auth.ts`). The `x-bcio-context` envelope is caller-influenced (ADR 016): never decide authentication, authorization or a limit from it, and never move authority into it.
- `x-directive-limit-exempt` is trusted unauthenticated only because this service publishes no port; never publish one. (`no-published-port.test.ts` reads a compose file that no longer exists, so it always skips.)

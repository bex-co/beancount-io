# beancount-ledger-v2

The ledger service on the GPL `@rustledger/wasm` engine, serving the retired Python service's HTTP contract (`../idl/beancount-ledger.openapi.json`).

- GPL containment: never add `@rustledger/wasm` to a package whose image is published or that ships to a browser, and never commit rustledger's bytes (source, `.wasm`). Publishing this service's own source is fine.
- Responses keep the Python envelope `{"success": true, "data": …}` and the Python `ErrorResponse` shape and codes, never backend-v2's `{ok:false}`; path spellings (`/income-statement`, `/account_last_entries`) stay exact.
- Authority arrives only on `Authorization` and `x-directive-limit-exempt` (`src/server/auth.ts`). The `x-bcio-context` envelope is caller-influenced (ADR 016): never decide authentication, authorization or a limit from it, and never move authority into it.
- `x-directive-limit-exempt` is trusted unauthenticated only because this service publishes no port; never publish one.
- Fix a rustledger bug upstream, not with a compatibility rule here. First confirm it: reproduce it on rustledger's current `main`, compare with stock `bean-query`/`bean-check`, and rule out a documented deviation (its `docs/reference/compatibility.md` and `bql.md`) and an existing issue or PR. Then open an issue and a tested fix PR on `rustledger/rustledger`, one bug each, with a synthetic ledger and no customer or production detail; when the right fix is the maintainer's design choice, open the issue alone and say why. We take the fix by upgrading `@rustledger/wasm` after its release.

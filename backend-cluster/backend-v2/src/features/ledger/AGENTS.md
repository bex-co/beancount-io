# Ledger feature

The ledger GraphQL and REST domain: repositories, entries, reports, collaborators, receipts and BQL.

- Resolve the authenticated caller and the requested ledger separately; never assume the ledger owner is the caller.
- A caller-supplied target file must already exist unless the operation creates a complete ledger template; never write to an un-included file silently.
- Preserve the directive-limit bypass and cache invalidation when changing entry or repository writes.
- `ledger-legacy-resolver.*` only preserves the v1 GraphQL shape; add new behavior to the standard resolver, service and workflow surface.
- `types/fava-api.types.ts` is hand-written: keep it aligned with the generated Fava client (`src/foundation/fava/Api.ts`) and the ledger contract.

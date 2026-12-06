# IDL

OpenAPI contracts and the small CLI clients generated from them; each CLI sub-package owns its scripts (there is no package at `idl/` itself).

- After a spec changes, run `yarn codegen && yarn typecheck` in each affected CLI. `backend-v2.openapi.json` is written by backend-v2's `yarn generate-backend-v2-openapi`, never by hand.

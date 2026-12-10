# w31-routine · m2 — Gate GraphQL file writes on new bean-check errors, as REST and MCP do

**Worker:** worker1 **Goal:** GraphQL `createLedgerFile`, `updateLedgerFile` and `deleteLedgerFile` refuse a change that adds bean-check errors with `VALIDATION_FAILED`, preview it with `dryRun`, commit it deliberately with `allowInvalid`, and report the verdict, exactly as REST `PUT`/`DELETE …/files/{path}` and the MCP `…LedgerFiles` tools do; the dashboard and mobile file editors handle the refusal. **Status:** todo

**Severity:** major. A write that breaks the ledger answers plain success, with no verdict, on one of the three surfaces. **Owner:** `backend-cluster/backend-v2` (workflow, resolvers, docs), then `dashboard/` and `mobile/` (the file editors that call these mutations). **Estimate:** about 4.5 hours across seven tasks.

## Finding

Production `beancount-mcp 1.0.0`, 2026-12-10, a read/write `bcio_` API key (unpinned), the designated QA ledger `mcp-agent-eval` (one file, `main.bean`, 0 errors). The same change goes to each surface: `main.bean` plus one line, `2026-12-10 balance Assets:Cash  1.00 USD`, where the account holds 49.75 USD.

| Surface | Call | Answer |
| --- | --- | --- |
| REST | `PUT /api-gateway/v1/ledgers/{owner}/{name}/files/main.bean` `{content, sha, dry_run: true}` | 200 `valid: false`, `newErrors: ["Balance failed for Assets:Cash: expected 1.00 USD, got 49.75 USD (48.75 too much)" (main.bean:89)]` |
| REST | the same without `dry_run` | 400 `VALIDATION_FAILED` naming the error, `metadata.newLedgerErrors`, hint "…pass `allow_invalid: true` (REST: `allowInvalid`)…". Nothing committed |
| MCP | `updateLedgerFiles {files: [{path: "main.bean", content, sha}]}` | `isError: true`, `VALIDATION_FAILED`, the same error. Nothing committed |
| GraphQL | `updateLedgerFile(ledgerId, path: "main.bean", content: <base64>, sha, message)` | 200 `{path, sha: "2e29aa8a…", commit: "fc5def7b…", notLoaded: null}`. **Committed**, with no error and no verdict; `checkLedger` then reports the failed balance at `main.bean:89` |

The probe commit was reverted with `revertCommit` (`724c2272…`), and `main.bean` is back to blob `f1a0b83c…` with a clean check.

GraphQL also lacks the inputs: its three file mutations take no `dryRun`/`dry_run` and no `allowInvalid`/`allow_invalid` (the live `/api-gateway/schema.graphql`), and `LedgerFileContent` carries no `valid`/`newErrors`/`checked` fields. `op-class.ts` binds them to the same verbs as the REST and MCP writes (`ledger.editFiles.create|update|delete`), so the parity rule covers inputs, results and failure behavior.

## Root cause

- `LedgerWorkflow.createLedgerFile`, `updateLedgerFile` and `deleteLedgerFile` (`backend-cluster/backend-v2/src/features/ledger/workflow/ledger-workflow.ts:1166`, `:1228`, `:1324`) call the ledger service's single-file endpoints (`POST`/`PUT`/`DELETE /ledgers/{o}/{r}/files`, `backend-cluster/ledger/src/api/files.ts:402-488`). Those endpoints check the directive limit and commit; nothing bean-checks the result. The `removeIncludes` delete goes through `change-files`, also ungated.
- The gate is `gateFileWrite` (`src/features/ledger/utils/file-write-gate.ts:392`). REST calls it in `files-handler.ts:281` and `:378`, and MCP calls it in `edit-ledger-files-tool.ts:599` and `:649`. The GraphQL path never calls it.
- Why it was missed: w23-routine/m15 shipped the gate on REST and MCP under the premise "GraphQL has no file-write path (N/A)" (its README; also w23-routine/149 and w23-routine/114, which took `createLedgerFile` for ledger creation). The GraphQL mutations existed then and are what the dashboard and mobile file editors call.

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Gate the three GraphQL file mutations, with `dryRun` and `allowInvalid`, and return the verdict | 90m | — |
| t002 | Dashboard file editor, create-file and upload handle the refusal | 50m | t001 |
| t003 | Mobile file editor and file browser handle the refusal | 50m | t001 |
| t004 | Adoption surface | 20m | t002, t003 |
| t005 | Simplify | 15m | t004 |
| t006 | Test coverage | 30m | t004, t005 |
| t007 | Closeout | 10m | t006 |

## Definition of done

- On a ledger with no errors, GraphQL `updateLedgerFile` with a change that adds a failing balance is refused `VALIDATION_FAILED` with `extensions.newLedgerErrors` naming it and nothing committed. With `dryRun: true` it returns `valid: false` and the same `newErrors` without committing. With `allowInvalid: true` it commits and returns the error under `newErrors`. `createLedgerFile` of a file the ledger loads and `deleteLedgerFile` of a file whose `open`s other files use (with `removeIncludes`) behave the same. Errors the ledger already had never block, as on REST.
- One parity test drives the same change through REST `PUT`/`DELETE`, the GraphQL mutations and the MCP file tools, through their real adapters, and asserts the same refusal, preview and deliberate commit; with the GraphQL gate removed it fails.
- In the dashboard and the mobile app, saving a file change that would break the ledger shows the errors it would add and lets the user save anyway; a clean save behaves as before, and neither client sends the new arguments to a server whose schema lacks them.
- `docs/mcp.md` ("Like entry writes, the `…LedgerFiles` tools refuse…") and `docs/api-parity.md` name the GraphQL mutations among the gated writes.
- After a backend-v2 deploy, the Finding's GraphQL call on production is refused `VALIDATION_FAILED` and commits nothing.

## Source + Goal linkage

- **Source:** `/qa-find-bugs-mcp w31-routine LAND=1` (routine `mcp-qa`), 2026-12-10.
- **Evidence:** the live repro in the Finding (production, 2026-12-10, one GraphQL commit made and reverted on the designated QA ledger); the code path in Root cause.
- **Goal linkage:** A1 — agent-native accounting. An agent or API client on GraphQL can break a ledger and be told "success", where the same change on REST or MCP is refused with the errors named. The parity rule promises one behavior on every surface.
- **Expected outcome:** every file write, on every surface, either refuses a ledger-breaking change, previews it, or records it on purpose, and says which errors it adds. Dashboard and mobile users see those errors at save time instead of later on the errors page.
- **Why now:** the w23-routine/m15 gate is a shipped promise ("REST `PUT`/`DELETE` behave the same"), and the gap is on the surface the first-party editors use. Adoption surface is included because the dashboard and mobile editors change visibly.

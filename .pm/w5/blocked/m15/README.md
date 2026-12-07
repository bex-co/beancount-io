# w5 · m15 — Open a document that `option "documents"` found

**Worker:** worker1 **Goal:** a statement that the ledger's documents folder supplies opens like any other Journal entry — on the dashboard and through GraphQL, REST and MCP — instead of ending on "The requested resource could not be found" **Status:** blocked — see [Blocked](#blocked) (t001–t006 done; the closeout, t007, waits on the production deploy)

**Estimate:** about 1¾h implementation, 2¾h including the standing closing tasks (7 tasks).

## The finding

**Severity:** minor. No data is wrong and the file itself still opens from the row's file name, but every other way into the entry is a dead end. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-03 (08:20–08:31 UTC) against `https://beancount.io`, entry chunk `main-BBmi61Hs.js`. Local HEAD `77489fc3c`; the implicated ledger and dashboard code is unchanged at HEAD, so this is not deployment lag. Isolated headless Chromium, 1440×1000, English, signed in as the QA owner, on the synthetic ledger `<qa-owner>/mcp-agent-eval` (written, then restored byte for byte).

Since w21/738 the ledger service turns a file under an `option "documents"` root into a `document` entry, as Beancount does. The Journal, the Documents page and `getLedgerDocuments` all list it. Opening it fails everywhere:

1. Add `option "documents" "docs"` to `main.bean`, an opened account `Expenses:Food:Coffee`, and a file `docs/Expenses/Food/Coffee/2026-08-05.receipt.txt`. Add an ordinary control: `2026-08-04 document Expenses:Food:Coffee "docs/manual receipt.txt"` with that file.
2. Open the Journal for `Expenses:Food:Coffee` (`?account=Expenses:Food:Coffee`) and turn on Entry types → **Document**. Both documents are listed. The account page's journal uses the same dialog; it was not opened in this run.
3. Click the 2026-08-05 row. Entry Context opens with the heading "Document", then **"The requested resource could not be found."** and a **Try Again** button. Try Again asks again and fails again; it can never succeed.
4. The entry's link `/ledger/<owner>/<ledger>/entry/<hash>` answers **HTTP 404 "Page not found"**.
5. Control: the 2026-08-04 row opens normally: `Location: main.bean:103`, the directive's text, Delete and Save.

This run used the same layout with a root `qa-20261203-docs` and the account `Expenses:Qa-20261203:Café`, so the folder name had an accented letter. The control used the same account, but its file path had no accent. A path without an accent was not tried. The cause traced below doesn't depend on the name, because a discovered document has no source line at all.

API evidence, same session (hash `82aa2d66…` from the Journal):

| Call | Discovered document | Control (`document` line) |
| --- | --- | --- |
| GraphQL `getLedgerJournal`, `includeSource: true` | listed, `source: null` | listed, `source: {path: "main.bean", lineno: 103, …}` |
| GraphQL `getLedgerEntryContext` | `NOT_FOUND` "Entry with ID '82aa2d66…' not found", hint "Entry hashes change when an entry is edited or an identical twin is deleted; read fresh ones with `listLedgerEntries`" | slice, sha256sum, `generated_from: null` |
| REST `GET /api-gateway/v1/ledgers/<owner>/<ledger>/entry-context?entryHash=…` | HTTP 404, the same `NOT_FOUND` | — |

So the journal already knows this entry has no source text (`source: null`), while entry context denies the entry exists and tells an agent its hash is stale, which it is not. MCP `getEntryContext` and the `ledgerEntryContext` resource call the same service (`backend-v2/src/features/ai-agent/tools/ledger-context-tools.ts`), so they answer the same way (not called live in this run).

## Root cause

- `backend-cluster/ledger/src/foundation/rustledger/document-discovery.ts:120` creates each discovered document with `markGeneratedDirective` and no source id. It has no line in any ledger file, by design ("there is no text to edit or delete").
- `backend-cluster/ledger/src/features/ledger/service/ledger-journal-service.ts` `getContext` (from line 1212) finds the directive by its hash, falls back to that same hash as `sourceEntryHash` because there is no source id, and asks `findEntrySliceAsync` for a source block. There is none, so line 1233 throws `entryNotResolvableError`, which is `NotFoundError` (line 159) unless an amortize or link plugin is on. The source-slice lookup used by edits and deletes (line 845) fails the same way.
- `dashboard/src/features/journal/components/entry-context-panel.tsx` `EntryContextError` (line 123) shows any read error with Try Again (line 144). `features/journal/loaders/entry-loader.ts:24` turns the failed read into `notFound()`.

## Blocked

**Blocked 2026-12-06.** Every implementation and closing task that can run here is done (t001–t006). The fix is on `main` through `9553de9ee`: the ledger service answers entry context for a discovered document with `document_file`, refuses its edit, delete, batch delete and move by name, backend-v2 carries the field on GraphQL, REST and MCP, and the dashboard shows the entry read-only with a link to its file.

What is left is the Closeout, t007. Its definition of done is observed on production with the repro fixture, and production does not deploy from `main` on its own. The change landed minutes before this block, so no production build can include it yet.

- **Blocker:** the ledger service, backend-v2 and the dashboard on production predate `9553de9ee`.
- **Unblock:** the owner deploys the ledger service, backend-v2 and the dashboard from `main` at or after `9553de9ee`. Deploy the ledger service and backend-v2 before the dashboard, or with it: the dashboard's Entry Context query asks for `document_file`, and a gateway without that field fails the query for every entry.
- **Who can clear it:** the owner. This repository cannot deploy.
- **Next step once deployed:** run t007 on a disposable QA ledger with the repro fixture, restored afterwards. Check each definition-of-done bullet: the Journal dialog, the account-page journal and `/entry/<hash>` show the read-only view; GraphQL, REST and MCP return `document_file` and no `NOT_FOUND`; the source edit and delete refusals name the file on all three surfaces and write nothing; the `document` line control still opens, saves and deletes. Then run `/pm unblock w5/m15` and `/pm done w5/m15/t007`.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Ledger: answer entry context for a discovered document, and refuse its edit and delete by name — **DONE** | 35m | — |
| t002 | backend-v2: carry the read-only document marker on GraphQL, REST and MCP — **DONE** | 30m | w5/m15/t001 |
| t003 | Dashboard: show a discovered document read-only in Entry Context and on its entry page — **DONE** | 40m | w5/m15/t002 |
| t004 | Adoption surface — **DONE** | 15m | w5/m15/t003 |
| t005 | Simplify — **DONE** | 15m | w5/m15/t004 |
| t006 | Test coverage — **DONE** | 20m | w5/m15/t004, w5/m15/t005 |
| t007 | Closeout | 10m | w5/m15/t005, w5/m15/t006 |

## Definition of done

With the repro fixture above on a disposable ledger (restored afterwards):

- Clicking the discovered document in the Journal and on the account page opens Entry Context with its date, account and file. There is no error, no Try Again, no source editor, no Save and no Delete. A sentence says it comes from the documents folder, and a link opens the file in Files.
- `/ledger/<owner>/<ledger>/entry/<hash>` for it answers HTTP 200 with the same read-only view.
- GraphQL `getLedgerEntryContext`, REST `entry-context` and MCP `getEntryContext` return the entry for that hash, with the read-only marker and the file's repository path, and no `NOT_FOUND`.
- `updateEntrySource` and `deleteEntrySource` for that hash refuse with an error that names the file and says to rename or delete it instead, on all three surfaces. Nothing is written.
- The `document` line control still opens, saves and deletes as today. Generated copies (`generated_from`) and managed prices are unchanged.
- Each package's gates pass: `backend-cluster/ledger` and `backend-cluster/backend-v2` per their `AGENTS.md` (including backend-v2's parity suite and OpenAPI snapshot), and the dashboard's `yarn format:check && yarn lint && yarn test && yarn build`.

## Source + Goal linkage

- **Source:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-03, filed as a milestone because the fix spans the ledger service, the API gateway and the dashboard.
- **Evidence:** the repro and API table above, from production on 2026-12-03. Dedupe: searched `.pm/**`, including `done/` and `blocked/`, for `option "documents"`, discovered, document discovery, entry context, `getEntryContext`, `NOT_FOUND` and "requested resource could not be found". w21/738 and w21/758 added discovery and its errors, w31-routine/021, w31-routine/027, w31-routine/149 and w31-routine/181 cover roots, renames and deletes, and w1/342 covers plugin-made line numbers. None covers opening a discovered document. No commit on `main` touches this path in `getContext`.
- **Goal linkage:** A1 and A2. An agent that lists entries and then reads one gets `NOT_FOUND` with advice to refresh a hash that is not stale, so it loops or gives up. A person who files statements in the documents folder, the layout Beancount and Fava recommend, can't open them from the Journal.
- **Expected outcome:** every entry the Journal lists can be opened on the dashboard and through each API. A discovered statement reads as a read-only entry that points at its file.
- **Why now:** discovery shipped in w21/738 and is now live, so every ledger that uses `option "documents"` hits this with each statement it files. The fix is contained: one service branch, one additive API field and one read-only view.
- **Adoption surface included:** the MCP tool description and the entry-context REST and GraphQL docs change for agents.
- **Sizing:** three packages, about 1¾h before the closing tasks, so it is a milestone, not a note.

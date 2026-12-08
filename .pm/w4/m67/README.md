# w4 · m67 — Write BQL on the Query page without it being rewritten

**Worker:** worker1 **Goal:** someone writing BQL types a multi-line query and keeps exactly what they typed, can leave the editor with Tab, can reload a long query, and can paste results into a spreadsheet as a table. **Status:** todo (t001–t004, t006–t008 done; t005 and t009 wait on the production deploy)

**Severity:** w5/1324 and w5/1325 are major (Enter overwrites what the reader typed; Tab is a keyboard trap); w5/1431 and w5/1444 are minor. **Estimate:** ~2¾h of implementation, ~1½h of closing tasks. Dashboard only, client only; no API change.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Enter adds a new line unless a suggestion was chosen, and snippets judge the whole statement (w5/1324) — **DONE** | 60m | — |
| [t002](./done/t002.md) | Tab leaves the Query editor (w5/1325) — **DONE** | 30m | t001 |
| [t003](./done/t003.md) | A long query runs and reloads without a 431 (w5/1431) — **DONE** | 30m | — |
| [t004](./done/t004.md) | Copied results paste into a spreadsheet as rows and columns, empty cells kept (w5/1444) — **DONE** | 50m | — |
| [t005](./t005.md) | Production check after the dashboard deploy | 20m | t001, t002, t003, t004 |
| [t006](./done/t006.md) | Adoption surface — **DONE** | 15m | t001, t002, t003, t004 |
| [t007](./done/t007.md) | Simplify — **DONE** | 20m | t006 |
| [t008](./done/t008.md) | Test coverage — **DONE** | 40m | t006 |
| [t009](./t009.md) | Closeout | 15m | t005, t008 |

## Definition of done

- Enter in the Query editor adds a new line unless the reader chose a suggestion, and no suggestion replaces text outside the word being typed.
- Tab and Shift+Tab leave the Query editor without changing the query.
- A query too long for the address runs, heads Query History and reloads without a 431.
- Copying results across rows pastes into a spreadsheet as rows and columns with empty cells kept.
- Tests fail on the pre-fix code, dashboard gates pass, and the repros show the fixed behaviour on production.

## Source + Goal linkage

- **Source:** `/pm-brainstorm more for w4` candidate 3, 2026-12-07, verified against `main` at `011d08d83` and routed to w4 by the user via `/pmx`. It promotes four w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1324.md](./source-w5-1324.md), [source-w5-1325.md](./source-w5-1325.md), [source-w5-1431.md](./source-w5-1431.md) and [source-w5-1444.md](./source-w5-1444.md).
- **Evidence:** failures on the shipped production surface, on the public `open_ledger/example`, signed out: w5/1324 and w5/1325 (major, 2026-12-01), w5/1431 (2026-12-05) and w5/1444 (2026-12-05). Causes re-verified in source on 2026-12-07: no `selectionMode` in the editor's `suggest` options (`features/bql/pages/index.tsx:394`) and no `tabFocusMode` anywhere in `features/bql`. How much the page is used is not known here: `bql_query_executed` is tracked in analytics, which this session could not read.
- **Goal linkage:** **A2 — Frictionless onboarding.** Someone learning BQL types or pastes a query line by line; the feeling is control over their own words, and knowing what to do next, instead of a query rewritten under them.
- **Expected outcome:** after the deploy, a reader types any multi-line query on the Query page and runs exactly that, keyboard users can reach Execute Query, and results paste into a spreadsheet as a table.
- **Why now:** w5 closed w5/1239 today (a refused query names the engine's reason), which leaves these four on the same page. Adoption surface is included because the page's behaviour and any new note change for users in 15 languages.

## Scope and dedupe

w5/1239 was part of the brainstorm candidate and is already done in w5. [w5/1472](../../w5/1472.md) (screen readers hear nothing after Execute) was not in the routed scope and stays in w5.

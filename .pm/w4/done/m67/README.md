# w4 · m67 — Write BQL on the Query page without it being rewritten

**Worker:** worker1 **Goal:** someone writing BQL types a multi-line query and keeps exactly what they typed, can leave the editor with Tab, can reload a long query, and can paste results into a spreadsheet as a table. **Status:** done

**Severity:** w5/1324 and w5/1325 are major (Enter overwrites what the reader typed; Tab is a keyboard trap); w5/1431 and w5/1444 are minor. **Estimate:** ~2¾h of implementation, ~1½h of closing tasks. Dashboard only, client only; no API change.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Enter adds a new line unless a suggestion was chosen, and snippets judge the whole statement (w5/1324) — **DONE** | 60m | — |
| [t002](./done/t002.md) | Tab leaves the Query editor (w5/1325) — **DONE** | 30m | t001 |
| [t003](./done/t003.md) | A long query runs and reloads without a 431 (w5/1431) — **DONE** | 30m | — |
| [t004](./done/t004.md) | Copied results paste into a spreadsheet as rows and columns, empty cells kept (w5/1444) — **DONE** | 50m | — |
| [t005](./done/t005.md) | Production check after the dashboard deploy — **DONE** | 20m | t001, t002, t003, t004 |
| [t006](./done/t006.md) | Adoption surface — **DONE** | 15m | t001, t002, t003, t004 |
| [t007](./done/t007.md) | Simplify — **DONE** | 20m | t006 |
| [t008](./done/t008.md) | Test coverage — **DONE** | 40m | t006 |
| [t009](./done/t009.md) | Closeout — **DONE** | 15m | t005, t008 |

## Definition of done

- Enter in the Query editor adds a new line unless the reader chose a suggestion, and no suggestion replaces text outside the word being typed.
- Tab and Shift+Tab leave the Query editor without changing the query.
- A query too long for the address runs, heads Query History and reloads without a 431.
- Copying results across rows pastes into a spreadsheet as rows and columns with empty cells kept.
- Tests fail on the pre-fix code, dashboard gates pass, and the repros show the fixed behaviour on production.

## Unblocked

**Unblocked 2026-12-09** — The deployed Query page passed the four production checks in [t005](./done/t005.md) on `main-Bjor81eP.js`.

History of the block:

**Blocked 2026-12-08.** Every implementation and closing task that can run here is done. What is left is the production check, t005, and the Closeout, t009, which depends on it.

- **Blocker:** production does not carry the change. Production does not deploy from `main` automatically. On 2026-12-08 at 04:21 UTC, `https://beancount.io` still served the entry chunk `main-ieMZqlva.js`, a build that predates this milestone.
- **Landed on `main`:** the dashboard change in `e7762f0f8` (t001–t004), with the closing tasks t006–t008 recorded in the same commit. Tests fail on the pre-fix code, and every source note's repro passed in headless Chromium at 1440×1000 and 390×844 against a local build of that tree reading the public `open_ledger/example` (each task's Result has the cases).
- **Unblock:** the owner deploys the dashboard from `main` at or after `e7762f0f8`. **Who can clear it:** the owner, who runs production deploys.
- **Next step once deployed:** run t005 as written, signed out on the public `open_ledger/example`, read-only:
  - Check that the served entry chunk is no longer `main-ieMZqlva.js` and that the Query page's chunk carries `select_from_` and "too long to keep in the page address".
  - **w5/1324:** with the editor cleared, `SELECT account` + Enter, `SELECT` + Enter, `FROM` and `account` on line 2 + Enter keep the text and add a line; `sel` + Arrow Down + Enter and Ctrl+Space + Enter insert the chosen query; Cmd+Enter with the list open runs what was typed. At 1440px and 390px.
  - **w5/1325:** Tab from the editor reaches **Execute Query** and Shift+Tab the control before it, opened directly and from the sidebar, with the query unchanged; `sel` with the list open + Tab leaves with the text still `sel`.
  - **w5/1431:** the source note's 230-line query runs, the address holds no `query`, and a reload answers 200 with that query's card first.
  - **w5/1444:** the source note's drag and ⌘C give 5 tab-separated lines with `Liabilities:AccountsPayable⇥⇥6` and a 5×3 `<table>`; part of one cell copies just that text.
  - Record the evidence in t005, then run t009.

## Source + Goal linkage

- **Source:** `/pm-brainstorm more for w4` candidate 3, 2026-12-07, verified against `main` at `011d08d83` and routed to w4 by the user via `/pmx`. It promotes four w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1324.md](./source-w5-1324.md), [source-w5-1325.md](./source-w5-1325.md), [source-w5-1431.md](./source-w5-1431.md) and [source-w5-1444.md](./source-w5-1444.md).
- **Evidence:** failures on the shipped production surface, on the public `open_ledger/example`, signed out: w5/1324 and w5/1325 (major, 2026-12-01), w5/1431 (2026-12-05) and w5/1444 (2026-12-05). Causes re-verified in source on 2026-12-07: no `selectionMode` in the editor's `suggest` options (`features/bql/pages/index.tsx:394`) and no `tabFocusMode` anywhere in `features/bql`. How much the page is used is not known here: `bql_query_executed` is tracked in analytics, which this session could not read.
- **Goal linkage:** **A2 — Frictionless onboarding.** Someone learning BQL types or pastes a query line by line; the feeling is control over their own words, and knowing what to do next, instead of a query rewritten under them.
- **Expected outcome:** after the deploy, a reader types any multi-line query on the Query page and runs exactly that, keyboard users can reach Execute Query, and results paste into a spreadsheet as a table.
- **Why now:** w5 closed w5/1239 today (a refused query names the engine's reason), which leaves these four on the same page. Adoption surface is included because the page's behaviour and any new note change for users in 15 languages.

## Scope and dedupe

w5/1239 was part of the brainstorm candidate and is already done in w5. [w5/1472](../../../w5/blocked/1472.md) (screen readers hear nothing after Execute) was not in the routed scope and stays in w5.

## Verification

The December 9 production dashboard serves `main-Bjor81eP.js`. Its Query chunk sets `tabFocusMode` and leaves completions unselected. The deployed English locale carries the long-query address notice. Signed-out Chromium used the public `open_ledger/example` at 1440×1000 and 390×844.

Enter kept typed BQL on its own lines. Explicit menu selection and the execute shortcut still worked. Tab and Shift+Tab left the editor without changing its value, including entering through the desktop sidebar and the phone menu. The 230-line query returned 184 rows. The address stayed at 53 characters without `query`, and a reload returned HTTP 200 with that full query first in history.

Dragging across the result and selecting all both copied five tab-separated rows and a five-by-three HTML table, retaining the empty total for `Liabilities:AccountsPayable`. A partial cell selection copied only `2703.29`. The checks did not write to the ledger.

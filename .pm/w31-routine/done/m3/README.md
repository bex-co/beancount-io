# w31-routine · m3 — Report pages keep what they show when a Refresh fails

**Worker:** worker1 **Goal:** a reader who presses Refresh and loses the connection still sees the page, and one Try Again brings everything up to date. **Status:** done

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Keep Accounts, Budget, Commodities and Documents through a failed Refresh — **DONE** | 45m | — |
| t002 | Keep the filter options, and read them again with Try Again — **DONE** | 25m | t001 |
| t003 | Keep Overview, the statements, Cash Flow, Trial Balance and the account page — **DONE** | 50m | t001 |
| t004 | Keep Journal, Holdings and Statistics — **DONE** | 45m | t001 |
| t005 | Adoption surface — **DONE** | 15m | t002, t003, t004 |
| t006 | Simplify — **DONE** | 20m | t005 |
| t007 | Test coverage — **DONE** | 30m | t006 |
| t008 | Closeout — **DONE** | 10m | t007 |

## Definition of done

With every read failing on a Refresh, each of these pages keeps its content and filter options, and one toast shows. When the connection is back, one Try Again reads the page and the filter options, and the page shows the current data without a reload.

**A page never shows figures under a filter they do not belong to.** Content is kept only for the same ledger, Time, Account and other filters. When the reader changes a filter and that read fails, the page shows the error view as today. A first read that fails also shows the error view with Try Again, and a filter the ledger refuses keeps its own message (w5/1357, w5/1620).

It holds: see [t007](./done/t007.md) for the tests and the browser run. A list that is empty is not content, so it gives way to the error, as Errors and Events do since w31-routine/696.

## Source + Goal linkage

- **Source:** follow-up of w31-routine/696 (`521e45882`), which fixed the Files tree, the sidebar, the folder page, Errors and Events.
- **Evidence:** seen on 2026-12-31 on the built dashboard with recorded data: every read was made to fail on a Refresh, the connection was restored, and Try Again was pressed. Overview, Journal, Accounts, Budget, Income Statement, Balance Sheet, Holdings, Commodities and Documents stayed on "Error loading…", Statistics had lost most of its content, and the header kept "Failed to load filter options" on most of them. Their own reads (`GetLedgerJournal`, `GetLedgerIncomeStatement`, `QueryShell`, `GetLedgerAttributes` and others) were not repeated. `dashboard/AGENTS.md` already states the rule they break: "never swap a shown page or editor for a loading or error view while `data` exists; report a failed refresh with `useRefreshFailedToast`".
- **Goal linkage:** **A2 — Frictionless onboarding.** A reader on a poor connection does not lose the report in front of them, and the button that promises to bring it back does.
- **Expected outcome:** a reader whose Refresh fails keeps reading, and presses one button when the connection is back.
- **Why now:** since w31-routine/694 the toast's Try Again repeats every read that reports itself. These pages do not, so they still show an error after it seems to have worked. Adoption surface is included because the pages are user-facing.

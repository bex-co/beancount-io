# Copying Query results into a spreadsheet stacks every value in one column, and an empty cell disappears so the values after it shift: the result is `<div role="table">`, not a table, so neither the HTML nor the plain text the browser copies keeps rows and columns

**Severity:** minor. Nothing in the ledger changes, and Download CSV is a separate path, but copy and paste of the same rows loses their shape. **Owner:** `dashboard`. **Estimate:** 40–60 minutes including tests. **A1/A2:** selecting a few result rows and pasting them into a spreadsheet or a message is the quickest way to share a query answer; Fava 1.31's Query page copies the same result as a 3-column table. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-05 against `https://beancount.io`, entry chunk `main-BBmi61Hs.js`. Local HEAD `521fec0bc`; `query-result-card.tsx` has not changed since that build. Isolated headless Chrome 158 on macOS at 1440×1000 and 390×844, English, guest on the public `open_ledger/example` ledger. Copies used real Cmd+C into the headless browser's own clipboard, read back with `navigator.clipboard.read()`. Read-only.

## Repro

1. Open `/ledger/open_ledger/example/query?query=SELECT%20account%2C%20sum(position)%20AS%20total%2C%20count(*)%20AS%20n%20WHERE%20account%20~%20'Liabilities%7CIncome%3AUS%3AETrade'%20GROUP%20BY%20account%20ORDER%20BY%20account`. The result shows 4 rows × 3 columns: `Income:US:ETrade:Dividends | -479.46 USD | 8`, …, `Liabilities:AccountsPayable | (empty) | 6`, `Liabilities:US:Chase:Slate | -2703.29 USD | 526`.
2. Press the mouse just above the result, drag to the end of the last row, release, Cmd+C.

| | Dashboard | Fava 1.31, same ledger and query (control) |
| --- | --- | --- |
| `text/html` | `<div>`s and `<bdi>`s only, no `<table>`: a spreadsheet gets one value per row in column A | a `<table>`: 5 rows × 3 cells, the empty total kept |
| `text/plain` | `account` / `total` / `n` / `Income:US:ETrade:Dividends` / `-479.46 USD` / `8` / … / `Liabilities:AccountsPayable` / `6` / … (one value per line; the empty total is gone, so `6` lands where the total belongs) | `account⇥total⇥n`, `Liabilities:AccountsPayable⇥⇥6`; rows with an amount break the line before their last cell |

Cmd+A, Cmd+C at 390×844 gives the same one-value-per-line text and no `<table>`.

**Expected:** a copy of result rows keeps their shape: one line per row with cells separated by tabs (empty cells kept) in `text/plain`, and a `<table>` with the same rows and cells in `text/html`, so a spreadsheet pastes rows and columns. Cell text is what the cell shows (`-479.46 USD`).

## Root cause

`QueryResultTable` (`dashboard/src/features/bql/components/query-result-card.tsx:160-289`) renders a virtualized grid of `<div>`s with ARIA roles (`role="table"` at `:236`, `ResultRow` `role="row"` with `display: flex` at `:126-146`, `role="cell"` at `:140`), as w3-routine/m28 chose to keep virtualization. ARIA roles mean nothing to the clipboard: Chrome serializes the `<div>`s, and in plain text it ends each block, including every flex cell, with a line break and emits nothing for an empty one. Nothing in `dashboard/src` handles a `copy` event today (`onCopy` has no matches).

## Fix

Give the result table a `copy` handler. When the selection intersects mounted result rows (`selection.containsNode(rowEl, true)`; the header row too when it is selected), call `preventDefault()` and write:

- `text/plain`: one line per selected row, cells joined by a tab, empty cells kept, values as rendered (the same text `renderQueryCell` shows: `formatInventoryLikeCell` for amounts and inventories, multi-unit inventories joined with `, `).
- `text/html`: a `<table>` of the same rows and cells, text escaped.

Leave the default copy alone when the selection is entirely outside the rows (the summary, the editor), and inside a single cell (copying part of one value should give exactly that text). Virtualization stays; a copy covers the mounted rows the reader selected, which is all of them below the full-render limit. Download CSV is unchanged.

## Done when

- The repro copy gives `text/plain` with 5 lines, `Liabilities:AccountsPayable⇥⇥6` among them, and `text/html` whose `<table>` has 5 rows of 3 cells, at 1440×1000 and 390×844.
- Selecting part of one cell (for example `2703.29`) copies just that text, as today.
- A rendered test dispatches a `copy` event over a selection spanning two result rows and checks both flavors on the event's `clipboardData`, including an empty cell; it fails on the current code. A second test shows a selection inside one cell is left to the browser.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

`QueryResultTable` is used only by `QueryResultCard`, whose only page is Query (current results and each history card). The other report tables are real `<table>` elements (checked in the DOM: Balance Sheet, Income Statement, Trial Balance, Cash Flow, Holdings, Journal, Accounts, Events), and their copied `text/html` keeps rows and cells (checked on Holdings, Journal, Accounts and Events). Client only: REST, GraphQL and MCP are not involved.

## Adjacent

- [w5/1247](../../../w5/done/1247.md) (open) shows a zero amount as an empty cell; that is a display question, but it is also what makes the `6` slide left in today's plain-text copy.
- [w5/1395](../../../w5/blocked/1395.md) tracks Query print truncation and is waiting for a dashboard deployment.
- [w5/1442](../../../w5/done/1442.md) and [w5/1443](../../../w5/done/1443.md) are other copy defects found in the same run (Holdings amounts, doubled account names).

## Dedupe

Searched `.pm/**` (open, `done/`, `blocked/`) for query result with copy, clipboard, paste, spreadsheet, columns, `onCopy`, `role="table"` and virtualized. [w3-routine/m28](../../../w3-routine/done/m28/README.md) (done) gave the result its ARIA table semantics, [w3-routine/631](../../../w3-routine/done/631.md) (done) its screen-reader reach, [w3-routine/m37](../../../w3-routine/done/m37/README.md) (done) its amount formatting; none is about copied text. Not deployment lag.

## Unverified

Real spreadsheet applications (the `text/html` was read with `DOMParser`), Safari and Firefox, copy of a selection that scrolls past the mounted rows of a long result.

# Pressing Enter while writing a query replaces what you typed: on the Query page, `SELECT account` + Enter becomes `select * from accounts`, and `FROM` on its own line becomes a second `select * from accounts` (gap in w3-routine/098)

**Severity:** major (it overwrites what the reader typed). Enter is the normal way to split a query over several lines. **Owner:** `dashboard` (`features/bql`). **Estimate:** 45–60 minutes with tests. **A2:** someone learning BQL types or copies a multi-line query, one line at a time. Here, pressing Enter at the end of a line can replace that line with a different query. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-01 (21:44–21:49 UTC) against `https://beancount.io`, entry chunk `main-BBmi61Hs.js`. Local HEAD was `56c5611a3`. Isolated headless Chromium on macOS, English, UTC, light theme, signed out, on the public `open_ledger/example`, with a fresh browser context for each case. There were no page errors, and nothing was written.

**Not deployment lag.** The served source maps match local source exactly for `bql/pages/index.tsx`, `bql-completion-snippets.ts` and `bql-language.ts`. The live editor is Monaco 0.55.1, the same version as the one installed locally. It reports `acceptSuggestionOnEnter: "on"` and `suggest.selectionMode: "always"`.

## Repro

1. Open `/ledger/open_ledger/example/query` at 1440×1000 and clear the editor.
2. Type `SELECT account` and wait for the suggestion list. It shows one row, `select * from accounts`, already highlighted.
3. Press Enter to start a new line. There's no new line, and the whole line is now `select * from accounts`.

Keys were typed 90–110 ms apart, with a 0.7–0.9 second pause before Enter. Each case started with an empty editor:

| Typed, then Enter | Editor afterwards | Loads |
| --- | --- | --- |
| `SELECT account` | `select * from accounts` | 2 at 1440px, 1 at 390×844 |
| `SELECT` | `select * from accounts` | 2 at 1440px |
| `SELECT account, sum(position)`, Enter, then `FROM` | `SELECT account, sum(position)` and, on line 2, `select * from accounts` | 2 at 1440px |
| `select *`, then, after Enter, `from year = 2016` | `select * from accountsfrom year = 2016` | 1 at 1440px |
| `SELECT * FROM`, then, after Enter, `year = 2016` | `select * from accountsyear = 2016` | 1 at 1440px |

`account` alone on a later line was also replaced (one load), but line 1 of that draft had already been replaced. Pressing Tab instead of Enter after `SELECT account` also replaces the whole line (one load).

**Controls (one load each, at 1440px):**

- Escape closes the list, and the next Enter adds a new line.
- `SELECT account, sum(position)`, `WHERE account ~ "Food"` and `GROUP BY account` can be typed on three lines. The list was closed before both Enters.
- With the list open and its row highlighted, Cmd+Enter ran `SELECT account` exactly as typed.
- After `sel`, Arrow Down and then Enter inserts the second row, `select * from balances`. That's how a list should work.

**Expected:** Enter adds a new line unless the reader has chosen a suggestion. A whole-query suggestion never replaces part of a query.

## Root cause

- **The first suggestion is always selected, and Enter accepts it.** Both are Monaco defaults. The Query editor doesn't change either one (`dashboard/src/features/bql/pages/index.tsx:383`; in the installed Monaco, `contrib/suggest/browser/suggestController.js:712-713` and `common/config/editorOptions.js:2461`, `:2985`).
- **On line 2 and later, the page checks only the current line.** `shouldOfferBqlQuerySnippets` should stop these suggestions inside a statement (`features/bql/lib/bql-completion-snippets.ts:42-48`). But the page passes it only `model.getLineContent(...)` (`pages/index.tsx:321-324`). `FROM` is the only text on its line, so the page offers whole queries for it. `FROM` matches the `from` in each one.
- **On the first line, the check doesn't run again.** When a new word starts while the list is open, Monaco reuses the suggestions it already has (`contrib/suggest/browser/suggestModel.js:574-588`). They still replace text from the start of the line, so Enter replaces `SELECT account`, not just `account`. This comes from reading the installed source, and the results match it.

w3-routine/098 stopped a suggestion from leaving the typed `sel` in front of it. `d900664b4` fixed that and deleted the note, so its text is only in Git (`git show d900664b4 -- .pm/w3-routine/098.md`). It asked that snippets not replace unrelated text, and that "Pointer and Enter acceptance agree". Its tests check `shouldOfferBqlQuerySnippets` with a single line at a time.

## Fix

1. **Add `selectionMode: "never"` to the Query editor's `suggest` options.** A list that opens by itself then has no selected row, so Enter adds a new line. A reader can still choose one. Setting this on the live editor gave these results, with one load per case:
   - These were typed as written, with a new line after each Enter: `SELECT account` / `WHERE` / `account`; `SELECT` / `account, sum(position)` / `FROM` / `year = 2016`; and `SELECT * FROM` / `year = 2016`.
   - After `sel`, Arrow Down and then Enter inserted `select * from accounts`. So did Escape, Ctrl+Space and then Enter. So Enter still accepts a suggestion the reader has chosen, as w3-routine/098 asked.
   - After `sel`, Tab typed a space (up to the next tab stop) instead of accepting a suggestion. [w5/1325](source-w5-1325.md) covers Tab, and was tested together with this change.
2. **Check the whole query, not just one line.** Offer whole-query suggestions only when everything else in the editor is blank. This wasn't tried.
3. **Don't let a suggestion replace more than one word on the first line.** After step 1, choosing a suggestion after `SELECT account` should still replace the whole line. One possible fix is to give the suggestions a `filterText` with no spaces, so the list closes when the reader types one. `sel` and `bal` must still find them. This wasn't tried.

**Don't use `acceptSuggestionOnEnter: "off"` instead.** It also fixed new lines (two live trials), but Enter could then never accept a suggestion, which goes against w3-routine/098. Tab still accepted one in that setting (one load).

## Done when

- At 1440×1000 and 390×844, every case in the table keeps the typed text and adds a new line. So does `account` alone on line 2 of a valid query.
- From an empty editor, choosing each of the four suggestions after `sel` gives exactly that query, whether it's chosen by mouse, with Arrow Down and Enter, or with Ctrl+Space and Enter. It also works in an empty editor.
- No suggestion replaces text outside the word being typed, on the first line or any other.
- Cmd/Ctrl+Enter still runs exactly what was typed while the list is open.
- A page test checks `suggest.selectionMode`, and calls the registered provider. It expects suggestions for an empty editor and for `sel`, and none for `FROM` or `account` on line 2. The option check and both line 2 checks fail on the current code. The page test currently replaces `registerCompletionItemProvider` with a stub, so it can't catch this. Also test Enter in a real browser.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

- The Query page has the dashboard's only suggestion provider (`pages/index.tsx:316`). Don't change how the other editors suggest text.
- [w5/1269](../../../w5/done/1269.md) (open) covers the file editor, where Enter also accepts suggestions. Its fix leaves the Query editor as it is.
- The engine runs the text it's sent, so REST, GraphQL and MCP don't change.
- **Other states:** suggestions come from the page itself, so this doesn't depend on how the ledger loads. The loading, denied, expired-session and network-error states weren't tested.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `shouldOfferBqlQuerySnippets`, `acceptSuggestionOnEnter`, `selectionMode`, suggestion lists, completion and autocomplete with BQL or Query, and Enter near "query page" or "query editor". Nothing covers this. [w3-routine/099](../../../w3-routine/done/099.md) (done) is about duplicate suggestions after coming back to the page.

## Unverified

- Undo after a replacement, and typing faster or slower than in these tests.
- Pasted text, and text editors for other writing systems (IMEs).
- Firefox, Safari, Windows, Linux, and real phones with on-screen keyboards. The 390px test used key presses like a physical keyboard's.
- Signed-in readers, private ledgers, other languages and the dark theme.

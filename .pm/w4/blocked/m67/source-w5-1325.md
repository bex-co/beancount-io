# On the Query page, Tab can't leave the editor, which takes focus when the page opens: each Tab adds four spaces to the query, and keyboard users can't Tab to Execute Query or anything after it (gap in w5/1145)

**Severity:** major for keyboard users (WCAG 2.1.2, No Keyboard Trap). **Owner:** `dashboard` (`features/bql`). **Estimate:** 20–30 minutes with tests. Do it with [w5/1324](source-w5-1324.md), because both change the same editor options. **A2:** on a page opened directly, a keyboard user starts in the editor. The first Tab changes their query, and neither Tab nor Shift+Tab takes them out. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-01 (21:51–21:53 UTC) against `https://beancount.io`, entry chunk `main-BBmi61Hs.js`. Local HEAD was `56c5611a3`. Isolated headless Chromium on macOS, English, UTC, light theme, signed out, on the public `open_ledger/example`, with a fresh browser context for each case. There were no page errors, and nothing was written.

**Not deployment lag.** The served `bql/pages/index.tsx` matches local source exactly. The live editor reports `tabFocusMode: false`.

## Repro

1. Open `/ledger/open_ledger/example/query` at 1440×1000. Focus is already in the editor ("BQL query"), which contains `select * from accounts`.
2. Press Tab three times. Focus stays in the editor, and each press adds four spaces before the query.
3. Press Shift+Tab. It removes four spaces, and focus still doesn't move. **Execute Query** and the rest of the page after the editor can't be reached this way.

**How often each case was run:**

- **Opening the page directly:** focus was in the editor on all eight loads in this test, about three seconds after the editor appeared. On the live page, two loads at 1440px pressed Tab or Shift+Tab six times each, and one load at 390×844 pressed them four times. Every press stayed in the editor and added or removed four spaces.
- **Opening Query from the sidebar by keyboard (one load, 1440px):** from Commodities, a script focused the sidebar's **Query** link, then Enter opened the page. Focus stayed on the link. The eighth Tab reached the editor. The ninth and tenth added four spaces each, and focus stayed there.
- **Control (one load):** Ctrl+Shift+M, Monaco's shortcut on a Mac, makes Tab move focus. The next two Tabs reached **Execute Query** and the first suggested query, and the text didn't change. The page doesn't mention this shortcut. Its only hint is about Cmd+Enter or Ctrl+Enter.

Keyboard users can still run a query with Cmd+Enter or Ctrl+Enter. By source, the result, its download button, the history and the related links all come after the editor. The query history was empty in these tests, so the result and history weren't tested.

**Expected:** Tab and Shift+Tab leave the editor, and don't change the query.

## Root cause

- By default, Monaco uses Tab and Shift+Tab to indent and unindent (`tabFocusMode: false`, installed Monaco 0.55.1, `common/config/editorOptions.js:3431`). The Query editor's options don't change that (`dashboard/src/features/bql/pages/index.tsx:366-392`).
- On load, the page focuses the editor if nothing else has focus (`pages/index.tsx:363-364`). [w4/974](../../done/974.md) added that condition.
- [w5/1145](../../../w5/done/1145.md) fixed the same problem in Entry Context's editor (`entry-context-panel.tsx:503`). It left out the full-file editor on purpose, because people expect Tab to indent there. It doesn't mention the Query page, where the editor is a 200px box with controls below it, like Entry Context's.

## Fix

Set `tabFocusMode: true` in the Query editor's options, as Entry Context does. Readers can still indent a query with spaces. Keep focusing the editor on load: once Tab can leave it, that's no longer a trap.

This was tried on the live editor, together with w5/1324's `selectionMode: "never"`. Each case had one load, except the first Tab in the fourth row, which had two. `tabFocusMode` hasn't been tested on its own, or changed in the source:

| Keys | Result |
| --- | --- |
| Tab | **Execute Query** has focus; the query is unchanged |
| Shift+Tab | **Log In / Sign Up** has focus; the query is unchanged |
| `sel`, Arrow Down, Tab | `select * from accounts` is inserted; focus stays in the editor |
| `sel`, Tab, with the list open | The suggestion list has focus. The next Tab moves to **Execute Query**, and the one after that to the first suggested query; the text stays `sel` |
| `sel`, Escape, Tab | **Execute Query** has focus; the text stays `sel` |

In the fourth row, focus stops at the suggestion list, but can still leave it. If that stop is confusing, close the list when the editor loses focus.

## Done when

- At 1440×1000 and 390×844, Tab from the editor goes to **Execute Query** and Shift+Tab goes to the control before the editor. Neither changes the query. This works when the page is opened directly and from the sidebar.
- After running a query, its result and history can be reached with Tab. From the editor, Tab leaves the page or returns to the browser eventually, without getting stuck.
- Choosing a suggestion with Arrow Down and then Tab still inserts it. With the list open and nothing chosen, repeated Tabs leave the editor and its list without changing the text.
- Cmd/Ctrl+Enter still runs the query, and typing in the editor still works. The page still focuses the editor only when nothing else has focus (w4/974).
- A page test checks that the Query editor gets `tabFocusMode: true`, and fails on the current code. Monaco is mocked in the tests, so also test the Tab order in a real browser.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

- In `dashboard/src`, the shared `MonacoEditor` is used on the Query page, and in Entry Context (fixed), the file editor, Create File, and the Delete Account dialog's previews. The file editor and Create File edit whole files, so this note leaves them alone. The Delete Account previews are read-only. w5/1145's read-only editor let Tab leave, but these previews weren't tested.
- The change affects only the browser, so REST, GraphQL and MCP don't change.
- **Other states:** the loading, denied, expired-session and network-error states weren't tested.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `tabFocusMode`, keyboard traps, Tab that inserts, types or indents, "trapped in the editor", and Tab near "query page" or "query editor". Nothing covers the Query page.

- [w5/1145](../../../w5/done/1145.md) (done) is about Entry Context.
- [w4/m22](../../done/m22/FINDINGS.md) (done) checked that Tab can leave the read-only source viewer.
- [w3-routine/631](../../../w3-routine/done/631.md) (done) is about the rows, scroll area and history actions in query results, not about leaving the editor.
- [w5/1324](source-w5-1324.md) (new) is about Enter, and has a different cause.

## Unverified

- A page with results or history, and Tab through the whole page and back to the browser.
- Screen readers. Monaco may handle Tab differently when it detects one.
- Firefox, Safari, Windows and Linux, where Monaco's shortcut is Ctrl+M. Real phones with keyboards.
- Signed-in readers, private ledgers, other languages and the dark theme.

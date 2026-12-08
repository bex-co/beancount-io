# The dashboard drops the fix hint the ledger gives with an error: Errors, the editor and the save warning say `Unknown plugin "beancount.plugins.auto_acounts": Beancount.io can't run this plugin` but never `Did you mean "beancount.plugins.auto_accounts"?` (dashboard gap in w21/311 and w21/424)

**Severity:** minor (nothing is lost or written wrong, but the reader is told what is wrong without the one sentence that says how to fix it, and only on the web). **Owner:** `dashboard`. **Estimate:** 30–45 minutes including tests. **A2:** a reader whose ledger stops loading cleanly sees the error on three dashboard surfaces: the warning after a save, the **Errors** page and the squiggle in the file editor. The ledger service returns a `hint` with many errors, and REST `/errors`, the MCP `errors` resource and the mobile app (w21/424) show it. The dashboard asks only for `message`, `lineno` and `filename`, so every hint is dropped. One hint even points at a dashboard feature: `plugin "beancount.plugins.unrealized"` gets "The Balance Sheet's At Market Value view shows unrealized gains under Equity:Unrealized by default.", and the dashboard is the only client that never shows it. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-03, 20:13–20:18 PT (04:13–04:18 UTC on 2026-12-04), against `https://beancount.io` (entry chunk `main-BBmi61Hs.js`), with local HEAD `1f4acb882`. Isolated headless Chromium (Playwright MCP), 1440×1000 and 390×844, en-US, light theme. Signed in as the QA owner on the disposable ledger `<qa-owner>/qa-20261102-units-by-cost`. The probe lines were saved through the file editor and then removed: `main.bean` is back to blob `64a178bd`, and the ledger check is clean.

**Not deployment lag.** At HEAD the query and all three renderers are unchanged: `GetLedgerErrors` still selects three fields, and no dashboard file reads `hint`.

## Repro

1. Open `/ledger/<owner>/<ledger>/files/blob/main/main.bean?editMode=true` on a ledger you can write. Append these lines and press **Save**:

   ```beancount
   plugin "beancount.plugins.unrealized"
   plugin "beancount.plugins.auto_acounts"
   ```

2. The warning reads only **Saved, but your ledger now reports an error: Unavailable plugin "beancount.plugins.unrealized" in Beancount 3 · View errors**.
3. Open **Errors**. The rows read `Unavailable plugin "beancount.plugins.unrealized" in Beancount 3 · main.bean · Line 94` and `Unknown plugin "beancount.plugins.auto_acounts": Beancount.io can't run this plugin · main.bean · Line 95`. The page has neither hint anywhere in its HTML. The same happens at 390×844.
4. Click `main.bean` on the second row and hover the squiggle on line 95. Monaco's hover shows the message, `View Problem (⌥F8)` and `No quick fixes available`. The model's markers carry the message only.

All three were seen from fresh page loads.

**Control (same ledger state, same session).** GraphQL `getLedgerErrors { message filename lineno code hint severity }` and REST `GET /api-gateway/v1/ledgers/<owner>/<ledger>/errors` both return:

```json
{"message": "Unavailable plugin \"beancount.plugins.unrealized\" in Beancount 3", "code": "E8005",
 "hint": "The Balance Sheet's At Market Value view shows unrealized gains under Equity:Unrealized by default."}
{"message": "Unknown plugin \"beancount.plugins.auto_acounts\": Beancount.io can't run this plugin", "code": "E8005",
 "hint": "Did you mean \"beancount.plugins.auto_accounts\"?"}
```

Mobile shows the hint under the message in Notifications and the editor banner (w21/424, `mobile/src/screens/notifications-screen/formatting.ts`, `mobile/src/screens/ledger-file-editor-screen/index.tsx`). Other hints the ledger service sends today: `INVALID_UTF8` ("Re-save the file as UTF-8, or remove the include that reaches it."). Its parser hints for a refused date, a lowercase `true`/`false`, a stray or runaway quote and a malformed transaction header (`backend-cluster/ledger/src/foundation/rustledger/stock-syntax-errors.ts`, w31-routine/248, w31-routine/259, w31-routine/266, w31-routine/269, w31-routine/274, w31-routine/299) are on `main` but not yet served: on 2026-12-04 a `2026-02-30` entry still came back as the engine's `invalid date: day 30 out of range for 2026-02`, `P0015`, hint `null`. Once that ledger deploy lands, those hints reach the dashboard through the same three gaps.

## Cause

- `dashboard/src/graphql/query/report.graphql:20-24`: `GetLedgerErrors` selects `message`, `lineno` and `filename`. The production schema has `code`, `hint` and `severity` on `BeancountError` (`src/graphql/definitions.ts:241-252` already lists them).
- `features/ledger-data/errors/index.tsx:134` renders `err.message` alone.
- `features/ledger-editor/file-editor/components/ledger-file-view/text-editor-utils.ts:5` picks `filename | lineno | message` into `FileError`, and `:28` sets the marker's `message` to `error.message`.
- `common/hooks/use-write-outcome.ts:8` types an error as `{ message }`, and `:108` posts `common.writeLeftErrors` with `first.message` only.

All three read the same `GetLedgerErrors` document (the sidebar count and `ledger-file-view/index.tsx:104` read it too), so one query change reaches every reader.

## Fix

Target behavior: wherever the dashboard shows a ledger error, a non-null `hint` is shown with it, as the ledger service wrote it (English, like the message). An error without a hint looks as it does today.

- Add `hint` to `GetLedgerErrors` and run `yarn codegen`.
- **Errors:** render the hint under the message in the same cell, as muted secondary text. Don't add a column.
- **Editor:** include `hint` in `FileError`, and in `beancountErrorsToMarkers` set the marker message to `message` plus a newline and the hint, so the hover and `View Problem` show both.
- **Save warning:** carry `hint` in `use-write-outcome`'s error type and pass it as the warning toast's `description`. `newErrors` keeps comparing by message only.

## Definition of done

- After a dashboard deploy, with the repro above, the save warning, both **Errors** rows and the line-95 hover each show their hint (`The Balance Sheet's At Market Value view …`, `Did you mean "beancount.plugins.auto_accounts"?`). A row whose error has no hint (`Included file not found: ./prices.bean`) looks as before. Restore the ledger afterwards.
- Tests that fail on the current code: the Errors page renders a hint from a mocked `getLedgerErrors` row and omits the line when `hint` is null; `beancountErrorsToMarkers` includes the hint in the marker message; the write-outcome warning carries the first new error's hint. Dashboard gates (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`) pass.

## Blast radius

Searched `dashboard/src` for `GetLedgerErrorsDocument`, `getLedgerErrors` and `hint`. Readers are the Errors page, the file view's markers, the write-outcome warning (used by file saves, New Entry, Open Account, Entry Context edits and imports) and the sidebar's error count, which needs no hint. Entry Context and structured-write refusals arrive as `VALIDATION_FAILED` with a `newLedgerErrors` string (`common/lib/errors/error-message.ts:205-215`). Those are outside this note.

## Dedupe

w21/311 (done) added `code` and `hint` to GraphQL for parity. w21/424 (done) made mobile show the hint. Neither touched the dashboard. w21/188 (done) added `severity`. w5/1238 (the Errors filename is a button, not a link) and w5/1242 (the target line hides under the sticky heading) are other Errors-page defects. Searched `.pm/**` (open, `done/`, `blocked/`) for `hint` together with Errors, `text-editor-utils`, `beancountErrorsToMarkers` and `use-write-outcome`, and for "Did you mean" with dashboard. None covers the dashboard dropping the hint.

## Unverified

The toast's `description` layout at 390px. Screen-reader announcement of the hint. Hints for `INVALID_UTF8` and the parser errors were not produced live. The first is code-level and the second waits on a ledger deploy.

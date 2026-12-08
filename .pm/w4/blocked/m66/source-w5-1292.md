# Exporting the Journal again can save the old file: after another client adds an entry, the Journal lists 13 entries and Export says "Journal exported successfully", but the file still has the first export's 12 (gap in w4/234)

**Severity:** major. The saved file is silently wrong: it leaves out new entries or keeps deleted ones, under a new timestamped name and a success message. The trigger is narrow (see **When it happens**). [w4/234](../../done/234.md), the same cause on the Query page, was also major. **Owner:** `dashboard` (client only). **Estimate:** 20–30 minutes including tests. **A1/A2:** a user exports the journal, has an agent, `bea` or the mobile app fix something, sees the fix in the Journal and exports again. They get the file from before the fix. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-01 (09:56–09:59 UTC) against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`. Local HEAD was `5c079e47a`. Isolated headless Chromium 158, English, light theme, 1440×1000 and 390×844, signed in as the QA account, which owns the disposable ledger used, `<qa-owner>/qa-20261102-units-by-cost`. Its `main.bean` was restored byte for byte (probe commit `8c45c81b`, restore commit `3e3909de`, blob `64a178bd` again, no ledger errors).

## Repro

Use a disposable ledger. The one used here has 12 transactions.

1. Load `/ledger/<owner>/<ledger>/journal`. It says **12 entries**. Choose **Export → Export**. One `GetLedgerPlaintextJournal` request is sent, and the file has 12 entries.
2. Add an entry with another client. This test used a separate HTTP client, which does not share the page's Apollo cache, to commit:

   ```beancount
   2026-10-05 * "qa-20261201-export-probe" "qa-20261201-r6 written by another client"
     Assets:Cash         7.00 EUR
     Equity:Opening     -7.00 EUR
   ```

   A separate `getLedgerPlaintextJournal` read now returns the entry, with `total: 13`.
3. Without reloading, follow a link to another page of the ledger and come back to the Journal. It sends `GetLedgerJournal`, says **13 entries** and lists the new one first.
4. Choose **Export → Export** again. **No** `GetLedgerPlaintextJournal` request is sent. "Journal exported successfully" appears, but the file is byte-identical to the first one: 3,004 bytes, 12 entries, without the new entry.
5. Reload and export again. One request is sent. The file has 13 entries (3,216 bytes). Its only difference from the step 4 file is the added entry.

**Expected:** step 4 reads the ledger and saves 13 entries, as step 5 does.

**The other way round, from a fresh load at 390px.** Export with 13 entries, delete the new entry with the other client, open Balance Sheet from Related Pages, then go Back. The Journal says **12 entries**, and a separate read returns `total: 12`. Export again sends **no** request and says it succeeded. The file is byte-identical to the 13-entry one, so it still has the **deleted** entry.

Both runs stayed in one document, confirmed with a marker set on `window`. The 1440px script opened either Statistics or Balance Sheet in step 3 and did not record which. At 390px the script first looked for a visible Journal link on Balance Sheet. There was none, because the sidebar is a closed drawer, so it stopped. A second script continued in the same document with Back. This was a script problem, not a product bug.

## When it happens

All of these must be true:

- The same ledger was already exported with the same Time, Account and filter. They are the query's variables, so they are part of its cache key. Changing them between exports was not tested.
- Another client changed the ledger after that export.
- Since the first export, the page has not been reloaded, **Out of date → Refresh** has not been used, and the dashboard has not written to the ledger. Its own writes were not tested. In the code, `useLedgerWriteRefresh` deletes every cached root field outside `ACCOUNT_FIELDS`, which includes this one.

**Out of date does not prevent it.** It checks every 30 seconds. At 1440px it was not showing just before step 4. At 390px it was showing, but Export still said it had succeeded.

**Control.** At 390px, after **Out of date — click to refresh**, the next export was correct: byte-identical to step 1's 12-entry file.

## Root cause

`dashboard/src/features/journal/components/export-journal-button.tsx:46-49` calls `useLazyQuery(GetLedgerPlaintextJournalDocument)` without a fetch policy:

- `common/apollo/factory.client.ts` sets no default policy. Installed Apollo 4.1.3 then uses `cache-first` (`core/ObservableQuery.js:74`). Each time the query runs, `react/hooks/useLazyQuery.js` calls `reobserve` with that policy. A second run with the same variables is answered from the cache.
- The list on the same page uses `cache-and-network` (`features/journal/pages/journal-page.tsx:216`), so returning to the Journal updates the list but not the export.

w4/234 fixed this on the Query page with `network-only`, but did not change the export.

## Fix

Pass `{ fetchPolicy: "no-cache" }` to this `useLazyQuery`. `features/ai-agent/pages/agent/use-temp-asset-download-url.ts` already does this.

**Do not copy w4/234's `network-only`.** It fixes the file, but the hook keeps watching the cache after an export. While the Journal stays open, clearing the cache then downloads the full journal text again, though nobody asked for it. Dashboard writes and **Refresh** both clear it. That text is 266,580 characters for the unfiltered public example. Nothing else reads it from the cache, so there is no reason to store it.

**Checked with the installed Apollo client.** A Node script used a real `ApolloClient` and `InMemoryCache` with a fake server. It made the same `watchQuery` and `reobserve` calls as `useLazyQuery`. The server's answer changed between two runs with the same variables. Then `ROOT_QUERY` was evicted, as **Refresh** does.

| Policy | Second run | Requests for it | Extra requests after the eviction |
| --- | --- | --- | --- |
| None (today) | old text | 0 | 1 |
| `network-only` | new text | 1 | 1 |
| `no-cache` | new text | 1 | **0** |

The live control fits the first row. The export after **Refresh** sent no request of its own but had the new text, so it must have been fetched after the previous export. The test did not record that request separately. The script did not render the React hook or the export button, and the fix was not built in the app.

**Behavior change to expect (not tested).** Today, a repeat export answered from the cache needs no server, so it can report success while offline or after the session ends. With `no-cache` it needs the server. If the read fails, it takes the existing failure path, with **Failed to export journal** and the w4/1082 focus handling. That is better than saving an old file.

**Tests.** Both `export-journal-button` test files replace `useLazyQuery` with a mock, so they cannot catch this. Add a test that renders `ExportJournalButton` with a real `ApolloClient` in `ApolloProvider`, as w4/234's test does (`features/bql/pages/__tests__/query-retention.test.tsx`, "LedgerQueryPage re-execution"). Put it in its own file, because the existing files mock the module. Stub `URL.createObjectURL` and `URL.revokeObjectURL`, and read the text of each saved `Blob`:

- Export, change the server's answer, then export again with the same props. There are two requests, and the second file has the new text.
- Then evict `ROOT_QUERY`, as `useApolloCacheClear` does, while the button is still mounted. No further request is sent.

## Definition of done

- Step 4 sends one `GetLedgerPlaintextJournal` request and saves 13 entries, at 1440px and 390px. The reverse case saves 12 entries, without the deleted one.
- After an export, **Out of date → Refresh** sends no `GetLedgerPlaintextJournal` request until the next export. That export is correct.
- A failed export still says **Failed to export journal** and keeps the w4/1082 focus behavior.
- The new tests pass. With no fetch policy, the second-export test fails. With `network-only`, only the eviction test fails.
- Dashboard gates pass: `yarn format:check`, `yarn lint`, `yarn test` and `yarn build`.

## Blast radius

`ExportJournalButton` is used only by `features/journal/pages/journal-page.tsx`. No other dashboard code runs this operation.

The dashboard calls `useLazyQuery` in nine places. Five others set a policy: Query, Gallery paging, social lists and plan-change previews use `network-only`, and AI attachment links use `no-cache`. Three more have none: Gallery search suggestions (`gallery-page/index.tsx:107`) and Plaid's category and account-mapping suggestions (`use-plaid-accounts.ts:207,224`). They fill in suggestions rather than save a file. They were not tested and are not part of this fix.

No API change is needed: the separate GraphQL reads were correct after both changes. REST and MCP were not tested. The export itself was complete. With no `limit`, the API returned every entry with `truncated: false` for three public ledgers: `example` (1,126), `alphabet` (240) and `nvidia` (416). In the mobile source, the operation appears only in generated types.

**Adjacent states:** a filter that matches nothing still returns a valid file header, not empty text, so it does not trigger the failure message (checked through the API only). The loading state does not change. Denied access was not tested.

## Dedupe

Searched all of `.pm/**`, including `done/` and `blocked/`:

- **The export:** `GetLedgerPlaintextJournal`, `getLedgerPlaintextJournal`, `ExportJournalButton`, `export-journal-button` and `failedToExportJournal`. No open or blocked item names the operation, "journal export" or "exported successfully".
- **The cause:** 60 files name a fetch policy (`cache-first`, `network-only`, `no-cache` or `fetchPolicy`). None of them names the Journal export. Only w4/234 and w4/1074 mention `useLazyQuery`.

Nearest:

- **[w4/234](../../done/234.md) (done)** fixed the same cause on the Query page only. This is not a regression of it.
- **[w4/1082](../../done/1082.md) (done)** restores focus after a failed export. Keep that behavior.
- **[w23-routine/044](../../../w23-routine/done/044.md), [w0/026](../../../w0/done/026.md) and [w31-routine/175](../../../w31-routine/done/175.md) (done)** changed what the server returns for this read, not when the dashboard asks for it.

In `dashboard/src`, `git log -S` finds `GetLedgerPlaintextJournalDocument` only in the initial import (`af5339de0`). It finds no commit that added or removed `fetchPolicy` in the export button. `main` has no fix, so this is not deployment lag.

## Unverified

Exporting again without leaving the Journal, exports with a filter, and the dashboard's own writes between exports. Real changes from mobile, `bea` or a second browser tab: the test used a separate HTTP client. Other browsers and languages.

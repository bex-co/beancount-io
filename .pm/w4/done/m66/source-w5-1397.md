# Deleting an entry from Entry Context after it changed elsewhere says only "The requested resource could not be found.", and the confirmation stays open for a retry that cannot work (gap in w3-routine/642, which fixed Save only; mobile fixed Delete in w21/250)

**Severity:** minor. Nothing is deleted by mistake, but the message says the entry is gone while the panel still shows it, and the only offered action fails again. **Owner:** `dashboard` (`features/journal`). No API change. **Estimate:** 30–45 minutes including a rendered test. **A1/A2:** an agent (MCP, `bea`) or another tab editing the same entry is ordinary now, and Save in the same panel already explains this case.

**Found by:** `/qa-find-bugs-dashboard` on 2026-12-04 against `https://beancount.io` (entry chunk `main-BBmi61Hs.js`), headless Chromium at 1440×1000, English, signed in as the owner of the QA account's disposable synthetic ledger. The narration change below was restored byte-for-byte afterwards (the file's blob SHA matched the snapshot, ledger errors 0). Local HEAD `3185f6bf9` has the same code.

## Repro

1. In tab A, open **Journal** and click a transaction, for example `2026-08-28 * "FARMERS MARKET" "Produce"`. The Entry Context dialog opens with **Delete** and **Save**.
2. In tab B, open the file in **Edit**, change that entry's narration to `"Produce qa-…"`, and save.
3. In tab A choose **Delete → Delete entry**. `DeleteLedgerEntrySourceSlice` answers `NOT_FOUND` ("Entry with ID '…' not found"), because the edit gave the entry a new hash.
4. The only feedback is a toast, "The requested resource could not be found." The "Delete entry" confirmation stays open over the panel, which still shows the old text. Pressing **Delete entry** again sends the same stale hash. Nothing says the entry changed, and there is no Reload.

Control: the same steps with **Save** instead of Delete show w3-routine/642's inline notice ("This entry was changed or removed since you opened it, so your edit wasn't saved…", **Copy my edit**, **Reload**).

## Cause

`dashboard/src/features/journal/components/entry-context-panel.tsx:718-740`: `handleDelete` toasts `formatError(deleteError)` for every failure. `isStaleEntry` (line 104) already recognises `NOT_FOUND` and `CONFLICT`, but only `handleSave` uses it (line 701). `handleConfirmDelete` (lines 262-275) keeps the confirmation open after any failure so the user can retry, which never helps when the hash is stale. Both callers are affected: the Journal's Entry Context dialog and the standalone `/entry/$entryHash` page.

## Fix

Owned by `dashboard`.

- In `handleDelete`, treat `isStaleEntry(error)` like the stale save: close the confirmation, show no error toast, and show an inline notice: "This entry was changed or removed since you opened it, so it wasn't deleted. Reload to see the latest version." Give it the existing **Reload** action. Copy is not needed, as there is no draft.
- Other delete failures keep today's toast and the open confirmation.
- One new string in all 15 journal locales.

## Definition of done

- On production, steps 1–3 close the confirmation and show the changed-or-removed notice with **Reload**, and no "could not be found" toast. **Reload** refreshes the Journal, where the changed entry can be opened and deleted.
- A rendered test with a mocked `NOT_FOUND` from `DeleteLedgerEntrySourceSlice` asserts the notice, the closed confirmation and no error toast, and fails on the current code. Dashboard gates pass.

## Dedupe

Searched every board state for `entryChangedElsewhere`, `changed or removed`, `stale` with `delete`, `DeleteLedgerEntrySourceSlice` and `requested resource could not be found`. `w3-routine/done/642` fixed this for Save and its resolution covers Save only. `w21/done/250`, `w21/done/385` and `w21/done/694` fixed the same Delete case in the mobile app. `w3-routine/done/m41` added the delete confirmation. `w4/done/233` covers Budget deletion. No open item covers Entry Context Delete. The deleted-file case in the file editor is [w5/1396](source-w5-1396.md).

## Unverified

The entry was changed through a second tab, not by an agent; the server answer is the same. Deleting an entry that another tab already deleted was not run; it answers `NOT_FOUND` too, so the same notice fits.

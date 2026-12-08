# Editing a file that is deleted in another tab loses the edit or leads nowhere: Save says only "The requested resource could not be found." every time, and Out of date → Refresh swaps the editor for "File not found" and throws the draft away without asking (gap in w4/m46 and w2/110; mobile fixed this in w21/378)

**Severity:** minor. Unsaved text is lost without a prompt, but only when the open file is deleted elsewhere (another tab, a collaborator, an agent through MCP or `bea`). **Owner:** `dashboard` (`features/ledger-editor/file-editor`). No API change. **Estimate:** 45–60 minutes including rendered tests. **A1/A2:** agents and people now edit the same ledger at once, and the editor already handles every other kind of overlapping write (w2/110 conflict notice, w4/m46 refresh keeps drafts, w5/1167 signed-out drafts).

**Found by:** `/qa-find-bugs-dashboard` on 2026-12-04 against `https://beancount.io` (entry chunk `main-BBmi61Hs.js`), headless Chromium at 1440×1000, English, signed in as the owner of the QA account's disposable synthetic ledger. Each probe file was a new `qa-20261204-…txt` and was deleted again. The ledger's `main.bean` was not touched by these probes. Local HEAD `3185f6bf9` has the same code.

## Repro

1. Create a small text file, for example `qa-gone.txt`, and open it in tab A with **Edit**. Type a line. Do not save.
2. In tab B, open the same file and choose **More actions → Delete → Delete**. Tab B says "File deleted successfully".
3. **Save path.** In tab A press ⌘S. `UpdateLedgerFile` answers `NOT_FOUND` ("File qa-gone.txt does not exist"). The only feedback is a toast, "The requested resource could not be found." The draft stays in edit mode, and every further ⌘S gives the same toast. Nothing says the file was deleted, and nothing offers a way to keep the text as a file.
4. **Refresh path.** Repeat steps 1–2 (the delete can also come from the API). Within 30 seconds tab A shows **Out of date — click to refresh**. Click it. `GetLedgerFile` returns `null`, and the editor is replaced by "File not found: qa-gone.txt" with **Browse parent directory**. The URL keeps `?editMode=true`. There is no prompt, toast or copy action, and the typed text is gone.

The same steps with a file that still exists behave correctly: a stale save shows w2/110's notice ("This file changed since you opened it…", **Copy my edit**, **Load latest**), and Refresh keeps the draft (w4/m46).

## Cause

- Save: `features/ledger-editor/file-editor/components/ledger-file-view/index.tsx:188-191` toasts `formatError(error)` for anything that is not `CONFLICT` or a signed-out draft. `NOT_FOUND` maps to the generic `common.errors.notFound`. `text-file-view.tsx:226` turns only `CONFLICT` into an inline notice.
- Refresh: `index.tsx:350` renders `FileNotFoundView` whenever `fileContent` is missing. A refetch that finds the file gone returns `getLedgerFile: null` (no error), so the `failedRefresh` branch at line 135 that keeps the editor for a failed read does not apply, and `FileContentView` with its only copy of the draft unmounts. The w4/m46 fix kept the not-found view for missing files on purpose, without a draft in mind.

## Fix

Owned by `dashboard`.

- While the editor holds a draft, a refetch that finds the file gone keeps `FileContentView` mounted with the draft and shows an inline notice in place of w2/110's conflict notice: "This file was deleted since you opened it, so your edit isn't saved." Give it **Copy my edit** and **Save as new file**. With no draft, keep today's "File not found" view.
- A save refused with `NOT_FOUND` shows the same notice, not the toast.
- **Save as new file** creates the path again with the draft (`createLedgerFile`), keeps the new revision as the editor's base, and leaves edit mode as an ordinary save does. If the path exists again by then, show the w2/110 conflict notice instead of overwriting it.
- The mobile editor already does this ("File Deleted", Copy, Save as New File, w21/378), so match its wording where it fits.

## Definition of done

- On production, steps 1–3 show the deleted-file notice with **Copy my edit** and **Save as new file**. **Save as new file** commits the file once, with exactly the draft's text.
- Steps 1, 2 and 4 keep the draft in the editor after Refresh and show the same notice. Refreshing a deleted file with no draft still shows "File not found".
- Rendered tests in `ledger-file-view/__tests__/` cover a `NOT_FOUND` save and a `null` refetch with and without a draft, and fail on the current code. Dashboard gates pass.

## Blast radius

Only the file editor edits a whole file. Entry Context edits a slice and already says "changed or removed" on a stale save (w3-routine/642); its Delete has a separate gap ([w5/1397](source-w5-1397.md)). Create File and Upload create new paths and do not hold a draft of an existing file.

## Dedupe

Searched every board state for `deleted elsewhere`, `File not found`, `requested resource could not be found`, `Out of date` with `draft`, and `NOT_FOUND` with `save`. [w4/done/m46](../../done/m46/FINDINGS.md) fixed Refresh for a file that changed, not one that was deleted. `w2/done/110` handles `CONFLICT` only. `w21/done/378` and `w21/done/468` fixed the mobile editor and the ledger service's `NOT_FOUND` (which production now returns). `w5/done/1167` covers drafts when the session ends. No open item covers the dashboard editor's deleted-file case.

## Unverified

A real collaborator account and an MCP or `bea` delete were not used; the API delete and a second tab produce the same commit. Firefox and Safari were not tried.

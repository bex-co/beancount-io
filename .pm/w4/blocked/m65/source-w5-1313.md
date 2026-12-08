# After Smart Import or Upload Receipt refuses a file as too large, choosing the fixed file again does nothing: "This file exceeds the 10 MB limit" stays, though the file is now 75 bytes (gap in w4/129)

**Severity:** minor (there are workarounds, but the page gives no hint of them). **Owner:** `dashboard` (client only). **Estimate:** 15–20 minutes with tests. **A2:** the message says to try a smaller file. Saving a smaller version under the same name is the obvious way to do that, and the page then keeps saying the new file is too large. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-01 (17:45–17:47 UTC) against `https://beancount.io`, entry chunk `main-BBmi61Hs.js`. Local HEAD was `1d5c9fd11`. Isolated headless Chromium on macOS at 1440×1000, English, UTC, light theme, signed in as the QA owner on its disposable ledger, a fresh browser context per page. The browser blocked every GraphQL mutation. No receipt was uploaded and no AI quota was spent.

**Not deployment lag.** The served source maps match local source exactly for `steps/upload/file-upload.tsx`, `receipt-upload-zone.tsx` and `upload-files/index.tsx`.

## Repro

1. Open `/ledger/<owner>/<ledger>/import?lang=en` and choose an 11 MB `qa-statement.csv`. The page says "This file exceeds the 10 MB limit. Please try a smaller file."
2. Replace that file on disk with a valid 75-byte CSV at the same path, and choose it again. Nothing happens, and the same message stays.
3. On `/ledger/<owner>/<ledger>/receipt?lang=en`, do the same with a 6 MB `qa-receipt.png` and then a 2 KB one. "File is too large. Maximum size is 5MB." stays.

Every row was repeated on 2 fresh loads. The last column is the event the file input sent on the second choice:

| Page | Second choice | Result | Event |
| --- | --- | --- | --- |
| Smart Import | the same path, now 75 bytes | old message stays | `cancel` |
| Upload Receipt | the same path, now 2 KB | old message stays | `cancel` |
| Smart Import (control) | a different path, 75 bytes | **Preview Imported Data** opens | `change` |
| Upload Files (control) | the same path, now 75 bytes | the row changes from "11 MB Exceeds 1MB limit" to "75 B" | `change` |

On Smart Import, the different path was chosen right after the same-path attempt, in the same page.

**Expected:** choosing a file always checks the file as it is now, even at the same path.

**To reproduce this with a script,** set the file through Chromium's own `DOM.setFileInputFiles`. Playwright's `setInputFiles` sends its own `change` event every time, which would hide this bug.

## Root cause

A file input keeps its last choice, even after the page refuses it. If the same path is chosen again, Chrome sees no change and sends `cancel` instead of `change`. Neither page clears its input:

- Smart Import: `handleFileInput` (`dashboard/src/features/importer/components/steps/upload/file-upload.tsx:106-114`), with the size check at `:41`.
- Upload Receipt: `handleFileInput` (`dashboard/src/features/receipt/components/receipt-upload-zone.tsx:69-75`), with its checks at `:33` and `:39`.

Upload Files clears its input after every choice (`upload-files/index.tsx:277`), which is why it works. [w4/129](../../done/129.md) kept that line "so the same path can still be chosen again". Ask clears its input too (`agent-chat-input.tsx:199`, from source).

## Fix

In both `handleFileInput` functions, take the `File` from `e.target.files` first. Then set `e.target.value = ""` before checking or parsing it. Keep that order, because w4/129 fixed a bug where clearing the input first emptied the file list. A `File` already taken still works after the input is cleared. Leave dropped files as they are, since they don't use the input.

## Done when

- On Smart Import and Upload Receipt, after a file is refused as too large, choosing the same path with an accepted file works. Smart Import opens Preview. Upload Receipt clears the message and starts its usual upload.
- Choosing the same path again while it is still too large checks it again, and the message stays correct.
- An accepted file still shows its name and works as it does today. Choosing a different file and dropping a file still work, and the pickers stay disabled until hydration ([w4/266](../../done/266.md)).
- A test for each page chooses a refused file, then checks that the input's value is empty and that the handler still received the file. It fails on the current code. jsdom doesn't skip `change` for an unchanged path as Chrome does, so a test that only chooses a file twice would pass today. Repeat the repro above in Chromium.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

- The dashboard has four file inputs outside tests. Smart Import and Upload Receipt are affected. Upload Files works. Ask clears its input, by source, but was not tested.
- An error after a file is accepted is different. Smart Import and Upload Receipt replace the picker with an error view, so **Upload Different File** or **Try Again** brings back a new, empty input. This is from source and was not tested.
- The server and the APIs are not involved.

## Adjacent states

- **Unsupported types:** these refusals have the same cause, but changing a file's type usually changes its name, and so its path.
- **Cancelling the file picker** must still leave the page as it is.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for "same file" or "same path" near "again", `csv-upload`, `receipt-file-input`, `file-upload.tsx` and `receipt-upload-zone`. Also checked the open milestones. Nothing covers this.

- [w4/129](../../done/129.md) and [w3-routine/563](../../../w3-routine/done/563.md) (both done) are about Upload Files.
- [w4/266](../../done/266.md) (done) disables these pickers until hydration.
- [w2/128](../../../w2/done/128.md) (done) added Smart Import's on-page messages.

Commits on `origin/main` after `1d5c9fd11`, up to `5265c9d1b`, don't change `dashboard/`.

## Unverified

- Safari, Firefox and phone pickers, which may handle an unchanged choice differently. Clearing the input is safe either way.
- The operating system's file dialog. The test set the files through Chromium's own file input code, which is also what sent the `cancel` event.
- A valid receipt after the fix, because uploading one spends shared AI quota.

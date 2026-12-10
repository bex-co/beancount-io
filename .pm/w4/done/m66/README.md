# w4 · m66 — What you write is never silently lost

**Worker:** worker1 **Goal:** when a write can't land as the reader expects (the target changed or was deleted elsewhere, the session ended, another tab saved), the reader keeps what they typed and is told what happened; and an export always saves the ledger as it is now. **Status:** done

**Severity:** minor (w5/1292 is major: a stale file reported as a successful export). **Estimate:** ~3¼h of implementation, ~1½h of closing tasks. Dashboard only, client only; no API change.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Journal Export always reads the ledger as it is now (w5/1292) — **DONE** | 25m | — |
| [t002](./done/t002.md) | Saving one New Entry tab keeps the other tabs' drafts (w5/1301) — **DONE** | 50m | — |
| [t003](./done/t003.md) | Saving a file deleted elsewhere keeps the draft and offers to save it as a new file (w5/1396) — **DONE** | 45m | — |
| [t004](./done/t004.md) | Deleting an entry that changed elsewhere says so and offers Reload (w5/1397) — **DONE** | 35m | — |
| [t005](./done/t005.md) | An ended session keeps what was typed on Query, Ledger Settings, Ask, Overview's Ask box and Upload Files (w5/1441) — **DONE** | 45m | — |
| [t006](./done/t006.md) | Production check after the dashboard deploy — **DONE** | 25m | t001, t002, t003, t004, t005 |
| [t007](./done/t007.md) | Adoption surface — **DONE** | 15m | t001, t002, t003, t004, t005 |
| [t008](./done/t008.md) | Simplify — **DONE** | 20m | t007 |
| [t009](./done/t009.md) | Test coverage — **DONE** | 40m | t007 |
| [t010](./done/t010.md) | Closeout — **DONE** | 15m | t006, t009 |

## Definition of done

- A second Journal export after an outside change saves the current ledger.
- Saving one New Entry tab keeps every other tab's draft.
- Saving or refreshing a file deleted elsewhere keeps the draft and offers to save it as a new file.
- Deleting an entry changed elsewhere closes the confirmation and offers Reload, with no generic "could not be found".
- An ended session leaves Query, Ledger Settings, Ask, Overview's Ask box and Upload Files in place with the input kept and a signed-out notice.
- Tests fail on the pre-fix code, dashboard gates pass, and each repro shows the fixed behaviour on production.

## Unblocked

Production served the newer dashboard build during the verification below.

History of the block:

**Blocked 2026-12-07.** Every implementation and closing task that can run here is done. What is left is the production check, t006, and the Closeout, t010, which depends on it.

- **Blocker:** production does not carry the change. Production does not deploy from `main` automatically. On 2026-12-08 at 03:44 UTC, `https://beancount.io` still served the entry chunk `main-ieMZqlva.js`. That build predates this milestone, which landed in `16875c094`.
- **Landed on `main`:** the dashboard change in `16875c094` (t001–t005), with the closing tasks t007–t009 recorded in the same commit. The tests render the real components against the source notes' cases. No browser run against a local build was made.
- **Unblock:** the owner deploys the dashboard from `main` at or after `16875c094`. **Who can clear it:** the owner, who runs production deploys.
- **Next step once deployed:** run t006 as written:
  - Check that the served entry chunk is no longer `main-ieMZqlva.js`. Check that the file editor's chunk carries "deleted or moved since you opened it" and the journal chunk "so it wasn't deleted".
  - On the QA owner's disposable ledger, signed in, in headless Chromium:
    - **w5/1292:** export, commit an entry with a separate HTTP client, return to the Journal, export again. Expect one `GetLedgerPlaintextJournal` and 13 entries, at 1440px and 390px; the reverse case saves 12. After an export, Out of date → Refresh sends no `GetLedgerPlaintextJournal`.
    - **w5/1301:** with the source note's half-typed transaction, save an Account at 1440px and a Note at 390px. New Entry stays on the transaction with every value, and "Entry created successfully" shows.
    - **w5/1396:** with a typed line in a file deleted in another tab, ⌘S and then Refresh each show the deleted-file notice and keep the text. Save as new file commits once with exactly that text.
    - **w5/1397:** delete an entry whose narration changed in another tab. The confirmation closes, the notice offers Reload, and no "could not be found" toast appears.
    - **w5/1441:** on Query, Ledger Settings, Ask, Overview's Ask box and Upload Files, type, clear the cookies, and wait 45 s. The page stays with the input and the signed-out notice. With nothing typed, it goes to sign-in with `next`.
  - Undo every write, record the evidence in t006, then run t010.

## Source + Goal linkage

- **Source:** `/pm-brainstorm more for w4` candidate 2, 2026-12-07, verified against `main` at `011d08d83` and routed to w4 by the user via `/pmx`. It promotes five w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1292.md](./source-w5-1292.md), [source-w5-1301.md](./source-w5-1301.md), [source-w5-1396.md](./source-w5-1396.md), [source-w5-1397.md](./source-w5-1397.md) and [source-w5-1441.md](./source-w5-1441.md).
- **Evidence:** a user report of 2026-11-01 (w3-routine/650: "a false 'out of date' after every save reads as data loss to a new user") set the bar this class is held to. Five failures on the shipped production surface between 2026-12-01 and 12-05 show the same harm on other paths, and each is a "gap in" an earlier fix (w4/234, w2/123 and w4/256, w3-routine/642, w5/1167): the class has been fixed piecemeal, one path at a time.
- **Goal linkage:** **A2 — Frictionless onboarding.** The feeling is safety: a newcomer who loses a half-typed transaction, or sees a stale export reported as a success, stops trusting the app with their books.
- **Expected outcome:** after the deploy, nothing a reader types or exports is silently discarded or stale on these paths; each refusal says what happened and how to keep the work.
- **Why now:** w5 closed two of the brainstorm's seven notes today (w5/1230, every write now ends in the shared refresh; w5/1248, New Entry's notes appear in the Journal), which leaves the paths where a write can't land. Adoption surface is included because the change adds user-facing notices in 15 languages.

## Scope and dedupe

w5/1230 and w5/1248 were part of the brainstorm candidate and are already done in w5. [w5/1414](../../../w5/done/1414.md) (Refresh drops focus) stays in w5.

## Verification

Verified on 2026-12-09 Pacific in signed-in Chromium on production `main-Bjor81eP.js`.

- Journal export saved 12 then 13 transactions at 1440×1000 after a separate client added an entry, and 13 then 12 at 390×844 after the client removed it. The downloaded text included or excluded the probe as expected. Each export made exactly one plaintext read. Out of date → Refresh at both widths made no plaintext read, and the next export still saved the current ledger.
- Saving an Account at 1440×1000 and a Note at 390×844 kept the New Entry dialog open on the Transaction tab. Its payee, narration, two accounts and amount matched the draft before the save. The success message appeared and the synthetic write was confirmed.
- After a separate client deleted the open file, both the save shortcut and Out of date → Refresh showed the deleted-file notice, offered Copy my edit, and kept the draft. Save as new file wrote exactly that draft once. A clean editor showed File not found after Refresh.
- After the separate client changed a real synthetic transaction's narration, Delete closed its confirmation and offered Reload with no generic not-found toast. Reload showed the changed transaction, which was still present in the ledger.
- Query, Ledger Settings, Ask, Overview Ask and Upload Files all retained their input for 45 seconds and showed the signed-out notice after cookies were cleared. Upload Files also retained its selected file. Clean controls on all five redirected to sign-in with the correct next page. The browser blocked mutations in the sign-out checks.
- The temporary file was removed. The test ledger's `main.bean` was restored byte for byte with zero ledger errors. Rendered regression results and dashboard gates remain recorded in t009.

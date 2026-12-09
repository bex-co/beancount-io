# When the session ends, Query, Ledger Settings, Ask, Overview's Ask box and Upload Files throw away what was typed: within 30 seconds the page goes to sign-in with no notice, and signing in again brings back an empty form (gap in w5/1167)

**Severity:** minor. Nothing wrong is saved, but typed work is lost without a word: an unrun BQL query, a new ledger name or description, an Ask question, or chosen files and their commit message. **Owner:** `dashboard` (client only; no API change). **Estimate:** 30–45 minutes including rendered tests. **A1/A2:** the Query page and Ask are where people and agents' owners work out questions about a ledger, and Ledger Settings and Upload Files are first-week setup steps. w5/1167 promised that "a session that ends while the page holds unsaved input must not navigate away from it", and that now holds for New Entry, the file editor, Create File and the dialogs, but not for these pages.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-05 (14:55–15:15 UTC) against `https://beancount.io`, entry chunk `main-BBmi61Hs.js`. Local HEAD `866fbbbbb`. Isolated headless Chromium on macOS at 1440×1000, English, UTC, light theme, signed in as the QA owner on its disposable synthetic ledger, a fresh browser context per case. As in w5/1167 and w5/1311, clearing that context's cookies stood in for signing out in another tab; the server session itself was left alone. The 30-second check for new commits then got the server's real `UNAUTHENTICATED` answer. Every GraphQL mutation was blocked or answered inside the browser, so nothing was written: the ledger's `main.bean` blob, last commit and description were unchanged afterwards, with 0 ledger errors.

## Repro

On a ledger you own, open each page below, type, then sign out in another tab (or clear the site's cookies) and leave the page alone:

| Page | Typed | Result (2 fresh loads each) |
| --- | --- | --- |
| `/ledger/<owner>/<ledger>/query` | a new query in the editor, not run | 26–27 s later (the next 30-second check) the tab goes to `/auth/login?next=…/query`. No notice. After signing in, `next` opens Query with the default query; the typed one is gone. |
| `/ledger/<owner>/<ledger>/settings` | text added to **Description**, not saved | Same, after 27 s, to `/auth/login?next=…/settings`. The saved description comes back. |
| `/ledger/<owner>/<ledger>/agent` (Ask) | a question in the composer, not sent | Same, after 27 s. The composer is empty after sign-in. |
| `/ledger/<owner>/<ledger>` (Overview, "Ask me anything about this ledger...") | a question, not sent | Same, after 27 s (1 load). |
| `/ledger/<owner>/<ledger>/files/upload/main` | one file chosen, a commit message typed | Same, after 26–27 s. Upload Files is empty after sign-in. |

Pressing the page's own button after the session ended does the same at once: **Save** on Ledger Settings and **Upload** on Upload Files went straight to `/auth/login?next=…` and the input was gone (1 load each; the write's `UNAUTHENTICATED` answer was given by the browser, so that step is simulated).

**Control, same build and setup:** New Entry (`/journal?action=new-entry&directive=transaction`) with a payee typed stayed put for the whole 40 s checked. The poll was refused as `UNAUTHENTICATED` at 27 s, the payee was kept, and the dialog showed "You've been signed out. Sign in again in a new tab, then return here to save what you typed." with **Sign In**. w5/1311 recorded the same control for Create File.

**Expected:** these pages keep what was typed and show the same notice, as New Entry does. A page with nothing typed still goes to sign-in.

## Cause

- `dashboard/src/common/components/ledger-layout/ledger-out-of-date-indicator.tsx:28` asks for the latest commit every 30 s on every ledger page.
- `dashboard/src/common/apollo/links/auth-error-link.ts:117-121`: on `UNAUTHENTICATED` the link stays on the page only when `notifySignedOutDraft()` finds a registered draft; otherwise it calls `hardNavigate` to `/auth/login?next=…`.
- A draft is registered only by mounting `DraftSessionNotice` (`common/components/draft-session-notice.tsx:13-17`, which calls `registerProtectedDraft` from `common/lib/auth/draft-session.ts:14`). w5/1167's fix (`de0cba08c`) mounts it in `discard-draft-guard.tsx:76` (New Entry, Open Account, Add Budget, Create/Edit Ledger, Invite, profile, key and token dialogs), `entry-context-panel.tsx:535`, `create-file/index.tsx:405` and `file-edit-mode.tsx:202`.
- None of these pages mounts it, so their input is invisible to the link:
  - Query: `features/bql/pages/index.tsx:52` (`queryText`).
  - Ledger Settings: `features/ledger-data/settings/general-settings-section/index.tsx:58-61` (`ledgerName`, `ledgerDescription`).
  - Ask: `features/ai-agent/pages/agent/page.tsx:76-77` (`input`, `stagedFiles`).
  - Overview's Ask box: `features/ai-agent/components/quick-ask-input.tsx:14` (`question`).
  - Upload Files: `features/ledger-editor/upload-files/index.tsx:75-76` (`selectedFiles`, `commitMessage`).

## Fix

- On each page, mount `DraftSessionNotice` near the submit control while there is input to lose. That means: Query text that differs from the query the page opened with; a Ledger Settings name or description that differs from the saved one; a non-empty Ask composer or a staged file; a non-empty Overview Ask box; a chosen file or a typed commit message on Upload Files.
- Register only while there is input. A page with nothing typed must keep today's redirect with `next`.
- Do not register search and filter boxes (Accounts, Events, Journal filters). They hold no work worth a notice.
- No change to `auth-error-link.ts` or `draft-session.ts` should be needed. Reuse the existing notice, words and translations.

## Done when

- On each of the five pages, with input as above, ending the session leaves the page in place for at least 45 s with the input intact and the signed-out notice shown. After signing in again in a new tab and returning, **Execute** (Query), **Save** (Ledger Settings), **Send** (Ask and Overview) and **Upload** (Upload Files) work with the kept input.
- **Save** and **Upload** refused as `UNAUTHENTICATED` keep the input and show the notice.
- With nothing typed, each page still goes to `/auth/login?next=<that page>`.
- Rendered tests mount Query, Ledger Settings and Upload Files with a typed value and answer the latest-commit read and the write with `UNAUTHENTICATED`. They assert no navigation and the notice, and the read-path test fails on the current code. `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

- Same mechanism, by source and not tested here: Upload Receipt's review (`features/receipt/components/receipt-review-form.tsx`) and Bank Sync's review (`features/plaid/components/transaction-review-table.tsx`). Receipts spend shared AI quota, and Bank Sync needs a linked bank. Check both while fixing.
- Smart Import has the same gap. [w5/1311](../../done/m61/source-w5-1311.md) (open) covers it together with leaving the page. Fix both with the same pattern.
- An Ask conversation already on screen was not tested, because sending a question spends AI quota.

## Adjacent states

- **Reload:** on all four pages tested (Query, Ledger Settings, Ask, Upload Files), a reload asked nothing and lost the input (1 load each). Whether these pages should ask before reload or Back, as w5/1166 made New Entry and Add Budget do, is a separate decision and not part of this note.
- **Gateway failure:** when Save or Upload got a 502 HTML answer (simulated in the browser), both pages kept the input and said "The service is temporarily unavailable. Please try again shortly." That works.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `registerProtectedDraft`, `DraftSessionNotice`, `notifySignedOutDraft`, "signed out", "session ends" and "sign-in" near Query, Ask, Ledger Settings, Upload Files and draft loss.

- [w5/1167](../../../w5/done/1167.md) (done, `de0cba08c`, live in this build) fixed New Entry and the file editor and added the registry. It does not name these pages.
- [w5/1311](../../done/m61/source-w5-1311.md) (open) is Smart Import only.
- [w5/1437](../../../w5/done/1437.md) (open at the time) loses input typed into Overview's Ask box and Ledger Settings before the page has hydrated. That is a different cause.
- [w5/1376](../../../w5/done/1376.md) (done) loses a typed query when an offline hover reloads the page. Also a different cause.
- [w5/1367](../../../w5/done/1367.md) covered a signed-out visitor losing an Ask question at sign-in on a public ledger. That visitor was never signed in, so the registry does not apply.

Not deployment lag: none of the five pages mounts `DraftSessionNotice` at HEAD `866fbbbbb`.

## Unverified

- A real sign-out in a second tab, a revoked session, and natural expiry. Clearing cookies stood in for all three.
- The phone layout, other browsers and other languages.

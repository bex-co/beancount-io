# Leaving Smart Import throws away the whole import without asking: Back, a sidebar link or a reload returns to "Drop your file here", and a sign-out elsewhere jumps to sign-in within 30 seconds (gap in w5/1166 and w5/1167)

**Severity:** major (work is lost with no warning; nothing wrong is saved). **Owner:** `dashboard` (client only). **Estimate:** 45–60 minutes with tests. **A2:** importing a bank statement is one of the first things a newcomer does. Every row needs a target account, so one stray click can mean choosing them all again. Create File, the file editor, New Entry, Add Budget and Entry Context already ask first. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-01 (17:39–17:47 UTC) against `https://beancount.io`, entry chunk `main-BBmi61Hs.js`. Local HEAD was `1d5c9fd11`. Isolated headless Chromium on macOS at 1440×1000, English, UTC, light theme, signed in as the QA owner on its disposable ledger, a fresh browser context per case. Drafts only: the browser blocked every GraphQL mutation, and none was attempted in these cases.

**Not deployment lag.** The served source maps match local source exactly for `import-workflow-container.tsx`, `use-import-workflow.ts`, `transaction-config-form.tsx`, `discard-draft-guard.tsx`, `draft-navigation-guard.tsx`, `draft-session.ts` and `auth-error-link.ts`.

## Repro

Use this CSV on a ledger with both accounts below:

```csv
Date,Payee,Description,Amount
2026-03-02,qa-20261201-r16 Cafe,Coffee,-4.50
2026-03-03,qa-20261201-r16 Market,Groceries,-45.67
```

1. Open the Journal, then choose **Import → Smart Import** in the sidebar, so that Back stays inside the app.
2. Choose the CSV and press **Continue to Configure**.
3. Set **Source Account** to `Assets:Bank:Checking` and the first row's target to `Expenses:Food:Coffee`. Both fields were read back before leaving.
4. Leave in one of these ways:

| Leave by | Result |
| --- | --- |
| **Journal** in the sidebar, then Back (2 fresh loads) | No question. Back shows "Drop your file here". |
| Browser Back, then Forward (2 fresh loads, same document) | No question. Forward shows "Drop your file here". |
| Reload (2 fresh loads) | No `beforeunload` prompt, then "Drop your file here". |
| The session ends: this context's cookies cleared, page left alone (2 fresh loads) | After 26 and 27 seconds, the page goes to `/auth/login?next=…/import` with no explanation. |
| **Upload Different File** in Preview, after correcting a payee (1 load) | No question. The corrected row is gone. |

At 390×844, Back to a separately loaded Journal page also gave no `beforeunload` prompt (1 load). That was a full page load, not in-app navigation.

**Controls**, in the same setup, on Create File with a name typed (1 load each):

- **Journal** in the sidebar opens "Unsaved Changes", with **Stay** and **Leave Without Saving**.
- Reload raises `beforeunload`.
- When the session ends, the page stays put for the full 45 seconds checked. The name is kept, with "You've been signed out. Sign in again in a new tab, then return here to save what you typed."

**Expected:** Smart Import asks before dropping the reader's work, and keeps that work when the session ends, as Create File does.

## Root cause

- The whole import is React state: `currentStep`, `parseResult` and `configDraft` (`dashboard/src/features/importer/hooks/use-import-workflow.ts:24-28`). Leaving the route unmounts it.
- Nothing in `features/importer` blocks navigation or handles `beforeunload`.
- When a request is refused as signed out, `auth-error-link.ts:117` stays on the page only if a draft is registered (`notifySignedOutDraft`, `common/lib/auth/draft-session.ts`). Smart Import never registers one, so the next background request sends it to sign-in. w5/1167 traced that request to the 30-second check for new commits.
- **Upload Different File** calls `handleBack` (`use-import-workflow.ts:40-52`), which clears the rows and the draft straight away.

## Fix

- In `ImportWorkflowContainer`, work out whether there is work to lose. Count edited or deleted Preview rows, and any Configure choice. Rows read by AI should count even if unedited, because reading the file again spends AI tokens. This part is from source and was not tested.
- While there is, guard navigation and reloads, and mount `DraftSessionNotice` so the draft is registered. Reuse the existing pieces, not a new dialog.
- **Don't pass `navigation` to `useDiscardDraftGuard` unchanged.** Its `DraftNavigationGuard` (`common/components/draft-navigation-guard.tsx:14-18`) blocks every router navigation. That works for a dialog, but this is a full page with a language menu, so changing language would ask too. Create File avoids this with `useBlocker` and `isLanguageOnlyTransition` (`create-file/index.tsx:159-169`, [w4/1088](../../w4/done/1088.md)). Do the same here.
- Ask before **Upload Different File** too, but only when there is work to lose.
- While an import is being sent, hold navigation without asking, as New Entry does.
- A successful import must clear the guard before **View Journal** navigates.
- Don't save the draft in browser storage. `features/importer/AGENTS.md` says it is never kept in localStorage, and asking before leaving doesn't need it.

## Done when

- With an edited Preview row, or with Configure choices made, a sidebar link, browser Back and **Upload Different File** each ask first. Staying keeps every row, edit, account and selection. Leaving completes the navigation that was asked for.
- A reload in the same states raises `beforeunload`.
- If the session ends, the page stays, with the rows and choices intact and the signed-out notice showing. After signing in again in another tab, **Import** works without a new upload.
- Changing the language mid-import doesn't ask, and keeps the draft.
- The empty upload step, an untouched CSV that did not need AI, and a successful import all leave without asking.
- Tests render the real container with a router and cover a link, Back with both answers, a language change, a finished import, and a signed-out response. The Back and signed-out tests fail on the current code.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

- `useImportWorkflow` is used only by `ImportWorkflowContainer`, which serves `/import`.
- [w5/1276](./source-w5-1276.md) (open) keeps the same draft after the ledger refuses an import. Both notes change the container. After a refusal, the kept draft must still count as work to lose. If w5/1276's **Start Over** stays, it should ask in the same way.
- By source, Upload Receipt's review and Bank Sync's review have no navigation guard either. Neither was tested: receipts spend shared AI quota, and Bank Sync needs a linked bank. Check both before extending this fix to them.
- The server, the APIs, the CLI and the mobile app are not involved.

## Adjacent states

- **Moving between Preview and Configure** already keeps the draft (see `features/importer/AGENTS.md`), and must not ask.
- **A file that can't be read** shows its error with nothing to lose, so leaving must not ask.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for Smart Import near "leave", "navigate", "reload", "browser Back", "unsaved" and `beforeunload`, and for `import-workflow-container`, `registerProtectedDraft`, `DraftNavigationGuard`, `useBlocker`, `configDraft` and "Upload Different File". Also checked the open milestones. Nothing covers this, and no note says losing the work is intended.

- [w5/1166](../../w5/done/1166.md) (done) added the Back and reload question to New Entry and Add Budget. [w5/1167](../../w5/done/1167.md) (done) keeps registered drafts when the session ends. Neither mentions Smart Import.
- [w5/1276](./source-w5-1276.md) (open) is about an import the ledger refuses. It notes that Back leaves the page, but its fix doesn't cover leaving.
- [w2/123](../../w2/done/123.md) (done) is about closing dialogs.
- The `.pm/DO_NOT_DO.md` rule on draft recovery is about the mobile app and saved drafts. This note saves nothing.

Commits on `origin/main` after `1d5c9fd11`, up to `5265c9d1b`, don't change `dashboard/`.

## Unverified

- Returning through the browser's back/forward cache. Playwright's Chromium is expected to run with it off.
- Signing out from a real second tab. Clearing this context's cookies stood in for it, as in w5/1167, to keep the shared QA session alive.
- Losing rows read by AI, other browsers, other languages, and in-app Back on a phone.

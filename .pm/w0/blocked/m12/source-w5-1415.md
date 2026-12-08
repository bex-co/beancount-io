# New Entry → Balance refuses a statement's closing balance under the statement's own date and never says why: the account page shows 6,702.01 after 2026-08-20, yet `2026-08-20 … 6702.01 USD` is refused "expected 6702.01 USD, got 6764.11 USD", with no word that a balance is checked at the start of its day (`bea` and the MCP prompts say so)

**Severity:** minor (nothing is written wrongly; the refusal blocks a correct number and gives no way to understand it). **Owner:** `dashboard` (`features/journal/components/new-directive-dialog/balance-form.tsx` and the journal locales). No API change. **Estimate:** 30–45 minutes including the 15 locales and a rendered test. **A2:** a balance assertion is how a newcomer reconciles the ledger with a bank statement, and the Balance tab is the dashboard's only way to write one. The natural first try is the statement's closing balance under the statement's last day, or today's balance under today's date. Beancount checks a `balance` at the start of its date, before that day's transactions, so both are refused whenever the account moved that day. The refusal quotes a "got" figure that the account page shows as the balance two rows earlier. The reader has no way to tell that only the date is wrong. `bea add balance` explains it ("Balance assertions run at the start of the day, before that day's transactions. For a statement closing balance, use the following day's date.", `cli/src/bea_engine/ledger/write.py:1950-1954`). Since w31-routine/122 the MCP `reconcile-account` and `close-month` prompts say it too. The dashboard is the one surface that doesn't.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-05, 00:45–00:57 UTC, against `https://beancount.io` (entry chunk `main-BBmi61Hs.js`), with local HEAD `b361c798d`. Isolated headless Chromium (Playwright MCP), 1440×1000, en-US, light theme, no filters. Signed in as the QA owner on the designated disposable ledger `<qa-owner>/mcp-agent-eval`. The refused write changed nothing. The control write (step 4) was removed again: `main.bean` is back to blob `f1a0b83c` and the ledger check is clean.

**Not deployment lag.** At HEAD, `balance-form.tsx` still has no description or hint: its fields are Date, Account, Amount and Currency, then **Create Balance Entry**. None of the six commits to the New Entry dialog or the refusal text since 2026-11-20 (w5/1140, w5/1165–1167, w31-routine/278, w31-routine/281) adds one.

## Repro

`Assets:Bank:Checking` in the fixture has one posting on 2026-08-20 (`WHOLE FOODS`, −62.10 USD).

1. Open `/ledger/<owner>/<ledger>/account/Assets:Bank:Checking`. The 2026-08-20 row reads **WHOLE FOODS · −62.10 USD · Balance 6,702.01 USD**, and the 2026-08-03 row above it reads **Balance 6,764.11 USD**.
2. Open `/ledger/<owner>/<ledger>/journal?action=new-entry&directive=balance`. The Balance tab shows Date, Account, Amount and Currency, and nothing about when the balance is checked.
3. Enter Date `2026-08-20`, Account `Assets:Bank:Checking`, Amount `6702.01`, Currency `USD`, and press **Create Balance Entry**. GraphQL `bulkEntries` answers `VALIDATION_FAILED`, with `newLedgerErrors` "Balance failed for Assets:Bank:Checking: expected 6702.01 USD, got 6764.11 USD (main.bean:89)". The dialog stays open with **This would add an error to your ledger: Balance failed for Assets:Bank:Checking: expected 6702.01 USD, got 6764.11 USD (main.bean:89)** above the fields. Nothing tells the reader that 6764.11 is the balance at the start of 2026-08-20, or that the next day would pass. Seen twice, each from a fresh load. The default date (today) has the same trap once today's transactions are entered.
4. **Control.** The same entry dated `2026-08-21` is accepted: "Entry created successfully", commit `2026-08-21 balance Assets:Bank:Checking 6702.01 USD`, no ledger errors.

## Cause

`dashboard/src/features/journal/components/new-directive-dialog/balance-form.tsx:183-273` lays out the four fields with labels only. No `FormDescription` or other text says when the assertion is checked. A refusal is shown through `getNewLedgerErrorDetail` (`common/lib/errors/error-message.ts:205-215`) and `common.errors.wouldBreakLedger`. That passes on the ledger's own diagnostic, which states the expected and actual amounts but not the day semantics.

## Fix

Target behavior: the Balance tab says, before and after a submit, that a balance is checked at the start of its date, and what to do for a statement's closing balance.

- Under the Balance form's fields, add one line of localized description, for example **"A balance is checked at the start of its date, before that day's transactions. For a statement's closing balance, use the day after the statement ends."** Link it to the Date and Amount inputs with `aria-describedby` (the shared `FormDescription` in `common/components/ui/form.tsx` does this for its own field), so a screen reader hears it with those fields too.
- Add the new key to the English journal locale and translate it in all 15 (`yarn i18n:prepare`, then translate; `yarn i18n:check` must be clean).
- Keep the refusal as it is. No prose matching on the ledger's message (w2/013), and no API change.

## Definition of done

- After a dashboard deploy, step 2 shows the description under the Balance form at 1440×1000 and 390×844. Step 3 still refuses, and the description stays visible beside the refusal. The same entry dated 2026-08-21 still saves.
- A rendered test on `BalanceForm` checks that the description is present and is part of the Date and Amount inputs' accessible description. It fails with the change reverted.
- Dashboard gates pass: `yarn format:check`, `yarn lint`, `yarn test` and `yarn build`.

## Blast radius

The Balance tab is the dashboard's only balance writer: `LedgerEntryType.Balance` appears only in `balance-form.tsx:137`. Smart Import, Upload Receipt and Bank Sync write transactions only. Mobile has no balance form (w5/1379's blast-radius note). `bea add balance` has the hint already, and so do the MCP prompts (w31-routine/122).

## Dedupe

Searched every `.pm/**/*.md`, `done/` and `blocked/` included, for "start of the day", "start of its day", "following day", "day after", "closing balance", "statement balance", "Balance failed" and `balance-form`. The day-semantics items are all CLI or MCP: w5/396, w5/399 and w1/339 (bea's hint and `--pad-from`), and w31-routine/122 (MCP prompts). The dashboard Balance items are about other things: w3-routine/558 (float digits), w3-routine/560 (unopened accounts), w5/1214 and w5/1181 (Journal status rows), w5/1291 (the post-save warning), and w5/1379 (Add Budget's currency, which leaves the Balance form's currency default out of scope). No `DO_NOT_DO.md` entry covers balance assertions.

**Unverified:** other languages and the 390px layout were not exercised. The refusal's `main.bean:89` names the line the new entry would take, as w31-routine/116 intends for an error in the new text.

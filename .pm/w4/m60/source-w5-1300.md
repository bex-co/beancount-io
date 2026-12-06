# New Entry silently drops an amount typed on a posting with no account: Cash (auto), Later 40.00 and a third row with only 20.00 saves as −40.00 / 40.00, and says "Entry created successfully" (changes one clause of w3-routine/m26)

**Severity:** major. The ledger records the wrong amount, and nothing points to it: the saved entry balances, so the ledger check passes. The user does have to miss an account first. **Owner:** `dashboard` (client only). **Estimate:** 30–45 minutes including tests. **A2:** a split purchase is an everyday first transaction. Missing one account should be pointed out, as it is on mobile, not change the total. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-01 (13:29–13:32 UTC) against `https://beancount.io`, entry chunk `main-BBmi61Hs.js`. Local HEAD was `0cf9cf31f`. In the served chunk `ledger._ledgerOwner._ledgerName.journal-BTQpF6KT.js`, the source maps for `transaction-form.tsx` and `transaction-auto-balance.ts` match local source exactly, so this is not deployment lag. Isolated headless Chromium, English, UTC, 1440×1000 and 390×844, signed in as the QA account, which owns the disposable ledger `<qa-owner>/qa-20261102-units-by-cost`.

## This changes a recorded rule

This is not a regression. The first bullet of [w3-routine/m26](../../w3-routine/done/m26/README.md)'s definition of done skips a row with no account "whether the unused row has an empty amount or100". This note asks to change the `100` half. The empty half stays.

- m26 fixed a real mismatch: a skipped row still counted toward the automatic amount, so the form could prepare 10 / −110 or `NaN`. Its source note (`w3-routine/067`, now only in git history: `git show a623f7451:.pm/w3-routine/067.md`) took "the existing intentional rule that skips blank-account rows" as given. Neither discusses refusing a row that has an amount.
- The skip came with the original code import (`af5339de0`, 2026-07-28, comment "skip empty accounts"). Neither m26 nor 067 records an owner decision about it.
- If triage concludes that the `100` case is the owner's choice, block this note with that question. Don't implement it or drop it.

## Repro

Use a disposable ledger in USD with `Assets:Cash`, `Assets:Later` and `Assets:Mixed` open.

1. Open **Journal → New Entry → Transaction**. Enter narration `qa-20261201-r11 orphan amount`.
2. Posting 1: `Assets:Cash`, amount blank. Posting 2: `Assets:Later`, `40.00`. A third row appears. Type `20.00` as its amount and leave its account blank.
3. Posting 1 shows **−40.00 auto**. No field shows an error, and **Create Transaction Entry** is enabled. Click it.

**Actual:** the dialog closes and the message is **"Entry created successfully"**. The file gains:

```beancount
2026-12-01 * "qa-20261201-r11 orphan amount"
  Assets:Cash                                        -40.00 USD
  Assets:Later                                        40.00 USD
```

The 20.00 is gone. If it was part of the purchase, Cash should be −60.00.

**Expected:** nothing is sent. Posting 3 says **"Account is required"** and its account field gets focus. The draft stays as typed. Once an account is chosen, Posting 1 becomes −60.00, and saving writes all three postings.

**How it was tested:** from fresh loads at 1440px and 390px, with the save recorded and blocked in the browser. Both times, `BulkEntries` held only `Assets:Cash -40.00` and `Assets:Later 40.00`. The only alert was the connection error caused by the block. It was then really saved once, at 1440px. The ledger was restored afterwards (see **Cleanup**).

## Comparison

- **Mobile refuses this draft (source only, not run).** `validatePostings` (`mobile/src/screens/multi-postings-transaction/postings-utils.ts:507-509`) returns `missingAccount` for any posting without an account.
- **Fava keeps the posting (source only, not run).** On Fava's `main` branch on 2026-12-01, `Posting.is_empty()` in `frontend/src/entries/index.ts` is `!this.account && !this.amount && this.meta.is_empty()`, and `Transaction.toJSON` drops only empty postings. What Fava shows when saving one with no account was not checked.
- **The dialog's Balance and Note forms** already require an account, with the same "Account is required" message (`balance-form.tsx:61`, `note-form.tsx:52`).

## Root cause

All in `dashboard/src/features/journal/components/new-directive-dialog/`:

- `isEligiblePosting` (`transaction-auto-balance.ts:26`) checks only that the account is not blank.
- `computeAutoBalance` (`:59`) and `findUnresolvedEligibleAmount` (`:122`) skip every other row, whatever its amount.
- `onSubmit` (`transaction-form.tsx:257-259`) then removes those rows from the request. The form's schema allows a blank account, so nothing checks for a row with an amount but no account.

When no amount is blank, skipping a row can leave the rest unbalanced, and the ledger can then refuse the entry. Here an automatic amount balances the remaining rows. Other rows that still balance without the skipped one would save too, but that was not tried.

## Fix

- Before building the request, find each row with an amount but a blank (trimmed) account. If there are any, send nothing. Put `journal.accountRequired` on each one's account field and focus the first. The string already exists, so check that all 15 languages have it and add no new one.
- Check the amount, not the currency: the automatic extra row starts with a currency, and must still be ignored while its amount is blank. An explicit `0` counts as an amount. Text that can't be read as a number keeps its current error.
- Use the same check for the button and for ⌘/Ctrl+Enter. The shortcut already submits the form through `requestSubmit()`.
- Clear the error when the row gets an account, loses its amount, or is removed.
- Leave `computeAutoBalance` alone. A row without an account must still never receive or affect an automatic amount, so its test "ignores unused blank-account rows when inferring a residual" stays. Only submitting changes.

## Done when

- The repro sends no request, marks Posting 3 and focuses its account. Choosing `Assets:Mixed` changes the automatic amount to −60.00, and saving sends all three postings. Clearing the 20.00, or removing the row, saves −40.00 / 40.00.
- Rendered tests of the real form check this for a row at the start, middle and end, an account of only spaces, an explicit `0`, and ⌘/Ctrl+Enter. They fail on the current code.
- Unchanged: the extra blank row is ignored; an all-blank row in any position is ignored; 10 / −4 / blank still gives −6; currencies still balance separately.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Blast radius

`TransactionForm` has one caller, the New Entry dialog, and the dialog has one caller, the Journal page. Links that open New Entry → Transaction lead to this same form. `isEligiblePosting` has no other production users. By source, Receipt Review always builds two postings (`features/receipt/hooks/use-receipt-workflow.ts:178`), and a search for the same account filter in Receipt, Bank Sync and Smart Import found none. Those three were not run. The API is not involved: it saves the postings it is sent.

## Adjacent states

- **Write in progress:** the fields stay locked. The check runs before the request, so it never interrupts one.
- **Failed save, network error or ended session:** current handling and the draft stay as they are.
- **An account that isn't open:** the existing notice and "Also open…" option still apply once an account is typed.
- **Several rows without accounts:** mark every one, not only the first.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, and git history for `isEligiblePosting`, `computeAutoBalance`, auto-balance, blank, unused or trailing rows, "without an account" and "skip empty accounts".

- [w3-routine/m26](../../w3-routine/done/m26/README.md) (done): see **This changes a recorded rule**.
- [w3-routine/499](../../w3-routine/done/499.md) and [w4/1026](../../w4/done/1026.md) (done): entries that don't balance. This one does.
- [w4/339](../../w4/done/339.md) (done): the currency of an automatic amount. It confirms only that a fully blank third row is ignored.
- [w5/1221](../../w5/1221.md) (open): an automatic amount in a foreign currency. It changes the same files, so coordinate the two.

## Cleanup

The probe was commit `92c37d2`. Commit `01824ea` restored `main.bean` byte for byte (blob `64a178bd`, 3,008 bytes, 0 ledger errors). Only those two commits remain in the history.

**Not checked:** other languages, Firefox, Safari, a real save at 390px, ⌘/Ctrl+Enter, and a live fix.

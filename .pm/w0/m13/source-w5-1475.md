# New Entry keeps the ledger's currency on a posting whose account the ledger opened for one other currency: `Expenses:Vacation` (`open … VACHR`) goes out as `8 USD`, the currency list offers all nine currencies for it, and the ledger refuses the entry, where Fava 1.31 offers only `8 VACHR`

**Severity:** minor. Nothing wrong is written, because the ledger refuses the currency. But a plain entry on a fund, vacation-hours or foreign-currency account needs its currency changed by hand on every posting, and the form gives no hint before sending. **Owner:** `dashboard` (`features/journal/components/new-directive-dialog`), plus one read field on the backend (see Fix). **Estimate:** about an hour, including the field on GraphQL, REST and MCP and the tests. **A2:** a ledger with an `open Assets:Bank:N26 EUR` account on a USD ledger, a fund account, or vacation hours is ordinary. Fava's add form offers only the account's own currencies. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-06 against `https://beancount.io`, production entry chunk `main-ieMZqlva.js`, local HEAD `bae19ea75`. Isolated headless Chromium 158 at 1440×1000, English. New Entry was opened on a ledger with the `open_ledger/example` chart of accounts that the QA account owns, and every mutation was blocked. Fava 1.31 ran on `open_ledger/example`'s `main.bean`.

## Repro

`open_ledger/example` opens `Expenses:Vacation VACHR`, `Assets:US:Hoogle:Vacation VACHR`, `Assets:US:ETrade:GLD GLD` and others restricted to one non-USD currency. Its operating currency is USD.

1. New Entry → Transaction. Posting 1: pick **Expenses:Vacation**, amount `8`. Posting 2: pick **Assets:US:Hoogle:Vacation**, amount empty.
2. Both **Currency** fields still read **USD**, and no notice appears. Posting 1's currency list offers `USD, VACHR, IRAUSD, VBMPX, RGAGX, VHT, GLD, VEA, ITOT`, the same as for any account.
3. **Create Transaction Entry** sends `Expenses:Vacation 8 USD` and `Assets:US:Hoogle:Vacation -8 USD` (captured; the request was blocked).

**Ledger control (dry run, nothing written):** on the designated disposable ledger, whose accounts are opened for USD only, `bulkEntries(dryRun: true)` with `Expenses:Food:Groceries 8 EUR` and `Assets:Bank:Checking -8 EUR` returns `valid: false` with `newErrors` "Invalid currency EUR not allowed in account Expenses:Food:Groceries" and the same for `Assets:Bank:Checking`. The write itself refuses entries that add errors (w3-routine/640).

**Fava 1.31, same file:** with **Expenses:Vacation** in the account field, typing `8` in the amount offers only `8 VACHR`, and **Assets:US:ETrade:GLD** offers only `8 GLD`. **Expenses:Food:Groceries**, which has no currency restriction, offers all nine.

## Cause

- `transaction-form.tsx` starts every posting row in `primaryCurrency` (default values, `append` and `addPosting`) and never looks at the account that was picked. `balance-form.tsx` does the same.
- `ledger-comboboxes/currency-combobox.tsx:42-60` lists `getLedgerCurrencies` for every account.
- The dashboard cannot know an account's currencies. `getLedgerAccountDirectives` (`LedgerAccountItem`: `account, openedAt, closedAt, balance, entryCount, referenceCount, entryHash, closeEntryHash, meta`) does not carry the `open` directive's currency list.
- Fava reads it from `account_details[account].currencies` in `frontend/src/entry-forms/AmountInput.svelte`.

## Fix

Target behavior: when the reader picks an account the ledger opened for exactly one currency, that posting takes the currency, unless the reader already chose one for that posting. The posting's currency list shows the account's own currencies first. A currency the account does not allow is flagged under the field before sending.

- Add the `open` directive's currencies to `LedgerAccountItem` (for example `currencies: [String!]`, empty for an unrestricted account). Add them on the matching REST and MCP account reads in the same change, per the parity rule in `backend-cluster/backend-v2/AGENTS.md`.
- In New Entry (Transaction and Balance), read the field through `useAccountAvailability`, which already loads `GetLedgerAccountDirectives`, and apply the rule above.
- Keep free text: a reader can still type any currency.

## Definition of done

- On a ledger with the example chart, picking **Expenses:Vacation** and **Assets:US:Hoogle:Vacation** sets both postings to **VACHR**. Create then sends `8 VACHR` and `-8 VACHR`.
- Picking **Expenses:Food:Groceries** keeps USD. A currency the reader picked before choosing the account is kept.
- Typing USD on **Expenses:Vacation** shows a notice under the field before Create.
- The account read returns the currencies on GraphQL, REST and MCP, and the backend parity suite passes.
- A rendered transaction-form test with mocked directives covers the default, the kept choice and the notice, and fails on current code. Dashboard and backend-v2 gates pass.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, on a fresh `origin/main`, for VACHR, declared, allowed and constrained currencies, "Invalid currency", currency picker and `getLedgerAccountDirectives`.

- w5/1221 (open) is the blank balancing posting held to the ledger's currency. The two touch the same default and are worth fixing together.
- w21/946 and w21/981 (done) gave mobile's Add Budget the account's one currency. Mobile's New Transaction is single-currency.
- w3-routine/669 (done) let Open Account set the currencies.
- w5/done/363 and w5/done/488 are the CLI.

None covers the dashboard's entry form. **Unverified:** the message the dashboard shows when the real write is refused (only the dry run was read), and Add Budget's currency on such accounts.

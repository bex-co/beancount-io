# Smart Import keeps the ledger's currency when the Source Account is open for one other currency: a EUR card on a USD ledger imports as USD, and the ledger refuses the whole import only after "Import"

**Severity:** minor. Nothing is written, and the refusal names the cause, but every row fails on the first try and nothing before Import says why. **Owner:** `dashboard` (Smart Import's Configure step; receipt review has the same default). **Estimate:** 45–60 minutes with tests. **Depends on:** the `currencies` field of the account read from w0/m13 (`536d156c9`). It is on `main`, but production backend-v2 does not serve it yet, so the fix can land now and works once that deploy happens. **A2:** a newcomer with a euro card on a dollar ledger imports their first statement, and it fails although every row is valid in euros. **Found by:** `/loopx w3-routine` routine `dashboard-qa` (`/qa-find-bugs-dashboard w5 LAND=1`) on 2026-12-08. The run used a local production build of `83bb52383` on `http://localhost:5174` against `https://beancount.io` GraphQL, with QA-owned headless Chromium at 1440×1000, in English, signed in as the QA owner. Smart Import does not read the account currencies, so production's own dashboard behaves the same way.

## Repro

These directives were appended to a QA-owned disposable ledger whose `operating_currency` is `USD` (probe commit `7982c7d8`; the file was restored byte for byte in `5c88f437`):

```beancount
2026-01-01 open Assets:Qa-20261208-M13:EurCard EUR
2026-01-01 open Expenses:Qa-20261208-M13:Any
```

1. Open `/ledger/<owner>/<ledger>/import` and upload this CSV:
   ```csv
   Date,Description,Amount
   2026-12-01,qa-20261208-m13 cafe,-4.50
   2026-12-02,qa-20261208-m13 bakery,-3.20
   ```
2. Click **Continue to Configure**. Currency reads `USD`.
3. Set **Source Account** to `Assets:Qa-20261208-M13:EurCard`. **Currency still reads `USD`.** No notice appears, and the Currency list puts nothing first.
4. Set both rows' target account to `Expenses:Qa-20261208-M13:Any` and click **Import 2 Transactions**.
5. The request is `BulkEntries` with `Assets:Qa-20261208-M13:EurCard -4.50 USD` / `Expenses:Qa-20261208-M13:Any 4.50 USD`, and the same for the second row. The page then shows **Import Failed: "This would add an error to your ledger: Invalid currency USD not allowed in account Assets:Qa-20261208-M13:EurCard (main.bean:110); …"**, and nothing is written.

`bea -f <file> check` on the same postings reports `Invalid currency USD for account 'Assets:Qa-20261208-M13:EurCard'`. Changing Currency to `EUR` by hand makes the import valid.

## Control: New Entry after w0/m13

On the same build and ledger, with the account read's `currencies` supplied in a route handler as backend-v2 at `536d156c9` returns it, New Entry worked:

- picking the EUR card set its posting to `EUR`;
- `VACHR`-only accounts set both postings to `VACHR`, and the entry wrote `8 VACHR` / `-8 VACHR`, which `bea check` accepts;
- a currency the reader chose was kept, with the notice "… is open for EUR only, so the ledger will refuse USD."

## Root cause

`features/importer/components/steps/configure/transaction-config-form.tsx` already calls `useAccountAvailability(ledgerId)` (line 338). The Source Account field's `onValueChange` is `field.onChange` alone, though, and Currency stays at `buildImportConfigFormValues`' default, `draft?.defaultCurrency || primaryCurrency` (`features/importer/lib/import-config-draft.ts:66`). Submit sends `currency: data.defaultCurrency` (line 305). `useAccountAvailability().currencies(account)` (`common/hooks/use-account-availability.ts:86`) and the w0/m13 helpers in `features/journal/components/new-directive-dialog/account-currency.ts` are never consulted.

Receipt review has the same shape, traced in code only, because reaching it spends AI quota: `features/receipt/components/receipt-review-form.tsx:130` starts `currency` at `primaryCurrency`, whatever the payment account allows.

## Fix

In Smart Import's Configure step, make Source Account behave as New Entry's posting account does since w0/m13:

- Picking a Source Account the ledger opened for exactly one currency sets Currency to it, unless the reader typed or picked a currency.
- The account's currencies are listed first.
- A Currency the Source Account refuses gets a notice under the field before Import, worded like New Entry's (reuse `refusesCurrency`). Import stays available.

A target account that refuses the import currency gets the same notice on its row. Apply the payment-account rule to receipt review if it fits in the same change.

## Done when

- On the repro ledger, picking `Assets:Qa-20261208-M13:EurCard` as Source Account sets Currency to `EUR`, and the import writes `-4.50 EUR` / `4.50 EUR` on the first try.
- With Currency set to `USD` by the reader and the EUR card as source, the notice shows before Import.
- A rendered test fails on the pre-change form.

## Dedupe

On 2026-12-08, `.pm/**` (open, `done/`, `blocked/`) was searched for `defaultCurrency`, "import currency", "source account" with currency, and "account's currency". w3-routine/421 fixed the CLI's `bea import --csv`, which ignored the source account's own currency; this is the dashboard counterpart. w0/m13 covers New Entry only, and its scope names Add Budget as not covered. It does not mention Smart Import.

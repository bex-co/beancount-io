# In German, French, Spanish, Russian and the six other comma-decimal languages, New Entry books "1.234" as 1.234: the field turns red and says it could mean 1234 or 1.234, yet Create sends `1.234 USD` and the auto posting reads "-1.234" (gap in w2/120)

**Severity:** major. A reader who writes one thousand two hundred thirty-four the way their language writes it (`1.234`) gets 1.234 booked, a thousand times too little, after the form looked like it was refusing the amount. **Owner:** `dashboard` (`common/components/exact-amount-input.tsx` and the four forms that use it). No API change. **Estimate:** 45–60 minutes including tests. **A2:** ten of the dashboard's fifteen languages write decimals with a comma (bg, ca, de, es, fr, nl, pt, ru, sk, uk). w2/120 promised that an ambiguous amount is asked about, never guessed. That holds for `4,500` but not for `4.500`. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-06 against `https://beancount.io`, production entry chunk `main-ieMZqlva.js`, local HEAD `bae19ea75`. Isolated headless Chromium 158 at 1440×1000 and 390×844, language chosen with `?lang=`, browser locale en-US and de-DE. Signed in as the QA owner on a ledger it owns with the `open_ledger/example` chart of accounts. Every GraphQL mutation was blocked in the browser and read from the captured request, so nothing was written.

**Not deployment lag.** `typed-amount.ts` and `exact-amount-input.tsx` have not changed since w2/120 (`656479913`), and the served build behaves as the source reads.

## Repro

1. Open `/ledger/<owner>/<ledger>/journal?action=new-entry&directive=transaction&lang=de`.
2. Posting 1: **Konto** `Expenses:Food:Groceries`, **Betrag** `1.234`. The field turns red (`aria-invalid="true"`) and reads „1.234" kann 1234 oder 1.234 bedeuten. Geben Sie 1234 oder 1.234 ein.
3. Posting 2: **Konto** `Assets:US:BofA:Checking`, amount left empty. Its placeholder shows **-1.234** with "auto". A German reader reads that as minus one thousand two hundred thirty-four.
4. **Transaktionseintrag erstellen** is enabled. Press it. The form sends `BulkEntries` with postings `Expenses:Food:Groceries 1.234 USD` and `Assets:US:BofA:Checking -1.234 USD`.

The same happens in `fr` (« 1.234 » peut valoir 1234 ou 1.234…), `es` and `ru`, at 390×844, and from a fresh page load each time. Other cases with the same result:

- `4.500` sends `4.500`, and `1.500` with currency JPY sends `1.500 JPY`.
- On the **Saldo** (Balance) tab, `1.234` and `4.500` send `amount.number` `"1.234"` and `"4.500"`.
- **Budget hinzufügen** (Add Budget, `/budget?lang=de`) sends `1.234`. It also sends `"1,234"` as typed, because that form has no number check at all. The server then refuses the comma (`ledger-entry-service.ts:731`, "is not a decimal number"), not the field.

The hint's own advice cannot be followed: the decimal reading it suggests, `1.234`, is the text it just flagged.

**Controls (German, same session):** `1,234` is refused by New Entry ("Betrag muss eine gültige Zahl sein") and no request is sent, as w2/120 intended. These amounts are booked exactly as meant: `1.234,56` → 1234.56, `1,5` → 1.5, `-12,30` → -12.30, `1 234,56` with a space or a no-break space → 1234.56, `12.50` → 12.50. In English, `1.234` is booked as 1.234 with no hint, and `1,234` as 1234 with "Recorded as 1234". Both are right, since English writes the decimal with a dot.

## Cause

- `dashboard/src/common/lib/beancount/typed-amount.ts:94-106`: in a comma-decimal language, a lone `.` or `,` followed by three digits is `ambiguous`.
- `dashboard/src/common/components/exact-amount-input.tsx:31-36` (`formValue`) gives the form the typed text for an ambiguous amount, "so the form refuses it". That works for `4,500`, which no decimal parser accepts. `4.500` is a valid ledger decimal, though, so every consumer accepts it:
  - `transaction-form.tsx:121-125` and `balance-form.tsx:62-68` use `parseDecimalNumber`.
  - `receipt-review-form.tsx:96-101` uses `isPositiveDecimalNumber`.
  - `add-budget-dialog.tsx:70-73` checks only the length.
- The field's own `aria-invalid` is not form state. React-hook-form never sees it, so submit stays enabled.
- The auto posting's placeholder (`transaction-form.tsx:605-609`, `autoBalance.amount`) is printed in ledger notation, so `-1.234` looks like the grouped reading in every comma-decimal language.

## Fix

Target behavior: an amount the field calls ambiguous is never sent, in any of the four forms, and the reader can enter either reading without being asked again.

- Make the ambiguity part of the form's validity. One way: `formValue` hands the form a value that no consumer accepts for an ambiguous amount. Another: the field exposes a flag that each schema checks. Either way, `4.500` and `4,500` are refused alike, with the field's own message, and focus goes to the field. While the amount is unresolved, the auto posting infers nothing from it.
- Let the reader settle it. For example, the hint offers the two readings as buttons that replace the text with the chosen value and mark it settled, or it suggests a spelling for each reading that the parser reads without asking. Do not suggest the flagged text itself.
- Add Budget refuses unreadable and ambiguous amounts on the client, like the other forms.
- Optional, the fixer's call: in a currency with no minor units (JPY, KRW), mobile reads `1.500` as 1500 (w21/794).

## Definition of done

- In `de`, `fr`, `es` and `ru`, typing `1.234` or `4.500` in New Entry (Transaction and Balance) and in Add Budget refuses Create with the field's message. No `BulkEntries` request is sent and the auto posting shows nothing. Choosing either reading then books exactly 1234 or 1.234.
- `1,234` in Add Budget is refused before anything is sent.
- The controls above are unchanged in German and English.
- Rendered tests type `4.500` under `de`: one in the transaction form, one in Add Budget. Each asserts that no mutation is sent, and each fails on current code. Dashboard gates (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`) pass.

## Blast radius

Every `ExactAmountInput` user: `features/journal/components/new-directive-dialog/transaction-form.tsx`, `balance-form.tsx`, `features/receipt/components/receipt-review-form.tsx` and `features/ledger-data/budget/add-budget-dialog.tsx` (Add and Update Budget). Affected languages: bg, ca, de, es, fr, nl, pt, ru, sk and uk (`isCommaDecimalLanguage`). en, fa, ja, ko and zh never ask, so they are unaffected. Smart Import parses CSV amounts separately (w3-routine/564) and is not affected.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, on a fresh `origin/main`, for `amountAmbiguous`, ambiguous, `4.500`, `1.234`, decimal comma, `ExactAmountInput` and `typed-amount`.

- w2/120 (done) introduced the ambiguity question. Its tests cover only the comma form at the form level (`exact-amount-input-locale.test.tsx:73`).
- w4/1057 (done) fixed the example amounts in the placeholders.
- w21/463, w21/031 and w21/794 (done) are the mobile parser, which reads a bare `1.234` as the decimal by design.
- w5/done/895 and w1/434 are CLI imports.

None covers this. **Unverified:** Receipt Review (reaching it needs a paid AI receipt parse; this is code-level only), and nl, pt, ca, sk, uk and bg, which run the same code path.

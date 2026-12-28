# Recording a receipt file

A receipt photo, scan, or PDF goes through the skill's five phases; these rules are what the file adds. One receipt is one transaction plus one `document` directive.

## Read it

Use your own image or PDF reading. Send the file to no OCR service and install nothing for it. If you cannot open it, or a figure is unclear, ask the user for the text or that figure.

- **Total:** the amount charged, tip included. A receipt with a blank tip or total line does not say what was charged: ask.
- **Parts:** the items grouped by category, plus the printed tax, tip, fees, and discounts. Show the arithmetic beside the printed total (`48.00 + 4.32 tax + 9.60 tip = 61.92 ✓`). If they differ, show both figures and ask; write nothing.
- **Tax and tip accounts:** the ledger's own account for them when it has one; otherwise the category they were charged on. When the receipt spans several categories, ask how to divide them.
- **Paying account:** the user's words, or the printed payment line when it matches exactly one open account; otherwise ask.
- **Payee:** the merchant's name as printed. Add no `import-id`: when the card's export arrives, beancount-import finds this entry by amount, date, and merchant and asks (its `references/dedup.md`, Layer 2).

## Attach it

Attach the file to the paying account: a receipt has one payment but may have several expense legs, and that account's statements are filed there too. The transaction and the directive share one link, `receipt-<date>-<merchant>`, in lowercase letters, digits, and hyphens, with `-2` added when it is taken.

| The ledger | Where the receipt goes |
|---|---|
| declares `option "documents"` | a copy in `<folder>/<paying account, one folder per component>/` |
| has no such option but has `document` directives | a copy in the folder pattern they use |
| has neither | it stays where it is, with no copy, when that is under the root's directory; otherwise a copy in `documents/<paying account, one folder per component>/` |

A receipt that stays keeps its own name; a copy takes the link as its name, so it starts with `receipt-` and never with the date (beancount-init's `references/bea-cli.md`, Attach a document, says why).

## Propose it

Propose the entry, the directive, and any copy together, and say the original stays where it is. The user can accept the entry and decline the copy; then write the transaction alone.

```
Receipt: ~/Downloads/IMG_2041.jpg — TRATTORIA ROMA, 2026-10-18
48.00 + 4.32 tax + 9.60 tip = 61.92 ✓ printed total 61.92

2026-10-18 * "TRATTORIA ROMA" "Dinner" ^receipt-2026-10-18-trattoria-roma
  Liabilities:CreditCard:Amex   -61.92 USD
  Expenses:Food:Dining           61.92 USD   ; from 3 prior TRATTORIA entries
2026-10-18 document Liabilities:CreditCard:Amex "documents/Liabilities/CreditCard/Amex/receipt-2026-10-18-trattoria-roma.jpg" ^receipt-2026-10-18-trattoria-roma

Copy the photo to that path (the original stays in ~/Downloads)?
Add both entries to ./main.beancount? (yes/no)
```

If the already-recorded check finds the purchase and the user says it is the same one, write nothing: linking the receipt to an existing entry is an edit, which is left to the user.

## Write it

After the yes to that proposal, in this order: any approved copy, never over an existing file; the `transaction` recipe, then the `document` recipe dated the receipt's date, both with the shared `--link`; `documents-listed` for the paying account, where the file must show `listed` 1; the root check.

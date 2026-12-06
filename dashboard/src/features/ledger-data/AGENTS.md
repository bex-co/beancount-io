# Ledger data

Rules for the ledger-data views that their tests cannot check.

- Name each table from its visible heading: `useId` on the heading rendered beside the table (not a loading or empty copy), passed down as `aria-labelledby`. Use `aria-label` only when the identifying text lives inside the table.
- A table's name includes what tells otherwise identical tables apart (a budget history's currency, a price history's pair).
- Holdings prices a lot by the hosted holdings read's rule (backend-v2 `features/ledger/utils/holdings.ts`, `priceLookup`), ported to `holdings/holdings-valuation.ts` because packages share no code. A change to that rule changes both (w5/1231).

# Ledger data

Rules for the ledger-data views that their tests cannot check.

- Name each table from its visible heading: `useId` on the heading rendered beside the table (not a loading or empty copy), passed down as `aria-labelledby`. Use `aria-label` only when the identifying text lives inside the table.
- A table's name includes what tells otherwise identical tables apart (a budget history's currency, a price history's pair).

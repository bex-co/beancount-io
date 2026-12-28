# Business metrics contract

## Perimeter and time basis

- **Cash** is what `bea report cash-flow` treats as cash: Assets accounts named like cash (`Cash`, `Checking`, `Savings`, `Bank`) and their children, plus any account whose `open` declares `cash-flow-role: "cash"`. The script prints the accounts and whether each was declared or chosen by name; the user confirms them before the figures are relied on.
- **Every other account** is in the section its declared `cash-flow-role` names or, without one, the section of its root: income and expenses are operating, assets investing, liabilities and equity financing. Only operating is burn. The script lists the investing and financing accounts that no declared role put there, with their net amount over the months shown (`classed_by_root` in `--json`), and names the assets and liabilities among them for the user to confirm.
  - Belong in burn, so need `cash-flow-role: "operating"`: customer invoices, supplier bills, collected tax, payroll withholdings, prepaid expenses, a payment processor's balance, a card for ordinary expenses. Undeclared, the invoices collected and bills paid through them are missing from burn and runway.
  - Belong outside burn, so stay as they are: investments, equipment, loans and owner funding. Declaring `"investing"` or `"financing"` records that, and the script stops listing the account.
- **Transfers between cash accounts** are not flows: they never reach any section, so moving money to savings is neither burn nor income.
- **Time basis:** calendar months by `bea --time YYYY-MM`, at cost, in each currency separately. Months outside the ledger's dated entries — before its first entry or after its last — are not counted.

## Definitions

| Measure | Definition |
| --- | --- |
| Operating cash flow | the cash-flow report's operating total for the month (inflow positive) |
| Net burn | minus operating cash flow; positive means cash was consumed, negative means operations produced cash |
| Investing, financing | shown beside burn and never included in it. An opening-balance entry against equity appears as financing in the first month |
| Closing cash | the cash-flow report's closing balance at the month end |
| Runway | closing cash at `--through` divided by the average net burn of the last R months (default 3), in months to one decimal |

A runway is **not stated** when: the ledger has fewer than R months of history in the window (`insufficient-history`); the average net burn is zero or negative (`not-burning`); or closing cash is not positive (`no-cash`). The script says which, with the basis.

## Refusals

ARR, MRR, CAC, LTV, churn, retention and cohort measures need a dated customer or subscription dataset and acquisition spend by channel. The ledger does not hold them, so none is computed or estimated; this skill does not compute them even from a dataset the user supplies.

## What can make a figure wrong

A misclassified account (see `heuristic` and the accounts classed by their root in the perimeter), an unrecorded payment, an undated or mis-dated entry, and rounding disclosed by the cash-flow report (the script notes a residual). The skill reports these as questions; it does not adjust a number.

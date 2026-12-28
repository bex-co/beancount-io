# Business section — the figures an accountant asks for

Read this when the ledger has business accounts (`close-checklist.md`, Business accounts). It adds one section to the close report, and no entry.

Every figure is a **booked balance** at the period end. No statement checked it, so write that a figure *agrees with the balance*, and keep *tied* and *verified* for accounts a statement tied. Report each currency on its own and never add across currencies.

## Balances and movements

In each `business-balances` row, opening + debits + credits = closing, and the figures below must agree with that closing.

| Account | Debits in the period | Credits in the period |
| --- | --- | --- |
| Receivable | invoiced | received |
| Payable | paid | billed |
| Collected tax | remitted | collected |
| Payroll liability | deposited | withheld and accrued |
| Owner equity | drawn | contributed |

What the business owes closes negative: state it in words and without its sign, `owed 280.00 USD`. A liability with a positive closing was overpaid or misbooked, and a receivable with a negative one was overcollected; report either as a finding.

## Aging

Run once for the receivable accounts with `<key>` as `invoice`, and once for the payable accounts with `<key>` as `bill`. `<accounts>` is a quoted list, `'Assets:AccountsReceivable', 'Assets:Debtors'`, and `<period-end>` is the period's last day:

<!-- recipe: close-aging -->
```sql
SELECT account, str(any_meta('<key>')) AS document, coalesce(str(first(any_meta('client'))), first(payee)) AS party,
  min(date) AS issued, first(any_meta('due')) AS due, <period-end> - min(date) AS days_outstanding,
  <period-end> - first(any_meta('due')) AS days_past_due, sum(number) AS open, currency
WHERE account IN (<accounts>) AND date < <period-end+1>
GROUP BY account, document, currency HAVING sum(number) != 0 ORDER BY account, issued, document, currency
```

- A document paid after the period end was still open then, so it stays listed; you may name the later payment beside it.
- A negative `days_past_due` is not yet due. With no `due`, show the days outstanding only and never assume terms.
- Read odd rows as beancount-init's `references/bea-cli.md` (Open invoices and bills) says: a row with no document is unexplained money, and a document listed in two currencies is a mismatch, not two debts. Each is a finding; never assign unexplained money to a document.
- In each currency the open amounts, the unexplained row included, must sum to the account's closing; say that they agree with it.

## Owner contributions and draws

When an owner-equity row has debits or credits, list the entries behind them:

<!-- recipe: owner-entries -->
```sql
SELECT date, account, payee, narration, number, currency, other_accounts
WHERE account IN (<accounts>) AND date >= <start> AND date < <period-end+1>
ORDER BY date, account
```

Money the owner put in is a contribution, and money taken out is a draw. An opening balance, or an entry that only moves amounts between equity accounts, is neither: show it on its own line.

## In the report

The section follows the account lines. Leave out a role with no rows.

```
Business (booked balances at 2026-03-31; no statement checked them):
  Receivable: 1,900.00 USD in 2 open invoices (agrees with Assets:AccountsReceivable)
    INV-7 northwind — issued 2026-01-20, due 2026-02-19, 40 days past due — 1,150.00
    INV-9 contoso — issued 2026-03-22, due 2026-04-21, not yet due — 750.00
  Payable: owed 325.00 USD in 1 open bill (agrees with Liabilities:AccountsPayable)
    ink-co:88 — received 2026-03-04, due 2026-04-03, not yet due — 325.00
  Collected tax: owed 95.00 USD (opening 210.00 + collected 60.00 − remitted 175.00; Liabilities:SalesTax)
  Payroll: owed 1,020.00 USD (Liabilities:Payroll:IncomeTax 610.00, Liabilities:Payroll:Medicare 410.00)
  Owner: contributed 800.00 USD (Equity:OwnerContributions 6,000.00 → 6,800.00), drew 350.00 USD (Equity:OwnerDrawings 700.00 → 1,050.00)
```

Never compute the tax due, a late fee or a bad-debt allowance from these figures.

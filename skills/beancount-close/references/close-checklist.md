# Close checklist — procedures and reportable statuses

Every phase ends in a one-line status. A close report with a gap is a *successful close that found things*; a report that hides a gap is a failed close.

## Active-account enumeration

Active = an `Assets:` or `Liabilities:` account with (a) any posting dated in the period, or (b) a nonzero balance at period end. One query answers both, with one row per account **and commodity**:

<!-- recipe: period-end-balances -->
```sql
SELECT account, currency, sum(number) AS balance, max(date) AS last_posting
WHERE account ~ '^Assets:|^Liabilities:' AND date < <period-end+1>
GROUP BY account, currency HAVING sum(number) != 0 OR max(date) >= <start>
ORDER BY account, currency
```

The `date < <period-end+1>` bound is what makes these period-end balances: without it, entries dated after the period (a transfer on the 5th of next month) change the figures and can surface accounts that did not exist in the period. A row at zero moved in the period and ended empty (a fund sold out); it still needs checking, against 0.

Balances are in units, as a statement prints them. Never total an account at cost here: 10 VTI bought for 2,500.00 USD and the -2,500.00 USD that paid for them cancel, so a brokerage missing its deposit reads as empty, and units received at zero cost vanish. Report a negative cash row in an asset account as a finding (a deposit or transfer is probably missing).

Equity/Income/Expenses accounts are never "reconciled" — they're outputs of the P&L, not statements.

## Business accounts

One query finds the receivable, payable, collected-tax, payroll-liability and owner-equity accounts by name and gives their figures:

<!-- recipe: business-balances -->
```sql
SELECT account, currency, sum(number * int(date < <start>)) AS opening,
  sum(number * int(date >= <start> AND number > 0)) AS debits,
  sum(number * int(date >= <start> AND number < 0)) AS credits, sum(number) AS closing
WHERE account ~ '^Assets:(.+:)?(Accounts?-?)?Receivable|^Liabilities:(.+:)?((Accounts?-?)?Payable|SalesTax|VAT|GST|Payroll)|^Equity:(.+:)?(Owner|Capital|Draw)'
  AND date < <period-end+1>
GROUP BY account, currency HAVING sum(number) != 0 OR max(date) >= <start>
ORDER BY account, currency
```

The pattern covers the names in beancount-init's `references/business-books.md` and their common spellings. Also look through the accounts already enumerated for one that fills a role under another name (`Assets:Debtors`, where the `invoice:` entries post), and add it to the pattern. A card, a loan, a personal tax account or an opening-balances account fills none of them.

## Reconciliation delegation

Per account with a statement: run the **beancount-reconcile** skill's full flow (Discover → Normalize → Coverage → Match → Propose → Verify), one account and currency per pass, its confirm gate intact. For every active account, record the **evidence** — statement file or files, statement period, coverage counts (source / included / excluded), residual — and one state:

- **tied** — every commodity enumerated for the account has its own period-end assertion, backed by a statement spanning the whole close period, and `bea --file "$ledger" check` passes against the root.
- **partial** — reconcile reported suspects/mismatches and (correctly) withheld the assertion, or some of the account's commodities have an assertion and others do not. Carry the residual, and name the commodities left unchecked, in the close report.
- **partly covered** — the statement period does not span the close period, even where it ties over its own span.
- **unverified** — no statement available for any of the account's commodities. Listed, never silently passed. (Cash accounts are perpetually unverified — note "cash, no statement source" so the line doesn't read as an error.)
- **blocked** — the step could not run (reconcile not installed, the user stopped); the reason travels with the state.

An owner or due date for a step or an account is recorded only when the user supplies one; otherwise the fields do not exist in the report. The close is never called verified, complete, or clean while any active account is not tied, and the `check` line is labeled ledger validity — a green check alone is never proof of a verified close.

### Several commodities in one account

A `balance` directive checks one commodity, and reconcile sets rows in any other currency aside. So an account holding USD and EUR is not tied by its USD run: until EUR has its own assertion it is **partial**, unchecked: EUR.

Keep the work and the report per account, not per commodity:

- **Ask once per account**, for the statement or statements covering everything it holds. Never ask fund by fund.
- **Cash:** one reconcile pass per currency that has a statement.
- **Securities and other units:** compare the statement's closing holdings with the enumeration in one table (commodity, ledger units, statement units, difference). A commodity missing from a complete holdings list is 0 there. Offer the assertions for all matching rows in one proposal with one yes, then write them through reconcile's `balance` step. A row that differs gets no assertion and is reported with its difference.
- **Report one line per account.** Show the count tied and name the rest in one comma-separated list: `Assets:Brokerage — partial (USD and 27 funds tied; unchecked: BND, VTI, VXUS)`. When nothing was checked, the account's state and the count are enough: `unverified (no statement; USD and 30 funds)`. Add balances only for cash and for rows that differ.

## Assertion check

List the assertions dated ≥ period end + 1 (the day-after rule — see beancount-reconcile), per account and commodity:

<!-- recipe: period-end-assertions -->
```sql
SELECT account, currency(amount) AS currency, max(date) AS asserted
FROM #balances WHERE date >= <period-end+1>
GROUP BY account, currency ORDER BY account, currency
```

Match them to the enumeration's rows. Every commodity of the account present → **pinned**; any absent → **unpinned**, naming the absent ones. The report counts accounts. Don't write assertions here — they come from reconciliation (or the user); an assertion without a statement behind it is a guess wearing a checkmark.

## Recurring completeness

Candidate subscriptions = merchants present in each of the prior 2–3 months with steady amounts. A merchant is the payee, or the narration when the payee is empty — `bea import` maps a one-description bank CSV to the narration, so grouping by `payee` alone puts every imported row in one empty group and hides the gap:

<!-- recipe: recurring-grid -->
```sql
SELECT coalesce(payee, narration) as merchant, year(date) as year, month(date) as month, sum(weight) as total
WHERE account ~ '^Expenses:' GROUP BY merchant, year, month ORDER BY merchant, year, month
```

On a ledger that renames its expenses root (`option "name_expenses"`), select that root instead, as beancount-ask's `references/bql-recipes.md` (Renamed roots) says. Read the month-grid per merchant: present in all prior months of the window, absent in the close month, amounts steady (±20%) → **recurring gap** finding. Variable-amount recurrers (groceries, gas) are *not* gaps — mention only subscriptions-like patterns. For each gap ask: charge missing from import? cancelled? moved cards? The answer routes to `beancount-import` (missing data), to a prefilled `beancount-add` proposal the close composes in-session when the user confirms the charge happened and separately approves that exact entry (the skill's Recurring completeness step), or to nothing (genuinely cancelled — note it).

## Flag sweep

<!-- recipe: flag-sweep -->
```sql
SELECT id, date, flag, payee, narration WHERE flag = '!' AND date < <period-end+1> GROUP BY id, date, flag, payee, narration ORDER BY date
```

(Grouping by `id`, the transaction's identity, collapses the one-row-per-posting duplicates — without it a two-posting transaction counts twice — while two flagged charges at one merchant on one day, which `bea import` writes as separate `!` rows, stay two. Grouping by the visible columns alone would merge them and undercount carried flags.)

Each `!` is either resolved by the user during the close (their edit, not this skill's) or **carried** — counted in the report. A close can complete with carried flags; it cannot complete with uncounted ones.

## Report numbers

The committed reports are both at book value. The period-end balances above are units per commodity, so a lot shows there as shares and here at its cost:

<!-- recipe: close-income-statement -->
```sh
bea --file "$ledger" --json --no-input report income-statement --time "$month" -x at_cost
```

<!-- recipe: close-balance-sheet -->
```sh
bea --file "$ledger" --json --no-input report balance-sheet --time "$month" -x at_cost
```

`-x at_cost` keeps a cost-basis lot at its cost and shows a commodity with no price — an `@`-priced foreign charge, an option lot — in its own units, so neither stops the close. Without it a report values every row at market in the operating currency and, under `--json`, exits 1 with `result.missing_prices` when a price is missing: a valuation gap to disclose, never an engine failure to repair. Income and expense totals in the operating currency come from beancount-ask's `weight` recipes (sum over the income root negated, the expenses root by account and total: `^Income:` and `^Expenses:` unless the ledger renames them), which count a priced foreign charge at the amount paid. State book-value caveats exactly as beancount-ask does.

## Commit convention

- Stage only the files the close touched (ledger + any statement archive the user keeps in-repo).
- Subject: `close: <YYYY-MM> — <n> tied, <m> not tied` — greppable close history; *tied* counts only accounts tied over the whole period.
- Body: the close report verbatim, listing every account that is not tied with its state and evidence.
- Refuse to propose the commit while the root-ledger check is red; on user decline, leave the tree untouched — a declined close commit must be losslessly resumable.

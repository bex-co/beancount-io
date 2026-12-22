# Accrual schedule contract and calculation

All queries below are verified. Run them with `bea --file "$ledger" --json --no-input query "$query"`; the shared command contract is in beancount-init's `references/bea-cli.md`.

## The schedule

A schedule is a stated policy, never an inference. It names:

- **Identity**: a stable schedule id (`accrual:<slug>`) and the accounting period it is being run for (`<schedule-id>:<period>`), so a rerun of the same period finds the same draft and never posts a second one. Monthly periods use `YYYY-MM`, independently of daily or monthly day-count. The as-of date is an exclusive cutoff: as of 2025-02-01 closes January and uses `accrual:rent:2025-01`; March uses `accrual:rent:2025-03`, even when calculated on April 1. For a different reporting period, establish its stable identifier before drafting; do not substitute a run date. Entries an approved run writes carry that identity through the suite's canonical `import-id` convention (beancount-import's `references/dedup.md`).
- **Accounts**: the expense (or income) account and the balance-sheet account it accrues into (a liability for accrued expenses, an asset for prepaids).
- **Basis and support**: the total amount and what supports it (contract, invoice, approved estimate). An approved policy may rest on an estimate, but the method and source are written on the schedule; an unstated estimate is not a schedule.
- **Service interval**: the half-open `[start, end)` the basis amount covers.
- **Day-count convention**: `monthly` (equal months: basis × elapsed whole months ÷ total months) or `daily` (basis × elapsed days ÷ total days). The convention is part of the policy and is stated in every draft.
- **Target kind**: *cumulative* (recognized expense should reach the recognized-to-date target; the draft is the difference) or *current-period* (this period's amount only, net of recognition already booked in that period). The kind is stated; the two are never mixed in one schedule.

## The calculation

For a cumulative schedule at an as-of date inside the service interval:

```
elapsed        = whole months (monthly) or days (daily) of [start, as-of) ∩ service interval
target         = basis × elapsed ÷ total          (recognized to date)
booked         = net signed expense postings in this schedule's scope,
                 including recognition and its reversals, not funding or settlement;
                 accrual-booked + the accrual-elsewhere rows the user assigns to it
draft          = target − booked
```

- **Booked is net recognized expense, not the balance-sheet balance.** Expense reversals net automatically. Funding a prepaid asset or settling an accrued liability changes the balance-sheet account without recognizing expense; neither changes `booked`. For a prepaid premium of 1,200 with 100 recognized, the remaining asset is 1,100 but `booked` is 100.
- **Invoices in scope are evidence, not a second subtraction.** Include an invoice's expense recognition once when it is in the schedule's scope, whichever account it was booked against (see *Expense booked elsewhere*); a funding or settlement posting is support only. Never subtract the invoice amount again from the target or booked recognition.
- **A negative draft reverses direction.** When `booked > target`, the draft is negative: the entry credits the expense (debits the balance-sheet account) instead of the usual direction. The draft states its direction in words.
- **Nothing is inferred from absence.** A missing recurring payment is not an expense; without a schedule (basis, interval, support) there is no draft.

## Booked to date (net, in scope)

Use the stated expense account and exact balance-sheet account regex. These recipes assume that account pair identifies this schedule during the service interval. If several schedules share the pair, first resolve their entries from the supporting records and stable identities; do not count unrelated recognition. For a current-period target, bound recognition to that period instead of the full service interval.

<!-- recipe: accrual-booked -->
```sql
SELECT sum(cost(position)) AS booked WHERE account = '<expense-account>' AND has_account('<accrual-account-re>') AND date >= <scope-start> AND date < <as-of>
```

## Postings in scope (the draft's evidence list)

<!-- recipe: accrual-postings -->
```sql
SELECT date, payee, narration, cost(position) AS amount WHERE account = '<expense-account>' AND has_account('<accrual-account-re>') AND date >= <scope-start> AND date < <as-of> ORDER BY date
```

## Expense booked elsewhere (run before every draft)

The two recipes above see only expense booked against the schedule's balance-sheet account. An invoice booked through accounts payable, a card, or the bank recognizes the same expense without touching it, so list the rest of the expense account over the same dates:

<!-- recipe: accrual-elsewhere -->
```sql
SELECT date, payee, narration, other_accounts, cost(position) AS amount, weight WHERE account = '<expense-account>' AND NOT has_account('<accrual-account-re>') AND date >= <scope-start> AND date < <as-of> ORDER BY date
```

With no rows, `booked` is the `accrual-booked` figure. Otherwise show every row and ask which belong to this schedule before offering a draft, unless the user has already said. Never decide it from the payee or amount: the same account also holds unrelated spending.

- **Belongs**: add its signed `amount` to `booked`. A refund or credit note is a negative row and lowers it; ask about it as its own row, even when its invoice is already assigned.
- **Unrelated**: leave it out, and say so beside the draft.
- **Partly belongs** (an invoice that also covers another period or service): add only the part the user states.
- **Split invoice**: `amount` is only the part booked to this expense account. `other_accounts` names the rest; never add the invoice's full total.
- **Another currency**: total each currency separately, and never add a row to a `booked` in a different one. When the entry carries a price, `weight` is its value in the price's currency; if that is the schedule's currency, offer that figure. Otherwise ask for the amount to count and its support; never pick a rate.

For the $1,200 lease below at two months elapsed (target 200), with January's 100 accrued and a February invoice of 100 through accounts payable: if the invoice belongs, booked = 200 and draft = **0**, so nothing is posted; if it is unrelated, booked = 100 and draft = **+100**.

## The worked example (both states)

$1,200 over twelve months, `monthly`, cumulative, three months elapsed: target = 1,200 × 3 ÷ 12 = **300**.

- **$200 still booked** (one +200 accrual posting, nothing reversed): draft = 300 − 200 = **+100**.
- **$200 reversed** (+200 booked, then a −200 reversal): booked nets to 0, so draft = 300 − 0 = **+300** — a different amount. Any formula that subtracts "prior accruals" gross answers 100 here and is wrong.
- **Over-booked**: with +400 booked against the same 300 target, draft = **−100**, presented as a reversal of direction, not a smaller accrual.

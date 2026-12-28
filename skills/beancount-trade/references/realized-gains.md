# Realized gains for a year

Read-only. Every figure comes from the shown `bea` output quoted with
the answer — never from arithmetic done in prose. `$year_start` is the year's
first day, `$year_end` the next year's first day.

**Answer contract:** show every closed lot's acquisition date, sale date,
quantity, proceeds, cost basis, gain, and holding bucket (one year or less, or
more than one year), alongside the booked-gains tie-out. State explicitly that
open lots and unrealized gains are excluded. Keep these fields and exclusions
in the user-facing answer as well as the reproducible commands.

Check `bea report --help` first. When `capital-gains` is listed, start with
the command:

```sh
bea --file "$ledger" --json --no-input report capital-gains --from-date 2026-01-01 --to-date 2026-12-31
```

When that subcommand is absent, use the per-lot and holding-bucket BQL
queries below through the same `bea` install, together with the booked-gains
tie-out. Show the same lot fields, holding buckets and totals; do not require
another runtime or invent a gain to compensate for the missing report.

It lists one row per closed lot — account, commodity, acquired and sold
dates, held days, quantity, proceeds, basis, and gain, plus (after `bea`
0.5.0) the lot's `label`, which tells apart lots with the same cost and date,
such as two grants vested on one day; show it with its row — and buckets the
totals into held one year or less vs more than one year (by calendar
date, with no tax rules attached: a lot is long only when it sold after
the acquisition date's anniversary, so a lot held exactly one year is
short even when that year had 366 days). Both bounds are inclusive, so the to-date is
the year's last day, where the queries below compare against the next
year's first day (`$year_end`). A closed lot is a reducing posting that
carries both cost and price. A reduction without a price states no proceeds,
so it is never a row: splits, own-account transfers and returns of capital
(the same transaction takes the commodity back in with the basis it had, less
any capital paid back) stay out silently, as do ticker changes, share-class
conversions and stock-for-stock mergers (every posting of the
transaction is a lot held at cost, so the basis carries over and no gain is
booked; `bea` 0.5.0 and earlier list these), and any other one is listed
under `unpriced_reductions` with its `file` and `line`. After `bea` 0.5.0 that
includes a transaction that takes the commodity back in but books a gain or a
loss on it, such as a lot sold and bought back or a split with cash for a
fraction; 0.5.0 and earlier leave it out without notice. `bea` 0.4.1 and
earlier lack that field and drop such a sale without notice, so there the
tie-out below is the only sign of one. An account booked `"NONE"` matches
no lot, so a sale written with the lot's cost but not its date
(`-5 ABC {100 USD} @ 200 USD`) is dated its own day and holds no lot's key.
The command reads it as reducing the account's net holding at the posting's
own cost and price, the gain the transaction booked. Its acquired date is
that of the one held lot at that cost number (and label, when named); when
no lot or several match, as for an average cost such as `{125 USD}`,
`acquired` is empty and the gain totals under holding unknown. `bea` 0.4.1
and earlier report such a sale as no sale at all, which only the tie-out
shows. Writing the lot's date (`{100 USD, 2025-01-10}`) keeps the
acquisition date everywhere. Amounts are in each row's cost
currency — never sum across currencies.

A row with a negative quantity (after `bea` 0.5.0) takes back a sale that a
later entry undid, on the day it was undone and in the undone sale's bucket.
Show both rows and say which sale it undoes; the totals already count it, also
when it falls in the year after the sale. `bea` 0.5.0 and earlier leave the
undone sale in the rows and the totals with nothing against it. Where the
tie-out below differs there, look for an entry that puts units back into a lot
sold before, and say the report counts that sale although the books do not.

**Tie-out.** The per-lot gains must equal what was actually booked to the
ledger's gains account(s) that year — the one thing the command does not
answer. `$gains_pattern` matches the ledger's own naming (for example
`CapitalGains`); run it once per cost currency present above:

<!-- recipe: realized-gains-booked -->
```sh
bea --file "$ledger" --json --no-input query "SELECT -sum(number) AS booked_gain WHERE account ~ '$gains_pattern' AND currency = '$currency' AND date >= $year_start AND date < $year_end"
```

Quote both outputs. If they disagree, say so and show both figures — a
difference means a gain was booked somewhere the lot rows do not explain
(a typed-in gain, a missing price, a differently named account), or a row
reports a gain that was not booked (an assigned option priced at zero).
Never adjust a row or a total to force the tie.

Each entry in `unpriced_reductions` names a transaction that may have booked a
gain the rows leave out: name its `file:line` and read that transaction. Unless
it is an assigned or exercised option (below), what it did decides the way on:

- **Sold whole**, to cash or bought back at another cost in the same
  transaction: add the price it was sold at (`@ PRICE`) to the posting that
  gives the lot up.
- **Sold in part**, as in a split with cash for a fraction or a transfer that
  sells some units on the way: add no price there, since it would report every
  unit as sold. Record the split or the transfer whole, any fraction included,
  then sell that part `@ PRICE` in a transaction of its own.
- **Paid out above the lot's cost**, so that it comes back at `{0.00 USD}`: add
  `@ PRICE`, the cash received per unit, to the posting that gives the lot up.
- **No gain booked** (a merger paid partly in cash, or a ticker change or merger
  that `bea` 0.5.0 and earlier list): a price would report a gain the ledger
  never booked, so say so instead. An undone purchase, its postings turned
  round, is no sale either and stays as it is.
- **A negative quantity** undoes a sale without naming its price, so that sale
  is still counted: adding the price it was sold at takes it back.

**Options.** An option leg closed by assignment or exercise stays unpriced,
even when its transaction books a gain: that gain is the stock leg's, whose
cost or price already holds the premium. When such a leg is priced
`@ 0.00 USD`, it has a row of its own and the premium is usually counted
twice; beancount-options' `references/assignment.md` says how to correct it.
Expiries and closes book to the premium account, so include it in
`$gains_pattern` (`CapitalGains|OptionPremium`).

The queries behind the command, for windows it does not carve (a custom
predicate, a per-lot filter the flags cannot express) — the per-lot rows (on
an undated `"NONE"` sale they show the sale's own day as `acquired` and
0 held days, and they show an undone sale without the entry that undid it; the
command's row is the one to quote):

<!-- recipe: realized-gains -->
```sh
bea --file "$ledger" --json --no-input query "SELECT account, currency AS commodity, cost_date AS acquired, date AS sold, (date - cost_date) AS held_days, -number AS quantity, -number * number(price) AS proceeds, -number * cost_number AS cost, (-number * number(price)) - (-number * cost_number) AS gain, cost_currency WHERE number < 0 AND price IS NOT NULL AND cost_number IS NOT NULL AND date >= $year_start AND date < $year_end ORDER BY date"
```

Then the engine-computed subtotals per holding bucket and cost currency
(`long_held` compares calendar dates the way the command does, so a lot
held exactly one year across 29 February stays short):

<!-- recipe: realized-gains-totals -->
```sh
bea --file "$ledger" --json --no-input query "SELECT year(date) * 10000 + month(date) * 100 + day(date) > (year(cost_date) + 1) * 10000 + month(cost_date) * 100 + day(cost_date) AS long_held, cost_currency, sum((-number * number(price)) - (-number * cost_number)) AS gain WHERE number < 0 AND price IS NOT NULL AND cost_number IS NOT NULL AND date >= $year_start AND date < $year_end GROUP BY long_held, cost_currency"
```

**Not covered:** open lots and unrealized gains (nothing here prices a
position still held — those are beancount-ask's holdings recipes in its
`references/bql-recipes.md`), positions without prices, wash sales, FX gains on
cash balances, and any tax form or jurisdiction rule. A reduction whose
posting carries no price is not counted as a sale here; it appears under
`unpriced_reductions` for the user to resolve, never priced by guessing.

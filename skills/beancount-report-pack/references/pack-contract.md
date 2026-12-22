# Report pack contract

## Inputs

- A local ledger root and a `bea --time` period. The script reads the root file and every file it `include`s and records their SHA-256 digests; URL includes and plugin inputs are outside the digest (EVIDENCE.md says so). If any digested file changes while the pack is being built, the build stops: a pack never mixes two states of the books.
- Valuation: `bea`'s default for balance sheet, income statement, trial balance and holdings, or the single `--conversion` the user chose, applied to all four. Cash flow always runs at cost.

## Files

| File | From | Notes |
| --- | --- | --- |
| `balance-sheet.csv`, `income-statement.csv`, `trial-balance.csv`, `holdings.csv`, `cash-flow.csv` | `bea report KIND --time … --format csv` | The CSV contract is in the CLI usage guide (Reports as CSV): exact decimals, one row per currency, an empty amount for a balance that cannot be valued, a tree account's own balance. |
| `SUMMARY.md` | the reports' JSON | Status, headline figures, tie-outs, left-visible gaps |
| `EVIDENCE.md` | the run | Input digests, each output's row count, SHA-256 and command |

## Tie-outs

Each compares figures produced by different reports (or by an independent query), per currency, in Beancount signs.

| Check | Passes when |
| --- | --- |
| Balance sheet balances | assets + liabilities + total equity (equity plus current earnings and any valuation adjustment) = 0, counting what accounts outside the five roots hold (`unrooted_balance`), which no section shows. When the sheet spans commodities (`units`, the default with several operating currencies; `at_cost` or `at_value` after an exchange) it cannot cancel to zero, and passes only when it leaves exactly what the ledger's postings leave (below) |
| Profit ties across statements | income-statement net profit + balance-sheet current earnings = 0 |
| Trial balance agrees with the statements | each root total in the trial balance equals the same root in the balance sheet or income statement, and the trial balance's valuation adjustment (the line that nets holdings valued at market) and rounding residual (what Beancount's tolerance accepted) equal the balance sheet's whenever the sheet reconciles its equity. When it does not, those lines together must cancel what the ledger's postings leave; in `units`, which has no such lines, equity may differ from the sheet's only by the postings' balance at cost, which Beancount books to `Equity:Conversions:Current` at the period's end and the sheet leaves out |
| Cash rolls forward | opening cash + net change = closing cash; a gap passes only when it is the cash-flow report's disclosed `rounding_residual` |
| Closing cash is independently recomputed | a BQL sum, at cost, of the cash accounts' postings through the period end equals closing cash (a money-market fund or foreign cash held in lots counts as what it cost) |

### What the postings leave

A posting priced with `@` or `@@` balances by its price, so 1,000.00 EUR bought at 1.08 leaves `1000.00 EUR, -1080.00 USD` in correct books: Beancount's conversion balance. In `units` a lot also leaves its units and what it cost; in `at_value` a change in market value stays too. The script adds up the ledger's postings through the period's end with BQL, in the pack's valuation, and never reads this from a statement. Lots are netted before their cost is taken, and income and expenses under `at_value` are valued on their own day, as `bea` does. When `bea` opens the period with entries that net the earlier postings at cost, the sheet leaves only what the period adds, and that exact figure passes too. Any other difference fails, in any currency, with or without an exchange. Only a difference below the 24th significant digit is ignored: `bea` computes to 28.

A check is **pass**, **FAIL** (a difference is shown), or **skipped** (a balance could not be valued, or the ledger has no cash accounts); a skipped check never counts as a pass, and the status line says `RECONCILED (some checks skipped)`. One failure makes the status `NOT RECONCILED` and exit status 3.

## Left visible

Reported, never resolved: cash-flow classes chosen by account name instead of a declared `cash-flow-role`; unknown role values; balances in accounts named `…Uncategorized…`; transactions flagged `!` in the period; cost left in closing cash for a fund or currency the cash account no longer holds (its lots were sold at another cost than they were bought at, which `NONE` booking accepts); what priced exchanges, lots or market values leave in a balance sheet that spans commodities, with any accepted rounding in it; accounts outside the five roots; price sources that are stale or in error.

## Non-goals

XLSX or PDF output, statutory or audited statements, tax computation, comparatives and budgets (use the reports directly), and bank-statement tie-out (beancount-reconcile).

# Cash Flow calls a currency exchange or a foreign-currency purchase "Rounding Residual" under a Time filter: buying 1,000.00 EUR for 1,100.00 USD reads "Rounding Residual −1,100.00 USD / 1,000.00 EUR", described as cost rounding within each transaction's tolerance, while `bea report cash-flow` refuses that month (gap in w5/1258)

**Severity:** minor. Every figure that was there before is still there; what changed is the explanation. Before `eb08ce84c` the same amount was a Financing row named `Equity:Conversions:Current`. Since then it is a line named **Rounding Residual**, and the card's description says it is "the cost rounding Beancount accepts within each transaction's tolerance". That is false for 1,100 USD. A reader who travels or keeps a second-currency account sees their exchange explained as rounding, and the EUR expense they paid in USD shows as an operating outflow in EUR while the USD they actually paid shows only on that line. **Owner:** `dashboard` (`features/reports/cash-flow/lib/model.ts`). **Estimate:** 45–60 minutes including tests. **A2:** Cash Flow is one of the four statements a newcomer reads first, and a foreign-currency purchase is ordinary in a personal ledger. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-07. Local production build of `main` at `03c6b7c7a` pointed at the production API, QA-owned headless Chromium at 1440×1000, English, At Cost, signed in as the QA account on its designated disposable ledger. The fixture was removed afterwards and the ledger file restored byte for byte. Production (before `eb08ce84c`) was the control.

## Repro

Append this to a one-currency USD ledger (`option "operating_currency" "USD"`):

```beancount
2025-01-01 open Assets:Checking USD
2025-01-01 open Assets:EurBank EUR
2025-01-01 open Expenses:Travel EUR
2025-01-01 open Equity:Opening
2025-01-02 * "opening"
  Assets:Checking   5000.00 USD
  Assets:EurBank    2000.00 EUR
  Equity:Opening   -5000.00 USD
  Equity:Opening   -2000.00 EUR
2025-03-10 * "buy euros"
  Assets:EurBank    1000.00 EUR @ 1.10 USD
  Assets:Checking  -1100.00 USD
2025-06-10 * "dinner billed in euros"
  Expenses:Travel     50.00 EUR @ 1.12 USD
  Assets:Checking    -56.00 USD
```

The run's fixture (this plus the fund trades below) passes `bea check`.

1. Open `/cash-flow?time=2025-06`. Operating lists **Travel −50.00 EUR**. Net Change in Cash & Equivalents reads **−56.00 USD**. Below it, **Rounding Residual −56.00 USD / 50.00 EUR**. The card description adds "The rounding residual is the cost rounding Beancount accepts within each transaction's tolerance: it is part of the net change but of no activity."
2. Open `/cash-flow?time=2025-03`. On the run's fixture, which also bought 400.02 USD of a fund and spent 123.45 EUR that month, Net Change reads −1,500.02 USD / 876.55 EUR and **Rounding Residual −1,100.00 USD / 1,000.00 EUR**. `?time=2025-Q1` at Monthly or Quarterly and `?time=2025-04 - 2025-06&interval=yearly` show the same lines.
3. Open `?time=2025` (Monthly) or `?time=2025-03&interval=weekly`. The page says **"Cash flow cannot be reconciled"** and withholds the statement.
4. Control on production, which does not have `eb08ce84c` yet: steps 1 and 2 show the same amounts as a Financing row **Equity:Conversions Current −56.00 / 50.00 EUR** (and −1,100.00 / 1,000.00 EUR), with no rounding line.

Steps 1–3 were repeated from a fresh load.

The independent controls agree with each other and not with the page:

- BQL `SELECT month, account, sum(position), sum(weight) … GROUP BY month, account`: June is `Assets:Checking −56.00 USD` and `Expenses:Travel 50.00 EUR`, weight **56.0000 USD**. March is `Assets:Checking −1100.00 USD` and `Assets:EurBank 1000.00 EUR`, weight 1100.0000 USD.
- `bea report cash-flow -t 2025-06` (from `cli/`): **Operating Expenses:Travel −56.00 USD**, Net change in cash −56.00 USD, no rounding residual.
- `bea report cash-flow -t 2025-03` refuses: "priced currency exchanges (2025-03-10 … (buy euros)) move cash in EUR, USD by a price, not by cost, so the activity rows would not explain the cash accounts' actual change" (the w5/1068 guard).

The rounding w5/1258 targets still works on the same fixture. Fund purchases `3.430 VBMPX {139.94 USD}` for 479.99 USD and `8.196 RGAGX {87.85 USD}` for 720.02 USD in `?time=2025-02` give Investing −1,200.01 = Net Change −1,200.01 with no rounding line. A sale of the first lot at 150.00 USD in `?time=2025-04` gives Investing 479.99 + Operating 34.51 = 514.50 with no rounding line. These match `bea report cash-flow` and BQL. Monthly, Quarterly and Yearly Period data sum to the net change, and with `?account=` set to the brokerage parent the figures still foot.

## Cause

`dashboard/src/features/reports/cash-flow/lib/model.ts`:

- With a Time filter, the ledger clamp (beancount's `summarize.clamp_opt`, `backend-cluster/ledger/src/foundation/rustledger/time-clamp.ts`) books on the period's last day the whole period's conversion residue to `Equity:Conversions:Current`: every priced posting's offset, not only cost rounding. For June that is +56.00 USD / −50.00 EUR.
- `:458-472`: the per-unit conservation check sums every account change in the interval, the conversions entry included. So an interval that holds both the priced posting and the period's last day conserves exactly. An interval that holds only one of them does not, and the page refuses. That is why `?time=2025` (Monthly, conversions in December) refuses while `?time=2025-03` shows figures.
- `:513` (added by `eb08ce84c`): `if (account === input.conversionsAccount) return;` drops that account from the rows whatever it holds. `:539` and `:582` then put everything the activities leave of the cash net on the `rounding` line. Nothing bounds that line to the tolerance its label and description promise.
- The EUR expense keeps its units (`50.00 EUR`) as its row because the interval reads are At Cost, and a price annotation is not a cost. Its USD cash effect therefore surfaces only through the conversions offset.

## Fix

Give the rounding line only what it says it is. Count the conversions account's movement as rounding only while it stays within the same per-change tolerance `withinBalancingTolerance` already applies. An interval whose conversions movement exceeds it holds a priced exchange: refuse it with the existing reconciliation state, and name the priced transaction as `bea report cash-flow` does. That makes `?time=2025-06`, `?time=2025-03` and `?time=2025` agree with each other and with the CLI.

Alternatively, read a priced non-cash posting at its weight, so June reads Travel −56.00 USD as `bea` does (w1/357's CLI rule), and refuse only a cash-to-cash priced exchange (w5/1068's rule). Choose one rule and keep the page, the CSV/Markdown/print exports and `bea` on it. Do not leave a rounding line larger than the tolerance under any label.

## Definition of done

- On the fixture above, `?time=2025-06` shows no Rounding Residual line. It either refuses the period, naming the priced transaction, or shows Operating Travel −56.00 USD with net change −56.00 USD, matching `bea report cash-flow -t 2025-06`.
- `?time=2025-03`, `?time=2025-Q1` (Monthly and Quarterly) and `?time=2025` all behave the same way about the 2025-03-10 exchange: no rounding line of −1,100.00 USD / 1,000.00 EUR, and no difference that depends only on the interval chosen.
- `open_ledger/example`'s w5/1258 figures still hold: `?time=2016` Rounding Residual −0.02, 2016-12 5,043.36, `?time=2017-Q2` Investing −10,799.94.
- `lib/__tests__/rounding-residual.test.ts` gains a case where the conversions account carries a priced exchange (and one for a priced expense) beside a cost-rounding case. The new cases fail on the current code. Dashboard gates pass.

## Dedupe

Searched `.pm/**` (open, `done/`, `blocked/`) for Cash Flow together with `Conversions:Current`, conversions account, priced exchange, price conversion, currency exchange, EUR and rounding residual.

- w5/1258 (done, `eb08ce84c`) introduced the rounding line and the conversions-account skip. Its fix text assumed the conversions account holds only the tolerated residue. This note is that gap.
- w5/1068 and w5/1078 (done) are the CLI's priced-exchange refusal and its costed-price exception. w1/357 (done) is the CLI reading a priced foreign-currency purchase at weight. None touches the dashboard.
- w4/198 and w0/022 (done) are the dashboard's conservation guard and its tolerance. The guard is why the yearly view refuses.
- w5/1506 and w5/1507 (open) concern converted Balance Sheet exports, a different producer.

No open item covers this. `main` at `03c6b7c7a` has the code cited above, so this is not deployment lag.

**Unverified:** Fava (not installed on the QA host); the CSV, Markdown and print exports of the affected periods (they read the same `statement.rounding`); `?account=` filters together with a priced posting; right-to-left locales and 390px.

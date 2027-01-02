# Holdings value columns take their decimal places from the wrong source: one `price JPY 0.0066667 USD` makes every USD Book Value and Market Value read seven decimals ("210.0000000 USD", "253.2957000 USD"), and a no-cost 18-decimal holding's Book and Market Value read "1.23456789 QAETHX" beside Units "1.234567890123456788" (gap in w5/1361, `24892e4a0`)

**Severity:** minor (financial presentation: the values are right, but a whole column reads like a currency nobody uses, and a recorded quantity loses ten digits in the columns beside it). **Owner:** `dashboard` (`features/ledger-data/holdings/holdings-valuation.ts`, `features/ledger-data/holdings/utils.ts`). No API change. **Estimate:** 30–45 minutes including tests. **A2:** anyone who holds yen, won or a penny stock and records its USD price (`price JPY 0.0066667 USD` is how Beancount writes a yen rate) gets a seven-decimal Holdings page, and `bea report holdings` prints `210.00 USD` / `253.30 USD` for the same rows.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-09, 05:35–06:05 UTC, while comparing Holdings for `a4ec4850a`. Local production build of `main` at `f4890d8c3` on loopback against the production API (production's `main-ieMZqlva.js` predates `24892e4a0`). QA-owned headless Chromium, 1440×1000, English, default At Cost and Units conversions. Signed in as the QA owner on its disposable `qa-` ledger; fixture appended in ledger commit `6bda0e1`, removed in `517ea28` (same blob as the pre-run snapshot).

## Repro

Append to a USD ledger and open **Holdings**:

```beancount
2026-01-01 open Assets:Shares
2026-01-01 open Assets:Eth
2026-01-01 open Equity:Opening
2026-10-01 * "shares"
  Assets:Shares     10.5000 QASHR {20.0000 USD}
  Equity:Opening   -210.00 USD
2026-10-01 * "token"
  Assets:Eth        1.234567890123456789 QAETHX
  Equity:Opening   -1.234567890123456789 QAETHX
2026-11-01 price QASHR 24.1234 USD
2026-11-01 price QAETHX 3456.78 USD
2026-11-01 price JPY 0.0066667 USD
```

| Row | Column | Dashboard | `bea report holdings` |
| --- | --- | --- | --- |
| `Assets:Shares` | Book Value | `210.0000000 USD` | `210.00 USD` |
| `Assets:Shares` | Market Value | `253.2957000 USD` | `253.30 USD` |
| `Assets:Eth` | Units | `1.234567890123456788 QAETHX` | `1.234567890123456788 QAETHX` |
| `Assets:Eth` | Book Value / Market Value | `1.23456789 QAETHX` / `1.23456789 QAETHX` | `—` / `4,267.63 USD` |

By the same code, without the JPY line the USD columns would take four places from `24.1234` (not observed), so the column width follows whichever price directive in the ledger has the most decimals. The `Assets:Eth` Market Value differs from `bea` in kind as well (units, not USD): the dashboard values a row with no cost currency at its units by design (`holdings-valuation.ts:311-318`), which is out of scope here; only its digits are.

## Cause

- `features/ledger-data/holdings/holdings-valuation.ts:367-371` records every `price` directive's rate places (up to 12) as the quote currency's "recorded places", so `0.0066667 USD` sets USD to 7. `features/ledger-data/holdings/utils.ts:39-47` then rounds every ISO value to `max(minor digits, recorded places)`. A per-unit rate's places are not an amount's places (Fava and `bea` write amounts at the currency's display precision; w1/330 fixed the same leak in `bea query`).
- For a non-ISO value, `utils.ts:43` calls `formatDerivedDecimal` (`common/lib/format/format-derived-decimal.ts:47-59`), which rounds anything past 12 places to `quotientFractionDigits` (8) and ignores `recordedPlaces`, though `unit_places` already holds 18 for QAETHX. A no-cost holding's book and market value are its recorded units, so they are cut.

## Fix

- Take an amount column's places from amounts only: recorded posting units (`unit_places`) and cost numbers within the 12-place limit (`cost_places`), never price-directive rates. The Price column keeps the rate's own digits.
- Bound a non-ISO value at `max(quotientFractionDigits, recordedPlaces.get(currency))`, so a value equal to recorded units keeps every recorded digit.
- Tests: a ledger with `price JPY 0.0066667 USD` shows USD book and market values at two places; a no-cost 18-decimal holding's Book and Market Value equal its Units text; the w5/1361 `{{…}}` quotient case still reads bounded.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for `recordedPlaces`, `unit_places`, `price directive`, `seven decimals`, `210.0000000` and Holdings `places`. w5/1361 (done, `24892e4a0`) added the recorded-places map; its fixture used two-place prices. w1/330 (done) is the CLI's per-unit-price leak in `bea query`. w5/1432, w5/1433 and w5/1442 (open) are other Holdings defects (zero-cost lots, column width, copy glue). Not deployment lag: the code is on `main`.

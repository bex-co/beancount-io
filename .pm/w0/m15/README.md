# w0 · m15 — A multi-currency ledger's converted statements and Holdings read true

**Worker:** worker1 **Goal:** a ledger that holds more than one currency or a finely divided token reads true on the statements and Holdings: Cash Flow never explains a currency exchange as rounding, a conversion that names a unit keeps that unit's recorded digits, and one price directive no longer sets the decimal places of a whole value column. **Status:** in-progress (t001–t003, t005–t007 done)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Cash Flow names a currency exchange as an exchange under a Time filter, not as rounding (w5/1521) — **DONE** | 60m | — |
| [t002](./done/t002.md) | A conversion that names a unit keeps that unit's recorded digits on the statements (w5/1579) — **DONE** | 40m | — |
| [t003](./done/t003.md) | Holdings value columns take their decimal places from amounts, never from price rates (w5/1580) — **DONE** | 40m | t002 |
| [t004](./t004.md) | Production check after the dashboard deploy | 20m | t001, t002, t003 |
| [t005](./done/t005.md) | Adoption surface — **DONE** | 15m | t001, t002, t003 |
| [t006](./done/t006.md) | Simplify — **DONE** | 20m | t005 |
| [t007](./done/t007.md) | Test coverage — **DONE** | 30m | t005 |
| [t008](./t008.md) | Closeout | 15m | t004, t007 |

## Definition of done

- On production, on a ledger built from the source notes' fixtures, at 1440×1000 and 390×844:
  - Cash Flow at `?time=2025-06`, `?time=2025-03`, `?time=2025-Q1` (Monthly and Quarterly) and `?time=2025` shows no Rounding Residual line of −1,100.00 USD / 1,000.00 EUR for [source-w5-1521.md](./source-w5-1521.md)'s exchange. Each period either refuses, naming the priced transaction, or reads the exchange as `bea report cash-flow` does, and the page, its CSV/Markdown/print exports and `bea` follow one rule. `open_ledger/example`'s w5/1258 figures still hold (`?time=2016` Rounding Residual −0.02, 2016-12 5,043.36, `?time=2017-Q2` Investing −10,799.94).
  - Converted to [source-w5-1579.md](./source-w5-1579.md)'s 18-decimal unit, the Balance Sheet, Trial Balance and Period data show that unit's own recorded balance digit for digit, as Units and `bea report balance-sheet -x` do, while w5/1507's BTC case still reads `3.02233333 BTC`.
  - On Holdings, [source-w5-1580.md](./source-w5-1580.md)'s ledger with `price JPY 0.0066667 USD` shows USD Book and Market Values at two places, the Price column keeps the rate's own digits, and a no-cost 18-decimal holding's Book and Market Value equal its Units text.
- Model and rendered tests cover each bullet and fail on the pre-change code. The dashboard gates (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`) pass.

## Source + Goal linkage

- **Source:** `/pm-brainstorm for w0` item 2, 2026-12-09, routed to w0 by the user via `/pmx` on 2026-12-09. It promotes three notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1521.md](./source-w5-1521.md), [source-w5-1579.md](./source-w5-1579.md) and [source-w5-1580.md](./source-w5-1580.md). The brainstorm item also covered w5/1504 (a blank posting across currencies) and w5/1506 (a converted Balance Sheet export's residue); w5 resolved both on 2026-12-09 before routing, so this milestone keeps the rest.
- **Evidence:**
  - A user of the product wrote in [#176](https://github.com/bex-co/beancount-io/issues/176) (2026-09-10, 3 👍): "I hold assets in more than one currency, and I'd like to pick one … as the display currency … one number for total net worth." `conversion-currencies` shipped afterwards (w5/1227).
  - Failures on the shipped surface: w5/1521 (2026-12-07) — buying 1,000.00 EUR for 1,100.00 USD reads "Rounding Residual −1,100.00 USD / 1,000.00 EUR" on Cash Flow under a Time filter, described as cost rounding within tolerance, while `bea report cash-flow` refuses that month. w5/1579 and w5/1580 (2026-12-09, gaps after `a4ec4850a` and `24892e4a0`) — an 18-decimal token converted to itself is cut to 8 places, and one `price JPY 0.0066667 USD` makes every USD Book and Market Value on Holdings read seven decimals.
- **Goal linkage:** **A2 — Frictionless onboarding.** A newcomer with a travel account, a second-currency bank or a token sees statements that agree with what they recorded. **A1:** an agent that writes 18-decimal token amounts gets them back unchanged.
- **Expected outcome:** after the deploy, someone who keeps money in more than one currency reads Cash Flow, converted statements and Holdings without an exchange called rounding or a column of seven-decimal dollars, and the figures match `bea`. The user-side signal is weak: GA4 does not tell multi-currency ledgers apart by design (`dashboard/docs/event-taxonomy.md` §4); the closest is `report_export_completed` for these reports holding or rising.
- **Why now:** `a4ec4850a` and `24892e4a0` just changed how converted and Holdings amounts are bounded, and w5/1579 and w5/1580 are gaps in them, so the precision code is fresh. Every Cash Flow read of an exchange under a Time filter currently explains it falsely.
- **Adoption surface:** included. Cash Flow's description and refusal copy is what a reader sees, and `bea report cash-flow` must agree with the page.

## Scope and dedupe

Searched `.pm/**` (open, `done/`, `blocked/`, `## Dropped`) on 2026-12-09 for Rounding Residual, conversions account, `unit_places`, recorded places, `quotientFractionDigits` and price-directive precision. w4/m63 and w4/m64 (blocked on the deploy) cover Cash Flow's cash accounts and statement amounts, not these rules. An app-wide display currency beyond `conversion-currencies` and the Accounts page's multi-currency order (w5/1583) are out of scope.

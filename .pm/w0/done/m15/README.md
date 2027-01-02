# w0 · m15 — A multi-currency ledger's converted statements and Holdings read true

**Worker:** worker1 **Goal:** a ledger that holds more than one currency or a finely divided token reads true on the statements and Holdings: Cash Flow never explains a currency exchange as rounding, a conversion that names a unit keeps that unit's recorded digits, and one price directive no longer sets the decimal places of a whole value column. **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Cash Flow names a currency exchange as an exchange under a Time filter, not as rounding (w5/1521) — **DONE** | 60m | — |
| [t002](./done/t002.md) | A conversion that names a unit keeps that unit's recorded digits on the statements (w5/1579) — **DONE** | 40m | — |
| [t003](./done/t003.md) | Holdings value columns take their decimal places from amounts, never from price rates (w5/1580) — **DONE** | 40m | t002 |
| [t004](./done/t004.md) | Production check after the dashboard deploy — **DONE** | 20m | t001, t002, t003 |
| [t005](./done/t005.md) | Adoption surface — **DONE** | 15m | t001, t002, t003 |
| [t006](./done/t006.md) | Simplify — **DONE** | 20m | t005 |
| [t007](./done/t007.md) | Test coverage — **DONE** | 30m | t005 |
| [t008](./done/t008.md) | Closeout — **DONE** | 15m | t004, t007 |

## Unblocked

**Unblocked 2027-01-01** — the owner's dashboard deploy cleared it: `https://beancount.io` serves an entry script, `main-DWp4aRB-.js`, that carries this milestone's copy, "exchanged cash for another currency at a price". t004's production check then held at both sizes, recorded in [t004](./done/t004.md), and t008 closed the milestone. One finding went to [w0/062](../../062.md).

History of the block:

**Blocked 2026-12-09.** Every implementation and closing task that can run here is done. What is left is the production check, t004, and the Closeout, t008, which depends on it.

- **Blocker:** production does not carry the change, and production does not deploy from `main` automatically. Every bullet of the definition of done is checked on production. Production's last deploy (2026-12-09) was built at `f29e9e737` (dashboard `main-DsQ1_c9E.js`), before this milestone's commit.
- **Landed on `main`:** `130138981` (dashboard; t001–t003 and the closing tasks t005–t007).
  - Cash Flow follows `bea report cash-flow`'s rule (w1/357, w5/1068): at cost the page also reads the period's priced transactions, reads a priced non-cash posting at its weight, and refuses a priced exchange of cash, naming it. The clamp's conversions entry is no longer a row nor part of an interval's conservation, so the Rounding Residual holds only tolerated cost rounding. New refusal copy in 15 locales.
  - A conversion that names a unit without ISO minor units is bounded at no fewer places than the ledger records it with, on the account lists, Period data, Trial Balance lines, Markdown and print.
  - Holdings value columns take their places from posting units only, never from a price directive or a per-unit cost (`cost_places` dropped; see [t003](./done/t003.md)).
  - Model and rendered tests cover each bullet and fail on the pre-change code. Checked locally without production: the ledger service run on [source-w5-1521.md](./source-w5-1521.md)'s ledger, its interval and journal payloads through the new model, agree with `bea report cash-flow` on the same file for `2025-06`, `2025-03`, `2025-Q1`, `2025` and no filter; production payloads for `open_ledger/example` keep w5/1258's figures (`?time=2016` Rounding −0.02 and 2016-12 5,043.36, `?time=2017-Q2` Investing −10,799.94). The page itself was not driven in a browser against these ledgers.
- **Unblock:** the owner deploys the dashboard from `main` at or after `130138981`. **Who can clear it:** the owner, who runs production deploys.
- **Next step once deployed:** run t004 as written. Check that the served dashboard carries "exchanged cash for another currency at a price", then run each definition-of-done bullet at 1440×1000 and 390×844 on a QA-owned disposable ledger with the source notes' fixtures appended and restored byte for byte, and on `open_ledger/example`. Compare Cash Flow with `bea report cash-flow` on the same file. Record the evidence in t004, then run t008.
- **Update 2026-12-11** (`/loopx w3-routine`, from routine `dashboard-qa`). The Unblock condition appears to hold: production serves `main-CEEfJPN5.js` (last-modified 2026-12-11 03:11 UTC), which contains both the priced read (`any(price:".")` with `limit:1e3`) and the copy "exchanged cash for another currency at a price". The w0 worker confirms this, runs `/pm unblock w0/m15`, and then runs t004 and t008 as written. Nothing else changed.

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

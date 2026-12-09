# On a 320–360px phone, two statement controls are still cut at their card's edge: in German, Russian, Ukrainian, Dutch and Slovak the Balance Sheet, Income Statement and Cash Flow conversion select loses its end and its arrow ("Zu Anschaffungskoste"), and in English the Overview's "Open the balance sheet for this period" loses its first letter (gap in w3-routine/147)

**Severity:** minor (layout). Both controls still work, but the conversion select reads as a cut word with no sign that it opens a menu, and the Overview link starts mid-word. **Owner:** `dashboard` (`features/reports/{balance-sheet,income-statement,cash-flow,trial-balance}/*-content.tsx`, `features/reports/overview/components/account-balances-card.tsx`; no API change, no new copy). **Estimate:** 20–30 minutes including a browser width check. **A2:** a German or Russian reader on a small phone who wants the Balance Sheet at market value can't see that the cut box is the conversion choice.

**Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-09. Production `https://beancount.io` (`main-DsQ1_c9E.js`) and a local production build of HEAD `99864b00a` served against the production API measure the same. QA-owned headless Chromium (Chrome/153), signed in, read-only on the public `open_ledger/example` ledger, charts shown, default conversion (At Cost), all 15 languages at 320 and 360px.

## 1. The statements' conversion select (gap in w3-routine/147)

1. At 320×800 open `/ledger/open_ledger/example/balance-sheet?lang=de`.
2. The chart card spans x 16–304. Its toolbar puts **Monatlich** and **Zu Anschaffungskosten** on one line, and the conversion select spans x 154–354, so its last 50px are cut: it reads "Zu Anschaffungskoste" with no arrow. Income Statement and Cash Flow measure the same.
3. Other languages and widths, select right edge against the card's: German 360px 354 vs 344; Russian 320px 348 vs 304 and 360px 348 vs 344; Ukrainian 320px 314 vs 304; Dutch 320px 314 vs 304; Slovak 320px 329 vs 304. English at 320px fits with At Cost, but **Converted to USD** on the Income Statement ends at 308 vs 304.
4. Control: the Balance Sheet in the other ten languages, and Trial Balance in German at 320px, fit; and nothing scrolls sideways (the card clips, so the page's scroll width stays at the viewport's).

**Cause:** the interval and conversion selects sit in `flex items-center gap-2 shrink-0 flex-wrap` (`balance-sheet-content.tsx:275`, `income-statement-content.tsx:308`, `cash-flow-content.tsx:350`, `trial-balance-content.tsx:282`). w3-routine/147 let the outer toolbar row wrap, which moves this group to its own line. But `shrink-0` keeps the group as wide as both selects side by side, so its own `flex-wrap` never wraps, and a pair wider than the line overflows the `overflow-clip` card (`balance-sheet-content.tsx:252` and its siblings).

**Fix:** let the group shrink to the line (drop `shrink-0`, add `min-w-0 max-w-full`) so the conversion select wraps under the interval select when the two don't fit together. Keep the desktop arrangement, where they sit side by side at the right.

## 2. The Overview's balance sheet link

1. At 320×800 open `/ledger/open_ledger/example?lang=en` and scroll to the end of the Financial position card.
2. The footer link **Open the balance sheet for this period** spans x −1 to 292 inside a card at x 16–304, so its first 17px are cut and it reads "pen the balance sheet for this period ›". Dutch ("De balans voor deze periode openen") loses 3px. At 360px both fit.

**Cause:** `account-balances-card.tsx:390-401` puts the link in a `flex justify-end` footer as a `Button` (`whitespace-nowrap`). At 320px the 293px link is wider than the card's 264px content box, so it overflows the start edge, which the card (`overflow-hidden`) clips.

**Fix:** let the link wrap inside the footer (for example `h-auto whitespace-normal text-end` with the chevron kept beside the last word), or let it shrink with `min-w-0`. The unfiltered label, "View all accounts", must keep fitting.

## Acceptance

- At 320 and 360px, in every language, the Balance Sheet, Income Statement, Cash Flow and Trial Balance interval and conversion selects lie wholly inside the chart card, with their arrows visible, for At Cost, At Market Value, Units and Converted to USD.
- At 320px, in English and Dutch, the Overview's Financial position footer link lies wholly inside its card, under a Time filter and without one.
- At 1440px both toolbars and the footer look as they do today.
- `yarn format:check`, `yarn lint`, `yarn test` and `yarn build` pass in `dashboard/`.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for conversion select, `ConversionSelect`, toolbar, "Zu Anschaffungskosten", clip, phone and 320/360, and for "Open the balance sheet for this period".
- w3-routine/done/147 fixed the outer toolbar row (`86ca4531`). Its acceptance asked for a longer translated label as a regression control, and the inner group still overflows.
- w5/done/1196 fixed the account page's toolbar. Its control said the four statements wrap, but it measured the page's scroll width, which a clipping card never changes.
- w5/done/1147, w5/done/1256 and w3-routine/done/568 cover where the Overview link goes, and w5/1571 how it prints. None covers its width.

**Unverified:** right-to-left languages with a longer conversion choice, and widths below 320px.

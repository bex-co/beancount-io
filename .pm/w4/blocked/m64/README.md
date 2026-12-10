# w4 · m64 — Statements show the whole amount, and their charts show where the money is

**Worker:** worker1 **Goal:** a newcomer on a 1280px laptop, or a visitor opening a public company ledger, reads the statement's real amounts, and the hierarchy chart above each table draws its section instead of a blank that says "0 MUSD (0.0%)". **Status:** blocked (t001–t003, t005–t007 done; t004 and t008 wait on the production deploy)

**Severity:** major (a balance reads as a number a thousand times smaller; a chart states a false zero). **Estimate:** ~3¼h of implementation, ~1½h of closing tasks. Dashboard only, client only; no API change.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Statement tables keep every amount column inside the card at 1280 and 1024px (w5/1405) — **DONE** | 60m | — |
| [t002](./done/t002.md) | A statement's hierarchy chart draws its section whatever its sign, with a tile for a parent's own money (w5/1283, w5/1284) — **DONE** | 75m | — |
| [t003](./done/t003.md) | Chart tooltips keep the commodity's precision, and a section without the main currency draws in its own unit (w5/1285, w5/1286) — **DONE** | 60m | t002 |
| [t004](./t004.md) | Rendered check on production after the deploy — **blocked** | 20m | t001, t002, t003 |
| [t005](./done/t005.md) | Adoption surface — **DONE** | 15m | t001, t003 |
| [t006](./done/t006.md) | Simplify — **DONE** | 20m | t005 |
| [t007](./done/t007.md) | Test coverage — **DONE** | 40m | t005 |
| [t008](./t008.md) | Closeout — **blocked** | 15m | t004, t007 |

## Definition of done

- On Balance Sheet, Income Statement, Cash Flow and Trial Balance, every amount column and its heading stay inside the card at 1280px and 1024px, and labels that share a prefix stay distinguishable.
- A hierarchy chart draws a section that nets to either sign, never claims a share above 100%, and gives a parent's own money its own tile.
- Tooltips keep the commodity's precision, and a section with money but none in the main currency draws in a unit it holds and names it.
- Tests fail on the pre-fix code, dashboard gates pass, and the repros show the fixed behaviour on production.

## Blocked

**Blocked 2026-12-07.** Every implementation and closing task that can run here is done. What is left is the production check, t004, and the Closeout, t008, which depends on it.

- **Blocker:** production does not carry the change. Production does not deploy from `main` automatically. On 2026-12-07 at 07:53 UTC `https://beancount.io` still served the entry chunk `main-ieMZqlva.js`, the same one it served before `1581fd180` landed; there adyen's Assets List still measures 608px in its 474px card at 1280×800, and american-airlines' Trial Balance Equity chart still holds no coloured pixel and reads `0 MUSD (0.0%)` at every point.
- **Landed on `main`:** the dashboard in `1581fd180` (t001–t003), with the closing tasks t005–t007 recorded in the same commit.
- **Unblock:** the owner deploys the dashboard from `main` at or after `1581fd180`. **Who can clear it:** the owner, who runs production deploys.
- **Next step once deployed:** run t004 as written:
  - Check that the served entry chunk is no longer `main-ieMZqlva.js` and that the treemap code carries the new note string ("Amounts are shown in {unit}.").
  - At 1280×800 and 1024×768 measure adyen's Balance Sheet tables (`scrollWidth <= clientWidth`, `14,724,103,000.00` and EUR whole), and at 1024×768 `open_ledger/example`'s Income Statement and Cash Flow (Other whole).
  - Hover american-airlines' Trial Balance Equity chart (59.2% / 35.2% / 5.6%), AppFolio's Equity (63.4% / 36.6%, `324.118 MUSD`), and `open_ledger/example`'s 2016 income filtered to `Income:US:Federal` (`18,000 IRAUSD`, "Amounts are shown in IRAUSD."). Rerun w5/1284 and w5/1285 on the disposable QA ledger, then remove the directives they added.
  - Then run t008.


### Production recheck on 2026-12-09

The deployment condition was met. The dashboard serves `main-Bjor81eP.js` and the chart displays the milestone's alternate-unit notice. Adyen's Balance Sheet shows `14,724,103,000.00` with the EUR and Other columns inside their cards at 1280px and 1024px. The example Income Statement's columns also fit at 1024px. The American Airlines and AppFolio Equity charts drew their expected shares, AppFolio retained `324.118 MUSD`, and the IRAUSD-only income chart displayed `18,000 IRAUSD`. On the disposable QA ledger, the chart rendered the 50%, 45% and 5% expense tiles and both fine BTC quantities at 1440px and 390px. The QA ledger was restored byte for byte.

**Current blocker:** the example Cash Flow operating account table is 474px wide inside a 450px card at 1024px, leaving the trailing Other column outside the card. Chromium reproduced it on production and a current local production build. The table protects its deepest account row with a minimum width of 194px for the indent, expander and readable label. The USD and Other columns need the remaining 279px. Removing the account minimum in a browser probe restored the 450px table, which demonstrates the constraint but skips its deep-label protection.

**Unblock:** a dashboard change makes the Cash Flow operating table fit at 1024px while retaining a usable deep account label and the full monetary amounts. Deploy that change and rerun t004. The dashboard maintainer owns the layout change and the owner deploys it.

## Source + Goal linkage

- **Source:** `/pm-brainstorm more for w4` candidate 3, 2026-12-06, verified against `main` at `0adde2024` and routed to w4 by the user via `/pmx`. It promotes five w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1405.md](./source-w5-1405.md), [source-w5-1283.md](./source-w5-1283.md), [source-w5-1284.md](./source-w5-1284.md), [source-w5-1285.md](./source-w5-1285.md) and [source-w5-1286.md](./source-w5-1286.md).
- **Evidence:** failures on the shipped production surface, on public ledgers, signed out. w5/1405 (major, 2026-12-04) and w5/1283 (major, 2026-11-30) were both reproduced again on production on 2026-12-06: adyen's amount cells end 77px past the card at 1280px, and american-airlines' Equity chart holds no coloured pixel against an 89% coloured Assets chart on the same page. w5/1284, w5/1285 and w5/1286 (minor, 2026-11-30) are the same chart's other wrong answers. All causes re-verified in source on 2026-12-06.
- **Goal linkage:** **A2 — Frictionless onboarding** (the Balance Sheet is the first statement a newcomer opens, and 1280px is an ordinary laptop window) and **A3 — Community & distribution** (public company ledgers are how visitors meet the product). The feeling is trust in the first statement they open.
- **Expected outcome:** after the deploy, adyen's Balance Sheet reads its whole amounts at 1280px and 1024px and american-airlines' Equity chart draws; signed-out visitors can read every public statement as published.
- **Why now:** one long account name anywhere in a card cuts every amount in it, at an ordinary window width, on the pages newcomers and visitors open first. Adoption surface is included because the change is on pages a user reads and may add a unit label in 15 languages.

## Scope and dedupe

[w5/1421](../../../w5/done/1421.md) (trailing zeros in Overview and the statement tables), [w5/1240](../../../w5/done/1240.md) (duplicate landmarks) and [w5/1317](../../../w5/done/1317.md) (collapsed branches reopening) stay in w5.

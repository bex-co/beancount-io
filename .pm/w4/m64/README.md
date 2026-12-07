# w4 · m64 — Statements show the whole amount, and their charts show where the money is

**Worker:** worker1 **Goal:** a newcomer on a 1280px laptop, or a visitor opening a public company ledger, reads the statement's real amounts, and the hierarchy chart above each table draws its section instead of a blank that says "0 MUSD (0.0%)". **Status:** todo (t001–t003, t005–t007 done)

**Severity:** major (a balance reads as a number a thousand times smaller; a chart states a false zero). **Estimate:** ~3¼h of implementation, ~1½h of closing tasks. Dashboard only, client only; no API change.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Statement tables keep every amount column inside the card at 1280 and 1024px (w5/1405) — **DONE** | 60m | — |
| [t002](./done/t002.md) | A statement's hierarchy chart draws its section whatever its sign, with a tile for a parent's own money (w5/1283, w5/1284) — **DONE** | 75m | — |
| [t003](./done/t003.md) | Chart tooltips keep the commodity's precision, and a section without the main currency draws in its own unit (w5/1285, w5/1286) — **DONE** | 60m | t002 |
| [t004](./t004.md) | Rendered check on production after the deploy | 20m | t001, t002, t003 |
| [t005](./done/t005.md) | Adoption surface — **DONE** | 15m | t001, t003 |
| [t006](./done/t006.md) | Simplify — **DONE** | 20m | t005 |
| [t007](./done/t007.md) | Test coverage — **DONE** | 40m | t005 |
| [t008](./t008.md) | Closeout | 15m | t004, t007 |

## Definition of done

- On Balance Sheet, Income Statement, Cash Flow and Trial Balance, every amount column and its heading stay inside the card at 1280px and 1024px, and labels that share a prefix stay distinguishable.
- A hierarchy chart draws a section that nets to either sign, never claims a share above 100%, and gives a parent's own money its own tile.
- Tooltips keep the commodity's precision, and a section with money but none in the main currency draws in a unit it holds and names it.
- Tests fail on the pre-fix code, dashboard gates pass, and the repros show the fixed behaviour on production.

## Source + Goal linkage

- **Source:** `/pm-brainstorm more for w4` candidate 3, 2026-12-06, verified against `main` at `0adde2024` and routed to w4 by the user via `/pmx`. It promotes five w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1405.md](./source-w5-1405.md), [source-w5-1283.md](./source-w5-1283.md), [source-w5-1284.md](./source-w5-1284.md), [source-w5-1285.md](./source-w5-1285.md) and [source-w5-1286.md](./source-w5-1286.md).
- **Evidence:** failures on the shipped production surface, on public ledgers, signed out. w5/1405 (major, 2026-12-04) and w5/1283 (major, 2026-11-30) were both reproduced again on production on 2026-12-06: adyen's amount cells end 77px past the card at 1280px, and american-airlines' Equity chart holds no coloured pixel against an 89% coloured Assets chart on the same page. w5/1284, w5/1285 and w5/1286 (minor, 2026-11-30) are the same chart's other wrong answers. All causes re-verified in source on 2026-12-06.
- **Goal linkage:** **A2 — Frictionless onboarding** (the Balance Sheet is the first statement a newcomer opens, and 1280px is an ordinary laptop window) and **A3 — Community & distribution** (public company ledgers are how visitors meet the product). The feeling is trust in the first statement they open.
- **Expected outcome:** after the deploy, adyen's Balance Sheet reads its whole amounts at 1280px and 1024px and american-airlines' Equity chart draws; signed-out visitors can read every public statement as published.
- **Why now:** one long account name anywhere in a card cuts every amount in it, at an ordinary window width, on the pages newcomers and visitors open first. Adoption surface is included because the change is on pages a user reads and may add a unit label in 15 languages.

## Scope and dedupe

[w5/1421](../../w5/1421.md) (trailing zeros in Overview and the statement tables), [w5/1240](../../w5/1240.md) (duplicate landmarks) and [w5/1317](../../w5/1317.md) (collapsed branches reopening) stay in w5.

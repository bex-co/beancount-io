# w4 · m69 — Keep ledger controls usable on phones

**Worker:** worker1 **Goal:** A phone reader can page through the Journal or an account register and select the statement valuation without rotating the phone. **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Fit Journal and account-register pagination on narrow screens (w5/1610) — **DONE** | 40m | — |
| [t002](./done/t002.md) | Fit valuation controls and the Overview link in narrow report cards (w5/1611) — **DONE** | 30m | — |
| [t003](./done/t003.md) | Adoption surface — **DONE** | 15m | t001, t002 |
| [t004](./done/t004.md) | Simplify — **DONE** | 15m | t003 |
| [t005](./done/t005.md) | Test coverage — **DONE** | 25m | t003 |
| [t006](./done/t006.md) | Closeout — **DONE** | 10m | t004, t005 |

## Definition of done

- The Journal and account register keep visible, tappable Previous/Next, the current page and a way to reach the first and last pages at 320–430px.
- At 320px and 360px the four statement toolbars fit the selected conversion and its arrow. The Overview link fits at 320px. Test long translations and desktop controls.
- Rendered regressions and dashboard gates pass. Check the reported fixtures against a production build.

## Source + Goal linkage

- **Source:** Render-parity brainstorm for W4 and user routing via /pmx, 2026-12-09. Promoted [w5/1610](./source-w5-1610.md), [w5/1611](./source-w5-1611.md).
- **Evidence:** Dashboard QA reproduced both failures on hosted production on 2026-12-09. At 390px the 19-page Journal loses Next in the middle, and at 320–360px translated conversion selects clip in five languages. The scroll cue from the brainstorm already shipped in [w5/1540](../../../w5/done/1540.md).
- **Goal linkage:** **A2.** People trying their first ledger on a phone can reach older rows and choose how balances are valued.
- **Expected outcome:** A phone reader can page through the Journal or an account register and select the statement valuation without rotating the phone.
- **Why now:** The current production layout hides controls in regular use. Repair their shared layouts so web readers can perform the same tasks at phone and desktop widths. Adoption surface applies because readers see the shipped changes directly.

## Verification

The shared pager wraps the existing buttons within the card. The statement charts limit their control group to the card width and let the selects wrap, and the Overview footer link can wrap with its arrow intact. There is no route or page-number logic change. The desktop toolbar and pager remain on one row at 1440px.

Chromium passed 250 cases on a local production build backed by public demo reads. The Journal and account register controls fit at 320, 360, 390 and 430px on the first, middle and last pages. At 390px, actual taps changed pages and tabbing stayed inside the card. Four report toolbars fit across all 15 locales at 320px, with four valuation modes checked in German, Russian, Ukrainian, Dutch and Slovak at 320px and 360px. A 320px German touch test switched to market value, and the Overview link fits in English and Dutch with and without a time filter. The hosted baseline clipped the German select, the Journal page buttons and the English overview link.

Two focused regressions failed on the previous CSS. The implementation passes those regressions, format, lint, build, the locale budget, repository rules and agent guidance. The full test run passed 11,938 tests with one OAuth consent catalog assertion failing under concurrent runs. All 17 tests in that untouched consent file passed immediately in isolation, including the failing assertion. Dashboard, root and skills entry points were reviewed against the tested routes.

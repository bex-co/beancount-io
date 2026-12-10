# w4 · m69 — Keep ledger controls usable on phones

**Worker:** worker1 **Goal:** A phone reader can page through the Journal or an account register and select the statement valuation without rotating the phone. **Status:** todo

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./t001.md) | Fit Journal and account-register pagination on narrow screens (w5/1610) | 40m | — |
| [t002](./t002.md) | Fit valuation controls and the Overview link in narrow report cards (w5/1611) | 30m | — |
| [t003](./t003.md) | Adoption surface | 15m | t001, t002 |
| [t004](./t004.md) | Simplify | 15m | t003 |
| [t005](./t005.md) | Test coverage | 25m | t003 |
| [t006](./t006.md) | Closeout | 10m | t004, t005 |

## Definition of done

- The Journal and account register keep visible, tappable Previous/Next, the current page and a way to reach the first and last pages at 320–430px.
- At 320px and 360px the four statement toolbars fit the selected conversion and its arrow. The Overview link fits at 320px. Test long translations and desktop controls.
- Rendered regressions and dashboard gates pass. Check the reported fixtures against a production build.

## Source + Goal linkage

- **Source:** Render-parity brainstorm for W4 and user routing via /pmx, 2026-12-09. Promoted [w5/1610](./source-w5-1610.md), [w5/1611](./source-w5-1611.md).
- **Evidence:** Dashboard QA reproduced both failures on hosted production on 2026-12-09. At 390px the 19-page Journal loses Next in the middle, and at 320–360px translated conversion selects clip in five languages. The scroll cue from the brainstorm already shipped in [w5/1540](../../w5/done/1540.md).
- **Goal linkage:** **A2.** People trying their first ledger on a phone can reach older rows and choose how balances are valued.
- **Expected outcome:** A phone reader can page through the Journal or an account register and select the statement valuation without rotating the phone.
- **Why now:** The current production layout hides controls in regular use. Repair their shared layouts so web readers can perform the same tasks at phone and desktop widths. Adoption surface applies because readers see the shipped changes directly.

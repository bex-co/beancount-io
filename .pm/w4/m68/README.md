# w4 · m68 — Keep accounting context in exported reports

**Worker:** worker1 **Goal:** A ledger owner can send a statement that explains which accounts are excluded or share a printed register with its full entry text. **Status:** todo

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./t001.md) | Name excluded accounts in Markdown and printable statements (w5/1605) | 50m | — |
| [t002](./t002.md) | Print complete Journal and account-register row text in landscape (w5/1573) | 40m | — |
| [t003](./t003.md) | Verify exported statements and register PDFs after deploy | 20m | t001, t002 |
| [t004](./t004.md) | Adoption surface | 15m | t001, t002 |
| [t005](./t005.md) | Simplify | 15m | t004 |
| [t006](./t006.md) | Test coverage | 25m | t004 |
| [t007](./t007.md) | Closeout | 10m | t005, t006, t003 |

## Definition of done

- Balance Sheet and Income Statement Markdown and printable statements name the accounts outside the ledger roots in the export locale. With no exclusions they omit the notice.
- Letter and A4 landscape Journal and account-register PDFs keep complete text for the reported account, payee and narration cases. Check on-screen and portrait layouts as controls.
- Rendered regressions and dashboard gates pass. Verify the statement notices with the deployed gateway once it serves the fields.

## Source + Goal linkage

- **Source:** Render-parity brainstorm for W4 and user routing via /pmx, 2026-12-09. Promoted [w5/1605](./source-w5-1605.md), [w5/1573](./source-w5-1573.md).
- **Evidence:** A [user requested downloadable statements](https://github.com/bex-co/beancount-io/issues/173) on 2026-08-13. Dashboard QA on 2026-12-08/09 found missing exclusions in Markdown and print and cut-off text in landscape Journal PDFs. The statement QA used a simulated gateway field on production data.
- **Goal linkage:** **A2/A3.** New ledger owners and their recipients can interpret downloaded statements and registers without opening the dashboard.
- **Expected outcome:** A ledger owner can send a statement that explains which accounts are excluded or share a printed register with its full entry text.
- **Why now:** The dashboard now explains excluded accounts on-screen and the exports need that same accounting context. The print layout independently omits transaction details that a recipient needs to match rows. Adoption surface applies because readers see the shipped changes directly.

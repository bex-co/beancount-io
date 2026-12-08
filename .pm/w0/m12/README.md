# w0 · m12 — Reconcile against a statement: a refused balance says why, and every ledger error shows its fix

**Worker:** worker1 **Goal:** someone reconciling an account against a bank statement learns, in the Balance form, that a balance is checked at the start of its date and how to date a statement's closing balance. Wherever the dashboard shows a ledger error, it also shows the fix hint the ledger sent with it. **Status:** in progress (t001, t002, t004–t006 done; t003 waits on the dashboard deploy)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | The Balance form says a balance is checked at the start of its date, and offers the next day after a refusal (w5/1415) — **DONE** | 45m | — |
| [t002](./done/t002.md) | Errors, the editor and the save warning show the ledger's fix hint (w5/1380) — **DONE** | 45m | — |
| [t003](./t003.md) | Production check after the dashboard deploy | 20m | t001, t002 |
| [t004](./done/t004.md) | Adoption surface — **DONE** | 15m | t001, t002 |
| [t005](./done/t005.md) | Simplify — **DONE** | 20m | t004 |
| [t006](./done/t006.md) | Test coverage — **DONE** | 30m | t004 |
| [t007](./t007.md) | Closeout | 15m | t003, t006 |

## Definition of done

- On production, the Balance tab shows a description under its fields saying that a balance is checked at the start of its date, before that day's transactions, and that a statement's closing balance takes the day after the statement ends. The description is part of the Date and Amount inputs' accessible description. It shows at 1440×1000 and 390×844, in all 15 locales.
- Repeating [source-w5-1415.md](./source-w5-1415.md)'s step 3, the refusal still appears, the description stays beside it, and one action sets the Date field to the next day without submitting. Create then saves `2026-08-21 balance Assets:Bank:Checking 6702.01 USD`.
- Repeating [source-w5-1380.md](./source-w5-1380.md)'s repro, the save warning, both Errors rows and the line-95 editor hover each show their hint (`Did you mean "beancount.plugins.auto_accounts"?` and the `unrealized` hint). An error without a hint looks as before.
- Rendered tests fail on the pre-change code; dashboard gates (`yarn format:check`, `yarn lint`, `yarn test`, `yarn build`) pass and `yarn i18n:check` is clean.

## Source + Goal linkage

- **Source:** `/pm-brainstorm for w0` item 2, 2026-12-07, routed to w0 by the user via `/pmx` on 2026-12-08. It promotes two w5 notes filed by the `dashboard-qa` routine; their full reports are kept here: [source-w5-1415.md](./source-w5-1415.md) and [source-w5-1380.md](./source-w5-1380.md).
- **Evidence:**
  - Failures on the shipped production surface: w5/1415 (2026-12-05), where a statement's closing balance under the statement's own date is refused with "expected 6702.01 USD, got 6764.11 USD" and no word on why; and w5/1380 (2026-12-04), where the dashboard drops the ledger's `hint` that REST, MCP and the mobile app already show. Both re-verified at `45245329c`: `balance-form.tsx` has no description, and `GetLedgerErrors` (`dashboard/src/graphql/query/report.graphql`) still selects `message`, `lineno` and `filename` only.
  - The same confusion upstream: beancount/beancount#118, opened in 2016 by Beancount's author from a mailing-list thread, asks for a balance checked at the end of its day. Its comments of 2021 and 2022 want "the date on the balance assertion [to agree] with the date on the statement". The issue is old (last activity 2022) but describes the same task: reconciling against a bank statement.
  - `bea add balance` and the hosted MCP prompts already explain the start-of-day rule (w5/396, w31-routine/122). The dashboard is the one surface that doesn't.
- **Goal linkage:** **A2 — Frictionless onboarding.** A balance assertion is how a newcomer checks the ledger against a statement. The moment is month close, or a failed check; the feeling moves from "did I break my ledger?" to "I know what to change".
- **Expected outcome:** after the deploy, a reader whose statement balance is refused dates it correctly in one step, and a reader with a typo in a plugin name is told the right name on the web, as on the phone. In analytics, `directive_added` with `directive_type=balance` should rise against the two weeks before the deploy.
- **Why now:** year-end statements arrive in the next weeks, when the most balances are written. Both changes are dashboard-only, with no API change, since GraphQL already serves `hint`.
- **Adoption surface:** included. The description and the hint are copy a reader acts on, in 15 languages.

## Scope and dedupe

The brainstorm item also listed w5/1291 and w5/1341. w5/1291 was resolved on 2026-12-07 (`useWriteOutcome` no longer blames a save for an existing error's moved figure). w5/1341 is fixed in `29093e475` and waits in `w5/blocked/` on the dashboard deploy. Neither is part of this milestone.

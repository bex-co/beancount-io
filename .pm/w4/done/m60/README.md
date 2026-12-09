# w4 · m60 — New Entry books exactly the amount you meant

**Worker:** worker1 **Goal:** a reader who types `1.234` in a comma-decimal language, or leaves one split row without an account, is stopped before a wrong amount is written, instead of seeing "Entry created successfully" over a figure no ledger check will ever flag. **Status:** done

**Severity:** major (a wrong amount is written to the ledger with no error). **Estimate:** ~1¾h of implementation, ~1½h of closing tasks. Dashboard only; no API change.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | An ambiguous typed amount blocks Create in every amount form (w5/1473) — **DONE** | 60m | — |
| [t002](./done/t002.md) | An amount on a row with no account refuses Create and names the row (w5/1300) — **DONE** | 45m | — |
| [t003](./done/t003.md) | Adoption surface — **DONE** | 15m | t001, t002 |
| [t004](./done/t004.md) | Simplify — **DONE** | 20m | t003 |
| [t005](./done/t005.md) | Test coverage — **DONE** | 40m | t003 |
| [t006](./done/t006.md) | Closeout — **DONE** | 15m | t005 |

## Definition of done

- In the ten comma-decimal languages, no dashboard amount form (New Entry → Transaction, Balance, Receipt review, Add Budget) sends an amount its field marks ambiguous. The reader can settle either reading without being asked again, and it saves exactly as chosen.
- New Entry → Transaction sends nothing while a row holds an amount but no account, marks that row and focuses it. Rows with no account and no amount are still ignored, and automatic balancing is unchanged.
- Unambiguous input, English locales and the existing exact-amount guarantees are unchanged.
- Rendered tests of the real forms fail on the pre-fix code, and dashboard gates pass.
- [w3-routine/m26](../../../w3-routine/done/m26/README.md)'s history records that the `100` half of its first definition-of-done bullet was changed here, by user decision of 2026-12-06.

## Source + Goal linkage

- **Source:** `/pm-brainstorm for w4` candidate 2, 2026-12-06, verified against `main` at `774ca3992` and routed to w4 by the user via `/pmx`. It promotes two w5 notes filed by the `dashboard-qa` routine, whose full reports are kept here: [source-w5-1473.md](./source-w5-1473.md) and [source-w5-1300.md](./source-w5-1300.md).
- **Evidence:** failures on the shipped production surface. w5/1473 was found 2026-12-06: in 10 of the dashboard's 15 languages, `1.234` books 1.234 although the field shows it as ambiguous. w5/1300 was found 2026-12-01: an amount on a row with no account is dropped and the entry still reports success, while mobile refuses the same input. Both causes re-verified in source on 2026-12-06.
- **Goal linkage:** **A2 — Frictionless onboarding.** A split purchase is an everyday first transaction, and ten languages write decimals with a comma. The moment is entering a transaction; the feeling it protects is safety from breaking the ledger.
- **Expected outcome:** no dashboard write path books a different amount from the one the reader meant. In GA, `directive_added` from the ten comma-decimal languages holds its previous two-week level, showing the refusals catch mistakes without blocking honest entries.
- **Why now:** each entry saved this way writes a wrong figure that balances and passes every check, so nothing later surfaces it. Adoption surface is included because the refusals are copy a user reads in 15 languages.

## Scope and dedupe

[w5/1476](../../../w5/done/1476.md) (full-width digits) stays separate. t002 changes one clause of w3-routine/m26's recorded rule by user decision (see t002); the empty-row half of that rule stays.

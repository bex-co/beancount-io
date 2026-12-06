# w2 · m59 — Close the books for a business: agings, liabilities, and owner equity

**Worker:** worker2 **Goal:** when a ledger has business accounts, `beancount-close` adds the page an accountant asks for — receivable and payable aging, collected-tax and payroll liability balances, owner contributions and draws for the period — each tied to booked balances, while a personal close stays exactly as it is. **Status:** todo 

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Add a business section to the close report | 75m | w2/m56/t006, w2/m57/t003, w2/m48/t008 |
| t002 | Write evals: a business close and the personal-close regression | 60m | t001 |
| t003 | Run the evals on both clients | 45m | t002 |
| t004 | Adoption surface | 30m | t003 |
| t005 | Simplify | 15m | t004 |
| t006 | Test coverage | 45m | t004, t005 |
| t007 | Closeout | 15m | t006 |

## Blocked (cleared)

**Unblocked 2026-11-26** — w2/m48 closed (its two-client eval gate passed on Claude Code 2.1.332 and Codex CLI 0.171.0), so t001 can start on the close report m48 left. w3-routine/m58 was dropped 2026-11-14, so the exception register is not a dependency. The history below is kept.

- **t001 onward (2026-10-27)** — t001 depends on [w2/m48](../done/m48/README.md)/t008 (close review state) and w3-routine/m58 (dropped 2026-11-14)/t006 (the reconciliation exception register), and both change the close report this milestone extends. w2/m48 is blocked on its Codex eval rerun, and w3-routine/m58's first task waits on w2/m48's closeout. The other two dependencies are met: invoice and bill aging (w2/m56/t006) and payroll quarter totals (w2/m57/t003) have shipped. **Unblock:** w2/m48 closes (Codex runs again) and w3-routine/m58 closes; then start t001. **Who can clear it:** the operator (Codex account and model) for w2/m48; w3-routine's worker for w3-routine/m58.

## Definition of done

- The business section appears only when the ledger has receivable, payable, collected-tax, payroll-liability, or owner-equity accounts.
- Each figure in it comes from an executed query and ties to its account balance at period end.
- Nothing in it calls the close verified beyond the accounts statements tie.
- The existing personal close evals pass unchanged; the business eval passes on Claude Code and Codex.

## Source + Goal linkage

- **Source:** small-business owner review of the skill suite (five-person services LLC: client invoices, contractors, a payroll provider, quarterly tax remittances), triaged 2026-10-21 — item 7.
- **Goal linkage:** **A1 — Agent-native accounting:** the month-end package a small business hands its accountant comes out of the same agent-kept close.
- **Expected outcome:** an owner closes a month and has the agings and liability balances the accountant asks for, tied to the books. Signals: eval pass rate on both clients; close invocations on business ledgers.
- **Why now:** last in the sequence: it reports what [m56](../done/m56/README.md) and [m57](../done/m57/README.md) book, and it changes the close report after [w2/m48](../done/m48/README.md) and w3-routine/m58 (dropped 2026-11-14) do, so the report is not rewritten three ways at once. Adoption surface is included because close's customer output changes.

## Dependency update — 2026-11-08

w2/m48's original Codex cohort now passes 31/31 on a preserved unshipped
candidate. Its closeout remains blocked on authenticated Claude verification
and the full-pass gate, followed by its standing closing tasks; Codex usage is
no longer the blocker. w3-routine/m58's dependency on that closeout is unchanged.
**Update 2026-11-14:** w3-routine/m58 was dropped when the owner cleared w3-routine's pending milestones, so the exception register is no longer a prerequisite and t001 no longer depends on it.
**Unblock:** w2/m48 actually closes. **Who can clear it:** operator
Claude login, then the respective workers. This does not authorize changing
the shared close report ahead of either prerequisite.

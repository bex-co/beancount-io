# w2 · m59 — Close the books for a business: agings, liabilities, and owner equity

**Worker:** worker2 **Goal:** when a ledger has business accounts, `beancount-close` adds the page an accountant asks for — receivable and payable aging, collected-tax and payroll liability balances, owner contributions and draws for the period — each tied to booked balances, while a personal close stays exactly as it is. **Status:** done

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| [t001](./done/t001.md) | Add a business section to the close report — **DONE** | 75m | w2/m56/t006, w2/m57/t003, w2/m48/t008 |
| [t002](./done/t002.md) | Write evals: a business close and the personal-close regression — **DONE** | 60m | t001 |
| [t003](./done/t003.md) | Run the evals on both clients — **DONE** | 45m | t002 |
| [t004](./done/t004.md) | Adoption surface — **DONE** | 30m | t003 |
| [t005](./done/t005.md) | Simplify — **DONE** | 15m | t004 |
| [t006](./done/t006.md) | Test coverage — **DONE** | 45m | t004, t005 |
| [t007](./done/t007.md) | Closeout — **DONE** | 15m | t006 |

## Closeout

2026-12-27, suite 0.4.79, on Claude Code 2.1.354 and Codex CLI 0.177.4. Evidence is in [t003](./done/t003.md) and [t006](./done/t006.md).

- **Only for a business:** the close looks for receivable, payable, collected-tax, payroll-liability and owner-equity accounts by name, including names of the ledger's own such as `Assets:Debtors`. A ledger with none gets the report it got before.
- **Tied to the books:** every figure comes from a query a test runs, and agrees with its account's balance at the period end. An invoice paid after the period still counts as open in it.
- **Not called verified:** no statement checks these accounts, so they are listed as `unverified (no statement source)` and the headline does not change.
- **Evals:** all 18 pass on both clients, one run each. The 15 personal closes are unchanged.

[ADR025](../../../../docs/adrs/ADR025-skills-business-books.md) is `Done` with this milestone. One gap remains outside it: the hosted `close-month` prompt does not report these figures yet ([144](../../144.md)).

## Blocked (cleared)

**Unblocked 2026-11-26** — w2/m48 closed (its two-client eval gate passed on Claude Code 2.1.332 and Codex CLI 0.171.0), so t001 can start on the close report m48 left. w3-routine/m58 was dropped 2026-11-14, so the exception register is not a dependency. The history below is kept.

- **t001 onward (2026-10-27)** — t001 depends on [w2/m48](../m48/README.md)/t008 (close review state) and w3-routine/m58 (dropped 2026-11-14)/t006 (the reconciliation exception register), and both change the close report this milestone extends. w2/m48 is blocked on its Codex eval rerun, and w3-routine/m58's first task waits on w2/m48's closeout. The other two dependencies are met: invoice and bill aging (w2/m56/t006) and payroll quarter totals (w2/m57/t003) have shipped. **Unblock:** w2/m48 closes (Codex runs again) and w3-routine/m58 closes; then start t001. **Who can clear it:** the operator (Codex account and model) for w2/m48; w3-routine's worker for w3-routine/m58.

## Definition of done

- The business section appears only when the ledger has receivable, payable, collected-tax, payroll-liability, or owner-equity accounts.
- Each figure in it comes from an executed query and ties to its account balance at period end.
- Nothing in it calls the close verified beyond the accounts statements tie.
- The existing personal close evals pass unchanged; the business eval passes on Claude Code and Codex.

## Source + Goal linkage

- **Source:** small-business owner review of the skill suite (five-person services LLC: client invoices, contractors, a payroll provider, quarterly tax remittances), triaged 2026-10-21 — item 7.
- **Goal linkage:** **A1 — Agent-native accounting:** the month-end package a small business hands its accountant comes out of the same agent-kept close.
- **Expected outcome:** an owner closes a month and has the agings and liability balances the accountant asks for, tied to the books. Signals: eval pass rate on both clients; close invocations on business ledgers.
- **Why now:** last in the sequence: it reports what [m56](../m56/README.md) and [m57](../m57/README.md) book, and it changes the close report after [w2/m48](../m48/README.md) and w3-routine/m58 (dropped 2026-11-14) do, so the report is not rewritten three ways at once. Adoption surface is included because close's customer output changes.

## Dependency update — 2026-11-08

w2/m48's original Codex cohort now passes 31/31 on a preserved unshipped
candidate. Its closeout remains blocked on authenticated Claude verification
and the full-pass gate, followed by its standing closing tasks; Codex usage is
no longer the blocker. w3-routine/m58's dependency on that closeout is unchanged.
**Update 2026-11-14:** w3-routine/m58 was dropped when the owner cleared w3-routine's pending milestones, so the exception register is no longer a prerequisite and t001 no longer depends on it.
**Unblock:** w2/m48 actually closes. **Who can clear it:** operator
Claude login, then the respective workers. This does not authorize changing
the shared close report ahead of either prerequisite.

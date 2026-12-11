# The ledger service's repository-size limit is never enforced

`assert-repo-size-within-limit.ts` reads `maxRepoSizeKb` from backend-v2's `/api/admin/ledger-limits/{ledgerUsername}`, but backend-v2 never returns that field (it appears nowhere under `backend-cluster/backend-v2`), so the check treats every owner as unlimited. Each append still makes the call, and backend-v2 answers it through `getUserTier`, which costs a Stripe payer a full subscription list. Decide whether a plan sets this limit: either return the field, or delete the check and its call. Found by the w7/m1/t008 review.

**Unblocked 2026-11-02** — blocked 2026-11-01 on a product decision, which the owner made through `/unblock w7`: a plan sets this limit, so backend-v2 returns `maxRepoSizeKb` and the check stays. The limits, measured as the check already measures them (every blob in `main`, ledger files and attached documents alike), are Free 100 MB, Premium 1 GB, Growth 5 GB, Organization 20 GB, and Enterprise unlimited (`-1`). The owner chose the generous set because current ledger sizes are unknown and no ledger that works today should start being refused.

The owner also asked that a refused user can tell what is wrong. The refusal names the ledger's size, the plan's limit, and what frees space or lifts the limit, and the ledger's size shows where the other limits are shown. The limit is the ledger owner's plan (`limitOwner: LEDGER_OWNER`), so a collaborator is offered no purchase, and deleting files or entries always works. On cost: `getUserTier` reads Stripe live for an account with a Stripe customer, and `paid_customers.period_tier` is only its outage fallback, so the check must not add a second tier lookup per write.

Follow-on work this note must carry or record: ADR 001 D2 and D13 say no plan sets a repository's size; the apps' plan comparison (m8) needs the row; and the pricing page's row lives on the website, outside this repository, with its maintainer (as for m9/t003).

*Blocked 2026-12-09:* `447bc3653` removed the old size helper and its unreachable entry service. The live append route uses its own write path, and the admin ledger-limits response still carries only `maxDirectives`. Sending a new field would have no live consumer. The requested plan-based limit remains open, including the requirement to keep existing working ledgers usable.

*Its unblock condition was:* the operator provides an aggregate count of existing ledgers above their proposed tier ceilings, or the owner approves a rollout rule for ledgers already above those ceilings.

**Unblocked 2026-12-11** — the owner chose the rollout rule through `/unblock w7`: enforce at once. From the day the limit ships, a write that grows a ledger already over its owner's plan limit is refused, with the message the owner asked for (the ledger's size, the plan's limit, and what frees space or lifts the limit). Deleting files or entries, and any write that does not grow the ledger, always works. This replaces the 2026-11-02 aim that no ledger working today starts being refused; the limits themselves (Free 100 MB, Premium 1 GB, Growth 5 GB, Organization 20 GB, Enterprise unlimited) are unchanged. The worker scopes the limit on the live write path with a single tier lookup per write, and carries the follow-on work listed above (ADR 001 D2 and D13, the apps' plan comparison row, and the website's pricing row, which is its maintainer's). Keep individual ledger names and sizes out of the board.

---

**Promoted 2026-12-11** — to [w7/m10](./README.md) by its `/loopx` worker: the limit, its write-path check, the refusal, the size display, the plan rows, and the ADR and website follow-ons span backend-v2, the ledger service, both apps and the docs, more than an hour across several tasks.

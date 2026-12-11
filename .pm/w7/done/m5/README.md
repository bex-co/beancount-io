# w7 · m5 — Store subscriptions reconcile on a schedule and support can see them

**Worker:** worker1 **Goal:** a missed store notification leaves a plan wrong for at most 24 hours, billing problems show up in metrics, and support can see an account's billing sources **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Hourly reconciliation job — **DONE** | 1h | w7/m3/t003, w7/m4/t002 |
| t002 | Daily sweep and mismatch alerts — **DONE** | 45m | t001 |
| t003 | Store billing metrics — **DONE** | 1h | t001 |
| t004 | Support view of an account's billing sources — **DONE** | 1h | t001 |
| t005 | Notification payload retention — **DONE** | 30m | t002, w7/m2/t001 |
| t006 | Simplify — **DONE** | 30m | t003, t004, t005 |
| t007 | Test coverage — **DONE** | 1h | t003, t004, t005 |
| t008 | Closeout — **DONE** | 15m | t006, t007 |

## Unblocked

**Unblocked 2026-12-11** — m3 and m4 are done: w7/m3 closed in `25b0852d3`, and w7/m4 in `e7c9d5b48`, with its Google Play contract tests on a license tester's recorded purchase. Production serves both, and the stores' notifications reach it. t001 can reconcile real rows now.

*Record of the block cleared above:* **Blocked 2026-11-01** — t001 reconciles what m3/t003 and m4/t002 write, so nothing here has data yet. t005 needed the retention decision in m2/t001; the owner set it on 2026-11-02: 90 days for notification payloads and billing-event records. **Unblock:** m3 and m4 clear. Who can clear it: the owner, through m2 and the dependency approvals.

## Definition of done

- A dropped notification is corrected by reconciliation in tests, within the 24-hour objective.
- Every metric ADR 001 names is emitted, and sandbox events stay out of revenue.
- Support can see sources and trigger reconciliation, and cannot grant.
- `yarn typecheck`, `yarn test`, and `yarn generate-v1-openapi` from `backend-cluster/backend-v2/` pass.

## Closeout

**Closed 2026-12-11.** Each definition-of-done line holds:

- A dropped notification is corrected in tests: a missed Google renewal and a missed App Store renewal by the next hourly run, and a missed Google revocation by the daily sweep (`store-reconciliation.test.ts`), within the 24-hour objective.
- Every metric ADR 001 names that the server can see is emitted by a tested path (t003). Sandbox events reach only `store_billing_events_total`. Stripe refunds are not counted, because the webhook does not take `charge.refunded`, and support tickets are counted by the support inbox.
- Support sees each billing source and store row in the user detail, and `POST /api/admin/reconcile-store-billing` re-reads an account's rows. Its body takes only an email, and it writes only what a store verifies, so it cannot grant.
- `yarn typecheck`, `yarn test` and `yarn generate-v1-openapi` pass from `backend-cluster/backend-v2/`.

Not deployed by this milestone: production runs the jobs and serves the admin route from the next backend-v2 deploy.

## Source + Goal linkage

- **Source:** [ADR 001](../../../../docs/adrs/ADR001-mobile-billing.md) (revised 2026-10-25), sequenced by `/pm for implementing ADR001 across all places` on 2026-11-01. Covers D12 and Reliability and Operations.
- **Goal linkage:** A3 (community & distribution). App Review rejected iOS 1.20261002.50 under guideline 3.1.1: Web plans unlock features in the app, which sells nothing. Until both apps sell the beancount.io plans through their stores, no iOS release can ship, which freezes the app as a distribution channel and keeps Android behind the same release train.
- **Expected outcome:** store plans stay correct when notifications are lost, and the owner can measure purchases by surface without app analytics.
- **Why now:** the release gates require the reconciliation path to pass end-to-end tests before production (m9).
- **Adoption surface:** omitted. Operators and support are the only audience.

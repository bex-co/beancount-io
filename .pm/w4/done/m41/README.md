# w4 · m41 — Preserve acknowledged actions through refresh failures

**Worker:** worker1 **Goal:** Star and Budget report a confirmed action truthfully even when a subsequent metadata/list read fails. **Status:** done

**Severity:** minor. **Estimate:** 140m across six tasks, dashboard only.

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| [t001](./done/t001.md) | Preserve confirmed Star and Unstar results — **DONE** | 40m | — |
| [t002](./done/t002.md) | Finish an acknowledged Budget submission once — **DONE** | 40m | t001 |
| [t003](./done/t003.md) | Verify action feedback and recovery across adoption surfaces — **DONE** | 10m | t002 |
| [t004](./done/t004.md) | Simplify acknowledgement and refresh handling — **DONE** | 10m | t003 |
| [t005](./done/t005.md) | Prove write/read failure boundaries with real Apollo — **DONE** | 35m | t003 |
| [t006](./done/t006.md) | Close out and archive the milestone — **DONE** | 5m | t004, t005 |

## Definition of done

- [x] A successful Star/Unstar acknowledgement retains its confirmed isStarred state and truthful feedback if GetLedger then fails; it is not rolled back as an unacknowledged write.
- [x] An acknowledged Add/Update Budget completes once even if its later Journal read fails. Recovery concerns the read and does not offer the same write again as if it failed.
- [x] success:false and genuine pre-ack transport failures retain appropriate error feedback, state rollback/draft preservation and retry direction. Pending protection and accessible action names remain intact.
- [x] Refresh success/failure, cached state and subsequent actions stay coherent. Preserve exact Budget amounts, civil dates, query pagination, independent file-workflow fixes and existing component ownership.
- [x] Meaningful real-Apollo regressions, fresh desktop/narrow controlled browser checks and dashboard format/lint/test/build pass. No actual social write is required for verification; record response controls and deployment limits.

## Source + Goal linkage

Continuous dashboard QA requested for w4, 2026-10-20. [Findings](./FINDINGS.md) preserve W4/294's Star proof and the independently reproduced Budget submission failure. **A2 — Frictionless onboarding / A3 — Community & distribution:** users need trustworthy confirmation before deciding whether to retry an action. Both interfaces currently classify a failed follow-up read as failure of an already acknowledged mutation. Two controllers and independent state/feedback regressions exceed one hour, so the Star inbox note is promoted rather than duplicated. Adoption verification is included because both fixes affect customer actions and recovery.

## Scope

Overview StarButton and its star/unstar hooks, plus AddBudgetDialog's Add/Update consumers. Separate action acknowledgement from metadata refresh using existing response/cache/error contracts. A bounded shared helper is optional only if it improves these real callers; do not add a new mutation framework, import one feature's policy into another or globally remove awaited refetch behavior. No API/schema/parity, dependency or native-mobile change. Preserve completed w3-routine/107 business-failure rollback and W4/248's separate file-write handling.

## Deployment verification

**Unblocked 2026-10-22** — matching repaired sources are deployed, and fresh isolated desktop/narrow browser controls pass Star/Unstar and Budget Add/Update acknowledgement, failure and read-only recovery. Detailed response controls and the previous blocker are retained in [FINDINGS.md](./FINDINGS.md). t003 is complete; t004, t005's remaining regression/gate review and t006 remain open.

## Closeout (2026-10-22)

- **Implementation:**
  - `9a268c473`: Star and Unstar write the mutation's confirmed `isStarred` into the cache, with no follow-up read to fail.
  - `292a4321b`: Add/Update Budget finishes on acknowledgement and refreshes its list separately, so a failed read shows on the list with its own Try Again and never as a failed write.
  - No mutation framework, backend or API change.
- **Evidence:**
  - QA's deployed controlled-browser run at 1440 and 390 px ([FINDINGS.md](./FINDINGS.md)).
  - Real-Apollo regressions extended with the read-success and Update cases. They fail against the pre-fix code ([t005](./done/t005.md)).
- **Gates:** dashboard format, lint and build pass, and the full suite passed on these sources. Load-induced timeouts in three unrelated suites during the final rerun are recorded in t005.
- **Follow-up candidates:** the altitude review traced, without reproducing, other writes that still wait on a follow-up read: Settings visibility, collaborator invite/remove/leave, managed price refresh, and the billing hooks. They are not filed as board items.
- **Limits:** other engines, assistive technology and backend persistence of the controlled acknowledgements are unverified.

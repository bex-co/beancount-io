# w7 · m10 — A plan limits a ledger's size, and a refused write says why

**Worker:** worker1 **Goal:** every app-mediated write that would grow a ledger past its owner's plan size limit is refused with a message that names the ledger's size, the plan's limit, and what frees space or lifts the limit, while shrinking writes always work, and the limit appears wherever the other plan limits do **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Plans set a ledger size limit, and one lookup returns both ledger limits — **DONE** | 1h | — |
| t002 | The ledger service refuses a write that grows a ledger past its owner's size limit — **DONE** | 2h | t001 |
| t003 | backend-v2 carries the size refusal on every surface and holds merges to it — **DONE** | 1h | t002 |
| t004 | A ledger's size is readable on GraphQL, REST and MCP — **DONE** | 1h | t002 |
| t005 | The dashboard shows the ledger's size, the plan's size row, and the size refusal — **DONE** | 1h30m | t003, t004 |
| t006 | The apps' plan sheet carries the size row, and the size refusal reads right — **DONE** | 1h30m | t001, t003 |
| t007 | ADR 001 and PRFAQ005 record the size limit — **DONE** | 30m | t002 |
| t008 | The website's pricing page carries the size row — **DONE** | 15m | t001 |
| t009 | Adoption surface — **DONE** | 30m | t005, t006, t007 |
| t010 | Simplify — **DONE** | 30m | t009 |
| t011 | Test coverage — **DONE** | 1h | t009 |
| t012 | Closeout — **DONE** | 15m | t008, t010, t011 |

**Unblocked 2026-12-11** — the owner accepted the website's landed size row as done and took the website's deploy outside this milestone, so t008 closed without the live `/pricing` check. Only the Closeout (t012) is left.

History: **Blocked 2026-12-11** — everything in this repository is built; only the website's row is left.

- **t008:** the pricing page is on the website, outside this repository. *Updated 2026-12-11:* the maintainer landed the row. It appears in the `/pricing` comparison table, its plan cards, its FAQ answers, and its Markdown version, in every locale, and a local production build shows it. The homepage price preview keeps its four existing limits, because the Chinese homepage is at its size budget. The website's deploy is timing out on its hosting (the same failure that holds w7/m9/t003), so production does not show the row yet. **Unblock:** the website's deploy goes live, and the live `/pricing` page is checked to show the row (Free 100 MB, Premium 1 GB, Growth 5 GB, Organization 20 GB, Enterprise unlimited). Who can clear it: the owner, on the website's hosting.
- **t012 (Closeout)** depends on t008 and waits for it; then it closes the milestone.

Baseline on `main`: the plan limits and the shared lookup (t001), the ledger service's size check on every write route and its `/size` measure (t002), the refusal on GraphQL, REST and MCP and the merge check (t003), the size read on all three surfaces (t004), the dashboard (t005), the mobile plan sheet and refusal copy (t006), ADR 001 and PRFAQ005 (t007). Nothing is deployed: backend-v2 and the ledger service go first (the dashboard asks `allTierQuotas` for `maxRepoSizeKb`), and that is the owner's step, not this milestone's.

Who can clear it: the website's maintainer, through the owner.

## Decisions this milestone carries

From the source note ([source-006.md](./source-006.md)), all the owner's through `/unblock w7`:

- **The limits** (2026-11-02), measured as uncompressed bytes of every blob in the `main` tree, ledger files and attached documents alike: Free 100 MB, Premium 1 GB, Growth 5 GB, Organization 20 GB, Enterprise unlimited (`-1`). `maxRepoSizeKb` counts 1 MB as 1024 KB: 102400, 1048576, 5242880, 20971520, `-1`.
- **Enforce at once** (2026-12-11). From the day the limit ships, a write that grows a ledger already over its owner's limit is refused. Deleting files or entries, and any write that does not grow the ledger, always works.
- **Whose plan** (2026-11-02). The limit is the ledger owner's plan (`limitOwner: LEDGER_OWNER`): a collaborator is offered no purchase.
- **Cost** (2026-11-02). `getUserTier` reads Stripe live for an account with a Stripe customer, so a write makes one tier lookup, shared by the directive and size checks, never a second.
- **Privacy** (2026-12-11). No ledger name or size goes on the board.

Derived here, from ADR 001 D2: the size check honours the same per-request exemption as the directive limit (`x-directive-limit-exempt`, sent for mobile writes by `directive-limit-bypass.ts`), so the app that cannot sell a plan yet does not refuse for one, and w7/m9's removal of the D2 exemptions ends both together.

## Definition of done

- Through the ledger service's write routes (`commitLedgerFiles` and its callers, `POST /entries/:owner/:repo/bulk`, and `POST`/`PUT`/`DELETE /ledgers/:owner/:repo/files` and `/change-files`) and backend-v2's pull request merge, a write that would leave the `main` tree above the owner's limit and larger than before is refused with `RESOURCE_LIMIT_REACHED` and `limitOwner: LEDGER_OWNER` on GraphQL, REST and MCP. Its message names the ledger's size, the plan's limit, and that deleting files or entries frees space and a higher plan on the owner's account lifts it. Tests show each route refusing, a shrinking write and a deletion passing on an over-limit ledger, and an Enterprise owner never refused.
- Tests show one backend-v2 limits request per write, however many commit attempts it takes, and one tier resolution behind it.
- `TIER_LIMITS`, `allTierQuotas` (GraphQL and `GET /api-gateway/v1/tier-quotas`), the admin ledger-limits response, and the plan-change preview and email carry `maxRepoSizeKb` with the values above.
- The dashboard shows the open ledger's size against its owner's limit where it shows the entry count, and its plan descriptions and comparison carry the size row. The mobile plan sheet carries the row in all 13 locales through a separate GraphQL document that falls back on an older server. Both apps word the size refusal for the owner and for a collaborator. Screenshots in light and dark sit under `.internal/w7-m10/`.
- ADR 001 D2 and D13 and PRFAQ005's limit list describe the size limit. The website's pricing row is confirmed by its maintainer, or t008 is blocked with the maintainer as the unblock.
- The checks of every package touched pass, with `python3 scripts/check-repo-rules.py`.

Not in this definition: deploying backend-v2 and the ledger service. That is the owner's step, and the backend goes before any app build that reads the new fields.

## Closeout (2026-12-11)

All twelve tasks are done. Each line of the definition of done was checked against `main`:

- **The write routes refuse.** The ledger service holds `commitLedgerFiles`, the bulk entries route, and the files and change-files routes to the owner's limit (`backend-cluster/ledger/src/core/ledger-limits.ts`, `ledger-size.ts`) and refuses with `repo_size_limit_exceeded`. backend-v2 maps that to `RESOURCE_LIMIT_REACHED` with `limitOwner: LEDGER_OWNER` and holds merges to the same limit (`src/features/gitea/policy/ledger-size-gate.ts`). The message names the size the change would bring the ledger to, its size now, and the limit. It says that deleting files or entries frees space and that a higher plan on the owner's account raises the limit. MCP drops that last sentence because ADR 019 keeps plan wording off it. In the ledger service, `ledger-size-limit-routes.test.ts` and `commit-ledger-files-size-limit.test.ts` show each route refusing, a shrinking edit and a deletion passing on an over-limit ledger, and an Enterprise owner never measured. In backend-v2, `source-slice-parity.test.ts` shows the refusal on REST, GraphQL and MCP, and `pull-request-merge-size-limit.test.ts` covers the merge.
- **One request, one tier lookup.** The ledger service asks backend-v2 once per write, including a retried commit (the same two test files). `ledger-limits-handler.test.ts` returns both limits from one tier resolution, and the merge makes one tier lookup for both checks.
- **The limits are carried.** `TIER_LIMITS` sets 102400, 1048576, 5242880, 20971520 and `-1`. `allTierQuotas` on GraphQL and REST, the admin ledger-limits response, and the plan-change preview and email carry `maxRepoSizeKb` (`subscription-resolver.test.ts`, `configuration-parity.test.ts`, `plan-change-preview.test.ts`, `plan-change-email.test.ts`).
- **The apps.** The dashboard's sidebar shows the open ledger's size against its owner's limit beside the entry count (`directive-usage-indicator.tsx`). Its plan descriptions and comparison carry the size row in every locale. The mobile plan sheet carries the row in all 13 locales through its own `PlanSizeLimits` document, which an older server rejects without affecting the sheet's other documents (`plan-screen-documents.test.ts`). Both apps word the refusal for the owner and for a collaborator (`error-message.test.ts`, `ledger-refusal.test.ts`). Light and dark screenshots are under `.internal/w7-m10/`.
- **The records.** ADR 001 D2 and D13 and PRFAQ005's limit list describe the size limit (t007). The website's maintainer landed the pricing row, and on 2026-12-11 the owner accepted it without the live check (t008).
- **The checks.** On `main`, the latest runs of CI (ledger), CI (backend parity), CI (dashboard), CI (cli) and CI's mobile job pass. Each ran on or after the milestone's last change to its package. `python3 scripts/check-repo-rules.py` passes.

t001's and t002's acceptance boxes were never ticked when those tasks closed. This closeout ticked them on the evidence above.

Deployment is the owner's step and was never part of this definition. backend-v2 and the ledger service go first, then the dashboard and any app build that reads the new fields. On 2026-12-11, production's `GET /api-gateway/v1/tier-quotas` did not return `maxRepoSizeKb` yet. The website's deploy is outside this milestone.

## Out of scope

- **`git push` through the git proxy.** The proxy cannot measure a pack before it lands, so a gate there would have to refuse every push to an over-limit ledger, including one that only deletes files, which the owner's rule says always works. If pushes are seen growing ledgers past their limit, that is a new note for the owner.
- **Per-ledger figures on the board.** Aggregate counts only, if any.

## Source + Goal linkage

- **Source:** [w7/006](./source-006.md), promoted 2026-12-11 by its `/loopx` worker. The note was found by the w7/m1/t008 review and unblocked twice by the owner (2026-11-02, 2026-12-11).
- **Evidence:** the size limit has never been enforced. The removed helper read `maxRepoSizeKb` from backend-v2, which never returned it (`447bc3653` deleted the helper and its unreachable service), and the admin ledger-limits response still carries only `maxDirectives` (`backend-cluster/backend-v2/src/features/admin/api/ledger-limits-handler.ts`). ADR 001 D13 still says no plan sets a repository's size. The owner decided the limits on 2026-11-02 and the rollout on 2026-12-11.
- **Goal linkage:** A3 (community & distribution). The hosted plans are what the apps are about to sell (w7/m9). A plan whose stated limits the service does not keep, or keeps with a refusal nobody can act on, undermines the plan comparison the store listings and the pricing page show.
- **Expected outcome:** a ledger owner who fills their plan's space sees, at the write that would cross it, how large the ledger is, what the plan allows, and how to free space or raise the limit; a collaborator learns that only the owner can raise it; every user sees the size row in the plan comparison and, on the dashboard, the open ledger's size against its limit.
- **Why now:** the owner unblocked it on 2026-12-11 with the rollout rule, and the apps' plan rows (w7/m8) and the release (w7/m9) should ship with the limit the service keeps rather than add a row later.
- **Adoption surface:** included. The refusal reaches agents over MCP and REST, and the size row reaches every plan comparison.

# A public profile's ledger sort and search see only the 50 ledgers the API returns, so "Name A–Z" and search miss the rest of a large profile

**Severity:** minor (discovery). **Owner:** `backend-v2` (API), then `dashboard`. **Estimate:** more than an hour across both packages, so promote it to a milestone if it is taken on. **Depends on:** [w5/1236](../../../w5/done/1236.md).

The profile API fetches a user's repositories with `userListRepos(username, { limit: 50 })` (`backend-cluster/backend-v2/src/features/gitea/user-profile/service/user-profile-service.ts:189-222`). The dashboard then sorts and searches that list in the browser (`dashboard/src/features/user-profile/components/ledger-collection.tsx`). On 2026-12-04, `/ledger/open_ledger` had 263 public ledgers in `searchLedgers`, but its profile works on only 50 of them.

[w5/1236](../../../w5/done/1236.md) makes those 50 the most recently updated instead of the oldest. Even after that fix, "Name A–Z" sorts only those 50, and the profile's search box finds nothing beyond them. [w4/161](../../../w4/done/161.md) disclosed the cap, said the profile may have more ledgers, and left whole-profile paging and search out of scope as a separate product and API change. That change was never filed until now.

## Target

- The profile's sort (recently updated, name) and search run on the server across every public ledger the viewer may see, with paging. One way is `searchLedgers` with the owner's uid, a sort and an order, which Gitea's `repoSearch` supports (`uid`, `exclusive=true`, `sort`, `order`, `q`).
- REST, GraphQL and MCP accept the same owner filter, sort, order and paging, with the same results and failures (root `AGENTS.md` parity rule).
- The dashboard's "Show more ledgers" pages through the server results instead of revealing a fixed preview, and the "Only the first 50 ledgers are loaded" notice from w4/161 goes away once nothing is capped.

**Done when** on `/ledger/open_ledger`, "Name A–Z" lists ledgers from every part of the alphabet across all 263, and searching for a ledger created after 2026-09-13 finds it. Each new API argument also needs a parity test on all three surfaces.

---

**Blocked 2026-12-04, unblocked 2026-12-09** — It waited on [w5/1236](../../../w5/done/1236.md), which replaced the same `users.userListRepos(username, { limit: 50 })` read in `user-profile-service.ts`; doing this note first would have meant doing w5's work and editing the same code from two queues. Cleared by `35a1567b9`: the profile service now reads the owner's 50 most recently updated repositories the viewer may see through Gitea `repoSearch` (`uid`, `exclusive=true`, `sort=updated`, `order=desc`, `limit=50`), keeping a self-view's private ledgers, and 1236's note is in `.pm/w5/done/`. Carried forward from the block: `searchLedgers` cannot serve the profile as it is, because GraphQL marks it `@Authenticated()` and a public profile is read anonymously, so the paged read needs an owner-scoped surface that anonymous viewers can call, on REST, GraphQL and MCP. Promoted to a milestone on unblocking, since it spans backend-v2 and the dashboard for more than an hour.

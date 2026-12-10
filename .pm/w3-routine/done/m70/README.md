# w3-routine · m70 — A profile's ledgers: search, sort and pages from the server, on every surface

**Worker:** worker3 **Goal:** a public profile's Ledgers tab searches, sorts and pages through every ledger the viewer may see, through one owner-scoped read that anonymous viewers can call on REST, GraphQL and MCP, instead of working on the 50 ledgers the profile read returns. **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | backend-v2: one page of a profile's ledgers, searched and sorted by the host, with an exact total — **DONE** | 45m | — |
| t002 | backend-v2: the read on GraphQL, REST and MCP, with its page signal, docs and parity test — **DONE** | 60m | t001 |
| t003 | Dashboard: the Ledgers tab searches, sorts and pages on the server — **DONE** | 90m | t002 |
| t004 | Adoption surface — **DONE** | 15m | t003 |
| t005 | Simplify — **DONE** | 15m | t004 |
| t006 | Test coverage — **DONE** | 30m | t004 |
| t007 | Closeout — **DONE** | 10m | t005, t006 |

## Definition of done

- backend-v2 serves an anonymous read of a profile's ledgers: GraphQL `getUserRepositories(username, q, sort, order, page, limit)`, REST `GET /api-gateway/v1/social/repositories` and the MCP resource `beancount://social/repositories`. It returns `{ repositories, total }`: the owner's ledgers the viewer may see (the owner's own view includes their private ones), whose name or description contains `q`, sorted by `updated` (newest first unless `order` says otherwise) or `name` (A–Z unless `order` says otherwise), one page at a time, where `total` counts every match. An unknown user is NOT_FOUND, a bad `sort`, `order`, `page` or `limit` is refused as bad input before any host call, and a failed host read is an error, not an empty page.
- A parity test drives the real REST, GraphQL and MCP adapters through the defaults, each argument, the refusals and the page signal (`hasMore` exact from `total`). The parity suite passes with no new exemption. `docs/openapi/v1.json`, the CLI's pinned copy and client, and `docs/mcp.md` describe the read.
- Against a throwaway Gitea 1.24 (the version `deploy/docker-mac` runs) holding more than 50 ledgers for one owner, the real service pages through every ledger A–Z with an exact `total`, finds by `q` a ledger outside the 50 most recently updated, and returns a private ledger only to its owner.
- On a local dashboard build whose `getUserRepositories` calls reach that service, the profile's Ledgers tab sorted "Name A–Z" walks the whole alphabet through **Show more ledgers**, a search finds a ledger outside the newest 50, the heading counts every ledger, and the "Only the first 50 ledgers are loaded" notice and its strings are gone. Search, sort and the revealed count still survive opening a ledger and pressing Back.
- backend-v2, dashboard and CLI gates pass.
- The production check on `/ledger/open_ledger` ("Name A–Z" across all of its ledgers, and a search that finds one created after 2026-09-13) runs after the owner deploys backend-v2 and the dashboard. It is not part of this closeout.

## Source + Goal linkage

- **Source:** inbox note 667, kept here as [`source-667.md`](./source-667.md), filed 2026-12-04 among the `dashboard-qa` routine's follow-ups and unblocked 2026-12-09 when w5/1236 landed.
- **Evidence:** on 2026-12-04 `/ledger/open_ledger` had 263 public ledgers in `searchLedgers`, but its profile sorted and searched only the 50 that the profile read returns. At `9aef94b1d` the profile service still reads Gitea `repoSearch` with `limit: 50` and no query, sort or page argument (`backend-cluster/backend-v2/src/features/gitea/user-profile/service/user-profile-service.ts`), and `dashboard/src/features/user-profile/components/ledger-collection.tsx` filters and sorts that array in the browser, under the "Only the first 50 ledgers are loaded" notice from w4/161.
- **Goal linkage:** A3: `/ledger/open_ledger` is the public showcase that the Gallery and "Start with an example" lead to, and it hides most of its ledgers from its own sort and search. A1: an agent can search and page a profile's ledgers anonymously over MCP or REST, as the dashboard does.
- **Expected outcome:** a visitor to `/ledger/open_ledger` can sort A–Z, search and page through every public ledger, and an API or MCP client can make the same read.
- **Why now:** w5/1236 (`35a1567b9`) replaced the same read with `repoSearch`, which was this work's blocker. Adoption surface is included because the public API and a public page change.

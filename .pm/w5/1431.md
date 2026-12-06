# After a long BQL query runs, reloading the Query page or opening its link fails: the page writes the whole query into the address, and past about 11 KB of query text the dashboard server answers 431 (Chrome shows "This page isn't working") or Cloudflare shows 502

**Severity:** minor. The query itself runs and its result shows, but the page then holds an address that no longer loads. Reload, a restored tab, a bookmark or a shared link of that page all fail, and the error page offers no way back to the ledger. **Owner:** `dashboard` (`features/bql`). **Estimate:** 20–30 minutes including tests. **A1/A2:** a query pasted from a script or an agent (one condition per account, a long `IN` list, a regex alternation over many payees) is exactly the size w23-routine/m5 made work on REST, GraphQL and MCP. Its size note says long queries have "no URL-length ceiling" (`backend-cluster/backend-v2/src/features/ledger/utils/bql-size-description.ts`). The dashboard puts that ceiling back in its own address. **Found by:** `/qa-find-bugs-dashboard` (`dashboard-qa` routine) on 2026-12-05 against `https://beancount.io`, production entry chunk `main-BBmi61Hs.js`, local HEAD `29f1245aa`. `pages/index.tsx` last changed on 2026-11-23 (`4c6f761ef`), so this is not deployment lag. Isolated headless Chromium 158, 1440×1000, English. Signed in as the QA owner and signed out, on the public `open_ledger/example`. Read-only.

## Repro

1. Open `/ledger/open_ledger/example/query`. Paste a query of about 12 KB, for example `SELECT date, payee, narration, account, position WHERE year = 2016 AND (account ~ '^Expenses:Food'` followed by 230 to 250 lines of the form `  OR account ~ '^Expenses:Category000:Subcategory'`, then `) ORDER BY date DESC`.
2. Press **Execute Query**. The result shows "Rows: 184", and the address becomes `…/query?query=SELECT+date%2C+…` (15,164 characters for 230 lines, 16,464 for 250).
3. Reload. The document request fails. Signed in, the 230-line query (11,852 characters) gets `431 Request Header Fields Too Large` with an empty body, which Chrome shows as its own "This page isn't working · HTTP ERROR 431" page. The 250-line one got Cloudflare's "502: Bad gateway" page once and 431 on direct loads.
4. Open the same address in a new tab, as a bookmark or a shared link would: the same failure. Signed out, the 230-line address loads (fewer cookies) and the 250-line one gets 431.

Direct loads of `/query?query=` with a padded comment show the limit sits in the request size, not in the query: signed in, a 14,111-character address loads and a 15,111-character one gets 431. The 431 arrives through Cloudflare and two Caddy hops, so it comes from the dashboard's own Node server (`dashboard/Dockerfile:53`, `node .output/server/index.mjs`), whose default `--max-http-header-size` is 16 KiB for the request line and every header together. The proxies in front have limits of their own: a 40,111-character address got Cloudflare's 520 page, and a 17,111-character one signed out got 502. Raising Node's limit alone therefore cannot make every address loadable.

## Cause

`dashboard/src/features/bql/pages/index.tsx:192–210`, `submitQuery`: every run calls `navigate({ to: ".", search: { query: q }, replace: true })` with the whole query, whatever its size ("Update URL for bookmarkability"). Nothing bounds the address. The query in the GraphQL request travels in a POST body since w23-routine/m5, so the run works and only the address breaks.

## Fix

- In `submitQuery`, write `query` into the address only while its encoded form keeps the address loadable. Use one named limit, for example 8,000 characters of `encodeURIComponent(q)`. That leaves room for cookies and the other headers under the 16 KiB server limit and the proxies' limits measured above.
- A longer query still runs, still heads Query History, and keeps its card open. The address drops `query` (`search: {}`), so a reload opens the page with that query's card at the top of the history instead of a 431. Do not leave the previous, shorter query in the address, because a reload would then run a query the reader did not just run.
- Add `q` to `executedQueriesRef` only when it is written to the address. Otherwise the URL effect never consumes it.
- Optional: below the editor, a short line such as "This query is too long to keep in the address. It is saved in Query History." Add it to all 15 `bql` locales.

## Tests

`features/bql/pages/__tests__/query-navigation.test.tsx` (or a new adjacent test):

- A query under the limit still navigates with `search: { query: q }` (the existing bookmark behavior).
- A query whose encoded form is over the limit runs (`queryShell` is requested with the full text), heads the history, and navigates without `query`. The test fails today.
- After that run, a later short query still writes its `query` and runs exactly once.

## Dedupe

Searched `.pm/**`, including `done/` and `blocked/`, for 431, header size, URL length, long query, address bar, `?query=` and bookmark together with BQL and the Query page. w23-routine/m5 (done) fixed the same 16 KB cliff on the API's own GET hop for REST, GraphQL and MCP, and did not cover the dashboard address. The w4 BQL items (w4/989, w4/1098, w4/253, w4/994) cover how the page reads and runs `?query=`, not its size. Rechecked `origin/main` at `cf9581d06` before filing.

## Unverified

Other browsers' URL and referrer limits. The Ask page's `?q=` hand-off (`features/ai-agent/components/quick-ask-input.tsx`) writes free text into an address the same way. It was not exercised, because asking spends shared AI quota.

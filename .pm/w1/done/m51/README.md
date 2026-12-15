# w1 · m51 — Ledger pages respond sooner after they appear on a phone connection

**Worker:** worker1 **Goal:** on a phone-class connection, a ledger page's header, sidebar and page controls accept a click seconds sooner after the page appears, because the JavaScript downloaded before hydration carries only what that page's first paint needs, and CI keeps it that way **Status:** done

## Tasks (in order)

| id   | title | est | depends_on |
| ---- | ----- | --- | ---------- |
| t001 | Profile the hydration window on a production build and record the baseline — **DONE** | 60m | — |
| t002 | Add `yarn perf:interactive`: a repeatable "first handler attached" measurement — **DONE** | 60m | — |
| t003 | Take the features no first paint needs out of the entry chunk — **DONE** | 60m | t001 |
| t004 | Load the ledger layout's and routes' click-only code on demand — **DONE** | 60m | t001 |
| t005 | Trim the critical-path libraries t001 shows matter — **DONE** | 45m | t001 |
| t006 | Lower the initial-JS budget to the new size and gate the interactive time — **DONE** | 30m | t002, t003, t004, t005 |
| t007 | Re-run w5/1438's control table before and after — **DONE** | 30m | t006 |
| t008 | Simplify — **DONE** | 20m | t007 |
| t009 | Test coverage — **DONE** | 30m | t007 |
| t010 | Closeout — **DONE** | 15m | t008, t009 |

## Definition of done

Measured on a local production build served with `scripts/perf-fixture-api.mjs` (replay, 400 ms per operation; `--synthetic-owner` for the signed-in route), Chrome DevTools **Fast 3G** (562.5 ms latency, 180 KB/s down) and **4× CPU slowdown**, fresh context, median of 3, served the way t001 settles for the HTTP/1.1 queue, against t001's baseline taken the same way at the commit before t003:

- **Signed out, `/ledger/open_ledger/example` (overview):** the sidebar's **Search accounts...**, **Reports** and **Collapse sidebar** get their React handlers at least 20% sooner, and the gzip JavaScript the browser downloads before they do is at least 25% smaller.
- **Signed in, a ledger's Files page:** the header's **Help and support**, **Import** and **User menu** and the sidebar's ledger switcher meet the same two bars.
- The entry chunk (`yarn perf:locales`) is at least 12% below the 368,426 gzip bytes of the 2026-12-11 build, and its budget is lowered to the new size plus a stated margin, so growth fails CI.
- Every existing hydration readiness gate (w3-routine/674's guard and the per-control gates) still holds; none is removed. A control whose code now loads on demand shows the same pending state as today until it can act.
- The dashboard gates pass: `yarn format:check`, `yarn lint`, `yarn test`, `yarn build`, `yarn perf:locales`.

## Source + Goal linkage

- **Source:** `/pm-brainstorm performance optimization`, 2026-12-13, candidate 1; user routed it to w1 via `/pm`, 2026-12-14. Scope corrected at materialization by the measurements below: the proposal's absolute targets (4.0 s and 5.0 s) and its GraphQL-definitions task did not survive them.
- **Evidence:**
  - Production QA, w5/1438 (dashboard-qa, 2026-12-05, `https://beancount.io`, entry `main-BBmi61Hs.js`, Fast 3G + 4× CPU): the header and sidebar are drawn at 0.94–1.07 s and accept a click at 7.43–7.54 s signed in; signed out on `open_ledger/example`, drawn at 2.32–2.60 s, usable at 9.55–9.84 s. The same window appears in w5/1437 (typed text dropped), w5/1439 (Files, 6–7 s), w5/1440, w5/1585 and w5/1586.
  - Our cost: since 2026-10-10 about 16 findings were each fixed by gating one more control until hydration (w4/209, 266, 962, 1096, 1099, 1100, 1105, 1107; w3-routine/673, 674; w5/1437–1440, 1585, 1586). The gates make the wait honest; they do not shorten it.
  - Headroom: `yarn perf:locales` read 369,952 of 370,000 gzip bytes in w0/m16 (2026-12-09) and 368,426 on a local build of 2026-12-11; the budget was set at 370,000 over a measured 333,903 on 2026-09-05 (w2/m21) and has not been raised.
  - What loads before hydration (2026-12-11 build, gzip level 9): the entry chunk is 367,677 bytes; the ledger layout adds 101 chunks and 123,802 bytes, the overview 140 chunks and 296,171 bytes, the Files tree 133 chunks and 253,815 bytes. Production's overview HTML (2026-12-14) carries 146 `modulepreload` links, so the chunks arrive in parallel, not in a waterfall; at Fast 3G's 180 KB/s the overview's ~660 KB of JavaScript alone is about 3.7 s of transfer.
  - What could leave the entry (same build; bytes removed from the minified entry through its source map, then gzipped): `features/reports`, `user-settings`, `plaid`, `importer`, `journal`, `ledger-editor` and `bql` together are 58,613 gzip bytes (15.9%). `src/graphql/definitions.ts` is 200 KB minified but only 11,643 gzip bytes (3.2%), so it is not a task here.
  - Not yet available: real-user field data (Search Console Core Web Vitals, GA device mix). The owner was asked for it on 2026-12-13; it can refine the targets, not whether the QA-measured wait exists.
- **Goal linkage:** **A2 — Frictionless onboarding.** A newcomer who opens the public example ledger from a search result or the Gallery on a phone, or opens their own first ledger, can use the page sooner after they see it.
- **Expected outcome:** a reader on a phone-class connection meets disabled controls for seconds less on every ledger page. Two weeks after the dashboard deploy, the owner's GA export shows whether sessions landing on `/ledger/open_ledger/*` open a second page more often than in the 28 days before.
- **Why now:** the initial-JS budget has 0.4% headroom, so the next feature that adds to the entry fails CI or raises the budget, and dashboard-qa filed six findings from this one window between 2026-12-05 and 2026-12-10.
- **Adoption surface:** omitted — the change adds no command, flag, document a user follows, or skill entry, and changes no API, so there is no REST, GraphQL or MCP parity work; only load time changes.

## Out of scope

- The server's wait before the first byte. Unthrottled, the signed-out overview answered in 2.4–3.8 s on 2026-12-14 (balance sheet 1.3–2.0 s, journal 0.6–1.0 s); that is SSR and backend time, not the hydration window, and needs its own record.
- Removing any hydration readiness gate.
- Any API, backend-v2 or ledger service change.
- The production re-measurement, which waits on a dashboard deploy (t010 files it as its own note).

# w5 — General adoption worker queue (worker1)

**Worker:** worker1 — general-purpose adoption worker; accepts the next highest-impact milestone across packages, topics, and A1/A2/A3 rather than owning a permanent specialty. Existing milestones retain their historical order and source.

## Milestones

- [x] **m1** — Ledger sidebar: richer rows, honest states, post-create landing (9 tasks) ← from /pm-brainstorm 2026-08-17
- [x] **m2** — Accessibility pass on /ledger + gallery (8 tasks) ← from /pm-brainstorm 2026-08-17 — sequenced after m1 (both touch `LedgerItem`)

- [x] **m3** — [Install and verify the eight customer ledger skills](./done/m3/README.md) (8 tasks) ← approved `/pm-brainstorm for w5`; materialized 2026-09-12
- [x] **m4** — [Make real MCP agent journeys reproducible](./done/m4/README.md) (9 tasks) — rescoped 2026-09-15 to the hosted MCP endpoint ← promoted core scope of [w2/009](../w2/blocked/009.md); user routed to w5 on 2026-09-12
- [ ] **m5** — [Verify and complete shipped MCP accounting prompts](./blocked/m5/README.md) (9 tasks) — **blocked:** t001–t008 done and Codex measured ([w4/960](../w4/done/960.md)); the 2026-10-31 deployment record includes `d812112f6`, but closeout still needs the live tool description and a fresh categorization preview using the correct id on its first try (reviewed 2026-11-04) ← approved w5 proposal; reconciled with shipped [w2/008](../w2/done/008.md) on 2026-09-13 — depends on m4 closeout

- [x] **m6** — [Authenticate live prices and report refresh failures](./done/m6/README.md) (7 tasks) ← PRFAQ003 launch gaps; requested 2026-09-21
- [x] **m7** — [Expose live-price provenance in ordinary reports](./done/m7/README.md) (6 tasks) ← PRFAQ003 launch gaps; requested 2026-09-21
- [x] **m8** — [Validate and release authenticated CLI live prices](./done/m8/README.md) (7 tasks) ← PRFAQ003 launch gaps; requested 2026-09-21

- [x] **m9** — [Complete a first month through the installed ledger skills](./done/m9/README.md) (8 tasks, ~5h) ← `/pm-brainstorm for w5`, all three proposals approved with `$pm all for w5` on 2026-09-27

- [x] **m10** — [Migrate an export and continue importing without duplicate transfers](./done/m10/README.md) (9 tasks, ~6h) ← `/pm-brainstorm for w5`, both proposals approved with `$pm for both to w5` on 2026-09-28

- [x] **m11** — [Publish the CLI fixes required by the migration journey](./done/m11/README.md) (8 tasks, ~5h) ← `/pm-brainstorm more for w5`, all three proposals approved with `$pm all for w5` on 2026-09-28

- [x] **m12** — [Graduate a CSV workflow into a tested, maintainable importer](./done/m12/README.md) (9 tasks, ~6h) ← `/pm-brainstorm for w5`, both proposals approved with `$pm for all for w5` on 2026-09-28

- [x] **m13** — [Install the ledger skills and reach a first query on native Windows](./done/m13/README.md) (8 tasks, ~5½h) ← `/pm-brainstorm for w5`, both proposals approved with `$pm for all for w5` on 2026-09-28

- [x] **m14** — [Use one form of address per locale in the dashboard](./done/m14/README.md) (8 tasks, ~4h) ← routine dashboard-qa 2026-11-27; dashboard half of [w21/012](../w21/done/012.md)

- [ ] **m15** — [Open a document that `option "documents"` found](./blocked/m15/README.md) (7 tasks, ~2¾h) ← routine dashboard-qa 2026-12-03; follow-up to [w21/738](../w21/done/738.md) — **blocked:** shipped on `main` through `9553de9ee`; the production check (t007) waits on the owner deploying the ledger service, backend-v2 and the dashboard

- [x] **m16** — [Capitalize the dashboard the way each language does, not in English Title Case](./done/m16/README.md) (8 tasks, ~3¾h) ← routine dashboard-qa 2026-12-04; shares the es, nl, ca and de catalogs with m14

- [ ] **m18** — [Release the `bea` fixes made since 0.5.0](./blocked/m18/README.md) (9 tasks, ~4h) ← user request via /pmx, 2026-12-27; user routed to w5 — **blocked:** t001–t004 done, `7dbcac58e` is ready to tag as 0.6.0 (confirmed by the owner 2026-12-28); the owner restores the missing `BEA_TAP_PUSH_KEY` secret and approves the tag and the publish

- [ ] **m19** — [Retire the model proxy that `bea ask` used](./blocked/m19/README.md) (6 tasks, ~2½h) ← follow-up promised when `bea ask` was removed; user request 2026-12-27 — **blocked:** waits for the release in m18, then 30 days and near-zero traffic, or the owner's decision to retire it sooner

- [x] **m20** — [Remove the three legacy REST routes](./done/m20/README.md) (7 tasks, ~2¾h) ← `/pm-brainstorm code deletion and simplification` item 2, 2026-12-28; user routed to w5

## Dropped

- ~~**1605**~~ — Since w5/1495, the Balance Sheet and Income Statement name the accounts they leave out on screen, but their Markdown and Print / Save as PDF exports do not: the exported Balance Sheet is 3,000.00 out of balance and sends the reader to "unclosed earnings, partial filters, valuation or conversion effects, and ledger errors" instead — dropped 2026-12-09: promoted to [w4/m68](../w4/blocked/m68/README.md); [QA report](../w4/blocked/m68/source-w5-1605.md) preserved with the milestone; user routed it to w4 via /pmx.

- ~~**1573**~~ — Printing the Journal or an account register on landscape paper cuts narrations, payees and accounts with "…": A4 landscape prints "Investing 60% of cash in R…", "Liabilities:US:Cha… :Slate" and "Expenses:Fo… :Restaurant", which portrait paper prints in full — dropped 2026-12-09: promoted to [w4/m68](../w4/blocked/m68/README.md); [QA report](../w4/blocked/m68/source-w5-1573.md) preserved with the milestone; user routed it to w4 via /pmx.

- ~~**1610**~~ — On a phone, the Journal's page buttons run past the card from page 3 or 4 on, so **Next** and the last page disappear, and an account page loses **Previous** and page 1 the same way: on page 10 of 19 at 390px the row is 444px wide in a 358px card, and Next can't be tapped — dropped 2026-12-09: promoted to [w4/m69](../w4/done/m69/README.md); [QA report](../w4/done/m69/source-w5-1610.md) preserved with the milestone; user routed it to w4 via /pmx.

- ~~**1611**~~ — On a 320–360px phone, two statement controls are still cut at their card's edge: in German, Russian, Ukrainian, Dutch and Slovak the Balance Sheet, Income Statement and Cash Flow conversion select loses its end and its arrow ("Zu Anschaffungskoste"), and in English the Overview's "Open the balance sheet for this period" loses its first letter (gap in w3-routine/147) — dropped 2026-12-09: promoted to [w4/m69](../w4/done/m69/README.md); [QA report](../w4/done/m69/source-w5-1611.md) preserved with the milestone; user routed it to w4 via /pmx.

- ~~**1344**~~ — Dashboard Activity and profile Recent Activity show English ledger events — dropped 2026-12-08: duplicates [w5/1223](./done/1223.md), shipped in `e6d521834`. Both surfaces translate commits and ledger creation in all 15 locales, isolate the ledger name, and retain unknown activity text. Read-only Chrome checks passed in German, Japanese, Persian, and English. The shipped English creation line uses “Created ledger” to match the profile’s Ledgers heading.

- ~~**1450**~~ — Holdings fails on a zero-cost lot or an all-zero account, and so does every hosted holdings read — dropped 2026-12-06: promoted to [w4/m59](../w4/done/m59/README.md) (t001), with the full report kept as [source-w5-1450.md](../w4/done/m59/source-w5-1450.md); user routed it to w4 via `/pmx`.

- ~~**1477**~~ — A managed price include loses every feed price once two files hold same-day lots, pads or balances — dropped 2026-12-06: promoted to [w4/m59](../w4/done/m59/README.md) (t002), with the full report kept as [source-w5-1477.md](../w4/done/m59/source-w5-1477.md); user routed it to w4 via `/pmx`.

- ~~**1231**~~ — Holdings prices a lot from the ledger's own purchases — dropped 2026-12-06: promoted to [w4/m59](../w4/done/m59/README.md) (t003), with the full report kept as [source-w5-1231.md](../w4/done/m59/source-w5-1231.md); user routed it to w4 via `/pmx`.

- ~~**1473**~~ — Comma-decimal languages book an ambiguous `1.234` as 1.234 — dropped 2026-12-06: promoted to [w4/m60](../w4/done/m60/README.md) (t001), with the full report kept as [source-w5-1473.md](../w4/done/m60/source-w5-1473.md); user routed it to w4 via `/pmx`.

- ~~**1300**~~ — New Entry silently drops an amount typed on a row with no account — dropped 2026-12-06: promoted to [w4/m60](../w4/done/m60/README.md) (t002), with the full report kept as [source-w5-1300.md](../w4/done/m60/source-w5-1300.md); user routed it to w4 via `/pmx`.

- ~~**1276**~~ — A refused Smart Import throws away the file and every account choice — dropped 2026-12-06: promoted to [w4/m61](../w4/done/m61/README.md) (t001), with the full report kept as [source-w5-1276.md](../w4/done/m61/source-w5-1276.md); user routed it to w4 via `/pmx`.

- ~~**1311**~~ — Leaving Smart Import throws away the whole import without asking — dropped 2026-12-06: promoted to [w4/m61](../w4/done/m61/README.md) (t002), with the full report kept as [source-w5-1311.md](../w4/done/m61/source-w5-1311.md); user routed it to w4 via `/pmx`.

- ~~**032**~~ — Catalog search `private` filter validated but inert — dropped 2026-10-02: the finding reads an include flag as an only filter. The upstream search takes `private` (include private ledgers the caller can see, on by default) and `is_private` (only private ones) as separate parameters, and the three transcripts — `private=true`, `private=false`, no filter — are each consistent with that. Mapping `private` onto `is_private`, or rejecting it, would break a working parameter. Re-file as a documentation note if the two names prove confusing in practice.
- ~~**044**~~ — Mistyped list cursor returns -32603 with a raw Zod dump — dropped 2026-10-02: a numeric `cursor` or a `tools/call` with no `name` is a malformed protocol envelope that no conforming MCP client sends, and the MCP SDK's dispatcher refuses it before any handler of ours runs. Re-coding it means overriding the SDK's own request validation for every list method, for an input only a hand-written probe produces.
- ~~**049**~~ — Responses without `Origin` carry an empty `Access-Control-Allow-Origin` — dropped 2026-10-02: no caller can observe a difference. A request with no `Origin` is not a cross-origin browser request, an empty allow-origin grants nothing, and non-browser clients ignore the header.
- ~~**050**~~ — PUT/PATCH get the router's plain-text 405 — dropped 2026-10-02: PUT and PATCH are not MCP transport methods and no client sends them; the router's standard 405 is already a correct refusal. The in-band, authenticated 405 that ADR007 D9 asks for covers GET and DELETE, the two methods the transport defines.
- ~~**052**~~ — Missing rename source refused BAD_USER_INPUT, not NOT_FOUND — dropped 2026-10-02: the note records the throw as deliberate and offers "or document the category" as a fix. Its sibling for comparison gets NOT_FOUND only by accident of wording (see [036](./done/036.md)), and the one real question — which code a missing file should carry on the edit and rename paths — is already in [051](./done/051.md).
- ~~**466**~~ — SIGTERM/SIGHUP to `treeify`/`doctor`/`example` leaves the upstream child running — dropped 2026-10-15: duplicates open [437](./done/437.md), which covers the same `capture_native` gap for `example`, `treeify` and doctor captures, plus cloud `git clone` and `upgrade`; the work stays tracked there.

- ~~**1411**~~ — Bank Sync's AI Fill erases picks, fills low-confidence guesses and pairs suggestions with rows by position — dropped 2026-12-06: promoted to [w4/m62](../w4/done/m62/README.md) (t001, t003), with the full report kept as [source-w5-1411.md](../w4/done/m62/source-w5-1411.md); user routed it to w4 via `/pmx`.

- ~~**1447**~~ — Bank Sync's AI calls skip the plan's AI allowance and send every staged row in one prompt — dropped 2026-12-06: promoted to [w4/m62](../w4/done/m62/README.md) (t002), with the full report kept as [source-w5-1447.md](../w4/done/m62/source-w5-1447.md); user routed it to w4 via `/pmx`.

- ~~**1412**~~ — Bank Sync's Submit and Delete throw away the server's reason and leave the table editable while writing — dropped 2026-12-06: promoted to [w4/m62](../w4/done/m62/README.md) (t004), with the full report kept as [source-w5-1412.md](../w4/done/m62/source-w5-1412.md); user routed it to w4 via `/pmx`.

- ~~**1288**~~ — Cash Flow leaves out cash held in an account that has a sub-account — dropped 2026-12-06: promoted to [w4/m63](../w4/done/m63/README.md) (t001), with the full report kept as [source-w5-1288.md](../w4/done/m63/source-w5-1288.md); user routed it to w4 via `/pmx`.

- ~~**1289**~~ — Overview's Cash Flow diagram ignores `cash-flow-role: "investing"` under a cash-named parent — dropped 2026-12-06: promoted to [w4/m63](../w4/done/m63/README.md) (t002), with the full report kept as [source-w5-1289.md](../w4/done/m63/source-w5-1289.md); user routed it to w4 via `/pmx`.

- ~~**1280**~~ — Overview reads `FY2025` as calendar 2025 whatever the ledger's `fiscal-year-end` — dropped 2026-12-06: promoted to [w4/m63](../w4/done/m63/README.md) (t003), with the full report kept as [source-w5-1280.md](../w4/done/m63/source-w5-1280.md); user routed it to w4 via `/pmx`.

- ~~**1322**~~ — With a relative day or week filter, Overview's diagram and "View all" cover the whole month — dropped 2026-12-06: promoted to [w4/m63](../w4/done/m63/README.md) (t004), with the full report kept as [source-w5-1322.md](../w4/done/m63/source-w5-1322.md); user routed it to w4 via `/pmx`.

- ~~**1405**~~ — At 1280px the Balance Sheet cuts its main amount column in half — dropped 2026-12-06: promoted to [w4/m64](../w4/blocked/m64/README.md) (t001), with the full report kept as [source-w5-1405.md](../w4/blocked/m64/source-w5-1405.md); user routed it to w4 via `/pmx`.

- ~~**1283**~~ — A hierarchy chart goes blank when its section nets to the opposite sign — dropped 2026-12-06: promoted to [w4/m64](../w4/blocked/m64/README.md) (t002), with the full report kept as [source-w5-1283.md](../w4/blocked/m64/source-w5-1283.md); user routed it to w4 via `/pmx`.

- ~~**1284**~~ — Hierarchy charts leave out money posted to an account that has sub-accounts — dropped 2026-12-06: promoted to [w4/m64](../w4/blocked/m64/README.md) (t002), with the full report kept as [source-w5-1284.md](../w4/blocked/m64/source-w5-1284.md); user routed it to w4 via `/pmx`.

- ~~**1285**~~ — Hierarchy chart tooltips round every amount to two decimals — dropped 2026-12-06: promoted to [w4/m64](../w4/blocked/m64/README.md) (t003), with the full report kept as [source-w5-1285.md](../w4/blocked/m64/source-w5-1285.md); user routed it to w4 via `/pmx`.

- ~~**1286**~~ — Hierarchy charts say "No Data Available" when a section has money but none in the main currency — dropped 2026-12-06: promoted to [w4/m64](../w4/blocked/m64/README.md) (t003), with the full report kept as [source-w5-1286.md](../w4/blocked/m64/source-w5-1286.md); user routed it to w4 via `/pmx`.

- ~~**1481**~~ — Smart Import reads only `YYYY-MM-DD` dates — dropped 2026-12-07: promoted to [w4/m65](../w4/done/m65/README.md) (t001), with the full report kept as [source-w5-1481.md](../w4/done/m65/source-w5-1481.md); user routed it to w4 via `/pmx`.

- ~~**1446**~~ — Smart Import refuses a bank CSV with any column beyond Date, Payee, Description and Amount — dropped 2026-12-07: promoted to [w4/m65](../w4/done/m65/README.md) (t002), with the full report kept as [source-w5-1446.md](../w4/done/m65/source-w5-1446.md); user routed it to w4 via `/pmx`.

- ~~**1480**~~ — Smart Import takes any image type and answers a refused format with "try again" — dropped 2026-12-07: promoted to [w4/m65](../w4/done/m65/README.md) (t003), with the full report kept as [source-w5-1480.md](../w4/done/m65/source-w5-1480.md); user routed it to w4 via `/pmx`.

- ~~**1313**~~ — After a too-large refusal, choosing the fixed file again does nothing — dropped 2026-12-07: promoted to [w4/m65](../w4/done/m65/README.md) (t003), with the full report kept as [source-w5-1313.md](../w4/done/m65/source-w5-1313.md); user routed it to w4 via `/pmx`.

- ~~**1292**~~ — Exporting the Journal again can save the old file — dropped 2026-12-07: promoted to [w4/m66](../w4/done/m66/README.md) (t001), with the full report kept as [source-w5-1292.md](../w4/done/m66/source-w5-1292.md); user routed it to w4 via `/pmx`.

- ~~**1301**~~ — Saving one New Entry tab throws away another tab's draft — dropped 2026-12-07: promoted to [w4/m66](../w4/done/m66/README.md) (t002), with the full report kept as [source-w5-1301.md](../w4/done/m66/source-w5-1301.md); user routed it to w4 via `/pmx`.

- ~~**1396**~~ — Editing a file deleted in another tab loses the edit or leads nowhere — dropped 2026-12-07: promoted to [w4/m66](../w4/done/m66/README.md) (t003), with the full report kept as [source-w5-1396.md](../w4/done/m66/source-w5-1396.md); user routed it to w4 via `/pmx`.

- ~~**1397**~~ — Deleting an entry that changed elsewhere says only "could not be found" — dropped 2026-12-07: promoted to [w4/m66](../w4/done/m66/README.md) (t004), with the full report kept as [source-w5-1397.md](../w4/done/m66/source-w5-1397.md); user routed it to w4 via `/pmx`.

- ~~**1441**~~ — An ended session throws away what was typed on Query, Ledger Settings, Ask and Upload Files — dropped 2026-12-07: promoted to [w4/m66](../w4/done/m66/README.md) (t005), with the full report kept as [source-w5-1441.md](../w4/done/m66/source-w5-1441.md); user routed it to w4 via `/pmx`.

- ~~**1324**~~ — Pressing Enter while writing a query replaces what you typed — dropped 2026-12-07: promoted to [w4/m67](../w4/done/m67/README.md) (t001), with the full report kept as [source-w5-1324.md](../w4/done/m67/source-w5-1324.md); user routed it to w4 via `/pmx`.

- ~~**1325**~~ — Tab can't leave the Query editor — dropped 2026-12-07: promoted to [w4/m67](../w4/done/m67/README.md) (t002), with the full report kept as [source-w5-1325.md](../w4/done/m67/source-w5-1325.md); user routed it to w4 via `/pmx`.

- ~~**1431**~~ — A long BQL query's link fails to reload with HTTP 431 — dropped 2026-12-07: promoted to [w4/m67](../w4/done/m67/README.md) (t003), with the full report kept as [source-w5-1431.md](../w4/done/m67/source-w5-1431.md); user routed it to w4 via `/pmx`.

- ~~**1444**~~ — Copying Query results into a spreadsheet stacks every value in one column — dropped 2026-12-07: promoted to [w4/m67](../w4/done/m67/README.md) (t004), with the full report kept as [source-w5-1444.md](../w4/done/m67/source-w5-1444.md); user routed it to w4 via `/pmx`.

- ~~**1380**~~ — The dashboard drops the fix hint the ledger gives with an error — dropped 2026-12-08: promoted to [w0/m12](../w0/done/m12/README.md) (t002), with the full report kept as [source-w5-1380.md](../w0/done/m12/source-w5-1380.md); user routed it to w0 via `/pmx`.

- ~~**1415**~~ — New Entry → Balance refuses a statement's closing balance under the statement's own date and never says why — dropped 2026-12-08: promoted to [w0/m12](../w0/done/m12/README.md) (t001), with the full report kept as [source-w5-1415.md](../w0/done/m12/source-w5-1415.md); user routed it to w0 via `/pmx`.

- ~~**1475**~~ — New Entry keeps the ledger's currency on a posting whose account the ledger opened for one other currency — dropped 2026-12-08: promoted to [w0/m13](../w0/done/m13/README.md) (t002), with the full report kept as [source-w5-1475.md](../w0/done/m13/source-w5-1475.md); user routed it to w0 via `/pmx`.

## Inbox




















































































































The 27 findings from the MCP QA auth sweep against the hosted endpoint (023–054, less the five under [Dropped](#dropped)) were fixed in `backend-cluster/backend-v2` and closed on 2026-10-02 and 2026-10-03; each note under [`done/`](./done/) records what shipped and in which commit. None has been re-observed against the hosted endpoint yet — the fixes reach it with the next backend deploy.






## Blocked inbox

- [1120 — Validate ordinary added transactions once before committing](./blocked/1120.md) — owner decision needed: retain original-state reads for unknown custom plugins, or explicitly change their currency-completion semantics. Unsafe optimistic candidate isolated in named stash (2026-11-05).


- [431 — Reduce balance/price/pad pre-reads while preserving their checks](./blocked/431.md) — remaining maintainer decision: preserve current behavior through shared-validation refactoring or explicitly choose semantic changes. The approved transaction work is tracked separately in [1120](./blocked/1120.md), now awaiting the custom-plugin completion contract (2026-11-05).
- [015 — Decide the supported way to give a custom importer a third-party dependency](./blocked/015.md) — blocked on the CLI product owner's choice of the supported environment; the new work does not depend on this decision.

## Execution notes

**Approved sequence:** m12 → m13. m12 completed on 2026-09-29 with both installed-agent journeys on published bea 0.3.1; its guide, independent checkpoints, header repair, and sandbox-cache correction are shipped. m13 was parked until a native Windows host was accessible, unblocked on 2026-10-28, and implemented the same day (both native agents verified); it closed on 2026-11-01 once CI (skills) passed on GitHub runners (run 41296566808). Neither milestone changes blocked m5 or 015.

Blocked milestones live under `blocked/` with their reason and unblock condition in a `## Blocked` section; they keep their task IDs and return to `wN/mN/` when work can resume.

As of 2026-09-29, m10, m11, m12 and inbox 019–022 are complete. `beancount-io` 0.3.1 (tag `cli-v0.3.1`) is published to PyPI and Homebrew, and the migration journey passed on it in both clients. m9 and inbox 016–018 are complete. m5 and 015 retain their recorded external unblock conditions. w5 remains a general-purpose adoption queue.

The earlier sequence was m3 → m4 → m5. Real-client MCP journeys run against the hosted endpoint, not a duplicate stack. m3 and m4 have no dependency on each other; m5/t001 depends on m4/t009. The customer skill installation work in m3 builds on w1/m21's completed accounting-engine integration. The larger Plaid sandbox journey remains an explicit deferred follow-up in w2/009. m5 verifies and repairs the four prompts already shipped by w2/008; it does not recreate their registration or bodies.

Authenticated CLI live-price milestones m6 → m7 → m8 completed with CLI 0.3.0 on 2026-09-21. The existing m5 blocker remains independent.

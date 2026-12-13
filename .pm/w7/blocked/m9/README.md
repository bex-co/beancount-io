# w7 · m9 — Launch: end-to-end store tests, the end of the mobile waivers, and the store release

**Worker:** worker1 **Goal:** both stores approve and publish an app version that sells the plans, with one set of limits on every client **Status:** blocked (t001 to t004 and t011 to t014 done; t015 partly run, its steps 1, 2, and 4 wait on the owner; t005 to t010 wait on it)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | End-to-end runs that need no store device — **DONE** | 2h | w7/m8/t013, w7/m5/t008, w7/m6/t010, w7/m2/t008 |
| t011 | Store purchase runs on the owner's devices — **DONE** | 1h30m | t001 |
| t012 | End-to-end runs that need store and Stripe credentials — **DONE** | 2h | t001 |
| t013 | Say that an App Store downgrade starts at the next renewal — **DONE** | 45m | t011 |
| t014 | Name the cycle in a scheduled store plan change, in the app and on the Web — **DONE** | 1h | t011 |
| t015 | Device re-runs after t013 and t014, and the store cases t011 could not run | 1h | t013, t014 |
| t002 | End the mobile plan exemptions — **DONE** | 1h | t001, w7/m2/t001 |
| t003 | Website and Help Center pages honor the app marker — **DONE** | 30m | w7/m6/t006 |
| t004 | Store listings and review notes — **DONE** | 1h | t001 |
| t005 | Release both apps with the in-app purchases | 2h | t002, t003, t004, t011, t012, t013, t014, t015 |
| t006 | Mark ADR 001 done | 20m | t005 |
| t007 | Adoption surface | 30m | t006 |
| t008 | Simplify | 30m | t007 |
| t009 | Test coverage | 1h | t007 |
| t010 | Closeout | 15m | t008, t009 |

**Unblocked 2026-12-11** — t001's prerequisites are closed: w7/m2, m5, m6 (closed today), and m8. The owner asked for the launch work to proceed without them, so the store purchases that need their devices moved from t001 to the new t011, and t001, t002, and t004 can run now. The definition of done now follows ADR 001 D1, as w7/m8's did: each store sells its own catalog.

## Blocked

**Blocked 2026-12-13, after t015 partly ran.** On 2026-12-12, t015's step 3 ran: the owner moved the sandbox tester from Growth monthly to Premium yearly through Apple's subscription sheet, Apple applied the change at the 23:31:59 renewal, the hourly reconciliation brought the local stack to Premium yearly at 23:41, and the Web's Billing tab read "Premium · Yearly · Renews on Dec 13, 2026" (ADR 001's Testing section). The change could not be seen before the renewal, because the local stack was down then and receives no store notifications; step 2's re-run shows a scheduled store change before its renewal. Steps 1, 2, and 4 did not run. The Mac's screen locked, which closes iPhone Mirroring, and the owner was away before the code for the run account's sign-up was read, so it expired and no production account exists. t005, the store release, depends on t015, and t006 to t010 follow t005, so every open task waits. The development builds on both phones need no rebuild: nothing native has changed since t011 built them, and they load t013's and t014's code from the development server.

**Unblock:** the owner unlocks the Mac and keeps it unlocked for one session; connects iPhone Mirroring, with the iPhone signed in to the Sandbox Apple Account and left untouched while mirrored; connects the Android phone by USB, unlocked, with the license-tester account; and is available to read a new verification email for the run account and relay its code within its 10 minutes. Who can clear it: the owner. Then t015 runs steps 1, 2, and 4, and t005 releases.

*Earlier, for the record:* **Milestone unblocked 2026-12-12** — t015's condition holds: t013 and t014 landed (`7fdcbac48`), and at 23:30 PST the owner was at the Mac with the iPhone, signed in to a Sandbox Apple Account, and the Android phone, with the license-tester account, typed the sandbox password at Apple's subscription sheet, and relays the sign-up code for an account made for the run on production. t015 runs now; t005 to t010 still follow it. *Its block, for the record:* **Blocked 2026-12-12, after t013 and t014 landed** (`7fdcbac48`). Every open task waited on t015, which needed the owner and the owner's two phones: the iPhone, with a Sandbox Apple Account, to re-run t013's downgrade and t014's cycle change, and to run the tier downgrade through Apple's subscription sheet, where the owner types the sandbox password because iPhone Mirroring cannot; and the Android phone, with the license-tester account, to run the Google Play purchase interrupted by app termination on production, which needs an account made for the run there. *Its unblock condition was:* the owner makes both phones available for one session, types the sandbox password at Apple's subscription sheet, and provides an account made for the run on production, or an inbox the worker can read for its sign-up code. Who could clear it: the owner.

*Earlier, for the record:* **Milestone unblocked 2026-12-12** — t011's device runs closed, and the fixes they call for, t013 and t014, need neither a device nor the owner, so the milestone left `blocked/`. Only t015 is blocked, below. *Its block, for the record:* **Blocked 2026-12-11, updated 2026-12-12.** t001, t002, and t004 landed (`43f96d949`, `0c480e3d9`, `b5abe483a`), and t012 closed on 2026-12-12 after its fixes landed (`a065eb12b`, `5da107627`). Every task left waits on t011, which needs the owner's devices, listed below. **Unblock:** t011's condition below holds; then t005 releases. Who can clear it: the owner. *Update 2026-12-12:* t011 ran and closed, and its failures became t013 and t014, which need no device.

**Deploy order, from t002.** Production keeps the app's plan exemptions until `MOBILE_PLAN_LIMITS=true` is set on the backend. Set it only once t005's release is live in both stores, never before (t005 step 4; `backend-cluster/backend-v2/README.md`; ADR 001 D2). There is no grace period.

**Done meanwhile.** The end-to-end runs that need no device or credentials passed on a local stack, after a fix to the dashboard's Delete Account warning (t001; ADR 001's Testing section). The end of the exemptions is built behind that switch (t002). The listings, App Review notes, and release notes are written (t004; `mobile/docs/app-store-localization.md`). The end-to-end runs that need store and Stripe credentials passed on a local stack with Stripe in test mode, after fixes to a Checkout deferred to a store plan's end, to cancelling a plan that waits for one, and to the Billing tab beside a store plan (t012; ADR 001's Testing section). One t012 case was not run, a Google Play deletion that cancels a renewing purchase, because no license tester's purchase was active; it moved to t011.

### Blocked tasks

- **t015 blocked again 2026-12-13, after step 3 ran** — steps 1, 2, and 4 wait on the owner; see the milestone's block above and ADR 001's Testing section. *Unblocked 2026-12-12:* the owner was at the phones, as its condition asked, and the device runs started. *Its block, for the record:* **Blocked 2026-12-12, updated the same day** — t013 and t014 landed (`7fdcbac48`), so only the owner's part of the condition below remains. When it runs, step 1 also checks what the app says if Apple answers a downgrade with "You're currently subscribed to this" and schedules nothing (t013's outcome). *The block as first written:* it re-runs t011's two failures on the owner's devices once t013 and t014 land, and runs two cases t011 could not. A tier downgrade on iOS goes through Apple's subscription sheet, whose sandbox password prompt iPhone Mirroring cannot type into. The Play purchase interrupted by app termination must run on production, because only production receives Google's notifications, and that needs an account made for the run there, whose sign-up sends a code by email. *Its unblock condition was:* t013 and t014 have landed, and the owner makes the iPhone, with a Sandbox Apple Account, and the Android phone, with the license-tester account, available for one session, types the sandbox password at Apple's subscription sheet, and provides an account made for the run on production or an inbox the worker can read for its sign-up code. Who can clear it: the owner, after t013 and t014, which any worker can do.
- **t011 done 2026-12-12** — the device runs passed but for two failures, filed as t013 and t014, and two cases not run, moved to t015; see [its outcome](./done/t011.md#outcome) and ADR 001's Testing section. *Unblocked 2026-12-12:* the owner made the iPhone 15, signed in to a Sandbox Apple Account, and the Android phone, unlocked with the license-tester account, available for one session. *Its unblock condition was:* the owner makes their iPhone, with a Sandbox Apple Account, and their Android phone, unlocked, with the license-tester account, available for one session. Who could clear it: the owner.
- **t012 done 2026-12-12** — every case ran but the Google Play cancellation on deletion, which moved to t011; see [its outcome](./done/t012.md#outcome). *Unblocked 2026-12-11:* the owner put the Google Play service-account key and the App Store Server API key in the repository's gitignored root environment for the local stack, and chose Stripe test mode through the Stripe CLI over pasted keys. A deletion may cancel only a license tester's test purchase, never a real one, and is recorded as not run if none is active. Where Google's push cannot reach a local endpoint, the notification handler may be exercised another honest way, saying what was and was not covered. *Its block, for the record:* a local stack had no Google Play service account, no App Store Server API key, no way to receive Google's signed notification pushes, and no Stripe test keys, so the Google Play cases, the notification and reconciliation cases, the cross-source duplicate, deletion with Stripe, and the Stripe journeys of D15 could not run.

**t003 closed 2026-12-11** — the owner accepted the website's landed app-marker change as done and took the website's deploy outside this milestone, so the production check is waived. Its block, for the record: On 2026-12-11, the website's maintainer landed the change: with `beancount_app=1`, or the marker remembered in the tab, the site hides pricing, purchase, checkout, and Stripe links. In a marked tab, `/pricing` says the page is not available in the app. A local production build passed on every page the app opens. The website's deploy then timed out three times on its hosting, which had already failed the same way on 2026-12-05 and 2026-12-07, so production still shows the Pricing link. **Unblock:** the website's deploy goes live, and each page the app opens is checked in production. Who can clear it: the owner, on the website's hosting.

History: *Blocked 2026-11-01:* nothing here can start yet. - **t003 needs the website's maintainer.** The website and Help Center are not in this repository. *its unblock condition was:* the maintainer hides pricing and purchase links when a page carries `beancount_app=1`, the contract in `dashboard/src/common/lib/app-session.ts`, then each page is checked on the simulator. - **t001 needs m2, m5, m6, and m8 closed,** and t002, t004 to t010 follow it.

## Definition of done

- The end-to-end list passes on both platforms against a non-production backend.
- Every client gets the same plan limits, apart from the owner's decided grace period.
- Both stores have published a version that sells the plans its catalog lists (ADR 001 D1: five on Google Play; five on the App Store, plus Organization yearly once w7/008 clears), and ADR 001 says Done.
- `yarn format:check` and `yarn test` (lint, typecheck, unit tests) from `mobile/` pass, with the backend gates.

## Source + Goal linkage

- **Source:** [ADR 001](../../../../docs/adrs/ADR001-mobile-billing.md) (revised 2026-10-25), sequenced by `/pm for implementing ADR001 across all places` on 2026-11-01. Covers D2, Rollout steps 4 and 5, Testing Strategy, and the release gates.
- **Goal linkage:** A3 (community & distribution). App Review rejected iOS 1.20261002.50 under guideline 3.1.1: Web plans unlock features in the app, which sells nothing. Until both apps sell the beancount.io plans through their stores, no iOS release can ship, which freezes the app as a distribution channel and keeps Android behind the same release train.
- **Expected outcome:** iOS releases ship again, and both stores sell the same plans as the Web.
- **Why now:** it is the last step, and the release gates require these end-to-end runs before production.
- **Adoption surface:** included, because store listings and the app's free claim change for every reader.

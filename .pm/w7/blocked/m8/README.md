# w7 · m8 — The apps sell and restore the plans through the App Store and Google Play

**Worker:** worker1 **Goal:** a signed-in user can buy, change, restore, and manage any self-serve plan in either app, and the plan applies everywhere at once **Status:** blocked (t002, t003 done; t001 waits on the owner's two steps, t004 onward on m3 and m4)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Add expo-iap | 45m | — |
| t002 | Per-provider purchase switch — **DONE** | 45m | — |
| t003 | Plan sheet — **DONE** | 2h | t001, t002, w7/m7/t001 |
| t004 | iOS purchase flow | 1h30m | t003, w7/m3/t003 |
| t005 | Android purchase flow | 1h30m | t003, w7/m4/t002 |
| t006 | Restore and another account's purchase | 45m | t004, t005 |
| t007 | Limit refusals open the plan sheet | 45m | t003, t004, t005, w7/m7/t002 |
| t008 | Store messages: billing problems and price increases | 45m | t004, t005 |
| t009 | Translations and visual checks | 1h | t006, t007, t008 |
| t010 | Adoption surface | 30m | t009 |
| t011 | Simplify | 30m | t010 |
| t012 | Test coverage | 1h | t010 |
| t013 | Closeout | 15m | t011, t012 |

**Unblocked 2026-11-01** — the owner approved `expo-iap`, so t001 can start, and t002 and t003 follow it. t002's switch and t003's buttons land together: the switch belongs in `readFeatureFlags`, with its response schema, and must not refuse `confirmStorePurchase`, so restores keep working. t004 to t006, t008, and t009 still need m3 or m4, and t010 to t013 follow them.

**Unblocked 2026-12-09** — t003 needs t001's landed code, not t001's owner steps. `expo-iap` 6.7.2, its config plugin, and the store product fetch have been on `main` since `7acf831fc`, which satisfies t003's dependency on t001. t002 and t003 are `todo` and land together. t001 stays `status: blocked` until the owner runs the two steps below.

**t002 and t003 done 2026-12-09.** The public configuration reports a purchase switch per store: `appStorePurchase` and `googlePlayPurchase`, set by `APP_STORE_PURCHASE` and `GOOGLE_PLAY_PURCHASE`. Both are off by default and always off with `SELF_HOST`, so production sells nothing until launch (m9) turns them on. The plan screen in Settings now holds the plan sheet (`mobile/src/screens/plan-screen/plan-sheet/`). It shows:

- the plans D5 and D14 allow, at the store's prices, with the pricing page's rows and the 3.1.2 renewal terms in all 13 locales;
- Terms and Privacy links;
- for a subscriber of the app's own store, Manage subscription and, on iOS, Request a refund.

The offers have no Subscribe button yet, and the sheet has no Restore Purchases yet. Both act through `confirmStorePurchase`: t004 and t005 pass the purchase action to the sheet, and t006 adds Restore. See [t003](./done/t003.md#outcome).

## Blocked

**Blocked 2026-12-09** — t002 and t003 landed in `b7630cf68` (see above), and no other task can proceed. t001's code landed in `7acf831fc`: `expo-iap` 6.7.2 with its config plugin, `com.android.vending.BILLING` in `mobile/app.json`, an `internal` submit profile in `mobile/eas.json` on Play's internal testing track, and a development-only harness at `beancount:///store-purchase-harness` (`mobile/src/screens/store-purchase-harness-screen/`). A release build redirects that route to the tabs. On the iPhone 17e simulator the rebuilt client lists five products at their store prices; StoreKit does not return Organization yearly until [w7/008](../008.md). What is left of t001 needs the owner's iPhone, sandbox account, and store access.

- **t001 — two steps only the owner can run.**
  1. *Sandbox purchase on a physical iPhone.* On a Mac with `main` checked out: `cd mobile && yarn install --frozen-lockfile`, connect the iPhone with Developer Mode on, then `npx expo run:ios --device` and pick it. Sign in to the app with the account that should own the test purchase. On the phone, open `beancount:///store-purchase-harness` (type it in Safari, then Open). Tap a priced plan and confirm with a Sandbox Apple Account (App Store Connect → Users and Access → Sandbox). The purchase appears under the products with `environment: Sandbox` and `appAccountToken: true`. Tap Copy and give the signed transaction to the m3/t002 worker privately: never in the board, a commit, or a log. The harness does not finish the transaction.
  2. *Android build on Play's internal testing track.* **Upload done 2026-12-10, with the owner's go-ahead:** `npx eas-cli@16 build --platform android --profile production --auto-submit-with-profile internal --non-interactive` built version 1.20261002.50, version code 47 (EAS build `7a49b27a`), with the remote Android credentials, and EAS submitted it to the internal testing track with release status completed. The bundle's base manifest declares `com.android.vending.BILLING`, checked in the downloaded `.aab`. No `yarn bump` ran and nothing went to the production track. **Still open (owner, signed in to Play Console):** check that Monetize → Subscriptions now offers subscription creation, which m2/t003 needs. No signed-in console browser was available on the worker host.

  **Unblock:** the owner reports both: a sandbox purchase made in the harness on a physical iPhone, its signed transaction handed to the m3/t002 worker privately, and Play Console offering subscription creation now that the billing-permission build is on the internal testing track. Then t001 closes, and m3/t002 and m2/t003 can proceed.
- **t004 waits on m3/t003**, the backend's App Store purchase confirmation. m3 itself waits on t001's step 1, the Apple-signed sandbox purchase.
- **t005 waits on m4/t002**, the backend's Google Play purchase confirmation. m4 waits on m3/t002 and m2/t003, and m2/t003 waits on t001's step 2.
- **t006 and t008 follow t004 and t005**, and t009 follows t006 to t008. t010 to t013 follow t009.
- **t007 now also follows t004 and t005.** Its listed dependencies, t003 and m7/t002, are done, and m7/t002 left the hook in the refusals. But t007's D15 overlap warning has to come before a purchase action, and only t004 and t005 add one. Without that action, a refusal that opened the sheet would show plans it cannot sell. The milestone's path does not get longer, because t009 already waits on t006, which needs t004 and t005.

**Unblock:** the milestone, when either of these happens:

- the owner reports t001's two steps, so t001 can close;
- m3/t003 is done, so t004 can start.

Who can clear it: the owner for t001 and the Play Console setup (m2/t003), then the m3 and m4 workers.

History: blocked 2026-11-02 on t001's product fetch, with t002 waiting on t003. *Checked 2026-11-08:* the App Store products existed, five of them priced. *Partly unblocked 2026-12-09:* that condition was circular, because Play Console cannot hold subscriptions until an uploaded build declares the billing permission, so t001 builds the module, the harness, and an internal-track Android build, and the Play product fetch moved to t005. *Unblocked 2026-12-09:* t002 and t003 proceed on t001's landed code; t001's owner steps stay open. *Re-blocked 2026-12-09:* t002 and t003 landed in `b7630cf68`; t001 and t004 onward wait as listed above, and t007 now follows t004 and t005. *Updated 2026-12-10:* the internal-track Android upload in t001's step 2 is done (version code 47); the Play Console check and step 1's iPhone purchase remain.

## Definition of done

- In sandbox and with license testers, each of the six plans can be bought, changed, restored, and managed in its app, and the plan applies on the Web at once.
- Purchase is offered only where D14 allows, and the per-provider switch stops it.
- No transaction is finished before the backend accepts it.
- `yarn format:check` and `yarn test` (lint, typecheck, unit tests) from `mobile/` pass, with simulator screenshots in both themes.

## Source + Goal linkage

- **Source:** [ADR 001](../../../../docs/adrs/ADR001-mobile-billing.md) (revised 2026-10-25), sequenced by `/pm for implementing ADR001 across all places` on 2026-11-01. Covers D6, D7 (clients), D9, D14 (purchase surface), and D15.
- **Goal linkage:** A3 (community & distribution). App Review rejected iOS 1.20261002.50 under guideline 3.1.1: Web plans unlock features in the app, which sells nothing. Until both apps sell the beancount.io plans through their stores, no iOS release can ship, which freezes the app as a distribution channel and keeps Android behind the same release train.
- **Expected outcome:** the apps sell every self-serve plan on the pricing page, which guideline 3.1.3(b) requires before Web plans may unlock the app.
- **Why now:** it needs m3, m4, and m7; it is the change App Review asked for.
- **Adoption surface:** included, because purchase is the most user-facing change in the ADR.

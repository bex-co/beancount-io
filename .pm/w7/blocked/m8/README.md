# w7 · m8 — The apps sell and restore the plans through the App Store and Google Play

**Worker:** worker1 **Goal:** a signed-in user can buy, change, restore, and manage any self-serve plan in either app, and the plan applies everywhere at once **Status:** blocked (t001's code landed; it waits on the owner's device and store steps)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Add expo-iap | 45m | — |
| t002 | Per-provider purchase switch | 45m | — |
| t003 | Plan sheet | 2h | t001, t002, w7/m7/t001 |
| t004 | iOS purchase flow | 1h30m | t003, w7/m3/t003 |
| t005 | Android purchase flow | 1h30m | t003, w7/m4/t002 |
| t006 | Restore and another account's purchase | 45m | t004, t005 |
| t007 | Limit refusals open the plan sheet | 45m | t003, w7/m7/t002 |
| t008 | Store messages: billing problems and price increases | 45m | t004, t005 |
| t009 | Translations and visual checks | 1h | t006, t007, t008 |
| t010 | Adoption surface | 30m | t009 |
| t011 | Simplify | 30m | t010 |
| t012 | Test coverage | 1h | t010 |
| t013 | Closeout | 15m | t011, t012 |

**Unblocked 2026-11-01** — the owner approved `expo-iap`, so t001 can start, and t002 and t003 follow it. t002's switch and t003's buttons land together: the switch belongs in `readFeatureFlags`, with its response schema, and must not refuse `confirmStorePurchase`, so restores keep working. t004 to t006, t008, and t009 still need m3 or m4, and t010 to t013 follow them.

## Blocked

**Blocked 2026-12-09** — t001's code landed in `7acf831fc`: `expo-iap` 6.7.2 with its config plugin, `com.android.vending.BILLING` in `mobile/app.json`, an `internal` submit profile in `mobile/eas.json` on Play's internal testing track, and a development-only harness at `beancount:///store-purchase-harness` (`mobile/src/screens/store-purchase-harness-screen/`). A release build redirects that route to the tabs. On the iPhone 17e simulator the rebuilt client lists five products at their store prices; StoreKit does not return Organization yearly until [w7/008](../008.md). What is left of t001 needs the owner's iPhone, sandbox account, and store access, and every other task waits on t001, m3, or m4.

- **t001 — two steps only the owner can run.**
  1. *Sandbox purchase on a physical iPhone.* On a Mac with `main` checked out: `cd mobile && yarn install --frozen-lockfile`, connect the iPhone with Developer Mode on, then `npx expo run:ios --device` and pick it. Sign in to the app with the account that should own the test purchase. On the phone, open `beancount:///store-purchase-harness` (type it in Safari, then Open). Tap a priced plan and confirm with a Sandbox Apple Account (App Store Connect → Users and Access → Sandbox). The purchase appears under the products with `environment: Sandbox` and `appAccountToken: true`. Tap Copy and give the signed transaction to the m3/t002 worker privately: never in the board, a commit, or a log. The harness does not finish the transaction.
  2. *Android build on Play's internal testing track.* With EAS access: `cd mobile && npx eas-cli@16 build --platform android --profile production --auto-submit-with-profile internal`. Do not run `yarn bump` or submit with the `production` profile: a version bump on `main` is the store release. Then check that Play Console → Monetize → Subscriptions offers subscription creation, which m2/t003 needs.

  **Unblock:** the owner reports both: a sandbox purchase made in the harness on a physical iPhone, its signed transaction handed to the m3/t002 worker privately, and a build declaring the billing permission live on the internal testing track, with Play Console offering subscription creation. Then t001 closes, and m3/t002 and m2/t003 can proceed.
- **t002 has nothing to gate** until t003's purchase buttons exist, and t003 needs t001. The switch belongs in `readFeatureFlags`, with its response schema, and must not refuse `confirmStorePurchase`, so restores keep working. **Unblock:** t001 is done; t002 then lands with t003.
- t004 needs m3/t003, t005 needs m4/t002, and t006, t008 and t009 follow them. t010 to t013 follow those.

Who can clear it: the owner for t001 and the Play Console setup (m2/t003), then the m3 and m4 workers.

History: blocked 2026-11-02 on t001's product fetch, with t002 waiting on t003. *Checked 2026-11-08:* the App Store products existed, five of them priced. *Partly unblocked 2026-12-09:* that condition was circular, because Play Console cannot hold subscriptions until an uploaded build declares the billing permission, so t001 builds the module, the harness, and an internal-track Android build, and the Play product fetch moved to t005.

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

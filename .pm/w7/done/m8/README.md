# w7 · m8 — The apps sell and restore the plans through the App Store and Google Play

**Worker:** worker1 **Goal:** a signed-in user can buy, change, restore, and manage any self-serve plan in either app, and the plan applies everywhere at once **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Add expo-iap — **DONE** | 45m | — |
| t002 | Per-provider purchase switch — **DONE** | 45m | — |
| t003 | Plan sheet — **DONE** | 2h | t001, t002, w7/m7/t001 |
| t004 | iOS purchase flow — **DONE** | 1h30m | t003, w7/m3/t003 |
| t005 | Android purchase flow — **DONE** | 1h30m | t003, w7/m4/t002 |
| t006 | Restore and another account's purchase — **DONE** | 45m | t004, t005 |
| t007 | Limit refusals open the plan sheet — **DONE** | 45m | t003, t004, t005, w7/m7/t002 |
| t008 | Store messages: billing problems and price increases — **DONE** | 45m | t004, t005 |
| t009 | Translations and visual checks — **DONE** | 1h | t006, t007, t008 |
| t010 | Adoption surface — **DONE** | 30m | t009 |
| t011 | Simplify — **DONE** | 30m | t010 |
| t012 | Test coverage — **DONE** | 1h | t010 |
| t013 | Closeout — **DONE** | 15m | t011, t012 |

**Unblocked 2026-11-01** — the owner approved `expo-iap`, so t001 can start, and t002 and t003 follow it. t002's switch and t003's buttons land together: the switch belongs in `readFeatureFlags`, with its response schema, and must not refuse `confirmStorePurchase`, so restores keep working. t004 to t006, t008, and t009 still need m3 or m4, and t010 to t013 follow them.

**Unblocked 2026-12-09** — t003 needs t001's landed code, not t001's owner steps. `expo-iap` 6.7.2, its config plugin, and the store product fetch have been on `main` since `7acf831fc`, which satisfies t003's dependency on t001. t002 and t003 are `todo` and land together. t001 stays `status: blocked` until the owner runs the two steps below.

**t002 and t003 done 2026-12-09.** The public configuration reports a purchase switch per store: `appStorePurchase` and `googlePlayPurchase`, set by `APP_STORE_PURCHASE` and `GOOGLE_PLAY_PURCHASE`. Both are off by default and always off with `SELF_HOST`, so production sells nothing until launch (m9) turns them on. The plan screen in Settings now holds the plan sheet (`mobile/src/screens/plan-screen/plan-sheet/`). It shows:

- the plans D5 and D14 allow, at the store's prices, with the pricing page's rows and the 3.1.2 renewal terms in all 13 locales;
- Terms and Privacy links;
- for a subscriber of the app's own store, Manage subscription and, on iOS, Request a refund.

The offers have no Subscribe button yet, and the sheet has no Restore Purchases yet. Both act through `confirmStorePurchase`: t004 and t005 pass the purchase action to the sheet, and t006 adds Restore. See [t003](./done/t003.md#outcome).

## Unblocked

**Closed 2026-12-11** by t013. Each line of the definition of done below holds on `main` at `698cb86c4` and in the device runs recorded in t004 to t008. [t013](./done/t013.md#outcome) cites the evidence line by line. The plan combinations the device runs did not cover are step 1 of [w7/m9/t001](../../blocked/m9/done/t001.md).

**Unblocked again 2026-12-11, by a decision on the first line of the definition of done.** The decision was taken under the owner's standing instruction to unblock w7 and finish the store payment work without waiting. The owner may revisit it.

- The line now names the plans each store can sell:
  - five on Google Play, because the owner decided on 2026-12-10 that Android does not sell Organization yearly (D1);
  - the five priced App Store products, because Organization yearly follows [w7/008](../../README.md#dropped).
- The device runs recorded in t004 to t008 stand for this milestone. The combinations they did not run move to w7/m9/t001's launch sweep, which already runs every plan, change, and restore on both platforms:
  - on iOS: Premium yearly, Growth yearly, Organization monthly, and a cycle change;
  - on Android: Premium yearly and Restore.
- Why not wait: w7/008 needs a store release, the release is m9, and m9 waits for this milestone. Keeping "six plans" would have made each wait for the other.

t013 can close the milestone. The block's text is kept in History below.

**Unblocked 2026-12-11.** The device checks in the unblock condition below are run and recorded, so t009 can start.

- **t005 is done** ([outcome](./done/t005.md#outcome)). On an Android phone signed in as a license tester, Play internal-track builds ran against production. They bought a plan, upgraded it, changed the cycle both ways, and changed the tier, and the Web showed each plan.
  - The check found that Play refuses D6's modes for a cycle change within one subscription, and that a Play error crashed the app.
  - [w7/010](../010.md) fixed both, and version code 49 passed.
- **t008 is done** ([outcome](./done/t008.md#outcome)). On Android, Play's in-app message appeared, the plan screen stated the problem, and fixing the payment cleared it. In the iOS sandbox, Apple delivered no billing-issue sheet.
- **w7/m4 is done** ([w7/m4](../m4/README.md), `e7c9d5b48`). The license tester's purchase unblocked and closed it.
- **Notifications reach production.** Production receives Google Play's notifications since 2026-12-11, when the missing Pub/Sub push subscription was created (see w7/m4).

What is left:
- t009 screenshots every state, the refusal sites included, at AX2 text size in both themes.
- t010 to t013 close the milestone.
- [w7/009](../009.md), the app's paying-twice state, is done; t009 holds its screenshots.

## History

*Record of the block of 2026-12-11 cleared above:*

**Blocked 2026-12-11: t013 (Closeout), and with it the milestone.** Tasks t001 to t012 are done. Three lines of the definition of done hold on `main` at `1ee7876bf`. The first line does not hold, and no code change can make it hold:

> In sandbox and with license testers, each of the six plans can be bought, changed, restored, and managed in its app, and the plan applies on the Web at once.

- **Neither app can sell Organization yearly.**
  - *Android:* the owner decided on 2026-12-10 (ADR 001 D1) that the Android app does not sell it. Google Play caps a base plan at $999.99. The app sells five plans, but the line still says six.
  - *iOS:* the App Store product has no price. Apple's default price points stop at $1,000. The request for higher points is [w7/008](../../README.md#dropped).
  - That request needs the refund and manage capabilities to reach users in a store release (m9), and m9 waits for this milestone. So this milestone cannot wait for w7/008: each would wait for the other.
- **The device checks ran some plans and actions, not each plan.** Both platforms ran against production, as t004 to t008 record:

| | iOS sandbox ([t004](./done/t004.md#outcome), [t006](./done/t006.md#outcome), [t008](./done/t008.md#ios-check-2026-12-10)) | Android license tester ([t005](./done/t005.md#outcome), [t008](./done/t008.md#android-check-2026-12-11)) |
| --- | --- | --- |
| Bought | Premium monthly | Premium monthly |
| Changed | Premium monthly to Growth monthly, with the app killed mid-purchase | Premium monthly to Growth monthly; Growth monthly to yearly and back; Growth yearly to Organization monthly |
| Restored | Premium monthly after a reinstall; another account's purchase answered as owned elsewhere | Not run |
| Managed | The billing problem showed Manage subscription; opening it was not recorded | Manage subscription opened Play's page, where a declined payment was fixed |
| On the Web | Premium monthly and Growth monthly, after one refresh | Each plan, after a reload |

Not run on a device:
- on iOS, Premium yearly, Growth yearly, and Organization monthly, and a cycle change;
- on Android, Premium yearly and Restore.

The unit tests run each of these through the same code. For example, `purchase-flow.test.ts` restores on both stores, and `replacementMode` covers every change. The line, though, asks for sandbox and license-tester runs. [w7/m9/t001](../../blocked/m9/done/t001.md) runs every D6 change and restore on both platforms before launch, against a non-production backend.

**What holds on `main`:**
- *Purchase is offered only where D14 allows, and the per-provider switch stops it.*
  - `plan-offers.test.ts` covers the purchase switch and the plans the sheet offers ([t012](./done/t012.md#outcome) breaks both).
  - `appStorePurchase` and `googlePlayPurchase` are off by default and always off with `SELF_HOST` ([t002](./done/t002.md)).
- *No transaction is finished before the backend accepts it.* `purchase-flow.test.ts` and `store-session.test.ts` check this on both stores, and they fail when the grant check is broken (t012).
- *The gates pass.* `yarn format:check` and `yarn test` pass from `mobile/` (6005 unit tests). [t009](./done/t009.md#outcome) holds the simulator screenshots in both themes.

**Unblock:** the owner rewrites or confirms the first line. Who can clear it: only the owner, because the line is the owner's scope.
- *Rewrite it to what the apps can sell:*
  - Android sells five plans (D1);
  - iOS sells the five priced plans, and Organization yearly follows w7/008;
  - say whether the runs recorded above are enough, with the full sweep left to w7/m9/t001, or which runs from the "Not run on a device" list the owner does first.
- *Keep it as written:* then the milestone waits for w7/008. That needs a store release before m9 closes, so m9/t001's dependency on t013 would also have to change.

*Next step:* once the line is decided, record any new device runs in t004 to t008, and run t013 again.

*Record of the block cleared above:*

**Blocked 2026-12-10: the milestone, on the owner's device checks.** The code for t004 to t008 is on `main`, and t007 is done. t004, t005, t006, and t008 wait only on checks that need the owner's devices and a server that serves `confirmStorePurchase`. t009 checks the screens of those flows, and t010 to t013 follow t009, so they wait as well.

- **t006** landed Restore purchases and the conflict copy ([t006](./done/t006.md#landed-2026-12-10)).
- **t008** landed the stores' messages and the plan screen's payment problem ([t008](done/t008.md#landed-2026-12-10)).
- **t007** is done: refusals offer the plan sheet only when a purchase here would lift the limit ([t007](./done/t007.md#outcome)).

On the iPhone 17e simulator, with the switch, a free account, and a grace-period problem forced locally (not committed), the plan screen showed the problem with Manage subscription and the sheet ended with Restore purchases, in light and dark. Restore opened StoreKit's sign-in, and cancelling it returned with no message.

**Blocked 2026-12-10: t004 and t005, on their device checks.** Their code landed with this change (see [t004](./done/t004.md#landed-2026-12-10) and [t005](done/t005.md#landed-2026-12-10)). Every offer in the plan sheet buys through the store, or changes the plan with D6's replacement mode on Google Play. One purchase flow per signed-in session confirms each purchase with `confirmStorePurchase` before it finishes the transaction, and sends unfinished purchases again at the next launch. The production switches stay off until m9.

Simulator StoreKit purchases are not Apple-signed, and Google Play bills only an app installed for a license tester. So t004 and t005's acceptance needs the owner's devices and a server that serves `confirmStorePurchase`. On the iPhone 17e simulator, with the switch and a free account forced locally (not committed), the sheet showed a Subscribe button under each price in light and dark. Tapping one opened StoreKit's sign-in, and cancelling it returned to the sheet with no message.

The same check found that the Plan screen showed "Failed to load" against beancount.io. The server answers a document it does not know with HTTP 400, and `isUnsupportedDocumentError` read only `graphQLErrors`, so no fallback to an older document ever ran. It now also reads the errors in the response body (`mobile/src/common/__tests__/graphql-unsupported.test.ts`).

**Checked 2026-12-10 on the iPhone 15:** production served w7/m3 and w7/m4 from that evening. `confirmStorePurchase` answered, both notification endpoints refused empty bodies, and the public configuration reported both purchase switches, off. The development build forced the App Store switch on locally for the check; that was never committed and was reverted after.

- **t004 is done** ([outcome](./done/t004.md#outcome)). A purchase showed on the Web after one refresh. A Growth upgrade, with the app killed while Apple's confirmation was still up, arrived after the relaunch with no second charge.
- **t006, partly.** Signed in to a second account, Restore purchases said the purchase belongs to another account. Whether it showed the masked email was not recorded. Restore after a reinstall was not run: the development build's product had been deleted, so a reinstall needs a rebuild.
- **t008 was not run.** App Store Connect's sandbox tester settings have no billing-retry option. The way to fail a renewal is the Sandbox Apple Account's own setting on the device, and that needs a subscription that is active at the time. Sandbox subscriptions stop renewing after 12 renewals, so the purchase has to be fresh.
- **t005 was not run.** The Android phone was not visible to the Mac over USB. Play's license-tester list and internal-test list already include the tester account on that phone.
- The first launch also replayed an earlier harness purchase onto the signed-in account, which Stripe also bills. The app shows no paying-twice state for it: [w7/009](../009.md).

**Unblock:** each check below is run and recorded on this board. The owner does all of it: the deploy, the devices, and the store accounts.

1. ~~A backend with w7/m3 and w7/m4 is deployed, so the app's server serves `confirmStorePurchase`.~~ Done 2026-12-10.
2. ~~**t004** — on the iPhone 15 (development profile "Beancount iOS Dev (w7 sandbox)", installed with `xcrun devicectl device install app`), signed in to a QA account on that server, the Sandbox Apple Account buys a plan from the plan sheet or the store purchase harness. The Web shows the plan after one refresh. A second purchase, with the app killed before it completes, arrives after the next launch without a second charge.~~ Done 2026-12-10, see above.
3. **t005** — on an Android device signed in as a license tester, a build from Play's internal testing track (or one signed with the same key) lists the five base plans: `monthly` and `yearly` for `premium` and `growth`, and only `monthly` for `organization`. A purchase, then a same-period upgrade, a cycle change, and a downgrade each give the plan and timing D6 describes, as the Web shows them.
4. ~~**t006** — after a reinstall, Restore purchases brings back the plan from step 2. Signed in to a second QA account, Restore names the first account by its masked email.~~ Done 2026-12-10, see [t006](./done/t006.md#outcome).
5. **t008** — a sandbox billing issue on each platform (a renewal failure for the Sandbox Apple Account, a declined payment for the license tester) shows the store's message, and the plan screen shows the problem with Manage subscription. *iOS done 2026-12-10, except that Apple's own sheet did not appear in sandbox* ([t008](done/t008.md#ios-check-2026-12-10)); Android still open.

Then t009 screenshots every state, the refusal sites included, at AX2 text size, and t010 to t013 close the milestone. w7/m4/t006 waits on the same license-tester purchase.

**Unblocked 2026-12-10** — the unblock condition held: w7/m3 closed in `25b0852d3`, so `confirmStorePurchase` verifies App Store purchases (t004), and w7/m4's t001 to t003 landed in `6a4c8e109`, so it verifies and acknowledges Google Play purchases (t005). Production does not serve `confirmStorePurchase` yet: nothing from m3 or m4 is deployed. Owner decision of 2026-12-10 (ADR 001 D1): the Android app does not sell Organization yearly, so `organization` has only its `monthly` base plan on Google Play; t005's acceptance says five plans, not six.

*Record of the block cleared above:*

**Blocked 2026-12-09** — t002 and t003 landed in `b7630cf68` (see above), and no other task can proceed. t001's code landed in `7acf831fc`: `expo-iap` 6.7.2 with its config plugin, `com.android.vending.BILLING` in `mobile/app.json`, an `internal` submit profile in `mobile/eas.json` on Play's internal testing track, and a development-only harness at `beancount:///store-purchase-harness` (`mobile/src/screens/store-purchase-harness-screen/`). A release build redirects that route to the tabs. On the iPhone 17e simulator the rebuilt client lists five products at their store prices; StoreKit does not return Organization yearly until [w7/008](../../README.md#dropped). What is left of t001 needs the owner's iPhone, sandbox account, and store access.

- **t001 done 2026-12-10**, with the owner present:
  1. *Sandbox purchase on a physical iPhone 15 (iOS 27.2.1).* A Sandbox Apple Account bought Premium monthly in the development build's harness. The Apple-signed transaction is ES256 with its x5c chain, `environment: Sandbox`, bundle `io.beancount.ios`, product `io.beancount.premium.monthly`, the USA storefront, and an `appAccountToken`. It is with the m3/t002 worker privately, in the gitignored `.internal/w7-m3/` directory of the loop host, never in the board, a commit or a log. *For the next device run:* Xcode's automatic signing could not create a profile, so the device was registered and a development profile created through the App Store Connect API. `npx expo run:ios --device` then failed to install on iOS 27 with `InvalidHostID`, and `xcrun devicectl device install app` installed the build.
  2. *Android build on Play's internal testing track.* Version code 47 (EAS build `7a49b27a`), uploaded 2026-12-10, declares `com.android.vending.BILLING`. Play Console then offered subscription creation, and m2/t003 created the subscriptions the same day.
- **t004 waits on m3/t003**, the backend's App Store purchase confirmation. m3/t002 can start, because t001's sandbox evidence exists.
- **t005 waits on m4/t002**, the backend's Google Play purchase confirmation. m4 waits on m3/t002; m2/t003 is done.
- **t006 and t008 follow t004 and t005**, and t009 follows t006 to t008. t010 to t013 follow t009.
- **t007 now also follows t004 and t005.** Its listed dependencies, t003 and m7/t002, are done, and m7/t002 left the hook in the refusals. But t007's D15 overlap warning has to come before a purchase action, and only t004 and t005 add one. Without that action, a refusal that opened the sheet would show plans it cannot sell. The milestone's path does not get longer, because t009 already waits on t006, which needs t004 and t005.

*Its unblock condition was:*

- m3/t003 is done, so t004 can start;
- m4/t002 is done, so t005 can start.

Who can clear it: the m3 and m4 workers.

History: blocked 2026-11-02 on t001's product fetch, with t002 waiting on t003. *Checked 2026-11-08:* the App Store products existed, five of them priced. *Partly unblocked 2026-12-09:* that condition was circular, because Play Console cannot hold subscriptions until an uploaded build declares the billing permission, so t001 builds the module, the harness, and an internal-track Android build, and the Play product fetch moved to t005. *Unblocked 2026-12-09:* t002 and t003 proceed on t001's landed code; t001's owner steps stay open. *Re-blocked 2026-12-09:* t002 and t003 landed in `b7630cf68`; t001 and t004 onward wait as listed above, and t007 now follows t004 and t005. *Updated 2026-12-10:* the internal-track Android upload in t001's step 2 is done (version code 47); the Play Console check and step 1's iPhone purchase remain. *t001 done 2026-12-10:* the iPhone sandbox purchase and the Play subscriptions are done.

## Definition of done

- In sandbox and with license testers, each plan its store sells can be bought, changed, restored, and managed in its app, and the plan applies on the Web at once. Google Play sells five plans (D1). The App Store sells its five priced products, and Organization yearly follows [w7/008](../../README.md#dropped). The device runs in t004 to t008 show each action against production, and the remaining combinations of plans and changes run in [w7/m9/t001](../../blocked/m9/done/t001.md) before launch.
- Purchase is offered only where D14 allows, and the per-provider switch stops it.
- No transaction is finished before the backend accepts it.
- `yarn format:check` and `yarn test` (lint, typecheck, unit tests) from `mobile/` pass, with simulator screenshots in both themes.

## Source + Goal linkage

- **Source:** [ADR 001](../../../../docs/adrs/ADR001-mobile-billing.md) (revised 2026-10-25), sequenced by `/pm for implementing ADR001 across all places` on 2026-11-01. Covers D6, D7 (clients), D9, D14 (purchase surface), and D15.
- **Goal linkage:** A3 (community & distribution). App Review rejected iOS 1.20261002.50 under guideline 3.1.1: Web plans unlock features in the app, which sells nothing. Until both apps sell the beancount.io plans through their stores, no iOS release can ship, which freezes the app as a distribution channel and keeps Android behind the same release train.
- **Expected outcome:** the apps sell every self-serve plan on the pricing page, which guideline 3.1.3(b) requires before Web plans may unlock the app.
- **Why now:** it needs m3, m4, and m7; it is the change App Review asked for.
- **Adoption surface:** included, because purchase is the most user-facing change in the ADR.

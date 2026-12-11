# w7 · m4 — Google Play purchases verify, acknowledge, and stay current on the backend

**Worker:** worker1 **Goal:** the backend accepts a Play Billing purchase from the Android app, acknowledges it, keeps it current from real-time developer notifications, and grants or removes the plan accordingly **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | confirmStorePurchase for Google Play — **DONE** | 2h | w7/m3/t002, w7/m2/t003 |
| t002 | Real-time developer notifications endpoint — **DONE** | 1h30m | t001 |
| t003 | Account deletion cancels Google Play renewal — **DONE** | 45m | t001 |
| t004 | Simplify — **DONE** | 30m | t002, t003 |
| t005 | Test coverage — **DONE** | 1h | t002, t003 |
| t006 | Closeout — **DONE** | 15m | t004, t005 |

## Unblocked

**Unblocked 2026-12-11** — the purchase and its recorded response exist. Production ran this milestone's code, with the Google Play purchase switch on.

- **The purchase.** A license tester went through m8/t005's flow on Play's internal testing track (version code 48). They bought Premium monthly, then upgraded to Growth monthly. Production confirmed and acknowledged both, and the Web showed Growth with Google Play billing.
- **The recorded response.** The Growth purchase's `subscriptionsv2.get` response was read as `play-billing-backend` and saved outside the repository, in the gitignored `.internal/w7-m4/` directory of the loop host. It reads `SUBSCRIPTION_STATE_ACTIVE`, `ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED`, `testPurchase`, `growth`/`monthly`, and a `linkedPurchaseToken` to the replaced Premium purchase.
- **The evidence test.** With that file, `google-play-test-purchase-evidence.test.ts` fails only where the committed fixture differs from it. The fixture is a Premium purchase, and the real line item also carries `itemReplacement` and `offerPhase`.
- **Notifications.** The Pub/Sub push subscription that w7/m2 recorded did not exist: topic `play-rtdn` had no subscription. On 2026-12-11 `play-rtdn-push` was created, pushing to `/api-gateway/store-billing/google-play/notifications`, signed as `play-billing-backend`, with the endpoint URL as audience. Production then acknowledged each of Play's notifications with HTTP 200.

Left for t006: rebuild `google-play-test-purchase.json` from the recorded response, with every purchase token, order ID, account identifier and time redacted, so the evidence test passes; then close the milestone.

**Closed 2026-12-11** — t006 replaced the fixture with the redacted recording, so the contract tests run on the recorded Growth purchase and its replacement of the Premium one; the evidence test passes with the recording and `yarn typecheck`, `yarn test` and `yarn generate-v1-openapi` pass without it. Acknowledgement after storage and the push OIDC check are covered in `store-billing-google-play-confirm.test.ts` and `store-billing-google-play-notifications.test.ts`, and deletion cancelling Play renewals first in `account-service.ts` with `store-billing-google-play-renewals.test.ts`.

## History

*Record of the block cleared above:* **Blocked 2026-12-10** — only t006 (Closeout) is open, and it cannot close: the first definition-of-done line asks for contract tests on a *recorded, redacted* license tester's purchase, and none exists. A license tester can buy only through the Android app's purchase flow, [w7/m8/t005](../../blocked/m8/done/t005.md), which waited on this milestone's t002. Landed: t001 to t003 in `6a4c8e109` (Google Play confirmation and acknowledgement, the notification endpoint with its OIDC check, deletion cancelling Google Play renewals), t004 in `b72e48e78`, t005 in `efa5d61fd`. Nothing is deployed. The tests run on `google-play-test-purchase.json`, built from Google's documented `subscriptionsv2.get` response, and cover every Play state and the replacement chain on it; the other three definition-of-done lines hold on `main`. `google-play-test-purchase-evidence.test.ts` compares a recorded response with that fixture when `GOOGLE_PLAY_TEST_PURCHASE` points at it. **Unblock:** a license tester buys a plan through the m8/t005 flow on Play's internal testing track; its `purchases.subscriptionsv2.get` response is saved outside the repository; `GOOGLE_PLAY_TEST_PURCHASE=<that file> yarn test src/features/store-billing/client` passes in `backend-cluster/backend-v2/` (or the fixture is corrected to match it); and `google-play-test-purchase.json` is replaced by a copy with the purchase token, order ID, account IDs and times redacted. Then run t006. Who can clear it: the owner, with the m8 worker. The purchase needs a license tester account on a device, and reading it needs the `play-billing-backend` key, which only production holds.

- **Blocked 2026-11-01, cleared 2026-12-10** — t001 waited for m3/t002's `confirmStorePurchase` and the m2/t003 Play Console setup. Both cleared: w7/m3 closed in `25b0852d3` and w7/m2 in `10b6dbc2c`. The owner approved Google's client (`@googleapis/androidpublisher`) on 2026-11-01. Facts m2 recorded for this work: subscriptions `premium`, `growth`, `organization` with base plans `monthly` and `yearly`, except `organization`, which has only `monthly` on Google Play (ADR 001 D1, owner decision 2026-12-10); notifications arrive as OIDC-signed Pub/Sub pushes from the `play-rtdn-push` subscription whose audience is the endpoint URL; the service account's key is in production as `GOOGLE_PLAY_SERVICE_ACCOUNT_KEY`. `deploy/dev-sandbox/` was removed in `dc507b8af`, so t001 names only the remaining `deploy/` targets.

## Definition of done

- Contract tests on recorded, redacted license-tester fixtures cover every Play state and the replacement chain.
- Purchases are acknowledged only after they are stored, and notifications refuse unauthenticated pushes.
- Deletion cancels Play renewals before the account goes.
- `yarn typecheck`, `yarn test`, and `yarn generate-v1-openapi` from `backend-cluster/backend-v2/` pass.

## Source + Goal linkage

- **Source:** [ADR 001](../../../../docs/adrs/ADR001-mobile-billing.md) (revised 2026-10-25), sequenced by `/pm for implementing ADR001 across all places` on 2026-11-01. Covers D6 (Google), D7 (Android), D8, D10 (Google Play), and D11.
- **Goal linkage:** A3 (community & distribution). App Review rejected iOS 1.20261002.50 under guideline 3.1.1: Web plans unlock features in the app, which sells nothing. Until both apps sell the beancount.io plans through their stores, no iOS release can ship, which freezes the app as a distribution channel and keeps Android behind the same release train.
- **Expected outcome:** an Android purchase can be verified, acknowledged, and kept current, which m8's Android flow needs.
- **Why now:** Google refunds an unacknowledged purchase after three days, so acknowledgement must exist before any real purchase; it reuses m3's claim handling.
- **Adoption surface:** omitted. The only client is the Android app in m8.

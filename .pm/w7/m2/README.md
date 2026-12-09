# w7 · m2 — Store products, notifications, and release-gate decisions are in place

**Worker:** worker1 **Goal:** both store consoles hold the six products and send notifications, Stripe has the restricted portal configuration, and the owner's release-gate decisions are recorded in ADR 001 **Status:** in progress (t004 done; t002, t003 blocked)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Record the release-gate decisions in ADR 001 | 30m | — |
| t002 | App Store Connect: subscription group and six products | 1h | — |
| t003 | Play Console: three subscriptions with monthly and yearly base plans | 1h | — |
| t004 | Stripe: the restricted Customer Portal configuration — **DONE** | 30m | — |
| t005 | Store catalog matches the consoles | 30m | t002, t003, w7/m1/t001 |
| t006 | Simplify | 30m | t001, t004, t005 |
| t007 | Test coverage | 30m | t001, t004, t005 |
| t008 | Closeout | 15m | t006, t007 |

## Blocked

**Partly unblocked 2026-11-02** — the owner decided every remaining release gate through `/unblock w7`, so t001 is `todo`: move each answer below from ADR 001's Open Questions into the decision it changes. t002 and t003 still need the owner, and t005 to t008 follow them.

**t001's decisions, confirmed by the owner:**

- *2026-11-01.* App prices match the Web: the US price is the price point nearest the Web price, the stores' commission is absorbed, and other storefronts follow the stores' conversion. A store-to-Stripe switch at the same or a lower tier defers the first charge (already in D1 and D15.4).
- *2026-11-02, mobile waivers.* Accounts that used them get no grace period; the release notes and the plan sheet announce the change (D2), so m9/t002 applies none.
- *2026-11-02, purchase transfer.* A store purchase owned by one Beancount account never moves to another, through Restore or through support. A deleted account's rows become unclaimed (D9, D10), and the next account that presents them may claim them. Beancount has no account merge, so no merge rule is needed.
- *2026-11-02, grace periods.* About four weeks: Apple's billing grace period 28 days and Google Play's grace period 30 days on every base plan, set in t002 and t003. The owner wants Stripe's failed-payment window to match. Paid limits already last until Stripe's last scheduled retry (PRFAQ005 question 21), So this is the retry schedule in the Stripe Dashboard, an owner action with no code change. It was set on 2026-11-08 and read back after a reload: Smart Retries, up to 4 attempts within 1 month (Stripe's 28 days), changed from 3 weeks.
- *2026-11-02, retention.* Notification payloads, with personal data removed, and billing-event records are kept 90 days, matching the audit-event retention (`audit-retention-job.ts`). The normalized store rows are kept, and the stores hold the full history. m5/t005 builds the pruning.
- *2026-11-02, support.* The owner answers store-billing support at support@beancount.io within two business days.
- *2026-11-02, US web-purchase link.* Not in v1, on any storefront (D14); the owner reassesses it in March 2027.
- *2026-11-08, Organization yearly and refunds.* Apple's default ceiling of $1,000 is below the Web's $4,799.88, so the owner chose to request Apple's higher price points rather than leave the plan out of the app (D1). Apple grants them only to apps that offer refund requests in the app. So the iOS plan sheet also offers StoreKit's refund request sheet (D14, w7/m8/t003). Apple decides each refund either way. Tracked in [008](../blocked/008.md).

**Still blocked:**

- **t002, App Store Connect.** *Done in the console on 2026-11-08, with the owner signed in:*
  - The tax form and bank account were already active. The owner accepted the updated Developer Program License Agreement and the new Paid Apps agreement, both active from 2026-11-08.
  - Group "Beancount Plans" holds the six D1 products at the D6 levels (Organization yearly first, Premium monthly last), with Family Sharing off, no offers, and en-US names.
  - Five products have US prices at the price point nearest the Web, equalized across all 175 storefronts: Premium $14.99 and $143.99, Growth $99.99 and $959.99, Organization $499.99 monthly. Apple has no .88 points, so each yearly price is the nearest .99.
  - The billing grace period is 28 days, for all renewals, in production and sandbox (read back through the API).
  - Both notification URLs are `https://beancount.io/api-gateway/store-billing/app-store/notifications`, so m3/t003 must serve that path.
  - The In-App Purchase key is generated and saved, outside the repository, on the owner's machine.

  **Still open:**
  - The key is not yet in the backend's production secrets, which only the owner can do. The names, which m3/t002 adds to `.env.example`, are:
    - `APP_STORE_PRIVATE_KEY`: the `.p8` file's contents on one line, with each newline written as `\n`. The backend turns them back into newlines.
    - `APP_STORE_KEY_ID`.
    - `APP_STORE_ISSUER_ID`: the issuer shown on the In-App Purchase keys page.
    - The production deployment passes each variable to the backend container by name. On 2026-11-14 its configuration, outside this repository, was prepared to pass these three names and `GOOGLE_PLAY_SERVICE_ACCOUNT_KEY`, as unquoted one-line values. It takes effect with the next deploy.
  - Organization yearly has no price: the Web's $4,799.88 is above Apple's default $1,000 ceiling, and the owner chose to request Apple's higher price points. That request is tracked in [008](../blocked/008.md).
  - Review screenshots wait on the purchase sheet (m8).

  **Unblock:** the key is in the backend's secrets store. The acceptance criteria then hold.
- **t003, Play Console.** *Done on 2026-11-08, with the owner signed in:*
  - The payments profile exists.
  - Subscription pause is off (read back after reload).
  - In the Google Cloud project linked to the Play account:
    - Topic `play-rtdn`, on which Google Play's notification account may publish.
    - Push subscription `play-rtdn-push`, sending OIDC-signed pushes to `https://beancount.io/api-gateway/store-billing/google-play/notifications` with that URL as the audience. m4/t002 must serve that path and check the token.
    - Real-time developer notifications point at the topic, for subscriptions and voided purchases.
  - Service account `play-billing-backend` has app-level View financial data and Manage orders and subscriptions, and no release or listing rights. Its key is saved on the owner's machine, outside the repository.
  - License testers are set (the account's auto-generated list), responding normally.

  **Still open:**
  - **No subscription can be created yet.** Play Console offers "Upload a new APK" instead, because no uploaded build declares the billing permission. m8/t001's `expo-iap` adds it, so a build from m8/t001 must reach the internal testing track first. The three subscriptions, both base plans each, and the 30-day grace period follow, and so does m8/t001's product fetch.
  - Play's price ceiling must be checked when the subscriptions are created. Its default is lower than Apple's, and a raised ceiling must be requested in the Play Console (see [008](../blocked/008.md)).
  - The owner puts the service account's key in the backend's production secrets, as `GOOGLE_PLAY_SERVICE_ACCOUNT_KEY` (the JSON file's contents, compacted onto one line). m4/t001 adds the name to `.env.example`.
  - The owner added the payout bank account on 2026-11-08. It awaits Google's verification by test deposit, which the owner confirms on the payments profile page.

  **Unblock:** an internal-track build with the billing permission exists, and the key is in the secrets store.

Who can clear it: the owner. m3/t002 and later tasks that need real sandbox purchases wait on t002 and t003.

History: blocked 2026-11-01 with t001, t002 and t003 waiting on the owner; t004 closed by triage.

## Definition of done

- ADR 001's release gates are decided or explicitly deferred by the owner.
- Both consoles hold the six products as D1 and D6 define them, with notifications pointed at the backend.
- The restricted portal configuration exists in Stripe, and the backend reads its ID from configuration.
- The backend catalog matches both consoles.

## Source + Goal linkage

- **Source:** [ADR 001](../../../docs/adrs/ADR001-mobile-billing.md) (revised 2026-10-25), sequenced by `/pm for implementing ADR001 across all places` on 2026-11-01. Covers Rollout step 2 and the Open Questions and Release Gates section.
- **Goal linkage:** A3 (community & distribution). App Review rejected iOS 1.20261002.50 under guideline 3.1.1: Web plans unlock features in the app, which sells nothing. Until both apps sell the beancount.io plans through their stores, no iOS release can ship, which freezes the app as a distribution channel and keeps Android behind the same release train.
- **Expected outcome:** sandbox purchases become possible, so m3 and m4 can record real fixtures and m9 can run end to end.
- **Why now:** console setup, banking, and the owner's decisions take calendar time outside the repository, so they start alongside m1 rather than after it.
- **Adoption surface:** omitted. This milestone changes console configuration and records decisions; nothing user-facing ships until m7 and m8.

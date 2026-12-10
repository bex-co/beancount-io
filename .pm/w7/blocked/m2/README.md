# w7 · m2 — Store products, notifications, and release-gate decisions are in place

**Worker:** worker1 **Goal:** both store consoles hold the six products and send notifications, Stripe has the restricted portal configuration, and the owner's release-gate decisions are recorded in ADR 001 **Status:** blocked (t001 to t004 done; t005 waits on the owner's Android decision for Organization yearly)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Record the release-gate decisions in ADR 001 — **DONE** | 30m | — |
| t002 | App Store Connect: subscription group and six products — **DONE** | 1h | — |
| t003 | Play Console: three subscriptions with monthly and yearly base plans — **DONE** | 1h | — |
| t004 | Stripe: the restricted Customer Portal configuration — **DONE** | 30m | — |
| t005 | Store catalog matches the consoles | 30m | t002, t003, w7/m1/t001 |
| t006 | Simplify | 30m | t001, t004, t005 |
| t007 | Test coverage | 30m | t001, t004, t005 |
| t008 | Closeout | 15m | t006, t007 |

## Blocked

**Blocked 2026-12-10, t005** (store catalog matches the consoles). The catalog check found one pair whose fix depends on an owner decision that has not been made. t006 to t008 depend on t005.

**Decided 2026-12-10 by the owner:** the Android app does not sell Organization yearly; Organization monthly stays on sale (recorded in [008](../008.md)). The unblock condition below now holds for the "left out" branch: the next worker starts with `/pm unblock w7/m2`, records the choice in ADR 001 D1, and removes `organization` / `yearly` from the Google Play side of `store-catalog.ts`.

- *App Store, read through the App Store Connect API on 2026-12-10:* the group "Beancount Plans" holds exactly the six App Store product IDs in `store-catalog.ts`. Each product's period matches its catalog cycle, and the group levels follow D6, from Organization yearly at 1 to Premium monthly at 6. Organization yearly still has no price ([008](../008.md)), which does not change the catalog. No drift.
- *Google Play, as t003 recorded it on 2026-12-10* (Play Console cannot be read from here): subscriptions `premium`, `growth` and `organization`, each with `monthly` and `yearly` base plans, except `organization` / `yearly`. Five of the catalog's six Play pairs exist. The catalog still maps `organization` / `yearly` to Organization yearly, so that pair is in the catalog but not in the console.
- *Which side changes is the owner's Android choice in [008](../008.md):* leave Organization yearly out of the Android app, sell it at Play's $999.99 ceiling, or ask Google Play support for a higher limit. If it is left out, the pair comes out of the catalog. If it is sold either way, the catalog stays as it is and the base plan is added to the console. Until then the extra pair does nothing: Play cannot sell a base plan that does not exist, so no purchase can reach it.

**Unblock:** the owner records the Android choice in 008 and in ADR 001 D1. If Organization yearly is left out of the Android app, the t005 worker removes `organization` / `yearly` from the Google Play side of `store-catalog.ts`. If it is sold, the owner first creates the `yearly` base plan under `organization` in Play Console and records it here. The worker then confirms that the catalog matches. Who can clear it: the owner, then the next w7 worker with `/pm unblock w7/m2`.

**Earlier block, cleared 2026-12-10.** The milestone was blocked on 2026-12-09. t001 had recorded the owner's release decisions in ADR 001, but the Play Console setup in t003 still needed an Android internal test build with billing permission. t003 was done on 2026-12-10 (`84945eb96`), which cleared that block. The milestone was unblocked for t005 and blocked again the same day on t005's blocker above.

**t001's decisions, confirmed by the owner:**

- *2026-11-01.* App prices match the Web: the US price is the price point nearest the Web price, the stores' commission is absorbed, and other storefronts follow the stores' conversion. A store-to-Stripe switch at the same or a lower tier defers the first charge (already in D1 and D15.4).
- *2026-11-02, mobile waivers.* Accounts that used them get no grace period; the release notes and the plan sheet announce the change (D2), so m9/t002 applies none.
- *2026-11-02, purchase transfer.* A store purchase owned by one Beancount account never moves to another, through Restore or through support. A deleted account's rows become unclaimed (D9, D10), and the next account that presents them may claim them. Beancount has no account merge, so no merge rule is needed.
- *2026-11-02, grace periods.* About four weeks: Apple's billing grace period 28 days and Google Play's grace period 30 days on every base plan, set in t002 and t003. The owner wants Stripe's failed-payment window to match. Paid limits already last until Stripe's last scheduled retry (PRFAQ005 question 21), So this is the retry schedule in the Stripe Dashboard, an owner action with no code change. It was set on 2026-11-08 and read back after a reload: Smart Retries, up to 4 attempts within 1 month (Stripe's 28 days), changed from 3 weeks.
- *2026-11-02, retention.* Notification payloads, with personal data removed, and billing-event records are kept 90 days, matching the audit-event retention (`audit-retention-job.ts`). The normalized store rows are kept, and the stores hold the full history. m5/t005 builds the pruning.
- *2026-11-02, support.* The owner answers store-billing support at support@beancount.io within two business days.
- *2026-11-02, US web-purchase link.* Not in v1, on any storefront (D14); the owner reassesses it in March 2027.
- *2026-11-08, Organization yearly and refunds.* Apple's default ceiling of $1,000 is below the Web's $4,799.88, so the owner chose to request Apple's higher price points rather than leave the plan out of the app (D1). Apple grants them only to apps that offer refund requests in the app. So the iOS plan sheet also offers StoreKit's refund request sheet (D14, w7/m8/t003). Apple decides each refund either way. Tracked in [008](../008.md).

**App Store Connect setup completed 2026-12-09:**

- **t002, App Store Connect.** *Checked in the console on 2026-11-08, with the owner signed in:*
  - The tax form and bank account were already active. The owner accepted the updated Developer Program License Agreement and the new Paid Apps agreement, both active from 2026-11-08.
  - Group "Beancount Plans" holds the six D1 products at the D6 levels (Organization yearly first, Premium monthly last), with Family Sharing off, no offers, and en-US names.
  - Five products have US prices at the price point nearest the Web, equalized across all 175 storefronts: Premium $14.99 and $143.99, Growth $99.99 and $959.99, Organization $499.99 monthly. Apple has no .88 points, so each yearly price is the nearest .99.
  - The billing grace period is 28 days, for all renewals, in production and sandbox (read back through the API).
  - Both notification URLs are `https://beancount.io/api-gateway/store-billing/app-store/notifications`, so m3/t003 must serve that path.
  - The In-App Purchase key is generated and saved, outside the repository, on the owner's machine.

  On 2026-12-09 the owner confirmed these three variables are present and non-empty in the running production backend container. m3/t002 adds the names to `.env.example`:
    - `APP_STORE_PRIVATE_KEY`: the `.p8` file's contents on one line, with each newline written as `\n`. The backend turns them back into newlines.
    - `APP_STORE_KEY_ID`.
    - `APP_STORE_ISSUER_ID`: the issuer shown on the In-App Purchase keys page.

  **Release follow-ups:**
  - Organization yearly has no price: the Web's $4,799.88 is above Apple's default $1,000 ceiling, and the owner chose to request Apple's higher price points. That request is tracked in [008](../008.md).
  - Review screenshots wait on the purchase sheet (m8).

**Play Console setup (t003):**

- **t003, Play Console.** *Done on 2026-11-08, with the owner signed in:*
  - The payments profile exists.
  - Subscription pause is off (read back after reload).
  - In the Google Cloud project linked to the Play account:
    - Topic `play-rtdn`, on which Google Play's notification account may publish.
    - Push subscription `play-rtdn-push`, sending OIDC-signed pushes to `https://beancount.io/api-gateway/store-billing/google-play/notifications` with that URL as the audience. m4/t002 must serve that path and check the token.
    - Real-time developer notifications point at the topic, for subscriptions and voided purchases.
  - Service account `play-billing-backend` has app-level View financial data and Manage orders and subscriptions, and no release or listing rights. Its key is saved on the owner's machine, outside the repository.
  - License testers are set (the account's auto-generated list), responding normally.

  On 2026-12-09 the owner confirmed `GOOGLE_PLAY_SERVICE_ACCOUNT_KEY` is present and non-empty in the running production backend container. m4/t001 adds the name to `.env.example`.

  *Done on 2026-12-10, with the owner signed in* (after m8/t001's billing-permission build, version code 47, reached the internal testing track):
  - Subscriptions `premium`, `growth` and `organization`. Each base plan is auto-renewing, has a 30-day grace period (account hold calculated automatically) and is offered in 175 countries and regions, priced from the US price with Play's conversion.
  - Active base plans, US prices: `premium` monthly $14.99 and yearly $144.99, `growth` monthly $99.99 and yearly $949.99, `organization` monthly $499.99. Play sets a USD price on its .99 price points, so the yearly plans could not be exactly $143.88 and $959.88.
  - Play's ceiling is $999.99 or its local equivalent (€940, £810). Growth yearly's converted price was above it in 72 countries and regions, which are set to their highest allowed price. Organization monthly was above it only in South Korea (₩600,000).
  - **Organization yearly does not exist on Google Play.** $4,799.88 is far above the ceiling, and Play does not save a base plan with a price out of range. Tracked in [008](../008.md).

  **Still open, not blocking t005:** the payout bank account added on 2026-11-08 awaits Google's verification by test deposit; Play Console still flagged a payments-account issue on 2026-12-10. The owner confirms it on the payments profile page.

m4/t001 no longer waits on t003, only on m3/t002.

History: blocked 2026-11-01 with t001, t002 and t003 waiting on the owner; t004 closed by triage. *Updated 2026-12-10:* the internal-track build with billing permission is uploaded (m8/t001, version code 47); t003 waits only on the owner's Play Console work. *Updated 2026-12-10:* t003 done; five of six base plans active, Organization yearly in 008. *Updated 2026-12-10:* unblocked for t005, then blocked again on t005's Android decision.

## Definition of done

- ADR 001's release gates are decided or explicitly deferred by the owner.
- Both consoles hold the six products as D1 and D6 define them, with notifications pointed at the backend.
- The restricted portal configuration exists in Stripe, and the backend reads its ID from configuration.
- The backend catalog matches both consoles.

## Source + Goal linkage

- **Source:** [ADR 001](../../../../docs/adrs/ADR001-mobile-billing.md) (revised 2026-10-25), sequenced by `/pm for implementing ADR001 across all places` on 2026-11-01. Covers Rollout step 2 and the Open Questions and Release Gates section.
- **Goal linkage:** A3 (community & distribution). App Review rejected iOS 1.20261002.50 under guideline 3.1.1: Web plans unlock features in the app, which sells nothing. Until both apps sell the beancount.io plans through their stores, no iOS release can ship, which freezes the app as a distribution channel and keeps Android behind the same release train.
- **Expected outcome:** sandbox purchases become possible, so m3 and m4 can record real fixtures and m9 can run end to end.
- **Why now:** console setup, banking, and the owner's decisions take calendar time outside the repository, so they start alongside m1 rather than after it.
- **Adoption surface:** omitted. This milestone changes console configuration and records decisions; nothing user-facing ships until m7 and m8.

# ADR001: Selling the beancount.io Plans in the Mobile Apps

- Status: Proposed
- Status notes: Revived 2026-10-25: the owner decided to sell the beancount.io plans in the iOS and Android apps. This revision replaces the 2026-07-27 design and ends the 2026-10-03 deferral. The web half is built ([w7/m6](../../.pm/w7/done/m6/README.md), closed on 2026-12-11 once Enterprise's Billing tab became read-only); the apps half ([w7/m8](../../.pm/w7/done/m8/README.md)) is built: the store purchase client, a development-only sandbox harness, the per-store purchase switch (off until launch), and the plan sheet. The sheet has store prices, the 3.1.2 disclosures, purchase, restore, store management, the iOS refund request, and the stores' billing messages. m8 closed on 2026-12-11. [w7/m7](../../.pm/w7/done/m7/README.md) closed the same day. In both apps, Settings shows the plan card for every billing source, limit refusals say whose plan set the limit, Delete Account warns App Store subscribers that Apple keeps billing, and every beancount.io page the app opens carries the app marker. Its device runs against production bought and changed a plan on both platforms, restored one on iOS, and managed one on Android. The other plan combinations run in [w7/m9](../../.pm/w7/blocked/m9/README.md) before launch. Organization yearly is sold only on beancount.io, so both apps sell the same five subscriptions (D1). The owner's device sandbox purchase and the Play subscriptions were done on 2026-12-10; the Android app does not sell Organization yearly (D1). On the same day [w7/m3](../../.pm/w7/done/m3/README.md) added App Store verification to the backend (`confirmStorePurchase`, the Server Notifications endpoint, and account deletion that releases App Store purchases), deployed to production on 2026-12-10. The same day [w7/m4](../../.pm/w7/done/m4/README.md) added Google Play verification (`confirmStorePurchase` with a purchase token and backend acknowledgement, the real-time developer notification endpoint, and account deletion that cancels Google Play renewals). On 2026-12-11 a license tester bought Premium monthly on Play's internal testing track and upgraded to Growth monthly, production confirmed and acknowledged both, and m4 closed with its contract tests running on that purchase's redacted response. Also on 2026-12-11, [w7/m5](../../.pm/w7/done/m5/README.md) added hourly and daily reconciliation of store subscriptions (D12), the store billing and purchase metrics, a 90-day purge of store billing events, and support's view of an account's billing sources with a reconcile action that cannot grant. It was deployed to production on 2026-12-12. Later on 2026-12-11, [w7/m9](../../.pm/w7/blocked/m9/README.md) ran the end-to-end cases that need no store device or store credentials against a local stack (Testing Strategy) and fixed the one failure, the dashboard's missing App Store warning before account deletion. It put the end of the D2 exemptions behind the backend's `MOBILE_PLAN_LIMITS` switch, to be set once the release is live in both stores, and wrote the listings, review notes, and release notes for that release (`mobile/docs/app-store-localization.md`). [w7/m10](../../.pm/w7/done/m10/README.md) closed on 2026-12-11 with the ledger size limit (D2, D13): the ledger service and backend-v2 refuse a write or merge that grows a ledger past its owner's limit, both apps show the size row and word the refusal, and the website's maintainer landed its pricing row. It was deployed to production on 2026-12-12. On 2026-12-13 both purchase switches were on in production, and release 1.20261213.51 went to both stores' review: the App Store version with its five subscriptions, and a 20% staged rollout on Google Play (w7/m9/t005).
- Date: 2026-07-27 (revised 2026-10-25)
- Decision owners: Mobile and Backend
- Scope: plan purchase, plan changes, and plan limits on iOS and Android, and the Web and backend changes those require. Web billing through Stripe stays as [PRFAQ005](../prfaqs/PRFAQ005-plan-changes-and-yearly-billing.md) defines it.

## Goal

The iOS and Android apps sell the same self-serve plans as `beancount.io/pricing`, with the same limits, through each store's own billing:

| Plan         | Web monthly | Web yearly | Ledgers | Collaborators per ledger | Ledger entries | AI Assistant tokens a month |
| ------------ | ----------- | ---------- | ------- | ------------------------ | -------------- | --------------------------- |
| Free         | $0          | —          | 1       | 1                        | 1,000          | 20K                         |
| Premium      | $14.99      | $143.88    | 5       | 5                        | Unlimited      | 500K                        |
| Growth       | $99.99      | $959.88    | 20      | 10                       | Unlimited      | 2M                          |
| Organization | $499.99     | $4,799.88  | 500     | 50                       | Unlimited      | 10M                         |
| Enterprise   | Contact     | Contact    | ∞       | ∞                        | Unlimited      | ∞                           |

Limits come from `TIER_LIMITS` in `backend-cluster/backend-v2/src/features/stripe/service/stripe.ts`. The pricing page's other rows (backups, automation and integrations, OIDC SSO, multi-entity consolidation) are provided on request, as PRFAQ005 records. They apply to a plan however it was bought.

A subscriber has one Beancount plan whichever of Stripe, the App Store, or Google Play bills it, and the plan unlocks the same limits on the Web, the CLI, the API, and both apps.

## Current State (2026-10-25)

- **App Review rejected 1.20261002.50 for not offering the subscription through in-app purchase (guideline 3.1.1).** The app gives Web subscribers their paid limits but sells nothing itself.
- **The app sells nothing.** It has no purchase library, purchase screen, or plan-management surface. Commit `abfc55c1` removed the upgrade prompts from its quota and ledger-limit errors.
- **Some plan limits do not apply on mobile.** `backend-cluster/backend-v2/src/server/api/request-platform.ts` says "The mobile app is free independently of the account's web subscription". On a request marked as mobile:
  - ledger creation skips the ledger limit (`features/ledger/operations/create-ledger.ts:75`);
  - entry writes skip the 1,000-entry limit (`features/ledger/operations/directive-limit-bypass.ts`);
  - file import, receipt reading, and category suggestions skip the AI-token limit (`assertAssistedQuotaAvailable` in `features/llm/service/llm-service.ts:153`).

  The AI assistant is not exempt: `features/ai-agent/service/agent-handler/self-hosted-agent-handler.ts:74` checks the token allowance on every client. So a Web plan changes what the app allows, which is what guideline 3.1.3(b) requires to be purchasable in the app. The exemptions are keyed on the client-supplied `x-app-id` header, which the code itself documents is "not proof of a native client".

- **Every plan limit already resolves through one function.** `getUserTier` (`features/stripe/operations/get-user-tier.ts`) lists the user's live Stripe subscriptions and takes the highest recognized tier. If Stripe is unreachable, it falls back to the last tier it verified, cached in `paid_customers.period_tier` and `current_period_end`. Its callers are ledger creation, collaborators, the entry-limit lookup, AI usage, the account profile, and API-key creation. No product code calls Stripe directly.
- **Billing verbs are GraphQL-only, and that is documented.** `BILLING_VERBS` in `backend-cluster/backend-v2/src/server/api/op-class.ts` exempts them from REST and MCP with recorded reasons and per-verb authorization actions.
- **Account deletion cancels Stripe subscriptions** (`features/auth/service/account-service.ts:348`).
- **Leftovers.** Three Stripe-shaped GraphQL documents in `mobile/src/common/graphql/queries/` have no caller: `SubscriptionStatus`, `CreateSubscriptionSession`, and `CancelSubscription`. They are allowlisted in `mobile/scripts/graphql-operations-allowlist.json`.

## Store Policy Constraints

- **Apple 3.1.1:** unlocking features or functionality in the app requires in-app purchase.
- **Apple 3.1.3(b):** a plan bought on the Web may be used in the app only if that plan is also offered as an in-app purchase.
- **Apple 3.1.3(c):** services sold directly to an organization for its members may be bought outside in-app purchase; consumer and single-user sales may not. Enterprise is a sales contract with an organization, so it qualifies.
- **Apple 3.1.2:** auto-renewable subscriptions must be available on all of the user's devices, and the app must describe what the user gets for the price before asking them to subscribe.
- **Google Play's Payments policy:** in-app digital subscriptions use Google Play's billing system. Google's alternative-billing and external-offer programs require enrollment and apply only in eligible regions.
- **Out of scope:** Apple's United States storefront now permits buttons and links to Web purchase. Linking out there, and Google's programs, would each be a separate later decision.

## Decision

### D1. Catalog: the six self-serve plan variants, five of them in each app

| Canonical plan       | Stripe (existing)             | App Store product                                        | Google Play subscription / base plan |
| -------------------- | ----------------------------- | -------------------------------------------------------- | ------------------------------------ |
| Premium monthly      | Premium monthly Price ID      | `io.beancount.premium.monthly`                           | `premium` / `monthly`                |
| Premium yearly       | Premium yearly Price ID       | `io.beancount.premium.yearly`                            | `premium` / `yearly`                 |
| Growth monthly       | Growth monthly Price ID       | `io.beancount.growth.monthly`                            | `growth` / `monthly`                 |
| Growth yearly        | Growth yearly Price ID        | `io.beancount.growth.yearly`                             | `growth` / `yearly`                  |
| Organization monthly | Organization monthly Price ID | `io.beancount.organization.monthly`                      | `organization` / `monthly`           |
| Organization yearly  | Organization yearly Price ID  | `io.beancount.organization.yearly`, not sold (see below) | Not sold (see below)                 |

- **Prices.** Each US price uses the store price point nearest the Web USD price. Beancount absorbs the stores' commission, and other storefronts follow each store's currency conversion and equalized prices.
- **Organization yearly: sold only on beancount.io, in both apps.** Its Web price of $4,799.88 is above both stores' standard ceilings, and both apps sell the same five subscriptions, Organization monthly included. An organization that wants yearly billing subscribes on the Web, and the plan applies in the app.
  - *App Store.* Apple's default price points stop at $1,000, and Apple's higher price points are not requested. On 2026-11-08 the owner had chosen to request them. On 2026-12-13 the owner had the platform lead decide what launch strictly needs, and the platform lead decided against the request: Apple's form asks for a fraud-monitoring plan and support's refund procedures, all for one plan, while Organization monthly is sold on iOS. The product `io.beancount.organization.yearly` stays in the group (D6), unpriced and not attached to the app version, so StoreKit returns no product for it and the plan sheet leaves the row out ([w7/m9/t015](../../.pm/w7/blocked/m9/done/t015.md#outcome)). Release 1.20261213.51 shipped this way (`6ab05a559`), and its App Review notes say the plan is web-only (`mobile/docs/app-store-localization.md`). From the next release the app no longer asks StoreKit for the product, so pricing it in App Store Connect would put nothing on sale in the app; the backend still maps it, so a purchase of it grants its plan ([w7/014](../../.pm/w7/done/014.md)). The request is dropped ([w7/008](../../.pm/w7/README.md#dropped)).
  - *Google Play.* Play caps a base plan at $999.99 or its local equivalent, and Play Console offered no higher ceiling. On 2026-12-10 the owner decided that the Android app does not sell Organization yearly ([w7/008](../../.pm/w7/README.md#dropped)). So `organization` has only its `monthly` base plan, and a Google Play `organization` / `yearly` purchase maps to no plan.
- **Configuration.** The mapping from a store product to tier and cycle is version-controlled backend configuration, next to the Stripe `SUBSCRIPTION_CONFIG`. Store credentials stay in environment secrets.
- **Enterprise** is not sold in the apps (3.1.3(c)). Free needs no product.
- **No offers at launch.** There are no trials or introductory offers, matching PRFAQ005's scope.
- **Displayed prices.** The app shows the price and terms the store returns; it never hard-codes a Stripe amount.

### D2. One set of limits on every client

The mobile plan exemptions end in the same app release that ships purchase. A plan cannot be sold in an app that already waives its limits, and the exemptions would remain reachable by anyone who sends the header.

- Ledger creation, entry writes, and assisted AI requests apply the owner's plan limits on every client. `requestPlatform` no longer affects plan limits.
- **The switch** (w7/m9/t002). The backend ends the exemptions when `MOBILE_PLAN_LIMITS=true`, for every request at once. It is set only after the release that sells the plans is live in both stores, never before, so no installed app meets a limit it cannot buy past. Until then the header still exempts a request, as before. Accounts that used the exemptions get no grace period (owner's decision, 2026-11-02, [w7/m2](../../.pm/w7/done/m2/README.md)).
- **Amended 2026-12-21: until the switch, the header counts only with the app's own sign-in.** `requestPlatform` now grants the exemptions only when the app's `x-app-id` comes with a session or with an OAuth token issued to the app's client (`beancount-mobile`). An API key, an MCP connection, or another OAuth client's token gets the Web limits whatever header it sends, on GraphQL, REST and MCP alike. Every released app version signs in one of those two ways: versions up to 1.20260824.45 with a session, which installs that signed in then still hold, and later versions through the app's OAuth client. So no app user's limits change. Neither credential proves a request came from the app (the app's OAuth client is public, and Web users sign in with sessions too), so the switch remains what ends the exemptions.
- **Amended 2026-12-29: until the switch, exempt AI requests have a monthly limit** (owner's decision, 2026-12-28). File import, receipt reading and category suggestions in the app stop once the account has used 2,000,000 AI tokens in a month, about 450 receipts, or its plan's allowance when that is more (ADR 011 D4). It is the only limit an installed app can reach without a plan for sale that lifts it.
- Nothing already stored is locked, per PRFAQ005's rules. Existing ledgers keep working above the ledger limit, and entries can always be edited and deleted. Only creating a ledger, adding entries past 1,000 on Free, growing a ledger past its owner's size limit, and AI requests past the month's allowance are refused.
- **Ledger size** (owner's decisions, 2026-11-02 and 2026-12-11; w7/m10). Each plan limits every ledger's size, measured as the uncompressed bytes of every file in its `main` tree, ledger files and attached documents alike: Free 100 MB, Premium 1 GB, Growth 5 GB, Organization 20 GB, Enterprise unlimited (`maxRepoSizeKb`, 1 MB = 1024 KB). The limit is enforced at once from the day it ships: the ledger service refuses an app-mediated write, and backend-v2 a pull request merge, that would leave the ledger above the limit and larger than before, including on a ledger already over it. Deleting files or entries, and any write that does not grow the ledger, always works. One limits lookup per write answers both the entry and the size check. `git push` through the git proxy is not held to the size limit: the proxy cannot measure a pack before it lands, so a gate there would also refuse a push that only deletes. Until this release the size limit shares the mobile exemption with the entry limit (`x-directive-limit-exempt`), so both end together.
- **Amended 2026-12-26: pushes are held to a multiple of the size limit** (owner's decision, 2026-12-25). Both git proxies, HTTPS and SSH, count the bytes of each push as they forward it to Gitea:
  - *One push* may carry at most 3 times the ledger owner's size limit: Free 300 MB, Premium 3 GB, Growth 15 GB, Organization 60 GB. A multiple rather than the limit itself, because the limit measures only the files on `main`, while a first push carries the whole history.
  - *A day's pushes* to all of an owner's ledgers may carry at most that much again, over a rolling 24 hours counted in hourly steps. Every transport and backend instance shares the count, and a collaborator's pushes spend the owner's day, as they share the owner's other limits. Only people who may write to the ledger can spend it: both proxies ask Gitea first.
  - *Deleting always works.* Once the day is spent, a push of up to 1/100 of the size limit (Free: 1 MB), such as one that only deletes files, is still accepted, until such pushes take the day to 1.1 times its budget. Deleting files or entries in the dashboard is never held to either.
  - A push past either limit is cut before the byte that crosses it reaches Gitea, so none of it lands and it does not count against the day. Git prints the refusal, naming the limit. Enterprise, and every self-hosted install, is unlimited.
  - The size limit itself still does not apply to a push, for the reason above. When the count's store is unreachable, the daily limit fails open and each push is still held to its own.
- Each refusal in the app that a purchase would lift opens the plan sheet (D14) instead of a dead-end error. A collaborator stopped by the ledger owner's limit is told that only the owner can raise it.
- Free mobile users above a Free limit lose the waiver when the release ships. The release notes and the plan sheet announce the change.

### D3. Architecture: Stripe stays as it is; the stores become two more sources of the plan

The App Store and Google Play are merchants of record. They take payment, set local prices, collect tax, and handle renewal, refunds, and plan changes. Beancount receives signed evidence that an account holds a plan until a given time. In the backend, the two stores are therefore two more **sources** of a user's tier, not two more payment integrations.

`getUserTier` stays the single seam and becomes:

```text
effective tier = highestTier( Stripe tier (unchanged, live with cached fallback),
                              tiers of the user's active store subscriptions )
```

- **Stripe.** The Stripe path, `paid_customers`, Checkout, the Customer Portal, plan changes, and billing email are not migrated or rewritten.
- **Store reads.** Store state is read from Beancount's own tables, so a product request never waits on Apple or Google.
- **The merge sits outside the Stripe fallback.** Today a non-transient Stripe error returns Free from inside `getUserTier`'s `try`. The store tiers are merged after the Stripe read and its fallback have finished, so a Stripe failure never hides a store plan, and a failed store read never hides a Stripe plan.
- **The Stripe cache stays Stripe-only.** `paid_customers.period_tier` and `current_period_end`, written by `features/stripe/operations/refresh-subscription-periods.ts`, cache the Stripe tier alone. The merged tier is never written there; otherwise an expired store plan could outlive its `access_ends_at` as a cached Stripe tier during a Stripe outage.

![Mobile billing architecture: the app buys in the App Store or Google Play and sends the evidence to the backend; the store billing service verifies it and writes store subscriptions; getUserTier takes the highest tier from the store rows and Stripe, which is unchanged.](../images/adr001-mobile-billing-architecture.svg)

Store notifications only trigger a fresh read of provider state; they are never trusted as the state itself.

### D4. Data model

The Drizzle schema may change in detail but keeps these concepts.

**`billing_identities`:** stable, non-secret identifiers supplied to the stores at purchase.

| Field                          | Purpose                                                              |
| ------------------------------ | -------------------------------------------------------------------- |
| `user_id`                      | Beancount account (text; not assumed to be a UUID)                   |
| `apple_app_account_token`      | Random UUID passed to StoreKit (`appAccountToken`); unique           |
| `google_obfuscated_account_id` | Opaque random value passed to Play Billing; unique; no personal data |

Both values are stored rather than derived, because notifications arrive carrying only the token and must be mapped back to an account.

**`store_subscriptions`:** current normalized state of each store subscription.

| Field                                     | Purpose                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------ |
| `id`                                      | Internal ID                                                                          |
| `user_id`                                 | Owning account; **nullable** for a purchase not yet claimed (D9)                     |
| `provider`                                | `APP_STORE` or `GOOGLE_PLAY`                                                         |
| `environment`                             | `PRODUCTION` or `SANDBOX` (D8)                                                       |
| `external_id`                             | Apple original transaction ID; Google purchase token                                 |
| `replaced_by_id`                          | The row that superseded this one through a Google linked purchase token              |
| `product_id`, `base_plan_id`              | Store identifiers                                                                    |
| `tier`, `cycle`                           | Mapped from D1 configuration                                                         |
| `provider_status`                         | Store-native status, for diagnosis                                                   |
| `status`                                  | Normalized: `ACTIVE`, `GRACE`, `PENDING`, `ON_HOLD`, `EXPIRED`, `REVOKED`, `UNKNOWN` |
| `access_ends_at`                          | End of the paid or grace period                                                      |
| `will_renew`, `pending_product_id`        | Auto-renew state and any scheduled plan change                                       |
| `acknowledged_at`                         | Google acknowledgement time                                                          |
| `revoked_at`                              | Refund or revocation time                                                            |
| `provider_updated_at`, `last_verified_at` | Ordering and freshness                                                               |

- A unique constraint on (`provider`, `environment`, `external_id`) ensures one store purchase never grants access to two accounts.
- A store row grants its tier when `status` is `ACTIVE` or `GRACE`, `now < access_ends_at`, the account owns the row, and no later row replaced it.
- `PENDING`, `ON_HOLD`, `EXPIRED`, `REVOKED`, and `UNKNOWN` grant nothing. `UNKNOWN` also covers an unmapped product, which fails closed and raises an alert.

**`store_billing_events`:** idempotent notification inbox, unique on (`provider`, `environment`, `external_event_id`). It records received and processed times, attempt count, and redacted last error. Billing event records and replay payloads with personal data removed are kept for 90 days, matching audit event retention. Normalized subscription rows are retained, and the stores hold the full purchase history.

### D5. Effective tier and the billing source

- **Effective tier** is the highest tier any active source grants, Stripe or store. Plans from different sources never add up.
- **Billing source** is the source whose subscription will renew.
- **One renewing source per account.** Every purchase entry point (Web Checkout and plan changes, the in-app plan sheet) is offered only when no other source is set to renew.
- **Server-side guard.** Each Stripe verb that would create or change a subscription refuses with a typed `BILLED_BY_STORE` error while a store subscription will renew: `createSubscriptionSession`, `upgradeSubscription`, `previewPlanChange`, `changePlan`, and `resumeSubscription`. The UI hides these verbs too, but the server enforces the rule.
- **Customer Portal.** It needs no guard. Every portal session passes the pinned `portalConfigurationId`, which offers payment methods, invoices, and billing details and disables subscription update and cancellation (PRFAQ005 question 17).
- **Duplicates.** A store purchase cannot be refused after the fact, because the store has already taken payment. When a store purchase arrives while another source renews:
  - it is accepted, and the highest tier applies;
  - the account is flagged as having duplicate billing;
  - the user is told where to cancel the other subscription;
  - support sees the duplicate in a metric.

### D6. Plan changes follow each source's own rules, configured to match PRFAQ005

PRFAQ005's rule is that gains apply immediately and losses apply at the end of the period already paid for.

- **App Store.** All six products sit in one subscription group, so an Apple ID holds one at a time. Group levels form a total order, highest first:
  1. Organization yearly
  2. Organization monthly
  3. Growth yearly
  4. Growth monthly
  5. Premium yearly
  6. Premium monthly

  Apple applies a move up the order immediately and refunds the unused part of the old plan prorated. It applies a move down at the next renewal. This reproduces PRFAQ005, including monthly to yearly as a gain. This behavior must be confirmed in the App Store sandbox before launch. The billing grace period is 28 days for all renewals in sandbox and production.

- **Google Play.** Each tier is one subscription with `monthly` and `yearly` base plans, except Organization, which has only `monthly` (D1). The app changes plans through Play Billing replacement, passing the current purchase token:
  - between tiers, gains apply immediately: `charge-prorated-price` when the billing period stays the same, otherwise `with-time-proration`;
  - between tiers, losses use `deferred`;
  - a cycle change within one tier uses `without-proration`, in both directions. It switches base plans of one subscription, and Google's [subscriptions guide](https://developer.android.com/google/play/billing/subscriptions) says: "When switching plans within the same subscription to an auto-renewing plan from either a prepaid plan or an auto-renewing plan, valid proration modes are `CHARGE_FULL_PRICE` and `WITHOUT_PRORATION`. If you specify any other proration mode, the purchase fails and an error is shown to the user." The tier does not change, so neither does what the user can use. The new base plan applies at once and runs to the old expiry, and its price is charged at the next renewal date, so a loss still waits for the end of the paid period and nothing is charged now. Unlike the App Store, whose levels rank yearly above monthly, a monthly-to-yearly change within one tier therefore starts its yearly charge at the next renewal. Decided 2026-12-11 after a license tester's switch from Growth monthly to Growth yearly failed on Play ([w7/010](../../.pm/w7/done/010.md)); the owner may revisit it.

  The backend follows `linkedPurchaseToken` and marks the replaced row with `replaced_by_id`. Each base plan has a 30-day grace period.

- **Stripe.** Plan changes continue to follow PRFAQ005. Stripe Smart Retries allows up to four attempts within one month for failed renewal payments. Paid limits follow Stripe's scheduled retries as described in PRFAQ005.
- **Across sources.** There is no proration. To switch, the user turns off renewal at the current source, which lifts the one-renewing-source guard, then buys at the new one. During the overlap, the higher tier applies. D15 sets when the new source starts charging.

### D7. Purchase and lifecycle flows

**iOS purchase**

1. The signed-in app fetches the five products D1 sells, and its `appAccountToken` from the backend.
2. StoreKit 2 runs the purchase with that token.
3. The app sends the signed transaction to `confirmStorePurchase`.
4. The backend verifies the JWS with Apple's App Store Server Library, checking bundle ID, environment, product, and token owner. When needed, it reads current state from the App Store Server API.
5. The backend upserts the row in one transaction.
6. The app finishes the transaction only after the backend accepts it. On the next launch, the app re-sends unfinished transactions.

A purchase deferred by Ask to Buy grants nothing until the store completes it; the app shows it as waiting for approval.

App Store Server Notifications V2 for renewals, renewal-preference changes, billing retry, grace, expiry, refund, and revocation go to one REST endpoint for both environments. The signed payload is verified before use.

**Android purchase**

1. The app fetches the three subscriptions and their base-plan offers.
2. It launches billing with `obfuscatedAccountId`, adding the old purchase token and replacement mode for a plan change.
3. A pending purchase grants nothing.
4. On a completed purchase, the app sends the product and purchase token to `confirmStorePurchase`.
5. The backend reads `purchases.subscriptionsv2.get`, verifies package, product, account, and state, and upserts the row.
6. The backend acknowledges the purchase after it is stored. The client finishes the purchase after the backend responds.

Real-time developer notifications (RTDN) arrive through a Pub/Sub push subscription. The endpoint verifies the push's OIDC token, then re-reads the subscription; it does not act on the notification type alone.

The client never submits a tier, expiry, active flag, price, or currency as trusted data.

### D8. Sandbox purchases in production

App Review and TestFlight buy with Apple's sandbox against the production app, and Google license testers buy test purchases with real tokens. The production backend therefore:

- accepts sandbox and test evidence;
- grants the plan to the purchasing account, with `environment = SANDBOX` (or Google's test-purchase flag) recorded;
- excludes those rows from revenue and conversion metrics.

A sandbox row and a production row never satisfy each other's uniqueness or claims. Rejecting sandbox evidence would make the reviewer's purchase fail.

### D9. Ownership, restore, and unclaimed purchases

- **Restore** re-sends the store's current entitlements (`Transaction.currentEntitlements` on iOS, `getAvailablePurchases` on Android) through `confirmStorePurchase`. The backend verifies each one; nothing is granted locally.
- **Unclaimed purchases.** A purchase that arrives without a Beancount token is stored with `user_id` null. Examples are a purchase made before sign-in on that device, or a notification for a token the backend has not seen. The first signed-in account that presents it claims it.
- **Ownership stays with the account.** Restore and support cannot transfer a purchase from another Beancount account. The app explains the conflict and offers support. Deletion releases the claim under D10, and the next account that presents the purchase can claim it. Beancount has no account merge flow.
- **Disabled at launch.** Family Sharing, App Store offer codes, and promoted in-app purchases are off. Each needs a claim path before it is enabled. Google Play's subscription pause is off too; a paused subscription that appears anyway maps to `ON_HOLD`.
- **Another account's purchase.** When Restore finds a purchase owned by another Beancount account, the app names that account by its masked email and offers support.

### D10. Account deletion

- **Stripe:** unchanged; subscriptions are cancelled.
- **Google Play:** renewal is cancelled through the Play Developer API before the account is deleted.
- **App Store:** the developer cannot cancel an Apple subscription. Before deletion is confirmed, the app and the dashboard say that the App Store subscription keeps billing until it is cancelled in the Apple account, and the app offers StoreKit's manage-subscriptions sheet. Deletion then proceeds.
- **Claims after deletion:** retained store rows for the deleted account lose their `user_id` and can be claimed under D9.

### D11. Refunds and revocations

- A refunded or revoked store subscription stops granting its tier at the verified revocation time. PRFAQ005's downgrade rules then apply.
- AI tokens already used are not clawed back, and ledger data is never locked.
- Stripe refunds and disputes keep their current handling.

### D12. Reconciliation

- **Hourly:** the job re-reads rows that changed or whose `access_ends_at` falls within 48 hours, and acknowledges any verified, unacknowledged Google purchase. Google refunds an unacknowledged purchase after three days.
- **Daily:** a sweep re-reads every active row.
- **Objective:** a missed notification leaves a plan wrong for at most 24 hours. Mismatches are metered and alerted.

### D13. API surface and parity

- **`Query.subscriptionStatus`** gains the billing source, store product and cycle, `will_renew`, any scheduled change, the duplicate-billing flag (D5), and a management destination suited to the provider. It keeps its existing GraphQL-only billing exemption.
- **Limit errors** carry `limitOwner`, which says whose plan set the limit. It is `REQUESTER` for ledger creation and the AI allowance, and `LEDGER_OWNER` for entries, ledger size and collaborators, because `features/ledger/operations/ledger-limits-lookup.ts` resolves the ledger owner's tier. The size refusal (`resource: "ledgerSizeKb"`, `limit` and `current` in KB) names the ledger's size, the plan's limit, and that deleting files or entries frees space while a higher plan on the owner's account lifts it. A limit no plan sets carries none, and no purchase lifts it. The ledger service cannot tell who asked, so a client compares the ledger's owner with the signed-in user and offers a collaborator no purchase. The field is the same on GraphQL, REST, and MCP, and each client writes its own copy from it (D14). GraphQL and REST also carry the plan's `tier` where the refusal knows it; MCP does not, because ADR 019 keeps plan wording off it. The default message of `ResourceLimitReachedError` (`shared/errors/domain-errors.ts`) no longer says "Upgrade to Premium or a higher plan to continue".
- **New verbs.** `Query.storeBillingIdentity` (Apple account token and Google obfuscated ID) and `Mutation.confirmStorePurchase` (provider plus signed transaction or purchase token; also used for restore and claim) are registered in `BILLING_VERBS` with:
  - new authorization actions, and a matching update to the OpenFGA model in `backend-cluster/backend-v2/authz/`;
  - a new recorded REST reason: store purchase evidence exists only inside the native app, whose API client is GraphQL;
  - the existing MCP billing exemption.
- **Credentials.** The apps call GraphQL with an OAuth token from the first-party `beancount-mobile` client, not a browser session, and every billing action was session-only. `Query.subscriptionStatus` and the two new verbs therefore accept that client's tokens as well as sessions. No other OAuth client and no API key reaches them, and every Stripe verb stays session-only. Because no third party can hold that credential, these verbs add no REST or MCP parity obligation.
- **Store notifications** are provider-to-server REST callbacks, outside the customer-facing parity table.
- **The Stripe verbs** in D5 gain the `BILLED_BY_STORE` refusal.
- **Leftovers.** When the store verbs land, the allowlisted mobile `SubscriptionStatus` document is rewritten for the extended fields. `CreateSubscriptionSession` and `CancelSubscription` are Stripe Checkout and cancellation, which the app never uses, so they are deleted.

### D14. Entry points: what each subscriber can see and do, and where

What a subscriber sees depends on three things: which source bills them (none, Stripe, the App Store, Google Play, or an Enterprise contract), which surface they are on, and whether the limit they hit belongs to their own plan or to the ledger owner's.

**Rules**

1. **One plan, visible everywhere.** Every surface shows the same plan, cycle, renewal or end date, and billing source.
2. **Change it where you bought it.** Each billing source has one home surface for upgrade, downgrade, cancel, resume, and payment details. Other surfaces are read-only and say where the home is, as far as store rules allow.
3. **Each surface sells only through its own channel.** The Web sells through Stripe, iOS through the App Store, and Android through Google Play. No surface sells while another source is set to renew (D5).
4. **No purchase offer that would not lift the limit.** Collaborators at a ledger owner's limit and Enterprise accounts never see one.
5. **No dead ends.** Every refusal says what still works, when an allowance resets, and where to act.
6. **Web purchase links.** In v1 the apps never link to Web purchase or encourage it on any storefront. The owner will reassess the US storefront in March 2027.

**What each billing source can do on each surface**

| Billing source | Web dashboard                                                                                                                                                       | iOS app                                                                                                            | Android app                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| None (Free)    | Buys through Stripe: pricing page, Billing tab, limit prompts                                                                                                       | Buys through the App Store: plan screen, limit sheet                                                               | Buys through Google Play: plan screen, limit sheet                                                        |
| Stripe         | **Home.** PRFAQ005's flows: plan and cycle changes with a price preview, cancel and undo, resume, and the Customer Portal for cards and invoices                    | Read-only plan card                                                                                                | Read-only plan card                                                                                       |
| App Store      | Read-only, with the device path to manage it (Settings → your name → Subscriptions on iPhone or iPad). Limit prompts say to upgrade in the iOS app. No Stripe flows | **Home.** Plan and cycle changes (D6); Apple's manage-subscriptions sheet for cancel, resume, and payment; Restore | Read-only: billed through the App Store and managed on iPhone or iPad                                     |
| Google Play    | Read-only, with a link to Google Play's subscriptions page for cancel, resume, and payment. Plan changes happen in the Android app                                  | Read-only: billed through Google Play and managed on an Android device                                             | **Home.** Plan and cycle changes (D6); Play's subscriptions page for cancel, resume, and payment; Restore |
| Enterprise     | Read-only, with "Contact us"                                                                                                                                        | Read-only                                                                                                          | Read-only                                                                                                 |

**The plan card.** Settings in each app and the Billing tab on the Web show the same card, read from `subscriptionStatus` (D13): the plan and cycle; "Renews on…", "Ends on…", or "Changes to Premium · Monthly on…"; and the billing source. After a move down the App Store's order, the plan sheet says the change starts at the next renewal.

**App Store refund requests.** On iOS, an App Store subscriber can request a refund from the plan sheet through StoreKit's refund request sheet. Apple decides the outcome. D11 governs access after a verified refund.

**Limit refusals**

| Who hits the limit                                  | What the surface shows                                                                                                                                      |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An owner on Free                                    | The surface's own plan sheet, with the pricing page's rows and the store's prices                                                                           |
| An owner on a paid plan, on the plan's home surface | The next tier, bought through that channel                                                                                                                  |
| An owner on a paid plan, on another surface         | The Web says where to upgrade. The apps state the limit and the plan, with no call to buy elsewhere                                                         |
| A collaborator at the ledger owner's entry limit    | No purchase offer: "This ledger has reached its owner's limit of 1,000 entries. Only the owner can raise it."                                               |
| Anyone over their AI allowance                      | The same as for an owner, because the allowance is the requester's own plan (`features/feature-usage/service/ai-cfo-usage-service.ts`), plus when it resets |

**Copy rules**

- **In the apps**, the billing source is stated in plain text: no link, URL, button, or price comparison, and no instruction to buy or manage outside the store. A store subscriber using the other platform's app is told which device manages the plan. Stripe subscribers find the management link in Stripe's receipts and on the Web.
- **On the Web**, the home surface can be named and linked. Google Play has a subscriptions page to link to; Apple has none on the Web, so the dashboard gives the device path.
- **Email.** Store subscribers get receipts from Apple or Google. Beancount does not send them the Stripe billing email.

**Beancount web pages opened inside the app**

- The app opens beancount.io pages in an in-app browser:
  - the dashboard's commodities page, from the valuation sheet (`mobile/src/components/valuation-sheet/index.tsx`);
  - the Help Center (`mobile/src/screens/setting/main-content.tsx`);
  - posts from the home feed.
- The dashboard hides billing only inside a React Native WebView (`dashboard/src/common/providers/react-native-bridge-provider/react-native-bridge.ts`), and an in-app browser is not one. So those pages can show the Billing tab, upgrade prompts, and Stripe Checkout inside the app, which guideline 3.1.1 forbids.
- Every beancount.io page the app opens carries an app marker that the page keeps for the session. With the marker, the dashboard and the website hide pricing, billing, and upgrade prompts, as the dashboard already does in the WebView. This ships before the first store submission.
- Sign-in and sign-up run on beancount.io in an in-app auth session (`mobile/src/common/oauth/start-authorization.ts`). The register page honors `?next=` (`dashboard/src/features/auth/pages/register/loader.ts`), and the pricing page's buttons send `next=/pricing`. A session started from the app never continues to pricing or Checkout.
- The website's and Help Center's navigation is not in this repository. Whether they link to pricing must be checked before submission.

**The purchase surface in the apps**

- **Library.** The app uses `expo-iap`, which supports StoreKit 2, Play Billing subscription offers, and Play replacement modes. Adding it follows the repository's dependency approval. Purchase needs a development build; it does not run in Expo Go.
- **Plan screen and sheet.** The plan screen lives in Settings. The plan sheet opens from every refused limit that a purchase would lift:
  - creating a ledger;
  - adding an entry past 1,000 to the user's own ledger;
  - the AI assistant over the allowance;
  - receipt or import AI over the allowance.

  The sheet compares the plans with the same rows as the pricing page and shows store prices. It also shows 3.1.2 disclosures (what each plan includes, price, period, auto-renewal), Terms and Privacy links, Restore Purchases, and Manage Subscription (StoreKit's sheet on iOS; Play's subscriptions page for the package on Android). A store subscriber on the home platform sees the higher tiers and the other cycle; any other subscriber sees the plan card instead.

- **Feature flag.** A server-side switch per provider in the public configuration (`readFeatureFlags`) can stop new purchases without removing verified access. The purchase surface is on in builds sent to review, because a hidden feature would violate guideline 2.3.1.
- **Quality.** All strings go into the 13 locales. Screens are checked in light and dark themes and at large text sizes.

### D15. Journeys and edge cases

1. **A free user subscribes in the app.** They hit a limit, pick a plan in the sheet, and buy it. The backend confirms the purchase and the limit lifts at once. The Web then shows the plan with the App Store or Google Play as its source. A purchase awaiting Ask to Buy approval, or a pending Google purchase, shows as waiting and grants nothing.
2. **A Stripe subscriber hits a limit in the app.** The app cannot upgrade them. It shows the limit and the plan, and nothing else in v1.
3. **An App Store subscriber on the Web wants a higher tier.** The dashboard tells them to upgrade in the iOS app. Stripe Checkout is refused with `BILLED_BY_STORE` (D5).
4. **Switching source**, for example a business that needs Stripe invoices. The user first turns off renewal at the current source.
   - **Store to Stripe, same or lower tier.** The Stripe subscription starts with its first charge deferred to the store plan's `access_ends_at`, so the user never pays twice. The Web says: "Your App Store plan ends on Mar 3. This plan starts then." Stripe defers a charge only 48 hours or more ahead, so a store plan ending sooner is charged at once, with the overlap warning. While the deferred plan waits it is the billing source, can be cancelled in the Billing tab, and nothing more is sold over it.
   - **Store to Stripe, higher tier.** The gain applies at once, so Stripe charges now. The Web warns about the overlap before Checkout.
   - **Stripe to store.** Apple and Google charge at purchase, and Beancount cannot defer that. The app warns before purchase: "Your current plan stays until Jan 3, and the App Store charges today."
5. **Cancel and resume.** These happen only on the home surface; other surfaces say where it is. Access lasts until the paid period ends, and every surface shows "Ends on…".
6. **Downgrade.** This happens on the home surface. Every surface shows the scheduled change. The timing follows PRFAQ005 and D6.
7. **Payment problems.**
   - **Stripe:** the existing failed-renewal banner on the Web and Stripe's emails. The apps show the status read-only.
   - **App Store:** Apple shows its own billing-issue message. The iOS app shows the status and opens Apple's manage-subscriptions sheet.
   - **Google Play:** Play's in-app messages, plus a banner that opens Play's subscriptions page. The Web shows the same link.
   - **Access during the problem:** a grace period keeps the plan; Google's account hold removes it (D4).
8. **Refunds** go through the source: Apple's refund request, Google Play, or Stripe, where PRFAQ005 grants none. The plan ends at the refund time (D11), and every surface shows Free with a neutral note.
9. **Paying twice** (D5). Every surface shows a banner naming both sources. Each surface offers the cancel action it is allowed to (cancelling in the Billing tab, Apple's sheet, or Play's page) and names the other source in text.
10. **A purchase owned by another account** (D9). Restore names the other account by its masked email and offers support. Nothing moves silently.
11. **Account deletion** (D10). Stripe and Google Play renewals are cancelled automatically. An Apple subscription cannot be, so the user is warned and offered Apple's sheet first.
12. **Store price increases.** Both stores ask existing subscribers to accept a higher price, so the apps let those prompts show. A declined increase ends the plan at the end of the period, like a cancellation.

## Rollout Plan

1. **Backend, with no visible change.** Add the D4 tables, store verification and notification endpoints (sandbox first), the merged `getUserTier`, the `BILLED_BY_STORE` guard, the extended `subscriptionStatus`, the limit errors' plan owner, and the new verbs with authz and parity entries. With no store rows, every user's tier is unchanged.
2. **Store setup.**
   - App Store Connect: the Paid Apps agreement and tax and banking details; one subscription group with the six products at the D6 levels, plus review screenshots and notes; notification URLs for production and sandbox.
   - Play Console: the payments profile; three subscriptions with two base plans each, except Organization's one (D1); the RTDN Pub/Sub topic; service-account permission to view financial data and manage orders and subscriptions; license testers.
3. **Web.** Add the plan card and limit prompts for store subscribers, the duplicate-billing banner, and the app marker that hides pricing and billing on beancount.io pages opened from the app (D14). The marker ships before the first store submission.
4. **Mobile.** Add `expo-iap`, the plan screen, card, and sheet, restore, management, and the deletion warning. Run sandbox and license-tester end-to-end tests against a staging backend.
5. **Launch, in one app release on both platforms.** Turn on purchase, and set `MOBILE_PLAN_LIMITS=true` on the backend once the release is live in both stores, which ends the D2 exemptions. Submit the five App Store subscriptions D1 sells with the app version. Replace "no in-app purchases" in the App Store descriptions in all 14 locales and in the Play copy. Include a demo account in review notes. Use a staged rollout on Play.

## Reliability and Operations

- Every handler is idempotent, and provider timestamps or a fresh read prevent stale events from overwriting newer state.
- Purchase tokens, signed transactions, keys, and service credentials are never logged.
- Metrics cover notification lag, verification and acknowledgement failures, unknown products, reconciliation mismatches, duplicate billing, and sandbox versus production counts.
- Product metrics are counted on the server and in the store consoles, because the app has no analytics: confirmed purchases by surface, provider, and plan; duplicate billing and switch overlaps, with a target of no duplicates; refunds by source; and support tickets about where a plan is managed.
- Support tooling can show a user's sources and normalized rows and can trigger reconciliation. It cannot grant a store plan.
- The owner responds to store billing requests sent to `support@beancount.io` within two business days.

## Testing Strategy

- Unit-test every store-status-to-normalized-status mapping, the effective-tier merge, the one-renewing-source guard, and the `BILLED_BY_STORE` refusals.
- Contract-test JWS verification, Play API parsing, product mapping, and inbox idempotency with recorded, redacted fixtures.
- **App Store:** a local StoreKit configuration, the sandbox, and TestFlight. Cover each D6 level change, cancellation, billing retry, grace, refund, and revocation.
- **Google Play:** license testers with accelerated renewals. Cover each replacement mode, pending purchases, grace, account hold, cancellation, refund, and an acknowledgement recovered by reconciliation.
- **End to end:**
  - purchase interrupted by app termination;
  - restore, and claim of an unclaimed purchase;
  - a purchase owned by another account;
  - duplicate and out-of-order notifications, and a missed notification fixed by reconciliation;
  - a cross-source duplicate;
  - account deletion with each source;
  - each D2 limit refusal opening the plan sheet, and a collaborator at the owner's entry limit seeing no purchase offer;
  - each billing source's plan card and actions on the Web, iOS, and Android matching the D14 table;
  - each D15 journey, including both switch directions;
  - beancount.io pages opened from the app showing no pricing, billing, or upgrade prompt, and a sign-up started in the app never reaching pricing.
- Check the plan screens in light and dark themes, at large text sizes, and in every locale.

### End-to-end results (w7/m9/t001, 2026-12-11)

These ran on a local stack (`deploy/docker-mac` as its own Compose project), never production, with a recorded App Store sandbox purchase and accounts made for the run.

- **Ownership, restore, and claim: pass.** Confirming the purchase grants its plan, and `subscriptionStatus` and the profile show it with the App Store as the source. Sending it again keeps one row with the same owner. Another account that presents it gets `CONFLICT` / `PURCHASE_OWNED_ELSEWHERE` with the owner's masked email and the support hint. An altered signature is refused. Deleting the owner's account releases the row, which stays active, and the next account that presents the purchase claims it.
- **D15 journey 3, an App Store subscriber on the Web: pass.** `createSubscriptionSession`, `upgradeSubscription`, `previewPlanChange`, `changePlan`, and `resumeSubscription` each refuse with `BILLED_BY_STORE`. The Billing tab shows the plan as App Store billing, managed on an iPhone or iPad, with no plan grid.
- **Limit refusals: pass.** A second ledger on Free is refused for the requester. A second collaborator is refused at the ledger owner's limit. The 1,001st entry is refused at the owner's limit, for the owner and for a Free collaborator alike. The write past 100 MB on a Free ledger is refused. An App Store Premium subscriber creates more ledgers than Free allows. With the mobile header, the ledger and entry limits are waived until `MOBILE_PLAN_LIMITS` is set, and refused once it is.
- **A store plan's period ending with no word from the store: pass.** A local stack receives no notifications, so the sandbox purchase's period simply ran out. At once the account was Free, could still read both ledgers it had made while paid, and was refused another. Until a notification or reconciliation reads the store again, the billing source stays the App Store with renewal on; t012's reconciliation run covers that.
- **Account deletion with an App Store plan: fixed and re-run.** The dashboard's Delete Account dialog did not say that the App Store keeps billing (D10). It now reads the billing status when the dialog opens and shows the warning while an App Store plan renews, in light and dark themes.
- **Not observable locally.** The development server skips the AI allowance, so the assisted-AI refusal rests on the backend's unit and parity tests.
- **Run later.** The cases that needed store or Stripe credentials ran in [w7/m9/t012](../../.pm/w7/blocked/m9/done/t012.md), and the device cases, with the Google Play deletion that cancels a renewing purchase, ran in [w7/m9/t011](../../.pm/w7/blocked/m9/done/t011.md). Both are below.

### End-to-end results (w7/m9/t012, 2026-12-11)

These ran on the same kind of local stack, never production, with the owner's store keys in its gitignored environment and Stripe in test mode through the Stripe CLI, which forwarded Stripe's webhooks to the local backend. The backend accepts only live-mode Stripe objects and names live prices, so a local overlay, never committed, swapped in test prices and dropped the live-mode checks. Accounts were made for the run. Where a case needs a store state a sandbox cannot reach on demand (renewal turned off, a later end date, a stale row), the local database was set to it.

- **Google Play notifications: pass.** Google's push cannot reach a local endpoint, so notifications recorded from the license tester's purchases in w7/m4 were replayed with an identity token Google signed for the service account and the local audience. A push with no token, a forged token, or a token for another audience gets 401 and records nothing. Sent out of order (the expiry before the older purchase) and then again, the rows end as Google's API reports the purchases now: expired, the replaced one linked to its replacement. The stale purchase grants nothing, and each message is processed once. Not covered: delivery by Pub/Sub itself.
- **Google Play ownership, restore, and claim: pass.** The first account to confirm a purchase owns it. Restoring keeps one row and one owner. Another account gets `PURCHASE_OWNED_ELSEWHERE` with the owner's masked email, and an unknown token is refused.
- **Google Play missed notification: pass.** With its row set back to active and renewing, the account read Growth from Google Play. The admin reconciliation read Google and corrected it to expired and Free.
- **Google Play deletion: partly run.** Deleting the owner reads Google, releases the row, and another account then claims the purchase. Cancelling a renewing purchase was not run: no license tester's purchase was active (both had expired that day), and a real purchase may not be used. It moved to t011, whose device session can make a tester's purchase.
- **App Store notifications and reconciliation: pass.** Signed notifications from the sandbox purchase's history (App Store Server API) were replayed. A forged payload gets 400. The renewal sent before the initial purchase leaves the row active to the renewed date, a duplicate changes nothing, and each is processed once. With the renewal's notification missed (the end date set back), the account read Free with the App Store as source until reconciliation read Apple and restored Premium to the renewed date. This also covers the period in t001's results that ran out with no word from the store.
- **Cross-source duplicate (D15 journey 9): pass.** A Stripe Premium subscriber that presents a renewing App Store purchase keeps it. The source is the App Store, and `duplicateBilling` and `stripeRenews` are true, on the Web and with the mobile header. The Billing tab says "You're paying twice: through Stripe and the App Store" and keeps Stripe's cancel. After cancelling, the App Store is the only source and resume is refused with `BILLED_BY_STORE`.
- **The Billing tab with a Stripe plan beside a store plan: fixed and re-run.** The plan card showed Stripe's price and card under the App Store's renewal date. A cancelled Stripe plan's end appeared nowhere, because its Scheduled panel is hidden while a store renews. Where Stripe granted the higher tier, the store plan's date read as that tier's. The card now leaves Stripe's price to the billing section and names the store's plan when it is not the card's tier ("Premium · Monthly · Renews on…" under Growth), and the billing row says when a cancelled Stripe plan ends.
- **Store to Stripe (D15 journey 4): fixed and re-run.** Checkout for a plan deferred to the store plan's end failed, because Stripe refuses a session that asks for both the expired-session recovery (ADR027) and `trial_end`. A deferred session now goes without recovery. Re-run with the store plan's renewal off and its end 72 hours out: Premium yearly previews as nothing due until then, Checkout charges $0, and the subscription waits until exactly the store plan's end. Stripe is then the source, the Web says "Your App Store plan ends on… This plan starts then.", and a second Checkout is refused. With the store plan ending in under 48 hours, the preview charges today and names the overlap. Growth, a higher tier, was charged at once after the plan sheet said "Your App Store plan runs until…, and this plan charges today."
- **Cancelling a plan that waits for a store plan: fixed and re-run.** Set to end with its wait, the plan left the Billing tab, but every new Checkout was refused until the store plan ended. A waiting plan has paid nothing, so cancelling now ends it at once, and the account can buy again.
- **Stripe to store (D15 journey 4): pass on the server.** Once the Stripe renewal is cancelled, the App Store is the source, and with the store renewing nothing is paid twice while the Stripe plan runs to its end. The app's "Your current plan stays until…" date comes from the Stripe plan's cancellation (`plan-offers.test.ts`). The purchase itself needs a device (t011).
- **Stripe only (D15 journeys 2, 5, 6, 7): pass.** With the mobile header, a Stripe plan reads Stripe as its source, and the app's plan sheet offers nothing while it renews (unit test). A cancelled plan shows "Growth · Monthly ends…" with Resume, and resuming renews it. A downgrade waits for the period end as "Changes to Premium · Monthly on…", and Keep current undoes it. On a Stripe test clock, a renewal the card declined left the plan past due with a retry date. The Web said "We couldn't charge… Update it by… to keep Growth.", and the app read `past_due`.
- **Account deletion with Stripe: pass.** Deleting an account cancels its Stripe subscription, whether active, cancelling, waiting for a store plan, or past due. An App Store purchase beside it is released and keeps renewing (D10).

### End-to-end results (w7/m9/t011, 2026-12-12)

These ran on the owner's iPhone, signed in to a Sandbox Apple Account, and the owner's Android phone, signed in as a license tester. Both pointed at a local stack served on the Mac's network, never production. Each phone ran a development build in place of its store build; Google lets a license tester buy in a sideloaded debug build. Local overlays, never committed, let the backend and the app take the stack's plain-HTTP network address as the official server. Accounts were made for the run, and nothing was charged.

Apple's and Google's notifications reach only production. A run purchase names no production account, so production stored each one unclaimed. The tester's sandbox purchase history was cleared first, so no run purchase continued a subscription an existing account holds.

- **iOS purchases: pass.** Premium yearly, bought on the plan sheet, applied at once. The plan screen showed Premium, Yearly, "Renews on…", and "Billed through the App Store", and the sheet said "Your plan is active." Growth yearly was bought both as a change and as a new subscription after a plan had ended. Organization monthly is the interrupted purchase below.
- **iOS purchase interrupted by app termination: pass.** With the backend stopped, Apple completed an Organization monthly purchase, and the app said "Couldn't confirm your purchase yet. The app tries again the next time it opens." The app was terminated and the backend started. Within seven seconds of opening, the app confirmed the purchase, and the account read Organization.
- **App Store upgrades (D6): pass.** Premium yearly to Growth monthly, Growth monthly to Growth yearly, and Growth yearly to Organization monthly each applied at once. Apple's transaction history marks each replaced transaction as upgraded, and each new period started at the change.
- **App Store downgrade (D6): scheduled for the renewal, with two failures filed.** Growth yearly to Growth monthly, chosen on the plan sheet, left the plan on Growth yearly, and Apple's renewal information named Growth monthly from the end of the yearly period. The renewal itself, an hour away in the sandbox, was not awaited; t015 checks a downgrade applying at the renewal. The first downgrade tried, Premium yearly to Premium monthly just after the purchase history was cleared, ended in Apple's "You're currently subscribed to this" with nothing scheduled; two later ones were scheduled normally.
  - The app said "Your plan is active." and the plan card kept "Renews on…". For a downgrade, StoreKit returns the current plan's transaction, which the app had already confirmed, so nothing reached the backend until Apple's notification or reconciliation: [w7/m9/t013](../../.pm/w7/blocked/m9/done/t013.md). Fixed on 2026-12-12: the app confirms that transaction again, so the backend reads Apple's renewal information, refreshes the plan, and says the change starts at the next renewal; [w7/m9/t015](../../.pm/w7/blocked/m9/done/t015.md) re-runs it on the iPhone.
  - Once the backend had read Apple's renewal information, here through the admin reconciliation, the app and the Web both read "Yearly · Changes to Growth on…". A scheduled store change names only its tier, which a cycle change does not alter: [w7/m9/t014](../../.pm/w7/blocked/m9/done/t014.md). Fixed on 2026-12-12: both read "Changes to Growth · Monthly on…", the app through a separate document a server may reject, leaving the tier alone; t015 re-runs it on the iPhone and the Web.
- **App Store tier downgrade: not run.** The plan sheet offers no lower tier, because a store plan changes where it was bought (D14). Apple's subscription sheet asks for the sandbox password, which iPhone Mirroring cannot type into. The case moved to [w7/m9/t015](../../.pm/w7/blocked/m9/done/t015.md). Cancelling in that sheet needs no password: renewal turned off, the plan ended on its date, and the account then read Free.
- **Android purchase and restore: pass.** Premium yearly applied at once, with Google Play as the source. Restore purchases confirmed purchases the backend had not seen to the account that bought them and said "Your plan is active."
- **Google Play plan changes (D6): pass.** Premium yearly to Growth yearly used `charge-prorated-price`: Play charged a prorated $796.13 at once and kept the renewal time. Growth yearly to Growth monthly and back used `without-proration`: nothing was charged at once, and the new price starts at the next renewal. Growth yearly to Organization monthly used `with-time-proration`: nothing was charged at once, and the unused time was credited. Each change applied at once, and the backend linked the replaced purchase to its replacement. The app offers no lower tier, so `deferred` is not reachable from it.
- **Android purchase interrupted by app termination: partly run.** With the backend paused, the confirmation it held went through as soon as it resumed. With the backend stopped, the backend never saw the purchase. The app was terminated and the backend started, and the reopened app had nothing to send. Within about ten seconds of the purchase, Play already reported it acknowledged. Only production, which receives Google's notifications, could have acknowledged it, and production stores such a purchase unclaimed. The app replays only Play purchases nobody has acknowledged. Restore purchases then confirmed the purchase to the account that bought it. In production, the same notification grants the plan to the buyer through the purchase's Billing account ID, which a local stack cannot show. The production run moved to t015.
- **Account deletion with a renewing Google Play purchase: pass.** Deleting an account made for the run cancelled the renewal of the license tester's Organization monthly that it held. Google's API reported a user-initiated cancellation, and the purchase ended at its paid-through time instead of renewing. Play's Subscriptions page then listed it under Expired, with nothing active. A second run deleted an account holding a renewing Premium yearly, and Google reported it cancelled before its paid-through time. This is the case t012 could not run.

### End-to-end results (w7/m9/t015, 2026-12-12 and 2026-12-13)

On 2026-12-12 these ran on the owner's iPhone, signed in to the same Sandbox Apple Account as t011, against the same local stack, never production. The device's sandbox renewal rate was every 5 minutes, so a monthly plan renewed every 5 minutes and a yearly plan every hour. Apple's side was read through the App Store Server API.

- **App Store tier downgrade through Apple's subscription sheet: scheduled for the renewal and applied there.** The case ran as Growth monthly to Premium yearly, the tester's plan at the time, rather than the planned Organization monthly to Growth monthly; it is still a move to a lower tier (D6). Between 23:18 and 23:29 PST, in Settings → Developer → Sandbox Apple Account → Manage → Subscriptions → Beancount → See All Plans, the owner chose Premium yearly ($143.99/yr) and typed the sandbox password. Apple said "Starting December 12, your plan will change from Growth, monthly to Premium, yearly". Apple's transaction history then showed a renewal into Premium yearly at 23:31:59, the end of the Growth monthly period, and Premium yearly renewed again at 00:31:59.
  - The local stack was stopped from 23:10 to 23:35 and receives none of Apple's notifications, so no surface could show the change before the renewal in this run. After the renewal, the stored plan still read Growth yearly, ended at 23:26:59, and the account read Free with the App Store as source. At 23:41 the hourly reconciliation (D12) read Apple and corrected it to Premium yearly, renewing at 00:31:59, and the account read Premium. The 00:41 run carried it to the next renewal.
  - The Web's Billing tab then read "Premium · Yearly · Renews on Dec 13, 2026" with App Store billing, in light and dark. The app was not checked: the Mac's screen locked, which closes iPhone Mirroring.
- **A downgrade chosen on the plan sheet applies at the renewal: pass.** t011's Growth yearly to Growth monthly renewed as Growth monthly at 23:26:59, the end of the yearly period, as Apple's renewal information had said.
On 2026-12-13 the owner made the platform lead the decision-maker for the launch, so the rest ran without the owner's devices ([w7/m9/t015](../../.pm/w7/blocked/m9/done/t015.md#outcome)). It ran on the iPhone 17e simulator and in headless Chromium against the same kind of local stack, never production, with an account made for the run. A local stack receives none of Apple's notifications, and the simulator cannot make a purchase the backend confirms, so the local database was set to what the backend records once it has read Apple's renewal information: an App Store plan renewing on Jan 8, 2027, with a pending product.

- **A scheduled store change, in the app and on the Web: pass.** These re-run t013's plan card and t014's cycle wording, in light and dark.
  - A lower tier at the renewal, Organization monthly with Growth monthly pending: the app's plan screen and the Web's Billing tab both read "Monthly · Changes to Growth · Monthly on Jan 8, 2027", billed through the App Store.
  - A cycle change at the renewal, Premium yearly with Premium monthly pending: both read "Yearly · Changes to Premium · Monthly on Jan 8, 2027".
- **The notice after a lower plan on the plan sheet: pass, with StoreKit's and the backend's answers stood in for.** A local change that was never committed supplied the App Store's product prices, StoreKit's answer to a downgrade (the running plan's transaction), and the backend's acceptance of it. From there the app's own code ran. With Premium yearly renewing, choosing Premium monthly on the plan sheet said "Your plan change is saved. It starts at your next renewal." The plan card, read again from the local backend, changed from "Renews on Jan 8, 2027" to "Changes to Premium · Monthly on Jan 8, 2027", in light and dark. StoreKit's real answer and the backend's read of Apple's renewal information were seen in t011's device run, and `store-session.test.ts` covers the second confirmation.
- **Organization yearly with no App Store product: pass.** StoreKit returns no product for it, because the App Store does not sell it (D1). With every other product returned, a Free account's plan sheet showed Organization with its monthly price only, and an Organization monthly subscriber was offered no plan, with no empty or disabled row (`plan-offers.test.ts`).
- **Not run: Apple's "You're currently subscribed to this".** Only a real device produces this answer, in which Apple schedules nothing. If StoreKit then returns the running plan's transaction, the notice still says the change starts at the renewal while the plan card keeps "Renews on…" (t013's outcome).
- **Google Play purchase interrupted by app termination, on production: waived** on the owner's decision of 2026-12-13:
  - in t011, production acknowledged license-tester Play purchases within about 10 seconds through Google's real-time notifications, without the app;
  - the relaunch replay is the shared purchase-flow code that passed iOS's interrupted-purchase run in t011, and `store-session.test.ts` covers the iOS and the Play replay at launch;
  - Google refunds a purchase that is not acknowledged within 3 days, so no buyer is charged without the plan;
  - account deletion cancelling a Play renewal already passed in t011.

## Consequences

### Positive

- The apps sell every self-serve plan on the pricing page, which satisfies guidelines 3.1.1 and 3.1.3(b).
- One plan and one set of limits apply on every client, and the header-based waiver disappears.
- The Stripe path and existing subscribers are untouched. The change is additive behind the existing `getUserTier` seam.

### Negative

- Store purchases cost Apple's and Google's commission, and store prices drift from Web prices across storefronts.
- Free users of the app lose the mobile waivers for new ledgers, entries past 1,000, and assisted AI past the allowance.
- Beancount operates two store integrations: verification, notifications, acknowledgement, reconciliation, and their policy changes.
- Plan state now lives in two shapes: Stripe through `paid_customers` and live reads, stores through `store_subscriptions`.
- A subscriber can manage billing only on the plan's home surface. Stripe subscribers cannot manage it from the apps, and store subscribers cannot change it from the Web.
- Store receipts are not business invoices, and outside the US the apps cannot say that the Web provides them. A business that needs invoices switches to Stripe (D15).
- The app's own purchase funnel cannot be measured, because the app ships no analytics (`.pm` `w3-routine/001`). Measuring it would need a board decision to bring analytics back.

## Alternatives Considered

- **RevenueCat.** Rejected by owner decision on 2026-10-25. Beancount keeps the store integrations and plan data in its own backend.
- **A provider-neutral billing domain that also migrates Stripe** (this ADR's 2026-07-27 design: dual-write, backfill, shadow comparison, an authorization switch). Not adopted. It rewrites a working Stripe path to gain nothing the merged `getUserTier` lacks. Revisit if a fourth source appears or if tier resolution must stop calling Stripe live.
- **Stripe Checkout for mobile purchases.** Rejected by store policy outside the programs named under Store Policy Constraints.
- **Keeping the mobile plan exemptions.** Rejected. The app would sell plans whose limits it waives, and the waiver remains reachable through a header.
- **A tier-independent app with no purchase** (exempting the AI assistant too). Rejected because it contradicts the goal.

## Rollback and Failure Containment

- The per-provider switch stops new purchases. Verified store rows keep granting access until `access_ends_at`.
- If store notifications or reads fail, stored rows grant access only until `access_ends_at`; access is never extended on an unread state.
- Reconciliation is safe to repeat and is the recovery path for missed events.
- Ending the D2 exemptions is the backend switch `MOBILE_PLAN_LIMITS`. Unsetting it restores the exemptions without an app release.

## Open Questions and Release Gates

The owner confirmed the release decisions in [w7/m2](../../.pm/w7/done/m2/README.md). Production release requires end-to-end tests for ownership, duplicate billing, refunds and revocations, sandbox purchases, and reconciliation. Organization yearly is sold only on beancount.io (D1), so the release needs no higher App Store price points.

## References

- [PRFAQ005: Plan changes and yearly billing](../prfaqs/PRFAQ005-plan-changes-and-yearly-billing.md)
- [ADR 008: API surface parity](./ADR008-backend-v2-surface-parity.md) and `backend-cluster/backend-v2/docs/api-parity.md`
- [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- [Apple auto-renewable subscriptions and subscription groups](https://developer.apple.com/app-store/subscriptions/)
- [Apple App Store Server Library](https://developer.apple.com/documentation/AppStoreServerAPI/simplifying-your-implementation-by-using-the-app-store-server-library)
- [Apple App Store Server Notifications](https://developer.apple.com/documentation/AppStoreServerNotifications)
- [Google Play Payments policy](https://support.google.com/googleplay/android-developer/answer/9858738)
- [Google Play backend integration](https://developer.android.com/google/play/billing/backend)
- [Google Play subscription lifecycle and replacement modes](https://developer.android.com/google/play/billing/lifecycle/subscriptions)
- [Expo in-app purchase guide](https://docs.expo.dev/guides/in-app-purchases/)

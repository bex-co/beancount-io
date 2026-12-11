# w7 · m6 — The web dashboard shows each billing source and sends plan changes to their home

**Worker:** worker1 **Goal:** every web subscriber sees the same plan card, can change billing only where it was bought, and never sees billing on a page opened from the app **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Plan card for every billing source — **DONE** | 1h30m | w7/m1/t010 |
| t002 | Store subscribers get no Stripe flows — **DONE** | 1h | t001 |
| t003 | Limit prompts follow the billing source and the plan owner — **DONE** | 1h | t001 |
| t004 | Duplicate-billing and store payment-problem banners — **DONE** | 45m | t001 |
| t005 | Switching from a store plan to Stripe — **DONE** | 1h30m | t002, w7/m2/t001 |
| t006 | Pages opened from the app hide pricing and billing — **DONE** | 1h30m | t001 |
| t007 | Adoption surface — **DONE** | 30m | t003, t004, t005, t006 |
| t008 | Simplify — **DONE** | 30m | t007 |
| t009 | Test coverage — **DONE** | 1h | t007 |
| t011 | Enterprise accounts get a read-only Billing tab — **DONE** | 45m | t009 |
| t010 | Closeout — **DONE** | 15m | t008, t009, t011 |

**Unblocked 2026-11-01** — the owner decided that a store-to-Stripe switch at the same or a lower tier defers the first Stripe charge to the store plan's end, so nobody pays twice; at a higher tier Stripe charges at once, with a warning first. t001 to t004 and t006 shipped earlier (`989895da0`, `66508069e`, `a331ac37b`, `08b3f7ec5`, `8d741331d`). The decision is the only part of m2/t001 that t005 needs. The milestone's browser check needs an account with a store row, which a local stack can seed.

**Unblocked 2026-12-11** — every billing source has now been checked in a browser: Stripe and Free on 2026-11-08, App Store on 2026-12-10, Google Play and Enterprise on 2026-12-11. The Enterprise check found one gap, and t011 fixes it. The owner asked for the remaining work to proceed without them, so the Enterprise check uses rewritten API answers because no Enterprise account exists. t010 closes the milestone once t011 lands and is checked in a browser.

History:

*Blocked 2026-11-02:* every task but t010 is done (t005 `21afe06a5`, t007 `152da1cf3`, t008 `9b9a4e63a`, t009 `04d9176fc`). The owner's switch decision of 2026-11-01 is recorded in ADR 001 D15.

- **t010's browser check.** The definition of done asks for each billing source in a browser: Stripe, App Store, Google Play, Enterprise, and Free. Unit tests cover every state, but no environment has them all. Production can show Free, Enterprise, and Stripe once this dashboard is deployed, but it had no store rows until m3 and m4 recorded real sandbox purchases (now done, see below). The local docker-mac stack is shared and two days old, and it has no Stripe test keys. *Its unblock condition was:* either the dashboard is deployed and the owner or QA checks Free, Stripe, and Enterprise, with the store states checked once m3 or m4 writes a sandbox row; or a local stack with Stripe test keys is free to rebuild with seeded store rows.

**Checked 2026-11-02:** production now serves this dashboard (its main bundle carries `GetBillingStatus`, `stripeStartsAt`, and `storeOverlap`), so the Free, Stripe, and Enterprise checks can run now. The App Store and Google Play states still wait on a sandbox row from m3 or m4.

**Checked 2026-11-08, Stripe:** this was a read-only browser check on production, as the QA account, which a Stripe Growth yearly plan bills. Billing shows the plan card with "Renews on", the price and card, and "Stripe billing" as the source. The plan grid offers a downgrade "at your renewal" and an Organization upgrade, and the subscription list offers Manage Billing (the Customer Portal) and Cancel Subscription. That is D14's Stripe home. Nothing was clicked.

**Checked 2026-11-08, Free:** with the owner's approval, a temporary Free account was registered on production and deleted after the check; signing in with it afterwards fails. Billing shows "Free Plan" with its limits and usage, and no billing source. Each paid tier has an Upgrade button, and Enterprise has "Contact us". Premium's Upgrade opens the price preview: "Due today $143.88", then yearly, with "Continue to checkout". It was not continued. That is D14's Free row on the Web.

**Checked 2026-12-10, App Store:** production served w7/m3, and a new account bought Premium monthly through a Sandbox Apple Account on the owner's iPhone (w7/m8/t004). After one refresh, Billing showed the plan card with Premium, Monthly, "App Store billing", and the line saying the plan is managed on the iPhone.

**Checked 2026-12-11, Google Play:** production served w7/m4, and a license tester's account bought plans through Play's internal track (w7/m8/t005). This was a read-only check in the phone's browser. After a reload, Billing showed the plan card with the plan's limits, "Monthly · Renews on Dec 11, 2026" (then "Yearly" after the cycle change), "Google Play billing", and "Manage on Google Play". The usage section followed the store plan's limits. No plan grid, upgrade, or checkout was offered. A first load, made just as a 5-minute test renewal came due, showed "Free Plan" beside "Google Play billing". The tier read Free until Play's renewal notification arrived, which ADR 001 designs; the reload showed the plan.

**Checked 2026-12-11, Enterprise:** no account is on Enterprise, so this read-only check on production signed in as the QA account and rewrote the API's answers in the browser: `userProfile.tier` `ENTERPRISE`, billing source `NONE`, and no subscriptions. Nothing was written. Billing showed the plan card "Enterprise · Current Plan", the unlimited limits, and "Contact us", as D14 asks. But the plan grid below it offered **Downgrade** on Free, Premium, Growth, and Organization, which D14's read-only Enterprise row rules out. That fix is t011.

**Checked 2026-12-11, Enterprise after t011** (`589380119`): a local dashboard built from `main` with the fix ran under the beancount.io origin, so production's session worked, and the API's answers were rewritten to Enterprise as before. Every GraphQL mutation was aborted, so nothing was written. Billing showed the plan card "Enterprise · Current Plan" with the unlimited limits, "Contact us", and the usage section, and nothing else: no plan grid, no Downgrade, no Manage Billing or Cancel. The same check on a phone-sized dark page matched. The pricing-page deep link `?plan=growth&billing=yearly` opened no sheet and sent no plan-change preview. Production, which still serves the dashboard from before the fix, showed the five plan cards with Downgrade, and the deep link opened "Change to Growth · Yearly". As a control, the QA account's own answers, unrewritten, still showed its Manage Billing and Cancel beside its store plan. Production shows the fix once the owner deploys the dashboard.

**Closed 2026-12-11:** every definition-of-done line holds on `main`. Each billing source has its browser check above. The store-billed and limit-owner rules are covered by t002 and t003 and their tests (`collaborators-limit-message.test.tsx` among them). The app-marker rule is covered by t006 and `src/test/billing-surfaces.test.ts`. `yarn format:check`, `yarn lint`, `yarn test` (1029 files), `yarn build`, and `yarn perf:locales` pass from `dashboard/`. t005's backend gates passed when it landed (`21afe06a5`), and CI (backend parity) is green on `main`.

## Definition of done

- Each billing source sees the D14 web behavior, verified in a browser for Stripe, App Store, Google Play, Enterprise, and free accounts.
- No Stripe flow is offered to a store-billed account, and collaborators at the owner's limit see no upgrade prompt.
- With the app marker, no dashboard page shows pricing, billing, or an upgrade prompt, and an app sign-up never reaches pricing.
- `yarn format:check`, `yarn lint`, `yarn test`, and `yarn build` from `dashboard/` pass, with the backend gates for t005.

## Source + Goal linkage

- **Source:** [ADR 001](../../../../docs/adrs/ADR001-mobile-billing.md) (revised 2026-10-25), sequenced by `/pm for implementing ADR001 across all places` on 2026-11-01. Covers D5, D14 (Web), and D15 (web journeys).
- **Goal linkage:** A3 (community & distribution). App Review rejected iOS 1.20261002.50 under guideline 3.1.1: Web plans unlock features in the app, which sells nothing. Until both apps sell the beancount.io plans through their stores, no iOS release can ship, which freezes the app as a distribution channel and keeps Android behind the same release train.
- **Expected outcome:** web subscribers always see where their plan is managed, and pages the app opens no longer show billing inside the app.
- **Why now:** the app marker is a likely App Review trigger today (the commodities page opens inside the app), and m7 depends on its contract.
- **Adoption surface:** included, because the Billing tab and limit prompts are user-facing in every dashboard locale.

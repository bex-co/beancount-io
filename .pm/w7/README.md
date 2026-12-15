# w7 — Worker queue (worker1)

**Worker:** worker1 — general-purpose adoption worker; accepts the next highest-impact milestone across packages, topics, and A1/A2/A3 rather than owning a permanent specialty.

## Milestones

- [x] **m1** — [Plan limits resolve from Stripe and store subscriptions alike](./done/m1/README.md) (10 tasks) ← ADR 001 implementation via `/pm` 2026-11-01
- [x] **m2** — [Store products, notifications, and release-gate decisions are in place](./done/m2/README.md) (8 tasks) ← ADR 001 implementation via `/pm` 2026-11-01
- [x] **m3** — [App Store purchases verify and stay current on the backend](./done/m3/README.md) (7 tasks) ← ADR 001 implementation via `/pm` 2026-11-01
- [x] **m4** — [Google Play purchases verify, acknowledge, and stay current on the backend](./done/m4/README.md) (6 tasks) ← ADR 001 implementation via `/pm` 2026-11-01
- [x] **m5** — [Store subscriptions reconcile on a schedule and support can see them](./done/m5/README.md) (8 tasks) ← ADR 001 implementation via `/pm` 2026-11-01
- [x] **m6** — [The web dashboard shows each billing source and sends plan changes to their home](./done/m6/README.md) (11 tasks) ← ADR 001 implementation via `/pm` 2026-11-01
- [x] **m7** — [The apps show the plan, its billing source, and limit refusals that say whose plan it is](./done/m7/README.md) (9 tasks) ← ADR 001 implementation via `/pm` 2026-11-01
- [x] **m8** — [The apps sell and restore the plans through the App Store and Google Play](./done/m8/README.md) (13 tasks) ← ADR 001 implementation via `/pm` 2026-11-01
- [ ] **m9** — [Launch: end-to-end store tests, the end of the mobile waivers, and the store release](./blocked/m9/README.md) (15 tasks) ← ADR 001 implementation via `/pm` 2026-11-01 — **blocked:** t005's release 1.20261213.51 is live on Google Play at 20% and waits for App Review
- [x] **m10** — [A plan limits a ledger's size, and a refused write says why](./done/m10/README.md) (12 tasks) ← promoted from w7/006 2026-12-11

## Dropped

- ~~**005**~~ — A `billing`-only `subscriptionStatus` pays for the full Stripe view — dropped 2026-11-01, superseded by w7/m6/t008. The first reason given here was wrong: the banners did send the full query, and for an account with Stripe history that meant the full Stripe read on every page load. t008 adds a billing-only view that the banners use.
- ~~**008**~~ — Organization yearly needs Apple's higher price points — dropped 2026-12-13: the App Store does not sell Organization yearly, so the request for Apple's higher price points will not be filed. The owner had the platform lead decide what launch strictly needs, and the platform lead decided against the request. Apple's form asks for a fraud-monitoring plan and support's refund procedures, all for one plan. Organization monthly ($499.99) is sold on iOS, Organization yearly stays on beancount.io, and the Android app never sold it (ADR 001 D1), so both apps sell the same five subscriptions. Release 1.20261213.51 carried this out (`6ab05a559`, w7/m9/t005). The App Store product `io.beancount.organization.yearly` stays unpriced and was not attached to the version, and the App Review notes in `mobile/docs/app-store-localization.md` say it is web-only. [w7/m9/t015](./blocked/m9/done/t015.md#outcome) showed that the iOS plan sheet hides the row when StoreKit returns no product (`plan-offers.test.ts`).


# w7 · m7 — The apps show the plan, its billing source, and limit refusals that say whose plan it is

**Worker:** worker1 **Goal:** both apps show the same plan card as the Web, refuse limits with the right owner's plan, warn App Store subscribers before deletion, and open beancount.io pages only with the app marker **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | Plan card in Settings — **DONE** | 1h30m | w7/m1/t010 |
| t002 | Limit refusals say whose plan it is — **DONE** | 1h | t001 |
| t003 | Account deletion warns App Store subscribers — **DONE** | 45m | t001, w7/m3/t004 |
| t004 | Beancount pages opened from the app carry the app marker — **DONE** | 45m | w7/m6/t006 |
| t005 | Translations and visual checks — **DONE** | 1h | t002, t003, t004 |
| t006 | Adoption surface — **DONE** | 30m | t005 |
| t007 | Simplify — **DONE** | 30m | t006 |
| t008 | Test coverage — **DONE** | 1h | t006 |
| t009 | Closeout — **DONE** | 15m | t007, t008 |

**Closed 2026-12-11** by t009. t005 checked the copy in the 13 locales and screenshotted the plan card and the deletion warning in both themes and at AX2. It also fixed a doubled period after Bulgarian, Russian and Ukrainian dates. t006 found no drift on any surface. t007 shared one store-sheet opener between Settings and the plan sheet. t008 tested each behavior and marked the one browser hand-off that went out without the app marker. [t009](./done/t009.md#outcome) cites the evidence for each line of the definition of done.

**Unblocked 2026-12-11** — t004's check ran in a headless mobile browser as the QA account, read-only, under the owner's instruction to finish without them (the shared simulator stays on the owner's account). The Commodities page opened with the app marker showed no billing, and the marker held in the same tab; details in [t004](./done/t004.md). t005 is next.

History:

*Blocked 2026-12-10:* t003 landed in `0d61d5896`, and every open task now waits on t004: t005 follows t002 to t004, and the closing tasks follow t005.

- **t004 needs an authenticated web session** (`status: blocked`). On 2026-12-09, the app-marker and valuation-sheet unit tests passed in a 2,039-test mobile run. On iPhone 17e the valuation sheet displayed “Update prices on the web,” and tapping it opened beancount.io in the in-app browser. The browser stopped at sign-in. *Checked 2026-12-10:* the shared iPhone 17e build is still signed in to the owner's account, so its selected ledger is one the QA account cannot open; a QA sign-in inside the in-app browser alone cannot reach that ledger's Commodities page, and switching the app's own account on the shared simulator is the user's call. *Its unblock condition was:* a QA tester signs in inside the simulator's in-app browser with access to the selected test ledger, opens Commodities from the valuation sheet, and confirms that the settled page offers no billing. Who can clear it: the user, by providing a simulator whose app session and selected ledger the QA account can use, or by running the check themselves.

History: blocked 2026-11-01 with t001 and t002 shipped (`6f2df16b6`, `a55549be2`) and t004's code shipped; t004's simulator check and t001's real-account screen waited on that deploy. *Partly unblocked 2026-11-02:* production serves the dashboard that reads the `beancount_app` marker and the backend that exposes `storeBillingIdentity`, which cleared the deploy blocker. *t003 unblocked 2026-12-10:* m3/t004 is done (w7/m3 closed in `25b0852d3`), and the pre-deletion read it relies on, `subscriptionStatus.billing` with `source: APP_STORE` and `store.willRenew`, is served in production. t003 landed in `0d61d5896`.

## Definition of done

- Both apps show the D14 plan card for every billing source, with no link or call to buy outside the store.
- Refusals name the right owner's plan, and collaborators are never offered a purchase.
- Every beancount.io page the app opens carries the marker and shows no billing.
- `yarn format:check` and `yarn test` (lint, typecheck, unit tests) from `mobile/` pass, with simulator screenshots in both themes.

## Source + Goal linkage

- **Source:** [ADR 001](../../../../docs/adrs/ADR001-mobile-billing.md) (revised 2026-10-25), sequenced by `/pm for implementing ADR001 across all places` on 2026-11-01. Covers D10 (app warning), D13 (mobile documents), and D14 (apps).
- **Goal linkage:** A3 (community & distribution). App Review rejected iOS 1.20261002.50 under guideline 3.1.1: Web plans unlock features in the app, which sells nothing. Until both apps sell the beancount.io plans through their stores, no iOS release can ship, which freezes the app as a distribution channel and keeps Android behind the same release train.
- **Expected outcome:** app users see where their plan is managed and why a limit applies, and App Review no longer finds billing behind the app's own links.
- **Why now:** it needs only m1 and m6's marker, and m8's purchase flow builds on the plan screen. It lands on `main` without a store release; the next release is m9's.
- **Adoption surface:** included, because the plan screen and refusals are user-facing in all 13 locales.

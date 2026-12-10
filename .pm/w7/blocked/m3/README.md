# w7 · m3 — App Store purchases verify and stay current on the backend

**Worker:** worker1 **Goal:** the backend accepts a StoreKit 2 purchase from the iOS app, keeps it current from Apple's notifications, and grants or removes the plan accordingly **Status:** blocked (t001 done)

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | storeBillingIdentity and the account tokens — **DONE** | 1h | w7/m1/t010 |
| t002 | confirmStorePurchase for the App Store | 2h | t001, w7/m2/t002 |
| t003 | App Store Server Notifications V2 endpoint | 1h30m | t002 |
| t004 | Account deletion with an App Store subscription | 45m | t002 |
| t005 | Simplify | 30m | t003, t004 |
| t006 | Test coverage | 1h | t003, t004 |
| t007 | Closeout | 15m | t005, t006 |

## Blocked

**Blocked 2026-12-09** — [w7/m2/t002](../m2/done/t002.md) is complete. The App Store products are in place, and the owner confirmed the credential variables are present and non-empty in the production backend container. t002 still needs an Apple-signed sandbox transaction to verify the contract. The checkout has no StoreKit purchase client or recorded sandbox fixture, and no physical test device was available on the worker host. The production environment-variable check verifies injection only. All remaining tasks depend on t002.

**Unblock:** a mobile tester with a development-signed or TestFlight build uses a sandbox account to buy a priced product and makes the Apple-signed test evidence available to the backend worker through a private test channel. A development-only StoreKit harness can generate the evidence before the production purchase screen exists. Keep raw purchase evidence out of the public board and use redacted fixtures for the contract tests. Organization yearly pricing is tracked in [w7/008](../008.md).

**Condition met 2026-12-10:** a Sandbox Apple Account bought Premium monthly in the m8/t001 harness on a physical iPhone. The Apple-signed transaction (`environment: Sandbox`, product `io.beancount.premium.monthly`, with an `appAccountToken`) is in the gitignored `.internal/w7-m3/` directory of the loop host. The sandbox subscription renews daily on Apple's sandbox schedule. The next worker starts with `/pm unblock`.

History: blocked 2026-11-01 while t002 waited for the App Store sandbox products. The owner approved Apple's App Store Server Library (`@apple/app-store-server-library`) that day, and t001 shipped in `9bbc79a1b`.

**Carried forward:** `Mutation.confirmStorePurchase` takes `APP_BILLING_CREDENTIAL`, as `user.billing.store_identity.read` does (ADR 001 D13), or the app cannot call it.

## Definition of done

- Contract tests on recorded, redacted sandbox fixtures cover purchase, claim, conflict, and every notification type.
- The notification endpoint is a registered provider callback that refuses unsigned payloads.
- No log line contains a token, signed transaction, or key.
- `yarn typecheck`, `yarn test`, and `yarn generate-v1-openapi` from `backend-cluster/backend-v2/` pass, with the authorization model tests.

## Source + Goal linkage

- **Source:** [ADR 001](../../../../docs/adrs/ADR001-mobile-billing.md) (revised 2026-10-25), sequenced by `/pm for implementing ADR001 across all places` on 2026-11-01. Covers D7 (iOS), D8, D9, D10 (App Store), D11, and D13.
- **Goal linkage:** A3 (community & distribution). App Review rejected iOS 1.20261002.50 under guideline 3.1.1: Web plans unlock features in the app, which sells nothing. Until both apps sell the beancount.io plans through their stores, no iOS release can ship, which freezes the app as a distribution channel and keeps Android behind the same release train.
- **Expected outcome:** an iOS purchase can be verified and kept current, which m8's purchase flow needs.
- **Why now:** it depends only on m1's tables and m2's products, and m8 cannot start its iOS flow without it.
- **Adoption surface:** omitted. The only client is the iOS app in m8; the parity contract is updated in t001.

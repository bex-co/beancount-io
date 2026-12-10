# w7 · m3 — App Store purchases verify and stay current on the backend

**Worker:** worker1 **Goal:** the backend accepts a StoreKit 2 purchase from the iOS app, keeps it current from Apple's notifications, and grants or removes the plan accordingly **Status:** done

## Tasks (in order)

| id | title | est | depends_on |
| --- | --- | --- | --- |
| t001 | storeBillingIdentity and the account tokens — **DONE** | 1h | w7/m1/t010 |
| t002 | confirmStorePurchase for the App Store — **DONE** | 2h | t001, w7/m2/t002 |
| t003 | App Store Server Notifications V2 endpoint — **DONE** | 1h30m | t002 |
| t004 | Account deletion with an App Store subscription — **DONE** | 45m | t002 |
| t005 | Simplify — **DONE** | 30m | t003, t004 |
| t006 | Test coverage — **DONE** | 1h | t003, t004 |
| t007 | Closeout — **DONE** | 15m | t005, t006 |

## History

**Unblocked 2026-12-10** — the unblock condition held: a Sandbox Apple Account bought Premium monthly in the m8/t001 harness on a physical iPhone, and the Apple-signed transaction (`environment: Sandbox`, product `io.beancount.premium.monthly`, with an `appAccountToken`) reached the backend worker privately. Its signature verifies against Apple Root CA - G3. The raw transaction stays off the board and out of the repository; the contract tests use a redacted copy signed by a locally generated test chain.

Blocked 2026-11-01 while t002 waited for the App Store sandbox products, and again 2026-12-09 while it waited for Apple-signed sandbox evidence: [w7/m2/t002](../../blocked/m2/done/t002.md) had put the products in place and the owner had confirmed the credential variables were present in the production backend container, but no StoreKit purchase client, recorded sandbox fixture or physical test device was available. The owner approved Apple's App Store Server Library (`@apple/app-store-server-library`) on 2026-11-01, and t001 shipped in `9bbc79a1b`. Organization yearly pricing is tracked in [w7/008](../../blocked/008.md).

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

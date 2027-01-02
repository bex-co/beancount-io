# Beancount.io Backend

Backend for [Beancount.io](https://beancount.io/), the hosted plain-text accounting service.

## Overview

The backend is built with Node.js and TypeScript using Koa and GraphQL. It powers the API and background jobs for Beancount.io. Key features include:

- GraphQL APIs served via Apollo Server and Koa
- TypeScript for a type-safe codebase
- PostgreSQL with Drizzle ORM for database operations
- Redis for caching
- Background jobs for data processing

For password admission, API quotas, email recovery and deployment requirements,
see [Authentication and rate limits](docs/authentication-rate-limits.md).
Signup's explicit account-existence response remains a deliberate product
choice. Git over HTTPS takes a personal access token as its password, under
any username; the account password still works while `gitHttp.passwordAuth`
is `warn`, and SSH keys remain the alternative for frequent Git automation.

## Billing

The supported application client is `beancount-web-prod`, configured by
`STRIPE_PRIVATE_KEY`, `STRIPE_PUBLIC_KEY`, and `STRIPE_WEBHOOK_SECRET`.
Every billing-portal session uses the configuration pinned in
`SUBSCRIPTION_CONFIG`, which allows payment methods, invoices and billing
details only; plan changes go through `changePlan`. Billing
uses live subscriptions and recognized current/legacy prices; an old cached period
or unknown price cannot identify a purchased plan. Only verified live webhooks
may refresh a customer's cache. Stripe failures do not clear stored periods.

GA4 `purchase` events are recorded by the dashboard, in the browser, once the
payment is confirmed; the backend sends no analytics. A paid Checkout returns
to the dashboard confirmation (`/settings/billing?checkout=success&session_id=…`),
and `changePlan` reports the invoice an immediate change charged
(`invoiceId`, `amountPaid`, `currency`) so the dashboard counts it once.

Checkout sessions expire after 90 minutes with Stripe recovery on. On
`checkout.session.expired`, a customer who has never paid (on Stripe or in an
app store) and has not opened Checkout again gets one short recovery email, ever,
with a single-use 20% code (ADR027). It needs the Stripe coupon
`checkout-recovery-20` and the SendGrid unsubscribe group 38671, both pinned in
`SUBSCRIPTION_CONFIG` beside the price IDs. SendGrid drops the email for anyone
who left that group, so the API key needs only Mail Send.

The apps sell plans through their stores only when the store's switch is on:
`APP_STORE_PURCHASE=true` for the iOS app, `GOOGLE_PLAY_PURCHASE=true` for the
Android app. Both are off by default and always off with `SELF_HOST`. The
public `featureFlags` read on REST and GraphQL reports them as
`appStorePurchase` and `googlePlayPurchase` (MCP leaves them out, ADR 019). Turning one off hides new purchases in that app and
nothing else: verified store plans keep their access, and the apps still
confirm and restore purchases (ADR 001 D14).

Until `MOBILE_PLAN_LIMITS=true`, requests that carry the app's `x-app-id`
header and are signed in with a session or the app's own OAuth client
(`beancount-mobile`) skip the ledger, entry, ledger size and assisted-AI
limits (ADR 001 D2). Their assisted-AI calls stop at 2,000,000 tokens a month
per account instead, or at the plan's allowance when that is more. API keys,
MCP connections and other OAuth clients get the web limits whatever header they
send. Set it only after the app release that sells the plans is live in both
stores, and never before: a Free app user who has no way to buy would otherwise
lose the waiver. There is no grace period. Unsetting it brings the exemptions
back.

`confirmStorePurchase` records an App Store purchase from the transaction
StoreKit signed: the backend checks Apple's signature against Apple Root CA -
G3, the bundle, the product and the account token, and keeps sandbox and
production purchases apart (ADR 001 D7, D8). With `APP_STORE_PRIVATE_KEY`,
`APP_STORE_KEY_ID` and `APP_STORE_ISSUER_ID` (an App Store Connect In-App
Purchase key) it also reads the subscription's current state from the App Store
Server API; without them it records what the signed transaction says. App Store
Connect sends both environments' Server Notifications V2 to
`POST /api-gateway/store-billing/app-store/notifications`. Each is verified,
recorded once in `store_billing_events` with nothing personal kept, and only
triggers that same read (D3); an unsigned or forged one gets 400. Nobody but
the subscriber can cancel an App Store subscription, so deleting an account
releases its store purchases instead: they grant nothing, stay for audit, and
the next account that presents one claims it (D10); `subscriptionStatus.billing`
tells the apps and the dashboard beforehand that the plan keeps billing. The
verification tests use a test chain generated at run time. To check a real
sandbox transaction too, point `APP_STORE_SANDBOX_TRANSACTION` at its JWS file
(kept outside the repository) and run
`yarn test --testPathPatterns src/features/store-billing/client`.

For Google Play, `confirmStorePurchase` takes the purchase token from Play
Billing and reads the subscription with the Play Developer API's
`purchases.subscriptionsv2.get`, as the service account in
`GOOGLE_PLAY_SERVICE_ACCOUNT_KEY` (its JSON key on one line). It checks the
catalog's subscription and base plan and the Play Billing account ID, records a
license tester's purchase as `SANDBOX`, and acknowledges the purchase only after
its row is stored (ADR 001 D7, D8). A pending purchase grants nothing; account
hold and a pause stop access; a plan change marks the purchase it replaced
through `linkedPurchaseToken` (D6). The `play-rtdn-push` Pub/Sub subscription
pushes real-time developer notifications to
`POST /api-gateway/store-billing/google-play/notifications`. Each push must
carry Google's OIDC token for that URL, signed as the key's account or as
`GOOGLE_PLAY_NOTIFICATION_SERVICE_ACCOUNT`; anything else gets 401 with nothing
read or written. Each message is recorded once and only triggers a fresh read
from Google; a revocation or voided purchase that the read confirms ends access
at its time (D11). Deleting an account cancels its Google Play renewals first,
and stops, retryably, if one cannot be cancelled (D10). Without the key, Google
Play purchases and notifications are refused as unavailable. The tests use
purchases shaped as Google documents them; to check a real license tester's
purchase too, point `GOOGLE_PLAY_TEST_PURCHASE` at a saved
`subscriptionsv2.get` response (kept outside the repository) and run
`yarn test --testPathPatterns src/features/store-billing/client`.

The retired `beancount-web-dev` tenant and `STRIPE_DEV_*` variables are ignored;
no fake-paid script replaces them. Keep isolated Stripe testing outside live
application billing.

## Project Structure

```
backend-v2/
├── docs/           # API and operator guides
├── scripts/        # Deployment migrations and developer tools
├── src/
│   ├── config/     # Environment-backed application configuration
│   ├── drizzle/    # PostgreSQL setup and tracked migrations
│   ├── features/   # Domain adapters, workflows, services and models
│   ├── foundation/ # Composition, external clients and Redis
│   ├── scheduler/  # Scheduled jobs, including authentication mail
│   ├── server/     # Koa, GraphQL, REST and MCP transport setup
│   └── shared/     # Errors, caching, logging and utilities
├── server.ts       # Application entry point
└── package.json
```

## Getting Started

This guide assumes a Unix-like environment. If you are on Windows, see [Run on Windows](#run-on-windows).

### Prerequisites

- Node.js, in the range `engines` in [`package.json`](package.json) names
- PostgreSQL
- Redis
- Git

### Setup

1. Clone the repository:

```bash
git clone git@github.com:bex-co/beancount-io.git
cd beancount-io/backend-cluster/backend-v2
```

2. Install dependencies from the committed `yarn.lock` (Yarn 1):

```bash
yarn install --frozen-lockfile
```

CI installs the same way, so a dependency change commits the `yarn.lock` that `yarn add`, `yarn upgrade` or `yarn install` writes. The Docker image leaves `devDependencies` out: a package the server imports at runtime belongs in `dependencies`, or `yarn lint:deps` fails.

3. Set up environment variables:

Create a `.env` file in the backend directory with the necessary environment variables. Required variables include:

```dotenv
POSTGRES_BACKEND_URI=postgresql://user:password@localhost:5432/beancount
REDIS_URI=redis://localhost:6379
FAVA_API_URL=http://localhost:8000
FAVA_API_ADMIN_USER=admin
FAVA_API_ADMIN_PASSWORD=your_password
AUTH_SECRET=replace_with_a_strong_shared_deployment_secret
SERVER_URL=http://localhost:4104
DASHBOARD_URL=http://localhost:5173
# Optional: login/register JWT lifetime in minutes (default 525600 = 365 days)
# AUTH_JWT_EXP_MINUTES=5
# Optional: reverse proxies in front of this server that append to
# X-Forwarded-For (default 1; 0 when clients connect directly)
# TRUSTED_PROXY_HOPS=1
```

Keep `AUTH_SECRET` non-empty and consistent across API/worker processes and
restarts: it signs sessions and derives authentication-mail encryption and
recovery-proof keys. Never commit its real value.

The `change-me` placeholders in `.env.example` are fine for local development
only. With `NODE_ENV=production` the server refuses to start while
`AUTH_SECRET`, any `COOKIE_SECRETS` entry, `ADMIN_TOKEN` or `METRICS_API_TOKEN`
contains `change-me`, or while `AUTH_SECRET` is empty; with any other or no
`NODE_ENV` it starts, logging a warning for a placeholder. Give each its own
random value (`openssl rand -hex 32`). Replacing `AUTH_SECRET` signs every user
out once, and OAuth clients sign in again. Linked Plaid banks stop syncing until
each is disconnected and connected again:
[Changing `AUTH_SECRET` when banks are linked](#changing-auth_secret-when-banks-are-linked)
says what to do before the change and after it.

A browser page may call the API with the sign-in cookie only from the
`DASHBOARD_URL` origin, a `beancount.io` host other than the Git host when
`DASHBOARD_URL` is itself on `beancount.io`,
`localhost` / `127.0.0.1` whenever `NODE_ENV` is not `production` (unset
included, as for the `change-me` check above), or an origin listed in the
optional `EXTRA_ALLOWED_ORIGINS` (comma-separated exact origins such as
`https://app.example.com`). The `DASHBOARD_URL` origin needs no entry
wherever it is served; list any other page there (on a self-hosted server that
includes `beancount.io` pages), or, under `NODE_ENV=production`, a local one
other than `DASHBOARD_URL`.
A page opened at the address it calls also may, even when that is not
`DASHBOARD_URL`. A v1 REST write or an Ask request that carries the cookie from
any other page gets `403`. The two AI suggestion reads,
`GET …/bank-transactions/suggested-categories` and
`GET …/banks/{itemId}/suggested-mapping`, refuse the cookie with `403` from
every page, since each call spends the caller's AI allowance: send `x-api-key`
or `Authorization: Bearer`. Other trusted origins still read responses but
authenticate with a token; see [Failure codes](docs/mcp.md#failure-codes).

4. Apply the database migrations before starting the server:

```bash
node --env-file=.env scripts/migrate-deploy.js
yarn start
```

The deployment equivalent is `yarn migrate:deploy` with environment variables
already injected. This includes the `auth_mail` outbox migration; starting the
API without it cannot enqueue recovery mail. The normal server starts its
authentication-mail worker automatically, every five seconds.

Development/test `ConsoleSendGrid` suppresses delivery and never prints email
contents, addresses, links or OTPs. Human email/signup/recovery verification
requires a fully configured mail deployment: the production client uses
`SEND_GRID_API_KEY` and its configured sender. Automated tests capture synthetic
mail without contacting a provider. See the
[operator guide](docs/authentication-rate-limits.md#deployment-and-development)
for the worker, Redis and recovery prerequisites.

Besides the mails someone asks for, an account gets a welcome mail, a notice
when its password is reset, and a notice each time lasting access is added to it:
an SSH key, an API key, or a collaborator who is new on one of its ledgers or is
given a higher permission. A self-hosted server without `SEND_GRID_API_KEY` sends
none of them.

`SELF_HOST=true` is for a deployment its operator runs for their own users. It
is read forgivingly: `true`, `1`, `yes`, `y` and `on` turn it on, in any case and
with stray spaces or one pair of quotes; unset, empty, `false`, `0`, `no`, `n` and
`off` leave it off; anything else is a typo, stays off, and is logged as a warning
at boot (a garbled value never relaxes a managed deployment). Sign-up then sends no code and needs no verification
step: `signUp` creates the account and returns the session `token` directly
(also set as the auth cookie). Every plan limit is lifted by resolving each
user to the unlimited tier, and billing is never asked for a user's plan. Email addresses are
not verified, and recovery mail still needs `SEND_GRID_API_KEY`.

**Sign-up closes once the first account exists.** With no verification and no
limits, an open door would let anyone who finds the address use the operator's
disk and model key. `signUp` then answers `FORBIDDEN`, and the anonymous GraphQL
query `deploymentInfo { selfHost signUpOpen }` lets the sign-in and sign-up
pages leave out "Sign up" and the hosted service's terms and privacy-policy
line. It is part of the sign-up ceremony, so like `signUp` it has no REST or MCP
twin. The first account is therefore whoever signs up first: do it right after
the deploy. Deleting the only account reopens sign-up.

**Sign-in with your own identity provider (optional).** Set `OIDC_ISSUER`,
`OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` to add a "Sign in with
`OIDC_NAME`" button (default "SSO"). Register
`<public API address>/api-gateway/auth/oidc/callback` as the client's redirect
URI. In production that is the dashboard address; in a development stack it is
`SERVER_URL`. An ID is tied to its account by the provider's `sub`, not by email
unless you set `OIDC_LINK_BY_EMAIL=true`:

- A linked ID signs in to its account.
- A new ID with a verified email that no account uses gets a new account, with
  no password and a default ledger, when `OIDC_ALLOWED_EMAILS` lets it in. This
  works even when sign-up is closed, because the operator's provider vouches
  for the user. Without `OIDC_ALLOWED_EMAILS` no account is created.
- A new ID whose email an account already uses is refused. That user signs in
  with their password and links the provider in Settings. With
  `OIDC_LINK_BY_EMAIL=true` the ID is linked to that account and signs in to
  it instead. Turn it on only when you trust the provider's verified emails,
  because whoever controls an email there gets the account that uses it.
- An account whose user unlinked the provider in Settings is not linked by
  email, even with `OIDC_LINK_BY_EMAIL=true` set before or after the unlink.
  That user links again in Settings to sign in with the provider.
- A link started in Settings completes only if the browser comes back from the
  provider still signed in to that account. Otherwise it is refused and nothing
  is linked.
- An unverified email or a blocked account is refused.

`OIDC_ALLOWED_EMAILS` is a comma-separated list of verified emails that may use
the provider: `alice@example.com` for one address, `@example.com` for every
address at that domain, and `@*.example.com` for its subdomains but not
`example.com` itself. Case doesn't matter. When it is set, every sign-in and
every link checks it, not only sign-up. An entry in any other form stops the
server at start. With a provider anyone can join, such as a public one, list
only the addresses or domains you trust: `@gmail.com` lets anyone with a Gmail
address sign up here.

Don't change `OIDC_ISSUER` once accounts are linked. Links and unlinks are
stored per issuer, so the new issuer sees every account as never linked. An
account the provider created has no password, so its user can't sign in and
link the new ID.

`deploymentInfo { oidcProviderName }` returns the button name, or null when
OIDC is off.

Upgrading a running self-host changes three things. A stack that already has an
account stops taking sign-ups, and only an OIDC provider with
`OIDC_ALLOWED_EMAILS` adds another. Only
`true` used to turn `SELF_HOST` on, so a stack that had `1`, `yes`, `y` or `on`
set was running as a managed deployment and now becomes a self-host (set
`false` to keep the old behavior). And `bea ask`'s model proxy now forwards to
`OPENAI_BASE_URL` (default `https://api.openai.com/v1`) with `OPENAI_API_KEY`;
`BLOCKEDEN_ACCESS_KEY` is ignored.

A self-hosted stack also never advertises beancount.io's Git host. Where users
clone from is chosen in this order: `GIT_PUBLIC_URL` (the address of this API's
own Git proxy, `https://<api address>/git`, for a stack whose Gitea has no
public address; the bex Blueprint sets it), then `EXTERNAL_GITEA_HOST_NAME`
(a public Gitea), then, with both unset, the server asks Gitea for its
`ROOT_URL` at start (`GET /api/v1/user` as the admin account, retrying while
Gitea starts) and builds every ledger's `httpUrl` from it, or exits with an
error naming the variable if Gitea never answers. `GIT_PUBLIC_URL` must be an
https URL (http for localhost outside production) with no credentials, query or
fragment, or the server refuses to start. With the SSH proxy off
(`SSH_PROXY_ENABLED` and `SSH_PROXY_HOST_KEY` not both set), ledgers carry
`sshUrl: null` on REST, GraphQL and MCP alike. The managed service
(`SELF_HOST` unset) is unaffected by either rule. A pull request created on
REST, GraphQL or MCP (the AI assistant's pull-request tool included) links to
the dashboard's page for it, never to Gitea's own web page, on every
deployment: `prUrl` is `<DASHBOARD_URL>/ledger/<owner>/<ledger>/pull/<number>`,
and is empty only when Gitea returns no pull-request number.

Production OAuth requires `OAUTH_JWKS`, a complete private P-256/ES256 signing
JWKS provided by the deployment secret manager. It must never be committed or
copied into `.env.example`. When it is absent or malformed, OAuth endpoints
return `503 oauth_not_configured`; the existing API and legacy JWT login remain
available. Development and tests generate an ephemeral process-local key.

A deployment run by its operator that cannot generate a key document, such as a
one-click platform deploy, can set `OAUTH_JWKS_FROM_AUTH_SECRET=true` instead:
with `OAUTH_JWKS` unset, the key is derived deterministically from `AUTH_SECRET`
(`src/config/jwks`), so it is stable across restarts and adds no secret to
store. A supplied `OAUTH_JWKS` always wins, it is off unless exactly `true`, and
rotating `AUTH_SECRET` rotates the key.

Rotate an OAuth signing key by installing the replacement secret, deploying it,
and removing the replaced public key from the served JWKS. Deleting a historical
private key from Git without replacing the accepted live key does not invalidate
tokens signed with it.

### REST API quickstart

Personal access tokens are available to paid plans. Sign in, open
[Personal access tokens](https://beancount.io/settings/api-keys), create a token
with the least privilege your integration needs, and copy it when it is shown.
The plaintext cannot be recovered later; keep it in a secret manager and never
commit it.

Start with the safe ledger-listing endpoint:

```bash
export BEANCOUNT_API_KEY="bcio_your_token_here"

curl --fail-with-body \
  --header "x-api-key: $BEANCOUNT_API_KEY" \
  https://api.v3.beancount.io/api-gateway/v1/ledgers
```

The interactive [API reference](https://beancount.io/docs/api-reference) shows
the available endpoints, request schemas, and required permissions.

### OAuth deployment contract

`DASHBOARD_URL` is the public authorization-server and consent front door in
production. `SERVER_URL` is the direct backend URL used by the local development
stack. They are normal public deployment configuration, not OAuth secrets. Both
default to the official service in production; development defaults to the
local backend and dashboard. HTTPS is mandatory except for `localhost`,
`127.0.0.1`, or `::1` outside production. If a production reverse proxy
publishes Beancount under a path prefix, include that prefix in `DASHBOARD_URL`
without a trailing slash.

The localhost stack uses different ports but the same hostname. Production
deployments should normally expose both through one HTTPS front door.

Discovery starts at the RFC 9728 URL derived from the API resource. For an
issuer `https://books.example.test/beancount`, the API resource and discovery
chain are:

```text
resource: https://books.example.test/beancount/v1
protected resource metadata:
  https://books.example.test/.well-known/oauth-protected-resource/beancount/v1
authorization server metadata:
  https://books.example.test/.well-known/oauth-authorization-server/beancount
```

The proxy must route those well-known paths, the issuer-prefixed
`/api-gateway/oauth/*` endpoints, and the interaction pages to this backend and
dashboard respectively. On the dashboard host (`APP_DOMAIN`), `/.well-known/*`
must reach this backend so Apple and Google can fetch the native app-link
vouchers from the same origin as `/ledger/...` links.

### Validating a credential from outside

There are two ways to check a credential Beancount.io issued, and they answer
different questions. Pick deliberately.

**Offline, against the published keys.** OAuth access tokens are ES256 JWTs
carrying `iss`, `aud`, and `kid`. Their public keys are served at
`/api-gateway/oauth/jwks` and discoverable through the RFC 8414 document above,
so any standard validator (`jose`'s `createRemoteJWKSet`, an API gateway's JWT
filter) can verify one with no call to us.

This proves the token _was issued_ and has not expired. It cannot tell you the
grant was revoked five minutes ago, and it does not work at all for the other
two credential kinds: session tokens are HS256 (publishing the key would publish
the ability to mint them), and `bcio_` API keys are not JWTs and have no
signature to check.

**Online, by asking.** `POST /api-gateway/v1/token/introspect` (RFC 7662)
answers for all three kinds, including whether the credential is live _right
now_:

```zsh
curl -sS https://beancount.io/api-gateway/v1/token/introspect \
  -H 'x-api-key: bcio_your_own_key' \
  -H 'content-type: application/json' \
  -d '{"token":"bcio_the_key_you_are_checking"}'
```

```json
{
  "active": true,
  "sub": "usr_7wXzK9mN",
  "scope": "ledger.read ledger.write",
  "jti": "akey_7wXzK9mN",
  "iat": 1767225600,
  "exp": 1798761600,
  "bio_credential_kind": "apikey",
  "bio_assurance": "delegated",
  "bio_ledger_scope": "alice/main-ledger"
}
```

A credential that is not usable returns exactly this, and nothing more:

```json
{ "active": false }
```

Expired, malformed, revoked, never-issued, and belonging to another user all
produce that identical body on purpose — a response that distinguished them
would let a caller enumerate which credentials were once real and when each was
revoked.

What to know before you build against it:

- **It is never anonymous.** The endpoint requires its own credential. Without
  that rule it would turn any stolen token into "valid, user X, may write
  ledger Y". A caller that cannot authenticate gets `401`/`403`, never
  `{"active": false}`.
- **You may introspect your own credentials, and only your own.** A token
  belonging to someone else reads as inactive. So this serves a gateway or
  agent runtime acting for the same user; it is not a multi-tenant validation
  service.
- **`scope` is effective capability, not the raw grant.** A session token is
  not scope-constrained and reports all three ledger scopes. Do not read an
  empty-looking grant as "no permissions".
- **An OAuth access token is active exactly while the API would accept it.**
  `aud` names the one resource that does: `{issuer}/v1` for REST and GraphQL,
  or `{issuer}/api-gateway/mcp` for the token an MCP host holds, which REST and
  GraphQL refuse. Once its grant is revoked, the token reads inactive at the
  same moment every surface starts refusing it.
- **`bio_ledger_scope` is the pinned ledger's current name.** A
  ledger-pinned credential follows its ledger through a rename only while its
  holder can still read the ledger; once they cannot, it is refused and never
  shown the new name, and reads inactive here. Removing a collaborator, or
  their leaving, revokes the API keys and OAuth grants they hold pinned to that
  ledger; adding them back restores none of them.

Fields prefixed `bio_` are ours rather than RFC 7662; everything else is the
standard document. The same operation is on GraphQL as `Query.introspectToken`.
It is deliberately not an MCP tool, and not advertised as `introspection_endpoint`
in the RFC 8414 metadata — both reasons are in
[ADR 0017](../../docs/adrs/ADR017-backend-v2-token-introspection.md).

Introspection works on a deployment that has never configured OAuth: API keys
and session tokens still resolve, and an OAuth token reports `active: false`,
which is true there.

### Native app links

This server always answers:

- `GET /.well-known/apple-app-site-association` — Apple Universal Links for
  `io.beancount.ios` (team `PTLM7BZQMM`) on `/ledger/*`
- `GET /.well-known/assetlinks.json` — Android App Links for
  `io.beancount.android`, with the Play App Signing certificate's SHA-256

Both identify Beancount.io's official apps and are hard-coded in
`src/features/well-known/api/well-known-route.ts`; there is nothing to
configure. The apps only claim `beancount.io`, so serving the same files on a
self-hosted domain associates nothing.

### OpenAI apps domain proof

`GET /.well-known/openai-apps-challenge` answers with the token the OpenAI
Plugins dashboard issued for Beancount.io's app submission, as `text/plain`.
The token is not a secret, so it is a constant in `well-known-route.ts`, not an
environment variable. Only a deployment whose `DASHBOARD_URL` is
`https://beancount.io` serves it; every other deployment answers 404.

### OpenClaw's client metadata document

`GET /.well-known/openclaw-client-metadata.json` answers with the OAuth client
metadata document OpenClaw signs in with (`openclaw-client-metadata.ts`; setup
in [docs/mcp.md](./docs/mcp.md#per-host-notes)). The document names its
`https://beancount.io` URL as its client id, so only a deployment whose
`DASHBOARD_URL` is `https://beancount.io` serves it. A self-hosted deployment
accepts that same URL and needs outbound access to beancount.io to read it.

### MCP Registry domain proof

Optional. `MCP_REGISTRY_AUTH_PROOF` holds the public half of the key that
signs Beancount.io's publishes to the official MCP Registry
(`registry.modelcontextprotocol.io`), as the whole record
`v=MCPv1; k=ed25519; p=<base64 public key>` (`k=ecdsap384` for a P-384 key).
When set, this server answers `GET /.well-known/mcp-registry-auth` with it,
which is how the registry verifies that a publish under `io.beancount/*` comes
from whoever controls this domain. A value that is not that exact record fails
startup.

Unset → 404. Leave it unset on a self-host: serving Beancount.io's key on your
domain would let Beancount.io publish under your domain's registry namespace.
The listing itself is `server.json` at this package's root; the
[MCP guide](./docs/mcp.md) describes how it is published.

The static `beancount-mobile` client is public (no
secret), accepts only authorization code plus refresh grants, requires S256
PKCE, and registers only `io.beancount.ios:/oauth/callback` and
`io.beancount.android:/oauth/callback`. The authorization endpoint also accepts
`screen_hint=signup` and forwards it to the dashboard's `/oauth/mobile-consent`
page so a Sign Up tap in the app opens on registration instead of the login
form. It is a display hint, not a policy: a value this server does not
recognise is dropped rather than rejected, so an app newer than a self-hosted
server still gets a login form. The hint is never forwarded to MCP or
identity-client interaction pages.

OAuth capabilities use one closed operation matrix on GraphQL, REST, and MCP:
reads require `ledger.read`, ordinary mutations require
`ledger.write`, and ledger control-plane operations such as deleting a ledger,
managing collaborators, or managing public keys require `ledger.admin`. The
scopes are cumulative: `ledger.write` includes read capability, and
`ledger.admin` includes write and read capability. User-account lifecycle is
outside it: an OAuth credential needs `ledger.admin` and no ledger pin to reach
`user.delete`, but no ledger scope, OAuth client id, or ledger relationship
authorizes it; the exact-self lifecycle relationship does.

For ledger lifecycle, collaborator, leave, and SSH public-key operations,
`ledger.admin` is only the delegated credential ceiling. The centralized PDP
also requires the current exact-self User or Gitea-backed ledger relationship
at the application-service/workflow boundary. The operation's `admin` class is
rate-limit and audit metadata, not another grant. Relationship denials conceal
ledger existence; relationship-source outages return service unavailable and
run no Fava/Gitea mutation, Plaid cleanup, or database side effect. Existing
dashboard and mobile GraphQL contracts are unchanged.

### Ledger data-plane authorization

Ledger metadata, reports, journals, accounts, files, repository history, BQL,
archives, entries, receipts, and pull requests use transport-neutral
`ledger.*` actions in the same PDP. GraphQL, REST, MCP tools, and MCP resources
remain aliases: operational classes keep their existing rate budgets, while
the protected service/workflow selects the canonical action and evaluates the
credential scope, ledger pin, and current Gitea owner/collaborator/public fact
before data access or mutation.

Anonymous reads continue to work for currently public ledgers. Private
anonymous reads return authentication-required; signed relationship denials
remain actionable forbidden errors. Relationship-source failures return
service unavailable and are audited as errors. File path validation, archive
name validation, commit construction, receipt ownership/cleanup, and atomic
entry behavior remain domain invariants after authorization. No authorization
decision is cached, so revocation or visibility changes affect the next call.

A logged-in reader can ask questions about a public or shared ledger, including
when the UI requests agent mode. The agent first authorizes the read-only
`ai.ledger.ask` action, then attempts a separate `ai.ledger.agent` write upgrade.
If that upgrade is denied, the answer still runs in read-only mode without edit
tools or a writable Git remote; an authorization-source outage still fails
closed.

A `file` part sent to `POST /api-gateway/agent` must carry the download URL of
the caller's own temporary upload; any other URL is refused with
`BAD_USER_INPUT` (400). Images and PDFs may also be linked from elsewhere,
because the model provider fetches them. Text files (CSV, OFX, QIF, plain
text) reach the model as text; any other type, such as a spreadsheet workbook,
is refused with `BAD_USER_INPUT` too. One turn reads at most 20 MiB of
uploads, all its files together, and gives the model at most as much text from
them as it can hold beside the conversation: 1 MiB for a Claude model that takes
1M tokens, such as the default, 200 KiB for any other Claude model, and 128 KiB
when `LLM_FALLBACK_MODEL` is the only one with a key. A turn refused for a file
it sends names it in `error.metadata.filename` and says why in `reasonCode`:
`ATTACHMENT_NOT_OWNED`, `ATTACHMENT_GONE`, `ATTACHMENTS_TOO_LARGE` (its limit is
in `limitBytes`), `ATTACHMENT_UNDECODABLE` or `ATTACHMENT_UNREADABLE` (a type
the assistant does not read). The conversation
can go on: in later turns a note to the model takes that file's place. The
text files of the message being sent must also fit in what is left of the
month's AI allowance, about 60 KB on a fresh Free month. A message whose files
do not is refused with `ATTACHMENT_OVER_ALLOWANCE`: `limitBytes` is how much text
like theirs still fits (0 when less than 1 KiB does) and `blockedUntil` is when
the allowance renews. The client takes that message out of the conversation, or
its file is read with the next one. Files of earlier messages, images, PDFs and
a turn sent again with `trigger: "regenerate-message"` (the AI SDK's retry) are
not asked to fit, and an unlimited plan refuses none. Each
model call of a turn is checked against the monthly AI allowance: the first
holds the conversation with its attachments (a text file's text, a photo per
image, four pages per PDF), and before each later call the turn is charged what
it has used and holds the next one. A turn refused another call ends with the
step that just ran; its last UI part, `data-allowance-used-up`, carries
`blockedUntil`, when the allowance renews. A turn refused at the start gets HTTP
429 with `error.metadata.quotaScope: "account_monthly"` and the same
`blockedUntil`. A turn whose client disconnects stops, and uses the monthly AI
allowance for the prompt it had sent and what it had generated; a turn that
fails uses it for the model calls that finished first. A receipt parse inside a
turn holds its own share of the allowance.

### User-domain authorization

Protected user profile, lifecycle, API-key-management, and billing operations map to
transport-neutral `user.*` actions in the centralized TypeScript PDP under
`src/server/api/authorization/`. GraphQL, REST, and MCP adapters delegate to
Account/API-key/subscription application services, whose protected public
methods make one final decision before domain reads or side effects. Exact-self
relationships come from the resolved stable user ID;
API-key revoke resolves ownership from the current database row without copying
it into a tuple store.

Existing credential contracts are preserved. `Mutation.deleteAccount` remains
argument-free and accepts browser sessions and OAuth user credentials, so the
mobile deletion fix needs no client change or step-up flow. API keys cannot
delete the user or mint successor keys. A CLI sign-in cannot delete the user,
add an SSH key, act on billing or change the profile, and it mints only
short-lived read and write keys. User profile search/update remain
session-only; profile reads and API-key management keep their prior scope
ceilings. Paid-plan, scope/pin narrowing, expiry, and one-time-secret handling
remain enforced after authorization. Since 2026-10-09, API-key and SSH-key
management, account deletion, and plan tiers and usage are not on MCP at all;
they stay on GraphQL and REST (ADR 019 amendment).

The static tier-quota catalog is deliberately public and does not enter the
PDP. Subscription status, checkout and portal sessions, cancel, resume, and
upgrade remain browser-session-only; the PDP catalog owns that credential
rule. `op-class.ts` separately preserves every billing alias's pre-cutover
300-per-minute budget, including the public catalog. Stripe customer binding,
configured products/prices, and subscription ownership remain payment-domain
checks. A relationship-source outage surfaces as service unavailable rather
than a policy denial, before Stripe or local billing work begins. Existing
dashboard and mobile flows require no new client step.

There is no OpenFGA runtime, SDK, service, new database, contextual tuple, or
cross-request authorization cache. `authz/model.fga` and its FGA CLI tests are
the declarative relationship boundary; current data is evaluated locally and
fails closed when unavailable. See `authz/README.md` and ADR 0010.

Signing-key rotation is a two-step deployment: replace the secret-backed JWKS,
deploy, then verify `/api-gateway/oauth/jwks` exposes the new public `kid` only.
Tokens signed by a removed key stop authenticating immediately. Never place the
private JWK or a token in logs, commands captured by CI, or committed files.

Revoking a grant ends every token issued under it at once. Access tokens are
self-contained JWTs that live at most one hour (`ttl.AccessToken`), but each
names its grant (`grant_id`), and `resolveIdentity` reads that grant on every
OAuth request, one primary-key read beside the account check it already makes.
Revocation, a refresh-token replay, a password reset and account deletion all
delete the grant, so an access token issued under it is refused on its next
request rather than running out its hour. Clients must still clear their local
copy on logout. Operators should use signing-key rotation only for incident
response where every token must stop at once.

#### Session lifetimes

`src/features/oauth/utils/oauth-config.ts` is the single source for OAuth client,
audience, and lifetime policy: the static Mobile and Discourse clients, the
fixed client ids agents use, the client metadata documents (CIMD) this server
fetches, the dynamic-registration profile, issuer-relative audiences,
token/grant lifetimes, and refresh rotation. `AppConfig.oauth` contains only
deployment inputs — the issuer, interaction origin, signing keys, and optional
Discourse secret — so a test or deployment cannot silently change a client ID,
redirect URI, audience, or TTL. Dashboard browser sessions are not OAuth
clients and therefore do not appear in this catalog.

These resource values are OAuth identifiers, not HTTP mounts. GraphQL and REST
keep their existing transport URLs; the historical `<issuer>/v1` identifier
names their shared authorization boundary even though no endpoint is mounted
at that URL. It remains stable because released native clients and persisted
refresh grants are bound to that exact audience.

| Client/profile         | Registration | Credential at token endpoint                             | Resource audience                |
| ---------------------- | ------------ | -------------------------------------------------------- | -------------------------------- |
| Beancount Mobile       | Static       | Public client + PKCE                                     | Application API (`<issuer>/v1`)  |
| Discourse forum        | Static       | `client_secret_basic` + PKCE                             | UserInfo only (no API resource)  |
| Agent fixed ids        | Static       | Public client + PKCE                                     | MCP (`<issuer>/api-gateway/mcp`) |
| Other MCP integrations | CIMD or DCR  | Published or registered metadata (usually public + PKCE) | MCP (`<issuer>/api-gateway/mcp`) |

The fixed ids are `claude`, `codex`, `cursor`, `pi` and `cline`. A metadata
document is fetched only when its publisher is listed in
`OAUTH_CONFIG.clientMetadataDocuments`; any other is refused as `invalid_client`
(ADR 019 D6).

| Credential                   | Lifetime               | Notes                                               |
| ---------------------------- | ---------------------- | --------------------------------------------------- |
| Access token (all clients)   | 1 hour                 | Ends at once when its grant is revoked.             |
| Refresh token (native app)   | 365 days               | Re-issued in full on every refresh.                 |
| Refresh token (MCP hosts)    | 45 days                | Rotated on every refresh for public clients.        |
| Refresh token (Discourse)    | 30 days                | oidc-provider's default rotation policy.            |
| Grant (native app)           | session window + 1 day | Slid forward on every refresh.                      |
| Grant (MCP hosts)            | 46 days, ≤ 1 year      | Slid on refresh; never past one year after consent. |
| Grant (Discourse)            | 14 days                | Not slid.                                           |
| Authorization-server session | 14 days                | The browser SSO cookie, not an app session.         |
| The same, nobody signed in   | 10 minutes             | Left by a signed-out logout, for example.           |
| Registered client (DCR)      | 7 days until approved  | Kept with no expiry once someone approves it.       |

A native-app session is an **idle window, not a fixed term**. Its refresh token
rotates on every refresh and the grant behind it is re-saved with a full fresh
lifetime, so a device used at least once inside the window stays signed in
indefinitely, while one that goes quiet for the whole window must re-authorize in
the system browser. This is deliberate: oidc-provider writes a Grant only at
authorization time and rejects any refresh whose grant has expired, so a fixed
grant lifetime — not the refresh token's — is what would otherwise cap the
session, and its own rotation default stops rotating a chain older than 365.25
days. Both are overridden by the policy functions in
`features/oauth/utils/oauth-config.ts`. The windows are reviewed code values in that
catalog, not environment variables, because deployments should not silently
disagree about credential lifetime.

An MCP host's connection (a fixed id, or any CIMD or DCR client) works the same way with two
differences ([ADR 019](../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md)
D5). Its idle window is **45 days** — a bookkeeping connector's rhythm is the
monthly close, and a 30-day window lapses for anyone whose closes fall 31 days
apart. And it is **re-approved yearly**: the grant slides on each refresh but
never past one year after the person consented, because these hosts keep
refresh tokens with ledger write authority on their own servers. Public
clients' refresh tokens rotate on every refresh at any age, as the MCP
specification requires. Its one exception, a sender-constrained token, does not
arise: the provider runs with DPoP off and issues only bearer tokens, because no
resource verifies a DPoP binding.
Discourse keeps oidc-provider's defaults.

The native app's rotated refresh token is accepted again for **30 seconds**
after its first use, because the response carrying its successor can be lost to
backgrounding or a network handoff; past the window, reuse revokes the grant
(ADR 019, 2026-11-01). MCP hosts and Discourse keep strict reuse detection.

Revocation is what ends a long session early: logout revokes the refresh
credential, which revokes the grant with it.

Browser sign-on (the forum's, for one) lasts only while that browser is signed
in to Beancount.io as the same account: after a dashboard logout, or under
another account, the next authorization asks for sign-in again. Refresh tokens
do not depend on it, so a dashboard logout signs out no app or MCP host. A
blocked account is refused at every step.

A password reset ends all of them at once. In the same transaction as the
password change it deletes every dashboard and CLI session (`jwts` rows) and,
for every client, every OAuth grant, refresh token and authorization-server
session the user holds (`oauthGrant.revokeAllForUser`). A reset that cannot
revoke them fails and leaves the old password in place. Access tokens already
issued are refused on their next request, since the grant each names is gone. Personal API
keys (`bcio_`) and SSH keys are not revoked: they are long-lived credentials the
user created on purpose, and each is listed and revocable in the dashboard
under Settings → Personal access tokens and Settings → SSH Keys. Collaborators
keep their access too, until they are removed in a ledger's settings. The mail
sent after a reset lists all three.

Credentials issued before these lifetimes shipped keep working on their own
terms: an existing refresh token is honored until its original expiry and the
replacement it rotates into carries the new window, so an installed app migrates
itself the first time it refreshes — no re-authorization, no forced logout. A
grant that had already lapsed is still refused; a longer window never resurrects
an authorization that has run out.

#### Git over SSH proxy (optional, ADR 0004)

Backend-v2 can serve git over SSH itself instead of Gitea, so that the
main-only rule and every application-layer check apply to SSH as well as HTTP.
It authenticates the client against the keys Gitea holds, then speaks
git-over-HTTP to Gitea with that user's own credentials — no key of ours is
stored or registered anywhere. It stays off unless **both** `SSH_PROXY_ENABLED`
and `SSH_PROXY_HOST_KEY` are set:

```dotenv
SSH_PROXY_ENABLED=false
SSH_PROXY_PORT=2222
SSH_PROXY_HOST_KEY=
```

#### Free-tier directive limit (ADR 0005)

The proxy also enforces the free-tier directive cap, replacing the last Gitea
pre-receive hook. It asks ledger-v2 what the ledger currently counts and refuses
a push whose ledger is already over — the question it _cannot_ answer is whether
a push would take it over, because a thin pack carries no object store.

There is no switch. It fails **open** on any error instead: once the hook is
gone, deleting entries through the app is an over-limit user's only way back
under, so a check that failed closed would lock both doors at once.

The ledger size limit (ADR 001 D2) is **not** enforced here: the proxy cannot
measure a pack before it lands, so a gate would also refuse a push that only
deletes files, and deleting always has to work. App writes are measured by
ledger-v2 before they commit, and pull request merges by
`src/features/gitea/policy/ledger-size-gate.ts`.

#### Push limits (ADR 001 D2, amended 2026-12-26)

Both proxies count the bytes of each push as they forward it
(`src/features/gitea/policy/push-allowance.ts`), against **3 times the ledger
owner's size limit** (Free 300 MB, Premium 3 GB, Growth 15 GB, Organization
60 GB; Enterprise and self-hosted installs are unlimited):

- one push may carry at most that much;
- so may all pushes to the owner's ledgers over a rolling 24 hours, counted in
  hourly steps in Redis (`git:pushed_bytes:owner:<id>`), so HTTPS, SSH and
  every instance share it;
- once that day is spent, a push of up to 1/100 of the size limit (Free: 1 MB),
  such as one that only deletes files, still lands, until such pushes take the
  day to 1.1 times its budget.

A push past a limit is cut before the chunk that crosses it reaches Gitea, so
none of it lands and it is not charged to the day. Git prints why: over HTTPS
as a `report-status` refusal with `remote:` lines (the proxy reads and drops
the rest of the upload, since git reads the answer only once it has sent it
all), and over SSH on the channel's stderr. A failed limits lookup lets the push
through uncounted, and an unreachable Redis lets the daily limit fail open
while each push stays held to its own.

Before either limit is looked up, the proxy asks Gitea whether the caller may
push to that ledger (`src/features/gitea/policy/push-permission.ts`), so only
people with write access spend or see the owner's allowance. HTTPS asks before
it reads the push, SSH after the main-only rule. Someone who can only read the
ledger is told so, and when Gitea does not answer within 30 seconds the push is
refused with a request to try again.

`SSH_PROXY_HOST_KEY` should hold **Gitea's existing** host private key.
Presenting a new one on a port clients have used before produces
`REMOTE HOST IDENTIFICATION HAS CHANGED` — indistinguishable from an attack —
and git refuses to continue. Retrieve the key with
`_infra/print-ssh-host-key.sh`; it is a private key, so it belongs only in an
uncommitted `.env`.

#### Deleting receipts

Receipts are stored under `assets/repo_<ledger ID>/` in the
`TEMP_ASSETS_AWS_S3_BUCKET` bucket, beside the uploads under `tmp/`. Deleting a
ledger or an account never touches them: it records each ledger in
`receipt_cleanups`, and the daily `receipt-cleanup` job
(`src/scheduler/jobs/receipt-cleanup-job.ts`), the only code that deletes
receipts, does the rest. It asks Gitea about each recorded ledger, as an
administrator:

- a ledger that is there, because its deletion was refused or a backup brought
  it back, keeps every receipt, and its record is dropped;
- one that has been gone for 7 days, and still is, loses the receipts written
  between its creation and an hour after its deletion;
- on any other answer, or when `GET /user` does not confirm
  `FAVA_API_ADMIN_USER` as an administrator, nothing is deleted and the next run
  asks again.

All of it is off unless `RECEIPT_DELETION=true`. Off, the job deletes nothing
and logs how many ledgers' receipts it keeps. Every start with it off, and every
daily run, forgets how long ledgers have been gone, so turning it on starts a
new 7 days for each of them. If the database does not answer that start, an
error in the log says so: then leave it off until a daily run has passed.

Turn it on only for a bucket no other stack uses: repository IDs repeat between
stacks, so two on one bucket would delete each other's receipts, which no check
here can see. The bucket key needs `s3:ListBucket`, and `s3:DeleteObject` on
`assets/*` and `tmp/*`; without them the receipts stay and the job's summary
line says so. Deleted receipts cannot be recovered unless the bucket keeps old
versions.

With the switch on, deleting an account also deletes its unfinished uploads
under `tmp/<user ID>/` at once.

#### Changing `AUTH_SECRET` when banks are linked

The connection to each linked Plaid bank is stored encrypted with a key derived
from `AUTH_SECRET`. Under another value the server cannot read it: the bank stops
syncing, and every action on it except disconnecting answers `reasonCode:
BANK_LINK_UNREADABLE`. Nothing stored is changed by that. **If the value changed
by mistake, put the old one back and restart:** the banks work again and nothing
is lost.

**A planned change,** while the server still runs under the old value. Everyone
who linked a bank does steps 1, 2 and 4 for their own:

1. Submit the transactions waiting for review, or note them. Disconnecting a bank
   deletes them, and its account mappings.
2. Disconnect every bank, on the ledger's **Manage Banks** page.
3. Change `AUTH_SECRET` and restart.
4. Connect the banks again and map their accounts. Each bank's history arrives
   again under new ids, which nothing matches with what was imported before:
   discard the transactions the ledger already has.

**A leaked secret:** change it at once, and disconnect the banks afterwards.

**After the change,** as when the server had already stopped, disconnect each bank
and connect it again; steps 1 and 4 hold here too. A bank disconnected now is
removed here but stays connected at Plaid, because removing it there needs the
token only the old value can read; the log names its Plaid item id. If you still
have the old value and it has not leaked, put it back, disconnect the banks, then
change it. A production server does not start with a `change-me` placeholder, so
that one cannot be put back.

### Run on Windows

We recommend using the Windows Subsystem for Linux (WSL). After installing WSL,
open a terminal and follow the same installation steps. If you prefer
PowerShell, make sure `nvm` and Git Bash are available before running the
commands.

## Development

### Start the Server

To run the server in development mode:

```bash
yarn start
```

The server will be available at the port specified in your configuration (default: 4104).

### Available Scripts

- `yarn start`: Start the server using ts-node
- `yarn build`: Compile the server
- `yarn dist:start`: Start the compiled server using Node.js (requires build first)
- `yarn typecheck`: Check TypeScript types
- `yarn test`: Run unit tests
- `yarn test:integration`: Run the `*.integration.test.ts` suites against real PostgreSQL and Redis, each suite starting its own containers through Testcontainers (needs only Docker); CI runs them in `.github/workflows/ci-backend-integration.yml`
- `yarn lint`: Run ESLint to check and fix code style issues
- `yarn kill`: Kill the node server occupying port 4104
- `yarn mcp:conformance <base-url>`: Check whether a deployment's MCP endpoint is connectable, including whether live results validate against the published `outputSchema` (`--token`, `--ledger`) (see [Connecting an MCP client](#connecting-an-mcp-client))
- `yarn mcp:agent-eval`: Run the onboarding journeys through real Claude Code and Codex sessions against the hosted MCP endpoint and score answers and ledger effects (billed, opt-in; see [MCP agent journeys](./docs/mcp-agent-eval.md))

### Job Scheduler

Background jobs are scheduled using node-cron and run automatically when the server starts:

- **JWT Cleanup**: Runs daily at midnight (00:00) to delete expired tokens from PostgreSQL
- **Authentication Mail**: Runs every five seconds, processing up to five durable outbox jobs per batch
- **Receipt Cleanup**: Runs daily at 04:25; deletes the stored receipts of ledgers gone for 7 days when `RECEIPT_DELETION=true` (see [Deleting receipts](#deleting-receipts))
- **Dev Test Job**: Runs every 5 minutes in development mode (console.log test)

See `src/scheduler/` for implementation details and `src/scheduler/README.md` for information on adding new jobs.

## API Documentation

The backend exposes GraphQL APIs through Apollo Server. You can explore the API schema by running the server and visiting the GraphQL playground.

Ledger creation through GraphQL `createLedger`, REST `POST /api-gateway/v1/ledgers`,
or MCP `createLedger` uses the **STARTER** template by default (also for an omitted
or null template). Starter includes options and account scaffolding, with no
transactions or opening balances. Choose **SAMPLE** for a populated demonstration
ledger. Template changes apply only to newly created ledgers; existing books are
not rewritten. An optional `currency` (an ISO 4217 code such as `EUR`) sets a
Starter's operating currency; without it the Starter is in `USD`, exactly as
before the argument existed. It is refused with `SAMPLE` or a `setup`, which
takes `setup.operatingCurrency` instead (w3-routine/m62).

### OpenAI-compatible model proxy

`POST /api-gateway/ai/openai/chat/completions` is the endpoint behind `bea ask`
in bea 0.5.0 and earlier (which sends `model: "gpt-4o"` and
`max_completion_tokens: 1500`); later versions have no `ask` command. It forwards
only `gpt-4o` and, when the operator sets it, `LLM_FALLBACK_MODEL` (for a
gateway behind `OPENAI_BASE_URL` that serves another model). A request without
`model` gets `gpt-4o`. Any other model is refused with HTTP 400
`BAD_USER_INPUT` (`metadata.field: "model"`), and the message names the allowed
models. The refusal happens before quota or model work.

It accepts either `max_completion_tokens` or the legacy `max_tokens` as an
integer from 1 to 4096 and forwards the supplied field unchanged. A larger
value is refused with HTTP 400 `BAD_USER_INPUT`, with `metadata.field` naming
the field. Supplying both is also a bad request. When neither is present, the
proxy sends `max_completion_tokens: 1500` instead of relying on an uncapped
provider default. An explicit cap replaces this default.

The route requires an authenticated credential with write capability. Right
before contacting the model it holds the most the call can cost against the
caller's monthly AI allowance: the forwarded body's bytes divided by 4, plus
the output cap. The hold is admitted while the month's count, other holds
included, is below the plan's limit. When the call returns, the hold is
replaced with the provider's reported total token usage; a failed call
releases it. Concurrent requests near the limit therefore pass it by at most
one call. This wire-compatible endpoint retains its documented GraphQL and MCP
transport exceptions.

A recognized provider quota refusal returns HTTP 429 with
`error.code: "RATE_LIMITED"` and `error.metadata.quotaScope: "shared_service"`. This limit
belongs to the deployment's shared model capacity; the caller's monthly AI
allowance is tracked separately. When the provider supplies a valid future
reset, `blockedUntil` contains its UTC ISO timestamp and the message includes
it. Optional `retryAfter` is a positive integer number of seconds, taken from
the provider's numeric field, integer `Retry-After` header, or reset timestamp
(in that order). Failed requests do not record token usage. The message says
so: the refusal is shared service capacity, not the account's AI quota, and the
refused request used none of it.

When the caller's own monthly allowance is spent, the route refuses before
contacting the model with HTTP 429, `error.code: "RATE_LIMITED"`, and
`error.metadata.quotaScope: "account_monthly"`, plus `currentCount`,
`maxAllowed`, `billingMonth`, `limitOwner: "REQUESTER"`, and `blockedUntil`,
the first instant of the next UTC billing month. The message names the
account's monthly quota and that reset. Shared provider capacity is not
reported anywhere; `GET /api-gateway/v1/account/ai-cfo-usage` and GraphQL
`aiCfoUsage` report only the account's monthly usage and limit. `bea ask`
states each scope in its own words.

Provider quota documents are recognized through bounded `error`/`message`
envelopes. Other provider failures retain their HTTP status with a generic
product error; provider messages, links, and credentials are never copied into
that error. Shared capacity is not currently reported by the monthly usage API.

### Public ledger sitemap

The anonymous `GET /api-gateway/sitemap.xml` endpoint lists public ledger pages.
Its [sitemap operations guide](./docs/sitemap.md) documents complete pagination,
cache and failure behavior, canonical URLs, and post-deployment verification.

## Connecting an MCP client

The backend serves a stateless Streamable HTTP endpoint at
`/api-gateway/mcp`. Connect with an OAuth grant for that resource or a `bcio_`
API key. Ledger tools accept `ledger: "owner/name"`; a ledger-pinned credential
defaults to its pin and cannot select a different ledger. Unpinned credentials
must select a ledger per call; account tools need no ledger. A ledger-pinned
credential follows its ledger through a rename only while its holder can still
read the ledger; once they cannot, it is refused and never shown the new name.
Removing a collaborator, or their leaving, revokes the API keys and OAuth
grants they hold pinned to that ledger; adding them back restores none of them.

```json
{
  "mcpServers": {
    "beancount": {
      "type": "http",
      "url": "https://your-deployment/api-gateway/mcp",
      "headers": { "Authorization": "Bearer bcio_your_ledger_scoped_key" }
    }
  }
}
```

With OAuth, Claude, Claude Code, ChatGPT, Codex, VS Code and the Grok Build
terminal app (`grok`) need only the URL. Cursor, now the Grok Build desktop app,
also needs `"auth": { "CLIENT_ID": "cursor" }`, and Cline the client id `cline`;
see [per-host notes](./docs/mcp.md#per-host-notes).

Beancount.io's hosted endpoint is listed on the official MCP Registry as
`io.beancount/beancount`, so registry-aware clients add it from a list and sign
in with OAuth; see [From the MCP Registry](./docs/mcp.md#from-the-mcp-registry).

Every result carries a readable text block and a typed `structuredContent`;
every failure carries `{code, message, hint}` with `isError` set, so an agent
branches on a code rather than on prose.

`runBqlQuery` reports canonical rows from its single query execution while
preserving the raw string result. Multiline cells and directives count as
result rows. If the ledger service supplies no count, the readable text says
`row count unavailable`. See [the result envelope](./docs/mcp.md#the-result-envelope)
for text and structured-query behavior.

For a blank narration, read
`beancount://{owner}/{name}/narration-transactions?narration=`. The
[transaction lookup examples](./docs/mcp.md#transaction-lookups) explain explicit
values and the retained nonempty path alias.

The balance-sheet [current-earnings example](./docs/mcp.md#balance-sheet-current-earnings)
shows the same read URI for Codex and Claude Code, including report-only equity
closing and account-filter scope.

The [Beancount.io MCP guide](./docs/mcp.md) explains setup, OAuth and API-key
permissions, how requests reach the ledger, the tool and resource-template
catalogs, the accounting prompts and how Claude Code and Codex use them,
the result envelope and its failure codes, writing directives as
Beancount text, file-edit previews, bank imports, protocol examples, and
deployment diagnostics. It also documents the limits of the conformance check
and current client-facing differences from REST.
Use `tools/list`, `resources/templates/list`, and `prompts/list` against the
deployed endpoint for the current catalog.

To see how real coding agents cope with the surface, [MCP agent journeys](./docs/mcp-agent-eval.md)
runs three onboarding tasks through Claude Code and Codex, checks the answers
and the ledger afterwards, and records calls, turns, time, and cost. Run it
before and after changing tools, resources, prompts, or server instructions.

For the design decisions, see
[ADR 0007](../../docs/adrs/ADR007-backend-v2-mcp-surface.md) (transport contract)
and [ADR 0008](../../docs/adrs/ADR008-backend-v2-surface-parity.md) (tools,
resources, and surface parity).

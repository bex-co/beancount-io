# ADR019: MCP hosts — one endpoint for ChatGPT, Claude, Cursor, Copilot, and Muse, and what the authorization server must accept to let them in

- Status: Proposed
- Status notes: Proposed since 2026-11-14 (was Accepted 2026-10-06, after the facts were re-verified — see [Amendments](#2026-10-06--facts-re-verified-and-accepted)). D1–D8 are on `main` and deployed, and D9 is done at the edge. D3, D4, D6, and D8 were verified on production on 2026-10-08. The real-host sign-ins are still open — see [Implementation status](#implementation-status).
- Date: 2026-09-25
- Decision owners: Backend (`backend-cluster/backend-v2`: OAuth provider, MCP surface), Dashboard (`dashboard/`: the consent page), Deploy (edge rules)
- Scope: which third-party MCP hosts the `POST /api-gateway/mcp` endpoint serves, the credential path each one uses, what the authorization server must accept for each to register, sign in, and stay signed in, and which parts of the surface a host that only calls tools can reach. The transport stays [ADR 0007](./ADR007-backend-v2-mcp-surface.md); the tool/resource split stays [ADR 0008](./ADR008-backend-v2-surface-parity.md), amended by D7; the well-known paths stay [ADR 0009](./ADR009-backend-v2-well-known-paths.md).

Paths are relative to `backend-cluster/backend-v2/` unless they start with `dashboard/`. `oidc-provider` line references are to version 9.12.0, the version installed there.

## Context

A **host** here is the application a person actually uses — ChatGPT, Claude, Cursor, VS Code, Muse — which runs an MCP client against our endpoint. The question this record answers is whether one backend can sit behind all of these:

```text
                      ┌── ChatGPT app
                      ├── Claude connector
Beancount.io backend ─┼── Remote MCP ── Cursor
                      │              ├─ GitHub Copilot
                      │              └─ Muse Code
                      └── Muse connector
```

ADR 0007 made the endpoint reachable and ADR 0008 filled it. Neither asked the question that decides whether a host works: can it get a token, keep it, and use what the endpoint serves? That depends on each host's OAuth client and on which MCP primitives it consumes, and every host answers differently. Nothing in the repository exercises a host's OAuth sign-in: the one real-client harness, `yarn mcp:agent-eval`, authenticates Claude Code and Codex with API keys.

### What each host requires (as documented on 2026-09-25)

| Host | Identifies itself to our authorization server by | Redirect URI(s) | Static API key in a header | Primitives it consumes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai, Desktop, mobile, Cowork) | CIMD when the server advertises it **and** lists `none` among token-endpoint auth methods; otherwise DCR | `https://claude.ai/api/mcp/auth_callback` | Beta, entered once by an organization Owner for the whole organization | Tools, resources, prompts |
| Claude Code | Its own [CIMD document](https://claude.ai/oauth/claude-code-client-metadata), or DCR | Loopback on an ephemeral port; the CIMD document declares port-less `http://localhost/callback` and `http://127.0.0.1/callback` and states no `application_type` | Yes | Tools, resources, prompts |
| ChatGPT | CIMD (preferred), DCR, or a predefined client; `none` or `private_key_jwt` at the token endpoint | `https://chatgpt.com/connector_platform_oauth_redirect` when the server supports RFC 9207 `iss`, else `https://chatgpt.com/connector/oauth/{callback_id}` | **No** — OpenAI states ChatGPT cannot present custom API keys | Tool-driven; resources carry UI templates |
| Cursor | DCR | `http://localhost:8787/callback`, `cursor://anysphere.cursor-mcp/oauth/callback`, and `https://www.cursor.com/agents/mcp/oauth/callback`, registered in one request | Yes (`headers` in `mcp.json`) | Not checked here |
| GitHub Copilot in VS Code | DCR | `https://insiders.vscode.dev/redirect`, `https://vscode.dev/redirect`, `http://127.0.0.1/`, `http://127.0.0.1:33418/`; a random loopback port when 33418 is busy | Yes | Not checked here |
| GitHub Copilot cloud agent and code review | — remote servers that use OAuth are unsupported | — | Yes — the only path | **Tools only** |
| Muse Code (Meta) | OAuth 2.1 through `muse mcp login <server>`; registration method unpublished | Unpublished | Yes (`streamable_http`: URL and headers) | Tools (reported) |
| Muse app and Muse Connector Platform (Meta) | Custom Connectors: Muse writes its own client, reportedly DCR with PKCE `S256`. Platform: the submission form offers "API keys", "OAuth with PKCE", "Other" | Unpublished | Offered by the platform form | Unpublished |

Every OAuth host requires PKCE `S256` advertised in the authorization-server metadata, sends the RFC 8707 `resource` parameter, and follows the `401` + `resource_metadata` pointer that ADR 0007 D4 guarantees. The initial Muse implementation details above are historical third-party reporting; current first-party intake guidance is recorded in the [October 31 amendment](#muse-first-party-intake-amendment--2026-10-31).

Two specification facts frame the decisions. The [MCP authorization specification (2026-07-28)](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration) now ranks client registration as pre-registration, then CIMD, then DCR; marks DCR **deprecated**; and says a client "MUST specify an appropriate `application_type`" during DCR, because omitting it "defaults to `"web"` under OIDC, which can conflict with native-style redirect URIs". Its [security considerations](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations) require the authorization server to "clearly display the redirect URI hostname during authorization", to warn for localhost-only redirect URIs, and to rotate refresh tokens for public clients.

### What a probe found (2026-09-25)

**Live discovery, unauthenticated and read-only, against `https://beancount.io`.** The chain ADR 0007 D4 requires is intact. `POST /api-gateway/mcp` answers `401` with `WWW-Authenticate: Bearer resource_metadata="https://beancount.io/.well-known/oauth-protected-resource"`; that document names `resource: https://beancount.io/api-gateway/mcp` and the issuer; the authorization-server metadata advertises a `registration_endpoint`, `code_challenge_methods_supported: ["S256"]`, `authorization_response_iss_parameter_supported: true`, and `none` among token-endpoint auth methods. It does **not** advertise `client_id_metadata_document_supported`. `https://beancount.io/mcp` is not an MCP endpoint: it answers an `initialize` with `406 application/problem+json`.

**Registration and authorization, against oidc-provider 9.12.0** with dynamic registration enabled, as `src/features/oauth/api/oidc-route.ts:136` enables it, and each host's documented payload:

| Case | Current provider (`application_type` defaults to `web`) | With `clientDefaults.application_type: "native"` |
| --- | --- | --- |
| Claude hosted: register `https://claude.ai/api/mcp/auth_callback` | 201 | 201 |
| ChatGPT: register `https://chatgpt.com/connector_platform_oauth_redirect` | 201 | 201 |
| Claude Code through DCR: register `http://localhost:<port>/callback` | 201 | 201 |
| VS Code: register its four URIs | 201 | 201 |
| VS Code: authorize from `http://127.0.0.1:50123/` (33418 busy) | **400 `invalid_redirect_uri`** | 303 → consent |
| Cursor: register its three URIs, no `application_type` | **400 `invalid_redirect_uri: redirect_uris must only contain web uris`** | 201 |
| Cursor: same URIs, stating `application_type: "native"` | 201 | 201 |
| CIMD enabled; Claude Code's published document; authorize from `http://localhost:3118/callback` | **400 `invalid_redirect_uri`** | 303 → consent |

No host was driven through a full browser sign-in for this record. "Registers" and "303 → consent" mean the registration and authorization steps pass. The rest of the flow is the one ADR 0007 found working on 2026-08-25, apart from the browser consent step it could not script.

### Four gaps behind those results

1. **Registration defaults to `web`.** oidc-provider applies OIDC Registration's default (`lib/consts/client_attributes.js:31`). A `web` client may register only `http:` and `https:` redirects (`lib/helpers/client_schema.js:625–628`), and only a `native` client's loopback redirects match on any port (`lib/models/client.js:486–500`; the loopback hosts are `localhost`, `127.0.0.1`, and `[::1]`). `oidc-route.ts` sets no default: its `clientDefaults` (`:267`) sets only the ID-token algorithm. Cursor loses its whole registration to one URI and never reaches our consent page, so nothing on our side tells the person why. VS Code fails whenever its preferred port is taken. And Claude Code, which registers successfully today through DCR, would break the day we advertise CIMD.
2. **The consent page does not say who is asking.** `/oauth/consent` reads only `uid` and `scope` (`dashboard/src/features/oauth/pages/consent.tsx:284`) and says "An app wants to access your Beancount ledger." (`dashboard/src/features/auth/locales/en.ts:409`). The interaction-details endpoint returns the `client_id` but no name or redirect URI (`oidc-route.ts:374–383`), and the page does not call it. A person cannot tell Claude from Cursor from a client registered five minutes ago under a borrowed name.
3. **Every third-party connection ends on day 14.** Dynamic clients' grants last 14 days (`src/features/oauth/data/config.ts:73`), and only the mobile client's grant slides on refresh (`oidc-route.ts:314–345`; the mobile check is at `:319`). The refresh fails with `invalid_grant` however recently the connector was used, and the host asks the person to reconnect. The README's lifetime table records this as "Unchanged" — accurate, and never a decision anyone made for connectors.
4. **A tools-only host cannot run the bank flow.** Copilot's cloud agent consumes tools only, and OpenAI describes ChatGPT integrations as tool-driven. `manageBankImport`'s `sync` requires an `item_id`; its `submit` and `discard` require staged transaction ids, and `sync` returns only counts (`PlaidSyncResult` in `src/features/plaid/service/plaid-sync-service.ts`). Every `manageBankConnection` operation requires a connection or account id (`bankImportInputSchema` and `bankConnectionInputSchema` in `src/features/ai-agent/tools/bank-import-tool.ts`). All of those ids are listed only by resources (`bankList`, `bankAccounts`, `bankAccountsForItem`, `bankUnsyncedTransactions` in `src/features/ai-agent/api/mcp-resources.ts`). `managePublicKeys`' `delete` has the same shape: its `keyId` is listed only by `beancount://account/public-keys`.

## Decision Drivers

- **A registration failure is invisible.** It happens before our consent page and before any MCP request, so the person sees "couldn't connect" in the host and we see nothing anyone can act on. ADR 0007's lesson — the parts of the contract outside a tool handler must be somebody's stated responsibility — applies to the authorization server too.
- **We do not control hosts.** The specification tells clients to state `application_type`; Cursor's documented registration does not show it. Waiting for every host to comply is waiting indefinitely.
- **Letting more hosts in must not weaken consent.** Every host payload we accept is also a template an attacker can copy, and the consent screen is the only place a person can tell them apart.
- **A tools-only host is a named host,** not a degraded client to ignore. Two of the hosts in scope consume nothing else.
- **Host-specific code is where parity erodes.** ADR 0008, and the three-surface model it extends, made one decision serve three surfaces; one surface must not fork per host.

## Decision

### D1 — One endpoint and one surface for every host

`https://beancount.io/api-gateway/mcp` — for a self-hosted issuer, `{issuer}/api-gateway/mcp` — is the address in every host's configuration and every directory submission. No host gets its own endpoint, tool set, tool description, or code path, and the server never branches on `clientInfo`, `User-Agent`, or client ID. Host differences are absorbed by what hosts already negotiate — protected-resource and authorization-server metadata, and MCP capability negotiation — so what one host is offered, every host is offered, and the parity tests keep meaning something.

`/mcp` is not an address (see the probe). Whether it should become an alias remains ADR 0007 D1's open question; listings do not wait for it.

### D2 — Two credential paths, and the host chooses

- **OAuth** for a person at a browser: Claude, ChatGPT, Copilot in VS Code, Cursor, Muse. The grant is the person's own, approved on our consent page and bound to the MCP audience.
- **A `bcio_` API key in the `Authorization` header** for hosts that cannot run OAuth or run unattended: Copilot's cloud agent and code review, Muse Code, CI; and Cursor, until D3 lands.

ChatGPT has only the first path, and Copilot's cloud agent only the second. Both paths exist today; this record makes them the contract. The per-tool declaration at the end of this decision does not exist yet. Two consequences, stated rather than changed:

- Minting a key requires a paid plan (w1/m22), so a free user cannot use a header-only host at all. That pricing decision is out of scope here; this records that it gates a host.
- Claude's `static_headers` (beta) sends one Owner-entered key for everyone in an organization. A `bcio_` key is one person's credential and carries that person's ledger authority, so we do not recommend `static_headers` for Beancount.io; Claude users connect with OAuth.

Tools are also to declare OpenAI's per-tool `securitySchemes`: OAuth 2 with the scope the tool's op class requires (`read` → `ledger.read`, `write` → `ledger.write`, `admin` → `ledger.admin`; a grouped tool declares its most privileged branch). *Amended 2026-11-15 (w31-routine/004):* the scope is the one the verb's credential check requires, and the op class decides only for a verb without one — see [Amendments](#2026-11-15--a-tool-declares-the-scope-its-credential-check-requires-not-its-rate-class-w31-routine004). ChatGPT uses the declaration to decide when to link an account and when to ask for a broader scope; other hosts ignore it. The declaration is to be derived from `VERB_TABLE` and never hand-written — the rule ADR 0007 D8 applied to output schemas. Where the field sits on the wire follows OpenAI's current Apps SDK reference.

### D3 — A registration that does not state `application_type` is native

`oidc-route.ts` sets `clientDefaults.application_type: "native"`, and the Discourse static client states `"web"` explicitly in `buildStaticOAuthClients`; the mobile client already states `"native"`. A client that states `"web"` keeps web rules; only the default moves. Measured against oidc-provider 9.12.0:

- Cursor's three-URI registration is accepted.
- Loopback redirects match on any port, as RFC 8252 §7.3 requires of the authorization server. VS Code's fallback port works, and so do Claude Code's port-less CIMD redirects (D6).
- Hosted apps' `https` redirects register exactly as before.
- Every authorization by such a client shows our consent page, even when a grant already exists. This is oidc-provider's `native_client_prompt` check (`lib/helpers/interaction_policy/prompts/consent.js:11–22`), RFC 8252 §8.6's rule for redirects another app could claim. Consent should identify the client and requested operation scopes, with access to all authorized ledgers and no ledger choice, as [ADR 0007's rejection of ledger pinning](./ADR007-backend-v2-mcp-surface.md#rejection-rationale-2026-09-27) decides; a returning user sees one screen per re-authorization. The rule has no exception: [ADR 013](./ADR013-mobile-verified-https-oauth-redirect.md), which would have let a verified `https` redirect skip the interaction, is rejected.
- Newly refused: `http://` redirects to a non-loopback host, and `https` redirects to a loopback address. Neither is a legitimate host redirect in production.

**This deviates from one MCP requirement, on purpose.** The specification's security section says every redirect URI MUST be `localhost` or HTTPS, and `cursor://…` is neither. We admit it for three reasons. RFC 8252 §7.1 and OAuth 2.1 allow private-use schemes for native apps, and the specification's own client-registration section anticipates "native-style redirect URIs". The risk such a scheme adds — another app claiming it — is exactly what `native_client_prompt` and D4 answer. And refusing it does not make Cursor compliant; it makes Cursor fail before consent, invisibly. oidc-provider still refuses `javascript:`, `data:`, and its other forbidden schemes.

Why a default rather than waiting: the specification lets a client retry a rejected registration with an adjusted `application_type`, which a client may or may not do. A default we control fixes every non-compliant host at once, including hosts we have not tested.

### D4 — The consent page names who is asking

Before any third-party authorization can be approved, `/oauth/consent` shows:

- **The redirect URI's host.** It is the one thing a requester cannot choose freely, because the authorization code goes there. The specification requires it.
- **The client's name, labelled as the name the app gave itself.** Names in DCR and CIMD metadata are self-asserted.
- **For a CIMD client, the host of its `client_id` URL** — the domain vouching for that metadata.
- **A warning when every registered redirect is loopback.** Any local process can bind a loopback port; the specification says to warn.

`GET /api-gateway/oauth/interaction/:uid` gains the interaction's `redirect_uri` and the client's `client_name`, and the consent page fetches and renders them. This lands before D6: CIMD turns a client's name into a document anyone can publish, and the specification's display requirement is written for exactly that.

### D5 — A third-party connection lasts while it is used, and is re-approved yearly

For every client that is not one of the two static clients — every DCR and CIMD host:

- **An idle window, like the native app's.** The grant is re-saved on each successful refresh, and a connection unused for the whole window re-authorizes. The window is **45 days**, not the current 30-day refresh-token lifetime: a bookkeeping connector's natural rhythm is the monthly close, and a 30-day window lapses for anyone whose closes fall 31 days apart. The refresh token lasts 45 days and the grant one day longer — the same slack the mobile client keeps.
- **A yearly ceiling.** The re-save never extends a grant past one year after the authorization. Hosts keep these refresh tokens on their own servers, with ledger write authority, and a year bounds what a leak there is worth. The mobile app has no ceiling because its tokens live on the person's own device.
- **Rotation on every refresh for public clients.** `shouldRotateRefreshToken` (`config.ts:144`) stops rotating once a chain is 365.25 days old — oidc-provider's default — which the specification's "MUST rotate refresh tokens" for public clients does not allow. Native hosts are public clients by nature (RFC 8252 §8.4), Claude registers as one, and ChatGPT uses either `none` or `private_key_jwt`. The yearly ceiling ends the grant first, but rotation for public clients becomes unconditional anyway, so the rule does not depend on two numbers staying in order.

Both windows are reviewed code values in `src/features/oauth/data/config.ts`, as the mobile window is, and never environment variables. The README's lifetime table changes with them.

### D6 — Advertise CIMD once D3 and D4 hold

`oidc-route.ts` enables `features.clientIdMetadataDocument`. oidc-provider ships it as experimental (draft-02, `lib/helpers/features.js:45–48`), so it takes `ack: "draft-02"` and must be re-acknowledged whenever an upgrade moves the draft. Discovery then carries `client_id_metadata_document_supported: true`; `none` is already among the token-endpoint auth methods, the other half of Claude's condition.

Why: the specification prefers CIMD and deprecates DCR; Claude and ChatGPT both prefer it; and DCR registers a new client for every fresh connection. Claude's documentation warns of "very large numbers of registered clients" from directory traffic, and each one is a row in our OAuth store that is never swept (`src/features/oauth/data/oauth-adapter-model/postgres-impl.ts:127–128`).

**The order is the decision.** With CIMD on and the current `web` default, Claude Code's own published document is refused at authorization (see the probe), and Claude Code chooses CIMD as soon as the metadata advertises it. Enabling CIMD first would break a host that registers successfully today. D4 comes first because the display requirement is written for CIMD.

What needs no change: `resourceForClient` (`oidc-route.ts:100–106`) already binds every non-static client to the MCP audience, and oidc-provider fetches metadata documents through a dispatcher that refuses special-use addresses, with a 2.5-second timeout and a bounded cache (`lib/helpers/fetch_request.js:207–239`). What it reads of a body is bounded too, counted after decoding: 5 KiB of a metadata document, 64 KiB of a `jwks_uri` key set and 16 KiB of a `sector_identifier_uri` document (`CLIENT_FETCH_BODY_LIMITS` in `oidc-route.ts`; oidc-provider's own defaults cap only the first). DCR stays enabled for every host that does not do CIMD. `allowFetch` was permissive until the [2026-12-23 amendment](#2026-12-23--agents-get-fixed-client-ids-and-only-reviewed-metadata-documents-are-fetched), which limits it to reviewed publishers and adds fixed client ids; the [2026-12-26 amendment](#2026-12-26--an-unlisted-client-keeps-the-connection-it-already-has) lets connections made before it run out.

**2026-12-29 (owner decision, 2026-12-28): limits on what a client may store.** DCR stays on. A registration that nobody approves now expires after 7 days. Approving it removes the expiry, and registrations made before this change have none. A registration's metadata is refused above 8 KB of JSON (`invalid_client_metadata`), and so are the parameters of one authorization request, direct or pushed (`invalid_request`). The named hosts send under 500 bytes for either. A provider session in which nobody has signed in lasts 10 minutes, and expired rows are deleted every 10 minutes instead of daily. **The cost:** someone who adds the server, does not approve it and returns after a week must add it again, and the error page says so. **Where:** `MAX_STORED_INPUT_BYTES` in `oidc-route.ts`, `src/features/oauth/data/registration-expiry.ts`, and the lifetimes in `config.ts`.

### D7 — Tools are the surface every host can reach, and an identifier a tool needs must come from a tool

ADR 0008 D2 put reads in resources, and its 2026-09-09 amendment set the exception rule: a read becomes a tool "when agent runs show it is the first thing an agent looks for and clients do not surface the resource". That rule stands, and a tools-only host is by definition a client that does not surface resources.

A tools-only host keeps every tool: BQL (`runBqlQuery`, `runBqlQueryStructured`), which derives what the statement and analysis resources serve; file listing and reading; the four promoted discovery tools; and every write and admin tool. It loses the resource-only reads and the prompts. Most of that loss is inconvenience, and ADR 0008's evidence rule governs it.

One part is structural and needs no agent run: **a tool whose required argument can only be discovered through a resource is unusable on a tools-only host.** Three exist today:

| Tool | Needs | Listed only by |
| --- | --- | --- |
| `manageBankImport` — `sync`, `submit`, `discard` | `item_id` for `sync`; staged transaction ids for `submit` and `discard`, which `sync` never returns (its result is counts only) | `banks`; `bank-transactions/unsynced` |
| `manageBankConnection` — every operation | A connection or account id | `banks`, `bank-accounts` |
| `managePublicKeys` — `delete` | `keyId` | `beancount://account/public-keys` |

Each listing becomes a read-only tool beside its resource twin, wrapping the same service call and authorized exactly as the resource is — ADR 0008's "one list, two adapters". Working names: `listBankConnections` (connections with their accounts), `listStagedBankTransactions`, and `listPublicKeys`. They are annotated read-only, so no host asks a person to confirm a listing, and the `tools/list` size gate rises by what they measure, in the same change, as the 2026-09-09 amendment did. From now on, review applies the rule to any new tool argument that names an existing object: some tool's output must contain it.

This amends that amendment's "no other read is promoted". ADR 0008's Amendments section gets a pointer here when D7 lands.

Pull-request numbers are a different case: no surface lists pull requests, since `pullRequestDetails` reads one by number. `managePullRequests`' `approve` and `reject` therefore rely on the number `create` returned or on the person supplying it, on every host alike, which puts it outside this record.

### D8 — Every host we name has a fixture, and conformance checks what hosts gate on

The failures in this record are invisible to every existing test: registration and authorization happen before any MCP request, and each host's payload differs. So:

- `src/features/oauth/api/__tests__/oidc-route.test.ts` registers each named host's documented payload — Claude hosted, Claude Code through DCR, ChatGPT, VS Code with its four URIs, and Cursor with its three URIs and no `application_type` — and authorizes each with the redirect the host really uses, including a loopback port other than the registered one. Once D6 lands it adds a local copy of Claude Code's metadata document. Documentation and listings call a host supported only when it has a fixture.
- `yarn mcp:conformance` gains read-only checks for what hosts refuse to proceed without: `S256` in `code_challenge_methods_supported`; `authorization_response_iss_parameter_supported: true`, on which ChatGPT's stable redirect depends; a `registration_endpoint`; `none` in `token_endpoint_auth_methods_supported`; a protected-resource `resource` equal to the probed URL; and, after D6, `client_id_metadata_document_supported`. It still registers nothing against a deployment, because a registration writes a row, so registration stays a unit-test property.

### D9 — The OAuth and MCP paths are machine endpoints at the edge

Hosts call `/.well-known/*`, `/api-gateway/oauth/*`, and `/api-gateway/mcp` from their own servers rather than a browser. Claude, for example, calls from `160.79.104.0/21` and allows 10 seconds for discovery, registration, and token calls and 30 seconds for a refresh. A bot challenge, JavaScript interstitial, or WAF rule on those paths fails a host's sign-in before the request reaches the backend. The edge exempts them from interactive challenges; throttling stays in the backend's single rate limiter, where it is keyed on the credential. The dashboard's consent pages are browser traffic and keep the dashboard's rules.

## What each host gets

| Host | Credential path | Today | With D3–D9 | Still outside this record |
| --- | --- | --- | --- | --- |
| Claude connector | OAuth | Registers through DCR | CIMD; the connection survives day 14; consent names the redirect host | Directory submission |
| Claude Code | OAuth or key | Registers through DCR | CIMD; any loopback port | — |
| ChatGPT | OAuth only | Registers through DCR; expected to run as a tool-driven app, not yet exercised | CIMD; the connection survives day 14; `securitySchemes`; the bank flow works | In-chat UI (non-goal); app-directory review |
| Cursor | OAuth or key | Key only — OAuth is refused at registration | OAuth works | — |
| Copilot in VS Code | OAuth or key | Registers through DCR; authorization fails when port 33418 is busy | Any loopback port | — |
| Copilot cloud agent and code review | Key only; tools only | Tools work; the bank flow cannot run | The bank flow works | Keys need a paid plan |
| Muse Code | Key; OAuth | The key path should work; OAuth untried | D3 covers a private-use redirect if it uses one | An end-to-end check |
| Muse connector (app and platform) | Platform-defined | Untried; no published specification | Nothing host-specific | Re-check when Meta publishes |

## Meta Muse — what is known (2026-09-25)

Everything in this section is third-party reporting; Meta has published no connector specification.

- **Timeline.** The Muse app launched on 2026-09-08, and the Muse Connector Platform (`muse.ai/platform`) opened to developers on 2026-09-18. Access is reported to be US-only.
- **Muse Connector Platform.** A submission chooses "Existing MCP", gives the hosted endpoint, offers "API keys", "OAuth with PKCE", or "Other" for authentication, and supplies a documentation URL, access requirements, example prompts, and a 512×512 icon. Meta reviews "functional, security, and legal requirements" with end-to-end testing. No SDK, API specification, redirect URI, or developer terms had been published as of 2026-09-19.
- **Muse app, Custom Connectors.** The app has no MCP setting. Muse writes integration code on its own VM from an MCP URL or API documentation. One integrator reports that it performs DCR with PKCE `S256`, and that it invents OAuth endpoints unless told to start from `/.well-known/oauth-protected-resource`.
- **Muse Code.** A terminal coding agent. Servers go in the `mcp_servers` block of its settings as `stdio` or `streamable_http` (URL and headers), and `muse mcp login` and `muse mcp logout` run OAuth 2.1.

Stance: no Muse-specific code. A submission uses D1's URL, offers both paths — OAuth with PKCE, and API keys for paid plans — and names `/.well-known/oauth-protected-resource` as the starting point in its documentation. If Muse's redirect turns out to be a private-use scheme, D3 already covers it. Re-check this section when Meta publishes a specification.

### Muse first-party intake amendment — 2026-10-31

Meta now publishes [connector guidelines](https://platform.muse.ai/docs) and an
[official submission entry](https://platform.muse.ai/submission). These supersede
the older absence-of-guidance claim above; they do not establish an observed
OAuth callback or native connection.

The guidelines require documented tool effects and read/write classifications;
reviewers determine sensitive writes, which need approval every time. OAuth
should offer read-only access where possible. Financial-data reads are allowed;
new money movement and trade-execution tools are not currently approved.
Beancount's bookkeeping writes do not execute those financial transactions,
but their submitted scope still requires review.

Intake requires business verification, data-processing answers, terms and private
test access. Actual existing-account login reaches an authenticator challenge.
The [prepared packet](../../backend-cluster/backend-v2/docs/marketplace-submissions/muse/submission-packet.md)
documents all44tools and synthetic review preparation; no submission receipt,
agreed terms or native acceptance is claimed. The existing endpoint and auth
boundaries stand. The December 9 board decision retired the remaining Muse
submission and host verification work. [Historical record](https://github.com/bex-co/beancount-io/blob/c1b8af4ebd27b6fb67177f4b51ed8cc4bd342326/.pm/w6/blocked/m12/README.md)

## The official MCP Registry listing

The first directory is one the host tables above do not name. The hosted endpoint is published to the official MCP Registry (`registry.modelcontextprotocol.io`) as `io.beancount/beancount`, from `backend-cluster/backend-v2/server.json`, by `.github/workflows/publish-mcp-registry.yml`. It goes first because it depends on none of D3–D9: the listing names D1's URL and nothing else — no header, no package — so a client that installs from it meets the same `401` and discovery chain as one configured by hand; the registry checks only that the remote is HTTPS and that the publisher controls `beancount.io`; and subregistries and aggregators — Smithery and PulseMCP among those the registry's own documentation names — read its API, so one listing reaches several hosts at once. Domain control is proven over HTTP: `GET /.well-known/mcp-registry-auth` serves the signing key's public record from `MCP_REGISTRY_AUTH_PROOF`, and answers 404 when unset so a self-host never vouches for Beancount.io's key (ADR 0009 indexes the path). Published versions are immutable, so a listing change bumps `version`. The code is on `main`; the listing is not live until the operator configures the key and proof (see [Implementation status](#implementation-status)). Claude's, ChatGPT's, and Muse's directories still wait on D3–D9 and on each host's own review.

## Non-goals

- **In-chat UI for ChatGPT** (MCP Apps `ui://` resources, Apps SDK components). That is a product decision needing its own record; ChatGPT gets the tool surface.
- **Host-specific tools, descriptions, or endpoints** — see D1.
- **Anthropic-held credentials or a predefined ChatGPT client.** Both end per-connection registration, but each is a per-host secret to hold and rotate, and CIMD ends it with no secret. Revisit if a directory requires one.
- **Submitting directory listings.** Listing on Claude's directory, ChatGPT's app directory, or Muse's is a product decision; this record makes the technical prerequisites true. The official MCP Registry is the one exception, taken up in [The official MCP Registry listing](#the-official-mcp-registry-listing): it needs none of this record's decisions.
- **The paid-plan rule for API keys.** D2 records its effect; it does not change it.

## Alternatives Considered

### Keep the strict default and wait for hosts to state `application_type` (rejected)

The specification is on this side: a client MUST state it. But the cost of waiting lands on our users, invisibly, and is paid again for every host we have not tested. A default costs one line and a consent screen.

### Infer `application_type` from the redirect URIs (rejected)

This would treat a registration as native only when it names a private-use scheme or a loopback redirect, leaving `https`-only hosts on web rules. The difference from D3 that matters is that Claude's and ChatGPT's users would skip the consent screen on re-authorization. We want that screen — it is the point of D4 — and the inference needs code ahead of oidc-provider's own parsing of the registration body. `src/server/middleware/body-parser-middleware.ts:40–41` deliberately routes `/api-gateway/oauth/*` past the app's body parser, and that is a path where a parsing mistake is a security bug.

### Allowlist the hosts whose CIMD documents we fetch (rejected, then adopted 2026-12-23)

Hosts choose CIMD from the metadata flag, not from a refusal, so an unlisted CIMD host would fail rather than fall back to DCR. oidc-provider's fetch already refuses special-use addresses, which covers the SSRF risk an allowlist would have addressed. The [2026-12-23 amendment](#2026-12-23--agents-get-fixed-client-ids-and-only-reviewed-metadata-documents-are-fetched) accepts that cost.

### A generic `readResource` tool for tools-only hosts (deferred, not rejected)

One tool could restore every resource read. But an agent would have to build a URI from templates it cannot list, which needs a second tool or a template catalogue inside a description — the `tools/list` size that ADR 0008's amendment pins. D7 fixes what is broken, not what is merely inconvenient. Build the bridge if tools-only hosts' transcripts show them missing reads that BQL cannot produce.

### `list` operations on the existing grouped tools (rejected)

This would keep the tool count flat. But a grouped write tool carries write or destructive annotations, and hosts ask a person to confirm those, so every listing would cost a confirmation click.

### An endpoint per host (rejected)

ADR 0007 D1 already rules this out, and each host would need its own discovery documents and audience.

## Consequences

### Positive

- Cursor gains OAuth, VS Code survives a busy port, and Claude Code keeps working when CIMD is advertised.
- Connectors stop failing on day 14. A connector used at least every 45 days stays connected for up to a year.
- A person approving a grant can see who is asking.
- The bank flow and key deletion work on ChatGPT and Copilot's cloud agent.
- CIMD hosts stop adding an OAuth client row per connection.

### Negative

- A returning user sees the consent screen at every re-authorization (`native_client_prompt`), and a year-old connection must be re-approved.
- An experimental oidc-provider feature sits on the authorization path and must be re-acknowledged on upgrades that move the draft.
- Private-use-scheme redirects are admitted — a deliberate deviation from one MCP requirement (D3).
- Three more tools, and a higher `tools/list` size gate.
- The host tables here age quickly. The fixtures in D8 are what keep this record honest.

## Implementation status

Every decision has landed on `main` and is deployed, and D9 is done at the edge. D3, D4, and D8 were verified on production on 2026-10-08 and closed as `.pm/w1/done/m30`; D6 the same day as `.pm/w1/done/m31`. What remains is the real-host sign-ins, which need the owner's host accounts (`.pm/w1/blocked/m34`). D5 and D7 with D2's declaration are closed as `.pm/w1/done/m32` and `.pm/w1/done/m33`.

The table below names where each decision lives; the one after it gives its state.

| Decision | Change |
| --- | --- |
| D2 | `securitySchemes` derived from each verb's PDP credential requirement (the op class for a verb without a PDP action) on each tool descriptor, where `src/server/api/composition-root.ts` registers them |
| D3 | `clientDefaults.application_type` in `src/features/oauth/api/oidc-route.ts`; Discourse states `"web"` in `buildStaticOAuthClients` (`src/features/oauth/data/config.ts`) |
| D4 | `redirect_uri` and `client_name` on `GET /api-gateway/oauth/interaction/:uid`; `dashboard/src/features/oauth/pages/consent.tsx` renders them, with copy in every locale |
| D5 | `oauthLifetimes`, `shouldRotateRefreshToken`, and the TTLs in `config.ts`; the grant re-save in `oidc-route.ts` extended from the mobile client to every non-static client and capped at one year; the README lifetime table |
| D6 | `features.clientIdMetadataDocument: { enabled: true, ack: "draft-03" }` in `oidc-route.ts` (draft-02 until 2026-11-13; see the re-acknowledgement below). `agentClients` and `clientMetadataDocuments` in `config.ts` (2026-12-23) |
| D7 | The three list tools in `src/features/ai-agent/api/mcp-tools.ts` with their `VERB_TABLE` bindings; the `tools/list` size gate; the pointer in ADR 0008's Amendments |
| D8 | Host fixtures in `oidc-route.test.ts`; metadata checks in `scripts/mcp-conformance.ts` |
| D9 | Edge-rule review for `/.well-known/*`, `/api-gateway/oauth/*`, and `/api-gateway/mcp` |
| Docs | Per-host setup notes in `docs/mcp.md` under "Connect a client", once each host has a fixture |

State on `main`, not yet deployed to production unless stated:

| Decision | State |
| --- | --- |
| D3 | Landed (`e65236f0`): an unstated `application_type` is native, and Discourse states `web`. **Verified on production 2026-10-08:** a Cursor-shaped registration (three URIs, no `application_type`) and a VS Code-shaped one authorized from port 50123 both reach consent. |
| D4 | Landed: interaction details name the requester (`1cc1e61a`), and the consent page shows them and blocks approval until it can (`def491ca`). **Verified on production 2026-10-08:** after sign-in, the consent page shows the redirect host and the labelled self-asserted name for both registrations. |
| D5 | Landed: 45-day idle window and 46-day grant (`127589ed`), grant slides on refresh up to one year after consent (`d5d46d8c`), public clients always rotate (`59810c3e`); README and `docs/mcp.md` updated. |
| D6 | Landed (`ea0d8d23`), with CIMD fixtures for Claude Code, VS Code, and a ChatGPT shape, and refusal cases. The consent page's vouching domain comes from oidc-provider's own CIMD marker (`ca614050`). **Verified on production 2026-10-08:** discovery advertises CIMD, and conformance check 16 passes. Using Claude Code's published client ID, production reached consent naming claude.ai with no registration, issued a token, and served MCP scoped to the approved ledger. A real Claude Code 2.1.289 sign-in then stored the CIMD document URL as its client ID. |
| D8 | Host fixtures in `oidc-route.test.ts`, and `yarn mcp:conformance` checks 11–16. **All six pass against production (2026-10-08)**, including 16 (CIMD). Per-host setup notes are in `docs/mcp.md` (`b147cf66`). |
| D7 | Landed: `listBankConnections` (`e3df700e`), `listStagedBankTransactions` (`b6332c0a`), `listPublicKeys` (`f7786884`), each beside its resource twin and its verb's REST and GraphQL rows; a tools-only journey test (`16b65818`); ADR 0008 amended. **Deviation:** the two `admin`-class lists are annotated `readOnlyHint: false` (a non-destructive, idempotent `ADMIN_READ` preset), not read-only — the annotation guard keeps `readOnlyHint` for `read`-class verbs because hosts auto-approve read-only tools, and these expose bank connections and keys. *Reversed 2026-10-09 (w1/m36):* both directories require the hint to match the behavior, so `listBankConnections` is now read-only, and `listPublicKeys` left MCP. `tools/list`: 30 tools at D7, 26 after w1/m36. |
| D2 | Landed (`bc2acded`): every tool's `securitySchemes`, derived from `VERB_TABLE`, top-level and in `_meta`. |
| D9 | Done at the edge (2026-10-06): the zone had no custom WAF or rate-limit rules and Bot Fight mode off, but Browser Integrity Check was on and Security Level medium — both can challenge a host's server-side calls by User-Agent or source-IP reputation. A WAF custom rule now skips exactly those two for `/.well-known/*`, `/api-gateway/oauth/*`, and `/api-gateway/mcp`; Cloudflare's managed rules still apply and throttling stays in the backend. Verified with server-side requests carrying no User-Agent, `python-httpx`, and `Go-http-client`: discovery 200, MCP 401 with its pointer, OAuth endpoints answering JSON, no challenge pages. |
| Listing | Published: `backend-cluster/backend-v2/server.json`, the `/.well-known/mcp-registry-auth` route behind `MCP_REGISTRY_AUTH_PROOF`, and `.github/workflows/publish-mcp-registry.yml` — see [The official MCP Registry listing](#the-official-mcp-registry-listing); closed as `.pm/w2/done/m36` |

## Open Questions

Ledger scope is settled in ADR 0007: [every credential reaches all the ledgers its user is authorized for](./ADR007-backend-v2-mcp-surface.md#rejection-rationale-2026-09-27), and no credential type supports choosing one ledger or a subset. The consent page's ledger selector is still in the code and goes with that work, which ADR 0007 tracks; nothing in this record depends on it.

- **Is Codex a fair stand-in for a tools-only host** in `yarn mcp:agent-eval`? ChatGPT cannot be driven by the harness, and D7's deferred bridge needs transcripts from a host that never reads resources.
- **Does ChatGPT surface MCP resources to the model at all?** OpenAI's documentation describes integrations as tool-driven and resources as carriers for UI, but nobody has examined a transcript.
- **Which directory comes next?** [The official MCP Registry listing](#the-official-mcp-registry-listing) ships first, because it needs none of D3–D9. The order among Claude's, ChatGPT's, and Muse's directories remains open.

## Amendments

### 2026-12-26 — An unlisted client keeps the connection it already has

The 2026-12-23 amendment limits D6 to reviewed metadata documents. Applied to every request, it would also end the connections that unlisted clients made before it, at their next refresh.

**Decision.** Those connections run until they expire. A client that is not listed is accepted only on a request that presents its own refresh token: the `refresh_token` grant, or a revocation. The token must be stored, unexpired and issued to that `client_id`. Everything that starts a connection (authorization, a pushed authorization request, a code exchange) still needs a listed document. The D5 lifetimes do not change, so an unlisted connection ends after 45 idle days, and at the latest one year after its approval.

- **The token is the proof, not the client.** Client ids are public. A rule such as "this client has some live connection" would let anyone cause a fetch, so the check is one primary-key lookup of the token presented.
- **The rule runs twice.** oidc-provider asks `allowFetch` only before it requests a document and `allowClient` on every use, cached or not. Both apply the same rule, so a refresh that caches a document does not let a new authorization through.
- **A rotated token counts.** oidc-provider then sees the reuse and revokes the connection, as it does for every other client.

**Where.** `mayUseClientMetadataDocument` in `src/features/oauth/api/oidc-route.ts`, with tests in `oidc-route.test.ts`.

### 2026-12-23 — Agents get fixed client ids, and only reviewed metadata documents are fetched

**Decision (owner, 2026-12-22).** D6 changes in two ways. DCR stays on, and D3, D4 and D5 apply to every client below exactly as they do to a registered one.

1. **Fixed client ids.** `claude`, `codex`, `cursor`, `pi` and `cline` are public PKCE clients in `OAUTH_CONFIG.agentClients`. They are native, so a loopback redirect matches on any port. They are third parties: MCP audience, consent on every authorization, the 45-day idle window and the yearly ceiling. This is the pre-registration the MCP specification ranks first, and it needs no secret. A fixed id does not prove which program is asking, because any local program can use a loopback redirect. The consent page therefore keeps labelling the name as the app's own claim.
2. **Reviewed metadata documents.** `allowFetch` accepts only the publishers in `OAUTH_CONFIG.clientMetadataDocuments`. Any other `client_id` URL is `invalid_client`, and no request leaves the server. The [2026-12-26 amendment](#2026-12-26--an-unlisted-client-keeps-the-connection-it-already-has) excepts connections made earlier.

| Listed | How | Why |
| --- | --- | --- |
| `claude.ai` | Host | Claude has three documents: `/oauth/claude-code-client-metadata`, `/oauth/mcp-oauth-client-metadata`, and the latter's `/confidential_client`, which it may choose because discovery lists `private_key_jwt`. |
| `chatgpt.com` | Host | ChatGPT (`/oauth/client.json`) and Codex (`/oauth/codex/client.json`). |
| `vscode.dev`, `insiders.vscode.dev` | Host | VS Code and VS Code Insiders each publish their own. |
| Hermes Agent, LobeHub, Glama (Inspector and chat), Cursor, Muse, Grok, Perplexity, Zed, opencode, goose | Exact URL | One document each per product. Hermes Agent's is on `github.io`, where anyone can publish. |
| OpenClaw | Exact URL | OpenClaw publishes no document and has no client id setting, but it accepts a document URL. Beancount.io serves one at `/.well-known/openclaw-client-metadata.json` that lists its CLI's loopback callback. |

Each document was fetched and read on 2026-12-23, and those of Grok, Perplexity and Zed, added by the owner, on 2026-12-24. The owner added opencode and goose on 2026-12-26, once their documents were read and compared with the callback each client's source sends. Two facts recorded earlier are out of date. Cursor publishes a document (`https://cursor.com/oauth/mcp-client.json`), and so does Muse (`https://muse.ai/oauth/client.json`), whose callback is `https://muse.ai/api/hatch/oauth/callback`.

**Fact, 2026-12-26.** Cursor became the Grok Build desktop app on 2026-11-30 and still uses the id `cursor`. The separate terminal app, `grok`, needs no entry of its own: with registration off, 1.0.99 and 1.0.116 signed in with Grok's document (`http://127.0.0.1:8787/callback`) and 2.0.25 with Cursor's (`http://localhost:8787/callback`). The decision does not change.

**What this does not cover.** OpenClaw's Control UI and per-person gateways return to the operator's own address, which no fixed list can hold. They need a personal API key.

**The cost.** A host chooses CIMD because discovery advertises it, not because registration failed, so a host that is not listed fails instead of falling back to DCR. Its user can connect with a personal API key until its document is reviewed and listed.

**Where.** `isReviewedClientMetadataDocument` and `buildStaticOAuthClients` in `src/features/oauth/data/config.ts`. `oidc-route.test.ts` takes every listed document and every fixed id to consent, and checks that an unlisted document is refused without being requested.

### 2026-11-15 — A tool declares the scope its credential check requires, not its rate class (w31-routine/004)

D2 derived each tool's `securitySchemes` scope from its op class. The op class is a rate budget and audit default, and it is not a credential ceiling (`VERB_TABLE`, `src/server/api/op-class.ts`). Three tools have a write-class budget, but their PDP actions accept `ledger.read`: `generateTempAssetUploadUrl` (`temp_asset.upload.create`), `parseFile` (`assisted.file.parse`) and `parseReceipt` (`assisted.receipt.parse`). `docs/mcp.md` already stated that read policy on all three surfaces. A live `ledger.read` key minted an upload URL on MCP, REST and GraphQL alike. These tools still declared `ledger.write`, so ChatGPT would have asked a user who linked with `ledger.read` for a broader grant the server did not need.

**Decision.** A verb with a PDP action needs the capability that action's credential requirement checks, and an action that checks no capability needs an OAuth grant but no particular scope. A verb without a PDP action falls back to its op class. A tool declares the strongest of its verbs' needs, as before. Op classes, rate budgets and the PDP itself do not change, so REST and GraphQL behave exactly as before. The three tools now declare `ledger.read` and still spend the write budget.

**Where.** `mcpToolSecuritySchemes` (`src/server/api/op-class.ts`) reads `authorizationActionCredentialCapability` (`src/server/api/authorization/authorization-service.ts`). `mcp-tool-list.test.ts` checks the rule for every tool on the wire. `docs/mcp.md` marks the three tools **Read, write budget** in its Tools table.

### 2026-10-31 — Annotation review covers actual removal and public targets (w6/m11/t008)

The owner supplies a not-approved annotation review. Current hosted 44-tool
`tools/list` has explicit booleans for every hint; the reviewed platform snapshot
and offending names remain unknown. Source/behavior inspection identifies four
under-labelled destructive effects: rename deletes the old path and rewrites
includes; receipt insertion deletes the temporary source after promotion;
bank sync updates/removes staged rows; unstar removes a prior personal relationship.
Each now advertises `destructiveHint:true`. Optional previews and reversibility
do not change the tool's committed/removal capabilities.

Public-capable ledger reads/writes, proposals and collaboration/lifecycle tools
advertise `openWorldHint:true`, covering their allowed public-ledger targets.
Private account catalogs, bank staging/mappings/currency, caller-only star state,
temporary upload capabilities and pure setup previews remain closed-world. External
bank/AI/feed processing stays explicit. This changes annotations/descriptions,
not domain behavior, accepted inputs, permission checks, preview contracts or API
parity eligibility.

The complete [per-tool boolean and justification matrix](../../backend-cluster/backend-v2/docs/marketplace-submissions/openai/tool-annotations.json)
is an independently reviewed contract pinned against actual wire `tools/list`.
Behavioral rename coverage proves the old hint fails while the real source deletion
and include overwrite occur; receipt/bank/star behavior suites retain their existing
parity/side-effect coverage. Deployment, platform rescan, accepted resubmission and
future approval remain distinct acceptance stages under w6/m11/t009, t010 and t001.

### 2026-10-18 — One MCP tool per operation (w1/m38)

The OpenAI Plugins dashboard scanned the Beancount.io draft on 2026-10-18. Seven tools (`editLedgerFiles`, `editEntrySource`, `manageBankImport`, `manageBankConnection`, `managePullRequests`, `manageLedgers`, `manageLedgerCollaborators`) each received: "This tool appears to execute operations that are not individually exposed. Please expose each model-callable operation upfront as a separate tool with a clear description, input schema, and annotations." `manageLedgers` also received "This new tool definition needs further review before it can be published."

Each grouped tool splits into one tool per `VERB_TABLE` verb. Under the 2026-10-09 amendment's rules, annotations follow OpenAI's definitions: deletion, overwriting, cancellation, and access revocation are destructive. This reverses ADR 0008 D3; see its 2026-10-18 amendment.

| Old tool → branch | New tool | Verb row | Annotations |
| --- | --- | --- | --- |
| `editLedgerFiles` → create | `createLedgerFiles` | `ledger.editFiles.create` | write, not destructive |
| `editLedgerFiles` → update, replace | `updateLedgerFiles` | `ledger.editFiles.update` | destructive (overwrites) |
| `editLedgerFiles` → delete | `deleteLedgerFiles` | `ledger.editFiles.delete` | destructive |
| `editEntrySource` → update | `updateEntrySource` | `Mutation.updateLedgerEntrySourceSlice` | destructive (overwrites) |
| `editEntrySource` → delete | `deleteEntrySource` | `Mutation.deleteLedgerEntrySourceSlice` | destructive |
| `editEntrySource` → delete_many | `deleteEntrySources` | `Mutation.deleteMultipleLedgerEntrySourceSlices` | destructive |
| `manageBankImport` → sync | `syncBankTransactions` | `Mutation.syncPlaidTransactions` | write, open world |
| `manageBankImport` → submit | `importStagedBankTransactions` | `Mutation.submitPlaidTransactionsToLedger` | write, not destructive |
| `manageBankImport` → discard | `discardStagedBankTransactions` | `Mutation.deletePlaidTransactions` | destructive |
| `manageBankConnection` → reconcile | `reconcileBankAccounts` | `Mutation.reconcilePlaidAccounts` | destructive (may delete stale accounts), open world |
| `manageBankConnection` → map_account | `mapBankAccount` | `Mutation.updatePlaidAccountMapping` | destructive (overwrites the mapping) |
| `manageBankConnection` → set_currency | `setBankAccountCurrency` | `Mutation.updatePlaidAccountCurrency` | destructive (overwrites) |
| `manageBankConnection` → refresh | `refreshBankConnection` | `Mutation.refreshPlaidItemStatus` | idempotent, open world |
| `manageBankConnection` → unlink | `unlinkBankConnection` | `Mutation.unlinkPlaidItem` | destructive, open world |
| `managePullRequests` → create | `createPullRequest` | `Mutation.createPullRequestFromPatch` | write, not destructive |
| `managePullRequests` → approve | `approvePullRequest` | `Mutation.approvePullRequest` | destructive (merges into main) |
| `managePullRequests` → reject | `rejectPullRequest` | `Mutation.rejectPullRequest` | destructive (closes) |
| `manageLedgers` → create | `createLedger` | `Mutation.createLedger` | write, not destructive |
| `manageLedgers` → update | `updateLedger` | `Mutation.updateLedger` | destructive (overwrites) |
| `manageLedgers` → delete | `deleteLedger` | `Mutation.deleteLedger` | destructive |
| `manageLedgerCollaborators` → update | `setLedgerCollaborator` | `Mutation.addOrUpdateLedgerCollaborator` | destructive (can lower access) |
| `manageLedgerCollaborators` → delete | `removeLedgerCollaborator` | `Mutation.deleteLedgerCollaborator` | destructive (revokes access) |
| `manageLedgerCollaborators` → leave | `leaveLedger` | `Mutation.leaveLedger` | destructive (revokes access) |

`updateLedgerFiles` takes, per file, either an exact-text edit (`old_string`/`new_string`) or a full replacement (`content`). Both are the `update` verb, so it carries no `operation` field. `reconcileBankAccounts` is destructive because reconciling can hard-delete accounts Plaid no longer shares, which cascades to their staged transactions.

The first rescan after the deploy (2026-10-18) cleared the "not individually exposed" finding on every tool. It flagged `approvePullRequest`'s name as "inconsistent with its behavior": the tool merges, and "approve" reads as a review verdict. The MCP tool is now `mergePullRequest` (w1/172); GraphQL and REST keep `approvePullRequest`, since parity is per verb.

On the next rescan (18:08), with ledgers private unless `private: false` (w1/173), the "needs further review" finding on `createLedger` and `updateLedger` cleared. Both tools were then flagged for declaring `openWorldHint: false` while able to publish a ledger to anyone. Both are now open world (w1/174).

### 2026-11-01 — A rotated native-app refresh token is accepted again for 30 seconds (w21/064)

D5 rotates the native app's refresh token on every refresh, and oidc-provider answers a consumed token with `invalid_grant` and revokes the grant. When the response carrying the successor never arrives (backgrounding, a Wi-Fi/cell handoff, a failed save), the app still holds the old token, replays it, and is signed out. A client-only change cannot recover a token the client never received.

**Decision (owner, 2026-11-01).** For the static mobile client only, a consumed refresh token presented again within `OAUTH_CONFIG.refreshRotation.reuseGraceSeconds` (**30 s**) of its first use is rotated again instead of revoking the grant. The first consumption fixes the window's start; a replay does not move it. Past the window the stored `consumed` stands, so true reuse revokes the grant exactly as before. DCR and CIMD hosts and Discourse keep strict reuse detection.

**Cost.** For those 30 seconds, anyone holding the old token can obtain a valid successor. The app keeps its token in the OS keychain, so that exposure is the same as having the current token. The replay mints a second successor (the first is never returned to anyone), which stays valid until the grant ends and is revoked with it.

**Where.** `withRefreshReuseGrace` (`src/features/oauth/data/refresh-reuse-grace.ts`) wraps the `RefreshToken` adapter: inside the window `find` reads the token as unconsumed. `oidc-route.test.ts` covers rotation, the lost response, and reuse after the window.

### 2026-10-16 — OpenClaw and Hermes Agent are named hosts, and a missing `prompt=consent` no longer costs the refresh token (w6/m7)

Two open-source agents join the hosts D8 names. Both use the single endpoint of D1; neither needed host-specific code. No submission directory exists for either: OpenClaw adds servers by hand, and Hermes's MCP catalog is curated by Nous. Being listed on them means a fixture, a verified sign-in, and a row in `docs/mcp.md`.

- **OpenClaw 2026.10.4** registers through DCR as "OpenClaw MCP", with no `application_type` (so D3 applies), and requests every advertised scope with `prompt=consent`. The CLI login redirects to `http://127.0.0.1:8989/oauth/callback` and retries with `localhost` if that is refused. A per-requester gateway redirects to `<its public origin>/oauth/mcp/callback`. CIMD is used only when an operator configures a document URL.
- **Hermes Agent v0.22.2** presents its CIMD document (`https://nousresearch.github.io/hermes-agent/docs/oauth/client-metadata.json`, `application_type: native`, redirects on loopback ports 27890–27894) and falls back to DCR. The older PyPI release, 0.19.0, registers through DCR on an ephemeral port and sends no `prompt` at all.
- **D5 gap found and closed.** oidc-provider follows OIDC Core and drops `offline_access` from an authorization request whose `prompt` lacks `consent`, then issues no refresh token. A host built on the MCP Python SDK 1.x, such as Hermes 0.19.0, was therefore signed out when its first access token expired. Every DCR and CIMD host sees the consent page anyway (D4 and `native_client_prompt`), so the authorization route now adds `consent` to the prompt for such a host when it asks for `offline_access`. The page then lists "Stay signed in". `prompt=none` and the two static clients are unchanged. A device-authorization grant (Hermes's `--flow device`) stays out of scope.
- **Evidence.** Fixtures for each registration and redirect are in `oidc-route.test.ts`, including Hermes's published document. On 2026-10-16 both hosts completed a real sign-in on production with the QA account, a read, and an `appendLedgerText` preview with `dry_run` (`.pm/w6/done/m7`).

### 2026-10-15 — Existing entry hashes come from a tool too (w6/008)

D7's inventory missed a fourth case. `getEntryContext` and `editEntrySource` address an existing entry by its canonical hash. The `journal` resource lists hashes, but no tool did: BQL's `id` is a directive index, which the context tool refuses, and file reads have no entries. A tools-only host could inspect or edit only entries it had just written itself. `listLedgerEntries` is the journal verb's tool binding. It is a read-only tool beside the `ledgerJournal` resource, over the same `LedgerJournalService.getJournal` call as REST `journal` and GraphQL `getLedgerJournal`. It takes the account, filter, time, and directive-type narrowing and bounded pagination; the resource keeps the subtype filters. `tools-only-journey.test.ts` finds an older filtered occurrence among duplicates and reads its context from the listed hash without `resources/read`. `tools/list` serves 27 tools.

### 2026-10-09 — The MCP surface is trimmed to what the Claude and ChatGPT directories accept (w1/m36)

The owner decided on 2026-10-09 that a public listing in Claude's connector directory and ChatGPT's app directory outranks every other goal. An operation either directory would refuse leaves MCP rather than being defended, and when the policy text is ambiguous, refusal is assumed. Every decision below applies to every host: the single endpoint of D1 stands, and nothing is hidden per host.

Sources were read on 2026-10-09 and are quoted verbatim:

- **[C-rev]** Claude connector pre-submission checklist, claude.com/docs/connectors/building/review-criteria.
- **[C-pol]** Anthropic Software Directory Policy (last updated 2026-04-15), support.claude.com/en/articles/13145358.
- **[O-gl]** OpenAI app submission guidelines, developers.openai.com/apps-sdk/app-submission-guidelines.

The clauses that decide something:

- **O-gl, restricted data:** "Do not collect, solicit, or process the following categories of Restricted Data: Access credentials and authentication secrets (such as API keys, MFA/OTP codes, or passwords)."
- **O-gl, commerce:** "Plugins must not display subscription plans, initiate new subscriptions, or promote upgrades."
- **O-gl, `destructiveHint`:** "Use `true` for potentially destructive or irreversible effects, such as deletion, overwriting, cancellation, access revocation, or irreversible sends or transactions."
- **O-gl, `readOnlyHint`:** "Use `true` for retrieval, computation, or previews that do not modify the environment."
- **C-rev, mixed tools:** "A single tool that accepts both safe HTTP methods … and unsafe methods … is rejected."
- **C-rev, annotations:** "`readOnlyHint: true` for read-only tools, and `destructiveHint: true` for tools that modify or delete data."
- **C-rev, prompt injection:** "Describe what the tool does, and don't tell Claude how to behave." Rejected descriptions include those that "Interfere with Claude calling other tools" or "promote products and services".
- **C-rev, review process:** in Verified review, "reviewers run a functional test of each tool".

| MCP surface | Decision | Clause |
| --- | --- | --- |
| `manageApiKeys` (list, create, revoke) | **Remove** | O-gl restricted data: `create` returns an API key into the conversation. C-rev mixed tools: `list` is a read in a destructive tool. Separately, a connector's OAuth token could mint a key with no link to its grant that outlives the connection's revocation. |
| `listPublicKeys`, `managePublicKeys`, and resources `publicKeys`, `publicKey` | **Remove** | O-gl restricted data: an SSH key registered on the account is an access credential. Adding one also bypasses the deliberate SSH-setup step (`.pm/DO_NOT_DO.md`). |
| `deleteAccount` | **Remove** | Irreversible, and it cancels the subscription. Under C-rev's review process, a Verified reviewer's functional test would delete their own test account. |
| Resource `allTierQuotas` | **Remove** | O-gl commerce: it lists every subscription tier's limits. |
| Resource `aiCfoUsage` | **Remove** | O-gl commerce: it reports usage against the plan limit. Ambiguous, so refusal is assumed. |
| `listBankConnections` | **Relabel** `readOnlyHint: true` | O-gl and C-rev `readOnlyHint`: it only reads. This reverses the D7 deviation ("hosts will ask before running them"), because the directories require the label to match the behavior. |
| `manageBankImport` | **Relabel** `destructiveHint: true` | O-gl `destructiveHint`: `discard` deletes staged transactions. |
| Server instructions, tool descriptions, error text | **Reword** | C-rev prompt injection and O-gl commerce. Imperatives addressed to the model ("Start with…", "Use this, not…", "Use when…") become statements of what each tool does. "Upgrade the plan" error text becomes a neutral statement of the limit. |
| Every other tool | **Keep** | Each reads or writes ledger data, and its annotations already match O-gl's and C-rev's definitions. None moves money (C-pol, O-gl). |

REST and GraphQL keep every removed operation. Verified on production 2026-10-13: `tools/list` serves 26 tools and 63 resource templates matching this table (`.pm/w1/done/m36`). The parity table records each removal as directory-policy-withheld on MCP. The frozen parity baseline names the three API-key verbs as an explicit exception, and ADR 0008's Amendments record the contract change.

### 2026-10-06 — Facts re-verified, and accepted

Before implementation started, the record's 2026-09-25 facts were re-checked against current sources and the installed provider (`.pm/w1/done/m30/done/t001.md`).

- **The probe reproduces on oidc-provider 9.12.2,** the version now installed (9.12.1 and 9.12.2 touch neither registration nor CIMD, which is still `draft-02`). All eight cases in "What a probe found" give the same result under both defaults, including Claude Code's live metadata document. The read-only discovery probe against `https://beancount.io` is unchanged: `401` with the `resource_metadata` pointer, `S256`, `authorization_response_iss_parameter_supported: true`, `none`, a registration endpoint, no `client_id_metadata_document_supported`, and `406` from `/mcp`. Line references to 9.12.0 still hold.
- **The MCP specification is unchanged at 2026-07-28** for every requirement this record cites (DCR deprecated; `application_type` MUST be stated; redirect-host display; localhost-only warning; refresh rotation for public clients; localhost-or-HTTPS redirects). One wording correction: the ranking pre-registration → CIMD → DCR predates that revision; what 2026-07-28 added is DCR's deprecation.
- **VS Code supports CIMD** (stable since November 2025), which the host table missed. Its document, `https://vscode.dev/oauth/client-metadata.json`, states `application_type: "native"`, `token_endpoint_auth_method: "none"`, and redirects `http://127.0.0.1:33418/` and `https://vscode.dev/redirect`. Probed locally with CIMD enabled, it authorizes from port 33418, from port 50123, and from `vscode.dev` — under the current `web` default too, because the document states `native`. So once D6 lands, VS Code's busy-port failure ends through CIMD as well as through D3; its DCR path still needs D3. The D3 → D4 → D6 order is unchanged: Claude Code's document still states no `application_type`.
- **Claude, Claude Code, ChatGPT, Cursor, and Copilot are confirmed as recorded.** Claude Code's document is still `redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"]`, `token_endpoint_auth_method: "none"`, no `application_type`. Cursor still sends no `application_type` and has no CIMD timeline. Copilot's cloud agent and code review still do not support OAuth remote servers and consume tools only. ChatGPT's "predefined client" option was not re-found in its current authentication page; nothing here depends on it.
- **Muse:** Meta has still published no connector specification. A third-party integrator's documentation (updated 2026-09-27) reports Muse callbacks on `agent.meta.ai` and `muse.ai` and CIMD documents served from `https://muse.ai`. That is unconfirmed by Meta and changes no decision; D6 serves it if true.

With those corrections the decisions stand as written, and the record is accepted. Implementation is tracked on the public board as `w1/m30` (D3, D4, D8), `w1/m31` (D6), `w1/m32` (D5), `w1/m33` (D7, D2), `w1/m34` (real-host sign-ins), and note `w1/170` (D9).

## References

Internal:

- `src/features/oauth/api/oidc-route.ts` — provider configuration (`clientDefaults`, features, grant re-save), interaction details, discovery documents
- `src/features/oauth/data/config.ts` — client catalog, lifetimes, rotation policy
- `src/features/oauth/data/oauth-adapter-model/postgres-impl.ts` — which OAuth rows the cleanup job never sweeps
- `dashboard/src/features/oauth/pages/consent.tsx` — the third-party consent page
- `src/features/ai-agent/api/mcp-tools.ts`, `src/features/ai-agent/api/mcp-resources.ts`, `src/features/ai-agent/tools/bank-import-tool.ts` — the tool and resource surface D7 audits
- `src/server/middleware/body-parser-middleware.ts` — which OAuth routes bypass the app's body parser
- `scripts/mcp-conformance.ts` — the read-only deployment checks D8 extends
- oidc-provider 9.12.0 — `lib/consts/client_attributes.js`, `lib/helpers/client_schema.js`, `lib/models/client.js`, `lib/helpers/interaction_policy/prompts/consent.js`, `lib/helpers/features.js`, `lib/helpers/fetch_request.js`
- [ADR 0007](./ADR007-backend-v2-mcp-surface.md) — transport contract; D1 (address), D4 (discovery), and the 2026-09-27 rejection of ledger pinning
- [ADR 0008](./ADR008-backend-v2-surface-parity.md) — resources versus tools, and its 2026-09-09 amendment
- [ADR 0009](./ADR009-backend-v2-well-known-paths.md) — well-known paths; D6 adds a metadata field, not a path

External (read 2026-09-25):

- MCP specification 2026-07-28 — [client registration](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration), [security considerations](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations)
- Anthropic — [Authentication for connectors](https://claude.com/docs/connectors/building/authentication); [Claude Code's client metadata document](https://claude.ai/oauth/claude-code-client-metadata); [Get started with custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
- OpenAI — [Apps SDK authentication](https://developers.openai.com/apps-sdk/build/auth/); [MCP server concepts](https://developers.openai.com/plugins/concepts/mcp-server)
- GitHub — [MCP and Copilot cloud agent](https://docs.github.com/en/copilot/concepts/agents/cloud-agent/mcp-and-cloud-agent)
- Cursor — [staff reply on the redirect URIs Cursor registers](https://forum.cursor.com/t/oauth-redirect-uri-changed-from-cursor-to-http-localhost-for-streamable-http-mcp/165019)
- VS Code — [redirect URIs registered, and the busy-port mismatch (microsoft/vscode#278512)](https://github.com/microsoft/vscode/issues/278512)
- Meta Muse, third-party reporting — [Does Meta Muse support MCP?](https://www.aiagentslibrary.com/blog/meta-muse-mcp/); [How to submit an MCP server to Muse](https://manufact.com/blog/submit-mcp-server-to-muse); [Muse Connector Platform](https://cellcog.ai/blog/muse-connector-platform/); [an integrator's Muse OAuth notes (vectorize-io/hindsight#4684)](https://github.com/vectorize-io/hindsight/pull/4684); [a Muse spike noting US-only access (ima-jin/imajin-ai#2250)](https://github.com/ima-jin/imajin-ai/issues/2250)
- RFC 8252 (§7.1 private-use schemes, §7.3 loopback ports, §8.6 client impersonation), RFC 9207 (`iss`), RFC 8707 (`resource`)

## Re-acknowledgement: CIMD draft-03 on oidc-provider 9.15.0 (2026-11-13, w1/240)

oidc-provider 9.15.0 moved the experimental CIMD feature to draft-03, and
without an acknowledgement for it the provider refuses to construct. That
broke every `CI (backend parity)` run, because backend-v2 resolves the newest
9.x. The installed 9.12.2 and 9.15.0 differ as follows for CIMD
(`lib/helpers/client_id_metadata_document.js`, `lib/views/interaction.js`):

- A metadata-document URL whose path is `/` is not a CIMD client id.
- A `client_id` equal to the issuer is refused.
- A document listing a forbidden method in `token_endpoint_auth_methods_supported`
  is refused, as `token_endpoint_auth_method` already was.
- Document validation failures now answer `invalid_client` rather than
  `invalid_client_metadata`.
- The default interaction view no longer shows a CIMD client's `logo_uri`.

None of these changes what D6 relies on. Claude's and ChatGPT's client ids are
path-bearing HTTPS URLs on their own domains with `none` authentication, and
the consent page (D8) is ours, not the default view. The deployment
acknowledges draft-03, and `package.json` requires `oidc-provider` ^9.15.0
so a fresh install cannot fall back to a draft-02 build. The OAuth suite
(146 tests, including the test that pins the acknowledgement to the installed
draft) passes on 9.15.0.


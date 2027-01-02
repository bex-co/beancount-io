# Beancount.io MCP guide

[Beancount.io](https://beancount.io/) exposes a remote Model Context Protocol (MCP) server that lets an
agent query a ledger, read and edit its files, fetch reports, and work with linked
banks. It runs inside `backend-v2` at **`/api-gateway/mcp`**. The agent connects to
a Beancount.io deployment; this endpoint does not open a local `.bean` file on
the agent's machine.

This guide describes the implementation in this repository, reviewed on
2026-09-16. It explains the surface rather than counting it: `tools/list` and
`resources/templates/list` are the inventory, and they are what your deployment
actually serves. A number written down here only says when someone last looked.
This document is not a production availability check.

## Connect a client

Use a client that supports **Streamable HTTP**. For a deployment at
`https://books.example.com`, the endpoint is:

```text
https://books.example.com/api-gateway/mcp
```

The shorter `/mcp` path is not registered by the backend. Choose one of the two
credential flows below. A credential may be pinned to a single ledger,
identified as `owner/name` (for example `alice/books`), or left unpinned;
an unpinned credential selects its ledger per call with `ledger: "owner/name"`
on tools and with the `{owner}/{name}` components of resource URIs.

### Personal API key

1. Sign in to your deployment and open `/settings/api-keys` (Personal access
   tokens). Creating a key requires a paid plan.
2. Give the key a name, select `ledger.read` to start with queries and reports,
   and optionally fill **Ledger restriction (optional)** with `alice/books`.
   A pinned key defaults every call to that ledger and cannot widen past it; an
   unpinned key works too, but must then select `ledger: "owner/name"` on each
   ledger tool call and name the ledger in resource URIs. A ledger-pinned
   credential follows its ledger through a rename only while its holder can
   still read the ledger; once they cannot, it is refused and never shown the
   new name. Removing a collaborator, or their leaving, revokes the API keys
   and OAuth grants they hold pinned to that ledger; adding them back restores
   none of them. Deleting the ledger revokes every credential pinned to it.
3. Copy the plaintext key when it is shown. Only its digest and display prefix
   are stored, so the plaintext cannot be retrieved later.
4. Add the endpoint and bearer header to your MCP client's private configuration.

For clients accepting the `mcpServers` JSON format:

```json
{
  "mcpServers": {
    "beancount": {
      "type": "http",
      "url": "https://books.example.com/api-gateway/mcp",
      "headers": {
        "Authorization": "Bearer bcio_replace_with_your_ledger_scoped_key"
      }
    }
  }
}
```

Configuration syntax varies by client; the URL, transport, and HTTP header are
the parts to preserve. Keep the real key out of committed configuration files.

An API key can also be created through `POST /api-gateway/v1/api-keys` using an
authorized browser session or an API-audience OAuth credential with admin
capability. The request body includes `name`, `scopes`, and
`ledgerScope: "alice/books"`; `expiresAt` is optional. See the
[key schemas](../src/features/apikeys/api/api-key-schemas.ts). An API key cannot
create another API key, and a CLI sign-in can create only one with
`ledger.read` or `ledger.write` that expires within 91 days.

MCP itself has no key-management tool. Creating, listing, and revoking keys
happens in the dashboard, the CLI, REST, or GraphQL. The connector directories
forbid an app to handle access credentials, and a key minted through a
connector would outlive revoking that connector
([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md#amendments),
2026-10-09).

### OAuth

For clients supporting OAuth discovery, configure the same MCP URL and start the
client's authorization flow:

1. An unauthenticated MCP request receives `401` and a `WWW-Authenticate` header
   pointing to `{issuer}/.well-known/oauth-protected-resource`. The header also
   names the scopes to request,
   `scope="openid offline_access ledger.read ledger.write ledger.admin"`: the
   same set that document lists as `scopes_supported`.
2. That document identifies the MCP resource and authorization server. The
   client discovers the authorization and token endpoints.
3. The client identifies itself in one of the two ways
   [below](#how-a-client-identifies-itself), then requests
   scopes in authorization code flow with PKCE. The request must include at
   least one ledger scope (`ledger.read`, `ledger.write` or `ledger.admin`).
   A request without one, including one that sends no `scope` at all, is sent
   straight back to the client with `error=invalid_scope` and an
   `error_description` naming those scopes, before any sign-in or consent
   page. In the browser, sign in and review the
   request on `/oauth/consent`: the page shows where you will be returned, the
   name the app gave itself, the domain publishing its metadata when it used
   CIMD, and a warning when the app only returns to your own computer. Select
   one ledger or explicitly choose **All accessible ledgers**, then approve. The
   client chooses the requested scopes; the page displays them and lets you
   approve or cancel.
4. The client exchanges the code and sends the access token as a bearer on
   subsequent MCP requests. Clients requesting `offline_access` can use refresh
   tokens to obtain new access tokens. Every token is a plain bearer: the server
   does not issue DPoP-bound tokens (RFC 9449), so it ignores a `DPoP` proof sent
   to the token endpoint and answers `token_type: "Bearer"`.

#### How a client identifies itself

- **By its own metadata document (CIMD).** Claude, Claude Code, ChatGPT, Codex,
  VS Code, Hermes Agent, LobeHub, Glama, Grok, Perplexity, Zed, opencode and
  goose publish one and use it by themselves: give them the endpoint URL and
  nothing else. So does the Grok Build terminal app, with Grok's or Cursor's
  document. [opencode 1.x](#opencode) needs its document's URL as well. The
  server fetches documents only from the publishers listed in
  `OAUTH_CONFIG.clientMetadataDocuments`
  ([`oauth-config.ts`](../src/features/oauth/utils/oauth-config.ts)). Any other document is
  refused with `invalid_client`, except that a connection made while its
  document was accepted keeps refreshing until it expires or is revoked. The
  server logs a warning with the host and path of each document it refuses, once
  per process and for at most 50 documents.
- **By a fixed client id** you enter in the client's configuration: `cursor`,
  `cline`, `claude`, `codex` or `pi`. There is no secret. Cursor (now the Grok
  Build desktop app) and Cline need theirs. The other three are for a version
  that does not use its document.

A client that can do neither connects with a
[personal API key](#personal-api-key). Do not rely on dynamic client
registration: the MCP specification deprecates it. A registration that nobody
approves expires after 7 days, and the client then has to register again.
Approving it once keeps it.

A client's registered metadata may take at most 8 KB, and so may the parameters
of one authorization request, whether they arrive in the URL or as a pushed
request. Both are counted as JSON. A larger registration is refused with
`invalid_client_metadata`, a larger request with `invalid_request`, and nothing
is stored. Known clients send under 500 bytes for either.

A client that requests `offline_access` gets a refresh token whether or not it
also sends `prompt=consent`, because a third-party app always sees the consent
page. Some clients, such as MCP Python SDK 1.x hosts, leave that prompt out.

A connection lasts while it is used. Access tokens expire after an hour; a
refresh token lasts 45 days and is replaced on every refresh, so a client that
refreshes at least every 45 days — a monthly close is enough — stays connected
without asking you again. A connection is re-approved once a year: one year
after you consented, the client sends you back to `/oauth/consent`. Unused for
45 days, it does the same sooner. Revoking the connection ends it at once: it
cannot refresh, and an access token already issued is refused on its next
request.
The full lifetime table is in the backend
[README](../README.md#session-lifetimes).

This discovery sequence follows the
[MCP authorization specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
Beancount's provider implements it in
[`oidc-route.ts`](../src/features/oauth/api/oidc-route.ts).

The OAuth resource/audience must be **`{issuer}/api-gateway/mcp`**, and a ledger-restricted token
carries its selected `ledger_id`. Application API/mobile tokens targeting
`{issuer}/v1` do not authenticate to MCP. A browser session token or cookie also
does not authenticate to MCP, even though a browser session is used to approve
the OAuth grant.

A refresh request that omits `resource` retains the API audience already
authorized in its refresh grant, including when `openid` is present. It also
retains the approved ledger boundary and cannot increase scopes. An explicit
resource still undergoes the same audience checks. This supports released hosts
such as Docker Gateway, whose refresh request omits the parameter; it does not
change authorization-code exchanges or identity-only clients.

The reverse holds too: an MCP token does not authenticate to REST or GraphQL.
Sent there, it is refused with `UNAUTHENTICATED` "This token was issued for the
MCP endpoint (`/api-gateway/mcp`) and is not accepted here", so a client knows
to switch credentials rather than resend it. Any other credential header that
does not resolve (expired, revoked, malformed, another resource's) is refused as
"not accepted", not as missing. This includes the reads a public ledger serves
without a credential: on a private ledger, a request that sent no credential is
asked for one ("Authentication required"), and a request whose credential was
refused is told so.

### Per-host notes

Each host below has a fixture in
[`oidc-route.test.ts`](../src/features/oauth/api/__tests__/oidc-route.test.ts).
The fixture identifies the host the way the host documents, then authorizes
with the redirect the host really uses. A host without a fixture is not called
supported here
([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md) D8).
Claude Code signed in for real against `https://beancount.io` through its
CIMD document on 2026-10-08. On 2026-10-16, OpenClaw 2026.10.4 (through
dynamic registration) and Hermes Agent v0.22.2 (through its CIMD document)
each signed in, read the ledger, and previewed a write with `dry_run`. The
Cursor desktop 3.24.18 community connection completed native OAuth, a synthetic
balance query and a dry-run preview on 2026-10-22. Its
[dated desktop record](./marketplace-submissions/cursor/native-desktop-rehearsal-20261022.md)
preserves the approved grant's retention and native-card visibility limits.
The VS Code gallery installation completed a synthetic read and dry-run preview
with an existing signed-in account on 2026-10-29. A fresh sign-in with the
default callback port occupied remains unverified. See the
[VS Code native acceptance record](./marketplace-submissions/github/native-accounting-acceptance-20261029.json).

| Host                                | Identifies itself by                                             | Redirect the fixture authorizes with                                                                                                   | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude (claude.ai, Desktop, mobile) | Its CIMD document                                                | `https://claude.ai/api/mcp/auth_callback`                                                                                              | Add the endpoint as a custom connector.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Claude Code                         | Its CIMD document                                                | Loopback on an ephemeral port                                                                                                          | `claude mcp add --transport http beancount <endpoint>`, then sign in from `/mcp`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ChatGPT                             | Its CIMD document                                                | `https://chatgpt.com/connector_platform_oauth_redirect`                                                                                | Calls tools only. Every id a tool argument needs is returned by another tool. ChatGPT cannot send an API key.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Codex                               | Its CIMD document (`chatgpt.com`)                                | Loopback on an ephemeral port                                                                                                          | `codex mcp add beancount --url <endpoint>`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Cursor (Grok Build desktop)         | The fixed client id `cursor`                                     | `http://localhost:8787/callback`, `https://www.cursor.com/agents/mcp/oauth/callback` or `cursor://anysphere.cursor-mcp/oauth/callback` | See [Cursor](#cursor).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Grok Build (terminal, `grok`)       | Grok's CIMD document on 1.x, Cursor's on 2.x                     | `http://127.0.0.1:8787/callback` on 1.x, `http://localhost:8787/callback` on 2.x                                                       | See [Grok Build (terminal)](#grok-build-terminal).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| GitHub Copilot in VS Code           | Its CIMD document                                                | `http://127.0.0.1:33418/`, or any loopback port when 33418 is busy                                                                     | Add the endpoint as an `http` server in `mcp.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| OpenClaw                            | The CIMD document Beancount.io publishes for it (`beancount.io`) | `http://127.0.0.1:8989/oauth/callback`                                                                                                 | `openclaw mcp add beancount --url <endpoint> --transport streamable-http --auth oauth --oauth-client-metadata-url https://beancount.io/.well-known/openclaw-client-metadata.json`, then `openclaw mcp login beancount`. Keep `--transport`: without it OpenClaw uses SSE. Signing in from its Control UI or a per-person gateway returns to that gateway's own address, which the document cannot list: use a [personal API key](#personal-api-key) there. Resources and prompts arrive as `beancount__resources_*` and `beancount__prompts_*` tools. |
| Cline (CLI and VS Code)             | The fixed client id `cline`                                      | `http://127.0.0.1:1456/mcp/oauth/callback`, or the next free port                                                                      | See [Cline](#cline).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Hermes Agent                        | Its CIMD document (`nousresearch.github.io`)                     | `http://127.0.0.1:27890/callback`, or the next of ports 27890–27894                                                                    | Under `mcp_servers` in `~/.hermes/config.yaml`, add `beancount` with `url: https://beancount.io/api-gateway/mcp` and `auth: oauth`, then run `hermes mcp login beancount` in a terminal. Resources and prompts arrive through `list_resources`, `read_resource`, `list_prompts`, and `get_prompt`. `--flow device` is not supported; on a headless machine, paste the redirect URL back at the login prompt. Install Hermes with its own installer: the older PyPI package has no MCP support without the `[mcp]` extra.                              |
| LobeHub                             | Its CIMD document (`app.lobehub.com`)                            | `https://app.lobehub.com/oauth/connector/callback`                                                                                     | Choose **Connect via HTTP** with OAuth, and leave the client ID and secret empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Glama                               | Its CIMD document (`glama.ai`)                                   | `https://glama.ai/mcp/inspector/oauth/callback`                                                                                        | Enter the endpoint in the MCP Inspector.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| opencode                            | Its CIMD document (`opencode.ai`)                                | Loopback on an ephemeral port on 2.x, `http://127.0.0.1:19876/mcp/oauth/callback` on 1.x                                               | See [opencode](#opencode).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| goose                               | Its CIMD document (`goose-docs.ai`)                              | Loopback on an ephemeral port                                                                                                          | See [goose](#goose).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Zed                                 | Its CIMD document (`zed.dev`)                                    | Loopback on an ephemeral port                                                                                                          | In **Settings → AI → MCP Servers**, choose **Add Server**, then **Add Remote Server** ([Zed's guide](https://zed.dev/docs/ai/mcp)). Zed asks you to sign in when the entry has no `Authorization` header.                                                                                                                                                                                                                                                                                                                                             |
| Grok (grok.com)                     | Its CIMD document (`grok.com`)                                   | `https://grok.com/connectors-oauth-exchange-code/`                                                                                     | At `grok.com/connectors`, choose **New Connector**, then **Custom**, and enter the endpoint ([Grok's guide](https://docs.grok.com/grok/connectors)). In a Business or Enterprise team, an admin [adds it first](https://docs.grok.com/grok/connector-management).                                                                                                                                                                                                                                                                                     |
| Perplexity                          | Its CIMD document (`www.perplexity.ai`)                          | `https://www.perplexity.ai/rest/connections/oauth_callback`                                                                            | Add the endpoint as a [custom remote connector](https://www.perplexity.ai/help-center/en/articles/13915507-adding-custom-remote-connectors).                                                                                                                                                                                                                                                                                                                                                                                                          |

The fixed client ids and OpenClaw's document need a deployment built from this
repository on or after 2026-12-23. An older one answers `invalid_client`: leave
the client id or document URL out there.

#### Cursor

Cursor became the Grok Build desktop app on 2026-11-30. Its configuration file
and the client id `cursor` are
[unchanged](https://docs.grok.com/build/agents-window/mcp). For the `grok`
command, see [Grok Build (terminal)](#grok-build-terminal).

In `mcp.json`, put the client id beside the URL:

```json
{
  "mcpServers": {
    "beancount": {
      "url": "https://books.example.com/api-gateway/mcp",
      "auth": { "CLIENT_ID": "cursor" }
    }
  }
}
```

An entry installed from a link or an older listing may have only the URL. If
sign-in fails there, add the `auth` line. A connection that already works needs
no change.

#### Grok Build (terminal)

The terminal app needs only the URL, and version 1.0.99 or newer (`grok update`):

```bash
grok mcp add --transport http beancount https://beancount.io/api-gateway/mcp
```

Then sign in:

- **2.x:** open `/mcps` in `grok`, select **beancount** and press `i`. The
  consent page may say "Cursor", because 2.x identifies itself as Cursor.
- **1.x:** run `grok mcp login beancount`.

Sign-in returns to port 8787 on your computer and can fail while another
program uses that port. 2.x then names the port; `grok mcp login` on 1.x says
only that the sign-in "did not finish". Stop that program and sign in again.

`grok` also reads Cursor's `mcp.json`. It ignores the `auth` line there, so one
file works for both apps.

#### Cline

In the CLI, run `cline mcp add --transport streamableHttp beancount <endpoint>`
without `--yes`, choose **OAuth**, enter `cline` as the client ID and leave the
secret empty. Cline for VS Code reads the same setting from
`cline_mcp_settings.json` (**Edit Configuration**); then choose
**Authenticate**:

```json
{
  "mcpServers": {
    "beancount": {
      "type": "streamableHttp",
      "url": "https://books.example.com/api-gateway/mcp",
      "oauthClient": { "clientId": "cline" }
    }
  }
}
```

#### opencode

opencode 2.x needs only the URL:

```bash
opencode mcp add beancount --global --url https://beancount.io/api-gateway/mcp
opencode mcp auth beancount
```

Without `--global` the server is added to the current folder's `opencode.json`.
If `opencode mcp auth` says "MCP server not found" right after opencode starts,
run it again a few seconds later.

The npm package `opencode-ai` is still 1.x (`opencode --version`); 2.x is
`@opencode/cli`. 1.x does not use its document by itself, so give it the
document's URL as the client id. In `~/.config/opencode/opencode.jsonc`:

```json
{
  "mcp": {
    "beancount": {
      "type": "remote",
      "url": "https://beancount.io/api-gateway/mcp",
      "oauth": {
        "clientId": "https://opencode.ai/oauth/opencode/client.json"
      }
    }
  }
}
```

Then run `opencode mcp auth beancount`. 1.x returns to port 19876 on your
computer. If another program holds that port, sign-in waits without an error:
stop that program and sign in again.

#### goose

goose needs only the URL, and version 1.32.0 or newer. Set up a model first,
then run `goose configure` and choose **Add Extension**, then **Remote Extension
(Streamable HTTP)**. Enter `beancount`, the endpoint, a timeout such as `300`
and any description, and answer **No** to custom headers. That writes this to
`~/.config/goose/config.yaml`:

```yaml
extensions:
  beancount:
    enabled: true
    type: streamable_http
    name: beancount
    description: Beancount.io
    uri: https://beancount.io/api-gateway/mcp
    timeout: 300
```

Sign-in opens in the browser when you next run `goose session`. In goose
Desktop, choose **Extensions**, then **Add custom extension**, with the type
**Streamable HTTP**
([goose's guide](https://goose-docs.ai/docs/getting-started/using-extensions)).

#### Client versions checked

Each of these completed sign-in against this repository's OAuth routes running
locally with dynamic client registration turned off: Grok Build on 2026-12-26,
opencode and goose on 2026-12-27, and the others on 2026-12-23:

| Client                | Version         | Signed in with                                                                                                             |
| --------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Claude Code           | 2.1.354         | The endpoint URL alone                                                                                                     |
| Codex CLI             | 0.177.4         | The endpoint URL alone                                                                                                     |
| Cursor CLI            | 2026.09.18      | Client id `cursor`; with the URL alone it needs registration                                                               |
| Grok Build (terminal) | 1.0.99, 1.0.116 | The endpoint URL alone. 1.0.98 fails: it needs registration.                                                               |
| Grok Build (terminal) | 2.0.25          | The endpoint URL alone                                                                                                     |
| Cline CLI             | 3.0.77          | Client id `cline`                                                                                                          |
| Cline for VS Code     | 4.1.30          | Client id `cline`, through the `@cline/core` sign-in call the extension makes. The extension window itself was not driven. |
| OpenClaw              | 2026.12.18      | Beancount.io's document for it                                                                                             |
| opencode              | 2.0.0, 2.6.7    | The endpoint URL alone                                                                                                     |
| opencode              | 1.19.6          | Its document's URL as `clientId`; with the URL alone it needs registration                                                 |
| goose CLI             | 1.32.0, 1.64.0  | The endpoint URL alone. 1.31.1 fails: it has no document.                                                                  |

A client whose metadata states no `application_type` is treated as a native
app, which is what lets loopback redirects work on any port. GitHub Copilot's cloud
agent does not support OAuth for remote servers, so use a personal API key in
a header there.

### From the MCP Registry

Beancount.io publishes the hosted endpoint to the official MCP Registry
(`registry.modelcontextprotocol.io`) as **`io.beancount/beancount`** (see
[Publishing the registry listing](#publishing-the-registry-listing)). Clients,
subregistries, and aggregators may import that record on their own schedules.
The [marketplace inventory and submission packet](./mcp-marketplaces.md) tracks
actual directory records and external review gates separately; registry
publication does not establish gallery inclusion.
The entry names `https://beancount.io/api-gateway/mcp` and nothing else:
no header and no package, so a client that installs it meets the same `401` and
discovery chain as one configured by hand, and signs in with the OAuth flow
above. Claude Code and Codex do not browse the registry; configure them with the
URL as described earlier in this section.

You can connect directly while a directory listing is under review or has
outdated instructions. In a client that supports remote MCP over HTTP and OAuth,
add `https://beancount.io/api-gateway/mcp` as an HTTP server and sign in when
prompted. In VS Code, run **MCP: Add Server** and choose **HTTP**. On LobeHub,
choose **Connect via HTTP**. The listing's **Manual stdio** option points to
`bea init`, which creates a local ledger.

A self-hosted deployment is not in the listing; configure its URL by hand.

To inspect the published entry:

```bash
curl -fsS "https://registry.modelcontextprotocol.io/v0.1/servers/io.beancount%2Fbeancount/versions/latest" \
  | jq '{_meta, server: (.server | {name, version, remotes})}'
```

## The agent happy path

Five calls cover almost every session. Each links to the section that defines it.

1. **Read.** `listLedgers`, then `getLedgerContext` for the open accounts,
   currencies and payees, then `listLedgerEntries` (or `runBqlQuery`) for the
   entries you need. Every entry carries an `entry_hash`.
2. **Preview.** Send the write you intend with `dry_run: true`, for example
   `addLedgerEntries` with `{"entries": [...], "dry_run": true}`. Approve it only
   when the result says `valid: true` ([the preview rule](#the-preview-rule)).
3. **Commit.** Send the identical call with `dry_run: false`, then call
   `checkLedger` to confirm the ledger is still clean.
4. **Retry safely.** Add a new `requestId` to an entry write, edit or delete.
   If the reply is lost, resend the same call with the same id: the first
   result comes back and nothing is written twice
   ([retry-safe entry writes](#retry-safe-entry-writes-requestid)).
5. **Edit one entry.** Take its `entry_hash` from `listLedgerEntries`, read
   `getEntryContext` for the current `sha256sum`, and send both with
   `updateEntrySource` or `deleteEntrySource`. A `CONFLICT` means the entry
   changed since you read it: read it again and resend. When its hint says to
   send the same call again, other writes kept landing first; resend it as is
   ([failure codes](#failure-codes)).

## Permissions and ledger boundaries

The current implementation computes cumulative capabilities from the grant:

| Scope          | Capability                                                                        |
| -------------- | --------------------------------------------------------------------------------- |
| `ledger.read`  | Query and read ledger content.                                                    |
| `ledger.write` | Read plus ordinary writes, including file edits and bank imports.                 |
| `ledger.admin` | Read, write, and administrative operations, including bank-connection management. |

These are credential ceilings. The protected service also checks the caller's
current relationship to the ledger or other target. Bank access, for example,
requires the ledger's administrator relationship even for bank reads. Possessing
a scope does not grant ownership or collaborator access. The capability rules
live in [`identity.ts`](../src/server/api/identity.ts); final decisions live in
the [authorization service](../src/server/api/authorization/authorization-service.ts).

Ledger tools accept an optional `ledger` argument (`owner/name`). A pinned
credential defaults to its pin and cannot select another ledger. An unpinned
credential must select a ledger explicitly. A ledger is spelled exactly
`owner/name`: one `/`, no spaces and no URL characters. The owner is
case-insensitive (`Alice/books` is `alice/books`) and the name is
lowercase-only. A value that breaks the spelling is `BAD_USER_INPUT` naming the
slug rule it failed, the same on every surface; `Select a ledger using ledger:
owner/name` means no ledger was named at all. Resource URIs select the ledger
with `owner/name` under the same restriction. Account tools need no ledger —
except creation: `createLedger` is refused with `FORBIDDEN` for a pinned
credential, because a created ledger would land outside the pin, where the
creating credential could never see, use, or delete it.
The OAuth consent page offers a single-ledger restriction or explicit account-wide
access, including ledgers accessible in the future and account operations allowed
by the requested scopes. Neither choice is selected automatically. Account-wide
approval works before creating a ledger; choosing to create the first ledger
returns to the same interaction. The backend rejects an omitted choice or a
combined ledger pin and account-wide choice. Refresh preserves the chosen
restriction and the MCP audience. A ledger-pinned credential follows its
ledger through a rename only while its holder can still read the ledger; once
they cannot, it is refused and never shown the new name, and its refresh is
told `invalid_grant`. Removing a collaborator, or their leaving, revokes the
API keys and OAuth grants they hold pinned to that ledger; adding them back
restores none of them.

The registry lists all tools regardless of the caller's permissions; discovery
is not proof that a call is authorized. Identity is resolved for each HTTP
request, and protected services authorize each operation. Revoked API keys and
removed ledger access are checked on subsequent requests. OAuth access tokens
are validated as signed JWTs, and the grant each one names is read on every
request: revoking the grant, or the refresh token that carries it, refuses an
access token already issued under it on its next request. Access tokens last
one hour.

## How a request reaches the ledger

```text
MCP client
  -> POST /api-gateway/mcp
  -> resolveIdentity (optional ledger pin)
  -> per-request McpServer and StreamableHTTPServerTransport
  -> registered tool or resource handler
  -> rate limiter + operation classification
  -> protected application service + authorization decision
  -> ledger service / repository / bank provider
  -> MCP result
```

[`mcp-route.ts`](../src/features/ai-agent/api/mcp-route.ts) builds the request's
`ToolContext` with its identity, ledger ID, and application services. The
[composition root](../src/server/api/composition-root.ts) registers the tools and
resources from feature descriptors and wraps their handlers with the common
operation gate.

For example, `runBqlQuery` calls `LedgerShellService.queryShellText`, which
authorizes the caller and delegates through the ledger API client.
`readLedgerFiles` and the `…LedgerFiles` write tools use `LedgerRepoService`. GraphQL and REST
use these same services. MCP is an adapter to those capabilities; the client's
agent decides which calls to make.

Each request gets a fresh server and transport, with
`sessionIdGenerator: undefined`, and the server is closed after handling it.
There is no persistent MCP session ID, standalone GET stream, or resource
subscription channel. Authenticated non-POST requests (`GET`, `DELETE`,
`OPTIONS`, `PUT`, `PATCH`) return `405` with `Allow: POST`. POST responses can still use SSE framing.
This is compatible with the optional GET stream in the
[Streamable HTTP specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

Send `Accept-Encoding: gzip`, as most HTTP libraries do, and the event stream is
gzipped, each event flushed as it is written. A 1.3 MB file read is then about
0.2 MB.

`notifications/cancelled` is accepted and ignored, whether it arrives alone or
in a batch with the request it names. A call runs to completion once the server
has it, and its POST still gets its result, so a write the client cancels still
commits, and so does one the client disconnects from. When the reply was lost,
resend an entry write with the same `requestId`
([retry-safe entry writes](#retry-safe-entry-writes-requestid)) to get its first
result, or read the latest commit from `checkLedger`. `createLedger` takes a
`requestId` too ([ledger lifecycle](#ledger-lifecycle)).

## Tools

Call `tools/list` for the deployed input and output schemas. Arguments below are
the principal inputs; inspect the schema before constructing a call.

| Tool                            | Inputs and behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Capability         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `runBqlQuery`                   | `{ "query": "BALANCES" }`; returns formatted query output as a string, cut at 1,000 rows or 100 KB with a closing `[truncated: …]` line.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Read               |
| `runBqlQueryStructured`         | `{ "query": "BALANCES" }`; returns column metadata (`dtype` labels) and rows, or a structured text result, matching REST JSON and GraphQL `queryShell`, cut at 1,000 rows or 100 KB with `truncated: true`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Read               |
| `listLedgers`                   | Optional `page`, `limit` (at most 100); omit both for every ledger, stopping at 100 KB with `offset` to read on. A pinned credential returns its one ledger. Start here, then `getLedgerContext`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Read               |
| `checkLedger`                   | Optional `limit` (default 100, at most 1,000), `offset`; `errorCount` (every bean-check error), one page of the errors with file and line in file and line order, entry counts, and the latest commit, in one call. A page also stops at 100 KB, so long errors return fewer than `limit`: `page.nextOffset` is where the next page starts. The text leads with the count and the first error, or `No bean-check errors.` Call after any write.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Read               |
| `getLedgerContext`              | Optional `payeeLimit` (default 50); open accounts, currencies, payees, years and source files, with `accountCount`, `payeeCount` and `sourceFileCount`, and `attributes` holding `tags`, `links` and `closedAccounts`. Each name appears once, and a result stops at 100 KB, accounts kept longest: when `accountCount` is larger than `accounts`, `beancount://{owner}/{name}/accounts?status=open` lists them all.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Read               |
| `listLedgerEntries`             | Optional `account`, `filter`, `time`, `directiveTypes`, `transactionSubtypes`, `documentSubtypes`, `customSubtypes`, `limit`, `offset`; journal entries with the `entry_hash` other tools take. `include_source` adds each entry's `source` (`path`, `lineno`, `text`, `sha256sum`, the text and checksum `getEntryContext` returns), or `null` for a copy or a managed price line; at most 200 entries per page with it. A page also stops at 100 KB, so wide entries return fewer than `limit`: `page.nextOffset` is where the next page starts.                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Read               |
| `getEntryContext`               | `entryHash` or `entry_hash` from `listLedgerEntries`; the source context around one entry — read before editing it. A result stops at 100 KB by cutting `balances_before` and `balances_after`, never `slice` or `sha256sum`; `balances_counts` then counts every position, and the `entry-context` resource lists them all. `generated_from` names the source of a plugin or pad copy. `document_file` names the file of a document the `option "documents"` folder supplies: its `slice` and `sha256sum` are empty and `updateEntrySource` and `deleteEntrySource` refuse it, so rename, move or delete that file instead. `not_booked: true` marks a transaction the ledger could not book; no balance counts it.                                                                                                                                                                                                                                                                                          | Read               |
| `listLedgerFiles`               | Optional `dir_path`, `offset`; lists one directory level, directories first. A trailing `/` is ignored, so `Reports/` lists `Reports`. A `dir_path` that does not exist, or names a file, is `NOT_FOUND`. Each entry carries `path`, `name`, `type`, `size`, `sha` (the lock a delete or update sends back), `lastCommitSha`, `lastCommitterDate` and `lastAuthorDate` (`null` when unknown), as REST `GET …/files` returns them. A listing stops at 100 KB, about 300 entries: `page.total` counts the folder and `page.nextOffset` is where the next page starts.                                                                                                                                                                                                                                                                                                                                                                                                                                           | Read               |
| `readLedgerFiles`               | `files: [{ path, start_line?, end_line? }]`; returns text and line-range metadata.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Read               |
| `appendLedgerText`              | `text`, optional `path`, `dry_run`, `allowInvalid`, `requestId`; appends Beancount directive text, routed by type and date and inserted in date order.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Write              |
| `addLedgerEntries`              | `entries: [{type, entry}]`, optional `dry_run`, `allowInvalid`, `requestId`; appends structured directives, routed by type and date. A preview returns the per-file entry text. `custom`/`query`/`option`/`plugin` have no typed form — add them as raw text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Write              |
| `refreshManagedPrices`          | Optional `ledger`; re-fetches every managed price include (`include "https://beancount.io/prices/BTC-USD"`) not checked in the last 30 seconds and returns each source's status. Never edits the ledger.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Write              |
| `createLedgerFiles`             | `description` or `message`, `files: [{ path, content }]`, optional `dry_run`; creates new files in one commit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Write              |
| `updateLedgerFiles`             | `description` or `message`, `files: [{ path, old_string, new_string } \| { path, content }]`, optional `dry_run`; replaces exact text or whole files in one commit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Write              |
| `deleteLedgerFiles`             | `description` or `message`, `files: [{ path }]`, optional `dry_run`; deletes files in one commit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Write              |
| `updateEntrySource`             | `entryHash`, `sha256sum`, `newContent`, optional `dry_run`, `allowInvalid`, `requestId`; replaces one entry's source. A preview returns the stored replacement.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Write              |
| `deleteEntrySource`             | `entryHash`, `sha256sum`, optional `dry_run`, `allowInvalid`, `requestId`; deletes one entry's source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Write              |
| `deleteEntrySources`            | `entries: [{entryHash, sha256sum}]`, optional `dry_run`, `allowInvalid`, `requestId`; deletes entries' source in one commit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Write              |
| `moveEntrySources`              | `entries: [{entryHash, sha256sum}]`, `toPath`, optional `includeFrom`, `allowInvalid`, `dry_run`; moves entries' source text into another file in one commit, adding its include to `includeFrom` when the ledger does not load it yet. A preview returns each moved entry's text and reports the same `validation` the commit will.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Write              |
| `renameAccount`                 | `from`, `to`, optional `allowInvalid`, `dry_run`; renames an account and every account under it across the loaded files in one commit, moves its documents folders with the `document` lines that name their files, and moves the bank mappings that name it. A preview lists every changed line and mapping and reports the same `validation` the commit will.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Write              |
| `renameLedgerFile`              | `oldPath`, `newPath`, optional `description` or `message`, `updateIncludes`, `dry_run`; moves a file, rewriting includes. A preview names the move plus the rewritten include lines and reports the same `validation` the commit will.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Write              |
| `revertCommit`                  | `sha` (a commit from the `commit` of a write result, or `main` for the latest), optional `description` or `message`, `dry_run`; undoes one commit as a new commit, setting each file it touched back to its parent's contents, and moves back the bank mappings an account rename moved, reading the rename from the commit's content, never its message, so a revert of a revert counts too. A preview lists the files and mappings and reports `validation`. Refused with `CONFLICT` when a later commit changed any of them, or when the commit turned a file into a folder or a folder into a file (`acc` to `acc/x.bean`), which one write cannot undo: delete what it added, then create what it removed, or `git revert` it over Git. Refused with `OPERATION_NOT_ALLOWED`, naming each file, when it would restore more than 5,000,000 bytes, such as a file past the git host's 10 MiB inline limit; `git revert` undoes that commit over Git. A revert that only deletes such a file still commits. | Write              |
| `syncBankTransactions`          | `itemId`, optional `dry_run`; pulls new transactions from a linked bank into staging.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Write              |
| `importStagedBankTransactions`  | `transactions: [{ transactionId, targetAccount, sourceAccount?, allowDuplicate? }]`, optional `filename`, `dry_run`; writes staged transactions into the ledger.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Write              |
| `discardStagedBankTransactions` | `transactionIds`, optional `dry_run`; removes staged transactions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Write              |
| `reconcileBankAccounts`         | `itemId`, optional `dry_run`; re-reads which accounts a bank shares and can delete ones it no longer shares; `removedAccounts` names them, with the staged transactions deleted with each.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Admin              |
| `mapBankAccount`                | `accountId`, `ledgerAccount`; points a bank account at a ledger account.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Admin              |
| `setBankAccountCurrency`        | `accountId`, `currency`; sets a bank account's currency.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Admin              |
| `refreshBankConnection`         | `itemId`; re-reads a connection's health.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Admin              |
| `unlinkBankConnection`          | `itemId`, optional `dry_run`; severs a linked bank. A preview names what goes, with `waitingTransactions`, and in `alsoConnectedTo` your other ledgers where the same bank may stop too.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Admin              |
| `listBankConnections`           | `{}`; linked bank connections and their accounts (with mapping) — the `banks` and `bank-accounts` resources as a tool. Each row's own `id` is what the bank tools take as `itemId` or `accountId`; the rows' `itemId` and `accountId` fields are Plaid's.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Admin              |
| `listStagedBankTransactions`    | Optional `accountId`, `page`, `limit` (at most 100); transactions staged for import, newest first, with the ids `importStagedBankTransactions` and `discardStagedBankTransactions` take — the `bank-transactions/unsynced` resource as a tool. Omit `page` and `limit` for every row, stopping at 100 KB with `offset` to read on (`page` alone reads pages of 30); after importing or discarding a page, read page 1 again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Read               |
| `updateLedger`                  | `name`, `description`, `private`, optional `dry_run`; renames a ledger or changes its description or visibility. A preview returns the current→new diff, with a flip to public called out. Commits echo `dry_run: false`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Admin              |
| `deleteLedger`                  | Optional `dry_run`; permanently deletes a ledger, including its history and linked-bank cleanup. A preview returns the destroy summary — identity, emptiness, size (Git storage in KiB, history included), warnings, and in `banksElsewhere` your banks that may stop on other ledgers. Commits echo `dry_run: false`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Admin              |
| `setLedgerCollaborator`         | `collaborator`, optional `permission` (read, write, or admin; omitted uses the repository default), `dry_run`; grants or changes access. A preview returns the would-be grant, current→requested. Commits echo `dry_run: false`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Admin              |
| `removeLedgerCollaborator`      | `collaborator`, optional `dry_run`; revokes access. A preview returns the would-be revocation. Commits echo `dry_run: false`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Admin              |
| `leaveLedger`                   | Optional `dry_run`; removes the caller's own access. A preview returns the would-be self-removal. Commits echo `dry_run: false`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Admin              |
| `setLedgerStar`                 | `starred`; stars or unstars a ledger for the caller. No `dry_run`: starring is an instantly reversible personal toggle, so there is nothing worth previewing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Write              |
| `createLedger`                  | `name`, optional `description`, `private`, `template` or `setup`, `currency`, `requestId`; creates a ledger. See [ledger lifecycle](#ledger-lifecycle).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Admin              |
| `previewLedgerSetup`            | `setup`; resolves a setup specification and bean-checks its files without creating anything. See [ledger lifecycle](#ledger-lifecycle).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Admin              |
| `createPullRequest`             | `title`, `description`, `clearCommitMessage`, `changes: [{ path, content }]`, optional `baseBranch` (default `main`); proposes the changes as a pull request. See [pull requests](#pull-requests).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Write              |
| `mergePullRequest`              | `prNumber`; merges an open pull request. See [pull requests](#pull-requests).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Write              |
| `rejectPullRequest`             | `prNumber`; closes an open pull request without merging. See [pull requests](#pull-requests).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Write              |
| `generateTempAssetUploadUrl`    | Optional `filename`, `mimeType`; issues an upload URL and `objectKey` for a statement or receipt. See [temporary asset upload and download](#temporary-asset-upload-and-download).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Read, write budget |
| `parseFile`                     | `objectKey`, `fileFormat`; extracts statement rows from an uploaded file. See [parse uploaded statements](#parse-uploaded-statements).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Read, write budget |
| `parseReceipt`                  | `objectKey`, optional `ledger`; extracts a receipt and recommends accounts. See [parse receipts and recommend accounts](#parse-receipts-and-recommend-accounts).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Read, write budget |
| `insertReceiptTransaction`      | `receiptObjectKey`, `input`, optional `requestId`; stores the receipt and writes its transaction. See [insert receipt transactions](#insert-receipt-transactions).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Write              |

Tools with their own sections rather than a row here: `createLedger` and
`previewLedgerSetup` (Ledger lifecycle), `createPullRequest`, `mergePullRequest`
and `rejectPullRequest` (Pull requests), `generateTempAssetUploadUrl`,
`parseFile`, `parseReceipt` and `insertReceiptTransaction` (the temporary asset,
statement and receipt sections).

The implementation is listed in
[`mcp-tools.ts`](../src/features/ai-agent/api/mcp-tools.ts).

`initialize` advertises `listChanged: false` for tools, resources and prompts:
the endpoint is POST-only and stateless, so it never pushes list-change
notifications — list again to see a change.

The three `list…` tools exist for hosts that call tools but never read
resources, such as ChatGPT and GitHub Copilot's cloud agent: every id a tool
takes is also returned by some tool
([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md) D7).
Each `tools/list` entry also declares `securitySchemes` — OAuth 2 with the
scope its most privileged operation needs (`ledger.read`, `ledger.write`, or
`ledger.admin`) — top-level and mirrored in `_meta`, as OpenAI's Apps SDK
reads it to decide when to link an account (D2). The declarations are derived
from the authorization table, never written by hand. The scope is the one the
operation's credential check requires, not its rate budget: a
**Read, write budget** row above accepts a `ledger.read` grant and declares
`ledger.read`, while each call spends the write budget
([Results and failures](#results-and-failures)).
MCP has no API-key tool: keys are minted and revoked on REST and GraphQL
(ADR 019), so a credential cannot mint another through this endpoint.

### Write-flag spellings

Two flags appear on the write tools, and both spellings of each work
everywhere the flag exists, on MCP, REST, and GraphQL alike — a call
pasted from another surface need not be respelled. Passing both
spellings with two different values is refused with `BAD_USER_INPUT`
rather than guessed; omitting both leaves the flag off.

| Flag                  | MCP                                | REST                                                                      | GraphQL                            |
| --------------------- | ---------------------------------- | ------------------------------------------------------------------------- | ---------------------------------- |
| Preview               | `dry_run`, or `dryRun`             | bodies take `dryRun`, bank queries take `dry_run`; each accepts the other | `dryRun`, or `dry_run`             |
| Commit despite errors | `allowInvalid`, or `allow_invalid` | `allowInvalid`, or `allow_invalid`                                        | `allowInvalid`, or `allow_invalid` |

On REST the flag goes where the route reads it: the JSON body, or the query
on the bank writes. Sent in the other place, it is refused with
`VALIDATION_FAILED` rather than ignored.

The preview flag is offered on twenty-two listed tools: the twelve
ledger writes (`appendLedgerText`, `addLedgerEntries`,
`createLedgerFiles`, `updateLedgerFiles`, `deleteLedgerFiles`,
`updateEntrySource`, `deleteEntrySource`, `deleteEntrySources`,
`moveEntrySources`, `renameAccount`, `renameLedgerFile`,
`revertCommit`), the five bank tools that move state
(`syncBankTransactions`, `importStagedBankTransactions`,
`discardStagedBankTransactions`, `reconcileBankAccounts`,
`unlinkBankConnection`), and the five lifecycle mutations
(`updateLedger`, `deleteLedger`, `setLedgerCollaborator`,
`removeLedgerCollaborator`, `leaveLedger`).

### The preview rule

A preview never refuses for new bean-check errors; only the commit does.
The ten tools that project a write through bean-check and refuse its commit
(`appendLedgerText`, `addLedgerEntries`, `createLedgerFiles`,
`updateLedgerFiles`, `deleteLedgerFiles`, `updateEntrySource`,
`deleteEntrySource`, `deleteEntrySources`, `moveEntrySources`,
`renameAccount`) answer a `dry_run` with success, the diff, per-file text or
changed lines, `newErrors`, and `valid`. `valid` is `true` only when
bean-check ran and the write adds no error, so an agent approves a preview
only when `valid` is `true`, then re-issues the identical call with
`dry_run: false`. The same call without `dry_run` is refused (`UNBALANCED` or
`VALIDATION_FAILED`) unless `allowInvalid` records it deliberately. The same
holds on REST (`dryRun`) and GraphQL, which carry `valid` next to `newErrors`.
A preview also writes nothing.

Each `newErrors` item is `{message, source?, code?, hint?}`: the message, the
`file:line` of the offending directive when bean-check reports one, the
engine's stable error `code` (for example `E1001`) when it has one, and a `hint`
with what to do about it where the ledger can tell. The error of a refused
commit starts its own `hint` with those (w31-routine/802). A
preview and a refusal commit nothing, so the entry and text writes
(`appendLedgerText`, `addLedgerEntries`, `updateEntrySource`,
`deleteEntrySource`, `deleteEntrySources`, `moveEntrySources`), an
`updateLedgerFiles` `old_string`/`new_string` edit and a `remove_includes`
file delete name each error at its line in the file as it stands, not where
the entries, edited lines or include lines they add or remove above it would
move it. An error inside the written text keeps its line in that text, as the
preview shows it; a file written whole with `content` is all written text. A
committed `allowInvalid` write reports the line the error has once written.
The published `outputSchema` declares all three, and a client that validates
`structuredContent` against it accepts the result; a key the schema omitted
would make that client reject the whole preview.

A write result stays within 100 KB on MCP, because a host cuts or refuses a
larger tool result before the agent reads its verdict, and a bulk preview
passes that: 1,000 entries, or a 3,000-line diff. The verdict always arrives
whole: `summary`, `validation` with `valid`, `errorsBefore` and `errorsAfter`,
`wrote`, `entryHashes` and `commit`. What grows with the input is cut to fit,
in this order: `validation.newErrors` keeps its leading items (`summary` still
counts every new error), then each `preview` text and each `diff`, cut at a
line boundary and ending `@@ cut at 100 KB: <kept> of <total> lines shown @@`,
then `renameAccount`'s changed lines. `summary` and the text block's lead line
end with what was cut, as in `Would add 1000 entries. No new bean-check
errors. Result cut at 100 KB: preview shows 2732 of 3999 lines.` A commit
refused `VALIDATION_FAILED` for new errors keeps to the same 100 KB: its
message keeps the count and the first errors, then `…`; `newLedgerErrors`
keeps the leading errors that fit; and the hint ends `newLedgerErrors names
the first <n> of <total> new errors.` REST and GraphQL return the whole
preview and every error (w31-routine/633).

An error is new only when the ledger did not already have it. Errors match on
message and file, not line, so an error the write merely moves is not new,
while a second copy of a known message is. The match leaves out the parts of
a message that a write can change without causing the error: the entry's
`(date, "narration")` tag, the figure a failing balance assertion reached
(`got …`, or `accumulated …` for the zero balance `check_drained` checks on
a close), and a lot error's available units (`available …`) or number of
matching lots (`… lots match`). A changed account, expected amount or
requested amount still makes the error new. A transaction that could not be
booked before the write, and cannot be after it for a reason of another kind,
has the same error: a sale recorded before its purchases reads `interpolation
failed`, then `Not enough units`, then `Ambiguous lot match` as they are
added, and no purchase is refused for it. The entry's date, narration and
file tell which one it is. The commodity plugins' errors
match on what they are about. `check_commodity`'s missing-commodity error
matches on its currency alone, because it names whichever account uses the
currency first, so opening an account that sorts before that one, or
renaming that one, reports none as new. `onecommodity`'s error matches on
its account and its set of currencies, in any order and in any file, because
it sits on the account's last entry. A new undeclared currency, or a third
currency in a mixed account, still counts. Three more plugin errors match on
their message in any file, because each is issued once per thing and placed
by a rule that reads entries across files, as stock Beancount places it, so
a write in one file can move it into another. `coherent_cost`'s `Currency
'<currency>' is used both with and without cost` sits on the first
transaction by date that holds the currency without a cost, so an earlier
one in another file, or deleting the first one, moves it. `unique_prices`'
`Disagreeing price entries` sits on the day's first price by line, whatever
its file, so lines written above one price move it to the other's file. Its
message names no pair or day, so it matches on the message alone.
`noduplicates`' `Duplicate entry: …` for any entry but a transaction or a
price sits on the later copy by date and line, so lines written above one
copy move it. So do a second `commodity` directive for a currency
(`Duplicate commodity directives for '<currency>'`), a second `open` or
`close` of an account (`Account <account> is already open (opened on …)`,
also for an open after a close, which reads the account active again as
stock does, w31-routine/454; `Account <account> already closed`) and `noduplicates`' `Duplicate
transaction: …`, while `Unused Pad entry` sits on the earlier of one day's
two pads of an account, which lines written above it move the same way. Each
of those matches on its message in any file too (w31-routine/374). A second currency
held both ways, a second disagreeing pair or day, or a third copy still
counts. `moveEntrySources` matches an
error inside a moved entry in `toPath`, where the entry goes, so moving an
entry that already has an error reports none as new; a second copy of its
message, or an error the move causes elsewhere such as a balance assertion
it breaks, still counts. Only the ledger knows which lines moved, so MCP
reports the ledger's verdict for a committed move as well as its preview, as
REST and GraphQL do (w31-routine/126). The entry edits and deletes report it too:
`updateEntrySource`, `deleteEntrySource` and `deleteEntrySources` commit
exactly what their projection checked (w31-routine/131), and a budget they orphan is
an error only the ledger reports, not the errors resource (w31-routine/170).
`renameAccount` runs the file writes' gate over the files it rewrites, budgets
included, so a budget it orphans is one too (w31-routine/437); a budget on the
renamed account or under it is renamed with it and counts as the same budget.

`renameLedgerFile` and `revertCommit` project bean-check the same way but
never refuse the commit for new errors: each reports the verdict, in the
preview and in the commit alike, and takes no `allowInvalid`. A file rename
projects over the files the move would leave, and the moved file's own errors
go with it to its new path, so renaming a file that carries errors reports
none as new. A revert projects over the files the undo would leave; it is
refused for a conflict with a later commit, never for new errors. Its commit
checks the budgets over those files before it writes them, since the errors
read after it never sees a budget it strands (w31-routine/171). Undoing a
same-content file rename or an account rename carries the moved file's or
renamed account's pre-existing errors with it, as `renameLedgerFile` and
`renameAccount` do (w31-routine/620). It carries
no entry map, so undoing a move reports an error a moved entry already had as
new, in the file it returns to; `errorsBefore` and `errorsAfter` stay equal. The bank
tools and the lifecycle and collaborator tools preview a summary (a sync
count, a destroy summary, a would-be grant), not a bean-check projection, so
`valid` does not apply to them. The registry in
`src/features/ai-agent/api/__tests__/write-preview-matrix.test.ts` classifies
every tool with a preview flag and names the parity tests that prove the rule;
adding a write tool with `dry_run` fails it until the tool is classified.
`preview-commit-differential.test.ts` runs the file tools, the file rename and
the revert twice on identical ledgers, once as a dry run and once as a commit,
and fails when the verdicts differ; every projection tool has a case there or
a written reason in the registry.
The three config-only bank tools (`mapBankAccount`,
`setBankAccountCurrency`, `refreshBankConnection`) publish no preview
argument, and neither does `setLedgerStar` — starring is an instantly
reversible personal toggle, so there is nothing worth previewing.
The matching REST surface is the eleven write bodies (file `PUT` and
`DELETE`, entries, directive text, the entry-source update, delete and
delete-many, the entry move, the account and file renames, and the revert),
the five bank-query routes, the five lifecycle bodies (ledger update and
delete, collaborator set and remove, leave) — bodies take `dryRun`
and each accepts the other spelling — and, accepting `false` and
refusing `true`, the three config routes; the star routes refuse the
key outright. GraphQL offers it on the nine write mutations (bulk entries,
directive text, the three entry-source edits, the entry move, the account and
file renames, and the revert), the five lifecycle mutations, and the five bank
writes — sync, submit, delete, reconcile and unlink — whose results carry the
same preview fields; the unlink mutation stays a `Boolean` and answers `true`
from a preview that runs every check (w1/211). The errors flag is offered on the ten tools whose commit
is refused for new errors: the entry writes, the entry-source edits and move,
and the account rename on all three surfaces, while `createLedgerFiles`,
`updateLedgerFiles` and `deleteLedgerFiles` take `allow_invalid` on MCP and
REST. The bank and lifecycle writes, `renameLedgerFile` and `revertCommit` take
no errors flag.

#### Lifecycle preview shapes

A lifecycle preview runs the commit's checks under the commit's
authority and changes nothing; a commit echoes the flag off
(`dry_run: false`) with no preview. `updateLedger` renders the
current→new diff over the provided fields only, with a flip to
public called out; a rename onto a name another ledger holds, or
onto a renamed ledger's former name, is refused with the commit's
`CONFLICT`, and the ledger's current name renders no rename.
`deleteLedger` renders the destroy summary —
identity, emptiness, size, and warnings covering permanence and
linked-bank cleanup. `setLedgerCollaborator` renders the would-be
grant, current→requested, under the same plan-limit check the commit
enforces, and says when the name may not belong to a known user.
`removeLedgerCollaborator` and `leaveLedger` render the would-be
revocation and self-removal, saying plainly when no current access
could be confirmed. `setLedgerStar` takes no flag (above).
`createLedger` keeps its separate `previewLedgerSetup` tool rather
than the flag — the older precedent this milestone did not revisit.

### Moving entries to another file (w1/m45)

`moveEntrySources` (REST `POST …/entries/move`, GraphQL
`moveLedgerEntrySources`) moves entries into another ledger file in one
commit. Each entry's source text leaves its file (an entry in a `pushtag` or
`pushmeta` scope keeps that scope's tags and metadata, written onto the
entry, below) and is appended to `toPath` in ledger order (by file path, then line), after a blank line and
in `toPath`'s own line ending; `toPath` is created when absent. The include
line goes after `includeFrom`'s last `include`, or at its end when it has none,
and a new `toPath` must be a portable name, as `createLedgerFiles` requires. Entries are addressed as the entry-source
edits address them, `entries: [{entryHash, sha256sum}]` under either hash
spelling, and `listLedgerEntries` with `include_source` returns both for a
whole page. At most 1000 entries move per call.

Entries in a file the ledger does not load would count nowhere, so an unloaded
`toPath` needs `includeFrom`: a file the ledger loads, which gains
`include "<toPath>"`, relative to its own folder, in the same commit. When
`toPath` is already loaded, no include line is added. Neither is one for a new
`toPath` that a loaded file's glob include already covers, as Beancount's glob
reads it (`txns/2026.bean` under `include "txns/*.bean"`): it is loaded once
the move creates it, so it needs no `includeFrom`, and one given adds nothing
(w31-routine/332). A literal include beside the glob would load the file twice.

`pushtag` and `pushmeta` apply by position, and only within the file that
holds them, so their statements stay behind when an entry inside their scope
moves. The move writes that scope onto the entry instead (w31-routine/016):

- The pushed tags go on the header of a transaction, note or document, after
  its last token and before its comment. Tags the entry already writes are
  not repeated.
- Each pushed metadata key goes on an indented line right under a
  transaction's header, with its latest pushed value, unless the entry sets
  that key itself. Beancount gives pushed metadata to transactions alone, and
  so does every read here (w31-routine/370): a `note`, `event`, `price`, `balance`,
  `open` or other directive inside a `pushmeta` scope carries only the
  metadata it writes, in `meta`, a journal `filter`, BQL `meta()` and the
  rest, so it moves without the scope's keys.
- An entry outside every scope moves byte for byte.
- When `toPath` itself ends inside an open `pushtag` or `pushmeta` scope, the
  move isolates the appended entries from it — popping the open scopes before
  them and re-pushing after, or stepping above trailing pushes — so moved
  entries never inherit `toPath`'s unpopped tags or metadata and `toPath`'s
  existing scope state and errors stay intact (w31-routine/493).

A moved entry therefore keeps its tags, its metadata and its base hash. A scoped
entry's text and `sha256sum` change, though, so take the new `sha256sum` from
`getEntryContext` or `listLedgerEntries` with `include_source` before editing
it.

A relative `document` filename resolves against the folder of the file that
declares it, as an include does, so a document entry moving to another folder
would name a file that is not there. The move rewrites it to name the same
repository file from `toPath`'s folder (w31-routine/133): `"receipt.txt"` in
`books/docs.bean` moved to `main.bean` reads `"books/receipt.txt"`, and a
leading `./` is kept. A root-anchored or URL filename, a move within one
folder, and a filename that names no file in the repository are left as
written. The filename is part of a document's hash, so a rewritten entry's
`movedHashes` (and MCP `entryHashes`) entry is its new hash, the one
`getEntryContext` resolves after the commit; a preview reports the same one.

It refuses, writing nothing:

- no entries, or a `toPath` that is not a `.bean` or `.beancount` repository
  path (`BAD_USER_INPUT`);
- an unloaded `toPath` without `includeFrom`, or an `includeFrom` the ledger
  does not load (`BAD_USER_INPUT`, naming `includeFrom` as the fix);
- an entry that already lives in `toPath` (`BAD_USER_INPUT`);
- a stale `sha256sum` for any listed entry (`CONFLICT`): the whole move is
  refused, not the rest of it;
- other writes that changed a file the move touches before each of its 3
  attempts could commit (`CONFLICT`, with a hint to send the same call again;
  see [entry source](#update-or-delete-entry-source));
- a `toPath` or `includeFrom` the ledger cannot read as text
  (`BAD_USER_INPUT`);
- an entry in a managed price include (`OPERATION_NOT_ALLOWED`);
- a credential that cannot write the ledger's files (`FORBIDDEN`);
- a move that adds a bean-check error the ledger did not have
  (`VALIDATION_FAILED`, naming each new error), unless `allowInvalid`. An
  error a moved entry already had goes with it to `toPath` and is not new.

`dry_run` returns `preview` (each moved entry's file and the text `toPath`
receives), `movedHashes`, `includeAdded` and `validation`. A commit returns the
same plus `commit`, and `revertCommit` on that sha undoes it. `movedHashes`
(and MCP `entryHashes`) always reports each moved entry's post-move hash at its
new line in `toPath` on both `dry_run` and commit, even when an identical twin
elsewhere changes its occurrence suffix (w31-routine/493).

#### Recipe: split a ledger by year

1. List the year's transactions with their source, a page at a time:
   `listLedgerEntries` with `time: "2025"`, `directiveTypes: ["Transaction"]`,
   `include_source: true` and `limit: 200`, then `offset: 200` and so on until
   `total` is reached. Keep each entry's `entry_hash` and `source.sha256sum`;
   skip an entry whose `source` is `null` (a plugin's or a pad's copy).
2. Preview the move: `moveEntrySources` with those `entries`,
   `toPath: "2025.bean"`, `includeFrom: "main.bean"` and `dry_run: true`.
   Go on only when `validation.valid` is `true`.
3. Repeat the call without `dry_run`. It returns `commit`; `main.bean` now
   ends with `include "2025.bean"`.
4. For more than 1000 entries, move the rest in further calls. `2025.bean` is
   loaded after the first, so they need no `includeFrom`.
5. To undo a move, call `revertCommit` with its `commit` sha.

### Renaming an account (w1/m43)

`renameAccount` (REST `POST …/rename-account`, GraphQL `renameLedgerAccount`)
renames one account, and every account under it, across the files the ledger
loads, in one commit. It changes account tokens outside strings and comments,
on whole names: renaming `Assets:Check` leaves `Assets:Checking` alone, and
`Assets:Check:Old` becomes `<to>:Old`. Payees, narrations, string metadata,
`note` text and comments keep the old name, and a file the ledger does not load
is not touched. A comment is a `;` comment or a line Beancount skips whole: one
that starts with `*`, `#`, `:`, `!`, `&`, `?` or `%`, where a `"` opens no
string.

The options that name an equity account by its leaf follow it (w31-routine/214).
Beancount books every balance sheet's net income to `<name_equity>:<leaf>`,
where `option "account_current_earnings"` gives the leaf, and the conversions,
a time filter's earlier earnings and its opening balances to the leaves of
`account_current_conversions`, `account_previous_earnings` and
`account_previous_balances`; `account_previous_conversions` names one too.
Each of these options in a loaded file whose account is the renamed one, or
one under it, gets the new leaf in the same commit, in the same quotes and with
the rest of its line, and the preview lists the line: renaming
`Equity:NetIncome` to `Equity:CurrentYear` turns
`option "account_current_earnings" "NetIncome"` into
`option "account_current_earnings" "CurrentYear"`, so the reports book to the
new name. The equity root is the one `main.bean` declares (`name_equity`,
`Equity` by default). An option left at its default names no line, so there is
nothing to rewrite, and every other option keeps its text.

The account's statements move with it (w31-routine/149). Beancount's
`option "documents"` names a folder whose subfolders are named for accounts: a
file in `<root>/Assets/Bank/Checking/` named `YYYY-MM-DD.<anything>` is a
document of `Assets:Bank:Checking`, but only while some entry names that
account, so a folder left under the old name drops every statement in it
without an error. For each documents root `main.bean` declares, the rename
moves every file under the folder of `from`, its descendants' folders included,
to the same place under the folder of `to`, bytes unchanged, in the same
commit. A folder of `from` is each one Beancount's discovery reads as its: the
folder names joined with `:` and NFKC-normalized, so a folder stored
decomposed (`Cafe` and U+0301, as macOS often writes `Café`) or full-width
moves too, into the folder `to` is spelled as (w31-routine/429). A file the
ledger loads stays where its `include` names it, and a root with no folder for
the account changes nothing. Each `document` line in a
loaded file that names a moved file, whatever account it is for, is rewritten
in the same commit to name the file where it went (w31-routine/181). Its filename
resolves from its own file's folder, as Beancount reads it, and keeps its form:
`./`, relative, or root-anchored. The preview lists those lines among the
changed ones. The preview and the commit check the tree the moves leave, so a
`document` line or a documents root that the moves would break is a new error
like any other.

`to` may be any name stock Beancount loads and the hosted engine reads, and
that includes non-Latin components after the first: `Expenses:Food:日本`
renames to `Expenses:Food:食品` or `Expenses:Food:Japan` and back. The root is a
capital letter followed by letters, digits or hyphens. The first component
starts with a capital letter or a digit 0–9. Each later component starts with
an uppercase or titlecase letter, a caseless letter (such as CJK or Arabic) or
a digit 0–9. ASCII inside a component is limited to letters, digits and
hyphens, and a name holds no spaces or control characters. `from` may also be a
name no form or tool opens: one whose root or first component starts with a
non-ASCII letter, such as `Expenses:日本`, which the hosted engine loads and
stock Beancount refuses, one with a component that starts with another
script's digit, such as `Assets:Bank:۱۲۳۴`, or one with a later component that
starts with any other non-ASCII character, such as `Assets:Bank:épargne` or
`Assets:Cash:🍕` (w23-routine/583). Renaming it is how a ledger gets rid of it.

It refuses, writing nothing:

- a `from` or `to` that breaks those rules, such as `Expenses:Food:coffee`,
  or a `to` of `Expenses:日本` or `Assets:Bank:۱۲۳۴` (`BAD_USER_INPUT`, with
  the rule in the message), or the same account twice (`BAD_USER_INPUT`);
- a `to` under another root, such as `Assets:` to `Liabilities:`
  (`BAD_USER_INPUT`); that is a reclassification that changes how reports read
  the account, not a rename;
- a `to`, or any name a descendant would take, that the ledger already uses
  (`BAD_USER_INPUT`), because renaming onto it would merge two accounts;
- a `to` that an option naming the account cannot hold (`BAD_USER_INPUT`,
  naming the option's line): Beancount takes an option's leaf only when every
  part after the root starts with an uppercase letter or a digit, and keeps the
  default for any other, so `Equity:NetIncome` cannot become
  `Equity:Earnings:日本` while `account_current_earnings` names it;
- a `to` whose documents folder, in any form discovery reads, already holds a
  file, when the rename has files to move there (`BAD_USER_INPUT`, naming the
  file), because the move would merge two folders; and two folders of `from`
  that hold the same name, which would both move to one file
  (`BAD_USER_INPUT`, naming both);
- a `from` no loaded file names (`NOT_FOUND`, with a hint to read the ledger's
  accounts first), unless it is a bank mapping's, as below;
- a credential that cannot write the ledger's files (`FORBIDDEN`);
- a rename that adds a bean-check error the ledger did not have
  (`VALIDATION_FAILED`), unless `allowInvalid`. An error the ledger already
  had that names the account, or one under it, goes with it to the new name,
  so renaming an account whose balance assertion is off reports none as new;
- a rename that another write overtook (`CONFLICT`): any commit to a file the
  rename touches, between its read and its commit, refuses the whole rename,
  even a `note` on another account. The tool takes no `sha`; send the same
  call again, and it re-reads the files and renames on their current content
  (w31-routine/130).

`dry_run` returns what the commit would do: `accounts` (each `from`/`to` pair,
descendants included), `files` (each changed line, `before` and `after`),
`documents` (each moved file's `from` and `to` path), `bankMappings` and
`validation`. The message counts the moves: `1 line in 1 file, 1 document
moved`. A commit returns the same plus `commit`; `revertCommit` on that sha
undoes it, putting each moved file back and each moved bank mapping too.

Bank-account mappings that name a renamed account move with it, for every
member of the ledger, after the files commit: otherwise the next sync would
post to an account that no longer exists. The result names only the caller's
own bank accounts; another member's mapping appears with `plaidAccount: null`.
If updating the mappings fails, the commit stands, each mapping says
`updated: false`, and the message names how many still point at the old
account, to fix with `mapBankAccount`.

The same call sent again moves those too, as it does after a rename whose answer
was lost ([below](#when-the-answer-to-a-write-is-lost)): when no loaded file
names `from` any more, each mapping of it, or of an account under it, goes to
the new name if a loaded file has that name. It writes no file, so `accounts`,
`files` and `documents` are empty and there is no `commit` (w31-routine/793).

Reverting the rename moves the mappings back the same way (w31-routine/150).
`revertCommit` (REST `POST …/revert-commit`, GraphQL `revertLedgerCommit`)
returns `bankMappings` beside `files`, in the shape a rename returns: each
mapping, every member's, that names an account the commit renamed, with
`from` the name it holds now and `to` the name the revert gives it back. A
preview lists them with `updated: false` and moves nothing; a commit moves them
after the files commit. A mapping that names an account the rename did not
touch, such as one opened under the new name later, stays where it is. If
updating them fails, the revert stands, each says `updated: false`, and the
MCP `summary` names each one still on the new name, to fix with
`mapBankAccount`. Reverting that revert renames the account again, and its
mappings with it, and so on down any chain of reverts, whatever `message`
each was given (w31-routine/458). A commit counts as a rename by its content,
never its message: every file it modified is exactly one account rename of
its parent, `document` filenames refiled with the statements and options given
the new leaf included, and no renamed account takes a name the parent already
used, which `renameAccount` refuses as a merge. A message alone moves nothing.
A rename committed before options followed the account, which left them as
written, counts too. Any other commit returns `bankMappings: []`.

### Tools renamed on 2026-10-18

Seven tools used to take an `operation` argument and run one of several
operations. OpenAI's app-directory review asks for each operation as its own
tool, so each operation now has its own tool with its own input schema and
annotations ([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md),
2026-10-18 amendment). The old names are gone; a client that cached them gets
`NOT_FOUND` and should list tools again. Each new tool takes its old
operation's arguments without `operation`. For the file tools, drop
`operation` from each `files` item too: a `replace` item becomes an
`updateLedgerFiles` item with `content`.

| New tool                        | Was: tool and `operation`                |
| ------------------------------- | ---------------------------------------- |
| `syncBankTransactions`          | `manageBankImport` `sync`                |
| `importStagedBankTransactions`  | `manageBankImport` `submit`              |
| `discardStagedBankTransactions` | `manageBankImport` `discard`             |
| `reconcileBankAccounts`         | `manageBankConnection` `reconcile`       |
| `mapBankAccount`                | `manageBankConnection` `map_account`     |
| `setBankAccountCurrency`        | `manageBankConnection` `set_currency`    |
| `refreshBankConnection`         | `manageBankConnection` `refresh`         |
| `unlinkBankConnection`          | `manageBankConnection` `unlink`          |
| `createLedger`                  | `manageLedgers` `create`                 |
| `updateLedger`                  | `manageLedgers` `update`                 |
| `deleteLedger`                  | `manageLedgers` `delete`                 |
| `setLedgerCollaborator`         | `manageLedgerCollaborators` `update`     |
| `removeLedgerCollaborator`      | `manageLedgerCollaborators` `delete`     |
| `leaveLedger`                   | `manageLedgerCollaborators` `leave`      |
| `createPullRequest`             | `managePullRequests` `create`            |
| `mergePullRequest`              | `managePullRequests` `approve`           |
| `rejectPullRequest`             | `managePullRequests` `reject`            |
| `createLedgerFiles`             | `editLedgerFiles` `create`               |
| `updateLedgerFiles`             | `editLedgerFiles` `update` and `replace` |
| `deleteLedgerFiles`             | `editLedgerFiles` `delete`               |
| `updateEntrySource`             | `editEntrySource` `update`               |
| `deleteEntrySource`             | `editEntrySource` `delete`               |
| `deleteEntrySources`            | `editEntrySource` `delete_many`          |

File edits lose one thing: an `editLedgerFiles` call could mix creates,
updates, and deletes in one commit. Each file tool still commits all of its
own files together, so a mixed change is now one commit per kind.

### Writing directives as Beancount text

`appendLedgerText` takes the text you would write into a file:

```json
{
  "text": "2026-01-02 * \"Cafe\" \"Coffee\"\n  Expenses:Food   4.50 USD\n  Assets:Cash    -4.50 USD"
}
```

It parses the text into directives and refuses anything that is not one —
prose, a diff, JSON — before writing. That check is a line classifier, narrower
than Beancount's grammar: it reads `YYYY-MM-DD` dates and a quoted string on one
line, so `2026/11/12 event "x" "y"` (a date stock accepts) and a narration that
runs onto a second line are refused as "not a Beancount directive", with a hint
naming the way out (`updateLedgerFiles`, which takes both; `addLedgerEntries` for
a narration with a line break). It also refuses `option`, `plugin` and
`include` lines with `BAD_USER_INPUT` naming the line: they reconfigure the
whole ledger rather than record an entry, so change them deliberately with
`updateLedgerFiles`. `pushtag`/`poptag` and `pushmeta`/`popmeta` around
entries are applied to them as Beancount reads them in place — the tag
written onto each enclosed transaction, note and document (the directives
Beancount tags from the stack), each key's latest pushed value under each
enclosed transaction's header (the one directive Beancount gives pushed
metadata, so a note or event inside the scope is written without it,
w31-routine/370), so a key pushed again holds until its own
`popmeta` and the earlier value comes back after it — and the statements
themselves are not written, because each entry moves to its date position; a
push that is never popped, or a pop with no push left to close, is refused
naming the line. Each directive goes to the file the
ledger's own `bcio` options assign its type and date, unless `path` names one
(a `custom "budget"` is a budget, so `budget_file` routes it, while any other
`custom` goes to `default_file`; read the options as resolved at
`beancount://{owner}/{name}/bcio-options` or REST `GET …/bcio-options`), and is inserted after the last directive
dated on or before it rather than at the end of the file. When that directive is of another kind and org headings
follow it, the new one goes under them, so the starter ledger's first
transaction lands under `* Transactions`, not among the opens (w23-routine/076). The
target file's own `pushtag` and `pushmeta` apply by position, so an entry is
never left inside a scope the file opened, where it would take that scope's
tag or metadata (w31-routine/015). Dated before a scope's first entry, it goes above
the push. Dated strictly inside a scope, it is written between a `poptag #t`
or `popmeta key:` that closes the scope and the same pushes, with the same
values and in the same order, after it. The stored entry carries exactly the
tags and metadata its text does, and the file stays in date order. A
`path` must be a file the ledger loads — one of its
`source-files` — or the call is refused as `BAD_USER_INPUT`: an entry written
anywhere else would never appear in a report. Create and `include` a new file
first. A file the routing rules pick that nothing includes — a new year's file
under per-year includes — gains an `include` in `main.bean` in the same commit,
and the message says so ("main.bean now includes txns/2027.bean"); a glob
include that already covers it needs nothing (w23-routine/062). That commit also
creates the file when it does not exist yet, so reverting it removes the file
again (w31-routine/789). An option's file is a
path from the ledger root, read the way Beancount reads an `include` in
`main.bean`, so `./txns/{year}.bean` routes to `txns/2026.bean`. One that
leads outside the ledger (`../x.bean`, `/x.bean`) is refused as
`BAD_USER_INPUT` naming the option, whose `custom "beancountio-option"` line
is what to fix (w31-routine/152). So is one that names a file the write would
create under a path not every system can store (`<>:"|?*`, a part ending in a dot or
a space, a Windows device name), such as `notes-<year>.bean` with `<year>`
written for `{year}`: the preview is refused as its commit is, and a file that
already has such a name is still written (w31-routine/451). The same applies to `addLedgerEntries` and `importStagedBankTransactions`. A file whose own directives are out of date order gets
them appended, and says so in `appendedUnsorted`.

A `"` that no later quote in the file closes, as a half-typed `note` leaves,
is an invalid token to Beancount, which reads the lines below it as usual.
Text written below it that holds a quote would close it instead, so Beancount
would read every line in between as that string's text and book none of it.
Such a write is refused as `BAD_USER_INPUT` naming the line that opens the
string (`main.bean:88 opens a string no later quote closes (…)`), in a
`dry_run` and with `allowInvalid` too, because no flag makes the ledger read
it: close or escape that quote first. The same holds for an `include` line the
write would add, and for `addLedgerEntries`, on REST and GraphQL as on MCP
(w31-routine/282). An entry that holds no quote, such as a `balance` or a `price`, is
read below such a line and goes in as usual.

Before committing, it checks the projected ledger, as `bean-check` would, with
the ledger engine's own words and codes. Among the text it refuses are an
unquoted booking method (`open Assets:Stock ABC STRICT`, where the grammar wants
`"STRICT"`), a booking method that is not Beancount's exact name
(`option "booking_method" "fifo"`, `open Assets:Broker "Fifo"`), a second
`commodity` directive for one currency, a metadata key repeated on one
transaction or one posting, a negative price (`10 EUR @ -1.10 USD`) and an
account with a colon after it (`Assets:Cash:`). The ledger README lists
[what the service adds to the engine's errors](../../ledger/README.md#validation-what-the-service-adds-to-the-engines-errors)
and [where an answer differs from stock Beancount](../../ledger/README.md#where-an-answer-differs-from-stock-beancount).
Stock accepts a repeated key whose value is the same object (a repeated `TRUE`,
a one-character string), where the engine refuses any; a repeated key on an
`open` or `commodity` is accepted by both.
An account under a root no option names is `Invalid account name` on every
line that writes it, and a `name_*` or leaf option stock refuses
(`option "name_expenses" "支出"`, `option "account_current_earnings" "收益"`)
is an error at its line. The root stays the one stock keeps.
One name stock refuses loads without an error here: a first part after the
root that starts with a caseless or titlecase letter (`Expenses:食物`,
`Expenses:식비`, `Expenses:ǅx`;
[an account name stock refuses](../../ledger/README.md#validation-an-account-name-stock-refuses)).
No structured write opens such an account: not an `open` in
`addLedgerEntries`, nor `createLedger`'s setup accounts (w31-routine/252).
Where a file already opens it, `addLedgerEntries`, `insertReceiptTransaction`'s
`documentAccount` and the bank tools take it like any other (w23-routine/581).
The same goes for an account part that starts with another script's digit
(`Assets:Bank:۱۲۳۴`) and a later part that starts with any other non-ASCII
character (`Assets:Bank:épargne`, `Assets:Cash:🍕`, w23-routine/583), which
stock loads too. A futures currency with a digit after its slash (`/6E`,
`/6JZ26`) loads clean and is written like any other.
New errors are a refusal — `UNBALANCED` when a transaction does not balance —
unless `allowInvalid` records them deliberately. `dry_run` returns the unified diff
and the projected errors without committing, with `valid: false` when there are
new errors: every write preview (`appendLedgerText`, `addLedgerEntries`, the
`…LedgerFiles` tools) reports errors instead of refusing and carries `valid`,
which is what to gate on. The diff is sized by the change, not the file: a
one-entry append to a 100,000-line file is one small hunk, and only a change
that would render more than 10,000 diff lines (a whole-file rewrite, say)
reads `@@ too large to preview (<lines before> → <lines after> lines) @@`,
and a shorter one is still cut at 100 KB ([the preview rule](#the-preview-rule)).
At most 50 directives per call.

Prefer it over `updateLedgerFiles` for adding directives: `updateLedgerFiles`
replaces file contents, so appending with it means reading, concatenating, and
writing the whole file back — which is how entries end up at the bottom of
`main.bean` out of order. Use the `…LedgerFiles` tools to restructure files and
`updateEntrySource` to change a directive that already exists.

Like entry writes, the `…LedgerFiles` tools refuse a change that would add
bean-check errors the ledger did not have (`VALIDATION_FAILED`, naming each
error) on the commit; a `dry_run` returns them instead of refusing, as
`appendLedgerText` does (w1/037): `validation.newErrors` lists them and
`validation.valid` is `false`, so gate a preview on `valid`, not on `isError`.
Errors the ledger already had never block. Pass `allow_invalid: true` (REST: `allowInvalid`) to commit it
deliberately — for example one step of a multi-step restructuring that is only
valid once the next step lands, or write the steps as one batch. The result
still reports the errors under `validation.newErrors`. REST `PUT`/`DELETE
…/files/{path}` behave the same.

### Reading and editing files

Paths are relative to the ledger repository. Use `listLedgerFiles` to discover
them. Line ranges in `readLedgerFiles` are 1-based and inclusive; the response
contains `startLine`, `endLine`, `totalLines`, and raw `content`. It does not
prefix every line of the content with a line number.

One tool per kind of change, each batching its files into one commit:

| Tool                | Each `files` item                                                                                                                                                      |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createLedgerFiles` | `path`, `content`: a new file's text.                                                                                                                                  |
| `updateLedgerFiles` | `path` with either `old_string`, `new_string` (an exact replacement; the old text must occur once) or `content` (the complete replacement text) and an optional `sha`. |
| `deleteLedgerFiles` | `path` and an optional `sha`.                                                                                                                                          |

The commit message travels as `description` on these three tools and as
`message` on REST, GraphQL, `renameLedgerFile` and `revertCommit` — and every
one of the five accepts both spellings, so one argument pastes across all of
them. Two different texts in one call are refused with `BAD_USER_INPUT` rather
than guessed. The three file tools require one of the two on MCP; rename,
revert, REST, and GraphQL leave both optional and default per operation
(`Create/Update/Delete <path>`, `Rename a → b`, `Revert "<subject>"` and the
sha it reverts). A message that is blank once
trimmed counts as omitted: it takes that default where the message is
optional, and the MCP file tools refuse it with `BAD_USER_INPUT`, so no commit
is ever blank (w1/212). `addLedgerEntries`,
`appendLedgerText`, and the
entry-source tools take neither: they compose the message from the
operation and its content (`Add <date> "<payee>"`, `Add N directives to <file>`,
`Update …`, `Delete …`), so a caller message would
duplicate what the server counts.

`readLedgerFiles` returns each file's blob `sha`. Pass it back on a `content`
rewrite or a delete: if another writer committed since you read the file, the
write is refused as `CONFLICT` — "`<path>` changed since you read it" — and
nothing changes. A `dry_run` is refused the same way, as is a REST `PUT` or
`DELETE` preview with a stale `sha` (w1/219). A write that another commit
overtakes while it is being checked is refused at commit time instead, as
`CONFLICT` saying the ledger changed under a concurrent write. Either way the
hint, in MCP `error.hint`, REST `error.metadata.hint` and GraphQL
`extensions.hint`, says to re-read the file and retry with its current `sha`,
building a new `content` from what the file holds now (w31-routine/405). Without `sha`, a whole-file `content` write or a delete
replaces whatever is there now, including changes you never saw. An
`old_string` edit is guarded by its own text, which must still match. When
another write commits first, an `old_string` edit or a create is applied again
to what landed and checked again against it: one that would add bean-check
errors there is refused with `VALIDATION_FAILED` unless `allow_invalid` is set,
nothing is committed, and the other write stays (w31-routine/132).

Sending an `updateLedgerFiles` call again is not always harmless, so
`updateLedgerFiles` publishes `idempotentHint: false` in `tools/list`. An
`old_string` edit whose `new_string` still contains its `old_string`, such as
adding a tag or a link to a transaction's first line, still matches once after
it lands. The identical call then applies it again in a second commit, leaving
`#trip #trip`. After a timeout or a lost reply, read the file with
`readLedgerFiles` before you send an edit again. A whole-file `content` write
converges: sent again, it commits nothing. A repeated `deleteLedgerFiles` or
`renameLedgerFile` finds its path gone and answers `NOT_FOUND`, so both keep
`idempotentHint: true` (w31-routine/436).

A `.bean` or `.beancount` file (in any letter case, such as `new.BEAN`) that the
write creates or rewrites but no loaded file includes is named in `notLoaded`,
and the summary says its entries don't count and were not checked. The write is
neither refused nor the file included: add the `include` line to a loaded file
yourself (w1/227). REST `PUT` and the GraphQL file create and update return the
same `notLoaded`. To split existing entries into a new file, `moveEntrySources`
with `includeFrom` moves them and adds the include in one commit, so no orphan
is ever committed (w1/m45).

Several items may name the same file. They apply in order, each exact-text
replacement matching the text the items before it produced, and the file is
committed once with the result, so the preview's diff is what lands. A path
may not be created twice, created and then deleted, or changed after it is
deleted in one call; those are refused as `BAD_USER_INPUT` before anything is
read.

`main.bean` is the ledger's entry point, so deleting it (`deleteLedgerFiles`,
REST `DELETE`, GraphQL `deleteLedgerFile`) and renaming it away are refused as
`BAD_USER_INPUT`; replace its content to rewrite it. A preview of any change
that would leave the ledger without it reports that as a new error.

Deleting any other file still `include`d by another ledger file is refused
the same way on all three delete spellings, naming the includers. An include counts the
way the ledger loads it — its target resolves to the deleted path relative
to the directory of the file that declares it — and glob includes never
count. A name whose glob characters are escaped is one file and not a glob:
`a[[]1].bean` names `a[1].bean`, for delete and rename alike (w23-routine/483).
The files whose includes count are every `.bean`/`.beancount` file,
loaded or not, and every other file the ledger loads, such as a `.txt` that
`main.bean` includes; a file the ledger never loads, such as a README that
quotes an include line, never counts (w31-routine/023). `remove_includes: true`
(`removeIncludes` on REST and GraphQL) drops those exact include lines in the
same commit, and the refusal names it in its surface's spelling (w31-routine/398);
otherwise drop the include with `updateLedgerFiles` first, then delete.

A file that is not valid UTF-8 (a Windows-1252 export, say) reads back from
`readLedgerFiles` and REST `GET …/files/{path}` with `lossy: true`: its
undecodable bytes show as U+FFFD, and GraphQL `getLedgerFile` returns the exact
bytes as base64. Anything that would rewrite such a file from that text — an
`old_string` edit, `appendLedgerText`/`addLedgerEntries`, or an include rewrite
in `renameLedgerFile` — is refused as `BAD_USER_INPUT` naming the file, so no
write replaces bytes it never touched. Replacing the whole content, deleting
the file, and renaming it (which moves its bytes unchanged) still work.

Send plain UTF-8 text, not base64. For example, these are arguments to
`updateLedgerFiles` for a preview; use an existing path and exact text from your
own ledger:

```json
{
  "description": "Correct a transaction narration",
  "dry_run": true,
  "files": [
    {
      "path": "main.bean",
      "old_string": "\"Grocery shooping\"",
      "new_string": "\"Grocery shopping\""
    }
  ]
}
```

Each created or replaced file, including the complete result of an exact-text
replacement, must be at most **1 MiB (1,048,576 UTF-8 bytes)**. The same size
check applies to a preview. The refusal names the file, and one for an amount
past 28 significant digits names the file and line (`qa/b.bean:2: amount …`),
in a preview and a commit alike. Reads of existing larger files remain available;
generated directive appends are a separate operation and may grow a ledger file
beyond this explicit-file limit. The complete JSON request has an independent
**2 MiB** cap, including JSON escaping, the protocol envelope and all batch
items. Split large batches into separate requests. A request over it is refused
with HTTP 413 and JSON-RPC `-32600` "the body exceeds the 2 MiB limit".

`dry_run` defaults to `false`. With `true`, the tool reads existing files as
needed, checks replacement matches, constructs operations, and runs the same
write authorization and repository-path validation as the commit — a caller
the commit would refuse for authorization or path reasons is refused by the
preview too (new bean-check errors are reported, not refused). The preview returns the
operation `count` and paths plus a unified `diff` per touched file and
bean-check's verdict over the projected content (`validation` with
`errorsBefore`, `errorsAfter`, `newErrors`, and `valid`), so review the diff and
the new errors, and proceed only when `valid` is `true`, before re-issuing the same call with `dry_run: false`. It does
**not** exercise the final repository commit, so a successful preview still
does not guarantee that applying the edit will succeed.

Applying the edit calls `LedgerRepoService.changeFiles` and creates an atomic
commit whose message is the `description` verbatim. Existing-file operations include
the fetched file SHA. The MCP handler does not present an approval dialog;
confirmation behavior belongs to the client. These details come from the
[file-edit implementation](../src/features/ai-agent/tools/edit-ledger-files-tool.ts).

### Bank import workflow

Link a new bank in the browser first; MCP has no tool for the bank-link widget.
The connection/account metadata reads below require `ledger.admin`. A
`ledger.write` credential can perform the import steps when the needed IDs and
mappings are already known. Both still require the current bank relationships.
After linking:

1. Read the `banks` and `bank-accounts` resources, or call
   `listBankConnections`, to find connection IDs and ledger-account mappings.
   A connection's own `id` (pitm*…) and an account's own `id` (pacc*…) are
   the ids the bank tools take; the rows' `itemId` and `accountId` fields are
   Plaid's, and the tools answer them `NOT_FOUND` (w1/224). Each connection
   row carries `lastSync`: its newest sync's `status`, `timestamp`,
   `transactionsAdded` and `errorMessage`, or `null` when it never synced, so
   whether the feed is current needs no browser (w31-routine/m1).
   An account's rows are booked in its `currency`: the one the bank reports, or
   `USD` when it reports none, until `setBankAccountCurrency` changes it. An
   account linked before the bank's currency was read may still say `USD`, so
   check one from a Canadian bank before importing (w31-routine/676).
   Each staged row names that setting as its own `currency`, read when it is
   listed, so a change shows on rows staged before it (w31-routine/681).
2. Call `syncBankTransactions` with the connection's `id` as `itemId` to pull
   bank transactions into staging. A sync that fails while it reads from the
   bank leaves the staged rows as they were; call it again
   (w31-routine/679). One that answers `SERVICE_UNAVAILABLE` because the bank
   did not name the account of some transactions has staged the others; the
   next sync that gets an answer brings the rest (w31-routine/778).
3. Read `bank-transactions/unsynced` or call `listStagedBankTransactions`
   (optionally with an account's `id` as `accountId` to select one bank
   account, and a `limit` of at most 100 to read a large staging area in
   pages; imported and discarded rows leave the list, so read page 1 again
   after each import rather than the next page). Select the
   transactions and accounts to
   book; the suggestion resources can help categorize them. Each
   `bank-transactions/suggested-categories` suggestion names its row's
   `transactionId`: pair suggestions with rows by it, not by `rowIndex`, since
   the staging area can change between reads. The model reads at most 500
   staged rows per call, and both suggestion resources count against the
   plan's AI allowance; a spent allowance is refused with
   `RESOURCE_LIMIT_REACHED`.
4. Call `importStagedBankTransactions` with
   `transactions: [{ transactionId, targetAccount, sourceAccount?, allowDuplicate? }]`.
   The ledger's own options route each row by its date, as they route a
   transaction `addLedgerEntries` adds: `transaction_file`, else
   `default_file`, else `main.bean`. Under `txns/{year}.bean` an import that
   spans New Year writes two files, and a new year's file is created and
   included. Each row of the preview names its file as `filename`, and `wrote`
   lists every file written (`files` on REST and GraphQL). Optional `filename`
   sends every row to one existing file instead, whatever the options say. An
   option that names no usable file is refused as `addLedgerEntries` refuses
   it, in the preview too, unless `filename` is given (w31-routine/678). The
   preview, each file and `entryHashes` keep the order of `transactions`
   (w31-routine/677).
5. Call `discardStagedBankTransactions` with `transactionIds` to remove
   unwanted staged transactions. That is for good, on REST, GraphQL and the
   dashboard too: no later sync stages them again, and there is no undo
   (w31-routine/780). A discarded pending charge that posts is staged as a new
   row, whose `pendingTransactionId` names it. A bank that is disconnected and
   connected again sends everything anew.

To book a whole backlog to one account, repeat one `targetAccount`. The import
takes its target per row on REST and GraphQL as on MCP and has no "default
target" argument; the dashboard's Bank Sync table does the same for a selection
with its _Set for selected_ control. Read a page of `listStagedBankTransactions`
(a `limit` of at most 100) and send one `importStagedBankTransactions` whose
`transactions` carry each row's `transactionId` (not its `id`) and the same
`targetAccount`, an account the ledger already has, such as
`Expenses:Uncategorized`. Leave `sourceAccount` out, so each row is booked from
the account its bank account maps to, and preview the call with `dry_run: true`
first. Imported rows leave the staging list, so read page 1 again and repeat
until a page comes back with fewer rows than `limit`. A row that should go
elsewhere, because a suggestion or you picked a better account, keeps its own
`targetAccount` in the same call.

An import whose reply was lost has still landed, and sending it again is
refused with `BAD_USER_INPUT` ("already synced to ledger", or "already in the
ledger" when the staged row was re-created) rather than written twice. The
refusal's hint says to find it in the ledger's journal with
`listLedgerEntries`; on REST and GraphQL the same sentence names their own
journal read (w31-routine/409). Unlike the entry-write tools, the import takes no
`requestId`: the staged transaction is its own idempotency key.

Rows that are already booked refuse the whole import, in the preview too, and
one refusal names every one of them, however many, with a sentence for each kind:
"already synced to ledger", "already in the ledger", the posted version of a
pending charge that was imported, and one that may be an imported transaction
under another id (both below). Leave those rows out and send the
rest. A discard refuses the rows already synced to the ledger in the same way
(w31-routine/684).

An import or a discard that names a row no longer staged is refused whole with
`BAD_USER_INPUT`, in the preview too, and the message names the ids that were not
found: ten at most, then a count. The usual cause is a sync, scheduled or sent by
the bank, that ran after the list was read and replaced the row of a pending
charge that posted. Read the list again and send the rest. An id that belongs to
someone else is named the same way. An id sent twice in one call is refused by
name as well, before any lookup (w31-routine/677).

A staged row with `isPending: true` is a charge the bank has not posted yet, and
an import writes it with the flag `!`. When it posts, Plaid removes that row and
sends a new one, with another `transactionId` and maybe another date, name and
amount (a tip, a fuel hold). The new row's `pendingTransactionId` names the
pending one; it is `null` on every other row, and when Plaid cannot match the
two. When the ledger holds the entry imported from the pending row, the import
of the posted row is refused with `BAD_USER_INPUT`, in the preview too: the
message names the posted row and the entry's `import-id`, and the hint says to
correct that entry and discard the staged row, with each surface's operations.
A posted row whose pending version was never imported, or whose entry was
deleted, imports as usual. If the ledger cannot answer that check, an import
with such a row is refused with `SERVICE_UNAVAILABLE` and writes nothing. When
Plaid names no pending row, only a look at the ledger finds the entry: the
`categorize-imports` playbook asks about every `!` entry with a `plaid:`
`import-id` from the same payee, whatever its amount (w31-routine/675).

When Plaid gives a bank account a new id, it may send transactions again under new
ids, and names nothing that tells one from a second charge of the same day and
amount. Such a row is refused with `BAD_USER_INPUT`, in the preview too, while the
earlier one is in the ledger or in the same import ("may be the same as one that
the bank sent under another id"). Like a pending row's, its import waits with
`SERVICE_UNAVAILABLE` while the ledger cannot answer (w31-routine/777).

After a bank was disconnected and connected again, Plaid sends the whole history
under new ids. So a row that looks like an entry that the ledger has is refused in
the same way (w31-routine/779): one that posts the row's amount and currency to its
ledger account, at most three days away, one for one and the nearest day first. An
entry that the bank's present connection sent as another transaction is none of
them, so equal fares in an ordinary month are not asked about. The entry can also
be written by hand, imported from a statement, or the other side of a transfer.

Both refusals list each row in `error.possibleDuplicates`, with the entry's import
id, `date`, `payee` and `narration`, `null` where it has none. Show the user both, and
discard the rows that are the same. For the others, send the import again
with `allowDuplicate: true` on each: one answer can cover many rows, and a row
without it is asked about again. It does not import a row whose own id, or whose
pending version, is in the ledger.

A ledger that BQL cannot read, or that fails to answer a query once, is checked by its
journal (w31-routine/781). When that gives no answer either, every row without
`allowDuplicate: true` is refused with `BAD_USER_INPUT` and listed in
`possibleDuplicates` with `reason: "NOT_CHECKED"`, its own `date` and no entry. Send
the same import again. If it still cannot be checked, tell the user so, and import the
rows with `allowDuplicate: true` once they want that.

Two imports, or an import and another write, at once both land. When another
write commits between the import's read of the ledger and its commit, the
import runs again on what landed, up to 3 attempts, its staged-row and
already-imported checks included: a transaction the other write imported is
refused as above, never booked twice. Only when every attempt loses is it
refused with `CONFLICT`: nothing was imported, and the hint says to send the
same call again. REST and GraphQL behave the same (w31-routine/433).

Every bank id argument above also accepts the snake_case spelling the tools
historically took (`item_id`, `account_id`, `transaction_ids`, and the
submit-item `transaction_id`/`target_account`/`source_account` triple plus
`mapBankAccount`'s `ledger_account`), so ids paste straight from the
resources that report them. Passing both spellings with two different ids
is refused with `BAD_USER_INPUT` rather than guessed. REST and GraphQL
take the camelCase spelling only, as they always have.

`syncBankTransactions`, `importStagedBankTransactions`,
`discardStagedBankTransactions`, `reconcileBankAccounts`, and
`unlinkBankConnection` accept `dry_run: true` to invoke their service preview
paths. `mapBankAccount`, `setBankAccountCurrency`, and `refreshBankConnection`
have no preview contract and publish no `dry_run` argument, so passing one is
refused as an undeclared argument before any bank service runs. Each tool's
input schema is in [`bank-import-tool.ts`](../src/features/ai-agent/tools/bank-import-tool.ts)
(`BANK_OPERATIONS`).

### Asset and archive URL discovery

`beancount://assets/download-url{?ledgerRepoId,filename}` returns
`{ "downloadUrl": "..." }` for a repository asset. Both arguments are required;
`ledgerRepoId` is the positive numeric repository ID, and `filename` is a path
relative to its asset directory. The service resolves the ledger, enforces the
credential pin and file-read permission, and signs the URL. REST exposes this
at `GET /api-gateway/v1/asset-download-url` with the same query arguments.
This URL and the temporary asset URL below preview PDFs, images, `.csv`
and `.txt` files inline and download any other file as an attachment; the
description of each binding on every surface lists the extensions
(`ASSET_VIEW_DESCRIPTION` in `src/features/s3/asset-view-description.ts`).
An ID the caller cannot use is refused the same way whether a ledger has it or
not, and the refusal never names the ledger the ID resolved to: `UNAUTHENTICATED`
for an anonymous caller, `FORBIDDEN` for a credential without `ledger.read` or
one pinned to another ledger, and `NOT_FOUND` "Ledger not found" otherwise.

`beancount://{owner}/{name}/archive-download-url` returns the existing HTTP URL
for `main.zip`, on the server's public origin. For an MCP caller the
URL is `{issuer}/api-gateway/mcp/archive/{owner}/{name}/main.zip`, a streaming
route under the MCP resource: fetch it with `Authorization: Bearer` and the same
MCP credential (audience `{issuer}/api-gateway/mcp`) or a personal API key, at
any archive size ([ADR 0007](../../../docs/adrs/ADR007-backend-v2-mcp-surface.md)
amendment). A browser session is refused there with `UNAUTHENTICATED`, as on the
JSON-RPC endpoint; the credential pin, per-ledger read authority and the shared
archive-download budget apply as on the REST download. REST and GraphQL callers
still get the v1 URL. Every archive fetch checks access again and returns a
`private, no-store` response. Credentials are never embedded in archive URLs.
Discovery refuses a ledger the caller cannot read and one that does not exist
the same way: `NOT_FOUND` "Ledger not found", or on REST and GraphQL
`UNAUTHENTICATED` for an anonymous caller.

Asset URLs use object-storage signatures and their configured expiry. Previously
issued asset URLs remain usable until that expiry; relationship revocation
prevents issuing new URLs. Archive URLs instead require current authorization
at download time. These resources discover URLs.

For direct archive delivery, read
`beancount://{owner}/{name}/archive/{archive}`. It returns an MCP resource
`blob` containing base64-encoded archive bytes, with the upstream `mimeType`.
The original Content-Disposition value is retained in
`_meta["beancount/contentDisposition"]`. Decode `blob` to save the archive.

`{archive}` is a branch, tag, or commit followed by `.zip` or `.tar.gz`. Any
other name is refused with `BAD_USER_INPUT` before the repository is contacted.
A reference that names no branch, tag, or commit — including a well-formed but
unknown full commit SHA — answers `NOT_FOUND` promptly. `SERVICE_UNAVAILABLE`
means the repository host itself failed, and only that is worth a retry.

The blob is capped at 8 MiB of archive bytes. A resource read is one JSON-RPC
message, so the archive is held whole in memory, and base64 adds a third. A
larger archive is refused with `OPERATION_NOT_ALLOWED` (JSON-RPC `-32003`) as
soon as its `Content-Length` or the bytes read so far pass the cap, and the
error's `hint` names `beancount://{owner}/{name}/archive-download-url`. The URL
that resource returns to an MCP caller streams at any size with the same MCP
credential, an OAuth token or a personal API key, as above, so a client
connected only through MCP OAuth needs no other credential to download a larger
archive; a browser session is refused there. The URL names `main.zip`, and its
last path segment takes any other `<ref>.zip` or `<ref>.tar.gz`. The cap applies
only to the `archive/{archive}` blob.

MCP and both REST spellings share the existing 30-downloads-per-minute
credential bucket; a refused read still spends one. Every download checks
current ledger access. REST streams the response from Gitea; MCP buffers it,
up to the cap, to produce a base64 resource payload. GraphQL's deliberate
raw-byte exclusion remains unchanged.

### Pull requests

Read `beancount://{owner}/{name}/pull-request{?prNumber}` to inspect metadata,
file statistics, and the full diff. This requires repository read authority.

Three tools, each requiring repository write authority and a `ledger` target
(`owner/name`), which may be omitted for a pinned credential:

- `createPullRequest` requires `title`, `description`, `clearCommitMessage`, and
  `changes: [{ "path": "...", "content": "..." }]`. Each content value is the
  complete replacement file text; empty title/description and a missing commit
  message are refused. `baseBranch` defaults to `main` — say so when the
  target is not `main`. Before opening the PR the service verifies the branch
  differs from base and refuses a diff-less branch unless `fastForward: true`
  skips verification. The changes land as one commit on a new `pr-patch-*`
  branch made from `baseBranch` in the same request, so the branch exists only
  if the whole change was committed. The result carries the PR's actual `baseBranch`/`headBranch`
  refs — use those to follow up, not the requested names.
- `mergePullRequest` requires `prNumber` and merges the PR (GraphQL and REST
  call this operation approve).
- `rejectPullRequest` requires `prNumber` and closes it without merging.

Reviews apply immediately; preview is unsupported. Repository refusals return
`success: false`; MCP additionally reports `isError` with code
`OPERATION_NOT_ALLOWED` and retains the domain payload under
`structuredContent.result`. A create failure names the step that failed
(`reading main.bean`, `committing the changes to new branch …`, `opening the pull request`) and
Gitea's reason when it gave one. When the repository server itself fails
(5xx or unreachable), every surface answers `SERVICE_UNAVAILABLE` with that
message, and its hint says whether a retry can help. A failed commit
leaves no branch, and a failure after it (an empty diff, opening the PR) deletes
the branch it made (best effort), so no partial changes are left behind.
Unsafe repository-relative paths are rejected before a branch is created.

REST uses `/api-gateway/v1/ledgers/{owner}/{name}/pull-requests` for creation,
`/{prNumber}` for inspection, and `/{prNumber}/approve` or `/{prNumber}/reject`
for review. The three mutations use POST; review bodies are `{}`.

### Ledger lifecycle

`createLedger`, `updateLedger`, and `deleteLedger` require administrative
authority and apply changes immediately. Creation can be previewed first with
`previewLedgerSetup`; `updateLedger` and `deleteLedger` take `dry_run` and
return a preview of the change instead of applying it.

- `previewLedgerSetup` requires `setup`, the same setup specification
  `createLedger` accepts ([ADR 026](../../../docs/adrs/ADR026-dashboard-onboarding.md)). It creates nothing and
  returns the resolved `preset`, `operatingCurrency`, and `historyStart`, the
  `accounts` the ledger would open, and the `files` it would write, keyed by
  path, plus `validation: { ok, errors }` — bean-check's verdict on those
  files, run by the ledger service before anything exists. `createLedger`
  with a `setup` runs the same check and refuses with `VALIDATION_FAILED` on
  `setup` when the new ledger would not load. A specification `createLedger`
  would refuse — an unknown preset or capability, an unsupported currency, an
  invalid date, a known opening on `Equity:OpeningBalances` itself — is
  refused here with the same `setup` validation error. It needs the same
  account authority as creation.
- `setup.modules` adds personal-only account groups to a `personal@1`
  ledger, each at most once: `investments@1`, `rental-property@1` (with an
  optional `propertyName`, an ASCII account component defaulting to
  `Property1`), and `side-business@1`. The files never depend on module
  order, and `accounts` may name a selected module's account. A module with
  another preset, an unknown or repeated module, or a misplaced or invalid
  `propertyName` is refused with the same `setup` validation error on REST,
  GraphQL (`LedgerSetupModuleInput`), and MCP.
- `createLedger` requires `name` and accepts `description`, `private`, and either
  `template` (`STARTER` or `SAMPLE`) or `setup`; passing both is a validation
  error, and omitting both selects starter files. `setup` takes a `preset` and
  optional `title`, `operatingCurrency`, `historyStart`, `capabilities`, and
  `accounts`. `historyStart` is the first day of the books: every account
  opens on it. Omitted, it is the server's current date in UTC, which in the
  evening across the Americas is already the user's tomorrow, and an entry
  dated before it is refused as using an inactive account — pass the user's
  local date. The `historyStart` field says the same on REST, GraphQL, and
  MCP (w31-routine/225). A `known` account's `amount` is its own opening posting,
  but the `balance` assertion written for it on `historyStart` counts the
  accounts under it, as Beancount's does: a parent known alongside its
  sub-accounts asserts the sum of their openings in its currency (`Assets:Bank`
  at 100 with `Assets:Bank:Checking` at 50 asserts 150), and the `amount` field
  says so on all three surfaces (w31-routine/306). Names use lowercase
  letters, numbers, and underscores joined by single hyphens, up to 100
  characters — the name the ledger is stored under. A name the service would
  store differently (`x-`, `-x`, `a--b`) is refused, naming the form to use
  (w23-routine/064), cut to 100 characters when it is longer, so the name offered
  passes the same checks (w31-routine/397); the same rule applies to
  `updateLedger`'s `name`. Creation
  uses the authenticated account and accepts no `ledger` selector; a
  ledger-pinned credential is refused with `FORBIDDEN` — use a credential
  without a ledger pin to create ledgers.
- `createLedger` also accepts `currency`, an ISO 4217 code that becomes a
  starter ledger's `operating_currency`; omitted or null keeps `USD`, so a
  request without it creates exactly the starter files it always did. It is
  refused with a `currency` validation error when it is not a supported code
  (the list the profile's `defaultCurrency` is checked against), with `template:
SAMPLE` (the demonstration ledger stays in `USD`), or with `setup` (use
  `setup.operatingCurrency`). Creation never reads the profile
  `defaultCurrency`; clients prefill the field from it.
- `createLedger` also accepts `requestId` (1–200 characters) for safe retries.
  Repeating a creation with the same `requestId` and the same inputs returns
  the ledger the first call created instead of creating a second one; reusing
  it with different inputs is a validation error, and a repeat while the first
  call is still running is a conflict carrying `requestInProgress: true` and
  `reasonCode: "REQUEST_IN_PROGRESS"`, as an entry write's does. A call that
  is refused (a plan limit, a refused name) releases its `requestId`, so
  repeating it runs the creation again. A call whose answer was lost on the way
  (`SERVICE_UNAVAILABLE`, or no reply) may have made the ledger. The repeat
  looks for it first: it returns that ledger, whatever was written to it since,
  and otherwise creates it. While that ledger has no files yet, for at most
  three minutes after the first call, the repeat is the same conflict
  (w23-routine/567). A successful `requestId` is remembered for 24 hours.
- `private` controls who can read the ledger. On create, an omitted or null
  value keeps it private; `false` publishes it: its transactions, balances,
  files and full commit history, with each commit's author name and email,
  become readable by anyone with the link and by search engines (w23-routine/241). The
  `dry_run` preview of that change carries the same words as a warning.
- `updateLedger` accepts `ledger` and optional `name`, `description`, and `private`;
  an omitted field stays as it is.
- A name another ledger holds is a `CONFLICT` on create or rename. So is a
  renamed ledger's former name: the repository host keeps it as a redirect to
  the renamed ledger, so the name stays taken though no ledger has it, and the
  refusal (reason code `LEDGER_NAME_RESERVED`) names the ledger it redirects to
  (w23-routine/061). Renaming a ledger back to its own former name is allowed.
- `deleteLedger` takes `ledger` and optional `dry_run`, and returns
  `{ "ledgerId": "owner/name" }`; a preview returns `{ "ledgerId", "preview" }`.

For update/delete, unpinned credentials must supply `ledger`; pinned credentials
may omit it and cannot select another ledger. Creation and update return ledger
metadata and clone URLs. REST exposes `POST /api-gateway/v1/ledgers/preview`,
`POST /api-gateway/v1/ledgers`, and
`PUT`/`DELETE /api-gateway/v1/ledgers/{owner}/{name}`; GraphQL exposes the
`previewLedgerSetup` query and the `createLedger`, `updateLedger`, and
`deleteLedger` mutations.

Only the ledger's owner can delete it; an admin collaborator gets `FORBIDDEN`.
Deletion uses the same cleanup sequence as GraphQL: it deletes the repository,
then revokes the ledger's bank connections and deletes their local metadata. If
repository deletion fails, the bank connections stay as they were. If the
preliminary repository-ID lookup fails, bank cleanup is skipped and repository
deletion still proceeds.

### SSH public keys

MCP has no SSH-key tool or resource. An SSH key registered on the account is an
access credential, which the connector directories forbid an app to handle
([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md#amendments), 2026-10-09). List, add, and remove keys in the dashboard, with GraphQL, or at
`/api-gateway/v1/public-keys` and `/api-gateway/v1/public-keys/{keyId}`.

### Collaborator changes

Each tool requires `ledger.admin` and the current relationship for its
operation. Supply `ledger: "owner/name"` for an unpinned credential; a pinned
credential can omit it.

| Tool                       | Arguments                                                                    | Effect                                                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `setLedgerCollaborator`    | Required `collaborator`; optional `permission` (`read`, `write`, or `admin`) | Add or update membership, subject to the existing collaborator limit. Omitted or null permission uses the repository default. |
| `removeLedgerCollaborator` | Required `collaborator`                                                      | Remove that member.                                                                                                           |
| `leaveLedger`              | No collaborator or permission argument                                       | Remove the authenticated caller. Owners cannot leave their own ledger.                                                        |

These tools take `dry_run` (`dryRun` on GraphQL) and preview the change
without applying it. Undeclared arguments are rejected. Only an explicit collaborator can leave: the
owner, or a reader of a public ledger who holds no grant, gets
`OPERATION_NOT_ALLOWED` saying why, while a caller who cannot see the ledger
still gets `NOT_FOUND` (w23-routine/063). A membership removal affects the next
protected call.

## Undo a change

Every write that makes a commit returns its sha as `commit`: the file tools
(`createLedgerFiles`, `updateLedgerFiles`, `deleteLedgerFiles`),
`addLedgerEntries`, `appendLedgerText`, `renameLedgerFile`, the entry-source
edits (`updateEntrySource`, `deleteEntrySource`, `deleteEntrySources`),
`insertReceiptTransaction` and `revertCommit` itself, with the same field on
their REST and GraphQL twins (REST file `PUT`/`DELETE`, GraphQL
`createLedgerFile`, `updateLedgerFile` and `deleteLedgerFile`). A preview has
none, and a write that landed but lost its answer names none rather than a
wrong one. `revertCommit` takes that sha (or `main` for the latest commit),
previews with `dry_run`, and commits the undo as one new commit that sets each
file the commit touched back to its parent's contents; its own result carries
the new `commit`. It is refused with `CONFLICT` naming the file when a later
commit changed any file the revert would touch, so an undo never discards newer
work; its hint says to read the current files and change them yourself, naming
each surface's read and file writes (MCP `readLedgerFiles` and the
`…LedgerFiles` tools, GraphQL `getLedgerFile` and the `…LedgerFile` mutations,
REST `GET`, `PUT` and `DELETE` on the file). A merge or root commit cannot be
reverted; that hint names each surface's commit list (w31-routine/407). A write that
lands between the revert's reads and its commit refuses it as `CONFLICT` too, with
nothing reverted; its hint says to send the same call again, which re-reads the
files and either reverts or names the file the newer commit changed (w31-routine/406).
Undoing a commit that turned a file into a folder or a folder into a file
(`acc` to `acc/x.bean`, `2026/only.bean` to `2026`), which only a Git push
makes, is refused with `CONFLICT` as well, in the preview as in the commit:
the git host checks every path a write creates against the tree it starts
from, where what that commit added still stands. Its hint names the two writes
that undo it on each surface, a delete of what the commit added and then a
create of what it removed, the commit details that show what it removed, and
`git revert` over Git (w31-routine/463).
Undoing a `renameAccount` commit also moves back the bank mappings it moved,
and lists them in `bankMappings`. A mapping moves only when the files the
ledger loads after the undo name the old account and no longer name the new one
([Renaming an account](#renaming-an-account-w1m43)).

## Resources

Resources provide URI-addressed context, separate from `tools/call`, following
MCP's [resource model](https://modelcontextprotocol.io/specification/2025-11-25/server/resources).
Discover them with **`resources/templates/list`**, then instantiate a URI and
send `resources/read`. Templates are the complete inventory. `resources/list`
enumerates instances rather than templates, and returns a narrower set: for
each ledger the credential can read, its static reads — `source-files`,
`statements/income-statement`, `statements/balance-sheet`, `accounts`,
`metadata`, `payees`, `errors` — plus up to 100 of its source files (the
`source-files` read lists them all). It returns up to 20 ledgers per page, in
the order `listLedgers` returns them. A page of 20 carries an opaque
`nextCursor`; send it back unchanged as `params.cursor` for the next page. A
page without one is the last, so when the ledger count is a multiple of 20 the
last page is empty. A ledger-pinned credential lists its one ledger on one
page. A `cursor` the server did not issue is refused with `-32602` and
`BAD_USER_INPUT` (w31-routine/472). `tools/list`, `resources/templates/list`
and `prompts/list` each send their whole list in one page and never a
`nextCursor`, so they refuse any `params.cursor`, `""` included, the same way
(w31-routine/640). A template with a required argument a URI
cannot guess, such as `{archive}` or `{prNumber}`, is not enumerable and
appears only in the template list. Clients vary in how they expose these reads
to an agent.

A `{?name,…}` suffix marks the query-string names a template reads — not
that they are optional. Several are effectively required: `pull-request`
needs `prNumber`, `commit-details` needs `sha`, `social/profile` needs
`username`, `collaborators/permission` needs `collaborator`,
`assets/download-url` needs `ledgerRepoId` and `filename`, `temp-assets/download-url`
needs the object key, `suggest-categories` needs `transactions`,
`narration-transactions` needs `narration`.
Reading one bare refuses with `BAD_USER_INPUT` naming the missing name — for
example `prNumber is required` (w1/187); add it and read again (w23-routine/107). A
name that is present but malformed keeps the validator's own message, prefixed
with the name.

Ledger-scoped templates start with `beancount://{owner}/{name}/`. The following table
lists the accounting and bank suffixes; replace the braces with your ledger and resource values.

| Family                                   | URI suffixes                                                                                                                                                                            |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vocabulary (11)                          | `payees`, `narrations`, `currencies`, `tags`, `links`, `years`, `commodities{?time}`, `events{?account,filter,time}`, `errors{?limit,offset}`, `attributes`, `managed-prices`           |
| Analysis without required arguments (11) | `overview`, `documents`, `trial-balance`, `holdings`, `capital-gains`, `interval-totals`, `account-last-entries`, `entries-count`, `size`, `postings-per-account`, `account-directives` |
| Analysis with required arguments (6)     | `account-report/{accountName}`, `register/{account}`, `payee-transactions/{payee}`, `narration-transactions{?narration}`, `payee-accounts/{payee}`, `entry-context/{entryHash}`         |
| Ledger options (3)                       | `options`, `fava-options`, `bcio-options`                                                                                                                                               |
| Bank connections and accounts (4)        | `banks`, `banks/{itemId}`, `banks/{itemId}/accounts`, `bank-accounts`                                                                                                                   |
| Bank staging and suggestions (3)         | `bank-transactions/unsynced{?accountId,page,limit}`, `bank-transactions/suggested-categories{?accountId}`, `banks/{itemId}/suggested-mapping`                                           |
| File contents (1)                        | `files/{+path}`                                                                                                                                                                         |

The file template uses reserved expansion, `{+path}`, so nested paths work:
`beancount://alice/books/files/2026/september.bean`. It returns `text/plain`;
JSON resources return `application/json` as text inside the MCP `contents`
array; archive resources return binary blobs as described above. Read a URI through MCP, not with an ordinary HTTP GET to `beancount://`.

`beancount://{owner}/{name}/size` returns `{ bytes, sha }` (`null` when
unavailable). REST `GET /api-gateway/v1/ledgers/{owner}/{name}/size` and
GraphQL `getLedgerSize` also return the ledger owner's `maxRepoSizeKb` limit to
callers who can write; MCP leaves `maxRepoSizeKb` out because the connector
directories forbid an app to display subscription plans, and usage against a
plan limit reads as one ([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md#amendments), 2026-10-09).

Journal resources are `journal`, `plaintext-journal`, `account-journal`, and
`source-files` under `beancount://{owner}/{name}/`. REST uses the same suffixes.
Journal subtype filters (`directiveTypes`, `transactionSubtypes`,
`documentSubtypes`, `customSubtypes`) are JSON-encoded string arrays in URL
parameters, for example `directiveTypes=%5B%22Transaction%22%5D`. Empty arrays
are preserved. Values match case-insensitively, so `"transaction"` (the
spelling `addLedgerEntries` takes) selects the same entries as `"Transaction"`.
`directiveTypes` takes `Transaction`, `Balance`, `Commodity`, `Close`, `Custom`,
`Document`, `Event`, `Note`, `Open`, `Pad`, `Price`, and `Query`; `transactionSubtypes`
takes `cleared`, `pending`, and `other`; `documentSubtypes` takes `discovered`
and `linked`; `customSubtypes` takes `budget`. Any other value is refused with
`BAD_USER_INPUT` on every surface, rather than matching nothing.
A stored query (`2026-01-05 query "<name>" "<BQL>"`) is a `Query` entry carrying
`name` and `query_string`, as Fava's journal lists it, never a `Custom`.
An entry whose `document*` metadata names a `document` entry carries
`document_files`, each such key mapped to that document's repository-relative
`filename`, on the entry or on the posting the key is on. The match is Fava's
statement link: the first document in ledger order whose file is the value
resolved from the entry's own source file, or that has the value as its
basename and is filed under one of the entry's accounts (a posting's: its own
account). It holds with or without `fava.plugins.link_documents`, on the
journal and account journal resources, `listLedgerEntries` and
`getEntryContext`. A value that matches nothing, or is not a string (a bare
`2024-01-05`), has no key, and an entry with none has no field.
The `filter` argument is a Fava advanced-filter expression, identical on REST,
GraphQL, MCP tools, and MCP resources. `#tag` and `^link` match exactly; bare
or `"quoted"` words match narration/payee (transactions) or comment (notes);
`field:value` looks up `account` (posting accounts included), `tag`, `link`,
`payee`, `narration`, `date`, or entry metadata. Words and values are
case-insensitive regular expressions that match a substring, as in Fava: a
backslash makes `. * + ? ( ) [ ] { } | ^ $ \` literal, and `^…$` matches the
whole text. A card processor's payee as a bank import spells it, `SQ *COFFEE`,
is found by `payee:"SQ \*COFFEE"`; quoted as written, its `*` repeats the space
before it, and the payee is missed. Anchored, `payee:"^SQ \*COFFEE$"` takes that
payee alone, not `SQ *COFFEE ROASTERS`.
`field>100` compares amounts and bare `>100` posting units, both by absolute
value (`<0` matches nothing); `any(...)`/`all(...)` test postings, so a tag,
link or word, which tests the entry, goes outside them
(`#trip any(account:Food)`); `-` negates, `,` is OR, juxtaposition is AND,
parentheses group. Quote a value that starts with a digit or holds anything
but letters, digits, `_` and `-` (a colon, a space, `.`, `&`, `!`):
`account:"Assets:Bank:Checking"`, `"AT&T"`, `date:"2026"`. Single quotes work
too; a quoted value cannot contain its own quote mark, so `'say "hi"'` carries
a double quote. An unparseable filter is refused with `BAD_USER_INPUT` naming
the fix (quote the whole value, with a `key:` outside the quotes, drop a stray
`#`/`^` after a colon, or move a tag, link or word out of `any(...)`/`all(...)`,
which do not nest), never silently treated as match-all or match-none.
Every read that takes an `account` argument (the journal, the statements, the
trial balance, the register, holdings and capital gains among them) reads it as
an account name or as a case-insensitive regular expression searched in the
account names as Python's `re` reads it: `Expenses:Food`,
`Expenses:(Food|Rent)`, `.*Food.*`. An account name brings in the accounts
under it and none that only begins with the same letters: `Expenses:食物`
leaves `Expenses:食物费` out (w23-routine/583). A value Python's `re` cannot
compile, such as the shell glob `*Food*`, `Fo)(od` or `[`, is refused with
`BAD_USER_INPUT` giving Python's reason and those forms, as
`bea report --account` refuses it, rather than answered with zero totals and no
rows (w31-routine/281). Inside `filter`, such a value (`account:"*Food*"`) is
still compared as plain text, as Fava does.
What is then counted depends on the read (w31-routine/673):

- The statements, `overview`, `trial-balance` and `interval-totals` keep the
  entries that touch the account, as Fava's Account filter does, and total every
  posting of those entries, the other accounts' too. So
  `statements/balance-sheet?account=Assets:Broker` is not what the broker account
  is worth: the cash that came in from checking counts against it. For one
  account's own figures read `register/{account}`, `holdings?account=` (lots
  only), `account-report/{accountName}` or `interval-totals?accountName=`.
- `accountName` picks the account whose totals `interval-totals` returns, with
  the accounts under it. Without it, all accounts are added together. `account`
  beside an `accountName`, there or on `account-report`, only narrows the entries
  that account's postings are taken from.
- `entries-count` counts the entries that touch the account, and
  `postings-per-account` every posting of them.
- `holdings` and `documents` return the account's own rows, and `register` the
  account's own balance.
- `capital-gains` lists the sales of the account that held what was sold, not of
  the one that took the gain, the cash or a fee (below).
- `account-last-entries` lists every asset and liability account whatever the
  filters. `account`, `filter` and `time` change `balance` alone; `date` and
  `entry_hash` stay those of the account's last entry in the whole ledger, so
  under a filter the balance is not the balance on that date.
- An event names no account, so `events` with any `account` is an empty list.

An account that the ledger does not have answers 0, as one without postings does,
and is not refused: a budget, or the expenses root of a new ledger, is asked for
before any account is there. So that the 0 is not read as "nothing spent", the
statements, `overview` and `interval-totals` (with `shape=summary`) and
`account-report` carry `warnings`, with one line for `account` and one for
`accountName` when it finds no account: ``No account matches
Expenses:Food:Grocery, so these totals are 0. Closest: Expenses:Food:Groceries.``
It offers up to three accounts: the same name in another letter case first, then
the same last part under another parent, then a last part that is a slip away.
Without one that is close, that sentence is left out. An account counts as known
when the ledger opens it, posts to it, or has one under it, and the five roots
always do. A name that only a budget or a note gives is not known. `accountName`
is the full name in the ledger's letter case, while `account` also takes a part
of a name (`groceries`) or a pattern, and finds the account there. A summary with
nothing to warn of has no `warnings`; on `account-report` the list is then empty.
`bea report` says `No accounts match` in the same place (w31-routine/812).
With `shape=fava` the reports answer as the charts read them, without the line.
GraphQL serves that shape alone, and its `getLedgerIntervalTotals` is a bare list
with no place for one: there, `warnings` of `getLedgerAccountReport` tells an
unknown account from an idle one.

Capital gains take `time` and `fromDate`/`toDate` together and report the
sales both allow. Bounds that share no day with `time`'s period, such as
`time=2026-11` with `fromDate=2026-12-01`, are refused with `BAD_USER_INPUT`
naming the period (`from-date '2026-12-01' is after the time period
2026-11-01 through 2026-11-30.`), as a reversed `fromDate`/`toDate` is and as
`bea report capital-gains` refuses them, rather than answered with no rows and
zero totals (w31-routine/648). A bound on the period's last day still reports.
`account` selects the account that held what was sold (`Assets:Broker`). When it
finds nothing there, but sales in the period (or reductions without a price) do
post to an account it matches, `warnings` holds one line that names up to five
accounts to ask for, as `bea report capital-gains --json` has it: ``No sales from
Income:Gains: `account` selects the account that held what was sold. Sales that
post to Income:Gains are listed under Assets:Broker.`` Otherwise `warnings` is
empty (w31-routine/674).
A sale that a later entry undid stays a row, and the undoing entry is another
one with a negative quantity, proceeds, basis and gain, dated the day of the
undoing and held as long as the sale it takes back, so sum the rows or read
`totals` rather than count them; with no price it is in `unpriced_reductions`
with a negative quantity and the sale is still counted (w1/733).
Plaintext journal's text holds the ledger's transactions, balance assertions and
pads only, the same text the dashboard's Export journal downloads: no `close`,
`commodity`, `price`, `event`, `note`, `document` or `custom` directives, and
no `open` but one kind. Its header re-states the options that decide how the
entries balance and book (`booking_method`, `inferred_tolerance_default`,
`tolerance_multiplier`, `infer_tolerance_from_cost`, where the ledger sets them)
and keeps the `open` of each account that names a booking method, so a ledger
that checks clean exports text that checks clean (w31-routine/175); `auto_accounts`
opens every other account. Metadata keeps the ledger's quotes: a quoted
`invoice: "00123"` or `due: "2026-03-01"` stays a string, and a bare `3` or
`2025-03-01` stays a number or a date (w31-routine/257). It is not a copy of the
ledger, and its `total` is not `listLedgerEntries`'s: a ledger's prices, and
with them every market valuation, its commodity declarations, events, custom
directives, closes and real open dates are absent. Read `source-files` (or
`readLedgerFiles`), or the archive, for a full copy (w23-routine/239).
Plaintext journal returns `{ "content": "...", "total": N, "truncated": … }`
and takes `limit` (1–1,000 entries) and `offset`. Every page keeps the
ledger's option header, so each one parses on its own; but a page past the
first carries no balances from before it, so its balance assertions, pads and
lot reductions validate only across the whole export (w1/232). A `time` window
read in one page does carry them, as opening `S` summaries, and checks on its
own. A pad whose balance assertion the filters leave out (a window that ends
between them, an `account` filter on the pad's source account) is written as
the padding transaction it generated, flagged `P`, so the text keeps the padded
amount and has no unused pad (w31-routine/213). `total` counts the
entries the filters select and `truncated` says whether more remain. Without
`limit`, the MCP resource returns the first 200 entries — a whole ledger's text
can run to hundreds of kilobytes — while REST and GraphQL return every entry,
the export the dashboard downloads.

Account journal requires `account`, accepts `filter`, `time`, `limit`, `offset`,
`conversion`, the AccountFilter `filter_account` (or `filterAccount`),
and `with_children` (or `withChildren`), and defaults to 20 entries, offset 0,
and `conversion=at_cost`. Without `with_children`, the ledger's
`account-journal-include-children` Fava option decides whether sub-accounts'
entries are listed, as in Fava's account report: `true` when the ledger does
not set it. The response's `with_children` is the value applied, and an
explicit value overrides the option (w31-routine/426). Both spellings of the two
params work on every surface — the camel twins are accepted on the MCP
resource and REST query, the snake twins on the GraphQL input — and passing
both spellings with two different values is refused with `BAD_USER_INPUT`
rather than guessed. Source files returns filenames
from the ledger service, rather than a repository directory listing.

The register (`register/{account}`, REST `/register`, GraphQL
`getLedgerRegister`) lists the account journal's rows the way
`bea report register` does, not as Fava's account journal does, in two
places (w31-routine/483). Under `time`, the window opens with one
`Opening balance for '<account>' (Summarization)` row per account, and each
counts its own account's legs only, not the plug it pairs them with on the
opening-balances account: `register/Equity:Opening-Balances?time=2024-03` lists
that account's own opening, where `account-journal` lists one summary per
account in the ledger, running through amounts it never held. And each row
is valued on its own date, so when a quote moved the holdings after the last
row, one last row with `entry: "closing"`, dated the as-of date (the window's
last day, else the ledger's last dated entry other than an open, close,
commodity, custom or query), with no postings and an empty `change`, carries
their value then: 10 shares bought at 10.00 USD and quoted 15.00 USD later end
at 150.00 USD, the trial balance's figure, not 100.00. There is no closing row
under `units`, `at_cost` or `units_by_cost`, nor for an income or expenses
register, whose postings keep the value they had on their own dates.

Additional report resources are `overview`, `documents`, `accounts`,
`statements/income-statement`, and `statements/balance-sheet` under
`beancount://{owner}/{name}/`. Statements and overview accept `account`, `filter`,
`time`, `conversion`, and `interval`; defaults are `USD` and `monthly`, matching
GraphQL. `interval` takes `day`, `week`, `month`, `quarter`, or `year` (or
`daily` … `yearly`). On a ledger whose `fiscal-year-end` Fava option is not
`12-31` (`fiscalYearEnd` at `beancount://{owner}/{name}/fava-options` says
which), it also takes `fiscal_year`, and `fiscal_quarter` when that fiscal year
starts on the first of a month, as Fava 1.31 does; each period is labelled by
its last day. Elsewhere the two fiscal names are refused with
`BAD_USER_INPUT`, naming the option. A report holds at most 3,660 intervals:
ten years of days, 70 years of weeks, three centuries of months. A `time`
span, or without `time` the ledger's own span, that splits into more is
refused with `BAD_USER_INPUT` naming the count and the limit, never cut
short; pass a coarser `interval` or a shorter `time`. The same values and
limit apply to `interval-totals` and `account-report`, on REST and GraphQL
too. Events and documents accept
`account`, `filter`, and `time`. Event
reads retain date order; omitting filters returns every Event directive. For
example, `beancount://alice/main/events?time=2016` selects that year. Accounts accept
`status=open` or `status=closed`; other values return all accounts as in GraphQL.

`entries-count` and `postings-per-account` accept the same optional `account`,
`filter`, and `time` arguments. Time filters use the Fava-compatible clamped
report stream (including generated opening/transfer entries). An account filter
on `postings-per-account` selects matching entries and counts every posting on
those entries, including counterpart accounts; zero-count accounts are omitted
and rows are sorted by account name.

A `time` value names a period the way Fava does: a year (`2026`), month
(`2026-12`), day (`2026-12-04`), quarter, fiscal year, or a range of two of
them (`2026-11-01 - 2026-11-30`). The relative words (`day`, `week`, `month`,
`quarter`, `year`, `fiscal_year`, `fiscal_quarter`, alone or with `+N`/`-N` as
in `month-1`) resolve against the server's date, and the server runs in UTC.
Fava reads them against the date of the machine it runs on, which for Fava is
the user's own; here no read takes the caller's date or time zone. So in an
evening west of UTC `day` is the user's tomorrow (at 17:11 PST on 2026-12-04,
`time=day` reads 2026-12-05), on the last evening of a month `month` is the
next month, and in a morning east of UTC `day` is the user's yesterday. The
period comes back empty or wrong with a `200`. A caller that knows the user's
date names the period by explicit dates instead. REST, GraphQL, the
`listLedgerEntries` tool and every resource template that takes `time` say the
same in their descriptions, and the server instructions carry it in one line
(w31-routine/339).

`entries-count` leaves out managed price feed directives, the `price` entries a
`https://beancount.io/prices/<ALIAS>` include supplies: the plan limit reads this
report, and a feed must not look like it consumed the directive allowance
(ADR 015 §9). `listLedgerEntries`, the journal and BQL do include them, so on a
ledger with a feed the Price count here, and the sum over the twelve types, is
lower than their count of price directives and than the unfiltered
`listLedgerEntries` `total`; every other type agrees. The `entriesCount` that
`checkLedger` returns is this same report, and GraphQL's
`getLedgerEntriesCountPerType` says the same in its description (w23-routine/236).

By default (`shape=summary`) REST and MCP return each statement as totals
and the nonzero accounts behind them, in one stated `currency`. Whatever the
other currencies hold is not added in, but it is not hidden either: when the
stated currency leaves something out, the summary carries `otherCurrencies`, a
map from each other currency or commodity to the amount its headline number
excludes — net worth on the balance sheet and overview, `net` on the income
statement, each interval's `total` — so `conversion=units` on a ledger with
stocks lists them there. Each point of the overview's `series` carries its own
when its `netWorth` leaves something out, because it is valued at its own
date's prices: 20 VT bought for 2,000 USD in January and first quoted in April
are `otherCurrencies: {"VT": 20}` from January to March, so `netWorth` reading
8000 in March and 10200 in April is the quote arriving, not a gain of 2,200
(w31-routine/788). A point without `otherCurrencies` is complete.
`conversion=at_value` reads shares held at a cost at that cost until their
first quote, so the same March reads 10000. The balance sheet adds `valuation`:
`units` (positions unconverted), `cost` (booked cost), or `latest-price` (a
currency conversion or `at_value`, priced as of `asOf`: the latest price on or
before it). A
conversion to a currency the ledger has no prices for converts nothing, so it
reads `units` and reports in the currency the data does carry. An omitted
conversion is labelled by the currency it defaults to, the first operating
currency or else `USD`: a EUR account holding a fund, read with no
`conversion` on a USD ledger with no EUR price, reads `units` in EUR with the
fund in `otherCurrencies`, and `conversion=EUR` values it (w31-routine/413).
`conversion=units_by_cost` reads `units` too: its balances are raw units keyed
by cost currency — `VTI {EUR}` for units held at a EUR cost, `EUR {}` for units
held without one — so a client can tell cash from a cost-basis holding in the
same currency; read it with `shape=fava` to keep every key per account. `asOf` is both
the position cut-off and the price date, so a historical window shows its positions at
the prices recorded by its last day (w1/193). `netWorth` is always
`assets + liabilities`, on the same basis as `byAccount`. The income
statement's `period` gives `to`, the statement's last day, and `time`, the
selection as requested. `from` is `null` because chart buckets carry only
their end dates.

Entries dated after today, such as rent entered ahead or what
`plugin "fava.plugins.forecast"` writes, are in both reports, and `asOf` says
how far each one counts. The overview's `netWorth` is net worth now. Its `asOf`
is the server's date in UTC, and `series` goes on to the last entry: on
2027-01-02, with 1,800 USD of rent entered for 1 February and 1 March, it reads
`"asOf": "2027-01-02", "netWorth": 17098.51`, and its last point, `2027-03-31`,
13498.51. The point of the interval that holds today (`2027-01-31`) counts
through today as well. `asOf` is the last day of the series instead when that is
earlier (`time=2026`, or a ledger with no entry since last month), when the
series begins after today (`time=2027-02`), or when `time` names its last day
(`2026-12-01 - 2027-03-15`); a `time` that ends with a longer period, such as
`2027`, still stops at today. The balance sheet counts every entry through its
own `asOf`, later ones included: without `time` that is the end of the last
interval with an entry, here `2027-03-31` and 13498.51. Pass a day as `time`
(`2027-01-02`) for the balances of that day. Without `time`, both are `null`
on a ledger that has no transaction (w31-routine/813).

A summary's `warnings`, when it has any, come first: one line each on what to
know before quoting the figures, such as an account that the ledger does not
have (above). A summary without the key has nothing to warn of.

Summary amounts are JSON numbers, so a client can compare and add them without
parsing: `assets`, `liabilities`, `equity`, `netWorth`, `income`, `expenses`,
`net`, every `byAccount` balance, the overview's `series`, each interval's
`total`, and every `otherCurrencies` value. A JSON number is a double, which
holds about 15 significant digits whatever the magnitude, so a small amount
with many decimals runs out of digits long before 2^53. An amount of up to
15 significant digits is exact; a longer one reads as the
nearest double, and nothing marks it. `0.123456789012345678` of an 18-decimal
token reads `0.12345678901234568`, and `90071992547409.93 USD` reads
`90071992547409.94`. For the exact decimal, read the statement or overview
with `shape=fava`, read holdings, or query with `runBqlQueryStructured`: each
returns decimal strings (w31-routine/147). Holdings computes as `bea report holdings`
does, in Python's `Decimal` context: a figure that goes through a division, such
as a reverse quote (`price EUR 1.0845 USD` read in EUR) or an average cost,
carries 28 significant digits rounded half-even, the digits `bea` prints
(w31-routine/314).

Prices come from the ledger's `price` directives alone, on the statements, the
overview and holdings alike, as in stock beancount without the `implicit_prices`
plugin: an `@` annotation on a posting is not a price (w1/229). Under a
currency `conversion` or `at_value`, the statements, `interval-totals` (with or
without `accountName`) and the account report value an income or expenses
account at the price on each posting's own date, as BQL
`convert(position, '<currency>', date)` does, and an asset, liability or equity
balance at its interval's end or `asOf`, so a later quote never revalues
earlier spending (w1/m49, w31-routine/479). A holding with no
directive is valued at cost, and holdings answers `valuation: "partial"` naming
the missing leg. A position with no cost basis has no cost to fall back on: it
stays in its own units, and its `missing_price_summary` line says `shown in
units` instead of `valued at cost` (w1/266). When other currencies do price the
commodity, the line names them and the price that would value it: `(KES is
priced in EUR only; add a direct KES price in USD)`. Under a currency conversion a
holding is valued at its commodity's own quote in that currency when the
ledger has one, as `bea report holdings` and stock beancount convert it, and
only otherwise through the currency it was costed in: 10 VT bought at 90 EUR
in a USD ledger that quotes VT at 110 USD is worth 1,100 USD, with no VT
quote in EUR needed. Its cost basis still converts through that cost
currency, and stays in it, with that leg named missing, when the cost
currency has no quote in the conversion currency (w1/290). A position with no
cost basis has no such second step: 100,000 KES in a ledger that quotes KES in
EUR and EUR in USD stays 100,000 KES under `conversion=USD`, as on the balance
sheet, until the ledger quotes KES in USD (w1/731).

Holdings agree with `bea report holdings` on three more rules (w1/292). A
`price` directive of zero is a quote: a delisted share quoted at `0 USD` is
worth nothing, not its cost or an older quote. A group is left out only when
every lot in it is sold: +2 HOOL held long and -2 HOOL held short net to
0 HOOL but stay, with their -40 USD cost basis and a null `average_cost`. A
group merged from lots costed in different currencies shows the latest of
their quotes, and of two quotes from one day, the quote of the lot whose cost
currency sorts first. Under a conversion, a position bought with a price but no
cost that values into the same currencies as a costed group shares its row, and
the row's cost basis is then null (w31-routine/314). A lot bought at a zero cost, such
as an airdrop written `100 QAUNI {0 USD}`, is held at a cost basis of 0 USD and
valued at its quote like any other lot (w31-routine/354).

When an explicit currency `conversion` did not reach everything, the summary
also carries `missingPrices`: one `{from, to}` leg per currency that stayed
unconverted because the ledger had no `to` price on or before the day it was
valued on — the same shape holdings returns. `?conversion=EUR` on a ledger
that names EUR but has no price path to it answers in `USD` with
`missingPrices: [{"from": "USD", "to": "EUR"}]` rather than passing for a EUR
report; a currency the ledger never names is refused with `BAD_USER_INPUT`
"Unsupported conversion". A currency the accounts still hold counts even when
it nets to zero: on a USD ledger with no EUR price, a 40 EUR reclassification
between two expense accounts adds no EUR to any total or to `otherCurrencies`,
and `?conversion=USD` names `{"from": "EUR", "to": "USD"}` all the same.
`byAccount` reads each account in the stated currency only, so an account that
holds nothing but an unconverted currency is left out of it, as it is when that
currency does not net to zero (w31-routine/363). `missingPrices` is present
only when something stayed unconverted; it is absent for `units`, `at_cost`,
`at_value`, `units_by_cost`, an omitted conversion, and a fully converted
report.

On the income statement, `interval-totals` and the overview, a leg whose pair
the ledger does price, only later, also names the days that need a price, as
`bea`'s `missing_price_dates` does: `dates` lists each income or expenses
posting's own date (for a balance, its interval's end, or today in the interval
that holds it) and `firstPriceDate` the pair's first price (w31-routine/480),
through the cost's currency where that is how the units are valued. On a USD ledger
whose first `QA` price is dated 2026-11-20, a 100 QA expense on 2026-11-10
stays 100 QA under `?conversion=USD`, and its leg reads `{"from": "QA", "to":
"USD", "dates": ["2026-11-10"], "firstPriceDate": "2026-11-20"}`: a quote dated
on or before 2026-11-10 values it, one dated today does not. A leg there
without `dates` has no `to` price at any date. The overview's legs cover every
point of its `series`, so it can carry `missingPrices` while the headline
`netWorth` is complete; the points that leave a currency out are the ones whose
`otherCurrencies` name it (w31-routine/788). The balance sheet values every
balance at `asOf` and names no dates. The raw `shape=fava`
payloads and GraphQL return the chart data unchanged: their currency-keyed
balances already show which currencies were not converted, and each flow row
(`income_data` and `expenses_data`, the overview's interval data, every
`interval-totals` row) and balance row (net worth, assets, liabilities, equity,
an account's balance) lists the same days in `missing_price_dates`, GraphQL
`missingPriceDates`: one `{from, to, date, first_price_date}` per day, absent
when there are none.

Every summary picks its one `currency` from the currencies its balances name.
It reads its aggregates first: the net-worth series and the Assets total on the
balance sheet, the net-profit series and the Income total on the income
statement, each interval's total in interval totals, and the net-worth series
on the overview. A transfer or a reclassification can cancel every aggregate
while its accounts still move, so when no aggregate names a currency, the three
summaries with a `byAccount` read their accounts' own balances instead: Assets,
Liabilities and Equity on the balance sheet (w6/006), Income and Expenses on the
income statement (w31-routine/362), and each interval's accounts in interval totals
(w6/004). The overview reads its series alone. From that evidence a summary
takes an explicit currency `conversion` that the evidence carries or the ledger
declares as an operating currency; else the first operating currency the
evidence carries; else the currency the most balances name, ties broken by name
(w1/216). An operating currency is a fallback, not evidence: on a USD ledger, a
period whose only entry moves 40 EUR from `Expenses:Travel` to `Expenses:Meals`
nets to nothing in every total, yet reads `currency: "EUR"` with both accounts
in `byAccount` under `units`, `at_cost`, `at_value` or an omitted conversion,
rather than as an empty USD summary (w31-routine/362). Only when nothing, the accounts
included, names a currency, as in a period with no postings, does a summary
fall back: to the explicit currency requested, else the ledger's first
operating currency, else `USD`, and never to a strategy name such as `units`.
An explicit `?conversion=USD` keeps USD ahead of the accounts' EUR, so on a
ledger with no EUR price the same period reads in `USD` with an empty
`byAccount`, and `missingPrices` names `{"from": "EUR", "to": "USD"}` although
the EUR nets to zero; the overview's `missingPrices` reads its Assets and
Liabilities accounts the same way (w31-routine/363).

With `shape=fava`, statement and overview payloads retain the ledger service's
snake-case field names on REST/MCP. GraphQL exposes camel-case equivalents, including
`balance_children` → `balanceChildren`, `has_txns` → `hasTxns`, and
`account_balances` → `accountBalances`. The overview's `as_of`, the day its
net worth now counts through, has no GraphQL twin: GraphQL serves the series
without a headline. Currency and account dictionary keys,
and decimal strings inside them, are unchanged. Under `conversion=at_value`,
every tree node also carries Fava's `cost` and `cost_children` (GraphQL
`cost` and `costChildren`): the node's and its subtree's lots at their booked
cost, so a holding worth `1300` USD on `1000` USD of cost reads both, and the
gain is their difference. Under any other conversion they are left out on
REST/MCP and `null` on GraphQL (w31-routine/482).

The trial balance (`beancount://{owner}/{name}/trial-balance`, REST
`GET /api-gateway/v1/ledgers/{owner}/{name}/trial-balance`, GraphQL
`getLedgerTrialBalance`) returns the five account trees and the two lines
that make valued roots net. `valuation_adjustment` (GraphQL
`valuationAdjustment`) is what valuing moves: a holding's unrealized gain, a
currency's translation, at cost a priced exchange's conversion (w1/291).
`rounding_residual` (GraphQL `roundingResidual`) is the rounding Beancount's
tolerance accepted in transactions no price weighs: two `3.333 USD` legs
against `-6.67 USD` leave `0.004 USD` there, not in the valuation line
(w1/305). Every balance map the ledger service returns drops a currency that
nets to zero, so a line with nothing in it is `{}` under every conversion;
both are `null` under `units` and `units_by_cost`.
`bea --json report trial-balance` spells the same zero `{"USD": "0"}` under a
currency conversion, the operating-currency default included, as it spells
its other headline totals, and `{}` under `at_cost` and `at_value`. The two
spellings are deliberate and mean the same zero: read a missing currency as
zero instead of comparing keys (w31-routine/032).

With a time filter, the trial balance splits equity the way the unfiltered
report does, as `bea`'s does (w31-routine/647). The period opens with one
summary per account: the account's own balance, then a plug on
`Equity:Opening-Balances` at that balance's cost. Under every valued
conversion the equity tree leaves out those plugs and the closing conversion
booking. So foreign cash or shares bought with `@` before the period
translate in `valuation_adjustment`, not in `Opening-Balances`, and the
rounding line counts the earlier transactions too. The plugs stay only when
earlier earnings hold a commodity that no account held at the period's start
and the conversion cannot value. Only the plugs net it, and the rounding line
then starts at the period's first day. `units` and `units_by_cost` keep every
clamp entry.

Collaborator reads also require `ledger.admin` and current administrative
access, even though they do not modify data:

- `beancount://{owner}/{name}/collaborators{?page,limit}` lists members and their
  permissions, defaulting to page `1` and limit `10`, at most 50 per page.
- `beancount://{owner}/{name}/collaborators/permission{?collaborator}` reads one
  member's permission and user information. `collaborator` is required and
  must be the owner or a collaborator; any other name, whether or not the
  account exists, answers `NOT_FOUND` with the same message.

A member's user information is their `id`, `login`, `fullName` and `created`.
The `email`, `active`, `isAdmin` and `lastLogin` fields stay in the schemas but
are never filled: adding someone takes no consent from them, so their email and
account activity stay private to them. Optional user fields omitted in REST/MCP
appear as `null` when selected in GraphQL. The workflow preserves its existing
behavior: a failed per-member permission request omits that member from
listing, while a failed standalone permission request fails the call.

Ledger metadata is available at `beancount://{owner}/{name}/metadata`.
Its `size`, like the `size` that `listLedgers`, `createLedger`, `updateLedger`
and the `deleteLedger` preview return, is the Git repository's storage in KiB,
history included, as the Git server reports it. It is not the size the size
limit measures: that is `bytes` from `beancount://{owner}/{name}/size`, the
uncompressed bytes of the files in the main tree.

The ledger's effective core options are at `beancount://{owner}/{name}/options`
(REST `GET /api-gateway/v1/ledgers/{owner}/{name}/options`; GraphQL
`getLedgerOptions(ledgerId)` or the nested `Ledger.options`). All three return
the same ten camel-case fields: `title`, `nameAssets`, `nameEquity`,
`nameExpenses`, `nameIncome`, `nameLiabilities`, `accountCurrentConversions`,
`accountCurrentEarnings`, `renderCommas`, and `operatingCurrency`. Values are
what the ledger resolves, Beancount's defaults included, so no option lines
need parsing. `operatingCurrency` lists the currencies the ledger declares it
reports in, and may be empty. As in Beancount's loader, it takes them from
included files too: the entry file's first, then each included file's in load
order, without repeats. Every other option counts only where the entry file
sets it. An option line with text after its value sets nothing, in any file:
Beancount reports it as a syntax error, and so does the ledger check.
`operatingCurrency` is not the `currencies` vocabulary, which
lists every currency a posting uses. The read follows the same reports-read
access as the statements. It is a resource only: no tool returns it, and the
`getLedgerContext` vocabulary does not include it.

The ledger's Fava options are at `beancount://{owner}/{name}/fava-options`
(REST `GET /api-gateway/v1/ledgers/{owner}/{name}/fava-options`; GraphQL
`getLedgerFavaOptions(ledgerId)` or the nested `Ledger.favaOptions`), and its
beancount.io options at `beancount://{owner}/{name}/bcio-options` (REST
`…/bcio-options`; GraphQL `getLedgerBcioOptions(ledgerId)` or the nested
`Ledger.bcioOptions`). Each returns the same camel-case fields on every
surface, with the defaults a ledger that sets none gets, so no `custom` line
needs parsing (w31-routine/m1). The Fava options are `fiscalYearEnd` (`{month, day}`,
`12-31` by default, which decides the fiscal intervals above),
`conversionCurrencies`, `upcomingEvents` (days ahead an event counts as
upcoming, 7 by default) and Fava's display settings. The beancount.io options
are `defaultFile` (`main.bean` by default), the file each directive type is
routed to (`transactionFile`, `accountFile`, `priceFile`, `balanceFile`,
`noteFile`, `padFile`, `budgetFile`, `documentFile`; `null` sends that type
to `defaultFile`, and `{year}`, `{month}`, `{quarter}` and `{date}` fill from
the entry's date), and `receiptStorage` and `receiptBaseFolder`. Both reads
follow the same reports-read access as `options`, and both are resources only.

Account discovery resources need no ledger target:

- `beancount://catalog/ledgers{?page,limit}` lists accessible ledgers.
- `beancount://catalog/ledgers/owned{?page,limit}` lists owned ledgers.
- `beancount://catalog/ledgers/search{?q,topic,includeDesc,uid,priorityOwnerId,teamId,starredBy,private,isPrivate,template,archived,mode,exclusive,sort,order,page,limit}` searches with the GraphQL search contract.
  Two parameters concern visibility, and they differ: `private` is an
  inclusion toggle (default `true`, so private ledgers the caller can read
  appear beside public ones; `false` drops them), while `isPrivate` is an
  exclusive filter (`true` returns only private ledgers, `false` only public
  ones). `private=true` therefore changes nothing against the default, and a
  broad query can fill its page with public ledgers before any private one;
  use `isPrivate=true` to list only the caller's private ledgers. REST and
  GraphQL take the same two parameters with the same meaning.

A pinned credential receives only its ledger from accessible listing (page one;
subsequent pages are empty). Owned listing and search return at most its
ledger, also on page one only: owned when the caller owns it, search when the
query and filters match it, wherever it sorts among other ledgers. Neither the
rows nor the page signal says how many other ledgers exist (w31-routine/448).
Unpinned credentials use the caller's account catalog.

The legacy `ledgerMeta` and `journalEntries` operations are on GraphQL only, for
older mobile builds. They keep the historical default: an omitted ledger uses
the credential pin, then the caller's first ledger if unpinned. Explicit targets
still cannot expand a pin. Ordinary MCP ledger tools continue to require an
explicit target for an unpinned credential.

Boolean query values are `true` or `false`. REST exposes the same owned/search
operations at `/api-gateway/v1/ledgers/owned` and `/api-gateway/v1/ledgers/search`.

Analysis resources accept their supported optional `account`, `filter`, `time`,
`interval`, `conversion`, and `accountName` inputs as URL query parameters. The
resource template advertises each read's accepted names. For example:

```text
beancount://alice/books/interval-totals?time=2026&interval=month&conversion=USD
```

Encode path values and query values once, as RFC 3986 percent-encoding
(`encodeURIComponent`) writes them, not as form encoding. A resource URI is an
RFC 3986 URI and each template an RFC 6570 expression, so in a path or a query
a `+` is a plus: `time=month+1` and a filter regex such as
`filter=narration:"Rent.+"` read as written, and so does `%2B`. A space is
`%20` (a raw space also reads as one), never `+`. A `#` starts a fragment,
which no resource takes, so a tag in a query value is written `%23`, as in
`journal?filter=%23trip`; a raw `#` is refused with that hint. REST's query
string is form encoding, where a `+` reads as a space, so a client that writes
a plus as `%2B` and a space as `%20` sends the same values to both. Some
required arguments occupy a path position, such as
`account-report/Expenses%3AGroceries?time=2026`. Unknown or repeated query
parameters are refused before the report runs.

Bank connection/account resources require admin capability. Staged transactions
and suggestions use read capability, with current bank and ledger relationships
checked separately. The two bank suggestion resources also require AI-use
authority. A read resource can invoke suggestion services; do not assume every
resource is a static stored document.
See [`mcp-resources.ts`](../src/features/ai-agent/api/mcp-resources.ts) for the
catalog and service calls.

### Balance-sheet current earnings

Read `beancount://alice/main/statements/balance-sheet?time=2025&conversion=at_cost`
from either Codex or Claude Code. The equivalent REST read is
`GET /api-gateway/v1/ledgers/alice/main/statements/balance-sheet?time=2025&conversion=at_cost`.
Add `shape=fava` for the full trees and interval series; GraphQL exposes these
through `getLedgerBalanceSheet`.

Balance-sheet equity includes the selected period's income and expenses in
`Equity:Earnings:Current`, using the ledger's configured `name_equity` and
`account_current_earnings` names. Time-filtered reports carry earlier earnings
in `Equity:Earnings:Previous` and summarize each account's earlier activity
against `Equity:Opening-Balances`, named from the ledger's `name_equity`,
`account_previous_earnings` and `account_previous_balances`, as `bea` and Fava
do.
Equity chart points include earnings through each interval end. This is a
report-only view: it writes no closing transactions and leaves the journal,
income statement, and trial balance unchanged. Account and advanced filters
still select their existing scope; a filtered subset need not reconcile as a
complete ledger. Currency conversion and price-date rules remain as described
above.

### Transaction lookups

`narration-transactions{?narration}` returns the latest exact narration match,
or JSON `null` when no transaction matches. Supply `narration` explicitly:
an empty string is a valid narration, and a matching transaction keeps
`narration:""` in its result. Omitting the parameter is an argument error.
For example, read this URI through `resources/read`, replacing `alice/main`
with your selected ledger:

```text
beancount://alice/main/narration-transactions?narration=
```

For nonempty text, percent-encode the value once. Both the query form and the
existing path alias remain supported:

```text
beancount://alice/main/narration-transactions?narration=Buying%20groceries
beancount://alice/main/narration-transactions/Buying%20groceries
```

Both forms use the same read permissions and return one latest transaction,
including its date, payee, narration and postings. The REST query parameter and
GraphQL `narration` argument accept the same explicit empty string. An unmatched
payee or narration returns JSON `null` on REST/MCP and a nullable field without
errors on GraphQL; genuine service failures remain errors. Discover the
canonical template with `resources/templates/list` in Claude Code, Codex or any
other MCP client.

The result is a template for the next entry, so each posting carries what it
takes to write it back: `amount` and `commodity`, `price` with its
`priceCurrency`, and the per-unit `cost` as the journal shows it (`number`,
`currency`, `date`, `label`). A field the posting does not have is `null`. The
source posting `2 VTI {50.00 EUR} @ 55.00 EUR` reads:

```json
{
  "account": "Assets:Broker",
  "amount": "2",
  "commodity": "VTI",
  "price": "55.00",
  "priceCurrency": "EUR",
  "cost": {
    "number": "50.00",
    "currency": "EUR",
    "date": "2026-12-20",
    "label": null
  }
}
```

Write it back as `2 VTI {50.00 EUR, 2026-12-20} @ 55.00 EUR`, as Fava's own
template does.

## Prompts

Four prompts bring the `beancount-*` ledger playbooks to agents that cannot read
`skills/`. A prompt is text the user selects. It does no ledger work itself: each
call it tells the agent to make is authorized when that tool or resource runs,
with the credential's scopes and ledger restriction.

| Prompt               | Arguments (all optional)                                        | What it asks the agent to do                                                                                                                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spending-report`    | `period` (`2026-08`, `last quarter`), `question`, `ledger`      | Answer spending questions without writing, showing the BQL behind every figure                                                                                                                                                                                                                |
| `close-month`        | `month` (`YYYY-MM`), `ledger`                                   | Walk a month-end close and report unverified accounts and unpinned assertions instead of claiming a finished close. On business books, add receivable and payable aging, tax and payroll owed, and the owner's contributions and draws                                                        |
| `reconcile-account`  | `account`, `period`, `statement` (CSV or pasted text), `ledger` | Classify every difference against one statement, then append missing entries and a balance assertion after confirmation                                                                                                                                                                       |
| `categorize-imports` | `item_id`, `ledger`                                             | Categorize staged bank transactions into existing accounts, flag duplicates, and submit after confirmation. `item_id` is the connection's own `id` (pitm\_…), not its Plaid `itemId`. Listing linked banks needs `ledger.admin`; otherwise pass `item_id` or work with what is already staged |

An argument sent as an empty string — or whitespace-only for free-text arguments
— counts as omitted, so a client form that submits an unfilled field gets the
same playbook as one that leaves it out. `month` must be `YYYY-MM` and `ledger`
must be `owner/name`; any non-empty malformed value (including whitespace) is
refused rather than folded into the playbook. A credential restricted to one
ledger is told that ledger, and a `ledger` argument outside the restriction is
named as refused.

**Selecting a prompt does not approve its writes.** A playbook that writes shows
the proposed entries and waits for an explicit yes, and a read-only credential
stays read-only whatever the answer.

### Using prompts from a client

- **Claude Code** lists each prompt as a slash command, such as
  `/mcp__beancount__spending-report 2026-08`. Arguments are positional in the
  order shown above, so `reconcile-account` takes `account` before `period`.
  Paste a multi-line statement in your next message rather than on the command
  line.
- **Codex** 0.154.0 documents MCP tools but not prompts. Retrieve the playbook
  with `prompts/get` as shown in
  [Inspect the protocol with curl](#inspect-the-protocol-with-curl), and send its
  text as your first message.

Clients with MCP prompt support offer the same four prompts in their own picker.
The [MCP agent journeys](./mcp-agent-eval.md) run all four playbooks through both
clients.

## Inspect the protocol with curl

Set `BEANCOUNT_MCP_URL` to your full endpoint and `BEANCOUNT_MCP_TOKEN` to a
ledger-scoped credential in your local environment. The following requests only
discover capabilities and query balances. The balance query as written assumes a
credential pinned to one ledger; with an unpinned credential, add
`"ledger": "owner/name"` to its `arguments` (the call then refuses with
`Select a ledger using ledger: owner/name` instead of guessing):

```bash
mcp_post() {
  curl --silent --show-error --no-buffer --max-time 30 \
    --header "Authorization: Bearer $BEANCOUNT_MCP_TOKEN" \
    --header 'Content-Type: application/json' \
    --header 'Accept: application/json, text/event-stream' \
    --header "MCP-Protocol-Version: ${BEANCOUNT_MCP_VERSION:-2025-11-25}" \
    --data "$1" \
    "$BEANCOUNT_MCP_URL"
}

mcp_post '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"beancount-guide","version":"1.0.0"}}}'
```

Read `result.protocolVersion` from the initialization response and set
`BEANCOUNT_MCP_VERSION` to that negotiated value before continuing:

```bash
mcp_post '{"jsonrpc":"2.0","method":"notifications/initialized"}'
mcp_post '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
mcp_post '{"jsonrpc":"2.0","id":3,"method":"resources/templates/list"}'
mcp_post '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"runBqlQuery","arguments":{"query":"BALANCES"}}}'
```

A client without a prompt picker retrieves a [prompt](#prompts)'s text and
sends it as its first message. With `jq` installed:

```bash
mcp_post '{"jsonrpc":"2.0","id":6,"method":"prompts/get","params":{"name":"spending-report","arguments":{"period":"2026-08"}}}' \
  | sed -n 's/^data: //p' | jq -r '.result.messages[0].content.text'
```

For a credential pinned to `alice/books`, a resource read is:

```json
{
  "jsonrpc": "2.0",
  "id": 5,
  "method": "resources/read",
  "params": { "uri": "beancount://alice/books/trial-balance" }
}
```

The SDK may frame a response as SSE (`event: message`, then `data: {...}`), so
the entire response body is not necessarily a JSON document. An accepted
notification returns `202` without a body. A full client should use an MCP SDK
to handle framing, initialization, and version negotiation.

## Results and failures

The common [rate limiter](../src/server/api/rate-limit.ts) counts calls per
credential and operation. Default budgets are 300 read, 60 write, and 30 admin
calls per minute; minting an API key on GraphQL or REST carries a
five-per-minute override. These are
operation-class budgets, not one combined allowance for the entire MCP endpoint.

A `dry_run` (or `dryRun`) preview of a write draws on its own bucket, three
times as wide as the write it previews: 180 previews per minute per credential
and tool against 60 commits, so a preview never spends the commit's budget and
an agent can preview freely before it commits. The bucket is keyed like the
commit's and is the same on REST, GraphQL and MCP. Only a boolean `true` on
`dry_run` or `dryRun` earns it, read where the operation takes the flag: a
REST body, or the query string where the bank writes take `?dry_run=true`; a
GraphQL root argument, or `input` for the entry-source edits; an MCP tool
argument. A REST route with no preview, such as the AI agent, never earns it.
Only a write operation earns it: a read keeps its read budget and an admin
operation (such as deleting a ledger) keeps its admin budget, preview or not.
An operation with a deliberately small write budget keeps the ratio, three
times its own. A preview still runs the full authorization and bean-check
projection, so it is limited, just not against the commit.

The MCP endpoint itself also carries a read-class transport budget, and the
handshake — `initialize`, its acknowledgement, `tools/list`,
`resources/templates/list`, `prompts/list`, and `ping` — is charged to a
separate, far larger bucket instead of the session's own. A long session is
therefore bounded by the work it does, not by how many JSON-RPC messages it
took to do it, while a client that only ever posts `{"method":"ping"}` is still
bounded by something. `prompts/get` and `resources/list` are deliberately
charged as work: one is the caller choosing to do something, the other
enumerates ledgers and source files.

Each message in a JSON-RPC batch is charged as if it were sent alone: a
handshake message spends one unit of the handshake bucket, and any other
message one unit of the transport budget. A `tools/call`, `resources/read` or
`resources/list` in a batch also charges its own operation, as it does when
posted alone. A batch therefore costs exactly what its messages cost as
separate POSTs, never less. When a budget cannot cover every message, the
whole POST is refused with `429` and `Retry-After`, and none of it runs. A batch
holds at most 100 messages: a longer one is refused with HTTP 400 and JSON-RPC
`-32600` before any message is read, and costs one transport unit. Batching
belongs to protocol `2025-03-26`; from `2025-06-18` on, the specification sends
one message per POST, as the MCP SDK clients do, and their budgets are
unchanged by this rule (w31-routine/477).

### The result envelope

The text block leads with what a person would read, and `structuredContent` is
what a program parses. Both carry the whole result, because some clients hand
the model only the text block (claude.ai's connector does). Every tool's text
block except `runBqlQuery`'s is a lead line followed by `structuredContent`
serialized as compact JSON on the last line. The lead line is, for example, a
count (`42 items`, `12 files`, `1000 rows (truncated)`), a write's `summary`,
or `<tool>: ok`. A failure leads with `CODE: message`, `Hint: …` and, when
present, `Retry after: Ns`; its last line carries the same envelope, including
`newLedgerErrors`, `limitOwner`, and any payload the refusal attached. A
paginated read's last line includes its `page` signal. Older servers ended a
long success at the lead line and left the data in `structuredContent` only.

`runBqlQuery` leads its text block with the canonical row count
from the same query execution, followed by the rendered table. Multiline cells
and directive postings do not add result rows. `structuredContent.result`
remains the exact rendered string, including embedded and trailing newlines, up
to a ceiling: past 1,002 lines (header, separator, and 1,000 rows) or 100 KB,
the text is cut at a line boundary and ends with a `[truncated: showing the
first N of M lines (B of T bytes) …]` line. The lead line then reads
`3209 rows (output truncated; …)`. The count is still the whole result's. Add
`LIMIT` or a narrower `WHERE` to see the rest. `runBqlQueryStructured` stops at
the same 1,000 rows or 100 KB, so wide rows such as `PRINT`'s or `JOURNAL`'s stop
sooner: it keeps rows while its serialized result stays within 100 KB, and always
the first. `truncated: true` says either ceiling cut, `rowCount` counts the rows
kept, and there is no total. A structured text result is cut as `runBqlQuery`'s
text is (w31-routine/626).
REST and GraphQL `queryShell` and `queryShellText` return the full result.

BQL `today()` is the server's date in UTC too, so in an evening west of UTC it
is the user's tomorrow. To ask about the user's day, write the date as a
literal (`WHERE date = 2026-12-04`), without quotes: a quoted date matches no
row and gives no error. Both BQL tools, the REST query route and GraphQL
`queryShell` / `queryShellText` say so in their descriptions (w31-routine/339,
w31-routine/671).

A zero-row result renders as the empty string on every surface — no
headers, no marker — which is what stock beanquery prints (nothing), so
the shared renderer keeps it as the established empty marker rather
than inventing headers (w23-routine/168). The count travels beside the text
instead: MCP's text block leads with `0 rows`, GraphQL `queryShellText`
exposes the same count as `rowCount`, and REST clients read it from the
JSON table's rows (REST `text/plain` is the raw rendering). Errors throw
rather than rendering empty, so `""` with `rowCount: 0` unambiguously
means zero rows.

The query travels in a POST body end to end, so it meets no URL-length
ceiling: bulk `OR` chains and long literals run as written on every surface,
up to 262144 bytes (256 KiB of UTF-8) of query text. A longer query is refused
with `BAD_USER_INPUT` (`BQL query is N bytes, over the limit of 262144.`, hint
`Split the query into smaller ones.`) before authorization, identically on
REST, GraphQL and MCP. Within that size, what is bounded is how deep the
engine would recurse: a run of one operator at one parenthesis level is at
most 500 long (an `OR` list of up to 501 comparisons), and a query holds at
most 2,000 operators. Past those the query is refused with `BAD_USER_INPUT`;
write a longer list as `x IN (…)`, whose members are not operators, so the list
is exempt from both operator limits (w1/213). It is not exempt from the byte
cap: every member is query text and counts toward the 262144 bytes.

When an older ledger service omits count metadata, or reports an unknown count,
the text begins `BQL result — row count unavailable` and preserves the readable
result. `runBqlQueryStructured` returns a table with column metadata instead: its `rowCount` counts
the rows returned, capped at 1,000, and `truncated` says whether rows were
dropped. Text results retain their full count.

BQL `dtype` labels currently come from the ledger service's inference, not a
native expression schema. Numeric-looking or date-looking text and renamed
projections can be labelled incorrectly; empty or entirely null columns fall
back to column names. Scalar text and decimal strings preserve their values,
including leading zeros and precision. Do not convert an identifier to a number
solely because its inferred `dtype` says `Decimal`. A NULL cell, such as a
missing payee or price, `SELECT NULL` or a `sum` over an empty filter, is
returned as `null` by REST JSON and `runBqlQueryStructured`, and stays distinct
from an empty string `""`; GraphQL `queryShell` keeps `""` for a NULL cell so its
generated clients are unchanged. To tell them apart on GraphQL, test in the
query: `WHERE payee IS NULL` counts the missing ones. REST JSON, GraphQL
`queryShell` and `runBqlQueryStructured` share the same producer metadata and
this [known type limitation](../../ledger/README.md#bql-column-types).

An inventory cell, such as `sum(position)` or the running `balance` (also
`JOURNAL`'s and `BALANCES`'), holds the lots still held. Both the text table
and the structured result sum them per currency: two VTI lots of 5 and 3 read
`8 VTI` as text and `{"VTI": "8"}` structured. A lot that a sale emptied is
left out, as stock leaves it out: after the 5 VTI lot is sold, the cell reads
`3 VTI`, not `0 VTI, 3 VTI`. An inventory with nothing left is blank (`{}`
structured). Neither form shows a lot's cost, where stock lists each lot with
its cost (`3 VTI {110.00 USD}`). For costs, select `position` per posting (each
lot with its cost and date, `3 VTI {110.00 USD, 2026-01-03}`), or
`cost(sum(position))` for the total cost (`330.00 USD`). It lists one
amount per cost currency (`cost(balance)` of `400.00 EUR, 670.00 USD` reads
both).

`value(…)` of an inventory, with or without a date, answers as stock does,
valuing each lot at its market price in its cost currency and keeping every
other currency as it is: `value(sum(position))` of `670.00 USD, 400.00 EUR`
beside `2 QAVTI {150.00 USD}` priced at `200.00 USD` reads
`(1070.00 USD, 400.00 EUR)`. See the
[ledger notes](../../ledger/README.md#bql-cost-and-value-of-an-inventory).

A selected `description` cell joins the payee and narration with `|` and
leaves out an empty one, as stock does: `* "Shop" ""` reads `Shop`,
`* "" "Rent"` reads `Rent`, and `* "" ""` reads `""`. A filter, grouping or
expression on `description` still sees the engine's text, which keeps the
separator (`Shop | `), so `WHERE description = 'Shop'` misses that
transaction. Filter on `payee` and `narration`, which match exactly
(`WHERE payee = 'Shop'`). See the
[ledger notes](../../ledger/README.md#bql-description-with-an-empty-payee-or-narration).

The service answers as its engine does and does not rewrite a query to match
stock beanquery. Some answers differ without an error, so check for these when a
figure looks wrong. The ledger README has
[the whole list](../../ledger/README.md#bql-answers-that-differ-from-stock):

- `splitcomp(account, ':', -1)` reads the first component, not the last. Write
  `leaf(account)`.
- `parse_date('12/31/25')` reads the year 25. Name the format:
  `parse_date('12/31/25', '%m/%d/%y')`.
- `getprice('eur', 'usd')` is NULL: write currencies in upper case.
- `getprice()` and `convert()` given a NULL date, such as `cost_date` on a
  posting held without a cost, read the latest price. Add
  `WHERE cost_date IS NOT NULL`.
- `only('USD', …)` of an inventory that holds no USD, and `sum()` of a group
  whose values are all NULL (`sum(cost_number)` without a cost, `sum(price)`
  without a price), read NULL, where stock reads `0` (an empty inventory for
  `sum(price)`). So `HAVING sum(cost_number) = 0` lists no such group. Wrap them
  in `coalesce(…, 0)`, in `HAVING` too: `coalesce(sum(cost_number), 0)`,
  `coalesce(number(only(…)), 0)`.
- `round(x, 2)` does not pad to two places: `round(12.5, 2)` reads `12.5`, not
  `12.50`, and `0.00 * 2` reads `0`. The value is the same, but
  `str(round(number, 2)) = '12.50'` misses a posting written `12.5`. Add a zero
  with the places you want: `round(sum(number), 2) + 0.00`.
- `cost_label IS NULL` matches every posting held without a cost as well as the
  lots without a label. `WHERE cost_number IS NULL` finds the postings held
  without a cost.
- A metadata value is compared by its own type: `check: 1234` matches
  `entry_meta('check') = 1234`, not `= '1234'`, and `due: 2026-09-15` takes
  `< 2026-10-01`, not a quoted date.
- A date or number column matches no quoted value: `date = '2026-06-03'`,
  `date IN ('2026-06-03', '2026-06-08')`, `year = '2026'` and `number = '10.00'`
  read no row, and `!=` and `NOT IN` keep every row. Write them without quotes:
  `date = 2026-06-03`, `year = 2026`. Likewise write `'trip' IN tags`, not
  `tags = 'trip'`, and `number(units(position)) = 60.00`, not `position = 60.00`.
  `date >= '2026-06-01'` and `position > 50` are refused, and the refusal says
  what to write.
- A grouped query answers a column that is neither grouped nor aggregated with
  the group's first row, and `GROUP BY balance` (or `units(balance)`) puts every
  row in one group. Stock refuses both. Aggregate the column (`max(date)`), and
  list inventories with `SELECT DISTINCT units(balance)`.
- A transaction in two or more currencies lists its postings as written, a blank
  leg's further currencies last, where stock lists one currency group at a time.
  `LIMIT` and the running `balance` inside it can differ.

These are refused with `BAD_USER_INPUT`, where stock answers: string `+`,
`repr(x)` (write `str(x)`), `open_meta(account)` with no key (write
`open_meta(account, 'key')`), and `date_part()` or `date_trunc()` of a field
other than year, quarter, month, week, day and, for `date_part()`, the weekday
and the day of the year.

`sum()` of an inventory is refused too, where stock adds it up: `sum(balance)`,
or `sum(total)` over a subquery's `sum(weight) AS total`, as in the
[cookbook](../../../docs/skills/bql-cookbook.md)'s recurring-charge recipe,
which is written for `bea`. Sum one row per currency instead. This counts each
merchant's charges, and answers the same in `bea`:

```sql
SELECT merchant, currency, count(id) AS n, sum(total) AS total
FROM (SELECT coalesce(payee, narration) AS merchant, id,
             currency(weight) AS currency, sum(number(weight)) AS total
      WHERE account ~ '^Expenses:' GROUP BY merchant, id, currency)
GROUP BY merchant, currency ORDER BY n DESC
```

`only('USD', sum(weight)) AS total` in the subquery answers for one currency and
leaves the others out.

The `cost` column, which stock lacks, reads a sale's cost without its minus sign
(`-2 VTI {100.00 USD}` reads `200.00 USD`), so `sum(cost)` adds sales to the cost
basis. Use `cost(position)`, which keeps the sign (`-200.00 USD`), or
`number * cost_number` for the signed cost number. `cost(position)` reads a
posting held without cost as its units, so add `WHERE cost_number IS NOT NULL`
to keep only the lots. See the
[ledger notes](../../ledger/README.md#bql-cost-column-has-no-sign).

`substr()` positions, `round()` places and a `root()` count take an integer, and
integer arithmetic is a decimal here, so
`substr(narration, 0, length(narration) - 3)` is refused with `BAD_USER_INPUT`
naming `int(…)`: `substr(narration, 0, int(length(narration) - 3))` answers.
`root(account, -1)` is refused too: `parent(account)` drops the last component.
See the
[ledger notes](../../ledger/README.md#bql-integer-arguments-to-substr-round-and-root).

`getprice()`, `convert()` and `value()` take a purchase or sale newer than the
last `price` directive as a price, where stock reads the `price` directives
alone. To read the last quote, name its date
(`getprice('HOOL', 'USD', 2026-08-01)`). The reports and holdings value from the
`price` directives. See the
[ledger notes](../../ledger/README.md#bql-market-values-and-a-newer-trade).

A minus of a NULL is refused, where stock reads NULL: `-cost_number` over a
posting held without a cost, `-number(price)` over one without a price, in any
clause. One such row refuses the whole query with `BAD_USER_INPUT`
(`negation requires numeric value`), and so does a minus of an amount, a
position or an inventory. The refusal names `neg(…)`, which answers all of
these and reads NULL as NULL: `neg(cost_number)`. See the
[ledger notes](../../ledger/README.md#bql-minus-of-a-null).

`accounts` on `#entries` (or `FROM entries`) reads as it does in stock: an
`open`, `close`, `balance`, `note` or `document` lists its account, not only a
transaction. So `SELECT date, type FROM #entries WHERE 'Assets:Cash' IN
accounts` finds the account's open, balance assertions, notes, documents and
close with its transactions.

`other_accounts` and `accounts` read as they do in stock when a transaction
names one account on two or more postings (a buy and its cash in one brokerage
account, a sale booked against two lots, a charge and its fee on one card).
`other_accounts` lists every other account once, and the posting's own account
too when another posting names it, so `WHERE 'Assets:Broker' IN
other_accounts` finds both legs of a buy written in `Assets:Broker`.
`accounts` lists each account once.

`entry.accounts` on a posting reads its transaction's accounts, as in stock:
`'Assets:Cash' IN entry.accounts` counts the postings of every transaction
that touches the account. Any other `entry.<name>` outside stock's eight
(`meta`, `date`, `flag`, `payee`, `narration`, `tags`, `links`, `accounts`),
such as `entry.type` or `entry.filename`, is refused with `BAD_USER_INPUT`.
See the
[ledger notes](../../ledger/README.md#bql-accounts-other_accounts-entryaccounts-and-findfirst).

`GROUP BY` on a set column (`tags`, `links`, `other_accounts` or `accounts`),
which stock refuses, makes one group for each set, whatever order its members
were written in.

`ORDER BY` on an amount (`units(position)`, `weight`, `cost(position)`,
`price`, or an alias or ordinal of one) orders by currency, then number, as
stock does, so with a `300.00 EUR` hotel and a `45.00 USD` coffee
`ORDER BY amount DESC LIMIT 1` reads the coffee. `ORDER BY position` orders by
stock's sort key: `USD`, `EUR`, `JPY`, `CAD`, `GBP`, `AUD`, `NZD`, `CHF` first,
then cost and units, but it ranks other currencies by name, not by the length of
their name. An inventory (`sum(position)`, `balance`) orders by its positions, a
settled account first, as in stock. A call sorts by a selected column that has
the function's name, so write `ORDER BY (currency(weight))` in parentheses beside
`currency`. `SELECT DISTINCT payee ORDER BY date` repeats a payee for each date;
group by `payee` and order by `max(date)` instead. See the
[ledger notes](../../ledger/README.md#bql-order-by-on-amounts-positions-and-inventories).

`findfirst(pattern, values)` matches as stock's `re.match` does: at the start
of each value, and in case. So `findfirst('Bank', other_accounts)` is NULL, and
on a payroll deposit `findfirst('Income', other_accounts)` reads
`Income:Salary`, not `Expenses:Taxes:Income`. Write `(?i)` for a match in any
case and `.*` for one anywhere. See the
[ledger notes](../../ledger/README.md#bql-accounts-other_accounts-entryaccounts-and-findfirst).

`x BETWEEN low AND high` drops the rows where `x` is NULL, as stock does, so
`WHERE cost_number BETWEEN 100 AND 200`, `WHERE cost_date BETWEEN 2025-01-01
AND 2025-12-31` and `WHERE number(price) BETWEEN 1 AND 2` answer on a ledger
that holds postings without a cost or a price. The engine itself refuses such a
query (`cannot compare values`), and the query path runs a column or a call
between two literals as `(x >= low AND x <= high)`. An operand or bound inside
a larger expression (`2 * x BETWEEN …`) is left as written; spell out the pair.
See the [ledger notes](../../ledger/README.md#bql-between).

`BALANCES` lists the accounts as stock, Fava and `bea query` do: by account
type (Assets, Liabilities, Equity, Income, Expenses), then by name, with or
without `AT`, `FROM` and `WHERE`. Renamed roots (`option "name_income"
"Revenue"`) take the type their option gives them. The column is named
`balance`, where stock prints `SUM((position))`. See the [ledger
notes](../../ledger/README.md#bql-balances-order).

On a ledger with a `pad`, `FROM entries` lists the `pad` and the padding
transaction it adds (`flag = 'P'`), as stock does. On one that also declares a
Fava plugin, or holds a transaction that could not be booked, it lists the
padding transaction alone, and `filename` and `lineno` are refused. Metadata
and payees read as on a ledger without a pad: a quoted `ref: "00123"` stays the
string `"00123"`, and `* "" "Rent"` keeps the payee `""`. See the [ledger
notes](../../ledger/README.md#bql-on-a-ledger-with-a-pad).

```json
{ "ok": true, "result": "tool-specific payload" }
```

A failure sets the MCP result's **`isError: true`** and carries one envelope on
every tool:

```json
{
  "ok": false,
  "error": {
    "code": "UNBALANCED",
    "message": "Transaction does not balance: residual 5 USD",
    "hint": "Postings do not sum to zero. Add the missing posting, elide one amount, or pass `allowInvalid: true` to record it deliberately."
  }
}
```

Branch on `error.code`; `error.hint` names the next call to make. `retryAfter`
is present only for `RATE_LIMITED`. A limit a plan sets also carries
`error.limitOwner`, on `RESOURCE_LIMIT_REACHED` and on the AI allowance's
`RATE_LIMITED`: `REQUESTER` when it is the credential's own plan, `LEDGER_OWNER`
when it is the ledger owner's, so only they can lift it. A limit no plan sets has
none. REST returns the same value in `error.metadata` and GraphQL in its
extensions (ADR 001 D13). A `VALIDATION_FAILED` from a write that
would break the ledger also carries `error.newLedgerErrors`: each new error as
`message (file:line)`, joined by `; `. That is the same string REST returns in
`error.metadata` and GraphQL in its extensions (w23-routine/077). A `CONFLICT` that
says which conflict it is carries `error.reasonCode`: `REQUEST_IN_PROGRESS`,
`LEDGER_NAME_ALREADY_EXISTS`, or `LEDGER_NAME_RESERVED`. The one for a repeat
of a `requestId` whose first attempt is still running also carries
`error.requestInProgress: true`: send the same call again, with the same id,
and once that attempt finishes it returns its result. Any other `CONFLICT`,
such as an entry that changed since you read it, has neither field, so the
replay is not coming. REST returns both in `error.metadata` and GraphQL in its
extensions, with the same values (w31-routine/391). A `SERVICE_UNAVAILABLE`
with `reasonCode: "WRITE_UNCONFIRMED"` is a write that may have been made
([when the answer to a write is lost](#when-the-answer-to-a-write-is-lost)).
The published error schema lists only the fields every refusal has, and admits
these others. Arguments that do not match a tool's
published input schema are refused the same way, before any work runs:
`BAD_USER_INPUT` with a message of the form `path: reason`, where `path` names
the field (`files.0.start_line` for a nested one). An unknown tool name answers
`NOT_FOUND`. Check `isError` first — HTTP 200 does not
mean the tool succeeded.

Each tool advertises an object `outputSchema`: `ok` is required, with optional
`result` and `error`. Its fields are intentionally undocumented there — the
envelope is identical on every tool, so describing it once here costs one copy
instead of one per tool in each `tools/list`. The runtime success/failure
convention is stronger than that published schema because the SDK requires an
object schema here. See
[`types.ts`](../src/features/ai-agent/tools/types.ts) and MCP's
[structured tool results](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#structured-content).

### Argument limits

Every argument is checked before the tool runs, on MCP and equally on REST and
GraphQL, and a value that breaks one rule is refused as `BAD_USER_INPUT` naming
the parameter. Nothing is stripped or truncated. A value inside an array names
its member by index, as a schema refusal does: a NUL in the third entry of an
`addLedgerEntries` batch is refused as `entries.2.entry.content must not
contain a NUL (U+0000) character`.

- A bank id (`itemId`, `accountId`, `transactionIds`) may not be empty or
  blank when passed — including an explicit empty or blank optional `accountId`
  filter, which is refused with `BAD_USER_INPUT`; omit `accountId` to select
  every account (w1/189, w31-routine/058).
- A string may not contain a NUL (U+0000) or an unpaired surrogate (text that
  is not valid Unicode). Ledger file text (`content`, `text`, `newContent`, and
  `files[]` `content`/`old_string`/`new_string`) may contain a NUL, because a
  ledger file stores it, but never an unpaired surrogate.
- A string is at most 1048576 characters; ledger file text is at most 8388608
  characters (a ledger file itself is capped at 1 MiB).
- A BQL `query` (`runBqlQuery`, `runBqlQueryStructured`) is at most 262144
  bytes of UTF-8, tighter than the string limit; its operators are bounded too
  (see [the result envelope](#the-result-envelope)).
- An array has at most 10000 members.
- Objects and arrays nest at most 32 levels.
- A file path is relative to the ledger root, with folders separated by `/`.
  A leading, trailing or doubled `/`, a `.` or `..` part, a `\`, or a path
  inside `.git` is refused, and the message quotes the path and names the rule,
  so a call with several paths (`oldPath` and `newPath`, `files[]`) shows which
  one to fix. A path may start with `./`, which means the ledger root, and a
  `listLedgerFiles` `dir_path` may end in one `/`, which names that folder.

Send a larger input in several calls. These ceilings are far above normal use,
so a refusal means the argument is malformed.

### Pagination

A paginated read tells the caller whether more remains, without changing the
shape of its result (most are bare arrays, so a field could not be added).
The signal rides beside the result, in one shape on every surface:

| Surface      | Where                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------- |
| MCP tool     | `structuredContent.page`, next to `ok` and `result`                                             |
| MCP resource | the content's `_meta.page`, and a second content item `{"page": …}` (`application/json`)        |
| REST         | `X-Has-More`, `X-Total-Count` (only when the total is known) and `Link: <…>; rel="next"`        |
| GraphQL      | the response's `extensions.page`, keyed by each field's response key (its alias, if it has one) |

A resource's first content item stays byte-identical to the REST body; the
second carries only the signal, so a host that shows content text and not
`_meta` still learns whether more remains.

`listLedgerEntries` stops a page at 100 KB of serialized result as well as at
`limit`, because a host cuts or refuses a larger tool result before the agent
reads its `page`. It keeps entries in order while the result fits, and always
the first. `total` still counts every match, so `page.returned` is the entries
kept, `hasMore` is true and `nextOffset` names the first entry left out. The
text block leads with the count and the page, as in `2053 entries (showing
1–150, cut at 100 KB; next offset 150)`. REST `journal`, GraphQL
`getLedgerJournal` and the journal resource return the whole page
(w31-routine/628). A write's preview and error list, and a refusal naming new
errors, stop at the same 100 KB ([the preview rule](#the-preview-rule)).

The `page` object holds `returned` (entries in this page), `hasMore`, and, when
they apply, `limit`, `offset` or `page` (where this page began), `total` (the
whole filtered count, only where the read knows it), and `nextOffset` or
`nextPage` (only when `hasMore`). Reads paged by `offset` and `limit` know their
`total` or whether they were cut off, so `hasMore` is exact. Reads paged by
`page` and `limit` cannot count what is left: `hasMore` is true when the page
came back full, so a final page of exactly `limit` entries reads `hasMore: true`
and the next page is empty.

| Read                                          | Paged by                             | `hasMore` is                                        |
| --------------------------------------------- | ------------------------------------ | --------------------------------------------------- |
| `listLedgerEntries`, journal, account journal | `offset`/`limit`                     | exact (`total`)                                     |
| plaintext journal                             | `offset`/`limit`                     | exact (`truncated`)                                 |
| feed                                          | `offset`/`limit`                     | exact (`total`)                                     |
| `checkLedger`, ledger errors                  | `offset`/`limit`                     | exact (`total`)                                     |
| `listLedgerFiles`                             | `offset`                             | exact (`total`)                                     |
| `listLedgers`, owned and searched ledgers     | `page`/`limit`; unpaged MCP `offset` | "the page came back full"; exact (`total`) when cut |
| staged bank transactions                      | `page`/`limit`; unpaged MCP `offset` | "the page came back full"; exact (`total`) when cut |
| commits, collaborators, public keys           | `page`/`limit`                       | "the page came back full"                           |
| followers, following, starred ledgers         | `page`/`limit`                       | "the page came back full"                           |

A ledger's bean-check errors are read in file and line order, by `limit` (1 to
1,000) and `offset`. `checkLedger` and the `errors` resource return the first
100 without a `limit`: an import that posts to an account it never opened
makes one error per transaction, and 1,000 of them ran to 208 KB in one
result. REST `…/errors` and GraphQL `getLedgerErrors` keep returning every
error without a `limit`, the list the dashboard and mobile read. Every surface
counts all of them: `errorCount` on the tool, `total` in the page signal
everywhere (w31-routine/470).

`checkLedger` also stops a page at 100 KB of serialized result, because 1,000
of those errors ran to 233 KB and a host cut the result before the agent read
its `page`. It keeps errors in file and line order while the result fits, and
always the first. `errorCount` still counts every error, so `page.returned` is
the errors kept, `hasMore` is true and `nextOffset` names the first error left
out. The text block leads with the cut, as in `1002 bean-check errors (showing
1–427, cut at 100 KB; next offset 427): …`. REST `…/errors`, GraphQL
`getLedgerErrors` and the `errors` resource return the whole page
(w31-routine/635).

`listLedgerFiles` stops a listing at 100 KB of serialized result too, because
an entry runs to about 350 bytes and the receipt flow files every receipt in
one folder (`documents` by default): 400 of them were 143 KB. It keeps entries
in its order, directories first and then by name, while the result fits, and
always the first; pass `offset` to read on. `page.total` counts every entry of
the folder, `page.returned` is the entries kept, and `nextOffset` names the
first entry left out. The text block leads with the cut, as in `400 items
(showing 1–277, cut at 100 KB; next offset 277)`. A folder that fits returns
whole, as before. REST `GET …/files` and GraphQL `getLedgerDirContent` list the
whole folder (w31-routine/637).

`listLedgers` and `listStagedBankTransactions` stop an unpaged listing at
100 KB of serialized result too. A staged row runs to about 410 bytes and a
sync stages hundreds of transactions, so 1,000 of them are about 410 KB; a
catalog row runs to about 355 bytes. Each tool keeps rows in order while the
result fits, and always the first; pass `offset` to read on. `page.total`
counts every row, `page.returned` is the rows kept, and `nextOffset` names
the first row left out. The text block leads with the cut, as in `1000 items
(showing 1–277, cut at 100 KB; next offset 277)`. A listing that fits returns
whole, as before, and a `page`/`limit` call is unchanged. REST, GraphQL and
the `accessibleLedgers` and `bankUnsyncedTransactions` resources list every
row.

`getEntryContext` stops at 100 KB of serialized result too. Its
`balances_before` and `balances_after` list every position of each account
the entry posts to, one per lot, before and after it, so a buy in an account
of 1,400 lots made 119 KB with `sha256sum` and `slice` after the 100 KB mark.
Past 100 KB the tool keeps `entry`, `slice`, `sha256sum`, `managed_source`,
`generated_from` and `document_file` whole and shares the room left between
the balance lists, each keeping its leading positions; an entry whose own text
is over 100 KB keeps no positions at all. `balances_counts` counts every
position per account, as `{"before": 1399, "after": 1400}`, and the text block
leads with the cut, as in `getEntryContext: balances cut at 100 KB, slice and
sha256sum whole: Assets:Coin holds 1399 positions before, 1400 after; the
entry-context resource lists them all`. An entry that fits returns as before.
REST `…/entry-context`, GraphQL `getLedgerEntryContext` and the `entry-context`
resource return every position (w31-routine/639).

`getLedgerContext` lists each name once and stops at 100 KB of serialized
result too. Its `attributes` repeated every open account, currency, year and
payee the result already lists, so 1,512 open accounts made 124 KB; they now
hold only `tags`, `links` and `closedAccounts`, the accounts that are not
open, and the same 1,512 accounts make 62 KB. Past 100 KB the tool keeps the
leading open accounts, at least one, then the closed accounts, tags and links
that still fit. `accountCount` and `payeeCount` count all of them, and the
text block leads with the cut, as in `getLedgerContext: 3000 open accounts
(showing 1–2411, cut at 100 KB; beancount://alice/main/accounts?status=open
lists them all)`. A ledger that fits returns its lists whole. The `accounts`,
`tags`, `links` and `attributes` resources, REST `…/accounts` and
`…/attributes`, and GraphQL `getLedgerAttributes` return every name
(w31-routine/638).

`listLedgers` and `listStagedBankTransactions` called with neither `page` nor
`limit` return every row on REST, GraphQL and the resources and report
`hasMore: false`; the dashboard's Bank
Sync table reads the staging area that way. On MCP the two tools stop an
unpaged listing at 100 KB and count every row instead, resuming by `offset`
(as above). Importing or discarding staged
rows removes them from the list, so an agent that acts on one page reads
page 1 again rather than the next page. `listLedgers`, the owned ledgers, and `listStagedBankTransactions` called with
a `page` but no `limit` read pages of 30. Ledger search never
returns every match: without a `limit` it reads pages of 30, so a full first
page reads `hasMore: true` with `nextPage: 2`, and any `limit` up to 100 is
served in full. Public keys also read pages of 30 without a `limit`; they
exist on REST and GraphQL only. Followers, following and starred lists keep
their `total`, which counts only the entries returned in that page.

### Failure codes

The same codes reach resource reads and prompt fetches, as the JSON-RPC error's
`data`. The message reads like a tool refusal's text, `CODE: message` then
`Hint: …` (and `Retry after: Ns` when present), so a host that shows only the
message still reads what to do next; a client's SDK adds exactly one
`MCP error <n>:` prefix. That covers the two mistakes a client makes before any
handler runs: a resource URI matching no template, under `beancount://` or any
other scheme, answers `NOT_FOUND` (`-32002`) with a hint naming
`resources/templates/list`, and a malformed `month` or `ledger` argument to a
prompt answers `BAD_USER_INPUT` (`-32602`) naming the argument. A resource URI
that matches a template but is malformed — an unknown or repeated query
parameter, a `#` fragment, or invalid percent encoding — also answers
`BAD_USER_INPUT` (`-32602`), with a hint naming what the template accepts (for
a `#` after the `?`, that a tag is written `%23`), and so does a string that
does not parse as a URI at all, with a hint giving the `beancount://` shape.
A malformed `params._meta` on any request (not an object, or a
`progressToken` that is neither a string nor an integer) answers that
request's own `id` with `BAD_USER_INPUT` (`-32602`) naming the field, such as
`params._meta.progressToken`; the rest of a batch still runs. A notification
has no `id` to answer, so a body holding one with a malformed `_meta` gets
HTTP `400` with the same error and `id: null`, the field led by the
notification's batch index (`[1].params._meta`) (w31-routine/474). A `params`
that is not an object (a by-position array, `null`, a string, a number or a
boolean) is answered the same way, naming `params` (w31-routine/664).

A refusal quotes at most 120 characters of any value it echoes: a longer
value, words and all, ends in `…` (w31-routine/284), and so does one that holds the
quote the message wraps it in, such as a pasted CSV row (w31-routine/308). Control characters other than tab
and line feed come back escaped as `\uXXXX`. REST and GraphQL apply the same
rule (w1/225).

A `NOT_FOUND` on a bank connection, pull request, commit, branch, archive or user carries its own hint naming where that id comes from (for example `listBankConnections`), instead of the fallback that points at `listLedgers`, `listLedgerFiles` and `listLedgerEntries`. The sentence travels in `error.hint` on MCP and in the same metadata on REST and GraphQL. A hint that sends the caller to another operation names it on each surface that can raise the refusal, in that surface's own spelling, or names none: an unknown commit names each surface's commit list, and an unknown branch or pull request number says what to pass, since no surface lists branches or pull requests (w31-routine/408). An unknown bank connection or account names each surface's bank listings, the same whether the id is missing or belongs to someone else (w31-routine/409). The refusals below the operations follow the same rule: a directory read as a file or a file listed as a directory, the entry point's delete or rename, a malformed file `sha` or `sha256sum`, appended text that is not a directive or configures the ledger, a stale entry hash, a taken ledger name, and an unknown or wrongly typed upload each name that surface's own read or write, so the MCP spelling you see is the one to call (w31-routine/410).

| `error.code`             | JSON-RPC | What it means and what to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `BAD_USER_INPUT`         | `-32602` | An argument is wrong. `tools/list` publishes each tool's input schema.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `VALIDATION_FAILED`      | `-32602` | A field failed a business rule. The message names the field path. On `entries`, it names each bean-check error the write would add; fix the entries, or pass `allowInvalid: true` to record them anyway.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `UNBALANCED`             | `-32602` | Postings do not sum to zero. Add a posting, elide an amount, or pass `allowInvalid: true`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `NOT_FOUND`              | `-32002` | No such ledger, file, entry, or revision. `listLedgers` and `listLedgerFiles` say what exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `FORBIDDEN`              | `-32003` | The credential lacks authority, or a pinned credential named another ledger. The hint names what would be accepted — the credential types or scope the operation takes, or that it reaches only your own account; for a ledger permission, read the ledger's `metadata` (w1/206).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `UNAUTHENTICATED`        | `-32003` | The credential expired or was revoked. Re-run the OAuth flow, or use a live API key.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `PREMIUM_REQUIRED`       | `-32003` | The operation needs a paid plan on the credential's account.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `RESOURCE_LIMIT_REACHED` | `-32003` | A limit is reached. Remove something; `limitOwner`, when present, says whose plan set it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `OPERATION_NOT_ALLOWED`  | `-32003` | The ledger's current state forbids it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `CONFLICT`               | `-32000` | Something changed since you read it. Re-read with `getEntryContext` and resend the fresh `sha256sum`. A whole-file `updateLedgerFiles` or a `deleteLedgerFiles` takes a file `sha` instead: re-read with `readLedgerFiles` and resend its current `sha`. `addLedgerEntries`, `appendLedgerText`, `insertReceiptTransaction` and `importStagedBankTransactions` take no `sha` and retry a lost race themselves: from them it means every attempt lost, so send the same call again (with its `requestId`, where it takes one). `renameAccount` and `renameLedgerFile` take no `sha` either: from them it means another write changed a file the rename touches, nothing was renamed, and the same call sent again re-reads the files. `revertCommit` takes a commit, not a file `sha`: a `CONFLICT` naming a file a later commit changed means the undo would discard newer work, and one saying another write changed a file after the revert read it means nothing was reverted and the same call sent again re-reads the files. The entry-source edits, deletes and move also run again on a lost race: a `CONFLICT` from them whose hint says to send the same call again means every attempt lost and nothing was written. |
| `RATE_LIMITED`           | `-32000` | Over budget, or the ledger service is busy (the hint says which). Wait `retryAfter` seconds; for a budget, batch writes rather than looping.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `SERVICE_UNAVAILABLE`    | `-32000` | A dependency is down, or the ledger did not answer before its deadline (30 seconds for a read, 90 for a write). Retry with backoff; the request is not the problem. With `error.reasonCode: "WRITE_UNCONFIRMED"`, a write was sent and its answer was lost, so it may have been made: do what the `hint` says for that tool before you send it again ([when the answer to a write is lost](#when-the-answer-to-a-write-is-lost)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `CONFIGURATION_ERROR`    | `-32000` | The deployment is missing configuration it needs (object storage for uploads, an LLM key for AI features). Do not retry: the hint names the variables the operator must set. REST answers `503`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `INTERNAL_SERVER_ERROR`  | `-32000` | Server-side failure. Retry once; changing the request will not help. In production its message is always `Internal server error`, whatever the failure said (w1/189).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

| Symptom                                                                                             | Meaning and next step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTML or an SSR error after posting to `/mcp`                                                        | Use `/api-gateway/mcp` and check proxy routing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `401` with `resource_metadata`                                                                      | Missing/invalid credential, browser session, expired OAuth token, or wrong OAuth audience. Follow discovery or supply a valid key, requesting the scopes the challenge's `scope` names. A bearer that was sent and rejected adds `error="invalid_token"` to the challenge (RFC 6750); no credential, or a browser session, gets the challenge without `error` (w1/206).                                                                                                                                                                                 |
| The browser says "This app can't sign in to Beancount.io this way" (`invalid_client`)               | The server does not know the client id, or its metadata document is not on the reviewed list. A client that registered itself but was not approved within 7 days is no longer known: remove the server from the client and add it again. Otherwise connect with a [personal API key](#personal-api-key) if the client can send one. See [how a client identifies itself](#how-a-client-identifies-itself).                                                                                                                                              |
| Authorization returns `error=invalid_scope`                                                         | The request named no ledger scope. Request at least one of `ledger.read`, `ledger.write` and `ledger.admin`, such as the set the `401` challenge names; nobody was asked to sign in or approve (w31-routine/446).                                                                                                                                                                                                                                                                                                                                       |
| Tool error requesting a ledger                                                                      | Pass `ledger: "owner/name"` when using an unpinned credential. A refusal that names a slug rule means the value was malformed, not missing.                                                                                                                                                                                                                                                                                                                                                                                                             |
| `403`, JSON-RPC error with `id: null`                                                               | The request carried an `Origin` header outside the trusted set (the `DASHBOARD_URL` origin, any HTTPS `beancount.io` host when `DASHBOARD_URL` is itself on `beancount.io`, HTTP/HTTPS `localhost` or `127.0.0.1` on any port, or an `EXTRA_ALLOWED_ORIGINS` entry, in canonical origin form). Browser pages on other sites cannot call the endpoint; native and server-side clients send no `Origin` and are unaffected. An anonymous request still gets `401` first. A trusted page authenticates with a bearer token (see the note below the table). |
| `405`, `Allow: POST`, on any authenticated non-POST method (GET, DELETE, HEAD, OPTIONS, PUT, PATCH) | Expected behavior; use Streamable HTTP POST.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `400`/`406` before tool execution                                                                   | Check JSON-RPC, protocol version, content type, and both Accept values.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `isError: true`                                                                                     | Read `structuredContent.error.code` and follow `error.hint`; the table above lists every code.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Resources appear absent                                                                             | Call `resources/templates/list`; verify the client supports resource reads.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| OAuth metadata returns `503 oauth_not_configured`                                                   | Fix the deployment's signing configuration. A valid API key can still authenticate independently of OAuth.                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Trusted is not the same as credentialed. Every trusted origin may read
responses (`Access-Control-Allow-Origin`), but only these also get
`Access-Control-Allow-Credentials`, the browser's permission to send the sign-in
cookie with a REST or GraphQL call: the `DASHBOARD_URL` origin, each
`EXTRA_ALLOWED_ORIGINS` entry, every trusted `beancount.io` host except the Git
host (`git.beancount.io` or the configured `EXTERNAL_GITEA_HOST_NAME`), which
keeps first-party pages such as `https://beancount.io/prices` signed in, and
`localhost` / `127.0.0.1` only outside production. A server whose
`DASHBOARD_URL` is not on `beancount.io` does not trust `beancount.io` hosts;
list one in `EXTRA_ALLOWED_ORIGINS` to allow it. MCP never accepts the cookie,
so a browser-hosted MCP client on any trusted origin, a `localhost` inspector
included, works the same with its bearer token.
[ADR 0007 D12](../../../docs/adrs/ADR007-backend-v2-mcp-surface.md) has the
reasoning.

## Deployment and diagnostics

The backend needs its normal PostgreSQL, Redis, ledger, and repository services.
Apply database migrations, including the API-key tables, before testing keys.
In production, configure `DASHBOARD_URL` as the public OAuth front door and
provide `OAUTH_JWKS` as a complete private ES256/P-256 JWKS with a `kid` per key.
Missing or malformed signing configuration disables OAuth routes and discovery.
Development uses an ephemeral signing key, so restarting the backend invalidates
existing development OAuth access tokens.

Route `/api-gateway/*` and the discovery paths under `/.well-known/*` to the
backend, and consent pages to the dashboard. Preserve authorization headers and
SSE responses. See the [OAuth deployment contract](../README.md#oauth-deployment-contract)
and [well-known path inventory](../../../docs/adrs/ADR009-backend-v2-well-known-paths.md).

`/.well-known/mcp.json` is a Beancount discovery manifest with the endpoint and
descriptor-derived tool, resource and prompt catalogs. Each prompt lists its
arguments by name, description and requiredness, as `prompts/list` does. Its
`auth.scopes` field lists the `ledger.*` scope names above; OAuth
protected-resource metadata remains the authoritative source when requesting
permissions.

From `backend-cluster/backend-v2/`, run:

```bash
yarn mcp:conformance https://books.example.com
BEANCOUNT_MCP_TOKEN=… yarn mcp:conformance https://books.example.com
```

The authenticated checks read `QA_MCP_TOKEN` (or `BEANCOUNT_MCP_TOKEN`) and
`QA_MCP_READ_ONLY_TOKEN` from the repository root's `.env` first and the
environment second, so the credential need not appear on the command line;
`--token` and `--read-only-token` still override both (w1/188). The read-only
variable has that one spelling: when it is unset but a name such as
`QA_MCP_TOKEN_READONLY` or `QA_MCP_READONLY_TOKEN` is set, the command prints one
line naming the variable it reads (never a value), and the checks that need the
read-only credential skip (w23-routine/235).

The [conformance script](../scripts/mcp-conformance.ts) checks the unauthenticated
challenge, discovery, method handling (`GET`, `DELETE`, `OPTIONS` and `PUT` must all be
`405` with `Allow: POST`), initialization/tool schemas, error masking, and canonical
path. Check 18 needs no credential: it sends an anonymous cross-origin request
and requires the 401's `WWW-Authenticate` to be listed in
`Access-Control-Expose-Headers`, since a browser-hosted client can read only the
headers a response exposes and otherwise cannot find where to sign in. It also reads the authorization-server metadata the way a
host does and checks what hosts refuse to start a sign-in without: PKCE `S256`,
`authorization_response_iss_parameter_supported` (ChatGPT's stable redirect), a
registration endpoint (DCR hosts such as Cursor), `none` at the token endpoint
(public clients, and Claude's CIMD condition), a protected-resource
`resource` equal to the probed URL, and `client_id_metadata_document_supported`
(Claude, ChatGPT, and VS Code otherwise register a client per connection)
([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md)
D6, D8). Checks requiring absent credentials are **skipped**, not passed. It
registers no client, does not complete browser OAuth, and does not verify all
resource reads.

With `--token`, check 17 also validates real results against the `outputSchema`
that `tools/list` publishes, the way the MCP SDK client does: a `runBqlQuery`
read and one `appendLedgerText` `dry_run` preview that reports a new bean-check
error, so nothing is written. A result with a key its schema forbids fails the
check. A refused call carries no structured result to compare and is reported as
not compared, not as a pass.

With `--token`, check 19 previews `revertCommit` with `sha: "main"` and
`dry_run: true`, so it undoes nothing. It passes when the preview names the
files the newest commit touched. A refusal that answers the request (a
credential without `ledger.write`, a merge or root commit at `main`, no `main`
branch, a rate limit) is a skip. Any other error fails the check, because it
means no commit can be undone on that deployment (w23-routine/242).

A credential that is not pinned to one ledger needs `--ledger owner/name` so the
read, preview and refusal checks (5, 10, 17 and 19) can name the ledger they use.
Without it they skip.

An optional `--read-only-token` checks refusal of a file write. Supply only a
credential restricted to `ledger.read`: the probe attempts a real create-file
operation and does not set `dry_run`. Do not supply a write/admin credential to
that flag.

Conformance says whether a client can connect. To see whether real coding agents
complete ordinary ledger tasks through the surface — correct answers, the right
ledger changes, and the calls, time, and cost it took — run the
[MCP agent journeys](./mcp-agent-eval.md) with Claude Code and Codex.

### Publishing the registry listing

The listing is [`server.json`](../server.json) at this package's root: name,
title, a description of at most 100 characters, `version`, the repository, an
icon, and one `streamable-http` remote at `https://beancount.io/api-gateway/mcp`.
A test in [`well-known-route.test.ts`](../src/features/well-known/api/__tests__/well-known-route.test.ts)
fails if its name or remote URL drifts from what `/.well-known/mcp.json`
advertises. The listing's `version` is its own lifecycle: it moves with every
listing edit (see below) and is not compared with the manifest's or the MCP
`serverInfo` version, which only change when the server's contract does.

The registry grants the `io.beancount/*` namespace to whoever proves control of
`beancount.io`. The backend can prove it over HTTP: `MCP_REGISTRY_AUTH_PROOF`
holds the public half of an Ed25519 key as the record
`v=MCPv1; k=ed25519; p=<base64 public key>`, and the backend serves it at
`GET /.well-known/mcp-registry-auth`. Unset, the route answers 404 — a self-host
must not serve Beancount.io's key, because that would let Beancount.io publish
under the self-host's namespace. The registry also accepts a DNS TXT record with
the same content at the domain apex. Production currently proves control that
way: the `beancount.io` zone in Cloudflare carries the record as an apex TXT, so
publishing does not depend on a backend redeploy. Either proof may be served;
both must hold the same public key.

Generate the key pair with OpenSSL 3 (macOS's system LibreSSL lacks Ed25519 in
`genpkey`; `brew install openssl@3` and call that binary):

```bash
openssl genpkey -algorithm Ed25519 -out key.pem
# MCP_REGISTRY_AUTH_PROOF — the public record production serves
echo "v=MCPv1; k=ed25519; p=$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
# MCP_REGISTRY_PRIVATE_KEY — 64 hex characters, the GitHub environment secret
openssl pkey -in key.pem -noout -text | grep -A3 "priv:" | tail -n +2 | tr -d ' :\n'
```

Keep `key.pem` and the hex private key out of the repository.

Publishing runs in GitHub Actions. The `Publish (mcp registry)` workflow
([`publish-mcp-registry.yml`](../../../.github/workflows/publish-mcp-registry.yml))
validates `server.json` on every pull request or push that touches it, and
publishes on a push to `main` whose commits changed it, or on a
`workflow_dispatch` with `publish` set. The publish job runs under the
`mcp-registry-publish` environment, whose secret `MCP_REGISTRY_PRIVATE_KEY` is
the hex private key; restrict that environment to `main` and add a required
reviewer. Before signing in, the job finds the proof — the HTTP record if
production serves it, otherwise the apex TXT record — and checks that the
registry does not already have this version; it then signs in with the
matching `mcp-publisher login http` or `login dns`.

Published versions are immutable. To change anything in the listing, bump
`version` in `server.json` — the registry marks the highest semantic version
`latest` — or the publish fails with a message saying so.

To publish by hand instead, from `backend-cluster/backend-v2/`:

```bash
mcp-publisher validate server.json
# `login dns` while production does not serve the HTTP record
mcp-publisher login http --domain beancount.io --private-key "$MCP_REGISTRY_PRIVATE_KEY"
mcp-publisher publish server.json
```

Verify either path:

```bash
curl -fsS https://beancount.io/.well-known/mcp-registry-auth  # or: dig +short TXT beancount.io
curl -fsS "https://registry.modelcontextprotocol.io/v0.1/servers/io.beancount%2Fbeancount/versions/latest" \
  | jq '{_meta, server: (.server | {name, version, remotes})}'
```

## Implementation references

| Source                                                                                                                                 | Responsibility                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [MCP route](../src/features/ai-agent/api/mcp-route.ts)                                                                                 | Authentication, ledger binding, HTTP methods, transport lifecycle.                                         |
| [Composition root](../src/server/api/composition-root.ts)                                                                              | Tool/resource registration, per-call gates, MCP result shaping.                                            |
| [Tool descriptors](../src/features/ai-agent/api/mcp-tools.ts) and [tool implementations](../src/features/ai-agent/tools/)              | Deployed tool names, schemas, execution.                                                                   |
| [Resource descriptors](../src/features/ai-agent/api/mcp-resources.ts)                                                                  | URI templates and application-service reads.                                                               |
| [Identity](../src/server/api/identity.ts) and [authorization](../src/server/api/authorization/authorization-service.ts)                | Credential capabilities and current resource authority.                                                    |
| [OAuth routes](../src/features/oauth/api/oidc-route.ts) and [discovery manifest](../src/features/well-known/api/well-known-route.ts)   | Authorization flow and public metadata.                                                                    |
| [ADR 0007](../../../docs/adrs/ADR007-backend-v2-mcp-surface.md) and [ADR 0008](../../../docs/adrs/ADR008-backend-v2-surface-parity.md) | Transport decisions and the tools/resources split; historical counts may differ from the current registry. |

### Repository history resources

All three require repository read access to the URI's ledger:

- `beancount://{owner}/{name}/latest-commit{?branchName}` returns the latest
  commit, or `null` for an empty repository. `branchName` defaults to `main`.
- `beancount://{owner}/{name}/commits{?branch,page,limit}` returns commit history.
  Defaults are `main`, page `1`, and limit `30`; a page holds at most 50, so
  page through with `page`.
- `beancount://{owner}/{name}/commit-details{?sha}` requires `sha` and returns
  metadata, parents, file statistics, and a unified diff.

Percent-encode branch names and SHA query values when constructing a URI.
A `branchName`, `branch` or `sha` with a space or line break is refused as
`BAD_USER_INPUT` naming it, because no branch or SHA holds one. Git revision
syntax that takes a space still works on a single line: inside a `@{…}` or
`^{…}` group, and after `:/`.

### Public configuration reads

`beancount://configuration/health` returns the JSON string `"OK"`, matching
GraphQL `health` and `GET /api-gateway/v1/health`. This is an application probe,
not a check of database or ledger-service readiness.

`beancount://configuration/feature-flags{?userId}` matches GraphQL
`featureFlags(userId: ...)` and `GET /api-gateway/v1/feature-flags?userId=...`.
The legacy `userId` argument is optional and does not change the result, which
is the same for every caller: `spendingReportSubscription` (always `false`),
`emailDelivery` (whether this deployment can send mail) and `selfHost` (whether
the operator runs this stack for their own users). REST and GraphQL also return
the apps' store purchase switches, `appStorePurchase` and `googlePlayPurchase`;
MCP leaves them out because the connector directories forbid an app to display
subscription plans, and whether an app may sell one reads as that
([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md#amendments), 2026-10-09).

These REST and GraphQL reads allow anonymous callers. MCP still requires its
transport credential, but neither resource requires ledger scopes or a ledger
target. The REST OpenAPI security alternatives explicitly mark anonymous access;
protected ledger routes continue to require credentials.

The plan-tier catalog (GraphQL `allTierQuotas`, anonymous
`GET /api-gateway/v1/tier-quotas`) is not on MCP: the connector directories forbid
an app to display subscription plans ([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md#amendments), 2026-10-09).

### Account profile

`beancount://account/profile{?userId}` matches GraphQL `userProfile` and
`GET /api-gateway/v1/user-profile`. Omit `userId` to read the caller's profile;
an explicit ID must name that same user. The account service enforces read
capability and exact-self authorization independently of a credential's ledger
pin. Results include identity fields, locale, report status, and
`defaultCurrency` — the saved currency preference a creation flow suggests first ([ADR 026](../../../docs/adrs/ADR026-dashboard-onboarding.md#language-formatting-and-currency)),
or `null`. It is written only through GraphQL `updateProfile`, which keeps its
REST and MCP exclusion; sent alone it leaves the names unchanged, `null` clears
it, and an unsupported code is refused. `createLedger` and `previewLedgerSetup`
never read it: an omitted `setup.operatingCurrency` is always ADR026's default.

REST and GraphQL also return the plan fields the dashboard shows: `tier`,
`limits` (ledgers used, and the plan's ledger, collaborator, and directive
limits), and `hasEverSubscribed`. MCP leaves them out: the connector
directories forbid an app to display subscription plans, and usage against a
plan limit reads as one ([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md#amendments), 2026-10-09).

A missing user returns JSON `null`. The REST and GraphQL identity probes also
return `null` anonymously without loading account data. The MCP transport
continues to require a credential.

### Account deletion

MCP has no account-deletion tool. Deleting an account is irreversible, and a
connector directory reviewer's test of every tool would run it ([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md#amendments), 2026-10-09). Delete the
account in the dashboard, with GraphQL `deleteAccount`, or with
`DELETE /api-gateway/v1/account`.

### Public social lists

The MCP resources below match public REST routes and GraphQL list queries:

| Resource                                  | REST GET route                                | GraphQL query         |
| ----------------------------------------- | --------------------------------------------- | --------------------- |
| `beancount://social/followers`            | `/api-gateway/v1/social/followers`            | `getUserFollowers`    |
| `beancount://social/following`            | `/api-gateway/v1/social/following`            | `getUserFollowing`    |
| `beancount://social/starred-repositories` | `/api-gateway/v1/social/starred-repositories` | `getUserStarredRepos` |

Every route/resource requires a `username` query argument and accepts `page`
and `limit`, defaulting to 1 and 20, at most 50 per page. Encode query values once. Responses retain
user/repository fields and ISO timestamps. `total` is the returned page's size,
not the overall collection size. The shared service currently returns an empty
page on upstream failure, so an empty result does not establish that the user
has no followers or stars. REST/GraphQL allow anonymous requests; MCP retains
its transport credential requirement but needs no ledger scope or target.
Your own starred list includes your private stars only when you read it with an
account-wide credential (a session, or an API key or OAuth grant with no ledger
restriction); a credential pinned to one ledger gets the public list, as anyone
else does.

`beancount://social/profile{?username}` matches GraphQL `getUserProfile(username: ...)`
and `GET /api-gateway/v1/social/profile?username=...`. It returns the public profile,
follow status when authenticated, activities, and repositories. Viewing your own
username with an account-wide credential uses your authenticated Gitea client
and may include private activities/repositories; other usernames and anonymous
views use the public client. A credential pinned to one ledger reads every
profile, its owner's included, as the public view: your other ledgers, activity
and stars are account-wide, like the account feed such a credential may not
read (w31-routine/447). Follow status is public and stays. Activity and
repository reads retain their 20/50 limits; the repositories are the owner's 50
most recently updated that the viewer may see, newest first. To search, sort or
page through all of them, read `beancount://social/repositories` below.

`beancount://social/repositories{?username,q,sort,order,page,limit}` matches
GraphQL `getUserRepositories` and `GET /api-gateway/v1/social/repositories`.
It returns one page of the profile's ledgers as `{ repositories, total }`,
with the same visibility as the profile: your own username, read with an
account-wide credential, includes your private ledgers; anyone else's, a read
with a credential pinned to one ledger, or an anonymous read, includes public
ones only. `q` keeps ledgers whose name or description contains it, ignoring case.
`sort` is `updated` (the default) or `name`; `order` is `asc` or `desc` and
defaults to newest first for `updated` and A–Z for `name`. `page` defaults to
1 and `limit` to 20, at most 50. Unlike the lists above, `total` counts every
matching ledger, so the page signal's `hasMore` is exact. An unknown username
is `NOT_FOUND`, a bad argument is refused before any read, and a failed read
is an error rather than an empty page.

GraphQL represents an anonymous `isFollowing` as null; REST omits it. A failed
activity or repository read falls back to an empty collection independently;
failing to fetch the profile itself fails the operation on every adapter.

### Ledger stars

`setLedgerStar({ starred: true, ledger: "owner/name" })` stars a ledger for the
caller; `starred: false` removes the star. A pinned credential may omit `ledger`.
The REST equivalents are `PUT` and `DELETE` on
`/api-gateway/v1/ledgers/{owner}/{name}/star`, matching GraphQL `starLedger` and
`unstarLedger`. These operations require write capability and current read
access to the target, with ledger pins enforced on each call. No preview is
supported.

All surfaces preserve `{ success, isStarred, message }`. Upstream write failures
return `success:false`; MCP also marks the call as an error while retaining
that result. Authorization refusals occur before the upstream write. Repeated
starring retains one star, and access is checked again before unstar.

### Temporary asset upload and download

`generateTempAssetUploadUrl` accepts optional `filename` and `mimeType` and
returns `uploadUrl`, `objectKey`, and `expiresIn` (seconds). A given `mimeType`
is signed into the URL, and the result carries `uploadHeaders`
(`{"Content-Type": <mimeType>}`): PUT the bytes with exactly those headers, or
the store refuses the upload (w1/231). An upload that declared no type is read
by its key's extension, which keeps the filename's. The URL signs no length,
but the API takes at most 20 MiB (`tempAssetMaxBytes` in `src/config/config.ts`):
parsing a larger upload, or inserting it as a receipt, is refused with
`BAD_USER_INPUT` before any download, commit or charge, and each surface's
upload-URL description says so. A download URL for a larger upload is refused
with the same `BAD_USER_INPUT`. Then use the object key in an ingestion
operation or read `beancount://temp-assets/download-url{?objectKey,s3ObjectKey,receiptObjectKey}` to obtain a
`downloadUrl` and its `expiresIn`.

The upload URL mints the canonical spelling, `objectKey`. The parse
operations historically spell it `s3ObjectKey` and the insert path
`receiptObjectKey`; every spelling works at every key input on MCP, REST,
and GraphQL alike — a key pasted from another tool need not be respelled.
Passing two spellings with two different keys is refused with
`BAD_USER_INPUT` rather than guessed; omitting the key is refused as
missing.

The existing policy requires read capability for both operations, including URL
creation. Neither requires a ledger target. Keys are bound to the authenticated
user; foreign, permanent, and malformed references receive a concealed denial.
The upload tool has no preview. Issuing an upload URL does not upload data or
establish that an object exists; a download URL is signed only after one HEAD
finds the object. URLs retain their configured lifetime once issued. A key
whose object is absent — issued but never uploaded, already consumed by a
receipt insert, which promotes and deletes the upload, or expired by the
operator's lifecycle rule on `tmp/` — gets the same `NOT_FOUND` "Temporary
asset not found" as an unknown key: no download URL is signed, and an
ingestion operation is refused before any model call or charge (w1/190).

### AI CFO usage

Monthly AI CFO usage against the plan limit is not on MCP; the connector
directories forbid an app to display subscription plans or promote upgrades
([ADR 019](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md#amendments), 2026-10-09). GraphQL `aiCfoUsage` and `GET /api-gateway/v1/account/ai-cfo-usage` keep it.

### Parse uploaded statements

Call `parseFile` with `s3ObjectKey` — or `objectKey` or `receiptObjectKey`, as at every key input — and `fileFormat` after uploading a file.
It returns `rows`, each containing `date`, `payee`, `description`, and numeric
`amount`, matching GraphQL's file parser. It preserves the caller-supplied format
and uses the stored MIME type. It reads text exports (CSV, OFX, QFX, QIF, JSON,
XML), PDFs, and JPEG, PNG, GIF or WEBP images. A spreadsheet workbook (`xlsx`,
`xls`, `ods`), a Word file or another image type is refused with
`BAD_USER_INPUT` before the download, the model and any charge: export it as
CSV UTF-8 or PDF and upload that. A CSV signed `application/vnd.ms-excel`, as
Windows browsers sign a `.csv` when Excel is installed, is read as CSV when
`fileFormat` is `csv` or the key ends in `.csv`. A text export is decoded by
its byte-order mark (UTF-8 or UTF-16), then the `charset` of the `mimeType` it
was uploaded with (`text/csv; charset=windows-1250`), then as UTF-8, then by
the charset its own OFX header (`CHARSET:1252`) or XML declaration names, and
otherwise as Windows-1252. Bytes none of these read, such as UTF-16 without a
byte-order mark, are refused with `BAD_USER_INPUT` before the model and any
charge: export the file as UTF-8 (Excel's "CSV UTF-8") or name its charset in
the `mimeType`. No ledger selector is needed, including for an unpinned
credential. The existing policy allows read capability and requires
ownership of the temporary upload.
The operation checks quota first and charges the actor the tokens the model's
answer used, also when the answer cannot be used; that failure says the attempt
used part of the month's AI allowance, and a call the model never answered costs
nothing. A statement with more rows than one import can list fails with
`BAD_USER_INPUT` and `reasonCode: "STATEMENT_TOO_LONG"`: the same file fails
every time, so split it, for example by month. An account has at most 5 PDFs
read at once, `parseFile` and `parseReceipt` together; another is refused with
`RATE_LIMITED`, `reasonCode: "PDF_PARSES_IN_PROGRESS"` and `retryAfter` before
the model and any charge, so parse PDFs a few at a time. Text exports and images
have no such limit. The operation does not insert ledger entries and has no
preview mode.

### Suggest transaction categories

Read `beancount://{owner}/{name}/import/suggest-categories` with a
`transactions` query parameter carrying a JSON-encoded array of
`{rowIndex, date, payee, description, amount}` objects — the same shape GraphQL
`suggestTransactionCategories` accepts, with at least 1 and at most 500
transactions per read; split a larger import into several reads. An empty or
longer list is refused with `BAD_USER_INPUT` before any ledger or model work. The result is an
array of `{rowIndex, targetAccount, confidence, source, reasoning?}`
suggestions drawn from the ledger's open accounts and recent transaction
history; ledgers using an auto-accounts plugin may receive accounts outside the
current list. Requires read capability plus current content and AI-write access
to the selected ledger, and consumes AI quota for every answer the model gives,
also one that cannot be used. REST serves the same contract at
`POST /api-gateway/v1/ledgers/{owner}/{name}/import/suggest-categories`.

### Parse receipts and recommend accounts

`parseReceipt` accepts `objectKey` — `s3ObjectKey` and `receiptObjectKey`
work too, as at every key input — and optional `ledger: "owner/name"`. Only pinned credentials can omit the ledger. The upload
must be a caller-owned temporary image or PDF, and the caller must retain read
access to the selected ledger's contents and assets. Existing read-capability
policy is preserved.

The result contains `date`, `payee`, `description`, `amount`, and optional
`sourceAccount`/`targetAccount`. An unknown date is null. Missing recommendations
are omitted in REST/MCP and null in GraphQL. Closed accounts are excluded from
the recommendation input. Extraction and recommendation token usage is charged
together to the actor, also when one of them fails after the model answered. A
PDF counts toward the 5 an account can have read at once, as in
[Parse uploaded statements](#parse-uploaded-statements). This operation does not
insert a transaction and offers no preview.

### Insert receipt transactions

`insertReceiptTransaction` promotes a confirmed receipt into the ledger:
`receiptObjectKey` (or `objectKey` or `s3ObjectKey`, as at every key input)
names the caller-owned temporary upload, and `input` carries
`date`, `payee`, `description`, an arbitrary-count `postings` array of
`{account, amountNumber, amountCurrency}` string-decimal legs, and
`documentAccount`. Optional `ledger` follows the standard selection contract.
Optional `requestId` makes a retry promote the receipt and post the entry
once (see [Retry-safe entry writes](#retry-safe-entry-writes-requestid)).
The ledger's `receipt_storage` beancountio-option decides the strategy: S3
storage promotes the object and writes one transaction with a receipt URL in
its metadata; git storage commits the receipt bytes into the repository in
the same commit as a link-tagged document plus transaction pair
(w31-routine/430). So `revertCommit` on the `commit` the insert answers takes
out the entries and, under git storage, the receipt file together, and a
refused write stores no receipt. The receipt is stored at
`<receipt_base_folder>/<date>-<payee>-<id><ext>` (`documents/` by default).
`<ext>` is the upload's own extension, lowercased (`r.HEIC` stores `.heic`);
an upload made without a `filename` takes the one its `mimeType` names for a
common receipt type (PDF, JPEG, PNG, GIF, WebP, HEIC, HEIF, BMP, TIFF, plain
text, HTML, `message/rfc822`), and otherwise stores no extension
(w31-routine/431). S3 storage keeps the upload's filename as it is.
The folder is a path from the ledger root, read like a routing option's file,
so `./receipts` and `receipts/` both store in `receipts/`. One that leads
outside the ledger (`../x`, `/x`) or that a new file can't be stored under is
refused as `BAD_USER_INPUT` naming the option, before anything is stored
(w31-routine/153). The document directive is routed like any other (`document_file`, else
`default_file`) and names the receipt relative to that file's directory, the
way Beancount resolves it, so a document routed to `books/docs.bean` reads
`../documents/…`. Requires write capability
with current content and asset write access; unowned temporary keys are
concealed as not found. The result carries a `summary`, `success`, `commit`,
`entryHashes` (under git storage the document's, then the transaction's),
the bean-check `validation`, and `wrote`: the entry file and, under git
storage, the receipt's path. REST and GraphQL answer `success`, `commit` and
`entryHashes`. No preview; a failed entry write keeps the temporary upload
for retry. Once the entries commit, either
storage deletes the upload, so a repeat with its key answers `NOT_FOUND`
"Temporary asset not found"; a `requestId` retry returns the first result
instead (w31-routine/432). S3 storage promotes the upload only after the
transaction naming it commits, so a refused write leaves no permanent copy
behind. Two inserts at once both land: when another write commits between the
insert's check and its commit, the insert runs again on what landed, up to 3
attempts, as `addLedgerEntries` does. Only when every attempt loses is it
refused with `CONFLICT`: nothing was written or stored, the upload is kept,
and the hint says to send the same call again with the same `requestId`
(w31-routine/433).

`renameLedgerFile` accepts `oldPath`, `newPath`, optional `message` (or
`description`), optional `updateIncludes`, optional `dry_run`, and optional
`ledger`. Pinned
credentials may omit the ledger; unpinned callers must select it. The
protected workflow validates both repository-relative paths and moves the
file preserving its content in one atomic commit (default message
`Rename oldPath → newPath`). When `oldPath`
is still `include`d, the rename is refused unless `updateIncludes: true`
rewrites those lines in the same commit. An include counts when its target
resolves to `oldPath` the way the ledger loads it, relative to the directory of
the file that declares it, so `include "x.bean"` in `d/inc.bean` names
`d/x.bean`. Includes count in the same files as for delete: every
`.bean`/`.beancount` file and every other file the ledger loads (w31-routine/023). A
rewritten include names `newPath` relative to that same directory, keeps a
leading `./` or `/`, and is escaped so it reads back as the same path. A glob include cannot be rewritten for one file: when `oldPath`
matches a glob that `newPath` would not, the rename is refused even with
`updateIncludes`. The moved file's own relative includes are held to the same
rule: a move to another folder that would point them elsewhere is refused
without `updateIncludes` and rewritten with it, and a glob in the moved file
is refused. So are its relative `document` filenames, which resolve against
its folder too (w31-routine/133): each one that names a file in the repository is
refused without `updateIncludes`, naming it, and with it is rewritten to name
that same file from the new folder, listed in `preview`. A root-anchored or
URL filename, and one that names no file, are left as written. The result contains `message`, `oldPath`, `newPath`,
`updatedIncludes`, and `preview`; on MCP, the write outcome's `wrote` names
`newPath`, the removed `oldPath`, and every file whose include was rewritten,
and is empty on a preview (w1/186). Write capability and current content-write
access are required.

With `dry_run: true` the workflow runs every check the commit runs, then
returns the move plus the `updateIncludes` rewrites — a `Would rename …`
message with the rewritten include lines per file in `preview` — without
committing anything. A missing source, an occupied target, and a
still-included path refuse on a preview exactly as on a commit. So does a
`newPath` beneath `oldPath` (`acc` to `acc/x.bean`) or at a folder that holds
only `oldPath` (`2026/only.bean` to `2026`), with `CONFLICT`: the commit is
checked against the tree that still holds the file it moves, so that move
takes two renames, the first to an interim path (w31-routine/459).

A commit that another write overtook is refused with `CONFLICT` and moves
nothing: a write that changed the file, or a file whose `include` the rename
rewrites, between the rename's read and its commit. The tool takes no `sha`;
send the same call again, and it re-reads the files (w31-routine/130).

This operation exposes GraphQL's existing contract: it has no caller-supplied
SHA. Repository conflicts remain errors.

Deleting a still-included file is refused with the same include counting —
there is no `updateIncludes` for delete; `remove_includes` drops the include
lines instead (see above).

### Update or delete entry source

Three tools reach the existing journal service:

- `updateEntrySource`: `entryHash`, `sha256sum`, and `newContent`; returns
  `message`, `newSha256sum`, and `newEntryHash` — the request's `entryHash` is
  stale after the commit, so use `newEntryHash` for the next edit.
  `newEntryHash` (and `entryHash` with it) is `null`, and MCP `entryHashes` is
  empty, when the ledger does not read `newContent` as an entry: dated text
  with a token Beancount drops, such as `2026-08-29 balance Assets:Cash 49.75
usd`, committed with `allowInvalid` or previewed. The line then holds no
  entry, so no entry tool can reach it, and the message says so: fix it with
  `updateLedgerFiles` (`old_string`), or REST `PUT` on the file and GraphQL
  `updateLedgerFile` (w31-routine/636).
  `newContent` must be exactly one dated directive with its indented lines
  (comments may surround it); an `option`, `plugin` or `include` line, a
  second entry, or nothing at all is refused as `BAD_USER_INPUT`. Its date is
  spelled `YYYY-MM-DD`: an entry written `2026/08/25` or `2026-8-25` (both
  dates to Beancount) is served as written, but an edit that keeps that
  spelling is refused naming the rewrite (`write 2026/08/25 as 2026-08-25`),
  which loads the same entry. Text that is the entry's own, byte for byte,
  writes nothing, whatever its date spelling: the result says
  `unchanged: true` with a `No change` message, lists no file in `wrote` and
  carries no `commit` (a preview says `Would change nothing`).
- `deleteEntrySource`: `entryHash` and `sha256sum`; returns `message` and
  `entryHash`.
- `deleteEntrySources`: `entries: [{entryHash, sha256sum}]`; returns `message`
  and `deletedCount`.

Every `entryHash` above also accepts the `entry_hash` spelling list output
uses, on REST, GraphQL, and MCP alike — paste the hash straight from
`listLedgerEntries` into `getEntryContext`, `updateEntrySource`,
`deleteEntrySource`, or `deleteEntrySources`. Passing both spellings with two
different hashes is refused with `BAD_USER_INPUT` rather than guessed.

Use the current source checksum returned by entry context. Each tool accepts
only its own arguments, optional `dry_run`, and optional `ledger`; a pinned
credential may omit the ledger. Current content-write access is required. Each
delegates source validation and mutation to the ledger service. With
`dry_run: true` the tool resolves the slice and runs every check the commit
runs, then returns what it would change — a `Would …` message and the
affected text per file in `preview` — without committing anything: no slice
touched, no files reported written, no new hashes minted (an update still
names the hash the entry would carry, for the next edit, or `null` when
`newContent` would not be read as an entry).

An edit or delete that would leave the ledger with a bean-check error it did
not have — deleting an entry a balance assertion depends on, or re-dating it
past one — is refused before anything is committed, with `VALIDATION_FAILED`
and each new error named in `newLedgerErrors`, the same refusal
`addLedgerEntries` gives (w21/m1). When the only new error is imbalance, the
refusal is `UNBALANCED` with the residual instead, as on add. Errors the
ledger already had never block. Pass `allowInvalid: true` to commit the write
anyway. A preview is not refused for those errors: it returns them in
`validation.newErrors` with `valid: false` (see [the preview rule](#the-preview-rule)).

The check judges exactly the content the commit writes. When another write
changes a file that an edit, delete or move touches after the check read it,
the write runs again from the start: it re-reads the ledger, finds the entries
by the same `entryHash` and `sha256sum`, and checks against what landed, up to
3 attempts. So a refusal, and the `validation` an `allowInvalid` commit
reports, describe the ledger the write lands on. An entry that the other write
changed is still a `CONFLICT` to re-read. Only when every attempt loses is the
call refused with `CONFLICT` and nothing written; its hint says to send the
same call again. As with the entry writes, a write to a file this one does not
touch is not checked against. REST and GraphQL behave the same (w31-routine/131).

### Insert structured directives

`addLedgerEntries` accepts `entries: [{type, entry}]`, optional `dry_run`,
and optional `ledger`.
Only pinned credentials can omit the ledger. It supports transaction, commodity,
price, note, balance, open, close, pad, budget, document, and event directives using
the REST input shapes. GraphQL instead uses an uppercase enum and a payload field
named after the directive; its budget interval enum maps to lowercase here.
Postings carry lot cost, price, and annotations on all three surfaces. `cost`
is the lot basis (`{number currency [, date] [, label]}`, e.g.
`{100 USD, 2024-01-15, "lot-a"}`), which booking matches against; `price` is a
per-unit market annotation (`@`), and `totalPrice` the whole-posting price
(`@@`). Cost and price are different facts: cost says what was paid for the
lot, price says what one unit was worth. A posting takes at most one price —
`price` with `totalPrice` is refused — and cost, like either price, needs
units. A sale needs both, the cost of the lot it takes and the price it
fetched, with an income account as the one posting with no amount, which takes
the gain. Five shares bought at 100 USD on 2026-08-03 and sold at 120 USD:

```json
{
  "type": "transaction",
  "entry": {
    "date": "2026-08-20",
    "flag": "*",
    "narration": "Sell 5 ACME",
    "postings": [
      {
        "account": "Assets:Broker",
        "units": { "number": "-5", "currency": "ACME" },
        "cost": { "number": "100", "currency": "USD", "date": "2026-08-03" },
        "price": { "number": "120", "currency": "USD" }
      },
      {
        "account": "Assets:Cash",
        "units": { "number": "600", "currency": "USD" }
      },
      { "account": "Income:Gains" }
    ]
  }
}
```

With the price alone, Beancount books a short of 5 beside the lot: the lot
stays whole, `capital-gains` has no sale, and the next purchase finds "No
matching lot". bean-check calls that valid, so the ledger checks it for the
entry writes (w31-routine/797): `addLedgerEntries`, `appendLedgerText` and
`updateEntrySource`, with their REST and GraphQL twins. A new posting with no
cost is an error, with the code `UNNAMED_LOT`, when its account holds lots of
the commodity at cost before the entry and the posting gives units up, at a
price or not, or takes units in at a price. On a short, the two sides change
places. The commit is refused with `VALIDATION_FAILED`, a preview is
`valid: false`, and the message spells out the postings to send; `allowInvalid`
records the entry and reports the error. An imbalance caused by a gain typed
beside such a sale is named after it. Left alone are an account booked `NONE`,
an account with no lot of the commodity (a currency exchange, a short opened at
a price), units that the account's other units with no cost cover, and a
posting that an edit keeps as it was. File writes, bank and receipt imports and
the older GraphQL `addEntries` are not checked. Where "No matching lot" refuses
an entry because of such a position, the message names the entry that made it.

Shares that move keep the day they were bought, so the new lot states it. In a
2:1 split of 10 shares bought at 100 USD on 2024-03-01, the posting of `-10` at
`{ "number": "100", "currency": "USD" }` goes beside one of `20` at
`{ "number": "50", "currency": "USD", "date": "2024-03-01" }`; a transfer and a
return of capital are written the same way. Beancount dates a lot with no date
on the day of its entry, and `capital-gains` counts the time held from there.
The entry writes above refuse that too, with the code `UNDATED_LOT`
(w31-routine/799): a new posting that takes units in at a cost with no date,
where the entry gives up lots of the commodity with no price. The message spells
out the postings to send, one for each lot moved, and a cost that states the
day of the entry opens a new lot on purpose. Left alone are units sold and
bought back (a price, or an income account that takes the gain), a purchase
beside the move, a swap into another commodity, and accounts booked `NONE`.

The cash of a sale is always typed. Beancount weighs a lot at its cost, so with
the cash as the posting with no amount, and no posting for the gain, the sale
above would put 500 USD in `Assets:Cash`, not 600, and bean-check calls that
valid. The entry writes refuse it too, with the code `UNTAKEN_GAIN`
(w31-routine/800), and the message gives the cash its amount, less a fee or a
tax typed beside it. So it is of a loss, and of a short bought back. It is
refused only where the account with no amount takes money, by its name or by
what earlier trades did with it. Left alone are a gain that another posting
takes or may have in its amount, a price that is the cost or rounded from it,
units that go on at their cost, and an option assigned with its premium in the
cost of the shares.

A lot is given up by the account that holds it. Where an account holds none of
the commodity at cost, Beancount opens a short at whatever cost and date the
posting names. So the sale above, sent from another broker, would leave the lot
whole in `Assets:Broker` and book the gain, and `capital-gains` would not list
it, while bean-check calls that valid. The entry writes refuse it too, with the
code `UNHELD_LOT` (w31-routine/801), where the posting reads as one that gives up
a lot: the cost is dated before the entry, the price is not the cost and an
income account takes the difference, or the units only move, as in a transfer
the wrong way round. The message names the accounts that hold the commodity,
with the lot, and spells out the postings to send. For a mistyped commodity it
says that no account holds it, and gives the one the account has at that cost.
To open a short, send its price as its cost, with no date and no income account.
Left alone are such a short, more of a short and its cover, a lot that an entry
of the same call or day brings in, an entry that posts to equity, an account
that is no asset, and an account booked `NONE`.

An edit, a deletion or a move can take the lot from under an entry that it does
not touch: the purchase goes to another broker, a later date or another ticker,
or is deleted, and the sale below it would open a short. `updateEntrySource`,
`deleteEntrySource`, `deleteEntrySources` and `moveEntrySources`, with their REST
and GraphQL twins, refuse that with `UNHELD_LOT` too (w31-routine/803). The error
is at the line of the sale, and its message names that entry, what became of the
lot, and the posting to give it where another account has the lot. To change
both, send the first write with `allowInvalid` and correct the other entry next,
or delete the sale first and add it again after. `deleteEntrySources` takes both
in one call. An entry that gave up nothing its account held before the write is
not reported.

An entry that is added with an earlier date can do it as well: a transfer that
is recorded late, or a sale of the units that a later one sells.
`addLedgerEntries` and `appendLedgerText`, with their REST and GraphQL twins,
refuse that with the same code and message (w31-routine/805). The transfer may be
right, so record it with `allowInvalid` and correct the sale next, with the posting
that the message gives: the sale can name the new account only once the lot is
there. Where no account has the lot then, the message asks first whether both
entries record the same trade. An entry that leaves every later sale its units is
written as before, and bank and receipt imports are not checked.

A lot's date is the day its units were acquired, so one dated after the entry
that buys it — `{100 USD, 2026-06-01}` on a 2025-06-01 purchase, a mistyped
year — cannot happen, and bean-check keeps the date as typed. The entry writes
refuse it too, with the code `LATE_LOT` (w1/549), and the message gives both
dates and both ways to send it: drop the lot's date, or date the entry on the
lot's day. Where the entry moves the lot, it gives the date of the lot moved.
Left alone are a lot dated on or before its entry, such as a transfer-in that
keeps the original purchase date, a sale or a move that names a lot the ledger
has by its date, whatever that date is, and accounts booked `NONE` or `AVERAGE`.

Beancount books one day's entries in the order of their lines, so a purchase
goes above its sale. Below it, the sale is a short that the purchase covers:
bean-check calls both valid, and `capital-gains` has no sale. Brokers list the
newest trade first, so `addLedgerEntries` and its REST and GraphQL twins write an
entry that closes a lot below the entries of the same call, file and day that
open it, and `preview` shows that order (w31-routine/798). `entryHashes` stays in
the order of the request. Entries keep the order sent where the account holds the
lot before (sold, then bought back), for a short and its cover (the one with a
price beside an income account closes the other), and where only the order sent
passes the check. A day's trades sent in two calls, or to two files, are not put
in order. `appendLedgerText` keeps the order of its text, so put each purchase
above its sale there.

A `balance` from a statement needs its day and its sign. Beancount checks a
balance at the start of its day, before that day's transactions, so a closing
balance of 2026-08-20 is dated 2026-08-21. And an amount owed is negative: a card
that owes 150.00 USD is asserted as `-150.00 USD`. A figure entered as printed
fails, by the day's own spending or by twice the debt, and a `pad` that hides it
counts the day twice, or makes the debt an asset. bean-check calls that valid,
so the entry writes above refuse it (w31-routine/802). `CLOSING_DAY_BALANCE` is a
balance that the day's own postings reach by its end. `UNSIGNED_BALANCE` is a
positive one on a liability that owes, as the ledger names its liabilities, or
one that is the closing balance with its sign left off. The message names the
day's postings and gives the balance to send, mostly with no pad. Without a pad
the balance fails in bean-check's words, and its `hint` gives the same reason.
`allowInvalid` records the balance, as for a card that is really in credit. Left
alone are a pad on an account whose day has no postings or whose postings do not
reach the figure, an opening balance, income and equity accounts, and a pad that
the ledger's own next balance needs.

An edit, a deletion or a move can do this to a balance that it does not touch: an
entry is re-dated to the day of a balance with a `pad`, or gets the account of
that balance, or the payment that put a card in credit is deleted. The pad then
makes up for the change. `updateEntrySource`, `deleteEntrySource`,
`deleteEntrySources` and `moveEntrySources`, with their REST and GraphQL twins,
refuse that with the same codes (w31-routine/804). The error is at the line of
the balance, and its message gives the balance to send and the order to do it in:
mostly, delete the balance and its pad, make the change, and add the balance
again without the pad. A balance that had the slip before is not reported, unless
more of its day now counts twice, and neither is one whose pad only puts in
another amount, as when an opening balance is corrected.

An entry that is added can do it as well, as a statement is often entered before
the spending of its last day is. `addLedgerEntries` and `appendLedgerText`, with
their REST and GraphQL twins, refuse two kinds with the same codes
(w31-routine/806): an entry that completes the day of such a balance, whose
postings are then just what the pad puts in, and one with which a card owes just
what a balance gives it as a credit. The entry is mostly right, so the message
says to change the balance: delete it and its pad, add the entry, and add the
balance again as the message has it, or record the entry with `allowInvalid` and
change the balance next. A pad can stand for another entry of the same amount, such
as last month's rent, and the balance is right then: send the entry with
`allowInvalid` and leave the balance. An entry that only changes what the pad puts
in is written as before, and bank and receipt imports are not checked.

Write money with its cents, `"2.50"` and not `"2.5"`, beside a posting with no
amount. Beancount rounds that posting to the decimals of the amount that has the
fewest in its currency, whole numbers aside, so `12.34 USD` and `2.5 USD` take
14.80 from the card, not 14.84, and bean-check calls that valid. The entry writes
above refuse it, with the code `ROUNDED_AMOUNT` (w31-routine/809): `addLedgerEntries`,
`appendLedgerText` and `updateEntrySource`, with their REST and GraphQL twins. The
message gives both ways to send the entry, with the cents written out or with the
posting's own amount, and `allowInvalid` records it as it is. It is refused only
where the amount is not the one that the other postings leave to the cent, or, in
a commodity that is no money, to the finest amount of the entry. Left alone are a
rate rounded to cents, the residue of a `totalPrice`, a posting with a price of its
own, a difference that the currency's own `inferred_tolerance_default` covers, and
an entry that an edit leaves rounded as it was. Bank and receipt imports are not
checked, and state every amount.

Price an amount in another currency than its own. Beancount balances a posting
by its weight and books its units, so `100.00 USD @ 1.08 USD` takes 108.00 from
the card and adds 100.00 to the expense, and bean-check calls that valid, though
the books no longer sum to zero. It is mostly `100.00 EUR @ 1.08 USD` with the
wrong currency. The same entry writes refuse it, with the code `SELF_PRICED`
(w31-routine/810), for a `price`, a `totalPrice` and a `cost`, and for a cost of
`{}` that Beancount fills in so. A price of `1 USD` is refused too: it changes no
amount, but is a price of USD in USD. The message gives the amount to send with no
price. Beside a posting with no amount it gives two to choose from: what Beancount
would take from it, and the units. If the amount or the price is in another
currency, name that one; where the account's `open` allows some currencies only,
the message says so, as the other has to be added to it first. An entry that does
not balance with such a price is `VALIDATION_FAILED` for the price, not
`UNBALANCED`. `allowInvalid` records the posting as it is, and an edit that keeps
one that the entry had is written. Bank and receipt imports are not checked.

Write one `price` for a pair and a day, the right way round and with no minus
sign. Beancount parses any price, and with two for a day it uses only one:
`2026-12-28 price USD 1.17 EUR` beside `2026-12-28 price EUR 1.17 USD` takes 1,000
EUR from 1,170.00 to 854.70 USD, and bean-check calls that valid. The same entry
writes refuse three kinds of `price` (w31-routine/811):

- `NEGATIVE_PRICE`: a number below zero. Zero is written: a delisted share can be
  worth nothing.
- `SELF_PRICED`: a currency priced in itself, such as `price USD 1.17 USD`.
- `PRICE_CONFLICT`: another value for a pair that has a price on that day, in the
  ledger or in the same call, in either direction.

The message of a conflict names the other price with its file and line. If the new
one is right, such as a later price of the same day, correct that line with
`updateEntrySource` instead of adding one. The same price again is no conflict, nor
is the other direction of the same rate, as `USD 0.8547 EUR` beside `EUR 1.17 USD`:
some rate has to read as both when it is rounded, and the two may differ by 1 % at
most. With fewer digits than that, as `USD 1 EUR` beside `EUR 1.90 USD`, the message
gives the price with enough of them. Prices of two days are never compared, so a
split, a crash or a currency reform is written. So is a ledger's own price beside one
of a managed feed, or beside one that `implicit_prices` makes of a trade.
`allowInvalid` records any of them, such as a contract that did trade below zero,
and an edit that keeps a price as it was is written.

Postings take string-valued `meta`, written beneath the posting line;
so does every directive but a budget — `open`, `close`, `commodity`, `price`,
`balance`, `note`, `event`, `document`, `pad` and the transaction — written
quoted as given, beneath the directive (a value that is not a string, a key
the parser reserves such as `filename` or `lineno`, or a key shorter than two
characters such as `k`, is refused naming it). That
is what lets an agent record the keys other tools read, such as a commodity's
`price:` for bean-price or an open's `account:` for importers, without writing
raw text. Posting `tags` and `links` are refused (w23-routine/171). An `open` takes
`booking`, one of the six methods beancount books with (`STRICT`,
`STRICT_WITH_SIZE`, `NONE`, `FIFO`, `LIFO`, `HIFO`); anything else is refused,
`AVERAGE` included, because stock beancount cannot reduce a position booked
that way (w31-routine/146). A `balance` takes `tolerance`, a plain-decimal slack
rendered `~`. A `pad` takes `sourceAccount`.
An account an `open` names must be one stock Beancount loads: the root a
capital letter followed by letters, digits or hyphens, the first part after it
starting with a capital letter or a digit 0–9. A later part may start with a
caseless letter, so `Expenses:Food:食物` is opened and `Expenses:食物` is
refused with `BAD_USER_INPUT` before anything is read, a `dry_run` included,
naming the field and the rule (w31-routine/252). Every other entry may name
`Expenses:食物` or `Assets:Bank:épargne` once a file opens it, and is refused
with `VALIDATION_FAILED` when none does, as on any account that is not open
(w23-routine/581, w23-routine/583). REST and GraphQL answer the same way.
A budget's account must be one the ledger opens, a parent of one (a budget on
`Expenses:Food` covers its children), or one the same call opens. bean-check
never reads a `custom "budget"` account, so otherwise the budget would match no
report. `addLedgerEntries`, `appendLedgerText`, and `updateEntrySource` refuse
any other account on commit with `VALIDATION_FAILED` naming it and the nearest
opened accounts, and report it as `valid: false` on a `dry_run` preview, unless
`allowInvalid` records it anyway (w23-routine/071, w23-routine/221, w31-routine/094, w31-routine/096).
An account written as a quoted string (`custom "budget" "Expenses:Food" …`)
is the budget's account too, since Fava reads it so, and every check here
judges its text, with Beancount's escapes read, as it judges an unquoted
account; a string that spells no opened account or parent of one is refused
as unopened (w31-routine/450). A budget on the ledger's whole income or expense
root must be written so, since an account token has at least two parts:
`addLedgerEntries` given the account `Expenses` writes
`custom "budget" "Expenses" …`, by the ledger's own `name_income` and
`name_expenses`, and any other single word is refused (w23-routine/535). The writes
treat a budget's currency the same way, by the rule `bea add custom` applies
(w1/443): when every account opened at or under the budget's account names its
currencies and none is the budget's (`300.00 USDD` on an account opened for USD
only, or USD on one opened for EUR), the budget report, which never converts,
could only ever read 0 actual against it. The refusal names each limiting
`open`, where it is (`main.bean:3`, or the entry of the same call that opens
it), and the currencies it allows, with the remedy: budget in one of them, or
widen that open. An `open` in the same call counts, and a subtree with any
account opened without a currency list takes a budget in any currency
(w1/444). The currency is the one Beancount reads after the amount's number
expression, so `40 + 10 USD` and `(300) USD` are USD budgets and `50.00EUR`
is a EUR one (w31-routine/276). A budget dated on or after the `close` of its account,
and of every account under it, is refused the same way, by the rule `bea add
custom` applies (w1/467): Beancount refuses every posting to an account after
its `close`, so the budget would read 0 actual against its whole amount every
period. The refusal names each `close`, its date and where it is (`main.bean:9`,
or the entry of the same call that closes it), with the remedy: budget an
account still open on that date (the nearest are named), or open a new one
first. A parent stays budgetable while any account under it is open on that
date, a `close` in the same call counts, and an account closed by then allows
no currency for the check above (w1/468). The file writes do the same for a
budget they add: `createLedgerFiles`, `updateLedgerFiles` and REST
`PUT …/files/{path}` name it at its `file:line` among `newErrors`, and an `open`
in the written files counts as opened, with the currencies it names in place of
the `open` it rewrites, as a `close` in them does in place of the one it
rewrites. A
budget the written files already held never blocks, kept or moved to another
file, as an error the ledger already had never does (w31-routine/168). The reverse
counts too: a file write, `deleteLedgerFiles`, or REST `DELETE …/files/{path}`
that drops the only `open` of a budget's account (or of every account under
it) names that budget, in whichever file it stays, at its `file:line` among
`newErrors`, unless another loaded file still opens the account (w31-routine/169).
So do the entry writes: an `updateEntrySource` that edits that `open` into
another account or another directive, and a `deleteEntrySource` or
`deleteEntrySources` that removes it while the budget stays, are refused with
`VALIDATION_FAILED` naming the budget at its `file:line`, and preview as
`valid: false` with it in `newErrors`, unless `allowInvalid` records them;
REST and GraphQL do the same. An edit that keeps the `open` (another date,
more currencies) passes, as does deleting the budget with it (w31-routine/170).
So does `renameAccount` when it moves the last account under a budgeted parent
out from under it: renaming `Expenses:Food:Groceries`, the only account under
a budgeted `Expenses:Food`, to `Expenses:Groceries` is refused with
`VALIDATION_FAILED` naming the `Expenses:Food` budget at its `file:line`, and
previews as `valid: false` with it in `newErrors`, unless `allowInvalid`
records it; REST `POST …/rename-account` and GraphQL `renameLedgerAccount` do
the same. A budget on the renamed account or under it is renamed with it, so
renaming `Expenses:Food` itself, or a child while another stays under it,
passes, as does a budget that matched nothing before (w31-routine/437). The
rename rewrites no string, so a budget whose account is quoted stays on the old
name, and renaming that account is refused naming the budget the same way
(w31-routine/450).
`renameLedgerFile` cannot drop one: it moves a file's text unchanged, and a
rename that would take that file, or a file it includes, out of what the
ledger loads is refused unless `updateIncludes` rewrites the include lines in
the same commit; `moveEntrySources` refuses a `toPath` the ledger does not
load. `revertCommit` can: undoing the commit that added the only `open` a later
budget relies on, or the one that removed a budget whose `open` a later commit
dropped, leaves a budget no report matches. A revert never refuses for new
errors, so it commits and names that budget at its `file:line` among
`newErrors`, with `valid: false`, in the preview and the commit alike; REST
`POST …/revert-commit` and GraphQL `revertLedgerCommit` report the same
(w31-routine/171).
A budget that Fava 1.31 cannot read is one of the ledger's errors too. Its
values must be exactly an account or string, an interval and an amount. The
interval is `year`, `quarter`, `month`, `week` or `day` (each also with `-ly`,
in any case). `fiscal_year` is allowed only on a ledger whose `fiscal-year-end`
is not 12-31, and `fiscal_quarter` only when that year also starts on a month's
first day. Fava ignores any other budget. `checkLedger`, the errors resource
and REST and GraphQL `…/errors` list it with Fava's `Failed to parse budget
entry: …` (`Invalid interval for budget entry` for `"montly"` or `"biweekly"`,
``Expected `array` of length 3, got 4`` for a fourth value) at its `file:line`.
Every write that adds one, the text and file writes included, previews it as
`valid: false` among `newErrors` and is refused with `VALIDATION_FAILED` unless
`allowInvalid`. One the ledger already has never blocks a write
(w31-routine/449).

The tool uses the real entry writer, including file routing and the normal web
quota policy. A routed file nothing includes is included from `main.bean` in
the same commit, which creates the file when it is new, and the summary says so
(w23-routine/062, w31-routine/789). When a target file
ends inside an unpopped `pushtag` or `pushmeta` scope, appended entries are
isolated from it — stepping above trailing plain pushes, or popping the open
scopes before the batch and re-pushing them after — so added entries keep only
their own tags and metadata while the file's existing scopes and errors stay
intact (w31-routine/570). Every write result carries the write outcome first: a `summary`
of what was written and how many new bean-check errors it introduced, then
`wrote` (files touched), `entryHashes`, and `validation` (`errorsBefore`,
`errorsAfter`, `newErrors`) — learn about a broken ledger from the write
result itself instead of re-reading the errors resource. `addLedgerEntries`
and `appendLedgerText` return one hash per entry they committed, in request
order — what `getEntryContext`, `updateEntrySource` and `deleteEntrySource`
take — and REST and GraphQL return the same `entryHashes` (w23-routine/060). The
list is empty on a dry run, or when the hashes could not be resolved after
the commit; the write still stands. When bean-check cannot
run before or after the write, `validation` adds `checked: false` and
`checkError`, and the summary says the ledger is unverified instead of
claiming no new errors; the write itself still stands. A file write's preview
and its pre-commit gate read it the same way: when the ledger's current errors
cannot be read they cannot tell an error the write adds from one the ledger
already had, so both say `checked: false` (REST adds the same two fields to a
file write's answer) and the commit is not refused on it. A transaction with at
most one amount omitted is written elided; any other imbalance is refused with
`UNBALANCED`. Like `appendLedgerText`, it bean-checks the projected ledger
before committing: entries that would add new errors — a second `open` for an
account already open, a balance against an account never opened — are refused
with `VALIDATION_FAILED`, the message naming each new error (w0/m2).
`allowInvalid: true` records either deliberately. It is
distinct from raw file editing. REST and MCP impose no separate batch-size
limit beyond the shared ledger contract. Optional null fields are treated as
absent. Transaction metadata accepts string-valued objects on all three
surfaces. Ledger-side date, posting, and quota validation still applies.
With `dry_run: true` the tool runs every check the commit runs, then returns
what it would append — a `Would add …` message and the per-file entry text in
`preview` — without committing anything: no entries written, `entryHashes`
empty, and `wrote` naming at most the entry point the batch would newly
include. The `UNBALANCED` and `VALIDATION_FAILED` refusals above apply to the
commit only: a preview of the same entries succeeds and returns the errors in
`validation.newErrors` with `validation.valid: false`, so approve only a
preview whose `valid` is `true` before re-issuing it with `dry_run: false`
(w23-routine/219).

Writes to one ledger are made one at a time, in the order they arrive, whichever
surface they come from (w31-routine/787). So several calls sent at once, as
parallel tool calls are, get a commit each, and each is checked against the
ledger it lands on: two equal entries make two entries, and writes to different
files all land. A write waits at most 30 seconds for the ones ahead of it. What
it was based on must still hold when its turn comes: of two updates that carry
one file `sha`, and of two deletes of the copies of a duplicated entry, the
second is `CONFLICT` and writes nothing. A `git push` takes no turn. When one
reaches the ledger first and leaves the files of a write alone, the write is
made again, its checks included, up to 3 times; the `CONFLICT` after that says
that other writes reached the ledger first, and the same call can be sent again
as it is.

Two entry writes at once both land. `addLedgerEntries` and `appendLedgerText`
take no `sha`: when a `git push` lands between their read and their commit, they
re-read the files, run bean-check and the balance check again against what
landed, and commit on top of it, up to 3 attempts. An `UNBALANCED` or
`VALIDATION_FAILED` refusal therefore applies to the fresh content. Only when
every attempt loses is the call refused with `CONFLICT`: none of its directives
were committed, and the hint says to send the same call again, with the same
`requestId` if it carries one. REST and GraphQL behave the same (w31-routine/007).
`insertReceiptTransaction` and `importStagedBankTransactions` retry the same
way (w31-routine/433).

### When the answer to a write is lost

The ledger may not answer a write in time, the connection to it may drop, or it
may say itself that it does not know what became of a commit. The write may
then have been made, or may still be made. The call answers `SERVICE_UNAVAILABLE`
with `error.reasonCode: "WRITE_UNCONFIRMED"` (REST `error.metadata`, GraphQL
extensions), and its `hint` says what to do (w31-routine/791):

| Write                                                                                                | The same call again                                                                     |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| An entry write or `createLedger` with a `requestId`                                                  | Send it, with the same id: it returns the first result, or makes the write once.        |
| `addLedgerEntries`, `appendLedgerText`, `insertReceiptTransaction` without one                       | Adds the entries a second time. Wait two minutes, then look for them in the journal.    |
| An entry edit or delete without one, and `moveEntrySources`                                          | Applies to an identical entry too, where there is one. Read the entries first.          |
| A file write with a `sha`, a new file, a deleted file                                                | Send it: if the first one was made, it is refused and changes nothing.                  |
| An `old_string` edit, or a whole file without its `sha`                                              | Can apply the edit twice, or overwrite what was written since. Read the files first.    |
| `renameAccount`                                                                                      | Send it: if the first one was made, it moves the bank mappings left behind (see below). |
| `renameLedgerFile`, `revertCommit`, a ledger's settings, collaborators and deletion, and access keys | Send it: if the first one was made, it is refused, or changes nothing more.             |
| `importStagedBankTransactions`                                                                       | Send it: rows that the ledger has are refused by name.                                  |

When the ledger finds the commit in its history, the call succeeds instead and
names that `commit`. A file that is gone because a rename, a delete or an undo
worked is not reported as missing (w31-routine/793).

Bank mappings move after the answer to a `renameAccount`. Send the call again to
move them, except when `to` is under `from` (`Assets:Bank` to
`Assets:Bank:Main`): a second call would rename the new name too, so read the
accounts first. After an undo of an account rename, `renameAccount` back to the
restored name moves them.

A `SERVICE_UNAVAILABLE` from these tools without that `reasonCode` wrote
nothing: the ledger was not reached, or a read on the way failed.

### Retry-safe entry writes (`requestId`)

`addLedgerEntries`, `appendLedgerText`, `insertReceiptTransaction`,
`updateEntrySource`, `deleteEntrySource` and `deleteEntrySources` take an
optional `requestId` (1–200 characters), as do their REST and GraphQL twins and
the legacy `addEntries` (w3-routine/m61, w23-routine/549). `moveEntrySources`
does not. It copies ledger creation's contract (ADR026). Send a new id for each
write, and reuse it only to retry that write after a timeout or a dropped reply:

- Within 24 hours, the same id with the same request returns the first
  result without writing again, including its `validation` and `summary`.
- The same id with a different request is refused with `VALIDATION_FAILED`.
- A repeat while the first attempt is still writing is `CONFLICT`, with
  `error.requestInProgress: true` and `error.reasonCode: "REQUEST_IN_PROGRESS"`
  (REST `error.metadata`, GraphQL extensions). Wait a few seconds and send the
  same call with the same id.
- A write that is refused releases its id, so the retry runs again.
- A write whose answer was lost on the way (`SERVICE_UNAVAILABLE` with
  `reasonCode: "WRITE_UNCONFIRMED"`, or no reply) may have landed. The retry
  looks for its commit in the ledger's history first, under whatever was written
  since: when it is there, that result comes back and nothing is written, and
  otherwise the retry writes. It can be sent at once, since the first attempt and
  the retry cannot both commit (w23-routine/548).
- Without an id, nothing changes: the write is not deduplicated.

An edit or a delete needs the id most when the ledger holds two identical
entries. An `entry_hash` counts the identical entries before it, so once a
delete of the first has landed, the same hash names the second, and a plain
repeat deletes that one too. Under an id, every attempt means the entry the
hash named when the first was sent. If identical entries were added or removed
since, by anything but this write, the retry is `CONFLICT` and changes nothing:
read the entries again and send a new id. To delete both on purpose, name both
in one `deleteEntrySources`, or send two calls, each with its own id, the second
once the first has answered: sent at once, the second is `CONFLICT`.

Ids are scoped to the caller and the ledger. A dry run is never deduplicated
and records nothing, but it answers as its commit would, so a `valid: true`
preview never carries an id its commit would reject. It refuses an id outside
1–200 characters (w1/195), and an id already used for a different write,
including the other kind of entry write, with the same `VALIDATION_FAILED`. A
preview of the write its id already made does not project a second copy: it
says the commit returns the first result and writes nothing, with an empty
diff or preview (w31-routine/136). If the server's idempotency store is unreachable,
the write still goes ahead, unprotected, rather than failing, and a preview
runs as if the id were new. The dashboard and the mobile app send an id with
every entry they add, edit or delete.

### Legacy transaction insertion

The legacy entry tool left the MCP surface (compat-only exemption): agents
should use `addLedgerEntries`, and REST callers
`POST /api-gateway/v1/ledgers/{owner}/{name}/entries`. GraphQL `addEntries`
remains for older mobile builds: supply `entriesInput` with `type: "Transaction"`, date, flag, meta,
narration, payee, and postings containing account and amount strings. Legacy
metadata is required but ignored, including its filename; the writer still uses
ledger routing rules. Amounts such as `1,000.25 EUR` retain their historical
conversion. Other directive types are refused.

Optional `ledgerId` preserves the legacy order: explicit target, credential pin,
then the caller's first accessible ledger. This compatibility operation retains
that fallback rather than the modern tools' explicit-selection requirement.
Current target write authorization and normal web quotas still apply. The result
is `{data:"",success:true}`. No preview is offered.

# Beancount.io for Cline

Connect Cline to a hosted Beancount.io ledger through Streamable HTTP and OAuth.
Canonical registry identity: `io.beancount/beancount`.

## Current review and actual catalog — 2026-10-28 UTC

The existing issue3230 remains OPEN with zero comments/labels and no observed
maintainer feedback. An actual07:36UTC fetch of the tagged client's official
catalog returns200,203entries/149MCPservers (generatedSep18). Its SHA256 is
unchanged; all203entries contain zero canonical name/identity/endpoint/repository
matches. [Current evidence](./review-followup-20261028.json) keeps this feed
observation separate from the earlier native CLI/SDK/Agent acceptance and the
extension-rendering limits. No new native run, grant or submission is needed.
Next: actual reviewer feedback/catalog publication, otherwise manualOct31UTC;
then verify the advertised install path. Search/feed absence is not a rejection.

## Install and connect

1. In Cline 4.1.25, choose **Customize → MCP → Installed**. Choose **Add Remote
   Server**, or use **Edit Configuration** and merge the `mcpServers` entry from
   [`cline_mcp_settings.json`](./cline_mcp_settings.json) into your existing
   configuration. The URL uses Streamable HTTP; no local command or API key is
   needed. With **Add Remote Server**, open **Edit Configuration** afterwards and
   add `"oauthClient": { "clientId": "cline" }` to the entry: that is the client
   ID Cline signs in with. Keep `autoApprove` empty.
2. Use Cline's OAuth authentication action. Sign in to Beancount.io, check the
   requester/redirect identity on the consent page, and approve the intended
   ledger access. This client currently requests `openid offline_access
   ledger.read ledger.write ledger.admin`; the consent page selects a ledger
   but does not offer individual scope controls. Review that access before
   approving. For review, use only the dedicated QA account's synthetic ledger.
3. After the connection initializes, enumerate the live tools,
   then run a read against the known synthetic fixture. Use the [shared
   reviewer rehearsal](../../mcp-marketplaces.md#reviewer-rehearsal) to verify a
   known answer and one tool-supported `dry_run` preview without changing data.

For the official Cline CLI, run
`cline mcp add --transport streamableHttp beancount-io https://beancount.io/api-gateway/mcp`
without `--yes`. In its wizard, choose Remote HTTP and OAuth, enter `cline` as the
client ID and leave the client secret empty. If the server answers
`invalid_client`, its deployment predates the fixed ID: leave the ID empty there.
Checked with CLI 3.0.77 on 2026-12-23
([versions](../../mcp.md#client-versions-checked)). Complete the browser consent above. A name
already installed must be managed through the existing entry; adding it again
does not renew its authorization. When running a model session, explicitly use
`--auto-approve false`; Cline CLI otherwise defaults to automatic approval.

The extension's setup controls and URL-only configuration were checked on
2026-10-21 UTC. On 2026-10-24 UTC the official CLI completed OAuth, and its
public native SDK using the same isolated OAuth settings discovered44tools,
queried the synthetic fixture and passed one unchanged-state dry-run preview.
See [the dated native evidence](./native-rehearsal-20261024.md) for exact client
versions, results and limits. This does not claim a fresh authenticated
VS Code extension journey or resource enumeration through the SDK.
The [current client documentation](https://docs.cline.bot/mcp/mcp-overview) covers
MCP management.
The [MCP guide](../../mcp.md) explains scopes, credential boundaries, capabilities
and existing host evidence. Every user signs in separately. Never put a reviewer
password or token in a README, issue or directory listing, and do not enable
automatic approval of accounting writes.

## Submission preparation — 2026-10-21 UTC

[Current Cline requirements](https://github.com/cline/mcp-marketplace#how-to-submit-your-mcp-server) and its [issue template](https://github.com/cline/mcp-marketplace/blob/main/.github/ISSUE_TEMPLATE/mcp-server-submission.yml) accept a hosted server submission and require install testing from README/llms-install instructions plus a 400×400 PNG.
`logo-400.png` is a deterministic resize of the canonical public
`https://beancount.io/lgasset/logo.png` (256×256), without changing its design.
`submission.md` follows the current fields but deliberately leaves the required
installation/stability confirmations unchecked.

The public submission-issue search found no Beancount match. The exact public
catalog feed used by the tagged extension also has no match, as recorded below;
the blank native Marketplace panel does not prove what rendered there.
In VS Code 1.135.0, the signed official Cline 4.1.25
extension accepted this configuration and displayed **Authenticate**. The
official `cline@3.0.73` CLI independently completed discovery and dynamic client
registration, printed its authorization URL, and reached the real consent
page through a loopback callback. The dedicated QA browser session and intended
synthetic ledger are now available. No access grant was approved; the callback
expired while approval remained pending. Complete a fresh authorization,
authenticated discovery, known query, unchanged-state preview and real catalog
check before checking the template's claims or sending the issue. No issue,
live listing or successful Cline OAuth journey is represented by these files.

For isolated operator testing, note that a VS Code profile alone does not isolate
Cline state: this extension opened `~/.cline/data/settings/cline_mcp_settings.json`.
Back up and merge existing settings rather than replacing them. The rehearsal's
temporary extension entry was removed and the original file restored. CLI
testing used separate `CLINE_DIR`, `CLINE_DATA_DIR` and
`CLINE_MCP_SETTINGS_PATH` paths, with auto-update disabled. CLI 3.0.73 has no
supported per-server OAuth scope override. Any later model-driven rehearsal
must explicitly disable its default automatic tool approval.

## Native catalog feed control — 2026-10-21 UTC

Cline 4.1.25's [tagged marketplace helper](https://github.com/cline/cline/blob/01b8a9724da905423e636396d7fb4acdf47796bb/apps/vscode/src/core/controller/marketplace/marketplace-helpers.ts#L50)
uses the public [catalog feed](https://cline.github.io/marketplace/catalog.json).
At 07:26 UTC that exact feed returns HTTP 200 and 203 entries, including 149
MCP servers; its generation timestamp is 2026-09-18T20:15:28.359Z. Searching
every entry finds zero matches for `beancount`, `io.beancount/beancount`, the
canonical hosted endpoint or `bex-co/beancount-io`. Response SHA-256 is
`187ebe2b130e25f261a805cc5930a19e275ece2c34ab21bd9df966a566b9848c`.

This establishes the observed public feed's deduplication result, separately
from the native Marketplace panel, which appeared blank. It does not diagnose
that UI discrepancy or prove enterprise-filtered rendering. Native setup and
catalog preparation do not satisfy the unchecked authenticated installation,
query, preview or stability claims; no issue or listing was submitted.

## Renewed isolated CLI installation — 2026-10-22 UTC

The existing official Cline CLI reports3.0.73. In separate `CLINE_DIR`,
`CLINE_DATA_DIR` and `CLINE_MCP_SETTINGS_PATH` locations, its native
`mcp add <name> <url> --transport streamable-http --yes --json` command returns
exit0, status `installed` and no warnings for the canonical MCP endpoint.
Auto-update is disabled with `CLINE_NO_AUTO_UPDATE=1`; the task process does not
inherit model credentials. The original user settings checksum is unchanged.

Readback verifies exactly one task server. This CLI's managed settings nest
`type: streamableHttp` and `url` under a `transport` object; this is distinct
from the extension configuration above. Use the CLI's own installation command
for CLI-managed settings. The resulting task entry has only transport metadata,
with no credential fields. An initial generic evidence reader inspected flat
extension fields; the retained corrected record reads the actual nested shape.

This preparation does not approve OAuth, invoke a model, discover authenticated
tools or run a ledger query/preview. Browser control was unavailable in this
snapshot; the later native Hub observation below records its restoration. Complete
fresh native OAuth with the separately approved synthetic-ledger grant before
making authenticated-install or stability claims. The task settings remain
isolated and ready; existing user and Cursor configuration are untouched.

## Native Hub catalog observation — 2026-10-22 UTC

The official CLI 3.0.73 starts its supported `hub dashboard --no-open` with
the task's isolated config/data, workspace and credential-free MCP settings.
The real browser interface displays Hub version 0.0.95. Its Installed panel
shows the one enabled Streamable HTTP entry at the canonical hosted URL and
the task-owned settings path. The Marketplace view reports 149 MCP entries;
typing `beancount` in its actual name filter returns zero Marketplace matches,
while the installed task entry remains visible.

This is native Hub rendering and name-filter evidence. It does not replace the
earlier blank VS Code extension observation, prove another effective catalog,
or establish an authenticated connection. The inspected Installed view exposes
configuration/removal controls; the Tools view configures built-in/plugin tools.
Neither inspected view exposes MCP authentication or manual MCP execution.
No provider credentials are inherited, model session launched, access grant
approved or accounting query/preview performed. Any later model-assisted CLI
rehearsal must use its documented `--auto-approve false` option.

The prior browser-connection limitation is cleared for this observation. OAuth,
authenticated discovery/query/preview and the actual submission/review gates
remain open. The raw DOM and the rendered filter screenshot
were local scratch and are not kept in the repository.

## Native OAuth wizard preparation — 2026-10-22 UTC

The supported CLI 3.0.73 `mcp add --transport streamableHttp` command, without
`--yes`, opens an interactive wizard. Reusing an installed name stops at an
explicit duplicate-name validation; it does not refresh that entry. A new,
fully isolated task profile completes the name, Remote HTTP and canonical URL
fields, selects OAuth and leaves the client ID empty for dynamic registration.
The actual request reaches Beancount.io's consent page without any provider
credentials or model call.

The page identifies Cline, a loopback callback at `127.0.0.1:1456`, and the
requested `openid offline_access ledger.read ledger.write ledger.admin` scopes.
Only the synthetic QA ledger is selected; all-ledger access is unselected.
Approval remains pending under the browser's action-time confirmation rule.
The CLI says approved tokens will be saved in the isolated MCP settings.
No grant is approved, no callback completes and no authenticated query or
preview is claimed. The existing user settings, earlier Hub profile and
retained Cursor grant are untouched. The ignored native evidence directory
preserves the wizard transcript and prepared-consent screenshot.

The listener later times out with “Timed out waiting for MCP OAuth authorization
callback.” The CLI leaves the task entry saved and names “Authorize OAuth” as
its retry action. After the exact grant is approved, start a fresh native
authorization request and inspect its consent; the expired listener/page is not
a working callback. No unchanged-scope retry is started while approval is pending.

## Fresh isolated wizard and model-free execution path — 2026-10-23 UTC

The existing official CLI 3.0.73 starts a fresh native MCP add wizard with
explicit task-local CLINE_DIR, CLINE_DATA_DIR and CLINE_MCP_SETTINGS_PATH,
plus separate task-local provider/global settings. Its process environment
excludes model credentials, auto-update is disabled and HOME is unchanged.
The explicit settings variables matter: the CLI's MCP subcommands return before
its later generic data-directory/provider runtime initialization.

The real wizard registers dynamically, saves the URL-only task server and
reaches Cline consent with a local callback. Only the synthetic QA ledger is
selected. Default scope is identity, offline access, ledger read/write and
ledger administration. The exact new-access decision is pending, so no token,
query, preview, stability assertion or issue submission is established.

The installed public @cline/sdk exports InMemoryMcpManager,
createDefaultMcpServerClientFactory, resolveMcpServerRegistration and the OAuth
helpers. The manager can connect, listTools and callTool through its real native
HTTP client with the same task-local settingsPath used by the wizard. This
supports model-free post-authorization verification without copying provider
or Codex credentials. CLI and SDK use the same public core OAuth settings
implementation. Tools enumeration is supported by this manager; resource
enumeration must not be inferred from it. Actual authorized accounting checks
remain pending, and prior observations retain their dates and limits.

Primary implementation references: the [CLI's early MCP return](https://github.com/cline/cline/blob/cli-v3.0.73/apps/cli/src/main.ts#L682),
[explicit settings-path precedence](https://github.com/cline/cline/blob/c718573538d76310f464541617ab665108a6c999/sdk/packages/shared/src/storage/paths.ts#L431),
[public MCP exports](https://github.com/cline/cline/blob/c718573538d76310f464541617ab665108a6c999/sdk/packages/core/src/index.ts#L320),
and [native manager](https://github.com/cline/cline/blob/c718573538d76310f464541617ab665108a6c999/sdk/packages/core/src/extensions/mcp/manager.ts#L144).

## Submitted — 2026-10-24 UTC

[Actual submission issue #3230](https://github.com/cline/mcp-marketplace/issues/3230)
is open, created2026-10-24T01:43:48Z by the publisher, with zero comments at creation.
The [public-safe receipt](./submission-receipt.json) and
[actual native rehearsal](./native-rehearsal-20261024.md) supersede the dated
preparation gates above: approved native OAuth,44-tool discovery, known query,
one unchanged-state preview and an actual Agent read-only session now succeed.
The submitted body describes the operator/CLI/SDK/Agent stages explicitly.
Original historical observations retain their dates and limits.

The initial attempt to apply the template's label was rejected for label
permissions and created no issue; an empty duplicate search preceded normal
issue creation without labels. No label or repository permission was changed.
Review acceptance and public Marketplace availability remain unverified. Follow
this existing issue and the real catalog rather than submitting another entry.

## Existing submission review — 2026-10-26T06:30:21Z

A fresh read of the SAME issue3230 is OPEN, with zero comments and no closure;
its last upstream update remains2026-10-24T01:43:48Z. No maintainer feedback or
publication is observed. [Dated review readback](../directories/review-followup-20261026.json)
is a receipt-status check only; the earlier native evidence retains its own
date and limits. Follow this existing issue on real feedback/publication or the
recorded2026-10-27UTC manual date. No duplicate issue or reminder was sent.

A final existing-record read at **2026-10-26T08:09:42Z** retains the same open,
unclosed issue state and no new maintainer feedback. The exact review,
comment and check counts are in the [latest readback](../directories/review-followup-20261026.json).
No new native test, publication, message or submission is inferred.

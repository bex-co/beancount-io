# API parity implementation contract

The accepted target is the 2026-09-06 operation inventory in
[`parity-baseline.json`](../src/server/api/__tests__/fixtures/parity-baseline.json).
It freezes all 144 operation IDs, their canonical authorization actions and
operational classes, existing bindings, and eligible surfaces independently of
the mutable registry. There are 105 eligible GraphQL operations, 111 REST
operations, and 107 MCP operations. Initial missing bindings are 0, 53, and 63.

The [milestone coverage map](../../../.pm/w1/done/m10/COVERAGE.md) assigns the missing
families. Backend tests do not import the board, which can move when archived.
`parity-baseline.test.ts` rejects removed operations, changed authorization or
operational classes, lost client bindings, and unapproved eligibility changes. The existing
surface-parity test tracks the still-unimplemented bindings; its nonzero counts
must drop only as real adapters land. Passing either test is not a declaration
of complete behavioral parity.

## Preserved authority

The current `AuthorizationService` action catalog is the authority, rather than
old exemption prose or the operation's rate-limit class. In particular:

- `user.delete` accepts a browser session, or an OAuth credential holding
  `ledger.admin` with no ledger pin (what the Beancount app's sign-in always
  holds), and checks the exact-self user lifecycle relationship. It does not
  require a native OAuth client ID; API keys and CLI sign-ins are refused. MCP
  withholds it by directory policy.
  No credential-policy expansion is required to close this row.
- User profile updates/search, follow/unfollow, billing, and authentication
  ceremonies retain their existing credential exclusions, apart from the app's
  billing reads under [Plan limits and store billing](#plan-limits-and-store-billing-adr-001).
- API-key minting requires admin capability, a paid plan, and scope and
  ledger-pin narrowing. An API key cannot mint a successor. A key is pinned
  only to a ledger its minter can read: a ledger that does not exist and one
  private to others both refuse with the concealed `NOT_FOUND` "Ledger not
  found" that reads give, so minting never confirms a ledger exists
  (w31-routine/444). Listing and revoking keys need an account-wide
  credential: a ledger-pinned one is refused 403 on REST and GraphQL. API-key
  management is not on MCP at all (exception 9).
- A CLI sign-in (`bea cloud login`) is a session for ledger work, not for the
  account. On REST and GraphQL alike it is refused 403 when it adds an SSH key,
  deletes the account, acts on billing or changes the profile, and the refusal
  points to a browser. A key it creates may hold only `ledger.read` and
  `ledger.write` and must expire within 91 days: `bea cloud git setup` asks for
  90 on its own clock. Listing and removing keys stay open to it, because
  `bea cloud logout` revokes the key `bea` made.
- Ledger and bank calls select a target, then the protected service checks current
  relationships and the credential pin. Target selection never grants authority.
- The public social reads `getUserProfile`, `getUserRepositories` and
  `getUserStarredRepos` add the caller's private ledgers, activity and stars to
  their own profile only for an account-wide credential with `ledger.read` (or a
  scope that implies it). A credential pinned to one ledger reads every profile,
  its owner's included, as the public view on REST, GraphQL and MCP, for the
  reason it may not read the account feed below (w31-routine/447). So does one
  with no ledger scope.

OAuth audiences remain resource-specific: application API tokens target
`{issuer}/v1`; MCP tokens target `{issuer}/api-gateway/mcp`. API keys can use both
surfaces. Permission parity means the same authorized domain action and current
relationships, not accepting an access token at the wrong resource.

## Account feed OAuth policy expansion (2026-09-30)

`Query.getFeed` previously required a browser session, preventing the native
OAuth app from loading its activity feed. `user.social.feed.read` now accepts
sessions and OAuth with `ledger.read`, still requiring the exact-self user
relationship. API keys remain forbidden. A ledger-pinned credential is rejected
because the merged feed includes account-wide ledger activity. This applies even
to source-filtered requests; a filter does not change the credential policy.
Follow/unfollow retain their session-only policy.

The same service is reachable via `GET /api-gateway/v1/account/feed` and MCP
resource `beancount://account/feed{?offset,limit,source,locale}`. Defaults are
`offset=0`, `limit=10`, and the profile locale (then English). `source` accepts
BLOG, CHANGELOG, or LEDGER_RSS case-insensitively; omitted/empty merges sources.
All return `{items, total, hasMore}`. The frozen baseline remains unchanged;
its guard explicitly permits only this operation's eligibility expansion while
retaining its existing action, class, and GraphQL binding. Adapter contract tests
cover the new policy and the zero-gap check covers all three bindings.

## Named structural exceptions

These are the deliberate, frozen exceptions the parity contract carries. They
are recorded here independently of any counter, so closeout can audit them and
none can dissolve into stale exemption prose:

1. **Legacy first-ledger fallback.** `Mutation.addEntries`, `Query.ledgerMeta`,
   and `Query.journalEntries` preserve their historical explicit-target →
   credential-pin → first-accessible-ledger resolution on GraphQL, the one
   surface that still carries them (their REST routes were withdrawn on
   2026-12-28, w5/m20, and their MCP twins in w2/m27). This
   fallback is a compatibility contract only; modern MCP tools never guess a
   ledger — an unpinned credential must select one.
2. **Anonymous denials say "authenticate."** A denied anonymous principal
   receives 401, not 403, on every surface — `authorizeOrThrow`'s deliberate
   mapping. Public-ledger reads that the PDP authorizes anonymously succeed
   without a credential.
3. **Blank API-key ledger scope means inherit.** The one normalization lives in
   `ApiKeyService` (never stored as `""`); transports pass blanks through
   rather than adding a second boundary rule that could drift.
4. **Concealed temp-asset denials.** Operations composing a temp-asset
   ownership relationship (`parseFile`, `parseReceipt`,
   `insertReceiptTransaction`, temp-asset download) conceal relationship
   denials as not-found; credential and ledger-relationship failures stay 403.
5. **Assisted parses keep read-capability ceilings.** File/receipt parsing and
   temp-upload creation permit read-capability credentials by existing policy,
   despite their write-class transport budgets; the operation class is
   rate-limit metadata, not a credential grant.
6. **`user.delete` needs an account-wide admin credential.** Browser sessions,
   and OAuth credentials holding `ledger.admin` with no ledger pin, may delete
   the exact-self account; API keys and CLI sign-ins may not. No native-client
   requirement exists.
7. **Raw-byte and browser-ceremony exclusions.** Archive bytes have no GraphQL
   twin (bytes, not fields); login/OTP/billing/Plaid-Link ceremonies stay on
   their browser surfaces with written reasons in the op-class table.
   Email sign-in recovery follows this existing ceremony policy:
   `requestSignInRecovery` returns only a delivery acknowledgement, while
   `signInWithEmailCode` consumes an email-only ownership challenge and code
   plus the correct password, then issues the first-party session cookie.
   Both are anonymous GraphQL mutations; REST and MCP do not mint these
   browser-session credentials. Recovery retains source request quotas and
   cannot use the public enqueue receipt as its secret challenge. An optional
   validated local `returnTo` survives the emailed link as the dashboard's
   `next` parameter, including its query and fragment; email, code and password
   are never added to that link.
8. **Token introspection is not an MCP tool.** `credentials.introspect`
   (ADR 0017, w3-routine/m44) reaches GraphQL and REST; its `mcpExempt` records why it
   stops there. The caller is a token _validator_ — a gateway, a proxy, an
   agent runtime's auth layer — deciding whether to admit a request it is
   holding. An MCP client is the thing being validated, not the thing
   validating, and it already learns its credential is dead from the next
   call's 401. Spending the deliberately-small tool budget (ADR 0008 D5) on a
   question no agent's ledger work asks would cost selection accuracy for the
   tools that do. This is a **shape** exception; since exception 9, credentials
   are also withheld from MCP by directory policy.
9. **Directory policy withholds some operations from MCP.** On 2026-10-09 the
   owner ranked a listing in Claude's and ChatGPT's connector directories above
   reach, so an operation either directory's published rules would refuse left
   MCP ([ADR 019 amendment](../../../docs/adrs/ADR019-backend-v2-mcp-host-compatibility.md#amendments),
   w1/m36). A row is withheld when its `mcpExempt` is one of the four
   `directory*` reasons in `op-class.ts`, each quoting the rule;
   `isWithheldFromMcp` reads that, and `isReachableOn` uses it to take the row
   out of MCP's parity target rather than count it as a gap. GraphQL and REST
   keep the operation. Withheld so far:
   API-key management (`apikeys.*`), SSH-key management (`Query.listPublicKeys`,
   `Query.getPublicKey`, `Mutation.createPublicKey`, `Mutation.deletePublicKey`),
   account deletion (`Mutation.deleteAccount`), and plan tiers and usage
   (`Query.allTierQuotas`, `Query.aiCfoUsage`). `parity-baseline.test.ts` names
   the same ten verbs as the only rows whose frozen MCP eligibility may narrow.
   Three verbs stay on MCP without their plan fields under the same plan rule:
   the `userProfile` resource (`Query.userProfile`) leaves out `tier`, `limits`,
   and `hasEverSubscribed` (w31-routine/388; `profile-parity.test.ts` compares
   the MCP read with the REST profile minus those three fields), the
   `ledgerSize` resource (`Query.getLedgerSize`) leaves out `maxRepoSizeKb`
   (w31-routine/512; `ledger-size-parity.test.ts` compares the MCP read with
   `{ bytes, sha }` while REST and GraphQL keep `maxRepoSizeKb`), and the
   `featureFlags` resource (`Query.featureFlags`) leaves out the store purchase
   switches `appStorePurchase` and `googlePlayPurchase` (w31-routine/649;
   `configuration-parity.test.ts` pins MCP to the other three flags while REST
   and GraphQL keep all five). Each row's `mcpExempt` entry records the
   field-level exception.

## Target selection

Ledger tools accept an optional `ledger` argument using `owner/name`:

| Credential | Argument         | Result                                          |
| ---------- | ---------------- | ----------------------------------------------- |
| Pinned     | Omitted          | Use the pin.                                    |
| Pinned     | Same ledger      | Use that ledger.                                |
| Pinned     | Different ledger | Refuse before domain work.                      |
| Unpinned   | Explicit ledger  | Authorize the selected ledger in the service.   |
| Unpinned   | Omitted          | Ask the client to select a ledger; never guess. |

Resource URIs select the ledger using their owner/name components. Discovery and
account-scoped operations do not require a fabricated ledger ID. MCP remains
stateless and resolves identity for each HTTP request. Existing pinned clients
continue to work. Account-wide OAuth grants require explicit user consent.

A pin identifies its ledger by repository ID, not by the name it was granted
with. Each request resolves the ID to the ledger's current `owner/name`, so
renaming `personal` to `personal-2025` keeps a pinned API key or OAuth token
working under the new name on every surface, and the pin's listings and refusals
show that name. A ledger-pinned credential follows its ledger through a rename
only while its holder can still read the ledger; once they cannot, it is refused
and never shown the new name: 401 on REST and GraphQL, MCP's credential refusal,
`active: false` on introspection and `invalid_grant` on an OAuth refresh. The
check runs only when the current name differs from the one the credential was
granted with. The key list follows a rename only while the caller can still
read the ledger; otherwise it shows the name the key was minted with. A new ledger that takes the old name does not inherit the pin,
and a pin whose repository was deleted is refused. Deleting a ledger, or its
owner's account, also ends the credentials pinned to it, whoever holds them: API
keys are revoked at once and list as revoked, and OAuth grants go with their
refresh tokens. Removing a collaborator, or their leaving, revokes the API keys
and OAuth grants they hold pinned to that ledger; adding them back restores none
of them. A pin created before IDs were
recorded (a key without `ledger_scope_repo_id`, a token without `ledger_repo_id`)
binds to the repository its name resolves to the first time it is used.

Ledger targets are validated before repository lookups on REST, GraphQL, and
MCP. A ledger name contains 1–100 lowercase ASCII letters, digits, underscores,
or hyphens. Owners retain existing case and may also contain dots, but cannot
be `.` or `..`. Encoded separators, query/fragment delimiters, whitespace, and
extra path segments are rejected rather than decoded into another repository.
REST reports its schema-validation error; GraphQL and MCP report bad input.
A literal dot segment that the MCP SDK normalizes into an unmatched resource
URI is rejected as not found before any repository lookup.

Public-client selection requires an explicit boolean `private: false` from
the repository source. Missing or non-boolean visibility never grants anonymous
access. Metadata permission checks also require a positive integer repository
ID and boolean visibility before granting owner, collaborator, or public access;
a malformed successful response is denied across REST, GraphQL, and MCP.

Authenticated ledger content reads conceal missing or inaccessible ledgers with `NOT_FOUND`
and `Ledger not found` (HTTP 404 on REST), matching administration and
collaborator operations. This includes metadata, reports, journals, accounts,
files, repository history, BQL, archives, and pull-request reads. Credential
scope and ledger-pin denials remain forbidden; unavailable authorization
sources remain service-unavailable errors. Denied anonymous reads keep their
authentication-required response. No relationship grant changes.

Administration and collaborator operations (`updateLedger`, `deleteLedger`,
listing, reading, setting and removing collaborators) conceal a denial only from
a caller who cannot read the ledger. One who can — a public ledger's reader, a
read collaborator — gets `FORBIDDEN` naming the authority it lacks, such as
"Managing collaborators on alice/main requires admin access to it", because
"Ledger not found" about a ledger it just read hides nothing and misleads it
(w23-routine/069). Leaving keeps its own refusals (w23-routine/063).

Content writes follow the same rule (w1/194): writing files or entries
(which covers `appendLedgerText`, the entry-source edits, `moveEntrySources`,
`renameLedgerFile`, `renameAccount`, `revertCommit` and `refreshManagedPrices`), opening, merging and rejecting pull requests,
starring a ledger, and listing its bank connections. A caller who cannot see
the ledger — it does not exist, or it is private to others — gets the
concealed `NOT_FOUND` "Ledger not found" its reads give, not `FORBIDDEN`. A
reader who cannot write gets `FORBIDDEN` naming the authority it lacks, such
as "Changing the files of alice/main requires write access to it". A
credential whose scope or ledger pin does not allow the write is refused as
`FORBIDDEN` before any relationship is checked, so a read-only key never
learns whether a ledger exists.

`unknown-ledger-matrix.test.ts` walks every ledger-scoped authorization action
with a caller who cannot see the ledger and fails when one answers anything but
`NOT_FOUND` "Ledger not found"; the only documented differences are
account-scoped actions (`ledger.catalog.read`, `ledger.create`) and a
non-member leaving (w23-routine/063). REST, GraphQL and MCP all authorize through that
one service, so the answer is the same on each.

The catalog lists share one page bound on every surface (w1/205): `page` is a
positive integer and `limit` is 1–100 on the account catalog, the owned-ledgers
list and search; `limit=0`, `limit=1000` and `page=-1` are `BAD_USER_INPUT`.

## Explicit file-write byte limits

GraphQL `createLedgerFile` and `updateLedgerFile`, REST `PUT …/files/{path}`,
and MCP `createLedgerFiles`/`updateLedgerFiles` share a **1 MiB (1,048,576 bytes) per-file limit**.
GraphQL content is base64, so the workflow counts decoded bytes (including
binary files); REST and MCP accept text, so the repository service counts UTF-8
bytes. MCP `update` checks the entire resulting file after replacement, not
only `new_string`. Dry runs enforce the same limit. Authorization precedes
size validation, and an over-limit batch changes no files and reports
`BAD_USER_INPUT` before any file commit.

The refusal names the file (`qa/big.bean: file content must be at most 1 MiB
…`), and an amount past the engine's 28 significant digits names the file and
the line it sits on in the text as written (`qa/b.bean:2: amount … has more than
28 significant digits`), so a batch writer knows which file to fix, as every
other batch refusal says (w31-routine/438). REST and GraphQL report the field as
`content`, the argument that carries the text; MCP's envelope carries no field.

The gateway independently caps the complete JSON request at **2 MiB**. This
allows one normally encoded 1 MiB base64 file plus its envelope. JSON escaping,
metadata and batch items also consume that allowance; the per-file limit does
not promise that every possible escaped representation or batch fits. Form
requests retain their 56 KiB cap, and OAuth provider core routes retain their
own parser. Existing parser refusals keep their transport-specific HTTP/MCP
error envelopes.

This is an explicit complete-file-write limit. Existing larger files remain
readable and downloadable. Internal generated directive merges use a narrow
generated-file writer, unavailable on the ordinary transport service contract;
it retains authorization, safe-path checks and repository commit behavior
without imposing the upload cap on the merged ledger file. No caller-supplied
flag can select that writer.

## Plan limits and store billing (ADR 001)

A refusal from a limit a plan sets says whose plan it is. `limitOwner` is
`REQUESTER` for the caller's own plan and `LEDGER_OWNER` for the ledger owner's.
REST returns it in `error.metadata`, GraphQL in its extensions and MCP in
`error.limitOwner`, on `RESOURCE_LIMIT_REACHED` and on the AI allowance's
`RATE_LIMITED`. REST and GraphQL also name the `tier` when it is known; MCP does
not, because plan wording stays off it (ADR 019). A limit no plan sets has no
owner. The default sentence no longer tells anyone to upgrade, so a client
branches on the field. `limit-owner-surfaces.test.ts` reads the same refusal
through each surface.

Store billing adds no parity row. `subscriptionStatus.billing`, which says who
bills the plan, and the `BILLED_BY_STORE` refusal (409) on the Stripe plan
actions stay on the GraphQL billing ceremony under exception 7. The refusal is
the service's, so a future adapter inherits it.

The native app holds an OAuth token rather than a browser session, so
`user.billing.status.read`, `user.billing.store_identity.read` and
`user.billing.store_purchase.confirm` accept tokens from the first-party
`beancount-mobile` client as well as sessions (2026-11-01; the confirm action
2026-12-10). No other OAuth client and no API key reaches them, and every Stripe
action stays session-only. A credential only the app holds delegates nothing to
a third party, so `authorizationActionAcceptsDelegatedCredential` is false for
all three and their eligibility in the frozen baseline does not change.
`Query.storeBillingIdentity` and `Mutation.confirmStorePurchase` are
GraphQL-only because store purchase evidence exists only inside the app.

## Write previews (w23-routine/m21)

Behavioral parity for `dry_run`/`dryRun` is one rule on all three surfaces: a
preview of a write that adds bean-check errors succeeds and reports them in
`newErrors` with `valid: false`; only the commit is refused. The rule, the
tools it covers, and the summary-only previews are in the
[preview rule](mcp.md#the-preview-rule). `write-preview-matrix.test.ts`
registers every tool with a preview flag and the parity test that proves it.
A projection tool also has a case in `preview-commit-differential.test.ts`
(w23-routine/m39), which runs the write on two identical ledgers, once as a dry run and
once as a commit, and compares the verdicts, or a written reason in the
registry for why the harness cannot run it. MCP's `renameLedgerFile` is one of
them: its preview projects the move, and the moved file's errors are not new
for having a new path (w1/236). The workflow computes the verdict for a file
rename and for a revert, so REST (`errorsBefore`, `errorsAfter`, `newErrors`,
`valid`, and `checked`/`checkError` when bean-check could not run, flat),
GraphQL (the same fields) and MCP (nested under `validation`) all carry it
(w23-routine/233); no surface refuses a file rename or a revert for new errors, and the
registry records that exception. An account rename is not one of them: its
commit is refused for new errors unless `allowInvalid` (w1/m43). A file
write's pre-commit gate reads an unreadable baseline the same way:
`checked: false`, nothing refused on it.

## The commit a write made, and undoing it (w23-routine/m42)

Every write that makes a commit returns its sha as `commit` on REST, GraphQL
and MCP: the file writes, `appendLedgerText`, `renameLedgerFile`, `renameAccount`,
bulk entries, the entry-source edits, deletes and moves, receipt insertion and
`revertCommit`. A
preview has none, and a write that landed but lost its answer names none rather
than a wrong sha. `revertCommit` (REST `POST …/revert-commit`, GraphQL
`revertLedgerCommit`) sets each file a commit touched back to its parent's
contents as one new commit, previews with `dry_run`/`dryRun`, and refuses with
`CONFLICT` when a later commit changed any of those files. That refusal's hint,
and a root or merge commit's, name each surface's own read, file writes and
commit list rather than one surface's tools (w31-routine/407), and so does an unknown
commit's (w31-routine/408). The three surfaces
agree on the preview, the commit, the conflict, an unknown commit, a root
commit, a credential that may not write, and a budget the undo strands, which
each names at its `file:line` without refusing (w31-routine/171): `revert-commit-parity.test.ts`
runs the real workflow over a repository with a commit history
(`fake-ledger.ts`) through each surface. The `commit` field is asserted on the
ledger service's `change-files` and entries and slice endpoints, and on each
surface's twin in `structured-entry-parity.test.ts`,
`source-slice-parity.test.ts` and `receipt-insert-parity.test.ts`.
`id-handoff-matrix.test.ts` registers `revertCommit.sha` against the results
that return it. The user-facing recipe is [Undo a change](mcp.md#undo-a-change).

## Directive metadata and unchanged edits (w23-routine/m43)

`addLedgerEntries` and its REST and GraphQL twins take string-valued `meta` on
every typed directive but a budget (`open`, `close`, `commodity`, `price`,
`balance`, `note`, `event`, `document`, `pad` and the transaction), with one
description on each surface (`DIRECTIVE_META_DESCRIPTION`). A value that is not
a string and a key the parser reserves are refused before anything is written.
`directive meta via %s` in `structured-entry-parity.test.ts` drives each type
through REST, GraphQL and MCP; `entry-build.test.ts` and `entry-tokens.test.ts`
in the ledger package pin the rendering and the key check per type; and
`scripts/journal-round-trip.ts`, run by `yarn verify:rustledger` against the
live engine, feeds the journal's JSON for every directive type back through
the renderer and requires the second journal to equal the first, so a type that
loses its metadata fails by name. `updateEntrySource` with the entry's own text
returns `unchanged: true`, no `commit` and no written file on every surface
(`unchanged entry edit via %s` in `source-slice-parity.test.ts`).

## Argument limits (w23-routine/m22, w23-routine/m23)

One boundary guard refuses the same hostile argument values on all three
surfaces, before a schema or a service sees them: U+0000, an unpaired
surrogate, an oversize string, a long array and deep nesting, each as
`BAD_USER_INPUT` naming the parameter, and an array member by its index
(`entries.2.entry.content`, w31-routine/420). The figures are in
[argument limits](mcp.md#argument-limits); `mcp-hostile-values.test.ts`
derives the MCP cases from the tool schemas and `nul-boundary.test.ts` covers
REST and GraphQL.

A URI whose percent-encoding does not decode — a bare `%ZZ`, a truncated
UTF-8 sequence — is refused the same way on REST and MCP: `BAD_USER_INPUT`
"Invalid URI encoding in request path", "… in query parameter `<name>`" (REST)
or "… in resource parameter `<name>`" (MCP), with a hint to percent-encode as
UTF-8 (w1/201). The frameworks would otherwise keep an invalid `%XX` literally
and read invalid UTF-8 as U+FFFD, handing the service a different value.
GraphQL arguments travel in the JSON body and have no URI encoding.
`rest-query-strictness.test.ts` covers every REST GET, and
`mcp-resources.test.ts` every template that reads a query.

A REST route accepts only the query and body keys it declares, as MCP and
GraphQL accept only their declared arguments (w1/218). A route that declares
no query or no body refuses any key there with `VALIDATION_FAILED`, so
`?dry_run=true` on a route that reads the preview flag from its body is
refused, not dropped and committed; so is a body `dryRun` on a bank write,
which reads it from the query. `accounts` still answers every account for a
`status` it does not know, and `feature-flags` still ignores `userId`; only
their unknown keys are refused. `undeclared-request-parts.test.ts` checks
every v1 route.

A v1 refusal made before any route runs uses the same JSON envelope
(w1/222):

- an unknown path is 404 `NOT_FOUND`;
- a wrong method is 405, with `Allow` kept;
- a body the parser cannot read is 400 `VALIDATION_FAILED`;
- an oversized body is 413;
- a Brotli body is 415, and so is a body that is not `application/json`, with
  a message naming that content type.

A missing required query name reads "`<name>` is required", as on MCP. A 401
carries `WWW-Authenticate: Bearer realm="beancount.io"`, plus
`error="invalid_token"` when the request presented a credential and it was
rejected. Malformed JSON sent to GraphQL is a JSON `BAD_REQUEST`.
`v1-error-envelope.test.ts` covers each case.

## Preview rate bucket (w23-routine/m26)

A `dry_run`/`dryRun` preview of a write operation is charged to its own rate
bucket (`verb:<verb>#preview`), three times the operation's write budget, on
REST, GraphQL and MCP alike; commits keep their budget, and reads and admin
operations are unaffected. `preview-rate-bucket.test.ts` drives the three
limiter middlewares and proves the two buckets are independent in both
directions.

## Ledger spelling (w23-routine/m38)

A ledger is spelled `owner/name` on every surface, and a spelling means one thing everywhere. The MCP tools (`resolveMcpLedger`) and prompt arguments (`validatePromptArgs`), MCP resources (`createLedgerId`), REST and GraphQL (`authorizeLedger` → `ledgerResource`) all parse it with `parseLedgerId`, so a malformed value is `BAD_USER_INPUT` naming the same slug rule on each; only a call that names no ledger at all gets "Select a ledger" (MCP tools alone can omit it). State kept per ledger is keyed on `canonicalLedgerId` (`CACHE_KEYS.ledger.entryWriteRequest` applies it itself), never on the spelling the caller sent. `ledger-spelling-matrix.test.ts` runs 28 refused and 5 accepted spellings through the five entry points, and `structured-entry-parity.test.ts` retries one `requestId` with the owner in another case across REST, GraphQL and MCP.

## Pagination signal (w23-routine/m28)

A paginated read says whether more remains without changing its result's shape. The rule and the per-read table are in [the MCP guide](./mcp.md#pagination); the three channels are REST headers (`X-Has-More`, `X-Total-Count`, `Link`), an MCP `page` object beside `result` (or the resource content's `_meta.page`), and GraphQL `extensions.page`. `src/server/api/page-signals.ts` is the one table every channel reads, and `page-signals.test.ts` fails when a REST route, MCP resource or MCP tool that takes `limit`, `offset` or `page` is not in it. The OpenAPI spec documents the headers on each paginated route's 200 response.

## Retry-safe entry writes (w3-routine/m61)

Every entry append, edit and delete accepts an optional `requestId` with one
contract on every surface. It is enforced in the services they converge on, not
in the adapters:

| Service                                          | REST                              | GraphQL                                 | MCP                        |
| ------------------------------------------------ | --------------------------------- | --------------------------------------- | -------------------------- |
| `LedgerEntryService.addBulkEntries`              | `POST …/entries`                  | `bulkEntries`, `addEntries`             | `addLedgerEntries`         |
| `LedgerEntryService.appendDirectiveText`         | `POST …/directives/text`          | `appendLedgerText`                      | `appendLedgerText`         |
| `LedgerReceiptWorkflow.insertReceiptTransaction` | `POST …/import/insert-receipt`    | `insertReceiptTransaction`              | `insertReceiptTransaction` |
| `LedgerJournalService.updateSourceSlice`         | `PUT …/entry-source`              | `updateLedgerEntrySourceSlice`          | `updateEntrySource`        |
| `LedgerJournalService.deleteSourceSlice`         | `POST …/entry-source/delete`      | `deleteLedgerEntrySourceSlice`          | `deleteEntrySource`        |
| `LedgerJournalService.deleteMultiSourceSlices`   | `POST …/entry-source/delete-many` | `deleteMultipleLedgerEntrySourceSlices` | `deleteEntrySources`       |

The contract (`features/ledger/utils/entry-write-idempotency.ts`):

- The id is claimed atomically in Redis, keyed by user, ledger, and id, and kept 24 hours. The ledger in the key is `canonicalLedgerId` (the owner in lowercase, the name as sent), so a retry that spells the owner in another case replays the first result instead of writing twice (w23-routine/m38, w1/234).
- The same id and request returns the first result. A different request is `VALIDATION_FAILED`, and an attempt still writing is `CONFLICT` with `requestInProgress: true` and `reasonCode: "REQUEST_IN_PROGRESS"`, which REST returns in `error.metadata`, GraphQL in its extensions and MCP in its error envelope (w31-routine/391). Ledger creation's in-progress conflict carries the same two fields.
- A failed write, or one reporting `success: false`, releases the id.
- A write whose answer was lost keeps the id with what a repeat needs to find its commit. An edit or a delete keeps the commit the ledger was at (`features/ledger/utils/source-slice-idempotency.ts`): every attempt names its entries there (the ledger service's `base`), so none can take an identical entry that inherited the hash, and `dryRun` with that `base` finds the commit that made the change, on whatever version it landed (w23-routine/549).
- A lost answer is `SERVICE_UNAVAILABLE` with `reasonCode: "WRITE_UNCONFIRMED"` and a hint for that write, with an id or without, on every surface (`UnconfirmedWriteError`; the hints are in `features/ledger/utils/unconfirmed-write.ts`, and [the MCP guide](./mcp.md#when-the-answer-to-a-write-is-lost) has the table). `FavaApiError.mayHaveLanded` decides: the request asked for a change, went out, and came back with a 5xx or nothing. A new ledger write states its hint with `explainUnconfirmed`. Any other outage wrote nothing and has no `reasonCode` (w31-routine/791).
- An unreachable store lets the write proceed unprotected.
- Without an id, Redis is never touched.

Parity is pinned by `structured-entry-parity` (replay, mismatch, in-progress, store down), by `directive-text-parity` and `receipt-insert-parity` (replay), and by `entry-source-request-id-parity` (a lost answer, for both of two identical entries), all through the real services. `lost-answer-parity` holds what each write says, and sends it again where the hint calls that safe. `entry-write-race-parity`, `receipt-insert-parity` and `lifecycle-parity` send the same pair at once on each surface and compare the refused one's code, `requestInProgress` and `reasonCode` (w31-routine/391). MCP's field carries no description, to keep `tools/list` within its byte budget; the server instructions state the contract once.

## Contract evidence required per operation

Each adapter family must record and exercise its actual arguments and defaults,
optional filters and pagination, output representations, domain effects, and
failure behavior through HTTP REST, GraphQL execution, and an MCP client.
Shared service mocks alone do not prove the adapter contract. In particular:

| Family                             | Required comparisons                                                                                                                |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Reports and journals               | account/filter/time/interval/conversion, page boundaries, ordering, empty results, hierarchy, currencies and exact numeric values.  |
| BQL                                | Typed columns/rows and text rendering, including nulls and non-table results.                                                       |
| File and entry writes              | Safe paths, structured validation, source hashes, atomic batches, commit effects, source ranges, and equivalent supported previews. |
| API keys                           | Expiry, names, scopes, inherited restriction, public metadata, one-time plaintext and revocation.                                   |
| Bank operations                    | Every per-operation tool, account filters, explicit ledger target, preview support, staging/submit effects and composite authority. |
| Downloads                          | Selection, expiry, authorization of the full download path, content type and actual bytes; a link alone is not proof.               |
| Administrative/assisted operations | Exact target, current authority, quotas, ownership, side effects and dependency failure handling.                                   |
| All families                       | Wrong audience/scope/target, revocation, source outage, rate budget, audit operation/target and concurrent request isolation.       |

Each MCP write or admin tool performs one operation through that operation's
exact protected service; no tool selects among operations by an argument
(ADR 019, 2026-10-18 amendment). Approximate BQL or raw-file alternatives cannot close a
structured operation without proving its input, result and effect contract.
Protocol envelopes and documented field-name aliases may differ. An input
supported by one eligible adapter cannot simply be discarded by another.

A refusal's hint is part of its failure behavior. A refusal raised on more
than one surface carries one hint, and a hint that sends the caller to another
operation names it on each surface that can raise it, in that surface's own
spelling (MCP `readLedgerFiles`, GraphQL `getLedgerFile`, REST `GET` on the
file), or names no operation when the recovery is the same everywhere
(w31-routine/405-w31-routine/410). `one-surface-hints.test.ts` reads every hint in `src/` and
fails on one that names an MCP tool or `beancount://` resource without the
GraphQL twin `VERB_TABLE` binds and a REST route; its allow-list holds only
files whose hints MCP alone raises, such as the category fallbacks in
`mcp-errors.ts`. The family's parity suite asserts each hint on REST, GraphQL
and MCP.

The in-product agent behind the dashboard's and mobile's Ask reaches the same
services through six tools of its own, so these hints still name tools it
does not have. Its tools send their own wording instead (`AGENT_HINTS` in
`src/features/ai-agent/tools/agent-hints.ts`): a create over an existing file
or a delete of `main.bean` is told to send a `replace` operation, and a
new-errors refusal does not offer the `allow_invalid` its `editLedgerFiles`
does not take (w31-routine/484). The same test fails on a hint naming an MCP
tool the agent lacks unless the agent's tools reword it or the hint is listed
as one the agent never receives; `agent-tool-names.test.ts` drives those
refusals through the agent's tools. The REST, GraphQL and MCP hints do not
change.

## Development-deployment verification (2026-09-07)

Verified against the `deploy/docker-mac` stack (real Gitea, PostgreSQL ×2,
Redis, ledger service; disposable user and ledger; no production data, paid
provider calls, or committed secrets):

- Full signup ceremony over GraphQL, session sign-in,
  paid-plan-gated API-key minting over REST — one unpinned admin key, one
  pinned read-only key.
- Writes and readback across surfaces on one real repository: REST entry
  batch → typed BQL rows → journal; an MCP `addLedgerEntries` note read back
  through a pinned credential's journal resource; rename there-and-back;
  stale source-slice refusal without mutation.
- Reads with live data: statements, accounts, trial balance, commits, file
  contents, archive ZIP bytes, legacy metadata (compat `userId` does not
  select the caller), anonymous tier quotas.
- Denials with no side effects: read-only star 403, read-only collaborator
  read 403, MCP read-only write `isError`, pin-widening refusal.
- MCP client contract: `yarn mcp:conformance` 7/7 against the deployment
  (RFC 9728 pointer, discovery, method refusal, 24 tools with output
  schemas, refusal dialect, error masking, advertised path), plus a real
  Streamable HTTP SDK client discovering 66 resource templates and running
  the workflows above.

That verification predates the current mail privacy policy. Development
`ConsoleSendGrid` now suppresses delivery and never prints OTPs or mail contents;
human signup/recovery verification needs a configured mail deployment.
Automated contracts capture synthetic mail instead. See
[Authentication and rate limits](authentication-rate-limits.md).

Not covered live: S3-backed asset flows and Plaid bank flows (no external
credentials in routine verification — their contracts are held by the
in-process adapter suites with controlled fixtures), live LLM provider
quality, and driving the Codex binary itself; both coding agents consume the
same MCP contract the conformance checklist and SDK client exercised.

## Completion

Completion requires zero deferred eligible bindings, complete contract evidence,
generated schema compatibility, a running CI parity gate, development workflow
verification, and documented Claude Code/Codex usage. The frozen exclusions and
baseline IDs remain visible. An unfinished adapter or required verification keeps
the milestone open even if all currently implemented tests pass.

## Implemented adapter work awaiting milestone completion

- MCP ledger tools accept an explicit `ledger` target for unpinned credentials;
  pins remain ceilings, and account tools need no ledger.
- Analysis resources advertise and validate optional query parameters. Resource
  paths decode once; duplicate and unknown report query parameters fail before
  domain work. `analysis-parity.test.ts` compares actual REST routes and MCP SDK
  calls with every supported report parameter.
- `runBqlQueryStructured` exposes `ledger.queryShell` without changing
  `runBqlQuery`'s text envelope. `bql-parity.test.ts` exercises REST routing,
  GraphQL execution, and an MCP client against the real `LedgerShellService`,
  with controlled authorization and ledger-client dependencies. It checks typed
  cells, text results, and refusal before querying. These are adapter/service
  contract tests, not deployment or live-PDP evidence.
- Deliberate protocol difference: both MCP BQL tools bound what they hand a
  model. `runBqlQueryStructured` returns at most 1,000 rows or 100 KB of
  serialized result (at least one row) with `truncated` (w31-routine/626);
  `runBqlQuery` cuts its text at 1,002 lines (header, separator, 1,000 rows) or
  100 KB, at a line boundary, ending with a `[truncated: …]` line. Its text
  block's lead line still gives the whole result's row count and says the
  output was truncated. REST and GraphQL `queryShell`/`queryShellText` return
  the full result (w23-routine/010).
- Deliberate protocol difference: the `listLedgerEntries` tool stops a page at
  100 KB of serialized result (at least one entry) as well as at `limit`, with
  `page.returned`, `hasMore` and `nextOffset` following from the entries kept
  and `total` still the whole filtered count (w31-routine/628). REST `journal`,
  GraphQL `getLedgerJournal` and the journal resource return the whole page;
  `journal-parity.test.ts` checks all four against one wide page.
- Deliberate protocol difference: an MCP write result stays within 100 KB
  (w31-routine/633). The verdict (`summary`, `validation` but its list,
  `wrote`, `entryHashes`, `commit`) stays whole; `validation.newErrors` keeps
  its leading items, and each `preview` text and `diff` is cut at a line
  boundary and ends `@@ cut at 100 KB: <kept> of <total> lines shown @@`, as
  do `renameAccount`'s changed lines; `summary` says what was cut. A
  `VALIDATION_FAILED` refusal for new errors keeps its count and first errors
  in the message and the leading errors in `newLedgerErrors`, the hint naming
  how many of how many. REST and GraphQL return the whole preview and every
  error; `structured-entry-parity.test.ts` checks the three surfaces with
  1,000 entries and 1,000 errors, and `file-write-gate-parity.test.ts` a
  9,999-line diff.
- Deliberate protocol difference: the `plaintext-journal` MCP resource pages
  its export at 200 entries when no `limit` is given, because a whole ledger's
  text can run to hundreds of kilobytes in an agent's context. REST and GraphQL
  keep returning every entry by default, the export the dashboard downloads.
  All three accept the same `limit` (1–1,000) and `offset` and return `total`
  and `truncated` (w23-routine/044).
- Deliberate protocol difference: the `checkLedger` tool and the `errors` MCP
  resource read 100 bean-check errors when no `limit` is given, because one
  error per transaction of an import to an unopened account ran to 208 KB.
  REST `…/errors` and GraphQL `getLedgerErrors` keep returning every error by
  default, the list the dashboard and mobile read. All four accept the same
  `limit` (1–1,000) and `offset` over the list in file and line order and
  count every error in the page signal's `total`; `checkLedger` also returns
  it as `errorCount` (w31-routine/470). `ledger-errors-page-parity.test.ts`
  reads the same page through each adapter.
- Deliberate protocol difference: the `checkLedger` tool stops a page at
  100 KB of serialized result (at least one error) as well as at `limit`, with
  `page.returned`, `hasMore` and `nextOffset` following from the errors kept
  and `errorCount` still every error (w31-routine/635). REST `…/errors`,
  GraphQL `getLedgerErrors` and the `errors` resource return the whole page;
  `ledger-errors-page-parity.test.ts` reads 1,000 long errors through all four.
- Deliberate protocol difference: the `listLedgerFiles` tool stops a listing
  at 100 KB of serialized result (at least one entry) and takes an `offset`
  to read on, with `page.returned`, `hasMore` and `nextOffset` following from
  the entries kept and `page.total` every entry of the folder
  (w31-routine/637). REST `GET …/files` and GraphQL `getLedgerDirContent`
  take no `offset` and list the whole folder, the list the dashboard and
  mobile Files views read; `directory-listing-parity.test.ts` lists 400 files
  through all three.
- Deliberate protocol difference: the `getLedgerContext` tool lists each name
  once, its `attributes` keeping `tags`, `links` and `closedAccounts` and
  leaving out the accounts, currencies, years and payees the result already
  lists, and stops at 100 KB of serialized result. It keeps the leading open
  accounts (at least one), then the closed accounts, tags and links that fit,
  with `accountCount` every open account (w31-routine/638). The `accounts` and
  `attributes` resources, REST `…/accounts` and `…/attributes` and GraphQL
  `getLedgerAttributes` return the whole list and document;
  `ledger-context-ceiling.test.ts` reads 3,000 accounts through each.
- Deliberate protocol difference: the `getEntryContext` tool stops at 100 KB
  of serialized result by cutting `balances_before` and `balances_after`, each
  account's list keeping its leading positions, with `balances_counts` every
  position per account and side; `entry`, `slice`, `sha256sum` and the
  `managed_source`, `generated_from` and `document_file` markers stay whole
  (w31-routine/639). REST `…/entry-context`, GraphQL `getLedgerEntryContext`
  and the `entry-context` resource return every position;
  `entry-context-ceiling.test.ts` reads an account of 1,400 lots through each.

The live registry now has 0 REST and 0 MCP deferred operations. The frozen
baseline remains unchanged; none of these changes closes the milestone or
substitutes for its remaining workflow, authorization, and deployment checks.

Metadata and accessible/owned/search catalog operations now have MCP resource
bindings; owned listing and search also have REST bindings. Pinned accessible
listing is implemented in `LedgerWorkflow`, so REST, GraphQL, and MCP all return
only the pinned ledger on page one, with later pages empty. Pinned owned and
search operations return the same one-ledger catalog: page one holds the pin
when the caller owns it (owned) or the upstream filters match it (search),
wherever it sorts among other ledgers, and later pages are empty, so neither
the rows nor the page signal depends on other ledgers (w31-routine/448).
Unpinned callers retain the existing catalog workflow. Legacy `ledgerMeta`
delegates to the same workflow and is on GraphQL only (ADR 0008 amendment
2026-12-28). Its compatibility
`userId` argument does not select the caller;
only the authenticated identity does. The named legacy operation preserves its
historical explicit-target → credential-pin → first-ledger resolution order.
This legacy default must remain visible in the final contract audit; it is not
the default for ordinary MCP ledger tools.

Income statement, balance sheet, overview, documents, and account listing now
have MCP resources; overview and documents also have REST routes. Statements
and overview use GraphQL's USD/monthly defaults and accept the account filter.
`statement-parity.test.ts` exercises real domain services and the PDP through
all three adapters, comparing supported field-name mappings, decimal strings,
full filters, defaults, status semantics, and revocation refusals.

Structured, plaintext, and account journals plus source-file listing have MCP
resources; plaintext/account journals and source files also have REST routes.
The structured REST journal now accepts all four subtype arrays as JSON-encoded
query parameters. `journal-parity.test.ts` exercises the real services/PDP via
all adapters. Source-file reads now use the registry's canonical file-read
action. Legacy `journalEntries` is on GraphQL only (ADR 0008 amendment
2026-12-28), over `LedgerWorkflow.getLegacyJournal`, with its pin/first-ledger
selection preserved. `legacy-reads-graphql.test.ts` exercises both default
choices, empty pages, all query arguments, and revoked access.

Latest commit, paginated commit history, and commit details now have REST and
MCP bindings backed by the existing repository services. Branch defaults and
pagination match GraphQL. Empty latest-commit reads return JSON `null` with
HTTP 200. `commit-parity.test.ts` exercises actual adapters and the real PDP
with controlled relationship and upstream clients, including revoked access,
Unicode branch names, diff statistics, and empty repositories.

Collaborator listing, permission inspection, add/update, deletion, and leaving
now have REST/MCP adapters over `LedgerCollaboratorsWorkflow`. The two reads
remain administrative resources; the three mutations are the MCP tools
`setLedgerCollaborator`, `removeLedgerCollaborator`, and `leaveLedger`, each
bound to its own canonical action. `collaborator-parity.test.ts`
uses the real workflow, PDP, and source-backed relationship evaluator with
controlled upstream membership data. It verifies persisted membership effects,
subsequent revocation, owner-leave refusal, tier limits, default permissions,
encoded identifiers, pagination, scope/pin ceilings, and source outages.
Relationship denials retain the existing 404 concealment for a caller who
cannot read the ledger, and are 403 for one who can; credential failures are 403. The existing missing-member and partial permission-fetch
behavior is preserved rather than replaced by a transport-specific fallback.

SSH public-key list/get/create/delete now have REST and MCP bindings through
`LedgerPublicKeyService`. They preserve exact-self administrative authorization
and need an account-wide credential: an SSH key reaches every ledger on the
account, so a ledger-pinned credential is refused 403, as is a CLI sign-in that
adds one. The `managePublicKeys` create/delete branches retain separate canonical actions and validate their
own inputs. `public-key-parity.test.ts` runs the actual adapters, service, PDP,
and exact-self relationship evaluator with controlled per-user key storage;
it checks ownership refusals, pagination, creation/deletion effects, duplicate
failures, default/read-only flags, and insufficient-scope refusals before
upstream work. Repository key-format validation remains upstream; these tests
do not establish live Gitea integration.

Ledger creation, update, and deletion now have REST bindings and the MCP tools
`createLedger`, `updateLedger`, and `deleteLedger` over `LedgerWorkflow`. Creation accepts a
setup specification (`setup`, ADR026, including the personal-only `modules`), a Starter `currency` (w3-routine/m62), and an idempotency `requestId` on all three surfaces, and
`previewLedgerSetup` (REST `POST …/ledgers/preview`, GraphQL query, MCP tool) returns the files
and accounts a specification would create, with bean-check's `validation` of those files, without
creating anything (creation refuses a setup whose files would not load, w23-routine/048), under the same
`LEDGER_CREATE` authority. A creation whose answer was lost keeps its `requestId` with when it was sent
and its files' blob ids, and a repeat returns the ledger that dates from then and holds those files in its first
commit (`features/ledger/utils/unanswered-create.ts`, w23-routine/567). Creation uses account authority;
update/delete resolve an existing ledger under its pin and administrative
relationship. Nullable command types now accurately describe GraphQL's existing
nullable inputs. The lifecycle adapter tests exercise actual workflows, the PDP,
repository state, templates, quotas, and local cleanup with controlled external
dependencies. Deletion removes the repository first, then revokes every member's
bank connections at Plaid, deletes their rows whether or not Plaid answered, and
revokes the credentials pinned to the ledger. A refused or failed repository
deletion changes nothing: anyone but the owner gets `FORBIDDEN`, and after any
other error the ledger is looked up by ID, so a deletion whose answer was lost
finishes and returns success. Failed repository-ID lookup continues to skip bank
cleanup without blocking deletion, as in GraphQL.

On every surface, creating a ledger without `private` (or with `null`) makes it
private (w1/173, 2026-10-18). `LedgerWorkflow` used to forward an unset value,
and the repository host then created the ledger public. Only `private: false`
publishes a ledger. The dashboard and mobile app always send the value, so the
change reaches only API and MCP callers that omit it.

Pull-request inspection, file-change creation, merge approval, and close rejection
now have REST/MCP bindings. `PullRequestWorkflow` shares the former GraphQL
credential checks and result shaping across adapters; missing credentials and
repository review failures retain their domain results. MCP marks unsuccessful
results as `isError` while preserving `result`. PR details now use the configured
Gitea client factory rather than a hard-coded internal URL. The service validates
all repository-relative patch paths before branch creation. Adapter tests compare
branch contents, review state, diffs/statistics, defaults, malformed-path
refusals, ledger-pin/scope restrictions, and per-call revocation using the real
workflow/service/PDP with controlled repository and relationship dependencies.
These tests do not prove live Gitea merge behavior or remove the existing risk
of a partially populated branch after a later upstream failure.

Asset URL discovery now has REST/MCP adapters, and archive URL discovery has an
MCP resource plus an anonymous-capable REST route at
`GET /api-gateway/v1/ledgers/{owner}/{name}/archive-download-url`. Anonymous
callers reach it only for ledgers the PDP authorizes publicly; a denied
anonymous request gets 401 (authenticate), a signed-in caller without access
gets the concealed `NOT_FOUND`, a ledger that does not exist answers as a private
one does, and PDP outages surface as 503
without touching the archive origin. Repository-ID and asset-path validation live in the shared
`LedgerAssetService`, so every adapter rejects invalid targets before signing.
`download-url-parity.test.ts` follows generated URLs through controlled HTTP
object-store/archive fixtures, compares file bytes and response metadata, tests
fixture URL expiry, and verifies that revoked archive access fails before
upstream download. This is not live S3 expiry evidence: production presigned
asset URLs retain their configured lifetime after issue. MCP archive-byte operations are implemented separately below; discovery URLs
alone do not close those coverage rows.

Canonical and legacy archive downloads now use `LedgerArchiveService` across
REST and MCP, which reads Gitea's archive API directly (w0/m8). REST streams the
protected response; MCP returns the same bytes as a base64 blob with upstream
MIME type and Content-Disposition metadata, up to 8 MiB. That cap is a protocol
constraint, recorded in the `ledger.downloadArchive` row's `mcpExempt` note: a
resource read is one JSON-RPC message held whole in memory, so a larger archive
is refused as `OPERATION_NOT_ALLOWED` with a hint to the `archive-download-url`
resource, whose REST URL streams at any size (`archive-blob-cap.test.ts`).
The canonical MCP resource joins the existing REST archive counter and 30/minute budget (the legacy alias left MCP in w2/m27; its REST twin keeps the counter).
The archive adapter tests consume real HTTP fixture responses and MCP SDK
resources, comparing ZIP bytes and extracted tar content, checking revocation,
pin/path refusals, and upstream failure handling. Missing archives remain 404;
other upstream/network failures now become shared service-unavailable errors.
The raw-byte GraphQL exclusion and legacy public HTTP behavior remain intact.

The public health and feature-flag reads now have REST and MCP resource bindings.
REST explicitly permits anonymous callers for these declarations; its other
routes retain their credential requirement. Adapter tests preserve the GraphQL
feature-flag argument contract and verify that public configuration access does
not bypass authentication on protected ledger routes.

The public tier-quota catalog also has REST and MCP bindings backed by the same
subscription-service method as GraphQL. Adapter tests compare all fields and
unlimited sentinels and reject any access to billing dependencies during this read.

Profile reads now use AccountService through REST and MCP as well as GraphQL.
REST preserves the nullable anonymous identity probe; authenticated requests
retain the shared read capability and exact-self checks. MCP defaults an omitted
userId to its authenticated caller and keeps the same protected service boundary.

Account deletion now has REST and MCP bindings that retain the canonical
USER_DELETE policy: browser sessions and account-wide OAuth with
`ledger.admin` are eligible, API keys and CLI sign-ins are not, and no target
selector is introduced. Real adapter tests run the account service against controlled
external dependencies and local transaction state, checking cleanup order and
its existing partial-failure boundaries. This is not live Stripe/Plaid/Gitea
deletion evidence.

Public follower, following, and starred-repository lists now have REST and MCP
resource adapters. Real-adapter tests preserve pagination defaults, page-sized
totals, encoded usernames, date/field mappings, empty pages, and the existing
service fallback to empty results on upstream failure. Ledger star mutations remain separate work.

Public profile discovery now also has REST and MCP resource bindings. Adapter
tests exercise the existing authenticated self-enrichment, public-only other-user
and anonymous views, optional follow status, dates, source failures, and partial
activity enrichment. The original public-profile credential exception remains
unchanged; this does not introduce a new scope. A ledger pin later came to
withhold the self-enrichment (w31-routine/447, under Preserved authority).

Ledger star/unstar now use the existing LedgerWorkflow through REST and the
`setLedgerStar` MCP tool. Adapter tests check both states, idempotent starring, failed-write
results, pin and scope refusals, relationship outages, and revocation between
calls. They preserve read-relationship plus write-capability authority.

Temporary asset URL creation now has REST and MCP bindings alongside GraphQL:
`POST /api-gateway/v1/temp-assets/upload-url`,
`GET /api-gateway/v1/temp-assets/download-url?objectKey=...`, the
`generateTempAssetUploadUrl` tool, and the `tempAssetDownloadUrl` resource.
All delegate to `AssetStorageService` with the authenticated identity. The current
read-capability ceiling applies to both operations; denial for object ownership
is concealed as not found. Optional filename/MIME metadata and configured URL
lifetimes are retained. Cross-adapter tests use the real service and source-backed
PDP with a controlled S3 signer. Actual byte transfers, expired URL behavior,
and storage cleanup remain deployment verification work; no live storage result
is implied by these tests.

AI CFO usage is available at `GET /api-gateway/v1/account/ai-cfo-usage`. It uses
the existing protected usage service and GraphQL's two-field mapping, with no
caller-selected account. The `beancount://account/ai-cfo-usage` resource was
retired from MCP on 2026-10-09 (ADR 019 amendment; see `mcp.md`), so MCP is a
documented exemption. It reports only the account's monthly usage and limit;
shared model capacity is not exposed (w3-routine/m52). Tests
execute both adapters through real usage services and the source-backed PDP
with controlled billing and usage-model fixtures. They cover current-month and
cross-account isolation, pinned and unpinned grants, API keys, missing capability,
unknown account selectors, and usage-store failure. No usage increments occur.
The existing tier lookup's FREE fallback on billing errors is unchanged.

File parsing is exposed through `POST /api-gateway/v1/import/parse-file` and the
`parseFile` MCP tool. Both accept GraphQL's `s3ObjectKey` and `fileFormat` and
return its complete `rows` contract. Real LLM-service/PDP tests execute all three
adapters with controlled storage, quota, and extraction boundaries, comparing
Unicode text, signed amounts, per-actor charging, ownership and capability
refusals, exhausted quota, a statement too long for one import, the limit of
five PDFs at once, and provider failure. These fixtures perform no paid
model calls and do not prove live provider extraction quality.

Receipt parsing now has `POST /api-gateway/v1/ledgers/{owner}/{name}/import/parse-receipt`
and the `parseReceipt` MCP tool. REST uses `s3ObjectKey`; MCP reuses the existing
chat tool's `objectKey` argument and adds explicit/pinned ledger selection.
The service owns current content/asset access, temporary ownership, MIME checks,
quota checks, and combined extraction/recommendation charging. Unknown dates
remain null; absent account recommendations map from GraphQL null to omitted
REST/MCP fields. Tests use real service, account-directive processing, and PDP
with controlled ledger/storage/provider fixtures. Live model quality and
provider/storage deployment behavior remain separate verification work.

File renaming now has `POST /api-gateway/v1/ledgers/{owner}/{name}/rename-file`
and the `renameLedgerFile` MCP tool. Both delegate to `LedgerWorkflow` with
GraphQL's oldPath/newPath/message inputs. MCP adds the existing explicit/pinned
ledger selection contract. The workflow uses the repository's `from_path`
operation; it has no client-SHA or preview parameter. Tests execute real adapters,
workflow, and source-backed authorization against an isolated repository fixture,
checking content preservation, supplied commit messages, collisions, unsafe paths,
and write-access refusals. Actual Gitea commit/atomicity behavior and the broader
file-preview contract still require milestone verification.

Source-slice updates and single/batch deletions now have REST bindings below
`/api-gateway/v1/ledgers/{owner}/{name}/entry-source` and the MCP
`updateEntrySource`, `deleteEntrySource`, and `deleteEntrySources` tools. The three preserve GraphQL inputs, checksum
fields, updated checksum results, and deleted-hash arrays through the protected
`LedgerJournalService`. Cross-adapter tests use a source-backed PDP and isolated
ledger fixture to exercise successful changes, stale hashes including a stale
second batch item, denied write access, and unsupported preview arguments.
These tests verify adapter delegation and normalized effects; live ledger-service
atomicity and concurrency behavior remain deployment/integration verification.
All three surfaces accept optional `allowInvalid` on the three operations: the
ledger service refuses an edit or delete that would add a bean-check error
(w21/m1), and every surface reports it as `VALIDATION_FAILED` with the new
errors in `newLedgerErrors`, the structured-add refusal's shape (w0/m2). The
parity suite proves the refusal, the unchanged source, and the opt-out on each
adapter.

`addLedgerEntries` now exposes structured bulk insertion through MCP, and REST's
existing entries endpoint accepts budget and document directives. All ten types
are compared across real REST, GraphQL, and MCP adapters using the real entry
service, writer, and source-backed PDP. Controlled ledger-client fixtures verify
identical built directives, budget custom values, document tags/links, file
routing, commit failure, and write refusals. These tests do not replace live
Beancount validation. REST/MCP-only batch and posting-count restrictions and
transport-only date validation have been removed in favor of the shared ledger
contract. Optional null values normalize in the writer, and GraphQL now accepts
the existing string-valued transaction metadata field. Cross-adapter tests cover
empty and 101-entry requests, explicit nulls, metadata preservation, and rejection
of non-string metadata. Legacy insertion is implemented through the shared compatibility workflow below.

Bank previews now write nothing anywhere on their path: the manual sync's
additive account refresh runs as a preview when `dry_run=true` (would-be new
accounts still count toward the preview, because a real sync creates them
enabled before filtering), and ledger submission validates the target file
before its preview return, so a dry run refuses exactly what the write would.
Reconcile, unlink, and delete previews were audited write-free as built.

The file-tool preview (`dry_run`) now runs through the same protected service call
as the commit: `LedgerRepoService.changeFiles` accepts `dryRun`, performing the
identical write authorization, safe-path and per-file UTF-8 byte-limit validation
and stopping before the repository commit. Internal generated directive merges
use the separate generated-file writer and retain all other repository guards.
Previously a create-only preview never authorized at all.
Neither the preview nor the commit performs Beancount validation — that parity
holds on both sides and remains the ledger service's own concern.

Entry writes have one documented partial-failure boundary, now pinned by test:
the bcio-routed missing-file creation is its own commit before the bulk write,
so a bulk write that then fails leaves the empty routed file in place. The
path attempts no compensating deletion; creation is additive, never
caller-chosen, and a retry finds the file present without committing it again.
Source-slice conflicts keep their checksum contract: a stale hash — including
a stale second item in a delete-many batch — changes nothing.

Rate-limit counters now key on the classified verb, not the transport op id:
every surface's spelling of one operation spends one budget, and a per-op
override declared for any alias follows the verb to the others (conflicting
alias overrides fail at module load). The archive family keeps its shared
cross-verb bucket. Rotating surfaces can no longer multiply a budget.

Legacy `addEntries` is on GraphQL only: its MCP tool left in w2/m27 and its REST
route on 2026-12-28 (ADR 0008 amendment, w5/m20). It delegates to
`LegacyEntryWorkflow`, which preserves explicit/pin/first-ledger resolution,
legacy amount-string conversion, ignored metadata, Transaction-only acceptance,
and the `{data:"",success:true}` response. `legacy-entries-graphql.test.ts`
exercises the real workflow, entry service/writer, and source-backed PDP with
controlled ledger clients. The legacy fallback is explicit and does not change
modern MCP target selection.

Category suggestion now has
`POST /api-gateway/v1/ledgers/{owner}/{name}/import/suggest-categories` and the
`transactionCategorySuggestions` MCP resource, whose structured transaction list
arrives as one JSON-encoded query parameter (the established journal-filter
pattern). Both keep GraphQL's full input contract — rowIndex/date/payee/
description/amount with at least 1 and at most 500 transactions per call,
refused alike with `BAD_USER_INPUT` by `LLMService` on all three surfaces — and
its suggestion output including
the optional reasoning field. Cross-adapter tests run the real `LLMService` and
source-backed PDP with controlled Fava and provider fixtures, comparing open-
account selection, recent-example extraction, auto_accounts plugin detection,
AI-usage charging, refusals for missing capability, revoked relationships, and
wrong credential pins before quota, exhausted quota, an unconfigured provider,
provider failure, and strict input rejection.
No paid model call occurs; live suggestion quality is deployment verification.

Receipt insertion now has
`POST /api-gateway/v1/ledgers/{owner}/{name}/import/insert-receipt` and the
`insertReceiptTransaction` MCP tool. Both carry GraphQL's complete contract —
`receiptObjectKey` plus an input of date, payee, description, an
arbitrary-count posting list of string decimal amounts, and `documentAccount` —
deliberately wider than the two-posting chat-tool shape, and with no date
defaulting. Cross-adapter tests run the real `LedgerReceiptWorkflow` and PDP:
the S3 strategy's temp-to-permanent promotion, receipt-URL transaction metadata,
and post-write temp deletion; the git strategy's byte fetch, repository file
commit, and link-tagged document-plus-transaction pair; concealed unowned-key
denials; capability, revoked-relationship, and pin refusals before any effect;
and a failed entry write that keeps the temporary asset (the existing
partial-failure boundary, unchanged). Live Gitea/S3 behavior remains deployment
verification.

Core ledger options (w6/m3) were reachable only as GraphQL's nested
`Ledger.options`; REST had the six-field legacy projection and MCP had none.
The verb table binds root operations only, so a nested field has no op id to
anchor a parity row. `Query.getLedgerOptions` follows the precedent of
`Query.getLedgerAttributes` beside `Ledger.attributes`: it is the root twin, and
`GET /api-gateway/v1/ledgers/{owner}/{name}/options` and the `ledgerOptions`
resource bind to it. Unlike that pair, whose root query reads through a
different service than its nested field, all four entry points here call
`LedgerWorkflow.getLedgerOptions`, which makes the reports-read decision and
maps the engine's effective values; no adapter parses an option or supplies a
default. Removing the REST route or the resource leaves a stale row that
`op-class-coverage.test.ts` names. `ledger-options-parity.test.ts` drives REST
over HTTP, GraphQL (root and nested), and an MCP client through the real
workflow and PDP. It compares all ten fields with non-default values and an
empty operating-currency list, and checks revoked access, a widened pin, and
a ledger-service outage. The legacy `ledgerMeta` projection is unchanged.

## Nested GraphQL reads (w31-routine/m1)

w6/m3 left three nested reads GraphQL-only: `Ledger.favaOptions` (the
ledger's `custom "fava-option"` values with Fava's defaults: fiscal year end,
conversion currencies, the upcoming-events horizon, display settings),
`Ledger.bcioOptions` (the `custom "beancountio-option"` file routing and
receipt storage), and `PlaidItemType.lastSync` (a bank connection's newest
sync). The options pair follows the `Ledger.options` shape:
`Query.getLedgerFavaOptions` and `Query.getLedgerBcioOptions` are the root
twins, `GET /api-gateway/v1/ledgers/{owner}/{name}/fava-options` and
`…/bcio-options` and the `ledgerFavaOptions` and `ledgerBcioOptions`
resources bind to them, and all of them, nested fields included, call
`LedgerWorkflow.getLedgerFavaOptions` or `getLedgerBcioOptions` under the
reports-read decision. One list in `options-handler.ts` (`LEDGER_OPTIONS_READS`)
builds both the REST routes and the resources, so the two cannot name a
different read. `lastSync` needed no twin: `PlaidItemService` now reads the
newest sync log for every connection row it returns, in one query per list,
so REST `GET …/banks`, `GET …/banks/{itemId}` and `POST …/banks/{itemId}/refresh`,
the `bankList` and `bank` resources, `listBankConnections`, and GraphQL's
`PlaidItemType.lastSync` read one value: `status`, `timestamp` (completion,
else start), `transactionsAdded`, `errorMessage`, or `null` for a connection
that never synced. The GraphQL-only loader that used to produce it is gone.
Bank rows were already on MCP under the bank credential policy
(`ledger.admin` for connection metadata, ADR 019 D7 for the tool twin), so
the field needs no new exception.

The verb table still binds root operations only. The guard for this class is
in `op-class-coverage.test.ts`: every GraphQL `@FieldResolver` names a root
twin whose op-table row binds a REST route and an MCP tool or resource and
returns the same type, or carries a written exemption. `Ledger.isStarred` is
the one exemption, for its `DIRECT_ONLY_ACTIONS` reason: REST and MCP carry the
star state on the ledger metadata row. The twin map lives in
`src/server/api/nested-field-twins.ts`, because the GraphQL rate limiter reads
it too: each resolution of a nested twin, per alias and per listed parent, is
charged to the twin's bucket, which REST and MCP spend for the same read
(w31-routine/475). `nested-field-rate-limit.test.ts` proves that through real
GraphQL execution. `ledger-fava-bcio-options-parity.test.ts`
drives REST over HTTP, GraphQL (root and nested), and an MCP client through the
real workflow and PDP with non-default values and with Fava's defaults, and
checks revoked access, a widened pin, and a ledger-service outage.
`bank-item-read-parity.test.ts` compares `lastSync` on every bank surface
after a success, after a failure, and for a connection that never synced, and
checks that a list reads its sync logs once. An unknown or foreign bank
connection or account is refused with one hint on all three surfaces, naming
that surface's own bank listings, and those listings carry the `id`, `itemId`
and `accountId` fields the hint names (w31-routine/409).
`bank-submit-validation-parity.test.ts` does the same for an import that
already landed, whose hint names each surface's journal read.
`bank-batch-rows-parity.test.ts` sends an import and a discard with rows that are
gone, someone else's, or repeated, and in another order than the stored one, to
all three surfaces (w31-routine/677).
`bank-import-routing-parity.test.ts` imports rows of two years without a
`filename` on all three surfaces, and compares the files with the ones
`addLedgerEntries` writes the same transactions to (w31-routine/678).
`staged-currency-parity.test.ts` compares the `currency` of each staged row on
all three surfaces with the one that surface's import writes, before and after
the account's setting changes (w31-routine/681).

## Renaming an account (w1/m43)

`renameAccount` (REST `POST …/rename-account`, GraphQL `renameLedgerAccount`)
takes `from` and `to`, renames that account and every account under it across
the ledger's loaded files in one commit, and moves the bank mappings that name
it. The surfaces agree on the inputs (`dryRun`/`dry_run`,
`allowInvalid`/`allow_invalid`), the result (`accounts`, `files` with each
changed line, `bankMappings`, the verdict, and `commit` on a real write), the
refusals (`BAD_USER_INPUT` for an invalid name, another root or a merge,
`NOT_FOUND` for an account no loaded file names, unless a bank mapping still
does and the files have the new name: then only the mappings move
(w31-routine/793); `FORBIDDEN` for a credential that cannot write;
`VALIDATION_FAILED` for new bean-check errors without `allowInvalid`, a budget
the rename strands among them, at its `file:line`, w31-routine/437) and the
preview, which reports new errors without refusing.
`rename-account-parity.test.ts` runs the real adapters and the real workflow
over a fake repository through each surface. MCP nests the verdict under
`validation`, as every MCP write does.

## Moving entries to another file (w1/m45)

`moveEntrySources` (REST `POST …/entries/move`, GraphQL
`moveLedgerEntrySources`) takes `entries` (`{entryHash or entry_hash,
sha256sum}`, at most 1000), `toPath` and optional `includeFrom`, and moves the
entries' source text into `toPath` in one commit, adding its include line to
`includeFrom` when the ledger would not load `toPath` (a new file a glob
include covers needs none, w31-routine/332). The surfaces agree on
the inputs (`dryRun`/`dry_run`, `allowInvalid`/`allow_invalid`), the result
(`movedHashes`, `toPath`, `includeAdded`, `preview` with each moved entry's text
as `toPath` receives it and the file it leaves, the verdict, and `commit` on a real write), the
authorization (`ledger.files.write`, since the move can create a file) and the
refusals: `BAD_USER_INPUT` for an unloaded `toPath` without `includeFrom` and
the other path errors, `CONFLICT` for a stale `sha256sum` of any entry,
`FORBIDDEN` for a credential that cannot write, and `VALIDATION_FAILED` for new
bean-check errors without `allowInvalid`, named as a move. The ledger service
judges both paths, so every surface refuses the same ones. A preview reports new
errors without refusing. `move-entry-sources-parity.test.ts` runs the real
adapters, the real journal service and the real authorization through each
surface. MCP nests the verdict under `validation` and adds `wrote` and
`entryHashes`, as every MCP write does.

## Entries with their source text (w1/m44)

`listLedgerEntries`, REST `GET …/journal` and GraphQL `getLedgerJournal`
take `include_source` (or `includeSource`): each returned entry then carries
`source` — `path`, the 1-based `lineno` it starts on, its `text` and its
`sha256sum`, the same text and checksum `getEntryContext` returns, so
`updateEntrySource` and `deleteEntrySources` can act on a page of entries
without one context read per entry. An entry with no editable source (a
plugin's or a pad's copy, a managed price line) has `source: null`. A page
with source is at most 200 entries (`BAD_USER_INPUT` naming the cap above
it); on the MCP tool it also stops at 100 KB, as every `listLedgerEntries`
page does. The two spellings disagreeing is `BAD_USER_INPUT` before any ledger
read; without the flag the response is unchanged. The ledger service
resolves the page in one batch over one file map. `journal-parity.test.ts`
covers the forwarding, the absent flag and the conflict on all three
surfaces.

## Reports on an account the ledger does not have (w31-routine/812)

A report asked for an account that is not in the ledger answers with zeros, as it
does for an account without postings, and says so in `warnings`. Where there is no
place for the line, the caller is told where to ask:

| Report | REST and MCP | GraphQL |
| --- | --- | --- |
| Account report | `warnings`, empty when there is nothing to say | `getLedgerAccountReport.warnings`, the same list |
| Statements, overview, interval totals, `shape=summary` | `warnings`, absent when there is nothing to say | Not served: GraphQL has the chart payloads alone |
| The same with `shape=fava` | The chart payload, without the line | The same payload. `getLedgerIntervalTotals` is a bare list, and its description names `getLedgerAccountReport.warnings` |

`unknownAccountWarnings` decides in the service, so the surfaces cannot differ. It
reads the ledger's accounts only for an answer that holds no amount.
`unknown-account-parity.test.ts` runs the real adapters.

## Net worth now, with entries dated after today (w31-routine/813)

The overview's headline is the point of its series that holds `asOf`, a day the
ledger service decides, so REST and MCP cannot pick different points:

| Overview | REST and MCP | GraphQL |
| --- | --- | --- |
| `shape=summary` | `netWorth` with `asOf`, and the whole `series` | Not served: GraphQL has the chart payloads alone |
| `shape=fava` | `as_of` beside the series | The same series. It has no headline: the dashboard and the phone choose the point by the reader's own date |

`overview-as-of-parity.test.ts` runs the real adapters.

## Directory listing fields (w21/200, w31-routine/395)

REST `GET …/files`, MCP `listLedgerFiles` and GraphQL `getLedgerDirContent`
list one directory level from the same ledger-service response, and each entry
carries the same fields: `path`, `name`, `type`, `size`, `sha` (the lock a
delete or update sends back), `lastCommitSha`, and that commit's
`lastCommitterDate` and `lastAuthorDate` as the ledger service reports them
(ISO 8601 with offset). A field the listing does not know is `null` on every
surface. GraphQL's `LedgerFileContent` also has `content` and `encoding`, which
the listing never fills, and `commit` and `notLoaded`, which only a write
returns, so they have no listing twin. REST and MCP order directories first and
then by name; GraphQL keeps the ledger service's order.
`directory-listing-parity.test.ts` compares every field across the three
surfaces, with one entry that has no last commit.

## Bank category suggestions name their row (w4/m62)

GraphQL `suggestPlaidTransactionCategories`, REST
`GET …/bank-transactions/suggested-categories` and the `bankSuggestedCategories`
resource return the same suggestions from `PlaidItemService.suggestCategories`:
`rowIndex`, `transactionId`, `targetAccount`, `confidence`, `source` (`ai`) and
`reasoning`. `rowIndex` is the row's position in the staged rows the server
read, newest first, and `transactionId` is that row's Plaid id, the one the
import and discard take; a client pairs suggestions with rows by it, since the
staging queue can change between reads. A suggestion the model made for a row
it was not sent is dropped. Smart Import's `suggestTransactionCategories`
shares the GraphQL type and leaves `transactionId` null. Bank Sync's three
model calls (these suggestions, `suggestPlaidAccountMapping` and its
`bankSuggestedMapping` / `GET …/banks/{itemId}/suggested-mapping` twins, and
the account mapping that runs when a bank is linked or reconciled) check,
reserve and settle the caller's AI allowance like Smart Import's (ADR 0011
D4); categorization sends the staged rows to the model 500 at a time, each
batch reserved and settled in turn. A spent allowance is
`RESOURCE_LIMIT_REACHED` (`limitOwner: REQUESTER`) on every surface, and the
automatic mapping skips it, leaving the accounts for the user to map.
`bank-suggested-categories-parity.test.ts` compares the suggestions and both
refusals (checked and reserved) across the three surfaces.

Credential exception (owner decision 2027-01-01): because each call spends the
caller's AI allowance, the two REST reads,
`GET …/bank-transactions/suggested-categories` and
`GET …/banks/{itemId}/suggested-mapping`, take only `x-api-key` or
`Authorization: Bearer`. A call signed in by the browser's cookie alone is
refused with 403 `FORBIDDEN` before its parameters are checked. The routes
declare it with `refusesCookie` (`src/server/rest/v1-route.ts`), and every other
v1 GET still takes the cookie. GraphQL is unchanged, so the dashboard is not
affected, and MCP never took the cookie. `cookie-write-origin.test.ts` pins it.

## A bank that needs its user to sign in again (w2/m3/012)

REST `POST …/banks/{itemId}/sync`, GraphQL `syncPlaidTransactions` and MCP
`syncBankTransactions` answer a bank whose login stopped working with the same
`BAD_USER_INPUT` (REST 400): the same message, `reasonCode:
BANK_LOGIN_REQUIRED` (REST `error.metadata`, GraphQL extensions, the MCP
envelope) and a hint to reconnect the bank in the web app, where Plaid Link's
update mode runs. That holds when Plaid refuses the sync or its preview with
`ITEM_LOGIN_REQUIRED` and when the bank is already recorded as
`requires_reauth`; it was a 500 "Transaction sync failed" or a status message
with no remedy. A real sync still records the bank as needing sign-in, as
Plaid's ITEM `ERROR` webhook does (w2/m2/010); a preview writes nothing. Every
other failure (a Plaid outage, rate limit or server error) answers as before.
`bank-login-required-parity.test.ts` runs the real Plaid SDK against a stand-in
behind the real service, PDP and adapters.

Which of Plaid's codes stop a bank stands in `bank-errors.ts`, from Plaid's own
pages, for the sync, Plaid's notifications and the status refresh alike
(w31-routine/772). One that a new sign-in mends, such as `ITEM_LOCKED`, is answered
as above; where the user has to go to the bank's own site first, the hint says so.
For `ITEM_NOT_FOUND` and `MFA_NOT_SUPPORTED` no sign-in helps: the bank is
`disabled`, and every surface answers `reasonCode: BANK_CONNECTION_ENDED` with a
hint to connect the bank again and what disconnecting deletes. A reconcile that
Plaid refuses answers as the sync does, and so does
`createPlaidUpdateModeLinkToken`, which only GraphQL has, when Plaid opens no window
for a bank whose connection has ended. `errorCode` is Plaid's in each case;
`errorMessage` is too, but for a `disabled` bank, where it is the remedy. Any other
code, one that Plaid adds later included, is logged and changes neither status nor
error fields: a sync of it stays a 500 and a status refresh a `SERVICE_UNAVAILABLE`.

Three codes only Plaid can mend (w31-routine/773): `INSTITUTION_NO_LONGER_SUPPORTED`,
`UNSUPPORTED_RESPONSE` and `TRANSACTIONS_SYNC_ITEM_LIMIT_EXCEEDED`. The bank is
`disabled` with the same `BANK_CONNECTION_ENDED`, whose message says that no new
transactions come in and why, and whose hint asks for no sign-in. Plaid does not
document that `/item/get` tells of them, so a status refresh that finds no error leaves
such a bank `disabled`, and a sync on any surface asks Plaid again. Once one is
answered the bank is `active`. For the first two the server asks by itself as well,
after minutes at first and then about once a day; for the third, which Plaid's page says
not to repeat, it does not.

Connecting a bank that the ledger has already, which only GraphQL's
`exchangePlaidPublicToken` can do, answers `CONFLICT` with what helps that bank, in
the same form (w31-routine/774): `reasonCode` and `hint` are those of a refused sync,
`BANK_LOGIN_REQUIRED` also for a bank that Plaid only warns about, or
`BANK_ALREADY_CONNECTED` for one that works. `bankId`, the row `id` that every bank
action takes, and `institutionName` say which bank it is. Reconnect keeps what
waits for review; each hint that names disconnecting says what it deletes. When
Plaid opens no window for a new sign-in because it no longer supports the bank,
`createPlaidUpdateModeLinkToken` answers `BANK_CONNECTION_ENDED` with Plaid's
`errorCode` and changes nothing on the bank, which may still sync.

Ending one connection to a bank can end the same user's connections to it on other
ledgers (w31-routine/775). Plaid's guide says so of the app's access at five US banks,
and no page says whether another connection goes on working, so the answers say that it
_may_ stop. The preview of an unlink (REST and MCP) and the read of one bank on all three
surfaces, which GraphQL's `Boolean` unlink leaves to `getPlaidItem`, carry
`waitingTransactions`, the staged rows that a disconnect would delete, and
`alsoConnectedTo`, the caller's other ledgers with the same bank. A list of banks has
neither. The preview of `deleteLedger` carries `banksElsewhere`, the same for each of the
caller's own banks there; another member's are not read. `warnings` says it in words on
both previews. Only ledgers that the caller can read are named. `alsoConnectedTo` and
`banksElsewhere` are absent when that is not known: for a credential limited to one
ledger, whether or not there is another, and when the ledger service does not answer.

The unlink itself ends the bank in any case. When Plaid then reports the same bank on
another ledger as revoked by its user within three days, that bank asks for a new sign-in
and keeps its mappings and staged rows; such a report deletes it otherwise.
`same-bank-parity.integration.test.ts` runs all of this.

Once the user has signed in, the bank is synced once without being asked
(w31-routine/753): whichever first finds it repaired, Plaid's `LOGIN_REPAIRED`
or a status refresh on any surface, queues that sync for the webhook processor,
which repeats it if it fails. A reconcile of the bank's accounts, with which the
dashboard's Reconnect ends, runs the queued sync at once and waits up to 15
seconds for it, so the `lastSync` read next says what it brought. A sync without
changes is recorded only when the bank's last recorded one failed.

A bank that Plaid only warns about, seven days before its access ends
(`PENDING_DISCONNECT`, in Europe `PENDING_EXPIRATION`), goes on syncing until
Plaid refuses it (w31-routine/755). Every read gives it as `active` with the
warning in `errorCode` and a sentence with the day in `errorMessage`; no other
`active` bank has either. A sync and a status refresh leave the warning, and a
reconcile of the bank's accounts, which follows Plaid Link, removes it. While the
bank is `requires_reauth` the error takes its place. It is back once Plaid's
`LOGIN_REPAIRED` or a status refresh finds the bank repaired, unless the day is past
(w31-routine/758). When the user changes at the bank how long the access lasts
(`CONSENT_UPDATED`), the warning goes if that is more than seven days or has no end,
and a nearer end sets it. A warning that the bank moves to another connection
(`INSTITUTION_MIGRATION`) stays.

Plaid's notifications about one bank are applied in the order in which they came
in (w31-routine/754). A status refresh that finds no error, and a reconcile, also
settle the errors that came in before them and still wait to be applied; the
reconcile settles such warnings too. A sync changes neither the status nor the
error fields, so what Plaid reports while it runs stays.

Two updates of one bank's accounts that meet, a reconcile with another or with a
sync, run one after the other (w31-routine/756). Each asks Plaid while it holds
the bank's row, so the accounts end as Plaid gave them last, and an account is
removed with its staged transactions only when a reconcile's last answer from
Plaid lacks it. When that answer fails or names no account, nothing is changed and
the reconcile is a `BAD_USER_INPUT`.

A reconcile deletes an account that the user left out in Plaid's window, also at the
end of the dashboard's Reconnect, as Plaid
[recommends](https://plaid.com/docs/link/update-mode/) (w31-routine/776). Its answer
names each such account in `removedAccounts`, with its mapping and the number of
staged transactions that were not in the ledger yet and went with it
(`waitingTransactions`). Entries in the ledger stay. When the user shares the account
again, it is new: without a mapping, and without those transactions. The field is
absent, in GraphQL null, when nothing was deleted, and on a preview.

Plaid can give an account another `account_id`, after a long error for example
([account churn](https://plaid.com/docs/errors/invalid-input/#invalid_account_id),
w31-routine/777). A reconcile and a sync then put the stored account under that id:
it keeps its own `id`, its mapping, its currency and its staged transactions, and
counts neither as added nor as removed. It is known by Plaid's
`persistent_account_id` where both have one, otherwise by the same mask, name, type
and subtype, and only when one stored and one shared account fit each other and no
third one fits either. Otherwise the two stay apart, as above.

Plaid does not say how to know a transaction again that comes under such an
account's new id. One that Plaid sends with the day, amount and name of a booked one
that it has removed is booked already, and is not staged. Any other with the day and
amount of an earlier one is staged, and its import is refused with `BAD_USER_INPUT`
while the earlier one is in the ledger or in the same import.

A discard is for good (w31-routine/780), as the dashboard's question and each surface's
description say, and none of them can undo it. The row keeps `discarded_at`, its id, and
the day, amount, name and pending state by which the rule above knows it under another
id; the rest is emptied. No list, count or import has it any more, and an import or a
discard that names it answers as for a row that is not there. A sync that gets it again
counts it neither as added nor as modified nor as removed. Under an account's new id it
stays away when Plaid has removed it and sends one of the same day, amount, name and
pending state; otherwise that one is staged. The posted version of a discarded pending
charge is a new transaction, maybe of another amount, and is always staged. What Plaid
itself removes is not a discard, and is staged if it comes again. The row goes with its
account.

A bank that was disconnected and connected again sends its history under new ids. On
all three surfaces, and in the preview as in the commit, an import is refused with
`BAD_USER_INPUT` while a row looks like an entry that the ledger has
(`lookalike-entries.ts`, w31-routine/779): the same ledger account, amount and
currency, at most three days apart, one for one, and not an entry that the present
connection sent as another transaction. This refusal and the one above name each such
row with its entry in `possibleDuplicates`: REST in `error.metadata`, GraphQL in the
extensions, MCP in its error envelope. The caller shows the user both, discards the
rows that are the same, and sends the others again with `allowDuplicate: true` on
each, which MCP also takes as `allow_duplicate`. The answer is per row, so that no row
passes which nobody was asked about. Where a query gives no answer, as on a ledger that
BQL cannot read, the journal is asked for the same entries; where that fails too, each
row without an answer is refused in the same way, with `reason: "NOT_CHECKED"` in place
of an entry (w31-routine/781), and `allowDuplicate: true` imports it. Pinned by
`bank-connected-anew-parity.integration.test.ts`.

A sync passes over no transaction because it does not know the account
(w31-routine/778). When Plaid sends one of an account that is not stored, as when the
user has just shared it, the sync asks for the accounts again. Without an answer it
stages the other transactions and answers `SERVICE_UNAVAILABLE` with a hint to sync
again, and a later sync gets everything that is missing; a preview answers the same
and writes nothing. When Plaid's answer is that the user has to sign in, the sync
answers that. Only the transactions of an account that Plaid then does not name are
left out.

A bank that is being linked while its ledger or its user's account is deleted is
not stored, and its connection is ended at Plaid (w31-routine/768).
`exchangePlaidPublicToken`, which only GraphQL has, then answers `NOT_FOUND` with
`resource: Ledger` or `resource: User`. When the ledger service cannot say whether
the ledger is still there, the bank is linked.

`exchangePlaidPublicToken` takes the `institutionId` that Plaid Link named
(w31-routine/771). A bank that the caller has connected to the ledger already is
then refused, with the same `CONFLICT` as without it, before Plaid opens a second
connection. Noticed only after the exchange, that second connection stays open at
Plaid: at some banks, ending it could cut off the first. When Plaid cannot say which
bank was linked, or the bank cannot be stored, the new connection is ended, unless
the caller has, or may have, another connection to the same bank; the answer is the
failure's own, and does not wait for Plaid.

When a user takes our access to a bank, or to one account, away at Plaid, it is
removed with its staged transactions, whatever the user may still do in the ledger
(w31-routine/764). Plaid's other notifications, and every action on a bank on any
surface, still need an administrator of the ledger.

## A bank whose stored connection the server cannot read

A bank's Plaid token is encrypted with a key derived from `AUTH_SECRET`. When the
server cannot decrypt it (the secret changed, or the row is damaged), a sync, a
status refresh and a reconcile, previews included, answer one `BAD_USER_INPUT`
(REST 400) with `reasonCode: BANK_LINK_UNREADABLE` on REST, GraphQL and MCP;
opening Plaid Link in update mode, which only GraphQL has
(`createPlaidUpdateModeLinkToken`), answers the same. Each was a 500. The hint
says to restore the old secret first and, failing that, to disconnect the bank
and connect it again. Nothing about the bank is changed or recorded as broken,
so putting the old secret back is enough; the server logs an error with the
bank's id. Unlinking works on every surface: the bank is removed here and stays
connected at Plaid, which the log says with Plaid's item id.
`bank-link-unreadable-parity.test.ts` compares the surfaces with the real
encryption.

import {
  identityAssurance,
  identityHasCapability,
  type ApiScope,
  type Identity,
} from "./identity";
import { ForbiddenError } from "@/shared/errors";
import { logger } from "@/shared/logger";
import {
  auditSubject,
  emitAuditEvent,
  shouldAudit,
  type AuditOutcome,
} from "./audit";
import {
  AUTHORIZATION_ACTIONS,
  type AuthorizationAction,
} from "./authorization/authorization-contract";
import {
  authorizationActionAcceptsDelegatedCredential,
  authorizationActionCredentialCapability,
} from "./authorization/authorization-service";

const scopeLogger = logger.child({ module: "op-class" });

/**
 * How much authority an operation needs, expressed in the closed scope
 * vocabulary of ADR 0006 D3 plus the classes that vocabulary cannot express.
 *
 * - `read` / `write` / `admin` map onto `ledger.read` / `ledger.write` /
 *   `ledger.admin`. `admin` is the ledger's own control plane: its existence,
 *   its collaborators, its keys, its bank bindings — and the reads of those,
 *   because an access-control list is not ledger content.
 * - `session-only` is the honest name for an op no scope alone can unlock. The
 *   vocabulary is deliberately three ledger scopes wide, so billing and the
 *   remaining browser-only identity ceremonies have no scope that describes
 *   them.
 *   Filing them under `admin` would mean a token granted "manage my ledger"
 *   could also delete the account — so they get a class that never matches.
 * - `public` is for the handful of ops that carry no authority at all (a
 *   liveness probe, the feature-flag bootstrap). It exists so "needs nothing"
 *   is stated rather than approximated by `read`.
 *
 * An op absent from the table is treated as `write`, not as an error — see
 * {@link classifyOp}. That is the fail-closed default; the coverage test
 * (`op-class-coverage.test.ts`) is what keeps it from ever firing in
 * production.
 */
export type OpClass = "read" | "write" | "admin" | "session-only" | "public";

/** The scope that satisfies each class, or null when no scope can. */
const SCOPE_FOR_CLASS: Record<OpClass, ApiScope | null> = {
  read: "ledger.read",
  write: "ledger.write",
  admin: "ledger.admin",
  "session-only": null,
  public: null,
};

/**
 * Whether enforcement denies or merely records. Shadow mode logs the requests
 * that *would* be refused so coverage can be confirmed against real traffic
 * before anyone is actually turned away (ADR 0006 Consequences / risk 2).
 */
export type ScopeEnforcementMode = "shadow" | "enforce";

// ---------------------------------------------------------------------------
// Op ids
// ---------------------------------------------------------------------------

/**
 * Stable op ids, the keys this whole table is written against (ADR 0006 D3):
 *
 * ```
 * REST <METHOD> <path>     REST GET /api-gateway/ledgers/{ledgerId}/archive/{archive}
 * GQL Query.<field>        GQL Query.queryShellText
 * GQL Mutation.<field>     GQL Mutation.upsertEntry
 * MCP <tool>               MCP runBqlQuery
 * ```
 *
 * They are checked into this file and asserted against the live registrations
 * by `op-class-coverage.test.ts`, which is what makes them stable rather than
 * merely conventional.
 */
export const restOpId = (method: string, path: string): string =>
  `REST ${method} ${path}`;
export const gqlOpId = (field: string): string => `GQL ${field}`;
export const mcpOpId = (tool: string): string => `MCP ${tool}`;
/**
 * A resource read is its own op, classified like any other.
 *
 * Distinct from `mcpOpId` because a resource and a tool are separate primitives
 * with separate handlers, and the rate limiter and audit trail should be able
 * to tell "read the file" from "call the tool that reads the file". The *verb*
 * is the same, so both ids hang off one `VERB_TABLE` row.
 */
export const mcpResourceOpId = (resource: string): string =>
  `MCP resource:${resource}`;

// ---------------------------------------------------------------------------
// The verb table
// ---------------------------------------------------------------------------

/**
 * One verb, and where it is reachable.
 *
 * A verb is the unit parity is judged on: the same capability may appear as a
 * GraphQL field, a REST route, and an MCP tool, and those three op ids belong
 * to one row. A surface a verb does not reach must carry a reason string in the
 * matching `*Exempt` field — `surface-parity.test.ts` fails on a bare absence,
 * so "we never got round to it" has to be written down as such.
 */
export interface VerbEntry {
  /** Stable identifier for the verb itself, independent of any surface. */
  readonly verb: string;
  /**
   * Operational risk class used for rate limiting and legacy audit defaults.
   * When `authorizationAction` is present, this does not describe credential
   * reachability or grant authority; the centralized PDP catalog does.
   */
  readonly class: OpClass;
  /** Canonical PDP action, independent of rate/audit operational class. */
  readonly authorizationAction?: AuthorizationAction;
  /** Why this operation has no PDP action (authentication or public only). */
  readonly nonPdpReason?: string;
  /** GraphQL root field, e.g. `Query.getLedger`. */
  readonly gql?: string;
  /** REST route as `<METHOD> <path>`, path in `{param}` form. */
  readonly rest?: string;
  /** MCP tool name. */
  readonly mcp?: string;
  /**
   * MCP resource name, when the same verb is also fetchable as a resource
   * (ADR 0008 D2). Reads that an agent pulls into context rather than acts
   * through; the verb and its class are shared with the tool above.
   */
  readonly mcpResource?: string;
  readonly gqlExempt?: string;
  readonly restExempt?: string;
  readonly mcpExempt?: string;
  /**
   * The verb whose rate-limit budget and bucket this one spends: a deprecated
   * spelling kept for released clients names its canonical verb, so moving
   * between the old URL and the new one cannot buy a second allowance. The
   * named verb must exist with the same class (checked at load).
   */
  readonly budgetOf?: string;
}

/**
 * Why a verb has no REST route. These are categories, not boilerplate: each one
 * is an argument that can be disagreed with, which is the point — the parity
 * test's job is to make the absence arguable rather than invisible.
 */
const R = {
  sessionCeremony:
    "Session-only ceremony: login, signup, OTP, and password reset are browser-shaped (cookies, redirects, one-time links). A REST twin would be a second authentication system to keep correct, not a convenience.",
  accountProfile:
    "Identity, not ledger content: a token client already gets these facts from the OIDC userinfo endpoint, so a REST twin would be a second source of the same data, free to drift.",
  credentialMinting:
    "Credential minting is deliberately unreachable by a token credential (ADR 0006 D6: an API key may not create an API key), so a REST twin would exist only to be refused.",
  userPublicKeys:
    "User SSH public-key management is account control-plane behavior outside the ledger-resource contract published by v1. The existing GraphQL client remains the sole supported surface.",
  billing:
    "Billing verbs return Stripe-hosted URLs a human must visit in a browser; a curl client cannot complete checkout or the customer portal, so the endpoint would hand back a link to nowhere.",
  storeEvidence:
    "Store purchase evidence exists only inside the native app, whose API client is GraphQL, so a REST twin would have no caller.",
  publicPricingCatalog:
    "The public pricing catalog currently has only a GraphQL consumer. A REST representation is useful when a non-GraphQL pricing client asks for it, not before its contract is known.",
  coveredByV1List:
    "Covered by `GET /api-gateway/v1/ledgers`, which already returns every ledger the caller can reach. Owner-filtering and search are paging concerns of one screen; a client holding the list can do both itself.",
  coveredByV1Journal:
    "Covered by `GET /api-gateway/v1/ledgers/{owner}/{name}/journal`, which takes the same account/filter/time narrowing and answers with structured entries rather than a screen-tuned or plaintext rendering.",
  coveredByV1Entries:
    "Covered by `POST /api-gateway/v1/ledgers/{owner}/{name}/entries`, which calls the same `addBulkEntries` service and routes each directive to its file the same way.",
  coveredByV1Files:
    "Expressible over the v1 file endpoints: `GET`, `PUT`, and `DELETE` on `/api-gateway/v1/ledgers/{owner}/{name}/files/{path}` cover reading, writing, and moving content. A dedicated verb would be a second way to spell the same commit.",
  ledgerControlPlane:
    "The ledger control plane — creating, renaming, deleting a ledger, and who may reach it — is `admin` class and deliberately outside D7's v1 table. v1 publishes ledger *content*; granting a token the power to delete a ledger is a decision to take deliberately alongside API keys (w1/m22), not to inherit from publishing reads.",
  notInV1Table:
    "Not in ADR 0006 D7's v1 table. v1 is deliberately small — the bar is the handful of things a curl user does in their first ten minutes — so this waits for a client that asks for it rather than shipping as a default.",
  dashboardShaped:
    "Dashboard-shaped read: the response is assembled for one screen (chart series, account trees, screen-tuned paging). v1 REST publishes ledger resources, not screens (ADR 0006 D7).",
  giteaSocial:
    "The Gitea-backed social graph (feeds, followers, stars) is a web-UI product surface, outside the ledger resource model the Beancount API promises.",
  pullRequest:
    "Ledger pull-request review is a dashboard workflow layered on Gitea's own API; publishing it as REST would commit us to Gitea's review model as public contract.",
  plaidBinding:
    "Plaid binding runs through Link, a browser widget — the link token and its public-token exchange are only meaningful as callbacks from that widget. Covers the Link ceremony only; operating an already-linked bank is `plaidOperation` (ADR 0008 D4a).",
  plaidOperation:
    "Operating an already-linked bank — listing items, mapping accounts, syncing and submitting transactions — needs no browser and is squarely customer-facing. Deferred pending the authorization decision in w3-routine/m8/t001, not excused (ADR 0008 D4a).",
  archiveDownload:
    "REST callers download the archive bytes directly from the v1 archive endpoint. This GraphQL field only gives the browser that endpoint's URL, so publishing a second REST URL-discovery operation would add an unnecessary round trip.",
  llm: "LLM-assisted helper whose contract is a prompt and its response shape, both still moving. Publishing it as REST would freeze what we are still iterating on.",
  assetStorage:
    "Pre-signed S3 URL minting is an implementation detail of the dashboard's upload widget, not a ledger resource.",
  legacy:
    "Legacy resolver retained for older mobile clients and on the removal path; a public REST twin would extend its life rather than end it.",
  legacyRetired:
    "Withdrawn from REST on purpose (w5/m20, ADR 0008 amendment 2026-12-28): the route was added after every client that needs this legacy contract, and it offered REST callers a second spelling of a canonical operation. GraphQL keeps it for older mobile builds.",
  internalProbe:
    "Already reachable over REST in its own right — `GET /healthz` for liveness, the dashboard bootstrap for flags — so a second spelling would only be another thing to keep in step.",
  streamingOnly:
    "Server-sent streaming: the response is an event stream tied to one long-lived HTTP request, which is what the dedicated AI routes already are.",
} as const;

/** Deliberately anonymous Gitea discovery; absence of an action is explicit. */
export const SOCIAL_PUBLIC_EXCLUSIONS = {
  "Query.getUserProfile":
    "Profiles and their public activities/repositories are community discovery; an account-wide credential's self-view adds its private ones without changing target visibility, and a credential pinned to one ledger gets the public view.",
  "Query.getUserRepositories":
    "A profile's ledgers are community discovery, as the profile read that lists its newest ones; the owner's own view with an account-wide credential adds their private ledgers without changing what anyone else sees.",
  "Query.getUserFollowers":
    "Follower lists are public social-graph discovery in the current product contract.",
  "Query.getUserFollowing":
    "Following lists are public social-graph discovery in the current product contract.",
  "Query.getUserStarredRepos":
    "Starred repository lists are public discovery and return only the established public response shape; the caller's own list, read with an account-wide credential, also holds their private stars.",
} as const;

/**
 * Why a verb has no MCP tool. Tool count is the dominant cost in an agent's
 * tool selection, so "an agent could conceivably call this" is not sufficient
 * reason to add one — the bar is a workflow that needs it.
 */
const M = {
  notAgentShaped:
    "Not agent-shaped — no agent workflow reaches for it, and every additional tool measurably degrades selection accuracy for the ones that do (ADR 0006 Alternatives: agents are highly sensitive to tool naming and count). Deferred rather than structural: ADR 0008 D5 makes the tool list a budget, so this is an argument about today's budget, not a permanent limit.",
  sessionCeremony:
    "Authentication ceremony: an MCP client arrives already holding a token, so it can neither need nor complete these.",
  credentialMinting:
    "Credential minting is deliberately unreachable by a token credential (ADR 0006 D6), and an agent minting its own successor credential is precisely the loop that rule closes.",
  directorySshKeys:
    "Withheld from MCP by directory policy (ADR 019, 2026-10-09 amendment): an SSH key registered on the account is an access credential, which OpenAI's app guidelines forbid an app to collect or process, and adding one through a connector would bypass the deliberate SSH-setup step. Manage SSH keys in the dashboard, REST, or GraphQL.",
  directoryAccountDeletion:
    "Withheld from MCP by directory policy (ADR 019, 2026-10-09 amendment): deleting the account is irreversible and cancels the subscription, and a directory reviewer's functional test of every tool would delete their own test account. Delete the account in the dashboard, REST, or GraphQL.",
  directoryPlans:
    "Withheld from MCP by directory policy (ADR 019, 2026-10-09 amendment): OpenAI's app guidelines say an app must not display subscription plans or promote upgrades, and plan tiers or usage against a plan limit read as either. GraphQL and REST keep it for the dashboard.",
  directoryCredentials:
    "Withheld from MCP by directory policy (ADR 019, 2026-10-09 amendment): OpenAI's app guidelines forbid an app to collect, solicit, or process access credentials such as API keys, and a connector's OAuth token minting a key would outlive the connection's revocation. Manage keys in the dashboard, the CLI, REST, or GraphQL.",
  billing:
    "Billing is a human decision with a hosted checkout page; an agent has nothing to do with the URL it would receive.",
  publicPricingCatalog:
    "An agent has no workflow that needs the static pricing catalog, and adding a dedicated tool would spend the deliberately-small MCP tool budget without helping ledger work.",
  plaidBinding:
    "Bank binding runs through the Plaid Link browser widget, which an agent cannot drive. Covers the Link ceremony only — three verbs. Operating an already-linked bank is `plaidOperation` (ADR 0008 D4a).",
  plaidOperation:
    "Operating an already-linked bank needs no browser, and importing transactions into a ledger is close to the whole customer job. Deferred pending w3-routine/m8/t001's decision on what an agent may do to a bank link, not excused (ADR 0008 D4a).",
  dashboardShaped:
    "Screen-shaped payload: an agent wants the underlying ledger data, which `runBqlQuery` already gives it in a form it can reason about.",
  coveredByBql:
    "Already reachable through `runBqlQuery` — BQL expresses this query directly, so a dedicated tool would be a second, narrower way to ask the same question. Read-only by construction: BQL cannot write, so this may never excuse a `write` or `admin` verb (ADR 0008 D7.1).",
  coveredByEditFiles:
    "Already reachable through `createLedgerFiles` and `updateLedgerFiles` — the directive is written into the ledger file and committed by those tools, so a dedicated tool would be a second way to spell one commit.",
  transportOnly:
    "This *is* the MCP surface's own transport or one of its siblings — a tool for reaching it would be circular.",
  singleLedgerPin:
    "Depends-on ADR-0007-D3 — MCP pins every credential to one ledger, so a tool that enumerates ledgers can only return the one the agent already has. ADR 0007 D11 relaxes the pin and inverts this: an unpinned credential must call it first. Reverse when D11 lands.",
  compatOnly:
    "GraphQL/REST compatibility shim kept off the agent surface on purpose (w2/m27): agents should never choose the legacy spelling when the canonical verb serves the same capability on MCP, while older clients keep the spelling they already call. Documented as a deliberate contract change in ADR 0008.",
} as const;

/** Why a verb has no GraphQL field. */
const G = {
  bytesNotFields:
    "Serves bytes, not fields: a GraphQL response cannot stream an archive, so the URL field points browsers at the REST route that serves the download.",
  streamingOnly:
    "Server-sent streaming over a long-lived HTTP request; GraphQL's request/response shape cannot carry it, and the dashboard consumes the stream directly.",
  wireCompat:
    "Exists to speak a foreign wire format (OpenAI / Anthropic / MCP) so third-party clients work unchanged; a GraphQL twin would have no client.",
  deprecatedRestSpelling:
    "A deprecated REST spelling kept for released clients: the canonical row already binds this operation's GraphQL field, and a second field would be a second name for one operation.",
} as const;

const NON_PDP = {
  authenticationCeremony:
    "Authentication ceremony: it establishes, refreshes, or ends the caller identity that the PDP consumes, so no pre-existing application principal exists to authorize.",
  publicProductConfiguration:
    "Public product configuration with no user or ledger data; pricing must render before sign-in and therefore has no protected business resource for the PDP.",
  publicProbe:
    "Public process/bootstrap probe with no user or ledger data; it reports service or client configuration rather than performing a protected business action.",
} as const;

/**
 * Verbs outside the parity target, by name.
 *
 * ADR 0008 D4 scopes parity to the customer-facing surface: an operation a
 * ledger owner, or an agent acting for them, performs on their own accounting
 * data. Three things fall outside it. Two are small enough to list here; the
 * third — the `session-only` class — is derived, because ADR 0006 D3 already
 * decided it and a second list would be free to disagree.
 *
 * These are lists rather than a marker on each exemption string on purpose.
 * An exemption is an *argument*, and the same argument lands on both in-scope
 * and out-of-scope verbs — "credential minting is unreachable by a token"
 * excuses six `session-only` verbs and four in-scope ones. A prose marker would
 * have to be right in every row it was pasted into, which is the failure mode
 * ADR 0008 exists to stop. Derive what can be derived.
 */

/** The Plaid Link ceremony: the operation *is* the hosted browser widget. */
const LINK_CEREMONY_VERBS: ReadonlySet<string> = new Set([
  "Mutation.createPlaidLinkToken",
  "Mutation.createPlaidUpdateModeLinkToken",
  "Mutation.exchangePlaidPublicToken",
]);

/** Projections assembled for one dashboard screen, not ledger resources. */
const SCREEN_PROJECTION_VERBS: ReadonlySet<string> = new Set([
  "Query.accountHierarchy",
  "Query.homeCharts",
]);

/**
 * In-scope verbs a given surface cannot carry, whatever the effort.
 *
 * Distinct from the scope lists above, and the distinction matters: those say
 * "not a parity target"; this says "a target, and this surface physically
 * cannot". Seven entries, all of them a transport limit rather than a judgement —
 * which is why they are listed rather than argued for per row.
 */
const SURFACE_IMPOSSIBLE: Record<
  "gql" | "rest" | "mcp",
  ReadonlySet<string>
> = {
  // A GraphQL response cannot stream an archive or an event stream, and cannot
  // speak someone else's wire format.
  gql: new Set([
    "ledger.downloadArchive",
    "ledger.downloadArchive.legacy",
    "ledger.downloadArchive.mcp",
    "ai.agent",
    "ai.openaiChatCompletions",
  ]),
  // REST can carry anything in scope; the set is empty rather than absent so
  // that adding to it is a deliberate edit here.
  rest: new Set<string>(),
  // These *are* the agent transports. A tool for reaching one from inside a
  // tool call is circular.
  mcp: new Set(["ai.agent", "ai.openaiChatCompletions"]),
};

/**
 * In-scope verbs MCP withholds on purpose, by directory policy.
 *
 * Distinct from `SURFACE_IMPOSSIBLE`: MCP could carry these, and did. The
 * owner decided on 2026-10-09 that a listing in Claude's and ChatGPT's
 * connector directories outranks reach, so an operation either directory's
 * published rules would refuse leaves MCP (ADR 019 amendment, w1/m36). A row
 * is withheld exactly when its `mcpExempt` is one of these reasons, each
 * quoting the rule; GraphQL and REST keep the operation. Giving a row one of
 * them is a contract change, made deliberately.
 */
const DIRECTORY_REASONS: ReadonlySet<string> = new Set([
  M.directoryCredentials,
  M.directorySshKeys,
  M.directoryAccountDeletion,
  M.directoryPlans,
]);

/** Whether directory policy withholds this verb from MCP. */
export function isWithheldFromMcp(entry: VerbEntry): boolean {
  return (
    entry.mcpExempt !== undefined && DIRECTORY_REASONS.has(entry.mcpExempt)
  );
}

/**
 * Whether a legacy operation was withdrawn from REST on purpose. REST could
 * carry it, and did until 2026-12-28 (ADR 0008 amendment, w5/m20); GraphQL
 * keeps it. Giving a row this reason is a contract change, made deliberately.
 */
export function isWithdrawnFromRest(entry: VerbEntry): boolean {
  return entry.restExempt === R.legacyRetired;
}

/** Whether `surface` could carry this verb if someone did the work. */
export function isReachableOn(
  entry: VerbEntry,
  surface: "gql" | "rest" | "mcp",
): boolean {
  return (
    isInParityScope(entry) &&
    !SURFACE_IMPOSSIBLE[surface].has(entry.verb) &&
    !(surface === "mcp" && isWithheldFromMcp(entry)) &&
    !(surface === "rest" && isWithdrawnFromRest(entry))
  );
}

/**
 * Whether a verb is something parity is trying to reach at all.
 *
 * False means "cannot, and that is settled" — not "nobody got to it". The
 * ratchet in `surface-parity.test.ts` counts only what this returns true for,
 * so an absence that is genuinely out of reach never inflates the debt and an
 * absence that is merely unbuilt can never hide inside it.
 */
function isInParityScope(entry: VerbEntry): boolean {
  // A canonical PDP action does not make a browser ceremony transportable.
  // Link still requires the hosted Plaid widget even though its service call
  // now has centralized authorization.
  if (
    LINK_CEREMONY_VERBS.has(entry.verb) ||
    SCREEN_PROJECTION_VERBS.has(entry.verb)
  ) {
    return false;
  }
  if (entry.authorizationAction) {
    // Operational risk and credential reachability are deliberately separate.
    // Parity follows the PDP catalog, while `class` continues to select the
    // transport's rate budget and legacy audit default.
    return authorizationActionAcceptsDelegatedCredential(
      entry.authorizationAction,
    );
  }
  return entry.class !== "session-only";
}

/** A verb that lives only on GraphQL. */
const gqlOnly = (
  gql: string,
  opClass: OpClass,
  restExempt: string,
  mcpExempt: string,
): VerbEntry => ({
  verb: gql,
  class: opClass,
  gql,
  restExempt,
  mcpExempt,
});

const ACCOUNT_VERBS: readonly VerbEntry[] = [
  // The native app learns who signed in by asking for its profile immediately
  // after code exchange. The PDP preserves that `ledger.read` credential
  // ceiling while composing it with exact-self, instead of letting the ledger
  // scope gate make the final User-domain decision.
  {
    verb: "Query.userProfile",
    gql: "Query.userProfile",
    class: "read",
    rest: "GET /api-gateway/v1/user-profile",
    mcpResource: "userProfile",
    // Field-level, so the verb stays on MCP and is not a `directory*` reason.
    mcpExempt: `Exposed as an MCP resource; profile inspection needs no action tool. The resource leaves out the plan fields \`tier\`, \`limits\`, and \`hasEverSubscribed\` (w31-routine/388). ${M.directoryPlans}`,
    authorizationAction: AUTHORIZATION_ACTIONS.USER_PROFILE_READ,
  },
  {
    ...gqlOnly(
      "Query.getUserByExactMatch",
      "read",
      R.accountProfile,
      M.notAgentShaped,
    ),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_PROFILE_SEARCH,
  },
  {
    verb: "Mutation.deleteAccount",
    gql: "Mutation.deleteAccount",
    class: "admin",
    rest: "DELETE /api-gateway/v1/account",
    mcpExempt: M.directoryAccountDeletion,
    authorizationAction: AUTHORIZATION_ACTIONS.USER_DELETE,
  },
  {
    ...gqlOnly(
      "Mutation.updateUsername",
      "write",
      R.accountProfile,
      M.notAgentShaped,
    ),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_PROFILE_UPDATE,
  },
  {
    ...gqlOnly(
      "Mutation.updateProfile",
      "write",
      R.accountProfile,
      M.notAgentShaped,
    ),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_PROFILE_UPDATE,
  },
];

const AUTH_VERB_ENTRIES: readonly VerbEntry[] = [
  gqlOnly(
    "Query.validateEmailToken",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  {
    // Also on REST so the CLI can revoke its 30-day token without GraphQL.
    // Session-only holds on both transports: a delegated credential does not
    // own the session it rides on.
    verb: "Mutation.logout",
    class: "session-only",
    gql: "Mutation.logout",
    rest: "POST /api-gateway/v1/logout",
    mcpExempt: M.sessionCeremony,
  },
  gqlOnly(
    "Mutation.signIn",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  gqlOnly(
    "Mutation.requestSignInRecovery",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  gqlOnly(
    "Mutation.signInWithEmailCode",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  gqlOnly(
    "Mutation.refreshToken",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  gqlOnly(
    "Mutation.signInWithOneTimeToken",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  gqlOnly(
    "Mutation.createOneTimeToken",
    "session-only",
    R.credentialMinting,
    M.credentialMinting,
  ),
  gqlOnly(
    "Mutation.sendForgotPasswordLink",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  gqlOnly(
    "Mutation.resetPassword",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  gqlOnly(
    "Query.deploymentInfo",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  gqlOnly(
    "Query.oidcLinked",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  gqlOnly(
    "Mutation.createOidcLinkUrl",
    "session-only",
    R.credentialMinting,
    M.credentialMinting,
  ),
  gqlOnly(
    "Mutation.unlinkOidc",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  gqlOnly(
    "Mutation.signUp",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  gqlOnly(
    "Mutation.verifySignUpOtp",
    "session-only",
    R.sessionCeremony,
    M.sessionCeremony,
  ),
  // The CLI auth ceremony mints session credentials. It is the one flow whose
  // whole purpose is to hand a token to a non-browser client, which is exactly
  // why a non-browser client must not be able to drive it (ADR 0006 D6).
  {
    // The CLI's poll. On REST because the caller is the terminal that has no
    // credential yet — R.credentialMinting's "would exist only to be refused"
    // argument covers token-authenticated twins, not the anonymous ceremony.
    verb: "Query.getCliAuthSession",
    class: "session-only",
    gql: "Query.getCliAuthSession",
    rest: "POST /api-gateway/v1/cli-sessions/poll",
    mcpExempt: M.credentialMinting,
  },
  {
    // The poll's deprecated path spelling, kept for released CLIs.
    verb: "Query.getCliAuthSession.legacy",
    class: "session-only",
    rest: "GET /api-gateway/v1/cli-sessions/{deviceCode}",
    gqlExempt: G.deprecatedRestSpelling,
    mcpExempt: M.credentialMinting,
    budgetOf: "Query.getCliAuthSession",
  },
  gqlOnly(
    "Query.getCliAuthRequest",
    "session-only",
    R.credentialMinting,
    M.credentialMinting,
  ),
  {
    verb: "Mutation.createCliAuthSession",
    class: "session-only",
    gql: "Mutation.createCliAuthSession",
    rest: "POST /api-gateway/v1/cli-sessions",
    mcpExempt: M.credentialMinting,
  },
  gqlOnly(
    "Mutation.confirmCliAuthSession",
    "session-only",
    R.credentialMinting,
    M.credentialMinting,
  ),
  gqlOnly(
    "Mutation.denyCliAuthSession",
    "session-only",
    R.credentialMinting,
    M.credentialMinting,
  ),
  {
    verb: "Mutation.consumeCliAuthSession",
    class: "session-only",
    gql: "Mutation.consumeCliAuthSession",
    rest: "POST /api-gateway/v1/cli-sessions/consume",
    mcpExempt: M.credentialMinting,
  },
  {
    verb: "Mutation.consumeCliAuthSession.legacy",
    class: "session-only",
    rest: "POST /api-gateway/v1/cli-sessions/{deviceCode}/consume",
    gqlExempt: G.deprecatedRestSpelling,
    mcpExempt: M.credentialMinting,
    budgetOf: "Mutation.consumeCliAuthSession",
  },
];

const AUTH_VERBS: readonly VerbEntry[] = AUTH_VERB_ENTRIES.map((entry) => ({
  ...entry,
  nonPdpReason: NON_PDP.authenticationCeremony,
}));

const BILLING_VERBS: readonly VerbEntry[] = [
  // Static product configuration, not user billing state. Keep it public so a
  // pricing surface can render before sign-in; protected billing starts below.
  {
    verb: "Query.allTierQuotas",
    gql: "Query.allTierQuotas",
    class: "public",
    rest: "GET /api-gateway/v1/tier-quotas",
    mcpExempt: M.directoryPlans,
    nonPdpReason: NON_PDP.publicProductConfiguration,
  },
  {
    ...gqlOnly("Query.subscriptionStatus", "read", R.billing, M.billing),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_BILLING_STATUS_READ,
  },
  {
    ...gqlOnly(
      "Mutation.createSubscriptionSession",
      "write",
      R.billing,
      M.billing,
    ),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_BILLING_CHECKOUT_CREATE,
  },
  {
    ...gqlOnly(
      "Mutation.createStripePortalSession",
      "write",
      R.billing,
      M.billing,
    ),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_BILLING_PORTAL_CREATE,
  },
  {
    ...gqlOnly("Mutation.cancelSubscription", "write", R.billing, M.billing),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_BILLING_SUBSCRIPTION_CANCEL,
  },
  {
    ...gqlOnly("Mutation.resumeSubscription", "write", R.billing, M.billing),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_BILLING_SUBSCRIPTION_RESUME,
  },
  {
    ...gqlOnly("Mutation.upgradeSubscription", "write", R.billing, M.billing),
    authorizationAction:
      AUTHORIZATION_ACTIONS.USER_BILLING_SUBSCRIPTION_UPGRADE,
  },
  {
    ...gqlOnly("Query.previewPlanChange", "read", R.billing, M.billing),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_BILLING_PLAN_CHANGE_PREVIEW,
  },
  {
    ...gqlOnly("Mutation.changePlan", "write", R.billing, M.billing),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_BILLING_PLAN_CHANGE_APPLY,
  },
  {
    ...gqlOnly(
      "Mutation.cancelScheduledPlanChange",
      "write",
      R.billing,
      M.billing,
    ),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_BILLING_PLAN_CHANGE_CANCEL,
  },
  {
    ...gqlOnly(
      "Query.storeBillingIdentity",
      "read",
      R.storeEvidence,
      M.billing,
    ),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_BILLING_STORE_IDENTITY_READ,
  },
  {
    ...gqlOnly(
      "Mutation.confirmStorePurchase",
      "write",
      R.storeEvidence,
      M.billing,
    ),
    authorizationAction:
      AUTHORIZATION_ACTIONS.USER_BILLING_STORE_PURCHASE_CONFIRM,
  },
];

const PROBE_VERBS: readonly VerbEntry[] = [
  {
    verb: "Query.health",
    gql: "Query.health",
    class: "public" as const,
    rest: "GET /api-gateway/v1/health",
    mcpResource: "health",
    mcpExempt:
      "Exposed as an MCP resource; a public configuration read needs no action tool.",
  },
  {
    verb: "Query.featureFlags",
    gql: "Query.featureFlags",
    class: "public" as const,
    rest: "GET /api-gateway/v1/feature-flags",
    mcpResource: "featureFlags",
    // Field-level, so the verb stays on MCP and is not a `directory*` reason.
    mcpExempt: `Exposed as an MCP resource; a public configuration read needs no action tool. The resource leaves out the store purchase switches \`appStorePurchase\` and \`googlePlayPurchase\`, which say whether an app may sell a plan (w31-routine/649). ${M.directoryPlans}`,
  },
].map((entry) => ({ ...entry, nonPdpReason: NON_PDP.publicProbe }));

/**
 * The ledger's own control plane. Both the writes and the reads are `admin`:
 * a collaborator list and a deploy key are access-control artefacts, not ledger
 * content, and a grant that says "read my books" should not also enumerate who
 * else can reach them.
 */
const LEDGER_ADMIN_VERBS: readonly VerbEntry[] = [
  {
    verb: "Mutation.createLedger",
    gql: "Mutation.createLedger",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_CREATE,
    rest: "POST /api-gateway/v1/ledgers",
    mcp: "createLedger",
  },
  {
    verb: "Query.previewLedgerSetup",
    gql: "Query.previewLedgerSetup",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_CREATE,
    rest: "POST /api-gateway/v1/ledgers/preview",
    mcp: "previewLedgerSetup",
  },
  {
    verb: "Mutation.updateLedger",
    gql: "Mutation.updateLedger",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_UPDATE,
    rest: "PUT /api-gateway/v1/ledgers/{owner}/{name}",
    mcp: "updateLedger",
  },
  {
    verb: "Mutation.deleteLedger",
    gql: "Mutation.deleteLedger",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_DELETE,
    rest: "DELETE /api-gateway/v1/ledgers/{owner}/{name}",
    mcp: "deleteLedger",
  },
  {
    verb: "Query.listPublicKeys",
    gql: "Query.listPublicKeys",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_LIST,
    rest: "GET /api-gateway/v1/public-keys",
    mcpExempt: M.directorySshKeys,
  },
  {
    verb: "Query.getPublicKey",
    gql: "Query.getPublicKey",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_READ,
    rest: "GET /api-gateway/v1/public-keys/{keyId}",
    mcpExempt: M.directorySshKeys,
  },
  {
    verb: "Mutation.createPublicKey",
    gql: "Mutation.createPublicKey",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_CREATE,
    rest: "POST /api-gateway/v1/public-keys",
    mcpExempt: M.directorySshKeys,
  },
  {
    verb: "Mutation.deletePublicKey",
    gql: "Mutation.deletePublicKey",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_DELETE,
    rest: "DELETE /api-gateway/v1/public-keys/{keyId}",
    mcpExempt: M.directorySshKeys,
  },
  {
    verb: "Query.listLedgerCollaborators",
    gql: "Query.listLedgerCollaborators",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_LIST,
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/collaborators",
    mcpResource: "ledgerCollaborators",
    mcpExempt:
      "Exposed as an MCP resource because collaborator inspection is a read. The resource preserves the administrative credential and relationship requirements.",
  },
  {
    verb: "Query.getLedgerCollaboratorPermission",
    gql: "Query.getLedgerCollaboratorPermission",
    class: "admin",
    authorizationAction:
      AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_PERMISSION_READ,
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/collaborators/permission",
    mcpResource: "ledgerCollaboratorPermission",
    mcpExempt:
      "Exposed as an MCP resource because collaborator inspection is a read. The resource preserves the administrative credential and relationship requirements.",
  },
  {
    verb: "Mutation.addOrUpdateLedgerCollaborator",
    gql: "Mutation.addOrUpdateLedgerCollaborator",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_UPDATE,
    rest: "PUT /api-gateway/v1/ledgers/{owner}/{name}/collaborators/{collaborator}",
    mcp: "setLedgerCollaborator",
  },
  {
    verb: "Mutation.deleteLedgerCollaborator",
    gql: "Mutation.deleteLedgerCollaborator",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_DELETE,
    rest: "DELETE /api-gateway/v1/ledgers/{owner}/{name}/collaborators/{collaborator}",
    mcp: "removeLedgerCollaborator",
  },
  {
    verb: "Mutation.leaveLedger",
    gql: "Mutation.leaveLedger",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_LEAVE,
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/leave",
    mcp: "leaveLedger",
  },
];

const LEDGER_READ_ACTION_BY_VERB = {
  "Query.listLedgers": AUTHORIZATION_ACTIONS.LEDGER_CATALOG_READ,
  "Query.listUserOwnedLedgers": AUTHORIZATION_ACTIONS.LEDGER_CATALOG_READ,
  "Query.searchLedgers": AUTHORIZATION_ACTIONS.LEDGER_CATALOG_READ,
  "Query.getLedger": AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
  "Query.ledgerMeta": AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
  "Query.getLedgerJournal": AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
  "Query.getLedgerEntryContext": AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
  "Query.getLedgerPlaintextJournal": AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
  "Query.getLedgerAccountJournal": AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
  "Query.journalEntries": AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
  "Query.getLedgerAccounts": AUTHORIZATION_ACTIONS.LEDGER_ACCOUNTS_READ,
  "Query.getLedgerAccountDirectives":
    AUTHORIZATION_ACTIONS.LEDGER_ACCOUNTS_READ,
  "Query.accountHierarchy": AUTHORIZATION_ACTIONS.LEDGER_ACCOUNTS_READ,
  "Query.getLedgerSourceFiles": AUTHORIZATION_ACTIONS.LEDGER_FILES_READ,
  "Query.getLedgerAssetDownloadUrl": AUTHORIZATION_ACTIONS.LEDGER_FILES_READ,
  "Query.getLedgerArchiveDownloadUrl":
    AUTHORIZATION_ACTIONS.LEDGER_ARCHIVE_READ,
  "Query.getLatestLedgerCommit": AUTHORIZATION_ACTIONS.LEDGER_REPOSITORY_READ,
  "Query.listCommits": AUTHORIZATION_ACTIONS.LEDGER_REPOSITORY_READ,
  "Query.getCommitDetails": AUTHORIZATION_ACTIONS.LEDGER_REPOSITORY_READ,
  "Query.getLedgerOverview": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerIncomeStatement": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerBalanceSheet": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerTrialBalance": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerHoldings": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerRegister": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerCapitalGains": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerAttributes": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerOptions": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerFavaOptions": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerBcioOptions": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerCommodities": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerEvents": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerDocuments": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerPayeeTransactions": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerPayeeAccounts": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerNarrationTransactions":
    AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerErrors": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerManagedPrices": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerCurrencies": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerTags": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerYears": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerLinks": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerNarrations": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerPayees": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerEntriesCountPerType":
    AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerSize": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerPostingsPerAccount":
    AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerAccountLastEntries":
    AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerAccountReport": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.getLedgerIntervalTotals": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  "Query.homeCharts": AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
} as const satisfies Readonly<Record<string, AuthorizationAction>>;

const ledgerReadActionForVerb = (verb: string): AuthorizationAction => {
  const action = (
    LEDGER_READ_ACTION_BY_VERB as Record<string, AuthorizationAction>
  )[verb];
  if (!action) throw new Error(`Unmapped ledger read verb: ${verb}`);
  return action;
};

const LEDGER_READ_VERBS: readonly VerbEntry[] = (
  [
    {
      verb: "Query.listLedgers",
      class: "read",
      gql: "Query.listLedgers",
      rest: "GET /api-gateway/v1/ledgers",
      mcp: "listLedgers",
      mcpResource: "accessibleLedgers",
    },
    {
      verb: "Query.listUserOwnedLedgers",
      class: "read",
      gql: "Query.listUserOwnedLedgers",
      rest: "GET /api-gateway/v1/ledgers/owned",
      mcpResource: "ownedLedgers",
      mcpExempt:
        "Reachable as the ownedLedgers account resource without a ledger target (ADR 0008 D2).",
    },
    {
      verb: "Query.searchLedgers",
      class: "read",
      gql: "Query.searchLedgers",
      rest: "GET /api-gateway/v1/ledgers/search",
      mcpResource: "searchLedgers",
      mcpExempt:
        "Reachable as the searchLedgers account resource with the complete search parameters (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedger",
      class: "read",
      gql: "Query.getLedger",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}",
      mcpResource: "ledgerMetadata",
      mcpExempt:
        "Reachable as the ledgerMetadata resource, preserving the getLedger contract without adding a read tool (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerOverview",
      class: "read",
      gql: "Query.getLedgerOverview",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/overview",
      mcpResource: "ledgerOverview",
      mcpExempt:
        "Reachable through the ledgerOverview resource with the full supported read parameters (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerIncomeStatement",
      class: "read",
      gql: "Query.getLedgerIncomeStatement",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/statements/{statement}",
      mcpResource: "ledgerIncomeStatement",
      mcpExempt:
        "Reachable through the ledgerIncomeStatement resource with the full supported read parameters (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerBalanceSheet",
      class: "read",
      gql: "Query.getLedgerBalanceSheet",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/statements/{statement}",
      mcpResource: "ledgerBalanceSheet",
      mcpExempt:
        "Reachable through the ledgerBalanceSheet resource with the full supported read parameters (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerTrialBalance",
      class: "read",
      gql: "Query.getLedgerTrialBalance",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/trial-balance",
      mcpResource: "ledgerTrialBalance",
      mcpExempt:
        "Reachable as the `ledgerTrialBalance` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerHoldings",
      class: "read",
      gql: "Query.getLedgerHoldings",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/holdings",
      mcpResource: "ledgerHoldings",
      mcpExempt:
        "Reachable as the `ledgerHoldings` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerRegister",
      class: "read",
      gql: "Query.getLedgerRegister",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/register",
      mcpResource: "ledgerRegister",
      mcpExempt:
        "Reachable as the `ledgerRegister` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerCapitalGains",
      class: "read",
      gql: "Query.getLedgerCapitalGains",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/capital-gains",
      mcpResource: "ledgerCapitalGains",
      mcpExempt:
        "Reachable as the `ledgerCapitalGains` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerAttributes",
      class: "read",
      gql: "Query.getLedgerAttributes",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/attributes",
      mcp: "getLedgerContext",
      mcpResource: "ledgerAttributes",
    },
    {
      // GraphQL also nests this read as `Ledger.options` under
      // `Query.getLedger`. Only root fields are op ids, so the root twin is
      // what binds the capability: dropping the REST route or the resource
      // leaves a stale row the coverage test names (w6/m3).
      verb: "Query.getLedgerOptions",
      class: "read",
      gql: "Query.getLedgerOptions",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/options",
      mcpResource: "ledgerOptions",
      mcpExempt:
        "Reachable as the `ledgerOptions` resource rather than a tool: ledger configuration is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      // The root twins of `Ledger.favaOptions` and `Ledger.bcioOptions`, bound
      // the way `getLedgerOptions` is: dropping the REST route or the resource
      // leaves a stale row the coverage test names (w31-routine/m1).
      verb: "Query.getLedgerFavaOptions",
      class: "read",
      gql: "Query.getLedgerFavaOptions",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/fava-options",
      mcpResource: "ledgerFavaOptions",
      mcpExempt:
        "Reachable as the `ledgerFavaOptions` resource rather than a tool: ledger configuration is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerBcioOptions",
      class: "read",
      gql: "Query.getLedgerBcioOptions",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/bcio-options",
      mcpResource: "ledgerBcioOptions",
      mcpExempt:
        "Reachable as the `ledgerBcioOptions` resource rather than a tool: ledger configuration is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerCommodities",
      class: "read",
      gql: "Query.getLedgerCommodities",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/commodities",
      mcpResource: "ledgerCommodities",
      mcpExempt:
        "Reachable as the `ledgerCommodities` resource rather than a tool: a vocabulary read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerEvents",
      class: "read",
      gql: "Query.getLedgerEvents",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/events",
      mcpResource: "ledgerEvents",
      mcpExempt:
        "Reachable as the `ledgerEvents` resource rather than a tool: a vocabulary read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerDocuments",
      class: "read",
      gql: "Query.getLedgerDocuments",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/documents",
      mcpResource: "ledgerDocuments",
      mcpExempt:
        "Reachable through the ledgerDocuments resource with the full supported read parameters (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerPayeeTransactions",
      class: "read",
      gql: "Query.getLedgerPayeeTransactions",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/payee-transactions",
      mcpResource: "ledgerPayeeTransactions",
      mcpExempt:
        "Reachable as the `ledgerPayeeTransactions` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerNarrationTransactions",
      class: "read",
      gql: "Query.getLedgerNarrationTransactions",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/narration-transactions",
      mcpResource: "ledgerNarrationTransactions",
      mcpExempt:
        "Reachable as the `ledgerNarrationTransactions` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerPayeeAccounts",
      class: "read",
      gql: "Query.getLedgerPayeeAccounts",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/payee-accounts",
      mcpResource: "ledgerPayeeAccounts",
      mcpExempt:
        "Reachable as the `ledgerPayeeAccounts` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerErrors",
      class: "read",
      gql: "Query.getLedgerErrors",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/errors",
      mcp: "checkLedger",
      mcpResource: "ledgerErrors",
    },
    {
      verb: "Query.getLedgerManagedPrices",
      class: "read",
      gql: "Query.getLedgerManagedPrices",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/managed-prices",
      mcpResource: "ledgerManagedPrices",
      mcpExempt:
        "Reachable as the `ledgerManagedPrices` resource rather than a tool: price-source status is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerCurrencies",
      class: "read",
      gql: "Query.getLedgerCurrencies",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/currencies",
      mcp: "getLedgerContext",
      mcpResource: "ledgerCurrencies",
    },
    {
      verb: "Query.getLedgerSourceFiles",
      class: "read",
      gql: "Query.getLedgerSourceFiles",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/source-files",
      mcp: "getLedgerContext",
      mcpResource: "ledgerSourceFiles",
    },
    {
      verb: "Query.getLedgerTags",
      class: "read",
      gql: "Query.getLedgerTags",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/tags",
      mcpResource: "ledgerTags",
      mcpExempt:
        "Reachable as the `ledgerTags` resource rather than a tool: a vocabulary read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerYears",
      class: "read",
      gql: "Query.getLedgerYears",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/years",
      mcp: "getLedgerContext",
      mcpResource: "ledgerYears",
    },
    {
      verb: "Query.getLedgerLinks",
      class: "read",
      gql: "Query.getLedgerLinks",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/links",
      mcpResource: "ledgerLinks",
      mcpExempt:
        "Reachable as the `ledgerLinks` resource rather than a tool: a vocabulary read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerNarrations",
      class: "read",
      gql: "Query.getLedgerNarrations",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/narrations",
      mcpResource: "ledgerNarrations",
      mcpExempt:
        "Reachable as the `ledgerNarrations` resource rather than a tool: a vocabulary read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerPayees",
      class: "read",
      gql: "Query.getLedgerPayees",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/payees",
      mcp: "getLedgerContext",
      mcpResource: "ledgerPayees",
    },
    {
      verb: "Query.getLedgerAccountLastEntries",
      class: "read",
      gql: "Query.getLedgerAccountLastEntries",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/account-last-entries",
      mcpResource: "ledgerAccountLastEntries",
      mcpExempt:
        "Reachable as the `ledgerAccountLastEntries` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerEntriesCountPerType",
      class: "read",
      gql: "Query.getLedgerEntriesCountPerType",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/entries-count",
      mcp: "checkLedger",
      mcpResource: "ledgerEntriesCount",
    },
    {
      verb: "Query.getLedgerSize",
      class: "read",
      gql: "Query.getLedgerSize",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/size",
      mcpResource: "ledgerSize",
      // Field-level, so the verb stays on MCP and is not a `directory*` reason.
      mcpExempt: `Reachable as the \`ledgerSize\` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2). The resource leaves out the owner's plan limit \`maxRepoSizeKb\` (w31-routine/512). ${M.directoryPlans}`,
    },
    {
      verb: "Query.getLedgerPostingsPerAccount",
      class: "read",
      gql: "Query.getLedgerPostingsPerAccount",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/postings-per-account",
      mcpResource: "ledgerPostingsPerAccount",
      mcpExempt:
        "Reachable as the `ledgerPostingsPerAccount` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerAccountReport",
      class: "read",
      gql: "Query.getLedgerAccountReport",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/account-report",
      mcpResource: "ledgerAccountReport",
      mcpExempt:
        "Reachable as the `ledgerAccountReport` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerIntervalTotals",
      class: "read",
      gql: "Query.getLedgerIntervalTotals",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/interval-totals",
      mcpResource: "ledgerIntervalTotals",
      mcpExempt:
        "Reachable as the `ledgerIntervalTotals` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerJournal",
      class: "read",
      gql: "Query.getLedgerJournal",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/journal",
      // A tool as well as the resource under ADR 019 D7: getEntryContext and
      // the entry-source tools take an entry hash, and a host that never reads
      // resources gets one only from this tool's output (w6/008).
      mcp: "listLedgerEntries",
      mcpResource: "ledgerJournal",
    },
    {
      verb: "Query.getLedgerEntryContext",
      class: "read",
      gql: "Query.getLedgerEntryContext",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/entry-context",
      mcp: "getEntryContext",
      mcpResource: "ledgerEntryContext",
    },
    {
      verb: "Query.getLedgerPlaintextJournal",
      class: "read",
      gql: "Query.getLedgerPlaintextJournal",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/plaintext-journal",
      mcpResource: "ledgerPlaintextJournal",
      mcpExempt:
        "Reachable as the ledgerPlaintextJournal resource with the corresponding journal/source contract (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerAccountJournal",
      class: "read",
      gql: "Query.getLedgerAccountJournal",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/account-journal",
      mcpResource: "ledgerAccountJournal",
      mcpExempt:
        "Reachable as the ledgerAccountJournal resource with the corresponding journal/source contract (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerAccounts",
      class: "read",
      gql: "Query.getLedgerAccounts",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/accounts",
      mcp: "getLedgerContext",
      mcpResource: "ledgerAccounts",
    },
    {
      verb: "Query.getLedgerAccountDirectives",
      class: "read",
      gql: "Query.getLedgerAccountDirectives",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/account-directives",
      mcpResource: "ledgerAccountDirectives",
      mcpExempt:
        "Reachable as the `ledgerAccountDirectives` resource rather than a tool: an analysis read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    },
    {
      verb: "Query.getLedgerAssetDownloadUrl",
      class: "read",
      gql: "Query.getLedgerAssetDownloadUrl",
      rest: "GET /api-gateway/v1/asset-download-url",
      mcpResource: "ledgerAssetDownloadUrl",
      mcpExempt:
        "Asset URL discovery is available through an MCP resource with the same protected ledger lookup and presigning service.",
    },
    {
      verb: "Query.getLedgerArchiveDownloadUrl",
      class: "read",
      gql: "Query.getLedgerArchiveDownloadUrl",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/archive-download-url",
      mcpResource: "ledgerArchiveDownloadUrl",
      mcpExempt:
        "Archive URL discovery is available through an MCP resource. The URL still requires an authorized HTTP fetch and does not replace MCP archive-byte delivery.",
    },
    {
      verb: "Query.getLatestLedgerCommit",
      class: "read",
      gql: "Query.getLatestLedgerCommit",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/latest-commit",
      mcp: "checkLedger",
      mcpResource: "latestLedgerCommit",
    },
    {
      verb: "Query.listCommits",
      class: "read",
      gql: "Query.listCommits",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/commits",
      mcpResource: "ledgerCommits",
      mcpExempt:
        "Reachable through the ledgerCommits resource with the original commit contract (ADR 0008 D2).",
    },
    {
      verb: "Query.getCommitDetails",
      class: "read",
      gql: "Query.getCommitDetails",
      rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/commit-details",
      mcpResource: "ledgerCommitDetails",
      mcpExempt:
        "Reachable through the ledgerCommitDetails resource with the original commit contract (ADR 0008 D2).",
    },
    // Legacy resolvers, kept for older mobile builds.
    {
      verb: "Query.ledgerMeta",
      class: "read",
      gql: "Query.ledgerMeta",
      restExempt: R.legacyRetired,
      mcpExempt: M.compatOnly,
    },
    gqlOnly("Query.accountHierarchy", "read", R.legacy, M.dashboardShaped),
    gqlOnly("Query.homeCharts", "read", R.legacy, M.dashboardShaped),
    {
      verb: "Query.journalEntries",
      class: "read",
      gql: "Query.journalEntries",
      restExempt: R.legacyRetired,
      mcpExempt: M.compatOnly,
    },
  ] satisfies readonly VerbEntry[]
).map((entry) => ({
  ...entry,
  authorizationAction: ledgerReadActionForVerb(entry.verb),
}));

const LEDGER_WRITE_ACTION_BY_VERB = {
  "Mutation.starLedger": AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_CREATE,
  "Mutation.unstarLedger": AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_DELETE,
  "Mutation.bulkEntries": AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
  "Mutation.insertReceiptTransaction":
    AUTHORIZATION_ACTIONS.ASSISTED_RECEIPT_INSERT,
  "Mutation.deleteLedgerEntrySourceSlice":
    AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
  "Mutation.deleteMultipleLedgerEntrySourceSlices":
    AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
  "Mutation.updateLedgerEntrySourceSlice":
    AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
  "Mutation.addEntries": AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
  // Appending Beancount text is the same capability as appending structured
  // entries, in the dialect an agent already writes (w2/m28:t005). Same
  // canonical action, so the dialect is never the authorization ceiling.
  "Mutation.appendLedgerText": AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
  "Mutation.renameLedgerFile": AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
  // Rewrites every loaded file that names the account (w1/m43).
  "Mutation.renameLedgerAccount": AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
  // Creates the target file and can add its include line (w1/m45).
  "Mutation.moveLedgerEntrySources": AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
  // Undoing a commit writes the files it touched, so it is a file write.
  "Mutation.revertLedgerCommit": AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
  // Not a content write, but it spends an upstream fetch shared across every
  // ledger on the node (ADR 015 §5), so it takes the ledger's write
  // capability: read-only and anonymous viewers of a public ledger cannot
  // trigger one.
  "Mutation.refreshLedgerManagedPrices":
    AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
} as const satisfies Readonly<Record<string, AuthorizationAction>>;

const ledgerWriteActionForVerb = (verb: string): AuthorizationAction => {
  const action = (
    LEDGER_WRITE_ACTION_BY_VERB as Record<string, AuthorizationAction>
  )[verb];
  if (!action) throw new Error(`Unmapped ledger write verb: ${verb}`);
  return action;
};

const LEDGER_WRITE_VERBS: readonly VerbEntry[] = [
  {
    verb: "Mutation.starLedger",
    gql: "Mutation.starLedger",
    class: "write" as const,
    rest: "PUT /api-gateway/v1/ledgers/{owner}/{name}/star",
    mcp: "setLedgerStar",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_CREATE,
  },
  {
    verb: "Mutation.unstarLedger",
    gql: "Mutation.unstarLedger",
    class: "write" as const,
    rest: "DELETE /api-gateway/v1/ledgers/{owner}/{name}/star",
    mcp: "setLedgerStar",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_DELETE,
  },
  {
    verb: "Mutation.bulkEntries",
    class: "write" as const,
    gql: "Mutation.bulkEntries",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/entries",
    mcp: "addLedgerEntries",
  },
  {
    verb: "Mutation.insertReceiptTransaction",
    class: "write" as const,
    gql: "Mutation.insertReceiptTransaction",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/import/insert-receipt",
    mcp: "insertReceiptTransaction",
  },
  {
    verb: "Mutation.deleteLedgerEntrySourceSlice",
    class: "write" as const,
    gql: "Mutation.deleteLedgerEntrySourceSlice",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/entry-source/delete",
    mcp: "deleteEntrySource",
  },
  {
    verb: "Mutation.deleteMultipleLedgerEntrySourceSlices",
    class: "write" as const,
    gql: "Mutation.deleteMultipleLedgerEntrySourceSlices",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/entry-source/delete-many",
    mcp: "deleteEntrySources",
  },
  {
    verb: "Mutation.moveLedgerEntrySources",
    class: "write" as const,
    gql: "Mutation.moveLedgerEntrySources",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/entries/move",
    mcp: "moveEntrySources",
  },
  {
    verb: "Mutation.updateLedgerEntrySourceSlice",
    class: "write" as const,
    gql: "Mutation.updateLedgerEntrySourceSlice",
    rest: "PUT /api-gateway/v1/ledgers/{owner}/{name}/entry-source",
    mcp: "updateEntrySource",
  },
  {
    verb: "Mutation.addEntries",
    class: "write" as const,
    gql: "Mutation.addEntries",
    restExempt: R.legacyRetired,
    mcpExempt: M.compatOnly,
  },
  {
    verb: "Mutation.appendLedgerText",
    class: "write" as const,
    gql: "Mutation.appendLedgerText",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/directives/text",
    mcp: "appendLedgerText",
  },
  {
    verb: "Mutation.renameLedgerFile",
    class: "write" as const,
    gql: "Mutation.renameLedgerFile",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/rename-file",
    mcp: "renameLedgerFile",
  },
  {
    verb: "Mutation.renameLedgerAccount",
    class: "write" as const,
    gql: "Mutation.renameLedgerAccount",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/rename-account",
    mcp: "renameAccount",
  },
  {
    verb: "Mutation.revertLedgerCommit",
    class: "write" as const,
    gql: "Mutation.revertLedgerCommit",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/revert-commit",
    mcp: "revertCommit",
  },
  {
    verb: "Mutation.refreshLedgerManagedPrices",
    class: "write" as const,
    gql: "Mutation.refreshLedgerManagedPrices",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/managed-prices/refresh",
    mcp: "refreshManagedPrices",
  },
].map((entry) => ({
  ...entry,
  authorizationAction: ledgerWriteActionForVerb(entry.verb),
}));

/**
 * The verbs that reach more than one surface.
 *
 * `ledger.queryShellText` is the worked example of ADR 0006 D1: one service
 * method (`LedgerShellService.queryShellText`) with two adapters, so the
 * GraphQL field and the MCP tool cannot disagree about authorization or data.
 *
 * File aliases use different domain implementations (`LedgerRepoService` for
 * MCP and `LedgerWorkflow` for GraphQL/REST), but both protected boundaries
 * select the same canonical action before touching Fava. The rows below make
 * that transport-to-action equivalence executable.
 */
/**
 * API-key management on GraphQL and REST (ADR 0006 D6, w1/m22). MCP carried
 * it as the grouped `manageApiKeys` tool until 2026-10-09, when directory
 * policy withdrew it (ADR 019 amendment, w1/m36).
 *
 * The operational class remains `admin` for rate limiting. The independent
 * canonical action tells the legacy scope gate to defer the final decision to
 * the PDP without changing the operation's risk budget.
 */
const API_KEY_VERBS: readonly VerbEntry[] = [
  {
    verb: "apikeys.create",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_CREATE,
    gql: "Mutation.createApiKey",
    rest: "POST /api-gateway/v1/api-keys",
    mcpExempt: M.directoryCredentials,
  },
  {
    verb: "apikeys.list",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_LIST,
    gql: "Query.apiKeys",
    rest: "GET /api-gateway/v1/api-keys",
    mcpExempt: M.directoryCredentials,
  },
  {
    verb: "apikeys.revoke",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_REVOKE,
    gql: "Mutation.revokeApiKey",
    rest: "DELETE /api-gateway/v1/api-keys/{id}",
    mcpExempt: M.directoryCredentials,
  },
  {
    // RFC 7662 token introspection (ADR 0017).
    verb: "credentials.introspect",
    class: "admin",
    authorizationAction: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_INTROSPECT,
    gql: "Query.introspectToken",
    rest: "POST /api-gateway/v1/token/introspect",
    mcpExempt:
      "The caller is a token *validator* — a gateway, a proxy, an agent runtime's auth layer — deciding whether to admit a request it is holding. An MCP client is the thing being validated, not the thing validating, and it already learns its credential is dead from the next call's 401. Adding a tool would spend the deliberately-small tool budget (ADR 0008 D5) on a question no agent's ledger work asks. This is a shape argument; since 2026-10-09 credentials are also withheld from MCP by directory policy (ADR 019 amendment).",
  },
];

const CROSS_SURFACE_VERBS: readonly VerbEntry[] = [
  {
    verb: "ledger.queryShellText",
    class: "read",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_SHELL_READ,
    gql: "Query.queryShellText",
    mcp: "runBqlQuery",
    // Read-classed despite being a POST. The class comes from this table, not
    // from the method, and it has to: an op absent from the table defaults to
    // `write`, so a BQL query — which changes nothing — would demand
    // `ledger.write` on the strength of its verb alone. The body is a POST
    // because a BQL statement does not belong in a URL, not because it writes.
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/query",
  },
  {
    verb: "ledger.queryShell",
    class: "read",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_SHELL_READ,
    gql: "Query.queryShell",
    // Same endpoint as `queryShellText`, chosen by `Accept`: JSON returns the
    // typed table, `text/plain` the shell's own rendering. One route, one
    // service call, two representations — so both verbs point at it.
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/query",
    mcp: "runBqlQueryStructured",
  },
  {
    verb: "ledger.listDirContent",
    class: "read",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_FILES_READ,
    gql: "Query.getLedgerDirContent",
    mcp: "listLedgerFiles",
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/files",
  },
  {
    verb: "ledger.readFiles",
    class: "read",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_FILES_READ,
    gql: "Query.getLedgerFile",
    mcp: "readLedgerFiles",
    mcpResource: "ledgerFile",
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/files/{*path}",
  },
  // One row per kind of file write, each with its own GraphQL mutation and MCP
  // tool (w1/m38). REST's `PUT` both creates and replaces, so the create and
  // update rows share it.
  {
    verb: "ledger.editFiles.create",
    class: "write",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
    gql: "Mutation.createLedgerFile",
    mcp: "createLedgerFiles",
    rest: "PUT /api-gateway/v1/ledgers/{owner}/{name}/files/{*path}",
  },
  {
    verb: "ledger.editFiles.update",
    class: "write",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
    gql: "Mutation.updateLedgerFile",
    mcp: "updateLedgerFiles",
    rest: "PUT /api-gateway/v1/ledgers/{owner}/{name}/files/{*path}",
  },
  {
    verb: "ledger.editFiles.delete",
    class: "write",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
    gql: "Mutation.deleteLedgerFile",
    mcp: "deleteLedgerFiles",
    rest: "DELETE /api-gateway/v1/ledgers/{owner}/{name}/files/{*path}",
  },
  {
    verb: "ledger.downloadArchive",
    class: "read",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_ARCHIVE_READ,
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/archive/{archive}",
    gqlExempt: G.bytesNotFields,
    mcpResource: "ledgerArchive",
    mcpExempt:
      "Archive bytes are delivered by the MCP resource as a base64 blob with per-call authorization, archive selection, and the shared download budget. A blob is one JSON-RPC message held whole in memory, so it is capped at `MCP_ARCHIVE_BLOB_MAX_BYTES`; a larger archive is refused with a hint to the `ledgerArchiveDownloadUrl` resource, whose REST URL streams.",
  },
  {
    // The MCP resource's streaming spelling (w23-routine/026): the same bytes for a
    // client that holds only an MCP-audience token and an archive past the
    // blob cap.
    verb: "ledger.downloadArchive.mcp",
    class: "read",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_ARCHIVE_READ,
    rest: "GET /api-gateway/mcp/archive/{owner}/{name}/{archive}",
    gqlExempt: G.bytesNotFields,
    mcpResource: "ledgerArchive",
    mcpExempt:
      "This is the MCP resource's own streaming path (w23-routine/026, ADR 0007 amendment): the `ledgerArchive` resource delivers the same bytes as a base64 blob up to `MCP_ARCHIVE_BLOB_MAX_BYTES`, and this route streams any size, reached through the `ledgerArchiveDownloadUrl` resource. It is not a JSON-RPC operation an MCP tool or resource could wrap.",
  },
  {
    // The pre-v1 spelling, superseded and marked deprecated in the spec. Kept
    // classified while it is still mounted: a route nobody classifies is a
    // route the coverage test has to be told to ignore, which is worse.
    verb: "ledger.downloadArchive.legacy",
    class: "read",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_ARCHIVE_READ,
    rest: "GET /api-gateway/ledgers/{ledgerId}/archive/{archive}",
    gqlExempt: G.bytesNotFields,
    mcpExempt: M.compatOnly,
  },
];

const SOCIAL_DISCOVERY_BINDINGS: Record<
  string,
  { rest: string; mcpResource: string }
> = {
  "Query.getUserProfile": {
    rest: "GET /api-gateway/v1/social/profile",
    mcpResource: "publicUserProfile",
  },
  "Query.getUserRepositories": {
    rest: "GET /api-gateway/v1/social/repositories",
    mcpResource: "userRepositories",
  },
  "Query.getUserFollowers": {
    rest: "GET /api-gateway/v1/social/followers",
    mcpResource: "userFollowers",
  },
  "Query.getUserFollowing": {
    rest: "GET /api-gateway/v1/social/following",
    mcpResource: "userFollowing",
  },
  "Query.getUserStarredRepos": {
    rest: "GET /api-gateway/v1/social/starred-repositories",
    mcpResource: "userStarredRepos",
  },
};

const GITEA_SOCIAL_VERBS: readonly VerbEntry[] = [
  {
    verb: "Query.getFeed",
    gql: "Query.getFeed",
    class: "read",
    rest: "GET /api-gateway/v1/account/feed",
    mcpResource: "getFeed",
    mcpExempt: "Exposed as an MCP resource; feed reads need no action tool.",
    authorizationAction: AUTHORIZATION_ACTIONS.USER_SOCIAL_FEED_READ,
  },
  ...Object.entries(SOCIAL_PUBLIC_EXCLUSIONS).map(([gql, reason]) => {
    const binding = SOCIAL_DISCOVERY_BINDINGS[gql];
    if (!binding) {
      // A new public exclusion must decide its REST/MCP surface explicitly
      // rather than inheriting a blanket excuse from a silent fallback.
      throw new Error(`op-class: ${gql} has no social discovery binding`);
    }
    return {
      verb: gql,
      gql,
      class: "public" as const,
      ...binding,
      mcpExempt:
        "Exposed as a public MCP resource; social discovery needs no action tool.",
      nonPdpReason: reason,
    };
  }),
  {
    ...gqlOnly("Mutation.followUser", "write", R.giteaSocial, M.notAgentShaped),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_SOCIAL_FOLLOW_CREATE,
  },
  {
    ...gqlOnly(
      "Mutation.unfollowUser",
      "write",
      R.giteaSocial,
      M.notAgentShaped,
    ),
    authorizationAction: AUTHORIZATION_ACTIONS.USER_SOCIAL_FOLLOW_DELETE,
  },
  {
    verb: "Query.getPullRequestDetails",
    gql: "Query.getPullRequestDetails",
    class: "read" as const,
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/pull-requests/{prNumber}",
    mcpResource: "pullRequestDetails",
    mcpExempt:
      "Pull request inspection is exposed through an MCP resource with the same protected workflow.",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_READ,
  },
  {
    verb: "Mutation.createPullRequestFromPatch",
    gql: "Mutation.createPullRequestFromPatch",
    class: "write" as const,
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/pull-requests",
    mcp: "createPullRequest",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_CREATE,
  },
  {
    verb: "Mutation.approvePullRequest",
    gql: "Mutation.approvePullRequest",
    class: "write" as const,
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/pull-requests/{prNumber}/approve",
    mcp: "mergePullRequest",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_APPROVE,
  },
  {
    verb: "Mutation.rejectPullRequest",
    gql: "Mutation.rejectPullRequest",
    class: "write" as const,
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/pull-requests/{prNumber}/reject",
    mcp: "rejectPullRequest",
    authorizationAction: AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_REJECT,
  },
];

const LLM_VERBS: readonly VerbEntry[] = [
  {
    verb: "Query.suggestTransactionCategories",
    class: "read",
    gql: "Query.suggestTransactionCategories",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/import/suggest-categories",
    mcpResource: "transactionCategorySuggestions",
    mcpExempt:
      "Read exposed as an MCP resource instead of a tool (ADR 0008 D2); the structured transaction list arrives as one JSON-encoded query parameter.",
    authorizationAction: AUTHORIZATION_ACTIONS.ASSISTED_CATEGORIES_SUGGEST,
  },
  // Parsing mutations retain write-class transport budgets. Their canonical
  // PDP actions permit read capability and enforce ownership/quota independently;
  // the operation class is not a credential ceiling, so their MCP tools declare
  // `ledger.read` (`mcpToolSecuritySchemes`, w31-routine/004).
  {
    verb: "Mutation.parseFile",
    class: "write",
    gql: "Mutation.parseFile",
    rest: "POST /api-gateway/v1/import/parse-file",
    mcp: "parseFile",
    authorizationAction: AUTHORIZATION_ACTIONS.ASSISTED_FILE_PARSE,
  },
  {
    verb: "Mutation.parseReceipt",
    class: "write",
    gql: "Mutation.parseReceipt",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/import/parse-receipt",
    mcp: "parseReceipt",
    authorizationAction: AUTHORIZATION_ACTIONS.ASSISTED_RECEIPT_PARSE,
  },
  {
    verb: "Query.aiCfoUsage",
    class: "read",
    gql: "Query.aiCfoUsage",
    rest: "GET /api-gateway/v1/account/ai-cfo-usage",
    mcpExempt: M.directoryPlans,
    authorizationAction: AUTHORIZATION_ACTIONS.USER_AI_USAGE_READ,
  },
];

const ASSET_VERBS: readonly VerbEntry[] = [
  {
    verb: "Query.generateTempAssetDownloadUrl",
    class: "read",
    gql: "Query.generateTempAssetDownloadUrl",
    rest: "GET /api-gateway/v1/temp-assets/download-url",
    mcpResource: "tempAssetDownloadUrl",
    mcpExempt: "Read exposed as an MCP resource instead of a tool.",
    authorizationAction: AUTHORIZATION_ACTIONS.TEMP_ASSET_DOWNLOAD_READ,
  },
  {
    verb: "Mutation.generateTempAssetUploadUrl",
    class: "write",
    gql: "Mutation.generateTempAssetUploadUrl",
    rest: "POST /api-gateway/v1/temp-assets/upload-url",
    mcp: "generateTempAssetUploadUrl",
    authorizationAction: AUTHORIZATION_ACTIONS.TEMP_ASSET_UPLOAD_CREATE,
  },
];

/**
 * Plaid. The binding itself is `admin` — it attaches a bank credential to a
 * ledger — and so are the reads of it, which echo institution and item status.
 * The transaction verbs on the other side of the binding are ordinary
 * read/write ledger data.
 */
const PLAID_VERBS: readonly VerbEntry[] = [
  {
    verb: "Query.getPlaidItems",
    class: "admin",
    gql: "Query.getPlaidItems",
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/banks",
    mcp: "listBankConnections",
    mcpResource: "bankList",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_CONNECTIONS_LIST,
  },
  {
    verb: "Query.getPlaidItem",
    class: "admin",
    gql: "Query.getPlaidItem",
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/banks/{itemId}",
    mcpResource: "bank",
    mcpExempt:
      "Reachable as the `bank` resource rather than a tool: a bank read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_CONNECTION_READ,
  },
  {
    verb: "Query.getPlaidAccounts",
    class: "admin",
    gql: "Query.getPlaidAccounts",
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/banks/{itemId}/accounts",
    mcpResource: "bankAccountsForItem",
    mcpExempt:
      "Reachable as the `bankAccountsForItem` resource rather than a tool: a bank read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_ACCOUNTS_READ,
  },
  {
    verb: "Query.getPlaidAccountsForLedger",
    class: "admin",
    gql: "Query.getPlaidAccountsForLedger",
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/bank-accounts",
    mcp: "listBankConnections",
    mcpResource: "bankAccounts",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_ACCOUNTS_READ,
  },
  {
    ...gqlOnly(
      "Mutation.createPlaidLinkToken",
      "admin",
      R.plaidBinding,
      M.plaidBinding,
    ),
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_LINK_CREATE,
  },
  {
    ...gqlOnly(
      "Mutation.createPlaidUpdateModeLinkToken",
      "admin",
      R.plaidBinding,
      M.plaidBinding,
    ),
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_LINK_UPDATE,
  },
  {
    ...gqlOnly(
      "Mutation.exchangePlaidPublicToken",
      "admin",
      R.plaidBinding,
      M.plaidBinding,
    ),
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_LINK_EXCHANGE,
  },
  {
    verb: "Mutation.unlinkPlaidItem",
    class: "admin",
    gql: "Mutation.unlinkPlaidItem",
    rest: "DELETE /api-gateway/v1/ledgers/{owner}/{name}/banks/{itemId}",
    mcp: "unlinkBankConnection",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_CONNECTION_UNLINK,
  },
  {
    verb: "Mutation.reconcilePlaidAccounts",
    class: "admin",
    gql: "Mutation.reconcilePlaidAccounts",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/banks/{itemId}/reconcile",
    mcp: "reconcileBankAccounts",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_ACCOUNTS_RECONCILE,
  },
  {
    verb: "Mutation.updatePlaidAccountMapping",
    class: "admin",
    gql: "Mutation.updatePlaidAccountMapping",
    rest: "PUT /api-gateway/v1/ledgers/{owner}/{name}/bank-accounts/{accountId}/mapping",
    mcp: "mapBankAccount",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_ACCOUNT_MAPPING_UPDATE,
  },
  {
    verb: "Mutation.updatePlaidAccountCurrency",
    class: "admin",
    gql: "Mutation.updatePlaidAccountCurrency",
    rest: "PUT /api-gateway/v1/ledgers/{owner}/{name}/bank-accounts/{accountId}/currency",
    mcp: "setBankAccountCurrency",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_ACCOUNT_CURRENCY_UPDATE,
  },
  {
    verb: "Mutation.refreshPlaidItemStatus",
    class: "admin",
    gql: "Mutation.refreshPlaidItemStatus",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/banks/{itemId}/refresh",
    mcp: "refreshBankConnection",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_CONNECTION_STATUS_REFRESH,
  },
  {
    verb: "Query.getUnsyncedPlaidTransactions",
    class: "read",
    gql: "Query.getUnsyncedPlaidTransactions",
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/bank-transactions/unsynced",
    mcp: "listStagedBankTransactions",
    mcpResource: "bankUnsyncedTransactions",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_READ,
  },
  {
    verb: "Query.suggestPlaidTransactionCategories",
    class: "read",
    gql: "Query.suggestPlaidTransactionCategories",
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/bank-transactions/suggested-categories",
    mcpResource: "bankSuggestedCategories",
    mcpExempt:
      "Reachable as the `bankSuggestedCategories` resource rather than a tool: a bank read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    authorizationAction:
      AUTHORIZATION_ACTIONS.BANK_TRANSACTION_CATEGORIES_SUGGEST,
  },
  {
    verb: "Query.suggestPlaidAccountMapping",
    class: "read",
    gql: "Query.suggestPlaidAccountMapping",
    rest: "GET /api-gateway/v1/ledgers/{owner}/{name}/banks/{itemId}/suggested-mapping",
    mcpResource: "bankSuggestedMapping",
    mcpExempt:
      "Reachable as the `bankSuggestedMapping` resource rather than a tool: a bank read is context a client fetches, not an action a model decides to take (ADR 0008 D2).",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_ACCOUNT_MAPPING_SUGGEST,
  },
  {
    verb: "Mutation.syncPlaidTransactions",
    class: "write",
    gql: "Mutation.syncPlaidTransactions",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/banks/{itemId}/sync",
    mcp: "syncBankTransactions",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SYNC,
  },
  {
    verb: "Mutation.submitPlaidTransactionsToLedger",
    class: "write",
    gql: "Mutation.submitPlaidTransactionsToLedger",
    rest: "POST /api-gateway/v1/ledgers/{owner}/{name}/bank-transactions/submit",
    mcp: "importStagedBankTransactions",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SUBMIT,
  },
  {
    verb: "Mutation.deletePlaidTransactions",
    class: "write",
    gql: "Mutation.deletePlaidTransactions",
    rest: "DELETE /api-gateway/v1/ledgers/{owner}/{name}/bank-transactions",
    mcp: "discardStagedBankTransactions",
    authorizationAction: AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_DELETE,
  },
];

/**
 * The AI routes stay in the expensive-operation `write` rate bucket. Their
 * explicit authorization actions, rather than this operational class, decide
 * whether a delegated credential needs read or write capability.
 */
const AI_ROUTE_VERBS: readonly VerbEntry[] = [
  {
    verb: "ai.agent",
    class: "write",
    authorizationAction: AUTHORIZATION_ACTIONS.AI_LEDGER_ASK,
    rest: "POST /api-gateway/agent",
    gqlExempt: G.streamingOnly,
    mcpExempt: M.transportOnly,
  },
  {
    verb: "ai.openaiChatCompletions",
    class: "write",
    authorizationAction: AUTHORIZATION_ACTIONS.AI_MODEL_INVOKE,
    rest: "POST /api-gateway/ai/openai/chat/completions",
    gqlExempt: G.wireCompat,
    mcpExempt: M.transportOnly,
  },
];

/** The whole matrix, in one list. */
export const VERB_TABLE: readonly VerbEntry[] = [
  ...API_KEY_VERBS,
  ...ACCOUNT_VERBS,
  ...AUTH_VERBS,
  ...BILLING_VERBS,
  ...PROBE_VERBS,
  ...LEDGER_ADMIN_VERBS,
  ...LEDGER_READ_VERBS,
  ...LEDGER_WRITE_VERBS,
  ...CROSS_SURFACE_VERBS,
  ...GITEA_SOCIAL_VERBS,
  ...LLM_VERBS,
  ...ASSET_VERBS,
  ...PLAID_VERBS,
  ...AI_ROUTE_VERBS,
];

/**
 * Protected actions invoked below a transport root rather than represented by
 * their own GraphQL/REST/MCP alias. Keeping the reasons executable makes an
 * orphan action a CI failure instead of an undocumented compatibility path.
 */
export const DIRECT_ONLY_ACTIONS: Readonly<
  Partial<Record<AuthorizationAction, string>>
> = {
  [AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_STATUS_READ]:
    "GraphQL resolves Ledger.isStarred as a nested field after the root ledger read; the field-level service call authorizes independently and audits with the canonical action fallback.",
  [AUTHORIZATION_ACTIONS.AI_LEDGER_AGENT]:
    "The agent route first authorizes read access, then uses this action as an optional write-authority upgrade; it is not a separate transport operation.",
  [AUTHORIZATION_ACTIONS.BANK_WEBHOOK_ITEM_APPLY]:
    "The signed Plaid webhook ingress resolves the current item binding, then this background-only action authorizes each protected item mutation before domain work.",
  [AUTHORIZATION_ACTIONS.BANK_WEBHOOK_ACCESS_REVOKE]:
    "The signed Plaid webhook ingress resolves the current item row, then this background-only action authorizes removing the bank or the account from which its user has taken access away at Plaid.",
};

// ---------------------------------------------------------------------------
// Lookup
// ---------------------------------------------------------------------------

function buildOpIndex(): ReadonlyMap<string, VerbEntry> {
  const index = new Map<string, VerbEntry>();
  const claim = (opId: string, entry: VerbEntry, spansVerbs = false) => {
    const existing = index.get(opId);
    // One transport id must always have one operational class. An MCP tool
    // may still span several verbs of that class: `getLedgerContext` and
    // `checkLedger` read several in one call, and `setLedgerStar` stars or
    // unstars by its `starred` flag. Such a tool deliberately has no
    // transport-level canonical action; each service method it calls makes
    // its own PDP decision before domain work. No tool selects among verbs by
    // an `operation` argument (ADR 019, 2026-10-18; mcp-tool-list.test.ts).
    if (existing && existing.class !== entry.class) {
      throw new Error(
        `op-class: ${opId} has conflicting entries (${existing.verb}, ${entry.verb})`,
      );
    }
    if (
      existing &&
      existing.authorizationAction !== entry.authorizationAction
    ) {
      if (!spansVerbs) {
        throw new Error(
          `op-class: ${opId} has conflicting entries (${existing.verb}, ${entry.verb})`,
        );
      }
      index.set(opId, { ...existing, authorizationAction: undefined });
      return;
    }
    index.set(opId, entry);
  };
  const verbs = new Map(VERB_TABLE.map((entry) => [entry.verb, entry]));
  for (const entry of VERB_TABLE) {
    if (entry.budgetOf) {
      const target = verbs.get(entry.budgetOf);
      if (!target || target.class !== entry.class || target.budgetOf) {
        throw new Error(
          `op-class: ${entry.verb} spends the budget of ${entry.budgetOf}, which must be a classified verb of the same class with a budget of its own`,
        );
      }
    }
    if (entry.gql) claim(gqlOpId(entry.gql), entry);
    if (entry.rest) claim(restOpId(...splitRest(entry.rest)), entry);
    if (entry.mcp) claim(mcpOpId(entry.mcp), entry, true);
    if (entry.mcpResource) claim(mcpResourceOpId(entry.mcpResource), entry);
  }
  return index;
}

function splitRest(rest: string): [string, string] {
  const at = rest.indexOf(" ");
  if (at < 0) {
    throw new Error(`op-class: malformed rest entry "${rest}"`);
  }
  return [rest.slice(0, at), rest.slice(at + 1)];
}

const OP_INDEX = buildOpIndex();

/** Every op id the table classifies, for the coverage test's reverse check. */
export const classifiedOpIds = (): readonly string[] => [...OP_INDEX.keys()];

/** Canonical action for a GraphQL/REST/MCP alias, when it is PDP-routed. */
export const authorizationActionForOp = (
  opId: string,
): AuthorizationAction | undefined => OP_INDEX.get(opId)?.authorizationAction;

export interface OpClassification {
  readonly class: OpClass;
  /** False when the op is absent from the table and defaulted to `write`. */
  readonly found: boolean;
  readonly verb?: string;
  /** The verb whose budget and bucket this op spends, when not its own. */
  readonly budgetOf?: string;
  readonly authorizationAction?: AuthorizationAction;
}

/**
 * Classify an op id, defaulting an unknown one to `write` (ADR 0006 D3).
 *
 * The default is not a mechanical GET/Query heuristic applied at runtime: the
 * heuristic's job was to seed the table, and once seeded, guessing again at
 * request time would only make a forgotten entry look handled. An unclassified
 * op is a bug, so it gets the strictest ordinary class and a warning, and the
 * coverage test turns it red long before it reaches production.
 */
export function classifyOp(opId: string): OpClassification {
  const entry = OP_INDEX.get(opId);
  if (!entry) {
    return { class: "write", found: false };
  }
  return {
    class: entry.class,
    found: true,
    verb: entry.verb,
    ...(entry.budgetOf && { budgetOf: entry.budgetOf }),
    ...(entry.authorizationAction && {
      authorizationAction: entry.authorizationAction,
    }),
  };
}

// ---------------------------------------------------------------------------
// Enforcement
// ---------------------------------------------------------------------------

export interface ScopeDecision {
  readonly opId: string;
  readonly opClass: OpClass;
  /** False when the op was defaulted rather than looked up. */
  readonly classified: boolean;
  /** Present when the centralized PDP, not this legacy gate, decides access. */
  readonly authorizationAction?: AuthorizationAction;
  /** The scope that would satisfy this op, or null when none can. */
  readonly requiredScope: ApiScope | null;
  readonly allowed: boolean;
  /** Human-readable refusal, present only when `allowed` is false. */
  readonly denyReason?: string;
  /** Actionable remediation hint, present only when `allowed` is false. */
  readonly hint?: string;
}

/**
 * Decide, without acting. Separated from {@link requireScopeClass} so shadow
 * mode, the surfaces' differing refusal dialects, and the tests all read the
 * same decision rather than three lookalikes.
 *
 * An absent identity is allowed through: authentication is a separate question
 * from authorization, and the route or resolver behind this gate is the thing
 * that knows whether it needs a caller at all. Denying here would turn every
 * public route into a 403.
 */
export function evaluateScope(
  identity: Identity | undefined,
  opId: string,
): ScopeDecision {
  const { class: opClass, found, authorizationAction } = classifyOp(opId);
  const requiredScope = SCOPE_FOR_CLASS[opClass];
  const base = {
    opId,
    opClass,
    classified: found,
    requiredScope,
    ...(authorizationAction && { authorizationAction }),
  };

  if (!identity) {
    return { ...base, allowed: true };
  }
  // Interactive first-party and trusted workload callers may reach operations
  // outside the delegated scope vocabulary. OAuth/API keys remain delegated
  // even when their effective capability set happens to contain every class.
  if (identityAssurance(identity).type !== "delegated") {
    return { ...base, allowed: true };
  }
  if (opClass === "public") {
    return { ...base, allowed: true };
  }
  if (authorizationAction) {
    return { ...base, allowed: true };
  }
  if (requiredScope === null) {
    return {
      ...base,
      allowed: false,
      denyReason:
        "This operation is not part of the API scope vocabulary and is reachable only from a browser session",
      hint: "This operation accepts a signed-in browser session.",
    };
  }
  if (opClass !== "read" && opClass !== "write" && opClass !== "admin") {
    return {
      ...base,
      allowed: false,
      denyReason: "This operation is not available to this credential",
    };
  }
  if (!identityHasCapability(identity, opClass)) {
    return {
      ...base,
      allowed: false,
      denyReason: `This operation requires the "${requiredScope}" scope`,
      hint: `Use a credential that holds the "${requiredScope}" scope.`,
    };
  }
  return { ...base, allowed: true };
}

/**
 * Apply the matrix, throwing {@link ForbiddenError} on refusal.
 *
 * In `shadow` mode the refusal is logged and the request proceeds, so coverage
 * can be measured against real traffic before anyone is actually turned away.
 * Each surface catches the throw and dresses it in its own dialect: a GraphQL
 * error, a REST 403 `{ ok: false }`, an MCP `isError` result.
 */
export function requireScopeClass(
  identity: Identity | undefined,
  opId: string,
  mode: ScopeEnforcementMode,
): ScopeDecision {
  const decision = evaluateScope(identity, opId);

  if (
    !decision.classified &&
    identity &&
    identityAssurance(identity).type === "delegated"
  ) {
    scopeLogger.warn("Unclassified op treated as write", {
      opId: decision.opId,
      userId: identity.userId,
    });
  }

  if (decision.allowed) {
    audit(identity, decision, "allowed");
    return decision;
  }

  if (mode === "shadow") {
    scopeLogger.info("Scope check would deny", {
      opId: decision.opId,
      class: decision.opClass,
      requiredScope: decision.requiredScope,
      classified: decision.classified,
      wouldDeny: true,
    });
    audit(identity, decision, "shadow-denied");
    return { ...decision, allowed: true };
  }

  scopeLogger.info("Scope check denied", {
    opId: decision.opId,
    class: decision.opClass,
    requiredScope: decision.requiredScope,
    classified: decision.classified,
  });
  audit(identity, decision, "denied");
  throw new ForbiddenError(
    `${decision.denyReason} (${decision.opId})`,
    decision.opId,
    decision.hint,
  );
}

/**
 * The audit hook on the scope seam (w1/m22 t005).
 *
 * Placed here rather than in each surface's middleware for the same reason the
 * gate itself is: this is the one place all three surfaces converge, so
 * coverage does not depend on anybody remembering. The caller's identity is
 * projected through `auditSubject`, which is the only way user fields reach an
 * event — and the event type has no field an argument value could occupy.
 */
function audit(
  identity: Identity | undefined,
  decision: ScopeDecision,
  outcome: AuditOutcome,
): void {
  // PDP-routed operations emit after the final relationship decision, with
  // their exact transport op id; this table provides the action mapping.
  if (decision.authorizationAction) return;
  if (!shouldAudit(outcome, decision.opClass)) return;
  emitAuditEvent({
    op: decision.opId,
    ...auditSubject(identity),
    ledgerId: identity?.ledgerScope,
    outcome,
    at: new Date(),
  });
}

// ---------------------------------------------------------------------------
// Per-tool security schemes (ADR 019 D2)
// ---------------------------------------------------------------------------

/** One entry of a tool's `securitySchemes`, as OpenAI's Apps SDK reads it. */
export type McpSecurityScheme =
  | { type: "noauth" }
  | { type: "oauth2"; scopes?: string[] };

/** Scoped classes, most privileged first. */
const STRONGEST_FIRST: readonly OpClass[] = ["admin", "write", "read"];

type SchemeVerb = Pick<VerbEntry, "mcp" | "class" | "authorizationAction">;

/**
 * The class whose scope a credential must hold to run one verb. A verb with a
 * PDP action needs what that action's credential requirement checks — an
 * action that checks no capability needs OAuth but no particular scope, as a
 * `session-only` verb does. Only a verb without an action falls back to its
 * op class, which is otherwise a rate budget and may be stronger: parsing and
 * upload-URL minting spend write budgets yet accept `ledger.read` (w31-routine/004).
 */
function credentialClass({
  class: opClass,
  authorizationAction,
}: SchemeVerb): OpClass {
  if (!authorizationAction) return opClass;
  return (
    authorizationActionCredentialCapability(authorizationAction) ??
    "session-only"
  );
}

/**
 * What a tool declares it needs, derived from `VERB_TABLE` and the PDP's
 * credential requirements and never written by hand (ADR 019 D2, the rule
 * ADR 0007 D8 applied to output schemas).
 *
 * A tool spanning several verbs declares the scope of the one needing the
 * most ({@link credentialClass}). A tool whose verbs need no particular scope
 * (callable by an OAuth grant, never by a scoped key) declares OAuth without
 * one; a `public` verb also allows anonymous calls. ChatGPT uses the
 * declaration to decide when to link an account and when to ask for a broader
 * scope; other hosts ignore it.
 */
export function mcpToolSecuritySchemes(
  tool: string,
  table: readonly SchemeVerb[] = VERB_TABLE,
): McpSecurityScheme[] {
  const classes = new Set(
    table.filter((entry) => entry.mcp === tool).map(credentialClass),
  );
  const strongest = STRONGEST_FIRST.find((opClass) => classes.has(opClass));
  const scope = strongest ? SCOPE_FOR_CLASS[strongest] : null;
  const oauth: McpSecurityScheme = scope
    ? { type: "oauth2", scopes: [scope] }
    : { type: "oauth2" };
  return classes.has("public") && !strongest
    ? [{ type: "noauth" }, oauth]
    : [oauth];
}

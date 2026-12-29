import type { RouterContext } from "@koa/router";
import type { AppConfig } from "@/config/config";
import type { DatabaseLayer } from "@/foundation/composition";
import { getTokenFromCtx } from "@/features/auth/utils/auth";
import {
  type OidcIdentity,
  resolveOidcIdentity,
} from "@/features/oauth/utils/oidc-verify";
import { OAUTH_CONFIG, type OAuthResource } from "@/features/oauth/data/config";
import {
  API_KEY_PLAINTEXT_PREFIX,
  apiKeyDigest,
  apiKeyDigestsMatch,
  isApiKeyLive,
} from "@/features/apikeys/service/api-key-service";
import { logger } from "@/shared/logger";
import { updateRequestContext } from "@/shared/async-context";
import { sameLedger } from "@/shared/str";
import { ForbiddenError } from "@/shared/errors";
import type { LedgerPinResolver } from "@/features/ledger/utils/ledger-pin-resolver";
import {
  AUTHORIZATION_ACTIONS,
  ledgerResource,
} from "@/server/api/authorization/authorization-contract";
import type { IAuthorizationService } from "@/server/api/authorization/authorization-service";
import type { User } from "@/features/auth/data/user-model/types";
import type { IJwtModel } from "@/features/auth/data/jwt-model";

const identityLogger = logger.child({ module: "identity" });

/** Shared empty set, so every session identity does not allocate its own. */
const EMPTY_SCOPES: ReadonlySet<string> = new Set<string>();

const ALL_OPERATION_CAPABILITIES: ReadonlySet<OperationClass> = new Set([
  "read",
  "write",
  "admin",
]);

/**
 * A full-capability workload identity for a caller that has none: a cron run,
 * a webhook, or an internal workflow acting for one user.
 *
 * This is deliberately a `service` principal using the `system` method, not a
 * fabricated browser session. A predecessor named `trustedIdentity` was built
 * *inside* service methods, where claiming full capability was invisible: a
 * scoped token reached the service, the service promptly forgot it was scoped,
 * and the transport gate became the only enforcement (w3-routine/m9). Worse, the
 * rebuilt value carries no `ledgerScope`, so the PDP has nothing left to check
 * and silently passes.
 *
 * Every remaining claim of exemption now happens at a call site under this one
 * name, so `grep systemIdentity` enumerates them. There is deliberately no
 * second, blander name for the same value.
 *
 * Use it only where there genuinely is no caller. If a request reached you, its
 * identity is what should authorize — thread it through instead.
 */
export function systemIdentity(
  userId: string,
  serviceId = "backend-v2",
): Identity {
  return {
    userId,
    principal: { type: "service", id: serviceId, onBehalfOfUserId: userId },
    method: "system",
    scopes: EMPTY_SCOPES,
    capabilities: ALL_OPERATION_CAPABILITIES,
    assurance: { type: "workload" },
  };
}

/**
 * How the caller proved who they are. The three request credential kinds are
 * joined by `system`, which exists only for trusted internal workloads.
 *
 * - `session` — the browser/mobile session JWT minted by our own auth flow,
 *   presented as a bearer or an httpOnly cookie.
 * - `oauth`   — an OAuth 2.1 access token from our OIDC provider (PKCE, DCR).
 * - `apikey`  — a durable `bcio_` key for CLI/CI/cron clients (w1/m22).
 */
export type AuthMethod = "session" | "oauth" | "apikey" | "system";

type Principal =
  | { readonly type: "user"; readonly id: string }
  | {
      readonly type: "service";
      readonly id: string;
      /** Stable user whose durable resource relationships constrain the work. */
      readonly onBehalfOfUserId: string;
    };

export interface AuthenticationAssurance {
  readonly type: "interactive" | "delegated" | "workload";
  /** Seconds since Unix epoch, when the issuer supplied an authentication time. */
  readonly authenticatedAt?: number;
  readonly acr?: string;
  readonly amr?: readonly string[];
}

/**
 * The API scope vocabulary. Deliberately closed and only three wide (ADR 0006
 * D3): a finer-grained list is one nobody chooses correctly, so every client
 * ends up requesting all of it. What each one unlocks is decided by the op-class
 * matrix in `op-class.ts`, which every surface consults.
 */
export const API_SCOPES = [
  "ledger.read",
  "ledger.write",
  "ledger.admin",
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export type OperationClass = "read" | "write" | "admin";

/** The operation classes, in the order they widen. */
const OPERATION_CLASSES = ["read", "write", "admin"] as const;

const OPERATION_SCOPE: Record<OperationClass, ApiScope> = {
  read: "ledger.read",
  write: "ledger.write",
  admin: "ledger.admin",
};

/**
 * A stronger grant satisfies every weaker operation. Keep this shared with
 * the per-ledger authorization seam so the transport gate and service checks
 * cannot disagree about scope implication.
 *
 * Exact matching creates credentials that may rewrite a ledger but cannot
 * inspect it first. Real write flows read before editing, so that model would
 * only teach clients to request every scope instead of choosing the least
 * authority their workflow needs.
 */
const SATISFYING_SCOPES: Record<ApiScope, readonly ApiScope[]> = {
  "ledger.read": ["ledger.read", "ledger.write", "ledger.admin"],
  "ledger.write": ["ledger.write", "ledger.admin"],
  "ledger.admin": ["ledger.admin"],
};

function hasRequiredScope(
  scopes: ReadonlySet<string>,
  required: ApiScope,
): boolean {
  return SATISFYING_SCOPES[required].some((scope) => scopes.has(scope));
}

/**
 * The resolved caller — the single shape GraphQL, REST, and MCP all read.
 *
 * Before this existed each surface parsed credentials itself: GraphQL accepted
 * only the session JWT, MCP only an OIDC bearer, and REST re-parsed ad hoc per
 * route. That is why one credential could not reach all three surfaces
 * (ADR 0006 problem 2).
 */
export interface Identity {
  userId: string;
  /** Who is acting. Runtime-resolved identities always carry this explicitly. */
  principal?: Principal;
  method: AuthMethod;
  /** OAuth client that received this credential, when `method` is `oauth`. */
  oauthClientId?: string;
  /**
   * Scopes granted to this credential. Empty for sessions, which are not
   * scope-constrained. Authorization consumes `capabilities`, not this raw set.
   */
  scopes: ReadonlySet<string>;
  /** Effective operation capabilities computed once from the credential grant. */
  capabilities?: ReadonlySet<OperationClass>;
  /** Authentication provenance/strength, kept separate from authorization. */
  assurance?: AuthenticationAssurance;
  /**
   * The single ledger this credential is confined to, when it is confined at
   * all. Set from an OAuth grant's `ledger_id` claim (a grant pinned to one
   * ledger at consent time) or an API key minted against one ledger. Undefined
   * means "not confined" — the caller's per-ledger access is then decided the
   * normal way, by the ledger access check.
   */
  ledgerScope?: string;
  /**
   * The repository ID `ledgerScope` was resolved from. The pin identifies this
   * repository; `ledgerScope` is only its current name, refreshed on each
   * request, so a rename is followed and a recreated name is not (w23-routine/065).
   */
  ledgerScopeRepoId?: number;
  /**
   * Stable identifier of the credential itself (session/OAuth `jti`, API key
   * id) for budgets, audit and revocation. Never its secret material.
   */
  tokenId?: string;
  /**
   * When the credential itself was issued and when it stops working, in
   * seconds since the Unix epoch — the same unit as `assurance.authenticatedAt`.
   *
   * Distinct from `assurance.authenticatedAt`, which says when the *person*
   * last authenticated. A long-lived API key minted during one sign-in has an
   * issue time years away from any session.
   *
   * Both are optional because not every identity has a credential: a
   * `systemIdentity` is a workload with nothing to expire. `expiresAt` is also
   * absent for an API key minted without an expiry, which never expires and is
   * revoked instead.
   */
  issuedAt?: number;
  expiresAt?: number;
  /**
   * For a session, whether its token was minted for the CLI (a `bea` sign-in)
   * rather than a browser, from the token's signed claim. Absent for other
   * credentials and for session tokens minted before the claim existed; read
   * it through `IJwtModel.isCliSession`, which also covers those tokens.
   */
  cli?: boolean;
}

/** `Date` → seconds since the Unix epoch, the unit every claim here uses. */
function epochSeconds(value: Date | undefined): number | undefined {
  return value ? Math.floor(value.getTime() / 1000) : undefined;
}

/** Resolve the effective actor while old in-process fixtures are migrated. */
function identityPrincipal(identity: Identity): Principal | undefined {
  if (identity.principal) return identity.principal;
  if (identity.method === "system") return undefined;
  return { type: "user", id: identity.userId };
}

/** User whose durable relationships constrain this request, if well formed. */
export function identityUserId(identity: Identity): string | undefined {
  const principal = identityPrincipal(identity);
  if (!principal) return undefined;
  if (
    (identity.method === "system" && principal.type !== "service") ||
    (identity.method !== "system" && principal.type !== "user")
  ) {
    return undefined;
  }
  const principalUserId =
    principal.type === "user" ? principal.id : principal.onBehalfOfUserId;
  return principalUserId === identity.userId ? principalUserId : undefined;
}

export function identityAssurance(identity: Identity): AuthenticationAssurance {
  if (identity.assurance) {
    const expected =
      identity.method === "session"
        ? "interactive"
        : identity.method === "system"
          ? "workload"
          : "delegated";
    if (identity.assurance.type === expected) return identity.assurance;
    return { type: "delegated" };
  }
  if (identity.method === "session") return { type: "interactive" };
  if (identity.method === "system") return { type: "workload" };
  return { type: "delegated" };
}

export function identityAssuranceIsValid(identity: Identity): boolean {
  if (!identity.assurance) return true;
  const expected =
    identity.method === "session"
      ? "interactive"
      : identity.method === "system"
        ? "workload"
        : "delegated";
  return identity.assurance.type === expected;
}

export function effectiveCapabilities(
  identity: Identity,
): ReadonlySet<OperationClass> {
  if (identity.capabilities) return identity.capabilities;
  if (identity.method === "session" || identity.method === "system") {
    return ALL_OPERATION_CAPABILITIES;
  }
  const capabilities = new Set<OperationClass>();
  for (const operation of OPERATION_CLASSES) {
    if (hasRequiredScope(identity.scopes, OPERATION_SCOPE[operation])) {
      capabilities.add(operation);
    }
  }
  return capabilities;
}

/** The minimal Koa-ish shape `resolveIdentity` needs: just headers. */
export interface RequestLike {
  headers: Record<string, string | string[] | undefined>;
}

export interface ResolveIdentityOptions {
  oauthResource?: OAuthResource;
  /**
   * Whether resolving counts as *using* the credential. Defaults to true,
   * because it normally does — a request arrived and the credential carried it.
   * A used credential is stamped and becomes the one this request relays to
   * the ledger service (ADR 016 §7).
   *
   * Token introspection (ADR 0017 D8) is the case where it does not: a third
   * party asking whether a key is live is not that key doing work, and stamping
   * `lastUsedAt` would turn "which key is my cron job using" into "which key
   * someone asked about". Suppressing the stamp here, rather than resolving a
   * second way, keeps one resolution path — two that can disagree about who is
   * authenticated is the failure ADR 0006 problem 2 records.
   */
  recordUsage?: boolean;
}

export function identityHasCapability(
  identity: Identity,
  operation: OperationClass,
): boolean {
  return effectiveCapabilities(identity).has(operation);
}

/**
 * What this credential can do, said in the scope vocabulary a client knows.
 *
 * `identityHasCapability` asks one question of the same computation; this
 * reports it whole, for callers that must *describe* a credential to someone
 * who cannot see this process — token introspection (ADR 0017 D3).
 *
 * Deliberately derived from `effectiveCapabilities` rather than from
 * `identity.scopes`: a session carries no scopes and full capability, so the
 * raw set would say a signed-in user may do nothing. Ordered by `API_SCOPES` so
 * the rendered string is stable.
 */
export function identityCapabilityScopes(identity: Identity): ApiScope[] {
  const capabilities = effectiveCapabilities(identity);
  return API_SCOPES.filter((scope) =>
    OPERATION_CLASSES.some(
      (operation) =>
        capabilities.has(operation) && OPERATION_SCOPE[operation] === scope,
    ),
  );
}

/** Whether the credential's optional single-ledger ceiling admits this id. */
export function identityAllowsLedgerScope(
  identity: Identity | undefined,
  ledgerId: string,
): boolean {
  return (
    identity?.ledgerScope === undefined ||
    sameLedger(identity.ledgerScope, ledgerId)
  );
}

/**
 * Require the product's full signed-in session credential, independently of
 * the op-class transport gate. Use this for account, billing, and credential
 * ceremonies that no delegated API scope is allowed to perform.
 */
export function assertSessionIdentity(
  identity: Identity,
  action = "This operation",
): void {
  if (
    identity.method !== "session" ||
    identityAssurance(identity).type !== "interactive"
  ) {
    throw new ForbiddenError(`${action} requires a full signed-in session`);
  }
}

/**
 * Whether the caller is a person's browser sign-in: a full session that is not
 * a CLI one.
 *
 * A `bea` sign-in resolves as a session too, told apart by its token's signed
 * claim (`IJwtModel.isCliSession`). It may do what a session does except the
 * ceremonies a person performs in a browser: approving an OAuth grant or
 * another CLI sign-in, vouching for a provider sign-on, linking or unlinking a
 * sign-in provider. Approving and linking would turn a token that ends within
 * a month, or at logout, into access that does not.
 */
export function isBrowserSession(
  identity: Identity | undefined,
  jwt: Pick<IJwtModel, "isCliSession">,
): identity is Identity {
  return (
    identity?.method === "session" &&
    identityAssurance(identity).type === "interactive" &&
    !jwt.isCliSession(identity)
  );
}

/** `assertSessionIdentity` that also refuses a CLI sign-in (`isBrowserSession`). */
export function assertBrowserSession(
  identity: Identity,
  jwt: Pick<IJwtModel, "isCliSession">,
  action: string,
): void {
  assertSessionIdentity(identity, action);
  if (jwt.isCliSession(identity)) {
    throw new ForbiddenError(
      `${action} requires a browser sign-in, not a CLI one. Sign in from a browser instead.`,
    );
  }
}

/**
 * Resolve the caller from a request — the ONE authentication entry point for
 * every API surface (ADR 0006 D2).
 *
 * Order matters. The token extractor prefers an Authorization header, then
 * `x-api-key`, then the browser cookie, so an explicit credential is never
 * masked by a signed-in session. A bearer-shaped credential is tried against
 * the OAuth verifier first, then the API-key store, and only then the session
 * model: OAuth access tokens, personal access tokens, and session JWTs can all
 * arrive as `Authorization: Bearer`, and only verification distinguishes them.
 *
 * Returns `undefined` for an absent, malformed, expired, or revoked
 * credential — never throws, and never distinguishes the failure modes to the
 * caller. Surfaces decide what an unauthenticated request means for them.
 */
let pinResolver: LedgerPinResolver | undefined;

let pinAuthorization: Pick<IAuthorizationService, "authorize"> | undefined;

/**
 * Installs the lookup that turns a credential's pin into its ledger's
 * repository ID and current name, and the PDP a renamed pin is checked
 * against. Set once by the composition root; without the resolver a pin stays
 * the name it was granted with.
 */
export function configureLedgerPinResolver(resolver: undefined): void;
export function configureLedgerPinResolver(
  resolver: LedgerPinResolver,
  authorization: Pick<IAuthorizationService, "authorize">,
): void;
export function configureLedgerPinResolver(
  resolver: LedgerPinResolver | undefined,
  authorization?: Pick<IAuthorizationService, "authorize">,
): void {
  pinResolver = resolver;
  pinAuthorization = authorization;
}

/** A pin as stored on a credential: the name it was granted with, and its ID once bound. */
interface StoredPin {
  name: string;
  repoId?: number;
}

/**
 * What the pin names today, or `null` when its repository is gone.
 *
 * A bound pin resolves its ID to the ledger's current name, so a renamed
 * ledger keeps its credentials and a new ledger that takes the old name does
 * not inherit them. A pin without an ID (granted before IDs were recorded)
 * binds to whatever repository its name resolves to now, which the caller may
 * persist; a name nothing owns stays the bare name and matches nothing.
 */
export async function resolveLedgerPin(
  stored: StoredPin,
): Promise<{ name: string; repoId?: number } | null> {
  if (!pinResolver) return { name: stored.name, repoId: stored.repoId };
  const repoId = stored.repoId ?? (await pinResolver.repoIdOf(stored.name));
  if (repoId === undefined) return { name: stored.name };
  const name = await pinResolver.nameOf(repoId);
  return name === undefined ? null : { name, repoId };
}

/**
 * Whether a credential granted for `grantedName` still reaches its ledger now
 * that the ledger is called `holder.ledgerScope`. A pin follows a rename only
 * while its holder can read the ledger: otherwise a removed collaborator, or
 * a reader of a ledger made private, would learn every new name through the
 * credential. The PDP decides, asked as the credential for
 * `LEDGER_METADATA_READ` on the current name. Under the name it was granted
 * with, each request's own PDP check decides, so this asks nothing.
 */
async function pinFollowsRename(
  holder: Identity,
  grantedName: string | undefined,
): Promise<boolean> {
  const current = holder.ledgerScope;
  if (
    current === undefined ||
    grantedName === undefined ||
    !pinAuthorization ||
    sameLedger(current, grantedName)
  ) {
    return true;
  }
  const decision = await pinAuthorization.authorize({
    principal: holder,
    action: AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
    resource: ledgerResource(current),
  });
  return decision.allowed;
}

export async function resolveIdentity(
  ctx: RequestLike,
  database: DatabaseLayer,
  config: AppConfig,
  options: ResolveIdentityOptions = {},
): Promise<Identity | undefined> {
  const token = getTokenFromCtx(ctx as RouterContext);
  if (!token) {
    return undefined;
  }

  const identity =
    (await resolveOAuthIdentity(
      token,
      database,
      config,
      options.oauthResource ?? OAUTH_CONFIG.resourceBindings.applicationApi,
    )) ??
    // Between OAuth and session: keys are bearer-presented like OAuth tokens,
    // but are cheap to reject on their prefix before any verification work.
    (await resolveApiKeyIdentity(
      token,
      database,
      options.recordUsage ?? true,
    )) ??
    (await resolveSessionIdentity(token, database));

  if (!identity) return undefined;
  // The key path already read the account row and refused it there. An OAuth
  // token or session outlives the moment its account is blocked or deleted, so
  // both are checked against the account on every request (w3-routine/651).
  if (identity.method !== "apikey") {
    const user = await database.models.user.getById(
      database.db,
      identity.userId,
    );
    if (!accountMayAuthenticate(user)) return undefined;
  }

  // Only now, resolved, is the credential relayed to the ledger service for
  // beancount.io's login-gated price routes (ADR 016 §7). A credential that
  // resolves no caller is never relayed: an expired cookie on a public-ledger
  // visit would make the ledger fetch a gated feed that can only fail, and
  // that failure is cached for every caller. The kind is not narrowed: the
  // gate asks token introspection about the credential with the credential
  // itself, and introspection admits a key, a session or an OAuth token of
  // either audience that holds admin capability (ADR 0017 D2 and its
  // 2026-12-29 amendment); a narrower one is refused there, and the feed
  // records that failure. A credential only being asked about
  // (`recordUsage: false`) is not this request's and is never relayed.
  if (options.recordUsage ?? true) {
    updateRequestContext({ sessionToken: token });
  }
  return identity;
}

/**
 * `resolveIdentity` against each OAuth audience in turn, for the rare route a
 * token issued for any of them may call. Returns the caller and, for an OAuth
 * token, the audience that admitted it. A key or a session resolves on the
 * first pass, so it is looked up, and its use recorded, once.
 */
export async function resolveIdentityForResources(
  ctx: RequestLike,
  database: DatabaseLayer,
  config: AppConfig,
  resources: readonly OAuthResource[],
  options: Omit<ResolveIdentityOptions, "oauthResource"> = {},
): Promise<{ identity: Identity; oauthResource?: OAuthResource } | undefined> {
  for (const oauthResource of resources) {
    const identity = await resolveIdentity(ctx, database, config, {
      ...options,
      oauthResource,
    });
    if (identity) {
      return identity.method === "oauth"
        ? { identity, oauthResource }
        : { identity };
    }
  }
  return undefined;
}

/**
 * Whether an account may sign in by any credential: it exists and is not
 * blocked. Every credential path calls this — the API identity resolver, the
 * Git HTTPS proxy, and the SSH proxy — so blocking an account ends all of its
 * ways in at once, not only dashboard sign-in (w3-routine/651).
 */
export function accountMayAuthenticate(
  user: Pick<User, "isBlocked"> | null | undefined,
): boolean {
  return Boolean(user) && !user?.isBlocked;
}

/**
 * Why a request that sent a credential header has no identity, said to its
 * caller; `undefined` when it sent none. A token refused is not a token
 * missing: told to send the header it just sent, an agent retries it instead
 * of switching credentials (w23-routine/070). An MCP token is named, since agents
 * connected over MCP try it against REST; otherwise the reasons stay
 * undistinguished, as `resolveApiKeyIdentity` requires. A browser's expired
 * session cookie keeps its sign-in refusal.
 */
export async function credentialRejection(
  ctx: RequestLike,
  config: AppConfig,
): Promise<string | undefined> {
  if (!ctx.headers.authorization && !ctx.headers["x-api-key"]) return undefined;
  const token = getTokenFromCtx(ctx as RouterContext);
  if (!token) return undefined;
  if (
    await resolveOidcIdentity(token, config, OAUTH_CONFIG.resourceBindings.mcp)
  ) {
    return "This token was issued for the MCP endpoint (`/api-gateway/mcp`) and is not accepted here: send a personal access token (`x-api-key`) or an application token instead.";
  }
  return "The credential sent was not accepted: it is expired, revoked, malformed, or issued for another resource. Send a current personal access token (`x-api-key`) or `Authorization: Bearer <token>`.";
}

/** At most one `lastUsedAt` write per key per window, per process. */
const LAST_USED_THROTTLE_MS = 5 * 60 * 1000;
const lastUsedThrottle = new Map<string, number>();

/**
 * The API-key path: a durable `bcio_` credential for clients that cannot do a
 * browser ceremony (ADR 0006 D6).
 *
 * Revoked, expired, and never-existed all return `undefined` — the same answer
 * a garbage token gets. A caller that could tell them apart could enumerate
 * which keys were once real, and learn when one was revoked.
 *
 * Exported for the Git HTTPS proxy, which takes a key as a Basic Auth password
 * (w3-routine/m68): one resolution path, so a key REST refuses Git refuses too.
 */
export async function resolveApiKeyIdentity(
  token: string,
  database: DatabaseLayer,
  recordUsage = true,
): Promise<Identity | undefined> {
  if (!token.startsWith(API_KEY_PLAINTEXT_PREFIX)) {
    return undefined;
  }

  const candidate = apiKeyDigest(token);
  const key = await database.models.apiKey.findByDigest(database.db, candidate);
  if (
    !key ||
    !apiKeyDigestsMatch(key.keyDigest, candidate) ||
    !isApiKeyLive(key, new Date())
  ) {
    return undefined;
  }
  // A key whose account is gone is no identity at all. Deletion now removes
  // a user's keys, but one left by an earlier deletion still resolved, and
  // endpoints that never read the user row accepted it (w21/156).
  // A blocked account's keys are refused the same way (w3-routine/651).
  if (
    !accountMayAuthenticate(
      await database.models.user.getById(database.db, key.userId),
    )
  ) {
    return undefined;
  }

  // The pin follows its repository, not the name it was granted with.
  const pin = key.ledgerScope
    ? await resolveLedgerPin({
        name: key.ledgerScope,
        repoId: key.ledgerScopeRepoId,
      })
    : undefined;
  if (pin === null) return undefined;
  const identity: Identity = {
    userId: key.userId,
    principal: { type: "user", id: key.userId },
    method: "apikey",
    scopes: new Set(key.scopes),
    capabilities: capabilitiesFromScopes(key.scopes),
    assurance: { type: "delegated" },
    ledgerScope: pin?.name,
    ledgerScopeRepoId: pin?.repoId,
    tokenId: key.id,
    issuedAt: epochSeconds(key.createdAt),
    expiresAt: epochSeconds(key.expiresAt),
  };
  if (!(await pinFollowsRename(identity, key.ledgerScope))) return undefined;

  if (pin?.repoId !== undefined && key.ledgerScopeRepoId === undefined) {
    void database.models.apiKey
      .bindLedgerScopeRepoId(database.db, key.id, pin.repoId)
      .catch((error: unknown) =>
        identityLogger.warn("Could not bind an API key's pin to its ledger", {
          keyId: key.id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
  }

  if (recordUsage) void stampLastUsed(key.id, database);

  return identity;
}

/**
 * Record that a key was used, off the request path and at most once per window.
 *
 * `lastUsedAt` exists so a person can look at their key list and see which key
 * their cron job is actually using — five-minute resolution answers that, and a
 * synchronous write per request would put the database in front of every
 * authenticated API call to buy precision nobody reads.
 */
async function stampLastUsed(
  keyId: string,
  database: DatabaseLayer,
): Promise<void> {
  const last = lastUsedThrottle.get(keyId) ?? 0;
  if (Date.now() - last <= LAST_USED_THROTTLE_MS) {
    return;
  }
  lastUsedThrottle.set(keyId, Date.now());
  try {
    await database.models.apiKey.touchLastUsedAt(
      database.db,
      keyId,
      new Date(),
    );
  } catch (err) {
    identityLogger.error("Failed to stamp API key lastUsedAt", {
      keyId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * The session path: verify the token against our own JWT model, which checks
 * both the signature and that the row still exists (logout deletes it).
 */
export async function resolveSessionIdentity(
  token: string,
  database: Pick<DatabaseLayer, "db"> & {
    models: Pick<DatabaseLayer["models"], "jwt">;
  },
): Promise<Identity | undefined> {
  const session = await database.models.jwt.verify(database.db, token);
  if (!session) {
    return undefined;
  }
  const { userId } = session;
  return {
    userId,
    principal: { type: "user", id: userId },
    method: "session",
    scopes: EMPTY_SCOPES,
    capabilities: ALL_OPERATION_CAPABILITIES,
    assurance: { type: "interactive" },
    tokenId: session.tokenId,
    issuedAt: session.issuedAt,
    expiresAt: session.expiresAt,
    cli: session.cli,
  };
}

/**
 * The OAuth path: verify against the provider's JWKS and project the grant onto
 * an Identity. A `ledger_id` claim confines the credential to that one ledger.
 *
 * The signature only proves the token was issued. Its grant must also still
 * stand: revoking the connection, a refresh-token replay, a password reset and
 * account deletion all delete the grant, and a token issued under it stops
 * here on its next request instead of running out its hour (w31-routine/445).
 * A token that names no grant is refused, since nothing could revoke it.
 *
 * The grant must also be the token's own: issued to the account in `sub` and
 * the client in `client_id`. oidc-provider mints every access token from its
 * grant's account and client and checks both on its own userinfo and
 * introspection endpoints; holding the token to them here means a grant
 * vouches only for the account and client that hold it (w41 w1/m2/010).
 */
async function resolveOAuthIdentity(
  token: string,
  database: Pick<DatabaseLayer, "db"> & {
    models: Pick<DatabaseLayer["models"], "oauthGrant">;
  },
  config: AppConfig,
  resource: OAuthResource,
): Promise<Identity | undefined> {
  const oidc = await resolveOidcIdentity(token, config, resource);
  if (!oidc?.grantId) return undefined;
  const grant = await database.models.oauthGrant.findLive(
    database.db,
    oidc.grantId,
  );
  if (
    !grant ||
    grant.accountId !== oidc.accountId ||
    grant.clientId !== oidc.clientId
  ) {
    return undefined;
  }
  // The pin follows its repository, not the name the grant was approved with.
  const pin = oidc.ledgerId
    ? await resolveLedgerPin({ name: oidc.ledgerId, repoId: oidc.ledgerRepoId })
    : undefined;
  if (pin === null) {
    return undefined;
  }
  const identity = oauthIdentity(oidc, pin);
  if (!(await pinFollowsRename(identity, oidc.ledgerId))) return undefined;
  identityLogger.debug("Resolved OAuth identity", {
    userId: oidc.userId,
    hasLedgerScope: Boolean(oidc.ledgerId),
  });
  return identity;
}

/** What a token of this grant may do, confined to `pin` when it has one. */
function oauthIdentity(
  oidc: Omit<OidcIdentity, "accountId">,
  pin: { name: string; repoId?: number } | undefined,
): Identity {
  return {
    userId: oidc.userId,
    principal: { type: "user", id: oidc.userId },
    method: "oauth",
    oauthClientId: oidc.clientId,
    scopes: new Set(oidc.scopes),
    capabilities: capabilitiesFromScopes(oidc.scopes),
    assurance: {
      type: "delegated",
      authenticatedAt: oidc.authenticatedAt,
      acr: oidc.acr,
      amr: oidc.amr,
    },
    ledgerScope: pin?.name,
    ledgerScopeRepoId: pin?.repoId,
    tokenId: oidc.tokenId,
    issuedAt: oidc.issuedAt,
    expiresAt: oidc.expiresAt,
  };
}

/**
 * Whether a grant may refresh: the token endpoint's half of the rename rule
 * (`pinFollowsRename`). A holder who can no longer read the renamed ledger is
 * refused here too, so their host is told `invalid_grant` and asks them to
 * connect again, rather than being handed tokens every request refuses. A
 * ledger that is gone is left to the resource, where its tokens match
 * nothing; deleting it revoked its grants.
 */
export async function oauthGrantMayRefresh(
  grant: Omit<OidcIdentity, "accountId">,
): Promise<boolean> {
  if (!grant.ledgerId) return true;
  const pin = await resolveLedgerPin({
    name: grant.ledgerId,
    repoId: grant.ledgerRepoId,
  });
  return (
    pin === null ||
    (await pinFollowsRename(oauthIdentity(grant, pin), grant.ledgerId))
  );
}

function capabilitiesFromScopes(
  scopes: Iterable<string>,
): ReadonlySet<OperationClass> {
  const scopeSet = scopes instanceof Set ? scopes : new Set(scopes);
  const capabilities = new Set<OperationClass>();
  for (const operation of OPERATION_CLASSES) {
    if (hasRequiredScope(scopeSet, OPERATION_SCOPE[operation])) {
      capabilities.add(operation);
    }
  }
  return capabilities;
}

import {
  GRANT_LEDGER_PIN_MODEL,
  grantLedgerPins,
  ledgerIdOf,
  ledgerPinClaims,
  userIdOf,
} from "@/features/oauth/utils/ledger-pin-claims";
import type { IncomingMessage } from "node:http";
import Router from "@koa/router";
import { errors, interactionPolicy, Provider } from "oidc-provider";
import type { Grant, KoaContextWithOIDC } from "oidc-provider";
import {
  type DatabaseLayer,
  type ClientFactoryLayer,
} from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import { createOAuthStorage } from "../service/oauth-storage";
import { resolveAuthUser } from "@/features/ai-agent/utils/route-guards";
import { whileSessionStands } from "@/features/auth/service/session-standing";
import { assertLedgerAccess } from "@/features/ledger/utils/ledger-access-check";
import {
  accountMayAuthenticate,
  API_SCOPES,
  assertBrowserSession,
  isBrowserSession,
  oauthGrantMayRefresh,
  resolveLedgerPin,
} from "@/server/api/identity";
import { identityFromState } from "@/server/rest/identity-middleware";
import { requireOwnPage } from "@/server/rest/v1-route";
import { CATEGORY_HTTP_STATUS, DomainError } from "@/shared/errors";
import { logger } from "@/shared/logger";
import {
  OAUTH_CONFIG,
  buildStaticOAuthClients,
  isIdentityOAuthClient,
  isMobileOAuthClient,
  isReviewedClientMetadataDocument,
  isThirdPartyOAuthClient,
  oauthLifetimes,
  oauthResources,
  shouldRotateRefreshToken,
} from "@/features/oauth/utils/oauth-config";
import { renderOAuthErrorPage } from "./oauth-error-page";

/** Every scope this server grants; `scopes_supported` advertises the same. */
const SUPPORTED_SCOPES: readonly string[] = [
  "openid",
  "offline_access",
  "profile",
  "email",
  ...API_SCOPES,
];

/**
 * The requested scopes this server supports, in request order (w23-routine/021).
 *
 * oidc-provider leaves a value it does not know in `params.scope`, and the
 * grant below was built from that string, so `scope=ledger.read
 * ledger.superuser` was shown to the person approving and signed into the
 * token. Unknown values are dropped (RFC 6749 §3.3 lets the server grant less
 * than was asked) everywhere the request's scope is shown or granted.
 */
function supportedScope(scope: unknown): string {
  const kept =
    typeof scope === "string"
      ? scope.split(" ").filter((value) => SUPPORTED_SCOPES.includes(value))
      : [];
  return kept.length > 0 ? kept.join(" ") : "openid";
}

/**
 * Refuse a third-party authorization request that asks for no ledger scope
 * (w31-routine/446). RFC 6749 §3.3 lets a server either apply a default to
 * such a request or fail it as `invalid_scope`. This server publishes no
 * default, and a grant without a ledger scope can do nothing at MCP, so the
 * request fails before anyone is asked to sign in. Before, it reached the
 * consent page and, once approved, came back `access_denied` with no
 * description, the same answer as Cancel, or with a token every call refused.
 *
 * Runs as an `extraParams` validator: oidc-provider calls each one whether or
 * not the parameter is present, after it has checked the client, the
 * redirect_uri, PKCE and the resource, so a thrown error reaches the client's
 * registered redirect with its `state` and `iss`, or a pushed authorization
 * request's JSON response. The value is the requested scope after
 * oidc-provider's own normalization. The native app and the identity client
 * keep their own scope rules.
 */
function requireLedgerScope(
  _ctx: unknown,
  scope: string | undefined,
  client: { clientId: string },
): void {
  if (!isThirdPartyOAuthClient(client.clientId)) return;
  const requested = scope?.split(" ") ?? [];
  if (API_SCOPES.some((ledgerScope) => requested.includes(ledgerScope))) {
    return;
  }
  // `InvalidScope` would echo a `scope` value back to the client as the one
  // at fault, and here none is: what is wrong is what is missing.
  const refusal = new errors.OIDCProviderError(400, "invalid_scope");
  refusal.error_description = `scope must include at least one of ${API_SCOPES.join(", ")}`;
  throw refusal;
}

const oidcLogger = logger.child({ module: "oidc-provider" });

/** The `screen_hint` values this server forwards to the interaction page. */
const FORWARDED_SCREEN_HINTS: ReadonlySet<unknown> = new Set([
  OAUTH_CONFIG.interaction.signupScreenHint,
  OAUTH_CONFIG.interaction.selectAccountScreenHint,
]);
const AUTHORIZATION_ROUTE = "/api-gateway/oauth/auth";

interface IdentityClaims {
  sub: string;
  email?: string;
  email_verified?: boolean;
  preferred_username?: string;
  name?: string;
  picture?: string;
  [key: string]: unknown;
}

/**
 * An https redirect, or plain http to a loopback address. An unparseable
 * value passes here so oidc-provider's own check names it.
 */
function isHttpsOrLoopback(uri: string): boolean {
  const parsed = URL.parse(uri);
  if (!parsed) return true;
  if (parsed.protocol === "https:") return true;
  return (
    parsed.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)
  );
}

export function oauthWellKnownPath(kind: string, absoluteUrl: string): string {
  const path = new URL(absoluteUrl).pathname.replace(/^\/|\/$/g, "");
  return `/.well-known/${kind}${path ? `/${path}` : ""}`;
}

/** Select one audience when a persisted grant contains multiple resources. */
export function selectOAuthResource(
  configuredResource: string | undefined,
  oneOf?: readonly string[],
): string {
  if (!configuredResource) return "";
  if (!oneOf) return configuredResource;
  if (oneOf.includes(configuredResource)) return configuredResource;
  throw new errors.InvalidTarget(
    "the grant does not contain the client's configured resource",
  );
}

/** The CIMD draft this deployment has reviewed (ADR 019 D6). */
export const CIMD_DRAFT = "draft-03";

/**
 * The most oidc-provider reads of each document it fetches about a client, in
 * bytes after any `content-encoding` is decoded. Its own defaults cap only the
 * metadata document. Past its cap a fetch stops reading, and the request that
 * needed the document fails: registration or a stored client's lookup for a
 * sector document, client authentication (or any other use of the client's
 * keys) for a key set, an authorization for a metadata document. Real
 * documents are far smaller: a key set is a few KB.
 */
export const CLIENT_FETCH_BODY_LIMITS = {
  "client_id metadata document": 5 * 1024,
  jwks_uri: 64 * 1024,
  sector_identifier_uri: 16 * 1024,
} as const;

/**
 * The most a client may have this server store about itself, or about one
 * authorization request, in bytes of JSON. Known clients register with under
 * 500 bytes, and their authorization requests are as small. It is measured on
 * what is stored rather than on the request body, because an authorization
 * request also arrives as a URL and a registration carries fields that are
 * dropped.
 */
const MAX_STORED_INPUT_BYTES = 8 * 1024;

function exceedsStoredInputLimit(input: unknown): boolean {
  return Buffer.byteLength(JSON.stringify(input)) > MAX_STORED_INPUT_BYTES;
}

/** Refuse an authorization request, direct or pushed, too large to store. */
function requireStorableParameters(ctx: KoaContextWithOIDC): void {
  if (exceedsStoredInputLimit(ctx.oidc.params)) {
    throw new errors.InvalidRequest(
      "authorization request parameters must not exceed 8 KB in total",
    );
  }
}

/** The refresh token a request presents to be exchanged or revoked, if any. */
function presentedRefreshToken(ctx: KoaContextWithOIDC): unknown {
  const { route, params } = ctx.oidc;
  if (route === "revocation") return params?.token;
  if (route === "token" && params?.grant_type === "refresh_token") {
    return params.refresh_token;
  }
  return undefined;
}

/**
 * Whether a client may be identified by its metadata document on this request
 * (ADR 019 D6): a reviewed publisher always, any other only to refresh or
 * revoke a connection it already holds. The proof is the stored refresh token
 * itself, because client ids are public. A rotated token still counts, so
 * oidc-provider sees its reuse and ends the connection.
 *
 * `ctx` is undefined outside oidc-provider's own routes.
 */
async function mayUseClientMetadataDocument(
  ctx: KoaContextWithOIDC | undefined,
  clientId: string,
): Promise<boolean> {
  if (isReviewedClientMetadataDocument(clientId)) return true;
  if (!ctx) return false;
  const presented = presentedRefreshToken(ctx);
  if (typeof presented !== "string") return false;
  const stored = await ctx.oidc.provider.RefreshToken.find(presented);
  return stored?.clientId === clientId;
}

/** How many refused documents one process names in its log. */
export const MAX_LOGGED_REFUSED_DOCUMENTS = 50;

/**
 * Log the metadata documents refused because their publisher is not listed
 * (ADR 019 D6), so the operator can see which products to review.
 *
 * Anyone can send a `client_id` without signing in. Each document is therefore
 * logged once, up to a cap, and only as its parsed host and path: the URL
 * parser percent-encodes control characters, and the query may carry a secret.
 */
function logRefusedClientDocuments(provider: Provider): void {
  const seen = new Set<string>();
  const logRefusal =
    (event: string) =>
    (ctx: KoaContextWithOIDC, { error }: errors.OIDCProviderError): void => {
      const clientId = ctx.oidc.params?.client_id;
      if (error !== "invalid_client" || typeof clientId !== "string") return;
      const url = URL.parse(clientId);
      if (url?.protocol !== "https:") return;
      if (isReviewedClientMetadataDocument(clientId)) return;

      const document = `${url.host}${url.pathname}`.slice(0, 200);
      if (seen.has(document) || seen.size > MAX_LOGGED_REFUSED_DOCUMENTS) {
        return;
      }
      seen.add(document);
      if (seen.size > MAX_LOGGED_REFUSED_DOCUMENTS) {
        oidcLogger.warn(
          "refused client document limit reached; no more are logged until restart",
          { limit: MAX_LOGGED_REFUSED_DOCUMENTS },
        );
        return;
      }
      oidcLogger.warn(
        "refused a client whose metadata document is not listed",
        { event, document },
      );
    };
  // One call per event: the typed overloads take no union of event names.
  provider.on("authorization.error", logRefusal("authorization.error"));
  provider.on(
    "pushed_authorization_request.error",
    logRefusal("pushed_authorization_request.error"),
  );
  provider.on("grant.error", logRefusal("grant.error"));
  provider.on("revocation.error", logRefusal("revocation.error"));
}

/**
 * The domain publishing a CIMD client's metadata, or null for any other client.
 * oidc-provider marks every client it builds from a metadata document with a
 * non-enumerable `clientIdMetadataDocument`, so this never guesses from the
 * shape of the id.
 */
function cimdHost(
  client: { clientId: string; clientIdMetadataDocument?: boolean } | undefined,
): string | null {
  return client?.clientIdMetadataDocument
    ? new URL(client.clientId).host
    : null;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Every registered redirect lands on this machine. Any local process can bind
 * a loopback port, so the MCP spec asks for a warning (ADR 019 D4).
 */
function isLoopbackOnly(redirectUris: readonly string[]): boolean {
  return (
    redirectUris.length > 0 &&
    redirectUris.every((uri) => {
      try {
        const url = new URL(uri);
        return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
      } catch {
        return false;
      }
    })
  );
}

export function setOidcRoutes(
  router: Router,
  layers: { database: DatabaseLayer; clients: ClientFactoryLayer },
  config: AppConfig,
): void {
  const jwks = config.oauth.jwks;
  if (!jwks) {
    const unavailable: Router.Middleware = (ctx) => {
      ctx.status = 503;
      ctx.body = {
        error: "oauth_not_configured",
        error_description:
          "OAuth is unavailable because this server has no valid signing-key configuration.",
      };
    };
    oidcLogger.warn("OAuth routes are disabled", {
      reason: config.oauth.unavailableReason ?? "signing keys unavailable",
    });
    router.all("/api-gateway/oauth/{*path}", unavailable);
    router.all(
      oauthWellKnownPath("oauth-authorization-server", config.oauth.issuer),
      unavailable,
    );
    router.all("/.well-known/oauth-protected-resource", unavailable);
    router.all(
      oauthWellKnownPath(
        "oauth-protected-resource",
        oauthResources(config.oauth.issuer)[
          OAUTH_CONFIG.resourceBindings.applicationApi
        ],
      ),
      unavailable,
    );
    return;
  }

  const resources = oauthResources(config.oauth.issuer);
  const lifetimes = oauthLifetimes();
  const resourceForClient = (clientId: unknown): string | undefined => {
    if (isIdentityOAuthClient(clientId)) return undefined;
    const resource = isMobileOAuthClient(clientId)
      ? OAUTH_CONFIG.clients.mobile.resource
      : OAUTH_CONFIG.dynamicRegistration.resource;
    return resources[resource];
  };

  const { adapter, keepClient } = createOAuthStorage(
    config.env,
    layers.database.db,
  );
  // The repository each single-ledger grant was approved for, in the same
  // storage as the grant (consent writes it, every token mint replays it).
  // Only a third-party host's grant is pinned (the native app is refused a
  // pin, the identity client names no ledger), and none stands longer than
  // the third-party ceiling after approval, so the row outlives its grant.
  const ledgerPins = grantLedgerPins(
    adapter(GRANT_LEDGER_PIN_MODEL),
    OAUTH_CONFIG.thirdParty.grantCeilingSeconds,
  );

  // Who the product session on a request names. oidc-provider builds its own
  // Koa context, so the node request is all both sides share.
  const signedInUsers = new WeakMap<IncomingMessage, string>();

  // The provider's own session answers for a person only while the product
  // session in that browser names the same account, and that account may sign
  // in. Otherwise the login prompt runs, or `prompt=none` gets
  // `login_required`. A login submitted for this very request just proved the
  // session, so it is not asked again.
  const { Check, base: defaultPolicy } = interactionPolicy;
  const policy = defaultPolicy();
  policy.get("login")?.checks.add(
    new Check(
      "product_session",
      "End-User authentication is required",
      "login_required",
      (ctx) => {
        const { session, account, result } = ctx.oidc;
        if (!session?.accountId) return Check.NO_NEED_TO_PROMPT;
        if (!account) return Check.REQUEST_PROMPT;
        if (result?.login) return Check.NO_NEED_TO_PROMPT;
        return userIdOf(session.accountId) === signedInUsers.get(ctx.req)
          ? Check.NO_NEED_TO_PROMPT
          : Check.REQUEST_PROMPT;
      },
    ),
  );

  const provider = new Provider(config.oauth.issuer, {
    jwks,
    adapter,

    clients: buildStaticOAuthClients({
      apiScopes: API_SCOPES,
      discourseClientSecret: config.oauth.discourseClientSecret,
    }),
    responseTypes: ["code"],

    // `screen_hint=signup` lets the native app say "the user tapped Sign Up" so
    // the interaction page can open on registration instead of the login form;
    // `screen_hint=select_account` asks it for an explicit account choice
    // after the app signed out (w21/153). oidc-provider discards any authorization parameter it does not know, so
    // the name has to be whitelisted here. Values are not validated: it is a
    // display hint, and an app one release ahead of a self-hosted server must
    // still get a login form, not an error. `interactions.url` forwards only
    // the values it understands.
    //
    // `scope` is a standard parameter: listing it adds no parameter, only
    // the checks that the whole request is small enough to store and that a
    // third-party one names a ledger scope. Both run before anything is stored.
    extraParams: {
      screen_hint: null,
      scope: (ctx, scope, client) => {
        requireStorableParameters(ctx);
        requireLedgerScope(ctx, scope, client);
      },
    },

    features: {
      devInteractions: { enabled: false },
      registration: { enabled: OAUTH_CONFIG.dynamicRegistration.enabled },
      // ADR 019 D6: Client ID Metadata Documents — the registration the MCP
      // spec prefers over (deprecated) DCR, and the one Claude, ChatGPT, and
      // VS Code choose once discovery advertises it. A host identifies itself
      // by an https URL instead of registering a new client per connection.
      // Safe only because D3 (native default) and D4 (consent names the
      // requester and the vouching domain) are in place: Claude Code's
      // document states no application_type and needs any-port loopback.
      // oidc-provider ships it as experimental; when an upgrade moves the
      // draft, construction fails until this ack is re-reviewed. Only reviewed
      // publishers' documents are fetched, and an unlisted one's for a
      // connection it already holds; any other id is `invalid_client` with no
      // outbound request. A cached document skips `allowFetch`, so
      // `allowClient` applies the same rule on every use.
      clientIdMetadataDocument: {
        enabled: true,
        ack: CIMD_DRAFT,
        allowFetch: mayUseClientMetadataDocument,
        allowClient: (ctx, client) =>
          mayUseClientMetadataDocument(ctx, client.clientId),
      },
      resourceIndicators: {
        enabled: true,
        // The identity client (Discourse) never gets a resource — leaving it
        // undefined here makes oidc-provider issue a plain userinfo-scoped access
        // token instead of one bound to the MCP resource (see oidc-provider's own
        // resourceIndicators docs: "if ... no resource parameter is present — an
        // Access Token for the UserInfo Endpoint is returned").
        defaultResource: (_ctx, client, oneOf) => {
          // Falsy (not just literally undefined) reads as "no resource" —
          // see oidc-provider's checkResource/emptyResource.
          const configuredResource = resourceForClient(client.clientId);
          return selectOAuthResource(configuredResource, oneOf);
        },
        // Released hosts such as Docker Gateway omit resource on refresh.
        // With openid present, the provider otherwise issues a UserInfo token
        // instead of the API JWT. Reuse only the resource already in the
        // refresh grant; normal resource validation still enforces its audience.
        // Authorization-code exchanges and identity clients keep their behavior.
        useGrantedResource: (ctx) =>
          ctx.oidc.params?.grant_type === "refresh_token" &&
          Boolean(resourceForClient(ctx.oidc.client?.clientId)),
        getResourceServerInfo: (_ctx, resourceIndicator, client) => {
          const configuredResource = resourceForClient(client.clientId);
          if (!configuredResource) {
            throw new errors.InvalidTarget(
              "identity clients cannot request an API resource",
            );
          }
          if (resourceIndicator !== configuredResource) {
            throw new errors.InvalidTarget(
              isMobileOAuthClient(client.clientId)
                ? "the native client must use the API resource"
                : "dynamic clients must use the MCP resource",
            );
          }
          return {
            scope: `openid offline_access ${API_SCOPES.join(" ")}`,
            accessTokenFormat: "jwt",
          };
        },
      },
      revocation: { enabled: true },
      // oidc-provider turns DPoP on by default, which would advertise
      // `dpop_signing_alg_values_supported` and bind a token to the key of any
      // client that sends a `DPoP` proof (`token_type: DPoP`, `cnf.jkt`). No
      // resource here verifies that binding (RFC 9449 §7): MCP, REST and
      // GraphQL take only `Bearer`, so a bound token would pass as a bearer
      // and a client following the RFC would be refused. Off, the provider
      // ignores the header and issues the plain bearer the protected-resource
      // metadata promises. No first-party client or ADR 019 host sends DPoP.
      dPoP: { enabled: false },
    },

    pkce: {
      required: () => true,
    },

    routes: {
      authorization: AUTHORIZATION_ROUTE,
      token: "/api-gateway/oauth/token",
      registration: "/api-gateway/oauth/reg",
      revocation: "/api-gateway/oauth/revoke",
      jwks: "/api-gateway/oauth/jwks",
      end_session: "/api-gateway/oauth/logout",
      // userinfo and PAR are enabled by oidc-provider's defaults; remap them under
      // the gateway namespace so the advertised discovery endpoints are reachable
      // (the catch-all delegate + dashboard proxy only cover /api-gateway/oauth/*).
      userinfo: "/api-gateway/oauth/me",
      pushed_authorization_request: "/api-gateway/oauth/request",
    },

    interactions: {
      policy,
      url: (_ctx, interaction) => {
        const path = isIdentityOAuthClient(interaction.params.client_id)
          ? "/oauth/identity-consent"
          : isMobileOAuthClient(interaction.params.client_id)
            ? "/oauth/mobile-consent"
            : "/oauth/consent";
        const consentUrl = new URL(
          path.replace(/^\//, ""),
          `${config.oauth.interactionUrl}/`,
        );
        consentUrl.searchParams.set("uid", interaction.uid);
        if (!isIdentityOAuthClient(interaction.params.client_id)) {
          consentUrl.searchParams.set(
            "scope",
            supportedScope(interaction.params.scope),
          );
        }
        if (isMobileOAuthClient(interaction.params.client_id)) {
          // The app marker: a sign-in the app started never reaches pricing
          // or Checkout (ADR 001 D14).
          consentUrl.searchParams.set("beancount_app", "1");
          // Only the native client's interaction page knows what to do with
          // the hint; MCP and identity clients never see it, and a value this
          // server does not recognise is simply not forwarded.
          const hint = interaction.params.screen_hint;
          if (typeof hint === "string" && FORWARDED_SCREEN_HINTS.has(hint)) {
            consentUrl.searchParams.set("screen_hint", hint);
          }
        }
        return consentUrl.toString();
      },
    },

    // Called with the status already set, and at the authorization endpoint
    // only for an error that must not go to the client's redirect URI.
    renderError: (ctx, out, error) => {
      const clientId = ctx.oidc.params?.client_id;
      ctx.type = "html";
      ctx.body = renderOAuthErrorPage({
        out,
        error,
        clientId,
        clientIsListed:
          typeof clientId === "string" &&
          isReviewedClientMetadataDocument(clientId),
        apiKeysUrl: new URL(
          "settings/api-keys",
          `${config.oauth.interactionUrl}/`,
        ).toString(),
      });
    },

    // accountId (this function's `sub` param) is "userId:ledgerId" for MCP grants,
    // bare "userId" for identity grants. oidc-provider always uses accountId
    // itself, verbatim, as the id_token/userinfo `sub` claim — the `sub` key
    // returned from claims() below is required by the IdentityClaims type but is
    // not actually consulted for that purpose; look up the real user by the bare
    // userId regardless of which shape accountId has.
    //
    // No account means refused: `invalid_grant` on a token request, 401 on
    // UserInfo, and the login prompt (`policy` above) on an authorization.
    // A refresh is also refused when its grant's pinned ledger was renamed
    // and its holder can no longer read it (`oauthGrantMayRefresh`).
    findAccount: async (_ctx, sub, token) => {
      const userId = userIdOf(sub);
      const user = await layers.database.models.user.getById(
        layers.database.db,
        userId,
      );
      if (!user || !accountMayAuthenticate(user)) return undefined;
      const ledgerId = ledgerIdOf(sub);
      if (token?.kind === "RefreshToken" && token.grantId && ledgerId) {
        const mayRefresh = await oauthGrantMayRefresh({
          userId,
          clientId: token.clientId,
          scopes: token.scope?.split(" ") ?? [],
          ledgerId,
          ledgerRepoId: await ledgerPins
            .of({ grantId: token.grantId, accountId: sub })
            .boundRepoId(),
        });
        if (!mayRefresh) return undefined;
      }
      return {
        accountId: sub,
        claims: (_use, scope): IdentityClaims => {
          const claims: IdentityClaims = { sub };
          const scopes = new Set(scope.split(" "));
          if (scopes.has("email")) {
            claims.email = user.email;
            // Every account is created through a magic-link or OTP flow that
            // already proves address ownership — no separate verified flag exists.
            claims.email_verified = true;
          }
          if (scopes.has("profile")) {
            claims.preferred_username = user.ledger_username;
            const name = [user.firstName, user.lastName]
              .filter(Boolean)
              .join(" ");
            if (name) claims.name = name;
            if (user.avatarUrl) claims.picture = user.avatarUrl;
          }
          return claims;
        },
      };
    },

    // accountId is "userId:ledgerId" for MCP grants — split into a clean ledger_id
    // claim; identity grants have no ledger suffix, so this resolves to undefined.
    // `ledger_repo_id` is the repository stored for the grant at consent, so a
    // refresh replays it rather than re-reading whatever holds the name now.
    //
    // `grant_id` names the grant the token was issued under. A JWT access token
    // is never stored, so revoking its grant deleted nothing it depended on and
    // the token kept working until it expired; every surface now refuses a
    // token whose grant is gone (`resolveIdentity`, w31-routine/445).
    extraTokenClaims: async (_ctx, token) => {
      const accountId = "accountId" in token ? (token.accountId ?? "") : "";
      const grantId = "grantId" in token ? token.grantId : undefined;
      return {
        ...(await ledgerPinClaims(
          accountId,
          grantId ? ledgerPins.of({ grantId, accountId }) : undefined,
          resolveLedgerPin,
        )),
        ...(grantId ? { grant_id: grantId } : {}),
      };
    },

    // Not extra metadata: listing `redirect_uris` runs the validator over it
    // for every client — DCR registrations, CIMD documents and stored clients.
    // oidc-provider's web rules allow a plain `http` redirect to any host; the
    // MCP authorization spec, OAuth 2.1 and the security BCP allow only https
    // or loopback, as native rules already enforce (w23-routine/040).
    //
    // `metadata` is what a registration would store, with the fields
    // oidc-provider does not know already dropped. Only registration stores it.
    extraClientMetadata: {
      properties: ["redirect_uris"],
      validator: (ctx, key, value, metadata) => {
        if (key !== "redirect_uris") return;
        if (
          ctx?.oidc?.route === "registration" &&
          exceedsStoredInputLimit(metadata)
        ) {
          throw new errors.InvalidClientMetadata(
            "client metadata must not exceed 8 KB",
          );
        }
        if (metadata.application_type !== "web") return;
        for (const uri of (value as string[] | undefined) ?? []) {
          if (!isHttpsOrLoopback(uri)) {
            throw new errors.InvalidClientMetadata(
              "redirect_uris must use https unless they are loopback",
            );
          }
        }
      },
    },

    fetchResponseBodyLimits: CLIENT_FETCH_BODY_LIMITS,

    clientDefaults: {
      id_token_signed_response_alg: "ES256",
      // ADR 019 D3: a registration that states no `application_type` is
      // native. OIDC's default is `web`, which refuses Cursor's private-use
      // redirect and matches loopback redirects only on the registered port,
      // so Cursor fails before consent and VS Code fails whenever its
      // preferred port is busy. Native clients always see consent
      // (oidc-provider's `native_client_prompt`); a client that states `web`
      // keeps web rules, and so does the Discourse static client.
      application_type: "native",
    },

    cookies: { keys: [config.jwt.secret] },
    scopes: [...SUPPORTED_SCOPES],
    claims: {
      openid: ["sub"],
      email: ["email", "email_verified"],
      profile: ["name", "preferred_username", "picture"],
    },

    ttl: {
      AccessToken: OAUTH_CONFIG.ttl.accessTokenSeconds,
      AuthorizationCode: OAUTH_CONFIG.ttl.authorizationCodeSeconds,
      RefreshToken: (_ctx, token, client) =>
        lifetimes.refreshToken(client?.clientId ?? token.clientId),
      Interaction: OAUTH_CONFIG.ttl.interactionSeconds,
      // The authorization server's own browser SSO cookie — deliberately short
      // and unrelated to how long an app stays signed in. It only decides
      // whether a *new* authorization has to re-enter credentials.
      Session: (_ctx, session) =>
        session.accountId
          ? OAUTH_CONFIG.ttl.authorizationServerSessionSeconds
          : OAUTH_CONFIG.ttl.signedOutSessionSeconds,
      Grant: (_ctx, grant) => lifetimes.grant(grant.clientId, grant.iat),
    },

    rotateRefreshToken: (ctx) => {
      const { RefreshToken: refreshToken, Client: client } = ctx.oidc.entities;
      if (!refreshToken || !client) return false;
      return shouldRotateRefreshToken(client, refreshToken);
    },
  });

  // Provider extends Koa — proxy=true makes it read X-Forwarded-Host/Proto when
  // building absolute URLs (discovery endpoints, auth-flow redirects).
  provider.proxy = true;

  // The provider revokes a grant's tokens model by model and never reaches the
  // grant's stored ledger pin, so drop it here. A row left behind names a grant
  // that can no longer mint a token, and expires on its own.
  provider.on("grant.revoked", (_ctx, grantId) => {
    void ledgerPins.forget(grantId).catch((error: unknown) =>
      oidcLogger.warn("could not remove a revoked grant's ledger pin", {
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  });

  logRefusedClientDocuments(provider);

  // ADR 019 D5: oidc-provider follows OIDC and drops `offline_access` from an
  // authorization request whose `prompt` lacks `consent`, and then issues no
  // refresh token. A host that asks for it without that prompt (Hermes Agent)
  // would be signed out when its first access token expires. A third-party
  // host always sees the consent page, which lists "stay signed in" once the
  // scope survives, so ask for that consent explicitly. `prompt=none` is a
  // silent request and is left alone. Hosts authorize with GET (POST is not
  // mounted); a pushed authorization request (PAR) is not rewritten, and no
  // MCP SDK sends one.
  provider.use(async (ctx, next) => {
    if (ctx.method === "GET" && ctx.path === AUTHORIZATION_ROUTE) {
      const { client_id: clientId, scope, prompt = "" } = ctx.query;
      // A repeated `prompt` arrives as an array; oidc-provider refuses it.
      if (
        isThirdPartyOAuthClient(clientId) &&
        typeof scope === "string" &&
        scope.split(" ").includes("offline_access") &&
        typeof prompt === "string"
      ) {
        const prompts = prompt.split(" ").filter(Boolean);
        if (!prompts.includes("consent") && !prompts.includes("none")) {
          ctx.query = {
            ...ctx.query,
            prompt: [...prompts, "consent"].join(" "),
          };
        }
      }
    }
    await next();
  });

  // oidc-provider writes a Grant only at authorization time, and every refresh
  // runs `validateGrant` first — so the Grant's expiry, not the refresh token's,
  // is what actually caps a session. Re-save the grant after a successful
  // refresh so its expiry slides forward with the rotated token; without this
  // an actively used phone, or a connector used every month (ADR 019 D5), would
  // still be signed out a fixed term after it last authorized. Third-party
  // grants slide only up to one year after authorization (`ttl.Grant` caps the
  // term), then the host re-authorizes. Discourse never slides. `provider.use`
  // inserts ahead of the provider's own dispatch, so `next()` here is the token
  // endpoint itself.
  provider.use(async (ctx, next) => {
    await next();
    const { oidc } = ctx as unknown as KoaContextWithOIDC;
    if (oidc?.route !== "token" || ctx.status !== 200) return;
    const refreshToken = oidc.entities.RefreshToken;
    const clientId = refreshToken?.clientId;
    if (!refreshToken?.grantId || !lifetimes.slides(clientId)) return;

    try {
      const grant = await provider.Grant.find(refreshToken.grantId);
      if (!grant) return;
      // An active app refreshes hourly; rewriting the row every time buys
      // nothing. Skip while the grant still outlives a freshly rotated refresh
      // token. Compare the two policies directly rather than assuming a fixed
      // amount of slack between independently configured lifetimes.
      const now = Math.floor(Date.now() / 1000);
      if (grant.exp && grant.exp - now > lifetimes.refreshToken(clientId))
        return;
      // Past the yearly ceiling there is nothing left to extend.
      if (lifetimes.grant(clientId, grant.iat, now) <= 0) return;
      // `save()` persists `remainingTTL`, which is whatever is *left* once exp
      // is set. Clearing both cached values makes it compute a fresh full term
      // from `ttl.Grant` instead of re-saving the time already served.
      delete grant.exp;
      delete (grant as { expiresIn?: number }).expiresIn;
      await grant.save();
    } catch (error) {
      // The refresh itself already succeeded — the client keeps its new tokens
      // and the grant simply does not slide this time. Never turn a bookkeeping
      // failure into a failed sign-in.
      oidcLogger.warn("could not extend the grant lifetime", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  const cb = provider.callback();

  // The discovery document and every redirect must reflect the configured issuer
  // — the same value that signs token `iss` — NOT whatever Host/X-Forwarded-* the
  // current proxy chain happens to send. Without this, oidc-provider derives those
  // absolute URLs from the request host, so a change in upstream network topology
  // (new LB hop dropping X-Forwarded-Host, a client hitting the backend directly,
  // a missing X-Forwarded-Proto) makes the endpoints drift away from `issuer` and
  // breaks OIDC/MCP clients that enforce same-origin metadata. Pin the forwarded
  // headers to the issuer so OIDC responses stay deterministic across topologies.
  const issuerUrl = new URL(config.oauth.issuer);
  function pinRequestToIssuer(req: IncomingMessage): void {
    req.headers.host = issuerUrl.host;
    req.headers["x-forwarded-host"] = issuerUrl.host;
    req.headers["x-forwarded-proto"] = issuerUrl.protocol.slice(0, -1); // "https"
    // The public reverse proxy strips an issuer path prefix before Koa routing.
    // oidc-provider normally learns that mount path from `originalUrl`; restore
    // it here so discovery and resume URLs retain the configured public prefix.
    const issuerPath = issuerUrl.pathname.replace(/\/$/, "");
    if (issuerPath) {
      (req as IncomingMessage & { originalUrl?: string }).originalUrl =
        `${issuerPath}${req.url ?? ""}`;
    }
  }

  // --- Interaction endpoints (registered BEFORE catch-all) ---

  router.get("/api-gateway/oauth/interaction/:uid", async (ctx) => {
    try {
      pinRequestToIssuer(ctx.req);
      const interaction = await provider.interactionDetails(ctx.req, ctx.res);
      // The provider selects by signed cookie; another tab may have replaced it
      // after this page loaded. Never use that cookie for a different URL UID.
      if (interaction.uid !== ctx.params.uid) {
        throw new errors.InvalidRequest("authorization interaction mismatch");
      }
      const clientId = String(interaction.params.client_id ?? "");
      const client = clientId
        ? await provider.Client.find(clientId)
        : undefined;
      ctx.body = {
        uid: interaction.uid,
        client: interaction.params.client_id,
        scope: supportedScope(interaction.params.scope),
        resource: interaction.params.resource,
        // ADR 019 D4: what the consent page shows so a person can tell who is
        // asking. The redirect host is the one thing a requester cannot choose
        // freely — the code goes there; the name is whatever the app called
        // itself; a CIMD client's id host is the domain vouching for it.
        redirect_uri: interaction.params.redirect_uri ?? null,
        client_name: client?.clientName ?? null,
        client_id_host: cimdHost(client),
        loopback_only: isLoopbackOnly(client?.redirectUris ?? []),
      };
    } catch (err) {
      oidcLogger.warn("Failed to get interaction details", {
        uid: ctx.params.uid,
        error: err instanceof Error ? err.message : String(err),
      });
      ctx.status = 400;
      ctx.body = { error: "interaction_not_found" };
    }
  });

  // Only the dashboard server posts here, forwarding its consent form with
  // neither `Origin` nor `Sec-Fetch-Site`. The check runs ahead of the handler
  // because `pinRequestToIssuer` rewrites the `Host` headers it compares with.
  router.post(
    "/api-gateway/oauth/interaction/:uid/login",
    requireOwnPage(config),
    async (ctx) => {
      try {
        pinRequestToIssuer(ctx.req);
        const interaction = await provider.interactionDetails(ctx.req, ctx.res);
        if (interaction.uid !== ctx.params.uid) {
          throw new errors.InvalidRequest("authorization interaction mismatch");
        }
        const { params, prompt } = interaction;

        const interactionBody = ctx.request.body as {
          decision?: string;
          ledgerId?: string;
          accountWide?: boolean | string;
          scope?: string;
        };
        if (interactionBody.decision === "cancel") {
          await provider.interactionFinished(
            ctx.req,
            ctx.res,
            { error: "access_denied", error_description: "User cancelled" },
            { mergeWithLastSubmission: false },
          );
          ctx.respond = false;
          return;
        }

        const { user, identity } = await resolveAuthUser(ctx, {
          models: layers.database.models,
          db: layers.database.db,
          config,
        });

        // Consent is an authorization decision, not merely an authenticated one.
        // Everything below derives the new grant's authority from the REQUEST —
        // `params.scope` for the scopes, `interactionBody.ledgerId` for the pin —
        // so whoever approves here hands out power they were never asked to hold.
        // Without this, a `ledger.read` API key pinned to one ledger could approve
        // an account-wide `ledger.admin` grant for a client it registered itself
        // via open DCR, and walk away with a 30-day refresh token: escalation in
        // two hops, no browser, no user interaction.
        //
        // A delegated scope cannot express "this person agreed", so the credential
        // must be the product's own browser session — the same rule CLI device
        // approval applies (`cli-auth-service.authorizeSession`). A CLI sign-in
        // is a session too, but the grant would outlive its month and its logout.
        // This route sits outside the op-class gate by necessity
        // (always-public.ts: requiring a token to obtain a token closes the only
        // door in), which is exactly why the check has to live here.
        assertBrowserSession(
          identity,
          layers.database.models.jwt,
          "Approving an OAuth authorization",
        );

        // oidc-provider v9 requires an explicit Grant document to issue an auth code.
        // Without grantId in the consent result, the resumed auth endpoint finds no grant
        // and re-enters the interaction loop.
        // Use params.scope for OIDC scopes: prompt.details.missingOIDCScope is only
        // populated when prompt.name === "consent", but the initial interaction is
        // prompt.name === "login". params.scope is always present.
        const requestedScope = supportedScope(params.scope);

        let accountId: string;
        let grant: Grant;
        let pinnedRepoId: number | undefined;

        if (isIdentityOAuthClient(params.client_id)) {
          // Identity-only login (e.g. the Discourse forum) — no ledger concept, no
          // resource scope: this client never gets a resource (see defaultResource).
          accountId = user.id;
          grant = new provider.Grant({
            accountId,
            clientId: params.client_id as string,
          });
          grant.addOIDCScope(requestedScope);
        } else {
          const { ledgerId } = interactionBody;

          if (isMobileOAuthClient(params.client_id) && ledgerId) {
            throw new errors.InvalidRequest(
              "the native client grant must be account-wide",
            );
          }

          // Third-party clients must explicitly distinguish a restricted grant
          // from access across the user's ledgers. Missing form fields cannot
          // silently remove the ledger restriction.
          if (!isMobileOAuthClient(params.client_id)) {
            const accountWide =
              interactionBody.accountWide === true ||
              interactionBody.accountWide === "true";
            if ((!ledgerId && !accountWide) || (ledgerId && accountWide)) {
              throw new errors.InvalidRequest(
                "select either one ledger or explicit account-wide access",
              );
            }
          }

          // Both consent pages show the scopes from their URL and post them back;
          // whichever restriction was chosen, the grant holds exactly what the
          // person saw. A page that showed no scopes posts none.
          if ((interactionBody.scope ?? "") !== requestedScope) {
            throw new errors.InvalidRequest(
              "the displayed scopes do not match the interaction",
            );
          }

          // The repository the person approved, taken from the same lookup that
          // checked their access, so the pin names the ledger they saw.
          pinnedRepoId = ledgerId
            ? (
                await assertLedgerAccess(ledgerId, user.id, {
                  models: layers.database.models,
                  db: layers.database.db,
                  favaClientFactory: layers.clients.favaClientFactory,
                })
              ).ledgerRepoId
            : undefined;

          accountId = ledgerId ? `${user.id}:${ledgerId}` : user.id;

          grant = new provider.Grant({
            accountId,
            clientId: params.client_id as string,
          });
          grant.addOIDCScope(requestedScope);

          // Resource scopes: missingResourceScopes is populated only for "consent"
          // prompts. For "login" prompts, fall back to params.resource or the
          // configured default.
          const details = prompt.details as {
            missingResourceScopes?: Record<string, string[]>;
          };
          if (
            details.missingResourceScopes &&
            Object.keys(details.missingResourceScopes).length > 0
          ) {
            // These details are a delta against the previous SSO grant. This
            // grant is new, so it needs the complete approved request; copying
            // only the delta loses existing scopes and resumes into consent.
            for (const indicator of Object.keys(
              details.missingResourceScopes,
            )) {
              grant.addResourceScope(indicator, requestedScope);
            }
          } else {
            const paramResources = Array.isArray(params.resource)
              ? params.resource.filter(
                  (resource): resource is string =>
                    typeof resource === "string",
                )
              : typeof params.resource === "string"
                ? [params.resource]
                : [];
            const selectedResources =
              paramResources.length > 0
                ? paramResources
                : isMobileOAuthClient(params.client_id)
                  ? [resources[OAUTH_CONFIG.clients.mobile.resource]]
                  : [resources[OAUTH_CONFIG.dynamicRegistration.resource]];
            // oidc-provider separates the OIDC and resource portions when the
            // grant is evaluated. Passing the original request here is required
            // for it to retain `offline_access` and avoid a second consent loop;
            // unsupported values were already dropped by `supportedScope`.
            for (const resource of selectedResources) {
              grant.addResourceScope(resource, requestedScope);
            }
          }
        }

        // A password reset revokes every grant, so one saved here ends with the
        // session that approved it.
        const grantId = await whileSessionStands(
          layers.database.db,
          layers.database.models,
          identity,
          async () => {
            const saved = await grant.save();
            // Before any code is issued, so the grant's first token already
            // carries the approved repository.
            if (pinnedRepoId !== undefined) {
              await ledgerPins
                .of({ grantId: saved, accountId })
                .bind(pinnedRepoId);
            }
            await keepClient(String(params.client_id));
            return saved;
          },
        );

        await provider.interactionFinished(
          ctx.req,
          ctx.res,
          {
            login: { accountId },
            consent: { grantId },
          },
          { mergeWithLastSubmission: false },
        );

        ctx.respond = false;
      } catch (err) {
        oidcLogger.warn("Interaction login failed", {
          uid: ctx.params.uid,
          error: err instanceof Error ? err.message : String(err),
        });
        // A refused credential is not a malformed request: this handler runs
        // outside the REST error middleware (it owns `ctx.respond` for the
        // provider's redirects), so map the category here rather than reporting
        // every failure as 400 and leaving a caller unable to tell "your consent
        // was rejected" from "your form was wrong".
        ctx.status =
          err instanceof DomainError
            ? (err.httpStatusHint ?? CATEGORY_HTTP_STATUS[err.category])
            : 400;
        ctx.body = {
          error: err instanceof Error ? err.message : "Login failed",
        };
      }
    },
  );

  // Delegate /api-gateway/oauth/* to oidc-provider (no koa-mount, path preserved)
  router.all("/api-gateway/oauth/{*path}", async (ctx) => {
    try {
      pinRequestToIssuer(ctx.req);
      const identity = identityFromState(ctx);
      if (isBrowserSession(identity, layers.database.models.jwt)) {
        signedInUsers.set(ctx.req, identity.userId);
      }
      ctx.respond = false;
      await cb(ctx.req, ctx.res);
    } catch (err) {
      oidcLogger.error("oidc-provider error", {
        error: err instanceof Error ? err.message : String(err),
      });
      if (!ctx.res.headersSent) {
        ctx.res.writeHead(500, { "Content-Type": "application/json" });
        ctx.res.end(JSON.stringify({ error: "Internal server error" }));
      }
    }
  });

  // oidc-provider serves its discovery document at this path (proxied by dashboard)
  const authorizationServerMetadataPath = oauthWellKnownPath(
    "oauth-authorization-server",
    config.oauth.issuer,
  );
  const serveAuthorizationServerMetadata: Router.Middleware = async (ctx) => {
    try {
      // oidc-provider is mounted at the backend root. A public path prefix is
      // represented in the configured issuer and reverse proxy, not in its
      // internal router, so normalize the RFC 8414 derived URL before delegating.
      ctx.req.url = "/.well-known/oauth-authorization-server";
      pinRequestToIssuer(ctx.req);
      ctx.respond = false;
      await cb(ctx.req, ctx.res);
    } catch (err) {
      oidcLogger.error("Well-known endpoint error", {
        error: err instanceof Error ? err.message : String(err),
      });
      if (!ctx.res.headersSent) {
        ctx.res.writeHead(500, { "Content-Type": "application/json" });
        ctx.res.end(JSON.stringify({ error: "Internal server error" }));
      }
    }
  };
  router.get(authorizationServerMetadataPath, serveAuthorizationServerMetadata);

  // RFC 9728: Protected Resource Metadata. Advertises the closed API scope
  // vocabulary so a discovery-driven client requests exactly those
  // (ADR 0006 D3). The MCP 401 challenge names the same set.
  router.get("/.well-known/oauth-protected-resource", async (ctx) => {
    ctx.body = {
      resource: resources[OAUTH_CONFIG.dynamicRegistration.resource],
      authorization_servers: [config.oauth.issuer],
      scopes_supported: [
        ...OAUTH_CONFIG.dynamicRegistration.scopePrefix,
        ...API_SCOPES,
      ],
      bearer_methods_supported: ["header"],
    };
  });

  const canonicalResource =
    resources[OAUTH_CONFIG.resourceBindings.applicationApi];
  router.get(
    oauthWellKnownPath("oauth-protected-resource", canonicalResource),
    async (ctx) => {
      ctx.body = {
        resource: canonicalResource,
        authorization_servers: [config.oauth.issuer],
        scopes_supported: [...API_SCOPES],
        bearer_methods_supported: ["header"],
      };
    },
  );
}

import type { Provider } from "oidc-provider";
import { OPENCLAW_CLIENT_METADATA } from "../utils/openclaw-client-metadata";

const DAY_SECONDS = 24 * 60 * 60;

const OAUTH_RESOURCE_PATHS = {
  // Historical protocol identifier for the application API. This is an OAuth
  // audience, not an HTTP mount; released native clients and their persisted
  // grants are bound to this exact value.
  api: "/v1",
  mcp: "/api-gateway/mcp",
} as const;

export type OAuthResource = keyof typeof OAUTH_RESOURCE_PATHS;

const OAUTH_RESOURCE_BINDINGS = {
  applicationApi: "api",
  mcp: "mcp",
} as const satisfies Record<string, OAuthResource>;

/**
 * Every audience this server issues access tokens for, in the order a token is
 * tried against them: the application API, then the MCP endpoint. Only a route
 * that must admit a token from either surface takes them all; every other
 * route admits its own audience alone.
 */
export const ISSUED_OAUTH_RESOURCES: readonly OAuthResource[] = [
  OAUTH_RESOURCE_BINDINGS.applicationApi,
  OAUTH_RESOURCE_BINDINGS.mcp,
];

/**
 * OAuth client, audience, and lifetime policy.
 *
 * Deployment-specific inputs (issuer, interaction origin, signing keys, and
 * the Discourse client secret) stay in AppConfig. Client identity, redirect
 * URIs, audience selection, and lifetimes live here so tests and runtime code
 * cannot quietly configure different OAuth clients.
 */
export const OAUTH_CONFIG = {
  // OAuth resource identifiers, not HTTP mount points. The keys are also the
  // closed vocabulary used by clients and resource-server verification.
  resources: OAUTH_RESOURCE_PATHS,
  resourceBindings: OAUTH_RESOURCE_BINDINGS,
  clients: {
    mobile: {
      registration: "static",
      clientId: "beancount-mobile",
      clientName: "Beancount Mobile",
      applicationType: "native",
      redirectUris: [
        "io.beancount.ios:/oauth/callback",
        "io.beancount.android:/oauth/callback",
      ],
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      tokenEndpointAuthMethod: "none",
      scopePrefix: ["openid", "offline_access"],
      resource: OAUTH_RESOURCE_BINDINGS.applicationApi,
      refreshTokenTtlSeconds: 365 * DAY_SECONDS,
      // The grant must outlive the refresh token it backs. A day of slack
      // absorbs clock skew and the ordering of the two persistence writes.
      grantTtlSeconds: 366 * DAY_SECONDS,
    },
    discourse: {
      registration: "static",
      clientId: "discourse-forum",
      // Stated, not defaulted: dynamic clients default to native (ADR 019 D3).
      applicationType: "web",
      redirectUris: ["https://beancount.io/forum/auth/oidc/callback"],
      grantTypes: ["authorization_code"],
      responseTypes: ["code"],
      tokenEndpointAuthMethod: "client_secret_basic",
      resource: null,
    },
  },
  // Agents that connect with a fixed client id instead of registering (ADR 019
  // D6). Public PKCE clients, and third parties in every other respect: MCP
  // audience, consent on every authorization, the `thirdParty` lifetimes. A
  // loopback redirect matches on any port because the clients are native.
  agentClients: [
    {
      clientId: "claude",
      clientName: "Claude",
      redirectUris: [
        "http://localhost/callback",
        "http://127.0.0.1/callback",
        "https://claude.ai/api/mcp/auth_callback",
      ],
    },
    {
      clientId: "codex",
      clientName: "Codex",
      redirectUris: ["http://127.0.0.1/callback", "http://localhost/callback"],
    },
    {
      clientId: "cursor",
      clientName: "Cursor",
      redirectUris: [
        "http://localhost:8787/callback",
        "https://www.cursor.com/agents/mcp/oauth/callback",
        "cursor://anysphere.cursor-mcp/oauth/callback",
      ],
    },
    {
      clientId: "pi",
      clientName: "Pi",
      redirectUris: ["http://localhost/callback", "http://127.0.0.1/callback"],
    },
    {
      clientId: "cline",
      clientName: "Cline",
      redirectUris: [
        "http://127.0.0.1/mcp/oauth/callback",
        "http://localhost/mcp/oauth/callback",
      ],
    },
  ],
  // The client metadata documents (CIMD) this server fetches (ADR 019 D6). A
  // host is listed when only its publisher can put a document there, and all
  // of its documents are accepted: Claude has three and may use any of them.
  // Anything else is listed by exact URL, `github.io` above all, where anyone
  // can publish a page.
  clientMetadataDocuments: {
    hosts: ["claude.ai", "chatgpt.com", "vscode.dev", "insiders.vscode.dev"],
    urls: [
      // Hermes Agent
      "https://nousresearch.github.io/hermes-agent/docs/oauth/client-metadata.json",
      "https://app.lobehub.com/oauth/connector/client-metadata.json",
      "https://glama.ai/mcp/inspector/oauth/client-metadata.json",
      "https://glama.ai/api/app/mcp/oauth/client-metadata.json",
      "https://cursor.com/oauth/mcp-client.json",
      "https://muse.ai/oauth/client.json",
      "https://grok.com/oauth/mcp-client.json",
      "https://www.perplexity.ai/.well-known/mcp-client.json",
      "https://zed.dev/oauth/client-metadata.json",
      "https://opencode.ai/oauth/opencode/client.json",
      "https://goose-docs.ai/oauth/client-metadata.json",
      OPENCLAW_CLIENT_METADATA.client_id,
    ],
  },
  dynamicRegistration: {
    enabled: true,
    resource: OAUTH_RESOURCE_BINDINGS.mcp,
    // Ahead of the API scopes in the set the MCP resource advertises
    // (`scopes_supported`) and names in its 401 challenge, so a host that
    // asks for exactly that set also gets a refresh token.
    scopePrefix: ["openid", "offline_access"],
  },
  // Every client that is not one of the first-party `clients` above: the
  // `agentClients`, and DCR and CIMD hosts (Claude, ChatGPT, VS Code, …). ADR 019 D5: a connector's
  // rhythm is the monthly close, so a connection lasts while it is used at
  // least every 45 days, and is re-approved a year after authorization —
  // these hosts keep refresh tokens with ledger write authority on their own
  // servers. Reviewed code values, never environment variables.
  thirdParty: {
    refreshTokenTtlSeconds: 45 * DAY_SECONDS,
    // A day of slack over the refresh token, as the mobile client keeps.
    grantTtlSeconds: 46 * DAY_SECONDS,
    grantCeilingSeconds: 365 * DAY_SECONDS,
  },
  ttl: {
    accessTokenSeconds: 60 * 60,
    authorizationCodeSeconds: 10 * 60,
    interactionSeconds: 10 * 60,
    authorizationServerSessionSeconds: 14 * DAY_SECONDS,
    defaultRefreshTokenSeconds: 30 * DAY_SECONDS,
    defaultGrantSeconds: 14 * DAY_SECONDS,
  },
  refreshRotation: {
    // oidc-provider's own non-exported cutoff. The mobile client deliberately
    // overrides it so its year-long idle window can continue sliding.
    defaultLifetimeCutoffSeconds: 365.25 * DAY_SECONDS,
    defaultPercentagePassed: 70,
    // A rotated mobile refresh token presented again within this many seconds
    // is rotated once more instead of revoking the grant (ADR 019 D5).
    reuseGraceSeconds: 30,
  },
  interaction: {
    signupScreenHint: "signup",
    // The app's first Sign In after a sign-out: the browser is still signed
    // in, and the page asks which account instead of a one-tap Approve
    // (w21/153).
    selectAccountScreenHint: "select_account",
  },
} as const;

export const MOBILE_CLIENT_ID = OAUTH_CONFIG.clients.mobile.clientId;
export const MOBILE_REDIRECT_URIS = OAUTH_CONFIG.clients.mobile.redirectUris;
export const DISCOURSE_CLIENT_ID = OAUTH_CONFIG.clients.discourse.clientId;
export const DISCOURSE_REDIRECT_URI =
  OAUTH_CONFIG.clients.discourse.redirectUris[0];

export type OAuthResources = {
  [Resource in OAuthResource]: string;
};

/** Resolve issuer-relative resource names into the exact token audiences. */
export function oauthResources(issuer: string): OAuthResources {
  return Object.fromEntries(
    Object.entries(OAUTH_CONFIG.resources).map(([resource, path]) => [
      resource,
      `${issuer}${path}`,
    ]),
  ) as OAuthResources;
}

/** Resolve an untrusted catalog key without ever dropping audience checking. */
export function oauthResource(
  issuer: string,
  resource: unknown,
): string | undefined {
  if (
    typeof resource !== "string" ||
    !Object.prototype.hasOwnProperty.call(OAUTH_CONFIG.resources, resource)
  ) {
    return undefined;
  }
  return oauthResources(issuer)[resource as OAuthResource];
}

export const isMobileOAuthClient = (clientId: unknown): boolean =>
  clientId === MOBILE_CLIENT_ID;

export const isIdentityOAuthClient = (clientId: unknown): boolean =>
  clientId === DISCOURSE_CLIENT_ID;

/**
 * An agent or MCP host: a fixed `agentClients` id, a CIMD document or a DCR
 * registration. Any client that is not one of the first-party ones.
 */
export const isThirdPartyOAuthClient = (clientId: unknown): boolean =>
  typeof clientId === "string" &&
  clientId !== "" &&
  !isMobileOAuthClient(clientId) &&
  !isIdentityOAuthClient(clientId);

/** Whether a client metadata document's publisher is reviewed (ADR 019 D6). */
export function isReviewedClientMetadataDocument(clientId: string): boolean {
  const { hosts, urls } = OAUTH_CONFIG.clientMetadataDocuments;
  const url = URL.parse(clientId);
  return (
    url?.protocol === "https:" &&
    ((hosts as readonly string[]).includes(url.host) ||
      (urls as readonly string[]).includes(clientId))
  );
}

/**
 * The lifetimes one class of client gets, in seconds, and whether its grant
 * slides forward on each refresh (ADR 019 D5). The identity client never
 * slides: it gets no refresh token.
 */
function lifetimeProfile(clientId: unknown): {
  refreshToken: number;
  grant: number;
  grantCeiling?: number;
  slides: boolean;
} {
  if (isMobileOAuthClient(clientId)) {
    const { refreshTokenTtlSeconds, grantTtlSeconds } =
      OAUTH_CONFIG.clients.mobile;
    return {
      refreshToken: refreshTokenTtlSeconds,
      grant: grantTtlSeconds,
      slides: true,
    };
  }
  if (isThirdPartyOAuthClient(clientId)) {
    const { refreshTokenTtlSeconds, grantTtlSeconds, grantCeilingSeconds } =
      OAUTH_CONFIG.thirdParty;
    return {
      refreshToken: refreshTokenTtlSeconds,
      grant: grantTtlSeconds,
      grantCeiling: grantCeilingSeconds,
      slides: true,
    };
  }
  return {
    refreshToken: OAUTH_CONFIG.ttl.defaultRefreshTokenSeconds,
    grant: OAUTH_CONFIG.ttl.defaultGrantSeconds,
    slides: false,
  };
}

/**
 * Refresh-token and grant lifetimes in seconds, selected by client.
 *
 * `grant` takes the grant's original issue time when it has one: a third-party
 * grant re-saved on refresh (ADR 019 D5) never extends past one year after the
 * authorization, so its term shrinks to what is left of that year. A grant
 * being created has no issue time yet and gets the full term.
 */
export function oauthLifetimes(): {
  refreshToken: (clientId: unknown) => number;
  grant: (clientId: unknown, issuedAt?: number, now?: number) => number;
  slides: (clientId: unknown) => boolean;
} {
  return {
    refreshToken: (clientId) => lifetimeProfile(clientId).refreshToken,
    grant: (clientId, issuedAt, now = Math.floor(Date.now() / 1000)) => {
      const { grant, grantCeiling } = lifetimeProfile(clientId);
      return grantCeiling === undefined || issuedAt === undefined
        ? grant
        : Math.min(grant, issuedAt + grantCeiling - now);
    },
    slides: (clientId) => lifetimeProfile(clientId).slides,
  };
}

/**
 * Whether a refresh exchange should mint a replacement refresh token.
 *
 * Public clients (no client authentication — the native app, and the DCR and
 * CIMD hosts that register as public) always rotate: the MCP spec requires it,
 * and oidc-provider's default stops rotating once a chain is a year old (ADR
 * 019 D5). The spec's one exception, a sender-constrained token, cannot arise
 * while DPoP is off (`setOidcRoutes`); the check stays in case it returns.
 * Only confidential clients fall back to the provider's age and percentage
 * rules.
 */
export function shouldRotateRefreshToken(
  client: { clientId?: string; clientAuthMethod?: string },
  refreshToken: {
    totalLifetime(): number;
    isSenderConstrained(): boolean;
    ttlPercentagePassed(): number;
  },
): boolean {
  // Ahead of the public-client rule below: should sender-constraining (DPoP,
  // off in `setOidcRoutes`) ever return, a bound phone token must still
  // rotate, because rotation is what keeps the native app's idle window sliding.
  if (isMobileOAuthClient(client.clientId)) return true;
  if (
    client.clientAuthMethod === "none" &&
    !refreshToken.isSenderConstrained()
  ) {
    return true;
  }
  if (
    refreshToken.totalLifetime() >=
    OAUTH_CONFIG.refreshRotation.defaultLifetimeCutoffSeconds
  ) {
    return false;
  }
  return (
    refreshToken.ttlPercentagePassed() >=
    OAUTH_CONFIG.refreshRotation.defaultPercentagePassed
  );
}

type StaticClient = NonNullable<
  NonNullable<ConstructorParameters<typeof Provider>[1]>["clients"]
>[number];

/**
 * Materialize the provider's static clients from the catalog.
 *
 * The confidential Discourse client is omitted when its deployment secret is
 * absent. Its plugin always authenticates at the token endpoint, so registering
 * it with an empty secret would be both unusable and rejected by oidc-provider.
 */
export function buildStaticOAuthClients(input: {
  apiScopes: readonly string[];
  discourseClientSecret: string;
}): StaticClient[] {
  const mobile = OAUTH_CONFIG.clients.mobile;
  const discourse = OAUTH_CONFIG.clients.discourse;
  const clients: StaticClient[] = [
    {
      client_id: mobile.clientId,
      client_name: mobile.clientName,
      application_type: mobile.applicationType,
      redirect_uris: [...mobile.redirectUris],
      grant_types: [...mobile.grantTypes],
      response_types: [...mobile.responseTypes],
      token_endpoint_auth_method: mobile.tokenEndpointAuthMethod,
      scope: [...mobile.scopePrefix, ...input.apiScopes].join(" "),
    },
    ...OAUTH_CONFIG.agentClients.map(
      (agent): StaticClient => ({
        client_id: agent.clientId,
        client_name: agent.clientName,
        application_type: "native",
        redirect_uris: [...agent.redirectUris],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    ),
  ];

  if (!input.discourseClientSecret) return clients;
  clients.push({
    client_id: discourse.clientId,
    client_secret: input.discourseClientSecret,
    application_type: discourse.applicationType,
    redirect_uris: [...discourse.redirectUris],
    grant_types: [...discourse.grantTypes],
    response_types: [...discourse.responseTypes],
    token_endpoint_auth_method: discourse.tokenEndpointAuthMethod,
  });
  return clients;
}

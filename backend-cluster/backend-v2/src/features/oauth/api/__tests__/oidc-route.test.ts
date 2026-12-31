import * as http from "node:http";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as vm from "node:vm";
import * as zlib from "node:zlib";
import type { AddressInfo } from "node:net";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import type { AppConfig } from "@/config/config";
import { SignJWT, decodeJwt, exportJWK, generateKeyPair } from "jose";
import { getJwks } from "@/config/jwks";
import { resolveOidcIdentity } from "@/features/oauth/utils/oidc-verify";
import {
  configureLedgerPinResolver,
  resolveIdentity,
  type Identity,
} from "@/server/api/identity";
import { assertLedgerAccess } from "@/features/ledger/utils/ledger-access-check";
import { AccountService } from "@/features/auth/service/account-service";
import {
  CLI_SESSION_TTL_MINS,
  JwtPostgresModel,
} from "@/features/auth/data/jwt-model";
import { gqlOpId, requireScopeClass } from "@/server/api/op-class";
import {
  DISCOURSE_CLIENT_ID,
  DISCOURSE_REDIRECT_URI,
  MOBILE_CLIENT_ID,
  MOBILE_REDIRECT_URIS,
  OAUTH_CONFIG,
  buildStaticOAuthClients,
  oauthLifetimes,
  shouldRotateRefreshToken,
} from "../../utils/oauth-config";
import {
  CIMD_DRAFT,
  CLIENT_FETCH_BODY_LIMITS,
  MAX_LOGGED_REFUSED_DOCUMENTS,
  oauthWellKnownPath,
  selectOAuthResource,
  setOidcRoutes,
} from "../oidc-route";
import { MemoryAdapter } from "../../data/memory-adapter";
import { logger } from "@/shared/logger";
import { AUTHORIZATION_ACTIONS } from "@/server/api/authorization";
import { OPENCLAW_CLIENT_METADATA } from "../../utils/openclaw-client-metadata";
import { ledgerIdOf } from "../../utils/ledger-pin-claims";

/** A PDP under which every holder can still read their pinned ledger. */
const EVERY_HOLDER_READS = {
  authorize: async () => ({ allowed: true }),
} as unknown as Parameters<typeof configureLedgerPinResolver>[1];

// Mock logger to avoid winston-loki dependency issues (same pattern as
// git-proxy-handler.test.ts).
jest.mock("@/shared/logger", () => {
  const child = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
  return { logger: { child: () => child, warn: jest.fn() } };
});

// Isolate this from real ledger-access logic — this suite tests OIDC routing/claims,
// not ledger permission checks (covered elsewhere). Any ledgerId succeeds.
jest.mock("@/features/ledger/utils/ledger-access-check", () => ({
  assertLedgerAccess: jest.fn().mockResolvedValue({
    permission: "admin",
    ledgerOwnerId: "user_test123",
    ledgerRepoId: 1,
  }),
}));

// oidc-provider refuses to fetch from special-use addresses (private,
// loopback, link-local, cloud metadata) through an agent of the same class as
// Node's default fetch dispatcher, which Node keeps on the real global object.
// Jest's sandbox global does not carry it, so the provider would fail to build
// that guard, only warn, and fetch unguarded as production never does. Give
// the sandbox the real global's dispatcher before the provider first fetches.
void fetch; // Node creates that dispatcher when fetch is first touched.
const realGlobal = vm.runInThisContext("globalThis") as Record<symbol, unknown>;
for (const version of [1, 2]) {
  const key = Symbol.for(`undici.globalDispatcher.${version}`);
  if (realGlobal[key] !== undefined) {
    Object.defineProperty(globalThis, key, { value: realGlobal[key] });
  }
}

const DAY_SECONDS = 24 * 60 * 60;
const DISCOURSE_CLIENT_SECRET = "test-client-secret-value";
// The URIs these hosts register in one DCR request (ADR 019 host table).
const VSCODE_REDIRECTS = [
  "https://insiders.vscode.dev/redirect",
  "https://vscode.dev/redirect",
  "http://127.0.0.1/",
  "http://127.0.0.1:33418/",
];
const CURSOR_REDIRECTS = [
  "http://localhost:8787/callback",
  "cursor://anysphere.cursor-mcp/oauth/callback",
  "https://www.cursor.com/agents/mcp/oauth/callback",
];
const TEST_TOKEN = "test-bearer-token";
// A token-shaped credential: scoped, ledger-pinned, and NOT capability-exempt —
// the shape an API key or a third-party OAuth grant resolves to. It authenticates
// as the same user as TEST_TOKEN, which is the whole point: consent has to turn
// on *how* the caller proved themselves, not on who they are.
const TEST_SCOPED_TOKEN = "test-scoped-api-key";
const TEST_USER = {
  id: "user_test123",
  email: "ada@example.com",
  firstName: "Ada",
  lastName: "Lovelace",
  ledger_username: "ada",
  avatarUrl: "https://example.com/avatar.png",
  isBlocked: false,
};

// The session row TEST_TOKEN names; consent saves a grant only while it stands.
const TEST_SESSION_ID = "jwt_test";
// A session a password reset or logout has ended since the request resolved it.
const ENDED_TOKEN = "ended-session-token";
const ENDED_SESSION_ID = "jwt_ended";
/** A database whose transactions run on itself, for models that ignore it. */
const inlineTransactions = {
  transaction: async (run: (tx: unknown) => unknown) => run(inlineTransactions),
} as never;

const OTHER_TOKEN = "other-bearer-token";
const OTHER_USER = { ...TEST_USER, id: "user_other456", ledger_username: "bo" };
// The same user signed in with `bea`: a session that lives a month, not a year.
const CLI_TOKEN = "cli-bearer-token";
const CLI_SESSION_ID = "jwt_cli";

const YEAR_MINS = 525600;
/** Tells a CLI sign-in from a browser one, as production does. */
const sessionModel = (expMins = YEAR_MINS) =>
  new JwtPostgresModel({ secret: "test-jwt-secret", expMins });
const SESSIONS = sessionModel();
/**
 * The claims a session minted now resolves with, on a deployment whose
 * sessions last `expMins`: a CLI sign-in lives a month at most.
 */
const sessionClaims = (cli: boolean, expMins = YEAR_MINS) => {
  const issuedAt = Math.floor(Date.now() / 1000);
  const mins = cli ? Math.min(CLI_SESSION_TTL_MINS, expMins) : expMins;
  return { issuedAt, expiresAt: issuedAt + mins * 60, cli };
};

describe("OAuth well-known URL derivation", () => {
  it("preserves issuer and resource path prefixes", () => {
    expect(
      oauthWellKnownPath(
        "oauth-authorization-server",
        "https://books.example.test/beancount",
      ),
    ).toBe("/.well-known/oauth-authorization-server/beancount");
    expect(
      oauthWellKnownPath(
        "oauth-protected-resource",
        "https://books.example.test/beancount/v1",
      ),
    ).toBe("/.well-known/oauth-protected-resource/beancount/v1");
  });
});

describe("OAuth resource selection", () => {
  it("selects the configured audience from a multi-resource grant", () => {
    expect(
      selectOAuthResource("https://books.example.test/api-gateway/mcp", [
        "https://books.example.test/v1",
        "https://books.example.test/api-gateway/mcp",
      ]),
    ).toBe("https://books.example.test/api-gateway/mcp");
  });

  it("leaves an identity-only client without a resource", () => {
    expect(selectOAuthResource(undefined)).toBe("");
  });

  it("rejects a grant that lacks the client's configured audience", () => {
    expect(() =>
      selectOAuthResource("https://books.example.test/api-gateway/mcp", [
        "https://books.example.test/v1",
      ]),
    ).toThrow("invalid_target");
  });
});

describe("OAuth static clients", () => {
  // Dynamic clients default to native (ADR 019 D3), so each static client
  // states its type rather than inheriting the default.
  it("states each static client's application_type", () => {
    const clients = buildStaticOAuthClients({
      apiScopes: ["ledger.read"],
      discourseClientSecret: "secret",
    });
    const byId = Object.fromEntries(clients.map((c) => [c.client_id, c]));
    expect(
      byId[OAUTH_CONFIG.clients.discourse.clientId]?.application_type,
    ).toBe("web");
    expect(byId[OAUTH_CONFIG.clients.mobile.clientId]?.application_type).toBe(
      "native",
    );
  });
});

describe("OAuth CIMD draft", () => {
  // oidc-provider ships CIMD as experimental. When an upgrade moves the draft,
  // the provider refuses to start; this names what to re-review (ADR 019 D6)
  // instead of failing every OAuth test at construction.
  it("acknowledges the CIMD draft the installed oidc-provider implements", () => {
    const features = fs.readFileSync(
      require.resolve("oidc-provider/lib/helpers/features.js"),
      "utf8",
    );
    const installed = features.match(
      /clientIdMetadataDocument:\s*\{[^}]*version:\s*'([^']+)'/,
    )?.[1];
    expect(installed).toBe(CIMD_DRAFT);
  });
});

describe("OAuth token lifetimes", () => {
  const lifetimes = oauthLifetimes();

  it("gives the native app a year-long idle window and third-party hosts 45 days", () => {
    expect(lifetimes.refreshToken(MOBILE_CLIENT_ID)).toBe(365 * DAY_SECONDS);
    expect(lifetimes.refreshToken("some-mcp-client")).toBe(45 * DAY_SECONDS);
    expect(
      lifetimes.refreshToken(
        "https://claude.ai/oauth/claude-code-client-metadata",
      ),
    ).toBe(45 * DAY_SECONDS);
  });

  it("keeps every grant alive longer than the refresh token it backs", () => {
    // `validateGrant` runs before the refresh token is consumed, so a grant
    // that expires first fails the refresh with invalid_grant even while the
    // token itself is still valid. The grant must never be the binding cap.
    for (const clientId of [MOBILE_CLIENT_ID, "some-mcp-client"]) {
      expect(lifetimes.grant(clientId)).toBeGreaterThan(
        lifetimes.refreshToken(clientId),
      );
    }
    expect(lifetimes.grant("some-mcp-client")).toBe(46 * DAY_SECONDS);
  });

  it("leaves the identity client on the provider defaults", () => {
    expect(lifetimes.refreshToken(DISCOURSE_CLIENT_ID)).toBe(
      OAUTH_CONFIG.ttl.defaultRefreshTokenSeconds,
    );
    expect(lifetimes.grant(DISCOURSE_CLIENT_ID)).toBe(
      OAUTH_CONFIG.ttl.defaultGrantSeconds,
    );
  });

  it("slides the native app's and third-party hosts' grants, never the identity client's", () => {
    expect(lifetimes.slides(MOBILE_CLIENT_ID)).toBe(true);
    expect(lifetimes.slides("some-mcp-client")).toBe(true);
    expect(
      lifetimes.slides("https://claude.ai/oauth/mcp-oauth-client-metadata"),
    ).toBe(true);
    expect(lifetimes.slides(DISCOURSE_CLIENT_ID)).toBe(false);
    expect(lifetimes.slides(undefined)).toBe(false);
  });

  it("caps a re-saved third-party grant at one year after authorization", () => {
    const now = 1_000 * DAY_SECONDS;
    const ceiling = OAUTH_CONFIG.thirdParty.grantCeilingSeconds;
    // Fresh grant (no issue time yet): the full term.
    expect(lifetimes.grant("some-mcp-client", undefined, now)).toBe(
      46 * DAY_SECONDS,
    );
    // Early in the year: still the full term.
    expect(
      lifetimes.grant("some-mcp-client", now - 30 * DAY_SECONDS, now),
    ).toBe(46 * DAY_SECONDS);
    // Ten days from the ceiling: only what is left.
    expect(
      lifetimes.grant("some-mcp-client", now - ceiling + 10 * DAY_SECONDS, now),
    ).toBe(10 * DAY_SECONDS);
    // Past it: nothing left to extend.
    expect(
      lifetimes.grant("some-mcp-client", now - ceiling - 1, now),
    ).toBeLessThanOrEqual(0);
    // The native app has no ceiling.
    expect(lifetimes.grant(MOBILE_CLIENT_ID, now - 2 * ceiling, now)).toBe(
      OAUTH_CONFIG.clients.mobile.grantTtlSeconds,
    );
  });

  it("uses the values declared by the centralized client catalog", () => {
    expect(lifetimes.refreshToken(MOBILE_CLIENT_ID)).toBe(
      OAUTH_CONFIG.clients.mobile.refreshTokenTtlSeconds,
    );
    expect(lifetimes.grant(MOBILE_CLIENT_ID)).toBe(
      OAUTH_CONFIG.clients.mobile.grantTtlSeconds,
    );
    expect(lifetimes.refreshToken("some-mcp-client")).toBe(
      OAUTH_CONFIG.thirdParty.refreshTokenTtlSeconds,
    );
    expect(lifetimes.grant("some-mcp-client")).toBe(
      OAUTH_CONFIG.thirdParty.grantTtlSeconds,
    );
  });
});

describe("OAuth refresh-token rotation", () => {
  const fresh = {
    totalLifetime: () => 0,
    isSenderConstrained: () => false,
    ttlPercentagePassed: () => 0,
  };
  const ancient = { ...fresh, totalLifetime: () => 400 * DAY_SECONDS };

  it("rotates the native credential however old the chain is", () => {
    // Rotation is the only thing that slides the idle window forward — stop
    // rotating and a phone in daily use still dies at a fixed age.
    expect(
      shouldRotateRefreshToken(
        { clientId: MOBILE_CLIENT_ID, clientAuthMethod: "none" },
        ancient,
      ),
    ).toBe(true);
  });

  it("rotates the native credential even when it is sender-constrained", () => {
    // DPoP is off today; should binding return, a bound phone token must
    // not stop rotating the way a bound third-party token does.
    expect(
      shouldRotateRefreshToken(
        { clientId: MOBILE_CLIENT_ID, clientAuthMethod: "none" },
        { ...ancient, isSenderConstrained: () => true },
      ),
    ).toBe(true);
  });

  it("rotates a public client's token at any chain age (ADR 019 D5)", () => {
    // The MCP spec requires rotation for public clients; oidc-provider's
    // default stops once a chain is a year old.
    const publicClient = { clientId: "mcp-public", clientAuthMethod: "none" };
    expect(shouldRotateRefreshToken(publicClient, fresh)).toBe(true);
    expect(shouldRotateRefreshToken(publicClient, ancient)).toBe(true);
  });

  it("does not rotate a sender-constrained public token", () => {
    // Binding the token to a key is the accepted alternative to rotation.
    const publicClient = { clientId: "mcp-public", clientAuthMethod: "none" };
    expect(
      shouldRotateRefreshToken(publicClient, {
        ...fresh,
        isSenderConstrained: () => true,
      }),
    ).toBe(false);
  });

  it("leaves confidential clients on oidc-provider's default policy", () => {
    const confidential = {
      clientId: "mcp-confidential",
      clientAuthMethod: "client_secret_basic",
    };
    expect(shouldRotateRefreshToken(confidential, fresh)).toBe(false);
    expect(
      shouldRotateRefreshToken(confidential, {
        ...fresh,
        ttlPercentagePassed: () => 70,
      }),
    ).toBe(true);
    expect(
      shouldRotateRefreshToken(confidential, {
        ...ancient,
        ttlPercentagePassed: () => 70,
      }),
    ).toBe(false);
  });
});

// ── Minimal cookie jar — carries Set-Cookie values across the manual
// authorize → interaction-login → resume → token redirect chain, since
// fetch() does not manage cookies across requests the way a browser does.
class CookieJar {
  private jar = new Map<string, string>();

  absorb(res: Response): void {
    const setCookies =
      "getSetCookie" in res.headers
        ? (
            res.headers as unknown as { getSetCookie: () => string[] }
          ).getSetCookie()
        : [];
    for (const raw of setCookies) {
      const [pair] = raw.split(";");
      const idx = pair.indexOf("=");
      if (idx === -1) continue;
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      // An emptied cookie is one being cleared.
      if (value) this.jar.set(name, value);
      else this.jar.delete(name);
    }
  }

  header(): string {
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

function pkce() {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  return { codeVerifier, codeChallenge };
}

type BodyEncoding = "plain" | "gzip";

/** How much of a served body its reader took, and whether it cancelled the rest. */
interface BodyMeter {
  delivered: number;
  cancelled: boolean;
}

/** `document` as JSON, with whitespace before its closing bracket up to `size` bytes. */
function padded(document: unknown, size: number): Buffer {
  const json = JSON.stringify(document);
  return Buffer.from(
    json.slice(0, -1) + " ".repeat(size - json.length) + json.slice(-1),
  );
}

/**
 * A 200 response with `body`, read the way fetch hands a network body over:
 * plain in 16 KiB chunks with no declared length, or gzip-compressed and
 * decoded as it is read, its `content-length` the compressed size. Only what
 * the reader pulls is handed over, and `meter` counts it.
 */
function meteredResponse(
  body: Buffer,
  encoding: BodyEncoding,
  meter: BodyMeter,
): Response {
  const compressed = encoding === "gzip" ? zlib.gzipSync(body) : undefined;
  let offset = 0;
  const source = compressed
    ? new Blob([compressed])
        .stream()
        .pipeThrough(new DecompressionStream("gzip"))
        .getReader()
    : new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= body.length) return controller.close();
          controller.enqueue(body.subarray(offset, (offset += 16 * 1024)));
        },
      }).getReader();
  const stream = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = await source.read();
        if (done) return controller.close();
        meter.delivered += value.byteLength;
        controller.enqueue(value);
      },
      cancel(reason) {
        meter.cancelled = true;
        return source.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(stream, {
    headers: {
      "content-type": "application/json",
      ...(compressed
        ? {
            "content-encoding": "gzip",
            "content-length": String(compressed.length),
          }
        : {}),
    },
  });
}

// The issuer must be known before setOidcRoutes constructs the Provider, so
// each suite binds its server first and builds the app for the origin it got.
// A fixed port is not safe: the ones this file used (47592-47594) sit inside
// Linux's ephemeral range (32768-60999), so a socket another Jest worker opens
// can be handed the port first and the listen fails with EADDRINUSE. Port 0
// lets the OS pick a free one, and a failed listen rejects instead of leaving
// the hook to time out.
async function listenOnFreePort(server: http.Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

describe("oidc-route: unified MCP + identity provider", () => {
  let server: http.Server;
  let ISSUER: string;

  beforeAll(async () => {
    server = http.createServer();
    ISSUER = await listenOnFreePort(server);
    startProvider();
  });

  /**
   * Serves from a new provider instance, as a deploy does: the stored clients,
   * grants and tokens carry over, and nothing is cached in memory. `sessionMins`
   * is the deployment's `AUTH_JWT_EXP_MINUTES`.
   */
  function startProvider(sessionMins = YEAR_MINS) {
    server.removeAllListeners("request");
    const app = new Koa();
    // Mirrors server/start-server.ts's guard: oidc-provider's core routes parse
    // their own body from the raw stream; only /interaction/* needs koa-bodyparser
    // (our own handlers read ctx.request.body there). Skipping this would let
    // bodyParser consume the /token endpoint's request stream before oidc-provider
    // gets to read it.
    const koaBodyParser = bodyParser();
    app.use(async (ctx, next) => {
      const isOidcCore =
        ctx.path.startsWith("/api-gateway/oauth/") &&
        !ctx.path.startsWith("/api-gateway/oauth/interaction/");
      if (isOidcCore) return next();
      return koaBodyParser(
        ctx as unknown as Parameters<typeof koaBodyParser>[0],
        next,
      );
    });
    app.use(async (ctx, next) => {
      if (ctx.headers.authorization === `Bearer ${TEST_TOKEN}`) {
        ctx.state.identity = {
          userId: TEST_USER.id,
          method: "session",
          scopes: new Set(),
          tokenId: TEST_SESSION_ID,
          ...sessionClaims(false, sessionMins),
        };
      } else if (ctx.headers.authorization === `Bearer ${CLI_TOKEN}`) {
        ctx.state.identity = {
          userId: TEST_USER.id,
          method: "session",
          scopes: new Set(),
          tokenId: CLI_SESSION_ID,
          ...sessionClaims(true, sessionMins),
        };
      } else if (ctx.headers.authorization === `Bearer ${OTHER_TOKEN}`) {
        ctx.state.identity = {
          userId: OTHER_USER.id,
          method: "session",
          scopes: new Set(),
          tokenId: "jwt_other",
        };
      } else if (ctx.headers.authorization === `Bearer ${ENDED_TOKEN}`) {
        ctx.state.identity = {
          userId: TEST_USER.id,
          method: "session",
          scopes: new Set(),
          tokenId: ENDED_SESSION_ID,
        };
      } else if (ctx.headers.authorization === `Bearer ${TEST_SCOPED_TOKEN}`) {
        ctx.state.identity = {
          userId: TEST_USER.id,
          method: "apikey",
          scopes: new Set(["ledger.read"]),
          ledgerScope: "ada/personal",
          tokenId: "akey_test",
        };
      }
      await next();
    });
    const router = new Router();

    const findUser = async (_db: unknown, id: string) =>
      [TEST_USER, OTHER_USER].find((user) => user.id === id) ?? null;
    const models = {
      user: {
        getById: jest.fn(findUser),
        getByIdForUpdate: jest.fn(findUser),
      },
      jwt: {
        verify: jest.fn(async (_db: unknown, token: string) =>
          token === TEST_TOKEN ? TEST_USER.id : null,
        ),
        exists: jest.fn(
          async (_db: unknown, tokenId: string) => tokenId !== ENDED_SESSION_ID,
        ),
        isCliSession: jest.fn((session: Identity) =>
          sessionModel(sessionMins).isCliSession(session),
        ),
      },
    };

    const config = {
      env: "test",
      jwt: { secret: "test-jwt-secret", expMins: sessionMins },
      oauth: {
        issuer: ISSUER,
        interactionUrl: ISSUER,
        jwks: getJwks("test" as AppConfig["env"]),
        discourseClientSecret: DISCOURSE_CLIENT_SECRET,
      },
    } as unknown as AppConfig;

    setOidcRoutes(
      router,
      {
        database: { db: inlineTransactions, models: models as never },
        clients: {} as never,
      },
      config,
    );
    // A stand-in for the GraphQL gateway that keeps the one thing production
    // enforces on this call: the op-class gate. The native app resolves who
    // signed in with `Query.userProfile` right after the exchange, and a table
    // that files that query as session-only breaks every native sign-in while
    // a hand-rolled scope check here would still pass.
    router.post("/api-gateway/", async (ctx) => {
      const authorization = ctx.headers.authorization ?? "";
      const oidc = await resolveOidcIdentity(
        authorization.replace(/^Bearer\s+/i, ""),
        config,
      );
      if (!oidc) {
        ctx.status = 401;
        ctx.body = { errors: [{ message: "unauthenticated" }] };
        return;
      }
      const identity: Identity = {
        userId: oidc.userId,
        method: "oauth",
        scopes: new Set(oidc.scopes),
        ledgerScope: oidc.ledgerId,
        tokenId: oidc.tokenId,
      };
      try {
        requireScopeClass(identity, gqlOpId("Query.userProfile"), "enforce");
      } catch (error: unknown) {
        ctx.status = 200;
        ctx.body = {
          errors: [{ message: (error as Error).message }],
          data: { userProfile: null },
        };
        return;
      }
      ctx.body = {
        data: { userProfile: { id: identity.userId } },
      };
    });
    app.use(router.routes());
    app.use(router.allowedMethods());

    server.on("request", app.callback());
  }

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function driveAuthorizationCode(opts: {
    clientId: string;
    clientAuth: string; // "Basic ..." header value, or "" for none required
    scope: string;
    redirectUri: string;
    /** Overrides the posted form; an `undefined` field is left out. */
    loginBody?: Record<string, string | undefined>;
    prompt?: string;
    resource?: string;
    /** Reuse the browser's SSO cookies across authorizations for one client. */
    cookieJar?: CookieJar;
    /** What the consent page is told to show, when it differs from `scope`. */
    displayedScope?: string;
  }): Promise<{ code: string; verifier: string }> {
    const jar = opts.cookieJar ?? new CookieJar();
    const { codeVerifier, codeChallenge } = pkce();
    const state = crypto.randomBytes(8).toString("hex");

    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", opts.clientId);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", opts.scope);
    authUrl.searchParams.set("redirect_uri", opts.redirectUri);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", state);
    // Per OIDC, offline_access is dropped unless prompt=consent is present; a
    // third-party host gets that prompt added for it (ADR 019 D5).
    if (opts.prompt) authUrl.searchParams.set("prompt", opts.prompt);
    if (opts.resource) authUrl.searchParams.set("resource", opts.resource);

    // A reused browser is still signed in to the product (the bearer stands in
    // for its session cookie), so its SSO session applies.
    const authRes = await fetch(authUrl, {
      ...(opts.cookieJar
        ? {
            headers: {
              cookie: jar.header(),
              authorization: `Bearer ${TEST_TOKEN}`,
            },
          }
        : {}),
      redirect: "manual",
    });
    expect(authRes.status).toBe(303);
    jar.absorb(authRes);
    const consentUrl = new URL(authRes.headers.get("location")!);
    const uid = consentUrl.searchParams.get("uid")!;
    expect(uid).toBeTruthy();
    if (opts.clientId !== DISCOURSE_CLIENT_ID) {
      expect(consentUrl.searchParams.get("scope")).toBe(
        opts.displayedScope !== undefined
          ? opts.displayedScope
          : opts.prompt === "consent" || opts.clientId !== MOBILE_CLIENT_ID
            ? opts.scope
            : opts.scope
                .split(" ")
                .filter((scope) => scope !== "offline_access")
                .join(" "),
      );
    }

    const loginRes = await fetch(
      `${ISSUER}/api-gateway/oauth/interaction/${uid}/login`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${TEST_TOKEN}`,
          cookie: jar.header(),
          "content-type": "application/x-www-form-urlencoded",
        },
        // What the consent page posts: the scope it was told to show.
        body: new URLSearchParams(
          Object.entries({
            scope: consentUrl.searchParams.get("scope") ?? undefined,
            ...opts.loginBody,
          }).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
          ),
        ),
        redirect: "manual",
      },
    );
    if (loginRes.status >= 400) {
      const body = (await loginRes.json().catch(() => ({}))) as {
        error?: string;
      };
      throw Object.assign(
        new Error(`login failed: ${body.error ?? "unknown"}`),
        {
          status: loginRes.status,
          body,
        },
      );
    }
    jar.absorb(loginRes);
    const resumeLocation = loginRes.headers.get("location")!;

    const resumeRes = await fetch(new URL(resumeLocation, ISSUER), {
      headers: { cookie: jar.header() },
      redirect: "manual",
    });
    jar.absorb(resumeRes);
    expect(resumeRes.status).toBe(303);
    const finalLocation = new URL(resumeRes.headers.get("location")!);
    const callback =
      finalLocation.origin === "null"
        ? `${finalLocation.protocol}${finalLocation.pathname}`
        : finalLocation.origin + finalLocation.pathname;
    expect(callback).toBe(opts.redirectUri);
    const code = finalLocation.searchParams.get("code");
    expect(code).toBeTruthy();
    expect(finalLocation.searchParams.get("state")).toBe(state);
    expect(finalLocation.searchParams.get("iss")).toBe(ISSUER);

    return { code: code!, verifier: codeVerifier };
  }

  async function exchangeToken(opts: {
    code: string;
    verifier: string;
    clientId: string;
    clientSecret?: string;
    redirectUri: string;
    resource?: string;
    /** A `DPoP` proof header, as a client asking for a bound token sends. */
    dpop?: string;
  }): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = {
      "content-type": "application/x-www-form-urlencoded",
      ...(opts.dpop ? { dpop: opts.dpop } : {}),
    };
    if (opts.clientSecret) {
      headers.authorization = `Basic ${Buffer.from(
        `${opts.clientId}:${opts.clientSecret}`,
      ).toString("base64")}`;
    }
    const tokenRes = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
      method: "POST",
      headers,
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: opts.code,
        code_verifier: opts.verifier,
        redirect_uri: opts.redirectUri,
        ...(opts.resource ? { resource: opts.resource } : {}),
        ...(opts.clientSecret ? {} : { client_id: opts.clientId }),
      }),
    });
    return tokenRes.json() as Promise<Record<string, unknown>>;
  }

  // ── Identity flow (Discourse) ─────────────────────────────────────────────

  it("identity flow: full PKCE exchange returns real profile+email claims", async () => {
    const { code, verifier } = await driveAuthorizationCode({
      clientId: DISCOURSE_CLIENT_ID,
      clientAuth: "",
      scope: "openid email profile",
      redirectUri: DISCOURSE_REDIRECT_URI,
    });

    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId: DISCOURSE_CLIENT_ID,
      clientSecret: DISCOURSE_CLIENT_SECRET,
      redirectUri: DISCOURSE_REDIRECT_URI,
    });
    expect(tokenBody.access_token).toBeTruthy();
    expect(tokenBody.id_token).toBeTruthy();

    const userinfoRes = await fetch(`${ISSUER}/api-gateway/oauth/me`, {
      headers: { authorization: `Bearer ${tokenBody.access_token}` },
    });
    const claims = (await userinfoRes.json()) as Record<string, unknown>;
    expect(claims.sub).toBe(TEST_USER.id);
    expect(claims.email).toBe(TEST_USER.email);
    expect(claims.email_verified).toBe(true);
    expect(claims.preferred_username).toBe(TEST_USER.ledger_username);
    expect(claims.name).toBe("Ada Lovelace");
    expect(claims.picture).toBe(TEST_USER.avatarUrl);
    // No ledger — identity grants never carry a ledger_id.
    expect(claims.ledger_id).toBeUndefined();
  });

  it("identity flow: scope-gated claims (openid only → no email/profile)", async () => {
    const { code, verifier } = await driveAuthorizationCode({
      clientId: DISCOURSE_CLIENT_ID,
      clientAuth: "",
      scope: "openid",
      redirectUri: DISCOURSE_REDIRECT_URI,
    });
    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId: DISCOURSE_CLIENT_ID,
      clientSecret: DISCOURSE_CLIENT_SECRET,
      redirectUri: DISCOURSE_REDIRECT_URI,
    });
    const userinfoRes = await fetch(`${ISSUER}/api-gateway/oauth/me`, {
      headers: { authorization: `Bearer ${tokenBody.access_token}` },
    });
    const claims = (await userinfoRes.json()) as Record<string, unknown>;
    expect(claims.sub).toBe(TEST_USER.id);
    expect(claims.email).toBeUndefined();
    expect(claims.preferred_username).toBeUndefined();
  });

  it("identity flow: never issues a refresh token, even asking for offline_access", async () => {
    const { code, verifier } = await driveAuthorizationCode({
      clientId: DISCOURSE_CLIENT_ID,
      clientAuth: "",
      scope: "openid offline_access",
      redirectUri: DISCOURSE_REDIRECT_URI,
    });
    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId: DISCOURSE_CLIENT_ID,
      clientSecret: DISCOURSE_CLIENT_SECRET,
      redirectUri: DISCOURSE_REDIRECT_URI,
    });
    expect(tokenBody.access_token).toBeTruthy();
    expect(tokenBody.refresh_token).toBeUndefined();
  });

  it("identity flow: rejects an authorization request without PKCE code_challenge", async () => {
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", DISCOURSE_CLIENT_ID);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid");
    authUrl.searchParams.set("redirect_uri", DISCOURSE_REDIRECT_URI);
    authUrl.searchParams.set("state", "abc");

    const res = await fetch(authUrl, { redirect: "manual" });
    expect(res.status).toBe(303);
    const location = new URL(res.headers.get("location")!);
    expect(location.searchParams.get("error")).toBe("invalid_request");
  });

  it("identity flow: rejects a token exchange with the wrong code_verifier", async () => {
    const { code } = await driveAuthorizationCode({
      clientId: DISCOURSE_CLIENT_ID,
      clientAuth: "",
      scope: "openid",
      redirectUri: DISCOURSE_REDIRECT_URI,
    });
    const body = await exchangeToken({
      code,
      verifier: "wrong-verifier-that-does-not-match-the-challenge",
      clientId: DISCOURSE_CLIENT_ID,
      clientSecret: DISCOURSE_CLIENT_SECRET,
      redirectUri: DISCOURSE_REDIRECT_URI,
    });
    expect(body.error).toBe("invalid_grant");
  });

  it("identity flow: rejects an unknown client_id", async () => {
    const { codeChallenge } = pkce();
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", "some-other-unregistered-client");
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid");
    authUrl.searchParams.set("redirect_uri", DISCOURSE_REDIRECT_URI);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "abc");

    const res = await fetch(authUrl, { redirect: "manual" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("invalid_client");
  });

  it("identity flow: rejects a redirect_uri the discourse client didn't register", async () => {
    const { codeChallenge } = pkce();
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", DISCOURSE_CLIENT_ID);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid");
    authUrl.searchParams.set(
      "redirect_uri",
      "https://attacker.example.test/callback",
    );
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "abc");

    const res = await fetch(authUrl, { redirect: "manual" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("redirect_uri");
  });

  // w31-routine/669: the app hears nothing of these errors, so the page has to
  // say what to do next; oidc-provider's own page only named the error.
  describe("an authorization error the app cannot be told about", () => {
    const API_KEYS_LINK = 'href="ISSUER/settings/api-keys"';
    const LOOPBACK = "http://localhost:51999/callback";

    async function errorPage(url: URL, headers: Record<string, string> = {}) {
      const res = await fetch(url, { headers, redirect: "manual" });
      expect({
        status: res.status,
        type: res.headers.get("content-type"),
        cache: res.headers.get("cache-control"),
        location: res.headers.get("location"),
      }).toEqual({
        status: 400,
        type: "text/html; charset=utf-8",
        cache: "no-store",
        location: null,
      });
      return (await res.text()).replaceAll(ISSUER, "ISSUER");
    }

    /** The page contacts no one: its only address is the link it may offer. */
    function expectLoadsNothing(page: string) {
      expect(page).not.toMatch(/<(script|link|img|iframe|base)|@import|url\(/i);
      expect(page.match(/(href|src|action)="[^"]*"/g) ?? []).toEqual(
        page.includes(API_KEYS_LINK) ? [API_KEYS_LINK] : [],
      );
    }

    it.each([
      [
        "a metadata document that is not listed",
        "https://example.com/client.json",
        "client_id metadata document fetch not allowed",
        false,
      ],
      // The id may be a registration that expired, which adding again renews.
      ["an unknown client", "nope", "client is invalid", true],
    ])(
      "offers an API key to %s",
      async (_case, clientId, errorDescription, addAgain) => {
        const page = await errorPage(authUrlFor(clientId, LOOPBACK));
        expect(page).toContain("can't sign in to Beancount.io this way");
        expect(page.includes("add it again")).toBe(addAgain);
        expect(page).toContain(API_KEYS_LINK);
        expect(page).toContain("error: invalid_client");
        expect(page).toContain(`error_description: ${errorDescription}`);
        expect(page).toContain(`client_id: ${clientId}`);
        expectLoadsNothing(page);
      },
    );

    it("sends the person back to the app for a redirect it did not register", async () => {
      const page = await errorPage(
        authUrlFor("cursor", "https://attacker.example.test/callback"),
      );
      expect(page).toContain("Beancount.io");
      expect(page).toContain("Go back to the app");
      expect(page).toContain("error: invalid_redirect_uri");
      // Nothing on it leads to the address that was refused.
      expect(page).not.toContain("attacker.example.test");
      expect(page).not.toContain(API_KEYS_LINK);
      expectLoadsNothing(page);
    });

    it("says an authorization request has expired", async () => {
      const started = await fetch(authUrlFor("cursor", LOOPBACK), {
        redirect: "manual",
      });
      const consent = new URL(started.headers.get("location")!);
      const uid = consent.searchParams.get("uid")!;
      const jar = new CookieJar();
      jar.absorb(started);
      await new MemoryAdapter("Interaction").destroy(uid);

      const resume = `${ISSUER}/api-gateway/oauth/auth`;
      for (const [request, cookie, reason] of [
        ["no-such-request", "", "authorization request has expired"],
        [uid, jar.header(), "interaction session not found"],
      ]) {
        const page = await errorPage(new URL(`${resume}/${request}`), {
          cookie,
        });
        expect(page).toContain("Beancount.io");
        expect(page).toContain("This authorization request has expired");
        expect(page).toContain("connect again");
        expect(page).toContain(`error_description: ${reason}`);
        expect(page).toContain("error: invalid_request");
        expect(page).not.toContain(API_KEYS_LINK);
        expectLoadsNothing(page);
      }
    });

    it("does not tell a listed app whose document could not be read that it is refused", async () => {
      const realFetch = globalThis.fetch;
      const listed = `https://${OAUTH_CONFIG.clientMetadataDocuments.hosts[0]}/missing.json`;
      const fetchMock = jest
        .spyOn(globalThis, "fetch")
        .mockImplementation((input, init) =>
          (input instanceof Request ? input.url : String(input)) === listed
            ? Promise.resolve(new Response(null, { status: 404 }))
            : realFetch(input, init),
        );
      try {
        const page = await errorPage(authUrlFor(listed, LOOPBACK));
        expect(page).toContain("error: invalid_client");
        expect(page).toContain("start again");
        expect(page).not.toContain(API_KEYS_LINK);
      } finally {
        fetchMock.mockRestore();
      }
    });

    it("shows markup in the request as text", async () => {
      const url = authUrlFor(`"><script>alert('id')</script>`, LOOPBACK);
      url.searchParams.set("state", "</footer><script>alert(1)</script>");
      const page = await errorPage(url);
      expect(page).toContain(
        "client_id: &quot;&gt;&lt;script&gt;alert(&#039;id&#039;)&lt;/script&gt;",
      );
      expect(page).toContain(
        "state: &lt;/footer&gt;&lt;script&gt;alert(1)&lt;/script&gt;",
      );
      expectLoadsNothing(page);
    });
  });

  it("identity flow: rejects an interaction-login POST for an unknown uid", async () => {
    const res = await fetch(
      `${ISSUER}/api-gateway/oauth/interaction/does-not-exist/login`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${TEST_TOKEN}` },
      },
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBeTruthy();
  });

  it("identity flow: interactions.url routes to the identity consent page", async () => {
    const { codeChallenge } = pkce();
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", DISCOURSE_CLIENT_ID);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid");
    authUrl.searchParams.set("redirect_uri", DISCOURSE_REDIRECT_URI);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "abc");

    const res = await fetch(authUrl, { redirect: "manual" });
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/oauth/identity-consent");
  });

  describe("identity flow: a returning browser", () => {
    /** One browser: the provider's cookies, and who it is signed in as. */
    class Browser {
      private jar = new CookieJar();
      /** Stands in for the product's session cookie; undefined after logout. */
      session: string | undefined = TEST_TOKEN;

      private async request(url: URL, init: RequestInit = {}) {
        const res = await fetch(url, {
          ...init,
          redirect: "manual",
          headers: {
            cookie: this.jar.header(),
            ...(this.session && { authorization: `Bearer ${this.session}` }),
          },
        });
        this.jar.absorb(res);
        return res;
      }

      /**
       * Send the browser to the forum's sign-in and follow it back. `prompted`
       * says whether it stopped at the sign-in page, which approves as
       * whoever `signInAs` names.
       */
      async authorize(
        options: { prompt?: string; signInAs?: string } = {},
      ): Promise<{ prompted: boolean; callback?: URL; verifier: string }> {
        const { codeVerifier, codeChallenge } = pkce();
        let url = new URL(`${ISSUER}/api-gateway/oauth/auth`);
        url.search = new URLSearchParams({
          client_id: DISCOURSE_CLIENT_ID,
          response_type: "code",
          scope: "openid",
          redirect_uri: DISCOURSE_REDIRECT_URI,
          code_challenge: codeChallenge,
          code_challenge_method: "S256",
          state: "abc",
          ...(options.prompt && { prompt: options.prompt }),
        }).toString();
        let prompted = false;
        let res = await this.request(url);
        for (let hop = 0; hop < 10; hop += 1) {
          const location = res.headers.get("location");
          if (!location) {
            // Another account's provider session is ended by a form the page
            // submits on load.
            const page = await res.text();
            const action = /action="([^"]+)"/u.exec(page)?.[1];
            if (res.status !== 200 || !action) {
              throw new Error(`unexpected ${res.status} at ${url.pathname}`);
            }
            const fields = [
              ...page.matchAll(/name="([^"]+)" value="([^"]*)"/gu),
            ].map(([, name, value]): [string, string] => [name, value]);
            url = new URL(action, ISSUER);
            res = await this.request(url, {
              method: "POST",
              body: new URLSearchParams(fields),
            });
            continue;
          }
          url = new URL(location, ISSUER);
          if (url.href.startsWith(DISCOURSE_REDIRECT_URI)) {
            return { prompted, callback: url, verifier: codeVerifier };
          }
          if (url.pathname === "/oauth/identity-consent") {
            prompted = true;
            if (!options.signInAs) return { prompted, verifier: codeVerifier };
            this.session = options.signInAs;
            const uid = url.searchParams.get("uid")!;
            url = new URL(
              `${ISSUER}/api-gateway/oauth/interaction/${uid}/login`,
            );
            res = await this.request(url, { method: "POST" });
          } else {
            res = await this.request(url);
          }
        }
        throw new Error("the sign-in never finished");
      }

      /** The tokens behind a finished sign-in. */
      async tokens(signIn: { callback?: URL; verifier: string }) {
        return exchangeToken({
          code: signIn.callback?.searchParams.get("code") ?? "",
          verifier: signIn.verifier,
          clientId: DISCOURSE_CLIENT_ID,
          clientSecret: DISCOURSE_CLIENT_SECRET,
          redirectUri: DISCOURSE_REDIRECT_URI,
        });
      }
    }

    const subjectOf = (tokens: Record<string, unknown>) =>
      decodeJwt(tokens.id_token as string).sub;

    async function signedInBrowser(): Promise<Browser> {
      const browser = new Browser();
      const first = await browser.authorize({ signInAs: TEST_TOKEN });
      expect(first.prompted).toBe(true);
      expect(subjectOf(await browser.tokens(first))).toBe(TEST_USER.id);
      return browser;
    }

    afterEach(() => {
      TEST_USER.isBlocked = false;
    });

    it("signs on silently while the product session lasts", async () => {
      const browser = await signedInBrowser();

      const again = await browser.authorize();
      expect(again.prompted).toBe(false);
      expect(subjectOf(await browser.tokens(again))).toBe(TEST_USER.id);

      const silent = await browser.authorize({ prompt: "none" });
      expect(silent.callback?.searchParams.get("code")).toBeTruthy();
    });

    it("asks for sign-in once the product session has ended", async () => {
      const browser = await signedInBrowser();
      browser.session = undefined;

      expect((await browser.authorize()).prompted).toBe(true);
      const silent = await browser.authorize({ prompt: "none" });
      expect(silent.callback?.searchParams.get("error")).toBe("login_required");
      expect(silent.callback?.searchParams.get("code")).toBeNull();

      // Signing in again finishes the request rather than asking twice.
      const back = await browser.authorize({ signInAs: TEST_TOKEN });
      expect(subjectOf(await browser.tokens(back))).toBe(TEST_USER.id);
    });

    it("does not take an API key for the product session", async () => {
      const browser = await signedInBrowser();
      browser.session = TEST_SCOPED_TOKEN;

      expect((await browser.authorize()).prompted).toBe(true);
    });

    it("does not take a CLI sign-in for the product session", async () => {
      const browser = await signedInBrowser();
      browser.session = CLI_TOKEN;

      expect((await browser.authorize()).prompted).toBe(true);
      const silent = await browser.authorize({ prompt: "none" });
      expect(silent.callback?.searchParams.get("error")).toBe("login_required");
    });

    it("gives another signed-in user their own account", async () => {
      const browser = await signedInBrowser();
      browser.session = OTHER_TOKEN;

      const silent = await browser.authorize({ prompt: "none" });
      expect(silent.callback?.searchParams.get("error")).toBe("login_required");

      const other = await browser.authorize({ signInAs: OTHER_TOKEN });
      expect(other.prompted).toBe(true);
      expect(subjectOf(await browser.tokens(other))).toBe(OTHER_USER.id);
      expect((await browser.authorize()).prompted).toBe(false);
    });

    it("asks a blocked account for sign-in, and serves it again once unblocked", async () => {
      const browser = await signedInBrowser();
      const { access_token: accessToken } = await browser.tokens(
        await browser.authorize(),
      );
      const userinfo = async () =>
        (
          await fetch(`${ISSUER}/api-gateway/oauth/me`, {
            headers: { authorization: `Bearer ${accessToken}` },
          })
        ).status;
      expect(await userinfo()).toBe(200);

      TEST_USER.isBlocked = true;
      expect((await browser.authorize()).prompted).toBe(true);
      const silent = await browser.authorize({ prompt: "none" });
      expect(silent.callback?.searchParams.get("error")).toBe("login_required");
      expect(await userinfo()).toBe(401);

      TEST_USER.isBlocked = false;
      expect((await browser.authorize()).prompted).toBe(false);
    });
  });

  // Product logout is the browser's: an app or MCP host keeps its own grant.
  // Blocking the account ends them all, until it is unblocked.
  it.each(["mobile", "mcp"])(
    "%s refresh: needs no product session, and stops while the account is blocked",
    async (kind) => {
      const mobile = kind === "mobile";
      const client = mobile
        ? { clientId: MOBILE_CLIENT_ID, redirectUri: MOBILE_REDIRECT_URIS[0] }
        : await registerMcpClient();
      const resource = `${ISSUER}${mobile ? "/v1" : "/api-gateway/mcp"}`;
      const signIn = await driveAuthorizationCode({
        ...client,
        clientAuth: "",
        scope: "openid offline_access ledger.read",
        prompt: "consent",
        resource,
        ...(!mobile && { loginBody: { ledgerId: "ada/personal" } }),
      });
      let { refresh_token: refreshToken } = await exchangeToken({
        ...signIn,
        ...client,
        resource,
      });
      const refreshTokens = async () =>
        (await (
          await refresh(client.clientId, refreshToken as string)
        ).json()) as Record<string, unknown>;

      const refreshed = await refreshTokens();
      expect(refreshed.access_token).toEqual(expect.any(String));
      refreshToken = refreshed.refresh_token;

      TEST_USER.isBlocked = true;
      try {
        expect(await refreshTokens()).toMatchObject({ error: "invalid_grant" });
      } finally {
        TEST_USER.isBlocked = false;
      }
      expect((await refreshTokens()).access_token).toEqual(expect.any(String));
    },
  );

  // ── Native mobile flow (static public client) ─────────────────────────────

  it("mobile flow: completes code+PKCE without a client secret and mints an unpinned API token", async () => {
    const resource = `${ISSUER}/v1`;
    const redirectUri = MOBILE_REDIRECT_URIS[0];
    const { code, verifier } = await driveAuthorizationCode({
      clientId: MOBILE_CLIENT_ID,
      clientAuth: "",
      scope: "openid offline_access ledger.read ledger.write ledger.admin",
      redirectUri,
      prompt: "consent",
      resource,
    });
    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId: MOBILE_CLIENT_ID,
      redirectUri,
      resource,
    });

    expect(tokenBody.access_token).toEqual(expect.any(String));
    expect(tokenBody.refresh_token).toEqual(expect.any(String));
    const claims = decodeJwt(tokenBody.access_token as string);
    expect(claims.aud).toBe(resource);
    expect(claims.sub).toBe(TEST_USER.id);
    expect(claims.client_id).toBe(MOBILE_CLIENT_ID);
    expect(claims.ledger_id).toBeUndefined();

    const profileResponse = await fetch(`${ISSUER}/api-gateway/`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenBody.access_token}`,
      },
      body: JSON.stringify({
        query: "query OAuthCurrentUser { userProfile { id } }",
      }),
    });
    expect(await profileResponse.json()).toEqual({
      data: { userProfile: { id: TEST_USER.id } },
    });
  });

  it("mobile flow: without prompt=consent there is no refresh token to renew from", async () => {
    // Why the native client always sends prompt=consent. OIDC Core §11 makes
    // offline_access conditional on an explicit consent prompt, and
    // oidc-provider enforces that by dropping the scope rather than failing —
    // so the omission is invisible until the access token expires an hour
    // later and the app has nothing to refresh with. Pinned here because the
    // parameter looks redundant from the mobile side and reads like something
    // safe to remove.
    const resource = `${ISSUER}/v1`;
    const redirectUri = MOBILE_REDIRECT_URIS[0];
    // The provider strips offline_access from the interaction before the
    // consent page ever sees it, so the page posts back the narrowed set —
    // which is why this failure is silent rather than an error.
    const { code, verifier } = await driveAuthorizationCode({
      clientId: MOBILE_CLIENT_ID,
      clientAuth: "",
      scope: "openid offline_access ledger.read ledger.write ledger.admin",
      loginBody: { scope: "openid ledger.read ledger.write ledger.admin" },
      redirectUri,
      resource,
    });
    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId: MOBILE_CLIENT_ID,
      redirectUri,
      resource,
    });

    expect(tokenBody.access_token).toEqual(expect.any(String));
    expect(tokenBody.refresh_token).toBeUndefined();
  });

  it("mobile flow: routes to account-wide consent and rejects an unregistered callback", async () => {
    const { codeChallenge } = pkce();
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", MOBILE_CLIENT_ID);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid ledger.read");
    authUrl.searchParams.set("redirect_uri", MOBILE_REDIRECT_URIS[1]);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "mobile-state");
    authUrl.searchParams.set("resource", `${ISSUER}/v1`);

    const consent = await fetch(authUrl, { redirect: "manual" });
    const consentUrl = new URL(consent.headers.get("location")!);
    expect(consentUrl.pathname).toBe("/oauth/mobile-consent");
    expect(consentUrl.searchParams.get("scope")).toBe("openid ledger.read");

    authUrl.searchParams.set(
      "redirect_uri",
      "io.beancount.attacker:/oauth/callback",
    );
    const rejected = await fetch(authUrl, { redirect: "manual" });
    expect(rejected.status).toBe(400);
    expect(await rejected.text()).toContain("redirect_uri");
  });

  /** A well-formed mobile authorization request; override what a test is about, "" drops a param. */
  function mobileAuthUrl(overrides: Record<string, string> = {}): URL {
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    const params: Record<string, string> = {
      client_id: MOBILE_CLIENT_ID,
      response_type: "code",
      scope: "openid ledger.read",
      redirect_uri: MOBILE_REDIRECT_URIS[0],
      code_challenge: pkce().codeChallenge,
      code_challenge_method: "S256",
      state: "mobile-state",
      resource: `${ISSUER}/v1`,
      ...overrides,
    };
    for (const [key, value] of Object.entries(params)) {
      if (value) authUrl.searchParams.set(key, value);
    }
    return authUrl;
  }

  async function interactionUrlFor(authUrl: URL): Promise<URL> {
    const res = await fetch(authUrl, { redirect: "manual" });
    return new URL(res.headers.get("location")!);
  }

  it("mobile flow: forwards screen_hint=signup to the interaction page and ignores other values", async () => {
    const signIn = await interactionUrlFor(mobileAuthUrl());
    expect(signIn.pathname).toBe("/oauth/mobile-consent");
    expect(signIn.searchParams.has("screen_hint")).toBe(false);
    // ADR 001 D14: the page keeps pricing and billing out of the sign-in.
    expect(signIn.searchParams.get("beancount_app")).toBe("1");

    const signUp = await interactionUrlFor(
      mobileAuthUrl({ screen_hint: "signup" }),
    );
    expect(signUp.pathname).toBe("/oauth/mobile-consent");
    expect(signUp.searchParams.get("screen_hint")).toBe("signup");
    expect(signUp.searchParams.get("scope")).toBe("openid ledger.read");

    // w21/153: after a sign-out the app asks for an explicit account choice.
    const afterSignOut = await interactionUrlFor(
      mobileAuthUrl({ screen_hint: "select_account" }),
    );
    expect(afterSignOut.searchParams.get("screen_hint")).toBe("select_account");

    // A hint this server does not know is a newer app talking to an older
    // server: the user still gets the login form, never an error.
    const unknown = await interactionUrlFor(
      mobileAuthUrl({ screen_hint: "login" }),
    );
    expect(unknown.pathname).toBe("/oauth/mobile-consent");
    expect(unknown.searchParams.has("screen_hint")).toBe(false);
  });

  it("mobile flow: the sign-up hint never reaches another client's interaction page", async () => {
    const consentUrl = await interactionUrlFor(
      mobileAuthUrl({
        client_id: DISCOURSE_CLIENT_ID,
        scope: "openid",
        redirect_uri: DISCOURSE_REDIRECT_URI,
        resource: "",
        screen_hint: "signup",
      }),
    );
    expect(consentUrl.pathname).toBe("/oauth/identity-consent");
    expect(consentUrl.searchParams.has("screen_hint")).toBe(false);
  });

  it("mobile flow: rejects the MCP endpoint as a resource and ledger pinning", async () => {
    const { codeChallenge } = pkce();
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", MOBILE_CLIENT_ID);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid ledger.read");
    authUrl.searchParams.set("redirect_uri", MOBILE_REDIRECT_URIS[0]);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "mobile-state");
    authUrl.searchParams.set("resource", `${ISSUER}/api-gateway/mcp`);

    const wrongResource = await fetch(authUrl, { redirect: "manual" });
    const resourceError = new URL(wrongResource.headers.get("location")!);
    expect(resourceError.searchParams.get("error")).toBe("invalid_target");

    await expect(
      driveAuthorizationCode({
        clientId: MOBILE_CLIENT_ID,
        clientAuth: "",
        scope: "openid ledger.read",
        redirectUri: MOBILE_REDIRECT_URIS[0],
        loginBody: { ledgerId: "ada/personal" },
        resource: `${ISSUER}/v1`,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("mobile flow: rejects consent copy that does not match the interaction scopes", async () => {
    await expect(
      driveAuthorizationCode({
        clientId: MOBILE_CLIENT_ID,
        clientAuth: "",
        scope: "openid ledger.read ledger.write",
        redirectUri: MOBILE_REDIRECT_URIS[0],
        loginBody: { scope: "openid ledger.read" },
        resource: `${ISSUER}/v1`,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("mobile flow: cancellation returns the standard access_denied response", async () => {
    const jar = new CookieJar();
    const { codeChallenge } = pkce();
    const redirectUri = MOBILE_REDIRECT_URIS[0];
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", MOBILE_CLIENT_ID);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid ledger.read");
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "cancel-state");
    authUrl.searchParams.set("resource", `${ISSUER}/v1`);

    const authRes = await fetch(authUrl, { redirect: "manual" });
    jar.absorb(authRes);
    const uid = new URL(authRes.headers.get("location")!).searchParams.get(
      "uid",
    )!;
    const decision = await fetch(
      `${ISSUER}/api-gateway/oauth/interaction/${uid}/login`,
      {
        method: "POST",
        headers: {
          cookie: jar.header(),
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ decision: "cancel" }),
        redirect: "manual",
      },
    );
    jar.absorb(decision);
    const resumed = await fetch(
      new URL(decision.headers.get("location")!, ISSUER),
      { headers: { cookie: jar.header() }, redirect: "manual" },
    );
    const callback = new URL(resumed.headers.get("location")!);
    expect(callback.searchParams.get("error")).toBe("access_denied");
    expect(callback.searchParams.get("state")).toBe("cancel-state");
    expect(callback.searchParams.get("iss")).toBe(ISSUER);
  });

  it("mobile flow: rotates refresh credentials and revocation prevents another refresh", async () => {
    const resource = `${ISSUER}/v1`;
    const redirectUri = MOBILE_REDIRECT_URIS[0];
    const { code, verifier } = await driveAuthorizationCode({
      clientId: MOBILE_CLIENT_ID,
      clientAuth: "",
      scope: "openid offline_access ledger.read",
      redirectUri,
      prompt: "consent",
      resource,
    });
    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId: MOBILE_CLIENT_ID,
      redirectUri,
      resource,
    });
    const firstRefreshToken = tokenBody.refresh_token as string;

    const refreshRes = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: firstRefreshToken,
        client_id: MOBILE_CLIENT_ID,
        resource,
      }),
    });
    expect(refreshRes.status).toBe(200);
    const refreshed = (await refreshRes.json()) as Record<string, unknown>;
    expect(refreshed.refresh_token).toEqual(expect.any(String));
    expect(refreshed.refresh_token).not.toBe(firstRefreshToken);

    const revokeRes = await fetch(`${ISSUER}/api-gateway/oauth/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: refreshed.refresh_token as string,
        token_type_hint: "refresh_token",
        client_id: MOBILE_CLIENT_ID,
      }),
    });
    expect(revokeRes.status).toBe(200);

    const afterRevoke = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshed.refresh_token as string,
        client_id: MOBILE_CLIENT_ID,
        resource,
      }),
    });
    expect(afterRevoke.status).toBe(400);
    expect((await afterRevoke.json()) as object).toMatchObject({
      error: "invalid_grant",
    });
  });

  // w31-routine/445: a JWT access token is never stored, so revoking its grant
  // left it working on REST, GraphQL and MCP until it expired, and introspection
  // said so. Each token names its grant, and the resource side reads the grant
  // the provider keeps on every request. w41 w1/m2/010: it also holds the token
  // to the account and client the stored grant was issued to, which every token
  // the provider mints from it, issued or refreshed, carries.
  it.each([
    ["the native app's API token", "api"],
    ["an MCP host's token", "mcp"],
  ] as const)("revoking the grant stops %s at once", async (_kind, surface) => {
    const grants = new MemoryAdapter("Grant");
    const database = {
      db: {} as never,
      models: {
        user: { getById: async () => TEST_USER },
        jwt: { verify: async () => null },
        // The Grant row the provider stored, which names the account and
        // client it was issued to.
        oauthGrant: {
          findLive: async (_db: unknown, grantId: string) =>
            grants.find(grantId),
        },
      } as never,
    };
    const verificationConfig = {
      env: "test",
      oauth: { issuer: ISSUER, jwks: getJwks("test" as AppConfig["env"]) },
    } as AppConfig;
    const client =
      surface === "api"
        ? {
            clientId: MOBILE_CLIENT_ID,
            redirectUri: MOBILE_REDIRECT_URIS[0],
            resource: `${ISSUER}/v1`,
            loginBody: {} as Record<string, string>,
          }
        : {
            ...(await registerMcpClient()),
            resource: `${ISSUER}/api-gateway/mcp`,
            loginBody: { ledgerId: "ada/personal" },
          };
    const { code, verifier } = await driveAuthorizationCode({
      clientId: client.clientId,
      clientAuth: "",
      scope: "openid offline_access ledger.read",
      redirectUri: client.redirectUri,
      loginBody: client.loginBody,
      prompt: "consent",
      resource: client.resource,
    });
    const tokens = await exchangeToken({
      code,
      verifier,
      clientId: client.clientId,
      redirectUri: client.redirectUri,
      resource: client.resource,
    });
    const accessToken = tokens.access_token as string;
    const grantId = (
      await new MemoryAdapter("RefreshToken").find(
        tokens.refresh_token as string,
      )
    )?.grantId;
    expect(grantId).toEqual(expect.any(String));
    expect(decodeJwt(accessToken).grant_id).toBe(grantId);

    const resolve = () =>
      resolveIdentity(
        { headers: { authorization: `Bearer ${accessToken}` } },
        database,
        verificationConfig,
        { oauthResource: surface },
      );
    await expect(resolve()).resolves.toMatchObject({
      userId: TEST_USER.id,
      method: "oauth",
    });

    const refreshRes = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token as string,
        client_id: client.clientId,
        resource: client.resource,
      }),
    });
    expect(refreshRes.status).toBe(200);
    const refreshed = (await refreshRes.json()) as {
      access_token: string;
      refresh_token?: string;
    };
    expect(decodeJwt(refreshed.access_token).grant_id).toBe(grantId);
    const resolveRefreshed = () =>
      resolveIdentity(
        { headers: { authorization: `Bearer ${refreshed.access_token}` } },
        database,
        verificationConfig,
        { oauthResource: surface },
      );
    await expect(resolveRefreshed()).resolves.toMatchObject({
      userId: TEST_USER.id,
      method: "oauth",
      oauthClientId: client.clientId,
    });

    const revokeRes = await fetch(`${ISSUER}/api-gateway/oauth/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: refreshed.refresh_token ?? (tokens.refresh_token as string),
        token_type_hint: "refresh_token",
        client_id: client.clientId,
      }),
    });
    expect(revokeRes.status).toBe(200);

    await expect(resolve()).resolves.toBeUndefined();
    await expect(resolveRefreshed()).resolves.toBeUndefined();
  });

  // ADR 019 D5: the app's refresh response can be lost after the server
  // rotated, so the app replays the old token. Inside the grace window that
  // must succeed; after it, reuse still revokes the whole grant.
  it("mobile flow: a rotated refresh token replayed within the grace window is accepted, and after it the grant is revoked", async () => {
    const resource = `${ISSUER}/v1`;
    const redirectUri = MOBILE_REDIRECT_URIS[0];
    const { code, verifier } = await driveAuthorizationCode({
      clientId: MOBILE_CLIENT_ID,
      clientAuth: "",
      scope: "openid offline_access ledger.read",
      redirectUri,
      prompt: "consent",
      resource,
    });
    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId: MOBILE_CLIENT_ID,
      redirectUri,
      resource,
    });
    const rt1 = tokenBody.refresh_token as string;
    const refresh = (refreshToken: string) =>
      fetch(`${ISSUER}/api-gateway/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          client_id: MOBILE_CLIENT_ID,
          resource,
        }),
      });

    // The server rotates RT1 -> RT2; the app never sees RT2.
    const lost = await refresh(rt1);
    expect(lost.status).toBe(200);

    // Replay of RT1 inside the window succeeds with a fresh successor.
    const replay = await refresh(rt1);
    expect(replay.status).toBe(200);
    const rt3 = ((await replay.json()) as Record<string, unknown>)
      .refresh_token as string;
    expect(rt3).toEqual(expect.any(String));
    expect(rt3).not.toBe(rt1);
    expect((await refresh(rt3)).status).toBe(200);

    // Past the window, RT1 is reuse: invalid_grant and the grant is revoked.
    const realNow = Date.now;
    const later =
      realNow() + (OAUTH_CONFIG.refreshRotation.reuseGraceSeconds + 5) * 1000;
    jest.spyOn(Date, "now").mockImplementation(() => later);
    try {
      const reuse = await refresh(rt1);
      expect(reuse.status).toBe(400);
      expect((await reuse.json()) as object).toMatchObject({
        error: "invalid_grant",
      });
    } finally {
      jest.restoreAllMocks();
    }
    const afterRevoke = await refresh(rt3);
    expect(afterRevoke.status).toBe(400);
  });

  // A password reset deletes the provider rows whose top-level accountId's
  // user segment is the user, plus every row under their grants
  // (oauth-grant-model, w0/m4). That SQL can only be as right as its reading of
  // what the provider writes, so check the rows a real sign-in leaves — for the
  // mobile app (bare user id) and an MCP host pinned to a ledger
  // ("userId:ledgerId") — and that removing them refuses the next refresh with
  // the invalid_grant the mobile app treats as "signed out".
  it("password reset: the rows it revokes are the user's, and their refresh tokens stop working", async () => {
    const grants = new MemoryAdapter("Grant");
    const refreshTokens = new MemoryAdapter("RefreshToken");
    const ownedBy = (payload: { accountId?: unknown } | undefined) =>
      String(payload?.accountId ?? "").split(":")[0];

    const mobileResource = `${ISSUER}/v1`;
    const mobileRedirect = MOBILE_REDIRECT_URIS[0];
    const mobile = await driveAuthorizationCode({
      clientId: MOBILE_CLIENT_ID,
      clientAuth: "",
      scope: "openid offline_access ledger.read",
      redirectUri: mobileRedirect,
      prompt: "consent",
      resource: mobileResource,
    });
    const mobileTokens = await exchangeToken({
      ...mobile,
      clientId: MOBILE_CLIENT_ID,
      redirectUri: mobileRedirect,
      resource: mobileResource,
    });

    const host = await registerMcpClient();
    const pinned = await driveAuthorizationCode({
      clientId: host.clientId,
      clientAuth: "",
      scope: "openid offline_access ledger.read",
      redirectUri: host.redirectUri,
      loginBody: { ledgerId: "ada/personal" },
      prompt: "consent",
    });
    const pinnedTokens = await exchangeToken({
      ...pinned,
      clientId: host.clientId,
      redirectUri: host.redirectUri,
    });

    const connections = [
      {
        clientId: MOBILE_CLIENT_ID,
        resource: mobileResource,
        refreshToken: mobileTokens.refresh_token as string,
        accountId: TEST_USER.id,
      },
      {
        clientId: host.clientId,
        resource: `${ISSUER}/api-gateway/mcp`,
        refreshToken: pinnedTokens.refresh_token as string,
        accountId: `${TEST_USER.id}:ada/personal`,
      },
    ];

    for (const connection of connections) {
      const refreshToken = await refreshTokens.find(connection.refreshToken);
      const grantId = refreshToken?.grantId as string;
      const grant = await grants.find(grantId);
      expect(refreshToken?.accountId).toBe(connection.accountId);
      expect(grant?.accountId).toBe(connection.accountId);
      expect(ownedBy(refreshToken)).toBe(TEST_USER.id);
      expect(ownedBy(grant)).toBe(TEST_USER.id);

      await grants.destroy(grantId);
      await refreshTokens.destroy(connection.refreshToken);

      const refresh = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: connection.refreshToken,
          client_id: connection.clientId,
          resource: connection.resource,
        }),
      });
      expect(refresh.status).toBe(400);
      expect((await refresh.json()) as object).toMatchObject({
        error: "invalid_grant",
      });
    }
  });

  it("mobile flow: refreshing slides the grant, so use — not age — keeps a session alive", async () => {
    const resource = `${ISSUER}/v1`;
    const redirectUri = MOBILE_REDIRECT_URIS[0];
    const grants = new MemoryAdapter("Grant");
    const refreshTokens = new MemoryAdapter("RefreshToken");

    const { code, verifier } = await driveAuthorizationCode({
      clientId: MOBILE_CLIENT_ID,
      clientAuth: "",
      scope: "openid offline_access ledger.read",
      redirectUri,
      prompt: "consent",
      resource,
    });
    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId: MOBILE_CLIENT_ID,
      redirectUri,
      resource,
    });

    const issued = await refreshTokens.find(tokenBody.refresh_token as string);
    const grantId = issued?.grantId as string;
    expect(grantId).toEqual(expect.any(String));

    // The grant a fresh sign-in writes must already cover the whole idle
    // window. Before this was per-client it was a flat 14 days, which capped
    // the session well before the refresh token it backs ever expired.
    const now = () => Math.floor(Date.now() / 1000);
    const atSignIn = await grants.find(grantId);
    expect((atSignIn?.exp as number) - now()).toBeGreaterThan(
      OAUTH_CONFIG.clients.mobile.refreshTokenTtlSeconds,
    );

    // Age the grant as if the device had been quiet for most of the window.
    // oidc-provider only writes a Grant at authorization time, so without the
    // sliding middleware this expiry would keep counting down to a hard logout
    // no matter how much the app was used.
    await grants.upsert(
      grantId,
      { ...atSignIn!, exp: now() + 10 * DAY_SECONDS },
      10 * DAY_SECONDS,
    );

    const refreshRes = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokenBody.refresh_token as string,
        client_id: MOBILE_CLIENT_ID,
        resource,
      }),
    });
    expect(refreshRes.status).toBe(200);

    const afterRefresh = await grants.find(grantId);
    expect((afterRefresh?.exp as number) - now()).toBeGreaterThan(
      OAUTH_CONFIG.clients.mobile.refreshTokenTtlSeconds,
    );
  });

  // ── Third-party connections (ADR 019 D5) ──────────────────────────────────

  /**
   * A DCR host signed in with a refresh token; returns what the clock tests
   * need. `null` signs in without a prompt, as MCP Python SDK 1.x hosts do.
   */
  async function connectThirdParty(prompt: "consent" | null = "consent") {
    const { clientId, redirectUri } = await registerMcpClient();
    const { code, verifier } = await driveAuthorizationCode({
      clientId,
      clientAuth: "",
      scope: "openid offline_access ledger.read",
      redirectUri,
      loginBody: { ledgerId: "ada/personal" },
      prompt: prompt ?? undefined,
    });
    const tokens = await exchangeToken({
      code,
      verifier,
      clientId,
      redirectUri,
    });
    const refreshToken = tokens.refresh_token as string;
    const issued = await new MemoryAdapter("RefreshToken").find(refreshToken);
    return { clientId, refreshToken, grantId: issued?.grantId as string };
  }

  async function refresh(clientId: string, refreshToken: string) {
    return fetch(`${ISSUER}/api-gateway/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
      }),
    });
  }

  const epoch = () => Math.floor(Date.now() / 1000);

  /** Rewrites the stored grant as if it had been issued and last extended at other times. */
  async function ageGrant(grantId: string, iat: number, exp: number) {
    const grants = new MemoryAdapter("Grant");
    const stored = await grants.find(grantId);
    await grants.upsert(grantId, { ...stored!, iat, exp }, exp - epoch());
  }

  it("third-party flow: refreshing slides the grant a full idle window", async () => {
    const { clientId, refreshToken, grantId } = await connectThirdParty();
    const atSignIn = await new MemoryAdapter("Grant").find(grantId);
    expect((atSignIn?.exp as number) - epoch()).toBeGreaterThan(
      OAUTH_CONFIG.thirdParty.refreshTokenTtlSeconds,
    );

    // Quiet for most of the window, then used once.
    await ageGrant(
      grantId,
      epoch() - 40 * DAY_SECONDS,
      epoch() + 6 * DAY_SECONDS,
    );
    expect((await refresh(clientId, refreshToken)).status).toBe(200);

    const after = await new MemoryAdapter("Grant").find(grantId);
    expect((after?.exp as number) - epoch()).toBeGreaterThan(
      OAUTH_CONFIG.thirdParty.refreshTokenTtlSeconds,
    );
  });

  it("third-party flow: a slide never passes one year after authorization", async () => {
    const { clientId, refreshToken, grantId } = await connectThirdParty();
    const authorizedAt = epoch() - 360 * DAY_SECONDS;
    await ageGrant(grantId, authorizedAt, epoch() + 2 * DAY_SECONDS);

    expect((await refresh(clientId, refreshToken)).status).toBe(200);

    const after = await new MemoryAdapter("Grant").find(grantId);
    const ceiling = authorizedAt + OAUTH_CONFIG.thirdParty.grantCeilingSeconds;
    expect(after?.exp as number).toBeGreaterThan(epoch() + 4 * DAY_SECONDS);
    expect(after?.exp as number).toBeLessThanOrEqual(ceiling + 1);
  });

  it("third-party flow: a grant past the ceiling is not extended", async () => {
    const { clientId, refreshToken, grantId } = await connectThirdParty();
    const lastExp = epoch() + 2 * DAY_SECONDS;
    await ageGrant(grantId, epoch() - 366 * DAY_SECONDS, lastExp);

    expect((await refresh(clientId, refreshToken)).status).toBe(200);

    const after = await new MemoryAdapter("Grant").find(grantId);
    expect(after?.exp).toBe(lastExp);
  });

  // ── Third-party lifecycle on a moving clock (ADR 019 D5) ───────────────────
  //
  // oidc-provider and the memory adapter both read `Date.now()`, so moving it
  // moves the whole system's clock: token and grant expiry, re-saves, and
  // rotation run exactly as they would across months of real use.

  describe("third-party lifecycle on a moving clock", () => {
    let clock: number;
    const advanceTo = (day: number, start: number) => {
      clock = start + day * DAY_SECONDS * 1000;
    };
    beforeEach(() => {
      clock = Date.now();
      jest.spyOn(Date, "now").mockImplementation(() => clock);
    });
    afterEach(() => jest.restoreAllMocks());

    /** Refreshes on each listed day, carrying the rotated token; returns each status. */
    async function useOn(days: number[]) {
      const start = clock;
      const connection = await connectThirdParty();
      const { clientId } = connection;
      let { refreshToken } = connection;
      const statuses: Record<number, number> = {};
      for (const day of days) {
        advanceTo(day, start);
        const res = await refresh(clientId, refreshToken);
        statuses[day] = res.status;
        if (res.status === 200) {
          refreshToken = ((await res.json()) as { refresh_token: string })
            .refresh_token;
        }
      }
      return statuses;
    }

    it("keeps a connection used at least every 45 days through day 300", async () => {
      const days = [13, 44, 74, 104, 134, 164, 194, 224, 254, 284, 300];
      const statuses = await useOn(days);
      expect(Object.values(statuses).every((s) => s === 200)).toBe(true);
    });

    it("ends a connection left idle for more than 45 days with invalid_grant", async () => {
      const start = clock;
      const { clientId, refreshToken } = await connectThirdParty();
      advanceTo(47, start);
      const res = await refresh(clientId, refreshToken);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_grant" });
    });

    it("rotates the refresh token on every refresh, retiring the old one", async () => {
      const start = clock;
      const { clientId, refreshToken: first } = await connectThirdParty();
      advanceTo(13, start);
      const res = await refresh(clientId, first);
      const second = ((await res.json()) as { refresh_token: string })
        .refresh_token;
      expect(second).toEqual(expect.any(String));
      expect(second).not.toBe(first);
      // Reusing a rotated-out token is refused.
      expect((await refresh(clientId, first)).status).toBe(400);
    });

    it("ends a connection one year after authorization even when used daily", async () => {
      const monthly = Array.from({ length: 12 }, (_, i) => 30 * (i + 1)); // 30 … 360
      const statuses = await useOn([...monthly, 364, 366]);
      expect(monthly.every((d) => statuses[d] === 200)).toBe(true);
      expect(statuses[364]).toBe(200);
      expect(statuses[366]).toBe(400);
    });
  });

  it("mobile flow: a session issued before the long window keeps working and upgrades on its next refresh", async () => {
    const resource = `${ISSUER}/v1`;
    const redirectUri = MOBILE_REDIRECT_URIS[0];
    const grants = new MemoryAdapter("Grant");
    const refreshTokens = new MemoryAdapter("RefreshToken");
    const now = () => Math.floor(Date.now() / 1000);

    const { code, verifier } = await driveAuthorizationCode({
      clientId: MOBILE_CLIENT_ID,
      clientAuth: "",
      scope: "openid offline_access ledger.read",
      redirectUri,
      prompt: "consent",
      resource,
    });
    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId: MOBILE_CLIENT_ID,
      redirectUri,
      resource,
    });
    const legacyToken = tokenBody.refresh_token as string;

    // Rewrite both records into the shapes this server used to write: a 30-day
    // refresh token backed by a 14-day grant. That is exactly what a phone
    // installed before this change is still holding, and it has to keep working
    // on its own terms rather than being invalidated by the new lifetimes.
    const issued = await refreshTokens.find(legacyToken);
    const grantId = issued?.grantId as string;
    await refreshTokens.upsert(
      legacyToken,
      { ...issued!, exp: now() + 30 * DAY_SECONDS },
      30 * DAY_SECONDS,
    );
    const grant = await grants.find(grantId);
    await grants.upsert(
      grantId,
      { ...grant!, exp: now() + 14 * DAY_SECONDS },
      14 * DAY_SECONDS,
    );

    const refreshRes = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: legacyToken,
        client_id: MOBILE_CLIENT_ID,
        resource,
      }),
    });
    expect(refreshRes.status).toBe(200);
    const refreshed = (await refreshRes.json()) as Record<string, unknown>;
    const rotated = refreshed.refresh_token as string;
    expect(rotated).not.toBe(legacyToken);

    // The old credential is honored, and what replaces it carries the new
    // window — so an existing install migrates itself the first time it
    // refreshes, with no re-authorization and no forced logout.
    const rotatedRecord = await refreshTokens.find(rotated);
    expect((rotatedRecord?.exp as number) - now()).toBeGreaterThan(
      OAUTH_CONFIG.clients.mobile.refreshTokenTtlSeconds - DAY_SECONDS,
    );
    const slid = await grants.find(grantId);
    expect((slid?.exp as number) - now()).toBeGreaterThan(
      OAUTH_CONFIG.clients.mobile.refreshTokenTtlSeconds,
    );
  });

  it("mobile flow: a grant that already lapsed is not resurrected by the longer window", async () => {
    const resource = `${ISSUER}/v1`;
    const redirectUri = MOBILE_REDIRECT_URIS[0];
    const grants = new MemoryAdapter("Grant");
    const refreshTokens = new MemoryAdapter("RefreshToken");
    const now = () => Math.floor(Date.now() / 1000);

    const { code, verifier } = await driveAuthorizationCode({
      clientId: MOBILE_CLIENT_ID,
      clientAuth: "",
      scope: "openid offline_access ledger.read",
      redirectUri,
      prompt: "consent",
      resource,
    });
    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId: MOBILE_CLIENT_ID,
      redirectUri,
      resource,
    });
    const refresh = (token: string) =>
      fetch(`${ISSUER}/api-gateway/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: token,
          client_id: MOBILE_CLIENT_ID,
          resource,
        }),
      });

    // Refresh once untouched, so the only thing that differs below is the
    // grant's expiry — the 200 here is what makes the 400 later attributable.
    const first = await refresh(tokenBody.refresh_token as string);
    expect(first.status).toBe(200);
    const stillLive = (await first.json()) as Record<string, unknown>;
    const staleToken = stillLive.refresh_token as string;

    // The other half of the compatibility contract: sliding must only ever
    // extend an authorization that is still live. An install whose old 14-day
    // grant already ran out has to sign in again, exactly as it would have
    // before this change — a longer window must not resurrect it.
    const issued = await refreshTokens.find(staleToken);
    const grantId = issued?.grantId as string;
    const grant = await grants.find(grantId);
    await grants.upsert(
      grantId,
      { ...grant!, exp: now() - 60 },
      DAY_SECONDS, // outlives the payload's exp, so the row is found and judged
    );

    const afterLapse = await refresh(staleToken);
    expect(afterLapse.status).toBe(400);
    expect((await afterLapse.json()) as object).toMatchObject({
      error: "invalid_grant",
    });
  });

  it("resource indicators: rejects an arbitrary resource with invalid_target", async () => {
    const { codeChallenge } = pkce();
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", MOBILE_CLIENT_ID);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid ledger.read");
    authUrl.searchParams.set("redirect_uri", MOBILE_REDIRECT_URIS[0]);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "mobile-state");
    authUrl.searchParams.set("resource", "https://attacker.example.test/v1");

    const res = await fetch(authUrl, { redirect: "manual" });
    expect(res.status).toBe(303);
    const location = new URL(res.headers.get("location")!);
    expect(location.searchParams.get("error")).toBe("invalid_target");
  });

  it("resource indicators: identity clients cannot request an API token", async () => {
    const { codeChallenge } = pkce();
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", DISCOURSE_CLIENT_ID);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid ledger.read");
    authUrl.searchParams.set("redirect_uri", DISCOURSE_REDIRECT_URI);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "identity-state");
    authUrl.searchParams.set("resource", `${ISSUER}/v1`);

    const res = await fetch(authUrl, { redirect: "manual" });
    const location = new URL(res.headers.get("location")!);
    expect(location.searchParams.get("error")).toBe("invalid_target");
  });

  // ── MCP flow (dynamically-registered client, unchanged behavior) ──────────

  async function registerMcpClient(): Promise<{
    clientId: string;
    redirectUri: string;
  }> {
    const redirectUri = "https://mcp-client.example.test/callback";
    const reg = await registerHost([redirectUri], {
      client_name: "mcp-test-client",
    });
    expect(reg.status).toBe(201);
    return { clientId: reg.clientId!, redirectUri };
  }

  // ── Named MCP hosts (ADR 019 D8) ──────────────────────────────────────────
  //
  // Each host's documented DCR payload, registered and then authorized with the
  // redirect the host really uses. Registration and authorization happen before
  // any MCP request, so these failures are invisible to every MCP test. Payloads
  // re-verified against the hosts' docs on 2026-10-06 (ADR 019 Amendments).

  interface HostFixture {
    readonly host: string;
    readonly redirectUris: readonly string[];
    /** The redirect the host sends at authorization, when it is not the first registered one. */
    readonly authorizeWith?: string;
    /** Registration fields the host sends beyond the shared public-client ones. */
    readonly registration?: Record<string, unknown>;
  }

  // OpenClaw 2026.10.4 (MCP TypeScript SDK 1.31.0, src/agents/mcp-oauth-provider.ts)
  // and Hermes Agent (MCP Python SDK) both register with the scopes the
  // protected resource advertises.
  const ADVERTISED_SCOPE =
    "openid offline_access ledger.read ledger.write ledger.admin";
  const OPENCLAW_REGISTRATION = {
    client_name: "OpenClaw MCP",
    scope: ADVERTISED_SCOPE,
  };
  const HERMES_REGISTRATION = {
    client_name: "Hermes Agent",
    scope: ADVERTISED_SCOPE,
  };

  const HOSTS: readonly HostFixture[] = [
    {
      host: "Claude (hosted)",
      redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
    },
    {
      host: "Claude Code via DCR",
      redirectUris: ["http://localhost:51234/callback"],
    },
    {
      host: "ChatGPT",
      redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
    },
    {
      host: "VS Code (preferred port)",
      redirectUris: VSCODE_REDIRECTS,
      authorizeWith: "http://127.0.0.1:33418/",
    },
    // ADR 019 found these two failing under the provider's `web` default; D3
    // (an unstated `application_type` is native) is what lets them through.
    {
      host: "Cursor (three URIs, no application_type)",
      redirectUris: CURSOR_REDIRECTS,
      authorizeWith: "cursor://anysphere.cursor-mcp/oauth/callback",
    },
    {
      host: "VS Code (a loopback port other than 33418)",
      redirectUris: VSCODE_REDIRECTS,
      authorizeWith: "http://127.0.0.1:50123/",
    },
    // Captured against production on 2026-10-16 (w6/m7): fixed port 8989.
    {
      host: "OpenClaw (CLI login)",
      redirectUris: ["http://127.0.0.1:8989/oauth/callback"],
      registration: OPENCLAW_REGISTRATION,
    },
    // Its retry when a server refuses the 127.0.0.1 registration.
    {
      host: "OpenClaw (CLI login, localhost retry)",
      redirectUris: ["http://localhost:8989/oauth/callback"],
      registration: OPENCLAW_REGISTRATION,
    },
    // Per-requester OAuth returns to the gateway's own public HTTPS origin,
    // which is wherever its operator runs it.
    {
      host: "OpenClaw (per-requester gateway)",
      redirectUris: [
        "https://openclaw-gateway.example.test/oauth/mcp/callback",
      ],
      registration: OPENCLAW_REGISTRATION,
    },
    // hermes-agent 0.19.0, the PyPI release, registers with an ephemeral
    // loopback port (captured against production on 2026-10-16).
    {
      host: "Hermes Agent 0.19.0 (PyPI)",
      redirectUris: ["http://127.0.0.1:64849/callback"],
      registration: HERMES_REGISTRATION,
    },
    // Current releases fall back to DCR, on a pinned port, wherever CIMD is
    // off (tools/mcp_oauth.py in v0.22.2).
    {
      host: "Hermes Agent (DCR fallback)",
      redirectUris: ["http://127.0.0.1:27890/callback"],
      registration: { ...HERMES_REGISTRATION, application_type: "native" },
    },
  ];

  /** A public DCR registration; `overrides` replace or add metadata fields. */
  async function registerHost(
    redirectUris: readonly string[],
    overrides: Record<string, unknown> = {},
  ): Promise<{
    status: number;
    clientId?: string;
    code?: string;
    error?: string;
  }> {
    const res = await fetch(`${ISSUER}/api-gateway/oauth/reg`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // No `application_type` by default: none of the named hosts sends one.
      body: JSON.stringify({
        redirect_uris: redirectUris,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        ...overrides,
      }),
    });
    const body = (await res.json()) as {
      client_id?: string;
      error?: string;
      error_description?: string;
    };
    return {
      status: res.status,
      clientId: body.client_id,
      code: body.error,
      error: body.error_description,
    };
  }

  /**
   * A `private_key_jwt` client registered with `jwks_uri`, and a token
   * request it signed. oidc-provider fetches the key set only when it
   * authenticates the client; the code is not one it issued, so a client
   * that authenticates gets `invalid_grant`.
   */
  async function keyHolder(jwksUri: string, redirectUri: string) {
    const { privateKey, publicKey } = await generateKeyPair("ES256");
    const key = {
      ...(await exportJWK(publicKey)),
      kid: "client-key",
      alg: "ES256",
      use: "sig",
    };
    const reg = await registerHost([redirectUri], {
      token_endpoint_auth_method: "private_key_jwt",
      token_endpoint_auth_signing_alg: "ES256",
      jwks_uri: jwksUri,
    });
    expect(reg.status).toBe(201);
    const clientId = reg.clientId!;
    return {
      // Padding a set with copies of the key still verifies it.
      keys: { keys: [key, key, key, key, key, key, key, key] },
      async requestToken() {
        const assertion = await new SignJWT({})
          .setProtectedHeader({ alg: "ES256", kid: key.kid })
          .setIssuer(clientId)
          .setSubject(clientId)
          .setAudience(ISSUER)
          .setJti(crypto.randomUUID())
          .setIssuedAt()
          .setExpirationTime("1m")
          .sign(privateKey);
        const res = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code: "not-a-code-this-server-issued",
            code_verifier: pkce().codeVerifier,
            redirect_uri: redirectUri,
            client_id: clientId,
            client_assertion_type:
              "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            client_assertion: assertion,
          }),
        });
        const body = (await res.json()) as { error?: string };
        return { status: res.status, error: body.error };
      },
    };
  }

  /** A PKCE authorization request for a public client. */
  function authUrlFor(
    clientId: string,
    redirectUri: string,
    scope = "openid ledger.read",
  ): URL {
    const { codeChallenge } = pkce();
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.search = new URLSearchParams({
      client_id: clientId,
      response_type: "code",
      scope,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      state: "host-state",
    }).toString();
    return authUrl;
  }

  /** Where `/auth` sends the browser — the consent page when the redirect is accepted. */
  async function authorizeHost(clientId: string, redirectUri: string) {
    const res = await fetch(authUrlFor(clientId, redirectUri), {
      redirect: "manual",
    });
    const location = res.headers.get("location");
    return {
      status: res.status,
      path: location ? new URL(location, ISSUER).pathname : undefined,
    };
  }

  it.each(HOSTS)("$host registers and reaches consent", async (h) => {
    const reg = await registerHost(h.redirectUris, h.registration);
    expect(reg).toMatchObject({ status: 201, error: undefined });
    const auth = await authorizeHost(
      reg.clientId!,
      h.authorizeWith ?? h.redirectUris[0],
    );
    expect(auth).toEqual({ status: 303, path: "/oauth/consent" });
  });

  // What D3 newly refuses: neither is a legitimate host redirect, and native
  // rules forbid both.
  it.each([
    [
      "plain http to a non-loopback host",
      "http://mcp-client.example.test/callback",
    ],
    ["https to a loopback address", "https://127.0.0.1:8443/callback"],
  ])("refuses to register %s", async (_case, redirectUri) => {
    const reg = await registerHost([redirectUri]);
    expect(reg.status).toBe(400);
  });

  // w23-routine/040: oidc-provider's web rules accepted a plain http redirect to any
  // host, which could carry the authorization code over cleartext.
  it.each([
    ["plain http to a remote host", "http://qa-evil.example/cb", 400],
    ["https", "https://client.example/cb", 201],
    ["http to localhost", "http://localhost:8080/cb", 201],
    ["http to 127.0.0.1", "http://127.0.0.1:8080/cb", 201],
    ["http to [::1]", "http://[::1]:8080/cb", 201],
  ])("for a web client, answers %s with %p", async (_case, uri, status) => {
    const reg = await registerHost([uri], {
      application_type: "web",
      grant_types: ["authorization_code"],
    });
    expect(reg.status).toBe(status);
    if (status === 400)
      expect(reg.error).toBe(
        "redirect_uris must use https unless they are loopback",
      );
  });

  it("keeps web rules for a dynamic client that states application_type web", async () => {
    const reg = await registerHost(CURSOR_REDIRECTS, {
      application_type: "web",
      grant_types: ["authorization_code"],
    });
    expect(reg.status).toBe(400);
  });

  // ── What a client may leave in storage (ADR 019 D6) ───────────────────────

  describe("what a client leaves in storage", () => {
    const KB = 1024;
    const REDIRECT = "http://localhost:51999/callback";

    /** The model and lifetime in seconds of each row written while `act` runs. */
    async function rowsStoredBy(act: () => Promise<unknown>) {
      const upsert = jest.spyOn(MemoryAdapter.prototype, "upsert");
      try {
        await act();
        return upsert.mock.calls.map(([, , expiresIn], call) => ({
          model: (upsert.mock.contexts[call] as MemoryAdapter).model,
          expiresIn,
        }));
      } finally {
        upsert.mockRestore();
      }
    }

    it.each<[string, string[], Record<string, unknown>]>([
      ["a long name", [REDIRECT], { client_name: "n".repeat(9 * KB) }],
      [
        "many redirect URIs",
        Array.from({ length: 90 }, (_, i) =>
          `${REDIRECT}/${i}`.padEnd(120, "p"),
        ),
        {},
      ],
    ])(
      "refuses a registration with %s and stores nothing",
      async (_case, redirectUris, metadata) => {
        let reg: Awaited<ReturnType<typeof registerHost>> | undefined;
        const rows = await rowsStoredBy(async () => {
          reg = await registerHost(redirectUris, metadata);
        });
        expect(reg).toMatchObject({
          status: 400,
          code: "invalid_client_metadata",
        });
        expect(rows).toEqual([]);
      },
    );

    it("measures the metadata it stores, not what it drops", async () => {
      const large = await registerHost([REDIRECT], {
        client_name: "n".repeat(7 * KB),
      });
      expect(large.status).toBe(201);
      const dropped = await registerHost([REDIRECT], {
        software_statement: "s".repeat(9 * KB),
      });
      expect(dropped.status).toBe(201);
    });

    /** Sends an authorization request; returns the error it was refused with. */
    const authorizeBy = {
      async direct(state: string) {
        const url = authUrlFor("claude", REDIRECT);
        url.searchParams.set("state", state);
        const { params } = await authorizationOutcome(url);
        return params.error;
      },
      async pushed(state: string) {
        const body = authUrlFor("claude", REDIRECT).searchParams;
        body.set("state", state);
        const res = await fetch(`${ISSUER}/api-gateway/oauth/request`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
        });
        return ((await res.json()) as { error?: string }).error;
      },
    };

    it.each([
      ["direct", "Interaction", 10 * 60],
      ["pushed", "PushedAuthorizationRequest", 60],
    ] as const)(
      "refuses a %s authorization request over 8 KB and stores nothing",
      async (route, model, expiresIn) => {
        let error: string | undefined;
        const send = (size: number) =>
          rowsStoredBy(async () => {
            error = await authorizeBy[route]("s".repeat(size));
          });

        expect(await send(9 * KB)).toEqual([]);
        expect(error).toBe("invalid_request");

        expect(await send(7 * KB)).toEqual([{ model, expiresIn }]);
        expect(error).toBeUndefined();
      },
    );

    it("keeps a provider session 10 minutes until someone signs in", async () => {
      const signedOut = await rowsStoredBy(() =>
        fetch(`${ISSUER}/api-gateway/oauth/logout?state=s`),
      );
      expect(signedOut).toEqual([{ model: "Session", expiresIn: 10 * 60 }]);

      const signedIn = await rowsStoredBy(() => connectThirdParty());
      expect(signedIn).toContainEqual({
        model: "Session",
        expiresIn: 14 * DAY_SECONDS,
      });
    });

    it("gives a registration and its token 7 days", async () => {
      const week = 7 * DAY_SECONDS;
      expect(await rowsStoredBy(() => registerMcpClient())).toEqual([
        { model: "Client", expiresIn: week },
        { model: "RegistrationAccessToken", expiresIn: week },
      ]);
    });

    it("drops a registration nobody approved in 7 days, and keeps an approved one", async () => {
      const start = Date.now();
      let day = 0;
      const clock = jest
        .spyOn(Date, "now")
        .mockImplementation(() => start + day * DAY_SECONDS * 1000);
      try {
        const approved = await connectThirdParty();
        const waiting = await registerMcpClient();
        const signIn = (clientId: string) =>
          authorizeHost(clientId, waiting.redirectUri);
        const consent = { status: 303, path: "/oauth/consent" };

        day = 6;
        expect(await signIn(waiting.clientId)).toEqual(consent);

        day = 8;
        expect((await signIn(waiting.clientId)).status).toBe(400);
        expect(await signIn(approved.clientId)).toEqual(consent);
        const refreshed = await refresh(
          approved.clientId,
          approved.refreshToken,
        );
        expect(refreshed.status).toBe(200);
      } finally {
        clock.mockRestore();
      }
    });
  });

  // ── Consent names who is asking (ADR 019 D4) ──────────────────────────────

  /** Starts an authorization and returns the interaction's details as the consent page reads them. */
  async function interactionFor(
    clientId: string,
    redirectUri: string,
    scope = "openid ledger.read",
  ): Promise<Record<string, unknown>> {
    const jar = new CookieJar();
    const authRes = await fetch(authUrlFor(clientId, redirectUri, scope), {
      redirect: "manual",
    });
    jar.absorb(authRes);
    const uid = new URL(authRes.headers.get("location")!).searchParams.get(
      "uid",
    )!;
    const res = await fetch(`${ISSUER}/api-gateway/oauth/interaction/${uid}`, {
      headers: { cookie: jar.header() },
    });
    expect(res.status).toBe(200);
    return (await res.json()) as Record<string, unknown>;
  }

  it("names a dynamic client by its redirect and self-asserted name", async () => {
    const { clientId, redirectUri } = await registerMcpClient();
    const details = await interactionFor(clientId, redirectUri);
    expect(details).toMatchObject({
      client: clientId,
      redirect_uri: redirectUri,
      client_name: "mcp-test-client",
      client_id_host: null,
      loopback_only: false,
    });
  });

  it("flags a client whose every redirect is loopback", async () => {
    const reg = await registerHost([
      "http://localhost:51234/callback",
      "http://127.0.0.1/cb",
    ]);
    const details = await interactionFor(
      reg.clientId!,
      "http://127.0.0.1:61000/cb",
    );
    expect(details).toMatchObject({
      redirect_uri: "http://127.0.0.1:61000/cb",
      client_name: null,
      loopback_only: true,
    });
  });

  it("does not flag a client with any non-loopback redirect", async () => {
    const reg = await registerHost(VSCODE_REDIRECTS);
    const details = await interactionFor(
      reg.clientId!,
      "http://127.0.0.1:33418/",
    );
    expect(details.loopback_only).toBe(false);
  });

  it("answers interaction_not_found for an unknown interaction", async () => {
    const res = await fetch(
      `${ISSUER}/api-gateway/oauth/interaction/does-not-exist`,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "interaction_not_found" });
  });

  describe("parallel browser consent binding", () => {
    // The issuer is known only once the outer beforeAll has bound its port.
    let resource: string;
    beforeAll(() => {
      resource = `${ISSUER}/api-gateway/mcp`;
    });

    // The dashboard forwards cookies sent to /oauth/consent, not cookies for
    // its internal backend URL. Keep cookie paths here: the interaction cookie
    // is shared by both tabs, but each resume cookie has its own UID path.
    class BrowserCookieJar {
      private cookies = new Map<
        string,
        { name: string; value: string; path: string }
      >();

      absorb(response: Response): void {
        for (const raw of response.headers.getSetCookie()) {
          const [pair, ...attributes] = raw.split(";");
          const separator = pair.indexOf("=");
          const name = pair.slice(0, separator).trim();
          const value = pair.slice(separator + 1).trim();
          const options = new Map(
            attributes.map((attribute) => {
              const [key, ...parts] = attribute.trim().split("=");
              return [key.toLowerCase(), parts.join("=")];
            }),
          );
          const pathname = new URL(response.url).pathname;
          const path =
            options.get("path") ??
            (pathname.slice(0, pathname.lastIndexOf("/")) || "/");
          const key = `${path}:${name}`;
          if (
            options.get("max-age") === "0" ||
            (options.has("expires") &&
              Date.parse(options.get("expires")!) <= Date.now())
          ) {
            this.cookies.delete(key);
          } else {
            this.cookies.set(key, { name, value, path });
          }
        }
      }

      header(url: URL): string {
        return [...this.cookies.values()]
          .filter(
            ({ path }) =>
              url.pathname === path ||
              url.pathname.startsWith(path.endsWith("/") ? path : `${path}/`),
          )
          .sort((a, b) => b.path.length - a.path.length)
          .map(({ name, value }) => `${name}=${value}`)
          .join("; ");
      }
    }

    async function startBrowserAuthorization(
      jar: BrowserCookieJar,
      name: "A" | "B",
    ) {
      const redirectUri =
        name === "A"
          ? "http://127.0.0.1:18787/callback"
          : "http://127.0.0.1:28787/callback";
      const registration = await registerHost([redirectUri], {
        client_name: `parallel-client-${name}`,
      });
      expect(registration.status).toBe(201);
      const clientId = registration.clientId!;
      const scope =
        name === "A" ? "openid ledger.read" : "openid ledger.read ledger.write";
      const { codeVerifier, codeChallenge } = pkce();
      const state = crypto.randomBytes(16).toString("hex");
      const authorizationUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
      authorizationUrl.search = new URLSearchParams({
        client_id: clientId,
        response_type: "code",
        scope,
        resource,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        state,
      }).toString();
      const response = await fetch(authorizationUrl, {
        headers: { cookie: jar.header(authorizationUrl) },
        redirect: "manual",
      });
      expect(response.status).toBe(303);
      jar.absorb(response);
      const consentUrl = new URL(response.headers.get("location")!);
      expect(consentUrl.pathname).toBe("/oauth/consent");
      const uid = consentUrl.searchParams.get("uid")!;
      expect(uid).toEqual(expect.any(String));
      return {
        clientId,
        redirectUri,
        scope,
        state,
        codeVerifier,
        uid,
        consentUrl,
      };
    }

    async function readBrowserRequester(jar: BrowserCookieJar, uid: string) {
      const browserUrl = new URL("/oauth/consent/requester", ISSUER);
      return fetch(`${ISSUER}/api-gateway/oauth/interaction/${uid}`, {
        headers: { cookie: jar.header(browserUrl) },
        redirect: "manual",
      });
    }

    async function approveBrowserInteraction(
      jar: BrowserCookieJar,
      pending: Awaited<ReturnType<typeof startBrowserAuthorization>>,
    ) {
      const response = await fetch(
        `${ISSUER}/api-gateway/oauth/interaction/${pending.uid}/login`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${TEST_TOKEN}`,
            cookie: jar.header(pending.consentUrl),
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            ledgerId: "ada/personal",
            scope: pending.scope,
          }),
          redirect: "manual",
        },
      );
      expect(response.status).toBe(303);
      jar.absorb(response);
      const resumeUrl = new URL(response.headers.get("location")!, ISSUER);
      await response.arrayBuffer();
      const resumed = await fetch(resumeUrl, {
        headers: { cookie: jar.header(resumeUrl) },
        redirect: "manual",
      });
      expect(resumed.status).toBe(303);
      jar.absorb(resumed);
      const callback = new URL(resumed.headers.get("location")!);
      await resumed.arrayBuffer();
      expect(callback.origin + callback.pathname).toBe(pending.redirectUri);
      expect(callback.searchParams.get("state")).toBe(pending.state);
      expect(callback.searchParams.get("error")).toBeNull();
      const code = callback.searchParams.get("code");
      expect(code).toEqual(expect.any(String));
      const tokens = await exchangeToken({
        code: code!,
        verifier: pending.codeVerifier,
        clientId: pending.clientId,
        redirectUri: pending.redirectUri,
        resource,
      });
      expect(tokens.error).toBeUndefined();
      expect(tokens.access_token).toEqual(expect.any(String));
      expect(decodeJwt(tokens.access_token as string)).toMatchObject({
        ledger_id: "ada/personal",
        aud: resource,
      });
    }

    it.each(["A", "B"] as const)(
      "completes matching public client %s with its own cookies",
      async (name) => {
        const jar = new BrowserCookieJar();
        const pending = await startBrowserAuthorization(jar, name);
        const details = await readBrowserRequester(jar, pending.uid);
        expect(details.status).toBe(200);
        expect(await details.json()).toMatchObject({
          uid: pending.uid,
          client: pending.clientId,
          redirect_uri: pending.redirectUri,
        });
        await approveBrowserInteraction(jar, pending);
      },
    );

    it.each(["read", "approve", "cancel"] as const)(
      "rejects %s for URL A with cookie B and leaves sibling B usable",
      async (operation) => {
        const jar = new BrowserCookieJar();
        const first = await startBrowserAuthorization(jar, "A");
        const firstDetails = await readBrowserRequester(jar, first.uid);
        expect(await firstDetails.json()).toMatchObject({
          uid: first.uid,
          client: first.clientId,
        });
        // Starting the second tab replaces the cookie at /oauth/consent;
        // the first tab's already rendered form still names the first UID.
        const second = await startBrowserAuthorization(jar, "B");
        expect(second.uid).not.toBe(first.uid);
        const upsert = jest.spyOn(MemoryAdapter.prototype, "upsert");
        let observation;
        try {
          const response =
            operation === "read"
              ? await readBrowserRequester(jar, first.uid)
              : await fetch(
                  `${ISSUER}/api-gateway/oauth/interaction/${first.uid}/login`,
                  {
                    method: "POST",
                    headers: {
                      authorization: `Bearer ${TEST_TOKEN}`,
                      cookie: jar.header(first.consentUrl),
                      "content-type": "application/x-www-form-urlencoded",
                    },
                    body: new URLSearchParams(
                      operation === "cancel"
                        ? { decision: "cancel" }
                        : { ledgerId: "ada/personal", scope: first.scope },
                    ),
                    redirect: "manual",
                  },
                );
          const body = await response.json().catch(() => ({}));
          const interactions = new MemoryAdapter("Interaction");
          observation = {
            status: response.status,
            redirect: response.headers.get("location"),
            disclosedClient: body.client,
            firstResult: (await interactions.find(first.uid))?.result,
            siblingResult: (await interactions.find(second.uid))?.result,
            grantWrites: upsert.mock.contexts.filter(
              (context) => context.model === "Grant",
            ).length,
            codeWrites: upsert.mock.contexts.filter(
              (context) => context.model === "AuthorizationCode",
            ).length,
          };
        } finally {
          upsert.mockRestore();
        }

        const siblingDetails = await readBrowserRequester(jar, second.uid);
        expect(siblingDetails.status).toBe(200);
        expect(await siblingDetails.json()).toMatchObject({
          uid: second.uid,
          client: second.clientId,
          redirect_uri: second.redirectUri,
        });
        await approveBrowserInteraction(jar, second);
        expect(observation).toEqual({
          status: 400,
          redirect: null,
          disclosedClient: undefined,
          firstResult: undefined,
          siblingResult: undefined,
          grantWrites: 0,
          codeWrites: 0,
        });
      },
    );
  });

  it("resource indicators: dynamic clients cannot request an API token", async () => {
    const { clientId, redirectUri } = await registerMcpClient();
    const { codeChallenge } = pkce();
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.search = new URLSearchParams({
      client_id: clientId,
      response_type: "code",
      scope: "openid ledger.read",
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      state: "mcp-state",
      resource: `${ISSUER}/v1`,
    }).toString();

    const res = await fetch(authUrl, { redirect: "manual" });
    const location = new URL(res.headers.get("location")!);
    expect(location.searchParams.get("error")).toBe("invalid_target");
  });

  // Consent is an authorization decision. The grant's authority comes entirely
  // from the request — `params.scope` for the scopes, the body's `ledgerId` for
  // the pin — so an approver who holds less than what it hands out is a two-hop
  // privilege escalation: register a client via open DCR, approve it with a
  // read-only ledger-pinned key, redeem the code, walk away with an unpinned
  // `ledger.admin` token and a refresh token.
  async function startAuthorization(): Promise<{
    jar: CookieJar;
    uid: string;
    /** The scope the consent page is told to show, which it posts back. */
    scope: string;
    clientId: string;
    redirectUri: string;
  }> {
    const { clientId, redirectUri } = await registerMcpClient();
    const jar = new CookieJar();
    const { codeChallenge } = pkce();
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set(
      "scope",
      "openid offline_access ledger.read ledger.write ledger.admin",
    );
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", crypto.randomBytes(8).toString("hex"));
    authUrl.searchParams.set("prompt", "consent");
    const authRes = await fetch(authUrl, { redirect: "manual" });
    jar.absorb(authRes);
    const consentUrl = new URL(authRes.headers.get("location")!);
    const uid = consentUrl.searchParams.get("uid")!;
    expect(uid).toBeTruthy();
    const scope = consentUrl.searchParams.get("scope")!;
    return { jar, uid, scope, clientId, redirectUri };
  }

  async function postInteractionLogin(opts: {
    uid: string;
    jar: CookieJar;
    bearer: string;
    body?: Record<string, string>;
  }): Promise<Response> {
    return fetch(`${ISSUER}/api-gateway/oauth/interaction/${opts.uid}/login`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${opts.bearer}`,
        cookie: opts.jar.header(),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(opts.body ?? {}),
      redirect: "manual",
    });
  }

  it("consent: a scoped, ledger-pinned credential cannot approve a grant", async () => {
    const { jar, uid } = await startAuthorization();

    const res = await postInteractionLogin({
      uid,
      jar,
      bearer: TEST_SCOPED_TOKEN,
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toContain("full signed-in session");
    // And the interaction is not finished: no redirect back to the client, so
    // there is no authorization code to redeem.
    expect(res.headers.get("location")).toBeNull();
  });

  it("consent: a scoped credential cannot approve even for its own pinned ledger", async () => {
    const { jar, uid, scope } = await startAuthorization();

    // Naming the ledger the key is already confined to does not make the key a
    // valid approver — the escalation is over the *scopes*, which this handler
    // reads from the request either way.
    const res = await postInteractionLogin({
      uid,
      jar,
      bearer: TEST_SCOPED_TOKEN,
      body: { ledgerId: "ada/personal", scope },
    });

    expect(res.status).toBe(403);
  });

  // A `bea` sign-in is a session, but one that ends within a month and at
  // logout. A grant it approved would outlive both by a year, sliding forward
  // on every refresh. That holds where sessions last a week too, when a CLI
  // sign-in lives as long as a browser one.
  it.each([YEAR_MINS, 7 * 24 * 60])(
    "consent: a CLI sign-in cannot approve a grant that a browser session can, where sessions last %d minutes",
    async (sessionMins) => {
      startProvider(sessionMins);
      try {
        await cliCannotApproveConsent();
      } finally {
        startProvider();
      }
    },
  );

  async function cliCannotApproveConsent() {
    const { jar, uid, scope } = await startAuthorization();
    const upsert = jest.spyOn(MemoryAdapter.prototype, "upsert");

    const refused = await postInteractionLogin({
      uid,
      jar,
      bearer: CLI_TOKEN,
      body: { ledgerId: "ada/personal", scope },
    });
    const saved = upsert.mock.contexts.map(
      (adapter) => (adapter as MemoryAdapter).model,
    );
    upsert.mockRestore();

    expect(refused.status).toBe(403);
    expect(saved).not.toContain("Grant");
    expect(refused.headers.get("location")).toBeNull();

    // The same interaction, approved from a year-long browser session.
    const approved = await postInteractionLogin({
      uid,
      jar,
      bearer: TEST_TOKEN,
      body: { ledgerId: "ada/personal", scope },
    });
    expect(approved.status).toBe(303);
    expect(approved.headers.get("location")).toBeTruthy();
  }

  it("consent: an unauthenticated approval is refused, not treated as a bad form", async () => {
    const { jar, uid } = await startAuthorization();

    const res = await fetch(
      `${ISSUER}/api-gateway/oauth/interaction/${uid}/login`,
      {
        method: "POST",
        headers: {
          cookie: jar.header(),
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({}),
        redirect: "manual",
      },
    );

    expect(res.status).toBe(401);
    expect(((await res.json()) as { error?: string }).error).toBe(
      "Authentication required",
    );
  });

  it("consent: a refused credential is told so, not asked for one (w31-routine/026)", async () => {
    for (const bearer of ["garbage.token.value", `bcio_${"0".repeat(32)}`]) {
      const { jar, uid } = await startAuthorization();

      const res = await postInteractionLogin({ uid, jar, bearer });

      expect(res.status).toBe(401);
      expect(((await res.json()) as { error?: string }).error).toMatch(
        /^The credential sent was not accepted/,
      );
      expect(res.headers.get("location")).toBeNull();
    }
  });

  // A password reset ends every session and revokes every grant. A session
  // it ended after the request resolved it approves nothing; the
  // interleavings run against PostgreSQL in consent-reset-race.integration.
  // An account blocked in that window approves nothing either.
  it.each([
    ["a session that has ended", ENDED_TOKEN, false],
    ["an account blocked", TEST_TOKEN, true],
  ])(
    "consent: %s since the request resolved it saves no grant",
    async (_case, bearer, isBlocked) => {
      const { jar, uid, scope } = await startAuthorization();
      const upsert = jest.spyOn(MemoryAdapter.prototype, "upsert");
      TEST_USER.isBlocked = isBlocked;

      try {
        const res = await postInteractionLogin({
          uid,
          jar,
          bearer,
          body: { ledgerId: "ada/personal", scope },
        });
        const saved = upsert.mock.contexts.map(
          (adapter) => (adapter as MemoryAdapter).model,
        );

        expect(res.status).toBe(401);
        expect(saved).not.toContain("Grant");
        expect(res.headers.get("location")).toBeNull();
      } finally {
        TEST_USER.isBlocked = false;
        upsert.mockRestore();
      }
    },
  );

  it("MCP flow: dynamic client registration still works, and a ledger-pinned grant gets ledger-scoped claims", async () => {
    const { clientId, redirectUri } = await registerMcpClient();

    // Confirm interactions.url routes MCP clients to the ledger-picker page.
    const jar = new CookieJar();
    const { codeChallenge } = pkce();
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set(
      "scope",
      "openid offline_access ledger.read ledger.write ledger.admin",
    );
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "abc");
    const authRes = await fetch(authUrl, { redirect: "manual" });
    jar.absorb(authRes);
    expect(new URL(authRes.headers.get("location")!).pathname).toBe(
      "/oauth/consent",
    );

    // Full flow with a ledgerId provided. offline_access requires prompt=consent
    // per RFC — oidc-provider silently drops it from the granted scope otherwise.
    const { code, verifier } = await driveAuthorizationCode({
      clientId,
      clientAuth: "",
      scope: "openid offline_access ledger.read ledger.write ledger.admin",
      redirectUri,
      loginBody: { ledgerId: "ada/personal" },
      prompt: "consent",
    });

    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId,
      redirectUri,
    });
    expect(tokenBody.access_token).toBeTruthy();
    expect(tokenBody.refresh_token).toBeTruthy();

    const userinfoRes = await fetch(`${ISSUER}/api-gateway/oauth/me`, {
      headers: { authorization: `Bearer ${tokenBody.access_token}` },
    });
    const claims = (await userinfoRes.json()) as Record<string, unknown>;
    // MCP's default scope never requests email/profile, so the shared
    // findAccount/claims() function returns exactly the pre-merge MCP shape.
    // sub is the raw "userId:ledgerId" accountId — oidc-provider always uses
    // accountId verbatim as sub regardless of what claims() returns for that key.
    expect(claims.sub).toBe(`${TEST_USER.id}:ada/personal`);
    expect(claims.email).toBeUndefined();
    expect(claims.preferred_username).toBeUndefined();
  });

  // w23-routine/021: a scope the server does not support was granted verbatim and
  // signed into the token, and shown to the person approving.
  it.each<[string, Record<string, string>]>([
    ["a ledger-pinned", { ledgerId: "ada/personal" }],
    ["an account-wide", { accountWide: "true", scope: "openid ledger.read" }],
  ])(
    "drops an unsupported scope from %s grant and its token",
    async (_kind, loginBody) => {
      const { clientId, redirectUri } = await registerMcpClient();
      const { code, verifier } = await driveAuthorizationCode({
        clientId,
        clientAuth: "",
        scope: "openid ledger.read ledger.superuser",
        displayedScope: "openid ledger.read",
        redirectUri,
        loginBody,
      });
      // The resource makes the access token the signed JWT an MCP client uses.
      const tokenBody = await exchangeToken({
        code,
        verifier,
        clientId,
        redirectUri,
        resource: `${ISSUER}/api-gateway/mcp`,
      });
      expect(tokenBody.access_token).toBeTruthy();
      expect(String(tokenBody.scope).split(" ").sort()).toEqual([
        "ledger.read",
        "openid",
      ]);
      expect(
        String(decodeJwt(tokenBody.access_token as string).scope).split(" "),
      ).not.toContain("ledger.superuser");
    },
  );

  // w31-routine/446: RFC 6749 §3.3 lets a server default an omitted scope or
  // refuse the request as invalid_scope. This one did neither: a third-party
  // request left with no ledger scope reached the consent page, and approving
  // it returned `access_denied` with no description, as if the person had
  // pressed Cancel, or minted a token every MCP call refuses. It is refused
  // before anyone is asked to sign in.
  /** Where `/auth` sent the browser, as the client's callback reads it. */
  async function authorizationOutcome(authUrl: URL) {
    const res = await fetch(authUrl, { redirect: "manual" });
    expect(res.status).toBe(303);
    const location = new URL(res.headers.get("location")!);
    return {
      to: location.origin + location.pathname,
      params: Object.fromEntries(location.searchParams),
    };
  }

  function expectLedgerScopeRefusal(
    outcome: { to: string; params: Record<string, string> },
    redirectUri: string,
    state = "host-state",
  ) {
    expect(outcome.to).toBe(redirectUri);
    expect(outcome.params).toEqual({
      error: "invalid_scope",
      error_description: expect.any(String),
      state,
      iss: ISSUER,
    });
    // The description is what tells the client what to ask for instead.
    for (const scope of ["ledger.read", "ledger.write", "ledger.admin"]) {
      expect(outcome.params.error_description).toContain(scope);
    }
  }

  it.each<[string, string | undefined]>([
    ["no scope", undefined],
    ["an empty scope", ""],
    ["only scopes this server does not know", "mcp:tools"],
    ["only offline_access", "offline_access"],
    ["only openid", "openid"],
    ["only identity scopes", "openid offline_access profile email"],
  ])(
    "refuses a third-party request with %s as invalid_scope, before consent",
    async (_case, scope) => {
      const { clientId, redirectUri } = await registerMcpClient();
      const authUrl = authUrlFor(clientId, redirectUri);
      if (scope === undefined) authUrl.searchParams.delete("scope");
      else authUrl.searchParams.set("scope", scope);
      authUrl.searchParams.set("resource", `${ISSUER}/api-gateway/mcp`);
      expectLedgerScopeRefusal(
        await authorizationOutcome(authUrl),
        redirectUri,
      );
    },
  );

  it("refuses a pushed authorization request without a ledger scope the same way", async () => {
    const { clientId, redirectUri } = await registerMcpClient();
    const { codeChallenge } = pkce();
    const res = await fetch(`${ISSUER}/api-gateway/oauth/request`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        response_type: "code",
        scope: "openid offline_access",
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, string>;
    expect(body.error).toBe("invalid_scope");
    expect(body.error_description).toContain("ledger.read");
  });

  it("mints an unpinned grant only with explicit account-wide consent", async () => {
    const { clientId, redirectUri } = await registerMcpClient();

    const { code, verifier } = await driveAuthorizationCode({
      clientId,
      clientAuth: "",
      scope: "openid offline_access ledger.read ledger.write ledger.admin",
      redirectUri,
      loginBody: {
        accountWide: "true",
        scope: "openid offline_access ledger.read ledger.write ledger.admin",
      },
      prompt: "consent",
    });

    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId,
      redirectUri,
    });
    expect(tokenBody.access_token).toBeTruthy();

    const userinfoRes = await fetch(`${ISSUER}/api-gateway/oauth/me`, {
      headers: { authorization: `Bearer ${tokenBody.access_token}` },
    });
    const claims = (await userinfoRes.json()) as Record<string, unknown>;
    // No ":ledgerId" suffix — the accountId is the bare user, which is what
    // leaves the token unconfined.
    expect(claims.sub).toBe(TEST_USER.id);
    const resource = `${ISSUER}/api-gateway/mcp`;
    const refresh = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokenBody.refresh_token as string,
        client_id: clientId,
        resource,
      }),
    });
    expect(refresh.status).toBe(200);
    const refreshed = (await refresh.json()) as { access_token: string };
    expect(decodeJwt(refreshed.access_token).aud).toBe(resource);
    expect(decodeJwt(refreshed.access_token).ledger_id).toBeUndefined();
  });

  it.each<Record<string, string | undefined>>([
    {},
    { accountWide: "false" },
    { accountWide: "true", scope: undefined },
    { accountWide: "true", scope: "openid ledger.write" },
    { ledgerId: "ada/personal", scope: undefined },
    { ledgerId: "ada/personal", scope: "openid ledger.write" },
    { ledgerId: "ada/personal", scope: "openid ledger.read ledger.write" },
    {
      accountWide: "true",
      scope: "openid ledger.read",
      ledgerId: "ada/personal",
    },
  ])("rejects ambiguous or mismatched MCP consent: %j", async (loginBody) => {
    const { clientId, redirectUri } = await registerMcpClient();
    await expect(
      driveAuthorizationCode({
        clientId,
        clientAuth: "",
        scope: "openid ledger.read",
        redirectUri,
        loginBody,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it.each(["pinned MCP", "account-wide MCP", "mobile"] as const)(
    "retains the approved audience when %s refresh omits resource",
    async (kind) => {
      const mobile = kind === "mobile";
      const { clientId, redirectUri } = mobile
        ? { clientId: MOBILE_CLIENT_ID, redirectUri: MOBILE_REDIRECT_URIS[0] }
        : await registerMcpClient();
      const resource = `${ISSUER}${mobile ? "/v1" : "/api-gateway/mcp"}`;
      const scope = "openid offline_access ledger.read ledger.write";
      const loginBody: Record<string, string> | undefined = mobile
        ? undefined
        : kind === "pinned MCP"
          ? { ledgerId: "ada/personal" }
          : { accountWide: "true", scope };
      const authorization = await driveAuthorizationCode({
        clientId,
        clientAuth: "",
        scope,
        redirectUri,
        loginBody,
        prompt: "consent",
        resource,
      });
      const tokens = await exchangeToken({
        ...authorization,
        clientId,
        redirectUri,
        resource,
      });
      let refreshToken = tokens.refresh_token as string;
      // The released Docker Gateway sends no resource in its refresh request.
      // Exercise a second rotation with scope narrowing as well: neither the
      // audience nor the ledger pin may disappear or acquire more authority.
      for (const narrowedScope of [undefined, "openid ledger.read"]) {
        const body = new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          client_id: clientId,
        });
        if (narrowedScope) body.set("scope", narrowedScope);
        const response = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
        });
        expect(response.status).toBe(200);
        const refreshed = (await response.json()) as {
          access_token: string;
          refresh_token: string;
        };
        const claims = decodeJwt(refreshed.access_token);
        expect(claims.aud).toBe(resource);
        expect(claims.ledger_id).toBe(
          kind === "pinned MCP" ? "ada/personal" : undefined,
        );
        expect(String(claims.scope).split(" ").sort()).toEqual(
          (narrowedScope ?? scope).split(" ").sort(),
        );
        const verificationConfig = {
          env: "test",
          oauth: { issuer: ISSUER, jwks: getJwks("test" as AppConfig["env"]) },
        } as AppConfig;
        expect(
          await resolveOidcIdentity(
            refreshed.access_token,
            verificationConfig,
            mobile ? "api" : "mcp",
          ),
        ).toMatchObject({ userId: TEST_USER.id });
        expect(
          await resolveOidcIdentity(
            refreshed.access_token,
            verificationConfig,
            mobile ? "mcp" : "api",
          ),
        ).toBeNull();
        expect(refreshed.refresh_token).toEqual(expect.any(String));
        expect(refreshed.refresh_token).not.toBe(refreshToken);
        refreshToken = refreshed.refresh_token;
      }
    },
  );

  it("uses the MCP resource for authorization, refresh, and discovery", async () => {
    const { clientId, redirectUri } = await registerMcpClient();
    const resource = `${ISSUER}/api-gateway/mcp`;

    const { code, verifier } = await driveAuthorizationCode({
      clientId,
      clientAuth: "",
      scope: "openid offline_access ledger.read ledger.write ledger.admin",
      redirectUri,
      loginBody: { ledgerId: "ada/personal" },
      prompt: "consent",
      resource,
    });
    const tokenBody = await exchangeToken({
      code,
      verifier,
      clientId,
      redirectUri,
      resource,
    });
    expect(tokenBody.refresh_token).toBeTruthy();

    const refresh = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokenBody.refresh_token as string,
        client_id: clientId,
        resource,
      }),
    });
    expect(refresh.status).toBe(200);
    const refreshed = (await refresh.json()) as Record<string, unknown>;
    expect(decodeJwt(refreshed.access_token as string).aud).toBe(resource);
    expect(decodeJwt(refreshed.access_token as string).ledger_id).toBe(
      "ada/personal",
    );

    const metadata = (await (
      await fetch(`${ISSUER}/.well-known/oauth-protected-resource`)
    ).json()) as { resource?: string; scopes_supported?: string[] };
    expect(metadata.resource).toBe(resource);
    // The MCP 401 challenge names this same set (mcp-route-methods.test.ts).
    expect(metadata.scopes_supported).toEqual([
      "openid",
      "offline_access",
      "ledger.read",
      "ledger.write",
      "ledger.admin",
    ]);
  });

  // w41 [14]: the grant kept only the ledger's name, so each refresh pinned
  // whatever repository held that name then. A renamed ledger lost its
  // connector, and a ledger recreated under a deleted one's name was handed
  // to it. Consent now records the repository and every refresh replays it.
  describe("a single-ledger grant stays bound to the repository approved at consent", () => {
    const PINNED = "ada/personal";
    const APPROVED_REPO = 7;
    // What the ledger service reports for each name and repository right now.
    let repoOfName: Map<string, number>;
    let nameOfRepo: Map<number, string>;
    const pins = new MemoryAdapter("LedgerPin");
    const grants = new MemoryAdapter("Grant");
    const database = {
      db: {} as never,
      models: {
        user: { getById: async () => TEST_USER },
        jwt: { verify: async () => null },
        // The Grant row the provider stored, which names the account and
        // client it was issued to.
        oauthGrant: {
          findLive: async (_db: unknown, grantId: string) =>
            grants.find(grantId),
        },
      } as never,
    };

    beforeEach(() => {
      repoOfName = new Map([[PINNED, APPROVED_REPO]]);
      nameOfRepo = new Map([[APPROVED_REPO, PINNED]]);
      configureLedgerPinResolver(
        {
          repoIdOf: async (name) => repoOfName.get(name),
          nameOf: async (repoId) => nameOfRepo.get(repoId),
        },
        EVERY_HOLDER_READS,
      );
    });
    afterEach(() => configureLedgerPinResolver(undefined));

    function rename(repoId: number, to: string): void {
      repoOfName.delete(nameOfRepo.get(repoId)!);
      repoOfName.set(to, repoId);
      nameOfRepo.set(repoId, to);
    }

    function deleteAndRecreate(repoId: number, newRepoId: number): void {
      const name = nameOfRepo.get(repoId)!;
      nameOfRepo.delete(repoId);
      nameOfRepo.set(newRepoId, name);
      repoOfName.set(name, newRepoId);
    }

    /**
     * A host connected as consent leaves it: pinned to `ledger` (repository
     * `repoId`), by default the pinned ledger, or to the whole account.
     */
    async function connect(
      approval: { ledger: string; repoId: number } | { accountWide: true } = {
        ledger: PINNED,
        repoId: APPROVED_REPO,
      },
    ) {
      const scope = "openid offline_access ledger.read";
      if ("ledger" in approval) {
        jest.mocked(assertLedgerAccess).mockResolvedValueOnce({
          permission: "admin",
          ledgerRepoId: approval.repoId,
        });
      }
      const resource = `${ISSUER}/api-gateway/mcp`;
      const { clientId, redirectUri } = await registerMcpClient();
      const authorization = await driveAuthorizationCode({
        clientId,
        clientAuth: "",
        scope,
        redirectUri,
        loginBody:
          "ledger" in approval
            ? { ledgerId: approval.ledger }
            : { accountWide: "true", scope },
        prompt: "consent",
        resource,
      });
      const tokens = await exchangeToken({
        ...authorization,
        clientId,
        redirectUri,
        resource,
      });
      const accessToken = tokens.access_token as string;
      const grantId = decodeJwt(accessToken).grant_id as string;
      expect(grantId).toEqual(expect.any(String));
      let refreshToken = tokens.refresh_token as string;
      return {
        accessToken,
        grantId,
        async revoke(): Promise<void> {
          const response = await fetch(`${ISSUER}/api-gateway/oauth/revoke`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              token: refreshToken,
              token_type_hint: "refresh_token",
              client_id: clientId,
            }),
          });
          expect(response.status).toBe(200);
        },
        /** The token endpoint's answer to this host's refresh. */
        exchangeRefresh(): Promise<Response> {
          return fetch(`${ISSUER}/api-gateway/oauth/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              refresh_token: refreshToken,
              client_id: clientId,
              resource,
            }),
          });
        },
        async refresh(): Promise<string> {
          const response = await this.exchangeRefresh();
          expect(response.status).toBe(200);
          const refreshed = (await response.json()) as {
            access_token: string;
            refresh_token: string;
          };
          refreshToken = refreshed.refresh_token;
          return refreshed.access_token;
        },
      };
    }

    const identityOf = (accessToken: string) =>
      resolveIdentity(
        { headers: { authorization: `Bearer ${accessToken}` } },
        database,
        {
          env: "test",
          oauth: { issuer: ISSUER, jwks: getJwks("test" as AppConfig["env"]) },
        } as AppConfig,
        { oauthResource: "mcp" },
      );

    it("records the approved repository beside the grant at consent", async () => {
      const connection = await connect();
      await expect(pins.find(connection.grantId)).resolves.toMatchObject({
        grantId: connection.grantId,
        accountId: `${TEST_USER.id}:${PINNED}`,
        ledgerRepoId: APPROVED_REPO,
      });
      expect(decodeJwt(connection.accessToken)).toMatchObject({
        ledger_id: PINNED,
        ledger_repo_id: APPROVED_REPO,
      });
      await expect(identityOf(connection.accessToken)).resolves.toMatchObject({
        ledgerScope: PINNED,
        ledgerScopeRepoId: APPROVED_REPO,
      });
    });

    it("keeps working on the renamed ledger after a rename", async () => {
      const connection = await connect();
      rename(APPROVED_REPO, "ada/books");

      const refreshed = await connection.refresh();
      expect(decodeJwt(refreshed).ledger_repo_id).toBe(APPROVED_REPO);
      await expect(identityOf(refreshed)).resolves.toMatchObject({
        ledgerScope: "ada/books",
        ledgerScopeRepoId: APPROVED_REPO,
      });
    });

    it("does not reach a ledger recreated under the deleted one's name", async () => {
      const connection = await connect();
      deleteAndRecreate(APPROVED_REPO, 99);

      const refreshed = await connection.refresh();
      expect(decodeJwt(refreshed).ledger_repo_id).toBe(APPROVED_REPO);
      await expect(identityOf(refreshed)).resolves.toBeUndefined();
      await expect(identityOf(connection.accessToken)).resolves.toBeUndefined();
    });

    it("binds a grant approved before consent recorded a repository once, on its next refresh", async () => {
      const connection = await connect();
      // A grant from before this change has no stored repository.
      await pins.destroy(connection.grantId);

      const first = await connection.refresh();
      expect(decodeJwt(first).ledger_repo_id).toBe(APPROVED_REPO);
      await expect(identityOf(first)).resolves.toMatchObject({
        ledgerScope: PINNED,
      });
      await expect(pins.find(connection.grantId)).resolves.toMatchObject({
        ledgerRepoId: APPROVED_REPO,
      });

      // From then on it is bound like any other: a rename is followed and a
      // recreated name is not.
      rename(APPROVED_REPO, "ada/books");
      await expect(
        identityOf(await connection.refresh()),
      ).resolves.toMatchObject({ ledgerScope: "ada/books" });
      deleteAndRecreate(APPROVED_REPO, 99);
      const afterRecreate = await connection.refresh();
      expect(decodeJwt(afterRecreate).ledger_repo_id).toBe(APPROVED_REPO);
      await expect(identityOf(afterRecreate)).resolves.toBeUndefined();
    });

    it("removes the stored repository when the grant is revoked", async () => {
      const connection = await connect();
      await connection.revoke();
      await expect(grants.find(connection.grantId)).resolves.toBeUndefined();
      await expect(pins.find(connection.grantId)).resolves.toBeUndefined();
    });

    // A grant follows a rename only while its holder can still read the
    // ledger; otherwise a removed collaborator's connector learned each new
    // name. Its token is refused and its refresh told invalid_grant.
    describe("after a rename", () => {
      let readable: boolean;
      const authorize = jest.fn(async () => ({ allowed: readable }));

      beforeEach(() => {
        readable = true;
        authorize.mockClear();
        configureLedgerPinResolver(
          {
            repoIdOf: async (name) => repoOfName.get(name),
            nameOf: async (repoId) => nameOfRepo.get(repoId),
          },
          { authorize } as never,
        );
      });

      it("follows it for a holder who can still read the ledger, asking only once the name differs", async () => {
        const connection = await connect();
        await expect(
          identityOf(await connection.refresh()),
        ).resolves.toMatchObject({ ledgerScope: PINNED });
        expect(authorize).not.toHaveBeenCalled();

        rename(APPROVED_REPO, "ada/books");
        const refreshed = await connection.refresh();
        await expect(identityOf(refreshed)).resolves.toMatchObject({
          ledgerScope: "ada/books",
          ledgerScopeRepoId: APPROVED_REPO,
        });
        expect(authorize).toHaveBeenCalledWith({
          principal: expect.objectContaining({
            userId: TEST_USER.id,
            method: "oauth",
            ledgerScope: "ada/books",
          }),
          action: AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
          resource: "ledger:ada/books",
        });
      });

      it("refuses its token and its refresh once the holder cannot read the ledger", async () => {
        const connection = await connect();
        readable = false;
        // Under the approved name, each request's own check decides.
        await expect(identityOf(connection.accessToken)).resolves.toMatchObject(
          { ledgerScope: PINNED },
        );

        rename(APPROVED_REPO, "ada/books");

        await expect(
          identityOf(connection.accessToken),
        ).resolves.toBeUndefined();
        const response = await connection.exchangeRefresh();
        expect(response.status).toBe(400);
        const body = await response.text();
        expect(JSON.parse(body)).toMatchObject({ error: "invalid_grant" });
        expect(body).not.toContain("ada/books");
        // Refused, not revoked: the refusal lasts while the holder cannot
        // read the ledger. Removal through the API revokes the grant itself.
        await expect(grants.find(connection.grantId)).resolves.toBeDefined();
      });
    });

    // w41 w1/m3/010: once the approved ledger is deleted, a refresh used to
    // succeed with a token every call then refused. Deleting a ledger now
    // revokes the grants pinned to it, so the host is told invalid_grant and
    // asks the user to connect again; no other grant is touched.
    describe("when the pinned ledger is deleted", () => {
      const OTHER = "ada/books";
      const OTHER_REPO = 8;

      beforeEach(() => {
        repoOfName.set(OTHER, OTHER_REPO);
        nameOfRepo.set(OTHER_REPO, OTHER);
      });

      /**
       * What deleting a ledger does to the provider's rows: each grant whose
       * stored pin names the repository, or with no stored pin whose account
       * names the ledger, goes, with every row issued under it
       * (`OauthGrantPostgresModel.revokePinnedToLedger`, whose statement its
       * integration test runs against Postgres). The in-memory store cannot
       * be searched, so the grants to check are passed in.
       */
      async function revokeGrantsPinnedTo(
        repoId: number,
        ledgerId: string,
        grantIds: string[],
      ) {
        for (const grantId of grantIds) {
          const pin = await pins.find(grantId);
          const accountId = (await grants.find(grantId))?.accountId as string;
          const pinned = pin
            ? pin.ledgerRepoId === repoId
            : ledgerIdOf(accountId).toLowerCase() === ledgerId.toLowerCase();
          if (!pinned) continue;
          await grants.destroy(grantId);
          for (const model of [
            "AccessToken",
            "AuthorizationCode",
            "RefreshToken",
            "LedgerPin",
          ]) {
            await new MemoryAdapter(model).revokeByGrantId(grantId);
          }
        }
      }

      function deleteLedger(repoId: number): void {
        repoOfName.delete(nameOfRepo.get(repoId)!);
        nameOfRepo.delete(repoId);
      }

      it("refuses the next refresh with invalid_grant, and leaves other grants working", async () => {
        const pinned = await connect();
        const pinnedAgain = await connect();
        // Approved before consent recorded a repository and unused since: its
        // next refresh would bind to whatever then holds the name.
        const unbound = await connect();
        await pins.destroy(unbound.grantId);
        const otherLedger = await connect({
          ledger: OTHER,
          repoId: OTHER_REPO,
        });
        const accountWide = await connect({ accountWide: true });
        await expect(pins.find(accountWide.grantId)).resolves.toBeUndefined();

        deleteLedger(APPROVED_REPO);
        await revokeGrantsPinnedTo(
          APPROVED_REPO,
          PINNED,
          [pinned, pinnedAgain, unbound, otherLedger, accountWide].map(
            ({ grantId }) => grantId,
          ),
        );
        // The owner creates a ledger under the deleted one's name.
        repoOfName.set(PINNED, 99);
        nameOfRepo.set(99, PINNED);

        for (const connection of [pinned, pinnedAgain, unbound]) {
          const refused = await connection.exchangeRefresh();
          expect(refused.status).toBe(400);
          expect((await refused.json()) as object).toMatchObject({
            error: "invalid_grant",
          });
          await expect(
            identityOf(connection.accessToken),
          ).resolves.toBeUndefined();
          await expect(pins.find(connection.grantId)).resolves.toBeUndefined();
        }

        await expect(
          identityOf(await otherLedger.refresh()),
        ).resolves.toMatchObject({
          ledgerScope: OTHER,
          ledgerScopeRepoId: OTHER_REPO,
        });
        await expect(pins.find(otherLedger.grantId)).resolves.toMatchObject({
          ledgerRepoId: OTHER_REPO,
        });
        const accountWideToken = await accountWide.refresh();
        expect(decodeJwt(accountWideToken).ledger_id).toBeUndefined();
        await expect(identityOf(accountWideToken)).resolves.toMatchObject({
          userId: TEST_USER.id,
        });
      });

      // w41 w1/m3/014: deleting an account removes every ledger it owns, but
      // only the account's own grants were revoked; a collaborator's grant
      // pinned to one of those ledgers kept refreshing. It now goes too.
      it("refuses a collaborator's refresh once the ledger's owner deletes the account", async () => {
        const SHARED = "grace/household";
        const SHARED_REPO = 21;
        repoOfName.set(SHARED, SHARED_REPO);
        nameOfRepo.set(SHARED_REPO, SHARED);
        // The test user collaborates on Grace's ledger and owns PINNED.
        const collaborator = await connect({
          ledger: SHARED,
          repoId: SHARED_REPO,
        });
        const ownLedger = await connect();
        const grantIds = [collaborator.grantId, ownLedger.grantId];

        const ledgersOf = (owner: string) =>
          [...repoOfName].filter(([name]) => name.startsWith(`${owner}/`));
        const nothing = {
          findByUserId: async () => [],
          getByUserId: async () => [],
          deleteByUserId: async () => undefined,
          releaseByUserId: async () => undefined,
        };
        const accounts = new AccountService(
          {
            user: {
              getById: async () => ({
                id: "user_grace",
                ledger_username: "grace",
              }),
              getByIdForUpdate: async () => null,
              deleteByUserId: nothing.deleteByUserId,
            },
            oauthGrant: {
              revokeAllForUser: async () => undefined,
              revokePinnedToLedger: (
                _db: unknown,
                repoId: number,
                ledgerId: string,
              ) => revokeGrantsPinnedTo(repoId, ledgerId, grantIds),
            },
            paidCustomer: nothing,
            plaidItem: nothing,
            jwt: nothing,
            apiKey: nothing,
            oidcIdentity: nothing,
            storeSubscription: nothing,
            billingIdentity: nothing,
            emailToken: nothing,
            magicLinkToken: nothing,
          } as never,
          {
            transaction: async (run: (tx: unknown) => Promise<void>) => run({}),
          } as never,
          {} as never,
          {
            getAdminClient: () => ({
              ledgers: {
                listUserLedgers: async (owner: string) => ({
                  data: {
                    success: true,
                    data: ledgersOf(owner).map(([full_name, id]) => ({
                      id,
                      full_name,
                    })),
                  },
                }),
              },
              // The purge takes every ledger the user owns.
              admin: {
                deleteUser: async (owner: string) => {
                  for (const [, repoId] of ledgersOf(owner))
                    deleteLedger(repoId);
                },
              },
            }),
          } as never,
          {} as never,
          { authorizeOrThrow: async () => ({ allowed: true }) } as never,
          { cancelGooglePlayRenewals: async () => undefined } as never,
        );

        await expect(
          accounts.deleteAccount({
            userId: "user_grace",
            method: "session",
            scopes: new Set(),
          }),
        ).resolves.toBe(true);

        const refused = await collaborator.exchangeRefresh();
        expect(refused.status).toBe(400);
        expect((await refused.json()) as object).toMatchObject({
          error: "invalid_grant",
        });
        await expect(pins.find(collaborator.grantId)).resolves.toBeUndefined();
        await expect(
          identityOf(await ownLedger.refresh()),
        ).resolves.toMatchObject({
          ledgerScope: PINNED,
          ledgerScopeRepoId: APPROVED_REPO,
        });
      });
    });
  });

  // w31-routine/443: oidc-provider turns DPoP on by default, but no resource
  // here verifies a binding (RFC 9449 §7). A bound token then passed as a
  // plain bearer, and a client that followed the RFC was refused. The
  // provider must issue bearers only, whatever the client sends.
  describe("DPoP is off: every token is a plain bearer", () => {
    const tokenUrl = () => `${ISSUER}/api-gateway/oauth/token`;

    /** One client key, signing a fresh RFC 9449 proof for each token request. */
    async function dpopProver(): Promise<() => Promise<string>> {
      const { privateKey, publicKey } = await generateKeyPair("ES256");
      const jwk = await exportJWK(publicKey);
      return () =>
        new SignJWT({ htm: "POST", htu: tokenUrl(), jti: crypto.randomUUID() })
          .setProtectedHeader({ alg: "ES256", typ: "dpop+jwt", jwk })
          .setIssuedAt()
          .sign(privateKey);
    }

    function expectPlainBearer(body: Record<string, unknown>, aud: string) {
      expect(body.token_type).toBe("Bearer");
      const claims = decodeJwt(body.access_token as string);
      expect(claims.aud).toBe(aud);
      expect(claims.cnf).toBeUndefined();
    }

    async function refreshWithProof(opts: {
      clientId: string;
      refreshToken: string;
      resource: string;
      proof: string;
    }): Promise<Record<string, unknown>> {
      const res = await fetch(tokenUrl(), {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          dpop: opts.proof,
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: opts.refreshToken,
          client_id: opts.clientId,
          resource: opts.resource,
        }),
      });
      const body = (await res.json()) as Record<string, unknown>;
      expect({ status: res.status, error: body.error }).toEqual({
        status: 200,
        error: undefined,
      });
      return body;
    }

    it("discovery advertises no DPoP signing algorithms", async () => {
      const authorizationServer = (await (
        await fetch(`${ISSUER}/.well-known/oauth-authorization-server`)
      ).json()) as Record<string, unknown>;
      expect(authorizationServer).not.toHaveProperty(
        "dpop_signing_alg_values_supported",
      );
      const protectedResource = (await (
        await fetch(`${ISSUER}/.well-known/oauth-protected-resource`)
      ).json()) as Record<string, unknown>;
      expect(protectedResource.bearer_methods_supported).toEqual(["header"]);
    });

    it("a DCR host on the MCP resource gets a bearer at sign-in and on refresh, despite a proof", async () => {
      const resource = `${ISSUER}/api-gateway/mcp`;
      const redirectUri = "https://dpop-host.example.test/callback";
      // A host may also ask for bound tokens at registration; that request
      // is ignored, not refused, so the host still connects.
      const reg = await registerHost([redirectUri], {
        client_name: "dpop-host",
        dpop_bound_access_tokens: true,
      });
      expect(reg.status).toBe(201);
      const clientId = reg.clientId!;
      const prove = await dpopProver();
      const scope = "openid offline_access ledger.read";

      const { code, verifier } = await driveAuthorizationCode({
        clientId,
        clientAuth: "",
        scope,
        redirectUri,
        loginBody: { accountWide: "true", scope },
        prompt: "consent",
        resource,
      });
      const tokens = await exchangeToken({
        code,
        verifier,
        clientId,
        redirectUri,
        resource,
        dpop: await prove(),
      });
      expectPlainBearer(tokens, resource);
      expect(tokens.refresh_token).toEqual(expect.any(String));

      const refreshed = await refreshWithProof({
        clientId,
        refreshToken: tokens.refresh_token as string,
        resource,
        proof: await prove(),
      });
      expectPlainBearer(refreshed, resource);
    });

    it("the native app on the API resource gets a bearer at sign-in and on refresh, despite a proof", async () => {
      const resource = `${ISSUER}/v1`;
      const redirectUri = MOBILE_REDIRECT_URIS[0];
      const prove = await dpopProver();

      const { code, verifier } = await driveAuthorizationCode({
        clientId: MOBILE_CLIENT_ID,
        clientAuth: "",
        scope: "openid offline_access ledger.read",
        redirectUri,
        prompt: "consent",
        resource,
      });
      const tokens = await exchangeToken({
        code,
        verifier,
        clientId: MOBILE_CLIENT_ID,
        redirectUri,
        resource,
        dpop: await prove(),
      });
      expectPlainBearer(tokens, resource);

      const refreshed = await refreshWithProof({
        clientId: MOBILE_CLIENT_ID,
        refreshToken: tokens.refresh_token as string,
        resource,
        proof: await prove(),
      });
      expectPlainBearer(refreshed, resource);
    });
  });

  // ADR 019 D5. Hermes Agent (MCP Python SDK) asks for offline_access without
  // prompt=consent. oidc-provider would drop the scope and issue no refresh
  // token, signing the host out when its first access token expires.
  it("keeps offline_access for a third-party host that sends no prompt, so it can refresh", async () => {
    const { clientId, refreshToken } = await connectThirdParty(null);
    expect(refreshToken).toBeTruthy();
    expect((await refresh(clientId, refreshToken)).status).toBe(200);
  });

  it.each<[boolean, string, boolean]>([
    [true, "ledger.read ledger.write", false],
    [false, "offline_access ledger.read ledger.write", true],
    [false, "openid offline_access ledger.read ledger.write", true],
    [true, "offline_access ledger.read ledger.write", true],
    [true, "openid offline_access ledger.read ledger.write", true],
  ])(
    "completes same-client MCP scope upgrade (reuse browser session: %s, scopes: %s)",
    async (reuseBrowserSession, scope, expectsRefresh) => {
      const { clientId, redirectUri } = await registerMcpClient();
      const resource = `${ISSUER}/api-gateway/mcp`;
      const cookieJar = new CookieJar();
      const minimal = await driveAuthorizationCode({
        clientId,
        clientAuth: "",
        scope: "ledger.read ledger.write",
        redirectUri,
        resource,
        loginBody: { ledgerId: "ada/personal" },
        cookieJar,
      });
      const minimalTokens = await exchangeToken({
        ...minimal,
        clientId,
        redirectUri,
        resource,
      });
      expect(minimalTokens.access_token).toEqual(expect.any(String));
      expect(minimalTokens.refresh_token).toBeUndefined();
      expect(cookieJar.header()).toContain("_session=");

      const upgraded = await driveAuthorizationCode({
        clientId,
        clientAuth: "",
        scope,
        redirectUri,
        resource,
        loginBody: { ledgerId: "ada/personal" },
        cookieJar: reuseBrowserSession ? cookieJar : new CookieJar(),
      });
      const upgradedTokens = await exchangeToken({
        ...upgraded,
        clientId,
        redirectUri,
        resource,
      });
      expect(upgradedTokens.access_token).toEqual(expect.any(String));
      const claims = decodeJwt(upgradedTokens.access_token as string);
      expect(claims.ledger_id).toBe("ada/personal");
      expect(String(claims.scope).split(" ")).toEqual(
        expect.arrayContaining(["ledger.read", "ledger.write"]),
      );
      if (expectsRefresh) {
        expect(upgradedTokens.refresh_token).toEqual(expect.any(String));
        expect(
          (await refresh(clientId, upgradedTokens.refresh_token as string))
            .status,
        ).toBe(200);
      } else {
        expect(upgradedTokens.refresh_token).toBeUndefined();
      }
    },
  );

  it("leaves a silent prompt=none request silent rather than forcing consent", async () => {
    const { clientId, redirectUri } = await registerMcpClient();
    const authUrl = authUrlFor(
      clientId,
      redirectUri,
      "openid offline_access ledger.read",
    );
    authUrl.searchParams.set("prompt", "none");
    const res = await fetch(authUrl, { redirect: "manual" });
    const location = new URL(res.headers.get("location")!);
    expect(location.origin + location.pathname).toBe(redirectUri);
    expect(location.searchParams.get("error")).toBe("login_required");
  });

  // ── Fixed agent client ids (ADR 019 D6) ──────────────────────────────────

  /** Consent, code exchange and one refresh, all bound to the MCP resource. */
  async function expectSignInAndRefresh(clientId: string, redirectUri: string) {
    const resource = `${ISSUER}/api-gateway/mcp`;
    const { code, verifier } = await driveAuthorizationCode({
      clientId,
      clientAuth: "",
      scope: "openid offline_access ledger.read",
      redirectUri,
      resource,
      loginBody: { ledgerId: "ada/personal" },
    });
    const tokens = await exchangeToken({
      code,
      verifier,
      clientId,
      redirectUri,
      resource,
    });
    expect(decodeJwt(tokens.access_token as string)).toMatchObject({
      aud: resource,
      ledger_id: "ada/personal",
    });
    const refreshed = await refresh(clientId, tokens.refresh_token as string);
    expect(refreshed.status).toBe(200);
  }

  describe("fixed agent client ids", () => {
    it.each([
      ["claude", "Claude", "http://localhost:51999/callback"],
      ["claude", "Claude", "http://127.0.0.1:3118/callback"],
      ["claude", "Claude", "https://claude.ai/api/mcp/auth_callback"],
      ["codex", "Codex", "http://127.0.0.1:53211/callback"],
      ["codex", "Codex", "http://localhost:53211/callback"],
      ["cursor", "Cursor", "http://localhost:8787/callback"],
      ["cursor", "Cursor", "http://localhost:51999/callback"],
      ["cursor", "Cursor", "https://www.cursor.com/agents/mcp/oauth/callback"],
      ["cursor", "Cursor", "cursor://anysphere.cursor-mcp/oauth/callback"],
      ["pi", "Pi", "http://localhost:19876/callback"],
      ["pi", "Pi", "http://127.0.0.1:19876/callback"],
      ["cline", "Cline", "http://127.0.0.1:1456/mcp/oauth/callback"],
      ["cline", "Cline", "http://localhost:1458/mcp/oauth/callback"],
    ])(
      "%s reaches consent as %s from %s",
      async (clientId, name, redirectUri) => {
        expect(await authorizeHost(clientId, redirectUri)).toEqual({
          status: 303,
          path: "/oauth/consent",
        });
        expect(await interactionFor(clientId, redirectUri)).toMatchObject({
          client: clientId,
          client_name: name,
          client_id_host: null,
          redirect_uri: redirectUri,
        });
      },
    );

    it.each(OAUTH_CONFIG.agentClients.map((agent) => agent.clientId))(
      "%s is refused a redirect it does not list",
      async (clientId) => {
        const res = await fetch(
          authUrlFor(clientId, "https://attacker.example.test/callback"),
          { redirect: "manual" },
        );
        expect(res.status).toBe(400);
        expect(res.headers.get("location")).toBeNull();
        expect(await res.text()).toContain("invalid_redirect_uri");
      },
    );

    it("signs in with no secret, on the MCP resource, and refreshes", async () => {
      await expectSignInAndRefresh("cursor", "http://localhost:8787/callback");
    });

    it("asks for consent again in a browser that already approved", async () => {
      const cookieJar = new CookieJar();
      const signIn = {
        clientId: "claude",
        clientAuth: "",
        scope: "openid ledger.read",
        redirectUri: "http://localhost:51999/callback",
        loginBody: { ledgerId: "ada/personal" },
        cookieJar,
      };
      await driveAuthorizationCode(signIn);
      expect(cookieJar.header()).toContain("_session=");
      // Expects the consent page before it returns a second code.
      await driveAuthorizationCode(signIn);
    });

    it("lasts as long as any third-party connection", () => {
      const lifetimes = oauthLifetimes();
      for (const { clientId } of OAUTH_CONFIG.agentClients) {
        expect(lifetimes.refreshToken(clientId)).toBe(45 * DAY_SECONDS);
        expect(lifetimes.grant(clientId, 0, 360 * DAY_SECONDS)).toBe(
          5 * DAY_SECONDS,
        );
      }
    });
  });

  // ── CIMD (ADR 019 D6) ─────────────────────────────────────────────────────

  it("advertises client ID metadata documents alongside dynamic registration", async () => {
    const body = (await (
      await fetch(`${ISSUER}/.well-known/oauth-authorization-server`)
    ).json()) as Record<string, unknown>;
    expect(body.client_id_metadata_document_supported).toBe(true);
    // Claude uses CIMD only when `none` is also accepted; DCR hosts still need registration.
    expect(body.token_endpoint_auth_methods_supported).toContain("none");
    expect(body.registration_endpoint).toBeTruthy();
  });

  // Hosts' metadata documents as published (fetched 2026-12-23), without the
  // fields oidc-provider ignores. oidc-provider fetches them through its configurable `fetch`,
  // which defaults to the global one; tests answer these URLs locally and pass
  // every other request through, so nothing reaches the network.
  const CIMD_DOCUMENTS: Record<string, Record<string, unknown>> = {
    "https://claude.ai/oauth/claude-code-client-metadata": {
      client_id: "https://claude.ai/oauth/claude-code-client-metadata",
      client_name: "Claude Code",
      client_uri: "https://claude.ai",
      redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      application_type: "native",
      token_endpoint_auth_method: "none",
    },
    // claude.ai, Desktop and mobile.
    "https://claude.ai/oauth/mcp-oauth-client-metadata": {
      client_id: "https://claude.ai/oauth/mcp-oauth-client-metadata",
      client_name: "Claude",
      client_uri: "https://claude.ai",
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
      grant_types: [
        "authorization_code",
        "refresh_token",
        "urn:ietf:params:oauth:grant-type:jwt-bearer",
      ],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    // The one Claude may choose because discovery lists `private_key_jwt`.
    "https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client": {
      client_id:
        "https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client",
      client_name: "Claude",
      client_uri: "https://claude.ai",
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
      grant_types: [
        "authorization_code",
        "refresh_token",
        "urn:ietf:params:oauth:grant-type:jwt-bearer",
      ],
      response_types: ["code"],
      token_endpoint_auth_method: "private_key_jwt",
      token_endpoint_auth_signing_alg: "ES256",
      jwks_uri: "https://claude.ai/v1/mcp/jwks",
    },
    // VS Code added the device grant, which this server does not offer (fetched
    // 2026-12-27). It must not stop the sign-in.
    "https://insiders.vscode.dev/oauth/client-metadata.json": {
      client_id: "https://insiders.vscode.dev/oauth/client-metadata.json",
      client_name: "Visual Studio Code",
      application_type: "native",
      redirect_uris: [
        "http://127.0.0.1:33418/",
        "https://insiders.vscode.dev/redirect",
      ],
      grant_types: [
        "authorization_code",
        "refresh_token",
        "urn:ietf:params:oauth:grant-type:device_code",
      ],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    "https://vscode.dev/oauth/client-metadata.json": {
      client_id: "https://vscode.dev/oauth/client-metadata.json",
      client_name: "Visual Studio Code",
      application_type: "native",
      redirect_uris: ["http://127.0.0.1:33418/", "https://vscode.dev/redirect"],
      grant_types: [
        "authorization_code",
        "refresh_token",
        "urn:ietf:params:oauth:grant-type:device_code",
      ],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    // Hermes Agent v0.22.2 presents this by default (fetched 2026-10-16).
    "https://nousresearch.github.io/hermes-agent/docs/oauth/client-metadata.json":
      {
        client_id:
          "https://nousresearch.github.io/hermes-agent/docs/oauth/client-metadata.json",
        client_name: "Hermes Agent",
        client_uri: "https://hermes-agent.nousresearch.com",
        logo_uri:
          "https://nousresearch.github.io/hermes-agent/docs/img/logo.png",
        application_type: "native",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        redirect_uris: [27890, 27891, 27892, 27893, 27894].flatMap((port) => [
          `http://127.0.0.1:${port}/callback`,
          `http://localhost:${port}/callback`,
        ]),
      },
    "https://chatgpt.com/oauth/client.json": {
      client_id: "https://chatgpt.com/oauth/client.json",
      client_name: "ChatGPT",
      client_uri: "https://chatgpt.com/",
      redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
      grant_types: [
        "authorization_code",
        "refresh_token",
        "urn:ietf:params:oauth:grant-type:jwt-bearer",
      ],
      response_types: ["code"],
      token_endpoint_auth_method: "private_key_jwt",
      token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
      token_endpoint_auth_signing_alg: "RS256",
      jwks_uri: "https://chatgpt.com/oauth/jwks.json",
    },
    "https://chatgpt.com/oauth/codex/client.json": {
      client_id: "https://chatgpt.com/oauth/codex/client.json",
      client_name: "Codex",
      client_uri: "https://chatgpt.com/codex",
      application_type: "native",
      redirect_uris: ["http://127.0.0.1/callback", "http://localhost/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      token_endpoint_auth_methods_supported: ["none"],
    },
    "https://cursor.com/oauth/mcp-client.json": {
      client_id: "https://cursor.com/oauth/mcp-client.json",
      client_name: "Cursor",
      client_uri: "https://cursor.com",
      redirect_uris: [
        "https://www.cursor.com/agents/mcp/oauth/callback",
        "https://www.cursor.com/bot/mcp/oauth/callback",
        "https://grok.com/connectors-oauth-exchange-code/",
        "http://localhost:8787/callback",
        "http://127.0.0.1:8787/callback",
      ],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    "https://app.lobehub.com/oauth/connector/client-metadata.json": {
      client_id: "https://app.lobehub.com/oauth/connector/client-metadata.json",
      client_name: "LobeHub",
      client_uri: "https://app.lobehub.com/",
      redirect_uris: ["https://app.lobehub.com/oauth/connector/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    "https://glama.ai/mcp/inspector/oauth/client-metadata.json": {
      client_id: "https://glama.ai/mcp/inspector/oauth/client-metadata.json",
      client_name: "Glama MCP Inspector",
      client_uri: "https://glama.ai/mcp/inspector",
      redirect_uris: ["https://glama.ai/mcp/inspector/oauth/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    "https://glama.ai/api/app/mcp/oauth/client-metadata.json": {
      client_id: "https://glama.ai/api/app/mcp/oauth/client-metadata.json",
      client_name: "Glama",
      client_uri: "https://glama.ai/",
      redirect_uris: ["https://glama.ai/api/app/mcp/oauth/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    [OPENCLAW_CLIENT_METADATA.client_id]: OPENCLAW_CLIENT_METADATA,
    "https://muse.ai/oauth/client.json": {
      client_id: "https://muse.ai/oauth/client.json",
      client_name: "Muse",
      client_uri: "https://muse.ai/",
      redirect_uris: ["https://muse.ai/api/hatch/oauth/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    "https://grok.com/oauth/mcp-client.json": {
      client_id: "https://grok.com/oauth/mcp-client.json",
      client_name: "Grok",
      client_uri: "https://grok.com",
      redirect_uris: [
        "https://grok.com/connectors-oauth-exchange-code/",
        "https://console.x.ai/connectors-oauth-exchange-code/",
        "http://localhost:8787/callback",
        "http://127.0.0.1:8787/callback",
      ],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    "https://www.perplexity.ai/.well-known/mcp-client.json": {
      client_id: "https://www.perplexity.ai/.well-known/mcp-client.json",
      client_name: "Perplexity",
      client_uri: "https://www.perplexity.ai",
      redirect_uris: ["www.", "enterprise.", "staging.", "testing."].flatMap(
        (sub) =>
          ["ai", "com"].map(
            (tld) =>
              `https://${sub}perplexity.${tld}/rest/connections/oauth_callback`,
          ),
      ),
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    "https://zed.dev/oauth/client-metadata.json": {
      client_id: "https://zed.dev/oauth/client-metadata.json",
      client_name: "Zed",
      client_uri: "https://zed.dev",
      redirect_uris: ["http://127.0.0.1/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    "https://opencode.ai/oauth/opencode/client.json": {
      client_id: "https://opencode.ai/oauth/opencode/client.json",
      client_name: "opencode",
      client_uri: "https://opencode.ai",
      logo_uri: "https://opencode.ai/web-app-manifest-512x512.png",
      application_type: "native",
      redirect_uris: [
        "http://127.0.0.1/callback",
        "http://localhost/callback",
        "http://127.0.0.1/mcp/oauth/callback",
      ],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      token_endpoint_auth_methods_supported: ["none"],
    },
    "https://goose-docs.ai/oauth/client-metadata.json": {
      client_id: "https://goose-docs.ai/oauth/client-metadata.json",
      client_name: "goose",
      logo_uri: "https://goose-docs.ai/img/logo_light.png",
      redirect_uris: [
        "http://127.0.0.1/oauth_callback",
        "http://[::1]/oauth_callback",
      ],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      code_challenge_methods_supported: ["S256"],
    },
  };

  describe("CIMD hosts reach consent without registering", () => {
    const realFetch = globalThis.fetch;
    let served: Record<string, () => Response>;

    beforeEach(() => {
      served = Object.fromEntries(
        Object.entries(CIMD_DOCUMENTS).map(([url, doc]) => [
          url,
          () => Response.json(doc),
        ]),
      );
      jest
        .spyOn(globalThis, "fetch")
        .mockImplementation(
          (input: string | URL | Request, init?: RequestInit) => {
            const url = input instanceof Request ? input.url : String(input);
            const serve = served[url];
            return serve ? Promise.resolve(serve()) : realFetch(input, init);
          },
        );
    });
    afterEach(() => jest.restoreAllMocks());

    /** A refused metadata document is an OAuth error page, never a 500 or a consent page. */
    async function expectRefused(
      clientId: string,
      redirectUri: string,
      error: "invalid_client" | "invalid_redirect_uri",
    ) {
      const res = await fetch(authUrlFor(clientId, redirectUri), {
        redirect: "manual",
      });
      expect(res.status).toBe(400);
      expect(res.headers.get("location")).toBeNull();
      expect(await res.text()).toContain(error);
    }

    it.each<
      [
        string,
        string,
        string,
        "invalid_client" | "invalid_redirect_uri",
        (() => Response) | undefined,
      ]
    >([
      [
        "a client whose metadata document cannot be fetched",
        "https://claude.ai/oauth/gone-client-metadata",
        "https://claude.ai/api/mcp/auth_callback",
        "invalid_client",
        () => new Response("not found", { status: 404 }),
      ],
      [
        "a document that names a different client_id",
        "https://vscode.dev/oauth/another-client-metadata.json",
        "http://localhost:51999/callback",
        "invalid_client",
        () =>
          Response.json(
            CIMD_DOCUMENTS[
              "https://claude.ai/oauth/claude-code-client-metadata"
            ],
          ),
      ],
      [
        "a redirect the document does not list",
        "https://chatgpt.com/oauth/client.json",
        "https://attacker.example.test/callback",
        "invalid_redirect_uri",
        undefined,
      ],
    ])("refuses %s", async (_case, clientId, redirectUri, error, serve) => {
      if (serve) served[clientId] = serve;
      await expectRefused(clientId, redirectUri, error);
    });

    // Each would be served if it were fetched, so a refusal is the allowlist's.
    it.each([
      ["another publisher", "https://agent.example.test/oauth/client.json"],
      ["a special-use address", "https://127.0.0.1/oauth/client-metadata.json"],
      [
        "another page on Hermes Agent's host",
        "https://someone.github.io/hermes-agent/docs/oauth/client-metadata.json",
      ],
      [
        "another path on a host listed by exact URL",
        "https://nousresearch.github.io/other/client-metadata.json",
      ],
      [
        "a listed URL with a query",
        "https://muse.ai/oauth/client.json?redirect=1",
      ],
      [
        "a subdomain of a listed host",
        "https://pages.claude.ai/oauth/client.json",
      ],
      [
        "a listed host as a prefix",
        "https://claude.ai.example.test/oauth/client.json",
      ],
      [
        "a listed host on another port",
        "https://claude.ai:8443/oauth/claude-code-client-metadata",
      ],
    ])(
      "refuses a document from %s without requesting it",
      async (_case, clientId) => {
        const redirectUri = "http://localhost:51999/callback";
        const serve = jest.fn(() =>
          Response.json({
            client_id: clientId,
            client_name: "Unreviewed",
            redirect_uris: [redirectUri],
            grant_types: ["authorization_code"],
            response_types: ["code"],
            token_endpoint_auth_method: "none",
          }),
        );
        served[clientId] = serve;
        await expectRefused(clientId, redirectUri, "invalid_client");
        expect(serve).not.toHaveBeenCalled();
      },
    );

    it.each([
      [
        "Claude Code",
        "https://claude.ai/oauth/claude-code-client-metadata",
        "http://localhost:51999/callback",
        "claude.ai",
        true,
      ],
      [
        "VS Code (preferred port)",
        "https://vscode.dev/oauth/client-metadata.json",
        "http://127.0.0.1:33418/",
        "vscode.dev",
        false,
      ],
      [
        "VS Code (fallback port)",
        "https://vscode.dev/oauth/client-metadata.json",
        "http://127.0.0.1:50123/",
        "vscode.dev",
        false,
      ],
      [
        "VS Code Insiders (fallback port)",
        "https://insiders.vscode.dev/oauth/client-metadata.json",
        "http://127.0.0.1:50123/",
        "insiders.vscode.dev",
        false,
      ],
      [
        "Claude (claude.ai, Desktop, mobile)",
        "https://claude.ai/oauth/mcp-oauth-client-metadata",
        "https://claude.ai/api/mcp/auth_callback",
        "claude.ai",
        false,
      ],
      [
        "Claude (confidential client)",
        "https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client",
        "https://claude.ai/api/mcp/auth_callback",
        "claude.ai",
        false,
      ],
      [
        "ChatGPT",
        "https://chatgpt.com/oauth/client.json",
        "https://chatgpt.com/connector_platform_oauth_redirect",
        "chatgpt.com",
        false,
      ],
      [
        "Codex",
        "https://chatgpt.com/oauth/codex/client.json",
        "http://127.0.0.1:53211/callback",
        "chatgpt.com",
        true,
      ],
      [
        "Cursor (desktop) and Grok Build (terminal, 2.x)",
        "https://cursor.com/oauth/mcp-client.json",
        "http://localhost:8787/callback",
        "cursor.com",
        false,
      ],
      [
        "LobeHub",
        "https://app.lobehub.com/oauth/connector/client-metadata.json",
        "https://app.lobehub.com/oauth/connector/callback",
        "app.lobehub.com",
        false,
      ],
      [
        "Glama (Inspector)",
        "https://glama.ai/mcp/inspector/oauth/client-metadata.json",
        "https://glama.ai/mcp/inspector/oauth/callback",
        "glama.ai",
        false,
      ],
      [
        "Glama (chat)",
        "https://glama.ai/api/app/mcp/oauth/client-metadata.json",
        "https://glama.ai/api/app/mcp/oauth/callback",
        "glama.ai",
        false,
      ],
      [
        "OpenClaw (CLI login)",
        "https://beancount.io/.well-known/openclaw-client-metadata.json",
        "http://127.0.0.1:8989/oauth/callback",
        "beancount.io",
        true,
      ],
      [
        "OpenClaw (CLI login, another port)",
        "https://beancount.io/.well-known/openclaw-client-metadata.json",
        "http://localhost:9191/oauth/callback",
        "beancount.io",
        true,
      ],
      [
        "Muse",
        "https://muse.ai/oauth/client.json",
        "https://muse.ai/api/hatch/oauth/callback",
        "muse.ai",
        false,
      ],
      [
        "Grok",
        "https://grok.com/oauth/mcp-client.json",
        "https://grok.com/connectors-oauth-exchange-code/",
        "grok.com",
        false,
      ],
      [
        "Grok Build (terminal, 1.x)",
        "https://grok.com/oauth/mcp-client.json",
        "http://127.0.0.1:8787/callback",
        "grok.com",
        false,
      ],
      [
        "Perplexity",
        "https://www.perplexity.ai/.well-known/mcp-client.json",
        "https://www.perplexity.ai/rest/connections/oauth_callback",
        "www.perplexity.ai",
        false,
      ],
      [
        "Zed (any loopback port)",
        "https://zed.dev/oauth/client-metadata.json",
        "http://127.0.0.1:50123/callback",
        "zed.dev",
        true,
      ],
      [
        "opencode (any loopback port)",
        "https://opencode.ai/oauth/opencode/client.json",
        "http://127.0.0.1:50124/callback",
        "opencode.ai",
        true,
      ],
      [
        "opencode (the callback of older versions)",
        "https://opencode.ai/oauth/opencode/client.json",
        "http://127.0.0.1:19876/mcp/oauth/callback",
        "opencode.ai",
        true,
      ],
      [
        "goose (any loopback port)",
        "https://goose-docs.ai/oauth/client-metadata.json",
        "http://127.0.0.1:50125/oauth_callback",
        "goose-docs.ai",
        true,
      ],
      [
        "Hermes Agent (a pinned port past the first)",
        "https://nousresearch.github.io/hermes-agent/docs/oauth/client-metadata.json",
        "http://localhost:27892/callback",
        "nousresearch.github.io",
        true,
      ],
    ])(
      "%s reaches consent naming its vouching domain",
      async (_host, clientId, redirectUri, vouchedBy, loopbackOnly) => {
        const auth = await authorizeHost(clientId, redirectUri);
        expect(auth).toEqual({ status: 303, path: "/oauth/consent" });
        const details = await interactionFor(clientId, redirectUri);
        expect(details).toMatchObject({
          client: clientId,
          redirect_uri: redirectUri,
          client_name: (CIMD_DOCUMENTS[clientId] as { client_name: string })
            .client_name,
          client_id_host: vouchedBy,
          loopback_only: loopbackOnly,
        });
        // Identified by URL, not registered: no row in the client store.
        expect(
          await new MemoryAdapter("Client").find(clientId),
        ).toBeUndefined();
      },
    );

    it.each([
      [
        "Claude Code",
        "https://claude.ai/oauth/claude-code-client-metadata",
        "http://localhost:51999/callback",
      ],
      [
        "claude.ai",
        "https://claude.ai/oauth/mcp-oauth-client-metadata",
        "https://claude.ai/api/mcp/auth_callback",
      ],
    ])(
      "%s signs in through its document and refreshes",
      async (_host, clientId, redirectUri) => {
        await expectSignInAndRefresh(clientId, redirectUri);
      },
    );

    // w31-routine/446: the ledger-scope rule covers a client identified by
    // its metadata document as much as a registered one.
    it("refuses a CIMD host that asks for no ledger scope before consent", async () => {
      const clientId = "https://claude.ai/oauth/claude-code-client-metadata";
      const redirectUri = "http://localhost:51999/callback";
      expectLedgerScopeRefusal(
        await authorizationOutcome(
          authUrlFor(clientId, redirectUri, "openid offline_access"),
        ),
        redirectUri,
      );
    });
  });

  describe("a CIMD client that is not listed keeps the connection it has", () => {
    const realFetch = globalThis.fetch;
    const redirectUri = "http://localhost:51999/callback";
    const reviewed = OAUTH_CONFIG.clientMetadataDocuments.hosts;
    let clientId: string;
    let refreshToken: string;
    let grantId: string;
    let documentRequests: string[];

    /** Signs an unlisted client in while its publisher is still accepted. */
    async function connectUnlisted() {
      const host = `${crypto.randomBytes(6).toString("hex")}.example.test`;
      const id = `https://${host}/oauth/client.json`;
      const listing = jest.replaceProperty(
        OAUTH_CONFIG.clientMetadataDocuments,
        "hosts",
        [...reviewed, host] as never,
      );
      const resource = `${ISSUER}/api-gateway/mcp`;
      const signIn = await driveAuthorizationCode({
        clientId: id,
        clientAuth: "",
        scope: "openid offline_access ledger.read",
        redirectUri,
        resource,
        loginBody: { ledgerId: "ada/personal" },
      });
      const tokens = await exchangeToken({
        ...signIn,
        clientId: id,
        redirectUri,
        resource,
      });
      // A second approval whose code is still waiting to be exchanged.
      const pending = await driveAuthorizationCode({
        clientId: id,
        clientAuth: "",
        scope: "openid offline_access ledger.read",
        redirectUri,
        resource,
        loginBody: { ledgerId: "ada/personal" },
      });
      listing.restore();
      const token = tokens.refresh_token as string;
      const stored = await new MemoryAdapter("RefreshToken").find(token);
      return { id, token, grantId: stored?.grantId as string, pending };
    }

    let pending: { code: string; verifier: string };

    beforeEach(async () => {
      documentRequests = [];
      jest
        .spyOn(globalThis, "fetch")
        .mockImplementation(
          (input: string | URL | Request, init?: RequestInit) => {
            const url = input instanceof Request ? input.url : String(input);
            if (!new URL(url).hostname.endsWith(".example.test")) {
              return realFetch(input, init);
            }
            documentRequests.push(url);
            return Promise.resolve(
              Response.json({
                client_id: url,
                client_name: "Unlisted",
                redirect_uris: [redirectUri],
                grant_types: ["authorization_code", "refresh_token"],
                response_types: ["code"],
                token_endpoint_auth_method: "none",
              }),
            );
          },
        );
      ({
        id: clientId,
        token: refreshToken,
        grantId,
        pending,
      } = await connectUnlisted());
      startProvider();
      documentRequests = [];
      jest.mocked(logger.child({ module: "oidc-provider" }).warn).mockClear();
    });
    afterEach(() => jest.restoreAllMocks());

    function post(path: string, body: Record<string, string>) {
      return fetch(`${ISSUER}/api-gateway/oauth/${path}`, {
        method: "POST",
        body: new URLSearchParams(body),
      });
    }

    async function expectInvalidClient(res: Response) {
      expect(res.status).toBe(400);
      expect(res.headers.get("location")).toBeNull();
      expect(await res.text()).toContain("invalid_client");
    }

    /** Everything that would start a new connection, carrying a live token. */
    async function expectNoNewConnection(liveToken: string) {
      const authorization = authUrlFor(clientId, redirectUri);
      authorization.searchParams.set("grant_type", "refresh_token");
      authorization.searchParams.set("refresh_token", liveToken);
      authorization.searchParams.set("token", liveToken);
      await expectInvalidClient(
        await fetch(authorization, { redirect: "manual" }),
      );
      await expectInvalidClient(
        await post("request", Object.fromEntries(authorization.searchParams)),
      );
      await expectInvalidClient(
        await post("token", {
          grant_type: "authorization_code",
          code: pending.code,
          code_verifier: pending.verifier,
          redirect_uri: redirectUri,
          client_id: clientId,
          refresh_token: liveToken,
          token: liveToken,
        }),
      );
    }

    it("refreshes and rotates, and still cannot start a new connection", async () => {
      await expectNoNewConnection(refreshToken);
      expect(documentRequests).toEqual([]);

      const first = await refresh(clientId, refreshToken);
      expect(first.status).toBe(200);
      const rotated = ((await first.json()) as { refresh_token: string })
        .refresh_token;
      expect(rotated).toEqual(expect.any(String));
      expect(rotated).not.toBe(refreshToken);
      expect(documentRequests).toEqual([clientId]);

      // The document is cached now, which skips the check made before a fetch.
      await expectNoNewConnection(rotated);
      await expectInvalidClient(await refresh(clientId, "not-a-token"));
      expect((await refresh(clientId, rotated)).status).toBe(200);
      expect(documentRequests).toEqual([clientId]);
    });

    it("logs a refused refresh, and not one that keeps its connection", async () => {
      const held = await refresh(clientId, refreshToken);
      expect(held.status).toBe(200);
      const { refresh_token: rotated } = (await held.json()) as {
        refresh_token: string;
      };
      const revoked = await post("revoke", {
        client_id: clientId,
        token: rotated,
      });
      expect(revoked.status).toBe(200);
      expect(refusalLog()).toEqual([]);

      const other = await connectThirdParty();
      await expectInvalidClient(await refresh(clientId, other.refreshToken));
      await expectInvalidClient(await refresh(clientId, "not-a-token"));
      expect(refusalLog()).toEqual([
        {
          event: "grant.error",
          document: clientId.slice("https://".length),
        },
      ]);
    });

    it("revokes its connection", async () => {
      const res = await post("revoke", {
        client_id: clientId,
        token: refreshToken,
      });
      expect(res.status).toBe(200);
      expect(
        await new MemoryAdapter("RefreshToken").find(refreshToken),
      ).toBeUndefined();
      expect(await new MemoryAdapter("Grant").find(grantId)).toBeUndefined();
      await expectInvalidClient(await refresh(clientId, refreshToken));
    });

    it("ends the connection when a rotated token is used again", async () => {
      const first = await refresh(clientId, refreshToken);
      const { refresh_token: rotated } = (await first.json()) as {
        refresh_token: string;
      };
      startProvider();
      const reuse = await refresh(clientId, refreshToken);
      expect(reuse.status).toBe(400);
      expect(await reuse.json()).toMatchObject({ error: "invalid_grant" });
      await expectInvalidClient(await refresh(clientId, rotated));
    });

    it("requests no document for a token it does not hold", async () => {
      const other = await connectThirdParty();
      const expired = "expired-refresh-token";
      const rows = new MemoryAdapter("RefreshToken");
      await rows.upsert(
        expired,
        {
          ...(await rows.find(refreshToken))!,
          jti: expired,
          exp: epoch() - 60,
        },
        DAY_SECONDS,
      );
      for (const token of ["not-a-token", other.refreshToken, expired]) {
        await expectInvalidClient(await refresh(clientId, token));
        await expectInvalidClient(
          await post("revoke", { client_id: clientId, token }),
        );
      }
      expect(documentRequests).toEqual([]);
      // The other client's connection is untouched.
      expect((await refresh(other.clientId, other.refreshToken)).status).toBe(
        200,
      );
    });
  });

  /** What the log says about refused client documents, in order. */
  function refusalLog(): unknown[] {
    return jest
      .mocked(logger.child({ module: "oidc-provider" }).warn)
      .mock.calls.filter(([message]) => message.startsWith("refused"))
      .map(([, meta]) => meta);
  }

  describe("refused client documents are logged for the operator", () => {
    const redirectUri = "http://localhost:51999/callback";

    beforeEach(() => {
      jest.mocked(logger.child({ module: "oidc-provider" }).warn).mockClear();
      startProvider();
    });

    async function authorize(clientId: string) {
      const res = await fetch(authUrlFor(clientId, redirectUri), {
        redirect: "manual",
      });
      return { status: res.status, body: await res.text() };
    }

    function post(path: string, body: Record<string, string>) {
      return fetch(`${ISSUER}/api-gateway/oauth/${path}`, {
        method: "POST",
        body: new URLSearchParams(body),
      });
    }

    it("logs each document once, with the event that refused it", async () => {
      const id = (name: string) => `https://${name}.example.test/client.json`;
      for (let attempt = 0; attempt < 2; attempt++) {
        expect((await authorize(id("auth"))).body).toContain("invalid_client");
        const pushed = authUrlFor(id("pushed"), redirectUri).searchParams;
        await post("request", Object.fromEntries(pushed));
        await refresh(id("refresh"), "not-a-token");
        await post("revoke", { client_id: id("revoke"), token: "not-a-token" });
        // The same document on another endpoint is not news either.
        await refresh(id("auth"), "not-a-token");
      }
      expect(refusalLog()).toEqual([
        {
          event: "authorization.error",
          document: "auth.example.test/client.json",
        },
        {
          event: "pushed_authorization_request.error",
          document: "pushed.example.test/client.json",
        },
        { event: "grant.error", document: "refresh.example.test/client.json" },
        {
          event: "revocation.error",
          document: "revoke.example.test/client.json",
        },
      ]);
    });

    it("logs only a printable host and path, capped in length", async () => {
      await authorize(
        "https://user:hunter2@evil.example.test/a\r\nb\u001b[31m\u0085\u2028c?token=hunter2#hunter2",
      );
      await authorize(
        `https://long.example.test/${"x".repeat(1000)}?token=hunter2`,
      );
      const logged = refusalLog() as { document: string }[];
      expect(logged).toHaveLength(2);
      expect(logged[0].document).toMatch(/^evil\.example\.test\/ab%1B/);
      expect(logged[1].document).toHaveLength(200);
      for (const { document } of logged) {
        expect(document).toMatch(/^[\x21-\x7e]+$/);
      }
      expect(JSON.stringify(logged)).not.toContain("hunter2");
    });

    it("stops after the cap, however many documents are tried", async () => {
      for (let batch = 0; batch < 20; batch++) {
        await Promise.all(
          Array.from({ length: 50 }, (_, i) =>
            refresh(
              `https://h${batch}-${i}.example.test/c.json`,
              "not-a-token",
            ),
          ),
        );
      }
      const logged = refusalLog();
      expect(logged).toHaveLength(MAX_LOGGED_REFUSED_DOCUMENTS + 1);
      expect(logged.at(-1)).toEqual({ limit: MAX_LOGGED_REFUSED_DOCUMENTS });
    });

    it("logs nothing for a listed document, an id that is no document or a known client's error", async () => {
      // A listed publisher whose document cannot be fetched is still listed.
      const realFetch = globalThis.fetch;
      const listed = `https://${OAUTH_CONFIG.clientMetadataDocuments.hosts[0]}/missing.json`;
      const fetchMock = jest
        .spyOn(globalThis, "fetch")
        .mockImplementation((input, init) =>
          (input instanceof Request ? input.url : String(input)) === listed
            ? Promise.resolve(new Response(null, { status: 404 }))
            : realFetch(input, init),
        );
      try {
        expect((await authorize(listed)).body).toContain("invalid_client");
      } finally {
        fetchMock.mockRestore();
      }
      for (const id of ["unknown-client", "http://plain.example.test/c.json"]) {
        expect((await authorize(id)).body).toContain("invalid_client");
      }
      const badToken = await refresh("codex", "not-a-token");
      expect(await badToken.json()).toMatchObject({ error: "invalid_grant" });
      expect(refusalLog()).toEqual([]);
    });
  });

  // ── Documents fetched about a client ──────────────────────────────────────
  //
  // Each padded body below is 2 MiB of valid JSON, so reading it whole would
  // succeed: only the cap can refuse it. Compressed, it is under 5 KiB, so its
  // declared length passes every cap and only the read itself can stop.

  describe("documents fetched about a client are read only up to a cap", () => {
    const realFetch = globalThis.fetch;
    const served = new Map<string, () => Response>();
    const redirectUri = "https://mcp-client.example.test/callback";

    beforeEach(() => {
      served.clear();
      jest
        .spyOn(globalThis, "fetch")
        .mockImplementation(
          (input: string | URL | Request, init?: RequestInit) => {
            const url = input instanceof Request ? input.url : String(input);
            const respond = served.get(url);
            return respond
              ? Promise.resolve(respond())
              : realFetch(input, init);
          },
        );
    });
    afterEach(() => jest.restoreAllMocks());

    /** Serves `document` at `url`, padded to 2 MiB when `encoding` is given. */
    function serve(
      url: string,
      document: unknown,
      encoding?: BodyEncoding,
    ): BodyMeter {
      const meter: BodyMeter = { delivered: 0, cancelled: false };
      served.set(url, () =>
        encoding
          ? meteredResponse(padded(document, 2 * 1024 * 1024), encoding, meter)
          : Response.json(document),
      );
      return meter;
    }

    /** Stopped within one read of the cap, and told the body to stop sending. */
    function expectStoppedAt(meter: BodyMeter, limit: number) {
      expect(meter.delivered).toBeGreaterThan(limit);
      expect(meter.delivered).toBeLessThanOrEqual(limit + 64 * 1024);
      expect(meter.cancelled).toBe(true);
    }

    const ENCODINGS: BodyEncoding[] = ["plain", "gzip"];

    describe("sector_identifier_uri", () => {
      const limit = CLIENT_FETCH_BODY_LIMITS.sector_identifier_uri;

      it.each(ENCODINGS)(
        "refuses a registration whose document is past the cap (%s)",
        async (encoding) => {
          const sector = `https://sector.example.test/${encoding}.json`;
          const meter = serve(sector, [redirectUri], encoding);
          const reg = await registerHost([redirectUri], {
            sector_identifier_uri: sector,
          });
          expect(reg).toMatchObject({ status: 400, clientId: undefined });
          expectStoppedAt(meter, limit);
        },
      );

      it("registers a client whose document is small", async () => {
        const sector = "https://sector.example.test/small.json";
        serve(sector, [redirectUri]);
        const reg = await registerHost([redirectUri], {
          sector_identifier_uri: sector,
        });
        expect(reg.status).toBe(201);
      });

      // oidc-provider checks the document again whenever it loads the stored
      // client, so a client can register with a small one and grow it later.
      it("refuses a registered client whose document has since grown past the cap", async () => {
        const sector = "https://sector.example.test/grows.json";
        serve(sector, [redirectUri]);
        const reg = await registerHost([redirectUri], {
          sector_identifier_uri: sector,
        });
        expect(reg.status).toBe(201);

        const meter = serve(sector, [redirectUri], "gzip");
        const res = await fetch(authUrlFor(reg.clientId!, redirectUri), {
          redirect: "manual",
        });
        expect(res.status).toBe(400);
        expect(res.headers.get("location")).toBeNull();
        expectStoppedAt(meter, limit);
      });
    });

    describe("jwks_uri", () => {
      const limit = CLIENT_FETCH_BODY_LIMITS.jwks_uri;

      it.each(ENCODINGS)(
        "refuses client authentication when the key set is past the cap (%s)",
        async (encoding) => {
          const jwksUri = `https://keys.example.test/${encoding}.json`;
          const holder = await keyHolder(jwksUri, redirectUri);
          const meter = serve(jwksUri, holder.keys, encoding);
          expect(await holder.requestToken()).toEqual({
            status: 401,
            error: "invalid_client",
          });
          expectStoppedAt(meter, limit);
        },
      );

      it("authenticates a client whose key set is a few KB", async () => {
        const jwksUri = "https://keys.example.test/small.json";
        const holder = await keyHolder(jwksUri, redirectUri);
        serve(jwksUri, holder.keys);
        const size = JSON.stringify(holder.keys).length;
        expect(size).toBeGreaterThan(1024);
        expect(size).toBeLessThan(limit);
        expect(await holder.requestToken()).toEqual({
          status: 400,
          error: "invalid_grant",
        });
      });
    });

    describe("client_id metadata document", () => {
      const limit = CLIENT_FETCH_BODY_LIMITS["client_id metadata document"];

      it.each(ENCODINGS)(
        "refuses an authorization whose document is past the cap (%s)",
        async (encoding) => {
          // A reviewed publisher, at a URL no other test has cached.
          const clientId = `https://claude.ai/oauth/${encoding}-padded-client-metadata`;
          const callback = "https://claude.ai/api/mcp/auth_callback";
          const meter = serve(
            clientId,
            {
              client_id: clientId,
              client_name: "Padded",
              redirect_uris: [callback],
              grant_types: ["authorization_code", "refresh_token"],
              response_types: ["code"],
              token_endpoint_auth_method: "none",
            },
            encoding,
          );
          const res = await fetch(authUrlFor(clientId, callback), {
            redirect: "manual",
          });
          expect(res.status).toBe(400);
          expect(res.headers.get("location")).toBeNull();
          expect(await res.text()).toContain("invalid_client");
          expectStoppedAt(meter, limit);
        },
      );
    });
  });

  // ── Documents fetched about a client, over the network ────────────────────
  //
  // Nothing here mocks fetch. oidc-provider's own dispatcher refuses every
  // connection to a special-use address, redirect hops included, and only
  // warns when it cannot build that guard. A loopback server stands in for an
  // internal one.

  describe("documents about a client are never fetched from a special-use address", () => {
    it("does not fetch a jwks_uri on loopback that an ordinary fetch reaches", async () => {
      const redirectUri = "https://mcp-client.example.test/callback";
      const requested: string[] = [];
      let keys: unknown;
      const keyServer = http.createServer((req, res) => {
        requested.push(req.url ?? "");
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(keys));
      });
      const jwksUri = `${await listenOnFreePort(keyServer)}/jwks.json`;
      try {
        const holder = await keyHolder(jwksUri, redirectUri);
        // The server hands any ordinary fetch the client's real key set, so
        // only the guard keeps the provider from authenticating the client.
        keys = holder.keys;
        expect(await (await fetch(jwksUri)).json()).toEqual(holder.keys);
        requested.length = 0;

        expect(await holder.requestToken()).toEqual({
          status: 401,
          error: "invalid_client",
        });
        expect(requested).toEqual([]);
      } finally {
        keyServer.closeAllConnections();
        await new Promise<void>((resolve) => keyServer.close(() => resolve()));
      }
    });
  });

  // ── Discovery (consumed by Discourse's openid_connect_discovery_document) ──

  it("discovery document advertises profile/email scopes and the userinfo endpoint", async () => {
    const res = await fetch(`${ISSUER}/.well-known/oauth-authorization-server`);
    const body = (await res.json()) as {
      issuer?: string;
      authorization_endpoint?: string;
      token_endpoint?: string;
      userinfo_endpoint?: string;
      scopes_supported?: string[];
      code_challenge_methods_supported?: string[];
      token_endpoint_auth_methods_supported?: string[];
      response_types_supported?: string[];
      grant_types_supported?: string[];
      authorization_response_iss_parameter_supported?: boolean;
    };
    expect(body.issuer).toBe(ISSUER);
    expect(body.authorization_endpoint).toBe(
      `${ISSUER}/api-gateway/oauth/auth`,
    );
    expect(body.token_endpoint).toBe(`${ISSUER}/api-gateway/oauth/token`);
    expect(body.userinfo_endpoint).toBe(`${ISSUER}/api-gateway/oauth/me`);
    expect(body.scopes_supported).toEqual(
      expect.arrayContaining(["openid", "profile", "email"]),
    );
    expect(body.code_challenge_methods_supported).toContain("S256");
    expect(body.token_endpoint_auth_methods_supported).toContain(
      "client_secret_basic",
    );
    expect(body.response_types_supported).toEqual(["code"]);
    expect(body.authorization_response_iss_parameter_supported).toBe(true);
    expect(body.grant_types_supported).toEqual(
      expect.arrayContaining(["authorization_code", "refresh_token"]),
    );
  });

  it("public JWKS exposes only the active public signing key", async () => {
    const res = await fetch(`${ISSUER}/api-gateway/oauth/jwks`);
    const body = (await res.json()) as {
      keys?: Array<Record<string, unknown>>;
    };
    expect(res.status).toBe(200);
    expect(body.keys).toHaveLength(1);
    expect(body.keys?.[0]).toMatchObject({
      kid: "development-ephemeral",
      kty: "EC",
      crv: "P-256",
      alg: "ES256",
    });
    expect(body.keys?.[0].d).toBeUndefined();
  });

  it("canonical protected-resource metadata exactly names the API resource", async () => {
    const res = await fetch(
      `${ISSUER}/.well-known/oauth-protected-resource/v1`,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      resource: `${ISSUER}/v1`,
      authorization_servers: [ISSUER],
      scopes_supported: ["ledger.read", "ledger.write", "ledger.admin"],
      bearer_methods_supported: ["header"],
    });
  });
});

// The config layer now rejects an empty issuer before provider construction.
// The optional Discourse secret remains allowed to be empty; in that case only
// the always-present public mobile client is registered.
describe("oidc-route: missing Discourse secret must not crash the server", () => {
  let server: http.Server;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("setOidcRoutes does not throw when discourseClientSecret is empty", () => {
    const app = new Koa();
    const router = new Router();

    const config = {
      env: "test",
      jwt: { secret: "test-jwt-secret", expMins: 525600 },
      oauth: {
        issuer: "https://beancount.io",
        interactionUrl: "https://beancount.io",
        jwks: getJwks("test" as AppConfig["env"]),
        discourseClientSecret: "", // may be empty in production
      },
    } as unknown as AppConfig;

    expect(() => {
      setOidcRoutes(
        router,
        {
          database: { db: {} as never, models: {} as never },
          clients: {} as never,
        },
        config,
      );
    }).not.toThrow();

    app.use(router.routes());
    app.use(router.allowedMethods());
    server = http.createServer(app.callback());
  });

  it("keeps the server available and returns 503 when OAuth signing keys are absent", async () => {
    const app = new Koa();
    const router = new Router();
    server = http.createServer();
    const disabledIssuer = await listenOnFreePort(server);
    const config = {
      env: "production",
      oauth: {
        issuer: disabledIssuer,
        interactionUrl: disabledIssuer,
        jwks: undefined,
        unavailableReason: "OAUTH_JWKS is required in production",
        discourseClientSecret: "",
      },
    } as unknown as AppConfig;

    setOidcRoutes(
      router,
      {
        database: { db: {} as never, models: {} as never },
        clients: {} as never,
      },
      config,
    );
    router.get("/healthz", (ctx) => {
      ctx.body = { ok: true };
    });
    app.use(router.routes());
    app.use(router.allowedMethods());
    server.on("request", app.callback());

    const health = await fetch(`${disabledIssuer}/healthz`);
    expect(health.status).toBe(200);
    const oauth = await fetch(`${disabledIssuer}/api-gateway/oauth/token`, {
      method: "POST",
    });
    expect(oauth.status).toBe(503);
    expect(await oauth.json()).toMatchObject({
      error: "oauth_not_configured",
    });
  });

  it("the discourse client is simply absent — no crash, no client registered", async () => {
    const app = new Koa();
    const router = new Router();
    server = http.createServer();
    const ISSUER = await listenOnFreePort(server);

    const config = {
      env: "test",
      jwt: { secret: "test-jwt-secret", expMins: 525600 },
      oauth: {
        issuer: ISSUER,
        interactionUrl: ISSUER,
        jwks: getJwks("test" as AppConfig["env"]),
        discourseClientSecret: "",
      },
    } as unknown as AppConfig;

    setOidcRoutes(
      router,
      {
        database: { db: {} as never, models: {} as never },
        clients: {} as never,
      },
      config,
    );
    app.use(router.routes());
    app.use(router.allowedMethods());
    server.on("request", app.callback());

    // Server is up and serving requests at all (the crash regression would
    // have thrown from setOidcRoutes before the app could serve one).
    const res = await fetch(
      `${ISSUER}/api-gateway/oauth/auth?client_id=${DISCOURSE_CLIENT_ID}&response_type=code&scope=openid&redirect_uri=${encodeURIComponent(DISCOURSE_REDIRECT_URI)}&code_challenge=test&code_challenge_method=S256&state=test`,
      { redirect: "manual" },
    );
    // 400 invalid_client, not a connection failure or 500 — the route works,
    // it just correctly has no client registered for this id.
    expect(res.status).toBe(400);
  });
});

describe("oidc-route: path-prefixed public issuer", () => {
  let server: http.Server;
  let ORIGIN: string;
  let ISSUER: string;

  beforeAll(async () => {
    server = http.createServer();
    ORIGIN = await listenOnFreePort(server);
    ISSUER = `${ORIGIN}/books`;
    const app = new Koa();
    const router = new Router();
    app.use(async (ctx, next) => {
      if (ctx.path.startsWith("/books/api-gateway/oauth/")) {
        ctx.req.url = ctx.req.url?.slice("/books".length) ?? ctx.req.url;
      }
      await next();
    });
    const koaBodyParser = bodyParser();
    app.use(async (ctx, next) => {
      const isOidcCore =
        ctx.path.startsWith("/api-gateway/oauth/") &&
        !ctx.path.startsWith("/api-gateway/oauth/interaction/");
      if (isOidcCore) return next();
      return koaBodyParser(
        ctx as unknown as Parameters<typeof koaBodyParser>[0],
        next,
      );
    });
    app.use(async (ctx, next) => {
      if (ctx.headers.authorization === `Bearer ${TEST_TOKEN}`) {
        ctx.state.identity = {
          userId: TEST_USER.id,
          method: "session",
          scopes: new Set(),
          tokenId: TEST_SESSION_ID,
          ...sessionClaims(false),
        };
      } else if (ctx.headers.authorization === `Bearer ${TEST_SCOPED_TOKEN}`) {
        ctx.state.identity = {
          userId: TEST_USER.id,
          method: "apikey",
          scopes: new Set(["ledger.read"]),
          ledgerScope: "ada/personal",
          tokenId: "akey_test",
        };
      }
      await next();
    });
    const config = {
      env: "test",
      jwt: { secret: "test-jwt-secret", expMins: 525600 },
      oauth: {
        issuer: ISSUER,
        interactionUrl: ORIGIN,
        jwks: getJwks("test" as AppConfig["env"]),
        discourseClientSecret: "",
      },
    } as unknown as AppConfig;

    setOidcRoutes(
      router,
      {
        database: {
          db: inlineTransactions,
          models: {
            user: {
              getById: jest.fn(async (_db: unknown, id: string) =>
                id === TEST_USER.id ? TEST_USER : null,
              ),
              getByIdForUpdate: async (_db: unknown, id: string) =>
                id === TEST_USER.id ? TEST_USER : null,
            },
            jwt: {
              exists: async () => true,
              isCliSession: SESSIONS.isCliSession.bind(SESSIONS),
            },
          } as never,
        },
        clients: {} as never,
      },
      config,
    );
    app.use(router.routes());
    app.use(router.allowedMethods());
    server.on("request", app.callback());
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("serves an exact path-aware metadata chain", async () => {
    const resourceResponse = await fetch(
      `${ORIGIN}/.well-known/oauth-protected-resource/books/v1`,
    );
    expect(resourceResponse.status).toBe(200);
    expect(await resourceResponse.json()).toMatchObject({
      resource: `${ISSUER}/v1`,
      authorization_servers: [ISSUER],
    });

    const issuerResponse = await fetch(
      `${ORIGIN}/.well-known/oauth-authorization-server/books`,
    );
    expect(issuerResponse.status).toBe(200);
    expect(await issuerResponse.json()).toMatchObject({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/api-gateway/oauth/auth`,
      token_endpoint: `${ISSUER}/api-gateway/oauth/token`,
    });
  });

  it("preserves the issuer prefix through authorization, consent, and token exchange", async () => {
    const jar = new CookieJar();
    const { codeVerifier, codeChallenge } = pkce();
    const scope = "openid offline_access ledger.read";
    const resource = `${ISSUER}/v1`;
    const redirectUri = MOBILE_REDIRECT_URIS[0];
    const authUrl = new URL(`${ISSUER}/api-gateway/oauth/auth`);
    authUrl.search = new URLSearchParams({
      client_id: MOBILE_CLIENT_ID,
      response_type: "code",
      scope,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      state: "path-prefix-state",
      prompt: "consent",
      resource,
    }).toString();

    const authorization = await fetch(authUrl, { redirect: "manual" });
    expect(authorization.status).toBe(303);
    jar.absorb(authorization);
    const consentUrl = new URL(authorization.headers.get("location")!);
    expect(consentUrl.origin).toBe(ORIGIN);
    expect(consentUrl.pathname).toBe("/oauth/mobile-consent");
    const uid = consentUrl.searchParams.get("uid")!;

    const consent = await fetch(
      `${ISSUER}/api-gateway/oauth/interaction/${uid}/login`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${TEST_TOKEN}`,
          cookie: jar.header(),
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ scope }),
        redirect: "manual",
      },
    );
    expect(consent.status).toBe(303);
    jar.absorb(consent);
    const resumeUrl = new URL(consent.headers.get("location")!, ISSUER);
    expect(resumeUrl.pathname.startsWith("/books/")).toBe(true);

    const resume = await fetch(resumeUrl, {
      headers: { cookie: jar.header() },
      redirect: "manual",
    });
    expect(resume.status).toBe(303);
    const callback = new URL(resume.headers.get("location")!);
    expect(`${callback.protocol}${callback.pathname}`).toBe(redirectUri);
    expect(callback.searchParams.get("iss")).toBe(ISSUER);

    const token = await fetch(`${ISSUER}/api-gateway/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: MOBILE_CLIENT_ID,
        code: callback.searchParams.get("code")!,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
        resource,
      }),
    });
    expect(token.status).toBe(200);
    const tokenBody = (await token.json()) as { access_token: string };
    expect(decodeJwt(tokenBody.access_token)).toMatchObject({
      iss: ISSUER,
      aud: resource,
      sub: TEST_USER.id,
    });
  });
});

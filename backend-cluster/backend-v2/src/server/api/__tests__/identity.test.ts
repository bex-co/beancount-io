import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from "jose";
import type { AppConfig } from "@/config/config";
import type { DatabaseLayer } from "@/foundation/composition";
import {
  API_SCOPES,
  assertSessionIdentity,
  configureLedgerPinResolver,
  identityHasCapability,
  resolveIdentity,
  type Identity,
  type ResolveIdentityOptions,
} from "../identity";
import { asyncContext, getRequestContext } from "@/shared/async-context";
import { ForbiddenError } from "@/shared/errors";
import { MOBILE_CLIENT_ID } from "@/features/oauth/utils/oauth-config";

/** A PDP under which every holder can still read their pinned ledger. */
const EVERY_HOLDER_READS = {
  authorize: async () => ({ allowed: true }),
} as unknown as Parameters<typeof configureLedgerPinResolver>[1];

/**
 * `resolveIdentity` is the single authentication gate for GraphQL, REST, and
 * MCP (ADR 0006 D2), which makes it a single point of failure: if it is wrong,
 * all three surfaces are wrong together. These tests walk the credential ×
 * outcome matrix the ADR names as the P0 risk control.
 *
 * The resource server verifies against the signing keys it already holds
 * (`config.oauth.jwks`); here those are a locally generated key pair, and jose's
 * key-set factory is wrapped only to count how often a token reaches it.
 */

const ISSUER = "https://beancount.io";

// `mock`-prefixed so jest allows the module factory below to close over it; it
// is populated in beforeAll and read lazily, on the first token verification.
let mockLocalJwks: { keys: object[] };
let privateKey: CryptoKey;

/**
 * Counts how many times jose asks the key set to resolve a key — i.e. how often
 * a credential got past the cheap pre-checks and reached real signature
 * verification. A session JWT that reached it would mean every signed-in
 * request pays for an EC verification that can only ever fail.
 */
let mockJwksLookups = 0;

jest.mock("jose", () => {
  const actual = jest.requireActual("jose");
  return {
    ...actual,
    createLocalJWKSet: (jwks: { keys: object[] }) => {
      const local = actual.createLocalJWKSet(jwks);
      return (...args: unknown[]) => {
        mockJwksLookups += 1;
        return local(...args);
      };
    },
  };
});

beforeAll(async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  privateKey = pair.privateKey;
  const pub = await exportJWK(pair.publicKey);
  pub.kid = "test-key";
  pub.alg = "ES256";
  mockLocalJwks = { keys: [pub] };
  config = {
    oauth: { issuer: ISSUER, jwks: mockLocalJwks },
  } as unknown as AppConfig;
});

let config: AppConfig;

/** Fixed lifetime the fake session model asserts, so tests can check it back. */
const SESSION_ISSUED_AT = 1_700_000_000;
const SESSION_EXPIRES_AT = 1_800_000_000;

/** The grant `mintOAuth` names unless a test says otherwise. */
const LIVE_GRANT = "grant-live";

/**
 * The client `mintOAuth` names unless a test says otherwise: the native app,
 * the client the API audience is issued to.
 */
const OAUTH_CLIENT = MOBILE_CLIENT_ID;

/** Whom a grant was issued to: the fake store's `findLive` answer. */
interface GrantHolder {
  accountId: string;
  clientId: string;
}

/** Whom the fake store's grants were issued to, unless a test says otherwise. */
const GRANT_HOLDER: GrantHolder = {
  accountId: "user-oauth",
  clientId: OAUTH_CLIENT,
};

/**
 * A database layer whose JWT model accepts exactly one session token, and
 * whose grant store holds every grant except the revoked ones, each issued to
 * {@link GRANT_HOLDER} unless `grants` names another holder.
 */
function databaseAccepting(
  validSessionToken: string | null,
  userId = "user-session",
  accounts: {
    blocked?: readonly string[];
    gone?: readonly string[];
    revokedGrants?: readonly string[];
    grants?: Readonly<Record<string, GrantHolder>>;
  } = {},
): DatabaseLayer {
  return {
    db: {} as DatabaseLayer["db"],
    models: {
      oauthGrant: {
        findLive: jest.fn(async (_db: unknown, grantId: string) =>
          accounts.revokedGrants?.includes(grantId)
            ? undefined
            : (accounts.grants?.[grantId] ?? GRANT_HOLDER),
        ),
      },
      user: {
        getById: jest.fn(async (_db: unknown, id: string) =>
          accounts.gone?.includes(id)
            ? null
            : { id, isBlocked: accounts.blocked?.includes(id) ?? false },
        ),
      },
      jwt: {
        verify: jest.fn(async (_db: unknown, token: string) =>
          validSessionToken && token === validSessionToken
            ? {
                userId,
                tokenId: "synthetic-session-id",
                issuedAt: SESSION_ISSUED_AT,
                expiresAt: SESSION_EXPIRES_AT,
              }
            : null,
        ),
      },
    } as unknown as DatabaseLayer["models"],
  };
}

function request(headers: Record<string, string>) {
  return { headers };
}

async function mintOAuth(
  claims: Record<string, unknown>,
  {
    audience = `${ISSUER}/v1`,
    issuer = ISSUER,
    expiresIn = "1h",
    subject = "user-oauth",
  }: {
    audience?: string | null;
    issuer?: string;
    expiresIn?: string;
    subject?: string;
  } = {},
): Promise<string> {
  const signer = new SignJWT({
    grant_id: LIVE_GRANT,
    client_id: OAUTH_CLIENT,
    ...claims,
  })
    .setProtectedHeader({ alg: "ES256", kid: "test-key" })
    .setIssuer(issuer)
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime(expiresIn);
  if (audience) signer.setAudience(audience);
  return signer.sign(privateKey);
}

describe("resolveIdentity — no credential", () => {
  it("returns undefined when no token is presented", async () => {
    const identity = await resolveIdentity(
      request({}),
      databaseAccepting(null),
      config,
    );
    expect(identity).toBeUndefined();
  });

  it("returns undefined for a bearer that is neither a valid OAuth token nor a session", async () => {
    const identity = await resolveIdentity(
      request({ authorization: "Bearer garbage.not.ajwt" }),
      databaseAccepting(null),
      config,
    );
    expect(identity).toBeUndefined();
  });
});

describe("resolveIdentity — session credential", () => {
  it("resolves a valid session JWT with explicit full capabilities", async () => {
    const identity = await resolveIdentity(
      request({ authorization: "Bearer session-token" }),
      databaseAccepting("session-token"),
      config,
    );
    expect(identity).toMatchObject({
      userId: "user-session",
      principal: { type: "user", id: "user-session" },
      method: "session",
      tokenId: "synthetic-session-id",
      assurance: { type: "interactive" },
    });
    expect([...(identity?.capabilities ?? [])].sort()).toEqual([
      "admin",
      "read",
      "write",
    ]);
    // Raw grants remain empty for a session; effective capabilities are the
    // normalized authorization input.
    expect(identity?.scopes.size).toBe(0);
    expect(identity?.ledgerScope).toBeUndefined();
  });

  it("returns undefined when the session row is gone (logout revokes by row)", async () => {
    const identity = await resolveIdentity(
      request({ authorization: "Bearer session-token" }),
      databaseAccepting(null),
      config,
    );
    expect(identity).toBeUndefined();
  });
});

describe("resolveIdentity — OAuth credential", () => {
  it("resolves an access token carrying the API audience", async () => {
    const token = await mintOAuth({
      client_id: MOBILE_CLIENT_ID,
      scope: "ledger.read ledger.write",
      jti: "tok-1",
      auth_time: 1_788_000_000,
      acr: "urn:beancount:password",
      amr: ["pwd"],
    });
    const identity = await resolveIdentity(
      request({ authorization: `Bearer ${token}` }),
      databaseAccepting(null),
      config,
    );
    expect(identity).toMatchObject({
      userId: "user-oauth",
      principal: { type: "user", id: "user-oauth" },
      method: "oauth",
      assurance: {
        type: "delegated",
        authenticatedAt: 1_788_000_000,
        acr: "urn:beancount:password",
        amr: ["pwd"],
      },
      oauthClientId: MOBILE_CLIENT_ID,
      tokenId: "tok-1",
    });
    expect([...(identity?.scopes ?? [])].sort()).toEqual([
      "ledger.read",
      "ledger.write",
    ]);
  });

  it("maps the ledger_id claim onto ledgerScope", async () => {
    const token = await mintOAuth({
      ledger_id: "alice/main",
      scope: "ledger.read",
    });
    const identity = await resolveIdentity(
      request({ authorization: `Bearer ${token}` }),
      databaseAccepting(null),
      config,
    );
    expect(identity?.ledgerScope).toBe("alice/main");
  });

  describe("a pinned token follows its ledger's repository (w23-routine/065)", () => {
    // Repository 42 was alice/p1 and is now alice/p2; alice/p1 is now repo 99.
    const names = new Map<number, string | undefined>([
      [42, "alice/p2"],
      [99, "alice/p1"],
    ]);
    beforeEach(() => {
      configureLedgerPinResolver(
        {
          repoIdOf: async (name) =>
            name === "alice/p2" ? 42 : name === "alice/p1" ? 99 : undefined,
          nameOf: async (id) => names.get(id),
        },
        EVERY_HOLDER_READS,
      );
    });
    afterEach(() => {
      configureLedgerPinResolver(undefined);
      names.set(42, "alice/p2");
    });

    const resolve = async (claims: Record<string, unknown>) =>
      resolveIdentity(
        request({
          authorization: `Bearer ${await mintOAuth({ scope: "ledger.read", ...claims })}`,
        }),
        databaseAccepting(null),
        config,
      );

    it("addresses the renamed ledger by its current name", async () => {
      const identity = await resolve({
        ledger_id: "alice/p1",
        ledger_repo_id: 42,
      });
      expect(identity).toMatchObject({
        ledgerScope: "alice/p2",
        ledgerScopeRepoId: 42,
      });
    });

    it("is refused once its repository is deleted", async () => {
      names.set(42, undefined);
      await expect(
        resolve({ ledger_id: "alice/p1", ledger_repo_id: 42 }),
      ).resolves.toBeUndefined();
    });

    it("takes a token without the claim at its name, bound to the repository that name is now", async () => {
      const identity = await resolve({ ledger_id: "alice/p2" });
      expect(identity).toMatchObject({
        ledgerScope: "alice/p2",
        ledgerScopeRepoId: 42,
      });
    });

    it("ignores a repository claim that is not a positive integer", async () => {
      const identity = await resolve({
        ledger_id: "alice/p2",
        ledger_repo_id: "42",
      });
      // Falls back to the name, which resolves to repository 42 today.
      expect(identity?.ledgerScopeRepoId).toBe(42);
    });
  });

  it("leaves ledgerScope unset for an unpinned grant", async () => {
    const token = await mintOAuth({ scope: "ledger.read" });
    const identity = await resolveIdentity(
      request({ authorization: `Bearer ${token}` }),
      databaseAccepting(null),
      config,
    );
    expect(identity?.userId).toBe("user-oauth");
    expect(identity?.ledgerScope).toBeUndefined();
  });

  it("strips the ledger suffix oidc-provider puts in sub", async () => {
    const token = await mintOAuth(
      { ledger_id: "alice/main" },
      { subject: "user-oauth:alice/main" },
    );
    const identity = await resolveIdentity(
      request({ authorization: `Bearer ${token}` }),
      databaseAccepting(null, "user-session", {
        grants: {
          [LIVE_GRANT]: { ...GRANT_HOLDER, accountId: "user-oauth:alice/main" },
        },
      }),
      config,
    );
    expect(identity?.userId).toBe("user-oauth");
  });

  it("rejects a token carrying an unexpected audience", async () => {
    const token = await mintOAuth({}, { audience: "https://other.example/x" });
    const identity = await resolveIdentity(
      request({ authorization: `Bearer ${token}` }),
      databaseAccepting(null),
      config,
    );
    expect(identity).toBeUndefined();
  });

  it("rejects a token without an audience", async () => {
    const token = await mintOAuth({}, { audience: null });
    await expect(
      resolveIdentity(
        request({ authorization: `Bearer ${token}` }),
        databaseAccepting(null),
        config,
      ),
    ).resolves.toBeUndefined();
  });

  it("rejects the MCP endpoint URL as an audience", async () => {
    const token = await mintOAuth(
      {},
      { audience: `${ISSUER}/api-gateway/mcp` },
    );
    await expect(
      resolveIdentity(
        request({ authorization: `Bearer ${token}` }),
        databaseAccepting(null),
        config,
      ),
    ).resolves.toBeUndefined();
  });

  it("accepts only the API resource on the GraphQL and REST gate", async () => {
    const token = await mintOAuth({}, { audience: `${ISSUER}/v1` });
    const identity = await resolveIdentity(
      request({ authorization: `Bearer ${token}` }),
      databaseAccepting(null),
      config,
    );
    expect(identity?.method).toBe("oauth");
  });

  it("accepts only the MCP resource on the MCP gate", async () => {
    const token = await mintOAuth(
      { ledger_id: "alice/main" },
      { audience: `${ISSUER}/api-gateway/mcp` },
    );
    const identity = await resolveIdentity(
      request({ authorization: `Bearer ${token}` }),
      databaseAccepting(null),
      config,
      { oauthResource: "mcp" },
    );
    expect(identity?.method).toBe("oauth");
  });

  it("rejects a token from a different issuer", async () => {
    const token = await mintOAuth({}, { issuer: "https://evil.example" });
    const identity = await resolveIdentity(
      request({ authorization: `Bearer ${token}` }),
      databaseAccepting(null),
      config,
    );
    expect(identity).toBeUndefined();
  });

  it("rejects an expired token without throwing", async () => {
    const token = await mintOAuth({}, { expiresIn: "-1s" });
    await expect(
      resolveIdentity(
        request({ authorization: `Bearer ${token}` }),
        databaseAccepting(null),
        config,
      ),
    ).resolves.toBeUndefined();
  });

  it("does not fall through to the session model for a verified OAuth token", async () => {
    const database = databaseAccepting(null);
    const token = await mintOAuth({ scope: "ledger.read" });
    await resolveIdentity(
      request({ authorization: `Bearer ${token}` }),
      database,
      config,
    );
    expect(database.models.jwt.verify).not.toHaveBeenCalled();
  });
});

describe("resolveIdentity — only an OAuth-shaped token may reach the key set", () => {
  // Regression guard for a real defect found reviewing this change. Session
  // JWTs are HS256 and structurally valid, so trying the OAuth verifier on one
  // first made jose consult the remote key set — an HTTP request from this
  // process to our own public /jwks endpoint, out through the edge and back —
  // on the authentication path of EVERY signed-in dashboard and mobile request,
  // only to fail with ERR_JOSE_NOT_SUPPORTED afterwards. `isAsymmetricJwt` now
  // rules such a token out first.
  beforeEach(() => {
    mockJwksLookups = 0;
  });

  async function mintSessionShapedJwt(): Promise<string> {
    // Signed the way our session tokens are: symmetric, and a well-formed JWT.
    return new SignJWT({ sub: "user-session" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("app-secret-at-least-32-bytes-long!!"));
  }

  it("consults the key set for a genuine OAuth token (control)", async () => {
    // Without this the two assertions below would also pass if the counter were
    // simply never incremented — it pins that the counter can observe a lookup.
    const token = await mintOAuth({ scope: "ledger.read" });
    const identity = await resolveIdentity(
      request({ authorization: `Bearer ${token}` }),
      databaseAccepting(null),
      config,
    );
    expect(identity?.method).toBe("oauth");
    expect(mockJwksLookups).toBeGreaterThan(0);
  });

  it("resolves a session JWT without any key-set lookup", async () => {
    const sessionToken = await mintSessionShapedJwt();
    const identity = await resolveIdentity(
      request({ authorization: `Bearer ${sessionToken}` }),
      databaseAccepting(sessionToken),
      config,
    );
    expect(identity?.method).toBe("session");
    expect(mockJwksLookups).toBe(0);
  });

  it("rejects a non-JWT credential (git's Basic auth) without any key-set lookup", async () => {
    // The git proxy authenticates with Basic auth and now passes through the
    // shared identity middleware on every push and fetch.
    const identity = await resolveIdentity(
      request({ authorization: "Basic dXNlcjpwYXNz" }),
      databaseAccepting(null),
      config,
    );
    expect(identity).toBeUndefined();
    expect(mockJwksLookups).toBe(0);
  });
});

describe("resolveIdentity — bearer scheme casing", () => {
  // MCP used to parse its own Authorization header with a case-INSENSITIVE
  // regex. Routing it through the shared gate would have silently narrowed that
  // to case-sensitive, refusing third-party agents that send `bearer` — which
  // RFC 7235 explicitly permits, since auth-scheme is case-insensitive.
  it.each(["Bearer", "bearer", "BEARER"])(
    "accepts a %s-prefixed session token",
    async (scheme) => {
      const identity = await resolveIdentity(
        request({ authorization: `${scheme} session-token` }),
        databaseAccepting("session-token"),
        config,
      );
      expect(identity?.userId).toBe("user-session");
    },
  );

  it.each(["Bearer", "bearer"])(
    "accepts a %s-prefixed OAuth token",
    async (scheme) => {
      const token = await mintOAuth({ scope: "ledger.read" });
      const identity = await resolveIdentity(
        request({ authorization: `${scheme} ${token}` }),
        databaseAccepting(null),
        config,
      );
      expect(identity?.method).toBe("oauth");
    },
  );
});

describe("API scope vocabulary", () => {
  it("stays closed at three scopes", () => {
    // Deliberately pinned: a wider vocabulary is one nobody chooses correctly,
    // so every client ends up requesting all of it (ADR 0006 D3). Widening this
    // is a decision, not a drive-by.
    expect([...API_SCOPES]).toEqual([
      "ledger.read",
      "ledger.write",
      "ledger.admin",
    ]);
  });

  it("treats admin as including write and read", () => {
    const identity: Identity = {
      userId: "user-oauth",
      method: "oauth",
      scopes: new Set(["ledger.admin"]),
    };

    expect(identityHasCapability(identity, "read")).toBe(true);
    expect(identityHasCapability(identity, "write")).toBe(true);
    expect(identityHasCapability(identity, "admin")).toBe(true);
  });
});

describe("full session identity", () => {
  const session: Identity = {
    userId: "user-session",
    principal: { type: "user", id: "user-session" },
    method: "session",
    scopes: new Set(),
    capabilities: new Set(["read", "write", "admin"]),
    assurance: { type: "interactive" },
  };

  it("accepts the browser and mobile session credential", () => {
    expect(() => assertSessionIdentity(session)).not.toThrow();
  });

  it.each([
    {
      ...session,
      method: "oauth" as const,
      assurance: { type: "delegated" as const },
    },
    {
      ...session,
      method: "apikey" as const,
      assurance: { type: "delegated" as const },
    },
    { ...session, assurance: { type: "workload" as const } },
  ])("rejects a delegated or non-interactive identity", (identity) => {
    expect(() => assertSessionIdentity(identity)).toThrow(ForbiddenError);
  });
});

/**
 * w3-routine/651: a session or OAuth token outlives the moment its account is blocked,
 * so the account is read on every request, not only at sign-in.
 */
describe("resolveIdentity — the account behind the credential", () => {
  it("refuses a session whose account is blocked, and accepts it once unblocked", async () => {
    const req = request({ authorization: "Bearer session-token" });
    await expect(
      resolveIdentity(
        req,
        databaseAccepting("session-token", "user-session", {
          blocked: ["user-session"],
        }),
        config,
      ),
    ).resolves.toBeUndefined();
    await expect(
      resolveIdentity(req, databaseAccepting("session-token"), config),
    ).resolves.toMatchObject({ userId: "user-session", method: "session" });
  });

  it("refuses a session whose account is gone", async () => {
    await expect(
      resolveIdentity(
        request({ authorization: "Bearer session-token" }),
        databaseAccepting("session-token", "user-session", {
          gone: ["user-session"],
        }),
        config,
      ),
    ).resolves.toBeUndefined();
  });

  it("refuses an OAuth token whose account is blocked, and accepts it once unblocked", async () => {
    const token = await mintOAuth({ scope: "ledger.read" });
    const req = request({ authorization: `Bearer ${token}` });
    await expect(
      resolveIdentity(
        req,
        databaseAccepting(null, "user-session", { blocked: ["user-oauth"] }),
        config,
      ),
    ).resolves.toBeUndefined();
    await expect(
      resolveIdentity(req, databaseAccepting(null), config),
    ).resolves.toMatchObject({ userId: "user-oauth", method: "oauth" });
  });
});

/**
 * w31-routine/445: an OAuth access token is a JWT nobody stores, so revoking
 * its grant used to leave it working until `exp`. The grant is read on every
 * request instead, on every surface's audience.
 */
describe("resolveIdentity — the grant behind an OAuth token", () => {
  it.each([
    ["an API", `${ISSUER}/v1`, undefined],
    ["an MCP", `${ISSUER}/api-gateway/mcp`, "mcp"],
  ] as const)(
    "refuses a %s token once its grant is revoked",
    async (_surface, audience, oauthResource) => {
      const token = await mintOAuth(
        { scope: "ledger.read", grant_id: "grant-revoked" },
        { audience },
      );
      const req = request({ authorization: `Bearer ${token}` });
      const live = databaseAccepting(null);
      await expect(
        resolveIdentity(req, live, config, { oauthResource }),
      ).resolves.toMatchObject({ method: "oauth" });
      expect(live.models.oauthGrant.findLive).toHaveBeenCalledWith(
        live.db,
        "grant-revoked",
      );

      await expect(
        resolveIdentity(
          req,
          databaseAccepting(null, "user-session", {
            revokedGrants: ["grant-revoked"],
          }),
          config,
          { oauthResource },
        ),
      ).resolves.toBeUndefined();
    },
  );

  it("refuses a token that names no grant, since nothing could revoke it", async () => {
    const database = databaseAccepting(null);
    const token = await mintOAuth({
      scope: "ledger.read",
      grant_id: undefined,
    });

    await expect(
      resolveIdentity(
        request({ authorization: `Bearer ${token}` }),
        database,
        config,
      ),
    ).resolves.toBeUndefined();
    expect(database.models.oauthGrant.findLive).not.toHaveBeenCalled();
  });

  // w41 w1/m2/010: oidc-provider mints every access token from its grant, with
  // the grant's account as `sub` and its client as `client_id`, and checks
  // both on its own userinfo and introspection endpoints. A grant vouches
  // only for the account and client it was issued to.
  describe("holds the token to the account and client its grant was issued to", () => {
    const PINNED_GRANT_HOLDER = {
      accountId: "user-oauth:alice/main",
      clientId: "mcp-host",
    };
    const MCP_AUDIENCE = `${ISSUER}/api-gateway/mcp`;
    const resolveAgainstPinnedGrant = async (
      claims: Record<string, unknown>,
      subject: string,
    ) => {
      const database = databaseAccepting(null, "user-session", {
        grants: { [LIVE_GRANT]: PINNED_GRANT_HOLDER },
      });
      const token = await mintOAuth(
        {
          scope: "ledger.read",
          ledger_id: "alice/main",
          client_id: PINNED_GRANT_HOLDER.clientId,
          ...claims,
        },
        { audience: MCP_AUDIENCE, subject },
      );
      return resolveIdentity(
        request({ authorization: `Bearer ${token}` }),
        database,
        config,
        { oauthResource: "mcp" },
      );
    };

    it("resolves a token whose sub and client_id are its grant's", async () => {
      await expect(
        resolveAgainstPinnedGrant({}, PINNED_GRANT_HOLDER.accountId),
      ).resolves.toMatchObject({
        userId: "user-oauth",
        method: "oauth",
        oauthClientId: "mcp-host",
        ledgerScope: "alice/main",
      });
    });

    it.each([
      ["another account as its subject", {}, "user-other:alice/main"],
      ["another account's bare user id", {}, "user-other"],
      ["its own user id without the grant's ledger", {}, "user-oauth"],
      [
        "another client",
        { client_id: "other-host" },
        PINNED_GRANT_HOLDER.accountId,
      ],
      ["no client", { client_id: undefined }, PINNED_GRANT_HOLDER.accountId],
    ])(
      "refuses a token that names its grant but carries %s",
      async (_case, claims, subject) => {
        await expect(
          resolveAgainstPinnedGrant(claims, subject),
        ).resolves.toBeUndefined();
      },
    );
  });
});

/**
 * w41 w1/m3/017: the credential relayed to the ledger service (ADR 016 §7) is
 * one that resolved for this request. A presented credential that resolves no
 * caller would make the ledger fetch a login-gated feed that can only fail.
 */
describe("resolveIdentity — the credential relayed to the ledger service", () => {
  /** Resolve inside a request context and report what it would relay. */
  async function relayedBy(
    req: ReturnType<typeof request>,
    database: DatabaseLayer,
    options?: ResolveIdentityOptions,
  ): Promise<string | undefined> {
    return asyncContext.run({ requestId: "req-relay" }, async () => {
      await resolveIdentity(req, database, config, options);
      return getRequestContext()?.sessionToken;
    });
  }

  it("relays a session that resolved", async () => {
    await expect(
      relayedBy(
        request({ authorization: "Bearer session-token" }),
        databaseAccepting("session-token"),
      ),
    ).resolves.toBe("session-token");
  });

  it("relays an OAuth token that resolved", async () => {
    const token = await mintOAuth({ scope: "ledger.read" });
    await expect(
      relayedBy(
        request({ authorization: `Bearer ${token}` }),
        databaseAccepting(null),
      ),
    ).resolves.toBe(token);
  });

  it("relays nothing for an expired or unknown session", async () => {
    await expect(
      relayedBy(
        request({ authorization: "Bearer expired-session" }),
        databaseAccepting("session-token"),
      ),
    ).resolves.toBeUndefined();
  });

  it("relays nothing for an expired OAuth token", async () => {
    const token = await mintOAuth(
      { scope: "ledger.read" },
      { expiresIn: "-1m" },
    );
    await expect(
      relayedBy(
        request({ authorization: `Bearer ${token}` }),
        databaseAccepting(null),
      ),
    ).resolves.toBeUndefined();
  });

  it("relays nothing for a valid session whose account is blocked", async () => {
    await expect(
      relayedBy(
        request({ authorization: "Bearer session-token" }),
        databaseAccepting("session-token", "user-session", {
          blocked: ["user-session"],
        }),
      ),
    ).resolves.toBeUndefined();
  });

  it("relays nothing for a credential only being asked about", async () => {
    // Token introspection resolves someone's token without it doing this
    // request's work (ADR 0017 D8).
    await expect(
      relayedBy(
        request({ authorization: "Bearer session-token" }),
        databaseAccepting("session-token"),
        { recordUsage: false },
      ),
    ).resolves.toBeUndefined();
  });
});

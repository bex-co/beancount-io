import http from "node:http";
import type { AddressInfo } from "node:net";
import Router from "@koa/router";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import Koa from "koa";
import {
  OIDC_CALLBACK_PATH,
  OIDC_START_PATH,
  OidcLoginService,
} from "@/features/auth/service/oidc-login-service";
import type { OidcLoginState } from "@/features/auth/data/oidc-login-state-model";
import { JwtPostgresModel } from "@/features/auth/data/jwt-model";
import { OidcLoginWorkflow } from "@/features/auth/workflow/oidc-login-workflow";
import { COOKIE_NAME } from "@/shared/cookie-utils";
import { setOidcLoginRoutes } from "../oidc-login-routes";

const DAY_SECONDS = 24 * 60 * 60;
/** A session identity of `days`, with the claims it resolves with. */
const session = (days: number, cli = false) => {
  const issuedAt = Math.floor(Date.now() / 1000);
  return {
    userId: "user-1",
    method: "session",
    issuedAt,
    expiresAt: issuedAt + days * DAY_SECONDS,
    cli,
  };
};

function setup(providerName: string | null = "Home") {
  const oidc = {
    providerName: jest.fn(() => providerName),
    start: jest.fn(async () => ({
      redirectUrl: "https://id.example.com/auth",
      state: "s1",
    })),
  };
  const finish = jest.fn(async () => ({
    redirectUrl: "https://money.example.com/auth/welcome",
  }));
  const router = new Router();
  router.get = jest.fn() as never;
  const jwt = new JwtPostgresModel({ secret: "s", expMins: 365 * 24 * 60 });
  setOidcLoginRoutes(
    router,
    {
      services: { oidcLogin: oidc },
      workflows: { oidcLogin: { finish } },
      database: { models: { jwt } },
    } as never,
    { env: "production" },
  );
  const handler = (path: string) =>
    (router.get as unknown as jest.Mock).mock.calls.find(
      (call) => call[0] === path,
    )[1];
  const ctx = (query: Record<string, string>, state = {}) => ({
    query,
    state,
    ip: "1.2.3.4",
    URL: new URL("https://money.example.com"),
    cookies: { get: jest.fn(() => "s1"), set: jest.fn() },
    set: jest.fn(),
    redirect: jest.fn(),
    throw: jest.fn((status: number) => {
      throw new Error(String(status));
    }),
  });
  return { oidc, finish, handler, ctx };
}

describe("setOidcLoginRoutes", () => {
  it("answers 404 when OIDC is off", async () => {
    const { handler, ctx } = setup(null);
    await expect(handler(OIDC_START_PATH)(ctx({}))).rejects.toThrow("404");
  });

  it("starts with the signed-in account and sets the state cookie", async () => {
    const { oidc, handler, ctx } = setup();
    const c = ctx(
      { link: "ticket", next: "/settings/general" },
      { identity: session(365) },
    );
    await handler(OIDC_START_PATH)(c);
    expect(oidc.start).toHaveBeenCalledWith({
      next: "/settings/general",
      linkTicket: "ticket",
      sessionUserId: "user-1",
    });
    expect(c.cookies.set).toHaveBeenCalledWith(
      "oidcState",
      "s1",
      expect.objectContaining({ httpOnly: true, path: OIDC_CALLBACK_PATH }),
    );
    expect(c.redirect).toHaveBeenCalledWith("https://id.example.com/auth");
    expect(c.set).toHaveBeenCalledWith("Cache-Control", "no-store");
  });

  it("sets no cookie when start goes to an error page", async () => {
    const { oidc, handler, ctx } = setup();
    oidc.start.mockResolvedValueOnce({
      redirectUrl: "https://money.example.com/auth/login?oidcError=failed",
    } as never);
    const c = ctx({});
    await handler(OIDC_START_PATH)(c);
    expect(c.cookies.set).not.toHaveBeenCalled();
    expect(c.set).toHaveBeenCalledWith("Cache-Control", "no-store");
  });

  it("sends no-store when the callback goes to an error page", async () => {
    const { finish, handler, ctx } = setup();
    const errorPage = "https://money.example.com/auth/login?oidcError=failed";
    finish.mockResolvedValueOnce({ redirectUrl: errorPage });
    const c = ctx({ error: "access_denied", state: "s1" });
    await handler(OIDC_CALLBACK_PATH)(c);
    expect(c.redirect).toHaveBeenCalledWith(errorPage);
    expect(c.set).toHaveBeenCalledWith("Cache-Control", "no-store");
  });

  it("finishes with the cookie state and clears the cookie", async () => {
    const { finish, handler, ctx } = setup();
    const c = ctx({ code: "c", state: "s1" });
    await handler(OIDC_CALLBACK_PATH)(c);
    expect(finish).toHaveBeenCalledWith({
      code: "c",
      state: "s1",
      cookieState: "s1",
      sessionUserId: undefined,
      ip: "1.2.3.4",
    });
    expect(c.cookies.set).toHaveBeenCalledWith(
      "oidcState",
      "",
      expect.objectContaining({ maxAge: 0 }),
    );
    expect(c.redirect).toHaveBeenCalledWith(
      "https://money.example.com/auth/welcome",
    );
    expect(c.set).toHaveBeenCalledWith("Cache-Control", "no-store");
  });

  it.each([
    ["the signed-in account", session(365), "user-1"],
    [
      "no account for an API key",
      { userId: "user-1", method: "apikey" },
      undefined,
    ],
    // A `bea` sign-in: the same account, but no browser to link from.
    ["no account for a CLI sign-in", session(30, true), undefined],
  ])("starts and finishes with %s", async (_case, identity, sessionUserId) => {
    const { oidc, finish, handler, ctx } = setup();
    await handler(OIDC_START_PATH)(ctx({ link: "ticket" }, { identity }));
    await handler(OIDC_CALLBACK_PATH)(
      ctx({ code: "c", state: "s1" }, { identity }),
    );
    expect(oidc.start).toHaveBeenCalledWith(
      expect.objectContaining({ sessionUserId }),
    );
    expect(finish).toHaveBeenCalledWith(
      expect.objectContaining({ sessionUserId }),
    );
  });
});

/** A whole sign-in over HTTP: only the provider and the stores are stand-ins. */
describe("signing in through the provider", () => {
  const DASHBOARD = "https://money.example.com";
  const PROVIDER = "https://id.example.com";
  const originalDomain = process.env.AUTH_COOKIE_DOMAIN;

  let keys: Awaited<ReturnType<typeof generateKeyPair>>;
  let server: http.Server;
  let nonce: string;
  /** Who this browser is signed in as when it calls. */
  let identity: ReturnType<typeof session> | undefined;
  let links: { sub: string; userId: string }[];
  const openSession = jest.fn();

  const answer = async (url: string) => {
    if (url.endsWith("/.well-known/openid-configuration")) {
      return {
        issuer: PROVIDER,
        authorization_endpoint: `${PROVIDER}/auth`,
        token_endpoint: `${PROVIDER}/token`,
        jwks_uri: `${PROVIDER}/certs`,
      };
    }
    if (url.endsWith("/certs")) {
      return { keys: [{ ...(await exportJWK(keys.publicKey)), alg: "RS256" }] };
    }
    const id_token = await new SignJWT({ nonce })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject("provider-sub")
      .setIssuer(PROVIDER)
      .setAudience("beancount")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keys.privateKey);
    return { id_token };
  };

  beforeAll(async () => {
    process.env.AUTH_COOKIE_DOMAIN = ".example.com";
    keys = await generateKeyPair("RS256");
  });
  afterAll(() => {
    if (originalDomain === undefined) delete process.env.AUTH_COOKIE_DOMAIN;
    else process.env.AUTH_COOKIE_DOMAIN = originalDomain;
  });

  beforeEach(async () => {
    identity = undefined;
    links = [{ sub: "provider-sub", userId: "user-1" }];
    openSession.mockReset();
    openSession.mockResolvedValue({
      token: "session-jwt",
      expireAt: new Date(Date.now() + DAY_SECONDS * 1000),
    });
    const states = new Map<string, OidcLoginState>();
    const models = {
      jwt: new JwtPostgresModel({ secret: "s", expMins: 365 * 24 * 60 }),
      user: { getById: async (_db: unknown, id: string) => ({ id }) },
      magicLinkToken: {
        regenerateToken: async (userId: string) => ({ id: `once-${userId}` }),
      },
      oidcIdentity: {
        findUserId: async (_db: unknown, _issuer: string, sub: string) =>
          links.find((link) => link.sub === sub)?.userId ?? null,
        isLinked: async () => false,
        link: async (_db: unknown, link: (typeof links)[number]) =>
          links.push(link) > 0,
      },
      oidcLoginState: {
        saveState: async (state: string, record: OidcLoginState) =>
          void states.set(state, record),
        takeState: async (state: string) => states.get(state) ?? null,
        takeLinkTicket: async () => "user-1",
      },
    };
    const oidcLogin = new OidcLoginService(
      models as never,
      {} as never,
      {} as never,
      {
        oidcLogin: {
          issuer: PROVIDER,
          clientId: "beancount",
          clientSecret: "s",
          name: "Home",
          linkByEmail: false,
          allowedEmails: [],
        },
        dashboard: { url: DASHBOARD },
        oauth: { issuer: DASHBOARD },
      } as never,
      (async (url: string | URL) =>
        Response.json(await answer(String(url)))) as typeof fetch,
    );
    const router = new Router();
    setOidcLoginRoutes(
      router,
      {
        services: { oidcLogin },
        workflows: {
          oidcLogin: new OidcLoginWorkflow(oidcLogin, {
            signInWithMagicLinkToken: openSession,
          }),
        },
        database: { models },
      } as never,
      { env: "production" },
    );
    const app = new Koa();
    app.proxy = true;
    app.use((ctx, next) => {
      ctx.state.identity = identity;
      return next();
    });
    app.use(router.routes());
    server = http.createServer(app.callback());
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const get = async (
    path: string,
    query: Record<string, string>,
    cookie = "",
  ) => {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(
      `http://127.0.0.1:${port}${path}?${new URLSearchParams(query)}`,
      {
        redirect: "manual",
        headers: { cookie, "x-forwarded-proto": "https" },
      },
    );
    return {
      location: new URL(response.headers.get("location")!),
      cacheControl: response.headers.get("cache-control"),
      sessionCookie: response.headers
        .getSetCookie()
        .find((value) => value.startsWith(`${COOKIE_NAME}=`)),
    };
  };

  /** Starts a sign-in, then returns from the provider as this browser would. */
  const signIn = async (
    query: Record<string, string> = {},
    cookie?: (state: string) => string,
  ) => {
    const { location } = await get(OIDC_START_PATH, query);
    nonce = location.searchParams.get("nonce")!;
    const state = location.searchParams.get("state")!;
    return get(
      OIDC_CALLBACK_PATH,
      { code: "c", state },
      cookie ? cookie(state) : `oidcState=${state}`,
    );
  };

  it.each([
    ["next", { next: "/oauth/consent?uid=x" }, "/oauth/consent?uid=x"],
    ["the welcome page without one", {}, "/auth/welcome"],
  ])(
    "sets the session cookie and goes to %s",
    async (_case, query, destination) => {
      const callback = await signIn(query as Record<string, string>);

      expect(openSession).toHaveBeenCalledWith({ token: "once-user-1" });
      expect(callback.sessionCookie).toMatch(
        new RegExp(`^${COOKIE_NAME}=session-jwt; path=/; `),
      );
      for (const attribute of [
        "domain=.example.com",
        "samesite=lax",
        "secure",
        "httponly",
      ]) {
        expect(callback.sessionCookie!.split("; ")).toContain(attribute);
      }
      expect(callback.location.href).toBe(`${DASHBOARD}${destination}`);
      expect(callback.cacheControl).toBe("no-store");
    },
  );

  it.each([
    ["is too long", `/ledger/a/b/query?q=${"x".repeat(2100)}`],
    ["holds an encoded backslash", "/ledger/a/b/file/x%5Cy.bean"],
    ["leads to another site", "https://evil.example/x"],
    ["a browser reads as another site", "//evil.example/x"],
  ])("signs in without a way back that %s", async (_case, next) => {
    const plain = (await get(OIDC_START_PATH, {})).location;
    const { location } = await get(OIDC_START_PATH, { next });

    expect(location.origin + location.pathname).toBe(`${PROVIDER}/auth`);
    // The provider is asked for the same as ever, with fresh secrets.
    const fresh = expect.stringMatching(/^[\w-]{43}$/);
    expect(Object.fromEntries(location.searchParams)).toEqual({
      ...Object.fromEntries(plain.searchParams),
      state: fresh,
      nonce: fresh,
      code_challenge: fresh,
    });

    const callback = await signIn({ next });
    expect(callback.sessionCookie).toMatch(`${COOKIE_NAME}=session-jwt;`);
    expect(callback.location.href).toBe(`${DASHBOARD}/auth/welcome`);

    const refused = await signIn({ next }, () => "oidcState=other");
    expect(refused.sessionCookie).toBeUndefined();
    expect(refused.location.href).toBe(
      `${DASHBOARD}/auth/login?oidcError=failed`,
    );
  });

  it("keeps a session that is already live", async () => {
    identity = { ...session(365), userId: "user-2" };
    const callback = await signIn({ next: "/settings/general" });

    expect(callback.sessionCookie).toBeUndefined();
    expect(openSession).not.toHaveBeenCalled();
    expect(callback.location.href).toBe(`${DASHBOARD}/settings/general`);
  });

  it.each([
    ["another state", () => "oidcState=other"],
    ["no state", () => ""],
  ])("signs in no browser whose cookie holds %s", async (_case, cookie) => {
    const callback = await signIn({}, cookie);

    expect(callback.sessionCookie).toBeUndefined();
    expect(openSession).not.toHaveBeenCalled();
    expect(callback.location.href).toBe(
      `${DASHBOARD}/auth/login?oidcError=failed`,
    );
  });

  it("returns to the sign-in page when the session can't be opened", async () => {
    openSession.mockRejectedValueOnce(new Error("store unavailable"));
    const callback = await signIn({ next: "/ledger" });

    expect(callback.sessionCookie).toBeUndefined();
    expect(callback.location.pathname).toBe("/auth/login");
    expect(callback.location.searchParams.get("oidcError")).toBe("failed");
    expect(callback.location.searchParams.get("next")).toBe("/ledger");
    expect(callback.cacheControl).toBe("no-store");
  });

  it("links an account without touching its session", async () => {
    links = [];
    identity = session(365);
    const callback = await signIn({ link: "ticket", next: "/settings" });

    expect(links).toEqual([
      expect.objectContaining({ sub: "provider-sub", userId: "user-1" }),
    ]);
    expect(callback.sessionCookie).toBeUndefined();
    expect(openSession).not.toHaveBeenCalled();
    expect(callback.location.href).toBe(`${DASHBOARD}/settings`);
  });
});

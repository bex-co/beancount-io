import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { OidcLoginService } from "../oidc-login-service";
import type { OidcLoginState } from "@/features/auth/data/oidc-login-state-model";
import { JwtPostgresModel } from "@/features/auth/data/jwt-model";
import type { Identity } from "@/server/api/identity";
import { ForbiddenError } from "@/shared/errors";

const ISSUER = "https://id.example.com/realms/home";
const CLIENT_ID = "beancount";
const DASHBOARD = "https://money.example.com";

const DAY_SECONDS = 24 * 60 * 60;
/** A session of `days` for `userId`, with the claims it resolves with. */
const session = (userId: string, days: number, cli: boolean): Identity => {
  const issuedAt = Math.floor(Date.now() / 1000);
  return {
    userId,
    method: "session",
    scopes: new Set(),
    issuedAt,
    expiresAt: issuedAt + days * DAY_SECONDS,
    cli,
  };
};
/** Signed in from a browser, which keeps a session for a year. */
const browser = (userId: string) => session(userId, 365, false);

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let otherKeys: Awaited<ReturnType<typeof generateKeyPair>>;
let jwks: { keys: object[] };

beforeAll(async () => {
  keys = await generateKeyPair("RS256");
  otherKeys = await generateKeyPair("RS256");
  jwks = { keys: [{ ...(await exportJWK(keys.publicKey)), alg: "RS256" }] };
});

const idToken = (
  claims: Record<string, unknown>,
  nonce: string,
  issuer: string,
  tamper?: "nonce" | "signature" | "audience",
) =>
  new SignJWT({ nonce: tamper === "nonce" ? "other-nonce" : nonce, ...claims })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(issuer)
    .setAudience(tamper === "audience" ? "other-app" : CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(tamper === "signature" ? otherKeys.privateKey : keys.privateKey);

function setup(options: {
  claims?: Record<string, unknown>;
  linkedUserId?: string;
  existingEmail?: boolean;
  blocked?: boolean;
  configured?: boolean;
  linkByEmail?: boolean;
  issuer?: string;
  passwordless?: boolean;
  providerDown?: boolean;
  allowedEmails?: string[];
  tamper?: "nonce" | "signature" | "audience";
}) {
  const issuer = options.issuer ?? ISSUER;
  const states = new Map<string, OidcLoginState>();
  const tickets = new Map<string, string>();
  const identities = new Map<string, string>();
  if (options.linkedUserId) identities.set("user-sub", options.linkedUserId);
  // Accounts that unlinked, as the Postgres model keeps them.
  const unlinked = new Set<string>();

  const models = {
    user: {
      getById: jest.fn(async (_db: unknown, id: string) => ({
        id,
        isBlocked: options.blocked ?? false,
        password: options.passwordless ? null : "hashed",
      })),
      getByMail: jest.fn(async () =>
        options.existingEmail ? { id: "other" } : null,
      ),
    },
    oidcIdentity: {
      findUserId: jest.fn(
        async (_db: unknown, _issuer: string, sub: string) =>
          identities.get(sub) ?? null,
      ),
      link: jest.fn(
        async (
          _db: unknown,
          input: { issuer: string; sub: string; userId: string },
        ) => {
          if (identities.has(input.sub)) return false;
          identities.set(input.sub, input.userId);
          unlinked.delete(`${input.userId} ${input.issuer}`);
          return true;
        },
      ),
      isLinked: jest.fn(async (_db: unknown, userId: string) =>
        [...identities.values()].includes(userId),
      ),
      unlink: jest.fn(async (_db: unknown, userId: string, issuer: string) => {
        for (const [sub, owner] of identities) {
          if (owner === userId) identities.delete(sub);
        }
        unlinked.add(`${userId} ${issuer}`);
      }),
      hasUnlinked: jest.fn(
        async (_db: unknown, userId: string, issuer: string) =>
          unlinked.has(`${userId} ${issuer}`),
      ),
    },
    oidcLoginState: {
      saveState: jest.fn(async (state: string, record: OidcLoginState) => {
        states.set(state, record);
      }),
      takeState: jest.fn(async (state: string) => {
        const record = states.get(state) ?? null;
        states.delete(state);
        return record;
      }),
      createLinkTicket: jest.fn(async (userId: string) => {
        tickets.set("ticket", userId);
        return "ticket";
      }),
      takeLinkTicket: jest.fn(
        async (ticket: string) => tickets.get(ticket) ?? null,
      ),
    },
    magicLinkToken: {
      regenerateToken: jest.fn(async (userId: string) => ({
        id: `once-${userId}`,
        userId,
        expireAt: "",
      })),
    },
    jwt: new JwtPostgresModel({ secret: "s", expMins: 365 * 24 * 60 }),
  };
  const auth = {
    registerOidcUser: jest.fn(
      async (params: { oidcIdentity: { sub: string } }) => {
        identities.set(params.oidcIdentity.sub, "new-user");
        return "new-user";
      },
    ),
  };

  let nonce = "";
  const fetchImpl = jest.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (options.providerDown) throw new TypeError("fetch failed");
    if (url.endsWith("/.well-known/openid-configuration")) {
      return Response.json({
        issuer,
        authorization_endpoint: `${ISSUER}/auth`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/certs`,
      });
    }
    if (url.endsWith("/token")) {
      return Response.json({
        id_token: await idToken(
          {
            sub: "user-sub",
            email: "person@example.com",
            email_verified: true,
            ...options.claims,
          },
          nonce,
          issuer,
          options.tamper,
        ),
      });
    }
    if (url.endsWith("/certs")) return Response.json(jwks);
    return new Response(null, { status: 404 });
  });

  const service = new OidcLoginService(
    models as any,
    {} as any,
    auth,
    {
      oidcLogin:
        options.configured === false
          ? undefined
          : {
              issuer,
              clientId: CLIENT_ID,
              clientSecret: "s",
              name: "Home",
              linkByEmail: options.linkByEmail ?? false,
              allowedEmails: options.allowedEmails ?? ["@example.com"],
            },
      dashboard: { url: DASHBOARD },
      oauth: { issuer: DASHBOARD },
    } as any,
    fetchImpl as unknown as typeof fetch,
  );

  /** The callback carries the start's session unless `callbackSession` is given. */
  const finishSignIn = async (
    params: { next?: string; linkTicket?: string; sessionUserId?: string } = {},
    callbackSession: { sessionUserId?: string } = {
      sessionUserId: params.sessionUserId,
    },
  ) => {
    const { redirectUrl, state } = await service.start(params);
    if (!state) return { redirectUrl };
    nonce = new URL(redirectUrl).searchParams.get("nonce")!;
    return service.finish({
      code: "c",
      state,
      cookieState: state,
      sessionUserId: callbackSession.sessionUserId,
      ip: "1.2.3.4",
    });
  };
  /** Where the browser ends up. */
  const signIn = async (...args: Parameters<typeof finishSignIn>) =>
    new URL((await finishSignIn(...args)).redirectUrl);
  return { service, models, auth, finishSignIn, signIn };
}

describe("OidcLoginService", () => {
  it("offers no sign-in when not configured", () => {
    expect(setup({ configured: false }).service.providerName()).toBeNull();
  });

  it("signs in to the linked account and returns to next", async () => {
    const { finishSignIn, auth } = setup({ linkedUserId: "user-1" });
    expect(await finishSignIn({ next: "/oauth/mobile-consent?uid=x" })).toEqual(
      {
        redirectUrl: `${DASHBOARD}/oauth/mobile-consent?uid=x`,
        signIn: {
          oneTimeToken: "once-user-1",
          failureUrl: `${DASHBOARD}/auth/login?oidcError=failed&next=%2Foauth%2Fmobile-consent%3Fuid%3Dx`,
        },
      },
    );
    expect(auth.registerOidcUser).not.toHaveBeenCalled();
  });

  it("creates an account for a new ID with a verified email", async () => {
    const { finishSignIn, auth } = setup({ claims: { given_name: "Ann" } });
    const result = await finishSignIn();
    expect(auth.registerOidcUser).toHaveBeenCalledWith({
      email: "person@example.com",
      firstName: "Ann",
      lastName: "",
      ip: "1.2.3.4",
      oidcIdentity: { issuer: ISSUER, sub: "user-sub" },
    });
    expect(result.signIn?.oneTimeToken).toBe("once-new-user");
    expect(result.redirectUrl).toBe(`${DASHBOARD}/auth/welcome`);
  });

  it("issues no token to a browser that is already signed in", async () => {
    const { finishSignIn, models } = setup({ linkedUserId: "user-1" });
    expect(
      await finishSignIn({ next: "/ledger", sessionUserId: "user-2" }),
    ).toEqual({ redirectUrl: `${DASHBOARD}/ledger` });
    expect(models.magicLinkToken.regenerateToken).not.toHaveBeenCalled();
  });

  it.each([
    ["email_in_use", { existingEmail: true }],
    [
      "email_unverified",
      { claims: { email_verified: false }, allowedEmails: [] },
    ],
    ["blocked", { linkedUserId: "user-1", blocked: true }],
  ])("refuses with %s", async (reason, options) => {
    const { signIn, auth, models } = setup(options);
    const url = await signIn();
    expect(url.pathname).toBe("/auth/login");
    expect(url.searchParams.get("oidcError")).toBe(reason);
    expect(auth.registerOidcUser).not.toHaveBeenCalled();
    expect(models.magicLinkToken.regenerateToken).not.toHaveBeenCalled();
  });

  it.each(["nonce", "signature", "audience"] as const)(
    "refuses an ID token with the wrong %s",
    async (tamper) => {
      const { signIn, models } = setup({ linkedUserId: "user-1", tamper });
      const url = await signIn();
      expect(url.searchParams.get("oidcError")).toBe("failed");
      expect(models.magicLinkToken.regenerateToken).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["person@example.com", "person@example.com", true],
    ["person@example.com", "other@example.com", false],
    ["@example.com", "Person@Example.com", true],
    ["@example.com", "person@mail.example.com", false],
    ["@example.com", "person@myexample.com", false],
    ["@*.example.com", "person@mail.example.com", true],
    ["@*.example.com", "person@example.com", false],
    ["@*.example.com", "person@mail.myexample.com", false],
    ["@example.com", "example.com", false],
    ["@example.com", "@example.com", false],
    ["@*.example.com", "x.example.com", false],
    ["@*.example.com", "@.example.com", false],
    ["@*.example.com", "person@.example.com", false],
    ["@home", "admin@home", true],
    ["@example.com", "jörg@example.com", true],
  ])("with %s allowed, signs up %s: %s", async (entry, email, allowed) => {
    const { signIn, auth } = setup({
      allowedEmails: [entry],
      claims: { email },
    });
    const url = await signIn();
    expect(auth.registerOidcUser).toHaveBeenCalledTimes(allowed ? 1 : 0);
    expect(url.searchParams.get("oidcError")).toBe(
      allowed ? null : "not_allowed",
    );
  });

  it("creates no account without an allowlist", async () => {
    const { signIn, auth } = setup({ allowedEmails: [] });
    const url = await signIn();
    expect(url.searchParams.get("oidcError")).toBe("not_allowed");
    expect(auth.registerOidcUser).not.toHaveBeenCalled();
  });

  it("signs in to a linked account without an allowlist", async () => {
    const { finishSignIn } = setup({
      linkedUserId: "user-1",
      allowedEmails: [],
    });
    const { signIn } = await finishSignIn();
    expect(signIn?.oneTimeToken).toBe("once-user-1");
  });

  it.each([
    ["not_allowed", { claims: { email: "person@example.org" } }],
    ["email_unverified", { claims: { email_verified: false } }],
  ])(
    "refuses a linked account with %s when the allowlist is set",
    async (reason, options) => {
      const { signIn, models } = setup({ linkedUserId: "user-1", ...options });
      const url = await signIn();
      expect(url.searchParams.get("oidcError")).toBe(reason);
      expect(models.magicLinkToken.regenerateToken).not.toHaveBeenCalled();
    },
  );

  it("refuses to link by email outside the allowlist", async () => {
    const { signIn, models } = setup({
      existingEmail: true,
      linkByEmail: true,
      allowedEmails: ["@example.org"],
    });
    const url = await signIn();
    expect(url.searchParams.get("oidcError")).toBe("not_allowed");
    expect(models.oidcIdentity.link).not.toHaveBeenCalled();
  });

  it("refuses to link an email outside the allowlist from Settings", async () => {
    const { service, signIn, models } = setup({
      allowedEmails: ["@example.org"],
    });
    const linkUrl = new URL(await service.createLinkUrl(browser("user-1")));
    const url = await signIn({
      linkTicket: linkUrl.searchParams.get("link")!,
      next: "/settings/general",
      sessionUserId: "user-1",
    });
    expect(url.pathname).toBe("/settings/general");
    expect(url.searchParams.get("oidcError")).toBe("not_allowed");
    expect(models.oidcIdentity.link).not.toHaveBeenCalled();
  });

  it("signs in to the account with the same email when set to link by email", async () => {
    const { finishSignIn, auth, models } = setup({
      existingEmail: true,
      linkByEmail: true,
    });
    const { signIn } = await finishSignIn();
    expect(signIn?.oneTimeToken).toBe("once-other");
    expect(models.oidcIdentity.link).toHaveBeenCalledWith(expect.anything(), {
      issuer: ISSUER,
      sub: "user-sub",
      userId: "other",
    });
    expect(auth.registerOidcUser).not.toHaveBeenCalled();
  });

  it("does not link by email an account that unlinked", async () => {
    const { service, signIn, models } = setup({
      linkedUserId: "other",
      existingEmail: true,
      linkByEmail: true,
    });
    await service.unlink(browser("other"));
    const url = await signIn({ next: "/oauth/consent?interaction=x" });
    expect(url.pathname).toBe("/auth/login");
    expect(url.searchParams.get("oidcError")).toBe("email_in_use");
    expect(url.searchParams.get("next")).toBe("/oauth/consent?interaction=x");
    expect(models.oidcIdentity.link).not.toHaveBeenCalled();
    expect(models.magicLinkToken.regenerateToken).not.toHaveBeenCalled();
    expect(await service.isLinked("other")).toBe(false);
  });

  it("signs in by provider again once an unlinked account links from Settings", async () => {
    const { service, signIn, finishSignIn } = setup({
      linkedUserId: "other",
      existingEmail: true,
      linkByEmail: true,
    });
    await service.unlink(browser("other"));
    const linkUrl = new URL(
      await service.createLinkUrl(browser("other"), "/settings/general"),
    );
    const linked = await signIn({
      linkTicket: linkUrl.searchParams.get("link")!,
      next: "/settings/general",
      sessionUserId: "other",
    });
    expect(linked.toString()).toBe(`${DASHBOARD}/settings/general`);
    expect(await service.isLinked("other")).toBe(true);

    const again = await finishSignIn();
    expect(again.signIn?.oneTimeToken).toBe("once-other");
  });

  it("still refuses an unverified email when set to link by email", async () => {
    const { signIn, models } = setup({
      existingEmail: true,
      linkByEmail: true,
      claims: { email_verified: false },
    });
    const url = await signIn();
    expect(url.searchParams.get("oidcError")).toBe("email_unverified");
    expect(models.oidcIdentity.link).not.toHaveBeenCalled();
  });

  it("refuses a callback from another browser", async () => {
    const { service, models } = setup({ linkedUserId: "user-1" });
    const { state } = await service.start({});
    const { redirectUrl, signIn } = await service.finish({
      code: "c",
      state,
      cookieState: "other",
      ip: "",
    });
    expect(new URL(redirectUrl).searchParams.get("oidcError")).toBe("failed");
    expect(signIn).toBeUndefined();
    expect(models.magicLinkToken.regenerateToken).not.toHaveBeenCalled();
  });

  it("links the provider to the signed-in account", async () => {
    const { service, signIn, models } = setup({});
    const linkUrl = new URL(
      await service.createLinkUrl(browser("user-1"), "/settings/general"),
    );
    const url = await signIn({
      linkTicket: linkUrl.searchParams.get("link")!,
      next: linkUrl.searchParams.get("next")!,
      sessionUserId: "user-1",
    });
    expect(url.toString()).toBe(`${DASHBOARD}/settings/general`);
    expect(models.oidcIdentity.link).toHaveBeenCalledWith(expect.anything(), {
      issuer: ISSUER,
      sub: "user-sub",
      userId: "user-1",
    });
  });

  it("refuses to link an ID that another account uses", async () => {
    const { service, signIn } = setup({ linkedUserId: "user-2" });
    const linkUrl = new URL(
      await service.createLinkUrl(browser("user-1"), "/settings/general"),
    );
    const url = await signIn({
      linkTicket: linkUrl.searchParams.get("link")!,
      next: "/settings/general",
      sessionUserId: "user-1",
    });
    expect(url.pathname).toBe("/settings/general");
    expect(url.searchParams.get("oidcError")).toBe("already_linked");
  });

  it("refuses to link a second ID to an account", async () => {
    const { service, signIn } = setup({
      linkedUserId: "user-1",
      claims: { sub: "new-sub" },
    });
    const linkUrl = new URL(await service.createLinkUrl(browser("user-1")));
    const url = await signIn({
      linkTicket: linkUrl.searchParams.get("link")!,
      next: "/settings/general",
      sessionUserId: "user-1",
    });
    expect(url.searchParams.get("oidcError")).toBe("account_linked");
  });

  it("refuses a link from a browser signed in to another account", async () => {
    const { service, signIn, models } = setup({});
    const linkUrl = new URL(await service.createLinkUrl(browser("user-1")));
    const url = await signIn({
      linkTicket: linkUrl.searchParams.get("link")!,
      next: "/settings/general",
      sessionUserId: "user-2",
    });
    expect(url.pathname).toBe("/settings/general");
    expect(url.searchParams.get("oidcError")).toBe("failed");
    expect(models.oidcIdentity.link).not.toHaveBeenCalled();
  });

  it.each([
    ["no session", undefined],
    ["another account's session", "user-2"],
  ])(
    "refuses a link whose callback arrives with %s",
    async (_case, callbackUserId) => {
      const { service, signIn, models } = setup({});
      const linkUrl = new URL(await service.createLinkUrl(browser("user-1")));
      const url = await signIn(
        {
          linkTicket: linkUrl.searchParams.get("link")!,
          next: "/settings/general",
          sessionUserId: "user-1",
        },
        { sessionUserId: callbackUserId },
      );
      expect(url.pathname).toBe("/settings/general");
      expect(url.searchParams.get("oidcError")).toBe("failed");
      expect(models.oidcIdentity.link).not.toHaveBeenCalled();
      expect(models.magicLinkToken.regenerateToken).not.toHaveBeenCalled();
      expect(await service.isLinked("user-1")).toBe(false);
    },
  );

  it("returns an expired link to Settings", async () => {
    const { signIn } = setup({});
    const url = await signIn({
      linkTicket: "expired",
      next: "/settings/general",
      sessionUserId: "user-1",
    });
    expect(url.pathname).toBe("/settings/general");
    expect(url.searchParams.get("oidcError")).toBe("failed");
  });

  it("returns to the login page when the provider is down", async () => {
    const { signIn } = setup({ providerDown: true });
    const url = await signIn({ next: "/oauth/consent?interaction=x" });
    expect(url.pathname).toBe("/auth/login");
    expect(url.searchParams.get("oidcError")).toBe("failed");
    expect(url.searchParams.get("next")).toBe("/oauth/consent?interaction=x");
  });

  it("returns to the login page when the sign-in state can't be read", async () => {
    const { signIn, models } = setup({ linkedUserId: "user-1" });
    models.oidcLoginState.takeState.mockRejectedValueOnce(
      new Error("store unavailable"),
    );
    const url = await signIn();
    expect(url.origin + url.pathname).toBe(`${DASHBOARD}/auth/login`);
    expect(url.searchParams.get("oidcError")).toBe("failed");
    expect(models.magicLinkToken.regenerateToken).not.toHaveBeenCalled();
  });

  it("keeps next when a sign-in is refused", async () => {
    const { signIn } = setup({ existingEmail: true });
    const url = await signIn({ next: "/oauth/consent?interaction=x" });
    expect(url.searchParams.get("oidcError")).toBe("email_in_use");
    expect(url.searchParams.get("next")).toBe("/oauth/consent?interaction=x");
  });

  it("signs in with an issuer that ends in a slash", async () => {
    const { finishSignIn } = setup({
      linkedUserId: "user-1",
      issuer: "https://tenant.example.com/",
    });
    const { signIn } = await finishSignIn();
    expect(signIn?.oneTimeToken).toBe("once-user-1");
  });

  it("accepts email_verified sent as a string", async () => {
    const { signIn, auth } = setup({ claims: { email_verified: "true" } });
    await signIn();
    expect(auth.registerOidcUser).toHaveBeenCalled();
  });

  it("unlinks an account that has a password", async () => {
    const { service, models } = setup({ linkedUserId: "user-1" });
    await service.unlink(browser("user-1"));
    expect(models.oidcIdentity.unlink).toHaveBeenCalledWith(
      expect.anything(),
      "user-1",
      ISSUER,
    );
  });

  it("refuses to unlink an account without a password", async () => {
    const { service, models } = setup({
      linkedUserId: "user-1",
      passwordless: true,
    });
    await expect(service.unlink(browser("user-1"))).rejects.toThrow();
    expect(models.oidcIdentity.unlink).not.toHaveBeenCalled();
  });

  it.each([
    ["a CLI sign-in", session("user-1", 30, true)],
    [
      "an API key",
      { userId: "user-1", method: "apikey", scopes: new Set(["ledger.admin"]) },
    ],
  ] as [string, Identity][])(
    "refuses %s a link and an unlink",
    async (_case, identity) => {
      const { service, models } = setup({ linkedUserId: "user-1" });
      await expect(service.createLinkUrl(identity)).rejects.toThrow(
        ForbiddenError,
      );
      await expect(service.unlink(identity)).rejects.toThrow(ForbiddenError);
      expect(models.oidcLoginState.createLinkTicket).not.toHaveBeenCalled();
      expect(models.oidcIdentity.unlink).not.toHaveBeenCalled();
      expect(await service.isLinked("user-1")).toBe(true);
    },
  );

  it("reports no link when not configured", async () => {
    const { service } = setup({ configured: false, linkedUserId: "user-1" });
    expect(await service.isLinked("user-1")).toBe(false);
  });
});

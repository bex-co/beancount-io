import {
  isAllowedOrigin,
  isCredentialedOrigin,
  type CredentialedOriginConfig,
} from "../allowed-origin";

describe("isAllowedOrigin", () => {
  it.each([
    "https://beancount.io",
    "https://sub.beancount.io",
    "https://app.beancount.io",
    "https://git.beancount.io",
    "https://beancount.io:8443",
    "http://localhost",
    "http://localhost:3000",
    "https://localhost:3000",
    "http://127.0.0.1",
    "http://127.0.0.1:42601",
    "https://127.0.0.1:8443",
  ])("allows canonical trusted origin %s", (origin) => {
    expect(isAllowedOrigin(origin)).toBe(true);
  });

  it.each([
    // Downgraded plaintext beancount.io hosts
    "http://beancount.io",
    "http://sub.beancount.io",
    "http://beancount.io:8080",
    // Non-HTTP schemes
    "javascript://beancount.io/%0aalert(1)",
    "javascript://localhost/%0aalert(1)",
    "ws://beancount.io",
    "wss://beancount.io",
    "ws://localhost:3000",
    "ftp://beancount.io",
    "ftp://localhost",
    // Non-canonical origins (userinfo, paths, trailing slash, query, fragment, default port)
    "https://evil@beancount.io",
    "https://user:pass@beancount.io",
    "http://evil@localhost:3000",
    "https://beancount.io/evil?a=1",
    "https://beancount.io/",
    "https://beancount.io?a=1",
    "https://beancount.io#frag",
    "https://beancount.io:443",
    "http://localhost:3000/path",
    "http://localhost:3000/",
    // Malformed subdomain labels and untrusted hosts
    "https://.beancount.io",
    "https://sub..beancount.io",
    "https://beancount.io.",
    "https://evil.example",
    "https://beancount.io.evil.example",
    "null",
    "",
    "not a url",
  ])("rejects untrusted or non-canonical origin %s", (origin) => {
    expect(isAllowedOrigin(origin)).toBe(false);
  });
});

describe("isCredentialedOrigin", () => {
  const originalExtra = process.env.EXTRA_ALLOWED_ORIGINS;
  afterEach(() => {
    if (originalExtra === undefined) delete process.env.EXTRA_ALLOWED_ORIGINS;
    else process.env.EXTRA_ALLOWED_ORIGINS = originalExtra;
  });
  beforeEach(() => {
    delete process.env.EXTRA_ALLOWED_ORIGINS;
  });

  // NODE_ENV=production, DASHBOARD_URL=https://beancount.io, and no
  // EXTERNAL_GITEA_HOST_NAME: the hosted service.
  const hosted: CredentialedOriginConfig = {
    env: "production",
    dashboard: { url: "https://beancount.io" },
    gitea: { hostname: "git.beancount.io" },
  };

  describe("in production", () => {
    it("credentials https://beancount.io, so the /prices page keeps its sign-in cookie, even when DASHBOARD_URL names another host", () => {
      expect(isCredentialedOrigin("https://beancount.io", hosted)).toBe(true);
      expect(
        isCredentialedOrigin("https://beancount.io", {
          ...hosted,
          dashboard: { url: "https://app.beancount.io" },
        }),
      ).toBe(true);
    });

    it.each([
      "https://x.beancount.io",
      "https://app.beancount.io",
      "https://www.beancount.io",
      "https://beancount.io:8443",
    ])("credentials the first-party beancount.io site %s", (origin) => {
      expect(isCredentialedOrigin(origin, hosted)).toBe(true);
    });

    it.each([
      "https://git.beancount.io",
      "http://localhost",
      "http://localhost:9999",
      "https://localhost:3000",
      "http://127.0.0.1:6274",
    ])("trusts %s but sends it no credentials", (origin) => {
      expect(isAllowedOrigin(origin)).toBe(true);
      expect(isCredentialedOrigin(origin, hosted)).toBe(false);
    });

    it("leaves out the configured Git host and the managed service's", () => {
      const cfg = { ...hosted, gitea: { hostname: "Git.V3.beancount.io" } };

      expect(isCredentialedOrigin("https://git.v3.beancount.io", cfg)).toBe(
        false,
      );
      expect(isCredentialedOrigin("https://git.beancount.io", cfg)).toBe(false);
      expect(isCredentialedOrigin("https://x.beancount.io", cfg)).toBe(true);
    });

    it("credentials the DASHBOARD_URL origin, path prefix and all", () => {
      expect(
        isCredentialedOrigin("https://app.beancount.io", {
          ...hosted,
          dashboard: { url: "https://app.beancount.io/beancount" },
        }),
      ).toBe(true);
    });

    it("credentials every EXTRA_ALLOWED_ORIGINS entry, loopback included", () => {
      process.env.EXTRA_ALLOWED_ORIGINS =
        "https://books.example.com/, http://localhost:42600";

      expect(isCredentialedOrigin("https://books.example.com", hosted)).toBe(
        true,
      );
      expect(isCredentialedOrigin("http://localhost:42600", hosted)).toBe(true);
      expect(isCredentialedOrigin("http://localhost:9999", hosted)).toBe(false);
    });

    it.each([
      "https://evil.example",
      "http://beancount.io",
      "https://beancount.io/",
      "https://evil@beancount.io",
      "null",
      "",
    ])("never credentials the untrusted origin %s", (origin) => {
      expect(isCredentialedOrigin(origin, hosted)).toBe(false);
    });
  });

  describe("outside production", () => {
    const dev: CredentialedOriginConfig = {
      env: "development",
      dashboard: { url: "http://localhost:5173" },
      gitea: { hostname: "git.beancount.io" },
    };

    it.each([
      "http://localhost:9999",
      "https://localhost:3000",
      "http://127.0.0.1:42601",
    ])("credentials the loopback origin %s", (origin) => {
      expect(isCredentialedOrigin(origin, dev)).toBe(true);
      expect(isCredentialedOrigin(origin, { ...dev, env: "test" })).toBe(true);
    });

    it("keeps loopback credentials when the Git host is localhost, as on docker-mac", () => {
      const dockerMac = {
        ...dev,
        dashboard: { url: "http://localhost:42600" },
        gitea: { hostname: "localhost" },
      };

      expect(isCredentialedOrigin("http://localhost:42600", dockerMac)).toBe(
        true,
      );
      expect(isCredentialedOrigin("http://localhost:9999", dockerMac)).toBe(
        true,
      );
    });

    it("still sends the Git host no credentials", () => {
      expect(isCredentialedOrigin("https://git.beancount.io", dev)).toBe(false);
      expect(isCredentialedOrigin("https://x.beancount.io", dev)).toBe(true);
    });
  });
});

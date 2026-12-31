import {
  isAllowedOrigin,
  isCredentialedOrigin,
  isForeignPageRequest,
  type AllowedOriginConfig,
  type CredentialedOriginConfig,
} from "../allowed-origin";

/** DASHBOARD_URL as the hosted service sets it. */
const hostedDashboard: AllowedOriginConfig = {
  dashboard: { url: "https://beancount.io" },
};

/** A self-hosted dashboard outside beancount.io, served under a path. */
const customDashboard: AllowedOriginConfig = {
  dashboard: { url: "https://books.example.com/app" },
};

describe("isAllowedOrigin", () => {
  it.each([
    "https://beancount.io",
    "https://sub.beancount.io",
    "https://app.beancount.io",
    "https://git.beancount.io",
    "https://beancount.io:8443",
  ])("allows %s only when DASHBOARD_URL is on beancount.io", (origin) => {
    expect(isAllowedOrigin(origin, hostedDashboard)).toBe(true);
    expect(
      isAllowedOrigin(origin, {
        dashboard: { url: "https://app.beancount.io/beancount" },
      }),
    ).toBe(true);
    expect(isAllowedOrigin(origin, customDashboard)).toBe(false);
    expect(
      isAllowedOrigin(origin, {
        dashboard: { url: "https://beancount.io.example.com" },
      }),
    ).toBe(false);
    expect(
      isAllowedOrigin(origin, { dashboard: { url: "http://localhost:5173" } }),
    ).toBe(false);
  });

  it.each([
    "http://localhost",
    "http://localhost:3000",
    "https://localhost:3000",
    "http://127.0.0.1",
    "http://127.0.0.1:42601",
    "https://127.0.0.1:8443",
  ])("allows canonical trusted origin %s", (origin) => {
    expect(isAllowedOrigin(origin, hostedDashboard)).toBe(true);
    expect(isAllowedOrigin(origin, customDashboard)).toBe(true);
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
    expect(isAllowedOrigin(origin, hostedDashboard)).toBe(false);
    expect(isAllowedOrigin(origin, customDashboard)).toBe(false);
  });

  it("allows the DASHBOARD_URL origin outside beancount.io, path prefix and all", () => {
    expect(isAllowedOrigin("https://books.example.com", customDashboard)).toBe(
      true,
    );
    expect(isAllowedOrigin("https://books.example.com", hostedDashboard)).toBe(
      false,
    );
  });

  it.each([
    "http://books.example.com",
    "https://books.example.com:8443",
    "https://x.books.example.com",
    "https://example.com",
    "https://books.example.com/",
    "https://books.example.com/app",
    "https://evil@books.example.com",
  ])("allows only the exact DASHBOARD_URL origin, not %s", (origin) => {
    expect(isAllowedOrigin(origin, customDashboard)).toBe(false);
  });
});

/** Sets NODE_ENV, or unsets it for `undefined`; `afterEach` restores it. */
function setNodeEnv(value: string | undefined): void {
  if (value === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = value;
}

describe("isCredentialedOrigin", () => {
  const originalExtra = process.env.EXTRA_ALLOWED_ORIGINS;
  const originalNodeEnv = process.env.NODE_ENV;
  afterEach(() => {
    if (originalExtra === undefined) delete process.env.EXTRA_ALLOWED_ORIGINS;
    else process.env.EXTRA_ALLOWED_ORIGINS = originalExtra;
    setNodeEnv(originalNodeEnv);
  });
  beforeEach(() => {
    delete process.env.EXTRA_ALLOWED_ORIGINS;
  });

  // With NODE_ENV=production: DASHBOARD_URL=https://beancount.io and no
  // EXTERNAL_GITEA_HOST_NAME, the hosted service.
  const hosted: CredentialedOriginConfig = {
    dashboard: { url: "https://beancount.io" },
    gitea: { hostname: "git.beancount.io" },
  };

  describe("under NODE_ENV=production", () => {
    beforeEach(() => {
      setNodeEnv("production");
    });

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
      expect(isAllowedOrigin(origin, hosted)).toBe(true);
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

    it("credentials a DASHBOARD_URL origin outside beancount.io with no EXTRA_ALLOWED_ORIGINS", () => {
      const selfHosted = {
        dashboard: { url: "https://books.example.com" },
        gitea: { hostname: "git.books.example.com" },
      };

      expect(
        isCredentialedOrigin("https://books.example.com", selfHosted),
      ).toBe(true);
      expect(
        isCredentialedOrigin("https://other.example.com", selfHosted),
      ).toBe(false);
    });

    it("credentials a beancount.io site on a self-hosted server only when EXTRA_ALLOWED_ORIGINS lists it", () => {
      const selfHosted = {
        dashboard: { url: "https://books.example.com" },
        gitea: { hostname: "git.books.example.com" },
      };
      expect(isCredentialedOrigin("https://x.beancount.io", selfHosted)).toBe(
        false,
      );

      process.env.EXTRA_ALLOWED_ORIGINS = "https://x.beancount.io";

      expect(isCredentialedOrigin("https://x.beancount.io", selfHosted)).toBe(
        true,
      );
      expect(isCredentialedOrigin("https://beancount.io", selfHosted)).toBe(
        false,
      );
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

  describe("whenever NODE_ENV is not production", () => {
    // DASHBOARD_URL as backend-v2's .env.example sets it.
    const dev: CredentialedOriginConfig = {
      dashboard: { url: "http://localhost:5173" },
      gitea: { hostname: "git.beancount.io" },
    };
    beforeEach(() => {
      setNodeEnv("development");
    });

    describe.each([
      // A plain local `yarn dev` / `yarn start`: neither the scripts nor
      // .env.example set NODE_ENV.
      ["unset", undefined],
      ["development", "development"],
      ["test", "test"],
      // Any other value counts too, though `config.env` reads it as production.
      ["staging", "staging"],
    ])("NODE_ENV %s", (_label, nodeEnv) => {
      beforeEach(() => {
        setNodeEnv(nodeEnv);
      });

      it.each([
        "http://localhost:9999",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "https://localhost:3000",
        "http://127.0.0.1:42601",
      ])("credentials the loopback origin %s", (origin) => {
        expect(isCredentialedOrigin(origin, dev)).toBe(true);
      });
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
      const cfg = { ...dev, dashboard: { url: "https://beancount.io" } };

      expect(isCredentialedOrigin("https://git.beancount.io", cfg)).toBe(false);
      expect(isCredentialedOrigin("https://x.beancount.io", cfg)).toBe(true);
    });
  });
});

describe("isForeignPageRequest", () => {
  const selfHosted: CredentialedOriginConfig = {
    dashboard: { url: "https://books.example.com" },
    gitea: { hostname: "git.example.com" },
  };
  const isForeign = (sent: Record<string, string>) =>
    isForeignPageRequest({ get: (name) => sent[name] ?? "" }, selfHosted);

  it.each<[string, Record<string, string>]>([
    ["neither header", { Host: "api.example.com" }],
    [
      "a same-origin page, whatever the proxy made of Host",
      {
        "Sec-Fetch-Site": "same-origin",
        Origin: "https://ledger.lan",
        Host: "backend-v2:4104",
      },
    ],
    [
      "the DASHBOARD_URL origin calling a separate API host",
      {
        "Sec-Fetch-Site": "same-site",
        Origin: "https://books.example.com",
        Host: "api.example.com",
      },
    ],
    [
      "the address the request was sent to",
      { Origin: "http://ledger.lan:3000", Host: "ledger.lan:3000" },
    ],
    [
      "that address when the proxy spells out the default port",
      { Origin: "https://ledger.lan", Host: "ledger.lan:443" },
    ],
    [
      "any host of an X-Forwarded-Host list",
      {
        Origin: "https://ledger.lan",
        Host: "backend-v2:4104",
        "X-Forwarded-Host": "Ledger.lan, edge.internal",
      },
    ],
  ])("passes a request with %s", (_name, sent) => {
    expect(isForeign(sent)).toBe(false);
  });

  it.each<[string, Record<string, string>]>([
    ["a cross-site page", { "Sec-Fetch-Site": "cross-site" }],
    [
      "a cross-site page that reports no origin",
      { "Sec-Fetch-Site": "cross-site", Origin: "null" },
    ],
    [
      "a same-site page that reports no origin",
      { "Sec-Fetch-Site": "same-site", Origin: "null" },
    ],
    [
      "a page that reports no origin, in a browser without Sec-Fetch-Site",
      { Origin: "null", Host: "api.example.com" },
    ],
    [
      "a sibling host",
      {
        "Sec-Fetch-Site": "same-site",
        Origin: "https://git.example.com",
        Host: "api.example.com",
      },
    ],
    [
      "the same host on another port",
      { Origin: "http://ledger.lan:8080", Host: "ledger.lan:3000" },
    ],
    [
      "an Origin that is no address",
      { Origin: "ledger.lan", Host: "ledger.lan" },
    ],
    ["a sibling host when Host is missing", { Origin: "https://x.lan" }],
  ])("reports %s", (_name, sent) => {
    expect(isForeign(sent)).toBe(true);
  });
});

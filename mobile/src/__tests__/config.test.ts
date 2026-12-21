describe("config", () => {
  describe("config object", () => {
    it("exports config object", () => {
      const { config } = require("../config");
      expect(config).toBeTruthy();
      expect(typeof config).toBe("object");
    });

    it("has project property", () => {
      const { config } = require("../config");
      expect(config.project).toBe("mobile-beancount");
    });

    it("has serverUrl property", () => {
      const { config } = require("../config");
      expect(typeof config.serverUrl).toBe("string");
    });

    it("serverUrl defaults to beancount.io", () => {
      const { config } = require("../config");
      expect(config.serverUrl).toBe("https://beancount.io/");
    });

    it("serverUrl ends with trailing slash", () => {
      const { config } = require("../config");
      expect(config.serverUrl.endsWith("/")).toBe(true);
    });

    it("serverUrl is a valid URL", () => {
      const { config } = require("../config");
      expect(config.serverUrl.startsWith("https://")).toBe(true);
    });
  });

  describe("config structure", () => {
    it("has all required top-level keys", () => {
      const { config } = require("../config");
      const keys = Object.keys(config);
      expect(keys.includes("project")).toBe(true);
      expect(keys.includes("serverUrl")).toBe(true);
    });

    it("carries no sentry configuration", () => {
      // Sentry was removed (.pm w4/028): it was never initialised, so every
      // captured error was silently dropped. A DSN reappearing here means
      // the dead sink came back with it.
      const { config } = require("../config");
      expect("sentryDsn" in config).toBe(false);
    });

    it("carries no analytics configuration", () => {
      // The Mixpanel wrapper was retired (.pm w3-routine/001): every event went to a
      // dead sink. A token reappearing here means the sink came back with it.
      const { config } = require("../config");
      expect("analytics" in config).toBe(false);
    });
  });
});

describe("logoProxyUrl", () => {
  const hosted = "https://opengraph-image.blockeden.xyz/api/logo";
  const names = [
    "EXPO_PUBLIC_SERVER_URL",
    "EXPO_PUBLIC_LOGO_PROXY_URL",
  ] as const;
  const saved = names.map((name) => process.env[name]);

  /** The value a build made with exactly these variables gets. */
  const logoProxyUrlWith = (
    env: Partial<Record<(typeof names)[number], string>>,
  ): string => {
    const configPath = require.resolve("../config");
    names.forEach((name) => {
      delete process.env[name];
    });
    Object.assign(process.env, env);
    delete require.cache[configPath];
    return require("../config").config.logoProxyUrl;
  };

  afterAll(() => {
    names.forEach((name, index) => {
      const value = saved[index];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
    delete require.cache[require.resolve("../config")];
  });

  it("is the hosted proxy when nothing is set", () => {
    expect(logoProxyUrlWith({})).toBe(hosted);
  });

  it("is the hosted proxy when the build names Beancount.io itself", () => {
    expect(
      logoProxyUrlWith({ EXPO_PUBLIC_SERVER_URL: "https://beancount.io" }),
    ).toBe(hosted);
  });

  it("is off when the proxy is set to an empty value", () => {
    expect(logoProxyUrlWith({ EXPO_PUBLIC_LOGO_PROXY_URL: "" })).toBe("");
  });

  it("is off for a build whose server is not Beancount.io", () => {
    expect(
      logoProxyUrlWith({ EXPO_PUBLIC_SERVER_URL: "https://books.example/" }),
    ).toBe("");
    expect(
      logoProxyUrlWith({ EXPO_PUBLIC_SERVER_URL: "http://localhost:4104/" }),
    ).toBe("");
  });

  it("is the build's own proxy when one is set", () => {
    const proxy = "https://logos.books.example/api/logo";
    expect(
      logoProxyUrlWith({
        EXPO_PUBLIC_SERVER_URL: "https://books.example/",
        EXPO_PUBLIC_LOGO_PROXY_URL: proxy,
      }),
    ).toBe(proxy);
  });
});

describe("agent chat feature flag", () => {
  it("is off", () => {
    // The feature is gated off until approval cards ship (ADR002 P2): it can
    // spend a user's AI quota and cannot yet review its own ledger writes.
    const { config } = require("../config");
    expect(config.features.agentChat).toBeFalsy();
  });

  it("is a plain boolean, not something read from the environment", () => {
    // A constant is visible in the diff of whoever flips it. An env-var switch
    // can turn the feature on in a build because of what was in someone's
    // shell, which is not a thing that should be able to happen quietly.
    const fs = require("fs");
    const path = require("path");
    const source = fs.readFileSync(
      path.join(__dirname, "..", "config.ts"),
      "utf8",
    );
    const features = source.slice(source.indexOf("features:"));
    expect(/agentChat:\s*(true|false)\s*,/.test(features)).toBeTruthy();
    expect(/agentChat:.*process\.env/.test(features)).toBeFalsy();
  });
});

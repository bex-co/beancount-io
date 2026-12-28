import http from "node:http";
import Koa from "koa";
import type { CredentialedOriginConfig } from "@/server/api/allowed-origin";
import { PAGE_RESPONSE_HEADERS } from "@/server/rest/page-headers";
import { corsMiddleware } from "../cors-middleware";

/**
 * What DASHBOARD_URL=https://beancount.io and no EXTERNAL_GITEA_HOST_NAME parse
 * to: the hosted service, which also sets NODE_ENV=production.
 */
function hostedConfig(): CredentialedOriginConfig {
  return {
    dashboard: { url: "https://beancount.io" },
    gitea: { hostname: "git.beancount.io" },
  };
}

/**
 * w23-routine/m32 — what a browser-hosted client is allowed to read cross-origin.
 *
 * The browser hides every response header not named in
 * `Access-Control-Expose-Headers`, so these run against a real socket: the
 * headers that matter are the ones a `fetch` in another origin could see.
 */
describe("corsMiddleware", () => {
  let server: http.Server;
  let url: string;
  // The middleware reads this per request, so a test may change it.
  const cfg = hostedConfig();
  const originalExtra = process.env.EXTRA_ALLOWED_ORIGINS;
  const originalNodeEnv = process.env.NODE_ENV;

  beforeAll(async () => {
    const app = new Koa();
    app.use(corsMiddleware(cfg));
    app.use((ctx) => {
      ctx.set("WWW-Authenticate", 'Bearer resource_metadata="https://x/meta"');
      ctx.status = 401;
    });
    server = http.createServer(app.callback());
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  });
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });
  beforeEach(() => {
    Object.assign(cfg, hostedConfig());
    delete process.env.EXTRA_ALLOWED_ORIGINS;
  });
  afterEach(() => {
    if (originalExtra === undefined) delete process.env.EXTRA_ALLOWED_ORIGINS;
    else process.env.EXTRA_ALLOWED_ORIGINS = originalExtra;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  /** The CORS answer to a plain request and to a preflight from `origin`. */
  async function corsAnswers(origin: string) {
    const plain = await fetch(url, { headers: { Origin: origin } });
    const preflight = await fetch(url, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    return [plain, preflight].map((res) => ({
      allowOrigin: res.headers.get("access-control-allow-origin"),
      allowCredentials: res.headers.get("access-control-allow-credentials"),
    }));
  }

  function expectCredentialed(
    answers: Awaited<ReturnType<typeof corsAnswers>>,
    origin: string,
  ): void {
    for (const answer of answers) {
      expect(answer).toEqual({ allowOrigin: origin, allowCredentials: "true" });
    }
  }

  function expectReadableWithoutCredentials(
    answers: Awaited<ReturnType<typeof corsAnswers>>,
    origin: string,
  ): void {
    for (const answer of answers) {
      expect(answer).toEqual({ allowOrigin: origin, allowCredentials: null });
    }
  }

  it("lets a browser client on a trusted origin read WWW-Authenticate on a 401", async () => {
    const res = await fetch(url, {
      headers: { Origin: "https://beancount.io" },
    });

    expect(res.status).toBe(401);
    expect(res.headers.get("access-control-allow-origin")).toBe(
      "https://beancount.io",
    );
    const exposed = (res.headers.get("access-control-expose-headers") ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase());
    expect(exposed).toContain("www-authenticate");
  });

  it("still exposes every pagination header paginated reads rely on", async () => {
    const res = await fetch(url, {
      headers: { Origin: "https://beancount.io" },
    });
    const exposed = (res.headers.get("access-control-expose-headers") ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase());

    expect(PAGE_RESPONSE_HEADERS.length).toBeGreaterThan(0);
    for (const header of PAGE_RESPONSE_HEADERS) {
      expect(exposed).toContain(header.toLowerCase());
    }
  });

  describe("under NODE_ENV=production with DASHBOARD_URL=https://beancount.io", () => {
    beforeEach(() => {
      process.env.NODE_ENV = "production";
    });

    it("keeps credentials for https://beancount.io, so the /prices page still calls the API with the sign-in cookie", async () => {
      expectCredentialed(
        await corsAnswers("https://beancount.io"),
        "https://beancount.io",
      );
    });

    it.each([
      "https://x.beancount.io",
      "https://app.beancount.io",
      "https://www.beancount.io",
    ])(
      "keeps credentials for the first-party beancount.io site %s",
      async (origin) => {
        expectCredentialed(await corsAnswers(origin), origin);
      },
    );

    it.each([
      "https://git.beancount.io",
      "http://localhost:9999",
      "https://localhost:3000",
      "http://127.0.0.1:6274",
    ])("lets %s read responses but sends it no credentials", async (origin) => {
      expectReadableWithoutCredentials(await corsAnswers(origin), origin);
    });

    it("sends a configured Git host no credentials", async () => {
      cfg.gitea.hostname = "git.v3.beancount.io";

      expectReadableWithoutCredentials(
        await corsAnswers("https://git.v3.beancount.io"),
        "https://git.v3.beancount.io",
      );
      expectCredentialed(
        await corsAnswers("https://x.beancount.io"),
        "https://x.beancount.io",
      );
    });

    it("keeps credentials for every EXTRA_ALLOWED_ORIGINS entry", async () => {
      process.env.EXTRA_ALLOWED_ORIGINS =
        "https://books.example.com, http://localhost:42600";

      expectCredentialed(
        await corsAnswers("https://books.example.com"),
        "https://books.example.com",
      );
      expectCredentialed(
        await corsAnswers("http://localhost:42600"),
        "http://localhost:42600",
      );
      expectReadableWithoutCredentials(
        await corsAnswers("http://localhost:9999"),
        "http://localhost:9999",
      );
    });
  });

  describe("under NODE_ENV=production with a DASHBOARD_URL outside beancount.io and no EXTRA_ALLOWED_ORIGINS", () => {
    // What the Docker targets' .env.example parses to.
    beforeEach(() => {
      process.env.NODE_ENV = "production";
      cfg.dashboard = { url: "https://books.example.com" };
      cfg.gitea.hostname = "git.books.example.com";
    });

    it("lets the dashboard call the API with the sign-in cookie, preflight included", async () => {
      expectCredentialed(
        await corsAnswers("https://books.example.com"),
        "https://books.example.com",
      );
    });

    it("answers a beancount.io site only once EXTRA_ALLOWED_ORIGINS lists it", async () => {
      for (const answer of await corsAnswers("https://x.beancount.io")) {
        expect(answer).toEqual({ allowOrigin: null, allowCredentials: null });
      }

      process.env.EXTRA_ALLOWED_ORIGINS = "https://x.beancount.io";

      expectCredentialed(
        await corsAnswers("https://x.beancount.io"),
        "https://x.beancount.io",
      );
    });

    it.each([
      "http://books.example.com",
      "https://books.example.com:8443",
      "https://x.books.example.com",
      "https://example.com",
    ])(
      "gives %s, which is not the dashboard origin, no CORS headers",
      async (origin) => {
        for (const answer of await corsAnswers(origin)) {
          expect(answer).toEqual({ allowOrigin: null, allowCredentials: null });
        }
      },
    );
  });

  describe.each([
    // A plain local `yarn dev` / `yarn start`, which sets no NODE_ENV.
    ["unset", undefined],
    ["development", "development"],
  ])("with NODE_ENV %s", (_label, nodeEnv) => {
    beforeEach(() => {
      if (nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = nodeEnv;
      // DASHBOARD_URL as backend-v2's .env.example sets it.
      cfg.dashboard = { url: "http://localhost:5173" };
    });

    it.each([
      "http://localhost:9999",
      "http://127.0.0.1:5173",
      "https://localhost:3000",
      "http://127.0.0.1:42601",
    ])("keeps credentials for the loopback origin %s", async (origin) => {
      expectCredentialed(await corsAnswers(origin), origin);
    });
  });

  describe("under NODE_ENV=development", () => {
    beforeEach(() => {
      process.env.NODE_ENV = "development";
    });

    it("keeps loopback credentials when the Git host is localhost, as on docker-mac", async () => {
      cfg.dashboard = { url: "http://localhost:42600" };
      cfg.gitea.hostname = "localhost";

      expectCredentialed(
        await corsAnswers("http://localhost:42600"),
        "http://localhost:42600",
      );
      expectCredentialed(
        await corsAnswers("http://localhost:9999"),
        "http://localhost:9999",
      );
    });
  });

  it.each([
    "https://evil.example",
    "http://beancount.io",
    "http://sub.beancount.io",
    "javascript://beancount.io/%0aalert(1)",
    "https://evil@beancount.io",
    "https://beancount.io/evil?a=1",
    "https://beancount.io/",
  ])(
    "gives untrusted or non-canonical origin %s no Access-Control-Allow-Origin",
    async (origin) => {
      const res = await fetch(url, {
        headers: { Origin: origin },
      });

      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    },
  );

  it("answers a preflight from a trusted origin without reaching the handler", async () => {
    const res = await fetch(url, {
      method: "OPTIONS",
      headers: {
        Origin: "https://beancount.io",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
      },
    });

    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(
      "https://beancount.io",
    );
  });
});

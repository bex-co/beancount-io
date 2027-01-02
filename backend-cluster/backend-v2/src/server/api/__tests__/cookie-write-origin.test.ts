/**
 * Which pages may write to REST with the sign-in cookie, and which reads do not
 * take it at all. Driven over HTTP through the real composition root
 * (`assembleApi`), so the cookie is resolved and every route is mounted as in
 * production; only Redis, the language model and the layers below the routes
 * are stand-ins.
 */
import "reflect-metadata";

jest.mock("@/foundation/redis/redis-counter", () => ({
  incrementInWindow: async () => ({ count: 1, resetInMs: 60_000 }),
}));
jest.mock("@/features/llm/utils/fallback-language-model", () => ({
  ...jest.requireActual("@/features/llm/utils/fallback-language-model"),
  createFallbackLanguageModel: () => mockModel,
}));

import http from "node:http";
import type { AddressInfo } from "node:net";
import Koa from "koa";
import Router from "@koa/router";
import type {
  LanguageModelV4,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { config as baseConfig, type AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { COOKIE_NAME } from "@/shared/cookie-utils";
import { asyncContextMiddleware } from "@/server/middleware/async-context-middleware";
import { bodyParserMiddleware } from "@/server/middleware/body-parser-middleware";
import { assembleApi, type ApiManifest } from "../composition-root";

const SESSION = "session-token";
const LOGOUT = "/api-gateway/v1/logout";
const APPROVE = "/api-gateway/v1/ledgers/alice/main/pull-requests/7/approve";
const CONSENT = "/api-gateway/oauth/interaction/some-uid/login";
const GIT_HOST = "https://git.beancount.io";

const cookie = { cookie: `${COOKIE_NAME}=${SESSION}` };
const form = { "content-type": "application/x-www-form-urlencoded" };

/** A question to either AI route, as a page's form can send it. */
const QUESTION = new URLSearchParams({
  ledgerId: "alice/main",
  "messages[0][id]": "u1",
  "messages[0][role]": "user",
  "messages[0][content]": "What did I spend on rent?",
  "messages[0][parts][0][type]": "text",
  "messages[0][parts][0][text]": "What did I spend on rent?",
}).toString();

const FOREIGN_PAGES: [string, Record<string, string>][] = [
  ["a sibling host", { origin: GIT_HOST, "sec-fetch-site": "same-site" }],
  ["a sibling host, in a browser without Sec-Fetch-Site", { origin: GIT_HOST }],
  [
    "a page that hides its origin, in a browser without Sec-Fetch-Site",
    { origin: "null" },
  ],
  [
    "another site",
    { origin: "https://example.org", "sec-fetch-site": "cross-site" },
  ],
];

const OWN_PAGES: [string, Record<string, string>][] = [
  ["the dashboard", { origin: "https://beancount.io" }],
  [
    "the dashboard on another host than the API",
    { origin: "https://beancount.io", "sec-fetch-site": "same-site" },
  ],
  [
    "a dashboard opened at another address than DASHBOARD_URL",
    { origin: "https://books.example.com", "sec-fetch-site": "same-origin" },
  ],
  [
    "the same over plain HTTP, where browsers send no Sec-Fetch-Site",
    { origin: "http://192.168.1.5:3000", host: "192.168.1.5:3000" },
  ],
  [
    "the same behind a proxy that rewrites Host",
    {
      origin: "http://192.168.1.5:3000",
      host: "backend-v2:4104",
      "x-forwarded-host": "192.168.1.5:3000",
    },
  ],
  ["a client that sends no Origin", {}],
];

/**
 * The mounts whose writes never act on the sign-in cookie, by feature or by
 * `METHOD path`, and what they authenticate with instead.
 */
const NO_COOKIE_WRITES: Record<string, string> = {
  admin: "the admin key",
  stripe: "the webhook signature",
  plaid: "the webhook signature",
  "store-billing": "the store's signed notification",
  "ai-agent-mcp": "a bearer token for the MCP resource",
  "ai-agent-mcp-archive": "a bearer token for the MCP resource",
  "gitea-git-proxy": "Git's basic-auth credentials",
  // Takes the cookie, but Apollo refuses any request a page can send without
  // a preflight, from every origin (see the GraphQL test below).
  "graphql-transport": "Apollo's request checks",
  // Apps on any site send people to the authorization endpoint. The cookie
  // only narrows whom the provider's own session may stand for; approving
  // is the interaction route, which is swept.
  "ALL /api-gateway/oauth/{*path}": "the provider's own session",
};

const liveSessions = new Set<string>();
/** Every service or workflow method a request reached, and each model call. */
const reached: string[] = [];

/** Answers every turn with nothing, for one token each way. */
const mockModel = {
  specificationVersion: "v4",
  provider: "fake",
  modelId: "fake",
  supportedUrls: {},
  doStream: async () => {
    reached.push("model");
    return {
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({
            type: "finish",
            finishReason: { unified: "stop", raw: undefined },
            usage: {
              inputTokens: {
                total: 1,
                noCache: 1,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
          });
          controller.close();
        },
      }),
    };
  },
  doGenerate: async () => {
    throw new Error("the agent streams");
  },
} satisfies LanguageModelV4;

/** Records each call by its path; `known` members answer for themselves. */
function recorder(name: string, known: Record<string, unknown> = {}): unknown {
  return new Proxy(function stub() {}, {
    get: (_target, prop) => {
      if (prop === "then" || typeof prop === "symbol") return undefined;
      return prop in known ? known[prop] : recorder(`${name}.${prop}`);
    },
    apply: async () => {
      reached.push(name);
      return { success: true };
    },
  });
}

const layers = recorder("layers", {
  database: {
    db: {},
    models: recorder("models", {
      jwt: {
        verify: async (_db: unknown, token: string) =>
          liveSessions.has(token)
            ? { userId: "usr_alice", tokenId: "tok_alice" }
            : null,
        isCliSession: () => false,
      },
      user: {
        getById: async () => ({ id: "usr_alice", isBlocked: false }),
      },
    }),
  },
  services: recorder("services", {
    auth: { logout: async (token: string) => liveSessions.delete(token) },
  }),
  workflows: recorder("workflows"),
}) as AppLayers;

const config = {
  ...baseConfig,
  dashboard: { ...baseConfig.dashboard, url: "https://beancount.io" },
  gitea: { ...baseConfig.gitea, hostname: "git.beancount.io" },
} as AppConfig;

let server: http.Server;
let manifest: ApiManifest;

beforeAll(async () => {
  const router = new Router();
  manifest = await assembleApi(http.createServer(), router, {
    layers,
    config,
  });
  const app = new Koa();
  app.silent = true;
  app.use(bodyParserMiddleware());
  app.use(asyncContextMiddleware);
  app.use(router.routes()).use(router.allowedMethods());
  server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  liveSessions.clear();
  liveSessions.add(SESSION);
  reached.length = 0;
});

/** Sends exactly `headers`; `fetch` would not let a test choose `Host`. */
function send(
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string,
): Promise<{ status?: number; code?: string }> {
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: "127.0.0.1", port, method, path, headers },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          let code: string | undefined;
          try {
            code = JSON.parse(Buffer.concat(chunks).toString()).error?.code;
          } catch {
            // Not a JSON body, so it carries no error code.
          }
          resolve({ status: response.statusCode, code });
        });
      },
    );
    request.on("error", reject);
    request.end(body);
  });
}

const REFUSED = { status: 403, code: "FORBIDDEN" };

describe("writes signed in by the cookie", () => {
  it.each(FOREIGN_PAGES)(
    "refuses a form sent by %s, and nothing changes",
    async (_name, page) => {
      const headers = { ...cookie, ...form, ...page };

      expect(await send("POST", LOGOUT, headers)).toEqual(REFUSED);
      expect(await send("POST", APPROVE, headers)).toEqual(REFUSED);
      // An OAuth approval, before the interaction is read.
      expect(await send("POST", CONSENT, headers, "decision=allow")).toEqual(
        REFUSED,
      );

      expect(liveSessions.has(SESSION)).toBe(true);
      expect(reached).toEqual([]);
    },
  );

  it("holds for every route that is not a read and takes the cookie", async () => {
    const writes = manifest.restMounts.filter(
      ({ feature, method, path }) =>
        !["GET", "HEAD"].includes(method) &&
        !(feature in NO_COOKIE_WRITES) &&
        !(`${method} ${path}` in NO_COOKIE_WRITES),
    );
    expect(writes.map(({ path }) => path)).toContain(
      "/api-gateway/oauth/interaction/{uid}/login",
    );

    const passed: string[] = [];
    for (const { method, path } of writes) {
      const answer = await send(
        method,
        path.replace(/\{\*?[A-Za-z0-9_]+\}/g, "1"),
        {
          ...cookie,
          ...form,
          origin: GIT_HOST,
          "sec-fetch-site": "same-site",
        },
      );
      if (answer.status !== 403) passed.push(`${method} ${path}`);
    }

    expect(passed).toEqual([]);
    expect(reached).toEqual([]);
  });

  it.each(OWN_PAGES)("accepts one from %s", async (_name, page) => {
    const headers = { ...cookie, ...page };

    expect((await send("POST", APPROVE, headers)).status).toBe(200);
    expect(reached).toEqual(["workflows.pullRequest.approvePullRequest"]);
    expect((await send("POST", LOGOUT, headers)).status).toBe(200);
    expect(liveSessions.has(SESSION)).toBe(false);
  });

  it("does not ask where a bearer call came from, even beside a cookie", async () => {
    const page = { origin: GIT_HOST, "sec-fetch-site": "same-site" };
    const bearer = { authorization: `Bearer ${SESSION}` };

    expect((await send("POST", APPROVE, { ...bearer, ...page })).status).toBe(
      200,
    );
    expect(
      (await send("POST", LOGOUT, { ...cookie, ...bearer, ...page })).status,
    ).toBe(200);
  });

  it("does not refuse a read", async () => {
    const answer = await send("GET", "/api-gateway/v1/api-keys", {
      ...cookie,
      origin: GIT_HOST,
      "sec-fetch-site": "same-site",
    });

    expect(answer.status).not.toBe(403);
  });
});

it("GraphQL refuses a form signed in by the cookie, from any page", async () => {
  for (const [, page] of [...FOREIGN_PAGES, ...OWN_PAGES]) {
    const answer = await send(
      "POST",
      "/api-gateway/",
      { ...cookie, ...form, ...page },
      "query=mutation%7Blogout%7D",
    );
    expect(answer.status).toBe(400);
  }
  expect(reached).toEqual([]);
});

describe.each([
  [
    "/api-gateway/v1/ledgers/alice/main/bank-transactions/suggested-categories",
    "services.plaidItem.suggestCategories",
  ],
  [
    "/api-gateway/v1/ledgers/alice/main/banks/pitm_1/suggested-mapping",
    "services.plaidItem.suggestAccountMapping",
  ],
])("the AI suggestions at %s", (path, serviceCall) => {
  // Browsers send no `Origin` with any of these.
  const browserReads: [string, Record<string, string>][] = [
    [
      "a navigation from another site",
      { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" },
    ],
    ["a page on a sibling host", { "sec-fetch-site": "same-site" }],
    [
      "an image on the same origin",
      { "sec-fetch-site": "same-origin", "sec-fetch-dest": "image" },
    ],
    ["a client that says nothing about itself", {}],
  ];

  it.each(browserReads)(
    "refuse the cookie alone from %s, before the service",
    async (_name, page) => {
      const headers = { ...cookie, ...page };

      expect(await send("GET", path, headers)).toEqual(REFUSED);
      // The router answers HEAD from the GET route; it has no body to read.
      expect((await send("HEAD", path, headers)).status).toBe(403);
      expect(reached).toEqual([]);
    },
  );

  it("refuse the cookie before they check the request", async () => {
    expect(await send("GET", `${path}?unknown=1`, cookie)).toEqual(REFUSED);
  });

  it("ask a cookie whose session ended for a credential", async () => {
    liveSessions.clear();

    expect((await send("GET", path, cookie)).status).toBe(401);
    expect(reached).toEqual([]);
  });

  it.each([
    ["a bearer token", { authorization: `Bearer ${SESSION}` }],
    ["an x-api-key", { "x-api-key": SESSION }],
  ])("answer %s, also beside the cookie", async (_name, credential) => {
    expect((await send("GET", path, credential)).status).toBe(200);
    expect((await send("GET", path, { ...cookie, ...credential })).status).toBe(
      200,
    );
    expect(reached).toEqual([serviceCall, serviceCall]);
  });
});

describe("an OAuth approval signed in by the cookie", () => {
  it("reaches the interaction when sent with neither header, as the dashboard server forwards it", async () => {
    const answer = await send(
      "POST",
      CONSENT,
      { ...cookie, ...form, "x-forwarded-host": "beancount.io" },
      "decision=allow",
    );

    // No interaction cookie, so the provider finds no interaction to approve.
    expect(answer.status).toBe(400);
  });
});

describe.each([
  ["/api-gateway/agent", "model"],
  ["/api-gateway/ai/openai/chat/completions", "services.llm.invokeOpenAI"],
])("a question to %s", (path, modelCall) => {
  it.each(FOREIGN_PAGES)(
    "signed in by the cookie is refused from %s, with no model call and no charge",
    async (_name, page) => {
      const headers = { ...cookie, ...form, ...page };

      expect(await send("POST", path, headers, QUESTION)).toEqual(REFUSED);
      expect(reached).toEqual([]);
    },
  );

  it.each(OWN_PAGES)(
    "signed in by the cookie is answered from %s",
    async (_name, page) => {
      const headers = { ...cookie, ...form, ...page };

      expect((await send("POST", path, headers, QUESTION)).status).toBe(200);
      expect(reached).toContain(modelCall);
    },
  );

  it.each([
    ["a bearer token", { authorization: `Bearer ${SESSION}` }],
    [
      "a bearer token beside the cookie",
      { ...cookie, authorization: `Bearer ${SESSION}` },
    ],
  ])("with %s is answered from any page", async (_name, credential) => {
    const page = { origin: GIT_HOST, "sec-fetch-site": "same-site" };
    const headers = { ...credential, ...form, ...page };

    expect((await send("POST", path, headers, QUESTION)).status).toBe(200);
    expect(reached).toContain(modelCall);
  });
});

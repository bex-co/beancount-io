import http from "http";
import type { AddressInfo } from "net";
import Koa from "koa";
import Router from "@koa/router";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { isAllowedOrigin } from "@/server/api/allowed-origin";
import { resolveIdentity } from "@/server/api/identity";
import { setMcpRoute } from "../mcp-route";

jest.mock("@/server/api/identity", () => ({
  ...jest.requireActual("@/server/api/identity"),
  resolveIdentity: jest.fn(),
}));
jest.mock("@/server/api/rate-limit", () => ({
  setRouteRateLimitPolicy: jest.fn(),
}));

// A self-hosted stack whose dashboard lives outside beancount.io.
const config = {
  oauth: { issuer: "https://books.example.com" },
  dashboard: { url: "https://books.example.com" },
} as AppConfig;

describe("isAllowedOrigin", () => {
  it.each([
    "https://books.example.com",
    "http://localhost:3000",
    "https://localhost:3000",
    "http://127.0.0.1:42601",
  ])("trusts %s", (origin) =>
    expect(isAllowedOrigin(origin, config)).toBe(true),
  );

  it.each([
    "https://evil.example",
    "https://beancount.io.evil.example",
    "https://beancount.io",
    "https://sub.beancount.io",
    "https://git.beancount.io",
    "http://beancount.io",
    "http://sub.beancount.io",
    "javascript://beancount.io/%0aalert(1)",
    "https://evil@beancount.io",
    "https://beancount.io/evil?a=1",
    "https://beancount.io/",
    "null",
    "not a url",
  ])("refuses %s", (origin) =>
    expect(isAllowedOrigin(origin, config)).toBe(false),
  );
});

describe("MCP route Origin validation", () => {
  let server: http.Server;
  let url: string;
  const buildMcpServer = jest.fn();

  beforeAll(async () => {
    const router = new Router();
    setMcpRoute(router, {} as AppLayers, config, buildMcpServer);
    const app = new Koa();
    app.use(router.routes());
    server = http.createServer(app.callback());
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api-gateway/mcp`;
  });
  afterAll(() => new Promise((r) => server.close(r)));
  beforeEach(() => {
    buildMcpServer.mockClear();
    (resolveIdentity as jest.Mock).mockResolvedValue({
      userId: "u",
      method: "oauth",
    });
  });

  const post = (origin?: string) =>
    fetch(url, { method: "POST", headers: origin ? { Origin: origin } : {} });

  it.each([
    "https://evil.example",
    "null",
    "https://beancount.io",
    "https://sub.beancount.io",
    "http://beancount.io",
    "http://sub.beancount.io",
    "javascript://beancount.io/%0aalert(1)",
    "https://evil@beancount.io",
    "https://beancount.io/evil?a=1",
    "https://beancount.io/",
    "http://books.example.com",
    "https://x.books.example.com",
  ])("answers 403 for Origin %s before any server is built", async (origin) => {
    const res = await post(origin);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32000 },
    });
    expect(buildMcpServer).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    "http://localhost:3000",
    "https://localhost:3000",
    "http://127.0.0.1:42601",
    // The operator's own dashboard, which is outside beancount.io here.
    "https://books.example.com",
  ])("does not refuse Origin %s", async (origin) => {
    expect((await post(origin)).status).not.toBe(403);
  });

  it("does not refuse a beancount.io Origin that EXTRA_ALLOWED_ORIGINS lists", async () => {
    const original = process.env.EXTRA_ALLOWED_ORIGINS;
    process.env.EXTRA_ALLOWED_ORIGINS = "https://sub.beancount.io";
    try {
      expect((await post("https://sub.beancount.io")).status).not.toBe(403);
      expect((await post("https://beancount.io")).status).toBe(403);
    } finally {
      if (original === undefined) delete process.env.EXTRA_ALLOWED_ORIGINS;
      else process.env.EXTRA_ALLOWED_ORIGINS = original;
    }
  });

  it("does not refuse a beancount.io Origin when DASHBOARD_URL is on beancount.io", async () => {
    const original = config.dashboard;
    config.dashboard = { ...original, url: "https://beancount.io" };
    try {
      expect((await post("https://sub.beancount.io")).status).not.toBe(403);
    } finally {
      config.dashboard = original;
    }
  });

  it("keeps the 401 discovery hint for an anonymous foreign Origin", async () => {
    (resolveIdentity as jest.Mock).mockResolvedValue(null);
    const res = await post("https://evil.example");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("resource_metadata");
  });
});

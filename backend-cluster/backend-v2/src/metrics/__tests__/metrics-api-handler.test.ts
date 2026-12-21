import "reflect-metadata";
import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import fetch from "node-fetch";
import { setMetricHandler } from "../metrics-api-handler";
import { getMetrics } from "../index";
import { logger } from "@/shared/logger";

// Mock dependencies
jest.mock("node-fetch");
jest.mock("../index", () => ({
  getMetrics: jest.fn(),
}));
jest.mock("@/shared/logger", () => ({
  logger: {
    warn: jest.fn(),
    debug: jest.fn(),
  },
}));

const mockFetch = fetch as jest.MockedFunction<typeof fetch>;
const mockGetMetrics = getMetrics as jest.MockedFunction<typeof getMetrics>;

describe("Metrics API Handler", () => {
  let router: Router;
  let mockConfig: Partial<{
    metricsApiToken: string;
    favaApi: { baseUrl: string };
  }>;

  beforeEach(() => {
    jest.clearAllMocks();
    router = new Router();
    mockConfig = {
      metricsApiToken: "test-api-key",
      favaApi: {
        baseUrl: "http://localhost:5000",
      },
    };
  });

  describe("setMetricHandler", () => {
    it("should register /metrics/backend route", () => {
      setMetricHandler(router, mockConfig as never);

      const routes = router.stack.map((layer) => layer.path);
      expect(routes).toContain("/metrics/backend");
    });

    it("should register /metrics/ledger route", () => {
      setMetricHandler(router, mockConfig as never);

      const routes = router.stack.map((layer) => layer.path);
      expect(routes).toContain("/metrics/ledger");
    });
  });

  describe("/metrics/backend endpoint", () => {
    it("should return metrics when authenticated with valid API key", async () => {
      const mockMetrics = "# HELP test_metric\ntest_metric 1";
      mockGetMetrics.mockResolvedValue(mockMetrics);

      setMetricHandler(router, mockConfig as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: { "x-api-key": "test-api-key" },
        set: jest.fn(),
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/backend",
      );
      await route!.stack[1](ctx as Router.RouterContext, jest.fn());

      expect(ctx.body).toBe(mockMetrics);
      expect(ctx.set).toHaveBeenCalledWith(
        "Content-Type",
        "text/plain; version=0.0.4; charset=utf-8",
      );
    });

    it("should return metrics when authenticated with Bearer token", async () => {
      const mockMetrics = "# HELP test_metric\ntest_metric 1";
      mockGetMetrics.mockResolvedValue(mockMetrics);

      setMetricHandler(router, mockConfig as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: { authorization: "Bearer test-api-key" },
        set: jest.fn(),
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/backend",
      );
      await route!.stack[1](ctx as Router.RouterContext, jest.fn());

      expect(ctx.body).toBe(mockMetrics);
    });

    it("should return 401 when API key is missing", async () => {
      setMetricHandler(router, mockConfig as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: {},
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/backend",
      );
      await route!.stack[0](ctx as Router.RouterContext, jest.fn());

      expect(ctx.status).toBe(401);
      expect(ctx.body).toBe("Unauthorized: Invalid or missing API token");
    });

    it("should return 401 when API key is invalid", async () => {
      setMetricHandler(router, mockConfig as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: { "x-api-key": "wrong-key" },
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/backend",
      );
      await route!.stack[0](ctx as Router.RouterContext, jest.fn());

      expect(ctx.status).toBe(401);
      expect(ctx.body).toBe("Unauthorized: Invalid or missing API token");
    });

    it("should return 404 when API key is not configured", async () => {
      const configWithoutKey = {
        ...mockConfig,
        metricsApiToken: "",
      };

      setMetricHandler(router, configWithoutKey as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: {},
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/backend",
      );
      await route!.stack[0](ctx as Router.RouterContext, jest.fn());

      expect(ctx.status).toBe(404);
      expect(ctx.body).toBe("Not Found");
      expect(logger.warn).toHaveBeenCalledWith(
        "API key not configured, metrics endpoints are disabled",
      );
    });

    it("should return 500 when getMetrics throws error", async () => {
      mockGetMetrics.mockRejectedValue(new Error("Metrics error"));

      setMetricHandler(router, mockConfig as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: { "x-api-key": "test-api-key" },
        set: jest.fn(),
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/backend",
      );
      await route!.stack[1](ctx as Router.RouterContext, jest.fn());

      expect(ctx.status).toBe(500);
      expect(ctx.body).toBe("Error generating metrics: Metrics error");
    });

    it("should handle case-insensitive Bearer token", async () => {
      const mockMetrics = "# HELP test_metric\ntest_metric 1";
      mockGetMetrics.mockResolvedValue(mockMetrics);

      setMetricHandler(router, mockConfig as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: { authorization: "bearer test-api-key" },
        set: jest.fn(),
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/backend",
      );
      await route!.stack[1](ctx as Router.RouterContext, jest.fn());

      expect(ctx.body).toBe(mockMetrics);
    });
  });

  describe("/metrics/ledger endpoint", () => {
    it("should proxy metrics from upstream when authenticated", async () => {
      const mockMetrics = "# HELP ledger_metric\nledger_metric 1";
      const mockResponse = {
        ok: true,
        status: 200,
        statusText: "OK",
        text: jest.fn().mockResolvedValue(mockMetrics),
      };
      mockFetch.mockResolvedValue(mockResponse as never);

      setMetricHandler(router, mockConfig as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: { "x-api-key": "test-api-key" },
        set: jest.fn(),
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/ledger",
      );
      await route!.stack[1](ctx as Router.RouterContext, jest.fn());

      expect(mockFetch).toHaveBeenCalledWith("http://localhost:5000/metrics");
      expect(ctx.body).toBe(mockMetrics);
      expect(ctx.set).toHaveBeenCalledWith(
        "Content-Type",
        "text/plain; version=0.0.4; charset=utf-8",
      );
      expect(logger.debug).toHaveBeenCalledWith(
        "Fetching ledger metrics from upstream",
        { upstreamUrl: "http://localhost:5000/metrics" },
      );
    });

    it("should return 401 when API key is missing", async () => {
      setMetricHandler(router, mockConfig as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: {},
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/ledger",
      );
      await route!.stack[0](ctx as Router.RouterContext, jest.fn());

      expect(ctx.status).toBe(401);
      expect(ctx.body).toBe("Unauthorized: Invalid or missing API token");
    });

    it("should handle upstream error response", async () => {
      const mockResponse = {
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
      };
      mockFetch.mockResolvedValue(mockResponse as never);

      setMetricHandler(router, mockConfig as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: { "x-api-key": "test-api-key" },
        set: jest.fn(),
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/ledger",
      );
      await route!.stack[1](ctx as Router.RouterContext, jest.fn());

      expect(ctx.status).toBe(500);
      expect(ctx.body).toBe(
        "Error fetching upstream metrics: Internal Server Error",
      );
    });

    it("should handle network error", async () => {
      mockFetch.mockRejectedValue(new Error("Network error"));

      setMetricHandler(router, mockConfig as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: { "x-api-key": "test-api-key" },
        set: jest.fn(),
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/ledger",
      );
      await route!.stack[1](ctx as Router.RouterContext, jest.fn());

      expect(ctx.status).toBe(500);
      expect(ctx.body).toBe("Error proxying upstream metrics: Network error");
    });

    it("should return 404 when API key is not configured", async () => {
      const configWithoutKey = {
        ...mockConfig,
        metricsApiToken: "",
      };

      setMetricHandler(router, configWithoutKey as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: {},
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/ledger",
      );
      await route!.stack[0](ctx as Router.RouterContext, jest.fn());

      expect(ctx.status).toBe(404);
      expect(ctx.body).toBe("Not Found");
    });

    it("should handle different upstream base URLs", async () => {
      const mockMetrics = "# HELP ledger_metric\nledger_metric 1";
      const mockResponse = {
        ok: true,
        status: 200,
        statusText: "OK",
        text: jest.fn().mockResolvedValue(mockMetrics),
      };
      mockFetch.mockResolvedValue(mockResponse as never);

      const customConfig = {
        ...mockConfig,
        favaApi: { baseUrl: "https://custom.example.com" },
      };

      setMetricHandler(router, customConfig as never);

      const ctx: Partial<Router.RouterContext> = {
        headers: { "x-api-key": "test-api-key" },
        set: jest.fn(),
      };

      const route = router.stack.find(
        (layer) => layer.path === "/metrics/ledger",
      );
      await route!.stack[1](ctx as Router.RouterContext, jest.fn());

      expect(mockFetch).toHaveBeenCalledWith(
        "https://custom.example.com/metrics",
      );
    });
  });
});

// The token check through a real Koa app over HTTP, so each case proves the
// status a Prometheus scraper actually sees.
describe("metrics token check over HTTP", () => {
  const TOKEN = "test-api-key";
  const SAME_LENGTH_WRONG_TOKEN = "test-api-kez";
  const servers: http.Server[] = [];

  async function serve(metricsApiToken: string): Promise<string> {
    const router = new Router();
    setMetricHandler(router, {
      metricsApiToken,
      favaApi: { baseUrl: "http://localhost:5000" },
    } as never);
    const app = new Koa();
    app.use(router.routes());
    const server = http.createServer(app.callback());
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as { port: number };
    return `http://127.0.0.1:${port}`;
  }

  const get = (base: string, path: string, headers: Record<string, string>) =>
    globalThis.fetch(`${base}${path}`, { headers });

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetMetrics.mockResolvedValue("backend_metric 1");
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      text: async () => "ledger_metric 1",
    } as never);
  });

  afterAll(async () => {
    await Promise.all(
      servers.map((server) => new Promise((resolve) => server.close(resolve))),
    );
  });

  it("uses a wrong token that differs from the real one only in its last character", () => {
    expect(SAME_LENGTH_WRONG_TOKEN).toHaveLength(TOKEN.length);
    expect(SAME_LENGTH_WRONG_TOKEN).not.toBe(TOKEN);
  });

  describe.each(["/metrics/backend", "/metrics/ledger"])("%s", (path) => {
    let base: string;

    beforeAll(async () => {
      base = await serve(TOKEN);
    });

    it.each([
      ["an x-api-key header", { "x-api-key": TOKEN }],
      ["a Bearer authorization header", { authorization: `Bearer ${TOKEN}` }],
    ])(
      "serves metrics to a caller sending the token in %s",
      async (_label, headers) => {
        const response = await get(base, path, headers);
        expect(response.status).toBe(200);
        expect(await response.text()).toMatch(/_metric 1$/);
      },
    );

    it.each([
      ["an x-api-key header", { "x-api-key": SAME_LENGTH_WRONG_TOKEN }],
      [
        "a Bearer authorization header",
        { authorization: `Bearer ${SAME_LENGTH_WRONG_TOKEN}` },
      ],
    ])(
      "refuses a same-length wrong token sent in %s",
      async (_label, headers) => {
        const response = await get(base, path, headers);
        expect(response.status).toBe(401);
        expect(mockGetMetrics).not.toHaveBeenCalled();
        expect(mockFetch).not.toHaveBeenCalled();
      },
    );

    it("refuses a request without a token", async () => {
      const response = await get(base, path, {});
      expect(response.status).toBe(401);
    });

    it("answers 404 when no metrics token is configured", async () => {
      const unconfigured = await serve("");
      const response = await get(unconfigured, path, { "x-api-key": TOKEN });
      expect(response.status).toBe(404);
    });
  });
});

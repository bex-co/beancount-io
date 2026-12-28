import "reflect-metadata";
import http from "node:http";
import type { AddressInfo } from "node:net";
import Router from "@koa/router";
import Koa, { Context, Next } from "koa";
import { restMetricsMiddleware } from "../koa-middleware";
import {
  httpRequestDuration,
  httpRequestTotal,
  httpRequestInProgress,
} from "../metrics-definitions";

// Mock the metrics
jest.mock("../metrics-definitions", () => ({
  httpRequestDuration: {
    observe: jest.fn(),
  },
  httpRequestTotal: {
    inc: jest.fn(),
  },
  httpRequestInProgress: {
    inc: jest.fn(),
    dec: jest.fn(),
  },
}));

describe("restMetricsMiddleware", () => {
  let middleware: ReturnType<typeof restMetricsMiddleware>;
  let mockContext: Partial<Context>;
  let mockNext: jest.Mock<Promise<void>>;

  beforeEach(() => {
    jest.clearAllMocks();
    middleware = restMetricsMiddleware();
    mockNext = jest.fn().mockResolvedValue(undefined);
    mockContext = {
      method: "GET",
      path: "/api/users",
      status: 200,
      matched: [{ path: "/api/users", methods: ["GET", "POST"] }],
    };
  });

  it("should record metrics for successful request", async () => {
    await middleware(mockContext as Context, mockNext as Next);

    expect(httpRequestInProgress.inc).toHaveBeenCalledWith();
    expect(httpRequestDuration.observe).toHaveBeenCalledWith(
      {
        method: "GET",
        route: "/api/users",
        status_code: "200",
      },
      expect.any(Number),
    );
    expect(httpRequestTotal.inc).toHaveBeenCalledWith({
      method: "GET",
      route: "/api/users",
      status_code: "200",
    });
    expect(httpRequestInProgress.dec).toHaveBeenCalledWith();
  });

  it("should record error metrics when next throws error", async () => {
    const error = new Error("Test error");
    mockNext.mockRejectedValue(error);
    mockContext.status = 500;

    await expect(
      middleware(mockContext as Context, mockNext as Next),
    ).rejects.toThrow("Test error");

    expect(httpRequestDuration.observe).toHaveBeenCalledWith(
      expect.objectContaining({
        status_code: "500",
      }),
      expect.any(Number),
    );
    expect(httpRequestTotal.inc).toHaveBeenCalledWith(
      expect.objectContaining({
        status_code: "500",
      }),
    );
    expect(httpRequestInProgress.dec).toHaveBeenCalledWith();
  });

  it("should use default status 500 when status is not set on error", async () => {
    const error = new Error("Test error");
    mockNext.mockRejectedValue(error);
    mockContext.status = undefined;

    await expect(
      middleware(mockContext as Context, mockNext as Next),
    ).rejects.toThrow("Test error");

    expect(httpRequestDuration.observe).toHaveBeenCalledWith(
      expect.objectContaining({
        status_code: "500",
      }),
      expect.any(Number),
    );
    expect(httpRequestTotal.inc).toHaveBeenCalledWith(
      expect.objectContaining({
        status_code: "500",
      }),
    );
  });

  it("should handle error without constructor name", async () => {
    const error = { message: "Test error" };
    mockNext.mockRejectedValue(error);
    mockContext.status = 500;

    await expect(
      middleware(mockContext as Context, mockNext as Next),
    ).rejects.toEqual(error);

    expect(httpRequestDuration.observe).toHaveBeenCalledWith(
      expect.objectContaining({
        status_code: "500",
      }),
      expect.any(Number),
    );
    expect(httpRequestTotal.inc).toHaveBeenCalledWith(
      expect.objectContaining({
        status_code: "500",
      }),
    );
  });

  it("should record metrics for POST request", async () => {
    mockContext.method = "POST";
    mockContext.path = "/api/users";
    mockContext.status = 201;

    await middleware(mockContext as Context, mockNext as Next);

    expect(httpRequestDuration.observe).toHaveBeenCalledWith(
      {
        method: "POST",
        route: "/api/users",
        status_code: "201",
      },
      expect.any(Number),
    );
  });

  it("should always decrement in-progress counter in finally block", async () => {
    await middleware(mockContext as Context, mockNext as Next);

    expect(httpRequestInProgress.dec).toHaveBeenCalledTimes(1);
  });

  it("should decrement in-progress counter even when error occurs", async () => {
    mockNext.mockRejectedValue(new Error("Test error"));
    mockContext.status = 500;

    await expect(
      middleware(mockContext as Context, mockNext as Next),
    ).rejects.toThrow();

    expect(httpRequestInProgress.dec).toHaveBeenCalledTimes(1);
  });

  it("should skip metrics collection for /metrics endpoints", async () => {
    mockContext.path = "/metrics";

    await middleware(mockContext as Context, mockNext as Next);

    expect(mockNext).toHaveBeenCalledTimes(1);
    expect(httpRequestInProgress.inc).not.toHaveBeenCalled();
    expect(httpRequestDuration.observe).not.toHaveBeenCalled();
    expect(httpRequestTotal.inc).not.toHaveBeenCalled();
    expect(httpRequestInProgress.dec).not.toHaveBeenCalled();
  });

  it("should skip metrics collection for /api-gateway/ endpoints", async () => {
    mockContext.path = "/api-gateway/";

    await middleware(mockContext as Context, mockNext as Next);

    expect(mockNext).toHaveBeenCalledTimes(1);
    expect(httpRequestInProgress.inc).not.toHaveBeenCalled();
    expect(httpRequestDuration.observe).not.toHaveBeenCalled();
    expect(httpRequestTotal.inc).not.toHaveBeenCalled();
    expect(httpRequestInProgress.dec).not.toHaveBeenCalled();
  });

  it("should record metrics for 404 not found", async () => {
    mockContext.status = 404;

    await middleware(mockContext as Context, mockNext as Next);

    expect(httpRequestTotal.inc).toHaveBeenCalledWith({
      status_code: "404",
      route: "/api/users",
      method: "GET",
    });
  });

  it("should record metrics for 401 unauthorized", async () => {
    mockContext.status = 401;

    await middleware(mockContext as Context, mockNext as Next);

    expect(httpRequestTotal.inc).toHaveBeenCalledWith({
      status_code: "401",
      route: "/api/users",
      method: "GET",
    });
  });

  it("should record metrics for 400 bad request", async () => {
    mockContext.status = 400;

    await middleware(mockContext as Context, mockNext as Next);

    expect(httpRequestTotal.inc).toHaveBeenCalledWith({
      status_code: "400",
      route: "/api/users",
      method: "GET",
    });
  });

  it("should record metrics for successful 2xx requests", async () => {
    mockContext.status = 200;

    await middleware(mockContext as Context, mockNext as Next);

    expect(httpRequestTotal.inc).toHaveBeenCalledWith({
      status_code: "200",
      route: "/api/users",
      method: "GET",
    });
  });

  it("labels a request by its route's template, never by its own path", async () => {
    const router = new Router();
    router.use(async (_ctx, next) => next());
    router.all("/git{/*path}", (ctx) => {
      ctx.status = 200;
    });
    router.get("/limits/:username", (ctx) => {
      ctx.status = 200;
    });
    const app = new Koa();
    app.use(restMetricsMiddleware());
    app.use(router.routes());
    const server = http.createServer(app.callback());
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    const routeOf = async (path: string, method = "GET") => {
      await fetch(`http://127.0.0.1:${port}${path}`, { method });
      return (httpRequestTotal.inc as jest.Mock).mock.lastCall[0].route;
    };

    try {
      expect(await routeOf("/git/alice/books.git/info/refs")).toBe(
        "/git{/*path}",
      );
      expect(await routeOf("/limits/alice")).toBe("/limits/:username");
      expect(await routeOf("/alice/books")).toBe("unmatched");
      expect(await routeOf("/limits/alice", "DELETE")).toBe("unmatched");
    } finally {
      server.close();
    }
  });
});

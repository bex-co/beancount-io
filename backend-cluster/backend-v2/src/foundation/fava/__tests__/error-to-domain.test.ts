import "reflect-metadata";
import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import { GraphQLError } from "graphql";

const counter = jest.fn();
jest.mock("@/foundation/redis/redis-counter", () => ({
  incrementInWindow: (...args: unknown[]) => counter(...args),
}));

import { ApiClient, FavaApiError } from "../api-client";
import { favaApiErrorToDomainError } from "../error-to-domain";
import { RateLimitedError } from "@/shared/errors";
import {
  envelopeFromThrown,
  McpRequestFailure,
  renderErrorText,
} from "@/features/ai-agent/api/mcp-errors";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { restRateLimitMiddleware } from "@/server/rest/rate-limit-middleware";
import { formatError } from "@/server/graphql/format-error";

/**
 * w31-routine/554 — upstream ledger HTTP 429s must preserve a valid Retry-After
 * header onto RateLimitedError across MCP, REST, and GraphQL, and omit it
 * (without pointing MCP callers at a nonexistent `retryAfter` field) when the
 * upstream sent none.
 */
describe("favaApiErrorToDomainError HTTP 429 handling (w31-routine/554)", () => {
  const NOW = Date.parse("2026-12-14T02:00:00.000Z");

  beforeEach(() => {
    counter.mockReset();
    counter.mockResolvedValue({ count: 1, resetInMs: 60_000 });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  async function upstream429DomainError(
    headers: Record<string, string>,
    error = "Too many requests",
  ): Promise<RateLimitedError> {
    const customFetch = jest.fn(async () => {
      return new Response(
        JSON.stringify({ success: false, error, code: null, details: null }),
        {
          status: 429,
          headers: { "Content-Type": "application/json", ...headers },
        },
      );
    }) as unknown as typeof fetch;
    const client = new ApiClient({ baseUrl: "http://ledger", customFetch });
    const caught = await client
      .request({ path: "/v1/journal", method: "GET", format: "json" })
      .catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(FavaApiError);
    const domain = favaApiErrorToDomainError(
      caught as FavaApiError,
      "read journal",
    );
    expect(domain).toBeInstanceOf(RateLimitedError);
    return domain as RateLimitedError;
  }

  async function callRestWith(domain: RateLimitedError): Promise<{
    status: number;
    retryAfter: string | null;
    body: {
      ok: boolean;
      error: { code: string; metadata?: Record<string, unknown> };
    };
  }> {
    const app = new Koa();
    const router = new Router();
    router.use(restErrorMiddleware());
    router.use(restRateLimitMiddleware());
    router.get("/x", () => {
      throw domain;
    });
    app.use(router.routes());
    const server = http.createServer(app.callback());
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const res = await fetch(
        `http://127.0.0.1:${(server.address() as { port: number }).port}/x`,
      );
      return {
        status: res.status,
        retryAfter: res.headers.get("retry-after"),
        body: (await res.json()) as {
          ok: boolean;
          error: { code: string; metadata?: Record<string, unknown> };
        },
      };
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it("preserves numeric Retry-After on RateLimitedError across MCP, REST, and GraphQL", async () => {
    const domain = await upstream429DomainError({ "Retry-After": "25" });

    expect(domain.metadata).toMatchObject({ retryAfter: 25 });

    // MCP
    const mcp = envelopeFromThrown(domain, { surface: "resource" });
    expect(mcp.code).toBe("RATE_LIMITED");
    expect(mcp.retryAfter).toBe(25);
    expect(mcp.hint).toContain("`retryAfter`");
    expect(renderErrorText(mcp)).toContain("\nRetry after: 25s");

    // REST
    const rest = await callRestWith(domain);
    expect(rest.status).toBe(429);
    expect(rest.retryAfter).toBe("25");
    expect(rest.body.error).toMatchObject({
      code: "RATE_LIMITED",
      metadata: { retryAfter: 25 },
    });

    // GraphQL
    const gql = formatError(
      { message: domain.message, extensions: {} },
      new GraphQLError(domain.message, {
        originalError: domain,
        path: ["getLedgerJournal"],
      }),
    );
    expect(gql.extensions).toMatchObject({
      code: "RATE_LIMITED",
      retryAfter: 25,
    });
  });

  it("preserves HTTP-date Retry-After on RateLimitedError across MCP, REST, and GraphQL", async () => {
    jest.spyOn(Date, "now").mockReturnValue(NOW);
    const domain = await upstream429DomainError({
      "Retry-After": "Mon, 14 Dec 2026 02:01:00 GMT",
    });

    expect(domain.metadata).toMatchObject({ retryAfter: 60 });

    const mcp = envelopeFromThrown(domain);
    expect(mcp.retryAfter).toBe(60);
    expect(renderErrorText(mcp)).toContain("\nRetry after: 60s");

    const rest = await callRestWith(domain);
    expect(rest.status).toBe(429);
    expect(rest.retryAfter).toBe("60");

    const gql = formatError(
      { message: domain.message, extensions: {} },
      new GraphQLError(domain.message, {
        originalError: domain,
        path: ["getLedgerJournal"],
      }),
    );
    expect(gql.extensions).toMatchObject({
      code: "RATE_LIMITED",
      retryAfter: 60,
    });
  });

  it("omits retryAfter and avoids naming it in MCP hints when upstream 429 sends no Retry-After", async () => {
    const domain = await upstream429DomainError({});

    expect(domain.metadata).not.toHaveProperty("retryAfter");

    const mcp = envelopeFromThrown(domain, { surface: "resource" });
    expect(mcp.code).toBe("RATE_LIMITED");
    expect(mcp.retryAfter).toBeUndefined();
    expect(mcp.hint).not.toContain("retryAfter");
    const failure = new McpRequestFailure(mcp);
    expect(failure.message).not.toContain("Retry after:");
    expect(failure.message).not.toContain("retryAfter");

    const rest = await callRestWith(domain);
    expect(rest.status).toBe(429);
    expect(rest.retryAfter).toBeNull();
    expect(rest.body.error.metadata).not.toHaveProperty("retryAfter");

    const gql = formatError(
      { message: domain.message, extensions: {} },
      new GraphQLError(domain.message, {
        originalError: domain,
        path: ["getLedgerJournal"],
      }),
    );
    expect(gql.extensions).toEqual({
      code: "RATE_LIMITED",
      hint: mcp.hint,
    });
  });

  it("forwards FavaApiError.retryAfter directly on 429 and omits it when absent", () => {
    const withRetry = favaApiErrorToDomainError(
      new FavaApiError("Too many requests", 429, undefined, false, 12),
      "read journal",
    );
    expect(withRetry).toBeInstanceOf(RateLimitedError);
    expect(withRetry.metadata).toMatchObject({ retryAfter: 12 });

    const withoutRetry = favaApiErrorToDomainError(
      new FavaApiError("Too many requests", 429),
      "read journal",
    );
    expect(withoutRetry).toBeInstanceOf(RateLimitedError);
    expect(withoutRetry.metadata).not.toHaveProperty("retryAfter");
  });

  // w31-routine/661: the ledger's full-queue refusal reached every surface as
  // "Too many requests" with the hint for the caller's own write budget.
  it("keeps the ledger's capacity message and says the server is busy, not the caller's budget", async () => {
    const capacity =
      "Ledger processing capacity is full. Please retry shortly.";
    const domain = await upstream429DomainError(
      { "Retry-After": "1" },
      capacity,
    );

    expect(domain.message).toBe(capacity);
    expect(domain.metadata).toMatchObject({ retryAfter: 1 });

    const mcp = envelopeFromThrown(domain);
    expect(mcp).toMatchObject({
      code: "RATE_LIMITED",
      message: capacity,
      retryAfter: 1,
    });
    expect(mcp.hint).toContain("busy");
    expect(mcp.hint).toContain("`retryAfter`");
    expect(mcp.hint).not.toMatch(/budget than writes|batch writes/);
    expect(renderErrorText(mcp)).toContain("\nRetry after: 1s");

    const rest = await callRestWith(domain);
    expect(rest.status).toBe(429);
    expect(rest.retryAfter).toBe("1");
    expect(rest.body.error).toMatchObject({
      code: "RATE_LIMITED",
      message: capacity,
      metadata: { retryAfter: 1, hint: mcp.hint },
    });

    const gql = formatError(
      { message: domain.message, extensions: {} },
      new GraphQLError(domain.message, {
        originalError: domain,
        path: ["getLedgerJournal"],
      }),
    );
    expect(gql.message).toBe(capacity);
    expect(gql.extensions).toMatchObject({
      code: "RATE_LIMITED",
      retryAfter: 1,
      hint: mcp.hint,
    });
  });

  it("falls back to the default message when the ledger's 429 has no body text", () => {
    const bare = favaApiErrorToDomainError(
      new FavaApiError("Unknown API error", 429),
      "read journal",
    );
    expect(bare.message).toBe("Too many requests. Please try again later.");
    const hint = (bare.metadata as { hint?: string }).hint;
    expect(hint).toContain("busy");
    expect(hint).not.toContain("retryAfter");
  });
});

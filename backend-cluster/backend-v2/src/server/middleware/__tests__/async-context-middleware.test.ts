import { Context, Next } from "koa";
import { asyncContextMiddleware } from "../async-context-middleware";
import { getRequestContext, getRequestId } from "@/shared/async-context";
import { ApiClient } from "@/foundation/fava/api-client";
import type { AppConfig } from "@/config/config";
import type { DatabaseLayer } from "@/foundation/composition";
import { resolveIdentity } from "@/server/api/identity";

describe("asyncContextMiddleware", () => {
  let ctx: Partial<Context>;
  let next: Next;

  beforeEach(() => {
    ctx = {
      headers: {},
      state: {},
      set: jest.fn(),
    } as Partial<Context>;
    next = jest.fn().mockResolvedValue(undefined);
  });

  it("should generate a requestId if none provided", async () => {
    await asyncContextMiddleware(ctx as Context, next);

    expect(ctx.state?.requestId).toBeDefined();
    expect(typeof ctx.state?.requestId).toBe("string");
    expect(ctx.set).toHaveBeenCalledWith("X-Request-Id", ctx.state?.requestId);
  });

  it("should use X-Request-Id header if provided", async () => {
    ctx.headers = { "x-request-id": "req-from-header-123" };

    await asyncContextMiddleware(ctx as Context, next);

    expect(ctx.state?.requestId).toBe("req-from-header-123");
    expect(ctx.set).toHaveBeenCalledWith("X-Request-Id", "req-from-header-123");
  });

  it("should use X-Correlation-Id header if provided", async () => {
    ctx.headers = { "x-correlation-id": "corr-from-header-456" };

    await asyncContextMiddleware(ctx as Context, next);

    expect(ctx.state?.requestId).toBe("corr-from-header-456");
    expect(ctx.set).toHaveBeenCalledWith(
      "X-Request-Id",
      "corr-from-header-456",
    );
  });

  it("should prefer X-Request-Id over X-Correlation-Id", async () => {
    ctx.headers = {
      "x-request-id": "req-id-123",
      "x-correlation-id": "corr-id-456",
    };

    await asyncContextMiddleware(ctx as Context, next);

    expect(ctx.state?.requestId).toBe("req-id-123");
    expect(ctx.set).toHaveBeenCalledWith("X-Request-Id", "req-id-123");
  });

  it("should set up async context with requestId", async () => {
    ctx.headers = { "x-request-id": "req-async-123" };

    // Capture the context during the next() call
    let capturedRequestId: string | undefined;
    next = jest.fn().mockImplementation(async () => {
      capturedRequestId = getRequestId();
    });

    await asyncContextMiddleware(ctx as Context, next);

    expect(capturedRequestId).toBe("req-async-123");
    expect(next).toHaveBeenCalled();
  });

  it("should make context available throughout async operations", async () => {
    ctx.headers = { "x-request-id": "req-nested-123" };

    // Simulate nested async operations
    const nestedOperation = async () => {
      await Promise.resolve();
      return getRequestContext();
    };

    let capturedContext;
    next = jest.fn().mockImplementation(async () => {
      capturedContext = await nestedOperation();
    });

    await asyncContextMiddleware(ctx as Context, next);

    expect(capturedContext).toEqual({ requestId: "req-nested-123" });
  });

  it("should call next middleware", async () => {
    await asyncContextMiddleware(ctx as Context, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it("should propagate errors from next middleware", async () => {
    const error = new Error("Test error");
    next = jest.fn().mockRejectedValue(error);

    await expect(asyncContextMiddleware(ctx as Context, next)).rejects.toThrow(
      "Test error",
    );
  });

  it("should generate unique requestIds for multiple requests", async () => {
    const ctx1 = {
      headers: {},
      state: {},
      set: jest.fn(),
    } as Partial<Context>;

    const ctx2 = {
      headers: {},
      state: {},
      set: jest.fn(),
    } as Partial<Context>;

    await asyncContextMiddleware(ctx1 as Context, next);
    await asyncContextMiddleware(ctx2 as Context, next);

    expect(ctx1.state?.requestId).toBeDefined();
    expect(ctx2.state?.requestId).toBeDefined();
    expect(ctx1.state?.requestId).not.toBe(ctx2.state?.requestId);
  });

  describe("credential", () => {
    // The middleware stores none: what is relayed to the ledger service is a
    // credential identity resolution accepted (ADR 016 section 7), never one
    // that was merely presented.
    it.each<[string, Partial<Context>]>([
      ["an Authorization bearer", { headers: { authorization: "Bearer jwt" } }],
      ["an x-api-key header", { headers: { "x-api-key": "bcio_ABCDEF" } }],
      [
        "the browser session cookie",
        { cookies: { get: jest.fn().mockReturnValue("cookie-jwt") } as never },
      ],
    ])("stores none for %s", async (_inlet, overrides) => {
      let context: ReturnType<typeof getRequestContext>;
      await asyncContextMiddleware(
        { headers: {}, state: {}, set: jest.fn(), ...overrides } as Context,
        async () => {
          context = getRequestContext();
        },
      );

      expect(context).toBeDefined();
      expect(context?.sessionToken).toBeUndefined();
    });
  });

  describe("forwarding to the ledger service", () => {
    // End to end through the real seam: middleware -> resolveIdentity (as
    // the REST identity middleware and the GraphQL context run it) -> async
    // context -> forwarded-context serializer -> ApiClient outbound headers.
    // Only the database and the network call are stubbed.
    const LIVE_SESSION = "live-session-jwt";
    const EXPIRED_SESSION = "expired-session-jwt";
    const BLOCKED_USER_SESSION = "blocked-user-session-jwt";

    /** Accepts two sessions, one of them belonging to a blocked account. */
    const database = {
      db: {},
      models: {
        apiKey: { findByDigest: jest.fn().mockResolvedValue(null) },
        jwt: {
          verify: jest.fn(async (_db: unknown, token: string) =>
            token === LIVE_SESSION
              ? { userId: "user-1" }
              : token === BLOCKED_USER_SESSION
                ? { userId: "user-blocked" }
                : null,
          ),
        },
        user: {
          getById: jest.fn(async (_db: unknown, id: string) => ({
            id,
            isBlocked: id === "user-blocked",
          })),
        },
      },
    } as unknown as DatabaseLayer;
    // No OAuth issuer: no token can be an OAuth token, so a bearer falls
    // through to the key and session paths.
    const config = { oauth: {} } as unknown as AppConfig;

    const requestWith = (
      requestId: string,
      overrides: Partial<Context> = {},
    ): Context =>
      ({
        state: {},
        set: jest.fn(),
        ...overrides,
        headers: { "x-request-id": requestId, ...overrides.headers },
      }) as Context;

    /** Serve each request and return the headers its ledger call carried. */
    const forwardedFor = async (...requests: Context[]): Promise<unknown[]> => {
      const client = new ApiClient({ baseUrl: "http://ledger.test" });
      const spy = jest
        .fn()
        .mockResolvedValue({ ok: true, status: 200, data: {} });
      Object.defineProperty(client, "originalRequest", {
        value: spy,
        writable: true,
        configurable: true,
      });
      for (const request of requests) {
        await asyncContextMiddleware(request, async () => {
          await resolveIdentity(request, database, config);
          await client.request({ path: "/ledger", method: "GET" });
        });
      }
      return spy.mock.calls.map((call) => call[0].headers);
    };

    it.each<[string, Partial<Context>]>([
      [
        "an Authorization bearer",
        { headers: { authorization: `Bearer ${LIVE_SESSION}` } },
      ],
      ["an x-api-key header", { headers: { "x-api-key": LIVE_SESSION } }],
      [
        "the browser session cookie",
        { cookies: { get: jest.fn().mockReturnValue(LIVE_SESSION) } as never },
      ],
    ])(
      "relays a signed-in caller's credential sent as %s",
      async (_inlet, overrides) => {
        await expect(
          forwardedFor(requestWith("req-signed-in", overrides)),
        ).resolves.toEqual([
          {
            "x-bcio-context": `request-id=req-signed-in,session-token=${LIVE_SESSION}`,
          },
        ]);
      },
    );

    it.each<[string, Partial<Context>]>([
      [
        "an expired session cookie",
        {
          cookies: {
            get: jest.fn().mockReturnValue(EXPIRED_SESSION),
          } as never,
        },
      ],
      [
        "an expired bearer",
        { headers: { authorization: `Bearer ${EXPIRED_SESSION}` } },
      ],
      ["an unknown key", { headers: { "x-api-key": "bcio_UNKNOWN" } }],
      [
        "a blocked account's session",
        { headers: { authorization: `Bearer ${BLOCKED_USER_SESSION}` } },
      ],
    ])("relays no credential for %s", async (_kind, overrides) => {
      await expect(
        forwardedFor(requestWith("req-rejected", overrides)),
      ).resolves.toEqual([{ "x-bcio-context": "request-id=req-rejected" }]);
    });

    it("sends only the request id when the caller was anonymous", async () => {
      await expect(forwardedFor(requestWith("req-anon"))).resolves.toEqual([
        { "x-bcio-context": "request-id=req-anon" },
      ]);
    });

    it("gives each request its own envelope when one client serves both", async () => {
      await expect(
        forwardedFor(
          requestWith("req-a", { headers: { "x-api-key": LIVE_SESSION } }),
          requestWith("req-b", { headers: { "x-api-key": EXPIRED_SESSION } }),
        ),
      ).resolves.toEqual([
        { "x-bcio-context": `request-id=req-a,session-token=${LIVE_SESSION}` },
        { "x-bcio-context": "request-id=req-b" },
      ]);
    });
  });
});

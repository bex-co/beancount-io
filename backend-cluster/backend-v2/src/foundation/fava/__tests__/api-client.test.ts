import "reflect-metadata";
import { asyncContext } from "@/shared/async-context";
import { ApiClient, FavaApiError } from "../api-client";

jest.mock("@/shared/logger", () => ({
  logger: {
    child: jest.fn().mockReturnValue({
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

import { logger } from "@/shared/logger";

// Capture the same mock object that api-client.ts receives via logger.child()
const mockFavaLogger = (logger.child as jest.Mock)() as {
  warn: jest.Mock;
  error: jest.Mock;
};

describe("ApiClient", () => {
  let apiClient: ApiClient;

  beforeEach(() => {
    jest.clearAllMocks();
    apiClient = new ApiClient({ baseUrl: "http://localhost:5000" });
  });

  function stubOriginalRequest(spy: jest.Mock) {
    Object.defineProperty(apiClient, "originalRequest", {
      value: spy,
      writable: true,
      configurable: true,
    });
  }

  describe("constructor", () => {
    it("should accept custom configuration", () => {
      const customClient = new ApiClient({
        baseUrl: "https://custom-api.example.com",
        baseApiParams: {
          headers: { "Custom-Header": "custom-value" },
        },
      });

      expect(customClient).toBeDefined();
      expect(customClient.request).toBeDefined();
    });

    it("should work without configuration", () => {
      const defaultClient = new ApiClient();

      expect(defaultClient).toBeDefined();
      expect(defaultClient.request).toBeDefined();
    });

    it("should override the request method during construction", () => {
      expect(apiClient.request).toBeDefined();
      expect(typeof apiClient.request).toBe("function");
    });

    it("should default timeoutMs to 30000", () => {
      expect((apiClient as any).timeoutMs).toBe(30_000);
    });

    it("should accept custom timeoutMs", () => {
      const client = new ApiClient({
        baseUrl: "http://localhost:5000",
        timeoutMs: 5_000,
      });
      expect((client as any).timeoutMs).toBe(5_000);
    });
  });

  describe("request method", () => {
    it("should inject an AbortSignal into every request", async () => {
      const spy = jest
        .fn()
        .mockResolvedValue({ ok: true, status: 200, data: {} });
      stubOriginalRequest(spy);

      await apiClient.request({ path: "/test", method: "GET" });

      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it("should call originalRequest and return successful response", async () => {
      const mockResponse = {
        ok: true,
        status: 200,
        data: { result: "success" },
      };
      const spy = jest.fn().mockResolvedValue(mockResponse);
      stubOriginalRequest(spy);

      const result = await apiClient.request({ path: "/test", method: "GET" });

      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ path: "/test", method: "GET" }),
      );
      expect(result).toEqual(mockResponse);
    });

    describe("forwarded context", () => {
      const headersOf = (spy: jest.Mock) =>
        (spy.mock.calls[0][0] as { headers?: Record<string, string> }).headers;

      it("attaches the envelope for the request in flight", async () => {
        const spy = jest.fn().mockResolvedValue({ ok: true });
        stubOriginalRequest(spy);

        await asyncContext.run({ requestId: "req-1" }, () =>
          apiClient.request({ path: "/test", method: "GET" }),
        );

        expect(headersOf(spy)).toEqual({
          "x-bcio-context": "request-id=req-1",
        });
      });

      it("keeps a caller's own headers, which is how the exempt flag survives", async () => {
        const spy = jest.fn().mockResolvedValue({ ok: true });
        stubOriginalRequest(spy);

        await asyncContext.run({ requestId: "req-2" }, () =>
          apiClient.request({
            path: "/test",
            method: "POST",
            headers: { "x-directive-limit-exempt": "1" },
          }),
        );

        expect(headersOf(spy)).toEqual({
          "x-bcio-context": "request-id=req-2",
          "x-directive-limit-exempt": "1",
        });
      });

      it("sends no envelope outside a request", async () => {
        const spy = jest.fn().mockResolvedValue({ ok: true });
        stubOriginalRequest(spy);

        await apiClient.request({ path: "/test", method: "GET" });

        expect(headersOf(spy)).toEqual({});
      });

      it("reflects each request's own id when a client outlives one request", async () => {
        const spy = jest.fn().mockResolvedValue({ ok: true });
        stubOriginalRequest(spy);

        await asyncContext.run({ requestId: "first" }, () =>
          apiClient.request({ path: "/a", method: "GET" }),
        );
        await asyncContext.run({ requestId: "second" }, () =>
          apiClient.request({ path: "/b", method: "GET" }),
        );

        expect(spy.mock.calls.map((c) => c[0].headers)).toEqual([
          { "x-bcio-context": "request-id=first" },
          { "x-bcio-context": "request-id=second" },
        ]);
      });

      it("relays the caller's credential alongside the request id", async () => {
        const spy = jest.fn().mockResolvedValue({ ok: true });
        stubOriginalRequest(spy);

        await asyncContext.run(
          { requestId: "req-3", sessionToken: "session-jwt" },
          () => apiClient.request({ path: "/test", method: "GET" }),
        );

        expect(headersOf(spy)).toEqual({
          "x-bcio-context": "request-id=req-3,session-token=session-jwt",
        });
      });

      it("lets a caller's own envelope win over the generated one", async () => {
        const spy = jest.fn().mockResolvedValue({ ok: true });
        stubOriginalRequest(spy);

        await asyncContext.run({ requestId: "req-generated" }, () =>
          apiClient.request({
            path: "/test",
            method: "GET",
            headers: { "x-bcio-context": "request-id=req-from-caller" },
          }),
        );

        expect(headersOf(spy)).toEqual({
          "x-bcio-context": "request-id=req-from-caller",
        });
      });

      it("passes a Headers instance through untouched", async () => {
        // A shape this codebase never produces: normalizing it would change
        // what an existing call site sends, so it is left alone.
        const spy = jest.fn().mockResolvedValue({ ok: true });
        stubOriginalRequest(spy);
        const headers = new Headers({ "x-directive-limit-exempt": "1" });

        await asyncContext.run({ requestId: "req-headers" }, () =>
          apiClient.request({ path: "/test", method: "GET", headers }),
        );

        const sent = headersOf(spy) as unknown as Headers;
        expect(sent).toBe(headers);
        expect(sent.get("x-bcio-context")).toBeNull();
      });

      it("passes a [key, value][] array through untouched", async () => {
        const spy = jest.fn().mockResolvedValue({ ok: true });
        stubOriginalRequest(spy);
        const headers: [string, string][] = [["x-directive-limit-exempt", "1"]];

        await asyncContext.run({ requestId: "req-array" }, () =>
          apiClient.request({ path: "/test", method: "GET", headers }),
        );

        expect(headersOf(spy)).toBe(headers);
        expect(headersOf(spy)).toEqual([["x-directive-limit-exempt", "1"]]);
      });

      it("attaches the envelope when the caller passes no headers at all", async () => {
        const spy = jest.fn().mockResolvedValue({ ok: true });
        stubOriginalRequest(spy);

        await asyncContext.run(
          { requestId: "req-no-headers", sessionToken: "tok" },
          () => apiClient.request({ path: "/test" }),
        );

        expect(headersOf(spy)).toEqual({
          "x-bcio-context": "request-id=req-no-headers,session-token=tok",
        });
      });
    });

    it("should log warn and throw when request times out", async () => {
      const timeoutError = Object.assign(
        new Error("The operation timed out."),
        {
          name: "TimeoutError",
        },
      );
      const spy = jest.fn().mockRejectedValue(timeoutError);
      stubOriginalRequest(spy);

      await expect(
        apiClient.request({ path: "/slow", method: "GET" }),
      ).rejects.toMatchObject({
        message: "Fava API request timed out",
        status: 504,
      });

      expect(mockFavaLogger.warn).toHaveBeenCalledWith("Request timed out", {
        method: "GET",
        path: "/slow",
        timeoutMs: 30_000,
      });
      expect(mockFavaLogger.error).not.toHaveBeenCalled();
    });

    it("recognizes a timeout whose abort reason is not an Error of this realm", async () => {
      // `AbortSignal.timeout` rejects with a DOMException, which another realm
      // (a vm context, a worker) does not see as `instanceof Error`.
      const spy = jest
        .fn()
        .mockRejectedValue({ name: "TimeoutError", message: "timed out" });
      stubOriginalRequest(spy);

      await expect(
        apiClient.request({ path: "/slow", method: "GET" }),
      ).rejects.toMatchObject({
        message: "Fava API request timed out",
        status: 504,
      });
      expect(mockFavaLogger.error).not.toHaveBeenCalled();
    });

    it("should include custom timeoutMs in timeout warn log", async () => {
      const customClient = new ApiClient({
        baseUrl: "http://localhost:5000",
        timeoutMs: 5_000,
      });
      const timeoutError = Object.assign(new Error(), { name: "TimeoutError" });
      const spy = jest.fn().mockRejectedValue(timeoutError);
      Object.defineProperty(customClient, "originalRequest", {
        value: spy,
        writable: true,
        configurable: true,
      });

      await expect(
        customClient.request({ path: "/slow", method: "POST" }),
      ).rejects.toThrow("Fava API request timed out");

      expect(mockFavaLogger.warn).toHaveBeenCalledWith("Request timed out", {
        method: "POST",
        path: "/slow",
        timeoutMs: 5_000,
      });
    });

    it("should combine caller signal with timeout signal", async () => {
      const spy = jest
        .fn()
        .mockResolvedValue({ ok: true, status: 200, data: {} });
      stubOriginalRequest(spy);

      const controller = new AbortController();
      await apiClient.request({
        path: "/test",
        method: "GET",
        signal: controller.signal,
      });

      const injectedSignal = spy.mock.calls[0][0].signal as AbortSignal;
      expect(injectedSignal).toBeInstanceOf(AbortSignal);
      expect(injectedSignal.aborted).toBe(false);
    });

    it("should handle API errors and log them", async () => {
      const errorResponse = {
        ok: false,
        status: 500,
        error: { error: "Internal Server Error" },
      };
      const spy = jest.fn().mockRejectedValue(errorResponse);
      stubOriginalRequest(spy);

      await expect(
        apiClient.request({ path: "/test-error", method: "POST" }),
      ).rejects.toThrow("Internal Server Error");

      expect(mockFavaLogger.error).toHaveBeenCalledWith("[Fava API] failed", {
        method: "POST",
        path: "/test-error",
        error: "Internal Server Error",
      });
    });

    it("should throw a FavaApiError carrying status and the full error body", async () => {
      const errorBody = {
        success: false,
        error: "This ledger has reached its free-tier limit of 1000 directives",
        code: "directive_limit_exceeded",
        details: { limit: 1000, current: 1005 },
      };
      const errorResponse = { ok: false, status: 403, error: errorBody };
      const spy = jest.fn().mockRejectedValue(errorResponse);
      stubOriginalRequest(spy);

      let caught: unknown;
      try {
        await apiClient.request({ path: "/test-error", method: "PUT" });
      } catch (e) {
        caught = e;
      }

      expect(caught).toBeInstanceOf(FavaApiError);
      const error = caught as FavaApiError;
      expect(error.status).toBe(403);
      expect(error.body).toEqual(errorBody);
      expect(error.message).toBe(errorBody.error);
    });

    it("should handle errors with undefined error message", async () => {
      const errorResponse = { ok: false, status: 500, error: {} };
      const spy = jest.fn().mockRejectedValue(errorResponse);
      stubOriginalRequest(spy);

      await expect(
        apiClient.request({ path: "/test-undefined-error", method: "GET" }),
      ).rejects.toThrow("Unknown API error");

      expect(mockFavaLogger.error).toHaveBeenCalledWith("[Fava API] failed", {
        method: "GET",
        path: "/test-undefined-error",
        error: undefined,
      });
    });

    it("should default to GET method when not specified", async () => {
      const mockResponse = {
        ok: true,
        status: 200,
        data: { result: "success" },
      };
      const spy = jest.fn().mockResolvedValue(mockResponse);
      stubOriginalRequest(spy);

      await apiClient.request({ path: "/test-default-method" });

      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ path: "/test-default-method" }),
      );
    });
  });

  describe("onWrite", () => {
    function clientWithHook(
      onWrite: jest.Mock,
      response: unknown,
      fails = false,
    ) {
      const client = new ApiClient({
        baseUrl: "http://localhost:5000",
        onWrite,
      });
      Object.defineProperty(client, "originalRequest", {
        value: jest.fn().mockImplementation(async () => {
          if (fails) throw response;
          return response;
        }),
      });
      return client;
    }

    it.each(["POST", "PUT", "PATCH", "DELETE"])(
      "is told after a successful %s",
      async (method) => {
        const onWrite = jest.fn();
        const client = clientWithHook(onWrite, { ok: true, status: 200 });
        await client.request({ path: "/w", method });
        expect(onWrite).toHaveBeenCalledTimes(1);
      },
    );

    it.each(["GET", undefined])("is not told after a read (%s)", async (m) => {
      const onWrite = jest.fn();
      const client = clientWithHook(onWrite, { ok: true, status: 200 });
      await client.request({ path: "/r", method: m });
      expect(onWrite).not.toHaveBeenCalled();
    });

    it("is not told when the write fails", async () => {
      const onWrite = jest.fn();
      const client = clientWithHook(
        onWrite,
        { status: 500, error: { error: "boom" } },
        true,
      );
      await expect(
        client.request({ path: "/w", method: "POST" }),
      ).rejects.toThrow("boom");
      expect(onWrite).not.toHaveBeenCalled();
    });

    it("never fails a write that landed because the hook threw", async () => {
      const onWrite = jest.fn().mockImplementation(() => {
        throw new Error("redis down");
      });
      const client = clientWithHook(onWrite, { ok: true, status: 200 });
      await expect(
        client.request({ path: "/w", method: "POST" }),
      ).resolves.toEqual({ ok: true, status: 200 });
    });
  });
});

describe("ApiClient query serialization", () => {
  // GraphQL passes an explicit `null` argument through as `null`; the generated
  // client only skips `undefined`, so `null` used to reach the ledger service as
  // the string "null" (`?after=null` read as a cursor named "null").
  it("leaves explicit nulls out of the ledger query and keeps set values", async () => {
    const urls: string[] = [];
    const customFetch = jest.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ edges: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;
    const client = new ApiClient({ baseUrl: "http://ledger", customFetch });

    await client.legacy.getLegacyJournal("alice", "books", {
      first: null,
      after: null,
      last: 5,
      before: "cursor-2",
      amount_min: null,
      amount_max: 0,
    });

    expect(urls).toHaveLength(1);
    const params = new URL(urls[0]).searchParams;
    expect([...params.keys()].sort()).toEqual(["amount_max", "before", "last"]);
    expect(params.get("last")).toBe("5");
    expect(params.get("before")).toBe("cursor-2");
    expect(params.get("amount_max")).toBe("0");
  });
});

describe("ApiClient Retry-After parsing (w31-routine/554)", () => {
  const NOW = Date.parse("2026-12-14T02:00:00.200Z");

  afterEach(() => {
    jest.restoreAllMocks();
  });

  async function request429(
    headers: Record<string, string>,
    body = JSON.stringify({ success: false, error: "Too many requests" }),
    contentType = "application/json",
  ): Promise<FavaApiError> {
    const customFetch = jest.fn(async () => {
      return new Response(body, {
        status: 429,
        headers: { "Content-Type": contentType, ...headers },
      });
    }) as unknown as typeof fetch;
    const client = new ApiClient({ baseUrl: "http://ledger", customFetch });
    try {
      await client.request({
        path: "/v1/journal",
        method: "GET",
        format: "json",
      });
    } catch (error) {
      expect(error).toBeInstanceOf(FavaApiError);
      return error as FavaApiError;
    }
    throw new Error("expected 429 request to reject");
  }

  it.each([
    ["positive integer", { "Retry-After": "42" }, 42],
    ["trimmed integer", { "retry-after": " 15 " }, 15],
    ["minimum positive integer", { "Retry-After": "1" }, 1],
  ])(
    "parses %s delta-seconds onto FavaApiError",
    async (_label, headers, expected) => {
      const error = await request429(headers);
      expect(error).toMatchObject({ status: 429, retryAfter: expected });
    },
  );

  it("preserves Retry-After even when an upstream 429 returns a non-JSON body", async () => {
    const error = await request429(
      { "Retry-After": "19" },
      "<html>429 Too Many Requests</html>",
      "text/html",
    );
    expect(error).toMatchObject({ status: 429, retryAfter: 19 });
  });

  it.each([
    ["IMF-fixdate", "Mon, 14 Dec 2026 02:00:45 GMT", 45],
    ["RFC 850 date", "Monday, 14-Dec-26 02:00:45 GMT", 45],
    ["asctime date (GMT)", "Mon Dec 14 02:00:45 2026", 45],
    [
      "sub-second future IMF-fixdate rounds up to 1s",
      "Mon, 14 Dec 2026 02:00:01 GMT",
      1,
    ],
  ])(
    "parses future %s HTTP-date into ceiling seconds",
    async (_label, header, expected) => {
      jest.spyOn(Date, "now").mockReturnValue(NOW);
      const error = await request429({ "Retry-After": header });
      expect(error).toMatchObject({ status: 429, retryAfter: expected });
    },
  );

  it("parses single-digit day asctime HTTP-date (space-padded)", async () => {
    jest
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse("2026-12-06T08:49:00.000Z"));
    const error = await request429({
      "Retry-After": "Sun Dec  6 08:49:37 2026",
    });
    expect(error).toMatchObject({ status: 429, retryAfter: 37 });
  });

  it.each([
    ["missing header", {}],
    ["empty string", { "Retry-After": "" }],
    ["whitespace only", { "Retry-After": "   " }],
    ["zero", { "Retry-After": "0" }],
    ["negative integer", { "Retry-After": "-5" }],
    ["fractional seconds", { "Retry-After": "1.5" }],
    ["fractional future year", { "Retry-After": "2099.5" }],
    ["plus-prefixed integer", { "Retry-After": "+30" }],
    ["unsafe integer", { "Retry-After": "9007199254740992" }],
    ["unparseable text", { "Retry-After": "soon" }],
    [
      "ISO timestamp (not HTTP-date)",
      { "Retry-After": "2099-01-01T00:00:00Z" },
    ],
    [
      "impossible calendar date",
      { "Retry-After": "Wed, 31 Feb 2099 07:28:00 GMT" },
    ],
    ["invalid hour", { "Retry-After": "Mon, 14 Dec 2026 25:00:00 GMT" }],
    ["past HTTP-date", { "Retry-After": "Mon, 14 Dec 2026 01:59:59 GMT" }],
    [
      "elapsed HTTP-date (now > header)",
      { "Retry-After": "Mon, 14 Dec 2026 02:00:00 GMT" },
    ],
  ])("ignores %s and leaves retryAfter undefined", async (_label, headers) => {
    jest.spyOn(Date, "now").mockReturnValue(NOW);
    const error = await request429(headers);
    expect(error.status).toBe(429);
    expect((error as { retryAfter?: unknown }).retryAfter).toBeUndefined();
  });
});

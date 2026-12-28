import "reflect-metadata";
import http from "node:http";
import Koa from "koa";
import bodyParser from "koa-bodyparser";
import Router from "@koa/router";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { LLMService } from "@/features/llm/service/llm-service";
import {
  AiCfoUsageService,
  type AiUsageHold,
} from "@/features/feature-usage/service/ai-cfo-usage-service";
import {
  FeatureUsageService,
  type IFeatureUsageService,
  type UsageReservation,
} from "@/features/feature-usage/service/feature-usage-service";
import type { IFeatureUsageModel } from "@/features/feature-usage/data/feature-usage-model/types";
import { getUserTier } from "@/features/stripe/operations/get-user-tier";
import { SubscriptionTier } from "@/features/stripe/service/stripe";
import {
  AUTHORIZATION_ACTIONS,
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import type { Identity } from "@/server/api/identity";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { RateLimitedError } from "@/shared/errors";
import { setOpenAIChatCompletionsRoute } from "../openai-chat-completions-route";

// The tier lookup is Stripe I/O; the usage service and tier limits run for real.
jest.mock("@/features/stripe/operations/get-user-tier");

const localFetch = global.fetch.bind(globalThis);
const writer: Identity = {
  userId: "usr_cap_test",
  method: "oauth",
  scopes: new Set(["ledger.write"]),
};
const requestBody = {
  model: "gpt-4o",
  messages: [{ role: "user", content: "Explain double-entry bookkeeping." }],
  temperature: 0.4,
  tools: [
    {
      type: "function",
      function: {
        name: "list_accounts",
        description: "List available accounts",
        parameters: { type: "object", properties: {} },
      },
    },
  ],
};
const completion = {
  id: "chatcmpl_synthetic",
  object: "chat.completion",
  model: "gpt-4o",
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: "Every entry balances." },
      finish_reason: "stop",
    },
  ],
  usage: { prompt_tokens: 30, completion_tokens: 7, total_tokens: 37 },
};
const reservation: UsageReservation = {
  allowed: true,
  currentCount: 2_400,
  maxAllowed: 20_000,
  billingMonth: "2026-12",
  reservedTokens: 1_600,
};
/** The hold as the proxy settles it: tagged with its surface and model. */
const proxyHold: AiUsageHold = {
  ...reservation,
  surface: "proxy",
  model: "gpt-4o",
};

/** What the proxy holds for a forwarded body: its bytes / 4, plus the cap. */
const heldFor = (forwardedBody: unknown, cap: number) =>
  Math.ceil(Buffer.byteLength(String(forwardedBody)) / 4) + cap;

/**
 * The month's usage row in memory. Every call yields before it touches the
 * row, as a database round trip would, so concurrent requests interleave;
 * each method then acts in one step, as its single SQL statement does.
 */
function memoryUsageRow(initialCount: number) {
  let count = initialCount;
  const roundTrip = () => new Promise((resolve) => setImmediate(resolve));
  const model: IFeatureUsageModel = {
    async getCount() {
      await roundTrip();
      return count;
    },
    async addAndGetCount(_db, _userId, _featureKey, _month, tokens) {
      await roundTrip();
      count += tokens;
      return count;
    },
    async reserveAndGetCount(_db, _userId, _featureKey, _month, tokens, max) {
      await roundTrip();
      if (count >= max) return null;
      count += tokens;
      return count;
    },
    async releaseCount(_db, _userId, _featureKey, _month, tokens) {
      await roundTrip();
      count = Math.max(0, count - tokens);
    },
  };
  return { model, count: () => count };
}

function dependencies() {
  const getById = jest.fn().mockResolvedValue({ id: writer.userId });
  const reserve = jest.fn().mockResolvedValue(reservation);
  const settle = jest.fn().mockResolvedValue(undefined);
  const authorization = new AuthorizationService(
    new SourceBackedRelationshipEvaluator(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    ),
    jest.fn(),
  );
  const authorize = jest.spyOn(authorization, "authorizeOrThrow");
  // The service reads this object on every call, so a test can change it.
  const config = {
    openai: {
      apiKey: "synthetic-cap-test",
      baseUrl: "https://api.openai.com/v1",
    },
  };
  const llm = new LLMService(
    {} as never,
    {} as never,
    { reserveOrRefuse: reserve, settle } as never,
    config as never,
    authorization,
  );
  const upstream = jest.spyOn(global, "fetch").mockImplementation(
    async () =>
      new Response(JSON.stringify(completion), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  );
  return { getById, reserve, settle, authorize, llm, upstream, config };
}

describe("OpenAI chat completions through HTTP and the real LLM service", () => {
  let deps: ReturnType<typeof dependencies>;
  let routeConfig: Pick<AppConfig, "llm">;
  let caller: Identity | undefined;
  let server: http.Server;
  let url: string;

  beforeEach(async () => {
    deps = dependencies();
    // The defaults; the route reads this object on every request.
    routeConfig = {
      llm: { model: "claude-sonnet-5", fallbackModel: "gpt-4o" },
    };
    caller = writer;
    const app = new Koa();
    const router = new Router();
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(async (ctx, next) => {
      ctx.state.identity = caller;
      await next();
    });
    setOpenAIChatCompletionsRoute(
      router,
      {
        database: { models: { user: { getById: deps.getById } }, db: {} },
        services: { llm: deps.llm },
      } as unknown as AppLayers,
      routeConfig as AppConfig,
    );
    app.use(router.routes()).use(router.allowedMethods());
    server = http.createServer(app.callback());
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as { port: number };
    url = `http://127.0.0.1:${port}/api-gateway/ai/openai/chat/completions`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    jest.restoreAllMocks();
  });

  const post = (caps: Record<string, unknown>) =>
    localFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...requestBody, ...caps }),
    });

  it.each([
    [
      "modern cap",
      { max_completion_tokens: 2048 },
      { max_completion_tokens: 2048 },
    ],
    [
      "modern cap at the 4,096 limit",
      { max_completion_tokens: 4096 },
      { max_completion_tokens: 4096 },
    ],
    ["legacy cap", { max_tokens: 4096 }, { max_tokens: 4096 }],
    // What `bea ask` sends (cli/src/cli/ask/agent.py MAX_OUTPUT_TOKENS).
    [
      "bea ask cap",
      { max_completion_tokens: 1500 },
      { max_completion_tokens: 1500 },
    ],
    ["omitted cap", {}, { max_completion_tokens: 1500 }],
  ] as const)(
    "forwards the %s and settles its hold to actual usage",
    async (_label, caps, expectedCap) => {
      const response = await post(caps);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(completion);
      expect(deps.upstream).toHaveBeenCalledTimes(1);
      const [destination, init] = deps.upstream.mock.calls[0];
      expect(destination).toBe("https://api.openai.com/v1/chat/completions");
      expect(init?.headers).toEqual({
        "Content-Type": "application/json",
        Authorization: "Bearer synthetic-cap-test",
      });
      expect(JSON.parse(String(init?.body))).toEqual({
        ...requestBody,
        ...expectedCap,
        stream: false,
      });
      expect(deps.authorize).toHaveBeenCalledWith({
        principal: writer,
        action: AUTHORIZATION_ACTIONS.AI_MODEL_INVOKE,
        resource: `user:${writer.userId}`,
      });
      // The hold covers the forwarded body and the full output cap.
      expect(deps.reserve).toHaveBeenCalledWith(
        writer.userId,
        heldFor(init?.body, Object.values(expectedCap)[0]),
      );
      expect(deps.settle).toHaveBeenCalledWith(writer.userId, proxyHold, 37);
      expect(deps.authorize.mock.invocationCallOrder[0]).toBeLessThan(
        deps.reserve.mock.invocationCallOrder[0],
      );
      expect(deps.reserve.mock.invocationCallOrder[0]).toBeLessThan(
        deps.upstream.mock.invocationCallOrder[0],
      );
      expect(deps.upstream.mock.invocationCallOrder[0]).toBeLessThan(
        deps.settle.mock.invocationCallOrder[0],
      );
    },
  );

  it("forwards to the configured OpenAI-compatible base URL", async () => {
    deps.config.openai.baseUrl = "http://gateway.internal:8080/openai/v1";
    const response = await post({ max_completion_tokens: 50 });

    expect(response.status).toBe(200);
    expect(deps.upstream.mock.calls[0][0]).toBe(
      "http://gateway.internal:8080/openai/v1/chat/completions",
    );
  });

  describe.each(["max_completion_tokens", "max_tokens"])(
    "invalid %s",
    (field) => {
      it.each([0, -1, 1.5, "500", null, 4097, 100_000])(
        "rejects %j before quota or upstream work",
        async (value) => {
          const response = await post({ [field]: value });

          expect(response.status).toBe(400);
          expect(await response.json()).toMatchObject({
            ok: false,
            error: { code: "BAD_USER_INPUT", metadata: { field } },
          });
          expect(deps.reserve).not.toHaveBeenCalled();
          expect(deps.upstream).not.toHaveBeenCalled();
          expect(deps.settle).not.toHaveBeenCalled();
        },
      );
    },
  );

  describe("model allowlist", () => {
    it.each(["o1", "gpt-4.1", "GPT-4O", ""])(
      "refuses model %j before authorization, quota, or upstream work",
      async (model) => {
        const response = await post({ model, max_completion_tokens: 50 });

        expect(response.status).toBe(400);
        const payload = await response.json();
        expect(payload).toMatchObject({
          ok: false,
          error: { code: "BAD_USER_INPUT", metadata: { field: "model" } },
        });
        // The refusal names the models the proxy does forward.
        expect(payload.error.message).toContain("gpt-4o");
        expect(payload.error.metadata.hint).toContain("gpt-4o");
        expect(deps.authorize).not.toHaveBeenCalled();
        expect(deps.reserve).not.toHaveBeenCalled();
        expect(deps.upstream).not.toHaveBeenCalled();
        expect(deps.settle).not.toHaveBeenCalled();
      },
    );

    it("forwards gpt-4o when the request names no model", async () => {
      const { model: _model, ...withoutModel } = requestBody;
      const response = await localFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...withoutModel, max_completion_tokens: 50 }),
      });

      expect(response.status).toBe(200);
      expect(
        JSON.parse(String(deps.upstream.mock.calls[0][1]?.body)),
      ).toMatchObject({ model: "gpt-4o" });
    });

    it("also forwards the operator's LLM_FALLBACK_MODEL", async () => {
      routeConfig.llm.fallbackModel = "synthetic-gateway-model";
      const allowed = await post({
        model: "synthetic-gateway-model",
        max_completion_tokens: 50,
      });
      const stillAllowed = await post({
        model: "gpt-4o",
        max_completion_tokens: 50,
      });
      const refused = await post({ model: "o1", max_completion_tokens: 50 });

      expect(allowed.status).toBe(200);
      expect(stillAllowed.status).toBe(200);
      expect(
        deps.upstream.mock.calls.map(
          ([, init]) => JSON.parse(String(init?.body)).model,
        ),
      ).toEqual(["synthetic-gateway-model", "gpt-4o"]);
      expect(refused.status).toBe(400);
      const payload = await refused.json();
      expect(payload.error.metadata).toMatchObject({ field: "model" });
      expect(payload.error.metadata.hint).toContain("gpt-4o");
      expect(payload.error.metadata.hint).toContain("synthetic-gateway-model");
      expect(deps.upstream).toHaveBeenCalledTimes(2);
    });
  });

  it("rejects both cap spellings even when their values agree", async () => {
    const response = await post({
      max_tokens: 500,
      max_completion_tokens: 500,
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      ok: false,
      error: { code: "BAD_USER_INPUT" },
    });
    expect(deps.reserve).not.toHaveBeenCalled();
    expect(deps.upstream).not.toHaveBeenCalled();
    expect(deps.settle).not.toHaveBeenCalled();
  });

  it("requires authentication before user lookup, quota, or model work", async () => {
    caller = undefined;
    const response = await post({ max_completion_tokens: 50 });

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
    expect(deps.getById).not.toHaveBeenCalled();
    expect(deps.reserve).not.toHaveBeenCalled();
    expect(deps.upstream).not.toHaveBeenCalled();
    expect(deps.settle).not.toHaveBeenCalled();
  });

  it("keeps the real authorization write-capability ceiling", async () => {
    caller = { ...writer, scopes: new Set(["ledger.read"]) };
    const response = await post({ max_completion_tokens: 50 });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
    expect(deps.authorize).toHaveBeenCalledTimes(1);
    expect(deps.reserve).not.toHaveBeenCalled();
    expect(deps.upstream).not.toHaveBeenCalled();
    expect(deps.settle).not.toHaveBeenCalled();
  });

  // ADR029 D5: a deployment without the proxy key is an operator setup gap,
  // answered as CONFIGURATION_ERROR with the variable to set — 503, not 500.
  it("refuses an unconfigured model proxy as a configuration error, before quota or model work", async () => {
    deps.config.openai.apiKey = "";
    const response = await post({ max_completion_tokens: 50 });

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      ok: false,
      error: {
        code: "CONFIGURATION_ERROR",
        metadata: { hint: "Set OPENAI_API_KEY (see .env.example)" },
      },
    });
    expect(deps.authorize).toHaveBeenCalledTimes(1);
    expect(deps.reserve).not.toHaveBeenCalled();
    expect(deps.upstream).not.toHaveBeenCalled();
    expect(deps.settle).not.toHaveBeenCalled();
  });

  it("preserves per-user quota refusal before any model call or charge", async () => {
    deps.reserve.mockRejectedValueOnce(
      new RateLimitedError(undefined, "Synthetic quota exhausted", {
        maxAllowed: 100,
        currentCount: 100,
      }),
    );
    const response = await post({ max_completion_tokens: 50 });

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      ok: false,
      error: {
        code: "RATE_LIMITED",
        metadata: { maxAllowed: 100, currentCount: 100 },
      },
    });
    expect(deps.reserve).toHaveBeenCalledWith(
      writer.userId,
      expect.any(Number),
    );
    expect(deps.upstream).not.toHaveBeenCalled();
    expect(deps.settle).not.toHaveBeenCalled();
  });

  it("answers the real monthly refusal with the account's scope and reset, before any model call", async () => {
    (getUserTier as jest.Mock).mockResolvedValue(SubscriptionTier.FREE);
    const featureUsage = {
      reserveUsage: jest.fn().mockResolvedValue({
        allowed: false,
        currentCount: 20_000,
        maxAllowed: 20_000,
        billingMonth: "2026-11",
        reservedTokens: 0,
      }),
    } as unknown as IFeatureUsageService;
    deps.reserve.mockImplementationOnce((userId: string, tokens: number) =>
      new AiCfoUsageService(featureUsage, {} as never, {
        authorize: jest.fn(),
        authorizeOrThrow: jest.fn(),
      }).reserveOrRefuse(userId, tokens),
    );

    const response = await post({ max_completion_tokens: 50 });

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      ok: false,
      error: {
        code: "RATE_LIMITED",
        message:
          "This account's monthly AI quota is used up (20000 of 20000 tokens in 2026-11). It resets at 2026-12-01T00:00:00.000Z.",
        metadata: {
          quotaScope: "account_monthly",
          blockedUntil: "2026-12-01T00:00:00.000Z",
          currentCount: 20_000,
          maxAllowed: 20_000,
          billingMonth: "2026-11",
          limitOwner: "REQUESTER",
        },
      },
    });
    expect(deps.upstream).not.toHaveBeenCalled();
    expect(deps.settle).not.toHaveBeenCalled();
  });

  it("lets one of ten concurrent requests at 19,999 of 20,000 tokens reach the model and charges its actual usage", async () => {
    (getUserTier as jest.Mock).mockResolvedValue(SubscriptionTier.FREE);
    const row = memoryUsageRow(19_999);
    const usage = new AiCfoUsageService(
      new FeatureUsageService({ featureUsage: row.model }, {} as never),
      {} as never,
      { authorize: jest.fn(), authorizeOrThrow: jest.fn() },
    );
    deps.reserve.mockImplementation((userId: string, tokens: number) =>
      usage.reserveOrRefuse(userId, tokens),
    );
    deps.settle.mockImplementation(
      (userId: string, held: AiUsageHold, tokens: number) =>
        usage.settle(userId, held, tokens),
    );
    // The model answers slower than the usage store, so every request has
    // been admitted or refused before the first one is charged.
    deps.upstream.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return new Response(JSON.stringify(completion), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => post({ max_completion_tokens: 1500 })),
    );
    const payloads = await Promise.all(responses.map((r) => r.json()));

    expect(deps.upstream).toHaveBeenCalledTimes(1);
    expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200,
      ...Array(9).fill(429),
    ]);
    for (const payload of payloads.filter(
      (_p, i) => responses[i].status === 429,
    )) {
      expect(payload.error).toMatchObject({
        code: "RATE_LIMITED",
        metadata: { quotaScope: "account_monthly", maxAllowed: 20_000 },
      });
    }
    // The admitted call's hold was settled to the 37 tokens it used.
    expect(row.count()).toBe(19_999 + 37);
  });

  it("releases the hold when the model cannot be reached", async () => {
    deps.upstream.mockRejectedValueOnce(new TypeError("fetch failed"));
    const response = await post({ max_completion_tokens: 50 });

    expect(response.status).toBe(500);
    expect(deps.reserve).toHaveBeenCalledTimes(1);
    expect(deps.settle).toHaveBeenCalledWith(writer.userId, proxyHold, 0);
  });

  describe("provider failures", () => {
    const now = Date.parse("2026-10-02T12:00:00.250Z");
    const reset = "2026-10-02T05:02:00-07:00";
    const normalizedReset = "2026-10-02T12:02:00.000Z";
    const providerMessage =
      "AcmeProvider quota exhausted; visit https://provider.example/upgrade?key=synthetic-provider-secret";
    const quota = {
      code: "QUOTA_EXCEEDED",
      message: providerMessage,
      blockedUntil: reset,
      retryAfter: 7,
      token: "synthetic-provider-secret",
    };

    beforeEach(() => {
      jest.spyOn(Date, "now").mockReturnValue(now);
    });

    async function providerFailure(
      status: number,
      body: string,
      headers: Record<string, string> = {},
    ) {
      deps.upstream.mockResolvedValueOnce(
        new Response(body, { status, headers }),
      );
      const response = await post({ max_completion_tokens: 50 });
      const payload = await response.json();

      expect(deps.reserve).toHaveBeenCalledTimes(1);
      expect(deps.upstream).toHaveBeenCalledTimes(1);
      // A failed call releases its whole hold.
      expect(deps.settle).toHaveBeenCalledWith(writer.userId, proxyHold, 0);
      return { response, payload };
    }

    function expectSafeMessage(message: unknown) {
      expect(message).toEqual(expect.any(String));
      expect(message).not.toMatch(
        /AcmeProvider|provider\.example|synthetic-provider-secret|QUOTA_EXCEEDED|https?:\/\//i,
      );
    }

    it.each([
      ["direct", 402, quota],
      ["nested error", 429, { error: quota }],
      ["nested message", 402, { message: { error: quota } }],
      [
        "JSON-string message",
        429,
        { error: { message: JSON.stringify({ error: quota }) } },
      ],
      ["JSON-string error", 402, { error: JSON.stringify(quota) }],
      ["JSON-string body", 429, JSON.stringify(quota)],
    ] as const)(
      "translates %s quota envelopes into shared service capacity errors",
      async (_label, status, envelope) => {
        const { response, payload } = await providerFailure(
          status,
          JSON.stringify(envelope),
          { "Retry-After": "60" },
        );

        expect(response.status).toBe(429);
        expect(payload).toEqual({
          ok: false,
          error: {
            code: "RATE_LIMITED",
            message: expect.any(String),
            metadata: {
              quotaScope: "shared_service",
              blockedUntil: normalizedReset,
              retryAfter: 7,
            },
          },
        });
        expectSafeMessage(payload.error.message);
        expect(payload.error.message).toMatch(/\b(shared|hosted)\b/i);
        expect(payload.error.message).toMatch(/\bAI\b/i);
        expect(payload.error.message).toMatch(/capacity/i);
        expect(payload.error.message).toContain(normalizedReset);
        // Owner decision 2026-11-02 (w3-routine/m52): say the refusal is not the
        // account's quota and consumed none of it; never call it exhausted.
        expect(payload.error.message).toMatch(
          /not this account's AI quota, and the refused request used none of it/,
        );
        expect(payload.error.message).not.toMatch(
          /used up|exhausted|monthly|allowance/i,
        );
      },
    );

    it.each([
      ["integer header", { "Retry-After": "45" }, 45],
      ["future reset", {}, 120],
      ["reset despite a fractional header", { "Retry-After": "1.5" }, 120],
    ] as const)(
      "uses the %s when body retry seconds are invalid",
      async (_label, headers, expectedRetry) => {
        const { response, payload } = await providerFailure(
          429,
          JSON.stringify({ ...quota, retryAfter: "7" }),
          headers,
        );

        expect(response.status).toBe(429);
        expect(payload.error.code).toBe("RATE_LIMITED");
        expect(payload.error.metadata).toEqual({
          quotaScope: "shared_service",
          blockedUntil: normalizedReset,
          retryAfter: expectedRetry,
        });
        expectSafeMessage(payload.error.message);
      },
    );

    it.each([
      ["invalid date and negative retry", "not-a-date", -1],
      ["non-ISO date and string retry", "October 3, 2026", "30"],
      ["impossible date and zero retry", "2026-02-30T00:00:00Z", 0],
      ["invalid hour and fractional retry", "2026-10-03T25:00:00Z", 1.5],
      ["date only and unsafe integer", "2026-10-03", 9007199254740992],
      ["past reset and NaN text", "2026-10-01T12:00:00Z", "NaN"],
    ] as const)(
      "omits untrusted metadata: %s",
      async (_label, blockedUntil, retryAfter) => {
        const { response, payload } = await providerFailure(
          402,
          JSON.stringify({ ...quota, blockedUntil, retryAfter }),
          { "Retry-After": "-5" },
        );

        expect(response.status).toBe(429);
        expect(payload.error.code).toBe("RATE_LIMITED");
        expect(payload.error.metadata).toEqual({
          quotaScope: "shared_service",
        });
        expectSafeMessage(payload.error.message);
        expect(payload.error.message).not.toContain(blockedUntil);
      },
    );

    it("omits non-finite retry numbers decoded from valid JSON", async () => {
      const { response, payload } = await providerFailure(
        402,
        '{"code":"QUOTA_EXCEEDED","retryAfter":1e999}',
      );

      expect(response.status).toBe(429);
      expect(payload.error.code).toBe("RATE_LIMITED");
      expect(payload.error.metadata).toEqual({ quotaScope: "shared_service" });
      expectSafeMessage(payload.error.message);
    });

    it("retains valid retry seconds when the reset is invalid", async () => {
      const { response, payload } = await providerFailure(
        402,
        JSON.stringify({ ...quota, blockedUntil: "not-a-date" }),
      );

      expect(response.status).toBe(429);
      expect(payload.error.code).toBe("RATE_LIMITED");
      expect(payload.error.metadata).toEqual({
        quotaScope: "shared_service",
        retryAfter: 7,
      });
      expectSafeMessage(payload.error.message);
      expect(payload.error.message).not.toContain("not-a-date");
    });

    let deepEnvelope: unknown = quota;
    for (let depth = 0; depth < 10; depth += 1) {
      deepEnvelope = { error: deepEnvelope };
    }

    it.each([
      ["plain provider text", 503, providerMessage],
      ["malformed JSON", 402, `{"error":${providerMessage}`],
      ["unrecognized code", 429, JSON.stringify({ ...quota, code: "OTHER" })],
      [
        "non-exact quota code",
        402,
        JSON.stringify({ ...quota, code: "quota_exceeded" }),
      ],
      ["array envelope", 429, JSON.stringify([quota])],
      ["unsupported envelope key", 402, JSON.stringify({ details: quota })],
      ["excessive nesting", 402, JSON.stringify(deepEnvelope)],
      [
        "oversized envelope",
        429,
        JSON.stringify({ ...quota, padding: "x".repeat(16384) }),
      ],
      [
        "oversized non-ASCII envelope",
        429,
        JSON.stringify({ ...quota, padding: "账".repeat(6000) }),
      ],
      ["quota code with a server status", 500, JSON.stringify(quota)],
    ] as const)(
      "returns a safe fallback for %s without changing the HTTP status",
      async (_label, status, body) => {
        const { response, payload } = await providerFailure(status, body);

        expect(response.status).toBe(status);
        expect(payload).toEqual({
          ok: false,
          error: {
            code: "INTERNAL_SERVER_ERROR",
            message: expect.any(String),
          },
        });
        expectSafeMessage(payload.error.message);
        expect(payload.error.message).not.toContain("{");
        expect(payload.error.message).not.toContain("[");
      },
    );
  });
});

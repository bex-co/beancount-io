import "reflect-metadata";
import { EventEmitter } from "node:events";
import { createAnthropic } from "@ai-sdk/anthropic";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { UIMessage } from "ai";
import { config } from "@/config/config";
import { AiCfoUsageService } from "@/features/feature-usage/service/ai-cfo-usage-service";
import { FeatureUsageService } from "@/features/feature-usage/service/feature-usage-service";
import type { IFeatureUsageModel } from "@/features/feature-usage/data/feature-usage-model/types";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LLMService } from "@/features/llm/service/llm-service";
import { createFallbackLanguageModel } from "@/features/llm/utils/fallback-language-model";
import { extractReceiptFromFile } from "@/features/llm/utils/extract-receipt-from-file";
import { estimateReceiptParseTokens } from "@/features/llm/utils/extract-receipt-from-file/estimate-tokens";
import { recommendAccounts } from "@/features/llm/utils/recommend-accounts";
import { getUserTier } from "@/features/stripe/operations/get-user-tier";
import {
  getTierLimits,
  SubscriptionTier,
} from "@/features/stripe/service/stripe";
import type { Identity } from "@/server/api/identity";
import { RateLimitedError } from "@/shared/errors";
import { estimateAgentStepTokens } from "../beancount-agent";
import { SelfHostedAgentHandler } from "../self-hosted-agent-handler";
import { answering } from "@/features/llm/service/__tests__/helpers/answering";

// The tier lookup is Stripe I/O, and the receipt's two model calls are the
// provider; the usage service, its tier limits and the parse run for real.
jest.mock("@/features/stripe/operations/get-user-tier");
jest.mock("@/features/llm/utils/extract-receipt-from-file", () => ({
  extractReceiptFromFile: jest.fn(),
}));
jest.mock("@/features/llm/utils/recommend-accounts", () => ({
  recommendAccounts: jest.fn(),
}));
/** Makes `parseReceipt` ask for approval, which no self-metered tool does yet. */
const mockParse = { asks: false };
jest.mock("@/features/ai-agent/tools/parse-receipt-tool", () => {
  const actual = jest.requireActual<
    typeof import("@/features/ai-agent/tools/parse-receipt-tool")
  >("@/features/ai-agent/tools/parse-receipt-tool");
  return {
    ...actual,
    createParseReceiptTool: (
      ctx: Parameters<typeof actual.createParseReceiptTool>[0],
    ) => ({
      ...actual.createParseReceiptTool(ctx),
      ...(mockParse.asks && { needsApproval: true }),
    }),
  };
});
/** Every log line written, as `[level, message, meta]`. */
const mockLines: unknown[][] = [];
jest.mock("@/shared/logger", () => {
  const record =
    (level: string) =>
    (...args: unknown[]) =>
      mockLines.push([level, ...args]);
  const logger = {
    debug: record("debug"),
    info: record("info"),
    warn: record("warn"),
    error: record("error"),
    child: () => logger,
  };
  return { logger };
});

/**
 * The agent turn holds one model call's worth of the AI allowance before each
 * call, and is charged what it has used before every call after the first, so
 * a burst of turns near the limit reaches the model once. Driven through the real handler, agent, tools, usage service
 * and Anthropic adapter; the provider's HTTP and the usage row are faked.
 */
const FREE_QUOTA = getTierLimits(SubscriptionTier.FREE).aiCfoTokensMax;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read"]),
};
const RECEIPT_KEY = "tmp/usr_alice/receipt.jpg";
/** A key the parse refuses before it holds anything or calls a model. */
const BOGUS_KEY = "";
const messages: UIMessage[] = [
  {
    id: "u1",
    role: "user",
    parts: [{ type: "text", text: "What did I spend on coffee?" }],
  },
];
/** What the turn holds for a model call: its first, the question as prompt. */
const turnHold = estimateAgentStepTokens([
  {
    role: "user",
    content: [{ type: "text", text: "What did I spend on coffee?" }],
  },
]);
/** One step as the fake provider reports it: 120 tokens in, 30 out. */
const STEP_TOKENS = 150;
/** The receipt's extraction plus its recommendation. */
const RECEIPT_TOKENS = 1_300;
/** The receipt's extraction: its answer, for 960 tokens. */
const extraction = answering(960, {
  transaction: {
    date: "2026-08-01",
    payee: "Coffee shop",
    description: "Latte",
    amount: -4.5,
  },
});
/** What the receipt parse holds while it runs. */
const RECEIPT_HOLD = estimateReceiptParseTokens({
  format: "jpg",
  mediaType: "image/jpeg",
});
/** The provider refusing a call, as it does a prompt over the context window. */
const refusal = () =>
  reply(
    JSON.stringify({
      type: "error",
      error: { type: "invalid_request_error", message: "prompt is too long" },
    }),
    400,
  );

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

function sse(events: unknown[]): string {
  return events
    .map(
      (event) =>
        `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
    )
    .join("");
}

/**
 * One Anthropic step: a block of text, or a call to `parseReceipt` for
 * `objectKey`.
 */
function step(
  content: "text" | "parseReceipt",
  objectKey = RECEIPT_KEY,
): string {
  const block =
    content === "text"
      ? [
          {
            type: "content_block_start",
            index: 0,
            content_block: { type: "text", text: "" },
          },
          {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "About $4.50." },
          },
        ]
      : [
          {
            type: "content_block_start",
            index: 0,
            content_block: {
              type: "tool_use",
              id: "toolu_1",
              name: "parseReceipt",
              input: {},
            },
          },
          {
            type: "content_block_delta",
            index: 0,
            delta: {
              type: "input_json_delta",
              partial_json: JSON.stringify({ objectKey }),
            },
          },
        ];
  return sse([
    {
      type: "message_start",
      message: {
        id: "msg_1",
        model: "claude-sonnet-5",
        role: "assistant",
        content: [],
        usage: { input_tokens: 120, output_tokens: 1 },
      },
    },
    ...block,
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: content === "text" ? "end_turn" : "tool_use" },
      usage: { output_tokens: 30 },
    },
    { type: "message_stop" },
  ]);
}

/** One OpenAI Responses API step of text, as `model` reports it. */
function openAiStep(model: string): string {
  return [
    {
      type: "response.created",
      response: { id: "resp_1", created_at: 0, model },
    },
    {
      type: "response.output_item.added",
      output_index: 0,
      item: { type: "message", id: "msg_1" },
    },
    {
      type: "response.output_text.delta",
      item_id: "msg_1",
      output_index: 0,
      delta: "About $4.50.",
    },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: { type: "message", id: "msg_1" },
    },
    {
      type: "response.completed",
      response: {
        incomplete_details: null,
        usage: { input_tokens: 120, output_tokens: 30 },
      },
    },
  ]
    .map((event) => `data: ${JSON.stringify(event)}\n\n`)
    .join("");
}

/**
 * A response that closes as Node's does, after its end, or as soon as the
 * client has read `leaveAt`.
 */
function fakeResponse(leaveAt?: string) {
  let text = "";
  let finish!: () => void;
  const ended = new Promise<void>((resolve) => (finish = resolve));
  const res = Object.assign(new EventEmitter(), {
    writeHead: () => res,
    setHeader: () => undefined,
    write(chunk: string | Uint8Array) {
      text +=
        typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      if (leaveAt && text.includes(leaveAt)) res.emit("close");
      return true;
    },
    writableEnded: false,
    end(chunk?: string | Uint8Array) {
      if (chunk) res.write(chunk);
      res.writableEnded = true;
      finish();
      res.emit("close");
    },
  });
  const chunks = async () => {
    await ended;
    return text
      .split("\n")
      .filter((line) => line.startsWith("data: ") && line !== "data: [DONE]")
      .map(
        (line) =>
          JSON.parse(line.slice("data: ".length)) as {
            type: string;
            toolCallId?: string;
            output?: unknown;
          },
      );
  };
  return { res, chunks };
}

/** Let the usage row's pending round trips (a settle, a charge) finish. */
async function drain() {
  for (let i = 0; i < 20; i++)
    await new Promise((resolve) => setImmediate(resolve));
}

/** The Anthropic model alone, calling `fetch`. */
const anthropicOnly = (fetch: typeof globalThis.fetch) =>
  createAnthropic({ apiKey: "test", fetch })("claude-sonnet-5");

function setup(
  initialCount: number,
  replies: (requestIndex: number, url: string) => Response,
  model: (fetch: typeof globalThis.fetch) => LanguageModelV4 = anthropicOnly,
) {
  const row = memoryUsageRow(initialCount);
  const allow = {
    authorize: jest.fn(async () => ({ allowed: true })),
    authorizeOrThrow: jest.fn(async () => ({ allowed: true })),
  };
  const aiCfoUsage = new AiCfoUsageService(
    new FeatureUsageService({ featureUsage: row.model }, {} as never),
    {} as never,
    allow as never,
  );
  const llm = new LLMService(
    {} as never,
    {
      getObjectMetadata: async () => ({
        contentType: "image/jpeg",
        contentLength: 50_000,
      }),
      generateDownloadUrl: async () => ({
        downloadUrl: "https://storage.invalid/receipt",
        expiresIn: 600,
      }),
    } as never,
    aiCfoUsage,
    {
      openai: { apiKey: "", baseUrl: "" },
      tempAssetMaxBytes: 20 * 1024 * 1024,
    } as never,
    allow as never,
  );
  const requests: { countWhenSent: number }[] = [];
  const fetch = (async (input: string | URL | Request) => {
    requests.push({ countWhenSent: row.count() });
    return replies(requests.length - 1, String(input));
  }) as typeof globalThis.fetch;
  const handler = new SelfHostedAgentHandler(
    model(fetch),
    aiCfoUsage,
    llm,
    {} as never,
    {
      authorizeOrThrow: jest.fn().mockResolvedValue({ allowed: true }),
      // The write upgrade is refused: the turn gets the read-only agent.
      authorize: jest.fn().mockResolvedValue({ allowed: false }),
    },
    {} as never,
  );
  const queryShellText = jest.fn(async () => ({ text: "1", rowCount: 1 }));
  const ask = (leaveAt?: string, conversation: UIMessage[] = messages) => {
    const { res, chunks } = fakeResponse(leaveAt);
    return handler
      .handle(
        {
          messages: conversation,
          ledgerId: "alice/main",
          userId: identity.userId,
          services: { ledgerShell: { queryShellText } } as never,
          identity,
        },
        res as never,
      )
      .then(() => chunks());
  };
  return { ask, requests, count: row.count, queryShellText };
}

const reply = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: {
      "content-type": status === 200 ? "text/event-stream" : "application/json",
    },
  });

let priorAnthropic: string;
beforeAll(() => {
  priorAnthropic = config.anthropic.apiKey;
  config.anthropic.apiKey = "fixture";
});
afterAll(() => {
  config.anthropic.apiKey = priorAnthropic;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockLines.length = 0;
  mockParse.asks = false;
  jest.mocked(getUserTier).mockResolvedValue(SubscriptionTier.FREE);
  jest.mocked(extractReceiptFromFile).mockImplementation(extraction);
  jest.mocked(recommendAccounts).mockImplementation(
    answering(340, {
      recommendation: {
        sourceAccount: "Assets:Cash",
        targetAccount: "Expenses:Coffee",
        confidence: 0.9,
        reasoning: "A coffee purchase paid in cash.",
      },
    }),
  );
  jest
    .spyOn(LedgerAccountService.prototype, "getAccountDirectives")
    .mockResolvedValue([
      { account: "Assets:Cash", closedAt: null },
      { account: "Expenses:Coffee", closedAt: null },
    ] as never);
});
afterEach(() => jest.restoreAllMocks());

describe("the agent turn's AI allowance on a free plan", () => {
  it("lets a burst of turns at the limit reach the model once, and charges what it used", async () => {
    const f = setup(FREE_QUOTA - 1, () => reply(step("text")));

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => f.ask()),
    );
    await drain();

    const refused = results.flatMap((r) =>
      r.status === "rejected" ? [r.reason as unknown] : [],
    );
    expect(refused).toHaveLength(9);
    for (const reason of refused) {
      expect(reason).toBeInstanceOf(RateLimitedError);
      expect(reason).toMatchObject({
        metadata: { quotaScope: "account_monthly", limitOwner: "REQUESTER" },
      });
    }
    expect(f.requests).toEqual([{ countWhenSent: FREE_QUOTA - 1 + turnHold }]);
    expect(f.count()).toBe(FREE_QUOTA - 1 + STEP_TOKENS);
  });

  it("admits a turn one token short of the limit, as before", async () => {
    const f = setup(FREE_QUOTA - 1, () => reply(step("text")));

    const stream = await f.ask();
    await drain();

    expect(stream).toContainEqual(
      expect.objectContaining({ type: "text-delta" }),
    );
    expect(f.count()).toBe(FREE_QUOTA - 1 + STEP_TOKENS);
  });

  it("charges a turn once when its client leaves as the answer ends", async () => {
    const f = setup(5_000, () => reply(step("text")));

    await f.ask('"type":"finish"');
    await drain();

    expect(f.count()).toBe(5_000 + STEP_TOKENS);
  });

  it("is charged what it used before a receipt parse, which is admitted as it is outside a turn, and holds a step again after it", async () => {
    // Below the limit, but not by the turn's hold: the parse would be
    // refused for the turn's own hold.
    const initial = FREE_QUOTA - Math.floor(turnHold / 2);
    const f = setup(initial, (index) =>
      reply(step(index === 0 ? "parseReceipt" : "text")),
    );
    let duringParse: number | undefined;
    jest.mocked(extractReceiptFromFile).mockImplementation(async (call) => {
      duringParse = f.count();
      return extraction(call);
    });

    const stream = await f.ask();
    await drain();

    const output = stream.find(
      (chunk) =>
        chunk.type === "tool-output-available" &&
        chunk.toolCallId === "toolu_1",
    );
    expect(output?.output).toMatchObject({
      ok: true,
      result: { payee: "Coffee shop", targetAccount: "Expenses:Coffee" },
    });
    expect(extractReceiptFromFile).toHaveBeenCalledTimes(1);
    // The parse holds its own share; the turn has been charged its step.
    expect(duringParse).toBe(initial + STEP_TOKENS + RECEIPT_HOLD);
    expect(f.requests).toEqual([
      { countWhenSent: initial + turnHold },
      { countWhenSent: initial + STEP_TOKENS + RECEIPT_TOKENS + turnHold },
    ]);
    expect(f.count()).toBe(initial + RECEIPT_TOKENS + 2 * STEP_TOKENS);
  });

  it("ends after a receipt parse that leaves no allowance for another step", async () => {
    // The parse is admitted, and what it uses spends the allowance.
    const initial = FREE_QUOTA - RECEIPT_TOKENS;
    const f = setup(initial, (index) =>
      reply(step(index === 0 ? "parseReceipt" : "text")),
    );

    const stream = await f.ask();
    await drain();

    expect(stream).toContainEqual(
      expect.objectContaining({
        type: "tool-output-available",
        output: expect.objectContaining({ ok: true }),
      }),
    );
    expect(stream).toContainEqual(expect.objectContaining({ type: "finish" }));
    expect(f.requests).toHaveLength(1);
    expect(f.count()).toBe(initial + STEP_TOKENS + RECEIPT_TOKENS);
  });

  it("at the limit, ends a turn after a bogus parse, before the step that would overflow, charging the step that asked", async () => {
    const initial = FREE_QUOTA - 1;
    const f = setup(initial, (index) =>
      index === 0 ? reply(step("parseReceipt", BOGUS_KEY)) : refusal(),
    );

    const stream = await f.ask();
    await drain();

    expect(stream).toContainEqual(
      expect.objectContaining({
        type: "tool-output-available",
        output: expect.objectContaining({ ok: false }),
      }),
    );
    expect(extractReceiptFromFile).not.toHaveBeenCalled();
    // The parse spent nothing, but the step before it spent the allowance:
    // no model call follows it.
    expect(f.requests).toHaveLength(1);
    expect(f.count()).toBe(initial + STEP_TOKENS);
  });

  it("charges the step that parsed a bogus key when the step after it overflows", async () => {
    // The AI SDK logs a provider error it streams.
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    const initial = 5_000;
    const f = setup(initial, (index) =>
      index === 0 ? reply(step("parseReceipt", BOGUS_KEY)) : refusal(),
    );

    const stream = await f.ask();
    await drain();

    expect(stream).toContainEqual(expect.objectContaining({ type: "error" }));
    // The step after the parse is sent holding a step again.
    expect(f.requests).toEqual([
      { countWhenSent: initial + turnHold },
      { countWhenSent: initial + STEP_TOKENS + turnHold },
    ]);
    expect(f.count()).toBe(initial + STEP_TOKENS);
  });

  it("charges a turn whose client leaves after a receipt parse once", async () => {
    const initial = 5_000;
    const f = setup(initial, (index) =>
      reply(step(index === 0 ? "parseReceipt" : "text")),
    );

    await f.ask('"type":"tool-output-available"');
    await drain();

    expect(f.count()).toBe(initial + STEP_TOKENS + RECEIPT_TOKENS);
  });

  it("releases a failed turn's hold without charging it", async () => {
    // The AI SDK logs a provider error it streams.
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    const initial = 5_000;
    const f = setup(initial, () => refusal());

    const stream = await f.ask();
    await drain();

    expect(stream).toContainEqual(expect.objectContaining({ type: "error" }));
    expect(f.requests).toEqual([{ countWhenSent: initial + turnHold }]);
    expect(f.count()).toBe(initial);
  });

  it("records each turn's hold against what it used, tagged as the agent, and logs nothing the turn said", async () => {
    // The AI SDK logs a provider error it streams.
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    const f = setup(5_000, (index) =>
      index === 0 ? reply(step("text")) : refusal(),
    );

    await f.ask();
    await f.ask();
    await drain();

    const recorded = mockLines
      .filter(([, message]) => message === "AI usage hold settled")
      .map(([, , meta]) => meta);
    const turn = {
      userId: identity.userId,
      surface: "agent",
      model: "claude-sonnet-5",
      reservedTokens: turnHold,
    };
    expect(recorded).toEqual([
      { ...turn, outcome: "charged", actualTokens: STEP_TOKENS },
      // The failed turn's hold is released, not charged.
      { ...turn, outcome: "released", actualTokens: 0 },
    ]);
    const written = JSON.stringify(mockLines);
    expect(written).not.toContain("What did I spend on coffee?");
    expect(written).not.toContain("About $4.50.");
  });

  it("records a turn the fallback provider answered against the fallback's model, as it reports it", async () => {
    /** The model OpenAI reports it ran (config asks for `gpt-4o`). */
    const FALLBACK_MODEL = "gpt-4o-2024-08-06";
    const priorOpenAi = config.openai.apiKey;
    config.openai.apiKey = "fixture";
    try {
      const answeredBy: string[] = [];
      // The primary (Anthropic) is overloaded; the fallback (OpenAI) answers.
      const f = setup(
        5_000,
        (_index, url) => {
          if (url.endsWith("/messages")) {
            answeredBy.push("primary refused");
            return new Response(
              JSON.stringify({
                type: "error",
                error: { type: "overloaded_error", message: "Overloaded" },
              }),
              { status: 529, headers: { "content-type": "application/json" } },
            );
          }
          answeredBy.push("fallback");
          return reply(openAiStep(FALLBACK_MODEL));
        },
        // The production fallback model reads the global fetch.
        (fetch) => {
          jest.spyOn(global, "fetch").mockImplementation(fetch);
          return createFallbackLanguageModel();
        },
      );

      const stream = await f.ask();
      await drain();

      expect(stream).toContainEqual(
        expect.objectContaining({ type: "text-delta", delta: "About $4.50." }),
      );
      expect(answeredBy).toEqual(["primary refused", "fallback"]);
      const recorded = mockLines
        .filter(([, message]) => message === "AI usage hold settled")
        .map(([, , meta]) => meta);
      expect(recorded).toEqual([
        {
          userId: identity.userId,
          surface: "agent",
          model: FALLBACK_MODEL,
          outcome: "charged",
          reservedTokens: turnHold,
          actualTokens: STEP_TOKENS,
        },
      ]);
    } finally {
      config.openai.apiKey = priorOpenAi;
    }
  });
});

describe("an approval in the conversation", () => {
  /** The question, then a call to `tool` marked approved. */
  const approved = (tool: string, input: unknown): UIMessage[] => [
    ...messages,
    {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "step-start" },
        {
          type: `tool-${tool}`,
          toolCallId: "toolu_9",
          state: "approval-responded",
          approval: { id: "ap1", approved: true },
          input,
        },
      ],
    } as UIMessage,
  ];
  /**
   * `turns` turns, each started once the one before it was refused or its
   * request reached the provider, whose replies all stay open until the last
   * has started. A burst started at once is serialized by the first hold.
   */
  async function oneAfterAnother(turns: number, conversation: UIMessage[]) {
    let finishReplies!: () => void;
    const finished = new Promise<void>((resolve) => (finishReplies = resolve));
    let asked = () => {};
    const f = setup(FREE_QUOTA - 1, () => {
      asked();
      return new Response(
        new ReadableStream<Uint8Array>({
          async start(controller) {
            await finished;
            controller.enqueue(new TextEncoder().encode(step("text")));
            controller.close();
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    });
    const started: ReturnType<typeof f.ask>[] = [];
    for (let i = 0; i < turns; i++) {
      const reached = new Promise<void>((resolve) => (asked = resolve));
      const turn = f.ask(undefined, conversation);
      started.push(turn);
      await Promise.race([reached, turn.catch(() => undefined)]);
    }
    const requests = [...f.requests];
    finishReplies();
    const results = await Promise.allSettled(started);
    await drain();
    return { f, requests, results };
  }

  it("runs no tool that does not ask for one: turns at the limit, one after another, reach the model once", async () => {
    const { f, requests, results } = await oneAfterAnother(
      5,
      approved("parseReceipt", { objectKey: BOGUS_KEY }),
    );

    expect(requests).toHaveLength(1);
    expect(requests[0].countWhenSent).toBeGreaterThan(FREE_QUOTA);
    const [first, ...rest] = results;
    expect(
      first.status === "fulfilled" &&
        first.value.filter((chunk) => chunk.toolCallId === "toolu_9"),
    ).toEqual([expect.objectContaining({ type: "tool-output-error" })]);
    for (const refused of rest)
      expect(refused).toMatchObject({
        status: "rejected",
        reason: expect.any(RateLimitedError),
      });
    expect(f.count()).toBe(FREE_QUOTA - 1 + STEP_TOKENS);
  });

  it("answers a read tool's with an error, without reading the ledger", async () => {
    const f = setup(5_000, () => reply(step("text")));

    const stream = await f.ask(
      undefined,
      approved("runBqlQuery", { query: "SELECT 1" }),
    );
    await drain();

    expect(f.queryShellText).not.toHaveBeenCalled();
    expect(stream).toContainEqual(
      expect.objectContaining({
        type: "tool-output-error",
        toolCallId: "toolu_9",
      }),
    );
    expect(f.requests).toHaveLength(1);
    expect(f.count()).toBe(5_000 + STEP_TOKENS);
  });

  it("keeps the turn's hold when it runs a self-metered tool before the first model call", async () => {
    mockParse.asks = true;
    const { requests } = await oneAfterAnother(
      5,
      approved("parseReceipt", { objectKey: BOGUS_KEY }),
    );

    expect(requests).toHaveLength(1);
    expect(requests[0].countWhenSent).toBeGreaterThan(FREE_QUOTA);
  });

  it.each([true, false])(
    "releases that hold when the first model call fails (parse asks: %s)",
    async (asks) => {
      jest.spyOn(console, "error").mockImplementation(() => undefined);
      mockParse.asks = asks;
      const f = setup(5_000, () => refusal());

      await f.ask(
        undefined,
        approved("parseReceipt", { objectKey: BOGUS_KEY }),
      );
      await drain();

      expect(f.requests).toHaveLength(1);
      expect(f.count()).toBe(5_000);
    },
  );
});

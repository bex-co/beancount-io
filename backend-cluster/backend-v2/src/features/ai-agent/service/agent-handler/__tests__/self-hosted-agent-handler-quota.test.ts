import "reflect-metadata";
import { EventEmitter } from "node:events";
import { createAnthropic } from "@ai-sdk/anthropic";
import type { UIMessage } from "ai";
import { config } from "@/config/config";
import { AiCfoUsageService } from "@/features/feature-usage/service/ai-cfo-usage-service";
import { FeatureUsageService } from "@/features/feature-usage/service/feature-usage-service";
import type { IFeatureUsageModel } from "@/features/feature-usage/data/feature-usage-model/types";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LLMService } from "@/features/llm/service/llm-service";
import { extractReceiptFromFile } from "@/features/llm/utils/extract-receipt-from-file";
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

// The tier lookup is Stripe I/O, and the receipt's two model calls are the
// provider; the usage service, its tier limits and the parse run for real.
jest.mock("@/features/stripe/operations/get-user-tier");
jest.mock("@/features/llm/utils/extract-receipt-from-file", () => ({
  extractReceiptFromFile: jest.fn(),
}));
jest.mock("@/features/llm/utils/recommend-accounts", () => ({
  recommendAccounts: jest.fn(),
}));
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
 * The agent turn holds one model step's worth of the AI allowance from
 * admission until it ends, so a burst of turns near the limit reaches the
 * model once. Driven through the real handler, agent, tools, usage service
 * and Anthropic adapter; the provider's HTTP and the usage row are faked.
 */
const FREE_QUOTA = getTierLimits(SubscriptionTier.FREE).aiCfoTokensMax;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read"]),
};
const RECEIPT_KEY = "tmp/usr_alice/receipt.jpg";
const messages: UIMessage[] = [
  {
    id: "u1",
    role: "user",
    parts: [{ type: "text", text: "What did I spend on coffee?" }],
  },
];
/** What the turn holds while it runs. */
const turnHold = estimateAgentStepTokens(messages);
/** One step as the fake provider reports it: 120 tokens in, 30 out. */
const STEP_TOKENS = 150;
/** The receipt's extraction plus its recommendation. */
const RECEIPT_TOKENS = 1_300;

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

/** One Anthropic step: a block of text, or a call to `parseReceipt`. */
function step(content: "text" | "parseReceipt"): string {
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
              partial_json: JSON.stringify({ objectKey: RECEIPT_KEY }),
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

/** A response that closes as Node's does, after its end. */
function fakeResponse() {
  let text = "";
  let finish!: () => void;
  const ended = new Promise<void>((resolve) => (finish = resolve));
  const res = Object.assign(new EventEmitter(), {
    writeHead: () => res,
    setHeader: () => undefined,
    write(chunk: string | Uint8Array) {
      text +=
        typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      return true;
    },
    end(chunk?: string | Uint8Array) {
      if (chunk) res.write(chunk);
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

function setup(
  initialCount: number,
  replies: (requestIndex: number) => Response,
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
  const fetch = (async () => {
    requests.push({ countWhenSent: row.count() });
    return replies(requests.length - 1);
  }) as typeof globalThis.fetch;
  const handler = new SelfHostedAgentHandler(
    createAnthropic({ apiKey: "test", fetch })("claude-sonnet-5"),
    aiCfoUsage,
    llm,
    {} as never,
    {
      authorizeOrThrow: jest.fn().mockResolvedValue({ allowed: true }),
      // The write upgrade is refused: the turn gets the read-only agent.
      authorize: jest.fn().mockResolvedValue({ allowed: false }),
    },
  );
  const ask = () => {
    const { res, chunks } = fakeResponse();
    return handler
      .handle(
        {
          messages,
          ledgerId: "alice/main",
          userId: identity.userId,
          services: {} as never,
          identity,
        },
        res as never,
      )
      .then(() => chunks());
  };
  return { ask, requests, count: row.count };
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
  mockLines.length = 0;
  jest.mocked(getUserTier).mockResolvedValue(SubscriptionTier.FREE);
  jest.mocked(extractReceiptFromFile).mockResolvedValue({
    transaction: {
      date: "2026-08-01",
      payee: "Coffee shop",
      description: "Latte",
      amount: -4.5,
    },
    tokenUsage: { inputTokens: 900, outputTokens: 60 },
  });
  jest.mocked(recommendAccounts).mockResolvedValue({
    recommendation: {
      sourceAccount: "Assets:Cash",
      targetAccount: "Expenses:Coffee",
      confidence: 0.9,
      reasoning: "A coffee purchase paid in cash.",
    },
    tokenUsage: { inputTokens: 300, outputTokens: 40 },
  });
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

  it("hands its hold back before a receipt parse, which is admitted as it is outside a turn", async () => {
    // Below the limit, but not by the turn's hold: the parse would be
    // refused for the turn's own hold.
    const initial = FREE_QUOTA - Math.floor(turnHold / 2);
    const f = setup(initial, (index) =>
      reply(step(index === 0 ? "parseReceipt" : "text")),
    );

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
    expect(f.requests).toHaveLength(2);
    expect(f.count()).toBe(initial + RECEIPT_TOKENS + 2 * STEP_TOKENS);
  });

  it("releases a failed turn's hold without charging it", async () => {
    // The AI SDK logs a provider error it streams.
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    const initial = 5_000;
    const f = setup(initial, () =>
      reply(
        JSON.stringify({
          type: "error",
          error: { type: "invalid_request_error", message: "fixture refusal" },
        }),
        400,
      ),
    );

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
      index === 0
        ? reply(step("text"))
        : reply(
            JSON.stringify({
              type: "error",
              error: {
                type: "invalid_request_error",
                message: "fixture refusal",
              },
            }),
            400,
          ),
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
});

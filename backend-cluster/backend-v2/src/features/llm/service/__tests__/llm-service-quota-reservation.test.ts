jest.mock("../../utils/categorize-transactions", () => ({
  categorizeTransactions: jest.fn(),
}));
jest.mock("../../utils/extract-transactions-from-file", () => ({
  extractTransactionsFromFile: jest.fn(),
}));
jest.mock("../../utils/extract-receipt-from-file", () => ({
  extractReceiptFromFile: jest.fn(),
}));
jest.mock("../../utils/recommend-accounts", () => ({
  recommendAccounts: jest.fn(),
}));
jest.mock("@/features/stripe/operations/get-user-tier");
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
import { register } from "prom-client";
import { aiQuotaHoldUsageRatio } from "@/metrics/metrics-definitions";
import { observed } from "@/metrics/__tests__/metric-values";
import { categorizeTransactions } from "../../utils/categorize-transactions";
import { estimateCategorizationTokens } from "../../utils/categorize-transactions/estimate-tokens";
import { extractTransactionsFromFile } from "../../utils/extract-transactions-from-file";
import { estimateFileParseTokens } from "../../utils/extract-transactions-from-file/estimate-tokens";
import { extractReceiptFromFile } from "../../utils/extract-receipt-from-file";
import { estimateReceiptParseTokens } from "../../utils/extract-receipt-from-file/estimate-tokens";
import { recommendAccounts } from "../../utils/recommend-accounts";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { MAX_SUGGEST_TRANSACTIONS } from "../../utils/suggest-categories-cap";
import { EXEMPT_MONTHLY_TOKENS } from "../assisted-ai-quota";
import { LLMService } from "../llm-service";
import { config } from "@/config/config";
import { AiCfoUsageService } from "@/features/feature-usage/service/ai-cfo-usage-service";
import type { IFeatureUsageModel } from "@/features/feature-usage/data/feature-usage-model/types";
import { getUserTier } from "@/features/stripe/operations/get-user-tier";
import {
  getTierLimits,
  SubscriptionTier,
} from "@/features/stripe/service/stripe";
import { BadUserInputError, ResourceLimitReachedError } from "@/shared/errors";
import type { Identity } from "@/server/api/identity";
import { answering } from "./helpers/answering";
import {
  ACCOUNTS,
  makeServiceWithSpies,
  memoryUsageModel,
  storedUpload,
} from "./helpers/llm-service-fixture";

const FREE_QUOTA = getTierLimits(SubscriptionTier.FREE).aiCfoTokensMax;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
function makeService(model: IFeatureUsageModel) {
  return makeServiceWithSpies(model).service;
}

const batchOf = (length: number) =>
  Array.from({ length }, (_, rowIndex) => ({
    rowIndex,
    date: "2026-08-01",
    payee: `Coffee shop ${rowIndex}`,
    description: "Card purchase",
    amount: -4.5,
  }));

/** What the service reserves for this batch against the fixture ledger. */
const estimateFor = (transactions: ReturnType<typeof batchOf>) =>
  estimateCategorizationTokens({
    transactions,
    existingAccounts: ACCOUNTS,
    recentExamples: [],
    autoAccounts: false,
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
  jest.mocked(getUserTier).mockResolvedValue(SubscriptionTier.FREE);
  jest.mocked(categorizeTransactions).mockReset();
});

/** Every call uses exactly what it reserved: the most a reservation allows. */
function modelUses(tokens: number) {
  jest.mocked(categorizeTransactions).mockImplementation(async (call) => {
    await new Promise((resolve) => setImmediate(resolve));
    return answering(tokens, {
      suggestions: [],
    })(call);
  });
}

async function runConcurrently(calls: number, size: number) {
  const usage = memoryUsageModel();
  const service = makeService(usage.model);
  const transactions = batchOf(size);
  const results = await Promise.allSettled(
    Array.from({ length: calls }, () =>
      service.suggestCategories(identity, "alice/main", transactions),
    ),
  );
  return { results, total: usage.total() };
}

describe("concurrent category suggestions on a free plan", () => {
  it("record at most the tier quota plus one call's reservation", async () => {
    const reservation = estimateFor(batchOf(MAX_SUGGEST_TRANSACTIONS));
    modelUses(reservation);

    const { results, total } = await runConcurrently(
      8,
      MAX_SUGGEST_TRANSACTIONS,
    );

    expect(total).toBeLessThanOrEqual(FREE_QUOTA + reservation);
    const admitted = results.filter((r) => r.status === "fulfilled");
    expect(admitted.length).toBeGreaterThanOrEqual(1);
    expect(total).toBe(admitted.length * reservation);
    for (const refused of results.filter((r) => r.status === "rejected"))
      expect(refused.reason).toBeInstanceOf(ResourceLimitReachedError);
  });

  it("admit calls only while the quota, reservations included, is unspent", async () => {
    const size = 20;
    const reservation = estimateFor(batchOf(size));
    modelUses(reservation);
    const calls = Math.ceil(FREE_QUOTA / reservation) + 5;

    const { results, total } = await runConcurrently(calls, size);

    const admitted = results.filter((r) => r.status === "fulfilled").length;
    expect(admitted).toBe(Math.ceil(FREE_QUOTA / reservation));
    expect(total).toBe(admitted * reservation);
    expect(total).toBeLessThanOrEqual(FREE_QUOTA + reservation);
  });

  it("settle each call to its real usage and release the hold of one no model answered", async () => {
    const usage = memoryUsageModel();
    const service = makeService(usage.model);
    const transactions = batchOf(10);

    modelUses(37);
    await service.suggestCategories(identity, "alice/main", transactions);
    expect(usage.total()).toBe(37);

    jest
      .mocked(categorizeTransactions)
      .mockRejectedValue(new Error("fixture provider unavailable"));
    await expect(
      service.suggestCategories(identity, "alice/main", transactions),
    ).rejects.toThrow("fixture provider unavailable");
    expect(usage.total()).toBe(37);
  });

  it("refuses an empty batch before authorization, quota, ledger, or model work", async () => {
    const usage = memoryUsageModel();
    const {
      service,
      usage: aiCfoUsage,
      authorizeOrThrow,
      getJournal,
      getLedgerPlugins,
      getLedgerAccounts,
    } = makeServiceWithSpies(usage.model);
    const checkSpy = jest.spyOn(aiCfoUsage, "check");
    const reserveSpy = jest.spyOn(aiCfoUsage, "reserve");
    const settleSpy = jest.spyOn(aiCfoUsage, "settle");

    await expect(
      service.suggestCategories(identity, "alice/main", []),
    ).rejects.toThrow(BadUserInputError);
    await expect(
      service.suggestCategories(identity, "alice/main", []),
    ).rejects.toMatchObject({
      category: "BAD_USER_INPUT",
      message: "transactions must contain at least one transaction",
      metadata: { field: "transactions" },
    });

    expect(authorizeOrThrow).not.toHaveBeenCalled();
    expect(checkSpy).not.toHaveBeenCalled();
    expect(reserveSpy).not.toHaveBeenCalled();
    expect(settleSpy).not.toHaveBeenCalled();
    expect(getLedgerAccounts).not.toHaveBeenCalled();
    expect(getJournal).not.toHaveBeenCalled();
    expect(getLedgerPlugins).not.toHaveBeenCalled();
    expect(categorizeTransactions).not.toHaveBeenCalled();
    expect(usage.total()).toBe(0);
  });
});

const roundTrip = () => new Promise((resolve) => setImmediate(resolve));

/** Start `calls` parses together and sort out which were refused. */
async function startTogether<T>(calls: number, parse: () => Promise<T>) {
  const results = await Promise.allSettled(
    Array.from({ length: calls }, parse),
  );
  const refused = results.flatMap((r) =>
    r.status === "rejected" ? [r.reason as unknown] : [],
  );
  return { admitted: results.length - refused.length, refused };
}

/**
 * A burst of parses from a free account one token short of its allowance:
 * each passes the up-front check together, then only one hold is admitted.
 */
async function burstAtLimit<T>(
  aiCfoUsage: AiCfoUsageService,
  parse: () => Promise<T>,
) {
  await aiCfoUsage.addTokenUsage(identity.userId, FREE_QUOTA - 1);
  return startTogether(10, parse);
}

/**
 * Waits inside a model call until every parse started with it has its hold,
 * and notes the most held at once.
 */
function holdsInPlace(usage: ReturnType<typeof memoryUsageModel>) {
  let most = 0;
  return {
    async wait() {
      for (let i = 0; i < 5; i++) await roundTrip();
      most = Math.max(most, usage.total());
    },
    most: () => most,
  };
}

describe("concurrent statement parses on a free plan", () => {
  const STATEMENT_BYTES = 2_048;
  const estimate = estimateFileParseTokens({
    format: "csv",
    mediaType: "text/csv",
    contentLength: STATEMENT_BYTES,
  });
  const parse = (service: LLMService) => () =>
    service.parseFile(identity, "tmp/usr_alice/statement.csv", "csv");

  beforeEach(() => jest.mocked(extractTransactionsFromFile).mockReset());

  it("reach the model once at the limit, and charge what it used", async () => {
    const usage = memoryUsageModel();
    const { service, usage: aiCfoUsage } = makeServiceWithSpies(
      usage.model,
      storedUpload("text/csv", STATEMENT_BYTES),
    );
    const heldDuringCall: number[] = [];
    jest
      .mocked(extractTransactionsFromFile)
      .mockImplementation(async (call) => {
        heldDuringCall.push(usage.total());
        await roundTrip();
        return answering(1_200, {
          transactions: [],
        })(call);
      });

    const { admitted, refused } = await burstAtLimit(
      aiCfoUsage,
      parse(service),
    );

    expect(admitted).toBe(1);
    expect(extractTransactionsFromFile).toHaveBeenCalledTimes(1);
    expect(heldDuringCall).toEqual([FREE_QUOTA - 1 + estimate]);
    for (const reason of refused)
      expect(reason).toBeInstanceOf(ResourceLimitReachedError);
    expect(usage.total()).toBe(FREE_QUOTA - 1 + 1_200);
  });

  it("admit three small statements parsed together on a fresh month", async () => {
    const usage = memoryUsageModel();
    const { service } = makeServiceWithSpies(
      usage.model,
      storedUpload("text/csv", STATEMENT_BYTES),
    );
    const holds = holdsInPlace(usage);
    jest
      .mocked(extractTransactionsFromFile)
      .mockImplementation(async (call) => {
        await holds.wait();
        return answering(1_200, {
          transactions: [],
        })(call);
      });

    const { admitted, refused } = await startTogether(3, parse(service));

    expect(refused).toEqual([]);
    expect(admitted).toBe(3);
    expect(extractTransactionsFromFile).toHaveBeenCalledTimes(3);
    expect(holds.most()).toBe(3 * estimate);
    expect(usage.total()).toBe(3 * 1_200);
  });

  it("release a failed parse's hold without charging it", async () => {
    const usage = memoryUsageModel();
    const { service } = makeServiceWithSpies(
      usage.model,
      storedUpload("text/csv", STATEMENT_BYTES),
    );
    jest
      .mocked(extractTransactionsFromFile)
      .mockRejectedValue(new Error("fixture provider unavailable"));

    await expect(parse(service)()).rejects.toThrow(
      "fixture provider unavailable",
    );
    expect(usage.total()).toBe(0);
  });
});

describe("concurrent receipt parses on a free plan", () => {
  const estimate = estimateReceiptParseTokens({
    format: "jpg",
    mediaType: "image/jpeg",
  });
  const parse = (service: LLMService) => () =>
    service.parseReceipt(identity, "tmp/usr_alice/receipt.jpg", "alice/main");

  beforeEach(() => {
    jest.mocked(extractReceiptFromFile).mockReset();
    jest.mocked(recommendAccounts).mockReset();
    jest
      .spyOn(LedgerAccountService.prototype, "getAccountDirectives")
      .mockResolvedValue(
        ACCOUNTS.map((account) => ({ account, closedAt: null })) as never,
      );
  });
  afterEach(() => jest.restoreAllMocks());

  it("reach the model once at the limit, and charge both calls' usage", async () => {
    const usage = memoryUsageModel();
    const { service, usage: aiCfoUsage } = makeServiceWithSpies(
      usage.model,
      storedUpload("image/jpeg", 50_000),
    );
    const heldDuringCall: number[] = [];
    jest.mocked(extractReceiptFromFile).mockImplementation(async (call) => {
      heldDuringCall.push(usage.total());
      await roundTrip();
      return answering(960, {
        transaction: {
          date: "2026-08-01",
          payee: "Coffee shop",
          description: "Latte",
          amount: -4.5,
        },
      })(call);
    });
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

    const { admitted, refused } = await burstAtLimit(
      aiCfoUsage,
      parse(service),
    );

    expect(admitted).toBe(1);
    expect(extractReceiptFromFile).toHaveBeenCalledTimes(1);
    expect(recommendAccounts).toHaveBeenCalledTimes(1);
    expect(heldDuringCall).toEqual([FREE_QUOTA - 1 + estimate]);
    for (const reason of refused)
      expect(reason).toBeInstanceOf(ResourceLimitReachedError);
    expect(usage.total()).toBe(FREE_QUOTA - 1 + 1_300);
  });

  it("admit five receipts parsed together on a fresh month", async () => {
    const usage = memoryUsageModel();
    const { service } = makeServiceWithSpies(
      usage.model,
      storedUpload("image/jpeg", 50_000),
    );
    const holds = holdsInPlace(usage);
    jest.mocked(extractReceiptFromFile).mockImplementation(async (call) => {
      await holds.wait();
      return answering(960, {
        transaction: {
          date: "2026-08-01",
          payee: "Coffee shop",
          description: "Latte",
          amount: -4.5,
        },
      })(call);
    });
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

    const { admitted, refused } = await startTogether(5, parse(service));

    expect(refused).toEqual([]);
    expect(admitted).toBe(5);
    expect(extractReceiptFromFile).toHaveBeenCalledTimes(5);
    expect(recommendAccounts).toHaveBeenCalledTimes(5);
    expect(holds.most()).toBe(5 * estimate);
    expect(usage.total()).toBe(5 * 1_300);
  });

  it("charge the extraction when the recommendation fails after it", async () => {
    const usage = memoryUsageModel();
    const { service } = makeServiceWithSpies(
      usage.model,
      storedUpload("image/jpeg", 50_000),
    );
    jest.mocked(extractReceiptFromFile).mockImplementation(
      answering(960, {
        transaction: {
          date: "2026-08-01",
          payee: "Coffee shop",
          description: "Latte",
          amount: -4.5,
        },
      }),
    );
    jest
      .mocked(recommendAccounts)
      .mockRejectedValue(new Error("fixture provider unavailable"));

    await expect(parse(service)()).rejects.toThrow(
      "fixture provider unavailable",
    );
    expect(usage.total()).toBe(960);
  });
});

describe("an app call exempt from the plan's allowance", () => {
  const RECEIPT = {
    date: "2026-08-01",
    payee: "Coffee shop",
    description: "Latte",
    amount: -4.5,
  };
  const RECOMMENDATION = {
    sourceAccount: "Assets:Cash",
    targetAccount: "Expenses:Coffee",
    confidence: 0.9,
    reasoning: "A coffee purchase paid in cash.",
  };
  const operations: {
    name: string;
    upload: unknown;
    /** What its model calls report using, together. */
    used: number;
    call: (service: LLMService) => Promise<unknown>;
  }[] = [
    {
      name: "parseFile",
      upload: storedUpload("text/csv", 2_048),
      used: 1_200,
      call: (service: LLMService) =>
        service.parseFile(
          identity,
          "tmp/usr_alice/statement.csv",
          "csv",
          "mobile",
        ),
    },
    {
      name: "parseReceipt",
      upload: storedUpload("image/jpeg", 50_000),
      used: 1_300,
      call: (service: LLMService) =>
        service.parseReceipt(
          identity,
          "tmp/usr_alice/receipt.jpg",
          "alice/main",
          "mobile",
        ),
    },
    {
      name: "suggestCategories",
      upload: {},
      used: 700,
      call: (service: LLMService) =>
        service.suggestCategories(
          identity,
          "alice/main",
          batchOf(10),
          "mobile",
        ),
    },
  ];
  const modelCalls = () =>
    [
      extractTransactionsFromFile,
      extractReceiptFromFile,
      recommendAccounts,
      categorizeTransactions,
    ].reduce((n, model) => n + jest.mocked(model).mock.calls.length, 0);

  /** The service for an account that has used `tokens` this month. */
  async function serviceAt(tokens: number, upload: unknown) {
    const usage = memoryUsageModel();
    const { service, usage: aiCfoUsage } = makeServiceWithSpies(
      usage.model,
      upload,
    );
    await aiCfoUsage.addTokenUsage(identity.userId, tokens);
    return { service, usage };
  }

  beforeEach(() => {
    jest
      .spyOn(LedgerAccountService.prototype, "getAccountDirectives")
      .mockResolvedValue(
        ACCOUNTS.map((account) => ({ account, closedAt: null })) as never,
      );
    jest
      .mocked(extractTransactionsFromFile)
      .mockReset()
      .mockImplementation(async (call) => {
        await roundTrip();
        return answering(1_200, {
          transactions: [],
        })(call);
      });
    jest
      .mocked(extractReceiptFromFile)
      .mockReset()
      .mockImplementation(async (call) => {
        await roundTrip();
        return answering(960, {
          transaction: RECEIPT,
        })(call);
      });
    jest
      .mocked(recommendAccounts)
      .mockReset()
      .mockImplementation(
        answering(340, {
          recommendation: RECOMMENDATION,
        }),
      );
    modelUses(700);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each(operations)(
    "$name is served past the plan's allowance and charged",
    async ({ call, upload, used }) => {
      const { service, usage } = await serviceAt(25_000, upload);

      await call(service);

      expect(usage.total()).toBe(25_000 + used);
    },
  );

  it.each(operations)(
    "$name is refused at the monthly ceiling before any model call",
    async ({ call, upload }) => {
      const { service, usage } = await serviceAt(EXEMPT_MONTHLY_TOKENS, upload);

      await expect(call(service)).rejects.toMatchObject({
        category: "RESOURCE_LIMIT_REACHED",
        message: expect.stringMatching(
          /^This account's monthly AI quota is used up \(2000000 of 2000000 tokens in \d{4}-\d\d\)\. It resets at /,
        ),
        metadata: {
          limit: EXEMPT_MONTHLY_TOKENS,
          current: EXEMPT_MONTHLY_TOKENS,
          limitOwner: "REQUESTER",
        },
      });
      expect(modelCalls()).toBe(0);
      expect(usage.total()).toBe(EXEMPT_MONTHLY_TOKENS);
    },
  );

  it("reaches the model once when calls arrive together just below the ceiling", async () => {
    const { call, upload, used } = operations[0];
    const { service, usage } = await serviceAt(
      EXEMPT_MONTHLY_TOKENS - 1,
      upload,
    );

    const { admitted, refused } = await startTogether(10, () => call(service));

    expect(admitted).toBe(1);
    expect(modelCalls()).toBe(1);
    expect(refused).toHaveLength(9);
    for (const reason of refused)
      expect(reason).toMatchObject({
        category: "RESOURCE_LIMIT_REACHED",
        message: expect.stringContaining("monthly AI quota is used up"),
      });
    expect(usage.total()).toBe(EXEMPT_MONTHLY_TOKENS - 1 + used);
  });

  it("releases the hold of a call that fails", async () => {
    const { call, upload } = operations[0];
    const { service, usage } = await serviceAt(25_000, upload);
    jest
      .mocked(extractTransactionsFromFile)
      .mockRejectedValue(new Error("fixture provider unavailable"));

    await expect(call(service)).rejects.toThrow("fixture provider unavailable");
    expect(usage.total()).toBe(25_000);
  });

  it.each([
    [SubscriptionTier.ORGANIZATION, "larger"],
    [SubscriptionTier.ENTERPRISE, "unlimited"],
  ])("keeps %s's %s allowance past the ceiling", async (tier) => {
    jest.mocked(getUserTier).mockResolvedValue(tier);
    const { call, upload, used } = operations[0];
    const { service, usage } = await serviceAt(EXEMPT_MONTHLY_TOKENS, upload);

    await call(service);

    expect(usage.total()).toBe(EXEMPT_MONTHLY_TOKENS + used);
  });
});

describe("each settled hold is recorded", () => {
  const STATEMENT_KEY = "tmp/usr_alice/hollowbrook-statement.csv";
  const RECEIPT_KEY = "tmp/usr_alice/hollowbrook-receipt.jpg";
  const PROMPT = "How much does Hollowbrook Trust owe me?";
  const REPLY = "Hollowbrook Trust owes you 412.50.";
  /** Uploads by key; each download URL carries a signature. */
  const uploads = {
    getObjectMetadata: async (key: string) =>
      key === STATEMENT_KEY
        ? { contentType: "text/csv", contentLength: 2_048 }
        : { contentType: "image/jpeg", contentLength: 50_000 },
    generateDownloadUrl: async (key: string) => ({
      downloadUrl: `https://storage.invalid/${key}?signature=synthetic-signature`,
      expiresIn: 600,
    }),
  };
  const transaction = {
    date: "2026-08-01",
    payee: "Hollowbrook Bakery",
    description: "Sourdough loaf",
    amount: -6.25,
  };

  beforeEach(() => {
    mockLines.length = 0;
    register.resetMetrics();
    jest.mocked(extractTransactionsFromFile).mockReset();
    jest.mocked(extractReceiptFromFile).mockImplementation(
      answering(960, {
        transaction,
      }),
    );
    jest.mocked(recommendAccounts).mockImplementation(
      answering(340, {
        recommendation: {
          sourceAccount: "Assets:Cash",
          targetAccount: "Expenses:Coffee",
          confidence: 0.9,
          reasoning: "A bakery purchase paid in cash.",
        },
      }),
    );
    jest
      .spyOn(LedgerAccountService.prototype, "getAccountDirectives")
      .mockResolvedValue(
        ACCOUNTS.map((account) => ({ account, closedAt: null })) as never,
      );
    jest.spyOn(global, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: REPLY } }],
            usage: { total_tokens: 37 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
  });
  afterEach(() => jest.restoreAllMocks());

  it("with the call's surface, model, held and used tokens, and logs nothing the call carried", async () => {
    const usage = memoryUsageModel();
    const { service } = makeServiceWithSpies(usage.model, uploads, {
      apiKey: "synthetic-proxy-key",
      baseUrl: "https://api.invalid/v1",
    });
    const proxyRequest = {
      model: "gpt-4o",
      messages: [{ role: "user", content: PROMPT }],
      max_completion_tokens: 100,
    };
    jest.mocked(extractTransactionsFromFile).mockImplementationOnce(
      answering(1200, {
        transactions: [transaction],
      }),
    );

    await service.invokeOpenAI(identity, proxyRequest);
    await service.parseFile(identity, STATEMENT_KEY, "csv");
    await service.parseReceipt(identity, RECEIPT_KEY, "alice/main");
    jest
      .mocked(extractTransactionsFromFile)
      .mockRejectedValueOnce(new Error("fixture provider unavailable"));
    await expect(
      service.parseFile(identity, STATEMENT_KEY, "csv"),
    ).rejects.toThrow("fixture provider unavailable");

    const statementHold = estimateFileParseTokens({
      format: "csv",
      mediaType: "text/csv",
      contentLength: 2_048,
    });
    const recorded = mockLines
      .filter(([, message]) => message === "AI usage hold settled")
      .map(([, , meta]) => meta);
    expect(recorded).toEqual([
      {
        userId: identity.userId,
        surface: "proxy",
        model: "gpt-4o",
        outcome: "charged",
        reservedTokens:
          Math.ceil(
            Buffer.byteLength(
              JSON.stringify({ ...proxyRequest, stream: false }),
            ) / 4,
          ) + 100,
        actualTokens: 37,
      },
      {
        userId: identity.userId,
        surface: "parseFile",
        model: config.llm.model,
        outcome: "charged",
        reservedTokens: statementHold,
        actualTokens: 1_200,
      },
      {
        userId: identity.userId,
        surface: "parseReceipt",
        model: config.llm.model,
        outcome: "charged",
        reservedTokens: estimateReceiptParseTokens({
          format: "jpg",
          mediaType: "image/jpeg",
        }),
        actualTokens: 1_300,
      },
      // A parse no model answered is released, not charged.
      {
        userId: identity.userId,
        surface: "parseFile",
        model: config.llm.model,
        outcome: "released",
        reservedTokens: statementHold,
        actualTokens: 0,
      },
    ]);
    for (const [surface, outcome, count] of [
      ["proxy", "charged", 1],
      ["parseFile", "charged", 1],
      ["parseReceipt", "charged", 1],
      ["parseFile", "released", 1],
      ["proxy", "released", 0],
    ] as const) {
      await expect(
        observed(aiQuotaHoldUsageRatio, { surface, outcome }),
      ).resolves.toMatchObject({ count });
    }

    const written = JSON.stringify(mockLines);
    for (const carried of [
      STATEMENT_KEY,
      RECEIPT_KEY,
      PROMPT,
      REPLY,
      "Hollowbrook",
      "Sourdough loaf",
      "synthetic-signature",
      "synthetic-proxy-key",
      "Expenses:Coffee",
      "alice/main",
    ])
      expect(written).not.toContain(carried);
  });
});

describe("a parse or suggestion the fallback provider answers", () => {
  const STATEMENT_KEY = "tmp/usr_alice/statement.csv";
  const RECEIPT_KEY = "tmp/usr_alice/receipt.jpg";
  /** The model the fallback provider reports it ran (config asks for `gpt-4o`). */
  const FALLBACK_MODEL = "gpt-4o-2024-08-06";
  const uploads = {
    getObjectMetadata: async (key: string) =>
      key === STATEMENT_KEY
        ? { contentType: "text/csv", contentLength: 2_048 }
        : { contentType: "image/jpeg", contentLength: 50_000 },
    generateDownloadUrl: async (key: string) => ({
      downloadUrl: `https://storage.invalid/${key}`,
      expiresIn: 600,
    }),
  };
  const transaction = {
    date: "2026-08-01",
    payee: "Corner Bakery",
    description: "Sourdough loaf",
    amount: -6.25,
  };

  /** One OpenAI Responses API reply whose text is `output` as JSON. */
  const fallbackReply = (
    output: unknown,
    usage: { input_tokens: number; output_tokens: number },
  ) =>
    Response.json({
      id: "resp_fixture",
      object: "response",
      created_at: 0,
      status: "completed",
      model: FALLBACK_MODEL,
      output: [
        {
          type: "message",
          id: "msg_fixture",
          status: "completed",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: JSON.stringify(output),
              annotations: [],
            },
          ],
        },
      ],
      usage: {
        ...usage,
        total_tokens: usage.input_tokens + usage.output_tokens,
      },
    });

  let priorOpenAi: string;
  let modelRequests: string[];
  beforeEach(() => {
    mockLines.length = 0;
    modelRequests = [];
    // The fallback model takes its keys from config when the service is built.
    priorOpenAi = config.openai.apiKey;
    config.openai.apiKey = "fixture";
    jest
      .mocked(extractTransactionsFromFile)
      .mockImplementation(
        jest.requireActual<
          typeof import("../../utils/extract-transactions-from-file")
        >("../../utils/extract-transactions-from-file")
          .extractTransactionsFromFile,
      );
    jest
      .mocked(extractReceiptFromFile)
      .mockImplementation(
        jest.requireActual<
          typeof import("../../utils/extract-receipt-from-file")
        >("../../utils/extract-receipt-from-file").extractReceiptFromFile,
      );
    jest
      .mocked(recommendAccounts)
      .mockImplementation(
        jest.requireActual<typeof import("../../utils/recommend-accounts")>(
          "../../utils/recommend-accounts",
        ).recommendAccounts,
      );
    jest
      .mocked(categorizeTransactions)
      .mockImplementation(
        jest.requireActual<
          typeof import("../../utils/categorize-transactions")
        >("../../utils/categorize-transactions").categorizeTransactions,
      );
    jest
      .spyOn(LedgerAccountService.prototype, "getAccountDirectives")
      .mockResolvedValue(
        ACCOUNTS.map((account) => ({ account, closedAt: null })) as never,
      );
    // The primary (Anthropic) is overloaded; the fallback (OpenAI) answers.
    jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith("https://storage.invalid/"))
        return new Response(
          "Date,Payee,Description,Amount\n2026-08-01,Corner Bakery,Sourdough loaf,-6.25\n",
        );
      if (url.endsWith("/messages")) {
        modelRequests.push("primary");
        return Response.json(
          {
            type: "error",
            error: { type: "overloaded_error", message: "Overloaded" },
          },
          { status: 529 },
        );
      }
      if (url.endsWith("/responses")) {
        modelRequests.push("fallback");
        // Only the categorization schema has a rowIndex.
        if (String(init?.body).includes("rowIndex"))
          return fallbackReply(
            {
              suggestions: [
                {
                  rowIndex: 0,
                  targetAccount: "Expenses:Coffee",
                  confidence: 0.9,
                  reasoning: "A coffee shop purchase.",
                },
              ],
            },
            { input_tokens: 500, output_tokens: 40 },
          );
        return String(init?.body).includes("sourceAccount")
          ? fallbackReply(
              {
                sourceAccount: "Assets:Cash",
                targetAccount: "Expenses:Coffee",
                confidence: 0.9,
                reasoning: "A bakery purchase paid in cash.",
              },
              { input_tokens: 300, output_tokens: 40 },
            )
          : fallbackReply(
              // The receipt's schema adds a currency; the statement's drops it.
              { transactions: [{ ...transaction, currency: "USD" }] },
              { input_tokens: 900, output_tokens: 60 },
            );
      }
      throw new Error(`unexpected request to ${url}`);
    });
  });
  afterEach(() => {
    config.openai.apiKey = priorOpenAi;
    jest.mocked(extractTransactionsFromFile).mockReset();
    jest.mocked(extractReceiptFromFile).mockReset();
    jest.mocked(recommendAccounts).mockReset();
    jest.mocked(categorizeTransactions).mockReset();
    jest.restoreAllMocks();
  });

  it("records each hold against the fallback's model, as it reports it", async () => {
    const usage = memoryUsageModel();
    const { service } = makeServiceWithSpies(usage.model, uploads);

    await expect(
      service.parseFile(identity, STATEMENT_KEY, "csv"),
    ).resolves.toMatchObject({ rows: [{ payee: "Corner Bakery" }] });
    await expect(
      service.parseReceipt(identity, RECEIPT_KEY, "alice/main"),
    ).resolves.toMatchObject({ payee: "Corner Bakery" });

    // Every model call reached the primary first, and the fallback answered.
    expect(modelRequests).toEqual([
      ...["primary", "fallback"],
      ...["primary", "fallback"],
      ...["primary", "fallback"],
    ]);
    const recorded = mockLines
      .filter(([, message]) => message === "AI usage hold settled")
      .map(([, , meta]) => meta);
    expect(recorded).toEqual([
      {
        userId: identity.userId,
        surface: "parseFile",
        model: FALLBACK_MODEL,
        outcome: "charged",
        reservedTokens: estimateFileParseTokens({
          format: "csv",
          mediaType: "text/csv",
          contentLength: 2_048,
        }),
        actualTokens: 960,
      },
      {
        userId: identity.userId,
        surface: "parseReceipt",
        model: FALLBACK_MODEL,
        outcome: "charged",
        reservedTokens: estimateReceiptParseTokens({
          format: "jpg",
          mediaType: "image/jpeg",
        }),
        actualTokens: 1_300,
      },
    ]);
  });

  it("records a category suggestion against the fallback's model", async () => {
    const usage = memoryUsageModel();
    const { service } = makeServiceWithSpies(usage.model);
    const transactions = batchOf(2);

    await expect(
      service.suggestCategories(identity, "alice/main", transactions),
    ).resolves.toMatchObject([
      { rowIndex: 0, targetAccount: "Expenses:Coffee", source: "llm" },
    ]);

    expect(modelRequests).toEqual(["primary", "fallback"]);
    const recorded = mockLines
      .filter(([, message]) => message === "AI usage hold settled")
      .map(([, , meta]) => meta);
    expect(recorded).toEqual([
      {
        userId: identity.userId,
        surface: "suggestCategories",
        model: FALLBACK_MODEL,
        outcome: "charged",
        reservedTokens: estimateFor(transactions),
        actualTokens: 540,
      },
    ]);
  });
});

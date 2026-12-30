jest.mock("@/features/stripe/operations/get-user-tier");
import {
  fakeRedisAdmission as mockFakeRedisAdmission,
  fakeRedisAdmissionState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
jest.mock("@/foundation/redis/redis-admission", () => mockFakeRedisAdmission);
import { config } from "@/config/config";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { getUserTier } from "@/features/stripe/operations/get-user-tier";
import { SubscriptionTier } from "@/features/stripe/service/stripe";
import type { Identity } from "@/server/api/identity";
import { TTL } from "@/shared/cache";
import { type DomainError, ServiceUnavailableError } from "@/shared/errors";
import { EXEMPT_MONTHLY_TOKENS } from "../assisted-ai-quota";
import {
  ACCOUNTS,
  makeServiceWithSpies,
  memoryUsageModel,
  storedUpload,
} from "./helpers/llm-service-fixture";

/**
 * What an account is charged for a call that fails, and how many PDFs it may
 * have read at once. The service, the usage services, the AI SDK and the
 * Anthropic provider run for real; the provider's HTTP, storage, the plan
 * lookup, the usage row and Redis are faked.
 */
const user = (userId: string): Identity => ({
  userId,
  method: "session",
  scopes: new Set(),
});
const alice = user("usr_alice");
const LONG_INPUT = 900_000;
const CHARGED = "This attempt used part of this month's AI allowance.";

interface Answer {
  text: string;
  stop?: "end_turn" | "max_tokens";
  input: number;
  output: number;
}
const receipt: Answer = {
  text: JSON.stringify({
    transactions: [
      {
        date: "2026-12-01",
        payee: "Shop",
        description: "Bread",
        amount: -4.5,
        currency: "USD",
      },
    ],
  }),
  input: LONG_INPUT,
  output: 60,
};
const recommendation: Answer = {
  text: JSON.stringify({
    sourceAccount: "Assets:Cash",
    targetAccount: "Expenses:Coffee",
    confidence: 1,
    reasoning: "Bread is food.",
  }),
  input: 1_500,
  output: 100,
};
const cutStatement: Answer = {
  text: '{"transactions":[{"date":"2026-12-01","payee":"Sh',
  stop: "max_tokens",
  input: LONG_INPUT,
  output: 16_384,
};

type Sent = { readsUpload: boolean; recommends: boolean };
/** The provider: gives each request `answer`, or a refusal when it is a number. */
function provider(
  answer: (sent: Sent) => Answer | number | Promise<Answer | number>,
) {
  const sent: Sent[] = [];
  jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    if (!String(input).endsWith("/messages"))
      return new Response("Date,Payee,Amount\n2026-12-01,Shop,-1.00\n");
    const body = String(init?.body);
    const request = {
      readsUpload: body.includes("storage.invalid"),
      recommends: body.includes("sourceAccount"),
    };
    sent.push(request);
    const reply = await answer(request);
    if (typeof reply === "number")
      return Response.json(
        {
          type: "error",
          error: { type: "invalid_request_error", message: "too long" },
        },
        { status: reply },
      );
    return Response.json({
      type: "message",
      id: "msg_fixture",
      model: "claude-answered",
      role: "assistant",
      content: reply.text ? [{ type: "text", text: reply.text }] : [],
      stop_reason: reply.stop ?? "end_turn",
      stop_sequence: null,
      usage: { input_tokens: reply.input, output_tokens: reply.output },
    });
  });
  return sent;
}

function setup(contentType = "application/pdf") {
  const usage = memoryUsageModel();
  const { service, usage: allowance } = makeServiceWithSpies(
    usage.model,
    storedUpload(contentType, 60_000),
  );
  const parseFile = (platform?: "web" | "mobile", who = alice) =>
    service.parseFile(who, `tmp/${who.userId}/statement.pdf`, "pdf", platform);
  const parseReceipt = (platform?: "web" | "mobile", who = alice) =>
    service.parseReceipt(
      who,
      `tmp/${who.userId}/receipt.pdf`,
      "alice/main",
      platform,
    );
  const suggest = () =>
    service.suggestCategories(alice, "alice/main", [
      {
        rowIndex: 0,
        date: "2026-12-01",
        payee: "Shop",
        description: "",
        amount: -1,
      },
    ]);
  return { usage, allowance, parseFile, parseReceipt, suggest };
}
type Operations = ReturnType<typeof setup>;

let priorKeys: { anthropic: string; openai: string };
beforeEach(() => {
  priorKeys = {
    anthropic: config.anthropic.apiKey,
    openai: config.openai.apiKey,
  };
  config.anthropic.apiKey = "fixture";
  config.openai.apiKey = "";
  fakeRedisAdmissionState.reset();
  jest.mocked(getUserTier).mockResolvedValue(SubscriptionTier.FREE);
  jest
    .spyOn(LedgerAccountService.prototype, "getAccountDirectives")
    .mockResolvedValue(
      ACCOUNTS.map((account) => ({ account, closedAt: null })) as never,
    );
  jest
    .spyOn(LedgerAccountService.prototype, "getAccounts")
    .mockResolvedValue(ACCOUNTS);
});
afterEach(() => {
  config.anthropic.apiKey = priorKeys.anthropic;
  config.openai.apiKey = priorKeys.openai;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const ledgerDown = () =>
  jest
    .mocked(LedgerAccountService.prototype.getAccountDirectives)
    .mockRejectedValue(new ServiceUnavailableError("Ledger"));

describe("a call that fails after the model answered", () => {
  const empty: Answer = {
    text: '{"transactions":[]}',
    input: LONG_INPUT,
    output: 20,
  };
  const cases: {
    name: string;
    call: (f: Operations) => Promise<unknown>;
    answer: (sent: Sent) => Answer | number;
    before?: () => void;
    category: string;
    /** What a client can act on; most of these failures have none. */
    reasonCode?: string;
    counts: number;
  }[] = [
    {
      name: "a statement cut at the output cap",
      call: (f) => f.parseFile(),
      answer: () => cutStatement,
      category: "BAD_USER_INPUT",
      reasonCode: "STATEMENT_TOO_LONG",
      counts: LONG_INPUT + 16_384,
    },
    {
      name: "a statement whose cap went to thinking, with no text",
      call: (f) => f.parseFile(),
      answer: () => ({ ...cutStatement, text: "" }),
      category: "BAD_USER_INPUT",
      reasonCode: "STATEMENT_TOO_LONG",
      counts: LONG_INPUT + 16_384,
    },
    {
      name: "a receipt cut at the output cap",
      call: (f) => f.parseReceipt(),
      answer: () => cutStatement,
      category: "SERVICE_UNAVAILABLE",
      counts: LONG_INPUT + 16_384,
    },
    {
      name: "a statement reply with no text that was not cut",
      call: (f) => f.parseFile(),
      answer: () => ({ ...cutStatement, text: "", stop: "end_turn" }),
      category: "SERVICE_UNAVAILABLE",
      counts: LONG_INPUT + 16_384,
    },
    {
      name: "a PDF that holds no receipt",
      call: (f) => f.parseReceipt(),
      answer: () => empty,
      category: "SERVICE_UNAVAILABLE",
      counts: LONG_INPUT + 20,
    },
    {
      name: "a receipt whose account read fails while it is read",
      call: (f) => f.parseReceipt(),
      answer: () => receipt,
      before: ledgerDown,
      category: "SERVICE_UNAVAILABLE",
      counts: LONG_INPUT + 60,
    },
    {
      name: "a receipt whose recommendation the provider refuses",
      call: (f) => f.parseReceipt(),
      answer: ({ recommends }) => (recommends ? 400 : receipt),
      category: "SERVICE_UNAVAILABLE",
      counts: LONG_INPUT + 60,
    },
    {
      name: "a receipt whose recommendation cannot be used",
      call: (f) => f.parseReceipt(),
      answer: ({ recommends }) =>
        recommends ? { ...recommendation, text: "no JSON" } : receipt,
      category: "SERVICE_UNAVAILABLE",
      counts: LONG_INPUT + 60 + 1_600,
    },
    {
      name: "suggestions cut at the output cap",
      call: (f) => f.suggest(),
      answer: () => ({ ...cutStatement, text: '{"suggestions":[{"rowI' }),
      category: "SERVICE_UNAVAILABLE",
      counts: LONG_INPUT + 16_384,
    },
  ];

  it.each(cases)(
    "$name counts what the provider reported, says so, and is refused when repeated",
    async ({ call, answer, before, category, reasonCode, counts }) => {
      before?.();
      const f = setup();
      const sent = provider(answer);

      const error = (await call(f).catch((err: unknown) => err)) as DomainError;
      expect(error).toMatchObject({
        category,
        message: expect.stringContaining(CHARGED),
        metadata: { aiAllowanceUsed: true, hint: expect.any(String) },
      });
      expect(error.metadata?.reasonCode).toBe(reasonCode);
      expect(f.usage.total()).toBe(counts);

      const calls = sent.length;
      await expect(call(f)).rejects.toMatchObject({
        category: "RESOURCE_LIMIT_REACHED",
      });
      expect(sent).toHaveLength(calls);
    },
  );

  it("stops an exempt account's failing calls at its monthly limit", async () => {
    const f = setup();
    const sent = provider(() => cutStatement);

    const results = [];
    for (let i = 0; i < 5; i++)
      results.push(...(await Promise.allSettled([f.parseFile("mobile")])));

    expect(sent).toHaveLength(3);
    expect(f.usage.total()).toBe(3 * (LONG_INPUT + 16_384));
    expect(f.usage.total()).toBeGreaterThan(EXEMPT_MONTHLY_TOKENS);
    expect(results.at(-1)).toMatchObject({
      reason: { category: "RESOURCE_LIMIT_REACHED" },
    });
  });
});

describe("a call the model never answered", () => {
  it.each([
    ["a refused connection", () => Promise.reject(new TypeError("refused"))],
    ["a request the provider refused", async () => 400],
  ])(
    "counts nothing after %s, and does not say it did",
    async (_, answer) => {
      const f = setup();
      provider(answer);

      const error = await f.parseFile().catch((err: unknown) => err as Error);

      expect((error as Error).message).not.toContain("allowance");
      expect(error).not.toHaveProperty("metadata.aiAllowanceUsed");
      expect(f.usage.total()).toBe(0);
    },
    20_000,
  );

  it("counts nothing for one that was never sent", async () => {
    const f = setup("image/heic");
    const sent = provider(() => receipt);

    await expect(f.parseReceipt()).rejects.toMatchObject({
      category: "BAD_USER_INPUT",
    });
    expect(sent).toEqual([]);
    expect(f.usage.total()).toBe(0);
  });
});

describe("the PDFs an account has read at once", () => {
  /** Holds every request that reads an upload open until `finish`. */
  function heldProvider() {
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const sent = provider(async ({ recommends }) => {
      if (recommends) return recommendation;
      await finished;
      return { ...receipt, input: 1_000 };
    });
    return { sent, finish };
  }
  /** Let everything that can go on without the provider do so. */
  async function settle() {
    for (let i = 0; i < 200; i++)
      await new Promise((resolve) => setImmediate(resolve));
  }
  const reading = (sent: Sent[]) => sent.filter((r) => r.readsUpload).length;
  const IN_PROGRESS = {
    category: "RATE_LIMITED",
    message: expect.stringMatching(/still being read\. Try again shortly/),
    metadata: { reasonCode: "PDF_PARSES_IN_PROGRESS", retryAfter: 30 },
  };

  // An allowance no hold runs out of, so that only the slots refuse.
  it.each([
    ["web", SubscriptionTier.ENTERPRISE],
    ["mobile", SubscriptionTier.FREE],
  ] as const)(
    "are at most five of 60 sent together, statements and receipts (%s, %s)",
    async (platform, tier) => {
      jest.mocked(getUserTier).mockResolvedValue(tier);
      const f = setup();
      const { sent, finish } = heldProvider();

      const all = Promise.allSettled(
        Array.from({ length: 60 }, (_, i) =>
          i % 2 ? f.parseFile(platform) : f.parseReceipt(platform),
        ),
      );
      await settle();
      expect(sent).toHaveLength(5);
      finish();
      const results = await all;

      expect(reading(sent)).toBe(5);
      const refused = results.filter((r) => r.status === "rejected");
      expect(refused).toHaveLength(55);
      for (const { reason } of refused) {
        expect(reason).toMatchObject(IN_PROGRESS);
        expect((reason as Error).message).not.toMatch(/allowance|quota/);
      }
      // Every slot is free again, after a refusal too.
      await expect(f.parseFile(platform)).resolves.toBeDefined();
    },
  );

  it("leave a slot free after a failure", async () => {
    jest.mocked(getUserTier).mockResolvedValue(SubscriptionTier.ENTERPRISE);
    const f = setup();
    provider(() => cutStatement);

    for (let i = 0; i < 6; i++)
      await expect(f.parseFile()).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
      });
  });

  it("leave a slot free once its lease ends", async () => {
    jest.mocked(getUserTier).mockResolvedValue(SubscriptionTier.ENTERPRISE);
    const f = setup();
    const { sent, finish } = heldProvider();
    const held = Array.from({ length: 5 }, () => f.parseFile());
    await settle();
    await expect(f.parseFile()).rejects.toMatchObject(IN_PROGRESS);

    const now = Date.now();
    jest.spyOn(Date, "now").mockReturnValue(now + TTL.MIN_10);
    const next = f.parseFile();
    await settle();

    expect(sent).toHaveLength(6);
    finish();
    await Promise.all([...held, next]);
  });

  it("do not count another account's PDFs, a photo or a text statement", async () => {
    jest.mocked(getUserTier).mockResolvedValue(SubscriptionTier.ENTERPRISE);
    const { sent, finish } = heldProvider();
    const pdfs = setup();
    const held = Array.from({ length: 5 }, () => pdfs.parseFile());
    await settle();
    expect(sent).toHaveLength(5);

    const photos = setup("image/jpeg");
    const texts = setup("text/csv");
    held.push(
      pdfs.parseFile("web", user("usr_bob")),
      ...Array.from({ length: 6 }, () => photos.parseFile()),
      ...Array.from({ length: 6 }, () => texts.parseFile()),
    );
    await settle();

    expect(sent).toHaveLength(5 + 1 + 6 + 6);
    finish();
    await Promise.all(held);
  });

  it("are not limited while Redis cannot say", async () => {
    jest.mocked(getUserTier).mockResolvedValue(SubscriptionTier.ENTERPRISE);
    fakeRedisAdmissionState.down = true;
    const f = setup();
    provider(() => ({ ...receipt, input: 1_000 }));

    await expect(
      Promise.all(Array.from({ length: 8 }, () => f.parseFile())),
    ).resolves.toHaveLength(8);
  });

  it("include one long statement on a Free month with one token left", async () => {
    const f = setup();
    await f.allowance.addTokenUsage(alice.userId, 19_999);
    provider(() => receipt);

    await expect(f.parseFile()).resolves.toMatchObject({
      rows: [{ payee: "Shop" }],
    });
  });
});

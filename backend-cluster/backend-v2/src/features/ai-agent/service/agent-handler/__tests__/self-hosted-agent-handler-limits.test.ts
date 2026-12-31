import "reflect-metadata";
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { S3Client } from "@aws-sdk/client-s3";
import type { UIMessage } from "ai";
import { createFakeLedger } from "@/features/ai-agent/api/__tests__/fake-ledger";
import { AiCfoUsageService } from "@/features/feature-usage/service/ai-cfo-usage-service";
import {
  billingMonthReset,
  FeatureUsageService,
} from "@/features/feature-usage/service/feature-usage-service";
import type { IFeatureUsageModel } from "@/features/feature-usage/data/feature-usage-model/types";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { AssetStorageService } from "@/features/s3/service/asset-storage-service";
import { getUserTier } from "@/features/stripe/operations/get-user-tier";
import {
  getTierLimits,
  SubscriptionTier,
} from "@/features/stripe/service/stripe";
import { AuthorizationService } from "@/server/api/authorization";
import type { Identity } from "@/server/api/identity";
import { ErrorCategory, RateLimitedError } from "@/shared/errors";
import { estimateAgentStepTokens } from "../beancount-agent";
import {
  ALLOWANCE_USED_UP_PART,
  SelfHostedAgentHandler,
} from "../self-hosted-agent-handler";

// The tier lookup is Stripe I/O.
jest.mock("@/features/stripe/operations/get-user-tier");

/**
 * What one Ask turn may download and spend. The real handler, agent, tools,
 * usage service, storage presigning and Anthropic adapter answer a real HTTP
 * request, so a disconnect is a closed socket. The provider's HTTP, the
 * storage's HTTP, the usage row and the ledger are faked.
 */
const FREE_QUOTA = getTierLimits(SubscriptionTier.FREE).aiCfoTokensMax;
const MAX_BYTES = 1_000;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
};
const CONVERSATION: UIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "Coffee?" }] },
];
/** One finished step as the fake provider reports it: 1,000 in, 500 out. */
const STEP_TOKENS = 1_500;

const event = (data: { type: string } & Record<string, unknown>) =>
  `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;
const start = (inputTokens: number) =>
  event({
    type: "message_start",
    message: {
      id: "msg_1",
      model: "claude-sonnet-5",
      role: "assistant",
      content: [],
      usage: { input_tokens: inputTokens, output_tokens: 1 },
    },
  });
const START = start(1_000);
const end = (stopReason: string) =>
  event({ type: "content_block_stop", index: 0 }) +
  event({
    type: "message_delta",
    delta: { stop_reason: stopReason },
    usage: { output_tokens: 500 },
  }) +
  event({ type: "message_stop" });
const textStart = (text: string, opening = START) =>
  opening +
  event({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  }) +
  event({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text },
  });
const ANSWER = textStart("About $4.50.") + end("end_turn");
/** A step that lists the ledger's files, reporting `inputTokens` and 500 out. */
const listFiles = (inputTokens = 1_000) =>
  start(inputTokens) +
  event({
    type: "content_block_start",
    index: 0,
    content_block: {
      type: "tool_use",
      id: "toolu_1",
      name: "listLedgerFiles",
      input: {},
    },
  }) +
  event({
    type: "content_block_delta",
    index: 0,
    delta: { type: "input_json_delta", partial_json: "{}" },
  }) +
  end("tool_use");
const LIST_FILES = listFiles();

/**
 * A provider reply: `body`, or the body for the request it answers, then the
 * end, or silence until it is aborted.
 */
type Reply = {
  body: string | ((request: string) => string);
  hangs?: boolean;
  status?: number;
};
/** The provider refusing a call, as it does a prompt over the context window. */
const REFUSAL: Reply = {
  status: 400,
  body: JSON.stringify({
    type: "error",
    error: { type: "invalid_request_error", message: "prompt is too long" },
  }),
};

/** `fetch` answering with `reply`, ended by its signal as the real one is. */
function respond(
  { body, hangs, status = 200 }: Reply & { body: string },
  signal: AbortSignal | null | undefined,
  onAbort: () => void,
): Response {
  signal?.throwIfAborted();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      if (!hangs) return controller.close();
      signal?.addEventListener("abort", () => {
        onAbort();
        controller.error(signal.reason);
      });
    },
  });
  return new Response(stream, {
    status,
    headers: {
      "content-type": status === 200 ? "text/event-stream" : "application/json",
    },
  });
}

/** The UI message chunks a turn streamed. */
const chunksOf = (stream: string) =>
  stream
    .split("\n")
    .filter((line) => line.startsWith("data: {"))
    .map(
      (line) =>
        JSON.parse(line.slice("data: ".length)) as { type: string } & Record<
          string,
          unknown
        >,
    );

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
async function until(condition: () => boolean) {
  while (!condition()) await new Promise((resolve) => setTimeout(resolve, 2));
}

const servers: http.Server[] = [];
const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);

async function setup({
  initial = 5_000,
  replies = [{ body: ANSWER }],
  gate,
  admission,
  maxBytes = MAX_BYTES,
  model: answering = (fetch) =>
    createAnthropic({ apiKey: "test", fetch })("claude-sonnet-5"),
}: {
  initial?: number;
  replies?: Reply[];
  /** The most bytes of uploads one turn reads. */
  maxBytes?: number;
  /** The model that answers, its HTTP going through `fetch`. */
  model?: (
    fetch: typeof globalThis.fetch,
  ) => ConstructorParameters<typeof SelfHostedAgentHandler>[0];
  /** Holds a ledger write open once it has started. */
  gate?: Promise<void>;
  /** Holds the `n`th reservation (from 1) open until it settles. */
  admission?: (n: number) => Promise<void> | undefined;
} = {}) {
  let count = initial;
  let reservations = 0;
  const model: IFeatureUsageModel = {
    getCount: async () => count,
    addAndGetCount: async (_db, _user, _key, _month, tokens) =>
      (count += tokens),
    reserveAndGetCount: async (_db, _user, _key, _month, tokens, max) => {
      await admission?.(++reservations);
      return count >= max ? null : (count += tokens);
    },
    releaseCount: async (_db, _user, _key, _month, tokens) => {
      count = Math.max(0, count - tokens);
    },
  };
  const authorization = new AuthorizationService(
    { check: jest.fn().mockResolvedValue(true) },
    jest.fn(),
  );
  const provider = { bodies: [] as string[], aborted: 0 };
  const providerFetch = (async (_url: unknown, init?: RequestInit) => {
    const reply = replies[Math.min(provider.bodies.length, replies.length - 1)];
    const request = String(init?.body);
    const body =
      typeof reply.body === "string" ? reply.body : reply.body(request);
    const response = respond(
      { ...reply, body },
      init?.signal,
      () => provider.aborted++,
    );
    provider.bodies.push(request);
    return response;
  }) as typeof globalThis.fetch;

  const ledger = createFakeLedger([{ "main.bean": "; end\n" }]);
  const ledgerRepo = new LedgerRepoService(ledger.fava as never, authorization);
  const changeFiles = ledgerRepo.changeFiles.bind(ledgerRepo);
  let writesStarted = 0;
  jest.spyOn(ledgerRepo, "changeFiles").mockImplementation(async (...args) => {
    writesStarted++;
    await gate;
    return changeFiles(...args);
  });

  // Storage answers the HEAD that signs an own upload's link: the upload is
  // there, and how long it is only reading it tells.
  jest.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
  const assetStorage = new AssetStorageService(
    {
      endpoint: "https://storage.test",
      region: "us-east-1",
      bucket: "uploads",
      accessKeyId: "key",
      secretAccessKey: "secret",
      uploadUrlExpiration: 300,
      downloadUrlExpiration: 600,
    },
    authorization,
    { tempAssetMaxBytes: maxBytes },
  );
  const handler = new SelfHostedAgentHandler(
    answering(providerFetch),
    new AiCfoUsageService(
      new FeatureUsageService({ featureUsage: model }, {} as never),
      {} as never,
      authorization,
    ),
    {} as never,
    {} as never,
    {
      authorizeOrThrow: jest.fn().mockResolvedValue({ allowed: true }),
      authorize: jest.fn().mockResolvedValue({ allowed: true }),
    },
    { assetStorage, maxBytes, maxTextBytes: maxBytes },
  );

  const refusals: unknown[] = [];
  let messages = CONVERSATION;
  let turnsAsked = 0;
  let turnsClosed = 0;
  const server = http.createServer((_req, res) => {
    res.once("close", () => turnsClosed++);
    handler
      .handle(
        {
          messages,
          ledgerId: "alice/main",
          userId: identity.userId,
          services: {
            ledgerRepo,
            ledgerData: { getErrors: async () => ledger.errors() },
          } as never,
          identity,
        },
        res,
      )
      .catch((error: unknown) => {
        refusals.push(error);
        res.writeHead(400).end();
      });
  });
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  /** Sends a turn; the client leaves once it has read `leaveAt`. */
  const ask = async (
    conversation: UIMessage[] = CONVERSATION,
    leaveAt?: string,
  ): Promise<string> => {
    messages = conversation;
    turnsAsked++;
    const request = http.request({
      port: (server.address() as AddressInfo).port,
      host: "127.0.0.1",
      method: "POST",
    });
    request.end();
    const [response] = (await once(request, "response")) as [
      http.IncomingMessage,
    ];
    let text = "";
    for await (const chunk of response) {
      text += String(chunk);
      if (leaveAt && text.includes(leaveAt)) break;
    }
    if (leaveAt) request.destroy();
    // The server sees the turn close only after the client does, and a stalled
    // process can run out a fixed wait before that.
    await until(() => turnsClosed === turnsAsked);
    await settle();
    return text;
  };
  /** Sends a turn and leaves after `waiting`, having read nothing. */
  const leave = async (waiting: () => Promise<unknown>) => {
    const request = http.request({
      port: (server.address() as AddressInfo).port,
      host: "127.0.0.1",
      method: "POST",
    });
    request.on("error", () => undefined);
    request.end();
    await waiting();
    request.destroy();
    await until(() => turnsClosed === 1);
  };
  return {
    ask,
    leave,
    provider,
    refusals,
    assetStorage,
    count: () => count,
    commits: () => ledger.shas().length - 1,
    writesStarted: () => writesStarted,
    turnsClosed: () => turnsClosed,
  };
}

beforeAll(() => process.on("unhandledRejection", onUnhandled));
afterAll(() => process.off("unhandledRejection", onUnhandled));
beforeEach(() => {
  unhandled.length = 0;
  jest.mocked(getUserTier).mockResolvedValue(SubscriptionTier.FREE);
});
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
  jest.restoreAllMocks();
  expect(unhandled).toEqual([]);
});

describe("a turn whose client disconnects", () => {
  it("stops the model and is charged for its prompt and what it had written", async () => {
    const written = "word ".repeat(600);
    const short = await setup({
      replies: [{ body: textStart("word "), hangs: true }],
    });
    await short.ask(CONVERSATION, "word ");
    const long = await setup({
      replies: [{ body: textStart(written), hangs: true }],
    });
    await long.ask(CONVERSATION, "word word ");

    for (const turn of [short, long]) {
      expect(turn.provider.bodies).toHaveLength(1);
      expect(turn.provider.aborted).toBe(1);
      expect(turn.count()).toBeGreaterThan(5_000);
    }
    // The longer answer costs its extra 2,995 characters more.
    expect(long.count() - short.count()).toBeGreaterThan(900);
    expect(long.count() - short.count()).toBeLessThan(1_100);
  });

  it("is charged at least the input the provider stated as the reply opened", async () => {
    const f = await setup({
      replies: [{ body: textStart("word ", start(900_000)), hangs: true }],
    });

    await f.ask(CONVERSATION, "word ");

    expect(f.provider.aborted).toBe(1);
    expect(f.count()).toBeGreaterThanOrEqual(5_000 + 900_000);
    expect(f.count()).toBeLessThan(5_000 + 901_000);
  });

  it("is charged its cached input too, and its prompt's estimate when that is more", async () => {
    const stated = (usage: Record<string, number>) =>
      event({
        type: "message_start",
        message: {
          id: "msg_1",
          model: "claude-sonnet-5",
          role: "assistant",
          content: [],
          usage: { output_tokens: 1, ...usage },
        },
      });
    const stopped = async (usage: Record<string, number>) => {
      const f = await setup({
        replies: [{ body: textStart("word ", stated(usage)), hangs: true }],
      });
      await f.ask(CONVERSATION, "word ");
      return f.count() - 5_000;
    };

    const cached = await stopped({
      input_tokens: 1_000,
      cache_read_input_tokens: 70_000,
      cache_creation_input_tokens: 9_000,
    });
    expect(cached).toBeGreaterThanOrEqual(80_000);
    expect(cached).toBeLessThan(81_000);

    // The instructions and tools alone are thousands of tokens.
    expect(await stopped({ input_tokens: 1 })).toBeGreaterThan(1_000);
  });

  it("is charged its prompt's estimate when the provider states no input before it ends", async () => {
    const f = await setup({
      model: (fetch) => createOpenAI({ apiKey: "test", fetch })("gpt-4o"),
      replies: [
        {
          body:
            event({
              type: "response.created",
              response: {
                id: "resp_1",
                created_at: 0,
                model: "gpt-4o",
                usage: null,
              },
            }) +
            event({
              type: "response.output_item.added",
              output_index: 0,
              item: { type: "message", id: "msg_1" },
            }) +
            event({
              type: "response.output_text.delta",
              item_id: "msg_1",
              delta: "word ",
            }),
          hangs: true,
        },
      ],
    });

    await f.ask(CONVERSATION, "word ");

    expect(f.provider.aborted).toBe(1);
    expect(f.count()).toBeGreaterThan(5_000 + 1_000);
  });

  it("is charged a finished step as reported, plus the interrupted one", async () => {
    const f = await setup({
      replies: [{ body: LIST_FILES }, { body: textStart("Two"), hangs: true }],
    });

    await f.ask(CONVERSATION, "Two");

    expect(f.provider.bodies).toHaveLength(2);
    expect(f.provider.aborted).toBe(1);
    expect(f.count()).toBeGreaterThan(5_000 + STEP_TOKENS);
  });

  it("completes a ledger write that had started, once, and calls no model after it", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const f = await setup({ gate });
    const approvedEdit = {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "step-start" },
        {
          type: "tool-editLedgerFiles",
          toolCallId: "toolu_1",
          state: "approval-responded",
          approval: { id: "ap1", approved: true },
          input: {
            description: "Add a line",
            files: [
              {
                operation: "update",
                path: "main.bean",
                old_string: "; end",
                new_string: "; added\n; end",
              },
            ],
          },
        },
      ],
    } as UIMessage;

    const left = f.ask([...CONVERSATION, approvedEdit], '"start"');
    await until(() => f.writesStarted() === 1);
    await left;
    expect(f.turnsClosed()).toBe(1);
    expect(f.commits()).toBe(0);
    open();
    await until(() => f.commits() > 0);
    await settle();

    expect(f.commits()).toBe(1);
    expect(f.provider.bodies).toHaveLength(0);
    // No model ran, so the hold is released whole.
    expect(f.count()).toBe(5_000);
  });

  it("is charged nothing when it left before the model was called", async () => {
    let admit!: () => void;
    const admission = new Promise<void>((resolve) => (admit = resolve));
    const f = await setup({ admission: () => admission });

    await f.leave(settle);
    admit();
    await settle();

    expect(f.provider.bodies).toHaveLength(0);
    expect(f.count()).toBe(5_000);
  });

  it("cannot pass the monthly allowance with others", async () => {
    const f = await setup({
      initial: FREE_QUOTA - 1,
      replies: [{ body: textStart("word "), hangs: true }],
    });

    await Promise.allSettled(
      Array.from({ length: 5 }, () => f.ask(CONVERSATION, "word ")),
    );
    await f.ask();

    expect(f.provider.bodies).toHaveLength(1);
    expect(f.refusals).toHaveLength(5);
    for (const refusal of f.refusals)
      expect(refusal).toBeInstanceOf(RateLimitedError);
    expect(f.count()).toBeGreaterThanOrEqual(FREE_QUOTA);
  });
});

describe("a turn that ends", () => {
  it("is charged its reported usage once", async () => {
    const f = await setup();

    const stream = await f.ask();

    expect(f.count()).toBe(5_000 + STEP_TOKENS);
    // The provider's own chunks are read for their usage, never passed on.
    expect(chunksOf(stream).map(({ type }) => type)).toEqual([
      "start",
      "start-step",
      "text-start",
      "text-delta",
      "text-end",
      "finish-step",
      "finish",
    ]);
  });

  it("is charged nothing when the provider refused it", async () => {
    const f = await setup({ replies: [REFUSAL] });

    expect(await f.ask()).toContain('"type":"error"');
    expect(f.count()).toBe(5_000);
  });

  it("is charged the calls that finished when a later one fails", async () => {
    const f = await setup({ replies: [{ body: LIST_FILES }, REFUSAL] });

    expect(await f.ask()).toContain('"type":"error"');
    expect(f.provider.bodies).toHaveLength(2);
    expect(f.count()).toBe(5_000 + STEP_TOKENS);
  });
});

describe("the files a turn reads", () => {
  const ownKey = "tmp/usr_alice/2026-12-01-abcdefgh.txt";
  const file = (url: string, mediaType = "text/plain") => ({
    type: "file" as const,
    url,
    mediaType,
    filename: "x",
  });
  const withFiles = (...files: ReturnType<typeof file>[]): UIMessage[] => [
    {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "Read this" }, ...files],
    },
  ];
  /** The one refusal of a turn for its file, and why. */
  const refusedFor = (reasonCode: string) => [
    expect.objectContaining({
      category: ErrorCategory.BAD_USER_INPUT,
      metadata: expect.objectContaining({ reasonCode, filename: "x" }),
    }),
  ];
  /** The storage's HTTP: every request it gets, answered with `body()`. */
  const storage = (body: () => BodyInit, init?: ResponseInit) =>
    jest
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(body(), init));
  const presign = async (
    f: Awaited<ReturnType<typeof setup>>,
    key = ownKey,
  ): Promise<string> =>
    (await f.assetStorage.generateDownloadUrl(key)).downloadUrl;

  it.each([
    ["an external text file", "https://x.test/a.txt"],
    ["an upload key on another host", `https://x.test/${ownKey}`],
    ["an upload key in another bucket", `https://storage.test/other/${ownKey}`],
    ["a local file", "file:///etc/hosts"],
  ])("refuses %s without a request", async (_name, url) => {
    const f = await setup();
    const fetched = storage(() => "secret");

    await f.ask(withFiles(file(url)));

    expect(f.refusals).toEqual(refusedFor("ATTACHMENT_NOT_OWNED"));
    expect(fetched).not.toHaveBeenCalled();
    expect(f.provider.bodies).toHaveLength(0);
    expect(f.count()).toBe(5_000);
  });

  it("refuses an external binary without a request", async () => {
    const f = await setup();
    const fetched = storage(() => "secret");

    await f.ask(
      withFiles(file("https://x.test/a", "application/octet-stream")),
    );

    expect(f.refusals).toEqual(refusedFor("ATTACHMENT_UNREADABLE"));
    expect(fetched).not.toHaveBeenCalled();
  });

  it("refuses another user's upload, and reads none of the others beside it", async () => {
    const f = await setup();
    const fetched = storage(() => "secret");
    const own = await presign(f);
    const foreign = await presign(f, "tmp/usr_bob/2026-12-01-abcdefgh.txt");

    await f.ask(withFiles(file(own), file(foreign)));

    expect(f.refusals).toEqual(refusedFor("ATTACHMENT_NOT_OWNED"));
    expect(fetched).not.toHaveBeenCalled();
  });

  it("gives the model the caller's own text upload, read once for the whole turn", async () => {
    const f = await setup({
      replies: [{ body: LIST_FILES }, { body: ANSWER }],
    });
    const fetched = storage(() => "Coffee 4.50", {
      headers: { "content-type": "text/plain" },
    });
    const url = await presign(f);

    await f.ask(withFiles(file(url), file(url)));

    expect(f.refusals).toEqual([]);
    expect(f.provider.bodies).toHaveLength(2);
    for (const body of f.provider.bodies) expect(body).toContain("Coffee 4.50");
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  // Browsers give an OFX no type, and Windows gives a CSV Excel's.
  it.each([
    ["a CSV", "csv", "text/csv"],
    ["a CSV typed as Excel", "csv", "application/vnd.ms-excel"],
    ["an untyped OFX", "ofx", "application/octet-stream"],
    ["an untyped QFX", "qfx", "application/octet-stream"],
    ["a typed QFX", "qfx", "application/vnd.intu.qfx"],
  ])("gives the model %s as text", async (_name, extension, mediaType) => {
    const f = await setup();
    // "Café" in Windows-1252, as banks export it.
    storage(() => Buffer.from("Caf\u00e9 4.50", "latin1"), {
      headers: { "content-type": mediaType },
    });

    await f.ask(
      withFiles(
        file(
          await presign(f, `tmp/usr_alice/2026-12-01-abcdefgh.${extension}`),
          mediaType,
        ),
      ),
    );

    expect(f.refusals).toEqual([]);
    const { messages } = JSON.parse(f.provider.bodies[0]) as {
      messages: { content: { type: string; text?: string }[] }[];
    };
    expect(messages[0].content.map(({ type }) => type)).toEqual([
      "text",
      "text",
    ]);
    expect(messages[0].content[1].text).toContain("Caf\u00e9 4.50");
  });

  it("gives the model a CSV sent as a data: URL as text", async () => {
    const f = await setup();

    await f.ask(withFiles(file("data:text/csv,Coffee%204.50", "text/csv")));

    expect(f.refusals).toEqual([]);
    expect(f.provider.bodies[0]).toContain("Coffee 4.50");
  });

  it.each([
    [
      "xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ],
    ["xls", "application/vnd.ms-excel"],
    ["heic", "image/heic"],
    ["heif", "Image/HEIF; charset=binary"],
    ["tiff", "image/tiff"],
    ["svg", "image/svg+xml"],
    ["bmp", "image/bmp"],
    ["heic", "application/octet-stream"],
  ])("refuses %s (%s) before the model", async (extension, mediaType) => {
    const f = await setup();
    const fetched = storage(() => "unused");
    const url = await presign(
      f,
      `tmp/usr_alice/2026-12-01-abcdefgh.${extension}`,
    );

    await f.ask(withFiles(file(url, mediaType)));

    expect(f.refusals).toEqual(refusedFor("ATTACHMENT_UNREADABLE"));
    expect(fetched).not.toHaveBeenCalled();
    expect(f.provider.bodies).toHaveLength(0);
    expect(f.count()).toBe(5_000);
  });

  it("refuses a text file whose bytes are not text", async () => {
    const f = await setup();
    storage(() => new Uint8Array([97, 0, 98]));

    await f.ask(withFiles(file(await presign(f))));

    expect(f.refusals).toEqual(refusedFor("ATTACHMENT_UNDECODABLE"));
    expect(f.provider.bodies).toHaveLength(0);
  });

  it("downloads nothing for an image the provider cannot fetch", async () => {
    const f = await setup();
    const fetched = storage(() => "secret");

    await f.ask(withFiles(file("file:///etc/hosts", "image/png")));

    expect(fetched).not.toHaveBeenCalled();
    expect(f.provider.bodies).toHaveLength(0);
  });

  it.each([
    ["JPEG", "https://x.test/a.jpeg", "image/jpeg"],
    ["image/jpg", "https://x.test/a.jpg", "image/jpg"],
    ["PNG", "https://x.test/a.png", "image/png"],
    ["GIF", "https://x.test/a.gif", "image/gif"],
    ["WebP", "https://x.test/a.webp", "image/webp"],
    ["image of no named format", "https://x.test/a", "image"],
    ["image/*", "https://x.test/b", "image/*"],
    ["PDF", "https://x.test/a.pdf", "application/pdf"],
  ])(
    "passes an external %s to the provider as its URL",
    async (_name, url, mediaType) => {
      const f = await setup();
      const fetched = storage(() => "unused");

      await f.ask(withFiles(file(url, mediaType)));

      expect(f.refusals).toEqual([]);
      expect(f.provider.bodies[0]).toContain(url);
      expect(fetched).not.toHaveBeenCalled();
    },
  );

  it("stops reading a file at the cap", async () => {
    const f = await setup();
    let sent = 0;
    storage(
      () =>
        new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              sent += 400;
              controller.enqueue(new Uint8Array(400).fill(97));
            },
          },
          { highWaterMark: 0 },
        ),
    );

    await f.ask(withFiles(file(await presign(f))));

    expect(f.refusals).toEqual(refusedFor("ATTACHMENTS_TOO_LARGE"));
    expect(sent).toBe(1_200);
    expect(f.provider.bodies).toHaveLength(0);
  });

  it("holds all of a turn's files to the cap together", async () => {
    const f = await setup();
    storage(() => "a".repeat(600));
    const other = await presign(f, "tmp/usr_alice/2026-12-02-abcdefgh.txt");

    await f.ask(withFiles(file(await presign(f)), file(other)));

    expect(f.refusals).toEqual(refusedFor("ATTACHMENTS_TOO_LARGE"));
    expect(f.provider.bodies).toHaveLength(0);
  });

  it("answers an upload that is gone as a bad request", async () => {
    const f = await setup();
    storage(() => "", { status: 404 });

    await f.ask(withFiles(file(await presign(f))));

    expect(f.refusals).toEqual(refusedFor("ATTACHMENT_GONE"));
    expect(f.count()).toBe(5_000);
  });
});

it("holds one step for the turn while it runs", async () => {
  const f = await setup({
    replies: [{ body: textStart("word "), hangs: true }],
  });
  const left = f.ask(CONVERSATION, "never");
  await until(() => f.provider.bodies.length === 1);
  expect(f.count()).toBe(
    5_000 +
      estimateAgentStepTokens([
        { role: "user", content: [{ type: "text", text: "Coffee?" }] },
      ]),
  );
  servers[0].closeAllConnections();
  await expect(left).rejects.toThrow();
});

describe("what each step sends the provider", () => {
  type Body = {
    cache_control?: unknown;
    messages: { role: string; content: unknown }[];
  };
  const bodies = (provider: { bodies: string[] }) =>
    provider.bodies.map((body) => JSON.parse(body) as Body);

  it("asks for the conversation so far to be cached on every step", async () => {
    const f = await setup({
      replies: [{ body: LIST_FILES }, { body: ANSWER }],
    });

    await f.ask();

    const sent = bodies(f.provider);
    expect(sent).toHaveLength(2);
    for (const { cache_control } of sent)
      expect(cache_control).toEqual({ type: "ephemeral" });
  });

  it("lists files by path, type, size and date only, in this turn and when replayed", async () => {
    const f = await setup({
      replies: [{ body: LIST_FILES }, { body: ANSWER }],
    });

    const streamed = await f.ask();
    const output = chunksOf(streamed).find(
      ({ type }) => type === "tool-output-available",
    )?.output as {
      ok: true;
      result: Record<string, unknown>[];
    };
    // The client receives every field.
    expect(output.result[0]).toHaveProperty("name");

    await f.ask([
      ...CONVERSATION,
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-listLedgerFiles",
            toolCallId: "toolu_1",
            state: "output-available",
            input: {},
            output,
          },
        ],
      },
      { id: "u2", role: "user", parts: [{ type: "text", text: "And tea?" }] },
    ]);

    const [, step, replayed] = bodies(f.provider).map(({ messages }) =>
      messages
        .flatMap(({ content }) => content as { type: string }[])
        .find(({ type }) => type === "tool_result"),
    ) as ({ content: string } | undefined)[];
    const entry = output.result[0];
    expect(JSON.parse(step?.content ?? "")).toEqual({
      ok: true,
      result: [
        {
          path: entry.path,
          type: entry.type,
          size: entry.size,
          lastCommitterDate: entry.lastCommitterDate,
        },
      ],
    });
    expect(replayed?.content).toBe(step?.content);
  });
});

describe("each model call of a turn", () => {
  /** A step whose prompt the provider bills at 4 characters a token. */
  const billedListFiles: Reply = {
    body: (request) => listFiles(Math.ceil(request.length / 4)),
  };
  const usedUp = {
    type: ALLOWANCE_USED_UP_PART,
    data: {
      blockedUntil: billingMonthReset(
        new FeatureUsageService(
          {} as never,
          {} as never,
        ).getCurrentBillingMonth(),
      ),
    },
  };
  /**
   * A turn at `initial` whose model asks for a tool every step, and a
   * conversation that attaches a bank's CSV of `rows` rows, read as about 8
   * tokens a row.
   */
  const csvTurn = async (initial: number, rows: number, replies: Reply[]) => {
    const f = await setup({ initial, maxBytes: 1_000_000, replies });
    jest.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response("2026-12-01,Coffee,4.50\n".repeat(rows), {
          headers: { "content-type": "text/csv" },
        }),
    );
    const { downloadUrl } = await f.assetStorage.generateDownloadUrl(
      "tmp/usr_alice/2026-12-01-abcdefgh.csv",
    );
    const conversation: UIMessage[] = [
      {
        id: "u1",
        role: "user",
        parts: [
          { type: "text", text: "Import this" },
          {
            type: "file",
            url: downloadUrl,
            mediaType: "text/csv",
            filename: "bank.csv",
          },
        ],
      },
    ];
    return { f, conversation };
  };

  it("is held after the turn is charged, so a turn of 150k-token calls makes one on a fresh Free month and ends saying the allowance is used up", async () => {
    const f = await setup({
      initial: 0,
      replies: [{ body: listFiles(149_500) }],
    });

    const chunks = chunksOf(await f.ask());

    expect(f.provider.bodies).toHaveLength(1);
    expect(f.count()).toBe(150_000);
    expect(chunks.slice(-2)).toEqual([
      usedUp,
      expect.objectContaining({ type: "finish" }),
    ]);
    expect(chunks.map(({ type }) => type)).not.toContain("text-delta");
  });

  it("answers a small six-step turn in full, charging each call once", async () => {
    const f = await setup({
      initial: 0,
      replies: [
        ...Array<Reply>(5).fill({ body: LIST_FILES }),
        { body: ANSWER },
      ],
    });

    const chunks = chunksOf(await f.ask());

    expect(f.provider.bodies).toHaveLength(6);
    expect(chunks).toContainEqual(
      expect.objectContaining({ type: "text-delta", delta: "About $4.50." }),
    );
    expect(chunks.map(({ type }) => type)).not.toContain(
      ALLOWANCE_USED_UP_PART,
    );
    expect(f.count()).toBe(6 * STEP_TOKENS);
  });

  it("looks the plan up once for a ten-step turn", async () => {
    jest.mocked(getUserTier).mockClear();
    const f = await setup({
      initial: 0,
      replies: [
        ...Array<Reply>(9).fill({ body: listFiles(100) }),
        { body: ANSWER },
      ],
    });

    await f.ask();

    expect(f.provider.bodies).toHaveLength(10);
    expect(getUserTier).toHaveBeenCalledTimes(1);
  });

  it("is charged each call once when its client leaves as the answer ends", async () => {
    const f = await setup({
      replies: [{ body: LIST_FILES }, { body: LIST_FILES }, { body: ANSWER }],
    });

    await f.ask(CONVERSATION, '"type":"finish"');

    expect(f.provider.bodies).toHaveLength(3);
    expect(f.count()).toBe(5_000 + 3 * STEP_TOKENS);
  });

  it("releases a hold taken as its client left, and is charged the call before it once", async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let rehold = false;
    const f = await setup({
      replies: [{ body: LIST_FILES }, { body: ANSWER }],
      admission: (n) => {
        if (n !== 2) return undefined;
        rehold = true;
        return released;
      },
    });

    await f.leave(() => until(() => rehold));
    release();
    await settle();

    expect(f.provider.bodies).toHaveLength(1);
    expect(f.count()).toBe(5_000 + STEP_TOKENS);
  });

  it("counts linked images and PDFs in the hold that admits the turn", async () => {
    const f = await setup({
      initial: 0,
      replies: [{ body: textStart("word "), hangs: true }],
    });
    const linked = (url: string, mediaType: string) => ({
      type: "file" as const,
      url,
      mediaType,
      filename: "x",
    });
    const statements: UIMessage[] = [
      {
        id: "u1",
        role: "user",
        parts: [
          { type: "text", text: "Compare these" },
          linked("https://x.test/a.pdf", "application/pdf"),
          linked("https://x.test/b.pdf", "application/pdf"),
          linked("https://x.test/c.png", "image/png"),
        ],
      },
    ];

    await Promise.allSettled([
      f.ask(statements, "word "),
      f.ask(statements, "word "),
    ]);

    // Two PDFs and a photo hold more than a Free month: one turn is admitted.
    expect(f.provider.bodies).toHaveLength(1);
    expect(f.refusals).toEqual([expect.any(RateLimitedError)]);
  });

  it("holds a CSV's text when it admits the turn: three turns with one that fits, started together, make one model call between them", async () => {
    // 40 KB, and a call the provider bills at more than a Free month.
    const { f, conversation } = await csvTurn(0, 1_700, [
      { body: listFiles(149_500) },
    ]);

    await Promise.all([1, 2, 3].map(() => f.ask(conversation)));

    expect(f.provider.bodies).toHaveLength(1);
    expect(f.refusals).toEqual([
      expect.any(RateLimitedError),
      expect.any(RateLimitedError),
    ]);
    for (const refusal of f.refusals)
      expect(refusal).toMatchObject({
        metadata: { quotaScope: "account_monthly" },
      });
  });

  it.each([
    ["one token below the allowance", FREE_QUOTA - 1],
    ["on a fresh month", 0],
  ])(
    "refuses 600 KB of CSV %s, three times over, with no model call",
    async (_name, initial) => {
      const { f, conversation } = await csvTurn(initial, 26_000, [
        billedListFiles,
      ]);

      await Promise.all([1, 2, 3].map(() => f.ask(conversation)));

      expect(f.provider.bodies).toHaveLength(0);
      expect(f.refusals).toHaveLength(3);
      for (const refusal of f.refusals)
        expect(refusal).toMatchObject({
          category: ErrorCategory.BAD_USER_INPUT,
          metadata: {
            reasonCode: "ATTACHMENT_OVER_ALLOWANCE",
            filename: "bank.csv",
            blockedUntil: usedUp.data.blockedUntil,
          },
        });
      expect(f.count()).toBe(initial);
    },
  );

  it("admits any other call one token below the allowance, a CSV sent earlier included, for one model call", async () => {
    const { f, conversation } = await csvTurn(FREE_QUOTA - 1, 26_000, [
      billedListFiles,
    ]);

    const chunks = chunksOf(
      await f.ask([
        ...conversation,
        { id: "a1", role: "assistant", parts: [{ type: "text", text: "OK." }] },
        { id: "u2", role: "user", parts: [{ type: "text", text: "Go on" }] },
      ]),
    );

    expect(f.provider.bodies).toHaveLength(1);
    expect(chunks.slice(-2)).toEqual([
      usedUp,
      expect.objectContaining({ type: "finish" }),
    ]);
  });
});

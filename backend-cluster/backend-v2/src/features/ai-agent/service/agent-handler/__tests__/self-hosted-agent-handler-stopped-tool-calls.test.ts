import "reflect-metadata";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import type { UIMessage } from "ai";
import { createFakeLedger } from "@/features/ai-agent/api/__tests__/fake-ledger";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { AuthorizationService } from "@/server/api/authorization";
import type { Identity } from "@/server/api/identity";
import { SelfHostedAgentHandler } from "../self-hosted-agent-handler";

/**
 * w31-routine/485. Ask sends the whole conversation every turn. A Stop while a
 * tool ran, or after an edit was approved, left a call with no result in it,
 * and every later message in that conversation failed with "An error
 * occurred.": the AI SDK refused the history before calling the provider, or
 * sent an approved call with no result, which Anthropic and OpenAI reject.
 * Driven through the real handler, agent, tools and repo service, and the real
 * Anthropic and OpenAI adapters; only the ledger and the provider's HTTP are
 * faked. The fake provider records each request and streams a short reply.
 */
type Provider = "anthropic" | "openai";
type Body = Record<string, unknown>;
type Chunk = {
  type: string;
  toolCallId?: string;
  approvalId?: string;
  output?: { ok: boolean };
  delta?: string;
};

const REPLY = "Here is what I found.";
const MAIN = ["2026-01-01 open Assets:Cash USD", "; end", ""].join("\n");
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
};
const EDIT = {
  description: "Add a line",
  files: [
    {
      operation: "update",
      path: "main.bean",
      old_string: "; end",
      new_string: "; added\n; end",
    },
  ],
};
const RECEIPT = {
  objectKey: "tmp/usr_alice/receipt.jpg",
  date: "2026-01-02",
  payee: "Cafe",
  description: "Coffee",
  amount: "4.50",
  currency: "USD",
  expenseAccount: "Expenses:Food",
  paymentAccount: "Assets:Cash",
  documentAccount: "Expenses:Food",
};
const INPUTS: Record<string, unknown> = {
  runBqlQuery: { query: "SELECT count(*) FROM #accounts" },
  readLedgerFiles: { files: [{ path: "main.bean" }] },
  listLedgerFiles: {},
  parseReceipt: { objectKey: "tmp/usr_alice/receipt.jpg" },
  editLedgerFiles: EDIT,
  insertReceiptTransaction: RECEIPT,
};
const WRITE_TOOLS = ["editLedgerFiles", "insertReceiptTransaction"];

function sse(events: unknown[], named: boolean): string {
  return events
    .map((event) => {
      const data = `data: ${JSON.stringify(event)}\n\n`;
      return named
        ? `event: ${(event as { type: string }).type}\n${data}`
        : data;
    })
    .join("");
}

/** The provider's own streaming format for a one-sentence text reply. */
function reply(provider: Provider): string {
  if (provider === "anthropic")
    return sse(
      [
        {
          type: "message_start",
          message: {
            id: "msg_1",
            model: "claude-sonnet-5",
            role: "assistant",
            content: [],
            usage: { input_tokens: 1, output_tokens: 1 },
          },
        },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: REPLY },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { output_tokens: 1 },
        },
        { type: "message_stop" },
      ],
      true,
    );
  return sse(
    [
      {
        type: "response.created",
        response: { id: "resp_1", created_at: 0, model: "gpt-4o" },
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
        delta: REPLY,
      },
      {
        type: "response.output_item.done",
        output_index: 0,
        item: { type: "message", id: "msg_1" },
      },
      {
        type: "response.completed",
        response: { usage: { input_tokens: 1, output_tokens: 1 } },
      },
    ],
    false,
  );
}

/** Tool calls the request sends with no result, which the provider rejects. */
function unanswered(provider: Provider, body: Body): string[] {
  const missing: string[] = [];
  if (provider === "anthropic") {
    const messages = body.messages as {
      role: string;
      content: { type: string; id?: string; tool_use_id?: string }[];
    }[];
    messages.forEach((message, index) => {
      if (message.role !== "assistant") return;
      const next = messages[index + 1];
      const answered = new Set(
        next?.role === "user"
          ? next.content.flatMap((block) =>
              block.type === "tool_result" ? [block.tool_use_id] : [],
            )
          : [],
      );
      for (const block of message.content)
        if (block.type === "tool_use" && !answered.has(block.id))
          missing.push(block.id!);
    });
    return missing;
  }
  const input = body.input as { type?: string; call_id?: string }[];
  input.forEach((item, index) => {
    if (item.type !== "function_call") return;
    const answered = input
      .slice(index + 1)
      .some(
        (later) =>
          later.type === "function_call_output" &&
          later.call_id === item.call_id,
      );
    if (!answered) missing.push(item.call_id!);
  });
  return missing;
}

/** The tool calls the request carries, by id. */
function calls(provider: Provider, body: Body): string[] {
  if (provider === "anthropic")
    return (body.messages as { content: { type: string; id?: string }[] }[])
      .flatMap((message) => message.content)
      .flatMap((block) => (block.type === "tool_use" ? [block.id!] : []));
  return (body.input as { type?: string; call_id?: string }[]).flatMap(
    (item) => (item.type === "function_call" ? [item.call_id!] : []),
  );
}

function fakeResponse() {
  let text = "";
  let finish!: () => void;
  const ended = new Promise<void>((resolve) => (finish = resolve));
  const res = {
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
    },
    once: () => res,
    on: () => res,
  };
  const chunks = async (): Promise<Chunk[]> => {
    await ended;
    return text
      .split("\n")
      .filter((line) => line.startsWith("data: ") && line !== "data: [DONE]")
      .map((line) => JSON.parse(line.slice("data: ".length)) as Chunk);
  };
  return { res, chunks };
}

async function ask(
  provider: Provider,
  access: "read" | "write",
  messages: UIMessage[],
  /** The provider's reply to the turn's first call; a sentence by default. */
  first = reply(provider),
) {
  const requests: Body[] = [];
  const fetch = (async (_url: unknown, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)) as Body);
    return new Response(requests.length === 1 ? first : reply(provider), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }) as typeof globalThis.fetch;
  const model =
    provider === "anthropic"
      ? createAnthropic({ apiKey: "test", fetch })("claude-sonnet-5")
      : createOpenAI({ apiKey: "test", fetch })("gpt-4o");
  const ledger = createFakeLedger([{ "main.bean": MAIN }]);
  const services = {
    ledgerData: { getErrors: jest.fn(async () => ledger.errors()) },
    ledgerRepo: new LedgerRepoService(
      ledger.fava as never,
      new AuthorizationService(
        { check: jest.fn().mockResolvedValue(true) },
        jest.fn(),
      ),
    ),
    ledgerShell: {
      queryShellText: jest.fn(async () => ({ text: "", rowCount: 0 })),
    },
  };
  const handler = new SelfHostedAgentHandler(
    model,
    {
      reserveOrRefuse: jest.fn(async (_userId: string, tokens: number) => ({
        allowed: true,
        billingMonth: "2026-01",
        reservedTokens: tokens,
      })),
      settle: jest.fn(),
      addTokenUsage: jest.fn(),
    } as never,
    {} as never,
    { insertReceiptTransaction: async () => ({ success: true }) } as never,
    {
      authorizeOrThrow: jest.fn().mockResolvedValue({ allowed: true }),
      // The write upgrade: refused, the turn gets the read-only agent.
      authorize: jest.fn().mockResolvedValue({ allowed: access === "write" }),
    },
    {} as never,
  );
  const { res, chunks } = fakeResponse();
  await handler.handle(
    {
      messages,
      ledgerId: "alice/main",
      userId: "usr_alice",
      services: services as never,
      identity,
    },
    res as never,
  );
  const stream = await chunks();
  return {
    requests,
    stream,
    commits: ledger.shas().length - 1,
    replied: stream.some(
      (chunk) => chunk.type === "text-delta" && chunk.delta === REPLY,
    ),
    errors: stream.filter((chunk) => chunk.type === "error"),
  };
}

const user = (id: string, text: string): UIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});
const assistant = (tool: string, call: Record<string, unknown>): UIMessage =>
  ({
    id: "a1",
    role: "assistant",
    parts: [
      { type: "step-start" },
      {
        type: `tool-${tool}`,
        toolCallId: "toolu_1",
        input: INPUTS[tool],
        ...call,
      },
    ],
  }) as UIMessage;
const approved = {
  state: "approval-responded",
  approval: { id: "ap1", approved: true },
};

describe.each<Provider>(["anthropic", "openai"])(
  "Ask after a Stop (%s)",
  (provider) => {
    it.each(Object.keys(INPUTS))(
      "answers the next question after %s was stopped mid-run",
      async (tool) => {
        const turn = await ask(provider, "write", [
          user("u1", "how many open accounts?"),
          assistant(tool, { state: "input-available" }),
          user("u2", "never mind, list the files"),
        ]);

        expect(turn.requests).toHaveLength(1);
        expect(calls(provider, turn.requests[0])).toEqual([]);
        expect(turn.errors).toEqual([]);
        expect(turn.replied).toBe(true);
        expect(turn.commits).toBe(0);
      },
    );

    it.each(WRITE_TOOLS)(
      "answers the next question after %s was left awaiting approval",
      async (tool) => {
        const turn = await ask(provider, "write", [
          user("u1", "add a line"),
          assistant(tool, {
            state: "approval-requested",
            approval: { id: "ap1" },
          }),
          user("u2", "actually, do something else"),
        ]);

        expect(turn.requests).toHaveLength(1);
        expect(calls(provider, turn.requests[0])).toEqual([]);
        expect(turn.errors).toEqual([]);
        expect(turn.replied).toBe(true);
        expect(turn.commits).toBe(0);
      },
    );

    it.each(WRITE_TOOLS)(
      "answers the next question after an approved %s was stopped before its result, without running it",
      async (tool) => {
        const turn = await ask(provider, "write", [
          user("u1", "add a line"),
          assistant(tool, approved),
          user("u2", "what changed?"),
        ]);

        expect(turn.requests).toHaveLength(1);
        expect(calls(provider, turn.requests[0])).toEqual(["toolu_1"]);
        expect(unanswered(provider, turn.requests[0])).toEqual([]);
        expect(turn.errors).toEqual([]);
        expect(turn.replied).toBe(true);
        expect(turn.commits).toBe(0);
        // Its card is in an earlier message, which this stream cannot reach.
        expect(turn.stream.map((chunk) => chunk.toolCallId)).not.toContain(
          "toolu_1",
        );
      },
    );

    it.each(WRITE_TOOLS)(
      "settles an approved %s the read-only agent cannot run, on its card too",
      async (tool) => {
        const turn = await ask(provider, "read", [
          user("u1", "add a line"),
          assistant(tool, approved),
        ]);

        expect(turn.requests).toHaveLength(1);
        expect(calls(provider, turn.requests[0])).toEqual(["toolu_1"]);
        expect(unanswered(provider, turn.requests[0])).toEqual([]);
        expect(turn.errors).toEqual([]);
        expect(turn.commits).toBe(0);
        expect(turn.stream).toContainEqual(
          expect.objectContaining({
            type: "tool-output-error",
            toolCallId: "toolu_1",
          }),
        );
      },
    );

    describe("controls", () => {
      it("runs an approval sent as the last message once, in write mode", async () => {
        const turn = await ask(provider, "write", [
          user("u1", "add a line"),
          assistant("editLedgerFiles", approved),
        ]);

        expect(turn.commits).toBe(1);
        expect(turn.stream).toContainEqual(
          expect.objectContaining({
            type: "tool-output-available",
            toolCallId: "toolu_1",
          }),
        );
        expect(turn.requests).toHaveLength(1);
        expect(unanswered(provider, turn.requests[0])).toEqual([]);
        expect(turn.errors).toEqual([]);
      });

      it("sends a denial as the call's result", async () => {
        const turn = await ask(provider, "write", [
          user("u1", "add a line"),
          assistant("editLedgerFiles", {
            state: "approval-responded",
            approval: { id: "ap1", approved: false },
          }),
          user("u2", "ok, never mind"),
        ]);

        expect(calls(provider, turn.requests[0])).toEqual(["toolu_1"]);
        expect(unanswered(provider, turn.requests[0])).toEqual([]);
        expect(turn.commits).toBe(0);
        expect(turn.replied).toBe(true);
      });

      it("leaves out a call stopped while its input streamed", async () => {
        const turn = await ask(provider, "write", [
          user("u1", "add a line"),
          assistant("editLedgerFiles", {
            state: "input-streaming",
            input: { description: "Add" },
          }),
          user("u2", "stop, do something else"),
        ]);

        expect(calls(provider, turn.requests[0])).toEqual([]);
        expect(turn.commits).toBe(0);
        expect(turn.replied).toBe(true);
      });
    });
  },
);

/** An Anthropic step that calls `tool`. */
const toolCall = (tool: string) =>
  sse(
    [
      {
        type: "message_start",
        message: {
          id: "msg_1",
          model: "claude-sonnet-5",
          role: "assistant",
          content: [],
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      },
      {
        type: "content_block_start",
        index: 0,
        content_block: {
          type: "tool_use",
          id: "toolu_1",
          name: tool,
          input: {},
        },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: {
          type: "input_json_delta",
          partial_json: JSON.stringify(INPUTS[tool]),
        },
      },
      { type: "content_block_stop", index: 0 },
      {
        type: "message_delta",
        delta: { stop_reason: "tool_use" },
        usage: { output_tokens: 1 },
      },
      { type: "message_stop" },
    ],
    true,
  );

describe("the approval round trip", () => {
  const question = user("u1", "add a line");

  it.each(Object.keys(INPUTS))(
    "%s asks before it runs exactly when it writes, and what the user approves runs",
    async (tool) => {
      const asked = await ask("anthropic", "write", [question], toolCall(tool));
      const request = asked.stream.find(
        (chunk) => chunk.type === "tool-approval-request",
      );
      expect(request !== undefined).toBe(WRITE_TOOLS.includes(tool));
      if (!request) return;
      expect(asked.commits).toBe(0);
      expect(asked.requests).toHaveLength(1);

      const answered = await ask("anthropic", "write", [
        question,
        assistant(tool, {
          state: "approval-responded",
          approval: { id: request.approvalId, approved: true },
        }),
      ]);
      expect(answered.stream).toContainEqual(
        expect.objectContaining({
          type: "tool-output-available",
          toolCallId: "toolu_1",
          output: expect.objectContaining({ ok: true }),
        }),
      );
    },
  );
});

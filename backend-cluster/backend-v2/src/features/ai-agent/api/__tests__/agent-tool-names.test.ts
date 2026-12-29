import "reflect-metadata";
import type { Tool } from "ai";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import { LedgerReceiptWorkflow } from "@/features/ledger/workflow/ledger-receipt-workflow";
import { LLMService } from "@/features/llm/service/llm-service";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { VERB_TABLE } from "@/server/api/op-class";
import type { AppConfig } from "@/config/config";
import type { Identity } from "@/server/api/identity";
import { createAgentTools } from "../../tools";
import type { McpRequestContext } from "../mcp-context";
import { createFakeLedger } from "./fake-ledger";

/**
 * w31-routine/484. The in-product agent (the dashboard's and mobile's Ask)
 * has six tools of its own. Its refusals told it to pass `allow_invalid`,
 * which its `editLedgerFiles` does not take, so following the hint only asked
 * the user to approve the same refused edit again; others sent it to MCP's
 * `updateLedgerFiles`, `runBqlQueryStructured`, `generateTempAssetUploadUrl`
 * and `appendLedgerText`. Each refusal is driven through the agent's real
 * tools and the services behind them, with only the ledger, the upload store,
 * the shell's text, and the receipt insert's options and entry writer faked;
 * every name a hint quotes must be one of its tools or an argument of the
 * tool that refused. MCP keeps its own names.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
  ledgerScope: "alice/main",
};
const MAIN = ["2026-01-01 open Assets:Cash USD", "; end", ""].join("\n");
const BIG_TABLE = Array.from({ length: 1500 }, (_, i) => `row ${i}`).join("\n");
const RECEIPT_KEY = "tmp/usr_alice/receipt.heic";

type AgentTool =
  | "runBqlQuery"
  | "readLedgerFiles"
  | "listLedgerFiles"
  | "parseReceipt"
  | "editLedgerFiles"
  | "insertReceiptTransaction";
type WriteTools = Record<AgentTool, Tool>;
const AGENT_TOOLS = createAgentTools({} as never, "write") as WriteTools;
const word = (name: string) => new RegExp(`(?<![\\w.])${name}(?!\\w)`);
/** MCP tools the agent does not have. */
const LACKS = [
  ...new Set(VERB_TABLE.flatMap((row) => (row.mcp ? [row.mcp] : []))),
].filter((name) => !(name in AGENT_TOOLS));

/** Every property name and literal value in a tool's input schema. */
function inputNames(tool: AgentTool): Set<string> {
  const names = new Set<string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== "object" || node === null) return;
    const schema = node as Record<string, unknown>;
    if (typeof schema.const === "string") names.add(schema.const);
    if (Array.isArray(schema.enum))
      schema.enum.forEach((value) => names.add(String(value)));
    if (typeof schema.properties === "object" && schema.properties)
      Object.keys(schema.properties).forEach((key) => names.add(key));
    Object.values(schema).forEach(visit);
  };
  visit(z.toJSONSchema(AGENT_TOOLS[tool].inputSchema as z.ZodType));
  return names;
}

/** The identifiers a text quotes in code spans. */
const quoted = (text: string) =>
  [...text.matchAll(/`([^`]+)`/g)]
    .map(([, span]) => span)
    .filter((span) => /^[A-Za-z_]\w*$/.test(span));

/** Names `text` quotes that `tool` cannot act on, and MCP tools it names. */
function foreignNames(tool: AgentTool, text: string): string[] {
  const own = new Set([...Object.keys(AGENT_TOOLS), ...inputNames(tool)]);
  return [
    ...quoted(text).filter((name) => !own.has(name)),
    ...LACKS.filter((name) => word(name).test(text)),
  ];
}

type Failure = {
  ok: false;
  error: string;
  errorCode?: string;
  errorHint?: string;
};

/** The agent's write-mode tools over the fake ledger; uploads are HEIC photos. */
function fixture({ ownsUpload = true }: { ownsUpload?: boolean } = {}) {
  const ledger = createFakeLedger([{ "main.bean": MAIN }]);
  const authorization = new AuthorizationService(
    {
      check: jest.fn(
        async ({ object }: { object: string }) =>
          ownsUpload || !object.startsWith("temp_asset:"),
      ),
    },
    jest.fn(),
  );
  const services = {
    ledgerData: { getErrors: jest.fn(async () => ledger.errors()) },
    ledgerRepo: new LedgerRepoService(ledger.fava as never, authorization),
    ledgerShell: {
      queryShellText: jest.fn(async () => ({
        text: BIG_TABLE,
        rowCount: 1498,
      })),
    },
  };
  const llmService = new LLMService(
    {} as never,
    {
      getObjectMetadata: async () => ({
        contentType: "image/heic",
        contentLength: 10,
      }),
    } as never,
    { check: async () => ({ allowed: true }) } as never,
    { openai: {} } as never,
    authorization,
  );
  // A routing option that leads outside the ledger, under git storage.
  const options = { receipt_storage: "git", default_file: "../outside.bean" };
  const ledgerReceiptWorkflow = new LedgerReceiptWorkflow(
    {
      getPublicApiClient: async () => ({
        reports: {
          getLedgerBcioOptions: async () => ({
            data: { success: true, data: options },
          }),
        },
      }),
    } as never,
    {} as never,
    { writeBulkEntries: jest.fn(async () => ({})) } as never,
    { dashboard: {} } as never,
    authorization,
  );
  const tools = createAgentTools(
    {
      services: services as never,
      identity,
      ledgerId: "alice/main",
      llmService,
      ledgerReceiptWorkflow,
    },
    "write",
  ) as WriteTools;
  const call = async (tool: AgentTool, input: unknown) =>
    (await tools[tool].execute!(
      input as never,
      {
        toolCallId: "call",
        messages: [],
      } as never,
    )) as unknown;
  return { ledger, services, call };
}

async function refusal(
  f: ReturnType<typeof fixture>,
  tool: AgentTool,
  input: unknown,
): Promise<Failure> {
  const result = (await f.call(tool, input)) as Failure;
  expect(result).toMatchObject({ ok: false, errorHint: expect.any(String) });
  return result;
}

const BREAKING_EDIT = {
  description: "qa add balance",
  files: [
    {
      operation: "update",
      path: "main.bean",
      old_string: "; end",
      new_string: "BAD\n; end",
    },
  ],
};

const RECEIPT = {
  receiptObjectKey: RECEIPT_KEY,
  date: "2026-09-01",
  payee: "Cafe",
  description: "Breakfast",
  amount: "12.34",
  currency: "USD",
  expenseAccount: "Expenses:Food",
  paymentAccount: "Assets:Cash",
  documentAccount: "Expenses:Food",
};

describe("the in-product agent's refusals name only its own tools (w31-routine/484)", () => {
  it("knows the six tools it has", () => {
    expect(Object.keys(AGENT_TOOLS).sort()).toEqual([
      "editLedgerFiles",
      "insertReceiptTransaction",
      "listLedgerFiles",
      "parseReceipt",
      "readLedgerFiles",
      "runBqlQuery",
    ]);
    expect(inputNames("editLedgerFiles")).toEqual(
      new Set([
        "description",
        "message",
        "files",
        "operation",
        "path",
        "content",
        "old_string",
        "new_string",
        "sha",
        "create",
        "update",
        "replace",
        "delete",
      ]),
    );
  });

  it.each(Object.keys(AGENT_TOOLS) as AgentTool[])(
    "%s's description and arguments name no MCP tool the agent lacks",
    (tool) => {
      const { description, inputSchema } = AGENT_TOOLS[tool];
      const text = `${description} ${JSON.stringify(z.toJSONSchema(inputSchema as z.ZodType))}`;
      expect(LACKS.filter((name) => word(name).test(text))).toEqual([]);
    },
  );

  it("a new-errors refusal does not offer the allow_invalid editLedgerFiles lacks", async () => {
    const f = fixture();
    const { errorCode, errorHint } = await refusal(
      f,
      "editLedgerFiles",
      BREAKING_EDIT,
    );
    expect(errorCode).toBe("VALIDATION_FAILED");
    expect(errorHint).not.toMatch(/allow_?invalid/i);
    expect(errorHint).toMatch(/Fix the file contents\.$/);
    expect(foreignNames("editLedgerFiles", errorHint!)).toEqual([]);
    expect(f.ledger.shas()).toEqual(["c0"]);
  });

  it.each([
    [
      "a create over a file that exists",
      { operation: "create", path: "main.bean", content: "; x\n" },
      "CONFLICT",
    ],
    [
      "a delete of the entry point",
      { operation: "delete", path: "main.bean" },
      "BAD_USER_INPUT",
    ],
  ])("%s is told to send a `replace`", async (_case, file, code) => {
    const f = fixture();
    const { errorCode, errorHint } = await refusal(f, "editLedgerFiles", {
      description: "qa",
      files: [file],
    });
    expect(errorCode).toBe(code);
    expect(errorHint).toContain("`replace` operation");
    expect(errorHint).toContain("`readLedgerFiles`");
    expect(foreignNames("editLedgerFiles", errorHint!)).toEqual([]);
    expect(f.ledger.shas()).toEqual(["c0"]);
  });

  it("a cut runBqlQuery result names no structured tool", async () => {
    const f = fixture();
    const result = (await f.call("runBqlQuery", { query: "SELECT date" })) as {
      ok: true;
      result: string;
    };
    const marker = result.result.trimEnd().split("\n").at(-1)!;
    expect(marker).toMatch(
      /^\[truncated: .* Add LIMIT or a narrower WHERE to see the rest\.\]$/,
    );
    expect(foreignNames("runBqlQuery", marker)).toEqual([]);
  });

  it("an upload of the wrong type asks the user to attach it again", async () => {
    const f = fixture();
    const { errorHint } = await refusal(f, "parseReceipt", {
      objectKey: RECEIPT_KEY,
    });
    expect(errorHint).toMatch(/ask the user to attach it/);
    expect(foreignNames("parseReceipt", errorHint!)).toEqual([]);
  });

  it.each([
    ["parseReceipt", { objectKey: RECEIPT_KEY }],
    ["insertReceiptTransaction", RECEIPT],
  ] as const)(
    "%s of an upload the caller does not own re-checks the objectKey",
    async (tool, input) => {
      const f = fixture({ ownsUpload: false });
      const { errorCode, errorHint } = await refusal(f, tool, input);
      expect(errorCode).toBe("NOT_FOUND");
      expect(errorHint).toContain("`objectKey`");
      expect(foreignNames(tool, errorHint!)).toEqual([]);
    },
  );

  it("a routing option outside the ledger points to editLedgerFiles", async () => {
    const f = fixture();
    const { errorCode, errorHint } = await refusal(
      f,
      "insertReceiptTransaction",
      RECEIPT,
    );
    expect(errorCode).toBe("BAD_USER_INPUT");
    expect(errorHint).toContain("`editLedgerFiles`");
    expect(foreignNames("insertReceiptTransaction", errorHint!)).toEqual([]);
  });

  describe("MCP keeps its own names", () => {
    async function mcp() {
      const f = fixture();
      const server = assembleMcpRegistry(
        { identity, services: f.services } as unknown as McpRequestContext,
        config,
      );
      const client = new Client({ name: "agent-tool-names", version: "1" });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await Promise.all([client.connect(a), server.connect(b)]);
      const call = async (name: string, args: Record<string, unknown>) =>
        (await client.callTool({ name, arguments: args }))
          .structuredContent as {
          ok: boolean;
          result?: string;
          error?: { code: string; hint: string };
        };
      return {
        call,
        close: async () => {
          await client.close();
          await server.close();
        },
      };
    }

    it("updateLedgerFiles' new-errors refusal offers allow_invalid", async () => {
      const m = await mcp();
      try {
        const { error } = await m.call("updateLedgerFiles", {
          description: "qa",
          files: [
            {
              path: "main.bean",
              old_string: "; end",
              new_string: "BAD\n; end",
            },
          ],
        });
        expect(error?.code).toBe("VALIDATION_FAILED");
        expect(error?.hint).toContain("`allow_invalid: true`");
      } finally {
        await m.close();
      }
    });

    it("createLedgerFiles over an existing file names MCP's update", async () => {
      const m = await mcp();
      try {
        const { error } = await m.call("createLedgerFiles", {
          description: "qa",
          files: [{ path: "main.bean", content: "; x\n" }],
        });
        expect(error?.code).toBe("CONFLICT");
        expect(error?.hint).toContain("MCP `updateLedgerFiles`");
      } finally {
        await m.close();
      }
    });

    it("runBqlQuery's cut result points to runBqlQueryStructured", async () => {
      const m = await mcp();
      try {
        const { result } = await m.call("runBqlQuery", {
          query: "SELECT date",
        });
        expect(result?.trimEnd()).toMatch(
          /or use runBqlQueryStructured for typed rows\.\]$/,
        );
      } finally {
        await m.close();
      }
    });
  });
});

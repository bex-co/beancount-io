import "reflect-metadata";

const counts = new Map<string, number>();
jest.mock("@/foundation/redis/redis-counter", () => ({
  incrementInWindow: async (key: string) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return { count, resetInMs: 60_000 };
  },
}));

import type { RouterContext } from "@koa/router";
import {
  getNamedType,
  graphql,
  isInputObjectType,
  type GraphQLInputType,
  type GraphQLSchema,
} from "graphql";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { assembleMcpRegistry } from "../composition-root";
import { restRateLimitMiddleware } from "@/server/rest/rate-limit-middleware";
import { buildGraphqlSchema } from "@/server/graphql/api-gateway";
import {
  startV1TestServer,
  type V1TestServer,
} from "@/server/rest/__tests__/v1-test-server";
import {
  CLASS_BUDGETS,
  PREVIEW_BUDGET_MULTIPLIER,
  clearRateLimitShadows,
  consume,
  isPreviewRequest,
} from "../rate-limit";
import { RateLimitedError } from "@/shared/errors";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { Identity } from "../identity";

/**
 * w23-routine/m26 — a `dry_run`/`dryRun` preview of a write draws on its own bucket,
 * wider than the write budget, on REST, GraphQL and MCP; a commit keeps its
 * limit; exhausting one bucket never blocks the other. Each surface is driven
 * through its real adapter: REST over HTTP, GraphQL by executing a document
 * against the real schema, MCP through a client.
 *
 * w31-routine/442 — wherever a surface takes the flag: REST's bank writes read
 * it from the query string, and GraphQL's four entry-source edits from inside
 * `input`. The limiter read neither, so those previews spent the commit's
 * budget on every surface.
 */
const identity: Identity = {
  userId: "usr_preview",
  method: "apikey",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_preview",
};
const config = { api: { scopeEnforcement: "shadow" } } as AppConfig;
const WRITE = CLASS_BUDGETS.write.max;
const PREVIEW = WRITE * PREVIEW_BUDGET_MULTIPLIER;
const LEDGER = "/api-gateway/v1/ledgers/a/b";

type Outcome = "ok" | "limited";
type Call = (preview: boolean) => Promise<Outcome>;

let rest: V1TestServer;
let schema: GraphQLSchema;
let client: Client;
let server: ReturnType<typeof assembleMcpRegistry>;
beforeAll(async () => {
  rest = await startV1TestServer(
    {} as AppLayers,
    config,
    { ledger: true },
    true,
  );
  rest.setIdentity(identity);
  schema = await buildGraphqlSchema();
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  server = assembleMcpRegistry(
    { identity } as unknown as McpRequestContext,
    config,
  );
  await server.connect(serverTransport);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
});
afterAll(async () => {
  await client.close();
  await server.close();
  await rest.close();
});

/** One REST request; past the limiter the service-less layers fail, so only a 429 matters. */
async function restRequest(
  method: string,
  path: string,
  body?: unknown,
): Promise<Outcome> {
  const response = await fetch(`${rest.url}${path}`, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  await response.arrayBuffer();
  return response.status === 429 ? "limited" : "ok";
}

/** One root field; resolution fails without services, so only a RATE_LIMITED matters. */
async function graphqlRequest(source: string): Promise<Outcome> {
  const result = await graphql({
    schema,
    source,
    contextValue: {
      identity,
      clientIp: "10.0.0.1",
      platform: "web",
      getCurrentIdentity: () => identity,
    },
  });
  // A document that fails validation never reaches the limiter, and would
  // read as "ok". Those errors carry no `path`.
  const invalid = result.errors?.filter((error) => !error.path) ?? [];
  if (invalid.length > 0) throw new Error(invalid[0].message);
  return result.errors?.some(
    (error) => error.originalError instanceof RateLimitedError,
  )
    ? "limited"
    : "ok";
}

async function mcpRequest(
  name: string,
  args: Record<string, unknown>,
): Promise<Outcome> {
  const result = (await client.callTool({ name, arguments: args })) as {
    isError?: boolean;
    content?: { text?: string }[];
    structuredContent?: { error?: { code?: string } };
  };
  // Arguments the SDK refuses never reach the gate, and would read as "ok".
  if (result.isError && !result.structuredContent)
    throw new Error(result.content?.[0]?.text);
  // Past the gate the service-less context fails; only the gate's answer matters.
  return result.structuredContent?.error?.code === "RATE_LIMITED"
    ? "limited"
    : "ok";
}

const SURFACES: [string, Call][] = [
  [
    "REST body",
    (preview) =>
      restRequest("POST", `${LEDGER}/directives/text`, {
        text: "x",
        ...(preview ? { dryRun: true } : {}),
      }),
  ],
  [
    "REST query string",
    (preview) =>
      restRequest(
        "POST",
        `${LEDGER}/banks/i/sync${preview ? "?dry_run=true" : ""}`,
      ),
  ],
  [
    "GraphQL root argument",
    (preview) =>
      graphqlRequest(
        `mutation { appendLedgerText(ledgerId: "a/b", text: "x"${preview ? ", dryRun: true" : ""}) { __typename } }`,
      ),
  ],
  [
    "GraphQL input",
    (preview) =>
      graphqlRequest(
        `mutation { updateLedgerEntrySourceSlice(ledgerId: "a/b", input: { entryHash: "h", sha256sum: "s", newContent: "x"${preview ? ", dryRun: true" : ""} }) { __typename } }`,
      ),
  ],
  [
    "MCP",
    (preview) =>
      mcpRequest("appendLedgerText", {
        text: "x",
        ledger: "a/b",
        ...(preview ? { dry_run: true } : {}),
      }),
  ],
];

beforeEach(() => {
  counts.clear();
  clearRateLimitShadows();
});

describe.each(SURFACES)("%s", (_surface, call) => {
  it("lets previews run past the write budget and stops them at the preview budget", async () => {
    for (let i = 0; i < PREVIEW; i += 1) {
      expect(await call(true)).toBe("ok");
    }
    expect(WRITE).toBeLessThan(PREVIEW);
    expect(await call(true)).toBe("limited");
  });

  it("keeps the commit budget separate in both directions", async () => {
    for (let i = 0; i < PREVIEW; i += 1) await call(true);
    expect(await call(true)).toBe("limited");
    // The exhausted preview bucket does not block a commit...
    for (let i = 0; i < WRITE; i += 1) expect(await call(false)).toBe("ok");
    expect(await call(false)).toBe("limited");
    // ...and the exhausted commit bucket does not block a preview on a fresh window.
    counts.clear();
    clearRateLimitShadows();
    for (let i = 0; i < WRITE; i += 1) await call(false);
    expect(await call(false)).toBe("limited");
    expect(await call(true)).toBe("ok");
  });
});

/**
 * w31-routine/442 — every write that takes its flag in the query string or in
 * `input`, in both spellings. Past the write budget the previews still pass,
 * and the same verb's commit on another surface is untouched by them.
 */
const sourceEdit = (field: string, input: string) => (flag?: string) =>
  graphqlRequest(
    `mutation { ${field}(ledgerId: "a/b", input: { ${input}${flag ? `, ${flag}: true` : ""} }) { __typename } }`,
  );
const ENTRY = 'entryHash: "h", sha256sum: "s"';
const FAMILIES: {
  name: string;
  preview: (flag: string) => Promise<Outcome>;
  flags: string[];
  commitElsewhere: () => Promise<Outcome>;
}[] = [
  {
    name: "REST POST banks/{itemId}/sync",
    preview: (flag) =>
      restRequest("POST", `${LEDGER}/banks/i/sync?${flag}=true`),
    flags: ["dry_run", "dryRun"],
    commitElsewhere: () =>
      mcpRequest("syncBankTransactions", { ledger: "a/b", itemId: "i" }),
  },
  {
    name: "REST POST bank-transactions/submit",
    preview: (flag) =>
      restRequest("POST", `${LEDGER}/bank-transactions/submit?${flag}=true`, {
        transactions: [],
      }),
    flags: ["dry_run", "dryRun"],
    commitElsewhere: () =>
      graphqlRequest(
        'mutation { submitPlaidTransactionsToLedger(ledgerId: "a/b", transactions: []) { __typename } }',
      ),
  },
  {
    name: "REST DELETE bank-transactions",
    preview: (flag) =>
      restRequest("DELETE", `${LEDGER}/bank-transactions?${flag}=true`, {
        transactionIds: ["t"],
      }),
    flags: ["dry_run", "dryRun"],
    commitElsewhere: () =>
      mcpRequest("discardBankTransactions", {
        ledger: "a/b",
        transactionIds: ["t"],
      }),
  },
  {
    name: "GraphQL updateLedgerEntrySourceSlice",
    preview: sourceEdit(
      "updateLedgerEntrySourceSlice",
      `${ENTRY}, newContent: "x"`,
    ),
    flags: ["dryRun", "dry_run"],
    commitElsewhere: () =>
      restRequest("PUT", `${LEDGER}/entry-source`, {
        entryHash: "h",
        sha256sum: "s",
        source: "x",
      }),
  },
  {
    name: "GraphQL deleteLedgerEntrySourceSlice",
    preview: sourceEdit("deleteLedgerEntrySourceSlice", ENTRY),
    flags: ["dryRun", "dry_run"],
    commitElsewhere: () =>
      mcpRequest("deleteEntrySource", {
        ledger: "a/b",
        entryHash: "h",
        sha256sum: "s",
      }),
  },
  {
    name: "GraphQL deleteMultipleLedgerEntrySourceSlices",
    preview: sourceEdit(
      "deleteMultipleLedgerEntrySourceSlices",
      `entries: [{ ${ENTRY} }]`,
    ),
    flags: ["dryRun", "dry_run"],
    commitElsewhere: () =>
      restRequest("POST", `${LEDGER}/entry-source/delete-many`, {
        entries: [{ entryHash: "h", sha256sum: "s" }],
      }),
  },
  {
    name: "GraphQL moveLedgerEntrySources",
    preview: sourceEdit(
      "moveLedgerEntrySources",
      `entries: [{ ${ENTRY} }], toPath: "x.beancount"`,
    ),
    flags: ["dryRun", "dry_run"],
    commitElsewhere: () =>
      restRequest("POST", `${LEDGER}/entries/move`, {
        entries: [{ entryHash: "h", sha256sum: "s" }],
        toPath: "x.beancount",
      }),
  },
];

describe.each(FAMILIES)("$name", ({ preview, flags, commitElsewhere }) => {
  it.each(flags)(
    "spends the preview bucket on `%s`, never the commit's",
    async (flag) => {
      for (let i = 0; i <= WRITE; i += 1) {
        expect(await preview(flag)).toBe("ok");
      }
      expect(await commitElsewhere()).toBe("ok");
    },
  );
});

describe("what earns the preview bucket", () => {
  const write = (args: { preview?: boolean; opId?: string }) =>
    consume({
      opId: args.opId ?? "MCP appendLedgerText",
      identity,
      ip: "mcp",
      preview: args.preview,
    });

  it("is a boolean true on either spelling and nothing else", () => {
    expect(isPreviewRequest({ dry_run: true })).toBe(true);
    expect(isPreviewRequest({ dryRun: true })).toBe(true);
    for (const value of ["true", 1, "yes", null, false, undefined, {}]) {
      expect(isPreviewRequest({ dry_run: value })).toBe(false);
      expect(isPreviewRequest({ dryRun: value })).toBe(false);
    }
    expect(isPreviewRequest(undefined)).toBe(false);
    expect(isPreviewRequest("dry_run")).toBe(false);
    expect(isPreviewRequest([{ dry_run: true }])).toBe(false);
  });

  it("is only the query-string literal `true` the handler reads as one", async () => {
    const sync = (query: string) =>
      restRequest("POST", `${LEDGER}/banks/i/sync${query}`);
    for (let i = 0; i < WRITE; i += 1) expect(await sync("")).toBe("ok");
    // Each of these is refused or read as false by the handler, so it is a
    // commit attempt and meets the spent commit bucket.
    for (const query of [
      "?dry_run=1",
      "?dry_run=TRUE",
      "?dry_run=yes",
      "?dry_run=",
      "?dryRun=false",
      "?dry_run=true&dry_run=true",
    ]) {
      expect(await sync(query)).toBe("limited");
    }
    expect(await sync("?dry_run=true")).toBe("ok");
  });

  it("is never a flag on a route that does not read one", async () => {
    // The AI agent route reads neither its query nor a body `dry_run`, so a
    // flag there would buy three times the budget for a real agent run.
    const agent = async (preview: boolean): Promise<Outcome> => {
      const ctx = {
        method: "POST",
        path: "/api-gateway/agent",
        ip: "10.0.0.1",
        state: { identity },
        query: preview ? { dry_run: "true" } : {},
        request: {
          body: {
            messages: [],
            ledgerId: "a/b",
            ...(preview ? { dry_run: true } : {}),
          },
        },
        matched: [{ methods: ["POST"], path: "/api-gateway/agent" }],
        set: jest.fn(),
      } as unknown as RouterContext;
      try {
        await restRateLimitMiddleware()(ctx, async () => undefined);
        return "ok";
      } catch (error) {
        if (error instanceof RateLimitedError) return "limited";
        throw error;
      }
    };
    for (let i = 0; i < WRITE; i += 1) expect(await agent(false)).toBe("ok");
    expect(await agent(true)).toBe("limited");
  });

  it("scales an op's own lower budget instead of replacing it", async () => {
    // generateTempAssetUploadUrl is a deliberately small write budget (10): a
    // preview of it earns three times that, never the generic 180.
    const opId = "GQL Mutation.generateTempAssetUploadUrl";
    const commit = await write({ opId });
    const preview = await write({ opId, preview: true });
    expect(commit.budget.max).toBe(10);
    expect(preview.budget.max).toBe(10 * PREVIEW_BUDGET_MULTIPLIER);
  });

  it("does not widen a read or an admin op", async () => {
    const read = await write({ opId: "GQL Query.listLedgers", preview: true });
    expect(read.budget.max).toBe(CLASS_BUDGETS.read.max);
    const admin = await write({ opId: "MCP deleteLedger", preview: true });
    expect(admin.budget.max).toBe(CLASS_BUDGETS.admin.max);
  });
});

/**
 * w31-routine/442 — the limiter reads the flag at the root of GraphQL's
 * arguments and directly inside `input`, and at the top of MCP's tool
 * arguments. A flag anywhere deeper would spend the commit's budget again.
 * (REST's bodies are checked the same way in `undeclared-request-parts.test.ts`.)
 */
describe("every place a surface takes the flag is one the limiter reads", () => {
  const FLAGS = new Set(["dry_run", "dryRun"]);

  it("GraphQL: a root argument, or a field of `input`", () => {
    const misplaced: string[] = [];
    const walk = (
      type: GraphQLInputType,
      path: string[],
      seen: Set<string>,
    ): void => {
      const named = getNamedType(type);
      if (!isInputObjectType(named) || seen.has(named.name)) return;
      for (const field of Object.values(named.getFields())) {
        const at = [...path, field.name];
        if (FLAGS.has(field.name) && !(at.length === 3 && at[1] === "input"))
          misplaced.push(at.join("."));
        walk(field.type, at, new Set([...seen, named.name]));
      }
    };
    for (const root of [schema.getQueryType(), schema.getMutationType()]) {
      for (const field of Object.values(root?.getFields() ?? {})) {
        for (const arg of field.args)
          walk(arg.type, [field.name, arg.name], new Set());
      }
    }
    expect(misplaced).toEqual([]);
  });

  it("MCP: a top-level tool argument", async () => {
    const misplaced: string[] = [];
    const walk = (node: unknown, path: string[]): void => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach((item) => walk(item, path));
        return;
      }
      for (const [key, value] of Object.entries(node)) {
        if (key === "properties" && value && typeof value === "object") {
          for (const [name, property] of Object.entries(value)) {
            if (FLAGS.has(name) && path.length > 1)
              misplaced.push([...path, name].join("."));
            walk(property, [...path, name]);
          }
        } else {
          walk(value, path);
        }
      }
    };
    const { tools } = await client.listTools();
    for (const tool of tools) walk(tool.inputSchema, [tool.name]);
    expect(misplaced).toEqual([]);
  });
});

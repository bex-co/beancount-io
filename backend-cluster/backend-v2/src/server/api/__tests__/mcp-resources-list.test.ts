import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  McpError,
  type ListResourcesResult,
} from "@modelcontextprotocol/sdk/types.js";
import { assembleMcpRegistry } from "../composition-root";
import * as opClass from "../op-class";
import { clearRateLimitShadows } from "../rate-limit";
import * as redisCounter from "@/foundation/redis/redis-counter";
import {
  LEDGERS_PER_RESOURCE_PAGE,
  MAX_LISTED_SOURCE_FILES,
  MCP_RESOURCES,
  listLedgerResources,
} from "@/features/ai-agent/api/mcp-resources";
import { JOURNAL_READS } from "@/features/ledger/api/rest/v1/journal-reads";
import { PLAINTEXT_JOURNAL_SCOPE } from "@/features/ledger/utils/plaintext-journal-scope";
import { RELATIVE_TIME_DESCRIPTION } from "@/features/ledger/utils/relative-time-description";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import type { AppConfig } from "@/config/config";
import type { Identity } from "../identity";

/**
 * Concrete `resources/list` for the credential's ledger (w2/m27:t004).
 *
 * Clients that enumerate concrete resources (Claude Code's
 * `ListMcpResourcesTool`, Claude Desktop's picker) saw an empty server.
 * These tests run a real client against the real registry over an in-memory
 * transport: what `ListMcpResourcesTool` shows is what `listResources`
 * returns here.
 */

const config = {
  api: { scopeEnforcement: "shadow" },
} as AppConfig;

const pinned: Identity = {
  userId: "user-123",
  method: "apikey",
  scopes: new Set(["ledger.read"]),
  tokenId: "tok_1",
  ledgerScope: "alice/personal",
};

function toolCtx(overrides: {
  identity: Identity;
  sourceFiles?: string[] | Error;
  ledgers?: Array<{ fullName: string }>;
}) {
  const { identity, sourceFiles = ["main.bean"], ledgers = [] } = overrides;
  return {
    identity,
    services: {
      ledgerData: {
        getSourceFiles:
          sourceFiles instanceof Error
            ? jest.fn().mockRejectedValue(sourceFiles)
            : jest.fn().mockResolvedValue(sourceFiles),
      },
    },
    ledgerWorkflow: {
      listLedgers: jest.fn().mockResolvedValue(ledgers),
    },
  } as unknown as McpRequestContext;
}

async function listPage(
  ctx: McpRequestContext,
  params?: { cursor: string },
  appConfig: AppConfig = config,
): Promise<ListResourcesResult> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const server = assembleMcpRegistry(ctx, appConfig);
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
  try {
    return await client.listResources(params);
  } finally {
    await client.close();
    await server.close();
  }
}

async function listUris(ctx: McpRequestContext): Promise<string[]> {
  const { resources } = await listPage(ctx);
  return resources.map((resource) => resource.uri);
}

describe("resources/list over the wire", () => {
  it("lists the ledger's errors, accounts, payees, metadata, and source files", async () => {
    const uris = await listUris(
      toolCtx({ identity: pinned, sourceFiles: ["main.bean", "2024.bean"] }),
    );
    for (const uri of [
      "beancount://alice/personal/errors",
      "beancount://alice/personal/accounts",
      "beancount://alice/personal/payees",
      "beancount://alice/personal/metadata",
      "beancount://alice/personal/source-files",
      "beancount://alice/personal/statements/balance-sheet",
      "beancount://alice/personal/statements/income-statement",
      "beancount://alice/personal/files/main.bean",
      "beancount://alice/personal/files/2024.bean",
    ]) {
      expect(uris).toContain(uri);
    }
  });

  it("enumerates an unpinned credential's own ledgers from the first catalog page", async () => {
    const ctx = toolCtx({
      identity: { ...pinned, ledgerScope: undefined },
      ledgers: [{ fullName: "bob/budget" }],
    });
    const uris = await listUris(ctx);
    expect(uris).toContain("beancount://bob/budget/errors");
    expect(uris).toContain("beancount://bob/budget/files/main.bean");
    expect(ctx.ledgerWorkflow.listLedgers).toHaveBeenCalledWith({
      identity: ctx.identity,
      args: { page: 1, limit: 20 },
    });
  });

  it("never lists another ledger for a pinned credential", async () => {
    const uris = await listUris(toolCtx({ identity: pinned }));
    expect(uris.every((uri) => uri.includes("alice/personal"))).toBe(true);
  });

  it("lists nothing rather than failing when enumeration is refused", async () => {
    const ctx = toolCtx({
      identity: { ...pinned, ledgerScope: undefined },
      ledgers: [],
    });
    (ctx.ledgerWorkflow.listLedgers as jest.Mock).mockRejectedValue(
      new Error("denied"),
    );
    await expect(listUris(ctx)).resolves.toEqual([]);
  });
});

describe("journal template descriptions (w23-routine/142)", () => {
  it("promises subtype filters exactly where the template takes them", () => {
    const SUBTYPE_KEYS = new Set([
      "directiveTypes",
      "transactionSubtypes",
      "documentSubtypes",
      "customSubtypes",
    ]);
    expect(JOURNAL_READS.length).toBeGreaterThan(0);
    for (const read of JOURNAL_READS) {
      const resource = MCP_RESOURCES.find((entry) => entry.name === read.name);
      expect(resource).toBeDefined();
      const takesSubtypes = Object.keys(read.query.shape).some((key) =>
        SUBTYPE_KEYS.has(key),
      );
      expect(
        resource?.description.includes(
          "Subtype filters are JSON-encoded string arrays.",
        ),
      ).toBe(takesSubtypes);
      // w23-routine/150: where the subtype sentence rides, the family-scoping
      // sentence rides with it — bare filters mislead (13 passthrough
      // rows for zero pending transactions).
      expect(
        resource?.description.includes("passes other families through"),
      ).toBe(takesSubtypes);
    }
  });

  it("documents family-scoping on every subtype query param", () => {
    const SUBTYPE_KEYS = new Set([
      "transactionSubtypes",
      "documentSubtypes",
      "customSubtypes",
    ]);
    for (const read of JOURNAL_READS) {
      for (const [key, schema] of Object.entries(read.query.shape)) {
        if (!SUBTYPE_KEYS.has(key)) continue;
        const described = schema as { description?: unknown };
        expect(typeof described.description).toBe("string");
        expect(described.description as string).toContain("pass through");
      }
    }
  });

  it("leaves the filterless reads' summaries bare", () => {
    const byName = new Map(
      MCP_RESOURCES.map((entry) => [entry.name, entry.description]),
    );
    expect(byName.get("ledgerSourceFiles")).toBe(
      "List the ledger's source files",
    );
    // The plaintext journal takes no subtype filters, so none rides on it, but
    // it states what its text holds (w23-routine/239) after the bare summary, and,
    // since it takes `time`, whose date the relative words read (w31-routine/339).
    expect(byName.get("ledgerPlaintextJournal")).toBe(
      `Read Beancount journal text with account, time, and expression filters. ${PLAINTEXT_JOURNAL_SCOPE} \`time\`: ${RELATIVE_TIME_DESCRIPTION}`,
    );
  });
});

describe("listLedgerResources", () => {
  it("caps file entries at 100 source files", async () => {
    const files = Array.from({ length: 150 }, (_, i) => `f${i}.bean`);
    const { resources } = await listLedgerResources(
      toolCtx({ identity: pinned, sourceFiles: files }),
    );
    expect(
      resources.filter((entry) => entry.template === "ledgerFile"),
    ).toHaveLength(MAX_LISTED_SOURCE_FILES);
    expect(MAX_LISTED_SOURCE_FILES).toBe(100);
  });

  it("keeps the static entries when source files cannot be read", async () => {
    const { resources } = await listLedgerResources(
      toolCtx({ identity: pinned, sourceFiles: new Error("revoked") }),
    );
    expect(
      resources.some(
        (entry) => entry.uri === "beancount://alice/personal/errors",
      ),
    ).toBe(true);
    expect(
      resources.filter((entry) => entry.template === "ledgerFile"),
    ).toHaveLength(0);
  });
});

/**
 * w31-routine/472: an unpinned credential's list stopped at its first 20
 * ledgers with no `nextCursor`, so a client read it as complete, and a
 * `cursor` was ignored. The catalog fake pages like the real one.
 */
describe("resources/list pages by the ledger catalog", () => {
  const unpinned: Identity = { ...pinned, ledgerScope: undefined };
  const catalog = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      fullName: `alice/ledger-${String(i + 1).padStart(2, "0")}`,
    }));

  function pagedCtx(identity: Identity, ledgers: Array<{ fullName: string }>) {
    const ctx = toolCtx({ identity });
    (ctx.ledgerWorkflow.listLedgers as jest.Mock).mockImplementation(
      async ({ args }: { args: { page: number; limit: number } }) =>
        ledgers.slice((args.page - 1) * args.limit, args.page * args.limit),
    );
    return ctx;
  }

  const ledgersOf = ({ resources }: ListResourcesResult): string[] => [
    ...new Set(
      resources.map((resource) =>
        resource.uri.split("/").slice(2, 4).join("/"),
      ),
    ),
  ];

  it("lists 20 ledgers a page and continues with nextCursor", async () => {
    expect(LEDGERS_PER_RESOURCE_PAGE).toBe(20);
    const ctx = pagedCtx(unpinned, catalog(25));
    const first = await listPage(ctx);
    expect(ledgersOf(first)).toEqual(
      catalog(20).map((ledger) => ledger.fullName),
    );
    expect(first.nextCursor).toEqual(expect.any(String));

    const second = await listPage(ctx, { cursor: first.nextCursor! });
    expect(ledgersOf(second)).toEqual(
      catalog(25)
        .slice(20)
        .map((ledger) => ledger.fullName),
    );
    expect(second.nextCursor).toBeUndefined();
    expect(
      (ctx.ledgerWorkflow.listLedgers as jest.Mock).mock.calls.map(
        ([call]) => call.args,
      ),
    ).toEqual([
      { page: 1, limit: 20 },
      { page: 2, limit: 20 },
    ]);
    // Each entry still carries its template's metadata, as the SDK's
    // handler merged it.
    const errors = MCP_RESOURCES.find(
      (entry) => entry.listSegment === "errors",
    )!;
    expect(
      second.resources.find((resource) => resource.name === errors.name),
    ).toEqual({
      uri: "beancount://alice/ledger-21/errors",
      name: errors.name,
      title: errors.title,
      description: errors.description,
      mimeType: errors.mimeType,
    });
  });

  it("ends with an empty page after a full last page", async () => {
    const ctx = pagedCtx(unpinned, catalog(20));
    const first = await listPage(ctx);
    expect(ledgersOf(first)).toHaveLength(20);
    const second = await listPage(ctx, { cursor: first.nextCursor! });
    expect(second).toEqual({ resources: [] });
  });

  it("gives a pinned credential one page", async () => {
    const ctx = pagedCtx(pinned, catalog(25));
    const page = await listPage(ctx);
    expect(ledgersOf(page)).toEqual(["alice/personal"]);
    expect(page.nextCursor).toBeUndefined();
    expect(ctx.ledgerWorkflow.listLedgers).not.toHaveBeenCalled();
  });

  it.each([
    "bogus",
    "2",
    // Well-formed, but naming the first page, another page size, or extra
    // fields: none is a cursor this server issues.
    Buffer.from('{"page":1,"limit":20}').toString("base64url"),
    Buffer.from('{"page":2,"limit":50}').toString("base64url"),
    Buffer.from('{"page":2,"limit":20,"x":1}').toString("base64url"),
    `${Buffer.from('{"page":2,"limit":20}').toString("base64url")}=`,
  ])(
    "refuses cursor %j with -32602 BAD_USER_INPUT and no listing",
    async (cursor) => {
      const ctx = pagedCtx(unpinned, catalog(25));
      const error = await listPage(ctx, { cursor }).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(McpError);
      expect((error as McpError).code).toBe(-32602);
      expect((error as McpError).data).toMatchObject({
        code: "BAD_USER_INPUT",
        message: expect.stringContaining("params.cursor"),
        hint: expect.stringContaining("nextCursor"),
      });
      expect(ctx.ledgerWorkflow.listLedgers).not.toHaveBeenCalled();
    },
  );
});

/**
 * w31-routine/622: `resources/list` called `gateMcpCall` outside `try/catch`,
 * letting scope, rate-limit, and store failures escape to the SDK as uncoded
 * `-32603` errors without `data`/`hint`/`retryAfter` and bypassing ADR 0007 D7
 * production error masking.
 */
describe("resources/list gate refusals (w31-routine/622)", () => {
  const enforcingProd = {
    env: "production",
    api: { scopeEnforcement: "enforce" },
  } as AppConfig;
  const enforcingDev = {
    env: "development",
    api: { scopeEnforcement: "enforce" },
  } as AppConfig;
  const LEAK = 'select * from "leak_marker_ratelimit" where key = $1';

  beforeEach(() => clearRateLimitShadows());
  afterEach(() => {
    jest.restoreAllMocks();
    clearRateLimitShadows();
  });

  it("refuses a scope denial with -32003 FORBIDDEN and a structured envelope", async () => {
    const openidOnly: Identity = {
      userId: "user-scope",
      method: "oauth",
      scopes: new Set(["openid"]),
      tokenId: "tok_scope",
    };
    const realRequireScopeClass = opClass.requireScopeClass;
    jest
      .spyOn(opClass, "requireScopeClass")
      .mockImplementation((identity, _opId, mode) =>
        realRequireScopeClass(
          identity,
          "MCP resource:unclassifiedListable",
          mode,
        ),
      );
    const ctx = toolCtx({
      identity: openidOnly,
      ledgers: [{ fullName: "alice/personal" }],
    });

    const error = await listPage(ctx, undefined, enforcingProd).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(McpError);
    expect((error as McpError).code).toBe(-32003);
    expect((error as McpError).data).toEqual({
      code: "FORBIDDEN",
      message: expect.any(String),
      hint: 'Use a credential that holds the "ledger.write" scope.',
    });
    expect((error as McpError).message).not.toMatch(
      /MCP error -?\d+:.*MCP error/,
    );
    expect(ctx.ledgerWorkflow.listLedgers).not.toHaveBeenCalled();
    expect(ctx.services.ledgerData.getSourceFiles).not.toHaveBeenCalled();
  });

  it("refuses a rate-limit denial with -32000 RATE_LIMITED and retryAfter", async () => {
    jest
      .spyOn(redisCounter, "incrementInWindow")
      .mockResolvedValue({ count: 301, resetInMs: 60_000 });
    const ctx = toolCtx({
      identity: { ...pinned, userId: "user-rl", tokenId: "tok_rl" },
    });

    const error = await listPage(ctx, undefined, enforcingProd).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(McpError);
    expect((error as McpError).code).toBe(-32000);
    expect((error as McpError).data).toMatchObject({
      code: "RATE_LIMITED",
      message: expect.any(String),
      hint: expect.stringContaining("retryAfter"),
      retryAfter: 60,
    });
    expect((error as McpError).message).toContain("Retry after: 60s");
    expect(ctx.ledgerWorkflow.listLedgers).not.toHaveBeenCalled();
    expect(ctx.services.ledgerData.getSourceFiles).not.toHaveBeenCalled();
  });

  it("masks unexpected gate failures as -32000 INTERNAL_SERVER_ERROR in production", async () => {
    jest
      .spyOn(redisCounter, "incrementInWindow")
      .mockRejectedValue(new Error(LEAK));
    const ctx = toolCtx({
      identity: {
        ...pinned,
        userId: "user-mask-prod",
        tokenId: "tok_mask_prod",
      },
    });

    const error = await listPage(ctx, undefined, enforcingProd).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(McpError);
    expect((error as McpError).code).toBe(-32000);
    expect((error as McpError).data).toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "Internal server error",
      hint: expect.any(String),
    });
    expect(((error as McpError).data as { hint: string }).hint.trim()).not.toBe(
      "",
    );
    expect((error as McpError).message).not.toContain("leak_marker");
    expect(JSON.stringify((error as McpError).data)).not.toContain(
      "leak_marker",
    );
    expect(ctx.ledgerWorkflow.listLedgers).not.toHaveBeenCalled();
    expect(ctx.services.ledgerData.getSourceFiles).not.toHaveBeenCalled();
  });

  it("keeps unexpected gate failure detail outside production in a structured envelope", async () => {
    jest
      .spyOn(redisCounter, "incrementInWindow")
      .mockRejectedValue(new Error(LEAK));
    const ctx = toolCtx({
      identity: {
        ...pinned,
        userId: "user-mask-dev",
        tokenId: "tok_mask_dev",
      },
    });

    const error = await listPage(ctx, undefined, enforcingDev).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(McpError);
    expect((error as McpError).code).toBe(-32000);
    expect((error as McpError).data).toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: LEAK,
      hint: expect.any(String),
    });
    expect(ctx.ledgerWorkflow.listLedgers).not.toHaveBeenCalled();
    expect(ctx.services.ledgerData.getSourceFiles).not.toHaveBeenCalled();
  });
});

import "reflect-metadata";
import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  LATEST_PROTOCOL_VERSION,
  McpError,
  ResultSchema,
  type Request,
} from "@modelcontextprotocol/sdk/types.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import { HealthResolver } from "@/features/healthz/api/health-resolver";
import { LedgerEntryMutationResolver } from "@/features/ledger/api/resolvers/ledger-entry-resolver.mutation";
import { setLedgerV1Routes } from "@/features/ledger/api/rest/v1";
import type {
  AddBulkEntriesResult,
  ILedgerEntryService,
} from "@/features/ledger/service/ledger-entry-service";
import {
  assembleMcpRegistry,
  type ApiGate,
} from "@/server/api/composition-root";
import type { Identity } from "@/server/api/identity";
import { restOpId } from "@/server/api/op-class";
import { normalizeRestPath, opMethodsForLayer } from "@/server/api/rest-op-id";
import { formatError } from "@/server/graphql/format-error";
import { graphqlNulMiddleware } from "@/server/graphql/nul-middleware";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { asyncContextMiddleware } from "@/server/middleware/async-context-middleware";
import { bodyParserMiddleware } from "@/server/middleware/body-parser-middleware";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { restScopeMiddleware } from "@/server/rest/scope-middleware";
import { ARGUMENT_LIMITS } from "@/shared/argument-limits";

/**
 * w31-routine/596 — 3-surface parity (MCP, REST, GraphQL) proving an object
 * key past ARGUMENT_LIMITS.maxStringLength (1,048,576) in `entries[].entry.meta`
 * and MCP `params._meta` is refused upfront with BAD_USER_INPUT / HTTP 400 and
 * a bounded error message, while a 1,048,576-char control key passes the guard.
 */
const { maxStringLength } = ARGUMENT_LIMITS;
const AT_LIMIT_KEY = "k".repeat(maxStringLength);
const OVER_LIMIT_KEY = "k".repeat(maxStringLength + 1);

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_alice",
  method: "apikey",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_qa",
  ledgerScope: "alice/main",
};

const DRY_RUN_OK: AddBulkEntriesResult = {
  success: true,
  message: "Would add 1 entry successfully",
  dryRun: true,
  entryHashes: [],
  preview: [{ path: "main.bean", text: "2026-01-01 open Assets:QA:BigKey" }],
  validation: {
    errorsBefore: 0,
    errorsAfter: 0,
    newErrors: [],
    valid: true,
  },
};

function request(method: string, params?: unknown): Request {
  return { method, ...(params !== undefined && { params }) } as Request;
}

describe("oversized object keys refused across MCP, REST, and GraphQL (w31-routine/596)", () => {
  let addBulkEntries: jest.Mock<Promise<AddBulkEntriesResult>>;
  let schema: Awaited<ReturnType<typeof buildSchema>>;
  let httpServer: http.Server;
  let restUrl: string;
  let mcpServer: ReturnType<typeof assembleMcpRegistry>;
  let mcpClient: Client;

  beforeAll(async () => {
    addBulkEntries = jest.fn(async () => DRY_RUN_OK);
    const ledgerEntryService: ILedgerEntryService = {
      addBulkEntries,
      appendDirectiveText: jest.fn(),
    };
    const resolver = new LedgerEntryMutationResolver(ledgerEntryService);
    schema = await buildSchema({
      resolvers: [LedgerEntryMutationResolver, HealthResolver],
      container: {
        get: (target) =>
          target === LedgerEntryMutationResolver
            ? resolver
            : new HealthResolver(),
      },
      globalMiddlewares: [
        graphqlNulMiddleware(),
        graphqlScopeMiddleware("enforce"),
      ],
      validate: true,
    });

    const router = new Router();
    const gates = new Map<string, ApiGate>();
    router.use(restErrorMiddleware());
    router.use(async (ctx, next) => {
      ctx.state.identity = identity;
      await next();
    });
    router.use(restScopeMiddleware(config, gates));
    const before = router.stack.length;
    setLedgerV1Routes(
      router,
      { services: { ledgerEntry: ledgerEntryService } } as unknown as AppLayers,
      config,
    );
    router.stack.slice(before).forEach((layer) => {
      if (layer.methods.length === 0) return;
      for (const method of opMethodsForLayer(layer.methods)) {
        gates.set(
          restOpId(method, normalizeRestPath(layer.path)),
          "enforced" satisfies ApiGate,
        );
      }
    });
    const app = new Koa();
    app.silent = true;
    // Production order (`start-server.ts`): 2 MiB JSON parser before v1 routes,
    // so a 1 MiB + 1 key reaches `validateRequest` instead of a 1 MiB 413.
    app.use(bodyParserMiddleware());
    app.use(asyncContextMiddleware);
    app.use(router.routes()).use(router.allowedMethods());
    httpServer = http.createServer(app.callback());
    await new Promise<void>((resolve) =>
      httpServer.listen(0, "127.0.0.1", resolve),
    );
    const address = httpServer.address() as { port: number };
    restUrl = `http://127.0.0.1:${address.port}`;

    mcpServer = assembleMcpRegistry(
      {
        identity,
        ledgerId: "alice/main",
        ledgerEntryService,
      } as unknown as McpRequestContext,
      config,
    );
    mcpClient = new Client({ name: "object-key-limit-parity", version: "1" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await Promise.all([
      mcpClient.connect(clientTransport),
      mcpServer.connect(serverTransport),
    ]);
  });

  afterAll(async () => {
    await mcpClient.close();
    await mcpServer.close();
    await new Promise<void>((resolve, reject) =>
      httpServer.close((err) => (err ? reject(err) : resolve())),
    );
  });

  beforeEach(() => {
    addBulkEntries.mockClear();
  });

  const makeEntry = (key: string) => ({
    type: "open" as const,
    entry: {
      date: "2026-01-01",
      account: "Assets:QA:BigKey",
      meta: { [key]: "ok" },
    },
  });

  const GQL_BULK_ENTRIES =
    "mutation($ledgerId:String!,$entries:[AddEntryInput!]!,$dryRun:Boolean) { bulkEntries(ledgerId:$ledgerId,entries:$entries,dryRun:$dryRun) { success message dryRun valid } }";

  it("MCP addLedgerEntries refuses a 1,048,577-char meta key upfront with BAD_USER_INPUT and accepts 1,048,576", async () => {
    const refused = await mcpClient.callTool({
      name: "addLedgerEntries",
      arguments: {
        dry_run: true,
        entries: [makeEntry(OVER_LIMIT_KEY)],
      },
    });
    expect(refused.isError).toBe(true);
    expect(refused.structuredContent).toMatchObject({
      ok: false,
      error: {
        code: "BAD_USER_INPUT",
        message: `entries.0.entry.meta must be at most ${maxStringLength} characters (received ${maxStringLength + 1})`,
      },
    });
    expect(JSON.stringify(refused).length).toBeLessThan(1000);
    expect(addBulkEntries).not.toHaveBeenCalled();

    const accepted = await mcpClient.callTool({
      name: "addLedgerEntries",
      arguments: {
        dry_run: true,
        entries: [makeEntry(AT_LIMIT_KEY)],
      },
    });
    expect(accepted.isError).not.toBe(true);
    expect(accepted.structuredContent).toMatchObject({ ok: true });
    expect(addBulkEntries).toHaveBeenCalledTimes(1);
  });

  it("REST POST /entries refuses a 1,048,577-char meta key upfront with HTTP 400 BAD_USER_INPUT and accepts 1,048,576", async () => {
    const refusedRes = await fetch(
      `${restUrl}/api-gateway/v1/ledgers/alice/main/entries`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dryRun: true,
          entries: [makeEntry(OVER_LIMIT_KEY)],
        }),
      },
    );
    expect(refusedRes.status).toBe(400);
    const refusedText = await refusedRes.text();
    expect(refusedText.length).toBeLessThan(1000);
    expect(JSON.parse(refusedText)).toMatchObject({
      ok: false,
      error: {
        code: "BAD_USER_INPUT",
        message: `entries.0.entry.meta must be at most ${maxStringLength} characters (received ${maxStringLength + 1})`,
        metadata: { field: "entries.0.entry.meta" },
      },
    });
    expect(addBulkEntries).not.toHaveBeenCalled();

    const acceptedRes = await fetch(
      `${restUrl}/api-gateway/v1/ledgers/alice/main/entries`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dryRun: true,
          entries: [makeEntry(AT_LIMIT_KEY)],
        }),
      },
    );
    expect(acceptedRes.status).toBe(200);
    expect(await acceptedRes.json()).toMatchObject({
      success: true,
      dryRun: true,
      valid: true,
    });
    expect(addBulkEntries).toHaveBeenCalledTimes(1);
  });

  it("GraphQL bulkEntries refuses a 1,048,577-char meta key upfront with BAD_USER_INPUT and accepts 1,048,576", async () => {
    const runGql = (key: string) =>
      graphql({
        schema,
        source: GQL_BULK_ENTRIES,
        variableValues: {
          ledgerId: "alice/main",
          dryRun: true,
          entries: [
            {
              type: "OPEN",
              open: {
                date: "2026-01-01",
                account: "Assets:QA:BigKey",
                meta: { [key]: "ok" },
              },
            },
          ],
        },
        contextValue: {
          identity,
          getCurrentIdentity: () => identity,
          platform: "web",
        },
      });

    const refused = await runGql(OVER_LIMIT_KEY);
    expect(refused.errors).toHaveLength(1);
    const err = refused.errors![0];
    const formatted = formatError(err.toJSON(), err);
    expect(formatted).toMatchObject({
      message: `entries.0.open.meta must be at most ${maxStringLength} characters (received ${maxStringLength + 1})`,
      extensions: {
        code: "BAD_USER_INPUT",
        field: "entries.0.open.meta",
      },
    });
    expect(JSON.stringify(formatted).length).toBeLessThan(1000);
    expect(addBulkEntries).not.toHaveBeenCalled();

    const accepted = await runGql(AT_LIMIT_KEY);
    expect(accepted.errors).toBeUndefined();
    expect(accepted.data).toMatchObject({
      bulkEntries: { success: true, dryRun: true, valid: true },
    });
    expect(addBulkEntries).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "ping params._meta",
      "ping",
      { _meta: { [OVER_LIMIT_KEY]: 1 } },
      "params._meta",
    ],
    [
      "tools/call params._meta",
      "tools/call",
      {
        name: "addLedgerEntries",
        arguments: { dry_run: true, entries: [makeEntry("k")] },
        _meta: { [OVER_LIMIT_KEY]: 1 },
      },
      "params._meta",
    ],
    [
      "initialize params.capabilities.experimental",
      "initialize",
      {
        protocolVersion: LATEST_PROTOCOL_VERSION,
        capabilities: { experimental: { [OVER_LIMIT_KEY]: true } },
        clientInfo: { name: "qa", version: "1.0" },
      },
      "params.capabilities.experimental",
    ],
  ])(
    "MCP %s refuses a 1,048,577-char object key upfront with -32602 BAD_USER_INPUT",
    async (_label, method, params, field) => {
      const error = await mcpClient
        .request(request(method, params), ResultSchema)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(McpError);
      const mcpError = error as McpError;
      expect(mcpError.code).toBe(-32602);
      expect(mcpError.data).toMatchObject({
        code: "BAD_USER_INPUT",
        message: `${field} must be at most ${maxStringLength} characters (received ${maxStringLength + 1})`,
      });
      expect(JSON.stringify(mcpError.data).length).toBeLessThan(1000);
      expect(addBulkEntries).not.toHaveBeenCalled();
    },
  );
});

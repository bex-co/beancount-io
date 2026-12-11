import "reflect-metadata";
import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import { JSONRPCMessageSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  fakeRedisCounter as mockFakeRedisCounter,
  fakeRedisCounterState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
import { MCP_ENDPOINT_PATH, setMcpRoute } from "../mcp-route";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { classifyOp, mcpOpId } from "@/server/api/op-class";
import {
  clearRateLimitShadows,
  MCP_HANDSHAKE_OP_ID,
  MCP_TRANSPORT_OP_ID,
  OP_BUDGETS,
} from "@/server/api/rate-limit";
import { bodyParserMiddleware } from "@/server/middleware/body-parser-middleware";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { restRateLimitMiddleware } from "@/server/rest/rate-limit-middleware";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { Identity } from "@/server/api/identity";
import type { McpRequestContext } from "../mcp-context";

jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);

/**
 * Every JSON Schema conversion the SDK's `tools/list` handler runs, for the
 * whole file: a plain count, so `clearAllMocks` cannot reset it.
 */
let mockSchemaConversions = 0;
jest.mock("@modelcontextprotocol/sdk/server/zod-json-schema-compat.js", () => {
  const actual = jest.requireActual(
    "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js",
  );
  return {
    ...actual,
    toJsonSchemaCompat: (...args: unknown[]) => {
      mockSchemaConversions += 1;
      return actual.toJsonSchemaCompat(...args);
    },
  };
});

const resolveIdentityMock = jest.fn();
jest.mock("@/server/api/identity", () => ({
  ...jest.requireActual("@/server/api/identity"),
  resolveIdentity: (...args: unknown[]) => resolveIdentityMock(...args),
}));

/**
 * w31-routine/477: a JSON-RPC batch is charged per message, never per POST.
 *
 * The transport budget and the handshake bucket were each charged once per
 * POST, so one unit bought up to 100 `tools/list` (14 MB and half a second of
 * synchronous schema conversion) or 100 `prompts/get`. These run the real
 * route, limiter middleware and registry, with the counter faked, and read
 * what each budget was charged.
 */

const identity: Identity = {
  userId: "usr_1",
  method: "apikey",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_1",
};
const config = {
  api: { scopeEnforcement: "shadow" },
  oauth: { issuer: "https://beancount.io" },
} as AppConfig;
const layers = {
  database: {},
  services: {},
  workflows: {},
} as unknown as AppLayers;
const factory = jest.fn((toolCtx: McpRequestContext) =>
  assembleMcpRegistry(toolCtx, config),
);

let socket: http.Server;
let url: string;

beforeAll(async () => {
  const app = new Koa();
  const router = new Router();
  app.use(restErrorMiddleware());
  app.use(bodyParserMiddleware());
  // Production's identity middleware publishes the caller here.
  router.use(async (ctx, next) => {
    ctx.state.identity = identity;
    await next();
  });
  router.use(restRateLimitMiddleware());
  setMcpRoute(router, layers, config, factory);
  app.use(router.routes()).use(router.allowedMethods());
  socket = http.createServer(app.callback());
  await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(socket.address() as { port: number }).port}${MCP_ENDPOINT_PATH}`;
});
afterAll(async () => {
  socket.closeAllConnections();
  await new Promise<void>((resolve) => socket.close(() => resolve()));
});
beforeEach(() => {
  jest.clearAllMocks();
  fakeRedisCounterState.reset();
  clearRateLimitShadows();
  resolveIdentityMock.mockResolvedValue(identity);
});

/** What the user's total in `bucket` has been charged this window. */
const spent = (bucket: string) =>
  fakeRedisCounterState.counters.get(`ratelimit:usr:usr_1:${bucket}`) ?? 0;
const listLedgersBucket = `verb:${classifyOp(mcpOpId("listLedgers")).verb}`;

async function post(body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-11-25",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    retryAfter: res.headers.get("retry-after"),
    text,
    replies: text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:") && line.slice(5).trim())
      .map((line) => JSON.parse(line.slice(5)) as Record<string, unknown>),
  };
}

const batch = (n: number, message: Record<string, unknown>) =>
  Array.from({ length: n }, (_, i) => ({
    jsonrpc: "2.0",
    id: i + 1,
    ...message,
  }));
const TOOLS_LIST = { method: "tools/list" };
const PING = { method: "ping" };
const PROMPTS_GET = {
  method: "prompts/get",
  params: { name: "close-month" },
};

it("charges a batch of N tools/list N handshake units", async () => {
  const res = await post(batch(10, TOOLS_LIST));

  expect(res.status).toBe(200);
  expect(res.replies).toHaveLength(10);
  expect(spent(MCP_HANDSHAKE_OP_ID)).toBe(10);
  expect(spent(MCP_TRANSPORT_OP_ID)).toBe(0);
});

it("charges a batch of N prompts/get N transport units", async () => {
  const res = await post(batch(10, PROMPTS_GET));

  expect(res.status).toBe(200);
  expect(res.replies).toHaveLength(10);
  expect(spent(MCP_TRANSPORT_OP_ID)).toBe(10);
  expect(spent(MCP_HANDSHAKE_OP_ID)).toBe(0);
});

it("charges each member of a mixed batch to its own bucket, and a tool call its op too", async () => {
  const res = await post([
    { jsonrpc: "2.0", id: 1, ...PING },
    { jsonrpc: "2.0", id: 2, ...TOOLS_LIST },
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "listLedgers", arguments: {} },
    },
  ]);

  expect(res.status).toBe(200);
  expect(res.replies).toHaveLength(3);
  expect(spent(MCP_HANDSHAKE_OP_ID)).toBe(2);
  expect(spent(MCP_TRANSPORT_OP_ID)).toBe(1);
  expect(spent(listLedgersBucket)).toBe(1);
});

it("charges one message per POST exactly as before", async () => {
  await post({ jsonrpc: "2.0", id: 1, ...TOOLS_LIST });
  await post({ jsonrpc: "2.0", id: 2, ...PROMPTS_GET });

  expect(spent(MCP_HANDSHAKE_OP_ID)).toBe(1);
  expect(spent(MCP_TRANSPORT_OP_ID)).toBe(1);
});

it("refuses a batch the handshake bucket cannot cover, before any handler runs", async () => {
  const max = OP_BUDGETS[MCP_HANDSHAKE_OP_ID].max;
  for (const subject of ["usr:usr_1", "tok:tok_1"]) {
    fakeRedisCounterState.counters.set(
      `ratelimit:${subject}:${MCP_HANDSHAKE_OP_ID}`,
      max - 1,
    );
  }

  const refused = await post(batch(2, PING));

  expect(refused.status).toBe(429);
  expect(Number(refused.retryAfter)).toBeGreaterThan(0);
  expect(factory).not.toHaveBeenCalled();

  // The one unit left still buys one message.
  clearRateLimitShadows();
  for (const subject of ["usr:usr_1", "tok:tok_1"]) {
    fakeRedisCounterState.counters.set(
      `ratelimit:${subject}:${MCP_HANDSHAKE_OP_ID}`,
      max - 1,
    );
  }
  const single = await post({ jsonrpc: "2.0", id: 1, ...PING });
  expect(single.status).toBe(200);
  expect(factory).toHaveBeenCalledTimes(1);
});

it("refuses a batch over 100 messages before reading any of them, for one transport unit", async () => {
  const read = jest.spyOn(JSONRPCMessageSchema, "safeParse");
  const res = await post(batch(101, PING));
  expect(read).not.toHaveBeenCalled();
  read.mockRestore();

  expect(res.status).toBe(400);
  expect(JSON.parse(res.text)).toEqual({
    jsonrpc: "2.0",
    error: {
      code: -32600,
      message: expect.stringMatching(
        /^Invalid Request: a batch must not exceed 100 messages/,
      ),
    },
    id: null,
  });
  expect(factory).not.toHaveBeenCalled();
  expect(spent(MCP_TRANSPORT_OP_ID)).toBe(1);
  expect(spent(MCP_HANDSHAKE_OP_ID)).toBe(0);
});

it("builds the tools/list result once per process", async () => {
  // Built by this POST or an earlier one in this file, never again after.
  const first = await post({ jsonrpc: "2.0", id: 1, ...TOOLS_LIST });
  const built = mockSchemaConversions;
  expect(built).toBeGreaterThan(0);

  const second = await post({ jsonrpc: "2.0", id: 1, ...TOOLS_LIST });
  const batched = await post(batch(10, TOOLS_LIST));

  expect(mockSchemaConversions).toBe(built);
  expect(second.replies).toEqual(first.replies);
  expect(batched.replies.map(({ result }) => result)).toEqual(
    Array.from({ length: 10 }, () => first.replies[0].result),
  );
});

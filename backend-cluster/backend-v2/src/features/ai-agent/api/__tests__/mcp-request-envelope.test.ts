import "reflect-metadata";
import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  EmptyResultSchema,
  McpError,
  PingRequestSchema,
  InitializedNotificationSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  setMcpRoute,
  MCP_ENDPOINT_PATH,
} from "@/features/ai-agent/api/mcp-route";
import { bodyParserMiddleware } from "@/server/middleware/body-parser-middleware";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import type { AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";

const resolveIdentityMock = jest.fn();
jest.mock("@/server/api/identity", () => ({
  ...jest.requireActual("@/server/api/identity"),
  resolveIdentity: (...args: unknown[]) => resolveIdentityMock(...args),
}));

const config = {
  api: { scopeEnforcement: "shadow" },
  oauth: { issuer: "https://beancount.io" },
} as AppConfig;
const layers = { database: {}, services: {}, workflows: {} } as AppLayers;
let socket: http.Server;
let url: string;
const ping = jest.fn().mockResolvedValue({});
const initialized = jest.fn();
/** What the one write tool committed, in order: its side effect. */
const committed: string[] = [];
/** Settles when the server a request was given is closed, one per request. */
const closed: Promise<void>[] = [];
/** Lets a cancellation reach the server while a tool is still running. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const factory = jest.fn(() => {
  const server = new McpServer({ name: "socket-envelope-test", version: "1" });
  server.server.setRequestHandler(PingRequestSchema, ping);
  server.server.setNotificationHandler(
    InitializedNotificationSchema,
    initialized,
  );
  server.registerTool("recordEntry", { description: "a write" }, async () => {
    await settle();
    const commit = `commit-${committed.push("entry")}`;
    return { content: [{ type: "text", text: commit }] };
  });
  server.registerTool("listEntries", { description: "a read" }, async () => {
    await settle();
    return { content: [{ type: "text", text: `${committed.length} entries` }] };
  });
  closed.push(
    new Promise((resolve) => {
      server.server.onclose = resolve;
    }),
  );
  return server;
});

beforeAll(async () => {
  const app = new Koa();
  const router = new Router();
  app.use(restErrorMiddleware());
  app.use(bodyParserMiddleware());
  setMcpRoute(router, layers, config, factory);
  app.use(router.routes()).use(router.allowedMethods());
  socket = http.createServer(app.callback());
  await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(socket.address() as { port: number }).port}${MCP_ENDPOINT_PATH}`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => socket.close(() => resolve()));
});
beforeEach(() => {
  jest.clearAllMocks();
  committed.length = 0;
  closed.length = 0;
  resolveIdentityMock.mockResolvedValue({
    userId: "usr_1",
    method: "apikey",
    scopes: new Set(["ledger.read"]),
    tokenId: "tok_1",
  });
});

/** Every response, including SSE, must finish inside the abort deadline. */
async function post(
  body: string,
  overrides: Record<string, string | undefined> = {},
  rawHeaders?: string[],
) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...overrides,
  };
  const pairs = Object.entries(headers).flatMap(([name, value]) =>
    value === undefined ? [] : [name, value],
  );
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    return await new Promise<{
      status: number;
      contentType: string | undefined;
      authenticate: string | undefined;
      text: string;
    }>((resolve, reject) => {
      const request = http.request(
        url,
        {
          method: "POST",
          headers: ["Host", new URL(url).host, ...(rawHeaders ?? pairs)],
          signal: controller.signal,
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.once("error", reject);
          response.once("end", () =>
            resolve({
              status: response.statusCode!,
              contentType: response.headers["content-type"],
              authenticate: response.headers["www-authenticate"],
              text: Buffer.concat(chunks).toString("utf8"),
            }),
          );
        },
      );
      request.once("error", reject);
      request.end(body);
    });
  } finally {
    clearTimeout(timeout);
  }
}
function messages(text: string): unknown[] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:") && line.slice(5).trim())
    .map((line) => JSON.parse(line.slice(5)));
}
/** Rejects with `what` unless `promise` settles inside `ms`. */
function within<T>(promise: Promise<T>, ms: number, what: string) {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(what)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

it.each([
  {},
  { jsonrpc: "1.0", id: 1, method: "tools/list" },
  { jsonrpc: "2.0", id: 1 },
])(
  "valid JSON %j with an invalid envelope receives InvalidRequest",
  async (body) => {
    const res = await post(JSON.stringify(body));
    expect(res.status).toBe(400);
    expect(res.contentType).toContain("application/json");
    expect(JSON.parse(res.text)).toEqual({
      jsonrpc: "2.0",
      error: {
        code: -32600,
        message: expect.stringMatching(/^Invalid Request:/),
      },
      id: null,
    });
    expect(ping).not.toHaveBeenCalled();
    expect(initialized).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  },
);
it("malformed JSON retains ParseError", async () => {
  const res = await post("{");
  expect(res.status).toBe(400);
  expect(JSON.parse(res.text)).toEqual({
    jsonrpc: "2.0",
    error: { code: -32700, message: "Parse error: the body is not valid JSON" },
    id: null,
  });
  expect(factory).not.toHaveBeenCalled();
});
it("ping remains a completed SSE response", async () => {
  const res = await post(
    JSON.stringify({ jsonrpc: "2.0", id: 7, method: "ping" }),
  );
  expect(res.status).toBe(200);
  expect(res.contentType).toContain("text/event-stream");
  expect(messages(res.text)).toEqual([{ jsonrpc: "2.0", id: 7, result: {} }]);
  expect(ping).toHaveBeenCalledTimes(1);
});
it("initialize succeeds", async () => {
  const res = await post(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "socket-test", version: "1" },
      },
    }),
  );
  expect(res.status).toBe(200);
  expect(messages(res.text)).toEqual([
    expect.objectContaining({
      id: 1,
      result: expect.objectContaining({
        protocolVersion: "2025-11-25",
        serverInfo: { name: "socket-envelope-test", version: "1" },
      }),
    }),
  ]);
});
// w23-routine/m32 — the transport's answers to requests a client may legitimately
// send but that no other test here pinned.
it("initialize with a protocol version the server lacks negotiates its own", async () => {
  const res = await post(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "1999-01-01",
        capabilities: {},
        clientInfo: { name: "socket-test", version: "1" },
      },
    }),
  );
  expect(res.status).toBe(200);
  const [reply] = messages(res.text) as {
    result: { protocolVersion: string };
  }[];
  expect(reply.result.protocolVersion).not.toBe("1999-01-01");
  expect(reply.result.protocolVersion).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});
it("an unknown method is a -32601 result on a completed response", async () => {
  const res = await post(
    JSON.stringify({ jsonrpc: "2.0", id: 5, method: "nope/nope" }),
  );
  expect(res.status).toBe(200);
  expect(messages(res.text)).toEqual([
    {
      jsonrpc: "2.0",
      id: 5,
      error: { code: -32601, message: "Method not found" },
    },
  ]);
});
it("a JSON-RPC response posted by the client is accepted with no body", async () => {
  const res = await post(JSON.stringify({ jsonrpc: "2.0", id: 9, result: {} }));
  expect(res.status).toBe(202);
  expect(res.text).toBe("");
});
it("notification completes without a response body", async () => {
  const res = await post(
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  );
  expect(res.status).toBe(202);
  expect(res.text).toBe("");
  expect(initialized).toHaveBeenCalledTimes(1);
});
it("batches dispatch both pings", async () => {
  const res = await post(
    JSON.stringify(
      [1, 2].map((id) => ({ jsonrpc: "2.0", id, method: "ping" })),
    ),
  );
  expect(res.status).toBe(200);
  expect(messages(res.text)).toEqual([
    { jsonrpc: "2.0", id: 1, result: {} },
    { jsonrpc: "2.0", id: 2, result: {} },
  ]);
  expect(ping).toHaveBeenCalledTimes(2);
});

// w31-routine/473: the SDK aborted a request that a `notifications/cancelled`
// in the same batch named, then dropped its result although the handler ran to
// completion, so a cancelled write committed and nobody heard. The transport
// ends a POST's stream only once every request in it is answered, so the
// stream sent keep-alives until the client hung up and the server was never
// closed. This endpoint never stops a call it has started, so it ignores the
// cancellation: every request is answered, a write with its commit, and the
// stream ends.
describe("a batch that cancels one of its own requests", () => {
  const call = (id: number, name: string) => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: {} },
  });
  const pingRequest = (id: number) => ({ jsonrpc: "2.0", id, method: "ping" });
  const cancel = (requestId: number) => ({
    jsonrpc: "2.0",
    method: "notifications/cancelled",
    params: { requestId, reason: "stopped by the user" },
  });
  const toolText = (id: number, text: string) => ({
    jsonrpc: "2.0",
    id,
    result: { content: [{ type: "text", text }] },
  });
  const pong = (id: number) => ({ jsonrpc: "2.0", id, result: {} });

  it.each([
    [
      "its own write, which commits and reports the commit",
      [call(1, "recordEntry"), cancel(1)],
      [toolText(1, "commit-1")],
      ["entry"],
    ],
    [
      "its own read",
      [call(2, "listEntries"), cancel(2)],
      [toolText(2, "0 entries")],
      [],
    ],
    [
      "one of two pings",
      [pingRequest(3), pingRequest(4), cancel(3)],
      [pong(3), pong(4)],
      [],
    ],
    [
      "an id it does not carry (control)",
      [pingRequest(5), cancel(999999)],
      [pong(5)],
      [],
    ],
  ])(
    "answers every request and ends when it cancels %s",
    async (_case, batch, replies, writes) => {
      // `post` aborts after 3 s, so a stream that never ends fails here.
      const res = await post(JSON.stringify(batch));

      expect(res.status).toBe(200);
      expect(
        (messages(res.text) as { id: number }[]).sort((a, b) => a.id - b.id),
      ).toEqual(replies);
      expect(committed).toEqual(writes);
      expect(factory).toHaveBeenCalledTimes(1);
      await within(closed[0], 2000, "the request's McpServer was not closed");
    },
    15_000,
  );

  it("a lone cancellation is accepted with no body", async () => {
    const res = await post(JSON.stringify(cancel(1)));

    expect(res.status).toBe(202);
    expect(res.text).toBe("");
    await within(closed[0], 2000, "the request's McpServer was not closed");
  });
});

// w31-routine/474: the SDK's `JSONRPCMessageSchema` also types `params._meta`
// (an object, its `progressToken` a string or an integer), so a well-formed
// request whose `_meta` had the wrong shape was refused as a body that is not
// JSON-RPC at all: 400, `-32600`, `id: null`, and the SDK client read it as a
// transport failure. Its id is readable, so it is answered like every other bad
// parameter: `-32602` on its own id, `BAD_USER_INPUT`, the field named.
describe("a request with a malformed params._meta", () => {
  const PARAMS: Record<string, Record<string, unknown>> = {
    ping: {},
    "tools/call": { name: "recordEntry", arguments: {} },
    "resources/read": { uri: "beancount://owner/name/metadata" },
  };
  const withMeta = (method: string, id: number, meta: unknown) => ({
    jsonrpc: "2.0",
    id,
    method,
    params: { ...PARAMS[method], _meta: meta },
  });
  const named = (field: string) => field.replace(/[.[\]]/g, "\\$&");
  const refusal = (field: string) => ({
    code: -32602,
    message: expect.stringMatching(
      new RegExp(`^BAD_USER_INPUT: ${named(field)}: [^\\n]+\\nHint: `),
    ),
    data: {
      code: "BAD_USER_INPUT",
      message: expect.stringMatching(new RegExp(`^${named(field)}: `)),
      hint: expect.stringContaining("progressToken"),
    },
  });

  it.each([
    ["ping", { progressToken: null }, "params._meta.progressToken"],
    ["tools/call", { progressToken: null }, "params._meta.progressToken"],
    ["resources/read", { progressToken: null }, "params._meta.progressToken"],
    ["ping", { progressToken: true }, "params._meta.progressToken"],
    ["ping", { progressToken: {} }, "params._meta.progressToken"],
    ["ping", { progressToken: 1.5 }, "params._meta.progressToken"],
    ["tools/call", null, "params._meta"],
    ["ping", "x", "params._meta"],
    ["ping", [], "params._meta"],
  ])(
    "%s with _meta %j answers its own id with -32602 naming %s",
    async (method, meta, field) => {
      const res = await post(JSON.stringify(withMeta(method, 41, meta)));

      expect(res.status).toBe(200);
      expect(res.contentType).toContain("text/event-stream");
      expect(messages(res.text)).toEqual([
        { jsonrpc: "2.0", id: 41, error: refusal(field) },
      ]);
      expect(ping).not.toHaveBeenCalled();
      expect(committed).toEqual([]);
      await within(closed[0], 2000, "the request's McpServer was not closed");
    },
  );

  it("reaches an SDK client as an error for its call, not a failed POST", async () => {
    const client = new Client({ name: "meta-test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    try {
      const error = await client
        .request(
          {
            method: "ping",
            params: { _meta: { progressToken: null } },
          } as unknown as Parameters<typeof client.request>[0],
          EmptyResultSchema,
        )
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(McpError);
      expect(error).toMatchObject({
        code: -32602,
        data: {
          code: "BAD_USER_INPUT",
          message: expect.stringMatching(/^params\._meta\.progressToken: /),
        },
      });
      expect(ping).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it.each([
    { progressToken: "qa-p1" },
    { progressToken: 7 },
    { "com.example/trace": "abc" },
  ])(
    "a well-formed _meta %j still reaches the handler (control)",
    async (meta) => {
      const res = await post(JSON.stringify(withMeta("ping", 42, meta)));

      expect(res.status).toBe(200);
      expect(messages(res.text)).toEqual([
        { jsonrpc: "2.0", id: 42, result: {} },
      ]);
      expect(ping).toHaveBeenCalledTimes(1);
    },
  );

  it("in a batch, refuses only the member with the bad _meta", async () => {
    const res = await post(
      JSON.stringify([
        withMeta("ping", 1, { progressToken: null }),
        { jsonrpc: "2.0", id: 2, method: "ping" },
      ]),
    );

    expect(res.status).toBe(200);
    expect(
      (messages(res.text) as { id: number }[]).sort((a, b) => a.id - b.id),
    ).toEqual([
      {
        jsonrpc: "2.0",
        id: 1,
        error: refusal("params._meta.progressToken"),
      },
      { jsonrpc: "2.0", id: 2, result: {} },
    ]);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "a notification",
      {
        jsonrpc: "2.0",
        method: "notifications/initialized",
        params: { _meta: { progressToken: null } },
      },
      "params._meta.progressToken",
    ],
    [
      "a batch carrying one",
      [
        { jsonrpc: "2.0", id: 1, method: "ping" },
        {
          jsonrpc: "2.0",
          method: "notifications/initialized",
          params: { _meta: null },
        },
      ],
      "[1].params._meta",
    ],
  ])(
    "%s, which has no id to answer, is refused with 400 naming the field",
    async (_case, body, field) => {
      const res = await post(JSON.stringify(body));

      expect(res.status).toBe(400);
      expect(res.contentType).toContain("application/json");
      expect(JSON.parse(res.text)).toEqual({
        jsonrpc: "2.0",
        id: null,
        error: refusal(field),
      });
      expect(factory).not.toHaveBeenCalled();
      expect(initialized).not.toHaveBeenCalled();
      expect(ping).not.toHaveBeenCalled();
    },
  );

  it.each([
    { jsonrpc: "2.0", id: null, method: "ping", params: { _meta: null } },
    { jsonrpc: "2.0", id: 1, params: { _meta: null } },
    { jsonrpc: "2.0", id: 1, method: "ping", params: { _meta: null }, x: 1 },
  ])(
    "a bad _meta on a body that is not a request %j stays -32600 with id null",
    async (body) => {
      const res = await post(JSON.stringify(body));

      expect(res.status).toBe(400);
      expect(JSON.parse(res.text)).toEqual({
        jsonrpc: "2.0",
        error: {
          code: -32600,
          message: expect.stringMatching(/^Invalid Request:/),
        },
        id: null,
      });
      expect(factory).not.toHaveBeenCalled();
    },
  );

  it("the transport's protocol-version refusal still comes first", async () => {
    const res = await post(
      JSON.stringify(withMeta("ping", 43, { progressToken: null })),
      { "mcp-protocol-version": "1900-01-01" },
    );

    expect(res.status).toBe(400);
    expect(JSON.parse(res.text)).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32000 },
      id: null,
    });
    expect(ping).not.toHaveBeenCalled();
  });
});

// w31-routine/664: the same schema types `params` itself as an object, though
// JSON-RPC 2.0 §4.2 also allows a by-position array. A request whose `params`
// was an array, `null`, a string, a number or a boolean was refused as a body
// that is not JSON-RPC (400, `-32600`, `id: null`), and in a batch it took
// every other member's answer with it. Its id is readable, so it is answered
// like a bad `_meta`: `-32602` on its own id, `BAD_USER_INPUT`, `params` named.
describe("a request whose params is not an object", () => {
  const withParams = (method: string, id: number, params: unknown) => ({
    jsonrpc: "2.0",
    id,
    method,
    params,
  });
  const named = (field: string) => field.replace(/[.[\]]/g, "\\$&");
  const refusal = (field: string) => ({
    code: -32602,
    message: expect.stringMatching(
      new RegExp(`^BAD_USER_INPUT: ${named(field)}: [^\\n]+\\nHint: `),
    ),
    data: {
      code: "BAD_USER_INPUT",
      message: expect.stringMatching(new RegExp(`^${named(field)}: `)),
      hint: expect.stringContaining("by-position"),
    },
  });

  it.each([
    ["tools/call", []],
    ["tools/call", ["recordEntry", {}]],
    ["tools/call", null],
    ["tools/list", null],
    ["tools/list", "x"],
    ["ping", 5],
    ["ping", true],
    ["initialize", []],
  ])(
    "%s with params %j answers its own id with -32602 naming params",
    async (method, params) => {
      const res = await post(JSON.stringify(withParams(method, 7, params)));

      expect(res.status).toBe(200);
      expect(res.contentType).toContain("text/event-stream");
      expect(messages(res.text)).toEqual([
        { jsonrpc: "2.0", id: 7, error: refusal("params") },
      ]);
      expect(ping).not.toHaveBeenCalled();
      expect(committed).toEqual([]);
      await within(closed[0], 2000, "the request's McpServer was not closed");
    },
  );

  it("reaches an SDK client as an error for its call, not a failed POST", async () => {
    const client = new Client({ name: "params-test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    try {
      const error = await client
        .request(
          { method: "ping", params: [] } as unknown as Parameters<
            typeof client.request
          >[0],
          EmptyResultSchema,
        )
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(McpError);
      expect(error).toMatchObject({
        code: -32602,
        data: {
          code: "BAD_USER_INPUT",
          message: expect.stringMatching(/^params: /),
        },
      });
      expect(ping).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("in a batch, refuses only the member whose params is not an object", async () => {
    const res = await post(
      JSON.stringify([
        { jsonrpc: "2.0", id: 11, method: "ping" },
        withParams("tools/list", 12, []),
      ]),
    );

    expect(res.status).toBe(200);
    expect(
      (messages(res.text) as { id: number }[]).sort((a, b) => a.id - b.id),
    ).toEqual([
      { jsonrpc: "2.0", id: 11, result: {} },
      { jsonrpc: "2.0", id: 12, error: refusal("params") },
    ]);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "a notification",
      { jsonrpc: "2.0", method: "notifications/initialized", params: [] },
      "params",
    ],
    [
      "a batch carrying one",
      [
        { jsonrpc: "2.0", id: 1, method: "ping" },
        { jsonrpc: "2.0", method: "notifications/initialized", params: null },
      ],
      "[1].params",
    ],
  ])(
    "%s, which has no id to answer, is refused with 400 naming the field",
    async (_case, body, field) => {
      const res = await post(JSON.stringify(body));

      expect(res.status).toBe(400);
      expect(res.contentType).toContain("application/json");
      expect(JSON.parse(res.text)).toEqual({
        jsonrpc: "2.0",
        id: null,
        error: refusal(field),
      });
      expect(factory).not.toHaveBeenCalled();
      expect(initialized).not.toHaveBeenCalled();
      expect(ping).not.toHaveBeenCalled();
    },
  );

  it.each([
    { jsonrpc: "2.0", id: null, method: "ping", params: [] },
    { jsonrpc: "2.0", id: 1.5, method: "ping", params: [] },
    { jsonrpc: "2.0", id: 1, params: [] },
    { jsonrpc: "1.0", id: 1, method: "ping", params: [] },
    { jsonrpc: "2.0", id: 1, method: "ping", params: [], x: 1 },
  ])(
    "a non-object params on a body that is not a request %j stays -32600 with id null",
    async (body) => {
      const res = await post(JSON.stringify(body));

      expect(res.status).toBe(400);
      expect(JSON.parse(res.text)).toEqual({
        jsonrpc: "2.0",
        error: {
          code: -32600,
          message: expect.stringMatching(/^Invalid Request:/),
        },
        id: null,
      });
      expect(factory).not.toHaveBeenCalled();
    },
  );
});

it("empty body is still ParseError", async () => {
  const res = await post("");
  expect(res.status).toBe(400);
  expect(JSON.parse(res.text)).toMatchObject({
    error: { code: -32700 },
    id: null,
  });
});

it("a sloppy Content-Type body the Koa parser skips retains the SDK ParseError", async () => {
  const res = await post(
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    { "content-type": "application/json; charset=" },
  );
  expect(res.status).toBe(400);
  expect(res.contentType).toContain("application/json");
  expect(JSON.parse(res.text)).toMatchObject({
    jsonrpc: "2.0",
    error: { code: -32700 },
    id: null,
  });
  expect(ping).not.toHaveBeenCalled();
});

it.each([undefined, "application/json", "text/event-stream"])(
  "Accept %j retains 406 ahead of invalid envelope classification",
  async (accept) => {
    const res = await post("{}", { accept });
    expect(res.status).toBe(406);
    expect(res.contentType).toContain("application/json");
    expect(JSON.parse(res.text)).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32000 },
      id: null,
    });
    expect(ping).not.toHaveBeenCalled();
    expect(initialized).not.toHaveBeenCalled();
  },
);

it.each([undefined, "text/plain"])(
  "Content-Type %j retains 415 ahead of invalid envelope classification",
  async (contentType) => {
    const res = await post("{}", { "content-type": contentType });
    expect(res.status).toBe(415);
    expect(res.contentType).toContain("application/json");
    expect(JSON.parse(res.text)).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32000 },
      id: null,
    });
    expect(ping).not.toHaveBeenCalled();
  },
);

it("duplicate Content-Type retains the installed transport's 415 refusal", async () => {
  const res = await post("{}", {}, [
    "Accept",
    "application/json, text/event-stream",
    "Content-Type",
    "application/json",
    "content-type",
    "text/plain",
  ]);
  expect(res.status).toBe(415);
  expect(res.contentType).toContain("application/json");
  expect(JSON.parse(res.text)).toMatchObject({
    jsonrpc: "2.0",
    error: { code: -32000 },
    id: null,
  });
  expect(ping).not.toHaveBeenCalled();
});

it("unsupported protocol on a valid request retains the transport's refusal", async () => {
  const res = await post(
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    { "mcp-protocol-version": "1900-01-01" },
  );
  expect(res.status).toBe(400);
  expect(res.contentType).toContain("application/json");
  expect(JSON.parse(res.text)).toMatchObject({
    jsonrpc: "2.0",
    error: { code: -32000 },
    id: null,
  });
  expect(ping).not.toHaveBeenCalled();
});

it("unauthenticated invalid objects still receive 401 and the discovery hint", async () => {
  resolveIdentityMock.mockResolvedValue(undefined);
  const res = await post("{}");
  expect(res.status).toBe(401);
  expect(res.authenticate).toBe(
    'Bearer resource_metadata="https://beancount.io/.well-known/oauth-protected-resource", scope="openid offline_access ledger.read ledger.write ledger.admin"',
  );
  expect(JSON.parse(res.text)).toEqual({ error: "unauthorized" });
  expect(factory).not.toHaveBeenCalled();
});

it("an empty batch is an Invalid Request, not an accepted notification (w23-routine/213)", async () => {
  const res = await post("[]");
  expect(res.status).toBe(400);
  expect(res.contentType).toContain("application/json");
  expect(JSON.parse(res.text)).toMatchObject({
    jsonrpc: "2.0",
    error: { code: -32600 },
    id: null,
  });
  expect(factory).not.toHaveBeenCalled();
  expect(ping).not.toHaveBeenCalled();
  expect(initialized).not.toHaveBeenCalled();
});

it("an invalid batch member refuses the entire batch before dispatch", async () => {
  const res = await post(
    JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "ping" }, {}]),
  );
  expect(res.status).toBe(400);
  expect(res.contentType).toContain("application/json");
  expect(JSON.parse(res.text)).toMatchObject({
    jsonrpc: "2.0",
    error: { code: -32600 },
    id: null,
  });
  expect(factory).not.toHaveBeenCalled();
  expect(ping).not.toHaveBeenCalled();
});

it("invalid envelope classification still precedes protocol validation", async () => {
  const res = await post("{}", { "mcp-protocol-version": "1900-01-01" });
  expect(res.status).toBe(400);
  expect(JSON.parse(res.text)).toMatchObject({
    jsonrpc: "2.0",
    error: { code: -32600 },
    id: null,
  });
  expect(factory).not.toHaveBeenCalled();
});

import "reflect-metadata";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";
import Koa from "koa";
import Router from "@koa/router";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { setMcpRoute, MCP_ENDPOINT_PATH } from "../mcp-route";
import { bodyParserMiddleware } from "@/server/middleware/body-parser-middleware";
import type { AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";

/** What signing in waits for, ahead of the transport. */
let signIn: Promise<unknown> = Promise.resolve();
jest.mock("@/server/api/identity", () => ({
  ...jest.requireActual("@/server/api/identity"),
  resolveIdentity: async () => {
    await signIn;
    return {
      userId: "usr_1",
      method: "apikey",
      scopes: new Set(["ledger.read"]),
    };
  },
}));

const config = {
  api: { scopeEnforcement: "shadow" },
  oauth: { issuer: "https://beancount.io" },
} as AppConfig;
const layers = { database: {}, services: {}, workflows: {} } as AppLayers;

const FILE = Array.from(
  { length: 20_000 },
  (_, i) => `2026-01-01 * "Shop ${i}" "order"`,
).join("\n");

/** What the tool waits for after it has reported progress. */
let resume: Promise<unknown>;
/** Settles when the server that answered the last request is closed. */
let closed: Promise<void>;
let onBuilt = () => {};

function buildServer(): McpServer {
  const server = new McpServer({ name: "gzip-test", version: "1" });
  server.registerTool("readFile", { description: "large" }, async () => ({
    content: [{ type: "text", text: FILE }],
  }));
  server.registerTool("slow", { description: "slow" }, async (extra) => {
    await extra.sendNotification({
      method: "notifications/progress",
      params: { progressToken: extra._meta?.progressToken ?? 0, progress: 1 },
    });
    await resume;
    return { content: [{ type: "text", text: "done" }] };
  });
  closed = new Promise((resolve) => {
    server.server.onclose = resolve;
  });
  onBuilt();
  return server;
}

let server: http.Server;
let url: string;

beforeAll(async () => {
  const app = new Koa();
  const router = new Router();
  app.use(bodyParserMiddleware());
  setMcpRoute(router, layers, config, buildServer);
  app.use(router.routes());
  server = http.createServer(app.callback());
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${MCP_ENDPOINT_PATH}`;
});

afterAll(() => new Promise((r) => server.close(r)));

/** One POST, answered with the bytes that crossed the wire. */
function post(message: object, headers: http.OutgoingHttpHeaders = {}) {
  return new Promise<{ response: http.IncomingMessage; wire: Buffer }>(
    (resolve, reject) => {
      const request = http.request(url, {
        method: "POST",
        agent: false,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "accept-encoding": "gzip, deflate, br",
          ...headers,
        },
      });
      request.on("error", reject);
      request.on("response", (response) => {
        response
          .toArray()
          .then((parts) => resolve({ response, wire: Buffer.concat(parts) }))
          .catch(reject);
      });
      request.end(JSON.stringify({ jsonrpc: "2.0", ...message }));
    },
  );
}

const call = (name: string) => ({
  id: 1,
  method: "tools/call",
  params: { name, arguments: {} },
});

describe("MCP answers", () => {
  it("are gzipped for a client that accepts it, and plain for one that does not", async () => {
    const zipped = await post(call("readFile"));
    expect(zipped.response.headers).toMatchObject({
      "content-encoding": "gzip",
      "content-type": "text/event-stream",
      vary: "Accept-Encoding",
    });

    const plain = await post(call("readFile"), {
      "accept-encoding": "identity",
    });
    expect(plain.response.headers["content-encoding"]).toBeUndefined();
    expect(plain.response.headers.vary).toBe("Accept-Encoding");

    expect(plain.wire.length).toBeGreaterThan(FILE.length);
    expect(zipped.wire.length).toBeLessThan(plain.wire.length / 4);
    expect(gunzipSync(zipped.wire).equals(plain.wire)).toBe(true);
  });

  // The tool finishes only after the client has its progress, so an event that
  // is held back in the compressor never lets the call end.
  it("reach the client event by event", async () => {
    let release = () => {};
    resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    const encodings: (string | null)[] = [];
    const client = new Client({ name: "gzip-test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        fetch: async (input, init) => {
          const response = await fetch(input, init);
          encodings.push(response.headers.get("content-encoding"));
          return response;
        },
      }),
    );
    const result = await client.callTool(
      { name: "slow", arguments: {} },
      undefined,
      { onprogress: release, timeout: 4000 },
    );
    await client.close();
    expect(result.content).toEqual([{ type: "text", text: "done" }]);
    expect(encodings.at(-1)).toBe("gzip");
  });

  it("that carry no event are left as they are", async () => {
    const accepted = await post({ method: "notifications/initialized" });
    expect(accepted.response.statusCode).toBe(202);
    expect(accepted.response.headers["content-encoding"]).toBeUndefined();
    expect(accepted.wire).toHaveLength(0);

    const refused = await post(call("readFile"), {
      accept: "application/json",
    });
    expect(refused.response.statusCode).toBe(406);
    expect(refused.response.headers["content-encoding"]).toBeUndefined();
    expect(JSON.parse(refused.wire.toString())).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32000 },
    });
  });

  // The server of a request is closed only once its answer has ended.
  it.each(["before its answer starts", "while its tool runs"])(
    "whose client hangs up %s do not keep the request's server open",
    async (when) => {
      let authenticated = () => {};
      const early = when === "before its answer starts";
      if (early) signIn = new Promise<void>((done) => (authenticated = done));
      resume = new Promise(() => {});
      const built = new Promise<void>((resolve) => (onBuilt = resolve));
      const request = http.request(url, {
        method: "POST",
        agent: false,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "accept-encoding": "gzip",
        },
      });
      request.on("error", () => {});
      const arrived = new Promise<http.ServerResponse>((resolve) =>
        server.once("request", (_req, res) => resolve(res)),
      );
      request.end(JSON.stringify({ jsonrpc: "2.0", ...call("slow") }));
      const res = await arrived;
      const gone = new Promise((resolve) => res.once("close", resolve));
      if (!early)
        await new Promise((resolve) => request.once("response", resolve));
      request.destroy();
      await gone;
      authenticated();
      await built;
      await closed;
    },
  );
});

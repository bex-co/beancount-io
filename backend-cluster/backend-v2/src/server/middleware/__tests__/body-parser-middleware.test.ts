import http from "node:http";
import { brotliCompressSync, gzipSync } from "node:zlib";
import Koa from "koa";
import Router from "@koa/router";
import { bodyParserMiddleware } from "../body-parser-middleware";
import { MCP_ENDPOINT_PATH } from "@/features/ai-agent/api/mcp-route";

/**
 * w5/048. A body the parser cannot read never reaches the MCP route, so the
 * refusal has to speak JSON-RPC from here. Asserted against a real socket:
 * the defect was the response's content type and body, which a fabricated ctx
 * would not show.
 */
describe("bodyParserMiddleware", () => {
  let server: http.Server;
  let base: string;
  const reached = jest.fn();

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    app.use(bodyParserMiddleware());
    const echo: Router.Middleware = (ctx) => {
      reached(ctx.path);
      ctx.body = { received: ctx.request.body ?? null };
    };
    router.post(MCP_ENDPOINT_PATH, echo);
    router.post("/api-gateway", echo);
    router.post("/api-gateway/v1/echo", echo);
    router.post("/api-gateway/oauth/token", echo);
    router.post("/api-gateway/oauth/raw", async (ctx) => {
      reached(ctx.path);
      const chunks: Buffer[] = [];
      for await (const chunk of ctx.req) chunks.push(Buffer.from(chunk));
      ctx.body = {
        received: ctx.request.body ?? null,
        raw: Buffer.concat(chunks).toString("utf8"),
      };
    });
    router.post("/api-gateway/oauth/interaction/abc", echo);
    app.use(router.routes());
    server = http.createServer(app.callback());
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  beforeEach(() => reached.mockClear());

  const post = (path: string, body: string, contentType = "application/json") =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": contentType },
      body,
      signal: AbortSignal.timeout(5000),
    });

  // An oversized Content-Length is refused before the upload finishes, which
  // can race the client's pending writes. Chunked requests exercise the byte
  // limit while allowing the client to read the actual HTTP refusal.
  const postOversized = (path: string, body: string) =>
    new Promise<{
      status: number | undefined;
      contentType: string | undefined;
      body: string;
    }>((resolve, reject) => {
      const request = http.request(
        `${base}${path}`,
        {
          method: "POST",
          agent: false,
          headers: {
            "content-type": "application/json",
            "transfer-encoding": "chunked",
          },
          signal: AbortSignal.timeout(5000),
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("error", reject);
          response.on("end", () =>
            resolve({
              status: response.statusCode,
              contentType: response.headers["content-type"],
              body: Buffer.concat(chunks).toString("utf8"),
            }),
          );
        },
      );
      request.on("error", reject);
      request.end(body);
    });

  it.each([
    ["exact path", MCP_ENDPOINT_PATH],
    ["trailing slash", `${MCP_ENDPOINT_PATH}/`],
    ["uppercase path", "/api-gateway/MCP"],
    ["uppercase path with trailing slash", "/API-GATEWAY/MCP/"],
  ])(
    "answers unreadable bodies on the MCP endpoint (%s) as JSON-RPC errors",
    async (_variant, path) => {
      for (const [body, code] of [
        ["5", -32600],
        ["42", -32600],
        ['"hello"', -32600],
        ["{oops", -32700],
        ["   ", -32700],
      ] as const) {
        const response = await post(path, body);
        expect(response.status).toBe(400);
        expect(response.headers.get("content-type")).toMatch(
          /application\/json/,
        );
        expect(await response.json()).toEqual({
          jsonrpc: "2.0",
          error: { code, message: expect.any(String) },
          id: null,
        });
      }
      expect(reached).not.toHaveBeenCalled();
    },
  );

  // w31-routine/663: the parser refuses a `__proto__` key anywhere in a body.
  // MCP called that body not a request and dropped its id; REST and GraphQL
  // led with "is not a JSON object".
  describe("a body holding a __proto__ key", () => {
    const protoMessage = expect.stringContaining('"__proto__" key');
    const request = (id: unknown, meta: string) =>
      `{"jsonrpc":"2.0","id":${JSON.stringify(id)},"method":"tools/list","params":{"_meta":${meta}}}`;

    it.each([
      ["a number id", 7, '{"__proto__":{}}'],
      ["a string id", "req-1", '{"__proto__":{}}'],
      ["an escaped key", 7, '{"\\u005f\\u005fproto\\u005f\\u005f":"x"}'],
    ])("names the key on MCP and answers %s", async (_label, id, meta) => {
      const response = await post(MCP_ENDPOINT_PATH, request(id, meta));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        jsonrpc: "2.0",
        error: { code: -32600, message: protoMessage },
        id,
      });
      expect(reached).not.toHaveBeenCalled();
    });

    it("answers id null on MCP when the body is a batch or its id is not one", async () => {
      for (const body of [
        `[${request(7, '{"__proto__":{}}')}]`,
        request(null, '{"__proto__":{}}'),
        request({ n: 7 }, '{"__proto__":{}}'),
      ]) {
        const response = await post(MCP_ENDPOINT_PATH, body);
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({
          jsonrpc: "2.0",
          error: { code: -32600, message: protoMessage },
          id: null,
        });
      }
    });

    it("still says a parsed body that is not a request is not one, with id null", async () => {
      const response = await post(MCP_ENDPOINT_PATH, "1");
      expect(await response.json()).toEqual({
        jsonrpc: "2.0",
        error: {
          code: -32600,
          message:
            "Invalid Request: the body must be a JSON-RPC request object",
        },
        id: null,
      });
    });

    it("passes a constructor key through to the route", async () => {
      const body = request(7, '{"constructor":{"prototype":{}}}');
      const response = await post(MCP_ENDPOINT_PATH, body);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: JSON.parse(body) });
    });

    it("names the key on REST without calling the body not a JSON object", async () => {
      const response = await post(
        "/api-gateway/v1/echo",
        '{"entries":[{"meta":{"__proto__":"x"}}]}',
      );
      expect(response.status).toBe(400);
      const { error } = await response.json();
      expect(error).toEqual({
        code: "VALIDATION_FAILED",
        message: protoMessage,
      });
      expect(error.message).not.toContain("not a JSON object");
      expect(reached).not.toHaveBeenCalled();
    });

    it("names the key on GraphQL without calling the body not a JSON object", async () => {
      const response = await post(
        "/api-gateway",
        '{"query":"{ __typename }","variables":{"__proto__":{}}}',
      );
      expect(response.status).toBe(400);
      const { errors } = await response.json();
      expect(errors).toEqual([
        { message: protoMessage, extensions: { code: "BAD_REQUEST" } },
      ]);
      expect(errors[0].message).not.toContain("not a JSON object");
      expect(reached).not.toHaveBeenCalled();
    });
  });

  it.each([MCP_ENDPOINT_PATH, `${MCP_ENDPOINT_PATH}/`, "/api-gateway/MCP"])(
    "answers an oversized MCP body on %s as a JSON-RPC error with the parser's status",
    async (path) => {
      const response = await postOversized(
        path,
        JSON.stringify({ pad: "x".repeat(2 * 1024 * 1024 + 1) }),
      );
      expect(response.status).toBe(413);
      expect(response.contentType).toMatch(/application\/json/);
      // w23-routine/073: it said "could not be read as a JSON-RPC request".
      expect(JSON.parse(response.body)).toEqual({
        jsonrpc: "2.0",
        error: {
          code: -32600,
          message:
            "Invalid Request: the body exceeds the 2 MiB limit (including JSON escaping and the envelope); split large batches into separate requests",
        },
        id: null,
      });
      expect(reached).not.toHaveBeenCalled();
    },
  );

  it("admits the JSON envelope for an exactly 1 MiB base64 GraphQL file upload", async () => {
    const bytes = Buffer.alloc(1024 * 1024, "a");
    const request = {
      operationName: "CreateLedgerFile",
      query:
        "mutation CreateLedgerFile($ledgerId: String!, $path: String!, $content: String!, $message: String!) { createLedgerFile(ledgerId: $ledgerId, path: $path, content: $content, message: $message) { path sha } }",
      variables: {
        ledgerId: "synthetic/upload",
        path: "at-limit.bin",
        content: bytes.toString("base64"),
        message: "Upload synthetic at-limit file",
      },
    };
    expect(request.variables.content.length).toBe(1398104);
    const response = await post("/api-gateway", JSON.stringify(request));
    expect(response.status).toBe(200);
    const received = (await response.json()).received;
    expect(received).toEqual(request);
    // Buffer#equals, not toEqual: Jest's deep equality walks the 1 MiB byte by
    // byte and holds the event loop for seconds on a slow runner. undici's
    // keep-alive timers stand still meanwhile, so the next test reused fetch's
    // pooled socket just as the server timed it out: `read ECONNRESET`.
    const decoded = Buffer.from(received.variables.content, "base64");
    expect(decoded.length).toBe(bytes.length);
    expect(decoded.equals(bytes)).toBe(true);
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it("retains a bounded 2 MiB JSON refusal outside MCP", async () => {
    const response = await postOversized(
      "/api-gateway",
      JSON.stringify({
        variables: { content: "x".repeat(2 * 1024 * 1024 + 1) },
      }),
    );
    expect(response.status).toBe(413);
    expect(response.body).not.toContain("jsonrpc");
    expect(reached).not.toHaveBeenCalled();
  });

  it("keeps the 56 KiB form limit independent of the larger JSON allowance", async () => {
    const form = `value=${"x".repeat(56 * 1024 - 6)}`;
    const accepted = await post(
      "/api-gateway/v1/echo",
      form,
      "application/x-www-form-urlencoded",
    );
    expect(accepted.status).toBe(200);
    expect((await accepted.json()).received).toEqual({ value: form.slice(6) });
    const oversized = await post(
      "/api-gateway/v1/echo",
      `${form}x`,
      "application/x-www-form-urlencoded",
    );
    expect(oversized.status).toBe(413);
    await oversized.text();
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it("leaves the OIDC core request stream intact for its own body parser", async () => {
    const raw = "not JSON: the OIDC provider must receive these exact bytes";
    const response = await post("/api-gateway/oauth/raw", raw);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: null, raw });
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it.each([MCP_ENDPOINT_PATH, `${MCP_ENDPOINT_PATH}/`, "/api-gateway/MCP"])(
    "parses a well-formed MCP body on %s and hands it to the route",
    async (path) => {
      const request = { jsonrpc: "2.0", method: "ping", id: 1 };
      const response = await post(path, JSON.stringify(request));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: request });
    },
  );

  it.each([
    "/api-gateway/v1/echo",
    "/api-gateway/mcp/archive/alice/main/main.zip",
    "/api-gateway/mcp//",
  ])(
    "does not wrap a malformed body on non-MCP path %s as JSON-RPC",
    async (path) => {
      const response = await post(path, "{oops");
      expect(response.status).toBe(400);
      expect(await response.text()).not.toContain("jsonrpc");
      expect(reached).not.toHaveBeenCalled();
    },
  );

  it("does not match double trailing slashes on the MCP route or its body refusal", async () => {
    const valid = await post(
      "/api-gateway/mcp//",
      JSON.stringify({ jsonrpc: "2.0", method: "ping", id: 1 }),
    );
    expect(valid.status).toBe(404);
    expect(reached).not.toHaveBeenCalled();

    const malformed = await post("/api-gateway/mcp//", "{oops");
    expect(malformed.status).toBe(400);
    expect(await malformed.text()).not.toContain("jsonrpc");
    expect(reached).not.toHaveBeenCalled();
  });

  it("answers malformed bodies on uppercase GraphQL and REST v1 paths in their JSON envelopes", async () => {
    for (const path of ["/API-GATEWAY", "/API-GATEWAY/"]) {
      const gql = await post(path, "{oops");
      expect(gql.status).toBe(400);
      expect(gql.headers.get("content-type")).toMatch(/application\/json/);
      expect(await gql.json()).toEqual({
        errors: [
          {
            message: expect.stringContaining(
              "The request body is not a JSON object",
            ),
            extensions: { code: "BAD_REQUEST" },
          },
        ],
      });
    }

    const v1 = await post("/api-gateway/V1/echo", "{oops");
    expect(v1.status).toBe(400);
    expect(v1.headers.get("content-type")).toMatch(/application\/json/);
    expect(await v1.json()).toEqual({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: expect.stringContaining(
          "The request body is not a JSON object",
        ),
      },
    });
    expect(reached).not.toHaveBeenCalled();
  });

  const postEncoded = (path: string, body: Buffer, encoding: string) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-encoding": encoding,
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(5000),
    });

  // CVE-2026-111497: a Brotli body reached zlib's decoder before any auth.
  describe("Brotli-encoded bodies", () => {
    const brotli = brotliCompressSync(Buffer.from('{"a":1}'));

    it.each([
      ["a REST route", "/api-gateway/v1/echo", "br"],
      ["the GraphQL route", "/api-gateway", "BR"],
      ["an encoding list naming br", "/api-gateway/v1/echo", "gzip, br"],
      ["an oidc-provider core route", "/api-gateway/oauth/raw", "br"],
    ])("refuses one on %s with 415", async (_label, path, encoding) => {
      const response = await postEncoded(path, brotli, encoding);
      expect(response.status).toBe(415);
      expect(await response.text()).toContain("Brotli");
      expect(reached).not.toHaveBeenCalled();
    });

    it.each([MCP_ENDPOINT_PATH, `${MCP_ENDPOINT_PATH}/`, "/api-gateway/MCP"])(
      "refuses one on the MCP endpoint (%s) as a JSON-RPC error",
      async (path) => {
        const response = await postEncoded(path, brotli, "br");
        expect(response.status).toBe(415);
        expect(response.headers.get("content-type")).toMatch(
          /application\/json/,
        );
        expect(await response.json()).toMatchObject({
          jsonrpc: "2.0",
          error: { code: -32600 },
          id: null,
        });
        expect(reached).not.toHaveBeenCalled();
      },
    );

    it("still parses a gzip body", async () => {
      const response = await postEncoded(
        "/api-gateway/v1/echo",
        gzipSync(Buffer.from('{"a":1}')),
        "gzip",
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: { a: 1 } });
    });
  });

  it("skips oidc-provider's core routes but still parses interaction routes (case-insensitively)", async () => {
    for (const path of [
      "/api-gateway/oauth/token",
      "/api-gateway/OAUTH/token",
    ]) {
      const core = await post(path, '{"a":1}');
      expect(await core.json()).toEqual({ received: null });
    }
    for (const path of [
      "/api-gateway/oauth/interaction/abc",
      "/api-gateway/oauth/INTERACTION/abc",
    ]) {
      const interaction = await post(path, '{"a":1}');
      expect(await interaction.json()).toEqual({ received: { a: 1 } });
    }
  });
});

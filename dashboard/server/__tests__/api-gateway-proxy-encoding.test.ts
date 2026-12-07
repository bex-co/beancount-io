// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  brotliCompressSync,
  deflateSync,
  gzipSync,
  zstdCompressSync,
} from "node:zlib";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { H3 } from "nitro/h3";
import apiGatewayProxy from "../api-gateway-proxy";

// The proxy end to end: real h3, the server's real fetch, a real upstream.
// The browser's Accept-Encoding names what the browser decodes, but the
// upstream's response is decoded by the server's fetch, and h3 then drops
// Content-Encoding. An encoding the browser accepts and that fetch cannot decode
// (zstd on Node 22) reached the browser as raw bytes labelled as JSON.

// What a compressing reverse proxy in front of the API may support, in its
// order of preference: zstd first, as Caddy's `encode` does by default.
const ENCODERS: Record<string, (body: Buffer) => Buffer> = {
  zstd: zstdCompressSync,
  br: brotliCompressSync,
  gzip: gzipSync,
  deflate: deflateSync,
};

const payload = {
  data: {
    entries: Array.from({ length: 200 }, (_, i) => ({
      id: `entry-${i}`,
      narration: "Groceries at the corner shop",
    })),
  },
};

let supported: string[] = [];
let upstream: Server;
let upstreamUrl = "";

beforeAll(async () => {
  upstream = createServer((req, res) => {
    const offered = String(req.headers["accept-encoding"] ?? "")
      .split(",")
      .map((coding) => coding.split(";")[0].trim().toLowerCase());
    const encoding = supported.find((coding) => offered.includes(coding));
    const body = Buffer.from(JSON.stringify(payload));
    res.writeHead(200, {
      "content-type": "application/json",
      ...(encoding ? { "content-encoding": encoding } : {}),
    });
    res.end(encoding ? ENCODERS[encoding](body) : body);
  });
  await new Promise<void>((resolve) =>
    upstream.listen(0, "127.0.0.1", resolve),
  );
  upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => upstream.close(() => resolve())));

afterEach(() => vi.unstubAllEnvs());

function dashboard() {
  vi.stubEnv("API_PROXY_URL", upstreamUrl);
  return new H3().use(apiGatewayProxy);
}

describe("api gateway proxy, response encoding", () => {
  it("serves a body Chromium can parse when the upstream prefers zstd", async () => {
    supported = ["zstd", "br", "gzip"];
    const response = await dashboard().fetch(
      new Request("https://dashboard.example.com/api-gateway/", {
        method: "POST",
        headers: {
          // What Chromium sends.
          "accept-encoding": "gzip, deflate, br, zstd",
          "content-type": "application/json",
        },
        body: JSON.stringify({ query: "{ entries { id } }" }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(payload);
  });

  it.each([
    ["gzip, deflate, br, zstd", ["zstd"]],
    ["gzip, deflate, br, zstd", ["br"]],
    ["gzip, deflate, br, zstd", ["gzip"]],
    ["gzip, deflate, br, zstd", []],
    ["gzip, deflate, br", ["zstd", "br", "gzip"]],
    ["identity", ["zstd", "br", "gzip"]],
    [null, ["zstd", "br", "gzip"]],
  ])(
    "browser accepting %s, upstream compressing with %j: the body parses",
    async (acceptEncoding, upstreamEncodings) => {
      supported = upstreamEncodings;
      const headers = new Headers();
      if (acceptEncoding) headers.set("accept-encoding", acceptEncoding);
      const response = await dashboard().fetch(
        new Request("https://dashboard.example.com/.well-known/openid", {
          headers,
        }),
      );
      expect(await response.json()).toEqual(payload);
    },
  );
});

import http from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { gunzipSync, gzipSync } from "node:zlib";
import Koa from "koa";
import {
  compressionMiddleware,
  GZIP_MIN_BYTES,
} from "../compression-middleware";

const ORIGIN = "https://beancount.io";
const entries = Array.from({ length: 200 }, (_, id) => ({
  id,
  payee: "Corner Shop",
}));
const LARGE = JSON.stringify({ entries });

interface Answer {
  headers: http.IncomingHttpHeaders;
  /** The body as it crossed the wire, still compressed. */
  wire: Buffer;
}

// Over a real socket, because Koa decides the body's bytes and headers after
// the middleware has run.
describe("compressionMiddleware", () => {
  let server: http.Server;
  let respond: (ctx: Koa.Context) => void;

  beforeAll(async () => {
    const app = new Koa();
    app.use(
      compressionMiddleware({
        dashboard: { url: ORIGIN },
        gitea: { hostname: "git.beancount.io" },
      }),
    );
    app.use((ctx) => respond(ctx));
    server = http.createServer(app.callback());
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  });

  afterAll(() => new Promise((r) => server.close(r)));

  const open = (headers: http.OutgoingHttpHeaders, method = "GET") =>
    new Promise<http.IncomingMessage>((resolve, reject) => {
      const { port } = server.address() as AddressInfo;
      http
        .request({ host: "127.0.0.1", port, method, headers, agent: false })
        .on("response", resolve)
        .on("error", reject)
        .end();
    });

  async function ask(
    headers: http.OutgoingHttpHeaders = { "accept-encoding": "gzip, br" },
    method?: string,
  ): Promise<Answer> {
    const response = await open(headers, method);
    const wire = Buffer.concat(await response.toArray());
    return { headers: response.headers, wire };
  }

  function expectPlain({ headers, wire }: Answer, body: string | Buffer) {
    expect(headers["content-encoding"]).toBeUndefined();
    expect(wire.equals(Buffer.from(body))).toBe(true);
  }

  it.each<[string, string, string, (ctx: Koa.Context) => void]>([
    [
      "an object",
      "application/json; charset=utf-8",
      LARGE,
      (ctx) => (ctx.body = { entries }),
    ],
    [
      "an array",
      "application/json; charset=utf-8",
      JSON.stringify(entries),
      (ctx) => (ctx.body = entries),
    ],
    [
      // As Apollo answers.
      "a JSON string",
      "application/graphql-response+json; charset=utf-8",
      LARGE,
      (ctx) => {
        ctx.type = "application/graphql-response+json; charset=utf-8";
        ctx.body = LARGE;
      },
    ],
    [
      "text in a buffer",
      "text/plain; charset=utf-8",
      LARGE,
      (ctx) => {
        ctx.type = "text/plain";
        ctx.body = Buffer.from(LARGE);
      },
    ],
  ])("gzips %s", async (_case, type, text, answer) => {
    respond = answer;
    const { headers, wire } = await ask();
    expect(headers).toMatchObject({
      "content-encoding": "gzip",
      "content-type": type,
      "content-length": String(wire.length),
      vary: "Accept-Encoding",
    });
    expect(wire.length).toBeLessThan(text.length / 4);
    expect(gunzipSync(wire).toString()).toBe(text);
  });

  it("answers HEAD with the headers of GET", async () => {
    respond = (ctx) => (ctx.body = { entries });
    const get = await ask();
    const head = await ask({ "accept-encoding": "gzip" }, "HEAD");
    expect(head.wire).toHaveLength(0);
    for (const name of ["content-encoding", "content-length", "vary"])
      expect(head.headers[name]).toBe(get.headers[name]);
  });

  it.each([
    ["no Accept-Encoding", {}],
    ["gzip refused", { "accept-encoding": "gzip;q=0, identity" }],
    ["only other encodings", { "accept-encoding": "br, zstd" }],
  ])("sends plain bytes for %s, and says they vary", async (_case, headers) => {
    respond = (ctx) => (ctx.body = { entries });
    const answer = await ask(headers);
    expectPlain(answer, LARGE);
    expect(answer.headers.vary).toBe("Accept-Encoding");
  });

  // BREACH: only a page of another site can make a browser ask repeatedly for
  // an answer with the user's cookie.
  it.each([
    ["a page of another site", false, { "sec-fetch-site": "cross-site" }],
    ["another site's origin", false, { origin: "https://evil.example" }],
    ["the dashboard", true, { "sec-fetch-site": "same-origin" }],
    ["a dashboard on a sibling host", true, { origin: ORIGIN }],
  ])("a request from %s: gzip is %s", async (_case, compressed, headers) => {
    respond = (ctx) => (ctx.body = { entries });
    const answer = await ask({ "accept-encoding": "gzip", ...headers });
    if (compressed) expect(answer.headers["content-encoding"]).toBe("gzip");
    else expectPlain(answer, LARGE);
  });

  it("starts at the size that no longer fits one packet", async () => {
    respond = (ctx) => (ctx.body = "a".repeat(GZIP_MIN_BYTES - 1));
    expectPlain(await ask(), "a".repeat(GZIP_MIN_BYTES - 1));
    respond = (ctx) => (ctx.body = "a".repeat(GZIP_MIN_BYTES));
    expect((await ask()).headers["content-encoding"]).toBe("gzip");
  });

  it("leaves an archive, a stream and an encoded body as they are", async () => {
    const zip = Buffer.alloc(4096, "PK");
    respond = (ctx) => {
      ctx.type = "application/zip";
      ctx.body = zip;
    };
    expectPlain(await ask(), zip);

    respond = (ctx) => {
      ctx.type = "application/json";
      ctx.body = Readable.from([LARGE]);
    };
    expectPlain(await ask(), LARGE);

    respond = (ctx) => {
      ctx.type = "application/json";
      ctx.set("Content-Encoding", "gzip");
      // Not shrunk, so that only the header can tell.
      ctx.body = gzipSync(LARGE, { level: 0 });
    };
    expect(gunzipSync((await ask()).wire).toString()).toBe(LARGE);
  });

  it("keeps an empty answer empty", async () => {
    respond = (ctx) => (ctx.status = 204);
    const { headers, wire } = await ask();
    expect(wire).toHaveLength(0);
    expect(headers["content-encoding"]).toBeUndefined();
  });

  // Ask writes its events to `ctx.res` itself. The stream ends only after its
  // first event has arrived, so one that is held back never ends.
  it("does not hold back a live stream", async () => {
    let finish = () => {};
    respond = (ctx) => {
      ctx.respond = false;
      ctx.res.writeHead(200, { "Content-Type": "text/event-stream" });
      ctx.res.write("data: first\n\n");
      finish = () => ctx.res.end("data: last\n\n");
    };
    const response = await open({ "accept-encoding": "gzip" });
    expect(response.headers["content-encoding"]).toBeUndefined();
    const received: string[] = [];
    for await (const chunk of response) {
      received.push(String(chunk));
      finish();
    }
    expect(received).toEqual(["data: first\n\n", "data: last\n\n"]);
  });
});

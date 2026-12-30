import http from "node:http";
import type { AddressInfo } from "node:net";
import Koa from "koa";
import { bodyParserMiddleware } from "../body-parser-middleware";
import { corsMiddleware } from "../cors-middleware";
import { nosniffMiddleware } from "../nosniff-middleware";

const ORIGIN = "https://beancount.io";

// The order start-server.ts uses, over a real socket: which headers an error
// keeps is decided by Koa's own handler, which a fabricated ctx would not run.
describe("nosniffMiddleware", () => {
  let server: http.Server;
  let base: string;
  let thrown: unknown;
  const reported = jest.fn();

  beforeAll(async () => {
    const app = new Koa();
    app.on("error", reported);
    app.use(nosniffMiddleware);
    app.use(bodyParserMiddleware());
    app.use(
      corsMiddleware({
        dashboard: { url: ORIGIN },
        gitea: { hostname: "git.beancount.io" },
      }),
    );
    app.use((ctx) => {
      if (ctx.path === "/ok") ctx.body = "ok";
      if (ctx.path === "/redirect") {
        ctx.set("Cache-Control", "no-store");
        ctx.set("Set-Cookie", ["a=1", "b=2"]);
        ctx.redirect("/ok");
      }
      if (ctx.path === "/throw") throw thrown;
      if (ctx.path === "/not-found") ctx.throw(404);
    });
    server = http.createServer(app.callback());
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise((r) => server.close(r)));

  beforeEach(() => reported.mockClear());

  const send = (path: string, init: RequestInit = {}) =>
    fetch(base + path, {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
      ...init,
      headers: { origin: ORIGIN, ...init.headers },
    });

  const sendThrowing = (error: unknown) => {
    thrown = error;
    return send("/throw");
  };

  it.each<[string, string, number, string, RequestInit]>([
    ["a 200", "/ok", 200, "ok", {}],
    ["a redirect", "/redirect", 302, "Redirecting to /ok.", {}],
    ["an unmatched path", "/none", 404, "Not Found", {}],
    ["ctx.throw(404)", "/not-found", 404, "Not Found", {}],
    [
      "a malformed JSON body",
      "/ok",
      400,
      "Bad Request",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      },
    ],
  ])("marks %s", async (_case, path, status, body, init) => {
    const response = await send(path, init);
    expect(response.status).toBe(status);
    expect(await response.text()).toBe(body);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("marks an unhandled error, which is reported as the same object", async () => {
    const error = new Error("bug");
    const response = await sendThrowing(error);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("Internal Server Error");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(reported.mock.calls[0][0]).toBe(error);
  });

  it("keeps the headers a response or an error already has", async () => {
    const redirect = await send("/redirect");
    expect(redirect.headers.get("Cache-Control")).toBe("no-store");
    expect(redirect.headers.getSetCookie()).toEqual(["a=1", "b=2"]);

    const error = Object.assign(new Error("slow down"), {
      status: 429,
      headers: { "Retry-After": "7", "x-content-type-options": "nosniff" },
    });
    const refused = await sendThrowing(error);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("Retry-After")).toBe("7");
    expect(refused.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
    // A second copy would read "nosniff, nosniff".
    expect(refused.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it.each<[string, unknown]>([
    ["a frozen error", Object.freeze(new Error("frozen"))],
    ["something that is not an error", "text"],
    ["nothing", undefined],
  ])("rethrows %s as it came", async (_case, value) => {
    await expect(
      nosniffMiddleware(
        { set: jest.fn() } as unknown as Koa.ParameterizedContext,
        () => Promise.reject(value),
      ),
    ).rejects.toBe(value);
  });
});

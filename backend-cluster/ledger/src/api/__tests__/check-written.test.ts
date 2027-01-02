import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setReportsHandler } from "@/api/reports";
import { restErrorMiddleware } from "@/server/error-middleware";

// w31-routine/797: a text append is checked as projected files, which do not
// say which entries are new. `written` does, and only those are judged for the
// lots they name: a file write sends none.
const calls: Record<string, unknown>[] = [];

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
}));

jest.mock("../service-context", () => ({
  ...jest.requireActual("../service-context"),
  servicesForRequest: () => ({
    data: {
      checkProjectedErrors: async (params: Record<string, unknown>) => {
        calls.push(params);
        return [];
      },
    },
  }),
}));

describe("POST /reports/{o}/{r}/check", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setReportsHandler(router);
    app.use(restErrorMiddleware());
    app.use(bodyParser());
    app.use(router.routes());
    server = http.createServer(app.callback());
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  beforeEach(() => {
    calls.length = 0;
  });

  const post = (body: unknown) =>
    fetch(`${url}/reports/alice/books/check`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const files = [{ path: "main.bean", content: "Zm9v" }];

  it("judges the entries on the written lines, and none without them", async () => {
    await post({ files, written: [{ path: "main.bean", line: 12 }] });
    await post({ files });
    expect(calls.map(({ written }) => written)).toEqual([
      [{ file: "main.bean", startLine: 11, lineCount: 1 }],
      undefined,
    ]);
  });

  it("refuses a line that is none", async () => {
    const response = await post({
      files,
      written: [{ path: "main.bean", line: 0 }],
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("written[0] must name a path"),
    });
    expect(calls).toEqual([]);
  });
});

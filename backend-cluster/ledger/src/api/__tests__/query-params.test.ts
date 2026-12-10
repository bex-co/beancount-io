import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setKeysHandler } from "@/api/keys";
import { restErrorMiddleware } from "@/server/error-middleware";
import { intQuery } from "@/api/query-params";
import { BadUserInputError } from "@/shared/errors";

// The Python service this one replaced typed these query params as integers
// (backend-cluster/idl/beancount-ledger.openapi.json: `page`, `limit`,
// `offset`, `uid` and friends are `{"type": "integer"}`), so FastAPI refused
// anything else with 422 and never coerced it. #322 fixed the same parseInt
// hazard — truncating fractions, reading prefixes — for path params; the
// query params shared it: `parseInt("3.5")` is 3, `parseInt("42abc")` is 42,
// and `parseInt("abc")` is NaN, which read as omitted. A fractional search
// `uid` even filtered as another owner.
describe("intQuery", () => {
  it.each([
    ["42", 42],
    ["0", 0],
    ["-3", -3],
    ["+5", 5],
    ["  7  ", 7],
  ])("reads %p as %p", (raw, expected) => {
    expect(intQuery(raw, "page")).toBe(expected);
  });

  it("reads the first of a repeated param", () => {
    expect(intQuery(["3", "4"], "page")).toBe(3);
  });

  it("reads an omitted param as omitted", () => {
    expect(intQuery(undefined, "page")).toBeUndefined();
  });

  it.each([["3.5"], ["42abc"], ["abc"], [""], ["0x10"], ["1e3"], ["--5"]])(
    "refuses %p instead of coercing it",
    (raw) => {
      expect(() => intQuery(raw, "page")).toThrow(BadUserInputError);
      expect(() => intQuery(raw, "page")).toThrow("page must be an integer");
    },
  );
});

const mockListKeys = jest.fn();

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => ({
    user: {
      userCurrentListKeys: mockListKeys,
    },
  }),
}));

describe("integer query params refuse non-integers over HTTP", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setKeysHandler(router);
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
    mockListKeys.mockReset();
    mockListKeys.mockResolvedValue({ data: [] });
  });

  it.each(["2abc", "3.5", "abc", "0x10"])(
    "refuses GET /keys?page=%s instead of coercing it",
    async (raw) => {
      const response = await fetch(`${url}/keys?page=${raw}`);
      expect(response.status).toBe(400);
      const body = (await response.json()) as { error?: string };
      expect(body.error).toContain("page must be an integer");
      expect(mockListKeys).not.toHaveBeenCalled();
    },
  );

  it("refuses GET /keys?limit=2.5 instead of flooring it to 2", async () => {
    const response = await fetch(`${url}/keys?limit=2.5`);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error?: string };
    expect(body.error).toContain("limit must be an integer");
    expect(mockListKeys).not.toHaveBeenCalled();
  });

  it("still pages with integers and defaults when omitted", async () => {
    const paged = await fetch(`${url}/keys?page=2&limit=10`);
    expect(paged.status).toBe(200);
    expect(mockListKeys).toHaveBeenCalledWith({ page: 2, limit: 10 });
    mockListKeys.mockClear();
    const plain = await fetch(`${url}/keys`);
    expect(plain.status).toBe(200);
    expect(mockListKeys).toHaveBeenCalledWith({
      page: undefined,
      limit: undefined,
    });
  });
});

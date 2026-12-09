import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import { setLegacyHandler } from "@/api/legacy";
import { restErrorMiddleware } from "@/server/error-middleware";
import type { DirectiveJson } from "@rustledger/wasm";

// `floatQuery` in `../legacy.ts` coerces what the OpenAPI contract types as
// `number` (`amount_min`, `amount_max`): `parseFloat` reads `10abc` as `10`
// and `abc` becomes `NaN`, silently treated as omitted. The retired Python
// service's FastAPI schema refused both shapes with 422, so `?amount_min=abc`
// answered an unfiltered journal with a 200 while the caller asked for a
// filter. The loaders below stand in for Gitea; the journal engine itself
// runs for real, so a valid filter observably filters.
jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => ({}),
}));

jest.mock("@/foundation/clients/build-cache", () => ({
  getCacheHelper: () => ({}),
}));

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return {
    ...actual,
    parseLedgerFiles: jest.fn(),
    failedBalanceDiffs: jest.fn(),
  };
});

import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { failedBalanceDiffs, parseLedgerFiles } from "@/foundation/rustledger";

const txn = (day: number, amount: string) =>
  ({
    type: "transaction",
    date: `2026-01-${String(day).padStart(2, "0")}`,
    flag: "*",
    narration: `Cafe ${day}`,
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: amount, currency: "USD" } },
      {
        account: "Assets:Cash",
        units: { number: `-${amount}`, currency: "USD" },
      },
    ],
  }) as DirectiveJson;

describe("legacy journal amount filters refuse non-numbers", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setLegacyHandler(router);
    app.use(restErrorMiddleware());
    app.use(router.routes());
    server = http.createServer(app.callback());
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    jest.clearAllMocks();
    (loadCachedFileMapForRepo as jest.Mock).mockResolvedValue({
      files: { "main.bean": "" },
      entryPoint: "main.bean",
      repoPaths: ["main.bean"],
    });
    (parseLedgerFiles as jest.Mock).mockResolvedValue({
      directives: [txn(1, "1"), txn(2, "10")],
      errors: [],
      options: {},
    });
    (failedBalanceDiffs as jest.Mock).mockReturnValue(new Map());
  });

  const get = async (
    query: string,
  ): Promise<{ status: number; error: string; count: number }> => {
    const response = await fetch(`${url}/legacy/journal/alice/main?${query}`);
    const body = (await response.json()) as {
      data?: unknown[];
      error?: string;
    };
    return {
      status: response.status,
      error: body.error ?? "",
      count: Array.isArray(body.data) ? body.data.length : -1,
    };
  };

  it.each(["amount_min=10abc", "amount_min=abc", "amount_max=5.5.5"])(
    "refuses %s instead of filtering at a coerced value or not at all",
    async (filter) => {
      const name = filter.slice(0, filter.indexOf("="));
      expect(await get(filter)).toEqual({
        status: 400,
        error: `${name} must be a number`,
        count: -1,
      });
    },
  );

  it.each(["first=2.5", "last=abc"])(
    "refuses %s instead of slicing at a coerced value",
    async (filter) => {
      const name = filter.slice(0, filter.indexOf("="));
      expect(await get(filter)).toEqual({
        status: 400,
        error: `${name} must be an integer`,
        count: -1,
      });
    },
  );

  it("still filters at valid bounds through the real engine", async () => {
    expect(await get("amount_min=5")).toMatchObject({
      status: 200,
      count: 1,
    });
    expect(await get("amount_max=5")).toMatchObject({
      status: 200,
      count: 1,
    });
    expect(await get("amount_min=0.5&amount_max=5")).toMatchObject({
      status: 200,
      count: 1,
    });
  });
});

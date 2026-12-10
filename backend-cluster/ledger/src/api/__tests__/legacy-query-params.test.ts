import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setLegacyHandler } from "@/api/legacy";
import { restErrorMiddleware } from "@/server/error-middleware";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import type { DirectiveJson } from "@rustledger/wasm";

// `amount_min`/`amount_max` are `number`-typed in the OpenAPI contract, so
// FastAPI refused anything else with 422. `floatQuery` shared intQuery's old
// parse-prefix coercion: `parseFloat("10abc")` is 10, which silently
// mist-filters the journal, and `parseFloat("abc")` is NaN, which read as
// omitted.
jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => ({}),
}));

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return { ...actual, parseLedgerFiles: jest.fn() };
});

import { parseLedgerFiles } from "@/foundation/rustledger";

const tx = (day: number, amount: string) =>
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

describe("legacy journal numeric params refuse non-numbers", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setLegacyHandler(router);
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
    jest.clearAllMocks();
    (loadCachedFileMapForRepo as jest.Mock).mockResolvedValue({
      files: { "main.bean": "" },
      entryPoint: "main.bean",
      repoPaths: ["main.bean"],
      managedPrices: [],
      managedPricePaths: [],
    });
    (parseLedgerFiles as jest.Mock).mockResolvedValue({
      directives: [tx(1, "10"), tx(2, "100")],
      errors: [],
      options: { title: "Books", operating_currencies: ["USD"] },
    });
  });

  it.each(["10abc", "abc", ""])(
    "refuses GET /legacy/journal/o/r?amount_min=%s instead of mist-filtering",
    async (raw) => {
      const response = await fetch(
        `${url}/legacy/journal/o/r?amount_min=${raw}`,
      );
      expect(response.status).toBe(400);
      const body = (await response.json()) as { error?: string };
      expect(body.error).toContain("amount_min must be a number");
    },
  );

  it("refuses amount_max=5x instead of mist-filtering", async () => {
    const response = await fetch(`${url}/legacy/journal/o/r?amount_max=5x`);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error?: string };
    expect(body.error).toContain("amount_max must be a number");
  });

  it("refuses first=2abc on the legacy route too", async () => {
    const response = await fetch(`${url}/legacy/journal/o/r?first=2abc`);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error?: string };
    expect(body.error).toContain("first must be an integer");
  });

  it("still filters with plain and decimal numbers", async () => {
    const response = await fetch(
      `${url}/legacy/journal/o/r?amount_min=50&amount_max=100.5`,
    );
    expect(response.status).toBe(200);
  });
});

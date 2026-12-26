import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import type { DirectiveJson } from "@rustledger/wasm";
import { setReportsHandler } from "@/api/reports";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import {
  markUnbookedDirective,
  parseLedgerFiles,
} from "@/foundation/rustledger";
import { restErrorMiddleware } from "@/server/error-middleware";

// `GET …/hierarchy` summed a sale the engine refused, beside statements that
// leave it out: with a pad sized without the sale, the account it asserts at
// 1,000.00 USD read 1,250.00 USD here.

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

const cash = (date: string, number: string): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "cash",
  tags: [],
  links: [],
  postings: [
    { account: "Assets:Cash", units: { number, currency: "USD" } },
    {
      account: "Equity:Opening",
      units: { number: `-${number}`, currency: "USD" },
    },
  ],
});

let server: http.Server;
let base: string;

beforeAll(async () => {
  const router = new Router();
  setReportsHandler(router);
  const app = new Koa();
  app.use(restErrorMiddleware()).use(router.routes());
  server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

it("leaves a transaction the engine could not book out of the account tree", async () => {
  const refused = cash("2026-11-05", "250.00");
  markUnbookedDirective(refused);
  (loadCachedFileMapForRepo as jest.Mock).mockResolvedValue({
    files: { "main.bean": "" },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
  });
  (parseLedgerFiles as jest.Mock).mockResolvedValue({
    directives: [cash("2026-01-02", "1000.00"), refused],
    options: { operating_currencies: [] },
    errors: [],
  });

  const response = await fetch(
    `${base}/reports/alice/books/hierarchy?account_name=Assets&conversion=units`,
    {
      headers: {
        authorization: `Basic ${Buffer.from("alice:synthetic-password").toString("base64")}`,
      },
    },
  );

  expect(await response.json()).toMatchObject({
    success: true,
    data: { balance_children: { USD: "1000.00" } },
  });
});

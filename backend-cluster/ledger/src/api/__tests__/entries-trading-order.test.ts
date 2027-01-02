import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import bodyParser from "koa-bodyparser";
import { setEntriesHandler } from "@/api/entries";
import {
  inTradingOrder,
  type AddedEntry,
} from "@/features/ledger/utils/trading-order";
import { bookedLedger } from "@/features/ledger/utils/__tests__/booked-ledger";
import { restErrorMiddleware } from "@/server/error-middleware";

// w31-routine/798: the bulk write appended a day trade as it came, newest
// first, so its sale opened a short that the purchase covered. What is under
// test is the handler: the text it checks, previews and commits, and which
// hash is whose. The engine is scripted (unit tests are WASM-free).
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const fromB64 = (text: string) => Buffer.from(text, "base64").toString("utf8");

const MAIN = "2026-01-01 open Assets:Broker\n";
const HELD = `${MAIN}
2026-08-04 * "old"
  Assets:Broker 10 ACME {10 USD, 2026-08-04}
`;
let main = MAIN;
const committed: string[] = [];

jest.mock("@/server/auth", () => ({
  authMiddleware: async (_ctx: unknown, next: () => Promise<void>) => next(),
  directiveLimitExempt: () => true,
  giteaClientForRequest: () => ({
    repos: {
      repoGetContents: async () => ({
        data: { content: b64(main), sha: "sha-main" },
      }),
      repoChangeFiles: async (
        _owner: string,
        _repo: string,
        body: { files: { content: string }[] },
      ) => {
        committed.push(fromB64(body.files[0]!.content));
        return { data: {} };
      },
    },
  }),
}));

jest.mock("@/core/ledger-limits", () => ({
  checkLedgerLimitsForFileChanges: async () => undefined,
}));

/** As Beancount does, refuse a posting that takes more than the lot has. */
function errorsOf(text: string) {
  let held = 0;
  return [...text.matchAll(/(\S+) ACME \{/gu)].flatMap(
    ({ 1: number, index }) => {
      const units = Number(number);
      const short = held * units < 0 && Math.abs(units) > Math.abs(held);
      if (!short) held += units;
      const lineno = text.slice(0, index).split("\n").length;
      return short
        ? [
            {
              message: `Not enough units: ${units} of ${held}`,
              source: { filename: "main.bean", lineno },
            },
          ]
        : [];
    },
  );
}

type Overlays = { overlays: { path: string; content: string }[] };

jest.mock("../service-context", () => ({
  ...jest.requireActual("../service-context"),
  servicesForRequest: () => ({
    data: {
      getFavaOptions: async () => ({ currency_column: 61, indent: 2 }),
      getErrors: async () => errorsOf(main),
      checkProjectedErrors: async ({ overlays }: Overlays) =>
        errorsOf(fromB64(overlays[0]!.content)),
      projectedSourceFiles: async () => ["main.bean"],
      tradingOrder: async ({
        overlays,
        added,
      }: Overlays & { added: AddedEntry[] }) =>
        inTradingOrder(added, undefined, async () =>
          bookedLedger(fromB64(overlays[0]!.content)),
        ),
      // The name of the entry that each range starts on.
      projectedEntryIds: async ({
        overlays,
        ranges,
      }: Overlays & { ranges: { startLine: number }[] }) => {
        const lines = fromB64(overlays[0]!.content).split("\n");
        return ranges.map(({ startLine }) => nameOf(lines[startLine]!));
      },
    },
  }),
}));

const nameOf = (line: string) => /\* "(.*)"/.exec(line)?.[1] ?? line;
const namesIn = (text: string) =>
  text
    .split("\n")
    .filter((line) => /^2026-09/.test(line))
    .map(nameOf);

const amount = (number: string, currency: string) => ({ number, currency });
const trade = (
  narration: string,
  units: string,
  cash: string,
  others: Record<string, unknown>[] = [],
  price?: string,
) => ({
  type: "transaction",
  item: {
    date: "2026-09-03",
    flag: "*",
    narration,
    postings: [
      {
        account: "Assets:Broker",
        units: amount(units, "ACME"),
        cost: amount("10", "USD"),
        ...(price && { price: amount(price, "USD") }),
      },
      { account: "Assets:Cash", units: amount(cash, "USD") },
      ...others,
    ],
  },
});
const sale = (units: string, cash: string) =>
  trade("sell", units, cash, [{ account: "Income:Gains" }], "12");
const purchase = (units: string, cash: string) => trade("buy", units, cash);

describe("a day trade sent to the bulk write newest first", () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    const app = new Koa();
    const router = new Router();
    setEntriesHandler(router);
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
    main = MAIN;
    committed.length = 0;
  });

  /** A preview of `entries`, then the write: what both put where. */
  const add = async (...entries: unknown[]) => {
    const post = async (extra: object) => {
      const response = await fetch(`${url}/entries/alice/books/bulk`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ entries, ...extra }),
      });
      const body = (await response.json()) as Record<string, any>;
      return { status: response.status, data: body.data, body };
    };
    const preview = await post({ dryRun: true, allowInvalid: true });
    expect(committed).toEqual([]);
    const write = await post({});
    return { preview: preview.data, write };
  };

  it.each([
    ["all of it", sale("-10", "120")],
    ["a part of it", sale("-5", "60")],
  ])("is written purchase first when it sells %s", async (_name, sell) => {
    const { preview, write } = await add(sell, purchase("10", "-100"));
    expect(preview.new_errors).toEqual([]);
    expect(namesIn(preview.preview[0].text)).toEqual(["buy", "sell"]);
    expect(write.status).toBe(200);
    expect(committed).toEqual([`${main}\n${preview.preview[0].text}`]);
    // Each hash stays with the entry it was sent for.
    expect(write.data.entry_hashes).toEqual(["sell", "buy"]);
  });

  it("is written as sent where the account holds the lot", async () => {
    main = HELD;
    const { preview, write } = await add(
      sale("-10", "120"),
      purchase("10", "-100"),
    );
    expect(namesIn(preview.preview[0].text)).toEqual(["sell", "buy"]);
    expect(write.status).toBe(200);
    expect(namesIn(committed[0]!)).toEqual(["sell", "buy"]);
  });

  it("is not refused for its order, where the ledger takes it as sent", async () => {
    const { preview, write } = await add(
      sale("-10", "120"),
      purchase("5", "-50"),
    );
    expect(preview.new_errors).toEqual([]);
    expect(write.status).toBe(200);
    expect(namesIn(committed[0]!)).toEqual(["sell", "buy"]);
    expect(write.data.entry_hashes).toEqual(["sell", "buy"]);
  });

  it("is refused by its place in the request, where no order books it", async () => {
    main = HELD.replace("10 ACME", "1 ACME");
    const { preview, write } = await add(
      sale("-20", "240"),
      purchase("10", "-100"),
    );
    // The preview names the line that its own text puts the sale on.
    const [error] = preview.new_errors;
    const text = `${main}\n${preview.preview[0].text}`.split("\n");
    expect(text[error.source.lineno - 1]).toContain("-20 ACME");
    expect(write.status).toBe(400);
    expect(write.body.details.detail).toBe(
      "Not enough units: -20 of 11 (in entry 0 being added to main.bean)",
    );
    expect(committed).toEqual([]);
  });
});

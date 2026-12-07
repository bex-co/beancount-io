import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * w31-routine/206: `-4 QARXT {} @@ 60 USD` across two 2-unit lots. Stock divides the
 * total by the posting's 4 units before booking, so both lots read
 * `@ 15 USD`; rustledger 0.24.0 divides it by each lot's 2 and reads
 * `@ 30 USD` on both, 120 USD of proceeds where 60 were received, so
 * `sellgains` refused the sale and `implicit_prices` drew a 30 USD price. The
 * engine is stubbed with what it books for the text it is given
 * (WASM-free); the live check is `scripts/split-total-prices.ts`.
 */
const queried: string[] = [];
const booked: string[] = [];
/** Whether the stubbed engine divides a total before it splits, as stock does. */
let dividesFirst = false;

const SOURCE = [
  'option "operating_currency" "USD"',
  'plugin "beancount.plugins.implicit_prices"',
  'plugin "beancount.plugins.sellgains"',
  '2026-11-01 open Assets:Broker "FIFO"',
  "2026-11-01 open Assets:Cash",
  "2026-11-01 open Income:Gains",
  "",
  '2026-11-02 * "buy lot one"',
  "  Assets:Broker  2 QARXT {10 USD}",
  "  Assets:Cash  -20 USD",
  "",
  '2026-11-03 * "buy lot two"',
  "  Assets:Broker  6 QARXT {12 USD}",
  "  Assets:Cash  -72 USD",
  "",
  '2026-11-04 * "sell 4 across both lots for 60 USD total"',
  "  Assets:Broker  -4 QARXT {} @@ 60 USD",
  "  Assets:Cash  60 USD",
  "  Income:Gains",
  "",
].join("\n");

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

const lot = (
  number: string,
  cost: string,
  date: string,
  price?: string,
): Posting => ({
  account: "Assets:Broker",
  units: { number, currency: "QARXT" },
  cost: { number: { kind: "per_unit", value: cost }, currency: "USD", date },
  ...(price === undefined ? {} : { price: { number: price, currency: "USD" } }),
});
const usd = (account: string, number: string): Posting => ({
  account,
  units: { number, currency: "USD" },
});
const transaction = (
  date: string,
  narration: string,
  postings: Posting[],
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});
const price = (date: string, number: string): DirectiveJson => ({
  type: "price",
  date,
  currency: "QARXT",
  amount: { number, currency: "USD" },
});
const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-11-01",
  account,
  currencies: [],
});

/**
 * What the stubbed engine books for `text`: the sale's two lots at the total
 * over each lot's units where the text writes `@@ 60 USD`, at the price
 * written where it writes `@ 15 USD`, with `implicit_prices`' price of them.
 */
function engine(text: string): DirectiveJson[] {
  const each = text.includes("@@ 60 USD") && !dividesFirst ? "30" : "15";
  return [
    open("Assets:Broker"),
    open("Assets:Cash"),
    open("Income:Gains"),
    transaction("2026-11-02", "buy lot one", [
      lot("2", "10", "2026-11-02"),
      usd("Assets:Cash", "-20"),
    ]),
    price("2026-11-02", "10"),
    transaction("2026-11-03", "buy lot two", [
      lot("6", "12", "2026-11-03"),
      usd("Assets:Cash", "-72"),
    ]),
    price("2026-11-03", "12"),
    transaction("2026-11-04", "sell 4 across both lots for 60 USD total", [
      lot("-2", "10", "2026-11-02", each),
      lot("-2", "12", "2026-11-03", each),
      usd("Assets:Cash", "60"),
      usd("Income:Gains", "-16"),
    ]),
    price("2026-11-04", each),
  ];
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint]!;
        booked.push(text);
        const directives = engine(text);
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: ["USD"] }) as LedgerOptions,
          getDirectives: () => directives,
          expandPads: () => ({
            directives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => directives.length,
          query: () => {
            queried.push(text);
            return { columns: ["value"], rows: [["1"]], errors: [] };
          },
          free: () => undefined,
        };
      },
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  clearQueryLedgerCache,
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

beforeEach(() => {
  queried.length = 0;
  booked.length = 0;
  dividesFirst = false;
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

const sale = (directives: readonly DirectiveJson[]) =>
  directives.find(
    (directive) =>
      directive.type === "transaction" && directive.date === "2026-11-04",
  ) as Transaction;

describe("a `@@` sale the engine books against two lots", () => {
  it("prices both lots at stock's per-unit price, and sellgains and implicit_prices read it", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(
      sale(snapshot.directives).postings.map((posting) => posting.price),
    ).toEqual([
      { number: "15", currency: "USD" },
      { number: "15", currency: "USD" },
      undefined,
      undefined,
    ]);
    // 2 × 15 + 2 × 15 is the 60 USD received.
    expect(snapshot.errors).toEqual([]);
    expect(snapshot.valid).toBe(true);
    expect(
      snapshot.directives
        .filter((directive) => directive.type === "price")
        .map((directive) => [directive.date, directive.amount.number]),
    ).toEqual([
      ["2026-11-02", "10"],
      ["2026-11-03", "12"],
      ["2026-11-04", "15"],
    ]);
    // Booked a second time from the source with the price written per unit
    // (and the cost currency the price gives, w31-routine/198), every line where it
    // was.
    const again = booked.find((text) => text.includes("@ 15 USD"));
    expect(again?.split("\n")).toHaveLength(SOURCE.split("\n").length);
    expect(again?.split("\n")[16]).toBe(
      "  Assets:Broker  -4 QARXT {USD} @ 15 USD",
    );
  });

  it("is read by BQL at the price the snapshot writes, every line where it was", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": SOURCE },
      "main.bean",
      "SELECT price",
    );
    expect(queried).toHaveLength(1);
    const ran = queried[0]!.split("\n");
    expect(ran).toHaveLength(SOURCE.split("\n").length);
    expect(ran[16]).toBe("  Assets:Broker  -4 QARXT {USD} @ 15 USD");
    expect(queried[0]).not.toContain("@@");
  });

  it("is booked as written, and BQL reads the source, once the engine divides the total first", async () => {
    dividesFirst = true;
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(
      sale(snapshot.directives).postings.map(
        (posting) => posting.price?.number,
      ),
    ).toEqual(["15", "15", undefined, undefined]);
    expect(snapshot.errors).toEqual([]);
    expect(booked.some((text) => text.includes("@ 15 USD"))).toBe(false);
    await queryLedgerFilesResultInProcess(
      { "main.bean": SOURCE },
      "main.bean",
      "SELECT price",
    );
    expect(queried).toHaveLength(1);
    expect(queried[0]).toContain("  Assets:Broker  -4 QARXT {USD} @@ 60 USD");
  });
});

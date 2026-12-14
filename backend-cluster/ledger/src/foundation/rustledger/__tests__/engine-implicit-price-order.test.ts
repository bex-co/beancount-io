import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * w31-routine/368: stock lists each price `implicit_prices` draws at its
 * transaction's line, among the day's written prices, and a day's last quote
 * of a pair is its quote. rustledger 0.24.0 lists a day's written prices
 * first and the prices it draws after them, in load order. The engine is
 * stubbed with the streams it books for each ledger, recorded from the live
 * engine (WASM-free); the live check is `scripts/implicit-price-order.ts`.
 */
const queried: string[] = [];

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const lot = (account: string, units: string, cost: string): Posting => ({
  account,
  units: { number: units, currency: "QAORD" },
  cost: {
    number: { kind: "per_unit", value: cost },
    currency: "USD",
    date: "2026-08-03",
  },
});
const transaction = (narration: string, posting: Posting): DirectiveJson => ({
  type: "transaction",
  date: "2026-08-03",
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings: [
    posting,
    {
      account: "Assets:Cash",
      units: {
        number: `-${Number(posting.units!.number) * Number(perUnit(posting))}.00`,
        currency: "USD",
      },
    },
  ],
});
const perUnit = (posting: Posting) =>
  posting.cost?.number?.kind === "per_unit" ? posting.cost.number.value : "0";
const price = (number: string): DirectiveJson => ({
  type: "price",
  date: "2026-08-03",
  currency: "QAORD",
  amount: { number, currency: "USD" },
});

const HEAD = [
  'option "operating_currency" "USD"',
  'plugin "beancount.plugins.implicit_prices"',
];
const OPENS = [
  "2026-08-01 open Assets:Broker",
  "2026-08-01 open Assets:Other",
  "2026-08-01 open Assets:Cash",
];
const buyLines = (narration: string, account: string, cost: string) => [
  "",
  `2026-08-03 * "${narration}"`,
  `  ${account}  2 QAORD {${cost} USD}`,
  "  Assets:Cash",
];
const PRICE = "2026-08-03 price QAORD 110.00 USD";

/** A ledger: its files and the stream the engine books for them. */
interface Fixture {
  files: Record<string, string>;
  booked: () => DirectiveJson[];
}

const written = (narration: string) => [
  transaction(narration, lot("Assets:Broker", "2", "100.00")),
  price("110.00"),
  price("100.00"),
];

const FIXTURES: Record<string, Fixture> = {
  // The note's repro: the price written below the buy.
  "Price below": {
    files: {
      "main.bean": [
        ...HEAD,
        ...OPENS,
        ...buyLines("Price below", "Assets:Broker", "100.00"),
        "",
        PRICE,
        "",
      ].join("\n"),
    },
    booked: () => written("Price below"),
  },
  // w31-routine/579: date-glued price written below the buy.
  "Date-glued price below": {
    files: {
      "main.bean": [
        ...HEAD,
        ...OPENS,
        ...buyLines("Date-glued price below", "Assets:Broker", "100.00"),
        "",
        "2026-08-03price QAORD 110.00 USD",
        "",
      ].join("\n"),
    },
    booked: () => written("Date-glued price below"),
  },
  // w31-routine/579: glued amount written below the buy.
  "Glued amount below": {
    files: {
      "main.bean": [
        ...HEAD,
        ...OPENS,
        ...buyLines("Glued amount below", "Assets:Broker", "100.00"),
        "",
        "2026-08-03 price QAORD 110.00USD",
        "",
      ].join("\n"),
    },
    booked: () => written("Glued amount below"),
  },
  // w31-routine/579: date-glued transaction with a spaced price below it.
  "Date-glued buy below": {
    files: {
      "main.bean": [
        ...HEAD,
        ...OPENS,
        "",
        '2026-08-03*"Date-glued buy below"',
        "  Assets:Broker  2 QAORD {100.00 USD}",
        "  Assets:Cash",
        "",
        PRICE,
        "",
      ].join("\n"),
    },
    booked: () => written("Date-glued buy below"),
  },
  // The control: the price written above it.
  "Price above": {
    files: {
      "main.bean": [
        ...HEAD,
        ...OPENS,
        "",
        PRICE,
        ...buyLines("Price above", "Assets:Broker", "100.00"),
        "",
      ].join("\n"),
    },
    booked: () => written("Price above"),
  },
  // The price on line 11 of an included file, the buy on line 7 of main.
  "Price in two files": {
    files: {
      "main.bean": [
        ...HEAD,
        'include "prices.bean"',
        ...OPENS,
        ...buyLines("Price in two files", "Assets:Broker", "100.00"),
        "",
      ].join("\n"),
      "prices.bean": `${"\n".repeat(10)}${PRICE}\n`,
    },
    booked: () => written("Price in two files"),
  },
  // Two buys: the one in the file loaded last, other.bean, on line 2.
  "Buy here": {
    files: {
      "main.bean": [
        ...HEAD,
        'include "other.bean"',
        ...OPENS,
        ...buyLines("Buy here", "Assets:Broker", "100.00"),
        "",
      ].join("\n"),
      "other.bean": `${buyLines("Buy there", "Assets:Other", "120.00").join("\n")}\n`,
    },
    booked: () => [
      transaction("Buy here", lot("Assets:Broker", "2", "100.00")),
      transaction("Buy there", lot("Assets:Other", "2", "120.00")),
      price("100.00"),
      price("120.00"),
    ],
  },
};

/** What the engine books for `text`: the fixture whose buy it holds. */
function booked(text: string): DirectiveJson[] {
  const name = Object.keys(FIXTURES).find((key) => text.includes(`"${key}"`));
  return [
    ...["Assets:Broker", "Assets:Other", "Assets:Cash"].map(
      (account): DirectiveJson => ({
        type: "open",
        date: "2026-08-01",
        account,
        currencies: [],
      }),
    ),
    ...(name === undefined ? [] : FIXTURES[name]!.booked()),
  ];
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint] ?? "";
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: ["USD"] }) as LedgerOptions,
          getDirectives: () => booked(text),
          expandPads: () => ({
            directives: booked(text),
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => booked(text).length,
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
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

async function prices(name: string) {
  const snapshot = await parseLedgerFilesInProcess(
    FIXTURES[name]!.files,
    "main.bean",
  );
  return {
    errors: snapshot.errors.map((error) => error.message),
    prices: snapshot.directives.flatMap((directive) =>
      directive.type === "price" ? [directive.amount.number] : [],
    ),
    reordered: snapshot.stockImplicitPrices === true,
  };
}

describe("a day's written and drawn prices under implicit_prices", () => {
  it("lists a price written below a same-day buy last, as stock", async () => {
    expect(await prices("Price below")).toEqual({
      errors: [],
      prices: ["100.00", "110.00"],
      reordered: true,
    });
  });

  it("leaves a price written above the buy before the buy's", async () => {
    expect(await prices("Price above")).toEqual({
      errors: [],
      prices: ["110.00", "100.00"],
      reordered: false,
    });
  });

  it("reads a price in another file by its line", async () => {
    expect(await prices("Price in two files")).toEqual({
      errors: [],
      prices: ["100.00", "110.00"],
      reordered: true,
    });
  });

  it("lists the prices of two buys in two files by their lines", async () => {
    expect(await prices("Buy here")).toEqual({
      errors: [],
      prices: ["120.00", "100.00"],
      reordered: true,
    });
  });
});

describe("BQL under implicit_prices", () => {
  const query = (name: string) =>
    queryLedgerFilesResultInProcess(
      FIXTURES[name]!.files,
      "main.bean",
      "SELECT date, amount FROM #prices",
    );

  it("reads the snapshot's stream, with the day's prices in stock's order", async () => {
    await query("Price below");
    expect(queried).toHaveLength(1);
    expect(queried[0]).toMatch(
      /^2026-08-03 price QAORD +100\.00 USD$[\s\S]*^2026-08-03 price QAORD +110\.00 USD$/mu,
    );
    expect(queried[0]).not.toContain("implicit_prices");
  });

  it("reads the source where the engine lists the day's prices as stock", async () => {
    await query("Price above");
    expect(queried).toHaveLength(1);
    expect(queried[0]).toContain('plugin "beancount.plugins.implicit_prices"');
  });

  it.each([
    "Date-glued price below",
    "Glued amount below",
    "Date-glued buy below",
  ])("reorders and materializes BQL for %s (w31-routine/579)", async (name) => {
    expect(await prices(name)).toEqual({
      errors: [],
      prices: ["100.00", "110.00"],
      reordered: true,
    });
    await query(name);
    expect(queried).toHaveLength(1);
    expect(queried[0]).toMatch(
      /^2026-08-03 price QAORD +100\.00 USD$[\s\S]*^2026-08-03 price QAORD +110\.00 USD$/mu,
    );
    expect(queried[0]).not.toContain("implicit_prices");
  });
});

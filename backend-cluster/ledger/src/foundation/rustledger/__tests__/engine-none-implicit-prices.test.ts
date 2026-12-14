import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * w31-routine/365: under `NONE`, stock dates each costed posting on its transaction's
 * day, and its `implicit_prices` draws a buy back at an earlier sale's cost
 * (an augmentation) and nothing from a sale at a lot's very cost and date (a
 * reduction). rustledger 0.24.0 leaves those postings undated and draws the
 * other way round. The engine is stubbed with the streams it books for each
 * ledger, recorded from the live engine (WASM-free); the live check is
 * `scripts/none-implicit-prices.ts`.
 */
const queried: string[] = [];

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const lot = (
  units: string,
  cost: string,
  date?: string,
  price?: string,
): Posting => ({
  account: "Assets:Broker",
  units: { number: units, currency: "QANONE" },
  cost: {
    number: { kind: "per_unit", value: cost },
    currency: "USD",
    ...(date === undefined ? {} : { date }),
  },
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
  currency: "QANONE",
  amount: { number, currency: "USD" },
});

/** A ledger: its source and the stream the engine books for it. */
interface Fixture {
  lines: string[];
  booked: () => DirectiveJson[];
}

const sourceOf = (booking: string, lines: string[]) =>
  [
    'option "operating_currency" "USD"',
    'plugin "beancount.plugins.implicit_prices"',
    `2026-08-01 open Assets:Broker "${booking}"`,
    "2026-08-01 open Assets:Cash",
    "2026-08-01 open Income:Gains",
    "",
    ...lines,
    "",
  ].join("\n");

const BUY = [
  '2026-08-03 * "Buy"',
  "  Assets:Broker  2 QANONE {100.00 USD}",
  "  Assets:Cash",
  "",
];
const SELL = [
  '2026-08-06 * "Sell"',
  "  Assets:Broker  -2 QANONE {100.00 USD} @ 120.00 USD",
  "  Assets:Cash  240.00 USD",
  "  Income:Gains",
  "",
];
const buyBack = (narration: string, cost: string) => [
  `2026-08-11 * "${narration}"`,
  `  Assets:Broker  2 QANONE {${cost} USD}`,
  "  Assets:Cash",
];

const bought = () => [
  transaction("2026-08-03", "Buy", [
    lot("2", "100.00", "2026-08-03"),
    usd("Assets:Cash", "-200.00"),
  ]),
  price("2026-08-03", "100.00"),
];
/** The sale as the engine books it: undated under NONE, the lot's date else. */
const sold = (date?: string) => [
  transaction("2026-08-06", "Sell", [
    lot("-2", "100.00", date, "120.00"),
    usd("Assets:Cash", "240.00"),
    usd("Income:Gains", "-40.00"),
  ]),
  price("2026-08-06", "120.00"),
];
const boughtBack = (narration: string, cost: string, date?: string) =>
  transaction("2026-08-11", narration, [
    lot("2", cost, date),
    usd("Assets:Cash", `-${Number(cost) * 2}.00`),
  ]);

const FIXTURES: Record<string, Fixture> = {
  // The note's repro: no price drawn from the buy back.
  "NONE buy back": {
    lines: [...BUY, ...SELL, ...buyBack("NONE buy back", "100.00")],
    booked: () => [
      ...bought(),
      ...sold(),
      boughtBack("NONE buy back", "100.00"),
    ],
  },
  // A partial sale at cost draws its cost; the buy back draws nothing.
  "NONE buy back after one": {
    lines: [
      ...BUY,
      '2026-08-06 * "Sell one"',
      "  Assets:Broker  -1 QANONE {100.00 USD}",
      "  Assets:Cash",
      "",
      ...buyBack("NONE buy back after one", "100.00"),
    ],
    booked: () => [
      ...bought(),
      transaction("2026-08-06", "Sell one", [
        lot("-1", "100.00"),
        usd("Assets:Cash", "100.00"),
      ]),
      price("2026-08-06", "100.00"),
      boughtBack("NONE buy back after one", "100.00"),
    ],
  },
  // A buy back at another cost draws its price already.
  "NONE buy back at 150": {
    lines: [...BUY, ...SELL, ...buyBack("NONE buy back at 150", "150.00")],
    booked: () => [
      ...bought(),
      ...sold(),
      boughtBack("NONE buy back at 150", "150.00"),
      price("2026-08-11", "150.00"),
    ],
  },
  // A sale at the lot's very cost and date reduces it, and draws nothing.
  "NONE sale of the lot": {
    lines: [
      '2026-08-03 * "Buy"',
      "  Assets:Broker  3 QANONE {100.00 USD, 2026-08-06}",
      "  Assets:Cash",
      "",
      '2026-08-06 * "NONE sale of the lot"',
      "  Assets:Broker  -1 QANONE {100.00 USD}",
      "  Assets:Cash",
    ],
    booked: () => [
      transaction("2026-08-03", "Buy", [
        lot("3", "100.00", "2026-08-06"),
        usd("Assets:Cash", "-300.00"),
      ]),
      price("2026-08-03", "100.00"),
      transaction("2026-08-06", "NONE sale of the lot", [
        lot("-1", "100.00"),
        usd("Assets:Cash", "100.00"),
      ]),
      price("2026-08-06", "100.00"),
    ],
  },
  // w31-routine/579: date-glued written price under NONE must be preserved and last.
  "NONE date-glued price": {
    lines: [
      ...BUY,
      ...SELL,
      '2026-08-06 * "NONE date-glued price"',
      "  Assets:Broker  2 QANONE {100.00 USD}",
      "  Assets:Cash",
      "2026-08-06price QANONE 110.00 USD",
    ],
    booked: () => [
      ...bought(),
      transaction("2026-08-06", "Sell", [
        lot("-2", "100.00", undefined, "120.00"),
        usd("Assets:Cash", "240.00"),
        usd("Income:Gains", "-40.00"),
      ]),
      transaction("2026-08-06", "NONE date-glued price", [
        lot("2", "100.00"),
        usd("Assets:Cash", "-200.00"),
      ]),
      // The real engine lists the written 110.00 price before the drawn 120.00.
      price("2026-08-06", "110.00"),
      price("2026-08-06", "120.00"),
    ],
  },
  // FIFO and STRICT take the lot, and the engine draws as stock does.
  "FIFO buy back": {
    lines: [...BUY, ...SELL, ...buyBack("FIFO buy back", "100.00")],
    booked: () => [
      ...bought(),
      ...sold("2026-08-03"),
      boughtBack("FIFO buy back", "100.00", "2026-08-11"),
      price("2026-08-11", "100.00"),
    ],
  },
  "STRICT buy back": {
    lines: [...BUY, ...SELL, ...buyBack("STRICT buy back", "100.00")],
    booked: () => [
      ...bought(),
      ...sold("2026-08-03"),
      boughtBack("STRICT buy back", "100.00", "2026-08-11"),
      price("2026-08-11", "100.00"),
    ],
  },
};

const source = (name: string) =>
  sourceOf(name.split(" ")[0]!, FIXTURES[name]!.lines);

/** What the engine books for `text`: the fixture whose last entry it holds. */
function booked(text: string): DirectiveJson[] {
  const name = Object.keys(FIXTURES).find((key) => text.includes(`"${key}"`));
  return [
    ...["Assets:Broker", "Assets:Cash", "Income:Gains"].map(
      (account): DirectiveJson => ({
        type: "open",
        date: "2026-08-01",
        account,
        currencies: [],
        ...(account === "Assets:Broker" && name !== undefined
          ? { booking: name.split(" ")[0]! }
          : {}),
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
    { "main.bean": source(name) },
    "main.bean",
  );
  return {
    errors: snapshot.errors.map((error) => error.message),
    prices: snapshot.directives.flatMap((directive) =>
      directive.type === "price"
        ? [`${directive.date} ${directive.amount.number}`]
        : [],
    ),
    redrawn: snapshot.stockImplicitPrices === true,
  };
}

describe("implicit_prices on a NONE account", () => {
  it("draws the price of a buy back at an earlier sale's cost, as stock", async () => {
    expect(await prices("NONE buy back")).toEqual({
      errors: [],
      prices: ["2026-08-03 100.00", "2026-08-06 120.00", "2026-08-11 100.00"],
      redrawn: true,
    });
  });

  it("draws it after a partial sale too", async () => {
    expect(await prices("NONE buy back after one")).toEqual({
      errors: [],
      prices: ["2026-08-03 100.00", "2026-08-06 100.00", "2026-08-11 100.00"],
      redrawn: true,
    });
  });

  it("leaves a buy back at another cost, which the engine draws already", async () => {
    expect(await prices("NONE buy back at 150")).toEqual({
      errors: [],
      prices: ["2026-08-03 100.00", "2026-08-06 120.00", "2026-08-11 150.00"],
      redrawn: false,
    });
  });

  it("draws nothing from a sale at a lot's very cost and date, as stock", async () => {
    expect(await prices("NONE sale of the lot")).toEqual({
      errors: [],
      prices: ["2026-08-03 100.00"],
      redrawn: true,
    });
  });

  it.each(["FIFO buy back", "STRICT buy back"])(
    "leaves the %s, which the engine draws as stock",
    async (name) => {
      expect(await prices(name)).toEqual({
        errors: [],
        prices: ["2026-08-03 100.00", "2026-08-06 120.00", "2026-08-11 100.00"],
        redrawn: false,
      });
    },
  );
});

describe("BQL on a NONE account under implicit_prices", () => {
  it("reads the snapshot's stream, with stock's prices, where they differ", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": source("NONE buy back") },
      "main.bean",
      "SELECT date, amount FROM #prices",
    );
    expect(queried).toHaveLength(1);
    expect(queried[0]).toMatch(/^2026-08-11 price QANONE +100\.00 USD$/mu);
    expect(queried[0]).not.toContain("implicit_prices");
  });

  it("reads the source where the engine draws stock's prices", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": source("NONE buy back at 150") },
      "main.bean",
      "SELECT date, amount FROM #prices",
    );
    expect(queried).toHaveLength(1);
    expect(queried[0]).toContain('plugin "beancount.plugins.implicit_prices"');
  });

  it("preserves a date-glued written price under NONE in snapshot and BQL (w31-routine/579)", async () => {
    expect(await prices("NONE date-glued price")).toEqual({
      errors: [],
      prices: ["2026-08-03 100.00", "2026-08-06 120.00", "2026-08-06 110.00"],
      redrawn: true,
    });
    await queryLedgerFilesResultInProcess(
      { "main.bean": source("NONE date-glued price") },
      "main.bean",
      "SELECT date, amount FROM #prices",
    );
    expect(queried).toHaveLength(1);
    expect(queried[0]).toMatch(
      /^2026-08-06 price QANONE +120\.00 USD$[\s\S]*^2026-08-06 price QANONE +110\.00 USD$/mu,
    );
    expect(queried[0]).not.toContain("implicit_prices");
  });
});

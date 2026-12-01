import type {
  BeancountError,
  DirectiveJson,
  PostingJson,
} from "@rustledger/wasm";
import {
  rebookInStockOrder,
  sourceBooksLotsOutOfOrder,
  STOCK_ORDER_ENTRY_POINT,
  stockOrderedLots,
} from "../cross-file-lots";

/**
 * w31/178: stock books a day's transactions by line number alone across
 * files; the engine books them in load order (the entry point's, then each
 * include's). `lots.bean` buys at 200 USD on line 1 and `main.bean` at 100 USD
 * on line 4, both on 2026-03-02, so stock's FIFO sale takes the 200 USD lot and
 * the engine's the 100 USD one. The live engine checks are
 * `verifyCrossFileLotOrder` in `scripts/verify-rustledger.ts`; these pin the
 * order check, the stock-ordered file and the matching without WASM.
 */
const OPENS = [
  '2026-01-01 open Assets:Broker QAVTI "FIFO"',
  "2026-01-01 open Equity:Funding USD",
  "2026-01-01 open Income:Gains USD",
].join("\n");
const buy = (cost: number, date = "2026-03-02") =>
  [
    `${date} * "buy at ${cost}"`,
    `  Assets:Broker   5 QAVTI {${cost} USD}`,
    `  Equity:Funding  -${5 * cost} USD`,
  ].join("\n");
const SALE = [
  '2026-04-01 * "sell"',
  "  Assets:Broker   -5 QAVTI {}",
  "  Equity:Funding   500 USD",
  "  Income:Gains",
].join("\n");
const MAIN = [
  'option "operating_currency" "USD"',
  'include "lots.bean"',
  "",
  buy(100),
  SALE,
  "",
].join("\n");
const LOTS = `${buy(200)}\n${OPENS}\n`;
const FILES = { "main.bean": MAIN, "lots.bean": LOTS };

describe("sourceBooksLotsOutOfOrder", () => {
  it("finds an included file's same-day lot on a lower line", () => {
    expect(sourceBooksLotsOutOfOrder(FILES, "main.bean")).toBe(true);
  });

  it("finds two included files' lots against include order", () => {
    expect(
      sourceBooksLotsOutOfOrder(
        {
          "main.bean": `include "z.bean"\ninclude "y.bean"\n${OPENS}\n${SALE}\n`,
          "z.bean": `;\n;\n;\n${buy(100)}\n`,
          "y.bean": `${buy(200)}\n`,
        },
        "main.bean",
      ),
    ).toBe(true);
  });

  // The lexer reads `2026/03/02` and `2026-3-2` as the same day (w31/107).
  it.each(["2026/03/02", "2026-3-2", "﻿2026-03-02"])(
    "sees an included lot dated %j as the same day",
    (date) => {
      expect(
        sourceBooksLotsOutOfOrder(
          {
            "main.bean": MAIN,
            "lots.bean": `${buy(200).replace("2026-03-02", date)}\n${OPENS}\n`,
          },
          "main.bean",
        ),
      ).toBe(true);
    },
  );

  it.each([
    ["one file", { "main.bean": `${OPENS}\n${buy(200)}\n${buy(100)}\n` }],
    [
      "an included lot on a higher line, where load order is line order",
      {
        "main.bean": `include "lots.bean"\n${buy(100)}\n`,
        "lots.bean": `${OPENS}\n;\n;\n${buy(200)}\n`,
      },
    ],
    [
      "lots on another day",
      {
        "main.bean": MAIN,
        "lots.bean": `${buy(200, "2026-03-01")}\n${OPENS}\n`,
      },
    ],
    [
      "lots of another commodity",
      {
        "main.bean": MAIN,
        "lots.bean": `${buy(200).replace("QAVTI", "QAVTJ")}\n${OPENS}\n`,
      },
    ],
    [
      "lots in another account",
      {
        "main.bean": MAIN,
        "lots.bean": `${buy(200).replace("Assets:Broker", "Assets:Ira")}\n${OPENS}\n`,
      },
    ],
    [
      "a same-day posting with no cost",
      {
        "main.bean": MAIN,
        "lots.bean": `${buy(200).replace(" {200 USD}", "")}\n${OPENS}\n`,
      },
    ],
    [
      "a file nothing includes",
      {
        "main.bean": MAIN.replace('include "lots.bean"', ""),
        "lots.bean": LOTS,
      },
    ],
  ])("leaves the engine's booking for %s", (_name, files) => {
    expect(sourceBooksLotsOutOfOrder(files, "main.bean")).toBe(false);
  });
});

describe("stockOrderedLots", () => {
  it("writes the loaded entries as one file in stock's order", () => {
    const lots = stockOrderedLots(FILES, "main.bean")!;
    const source = lots.files[STOCK_ORDER_ENTRY_POINT]!;
    const lines = source.split("\n");
    const at = (text: string) => lines.indexOf(text) + 1;
    // Options first, then by date, type rank (opens first) and line number.
    expect(lines[0]).toBe('option "operating_currency" "USD"');
    expect(source).not.toContain("include");
    expect(at('2026-01-01 open Assets:Broker QAVTI "FIFO"')).toBeLessThan(
      at('2026-03-02 * "buy at 200"'),
    );
    expect(at('2026-03-02 * "buy at 200"')).toBeLessThan(
      at('2026-03-02 * "buy at 100"'),
    );
    expect(at('2026-03-02 * "buy at 100"')).toBeLessThan(
      at('2026-04-01 * "sell"'),
    );
    // A marker under each transaction's header names its entry.
    expect(lines[at('2026-03-02 * "buy at 200"')]).toBe(
      `  ${lots.markerKey}: "0"`,
    );
    expect(
      lots.transactions.map(({ file, startLine }) => [file, startLine]),
    ).toEqual([
      ["lots.bean", 0],
      ["main.bean", 3],
      ["main.bean", 6],
    ]);
    // The engine's own order of the day: the entry point's buy first.
    expect(lots.loadOrder.get("2026-03-02")!.map(({ file }) => file)).toEqual([
      "main.bean",
      "lots.bean",
    ]);
    // Every written line reads back to where it came from.
    expect(lots.origins[at('2026-03-02 * "buy at 100"') - 1]).toEqual({
      file: "main.bean",
      line: 4,
    });
    expect(lots.origins[at("  Income:Gains") - 1]).toEqual({
      file: "main.bean",
      line: 10,
    });
    expect(lots.origins[at("2026-01-01 open Income:Gains USD") - 1]).toEqual({
      file: "lots.bean",
      line: 6,
    });
  });

  it("writes each entry inside the pushes open at its place, and no other", () => {
    const lots = stockOrderedLots(
      {
        "main.bean": MAIN,
        "lots.bean": `pushtag #trip\npushmeta src: "lots"\n${buy(200)}\npopmeta src:\npoptag #trip\n${OPENS}\n`,
      },
      "main.bean",
    )!;
    const source = lots.files[STOCK_ORDER_ENTRY_POINT]!;
    expect(source).toContain(
      `pushtag #trip\npushmeta src: "lots"\n2026-03-02 * "buy at 200"`,
    );
    expect(source).toContain(
      `  Equity:Funding  -1000 USD\npopmeta src:\npoptag #trip\n`,
    );
    expect(source.match(/pushtag/gu)).toHaveLength(1);
  });

  it("is not needed where the engine's order is stock's", () => {
    expect(
      stockOrderedLots({ "main.bean": `${OPENS}\n${buy(200)}\n` }, "main.bean"),
    ).toBeUndefined();
  });
});

describe("rebookInStockOrder", () => {
  const lots = stockOrderedLots(FILES, "main.bean")!;
  const usd = (number: string) => ({ number, currency: "USD" });
  const lot = (units: string, cost: string): PostingJson => ({
    account: "Assets:Broker",
    units: { number: units, currency: "QAVTI" },
    cost: {
      number: { kind: "per_unit", value: cost },
      currency: "USD",
      date: "2026-03-02",
    } as PostingJson["cost"],
  });
  const transaction = (
    date: string,
    narration: string,
    postings: PostingJson[],
    marker?: number,
  ): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration,
    tags: [],
    links: [],
    postings,
    ...(marker === undefined
      ? {}
      : { meta: { [lots.markerKey]: String(marker) } }),
  });
  const error = (fields: Partial<BeancountError>): BeancountError => ({
    message: "m",
    code: null,
    phase: "validate",
    hint: null,
    file: null,
    line: null,
    column: null,
    end_line: null,
    end_column: null,
    severity: "error",
    ...fields,
  });
  const funding = (number: string): PostingJson => ({
    account: "Equity:Funding",
    units: usd(number),
  });
  // The engine's parse of the files as written: a day in load order.
  const raw = {
    directives: [
      transaction("2026-03-02", "buy at 100", [
        lot("5", "100"),
        funding("-500"),
      ]),
      transaction("2026-03-02", "buy at 200", [
        lot("5", "200"),
        funding("-1000"),
      ]),
      transaction("2026-04-01", "sell", [lot("-5", "100"), funding("500")]),
    ],
    errors: [
      error({ code: "BOOK", message: 'No matching lot (2026-04-02, "x")' }),
      error({ code: "E2001", file: "main.bean", line: 9, message: "raw" }),
      error({ code: "E1001", file: "main.bean", line: 1, message: "option" }),
      error({ code: null, message: "unplaced" }),
    ],
    paddingTransactions: [],
  };
  // Its parse of the stock-ordered file: the day in stock's order.
  const line = (text: string) =>
    lots.files[STOCK_ORDER_ENTRY_POINT]!.split("\n").indexOf(text) + 1;
  const sold = [
    lot("-5", "200"),
    funding("500"),
    { account: "Income:Gains", units: usd("500") },
  ];
  const stock = {
    directives: [
      transaction(
        "2026-03-02",
        "buy at 200",
        [lot("5", "200"), funding("-1000")],
        0,
      ),
      transaction(
        "2026-03-02",
        "buy at 100",
        [lot("5", "100"), funding("-500")],
        1,
      ),
      transaction("2026-04-01", "sell", sold, 2),
    ],
    errors: [
      error({
        code: "E2001",
        file: STOCK_ORDER_ENTRY_POINT,
        line: line("  Income:Gains"),
        column: 3,
        message: "stock",
      }),
      error({
        code: "E1001",
        file: STOCK_ORDER_ENTRY_POINT,
        line: 1,
        message: "option",
      }),
      error({ code: null, message: "unplaced" }),
    ],
    paddingTransactions: [],
  };

  it("takes each transaction's postings from the stock-ordered parse", () => {
    const booked = rebookInStockOrder(raw, stock, lots)!;
    expect(
      booked.directives.map((d) => d.type === "transaction" && d.narration),
    ).toEqual(["buy at 100", "buy at 200", "sell"]);
    expect(booked.directives[2]).toEqual({
      ...raw.directives[2],
      postings: sold,
    });
    // Only the postings: the entry keeps its own fields, with no marker.
    expect(booked.directives[2]!.meta).toBeUndefined();
  });

  it("takes an entry's checks from the stock-ordered parse, back on its line", () => {
    const booked = rebookInStockOrder(raw, stock, lots)!;
    expect(
      booked.errors.map((e) => [e.file, e.line, e.column, e.message]),
    ).toEqual([
      ["main.bean", 1, null, "option"],
      [null, null, null, "unplaced"],
      ["main.bean", 10, 3, "stock"],
    ]);
  });

  it("keeps a document's file check from the files as written", () => {
    const missing = "Document file not found: statements/march.pdf";
    const booked = rebookInStockOrder(
      {
        ...raw,
        errors: [
          error({
            code: "E8001",
            file: "main.bean",
            line: 4,
            message: missing,
          }),
        ],
      },
      {
        ...stock,
        errors: [
          error({
            code: "E8001",
            file: STOCK_ORDER_ENTRY_POINT,
            line: line('2026-03-02 * "buy at 100"'),
            message: missing,
          }),
        ],
      },
      lots,
    )!;
    expect(booked.errors).toEqual([
      expect.objectContaining({ file: "main.bean", line: 4, message: missing }),
    ]);
  });

  it.each([
    [
      "the stock-ordered file did not parse",
      { ...stock, errors: [error({ phase: "parse" })] },
    ],
    [
      "a transaction is missing",
      { ...stock, directives: stock.directives.slice(1) },
    ],
    [
      "an entry is matched with another",
      {
        ...stock,
        directives: [
          transaction("2026-03-02", "buy at 100", [], 0),
          ...stock.directives.slice(1),
        ],
      },
    ],
  ])("gives up when %s", (_name, other) => {
    expect(rebookInStockOrder(raw, other, lots)).toBeUndefined();
  });

  it("gives up when a plugin added a transaction", () => {
    const added = transaction("2026-03-02", "generated", []);
    expect(
      rebookInStockOrder(
        { ...raw, directives: [...raw.directives, added] },
        stock,
        lots,
      ),
    ).toBeUndefined();
  });
});

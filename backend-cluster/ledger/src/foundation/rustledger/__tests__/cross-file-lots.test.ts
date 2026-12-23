import type {
  BeancountError,
  DirectiveJson,
  PostingJson,
} from "@rustledger/wasm";
import {
  rebookInStockOrder,
  STOCK_ORDER_ENTRY_POINT,
  stockOrderedSource,
} from "../cross-file-lots";

/**
 * w31-routine/178: stock books a day's transactions by line number alone across
 * files; the engine books them in load order (the entry point's, then each
 * include's). `lots.bean` buys at 200 USD on line 1 and `main.bean` at 100 USD
 * on line 4, both on 2026-03-02, so stock's FIFO sale takes the 200 USD lot and
 * the engine's the 100 USD one. The live engine checks are
 * `verifyCrossFileLotOrder` in `scripts/verify-rustledger.ts`; these pin when
 * the ledger is booked again, the stock-ordered file and the matching without
 * WASM.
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

/** Whether the ledger is booked a second time, in stock's order. */
const rebooks = (files: Record<string, string>) =>
  stockOrderedSource(files, "main.bean") !== undefined;

describe("stockOrderedSource: when a ledger is booked again", () => {
  it("finds an included file's same-day lot on a lower line", () => {
    expect(rebooks(FILES)).toBe(true);
  });

  it("finds two included files' lots against include order", () => {
    expect(
      rebooks({
        "main.bean": `include "z.bean"\ninclude "y.bean"\n${OPENS}\n${SALE}\n`,
        "z.bean": `;\n;\n;\n${buy(100)}\n`,
        "y.bean": `${buy(200)}\n`,
      }),
    ).toBe(true);
  });

  // Stock's loader reads `main.bean`'s includes before `a.bean`'s, so of two
  // buys on one line `y.bean`'s is booked first; the engine loads `z.bean`
  // first (w31-routine/375).
  it("finds lots tied on one line against stock's breadth-first file order", () => {
    expect(
      rebooks({
        "main.bean": `include "a.bean"\ninclude "y.bean"\n${OPENS}\n${SALE}\n`,
        "a.bean": 'include "z.bean"\n',
        "y.bean": `;\n${buy(200)}\n`,
        "z.bean": `;\n${buy(100)}\n`,
      }),
    ).toBe(true);
  });

  // The lexer reads `2026/03/02` and `2026-3-2` as the same day (w31-routine/107).
  it.each(["2026/03/02", "2026-3-2", "﻿2026-03-02"])(
    "sees an included lot dated %j as the same day",
    (date) => {
      expect(
        rebooks({
          "main.bean": MAIN,
          "lots.bean": `${buy(200).replace("2026-03-02", date)}\n${OPENS}\n`,
        }),
      ).toBe(true);
    },
  );

  // w31-routine/564: date-glued, indented, and syntax-recovered transactions.
  it.each([
    ["date-glued * flag", '2026-03-02* "buy at 200"'],
    ["date-and-string-glued *", '2026-03-02*"buy at 200"'],
    ["date-glued ! flag", '2026-03-02! "buy at 200"'],
    ["date-glued txn", '2026-03-02txn "buy at 200"'],
    ["date-glued capital flag", '2026-03-02P "buy at 200"'],
    ["BOM + date-glued *", '\uFEFF2026-03-02* "buy at 200"'],
    ["indented", '  2026-03-02 * "buy at 200"'],
    ["indented + date-glued", '  2026-03-02* "buy at 200"'],
    ["syntax-recovered //", '// 2026-03-02 * "buy at 200"'],
    ["syntax-recovered #tag + date-glued", '#review 2026-03-02* "buy at 200"'],
  ])("sees a %s same-day buy across files", (_label, header) => {
    expect(
      rebooks({
        "main.bean": MAIN.replace(
          '2026-03-02 * "buy at 100"',
          '2026-03-02* "buy at 100"',
        ),
        "lots.bean": `${buy(200).replace('2026-03-02 * "buy at 200"', header)}\n\n${OPENS}\n`,
      }),
    ).toBe(true);
  });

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
    expect(rebooks(files)).toBe(false);
  });
});

/**
 * w31-routine/331: of two pads of one account on one day, stock's pad plugin pads from
 * the one on the later line, whatever the file, and the engine from the one it
 * loads last. With `b.bean` padding from `Equity:Other` on line 1 and
 * `main.bean` from `Equity:Open` on line 8, stock books the padding to
 * `Equity:Open` and the engine to `Equity:Other`. The live engine checks are
 * `verifyCrossFilePadSource` in `scripts/verify-rustledger.ts`.
 */
describe("stockOrderedSource: when two files pad one account on one day", () => {
  const pad = (source: string, date = "2026-01-04") =>
    `${date} pad Assets:Cash ${source}`;
  const main = (...pads: string[]) =>
    [
      'include "b.bean"',
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Equity:Open",
      "2026-01-01 open Equity:Other",
      "",
      ...pads,
      "2026-01-11 balance Assets:Cash  -3.80 USD",
      "",
    ].join("\n");
  const later = { "main.bean": main("", "", pad("Equity:Open")) };

  it("finds the file loaded later padding on a lower line from another source", () => {
    expect(rebooks({ ...later, "b.bean": `${pad("Equity:Other")}\n` })).toBe(
      true,
    );
  });

  it("finds it whatever order the file map lists the files in", () => {
    expect(rebooks({ "b.bean": `${pad("Equity:Other")}\n`, ...later })).toBe(
      true,
    );
  });

  // The lexer reads `2026/01/04` and `2026-1-4` as the same day (w31-routine/107).
  it.each(["2026/01/04", "2026-1-4", "﻿2026-01-04"])(
    "sees an included pad dated %j as the same day",
    (date) => {
      expect(
        rebooks({ ...later, "b.bean": `${pad("Equity:Other", date)}\n` }),
      ).toBe(true);
    },
  );

  // Stock's loader reads `main.bean`'s includes before `a.bean`'s, so of two
  // pads on one line `b.bean`'s, from `Equity:Other`, is the last it meets;
  // the engine loads `c.bean` last (w31-routine/375).
  it("finds pads tied on one line against stock's breadth-first file order", () => {
    expect(
      rebooks({
        "main.bean": main().replace(
          'include "b.bean"',
          'include "a.bean"\ninclude "c.bean"',
        ),
        "a.bean": 'include "b.bean"\n',
        "b.bean": `${pad("Equity:Other")}\n`,
        "c.bean": `${pad("Equity:Open")}\n`,
      }),
    ).toBe(true);
  });

  it("sees a pad written with tabs and a comment", () => {
    expect(
      rebooks({
        ...later,
        "b.bean": "2026-01-04\tpad\tAssets:Cash\tEquity:Other ; moved\n",
      }),
    ).toBe(true);
  });

  // w31-routine/564: date-glued, indented, and syntax-recovered pads.
  it.each([
    ["date-glued", "2026-01-04pad Assets:Cash Equity:Other"],
    ["indented", "  2026-01-04 pad Assets:Cash Equity:Other"],
    ["indented + date-glued", "  2026-01-04pad Assets:Cash Equity:Other"],
    ["syntax-recovered", "// 2026-01-04 pad Assets:Cash Equity:Other"],
  ])("sees a %s pad across files", (_label, line) => {
    expect(rebooks({ ...later, "b.bean": `${line}\n` })).toBe(true);
  });

  it.each([
    [
      "twin pads, whose padding names the twin stock pads from (w31-routine/330)",
      { ...later, "b.bean": `${pad("Equity:Open")}\n` },
    ],
    [
      "an included pad on a higher line, where load order is line order",
      { ...later, "b.bean": `\n\n\n\n\n\n\n\n\n${pad("Equity:Other")}\n` },
    ],
    [
      "pads on two days",
      { ...later, "b.bean": `${pad("Equity:Other", "2026-01-05")}\n` },
    ],
    [
      "pads of two accounts",
      {
        ...later,
        "b.bean": `${pad("Equity:Other").replace("Cash", "Bank")}\n`,
      },
    ],
    [
      "two last pads, stock's and the engine's, from one source",
      {
        "main.bean": main(pad("Equity:Other")),
        "b.bean": `${pad("Equity:Open")}\n${pad("Equity:Other")}\n`,
      },
    ],
    [
      "one file",
      { "main.bean": main(pad("Equity:Other"), pad("Equity:Open")) },
    ],
  ])("leaves the engine's padding for %s", (_name, files) => {
    expect(rebooks(files)).toBe(false);
  });
});

/**
 * w31-routine/375: of two balances of a padded account on one day, stock's pad plugin
 * fills the pad for the one it meets first, by line whatever the file, and the
 * engine for the one it loads first. With `main.bean` asserting 80.00 USD on
 * line 14 and `stmt.bean` 180.00 USD on line 1, stock pads 200.00 USD and the
 * engine 100.00 USD. The live engine checks are `verifyCrossFileBalancePad` in
 * `scripts/verify-rustledger.ts`.
 */
describe("stockOrderedSource: when two files assert a padded account on one day", () => {
  const balance = (amount: string, date = "2026-02-01") =>
    `${date} balance Assets:Cash ${amount}`;
  const main = (include: "above" | "below", pad = "2026-01-10") =>
    [
      'option "operating_currency" "USD"',
      ...(include === "above" ? ['include "stmt.bean"'] : []),
      "",
      "2026-01-01 open Assets:Cash USD,EUR",
      "2026-01-01 open Equity:Opening",
      "2026-01-01 open Expenses:Food USD",
      "",
      `${pad} pad Assets:Cash Equity:Opening`,
      "",
      '2026-01-15 * "Cafe" "lunch"',
      "  Expenses:Food  20.00 USD",
      "  Assets:Cash",
      "",
      balance("80.00 USD"),
      ...(include === "below" ? ['include "stmt.bean"'] : []),
      "",
    ].join("\n");
  const repro = {
    "main.bean": main("above"),
    "stmt.bean": `${balance("180.00 USD")}\n`,
  };

  it("finds the note's repro, an included balance on a lower line", () => {
    expect(rebooks(repro)).toBe(true);
  });

  it("finds it with the include below the entries", () => {
    expect(
      rebooks({ "main.bean": main("below"), "stmt.bean": repro["stmt.bean"] }),
    ).toBe(true);
  });

  it("finds it whatever order the file map lists the files in", () => {
    expect(
      rebooks({ "stmt.bean": repro["stmt.bean"], "main.bean": main("above") }),
    ).toBe(true);
  });

  // The lexer reads `2026/02/01` and `2026-2-1` as the same day (w31-routine/107).
  it.each(["2026/02/01", "2026-2-1", "﻿2026-02-01"])(
    "sees an included balance dated %j as the same day",
    (date) => {
      expect(
        rebooks({
          "main.bean": main("above"),
          "stmt.bean": `${balance("180.00 USD", date)}\n`,
        }),
      ).toBe(true);
    },
  );

  it("sees a balance written with tabs, a tolerance and a comment", () => {
    expect(
      rebooks({
        "main.bean": main("above"),
        "stmt.bean":
          "2026-02-01\tbalance\tAssets:Cash\t180.00 ~ 0.01\tUSD ; bank\n",
      }),
    ).toBe(true);
  });

  // w31-routine/564: date-glued, indented, and syntax-recovered balances and pads.
  it.each([
    ["date-glued", "2026-02-01balance Assets:Cash 180.00 USD"],
    ["BOM + date-glued", "\uFEFF2026-02-01balance Assets:Cash 180.00 USD"],
    ["indented", "  2026-02-01 balance Assets:Cash 180.00 USD"],
    ["indented + date-glued", "  2026-02-01balance Assets:Cash 180.00 USD"],
    ["syntax-recovered", "// 2026-02-01 balance Assets:Cash 180.00 USD"],
  ])("sees a %s balance across files", (_label, line) => {
    expect(
      rebooks({
        "main.bean": main("above").replace(
          "2026-01-10 pad Assets:Cash Equity:Opening",
          "2026-01-10pad Assets:Cash Equity:Opening",
        ),
        "stmt.bean": `${line}\n`,
      }),
    ).toBe(true);
  });

  // Stock's loader reads `main.bean`'s includes before `a.bean`'s, so of two
  // balances on one line `b.bean`'s comes first; the engine loads `c.bean`
  // first (w31-routine/374).
  it("breaks a tie on one line by stock's breadth-first file order", () => {
    const tie = (b: string, c: string) =>
      rebooks({
        "main.bean": [
          'include "a.bean"',
          'include "b.bean"',
          "2026-01-01 open Assets:Cash USD",
          "2026-01-01 open Equity:Opening",
          "2026-01-10 pad Assets:Cash Equity:Opening",
          "",
        ].join("\n"),
        "a.bean": 'include "c.bean"\n',
        "b.bean": `;\n;\n${balance(b)}\n`,
        "c.bean": `;\n;\n${balance(c)}\n`,
      });
    expect(tie("80.00 USD", "180.00 USD")).toBe(true);
    expect(tie("80.00 USD", "80 USD")).toBe(false);
  });

  it.each([
    [
      "twin balances, which pad alike in any order",
      { "main.bean": main("above"), "stmt.bean": `${balance("80.00 USD")}\n` },
    ],
    [
      "one amount written two ways",
      { "main.bean": main("above"), "stmt.bean": `${balance("80 USD")}\n` },
    ],
    [
      "one amount under two tolerances",
      {
        "main.bean": main("above"),
        "stmt.bean": `${balance("80.00 ~ 0.50 USD")}\n`,
      },
    ],
    [
      "an included balance on a higher line, where load order is line order",
      {
        "main.bean": main("above"),
        "stmt.bean": `${"\n".repeat(20)}${balance("180.00 USD")}\n`,
      },
    ],
    [
      "balances on two days",
      {
        "main.bean": main("above"),
        "stmt.bean": `${balance("180.00 USD", "2026-02-02")}\n`,
      },
    ],
    [
      "balances in two currencies",
      { "main.bean": main("above"), "stmt.bean": `${balance("180.00 EUR")}\n` },
    ],
    [
      "balances of two accounts",
      {
        "main.bean": main("above"),
        "stmt.bean": `${balance("180.00 USD").replace("Cash", "Bank")}\n`,
      },
    ],
    [
      "an account no file pads",
      {
        "main.bean": main("above").replace(/^.* pad .*$/mu, ""),
        "stmt.bean": `${balance("180.00 USD")}\n`,
      },
    ],
    [
      "a pad on the balances' day, which comes after them",
      {
        "main.bean": main("above", "2026-02-01"),
        "stmt.bean": `${balance("180.00 USD")}\n`,
      },
    ],
    [
      "one file",
      {
        "main.bean": main("below").replace(
          'include "stmt.bean"',
          balance("180.00 USD"),
        ),
      },
    ],
    [
      "a file nothing includes",
      {
        "main.bean": main("below").replace('include "stmt.bean"', ""),
        "stmt.bean": `${balance("180.00 USD")}\n`,
      },
    ],
  ])("leaves the engine's padding for %s", (_name, files) => {
    expect(rebooks(files)).toBe(false);
  });
});

describe("stockOrderedSource", () => {
  it("writes the loaded entries as one file in stock's order", () => {
    const lots = stockOrderedSource(FILES, "main.bean")!;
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
    const lots = stockOrderedSource(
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
      stockOrderedSource(
        { "main.bean": `${OPENS}\n${buy(200)}\n` },
        "main.bean",
      ),
    ).toBeUndefined();
  });

  // w31-routine/564: entry-point options and plugins written without space,
  // indented, BOM-prefixed, syntax-recovered, or multiline must stay in the
  // stock-ordered file at column 0 with their original line origins.
  it("preserves no-space, indented, BOM-prefixed, recovered, and multiline options/plugins", () => {
    const main = [
      '\uFEFFoption"booking_method" "LIFO"',
      '  option "name_assets" "Actifs"',
      '// option "operating_currency" "USD"',
      'plugin"beancount.plugins.auto_accounts"',
      '  plugin "beancount.plugins.implicit_prices" "line1',
      '  line2"',
      'option "title" "ignored" extra',
      'include "lots.bean"',
      "",
      buy(100).replaceAll("Assets:", "Actifs:"),
      SALE.replaceAll("Assets:", "Actifs:"),
      "",
    ].join("\n");
    const lotsFile = `${buy(200).replaceAll("Assets:", "Actifs:")}\n${OPENS.replaceAll("Assets:", "Actifs:")}\n`;
    const lots = stockOrderedSource(
      { "main.bean": main, "lots.bean": lotsFile },
      "main.bean",
    )!;
    expect(lots).toBeDefined();
    const lines = lots.files[STOCK_ORDER_ENTRY_POINT]!.split("\n");
    // An indented declaration is read with its indent moved past its
    // keyword, every column kept (w6/m14).
    expect(lines.slice(0, 6)).toEqual([
      'option"booking_method" "LIFO"',
      'option   "name_assets" "Actifs"',
      'option    "operating_currency" "USD"',
      'plugin"beancount.plugins.auto_accounts"',
      'plugin   "beancount.plugins.implicit_prices" "line1',
      '  line2"',
    ]);
    expect(lots.files[STOCK_ORDER_ENTRY_POINT]).not.toContain("ignored");
    expect(lots.origins.slice(0, 6)).toEqual([
      { file: "main.bean", line: 1 },
      { file: "main.bean", line: 2 },
      { file: "main.bean", line: 3 },
      { file: "main.bean", line: 4 },
      { file: "main.bean", line: 5 },
      { file: "main.bean", line: 6 },
    ]);
  });

  it("unindents and recovers cross-file buys with their postings and line origins", () => {
    const lots = stockOrderedSource(
      {
        "main.bean": [
          'option"booking_method" "FIFO"',
          'include "b.bean"',
          'include "a.bean"',
          OPENS,
          SALE,
          "",
        ].join("\n"),
        "b.bean": [
          "; 1",
          "; 2",
          "; 3",
          "",
          '  2026-03-02* "buy at 100"',
          "  Assets:Broker   5 QAVTI {100 USD}",
          "  Equity:Funding  -500 USD",
          "",
        ].join("\n"),
        "a.bean": [
          '// 2026-03-02* "buy at 200"',
          "  Assets:Broker   5 QAVTI {200 USD}",
          "  Equity:Funding  -1000 USD",
          "",
        ].join("\n"),
      },
      "main.bean",
    )!;
    expect(lots).toBeDefined();
    const lines = lots.files[STOCK_ORDER_ENTRY_POINT]!.split("\n");
    const aHeader = lines.findIndex((line) => line.includes('"buy at 200"'));
    const bHeader = lines.findIndex((line) => line.includes('"buy at 100"'));
    expect(aHeader).toBeGreaterThan(-1);
    expect(bHeader).toBeGreaterThan(aHeader);
    expect(lines[aHeader]).toMatch(/^2026-03-02/u);
    expect(lines[bHeader]).toBe('2026-03-02  * "buy at 100"');
    expect(lines[bHeader + 2]).toBe("  Assets:Broker   5 QAVTI {100 USD}");
    expect(lots.origins[aHeader]).toEqual({ file: "a.bean", line: 1 });
    expect(lots.origins[bHeader]).toEqual({ file: "b.bean", line: 5 });
    expect(lots.origins[bHeader + 2]).toEqual({ file: "b.bean", line: 6 });
  });
});

describe("rebookInStockOrder", () => {
  const lots = stockOrderedSource(FILES, "main.bean")!;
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

  // w31-routine/369: the engine's `implicit_prices` draws from the postings as it
  // booked them, so the prices of the files as written are those of its own
  // order. Both parses list the written price.
  describe("the prices implicit_prices drew", () => {
    const quote = (number: string, date = "2026-03-02"): DirectiveJson => ({
      type: "price",
      date,
      currency: "QAVTI",
      amount: usd(number),
    });
    const written = quote("150");
    const bothDrew = quote("100");
    const close: DirectiveJson = {
      type: "close",
      date: "2026-03-02",
      account: "Equity:Funding",
    };
    const asWritten = (prices: DirectiveJson[]) => ({
      ...raw,
      directives: [
        raw.directives[0]!,
        raw.directives[1]!,
        ...prices,
        close,
        raw.directives[2]!,
      ],
    });
    const prices = (directives: DirectiveJson[]) =>
      directives.flatMap((directive) =>
        directive.type === "price"
          ? [`${directive.date} ${directive.amount.number}`]
          : [directive.type],
      );

    it("takes them from the stock-ordered parse", () => {
      const onlyHere = quote("90");
      const booked = rebookInStockOrder(
        asWritten([written, bothDrew, onlyHere]),
        {
          ...stock,
          directives: [
            stock.directives[0]!,
            stock.directives[1]!,
            quote("150"),
            quote("200"),
            quote("100"),
            stock.directives[2]!,
            quote("120", "2026-04-01"),
          ],
        },
        lots,
      )!;
      // The engine's own stay where it lists them, a drawn price only it
      // lists goes, and stock's close its day, before the day's close.
      expect(prices(booked.directives)).toEqual([
        "transaction",
        "transaction",
        "2026-03-02 150",
        "2026-03-02 100",
        "2026-03-02 200",
        "close",
        "transaction",
        "2026-04-01 120",
      ]);
      expect(booked.directives[2]).toBe(written);
      expect(booked.directives[3]).toBe(bothDrew);
    });

    it("drops the last of a price the stock-ordered parse lists once", () => {
      const twice = quote("150");
      const booked = rebookInStockOrder(
        asWritten([written, twice]),
        { ...stock, directives: [...stock.directives, quote("150")] },
        lots,
      )!;
      expect(booked.directives.filter((d) => d.type === "price")).toEqual([
        written,
      ]);
      expect(booked.directives[2]).toBe(written);
    });

    it("keeps them as listed where both parses list the same ones", () => {
      const drewToo = quote("200");
      const { directives } = asWritten([written, bothDrew, drewToo]);
      const booked = rebookInStockOrder(
        asWritten([written, bothDrew, drewToo]),
        {
          ...stock,
          directives: [
            ...stock.directives,
            quote("150"),
            quote("200"),
            quote("100"),
          ],
        },
        lots,
      )!;
      expect(prices(booked.directives)).toEqual(prices(directives));
      expect(booked.directives.filter((d) => d.type === "price")).toEqual([
        written,
        bothDrew,
        drewToo,
      ]);
    });
  });
});

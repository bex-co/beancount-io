import type { DirectiveJson } from "@rustledger/wasm";
import {
  markUnbookedDirective,
  markUncategorizedDirective,
} from "../plugins/provenance";
import { restoreStockPerUnitFigures } from "../stock-per-unit";
import {
  isPlainPrint,
  isPrint,
  stockPrintResult,
  stockPrintText,
} from "../stock-print";

/**
 * w31-routine/322: plain BQL `PRINT` writes what stock beanquery 0.2.0 prints. The
 * stream is the snapshot's for the note's repro (WASM-free); each expected
 * line is stock's `PRINT` of the same source with its spaces collapsed. The
 * live check through the shell is `scripts/stock-print.ts`.
 */

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

const FILES = {
  "main.bean": [
    'option "operating_currency" "USD"',
    "2026-01-01 commodity VTI",
    '  name: "Vanguard \\"Total\\" Market"',
    "2026-01-01 open Assets:Cash USD",
    '  institution: "Bank"',
    "",
  ].join("\n"),
};

function repro(): DirectiveJson[] {
  return [
    {
      type: "open",
      date: "2026-01-01",
      account: "Assets:Cash",
      currencies: ["USD"],
      meta: { institution: "Bank" },
    },
    {
      type: "open",
      date: "2026-01-01",
      account: "Assets:Broker",
      currencies: ["VTI", "USD"],
      booking: "FIFO",
    },
    {
      type: "commodity",
      date: "2026-01-01",
      currency: "VTI",
      meta: { name: 'Vanguard "Total" Market' },
    },
    {
      type: "transaction",
      date: "2026-01-02",
      flag: "*",
      payee: 'Cafe "Q"',
      narration: "Latte \\ x",
      tags: ["t1"],
      links: ["l1"],
      postings: [
        {
          account: "Expenses:Food",
          units: { number: "4.50", currency: "USD" },
          meta: { pm: true },
        },
        {
          account: "Assets:Cash",
          units: { number: "-4.50", currency: "USD" },
          flag: "!",
        },
      ],
      meta: { memo: "hi" },
    },
    {
      type: "transaction",
      date: "2026-01-03",
      flag: "*",
      narration: "Buy",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Broker",
          units: { number: "10", currency: "VTI" },
          cost: {
            number: { kind: "per_unit", value: "150.00" },
            currency: "USD",
            date: "2026-01-03",
            label: "lot1",
          },
          price: { number: "151", currency: "USD" },
        },
        {
          account: "Equity:Opening",
          units: { number: "-1500.00", currency: "USD" },
        },
      ],
    },
    {
      type: "transaction",
      date: "2026-01-05",
      flag: "*",
      narration: "Sell",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Broker",
          units: { number: "-4", currency: "VTI" },
          cost: {
            number: { kind: "per_unit", value: "150.00" },
            currency: "USD",
            date: "2026-01-03",
            label: "lot1",
          },
          price: { number: "160.00", currency: "USD" },
        },
        {
          account: "Assets:Cash",
          units: { number: "640.00", currency: "USD" },
        },
        {
          account: "Income:Gains",
          units: { number: "-40.00", currency: "USD" },
        },
      ],
    },
    {
      type: "balance",
      date: "2026-01-06",
      account: "Assets:Cash",
      amount: { number: "635.50", currency: "USD" },
      tolerance: "0.01",
    },
    {
      type: "custom",
      date: "2026-01-10",
      custom_type: "budget",
      values: [
        { type: "account", value: "Expenses:Food" },
        { type: "string", value: "monthly" },
        { type: "amount", value: { number: "40.00", currency: "USD" } },
      ],
    },
    {
      type: "pad",
      date: "2026-01-12",
      account: "Assets:Cash",
      source_account: "Equity:Opening",
    },
    {
      type: "transaction",
      date: "2026-01-12",
      flag: "P",
      narration:
        "(Padding inserted for Balance of 700.00 USD for difference 64.50 USD)",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Cash",
          units: { number: "64.50", currency: "USD" },
        },
        {
          account: "Equity:Opening",
          units: { number: "-64.50", currency: "USD" },
        },
      ],
    },
  ];
}

/** Each row's lines, with the spaces that align a column collapsed to one. */
function printed(directives: DirectiveJson[], files = FILES): string[][] {
  const result = stockPrintResult(directives, files, "main.bean");
  expect(result.columns).toEqual(["directive"]);
  expect(result.errors).toEqual([]);
  return result.rows.map(([cell]) => {
    expect(typeof cell).toBe("string");
    expect(cell as string).toMatch(/\n$/);
    return (cell as string)
      .replace(/\n$/, "")
      .split("\n")
      .map((line) => line.replace(/(\S) {2,}/g, "$1 ").trimEnd());
  });
}

describe("isPlainPrint", () => {
  it.each(["PRINT", "print", " PrInT ;", "PRINT\n"])("reads %p", (query) => {
    expect(isPlainPrint(query)).toBe(true);
  });

  it.each([
    "PRINT FROM year = 2026",
    "PRINT FROM CLOSE ON 2026-01-03",
    "SELECT * FROM entries",
    "PRINTS",
  ])("leaves %p to the engine", (query) => {
    expect(isPlainPrint(query)).toBe(false);
  });

  it.each([
    ["PRINT FROM year = 2026", true],
    [" print from close on 2026-01-03;", true],
    ["SELECT * FROM entries", false],
    ["PRINTS", false],
  ])("reads %p as a PRINT statement: %p", (query, expected) => {
    expect(isPrint(query)).toBe(expected);
  });
});

describe("stockPrintResult", () => {
  it("prints each directive of the repro as stock does", () => {
    expect(printed(repro())).toEqual([
      ["2026-01-01 open Assets:Cash USD", '  institution: "Bank"'],
      ['2026-01-01 open Assets:Broker VTI,USD "FIFO"'],
      ["2026-01-01 commodity VTI", '  name: "Vanguard \\"Total\\" Market"'],
      [
        '2026-01-02 * "Cafe \\"Q\\"" "Latte \\\\ x" #t1 ^l1',
        '  memo: "hi"',
        "  Expenses:Food 4.50 USD",
        "    pm: TRUE",
        "  ! Assets:Cash -4.50 USD",
      ],
      [
        '2026-01-03 * "Buy"',
        '  Assets:Broker 10 VTI {150.00 USD, 2026-01-03, "lot1"} @ 151 USD',
        "  Equity:Opening -1500.00 USD",
      ],
      [
        '2026-01-05 * "Sell"',
        '  Assets:Broker -4 VTI {150.00 USD, 2026-01-03, "lot1"} @ 160.00 USD',
        "  Assets:Cash 640.00 USD",
        "  Income:Gains -40.00 USD",
      ],
      ["2026-01-06 balance Assets:Cash 635.50 ~ 0.01 USD"],
      ['2026-01-10 custom "budget" Expenses:Food "monthly" 40.00 USD'],
      ["2026-01-12 pad Assets:Cash Equity:Opening"],
      [
        '2026-01-12 P "(Padding inserted for Balance of 700.00 USD for difference 64.50 USD)"',
        "  Assets:Cash 64.50 USD",
        "  Equity:Opening -64.50 USD",
      ],
    ]);
  });

  it("keeps a failed sale without its postings and leaves out what stock never books", () => {
    const [, , , cafe, buy, sell] = repro() as Transaction[];
    markUnbookedDirective(sell!);
    markUnbookedDirective(cafe!);
    markUncategorizedDirective(cafe!);
    expect(printed([buy!, sell!, cafe!])).toEqual([
      [
        '2026-01-03 * "Buy"',
        '  Assets:Broker 10 VTI {150.00 USD, 2026-01-03, "lot1"} @ 151 USD',
        "  Equity:Opening -1500.00 USD",
      ],
      ['2026-01-05 * "Sell"'],
    ]);
  });

  it("keeps a number the source quoted in metadata quoted", () => {
    const entry = (number: string): DirectiveJson => ({
      type: "event",
      date: "2026-01-01",
      event_type: "location",
      value: "Paris",
      meta: { number },
    });
    const quoted = {
      "main.bean": '2026-01-01 event "location" "Paris"\n  number: "882882"\n',
    };
    const bare = {
      "main.bean": '2026-01-01 event "location" "Paris"\n  number: 882882\n',
    };
    expect(printed([entry("882882")], quoted)[0]).toContain(
      '  number: "882882"',
    );
    expect(printed([entry("882882")], bare)[0]).toContain("  number: 882882");
  });

  it("writes stock's per-unit figures for a total cost and a total price", () => {
    const directive: DirectiveJson = {
      type: "transaction",
      date: "2026-01-02",
      flag: "*",
      narration: "FX",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Stock",
          units: { number: "3", currency: "HOOL" },
          cost: {
            number: {
              kind: "per_unit",
              value: "33.333333333333333333333333333",
            },
            currency: "USD",
            date: "2026-01-02",
          },
        },
        {
          account: "Assets:EUR",
          units: { number: "90.00", currency: "EUR" },
          price: { number: "1.1111111111111111111111111111", currency: "USD" },
        },
        {
          account: "Assets:Cash",
          units: { number: "-200.00", currency: "USD" },
        },
      ],
    };
    restoreStockPerUnitFigures(
      [directive],
      [
        [0, 0, "33.33333333333333333333333333", null],
        [0, 1, null, "1.111111111111111111111111111"],
      ],
    );
    expect(printed([directive])[0]).toEqual([
      '2026-01-02 * "FX"',
      "  Assets:Stock 3 HOOL {33.33333333333333333333333333 USD, 2026-01-02}",
      "  Assets:EUR 90.00 EUR @ 1.111111111111111111111111111 USD",
      "  Assets:Cash -200.00 USD",
    ]);
  });

  it("writes a custom directive's whole numbers", () => {
    const custom = {
      type: "custom",
      date: "2026-01-09",
      custom_type: "c",
      values: [
        { type: "bool", value: true },
        { type: "int", value: "12" },
        { type: "number", value: "-1.50" },
      ],
    } as unknown as DirectiveJson;
    expect(printed([custom])).toEqual([
      ['2026-01-09 custom "c" TRUE 12 -1.50'],
    ]);
  });
});

describe("stockPrintText", () => {
  const text = (...cells: string[]) =>
    stockPrintText({
      columns: ["directive"],
      rows: cells.map((cell) => [cell]),
      errors: [],
    });

  // Each expectation is stock beanquery 0.2.0's PRINT of the same entries.
  it("opens with a blank line when the first entry is a commodity, as print_entries does", () => {
    expect(
      text(
        "2025-12-31 commodity HOOL\n",
        "2026-01-01 open Assets:Cash USD\n",
        "2026-01-01 close Assets:Cash\n",
      ),
    ).toBe(
      "\n2025-12-31 commodity HOOL\n" +
        "\n2026-01-01 open Assets:Cash USD\n" +
        "\n2026-01-01 close Assets:Cash\n",
    );
  });

  it("keeps a run of one type together and sets each transaction apart", () => {
    expect(
      text(
        "2026-01-01 open Assets:Cash USD\n",
        "2026-01-01 open Equity:Opening\n",
        '2026-01-02 * "A"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n',
        '2026-01-02 ! "B"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n',
        "2026-01-03 price HOOL 10 USD\n",
        "2026-01-03 price HOOL 11 USD\n",
        "2026-01-04 pad Assets:Cash Equity:Opening\n",
        '2026-01-04 P "(Padding)"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n',
        '2026-01-05 note Assets:Cash "n"\n',
      ),
    ).toBe(
      "2026-01-01 open Assets:Cash USD\n" +
        "2026-01-01 open Equity:Opening\n" +
        '\n2026-01-02 * "A"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n' +
        '\n2026-01-02 ! "B"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n' +
        "\n2026-01-03 price HOOL 10 USD\n" +
        "2026-01-03 price HOOL 11 USD\n" +
        "\n2026-01-04 pad Assets:Cash Equity:Opening\n" +
        '\n2026-01-04 P "(Padding)"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n' +
        '\n2026-01-05 note Assets:Cash "n"\n',
    );
  });

  it("ends each directive with one newline and prints nothing for no entries", () => {
    expect(text("2026-01-01 open Assets:Cash USD")).toBe(
      "2026-01-01 open Assets:Cash USD\n",
    );
    expect(text()).toBe("");
  });

  // 0.25's own PRINT opens a transaction's row with a blank line (w6/m14).
  it("reads the engine's leading blank line as stock's gap, not one more", () => {
    expect(
      text(
        "2026-01-01 open Assets:Cash USD\n",
        '\n2026-01-02 * "A"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n',
        "\n2026-01-03 balance Assets:Cash 1 USD\n",
      ),
    ).toBe(
      "2026-01-01 open Assets:Cash USD\n" +
        '\n2026-01-02 * "A"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n' +
        "\n2026-01-03 balance Assets:Cash 1 USD\n",
    );
  });
});

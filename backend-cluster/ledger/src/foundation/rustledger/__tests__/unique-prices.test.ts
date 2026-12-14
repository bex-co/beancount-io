import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { reconcileUniquePriceErrors } from "../unique-prices";

/**
 * w21/735: rustledger's unique_prices raises "Duplicate price for …" for every
 * same-day repeat, equal ones too, without a location; Beancount raises
 * "Disagreeing price entries" once per pair and day, only when they disagree.
 * The booked stream and the engine's errors are scripted here (WASM-free), as
 * rustledger returns them.
 */
const price = (date: string, number: string, quote = "USD"): DirectiveJson => ({
  type: "price",
  date,
  currency: "VTI",
  amount: { number, currency: quote },
});
const duplicate = (date: string, quote = "USD"): BeancountError => ({
  message: `Duplicate price for VTI/${quote} on ${date}`,
  code: "PLUGIN",
  phase: "plugin",
  hint: null,
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
});
const UNIQUE = 'plugin "beancount.plugins.unique_prices"\n';
/** The reconciled errors over `source` as the ledger's one file. */
const check = (
  errors: BeancountError[],
  directives: DirectiveJson[],
  source: string,
) =>
  reconcileUniquePriceErrors(
    errors,
    directives,
    { "main.bean": source },
    "main.bean",
  ).map((error) => [error.file, error.line, error.message]);

describe("reconcileUniquePriceErrors", () => {
  it("raises nothing for equal prices, however they are written", () => {
    const source = [
      UNIQUE,
      "2024-01-08 price VTI 100 USD",
      "2024-01-08 price VTI 100.00 USD",
    ].join("\n");
    expect(
      check(
        [duplicate("2024-01-08")],
        [price("2024-01-08", "100"), price("2024-01-08", "100.00")],
        source,
      ),
    ).toEqual([]);
  });

  it("raises one error per disagreeing day, where bean-check does", () => {
    // Beancount keeps the last entry of each number and names the first's.
    const source = [
      UNIQUE,
      "2024-01-09 price VTI 100 USD",
      "2024-01-09 price VTI 101 USD",
      "2024-01-09 price VTI 100 USD",
      "2024-01-10 price VTI 5 EUR",
      "2024-01-10 price VTI 6 USD",
    ].join("\n");
    expect(
      check(
        [duplicate("2024-01-09"), duplicate("2024-01-09")],
        [
          price("2024-01-09", "100"),
          price("2024-01-09", "101"),
          price("2024-01-09", "100"),
          price("2024-01-10", "5", "EUR"),
          price("2024-01-10", "6"),
        ],
        source,
      ),
    ).toEqual([["main.bean", 5, "Disagreeing price entries"]]);
  });

  it("places an implicit price on its transaction's line", () => {
    const source = [
      'plugin "beancount.plugins.implicit_prices"',
      UNIQUE,
      '2024-01-09 * "Buy"',
      "  Assets:Broker  1 VTI {401 USD}",
      "  Assets:Cash",
      "2024-01-09 price VTI 405 USD",
      '2024-01-10 * "Buy total"',
      "  ! Assets:Broker  2 VTI {{810 USD}}",
      "  Assets:Cash",
      "2024-01-10 price VTI 405 USD",
      "2024-01-10 price VTI 406 USD",
    ].join("\n");
    // The engine streams its implicit prices after the day's explicit ones.
    expect(
      check(
        [duplicate("2024-01-09"), duplicate("2024-01-10")],
        [
          price("2024-01-09", "405"),
          price("2024-01-09", "401"),
          price("2024-01-10", "405"),
          price("2024-01-10", "406"),
          price("2024-01-10", "405"),
        ],
        source,
      ),
    ).toEqual([
      ["main.bean", 4, "Disagreeing price entries"],
      ["main.bean", 11, "Disagreeing price entries"],
    ]);
  });

  it("sorts the day by line, not file, as Beancount does", () => {
    const files = {
      "main.bean": `${UNIQUE}include "other.bean"\n\n2024-01-09 price VTI 100 USD\n`,
      "other.bean":
        "2024-01-09 price VTI 101 USD\n2024-01-09 price VTI 100 USD\n",
    };
    expect(
      reconcileUniquePriceErrors(
        [duplicate("2024-01-09")],
        [
          price("2024-01-09", "100"),
          price("2024-01-09", "101"),
          price("2024-01-09", "100"),
        ],
        files,
        "main.bean",
      ).map((error) => [error.file, error.line]),
    ).toEqual([["other.bean", 1]]);
  });

  // w31-routine/107: stock's lexer reads `2024/01/09` and `2024-1-9` as dates; the
  // engine names the day `2024-01-09`.
  it.each(["2024/01/09", "2024-1-9"])(
    "places a disagreement whose prices are dated %s",
    (date) => {
      const prices = [`${date} price VTI 100 USD`, `${date} price VTI 101 USD`];
      const stream = [price("2024-01-09", "100"), price("2024-01-09", "101")];
      expect(
        check(
          [duplicate("2024-01-09")],
          stream,
          [UNIQUE, ...prices].join("\n"),
        ),
      ).toEqual([["main.bean", 3, "Disagreeing price entries"]]);
      // Judged as the source writes them when implicit_prices runs after.
      const source = [
        'plugin "beancount.plugins.unique_prices"',
        'plugin "beancount.plugins.implicit_prices"',
        ...prices,
      ].join("\n");
      expect(check([duplicate("2024-01-09")], stream, source)).toEqual([
        ["main.bean", 3, "Disagreeing price entries"],
      ]);
    },
  );

  it("names the pair and day when the source does not show the prices", () => {
    expect(
      check(
        [duplicate("2024-01-09")],
        [price("2024-01-09", "100"), price("2024-01-09", "101")],
        UNIQUE,
      ),
    ).toEqual([
      [null, null, "Disagreeing price entries (VTI/USD on 2024-01-09)"],
    ]);
  });

  it("leaves every other error alone", () => {
    const other = { ...duplicate("2024-01-09"), message: "Unknown account" };
    expect(check([other], [], "")).toEqual([[null, null, "Unknown account"]]);
  });
});

// w21/754: Beancount's unique_prices sees implicit_prices' prices only when
// that plugin runs first; pedantic carries none of its own.
describe("reconcileUniquePriceErrors and plugin order", () => {
  const body = [
    "2026-10-20 price VTI 101.00 USD",
    '2026-10-20 * "Buy"',
    "  Assets:Broker  1 VTI {100.00 USD}",
    "  Assets:Cash  -100.00 USD",
  ];
  // The stream holds the written price and the buy's implicit one.
  const stream = [price("2026-10-20", "101.00"), price("2026-10-20", "100.00")];
  const run = (...plugins: string[]) =>
    check(
      [],
      stream,
      [
        ...plugins.map((name) => `plugin "beancount.plugins.${name}"`),
        ...body,
      ].join("\n"),
    );

  it("ignores the buy's price when the check runs before implicit_prices", () => {
    expect(run("unique_prices", "implicit_prices")).toEqual([]);
    expect(run("pedantic", "implicit_prices")).toEqual([]);
  });

  it("refuses the disagreement when implicit_prices runs first", () => {
    expect(run("implicit_prices", "unique_prices")).toEqual([
      ["main.bean", 3, "Disagreeing price entries"],
    ]);
  });

  // w31-routine/155: `auto` runs implicit_prices at its place.
  it("reads auto as implicit_prices", () => {
    expect(run("auto", "unique_prices")).toEqual([
      ["main.bean", 3, "Disagreeing price entries"],
    ]);
    expect(run("unique_prices", "auto")).toEqual([]);
  });
});

// w31-routine/608: writtenPrices() and disagreementLocator() must evaluate
// Beancount arithmetic expressions, leading +, trailing ., date/currency-glued
// tokens, and all [A-Z] posting flags.
describe("reconcileUniquePriceErrors arithmetic, glued syntax, and [A-Z] flags (w31-routine/608)", () => {
  const withOrder = (first: string, second: string, lines: string[]) =>
    [
      `plugin "beancount.plugins.${first}"`,
      `plugin "beancount.plugins.${second}"`,
      ...lines,
    ].join("\n") + "\n";

  it.each([
    [
      "addition expression",
      ["2026-01-02 price VTI 100 USD", "2026-01-02 price VTI 100 + 1 USD"],
      "101",
    ],
    [
      "parenthesized expression",
      ["2026-01-02 price VTI 100 USD", "2026-01-02 price VTI (100 + 1) USD"],
      "101",
    ],
    [
      "division expression (1 / 0.90 vs 1.10)",
      ["2026-01-02 price VTI 1.10 USD", "2026-01-02 price VTI 1 / 0.90 USD"],
      "1.111111111111111111111111111",
    ],
    [
      "leading unary +",
      ["2026-01-02 price VTI +100 USD", "2026-01-02 price VTI 101 USD"],
      "101",
    ],
    [
      "trailing decimal point",
      ["2026-01-02 price VTI 100. USD", "2026-01-02 price VTI 101 USD"],
      "101",
    ],
    [
      "date-glued price keyword",
      ["2026-01-02price VTI 100 USD", "2026-01-02 price VTI 101 USD"],
      "101",
    ],
    [
      "currency-glued amount",
      ["2026-01-02 price VTI 100 USD", "2026-01-02 price VTI 101USD"],
      "101",
    ],
    [
      "all-glued parenthesized expression",
      ["2026-01-02priceVTI(100+1)USD", "2026-01-02 price VTI 100 USD"],
      "101",
    ],
    [
      "currency-glued sum expression",
      ["2026-01-02 price VTI 100+1USD", "2026-01-02 price VTI 100 USD"],
      "101",
    ],
    [
      "base-glued unary +",
      ["2026-01-02 price VTI+101 USD", "2026-01-02 price VTI 100 USD"],
      "101",
    ],
  ])(
    "emits Disagreeing price entries when unique_prices precedes implicit_prices (%s)",
    (_, lines, secondNum) => {
      const source = withOrder("unique_prices", "implicit_prices", lines);
      const stream = [
        price("2026-01-02", "100"),
        price("2026-01-02", secondNum),
      ];
      expect(check([duplicate("2026-01-02")], stream, source)).toEqual([
        ["main.bean", 3, "Disagreeing price entries"],
      ]);
    },
  );

  it("emits Disagreeing price entries when pedantic precedes implicit_prices with arithmetic prices", () => {
    const addSource = withOrder("pedantic", "implicit_prices", [
      "2026-01-02 price VTI 100 USD",
      "2026-01-02 price VTI 100 + 1 USD",
    ]);
    expect(
      check(
        [],
        [price("2026-01-02", "100"), price("2026-01-02", "101")],
        addSource,
      ),
    ).toEqual([["main.bean", 3, "Disagreeing price entries"]]);

    const divSource = withOrder("pedantic", "implicit_prices", [
      "2026-01-02 price VTI 1.10 USD",
      "2026-01-02 price VTI 1 / 0.90 USD",
    ]);
    expect(
      check(
        [],
        [
          price("2026-01-02", "1.10"),
          price("2026-01-02", "1.111111111111111111111111111"),
        ],
        divSource,
      ),
    ).toEqual([["main.bean", 3, "Disagreeing price entries"]]);
  });

  it("emits zero errors for agreeing arithmetic prices when unique_prices precedes implicit_prices", () => {
    const pairs: Array<[string, string, string]> = [
      [
        "2026-01-02 price VTI 100 USD",
        "2026-01-02 price VTI 50 + 50 USD",
        "100",
      ],
      ["2026-01-02 price VTI 100 USD", "2026-01-02 price VTI +100. USD", "100"],
      [
        "2026-01-02 price VTI 0.3 USD",
        "2026-01-02 price VTI 0.1 + 0.2 USD",
        "0.3",
      ],
      [
        "2026-01-02 price VTI 1.111111111111111111111111111 USD",
        "2026-01-02 price VTI 1 / 0.90 USD",
        "1.111111111111111111111111111",
      ],
      [
        "2026-01-02priceVTI(50+50)USD",
        "2026-01-02 price VTI 100.00 USD",
        "100",
      ],
    ];
    for (const [firstLine, secondLine, value] of pairs) {
      const source = withOrder("unique_prices", "implicit_prices", [
        firstLine,
        secondLine,
      ]);
      expect(
        check(
          [duplicate("2026-01-02")],
          [price("2026-01-02", value), price("2026-01-02", value)],
          source,
        ),
      ).toEqual([]);
    }
  });

  it("still excludes @-derived implicit prices when unique_prices precedes implicit_prices", () => {
    const source = withOrder("unique_prices", "implicit_prices", [
      "2026-01-02 price VTI 100 + 1 USD",
      '2026-01-02 * "Buy"',
      "  A Assets:Broker  1 VTI @ 100 USD",
      "  Assets:Cash  -100 USD",
    ]);
    expect(
      check(
        [duplicate("2026-01-02")],
        [price("2026-01-02", "101"), price("2026-01-02", "100")],
        source,
      ),
    ).toEqual([]);
  });

  it("locates arithmetic price disagreements on the last occurrence of the first value", () => {
    const source = [
      UNIQUE.trim(),
      "2026-01-02 price VTI 100 + 1 USD",
      "2026-01-02 price VTI 102 USD",
      "2026-01-02 price VTI 50 + 51 USD",
    ].join("\n");
    expect(
      check(
        [duplicate("2026-01-02"), duplicate("2026-01-02")],
        [
          price("2026-01-02", "101"),
          price("2026-01-02", "102"),
          price("2026-01-02", "101"),
        ],
        source,
      ),
    ).toEqual([["main.bean", 4, "Disagreeing price entries"]]);
  });

  it("recognizes posting flag A (and other [A-Z] flags) with @ price when implicit_prices runs first", () => {
    const source = withOrder("implicit_prices", "unique_prices", [
      '2026-01-02 * "Buy"',
      "  A Assets:Broker  1 VTI @ 100 USD",
      "  Assets:Cash  -100 USD",
      "2026-01-02 price VTI 101 USD",
    ]);
    expect(
      check(
        [duplicate("2026-01-02")],
        [price("2026-01-02", "101"), price("2026-01-02", "100")],
        source,
      ),
    ).toEqual([["main.bean", 3, "Disagreeing price entries"]]);

    const exprSource = withOrder("implicit_prices", "unique_prices", [
      '2026-01-02 * "Buy expr"',
      "  A Assets:Broker  1 VTI @ (50 + 50) USD",
      "  Assets:Cash  -100 USD",
      "2026-01-02 price VTI 100 + 1 USD",
    ]);
    expect(
      check(
        [duplicate("2026-01-02")],
        [price("2026-01-02", "101"), price("2026-01-02", "100")],
        exprSource,
      ),
    ).toEqual([["main.bean", 3, "Disagreeing price entries"]]);
  });

  it("handles futures currencies, BOM-prefixed files, and ignores price text inside multiline strings", () => {
    const futuresSource = withOrder("unique_prices", "implicit_prices", [
      "2026-01-02 price /CL 100 /ES",
      "2026-01-02 price /CL 100 + 1 /ES",
    ]);
    expect(
      check(
        [],
        [
          {
            type: "price",
            date: "2026-01-02",
            currency: "/CL",
            amount: { number: "100", currency: "/ES" },
          },
          {
            type: "price",
            date: "2026-01-02",
            currency: "/CL",
            amount: { number: "101", currency: "/ES" },
          },
        ],
        futuresSource,
      ),
    ).toEqual([["main.bean", 3, "Disagreeing price entries"]]);

    const bomSource = `\uFEFF${withOrder("unique_prices", "implicit_prices", [
      "2026-01-02 price VTI 100 USD",
      "2026-01-02 price VTI 100 + 1 USD",
    ])}`;
    expect(
      check(
        [duplicate("2026-01-02")],
        [price("2026-01-02", "100"), price("2026-01-02", "101")],
        bomSource,
      ),
    ).toEqual([["main.bean", 3, "Disagreeing price entries"]]);

    const multilineStringSource = withOrder(
      "unique_prices",
      "implicit_prices",
      [
        '2026-01-02 * "Narration',
        "2026-01-02 price VTI 999 USD",
        'end"',
        "  Assets:Cash  10 USD",
        "  Income:Misc",
        "2026-01-02 price VTI 100 USD",
      ],
    );
    expect(
      check([], [price("2026-01-02", "100")], multilineStringSource),
    ).toEqual([]);
  });

  it("handles total-price @@ expressions, combined costs, # flag vs #tag, trailing U+2028 comments, and unincluded files", () => {
    const totalPriceSource = withOrder("implicit_prices", "unique_prices", [
      '2026-01-02 A "Total buy"',
      "  #tag-not-a-posting",
      "  Z Assets:Broker  2 VTI @@ (100 + 100) USD ; note\u2028more",
      "  Assets:Cash  -200 USD",
      "2026-01-02 price VTI 101 USD ; note\u2028end",
    ]);
    expect(
      check(
        [duplicate("2026-01-02")],
        [price("2026-01-02", "101"), price("2026-01-02", "100")],
        totalPriceSource,
      ),
    ).toEqual([["main.bean", 3, "Disagreeing price entries"]]);

    const combinedCostSource = withOrder("implicit_prices", "unique_prices", [
      '2026-01-02 * "Combined cost"',
      "  # Assets:Broker  2 VTI {100 # 2 USD}",
      "  Assets:Cash  -202 USD",
      "2026-01-02 price VTI 100 USD",
    ]);
    expect(
      check(
        [duplicate("2026-01-02")],
        [price("2026-01-02", "100"), price("2026-01-02", "101")],
        combinedCostSource,
      ),
    ).toEqual([["main.bean", 3, "Disagreeing price entries"]]);

    // Division by zero is malformed and ignored without throwing; unincluded
    // files are ignored when scanning written prices.
    const files = {
      "main.bean": withOrder("unique_prices", "implicit_prices", [
        "2026-01-02 price VTI 100 USD",
        "2026-01-02 price VTI 100 / 0 USD",
      ]),
      "unincluded.bean": "2026-01-02 price VTI 999 USD\n",
    };
    expect(
      reconcileUniquePriceErrors(
        [],
        [price("2026-01-02", "100")],
        files,
        "main.bean",
      ),
    ).toEqual([]);
  });
});

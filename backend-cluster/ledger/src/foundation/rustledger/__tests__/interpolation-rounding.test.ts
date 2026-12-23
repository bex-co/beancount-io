import {
  interpolationOptions,
  toleranceOptions,
  withStockCompoundUnits,
  withStockInterpolation,
} from "../interpolation-rounding";
import { parseableFiles } from "../parseable-files";

/**
 * w31-routine/199: stock rounds an elided posting to twice its currency's tolerance,
 * where `*` in `inferred_tolerance_default` is only the fallback for a
 * currency the transaction implies none for. rustledger 0.24.0 rounds with
 * the largest of the transaction's decimals, the currency's own default and
 * `*`, and only where the transaction writes the currency with decimals; it
 * ignores `use_precise_interpolation` and `infer_tolerance_from_cost`. Each
 * expected line is the number stock 3.2.3's `loader.load_file` books for it;
 * the live engine run is `scripts/interpolation-rounding.ts`.
 */
const OPENS = [
  "2026-01-01 open Assets:A",
  "2026-01-01 open Assets:B",
  "2026-01-01 open Equity:E",
  "",
];

/** A ledger with `options` and one transaction of `postings`. */
const ledger = (options: string[], postings: string[]): string =>
  [...options, ...OPENS, '2026-02-01 * "t"', ...postings, ""].join("\n");

const option = (name: string, value: string) => `option "${name}" "${value}"`;
const star = (value: string) =>
  option("inferred_tolerance_default", `*:${value}`);

/** The source's lines after the rewrite under its own entry point's options. */
const rewritten = (source: string): string[] =>
  withStockInterpolation(source, toleranceOptions(source)).split("\n");

/** The elided `Equity:E` line after the rewrite. */
const elided = (options: string[], postings: string[]): string =>
  rewritten(ledger(options, postings)).find((line) =>
    line.startsWith("  Equity:E"),
  )!;

describe("withStockInterpolation (w31-routine/199)", () => {
  it.each([
    ["*:0.005", "  Assets:A  20.057 USD", "  Equity:E  -20.057 USD"],
    ["*:0.005", "  Assets:A  1.4335 USD", "  Equity:E  -1.4335 USD"],
    ["*:0.005", "  Assets:A  10.123 EUR @ 1.1 USD", "  Equity:E  -11.14 USD"],
    ["*:0.1", "  Assets:A  20.057 USD", "  Equity:E  -20.057 USD"],
    ["*:0.1", "  Assets:A  10.123 EUR @ 1.1 USD", "  Equity:E  -11.1 USD"],
    ["*:0.005", "  Assets:A  80.00 EUR @ 1.0937 USD", "  Equity:E  -87.50 USD"],
  ])(
    "under %s books %s's elided leg as stock does",
    (value, posting, expected) => {
      const [currency, tolerance] = value.split(":");
      expect(
        elided(
          [option("inferred_tolerance_default", `${currency}:${tolerance}`)],
          [posting, "  Equity:E"],
        ),
      ).toBe(expected);
    },
  );

  it("takes the residual the other postings leave, the elided one anywhere", () => {
    const lines = rewritten(
      ledger(
        [star("0.005")],
        [
          "  Assets:A  3.333 USD",
          "  Assets:B  3.333 USD",
          "  Equity:E  -10 USD",
          "  Assets:A",
        ],
      ),
    );
    expect(lines.at(-2)).toBe("  Assets:A  3.334 USD");
  });

  it("rounds a converted leg with `*` when the transaction implies no tolerance for it", () => {
    // Half-even, as Python's `Decimal.quantize`: 0.125 → 0.12, 0.135 → 0.14.
    expect(
      elided([star("0.005")], ["  Assets:A  1.25 EUR @ 0.1 USD", "  Equity:E"]),
    ).toBe("  Equity:E  -0.12 USD");
    expect(
      elided([star("0.005")], ["  Assets:A  1.35 EUR @ 0.1 USD", "  Equity:E"]),
    ).toBe("  Equity:E  -0.14 USD");
  });

  it("rounds to the exponent of twice the tolerance, a whole number included", () => {
    expect(
      elided(
        [star("0.25")],
        ["  Assets:A  10.123 EUR @ 1.1 USD", "  Equity:E"],
      ),
    ).toBe("  Equity:E  -11.1 USD");
    // `*:5` doubles to 1E+1, so stock quantizes to tens.
    expect(
      elided([star("5")], ["  Assets:A  10.123 EUR @ 1.1 USD", "  Equity:E"]),
    ).toBe("  Equity:E  -10 USD");
  });

  it("widens with the currency's own default, which `*` never raises", () => {
    // `*:0.5` and `USD:0.005`: stock rounds to the cent, the engine to 1.
    expect(
      elided(
        [star("0.5"), option("inferred_tolerance_default", "USD:0.005")],
        ["  Assets:A  2.4632 USD", "  Assets:A  -212.37 USD", "  Equity:E"],
      ),
    ).toBe("  Equity:E  209.91 USD");
  });

  it("rounds with the smallest tolerance under use_precise_interpolation", () => {
    expect(
      elided(
        [option("use_precise_interpolation", "TRUE")],
        [
          "  Assets:A  -401.87 EUR",
          "  Assets:A  368.51 EUR",
          "  Equity:E",
          "  Assets:A  -466.8 EUR",
        ],
      ),
    ).toBe("  Equity:E  500.16 EUR");
  });

  it("widens with costs and prices under infer_tolerance_from_cost", () => {
    // 0.005 × 574.0 is capped at 0.5, so the quantum is 1.
    expect(
      elided(
        [option("infer_tolerance_from_cost", "TRUE")],
        ["  Equity:E", "  Assets:B  70.70 USD @ 574.0 EUR"],
      ),
    ).toBe("  Equity:E  -40582 EUR");
    expect(
      elided(
        [option("infer_tolerance_from_cost", "TRUE"), star("0.01")],
        ["  Assets:B  2.5 QAS {10.333 USD}", "  Equity:E"],
      ),
    ).toBe("  Equity:E  -26 USD");
  });

  it("writes an unrounded residual with every digit stock keeps", () => {
    // 0.005 × 1.23456 doubled has six digits: stock leaves it as it is.
    expect(
      elided(
        [option("infer_tolerance_from_cost", "TRUE"), star("0.005")],
        ["  Assets:A  10.00 EUR @ 1.23456 USD", "  Equity:E"],
      ),
    ).toBe("  Equity:E  -12.3456000 USD");
  });

  it("weighs a total price and a total cost as stock divides them", () => {
    // 3 EUR @@ 100 USD weighs 99.99999999999999999999999999 USD in stock.
    expect(
      elided([star("0.005")], ["  Assets:A  3 EUR @@ 100 USD", "  Equity:E"]),
    ).toBe("  Equity:E  -100.00 USD");
    expect(
      elided([star("0.005")], ["  Assets:A  3 QAS {{100 USD}}", "  Equity:E"]),
    ).toBe("  Equity:E  -100.00 USD");
  });

  it("leaves an unrounded residual off the engine's by 28-digit dust as written", () => {
    const source = ledger(
      [option("infer_tolerance_from_cost", "TRUE"), star("0.05")],
      ["  Equity:E", "  Assets:B  65.68 EUR @@ 93.71 USD"],
    );
    expect(rewritten(source).join("\n")).toBe(source);
  });

  it("keeps a flag, a comment and every line where they are", () => {
    const source = ledger(
      [star("0.005")],
      [
        "  Assets:A  80.00 EUR @ 1.0937 USD",
        '    note: "hotel"',
        "  ! Equity:E ; card",
        "    statement: 3",
      ],
    );
    const lines = rewritten(source);
    expect(lines).toHaveLength(source.split("\n").length);
    expect(lines.at(-3)).toBe("  ! Equity:E  -87.50 USD ; card");
  });

  // A lone `#` is stock's HASH flag, not a tag line (w31-routine/302).
  it.each([
    [["  # Assets:A  10.004 USD", "  Assets:B  3.3333 USD"], "-13.337 USD"],
    [["  # Assets:A  80.00 EUR @ 1.0937 USD"], "-87.50 USD"],
  ])("weighs a posting flagged `#`: %j", (postings, expected) => {
    expect(elided([star("0.005")], [...postings, "  Equity:E"])).toBe(
      `  Equity:E  ${expected}`,
    );
  });

  it.each([
    [
      "a sale whose lot booking picks",
      ["  Assets:A  -3 QAS {} @ 25 USD", "  Assets:B  75 USD", "  Equity:E"],
    ],
    [
      "a cost with no number",
      ["  Assets:A  3 QAS {USD}", "  Assets:B  -75.001 USD", "  Equity:E"],
    ],
    ["a compound cost", ["  Assets:A  3 QAS {1 # 2.001 USD}", "  Equity:E"]],
    [
      "a sale from a total cost",
      ["  Assets:A  -3 QAS {{100.001 USD}}", "  Equity:E"],
    ],
    [
      "a price with no number",
      ["  Assets:A  3.001 EUR @ USD", "  Assets:B  -4 USD", "  Equity:E"],
    ],
    [
      "a residual in two currencies",
      ["  Assets:A  3.001 EUR", "  Assets:B  4.001 USD", "  Equity:E"],
    ],
    [
      "no residual",
      ["  Assets:A  3.001 USD", "  Assets:B  -3.001 USD", "  Equity:E"],
    ],
    [
      "two elided postings",
      ["  Assets:A  3.001 USD", "  Assets:B", "  Equity:E"],
    ],
    ["no elided posting", ["  Assets:A  3.001 USD", "  Equity:E  -3.001 USD"]],
  ])("leaves %s as written", (_, postings) => {
    const source = ledger([star("0.005")], postings);
    expect(rewritten(source).join("\n")).toBe(source);
  });

  it.each([
    ["no option", []],
    [
      "a currency's own default",
      [option("inferred_tolerance_default", "USD:0.005")],
    ],
    ["a zero `*` default", [star("0")]],
    ["a multiplier alone", [option("tolerance_multiplier", "2")]],
    [
      "the options switched off",
      [
        option("infer_tolerance_from_cost", "FALSE"),
        option("use_precise_interpolation", "no"),
      ],
    ],
  ])(
    "leaves a ledger with %s alone but beside a `@@` total, the engine rounds as stock does",
    (_, options) => {
      expect(interpolationOptions(ledger(options, []))).toBeUndefined();
      const source = ledger(options, [
        "  Assets:A  80.00 EUR @ 1.0937 USD",
        "  Equity:E",
      ]);
      expect(rewritten(source).join("\n")).toBe(source);
    },
  );
});

/**
 * w31-routine/660: without a `*` default, `infer_tolerance_from_cost` or
 * `use_precise_interpolation` the engine rounds an elided leg with stock's
 * tolerance, but weighs a `@@` total at face value where stock divides it to
 * 28 digits, so at a tie the two round it a cent apart. Each expected line is
 * what stock 3.2.3's `loader.load_file` books.
 */
describe("withStockInterpolation beside a `@@` total at a tie (w31-routine/660)", () => {
  it.each([
    // 44.235 + 0.45: stock weighs 44.23500000000000000000000001.
    [[], "222.49 EUR @@ 44.235 USD", "0.45 USD", "-44.69 USD"],
    // 56.00 + 2.155: stock weighs 55.99999999999999999999999998.
    [["USD:0.01"], "52.61 EUR @@ 56.00 USD", "2.155 USD", "-58.15 USD"],
    [["USD:0.05"], "52.61 EUR @@ 56.00 USD", "2.15 USD", "-58.1 USD"],
    [["CHF:0.05"], "52.61 EUR @@ 56.00 CHF", "2.15 CHF", "-58.1 CHF"],
    // A zero `*` default leaves the engine rounding with stock's tolerance.
    [["*:0", "USD:0.01"], "52.61 EUR @@ 56.00 USD", "2.155 USD", "-58.15 USD"],
  ])(
    "under %j books %s beside %s as stock does",
    (defaults, total, fee, expected) => {
      const options = defaults.map((value) =>
        option("inferred_tolerance_default", value),
      );
      expect(
        elided(options, [
          `  Assets:A  ${total}`,
          `  Assets:B  ${fee}`,
          "  Equity:E",
        ]),
      ).toBe(`  Equity:E  ${expected}`);
    },
  );

  it("writes the leg of a transaction with a `@@` total only", () => {
    const source = [
      ...OPENS,
      '2026-02-01 * "fx"',
      "  Assets:A  222.49 EUR @@ 44.235 USD",
      "  Assets:B  0.45 USD",
      "  Equity:E",
      "",
      '2026-02-02 * "hotel"',
      "  Assets:A  80.00 EUR @ 1.0937 USD",
      "  Assets:B  0.45 USD",
      "  Equity:E",
      "",
    ].join("\n");
    const lines = rewritten(source);
    expect(lines).toHaveLength(source.split("\n").length);
    expect(lines.filter((line) => line.startsWith("  Equity:E"))).toEqual([
      "  Equity:E  -44.69 USD",
      "  Equity:E",
    ]);
  });

  it("leaves an unrounded residual beside a `@@` total to the engine", () => {
    // No USD amount is written, so stock leaves 99.99999999999999999999999999.
    const source = ledger([], ["  Assets:A  3 EUR @@ 100 USD", "  Equity:E"]);
    expect(rewritten(source).join("\n")).toBe(source);
  });

  it("leaves a file with no `@@` total alone, as the same string", () => {
    const source = ledger([], ["  Assets:A  20.057 USD", "  Equity:E"]);
    expect(withStockInterpolation(source, toleranceOptions(source))).toBe(
      source,
    );
  });

  it("is written by parseableFiles into an included file, under no option", () => {
    const files = {
      "main.bean": [...OPENS, 'include "fx.bean"', ""].join("\n"),
      "fx.bean": [
        '2026-02-01 * "fx"',
        "  Assets:A  222.49 EUR @@ 44.235 USD",
        "  Assets:B  0.45 USD",
        "  Equity:E",
        "",
      ].join("\n"),
    };
    expect(parseableFiles(files, "main.bean")["fx.bean"]).toContain(
      "  Equity:E  -44.69 USD\n",
    );
  });
});

describe("parseableFiles writes stock's elided number (w31-routine/199)", () => {
  const HOTEL = [
    '2026-02-02 * "night"',
    "  Assets:A  80.00 EUR @ 1.0937 USD",
    "  Equity:E",
    "",
  ].join("\n");

  it("for every file, under the entry point's options", () => {
    const files = {
      "main.bean": [
        star("0.005"),
        ...OPENS,
        'include "nights.bean"',
        HOTEL,
      ].join("\n"),
      "nights.bean": HOTEL,
    };
    const parsed = parseableFiles(files, "main.bean");
    for (const path of ["main.bean", "nights.bean"]) {
      expect(parsed[path]).toContain("  Equity:E  -87.50 USD\n");
    }
  });

  it("not for an option only an included file declares", () => {
    const files = {
      "main.bean": [...OPENS, 'include "nights.bean"', HOTEL].join("\n"),
      "nights.bean": [star("0.005"), HOTEL].join("\n"),
    };
    expect(parseableFiles(files, "main.bean")["main.bean"]).toBe(
      files["main.bean"],
    );
  });

  it("after a cost currency the transaction gives is written in", () => {
    const files = {
      "main.bean": ledger(
        [star("0.005")],
        ["  Assets:A  2.5 QAS {10.333}", "  Assets:B  -20 USD", "  Equity:E"],
      ),
    };
    expect(parseableFiles(files, "main.bean")["main.bean"]).toContain(
      "  Equity:E  -5.83 USD\n",
    );
  });
});

/**
 * w31-routine/218: stock fills units left out at a full compound cost as
 * `(weight − total) / per-unit`, rounded as any interpolated number, and
 * books the lot at `per-unit + total / units`. rustledger 0.24.0 refuses the
 * posting and leaves its units empty. Each expected number is the one stock
 * 3.2.3's `loader.load_file` books; the live run is
 * `scripts/compound-cost-interpolation.ts`.
 */
describe("withStockCompoundUnits (w31-routine/218)", () => {
  const BUY = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash",
    "",
    '2026-08-30 * "Broker" "buy"',
  ];
  /** The broker line after the rewrite of a buy of `postings`, under `options`. */
  const broker = (postings: string[], options: string[] = []): string => {
    const source = [...options, ...BUY, ...postings, ""].join("\n");
    return withStockCompoundUnits(source, source)
      .split("\n")
      .find((line) => line.includes("Assets:Broker") && line.includes("{"))!;
  };

  it.each([
    ["QAR {10 # 5 USD}", "-55.00 USD", "5.00  QAR {10 # 5 USD}"],
    [
      "QAR {10.00 # 5.00 USD, 2026-02-01}",
      "-55.00 USD",
      "5  QAR {10.00 # 5.00 USD, 2026-02-01}",
    ],
    ["QAR {(20/2) # 0 USD}", "-55.00 USD", "5.50  QAR {(20/2) # 0 USD}"],
    [
      'QAR {10 # 5.5 USD, "c1"}',
      "-55.00 USD",
      '4.95  QAR {10 # 5.5 USD, "c1"}',
    ],
    [
      "QAR {7 # 1 USD}",
      "-55.00 USD",
      "7.714285714285714285714285714  QAR {7 # 1 USD}",
    ],
    [
      "QAR {10 # 5 USD} @ 12 USD",
      "-55.00 USD",
      "5.00  QAR {10 # 5 USD} @ 12 USD",
    ],
    ["QAR {10 # 5 USD}", "-50.00 EUR @ 1.1 USD", "5.000  QAR {10 # 5 USD}"],
  ])("fills %s against %s as stock does", (cost, cash, expected) => {
    expect(broker([`  Assets:Broker  ${cost}`, `  Assets:Cash  ${cash}`])).toBe(
      `  Assets:Broker  ${expected}`,
    );
  });

  it("rounds the units to twice their currency's tolerance, as stock does", () => {
    // Stock then finds the buy 0.03 USD off, and so does the engine.
    expect(
      broker(
        ["  Assets:Broker  QAR {7 # 1 USD}", "  Assets:Cash  -55.00 USD"],
        ['option "inferred_tolerance_default" "*:0.005"'],
      ),
    ).toBe("  Assets:Broker  7.71  QAR {7 # 1 USD}");
  });

  it("fills the cost's currency group whatever another group leaves", () => {
    // Stock reports the EUR group unbalanced, and books the units.
    expect(
      broker([
        "  Assets:Broker  QAR {10 # 5 USD}",
        "  Assets:Cash  -55.00 USD",
        "  Assets:Cash  -10.00 EUR",
        "  Assets:Cash  9.00 EUR",
      ]),
    ).toBe("  Assets:Broker  5.00  QAR {10 # 5 USD}");
  });

  it("weighs every other posting, flags and comments kept, other groups netted", () => {
    expect(
      broker([
        "  ! Assets:Broker  QAR {10 # 5 USD}  ; fee in the basis",
        '    note: "fill"',
        "  Assets:Cash  -30.00 USD",
        "  Assets:Cash  -25.00 USD",
        "  Assets:Cash  -10.00 EUR",
        "  Assets:Cash  10.00 EUR",
      ]),
    ).toBe("  ! Assets:Broker  5.00  QAR {10 # 5 USD}  ; fee in the basis");
  });

  it.each([
    [
      "a sale, whose negative units stock leaves unbalanced",
      "QAR {10 # 5 USD}",
      "45.00 USD",
    ],
    ["a zero per-unit cost", "QAR {0 # 500 USD}", "-55.00 USD"],
    ["a total cost", "QAR {{55 USD}}", "-55.00 USD"],
    ["a compound with a number left out", "QAR {# 5 USD}", "-55.00 USD"],
    ["units written", "5 QAR {10 # 5 USD}", "-55.00 USD"],
    ["a residual in another currency", "QAR {10 # 5 USD}", "-55.00 EUR"],
    ["no residual", "QAR {10 # 5 USD}", "0.00 USD"],
  ])("leaves %s as written", (_, cost, cash) => {
    expect(broker([`  Assets:Broker  ${cost}`, `  Assets:Cash  ${cash}`])).toBe(
      `  Assets:Broker  ${cost}`,
    );
  });

  it("leaves two such postings, and one beside an elided leg, as written", () => {
    const twice = [
      ...BUY,
      "  Assets:Broker  QAR {10 # 5 USD}",
      "  Assets:Broker  QAR {10 # 5 USD}",
      "  Assets:Cash  -55.00 USD",
      "",
      '2026-08-31 * "Broker" "buy"',
      "  Assets:Broker  QAR {10 # 5 USD}",
      "  Assets:Cash  -55.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n");
    expect(withStockCompoundUnits(twice, twice)).toBe(twice);
  });

  it("leaves a file with no such line alone, as the same string", () => {
    const source = [...BUY, "  Assets:Broker  5 QAR {10 # 5 USD}", ""].join(
      "\n",
    );
    expect(withStockCompoundUnits(source, source)).toBe(source);
  });

  it("steps over quoted lot labels containing braces, escaped quotes, hashes, and commas (w31-routine/583)", () => {
    for (const label of ['"lot}1"', '"a{b"', '"a\\"}b"', '"a#b,c"']) {
      expect(
        broker([
          `  Assets:Broker  QAR {${label}, 10 # 5 USD}`,
          "  Assets:Cash  -55.00 USD",
        ]),
      ).toBe(`  Assets:Broker  5.00  QAR {${label}, 10 # 5 USD}`);
    }
    // A `#` only inside a quoted label stays on the fast path unchanged.
    const quotedHash = [
      ...BUY,
      '  Assets:Broker  QAR {"a#b", 10 USD}',
      "  Assets:Cash  -55.00 USD",
      "",
    ].join("\n");
    expect(withStockCompoundUnits(quotedHash, quotedHash)).toBe(quotedHash);
  });

  it("is written into every file parseableFiles hands the engine", () => {
    const files = {
      "main.bean": 'include "trades.bean"\n',
      "trades.bean": [
        ...BUY,
        "  Assets:Broker  QAR {10 # 5 USD}",
        "  Assets:Cash  -55.00 USD",
        "",
      ].join("\n"),
    };
    const lines = parseableFiles(files, "main.bean")["trades.bean"]!.split(
      "\n",
    );
    expect(lines).toHaveLength(files["trades.bean"].split("\n").length);
    expect(lines[4]).toBe("  Assets:Broker  5.00  QAR {10 # 5 USD}");
  });
});

// w31-routine/555: TOLERANCE_OPTION_RE previously filtered on unescaped literal
// option names, bypassing tolerance-options.ts's escape decoding.
describe("escaped and no-space tolerance options (w31-routine/555)", () => {
  it("rounds elided postings under escaped inferred_tolerance_default", () => {
    expect(
      elided(
        ['option "inferred_t\\olerance_default" "*:0.1"'],
        ["  Assets:A  10.123 EUR @ 1.1 USD", "  Equity:E"],
      ),
    ).toBe("  Equity:E  -11.1 USD");
    expect(
      elided(
        ['option"inferred_t\\olerance_default""*:0.1"'],
        ["  Assets:A  10.123 EUR @ 1.1 USD", "  Equity:E"],
      ),
    ).toBe("  Equity:E  -11.1 USD");
  });

  it("honors escaped infer_tolerance_from_cost and use_precise_interpolation", () => {
    expect(
      elided(
        ['option "infer_t\\olerance_from_cost" "TRUE"'],
        ["  Equity:E", "  Assets:B  70.70 USD @ 574.0 EUR"],
      ),
    ).toBe("  Equity:E  -40582 EUR");
    expect(
      elided(
        ['option "use_pr\\ecise_interpolation" "TRUE"'],
        [
          "  Assets:A  -401.87 EUR",
          "  Assets:A  368.51 EUR",
          "  Equity:E",
          "  Assets:A  -466.8 EUR",
        ],
      ),
    ).toBe("  Equity:E  500.16 EUR");
    // `\r` decodes to carriage return, not `r`, so it is not use_precise_interpolation.
    expect(
      interpolationOptions('option "use_p\\recise_interpolation" "TRUE"\n'),
    ).toBeUndefined();
  });

  it("honors escaped tolerance_multiplier and its deprecated alias", () => {
    expect(
      toleranceOptions(
        'option "t\\olerance_multiplier" "2"\n',
      ).multiplier.toFixed(),
    ).toBe("2");
    expect(
      toleranceOptions(
        'option"inferred_t\\olerance_multiplier""5"\n',
      ).multiplier.toFixed(),
    ).toBe("5");
    // Combined with an escaped star default in compound-unit rounding.
    const source = [
      'option "inferred_t\\olerance_default" "*:0.005"',
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Assets:Cash",
      "",
      '2026-08-30 * "Broker" "buy"',
      "  Assets:Broker  QAR {7 # 1 USD}",
      "  Assets:Cash  -55.00 USD",
      "",
    ].join("\n");
    expect(withStockCompoundUnits(source, source)).toContain(
      "  Assets:Broker  7.71  QAR {7 # 1 USD}",
    );
  });
});

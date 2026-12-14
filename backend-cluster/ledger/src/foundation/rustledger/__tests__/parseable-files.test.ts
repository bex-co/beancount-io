import type { DirectiveJson, QueryResult } from "@rustledger/wasm";
import {
  commentSkippedLines,
  isSkippedLine,
  parseableFiles,
  percentFlagStandIn,
  readAsWritten,
  withCompoundTotalCosts,
  withCollapsedSigns,
  withCurrencyOnlyCompoundCosts,
  withFlagsSpacedFromAccounts,
  withLeadingZeros,
  withoutLowercaseBoolDirectives,
  withoutOptionsWithTrailers,
  withoutRefusedDateDirectives,
  withoutRefusedStatements,
  withoutStrayQuoteDirectives,
  withPercentFlagCells,
  withPercentFlags,
  withStockDates,
  withStockToleranceFromCost,
  withDeclarationsRecovered,
  withTotalCostsRead,
} from "../parseable-files";

/**
 * w21/654. Beancount skips a whole line starting with `*`, `#`, `:`, `!`, `&`,
 * `?` or `%`; rustledger read a `"` on an org heading as an open string and
 * silently lost every entry after it. The live engine run is in
 * `scripts/verify-rustledger.ts`.
 */
describe("commentSkippedLines", () => {
  it("turns each line Beancount skips into a comment of the same length", () => {
    const source = [
      '* Notes: 12" pizza budget',
      "# It's 5\" wide",
      ': a "drawer',
      "! a",
      "& a",
      "? a",
      "% a",
      '2024-01-02 * "after"',
      "  Assets:Cash 1 USD",
      "  * Equity:Open",
      "",
    ].join("\n");
    const commented = commentSkippedLines(source);
    expect(commented.split("\n")).toEqual([
      '; Notes: 12" pizza budget',
      "; It's 5\" wide",
      '; a "drawer',
      "; a",
      "; a",
      "; a",
      "; a",
      '2024-01-02 * "after"',
      "  Assets:Cash 1 USD",
      // A flagged posting is indented, not a skipped line.
      "  * Equity:Open",
      "",
    ]);
    expect(commented).toHaveLength(source.length);
  });

  it("leaves a line inside a multi-line string, and a quote in a comment, alone", () => {
    const source = [
      '2024-01-01 note Assets:Cash "agenda:',
      "* first item",
      '# second item"',
      '; she said "hold',
      "* a real heading",
      "",
    ].join("\n");
    expect(commentSkippedLines(source).split("\n")).toEqual([
      '2024-01-01 note Assets:Cash "agenda:',
      "* first item",
      '# second item"',
      '; she said "hold',
      "; a real heading",
      "",
    ]);
  });

  it("returns a map with no such line unchanged", () => {
    const files = { "main.bean": '2024-01-01 open Assets:Cash\n; "quoted"\n' };
    expect(parseableFiles(files, "main.bean")).toBe(files);
    expect(
      parseableFiles({ "main.bean": "* Heading\n" }, "main.bean")["main.bean"],
    ).toBe("; Heading\n");
  });
});

// w21/969: rustledger kept `.5` as 5 with a parse error, ten times the amount.
describe("withLeadingZeros", () => {
  it("gives a number its leading zero, signed or not", () => {
    expect(withLeadingZeros("  Expenses:T  .5 USD")).toBe(
      "  Expenses:T  0.5 USD",
    );
    expect(withLeadingZeros("  Assets:A  -.5 USD")).toBe(
      "  Assets:A  -0.5 USD",
    );
    expect(withLeadingZeros("  Assets:A  +.25 USD")).toBe(
      "  Assets:A  +0.25 USD",
    );
    expect(withLeadingZeros("  A  (1 + .5) USD @ .25 EUR")).toBe(
      "  A  (1 + 0.5) USD @ 0.25 EUR",
    );
  });

  it("leaves strings, comments, tags and ordinary numbers alone", () => {
    const source = [
      '2026-10-01 * "Order .5 kg" "ratio .75" #a.5 ^b.5',
      "  Expenses:Food  1.50 USD ; was .5",
      "  Assets:Cash  -1.50 USD",
    ].join("\n");
    expect(withLeadingZeros(source)).toBe(source);
  });

  it("is applied to the files the engine parses, and nothing else changes", () => {
    const files = { "main.bean": "  A  .5 USD" };
    expect(parseableFiles(files, "main.bean")["main.bean"]).toBe(
      "  A  0.5 USD",
    );
    const plain = { "main.bean": "  A  0.5 USD" };
    expect(parseableFiles(plain, "main.bean")).toBe(plain);
  });
});

// w31-routine/227: Beancount reads `--5.00` as 5.00; rustledger refused the second
// sign and kept the posting at -5.00, so a refund counted as a charge.
describe("withCollapsedSigns", () => {
  const posting = (amount: string) => `  Expenses:Food  ${amount} USD`;

  it.each([
    // The note's table: each form as the one sign stock reads it with.
    ["--5.00", " +5.00"],
    ["- -5.00", "  +5.00"],
    ["-+5", " -5"],
    ["+-5", " -5"],
    ["---5", "  -5"],
    ["5 - --2", "5 -  +2"],
    ["10 EUR @ --1.10", "10 EUR @  +1.10"],
    // Spaced, before a parenthesis, after `*` and `(`, and in a cost.
    ["- - 5", "   +5"],
    ["-+-5", "  +5"],
    ["++5", " +5"],
    ["--(2)", " +(2)"],
    ["5 * --2", "5 *  +2"],
    ["5*-+2", "5* -2"],
    ["(1+2)---3", "(1+2)- +3"],
    ["(--2)", "( +2)"],
    ["10 VTI {--5", "10 VTI { +5"],
    // One sign apart from its number after an operator, which the engine
    // refused as trailing tokens.
    ["5 * - 2", "5 *  -2"],
    ["3 + - 5", "3 +  -5"],
    ["5 - - 2", "5 -  -2"],
    ["2 + ( + 3)", "2 + (  +3)"],
  ])("writes %j as %j, keeping every column", (written, read) => {
    const source = posting(written);
    const rewritten = withCollapsedSigns(source);
    expect(rewritten).toBe(posting(read));
    expect(rewritten).toHaveLength(source.length);
  });

  it("collapses a run in a balance, a price, a custom value and metadata", () => {
    const source = [
      '2026-02-01 * "refund"',
      "  amount: --5.00 USD",
      "  Expenses:Food  --5.00 USD",
      "  Assets:Cash    -5.00 USD",
      "2026-02-02 balance Assets:Cash  --5.00 ~ --0.01 USD",
      "2026-02-03 price EUR --1.10 USD",
      '2026-02-04 custom "budget" Expenses:Food --5 USD',
      "",
    ].join("\n");
    expect(withCollapsedSigns(source).split("\n")).toEqual([
      '2026-02-01 * "refund"',
      "  amount:  +5.00 USD",
      "  Expenses:Food   +5.00 USD",
      "  Assets:Cash    -5.00 USD",
      "2026-02-02 balance Assets:Cash   +5.00 ~  +0.01 USD",
      "2026-02-03 price EUR  +1.10 USD",
      '2026-02-04 custom "budget" Expenses:Food  +5 USD',
      "",
    ]);
  });

  it("leaves one sign, binary operators and the controls that already read right alone", () => {
    for (const amount of [
      "-5.00",
      "+5",
      "- 5",
      "5 - 2",
      "5 - -2",
      "5 -2",
      "5--2",
      "5 * -2",
      "-2 * 3 + 4",
      "-(-5.00)",
      "1,000.00 - -2",
    ]) {
      expect(withCollapsedSigns(posting(amount))).toBe(
        amount === "- 5" ? posting(" -5") : posting(amount),
      );
    }
  });

  it("leaves strings, comments, accounts, currencies, tags, links, keys and dates alone", () => {
    const source = [
      '2026-02-01 * "pay --5" "minus - 5" #tag--5 ^link--5',
      '  memo--x: "--5"',
      "  Assets:A--5  1 X--5 ; refund --5, then - 5",
      "  Assets:B-1--2  -1 AB-C",
      '2026-02-02 note Assets:A--5 "was\n--5 over two lines"',
      "",
    ].join("\n");
    expect(withCollapsedSigns(source)).toBe(source);
  });

  it("leaves a run that starts a line, which would otherwise be indented", () => {
    const source = [
      '2026-02-01 * "x"',
      "  Assets:Cash  1 USD",
      "--5 not a posting",
      "- 5 not one either",
      "+ - 5",
      "",
    ].join("\n");
    expect(withCollapsedSigns(source)).toBe(source);
  });

  it("is applied to the files the engine parses after the leading zero, and nothing else changes", () => {
    const files = {
      "main.bean":
        '2026-02-01 * "refund written by an importer"\n  Expenses:Food  --5.00 USD\n  Assets:Cash  --.5 USD\n',
    };
    expect(parseableFiles(files, "main.bean")["main.bean"]).toBe(
      '2026-02-01 * "refund written by an importer"\n  Expenses:Food   +5.00 USD\n  Assets:Cash   +0.5 USD\n',
    );
    const plain = {
      "main.bean": '2026-02-01 * "a - 5 note"\n  Expenses:Food  -5.00 USD\n',
    };
    expect(parseableFiles(plain, "main.bean")).toBe(plain);
  });
});

// w31-routine/228: the division rewrite runs after the leading zero and the signs, so
// it reads the number and the one sign stock reads.
describe("parseableFiles and a division", () => {
  it("writes the quotient after the leading zero and the signs", () => {
    const files = {
      "main.bean":
        '2026-02-01 * "split"\n  Expenses:Food  .5 / 2 USD\n  Expenses:Food  --5 / 2 USD\n  Assets:Cash  -2.54 USD\n',
    };
    expect(parseableFiles(files, "main.bean")["main.bean"]).toBe(
      '2026-02-01 * "split"\n  Expenses:Food  0.25    USD\n  Expenses:Food   2.5    USD\n  Assets:Cash  -2.54 USD\n',
    );
  });
});

// w31-routine/267: a custom value is evaluated after the leading zero and the signs,
// and before the division rewrite, which would hand it a negative number to
// read as a subtraction from the value before.
describe("parseableFiles and a custom value written as an expression", () => {
  it("evaluates each custom value whole, as stock does", () => {
    const files = {
      "main.bean":
        '2026-01-01 custom "budget" Expenses:Food "monthly" .5 + --(2) USD\n2026-01-01 custom "pair" 3.7 54.59 / (6) - 50.31\n',
    };
    expect(parseableFiles(files, "main.bean")["main.bean"]).toBe(
      '2026-01-01 custom "budget" Expenses:Food "monthly" 2.5         USD\n2026-01-01 custom "pair" 3.7 -41.21166666666666666666666667\n',
    );
  });
});

// w31-routine/300: a price written without its currency on a posting at cost takes
// the cost's, which the engine left out and dropped the price. The rewrite
// reads the number the quotient, leading-zero and sign rewrites leave.
describe("parseableFiles and a price with no currency at a cost", () => {
  const parsed = (...lines: string[]) =>
    parseableFiles(
      { "main.bean": ['2026-02-02 * "trade"', ...lines].join("\n") },
      "main.bean",
    )["main.bean"]!.split("\n");

  it("writes the cost's currency after the price's number", () => {
    expect(
      parsed(
        "  Assets:Broker  -3 QAR {100.00 USD} @ 120.00",
        "  Assets:Broker  -2 QAR {100.00 USD} @@ 250.00",
        "  Assets:Broker  2 QAR {110.00 USD} @ 110.00",
        "  Assets:Broker  2 QAR {110.00 USD} @ .5",
        "  Assets:Cash  360.00 USD",
        "  Income:Gains",
      ).slice(1, 5),
    ).toEqual([
      "  Assets:Broker  -3 QAR {100.00 USD} @ 120.00 USD",
      "  Assets:Broker  -2 QAR {100.00 USD} @@ 250.00 USD",
      "  Assets:Broker  2 QAR {110.00 USD} @ 110.00 USD",
      "  Assets:Broker  2 QAR {110.00 USD} @ 0.5 USD",
    ]);
  });

  it("writes the transaction's currency into a cost that leaves it out too", () => {
    expect(
      parsed(
        "  Assets:Broker  -3 QAR {} @ 360/3",
        "  Assets:Cash  360.00 USD",
        "  Income:Gains",
      )[1],
    ).toBe("  Assets:Broker  -3 QAR {USD} @ 120 USD  ");
  });

  it("leaves a price with no cost to the engine's interpolation", () => {
    for (const leg of ["  Assets:Cash  -110.00 USD", "  Assets:Cash"]) {
      expect(parsed("  Assets:Eur  100.00 EUR @ 1.10", leg)[1]).toBe(
        "  Assets:Eur  100.00 EUR @ 1.10",
      );
    }
  });
});

// w31-routine/139: Beancount reads `on` as true and any other value it does not know
// as false; rustledger refused both and left the flag off.
describe("withStockToleranceFromCost", () => {
  const option = (value: string) =>
    `option "infer_tolerance_from_cost" "${value}"`;

  it("writes a value the engine refuses as the TRUE or FALSE Beancount reads", () => {
    for (const value of ["on", "ON", "On"]) {
      expect(withStockToleranceFromCost(option(value))).toBe(option("TRUE"));
    }
    for (const value of ["yes", "YES", "maybe", "off", "", " 1", "01"]) {
      expect(withStockToleranceFromCost(option(value))).toBe(option("FALSE"));
    }
    expect(
      withStockToleranceFromCost(
        '  option   "infer_tolerance_from_cost" "on" ; x',
      ),
    ).toBe('  option   "infer_tolerance_from_cost" "TRUE" ; x');
  });

  it("leaves a value both engines read alike, and every other option, alone", () => {
    const source = [
      option("TRUE"),
      option("true"),
      option("False"),
      option("1"),
      option("0"),
      'option "render_commas" "on"',
      'option "title" "infer_tolerance_from_cost"',
      "",
    ].join("\n");
    expect(withStockToleranceFromCost(source)).toBe(source);
  });

  it("leaves a comment, a multi-line string, trailing junk and a multi-line value alone", () => {
    const source = [
      `; ${option("on")}`,
      '2024-01-01 note Assets:Cash "first line',
      option("on"),
      'option "infer_t\\olerance_from_cost" "\\on"',
      'last line"',
      'option "infer_t\\olerance_from_cost" "\\on" extra',
      'option "infer_tolerance_from_cost" "two',
      'lines"',
      "",
    ].join("\n");
    expect(withStockToleranceFromCost(source)).toBe(source);
  });

  // w31-routine/561: Beancount decodes string escapes in both option name and
  // value and allows optional whitespace around string tokens.
  it("decodes escapes and allows optional spacing in option name and value (w31-routine/561)", () => {
    expect(
      withStockToleranceFromCost('option "infer_t\\olerance_from_cost" "on"'),
    ).toBe('option "infer_t\\olerance_from_cost" "TRUE"');
    expect(
      withStockToleranceFromCost('option "infer_tolerance_from_cost" "\\on"'),
    ).toBe('option "infer_tolerance_from_cost" "TRUE"');
    expect(
      withStockToleranceFromCost('option "infer_tolerance_from_cost" "O\\N"'),
    ).toBe('option "infer_tolerance_from_cost" "TRUE"');
    expect(
      withStockToleranceFromCost('option"infer_t\\olerance_from_cost""\\on"'),
    ).toBe('option"infer_t\\olerance_from_cost""TRUE"');
    expect(
      withStockToleranceFromCost(
        'option"infer_t\\olerance_from_cost""\\on" ; note\u2028more\r\n',
      ),
    ).toBe('option"infer_t\\olerance_from_cost""TRUE" ; note\u2028more\r\n');
    // Control escapes decode to control characters, not letters: "o\n" is
    // "o<LF>" (false), "\true" is "<TAB>rue" (false), "t\rue" is "t<CR>ue" (false).
    for (const value of ["o\\n", "\\true", "t\\rue", "on\\\\", '\\"on\\"']) {
      expect(withStockToleranceFromCost(option(value))).toBe(option("FALSE"));
    }
    // Engine-accepted decoded values and control-escaped non-matching names stay as written.
    const unchanged = [
      'option "infer_t\\olerance_from_cost" "TRUE"',
      'option "infer_tolerance_from_cost" "\\TRUE"',
      'option "infer_tolerance_from_cost" "T\\RUE"',
      'option "infer_tolerance_from_cost" "\\1"',
      'option "infer_tolerance_from_cost" "\\0"',
      'option "infer_tolerance_from_cost" "\\FALSE"',
      'option "infer_\\tolerance_from_cost" "on"',
      'option "i\\nfer_tolerance_from_cost" "on"',
      'option "infe\\r_tolerance_from_cost" "on"',
      "",
    ].join("\n");
    expect(withStockToleranceFromCost(unchanged)).toBe(unchanged);
  });

  it("is applied to the files the engine parses, includes too", () => {
    const files = {
      "main.bean": `${option("on")}\ninclude "b.bean"\n`,
      "b.bean": `${option("maybe")}\n`,
    };
    expect(parseableFiles(files, "main.bean")).toEqual({
      "main.bean": `${option("TRUE")}\ninclude "b.bean"\n`,
      "b.bean": `${option("FALSE")}\n`,
    });
    const plain = { "main.bean": `${option("TRUE")}\n` };
    expect(parseableFiles(plain, "main.bean")).toBe(plain);
  });
});

/**
 * w31-routine/259: stock's lexer refuses a date that is no calendar day wherever it
 * reads one, and its parser drops the directive that holds it; the engine
 * read a metadata or `custom` value as `null` or a difference of numbers, and
 * a cost's date as the transaction's. The live engine and the services'
 * balances are pinned in `scripts/refused-dates.ts`.
 */
describe("withoutRefusedDateDirectives", () => {
  const OPENS = ["2026-01-01 open Assets:Cash USD", "2026-01-01 open Equity:O"];
  const kept = [
    '2026-01-03 * "kept" "2026-02-30"',
    "  leap: 2024-02-29",
    '  quoted: "0000-00-00"',
    "  padded: 2026-02-028",
    "  Assets:Cash  1 USD ; 2026-13-01",
    "  Equity:O",
  ];

  it.each<[string, string[]]>([
    [
      "metadata",
      [
        '2026-01-02 * "x"',
        "  due: 2026-02-30",
        "  Assets:Cash  1 USD",
        "  Equity:O",
      ],
    ],
    [
      "a posting's metadata",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash  1 USD",
        "    posted: 0000-00-00",
        "  Equity:O",
      ],
    ],
    ["a custom value", ['2026-01-02 custom "budget" 2026-13-01']],
    [
      "a cost",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash  1 QAX {6 USD, 2026-13-05}",
        "  Equity:O",
      ],
    ],
    [
      "an open's metadata",
      ["2026-01-02 open Assets:B", "  since: 10000-01-01"],
    ],
    [
      "its own date",
      ['2026-02-30 * "x"', "  Assets:Cash  1 USD", "  Equity:O"],
    ],
  ])(
    "blanks a dated directive with one in %s, keeping every line",
    (_where, refused) => {
      const source = [...OPENS, ...refused, ...kept, ""].join("\r\n");
      const crlf = (line: string) => `${line}\r`;
      expect(withoutRefusedDateDirectives(source).split("\n")).toEqual([
        ...OPENS.map(crlf),
        ...refused.map(() => ""),
        ...kept.map(crlf),
        "",
      ]);
    },
  );

  it("leaves calendar days, strings, comments and lines Beancount skips", () => {
    const source = [
      ...OPENS,
      ...kept,
      "* 2026-02-30 heading",
      '2026-01-04 note Assets:Cash "first',
      "  due: 2026-02-30",
      'last"',
      "",
    ].join("\n");
    expect(withoutRefusedDateDirectives(source)).toBe(source);
  });

  it("is what the engine parses, with the stack statement stock refuses", () => {
    const source = [
      ...OPENS,
      "pushmeta due: 2026-02-30",
      ...kept,
      "popmeta due:",
      '2026-01-04 custom "budget" 2026-02-29',
      "",
    ];
    expect(
      parseableFiles({ "main.bean": source.join("\n") }, "main.bean"),
    ).toEqual({
      "main.bean": [
        ...OPENS,
        "",
        ...kept.slice(0, 3),
        "  padded: 2026-02-28 ",
        ...kept.slice(4),
        "popmeta due:",
        "",
        "",
      ].join("\n"),
    });
  });
});

// w31-routine/184: Beancount's grammar ends an option at its value, so text after it
// is a syntax error and the option is not applied; rustledger applied it.
/**
 * w31-routine/248: stock's lexer refuses a bool spelled `true`, `True`, `false` or
 * `False` and drops the directive that holds it, so the engine, which read a
 * bool, is handed none of it. The live engine and the services' balances are
 * pinned in `scripts/lowercase-bools.ts`.
 */
describe("withoutLowercaseBoolDirectives", () => {
  const OPENS = ["2026-01-01 open Assets:Cash USD", "2026-01-01 open Equity:O"];
  const kept = [
    '2026-01-03 * "kept" "x true"',
    "  qa-a: TRUE",
    '  qa-b: "false"',
    "  Assets:Cash  1 USD ; true",
    "  Equity:O",
  ];

  it.each<[string, string[]]>([
    [
      "metadata",
      ['2026-01-02 * "x"', "  qa: true", "  Assets:Cash  1 USD", "  Equity:O"],
    ],
    [
      "a posting's metadata",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash  1 USD",
        "    qa: False",
        "  Equity:O",
      ],
    ],
    ["a custom value", ['2026-01-02 custom "x" 1 USD false']],
    ["an open's metadata", ["2026-01-02 open Assets:B", "  qa: True"]],
    [
      "a header",
      ['2026-01-02 * "x" trueX', "  Assets:Cash  1 USD", "  Equity:O"],
    ],
    [
      "colon-glued metadata (w31-routine/593)",
      [
        '2026-01-02 * "x"',
        "  reviewed:true",
        "  Assets:Cash  1 USD",
        "  Equity:O",
      ],
    ],
    [
      "colon-glued posting metadata (w31-routine/593)",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash  1 USD",
        "    reviewed:False",
        "  Equity:O",
      ],
    ],
    [
      "colon-glued metadata whose key is true (w31-routine/593)",
      ['2026-01-02 * "x"', "  true:true", "  Assets:Cash  1 USD", "  Equity:O"],
    ],
  ])(
    "blanks a dated directive with one in %s, keeping every line",
    (_where, refused) => {
      const source = [...OPENS, ...refused, ...kept, ""].join("\r\n");
      const crlf = (line: string) => `${line}\r`;
      expect(withoutLowercaseBoolDirectives(source).split("\n")).toEqual([
        ...OPENS.map(crlf),
        ...refused.map(() => ""),
        ...kept.map(crlf),
        "",
      ]);
    },
  );

  it("leaves TRUE, FALSE, strings, comments, Unicode roots and lines Beancount skips", () => {
    const source = [
      'option "name_assets" "Trueé"',
      'option "name_expenses" "False日本"',
      "2026-01-01 open Trueé:Cash USD",
      "2026-01-01 open False日本:Sub USD",
      ...OPENS,
      ...kept,
      '2026-01-03 * "unicode and colon-glued controls"',
      "  reviewed:TRUE",
      '  note:"reviewed:true"',
      "  ref:Trueé:Cash",
      "  Trueé:Cash  -5 USD ; reviewed:true",
      "  False日本:Sub  5 USD",
      "* reviewed:true",
      "* true heading",
      '2026-01-04 note Assets:Cash "first',
      "  qa: true",
      "  reviewed:true",
      'last"',
      "",
    ].join("\n");
    expect(withoutLowercaseBoolDirectives(source)).toBe(source);
  });

  it("is what the engine parses, with the stack statement stock refuses", () => {
    const source = [
      ...OPENS,
      "pushmeta qa-pushed: true",
      "pushmeta reviewed:true",
      ...kept,
      "popmeta qa-pushed:",
      '2026-01-04 custom "x" true',
      "",
    ];
    expect(
      parseableFiles({ "main.bean": source.join("\n") }, "main.bean"),
    ).toEqual({
      "main.bean": [
        ...OPENS,
        "",
        "",
        ...kept,
        "popmeta qa-pushed:",
        "",
        "",
      ].join("\n"),
    });
  });
});

/**
 * w31-routine/266: stock's lexer reads a `"` inside an invalid token as part of it
 * and drops the directive; the engine opened a string there that ran to the
 * next `"` in the file, so it lost every later directive. The engine is
 * handed none of the directive or line that holds one. The live engine and
 * the services' errors and balances are pinned in `scripts/stray-quotes.ts`.
 */
describe("withoutStrayQuoteDirectives", () => {
  const OPENS = ["2026-01-01 open Assets:Cash USD", "2026-01-01 open Equity:O"];
  const coffee = [
    '2026-01-03 * "BLUE BOTTLE" "Coffee"',
    "  Assets:Cash  -4.50 USD",
    "  Equity:O",
  ];

  it.each<[string, string[]]>([
    [
      "a narration, after a word",
      [
        '2026-01-02 * "BESTBUY" "Dell 27" Monitor"',
        "  Assets:Cash  1 USD",
        "  Equity:O",
      ],
    ],
    ["a narration, after $", ['2026-01-02 * "Store" $5"', "  Equity:O"]],
    [
      "metadata",
      ['2026-01-02 * "x"', '  memo: "Dell 27" Monitor"', "  Equity:O"],
    ],
    ["a note", ['2026-01-02 note Assets:Cash "bought a 27" monitor"']],
    ["an option", ['option "title" "Joe"s Books"']],
    [
      "an even number of them",
      ['2026-01-02 * "Cinema" "Movie "Up" tickets"', "  Equity:O"],
    ],
  ])("blanks what holds one in %s, keeping every line", (_where, refused) => {
    const source = [...OPENS, ...refused, "", ...coffee, ""].join("\r\n");
    const crlf = (line: string) => `${line}\r`;
    expect(withoutStrayQuoteDirectives(source).split("\n")).toEqual([
      ...OPENS.map(crlf),
      ...refused.map(() => ""),
      "\r",
      ...coffee.map(crlf),
      "",
    ]);
  });

  it("blanks a string a \\ ends its line in, to the indented lines below", () => {
    const shop = [
      '2026-01-02 * "Shop" "first line \\',
      'second line"',
      "  Assets:Cash  1 USD",
      "  Equity:O",
    ];
    const source = [...OPENS, ...shop, "", ...coffee, ""].join("\n");
    expect(withoutStrayQuoteDirectives(source)).toBe(
      [...OPENS, "", "", "", "", "", ...coffee, ""].join("\n"),
    );
    // Before a CRLF, the `\\` escapes the `\r`, and stock's string closes.
    const crlf = source.replaceAll("\n", "\r\n");
    expect(withoutStrayQuoteDirectives(crlf)).toBe(crlf);
  });

  it("leaves strings, escapes, comments and lines Beancount skips", () => {
    const source = [
      ...OPENS,
      '2026-01-02 * "say \\"hi\\"" "two',
      'lines" ; Dell 27" Monitor',
      '  Assets:Cash  1 USD ; a "quote',
      "  Equity:O",
      '* Notes: 12" pizza budget',
      ...coffee,
      "",
    ].join("\n");
    expect(withoutStrayQuoteDirectives(source)).toBe(source);
  });

  it("runs before the scans, so a later bool or date in a string is no token", () => {
    const later = [
      '2026-01-04 * "Landlord" "rent, paid: true"',
      "  Assets:Cash  -10 USD",
      "  Equity:O",
      '2026-01-04 * "Landlord" "rent for 2026-02-30 period"',
      "  Assets:Cash  -10 USD",
      "  Equity:O",
    ];
    const source = [
      ...OPENS,
      '2026-01-02 * "Shop" "first line \\',
      'second line"',
      "  Equity:O",
      ...later,
      "",
    ];
    expect(
      parseableFiles({ "main.bean": source.join("\n") }, "main.bean"),
    ).toEqual({
      "main.bean": [...OPENS, "", "", "", ...later, ""].join("\n"),
    });
  });
});

// w31-routine/299: stock's parser refuses the first token of a line of text, or the
// INDENT of an indented line no dated directive holds, and drops the tokens
// after it; a quote among them opens a string that runs to the next `"` in
// the file, and the entry that string runs into is dropped. The engine opened
// the same string, but with its closing quote handed blank, so it ran on and
// lost every later entry. Each reading is stock 3.2.3's `bean-check` on the
// same text.
describe("a string a line stock's parser refuses opens", () => {
  const OPENS = ["2026-01-01 open Assets:Cash USD", "2026-01-01 open Equity:O"];
  const COSTCO = [
    '2026-08-30 * "Costco" "qa-20261203-r14 monitor"',
    "  Assets:Cash  -10.00 USD",
    "  Equity:O",
  ];
  const BAKERY = [
    '2026-08-31 * "Bakery" "qa-20261203-r14 bread"',
    "  Assets:Cash  -3.00 USD",
    "  Equity:O",
  ];
  const MARKET = [
    "",
    '2026-09-01 * "Market" "qa-20261203-r14 apples"',
    "  Assets:Cash  -2.00 USD",
    "  Equity:O",
    "",
    "2026-09-02 balance Assets:Cash  -12.00 USD",
    "",
  ];
  const engine = (lines: string[]) =>
    parseableFiles({ "main.bean": lines.join("\n") }, "main.bean")[
      "main.bean"
    ]!.split("\n");
  const blank = (lines: readonly string[]) => lines.map(() => "");

  it("hands the engine none of the line, nor of the entry its string runs into (the note's repro)", () => {
    expect(
      engine([
        ...OPENS,
        ...COSTCO,
        "",
        'Returned the 27" monitor, refund pending',
        "",
        ...BAKERY,
        ...MARKET,
      ]),
    ).toEqual([...OPENS, ...COSTCO, "", "", "", ...blank(BAKERY), ...MARKET]);
  });

  it("drops the entry straight above a line of text too, as for any such line (w31-routine/270)", () => {
    expect(
      engine([
        ...OPENS,
        ...COSTCO,
        'Returned the 27" monitor',
        "",
        ...BAKERY,
        ...MARKET,
      ]),
    ).toEqual([
      ...OPENS,
      ...blank(COSTCO),
      "",
      "",
      ...blank(BAKERY),
      ...MARKET,
    ]);
  });

  it.each<[string, string[], string[]]>([
    ["a number", ['27" monitor returned'], [""]],
    ["a date stock does not read", ['2026"-08-30 open Assets:X'], [""]],
    ["its quote", ['"Returned the monitor'], [""]],
    // The string runs over an `open`, which stock reads as its text.
    [
      "a stray quote",
      ['Returned Dell"s 27" monitor', "2026-08-30 open Assets:X"],
      ["", ""],
    ],
    ["an indented line after a blank", ["", '  Returned 27" one'], ["", ""]],
    [
      "an indented line under a statement, which stock reads",
      ['option "title" "x"', '  Returned 27" one'],
      ['option "title" "x"', ""],
    ],
  ])(
    "hands the engine none of a string a line starting with %s opens",
    (_start, lines, read) => {
      expect(
        engine([...OPENS, ...COSTCO, "", ...lines, "", ...BAKERY, ...MARKET]),
      ).toEqual([
        ...OPENS,
        ...COSTCO,
        "",
        ...read,
        "",
        ...blank(BAKERY),
        ...MARKET,
      ]);
    },
  );

  it("leaves an entry's indented line, and a string its metadata runs on in, as they are", () => {
    // Stock drops the whole entry an indented line of text is in (w31-routine/255),
    // and reads a metadata value over lines.
    const memo = [
      '2026-08-30 * "Cafe" "Latte"',
      '  memo: "line one',
      'line two"',
      "  Assets:Cash  -4.50 USD",
      "  Equity:O",
    ];
    expect(engine([...OPENS, ...memo, ...MARKET])).toEqual([
      ...OPENS,
      ...memo,
      ...MARKET,
    ]);
    expect(
      engine([
        ...OPENS,
        ...COSTCO,
        '  Returned the 27" monitor',
        "",
        ...BAKERY,
        ...MARKET,
      ]),
    ).toEqual([
      ...OPENS,
      ...blank(COSTCO),
      "",
      "",
      ...blank(BAKERY),
      ...MARKET,
    ]);
  });
});

// w31-routine/301: stock's parser reads a declaration past the words it refuses on
// a line (`old`, `//`, a tag, an indent; w31-routine/285, w31-routine/295), and a string in
// it that its line does not close runs to the next `"` in the file, as a
// column-0 directive's does: the closing quote lands in an invalid token, so
// the declaration is dropped, and so is the entry that token is in. The engine
// was handed the declaration from its date with the closing quote blank, so its
// string ran on and lost every later entry. Each reading is stock 3.2.3's
// `bean-check` on the same text.
describe("a string a declaration read past a refused word opens", () => {
  const OPENS = ["2026-01-01 open Assets:Cash USD", "2026-01-01 open Equity:O"];
  const COSTCO = [
    '2026-08-29 * "Costco" "monitor"',
    "  Assets:Cash  -10.00 USD",
    "  Equity:O",
  ];
  const POSTINGS = ["  Assets:Cash  -4.50 USD", "  Equity:O"];
  const BAKERY = [
    '2026-08-31 * "Bakery" "bread"',
    "  Assets:Cash  -3.00 USD",
    "  Equity:O",
  ];
  const MARKET = [
    "",
    '2026-09-01 * "Market" "apples"',
    "  Assets:Cash  -2.00 USD",
    "  Equity:O",
    "",
    "2026-09-02 balance Assets:Cash  -12.00 USD",
    "",
  ];
  const engine = (lines: string[]) =>
    parseableFiles({ "main.bean": lines.join("\n") }, "main.bean")[
      "main.bean"
    ]!.split("\n");
  const blank = (lines: readonly string[]) => lines.map(() => "");
  /** The ledger with `cafe` between the Costco and the Bakery, and what the engine is handed of it where stock drops it and the Bakery. */
  const dropped = (cafe: string[]) => [
    engine([...OPENS, ...COSTCO, "", ...cafe, "", ...BAKERY, ...MARKET]),
    [...OPENS, ...COSTCO, "", ...blank(cafe), "", ...blank(BAKERY), ...MARKET],
  ];

  it("hands the engine none of the directive, nor of the entry its narration runs into (the note's repro)", () => {
    const [read, stock] = dropped([
      'old 2026-08-30 * "Cafe" "Latte',
      ...POSTINGS,
    ]);
    expect(read).toEqual(stock);
  });

  it.each([
    "// ",
    "-- ",
    "TODO: ",
    "#review ",
    "x y ",
    "27 ",
    "Assets:Other ",
    '"x" ',
    "^lnk ",
    "$4.50 ",
    // An indent, which stock's parser refuses outside an entry (w31-routine/295).
    "  ",
    "\t",
    "  old ",
  ])("reads it so after %j", (prefix) => {
    const [read, stock] = dropped([
      `${prefix}2026-08-30 * "Cafe" "Latte`,
      ...POSTINGS,
    ]);
    expect(read).toEqual(stock);
  });

  it.each<[string, string[]]>([
    ["a narration alone", ['old 2026-08-30 * "Cafe Latte', ...POSTINGS]],
    ["a note", ['old 2026-08-30 note Assets:Cash "Latte']],
    ["an event", ['old 2026-08-30 event "loc" "Latte']],
    ["a custom", ['// 2026-08-30 custom "budget" "Latte']],
    ["an include", ['old include "Latte']],
    ["an option", ['old option "title" "Latte']],
    // Stock reads the whole run as one string, so its parser is past a
    // directive's end only where the string closes.
    [
      "a second refused line in its string",
      ['old 2026-08-30 * "Cafe" "Latte', ...POSTINGS, "", "// 2026-08-30 *"],
    ],
  ])("reads it so for %s", (_kind, cafe) => {
    const [read, stock] = dropped(cafe);
    expect(read).toEqual(stock);
  });

  it("drops a directive read past a refused word whole for a stray quote in its metadata, as stock does", () => {
    // The engine read the header, an entry with no postings.
    const cafe = [
      'old 2026-08-30 * "Cafe" "Latte"',
      '  memo: "Dell 27" Monitor"',
      ...POSTINGS,
    ];
    expect(
      engine([...OPENS, ...COSTCO, "", ...cafe, "", ...BAKERY, ...MARKET]),
    ).toEqual([
      ...OPENS,
      ...COSTCO,
      "",
      ...blank(cafe),
      "",
      ...BAKERY,
      ...MARKET,
    ]);
  });

  it("reads a narration that closes on a later line, and a column-0 directive's, as before", () => {
    expect(
      engine([
        ...OPENS,
        "",
        'old 2026-08-30 * "Cafe" "Latte',
        'more"',
        ...POSTINGS,
        ...MARKET,
      ]),
    ).toEqual([
      ...OPENS,
      "",
      '2026-08-30     * "Cafe" "Latte',
      'more"',
      ...POSTINGS,
      ...MARKET,
    ]);
    const [read, stock] = dropped(['2026-08-30 * "Cafe" "Latte', ...POSTINGS]);
    expect(read).toEqual(stock);
  });

  it("keeps a statement a stray quote is indented under, as stock does", () => {
    // Stock reads the `option`, and refuses the indented line on its own.
    for (const [line, read] of [
      ['option "title" "Cafe"', 'option "title" "Cafe"'],
      ['x y option "title" "Cafe"', 'option     "title" "Cafe"'],
    ]) {
      expect(
        engine([...OPENS, "", line!, '  memo: "Dell 27" M"', ...MARKET]),
      ).toEqual([...OPENS, "", read, "", ...MARKET]);
    }
  });

  it("reads a later header as the text of the string a dropped directive's tail opens", () => {
    // The Cafe's string closes on the 2026-08-31 header, so stock reads
    // `multi` and `line"` as invalid tokens and books the 2026-09-01 entry
    // below, whose own narration runs over two lines.
    const later = [
      '2026-09-01 * "multi',
      'line"',
      ...POSTINGS,
      "",
      "2026-09-02 balance Assets:Cash  -4.50 USD",
      "",
    ];
    const tail = [
      '-- 2026-08-30 * "Cafe" "Latte',
      ...POSTINGS,
      '2026-08-31 * "multi',
      'line"',
      ...POSTINGS,
    ];
    expect(engine([...OPENS, ...tail, ...later])).toEqual([
      ...OPENS,
      ...blank(tail),
      ...later,
    ]);
  });
});

// w31-routine/269: stock's lexer reads a column-0 `#` and a tag character as a tag,
// not as a line it skips, and reads the rest of the line as tokens. Its
// parser drops each token after the tag up to a date, and books the dated
// directive that starts there; a quote before one opens a string that runs to
// the next `"` in the file, dropping the entry it runs into. Each reading is
// stock 3.2.3's `bean-check` on the same text.
describe("tag lines", () => {
  const OPENS = ["2026-01-01 open Assets:Cash USD", "2026-01-01 open Equity:O"];
  const COFFEE = [
    '2026-08-30 * "Coffee qa-20261202-r21"',
    "  Assets:Cash  -4.50 USD",
    "  Equity:O",
  ];
  const BALANCE = ["", "2026-09-01 balance Assets:Cash  45.25 USD", ""];
  const engine = (lines: string[]) =>
    parseableFiles({ "main.bean": lines.join("\n") }, "main.bean")[
      "main.bean"
    ]!.split("\n");

  it.each<[string, boolean]>([
    ["#TODO reconcile", false],
    ["#2026", false],
    ["#a", false],
    ["#.x", false],
    ["#-x", false],
    ["#/x", false],
    ["#_x", false],
    ["# comment", true],
    ["#!shebang", true],
    ["##x", true],
    ["#été", true],
    ["#", true],
    ["#\r", true],
    ["* heading", true],
    [":tag:", true],
    ["%x", true],
  ])("reads %j as a line Beancount skips: %s", (line, skipped) => {
    expect(isSkippedLine(line)).toBe(skipped);
  });

  it("reads a quote on a tag line as a string's start, as stock does", () => {
    const source = [
      '#NOTE bought a 27" monitor',
      "* inside the string",
      '2026-08-30 * "Coffee"',
      "* a heading",
      "",
    ].join("\n");
    expect(commentSkippedLines(source).split("\n")).toEqual([
      '#NOTE bought a 27" monitor',
      "* inside the string",
      '2026-08-30 * "Coffee"',
      "; a heading",
      "",
    ]);
  });

  it("hands the engine none of a string a tag line opens, nor the entry it runs into (repro A)", () => {
    expect(
      engine([
        ...OPENS,
        '#NOTE bought a 27" monitor, ask about the refund',
        "",
        "2026-08-30 open Expenses:Food:Tea",
        "",
        ...COFFEE,
        ...BALANCE,
      ]),
    ).toEqual([...OPENS, "", "", "", "", "", "", "", ...BALANCE]);
  });

  it("hands the engine the lines below a string that closes in a comment", () => {
    const below = ["2026-08-30 open Assets:Y", ...COFFEE];
    expect(
      engine([
        ...OPENS,
        '#NOTE 27" monitor',
        '2026-08-29 open Assets:X ; 5" screen',
        ...below,
      ]),
    ).toEqual([...OPENS, "", "", ...below]);
  });

  it.each<[string, string]>([
    // The note's repro B: the tag's columns move to after the date.
    [
      '#review 2026-08-30 * "Coffee qa-20261202-r21"',
      '2026-08-30         * "Coffee qa-20261202-r21"',
    ],
    ['#a 2026-08-30 # "Coffee"', '2026-08-30    # "Coffee"'],
    // What stock's parser drops before the date goes with the tag.
    ['#x junk 2026-08-30 * "T"', '2026-08-30         * "T"'],
    ['#x "s" 5 2026-08-30 * "T"', '2026-08-30          * "T"'],
    // A date no flag or keyword follows starts nothing; the next one does.
    [
      '#TODO 2026-09-01 pay 2026-08-30 * "z"',
      '2026-08-30                      * "z"',
    ],
    [
      "#check 2026-08-30 balance Assets:Cash 40.00 USD",
      "2026-08-30        balance Assets:Cash 40.00 USD",
    ],
  ])("hands the engine a dated directive after a tag: %j", (line, read) => {
    const postings = ["  Assets:Cash  -4.50 USD", "  Equity:O"];
    expect(withDeclarationsRecovered([line, ...postings, ""].join("\n"))).toBe(
      [read, ...postings, ""].join("\n"),
    );
    expect(read).toHaveLength(line.length);
  });

  it("reads a directive's string that runs on from the tag line as the directive's", () => {
    const source = [
      '#a 2026-08-30 * "multi',
      '#not a tag line"',
      "  Assets:Cash  -4.50 USD",
      "  Equity:O",
      "#TODO after\r",
      "",
    ].join("\n");
    expect(withDeclarationsRecovered(source).split("\n")).toEqual([
      '2026-08-30    * "multi',
      '#not a tag line"',
      "  Assets:Cash  -4.50 USD",
      "  Equity:O",
      ";TODO after\r",
      "",
    ]);
  });

  it.each([
    "#TODO reconcile",
    '#NOTE the "Dell" monitor refund',
    "#2026-08-30 balance Assets:Cash 40.00 USD",
    "#TODO 2026-09-01 pay the rent",
    // A statement after a tag that stock refuses in turn (w31-routine/285).
    "#a pushtag #trip extra",
    '#a option "title"',
  ])("hands the engine any other tag line as a comment: %j", (line) => {
    expect(engine([...OPENS, line, ...COFFEE])).toEqual([
      ...OPENS,
      `;${line.slice(1)}`,
      ...COFFEE,
    ]);
  });

  it.each([
    '# NOTE 27" monitor',
    '* NOTE 27" monitor',
    '!NOTE 27" monitor',
    '%NOTE 27" monitor',
  ])(
    "hands the engine a line stock skips as a comment, quote and all: %j",
    (line) => {
      expect(engine([...OPENS, line, ...COFFEE])).toEqual([
        ...OPENS,
        `;${line.slice(1)}`,
        ...COFFEE,
      ]);
    },
  );
});

// w31-routine/285: stock's parser, recovering from a syntax error on a line, drops
// each token up to a date and the flag or keyword after it, or a statement's
// keyword, and reads the directive or statement that starts there. So a
// transaction or `include` "commented out" with `//`, `--`, `TODO:` or a word
// in front of it is booked or loaded, beside one syntax error; an `include`
// after an `option`'s or a `plugin`'s fields is loaded; and an `include`
// indented in a transaction drops the transaction and is loaded. Each reading
// is stock 3.2.3's `bean-check` on the same text.
describe("declarations stock's parser reads past an error", () => {
  // A blank line after them: an `open` straight above a line whose first
  // token stock's lexer refuses is dropped too (w31-routine/270).
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Equity:O",
    "",
  ];
  const POSTINGS = ["  Assets:Cash  -5 USD", "  Equity:O"];
  const engine = (lines: string[]) =>
    parseableFiles({ "main.bean": lines.join("\n") }, "main.bean")[
      "main.bean"
    ]!.split("\n");

  it.each<[string, string]>([
    // The note's rows: a transaction, a balance and an open.
    ['// 2026-08-30 * "Coffee"', '2026-08-30    * "Coffee"'],
    ['-- 2026-08-30 * "Coffee"', '2026-08-30    * "Coffee"'],
    ['TODO: 2026-08-30 * "Coffee"', '2026-08-30       * "Coffee"'],
    ['old 2026-08-30 * "Coffee"', '2026-08-30     * "Coffee"'],
    ['REM 2026-08-30 * "Coffee"', '2026-08-30     * "Coffee"'],
    ['x 2026-08-30 * "Coffee"', '2026-08-30   * "Coffee"'],
    ['//2026-08-30 * "Coffee"', '2026-08-30   * "Coffee"'],
    ['12 2026-08-30 * "Coffee"', '2026-08-30    * "Coffee"'],
    ['"note" 2026-08-30 * "Coffee"', '2026-08-30        * "Coffee"'],
    ['$4.50 2026-08-30 * "Coffee"', '2026-08-30       * "Coffee"'],
    ['note: 2026-08-30 * "Coffee"', '2026-08-30       * "Coffee"'],
    ['Assets:Cash 2026-08-30 * "Coffee"', '2026-08-30             * "Coffee"'],
    [
      "// 2026-08-31 balance Assets:Cash 0 USD",
      "2026-08-31    balance Assets:Cash 0 USD",
    ],
    [
      "// 2026-01-01 open Expenses:Food USD",
      "2026-01-01    open Expenses:Food USD",
    ],
    // What stock's parser drops before the date goes with the prefix.
    ['2026 old 2026-08-30 * "Coffee"', '2026-08-30          * "Coffee"'],
  ])(
    "hands the engine a dated directive after a refused token: %j",
    (line, read) => {
      expect(engine([...OPENS, line, ...POSTINGS, ""])).toEqual([
        ...OPENS,
        read,
        ...POSTINGS,
        "",
      ]);
      expect(read).toHaveLength(line.length);
    },
  );

  it.each<[string, string]>([
    ['// include "sub.bean"', 'include    "sub.bean"'],
    ['-- include "sub.bean"', 'include    "sub.bean"'],
    ['TODO: include "sub.bean"', 'include       "sub.bean"'],
    ['x include "sub.bean"', 'include   "sub.bean"'],
    ['#TODO include "sub.bean"', 'include       "sub.bean"'],
    // A statement's fields, then a declaration: stock drops the statement.
    [
      'option "title" "x" include "sub.bean"',
      `include${" ".repeat(20)}"sub.bean"`,
    ],
    [
      'plugin "beancount.plugins.auto_accounts" include "sub.bean"',
      `include${" ".repeat(42)}"sub.bean"`,
    ],
    [
      'include "nope.bean" include "sub.bean"',
      `include${" ".repeat(21)}"sub.bean"`,
    ],
    [
      '#TODO include "a.bean" include "sub.bean"',
      `include${" ".repeat(24)}"sub.bean"`,
    ],
    ["// pushtag #trip", "pushtag    #trip"],
    ["#x pushtag #trip", "pushtag    #trip"],
    ["x pushtag #trip", "pushtag   #trip"],
    ["// poptag #trip", "poptag    #trip"],
    [
      '// plugin "beancount.plugins.auto_accounts"',
      'plugin    "beancount.plugins.auto_accounts"',
    ],
    [
      'TODO: plugin "beancount.plugins.auto_accounts"',
      'plugin       "beancount.plugins.auto_accounts"',
    ],
    [
      '#off plugin "beancount.plugins.auto_accounts"',
      'plugin      "beancount.plugins.auto_accounts"',
    ],
    // w31-routine/294: a keyword written against another, which stock's lexer reads
    // as two; its parser refuses the second and reads on from it.
    ["pushtagpushtag #trip", "pushtag        #trip"],
    ["poptagpoptag #trip", "poptag       #trip"],
    ['includeinclude "sub.bean"', 'include        "sub.bean"'],
    ['pushtaginclude "sub.bean"', 'include        "sub.bean"'],
    ['optionoption "title" "x"', 'option       "title" "x"'],
    [
      'pluginplugin "beancount.plugins.auto_accounts"',
      'plugin       "beancount.plugins.auto_accounts"',
    ],
    ['pushmetapushmeta trip: "Paris"', 'pushmeta         trip: "Paris"'],
    ["popmetapopmeta trip:", "popmeta        trip:"],
    ['pushmeta1 include "sub.bean"', 'include           "sub.bean"'],
  ])("hands the engine a statement after a refused token: %j", (line, read) => {
    expect(engine([...OPENS, line, ""])).toEqual([...OPENS, read, ""]);
    expect(read).toHaveLength(line.length);
  });

  // w31-routine/294: stock's parser refuses the token written against the keyword,
  // or the first that is no key, colon or value of a `pushmeta`, and reads
  // on from there; a `pushmeta` value that is a date is its value.
  it.each<[string, string]>([
    ['pushtag1 2026-08-30 * "Coffee"', '2026-08-30          * "Coffee"'],
    ['pushmeta1 2026-08-30 * "Coffee"', '2026-08-30           * "Coffee"'],
    ['pushmeta 2026-08-30 * "Coffee"', '2026-08-30          * "Coffee"'],
    [
      'pushmeta trip 2026-08-30 * "Coffee"',
      '2026-08-30               * "Coffee"',
    ],
  ])(
    "hands the engine a dated directive after a statement's refused token: %j",
    (line, read) => {
      expect(engine([...OPENS, line, ...POSTINGS, ""])).toEqual([
        ...OPENS,
        read,
        ...POSTINGS,
        "",
      ]);
      expect(read).toHaveLength(line.length);
    },
  );

  it("hands the engine a dated directive after an option's fields, with its postings", () => {
    expect(
      engine(['option "title" "x" 2026-08-30 * "Coffee"', ...POSTINGS, ""]),
    ).toEqual([`2026-08-30${" ".repeat(20)}* "Coffee"`, ...POSTINGS, ""]);
  });

  it("drops the transaction an include is indented in, and hands the engine the include", () => {
    expect(
      engine([
        ...OPENS,
        '2026-08-30 * "Coffee"',
        "  Assets:Cash  -5 USD",
        '  include "sub.bean"',
        "  Equity:O",
        "",
      ]),
    ).toEqual([
      ...OPENS,
      " ".repeat(21),
      " ".repeat(21),
      'include   "sub.bean"',
      "  Equity:O",
      "",
    ]);
  });

  it("drops the transaction a dated directive is indented in, and books that one", () => {
    expect(
      engine([
        ...OPENS,
        '2026-08-30 * "Coffee"',
        ...POSTINGS,
        '  2026-08-31 * "Tea"',
        ...POSTINGS,
        "",
      ]),
    ).toEqual([
      ...OPENS,
      " ".repeat(21),
      " ".repeat(21),
      " ".repeat(10),
      '2026-08-31   * "Tea"',
      ...POSTINGS,
      "",
    ]);
  });

  it("reads an indented include outside a dated directive as the engine does", () => {
    const lines = [...OPENS, "", '  include "sub.bean"', ""];
    expect(engine(lines)).toEqual(lines);
  });

  it.each([
    // A statement stock refuses in turn: nothing is read.
    '// include "sub.bean" junk',
    "x pushtag #trip extra",
    "// pushtag1 #trip",
    'x include1 "sub.bean"',
    // No declaration after the refused token.
    "// remember the receipt",
    'old 2026-08-30 "Coffee"',
    // A token stock reads where a declaration starts.
    '2026-08-30 * "Coffee"',
    'include "sub.bean"',
    'option "title" "x"',
  ])("leaves any other column-0 line as it is: %j", (line) => {
    expect(engine([...OPENS, line, ""])).toEqual([...OPENS, line, ""]);
  });

  // w31-routine/294: a statement with a token written against its keyword, or one
  // after a statement's fields, that no declaration starts after; stock drops
  // it, and `withoutRefusedStatements` hands the engine the statement blank.
  it.each([
    'option "title" "x" pushtags #trip',
    "pushtag1 #trip",
    "pushtag1 #trip #b",
    'pushmeta trip: 2026-08-30 * "Coffee"',
  ])("reads no declaration on %j", (line) => {
    const source = [...OPENS, line, ""].join("\n");
    expect(withDeclarationsRecovered(source)).toBe(source);
  });

  it.each([
    '; 2026-08-30 * "Coffee"',
    '* 2026-08-30 * "Coffee"',
    '# 2026-08-30 * "Coffee"',
    '## 2026-08-30 * "Coffee"',
    '! 2026-08-30 * "Coffee"',
    '% 2026-08-30 * "Coffee"',
    '& 2026-08-30 * "Coffee"',
    '* include "sub.bean"',
  ])("hands the engine a line stock skips as a comment: %j", (line) => {
    expect(engine([...OPENS, line, ...POSTINGS, ""])).toEqual([
      ...OPENS,
      `;${line.slice(1)}`,
      ...POSTINGS,
      "",
    ]);
  });

  it("reads a line inside a string as the string's", () => {
    const lines = [
      ...OPENS,
      '2026-08-30 * "multi',
      "// 2026-08-31 * Tea",
      "old 2026-08-31 * Tea",
      '  include sub.bean"',
      ...POSTINGS,
      "",
    ];
    expect(withDeclarationsRecovered(lines.join("\n"))).toBe(lines.join("\n"));
  });
});

// w31-routine/287: a dated line stock's parser refuses partway is read on from the
// token it refuses, as any line it errs on is: a second date typed in front
// of the real one, or two directives run together on one line (a lost line
// break), book the entry stock finds later on the line with its postings,
// open its account, check its balance, load its include and push its tag.
// Each reading is stock 3.2.3's `bean-check` on the same text.
describe("a dated line stock's parser refuses partway", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "",
  ];
  const POSTINGS = ["  Assets:Cash  -1 USD", "  Expenses:Food"];
  const engine = (lines: string[]) =>
    parseableFiles({ "main.bean": lines.join("\n") }, "main.bean")[
      "main.bean"
    ]!.split("\n");
  const read = (date: string, column: number, rest: string) =>
    `${date}${" ".repeat(column)}${rest}`;

  it.each<[string, string]>([
    // The note's rows: a token after the date that starts no entry.
    ['2026-01-31 2026-02-01 * "probe"', read("2026-02-01", 11, ' * "probe"')],
    [
      '2026-01-31 // 2026-02-01 * "probe"',
      read("2026-02-01", 14, ' * "probe"'),
    ],
    [
      '2026-01-31 12 2026-02-01 * "probe"',
      read("2026-02-01", 14, ' * "probe"'),
    ],
    [
      '2026-01-30 2026-01-31 2026-02-01 * "probe"',
      read("2026-02-01", 22, ' * "probe"'),
    ],
    [
      '2026-01-31 old 2026-02-01 * "probe"',
      read("2026-02-01", 15, ' * "probe"'),
    ],
    [
      '2026-01-31 #a 2026-02-01 * "probe"',
      read("2026-02-01", 14, ' * "probe"'),
    ],
    ['2026/01/31 2026/02/01 * "probe"', read("2026/02/01", 11, ' * "probe"')],
    // A complete directive, then a dated one: a lost line break.
    [
      '2026-02-01 balance Assets:Cash 1 USD 2026-02-02 * "b"',
      read("2026-02-02", 37, ' * "b"'),
    ],
    [
      '2026-02-01 balance Assets:Cash 1 ~ 0.01 USD 2026-02-02 * "b"',
      read("2026-02-02", 44, ' * "b"'),
    ],
    [
      '2026-02-01 price HOOL 10 USD 2026-02-02 * "b"',
      read("2026-02-02", 29, ' * "b"'),
    ],
    [
      '2026-02-01 event "loc" "x" 2026-02-02 * "b"',
      read("2026-02-02", 27, ' * "b"'),
    ],
    [
      '2026-02-01 note Assets:Cash "x" 2026-02-02 * "b"',
      read("2026-02-02", 32, ' * "b"'),
    ],
    [
      '2026-02-01 note Assets:Cash "x" #t 2026-02-02 * "b"',
      read("2026-02-02", 35, ' * "b"'),
    ],
    [
      '2026-02-01 open Assets:Q USD "FIFO" 2026-02-02 * "b"',
      read("2026-02-02", 36, ' * "b"'),
    ],
    [
      '2026-02-01 close Assets:Q 2026-02-02 * "b"',
      read("2026-02-02", 26, ' * "b"'),
    ],
    [
      '2026-02-01 commodity HOOL 2026-02-02 * "b"',
      read("2026-02-02", 26, ' * "b"'),
    ],
    [
      '2026-02-01 pad Assets:Cash Equity:O 2026-02-02 * "b"',
      read("2026-02-02", 36, ' * "b"'),
    ],
    [
      '2026-02-01 query "q" "SELECT 1" 2026-02-02 * "b"',
      read("2026-02-02", 32, ' * "b"'),
    ],
    ['2026-02-01 * "a" 2026-02-02 * "b"', read("2026-02-02", 17, ' * "b"')],
    ['2026-02-01 * "a" #t 2026-02-02 * "b"', read("2026-02-02", 20, ' * "b"')],
    ['2026-02-01 * 2026-02-02 * "b"', read("2026-02-02", 13, ' * "b"')],
    // A `custom` directive's values end where its grammar refuses one.
    ['2026-02-01 custom 2026-02-02 * "b"', read("2026-02-02", 18, ' * "b"')],
    [
      '2026-02-01 custom "ev" USD 2026-02-02 * "b"',
      read("2026-02-02", 27, ' * "b"'),
    ],
    // Three on one line: the balance refused, then the note, then the coffee.
    [
      '2026-02-01 balance Assets:Cash 0 USD 2026-02-02 note Assets:Cash "n" 2026-02-03 * "c"',
      read("2026-02-03", 69, ' * "c"'),
    ],
    // After a refused first token, then a refused directive (w31-routine/285).
    [
      '// 2026-02-01 balance Assets:Cash 0 USD 2026-02-02 * "b"',
      read("2026-02-02", 40, ' * "b"'),
    ],
  ])(
    "hands the engine the dated directive stock reads on: %j",
    (line, recovered) => {
      expect(engine([...OPENS, line, ...POSTINGS, ""])).toEqual([
        ...OPENS,
        recovered,
        ...POSTINGS,
        "",
      ]);
      expect(recovered).toHaveLength(line.length);
    },
  );

  it.each<[string, string]>([
    ['2026-01-31 include "sub.bean"', read("include", 11, ' "sub.bean"')],
    ['2026-02-01 * "a" include "sub.bean"', read("include", 17, ' "sub.bean"')],
    [
      '2026-02-01 balance Assets:Cash 0 USD include "sub.bean"',
      read("include", 37, ' "sub.bean"'),
    ],
    [
      '2026-02-01 custom "ev" "x" include "sub.bean"',
      read("include", 27, ' "sub.bean"'),
    ],
    ["2026-01-31 pushtag #trip", read("pushtag", 11, " #trip")],
    ['2026-02-01 * "a" pushtag #trip', read("pushtag", 17, " #trip")],
    ['2026-01-31 option "title" "x"', read("option", 11, ' "title" "x"')],
    [
      '2026-01-31 plugin "beancount.plugins.auto_accounts"',
      read("plugin", 11, ' "beancount.plugins.auto_accounts"'),
    ],
    [
      '2026-02-01 * "a" 2026-02-02 * "b" include "sub.bean"',
      read("include", 34, ' "sub.bean"'),
    ],
  ])("hands the engine the statement stock reads on: %j", (line, recovered) => {
    expect(engine([...OPENS, line, ""])).toEqual([...OPENS, recovered, ""]);
    expect(recovered).toHaveLength(line.length);
  });

  it("hands the engine the second of two opens, and its metadata", () => {
    expect(
      engine([
        ...OPENS,
        "2026-02-01 open Assets:X USD 2026-02-01 open Assets:Y USD",
        '  note: "y"',
        "",
      ]),
    ).toEqual([
      ...OPENS,
      read("2026-02-01", 29, " open Assets:Y USD"),
      '  note: "y"',
      "",
    ]);
  });

  it("drops the recovered transaction an include is indented in, and hands the engine the include", () => {
    expect(
      engine([
        ...OPENS,
        '2026-01-31 2026-02-01 * "probe"',
        "  Assets:Cash  -1 USD",
        '  include "sub.bean"',
        "  Expenses:Food",
        "",
      ]),
    ).toEqual([
      ...OPENS,
      " ".repeat(31),
      " ".repeat(21),
      'include   "sub.bean"',
      "  Expenses:Food",
      "",
    ]);
  });

  it.each([
    // Nothing stock reads after the token it refuses.
    '2026-02-01 x * "a"',
    '2026-02-01 * "a" "b" 2026-02-02',
    '2026-01-31 2026-02-01 "probe"',
    // A date is a `custom` value, so the flag after it is the error.
    '2026-02-01 custom "ev" 2026-02-02 * "b"',
    '2026-02-01 custom "ev" 5 2026-02-02 open Assets:W',
    // A statement stock refuses in turn.
    '2026-02-01 * "a" include "sub.bean" junk',
    "2026-01-31 pushtag #trip extra",
    // A directive that reads to the line's end, a date in a string or a comment.
    '2026-02-01 * "a" "paid 2026-01-31, include fee"',
    '2026-02-01 * "a" ; 2026-02-02 * "b"',
    "2026-02-01 open Assets:Include",
  ])("leaves any other dated line as it is: %j", (line) => {
    expect(engine([...OPENS, line, ...POSTINGS, ""])).toEqual([
      ...OPENS,
      line,
      ...POSTINGS,
      "",
    ]);
  });

  it("reads a metadata line's date as its value", () => {
    const lines = [
      ...OPENS,
      '2026-02-01 * "a"',
      '  due: 2026-02-02 * "b"',
      ...POSTINGS,
      "",
    ];
    expect(withDeclarationsRecovered(lines.join("\n"))).toBe(lines.join("\n"));
  });
});

// w31-routine/289: a declaration run onto an indented line of a dated directive (the
// line break between a posting and the next header lost) is read on from the
// first token stock's grammar refuses on the line: stock drops the directive
// the line is in and reads the declaration with the lines under it. Each
// reading is stock 3.2.3's `bean-check` on the same text.
describe("a declaration run onto an indented line", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "",
  ];
  const BREAD = ['2026-08-29 * "Bakery" "Bread"', "  Expenses:Food  5.00 USD"];
  const COFFEE = ["  Expenses:Food  3.00 USD", "  Assets:Cash  -3.00 USD"];
  const engine = (lines: string[]) =>
    parseableFiles({ "main.bean": lines.join("\n") }, "main.bean")[
      "main.bean"
    ]!.split("\n");
  const blank = (line: string) => " ".repeat(line.length);
  const read = (date: string, column: number, rest: string) =>
    `${date}${" ".repeat(column)}${rest}`;
  const HEADER = ' * "CAFE" "Coffee"';

  it.each<[string, string]>([
    // The note's rows: a posting's amount, cost, price, flag, or none.
    [
      '  Assets:Cash -5.00 USD 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 24, HEADER),
    ],
    [
      '  Assets:Cash -5.00 USD {1 USD} 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 32, HEADER),
    ],
    [
      '  Assets:Cash -5.00 USD @ 1 USD 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 32, HEADER),
    ],
    [
      '  Assets:Cash -5.00 USD @@ 5 USD 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 33, HEADER),
    ],
    [
      '  ! Assets:Cash -5.00 USD 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 26, HEADER),
    ],
    [
      '  Assets:Cash 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 14, HEADER),
    ],
    [
      '  Assets:Cash -5.00 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 20, HEADER),
    ],
    [
      '\tAssets:Cash\t-5.00 USD\t2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 23, HEADER),
    ],
    // A metadata line, whatever its value.
    ['  ref: "x" 2026-08-30 * "CAFE" "Coffee"', read("2026-08-30", 11, HEADER)],
    [
      '  ref: 12 USD 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 14, HEADER),
    ],
    [
      '  ref: TRUE 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 12, HEADER),
    ],
    [
      '  due: 2026-08-31 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 18, HEADER),
    ],
    // A tags line, and a line whose first token stock refuses.
    ['  #t ^l 2026-08-30 * "CAFE" "Coffee"', read("2026-08-30", 8, HEADER)],
    ['  x 2026-08-30 * "CAFE" "Coffee"', read("2026-08-30", 4, HEADER)],
    ['  USD 2026-08-30 * "CAFE" "Coffee"', read("2026-08-30", 6, HEADER)],
    // A token refused before the date, which stock drops up to it.
    [
      '  Assets:Cash -5.00 USD junk 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 29, HEADER),
    ],
    [
      '  Assets:Cash -5.00 USD {1 USD 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 31, HEADER),
    ],
    [
      '  Assets:Cash -5.00 USD {2026-01-01 2026-08-30 * "CAFE" "Coffee"',
      read("2026-08-30", 36, HEADER),
    ],
  ])(
    "drops the transaction it is in and hands the engine the one after it: %j",
    (line, recovered) => {
      expect(engine([...OPENS, ...BREAD, line, ...COFFEE, ""])).toEqual([
        ...OPENS,
        ...BREAD.map(blank),
        recovered,
        ...COFFEE,
        "",
      ]);
      expect(recovered).toHaveLength(line.length);
    },
  );

  it.each<[string, string]>([
    ["  Assets:Cash -5.00 USD pushtag #trip", read("pushtag", 24, " #trip")],
    ['  ref: "x" pushtag #trip', read("pushtag", 11, " #trip")],
    [
      '  Assets:Cash -5.00 USD include "sub.bean"',
      read("include", 24, ' "sub.bean"'),
    ],
    [
      '  Assets:Cash -5.00 USD option "title" "x"',
      read("option", 24, ' "title" "x"'),
    ],
    [
      "  Assets:Cash -5.00 USD 2026-08-30 open Assets:Bank USD",
      read("2026-08-30", 24, " open Assets:Bank USD"),
    ],
  ])(
    "hands the engine the declaration stock reads on: %j",
    (line, recovered) => {
      expect(engine([...OPENS, ...BREAD, line, ""])).toEqual([
        ...OPENS,
        ...BREAD.map(blank),
        recovered,
        "",
      ]);
    },
  );

  it("reads a metadata line of any other dated directive", () => {
    expect(
      engine([
        "2026-01-01 open Assets:Cash USD",
        '  ref: "x" 2026-01-02 open Expenses:Food USD',
        "",
      ]),
    ).toEqual([
      blank("2026-01-01 open Assets:Cash USD"),
      read("2026-01-02", 11, " open Expenses:Food USD"),
      "",
    ]);
    // A posting is no line of a balance: stock refuses its account.
    expect(
      engine([
        "2026-08-29 balance Assets:Cash 0 USD",
        '  Assets:Cash -5 USD 2026-08-30 * "CAFE" "Coffee"',
        ...COFFEE,
        "",
      ]),
    ).toEqual([
      blank("2026-08-29 balance Assets:Cash 0 USD"),
      read("2026-08-30", 21, HEADER),
      ...COFFEE,
      "",
    ]);
  });

  it("reads a declaration run onto a line of the one read before it", () => {
    expect(
      engine([
        ...OPENS,
        ...BREAD,
        '  Assets:Cash -5.00 USD 2026-08-30 * "CAFE" "Coffee"',
        '  Expenses:Food  3.00 USD 2026-08-31 * "TEA" "Tea"',
        ...COFFEE,
        "",
      ]),
    ).toEqual([
      ...OPENS,
      ...BREAD.map(blank),
      blank('  Assets:Cash -5.00 USD 2026-08-30 * "CAFE" "Coffee"'),
      read("2026-08-31", 26, ' * "TEA" "Tea"'),
      ...COFFEE,
      "",
    ]);
  });

  it.each([
    // A date is a metadata value, or a cost's, so the token after it is the
    // error, and no declaration starts there.
    '  due: 2026-08-31 * "y"',
    '  Assets:Cash 1 USD {5 USD, 2026-08-30} * "y"',
    '  Assets:Cash 1 USD {5 USD, 2026-08-30 * "y"',
    // A posting, a key or a tags line that reads to its end.
    "  Assets:Cash -5.00 USD",
    "  due: 2026-08-31",
    "  Assets:Cash 1 HOOL {5 USD, 2026-08-30}",
    // A date in a string or a comment, and a keyword inside a word.
    '  memo: "paid 2026-08-30 * x"',
    '  Assets:Cash -5.00 USD ; 2026-08-30 * "CAFE"',
    "  Assets:Options -5.00 USD",
    // A statement stock refuses in turn.
    '  Assets:Cash -5.00 USD include "sub.bean" junk',
  ])("leaves any other indented line as it is: %j", (line) => {
    const lines = [...OPENS, ...BREAD, line, ...COFFEE, ""];
    expect(withDeclarationsRecovered(lines.join("\n"))).toBe(lines.join("\n"));
  });
});

// w31-routine/243, w31-routine/286: stock drops an `include`, `plugin` or stack statement at
// its syntax error or at a token its lexer cannot read, so it loads, runs,
// pushes or pops nothing; the engine loaded the file, ran the plugin and
// pushed `"a"` for `pushmeta qa-r6: "a" "b"`.
describe("withoutRefusedStatements", () => {
  it("blanks each stack statement stock refuses, line for line", () => {
    const source = [
      'pushmeta qa-r6: "a" "b"',
      "pushmeta",
      "pushtag #a #b",
      'poptag #a "x"',
      "pushmeta qa-r7: 1 +",
      '2026-09-02 * "x"',
      "  Assets:Cash  1 USD",
      "  Equity:Opening",
      'popmeta qa-r6: "a" ; why',
      "popmeta qa-r6:",
      "",
    ].join("\r\n");
    expect(withoutRefusedStatements(source).split("\n")).toEqual([
      "",
      "",
      "",
      "",
      "",
      '2026-09-02 * "x"\r',
      "  Assets:Cash  1 USD\r",
      "  Equity:Opening\r",
      "",
      "popmeta qa-r6:\r",
      "",
    ]);
  });

  // w31-routine/286: the note's rows. Stock 3.2.3 loads no file and runs no plugin
  // for any of them.
  it.each([
    'include "sub.bean" "sub2.bean"',
    'include "sub.bean" #archived',
    'include "sub.bean" ^old',
    'include "sub.bean", "sub2.bean"',
    'include "sub.bean" 2024',
    'include "sub.bean" # archived',
    'include "sub.bean" // archived',
    'include "sub.bean" (old)',
    'include "sub.bean" archived',
    'include "s*.bean" extra',
    'include "sub.bean" 1,00',
    'include "sub.bean" true',
    'include "sub.bean" 2026-02-30',
    'include "sub.bean" #archived ; note',
    'plugin "beancount.plugins.auto_accounts" "a" "b"',
    'plugin "beancount.plugins.auto_accounts" extra',
    'plugin "beancount.plugins.auto_accounts" #t',
    'plugin "beancount.plugins.auto_accounts" # auto',
    "plugin",
    "pushtag #trip extra",
    "pushtag #trip # note",
    'pushmeta k1: "v" 1,00',
  ])("blanks %j, which stock refuses", (line) => {
    const source = `${line}\n2026-09-02 open Assets:Cash\n`;
    expect(withoutRefusedStatements(source)).toBe(
      "\n2026-09-02 open Assets:Cash\n",
    );
  });

  // w31-routine/294: a token written against the keyword, which stock's lexer reads
  // as the keyword and a token after it. The engine read each as the
  // statement: it loaded the file, ran the plugin, set the option, and pushed
  // or popped the tag or key.
  it.each([
    'includes "sub.bean"',
    'include1 "sub.bean"',
    'include- "sub.bean"',
    'include"q" "sub.bean"',
    'plugins "beancount.plugins.auto_accounts"',
    'pluginX "beancount.plugins.auto_accounts"',
    'options "booking_method" "LIFO"',
    'option1 "name_assets" "Activos"',
    'option& "title" "x"',
    "pushtags #trip",
    "pushtag1 #trip",
    "pushtagX #trip",
    "pushtag- #trip",
    "pushtag& #trip",
    'pushtag"q" #trip',
    "pushtag. #trip",
    "pushtag1#trip",
    "pushtag#x #trip",
    "poptag1 #trip",
    "poptags #trip",
    'pushmeta1 trip: "Paris"',
    'pushmeta- trip: "Paris"',
    "popmeta1 trip:",
    "popmetas trip:",
    // Its field missing: a comment straight after the keyword (w31-routine/243).
    "pushtag;c",
    "option;c",
    // Refused on their own (w31-routine/243), now read for options too.
    'option "title"',
    'option "title" foo',
  ])("blanks %j, which stock refuses", (line) => {
    const source = `${line}\n2026-09-02 open Assets:Cash\n`;
    expect(withoutRefusedStatements(source)).toBe(
      "\n2026-09-02 open Assets:Cash\n",
    );
  });

  // w31-routine/294: stock's parser, quiet after the statement's error, drops the
  // indented lines below it unheard; the engine refused each one handed to
  // it alone. One a declaration may start on is the engine's to read.
  it("blanks the indented lines below a statement it blanks, but one with a declaration on it", () => {
    const source = [
      'option commodity "USD"',
      '  name: "Euro"',
      "  ; note",
      "pushtag1 #trip",
      '  include "sub.bean"',
      "  ref: 1",
      "pushtag #trip",
      "  ref: 1",
      "",
    ].join("\n");
    expect(withoutRefusedStatements(source).split("\n")).toEqual([
      "",
      "",
      "",
      "",
      '  include "sub.bean"',
      "  ref: 1",
      "pushtag #trip",
      "  ref: 1",
      "",
    ]);
  });

  it("keeps the statements stock reads, the others, and a line inside a string", () => {
    const source = [
      "pushtag #trip ; why",
      'pushmeta qa-r6: "a"',
      "pushmeta qa-r7:",
      "pushmeta qa-r8: (1 + 2) USD",
      "popmeta qa-r8:",
      // A field written against the keyword is its own token (w31-routine/294).
      "pushtag#trip",
      "poptag#trip;c",
      'plugin"beancount.plugins.auto_accounts"',
      'include"sub.bean"',
      'option"title" "x"',
      // A key, which no statement starts with.
      "pushtag: #trip",
      "option-x: 1",
      'include "sub.bean"',
      'include "sub.bean" ; note',
      'include "sub.bean";note',
      'include "sub.bean"   \r',
      'plugin "beancount.plugins.auto_accounts"',
      'plugin "x" "config" ; note',
      '2026-09-02 * "first',
      'pushmeta qa-r9: "a" "b"',
      'last"',
      '2026-09-02 * "first',
      'include \\"sub.bean\\" archived',
      "pushtag1 #trip",
      'last"',
      // An indented one inside a dated directive (w31-routine/285): left for
      // directive-drop handling so the enclosing directive is dropped too.
      '  include "sub.bean" archived',
      "",
      // Clean standalone indented statements are kept.
      '  include "sub.bean"',
      '  include "sub.bean" ; note',
      '  include"sub.bean"',
      "",
    ].join("\n");
    expect(withoutRefusedStatements(source)).toBe(source);
  });

  // w31-routine/604: stock Beancount 3.2.3 refuses standalone indented
  // statements with trailing text or glued tokens (and BOM-prefixed ones) and
  // loads/runs/pushes nothing, while rustledger 0.24 still executed them.
  it("blanks standalone indented and BOM-prefixed statements stock refuses while keeping following lines and multiline strings (w31-routine/604)", () => {
    const refusedStandalone = [
      '  include "sub.bean" extra',
      '  include "sub.bean" "sub2.bean"',
      '  include "sub.bean" #archived',
      '  include "sub.bean" # archived',
      '  include "sub*.bean" extra',
      '\tinclude "sub.bean" extra',
      '  include"sub.bean" extra',
      '  includes "sub.bean"',
      '  include1 "sub.bean"',
      '  plugin "beancount.plugins.auto_accounts" extra',
      "  pushtag #trip extra",
      '  pushmeta qa: "a" "b"',
      '  popmeta qa: "b"',
    ];
    for (const line of refusedStandalone) {
      const source = [
        "2026-01-01 open Assets:Cash USD",
        "",
        line,
        '  include "sub2.bean"',
        "",
      ].join("\n");
      expect(withoutRefusedStatements(source)).toBe(
        [
          "2026-01-01 open Assets:Cash USD",
          "",
          "",
          '  include "sub2.bean"',
          "",
        ].join("\n"),
      );
    }
    // Leading UTF-8 BOM on line 1 (column-0 or indented) is preserved while blanking.
    expect(withoutRefusedStatements('\uFEFFinclude "sub.bean" extra\n')).toBe(
      "\uFEFF\n",
    );
    expect(withoutRefusedStatements('\uFEFF  include "sub.bean" extra\n')).toBe(
      "\uFEFF\n",
    );
    expect(withoutRefusedStatements('\uFEFF  include "sub.bean"\n')).toBe(
      '\uFEFF  include "sub.bean"\n',
    );
    // An indented refused-looking line inside a non-block multiline string stays untouched.
    const inNonBlockString = 'bad "first\n  include "sub.bean" extra\nlast"\n';
    expect(withoutRefusedStatements(inNonBlockString)).toBe(inNonBlockString);
  });

  // w31-routine/248: stock's lexer refuses a bool spelled `true`, `True`, `false` or
  // `False`, and its parser drops the statement that holds one.
  it("blanks each stack statement with a lowercase bool, and keeps TRUE", () => {
    const source = [
      "pushmeta qa-r10: true",
      "pushmeta qa-r11: False ; why",
      "pushmeta qa-r12: trueX",
      "pushmeta qa-r13: TRUE",
      '2026-09-02 * "x"',
      "  Assets:Cash  1 USD",
      "  Equity:Opening",
      "popmeta qa-r13: True",
      "popmeta qa-r13:",
      "pushtag #a false",
      "",
    ].join("\n");
    expect(withoutRefusedStatements(source).split("\n")).toEqual([
      "",
      "",
      "",
      "pushmeta qa-r13: TRUE",
      '2026-09-02 * "x"',
      "  Assets:Cash  1 USD",
      "  Equity:Opening",
      "",
      "popmeta qa-r13:",
      "",
      "",
    ]);
  });

  // w31-routine/259: stock's lexer refuses a date that is no calendar day, and its
  // parser drops the statement that holds one.
  it("blanks each stack statement with a date stock refuses, and keeps a calendar day", () => {
    const source = [
      "pushmeta due: 2026-02-30",
      "pushmeta posted: 0000-00-00 ; placeholder",
      "pushmeta leap: 2024-02-29",
      '2026-09-02 * "x"',
      "  Assets:Cash  1 USD",
      "  Equity:Opening",
      "popmeta leap: 2026-13-01",
      "popmeta leap:",
      "",
    ].join("\n");
    expect(withoutRefusedStatements(source).split("\n")).toEqual([
      "",
      "",
      "pushmeta leap: 2024-02-29",
      '2026-09-02 * "x"',
      "  Assets:Cash  1 USD",
      "  Equity:Opening",
      "",
      "popmeta leap:",
      "",
    ]);
  });

  it("is what the engine parses", () => {
    const source = 'pushmeta qa-r6: "a" "b"\n2026-09-02 open Assets:Cash\n';
    expect(parseableFiles({ "main.bean": source }, "main.bean")).toEqual({
      "main.bean": "\n2026-09-02 open Assets:Cash\n",
    });
    // The note's repro: the include stock refuses reaches the engine blank,
    // in the entry file and in an included one, and so does the plugin.
    const files = {
      "main.bean": [
        "2026-01-01 open Assets:Cash USD",
        'include "sub.bean" "sub2.bean"',
        'plugin "beancount.plugins.auto_accounts" # auto',
        'include "other.bean"',
        "",
      ].join("\n"),
      "sub.bean": "2026-02-01 balance Assets:Cash 0 USD\n",
      "other.bean": 'include "sub.bean" archived\n',
    };
    expect(parseableFiles(files, "main.bean")).toEqual({
      ...files,
      "main.bean": [
        "2026-01-01 open Assets:Cash USD",
        "",
        "",
        'include "other.bean"',
        "",
      ].join("\n"),
      "other.bean": "\n",
    });
  });
});

describe("withoutOptionsWithTrailers", () => {
  it("blanks an option line with text after its value, keeping the line", () => {
    const source = [
      'option "operating_currency" "GBP"',
      'option "operating_currency" "CHF" "USD"',
      'option "title" "T" extra',
      '  option "title" "U" 123 ; note',
      'option"title""V""W"',
      'option "title" "X" "a \\" quote" Y',
      'option "title" "Y" X}',
      "2024-01-01 open Assets:Cash",
      "",
    ].join("\r\n");
    expect(withoutOptionsWithTrailers(source).split("\r\n")).toEqual([
      'option "operating_currency" "GBP"',
      "",
      "",
      "",
      "",
      "",
      "",
      "2024-01-01 open Assets:Cash",
      "",
    ]);
  });

  it("leaves an option that ends at its value, a comment or a string alone", () => {
    const source = [
      'option "title" "T"',
      'option "title" "T"   ',
      'option "title" "T" ; "extra',
      'option "title" "T";x',
      'option "title" "T\\" ; still the value"',
      '; option "title" "T" extra',
      '2024-01-01 note Assets:Cash "first line',
      'option "title" "T" extra',
      'last line"',
      // A string that runs on to the next line: blanking would open one.
      'option "title" "T" "two',
      'lines"',
      "",
    ].join("\n");
    expect(withoutOptionsWithTrailers(source)).toBe(source);
  });

  it("is applied to the files the engine parses, includes too", () => {
    const files = {
      "main.bean": 'option "title" "T" extra\ninclude "b.bean"\n',
      "b.bean": 'option "operating_currency" "CHF" "USD"\n',
    };
    expect(parseableFiles(files, "main.bean")).toEqual({
      "main.bean": '\ninclude "b.bean"\n',
      "b.bean": "\n",
    });
    const plain = { "main.bean": 'option "title" "T" ; extra\n' };
    expect(parseableFiles(plain, "main.bean")).toBe(plain);
  });
});

/**
 * w31-routine/187, w31-routine/188. rustledger 0.24 booked a reduction written with a total
 * cost against the sale's date, so `-5 VTI {{500 USD}}` found no lot, and a
 * cover of a short written that way panicked the engine; the engine reads the
 * compound `{0 # 500 USD}` Beancount reads it as, in every spelling of a
 * total. The live booking is checked in `scripts/bare-total-cost-sale.ts`.
 */
describe("withCompoundTotalCosts", () => {
  it("writes a total cost with only a number and a currency as the compound", () => {
    const source = [
      '2026-08-22 * "sell"',
      "  Assets:Broker  -5 VTI {{500 USD}}",
      "  Assets:Broker  -5 VTI {{ 1,000.50 USD }} @ 120 USD ; sold",
      "  Assets:Broker  2 VTI {{50 /QA.B_1}}",
      "  Assets:Cash",
      "",
    ].join("\n");
    expect(withCompoundTotalCosts(source).split("\n")).toEqual([
      '2026-08-22 * "sell"',
      "  Assets:Broker  -5 VTI {0 # 500 USD}",
      "  Assets:Broker  -5 VTI { 0 # 1,000.50 USD } @ 120 USD ; sold",
      "  Assets:Broker  2 VTI {0 # 50 /QA.B_1}",
      "  Assets:Cash",
      "",
    ]);
  });

  it("writes a total with a label, date or merge, no space, an expression or a sign as the compound, before its amount", () => {
    const source = [
      '2026-08-22 * "sell"',
      '  Assets:Broker  -5 VTI {{500 USD, "lotA"}}',
      '  Assets:Broker  -5 VTI {{ 500 USD , "lot#A}}" }}',
      '  Assets:Broker  -5 VTI {{5,000 USD,"lotA"}}',
      '  Assets:Broker  -5 VTI {{"lotA", 500 USD}}',
      '  Assets:Broker  -5 VTI {{500 USD, "lotA", 2026-08-21}}',
      "  Assets:Broker  -5 VTI {{2026-08-21,500 USD}}",
      "  Assets:Broker  -5 VTI {{500 USD, *}}",
      "  Assets:Broker  -5 VTI {{500USD}}",
      "  Assets:Broker  -5 VTI {{(250*2) USD}}",
      "  Assets:Broker  -5 VTI {{250*2 USD}}",
      "  Assets:Broker  -5 VTI {{1000 / 2 USD}}",
      "  Assets:Broker  -5 VTI {{-(-500) USD}}",
      "  Assets:Broker  -5 VTI {{+500 USD}}",
      "  Assets:Broker  -5 VTI {{-500 USD}}",
      "  Assets:Cash",
      "",
    ].join("\n");
    expect(withCompoundTotalCosts(source).split("\n")).toEqual([
      '2026-08-22 * "sell"',
      '  Assets:Broker  -5 VTI {0 # 500 USD, "lotA"}',
      '  Assets:Broker  -5 VTI { 0 # 500 USD , "lot#A}}" }',
      '  Assets:Broker  -5 VTI {0 # 5,000 USD,"lotA"}',
      '  Assets:Broker  -5 VTI {"lotA", 0 # 500 USD}',
      '  Assets:Broker  -5 VTI {0 # 500 USD, "lotA", 2026-08-21}',
      "  Assets:Broker  -5 VTI {2026-08-21,0 # 500 USD}",
      "  Assets:Broker  -5 VTI {0 # 500 USD, *}",
      "  Assets:Broker  -5 VTI {0 # 500USD}",
      "  Assets:Broker  -5 VTI {0 # (250*2) USD}",
      "  Assets:Broker  -5 VTI {0 # 250*2 USD}",
      "  Assets:Broker  -5 VTI {0 # 1000 / 2 USD}",
      "  Assets:Broker  -5 VTI {0 # -(-500) USD}",
      "  Assets:Broker  -5 VTI {0 # +500 USD}",
      "  Assets:Broker  -5 VTI {0 # -500 USD}",
      "  Assets:Cash",
      "",
    ]);
  });

  it("writes a total with whitespace after `(` or unary signs as the compound (w31-routine/581)", () => {
    const source = [
      '2026-08-22 * "cover and sell"',
      "  Assets:Broker  5 VTI {{ ( 500 ) USD }}",
      "  Assets:Broker  -5 VTI {{ ( 250 * 2 ) USD }}",
      "  Assets:Broker  -5 VTI {{ + ( 500 ) USD }}",
      "  Assets:Broker  -5 VTI {{ - ( - 500 ) USD }}",
      "  Assets:Broker  -5 VTI {{ ( + 500 ) USD }}",
      "  Assets:Broker  -5 VTI {{ - ( 500 ) USD }}",
      "  Assets:Broker  -5 VTI {{ (\t500\t) USD }}",
      "  Assets:Broker  -5 VTI {{ ( ( 500 ) ) USD }}",
      "  Assets:Broker  -5 VTI {{ ( 1,000 + 2,000 ) USD }}",
      '  Assets:Broker  -5 VTI {{ ( 500 ) USD, 2026-01-02, "lot1" }}',
      '  Assets:Broker  -5 VTI {{ 2026-01-02, ( 500 ) USD, "lot1" }}',
      "  Assets:Broker  -5 VTI {{ ( 500 )USD }}",
      "  Assets:Broker  -5 VTI {{ ( 500 ) X }}",
      "  Assets:Broker  -5 VTI {{ ( 500 ) /ESZ26 }}",
      "  Assets:Broker  -5 VTI {{ ( 500 )/ESZ26 }}",
      "  Assets:Cash",
      "",
    ].join("\n");
    expect(withCompoundTotalCosts(source).split("\n")).toEqual([
      '2026-08-22 * "cover and sell"',
      "  Assets:Broker  5 VTI { 0 # ( 500 ) USD }",
      "  Assets:Broker  -5 VTI { 0 # ( 250 * 2 ) USD }",
      "  Assets:Broker  -5 VTI { 0 # + ( 500 ) USD }",
      "  Assets:Broker  -5 VTI { 0 # - ( - 500 ) USD }",
      "  Assets:Broker  -5 VTI { 0 # ( + 500 ) USD }",
      "  Assets:Broker  -5 VTI { 0 # - ( 500 ) USD }",
      "  Assets:Broker  -5 VTI { 0 # (\t500\t) USD }",
      "  Assets:Broker  -5 VTI { 0 # ( ( 500 ) ) USD }",
      "  Assets:Broker  -5 VTI { 0 # ( 1,000 + 2,000 ) USD }",
      '  Assets:Broker  -5 VTI { 0 # ( 500 ) USD, 2026-01-02, "lot1" }',
      '  Assets:Broker  -5 VTI { 2026-01-02, 0 # ( 500 ) USD, "lot1" }',
      "  Assets:Broker  -5 VTI { 0 # ( 500 )USD }",
      "  Assets:Broker  -5 VTI { 0 # ( 500 ) X }",
      "  Assets:Broker  -5 VTI { 0 # ( 500 ) /ESZ26 }",
      "  Assets:Broker  -5 VTI { 0 # ( 500 )/ESZ26 }",
      "  Assets:Cash",
      "",
    ]);
  });

  it("leaves a per-unit or compound cost, a total with no number or currency, and a malformed total alone", () => {
    const source = [
      '2026-08-22 * "sell"',
      "  Assets:Broker  -5 VTI {100 # 500 USD}",
      "  Assets:Broker  -5 VTI {{0 # 500 USD}}",
      "  Assets:Broker  -5 VTI {100 USD}",
      '  Assets:Broker  -5 VTI {500 USD, "lotA"}',
      "  Assets:Broker  -5 VTI {{500}}",
      "  Assets:Broker  -5 VTI {{USD}}",
      '  Assets:Broker  -5 VTI {{"lotA"}}',
      "  Assets:Broker  -5 VTI {{2026-08-21}}",
      "  Assets:Broker  -5 VTI {{ 2026-01-02 }}",
      "  Assets:Broker  -5 VTI {{}}",
      "  Assets:Broker  -5 VTI {{500 USD,}}",
      "  Assets:Broker  -5 VTI {{,500 USD}}",
      '  Assets:Broker  -5 VTI {{500 USD,,"lotA"}}',
      "  Assets:Broker  -5 VTI {{500 USD *}}",
      "  Assets:Broker  -5 VTI {{1000/4/2 USD}}",
      "  Assets:Broker  -5 VTI {{ foo USD }}",
      "  Assets:Broker  -5 VTI {{500 USD, TRUE}}",
      "  Assets:Broker  -5 VTI {{500 USD, FALSE}}",
      "  Assets:Broker  -5 VTI {{500 USD, NULL}}",
      "  Assets:Broker  -5 VTI {{500 TRUE}}",
      "  Assets:Broker  -5 VTI {{500 USD, QAB-}}",
      "  Assets:Broker  -5 VTI {{500 USD, 500 QAB-}}",
      "  Assets:Broker  -5 VTI {{500 USD, foo}}",
      "  Assets:Broker  -5 VTI {{ ( 2026-01-02 ) USD }}",
      "  Assets:Broker  -5 VTI {{ +2026-01-02 USD }}",
      "  Assets:Broker  -5 VTI {{ ( 500 USD }}",
      "  Assets:Broker  -5 VTI {{ 500 ) USD }}",
      "  Assets:Broker  -5 VTI {{ ( ) USD }}",
      "  Assets:Broker  -5 VTI {{ 500 + USD }}",
      "  Assets:Broker  -5 VTI {{ 500 / USD }}",
      "  Assets:Broker  -5 VTI {{ 500 500 USD }}",
      "  Assets:Broker  -5 VTI {{500 USD,",
      '  "a"}}',
      "  Assets:Cash",
      "",
    ].join("\n");
    expect(withCompoundTotalCosts(source)).toBe(source);
  });

  it("writes a total cost with a multiline quoted lot label as the compound, keeping line counts exact (w31-routine/592)", () => {
    const source = [
      '2026-01-03 * "cover and sell"',
      '  Assets:Broker  5 VTI {{500 USD, "a',
      'b"}}',
      '  Assets:Broker  -5 VTI {{500 USD, "lot',
      '1"}}',
      '  Assets:Broker  -5 VTI {{"a',
      'b", 500 USD}}',
      '  Assets:Broker  -5 VTI {{500 USD, "a\\"',
      'b"}}',
      '  Assets:Broker  -5 VTI {{500 USD, "a\\\\\\"',
      'b"}}',
      '  Assets:Broker  -5 VTI {{500 USD, "a{{b}}#c;d,e',
      'f"}}',
      '  Assets:Broker  -5 VTI {{ ( 250 * 2 ) USD, "line1',
      "line2",
      'line3" }}',
      '  Assets:Broker  -5 VTI {{500 USD, "lotA',
      '  "}}',
      "  Assets:Cash  -500 USD",
      "",
    ].join("\n");
    const rewritten = withCompoundTotalCosts(source);
    expect(rewritten.split("\n")).toEqual([
      '2026-01-03 * "cover and sell"',
      '  Assets:Broker  5 VTI {0 # 500 USD, "a',
      'b"}',
      '  Assets:Broker  -5 VTI {0 # 500 USD, "lot',
      '1"}',
      '  Assets:Broker  -5 VTI {"a',
      'b", 0 # 500 USD}',
      '  Assets:Broker  -5 VTI {0 # 500 USD, "a\\"',
      'b"}',
      '  Assets:Broker  -5 VTI {0 # 500 USD, "a\\\\\\"',
      'b"}',
      '  Assets:Broker  -5 VTI {0 # 500 USD, "a{{b}}#c;d,e',
      'f"}',
      '  Assets:Broker  -5 VTI { 0 # ( 250 * 2 ) USD, "line1',
      "line2",
      'line3" }',
      '  Assets:Broker  -5 VTI {0 # 500 USD, "lotA',
      '  "}',
      "  Assets:Cash  -500 USD",
      "",
    ]);
    expect(rewritten.split("\n").length).toBe(source.split("\n").length);
  });

  it("keeps only the first cost amount when a total cost repeats amounts, matching stock booking (w31-routine/592)", () => {
    const source = [
      '2026-01-03 * "cover"',
      "  Assets:Broker  5 VTI {{500 USD, 500 USD}}",
      "  Assets:Broker  5 VTI {{500 USD, 600 USD}}",
      "  Assets:Broker  5 VTI {{600 USD, 500 USD}}",
      "  Assets:Broker  5 VTI {{500 USD, 600 USD, 700 USD}}",
      "  Assets:Broker  5 VTI {{500 USD, USD}}",
      "  Assets:Broker  5 VTI {{USD, 500 USD}}",
      "  Assets:Broker  5 VTI {{500, 600 USD}}",
      "  Assets:Broker  5 VTI {{500 USD, 600}}",
      "  Assets:Broker  5 VTI {{500, 600}}",
      '  Assets:Broker  5 VTI {{500 USD, "a',
      'b", 600 USD}}',
      "  Assets:Broker  5 VTI {{500 USD, 500 USD, *}}",
      "  Assets:Broker  5 VTI {{ ( 500 ) USD, ( 600 ) USD }}",
      "  Assets:Cash  -500 USD",
      "",
    ].join("\n");
    const rewritten = withCompoundTotalCosts(source);
    expect(rewritten.split("\n")).toEqual([
      '2026-01-03 * "cover"',
      "  Assets:Broker  5 VTI {0 # 500 USD}",
      "  Assets:Broker  5 VTI {0 # 500 USD}",
      "  Assets:Broker  5 VTI {0 # 600 USD}",
      "  Assets:Broker  5 VTI {0 # 500 USD}",
      "  Assets:Broker  5 VTI {0 # 500 USD}",
      "  Assets:Broker  5 VTI {USD}",
      "  Assets:Broker  5 VTI {0 # 500}",
      "  Assets:Broker  5 VTI {0 # 500 USD}",
      "  Assets:Broker  5 VTI {0 # 500}",
      '  Assets:Broker  5 VTI {0 # 500 USD, "a',
      'b"}',
      "  Assets:Broker  5 VTI {0 # 500 USD, *}",
      "  Assets:Broker  5 VTI { 0 # ( 500 ) USD}",
      "  Assets:Cash  -500 USD",
      "",
    ]);
    expect(rewritten.split("\n").length).toBe(source.split("\n").length);
  });

  it("leaves a total cost inside a string or a comment alone", () => {
    const source = [
      '2026-08-22 * "sold -5 VTI {{500 USD}}"',
      '  memo: "a',
      '  -5 VTI {{500 USD}} b"',
      '  memo2: "x {{',
      '  500 USD, \\"lotA\\"}} y"',
      "  Assets:Cash  1 USD ; was {{500 USD}}",
      '  Assets:Cash  1 USD ; was {{500 USD, "lotA"}}',
      "; Assets:Broker  -5 VTI {{500 USD}}",
      "  Assets:Broker  -5 VTI {{500 USD ; x}}",
      "  Equity:Open",
      "",
    ].join("\n");
    expect(withCompoundTotalCosts(source)).toBe(source);
  });

  it("is applied to the files the engine parses, after a leading zero, keeping lines", () => {
    const files = {
      "main.bean": 'include "b.bean"\n',
      "b.bean": [
        "2026-08-22 *",
        '  Assets:Broker  -5 VTI {{.5 USD, "lotA"}}',
        "  Assets:Broker  -5 VTI {{ ( .5 * 1000 ) USD }}",
        "  Assets:Broker  -5 VTI {{ ( 500 ) }}",
        "  Assets:Cash  500 USD",
        "",
      ].join("\n"),
    };
    expect(parseableFiles(files, "main.bean")).toEqual({
      "main.bean": 'include "b.bean"\n',
      "b.bean": [
        "2026-08-22 *",
        '  Assets:Broker  -5 VTI {0 # 0.5 USD, "lotA"}',
        "  Assets:Broker  -5 VTI { 0 # ( 0.5 * 1000 ) USD }",
        "  Assets:Broker  -5 VTI { 0 # ( 500 ) USD }",
        "  Assets:Cash  500 USD",
        "",
      ].join("\n"),
    });
    const malformed = {
      "main.bean": "2026-08-22 *\n  Assets:Broker  -5 VTI {{500 USD,}}\n",
    };
    expect(parseableFiles(malformed, "main.bean")).toBe(malformed);
  });
});

/**
 * w31-routine/189. rustledger 0.24 read the number a compound cost leaves out as zero,
 * so `10 VTI {# 5 USD}` paid with 1005 USD booked a 0.50 USD lot and was
 * refused unbalanced, and a sale written that way found no lot; the engine
 * reads the currency-only cost Beancount books it as. The live booking is
 * checked in `scripts/compound-cost-interpolation.ts`.
 */
describe("withCurrencyOnlyCompoundCosts", () => {
  it("blanks the number and `#` of a compound with one number left out, keeping every column", () => {
    const source = [
      '2026-08-21 * "buy"',
      "  Assets:Broker  10 VTI {# 5 USD}",
      "  Assets:Broker  10 VTI {100 # USD}",
      '  Assets:Broker  10 VTI {# 5 USD, "c1"}',
      '  Assets:Broker  10 VTI {"c1", 2026-01-15, # 5 USD}',
      "  Assets:Broker  10 VTI {2026-01-15,100 # USD} @ 101 USD ; fee in cost",
      "  Assets:Broker  10 VTI {# 5 USD, *}",
      '  Assets:Broker  10 VTI {# 5 USD, "a#b}"}',
      "  Assets:Broker  10 VTI { # 1,000.50 USD }",
      "  Assets:Broker  10 VTI {#\t(2+3)\t/QA.B_1}",
      "  Assets:Broker  10 VTI {# -(-5) * 2 USD}",
      "  Assets:Broker  10 VTI {# +5USD}",
      "  Assets:Broker  10 VTI {100# USD}",
      "  Assets:Broker  10 VTI {(200 / 2) # USD}",
      "  Assets:Broker  -10 VTI {# 5 USD} @ 120 USD",
      "  Assets:Cash",
      "",
    ].join("\n");
    const rewritten = withCurrencyOnlyCompoundCosts(source).split("\n");
    expect(rewritten).toEqual([
      '2026-08-21 * "buy"',
      "  Assets:Broker  10 VTI {    USD}",
      "  Assets:Broker  10 VTI {      USD}",
      '  Assets:Broker  10 VTI {    USD, "c1"}',
      '  Assets:Broker  10 VTI {"c1", 2026-01-15,     USD}',
      "  Assets:Broker  10 VTI {2026-01-15,      USD} @ 101 USD ; fee in cost",
      "  Assets:Broker  10 VTI {    USD, *}",
      '  Assets:Broker  10 VTI {    USD, "a#b}"}',
      "  Assets:Broker  10 VTI {            USD }",
      "  Assets:Broker  10 VTI {        /QA.B_1}",
      "  Assets:Broker  10 VTI {            USD}",
      "  Assets:Broker  10 VTI {    USD}",
      "  Assets:Broker  10 VTI {     USD}",
      "  Assets:Broker  10 VTI {            USD}",
      "  Assets:Broker  -10 VTI {    USD} @ 120 USD",
      "  Assets:Cash",
      "",
    ]);
    rewritten.forEach((line, at) =>
      expect(line).toHaveLength(source.split("\n")[at].length),
    );
  });

  it("leaves both numbers out, both written, a `#` lexed as a tag, a malformed number and a second amount alone", () => {
    const source = [
      '2026-08-21 * "buy"',
      "  Assets:Broker  10 VTI {# USD}",
      "  Assets:Broker  10 VTI {100 # 5 USD}",
      "  Assets:Broker  10 VTI {0 # 500 USD}",
      "  Assets:Broker  10 VTI {{# 5 USD}}",
      "  Assets:Broker  10 VTI {{500 USD}}",
      "  Assets:Broker  10 VTI {100.5 USD}",
      "  Assets:Broker  10 VTI {#5 USD}",
      "  Assets:Broker  10 VTI {100#USD}",
      "  Assets:Broker  10 VTI {100 #USD}",
      "  Assets:Broker  10 VTI {#-5 USD}",
      "  Assets:Broker  10 VTI {# 5 5 USD}",
      "  Assets:Broker  10 VTI {# 2026-01-01 USD}",
      "  Assets:Broker  10 VTI {# 1000/2/5 USD}",
      "  Assets:Broker  10 VTI {# (5 USD}",
      "  Assets:Broker  10 VTI {# 5) USD}",
      "  Assets:Broker  10 VTI {# () USD}",
      "  Assets:Broker  10 VTI {# 5 ** 2 USD}",
      "  Assets:Broker  10 VTI {# 5 + USD}",
      "  Assets:Broker  10 VTI {# 5}",
      "  Assets:Broker  10 VTI {# 5 USD EUR}",
      "  Assets:Broker  10 VTI {# 5 USD, 100 USD}",
      "  Assets:Broker  10 VTI {# 5 USD,}",
      '  Assets:Broker  10 VTI {# 5 USD,,"c1"}',
      "  Assets:Broker  10 VTI {# 5 USD *}",
      '  Assets:Broker  10 VTI {"c1" # 5 USD}',
      "  Assets:Broker  10 VTI {# 5 # 5 USD}",
      "  Assets:Cash",
      "",
    ].join("\n");
    expect(withCurrencyOnlyCompoundCosts(source)).toBe(source);
  });

  it("leaves a compound cost inside a string or a comment alone", () => {
    const source = [
      '2026-08-21 * "buy 10 VTI {# 5 USD}" #tag',
      '  memo: "a',
      '  10 VTI {# 5 USD} b"',
      '  memo2: "x {',
      '  # 5 USD, \\"c1\\"} y"',
      "  Assets:Cash  1 USD ; was {# 5 USD}",
      "; Assets:Broker  10 VTI {# 5 USD}",
      "  Assets:Broker  10 VTI {# 5 USD ; x}",
      '  Assets:Broker  10 VTI {# 5 USD, "c1',
      '  "}',
      "  Equity:Open",
      "",
    ].join("\n");
    expect(withCurrencyOnlyCompoundCosts(source)).toBe(source);
  });

  it("is applied to the files the engine parses, after a leading zero and a total cost, keeping lines", () => {
    const files = {
      "main.bean": 'include "b.bean"\n',
      "b.bean":
        '2026-08-21 *\n  Assets:Broker  10 VTI {# .5 USD, "c1"}\n  Assets:Broker  -5 VTI {{500 USD}}\n  Assets:Cash\n',
    };
    expect(parseableFiles(files, "main.bean")).toEqual({
      "main.bean": 'include "b.bean"\n',
      "b.bean":
        '2026-08-21 *\n  Assets:Broker  10 VTI {      USD, "c1"}\n  Assets:Broker  -5 VTI {0 # 500 USD}\n  Assets:Cash\n',
    });
    const tagged = {
      "main.bean": "2026-08-21 *\n  Assets:Broker  10 VTI {#5 USD}\n",
    };
    expect(parseableFiles(tagged, "main.bean")).toBe(tagged);
  });
});

describe("withTotalCostsRead", () => {
  const sale = (
    number: NonNullable<
      NonNullable<
        Extract<
          DirectiveJson,
          { type: "transaction" }
        >["postings"][number]["cost"]
      >["number"]
    >,
  ): DirectiveJson => ({
    type: "transaction",
    date: "2026-08-22",
    flag: "*",
    narration: "sell",
    tags: [],
    links: [],
    postings: [
      {
        account: "Assets:Broker",
        units: { number: "-5", currency: "VTI" },
        cost: { number, currency: "USD", label: "lot" },
      },
      { account: "Assets:Cash", units: { number: "505", currency: "USD" } },
    ],
  });

  it("reads a compound with a zero per-unit part as the total it is", () => {
    const [read] = withTotalCostsRead([
      sale({ kind: "compound", per_unit: "0", total: "505" }),
    ]);
    expect(read).toEqual(sale({ kind: "total", value: "505" }));
  });

  it("returns every other directive as it was", () => {
    const kept = [
      sale({ kind: "compound", per_unit: "100", total: "5" }),
      sale({ kind: "compound", per_unit: "0.00", total: "505" }),
      sale({ kind: "per_unit", value: "0" }),
      sale({ kind: "per_unit_from_total", per_unit: "0", total: "505" }),
      sale({ kind: "total", value: "505" }),
      {
        type: "open",
        date: "2026-08-20",
        account: "Assets:Cash",
        currencies: [],
      } as DirectiveJson,
    ];
    const read = withTotalCostsRead(kept);
    read.forEach((directive, at) => expect(directive).toBe(kept[at]));
  });
});

/**
 * w31-routine/192. Beancount reads `%` as a flag on a transaction and a posting;
 * rustledger 0.24 reads it as a comment, dropping the posting without a word
 * and refusing the transaction. The parse hands the engine a flag no line of
 * the ledger uses and reads `%` back. The live run is `scripts/percent-flags.ts`.
 */
describe("% flags", () => {
  const ledger = [
    "2026-01-01 open Assets:Cash",
    "",
    '2026-02-05 * "posting flags"',
    "  % Assets:Cash  -7 USD",
    "\t%\tExpenses:Food  7 USD",
    "",
    '2026/2/6 %"transaction flag" "50% off" ; 5% back',
    "  Assets:Cash  -1 USD",
    "  Expenses:Food",
    "",
  ].join("\n");

  it("writes each % after a date or opening an indented line as the stand-in, keeping every column", () => {
    const written = withPercentFlags(ledger, "&");
    expect(written.split("\n")).toEqual([
      "2026-01-01 open Assets:Cash",
      "",
      '2026-02-05 * "posting flags"',
      "  & Assets:Cash  -7 USD",
      "\t&\tExpenses:Food  7 USD",
      "",
      '2026/2/6 &"transaction flag" "50% off" ; 5% back',
      "  Assets:Cash  -1 USD",
      "  Expenses:Food",
      "",
    ]);
    expect(written).toHaveLength(ledger.length);
  });

  it("leaves a % in a string, a comment, a column-0 line or mid-line alone", () => {
    const source = [
      '2026-02-05 note Assets:Cash "rates:',
      "  % not a flag",
      '2026-02-06 %"',
      "; 2026-02-07 % commented",
      "% org line",
      "  Assets:Cash  -1 USD ; % fee",
      "  rate: 5%",
      "",
    ].join("\n");
    expect(withPercentFlags(source, "&")).toBe(source);
  });

  it("chooses a stand-in no dated or indented line of any file starts with", () => {
    expect(percentFlagStandIn({ "main.bean": ledger })).toBe("&");
    expect(
      percentFlagStandIn({
        "main.bean": ledger,
        "b.bean": '2026-03-01 & "x"\n  Assets:Cash 1 USD\n',
      }),
    ).toBe("?");
    // `&` and `?` taken, and a % with no space after it: no capital fits.
    expect(
      percentFlagStandIn({
        "main.bean": ledger,
        "b.bean": '2026-03-01 & "x"\n  ?Assets:Cash 1 USD\n',
      }),
    ).toBeUndefined();
    // With a space after every %, a capital nobody writes as a flag.
    expect(
      percentFlagStandIn({
        "main.bean":
          '2026-03-01 & "x"\n  ? Assets:Cash 1 USD\n  Q Assets:Cash 1 USD\n2026-03-02 % "y"\n  % Assets:Cash 1 USD\n',
      }),
    ).toBe("X");
  });

  it("chooses a capital for a bare % header, at the end of its line or its file, beside & and ? flags (w31-routine/303)", () => {
    const flags =
      '2026-01-02 & "Bakery"\n  Assets:Cash  -4 USD\n2026-01-03 ? "Cafe"\n  Assets:Cash  -3 USD\n';
    const bare = "2026-01-17 %\n  Expenses:Food  10 USD\n  Assets:Cash\n";
    expect(percentFlagStandIn({ "main.bean": `${flags}${bare}` })).toBe("Q");
    expect(
      percentFlagStandIn({
        "main.bean": `${flags}${bare}`.replace(/\n/gu, "\r\n"),
      }),
    ).toBe("Q");
    expect(percentFlagStandIn({ "main.bean": `${flags}2026-01-17 %` })).toBe(
      "Q",
    );
    // A posting's % glued to its account is spaced first (w31-routine/256).
    expect(
      percentFlagStandIn({
        "main.bean": `${flags}${bare}`.replace(
          "  Assets:Cash\n",
          "  %Assets:Cash\n",
        ),
      }),
    ).toBe("Q");
    expect(
      parseableFiles({ "main.bean": `${flags}${bare}` }, "main.bean"),
    ).toEqual({
      "main.bean": `${flags}2026-01-17 Q\n  Expenses:Food  10 USD\n  Assets:Cash\n`,
    });
  });

  it("chooses nothing when no % flag is written", () => {
    expect(
      percentFlagStandIn({
        "main.bean":
          '2026-03-01 * "50% off" ; 5%\n  Assets:Cash 1 USD\n% org\n',
      }),
    ).toBeUndefined();
  });

  it("is applied to the files the engine parses, includes too", () => {
    const files = {
      "main.bean": 'include "b.bean"\n2026-03-01 & "x"\n  Assets:Cash 1 USD\n',
      "b.bean": '2026-03-02 % "y"\n  % Assets:Cash 1 USD\n% org "line\n',
    };
    expect(parseableFiles(files, "main.bean")).toEqual({
      "main.bean": files["main.bean"],
      "b.bean": '2026-03-02 ? "y"\n  ? Assets:Cash 1 USD\n; org "line\n',
    });
  });

  const transaction = (flag: string, postingFlag?: string): DirectiveJson => ({
    type: "transaction",
    date: "2026-03-02",
    flag,
    narration: "y",
    tags: [],
    links: [],
    postings: [
      {
        account: "Assets:Cash",
        units: { number: "1", currency: "USD" },
        ...(postingFlag === undefined ? {} : { flag: postingFlag }),
      },
    ],
  });

  it("reads the stand-in back as % on a transaction and a posting, and no other flag", () => {
    const files = {
      "main.bean": '2026-03-01 & "x"\n  Assets:Cash 1 USD\n',
      "b.bean": '2026-03-02 % "y"\n  % Assets:Cash 1 USD\n',
    };
    expect(
      readAsWritten(
        [transaction("?", "?"), transaction("&", "&"), transaction("*")],
        files,
      ),
    ).toEqual([transaction("%", "%"), transaction("&", "&"), transaction("*")]);
    const unflagged = [transaction("&", "&")];
    expect(readAsWritten(unflagged, { "main.bean": "" })).toEqual([
      transaction("&", "&"),
    ]);
  });

  it("reads the stand-in back as % in BQL's flag columns only", () => {
    const result = (): QueryResult => ({
      columns: ["flag", "POSTING_FLAG", "entry.flag", "narration", "f"],
      rows: [
        ["?", "?", "?", "?", "?"],
        ["*", null, "*", "x", "*"],
      ],
      errors: [],
    });
    expect(withPercentFlagCells(result(), "?").rows).toEqual([
      ["%", "%", "%", "?", "?"],
      ["*", null, "*", "x", "*"],
    ]);
    expect(withPercentFlagCells(result(), undefined)).toEqual(result());
  });
});

/**
 * w31-routine/256. Stock's lexer reads `!`, `*`, `&`, `?` and `%` as tokens of their
 * own, so `  !Assets:Cash  -5.00 USD` is a `!` posting; rustledger 0.24
 * refused the line and dropped the posting. The live check against stock is
 * `scripts/flags-against-accounts.ts` (`verify:rustledger`).
 */
describe("flags written against their accounts", () => {
  it("spaces each flag stock reads from its account, the space taken from the indent", () => {
    const source = [
      '2026-11-30 * "qa"',
      "  !Assets:Cash  -5.00 USD",
      "  *Assets:Cash  -5.00 USD",
      "  &Assets:Cash  -5.00 USD",
      "  ?Assets:Cash  -5.00 USD",
      "  %Assets:Cash  -5.00 USD",
      "\t\t!Expenses:Food  5 USD ; fee",
      "    !Активы:Cash",
      "  !资产:现金",
      "",
    ].join("\n");
    const written = withFlagsSpacedFromAccounts(source).split("\n");
    expect(written).toEqual([
      '2026-11-30 * "qa"',
      " ! Assets:Cash  -5.00 USD",
      " * Assets:Cash  -5.00 USD",
      " & Assets:Cash  -5.00 USD",
      " ? Assets:Cash  -5.00 USD",
      " % Assets:Cash  -5.00 USD",
      "\t! Expenses:Food  5 USD ; fee",
      "   ! Активы:Cash",
      " ! 资产:现金",
      "",
    ]);
    // The account, and every column after it, stays where it was written.
    const accountAt = (line: string) => line.search(/[^\s!*&?%]/u);
    source.split("\n").forEach((was, at) => {
      expect(written[at]).toHaveLength(was.length);
      expect(accountAt(written[at]!)).toBe(accountAt(was));
    });
  });

  it("grows a line by one where a one-character indent has no space to give", () => {
    expect(
      withFlagsSpacedFromAccounts(
        '2026-11-30 * "qa"\n\t!Assets:Cash\t-5.00 USD\n %Assets:Cash\n',
      ),
    ).toBe('2026-11-30 * "qa"\n\t! Assets:Cash\t-5.00 USD\n % Assets:Cash\n');
  });

  it("leaves spaced flags, a tag, a header, a key, a column-0 line, strings and comments alone", () => {
    const source = [
      '2026-11-30 !"payee" "flag against the payee"',
      "  ! Assets:Cash  -5.00 USD",
      "  &\tAssets:Cash  -5.00 USD",
      "  M Assets:Cash  -5.00 USD",
      "  #Assets:Cash  -5.00 USD",
      "  # Assets:Cash  -5.00 USD",
      "  PAssets:Cash  -5.00 USD",
      '  !note: "x"',
      "  !!Assets:Cash",
      "!Assets:Cash  -5.00 USD",
      '2026-12-01 note Assets:Cash "two lines',
      '  !Assets:Cash inside a string"',
      "  Assets:Cash  -5.00 USD ; !Assets:Cash",
      "",
    ].join("\n");
    expect(withFlagsSpacedFromAccounts(source)).toBe(source);
  });

  it("is applied to the files the engine parses, includes too, before the % stand-in", () => {
    const files = {
      "main.bean":
        'include "b.bean"\n2026-03-01 & "x"\n  ?Assets:Cash  1 USD\n  Equity:Opening\n',
      "b.bean": '2026-03-02 * "y"\n  %Assets:Cash  1 USD\n  Equity:Opening\n',
    };
    // `&` and `?` are taken, and the `%` is spaced first, so a capital stands in.
    expect(percentFlagStandIn(files)).toBe("Q");
    expect(parseableFiles(files, "main.bean")).toEqual({
      "main.bean":
        'include "b.bean"\n2026-03-01 & "x"\n ? Assets:Cash  1 USD\n  Equity:Opening\n',
      "b.bean": '2026-03-02 * "y"\n Q Assets:Cash  1 USD\n  Equity:Opening\n',
    });
  });
});

/**
 * w31-routine/258. Stock's lexer reads a date's year from four digits or more and its
 * month and day from any number, each with `int()`, so `2026-01-005` is
 * 2026-01-05 and bean-check 3.2.3 reads it clean. rustledger 0.24 refused the
 * directive (`parse error: unexpected input`), lost a cost date's
 * transaction, and read a metadata or `custom` value as 5. The live engine
 * run is `scripts/stock-dates.ts`.
 */
describe("withStockDates", () => {
  it("writes each date part the engine cannot read at its width, the token padded to its length", () => {
    const source = [
      '2026-01-005 * "x"',
      '2026-001-05 * "x"',
      '02026-01-05 * "x"',
      '002026-01-05 * "x"',
      '2026/01/005 * "x"',
      "2026-1-0005 open Assets:Cash",
      "2026-01-006 balance Assets:Cash  -6 USD",
      "2026-01-005 price QAX  6 USD",
      "  Assets:Stock  1 QAX {6 USD, 2026-01-005}",
      "  Assets:Stock  1 QAX {6 USD,2026-01-005}",
      "  Assets:Stock  -1 QAX {2026-01-005}",
      "  due: 2026-01-005",
      '2026-01-02 custom "x" 2026-01-005 "after"',
      "",
    ].join("\n");
    const written = withStockDates(source).split("\n");
    expect(written).toEqual([
      '2026-01-05  * "x"',
      '2026-01-05  * "x"',
      '2026-01-05  * "x"',
      '2026-01-05   * "x"',
      '2026/01/05  * "x"',
      "2026-1-05   open Assets:Cash",
      "2026-01-06  balance Assets:Cash  -6 USD",
      "2026-01-05  price QAX  6 USD",
      "  Assets:Stock  1 QAX {6 USD, 2026-01-05 }",
      "  Assets:Stock  1 QAX {6 USD,2026-01-05 }",
      "  Assets:Stock  -1 QAX {2026-01-05 }",
      "  due: 2026-01-05 ",
      '2026-01-02 custom "x" 2026-01-05  "after"',
      "",
    ]);
    source.split("\n").forEach((was, at) => {
      expect(written[at]).toHaveLength(was.length);
    });
  });

  it("leaves dates the engine reads, values stock refuses, other tokens, strings and comments alone", () => {
    const source = [
      '2026-01-05 * "x" "2026-01-005 in a string"',
      '2026-1-5 * "x"',
      "2026/01/05 open Assets:Cash ; opened 2026-01-005",
      '20260-01-05 * "year past 9999"',
      '00000-01-05 * "year 0"',
      '2026-01-0100 * "day 100"',
      '2026-0100-01 * "month 100"',
      "2026-01-01 open Assets:2026-01-005",
      '2026-01-01 * "x" #trip-2026-01-005 ^inv-2026-001-05',
      "  Assets:Cash  1,2026-01-005 USD",
      "  Assets:Cash  1.2026-01-005 USD",
      '2026-12-01 note Assets:Cash "two lines',
      '2026-01-005 inside a string"',
      "",
    ].join("\n");
    expect(withStockDates(source)).toBe(source);
  });

  it("is applied to the files the engine parses, includes too", () => {
    const files = {
      "main.bean":
        'include "b.bean"\n2026-01-001 open Assets:Cash\n2026-01-01 open Equity:Opening\n',
      "b.bean": '2026-001-05 * "y"\n  Assets:Cash  1 USD\n  Equity:Opening\n',
    };
    expect(parseableFiles(files, "main.bean")).toEqual({
      "main.bean":
        'include "b.bean"\n2026-01-01  open Assets:Cash\n2026-01-01 open Equity:Opening\n',
      "b.bean": '2026-01-05  * "y"\n  Assets:Cash  1 USD\n  Equity:Opening\n',
    });
  });

  // w31-routine/609: colon-glued metadata dates (`  due:02026-01-05`,
  // `pushmeta due:02026-01-05`) are rewritten while account colons, strings,
  // comments and invalid single-char keys stay untouched.
  it("rewrites colon-glued extended metadata dates without touching account colons or strings", () => {
    const source = [
      "  due:02026-01-05",
      "    due:02026-01-05",
      "\tdue:2026-01-005",
      "  due:2026-001-05",
      "  due:2026/01/005",
      "pushmeta due:02026-01-05",
      "pushmeta\tdue:2026-01-005",
      "  due:-02026-01-05",
      "  due:2026/01/05",
      "2026-01-01 open Assets:2026-01-005",
      "  due:Assets:2026-01-005",
      "2026-01-01 open Assets:2025ab:2026-01-005",
      "  a:02026-01-05",
      '  memo: "due:02026-01-05"',
      "  ; due:02026-01-05",
      "",
    ].join("\n");
    const written = withStockDates(source).split("\n");
    expect(written).toEqual([
      "  due:2026-01-05 ",
      "    due:2026-01-05 ",
      "\tdue:2026-01-05 ",
      "  due:2026-01-05 ",
      "  due:2026/01/05 ",
      "pushmeta due:2026-01-05 ",
      "pushmeta\tdue:2026-01-05 ",
      "  due:-2026-01-05 ",
      "  due:2026/01/05",
      "2026-01-01 open Assets:2026-01-005",
      "  due:Assets:2026-01-005",
      "2026-01-01 open Assets:2025ab:2026-01-005",
      "  a:02026-01-05",
      '  memo: "due:02026-01-05"',
      "  ; due:02026-01-05",
      "",
    ]);
    source.split("\n").forEach((was, at) => {
      expect(written[at]).toHaveLength(was.length);
    });
  });

  it("blanks directives and pushmeta statements holding colon-glued refused dates in parseableFiles", () => {
    const files = {
      "main.bean": [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        "pushmeta due:2026-02-30",
        '2026-01-02 * "Coffee"',
        "  due:2026-02-30",
        "  Assets:Cash  -5 USD",
        "  Expenses:Food  5 USD",
        '2026-01-03 * "Keep"',
        "  due:02026-01-05",
        "  Assets:Cash  -1 USD",
        "  Expenses:Food  1 USD",
        "",
      ].join("\n"),
    };
    expect(parseableFiles(files, "main.bean")["main.bean"]).toBe(
      [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Expenses:Food USD",
        "",
        "",
        "",
        "",
        "",
        '2026-01-03 * "Keep"',
        "  due:2026-01-05 ",
        "  Assets:Cash  -1 USD",
        "  Expenses:Food  1 USD",
        "",
      ].join("\n"),
    );
  });
});

// w31-routine/560: `withGlobIncludesListed` runs after declaration recovery
// and refused-statement blanking, and skips lines inside multiline strings.
describe("parseableFiles and glob includes", () => {
  it("rewrites recovered glob includes after recovery and preserves multiline custom directives", () => {
    const custom = {
      "main.bean":
        '2026-08-30 custom "memo" "first\ninclude " 2 * 3 "second"\n',
    };
    expect(parseableFiles(custom, "main.bean")["main.bean"]).toBe(
      '2026-08-30 custom "memo" "first\ninclude " 6     "second"\n',
    );

    const commentedStar = {
      "main.bean": '2026-08-30 custom "memo" "first\ninclude " ; * "\n',
    };
    expect(parseableFiles(commentedStar, "main.bean")).toBe(commentedStar);

    const recoveredUnmatched = {
      "main.bean": '// include "qa-20261214/**.bean"\n',
    };
    expect(parseableFiles(recoveredUnmatched, "main.bean")["main.bean"]).toBe(
      'include    "\0qa-20261214/[*][*].bean"\n',
    );
  });
});

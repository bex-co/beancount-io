import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  dropClosingMarkers,
  marksClosingPostings,
  withStockClosingMarkers,
} from "../check-closing";

/**
 * w31-routine/191: Beancount's `check_closing` reads a posting's `closing` value with
 * Python truthiness; rustledger 0.24's honours only `TRUE`. The live engine
 * path, against stock bean-check and bean-query, is `verify:rustledger`.
 */
const PLUGIN = 'plugin "beancount.plugins.check_closing"';

/** A partly repaid loan whose repayment carries `closing: <value>` on line 5. */
const loan = (value: string, plugin = PLUGIN) =>
  [
    plugin,
    "2026-08-30 open Liabilities:Loan USD",
    "",
    '2026-08-31 * "repay part"',
    "  Liabilities:Loan    60.00 USD",
    `    closing: ${value}`,
    "  Assets:Cash        -60.00 USD",
    "",
  ].join("\n");

const rewritten = (files: FileMap, path = "main.bean") =>
  withStockClosingMarkers(files, "main.bean")[path]!.split("\n");

describe("withStockClosingMarkers", () => {
  // Stock 3.2.3 adds the zero balance for each of these.
  it.each([
    '"TRUE"',
    '"yes"',
    '"FALSE"',
    '"false"',
    '"0"',
    '"yes" ; from the bank',
    '"yes"   ',
    "1",
    "-1",
    "1,000",
    "(1)",
    "1/3",
    "2026-01-01",
    "2026/1/1",
    "5 USD",
    "(2+3) USD",
    "Assets:Cash",
    "USD",
    "#paid-off",
  ])("hands the engine closing: TRUE for closing: %s", (value) => {
    const lines = rewritten({ "main.bean": loan(value) });
    expect(lines).toHaveLength(loan(value).split("\n").length);
    expect(lines[5]).toBe("    closing: TRUE");
    expect(lines.filter((_, at) => at !== 5)).toEqual(
      loan(value)
        .split("\n")
        .filter((_, at) => at !== 5),
    );
  });

  it("reads a value written right after the colon", () => {
    const source = loan('"yes"').replace('closing: "yes"', 'closing:"yes"');
    expect(rewritten({ "main.bean": source })[5]).toBe("    closing: TRUE");
  });

  // Stock adds no balance for these, or the engine already reads it.
  it.each([
    "TRUE",
    "FALSE",
    "NULL",
    "",
    '""',
    "0",
    "0.00",
    "-0.00",
    "2-2",
    "0 USD",
    "(2-2) USD",
    // No value Beancount reads: its syntax error stays the engine's.
    "yes",
    "true",
    ".5",
    "1/0",
    '"yes" extra',
  ])("leaves closing: %s as written", (value) => {
    const files: FileMap = { "main.bean": loan(value) };
    expect(withStockClosingMarkers(files, "main.bean")).toBe(files);
  });

  it("leaves the files alone when the entry point does not run check_closing", () => {
    const files: FileMap = { "main.bean": loan('"yes"', "") };
    expect(withStockClosingMarkers(files, "main.bean")).toBe(files);
    const included: FileMap = {
      "main.bean": 'include "loan.bean"\n',
      "loan.bean": loan('"yes"'),
    };
    expect(withStockClosingMarkers(included, "main.bean")).toBe(included);
  });

  it("rewrites a marker in an included file", () => {
    const files: FileMap = {
      "main.bean": `${PLUGIN}\ninclude "loan.bean"\n`,
      "loan.bean": loan('"yes"', ""),
    };
    const result = withStockClosingMarkers(files, "main.bean");
    expect(result["main.bean"]).toBe(files["main.bean"]);
    expect(result["loan.bean"]!.split("\n")[5]).toBe("    closing: TRUE");
  });

  it("writes a string that runs on as TRUE and keeps its lines", () => {
    const source = loan('"paid\noff" ; done');
    const lines = rewritten({ "main.bean": source });
    expect(lines).toHaveLength(source.split("\n").length);
    expect(lines.slice(5, 8)).toEqual([
      "    closing: TRUE",
      "  ;",
      "  Assets:Cash        -60.00 USD",
    ]);
  });

  it("leaves a string that runs on into other text as written", () => {
    const files: FileMap = { "main.bean": loan('"paid\noff" extra') };
    expect(withStockClosingMarkers(files, "main.bean")).toBe(files);
  });

  // Only a key after a posting line is the posting's.
  it.each([
    [
      "the transaction's own key",
      '2026-08-31 * "repay"\n  closing: "yes"\n  Liabilities:Loan  60.00 USD\n  Assets:Cash\n',
    ],
    [
      "another directive's key",
      '2026-08-31 open Assets:Other\n  closing: "yes"\n',
    ],
    [
      "a balance directive's key",
      '2026-08-31 balance Assets:Loan 0 USD\n  closing: "yes"\n',
    ],
    [
      "a note directive's key",
      '2026-08-31 note Assets:Loan "paid"\n  closing: "yes"\n',
    ],
    [
      "a date-glued custom directive's key",
      '2026-08-31custom "loan" "paid"\n  closing: "yes"\n',
    ],
    [
      "a two-letter uppercase token on a dated line",
      '2026-08-31 AB "repay"\n  Assets:Loan  -50 USD\n    closing: "yes"\n',
    ],
    [
      "a letter flag glued to a quote",
      '2026-08-31 A"repay"\n  Assets:Loan  -50 USD\n    closing: "yes"\n',
    ],
    [
      "a tag after a date (not a # flag)",
      '2026-08-31 #tag\n  Assets:Loan  -50 USD\n    closing: "yes"\n',
    ],
    [
      "an unknown word starting with txn",
      '2026-08-31 txnx "repay"\n  Assets:Loan  -50 USD\n    closing: "yes"\n',
    ],
    [
      "a # glued to an ASCII account (lexed as a tag)",
      '2026-08-31 * "repay"\n  #Assets:Loan  -50 USD\n    closing: "yes"\n',
    ],
    [
      "a two-letter token before an account on a posting line",
      '2026-08-31 * "repay"\n  AB Assets:Loan  -50 USD\n    closing: "yes"\n',
    ],
    [
      "a key after a blank line",
      '2026-08-31 * "repay"\n  Liabilities:Loan  60.00 USD\n\n  closing: "yes"\n',
    ],
    [
      "a line inside a narration",
      '2026-08-31 * "repay\n  Liabilities:Loan  60.00 USD\n  closing: \\"yes\\"\n"\n  Liabilities:Loan  60.00 USD\n  Assets:Cash\n',
    ],
    [
      "another key",
      '2026-08-31 * "repay"\n  Liabilities:Loan  60.00 USD\n    closingx: "yes"\n',
    ],
  ])("leaves %s alone", (_case, entry) => {
    const files: FileMap = { "main.bean": `${PLUGIN}\n${entry}` };
    expect(withStockClosingMarkers(files, "main.bean")).toBe(files);
  });

  it.each([
    ["an indented comment", "    ; repaid"],
    ["another key", '    note: "last one"'],
    ["a key at the posting's indent", null],
  ])("reads the posting's key after %s", (_case, between) => {
    const source = [
      PLUGIN,
      '2026-08-31 txn "repay"',
      "  ! Liabilities:Loan  60.00 USD",
      ...(between === null ? [] : [between]),
      `${between === null ? "  " : "    "}closing: "yes"`,
      "  Assets:Cash",
    ].join("\n");
    const lines = rewritten({ "main.bean": source });
    expect(lines.at(-2)).toBe(
      `${between === null ? "  " : "    "}closing: TRUE`,
    );
  });

  // w31-routine/606: stock accepts any [A-Z] transaction or posting flag and
  // date-glued transaction headers.
  it.each([
    ...Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)),
    "*",
    "!",
    "&",
    "#",
    "?",
    "%",
    "txn",
  ])('rewrites closing: "yes" under transaction flag %s', (flag) => {
    const source = [
      PLUGIN,
      `2026-01-03 ${flag} "Partial repay"`,
      "  Assets:Loan  -50 USD",
      '    closing: "yes"',
      "  Assets:Cash  50 USD",
      "",
    ].join("\n");
    expect(rewritten({ "main.bean": source })[3]).toBe("    closing: TRUE");
  });

  it.each([
    ...Array.from(
      { length: 26 },
      (_, i) => `  ${String.fromCharCode(65 + i)} Assets:Loan  -50 USD`,
    ),
    "  Z\tAssets:Loan  -50 USD",
    "  Assets:Loan  -50 USD",
    "  *Assets:Loan  -50 USD",
    "  * Assets:Loan  -50 USD",
    "  !Assets:Loan  -50 USD",
    "  &Assets:Loan  -50 USD",
    "  ?Assets:Loan  -50 USD",
    "  %Assets:Loan  -50 USD",
    "  # Assets:Loan  -50 USD",
  ])('rewrites closing: "yes" under posting line %j', (postingLine) => {
    const source = [
      PLUGIN,
      '2026-01-03 * "Partial repay"',
      postingLine,
      '    closing: "yes"',
      "  Assets:Cash  50 USD",
      "",
    ].join("\n");
    expect(rewritten({ "main.bean": source })[3]).toBe("    closing: TRUE");
  });

  it.each([
    '2026-01-03* "Partial repay"',
    '2026-01-03*"Partial repay"',
    '2026-01-03! "Partial repay"',
    '2026-01-03& "Partial repay"',
    '2026-01-03? "Partial repay"',
    '2026-01-03% "Partial repay"',
    '2026-01-03# "Partial repay"',
    '2026-01-03#"Partial repay"',
    '2026-01-03txn "Partial repay"',
    '2026-01-03txn"Partial repay"',
    '2026-01-03A "Partial repay"',
    "2026-01-03A",
    "2026-01-03*#tag",
    "2026-01-03*^link",
    "2026-01-03*;comment",
    '2026-01-03 *|"Partial repay"',
    "2026-01-03 ##tag",
  ])('rewrites closing: "yes" under date/flag-glued header %s', (header) => {
    const source = [
      PLUGIN,
      header,
      "  Assets:Loan  -50 USD",
      '    closing: "yes"',
      "  Assets:Cash  50 USD",
      "",
    ].join("\n");
    expect(rewritten({ "main.bean": source })[3]).toBe("    closing: TRUE");
  });

  it.each([
    ['2026-01-03 A "Partial repay"', "  Assets:Loan  -50 USD", "FALSE"],
    ['2026-01-03 A "Partial repay"', "  Assets:Loan  -50 USD", '""'],
    ['2026-01-03 * "Partial repay"', "  A Assets:Loan  -50 USD", "FALSE"],
    ['2026-01-03 * "Partial repay"', "  A Assets:Loan  -50 USD", '""'],
    ['2026-01-03* "Partial repay"', "  Assets:Loan  -50 USD", "FALSE"],
    ['2026-01-03* "Partial repay"', "  Assets:Loan  -50 USD", '""'],
  ])(
    "leaves falsy closing (%s / %s / %s) untouched",
    (header, postingLine, value) => {
      const files: FileMap = {
        "main.bean": [
          PLUGIN,
          header,
          postingLine,
          `    closing: ${value}`,
          "  Assets:Cash  50 USD",
          "",
        ].join("\n"),
      };
      expect(withStockClosingMarkers(files, "main.bean")).toBe(files);
    },
  );
});

describe("marksClosingPostings", () => {
  it.each(['"yes"', "TRUE", "1"])("is true for closing: %s", (value) => {
    expect(
      marksClosingPostings({ "main.bean": loan(value) }, "main.bean"),
    ).toBe(true);
  });

  it.each(["FALSE", "0", '""'])("is false for closing: %s", (value) => {
    expect(
      marksClosingPostings({ "main.bean": loan(value) }, "main.bean"),
    ).toBe(false);
  });

  it.each([
    ['2026-01-03 A "Partial repay"', "  Assets:Loan  -50 USD", '"yes"', true],
    ['2026-01-03 A "Partial repay"', "  Assets:Loan  -50 USD", "TRUE", true],
    ['2026-01-03 A "Partial repay"', "  Assets:Loan  -50 USD", "FALSE", false],
    ['2026-01-03 A "Partial repay"', "  Assets:Loan  -50 USD", '""', false],
    ['2026-01-03 * "Partial repay"', "  A Assets:Loan  -50 USD", '"yes"', true],
    [
      '2026-01-03 * "Partial repay"',
      "  A Assets:Loan  -50 USD",
      "FALSE",
      false,
    ],
    ['2026-01-03* "Partial repay"', "  Assets:Loan  -50 USD", '"yes"', true],
    ['2026-01-03* "Partial repay"', "  Assets:Loan  -50 USD", '""', false],
  ])(
    "marks %s / %s / closing: %s as %s",
    (header, postingLine, value, expected) => {
      const source = [
        PLUGIN,
        header,
        postingLine,
        `    closing: ${value}`,
        "  Assets:Cash  50 USD",
        "",
      ].join("\n");
      expect(marksClosingPostings({ "main.bean": source }, "main.bean")).toBe(
        expected,
      );
    },
  );

  it("is false without check_closing", () => {
    expect(
      marksClosingPostings({ "main.bean": loan("TRUE", "") }, "main.bean"),
    ).toBe(false);
  });
});

describe("dropClosingMarkers", () => {
  const repayment = (): DirectiveJson =>
    ({
      type: "transaction",
      date: "2026-08-31",
      flag: "*",
      narration: "repay",
      meta: { closing: true },
      postings: [
        {
          account: "Liabilities:Loan",
          units: { number: "60.00", currency: "USD" },
          meta: { closing: true },
        },
        {
          account: "Liabilities:Other",
          units: { number: "1.00", currency: "USD" },
          meta: { closing: true, note: "x" },
        },
        {
          account: "Liabilities:Kept",
          units: { number: "1.00", currency: "USD" },
          meta: { closing: false },
        },
        { account: "Assets:Cash" },
      ],
    }) as unknown as DirectiveJson;

  it("takes the key off each marked posting, as check_closing does", () => {
    const directive = repayment();
    // Each marked posting, whose zero balance the duplicate rule counts.
    expect(
      dropClosingMarkers([directive], { "main.bean": PLUGIN }, "main.bean"),
    ).toEqual([
      { date: "2026-08-31", account: "Liabilities:Loan", currency: "USD" },
      { date: "2026-08-31", account: "Liabilities:Other", currency: "USD" },
    ]);
    expect(directive).toEqual({
      ...repayment(),
      postings: [
        {
          account: "Liabilities:Loan",
          units: { number: "60.00", currency: "USD" },
        },
        {
          account: "Liabilities:Other",
          units: { number: "1.00", currency: "USD" },
          meta: { note: "x" },
        },
        {
          account: "Liabilities:Kept",
          units: { number: "1.00", currency: "USD" },
          meta: { closing: false },
        },
        { account: "Assets:Cash" },
      ],
    });
  });

  it("keeps every key without check_closing", () => {
    const directive = repayment();
    expect(
      dropClosingMarkers([directive], { "main.bean": "" }, "main.bean"),
    ).toEqual([]);
    expect(directive).toEqual(repayment());
  });
});

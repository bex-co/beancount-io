import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { dropClosingMarkers, marksClosingPostings } from "../check-closing";

/**
 * w31-routine/191: Beancount's `check_closing` reads a posting's `closing` value with
 * Python truthiness, as rustledger's does since 0.25 (w6/m14); 0.24's honoured
 * only `TRUE`. The live engine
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

const marks = (files: FileMap) => marksClosingPostings(files, "main.bean");

describe("marksClosingPostings", () => {
  // Stock 3.2.3 adds the zero balance for each of these.
  it.each([
    "TRUE",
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
  ])("is true for closing: %s", (value) => {
    expect(marks({ "main.bean": loan(value) })).toBe(true);
  });

  it("reads a value written right after the colon", () => {
    const source = loan('"yes"').replace('closing: "yes"', 'closing:"yes"');
    expect(marks({ "main.bean": source })).toBe(true);
  });

  // Stock adds no balance for these.
  it.each([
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
  ])("is false for closing: %s", (value) => {
    expect(marks({ "main.bean": loan(value) })).toBe(false);
  });

  it("is false when the entry point does not run check_closing", () => {
    expect(marks({ "main.bean": loan("TRUE", "") })).toBe(false);
    expect(
      marks({
        "main.bean": 'include "loan.bean"\n',
        "loan.bean": loan('"yes"'),
      }),
    ).toBe(false);
  });

  it("reads a marker in an included file", () => {
    expect(
      marks({
        "main.bean": `${PLUGIN}\ninclude "loan.bean"\n`,
        "loan.bean": loan('"yes"', ""),
      }),
    ).toBe(true);
  });

  it("reads a string that runs on, unless other text follows it", () => {
    expect(marks({ "main.bean": loan('"paid\noff" ; done') })).toBe(true);
    expect(marks({ "main.bean": loan('"paid\noff" extra') })).toBe(false);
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
    expect(marks({ "main.bean": `${PLUGIN}\n${entry}` })).toBe(false);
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
    expect(marks({ "main.bean": source })).toBe(true);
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
  ])('reads closing: "yes" under transaction flag %s', (flag) => {
    const source = [
      PLUGIN,
      `2026-01-03 ${flag} "Partial repay"`,
      "  Assets:Loan  -50 USD",
      '    closing: "yes"',
      "  Assets:Cash  50 USD",
      "",
    ].join("\n");
    expect(marks({ "main.bean": source })).toBe(true);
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
  ])('reads closing: "yes" under posting line %j', (postingLine) => {
    const source = [
      PLUGIN,
      '2026-01-03 * "Partial repay"',
      postingLine,
      '    closing: "yes"',
      "  Assets:Cash  50 USD",
      "",
    ].join("\n");
    expect(marks({ "main.bean": source })).toBe(true);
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
  ])('reads closing: "yes" under date/flag-glued header %s', (header) => {
    const source = [
      PLUGIN,
      header,
      "  Assets:Loan  -50 USD",
      '    closing: "yes"',
      "  Assets:Cash  50 USD",
      "",
    ].join("\n");
    expect(marks({ "main.bean": source })).toBe(true);
  });

  it.each([
    ['2026-01-03 A "Partial repay"', "  Assets:Loan  -50 USD", "FALSE"],
    ['2026-01-03 A "Partial repay"', "  Assets:Loan  -50 USD", '""'],
    ['2026-01-03 * "Partial repay"', "  A Assets:Loan  -50 USD", "FALSE"],
    ['2026-01-03 * "Partial repay"', "  A Assets:Loan  -50 USD", '""'],
    ['2026-01-03* "Partial repay"', "  Assets:Loan  -50 USD", "FALSE"],
    ['2026-01-03* "Partial repay"', "  Assets:Loan  -50 USD", '""'],
  ])("reads no falsy closing (%s / %s / %s)", (header, postingLine, value) => {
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
    expect(marks(files)).toBe(false);
  });

  it("is false without check_closing", () => {
    expect(marks({ "main.bean": loan("TRUE", "") })).toBe(false);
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
    const source = [
      PLUGIN,
      '2026-08-31 * "repay"',
      "  Liabilities:Loan  60.00 USD",
      "    closing: TRUE",
      "  Liabilities:Other  1.00 USD",
      '    closing: "yes"',
      '    note: "x"',
      "  Liabilities:Kept  1.00 USD",
      "    closing: FALSE",
      "  Assets:Cash",
    ].join("\n");
    // Each marked posting, whose zero balance the duplicate rule counts.
    expect(
      dropClosingMarkers([directive], { "main.bean": source }, "main.bean"),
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

/**
 * Since 0.25 the engine takes each true key off itself, so the marked
 * postings are read from the loaded source (w6/m14).
 */
describe("dropClosingMarkers reads the marked postings from the source", () => {
  const booked = (
    ...postings: Array<[account: string, currency: string]>
  ): DirectiveJson =>
    ({
      type: "transaction",
      date: "2026-01-05",
      flag: "*",
      narration: "repay",
      postings: postings.map(([account, currency]) => ({
        account,
        units: { number: "1", currency },
      })),
    }) as unknown as DirectiveJson;
  const repay = (...postings: string[]) =>
    [PLUGIN, '2026-01-05 * "repay"', ...postings, ""].join("\n");
  const LOAN = { date: "2026-01-05", account: "Liabilities:Loan" };

  it("reads only the files the entry point loads", () => {
    const source = repay(
      "  Liabilities:Loan  60 USD",
      "    closing: TRUE",
      "  Assets:Bank",
    );
    expect(
      dropClosingMarkers(
        [booked(["Liabilities:Loan", "USD"], ["Assets:Bank", "USD"])],
        // A backup copy the ledger does not include marks nothing.
        { "main.bean": source, "backup.bean": source },
        "main.bean",
      ),
    ).toEqual([{ ...LOAN, currency: "USD" }]);
  });

  it.each([
    ["a capital-letter posting flag", "  X Liabilities:Loan  60 USD", "*"],
    ["a capital-letter transaction flag", "  Liabilities:Loan  60 USD", "Q"],
  ])("reads a posting under %s, as stock does", (_, posting, flag) => {
    const source = repay(posting, "    closing: TRUE", "  Assets:Bank").replace(
      "* ",
      `${flag} `,
    );
    expect(
      dropClosingMarkers(
        [booked(["Liabilities:Loan", "USD"], ["Assets:Bank", "USD"])],
        { "main.bean": source },
        "main.bean",
      ),
    ).toEqual([{ ...LOAN, currency: "USD" }]);
  });

  it("takes the currency written on the marked posting on a day the account moves in two", () => {
    expect(
      dropClosingMarkers(
        [
          booked(
            ["Liabilities:Loan", "USD"],
            ["Liabilities:Loan", "EUR"],
            ["Assets:Bank", "USD"],
            ["Assets:Bank", "EUR"],
          ),
        ],
        {
          "main.bean": repay(
            "  Liabilities:Loan  50 EUR",
            "  Liabilities:Loan  (30 + 30) USD @ 0.9 EUR",
            "    closing: TRUE",
            "  Assets:Bank",
          ),
        },
        "main.bean",
      ),
    ).toEqual([{ ...LOAN, currency: "USD" }]);
  });

  // Stock gives each posting it fills the blank one's metadata, so each
  // currency's zero balance is check_closing's: read as none, the second one's
  // failure went on the account's close as check_drained's.
  it("takes each currency a blank posting filled, besides those written on its account", () => {
    const shop = [
      '2026-01-05 * "Shop" "repay"',
      "  Assets:Bank  -60 USD",
      "  Assets:Bank  -5 EUR",
      "  Liabilities:Loan  1 GBP",
      "  Liabilities:Loan",
      "    closing: TRUE",
      "",
    ].join("\n");
    const other = {
      ...booked(["Liabilities:Loan", "CHF"], ["Assets:Bank", "CHF"]),
      narration: "other",
    } as DirectiveJson;
    const filled = booked(
      ["Assets:Bank", "USD"],
      ["Assets:Bank", "EUR"],
      ["Liabilities:Loan", "GBP"],
      ["Liabilities:Loan", "USD"],
      ["Liabilities:Loan", "EUR"],
    );
    const marks = (...directives: DirectiveJson[]) =>
      dropClosingMarkers(
        directives,
        { "main.bean": `${PLUGIN}\n${shop}` },
        "main.bean",
      );
    expect(marks(other, filled)).toEqual([
      { ...LOAN, currency: "EUR" },
      { ...LOAN, currency: "USD" },
    ]);
    // A twin by date and narration that fills it otherwise: neither is told.
    expect(
      marks(
        filled,
        booked(["Liabilities:Loan", "JPY"], ["Assets:Bank", "JPY"]),
      ),
    ).toEqual([]);
  });

  it("takes the one booked currency for a posting written without units, and both of two", () => {
    const source = repay(
      "  Assets:Bank  -60 USD",
      "  Liabilities:Loan",
      "    closing: TRUE",
    );
    expect(
      dropClosingMarkers(
        [booked(["Liabilities:Loan", "USD"], ["Assets:Bank", "USD"])],
        { "main.bean": source },
        "main.bean",
      ),
    ).toEqual([{ ...LOAN, currency: "USD" }]);
    expect(
      dropClosingMarkers(
        [booked(["Liabilities:Loan", "USD"], ["Liabilities:Loan", "EUR"])],
        { "main.bean": source },
        "main.bean",
      ),
    ).toEqual([
      { ...LOAN, currency: "EUR" },
      { ...LOAN, currency: "USD" },
    ]);
  });

  it("marks nothing for a posting no booked posting matches", () => {
    expect(
      dropClosingMarkers(
        [booked(["Assets:Bank", "USD"])],
        {
          "main.bean": repay(
            "  Liabilities:Loan  60 USD",
            "    closing: TRUE",
            "  Assets:Bank",
          ),
        },
        "main.bean",
      ),
    ).toEqual([]);
  });
});

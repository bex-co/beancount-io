import {
  assertAmountsFitEngineDecimal,
  fitsEngineDecimal,
  formatEngineDecimalPreview,
  textAmountLiterals,
} from "../engine-decimal";
import { BadUserInputError } from "@/shared/errors";

describe("fitsEngineDecimal", () => {
  it.each([
    "1234567890123456789012345678",
    "-1234567890123456789012345678",
    "+1234567890123456789012345678",
    "00000000000000000000000000001.23",
    "0.0000000000000000000000000001",
    "1,234,567.89",
  ])("accepts %s", (literal) => {
    expect(fitsEngineDecimal(literal)).toBe(true);
  });

  it.each([
    "10000000000000000000000000000",
    "1.0000000000000000000000000001",
    "0.00000000000000000000000000001",
    "9999999999999999999999999999999999",
  ])("refuses %s", (literal) => {
    expect(fitsEngineDecimal(literal)).toBe(false);
  });

  it("truncates previews longer than 64 characters", () => {
    expect(formatEngineDecimalPreview("9".repeat(64))).toBe("9".repeat(64));
    expect(formatEngineDecimalPreview("9".repeat(65))).toBe(
      `${"9".repeat(64)}…`,
    );
  });
});

/** w23-routine/081: the 28-significant-digit rule for amounts in raw Beancount text. */
describe("textAmountLiterals", () => {
  it("finds posting amounts, prices and balance assertions", () => {
    expect(
      textAmountLiterals(
        [
          '2021-01-02 * "raw"',
          "  Assets:Cash  999999999999999999999999999.99 USD",
          "  Equity:Initial",
          "2021-01-03 balance Assets:Cash 10.00 USD",
          "2021-01-04 price USD 1.50 EUR",
          "  Assets:Broker 10 HOOL @ 150.25 USD",
        ].join("\n"),
      ),
    ).toEqual([
      "999999999999999999999999999.99",
      "10.00",
      "1.50",
      "10",
      "150.25",
    ]);
  });

  it("ignores long digit strings outside amounts", () => {
    expect(
      textAmountLiterals(
        '2021-01-02 * "Invoice 99999999999999999999999999999999" "ref 99999999999999999999999999999999 USD"',
      ),
    ).toEqual([]);
    expect(
      textAmountLiterals(
        [
          '2021-01-02 * "x"',
          "  Assets:Cash 10 USD",
          '  statement: "no 99999999999999999999999999999999"',
          "; a comment holding 99999999999999999999999999999999 USD",
        ].join("\n"),
      ),
    ).toEqual(["10"]);
  });

  it("does not read account names, dates or tags as numbers", () => {
    expect(
      textAmountLiterals(
        [
          "2026-10-25 * #tag",
          "  Assets:Vault123456789012345678901234567890 10 USD",
          "  Equity:Initial",
        ].join("\n"),
      ),
    ).toEqual(["10"]);
  });
});

describe("assertAmountsFitEngineDecimal", () => {
  it.each([
    ["29 digits with cents", "999999999999999999999999999.99"],
    ["30 digits with cents", "9999999999999999999999999999.99"],
  ])("refuses the note's %s literal", (_name, literal) => {
    const text = [
      '2021-01-02 * "raw"',
      `  Assets:Cash  ${literal} USD`,
      "  Equity:Initial",
    ].join("\n");
    expect(() => assertAmountsFitEngineDecimal(text)).toThrow(
      BadUserInputError,
    );
    expect(() => assertAmountsFitEngineDecimal(text)).toThrow(
      new RegExp(
        `amount ${literal.replace(/\./g, "\\.")} has more than 28 significant digits`,
      ),
    );
  });

  it.each([
    ["28 significant digits", "99999999999999999999999999.99"],
    ["an ordinary amount", "10.00"],
    ["a comma-grouped amount", "1,234,567.89"],
    ["a negative amount", "-10 USD"],
  ])("accepts %s", (_name, literal) => {
    const amount = literal.endsWith("USD") ? literal : `${literal} USD`;
    expect(() =>
      assertAmountsFitEngineDecimal(
        `2021-01-02 * "x"\n  Assets:Cash  ${amount}\n  Equity:Initial\n`,
      ),
    ).not.toThrow();
  });

  it("accepts long digit strings in narrations, meta and comments", () => {
    expect(() =>
      assertAmountsFitEngineDecimal(
        [
          '2021-01-02 * "Invoice 99999999999999999999999999999999"',
          "  Assets:Cash 10 USD",
          '  ref: "99999999999999999999999999999999 USD"',
          "; 99999999999999999999999999999999 USD",
          "  Equity:Initial",
        ].join("\n"),
      ),
    ).not.toThrow();
  });

  it("skips binary callers rather than reading bytes as amounts", () => {
    expect(() =>
      assertAmountsFitEngineDecimal(
        "binary\0 99999999999999999999999999999 USD",
      ),
    ).not.toThrow();
  });

  /**
   * w31-routine/095: expressions, balance tolerances, compound costs, metadata/custom
   * numbers, and stateful string/comment/org-heading scanning.
   */
  it.each([
    [
      "parenthesized arithmetic expression",
      '2026-08-01 * "Cafe" "expr"\n  Expenses:Food:Groceries   (1.0000000000000000000000000001 + 0) USD\n  Assets:Bank:Checking\n',
      "1.0000000000000000000000000001",
    ],
    [
      "unparenthesized multiplication expression",
      '2026-08-01 * "Cafe" "mul"\n  Expenses:Food:Groceries   1.0000000000000000000000000001 * 2 USD\n  Assets:Bank:Checking\n',
      "1.0000000000000000000000000001",
    ],
    [
      "balance assertion with tolerance",
      "2026-01-02 balance Assets:Cash 200.00000000000000000000000001 ~ 0.01 USD\n",
      "200.00000000000000000000000001",
    ],
    [
      "balance assertion tolerance operand",
      "2026-01-02 balance Assets:Cash 200.00 ~ 0.00000000000000000000000000001 USD\n",
      "0.00000000000000000000000000001",
    ],
    [
      "compound lot cost per-unit leg",
      '2026-08-01 * "Buy" "lot"\n  Assets:Bank:Savings 10.00 USD {1.0000000000000000000000000001 # 0 USD}\n  Assets:Bank:Checking\n',
      "1.0000000000000000000000000001",
    ],
    [
      "compound lot cost total leg without space after #",
      '2026-08-01 * "Buy" "lot"\n  Assets:Bank:Savings 10.00 USD {0 #1.0000000000000000000000000001 USD}\n  Assets:Bank:Checking\n',
      "1.0000000000000000000000000001",
    ],
    [
      "currency-less lot cost with date",
      '2026-08-01 * "Buy" "lot"\n  Assets:Bank:Savings 10.00 USD {1.0000000000000000000000000001, 2026-08-01}\n  Assets:Bank:Checking\n',
      "1.0000000000000000000000000001",
    ],
    [
      "total cost double braces",
      '2026-08-01 * "Buy" "lot"\n  Assets:Bank:Savings 10.00 USD {{1.0000000000000000000000000001 USD}}\n  Assets:Bank:Checking\n',
      "1.0000000000000000000000000001",
    ],
    [
      "bare numeric metadata value",
      '2026-08-01 * "Cafe"\n  ratio: 1.0000000000000000000000000001\n  Expenses:Food 10 USD\n  Assets:Cash\n',
      "1.0000000000000000000000000001",
    ],
    [
      "custom directive bare numeric value",
      '2026-08-01 custom "metric" 1.0000000000000000000000000001\n',
      "1.0000000000000000000000000001",
    ],
    [
      "amount after string ending with escaped backslash",
      '2026-08-01 custom "path" "C:\\\\" 1.0000000000000000000000000001 USD\n',
      "1.0000000000000000000000000001",
    ],
    [
      "amount after closing quote of multiline string",
      '2026-08-01 custom "note" "line 1\nline 2" 1.0000000000000000000000000001 USD\n',
      "1.0000000000000000000000000001",
    ],
  ])("refuses %s", (_name, text, literal) => {
    expect(() => assertAmountsFitEngineDecimal(text)).toThrow(
      BadUserInputError,
    );
    expect(() => assertAmountsFitEngineDecimal(text)).toThrow(
      new RegExp(
        `amount ${literal.replace(/\./g, "\\.")} has more than 28 significant digits`,
      ),
    );
  });

  it.each([
    [
      "escaped quote in narration",
      '2026-08-01 * "Cafe" "ref \\" 123456789012345678901234567890 USD"\n  Expenses:Food:Groceries 10.00 USD\n  Assets:Bank:Checking\n',
    ],
    [
      "multiline string containing long number and currency",
      '2026-08-01 * "Cafe" "line1\n123456789012345678901234567890 USD"\n  Expenses:Food:Groceries 10.00 USD\n  Assets:Bank:Checking\n',
    ],
    [
      "multiline string with column-0 star line",
      '2026-08-01 * "Cafe" "line1\n* 123456789012345678901234567890 USD\nstill string 123456789012345678901234567890 USD"\n  Expenses:Food:Groceries 10.00 USD\n  Assets:Bank:Checking\n',
    ],
    [
      "org-mode heading at column 0",
      '* Ref 123456789012345678901234567890 USD\n** Sub 123456789012345678901234567890 USD\n2026-08-01 * "Cafe"\n  Expenses:Food 10.00 USD\n  Assets:Cash\n',
    ],
    [
      "numeric account component, tag, link, metadata key, and slash date",
      [
        "2026/01/01 open Assets:123456789012345678901234567890 USD",
        '2026/08/01 * "Cafe" #123456789012345678901234567890 ^123456789012345678901234567890',
        '  ref123456789012345678901234567890: "USD"',
        "  Assets:123456789012345678901234567890 10.00 USD",
        "  Equity:Initial",
      ].join("\n"),
    ],
    [
      "28-digit boundary in expression, balance tolerance, and compound cost",
      [
        "2026-01-02 balance Assets:Cash 200.0000000000000000000000001 ~ 0.01 USD",
        '2026-08-01 * "Boundary"',
        "  Expenses:Food (1.000000000000000000000000001 + 0) USD",
        "  Assets:Stock 10.00 USD {1.000000000000000000000000001 # 0 USD}",
        "  Assets:Cash",
      ].join("\n"),
    ],
  ])("accepts %s", (_name, text) => {
    expect(() => assertAmountsFitEngineDecimal(text)).not.toThrow();
  });

  // w31-routine/099: Beancount skips a whole line starting with any of `*#:!&?%`, and
  // a `"` on it opens no string.
  it.each(
    ["*", "#", ":", "!", "&", "?", "%"].flatMap((start) => [
      [start, "without a quote", ""],
      [start, "with an unmatched quote", ' 5"'],
    ]),
  )(
    "skips a %s line %s, and still checks the amounts after it",
    (start, _case, quote) => {
      const skipped = `${start} ref 123456789012345678901234567890 USD${quote}`;
      expect(() =>
        assertAmountsFitEngineDecimal(
          `${skipped}\n2026-08-01 * "Cafe"\n  Expenses:Food 10.00 USD\n  Assets:Cash\n`,
        ),
      ).not.toThrow();
      expect(() =>
        assertAmountsFitEngineDecimal(
          `${skipped}\n2026-08-01 * "Cafe"\n  Expenses:Food 123456789012345678901234567890 USD\n  Assets:Cash\n`,
        ),
      ).toThrow(BadUserInputError);
    },
  );

  // w31-routine/266: a `"` Beancount's lexer reads inside an invalid token opens no
  // string, so the amounts after it are still checked.
  it.each([
    '2026-08-30 * "BESTBUY" "Dell 27" Monitor"',
    '2026-08-30 * "Store" $5"',
    '2026-08-30 note Assets:Cash "bought a 27" monitor"',
  ])("checks the amounts after %j", (stray) => {
    expect(() =>
      assertAmountsFitEngineDecimal(
        `${stray}\n2026-08-31 * "Cafe"\n  Expenses:Food 123456789012345678901234567890 USD\n  Assets:Cash\n`,
      ),
    ).toThrow(BadUserInputError);
  });

  // w31-routine/100: the engine reads a file past a leading byte-order mark, so a `#`
  // line 1 behind one is still skipped.
  it.each([
    ["without a quote", ""],
    ["with an unmatched quote", ' 5"'],
  ])(
    "skips a first-line # line %s behind a byte-order mark (w31-routine/100)",
    (_case, quote) => {
      const skipped = `\uFEFF# ref 123456789012345678901234567890 USD${quote}`;
      expect(textAmountLiterals(`${skipped}\n`)).toEqual([]);
      expect(() =>
        assertAmountsFitEngineDecimal(
          `${skipped}\n2026-08-01 * "Cafe"\n  Expenses:Food 10.00 USD\n  Assets:Cash\n`,
        ),
      ).not.toThrow();
      expect(() =>
        assertAmountsFitEngineDecimal(
          `${skipped}\n2026-08-01 * "Cafe"\n  Expenses:Food 123456789012345678901234567890 USD\n  Assets:Cash\n`,
        ),
      ).toThrow(BadUserInputError);
    },
  );

  it("still checks a first-line amount behind a byte-order mark (w31-routine/100)", () => {
    expect(
      textAmountLiterals(
        "\uFEFF2026-08-01 price HOOL 123456789012345678901234567890 USD\n",
      ),
    ).toEqual(["123456789012345678901234567890"]);
  });

  it.each(["*", "#", ":", "!", "&", "?", "%"])(
    "reads a %s line inside a multiline string as the string's content (w31-routine/099)",
    (start) => {
      const text = [
        '2026-08-01 * "Cafe" "line1',
        `${start} 123456789012345678901234567890 USD"`,
        "  Expenses:Food 123456789012345678901234567890 USD",
        "  Assets:Cash",
      ].join("\n");
      expect(textAmountLiterals(text)).toEqual([
        "123456789012345678901234567890",
      ]);
    },
  );

  it("tracks multiline string state from line 0 when checking only changed lines", () => {
    const file = [
      '2026-08-01 * "Cafe" "line 1',
      "123456789012345678901234567890 USD",
      'line 3"',
      "  Assets:Legacy 999999999999999999999999999.99 USD",
      "  Assets:Edited 10.00 USD",
    ].join("\n");
    expect(() =>
      assertAmountsFitEngineDecimal(file, { onlyLines: new Set([1, 4]) }),
    ).not.toThrow();
    expect(() =>
      assertAmountsFitEngineDecimal(file, { onlyLines: new Set([3]) }),
    ).toThrow(BadUserInputError);
  });

  // w31-routine/438: a file's text names the file and the 1-based line the
  // amount sits on, past a byte-order mark and CRLF endings, with the path
  // echo bounded like every other (w31-routine/284).
  it.each([
    ["LF", "\n", "ledger/b.bean", "ledger/b.bean:3:"],
    ["CRLF after a byte-order mark", "\r\n", "b.bean", "b.bean:3:"],
    ["a long path", "\n", "p".repeat(300), `${"p".repeat(116)}…:3:`],
  ])("names the file and line with %s", (label, eol, path, where) => {
    const text =
      (label.includes("byte-order") ? "\uFEFF" : "") +
      [
        '2021-01-02 * "raw"',
        "  Equity:Initial",
        "  Assets:Cash  999999999999999999999999999.99 USD",
      ].join(eol);
    let thrown: unknown;
    try {
      assertAmountsFitEngineDecimal(text, { path, field: "content" });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BadUserInputError);
    expect((thrown as BadUserInputError).message).toBe(
      `${where} amount 999999999999999999999999999.99 has more than 28 significant digits; the engine would read it back rounded`,
    );
    expect((thrown as BadUserInputError).metadata).toMatchObject({
      field: "content",
    });
  });
});

/**
 * w31-routine/108: three written forms Beancount reads as amounts slipped past the
 * scanner — posting units (and an `@` price) with no currency, a number
 * written flush against its currency, and a `custom` value under an unpadded
 * or slash date — and committed rounded.
 */
describe("amounts Beancount reads without a spaced currency (w31-routine/108)", () => {
  const BIG = "1.0000000000000000000000000000001";
  const FITS = "1.000000000000000000000000001";

  const forms = (amount: string): [string, string][] => [
    [
      "posting units with no currency",
      `2026-09-02 * "p" "n"\n  Assets:Cash  -${amount}\n  Expenses:Food:Coffee  1.00 USD\n`,
    ],
    [
      "flagged posting units with no currency before a cost",
      `2026-09-02 * "p" "n"\n  ! Assets:Broker  ${amount} {10 USD}\n  Assets:Cash\n`,
    ],
    [
      "posting units with no currency before a price",
      `2026-09-02 * "p" "n"\n  Assets:Broker  ${amount} @ 10 USD\n  Assets:Cash\n`,
    ],
    [
      "a per-unit price with no currency",
      `2026-09-02 * "p" "n"\n  Assets:Broker  1 HOOL @ ${amount}\n  Assets:Cash  -1.00 USD\n`,
    ],
    [
      "a total price with no currency",
      `2026-09-02 * "p" "n"\n  Assets:Broker  1 HOOL @@ ${amount}\n  Assets:Cash  -1.00 USD\n`,
    ],
    [
      "a price flush against its currency",
      `2026-09-02 price EUR ${amount}USD\n`,
    ],
    [
      "posting units flush against their currency",
      `2026-09-02 * "p" "n"\n  Assets:Cash  -${amount}USD\n  Expenses:Food:Coffee\n`,
    ],
    [
      "a metadata amount flush against its currency",
      `2026-09-02 * "p" "n"\n  limit: ${amount}USD\n  Expenses:Food:Coffee  1.00 USD\n  Assets:Cash\n`,
    ],
    [
      "a balance amount flush against its currency",
      `2026-09-02 balance Assets:Cash ${amount}USD\n`,
    ],
    [
      "a custom value under an unpadded date",
      `2026-9-1 custom "qa" ${amount}\n`,
    ],
    ["a custom value under a slash date", `2026/9/1 custom "qa" ${amount}\n`],
    [
      "a custom value under a mixed unpadded date",
      `2026-09-1 custom "qa" ${amount}\n`,
    ],
  ];

  it.each(forms(BIG))("refuses %s", (_name, text) => {
    expect(textAmountLiterals(text)).toContain(
      text.includes(`-${BIG}`) ? `-${BIG}` : BIG,
    );
    expect(() => assertAmountsFitEngineDecimal(text)).toThrow(
      BadUserInputError,
    );
    expect(() => assertAmountsFitEngineDecimal(text)).toThrow(
      /has more than 28 significant digits/,
    );
  });

  it.each(forms(FITS))("accepts %s with 28 digits", (_name, text) => {
    expect(() => assertAmountsFitEngineDecimal(text)).not.toThrow();
  });

  it("reads unpadded dates as dates, not as numbers", () => {
    expect(
      textAmountLiterals(
        [
          '2026-9-1 * "x" "y"',
          "  due: 2026-9-1",
          "  paid: 2026/9/01",
          "  Expenses:Food:Coffee  1.00 USD",
          "  Assets:Cash",
          "2026/9/1 balance Assets:Cash -1.00 USD",
        ].join("\n"),
      ),
    ).toEqual(["1.00", "-1.00"]);
  });

  it.each([
    [
      "an unpadded transaction header",
      `2026-9-1 * "x"\n  Expenses:Food:Coffee  1.00 USD\n  Assets:Cash\n`,
    ],
    [
      "an unpadded metadata date",
      `2026-09-01 * "x"\n  due: 2026-9-1\n  Expenses:Food:Coffee  1.00 USD\n  Assets:Cash\n`,
    ],
    [
      "account components holding digits",
      `2026-09-01 * "x"\n  Assets:Bank2  1.00 USD\n  Assets:Vault123456789012345678901234567890\n`,
    ],
    [
      "a digit run followed by lowercase letters",
      `2026-09-01 * "x"\n  ref: 123456789012345678901234567890abc\n  Expenses:Food:Coffee  1.00 USD\n  Assets:Cash\n`,
    ],
    [
      "a long number inside a string on a posting line",
      `2026-09-01 * "x"\n  Expenses:Food:Coffee  1.00 USD\n  Assets:Cash  "123456789012345678901234567890"\n`,
    ],
    [
      "a long number after ; on a posting line",
      `2026-09-01 * "x"\n  Expenses:Food:Coffee  1.00 USD ; 123456789012345678901234567890\n  Assets:Cash ;123456789012345678901234567890\n`,
    ],
    [
      "a long number on a continuation line of a multiline string",
      `2026-09-01 * "x" "line 1\n  Assets:Cash 123456789012345678901234567890"\n  Expenses:Food:Coffee  1.00 USD\n  Assets:Cash\n`,
    ],
  ])("does not refuse %s", (_name, text) => {
    expect(() => assertAmountsFitEngineDecimal(text)).not.toThrow();
  });
});

/**
 * w31-routine/575: date-glued, quote-glued, extended-date, and syntax-recovered
 * `custom` directives (including multiline continuations) all reach the engine
 * as bare numeric values, so the 28-digit check must cover them without
 * misreading extended dates or non-custom text as amounts.
 */
describe("date-glued, extended-date, and recovered custom directives (w31-routine/575)", () => {
  const BIG_FRAC = "0.12345678901234567890123456789";
  const BIG_INT = "123456789012345678901234567890";
  const FITS_FRAC = "0.1234567890123456789012345678";
  const FITS_INT = "1234567890123456789012345678";

  const bypasses: [string, string, string][] = [
    ["date-glued custom", `2026-12-12custom "qa" ${BIG_FRAC}\n`, BIG_FRAC],
    ["date+quote-glued custom", `2026-12-12custom"qa" ${BIG_INT}\n`, BIG_INT],
    [
      "date+quote+value-glued custom",
      `2026-12-12custom"qa"${BIG_FRAC}\n`,
      BIG_FRAC,
    ],
    ["5-digit year custom", `02026-12-12 custom "qa" ${BIG_FRAC}\n`, BIG_FRAC],
    [
      "3-digit month/day custom",
      `2026-012-012 custom "qa" ${BIG_FRAC}\n`,
      BIG_FRAC,
    ],
    [
      "extended slash date-glued custom",
      `02026/012/012custom"qa" ${BIG_FRAC}\n`,
      BIG_FRAC,
    ],
    [
      "trailing syntax-recovered custom after note",
      `2026-12-12 note Assets:Cash "ok" 2026-12-12 custom "qa" ${BIG_FRAC}\n`,
      BIG_FRAC,
    ],
    [
      "trailing syntax-recovered date+quote-glued custom",
      `2026-12-12 note Assets:Cash "ok" 2026-12-12custom"qa" ${BIG_INT}\n`,
      BIG_INT,
    ],
    [
      "indented recovered custom",
      `  2026-12-12custom "qa" ${BIG_FRAC}\n`,
      BIG_FRAC,
    ],
    [
      "recovered custom after column-0 tag",
      `#tag 2026-12-12 custom "qa" ${BIG_FRAC}\n`,
      BIG_FRAC,
    ],
    [
      "recovered custom after unclosed brace",
      `{ 2026-12-12 custom "qa" ${BIG_FRAC}\n`,
      BIG_FRAC,
    ],
    [
      "recovered custom after metadata date value",
      `2026-12-12 * "t"\n  meta: 2026-12-12 2026-12-12 custom "qa" ${BIG_FRAC}\n`,
      BIG_FRAC,
    ],
    [
      "negative number glued after custom date value",
      `2026-12-12 custom "qa" 2026-12-12-${BIG_FRAC}\n`,
      `-${BIG_FRAC}`,
    ],
    [
      "multiline string continuation on date-glued custom",
      `2026-12-12custom "qa\nline2" ${BIG_FRAC}\n`,
      BIG_FRAC,
    ],
    [
      "multiline string continuation on trailing recovered custom",
      `2026-12-12 note Assets:Cash "ok" 2026-12-12custom "qa\nline2" ${BIG_FRAC}\n`,
      BIG_FRAC,
    ],
    [
      "recovered custom after closed multiline string",
      `2026-12-12 note Assets:Cash "line1\nline2" 2026-12-12 custom "qa" ${BIG_FRAC}\n`,
      BIG_FRAC,
    ],
  ];

  it.each(bypasses)("refuses %s", (_name, text, literal) => {
    expect(textAmountLiterals(text)).toContain(literal);
    expect(() => assertAmountsFitEngineDecimal(text)).toThrow(
      BadUserInputError,
    );
    expect(() => assertAmountsFitEngineDecimal(text)).toThrow(
      new RegExp(
        `amount ${literal.replace(/\./g, "\\.")} has more than 28 significant digits`,
      ),
    );
  });

  it("tracks multiline date-glued custom state when checking only changed lines", () => {
    const file = `2026-12-12custom "qa\nline2" ${BIG_FRAC}\n`;
    expect(() =>
      assertAmountsFitEngineDecimal(file, { onlyLines: new Set([1]) }),
    ).toThrow(BadUserInputError);
  });

  it.each([
    ["28-digit date-glued custom", `2026-12-12custom "qa" ${FITS_FRAC}\n`],
    ["28-digit date+quote-glued custom", `2026-12-12custom"qa" ${FITS_INT}\n`],
    ["28-digit 5-digit year custom", `02026-12-12 custom "qa" ${FITS_FRAC}\n`],
    [
      "28-digit 3-digit month/day custom",
      `2026-012-012 custom "qa" ${FITS_FRAC}\n`,
    ],
    [
      "28-digit trailing syntax-recovered custom",
      `2026-12-12 note Assets:Cash "ok" 2026-12-12 custom "qa" ${FITS_FRAC}\n`,
    ],
    [
      "28-digit multiline date-glued custom",
      `2026-12-12custom "qa\nline2" ${FITS_FRAC}\n`,
    ],
    [
      "custom string holding 30-digit text",
      `2026-12-12custom "qa" "${BIG_INT}"\n`,
    ],
    [
      "extended-date open and transaction controls",
      [
        "02026-12-12 open Assets:Cash USD",
        '2026-012-012 * "ok"',
        "  due: 02026-12-12",
        "  Assets:Cash  10.00 USD",
        "  Equity:Initial",
      ].join("\n"),
    ],
    [
      "extended dates inside custom values",
      `2026-12-12 custom "qa" 02026-12-12 2026-012-012\n`,
    ],
    [
      "long number before a recovered custom directive",
      `${BIG_INT} 2026-12-12 custom "qa" 10\n`,
    ],
    [
      "custom word separated from date by a string",
      `2026-12-12 "foo" custom ${BIG_INT}\n`,
    ],
    [
      "metadata date followed by stray custom token",
      `2026-12-12 * "t"\n  meta: 2026-12-12 custom "qa" ${BIG_FRAC}\n`,
    ],
    [
      "skipped # comment containing custom directive",
      `# comment 2026-12-12 custom "qa" ${BIG_FRAC}\n`,
    ],
    [
      "semicolon comment containing custom directive",
      `; 2026-12-12 custom "qa" ${BIG_FRAC}\n`,
    ],
  ])("accepts %s", (_name, text) => {
    expect(() => assertAmountsFitEngineDecimal(text)).not.toThrow();
  });

  it("tokenizes extended and date-glued dates as dates rather than numbers", () => {
    expect(
      textAmountLiterals(
        [
          "02026-12-12 open Assets:Cash USD",
          "2026-12-12open Assets:Bank USD",
          "2026-012-012 balance Assets:Cash 10.00 USD",
          '2026-12-12 custom "qa" 02026-12-12 2026-012-012',
          `2026-12-12 * "ok"`,
          "  due: 02026-12-12",
          "  Assets:Cash  5.00 USD",
          "  Equity:Initial",
        ].join("\n"),
      ),
    ).toEqual(["10.00", "5.00"]);
  });
});

/**
 * w31-routine/584: stock Beancount and `@rustledger/wasm` both accept metadata
 * values glued immediately after `:` with no intervening whitespace (`num:123…`,
 * `num:-123…`, `num:+123…`, `num:(123…)`, `num:123… USD`, `pushmeta num:123…`).
 * The 28-digit check must cover them without false-positiving on strings,
 * dates, accounts, tags/links, URLs, or valid 28-digit values.
 */
describe("colon-glued metadata values (w31-routine/584)", () => {
  const BIG = "12345678901234567890123456789";
  const FITS = "1234567890123456789012345678";

  const bypasses: [string, string, string][] = [
    [
      "colon-glued bare integer on open",
      `2026-01-01 open Assets:Cash USD\n  num:${BIG}\n`,
      BIG,
    ],
    [
      "colon-glued negative integer",
      `2026-01-01 open Assets:Cash USD\n  num:-${BIG}\n`,
      `-${BIG}`,
    ],
    [
      "colon-glued positive integer",
      `2026-01-01 open Assets:Cash USD\n  num:+${BIG}\n`,
      `+${BIG}`,
    ],
    [
      "colon-glued parenthesized integer",
      `2026-01-01 open Assets:Cash USD\n  num:(${BIG})\n`,
      BIG,
    ],
    [
      "colon-glued unary-negated parenthesized integer",
      `2026-01-01 open Assets:Cash USD\n  num:-(${BIG})\n`,
      BIG,
    ],
    [
      "colon-glued parenthesized expression",
      `2026-01-01 open Assets:Cash USD\n  num:(${BIG} + 0)\n`,
      BIG,
    ],
    [
      "colon-glued amount with spaced currency",
      `2026-01-01 open Assets:Cash USD\n  num:${BIG} USD\n`,
      BIG,
    ],
    [
      "colon-glued amount with flush currency",
      `2026-01-01 open Assets:Cash USD\n  num:${BIG}USD\n`,
      BIG,
    ],
    [
      "colon-glued amount with flush slash currency",
      `2026-01-01 open Assets:Cash USD\n  num:${BIG}/ES\n`,
      BIG,
    ],
    [
      "colon-glued bare integer with trailing comment",
      `2026-01-01 open Assets:Cash USD\n  num:${BIG} ; note\n`,
      BIG,
    ],
    [
      "tab-indented colon-glued integer",
      `2026-01-01 open Assets:Cash USD\n\tnum:${BIG}\n`,
      BIG,
    ],
    [
      "pushmeta colon-glued bare integer",
      `pushmeta num:${BIG}\n2026-01-01 open Assets:Cash USD\npopmeta num:\n`,
      BIG,
    ],
    [
      "pushmeta colon-glued negative integer",
      `pushmeta num:-${BIG}\n2026-01-01 open Assets:Cash USD\npopmeta num:\n`,
      `-${BIG}`,
    ],
    [
      "pushmeta colon-glued positive integer",
      `pushmeta num:+${BIG}\n2026-01-01 open Assets:Cash USD\npopmeta num:\n`,
      `+${BIG}`,
    ],
    [
      "pushmeta colon-glued parenthesized integer",
      `pushmeta num:(${BIG})\n2026-01-01 open Assets:Cash USD\npopmeta num:\n`,
      BIG,
    ],
    [
      "pushmeta colon-glued amount with currency",
      `pushmeta num:${BIG} USD\n2026-01-01 open Assets:Cash USD\npopmeta num:\n`,
      BIG,
    ],
    [
      "pushmeta tab-separated colon-glued integer",
      `pushmeta\tnum:${BIG}\n2026-01-01 open Assets:Cash USD\npopmeta num:\n`,
      BIG,
    ],
    [
      "colon-glued metadata on transaction",
      `2026-01-02 * "Cafe"\n  num:${BIG}\n  Expenses:Food 10 USD\n  Assets:Cash\n`,
      BIG,
    ],
    [
      "colon-glued metadata on posting",
      `2026-01-02 * "Cafe"\n  Expenses:Food 10 USD\n    num:${BIG}\n  Assets:Cash\n`,
      BIG,
    ],
    [
      "colon-glued metadata on note",
      `2026-01-02 note Assets:Cash "hi"\n  num:${BIG}\n`,
      BIG,
    ],
    [
      "colon-glued metadata on custom",
      `2026-01-02 custom "qa" "ok"\n  num:${BIG}\n`,
      BIG,
    ],
    [
      "colon-glued metadata on balance",
      `2026-01-02 balance Assets:Cash 0 USD\n  num:${BIG}\n`,
      BIG,
    ],
  ];

  it.each(bypasses)("refuses %s", (_name, text, literal) => {
    expect(textAmountLiterals(text)).toContain(literal);
    expect(() => assertAmountsFitEngineDecimal(text)).toThrow(
      BadUserInputError,
    );
    expect(() => assertAmountsFitEngineDecimal(text)).toThrow(
      new RegExp(
        `amount ${literal.replace(/[.+]/g, "\\$&")} has more than 28 significant digits`,
      ),
    );
  });

  it("refuses a colon-glued metadata line when checking only changed lines", () => {
    const file = `2026-01-01 open Assets:Cash USD\n  num:${BIG}\n`;
    expect(() =>
      assertAmountsFitEngineDecimal(file, { onlyLines: new Set([1]) }),
    ).toThrow(BadUserInputError);
  });

  it.each([
    [
      "28-digit colon-glued bare integer",
      `2026-01-01 open Assets:Cash USD\n  num:${FITS}\n`,
    ],
    [
      "28-digit colon-glued negative integer",
      `2026-01-01 open Assets:Cash USD\n  num:-${FITS}\n`,
    ],
    [
      "28-digit colon-glued positive integer",
      `2026-01-01 open Assets:Cash USD\n  num:+${FITS}\n`,
    ],
    [
      "28-digit colon-glued parenthesized integer",
      `2026-01-01 open Assets:Cash USD\n  num:(${FITS})\n`,
    ],
    [
      "28-digit colon-glued amount with currency",
      `2026-01-01 open Assets:Cash USD\n  num:${FITS} USD\n`,
    ],
    [
      "28-digit pushmeta colon-glued integer",
      `pushmeta num:${FITS}\n2026-01-01 open Assets:Cash USD\npopmeta num:\n`,
    ],
    [
      "colon-glued date metadata",
      `2026-01-01 open Assets:Cash USD\n  due:2026-12-12\n`,
    ],
    [
      "colon-glued extended date metadata",
      `2026-01-01 open Assets:Cash USD\n  due:02026-12-12\n`,
    ],
    [
      "pushmeta colon-glued date metadata",
      `pushmeta due:2026-12-12\n2026-01-01 open Assets:Cash USD\npopmeta due:\n`,
    ],
    [
      "colon-glued string metadata holding 29 digits",
      `2026-01-01 open Assets:Cash USD\n  ref:"${BIG}"\n`,
    ],
    [
      "colon-glued multiline string holding colon-glued 29 digits",
      `2026-01-01 open Assets:Cash USD\n  ref:"line1\n  num:${BIG}"\n`,
    ],
    [
      "quoted string holding http:29-digits",
      `2026-01-02 * "p" "http:${BIG}"\n  Assets:Cash 10.00 USD\n  Equity:Initial\n`,
    ],
    [
      "colon-glued string holding http:29-digits",
      `2026-01-01 open Assets:Cash USD\n  ref:"http:${BIG}"\n`,
    ],
    [
      "tag and link holding colon-glued 29 digits",
      `2026-01-02 * "p" #http:${BIG} ^urn:${BIG}\n  tag:#http:${BIG}\n  link:^urn:${BIG}\n  Assets:Cash 10.00 USD\n  Equity:Initial\n`,
    ],
    [
      "unquoted URL holding colon-port 29 digits",
      `2026-01-01 open Assets:Cash USD\n  url:http://example.com:${BIG}\n`,
    ],
    [
      "colon-glued account metadata holding 29 digits",
      `2026-01-01 open Assets:Cash USD\n  acct:Assets:Vault${BIG}\n  acct:Assets:${BIG}\n`,
    ],
    [
      "non-ASCII accounts and colon-glued non-ASCII account metadata",
      [
        "2026-01-01 open 資産:現金 USD",
        "2026-01-01 open Equity:Initial USD",
        '2026-01-02 * "ok"',
        `  acct:資産:${BIG}`,
        "  資産:現金 10.00 USD",
        "  Equity:Initial",
      ].join("\n"),
    ],
    [
      "colon-glued alphanumeric word starting with 29 digits",
      `2026-01-01 open Assets:Cash USD\n  ref:${BIG}abc\n`,
    ],
  ])("accepts %s", (_name, text) => {
    expect(() => assertAmountsFitEngineDecimal(text)).not.toThrow();
  });
});

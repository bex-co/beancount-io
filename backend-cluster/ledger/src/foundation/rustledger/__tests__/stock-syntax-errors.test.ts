import { parseableFiles } from "../parseable-files";
import {
  directivesStockDrops,
  linesRestated,
  restatesEngineParseError,
  stockSyntaxErrors,
} from "../stock-syntax-errors";
import { scaled } from "./growth";

/**
 * w23-routine/240: three things stock beancount 3.2.3 refuses and rustledger 0.24.0
 * loads. The expectations below are what stock's loader says for the same text
 * (an unquoted booking method is `ParserSyntaxError`, a repeated commodity is
 * `ValidationError` on the later directive, a repeated metadata key is
 * `ParserError` on a transaction or a posting and nothing on any other
 * directive).
 */
const check = (main: string, other?: Record<string, string>) =>
  stockSyntaxErrors({ "main.bean": main, ...other }, "main.bean").map(
    (e) => `${e.file}:${e.line} ${e.code} ${e.message}`,
  );

/** The engine's own parse error on `line` of main.bean, as a load locates it. */
const engineRefusal = (line: number) => ({
  message: "parse error: unexpected input",
  code: "P0012",
  phase: "parse" as const,
  hint: null,
  file: "main.bean",
  line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error" as const,
});
/**
 * {@link check}, the engine refusing each of `lines` (from 1) itself. Where a
 * rule of the scan has stock's words for such a line, they stand in for the
 * engine's: rustledger 0.25 refuses many lines 0.24 read, in its own words
 * (w6/m14), so a refused line the scan once left to the engine reads as
 * {@link check} reads it.
 */
const checkRefused = (main: string, ...lines: number[]) =>
  stockSyntaxErrors(
    { "main.bean": main },
    "main.bean",
    lines.map(engineRefusal),
  ).map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`);

const BOOKING_ERROR =
  'SYNTAX syntax error, unexpected CURRENCY, expecting end of file or EOL: the booking method is a quoted string, "';

describe("an unquoted booking method on open", () => {
  it.each([
    ["open Assets:Stock ABC STRICT", "STRICT"],
    ["open Assets:Stock ABC, DEF FIFO", "FIFO"],
    ["open Assets:Stock ABC,DEF  NONE  ; kept", "NONE"],
    ["open Assets:Stock ABC STRICT_WITH_SIZE", "STRICT_WITH_SIZE"],
  ])("is reported at its line: %s", (open, word) => {
    expect(
      check(`2020-01-01 open Assets:Cash USD\n2026-11-12 ${open}\n`),
    ).toEqual([`main.bean:2 ${BOOKING_ERROR}${word}"`]);
  });

  it("reports the column of the bare word", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": "2026-11-12 open Assets:Stock ABC STRICT\n" },
      "main.bean",
    );
    expect(found?.column).toBe(34);
  });

  it.each([
    // `STRICT` alone is a currency named STRICT in stock's grammar.
    "open Assets:Stock STRICT",
    'open Assets:Stock ABC "STRICT"',
    "open Assets:Stock ABC,STRICT",
    "open Assets:Stock ABC",
    "open Assets:Stock",
    'open Assets:Stock ABC, DEF "FIFO" ; note',
  ])("leaves a valid line alone: %s", (open) => {
    expect(check(`2026-11-12 ${open}\n`)).toEqual([]);
  });

  it("does not read a line inside a multi-line narration as a directive", () => {
    expect(
      check(
        [
          '2026-01-01 * "first line',
          "2026-11-12 open Assets:Stock ABC STRICT",
          'last line"',
          "  Assets:Cash  1 USD",
          "  Equity:O",
          "",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});

describe("a second commodity directive for one currency", () => {
  it("flags each later directive, on its own line", () => {
    expect(
      check(
        [
          "2026-01-01 commodity ZZZ",
          "2026-01-05 commodity YYY",
          "2026-02-01 commodity ZZZ",
          "2026-03-01 commodity ZZZ",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      "main.bean:3 DUPLICATE_COMMODITY Duplicate commodity directives for 'ZZZ'",
      "main.bean:4 DUPLICATE_COMMODITY Duplicate commodity directives for 'ZZZ'",
    ]);
  });

  it("flags the later date even when the file lists it first", () => {
    expect(
      check("2026-06-01 commodity ZZZ\n2026-01-01 commodity ZZZ\n"),
    ).toEqual([
      "main.bean:1 DUPLICATE_COMMODITY Duplicate commodity directives for 'ZZZ'",
    ]);
  });

  it("counts a commodity in an included file", () => {
    expect(
      check('include "other.bean"\n2026-02-01 commodity ZZZ\n', {
        "other.bean": "2026-01-01 commodity ZZZ\n",
      }),
    ).toEqual([
      "main.bean:2 DUPLICATE_COMMODITY Duplicate commodity directives for 'ZZZ'",
    ]);
  });

  // w31-routine/374: of one day's copies on one line of two files, stock flags the
  // one in the file it loaded later, breadth first: main, a, b, then c.
  it("breaks a tie on one line by stock's load order", () => {
    expect(
      check('include "a.bean"\ninclude "b.bean"\n', {
        "a.bean": 'include "c.bean"\n',
        "b.bean": "; b\n2026-01-01 commodity ZZZ\n",
        "c.bean": "; c\n2026-01-01 commodity ZZZ\n",
      }),
    ).toEqual([
      "c.bean:2 DUPLICATE_COMMODITY Duplicate commodity directives for 'ZZZ'",
    ]);
  });

  it("leaves different currencies, and a commodity with metadata, alone", () => {
    expect(
      check(
        '2026-01-01 commodity ZZZ\n  name: "a"\n2026-01-01 commodity YYY\n  name: "b"\n',
      ),
    ).toEqual([]);
  });
});

const txn = (...body: string[]) =>
  ['2026-11-12 * "x"', ...body, "  Assets:Cash  1 USD", "  Equity:O", ""].join(
    "\n",
  );

describe("a metadata key repeated on a transaction or a posting", () => {
  it("flags a repeated entry key on the transaction's line", () => {
    expect(
      check(
        [
          '2026-11-12 * "x"',
          '  k1: "a"',
          '  k1: "b"',
          "  Assets:Cash 1 USD",
          "  Equity:O",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      "main.bean:1 DUPLICATE_METADATA Duplicate metadata field on entry: k1",
    ]);
  });

  it("flags a repeated posting key, and a key line after a posting belongs to it", () => {
    const expected = [
      "main.bean:1 DUPLICATE_METADATA Duplicate posting metadata field: k1",
    ];
    expect(
      check(
        [
          '2026-11-12 * "x"',
          "  Assets:Cash 1 USD",
          '    k1: "a"',
          '    k1: "b"',
          "  Equity:O",
          "",
        ].join("\n"),
      ),
    ).toEqual(expected);
    // Stock attaches any key line after a posting to it, whatever its indent.
    expect(
      check(
        [
          '2026-11-12 * "x"',
          "  Assets:Cash 1 USD",
          '  k1: "a"',
          '  k1: "b"',
          "  Equity:O",
          "",
        ].join("\n"),
      ),
    ).toEqual(expected);
  });

  it("reports each extra copy", () => {
    expect(check(txn('  k1: "a"', '  k1: "b"', '  k1: "c"'))).toHaveLength(2);
  });

  it("accepts the same key on the transaction and on a posting, and on two postings", () => {
    expect(
      check(
        [
          '2026-11-12 * "x"',
          '  k1: "a"',
          "  Assets:Cash 1 USD",
          '    k1: "b"',
          "  Equity:O",
          '    k1: "c"',
          "",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("does not hold a tags line, comment or blank line against the owner", () => {
    expect(
      check(txn("  #tag ^link", "  ; a comment", '  k1: "a"', "", '  k2: "b"')),
    ).toEqual([]);
  });

  it("accepts a repeated key on any other directive, as stock does", () => {
    expect(
      check(
        [
          '2026-11-12 open Assets:Cash USD\n  k1: "a"\n  k1: "b"',
          '2026-11-12 commodity ABC\n  k1: "a"\n  k1: "b"',
          '2026-11-12 note Assets:Cash "n"\n  k1: "a"\n  k1: "b"',
          "",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("does not read a line inside a multi-line string as a key", () => {
    expect(
      check(
        [
          '2026-11-12 * "first line',
          "  k1: a",
          '  k1: b"',
          "  Assets:Cash 1 USD",
          "  Equity:O",
          '    note: "one',
          "  note: two",
          '  note: three"',
          "",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  // Stock records a repeat only when the second value is not the same Python
  // object as the first, so a repeat of a value CPython shares is accepted.
  // Each row is stock 3.2.3's verdict for `k1: <first>` then `k1: <second>`.
  it.each([
    ["TRUE", "TRUE", false],
    ["TRUE", "FALSE", true],
    ['"a"', '"a"', false],
    ['""', '""', false],
    ['"é"', '"é"', false],
    ['"a"', '"b"', true],
    ['"ab"', '"ab"', true],
    ['"中"', '"中"', true],
    ["Assets:Cash", "Assets:Cash", false],
    ["Assets:Cash", "Equity:O", true],
    ["5", "5", true],
    ["2026-01-01", "2026-01-01", true],
    ["USD", "USD", true],
    ["#tg", "#tg", true],
    ['"a"', "5", true],
    ["TRUE", '"a"', true],
    ["", "", false],
  ])("repeats %s then %s: stock reports it = %s", (first, second, reported) => {
    const line = (value: string) => (value === "" ? "  k1:" : `  k1: ${value}`);
    expect(check(txn(line(first), line(second)))).toHaveLength(
      reported ? 1 : 0,
    );
  });

  it("compares a third copy with the first value, as stock does", () => {
    expect(check(txn('  k1: "a"', '  k1: "b"', '  k1: "a"'))).toHaveLength(1);
  });

  it("reads a key written straight against its quote", () => {
    expect(check(txn('  k1:"ab"', '  k1:"ab"'))).toEqual([
      "main.bean:1 DUPLICATE_METADATA Duplicate metadata field on entry: k1",
    ]);
  });

  it("abstains on a string with an escape, whose length it will not guess", () => {
    expect(check(txn('  k1: "a\\\\"', '  k1: "a\\\\"'))).toEqual([]);
  });

  it("reads txn and flag spellings as transactions", () => {
    for (const header of [
      '2026-11-12 txn "x"',
      '2026-11-12 ! "x"',
      '2026-11-12 P "x"',
    ]) {
      expect(check([header, '  k1: "a"', '  k1: "b"', ""].join("\n"))).toEqual([
        "main.bean:1 DUPLICATE_METADATA Duplicate metadata field on entry: k1",
      ]);
    }
  });
});

// w31-routine/107: stock's lexer reads `2026/09/01` and `2026-9-1` as dates too (a
// ledger converted from ledger-cli writes every date with slashes), and
// bean-check 3.2.3 gives the same three errors, at the same lines, for each.
describe("a header dated in any spelling the lexer reads", () => {
  const SPELLINGS = [
    ["2026-09-01", "2026-09-03"],
    ["2026/09/01", "2026/09/03"],
    ["2026-9-1", "2026-9-3"],
  ];

  it.each(SPELLINGS)("reports all three for %s", (first, later) => {
    expect(
      check(
        [
          `${first} open Assets:QaStock ABC STRICT`,
          `${first} commodity QAZZ`,
          `${later} commodity QAZZ`,
          `${first} * "qa" "dupmeta"`,
          '  kk: "ab"',
          '  kk: "ab"',
          "  Assets:Cash  -1.00 USD",
          "  Expenses:Food:Coffee 1.00 USD",
          `${first} txn "qa"`,
          '  kk: "ab"',
          '  kk: "ab"',
          "",
        ].join("\n"),
      ),
    ).toEqual([
      `main.bean:1 ${BOOKING_ERROR}STRICT"`,
      "main.bean:4 DUPLICATE_METADATA Duplicate metadata field on entry: kk",
      "main.bean:9 DUPLICATE_METADATA Duplicate metadata field on entry: kk",
      "main.bean:3 DUPLICATE_COMMODITY Duplicate commodity directives for 'QAZZ'",
    ]);
  });

  it("flags the later date when the spellings differ, whichever sorts first as text", () => {
    // As written, `2026/09/01` sorts after `2026-09-03`; stock flags line 1.
    expect(
      check("2026-09-03 commodity QAZZ\n2026/09/01 commodity QAZZ\n"),
    ).toEqual([
      "main.bean:1 DUPLICATE_COMMODITY Duplicate commodity directives for 'QAZZ'",
    ]);
    expect(
      check("2026-9-10 commodity QAZZ\n2026-09-02 commodity QAZZ\n"),
    ).toEqual([
      "main.bean:1 DUPLICATE_COMMODITY Duplicate commodity directives for 'QAZZ'",
    ]);
  });

  // Each is a syntax error in stock, not a dated directive: stock's errors
  // are a line of text's (w31-routine/270), its parser quiet after the first line.
  const NUMBER = "P0012 syntax error, unexpected NUMBER: a line at column 1";
  it.each([
    ["20260901", [`main.bean:1 ${NUMBER}`]],
    [
      "2026.09.01",
      [
        `main.bean:1 ${NUMBER}`,
        ...[1, 2, 3, 4].map(
          (line) => `main.bean:${line} P0012 Invalid token: '.01'`,
        ),
      ],
    ],
    ["26/09/01", [`main.bean:1 ${NUMBER}`]],
    [
      "x2026/09/01",
      [1, 2, 3, 4].map(
        (line) => `main.bean:${line} P0012 Invalid token: 'x2026/09/01'`,
      ),
    ],
    [
      "2026_09_01",
      [
        `main.bean:1 ${NUMBER}`,
        ...[1, 2, 3, 4].map(
          (line) => `main.bean:${line} P0012 Invalid token: '_09_01'`,
        ),
      ],
    ],
  ])("reads nothing at column 0 that is not a date: %s", (start, errors) => {
    expect(
      check(
        [
          `${start} open Assets:QaStock ABC STRICT`,
          `${start} commodity QAZZ`,
          `${start} commodity QAZZ`,
          `${start} * "qa"`,
          '  kk: "ab"',
          '  kk: "ab"',
          "",
        ].join("\n"),
      ).map((found) => found.replace(/(at column 1).*$/u, "$1")),
    ).toEqual(errors);
  });
});

/**
 * w31-routine/121: three spellings stock 3.2.3 refuses that the engine read clean. Each
 * expected message below starts with what bean-check 3.2.3 prints for the same
 * text, at the same line; stock's "expecting" list depends on where the
 * account stands.
 */
const COLON = "P0012 syntax error, unexpected COLON";
const EOL = "expecting end of file or EOL";
const POSTING_EOL = "expecting end of file or EOL or ATAT or AT";
const colonError = (line: number, expecting: string | null, account: string) =>
  `main.bean:${line} ${COLON}${expecting === null ? "" : `, ${expecting}`}: the account "${account}" ends with a colon`;

describe("an account with a colon after it", () => {
  it.each([
    [
      '2026-09-01 * "x"\n  Assets:Cash:  -1.00 USD\n  Expenses:Food 1.00 USD',
      2,
      POSTING_EOL,
      "Assets:Cash:",
    ],
    [
      '2026-09-01 * "x"\n  ! Assets:Cash:  -1.00 USD\n  Expenses:Food',
      2,
      POSTING_EOL,
      "Assets:Cash:",
    ],
    [
      '2026-09-01 * "x"\n  Assets:Cash  -1.00 USD\n  Expenses:Food:Coffee:',
      3,
      POSTING_EOL,
      "Expenses:Food:Coffee:",
    ],
    [
      '2026-09-01 txn "x"\n  Assets:Cash:\t-1.00 USD ; kept',
      2,
      POSTING_EOL,
      "Assets:Cash:",
    ],
    ["2026-09-01 open Assets:Cash2: USD", 1, EOL, "Assets:Cash2:"],
    ["2026-09-01 open Assets:Cash2:", 1, EOL, "Assets:Cash2:"],
    ["2026/09/01 close Assets:Cash: ; closed", 1, EOL, "Assets:Cash:"],
    ["2026-09-01 close Assets:Cash:;closed", 1, EOL, "Assets:Cash:"],
    [
      "2026-09-01 pad Assets:Cash: Equity:Opening",
      1,
      "expecting ACCOUNT",
      "Assets:Cash:",
    ],
    ["2026-09-01 pad Assets:Cash Equity:Opening:", 1, EOL, "Equity:Opening:"],
    [
      "2026-09-01 balance Assets:Cash:  48.75 USD",
      1,
      "expecting PLUS or MINUS or LPAREN or NUMBER",
      "Assets:Cash:",
    ],
    [
      '2026-09-01 note Assets:Cash: "hi"',
      1,
      "expecting STRING",
      "Assets:Cash:",
    ],
    [
      '2026-09-01 document Assets:Cash:\t"x.pdf"',
      1,
      "expecting STRING",
      "Assets:Cash:",
    ],
    [
      '2026-09-01 custom "budget" Expenses:Food:Coffee: "monthly" 10.00 USD',
      1,
      null,
      "Expenses:Food:Coffee:",
    ],
    [
      '2026-09-01 custom "budget" 10.00 USD TRUE Assets:Cash:',
      1,
      null,
      "Assets:Cash:",
    ],
    [
      '2026-09-01 * "x"\n  ref: Assets:Cash:\n  Assets:Cash  1 USD\n  Equity:O',
      2,
      EOL,
      "Assets:Cash:",
    ],
    [
      '2026-09-01 * "x"\n  Assets:Cash  1 USD\n    ref: Assets:Cash:\n  Equity:O',
      3,
      EOL,
      "Assets:Cash:",
    ],
    [
      "2026-09-01 open Assets:Cash7 USD\n  ref: Assets:Cash:",
      2,
      EOL,
      "Assets:Cash:",
    ],
    // Whatever follows the colon, if it cannot continue the account.
    [
      '2026-09-01 * "x"\n  Assets:Cash:-1.00 USD\n  Expenses:Food',
      2,
      POSTING_EOL,
      "Assets:Cash:",
    ],
    ['2026-09-01 note Assets:Cash:"hi"', 1, "expecting STRING", "Assets:Cash:"],
    ["2026-09-01 open Assets:Café: USD", 1, EOL, "Assets:Café:"],
    [
      "2026-09-01 open Assets:Cash: USD\r\n2026-09-02 close Assets:Cash:\r",
      1,
      EOL,
      "Assets:Cash:",
    ],
  ])("is refused as stock refuses it: %j", (text, line, expecting, account) => {
    expect(check(`${text}\n`)[0]).toBe(colonError(line, expecting, account));
  });

  it("reports the colon's column", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": "2026-09-01 open Assets:Cash2: USD\n" },
      "main.bean",
    );
    expect(found?.column).toBe(29);
  });

  it("reports one error for a directive, the first, as stock does", () => {
    expect(
      check(
        [
          '2026-09-01 * "x"',
          "  Assets:Cash:  -1.00 USD",
          "  Expenses:Food:Coffee:  1.00 USD",
          "2026-09-02 close Assets:Cash:",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      colonError(2, POSTING_EOL, "Assets:Cash:"),
      colonError(4, EOL, "Assets:Cash:"),
    ]);
  });

  it.each([
    // Stock reads both as accounts.
    "2026-09-01 open Assets:Cash- USD",
    "2026-09-01 open Assets:9Cash USD",
    '2026-09-01 * "x"\n  key: "a:b"\n  Assets:Cash  1.00 USD\n  Equity:O',
    '2026-09-01 * "Assets:Cash:" "pay: me"\n  Assets:Cash  1.00 USD ; Assets:Cash:\n  Equity:O',
    '2026-09-01 note Assets:Cash "Assets:Cash: on\nAssets:Cash: two lines"',
    "2026-09-01 open Assets:Cash ; Assets:Cash:",
    ":Assets:Cash: an org-mode line Beancount skips",
    "* Assets:Cash: a heading",
    // A colon before a name character continues the account, or the engine
    // already refuses what follows it.
    "2026-09-01 open Assets:Cash:Sub",
    "2026-09-01 open Assets:Cash:lower",
    "2026-09-01 open Assets:Cash::Sub",
    '2026-09-01 * "x"\n  Assets:Cash:.5 USD\n  Equity:O',
    // An account where none goes is stock's other error, left to the engine
    // (an event's, w31-routine/290, below).
    '2026-09-01 * "x"\n  Assets:Cash  1 USD Assets:Cash:\n  Equity:O',
  ])(
    "leaves alone what is not an account with a colon after it: %j",
    (text) => {
      expect(check(`${text}\n`)).toEqual([]);
    },
  );
});

const FLAGLESS = (line: number) =>
  `main.bean:${line} P0012 syntax error, unexpected STRING: a transaction has a flag (* or !) or txn after its date`;

describe("a string where a dated line's flag goes", () => {
  it.each([
    '2026-09-02 "noflag"\n  Assets:Cash  -1.00 USD\n  Expenses:Food:Coffee  1.00 USD',
    '2026-09-02 "payee" "narr" #tag',
    '2026/09/02 "slash"',
    '2026-9-2 "unpadded"',
    '2026-09-02\t"tab"',
    '2026-09-02"no space"',
  ])("is refused as stock refuses it: %j", (text) => {
    expect(check(`${text}\n`)).toEqual([FLAGLESS(1)]);
  });

  it("reports the quote's column", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": '2026-09-02  "x"\n' },
      "main.bean",
    );
    expect(found?.column).toBe(13);
  });

  it.each([
    '2026-09-01 txn "x"',
    '2026-09-01 * "x"',
    '2026-09-01 ! "x"',
    '2026-09-01 P "x"',
    '2026-09-01 event "a" "b"',
    '2026-09-01 * "first line\n2026-09-02 \\"inside the narration\\"\nlast"',
  ])("leaves a flagged or keyworded line alone: %j", (text) => {
    expect(check(`${text}\n`)).toEqual([]);
  });

  // Stock's parser stays quiet after an error until it has read three tokens:
  // a header straight after a failed directive is dropped without a word.
  it("is reported after a failed directive only with a line between them", () => {
    expect(
      check('2026-09-01 open Assets:Cash3:\n2026-09-02 "x"\n2026-09-03 "y"\n'),
    ).toEqual([colonError(1, EOL, "Assets:Cash3:")]);
    expect(check('2026-09-01 open Assets:Cash3:\n\n2026-09-02 "x"\n')).toEqual([
      colonError(1, EOL, "Assets:Cash3:"),
      FLAGLESS(3),
    ]);
    expect(
      check('2026-09-01 open Assets:Stock ABC STRICT\n2026-09-02 "x"\n'),
    ).toEqual([`main.bean:1 ${BOOKING_ERROR}STRICT"`]);
    expect(
      check(
        '2026-09-01 * "x"\n  Assets:Cash  .50 USD\n; note\n2026-09-02 "x"\n',
      ),
    ).toEqual(["main.bean:2 P0012 Invalid token: '.50'", FLAGLESS(4)]);
    expect(
      check('2026-09-01 * "x"\n  Assets:Cash  1 USD\n2026-09-02 "x"\n'),
    ).toEqual([FLAGLESS(3)]);
  });
});

const invalid = (line: number, token: string) =>
  `main.bean:${line} P0012 Invalid token: '${token}'`;

describe("a number with no leading digit", () => {
  it("is refused at each one, with the token stock's lexer reads", () => {
    expect(
      check(
        [
          '2026-09-01 * "x"',
          "  Assets:Cash  -.50 USD @ .5 USD",
          "  Assets:Cash  1 HOOL {.5 USD}",
          "  Assets:Cash  (.5+1) USD",
          "  Assets:Cash  +.25 USD",
          "  Assets:Cash  .5USD",
          "  rate: .5",
          "  Expenses:Food:Coffee",
          "2026-09-02 price EUR .5 USD",
          "2026-09-03 balance Assets:Cash .5 USD",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      invalid(2, ".50"),
      invalid(2, ".5"),
      invalid(3, ".5"),
      invalid(4, ".5+1)"),
      invalid(5, ".25"),
      invalid(6, ".5USD"),
      invalid(7, ".5"),
      invalid(9, ".5"),
      invalid(10, ".5"),
    ]);
  });

  it("reports the dot's column", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": '2026-09-01 * "x"\n  Expenses:Food  .50 USD\n' },
      "main.bean",
    );
    expect(found?.column).toBe(18);
  });

  it("is reported at every dot withLeadingZeros gives a zero, and nowhere else", () => {
    const text = [
      '2026-09-01 * "Order .5 kg" "ratio .75" #a.5 ^b.5',
      "  Assets:Cash  .5 USD ; was .5",
      "  Assets:Cash  0.50 USD",
      "  Assets:Cash  1. USD",
      "  Assets:Cash  1,000.00 USD",
      '  note: "a .5 b"',
      "  Expenses:Food  -.5 USD",
      "* .5 on a heading Beancount skips",
      "",
    ].join("\n");
    expect(check(text)).toEqual([invalid(2, ".5"), invalid(7, ".5")]);
    // The engine reads the same text with a zero at exactly those two dots.
    const parsed = parseableFiles({ "main.bean": text }, "main.bean");
    expect(parsed["main.bean"]!.split("0.5").length).toBe(
      text.split("0.5").length + 2,
    );
  });
});

describe("what stock drops after a syntax error", () => {
  const body = [
    '  ab: "ab"',
    '  ab: "ab"',
    "  Assets:Cash  10 EUR @ -1.10 USD",
    "  BAD",
    "  Assets:Cash  10 EUR @ -1.10 USD",
    "  Expenses:Food:Coffee  1.00 USD",
  ];
  const NEGATIVE =
    "NEGATIVE_PRICE Negative prices are not allowed: -1.10 USD (see http://furius.ca/beancount/doc/bug-negative-prices for workaround)";

  it.each([
    ["Assets:Cash:  -1.00 USD", colonError(5, POSTING_EOL, "Assets:Cash:")],
    ["Assets:Cash  -.50 USD", invalid(5, ".50")],
  ])(
    "keeps a posting error above the bad line and nothing else from the directive: %s",
    (bad, reported) => {
      const text = ['2026-09-01 * "x"', ...body, ""]
        .join("\n")
        .replace("BAD", bad);
      expect(check(text)).toEqual([`main.bean:4 ${NEGATIVE}`, reported]);
    },
  );

  it("does not count a dropped commodity directive as a duplicate", () => {
    expect(
      check(
        [
          "2026-01-01 commodity ZZZ",
          "2026-02-01 commodity ZZZ",
          "  ref: Assets:Cash:",
          "2026-03-01 commodity ZZZ",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      colonError(3, EOL, "Assets:Cash:"),
      "main.bean:4 DUPLICATE_COMMODITY Duplicate commodity directives for 'ZZZ'",
    ]);
  });

  it("reports an invalid token anywhere, and no syntax error after one", () => {
    expect(
      check(
        '2026-09-01 * "x"\n  Assets:Cash  -.50 USD\n  Expenses:Food:Coffee:  .50 USD\n',
      ),
    ).toEqual([invalid(2, ".50"), invalid(3, ".50")]);
    expect(
      check(
        '2026-09-01 * "x"\n  Assets:Cash:  -.50 USD\n  Expenses:Food:Coffee  .50 USD\n',
      ),
    ).toEqual([
      colonError(2, POSTING_EOL, "Assets:Cash:"),
      invalid(2, ".50"),
      invalid(3, ".50"),
    ]);
  });

  it("reports the colon, not the booking method behind it", () => {
    expect(check("2026-09-01 open Assets:Stock: ABC STRICT\n")).toEqual([
      colonError(1, EOL, "Assets:Stock:"),
    ]);
  });
});

/**
 * w31-routine/148: a line of tags or links after a transaction's first posting, and a
 * `|` between its header's strings. Stock 3.2.3 refuses both on the
 * transaction's line (and does not apply the late tags); rustledger 0.24.0
 * loads them clean and files the transaction under the late tag.
 */
const LATE = (tags: string, links: string) =>
  `TAGS_AFTER_POSTING Tags or links not allowed after first Posting: TagsLinks(tags=${tags}, links=${links})`;
const PIPE = "P0024 Pipe symbol is deprecated.";
const block = (header: string, ...body: string[]) =>
  [header, ...body, ""].join("\n");

describe("a tags or links line after the first posting", () => {
  it("is reported on the transaction's line, once per line", () => {
    expect(
      check(
        [
          "2026-08-30 open Assets:Cash",
          "",
          '2026-08-30 * "tags after posting"',
          "  Assets:Cash  -1.00 USD",
          "  #qa-late",
          "  Expenses:Food:Coffee  1.00 USD",
          "  ^qa-link",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      `main.bean:3 ${LATE("{'qa-late'}", "set()")}`,
      `main.bean:3 ${LATE("set()", "{'qa-link'}")}`,
    ]);
  });

  // Stock prints a set in its hash order, which changes from run to run; the
  // written order is one of the orders it prints.
  it.each([
    ["  #a#b^c ; comment", LATE("{'a', 'b'}", "{'c'}")],
    ["  #t.a-g_/x", LATE("{'t.a-g_/x'}", "set()")],
    ["\t^only-link", LATE("set()", "{'only-link'}")],
    ["  #late #late ^l", LATE("{'late'}", "{'l'}")],
  ])("reads %p as stock's lexer does", (line, reported) => {
    expect(
      check(
        block(
          '2026-08-30 * "x"',
          "  Assets:Cash  -1.00 USD",
          line,
          "  Equity:E",
        ),
      ),
    ).toEqual([`main.bean:1 ${reported}`]);
  });

  it("counts a line below a posting's metadata, and a #-flagged posting", () => {
    expect(
      check(
        block(
          '2026-08-30 * "x"',
          "  Assets:Cash  -1.00 USD",
          '    note: "x"',
          "    #under-meta",
          "  Equity:E",
        ),
      ),
    ).toEqual([`main.bean:1 ${LATE("{'under-meta'}", "set()")}`]);
    expect(
      check(
        block(
          '2026-08-30 * "x"',
          "  # Assets:Cash  -1.00 USD",
          "  #after-flagged",
          "  Equity:E",
        ),
      ),
    ).toEqual([`main.bean:1 ${LATE("{'after-flagged'}", "set()")}`]);
  });

  it("leaves tags before the first posting, on the header and in comments alone", () => {
    expect(
      check(
        block(
          '2026-08-30 * "x" #header ^hl',
          "  #early",
          '  key: "v"',
          "  #early2 ^l1",
          "  Assets:Cash  -1.00 USD",
          "  ; #not-a-tag",
          "  Equity:E",
        ),
      ),
    ).toEqual([]);
  });

  it("does not read a line inside a multi-line narration as tags", () => {
    expect(
      check(
        block(
          '2026-08-30 * "x" "first',
          "  Assets:Cash  -1.00 USD",
          '  #inside"',
          "  Assets:Cash  -1.00 USD",
          "  Equity:E",
        ),
      ),
    ).toEqual([]);
  });

  it("reports nothing from a directive stock drops at a tags line it cannot read", () => {
    expect(
      check(
        block(
          '2026-08-30 * "x"',
          "  Assets:Cash  -1.00 USD @@ -1 EUR",
          "  #late",
          "  #late2 Assets:Cash",
          "  Expenses:Food:Coffee  @@ 1 USD",
        ),
      ),
    ).toEqual([
      // The posting above the bad line was read, and its error stays.
      "main.bean:2 NEGATIVE_PRICE Negative prices are not allowed: -1 EUR (see http://furius.ca/beancount/doc/bug-negative-prices for workaround)",
    ]);
  });
});

describe("a pipe between the header's strings", () => {
  it("is reported on the header's line, at the pipe", () => {
    const [found] = stockSyntaxErrors(
      {
        "main.bean": block(
          '2026-08-30 * "payee" | "narration"',
          "  Assets:Cash  -1.00 USD",
          "  Equity:E",
        ),
      },
      "main.bean",
    );
    expect(found).toMatchObject({
      code: "P0024",
      message: "Pipe symbol is deprecated.",
      line: 1,
      column: 22,
    });
  });

  it.each([
    ['2026-08-30 * | "a" | |', 3],
    ['2026-08-30 txn "x"|"z"', 1],
    ['2026-08-30 ! "x" "y" | "z"', 1],
    ['2026-08-30 * "q\\"|" | "z" #t ^l ; c', 1],
    ['2026/8/30 P "x" | "z"', 1],
    ['2026-08-30 * "x" ; | "z"', 0],
    ['2026-08-30 * "x | y"', 0],
    ['2026-08-30 * "x" "y" #t', 0],
  ])("%s: %d", (header, count) => {
    expect(
      check(block(header, "  Assets:Cash  -1.00 USD", "  Equity:E")),
    ).toEqual(Array<string>(count).fill(`main.bean:1 ${PIPE}`));
  });

  it("is reported on the header's first line when a string spans lines", () => {
    expect(
      check(
        block('2026-08-30 * "multi', 'line" | "b"', "  Assets:Cash  -1.00 USD"),
      ),
    ).toEqual([`main.bean:1 ${PIPE}`]);
  });

  it("honours allow_pipe_separator from its line on, in its own file only", () => {
    const pipe = (date: string) =>
      block(`${date} * "a" | "b"`, "  Assets:Cash  -1.00 USD", "  Equity:E");
    expect(
      check(
        [
          pipe("2026-08-01"),
          'option "allow_pipe_separator" "TRUE"',
          'include "other.bean"',
          pipe("2026-08-02"),
          'option "allow_pipe_separator" "yes"',
          pipe("2026-08-03"),
          'option "allow_pipe_separator" "FALSE"',
          pipe("2026-08-04"),
        ].join("\n"),
        { "other.bean": pipe("2026-08-05") },
      ),
    ).toEqual([
      `main.bean:1 ${PIPE}`,
      `main.bean:17 ${PIPE}`,
      `other.bean:1 ${PIPE}`,
    ]);
  });

  // w31-routine/567: stock reads allow_pipe_separator through its lexer/parser,
  // accepting optional spacing, non-control string escapes, leading indent, and
  // syntax-recovered declarations; control escapes (\t, \r, \n) and FALSE keep
  // P0024 active, and each file keeps its own setting in line order.
  describe("allow_pipe_separator spellings, indentation, and recovery (w31-routine/567)", () => {
    const pipeTxn = (date = "2026-08-02") =>
      block(
        `${date} * "payee" | "narration"`,
        "  Assets:Cash  -1.00 USD",
        "  Equity:E",
      );
    const pipeErrors = (main: string, other?: Record<string, string>) =>
      check(main, other).filter((entry) => entry.includes("Pipe symbol"));

    it.each([
      ["no space after option", 'option"allow_pipe_separator" "TRUE"'],
      ["no space between strings", 'option "allow_pipe_separator""TRUE"'],
      ["no spaces anywhere", 'option"allow_pipe_separator""TRUE"'],
      ["escaped value \\TRUE", 'option "allow_pipe_separator" "\\TRUE"'],
      ["escaped name", 'option "allow_pipe_separat\\or" "TRUE"'],
      ["escaped value \\1", 'option "allow_pipe_separator" "\\1"'],
      ["escaped value y\\es", 'option "allow_pipe_separator" "y\\es"'],
      ["indented with spaces", '  option "allow_pipe_separator" "TRUE"'],
      ["indented with tab", '\toption "allow_pipe_separator" "TRUE"'],
      ["indented no-space escaped", '  option"allow_pipe_separat\\or""\\TRUE"'],
      ["recovered after //", '// option "allow_pipe_separator" "TRUE"'],
      ["recovered after #tag", '#tag option "allow_pipe_separator" "TRUE"'],
      [
        "recovered after another option",
        'option "title" "x" option "allow_pipe_separator" "TRUE"',
      ],
      [
        "recovered after a dated header",
        '2026-08-01 * "a" option "allow_pipe_separator" "TRUE"',
      ],
      [
        "recovered no-space escaped after //",
        '// option"allow_pipe_separat\\or""\\TRUE"',
      ],
    ])("suppresses P0024 for %s", (_label, optionLine) => {
      expect(pipeErrors(`${optionLine}\n${pipeTxn()}`)).toEqual([]);
    });

    it("suppresses P0024 when indented inside a preceding transaction, without hiding an earlier pipe", () => {
      const source = [
        '2026-08-01 * "before" | "pipe"',
        '  option "allow_pipe_separator" "TRUE"',
        "  Assets:Cash  -1.00 USD",
        "  Equity:E",
        "",
        pipeTxn("2026-08-02"),
      ].join("\n");
      expect(pipeErrors(source)).toEqual([`main.bean:1 ${PIPE}`]);
    });

    it("applies non-spaced/escaped/recovered toggles in line order and keeps them file-scoped", () => {
      const main = [
        pipeTxn("2026-08-01"),
        'option"allow_pipe_separator""\\TRUE"',
        'include "sub.bean"',
        pipeTxn("2026-08-02"),
        '// option "allow_pipe_separat\\or" "FALSE"',
        pipeTxn("2026-08-03"),
        '  option "allow_pipe_separator" "1"',
        pipeTxn("2026-08-04"),
      ].join("\n");
      const sub = [
        pipeTxn("2026-08-05"),
        'option"allow_pipe_separator" "TRUE"',
        pipeTxn("2026-08-06"),
      ].join("\n");
      expect(pipeErrors(main, { "sub.bean": sub })).toEqual([
        `main.bean:1 ${PIPE}`,
        `main.bean:12 ${PIPE}`,
        `sub.bean:1 ${PIPE}`,
      ]);
    });

    it.each([
      ["FALSE", 'option "allow_pipe_separator" "FALSE"'],
      ["0", 'option "allow_pipe_separator" "0"'],
      [
        "on (not in stock options_validate_boolean)",
        'option "allow_pipe_separator" "on"',
      ],
      ["escaped newline o\\n", 'option "allow_pipe_separator" "o\\n"'],
      ["escaped newline 1\\n", 'option "allow_pipe_separator" "1\\n"'],
      ["escaped tab \\true", 'option "allow_pipe_separator" "\\true"'],
      [
        "escaped carriage return t\\rue",
        'option "allow_pipe_separator" "t\\rue"',
      ],
      [
        "escaped literal backslash \\\\TRUE",
        'option "allow_pipe_separator" "\\\\TRUE"',
      ],
      ["trailing garbage token", 'option "allow_pipe_separator" "TRUE" extra'],
      [
        "superseded by a later option on the same line",
        'option "title" "a" option "allow_pipe_separator" "TRUE" option "operating_currency" "USD"',
      ],
      ["skipped org-mode line", '* option "allow_pipe_separator" "TRUE"'],
      [
        "inside a multiline string",
        '2026-08-01 note Assets:Cash "before\noption \\"allow_pipe_separator\\" \\"TRUE\\"\nafter"',
      ],
    ])("still reports P0024 for %s", (_label, prefix) => {
      const line = prefix.split("\n").length + 1;
      expect(pipeErrors(`${prefix}\n${pipeTxn()}`)).toEqual([
        `main.bean:${line} ${PIPE}`,
      ]);
    });

    it("still reports a pipe on a line before an option line", () => {
      const source = [
        pipeTxn("2026-08-01"),
        'option"allow_pipe_separator" "\\TRUE"',
      ].join("\n");
      expect(pipeErrors(source)).toEqual([`main.bean:1 ${PIPE}`]);
    });
  });

  const PIPE_AFTER_TAGS =
    "P0012 syntax error, unexpected PIPE, expecting end of file or EOL or TAG or LINK: a | stands only between the payee and the narration, before any tag or link";

  const PIPE_IN_HEADER =
    "P0012 syntax error, unexpected PIPE, expecting end of file or EOL or TAG or LINK: a transaction's header is its date, one flag (* or !) or txn, its payee and narration, then only tags and links";
  const ACCOUNT_IN_HEADER =
    "P0012 syntax error, unexpected ACCOUNT, expecting end of file or EOL or TAG or LINK: a transaction's header is its date, one flag (* or !) or txn, its payee and narration, then only tags and links";

  // A pipe after the tags, or an account in the header, is a syntax error that
  // drops the directive; a pipe before it was already reported. The engine
  // refuses the account itself, and stock's words stand in for its (w6/m14).
  it.each([
    ['2026-08-30 * "x" | "z" #tag |', [PIPE, PIPE_AFTER_TAGS], false],
    ['2026-08-30 * "x" | "z" Assets:Cash', [PIPE, ACCOUNT_IN_HEADER], true],
  ])(
    "stops at the header's syntax error, and nothing below it is reported: %s",
    (header, reported, engineRefuses) => {
      expect(
        checkRefused(
          block(
            header,
            "  Assets:Cash  -1.00 USD",
            "  #late",
            "  Equity:E  @@ 1 USD",
          ),
          ...(engineRefuses ? [1] : []),
        ),
      ).toEqual(reported.map((message) => `main.bean:1 ${message}`));
    },
  );

  it("reads a header of many pipes in linear time", async () => {
    // A run of pipes that fails to match took exponential time to refuse, and
    // each pipe's line was counted from the header's start. Each header is
    // timed against the same one with a sixteenth of its pipes.
    const backtracking = await scaled(16, (pipes) =>
      checkRefused(
        block(
          `2026-08-30 * "x" #t |${" |".repeat(pipes)} X`,
          "  Assets:Cash  1 USD",
        ),
        1,
      ),
    );
    expect(backtracking.ms).toBeLessThan(backtracking.limit);
    // Stock's words stand in for the engine's (w6/m14).
    expect(backtracking.value).toEqual([`main.bean:1 ${PIPE_IN_HEADER}`]);
    const many = await scaled(20000, (pipes) =>
      check(
        block(`2026-08-30 * "x"${" |".repeat(pipes)}`, "  Assets:Cash  1 USD"),
      ),
    );
    expect(many.ms).toBeLessThan(many.limit);
    expect(many.value).toHaveLength(20000);
  });

  // The engine loads a pipe after the tags clean, and refuses the rest, where
  // stock's words stand in for its own (w6/m14).
  it.each([
    ['2026-08-30 * "x" #tag |', true],
    ['2026-08-30 * "x" ^l #t | ; c', true],
    ['2026-08-30 * "x" #t | |#u', true],
    ['2026-08-30 * "x" #t | "z"', false],
    ['2026-08-30 * "x" #t "z"', false],
  ])(
    "reports a pipe after the tags as stock's syntax error: %s",
    (header, reported) => {
      const found = stockSyntaxErrors(
        {
          "main.bean": block(header, "  Assets:Cash  -1.00 USD", "  Equity:E"),
        },
        "main.bean",
        reported ? [] : [engineRefusal(1)],
      );
      expect(
        found.map((e) => `${e.line}:${e.column} ${e.code} ${e.message}`),
      ).toEqual(
        reported
          ? [`1:${header.indexOf("|") + 1} ${PIPE_AFTER_TAGS}`]
          : [
              `1:21 ${header.includes("|") ? PIPE_IN_HEADER : ACCOUNT_IN_HEADER.replace("ACCOUNT", "STRING")}`,
            ],
      );
    },
  );
});

/**
 * w31-routine/154: a currency that ends in `.`, `_`, `'` or `-`. Stock's lexer ends a
 * currency at its last capital or digit, so `QAB.` is `QAB` and the invalid
 * token `.` (running to the next whitespace), and `QAB-` is `QAB` and a `-`
 * its grammar refuses. The engine reads one currency named `QAB.` and books
 * it. Every expectation below is what bean-check 3.2.3 prints for the same
 * text, at the same line; the syntax errors add what is wrong.
 */
const minusError = (
  line: number,
  expecting: string,
  written: string,
  unexpected = "MINUS",
) =>
  `main.bean:${line} P0012 syntax error, unexpected ${unexpected}, expecting ${expecting}: "${written}" is not a currency; a currency ends in a capital letter or a digit`;
const COST = "RCURL or COMMA";
const TOTAL_COST = "RCURLCURL or COMMA";
const CUSTOM = "PLUS or MINUS or LPAREN or NUMBER";
const AT_EOL = "end of file or EOL";
const AFTER_UNITS = "end of file or EOL or ATAT or AT";
/** `rest` as a transaction's posting, on line 2. */
const posting = (rest: string) =>
  `2026-08-30 * "qa"\n  Assets:QaCur  ${rest}\n  Equity:Open\n`;

describe("a currency that ends in a dot, an underscore or a quote", () => {
  it.each([".", "_", "'"])(
    "is stock's invalid token at each currency position: %s",
    (tail) => {
      const c = `QAB${tail}`;
      const cases: Array<[string, string]> = [
        [posting(`1 ${c}`), tail],
        [posting(`1 /${c}`), tail],
        [posting(`1 ${c} {1 USD}`), tail],
        [posting(`1 HOO {1 ${c}}`), `${tail}}`],
        [posting(`1 HOO {{1 ${c}}}`), `${tail}}}`],
        [posting(`1 HOO {1 USD, 2026-01-01} @ 1 ${c}`), tail],
        [posting(`1 HOO @@ 1 ${c}`), tail],
        [`2026-08-30 open Assets:QaX ${c}\n`, tail],
        [`2026-08-30 open Assets:QaX ${c},USD\n`, `${tail},USD`],
        [`2026-08-30 open Assets:QaX USD, ${c} "STRICT"\n`, tail],
        [`2026-08-30 commodity ${c}\n`, tail],
        [`2026-08-30 price ${c} 1.00 USD\n`, tail],
        [`2026-08-30 price USD 1.00 ${c}\n`, tail],
        [`2026-08-30 balance Assets:QaCur 0 ${c}\n`, tail],
        [`2026-08-30 balance Assets:QaCur 0 ~ 0.01 ${c}\n`, tail],
        [`2026-08-30 custom "qa" 1 ${c}\n`, tail],
      ];
      for (const [text, token] of cases) {
        const line = text.startsWith("2026-08-30 *") ? 2 : 1;
        expect([text, check(text)]).toEqual([text, [invalid(line, token)]]);
      }
      expect(check(`2026-08-30 commodity QAZ\n  ref: ${c}\n`)).toEqual([
        invalid(2, tail),
      ]);
      expect(check(`2026-08-30 commodity QAZ\n  ref: 1 ${c}\n`)).toEqual([
        invalid(2, tail),
      ]);
    },
  );

  it("is reported at the repro's postings, at the character after the currency", () => {
    const text = [
      "2026-08-30 open Assets:QaCur",
      "",
      '2026-08-30 * "qa-20261127-r22 cur"',
      "  Assets:QaCur  1 QAB.",
      "  Assets:QaCur  -1 QAB.",
      "",
    ].join("\n");
    expect(check(text)).toEqual([invalid(4, "."), invalid(5, ".")]);
    const [first] = stockSyntaxErrors({ "main.bean": text }, "main.bean");
    expect(first?.column).toBe("  Assets:QaCur  1 QAB".length + 1);
  });

  it.each([
    // The token runs to the next whitespace, comments and strings included.
    [posting("1 QAB..;x"), [invalid(2, "..;x")]],
    [posting(`1 QAB'"s"`), [invalid(2, `'"s"`)]],
    [posting("1 QAB's"), [invalid(2, "'s")]],
    [posting("1 QAB.-"), [invalid(2, ".-")]],
    // After a `-`, the `-` is the grammar's and the rest the lexer's.
    [
      posting("1 QAB-."),
      [minusError(2, AFTER_UNITS, "QAB-."), invalid(2, ".")],
    ],
    // A lone capital is a currency only before whitespace.
    [posting("1 X."), [invalid(2, "X.")]],
    [posting("1 X-"), [invalid(2, "X-")]],
    [posting("1 HOO {1 X.}"), [invalid(2, "X.}")]],
    ["2026-08-30 open Assets:QaX X.,USD\n", [invalid(1, "X.,USD")]],
    [posting("1 /X."), [invalid(2, ".")]],
    [posting("1 /1A."), [invalid(2, ".")]],
    // A keyword stops where a currency would.
    ["2026-08-30 commodity QAZ\n  ref: TRUE.\n", [invalid(2, ".")]],
    ["2026-08-30 commodity QAZ\n  ref: T.\n", [invalid(2, "T.")]],
    // A number or an expression written against the currency.
    [posting("1QAB."), [invalid(2, ".")]],
    [posting("2*3QAB."), [invalid(2, ".")]],
    [posting("(1+2)QAB."), [invalid(2, ".")]],
    [posting("10/4/QAB."), [invalid(2, ".")]],
    // A `.5` the lexer refuses runs over the currency; one token, not two.
    [posting(".5QAB."), [invalid(2, ".5QAB.")]],
    [posting("(.5+.5) USD"), [invalid(2, ".5+.5)")]],
    ["pushmeta ref: QAB.\n2026-08-30 commodity QAZ\n", [invalid(1, ".")]],
  ])("reads the token stock's lexer reads: %j", (text, expected) => {
    expect(check(text)).toEqual(expected);
  });
});

describe("a currency that runs into a minus", () => {
  it.each([
    [posting("1 QAB-"), 2, AFTER_UNITS, "QAB-"],
    [posting("QAB-"), 2, AFTER_UNITS, "QAB-"],
    [posting("1QAB-"), 2, AFTER_UNITS, "QAB-"],
    [posting("(1+2) QAB--"), 2, AFTER_UNITS, "QAB--"],
    [posting("1 /QAB-"), 2, AFTER_UNITS, "/QAB-"],
    [posting("1 /X-"), 2, AFTER_UNITS, "/X-"],
    [posting("1 QAB- {1 USD} ; c"), 2, AFTER_UNITS, "QAB-"],
    [posting("1 QAB- @ 1 USD"), 2, AFTER_UNITS, "QAB-"],
    [`2026-08-30 * "qa"\n  ! Assets:QaCur  1 QAB-\n`, 2, AFTER_UNITS, "QAB-"],
    [posting("1 HOO {1 QAB-}"), 2, COST, "QAB-"],
    [posting("1 HOO {QAB-}"), 2, COST, "QAB-"],
    [posting("1 HOO {1 # 2 QAB-}"), 2, COST, "QAB-"],
    [posting('1 HOO {"lbl", 2026-01-01, 1 QAB-}'), 2, COST, "QAB-"],
    [posting("1 HOO {1 QAB-, 2026-01-01} @ 1 USD"), 2, COST, "QAB-"],
    [posting("1 HOO {{1 QAB-}}"), 2, TOTAL_COST, "QAB-"],
    [posting("1 HOO {{QAB-}}"), 2, TOTAL_COST, "QAB-"],
    [posting("1 HOO @ 1 QAB- ; c"), 2, AT_EOL, "QAB-"],
    [posting("1 HOO {1 USD} @@ QAB-"), 2, AT_EOL, "QAB-"],
    ["2026-08-30 open Assets:QaX QAB-\n", 1, AT_EOL, "QAB-"],
    ["2026-08-30 open Assets:QaX USD,QAB-,EUR\n", 1, AT_EOL, "QAB-"],
    ['2026-08-30 open Assets:QaX QAB- "STRICT" ; c\n', 1, AT_EOL, "QAB-"],
    ["2026-08-30 commodity QAB-\n", 1, AT_EOL, "QAB-"],
    ["2026/8/30 commodity QAB-\r\n", 1, AT_EOL, "QAB-"],
    ["2026-08-30 price USD 1.00 QAB-\n", 1, AT_EOL, "QAB-"],
    ["2026-08-30 price USD (1+2) QAB-\n", 1, AT_EOL, "QAB-"],
    ["2026-08-30 price QAB- 1.00 QAB-\n", 1, AT_EOL, "QAB-"],
    ["2026-08-30 balance Assets:QaCur 0 QAB-\n", 1, AT_EOL, "QAB-"],
    ["2026-08-30 balance Assets:QaCur 0 ~ 0.01 QAB-\n", 1, AT_EOL, "QAB-"],
    ["2026-08-30 commodity QAZ\n  ref: QAB-\n", 2, AT_EOL, "QAB-"],
    ["2026-08-30 commodity QAZ\n  ref: 1 QAB-\n", 2, AT_EOL, "QAB-"],
    ["2026-08-30 open Assets:QaX\n  ref: TRUE-\n", 2, AT_EOL, "TRUE-"],
    [
      '2026-08-30 * "qa"\n  ref: QAB-\n  Assets:QaCur  1 USD\n  Equity:Open\n',
      2,
      AT_EOL,
      "QAB-",
    ],
    [
      '2026-08-30 * "qa"\n  Assets:QaCur  1 USD\n    ref: 1 QAB-\n  Equity:Open\n',
      3,
      AT_EOL,
      "QAB-",
    ],
  ])(
    "is stock's syntax error at the minus: %j",
    (text, line, expecting, written) => {
      expect(check(text)).toEqual([minusError(line, expecting, written)]);
    },
  );

  it("reports the minus's column", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": "2026-08-30 commodity QAB-\n" },
      "main.bean",
    );
    expect(found?.column).toBe("2026-08-30 commodity QAB".length + 1);
    const [onPosting] = stockSyntaxErrors(
      { "main.bean": posting("1 HOO {1 QAB-}") },
      "main.bean",
    );
    expect(onPosting?.column).toBe("  Assets:QaCur  1 HOO {1 QAB".length + 1);
  });

  // A custom value's `-` is the next number's sign, so stock refuses the
  // token after it, and places a line's end on the next line.
  it.each([
    ['2026-08-30 custom "qa" 1 QAB-\n', 2, "EOL"],
    ['2026-08-30 custom "qa" 1 QAB- ; c\n', 2, "EOL"],
    ['2026-08-30 custom "qa" 1 QAB-\r\n', 2, "EOL"],
    ['2026-08-30 custom "qa" "a" 1 USD 2 QAB--\n  kk: "v"\n', 2, "EOL"],
    ['2026-08-30 custom "qa" 1 QAB-', 1, "end of file"],
    ['2026-08-30 custom "qa" 1 QAB- "s"\n', 1, "STRING"],
    ['2026-08-30 custom "qa" 1 QAB- 2026-01-01\n', 1, "DATE"],
    ['2026-08-30 custom "qa" 1 QAB- TRUE\n', 1, "BOOL"],
    ['2026-08-30 custom "qa" 1 QAB- Assets:Cash\n', 1, "ACCOUNT"],
  ])(
    "is reported at the token after a custom amount's minus: %j",
    (text, line, unexpected) => {
      const written = text.includes("QAB--") ? "QAB--" : "QAB-";
      expect(check(text)).toEqual([
        minusError(line, CUSTOM, written, unexpected),
      ]);
    },
  );

  it("reads a bool after a custom number as stock does", () => {
    expect(check('2026-08-30 custom "qa" 1 TRUE-\n')).toEqual([
      minusError(2, CUSTOM, "TRUE-", "EOL"),
    ]);
  });

  it.each([
    // A negative number after the `-` is a custom value stock reads.
    '2026-08-30 custom "qa" 1 QAB- 2',
    '2026-08-30 custom "qa" 1 QAB- (2)',
    '2026-08-30 custom "qa" 1 QAB-- 2',
    '2026-08-30 custom "qa" 1 QAB- -2',
    // The base's `-` is the price's sign: `price QAB -1.00 USD`.
    "2026-08-30 price QAB- 1.00 USD",
    "2026-08-30 price QAB-- 1.00 USD",
    // Accounts, to stock's lexer, whatever their root's name, and a currency
    // that goes on past its `-`; the comment gets each past the cheap test.
    "2026-08-30 commodity QAZ\n  ref: AB-:Cash ; QAB-\n  rel: X-:Cash",
    "2026-08-30 commodity QAB-.X ; QAB-",
    '2026-08-30 custom "qa" 2026-01-01 QAB-',
    // A minus apart from the currency is no part of it, and the engine
    // refuses the posting itself.
    posting("1 QAB -1 USD ; was QAB-"),
  ])("leaves alone what is not a currency running into a minus: %j", (text) => {
    expect(check(`${text}\n`)).toEqual([]);
  });

  it("leaves a cost's earlier error to the engine where it raises it itself", () => {
    expect(checkRefused(posting("1 HOO {2026-01-01 1 QAB-}"), 2)).toEqual(
      check(posting("1 HOO {2026-01-01 1 QAB-}")),
    );
    // Stock's error is an earlier one, the number after the units' number,
    // which the engine raises itself (w31-routine/297).
    expect(checkRefused(posting("1 2 QAB-"), 2)).toEqual(
      check(posting("1 2 QAB-")),
    );
  });
});

describe("what stays clean around a currency's last character", () => {
  it("leaves every currency stock reads, and every token that only looks like one, alone", () => {
    expect(
      check(
        [
          '2026-08-30 * "QAB. in a string" "QAB-" #QAB. ^QAB_ #a-QAB. #a1/QAB.',
          "  Assets:QaCur  1 QA.B ; QAB.",
          "  Assets:QaCur  1 QA..B",
          "  Assets:QaCur  1 /QAB",
          "  Assets:QaCur  1 /1A",
          "  Assets:QaCur  1 QAB-1",
          "  Assets:QaCur  1 QAB-.X",
          "  Assets:QaCur  1 QA'B",
          "  Assets:QaCur  1 QA_B {1 QA-B, 2026-01-01} @ 1 QA-B",
          "  Assets:QaCur  1 ABCDEFGHIJKLMNOPQRSTUVWX",
          "  Assets:QaCur  1 ABCDEFGHIJKLMNOPQRSTUVWXY",
          "  Assets:QaCur  1 X",
          "  Assets:QaCur  1QAB",
          "  Assets:QaCur  1. USD",
          "  Equity:Open",
          "* QAB. an org-mode heading Beancount skips",
          "2026-08-30 open Assets:QaX USD,QA.B,TRUEX",
          '2026-08-30 note Assets:QaX "QAB. and QAB-"',
          "",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});

describe("what stock drops after a currency's bad last character", () => {
  const NEGATIVE =
    "main.bean:3 NEGATIVE_PRICE Negative prices are not allowed: -1.10 USD (see http://furius.ca/beancount/doc/bug-negative-prices for workaround)";

  it.each([
    ["1 QAB-", minusError(4, AFTER_UNITS, "QAB-")],
    ["1 QAB.", invalid(4, ".")],
  ])(
    "keeps a posting error above the bad line and nothing below it: %s",
    (bad, reported) => {
      const text = [
        '2026-08-30 * "qa"',
        '  ab: "ab"',
        "  Assets:Cash  10 EUR @ -1.10 USD",
        `  Assets:QaCur  ${bad}`,
        "  Assets:Cash  10 EUR @ -1.10 USD",
        "  Assets:QaCur  1 QAB-",
        '  ab: "ab"',
        "",
      ].join("\n");
      expect(check(text)).toEqual([NEGATIVE, reported]);
    },
  );

  it("reports an invalid token after the minus's syntax error, and no syntax error after an invalid token", () => {
    expect(check(posting("1 QAB-\n  Assets:QaCur  -1 QAB."))).toEqual([
      minusError(2, AFTER_UNITS, "QAB-"),
      invalid(3, "."),
    ]);
    expect(check(posting("1 QAB.\n  Assets:QaCur  -1 QAB-"))).toEqual([
      invalid(2, "."),
    ]);
    expect(check("2026-08-30 open Assets:Stock QAB. STRICT\n")).toEqual([
      invalid(1, "."),
    ]);
    expect(check("2026-08-30 open Assets:Stock QAB- STRICT\n")).toEqual([
      minusError(1, AT_EOL, "QAB-"),
    ]);
    expect(check("2026-08-30 open Assets:Stock: QAB-\n")).toEqual([
      colonError(1, EOL, "Assets:Stock:"),
    ]);
    // The custom amount's error is on the next line, but after the colon.
    expect(check('2026-08-30 custom "qa" Assets:Cash: 1 QAB-\n')).toEqual([
      colonError(1, null, "Assets:Cash:"),
    ]);
  });

  it("does not count a dropped commodity directive as a duplicate", () => {
    expect(
      check(
        [
          "2026-08-30 commodity QAB",
          "2026-08-31 commodity QAB-",
          "2026-09-01 commodity QAB.",
          "2026-09-02 commodity QAB",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      minusError(2, AT_EOL, "QAB-"),
      invalid(3, "."),
      "main.bean:4 DUPLICATE_COMMODITY Duplicate commodity directives for 'QAB'",
    ]);
  });

  it("stays quiet about a flagless header straight after, as stock's parser does", () => {
    expect(check('2026-08-30 commodity QAB-\n2026-09-02 "x"\n')).toEqual([
      minusError(1, AT_EOL, "QAB-"),
    ]);
    expect(
      check(
        '2026-08-30 custom "qa" 1 QAB-\n2026-09-02 "x"\n\n2026-09-03 custom "qa" 1 QAB-\n\n2026-09-04 "y"\n',
      ),
    ).toEqual([
      minusError(2, CUSTOM, "QAB-", "EOL"),
      minusError(5, CUSTOM, "QAB-", "EOL"),
      FLAGLESS(6),
    ]);
  });
});

/**
 * w31-routine/157: three more spellings stock 3.2.3 refuses and the engine loads
 * clean. A keyword where a currency goes is `unexpected BOOL` (`NONE`), a lone
 * capital before anything but whitespace is an invalid token, and a token
 * after a line's last field is `unexpected <TOKEN>`. Every expectation below
 * is what stock's parser prints for the same text, at the same line; the
 * syntax errors add what is wrong.
 */
const keywordError = (
  line: number,
  unexpected: string,
  expecting: string | null,
  written: string,
) =>
  `main.bean:${line} P0012 syntax error, unexpected ${unexpected}${expecting === null ? "" : `, expecting ${expecting}`}: "${written}" is not a currency; TRUE, FALSE and NULL are keywords`;
const LIST_ITEM = "CAPITAL or CURRENCY";
const TAG_LINK = "end of file or EOL or TAG or LINK";
const strayError = (
  line: number,
  unexpected: string,
  expecting: string | null,
  ends: string,
) =>
  `main.bean:${line} P0012 syntax error, unexpected ${unexpected}${expecting === null ? "" : `, expecting ${expecting}`}: ${ends}`;
const ENDS = {
  close: "nothing may follow a close directive's account",
  commodity: "nothing may follow a commodity directive's currency",
  pad: "nothing may follow a pad directive's two accounts",
  event: "nothing may follow an event directive's type and description",
  query: "nothing may follow a query directive's name and query",
  note: "only tags and links may follow a note directive's comment",
  document: "only tags and links may follow a document directive's path",
  price: "nothing may follow a price directive's amount",
  balance: "nothing may follow a balance directive's amount",
  open: "nothing may follow an open directive's currencies and booking method",
  custom:
    "a custom directive's values are strings, dates, bools, accounts and amounts",
  value: "nothing may follow a metadata value",
  posting: "nothing may follow a posting's amount, cost and price",
};
const OPERAND = "PLUS or MINUS or LPAREN or NUMBER";
const OPERAND_HINT = "an operator, or the start of an amount, needs a number";
/** `value` as a metadata value on a commodity, on line 2. */
const keyValue = (value: string) =>
  `2026-08-30 commodity QAZ\n  ref: ${value}\n`;

describe("a keyword where a currency goes", () => {
  it.each([
    [posting("1 TRUE-"), keywordError(2, "BOOL", AFTER_UNITS, "TRUE-")],
    [posting("1 FALSE-"), keywordError(2, "BOOL", AFTER_UNITS, "FALSE-")],
    [posting("1 NULL-"), keywordError(2, "NONE", AFTER_UNITS, "NULL-")],
    // The engine drops a bare keyword after a posting's number.
    [posting("1 TRUE"), keywordError(2, "BOOL", AFTER_UNITS, "TRUE")],
    [posting("1 TRUE ; c"), keywordError(2, "BOOL", AFTER_UNITS, "TRUE")],
    // Where a posting's units go.
    [posting("TRUE-"), keywordError(2, "BOOL", AFTER_UNITS, "TRUE-")],
    [posting("1 HOO {1 TRUE-}"), keywordError(2, "BOOL", COST, "TRUE-")],
    [
      posting("1 HOO {{1 NULL-}}"),
      keywordError(2, "NONE", TOTAL_COST, "NULL-"),
    ],
    [posting("1 HOO @ 1 TRUE-"), keywordError(2, "BOOL", AT_EOL, "TRUE-")],
    [
      "2026-08-30 open Assets:QaX TRUE\n",
      keywordError(1, "BOOL", AT_EOL, "TRUE"),
    ],
    [
      "2026-08-30 open Assets:QaX USD,NULL\n",
      keywordError(1, "NONE", LIST_ITEM, "NULL"),
    ],
    [
      "2026-08-30 commodity TRUE-\n",
      keywordError(1, "BOOL", LIST_ITEM, "TRUE-"),
    ],
    [
      "2026-08-30 price TRUE- 1.00 USD\n",
      keywordError(1, "BOOL", LIST_ITEM, "TRUE-"),
    ],
    [
      "2026-08-30 price USD 1.00 FALSE-\n",
      keywordError(1, "BOOL", null, "FALSE-"),
    ],
    [
      "2026-08-30 balance Assets:QaCur 0 TRUE-\n",
      keywordError(1, "BOOL", null, "TRUE-"),
    ],
    [keyValue("1 TRUE-"), keywordError(2, "BOOL", AT_EOL, "TRUE-")],
    [keyValue("1 TRUE"), keywordError(2, "BOOL", AT_EOL, "TRUE")],
    [keyValue("1 NULL"), keywordError(2, "NONE", AT_EOL, "NULL")],
    ['2026-08-30 custom "qa" 1 NULL\n', keywordError(1, "NONE", null, "NULL")],
  ])("is stock's syntax error at the keyword: %j", (text, expected) => {
    expect(check(text)).toEqual([expected]);
  });

  it("reports the keyword's column", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": keyValue("1 TRUE-") },
      "main.bean",
    );
    expect(found?.column).toBe("  ref: 1 ".length + 1);
  });

  it("reports an invalid token after the keyword too, as stock does", () => {
    expect(check("2026-08-30 commodity TRUE.\n")).toEqual([
      keywordError(1, "BOOL", LIST_ITEM, "TRUE."),
      invalid(1, "."),
    ]);
    expect(check(posting("(1+2) FALSE."))).toEqual([
      keywordError(2, "BOOL", AFTER_UNITS, "FALSE."),
      invalid(2, "."),
    ]);
  });

  it.each([
    // A bool is a metadata or custom value of its own.
    keyValue("TRUE"),
    '2026-08-30 custom "qa" 1 TRUE\n',
    // Currencies and accounts that start with a keyword.
    "2026-08-30 open Assets:QaX TRUEX,NULLA\n",
    posting("1 TRUE-1"),
    "2026-08-30 commodity TRUE1\n",
  ])("leaves alone what is not a keyword where a currency goes: %j", (text) => {
    expect(check(text)).toEqual([]);
  });

  // The engine refuses a bare keyword where it reads no currency, and its
  // error stands; it reads past one with a currency after it (w31-routine/290).
  it.each<[string, string]>([
    ["2026-08-30 commodity TRUE\n", keywordError(1, "BOOL", LIST_ITEM, "TRUE")],
    [
      "2026-08-30 balance Assets:QaCur 0 NULL\n",
      keywordError(1, "NONE", null, "NULL"),
    ],
  ])(
    "leaves a bare keyword to the engine where it refuses the line: %j",
    (text, expected) => {
      expect(checkRefused(text, 1)).toEqual(check(text));
      expect(check(text)).toEqual([expected]);
    },
  );
});

describe("a lone capital before anything but whitespace", () => {
  it.each([
    [posting("1 HOO {1 X}"), invalid(2, "X}")],
    [posting("1 HOO {1 X, 2026-01-01}"), invalid(2, "X,")],
    [posting("1 HOO {{1 Y}}"), invalid(2, "Y}}")],
    ["2026-08-30 open Assets:QaX X,USD\n", invalid(1, "X,USD")],
    ["2026-08-30 open Assets:QaX X, Y\n", invalid(1, "X,")],
    [posting("1 X;note"), invalid(2, "X;note")],
    [posting("1 X@ 2 USD"), invalid(2, "X@")],
    ["2026-08-30 open Assets:QaX X:\n", invalid(1, "X:")],
    [keyValue("X)"), invalid(2, "X)")],
    // A file that ends with no line break, and a CRLF line's `\r`.
    ["2026-08-30 balance Assets:QaCur 0 X", invalid(1, "X")],
    [
      '2026-08-30 * "qa"\r\n  Assets:QaCur  1 X\r\n  Equity:Open\r\n',
      invalid(2, "X"),
    ],
  ])("is stock's invalid token: %j", (text, expected) => {
    expect(check(text)).toEqual([expected]);
  });

  it("reports the capital's column", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": posting("1 HOO {1 X}") },
      "main.bean",
    );
    expect(found?.column).toBe("  Assets:QaCur  1 HOO {1 ".length + 1);
  });

  it("leaves every capital stock reads as a token alone", () => {
    expect(
      check(
        [
          '2026-08-30 P "X}" #X ^X',
          "  Assets:QaCur  1 X ; X}",
          "  Assets:QaCur  1 HOO {1 /X}",
          "  Equity:Open",
          "* X} an org-mode heading Beancount skips",
          "2026-08-30 open X:Cash",
          "2026-08-30 open Assets:QaX X ",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});

describe("a token after a line's last field", () => {
  it.each([
    // The constructs that w31-routine/157 names: a currency after a close or an
    // event, and a minus apart from a posting's units.
    [
      "2026-08-30 close Assets:Cash USD\n",
      strayError(1, "CURRENCY", AT_EOL, ENDS.close),
    ],
    [
      '2026-08-30 event "location" "home" USD\n',
      strayError(1, "CURRENCY", AT_EOL, ENDS.event),
    ],
    [posting("1 QAB - "), strayError(2, "MINUS", AFTER_UNITS, ENDS.posting)],
    [posting("1 QAB -"), strayError(2, "MINUS", AFTER_UNITS, ENDS.posting)],
    // Each kind of token, as stock's lexer names it.
    [
      "2026-08-30 close Assets:Cash 1\n",
      strayError(1, "NUMBER", AT_EOL, ENDS.close),
    ],
    [
      '2026-08-30 close Assets:Cash "x"\n',
      strayError(1, "STRING", AT_EOL, ENDS.close),
    ],
    [
      "2026-08-30 close Assets:Cash Assets:Other\n",
      strayError(1, "ACCOUNT", AT_EOL, ENDS.close),
    ],
    [
      "2026-08-30 close Assets:Cash 2026-01-01\n",
      strayError(1, "DATE", AT_EOL, ENDS.close),
    ],
    [
      "2026-08-30 close Assets:Cash TRUE\n",
      strayError(1, "BOOL", AT_EOL, ENDS.close),
    ],
    [
      "2026-08-30 close Assets:Cash X\n",
      strayError(1, "CAPITAL", AT_EOL, ENDS.close),
    ],
    [
      "2026-08-30 close Assets:Cash -\n",
      strayError(1, "MINUS", AT_EOL, ENDS.close),
    ],
    [
      "2026-08-30 close Assets:Cash,\n",
      strayError(1, "COMMA", AT_EOL, ENDS.close),
    ],
    [
      "2026-08-30 close Assets:Cash ab:\n",
      strayError(1, "KEY", AT_EOL, ENDS.close),
    ],
    [
      "2026-08-30 close Assets:Cash txn\n",
      strayError(1, "TXN", AT_EOL, ENDS.close),
    ],
    [
      "2026-08-30 close Assets:Cash USD\r\n",
      strayError(1, "CURRENCY", AT_EOL, ENDS.close),
    ],
    // Each directive.
    [
      "2026-08-30 commodity QAB USD\n",
      strayError(1, "CURRENCY", AT_EOL, ENDS.commodity),
    ],
    [
      "2026-08-30 commodity QAB,\n",
      strayError(1, "COMMA", AT_EOL, ENDS.commodity),
    ],
    [
      "2026-08-30 pad Assets:A Assets:B Assets:C\n",
      strayError(1, "ACCOUNT", AT_EOL, ENDS.pad),
    ],
    [
      '2026-08-30 event "a" "b"USD\n',
      strayError(1, "CURRENCY", AT_EOL, ENDS.event),
    ],
    [
      '2026-08-30 query "q" "SELECT 1" 1\n',
      strayError(1, "NUMBER", AT_EOL, ENDS.query),
    ],
    [
      '2026-08-30 note Assets:A "x" #t ^l USD\n',
      strayError(1, "CURRENCY", TAG_LINK, ENDS.note),
    ],
    [
      '2026-08-30 document Assets:A "x.pdf" -\n',
      strayError(1, "MINUS", TAG_LINK, ENDS.document),
    ],
    [
      "2026-08-30 price QAB 1 USD -\n",
      strayError(1, "MINUS", AT_EOL, ENDS.price),
    ],
    [
      "2026-08-30 price QAB (1+2) USD ,\n",
      strayError(1, "COMMA", AT_EOL, ENDS.price),
    ],
    [
      "2026-08-30 balance Assets:A 1 USD |\n",
      strayError(1, "PIPE", AT_EOL, ENDS.balance),
    ],
    [
      "2026-08-30 balance Assets:A 1 ~ 0.01 USD *\n",
      strayError(1, "ASTERISK", AT_EOL, ENDS.balance),
    ],
    [
      "2026-08-30 open Assets:A USD EUR\n",
      strayError(1, "CURRENCY", AT_EOL, ENDS.open),
    ],
    [
      '2026-08-30 open Assets:A USD "STRICT" "x"\n',
      strayError(1, "STRING", AT_EOL, ENDS.open),
    ],
    [
      '2026-08-30 open Assets:A USD "FIFO" ,\n',
      strayError(1, "COMMA", AT_EOL, ENDS.open),
    ],
    [
      '2026-08-30 custom "qa" 1 QAB ,\n',
      strayError(1, "COMMA", null, ENDS.custom),
    ],
    [
      '2026-08-30 custom "qa" "s" 1 USD /\n',
      strayError(1, "SLASH", null, ENDS.custom),
    ],
    // A metadata value, a value of none, and one written against its colon.
    [keyValue('"x" ,'), strayError(2, "COMMA", AT_EOL, ENDS.value)],
    [keyValue("1 USD -"), strayError(2, "MINUS", AT_EOL, ENDS.value)],
    [keyValue("TRUE 1"), strayError(2, "NUMBER", AT_EOL, ENDS.value)],
    [keyValue("1 1"), strayError(2, "NUMBER", AT_EOL, ENDS.value)],
    [keyValue(","), strayError(2, "COMMA", AT_EOL, ENDS.value)],
    [
      "2026-08-30 commodity QAZ\n  ref:~\n",
      strayError(2, "TILDE", AT_EOL, ENDS.value),
    ],
    // A posting's amount, cost or price, and a posting with no amount.
    [
      posting("1 QAB {1 USD} ,"),
      strayError(2, "COMMA", AFTER_UNITS, ENDS.posting),
    ],
    [posting("1 QAB @ 1 USD ~"), strayError(2, "TILDE", AT_EOL, ENDS.posting)],
    [posting("1 QAB @@ 2 USD !"), strayError(2, "FLAG", AT_EOL, ENDS.posting)],
    [posting("1 QAB #tag"), strayError(2, "TAG", AFTER_UNITS, ENDS.posting)],
    [posting("1 QAB {1 USD}}"), strayError(2, "RCURLCURL", COST, ENDS.posting)],
    [
      posting("1 QAB {{1 USD}"),
      strayError(2, "RCURL", TOTAL_COST, ENDS.posting),
    ],
    [
      '2026-08-30 * "qa"\n  Assets:QaCur  1 QAB\n  Equity:Open ~\n',
      strayError(3, "TILDE", AFTER_UNITS, ENDS.posting),
    ],
  ])("is stock's syntax error at the token: %j", (text, expected) => {
    expect(check(text)).toEqual([expected]);
  });

  it("reports the token's column", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": "2026-08-30 close Assets:Cash USD\n" },
      "main.bean",
    );
    expect(found?.column).toBe("2026-08-30 close Assets:Cash ".length + 1);
    const [onPosting] = stockSyntaxErrors(
      { "main.bean": posting("1 QAB - ") },
      "main.bean",
    );
    expect(onPosting?.column).toBe("  Assets:QaCur  1 QAB ".length + 1);
  });

  it.each([
    // What stock reads as the line's fields.
    "2026-08-30 close Assets:A ; USD",
    '2026-08-30 note Assets:A "x" #t ^l',
    '2026-08-30 open Assets:A USD, EUR "STRICT"',
    "2026-08-30 balance Assets:A 1 ~ 0.01 USD",
    "2026-08-30 price QAB -1 USD",
    '2026-08-30 custom "qa" "s" 1 USD 2026-01-01 TRUE Assets:A 2 (3)',
    '2026-08-30 custom "qa" 1,000.00 USD "s"',
    keyValue("1"),
    keyValue("1,000.00 USD"),
    posting("1 QAB @"),
    posting("1 QAB {}"),
    // A string that goes on past the line, which stock places where it ends.
    '2026-08-30 event "a" "multi\nline"',
    '2026-08-30 note Assets:A "x\n  USD"',
    // The engine refuses these itself: a tag on a close, a number, a
    // currency or a signed number after a posting's amount, a tolerance
    // after a balance's currency, which the tolerance scan reports.
    "2026-08-30 close Assets:A #tag",
    posting("1 QAB - 1"),
    posting("1 QAB USD"),
    posting("1 QAB 2"),
  ])("leaves alone what is no token after a line's last field: %j", (text) => {
    expect(check(`${text}\n`)).toEqual([]);
  });

  it("reports one error per directive, and nothing stock drops after it", () => {
    expect(check("2026-08-30 close Assets:A USD EUR\n")).toEqual([
      strayError(1, "CURRENCY", AT_EOL, ENDS.close),
    ]);
    expect(check(posting("1 QAB -\n  Assets:QaCur  -1 QAB ,"))).toEqual([
      strayError(2, "MINUS", AFTER_UNITS, ENDS.posting),
    ]);
    // A posting's price error above the bad line is kept, as stock keeps it.
    expect(
      check(
        [
          '2026-08-30 * "qa"',
          "  Assets:Cash  10 EUR @ -1.10 USD",
          "  Assets:QaCur  1 QAB ,",
          "  Assets:Cash  10 EUR @ -1.10 USD",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      "main.bean:2 NEGATIVE_PRICE Negative prices are not allowed: -1.10 USD (see http://furius.ca/beancount/doc/bug-negative-prices for workaround)",
      strayError(3, "COMMA", AFTER_UNITS, ENDS.posting),
    ]);
    // A dropped commodity directive is no duplicate.
    expect(
      check("2026-08-30 commodity QAB USD\n2026-08-31 commodity QAB\n"),
    ).toEqual([strayError(1, "CURRENCY", AT_EOL, ENDS.commodity)]);
    expect(check('2026-08-30 close Assets:A USD\n2026-09-02 "x"\n')).toEqual([
      strayError(1, "CURRENCY", AT_EOL, ENDS.close),
    ]);
  });

  it.each([
    // A token the engine refuses itself (`2`), a cost the line never closes
    // and an invalid token (`^`) each end what stock reads of the
    // transaction, so nothing below is reported.
    '2026-08-30 * "qa"\n  Assets:QaCur  1 QAB 2\n  Assets:Cash  10 EUR @ -1.10 USD\n',
    '2026-08-30 * "qa"\n  Assets:QaCur  1 QAB {1 USD\n  Assets:Cash  10 EUR @ -1.10 USD\n',
    '2026-08-30 * "qa"\n  ref: 1^\n  Assets:QaCur  1 QAB -\n',
  ])(
    "stops at the first error stock meets, even one it does not report: %j",
    (text) => {
      expect(check(text)).toEqual([]);
    },
  );

  it.each<[string, number]>([
    ['2026-08-30 * "qa"\n  ref: 1 +\n  Assets:QaCur  1 QAB -\n', 3],
    ['2026-08-30 custom "qa" 1 QAB +\n  ref: 1 QAB -\n', 2],
  ])(
    "reports an operator that ends the line on the next line, and nothing below it (w31-routine/243): %j",
    (text, line) => {
      expect(check(text)).toEqual([
        strayError(line, "EOL", OPERAND, OPERAND_HINT),
      ]);
    },
  );
});

// w31-routine/305: stock's grammar ends a metadata line at its value, so a tag after
// it (`invoice: "INV-1" #reimbursable`) is `syntax error, unexpected TAG`, and
// stock drops the directive the line belongs to. rustledger 0.24.0 reads the
// tag clean and keeps the directive. The scan dropped the directive but left
// the error to the engine, as it does a tag after a `close`, so a failing
// balance under such a line was gone without a word. Every expectation is
// stock 3.2.3's `bean-check` on the same line.
describe("a tag after a metadata value", () => {
  const TAG_AFTER_VALUE = strayError(2, "TAG", AT_EOL, ENDS.value);
  /**
   * `line` in each kind of directive, on line 2 but for a posting's (line 3),
   * with the lines of the block it drops.
   */
  const holders: Array<[string, (line: string) => string, number]> = [
    [
      "a transaction",
      (line) =>
        `2026-08-30 * "qa"\n  ${line}\n  Assets:QaCur  1 QAB\n  Equity:Open\n`,
      4,
    ],
    [
      "a posting",
      (line) =>
        `2026-08-30 * "qa"\n  Assets:QaCur  1 QAB\n    ${line}\n  Equity:Open\n`,
      4,
    ],
    [
      "a balance",
      (line) => `2026-08-30 balance Assets:Cash 999.00 USD\n  ${line}\n`,
      2,
    ],
    ["an open", (line) => `2026-08-30 open Expenses:Food\n  ${line}\n`, 2],
    [
      "a note",
      (line) => `2026-08-30 note Assets:Cash "called"\n  ${line}\n`,
      2,
    ],
    ["a price", (line) => `2026-08-30 price QAB 1.00 USD\n  ${line}\n`, 2],
    ["an event", (line) => `2026-08-30 event "a" "b"\n  ${line}\n`, 2],
    ["a custom", (line) => `2026-08-30 custom "a" "b"\n  ${line}\n`, 2],
    ["a commodity", (line) => `2026-08-30 commodity QAZ\n  ${line}\n`, 2],
  ];
  const values = [
    '"INV-1"',
    "12",
    "1 + 2",
    "5 USD",
    "2 * 3 USD",
    "2026-01-01",
    "Assets:Cash",
    "USD",
    "TRUE",
    "NULL",
    "#a",
  ];
  const cases = holders.flatMap(([holder, text, lines]) =>
    [...values.map((value) => `ref: ${value} #t`), 'ref: "x"#t'].map(
      (line) => [holder, line, text(line), lines] as const,
    ),
  );

  it.each(cases)(
    "is stock's syntax error at the tag, and drops the directive: %s, %j",
    (_holder, line, text, lines) => {
      const files = { "main.bean": text };
      const found = stockSyntaxErrors(files, "main.bean");
      const at = text.split("\n").findIndex((l) => l.includes("ref:"));
      expect(
        found.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
      ).toEqual([strayError(at + 1, "TAG", AT_EOL, ENDS.value)]);
      // At the tag's column.
      const indent = text.split("\n")[at]!.indexOf("ref:");
      expect(found[0]?.column).toBe(indent + line.lastIndexOf("#t") + 1);
      expect([...directivesStockDrops(files, "main.bean")]).toEqual([
        ["main.bean", [[0, lines]]],
      ]);
    },
  );

  it("reports the note's repros at stock's lines", () => {
    const opens = [
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Expenses:Food",
    ];
    const shop = [
      '2026-02-01 * "Shop" "Food"',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash   -5.00 USD",
    ];
    expect(
      check(
        [
          ...opens,
          ...shop,
          "2026-02-28 balance Assets:Cash 999.00 USD",
          '  statement: "2026-02" #reconciled',
          "",
        ].join("\n"),
      ),
    ).toEqual([strayError(7, "TAG", AT_EOL, ENDS.value)]);
    const files = {
      "main.bean": [
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Expenses:Food",
        '  category: "groceries" #household',
        ...shop,
        "",
      ].join("\n"),
    };
    expect(check(files["main.bean"])).toEqual([
      strayError(3, "TAG", AT_EOL, ENDS.value),
    ]);
    // The `open` is dropped, so the posting to its account is the engine's
    // unknown account, as stock's is.
    expect([...directivesStockDrops(files, "main.bean")]).toEqual([
      ["main.bean", [[1, 3]]],
    ]);
  });

  it.each([
    // A tag is a metadata value of its own.
    "ref: #t",
    "ref: #t ; #u",
    // A tag in a comment after the value.
    'ref: "x" ;#t',
    'ref: "x" ; #t',
  ])("leaves what stock reads clean alone: %j", (line) => {
    const files = { "main.bean": holders[0]![1](line) };
    expect(check(files["main.bean"])).toEqual([]);
    expect(directivesStockDrops(files, "main.bean").size).toBe(0);
  });

  it("leaves a link after a value to the engine, which refuses it itself", () => {
    const text = holders[0]![1]('ref: "x" ^l');
    expect(checkRefused(text, 2)).toEqual([]);
    expect(check(text)).toEqual([]);
    // Stock drops the transaction all the same.
    expect([
      ...directivesStockDrops({ "main.bean": text }, "main.bean"),
    ]).toEqual([["main.bean", [[0, 4]]]]);
  });

  it("reports a lone # after a value as stock's HASH, as before", () => {
    expect(check(holders[0]![1]('ref: "x" # t'))).toEqual([
      strayError(2, "HASH", AT_EOL, ENDS.value),
    ]);
  });

  it.each<[string, string]>([
    [holders[0]![1]('ref: "x" #t ^l'), TAG_AFTER_VALUE],
    // Any token after a line's last field (w31-routine/157).
    [
      holders[0]![1]('ref: "x" , ^l'),
      strayError(2, "COMMA", AT_EOL, ENDS.value),
    ],
    [
      "2026-08-30 commodity QAZ\n2026-08-30 close Assets:Cash USD ^l\n",
      strayError(2, "CURRENCY", AT_EOL, ENDS.close),
    ],
  ])(
    "reports only the token where a link the engine refuses follows it: %j",
    (text, expected) => {
      // Stock stops at the token; the engine's error on the link gives way.
      const found = stockSyntaxErrors({ "main.bean": text }, "main.bean", [
        engineRefusal(2),
      ]);
      expect(
        found.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
      ).toEqual([expected]);
      expect(found.every(restatesEngineParseError)).toBe(true);
    },
  );

  it("still leaves a tag after a directive's fields to the engine", () => {
    for (const header of [
      "2026-08-30 close Assets:Cash #t",
      "2026-08-30 balance Assets:Cash 0 USD #t",
      '2026-08-30 custom "a" "b" #t',
    ]) {
      expect(checkRefused(`${header}\n`, 1)).toEqual([]);
    }
  });
});

// w31-routine/288: stock's grammar takes a `custom` directive's values as strings,
// dates, bools, accounts and amounts. `NULL` is its lexer's `NONE`, which only
// a metadata value may be, so stock refuses one anywhere among the values and
// drops the directive. rustledger 0.24.0 reads it as no value at all and
// raises nothing, so the error is this scan's. Each expectation is stock
// 3.2.3's `bean-check` on the same line.
describe("a NULL among a custom directive's values", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "",
  ];
  const ledger = (...lines: string[]) => [...OPENS, ...lines, ""].join("\n");

  it.each([
    // The note's rows.
    '2026-02-01 custom "x" NULL',
    '2026-02-01 custom "x" "a" NULL "b"',
    '2026-02-01 custom "x" 2026-03-01 NULL',
    '2026-02-01 custom "x" 5 USD NULL',
    '2026-02-01 custom "budget" Expenses:Food "monthly" NULL',
    // After an account or a bool, before an amount, after an expression
    // (w31-routine/267), after an escaped string (w31-routine/262), and before a comment.
    '2026-02-01 custom "x" Assets:Cash NULL',
    '2026-02-01 custom "x" TRUE NULL',
    '2026-02-01 custom "x" NULL 5 USD',
    '2026-02-01 custom "x" 40 + 10 USD NULL',
    '2026-02-01 custom "x" "say \\"hi\\"" NULL',
    '2026-02-01 custom "x" "a"\tNULL ; c',
  ])(
    "is stock's syntax error at the NULL, and drops the directive: %j",
    (line) => {
      const files = { "main.bean": ledger(line) };
      const found = stockSyntaxErrors(files, "main.bean");
      expect(
        found.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
      ).toEqual([strayError(4, "NONE", null, ENDS.custom)]);
      expect(found[0]?.column).toBe(line.indexOf("NULL") + 1);
      expect([...directivesStockDrops(files, "main.bean")]).toEqual([
        ["main.bean", [[3, 4]]],
      ]);
    },
  );

  it("reports each line of the note's repro, and the directive after them", () => {
    expect(
      check(
        ledger(
          '2026-02-01 custom "x" NULL',
          '2026-02-01 custom "x" "a" NULL "b"',
          '2026-02-01 custom "x" 2026-03-01 NULL',
          '2026-02-01 custom "x" 5 USD NULL',
          '2026-02-01 custom "budget" Expenses:Food "monthly" NULL',
          '2026-02-02 custom "x" "ok"',
          "  key: NULL",
        ),
      ),
    ).toEqual(
      [4, 5, 6, 7, 8].map((line) =>
        strayError(line, "NONE", null, ENDS.custom),
      ),
    );
  });

  it("is a keyword where the currency goes right after a number, as before (w31-routine/157)", () => {
    expect(check(ledger('2026-02-01 custom "x" 5 NULL'))).toEqual([
      keywordError(4, "NONE", null, "NULL"),
    ]);
  });

  it.each([
    // A metadata value may be NULL, on a custom directive too.
    ['2026-02-01 custom "x" "ok"', "  key: NULL"],
    ['2026-02-01 custom "x" "ok" TRUE 5 USD'],
    // The keyword as a string, or in a comment.
    ['2026-02-01 custom "x" "NULL" "ok"'],
    ['2026-02-01 custom "x" "ok" ; NULL'],
    // The engine refuses a bare currency or capital itself, one that starts
    // like the keyword too.
    ['2026-02-01 custom "x" USD'],
    ['2026-02-01 custom "x" "a" X'],
    ['2026-02-01 custom "x" "a" NULLX'],
  ])("leaves alone what stock reads or the engine refuses: %j", (...lines) => {
    expect(check(ledger(...lines))).toEqual([]);
  });
});

// w31-routine/184: stock's grammar ends an `option` at its value, so text after it is
// a syntax error and the option is not applied. `parseableFiles` blanks the
// line, so these are the only errors for it. Each expectation is stock
// 3.2.3's loader on the same files.
describe("text after an option's value", () => {
  const OPTION_ENDS =
    "expecting end of file or EOL: nothing may follow an option's name and value, so the option is not applied";
  const at = (line: number, unexpected: string, file = "main.bean") =>
    `${file}:${line} P0012 syntax error, unexpected ${unexpected}, ${OPTION_ENDS}`;
  const invalid = (line: number, token: string, file = "main.bean") =>
    `${file}:${line} P0012 Invalid token: '${token}'`;

  it("reports each line of the entry file and an included one", () => {
    expect(
      check(
        [
          'option "title" "T"',
          'option "operating_currency" "CHF" "USD"',
          'option "title" "B" extra more',
          'option "title" "C" QAB.',
          'include "b.bean"',
          'option "title" "D" 1,00',
          "2026-01-01 open Assets:Cash",
          'option "title" "E" X',
          // Straight after the failed option, stock drops this unreported.
          '2026-01-02 "flagless"',
          "  Assets:Cash 1 USD",
          "  Assets:Cash -1 USD",
          "",
        ].join("\n"),
        {
          "b.bean": [
            'option "operating_currency" "EUR" ; fine',
            // Before a CRLF's `\r`, a lone capital is an invalid token.
            'option "operating_currency" "JPY" X',
            '  option "title" "F" #tag',
            "",
          ].join("\r\n"),
        },
      ),
    ).toEqual([
      at(2, "STRING"),
      invalid(3, "extra"),
      invalid(3, "more"),
      at(4, "CURRENCY"),
      invalid(4, "."),
      "main.bean:6 P0012 ValueError: Invalid number format: '1,00'",
      at(8, "CAPITAL"),
      invalid(2, "X", "b.bean"),
      at(3, "TAG", "b.bean"),
    ]);
  });

  it("reports the token stock's grammar meets, then only invalid ones", () => {
    expect(
      check(
        [
          'option "title" "A" extra "Y"',
          'option "title" "B" "Y" extra',
          'option "title" "C"extra',
          'option"title""D""Y"',
          'option "title" "E" "Y" ; c',
          'option "title" "G" Assets:Cash',
          'option "title" "H" {',
          "",
        ].join("\n"),
      ),
    ).toEqual([
      invalid(1, "extra"),
      at(2, "STRING"),
      invalid(2, "extra"),
      invalid(3, "extra"),
      at(4, "STRING"),
      at(5, "STRING"),
      at(6, "ACCOUNT"),
      at(7, "LCURL"),
    ]);
  });

  it("columns the first token after the value", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": 'option "title" "T"  "Y"\n' },
      "main.bean",
    );
    expect(found?.column).toBe(21);
  });

  it("leaves an option that ends at its value, a comment or a string alone", () => {
    expect(
      check(
        [
          'option "title" "T"',
          'option "title" "T"  ; "extra',
          '; option "title" "T" extra',
          '2026-01-01 note Assets:Cash "first line',
          'option "title" "T" extra',
          'last line"',
          "",
        ].join("\n"),
      ),
      // The string closes at `option "`, as stock's lexer reads it, so the
      // option line is no option; `title"` and `line"` are its invalid tokens
      // (w31-routine/266), and so are `extra` and `last`, as `bean-check` says.
    ).toEqual([
      invalid(5, 'title"'),
      invalid(5, "extra"),
      invalid(6, "last"),
      invalid(6, 'line"'),
    ]);
  });

  it("is checked in no file the entry point does not load", () => {
    expect(
      check('option "title" "T"\n', {
        "loose.bean": 'option "title" "T" extra\n',
      }),
    ).toEqual([]);
  });
});

// w31-routine/240: stock's grammar takes an indented line only inside a dated
// directive's block; the engine skips an indented `;` comment or `*` org-mode
// line anywhere. Every row below is what stock 3.2.3 says for the same text.
describe("an indented comment no dated directive holds", () => {
  const INDENT = (line: number, file = "main.bean") =>
    `${file}:${line} P0012 syntax error, unexpected INDENT: an indented line continues the dated directive straight above it, and none is open here (a blank line, a column-0 comment or a non-dated line closes it); start this line at column 1`;
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Equity:Opening",
  ];
  const TRANSACTION = [
    '2026-01-02 * "x"',
    "  Assets:Cash  1 USD",
    "  Equity:Opening",
  ];
  const ledger = (...lines: string[]) =>
    [...OPENS, ...lines, ...TRANSACTION, ""].join("\n");

  it.each<[string, string, number]>([
    ["after a blank line", ledger("", "  ; reconcile later"), 4],
    ["after a whitespace-only line", ledger("   ", "  ; note"), 4],
    ["after a column-0 comment", ledger("; about it", "  ; note"), 4],
    ["after an org-mode heading", ledger("* Heading", "  ; note"), 4],
    ["indented with a tab", ledger("", "\t; note"), 4],
    ["indented with spaces and a tab", ledger("", " \t ; note"), 4],
    ["a bare `;`", ledger("", "  ;"), 4],
    ["with a quote inside", ledger("", '  ; a "quote'), 4],
    ["an indented org-mode line", ledger("", "  * Heading"), 4],
    ["an indented lone `*`", ledger("", "  *"), 4],
    ["on a file's first line", ["  ; first", ...OPENS, ""].join("\n"), 1],
    ["after a leading blank line", ["", "  ; first", ...OPENS].join("\n"), 2],
    [
      "at the end of a file with no line break",
      ledger("", "  ; last").trimEnd(),
      4,
    ],
  ])("is refused %s, at its line", (_label, text, line) => {
    expect(check(text)).toEqual([INDENT(line)]);
  });

  it("is refused after a column-0 comment straight under a directive or a posting", () => {
    expect(
      check(
        [
          "2026-01-01 open Assets:Cash USD",
          "; about the next one",
          "  ; note",
          "2026-01-01 open Equity:Opening",
          ...TRANSACTION,
          "* Section",
          "  ; note",
          "",
        ].join("\n"),
      ),
    ).toEqual([INDENT(3), INDENT(9)]);
  });

  it("is refused after a transaction's own indented comment and a blank line", () => {
    expect(
      check(
        [...OPENS, ...TRANSACTION, "  ; its own", "", "  ; stray", ""].join(
          "\n",
        ),
      ),
    ).toEqual([INDENT(8)]);
  });

  it.each([
    'option "title" "x"',
    'plugin "beancount.plugins.auto_accounts"',
    'include "other.bean"',
    "pushtag #trip",
    'pushmeta source: "bank"',
  ])("is refused straight under a non-dated line: %s", (directive) => {
    expect(check([directive, "  ; note", ...OPENS, ""].join("\n"))).toEqual([
      INDENT(2),
    ]);
  });

  it("is refused under an option whose string spans lines, after its last", () => {
    expect(
      check(['option "title" "a', 'b"', "  ; note", ...OPENS, ""].join("\n")),
    ).toEqual([INDENT(3)]);
  });

  it("reads a CRLF file's lines", () => {
    expect(
      check(
        [
          ...OPENS,
          "",
          "  ; note",
          ...TRANSACTION,
          "  \r",
          "  ; after",
          "",
        ].join("\r\n"),
      ),
    ).toEqual([INDENT(4), INDENT(9)]);
  });

  it("is checked in an included file, and columns column 1", () => {
    const found = stockSyntaxErrors(
      {
        "main.bean": `include "b.bean"\n${OPENS.join("\n")}\n`,
        "b.bean": "2026-01-03 price USD 1 EUR\n\n  ; stray\n",
        "loose.bean": "\n  ; never loaded\n",
      },
      "main.bean",
    );
    expect(found.map((e) => [e.file, e.line, e.column])).toEqual([
      ["b.bean", 3, 1],
    ]);
  });

  // Stock's parser reports nothing more after an error until it has shifted
  // three tokens: the stray line's end, then one per blank or comment line.
  it.each<[string, string[], number[]]>([
    ["three in a row", ["", "  ; one", "  ; two", "  ; three"], [4]],
    ["two with one blank line between", ["", "  ; one", "", "  ; two"], [4]],
    ["two with a comment line between", ["", "  ; one", "; c", "  ; two"], [4]],
    [
      "two with two blank lines between",
      ["", "  ; one", "", "", "  ; two"],
      [4, 7],
    ],
    [
      "two with a comment and a blank line between",
      ["", "  ; one", "; c", "", "  ; two"],
      [4, 7],
    ],
    [
      "a chain, each one blank line apart, then two",
      ["", "  ; 1", "", "  ; 2", "", "  ; 3", "", "", "  ; 4"],
      [4, 11],
    ],
    [
      "two with a directive between",
      ["", "  ; one", "2026-01-01 open Assets:B", "", "  ; two"],
      [4, 7],
    ],
    [
      "two with an option between",
      ["", "  ; one", 'option "title" "x"', "  ; two"],
      [4, 6],
    ],
    [
      "an org line, then two blank lines",
      ["", "  * one", "", "", "  ; two"],
      [4, 7],
    ],
  ])("reports %s as stock does", (_label, lines, at) => {
    expect(check(ledger(...lines))).toEqual(at.map((line) => INDENT(line)));
  });

  it("is quiet after a directive stock refused, unless two blank lines come between", () => {
    const after = (...lines: string[]) =>
      check(
        [
          ...OPENS,
          "2026-01-01 open Assets:Stock ABC STRICT",
          ...lines,
          "",
        ].join("\n"),
      );
    const BOOKING = `main.bean:3 ${BOOKING_ERROR}STRICT"`;
    expect(after("", "  ; note")).toEqual([BOOKING]);
    expect(after("", "", "  ; note")).toEqual([BOOKING, INDENT(6)]);
    expect(
      check(['option "title" "x" "y"', "  ; note", ""].join("\n")),
    ).toHaveLength(1);
  });

  // The scan models none of these itself: `open` with no account, which the
  // engine refuses (`parse error: unexpected input`), and a third string on
  // a header, which stock refuses after its parser has read it.
  const engineError = (line: number, message: string) => ({
    message,
    code: "P0012",
    phase: "parse" as const,
    hint: null,
    file: "main.bean",
    line,
    column: 1,
    end_line: null,
    end_column: null,
    severity: "error" as const,
  });

  it("is quiet after a directive the engine refused itself", () => {
    const text = [
      ...OPENS,
      "2026-01-02 open",
      "",
      "  ; one blank line below",
      "2026-01-02 open",
      "",
      "",
      "  ; two blank lines below",
      "",
    ].join("\n");
    const engine = [3, 6].map((line) =>
      engineError(line, "parse error: unexpected input"),
    );
    // Stock's own error on each `open` stands in for the engine's (w31-routine/290,
    // w6/m14), on the line after it, and its parser is quiet as before.
    expect(
      stockSyntaxErrors({ "main.bean": text }, "main.bean", engine).map(
        (e) => e.line,
      ),
    ).toEqual([4, 7, 9]);
    // So does it without the engine's word.
    const EOL = (line: number) =>
      `main.bean:${line} P0012 syntax error, unexpected EOL, expecting ACCOUNT: after "open" comes its account, then any currencies (2026-01-01 open Assets:Cash USD)`;
    expect(check(text)).toEqual([EOL(4), EOL(7), INDENT(9)]);
  });

  it("is reported after a header with too many strings, which stock's parser reads", () => {
    const text = ledger(
      '2026-01-02 * "x" "y" "z"',
      "  Assets:Cash  1 USD",
      "  Equity:Opening",
      "",
      "  ; one blank line below",
    );
    const engine = [
      engineError(
        3,
        "parse error: too many strings on transaction description: found 3, expected at most 2 (payee and narration)",
      ),
    ];
    expect(
      stockSyntaxErrors({ "main.bean": text }, "main.bean", engine).map(
        (e) => e.line,
      ),
    ).toEqual([7]);
  });

  it("drops a flagless header straight below one unheard, as stock's parser does", () => {
    expect(
      check(
        ledger("", "  ; note", '2026-01-02 "flagless"', "  Assets:Cash  1 USD"),
      ),
    ).toEqual([INDENT(4)]);
  });

  it.each<[string, string]>([
    [
      "straight under each dated directive's header, posting or metadata",
      [
        "2026-01-01 open Assets:Cash USD",
        "  ; ok",
        "2026-01-01 open Equity:Opening",
        '  note: "x"',
        "  ; ok",
        "2026-01-02 price USD 1 EUR",
        "  ; ok",
        "2026-01-02 balance Assets:Cash 0 USD",
        "  ; ok",
        '2026-01-02 custom "x" "y"',
        "  ; ok",
        '2026-01-02 query "q" "select 1"',
        "  ; ok",
        ...TRANSACTION,
        "  ; ok",
        "  * ok",
        "",
      ].join("\n"),
    ],
    ["a whitespace-only line alone", ledger("   ")],
    ["a column-0 comment or org-mode line", ledger("; note", "* Heading", "")],
    [
      "inside a multi-line string",
      ledger('2026-01-02 note Assets:Cash "first', "", "  ; inside", '"'),
    ],
    [
      "under a header whose string spans lines",
      ledger('2026-01-02 note Assets:Cash "a', 'b"', "  ; ok"),
    ],
    [
      "an indented line the engine refuses itself",
      ledger("", "  Assets:Cash 1 USD"),
    ],
  ])("leaves a comment alone %s", (_label, text) => {
    expect(check(text)).toEqual([]);
  });
});

/**
 * w31-routine/242: a cost rustledger 0.24.0 reads short. Stock 3.2.3 takes one number
 * in a cost's amount before its `#` or currency and one after the `#`, so a
 * thousands group written with a space is a syntax error, and so is a second
 * cost or one after the price; it drops the transaction. The engine kept the
 * first number, or the first cost. Each expectation is stock's error, line and
 * message, for the same text.
 */
describe("a cost the engine reads short", () => {
  const SPACED = (written: string) =>
    `"${written}" is not one number; a number has no spaces in it (1500.00 or 1,500.00)`;
  const ONE_COST = "a posting has one cost, written before its price";

  it.each<[string, string, string, string]>([
    ["{1 500.00 USD}", "NUMBER", COST, SPACED("1 500.00")],
    ["{1 234 567.89 USD}", "NUMBER", COST, SPACED("1 234")],
    ["{1 500 USD, 2026-01-01}", "NUMBER", COST, SPACED("1 500")],
    ['{2026-01-01, "a", 1 500 USD}', "NUMBER", COST, SPACED("1 500")],
    ["{*, 1 500 USD}", "NUMBER", COST, SPACED("1 500")],
    ["{1 USD, 2 3 USD}", "NUMBER", COST, SPACED("2 3")],
    ["{{3 000.00 USD}}", "NUMBER", TOTAL_COST, SPACED("3 000.00")],
    ["{{1 (5) USD}}", "LPAREN", TOTAL_COST, SPACED("1 (5)")],
    ["{1 500.00 # 9.95 USD}", "NUMBER", COST, SPACED("1 500.00")],
    ["{10 # 1 500 USD}", "NUMBER", LIST_ITEM, SPACED("1 500")],
    ["{# 1 500 USD}", "NUMBER", LIST_ITEM, SPACED("1 500")],
    ["{1 # 5 (6) USD}", "LPAREN", LIST_ITEM, SPACED("5 (6)")],
    ["{1 (5) USD}", "LPAREN", COST, SPACED("1 (5)")],
    ["{(1) 5 USD}", "NUMBER", COST, SPACED("(1) 5")],
    ["{1 500/4 USD}", "NUMBER", COST, SPACED("1 500/4")],
    ["{1 500}", "NUMBER", COST, SPACED("1 500")],
    ["{1 500USD}", "NUMBER", COST, SPACED("1 500")],
    ["{1 500 # 5 USD}", "NUMBER", COST, SPACED("1 500")],
    ["{1 500 USD} @ 1600 USD", "NUMBER", COST, SPACED("1 500")],
    // Stock's first error is the number, wherever the cost ends.
    ["{1 500 USD}}", "NUMBER", COST, SPACED("1 500")],
    ["{1 500 USD", "NUMBER", COST, SPACED("1 500")],
    ["{1 500 ; c}", "NUMBER", COST, SPACED("1 500")],
    ["{1 USD} {1500 USD}", "LCURL", AFTER_UNITS, ONE_COST],
    ["{1 USD}{2 USD}", "LCURL", AFTER_UNITS, ONE_COST],
    ["{10 USD} {{20 USD}}", "LCURLCURL", AFTER_UNITS, ONE_COST],
    ["{{10 USD}} {20 USD}", "LCURL", AFTER_UNITS, ONE_COST],
    ["{} {1 USD}", "LCURL", AFTER_UNITS, ONE_COST],
    ["{1 USD} {", "LCURL", AFTER_UNITS, ONE_COST],
    ["@ 2 USD {3 USD}", "LCURL", AT_EOL, ONE_COST],
    ["{1 USD} @ 2 USD {3 USD}", "LCURL", AT_EOL, ONE_COST],
    ["@@ 4 USD {{3 USD}}", "LCURLCURL", AT_EOL, ONE_COST],
  ])(
    "is stock's syntax error on the posting: 2 QAB %s",
    (cost, unexpected, expecting, ends) => {
      expect(check(posting(`2 QAB ${cost}`))).toEqual([
        strayError(2, unexpected, expecting, ends),
      ]);
    },
  );

  it("columns the token stock stops on", () => {
    const at = (cost: string) =>
      stockSyntaxErrors(
        { "main.bean": posting(`2 QAB ${cost}`) },
        "main.bean",
      )[0]?.column;
    expect(at("{1 500.00 USD}")).toBe("  Assets:QaCur  2 QAB {1 ".length + 1);
    expect(at("{10 # 1 500 USD}")).toBe(
      "  Assets:QaCur  2 QAB {10 # 1 ".length + 1,
    );
    expect(at("{1 USD} {1500 USD}")).toBe(
      "  Assets:QaCur  2 QAB {1 USD} ".length + 1,
    );
  });

  it("is reported on a sale and with no units, as on a buy", () => {
    expect(check(posting("-2 QAB {1 500 USD}"))).toEqual([
      strayError(2, "NUMBER", COST, SPACED("1 500")),
    ]);
    expect(check(posting("{1 500 USD}"))).toEqual([
      strayError(2, "NUMBER", COST, SPACED("1 500")),
    ]);
  });

  it.each([
    // One number each, as stock reads them.
    "{1,500.00 USD}",
    "{1500.00 USD}",
    "{1 -5 USD}",
    "{1 * 5 USD}",
    "{1 + 2 USD}",
    "{(1000 + 500) USD}",
    "{1 # 5 USD}",
    '{1,500 # 9.95 USD, 2026-01-01, "a"}',
    "{{3,000.00 USD}}",
    "{1 USD} @ 1600 USD",
    // A space and a number outside the cost, or inside a label.
    '{1 USD, "1 500"}',
    "{1 USD} ; was {1 500 USD}",
    // The engine refuses these itself, so its own error stands.
    "{1 USD} 5",
    "{1 USD} USD",
    "{1 USD} (",
  ])("leaves %s alone", (cost) => {
    expect(check(posting(`2 QAB ${cost}`))).toEqual([]);
  });

  it.each([
    "{10 USD 2026-01-01}",
    '{10 USD "lbl"}',
    "{1 USD 2}",
    "{1 USD EUR}",
    "{1 USD 2 3}",
    '{"a" 1 500 USD}',
  ])("leaves %s to the engine, which refuses it itself", (cost) => {
    expect(checkRefused(posting(`2 QAB ${cost}`), 2)).toEqual(
      check(posting(`2 QAB ${cost}`)),
    );
  });

  it("leaves a space before units and a price to the engine, which refuses them", () => {
    // The number after a number with no currency is reported only where the
    // engine reads past it (w31-routine/297).
    expect(checkRefused(posting("2 500 QAB {1 USD}"), 2)).toEqual(
      check(posting("2 500 QAB {1 USD}")),
    );
    expect(checkRefused(posting("2 QAB {1 USD} @ 1 600 USD"), 2)).toEqual(
      check(posting("2 QAB {1 USD} @ 1 600 USD")),
    );
  });

  it("reports the posting's error only once stock reads it, after an earlier one", () => {
    // A merge cost on the first posting is stock's error too; it keeps both.
    expect(
      check(
        [
          '2026-08-30 * "qa"',
          "  Assets:Cash  10 EUR @ -1.10 USD",
          "  Assets:QaCur  2 QAB {1 500 USD}",
          "  Assets:QaCur  2 QAB {1 500 USD}",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      "main.bean:2 NEGATIVE_PRICE Negative prices are not allowed: -1.10 USD (see http://furius.ca/beancount/doc/bug-negative-prices for workaround)",
      strayError(3, "NUMBER", COST, SPACED("1 500")),
    ]);
    // A stray stock reports above it is the transaction's one error.
    expect(
      check(
        [
          '2026-08-30 * "qa"',
          "  Assets:QaCur  1 QAB ,",
          "  Assets:QaCur  2 QAB {1 500 USD}",
          "",
        ].join("\n"),
      ),
    ).toEqual([strayError(2, "COMMA", AFTER_UNITS, ENDS.posting)]);
  });

  it("stands in for an error only the engine reports above it, which the engine no longer reads", () => {
    // `1 QAB 2` is the engine's own refusal; the transaction is blanked from
    // what the engine reads, so the short cost's error is the one left.
    expect(
      check(
        [
          '2026-08-30 * "qa"',
          "  Assets:QaCur  1 QAB 2",
          "  Assets:QaCur  2 QAB {1 500 USD}",
          "",
        ].join("\n"),
      ),
    ).toEqual([strayError(3, "NUMBER", COST, SPACED("1 500"))]);
    // A header's text the engine refuses is stock's first error, and the
    // engine, which never reads the line, does not report it (w31-routine/274).
    expect(
      check(
        [
          '2026-08-30 * "qa" #tag "late"',
          "  Assets:QaCur  2 QAB {1 500 USD}",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      "main.bean:1 P0012 syntax error, unexpected STRING, expecting end of file or EOL or TAG or LINK: a transaction's header is its date, one flag (* or !) or txn, its payee and narration, then only tags and links",
    ]);
  });

  it("is read on a flagged posting, a txn header and a CRLF line", () => {
    expect(
      check('2026-08-30 txn "qa"\r\n  ! Assets:QaCur  2 QAB {1 500 USD}\r\n'),
    ).toEqual([strayError(2, "NUMBER", COST, SPACED("1 500"))]);
  });

  it("leaves a line inside a string, a comment and a metadata value alone", () => {
    expect(
      check(
        [
          '2026-08-30 * "qa',
          '  Assets:QaCur  2 QAB {1 500 USD}"',
          "  ; Assets:QaCur  2 QAB {1 500 USD}",
          '  memo: "{1 500 USD}"',
          "  Assets:QaCur  2 QAB {1500 USD}",
          "  Equity:Open",
          "",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});

/**
 * w31-routine/291: a token stock's `cost_spec` refuses before the cost's close.
 * rustledger 0.24.0 skips most of them (`{200.00 | USD}`, `{10.0)0 USD}`,
 * `{~10.00 USD}`, `{10.00 USD, #lot}`) and books the lot; stock drops the
 * transaction. Each expectation is stock 3.2.3's loader on the same text: the
 * token, and what its parser expected where its default reductions left it.
 */
describe("a token stock's grammar refuses inside a cost", () => {
  const COMPONENT = "HASH or CAPITAL or CURRENCY";
  const HASH_CURRENCY = "CAPITAL or CURRENCY";
  const COST_HINT =
    'a cost is a number and its currency, then any date and label, each after a comma ({200.00 USD, 2026-01-01, "lot"})';
  const HASH_HINT =
    "after a cost's # comes its total, then the currency ({10.00 # 9.95 USD})";
  const OPERAND_HINT = "an operator, or the start of an amount, needs a number";
  const PAREN_HINT = "each ( in a number expression needs its )";

  it.each<[string, string, string | null, string]>([
    // After a number or a whole component: the close or a comma.
    ["{200.00 | USD}", "PIPE", COST, COST_HINT],
    ["{200.00 : USD}", "COLON", COST, COST_HINT],
    ["{200.00 ~ USD}", "TILDE", COST, COST_HINT],
    ["{200.00 @ USD}", "AT", COST, COST_HINT],
    ["{1 @@ USD}", "ATAT", COST, COST_HINT],
    ["{200.00 ! USD}", "FLAG", COST, COST_HINT],
    ["{200.00 #x USD}", "TAG", COST, COST_HINT],
    ["{2^00.00 USD}", "LINK", COST, COST_HINT],
    ["{200.0)0 USD}", "RPAREN", COST, COST_HINT],
    ["{200.00) USD}", "RPAREN", COST, COST_HINT],
    ["{1 txn USD}", "TXN", COST, COST_HINT],
    ["{1 key: USD}", "KEY", COST, COST_HINT],
    ["{1 Assets:Foo USD}", "ACCOUNT", COST, COST_HINT],
    ["{1 USD:Foo}", "ACCOUNT", COST, COST_HINT],
    ["{* 200.00 USD}", "NUMBER", COST, COST_HINT],
    ["{200.00 USD, 2026-01-01 |}", "PIPE", COST, COST_HINT],
    ["{10 USD 2026-01-01}", "DATE", COST, COST_HINT],
    ['{10 USD "lbl"}', "STRING", COST, COST_HINT],
    ["{1 USD EUR}", "CURRENCY", COST, COST_HINT],
    ["{{400.0)0 USD}}", "RPAREN", TOTAL_COST, COST_HINT],
    // The other close after a whole cost keeps its words (w31-routine/274).
    ["{{1 USD}", "RCURL", TOTAL_COST, ENDS.posting],
    // Where a component reads no number: its `#` or its currency.
    ["{~200.00 USD}", "TILDE", COMPONENT, COST_HINT],
    ["{#200.00 USD}", "TAG", COMPONENT, COST_HINT],
    ["{200.00 USD, #x}", "TAG", COMPONENT, COST_HINT],
    ["{TRUE 1 USD}", "BOOL", COMPONENT, COST_HINT],
    ["{1 USD,}", "RCURL", COMPONENT, COST_HINT],
    ["{,,1 USD}", "COMMA", COMPONENT, COST_HINT],
    ["{1 USD,, 2026-01-01}", "COMMA", COMPONENT, COST_HINT],
    ["{}}", "RCURLCURL", COMPONENT, COST_HINT],
    ["{{}", "RCURL", COMPONENT, COST_HINT],
    // After the `#` and any total: the currency.
    ["{200.00 # | 5 USD}", "PIPE", HASH_CURRENCY, HASH_HINT],
    ["{200.00 # 5 | USD}", "PIPE", HASH_CURRENCY, HASH_HINT],
    ["{200.00 USD, #}", "RCURL", HASH_CURRENCY, HASH_HINT],
    // After an operator, a sign or a `(`: an operand.
    ["{200.00 * USD}", "CURRENCY", CUSTOM, OPERAND_HINT],
    ["{1 / USD}", "CURRENCY", CUSTOM, OPERAND_HINT],
    ["{- | 1 USD}", "PIPE", CUSTOM, OPERAND_HINT],
    ["{200.00 USD, (}", "RCURL", CUSTOM, OPERAND_HINT],
    // Inside a `(`: too many to list.
    ["{( 200.00 USD}", "CURRENCY", null, PAREN_HINT],
    ["{(1 2) USD}", "NUMBER", null, PAREN_HINT],
  ])(
    "is stock's syntax error on the posting: 2 QAB %s",
    (cost, unexpected, expecting, hint) => {
      expect(check(posting(`2 QAB ${cost}`))).toEqual([
        strayError(2, unexpected, expecting, hint),
      ]);
    },
  );

  it("columns the token stock refuses", () => {
    const at = (cost: string) =>
      stockSyntaxErrors(
        { "main.bean": posting(`2 QAB ${cost}`) },
        "main.bean",
      )[0]?.column;
    expect(at("{200.00 | USD}")).toBe(
      "  Assets:QaCur  2 QAB {200.00 ".length + 1,
    );
    expect(at("{~200.00 USD}")).toBe("  Assets:QaCur  2 QAB {".length + 1);
    expect(at("{200.0)0 USD}")).toBe("  Assets:QaCur  2 QAB {200.0".length + 1);
    expect(at("{200.00 USD, #x}")).toBe(
      "  Assets:QaCur  2 QAB {200.00 USD, ".length + 1,
    );
  });

  it("is reported on a sale, with no units and before a price", () => {
    for (const written of [
      "-2 QAB {200.00 | USD}",
      "{200.00 | USD}",
      "2 QAB {200.00 | USD} @ 210 USD",
    ]) {
      expect(check(posting(written))).toEqual([
        strayError(2, "PIPE", COST, COST_HINT),
      ]);
    }
  });

  it("drops the transaction stock drops, whoever reports its error", () => {
    const text = posting("2 QAB {200.00 | USD}");
    const files = { "main.bean": text };
    expect(directivesStockDrops(files, "main.bean")).toEqual(
      new Map([["main.bean", [[0, 3]]]]),
    );
    // The engine refusing the line itself keeps its own error, and the
    // transaction is still handed to it blank.
    const refused = [
      {
        message: "parse error: unexpected input",
        code: "P0012",
        phase: "parse" as const,
        hint: null,
        file: "main.bean",
        line: 2,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error" as const,
      },
    ];
    expect(checkRefused(text, 2)).toEqual(check(text));
    expect(directivesStockDrops(files, "main.bean", refused)).toEqual(
      new Map([["main.bean", [[0, 3]]]]),
    );
  });

  it.each([
    // The controls: a token after the cost's currency, which the engine
    // refuses itself.
    "{200.00 USD |}",
    "{200.00 USD #x}",
    '{200.00 USD "lot"}',
    "{200.00 USD 2026-02-10}",
    "{200.00 USD)}",
  ])("leaves %s to the engine, which refuses it itself", (cost) => {
    expect(checkRefused(posting(`2 QAB ${cost}`), 2)).toEqual(
      check(posting(`2 QAB ${cost}`)),
    );
  });

  it.each([
    // Costs stock's grammar reads, a first component it takes empty among them.
    "{, 1 USD}",
    "{}",
    "{{}}",
    "{# 400 USD}",
    "{1 # USD}",
    "{# USD}",
    "{USD}",
    "{200}",
    "{(1 + 2) * 3 USD}",
    "{-1 USD}",
    "{+1 USD}",
    '{1 USD, 2026-01-01, "a"}',
    '{2026-01-01, "a", 1 # 2 USD}',
    "{{-(1) USD, 2026-01-01}}",
  ])("leaves %s alone", (cost) => {
    expect(check(posting(`2 QAB ${cost}`))).toEqual([]);
  });

  it("reads past the cheap test only a cost that is not plain", () => {
    // A plain cost's posting is not read; a stray token sends it to the
    // reading, wherever it stands.
    expect(check(posting('2 QAB {200.00 USD, 2026-01-01, "lot"}'))).toEqual([]);
    expect(check(posting("2 QAB {200.00USD|}"))).toEqual([
      strayError(2, "PIPE", COST, COST_HINT),
    ]);
    expect(
      check(posting("2 QAB {200.00 USD} @ 210.00 USD ; {200.00 | USD}")),
    ).toEqual([]);
  });

  it("is the directive's one error, and stock's first", () => {
    // A cost's error ends what stock reads: the posting below it is not read.
    expect(
      check(
        [
          '2026-08-30 * "qa"',
          "  Assets:QaCur  2 QAB {200.00 | USD}",
          "  Assets:QaCur  1 QAB ,",
          "",
        ].join("\n"),
      ),
    ).toEqual([strayError(2, "PIPE", COST, COST_HINT)]);
    // One above it is stock's first.
    expect(
      check(
        [
          '2026-08-30 * "qa"',
          "  Assets:QaCur  1 QAB ,",
          "  Assets:QaCur  2 QAB {200.00 | USD}",
          "",
        ].join("\n"),
      ),
    ).toEqual([strayError(2, "COMMA", AFTER_UNITS, ENDS.posting)]);
  });

  it("leaves a line inside a string, a comment and a metadata value alone", () => {
    expect(
      check(
        [
          '2026-08-30 * "qa',
          '  Assets:QaCur  2 QAB {200.00 | USD}"',
          "  ; Assets:QaCur  2 QAB {200.00 | USD}",
          '  memo: "{200.00 | USD}"',
          "  Assets:QaCur  2 QAB {200.00 USD}",
          "  Equity:Open",
          "",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});

/**
 * w31-routine/292: a posting whose units or price end in an operator, a sign or a
 * `(`. Stock's grammar wants an operand and meets the line's end, which it
 * places on the next line (`end of file` on a file's last line), and drops
 * the transaction. rustledger 0.24.0 reads past most of them, and the scan
 * used to call the error the engine's, so the transaction was handed to the
 * engine blank with no error at all. Each expectation is stock 3.2.3's loader
 * on the same text; the hint after the colon is the service's.
 */
describe("a number expression stock's grammar gives up on in a posting", () => {
  const PAREN_HINT = "each ( in a number expression needs its )";
  /** `rest` as a transaction's last posting, on line 3, ending the file. */
  const lastPosting = (rest: string) =>
    `2026-08-30 * "qa"\n  Equity:Open\n  Assets:QaCur  ${rest}`;

  it.each([
    // The note's operators, after the units.
    "-5.00 +",
    "-5.00 -",
    "-5.00 *",
    "-5.00 /",
    "-5.00+",
    "-5.00 + -",
    "-5.00 +  ",
    "-5.00 +\t",
    "-5.00 + ; was -5.00 USD",
    "(5) +",
    "1,000.00 +",
    "5. +",
    // A sign or a `(` with nothing after it.
    "+",
    "- (",
    "(5 +",
    // After a price, after a cost, and with units that have no currency.
    "10 EUR @ 1.10 +",
    "10 EUR @@ 11 /",
    "10 EUR @ +",
    "10 EUR @ +-",
    "2 VTI {200.00 USD} @ 210 *",
    "3 @@ 7 *",
    "3 {1 USD} @ 1 -",
  ])("is stock's error on the next line: %s", (rest) => {
    expect(check(posting(rest))).toEqual([
      strayError(3, "EOL", OPERAND, OPERAND_HINT),
    ]);
  });

  it("is the end of the file on a file's last line", () => {
    for (const rest of ["-5.00 +", "10 EUR @ 1.10 *", "-5.00 + ; note"]) {
      expect(check(lastPosting(rest))).toEqual([
        strayError(3, "end of file", OPERAND, OPERAND_HINT),
      ]);
    }
    expect(check(lastPosting("(5 + 1"))).toEqual([
      strayError(3, "end of file", null, PAREN_HINT),
    ]);
    // A line break after it is the line's end again, on the line after.
    expect(check(`${lastPosting("-5.00 +")}\n`)).toEqual([
      strayError(4, "EOL", OPERAND, OPERAND_HINT),
    ]);
  });

  it("columns the line's end: the next line's first, or where the last line ends", () => {
    const at = (text: string) =>
      stockSyntaxErrors({ "main.bean": text }, "main.bean")[0]?.column;
    expect(at(posting("-5.00 +"))).toBe(1);
    expect(at(lastPosting("-5.00 +  ; note"))).toBe(
      "  Assets:QaCur  -5.00 +  ".length + 1,
    );
  });

  it.each<[string, string, string | null, string]>([
    // An operator stock's grammar finds no operand after.
    ["5 - @ 1 USD", "AT", OPERAND, OPERAND_HINT],
    ['-5.00 + "s"', "STRING", OPERAND, OPERAND_HINT],
    ["1,000.00-/", "SLASH", OPERAND, OPERAND_HINT],
    ["-5.00 + #x", "TAG", OPERAND, OPERAND_HINT],
    ["-5.00 + TRUE", "BOOL", OPERAND, OPERAND_HINT],
    ["-5.00 + Assets:Foo", "ACCOUNT", OPERAND, OPERAND_HINT],
    ["-5.00 + {1 USD}", "LCURL", OPERAND, OPERAND_HINT],
    ["5 + 2026-01-01", "DATE", OPERAND, OPERAND_HINT],
    ["5 * , USD", "COMMA", OPERAND, OPERAND_HINT],
    ["(5 + ) USD", "RPAREN", OPERAND, OPERAND_HINT],
    ["10 EUR @ 5 - @ 1 USD", "AT", OPERAND, OPERAND_HINT],
    // Inside a `(`, after an operand: more than it lists.
    ["(5 + 1 USD", "CURRENCY", null, PAREN_HINT],
    ["((5 * 2) USD", "CURRENCY", null, PAREN_HINT],
    ["(5 + 1 2 USD", "NUMBER", null, PAREN_HINT],
  ])(
    "is stock's error at the token it gives up at: %s",
    (rest, unexpected, expecting, hint) => {
      expect(check(posting(rest))).toEqual([
        strayError(2, unexpected, expecting, hint),
      ]);
    },
  );

  it("reads units with no currency on to their cost and price", () => {
    expect(check(posting("3 {1 USD} ,"))).toEqual([
      strayError(2, "COMMA", AFTER_UNITS, ENDS.posting),
    ]);
    expect(check(posting("3 {1 + USD}"))).toEqual([
      strayError(2, "CURRENCY", OPERAND, OPERAND_HINT),
    ]);
    expect(check(posting("3 @ 1.10 USD ,"))).toEqual([
      strayError(2, "COMMA", AT_EOL, ENDS.posting),
    ]);
    for (const rest of ["3 {1 USD}", "3 @ 1.10 USD", "3 {1 USD} @ 2 USD"]) {
      expect(check(posting(rest))).toEqual([]);
    }
  });

  it("drops the transaction stock drops, whoever reports its error", () => {
    const text = posting("-5.00 +");
    const files = { "main.bean": text };
    expect(directivesStockDrops(files, "main.bean")).toEqual(
      new Map([["main.bean", [[0, 3]]]]),
    );
    // The engine refusing the line itself keeps its own error, and the
    // transaction is still handed to it blank.
    for (const rest of ["-5.00 +", "- (", "(5 +", "-5.00 + USD"]) {
      expect(checkRefused(posting(rest), 2)).toEqual(check(posting(rest)));
    }
    expect(
      directivesStockDrops(files, "main.bean", [
        {
          message: "parse error: unexpected input",
          code: "P0012",
          phase: "parse" as const,
          hint: null,
          file: "main.bean",
          line: 2,
          column: 1,
          end_line: null,
          end_column: null,
          severity: "error" as const,
        },
      ]),
    ).toEqual(new Map([["main.bean", [[0, 3]]]]));
  });

  it("is the directive's one error, and stock's first", () => {
    expect(
      check(
        [
          '2026-08-30 * "qa"',
          "  Assets:QaCur  -5.00 +",
          "  Assets:QaCur  1 QAB ,",
          "",
        ].join("\n"),
      ),
    ).toEqual([strayError(3, "EOL", OPERAND, OPERAND_HINT)]);
    expect(
      check(
        [
          '2026-08-30 * "qa"',
          "  Assets:QaCur  1 QAB ,",
          "  Assets:QaCur  -5.00 +",
          "",
        ].join("\n"),
      ),
    ).toEqual([strayError(2, "COMMA", AFTER_UNITS, ENDS.posting)]);
    // The next directive, straight below, is read as stock reads it.
    expect(
      check(
        [
          '2026-08-30 * "qa"',
          "  Equity:Open",
          "  Assets:QaCur  -5.00 +",
          '2026-08-31 * "next"',
          "  Assets:QaCur  1 QAB",
          "  Equity:Open",
          "",
        ].join("\n"),
      ),
    ).toEqual([strayError(4, "EOL", OPERAND, OPERAND_HINT)]);
  });

  it.each([
    // Complete expressions book as they did.
    "-5.00 + 1 USD",
    "(-5.00 + 1) USD",
    "-(5.00 + 1) USD",
    "-2.50 * 2 USD",
    "-10 / 2 USD",
    "10 EUR @ (1.10 * 1) USD",
    "10 EUR @@ 11 + 0.5 USD",
    // A division by zero stops the reading too, which is no syntax error.
    "10 / 0 + 1 USD",
    "(10 / 0) USD",
    "10 EUR @ 1 / 0 USD",
    // Text that is no posting's amount.
    "1 QAB ; -5.00 +",
  ])("leaves %s alone", (rest) => {
    expect(check(posting(rest))).toEqual([]);
    expect(
      directivesStockDrops({ "main.bean": posting(rest) }, "main.bean"),
    ).toEqual(new Map());
  });
});

/**
 * w31-routine/297: a token after a posting's number that has no currency, in its
 * units or its price. Stock's grammar takes only the line's end there (or a
 * cost or a price after the units), as after a currency (w31-routine/157), and drops
 * the transaction. rustledger 0.24.0 skipped most such tokens and booked the
 * leg with its currency inferred. Each expectation is stock 3.2.3's loader on
 * the same text; the hint after the colon is the service's.
 */
describe("a token after a number with no currency", () => {
  it.each<[string, string]>([
    // The note's table: the units' number, then the token.
    ["-3.00 #food", "TAG"],
    ["-3.00 ^r-1", "LINK"],
    ['-3.00 "memo"', "STRING"],
    ["-3.00 Assets:Bank", "ACCOUNT"],
    ["-3.00 2026-08-30", "DATE"],
    ["-3.00 ,", "COMMA"],
    ["-3.00 :", "COLON"],
    ["-3.00 |", "PIPE"],
    ["-3.00 ~", "TILDE"],
    ["-3.00 !", "FLAG"],
    ["-3.00 )", "RPAREN"],
    ["-3.00 }", "RCURL"],
    // More of stock's tokens, and the token written against the number.
    ["-3.00 }}", "RCURLCURL"],
    ["-3.00 #", "HASH"],
    ["-3.00 txn", "TXN"],
    ["-3.00 open", "OPEN"],
    ["-3.00 Assets:Bank:", "ACCOUNT"],
    ["-3.00 #food ; a comment", "TAG"],
    ["-3.00\t#food", "TAG"],
    ["-3.00#food", "TAG"],
    ["-3.00|", "PIPE"],
    // Other spellings of a number: an integer, a trailing dot, thousands and
    // an expression. A comma after a number is no part of it.
    ["-3 #food", "TAG"],
    ["-3. #food", "TAG"],
    ["-1,003.00 ~", "TILDE"],
    ["(-1.50 * 2) #food", "TAG"],
    ["-3.00,", "COMMA"],
    ["-3,", "COMMA"],
    ["-3.,", "COMMA"],
    // A number the engine reads past where stock's grammar stops.
    ["5 / 8.0 3. * 2 EUR", "NUMBER"],
  ])("is stock's error at the token after the units: %s", (rest, token) => {
    expect(check(posting(rest))).toEqual([
      strayError(2, token, AFTER_UNITS, ENDS.posting),
    ]);
  });

  it.each<[string, string]>([
    // A price's number with no currency, and a price with no number either.
    ["-3.00 USD @ 1 #food", "TAG"],
    ["-3.00 USD @@ 3 ,", "COMMA"],
    ["-3.00 USD @ (1 + 0) ^r-1", "LINK"],
    ["-3.00 @ 1 ~", "TILDE"],
    ["-3.00 USD @ #food", "TAG"],
    ["@ #food", "TAG"],
    ["@@ ~", "TILDE"],
  ])("is stock's error at the token after the price: %s", (rest, token) => {
    expect(check(posting(rest))).toEqual([
      strayError(2, token, AT_EOL, ENDS.posting),
    ]);
  });

  it("reports the token's column, and the file's last line too", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": posting("-3.00 #food") },
      "main.bean",
    );
    expect(found?.column).toBe("  Assets:QaCur  -3.00 ".length + 1);
    expect(
      check('2026-08-30 * "qa"\n  Equity:Open\n  Assets:QaCur  -3.00 #food'),
    ).toEqual([strayError(3, "TAG", AFTER_UNITS, ENDS.posting)]);
    expect(check(posting("-3.00 #food").replace(/\n/gu, "\r\n"))).toEqual([
      strayError(2, "TAG", AFTER_UNITS, ENDS.posting),
    ]);
  });

  it("drops the transaction stock drops", () => {
    const files = { "main.bean": posting("-3.00 #food") };
    expect(directivesStockDrops(files, "main.bean")).toEqual(
      new Map([["main.bean", [[0, 3]]]]),
    );
  });

  it.each([
    // Where the engine refuses the line itself, its own error stands alone,
    // and the transaction is still handed to it blank.
    "-3.00 7",
    "-3.00 (",
    "4.50 , USD",
    "-3.00, USD",
    '100.00 "s" USD',
    "@ ,",
  ])("leaves %s to the engine where it refuses it itself", (rest) => {
    expect(checkRefused(posting(rest), 2)).toEqual(check(posting(rest)));
    expect(
      directivesStockDrops({ "main.bean": posting(rest) }, "main.bean", [
        engineRefusal(2),
      ]),
    ).toEqual(new Map([["main.bean", [[0, 3]]]]));
  });

  it("is the directive's one error, and stock's first", () => {
    expect(
      check(
        [
          '2026-08-30 * "qa"',
          "  Assets:QaCur  -3.00 #food",
          "  Assets:QaCur  1 QAB ,",
          "",
        ].join("\n"),
      ),
    ).toEqual([strayError(2, "TAG", AFTER_UNITS, ENDS.posting)]);
    expect(
      check(
        [
          '2026-08-30 * "qa"',
          "  Assets:QaCur  1 QAB ,",
          "  Assets:QaCur  -3.00 #food",
          "",
        ].join("\n"),
      ),
    ).toEqual([strayError(2, "COMMA", AFTER_UNITS, ENDS.posting)]);
  });

  it.each([
    // What stock reads as the posting's fields: the note's controls.
    "-3.00",
    "-3.00 ; #food",
    "-3.00 USD",
    "-3",
    "-3.",
    "-1,003.00",
    "(-1.50 * 2)",
    "-3.00 + 1 USD",
    "-3.00 @ 1 USD",
    "-3.00 USD @ 1",
    "-3.00 USD @@ 3 ; #food",
    "3 {1 USD}",
    "3 {1 USD} @ 2",
    "1 QAB @",
    "@",
  ])("leaves %s alone", (rest) => {
    expect(check(posting(rest))).toEqual([]);
    expect(
      directivesStockDrops({ "main.bean": posting(rest) }, "main.bean"),
    ).toEqual(new Map());
  });
});

// w31-routine/243: where stock's grammar needs a token and meets another, which the
// engine reads past. Each expectation is stock 3.2.3's loader on the same
// text; the hint after the colon is the service's.
describe("a token where stock's grammar needs another", () => {
  const COMMA =
    "a comma in an open directive's currencies stands between two of them (USD,EUR)";
  const BALANCE =
    "a balance is a number, an optional ~ and tolerance, then its currency (49.75 ~ 0.01 USD), nothing between them";
  const PRICE =
    "a price is a number, then its currency (1.25 USD), nothing between them";
  const PAREN = "each ( in a number expression needs its )";
  const engineError = (line: number) => ({
    message: "parse error: unexpected input",
    code: "P0012",
    phase: "parse" as const,
    hint: null,
    file: "main.bean",
    line,
    column: 1,
    end_line: null,
    end_column: null,
    severity: "error" as const,
  });

  it.each<[string, string]>([
    // The note's rows: an open's currency list and a balance's tolerance.
    ["2026-09-01 open Assets:X USD,\n", strayError(2, "EOL", LIST_ITEM, COMMA)],
    [
      "2026-09-01 open Assets:X USD,,EUR\n",
      strayError(1, "COMMA", LIST_ITEM, COMMA),
    ],
    [
      '2026-09-01 open Assets:X USD, "FIFO"\n',
      strayError(1, "STRING", LIST_ITEM, COMMA),
    ],
    [
      "2026-09-01 balance Assets:Cash 49.75 ~ 0.01, USD\n",
      strayError(1, "COMMA", null, BALANCE),
    ],
    // The end of the file, a comment, a CRLF line, an empty list.
    [
      "2026-09-01 open Assets:X USD,",
      strayError(1, "end of file", LIST_ITEM, COMMA),
    ],
    [
      "2026-09-01 open Assets:X USD, ; note\n",
      strayError(2, "EOL", LIST_ITEM, COMMA),
    ],
    [
      "2026-09-01 open Assets:X USD,EUR,\r\n2026-09-02 open Assets:Y\r\n",
      strayError(2, "EOL", LIST_ITEM, COMMA),
    ],
    ["2026-09-01 open Assets:X ,\n", strayError(2, "EOL", LIST_ITEM, COMMA)],
    [
      "2026-09-01 open Assets:X ,,USD\n",
      strayError(1, "COMMA", LIST_ITEM, COMMA),
    ],
    [
      '2026-09-01 open Assets:X USD, EUR, "FIFO"\n',
      strayError(1, "STRING", LIST_ITEM, COMMA),
    ],
    [
      "2026-09-01 open Assets:X USD, 1\n",
      strayError(1, "NUMBER", LIST_ITEM, COMMA),
    ],
    // A balance or price amount with something between its number and its
    // currency.
    [
      '2026-09-01 balance Assets:Cash 49.75 ~ 0.01 "x" USD\n',
      strayError(1, "STRING", null, BALANCE),
    ],
    [
      "2026-09-01 balance Assets:Cash 49.75 ~ 0.01 @ USD\n",
      strayError(1, "AT", null, BALANCE),
    ],
    ['2026-09-01 price QAB 1 "x" USD\n', strayError(1, "STRING", null, PRICE)],
    ["2026-09-01 price QAB 1 @ USD\n", strayError(1, "AT", null, PRICE)],
    // A number expression short of an operand or a `)`.
    [
      "2026-09-01 balance Assets:Cash 49.75 ~ 0.01 * USD\n",
      strayError(1, "CURRENCY", OPERAND, OPERAND_HINT),
    ],
    [
      "2026-09-01 balance Assets:Cash (49.75 USD\n",
      strayError(1, "CURRENCY", null, PAREN),
    ],
    [
      "2026-09-01 price QAB 1 + USD\n",
      strayError(1, "CURRENCY", OPERAND, OPERAND_HINT),
    ],
    ['2026-09-01 custom "qa" (1 "x"\n', strayError(1, "STRING", null, PAREN)],
    [keyValue("1 -"), strayError(3, "EOL", OPERAND, OPERAND_HINT)],
    [keyValue("(1"), strayError(3, "EOL", null, PAREN)],
    [keyValue("1 * USD"), strayError(2, "CURRENCY", OPERAND, OPERAND_HINT)],
    // After a number value, stock reads no `(`.
    [keyValue("1 (2)"), strayError(2, "LPAREN", AT_EOL, ENDS.value)],
  ])("is reported where stock reports it: %j", (text, expected) => {
    expect(check(text)).toEqual([expected]);
  });

  it("reports the token's column", () => {
    const [comma] = stockSyntaxErrors(
      { "main.bean": "2026-09-01 open Assets:X USD,,EUR\n" },
      "main.bean",
    );
    expect(comma?.column).toBe("2026-09-01 open Assets:X USD,".length + 1);
    const [tolerance] = stockSyntaxErrors(
      { "main.bean": "2026-09-01 balance Assets:Cash 49.75 ~ 0.01, USD\n" },
      "main.bean",
    );
    expect(tolerance?.column).toBe(
      "2026-09-01 balance Assets:Cash 49.75 ~ 0.01".length + 1,
    );
  });

  it.each([
    // An empty list, then a comma and a currency, is stock's too.
    "2026-09-01 open Assets:X ,USD",
    "2026-09-01 open Assets:X USD,EUR",
    '2026-09-01 open Assets:X USD, EUR "FIFO"',
    '2026-09-01 open Assets:X "FIFO"',
    "2026-09-01 balance Assets:Cash 49.75 ~ 0.01 USD",
    "2026-09-01 balance Assets:Cash (49.75 + 1) * 2 USD",
    "2026-09-01 price QAB -1.25 USD",
    keyValue("(1 + 2) USD").trimEnd(),
  ])("leaves stock's own spelling alone: %j", (text) => {
    expect(check(`${text}\n`)).toEqual([]);
  });

  it("reads a line the engine refuses itself in stock's words", () => {
    const text =
      "2026-09-01 open Assets:X USD, #tag\n2026-09-01 balance Assets:Cash 1 ~ 0.01 ,\n";
    // Stock's words stand in for the engine's own errors, here each line's
    // (w6/m14), as they are reported without them.
    expect(
      stockSyntaxErrors({ "main.bean": text }, "main.bean", [
        engineError(1),
        engineError(2),
      ]),
    ).toEqual(stockSyntaxErrors({ "main.bean": text }, "main.bean"));
    expect(check(text)).toEqual([
      strayError(1, "TAG", LIST_ITEM, COMMA),
      strayError(2, "COMMA", null, BALANCE),
    ]);
    // An error the engine raises on the line below an end of line is no
    // refusal of it. On that refused line, stock's lexer reads `k:` as no
    // key, as stock 3.2.3 says too (w31-routine/255).
    expect(
      stockSyntaxErrors(
        { "main.bean": "2026-09-01 open Assets:X USD,\n  k: 1\n" },
        "main.bean",
        [engineError(2)],
      ).map((e) => [e.line, e.message.split(":")[0]]),
    ).toEqual([
      [2, "syntax error, unexpected EOL, expecting CAPITAL or CURRENCY"],
      [2, "Invalid token"],
    ]);
  });

  it("drops a flagless header straight below the refused directive unheard", () => {
    expect(
      check(
        [
          "2026-09-01 open Assets:X USD,",
          '2026-09-02 "flagless"',
          "  Assets:Cash  1 USD",
          "",
          "2026-09-01 open Assets:X USD,",
          "",
          '2026-09-02 "flagless"',
          "  Assets:Cash  1 USD",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      strayError(2, "EOL", LIST_ITEM, COMMA),
      strayError(6, "EOL", LIST_ITEM, COMMA),
      "main.bean:7 P0012 syntax error, unexpected STRING: a transaction has a flag (* or !) or txn after its date",
    ]);
  });
});

// w31-routine/243: `option`, `plugin`, `include`, `pushtag`, `poptag`, `pushmeta` and
// `popmeta` as stock's grammar reads them. Each expectation is stock 3.2.3's
// loader on the same text.
describe("a statement stock's grammar refuses", () => {
  const HINT = {
    option:
      'an option is two strings, its name and its value (option "title" "Household"), so this one is not set',
    plugin:
      "a plugin is its module's name and an optional configuration, each a string, then at most a ; comment, so this one does not run",
    include:
      "an include is one quoted path, then at most a ; comment, so its file is not loaded",
    pushtag: "a pushtag names one tag (pushtag #trip), so nothing is pushed",
    poptag: "a poptag names one tag (poptag #trip), so nothing is popped",
    pushmeta:
      'a pushmeta is one key and at most one value (pushmeta trip: "Paris"), so nothing is pushed',
    popmeta: "a popmeta names one key (popmeta trip:), so nothing is popped",
  };
  const at = (
    line: number,
    unexpected: string,
    expecting: string | null,
    statement: keyof typeof HINT,
  ) => strayError(line, unexpected, expecting, HINT[statement]);

  it.each<[string, string]>([
    // The note's rows.
    ['option "title"\n', at(2, "EOL", "STRING", "option")],
    ["plugin\n", at(2, "EOL", "STRING", "plugin")],
    ['pushmeta qa-r6: "a" "b"\n', at(1, "STRING", AT_EOL, "pushmeta")],
    // Each statement, short of a field or with one too many.
    ["option\n", at(2, "EOL", "STRING", "option")],
    ['option "title"', at(1, "end of file", "STRING", "option")],
    ['option "title" ; note\n', at(2, "EOL", "STRING", "option")],
    [
      'option "operating_currency" USD\n',
      at(1, "CURRENCY", "STRING", "option"),
    ],
    ['option 1 "x"\n', at(1, "NUMBER", "STRING", "option")],
    ['plugin "x" "y" "z"\n', at(1, "STRING", AT_EOL, "plugin")],
    ['plugin "x" 1\n', at(1, "NUMBER", `${AT_EOL} or STRING`, "plugin")],
    ["plugin #t\n", at(1, "TAG", "STRING", "plugin")],
    ["include\n", at(2, "EOL", "STRING", "include")],
    ['include "a.bean" "b"\n', at(1, "STRING", AT_EOL, "include")],
    ["pushtag\n", at(2, "EOL", "TAG", "pushtag")],
    ["pushtag #a #b\n", at(1, "TAG", AT_EOL, "pushtag")],
    ['poptag #a "x"\n', at(1, "STRING", AT_EOL, "poptag")],
    ["pushmeta\n", at(2, "EOL", "KEY", "pushmeta")],
    ['pushmeta "a"\n', at(1, "STRING", "KEY", "pushmeta")],
    ["pushmeta qa: 1 USD 2\n", at(1, "NUMBER", AT_EOL, "pushmeta")],
    ["pushmeta qa: 1 +\n", at(2, "EOL", OPERAND, "pushmeta")],
    ["pushmeta qa: (1\n", at(2, "EOL", null, "pushmeta")],
    ["pushmeta qa: 1 * USD\n", at(1, "CURRENCY", OPERAND, "pushmeta")],
    ["pushmeta qa: 1 TRUE\n", at(1, "BOOL", AT_EOL, "pushmeta")],
    ["pushmeta qa: 1 (2)\n", at(1, "LPAREN", AT_EOL, "pushmeta")],
    ["popmeta\n", at(2, "EOL", "KEY", "popmeta")],
    ['popmeta qa: "a"\n', at(1, "STRING", AT_EOL, "popmeta")],
  ])("is reported where stock reports it: %j", (text, expected) => {
    expect(check(text)).toEqual([expected]);
  });

  // w31-routine/286: stock's lexer reports each token it cannot read on a
  // statement's line, after its grammar's error there if any, and drops the
  // statement, which the engine is handed blank. Stock 3.2.3's loader on the
  // same text.
  const lexed = (message: string) => `main.bean:1 P0012 ${message}`;
  it.each<[string, string[]]>([
    [
      'include "sub.bean" # archived\n',
      [at(1, "HASH", AT_EOL, "include"), lexed("Invalid token: 'archived'")],
    ],
    [
      'include "sub.bean" // archived\n',
      [at(1, "SLASH", AT_EOL, "include"), lexed("Invalid token: 'archived'")],
    ],
    [
      'include "sub.bean" (old)\n',
      [at(1, "LPAREN", AT_EOL, "include"), lexed("Invalid token: 'old)'")],
    ],
    ['include "sub.bean" archived\n', [lexed("Invalid token: 'archived'")]],
    ['include "sub.bean" archived', [lexed("Invalid token: 'archived'")]],
    ['include "sub.bean" extra\r\n', [lexed("Invalid token: 'extra'")]],
    ['include "s*.bean" extra\n', [lexed("Invalid token: 'extra'")]],
    [
      'include "sub.bean" 1,00\n',
      [lexed("ValueError: Invalid number format: '1,00'")],
    ],
    ['include "sub.bean" true\n', [lexed("Invalid token: 'true'")]],
    [
      'include "sub.bean" foo bar\n',
      [lexed("Invalid token: 'foo'"), lexed("Invalid token: 'bar'")],
    ],
    [
      'include "sub.bean" "x" foo\n',
      [at(1, "STRING", AT_EOL, "include"), lexed("Invalid token: 'foo'")],
    ],
    // Stock's parser is quiet after the lexer's error.
    ['include "sub.bean" foo "x"\n', [lexed("Invalid token: 'foo'")]],
    ['include foo "sub.bean"\n', [lexed("Invalid token: 'foo'")]],
    [
      'include "sub.bean" #a foo #b bar\n',
      [
        at(1, "TAG", AT_EOL, "include"),
        lexed("Invalid token: 'foo'"),
        lexed("Invalid token: 'bar'"),
      ],
    ],
    [
      'plugin "beancount.plugins.auto_accounts" # auto\n',
      [
        at(1, "HASH", `${AT_EOL} or STRING`, "plugin"),
        lexed("Invalid token: 'auto'"),
      ],
    ],
    ['plugin "x" extra\n', [lexed("Invalid token: 'extra'")]],
    ["pushtag #trip extra\n", [lexed("Invalid token: 'extra'")]],
    [
      "pushtag #trip # x\n",
      [at(1, "HASH", AT_EOL, "pushtag"), lexed("Invalid token: 'x'")],
    ],
    ["popmeta k1: extra\n", [lexed("Invalid token: 'extra'")]],
  ])("reports the lexer's error on %j as stock does", (text, expected) => {
    expect(check(text)).toEqual(expected);
  });

  it("reports the lexer's error whether the parser is quiet or not, with the statement's hint", () => {
    // Stock's parser is quiet after the bare `plugin`, its lexer is not.
    expect(check('plugin\ninclude "sub.bean" archived\n')).toEqual([
      at(2, "EOL", "STRING", "plugin"),
      "main.bean:2 P0012 Invalid token: 'archived'",
    ]);
    const [found] = stockSyntaxErrors(
      { "main.bean": 'include "sub.bean" archived\n' },
      "main.bean",
    );
    expect(found).toMatchObject({
      column: 'include "sub.bean" '.length + 1,
      hint: HINT.include,
    });
    // The engine's own error on a line it refuses itself stands.
    expect(checkRefused('option "title" foo\n', 1)).toEqual(
      check('option "title" foo\n'),
    );
  });

  it("is reported in an included file, at its column", () => {
    expect(check('include "b.bean"\n', { "b.bean": 'plugin "x" 1\n' })).toEqual(
      [
        `b.bean:1 P0012 syntax error, unexpected NUMBER, expecting ${AT_EOL} or STRING: ${HINT.plugin}`,
      ],
    );
    const [found] = stockSyntaxErrors(
      { "main.bean": "pushtag #a #b\n" },
      "main.bean",
    );
    expect(found?.column).toBe("pushtag #a ".length + 1);
  });

  // w31-routine/604: standalone indented statements refused by stock are
  // blanked before reaching the engine (`withoutRefusedStatements`), so this
  // scan reports stock's `unexpected INDENT` (when not quiet), any lexer error
  // on the line, and any statement syntax error past bison's 3-token quiet
  // window (`pushmeta k: "a" "b"`, `popmeta k: "b"`, `plugin "a" "b" "c"`).
  describe("standalone indented statements stock refuses (w31-routine/604)", () => {
    const INDENT_ERR = (line: number) =>
      `main.bean:${line} P0012 syntax error, unexpected INDENT: an indented line continues the dated directive straight above it, and none is open here (a blank line, a column-0 comment or a non-dated line closes it); start this line at column 1`;
    const lexAt = (line: number, message: string) =>
      `main.bean:${line} P0012 ${message}`;

    it.each<[string, string[]]>([
      [
        '  include "sub.bean" extra\n',
        [INDENT_ERR(3), lexAt(3, "Invalid token: 'extra'")],
      ],
      ['  include "sub.bean" "sub2.bean"\n', [INDENT_ERR(3)]],
      ['  include "sub.bean" #archived\n', [INDENT_ERR(3)]],
      [
        '  include "sub.bean" # archived\n',
        [INDENT_ERR(3), lexAt(3, "Invalid token: 'archived'")],
      ],
      [
        '  include "sub.bean" true\n',
        [INDENT_ERR(3), lexAt(3, "Invalid token: 'true'")],
      ],
      [
        '  includes "sub.bean"\n',
        [INDENT_ERR(3), lexAt(3, "Invalid token: 's'")],
      ],
      ['  include1 "sub.bean"\n', [INDENT_ERR(3)]],
      [
        '  pushmeta qa: "a" "b"\n',
        [INDENT_ERR(3), at(3, "STRING", AT_EOL, "pushmeta")],
      ],
      [
        '  popmeta qa: "b"\n',
        [INDENT_ERR(3), at(3, "STRING", AT_EOL, "popmeta")],
      ],
      [
        '  plugin "a" "b" "c"\n',
        [INDENT_ERR(3), at(3, "STRING", AT_EOL, "plugin")],
      ],
      [
        '  include "a.bean" extra\n  include "b.bean" extra\n',
        [
          INDENT_ERR(3),
          lexAt(3, "Invalid token: 'extra'"),
          lexAt(4, "Invalid token: 'extra'"),
        ],
      ],
    ])("reports stock's exact errors on %j", (body, expected) => {
      expect(check(`2026-01-01 open Assets:Cash USD\n\n${body}`)).toEqual(
        expected,
      );
    });

    it("suppresses unexpected INDENT in bison's quiet window while keeping lexer and 3-shifted statement errors", () => {
      expect(check('badline\n  include "sub.bean" extra\n')).toEqual([
        lexAt(1, "Invalid token: 'badline'"),
        lexAt(2, "Invalid token: 'extra'"),
      ]);
      expect(check('badline\n  pushmeta qa: "a" "b"\n')).toEqual([
        lexAt(1, "Invalid token: 'badline'"),
        at(2, "STRING", AT_EOL, "pushmeta"),
      ]);
    });
  });

  // w31-routine/294: stock's lexer reads a token written against a statement's
  // keyword as a token of its own (`pushtag1` is PUSHTAG and NUMBER), which
  // its grammar or its lexer then refuses, and drops the statement. A field
  // written against it is the field (`include"q"`, `pushtag#x`). Stock
  // 3.2.3's loader on the same text.
  it.each<[string, string[]]>([
    ["pushtag1 #trip\n", [at(1, "NUMBER", "TAG", "pushtag")]],
    ["pushtagX #trip\n", [at(1, "CAPITAL", "TAG", "pushtag")]],
    ["pushtag- #trip\n", [at(1, "MINUS", "TAG", "pushtag")]],
    ["pushtag& #trip\n", [at(1, "FLAG", "TAG", "pushtag")]],
    ['pushtag"q" #trip\n', [at(1, "STRING", "TAG", "pushtag")]],
    ["pushtag2026-01-01 #trip\n", [at(1, "DATE", "TAG", "pushtag")]],
    ["pushtag#x #trip\n", [at(1, "TAG", AT_EOL, "pushtag")]],
    ["pushtagpushtag #trip\n", [at(1, "PUSHTAG", "TAG", "pushtag")]],
    ["pushtag1 #trip", [at(1, "NUMBER", "TAG", "pushtag")]],
    ["pushtag1 #trip\r\n", [at(1, "NUMBER", "TAG", "pushtag")]],
    ["pushtag1 #trip ; why\n", [at(1, "NUMBER", "TAG", "pushtag")]],
    ["pushtag;c\n", [at(2, "EOL", "TAG", "pushtag")]],
    ["pushtags #trip\n", [lexed("Invalid token: 's'")]],
    ["pushtag. #trip\n", [lexed("Invalid token: '.'")]],
    ["pushtagXy #trip\n", [lexed("Invalid token: 'Xy'")]],
    ["poptag1 #trip\n", [at(1, "NUMBER", "TAG", "poptag")]],
    ["poptagpoptag #trip\n", [at(1, "POPTAG", "TAG", "poptag")]],
    ['pushmeta1 trip: "Paris"\n', [at(1, "NUMBER", "KEY", "pushmeta")]],
    ['pushmeta#x trip: "Paris"\n', [at(1, "TAG", "KEY", "pushmeta")]],
    ["popmeta- trip:\n", [at(1, "MINUS", "KEY", "popmeta")]],
    ["popmetapopmeta trip:\n", [at(1, "POPMETA", "KEY", "popmeta")]],
    ['include1 "sub.bean"\n', [at(1, "NUMBER", "STRING", "include")]],
    ['include"q" "sub.bean"\n', [at(1, "STRING", AT_EOL, "include")]],
    ['includeinclude "sub.bean"\n', [at(1, "INCLUDE", "STRING", "include")]],
    ['includes "sub.bean"\n', [lexed("Invalid token: 's'")]],
    [
      'plugin1 "beancount.plugins.auto_accounts"\n',
      [at(1, "NUMBER", "STRING", "plugin")],
    ],
    ['pluginplugin "x"\n', [at(1, "PLUGIN", "STRING", "plugin")]],
    ['option1 "title" "x"\n', [at(1, "NUMBER", "STRING", "option")]],
    ['option& "title" "x"\n', [at(1, "FLAG", "STRING", "option")]],
    ['optionoption "title" "x"\n', [at(1, "OPTION", "STRING", "option")]],
    ['options "title" "x"\n', [lexed("Invalid token: 's'")]],
    // Stock's parser is quiet after an error until it has shifted three tokens.
    ["plugin\npushtag1 #trip\n", [at(2, "EOL", "STRING", "plugin")]],
    [
      "plugin\n\npushtag1 #trip\n",
      [at(2, "EOL", "STRING", "plugin"), at(3, "NUMBER", "TAG", "pushtag")],
    ],
  ])(
    "reports a token written against the keyword of %j as stock does (w31-routine/294)",
    (text, expected) => {
      expect(check(text)).toEqual(expected);
    },
  );

  it.each([
    'option "title" "Household"',
    'option "title" "Household" ; note',
    'plugin "beancount.plugins.auto_accounts"',
    'plugin "beancount.plugins.check_closing" ; note',
    'plugin "x" "config"',
    'include "a.bean"',
    "pushtag #trip",
    "poptag #trip ; note",
    "pushmeta qa:",
    'pushmeta qa: "a"',
    "pushmeta qa: 1 USD",
    "pushmeta qa: (1 + 2) USD",
    "pushmeta qa: -1",
    "pushmeta qa: Assets:Cash",
    "pushmeta qa: 2026-01-01",
    "pushmeta qa: TRUE",
    "pushmeta qa: NULL",
    "pushmeta qa: USD",
    "pushmeta qa: #tag",
    "popmeta qa:",
    "popmeta qa: ; note",
    // A field written against the keyword (w31-routine/294).
    "pushtag#trip",
    "poptag#trip ; note",
    'plugin"beancount.plugins.auto_accounts"',
    'include"a.bean"',
    'option"title" "Household"',
  ])("leaves stock's own spelling alone: %j", (text) => {
    expect(check(`${text}\n`)).toEqual([]);
  });

  it("is left to the lexer at an invalid token, and to the option rule after the value", () => {
    expect(check('option "title" "x" "y"\n')).toEqual([
      "main.bean:1 P0012 syntax error, unexpected STRING, expecting end of file or EOL: nothing may follow an option's name and value, so the option is not applied",
    ]);
    expect(check("pushmeta qa: QAB.\n")).toEqual([
      "main.bean:1 P0012 Invalid token: '.'",
    ]);
    // A string that goes on past the line.
    expect(check('plugin "x" "y\nz"\n')).toEqual([]);
  });

  it("follows stock's quiet window after an error", () => {
    const close = "2026-09-01 close Assets:Cash USD";
    const closeError = strayError(1, "CURRENCY", AT_EOL, ENDS.close);
    // One token shifted, of the three stock waits for: unheard.
    expect(check(`${close}\nplugin\n`)).toEqual([closeError]);
    expect(check("plugin\nplugin\n")).toEqual([
      at(2, "EOL", "STRING", "plugin"),
    ]);
    // A blank line between them shifts one more.
    expect(check(`${close}\n\nplugin\n`)).toEqual([
      closeError,
      at(4, "EOL", "STRING", "plugin"),
    ]);
    // Two tokens shifted are enough after one line.
    expect(check(`${close}\noption "title"\n`)).toEqual([
      closeError,
      at(3, "EOL", "STRING", "option"),
    ]);
    // A refused statement is an error stock stays quiet after: neither the
    // indented comments nor the `plugin` below are heard, and with two blank
    // lines the `plugin` is, but not the flagless header straight below it.
    const below = (...gap: string[]) =>
      check(
        [
          'option "title"',
          "  ; indented",
          ...gap,
          "plugin",
          '2026-09-02 "flagless"',
          "  Assets:Cash  1 USD",
          "",
        ].join("\n"),
      );
    expect(below("", "  ; one blank line below")).toEqual([
      at(2, "EOL", "STRING", "option"),
    ]);
    expect(below("", "")).toEqual([
      at(2, "EOL", "STRING", "option"),
      at(6, "EOL", "STRING", "plugin"),
    ]);
    // So is one whose line its lexer refuses. Its quotes are in an invalid
    // token, so the engine is handed the line blank and this is stock's
    // word for it (w31-routine/266).
    expect(check('popmeta qa: X"a"\n  ; indented\n')).toEqual([
      invalid(1, 'X"a"'),
    ]);
  });

  it("reads a statement the engine refuses itself in stock's words (w6/m14)", () => {
    const engine = [
      {
        message: "parse error: unexpected input",
        code: "P0012",
        phase: "parse" as const,
        hint: null,
        file: "main.bean",
        line: 1,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error" as const,
      },
    ];
    expect(
      stockSyntaxErrors({ "main.bean": "plugin 1\n" }, "main.bean", engine),
    ).toEqual(stockSyntaxErrors({ "main.bean": "plugin 1\n" }, "main.bean"));
  });
});

// w31-routine/244: stock's lexer skips a column-0 line that starts with `*`, `#`, `:`,
// `!`, `&`, `?` or `%` only when another character follows, and reads `#` and
// a tag character as a tag. The engine reads every such line as a comment.
// Each expectation is stock 3.2.3's loader on the same text.
describe("a column-0 line stock's lexer does not skip", () => {
  const TAG_LINE =
    "a line that starts with # and a letter, a digit or one of -_/. starts with a tag, not a comment, and no entry starts with a tag; begin a comment with ; (or with # and a space)";
  const lone = (mark: string) =>
    `Beancount skips a line that starts with *, #, :, !, &, ? or % only when more follows on it, so a ${mark} alone is a token, not a comment; write ; for an empty comment line`;
  const TOKEN: Record<string, string> = {
    "#": "HASH",
    "*": "ASTERISK",
    ":": "COLON",
    "!": "FLAG",
    "&": "FLAG",
    "?": "FLAG",
    "%": "FLAG",
  };
  const tagAt = (line: number) => strayError(line, "TAG", null, TAG_LINE);
  const loneAt = (line: number, mark: string) =>
    strayError(line, TOKEN[mark]!, null, lone(mark));
  const invalidAt = (line: number, token: string) =>
    `main.bean:${line} P0012 Invalid token: '${token}'`;
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food",
    "",
  ];
  const TRANSACTION = [
    '2026-01-02 * "x"',
    "  Expenses:Food  1 USD",
    "  Assets:Cash",
  ];
  /** `line` on line 4, between the opens and a transaction. */
  const between = (line: string) =>
    [...OPENS, line, ...TRANSACTION, ""].join("\n");

  it.each<[string, string[]]>([
    // The note's rows.
    ["#TODO reconcile", [tagAt(4), invalidAt(4, "reconcile")]],
    ["#2026", [tagAt(4)]],
    ["#comment", [tagAt(4)]],
    ["#a", [tagAt(4)]],
    ["#-x", [tagAt(4)]],
    ["#/path", [tagAt(4)]],
    ["#.", [tagAt(4)]],
    ["#TODO-2026/12.x_y", [tagAt(4)]],
    ["#ABC", [tagAt(4)]],
    ...Object.keys(TOKEN).map((mark): [string, string[]] => [
      mark,
      [loneAt(4, mark)],
    ]),
  ])("is refused at its line: %j", (line, expected) => {
    expect(check(between(line))).toEqual(expected);
  });

  it.each(["#TODO reconcile", "#2026", "#", "*", ":", "!", "%"])(
    "is refused after a transaction and as a file's last line: %j",
    (line) => {
      const after = [...OPENS, ...TRANSACTION, line, ""].join("\n");
      const last = [...OPENS, ...TRANSACTION, "", line].join("\n");
      const [one] = check(after);
      const [other] = check(last);
      expect(one).toMatch(/^main\.bean:7 P0012 syntax error, unexpected /u);
      expect(other).toMatch(/^main\.bean:8 P0012 syntax error, unexpected /u);
    },
  );

  it("is refused on a file's first line", () => {
    expect(check(["#TODO", ...OPENS, ""].join("\n"))).toEqual([tagAt(1)]);
    expect(check(["*", ...OPENS, ""].join("\n"))).toEqual([loneAt(1, "*")]);
  });

  it("reports each invalid token after the tag, at its column", () => {
    const found = stockSyntaxErrors(
      { "main.bean": between("#TODO: reconcile with the bank statement") },
      "main.bean",
    );
    expect(found.map((e) => [e.line, e.column, e.message])).toEqual([
      [4, 1, `syntax error, unexpected TAG: ${TAG_LINE}`],
      [4, 8, "Invalid token: 'reconcile'"],
      [4, 18, "Invalid token: 'with'"],
      [4, 23, "Invalid token: 'the'"],
      [4, 27, "Invalid token: 'bank'"],
      [4, 32, "Invalid token: 'statement'"],
    ]);
  });

  it.each<[string, string[]]>([
    ['#a #b ^link 12 USD Assets:Cash key: 2 "s" TRUE ; c', []],
    ["#a,b", [invalidAt(4, "b")]],
    ["#a k: 1", [invalidAt(4, "k:")]],
    ["#a\tb", [invalidAt(4, "b")]],
    ['#TODO "string" x', [invalidAt(4, "x")]],
    ["#a .5", [invalidAt(4, ".5")]],
    ["#a X.", [invalidAt(4, "X.")]],
    ["#a USD.", [invalidAt(4, ".")]],
    [
      "#a 1,00",
      ["main.bean:4 P0012 ValueError: Invalid number format: '1,00'"],
    ],
  ])("reads the rest of the line as stock's lexer does: %j", (line, rest) => {
    expect(check(between(line))).toEqual([tagAt(4), ...rest]);
  });

  // w31-routine/269: the string runs on to the next quote, the transaction's, and
  // stock's lexer reads `x"` after it.
  it("reads a string that goes on past the line on into the lines below, as stock does", () => {
    expect(check(between('#TODO "open string'))).toEqual([
      tagAt(4),
      invalidAt(5, 'x"'),
    ]);
    expect(check(between('#TODO bad "open string'))).toEqual([
      tagAt(4),
      invalidAt(4, "bad"),
      invalidAt(5, 'x"'),
    ]);
  });

  // After a syntax error stock's parser reports nothing more until it has
  // shifted three tokens: the line's end, then one per blank or comment line.
  it.each<[string, string[], string[]]>([
    ["two in a row", ["#a", "#b"], [tagAt(4)]],
    ["two with one blank line between", ["#a", "", "#b"], [tagAt(4)]],
    ["two with a comment between", ["#a", "; c", "#b"], [tagAt(4)]],
    [
      "two with two blank lines between",
      ["#a", "", "", "#b"],
      [tagAt(4), tagAt(7)],
    ],
    [
      "two with two comments between",
      ["#a", "; c", "; d", "#b"],
      [tagAt(4), tagAt(7)],
    ],
    [
      "two with two skipped lines between",
      ["#a", "* h", "# x", "#b"],
      [tagAt(4), tagAt(7)],
    ],
    ["a lone mark, then a tag", ["*", "#a"], [loneAt(4, "*")]],
    [
      "a lone mark, two blank lines, then a tag",
      ["*", "", "", "#a"],
      [loneAt(4, "*"), tagAt(7)],
    ],
    [
      "an invalid token on a line stock's parser is quiet on",
      ["#a", "#b reconcile"],
      [tagAt(4), invalidAt(5, "reconcile")],
    ],
    ["an indented comment straight below", ["#a", "  ; c"], [tagAt(4)]],
    [
      "an indented comment one blank line below",
      ["#a", "", "  ; c"],
      [tagAt(4)],
    ],
    [
      "an indented comment two blank lines below",
      ["#a", "", "", "  ; c"],
      [
        tagAt(4),
        "main.bean:7 P0012 syntax error, unexpected INDENT: an indented line continues the dated directive straight above it, and none is open here (a blank line, a column-0 comment or a non-dated line closes it); start this line at column 1",
      ],
    ],
    [
      "a bare plugin one blank line below",
      ["#a", "", "plugin"],
      [
        tagAt(4),
        strayError(
          7,
          "EOL",
          "STRING",
          "a plugin is its module's name and an optional configuration, each a string, then at most a ; comment, so this one does not run",
        ),
      ],
    ],
  ])("reports %s as stock does", (_label, lines, expected) => {
    expect(check(between(lines.join("\n")))).toEqual(expected);
  });

  it("is reported again after a directive stock read clean", () => {
    expect(
      check(
        [
          ...OPENS,
          "#a",
          ...TRANSACTION,
          "#b",
          "2026-01-03 price USD 1 EUR",
          "#c",
          "",
        ].join("\n"),
      ),
    ).toEqual([tagAt(4), tagAt(8), tagAt(10)]);
  });

  it("drops a flagless header straight below it unheard, as stock's parser does", () => {
    const flagless = [
      '2026-01-03 "x"',
      "  Expenses:Food  1 USD",
      "  Assets:Cash",
    ];
    expect(check([...OPENS, "#a", ...flagless, ""].join("\n"))).toEqual([
      tagAt(4),
    ]);
    expect(check([...OPENS, "#a", "", ...flagless, ""].join("\n"))).toEqual([
      tagAt(4),
      strayError(
        6,
        "STRING",
        null,
        "a transaction has a flag (* or !) or txn after its date",
      ),
    ]);
  });

  it("is refused between two postings, where it ends the transaction", () => {
    expect(
      check(
        [
          ...OPENS,
          '2026-01-02 * "x"',
          "  Expenses:Food  1 USD",
          "#note",
          "  Assets:Cash",
          "",
        ].join("\n"),
      ),
    ).toEqual([tagAt(6)]);
  });

  it("reads a CRLF file's lines: a mark before the `\\r` is skipped", () => {
    expect(check(between("#\r").replace(/\n/gu, "\r\n"))).toEqual([]);
    expect(check(between("*").replace(/\n/gu, "\r\n"))).toEqual([]);
    expect(check(between("#TODO later").replace(/\n/gu, "\r\n"))).toEqual([
      tagAt(4),
      invalidAt(4, "later"),
    ]);
  });

  it("is checked in an included file", () => {
    const found = stockSyntaxErrors(
      {
        "main.bean": `include "b.bean"\n${OPENS.join("\n")}\n`,
        "b.bean": "2026-01-03 price USD 1 EUR\n#TODO\n",
        "loose.bean": "#never-loaded\n",
      },
      "main.bean",
    );
    expect(found.map((e) => [e.file, e.line, e.column])).toEqual([
      ["b.bean", 2, 1],
    ]);
  });

  it("leaves alone a line inside a multi-line string", () => {
    expect(
      check(
        [
          ...OPENS,
          '2026-01-02 note Assets:Cash "first',
          "#TODO",
          "*",
          '"',
          "",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it.each([
    "# comment",
    "#!shebang",
    "#+TITLE: x",
    "##x",
    "##",
    "#\tx",
    "#été",
    "# ",
    "* heading",
    "* ",
    "*bold*",
    "**",
    ":tag:",
    ":PROPERTIES:",
    "!bang",
    "&amp",
    "?q",
    "%pct",
    "; comment",
    ";",
  ])("leaves alone a line stock skips: %j", (line) => {
    expect(check(between(line))).toEqual([]);
  });

  it("is still read by the engine as a comment", () => {
    const { "main.bean": text } = parseableFiles(
      { "main.bean": between("#TODO reconcile\n*\n#") },
      "main.bean",
    );
    expect(text!.split("\n").slice(3, 6)).toEqual([
      ";TODO reconcile",
      ";",
      ";",
    ]);
  });
});

// w31-routine/269: stock's lexer reads the rest of a tag line as tokens. Its parser
// refuses the tag and drops each token after it until one a declaration
// starts with, so a dated directive after the tag is read with its indented
// lines; and a quote before one opens a string that runs to the next `"` in
// the file, and the lexer reads on from there. Each expectation is stock
// 3.2.3's `bean-check` on the same text, at its lines.
describe("a tag line stock reads tokens on", () => {
  const TAG_LINE =
    "a line that starts with # and a letter, a digit or one of -_/. starts with a tag, not a comment, and no entry starts with a tag; begin a comment with ; (or with # and a space)";
  const tagAt = (line: number) => strayError(line, "TAG", null, TAG_LINE);
  const invalidAt = (line: number, token: string) =>
    `main.bean:${line} P0012 Invalid token: '${token}'`;
  const LEDGER = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food:Coffee",
    "2026-01-01 open Equity:Opening",
    "",
  ];
  const COFFEE = [
    '2026-08-30 * "Coffee qa-20261202-r21"',
    "  Assets:Cash                 -4.50 USD",
    "  Expenses:Food:Coffee         4.50 USD",
    "",
    "2026-09-01 balance Assets:Cash  45.25 USD",
    "",
  ];
  /** `lines` from line 5, after the opens. */
  const ledger = (...lines: string[]) => [...LEDGER, ...lines].join("\n");

  it("reads a quote on it as a string that runs into the entry below (the note's repro A)", () => {
    const source = ledger(
      '#NOTE bought a 27" monitor, ask about the refund',
      ...COFFEE,
    );
    expect(check(source)).toEqual([
      tagAt(5),
      invalidAt(5, "bought"),
      invalidAt(5, "a"),
      invalidAt(6, "Coffee"),
      invalidAt(6, 'qa-20261202-r21"'),
    ]);
    const errors = stockSyntaxErrors({ "main.bean": source }, "main.bean");
    // The tag's error says what to write, and the words of the comment add
    // nothing; the entry the string runs into says where its quote came from.
    expect(errors.map((e) => [e.line, e.column, e.hint === null])).toEqual([
      [5, 1, true],
      [5, 7, true],
      [5, 14, true],
      [6, 15, false],
      [6, 22, false],
    ]);
    expect(errors[3]!.hint).toMatch(
      /^a " on the tag line above opened a string/u,
    );
  });

  it("runs its string over every line up to the next quote, an `open` included", () => {
    expect(
      check(
        ledger(
          '#NOTE bought a 27" monitor',
          "",
          "2026-08-30 open Expenses:Food:Tea",
          "",
          ...COFFEE,
        ),
      ),
    ).toEqual([
      tagAt(5),
      invalidAt(5, "bought"),
      invalidAt(5, "a"),
      invalidAt(9, "Coffee"),
      invalidAt(9, 'qa-20261202-r21"'),
    ]);
  });

  it("ends the string at a quote in a comment, and reads the lines below it", () => {
    expect(
      check(
        ledger(
          '#NOTE 27" monitor',
          '2026-08-29 open Assets:X ; 5" screen',
          "2026-08-30 open Assets:Y",
          ...COFFEE,
        ),
      ),
    ).toEqual([tagAt(5), invalidAt(6, "screen")]);
  });

  it.each<[string, string[]]>([
    // The note's repro B.
    ['#review 2026-08-30 * "Coffee qa-20261202-r21"', [tagAt(5)]],
    ['#done 2026-08-31 * "Coffee"', [tagAt(5)]],
    ['#a 2026-08-30 # "Coffee"', [tagAt(5)]],
    // Each token before the date is dropped; the lexer's errors stand.
    ['#review junk 2026-08-30 * "Coffee"', [tagAt(5), invalidAt(5, "junk")]],
    ['#review 5 "x" Assets:Cash #b 2026-08-30 * "Coffee"', [tagAt(5)]],
    // A date no flag or keyword follows starts nothing; a later one may.
    ['#TODO 2026-09-01 pay 2026-08-30 * "z"', [tagAt(5), invalidAt(5, "pay")]],
  ])(
    "reads a dated directive after the tag with its postings: %j",
    (line, errors) => {
      expect(
        check(
          ledger(
            line,
            "  Assets:Cash  -4.50 USD",
            "  Expenses:Food:Coffee  4.50 USD",
            "",
            "#b",
          ),
        ),
        // Stock's parser shifted the directive, so the tag two lines below it
        // is heard.
      ).toEqual([...errors, tagAt(9)]);
    },
  );

  it("reads a directive's string that runs on past the tag line as its own", () => {
    expect(
      check(
        ledger(
          '#a 2026-08-30 * "multi',
          'line"',
          "  Assets:Cash  -4.50 USD",
          "  Expenses:Food:Coffee  4.50 USD",
          "",
        ),
      ),
    ).toEqual([tagAt(5)]);
  });

  it("gives the engine's parse error on a directive after a tag way to stock's lexer, whose parser is quiet there", () => {
    const source = ledger(
      "#TODO 2026-09-01 close the account",
      "",
      "#TODO 2026-09-02 close",
      "",
      "",
      "#b",
    );
    const engineErrors = [5, 7].map((line) => ({
      message: "parse error: unexpected input",
      code: "P0012",
      phase: "parse",
      hint: null,
      file: "main.bean",
      line,
      column: 1,
      end_line: null,
      end_column: null,
      severity: "error",
    })) as unknown as Parameters<typeof stockSyntaxErrors>[2];
    const errors = stockSyntaxErrors(
      { "main.bean": source },
      "main.bean",
      engineErrors,
    );
    expect(
      errors.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
    ).toEqual([
      tagAt(5),
      invalidAt(5, "the"),
      invalidAt(5, "account"),
      // Quiet after the refused directive: two blank lines and it is heard.
      tagAt(10),
    ]);
    expect([...linesRestated(errors)]).toEqual([
      "main.bean\u00005",
      "main.bean\u00007",
    ]);
  });

  it.each([
    // An even number of quotes: the string closes on the line.
    '#NOTE the "Dell" monitor refund',
    // The tag swallows the date: nothing after it starts a declaration.
    "#2026-08-30 balance Assets:Cash 40.00 USD",
  ])("reads the line alone where nothing on it runs on: %j", (line) => {
    expect(check(ledger(line, ...COFFEE))).not.toContainEqual(
      expect.stringMatching(/^main\.bean:(?:[6-9]|1\d) /u),
    );
  });

  it.each([
    '# NOTE 27" monitor',
    '* NOTE 27" monitor',
    '!NOTE 27" monitor',
    ':NOTE 27" monitor',
    '%NOTE 27" monitor',
    '&NOTE 27" monitor',
    '?NOTE 27" monitor',
  ])("leaves a line stock skips with its quote alone: %j", (line) => {
    expect(check(ledger(line, ...COFFEE))).toEqual([]);
  });
});

// w31-routine/248: Beancount's lexer has two bool words, TRUE and FALSE. Any other
// spelling is its invalid token, running to the next whitespace, and its
// parser drops what holds it; the engine read a bool. Each expectation is
// stock 3.2.3's loader on the same text.
describe("a bool spelled true, True, false or False", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food",
    "",
  ];
  /** A transaction from line 4 with `meta` under its header. */
  const tagged = (meta: string) => [
    '2026-01-02 * "x"',
    `  ${meta}`,
    "  Assets:Cash  -1.00 USD",
    "  Expenses:Food  1.00 USD",
  ];
  const at = (...lines: string[]) => check([...OPENS, ...lines, ""].join("\n"));
  const bool = (line: number, token: string) =>
    `main.bean:${line} P0012 Invalid token: '${token}'`;

  it.each(["true", "True", "false", "False"])(
    "is refused as a transaction's metadata value: %s",
    (word) => {
      expect(at(...tagged(`qa-reviewed: ${word}`))).toEqual([bool(5, word)]);
    },
  );

  it.each<[string, string[], string[]]>([
    [
      "on a posting",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash  -1.00 USD",
        "    qa-ok: False",
        "  Expenses:Food  1.00 USD",
      ],
      [bool(6, "False")],
    ],
    ["as a custom value", ['2026-01-02 custom "x" true'], [bool(4, "true")]],
    [
      "among custom values",
      ['2026-01-02 custom "x" true "y" False 1 USD false'],
      [bool(4, "true"), bool(4, "False"), bool(4, "false")],
    ],
    [
      // Stock drops the open too; the posting to it is the engine's error.
      "on an open",
      [
        "2026-01-02 open Expenses:Tips USD",
        "  qa-tracked: true",
        '2026-01-03 * "x"',
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Tips  1.00 USD",
      ],
      [bool(5, "true")],
    ],
    [
      // The popmeta below is the engine's error, as it is stock's.
      "on a pushmeta",
      [
        "pushmeta qa-reviewed: False",
        ...tagged("qa-other: TRUE"),
        "popmeta qa-reviewed:",
      ],
      [bool(4, "False")],
    ],
    [
      "as a check_closing marker",
      [
        'plugin "beancount.plugins.check_closing"',
        '2026-01-02 * "x"',
        "  Assets:Cash  -1.00 USD",
        "    closing: true",
        "  Expenses:Food  1.00 USD",
      ],
      [bool(7, "true")],
    ],
    // Wherever stock's lexer meets one.
    [
      "after a header's strings",
      ['2026-01-02 * "x" true', "  Assets:Cash  -1.00 USD", "  Expenses:Food"],
      [bool(4, "true")],
    ],
    [
      "after a posting's amount",
      ['2026-01-02 * "x"', "  Assets:Cash  -1.00 USD true", "  Expenses:Food"],
      [bool(5, "true")],
    ],
    [
      "after an open's account",
      ["2026-01-02 open Assets:B true"],
      [bool(4, "true")],
    ],
    [
      "after a balance's amount",
      ["2026-01-02 balance Assets:Cash  0 USD true"],
      [bool(4, "true")],
    ],
    ["as an option's value", ['option "title" true'], [bool(4, "true")]],
    ["after a value", [...tagged('qa-reviewed: "x" true')], [bool(5, "true")]],
    [
      "twice",
      [...tagged("qa-reviewed: true true")],
      [bool(5, "true"), bool(5, "true")],
    ],
  ])("is refused %s", (_where, lines, expected) => {
    expect(at(...lines)).toEqual(expected);
  });

  it.each([
    ["true,", "true,"],
    ["trueX", "trueX"],
    ["trueUSD", "trueUSD"],
    ["true1", "true1"],
    ["true-1", "true-1"],
    ['true"x"', 'true"x"'],
    ["true;c", "true;c"],
    ["True.", "True."],
    ["true_x", "true_x"],
    ["truex", "truex"],
    ["true ; c", "true"],
    ["False\t", "False"],
  ])("runs the token to the next whitespace: %j", (value, token) => {
    expect(at(...tagged(`qa-reviewed: ${value}`))).toEqual([bool(5, token)]);
  });

  it("reports the word's column, and what to write instead", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": [...OPENS, ...tagged("qa-reviewed: true")].join("\n") },
      "main.bean",
    );
    expect(found?.column).toBe("  qa-reviewed: ".length + 1);
    expect(found?.hint).toMatch(/^a bool is TRUE or FALSE, in capitals/u);
  });

  it.each([
    "TRUE",
    "FALSE",
    "NULLX",
    "TRUEX",
    '"true"',
    '"x" ; true',
    "#true",
    "^true",
    "True:Cash",
    // Stock's invalid tokens the engine refuses itself.
    "yes",
    "null",
    "None",
    "foo",
    "tRUE",
    "untrue",
  ])("leaves alone what is no such word, or the engine's: %j", (value) => {
    expect(at(...tagged(`qa-reviewed: ${value}`))).toEqual([]);
  });

  it("leaves alone a key, a comment, a string and a line stock skips", () => {
    expect(
      at(
        '2026-01-02 * "x true"',
        "  ; qa-reviewed: true",
        '  qa-note: "first',
        " true",
        '  last"',
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Food  1.00 USD",
        "* true heading",
      ),
    ).toEqual([]);
    // A word at column 0 starts no value: stock's invalid token there is a
    // line of text's (w31-routine/270).
    expect(at("true")).toEqual([bool(4, "true")]);
    // `true:` is a key to stock's lexer: its syntax error, not this one.
    expect(at(...tagged("qa-reviewed: true:"))).toEqual([
      strayError(5, "KEY", AT_EOL, ENDS.value),
    ]);
  });

  it("reports nothing more from the directive stock drops", () => {
    expect(
      at(
        '2026-01-02 * "x"',
        '  qa-a: "1"',
        "  qa-reviewed: true",
        '  qa-a: "2"',
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Food  1.00 USD",
        "",
        "2026-01-02 commodity QAB",
        "  qa-listed: false",
        "2026-01-03 commodity QAB",
      ),
    ).toEqual([bool(6, "true"), bool(12, "false")]);
  });

  // w31-routine/593: colon-glued metadata values (`reviewed:true`,
  // `pushmeta reviewed:true`) and valid Unicode roots starting with
  // `True`/`False` (`Trueé:Cash`, `False日本:Sub`).
  it.each(["true", "True", "false", "False"])(
    "is refused when colon-glued on transaction metadata: %s",
    (word) => {
      const files = {
        "main.bean": [...OPENS, ...tagged(`reviewed:${word}`), ""].join("\n"),
      };
      const found = stockSyntaxErrors(files, "main.bean");
      expect(
        found.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
      ).toEqual([bool(5, word)]);
      expect(found[0]?.column).toBe("  reviewed:".length + 1);
      expect(found[0]?.hint).toMatch(/^a bool is TRUE or FALSE, in capitals/u);
    },
  );

  it.each<[string, string[], string[]]>([
    [
      "colon-glued on a posting",
      [
        '2026-01-02 * "Coffee"',
        "  Assets:Cash  -5 USD",
        "    reviewed:true",
        "  Expenses:Food  5 USD",
      ],
      [bool(6, "true")],
    ],
    [
      "colon-glued on a pushmeta",
      [
        "pushmeta reviewed:true",
        ...tagged("qa-other: TRUE"),
        "popmeta reviewed:",
      ],
      [bool(4, "true")],
    ],
    [
      "colon-glued on a tab-separated pushmeta",
      [
        "pushmeta\treviewed:False",
        ...tagged("qa-other: TRUE"),
        "popmeta reviewed:",
      ],
      [bool(4, "False")],
    ],
    [
      "colon-glued when the key itself is true",
      tagged("true:true"),
      [bool(5, "true")],
    ],
    [
      "colon-glued with a trailing bool on the same line",
      tagged("reviewed:true false"),
      [bool(5, "true"), bool(5, "false")],
    ],
    [
      "colon-glued with a trailing comment or punctuation",
      tagged("reviewed:true;c"),
      [bool(5, "true;c")],
    ],
    [
      "colon-glued capitalized bool with trailing colon",
      tagged("reviewed:True:"),
      [bool(5, "True:")],
    ],
    [
      "spaced capitalized bool with trailing colon",
      tagged("reviewed: True:"),
      [bool(5, "True:")],
    ],
    [
      "parenthesized bool in metadata",
      tagged("reviewed: (true)"),
      [bool(5, "true)")],
    ],
    [
      "glued after a custom directive string",
      ['2026-01-02 custom "x"true'],
      [bool(4, "true")],
    ],
    [
      "glued inside a posting cost spec",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash  -5 USD {true}",
        "  Expenses:Food  5 USD",
      ],
      [bool(5, "true}")],
    ],
  ])("is refused when %s", (_where, lines, expected) => {
    expect(at(...lines)).toEqual(expected);
  });

  it("leaves valid Unicode roots starting with True/False alone (w31-routine/593)", () => {
    const unicodeRoots = [
      'option "name_assets" "Trueé"',
      'option "name_expenses" "False日本"',
      "2026-01-01 open Trueé:Cash USD",
      "2026-01-01 open False日本:Sub USD",
      "pushmeta ref:Trueé:Cash",
      '2026-01-02 * "Coffee"',
      "  reviewed:Trueé:Cash",
      "  note: Trueé:Cash",
      "  Trueé:Cash  -5 USD",
      "  False日本:Sub  5 USD",
      "popmeta ref:",
      '2026-01-03 custom "x" Trueé:Cash',
      "",
    ].join("\n");
    const files = { "main.bean": unicodeRoots };
    expect(stockSyntaxErrors(files, "main.bean")).toEqual([]);
    expect(directivesStockDrops(files, "main.bean").size).toBe(0);
  });

  it("leaves colon-glued negative controls and account components alone (w31-routine/593)", () => {
    const clean = [
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Assets:True:Sub USD",
      "2026-01-01 open Assets:Cash:True USD",
      "2026-01-01 open Assets:Bank-True USD",
      "2026-01-01 open Expenses:Food USD",
      "* reviewed:true",
      "; reviewed:true",
      '2026-01-02 * "Coffee"',
      "  reviewed:TRUE",
      "  checked:FALSE",
      "  true: TRUE",
      '  note: "reviewed:true"',
      '  quoted:"reviewed:true"',
      '  multi: "first',
      "  reviewed:true",
      '  last"',
      "  ref:Assets:Cash:True",
      "  ; reviewed:true",
      "  Assets:Cash  -5 USD ; reviewed:true",
      "  Assets:True:Sub  2 USD",
      "  Assets:Cash:True  1 USD",
      "  Assets:Bank-True  1 USD",
      "  Expenses:Food  1 USD",
      "",
    ].join("\n");
    const files = { "main.bean": clean };
    expect(stockSyntaxErrors(files, "main.bean")).toEqual([]);
    expect(directivesStockDrops(files, "main.bean").size).toBe(0);
  });

  it("never drops a directive silently when engineChecked sees no engine error (w31-routine/593)", () => {
    const cases: Array<[string, string[], string[]]> = [
      [
        "unrecognized capitalized colon token in metadata",
        tagged("reviewed: Foo:"),
        [bool(5, "Foo:")],
      ],
      [
        "glued bool after balance currency",
        ["2026-01-02 balance Assets:Cash 0 USDtrue"],
        [bool(4, "true")],
      ],
      [
        "glued bool after posting currency",
        [
          '2026-01-02 * "x"',
          "  Assets:Cash  -5 USDtrue",
          "  Expenses:Food  5 USD",
        ],
        [bool(5, "true")],
      ],
      [
        "lowercase bool glued after account colon on open",
        ["2026-01-02 open Assets:Cash:true USD"],
        [strayError(4, "COLON", AT_EOL, ENDS.open), bool(4, "true")],
      ],
      [
        "lowercase bool glued after account colon on posting",
        [
          '2026-01-02 * "x"',
          "  Assets:Cash:true  -5 USD",
          "  Expenses:Food  5 USD",
        ],
        [strayError(5, "COLON", AFTER_UNITS, ENDS.posting), bool(5, "true")],
      ],
    ];
    for (const [_label, lines, expected] of cases) {
      const files = { "main.bean": [...OPENS, ...lines, ""].join("\n") };
      const checked = stockSyntaxErrors(files, "main.bean", [], true);
      expect(
        checked.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
      ).toEqual(expected);
      expect(
        directivesStockDrops(files, "main.bean", [], true).size,
      ).toBeGreaterThan(0);
    }
    // When the engine already refused the line, engineChecked keeps quiet so
    // the engine's error is not duplicated.
    const refused = {
      "main.bean": [...OPENS, ...tagged("reviewed: Foo:"), ""].join("\n"),
    };
    const withEngine = stockSyntaxErrors(
      refused,
      "main.bean",
      [engineRefusal(5)],
      true,
    );
    expect(
      withEngine.map((e) => `${e.file}:${e.line} ${e.code} ${e.message}`),
    ).toEqual([bool(5, "Foo:")]);
  });
});

// w31-routine/259: stock's lexer builds each date it reads with `datetime.date`, so a
// day the calendar lacks is its `ValueError`, wherever the date stands, and
// its parser drops what holds it; the engine read a metadata or `custom`
// value as `null` or a number, and a cost's date as the transaction's. Each
// expectation is stock 3.2.3's loader on the same text.
describe("a date that is no calendar day", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food",
    "",
  ];
  /** A transaction from line 4 with `meta` under its header. */
  const tagged = (meta: string) => [
    '2026-01-02 * "x"',
    `  ${meta}`,
    "  Assets:Cash  -1.00 USD",
    "  Expenses:Food  1.00 USD",
  ];
  const at = (...lines: string[]) => check([...OPENS, ...lines, ""].join("\n"));
  const DAY = "day is out of range for month";
  const MONTH = "month must be in 1..12";
  const refused = (line: number, reason: string) =>
    `main.bean:${line} P0012 ValueError: ${reason}`;

  it.each<[string, string[], string[]]>([
    [
      "as a transaction's metadata",
      tagged("due: 2026-02-30"),
      [refused(5, DAY)],
    ],
    [
      "as a placeholder",
      tagged("posted: 0000-00-00"),
      [refused(5, "year 0 is out of range")],
    ],
    [
      "on a posting",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash  -1.00 USD",
        "    due: 2026-04-31",
        "  Expenses:Food  1.00 USD",
      ],
      [refused(6, DAY)],
    ],
    [
      "as a custom value",
      ['2026-01-02 custom "budget" 2026-13-01'],
      [refused(4, MONTH)],
    ],
    [
      "among custom values",
      ['2026-01-02 custom "budget" 2026-13-01 "y" 0000-00-00 1 USD 2026-02-29'],
      [
        refused(4, MONTH),
        refused(4, "year 0 is out of range"),
        refused(4, DAY),
      ],
    ],
    [
      "as a cost's date",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash  1 QAX {6 USD, 2026-13-05}",
        "  Expenses:Food",
      ],
      [refused(5, MONTH)],
    ],
    [
      "first in a cost",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash  1 QAX {2026-13-05, 6 USD}",
        "  Expenses:Food",
      ],
      [refused(5, MONTH)],
    ],
    [
      "as the directive's own date",
      ['2026/02/30 * "x"', "  Assets:Cash  -1.00 USD", "  Expenses:Food"],
      [refused(4, DAY)],
    ],
    [
      // Stock drops the open too; the posting to it is the engine's error.
      "on an open",
      [
        "2026-01-02 open Expenses:Tips USD",
        "  since: 10000-01-01",
        '2026-01-03 * "x"',
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Tips  1.00 USD",
      ],
      [refused(5, "year 10000 is out of range")],
    ],
    [
      // The popmeta below is the engine's error, as it is stock's.
      "on a pushmeta",
      ["pushmeta due: 2026-02-30", ...tagged("other: TRUE"), "popmeta due:"],
      [refused(4, DAY)],
    ],
    [
      "on an event",
      ['2026-01-02 event "loc" "x"', "  when: 2026-02-29"],
      [refused(5, DAY)],
    ],
    // Where its grammar wants another token, the lexer's error stands alone.
    [
      "after a header's strings",
      [
        '2026-01-02 * "x" 2026-02-30',
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Food",
      ],
      [refused(4, DAY)],
    ],
    [
      "after a posting's amount",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash  -1.00 USD 2026-02-30",
        "  Expenses:Food",
      ],
      [refused(5, DAY)],
    ],
    [
      "after an open's account",
      ["2026-01-02 open Assets:B 2026-02-30"],
      [refused(4, DAY)],
    ],
    [
      "as a balance's amount",
      ["2026-01-02 balance Assets:Cash  2026-02-30 USD"],
      [refused(4, DAY)],
    ],
    ["as a price", ["2026-01-02 price QAX  2026-02-30 USD"], [refused(4, DAY)]],
    ["as an option's value", ['option "title" 2026-02-30'], [refused(4, DAY)]],
    [
      "after an option's value",
      ['option "title" "x" 2026-02-30'],
      [refused(4, DAY)],
    ],
    ["after a value", tagged("due: 2026-01-05 2026-02-30"), [refused(5, DAY)]],
    [
      "twice",
      tagged("due: 2026-02-30 2026-13-01"),
      [refused(5, DAY), refused(5, MONTH)],
    ],
    ["after a sign", tagged("due: -2026-02-30"), [refused(5, DAY)]],
    ["in parentheses", tagged("due: (2026-02-30)"), [refused(5, DAY)]],
    // w31-routine/609: colon-glued metadata dates (`  due:2026-02-30`,
    // posting-level `    due:2026-04-31`, `pushmeta due:2026-02-30`,
    // `  due:-2026-02-30`).
    [
      "colon-glued on a transaction",
      tagged("due:2026-02-30"),
      [refused(5, DAY)],
    ],
    [
      "colon-glued on a posting",
      [
        '2026-01-02 * "x"',
        "  Assets:Cash  -1.00 USD",
        "    due:2026-04-31",
        "  Expenses:Food  1.00 USD",
      ],
      [refused(6, DAY)],
    ],
    [
      "colon-glued on a pushmeta",
      ["pushmeta due:2026-02-30", ...tagged("other: TRUE"), "popmeta due:"],
      [refused(4, DAY)],
    ],
    ["colon-glued after a sign", tagged("due:-2026-02-30"), [refused(5, DAY)]],
  ])("is refused %s", (_where, lines, expected) => {
    expect(at(...lines)).toEqual(expected);
  });

  it("reports the date's column, and what to write instead", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": [...OPENS, ...tagged("due: 2026-02-30")].join("\n") },
      "main.bean",
    );
    expect(found?.column).toBe("  due: ".length + 1);
    expect(found?.hint).toBe(
      '2026-02-30 is no calendar day, so Beancount drops the entry or statement that holds it; write a real day as YYYY-MM-DD (such as 2026-02-28), or quote the value ("2026-02-30") to keep it as text',
    );
    const [glued] = stockSyntaxErrors(
      { "main.bean": [...OPENS, ...tagged("due:2026-02-30")].join("\n") },
      "main.bean",
    );
    expect(glued?.column).toBe("  due:".length + 1);
    expect(glued?.message).toBe(`ValueError: ${DAY}`);
  });

  it("leaves calendar days, strings, comments, accounts, tags and skipped lines", () => {
    expect(
      at(
        '2026-01-02 * "x 2026-02-30"',
        "  ; due: 2026-02-30",
        "  ; due:2026-02-30",
        '  quoted: "0000-00-00"',
        '  memo: "due:2026-02-30"',
        "  leap: 2024-02-29",
        "  padded: 2026-02-028",
        "  glued:02026-01-05",
        "  slash:2026/01/05",
        "  wrapped: 4294967297-01-01",
        "  acct: Assets:X-2026-02-30",
        "  due:Assets:2026-02-30",
        "  tag: #trip-2026-02-30",
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Food  1.00 USD",
        "* heading 2026-02-30",
        "; 2026-02-30",
        "; due:2026-02-30",
      ),
    ).toEqual([]);
  });

  it("is one invalid token with what runs into it", () => {
    expect(at(...tagged("due: true,2026-02-30"))).toEqual([
      invalid(5, "true,2026-02-30"),
    ]);
    // Single-character `a:` is an invalid token to stock (not KEY + COLON + DATE),
    // which the live engine itself refuses rather than refusedDates emitting ValueError.
    expect(at(...tagged("a:2026-02-30"))).toEqual([]);
  });

  it("reports nothing more from the directive stock drops", () => {
    expect(
      at(
        '2026-01-02 * "x"',
        '  qa-a: "1"',
        "  due: 2026-02-30",
        '  qa-a: "2"',
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Food  1.00 USD",
        "",
        "2026-01-02 commodity QAB",
        "  since: 2026-02-30",
        "2026-01-03 commodity QAB",
      ),
    ).toEqual([refused(6, DAY), refused(12, DAY)]);
  });
});

describe("a line the engine refuses itself", () => {
  // w31-routine/255. Each expectation is stock 3.2.3's for the same text; the line
  // under test is the one the engine raises its own parse error on.
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food",
    "",
  ];
  const engineError = (line: number, file = "main.bean") => ({
    message: "parse error: unexpected input",
    code: "P0012",
    phase: "parse" as const,
    hint: null,
    file,
    line,
    column: 1,
    end_line: null,
    end_column: null,
    severity: "error" as const,
  });
  /** The scan of `lines` after the opens, the engine refusing each of `refused` (counted from the first of `lines`). */
  const refusing = (lines: string[], ...refused: number[]) =>
    stockSyntaxErrors(
      { "main.bean": [...OPENS, ...lines, ""].join("\n") },
      "main.bean",
      refused.map((at) => engineError(at + OPENS.length)),
    ).map((e) => `${e.line}:${e.column} ${e.message}`);
  /** A transaction from line 4 with `meta` under its header, refused there. */
  const meta = (line: string) =>
    refusing(
      [
        '2026-02-01 * "probe"',
        line,
        "  Expenses:Food  10.00 USD",
        "  Assets:Cash  -10.00 USD",
      ],
      2,
    );
  /** A transaction from line 4 whose first posting is `line`, refused there. */
  const posting = (line: string) =>
    refusing(['2026-02-01 * "probe"', line, "  Assets:Cash  -10.00 USD"], 2);
  const invalid = (column: number, token: string) =>
    `5:${column} Invalid token: '${token}'`;
  const OPENING = (column: number, token: string) =>
    `5:${column} syntax error, unexpected ${token}, expecting end of file or EOL or TAG or LINK: a line in an entry starts with a flag, an account, a key and its colon, or a tag or a link`;

  it.each<[string, string[]]>([
    ["  source: bank", [invalid(11, "bank")]],
    ["  note: two words", [invalid(9, "two"), invalid(13, "words")]],
    ["  inv: 123abc", [invalid(11, "abc")]],
    ["  kk: null", [invalid(7, "null")]],
    ["  kk: None", [invalid(7, "None")]],
    ['  k: "x"', [invalid(3, "k:")]],
    ['  Source: "x"', [invalid(3, "Source:")]],
    ["  hello world", [invalid(3, "hello"), invalid(9, "world")]],
    ['  source: "bank" extra', [invalid(18, "extra")]],
    ["  ref = 5", [invalid(3, "ref"), invalid(7, "=")]],
    ["  ref: café", [invalid(8, "café")]],
    ["  - note", [OPENING(3, "MINUS")]],
    ["  5 USD", [OPENING(3, "NUMBER")]],
    ["  + x", [OPENING(3, "PLUS"), invalid(5, "x")]],
    ["  txn", [OPENING(3, "TXN")]],
    ["  NULL", [OPENING(3, "NONE")]],
  ])("reads stock's words on a refused metadata line: %s", (line, expected) => {
    expect(meta(line)).toEqual(expected);
  });

  it.each<[string, string[]]>([
    ["  Expenses:Food  10.00 USD extra", [invalid(28, "extra")]],
    ["  Expenses:Food  10.00 usd", [invalid(24, "usd")]],
    ["  Expenses:Food  $10.00", [invalid(18, "$10.00")]],
    ["  Expenses:Food  €10.00", [invalid(18, "€10.00")]],
    [
      "  Expenses:Food  10,00 USD",
      ["5:18 ValueError: Invalid number format: '10,00'"],
    ],
    ["  expenses:food  10.00 USD", [invalid(12, "food")]],
  ])("reads stock's words on a refused posting: %s", (line, expected) => {
    expect(posting(line)).toEqual(expected);
  });

  it("reads them on a refused header, and on a posting's metadata", () => {
    expect(
      refusing(
        [
          '2026-02-01 * "probe" extra',
          "  Expenses:Food  10.00 USD",
          "    ref: abc",
          "  Assets:Cash  -10.00 USD",
        ],
        1,
        3,
      ),
    ).toEqual(["4:22 Invalid token: 'extra'", "6:10 Invalid token: 'abc'"]);
  });

  it("reports each refused line's invalid tokens, and the first syntax error only", () => {
    expect(
      refusing(
        [
          '2026-02-01 * "probe"',
          "  source: bank",
          "  - note",
          "  Expenses:Food  10.00 USD",
          "  hello world",
          "  Assets:Cash  -10.00 USD",
        ],
        2,
        3,
        5,
      ),
    ).toEqual([
      invalid(11, "bank"),
      "8:3 Invalid token: 'hello'",
      "8:9 Invalid token: 'world'",
    ]);
    expect(
      refusing(
        [
          '2026-02-01 * "probe"',
          "  - note",
          "  Expenses:Food  10.00 USD",
          "  5 USD",
          "  Assets:Cash  -10.00 USD",
        ],
        2,
        4,
      ),
    ).toEqual([OPENING(3, "MINUS")]);
  });

  it("reads a refused line of any dated directive, the opening rule a transaction's only", () => {
    expect(
      refusing(["2026-02-01 open Assets:Bank usd", "  - note"], 1, 2),
    ).toEqual(["4:29 Invalid token: 'usd'"]);
  });

  it("adds nothing where the engine refused no line, or where stock's lexer reads every token", () => {
    expect(
      refusing([
        '2026-02-01 * "probe"',
        "  source: bank",
        "  Expenses:Food  10.00 USD",
        "  Assets:Cash  -10.00 USD",
      ]),
    ).toEqual([]);
    expect(meta('  source: "bank"')).toEqual([]);
    expect(posting("  ! Expenses:Food  10.00 USD")).toEqual([]);
    expect(posting("  !Expenses:Food  10.00 USD")).toEqual([]);
    expect(meta("  #tag ^link")).toEqual([]);
    expect(meta("  ; a comment: bank")).toEqual([]);
    expect(posting("  Expenses:Food  10.00 USD ; usd")).toEqual([]);
  });

  it("does not read a refused line inside a multi-line string", () => {
    expect(
      refusing(
        [
          '2026-02-01 * "probe" "two',
          'lines of bank" ',
          "  Expenses:Food  10.00 USD",
          "  Assets:Cash  -10.00 USD",
        ],
        2,
      ),
    ).toEqual([]);
  });

  it("reports an invalid token the scan already reads once", () => {
    expect(meta("  qa-reviewed: true")).toEqual(["5:16 Invalid token: 'true'"]);
  });

  it("marks what stands in for the engine's own error on the line, and nothing else", () => {
    const errors = stockSyntaxErrors(
      {
        "main.bean": [
          ...OPENS,
          '2026-02-01 * "probe"',
          "  source: bank",
          "  qa-reviewed: true",
          "  Expenses:Food  10.00 USD",
          "  Assets:Cash  -10.00 USD",
          "",
        ].join("\n"),
      },
      "main.bean",
      [engineError(5)],
    );
    expect(
      errors.map((e) => [e.line, restatesEngineParseError(e), e.hint !== null]),
    ).toEqual([
      [5, true, true],
      [6, false, true],
    ]);
  });
});

// w31-routine/266: stock's lexer opens a string only where a token starts and the
// string closes, so a `"` it reaches inside an invalid token is part of it.
// The engine is handed none of what holds one, and these are stock's words
// for it. Every row is what stock 3.2.3's `bean-check` says for the same text.
describe("a quote stock's lexer reads inside an invalid token", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food",
  ];
  const ledger = (...lines: string[]) =>
    [
      ...OPENS,
      ...lines,
      "",
      '2026-01-03 * "Cafe" "Coffee"',
      "  Assets:Cash  -4.50 USD",
      "  Expenses:Food",
      "",
    ].join("\n");

  it.each<[string, string[], string[]]>([
    [
      "after a word",
      [
        '2026-01-02 * "BESTBUY" "Dell 27" Monitor"',
        "  Expenses:Food  1 USD",
        "  Assets:Cash",
      ],
      [invalid(3, 'Monitor"')],
    ],
    [
      "after $",
      ['2026-01-02 * "Store" $5"', "  Expenses:Food  1 USD", "  Assets:Cash"],
      [invalid(3, '$5"')],
    ],
    [
      "in metadata",
      [
        '2026-01-02 * "Store" "x"',
        '  memo: "Dell 27" Monitor"',
        "  Expenses:Food  1 USD",
        "  Assets:Cash",
      ],
      [invalid(4, 'Monitor"')],
    ],
    [
      "in a note",
      ['2026-01-02 note Assets:Cash "bought a 27" monitor"'],
      [invalid(3, 'monitor"')],
    ],
    [
      "in an event",
      ['2026-01-02 event "location" "Joe"s place"'],
      [invalid(3, "s"), invalid(3, 'place"')],
    ],
    [
      "in an option",
      ['option "title" "Joe"s Books"'],
      [invalid(3, "s"), invalid(3, 'Books"')],
    ],
    [
      "after a posting's amount",
      [
        '2026-01-02 * "Store" "x"',
        '  Expenses:Food  1 USD Monitor"',
        "  Assets:Cash",
      ],
      [invalid(4, 'Monitor"')],
    ],
    [
      "an even number of them",
      [
        '2026-01-02 * "Cinema" "Movie "Up" tickets"',
        "  Expenses:Food  1 USD",
        "  Assets:Cash",
      ],
      [invalid(3, 'Up"'), invalid(3, 'tickets"')],
    ],
    [
      "a string a \\ ends its line in",
      [
        '2026-01-02 * "Shop" "first line \\',
        'second line"',
        "  Expenses:Food  1 USD",
        "  Assets:Cash",
      ],
      [
        invalid(3, '"first'),
        invalid(3, "line"),
        invalid(3, "\\"),
        invalid(4, "second"),
        invalid(4, 'line"'),
      ],
    ],
    [
      "a column-0 line",
      ['Joe"s', "  Expenses:Food  1 USD"],
      [invalid(3, 'Joe"s')],
    ],
    [
      "an indented line no directive holds",
      ["", '  memo: "Dell 27" Monitor"'],
      [
        "main.bean:4 P0012 syntax error, unexpected INDENT: an indented line continues the dated directive straight above it, and none is open here (a blank line, a column-0 comment or a non-dated line closes it); start this line at column 1",
        invalid(4, 'Monitor"'),
      ],
    ],
  ])("is stock's invalid token, %s", (_where, lines, errors) => {
    expect(check(ledger(...lines))).toEqual(errors);
  });

  it("reads the strings below it as stock does: a later true or 2026-02-30 in one is no token", () => {
    expect(
      check(
        ledger(
          '2026-01-02 * "Shop" "first line \\',
          'second line"',
          "  Expenses:Food  1 USD",
          "  Assets:Cash",
          '2026-01-02 * "Landlord" "rent, paid: true"',
          "  Expenses:Food  1 USD",
          "  Assets:Cash",
          '2026-01-02 * "Landlord" "rent for 2026-02-30 period"',
          "  Expenses:Food  1 USD",
          "  Assets:Cash",
        ),
      ),
    ).toEqual([
      invalid(3, '"first'),
      invalid(3, "line"),
      invalid(3, "\\"),
      invalid(4, "second"),
      invalid(4, 'line"'),
    ]);
  });

  it("tells how to write a quote inside a string", () => {
    const [found] = stockSyntaxErrors(
      { "main.bean": '2026-01-02 * "BESTBUY" "Dell 27" Monitor"\n' },
      "main.bean",
    );
    expect([found?.column, found?.hint]).toEqual([
      34,
      expect.stringContaining('write a quote as \\" ("Dell 27\\" Monitor")'),
    ]);
  });

  it("hands the engine none of what holds one", () => {
    const files = {
      "main.bean": ledger(
        '2026-01-02 * "BESTBUY" "Dell 27" Monitor"',
        "  Expenses:Food  1 USD",
        "  Assets:Cash",
      ),
    };
    expect(
      parseableFiles(files, "main.bean")["main.bean"]!.split("\n").slice(2, 5),
    ).toEqual(["", "", ""]);
  });
});

describe("a column-0 line of text that starts no entry", () => {
  // w31-routine/270. Each expectation is stock 3.2.3's for the same text. Where the
  // line's first token is one stock's lexer refuses, its parser drops the
  // dated directive straight above it too (`withoutDirectivesAboveRefusedLines`).
  const COFFEE = [
    '2026-08-30 * "Coffee qa"',
    "  Assets:Cash  -4.50 USD",
    "  Expenses:Food:Coffee  4.50 USD",
  ];
  const scan = (...lines: string[]) =>
    stockSyntaxErrors({ "main.bean": [...lines, ""].join("\n") }, "main.bean");
  /** Each error as `line:column message`, a syntax error's hint cut. */
  const read = (...lines: string[]) =>
    scan(...lines).map(
      (e) =>
        `${e.line}:${e.column} ${e.message.replace(/: a line at column 1.*$/u, "")}`,
    );
  const invalid = (line: number, column: number, token: string) =>
    `${line}:${column} Invalid token: '${token}'`;
  const unexpected = (line: number, token: string) =>
    `${line}:1 syntax error, unexpected ${token}`;
  const RECEIPT = (line: number) => [
    invalid(line, 1, "remember"),
    invalid(line, 10, "to"),
    invalid(line, 13, "ask"),
    invalid(line, 17, "for"),
    invalid(line, 21, "a"),
    invalid(line, 23, "receipt"),
  ];

  it("reports each token stock's lexer refuses, and says the entry above is dropped (repro A)", () => {
    const errors = scan(...COFFEE, "remember to ask for a receipt");
    expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual(
      RECEIPT(4),
    );
    expect(errors[0]?.hint).toMatch(
      /^Beancount cannot read the token this line starts with, so it drops the entry straight above the line too/u,
    );
    expect(errors[1]?.hint).toMatch(/^a line at column 1 starts an entry/u);
    expect([...linesRestated(errors)]).toEqual(["main.bean\u00004"]);
  });

  it("reports the same tokens after a blank line, with no entry dropped", () => {
    const errors = scan(...COFFEE, "", "remember to ask for a receipt");
    expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual(
      RECEIPT(5),
    );
    expect(errors.map((e) => e.hint)).toEqual(
      errors.map(() => expect.stringMatching(/^a line at column 1/u)),
    );
  });

  it.each<[string, string[]]>([
    ["Amex card", [invalid(4, 1, "Amex"), invalid(4, 6, "card")]],
    ["Paid", [invalid(4, 1, "Paid")]],
    ["$4.50 paid", [invalid(4, 1, "$4.50"), invalid(4, 7, "paid")]],
    ["café receipt", [invalid(4, 1, "café"), invalid(4, 6, "receipt")]],
    ["= x", [invalid(4, 1, "="), invalid(4, 3, "x")]],
    ["remember ; this", [invalid(4, 1, "remember")]],
    ["^ x", [invalid(4, 1, "^"), invalid(4, 3, "x")]],
    [
      "1,00 coffee",
      [
        "4:1 ValueError: Invalid number format: '1,00'",
        invalid(4, 6, "coffee"),
      ],
    ],
    ["true story", [invalid(4, 1, "true"), invalid(4, 6, "story")]],
    [".50 paid", [invalid(4, 1, ".50"), invalid(4, 5, "paid")]],
    [" x", [invalid(4, 1, " x")]],
  ])(
    "reads stock's lexer errors on a line it refuses the start of: %j",
    (line, errors) => {
      expect(read(...COFFEE, line)).toEqual(errors);
    },
  );

  it.each<[string, string[]]>([
    [
      "TODO check this",
      [
        unexpected(4, "CURRENCY"),
        invalid(4, 6, "check"),
        invalid(4, 12, "this"),
      ],
    ],
    [
      "PAID with amex",
      [
        unexpected(4, "CURRENCY"),
        invalid(4, 6, "with"),
        invalid(4, 11, "amex"),
      ],
    ],
    ["12 coffees", [unexpected(4, "NUMBER"), invalid(4, 4, "coffees")]],
    ["- reimbursable", [unexpected(4, "MINUS"), invalid(4, 3, "reimbursable")]],
    [
      "(reimbursable)",
      [unexpected(4, "LPAREN"), invalid(4, 2, "reimbursable)")],
    ],
    [
      "https://example.com/receipt",
      [unexpected(4, "KEY"), invalid(4, 9, "example.com/receipt")],
    ],
    ["Assets:Cash", [unexpected(4, "ACCOUNT")]],
    ["Assets:Cash  -4.50 USD", [unexpected(4, "ACCOUNT")]],
    ["TRUE", [unexpected(4, "BOOL")]],
    ["NULL x", [unexpected(4, "NONE"), invalid(4, 6, "x")]],
    ["X", [unexpected(4, "CAPITAL")]],
    ["open Assets:Cash", [unexpected(4, "OPEN")]],
    [
      "notes about x",
      [
        unexpected(4, "NOTE"),
        invalid(4, 5, "s"),
        invalid(4, 7, "about"),
        invalid(4, 13, "x"),
      ],
    ],
    ['"quoted" text', [unexpected(4, "STRING"), invalid(4, 10, "text")]],
    ["@ home", [unexpected(4, "AT"), invalid(4, 3, "home")]],
    ["{ x }", [unexpected(4, "LCURL"), invalid(4, 3, "x")]],
    [", x", [unexpected(4, "COMMA"), invalid(4, 3, "x")]],
    ["| x", [unexpected(4, "PIPE"), invalid(4, 3, "x")]],
    ["~ x", [unexpected(4, "TILDE"), invalid(4, 3, "x")]],
    ["^link more", [unexpected(4, "LINK"), invalid(4, 7, "more")]],
    // A declaration's start, then a token stock's lexer refuses: its
    // parser shifts the first and says nothing of its own.
    ["optional text", [invalid(4, 7, "al"), invalid(4, 10, "text")]],
    ["includes tip", [invalid(4, 8, "s"), invalid(4, 10, "tip")]],
    ["2026-08-30x y", [invalid(4, 11, "x"), invalid(4, 13, "y")]],
  ])(
    "reads stock's syntax error on a line whose first token it reads: %j",
    (line, errors) => {
      expect(read(...COFFEE, line)).toEqual(errors);
    },
  );

  it("reports no syntax error while stock's parser is quiet after the line above", () => {
    expect(read(...COFFEE, "", "TODO x", "TODO y", "", "", "TODO z")).toEqual([
      unexpected(5, "CURRENCY"),
      invalid(5, 6, "x"),
      invalid(6, 6, "y"),
      unexpected(9, "CURRENCY"),
      invalid(9, 6, "z"),
    ]);
    // The engine's own error on each such line gives way, said or not.
    expect([...linesRestated(scan(...COFFEE, "", "TODO x", "TODO y"))]).toEqual(
      ["main.bean\u00005", "main.bean\u00006"],
    );
  });

  it("leaves to the engine a declaration's start stock reads on", () => {
    expect(read(...COFFEE, "2026-08-30USD")).toEqual([]);
    expect([...linesRestated(scan(...COFFEE, "2026-08-30USD"))]).toEqual([]);
  });

  it("reads none of the keys, tags and commodity of a directive stock drops for the line below", () => {
    const transaction = [
      '2026-08-30 * "Coffee qa"',
      '  k1: "a"',
      '  k1: "b"',
      "  Assets:Cash  -4.50 USD",
      "  Expenses:Food:Coffee  4.50 USD",
      '    k2: "a"',
      '    k2: "b"',
      "  #late",
    ];
    expect(read(...transaction, "remember")).toEqual([
      invalid(9, 1, "remember"),
    ]);
    expect(read(...transaction, "", "remember")).toEqual([
      "1:1 Duplicate metadata field on entry: k1",
      "1:1 Duplicate posting metadata field: k2",
      "1:1 Tags or links not allowed after first Posting: TagsLinks(tags={'late'}, links=set())",
      invalid(10, 1, "remember"),
    ]);
    const commodities = [
      "2026-01-01 commodity USD",
      "2026-08-30 commodity USD",
    ];
    expect(read(...commodities, "remember")).toEqual([
      invalid(3, 1, "remember"),
    ]);
    expect(read(...commodities, "", "remember")).toEqual([
      invalid(4, 1, "remember"),
      "2:1 Duplicate commodity directives for 'USD'",
    ]);
  });

  it("reads each token stock's lexer refuses in the directive it drops, which the engine is handed blank", () => {
    expect(read(...COFFEE, '    k: "v"', "remember")).toEqual([
      invalid(4, 5, "k:"),
      invalid(5, 1, "remember"),
    ]);
  });

  it("still reports what stock says as it reads the directive: a pipe", () => {
    expect(
      read(
        '2026-08-30 * "Coffee" | "qa"',
        "  Assets:Cash  -4.50 USD",
        "  Expenses:Food:Coffee  4.50 USD",
        "remember",
      ),
    ).toEqual(["1:23 Pipe symbol is deprecated.", invalid(4, 1, "remember")]);
  });

  // w31-routine/344: the engine raises its errors in a directive dropped for the line
  // below as it reads the directive alone (`directivesAboveRefusedLineErrors`);
  // here they are given, as the load locates them.
  /** The scan of `lines` and the line of text below them, the engine refusing `refused` (from 1). */
  const droppedAbove = (refused: number, ...lines: string[]) =>
    stockSyntaxErrors(
      { "main.bean": [...lines, "remember to ask", ""].join("\n") },
      "main.bean",
      [engineRefusal(refused)],
    );
  const ASK = [
    invalid(4, 1, "remember"),
    invalid(4, 10, "to"),
    invalid(4, 13, "ask"),
  ];

  it.each<[string, string, string, string]>([
    [
      "a number expression's ( never closed",
      '2026-08-30 * "Coffee qa"',
      "  Expenses:Food  (4.50 USD",
      "2:24 syntax error, unexpected CURRENCY",
    ],
    [
      "an operator with no number after it",
      '2026-08-30 * "Coffee qa"',
      "  Expenses:Food  4.50 + USD",
      "2:25 syntax error, unexpected CURRENCY, expecting PLUS or MINUS or LPAREN or NUMBER",
    ],
    [
      "a number after the header's strings",
      '2026-08-30 * "Coffee qa" 12',
      "  Expenses:Food  4.50 USD",
      "1:26 syntax error, unexpected NUMBER, expecting end of file or EOL or TAG or LINK",
    ],
  ])(
    "keeps stock's words for the first error of a directive dropped for the line below, the engine's there giving way: %s",
    (_, header, posting, stock) => {
      const refused = header.endsWith(" 12") ? 1 : 2;
      const errors = droppedAbove(refused, header, posting, "  Assets:Cash");
      expect(
        errors.map(
          (e) =>
            `${e.line}:${e.column} ${e.message.replace(/^(syntax error, [^:]*): .*$/u, "$1")}`,
        ),
      ).toEqual([stock, ...ASK]);
      expect([...linesRestated(errors)]).toEqual([
        `main.bean\u0000${refused}`,
        "main.bean\u00004",
      ]);
    },
  );

  it.each([
    "  Expenses:Food:Coffee  4.50 USD 2.00",
    "  Expenses:Food  4.50 USD {",
  ])(
    "leaves the engine's error standing in a directive dropped for the line below where stock's words are not the scan's: %j",
    (posting) => {
      const errors = droppedAbove(
        2,
        '2026-08-30 * "Coffee qa"',
        posting,
        "  Assets:Cash",
      );
      expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual(
        ASK,
      );
      expect([...linesRestated(errors)]).toEqual(["main.bean\u00004"]);
      expect(errors.some(restatesEngineParseError)).toBe(false);
    },
  );
});

// w31-routine/299: a quote on a line whose first token stock's parser refuses (a
// line of text, or an indented line no dated directive holds) opens a string
// that runs to the next `"` in the file, which the parser drops with the
// line. The entry it runs into is dropped, and its closing quote lands in an
// invalid token. Each expectation is stock 3.2.3's `bean-check` on the same
// text, at its lines.
describe("a string a line stock's parser refuses opens", () => {
  const COSTCO = [
    '2026-08-30 * "Costco" "monitor"',
    "  Liabilities:Card  -10.00 USD",
    "  Expenses:Home  10.00 USD",
  ];
  const BAKERY = [
    '2026-08-31 * "Bakery" "bread"',
    "  Assets:Cash  -3.00 USD",
    "  Expenses:Food  3.00 USD",
    "",
    '2026-09-01 * "Market" "apples"',
    "  Assets:Cash  -2.00 USD",
    "  Expenses:Food  2.00 USD",
  ];
  const scan = (...lines: string[]) =>
    stockSyntaxErrors({ "main.bean": [...lines, ""].join("\n") }, "main.bean");
  /** Each error as `line:column message`, what follows stock's words cut. */
  const read = (...lines: string[]) =>
    scan(...lines).map(
      (e) =>
        `${e.line}:${e.column} ${e.message.replace(/^(syntax error, unexpected [A-Z]+): .*$/u, "$1")}`,
    );
  const invalid = (line: number, column: number, token: string) =>
    `${line}:${column} Invalid token: '${token}'`;

  it("reads the line's words and the token its string runs into (the note's repro)", () => {
    const errors = scan(
      ...COSTCO,
      "",
      'Returned the 27" monitor, refund pending',
      "",
      ...BAKERY,
    );
    expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      invalid(5, 1, "Returned"),
      invalid(5, 10, "the"),
      invalid(7, 15, 'Bakery"'),
    ]);
    // The line's words read as any line of text's; the entry the string runs
    // into says where its quote came from.
    expect(errors.map((e) => e.hint)).toEqual([
      expect.stringMatching(/^a line at column 1 starts an entry/u),
      expect.stringMatching(/^a line at column 1 starts an entry/u),
      expect.stringMatching(
        /^a " on a line of text above, which no entry holds, opened a string/u,
      ),
    ]);
  });

  it("says the entry straight above the line is dropped too", () => {
    const errors = scan(...COSTCO, 'Returned the 27" monitor', "", ...BAKERY);
    expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      invalid(4, 1, "Returned"),
      invalid(4, 10, "the"),
      invalid(6, 15, 'Bakery"'),
    ]);
    expect(errors[0]!.hint).toMatch(
      /^Beancount cannot read the token this line starts with, so it drops the entry straight above/u,
    );
  });

  it.each<[string, string[], string[]]>([
    [
      "a number",
      ['27" monitor returned'],
      ["1:1 syntax error, unexpected NUMBER", invalid(3, 15, 'Bakery"')],
    ],
    [
      "an account",
      ['Assets:Cash "short by 27'],
      ["1:1 syntax error, unexpected ACCOUNT", invalid(3, 15, 'Bakery"')],
    ],
    [
      "a closed string",
      ['"Returned" the 27" monitor'],
      [
        "1:1 syntax error, unexpected STRING",
        invalid(1, 12, "the"),
        invalid(3, 15, 'Bakery"'),
      ],
    ],
    [
      "an indented line after a blank one",
      ["", '  Returned the 27" monitor'],
      [
        "2:1 syntax error, unexpected INDENT",
        invalid(2, 3, "Returned"),
        invalid(2, 12, "the"),
        invalid(4, 15, 'Bakery"'),
      ],
    ],
    [
      "an indented line under a statement",
      ['option "title" "x"', '  Returned the 27" monitor'],
      [
        "2:1 syntax error, unexpected INDENT",
        invalid(2, 3, "Returned"),
        invalid(2, 12, "the"),
        invalid(4, 15, 'Bakery"'),
      ],
    ],
    [
      "an indented line under a line of text",
      ["Returned the monitor", '  memo: "27'],
      [
        invalid(1, 1, "Returned"),
        invalid(1, 10, "the"),
        invalid(1, 14, "monitor"),
        invalid(4, 15, 'Bakery"'),
      ],
    ],
    [
      "an indented line its quote starts",
      ["", '  "Returned the monitor'],
      ["2:1 syntax error, unexpected INDENT", invalid(4, 15, 'Bakery"')],
    ],
  ])("reads one a line starting with %s opens", (_start, lines, errors) => {
    expect(read(...lines, "", ...BAKERY)).toEqual(errors);
  });

  it("reads a string a line's first quote opens where it closes", () => {
    const errors = scan(...COSTCO, '"multi', 'line" more', "", ...BAKERY);
    expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      expect.stringMatching(
        /^5:5 syntax error, unexpected STRING: the " that starts a line above opened a string/u,
      ),
      invalid(5, 7, "more"),
    ]);
  });

  it("says nothing of an indented line the string runs over", () => {
    // Its lines are one token to stock's lexer, and no line ends in between.
    expect(
      read(
        "",
        'Returned the 27" monitor',
        "",
        "2026-08-31 open Assets:Wallet USD",
        '  name: "Wallet"',
        "",
        ...BAKERY,
      ),
    ).toEqual([
      invalid(2, 1, "Returned"),
      invalid(2, 10, "the"),
      invalid(5, 10, 'Wallet"'),
    ]);
  });
});

// w31-routine/301: stock's parser reads a declaration past the words it refuses on a
// line (w31-routine/285), and a string in it that its line does not close runs to the
// next `"` in the file, the next header's first quote, so the closing quote
// lands in an invalid token and the declaration and that entry are dropped.
// The engine is handed none of either; what stock says of the line's words is
// what it says of any line of text's. Each expectation is stock 3.2.3's
// `bean-check` on the same text, at its lines.
describe("a string a declaration read past a refused word opens", () => {
  const COSTCO = [
    '2026-08-29 * "Costco" "monitor"',
    "  Liabilities:Card  -10.00 USD",
    "  Expenses:Home  10.00 USD",
  ];
  const CAFE = ["  Assets:Cash  -4.50 USD", "  Expenses:Food  4.50 USD"];
  const BAKERY = [
    '2026-08-31 * "Bakery" "bread"',
    "  Assets:Cash  -3.00 USD",
    "  Expenses:Food  3.00 USD",
    "",
    '2026-09-01 * "Market" "apples"',
    "  Assets:Cash  -2.00 USD",
    "  Expenses:Food  2.00 USD",
  ];
  const scan = (...lines: string[]) =>
    stockSyntaxErrors({ "main.bean": [...lines, ""].join("\n") }, "main.bean");
  /** Each error as `line:column message`, what follows stock's words cut. */
  const read = (...lines: string[]) =>
    scan(...lines).map(
      (e) =>
        `${e.line}:${e.column} ${e.message.replace(/^(syntax error, unexpected [A-Z]+): .*$/u, "$1")}`,
    );
  const invalid = (line: number, column: number, token: string) =>
    `${line}:${column} Invalid token: '${token}'`;

  it("reads the line's words as a line of text's, and the token its narration runs into (the note's repro)", () => {
    const errors = scan(
      ...COSTCO,
      "",
      'old 2026-08-30 * "Cafe" "Latte',
      ...CAFE,
      "",
      ...BAKERY,
    );
    expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      invalid(5, 1, "old"),
      invalid(9, 15, 'Bakery"'),
    ]);
    expect(errors.map((e) => e.hint)).toEqual([
      expect.stringMatching(/^a line at column 1 starts an entry/u),
      expect.stringMatching(/^Beancount opens a string only where a token/u),
    ]);
  });

  it("says the entry straight above the line is dropped too", () => {
    const errors = scan(
      ...COSTCO,
      'old 2026-08-30 * "Cafe" "Latte',
      ...CAFE,
      "",
      ...BAKERY,
    );
    expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      invalid(4, 1, "old"),
      invalid(8, 15, 'Bakery"'),
    ]);
    expect(errors[0]!.hint).toMatch(
      /^Beancount cannot read the token this line starts with, so it drops the entry straight above/u,
    );
  });

  it.each<[string, string[], string[]]>([
    [
      "//",
      ['// 2026-08-30 * "Cafe" "Latte'],
      ["2:1 syntax error, unexpected SLASH"],
    ],
    [
      "a tag",
      ['#review 2026-08-30 * "Cafe" "Latte'],
      ["2:1 syntax error, unexpected TAG"],
    ],
    [
      "two words",
      ['x y 2026-08-30 * "Cafe" "Latte'],
      [invalid(2, 1, "x"), invalid(2, 3, "y")],
    ],
    [
      "an indent",
      ['  2026-08-30 * "Cafe" "Latte'],
      ["2:1 syntax error, unexpected INDENT"],
    ],
    [
      "an indent and a word",
      ['  old 2026-08-30 * "Cafe" "Latte'],
      ["2:1 syntax error, unexpected INDENT", invalid(2, 3, "old")],
    ],
  ])("reads one a declaration after %s opens", (_start, line, errors) => {
    expect(read("", ...line, ...CAFE, "", ...BAKERY)).toEqual([
      ...errors,
      invalid(6, 15, 'Bakery"'),
    ]);
  });

  it("reads a stray quote indented under a statement on its own line", () => {
    // Stock reads the `option` and refuses the indented line, not both.
    for (const line of ['option "title" "Cafe"', 'x y option "title" "Cafe"']) {
      expect(read("", line, '  memo: "Dell 27" M"', "", ...BAKERY)).toEqual([
        ...(line.startsWith("x")
          ? [invalid(2, 1, "x"), invalid(2, 3, "y")]
          : []),
        "3:1 syntax error, unexpected INDENT",
        invalid(3, 19, 'M"'),
      ]);
    }
  });
});

/**
 * w31-routine/274: a token after a transaction's flag that rustledger 0.24.0 reads
 * past and books: a second flag, `txn`, a lone `#`, a capital or a date,
 * spaced or written against the flag. Every expectation is bean-check
 * 3.2.3's for the same text, at its line; the hint follows its words.
 */
describe("a token after a transaction's flag", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "",
  ];
  /** The note's fixture: `header` on line 4, two postings, then a blank line. */
  const entry = (header: string, ...body: string[]) =>
    [
      ...OPENS,
      `2026-02-01 ${header}`,
      ...(body.length > 0
        ? body
        : ["  Expenses:Food  5.00 USD", "  Assets:Cash"]),
      "",
    ].join("\n");
  const scan = (source: string, ...refused: number[]) =>
    stockSyntaxErrors(
      { "main.bean": source },
      "main.bean",
      refused.map(engineRefusal),
    ).map((e) => `${e.line}:${e.column} ${e.message}`);
  const HINT =
    "a transaction's header is its date, one flag (* or !) or txn, its payee and narration, then only tags and links";
  const unexpected = (column: number, token: string) =>
    `4:${column} syntax error, unexpected ${token}, expecting end of file or EOL or TAG or LINK: ${HINT}`;
  const DATED =
    "a date starts a transaction with its flag (* or !) or txn, or a directive with its keyword (open, balance, price, …)";

  it.each<[string, number, string]>([
    ['** "Cafe" "Latte"', 13, "ASTERISK"],
    ['!* "Cafe" "Latte"', 13, "ASTERISK"],
    ['* * "Cafe" "Latte"', 14, "ASTERISK"],
    ['* ! "Cafe" "Latte"', 14, "FLAG"],
    ['*! "Cafe" "Latte"', 13, "FLAG"],
    ['!! "Cafe" "Latte"', 13, "FLAG"],
    ['* & "Cafe" "Latte"', 14, "FLAG"],
    ['* ? "Cafe" "Latte"', 14, "FLAG"],
    ['* % "Cafe" "Latte"', 14, "FLAG"],
    ['X % "Cafe" "Latte"', 14, "FLAG"],
    ['txn * "Cafe" "Latte"', 16, "ASTERISK"],
    ['* txn "Cafe" "Latte"', 14, "TXN"],
    ['*txn "Cafe" "Latte"', 13, "TXN"],
    ['txntxn "Cafe" "Latte"', 15, "TXN"],
    ['* # "Cafe" "Latte"', 14, "HASH"],
    ['*# "Cafe" "Latte"', 13, "HASH"],
    ['# # "Cafe" "Latte"', 14, "HASH"],
    ['* X "Cafe" "Latte"', 14, "CAPITAL"],
    ['* P "Cafe" "Latte"', 14, "CAPITAL"],
    ['* M "Cafe" "Latte"', 14, "CAPITAL"],
    ['* 2026-01-01 "Cafe" "Latte"', 14, "DATE"],
    ['*2026-01-01 "Cafe" "Latte"', 13, "DATE"],
    // After a string or a pipe, a `%` the engine reads as a comment.
    ['* "Cafe" % "Latte"', 21, "FLAG"],
    ['* "Cafe" | % "Latte"', 23, "FLAG"],
  ])(
    "is stock's syntax error where the engine reads past it: %s",
    (header, column, token) => {
      const errors = scan(entry(header));
      expect(errors.filter((e) => !e.includes("Pipe symbol"))).toEqual([
        unexpected(column, token),
      ]);
    },
  );

  it.each([
    '* 5 "Cafe" "Latte"',
    '* Assets:Cash "Cafe" "Latte"',
    '* "Cafe" # "Latte"',
    '* "Cafe" "Latte" !',
    '* "Cafe" * "Latte"',
    '* "Cafe" | ! "Latte"',
  ])(
    "reads a token the engine refuses itself in stock's words, which stand in for its own (w6/m14): %s",
    (header) => {
      expect(scan(entry(header), 4)).toEqual(scan(entry(header)));
      expect(
        scan(entry(header)).filter((e) => !e.includes("Pipe symbol")),
      ).toHaveLength(1);
    },
  );

  it.each([
    'M "Cafe" "Latte"',
    '*"Cafe" "Latte"',
    '* "Cafe" "Latte"#t',
    'txn "Cafe" "Latte"',
    '# "Cafe" "Latte"',
    '% "Cafe" "Latte"',
    '* "Cafe" "Latte" #t ^l ; * txn',
    "*",
  ])("leaves a header stock reads alone: %s", (header) => {
    const files = { "main.bean": entry(header) };
    expect(scan(files["main.bean"])).toEqual([]);
    expect(directivesStockDrops(files, "main.bean").size).toBe(0);
  });

  it("reports a lexer error after it too, and the engine's error on the line gives way", () => {
    // `*txnx`: ASTERISK, TXN and the invalid token `x`, which the engine's
    // parse error on the line gives way to.
    const files = { "main.bean": entry('*txnx "Cafe" "Latte"') };
    const errors = stockSyntaxErrors(files, "main.bean", [engineRefusal(4)]);
    expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      unexpected(13, "TXN"),
      "4:16 Invalid token: 'x'",
    ]);
    expect(
      errors.some(restatesEngineParseError) ||
        linesRestated(errors).has("main.bean\u00004"),
    ).toBe(true);
  });

  it.each<[string, string]>([
    ['@ "Cafe" "Latte"', "AT"],
    ['~ "Cafe" "Latte"', "TILDE"],
    ['{ "Cafe" "Latte"', "LCURL"],
    ['5 "Cafe" "Latte"', "NUMBER"],
    ['Assets:Cash "Cafe" "Latte"', "ACCOUNT"],
    ['USD "Cafe" "Latte"', "CURRENCY"],
    ['#tag "Cafe" "Latte"', "TAG"],
    ['^lnk "Cafe" "Latte"', "LINK"],
    ['2026-01-01 "Cafe" "Latte"', "DATE"],
  ])(
    "reads a token where the flag goes as stock's syntax error, in place of the engine's: %s",
    (header, token) => {
      const errors = stockSyntaxErrors(
        { "main.bean": entry(header) },
        "main.bean",
        [4, 5, 6].map(engineRefusal),
      );
      expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
        `4:12 syntax error, unexpected ${token}: ${DATED}`,
      ]);
      expect(errors.every(restatesEngineParseError)).toBe(true);
      // Stock says nothing more of the entry: the engine's errors on its
      // posting lines give way.
      expect([...linesRestated(errors)]).toEqual([
        "main.bean\u00005",
        "main.bean\u00006",
      ]);
    },
  );

  it.each([
    ['Ptxn "Cafe" "Latte"', "Invalid token: 'Ptxn'"],
    ['Xtxn "Cafe" "Latte"', "Invalid token: 'Xtxn'"],
    ['\'M "Cafe" "Latte"', "Invalid token: ''M'"],
  ])("reads stock's lexer error where the flag goes: %s", (header, message) => {
    expect(scan(entry(header), 5, 6)).toEqual([`4:12 ${message}`]);
    expect([
      ...linesRestated(
        stockSyntaxErrors({ "main.bean": entry(header) }, "main.bean", [
          engineRefusal(5),
          engineRefusal(6),
        ]),
      ),
    ]).toEqual(["main.bean\u00005", "main.bean\u00006"]);
  });

  // w31-routine/287: stock's parser reads the statement on from its keyword.
  it("reads a statement's keyword after a date as stock's syntax error", () => {
    // Stock refuses the pushtag in turn, so the engine is handed the line,
    // whose error gives way, with the lines below it.
    const files = { "main.bean": entry('pushtag "Cafe" "Latte"') };
    const errors = stockSyntaxErrors(
      files,
      "main.bean",
      [4, 5, 6].map(engineRefusal),
    );
    expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      `4:12 syntax error, unexpected PUSHTAG: ${DATED}`,
    ]);
    expect(errors.every(restatesEngineParseError)).toBe(true);
    expect([...linesRestated(errors)]).toEqual([
      "main.bean\u00005",
      "main.bean\u00006",
    ]);
    // It reads the option, which the engine is handed: it refuses the
    // indented lines below it itself.
    expect(scan(entry('option "Cafe" "Latte"'), 5, 6)).toEqual([
      `4:12 syntax error, unexpected OPTION: ${DATED}`,
    ]);
  });

  it("is quiet straight below a refused directive, as stock's parser is, and the engine's error gives way", () => {
    const source = [
      ...OPENS,
      '2026-02-01 @ "Cafe" "Latte"',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash",
      '2026-02-02 @ "Cafe" "Latte"',
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n");
    const errors = stockSyntaxErrors(
      { "main.bean": source },
      "main.bean",
      [4, 5, 6, 7, 8, 9].map(engineRefusal),
    );
    expect(errors.map((e) => `${e.line}:${e.column} ${e.message}`)).toEqual([
      `4:12 syntax error, unexpected AT: ${DATED}`,
    ]);
    expect([...linesRestated(errors)].sort()).toEqual(
      [5, 6, 7, 8, 9].map((line) => `main.bean\u0000${line}`),
    );
    // Its lexer's error is heard there all the same.
    expect(
      scan(source.replace('2026-02-02 @ "Cafe"', '2026-02-02 Ptxn "Cafe"')),
    ).toEqual([
      `4:12 syntax error, unexpected AT: ${DATED}`,
      "7:12 Invalid token: 'Ptxn'",
    ]);
  });
});

/**
 * w31-routine/274: the dated directives stock's parser drops at an error the scan
 * finds, which `ledgerFromFiles` hands the engine blank, whoever reports the
 * error: each is the 0-based `[start, end)` lines of its block.
 */
describe("the directives stock drops", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "2026-01-01 open Assets:Broker",
    "",
  ];
  const ledger = (...lines: string[]) => [...OPENS, ...lines, ""].join("\n");
  const drops = (source: string) => [
    ...directivesStockDrops({ "main.bean": source }, "main.bean"),
  ];
  const CAFE = '2026-02-01 * "Cafe" "Latte"';
  const FOOD = "  Expenses:Food  5.00 USD";
  const CASH = "  Assets:Cash";

  it.each<[string, string[]]>([
    // Part A of the note: a token after the flag.
    ["**", ['2026-02-01 ** "Cafe" "Latte"', FOOD, CASH]],
    ["* !", ['2026-02-01 * ! "Cafe" "Latte"', FOOD, CASH]],
    ["txn *", ['2026-02-01 txn * "Cafe" "Latte"', FOOD, CASH]],
    ["*txn", ['2026-02-01 *txn "Cafe" "Latte"', FOOD, CASH]],
    ["* #", ['2026-02-01 * # "Cafe" "Latte"', FOOD, CASH]],
    ["* X", ['2026-02-01 * X "Cafe" "Latte"', FOOD, CASH]],
    // Part B: a line only the scan refuses.
    ["a | after the tags", ['2026-02-01 * "Cafe" "Latte" #t |', FOOD, CASH]],
    ["Expenses:Food:", [CAFE, "  Expenses:Food:  5.00 USD", CASH]],
    ["5.00 USD,", [CAFE, "  Expenses:Food  5.00 USD,", CASH]],
    ["{1 USD}}", [CAFE, FOOD, "  Assets:Broker  1 QAB {1 USD}}", CASH]],
    ["ref: (1", [CAFE, "  ref: (1", FOOD, CASH]],
    ["P*", ['2026-02-01 P* "Cafe" "Latte"', FOOD, CASH]],
    // And the others the scan reads.
    ["a flagless header", ['2026-02-01 "Cafe" "Latte"', FOOD, CASH]],
    [".50", [CAFE, "  Expenses:Food  .50 USD", CASH]],
    ["USD.", [CAFE, "  Expenses:Food  5.00 USD.", CASH]],
    ["ref: 1 +", [CAFE, "  ref: 1 +", FOOD, CASH]],
    ["close …USD", ["2026-02-01 close Assets:Cash USD"]],
    ["open … STRICT", ["2026-02-01 open Assets:Stock QAB STRICT"]],
  ])("drops the whole directive: %s", (_, lines) => {
    expect(drops(ledger(...lines))).toEqual([
      ["main.bean", [[4, 4 + lines.length]]],
    ]);
  });

  it("drops a flagless header stock reads straight below an error without a word", () => {
    const source = ledger(
      '2026-02-01 ** "Cafe" "Latte"',
      FOOD,
      CASH,
      '2026-02-02 "Cafe" "Latte"',
      FOOD,
      CASH,
    );
    expect(scan(source)).toHaveLength(1);
    expect(drops(source)).toEqual([
      [
        "main.bean",
        [
          [4, 7],
          [7, 10],
        ],
      ],
    ]);
  });

  it.each<[string, string[]]>([
    ["a clean entry", [CAFE, FOOD, CASH]],
    ["a negative price", [CAFE, "  Expenses:Food  5.00 USD @ -1 USD", CASH]],
    ["a repeated key", [CAFE, '  k: "a"', '  k: "b"', FOOD, CASH]],
    ["a tags line after a posting", [CAFE, FOOD, "  #late", CASH]],
    [
      "a pipe between the strings",
      ['2026-02-01 * "Cafe" | "Latte"', FOOD, CASH],
    ],
  ])("keeps a directive stock keeps: %s", (_, lines) => {
    expect(drops(ledger(...lines))).toEqual([]);
  });

  const scan = (source: string) =>
    stockSyntaxErrors({ "main.bean": source }, "main.bean");
});

// w31-routine/285: stock's parser, recovering from a syntax error on a line, drops
// each token up to a date and the flag or keyword after it, or a statement's
// keyword, and reads the directive or statement that starts there, which the
// engine is now handed. Each expectation is stock 3.2.3's `bean-check` on the
// same text, at its lines.
describe("a declaration stock's parser reads past an error", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "",
  ];
  const POSTINGS = ["  Expenses:Food  5 USD", "  Assets:Cash"];
  const source = (...lines: string[]) => [...OPENS, ...lines, ""].join("\n");
  /** Each error as `line:column message`, a syntax error's hint cut. */
  const read = (errors: ReturnType<typeof stockSyntaxErrors>) =>
    errors.map(
      (e) => `${e.line}:${e.column} ${e.message.replace(/: [a-z].*$/u, "")}`,
    );
  const scan = (...lines: string[]) =>
    read(stockSyntaxErrors({ "main.bean": source(...lines) }, "main.bean"));

  it("reports what stock says before the declaration, and nothing of it", () => {
    expect(scan('// 2026-01-05 * "probe" ', ...POSTINGS)).toEqual([
      "4:1 syntax error, unexpected SLASH",
    ]);
    // `note` is a keyword stock's lexer reads, and its parser drops.
    expect(scan('old note 2026-01-05 * "probe"', ...POSTINGS)).toEqual([
      "4:1 Invalid token: 'old'",
    ]);
    expect(scan('#a 2026-01-05 * "probe"', ...POSTINGS)).toEqual([
      "4:1 syntax error, unexpected TAG",
    ]);
  });

  // After the directive, three tokens are shifted: stock's parser is heard
  // again on the next line.
  it("is heard again after a declaration it reads clean", () => {
    expect(
      scan('// 2026-01-05 * "a"', '// 2026-01-06 * "b"', ...POSTINGS),
    ).toEqual([
      "4:1 syntax error, unexpected SLASH",
      "5:1 syntax error, unexpected SLASH",
    ]);
    expect(scan('// include "sub.bean"', "TODO 12", "TODO 12")).toEqual([
      "4:1 syntax error, unexpected SLASH",
      "5:1 syntax error, unexpected CURRENCY",
    ]);
    expect(scan("#a pushtag #trip", "TODO 12")).toEqual([
      "4:1 syntax error, unexpected TAG",
      "5:1 syntax error, unexpected CURRENCY",
    ]);
  });

  it("stays quiet after a declaration the engine refused, whose error gives way", () => {
    const errors = stockSyntaxErrors(
      { "main.bean": source("// 2026-01-05 * 5 USD junk", ...POSTINGS) },
      "main.bean",
      [engineRefusal(4)],
    );
    expect(read(errors)).toEqual([
      "4:1 syntax error, unexpected SLASH",
      "4:23 Invalid token: 'junk'",
    ]);
    expect([...linesRestated(errors)]).toEqual(["main.bean\u00004"]);
  });

  it("reads a statement it refuses in turn as no declaration", () => {
    expect(scan('// include "sub.bean" junk', "TODO 12")).toEqual([
      "4:1 syntax error, unexpected SLASH",
      "4:23 Invalid token: 'junk'",
    ]);
  });

  it("reports an include indented in a transaction, and drops the transaction", () => {
    const text = source(
      '2026-01-04 * "above"',
      "  Expenses:Food  1 USD",
      '  include "sub.bean"',
      "  Assets:Cash",
    );
    const errors = stockSyntaxErrors({ "main.bean": text }, "main.bean");
    expect(read(errors)).toEqual([
      "6:3 syntax error, unexpected INCLUDE, expecting end of file or EOL or TAG or LINK",
    ]);
    expect(errors[0]!.hint ?? errors[0]!.message).toMatch(
      /Beancount drops that entry here and reads this line as an entry or statement of its own/u,
    );
    expect([
      ...directivesStockDrops({ "main.bean": text }, "main.bean"),
    ]).toEqual([["main.bean", [[3, 5]]]]);
  });

  it.each<[string, string]>([
    ["2026-01-04 open Assets:Bank", "KEY"],
    ["2026-01-04 balance Assets:Cash 0 USD", "KEY"],
    ['2026-01-04 * "above"', "TAG or LINK"],
  ])("reports a date indented under %j, as stock does", (header, expecting) => {
    expect(scan(header, '  2026-01-05 * "probe"', ...POSTINGS)).toEqual([
      `5:3 syntax error, unexpected DATE, expecting end of file or EOL or ${expecting}`,
    ]);
  });

  it("reports the directive's own invalid token first, and nothing at the include", () => {
    expect(
      scan("2026-01-04 open Assets:Bank", '  k: "v"', '  include "sub.bean"'),
    ).toEqual(["5:3 Invalid token: 'k:'"]);
  });
});

// w31-routine/287: a dated line stock's parser refuses partway is read on from the
// token it refuses: stock reports the dropped directive's error, then reads
// the entry or statement later on the line, which the engine is now handed.
// Each expectation is stock 3.2.3's `bean-check` on the same text, at its
// lines.
describe("a dated line stock's parser refuses partway", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "",
  ];
  const POSTINGS = ["  Expenses:Food  5 USD", "  Assets:Cash"];
  const source = (...lines: string[]) => [...OPENS, ...lines, ""].join("\n");
  /** Each error as `line:column message`, a syntax error's hint cut. */
  const read = (errors: ReturnType<typeof stockSyntaxErrors>) =>
    errors.map(
      (e) => `${e.line}:${e.column} ${e.message.replace(/: [a-z].*$/u, "")}`,
    );
  const scan = (...lines: string[]) =>
    read(stockSyntaxErrors({ "main.bean": source(...lines) }, "main.bean"));

  it.each<[string, string]>([
    // The note's rows.
    ['2026-01-31 2026-02-01 * "probe"', "4:12 syntax error, unexpected DATE"],
    [
      '2026-01-31 // 2026-02-01 * "probe"',
      "4:12 syntax error, unexpected SLASH",
    ],
    [
      '2026-01-31 12 2026-02-01 * "probe"',
      "4:12 syntax error, unexpected NUMBER",
    ],
    [
      '2026-01-30 2026-01-31 2026-02-01 * "probe"',
      "4:12 syntax error, unexpected DATE",
    ],
    ['2026-01-31 #a 2026-02-01 * "probe"', "4:12 syntax error, unexpected TAG"],
    [
      '2026-02-01 balance Assets:Cash 0 USD 2026-02-02 * "b"',
      "4:38 syntax error, unexpected DATE, expecting end of file or EOL",
    ],
    [
      '2026-02-01 note Assets:Cash "x" 2026-02-02 * "b"',
      "4:33 syntax error, unexpected DATE, expecting end of file or EOL or TAG or LINK",
    ],
    [
      '2026-02-01 * "a" #t 2026-02-02 * "b"',
      "4:21 syntax error, unexpected DATE, expecting end of file or EOL or TAG or LINK",
    ],
    [
      '2026-02-01 * 2026-02-02 * "b"',
      "4:14 syntax error, unexpected DATE, expecting end of file or EOL or TAG or LINK",
    ],
    [
      '2026-02-01 custom 2026-02-02 * "b"',
      "4:19 syntax error, unexpected DATE, expecting STRING",
    ],
    [
      '2026-02-01 custom "ev" USD 2026-02-02 * "b"',
      "4:24 syntax error, unexpected CURRENCY",
    ],
    // A token stock's lexer refuses is its lexer's error alone.
    ['2026-01-31 old 2026-02-01 * "probe"', "4:12 Invalid token: 'old'"],
  ])(
    "reports the dropped directive's error, and reads the one after it: %j",
    (line, error) => {
      const files = { "main.bean": source(line, ...POSTINGS) };
      expect(read(stockSyntaxErrors(files, "main.bean"))).toEqual([error]);
      // The directive read is not dropped with the one before it.
      expect(directivesStockDrops(files, "main.bean").size).toBe(0);
    },
  );

  it.each<[string, string]>([
    ['2026-01-31 include "sub.bean"', "4:12 syntax error, unexpected INCLUDE"],
    ["2026-01-31 pushtag #trip", "4:12 syntax error, unexpected PUSHTAG"],
    [
      '2026-02-01 * "a" include "sub.bean"',
      "4:18 syntax error, unexpected INCLUDE, expecting end of file or EOL or TAG or LINK",
    ],
    [
      '2026-02-01 balance Assets:Cash 0 USD include "sub.bean"',
      "4:38 syntax error, unexpected INCLUDE, expecting end of file or EOL",
    ],
    [
      '2026-02-01 custom "ev" "x" include "sub.bean"',
      "4:28 syntax error, unexpected INCLUDE",
    ],
  ])(
    "reports the dropped directive's error before a statement: %j",
    (line, error) => {
      expect(scan(line)).toEqual([error]);
    },
  );

  // Each declaration read in turn starts right after an error, so stock
  // reports its own only once it has shifted three of its tokens.
  it("reports each directive read in turn that it shifted three tokens of", () => {
    expect(
      scan(
        '2026-02-01 balance Assets:Cash 0 USD 2026-02-02 note Assets:Cash "n" 2026-02-03 * "c"',
        ...POSTINGS,
      ),
    ).toEqual([
      "4:38 syntax error, unexpected DATE, expecting end of file or EOL",
      "4:70 syntax error, unexpected DATE, expecting end of file or EOL or TAG or LINK",
    ]);
    expect(
      scan(
        '// 2026-02-01 balance Assets:Cash 0 USD 2026-02-02 * "b"',
        ...POSTINGS,
      ),
    ).toEqual([
      "4:1 syntax error, unexpected SLASH",
      "4:41 syntax error, unexpected DATE, expecting end of file or EOL",
    ]);
    expect(
      scan(
        'option "title" "x" 2026-02-01 balance Assets:Cash 0 USD 2026-02-02 * "b"',
        ...POSTINGS,
      ),
    ).toEqual([
      "4:20 syntax error, unexpected DATE, expecting end of file or EOL",
      "4:57 syntax error, unexpected DATE, expecting end of file or EOL",
    ]);
    // An include shifts two tokens before the next: stock says nothing of it.
    expect(
      scan('2026-02-01 * "a" include "x.bean" include "sub.bean"'),
    ).toEqual([
      "4:18 syntax error, unexpected INCLUDE, expecting end of file or EOL or TAG or LINK",
    ]);
  });

  it("is quiet straight below another error, as stock's parser is", () => {
    // `TODO 12` leaves it two tokens to shift: the date is one.
    expect(
      scan("TODO 12", '2026-01-31 2026-02-01 * "probe"', ...POSTINGS),
    ).toEqual(["4:1 syntax error, unexpected CURRENCY"]);
  });

  it("drops the directive read where it is refused in turn", () => {
    // A trailing comma after a posting's amount, which the engine reads past.
    const files = {
      "main.bean": source(
        '2026-02-01 balance Assets:Cash 0 USD 2026-02-02 * "b"',
        "  Expenses:Food  5 USD,",
        "  Assets:Cash",
      ),
    };
    expect(read(stockSyntaxErrors(files, "main.bean"))).toEqual([
      "4:38 syntax error, unexpected DATE, expecting end of file or EOL",
      "5:23 syntax error, unexpected COMMA, expecting end of file or EOL or ATAT or AT",
    ]);
    expect([...directivesStockDrops(files, "main.bean")]).toEqual([
      ["main.bean", [[3, 6]]],
    ]);
  });

  it.each([
    '2026-02-01 x * "a"',
    '2026-02-01 custom "ev" 2026-02-02 * "b"',
    '2026-02-01 * "a" include "sub.bean" junk',
  ])("reads a line with no declaration stock reads as before: %j", (line) => {
    const files = { "main.bean": source(line, ...POSTINGS) };
    expect(directivesStockDrops(files, "main.bean").size).toBe(1);
  });
});

// w31-routine/289: a declaration run onto an indented line of a dated directive (a
// lost line break between a posting and the next header) is read on from the
// first token stock's grammar refuses on the line: stock reports its error
// there, drops the directive the line is in, and reads the declaration with
// the lines under it, which the engine is now handed. Each expectation is
// stock 3.2.3's `bean-check` on the same text, at its lines.
describe("a declaration run onto an indented line", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "",
  ];
  const BREAD = ['2026-08-29 * "Bakery" "Bread"', "  Expenses:Food  5.00 USD"];
  const COFFEE = ["  Expenses:Food  3.00 USD", "  Assets:Cash  -3.00 USD"];
  const HEADER = '2026-08-30 * "CAFE" "Coffee"';
  const source = (...lines: string[]) => [...OPENS, ...lines, ""].join("\n");
  /** Each error as `line:column message`, a syntax error's hint cut. */
  const read = (errors: ReturnType<typeof stockSyntaxErrors>) =>
    errors.map(
      (e) => `${e.line}:${e.column} ${e.message.replace(/: [a-z].*$/u, "")}`,
    );
  const AFTER_UNITS = "expecting end of file or EOL or ATAT or AT";

  it.each<[string, string]>([
    // The note's rows.
    [
      `  Assets:Cash -5.00 USD ${HEADER}`,
      `6:25 syntax error, unexpected DATE, ${AFTER_UNITS}`,
    ],
    [
      `  Assets:Cash -5.00 USD {1 USD} ${HEADER}`,
      `6:33 syntax error, unexpected DATE, ${AFTER_UNITS}`,
    ],
    [
      `  Assets:Cash -5.00 USD @ 1 USD ${HEADER}`,
      "6:33 syntax error, unexpected DATE, expecting end of file or EOL",
    ],
    [
      `  ! Assets:Cash -5.00 USD ${HEADER}`,
      `6:27 syntax error, unexpected DATE, ${AFTER_UNITS}`,
    ],
    [
      `  Assets:Cash ${HEADER}`,
      `6:15 syntax error, unexpected DATE, ${AFTER_UNITS}`,
    ],
    [
      `  ref: "x" ${HEADER}`,
      "6:12 syntax error, unexpected DATE, expecting end of file or EOL",
    ],
    // Where the scan reads a posting's own error otherwise, or none.
    [
      `  Assets:Cash -5.00 ${HEADER}`,
      `6:21 syntax error, unexpected DATE, ${AFTER_UNITS}`,
    ],
    [
      `  Assets:Cash -5.00 + ${HEADER}`,
      "6:23 syntax error, unexpected DATE, expecting PLUS or MINUS or LPAREN or NUMBER",
    ],
    [
      `  Assets:Cash -5.00 USD {1 USD ${HEADER}`,
      "6:32 syntax error, unexpected DATE, expecting RCURL or COMMA",
    ],
    [`  ! ${HEADER}`, "6:5 syntax error, unexpected DATE, expecting ACCOUNT"],
    // A tags line, and a line whose first token stock refuses.
    [
      `  #t ^l ${HEADER}`,
      "6:9 syntax error, unexpected DATE, expecting end of file or EOL or TAG or LINK",
    ],
    [
      `  USD ${HEADER}`,
      "6:3 syntax error, unexpected CURRENCY, expecting end of file or EOL or TAG or LINK",
    ],
    // A token stock's lexer refuses is its lexer's error alone.
    [`  x ${HEADER}`, "6:3 Invalid token: 'x'"],
    [`  Assets:Cash -5.00 USD junk ${HEADER}`, "6:25 Invalid token: 'junk'"],
  ])(
    "reports stock's error, and drops only the directive the line is in: %j",
    (line, error) => {
      const files = { "main.bean": source(...BREAD, line, ...COFFEE) };
      expect(read(stockSyntaxErrors(files, "main.bean"))).toEqual([error]);
      expect([...directivesStockDrops(files, "main.bean")]).toEqual([
        ["main.bean", [[3, 5]]],
      ]);
    },
  );

  it.each<[string, string]>([
    [
      "  Assets:Cash -5.00 USD pushtag #trip",
      `6:25 syntax error, unexpected PUSHTAG, ${AFTER_UNITS}`,
    ],
    [
      '  ref: "x" pushtag #trip',
      "6:12 syntax error, unexpected PUSHTAG, expecting end of file or EOL",
    ],
    [
      '  Assets:Cash -5.00 USD include "sub.bean"',
      `6:25 syntax error, unexpected INCLUDE, ${AFTER_UNITS}`,
    ],
  ])("reports stock's error before a statement: %j", (line, error) => {
    const files = { "main.bean": source(...BREAD, line) };
    expect(read(stockSyntaxErrors(files, "main.bean"))).toEqual([error]);
    expect([...directivesStockDrops(files, "main.bean")]).toEqual([
      ["main.bean", [[3, 5]]],
    ]);
  });

  it("reads a metadata line of any other dated directive", () => {
    const files = {
      "main.bean": [
        "2026-01-01 open Assets:Cash USD",
        '  ref: "x" 2026-01-02 open Expenses:Food USD',
        "",
      ].join("\n"),
    };
    expect(read(stockSyntaxErrors(files, "main.bean"))).toEqual([
      "2:12 syntax error, unexpected DATE, expecting end of file or EOL",
    ]);
    expect([...directivesStockDrops(files, "main.bean")]).toEqual([
      ["main.bean", [[0, 1]]],
    ]);
    // A posting is no line of a balance: stock refuses its account.
    expect(
      read(
        stockSyntaxErrors(
          {
            "main.bean": source(
              "2026-08-29 balance Assets:Cash 0 USD",
              `  Assets:Cash -5 USD ${HEADER}`,
              ...COFFEE,
            ),
          },
          "main.bean",
        ),
      ),
    ).toEqual([
      "5:3 syntax error, unexpected ACCOUNT, expecting end of file or EOL or KEY",
    ]);
  });

  it("reads the directive it recovers to as any other, and drops it at its own error", () => {
    const files = {
      "main.bean": source(
        ...BREAD,
        `  Assets:Cash -5.00 USD ${HEADER}`,
        "  Expenses:Food  3.00 USD,",
        "  Assets:Cash",
      ),
    };
    expect(read(stockSyntaxErrors(files, "main.bean"))).toEqual([
      `6:25 syntax error, unexpected DATE, ${AFTER_UNITS}`,
      `7:26 syntax error, unexpected COMMA, ${AFTER_UNITS}`,
    ]);
    expect([...directivesStockDrops(files, "main.bean")]).toEqual([
      [
        "main.bean",
        [
          [3, 5],
          [5, 8],
        ],
      ],
    ]);
  });

  it("restates the engine's error on a header it reads, refused for a token after it", () => {
    const files = {
      "main.bean": source(
        ...BREAD,
        `  Assets:Cash -5.00 USD ${HEADER} junk`,
        ...COFFEE,
      ),
    };
    const errors = stockSyntaxErrors(files, "main.bean", [engineRefusal(6)]);
    expect(read(errors)).toEqual([
      `6:25 syntax error, unexpected DATE, ${AFTER_UNITS}`,
      "6:54 Invalid token: 'junk'",
    ]);
    // Stock's errors on the line stand for the engine's parse error there
    // (w6/m14).
    expect(
      errors.filter(restatesEngineParseError).map((e) => e.message),
    ).toEqual([
      expect.stringMatching(/^syntax error, unexpected DATE, expecting /u),
      "Invalid token: 'junk'",
    ]);
  });

  it("reports an error above the line that the engine is handed blank", () => {
    // The engine raises these itself on a line it reads: a tags line with
    // more on it, and a currency after a posting's units.
    for (const [above, error] of [
      [
        "  #t Assets:Cash 5 USD",
        "5:6 syntax error, unexpected ACCOUNT, expecting end of file or EOL or TAG or LINK",
      ],
      [
        "  Assets:Cash 5 USD USD",
        `5:21 syntax error, unexpected CURRENCY, ${AFTER_UNITS}`,
      ],
    ]) {
      const files = {
        "main.bean": source(
          BREAD[0]!,
          above!,
          `  Expenses:Food 5 USD ${HEADER}`,
          ...COFFEE,
        ),
      };
      expect(read(stockSyntaxErrors(files, "main.bean"))).toEqual([error]);
      expect([...directivesStockDrops(files, "main.bean")]).toEqual([
        ["main.bean", [[3, 5]]],
      ]);
    }
  });

  it.each([
    // A date is a metadata value, or a cost's, so no declaration starts there.
    '  due: 2026-08-31 * "y"',
    '  Assets:Cash 1 USD {5 USD, 2026-08-30 * "y"',
  ])("drops the directive whole where stock reads nothing on: %j", (line) => {
    const files = { "main.bean": source(...BREAD, line, ...COFFEE) };
    expect([...directivesStockDrops(files, "main.bean")]).toEqual([
      ["main.bean", [[3, 8]]],
    ]);
  });
});

// w31-routine/290: a token between a dated directive's keyword and its first field
// (a doubled keyword, `openopen`, a date typed twice, a number, a bool, `txn`
// or punctuation), or before a later fixed field. Stock 3.2.3's parser
// refuses it there with the token it expected and drops the directive; the
// engine read past most to the field, so the account opened, the balance was
// checked and the price kept. Each expectation is what stock's `bean-check`
// says for the same text, at its line.
describe("a token in place of a directive's field", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Equity:Open",
    "",
  ];
  const files = (line: string) => ({
    "main.bean": [...OPENS, line, ""].join("\n"),
  });
  /** Each error as `line:column message`, the hint after the expected tokens cut. */
  const read = (errors: ReturnType<typeof stockSyntaxErrors>) =>
    errors.map(
      (e) => `${e.line}:${e.column} ${e.message.replace(/: ["a-z].*$/u, "")}`,
    );
  const scan = (line: string, ...refused: number[]) =>
    read(
      stockSyntaxErrors(files(line), "main.bean", refused.map(engineRefusal)),
    );
  const drops = (line: string, ...refused: number[]) => [
    ...directivesStockDrops(
      files(line),
      "main.bean",
      refused.map(engineRefusal),
    ),
  ];
  const DROPPED = [["main.bean", [[3, 4]]]];

  /** Each directive's keyword line, its fields, and the token stock expects first. */
  const DIRECTIVES: ReadonlyArray<readonly [string, string, string]> = [
    ["2026-01-01 open", "Assets:Bank USD", "ACCOUNT"],
    ["2026-03-01 close", "Assets:Cash", "ACCOUNT"],
    ["2026-03-01 balance", "Assets:Cash 5 USD", "ACCOUNT"],
    ["2026-03-01 note", 'Assets:Cash "x"', "ACCOUNT"],
    ["2026-03-01 document", 'Assets:Cash "x.pdf"', "ACCOUNT"],
    ["2026-03-01 pad", "Assets:Cash Equity:Open", "ACCOUNT"],
    ["2026-03-01 event", '"a" "b"', "STRING"],
    ["2026-03-01 query", '"a" "SELECT 1"', "STRING"],
    ["2026-03-01 custom", '"a" "b"', "STRING"],
    ["2026-03-01 price", "EUR 1 USD", "CAPITAL or CURRENCY"],
    ["2026-03-01 commodity", "GBP", "CAPITAL or CURRENCY"],
  ];
  /** A token written after the keyword, and stock's name for it. */
  const STRAYS: ReadonlyArray<readonly [string, string]> = [
    ["open", "OPEN"],
    ["close", "CLOSE"],
    ["txn", "TXN"],
    ["2026-01-01", "DATE"],
    ["2026/01/01", "DATE"],
    ["1", "NUMBER"],
    ["TRUE", "BOOL"],
    ["NULL", "NONE"],
    ["+", "PLUS"],
    ["-", "MINUS"],
    ["*", "ASTERISK"],
    ["!", "FLAG"],
    [":", "COLON"],
    ["|", "PIPE"],
    ["~", "TILDE"],
    ["@", "AT"],
    [",", "COMMA"],
    ["{", "LCURL"],
    ["(", "LPAREN"],
    ["/", "SLASH"],
    ["#", "HASH"],
  ];
  const keywordOf = (line: string) => line.split(" ")[1]!;
  const spaced = DIRECTIVES.flatMap(([keyword, fields, expecting]) =>
    [
      ...STRAYS,
      [keywordOf(keyword), keywordOf(keyword).toUpperCase()] as const,
      // A currency or a lone capital is a price's or a commodity's first field.
      ...(expecting === "ACCOUNT" || expecting === "STRING"
        ? ([
            ["USD", "CURRENCY"],
            ["X", "CAPITAL"],
          ] as const)
        : []),
    ].map(
      ([stray, name]) =>
        [
          `${keyword} ${stray} ${fields}`,
          `4:${keyword.length + 2} syntax error, unexpected ${name}, expecting ${expecting}`,
        ] as const,
    ),
  );
  // Stock's lexer reads a keyword and a token written against it as two.
  const glued = DIRECTIVES.flatMap(([keyword, fields, expecting]) =>
    (
      [
        [keywordOf(keyword), keywordOf(keyword).toUpperCase()],
        ["-", "MINUS"],
        ["1", "NUMBER"],
        ["*", "ASTERISK"],
      ] as const
    ).map(
      ([stray, name]) =>
        [
          `${keyword}${stray} ${fields}`,
          `4:${keyword.length + 1} syntax error, unexpected ${name}, expecting ${expecting}`,
        ] as const,
    ),
  );

  it.each([...spaced, ...glued])(
    "is stock's syntax error at the token, and the directive is dropped: %j",
    (line, error) => {
      expect(scan(line)).toEqual([error]);
      expect(drops(line)).toEqual(DROPPED);
    },
  );

  it("says what follows the keyword", () => {
    expect(
      stockSyntaxErrors(
        files("2026-01-01 open open Assets:Bank USD"),
        "main.bean",
      ).map((e) => [e.line, e.column, e.message]),
    ).toEqual([
      [
        4,
        17,
        'syntax error, unexpected OPEN, expecting ACCOUNT: after "open" comes its account, then any currencies (2026-01-01 open Assets:Cash USD)',
      ],
    ]);
  });

  it.each<[string, string]>([
    [
      "2026-03-01 pad Assets:Cash pad Equity:Open",
      "4:28 syntax error, unexpected PAD, expecting ACCOUNT",
    ],
    [
      "2026-03-01 pad Assets:Cash 1 Equity:Open",
      "4:28 syntax error, unexpected NUMBER, expecting ACCOUNT",
    ],
    [
      '2026-03-01 note Assets:Cash 1 "x"',
      "4:29 syntax error, unexpected NUMBER, expecting STRING",
    ],
    [
      '2026-03-01 note Assets:Cash Assets:Other "x"',
      "4:29 syntax error, unexpected ACCOUNT, expecting STRING",
    ],
    [
      '2026-03-01 document Assets:Cash * "x.pdf"',
      "4:33 syntax error, unexpected ASTERISK, expecting STRING",
    ],
    [
      '2026-03-01 event "a" * "b"',
      "4:22 syntax error, unexpected ASTERISK, expecting STRING",
    ],
    [
      '2026-03-01 query "a" open "SELECT 1"',
      "4:22 syntax error, unexpected OPEN, expecting STRING",
    ],
  ])("is stock's syntax error before a later field too: %j", (line, error) => {
    expect(scan(line)).toEqual([error]);
    expect(drops(line)).toEqual(DROPPED);
  });

  // A token the engine refuses itself there: stock's words stand in for its
  // error (w6/m14), and the directive is dropped all the same.
  it.each<[string, string[]]>([
    [
      "2026-01-01 open #x Assets:Bank USD",
      ["4:17 syntax error, unexpected TAG, expecting ACCOUNT"],
    ],
    [
      "2026-01-01 open ^x Assets:Bank USD",
      ["4:17 syntax error, unexpected LINK, expecting ACCOUNT"],
    ],
    [
      '2026-01-01 open "x" Assets:Bank USD',
      ["4:17 syntax error, unexpected STRING, expecting ACCOUNT"],
    ],
    [
      "2026-03-01 balance 1 Assets:Cash 5 USD",
      ["4:20 syntax error, unexpected NUMBER, expecting ACCOUNT"],
    ],
    [
      "2026-03-01 price ~ EUR 1 USD",
      ["4:18 syntax error, unexpected TILDE, expecting CAPITAL or CURRENCY"],
    ],
    // The engine's error gives way to the lexer's after the token, so the
    // syntax error it stood in for is stock's to report (w31-routine/321).
    [
      "2026-09-01 event Assets:Cash: x",
      [
        "4:18 syntax error, unexpected ACCOUNT, expecting STRING",
        "4:31 Invalid token: 'x'",
      ],
    ],
  ])(
    "reads it in stock's words where the engine refuses the line: %j",
    (line, errors) => {
      expect(scan(line, 4)).toEqual(errors);
      expect(drops(line, 4)).toEqual(DROPPED);
    },
  );

  // Not the keyword at all: stock's lexer refuses the rest of the word, or
  // reads a capitalized one as a currency, and the engine refuses the line.
  // As before, the lexer's error stands in for the engine's.
  it.each<[string, string]>([
    ["2026-01-01 opens Assets:Bank USD", "4:16 Invalid token: 's'"],
    ["2026-01-01 opened Assets:Bank USD", "4:16 Invalid token: 'ed'"],
    ["2026-01-01 open_ Assets:Bank USD", "4:16 Invalid token: '_'"],
    ["2026-01-01 Open Assets:Bank USD", "4:12 Invalid token: 'Open'"],
    [
      "2026-01-01 OPEN Assets:Bank USD",
      "4:12 syntax error, unexpected CURRENCY",
    ],
    ["2026-01-01 open: Assets:Bank USD", "4:12 syntax error, unexpected KEY"],
  ])("leaves a misspelled keyword as it was: %j", (line, error) => {
    expect(scan(line, 4)).toEqual([error]);
    expect(drops(line, 4)).toEqual(DROPPED);
  });

  it.each([
    "2026-01-01 open Assets:Bank USD",
    "2026-01-01 open\tAssets:Bank",
    '2026-03-01 custom "a"',
    '2026-03-01 event"a" "b"',
    "2026-03-01 price EUR 1 USD",
    "2026-03-01 commodity GBP",
  ])("leaves a directive stock reads alone: %j", (line) => {
    expect(scan(line)).toEqual([]);
    expect(drops(line)).toEqual([]);
  });

  // Stock's parser reads a declaration after the token on, as on any line it
  // refuses partway (w31-routine/287), and names the field it expected.
  it.each<[string, string]>([
    [
      '2026-01-31 open include "sub.bean"',
      "4:17 syntax error, unexpected INCLUDE, expecting ACCOUNT",
    ],
    [
      '2026-01-31 open 2026-02-01 * "probe"',
      "4:17 syntax error, unexpected DATE, expecting ACCOUNT",
    ],
  ])("reads a declaration after it on: %j", (line, error) => {
    expect(scan(line)).toEqual([error]);
  });
});

/**
 * w31-routine/337: dated lines stock's parser refuses straight after one another,
 * such as a bank export pasted below a ledger
 * (`2026-08-30,COFFEE SHOP 0,-1.50`). Stock 3.2.3 errs at the token after
 * each row's date with only the date shifted, so it reports the first row and
 * none after it until a blank or comment line or an entry it reads clean.
 * The engine refuses every row. Each expectation is `bean-check`'s on the
 * same text, at its lines; the lines the engine refuses are the raw engine's.
 */
describe("a run of dated lines stock's parser refuses", () => {
  const OPENS = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "",
  ];
  const ROW = (i: number) => `2026-08-30,COFFEE SHOP ${i},-${i + 1}.50`;
  const CAFE = [
    '2026-08-31 * "Cafe" "Latte"',
    "  Expenses:Food  5.00 USD",
    "  Assets:Cash",
  ];
  const DATED =
    "a date starts a transaction with its flag (* or !) or txn, or a directive with its keyword (open, balance, price, …)";
  const unexpected = (line: number, token: string) =>
    `${line}:11 syntax error, unexpected ${token}: ${DATED}`;
  const ENGINE = "1 parse error: unexpected input";
  const source = (lines: readonly string[]) =>
    [...OPENS, ...lines, ""].join("\n");
  const at = (error: string) => error.split(/[: ]/u, 2).map(Number);
  /**
   * What a load reports for `lines` from line 4, the engine refusing each of
   * `refused` itself: the scan's errors, and the engine's own on each line no
   * error of the scan's gives way on, as `engine.ts` merges them.
   */
  const reported = (lines: readonly string[], ...refused: number[]) => {
    const errors = stockSyntaxErrors(
      { "main.bean": source(lines) },
      "main.bean",
      refused.map(engineRefusal),
    );
    const givesWay = new Set([
      ...errors.filter(restatesEngineParseError).map((e) => e.line),
      ...[...linesRestated(errors)].map((key) => Number(key.split("\0")[1])),
    ]);
    return [
      ...refused
        .filter((line) => !givesWay.has(line))
        .map((line) => `${line}:${ENGINE}`),
      ...errors.map((e) => `${e.line}:${e.column} ${e.message}`),
    ].sort((a, b) => at(a)[0]! - at(b)[0]! || at(a)[1]! - at(b)[1]!);
  };

  it("reports the first of the rows straight after one another", () => {
    // The note's repro: stock's one error, where the engine raised three.
    expect(reported([ROW(0), ROW(1), ROW(2)], 4, 5, 6)).toEqual([
      unexpected(4, "COMMA"),
    ]);
  });

  it("reports each row after a blank or a comment line", () => {
    expect(reported([ROW(0), "", ROW(1), "", ROW(2)], 4, 6, 8)).toEqual([
      unexpected(4, "COMMA"),
      unexpected(6, "COMMA"),
      unexpected(8, "COMMA"),
    ]);
    expect(reported([ROW(0), "; c", ROW(1), "; c", ROW(2)], 4, 6, 8)).toEqual([
      unexpected(4, "COMMA"),
      unexpected(6, "COMMA"),
      unexpected(8, "COMMA"),
    ]);
  });

  it("reports none of the rows below a header stock's lexer refuses", () => {
    expect(
      reported(["Date,Description,Amount", ROW(0), ROW(1), ROW(2)], 4, 5, 6, 7),
    ).toEqual(["4:1 Invalid token: 'Date,Description,Amount'"]);
    expect(
      reported(["remember this", ROW(0), "", "", ROW(1)], 4, 5, 8),
    ).toEqual([
      "4:1 Invalid token: 'remember'",
      "4:10 Invalid token: 'this'",
      unexpected(8, "COMMA"),
    ]);
  });

  it("reports each token stock's lexer refuses on a row its parser is quiet on", () => {
    expect(
      reported(
        ["2026-08-30,Coffee,-1.50", "2026-08-30,Coffee,-2.50", ROW(2)],
        4,
        5,
        6,
      ),
    ).toEqual([
      unexpected(4, "COMMA"),
      "4:12 Invalid token: 'Coffee,-1.50'",
      "5:12 Invalid token: 'Coffee,-2.50'",
    ]);
  });

  it("is heard again after an entry it reads clean", () => {
    expect(
      reported([ROW(0), ROW(1), ...CAFE, ROW(2), ROW(3)], 4, 5, 9, 10),
    ).toEqual([unexpected(4, "COMMA"), unexpected(9, "COMMA")]);
    expect(
      reported([ROW(0), "2026-08-31 balance Assets:Cash  0 USD", ROW(1)], 4, 6),
    ).toEqual([unexpected(4, "COMMA"), unexpected(6, "COMMA")]);
    // Its indented lines go with the row, unheard.
    expect(
      reported([ROW(0), "  Expenses:Food  5.00 USD", ROW(1), ...CAFE], 4, 5, 6),
    ).toEqual([unexpected(4, "COMMA")]);
  });

  it("drops each row and keeps the entry below them", () => {
    expect([
      ...directivesStockDrops(
        { "main.bean": source([ROW(0), ROW(1), ...CAFE, ROW(2)]) },
        "main.bean",
        [4, 5, 9].map(engineRefusal),
      ),
    ]).toEqual([
      [
        "main.bean",
        [
          [3, 4],
          [4, 5],
          [8, 9],
        ],
      ],
    ]);
  });

  it.each<[string, string[]]>([
    ["2026-08-30,COFFEE", [unexpected(4, "COMMA")]],
    ["2026-08-30:x", [unexpected(4, "COLON"), "4:12 Invalid token: 'x'"]],
    ["2026-08-30#tag x", [unexpected(4, "TAG"), "4:16 Invalid token: 'x'"]],
    ["2026-08-30-5", [unexpected(4, "MINUS")]],
    ["2026-08-30@ x", [unexpected(4, "AT"), "4:13 Invalid token: 'x'"]],
    ["2026-08-30{x", [unexpected(4, "LCURL"), "4:12 Invalid token: 'x'"]],
    ["2026-08-30/X", [unexpected(4, "CURRENCY")]],
    ["2026-08-30^l", [unexpected(4, "LINK")]],
    ["2026-08-30~", [unexpected(4, "TILDE")]],
    ["2026-08-30|", [unexpected(4, "PIPE")]],
    ["2026-08-30.5 x", ["4:11 Invalid token: '.5'", "4:14 Invalid token: 'x'"]],
  ])(
    "reads a token written against the date as stock does: %j",
    (line, errors) => {
      expect(reported([line], 4)).toEqual(errors);
      // And not straight below another row.
      expect(reported([ROW(0), line], 4, 5)).toEqual([
        unexpected(4, "COMMA"),
        ...errors
          .filter((error) => error.includes("Invalid token"))
          .map((error) => error.replace(/^4:/u, "5:")),
      ]);
    },
  );

  it("leaves a transaction written against its date alone", () => {
    expect(
      reported([
        '2026-08-30*"Cafe"',
        "  Expenses:Food  5.00 USD",
        "  Assets:Cash",
      ]),
    ).toEqual([]);
  });

  it("is quiet on a date with nothing after it straight after another error", () => {
    // Stock's error on the first is at its end of line, on line 5; the
    // engine's own on the line stands for it.
    expect(
      reported(
        ["2026-08-30", "2026-08-31 ; x", "2026-09-01", ROW(0)],
        4,
        5,
        6,
        7,
      ),
    ).toEqual([`4:${ENGINE}`]);
    expect(
      reported(["2026-08-30", "", "2026-08-31 ; x", "", "2026-09-01"], 4, 6, 8),
    ).toEqual([`4:${ENGINE}`, `6:${ENGINE}`, `8:${ENGINE}`]);
  });

  it("is quiet on a date with a word written against it straight after another error", () => {
    // Text to the scan (`2026-08-30TRUE` starts no block): the engine's
    // error stands where stock's parser is heard (`unexpected BOOL`).
    expect(
      reported([ROW(0), "2026-08-30TRUE", "", "2026-08-30TRUE"], 4, 5, 7),
    ).toEqual([unexpected(4, "COMMA"), `7:${ENGINE}`]);
  });

  it("reads a pasted export of 3,000 rows as one error", () => {
    const rows = Array.from({ length: 3_000 }, (_, i) => ROW(i % 9));
    const refused = Array.from({ length: 3_001 }, (_, i) => 4 + i);
    expect(reported(["Date,Description,Amount", ...rows], ...refused)).toEqual([
      "4:1 Invalid token: 'Date,Description,Amount'",
    ]);
    expect(reported(rows, ...refused.slice(0, -1))).toEqual([
      unexpected(4, "COMMA"),
    ]);
  });
});

// w31-routine/594: date-glued `balance` (and other dated directives) must be
// read by `directiveSyntaxError` so invalid syntax is dropped and reported,
// while column-0 mid-currency tolerances stay dropped without duplicating
// `midCurrencyToleranceErrors`'s TOLERANCE error.
describe("date-glued directives and mid-currency balance tolerances (w31-routine/594)", () => {
  const LEDGER_PREFIX = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Equity:Opening USD",
    '2026-01-01 * "Open"',
    "  Assets:Cash  50 USD",
    "  Equity:Opening  -50 USD",
  ];

  it.each<[string, string]>([
    [
      "standard mid-currency tolerance",
      "2026-01-02 balance Assets:Cash 49.75 USD ~ 0.05 USD",
    ],
    [
      "parenthesized amount mid-currency tolerance",
      "2026-01-02 balance Assets:Cash (9999) USD ~ 0.05 USD",
    ],
    [
      "currency-glued mid-currency tolerance",
      "2026-01-02 balance Assets:Cash 9999USD ~ 0.05 USD",
    ],
    [
      "date-glued balance mid-currency tolerance",
      "2026-01-02balance Assets:Cash 50 USD ~ 0.05 USD",
    ],
    [
      "date-glued parenthesized currency-glued mid-currency tolerance",
      "2026-01-02balance Assets:Cash (9999)USD ~ 0.05 USD",
    ],
  ])(
    "drops %s without emitting a duplicate P0012 beside TOLERANCE",
    (_label, line) => {
      const files = { "main.bean": [...LEDGER_PREFIX, line, ""].join("\n") };
      expect(stockSyntaxErrors(files, "main.bean", [], true)).toEqual([]);
      expect(directivesStockDrops(files, "main.bean", [], true)).toEqual(
        new Map([["main.bean", [[5, 6]]]]),
      );
    },
  );

  it.each([
    "2026-01-02 balance Assets:Cash (40 + 10) ~ 0.05 USD",
    "2026-01-02balance Assets:Cash (40 + 10) ~ 0.05 USD",
    "2026-01-02balance Assets:Cash 50 USD",
    "2026-01-02 balance Assets:Cash 50 USD ; ~ 0.05 USD",
  ])("keeps valid balance %p clean and undropped", (line) => {
    const files = { "main.bean": [...LEDGER_PREFIX, line, ""].join("\n") };
    expect(stockSyntaxErrors(files, "main.bean", [], true)).toEqual([]);
    expect(directivesStockDrops(files, "main.bean", [], true).size).toBe(0);
  });

  it("reports and drops other trailing tokens on date-glued directives", () => {
    const files = {
      "main.bean": [
        ...LEDGER_PREFIX,
        "2026-01-02balance Assets:Cash 50 USD USD",
        "2026-01-02close Assets:Cash USD",
        "",
      ].join("\n"),
    };
    const found = stockSyntaxErrors(files, "main.bean", [], true);
    expect(found.map((e) => `${e.line} ${e.code} ${e.message}`)).toEqual([
      "6 P0012 syntax error, unexpected CURRENCY, expecting end of file or EOL: nothing may follow a balance directive's amount",
      "7 P0012 syntax error, unexpected CURRENCY, expecting end of file or EOL: nothing may follow a close directive's account",
    ]);
    expect(directivesStockDrops(files, "main.bean", [], true)).toEqual(
      new Map([
        [
          "main.bean",
          [
            [5, 6],
            [6, 7],
          ],
        ],
      ]),
    );
  });

  it("still reports P0012 on a recovered mid-currency balance tolerance outside column 0", () => {
    const files = {
      "main.bean": [
        ...LEDGER_PREFIX,
        "// 2026-01-02 balance Assets:Cash (9999) USD ~ 0.05 USD",
        "",
      ].join("\n"),
    };
    const found = stockSyntaxErrors(files, "main.bean", [], true);
    expect(
      found.some(
        (e) =>
          e.line === 6 &&
          e.code === "P0012" &&
          e.message.includes("unexpected TILDE"),
      ),
    ).toBe(true);
    expect(directivesStockDrops(files, "main.bean", [], true)).toEqual(
      new Map([["main.bean", [[5, 6]]]]),
    );
  });
});

// A futures currency's run before its first capital overlapped the run after
// it, so a long token took quadratic time on every line that wrote one (w6/m14).
describe("a long futures-like token", () => {
  it.each(["a", "-"])(
    "is read in linear time when it ends in %p",
    async (end) => {
      const token = (size: number) => `/${"A".repeat(size)}${end}`;
      const source = (size: number) =>
        [
          "2026-01-01 open Assets:Cash",
          `2026-01-01 open Assets:Fut ${token(size)} "FIFO"`,
          `2026-01-01 commodity ${token(size)}`,
          `2026-01-02 price ${token(size)} 1 USD`,
          '2026-01-03 * "x"',
          `  Assets:Cash  1 ${token(size)}`,
          `  Assets:Fut  1 STOCK {# 5 ${token(size)}}`,
          "",
        ].join("\n");
      const { ms, limit } = await scaled(20_000, (size) => {
        const files = { "main.bean": source(size) };
        stockSyntaxErrors(files, "main.bean");
        parseableFiles(files, "main.bean");
      });
      expect(ms).toBeLessThan(limit);
    },
  );
});

import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import {
  duplicateEntryErrors,
  reconcileDuplicateErrors,
} from "../noduplicates";
import {
  markUnbookedDirective,
  markUncategorizedDirective,
} from "../plugins/provenance";

// w21/847: the engine compared transactions only; bean-check flags a repeated
// balance, note or event (not a price) on its later copy.
const SOURCE = `plugin "beancount.plugins.noduplicates"
2024-01-01 open Assets:Cash
2024-01-02 balance Assets:Cash 0 USD
2024-01-02 balance Assets:Cash 0 USD
2024-01-03 note Assets:Cash "hi"
2024-01-03 note Assets:Cash "hi"
2024-01-04 event "loc" "x"
2024-01-04 event "loc" "x"
2024-01-05 price AAA 1 USD
2024-01-05 price AAA 1 USD
`;

describe("duplicateEntryErrors", () => {
  it("flags a repeated balance, note and event on the later copy, and no price", () => {
    const errors = duplicateEntryErrors({ "main.bean": SOURCE }, "main.bean");
    expect(errors.map((error) => [error.file, error.line])).toEqual([
      ["main.bean", 4],
      ["main.bean", 6],
      ["main.bean", 8],
    ]);
    expect(errors[0]?.message).toMatch(/^Duplicate entry: Balance: /);
    expect(errors[1]?.message).toMatch(/^Duplicate entry: Note: /);
    expect(errors[2]?.message).toMatch(/^Duplicate entry: Event: /);
  });

  it("ignores metadata and spacing when comparing", () => {
    const source = `plugin "beancount.plugins.noduplicates"
2024-01-03 note Assets:Cash "hi"
  doc: "a"
2024-01-03  note  Assets:Cash   "hi" ; again
`;
    expect(
      duplicateEntryErrors({ "main.bean": source }, "main.bean").map(
        (error) => error.line,
      ),
    ).toEqual([4]);
  });

  it("tells copies in different files apart from distinct entries", () => {
    const files = {
      "main.bean": `plugin "beancount.plugins.noduplicates"\ninclude "b.bean"\n2024-01-03 note Assets:Cash "hi"\n`,
      "b.bean": `2024-01-03 note Assets:Cash "hi"\n2024-01-03 note Assets:Cash "other"\n`,
    };
    const errors = duplicateEntryErrors(files, "main.bean");
    // b.bean line 1 sorts before main.bean line 3, so the later copy is main's.
    expect(errors.map((error) => [error.file, error.line])).toEqual([
      ["main.bean", 3],
    ]);
  });

  // w31-routine/374: stock loads main, a, b, then c (breadth first), so of copies on
  // one line of b and c, c's is the later.
  it("breaks a tie on one line by stock's load order", () => {
    const files = {
      "main.bean":
        'plugin "beancount.plugins.noduplicates"\ninclude "a.bean"\ninclude "b.bean"\n',
      "a.bean": 'include "c.bean"\n',
      "b.bean": '; b\n2024-01-03 note Assets:Cash "hi"\n',
      "c.bean": '; c\n2024-01-03 note Assets:Cash "hi"\n',
    };
    expect(
      duplicateEntryErrors(files, "main.bean").map(
        (error) => `${error.file}:${error.line}`,
      ),
    ).toEqual(["c.bean:2"]);
  });

  // w31-routine/107: stock's lexer reads `2024/01/02` and `2024-1-2` as dates, and
  // bean-check 3.2.3 holds a slash-dated balance a copy of its dash twin.
  it.each(["2024/01/02", "2024-1-2"])(
    "compares a balance dated %s by its date, not its spelling",
    (date) => {
      const source = [
        'plugin "beancount.plugins.noduplicates"',
        "2024-01-01 open Assets:Cash",
        "2024-01-02 balance Assets:Cash 0 USD",
        `${date} balance Assets:Cash 0 USD`,
        `${date} note Assets:Cash "hi"`,
        "",
      ].join("\n");
      const errors = duplicateEntryErrors({ "main.bean": source }, "main.bean");
      expect(errors.map((error) => [error.line, error.message])).toEqual([
        [4, "Duplicate entry: Balance: 2024-01-02 balance Assets:Cash 0 USD"],
      ]);
    },
  );

  it("does nothing unless the plugin is declared", () => {
    const source = SOURCE.replace(/^plugin.*\n/u, "");
    expect(duplicateEntryErrors({ "main.bean": source }, "main.bean")).toEqual(
      [],
    );
  });
});

/** Each error as `[file:line, message]`. */
const shown = (files: Record<string, string>) =>
  duplicateEntryErrors(files, "main.bean").map((error) => [
    `${error.file}:${error.line}`,
    error.message,
  ]);
const main = (...lines: string[]) => ({
  "main.bean": [
    'plugin "beancount.plugins.noduplicates"',
    "2020-01-01 open Assets:Cash USD",
    "2020-01-01 open Equity:Opening",
    ...lines,
    "",
  ].join("\n"),
});

// w31-routine/373: bean-check 3.2.3 refuses a repeated custom (a budget too), query,
// pad or document as well; the answers below are its own on the same text.
describe("duplicateEntryErrors on a custom, query, pad or document", () => {
  it("flags each on its later copy, a document after the day's other entries", () => {
    const files = main(
      '2026-01-07 document Assets:Cash "main.bean"',
      '2026-01-07 document Assets:Cash "main.bean"',
      '2026-01-01 custom "budget" Expenses:Food "monthly" 100.00 USD',
      '2026-01-01 custom "budget" Expenses:Food "monthly" 100.00 USD',
      '2026-01-02 query "food" "SELECT account WHERE account ~ \'Food\'"',
      '2026-01-02 query "food" "SELECT account WHERE account ~ \'Food\'"',
      "2026-01-05 pad Assets:Cash Equity:Opening",
      '  source: "statement"',
      "2026-01-05 pad Assets:Cash Equity:Opening ; again",
      '2026-01-07 custom "note-ish" "x"',
    );
    expect(shown(files)).toEqual([
      [
        "main.bean:7",
        'Duplicate entry: Custom: 2026-01-01 custom "budget" Expenses:Food "monthly" 100.00 USD',
      ],
      [
        "main.bean:9",
        'Duplicate entry: Query: 2026-01-02 query "food" "SELECT account WHERE account ~ \'Food\'"',
      ],
      [
        "main.bean:12",
        "Duplicate entry: Pad: 2026-01-05 pad Assets:Cash Equity:Opening",
      ],
      [
        "main.bean:5",
        'Duplicate entry: Document: 2026-01-07 document Assets:Cash "main.bean"',
      ],
    ]);
  });

  it("compares a custom directive's values in any order, as written", () => {
    expect(
      shown(
        main(
          '2026-01-01 custom "budget" Assets:Cash "monthly" 1,000.50 USD',
          '2026-01-01 custom "budget" "monthly" Assets:Cash 1000.50 USD',
          '2026-01-02 custom "z" 2026/1/5 TRUE',
          '2026-01-02 custom "z" TRUE 2026-01-05',
          // An amount, then a number: not the same two values.
          '2026-01-03 custom "x" 1 2 USD',
          '2026-01-03 custom "x" 2 1 USD',
          // A string is not the account it spells, nor 1.0 the number 1.00.
          '2026-01-04 custom "x" "Assets:Cash" 1.0',
          '2026-01-04 custom "x" Assets:Cash 1.00',
          // One value twice is not that value once.
          '2026-01-05 custom "x" "a" "a"',
          '2026-01-05 custom "x" "a"',
        ),
      ).map(([at]) => at),
    ).toEqual(["main.bean:5", "main.bean:7"]);
  });

  it("names a document's file from the folder of the file that declares it", () => {
    const files = {
      ...main(
        'include "sub/b.bean"',
        'include "other/b.bean"',
        '2026-01-03 document Assets:Cash "./a.pdf" #y #x',
        '2026-01-03 document Assets:Cash "a.pdf" #x #y',
        '2026-01-04 document Assets:Cash "x.pdf"',
      ),
      // `../x.pdf` here is main's `x.pdf`; `r.pdf` in each folder is two files.
      "sub/b.bean":
        '2026-01-04 document Assets:Cash "../x.pdf"\n2026-01-06 document Assets:Cash "r.pdf"\n',
      "other/b.bean": '2026-01-06 document Assets:Cash "r.pdf"\n',
    };
    expect(shown(files).map(([at]) => at)).toEqual([
      "main.bean:7",
      "main.bean:8",
    ]);
  });

  it("gives a note or a document the tags a pushtag holds there", () => {
    const files = main(
      "pushtag #trip",
      '2026-01-02 note Assets:Cash "hi"',
      '2026-01-02 document Assets:Cash "x.pdf"',
      "poptag #trip",
      '2026-01-02 note Assets:Cash "hi"',
      '2026-01-02 document Assets:Cash "x.pdf"',
      '2026-01-02 note Assets:Cash "hi" #trip',
    );
    expect(shown(files).map(([at]) => at)).toEqual(["main.bean:10"]);
  });

  // Stock's hash feeds the fields one after another and leaves out the type.
  it("holds a pad, an event and a query with the same two fields one entry", () => {
    expect(
      shown(
        main(
          '2026-01-05 event "Assets:Cash" "Equity:Opening"',
          "2026-01-05 pad Assets:Cash Equity:Opening",
          '2026-01-06 query "q" "SELECT 1"',
          '2026-01-06 event "q" "SELECT 1"',
          '2026-01-07 event "ab" "c"',
          '2026-01-07 event "a" "bc"',
          '2026-01-08 query "a" "b"',
          '2026-01-08 custom "a" "b"',
        ),
      ),
    ).toEqual([
      [
        "main.bean:5",
        "Duplicate entry: Pad: 2026-01-05 pad Assets:Cash Equity:Opening",
      ],
      [
        "main.bean:7",
        'Duplicate entry: Event: 2026-01-06 event "q" "SELECT 1"',
      ],
      ["main.bean:9", 'Duplicate entry: Event: 2026-01-07 event "a" "bc"'],
    ]);
  });

  // Stock drops a directive its grammar does not read; it repeats nothing.
  it("leaves out a header stock's grammar does not read", () => {
    expect(
      shown(
        main(
          '2026-01-01 custom "x" NULL',
          '2026-01-01 custom "x" NULL',
          '2026-01-03 query "a" "b" "c"',
          '2026-01-03 query "a" "b" "c"',
          '2026-01-04 note Assets:Cash "hi" Assets:Cash',
          '2026-01-04 note Assets:Cash "hi" Assets:Cash',
        ),
      ),
    ).toEqual([]);
  });
});

// w31-routine/627: stock compares a balance by its fields, each number as its
// `Decimal`, and its lexer reads `key:value` with no space as metadata. The
// answers are bean-check 3.2.3's on the same text.
describe("duplicateEntryErrors on a balance spelled two ways", () => {
  const balance = (amount: string) =>
    `2026-09-01 balance Assets:Cash ${amount} USD`;
  const lines = (...copies: (string | string[])[]) =>
    shown(main(...copies.flat())).map(([at]) => at);

  it.each([
    ["49.75", '  source: "bank"', '  source:"statement"'],
    ["49.75", "  nn:1", "  nn:2"],
    ["49.75", "  ref:Assets:Cash", "  ref:Assets:Bank:Checking"],
  ])("leaves out metadata written %s %j, %j", (amount, first, second) => {
    expect(lines([balance(amount), first], [balance(amount), second])).toEqual([
      "main.bean:6",
    ]);
  });

  it.each([
    ["49.75", "049.75"],
    ["49.75", "+49.75"],
    ["49.75", "(49+0.75)"],
    ["50", "50."],
    ["1000.00", "1,000.00"],
    ["0", "-0"],
    // `str()` of an amount is fixed point: `10/0.1` is `1.0E+2`, printed `100`.
    ["100", "(10/0.1)"],
    ["49.75~0.01", "49.75 ~ 0.01"],
    ["49.75 ~ 0.01", "49.75 ~ (0.02 / 2)"],
  ])("compares %s and %s by their value", (first, second) => {
    expect(shown(main(balance(first), balance(second)))).toEqual([
      [
        "main.bean:5",
        `Duplicate entry: Balance: 2026-09-01 balance Assets:Cash ${second} USD`,
      ],
    ]);
  });

  it.each([
    ["49.75", "49.750"],
    ["49.75", "49.75 ~ 0.01"],
    ["49.75 ~ 0.01", "49.75 ~ 0.010"],
    // A tolerance's `str()` is the `Decimal`'s own: `1.0E+2` is not `100`.
    ["49.75 ~ 100", "49.75 ~ (10/0.1)"],
  ])("tells %s from %s", (first, second) => {
    expect(lines(balance(first), balance(second))).toEqual([]);
  });
});

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

/** A posting as the engine books it. */
const leg = (
  account: string,
  number: string,
  currency = "USD",
  more: Partial<Posting> = {},
): Posting => ({ account, units: { number, currency }, ...more });
/** A transaction as the engine books it: `*`, its tags and links as written. */
const booked = (
  date: string,
  narration: string,
  postings: Posting[],
  more: Partial<Transaction> = {},
): Transaction => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
  ...more,
});

/** A transaction's lines and what the engine's stream holds for them. */
interface Copy {
  lines: string[];
  booked: Transaction;
}
const copy = (lines: string[], entry: Transaction): Copy => ({
  lines,
  booked: entry,
});

/** Each error's place, the copies written from line 4 with a blank after each. */
const flagged = (...copies: Copy[]) =>
  duplicateEntryErrors(
    {
      "main.bean": [
        'plugin "beancount.plugins.noduplicates"',
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Expenses:Food",
        ...copies.flatMap(({ lines }) => [...lines, ""]),
      ].join("\n"),
    },
    "main.bean",
    copies.map(({ booked: entry }) => entry),
  ).map((error) => `${error.file}:${error.line} ${error.message}`);

const LATTE = '2026-02-03 * "Cafe" "Latte"';
const CASH = "  Assets:Cash  -4.50 USD";
const FOOD = "  Expenses:Food  4.50 USD";
const cash = leg("Assets:Cash", "-4.50");
const food = leg("Expenses:Food", "4.50");
const latte = (postings: Posting[], more: Partial<Transaction> = {}) =>
  booked("2026-02-03", "Latte", postings, { payee: "Cafe", ...more });
const REPEATED = 'Duplicate transaction: 2026-02-03 "Latte"';
const lot = (number: string, date = "2026-02-03"): Posting =>
  leg("Assets:Broker", number, "HOOL", {
    cost: {
      number: { kind: "per_unit", value: "5.00" },
      currency: "USD",
      date,
    },
  });

// w31-routine/646: stock compares a transaction by its fields after booking,
// its postings, tags and links each as a set, metadata aside; the engine
// compared its postings in the order written and its `@@` as written, and
// its error had no file or line where the text was spelled otherwise. The
// streams are what the engine books from each text; the answers are
// bean-check 3.2.3's on it.
describe("duplicateEntryErrors on a transaction", () => {
  it.each([
    [
      "two legs",
      copy([LATTE, CASH, FOOD], latte([cash, food])),
      copy([LATTE, FOOD, CASH], latte([food, cash])),
    ],
    [
      "no payee",
      copy(
        ['2026-02-03 * "Latte"', CASH, FOOD],
        latte([cash, food], { payee: undefined }),
      ),
      copy(
        ['2026-02-03 * "Latte"', FOOD, CASH],
        latte([food, cash], { payee: undefined }),
      ),
    ],
    [
      "metadata on one",
      copy([LATTE, CASH, FOOD], latte([cash, food])),
      copy([LATTE, '  ref: "x"', FOOD, CASH], latte([food, cash])),
    ],
    [
      "a leg left out",
      copy([LATTE, CASH, "  Expenses:Food"], latte([cash, food])),
      copy([LATTE, "  Expenses:Food", CASH], latte([food, cash])),
    ],
    [
      "a buy at cost",
      copy(
        [
          '2026-02-03 * "Cafe" "Latte"',
          "  Assets:Broker  10 HOOL {5.00 USD}",
          "  Assets:Cash  -50.00 USD",
        ],
        latte([lot("10"), leg("Assets:Cash", "-50.00")]),
      ),
      copy(
        [
          '2026-02-03 * "Cafe" "Latte"',
          "  Assets:Cash  -50.00 USD",
          "  Assets:Broker  10 HOOL {5.00 USD}",
        ],
        latte([leg("Assets:Cash", "-50.00"), lot("10")]),
      ),
    ],
  ])("flags a copy with its legs swapped: %s", (_, first, second) => {
    expect(flagged(first, second)).toEqual([`main.bean:8 ${REPEATED}`]);
  });

  it("flags a copy with two of three legs swapped", () => {
    const tip = leg("Expenses:Food", "1.00", "USD", { flag: "!" });
    expect(
      flagged(
        copy(
          [
            LATTE,
            "  Assets:Cash  -5.50 USD",
            FOOD,
            "  ! Expenses:Food  1.00 USD",
          ],
          latte([leg("Assets:Cash", "-5.50"), food, tip]),
        ),
        copy(
          [
            LATTE,
            "  Assets:Cash  -5.50 USD",
            "  ! Expenses:Food  1.00 USD",
            FOOD,
          ],
          latte([leg("Assets:Cash", "-5.50"), tip, food]),
        ),
      ),
    ).toEqual([`main.bean:9 ${REPEATED}`]);
  });

  /** `10 EUR` priced as written, which the engine books at `engine` per unit. */
  const fx = (price: string, engine: string) =>
    copy(
      [
        '2026-02-04 * "FX"',
        `  Assets:Bank  10 EUR ${price}`,
        "  Assets:Cash  -11 USD",
      ],
      booked("2026-02-04", "FX", [
        leg("Assets:Bank", "10", "EUR", {
          price: { number: engine, currency: "USD" },
        }),
        leg("Assets:Cash", "-11"),
      ]),
    );
  const FX = 'Duplicate transaction: 2026-02-04 "FX"';

  it("reads a `@@` total as the per-unit price stock divides it into", () => {
    expect(
      flagged(fx("@@ 11.00 USD", "1.10"), fx("@ 1.10 USD", "1.10")),
    ).toEqual([`main.bean:8 ${FX}`]);
    // Stock's `11 / 10` is `1.1`, where the engine's stream reads `1.10`.
    expect(
      flagged(
        fx("@@ 11 USD", "1.10"),
        fx("@ 1.10 USD", "1.10"),
        fx("@ 1.1 USD", "1.1"),
      ),
    ).toEqual([`main.bean:12 ${FX}`]);
  });

  it.each([
    [
      "4.5 from 4.50",
      [LATTE, "  Assets:Cash  -4.5 USD", "  Expenses:Food  4.5 USD"],
      latte([leg("Assets:Cash", "-4.5"), leg("Expenses:Food", "4.5")]),
    ],
    [
      "! from *",
      ['2026-02-03 ! "Cafe" "Latte"', CASH, FOOD],
      latte([cash, food], { flag: "!" }),
    ],
    [
      'a "" payee from none',
      ['2026-02-03 * "" "Latte"', CASH, FOOD],
      latte([cash, food], { payee: "" }),
    ],
  ])("tells %s, as stock does", (_, lines, entry) => {
    expect(
      flagged(
        copy([LATTE, CASH, FOOD], latte([cash, food])),
        copy(lines, entry),
        copy([LATTE, FOOD, CASH], latte([food, cash])),
      ),
    ).toEqual([`main.bean:12 ${REPEATED}`]);
  });

  it.each([
    [
      "txn for *",
      copy(['2026-02-03 txn "Cafe" "Latte"', CASH, FOOD], latte([cash, food])),
    ],
    [
      "#b #a for #a #b",
      copy(
        [`${LATTE} #b #a`, CASH, FOOD],
        latte([cash, food], { tags: ["b", "a"] }),
      ),
    ],
    [
      "^y ^x for ^x ^y",
      copy(
        [`${LATTE} ^y ^x`, CASH, FOOD],
        latte([cash, food], { links: ["y", "x"] }),
      ),
    ],
    [
      "a 2026/02/03 date",
      copy(['2026/02/03 * "Cafe" "Latte"', FOOD, CASH], latte([food, cash])),
    ],
    ["an amount written out", copy([LATTE, FOOD, CASH], latte([food, cash]))],
  ])("places a copy spelled otherwise: %s", (name, second) => {
    const first = name.startsWith("#")
      ? copy(
          [`${LATTE} #a #b`, CASH, FOOD],
          latte([cash, food], { tags: ["a", "b"] }),
        )
      : name.startsWith("^")
        ? copy(
            [`${LATTE} ^x ^y`, CASH, FOOD],
            latte([cash, food], { links: ["x", "y"] }),
          )
        : name.startsWith("an amount")
          ? copy([LATTE, CASH, "  Expenses:Food"], latte([cash, food]))
          : copy([LATTE, CASH, FOOD], latte([cash, food]));
    expect(flagged(first, second)).toEqual([`main.bean:8 ${REPEATED}`]);
  });

  it("places a copy that takes its tag from a pushtag", () => {
    expect(
      flagged(
        copy(
          [`${LATTE} #trip`, CASH, FOOD],
          latte([cash, food], { tags: ["trip"] }),
        ),
        copy(
          ["pushtag #trip", LATTE, FOOD, CASH, "poptag #trip"],
          latte([food, cash], { tags: ["trip"] }),
        ),
      ),
    ).toEqual([`main.bean:9 ${REPEATED}`]);
  });

  it("places a buy that writes its lot's date, and a sale that names its lot otherwise", () => {
    const sale = (cost: string) =>
      copy(
        [
          '2026-02-05 * "Sell"',
          `  Assets:Broker  -2 HOOL ${cost} @ 6.00 USD`,
          "  Assets:Cash  12.00 USD",
          "  Income:Gains  -2.00 USD",
        ],
        booked("2026-02-05", "Sell", [
          { ...lot("-2"), price: { number: "6.00", currency: "USD" } },
          leg("Assets:Cash", "12.00"),
          leg("Income:Gains", "-2.00"),
        ]),
      );
    expect(
      flagged(
        copy(
          [
            LATTE,
            "  Assets:Broker  10 HOOL {5.00 USD}",
            "  Assets:Cash  -50.00 USD",
          ],
          latte([lot("10"), leg("Assets:Cash", "-50.00")]),
        ),
        copy(
          [
            LATTE,
            "  Assets:Broker  10 HOOL {5.00 USD, 2026-02-03}",
            "  Assets:Cash  -50.00 USD",
          ],
          latte([lot("10"), leg("Assets:Cash", "-50.00")]),
        ),
        sale("{}"),
        sale("{5.00 USD}"),
        sale("{2026-02-03}"),
      ),
    ).toEqual([
      `main.bean:8 ${REPEATED}`,
      'main.bean:17 Duplicate transaction: 2026-02-05 "Sell"',
      'main.bean:22 Duplicate transaction: 2026-02-05 "Sell"',
    ]);
  });

  it.each([
    [
      "another narration",
      copy(
        ['2026-02-03 * "Cafe" "Mocha"', FOOD, CASH],
        booked("2026-02-03", "Mocha", [food, cash], { payee: "Cafe" }),
      ),
    ],
    [
      "another payee",
      copy(
        ['2026-02-03 * "Bar" "Latte"', FOOD, CASH],
        latte([food, cash], { payee: "Bar" }),
      ),
    ],
    [
      "another flag",
      copy(
        ['2026-02-03 ! "Cafe" "Latte"', FOOD, CASH],
        latte([food, cash], { flag: "!" }),
      ),
    ],
    [
      "other legs",
      copy(
        [
          LATTE,
          "  id: 7",
          "  Expenses:Food  5.00 USD ; a comment",
          "  Assets:Cash  -5.00 USD",
        ],
        latte([leg("Expenses:Food", "5.00"), leg("Assets:Cash", "-5.00")]),
      ),
    ],
  ])(
    "leaves the copy its own place, past a same-day entry with %s between",
    (_, between) => {
      const at = 8 + between.lines.length + 1;
      expect(
        flagged(
          copy([LATTE, CASH, FOOD], latte([cash, food])),
          between,
          copy([LATTE, FOOD, CASH], latte([food, cash])),
        ),
      ).toEqual([`main.bean:${at} ${REPEATED}`]);
    },
  );

  // Stock books none of a transaction whose sale finds no lot, and keeps it
  // with no postings; one it cannot categorize it leaves out.
  it("compares a transaction whose booking failed by its header alone", () => {
    const failed = (units: string, uncategorized = false) => {
      const entry = booked("2026-02-05", "Sell", [
        leg("Assets:Broker", units, "HOOL"),
        leg("Assets:Cash", "1"),
      ]);
      markUnbookedDirective(entry);
      if (uncategorized) markUncategorizedDirective(entry);
      return copy(
        [
          '2026-02-05 * "Sell"',
          `  Assets:Broker  ${units} HOOL {7.00 USD}`,
          "  Assets:Cash  1 USD",
        ],
        entry,
      );
    };
    expect(flagged(failed("-2"), failed("-3"))).toEqual([
      'main.bean:8 Duplicate transaction: 2026-02-05 "Sell"',
    ]);
    expect(flagged(failed("-2", true), failed("-2", true))).toEqual([]);
  });
});

// w31-routine/374: stock reads a day's transactions by line, then in the
// order it loaded their files, whatever file they are in.
describe("duplicateEntryErrors on a transaction in two files", () => {
  const LINES = [
    '2024-01-03 * "Shop" "Dup"',
    "  Assets:Cash  1 USD",
    "  Equity:Opening",
  ];
  const entry = () =>
    booked(
      "2024-01-03",
      "Dup",
      [leg("Assets:Cash", "1"), leg("Equity:Opening", "-1")],
      { payee: "Shop" },
    );
  const located = (files: Record<string, string>, copies = 2) =>
    duplicateEntryErrors(
      files,
      "main.bean",
      Array.from({ length: copies }, entry),
    ).map((error) => `${error.file}:${error.line}`);
  const MAIN = [
    'plugin "beancount.plugins.noduplicates"',
    'include "other.bean"',
    "",
    ...LINES,
  ].join("\n");

  it("puts the error on the copy with the higher line, whatever its file", () => {
    expect(
      located({ "main.bean": MAIN, "other.bean": LINES.join("\n") }),
    ).toEqual(["main.bean:4"]);
    // Lines written above the included copy make it the later one.
    expect(
      located({
        "main.bean": MAIN,
        "other.bean": ["; one", "; two", "; three", ...LINES].join("\n"),
      }),
    ).toEqual(["other.bean:4"]);
  });

  it("breaks a tie on one line by stock's load order, breadth first", () => {
    // main loads a and b, a loads c: stock reads main, a, b, c.
    expect(
      located({
        "main.bean":
          'plugin "beancount.plugins.noduplicates"\ninclude "a.bean"\ninclude "b.bean"\n',
        "a.bean": 'include "c.bean"\n',
        "b.bean": ["; b", ...LINES].join("\n"),
        "c.bean": ["; c", ...LINES].join("\n"),
      }),
    ).toEqual(["c.bean:2"]);
  });

  it("places a copy with its legs swapped in an included file", () => {
    const swapped = [
      '2024-01-03 txn "Shop" "Dup"',
      "  Equity:Opening",
      "  Assets:Cash  1 USD",
    ];
    const files = {
      "main.bean": [
        'plugin "beancount.plugins.noduplicates"',
        'include "other.bean"',
        ...LINES,
      ].join("\n"),
      "other.bean": ["; other", ...swapped].join("\n"),
    };
    const other = booked(
      "2024-01-03",
      "Dup",
      [leg("Equity:Opening", "-1"), leg("Assets:Cash", "1")],
      { payee: "Shop" },
    );
    expect(
      duplicateEntryErrors(files, "main.bean", [other, entry()]).map(
        (error) => `${error.file}:${error.line}`,
      ),
    ).toEqual(["main.bean:3"]);
  });
});

describe("reconcileDuplicateErrors", () => {
  it("puts stock's errors in place of the engine's", () => {
    const engine: BeancountError = {
      message: REPEATED,
      code: "PLUGIN",
      phase: "plugin",
      hint: null,
      file: null,
      line: null,
      column: null,
      end_line: null,
      end_column: null,
      severity: "error",
    };
    const other = {
      ...engine,
      message: "Unrelated",
      file: "main.bean",
      line: 2,
    };
    const source = [
      'plugin "beancount.plugins.noduplicates"',
      LATTE,
      CASH,
      FOOD,
      LATTE,
      FOOD,
      CASH,
    ].join("\n");
    expect(
      reconcileDuplicateErrors(
        [engine, other],
        [latte([cash, food]), latte([food, cash])],
        { "main.bean": source },
        "main.bean",
      ).map((error) => `${error.file}:${error.line} ${error.message}`),
    ).toEqual(["main.bean:2 Unrelated", `main.bean:5 ${REPEATED}`]);
  });
});

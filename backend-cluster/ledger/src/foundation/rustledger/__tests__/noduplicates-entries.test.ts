import { duplicateEntryErrors } from "../noduplicates";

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

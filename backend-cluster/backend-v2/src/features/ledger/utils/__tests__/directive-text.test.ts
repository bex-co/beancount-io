import {
  directiveHeaders,
  insertDirectives,
  parseDirectiveText,
  quoteOpeningLine,
} from "@/features/ledger/utils/directive-text";
import { BadUserInputError } from "@/shared/errors";
import { simpleLedgerTemplate } from "../ledger-template";

const txn = (date: string, payee: string) =>
  [
    `${date} * "${payee}" "note"`,
    "  Expenses:Food   10.00 USD",
    "  Assets:Cash    -10.00 USD",
  ].join("\n");

describe("parseDirectiveText", () => {
  it("keeps a transaction's postings with it", () => {
    const [directive, ...rest] = parseDirectiveText(txn("2026-03-01", "Cafe"));
    expect(rest).toEqual([]);
    expect(directive).toEqual({
      date: "2026-03-01",
      kind: "Transaction",
      text: txn("2026-03-01", "Cafe"),
    });
  });

  it("splits several directives and classifies each for file routing", () => {
    const directives = parseDirectiveText(
      [
        "2026-01-01 open Assets:Cash USD",
        "",
        txn("2026-02-01", "Shop"),
        "",
        "2026-02-02 price USD 1.00 USD",
        "2026-02-03 balance Assets:Cash 90.00 USD",
      ].join("\n"),
    );
    expect(directives.map((d) => [d.date, d.kind])).toEqual([
      ["2026-01-01", "Open"],
      ["2026-02-01", "Transaction"],
      ["2026-02-02", "Price"],
      ["2026-02-03", "Balance"],
    ]);
  });

  // w31-routine/151: `budget_file` routes a budget, and a budget is the custom type.
  it('classifies a custom "budget" as a budget and every other custom as custom', () => {
    const directives = parseDirectiveText(
      [
        '2026-09-01 custom "budget" Expenses:Food "monthly" 400.00 USD',
        '2026-09-01 custom\t"budget" Expenses:Food "yearly" 4800.00 USD',
        '2026-09-01 custom "budgets" Expenses:Food "monthly" 1 USD',
        '2026-09-01 custom "other" "budget" Expenses:Food',
        '2026-09-01 query "budget" "SELECT account"',
      ].join("\n"),
    );
    expect(directives.map((d) => d.kind)).toEqual([
      "Budget",
      "Budget",
      "Custom",
      "Custom",
      "Custom",
    ]);
  });

  // w31-routine/551: stock Beancount requires no whitespace between `custom`
  // and its quoted type string and unescapes the string (`cunescape`).
  it("classifies custom directives without space before quotes or with escaped types", () => {
    const text = [
      '2026-09-01 custom"budget" Expenses:Food "monthly" 400.00 USD',
      String.raw`2026-09-01 custom "bud\get" Expenses:Food "monthly" 400.00 USD`,
      String.raw`2026-09-01 custom"bud\get"Expenses:Food"monthly"400.00USD`,
      '2026-09-01 custom"other" "x"',
      '2026-09-01 custom"budgets" Expenses:Food "monthly" 1 USD',
      String.raw`2026-09-01 custom "bud\nget" Expenses:Food "monthly" 1 USD`,
      String.raw`2026-09-01 custom "bud\\get" Expenses:Food "monthly" 1 USD`,
      String.raw`2026-09-01 custom "budge\t" Expenses:Food "monthly" 1 USD`,
      String.raw`2026-09-01 custom "\budget" Expenses:Food "monthly" 1 USD`,
      '2026-09-01 event"location""NYC"',
      '2026-09-01 query"q""SELECT 1"',
    ].join("\n");
    const expected = [
      "Budget",
      "Budget",
      "Budget",
      "Custom",
      "Custom",
      "Custom",
      "Custom",
      "Custom",
      "Custom",
      "Event",
      "Custom",
    ];
    expect(parseDirectiveText(text).map((d) => d.kind)).toEqual(expected);
    expect(directiveHeaders(text).map((h) => h.kind)).toEqual(expected);

    // Neither `custom"budget"` nor `custom"other"` is misclassified as a
    // Transaction, so pushtag/pushmeta never annotate them.
    const scoped = parseDirectiveText(
      [
        "pushtag #trip",
        'pushmeta trip: "Lisbon"',
        '2026-09-01 custom"budget" Expenses:Food "monthly" 400.00 USD',
        '2026-09-01 custom"other" "x"',
        "popmeta trip:",
        "poptag #trip",
      ].join("\n"),
    );
    expect(scoped.map((d) => [d.kind, d.text])).toEqual([
      [
        "Budget",
        '2026-09-01 custom"budget" Expenses:Food "monthly" 400.00 USD',
      ],
      ["Custom", '2026-09-01 custom"other" "x"'],
    ]);
  });

  it("carries a comment above a directive along with it", () => {
    const [directive] = parseDirectiveText(
      `; groceries\n${txn("2026-03-01", "Shop")}`,
    );
    expect(directive.text.startsWith("; groceries\n")).toBe(true);
  });

  // w31-routine/498: a blank line between a leading `;` comment and the first
  // directive stays in `directive.text`, matching later directives in a batch.
  it("keeps a blank line between leading comments and the first directive", () => {
    const [directive] = parseDirectiveText(
      [
        "",
        "; section header",
        "; detail",
        "",
        '2026-08-25 note Assets:Cash "hello"',
      ].join("\n"),
    );
    expect(directive.text).toBe(
      [
        "; section header",
        "; detail",
        "",
        '2026-08-25 note Assets:Cash "hello"',
      ].join("\n"),
    );
  });

  // w23-routine/041: the stack is positional, but each appended entry moves to its
  // date position, so the statements ended up apart from the entries they
  // annotated. They are applied to those entries instead.
  it("writes a pushed tag onto each enclosed transaction, note and document and drops the statements", () => {
    const parsed = parseDirectiveText(
      [
        "pushtag #trip",
        '2026-01-02 * "Cafe" #food ; lunch',
        "  Assets:Cash  -3 USD",
        "  Expenses:Food",
        '2026-01-02 note Assets:Cash "left a tip"',
        '2026-01-02 document Assets:Cash "receipt.pdf" ^case-1 ; scan',
        "2026-01-02 balance Assets:Cash 0 USD",
        "poptag #trip",
        '2026-01-03 * "Home"',
        "  Assets:Cash  -1 USD",
        "  Expenses:Food",
      ].join("\n"),
    );
    expect(parsed.map(({ date, kind }) => ({ date, kind }))).toEqual([
      { date: "2026-01-02", kind: "Transaction" },
      { date: "2026-01-02", kind: "Note" },
      { date: "2026-01-02", kind: "Document" },
      { date: "2026-01-02", kind: "Balance" },
      { date: "2026-01-03", kind: "Transaction" },
    ]);
    expect(parsed[0]!.text.split("\n")[0]).toBe(
      '2026-01-02 * "Cafe" #food #trip ; lunch',
    );
    // w31-routine/018: Beancount, and the hosted engine, tag notes and documents from
    // the stack too; the appended note and document had silently lost it.
    expect(parsed[1]!.text).toBe(
      '2026-01-02 note Assets:Cash "left a tip" #trip',
    );
    expect(parsed[2]!.text).toBe(
      '2026-01-02 document Assets:Cash "receipt.pdf" ^case-1 #trip ; scan',
    );
    // No other directive carries a tag.
    expect(parsed[3]!.text).toBe("2026-01-02 balance Assets:Cash 0 USD");
    expect(parsed[4]!.text).not.toContain("#trip");
  });

  // w31-routine/018: the header ends where its strings do.
  it("writes the stack onto a header whose string runs onto an indented line", () => {
    const [txn, note] = parseDirectiveText(
      [
        "pushtag #trip",
        'pushmeta where: "Lisbon"',
        '2026-01-02 * "Cafe" "first line',
        '  second line" ; c',
        "  Assets:Cash  -3 USD",
        "  Expenses:Food",
        '2026-01-02 note Assets:Cash "first line',
        '  second line" ; c',
        "popmeta where:",
        "poptag #trip",
      ].join("\n"),
    );
    expect(txn.text).toBe(
      [
        '2026-01-02 * "Cafe" "first line',
        '  second line" #trip ; c',
        '  where: "Lisbon"',
        "  Assets:Cash  -3 USD",
        "  Expenses:Food",
      ].join("\n"),
    );
    // A note takes the tag, and no pushed metadata (w31-routine/370).
    expect(note.text).toBe(
      [
        '2026-01-02 note Assets:Cash "first line',
        '  second line" #trip ; c',
      ].join("\n"),
    );
  });

  it("does not count a tag inside a string as one the entry writes", () => {
    const parsed = parseDirectiveText(
      [
        "pushtag #trip",
        '2026-01-02 * "Cafe" "dinner #trip day"',
        "  Assets:Cash  -3 USD",
        "  Expenses:Food",
        '2026-01-02 note Assets:Cash "see #trip"',
        "poptag #trip",
      ].join("\n"),
    );
    expect(parsed[0]!.text.split("\n")[0]).toBe(
      '2026-01-02 * "Cafe" "dinner #trip day" #trip',
    );
    expect(parsed[1]!.text).toBe(
      '2026-01-02 note Assets:Cash "see #trip" #trip',
    );
  });

  it("reads the entry's own tag lines, and stops its own keys at the first posting", () => {
    const [entry] = parseDirectiveText(
      [
        "pushtag #trip",
        'pushmeta where: "Lisbon"',
        '2026-01-02 * "Cafe"',
        "  #trip",
        "  Assets:Cash  -3 USD",
        '    where: "posting"',
        "  Expenses:Food",
        "popmeta where:",
        "poptag #trip",
      ].join("\n"),
    );
    // A posting's key is the posting's: the entry still takes the pushed one.
    expect(entry.text).toBe(
      [
        '2026-01-02 * "Cafe"',
        '  where: "Lisbon"',
        "  #trip",
        "  Assets:Cash  -3 USD",
        '    where: "posting"',
        "  Expenses:Food",
      ].join("\n"),
    );
  });

  it("writes pushed metadata onto each enclosed transaction under its header", () => {
    const parsed = parseDirectiveText(
      [
        'pushmeta trip: "Lisbon"',
        '2026-01-02 * "Cafe"',
        "  Assets:Cash  -3 USD",
        "  Expenses:Food",
        '2026-01-03 * "Bar"',
        '  trip: "kept"',
        "  Assets:Cash  -4 USD",
        "  Expenses:Food",
        "popmeta trip:",
      ].join("\n"),
    );
    expect(parsed[0]!.text.split("\n").slice(0, 2)).toEqual([
      '2026-01-02 * "Cafe"',
      '  trip: "Lisbon"',
    ]);
    // An entry's own value for the key stands.
    expect(parsed[1]!.text.split("\n").slice(0, 3)).toEqual([
      '2026-01-03 * "Bar"',
      '  trip: "kept"',
      "  Assets:Cash  -4 USD",
    ]);
  });

  // w31-routine/370: Beancount's grammar gives the `pushmeta` stack to transactions
  // alone. A note written with the key under it read as a note with that key
  // on stock, where the text as sent gives it none.
  it("writes no pushed metadata under any other directive, and still tags a note", () => {
    const others = [
      '2026-01-02 note Assets:Cash "called the bank"',
      '2026-01-02 event "location" "Lisbon"',
      "2026-01-02 price EUR 1.10 USD",
      "2026-01-02 balance Assets:Cash  -3 USD",
      "2026-01-02 open Expenses:Travel",
      '2026-01-02 open Expenses:Fun\n  trip: "kept"',
      "2026-01-02 commodity EUR",
      '2026-01-02 custom "budget" Expenses:Food "monthly" 1.00 USD',
    ];
    const parsed = parseDirectiveText(
      [
        "pushtag #trip",
        'pushmeta trip: "Lisbon"',
        '2026-01-02 * "Cafe"',
        "  Assets:Cash  -3 USD",
        "  Expenses:Food",
        ...others,
        "popmeta trip:",
        "poptag #trip",
      ].join("\n"),
    );
    expect(parsed.map((directive) => directive.text)).toEqual([
      [
        '2026-01-02 * "Cafe" #trip',
        '  trip: "Lisbon"',
        "  Assets:Cash  -3 USD",
        "  Expenses:Food",
      ].join("\n"),
      `${others[0]} #trip`,
      ...others.slice(1),
    ]);
  });

  // w31-routine/243: one value as Beancount's grammar reads it, however it is spelled.
  it.each([
    '"Lisbon"',
    '"Lisbon" ; the trip',
    "Assets:My-Bank",
    "2026-01-01",
    "2024-02-29",
    "2026/02/28",
    "2026-02-028",
    '"2026-02-30"',
    "USD",
    "/ESZ24",
    "/6E",
    "2 /6E",
    "10/4 USD",
    "#trip",
    "TRUE",
    "FALSE",
    '"true"',
    "True:Cash",
    "NULL",
    "-2",
    "1 - 2 USD",
    "1-2",
    "10/4",
    "1,000.00 USD",
    "(1 + 2) * 3 USD",
    "100USD",
  ])("writes a pushed value Beancount reads as one: %p", (value) => {
    const [entry] = parseDirectiveText(
      [
        `pushmeta trip: ${value}`,
        '2026-01-02 * "Cafe"',
        "  Assets:Cash  -3 USD",
        "  Expenses:Food",
        "popmeta trip:",
      ].join("\n"),
    );
    expect(entry!.text.split("\n").slice(0, 2)).toEqual([
      '2026-01-02 * "Cafe"',
      `  trip: ${value.replace(/ ; .*$/, "")}`,
    ]);
  });

  // w31-routine/029: Beancount keeps a stack of values per key. A second `pushmeta`
  // of a key shadows the first until its `popmeta` brings the first back; the
  // text was refused at its second `popmeta`, and an entry between the two
  // pops lost the outer value.
  it("restores a key's outer value when its inner pushmeta is popped", () => {
    const parsed = parseDirectiveText(
      [
        'pushmeta qa-k: "outer"',
        'pushmeta qa-k: "inner"',
        '2026-09-10 * "T1A" "inner scope"',
        "  Expenses:Food:Coffee   1.00 USD",
        "  Assets:Cash",
        "popmeta qa-k:",
        '2026-09-11 * "T1B" "outer scope"',
        "  Expenses:Food:Coffee   1.00 USD",
        "  Assets:Cash",
        "popmeta qa-k:",
        '2026-09-12 note Assets:Cash "after both"',
      ].join("\n"),
    );
    // Stock Beancount 3.2.3 reads T1A "inner" and T1B "outer".
    expect(parsed.map((directive) => directive.text)).toEqual([
      [
        '2026-09-10 * "T1A" "inner scope"',
        '  qa-k: "inner"',
        "  Expenses:Food:Coffee   1.00 USD",
        "  Assets:Cash",
      ].join("\n"),
      [
        '2026-09-11 * "T1B" "outer scope"',
        '  qa-k: "outer"',
        "  Expenses:Food:Coffee   1.00 USD",
        "  Assets:Cash",
      ].join("\n"),
      '2026-09-12 note Assets:Cash "after both"',
    ]);
  });

  it("writes the latest push of a key under a nested scope, below the entry's own value", () => {
    const parsed = parseDirectiveText(
      [
        'pushmeta qa-c: "pushed"',
        '2026-09-26 * "PAYEE-C1" "own key"',
        '  qa-c: "own"',
        "  Expenses:Food   1.00 USD",
        "  Assets:Cash",
        '2026-09-27 * "PAYEE-C2" "no key of its own"',
        "  Expenses:Food   2.00 USD",
        "  Assets:Cash",
        'pushmeta qa-c: "inner"',
        '2026-09-28 * "PAYEE-C3" "own key, nested"',
        '  qa-c: "own-3"',
        "  Expenses:Food   3.00 USD",
        "  Assets:Cash",
        '2026-09-28 * "PAYEE-C4" "nested, no key of its own"',
        "  Expenses:Food   4.00 USD",
        "  Assets:Cash",
        "popmeta qa-c:",
        "popmeta qa-c:",
      ].join("\n"),
    );
    // Stock Beancount 3.2.3's `entry_meta('qa-c')` for each, in order.
    expect(
      parsed.map((directive) =>
        directive.text.split("\n").filter((line) => line.includes("qa-c:")),
      ),
    ).toEqual([
      ['  qa-c: "own"'],
      ['  qa-c: "pushed"'],
      ['  qa-c: "own-3"'],
      ['  qa-c: "inner"'],
    ]);
  });

  it.each([
    [
      "pushtag #trip\n2026-01-02 open Assets:Cash",
      "line 1: pushed #trip is never popped",
    ],
    [
      'pushmeta trip: "x"\n2026-01-02 open Assets:Cash',
      "line 1: pushed metadata is never popped",
    ],
    [
      "2026-01-02 open Assets:Cash\npoptag #trip",
      "line 2: `poptag #trip` has no matching pushtag",
    ],
    [
      "2026-01-02 open Assets:Cash\npopmeta trip:",
      "line 2: `popmeta trip:` has no matching pushmeta",
    ],
    // w31-routine/029: one pop per push of the key, as stock Beancount counts them.
    [
      'pushmeta qa-k: "outer"\npushmeta qa-k: "inner"\n2026-01-02 open Assets:Cash\npopmeta qa-k:\npopmeta qa-k:\npopmeta qa-k:',
      "line 6: `popmeta qa-k:` has no matching pushmeta",
    ],
    [
      'pushmeta qa-k: "outer"\npushmeta qa-k: "inner"\n2026-01-02 open Assets:Cash\npopmeta qa-k:',
      "line 1: pushed metadata is never popped",
    ],
    [
      "pushtag trip\n2026-01-02 open Assets:Cash",
      "line 1: `pushtag` takes one #tag",
    ],
    // w23-routine/237: the lexer's metadata key needs two characters.
    [
      'pushmeta k: "x"\n2026-01-02 open Assets:Cash\npopmeta k:',
      'line 1: a metadata key needs at least two characters: pushmeta k: "x"',
    ],
    [
      "2026-01-02 open Assets:Cash\npopmeta k:",
      "line 2: a metadata key needs at least two characters: popmeta k:",
    ],
    [
      'pushmeta 1k: "x"\n2026-01-02 open Assets:Cash',
      'line 1: `pushmeta` takes a metadata key: pushmeta 1k: "x"',
    ],
    // w31-routine/243: Beancount's grammar takes one value after a pushed key, and
    // nothing after a popped one; it drops either statement at its syntax
    // error, so it pushes or pops nothing.
    ...[
      '"a" "b"',
      '"a" 1',
      "1 USD 2",
      "USD EUR",
      "Assets:Cash USD",
      "TRUE FALSE",
      "#a #b",
      "1 2",
      "1 +",
      "(1 USD",
      "1 (2)",
      "1 TRUE",
      "2026-01-01 1",
    ].map((value): [string, string] => [
      `pushmeta trip: ${value} ; why\n2026-01-02 open Assets:Cash\npopmeta trip:`,
      `line 1: \`pushmeta\` takes one value: a string, a date, an account, a currency, a tag, or a number with an optional currency: pushmeta trip: ${value} ; why`,
    ]),
    [
      'pushmeta trip: "x"\n2026-01-02 open Assets:Cash\npopmeta trip: "x"',
      'line 3: `popmeta` takes a metadata key and nothing after it: popmeta trip: "x"',
    ],
    // w31-routine/248: Beancount's bools are TRUE and FALSE. Its lexer refuses any
    // other spelling, and a word that starts with one, and drops the
    // statement, so it pushes nothing; copied onto the entry, the word was
    // refused there.
    ...["true", "True", "false", "False", "true,", "trueX", "False ; why"].map(
      (value): [string, string] => [
        `pushmeta reviewed: ${value}\n2026-01-02 open Assets:Cash\npopmeta reviewed:`,
        `line 1: \`pushmeta\` writes a bool as TRUE or FALSE, in capitals; Beancount refuses \`true\`, \`True\`, \`false\` and \`False\`: pushmeta reviewed: ${value}`,
      ],
    ),
    // w31-routine/259: Beancount builds a date with `datetime.date`, so a day the
    // calendar lacks is its lexer's error and it drops the statement; copied
    // onto the entry, the date was refused there.
    ...[
      "2026-02-30",
      "2026-02-29",
      "0000-00-00",
      "2026-13-01",
      "2026-04-31",
      "10000-01-01",
      "2026/02/30",
      "2026-02-030",
      "4294967296-01-01",
      "2026-02-30 ; due",
    ].map((value): [string, string] => [
      `pushmeta due: ${value}\n2026-01-02 open Assets:Cash\npopmeta due:`,
      `line 1: \`pushmeta\` writes a date that is no calendar day, which Beancount refuses; write a real day as YYYY-MM-DD, or quote the value to keep it as text: pushmeta due: ${value}`,
    ]),
  ])("refuses an unbalanced or malformed stack: %p", (text, message) => {
    expect(() => parseDirectiveText(text)).toThrow(message);
  });

  // w31-routine/294: Beancount's lexer reads a token written against a stack
  // statement's keyword as one of its own (`pushtag1` is the keyword and a
  // number) and drops the statement, as the ledger service now reads it, so
  // appended text with one is refused rather than written into the file.
  it.each([
    ["pushtag1 #trip", "line 1: not a Beancount directive: pushtag1 #trip"],
    ["pushtags #trip", "line 1: not a Beancount directive: pushtags #trip"],
    ["pushtag- #trip", "line 1: `pushtag` takes one #tag: pushtag- #trip"],
    ['pushtag"q" #trip', '`pushtag` takes one #tag: pushtag"q" #trip'],
    [
      'pushmeta1 trip: "x"',
      'line 1: not a Beancount directive: pushmeta1 trip: "x"',
    ],
    [
      "popmeta& trip:",
      "line 1: `popmeta` takes a metadata key: popmeta& trip:",
    ],
  ])("refuses %p, a token written against the keyword", (line, message) => {
    expect(() =>
      parseDirectiveText(`${line}\n2026-01-02 open Assets:Cash`),
    ).toThrow(message);
  });

  // w23-routine/018: these reconfigure the whole ledger, and were appended with "No
  // new bean-check errors".
  it.each([
    ['option "operating_currency" "EUR"', "option"],
    ['plugin "beancount.plugins.auto_accounts"', "plugin"],
    ['include "other.bean"', "include"],
  ])("refuses %s, naming the line and the file-edit route", (line, keyword) => {
    const text = `2026-01-02 open Assets:Cash USD\n${line}`;
    expect(() => parseDirectiveText(text)).toThrow(
      new RegExp(`line 2: \`${keyword}\` configures the ledger`),
    );
    try {
      parseDirectiveText(text);
    } catch (error) {
      expect(error).toBeInstanceOf(BadUserInputError);
      expect((error as BadUserInputError).metadata).toMatchObject({
        field: "text",
        hint: expect.stringContaining("updateLedgerFiles"),
      });
    }
  });

  // w31-routine/559: stock Beancount and rustledger recover from an indented
  // configuration or stack directive and execute it against the whole ledger.
  it.each([
    ['  option "documents" "qa-nonexistent-docs"', "option", 2],
    ['  option"documents""qa-nonexistent-docs"', "option", 2],
    ['\toption "operating_currency" "EUR"', "option", 2],
    ['  plugin "beancount.plugins.auto_accounts"', "plugin", 2],
    ['  plugin"beancount.plugins.auto_accounts"', "plugin", 2],
    ['  include "qa-nonexistent.bean"', "include", 2],
    ['  include"qa-nonexistent.bean"', "include", 2],
    ['\n  plugin "beancount.plugins.auto_accounts"', "plugin", 3],
    ['\n  option"documents""qa-nonexistent-docs"', "option", 3],
  ])(
    "refuses indented configuration directive %p",
    (continuation, keyword, expectedLine) => {
      const text = `2026-08-30 open Assets:QaProbe\n${continuation}`;
      expect.hasAssertions();
      expect(() => parseDirectiveText(text)).toThrow(
        new RegExp(
          `line ${expectedLine}: \`${keyword}\` configures the ledger`,
        ),
      );
      try {
        parseDirectiveText(text);
      } catch (error) {
        expect(error).toBeInstanceOf(BadUserInputError);
        expect((error as BadUserInputError).metadata).toMatchObject({
          field: "text",
          hint: expect.stringContaining("updateLedgerFiles"),
        });
      }
    },
  );

  it("refuses indented configuration directive after a closed multiline string or stray quote", () => {
    expect(() =>
      parseDirectiveText(
        [
          '2026-08-30 note Assets:QaProbe "first',
          '  second"',
          '  plugin "beancount.plugins.auto_accounts"',
        ].join("\n"),
      ),
    ).toThrow(/line 3: `plugin` configures the ledger/);
    expect(() =>
      parseDirectiveText(
        [
          '2026-08-30 * "BESTBUY" "Dell 27" Monitor"',
          '  plugin "beancount.plugins.auto_accounts"',
        ].join("\n"),
      ),
    ).toThrow(/line 2: `plugin` configures the ledger/);
  });

  it.each([
    ["  pushtag #leaked", "pushtag", 2],
    ["  pushtag#leaked", "pushtag", 2],
    ["  poptag #leaked", "poptag", 2],
    ["  poptag#leaked", "poptag", 2],
    ['  pushmeta trip: "Lisbon"', "pushmeta", 2],
    ["  popmeta trip:", "popmeta", 2],
    ["\n  pushtag #leaked", "pushtag", 3],
  ])(
    "refuses indented stack statement %p",
    (continuation, keyword, expectedLine) => {
      const text = `2026-08-30 open Assets:QaProbe\n${continuation}`;
      expect.hasAssertions();
      expect(() => parseDirectiveText(text)).toThrow(
        new RegExp(
          `line ${expectedLine}: \`${keyword}\` must start at column zero`,
        ),
      );
      try {
        parseDirectiveText(text);
      } catch (error) {
        expect(error).toBeInstanceOf(BadUserInputError);
        expect((error as BadUserInputError).metadata).toMatchObject({
          field: "text",
        });
      }
    },
  );

  it("keeps metadata keys named like configuration or stack keywords and multiline strings", () => {
    const withMeta = [
      '2026-08-30 * "Shop" "Receipt"',
      '  option: "val"',
      '  plugin: "val"',
      '  include: "val"',
      '  pushtag: "val"',
      '  poptag: "val"',
      '  pushmeta: "val"',
      '  popmeta: "val"',
      '  option-name: "val"',
      '  plugin_id: "val"',
      '  included: "val"',
      '  ; plugin "beancount.plugins.auto_accounts"',
      "  Expenses:Food   10.00 USD",
      "  Assets:Cash    -10.00 USD",
    ].join("\n");
    expect(parseDirectiveText(withMeta)).toHaveLength(1);

    const withMultilineString = [
      '2026-08-30 note Assets:Cash "first line',
      '  option \\"documents\\" \\"qa-docs\\"',
      '  plugin \\"beancount.plugins.auto_accounts\\"',
      '  include \\"other.bean\\"',
      "  pushtag #not-a-tag",
      '  last line"',
    ].join("\n");
    expect(parseDirectiveText(withMultilineString)).toHaveLength(1);

    const withMultilineMeta = [
      '2026-08-30 * "Shop" "Note"',
      '  note: "line one',
      "  option something",
      "  plugin something",
      "",
      '  include something"',
      "  Expenses:Food   10.00 USD",
      "  Assets:Cash    -10.00 USD",
    ].join("\n");
    expect(parseDirectiveText(withMultilineMeta)).toHaveLength(1);
  });

  // w31-routine/566: stock Beancount and the hosted ledger engine also recover
  // and execute configuration and stack statements placed later on a dated
  // header line or an indented posting/metadata line (or after a closed
  // multiline string).
  it.each([
    ['2026-01-02 * "Cafe" option "operating_currency" "EUR"', "option", 1],
    ['2026-01-02 * "Cafe"option"operating_currency""EUR"', "option", 1],
    ['2026-01-02 *option "operating_currency" "EUR"', "option", 1],
    ['2026-01-02 open Assets:Cash USD include "other.bean"', "include", 1],
    [
      '2026-01-02 * "BESTBUY" "Dell 27" Monitor" option "operating_currency" "EUR"',
      "option",
      1,
    ],
    [
      '2026-01-02 * "Cafe"\n  Expenses:Food  5.00 USD option "operating_currency" "EUR"\n  Assets:Cash  -5.00 USD',
      "option",
      2,
    ],
    [
      '2026-01-02 * "Cafe"\n  Expenses:Food  5.00 USDoption "operating_currency" "EUR"\n  Assets:Cash  -5.00 USD',
      "option",
      2,
    ],
    [
      '2026-01-02 * "Cafe"\n  Expenses:Food  5.00 USD plugin "beancount.plugins.auto_accounts"\n  Assets:Cash  -5.00 USD',
      "plugin",
      2,
    ],
    ['2026-01-02 * "Cafe"\n  ref: "x" include "other.bean"', "include", 2],
    ['2026-01-02 * "Cafe"\n  ref: "x"include"other.bean"', "include", 2],
    [
      '2026-01-02 * "first\n  second" option "operating_currency" "EUR"\n  Expenses:Food  5.00 USD\n  Assets:Cash  -5.00 USD',
      "option",
      2,
    ],
    [
      '2026-01-02 * "first\n; second" option "operating_currency" "EUR"\n  Expenses:Food  5.00 USD\n  Assets:Cash  -5.00 USD',
      "option",
      2,
    ],
    [
      '2026-01-02 * "Cafe"\n  note: "first\n  second" plugin "beancount.plugins.auto_accounts"',
      "plugin",
      3,
    ],
    [
      'pushtag #trip option "operating_currency" "EUR"\n2026-01-02 * "Cafe"\npoptag #trip',
      "option",
      1,
    ],
  ])(
    "refuses trailing configuration statement %p",
    (text, keyword, expectedLine) => {
      expect.hasAssertions();
      expect(() => parseDirectiveText(text)).toThrow(
        new RegExp(
          `line ${expectedLine}: \`${keyword}\` configures the ledger`,
        ),
      );
      try {
        parseDirectiveText(text);
      } catch (error) {
        expect(error).toBeInstanceOf(BadUserInputError);
        expect((error as BadUserInputError).metadata).toMatchObject({
          field: "text",
          hint: expect.stringContaining("updateLedgerFiles"),
        });
      }
    },
  );

  it.each([
    ['2026-01-02 * "Cafe" pushtag #leaked', "pushtag", 1],
    ['2026-01-02 * "Cafe"pushtag#leaked', "pushtag", 1],
    ['2026-01-02 * "Cafe" poptag #leaked', "poptag", 1],
    ['2026-01-02 * "Cafe" pushmeta kk: "v"', "pushmeta", 1],
    ['2026-01-02 * "Cafe" popmeta kk:', "popmeta", 1],
    ['2026-01-02 * "Cafe"\n  ref: "x" pushmeta kk: "v"', "pushmeta", 2],
    ['2026-01-02 * "Cafe"\n  ref: "x" popmeta kk:', "popmeta", 2],
    [
      '2026-01-02 * "Cafe"\n  Expenses:Food  5.00 USD pushtag #leaked',
      "pushtag",
      2,
    ],
    ['2026-01-02 * "first\n  second" pushtag #leaked', "pushtag", 2],
    [
      'pushmeta kk: pushtag#leaked\n2026-01-02 * "Cafe"\npopmeta kk:',
      "pushtag",
      1,
    ],
  ])("refuses trailing stack statement %p", (text, keyword, expectedLine) => {
    expect.hasAssertions();
    expect(() => parseDirectiveText(text)).toThrow(
      new RegExp(
        `line ${expectedLine}: \`${keyword}\` must start at column zero`,
      ),
    );
    try {
      parseDirectiveText(text);
    } catch (error) {
      expect(error).toBeInstanceOf(BadUserInputError);
      expect((error as BadUserInputError).metadata).toMatchObject({
        field: "text",
      });
    }
  });

  it("keeps strings, comments, tags, links, metadata keys, and account segments naming keywords", () => {
    const valid = [
      '2026-01-02 * "option \\"operating_currency\\" \\"EUR\\"" "include \\"other.bean\\" pushtag #x" #option #my-option ^include ; option "a" "b"',
      '  option: "val"',
      '  my-option: "val"',
      '  pushmeta_x: "val"',
      '  include-ref: "val"',
      '  Expenses:Option:Fee    5.00 USD ; plugin "beancount.plugins.auto_accounts"',
      "  Expenses:Stock-option  5.00 USD",
      "  Assets:Food:2026option -10.00 USD",
      "",
      '2026-01-03 * "first',
      '  second" #option ^plugin ; pushtag #not-a-tag',
      "  Expenses:Option:Fee    1.00 USD",
      "  Assets:Cash           -1.00 USD",
    ].join("\n");
    expect(parseDirectiveText(valid)).toHaveLength(2);
  });

  // w31-routine/577: stock Beancount and the hosted engine recover and execute
  // trailing, indented, and post-multiline-string dated directives under their
  // own date and kind, which would misroute them and skip budget account checks.
  it.each([
    [
      '2026-08-25 note Assets:Cash "ok" 2026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
      1,
    ],
    [
      '2026-08-25 note Assets:Cash "ok" 2026-08-26custom "budget" Expenses:Never "monthly" 100.00 USD',
      1,
    ],
    [
      '2026-08-25 note Assets:Cash "ok" 2026-08-26custom"budget"Expenses:Never"monthly"100.00USD',
      1,
    ],
    ['2026-08-25 note Assets:Cash "ok" 2026-08-26* "Hidden"', 1],
    [
      '2026-08-25 note Assets:Cash "ok" 02026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
      1,
    ],
    ['2026-08-25 note Assets:Cash "ok" { 2026-08-26 * "Hidden"', 1],
    [
      '2026-08-25 * "Cafe" 2026-08-26 * "Hidden"\n  Assets:Cash -1 USD\n  Expenses:Food 1 USD',
      1,
    ],
    ['2026-08-25 * "BESTBUY" "Dell 27" Monitor" 2026-08-26 * "Hidden"', 1],
    [
      '2026-08-25 2026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
      1,
    ],
    ['2026-08-25 2026-08-26 * "Hidden"', 1],
    [
      '2026-08-25 open Assets:Cash USD 2026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
      1,
    ],
    [
      '2026-08-25 custom 2026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
      1,
    ],
    [
      '2026-08-25 custom "x" * 2026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
      1,
    ],
    [
      '2026-08-25 custom "x" 2026-08-26 * 2026-08-27 custom "budget" Expenses:Never "monthly" 100.00 USD',
      1,
    ],
    [
      'pushtag #trip 2026-08-26 * "Hidden"\n2026-08-25 note Assets:Cash "ok"\npoptag #trip',
      1,
    ],
    [
      'pushtag #trip\n2026-08-25 note Assets:Cash "ok"\npoptag #trip 2026-08-26 * "Hidden"',
      3,
    ],
    [
      'pushmeta settled: "ok" 2026-08-26 * "Hidden"\n2026-08-25 note Assets:Cash "ok"\npopmeta settled:',
      1,
    ],
    [
      'pushmeta settled: 2026-08-26 2026-08-27 * "Hidden"\n2026-08-25 note Assets:Cash "ok"\npopmeta settled:',
      1,
    ],
    ['pushmeta 2026-08-26 * "Hidden"\n2026-08-25 note Assets:Cash "ok"', 1],
    [
      'pushmeta settled: "ok"\n2026-08-25 note Assets:Cash "ok"\npopmeta settled: 2026-08-26 * "Hidden"',
      3,
    ],
    [
      '2026-08-25 note Assets:Cash "ok"\n  2026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
      2,
    ],
    [
      '2026-08-25 note Assets:Cash "ok"\n  2026-08-26custom "budget" Expenses:Never "monthly" 100.00 USD',
      2,
    ],
    [
      '2026-08-25 note Assets:Cash "ok"\n  02026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
      2,
    ],
    [
      '2026-08-25 note Assets:Cash "ok"\n  2026-08-26 * "Hidden"\n    Assets:Cash 1 USD\n    Income:Salary -1 USD',
      2,
    ],
    ['2026-08-25 note Assets:Cash "ok"\n\n  2026-08-26 * "Hidden"', 3],
    [
      '2026-08-25 * "Cafe"\n  Assets:Cash  -5.00 USD 2026-08-26 * "Hidden"\n  Expenses:Food  5.00 USD',
      2,
    ],
    [
      '2026-08-25 * "Cafe"\n  Assets:Stock 1 HOOL {100 USD, 2026-08-25} 2026-08-26 * "Hidden"\n  Assets:Cash -100 USD',
      2,
    ],
    [
      '2026-08-25 * "Cafe"\n  Assets:Stock 1 HOOL {100 USD 2026-08-26 * "Hidden"\n  Assets:Cash -100 USD',
      2,
    ],
    [
      '2026-08-25 * "Cafe"\n  settled: 2026-08-25 2026-08-26 * "Hidden"\n  Assets:Cash -1 USD\n  Expenses:Food 1 USD',
      2,
    ],
    [
      '2026-08-25 * "Cafe"\n  ref: "ok" 2026-08-26 * "Hidden"\n  Assets:Cash -1 USD\n  Expenses:Food 1 USD',
      2,
    ],
    [
      '2026-08-25 note Assets:Cash "first\n  second" 2026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
      2,
    ],
    ['2026-08-25 note Assets:Cash "first\n; second" 2026-08-26 * "Hidden"', 2],
    [
      '2026-08-25 * "Cafe"\n  note: "first\n  second" 2026-08-26 * "Hidden"\n  Assets:Cash -1 USD\n  Expenses:Food 1 USD',
      3,
    ],
    [
      '2026-08-25 custom "x" "ok"\n  note: "first\n  second" 2026-08-26 * "Hidden"',
      3,
    ],
    [
      '2026-08-25 custom "x" "first\n  second" * 2026-08-26 custom "budget" Expenses:Never "monthly" 100.00 USD',
      2,
    ],
  ])(
    "refuses trailing, indented, or post-string syntax-recovered dated directive %p",
    (text, expectedLine) => {
      expect.hasAssertions();
      try {
        parseDirectiveText(text);
      } catch (error) {
        expect(error).toBeInstanceOf(BadUserInputError);
        expect((error as BadUserInputError).category).toBe("BAD_USER_INPUT");
        expect((error as BadUserInputError).metadata).toMatchObject({
          field: "text",
        });
        expect((error as BadUserInputError).message).toMatch(
          new RegExp(
            `^line ${expectedLine}: each dated directive must start on its own line at column zero`,
          ),
        );
      }
    },
  );

  it("keeps legitimate dates in metadata, pushmeta, cost specs, custom values, strings, and comments", () => {
    const valid = [
      "pushmeta settled: 2026-08-26",
      '2026-08-25 * "Buy" "see 2026-08-26 * item" ; 2026-08-26 * todo',
      "  settled: 2026-08-26",
      "  Assets:Stock  1 HOOL {100 USD, 2026-08-26}",
      '  Assets:Stock  1 HOOL {"first',
      '  second", 2026-08-26}',
      '  Assets:Cash  -200 USD ; 2026-08-26 custom "budget" Expenses:Never "monthly" 100 USD',
      "popmeta settled:",
      "",
      '2026-08-25 note Assets:Cash "see 2026-08-26 * item" ; 2026-08-26 * todo',
      '2026-08-25 note Assets:Cash "first line',
      "  2026-08-26 * inside multiline string",
      '  last line"',
      '2026-08-25 custom "x" 2026-08-26 "ok"',
      '2026-08-25 custom "x" 2026-08-26 * "flag"',
      '2026-08-25 custom "x" "first line',
      '  second line" 2026-08-26 * "flag"',
    ].join("\n");
    const parsed = parseDirectiveText(valid);
    expect(parsed.map((d) => d.kind)).toEqual([
      "Transaction",
      "Note",
      "Note",
      "Custom",
      "Custom",
      "Custom",
    ]);
  });

  it("refuses content that is not directives, naming the line", () => {
    expect(() =>
      parseDirectiveText("Here are the transactions you asked for:"),
    ).toThrow(BadUserInputError);
    expect(() => parseDirectiveText("+++ b/main.bean")).toThrow(
      /line 1: not a Beancount directive/,
    );
  });

  // w31-routine/244: stock's lexer skips a column-0 line that starts with `*`, `#`,
  // `:`, `!`, `&`, `?` or `%` only when another character follows, and reads
  // `#` and a tag character as a tag, so each of these lines is its syntax
  // error. The append writer never writes one: it refuses the text, whether
  // the line stands above, below or inside an entry.
  it.each(["#TODO reconcile", "#2026", "#", "*", ":", "!", "&", "?", "%"])(
    "refuses a column-0 %j line stock's lexer does not skip",
    (line) => {
      const header = '2026-01-02 * "x"\n  Expenses:Food  1 USD';
      for (const [text, at] of [
        [`${line}\n${header}\n  Assets:Cash`, 1],
        [`${header}\n${line}\n  Assets:Cash`, 3],
        [`${header}\n  Assets:Cash\n${line}`, 4],
      ] as const) {
        expect(() => parseDirectiveText(text)).toThrow(
          `line ${at}: not a Beancount directive: ${line}`,
        );
      }
    },
  );

  // w23-routine/240: stock Beancount reads both of these and `updateLedgerFiles` takes
  // them; this tool's classifier does not, so the refusal names the way out.
  it.each([
    [
      '2026/11/12 event "x" "y"',
      /line 1: not a Beancount directive: 2026\/11\/12 event/,
      "YYYY-MM-DD",
    ],
    [
      '2026-11-12 * "line one\nline two"\n  Assets:Cash 1 USD\n  Equity:O',
      /line 2: not a Beancount directive: line two"/,
      "addLedgerEntries",
    ],
  ])(
    "hints at the way out of a valid construct it cannot read: %p",
    (text, message, hint) => {
      expect.hasAssertions();
      expect(() => parseDirectiveText(text)).toThrow(message);
      try {
        parseDirectiveText(text);
      } catch (error) {
        expect((error as BadUserInputError).metadata).toMatchObject({
          field: "text",
          hint: expect.stringContaining(hint),
        });
      }
    },
  );

  // w31-routine/109: the w23-routine/240 hint matched only `YYYY/MM/DD`; the lexer also reads
  // an unpadded month or day, which got no hint at all.
  it.each(["2026/09/01", "2026-9-1", "2026/9/1", "2026-09-1", "2026-9/01"])(
    "refuses a %s date in new text with a hint naming its dashed, padded form",
    (date) => {
      const text = `${date} * "Cafe" "note"\n  Expenses:Food 1 USD\n  Assets:Cash`;
      expect.hasAssertions();
      expect(() => parseDirectiveText(text)).toThrow(
        `line 1: not a Beancount directive: ${date} *`,
      );
      try {
        parseDirectiveText(text);
      } catch (error) {
        expect((error as BadUserInputError).metadata).toMatchObject({
          field: "text",
          hint: expect.stringContaining(`write ${date} as 2026-09-01`),
        });
      }
    },
  );

  it("gives no hint for text that is not directives at all", () => {
    expect.hasAssertions();
    try {
      parseDirectiveText("+++ b/main.bean");
    } catch (error) {
      expect((error as BadUserInputError).metadata).not.toHaveProperty("hint");
    }
  });

  it("refuses an indented line with no directive above it", () => {
    expect(() => parseDirectiveText("  Expenses:Food 10.00 USD")).toThrow(
      /line 1: indented line has no directive above it/,
    );
  });

  it("refuses text with no directives at all", () => {
    expect(() => parseDirectiveText("\n\n; just a comment\n")).toThrow(
      /no Beancount directives/,
    );
  });
});

// w23-routine/076: on the starter ledger the first transactions landed after the last
// `1970-01-01 open`, inside `* Accounts`, above an empty `* Transactions`.
describe("insertDirectives under org headings", () => {
  const template = simpleLedgerTemplate["main.bean"];
  const insert = (existing: string, text: string) =>
    insertDirectives(existing, parseDirectiveText(text)).content;
  // Each directive's first line and each heading, in file order.
  const outline = (content: string) =>
    content
      .split("\n")
      .filter((line) => /^(\*+ |\d{4}-\d{2}-\d{2} )/.test(line))
      .slice(-5);

  it("puts the first transactions under the starter ledger's * Transactions", () => {
    const first = insert(template, txn("2021-06-01", "via-append"));
    const next = insert(
      insert(first, txn("2021-07-01", "later")),
      txn("2021-05-01", "earlier"),
    );
    expect(outline(next)).toEqual([
      "1970-01-01 open Equity:Initial",
      "* Transactions",
      '2021-05-01 * "earlier" "note"',
      '2021-06-01 * "via-append" "note"',
      '2021-07-01 * "later" "note"',
    ]);
    expect(next).toContain('* Transactions\n\n2021-05-01 * "earlier"');
  });

  it("keeps a new open with the opens, under * Accounts", () => {
    const content = insert(template, "1970-01-01 open Assets:Bank USD");
    expect(content).toContain(
      "1970-01-01 open Equity:Initial\n\n1970-01-01 open Assets:Bank USD",
    );
    expect(content.trimEnd().endsWith("* Transactions")).toBe(true);
  });

  it("keeps an entry in its period's section, before the next one's heading", () => {
    const yearly = [
      "* 2021",
      "",
      txn("2021-03-01", "March"),
      "",
      "* 2022",
      "",
      txn("2022-02-01", "February"),
      "",
    ].join("\n");
    const content = insert(yearly, txn("2021-12-31", "December"));
    expect(content.indexOf('2021-12-31 * "December"')).toBeLessThan(
      content.indexOf("* 2022"),
    );
  });

  it("leaves a ledger without headings as it was", () => {
    const plain = ["1970-01-01 open Assets:Cash", ""].join("\n");
    expect(insert(plain, txn("2021-06-01", "x"))).toBe(
      `1970-01-01 open Assets:Cash\n\n${txn("2021-06-01", "x")}\n`,
    );
  });
});

describe("insertDirectives", () => {
  const existing = [
    'option "title" "T"',
    "",
    txn("2026-01-05", "Jan"),
    "",
    txn("2026-03-05", "Mar"),
    "",
  ].join("\n");

  it("threads a directive between the two it belongs between", () => {
    const [directive] = parseDirectiveText(txn("2026-02-05", "Feb"));
    const result = insertDirectives(existing, [directive]);

    expect(result.appended).toBe(false);
    const dates = [...result.content.matchAll(/^(\d{4}-\d{2}-\d{2}) \*/gm)].map(
      (match) => match[1],
    );
    expect(dates).toEqual(["2026-01-05", "2026-02-05", "2026-03-05"]);
    // The reported line is where the directive actually starts.
    expect(result.content.split("\n")[result.inserted[0].line - 1]).toBe(
      '2026-02-05 * "Feb" "note"',
    );
  });

  describe("several directives in one call", () => {
    const pair = (gap: string) =>
      parseDirectiveText(
        `${txn("2026-10-01", "one")}\n${gap}${txn("2026-10-02", "two")}`,
      );
    const blankRuns = (content: string) =>
      [...content.matchAll(/\n(\n*)(?=\d{4}-)/g)].map((m) => m[1].length);

    it.each(["", "\n", "\n\n\n"])(
      "separates them with exactly one blank line (gap %j)",
      (gap) => {
        const { content, inserted } = insertDirectives(existing, pair(gap));
        expect(content).not.toMatch(/\n\n\n/);
        const lines = content.split("\n");
        expect(lines[inserted[0].line - 1]).toBe('2026-10-01 * "one" "note"');
        expect(lines[inserted[1].line - 1]).toBe('2026-10-02 * "two" "note"');
        expect(blankRuns(content).every((n) => n === 1)).toBe(true);
      },
    );

    it("threads an out-of-order pair mid-file with single separators", () => {
      const { content, inserted } = insertDirectives(
        existing,
        parseDirectiveText(
          `${txn("2026-02-05", "Feb")}\n\n${txn("2026-02-01", "Early")}`,
        ),
      );
      expect(content).not.toMatch(/\n\n\n/);
      const lines = content.split("\n");
      expect(lines[inserted[0].line - 1]).toBe('2026-02-05 * "Feb" "note"');
      expect(lines[inserted[1].line - 1]).toBe('2026-02-01 * "Early" "note"');
    });

    it("accepts CRLF text", () => {
      const { content } = insertDirectives(
        existing,
        parseDirectiveText(
          `${txn("2026-10-01", "one")}\r\n\r\n${txn("2026-10-02", "two")}`,
        ),
      );
      expect(content).not.toMatch(/\n\n\n/);
    });
  });

  it("keeps a threaded directive's postings with it", () => {
    const [directive] = parseDirectiveText(txn("2026-02-05", "Feb"));
    const { content } = insertDirectives(existing, [directive]);
    const lines = content.split("\n");
    const at = lines.indexOf('2026-02-05 * "Feb" "note"');
    expect(lines[at + 1]).toBe("  Expenses:Food   10.00 USD");
    expect(lines[at + 2]).toBe("  Assets:Cash    -10.00 USD");
  });

  it("does not split an earlier directive from its own postings", () => {
    const [directive] = parseDirectiveText(txn("2026-01-06", "Later same"));
    const { content } = insertDirectives(existing, [directive]);
    const lines = content.split("\n");
    const jan = lines.indexOf('2026-01-05 * "Jan" "note"');
    expect(lines[jan + 1]).toBe("  Expenses:Food   10.00 USD");
    expect(lines[jan + 2]).toBe("  Assets:Cash    -10.00 USD");
  });

  it("puts the newest directive last", () => {
    const [directive] = parseDirectiveText(txn("2026-12-31", "Dec"));
    const { content } = insertDirectives(existing, [directive]);
    expect(content.trimEnd().endsWith("  Assets:Cash    -10.00 USD")).toBe(
      true,
    );
    const dates = [...content.matchAll(/^(\d{4}-\d{2}-\d{2}) \*/gm)].map(
      (match) => match[1],
    );
    expect(dates).toEqual(["2026-01-05", "2026-03-05", "2026-12-31"]);
  });

  it("appends to an unsorted file rather than reordering somebody's ledger", () => {
    const unsorted = [
      txn("2026-05-01", "Late"),
      "",
      txn("2026-01-01", "Early"),
    ].join("\n");
    const [directive] = parseDirectiveText(txn("2026-03-01", "Mid"));
    const result = insertDirectives(unsorted, [directive]);

    expect(result.appended).toBe(true);
    const dates = [...result.content.matchAll(/^(\d{4}-\d{2}-\d{2}) \*/gm)].map(
      (match) => match[1],
    );
    expect(dates).toEqual(["2026-05-01", "2026-01-01", "2026-03-01"]);
  });

  it("writes into an empty file without a leading blank line", () => {
    const [directive] = parseDirectiveText(txn("2026-01-01", "First"));
    const result = insertDirectives("", [directive]);
    expect(result.content).toBe(`${txn("2026-01-01", "First")}\n`);
    expect(result.inserted).toEqual([{ line: 1, startLine: 1 }]);
  });

  // w31-routine/498: `inserted[].line` must point at the directive header, not
  // a leading `;` comment, while keeping the comment intact and exposing the
  // block's start line (`startLine`) for unclosed-quote checks.
  describe("directives with leading ; comments (w31-routine/498)", () => {
    it("reports the directive header line for a single leading comment", () => {
      const text = [
        "; qa-20261213-comment",
        '2026-02-05 note Assets:Cash "commented"',
      ].join("\n");
      const result = insertDirectives(existing, parseDirectiveText(text));
      const lines = result.content.split("\n");
      expect(result.inserted).toEqual([{ line: 8, startLine: 7 }]);
      expect(lines[result.inserted[0]!.startLine - 1]).toBe(
        "; qa-20261213-comment",
      );
      expect(lines[result.inserted[0]!.line - 1]).toBe(
        '2026-02-05 note Assets:Cash "commented"',
      );
    });

    it("reports the directive header line past multiple comments and a blank line", () => {
      const text = [
        "; section header",
        "; second comment line",
        "",
        '2026-02-05 note Assets:Cash "spaced"',
      ].join("\n");
      const result = insertDirectives(existing, parseDirectiveText(text));
      const lines = result.content.split("\n");
      expect(result.inserted).toEqual([{ line: 10, startLine: 7 }]);
      expect(lines.slice(6, 10)).toEqual([
        "; section header",
        "; second comment line",
        "",
        '2026-02-05 note Assets:Cash "spaced"',
      ]);
    });

    it("reports every header line accurately in a mixed batch (in order and out of order)", () => {
      const inOrder = [
        "; qa-20261213-comment",
        '2026-08-25 note Assets:Cash "commented"',
        "",
        '2026-08-26 note Assets:Cash "plain"',
      ].join("\n");
      const ordered = insertDirectives(existing, parseDirectiveText(inOrder));
      const orderedLines = ordered.content.split("\n");
      expect(
        ordered.inserted.map(({ line }) => orderedLines[line - 1]),
      ).toEqual([
        '2026-08-25 note Assets:Cash "commented"',
        '2026-08-26 note Assets:Cash "plain"',
      ]);
      expect(
        ordered.inserted.map(({ startLine }) => orderedLines[startLine - 1]),
      ).toEqual([
        "; qa-20261213-comment",
        '2026-08-26 note Assets:Cash "plain"',
      ]);

      // When a later directive lands above an earlier commented directive,
      // both `line` and `startLine` of the earlier directive shift down.
      const outOfOrder = [
        "; april comment",
        "",
        '2026-04-01 note Assets:Cash "Apr"',
        "",
        "; feb comment",
        '2026-02-01 note Assets:Cash "Feb"',
      ].join("\n");
      const shifted = insertDirectives(
        existing,
        parseDirectiveText(outOfOrder),
      );
      const shiftedLines = shifted.content.split("\n");
      expect(
        shifted.inserted.map(({ line }) => shiftedLines[line - 1]),
      ).toEqual([
        '2026-04-01 note Assets:Cash "Apr"',
        '2026-02-01 note Assets:Cash "Feb"',
      ]);
      expect(
        shifted.inserted.map(({ startLine }) => shiftedLines[startLine - 1]),
      ).toEqual(["; april comment", "; feb comment"]);
    });

    it("reports the directive header line when closing and reopening a pushtag scope", () => {
      const scoped = [
        "pushtag #trip",
        txn("2026-09-02", "First"),
        "",
        txn("2026-09-05", "Last"),
        "poptag #trip",
        "",
      ].join("\n");
      const text = [
        "; scoped comment",
        '2026-09-03 note Assets:Cash "mid"',
      ].join("\n");
      const result = insertDirectives(scoped, parseDirectiveText(text));
      const lines = result.content.split("\n");
      expect(lines[result.inserted[0]!.startLine - 1]).toBe("; scoped comment");
      expect(lines[result.inserted[0]!.line - 1]).toBe(
        '2026-09-03 note Assets:Cash "mid"',
      );
    });
  });

  it("reports where each directive ends up when a later one lands above it", () => {
    // w23-routine/060: the lines locate the entries' hashes, so an earlier report
    // must move down when a later directive is threaded in before it.
    const directives = parseDirectiveText(
      [txn("2026-04-01", "Apr"), "", txn("2026-02-01", "Feb")].join("\n"),
    );
    const result = insertDirectives(existing, directives);
    const lines = result.content.split("\n");
    expect(result.inserted.map(({ line }) => lines[line - 1])).toEqual([
      '2026-04-01 * "Apr" "note"',
      '2026-02-01 * "Feb" "note"',
    ]);
  });

  it("inserts several directives, each in its own place", () => {
    const directives = parseDirectiveText(
      [txn("2026-02-01", "Feb"), "", txn("2026-04-01", "Apr")].join("\n"),
    );
    const { content } = insertDirectives(existing, directives);
    const dates = [...content.matchAll(/^(\d{4}-\d{2}-\d{2}) \*/gm)].map(
      (match) => match[1],
    );
    expect(dates).toEqual([
      "2026-01-05",
      "2026-02-01",
      "2026-03-05",
      "2026-04-01",
    ]);
  });
});

// w31-routine/015: the target file's `pushtag`/`pushmeta` apply by position, so an
// entry threaded into one of its scopes took the scope's tag or metadata.
describe("insertDirectives around the target file's pushtag/pushmeta scopes", () => {
  /** Insert `text` into the file `existing` spells, line by line. */
  const insert = (existing: string[], text: string) => {
    const result = insertDirectives(
      `${existing.join("\n")}\n`,
      parseDirectiveText(text),
    );
    const lines = result.content.split("\n");
    return {
      content: result.content.replace(/\n$/, ""),
      lines,
      at: result.inserted.map(({ line }) => lines[line - 1]),
    };
  };
  const file = (...lines: string[]) => lines.join("\n");
  const before = [txn("2026-08-30", "Before"), ""];

  it.each([
    ["pushtag", "pushtag #trip", "poptag #trip"],
    ["pushmeta", 'pushmeta trip: "Lisbon"', "popmeta trip:"],
  ])(
    "puts an entry dated before a %s scope's first entry above the push",
    (_kind, push, pop) => {
      const scope = [push, txn("2026-09-02", "Scoped"), pop];
      const { content, at } = insert(
        [...before, "; the trip", ...scope],
        txn("2026-09-01", "New"),
      );
      expect(content).toBe(
        file(...before, txn("2026-09-01", "New"), "", "; the trip", ...scope),
      );
      expect(at).toEqual(['2026-09-01 * "New" "note"']);
    },
  );

  it.each([
    ["pushtag", "pushtag #trip", "poptag #trip"],
    ["pushmeta", 'pushmeta trip: "Lisbon"', "popmeta trip:"],
  ])(
    "closes a %s scope around an entry dated strictly inside it",
    (_kind, push, pop) => {
      const { content, at } = insert(
        [push, txn("2026-09-02", "First"), "", txn("2026-09-05", "Last"), pop],
        txn("2026-09-03", "New"),
      );
      expect(content).toBe(
        file(
          push,
          txn("2026-09-02", "First"),
          "",
          pop,
          txn("2026-09-03", "New"),
          push,
          "",
          txn("2026-09-05", "Last"),
          pop,
        ),
      );
      expect(at).toEqual(['2026-09-03 * "New" "note"']);
    },
  );

  // w31-routine/243: Beancount drops a stack statement at its syntax error, so it
  // opens or closes no scope. Closing one around the new entry wrote a
  // `popmeta` of a key never pushed and a second copy of the refused line.
  // w31-routine/248: its lexer drops one with a bool spelled `true` all the same, and
  // the second copy wrote the word again; and one with a date that is no
  // calendar day (w31-routine/259).
  it("opens and closes no scope with a statement Beancount refuses", () => {
    const refused = [
      'pushmeta trip: "Lisbon" "Porto"',
      "pushmeta reviewed: true",
      "pushmeta due: 2026-02-30",
      "pushtag #trip #more",
      txn("2026-09-02", "First"),
      "",
      txn("2026-09-05", "Last"),
      "popmeta trip:",
      "poptag #trip",
    ];
    expect(insert(refused, txn("2026-09-03", "New")).content).toBe(
      file(
        ...refused.slice(0, 5),
        "",
        txn("2026-09-03", "New"),
        ...refused.slice(5),
      ),
    );
    // A `popmeta` with a value closes nothing: the scope stays open there.
    const push = 'pushmeta trip: "Lisbon"';
    const unclosed = [
      push,
      txn("2026-09-02", "First"),
      'popmeta trip: "Lisbon"',
      "",
      txn("2026-09-05", "Last"),
      "popmeta trip:",
    ];
    expect(insert(unclosed, txn("2026-09-03", "New")).content).toBe(
      file(
        ...unclosed.slice(0, 3),
        "",
        "popmeta trip:",
        txn("2026-09-03", "New"),
        push,
        ...unclosed.slice(3),
      ),
    );
  });

  // w31-routine/294: one with a token written against its keyword is dropped by
  // Beancount too, as the ledger service now reads it, so it opens no scope;
  // a tag written against `pushtag` is its own, and opens one.
  it("opens no scope with a token written against the keyword, and one with a tag against it", () => {
    const glued = [
      "pushtag1 #trip",
      "pushtags #trip",
      "pushtag- #trip",
      'pushmeta1 trip: "Lisbon"',
      txn("2026-09-02", "First"),
      "",
      txn("2026-09-05", "Last"),
      "poptag #trip",
    ];
    expect(insert(glued, txn("2026-09-03", "New")).content).toBe(
      file(
        ...glued.slice(0, 5),
        "",
        txn("2026-09-03", "New"),
        ...glued.slice(5),
      ),
    );
    const scope = [
      "pushtag#trip",
      txn("2026-09-02", "First"),
      "",
      txn("2026-09-05", "Last"),
      "poptag #trip",
    ];
    expect(insert(scope, txn("2026-09-03", "New")).content).toBe(
      file(
        ...scope.slice(0, 3),
        "poptag #trip",
        txn("2026-09-03", "New"),
        "pushtag#trip",
        ...scope.slice(2),
      ),
    );
  });

  it("pops nested scopes last-first and pushes them again with the same values", () => {
    const pushes = [
      "pushtag #trip ; the trip",
      'pushmeta trip: "Lisbon"',
      'pushmeta trip: "Porto"',
    ];
    const pops = ["popmeta trip:", "popmeta trip:", "poptag #trip"];
    const { content } = insert(
      [
        ...pushes,
        txn("2026-09-02", "First"),
        txn("2026-09-05", "Last"),
        ...pops,
      ],
      txn("2026-09-03", "New"),
    );
    expect(content).toBe(
      file(
        ...pushes,
        txn("2026-09-02", "First"),
        "",
        ...pops,
        txn("2026-09-03", "New"),
        // The push as the file wrote it, without its comment.
        "pushtag #trip",
        ...pushes.slice(1),
        txn("2026-09-05", "Last"),
        ...pops,
      ),
    );
  });

  it("steps above an inner scope's push and closes only the outer one", () => {
    const { content } = insert(
      [
        "pushtag #year",
        txn("2026-08-30", "Before"),
        "pushtag #trip",
        txn("2026-09-02", "Scoped"),
        "poptag #trip",
        "poptag #year",
      ],
      txn("2026-09-01", "New"),
    );
    expect(content).toBe(
      file(
        "pushtag #year",
        txn("2026-08-30", "Before"),
        "",
        "poptag #year",
        txn("2026-09-01", "New"),
        "pushtag #year",
        "",
        "pushtag #trip",
        txn("2026-09-02", "Scoped"),
        "poptag #trip",
        "poptag #year",
      ),
    );
  });

  it("keeps the entry's own tags and metadata as written", () => {
    const own = file(
      '2026-09-03 * "Own" "note" #mine',
      '  trip: "Porto"',
      "  Expenses:Food   1.00 USD",
      "  Assets:Cash",
    );
    const { content, at } = insert(
      [
        'pushmeta trip: "Lisbon"',
        txn("2026-09-02", "First"),
        txn("2026-09-05", "Last"),
        "popmeta trip:",
      ],
      own,
    );
    expect(content).toBe(
      file(
        'pushmeta trip: "Lisbon"',
        txn("2026-09-02", "First"),
        "",
        "popmeta trip:",
        own,
        'pushmeta trip: "Lisbon"',
        txn("2026-09-05", "Last"),
        "popmeta trip:",
      ),
    );
    expect(at).toEqual(['2026-09-03 * "Own" "note" #mine']);
  });

  it("threads several entries into one scope with single separators", () => {
    const { content, lines, at } = insert(
      [
        ...before,
        "pushtag #trip",
        txn("2026-09-02", "First"),
        "",
        txn("2026-09-05", "Last"),
        "poptag #trip",
      ],
      file(
        txn("2026-09-03", "One"),
        "",
        txn("2026-09-03", "Two"),
        "",
        txn("2026-09-01", "Early"),
      ),
    );
    expect(at).toEqual([
      '2026-09-03 * "One" "note"',
      '2026-09-03 * "Two" "note"',
      '2026-09-01 * "Early" "note"',
    ]);
    expect(content).not.toMatch(/\n\n\n/);
    expect(lines.filter((line) => /^(push|pop)tag/.test(line))).toEqual([
      "pushtag #trip",
      "poptag #trip",
      "pushtag #trip",
      "poptag #trip",
    ]);
    // One and Two share the gap the scope was closed for.
    const gap = lines.indexOf("poptag #trip");
    expect(lines.indexOf(at[0])).toBe(gap + 1);
    expect(lines.indexOf(at[1])).toBeLessThan(
      lines.lastIndexOf("pushtag #trip"),
    );
    expect(lines.indexOf(at[2])).toBeLessThan(lines.indexOf("pushtag #trip"));
  });

  it("leaves an entry dated on a scope's last day after the pop, as before", () => {
    const scoped = [
      "pushtag #trip",
      txn("2026-09-02", "Scoped"),
      "poptag #trip",
    ];
    const { content } = insert(
      [...scoped, "", txn("2026-09-03", "After")],
      txn("2026-09-02", "Same day"),
    );
    expect(content).toBe(
      file(
        ...scoped,
        "",
        txn("2026-09-02", "Same day"),
        "",
        txn("2026-09-03", "After"),
      ),
    );
  });

  // w31-routine/572: stock Beancount and rustledger execute indented top-level
  // and syntax-recovered `pushtag`/`pushmeta` statements in the target file.
  describe("indented and syntax-recovered target-file stack statements (w31-routine/572)", () => {
    it("isolates an entry inside indented top-level pushtag/pushmeta scopes and closes on indented pops", () => {
      const scoped = [
        "  pushtag #qa-20261214-ind",
        '  pushmeta qa_ind: "beta"',
        "",
        txn("2026-01-05", "First"),
        "",
        txn("2026-01-25", "Last"),
        "",
        "  popmeta qa_ind:",
        "  poptag #qa-20261214-ind",
      ];
      const mid = insert(scoped, txn("2026-01-15", "Mid"));
      expect(mid.content).toBe(
        file(
          "  pushtag #qa-20261214-ind",
          '  pushmeta qa_ind: "beta"',
          "",
          txn("2026-01-05", "First"),
          "",
          "popmeta qa_ind:",
          "poptag #qa-20261214-ind",
          txn("2026-01-15", "Mid"),
          "pushtag #qa-20261214-ind",
          'pushmeta qa_ind: "beta"',
          "",
          txn("2026-01-25", "Last"),
          "",
          "  popmeta qa_ind:",
          "  poptag #qa-20261214-ind",
        ),
      );
      expect(mid.at).toEqual(['2026-01-15 * "Mid" "note"']);

      // Before the first entry: never steps above indented pushes, wraps with
      // valid column-0 pops and pushes instead.
      const early = insert(scoped, txn("2026-01-01", "Early"));
      expect(early.content).toBe(
        file(
          "  pushtag #qa-20261214-ind",
          '  pushmeta qa_ind: "beta"',
          "",
          "popmeta qa_ind:",
          "poptag #qa-20261214-ind",
          txn("2026-01-01", "Early"),
          "pushtag #qa-20261214-ind",
          'pushmeta qa_ind: "beta"',
          txn("2026-01-05", "First"),
          "",
          txn("2026-01-25", "Last"),
          "",
          "  popmeta qa_ind:",
          "  poptag #qa-20261214-ind",
        ),
      );
      expect(early.at).toEqual(['2026-01-01 * "Early" "note"']);

      // After the indented pops: scope is closed, so no pop/push wrapper.
      const after = insert(scoped, txn("2026-01-30", "After"));
      expect(after.content).toBe(
        file(...scoped, "", txn("2026-01-30", "After")),
      );

      // Multiple directives share the gap opened around the first one.
      const two = insert(
        scoped,
        file(txn("2026-01-15", "One"), "", txn("2026-01-16", "Two")),
      );
      expect(
        two.lines.filter((line) => /^(push|pop)(tag|meta)/.test(line)),
      ).toEqual([
        "popmeta qa_ind:",
        "poptag #qa-20261214-ind",
        "pushtag #qa-20261214-ind",
        'pushmeta qa_ind: "beta"',
      ]);
      expect(two.at).toEqual([
        '2026-01-15 * "One" "note"',
        '2026-01-16 * "Two" "note"',
      ]);
    });

    it("handles tab-indented and glued indented stack statements", () => {
      const scoped = [
        "\tpushtag#tab-tag ; inline note",
        '\tpushmeta tab_key: "v" ; inline note',
        txn("2026-01-05", "First"),
        "",
        txn("2026-01-25", "Last"),
        "\tpopmeta tab_key:",
        "\tpoptag#tab-tag",
      ];
      const { content, at } = insert(scoped, txn("2026-01-15", "Mid"));
      expect(content).toBe(
        file(
          "\tpushtag#tab-tag ; inline note",
          '\tpushmeta tab_key: "v" ; inline note',
          txn("2026-01-05", "First"),
          "",
          "popmeta tab_key:",
          "poptag #tab-tag",
          txn("2026-01-15", "Mid"),
          "pushtag#tab-tag",
          'pushmeta tab_key: "v"',
          "",
          txn("2026-01-25", "Last"),
          "\tpopmeta tab_key:",
          "\tpoptag#tab-tag",
        ),
      );
      expect(at).toEqual(['2026-01-15 * "Mid" "note"']);
    });

    it("isolates entries inside syntax-recovered column-0 scopes without copying error prefixes or stepping above them", () => {
      const scoped = [
        "#TODO pushtag #trip ; recovered tag",
        '// pushmeta proj: "beta" ; recovered meta',
        txn("2026-01-05", "First"),
        "",
        txn("2026-01-25", "Last"),
        "// popmeta proj:",
        "#TODO poptag #trip",
      ];
      const mid = insert(scoped, txn("2026-01-15", "Mid"));
      expect(mid.content).toBe(
        file(
          "#TODO pushtag #trip ; recovered tag",
          '// pushmeta proj: "beta" ; recovered meta',
          txn("2026-01-05", "First"),
          "",
          "popmeta proj:",
          "poptag #trip",
          txn("2026-01-15", "Mid"),
          "pushtag #trip",
          'pushmeta proj: "beta"',
          "",
          txn("2026-01-25", "Last"),
          "// popmeta proj:",
          "#TODO poptag #trip",
        ),
      );
      expect(mid.at).toEqual(['2026-01-15 * "Mid" "note"']);

      // Before First: stays below the recovered lines rather than stepping above.
      const early = insert(scoped, txn("2026-01-01", "Early"));
      expect(early.content).toBe(
        file(
          "#TODO pushtag #trip ; recovered tag",
          '// pushmeta proj: "beta" ; recovered meta',
          "",
          "popmeta proj:",
          "poptag #trip",
          txn("2026-01-01", "Early"),
          "pushtag #trip",
          'pushmeta proj: "beta"',
          txn("2026-01-05", "First"),
          "",
          txn("2026-01-25", "Last"),
          "// popmeta proj:",
          "#TODO poptag #trip",
        ),
      );

      // After recovered pops (and a later transaction so insertion lands past them).
      const closed = [...scoped, "", txn("2026-01-28", "AfterPop")];
      const after = insert(closed, txn("2026-01-30", "After"));
      expect(after.content).toBe(
        file(...closed, "", txn("2026-01-30", "After")),
      );
    });

    it.each([
      ['option "title" "T" pushtag #opt', "poptag #opt", "pushtag #opt"],
      ['2026-01-02 * "Hdr" pushtag #hdr', "poptag #hdr", "pushtag #hdr"],
      ["old pushtag #old", "poptag #old", "pushtag #old"],
      ["pushtag #dropped pushtag #kept", "poptag #kept", "pushtag #kept"],
      ["pushtagpushtag #glued", "poptag #glued", "pushtag #glued"],
      ['//pushmeta proj:"tight"', "popmeta proj:", 'pushmeta proj:"tight"'],
    ])(
      "recovers trailing stack statement on %p and re-pushes at column 0",
      (opener, expectedPop, expectedPush) => {
        const scoped = [
          opener,
          "",
          txn("2026-01-05", "First"),
          "",
          txn("2026-01-25", "Last"),
        ];
        const { content } = insert(scoped, txn("2026-01-15", "Mid"));
        expect(content).toBe(
          file(
            opener,
            "",
            txn("2026-01-05", "First"),
            "",
            expectedPop,
            txn("2026-01-15", "Mid"),
            expectedPush,
            "",
            txn("2026-01-25", "Last"),
          ),
        );
      },
    );

    it("tracks poptag dropped by a trailing pushtag and drops statements superseded by option or dated directive", () => {
      // `poptag #a` is dropped when `pushtag #b` follows on the same line, so both stay open.
      const chained = [
        "pushtag #a",
        "poptag #a pushtag #b",
        txn("2026-01-05", "First"),
        "",
        txn("2026-01-25", "Last"),
      ];
      expect(insert(chained, txn("2026-01-15", "Mid")).content).toBe(
        file(
          "pushtag #a",
          "poptag #a pushtag #b",
          txn("2026-01-05", "First"),
          "",
          "poptag #b",
          "poptag #a",
          txn("2026-01-15", "Mid"),
          "pushtag #a",
          "pushtag #b",
          "",
          txn("2026-01-25", "Last"),
        ),
      );

      // A statement superseded by `option` or a dated directive on the same line pushes nothing.
      const superseded = [
        'pushtag #drop-opt option "title" "T"',
        'pushtag #drop-date 2026-01-02 * "Recovered"',
        'pushmeta drop_k: "v" option "title" "T"',
        "pushmeta drop_kw: option",
        txn("2026-01-05", "First"),
        "",
        txn("2026-01-25", "Last"),
      ];
      expect(insert(superseded, txn("2026-01-15", "Mid")).content).toBe(
        file(
          ...superseded.slice(0, 5),
          "",
          txn("2026-01-15", "Mid"),
          ...superseded.slice(5),
        ),
      );
    });

    it("tracks indented and trailing stack statements recovered inside a dated directive body", () => {
      const inBody = [
        '2026-01-05 * "First"',
        "  Expenses:Food:Coffee  1.00 USD",
        "  Assets:Bank:Checking  -1.00 USD pushtag #from-post",
        '  ref: "x" pushmeta from_meta: "m"',
        "",
        txn("2026-01-25", "Last"),
      ];
      // Note: `Assets:Bank:Checking -1.00 USD pushtag #from-post` drops `First`
      // and ends the dated block; the next indented `ref: "x" pushmeta ...` is
      // outside a dated block so only `#from-post` executes.
      expect(insert(inBody, txn("2026-01-15", "Mid")).content).toBe(
        file(
          ...inBody.slice(0, 4),
          "",
          "poptag #from-post",
          txn("2026-01-15", "Mid"),
          "pushtag #from-post",
          ...inBody.slice(4),
        ),
      );

      const separateMeta = [
        '2026-01-05 * "First"',
        '  ref: "x" pushmeta from_meta: "m"',
        "",
        txn("2026-01-25", "Last"),
      ];
      expect(insert(separateMeta, txn("2026-01-15", "Mid")).content).toBe(
        file(
          ...separateMeta.slice(0, 2),
          "",
          "popmeta from_meta:",
          txn("2026-01-15", "Mid"),
          'pushmeta from_meta: "m"',
          ...separateMeta.slice(2),
        ),
      );
    });

    it("does not trigger on transaction metadata keys, strings, comments, tags, accounts, skipped lines, or top-level indented error lines", () => {
      const decoys = [
        "* Heading pushtag #skip-star",
        "# Heading pushtag #skip-hash",
        "  // pushtag #ind-error-top",
        '  foo: "val" pushtag #ind-key-top',
        "  * pushtag #ind-star-top",
        '  pushtag: "top-decoy"',
        '  pushmeta: "top-decoy"',
        'foo"bar pushtag #after-stray',
        '  pushmeta stray_unclosed: "never closed',
        '  pushmeta bad_two: "a" "b"',
        "  pushmeta bad_bool: true",
        "  pushmeta bad_date: 2026-02-30",
        "  pushtag #bad1 #bad2",
        "  pushtag1 #glued-num",
        "#TODO pushtag #bad-bang!",
        "",
        '2026-01-05 * "First"',
        '  pushtag: "val"',
        '  pushmeta: "val"',
        '  poptag: "val"',
        '  popmeta: "val"',
        '  memo: "pushtag #in-string"',
        "  tagref: #pushtag",
        "  linkref: ^pushmeta",
        "  ; pushtag #in-comment",
        "  Expenses:Pushtag:Coffee  1.00 USD",
        '  Assets:Pushmeta-Bank    -1.00 USD ; pushmeta k: "in-comment"',
        "",
        txn("2026-01-25", "Last"),
      ];
      const { content } = insert(decoys, txn("2026-01-15", "Mid"));
      expect(content).toBe(
        file(
          ...decoys.slice(0, 27),
          "",
          txn("2026-01-15", "Mid"),
          ...decoys.slice(27),
        ),
      );

      // Multiline pushmeta with trailing tokens after its closing quote opens no scope.
      const badMultiline = [
        '  pushmeta bad_multi: "line one',
        'line two" "extra"',
        txn("2026-01-05", "First"),
        "",
        txn("2026-01-25", "Last"),
      ];
      expect(insert(badMultiline, txn("2026-01-15", "Mid")).content).toBe(
        file(
          ...badMultiline.slice(0, 3),
          "",
          txn("2026-01-15", "Mid"),
          ...badMultiline.slice(3),
        ),
      );

      // Truly unclosed quote in an indented pushmeta (no closing quote anywhere) opens no scope.
      const unclosedOnly = [
        '  pushmeta stray: "never closes',
        "2026-01-05 open Assets:Cash",
        "",
        "2026-01-25 open Expenses:Food",
      ];
      expect(
        insertDirectives(
          `${unclosedOnly.join("\n")}\n`,
          parseDirectiveText("2026-01-15 open Expenses:Coffee"),
        ).content,
      ).not.toContain("popmeta stray:");

      // Incoming appended text still refuses empty pushmeta (only target-file scanning allows it).
      expect(() =>
        parseDirectiveText(
          "pushmeta flag:\n2026-01-02 open Assets:Cash\npopmeta flag:",
        ),
      ).toThrow("line 1: `pushmeta` needs a value: pushmeta flag:");
    });

    it("handles empty-value pushmeta, multiline indented/recovered pushmeta, mixed scopes, BOM, and CRLF", () => {
      // Empty-value pushmeta (pushes key: null in Beancount)
      const emptyMeta = [
        "  pushmeta flag: ; no value",
        txn("2026-01-05", "First"),
        "",
        txn("2026-01-25", "Last"),
        "  popmeta flag:",
      ];
      expect(insert(emptyMeta, txn("2026-01-15", "Mid")).content).toBe(
        file(
          "  pushmeta flag: ; no value",
          txn("2026-01-05", "First"),
          "",
          "popmeta flag:",
          txn("2026-01-15", "Mid"),
          "pushmeta flag:",
          "",
          txn("2026-01-25", "Last"),
          "  popmeta flag:",
        ),
      );

      // Multiline pushmeta on indented and recovered lines
      for (const prefix of ["  ", "// "]) {
        const multiline = [
          `${prefix}pushmeta memo: "line one`,
          'line two"',
          txn("2026-01-05", "First"),
          "",
          txn("2026-01-25", "Last"),
          "popmeta memo:",
        ];
        expect(insert(multiline, txn("2026-01-15", "Mid")).content).toBe(
          file(
            `${prefix}pushmeta memo: "line one`,
            'line two"',
            txn("2026-01-05", "First"),
            "",
            "popmeta memo:",
            txn("2026-01-15", "Mid"),
            'pushmeta memo: "line one',
            'line two"',
            "",
            txn("2026-01-25", "Last"),
            "popmeta memo:",
          ),
        );
        // Before First: never steps above indented/recovered multiline pushmeta.
        expect(insert(multiline, txn("2026-01-01", "Early")).content).toBe(
          file(
            `${prefix}pushmeta memo: "line one`,
            'line two"',
            "",
            "popmeta memo:",
            txn("2026-01-01", "Early"),
            'pushmeta memo: "line one',
            'line two"',
            txn("2026-01-05", "First"),
            "",
            txn("2026-01-25", "Last"),
            "popmeta memo:",
          ),
        );
      }

      // Outer indented push + inner plain column-0 push: steps above inner only.
      const mixed = [
        "  pushtag #outer",
        "pushtag #inner",
        txn("2026-01-05", "Scoped"),
        "poptag #inner",
        "  poptag #outer",
      ];
      expect(insert(mixed, txn("2026-01-01", "Early")).content).toBe(
        file(
          "  pushtag #outer",
          "",
          "poptag #outer",
          txn("2026-01-01", "Early"),
          "pushtag #outer",
          "",
          "pushtag #inner",
          txn("2026-01-05", "Scoped"),
          "poptag #inner",
          "  poptag #outer",
        ),
      );

      // BOM + CRLF with indented and recovered pushes
      const bomCrlf = [
        "\uFEFF  pushtag #bom-ind",
        '// pushmeta bom_meta: "beta"',
        txn("2026-01-05", "First"),
        "",
        txn("2026-01-25", "Last"),
        "  popmeta bom_meta:",
        "  poptag #bom-ind",
        "",
      ].join("\r\n");
      const bomResult = insertDirectives(
        bomCrlf,
        parseDirectiveText(txn("2026-01-15", "Mid")),
      );
      expect(bomResult.content).toBe(
        [
          "\uFEFF  pushtag #bom-ind",
          '// pushmeta bom_meta: "beta"',
          txn("2026-01-05", "First").replace(/\n/g, "\r\n"),
          "",
          "popmeta bom_meta:",
          "poptag #bom-ind",
          txn("2026-01-15", "Mid").replace(/\n/g, "\r\n"),
          "pushtag #bom-ind",
          'pushmeta bom_meta: "beta"',
          "",
          txn("2026-01-25", "Last").replace(/\n/g, "\r\n"),
          "  popmeta bom_meta:",
          "  poptag #bom-ind",
          "",
        ].join("\r\n"),
      );
    });
  });
});

// w1/197: an append rewrote every line of a CRLF file to LF, so each append to
// a Windows-authored file was a whole-file diff.
describe("insertDirectives into a CRLF file", () => {
  const crlf = [
    "2020-01-01 open Assets:X USD",
    '2020-01-02 note Assets:X "a"',
    "",
  ].join("\r\n");

  it("keeps the existing lines byte-identical and writes the block in CRLF", () => {
    const [directive] = parseDirectiveText('2020-05-01 note Assets:X "b"\n');
    const result = insertDirectives(crlf, [directive]);
    expect(result.content).toBe(`${crlf}\r\n2020-05-01 note Assets:X "b"\r\n`);
    expect(result.content.startsWith(crlf)).toBe(true);
    expect(result.content.replace(/\r\n/g, "")).not.toContain("\n");
    expect(result.content.split("\r\n")[result.inserted[0].line - 1]).toBe(
      '2020-05-01 note Assets:X "b"',
    );
  });

  it("threads a multi-line block between CRLF lines without mixing endings", () => {
    const [directive] = parseDirectiveText(
      ['2020-01-01 * "Mid"', "  Assets:X  1 USD", "  Equity:Opening", ""].join(
        "\n",
      ),
    );
    const result = insertDirectives(crlf, [directive]);
    const lines = result.content.split("\r\n");
    expect(result.content.replace(/\r\n/g, "")).not.toContain("\n");
    expect(lines[result.inserted[0].line - 1]).toBe('2020-01-01 * "Mid"');
    expect(lines).toEqual([
      "2020-01-01 open Assets:X USD",
      "",
      '2020-01-01 * "Mid"',
      "  Assets:X  1 USD",
      "  Equity:Opening",
      '2020-01-02 note Assets:X "a"',
      "",
    ]);
  });

  it("leaves an LF file in LF", () => {
    const lf = "2020-01-01 open Assets:X USD\n";
    const [directive] = parseDirectiveText('2020-05-01 note Assets:X "b"\n');
    expect(insertDirectives(lf, [directive]).content).toBe(
      '2020-01-01 open Assets:X USD\n\n2020-05-01 note Assets:X "b"\n',
    );
  });
});

// w31-routine/098: every scanner over the existing target file in `insertDirectives`
// must track multiline `"..."` string state so column-0 continuation lines
// never split an existing entry, corrupt sort order, or spoof push/pop scopes.
describe("insertDirectives with multiline strings in the existing file", () => {
  const multilineTxn = [
    '2026-08-30 * "Landlord" "Monthly rent',
    "line two at column 0",
    'end of memo"',
    "  Expenses:Food:Groceries  1.00 USD",
    "  Assets:Bank:Checking",
  ].join("\n");

  const coffeeTxn = [
    '2026-08-31 * "Coffee" "Latte"',
    "  Expenses:Food:Groceries  5.00 USD",
    "  Assets:Bank:Checking",
  ].join("\n");

  it("inserts after a multiline-narration transaction without splicing into the string", () => {
    const file = `${txn("2026-08-29", "Earlier")}\n\n${multilineTxn}\n`;
    const result = insertDirectives(file, parseDirectiveText(coffeeTxn));
    expect(result.appended).toBe(false);
    expect(result.content).toBe(`${file}\n${coffeeTxn}\n`);
    expect(result.content.split("\n")[result.inserted[0]!.line - 1]).toBe(
      '2026-08-31 * "Coffee" "Latte"',
    );
  });

  it("ignores date, keyword, and blank lines inside a multiline string for sorting and placement", () => {
    // A quote inside the note is escaped: an unescaped one would close it,
    // and Beancount reads the lines after it as directives (w31-routine/266).
    const note = [
      '2026-08-30 note Assets:Cash "Summary:',
      "",
      "2020-01-01 open Assets:Fake USD",
      'include \\"other.bean\\"',
      "2026-09-01 balance Assets:Cash 0 USD",
      'end of note"',
    ].join("\n");
    const file = `${note}\n\n${txn("2026-09-10", "Later")}\n`;

    const after = insertDirectives(file, parseDirectiveText(coffeeTxn));
    expect(after.appended).toBe(false);
    expect(after.content).toBe(
      `${note}\n\n${coffeeTxn}\n\n${txn("2026-09-10", "Later")}\n`,
    );

    const before = insertDirectives(
      file,
      parseDirectiveText(txn("2026-08-29", "Before")),
    );
    expect(before.appended).toBe(false);
    expect(before.content).toBe(`${txn("2026-08-29", "Before")}\n${file}`);
  });

  it("keeps indented multiline metadata strings and following postings intact", () => {
    const entry = [
      '2026-08-30 * "Landlord" "Rent"',
      '  memo: "first line',
      "2020-01-01 open Assets:Oops USD",
      'last line"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Bank:Checking",
    ].join("\n");
    const result = insertDirectives(
      `${entry}\n`,
      parseDirectiveText(coffeeTxn),
    );
    expect(result.appended).toBe(false);
    expect(result.content).toBe(`${entry}\n\n${coffeeTxn}\n`);
  });

  it("does not treat pushtag/pushmeta inside a multiline string as open scopes", () => {
    const entry = [
      '2026-08-30 * "Landlord" "Rent',
      "pushtag #fake",
      'pushmeta fake: "1"',
      'end of memo"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Bank:Checking",
    ].join("\n");
    const result = insertDirectives(
      `${entry}\n`,
      parseDirectiveText(coffeeTxn),
    );
    expect(result.appended).toBe(false);
    expect(result.content).toBe(`${entry}\n\n${coffeeTxn}\n`);
    expect(result.content).not.toContain("poptag #fake");
    expect(result.content).not.toContain("popmeta fake:");
  });

  it("does not let a poptag inside a multiline string close a real enclosing scope", () => {
    const scoped = [
      "pushtag #real",
      '2026-08-30 * "Landlord" "Rent',
      "poptag #real",
      'end of memo"',
      "  Expenses:Food:Groceries  1.00 USD",
      "  Assets:Bank:Checking",
      "",
      txn("2026-09-05", "Later"),
      "poptag #real",
    ].join("\n");
    const result = insertDirectives(
      `${scoped}\n`,
      parseDirectiveText(coffeeTxn),
    );
    expect(result.appended).toBe(false);
    expect(result.content).toBe(
      [
        "pushtag #real",
        '2026-08-30 * "Landlord" "Rent',
        "poptag #real",
        'end of memo"',
        "  Expenses:Food:Groceries  1.00 USD",
        "  Assets:Bank:Checking",
        "",
        "poptag #real",
        coffeeTxn,
        "pushtag #real",
        "",
        txn("2026-09-05", "Later"),
        "poptag #real",
        "",
      ].join("\n"),
    );
  });

  it("never lets outsideScopes step back into a multiline string ending with a semicolon line", () => {
    const file = [
      '2026-08-29 note Assets:Cash "first line',
      '; closes string"',
      "pushtag #trip",
      txn("2026-09-02", "Scoped"),
      "poptag #trip",
    ].join("\n");
    const result = insertDirectives(`${file}\n`, parseDirectiveText(coffeeTxn));
    expect(result.appended).toBe(false);
    expect(result.content).toBe(
      [
        '2026-08-29 note Assets:Cash "first line',
        '; closes string"',
        "",
        coffeeTxn,
        "",
        "pushtag #trip",
        txn("2026-09-02", "Scoped"),
        "poptag #trip",
        "",
      ].join("\n"),
    );
  });

  it("handles multiline pushmeta scopes both when stepping above and when wrapping inside", () => {
    const scoped = [
      'pushmeta memo: "line one',
      'line two"',
      txn("2026-09-02", "First"),
      "",
      txn("2026-09-05", "Last"),
      "popmeta memo:",
    ].join("\n");
    const before = insertDirectives(
      `${scoped}\n`,
      parseDirectiveText(txn("2026-09-01", "Before")),
    );
    expect(before.content).toBe(
      `${txn("2026-09-01", "Before")}\n\n${scoped}\n`,
    );

    const inside = insertDirectives(
      `${scoped}\n`,
      parseDirectiveText(txn("2026-09-03", "Mid")),
    );
    expect(inside.content).toBe(
      [
        'pushmeta memo: "line one',
        'line two"',
        txn("2026-09-02", "First"),
        "",
        "popmeta memo:",
        txn("2026-09-03", "Mid"),
        'pushmeta memo: "line one',
        'line two"',
        "",
        txn("2026-09-05", "Last"),
        "popmeta memo:",
        "",
      ].join("\n"),
    );
  });

  it("ignores an unmatched quote in an org heading, and reads a quote no later one closes as no string", () => {
    const withHeading = [
      '* Section "Unclosed',
      "",
      txn("2026-08-29", "First"),
      "",
      txn("2026-09-05", "Last"),
      "",
    ].join("\n");
    const threaded = insertDirectives(
      withHeading,
      parseDirectiveText(coffeeTxn),
    );
    expect(threaded.appended).toBe(false);
    expect(threaded.content).toBe(
      [
        '* Section "Unclosed',
        "",
        txn("2026-08-29", "First"),
        "",
        coffeeTxn,
        "",
        txn("2026-09-05", "Last"),
        "",
      ].join("\n"),
    );

    // A quote no later one closes opens no string to Beancount, whose lexer
    // reads `"unclosed` as an invalid token (w31-routine/266): the note's line is a
    // dated line, and `line two` is no directive, so the entry goes by date,
    // below `line two`, whose first word stock's lexer refuses (w31-routine/271).
    const unclosed = '2026-08-30 note Assets:Cash "unclosed\nline two\n';
    const appended = insertDirectives(unclosed, parseDirectiveText(coffeeTxn));
    expect(appended.content).toBe(
      `2026-08-30 note Assets:Cash "unclosed\nline two\n\n${coffeeTxn}\n`,
    );
  });
});

// w31-routine/266: a `"` Beancount's lexer reads inside an invalid token opens no
// string, so the directives after it are still directives.
describe("insertDirectives after a stray quote (w31-routine/266)", () => {
  const stray = [
    '2026-08-30 * "BESTBUY" "Dell 27" Monitor"',
    "  Expenses:Food   199.00 USD",
    "  Assets:Cash",
  ].join("\n");

  it("threads an entry between two others below one", () => {
    const between = txn("2026-08-31", "Between");
    const file = [stray, "", txn("2026-09-05", "Last"), ""].join("\n");
    const result = insertDirectives(file, parseDirectiveText(between));
    expect(result.appended).toBe(false);
    expect(result.content).toBe(
      [stray, "", between, "", txn("2026-09-05", "Last"), ""].join("\n"),
    );
  });

  it("finds each header after one", () => {
    const file = [stray, "", txn("2026-09-05", "Last"), ""].join("\n");
    expect(directiveHeaders(file).map(({ line }) => line)).toEqual([1, 5]);
  });
});

// w31-routine/099: Beancount skips a whole line starting with any of `*#:!&?%`, and a
// `"` on it opens no string; the scanners over the target file read it so.
describe("insertDirectives over lines Beancount skips (w31-routine/099)", () => {
  const later = txn("2026-09-01", "Later");

  it.each(
    ["*", "#", ":", "!", "&", "?", "%"].flatMap((start) => [
      [start, "without a quote", ""],
      [start, "with an unmatched quote", ' 5"'],
    ]),
  )("keeps date order past a %s line %s", (start, _case, quote) => {
    const file = [
      txn("2026-08-30", "First"),
      `${start} a ruler${quote}`,
      txn("2026-08-31", "Second"),
      "",
    ].join("\n");
    const result = insertDirectives(file, parseDirectiveText(later));
    expect(result.appended).toBe(false);
    expect(result.content).toBe(`${file}\n${later}\n`);
    expect(result.content.split("\n")[result.inserted[0]!.line - 1]).toBe(
      '2026-09-01 * "Later" "note"',
    );
  });

  it.each(
    ["*", "#", ":", "!", "&", "?", "%"].flatMap((start) => [
      [start, "without a quote", ""],
      [start, "with an unmatched quote", ' 5"'],
    ]),
  )(
    "threads an entry between two others below a %s line %s",
    (start, _case, quote) => {
      const between = txn("2026-08-31", "Between");
      const file = [
        `${start} see the 5 note${quote}`,
        txn("2026-08-30", "First"),
        "",
        txn("2026-09-05", "Last"),
        "",
      ].join("\n");
      const result = insertDirectives(file, parseDirectiveText(between));
      expect(result.appended).toBe(false);
      expect(result.content).toBe(
        [
          `${start} see the 5 note${quote}`,
          txn("2026-08-30", "First"),
          "",
          between,
          "",
          txn("2026-09-05", "Last"),
          "",
        ].join("\n"),
      );
    },
  );

  it.each(["*", "#", ":", "!", "&", "?", "%"])(
    "reads a %s line inside a multiline string as the string's content",
    (start) => {
      const file = [
        '2026-08-30 note Assets:Cash "first line',
        `${start} 2026-12-31 still the note"`,
        "",
        txn("2026-09-05", "Last"),
        "",
      ].join("\n");
      const result = insertDirectives(file, parseDirectiveText(later));
      expect(result.appended).toBe(false);
      expect(result.content).toBe(
        [
          '2026-08-30 note Assets:Cash "first line',
          `${start} 2026-12-31 still the note"`,
          "",
          later,
          "",
          txn("2026-09-05", "Last"),
          "",
        ].join("\n"),
      );
    },
  );
});

// w31-routine/100: the engine reads a file past a leading byte-order mark. In front of
// line 1 it hid that line's `pushtag` and date from the scanners, so an entry
// was threaded into the file's scope or out of date order.
describe("insertDirectives into a file that starts with a byte-order mark (w31-routine/100)", () => {
  const BOM = "\uFEFF";

  it("keeps an entry out of a first-line pushtag scope and keeps the mark", () => {
    const file = [
      "pushtag #trip",
      txn("2026-09-02", "A"),
      "",
      txn("2026-09-05", "B"),
      "poptag #trip",
      "",
    ].join("\n");
    const directives = parseDirectiveText(txn("2026-09-03", "New"));
    const plain = insertDirectives(file, directives);
    const result = insertDirectives(`${BOM}${file}`, directives);
    expect(result.content).toBe(`${BOM}${plain.content}`);
    expect(result.inserted).toEqual(plain.inserted);
    expect(result.content).toBe(
      [
        `${BOM}pushtag #trip`,
        txn("2026-09-02", "A"),
        "",
        "poptag #trip",
        txn("2026-09-03", "New"),
        "pushtag #trip",
        "",
        txn("2026-09-05", "B"),
        "poptag #trip",
        "",
      ].join("\n"),
    );
    expect(result.content.split("\n")[result.inserted[0]!.line - 1]).toBe(
      '2026-09-03 * "New" "note"',
    );
  });

  it("puts an entry dated before a first-line entry above it, behind the mark", () => {
    const file = [
      txn("2026-09-10", "Ten"),
      "",
      txn("2026-09-20", "Twenty"),
      "",
    ].join("\n");
    const directives = parseDirectiveText(txn("2026-09-08", "Eight"));
    const plain = insertDirectives(file, directives);
    const result = insertDirectives(`${BOM}${file}`, directives);
    expect(result.appended).toBe(false);
    expect(result.content).toBe(`${BOM}${plain.content}`);
    expect(result.inserted).toEqual([{ line: 1, startLine: 1 }]);
    const dates = [
      ...result.content.matchAll(/^\uFEFF?(\d{4}-\d{2}-\d{2}) \*/gm),
    ].map((match) => match[1]);
    expect(dates).toEqual(["2026-09-08", "2026-09-10", "2026-09-20"]);
  });

  it("writes into a file that holds only the mark after it", () => {
    const [directive] = parseDirectiveText(txn("2026-09-08", "Eight"));
    expect(insertDirectives(BOM, [directive]).content).toBe(
      `${BOM}${txn("2026-09-08", "Eight")}\n`,
    );
  });
});

// w31-routine/109: the lexer reads `2026/08/25` and `2026-8-26` as dates, and a ledger
// converted from ledger-cli is full of them. Read as `YYYY-MM-DD` only, such
// an entry was no entry at all, so a new one dated after it landed above it.
describe("insertDirectives among dates the file spells otherwise (w31-routine/109)", () => {
  const file = [
    txn("2026-08-22", "Bus"),
    "",
    txn("2026/08/25", "Slash"),
    "",
    txn("2026-8-26", "Unpadded"),
    "",
    txn("2026-08-28", "Market"),
    "",
  ].join("\n");
  const payees = (content: string) =>
    [...content.matchAll(/^\S+ \* "([^"]+)"/gm)].map((match) => match[1]);

  it.each([
    ["2026-08-27", ["Bus", "Slash", "Unpadded", "New", "Market"]],
    // On or before a neighbour's date goes after it.
    ["2026-08-25", ["Bus", "Slash", "New", "Unpadded", "Market"]],
    ["2026-08-26", ["Bus", "Slash", "Unpadded", "New", "Market"]],
    ["2026-08-23", ["Bus", "New", "Slash", "Unpadded", "Market"]],
  ])(
    "puts a %s entry between the neighbours it falls between",
    (date, order) => {
      const result = insertDirectives(
        file,
        parseDirectiveText(txn(date, "New")),
      );
      expect(result.appended).toBe(false);
      expect(payees(result.content)).toEqual(order);
      // Existing lines stay as written.
      expect(result.content).toContain(txn("2026/08/25", "Slash"));
      expect(result.content).toContain(txn("2026-8-26", "Unpadded"));
      expect(result.content.split("\n")[result.inserted[0]!.line - 1]).toBe(
        `${date} * "New" "note"`,
      );
    },
  );

  it("does not split an unpadded neighbour from its postings", () => {
    const result = insertDirectives(
      file,
      parseDirectiveText(txn("2026-08-26", "New")),
    );
    expect(result.content).toContain(
      `${txn("2026-8-26", "Unpadded")}\n\n${txn("2026-08-26", "New")}\n\n`,
    );
  });

  it("reads a file as out of order by its normalized dates", () => {
    const unsorted = [
      txn("2026-08-28", "Market"),
      "",
      txn("2026/8/25", "Earlier"),
      "",
    ].join("\n");
    const result = insertDirectives(
      unsorted,
      parseDirectiveText(txn("2026-08-27", "New")),
    );
    expect(result.appended).toBe(true);
    expect(payees(result.content)).toEqual(["Market", "Earlier", "New"]);
  });

  it("reads mixed spellings in date order as sorted, comparing the dates they spell", () => {
    // As raw text `2026-8-9` sorts after `2026-08-10`.
    const sorted = [
      txn("2026-8-9", "Ninth"),
      "",
      txn("2026-08-10", "Tenth"),
      "",
      txn("2026/08/11", "Eleventh"),
      "",
      txn("2026-8-30", "Thirtieth"),
      "",
    ].join("\n");
    const result = insertDirectives(
      sorted,
      parseDirectiveText(txn("2026-08-12", "New")),
    );
    expect(result.appended).toBe(false);
    expect(payees(result.content)).toEqual([
      "Ninth",
      "Tenth",
      "Eleventh",
      "New",
      "Thirtieth",
    ]);
  });

  it.each(["20260825", "2026.08.25", "2026-08-255", "26-08-25"])(
    "reads a %s line as no date, so it opens no entry",
    (spelled) => {
      const junk = [
        txn("2026-08-28", "Market"),
        "",
        `${spelled} * "Junk" "note"`,
        "",
      ].join("\n");
      const result = insertDirectives(
        junk,
        parseDirectiveText(txn("2026-08-30", "New")),
      );
      // Read as a date before 2026-08-28, the file would be out of order and
      // the entry appended at the end, below the junk line.
      expect(result.appended).toBe(false);
      expect(result.content.indexOf('"New"')).toBeLessThan(
        result.content.indexOf('"Junk"'),
      );
    },
  );
});

// w31-routine/271: stock's parser drops the dated directive straight above a column-0
// line whose first token its lexer refuses, and since w31-routine/270 the ledger
// service does too. A new entry placed by date straight above such a line was
// committed and reported as added, and in no balance; it goes below the line,
// which leaves the entry above it as the file had it.
describe("insertDirectives past a line Beancount's lexer refuses the start of (w31-routine/271)", () => {
  const coffee = txn("2026-08-30", "Coffee");
  const tea = txn("2026-08-31", "Tea");
  const last = txn("2026-09-05", "Last");
  const insert = (file: string, text = tea) =>
    insertDirectives(file, parseDirectiveText(text));

  it.each([
    "remember to ask for a receipt",
    "1,00 coffee",
    "Amex card",
    "Paid",
    "$4.50 paid",
    "café receipt",
    "= x",
    "true story",
    "^",
    "remember ; this",
  ])("puts the entry below %j, not straight above it", (line) => {
    const file = [coffee, line, "", last, ""].join("\n");
    const result = insert(file);
    expect(result.appended).toBe(false);
    expect(result.content).toBe(
      [coffee, line, "", tea, "", last, ""].join("\n"),
    );
    expect(result.content.split("\n")[result.inserted[0]!.line - 1]).toBe(
      '2026-08-31 * "Tea" "note"',
    );
  });

  it("goes past a header whose date is no calendar day, with its postings", () => {
    const typo = txn("2026-13-45", "Typo");
    const file = [coffee, typo, "", txn("2027-01-05", "Next year"), ""].join(
      "\n",
    );
    expect(insert(file).content).toBe(
      [coffee, typo, "", tea, "", txn("2027-01-05", "Next year"), ""].join(
        "\n",
      ),
    );
  });

  it("keeps a call's entries in date order past such a header", () => {
    const typo = txn("2026-13-45", "Typo");
    const file = [coffee, typo, "", txn("2027-01-05", "Next year"), ""].join(
      "\n",
    );
    const sept = txn("2026-09-01", "Sept");
    const result = insert(file, `${tea}\n\n${sept}`);
    expect(result.content).toBe(
      [
        coffee,
        typo,
        "",
        tea,
        "",
        sept,
        "",
        txn("2027-01-05", "Next year"),
        "",
      ].join("\n"),
    );
    expect(result.inserted.map(({ line }) => line)).toEqual([8, 12]);
  });

  it("goes past every such line in a row, and the lines indented under one", () => {
    const file = [
      coffee,
      "remember to ask",
      "  for the receipt",
      "and to file it",
      last,
      "",
    ].join("\n");
    // Straight above the next entry it gets a blank line after it, too.
    expect(insert(file).content).toBe(
      [
        coffee,
        "remember to ask",
        "  for the receipt",
        "and to file it",
        "",
        tea,
        "",
        last,
        "",
      ].join("\n"),
    );
  });

  it("goes past such a line under the heading it starts a section below", () => {
    const file = [
      "1970-01-01 open Assets:Cash",
      "",
      "* Transactions",
      "remember to reconcile",
      last,
      "",
    ].join("\n");
    expect(insert(file).content).toBe(
      [
        "1970-01-01 open Assets:Cash",
        "",
        "* Transactions",
        "remember to reconcile",
        "",
        tea,
        "",
        last,
        "",
      ].join("\n"),
    );
  });

  it("goes past a quote no later one closes, which stock reads as an invalid token", () => {
    const file = [coffee, '"remember', ""].join("\n");
    expect(insert(file, "2026-08-31 open Assets:Wallet").content).toBe(
      [coffee, '"remember', "", "2026-08-31 open Assets:Wallet", ""].join("\n"),
    );
    // A quote inside an invalid token opens no string, whatever follows it.
    const dell = [coffee, 'remember the Dell" monitor', ""].join("\n");
    expect(insert(dell).content).toBe(
      [coffee, 'remember the Dell" monitor', "", tea, ""].join("\n"),
    );
  });

  // Below it, the entry's own quotes would close that string, and stock would
  // read the entry as its text. Above it, a blank line between, the entry is
  // kept, and so is the coffee: the one way the new entry is booked.
  it("stays above a quote no later one closes when the entry would close it", () => {
    const file = [coffee, '"remember', ""].join("\n");
    for (const line of ['"remember', 'remember the 27" monitor']) {
      expect(insert([coffee, line, ""].join("\n")).content).toBe(
        [coffee, "", tea, "", line, ""].join("\n"),
      );
    }
    expect(insert(file).inserted).toEqual([{ line: 5, startLine: 5 }]);
  });

  it("goes past a capital alone on a CRLF line, and stays above one on an LF line", () => {
    const file = [coffee, "X", "", last, ""].join("\n");
    expect(insert(file.replace(/\n/g, "\r\n")).content).toBe(
      [coffee, "X", "", tea, "", last, ""].join("\n").replace(/\n/g, "\r\n"),
    );
    expect(insert(file).content).toBe(
      [coffee, "", tea, "X", "", last, ""].join("\n"),
    );
  });

  // Stock keeps the entry above each of these, so the new one goes where it
  // always went: straight after the entry it follows.
  it.each([
    "TODO check this",
    "12 coffees",
    "- reimbursable",
    "notes about x",
    "Assets:Cash",
    "#tag",
    "https://example.com",
  ])("stays straight above %j, a first token stock reads", (line) => {
    const file = [coffee, line, "", last, ""].join("\n");
    expect(insert(file).content).toBe(
      [coffee, "", tea, line, "", last, ""].join("\n"),
    );
  });

  // w31-routine/299: a quote on such a line opens a string that the next header's
  // first quote closes, and stock drops that entry. The new entry goes past
  // the entry the string runs into, never between the line and the quote that
  // closes it, and stock books it there; with a blank line above the line of
  // text, it stays straight after the entry it follows.
  describe("a line whose quote opens a string that runs on", () => {
    const bakery = txn("2026-08-31", "Bakery");
    it.each([
      ['Returned the 27" monitor, refund pending', [coffee]],
      ['Ask about "refund', [coffee]],
      ['  Returned the 27" monitor', [coffee, ""]],
    ])("puts the entry past the one %j runs into", (line, above) => {
      const file = [...above, line, "", bakery, "", last, ""].join("\n");
      const result = insert(file);
      expect(result.content).toBe(
        [...above, line, "", bakery, "", tea, "", last, ""].join("\n"),
      );
      expect(result.content.split("\n")[result.inserted[0]!.line - 1]).toBe(
        '2026-08-31 * "Tea" "note"',
      );
    });

    it("stays straight after the entry above, past a blank line", () => {
      const line = 'Returned the 27" monitor, refund pending';
      const file = [coffee, "", line, "", bakery, "", last, ""].join("\n");
      expect(insert(file).content).toBe(
        [coffee, "", tea, "", line, "", bakery, "", last, ""].join("\n"),
      );
    });
  });

  // w31-routine/301: so does a string in a declaration stock's parser reads past a
  // refused word or an indent, whose narration runs to the next header's
  // first quote. The new entry goes past the entry the string runs into, or
  // straight after the entry above with a blank line between; stock books it
  // there.
  describe("a declaration read past a refused word whose narration runs on", () => {
    const bakery = txn("2026-08-31", "Bakery");
    const cafe = ["  Expenses:Food  4.50 USD", "  Assets:Cash"];
    it.each(['old 2026-08-30 * "Cafe" "Latte', '  2026-08-30 * "Cafe" "Latte'])(
      "puts the entry past the one %j runs into",
      (line) => {
        const file = [coffee, line, ...cafe, "", bakery, "", last, ""].join(
          "\n",
        );
        expect(insert(file).content).toBe(
          [coffee, line, ...cafe, "", bakery, "", tea, "", last, ""].join("\n"),
        );
      },
    );

    it("stays straight after the entry above, past a blank line", () => {
      const line = 'old 2026-08-30 * "Cafe" "Latte';
      const file = [coffee, "", line, ...cafe, "", bakery, "", last, ""].join(
        "\n",
      );
      expect(insert(file).content).toBe(
        [coffee, "", tea, "", line, ...cafe, "", bakery, "", last, ""].join(
          "\n",
        ),
      );
    });
  });

  it.each([
    ["a blank line", ""],
    ["a column-0 comment", "; receipts"],
    ["a skipped line", "* Receipts"],
  ])("stays above %s between the entry and such a line", (_name, between) => {
    const file = [coffee, between, "remember to ask", "", last, ""].join("\n");
    const result = insert(file);
    expect(result.content).toBe(
      between === ""
        ? [coffee, "", tea, "", "remember to ask", "", last, ""].join("\n")
        : [coffee, "", tea, between, "remember to ask", "", last, ""].join(
            "\n",
          ),
    );
  });
});

// w31-routine/116: the insertions map an error below them back to its line in the
// file as it stands, so taking them out again, last first, must give back
// exactly the file the write started from.
describe("where insertDirectives says it wrote", () => {
  const existing = [
    'option "title" "T"',
    "",
    txn("2026-01-05", "Jan"),
    "",
    txn("2026-03-05", "Mar"),
    "",
  ].join("\n");
  const scoped = [
    "pushtag #trip",
    txn("2026-09-02", "First"),
    "",
    txn("2026-09-05", "Last"),
    "poptag #trip",
    "",
  ].join("\n");
  const unsorted = [txn("2026-05-01", "Late"), "", txn("2026-01-01", "Early")]
    .join("\n")
    .concat("\n");

  /** `content` with each insertion taken out again, last first. */
  const undo = (
    content: string,
    insertions: readonly { at: number; lines: number }[],
  ) => {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    for (const { at, lines: count } of [...insertions].reverse()) {
      lines.splice(at, count);
    }
    return lines.join("\n").replace(/\n+$/, "");
  };

  it.each([
    ["one directive threaded mid-file", existing, txn("2026-02-05", "Feb")],
    [
      "a later directive threaded above an earlier one",
      existing,
      `${txn("2026-04-01", "Apr")}\n\n${txn("2026-02-01", "Feb")}`,
    ],
    ["the newest directive, last", existing, txn("2026-12-31", "Dec")],
    ["an append to an unsorted file", unsorted, txn("2026-03-01", "Mid")],
    [
      "an entry inside a pushtag scope, which closes and reopens it",
      scoped,
      txn("2026-09-03", "New"),
    ],
    [
      "an entry inside indented and recovered scopes (w31-routine/572)",
      [
        "  pushtag #ind",
        '// pushmeta proj: "beta"',
        txn("2026-09-02", "First"),
        "",
        txn("2026-09-05", "Last"),
        "  popmeta proj:",
        "  poptag #ind",
        "",
      ].join("\n"),
      txn("2026-09-03", "New"),
    ],
    ["a CRLF file", existing.replace(/\n/g, "\r\n"), txn("2026-02-05", "Feb")],
    [
      "an entry past a line Beancount's lexer refuses the start of (w31-routine/271)",
      [txn("2026-01-05", "Jan"), "remember", txn("2026-03-05", "Mar"), ""].join(
        "\n",
      ),
      txn("2026-02-05", "Feb"),
    ],
    [
      "a directive with leading comments and a blank line (w31-routine/498)",
      existing,
      [
        "; heading comment",
        "; detail",
        "",
        txn("2026-02-05", "Feb"),
        "",
        txn("2026-04-01", "Apr"),
      ].join("\n"),
    ],
    ["an empty file", "", txn("2026-02-05", "Feb")],
  ])("%s", (_name, file, text) => {
    const result = insertDirectives(file, parseDirectiveText(text));
    expect(result.content).not.toBe(file);
    expect(undo(result.content, result.insertions)).toBe(
      file.replace(/\r\n/g, "\n").replace(/\n+$/, ""),
    );
    // Every directive's first line is one the insertions cover.
    const covered = (line: number) => {
      let index = line - 1;
      for (const { at, lines } of [...result.insertions].reverse()) {
        if (index < at) continue;
        if (index < at + lines) return true;
        index -= lines;
      }
      return false;
    };
    expect(result.inserted.map(({ line }) => covered(line))).toEqual(
      result.inserted.map(() => true),
    );
  });
});

// w31-routine/282: written below a `"` no later one closes, text that holds a quote
// closes it, and Beancount reads every line between as that string's text.
describe("quoteOpeningLine", () => {
  const note = '2026-08-30 note Assets:Cash "called the bank ; not a comment';
  const tea = '2026-08-31 * "Tea House" "Tea"';

  it("names the line whose quote opens the string a line starts in, from the quote on", () => {
    const content = ["2026-08-29 open Assets:Cash", note, "", tea, ""].join(
      "\n",
    );
    expect(quoteOpeningLine(content, 4)).toEqual({
      index: 1,
      text: '"called the bank ; not a comment',
    });
    expect(quoteOpeningLine(content, 2)).toBeNull();
  });

  it("names the quote that opens the string, not an earlier one that closes on its line", () => {
    const content = ['2026-08-30 * "Shop" "first', "second", tea].join("\n");
    expect(quoteOpeningLine(content, 3)).toEqual({ index: 0, text: '"first' });
    expect(quoteOpeningLine(content, 2)).toEqual({ index: 0, text: '"first' });
  });

  it("reads a CRLF file and one with a byte-order mark", () => {
    const content = `\uFEFF${note}\r\n\r\n${tea}\r\n`;
    expect(quoteOpeningLine(content, 3)).toEqual({
      index: 0,
      text: '"called the bank ; not a comment',
    });
  });

  it.each([
    ["no quote above", ["2026-08-29 open Assets:Cash", tea]],
    ["a quote in a comment", ['; "never closed', tea]],
    ["a quote on a line Beancount skips", ['* "heading', tea]],
    [
      "a quote Beancount reads inside an invalid token",
      ['2026-08-29 * "BESTBUY" "Dell 27" Monitor"', tea],
    ],
  ])("finds none for %s", (_case, lines) => {
    expect(quoteOpeningLine(lines.join("\n"), lines.length)).toBeNull();
  });
});

// w31-routine/568: stock Beancount and rustledger lex date-glued headers
// (`2026-01-01custom`, `2026-01-01open`, `2026-01-01close`, `2026-01-01*`).
describe("date-glued directives (w31-routine/568)", () => {
  it("classifies date-glued directives in parseDirectiveText and directiveHeaders", () => {
    const text = [
      "2026-01-01open Expenses:Food USD",
      '2026-01-02custom "budget" Expenses:Food "monthly" 100 USD',
      '2026-01-03custom"budget"Expenses:Food"monthly"100USD',
      '2026-01-04custom"other" "x"',
      "2026-01-05close Expenses:Food",
      '2026-01-06* "Cafe"\n  Expenses:Food 5 USD\n  Assets:Cash',
    ].join("\n");
    const expected = [
      "Open",
      "Budget",
      "Budget",
      "Custom",
      "Close",
      "Transaction",
    ];
    expect(parseDirectiveText(text).map((d) => d.kind)).toEqual(expected);
    expect(directiveHeaders(text).map((h) => h.kind)).toEqual(expected);
  });

  it.each([
    '2026-01-01customs "budget" Expenses:Food "monthly" 100 USD',
    "2026-01-01opens Expenses:Food USD",
    "2026-01-01closed Expenses:Food",
    "2026-01-01foo bar",
  ])("still refuses non-keyword date-glued line %s", (line) => {
    expect(() => parseDirectiveText(line)).toThrow(BadUserInputError);
    expect(directiveHeaders(line)).toEqual([]);
  });

  it("does not mistake a posting cost date inside braces for a recovered directive", () => {
    const file = [
      '2026-01-01 * "Buy"',
      "  Assets:Stock  1 AAPL {100 USD, 2026-01-01}",
      "  Assets:Cash  -100 USD",
      "",
    ].join("\n");
    expect(directiveHeaders(file)).toEqual([
      { line: 1, kind: "Transaction", header: '2026-01-01 * "Buy"' },
    ]);
  });
});

// w31-routine/576: stock Beancount 3.2.3 and backend-cluster/ledger accept
// extended zero-padded dates (`02026-12-12`, `2026-012-012`).
describe("extended zero-padded dates (w31-routine/576)", () => {
  it("recognizes extended-date headers in directiveHeaders and preserves STARTS_WITH_CUSTOM guard", () => {
    const file = [
      "02026-01-01 open Expenses:Ext USD",
      "2026-006-001 close Expenses:Ext",
      '02026-12-12 custom "budget" Expenses:Never "monthly" 100.00 USD',
      '2026-012-012 custom "budget" Expenses:Never2 "monthly" 50.00 USD',
      '02026-01-09 custom "other" 2026-01-10 custom "budget" Expenses:NotRecovered "monthly" 1 USD',
      // Refused dates (year > 9999 or year 0) are not directives:
      "10000-01-01 open Expenses:InvalidYear USD",
      "0000-01-01 open Expenses:ZeroYear USD",
      "",
    ].join("\n");
    expect(directiveHeaders(file)).toEqual([
      { line: 1, kind: "Open", header: "02026-01-01 open Expenses:Ext USD" },
      { line: 2, kind: "Close", header: "2026-006-001 close Expenses:Ext" },
      {
        line: 3,
        kind: "Budget",
        header:
          '02026-12-12 custom "budget" Expenses:Never "monthly" 100.00 USD',
      },
      {
        line: 4,
        kind: "Budget",
        header:
          '2026-012-012 custom "budget" Expenses:Never2 "monthly" 50.00 USD',
      },
      {
        line: 5,
        kind: "Custom",
        header:
          '02026-01-09 custom "other" 2026-01-10 custom "budget" Expenses:NotRecovered "monthly" 1 USD',
      },
    ]);
  });

  it("places new entries in chronological order around extended zero-padded dates", () => {
    const file = [
      txn("02026-12-05", "Early"),
      "",
      txn("2026-012-020", "Late"),
      "",
    ].join("\n");
    const payees = (content: string) =>
      [...content.matchAll(/^\S+ \* "([^"]+)"/gm)].map((match) => match[1]);

    const middle = insertDirectives(
      file,
      parseDirectiveText(txn("2026-12-10", "Mid")),
    );
    expect(middle.appended).toBe(false);
    expect(payees(middle.content)).toEqual(["Early", "Mid", "Late"]);

    const before = insertDirectives(
      file,
      parseDirectiveText(txn("2026-12-01", "First")),
    );
    expect(before.appended).toBe(false);
    expect(payees(before.content)).toEqual(["First", "Early", "Late"]);

    const after = insertDirectives(
      file,
      parseDirectiveText(txn("2026-12-25", "Last")),
    );
    expect(after.appended).toBe(false);
    expect(payees(after.content)).toEqual(["Early", "Late", "Last"]);

    // Unsorted extended dates are detected by normalized date comparison:
    const unsorted = [
      txn("2026-012-020", "Late"),
      "",
      txn("02026-12-05", "Early"),
      "",
    ].join("\n");
    const appended = insertDirectives(
      unsorted,
      parseDirectiveText(txn("2026-12-10", "Mid")),
    );
    expect(appended.appended).toBe(true);
    expect(payees(appended.content)).toEqual(["Late", "Early", "Mid"]);
  });

  it.each([
    ["02026-12-12", "2026-12-12"],
    ["2026-012-012", "2026-12-12"],
    ["02026/006/001", "2026-06-01"],
  ])(
    "refuses %s in parseDirectiveText with a hint naming %s",
    (written, canonical) => {
      const text = `${written} note Assets:Cash "hello"`;
      expect.hasAssertions();
      expect(() => parseDirectiveText(text)).toThrow(
        `line 1: not a Beancount directive: ${written} note`,
      );
      try {
        parseDirectiveText(text);
      } catch (error) {
        expect((error as BadUserInputError).metadata).toMatchObject({
          field: "text",
          hint: expect.stringContaining(`write ${written} as ${canonical}`),
        });
      }
    },
  );

  it.each(["10000-01-01", "00000-01-01", "02026-02-030", "2026-08-255"])(
    "refuses invalid extended date %s in parseDirectiveText without a rewrite hint",
    (written) => {
      const text = `${written} note Assets:Cash "hello"`;
      expect.hasAssertions();
      try {
        parseDirectiveText(text);
      } catch (error) {
        expect(error).toBeInstanceOf(BadUserInputError);
        expect((error as BadUserInputError).metadata).not.toHaveProperty(
          "hint",
        );
      }
    },
  );
});

// w31-routine/602: directiveHeaders must recover dated headers on custom lines,
// double-date headers, and brace-preceded lines just as parseDirectiveText and
// backend-cluster/ledger's withDeclarationsRecovered do.
describe("directiveHeaders syntax-recovered headers (w31-routine/602)", () => {
  it.each([
    [
      "custom line missing type string (budget)",
      '2026-01-01 custom 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "date-glued custom line missing type string (budget)",
      '2026-01-01custom 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "custom line past refused token (budget)",
      '2026-01-01 custom "x" * 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "custom line past date value then refused token (budget)",
      '2026-01-01 custom "x" 2026-01-02 * 2026-01-03 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-03 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "chained custom recovery past second custom refused token (budget)",
      '2026-01-01 custom 2026-01-02 custom "x" * 2026-01-03 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-03 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "custom line missing type string (open)",
      "2026-01-01 custom 2026-01-02 open Expenses:RecoveredCustom USD",
      "Open",
      "2026-01-02 open Expenses:RecoveredCustom USD",
    ],
    [
      "custom line past refused token (close)",
      '2026-01-01 custom "x" * 2026-01-02 close Expenses:Food:Groceries',
      "Close",
      "2026-01-02 close Expenses:Food:Groceries",
    ],
    [
      "double-date header (budget)",
      '2026-01-01 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "double-date header glued (budget)",
      '2026-01-01 2026-01-02custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-02custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "double-date header (open)",
      "2026-01-01 2026-01-02 open Expenses:RecoveredDouble USD",
      "Open",
      "2026-01-02 open Expenses:RecoveredDouble USD",
    ],
    [
      "double-date header (close)",
      "2026-01-01 2026-01-02 close Expenses:Food:Groceries",
      "Close",
      "2026-01-02 close Expenses:Food:Groceries",
    ],
    [
      "brace-preceded note line (budget)",
      '2026-01-01 note Assets:Cash "ok" { 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "brace-preceded note line (open)",
      '2026-01-01 note Assets:Cash "ok" { 2026-01-02 open Expenses:RecoveredBrace USD',
      "Open",
      "2026-01-02 open Expenses:RecoveredBrace USD",
    ],
    [
      "brace-preceded note line (close)",
      '2026-01-01 note Assets:Cash "ok" { 2026-01-02 close Expenses:Food:Groceries',
      "Close",
      "2026-01-02 close Expenses:Food:Groceries",
    ],
    [
      "brace-preceded open line (budget)",
      '2026-01-01 open Assets:Cash { 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "brace-preceded column-0 non-header account line (budget)",
      'Assets:Cash { 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "brace-preceded indented metadata line (budget)",
      '  ref: Assets:Cash { 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
    [
      "brace-preceded indented recovered note line (budget)",
      '  2026-01-01 note Assets:Cash "ok" { 2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
      "Budget",
      '2026-01-02 custom "budget" Expenses:NeverOpened "monthly" 100 USD',
    ],
  ])("recovers %s", (_label, line, expectedKind, expectedHeader) => {
    expect(directiveHeaders(`${line}\n`)).toEqual([
      { line: 1, kind: expectedKind, header: expectedHeader },
    ]);
  });

  it("keeps custom date arguments and posting cost dates non-recovered", () => {
    const file = [
      '2026-01-01 custom "x" 2026-01-02 custom "budget" Expenses:NotRecovered "monthly" 100 USD',
      '2026-01-01 custom "x" 2026-01-02 open Expenses:NotRecovered USD',
      '2026-01-01 custom "x" 2026-01-02 close Expenses:Food:Groceries',
      '2026-01-01 * "Buy"',
      "  Assets:Stock  1 AAPL {100 USD, 2026-01-01}",
      "  Assets:Cash  -100 USD",
      "",
    ].join("\n");
    expect(directiveHeaders(file)).toEqual([
      {
        line: 1,
        kind: "Custom",
        header:
          '2026-01-01 custom "x" 2026-01-02 custom "budget" Expenses:NotRecovered "monthly" 100 USD',
      },
      {
        line: 2,
        kind: "Custom",
        header:
          '2026-01-01 custom "x" 2026-01-02 open Expenses:NotRecovered USD',
      },
      {
        line: 3,
        kind: "Custom",
        header:
          '2026-01-01 custom "x" 2026-01-02 close Expenses:Food:Groceries',
      },
      { line: 4, kind: "Transaction", header: '2026-01-01 * "Buy"' },
    ]);
  });
});

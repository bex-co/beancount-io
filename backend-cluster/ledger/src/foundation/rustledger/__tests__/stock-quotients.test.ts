import { withStockCustomValues, withStockQuotients } from "../stock-quotients";

// w31-routine/228: Beancount evaluates `5 / 2` with Python's `Decimal` as `2.5`, and
// infers a tolerance of ±0.05 from it; rustledger 0.24 booked `2.50`, so
// `5 / 2 USD` against `-2.54 USD` was refused unbalanced. Every expected value
// below is what stock beancount 3.2.3's parser holds for the same text.
describe("withStockQuotients", () => {
  const posting = (amount: string) => `  Expenses:Food  ${amount} USD`;

  it.each([
    // The note's table: stock's column.
    ["5 / 2", "2.5"],
    ["1 / 2", "0.5"],
    ["3 / 2", "1.5"],
    ["10 / 4", "2.5"],
    ["100 / 8", "12.5"],
    ["1.5 / 2", "0.75"],
    ["100.5 / 2", "50.25"],
    ["1000000.5 / 2", "500000.25"],
    ["0.5 / 0.25", "2"],
    ["10 / 3", "3.333333333333333333333333333"],
    ["100.00 / 3", "33.33333333333333333333333333"],
    // Its controls, which the engine already read right.
    ["1 / 4", "0.25"],
    ["1 / 8", "0.125"],
    ["12.34 / 2", "6.17"],
    ["45.00 / 4", "11.25"],
    ["7.50 / 2.5", "3.0"],
    ["9 / 3", "3"],
    // A quotient used again, signs, parentheses, commas and no spaces.
    ["100 / 0.5", "200"],
    ["0 / 0.5", "0"],
    ["-0.00 / 5", "0.00"],
    ["2 / 3 * 3", "2.000000000000000000000000000"],
    ["10 / 3 * 3", "9.999999999999999999999999999"],
    ["1 / 3 + 1 / 3", "0.6666666666666666666666666666"],
    ["1000 / 7", "142.8571428571428571428571429"],
    ["1 / 7000", "0.0001428571428571428571428571429"],
    ["-5 / 2", "-2.5"],
    ["5 / -2", "-2.5"],
    ["-(10 / 4)", "-2.5"],
    ["-1 + 5 / 2", "1.5"],
    ["(5/2)", "2.5"],
    ["1,000 / 8", "125"],
  ])("writes %j as stock's %j", (written, value) => {
    expect(withStockQuotients(posting(written))).toBe(
      posting(value.padEnd(written.length)),
    );
  });

  it("leaves an expression that does not divide alone", () => {
    for (const amount of ["2.50", "1.10 * 3", "(2 + 3) * 4", "5 - -2", "-5"]) {
      expect(withStockQuotients(posting(amount))).toBe(posting(amount));
    }
  });

  it("writes a division in a cost, a price, a balance, a price directive, metadata and a custom value", () => {
    const source = [
      '2026-02-01 * "split"',
      "  share: 5 / 2",
      "  Expenses:Food  5 / 2 USD",
      "    part: 1 / 4 USD",
      "  Assets:Broker  3 VTI {100 / 3 USD} @ 5 / 4 USD",
      '  Assets:Broker  3 VTI {{100 / 8 USD, "lot"}} @@ 5 / 2 USD',
      "  Assets:Broker  3 VTI {5 / 2 # 10 / 4 USD, 2026-01-01}",
      "  Assets:Cash",
      "2026-02-02 balance Assets:Cash  -5 / 2 ~ 1 / 2 USD",
      "2026/02/03 price EUR 5 / 4 USD",
      '2026-02-04 custom "split" 5 / 2 3 / 4',
      "",
    ].join("\n");
    expect(withStockQuotients(source).split("\n")).toEqual([
      '2026-02-01 * "split"',
      "  share: 2.5  ",
      "  Expenses:Food  2.5   USD",
      "    part: 0.25  USD",
      "  Assets:Broker  3 VTI {33.33333333333333333333333333 USD} @ 1.25  USD",
      '  Assets:Broker  3 VTI {{12.5    USD, "lot"}} @@ 2.5   USD',
      "  Assets:Broker  3 VTI {2.5   # 2.5    USD, 2026-01-01}",
      "  Assets:Cash",
      "2026-02-02 balance Assets:Cash  -2.5   ~ 0.5   USD",
      "2026/02/03 price EUR 1.25  USD",
      '2026-02-04 custom "split" 2.5   0.75 ',
      "",
    ]);
  });

  it("leaves strings, comments, dates, tags, links, keys and futures currencies alone", () => {
    const source = [
      '2026/02/01 * "pay 5 / 2" "half of 1/2" #trip/2026 ^inv/5/2',
      '  memo: "5 / 2"',
      "  Expenses:Food  1 USD ; 5 / 2 of it",
      "  Assets:Futures  5/2USD",
      "  Assets:Futures  1 /ESZ24",
      "  Assets:Cash",
      '2026-02-02 note Assets:Cash "was',
      '5 / 2 over two lines"',
      '2026-02-03 note Assets:Cash "path\\\r\n5 / 2 over crlf"\r',
      "",
    ].join("\n");
    expect(withStockQuotients(source)).toBe(source);
  });

  it("leaves what stock cannot evaluate or the engine cannot hold as written", () => {
    for (const amount of [
      "5 / 0",
      "(1 - 1) / (2 - 2)",
      "5 / / 2",
      "5 / 2 -",
      "(5 / 2",
      "100000000000000000000000000000 / 1",
    ]) {
      expect(withStockQuotients(posting(amount))).toBe(posting(amount));
    }
  });

  it("leaves a run nested too deep to read without overflowing the stack", () => {
    expect(withStockQuotients(posting("((5 / 2))"))).toBe(posting("2.5      "));
    const deep = posting(`${"(".repeat(100_000)}5 / 2${")".repeat(100_000)}`);
    expect(withStockQuotients(deep)).toBe(deep);
  });

  it("moves no line", () => {
    const source =
      '2026-02-01 * "x"\n  Expenses:Food  100 / 3 USD\n  Assets:Cash\n';
    const rewritten = withStockQuotients(source);
    expect(rewritten).toBe(
      '2026-02-01 * "x"\n  Expenses:Food  33.33333333333333333333333333 USD\n  Assets:Cash\n',
    );
    expect(rewritten.split("\n")).toHaveLength(source.split("\n").length);
  });

  it("returns a source with no division outside its strings and comments as it is", () => {
    const source = '2026/02/01 * "1/2"\n  Assets:Cash  1 USD ; 1/2\n';
    expect(withStockQuotients(source)).toBe(source);
  });
});

// w31-routine/267: Beancount reads a number expression wherever a custom value holds a
// number; rustledger 0.24's custom values take a number with at most a sign,
// so `40 + 10 USD` read as `40` and `10 USD` and `(300) USD` was refused.
// Every expected value below is what stock beancount 3.2.3 reads for the same
// text.
describe("withStockCustomValues", () => {
  const custom = (values: string) =>
    `2026-01-01 custom "budget" Expenses:Food "monthly" ${values}`;

  it.each([
    // The note's repro and table: stock's column.
    ["40 + 10 USD", "50", " USD"],
    ["(300) USD", "300", " USD"],
    ["5 - 2 USD", "3", " USD"],
    ["3 * 2 USD", "6", " USD"],
    ["7 -5 USD", "2", " USD"],
    ["2 * 3 + 1 USD", "7", " USD"],
    ["(2 + 3)", "5", ""],
    ["5 - 2", "3", ""],
    ["(5) USD", "5", " USD"],
    ["-(1) USD", "-1", " USD"],
    ["1 -2.00", "-1.00", ""],
    // Places, signs, commas, tabs and no spaces, as Decimal gives them.
    ["1.10 * 3 USD", "3.30", " USD"],
    ["0.1 + 0.20 USD", "0.30", " USD"],
    ["2.00 - 2.00 USD", "0.00", " USD"],
    ["-(-(2))", "2", ""],
    ["(-1) USD", "-1", " USD"],
    ["1,000 + 0.5 USD", "1000.5", " USD"],
    ["2\t+\t3\tUSD", "5", "\tUSD"],
    ["40+10USD", "50", "USD"],
    [
      "1.000000000000000000000000001 * 3 USD",
      "3.000000000000000000000000003",
      " USD",
    ],
    ["(1200 - 200) / 12 USD", "83.33333333333333333333333333", " USD"],
  ])("writes %j as stock's %j", (written, value, rest) => {
    const expression = written.slice(0, written.length - rest.length);
    expect(withStockCustomValues(custom(written))).toBe(
      custom(value.padEnd(expression.length) + rest),
    );
  });

  it("leaves a number with at most a sign as written", () => {
    for (const values of [
      "1500 USD",
      "1,000.50 USD",
      "+5 USD",
      "- 5 USD",
      "-5",
      "2.5   USD",
      "1 2 USD",
      "1 2.00 FALSE",
    ]) {
      expect(withStockCustomValues(custom(values))).toBe(custom(values));
    }
  });

  it("reads each value of the line, past strings, dates, bools and accounts", () => {
    expect(
      withStockCustomValues(
        '2026-01-01 custom "t" "a" 1 + 1 2026-02-01 2 * 2 TRUE Assets:Cash-2 3 - 1 2 + 3 4 USD',
      ),
    ).toBe(
      '2026-01-01 custom "t" "a" 2     2026-02-01 4     TRUE Assets:Cash-2 2     5     4 USD',
    );
    // A value after the subtraction stock reads is a value of its own.
    expect(withStockCustomValues('2026/01/01 custom "t" 3.7 (0 - 2) 1')).toBe(
      '2026/01/01 custom "t" 3.7 -2      1',
    );
  });

  it("leaves strings, comments, the type and every other line alone", () => {
    const source = [
      '2026-01-01 custom "1 + 1" "40 + 10 USD" 5 ; 2 + 2',
      "  share: 40 + 10 USD",
      '2026-01-02 * "40 + 10"',
      "  Expenses:Food  40 + 10 USD",
      "  Assets:Cash",
      "2026-01-03 price EUR (5) USD",
      '2026-01-04 event "custom" "1 + 1"',
      '  custom "budget" 1 + 1 USD',
      '2026-01-05 custom: "1 + 1"',
      "",
    ].join("\n");
    expect(withStockCustomValues(source)).toBe(source);
  });

  it("reads past a string that runs over lines, and moves no line", () => {
    const source = '2026-01-01 custom "t" "multi\nline" 3 + 4 USD\n';
    const rewritten = withStockCustomValues(source);
    expect(rewritten).toBe('2026-01-01 custom "t" "multi\nline" 7     USD\n');
    expect(rewritten.split("\n")).toHaveLength(source.split("\n").length);
  });

  it("leaves what stock cannot evaluate or the engine cannot hold as written", () => {
    for (const values of [
      "5 / 0 USD",
      "(1 - 1) / (2 - 2)",
      "5 + USD",
      "(5 USD",
      "9999999999999999999999999999 * 10 USD",
      `${"(".repeat(101)}5${")".repeat(101)} USD`,
    ]) {
      expect(withStockCustomValues(custom(values))).toBe(custom(values));
    }
    expect(withStockCustomValues(custom("((5)) USD"))).toBe(
      custom("5     USD"),
    );
  });

  it("returns a source with no custom line as it is", () => {
    const source = '2026-01-01 * "custom"\n  Expenses:Food  40 + 10 USD\n';
    expect(withStockCustomValues(source)).toBe(source);
  });

  // w31-routine/605: multiline strings in note comments, transaction
  // narrations/payees, events, queries, and metadata must never be rewritten
  // when a line inside them starts with `<date> custom <expr>`, while genuine
  // spaced and date-glued `custom` directives still evaluate their expressions.
  it("leaves <date> custom lines inside multiline strings untouched", () => {
    const noteSource = [
      "2020-01-01 open Assets:QA:Cash",
      '2026-01-02 note Assets:QA:Cash "See:',
      '2026-01-01 custom 40 + 10 USD"',
      "",
    ].join("\n");
    expect(withStockCustomValues(noteSource)).toBe(noteSource);

    const narrationSource = [
      "2020-01-01 open Assets:QA:Cash USD",
      "2020-01-01 open Expenses:Food USD",
      '2026-01-02 * "See:',
      "2026-01-01 custom (2 + 3) USD",
      'done"',
      "  Expenses:Food  10 USD",
      "  Assets:QA:Cash",
      "",
    ].join("\n");
    expect(withStockCustomValues(narrationSource)).toBe(narrationSource);

    const mixedSource = [
      '2026-01-02 * "Payee',
      '2026-01-01 custom 40 + 10 USD" "Narration \\"quoted\\"',
      '2026-01-01 custom \\"budget\\" (2 + 3) USD',
      'done"',
      '  memo: "Line 1 ; not a comment',
      '2026-01-01custom 40 + 10 USD"',
      '2026-01-02 event "loc" "Line 1',
      '2026-01-01 custom 10 + 20 USD"',
      '2026-01-02 query "q" "SELECT * WHERE narration ~ \'',
      "2026-01-01 custom 30 + 40 USD'\"",
      '2026-01-02 note Assets:QA:Cash "path\\\r\n2026-01-01 custom 40 + 10 USD"\r',
      "",
    ].join("\n");
    expect(withStockCustomValues(mixedSource)).toBe(mixedSource);
  });

  it("handles escaped quotes, comments, skipped lines, and nested custom strings around genuine custom lines", () => {
    const source = [
      '; a comment with an unclosed " quote',
      '* org heading with an unclosed " quote',
      '2026-01-02 note Assets:QA:Cash "ends with backslash \\\\"',
      '2026-01-01 custom "budget" Expenses:Food "monthly" (40 + 10) USD ; trailing " quote',
      '2026-01-02 note Assets:QA:Cash "See:',
      '2026-01-01 custom 40 + 10 USD"',
      '2026-01-03 custom "note" "multi',
      "2026-01-04 custom 10 + 20 USD",
      'line" (2 + 3) USD',
      "",
    ].join("\n");
    expect(withStockCustomValues(source)).toBe(
      [
        '; a comment with an unclosed " quote',
        '* org heading with an unclosed " quote',
        '2026-01-02 note Assets:QA:Cash "ends with backslash \\\\"',
        '2026-01-01 custom "budget" Expenses:Food "monthly" 50        USD ; trailing " quote',
        '2026-01-02 note Assets:QA:Cash "See:',
        '2026-01-01 custom 40 + 10 USD"',
        '2026-01-03 custom "note" "multi',
        "2026-01-04 custom 10 + 20 USD",
        'line" 5       USD',
        "",
      ].join("\n"),
    );
  });

  it("evaluates date-glued, quote-glued, and BOM-prefixed custom directives", () => {
    expect(
      withStockCustomValues(
        '2026-01-01custom "budget" Expenses:Food "monthly" (40 + 10) USD',
      ),
    ).toBe('2026-01-01custom "budget" Expenses:Food "monthly" 50        USD');
    expect(
      withStockCustomValues(
        '2026-01-01custom"budget" Expenses:Food "monthly" (40 + 10) USD',
      ),
    ).toBe('2026-01-01custom"budget" Expenses:Food "monthly" 50        USD');
    expect(
      withStockCustomValues(
        '\uFEFF2026-01-01custom "budget" Expenses:Food "monthly" (40 + 10) USD',
      ),
    ).toBe(
      '\uFEFF2026-01-01custom "budget" Expenses:Food "monthly" 50        USD',
    );
    expect(
      withStockCustomValues(
        '2026-01-01\rcustom\r"budget" Expenses:Food "monthly" 40\r+\r10 USD',
      ),
    ).toBe('2026-01-01\rcustom\r"budget" Expenses:Food "monthly" 50      USD');
    // Keys or words starting with `custom` stay untouched.
    const untouched = [
      '2026-01-01custom: "1 + 1"',
      '2026-01-01customs "budget" (40 + 10) USD',
      "",
    ].join("\n");
    expect(withStockCustomValues(untouched)).toBe(untouched);
  });
});

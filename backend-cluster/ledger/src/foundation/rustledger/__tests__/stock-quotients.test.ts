import { withStockQuotients } from "../stock-quotients";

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

  it("writes a division in a cost, a price, a balance, a price directive and metadata", () => {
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
      '2026-02-04 custom "split" 5 / 2 3 / 4',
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

  // w31-routine/267, w6/m14: since 0.25 the engine evaluates a custom line's
  // values as stock does; a quotient written as a negative number after
  // another value would read as one subtraction.
  it("leaves a custom line's values as written, and divides on the lines around it", () => {
    const source = [
      '2026-01-02 custom "q" 3.7 54.59 / 6 - 50.31',
      '2026-01-02 custom "r" "a / b" 5 / 2 USD ; 1 / 2',
      posting("5 / 2"),
    ].join("\n");
    expect(withStockQuotients(source).split("\n")).toEqual([
      '2026-01-02 custom "q" 3.7 54.59 / 6 - 50.31',
      '2026-01-02 custom "r" "a / b" 5 / 2 USD ; 1 / 2',
      posting("2.5  "),
    ]);
  });

  // w31-routine/605: a date-glued keyword, a stray `\r` and a byte-order mark
  // still start a custom line; a `<date> custom` line inside a string does not.
  it.each([
    '2026-01-01custom "budget" Expenses:Food "monthly" 5 / 2 USD',
    '2026-01-01custom"budget" Expenses:Food "monthly" (5 / 2) USD',
    '\uFEFF2026-01-01custom "budget" Expenses:Food "monthly" 5 / 2 USD',
    '2026-01-01\rcustom\r"budget" Expenses:Food "monthly" 5\r/\r2 USD',
    '2026-01-03 custom "note" "multi\n2026-01-04 custom 5 / 2 USD\nline" 5 / 2 USD',
  ])("leaves the values of %j as written", (custom) => {
    expect(withStockQuotients(`${custom}\n${posting("5 / 2")}`)).toBe(
      `${custom}\n${posting("2.5  ")}`,
    );
  });

  it("reads on past a custom line in a string and a skipped line's stray quote", () => {
    const lines = (amount: string) =>
      [
        '* org heading with an unclosed " quote',
        '2026-01-02 note Assets:Cash "See:',
        '2026-01-01 custom 5 / 2 USD"',
        posting(amount),
      ].join("\n");
    expect(withStockQuotients(lines("5 / 2"))).toBe(lines("2.5  "));
  });
});

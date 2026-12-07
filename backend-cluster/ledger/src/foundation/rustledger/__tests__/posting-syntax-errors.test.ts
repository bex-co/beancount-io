import {
  numberExpressions,
  postingAmounts,
  postingSyntaxErrors,
} from "../posting-syntax-errors";
import { stockSyntaxErrors } from "../stock-syntax-errors";

/**
 * w31-routine/120: a negative price, a merge cost and a repeated cost component are
 * refused by stock beancount 3.2.3's parser and loaded clean by rustledger
 * 0.24.0. Every expected message and line below is what stock's `bean-check`
 * prints for the same text: the error sits on the posting's own line.
 */
const check = (main: string, other?: Record<string, string>) =>
  stockSyntaxErrors({ "main.bean": main, ...other }, "main.bean").map(
    (e) => `${e.file}:${e.line} ${e.code} ${e.message}`,
  );

const posting = (line: string) =>
  postingSyntaxErrors(line).map(({ message }) => message);

const NEGATIVE = (amount: string) =>
  `Negative prices are not allowed: ${amount} (see http://furius.ca/beancount/doc/bug-negative-prices for workaround)`;
const MISSING = "<class 'beancount.core.number.MISSING'>";

describe("a negative price", () => {
  it("is reported on the posting's line, and the entry is no longer clean", () => {
    expect(
      check(
        [
          "2026-09-01 open Assets:Wallet",
          '2026-09-01 * "qa" "negative price"',
          "  Assets:Wallet  10 EUR @ -1.10 USD",
          "  Assets:Bank:Checking  11.00 USD",
          "",
        ].join("\n"),
      ),
    ).toEqual([`main.bean:3 NEGATIVE_PRICE ${NEGATIVE("-1.10 USD")}`]);
  });

  it.each([
    ["10 EUR @ -1.10 USD", "-1.10 USD"],
    ["10 EUR @@ -11.00 USD", "-11.00 USD"],
    ["10 EUR @ (1-2.1) USD", "-1.1 USD"],
    ["10 HOOL {5 USD} @ -5 USD", "-5 USD"],
    ["10 EUR @ - 1.10 USD", "-1.10 USD"],
    ["10 EUR @ -1,000.00 USD  ; a comment", "-1000.00 USD"],
    ["10 EUR @ 2 * -0.50 USD", "-1.00 USD"],
    ["10 EUR @ -1/3 USD", "-0.3333333333333333333333333333 USD"],
    ["10 EUR @ -10.00/4 USD", "-2.50 USD"],
    ["10 EUR @ -10/0.5 USD", "-20 USD"],
    ["10 EUR @ -0.0000001 USD", "-0.0000001 USD"],
    ["10 EUR @ +-1 USD", "-1 USD"],
    ["10 EUR @ 1-2 USD", "-1 USD"],
  ])("%s prints the price as stock does: %s", (amount, printed) => {
    expect(posting(`  Assets:Wallet  ${amount}`)).toEqual([NEGATIVE(printed)]);
  });

  it.each([
    "10 EUR @ 1.10 USD",
    "10 EUR @ 0 USD",
    "10 EUR @ -0 USD",
    "10 EUR @ -0.00 USD",
    "10 EUR @@ -0 USD",
    "10 EUR @ --1 USD",
    "10 EUR @ -1 * -1 USD",
    "-10 EUR @ 1.10 USD",
    "10 EUR ; @ -1.10 USD in a comment",
  ])("accepts %s, as stock does", (amount) => {
    expect(posting(`  Assets:Wallet  ${amount}`)).toEqual([]);
  });

  it("reads a flagged posting, and leaves key lines and price directives alone", () => {
    expect(
      check(
        [
          "2026-09-01 price EUR -1.10 USD",
          '2026-09-01 * "x"',
          '  k1: "a @ -1 USD"',
          "  ! Assets:Wallet  10 EUR @ -1.10 USD",
          '    note: "@ -2 USD"',
          "  Assets:Bank",
          "",
        ].join("\n"),
      ),
    ).toEqual([`main.bean:4 NEGATIVE_PRICE ${NEGATIVE("-1.10 USD")}`]);
  });

  it("does not read a line inside a multi-line narration as a posting", () => {
    expect(
      check(
        [
          '2026-09-01 * "first line',
          "  Assets:Wallet  10 EUR @ -1.10 USD",
          'last line"',
          "  Assets:Wallet  10 EUR",
          "  Assets:Bank",
          "",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("reads a slash-dated transaction too", () => {
    expect(
      check(
        '2026/9/1 * "x"\n  Assets:Wallet  10 EUR @ -1 USD\n  Assets:Bank\n',
      ),
    ).toEqual([`main.bean:2 NEGATIVE_PRICE ${NEGATIVE("-1 USD")}`]);
  });
});

describe("a merge cost", () => {
  it("is reported on the reducing posting's line, with two lots held", () => {
    expect(
      check(
        [
          "2026-09-01 open Assets:Broker",
          '2026-09-01 * "buy"',
          "  Assets:Broker  10 HOOL {5 USD, 2026-01-01}",
          "  Assets:Bank:Checking  -50.00 USD",
          '2026-09-01 * "buy2"',
          "  Assets:Broker  10 HOOL {7 USD, 2026-01-02}",
          "  Assets:Bank:Checking  -70.00 USD",
          '2026-09-02 * "sell"',
          "  Assets:Broker  -5 HOOL {*}",
          "  Assets:Bank:Checking  30.00 USD",
          "",
        ].join("\n"),
      ),
    ).toEqual(["main.bean:9 COST_MERGE Cost merging is not supported yet"]);
  });

  it.each([
    ["10 HOOL {*}", ["Cost merging is not supported yet"]],
    ["10 HOOL {5 USD, *}", ["Cost merging is not supported yet"]],
    ["10 HOOL {*, 5 USD}", ["Cost merging is not supported yet"]],
    [
      "10 HOOL {5 USD, *, *}",
      ["Cost merging is not supported yet", "Duplicate merge-cost spec"],
    ],
  ])("%s", (amount, messages) => {
    expect(posting(`  Assets:Broker  ${amount}`)).toEqual(messages);
  });

  it("is not an asterisk that multiplies a cost", () => {
    expect(posting("  Assets:Broker  10 HOOL {2 * 3 USD}")).toEqual([]);
  });
});

describe("a second amount, date or label in one cost spec", () => {
  it("is reported on the posting's line", () => {
    expect(
      check(
        [
          '2026-09-01 * "buy"',
          "  Assets:Broker  10 HOOL {5 USD, 2026-01-01, 2026-01-05}",
          '  Assets:Broker  10 HOOL {5 USD, "a", "b"}',
          "  Assets:Broker  10 HOOL {5 USD, 6 USD}",
          "  Assets:Bank:Checking",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      "main.bean:2 DUPLICATE_COST_COMPONENT Duplicate date: '2026-01-05'.",
      "main.bean:3 DUPLICATE_COST_COMPONENT Duplicate label: 'b'.",
      "main.bean:4 DUPLICATE_COST_COMPONENT Duplicate cost: 'CompoundAmount(number_per=Decimal('6'), number_total=None, currency='USD')'.",
    ]);
  });

  it.each([
    ["{5 USD, 2026-01-01, 2026-01-01}", "Duplicate date: '2026-01-01'."],
    ["{5 USD, 2026/1/5, 2026-01-06}", "Duplicate date: '2026-01-06'."],
    ["{5 USD, 2026-01-05, 2026/1/6}", "Duplicate date: '2026-01-06'."],
    ['{5 USD, "a", "a"}', "Duplicate label: 'a'."],
    ['{5 USD, "", ""}', "Duplicate label: ''."],
    ['{5 USD, "a\\"x", "b\\"y"}', `Duplicate label: 'b"y'.`],
    ['{ 5 USD , "x" , "y" }', "Duplicate label: 'y'."],
    [
      "{5 USD, # 1 USD}",
      `Duplicate cost: 'CompoundAmount(number_per=${MISSING}, number_total=Decimal('1'), currency='USD')'.`,
    ],
    [
      "{5 USD, 2 # 1 USD}",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('2'), number_total=Decimal('1'), currency='USD')'.",
    ],
    [
      "{5 USD, 5 # USD}",
      `Duplicate cost: 'CompoundAmount(number_per=Decimal('5'), number_total=${MISSING}, currency='USD')'.`,
    ],
    [
      "{5 USD, 7}",
      `Duplicate cost: 'CompoundAmount(number_per=Decimal('7'), number_total=None, currency=${MISSING})'.`,
    ],
    [
      "{5 USD, EUR}",
      `Duplicate cost: 'CompoundAmount(number_per=${MISSING}, number_total=None, currency='EUR')'.`,
    ],
    [
      "{5 USD,6 USD}",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('6'), number_total=None, currency='USD')'.",
    ],
    [
      "{{50 USD, 60 USD}}",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('60'), number_total=None, currency='USD')'.",
    ],
    [
      "{5 USD, (1+2.50) USD}",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('3.50'), number_total=None, currency='USD')'.",
    ],
    [
      "{5 USD, 1,000.00 USD}",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('1000.00'), number_total=None, currency='USD')'.",
    ],
    [
      "{5 USD, -(0) USD}",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('0'), number_total=None, currency='USD')'.",
    ],
    [
      "{5 USD, 7 / 2 USD}",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('3.5'), number_total=None, currency='USD')'.",
    ],
    [
      "{5 USD, 100 / 10 USD}",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('10'), number_total=None, currency='USD')'.",
    ],
    [
      "{5 USD, 0.00 / 3 USD}",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('0.00'), number_total=None, currency='USD')'.",
    ],
    [
      "{5 USD, 1 / 7 USD}",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('0.1428571428571428571428571429'), number_total=None, currency='USD')'.",
    ],
    [
      "{5 USD, 0.0000001 USD}",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('1E-7'), number_total=None, currency='USD')'.",
    ],
    [
      "{5 USD, 99999999999999999999999999999 USD}",
      // A literal is exact; only an operation rounds to 28 digits.
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('99999999999999999999999999999'), number_total=None, currency='USD')'.",
    ],
  ])("%s: %s", (spec, message) => {
    expect(posting(`  Assets:Broker  10 HOOL ${spec}`)).toEqual([message]);
  });

  it("reports each repeat, and a price after the cost too", () => {
    expect(
      posting("  Assets:Broker  10 HOOL {5 USD, 6 USD, 7 USD} @ -1 USD"),
    ).toEqual([
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('6'), number_total=None, currency='USD')'.",
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('7'), number_total=None, currency='USD')'.",
      NEGATIVE("-1 USD"),
    ]);
  });

  it.each([
    '{5 USD, 2026-01-01, "lot1"}',
    "{5 # 1 USD}",
    "{}",
    '{5 USD, "a, b", 2026-01-01}',
    "{{50 USD, 2026-01-01}}",
  ])("accepts %s, as stock does", (spec) => {
    expect(posting(`  Assets:Broker  10 HOOL ${spec}`)).toEqual([]);
  });

  // Stock refuses each as a syntax error before it reads the cost spec's
  // components, and so does the engine; the rule abstains.
  it.each([
    "{5 USD, 6 USD",
    "{5 USD,, 6 USD}",
    "{5 USD, #1 USD, 6 USD}",
    "{5 USD, 6 TRUE}",
    "{5 USD, 2026-02-30, 2026-01-01}",
    '{5 USD, "a',
    "{5 USD, 6 USD} {7 USD, 8 USD}",
    "@ -1.10 USD {5 USD, 6 USD}",
    "{5 USD, 6 V}",
  ])("abstains on a line stock cannot read: %s", (spec) => {
    expect(posting(`  Assets:Broker  10 HOOL ${spec}`)).toEqual([]);
  });
});

describe("a negative price with no currency", () => {
  it("is refused, the currency printed as stock prints a missing one", () => {
    expect(posting("  Assets:Wallet  10 EUR @ -10")).toEqual([
      NEGATIVE(`-10 ${MISSING}`),
    ]);
  });
});

/**
 * w31-routine/148: three more posting spellings stock 3.2.3's parser refuses and
 * rustledger 0.24.0 loads clean. The engine booked `{{100 # 5 USD}}` at 100.50
 * per unit, a weight of 1005 USD, where stock keeps only the 5 USD total.
 */
const MISMATCH = (cost: string, price: string) =>
  `Cost and price currencies must match: ${cost} != ${price}`;
const PER_UNIT = (amount: string) =>
  `Per-unit cost may not be specified using total cost syntax: '${amount}'; ignoring per-unit cost`;
const NO_UNITS = (price: string) =>
  `Total price on a posting without units: ${price}.`;

describe("each refusal on its posting's line", () => {
  it("reports the three spellings where stock does", () => {
    expect(
      check(
        [
          "2026-08-30 open Assets:Broker",
          '2026-08-30 * "cost price mismatch"',
          "  Assets:Broker  10 QAXR {100.00 USD} @ 90.00 EUR",
          "  Assets:Cash  -1000.00 USD",
          "",
          '2026-08-30 * "per-unit cost in total cost"',
          "  Assets:Total  10 QAXT {{100 # 5 USD}}",
          "  Assets:Cash",
          "",
          '2026-08-30 * "total price without units"',
          "  Assets:Cash  -10.00 USD",
          "  Expenses:Food:Coffee  @@ 10.00 USD",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      `main.bean:3 COST_PRICE_CURRENCY ${MISMATCH("USD", "EUR")}`,
      `main.bean:7 TOTAL_COST_PER_UNIT ${PER_UNIT("CompoundAmount(number_per=Decimal('100'), number_total=Decimal('5'), currency='USD')")}`,
      `main.bean:12 TOTAL_PRICE_WITHOUT_UNITS ${NO_UNITS("10.00 USD")}`,
    ]);
  });
});

describe("a cost and a price in two currencies", () => {
  it.each([
    ["10 QAXR {100.00 USD} @ 90.00 EUR", [MISMATCH("USD", "EUR")]],
    ["10 QAXR {100.00 USD} @@ 900 EUR", [MISMATCH("USD", "EUR")]],
    ["10 QAXR {100 # 5 USD} @ 90 EUR", [MISMATCH("USD", "EUR")]],
    ["10 QAXR {# 5 USD} @ 90 EUR", [MISMATCH("USD", "EUR")]],
    ["10 QAXR {{1005 USD}} @@ 900 EUR", [MISMATCH("USD", "EUR")]],
    ['10 QAXR {100 USD, 2026-01-01, "lot"} @ 90 EUR', [MISMATCH("USD", "EUR")]],
    [
      "10 QAXR {100 USD} @ -90 EUR",
      [NEGATIVE("-90 EUR"), MISMATCH("USD", "EUR")],
    ],
    // The first amount is the cost stock keeps, and the one it compares.
    [
      "10 QAXR {100 USD, 200 EUR} @ 90 EUR",
      [
        "Duplicate cost: 'CompoundAmount(number_per=Decimal('200'), number_total=None, currency='EUR')'.",
        MISMATCH("USD", "EUR"),
      ],
    ],
    [
      "10 QAXR {100 USD, 200 EUR} @ 90 USD",
      [
        "Duplicate cost: 'CompoundAmount(number_per=Decimal('200'), number_total=None, currency='EUR')'.",
      ],
    ],
  ])("%s", (amount, messages) => {
    expect(posting(`  Assets:Broker  ${amount}`)).toEqual(messages);
  });

  it.each([
    "10 QAXR {100 USD} @ 110 USD",
    "10 QAXR {100.00 USD} @@ 1100 USD",
    "10 QAXR {} @ 90 EUR",
    "10 QAXR {100} @ 90 EUR",
    "10 QAXR {100 USD} @ 90",
    "10 QAXR {2026-01-01} @ 90 EUR",
    "10 EUR @ 1.10 USD",
  ])("accepts %s, as stock does", (amount) => {
    expect(posting(`  Assets:Broker  ${amount}`)).toEqual([]);
  });

  it("reports only the merge cost of a {*}, which has no currency", () => {
    expect(posting("  Assets:Broker  10 QAXR {*} @ 90 EUR")).toEqual([
      "Cost merging is not supported yet",
    ]);
  });
});

describe("a per-unit cost inside a total cost", () => {
  it.each([
    [
      "{{100 # 5 USD}}",
      [
        PER_UNIT(
          "CompoundAmount(number_per=Decimal('100'), number_total=Decimal('5'), currency='USD')",
        ),
      ],
    ],
    [
      "{{# 5 USD}}",
      [
        PER_UNIT(
          `CompoundAmount(number_per=${MISSING}, number_total=Decimal('5'), currency='USD')`,
        ),
      ],
    ],
    [
      "{{100 # USD}}",
      [
        PER_UNIT(
          `CompoundAmount(number_per=Decimal('100'), number_total=${MISSING}, currency='USD')`,
        ),
      ],
    ],
    [
      "{{(1+2) # 1/3 USD, 2026-01-01}}",
      [
        PER_UNIT(
          "CompoundAmount(number_per=Decimal('3'), number_total=Decimal('0.3333333333333333333333333333'), currency='USD')",
        ),
      ],
    ],
    // The component errors come first, and the cost kept is the first one.
    [
      "{{100 # 5 USD, 1 # 6 USD}}",
      [
        "Duplicate cost: 'CompoundAmount(number_per=Decimal('1'), number_total=Decimal('6'), currency='USD')'.",
        PER_UNIT(
          "CompoundAmount(number_per=Decimal('100'), number_total=Decimal('5'), currency='USD')",
        ),
      ],
    ],
    [
      "{{100 # 5 USD, *}}",
      [
        "Cost merging is not supported yet",
        PER_UNIT(
          "CompoundAmount(number_per=Decimal('100'), number_total=Decimal('5'), currency='USD')",
        ),
      ],
    ],
    [
      "{{100 # 5 USD}} @ -90 EUR",
      [
        PER_UNIT(
          "CompoundAmount(number_per=Decimal('100'), number_total=Decimal('5'), currency='USD')",
        ),
        NEGATIVE("-90 EUR"),
        MISMATCH("USD", "EUR"),
      ],
    ],
  ])("10 QAXT %s", (spec, messages) => {
    expect(posting(`  Assets:Total  10 QAXT ${spec}`)).toEqual(messages);
  });

  it("is refused on a posting with no units too", () => {
    expect(posting("  Assets:Total  {{100 # 5 USD}}")).toEqual([
      PER_UNIT(
        "CompoundAmount(number_per=Decimal('100'), number_total=Decimal('5'), currency='USD')",
      ),
    ]);
  });

  it.each([
    "{{1005 USD}}",
    "{100 # 5 USD}",
    "{{}}",
    "{{1005 USD, 2026-01-01}}",
  ])("accepts %s, as stock does", (spec) => {
    expect(posting(`  Assets:Total  10 QAXT ${spec}`)).toEqual([]);
  });

  it("reports only the duplicate when the first amount has no #", () => {
    expect(posting("  Assets:Total  10 QAXT {{100 USD, 1 # 5 USD}}")).toEqual([
      "Duplicate cost: 'CompoundAmount(number_per=Decimal('1'), number_total=Decimal('5'), currency='USD')'.",
    ]);
  });
});

describe("a total price on a posting with no units", () => {
  it.each([
    ["@@ 10.00 USD", [NO_UNITS("10.00 USD")]],
    ["USD @@ 10 USD", [NO_UNITS("10 USD")]],
    ["@@ 10", [NO_UNITS(`10 ${MISSING}`)]],
    ["@@ USD", [NO_UNITS(" USD")]],
    ["@@", [NO_UNITS(` ${MISSING}`)]],
    ["@@ (1+2) USD", [NO_UNITS("3 USD")]],
    ["@@ 1/3 USD", [NO_UNITS("0.3333333333333333333333333333 USD")]],
    ["@@ 1,000.00 USD", [NO_UNITS("1000.00 USD")]],
    ["@@ 0.0000001 USD", [NO_UNITS("0.0000001 USD")]],
    ["@@ -0 USD", [NO_UNITS("0 USD")]],
    // Stock prints the price with its sign dropped.
    ["@@ -10 USD", [NEGATIVE("-10 USD"), NO_UNITS("10 USD")]],
    // It drops the price, so it compares no currency with the cost.
    ["{100 USD} @@ 90 EUR", [NO_UNITS("90 EUR")]],
  ])("Expenses:Food:Coffee  %s", (amount, messages) => {
    expect(posting(`  Expenses:Food:Coffee  ${amount}`)).toEqual(messages);
  });

  it.each(["10.00 USD @@ 10.00 USD", "@ 10 USD", "10 EUR @@ 11 USD"])(
    "accepts %s, as stock does",
    (amount) => {
      expect(posting(`  Expenses:Food:Coffee  ${amount}`)).toEqual([]);
    },
  );
});

/** w31-routine/174: the amounts the total-rounding rule reads off a posting line. */
describe("postingAmounts", () => {
  const read = (line: string) => {
    const found = postingAmounts(line);
    return (
      found && {
        account: found.account,
        units: found.units?.toFixed(),
        cost: found.cost,
        price: found.price && {
          total: found.price.total,
          number: found.price.number?.toFixed(),
          currency: found.price.currency,
        },
      }
    );
  };

  it("reads a total price, a per-unit price and a cost spec", () => {
    expect(read("  Assets:Euro  3 EUR @@ 100 USD ; note")).toEqual({
      account: "Assets:Euro",
      units: "3",
      cost: false,
      price: { total: true, number: "100", currency: "USD" },
    });
    expect(read("  ! Assets:Euro  -1,000.50 EUR @ 1.1 USD")).toEqual({
      account: "Assets:Euro",
      units: "-1000.5",
      cost: false,
      price: { total: false, number: "1.1", currency: "USD" },
    });
    expect(read("  Assets:Broker  3 QAV {{100 USD}} @ 40 USD")).toMatchObject({
      cost: true,
      price: { total: false, number: "40" },
    });
  });

  it("evaluates expressions as stock does, and leaves an elided amount out", () => {
    expect(read("  Assets:Euro  (1+2) EUR @@ (50 + 50) USD")).toMatchObject({
      units: "3",
      price: { total: true, number: "100" },
    });
    expect(read("  Assets:Cash")).toEqual({
      account: "Assets:Cash",
      units: undefined,
      cost: false,
      price: undefined,
    });
  });

  it("reads no posting from metadata, a comment or a line stock refuses", () => {
    expect(read("  ref: 1")).toBeUndefined();
    expect(read("  ; Assets:Cash 1 USD")).toBeUndefined();
    expect(read("  Assets:Cash  1 USD 2")).toBeUndefined();
  });
});

// w31-routine/228: each value and exponent below is what stock beancount 3.2.3's
// parser holds for the same text.
describe("numberExpressions", () => {
  const read = (text: string) =>
    numberExpressions(text).map(({ start, end, value, divides }) => ({
      text: text.slice(start, end),
      value: value.value.toFixed(Math.max(0, -value.exponent)),
      divides,
    }));

  it("keeps the exponent Python's Decimal gives a quotient", () => {
    expect(read("5 / 2")).toEqual([
      { text: "5 / 2", value: "2.5", divides: true },
    ]);
    expect(read("0.5 / 0.25")[0]!.value).toBe("2");
    expect(read("7.50 / 2.5")[0]!.value).toBe("3.0");
    expect(read("10 / 3")[0]!.value).toBe("3.333333333333333333333333333");
    expect(read("1.10 * 3")).toEqual([
      { text: "1.10 * 3", value: "3.30", divides: false },
    ]);
  });

  it("rounds a negated number to 28 digits, as Python's `-x` does, and keeps a `+x` as written", () => {
    expect(read("-1.000000000000000000000000000001")[0]!.value).toBe(
      "-1.000000000000000000000000000",
    );
    expect(read("+1.000000000000000000000000000001")[0]!.value).toBe(
      "1.000000000000000000000000000001",
    );
  });

  it("reads expressions in a row, and stops at one it cannot evaluate", () => {
    expect(read("5 / 2 3 / 4 USD")).toEqual([
      { text: "5 / 2", value: "2.5", divides: true },
      { text: "3 / 4", value: "0.75", divides: true },
    ]);
    expect(read("5 / 2 -3 / 4")).toEqual([
      { text: "5 / 2 -3 / 4", value: "1.75", divides: true },
    ]);
    expect(read("1 / 2 5 / 0 3 / 4")).toEqual([
      { text: "1 / 2", value: "0.5", divides: true },
    ]);
    expect(read("5 / 2 -")).toEqual([]);
    expect(read("USD 5 / 2")).toEqual([]);
  });
});

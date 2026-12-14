import type { DirectiveJson, TypedValueJson } from "@rustledger/wasm";
import { favaBudgetErrors } from "@/foundation/rustledger/fava-budgets";

/**
 * w31-routine/449: the budgets Fava 1.31 refuses (`parse_budgets`,
 * `fava/core/budgets.py`) are the ledger's errors, at each budget's line.
 * Every expected message is what Fava 1.31's `FavaLedger.errors` lists for
 * the same text (checked against it on 1,000 random ledgers of budgets, one or
 * two files, with and without a `fiscal-year-end`). The directives are what
 * the engine parses that text into; the live check is
 * `scripts/fava-budget-errors.ts` in `verify:rustledger`.
 */
const account = (value: string): TypedValueJson => ({ type: "account", value });
const string = (value: string): TypedValueJson => ({ type: "string", value });
const date = (value: string): TypedValueJson => ({ type: "date", value });
const bool = (value: boolean): TypedValueJson => ({ type: "bool", value });
const amount = (number: string, currency: string): TypedValueJson => ({
  type: "amount",
  value: { number, currency },
});
/** The engine tags an integer `int`, a tag its types do not list. */
const int = (value: string) => ({ type: "int", value }) as never;

const custom = (
  on: string,
  customType: string,
  values?: TypedValueJson[],
): DirectiveJson => ({
  type: "custom",
  date: on,
  custom_type: customType,
  ...(values === undefined ? {} : { values }),
});
const budget = (on: string, ...values: TypedValueJson[]) =>
  custom(on, "budget", values);
const yearEnd = (value: string) =>
  custom("2026-01-01", "fava-option", [
    string("fiscal-year-end"),
    string(value),
  ]);

const FAVA = "Failed to parse budget entry: ";
const INTERVAL = `${FAVA}Invalid interval for budget entry`;

/** Each line of `lines` paired with its directive, in one `main.bean`. */
function ledger(lines: Array<[string, DirectiveJson?]>) {
  return {
    files: { "main.bean": `${lines.map(([text]) => text).join("\n")}\n` },
    directives: lines.flatMap(([, directive]) =>
      directive === undefined ? [] : [directive],
    ),
  };
}

const errorsOf = (
  { files, directives }: ReturnType<typeof ledger>,
  entryPoint = "main.bean",
) =>
  favaBudgetErrors(directives, files, entryPoint).map((error) => [
    `${error.file}:${error.line}`,
    error.message,
    error.code,
    error.severity,
  ]);

const HEAD: Array<[string, DirectiveJson?]> = [
  ['option "operating_currency" "USD"'],
  ["2026-01-01 open Expenses:Food USD"],
  ["2026-01-01 open Expenses:Fun"],
];

describe("budgets Fava 1.31 cannot read (w31-routine/449)", () => {
  it("lists Fava's error at each budget of the issue's repro", () => {
    const repro = ledger([
      ...HEAD,
      [
        '2026-01-01 custom "budget" Expenses:Food "biweekly" 100.00 USD',
        budget(
          "2026-01-01",
          account("Expenses:Food"),
          string("biweekly"),
          amount("100.00", "USD"),
        ),
      ],
      [
        '2026-01-01 custom "budget" Expenses:Fun "monthly" 50',
        budget(
          "2026-01-01",
          account("Expenses:Fun"),
          string("monthly"),
          int("50"),
        ),
      ],
      [
        '2026-01-01 custom "budget" Expenses:Fun "monthly"',
        budget("2026-01-01", account("Expenses:Fun"), string("monthly")),
      ],
      [
        '2026-01-01 custom "budget" Expenses:Fun "fiscal_year" 600.00 USD',
        budget(
          "2026-01-01",
          account("Expenses:Fun"),
          string("fiscal_year"),
          amount("600.00", "USD"),
        ),
      ],
      [
        '2026-01-01 custom "budget" Expenses:Fun "monthly" 50.00 USD "extra"',
        budget(
          "2026-01-01",
          account("Expenses:Fun"),
          string("monthly"),
          amount("50.00", "USD"),
          string("extra"),
        ),
      ],
      [
        '2026-01-01 custom "budget" Expenses:Fun 50.00 USD "monthly"',
        budget(
          "2026-01-01",
          account("Expenses:Fun"),
          amount("50.00", "USD"),
          string("monthly"),
        ),
      ],
    ]);
    expect(errorsOf(repro)).toEqual([
      ["main.bean:4", INTERVAL, "FAVA_BUDGET", "error"],
      [
        "main.bean:5",
        `${FAVA}Expected \`array\`, got \`decimal\` - at \`$[2]\``,
        "FAVA_BUDGET",
        "error",
      ],
      [
        "main.bean:6",
        `${FAVA}Expected \`array\` of length 3, got 2`,
        "FAVA_BUDGET",
        "error",
      ],
      ["main.bean:7", INTERVAL, "FAVA_BUDGET", "error"],
      [
        "main.bean:8",
        `${FAVA}Expected \`array\` of length 3, got 4`,
        "FAVA_BUDGET",
        "error",
      ],
      [
        "main.bean:9",
        `${FAVA}Expected \`str\`, got \`array\` - at \`$[1]\``,
        "FAVA_BUDGET",
        "error",
      ],
    ]);
  });

  it.each([
    ["monthly"],
    ["Monthly"],
    ["month"],
    ["WEEKLY"],
    ["daily"],
    ["quarter"],
    ["Yearly"],
  ])("reads the interval %s, in any case", (interval) => {
    const control = ledger([
      ...HEAD,
      [
        `2026-01-01 custom "budget" Expenses:Food "${interval}" 300.00 USD`,
        budget(
          "2026-01-01",
          account("Expenses:Food"),
          string(interval),
          amount("300.00", "USD"),
        ),
      ],
    ]);
    expect(errorsOf(control)).toEqual([]);
  });

  it("reads a quoted account first, as Fava keys a budget by any string", () => {
    const quoted = ledger([
      ...HEAD,
      [
        '2026-01-01 custom "budget" "Food" "monthly" 5.00 USD',
        budget(
          "2026-01-01",
          string("Food"),
          string("monthly"),
          amount("5.00", "USD"),
        ),
      ],
    ]);
    expect(errorsOf(quoted)).toEqual([]);
  });

  it.each([
    [
      "a date first",
      '2026-01-01 custom "budget" 2026-01-01 "monthly" 5.00 USD',
      [date("2026-01-01"), string("monthly"), amount("5.00", "USD")],
      "Expected `str`, got `date` - at `$[0]`",
    ],
    [
      "a number first",
      '2026-01-01 custom "budget" 12 "monthly" 5.00 USD',
      [int("12"), string("monthly"), amount("5.00", "USD")],
      "Expected `str`, got `decimal` - at `$[0]`",
    ],
    [
      "a bool for the amount",
      '2026-01-01 custom "budget" Expenses:Fun "monthly" TRUE',
      [account("Expenses:Fun"), string("monthly"), bool(true)],
      "Expected `array`, got `bool` - at `$[2]`",
    ],
    [
      "a date for the interval",
      '2026-01-01 custom "budget" Expenses:Fun 2026-01-01 5.00 USD',
      [account("Expenses:Fun"), date("2026-01-01"), amount("5.00", "USD")],
      "Expected `str`, got `date` - at `$[1]`",
    ],
    [
      "an account for the interval",
      '2026-01-01 custom "budget" Expenses:Fun Expenses:Fun 5.00 USD',
      [account("Expenses:Fun"), account("Expenses:Fun"), amount("5.00", "USD")],
      "Invalid interval for budget entry",
    ],
    [
      "an empty interval",
      '2026-01-01 custom "budget" Expenses:Fun "" 5.00 USD',
      [account("Expenses:Fun"), string(""), amount("5.00", "USD")],
      "Invalid interval for budget entry",
    ],
    [
      "one value",
      '2026-01-01 custom "budget" Expenses:Fun',
      [account("Expenses:Fun")],
      "Expected `array` of length 3, got 1",
    ],
  ])("refuses %s in Fava's words", (_, text, values, reason) => {
    const refused = ledger([...HEAD, [text, budget("2026-01-01", ...values)]]);
    expect(errorsOf(refused)).toEqual([
      ["main.bean:4", `${FAVA}${reason}`, "FAVA_BUDGET", "error"],
    ]);
  });

  it("refuses a budget with no value as the empty tuple", () => {
    const empty = ledger([
      ...HEAD,
      ['2026-01-01 custom "budget"', custom("2026-01-01", "budget")],
    ]);
    expect(errorsOf(empty)).toEqual([
      [
        "main.bean:4",
        `${FAVA}Expected \`array\` of length 3, got 0`,
        "FAVA_BUDGET",
        "error",
      ],
    ]);
  });

  it("reads only a custom whose type is budget, its escapes read", () => {
    const types = ledger([
      ...HEAD,
      [
        '2026-01-01 custom "Budget" Expenses:Fun "biweekly" 5.00 USD',
        custom("2026-01-01", "Budget", [
          account("Expenses:Fun"),
          string("biweekly"),
          amount("5.00", "USD"),
        ]),
      ],
      [
        String.raw`2026-01-01 custom "bud\get" Expenses:Fun "biweekly" 5.00 USD`,
        budget(
          "2026-01-01",
          account("Expenses:Fun"),
          string("biweekly"),
          amount("5.00", "USD"),
        ),
      ],
    ]);
    expect(errorsOf(types)).toEqual([
      ["main.bean:5", INTERVAL, "FAVA_BUDGET", "error"],
    ]);
  });

  // w31-routine/551: stock Beancount and rustledger need no space adjacent to
  // quoted strings, so `custom"budget"` and tightly spaced values must keep
  // their file and line on `FAVA_BUDGET` errors.
  it('locates FAVA_BUDGET errors on custom"budget" and tightly spaced tokens', () => {
    const tight = ledger([
      ...HEAD,
      [
        '2026-01-01 custom"budget" Expenses:Food "bogus" 100.00 USD',
        budget(
          "2026-01-01",
          account("Expenses:Food"),
          string("bogus"),
          amount("100.00", "USD"),
        ),
      ],
      [
        String.raw`2026-01-01 custom"bud\get"Expenses:Food"bogus"100.00EUR`,
        budget(
          "2026-01-01",
          account("Expenses:Food"),
          string("bogus"),
          amount("100.00", "EUR"),
        ),
      ],
      [
        '2026-01-01 custom "budget" Expenses:Food "monthly" 100.00 USD"extra"\r',
        budget(
          "2026-01-01",
          account("Expenses:Food"),
          string("monthly"),
          amount("100.00", "USD"),
          string("extra"),
        ),
      ],
      [
        '2026-01-01 custom "budget" Expenses:Food "monthly" 100.00 EUR"extra"\r',
        budget(
          "2026-01-01",
          account("Expenses:Food"),
          string("monthly"),
          amount("100.00", "EUR"),
          string("extra"),
        ),
      ],
    ]);
    // Pass the EUR 4-value directive before the USD one to verify VALUE_END
    // distinguishes `USD"extra"` from `EUR"extra"` on the same day.
    const reordered = {
      files: tight.files,
      directives: [
        tight.directives[0]!,
        tight.directives[1]!,
        tight.directives[3]!,
        tight.directives[2]!,
      ],
    };
    expect(errorsOf(reordered)).toEqual([
      ["main.bean:4", INTERVAL, "FAVA_BUDGET", "error"],
      ["main.bean:5", INTERVAL, "FAVA_BUDGET", "error"],
      [
        "main.bean:7",
        `${FAVA}Expected \`array\` of length 3, got 4`,
        "FAVA_BUDGET",
        "error",
      ],
      [
        "main.bean:6",
        `${FAVA}Expected \`array\` of length 3, got 4`,
        "FAVA_BUDGET",
        "error",
      ],
    ]);
  });

  describe("under the ledger's fiscal-year-end", () => {
    const fiscal = (end: string, interval: string) =>
      ledger([
        ...HEAD,
        [
          `2026-01-01 custom "fava-option" "fiscal-year-end" "${end}"`,
          yearEnd(end),
        ],
        [
          `2026-01-01 custom "budget" Expenses:Fun "${interval}" 600.00 USD`,
          budget(
            "2026-01-01",
            account("Expenses:Fun"),
            string(interval),
            amount("600.00", "USD"),
          ),
        ],
      ]);

    it.each([["fiscal_year"], ["fiscal_quarter"], ["FISCAL_YEAR"]])(
      "reads %s on a year that ends 06-30",
      (interval) => {
        expect(errorsOf(fiscal("06-30", interval))).toEqual([]);
      },
    );

    it.each([["fortnightly"], ["biweekly"]])(
      "refuses %s on a year that ends 06-30",
      (interval) => {
        expect(errorsOf(fiscal("06-30", interval))).toEqual([
          ["main.bean:5", INTERVAL, "FAVA_BUDGET", "error"],
        ]);
      },
    );

    it.each([["fiscal_year"], ["fiscal_quarter"]])(
      "refuses %s on a year that ends 12-31",
      (interval) => {
        expect(errorsOf(fiscal("12-31", interval))).toEqual([
          ["main.bean:5", INTERVAL, "FAVA_BUDGET", "error"],
        ]);
      },
    );

    it("refuses fiscal_quarter on a year with no quarters (04-05)", () => {
      expect(errorsOf(fiscal("04-05", "fiscal_year"))).toEqual([]);
      expect(errorsOf(fiscal("04-05", "fiscal_quarter"))).toEqual([
        ["main.bean:5", INTERVAL, "FAVA_BUDGET", "error"],
      ]);
    });

    it("keeps the last year end Fava could read", () => {
      const unreadable =
        '2026-01-02 custom "fava-option" "fiscal-year-end" "06-31"';
      const { files, directives } = fiscal("06-30", "fiscal_year");
      const later = {
        files: { "main.bean": `${files["main.bean"]}${unreadable}\n` },
        directives: [...directives, yearEnd("06-31")],
      };
      expect(errorsOf(later)).toEqual([]);
    });
  });

  it("places each of a day's budgets at its own line, in any stream order", () => {
    // Where a line of the day is refused, the stream keeps the engine's
    // order, file by file, not Beancount's by line.
    const directives = [
      budget("2026-01-03", int("12"), string("quarter"), amount("5.00", "USD")),
      budget(
        "2026-01-03",
        int("12"),
        string("quarter"),
        int("300"),
        date("2026-02-02"),
      ),
      budget(
        "2026-01-03",
        account("Expenses:Fun"),
        string("monthly"),
        amount("5.00", "EUR"),
      ),
      budget(
        "2026-01-03",
        account("Expenses:Fun"),
        string("monthly"),
        amount("5", "USD"),
        string("note"),
      ),
    ];
    const files = {
      "main.bean": [
        'include "other.bean"',
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        '2026/01/03 custom "budget" 12 "quarter" 5.00 USD ; per quarter',
        "",
        '2026-01-03 custom "budget" Expenses:Fun "monthly" 5.00 EUR',
        "",
      ].join("\n"),
      "other.bean": [
        "",
        '2026-01-03 custom "budget" Expenses:Fun "monthly" (2 + 3) USD "note"',
        '2026-01-03 custom "budget" 12 "quarter" 300 2026-02-02',
        "",
      ].join("\n"),
    };
    expect(
      favaBudgetErrors(directives, files, "main.bean").map((error) => [
        `${error.file}:${error.line}`,
        error.message,
      ]),
    ).toEqual([
      [
        "main.bean:11",
        `${FAVA}Expected \`str\`, got \`decimal\` - at \`$[0]\``,
      ],
      ["other.bean:3", `${FAVA}Expected \`array\` of length 3, got 4`],
      ["other.bean:2", `${FAVA}Expected \`array\` of length 3, got 4`],
    ]);
  });

  it("reads nothing where no budget is refused", () => {
    expect(favaBudgetErrors([], { "main.bean": "" }, "main.bean")).toEqual([]);
  });

  // w31-routine/568: date-glued, indented, BOM-prefixed, and syntax-recovered
  // `custom "budget"` entries must retain their file and line on FAVA_BUDGET.
  it.each([
    [
      "date-glued",
      '2026-01-01custom "budget" Expenses:Food "bogus-interval" 100 USD',
    ],
    [
      "date-glued tight",
      '2026-01-01custom"budget"Expenses:Food"bogus-interval"100USD',
    ],
    [
      "indented",
      '  2026-01-01 custom "budget" Expenses:Food "bogus-interval" 100 USD',
    ],
    [
      "indented date-glued",
      '  2026-01-01custom "budget" Expenses:Food "bogus-interval" 100 USD',
    ],
    [
      "recovered after junk",
      'junk 2026-01-01 custom "budget" Expenses:Food "bogus-interval" 100 USD',
    ],
    [
      "recovered after tag",
      '#TODO 2026-01-01 custom "budget" Expenses:Food "bogus-interval" 100 USD',
    ],
    [
      "recovered after option trailer",
      'option "title" "x" 2026-01-01 custom "budget" Expenses:Food "bogus-interval" 100 USD',
    ],
  ])(
    "locates %s budget error to file:line (w31-routine/568)",
    (_label, written) => {
      const entry = budget(
        "2026-01-01",
        account("Expenses:Food"),
        string("bogus-interval"),
        amount("100", "USD"),
      );
      const caseLedger = ledger([...HEAD, [written, entry]]);
      expect(errorsOf(caseLedger)).toEqual([
        ["main.bean:4", INTERVAL, "FAVA_BUDGET", "error"],
      ]);
    },
  );

  it("locates a BOM-prefixed budget error on line 1 (w31-routine/568)", () => {
    const entry = budget(
      "2026-01-01",
      account("Expenses:Food"),
      string("bogus-interval"),
      amount("100", "USD"),
    );
    expect(
      favaBudgetErrors(
        [entry],
        {
          "main.bean":
            '\uFEFF2026-01-01custom "budget" Expenses:Food "bogus-interval" 100 USD\n',
        },
        "main.bean",
      ).map((error) => [`${error.file}:${error.line}`, error.code]),
    ).toEqual([["main.bean:1", "FAVA_BUDGET"]]);
  });
});

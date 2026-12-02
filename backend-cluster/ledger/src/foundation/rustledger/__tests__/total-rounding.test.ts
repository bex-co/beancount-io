import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { totalRoundingErrors } from "../total-rounding";

/**
 * w31/174: stock Beancount 3.2.3 divides a `@@` total price and a `{{…}}`
 * total cost into a per-unit figure at 28 significant digits and weighs units
 * × that, so `3 EUR @@ 100 USD` against `-100 USD` leaves `-1E-26` and
 * bean-check refuses it; rustledger 0.24.0 weighs the total at face value and
 * reads it clean. The booked stream is scripted here (WASM-free) as the
 * engine returns it: a `@@` arrives as its per-unit price, held to 29 digits.
 * Every expected residual and line is what stock's `bean-check` prints for
 * the same text; the same fixtures run through the real engine in
 * `verify:rustledger`.
 */
type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const units = (number: string, currency: string) => ({ number, currency });
const cash = (number: string): Posting => ({
  account: "Assets:Cash",
  units: units(number, "USD"),
});
/** A conversion as the engine books it: `price` is per unit, whatever was written. */
const euro = (number: string, price: string): Posting => ({
  account: "Assets:Euro",
  units: units(number, "EUR"),
  price: units(price, "USD"),
});
const totalCost = (
  number: string,
  perUnit: string,
  total: string,
  date = "2026-09-01",
): Posting => ({
  account: "Assets:Broker",
  units: units(number, "QAV"),
  cost: {
    number: { kind: "per_unit_from_total", per_unit: perUnit, total },
    currency: "USD",
    date,
  },
});
const lot = (number: string, perUnit: string, date: string): Posting => ({
  account: "Assets:Broker",
  units: units(number, "QAV"),
  cost: { number: { kind: "per_unit", value: perUnit }, currency: "USD", date },
});
const txn = (postings: Posting[], date = "2026-09-01"): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  payee: "qa",
  narration: "t",
  tags: [],
  links: [],
  postings,
});

const HEADER = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Assets:Euro EUR",
  "2026-01-01 open Assets:Broker",
  "",
];
/** 100 / 3 as the engine holds it, and as stock does. */
const THIRD_OF_100 = "33.333333333333333333333333333";

/** The rule over `lines` (after three opens) as the ledger's one file. */
const check = (
  directives: DirectiveJson[],
  lines: string[],
  errors: BeancountError[] = [],
) =>
  totalRoundingErrors(
    directives,
    errors,
    { "main.bean": [...HEADER, ...lines, ""].join("\n") },
    "main.bean",
  ).map((error) => [error.file, error.line, error.code, error.message]);

const refused = (line: number, residual: string) => [
  "main.bean",
  line,
  "E3001",
  `Transaction does not balance: residual ${residual} USD`,
];

describe("totalRoundingErrors", () => {
  it("refuses a total price stock's per-unit rounding leaves unbalanced", () => {
    expect(
      check(
        [txn([euro("3", THIRD_OF_100), cash("-100")])],
        [
          '2026-09-01 * "qa" "t"',
          "  Assets:Euro  3 EUR @@ 100 USD",
          "  Assets:Cash  -100 USD",
        ],
      ),
    ).toEqual([refused(5, "-0.00000000000000000000000001")]);
  });

  it("refuses a total cost the same way", () => {
    expect(
      check(
        [txn([totalCost("3", THIRD_OF_100, "100"), cash("-100")])],
        [
          '2026-09-01 * "qa" "t"',
          "  Assets:Broker  3 QAV {{100 USD}}",
          "  Assets:Cash  -100 USD",
        ],
      ),
    ).toEqual([refused(5, "-0.00000000000000000000000001")]);
  });

  it("keeps stock's sign: a negative total price leaves +1E-26", () => {
    expect(
      check(
        [txn([euro("-3", THIRD_OF_100), cash("100")])],
        [
          '2026-09-01 * "qa" "t"',
          "  Assets:Euro  -3 EUR @@ 100 USD",
          "  Assets:Cash  100 USD",
        ],
      ),
    ).toEqual([refused(5, "0.00000000000000000000000001")]);
  });

  it("divides a small total at 28 significant digits, not 28 places", () => {
    // Stock: 30 × 0.03333333333333333333333333333 = 0.9999999999999999999999999999.
    expect(
      check(
        [txn([euro("30", "0.0333333333333333333333333333"), cash("-1")])],
        [
          '2026-09-01 * "qa" "t"',
          "  Assets:Euro  30 EUR @@ 1 USD",
          "  Assets:Cash  -1 USD",
        ],
      ),
    ).toEqual([refused(5, "-0.0000000000000000000000000001")]);
  });

  it("accepts the dust within a tolerance the amounts imply", () => {
    expect(
      check(
        [txn([euro("3", THIRD_OF_100), cash("-100.00")])],
        [
          '2026-09-01 * "qa" "t"',
          "  Assets:Euro  3 EUR @@ 100.00 USD",
          "  Assets:Cash  -100.00 USD",
        ],
      ),
    ).toEqual([]);
  });

  it("accepts a quotient that rounds back to the total", () => {
    // 7 × 142.8571428571428571428571429 = 1000 at 28 digits.
    const seventh = "142.85714285714285714285714286";
    expect(
      check(
        [
          txn([euro("7", seventh), cash("-1000")]),
          txn([totalCost("7", seventh, "1000"), cash("-1000")]),
        ],
        [
          '2026-09-01 * "qa" "t"',
          "  Assets:Euro  7 EUR @@ 1000 USD",
          "  Assets:Cash  -1000 USD",
          "",
          '2026-09-01 * "qa" "t"',
          "  Assets:Broker  7 QAV {{1000 USD}}",
          "  Assets:Cash  -1000 USD",
        ],
      ),
    ).toEqual([]);
  });

  it("accepts it under a ledger's inferred_tolerance_default", () => {
    expect(
      totalRoundingErrors(
        [txn([euro("3", THIRD_OF_100), cash("-100")])],
        [],
        {
          "main.bean": [
            'option "inferred_tolerance_default" "*:0.001"',
            ...HEADER,
            '2026-09-01 * "qa" "t"',
            "  Assets:Euro  3 EUR @@ 100 USD",
            "  Assets:Cash  -100 USD",
            "",
          ].join("\n"),
        },
        "main.bean",
      ),
    ).toEqual([]);
  });

  it("leaves an elided leg alone, which stock interpolates to balance", () => {
    expect(
      check(
        [txn([euro("3", THIRD_OF_100), cash("-100")])],
        [
          '2026-09-01 * "qa" "t"',
          "  Assets:Euro  3 EUR @@ 100 USD",
          "  Assets:Cash",
        ],
      ),
    ).toEqual([]);
  });

  it("leaves a per-unit price that ends within 28 digits to the engine", () => {
    expect(
      check(
        [txn([euro("3", "33.33"), cash("-100")])],
        [
          '2026-09-01 * "qa" "t"',
          "  Assets:Euro  3 EUR @ 33.33 USD",
          "  Assets:Cash  -100 USD",
        ],
      ),
    ).toEqual([]);
  });

  it("adds nothing where the engine already reports the imbalance", () => {
    const engine: BeancountError = {
      message: "Transaction does not balance: residual 1 USD",
      code: "E3001",
      phase: "validate",
      hint: null,
      file: "main.bean",
      line: 5,
      column: 1,
      end_line: null,
      end_column: null,
      severity: "error",
    };
    expect(
      check(
        [txn([euro("3", "33.666666666666666666666666667"), cash("-100")])],
        [
          '2026-09-01 * "qa" "t"',
          "  Assets:Euro  3 EUR @@ 101 USD",
          "  Assets:Cash  -100 USD",
        ],
        [engine],
      ),
    ).toEqual([]);
  });

  it("weighs a sale from a total-cost lot at stock's per-unit figure", () => {
    expect(
      check(
        [
          txn([totalCost("3", THIRD_OF_100, "100.00"), cash("-100.00")]),
          txn(
            [lot("-3", THIRD_OF_100, "2026-09-01"), cash("100")],
            "2026-09-02",
          ),
        ],
        [
          '2026-09-01 * "qa" "buy"',
          "  Assets:Broker  3 QAV {{100.00 USD}}",
          "  Assets:Cash  -100.00 USD",
          "",
          '2026-09-02 * "qa" "sell"',
          "  Assets:Broker  -3 QAV {}",
          "  Assets:Cash  100 USD",
        ],
      ),
    ).toEqual([refused(9, "0.00000000000000000000000001")]);
  });

  it("finds the transaction among others that day by its amounts", () => {
    // The first entry divides exactly; the second is the one stock refuses.
    expect(
      check(
        [
          txn([euro("4", "25"), cash("-100")]),
          txn([euro("3", THIRD_OF_100), cash("-100")]),
        ],
        [
          '2026-09-01 * "qa" "t"',
          "  Assets:Euro  4 EUR @@ 100 USD",
          "  Assets:Cash  -100 USD",
          "",
          '2026-09-01 * "qa" "t"',
          "  ; a comment, then metadata",
          "  ref: 1",
          "  Assets:Euro  3 EUR @@ 100 USD",
          "    leg: 1",
          "  Assets:Cash  -100 USD",
        ],
      ),
    ).toEqual([refused(9, "-0.00000000000000000000000001")]);
  });

  it("reads a total written as an expression", () => {
    expect(
      check(
        [txn([euro("3", THIRD_OF_100), cash("-100")])],
        [
          '2026-09-01 * "qa" "t"',
          "  Assets:Euro  3 EUR @@ (50 + 50) USD",
          "  Assets:Cash  -100 USD",
        ],
      ),
    ).toEqual([refused(5, "-0.00000000000000000000000001")]);
  });

  it("leaves a transaction it cannot find in the source alone", () => {
    expect(check([txn([euro("3", THIRD_OF_100), cash("-100")])], [])).toEqual(
      [],
    );
  });

  it("widens by the per-unit price under infer_tolerance_from_cost", () => {
    // Stock widens USD by min(0.05 × 2, 0.5) = 0.1, not by 0.05 × 21.
    const ledger = (cashLeg: string) =>
      totalRoundingErrors(
        [txn([euro("10.5", "2"), cash(cashLeg)])],
        [],
        {
          "main.bean": [
            'option "infer_tolerance_from_cost" "TRUE"',
            ...HEADER,
            '2026-09-01 * "qa" "t"',
            "  Assets:Euro  10.5 EUR @@ 21 USD",
            `  Assets:Cash  ${cashLeg} USD`,
            "",
          ].join("\n"),
        },
        "main.bean",
      ).map((error) => [error.line, error.message]);
    expect(ledger("-20.7")).toEqual([
      [6, "Transaction does not balance: residual 0.3 USD"],
    ]);
    expect(ledger("-20.95")).toEqual([]);
  });
});

/**
 * w31/229: stock reads a `*` in `inferred_tolerance_default` only as the
 * fallback for a currency the transaction implies no tolerance for and that
 * has no default of its own; rustledger 0.24.0 widens every currency to it.
 * Each expectation is stock `bean-check` 3.2.3's verdict on the same text.
 */
describe("totalRoundingErrors under a `*` tolerance default", () => {
  const spend = (number: string): Posting => ({
    account: "Expenses:Food",
    units: units(number, "USD"),
  });
  /** The rule over one transaction dated 2026-09-01, under `options`. */
  const under = (options: string[], postings: Posting[], lines: string[]) =>
    totalRoundingErrors(
      [txn(postings)],
      [],
      {
        "main.bean": [
          ...options.map(
            (value) => `option "inferred_tolerance_default" "${value}"`,
          ),
          ...HEADER,
          '2026-09-01 * "qa" "t"',
          ...lines,
          "",
        ].join("\n"),
      },
      "main.bean",
    ).map((error) => [error.line, error.code, error.message]);
  const at = (line: number, residual: string) => [
    line,
    "E3001",
    `Transaction does not balance: residual ${residual} USD`,
  ];
  const typo = [spend("25.30"), cash("-25.31")];
  const typoLines = ["  Expenses:Food  25.30 USD", "  Assets:Cash  -25.31 USD"];
  const split = [
    spend("33.333"),
    spend("33.333"),
    spend("33.333"),
    cash("-100"),
  ];
  const splitLines = [
    "  Expenses:Food  33.333 USD",
    "  Expenses:Food  33.333 USD",
    "  Expenses:Food  33.333 USD",
    "  Assets:Cash  -100 USD",
  ];

  it("refuses a one-cent typo `*:0.01` would widen past what 25.30 implies", () => {
    expect(under(["*:0.01"], typo, typoLines)).toEqual([at(6, "-0.01")]);
  });

  it("refuses a split the hosted `*:0.001` would widen past what 33.333 implies", () => {
    expect(under(["*:0.001"], split, splitLines)).toEqual([at(6, "-0.001")]);
  });

  it("refuses a whole-number leg against one that implies less than `*`", () => {
    expect(
      under(
        ["*:0.001"],
        [spend("42"), cash("-42.0008")],
        ["  Expenses:Food  42 USD", "  Assets:Cash  -42.0008 USD"],
      ),
    ).toEqual([at(6, "-0.0008")]);
  });

  it("leaves both clean under a default of the currency's own, a floor", () => {
    expect(under(["USD:0.01"], typo, typoLines)).toEqual([]);
    expect(under(["USD:0.001"], split, splitLines)).toEqual([]);
  });

  it("keeps `*` for a currency the transaction implies nothing for", () => {
    // 12 × 33.3333 = 399.9996: USD is written only in whole numbers (w31/175).
    expect(
      under(
        ["*:0.001"],
        [
          {
            account: "Assets:Broker",
            units: units("12", "QAS"),
            price: units("33.3333", "USD"),
          },
          cash("-400"),
        ],
        ["  Assets:Broker  12 QAS @ 33.3333 USD", "  Assets:Cash  -400 USD"],
      ),
    ).toEqual([]);
    // 10 × 1.0005 = 10.005: off by less than `*`, which the engine applies
    // too, so a residual past it is the engine's own error.
    expect(
      under(
        ["*:0.01"],
        [euro("10", "1.0005"), cash("-10")],
        ["  Assets:Euro  10 EUR @ 1.0005 USD", "  Assets:Cash  -10 USD"],
      ),
    ).toEqual([]);
  });

  it("does not let `*` widen past a smaller default of the currency's own", () => {
    expect(
      under(
        ["USD:0.001", "*:0.01"],
        [euro("10", "1.0005"), cash("-10")],
        ["  Assets:Euro  10 EUR @ 1.0005 USD", "  Assets:Cash  -10 USD"],
      ),
    ).toEqual([at(7, "0.005")]);
  });

  it("accepts a residual within what the transaction implies", () => {
    expect(
      under(
        ["*:0.01"],
        [spend("25.30"), cash("-25.305")],
        ["  Expenses:Food  25.30 USD", "  Assets:Cash  -25.305 USD"],
      ),
    ).toEqual([]);
  });

  it("leaves an elided leg alone, which stock interpolates to balance", () => {
    expect(
      under(["*:0.01"], typo, ["  Expenses:Food  25.30 USD", "  Assets:Cash"]),
    ).toEqual([]);
  });

  it("leaves a ledger with no `*` default, or a zero one, to the engine", () => {
    expect(under([], typo, typoLines)).toEqual([]);
    expect(under(["*:0"], typo, typoLines)).toEqual([]);
  });

  it("adds nothing where the engine already reports the imbalance", () => {
    const engine: BeancountError = {
      message: "Transaction does not balance: residual -0.02 USD",
      code: "E3001",
      phase: "validate",
      hint: null,
      file: "main.bean",
      line: 6,
      column: 1,
      end_line: null,
      end_column: null,
      severity: "error",
    };
    expect(
      totalRoundingErrors(
        [txn([spend("25.30"), cash("-25.32")])],
        [engine],
        {
          "main.bean": [
            'option "inferred_tolerance_default" "*:0.01"',
            ...HEADER,
            '2026-09-01 * "qa" "t"',
            "  Expenses:Food  25.30 USD",
            "  Assets:Cash  -25.32 USD",
            "",
          ].join("\n"),
        },
        "main.bean",
      ),
    ).toEqual([]);
  });
});

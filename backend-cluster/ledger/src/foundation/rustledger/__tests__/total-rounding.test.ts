import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { totalRoundingErrors } from "../total-rounding";

/** The errors the rule adds; {@link totalRoundingErrors} also names those it withdraws. */
const added = (...args: Parameters<typeof totalRoundingErrors>) =>
  totalRoundingErrors(...args).errors;

/**
 * w31-routine/174: stock Beancount 3.2.3 divides a `@@` total price and a `{{…}}`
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

const OPTION = 'option "infer_tolerance_from_cost" "TRUE"';
const OPENS = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Broker",
  "",
];

/** The rule over `lines` (after three opens) as the ledger's one file. */
const check = (
  directives: DirectiveJson[],
  lines: string[],
  errors: BeancountError[] = [],
) =>
  added(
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
      added(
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
      added(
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
 * w31-routine/334: the parse books a lot bought with a total at stock's 28-digit
 * figure, so the engine weighs units × that figure whole, where stock rounds
 * each product to 28 digits. Each expectation is stock `bean-check` 3.2.3's
 * verdict on the same text, its `{{…}}` the per-unit figure the engine reads.
 */
describe("totalRoundingErrors and a lot booked at stock's figure", () => {
  /** 7 / 13, as stock books it. */
  const SEVENTH = "0.5384615384615384615384615385";
  const engineSays = (residual: string): BeancountError => ({
    message: `Transaction does not balance: residual ${residual} USD`,
    code: "E3001",
    phase: "validate",
    hint: null,
    file: "main.bean",
    line: 5,
    column: 1,
    end_line: null,
    end_column: null,
    severity: "error",
  });
  const rule = (
    posting: Posting,
    written: string,
    cashLeg: string,
    error: BeancountError,
  ) =>
    totalRoundingErrors(
      [txn([posting, cash(cashLeg)])],
      [error],
      {
        "main.bean": [
          ...HEADER,
          '2026-09-01 * "qa" "t"',
          `  Assets:Broker  ${written}`,
          `  Assets:Cash  ${cashLeg} USD`,
          "",
        ].join("\n"),
      },
      "main.bean",
    );

  it("withdraws the engine's imbalance where stock's rounded product balances", () => {
    // 13 × 7/13 is 7.0000000000000000000000000005 whole, 7 to 28 digits.
    const error = engineSays("5E-28");
    const result = rule(
      lot("13", SEVENTH, "2026-09-01"),
      "13 QAV {{7 USD}}",
      "-7",
      error,
    );
    expect(result.errors).toEqual([]);
    expect([...result.withdrawn]).toEqual([error]);
  });

  it("reports stock's residual in place of the engine's spelling of it", () => {
    const error = engineSays("-1E-26");
    const result = rule(
      lot("3", "33.33333333333333333333333333", "2026-09-01"),
      "3 QAV {{100 USD}}",
      "-100",
      error,
    );
    expect([...result.withdrawn]).toEqual([error]);
    expect(result.errors.map((found) => [found.line, found.message])).toEqual([
      [
        5,
        "Transaction does not balance: residual -0.00000000000000000000000001 USD",
      ],
    ]);
  });
});

/**
 * w31-routine/229: stock reads a `*` in `inferred_tolerance_default` only as the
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
    added(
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
    // 12 × 33.3333 = 399.9996: USD is written only in whole numbers (w31-routine/175).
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
      added(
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

/**
 * w31-routine/230: under `infer_tolerance_from_cost` stock widens a cost's currency by
 * units' half-unit × the per-unit cost, capped at 0.5 per posting
 * (`MAXIMUM_TOLERANCE`), and sums the legs; rustledger 0.24.0 does not cap a
 * cost, so `0.05 × 101 = 5.05` covered a residual of -0.6. Each expectation
 * is stock `bean-check` 3.2.3's verdict on the same text.
 */
describe("totalRoundingErrors caps a cost's share under infer_tolerance_from_cost", () => {
  /** `10.7 QAX` as the engine books it, at `cost`, with an optional price. */
  const qax = (
    cost: NonNullable<Posting["cost"]>["number"],
    price?: string,
    number = "10.7",
  ): Posting => ({
    account: "Assets:Broker",
    units: units(number, "QAX"),
    cost: { number: cost, currency: "USD", date: "2026-02-02" },
    ...(price === undefined ? {} : { price: units(price, "USD") }),
  });
  const at101 = { kind: "per_unit", value: "101" } as const;
  /** The rule over the ledger's one transaction, under `options`. */
  const ledger = (
    postings: Posting[],
    lines: string[],
    options: string[] = [OPTION],
  ) =>
    added(
      [txn(postings, "2026-02-02")],
      [],
      {
        "main.bean": [
          ...options,
          ...OPENS,
          '2026-02-02 * "t0" "cost"',
          ...lines,
          "",
        ].join("\n"),
      },
      "main.bean",
    ).map((error) => [error.line, error.code, error.message]);
  const refusedAt = (line: number, residual: string) => [
    line,
    "E3001",
    `Transaction does not balance: residual ${residual} USD`,
  ];
  const CASH = "  Assets:Cash  -1081.3 USD";

  it("refuses a per-unit cost whose 5.05 share stock caps at 0.5", () => {
    expect(
      ledger(
        [qax(at101), cash("-1081.3")],
        ["  Assets:Broker  10.7 QAX {101 USD}", CASH],
      ),
    ).toEqual([refusedAt(5, "-0.6")]);
  });

  it("refuses a total cost the same way", () => {
    expect(
      ledger(
        [
          qax({
            kind: "per_unit_from_total",
            per_unit: "101",
            total: "1080.7",
          }),
          cash("-1081.3"),
        ],
        ["  Assets:Broker  10.7 QAX {{1080.7 USD}}", CASH],
      ),
    ).toEqual([refusedAt(5, "-0.6")]);
  });

  it("still refuses the priced form", () => {
    expect(
      ledger(
        [euro("10.7", "101"), cash("-1081.3")],
        ["  Assets:Euro  10.7 EUR @ 101 USD", CASH],
      ),
    ).toEqual([refusedAt(5, "-0.6")]);
  });

  it("sums a capped cost and a capped price: 0.5 + 0.5 covers -0.6", () => {
    expect(
      ledger(
        [qax(at101, "110"), cash("-1081.3")],
        ["  Assets:Broker  10.7 QAX {101 USD} @ 110 USD", CASH],
      ),
    ).toEqual([]);
  });

  it("sums two capped legs, and refuses past their 1.0", () => {
    const two = (cashLeg: string) =>
      ledger(
        [qax(at101), qax(at101), cash(cashLeg)],
        [
          "  Assets:Broker  10.7 QAX {101 USD}",
          "  Assets:Broker  10.7 QAX {101 USD}",
          `  Assets:Cash  ${cashLeg} USD`,
        ],
      );
    expect(two("-2162.0")).toEqual([]);
    expect(two("-2162.5")).toEqual([refusedAt(5, "-1.1")]);
  });

  it("refuses a sale at cost the cap leaves unbalanced", () => {
    expect(
      added(
        [
          txn([qax(at101), cash("-1080.7")], "2026-02-02"),
          txn([qax(at101, undefined, "-2.5"), cash("253.1")], "2026-02-03"),
        ],
        [],
        {
          "main.bean": [
            OPTION,
            ...OPENS,
            '2026-02-02 * "t0" "cost"',
            "  Assets:Broker  10.7 QAX {101 USD}",
            "  Assets:Cash  -1080.7 USD",
            "",
            '2026-02-03 * "t1" "sell"',
            "  Assets:Broker  -2.5 QAX {}",
            "  Assets:Cash  253.1 USD",
            "",
          ].join("\n"),
        },
        "main.bean",
      ).map((error) => [error.line, error.code, error.message]),
    ).toEqual([refusedAt(9, "0.6")]);
  });

  it("accepts a residual within the cap", () => {
    expect(
      ledger(
        [qax(at101), cash("-1081.1")],
        ["  Assets:Broker  10.7 QAX {101 USD}", "  Assets:Cash  -1081.1 USD"],
      ),
    ).toEqual([]);
  });

  it("leaves an elided leg, and a ledger without the option, alone", () => {
    expect(
      ledger(
        [qax(at101), cash("-1080.7")],
        ["  Assets:Broker  10.7 QAX {101 USD}", "  Assets:Cash"],
      ),
    ).toEqual([]);
    // Without the option the engine implies no cost share and reports the
    // -0.6 itself.
    expect(
      ledger(
        [qax(at101), cash("-1081.3")],
        ["  Assets:Broker  10.7 QAX {101 USD}", CASH],
        [],
      ),
    ).toEqual([]);
  });
});

/**
 * w31-routine/231: stock books a sale that takes a whole lot at the lot's units
 * (`min(abs(lot), abs(units))` returns the lot on a tie), and
 * `infer_tolerances` reads that exponent; rustledger 0.24.0 keeps the written
 * units. Each expectation is stock `bean-check` 3.2.3's verdict on the same
 * text: `added` is what the rule reports, `withdrawn` the lines of the
 * engine's own imbalances it takes back.
 */
describe("totalRoundingErrors books a sale that takes a whole lot at the lot's units", () => {
  const FIFO = 'option "booking_method" "FIFO"';
  /** `QAY` as the engine books it, from the lot bought on `date` at `cost`. */
  const qay = (
    number: string,
    {
      date = "2026-01-02",
      cost = "465",
      price = undefined as string | undefined,
    } = {},
  ): Posting => ({
    account: "Assets:Broker",
    units: units(number, "QAY"),
    cost: { number: { kind: "per_unit", value: cost }, currency: "USD", date },
    ...(price === undefined ? {} : { price: units(price, "USD") }),
  });
  /** An entry's date, the postings the engine booked, and its written lines. */
  type Entry = [date: string, postings: Posting[], lines: string[]];
  /** A purchase of `number` QAY at `cost` on `date`, paid `paid`. */
  const buy = (
    number: string,
    date = "2026-01-02",
    cost = "465",
    paid = "-2790",
  ): Entry => [
    date,
    [qay(number, { date, cost }), cash(paid)],
    [
      `  Assets:Broker  ${number} QAY {${cost} USD}`,
      `  Assets:Cash  ${paid} USD`,
    ],
  ];
  /**
   * A sale written `written` against `cashLeg`, which the engine booked as
   * `-units` of the first lot, or as the postings `booked`.
   */
  const sell = (
    booked: string | Posting[],
    written: string,
    cashLeg: string,
    date = "2026-01-09",
  ): Entry => [
    date,
    [...(typeof booked === "string" ? [qay(booked)] : booked), cash(cashLeg)],
    [`  Assets:Broker  ${written}`, `  Assets:Cash  ${cashLeg} USD`],
  ];
  /** An error the engine reports on `line`. */
  const engineError = (
    line: number,
    code: string,
    message: string,
  ): BeancountError => ({
    message,
    code,
    phase: "validate",
    hint: null,
    file: "main.bean",
    line,
    column: 1,
    end_line: null,
    end_column: null,
    severity: "error",
  });
  const imbalance = (line: number, residual: string) =>
    engineError(
      line,
      "E3001",
      `Transaction does not balance: residual ${residual} USD`,
    );
  /** The rule over `entries` after `head`, each a block, given `errors`. */
  const ledger = (
    entries: Entry[],
    errors: BeancountError[] = [],
    head = [OPTION, ...OPENS],
    before: DirectiveJson[] = [],
  ) => {
    const text = [...head];
    for (const [date, , lines] of entries) {
      text.push(`${date} * "qa" "t"`, ...lines, "");
    }
    const result = totalRoundingErrors(
      [...before, ...entries.map(([date, postings]) => txn(postings, date))],
      errors,
      { "main.bean": text.join("\n") },
      "main.bean",
    );
    return {
      added: result.errors.map((error) => [error.line, error.message]),
      withdrawn: errors
        .filter((error) => result.withdrawn.has(error))
        .map((error) => error.line),
    };
  };
  const off = (line: number, residual: string) => [
    line,
    `Transaction does not balance: residual ${residual} USD`,
  ];

  it("withdraws the engine's imbalance on -6 QAY {} from a 6.0 lot, booked -6.0", () => {
    expect(
      ledger(
        [buy("6.0"), sell("-6", "-6 QAY {}", "2789.6")],
        [imbalance(9, "-0.4")],
      ),
    ).toEqual({ added: [], withdrawn: [9] });
  });

  it("withdraws it at a cost and a price, 0.5 + 0.5", () => {
    expect(
      ledger(
        [
          buy("6.0"),
          sell(
            [qay("-6", { price: "240.31" })],
            "-6 QAY {465 USD} @ 240.31 USD",
            "2789.5",
          ),
        ],
        [imbalance(9, "-0.5")],
      ),
    ).toEqual({ added: [], withdrawn: [9] });
  });

  it("refuses -6.0 QAY {} from a 6 lot, booked -6, and accepts it balanced", () => {
    expect(ledger([buy("6"), sell("-6.0", "-6.0 QAY {}", "2789.6")])).toEqual({
      added: [off(9, "-0.4")],
      withdrawn: [],
    });
    expect(ledger([buy("6"), sell("-6.0", "-6.0 QAY {}", "2790.0")])).toEqual({
      added: [],
      withdrawn: [],
    });
  });

  it("keeps a partial sale's written units", () => {
    // Stock refuses -3 from either lot by its own decimals, as the engine does.
    expect(
      ledger(
        [buy("6.0"), sell("-3", "-3 QAY {}", "1394.6")],
        [imbalance(9, "-0.4")],
      ),
    ).toEqual({ added: [], withdrawn: [] });
    expect(ledger([buy("6"), sell("-3.0", "-3.0 QAY {}", "1394.6")])).toEqual({
      added: [],
      withdrawn: [],
    });
  });

  it("follows a lot as it is sold down, across entries and within one", () => {
    // 6.0 - 2 holds 4.0, so -4 takes it whole at -4.0.
    expect(
      ledger(
        [
          buy("6.0"),
          sell("-2", "-2 QAY {}", "930", "2026-01-05"),
          sell("-4", "-4 QAY {}", "1859.6"),
        ],
        [imbalance(13, "-0.4")],
      ),
    ).toEqual({ added: [], withdrawn: [13] });
    // The second -3 of one entry takes the 3.0 the first leaves.
    expect(
      ledger(
        [
          buy("6.0"),
          [
            "2026-01-09",
            [qay("-3"), qay("-3"), cash("2789.6")],
            [
              "  Assets:Broker  -3 QAY {}",
              "  Assets:Broker  -3 QAY {}",
              "  Assets:Cash  2789.6 USD",
            ],
          ],
        ],
        [imbalance(9, "-0.4")],
      ),
    ).toEqual({ added: [], withdrawn: [9] });
  });

  it("weighs a sale the engine splits across lots", () => {
    const head = [OPTION, FIFO, ...OPENS];
    // FIFO takes the 1.500 lot, then the whole 2 lot, which stock books -2
    // where the engine books -2.000: 0.2325 covers less than -0.3.
    expect(
      ledger(
        [
          buy("1.500", "2026-01-02", "465", "-697.500"),
          buy("2", "2026-01-03", "465", "-930"),
          sell(
            [qay("-1.500"), qay("-2.000", { date: "2026-01-03" })],
            "-3.50 QAY {}",
            "1627.2",
          ),
        ],
        [],
        head,
      ),
    ).toEqual({ added: [off(14, "-0.3")], withdrawn: [] });
    // The whole 1.5 lot is booked -1.5, not -1.50: 0.004 + 0.04 covers 0.02.
    expect(
      ledger(
        [
          buy("2.00", "2026-01-02", "0.8", "-1.600"),
          buy("1.5", "2026-01-03", "0.8", "-1.20"),
          sell(
            [
              qay("-2.00", { cost: "0.8" }),
              qay("-1.50", { date: "2026-01-03", cost: "0.8" }),
            ],
            "-3.5 QAY {}",
            "2.820",
          ),
        ],
        [imbalance(14, "0.020")],
        head,
      ),
    ).toEqual({ added: [], withdrawn: [14] });
    // Found, a split sale is capped too (w31-routine/230): -1.0 widens by 0.5, not 5.05.
    expect(
      ledger(
        [
          buy("3", "2026-01-02", "101", "-303"),
          buy("4.0", "2026-01-03", "101", "-404.0"),
          sell(
            [
              qay("-3", { cost: "101" }),
              qay("-1.0", { date: "2026-01-03", cost: "101" }),
            ],
            "-4.0 QAY {101 USD}",
            "404.900",
          ),
        ],
        [],
        head,
      ),
    ).toEqual({ added: [off(14, "0.9")], withdrawn: [] });
  });

  it("reads the booked units for their own currency, without the option", () => {
    // `-6.00 QAY {}` from a `6` lot books `-6`, so QAY takes 1.004's 0.0005,
    // not the 0.005 the written `-6.00` implies.
    const other = (number: string): Posting => ({
      account: "Assets:Other",
      units: units(number, "QAY"),
    });
    expect(
      ledger(
        [
          buy("6"),
          [
            "2026-01-09",
            [qay("-6.00"), cash("2790"), other("1.004"), other("-1")],
            [
              "  Assets:Broker  -6.00 QAY {}",
              "  Assets:Cash  2790 USD",
              "  Assets:Other  1.004 QAY",
              "  Assets:Other  -1 QAY",
            ],
          ],
        ],
        [],
        [...OPENS.slice(0, 2), "2026-01-01 open Assets:Other", ""],
      ),
    ).toEqual({
      added: [[9, "Transaction does not balance: residual 0.004 QAY"]],
      withdrawn: [],
    });
  });

  it("keeps an imbalance the written units do not explain", () => {
    // Balanced on any units, so whatever the engine saw, it was not this.
    expect(
      ledger(
        [buy("6.0"), sell("-6", "-6 QAY {}", "2790")],
        [imbalance(9, "-0.4")],
      ),
    ).toEqual({ added: [], withdrawn: [] });
  });

  it("reduces no lot in an account booked NONE, nor in a refused entry", () => {
    const none: DirectiveJson = {
      type: "open",
      date: "2026-01-01",
      account: "Assets:Broker",
      currencies: [],
      booking: "NONE",
    };
    // NONE books the sale as written, -6, and stock refuses it as the engine does.
    expect(
      ledger(
        [buy("6.0"), sell("-6", "-6 QAY {465 USD}", "2789.6")],
        [imbalance(9, "-0.4")],
        [
          OPTION,
          "2026-01-01 open Assets:Cash",
          '2026-01-01 open Assets:Broker "NONE"',
          "",
        ],
        [none],
      ),
    ).toEqual({ added: [], withdrawn: [] });
    // Stock books none of a refused entry, here an ambiguous STRICT match,
    // whatever the engine's stream keeps of it (w21/678): were it booked
    // against the 6.0 lot, the whole sale after it would not take a lot.
    const book = engineError(
      13,
      "BOOK",
      'Ambiguous lot match for QAY: 2 lots match in Assets:Broker (2026-01-05, "t")',
    );
    expect(
      ledger(
        [
          buy("6.0"),
          buy("2", "2026-01-03", "465", "-930"),
          sell("-2", "-2 QAY {465 USD}", "930", "2026-01-05"),
          sell("-6", "-6 QAY {465 USD, 2026-01-02}", "2789.6"),
        ],
        [book, imbalance(17, "-0.4")],
      ),
    ).toEqual({ added: [], withdrawn: [17] });
  });
});

/**
 * w31-routine/232: stock fills an elided leg before it books, rounding it to the
 * tolerance of the lines as written, then validates on the units it books,
 * the filled leg left out. Under the option, after `2 QAY {101 USD}`,
 * `-2.00 QAY {} @ 240.31 USD` against `480.62 USD` fills the gains `-279 USD`
 * (the price widens USD to 0.5), books the sale `-2`, and refuses the `-0.38`
 * left over at 0.005; the engine fills `-278.62` and reads it clean. Each
 * expectation is stock `bean-check` 3.2.3's verdict on the same text.
 */
describe("totalRoundingErrors fills an elided leg beside a sale as stock does", () => {
  const OPENED = [
    OPTION,
    "2026-01-01 open Assets:Cash",
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Income:Gains",
    "",
  ];
  /** `QAY` as the engine books it. */
  const qay = (
    number: string,
    {
      date = "2026-01-02",
      cost = "101",
      price = undefined as string | undefined,
    } = {},
  ): Posting => ({
    account: "Assets:Broker",
    units: units(number, "QAY"),
    cost: { number: { kind: "per_unit", value: cost }, currency: "USD", date },
    ...(price === undefined ? {} : { price: units(price, "USD") }),
  });
  const gains = (number: string): Posting => ({
    account: "Income:Gains",
    units: units(number, "USD"),
  });
  type Entry = [date: string, postings: Posting[], lines: string[]];
  const buy = (
    number: string,
    date = "2026-01-02",
    cost = "101",
    paid = "-202",
  ): Entry => [
    date,
    [qay(number, { date, cost }), cash(paid)],
    [
      `  Assets:Broker  ${number} QAY {${cost} USD}`,
      `  Assets:Cash  ${paid} USD`,
    ],
  ];
  /**
   * A sale written `written` at `@ 240.31 USD` against `480.62 USD` and an
   * elided gains leg, booked `booked` and the gains `filled` by the engine.
   */
  const sell = (booked: string, written: string, filled: string): Entry => [
    "2026-01-09",
    [qay(booked, { price: "240.31" }), cash("480.62"), gains(filled)],
    [
      `  Assets:Broker  ${written} @ 240.31 USD`,
      "  Assets:Cash  480.62 USD",
      "  Income:Gains",
    ],
  ];
  const imbalance = (line: number, residual: string): BeancountError => ({
    message: `Transaction does not balance: residual ${residual} USD`,
    code: "E3001",
    phase: "validate",
    hint: null,
    file: "main.bean",
    line,
    column: 1,
    end_line: null,
    end_column: null,
    severity: "error",
  });
  /** The rule over `entries` after `head`, given `errors`. */
  const ledger = (
    entries: Entry[],
    errors: BeancountError[] = [],
    head = OPENED,
  ) => {
    const text = [...head];
    for (const [date, , lines] of entries) {
      text.push(`${date} * "qa" "t"`, ...lines, "");
    }
    const directives = entries.map(([date, postings]) => txn(postings, date));
    const result = totalRoundingErrors(
      directives,
      errors,
      { "main.bean": text.join("\n") },
      "main.bean",
    );
    return {
      added: result.errors.map((error) => [error.line, error.message]),
      withdrawn: errors
        .filter((error) => result.withdrawn.has(error))
        .map((error) => error.line),
      /** Each elided leg's number as stock fills it, where the engine's differs. */
      filled: directives.flatMap((directive) =>
        [...(result.booked.get(directive) ?? [])]
          .filter(([index]) => {
            const posting = (directive as Transaction).postings[index]!;
            return posting.cost === undefined;
          })
          .map(([, { number }]) => number),
      ),
    };
  };
  type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
  const off = (line: number, residual: string) => [
    line,
    `Transaction does not balance: residual ${residual} USD`,
  ];

  it("refuses -2.00 QAY {} from a 2 lot, the leg filled -279", () => {
    expect(
      ledger([buy("2"), sell("-2.00", "-2.00 QAY {}", "-278.62")]),
    ).toEqual({ added: [off(10, "-0.38")], withdrawn: [], filled: ["-279"] });
  });

  it("refuses it at the lot's cost, where the engine already filled -279", () => {
    // `interpolation-rounding.ts` writes stock's -279 in for an explicit cost.
    expect(
      ledger([buy("2"), sell("-2.00", "-2.00 QAY {101 USD}", "-279")]),
    ).toEqual({ added: [off(10, "-0.38")], withdrawn: [], filled: [] });
  });

  it("accepts it from a 2.00 lot, and -2 QAY {} from a 2 lot, unchanged", () => {
    // Booked -2.00, the sale widens USD by 0.5 + 0.5 and covers -0.38.
    expect(
      ledger([buy("2.00"), sell("-2.00", "-2.00 QAY {}", "-278.62")]),
    ).toEqual({ added: [], withdrawn: [], filled: [] });
    // Written -2, the leg is filled to the cent, -278.62, as the engine does.
    expect(ledger([buy("2"), sell("-2", "-2 QAY {}", "-278.62")])).toEqual({
      added: [],
      withdrawn: [],
      filled: [],
    });
  });

  it("rounds the leg to the smallest tolerance under use_precise_interpolation", () => {
    // 0.005 from the cash leg, not the price's 0.5: -278.62, balanced.
    expect(
      ledger(
        [buy("2"), sell("-2.00", "-2.00 QAY {}", "-278.62")],
        [],
        [
          OPENED[0]!,
          'option "use_precise_interpolation" "TRUE"',
          ...OPENED.slice(1),
        ],
      ),
    ).toEqual({ added: [], withdrawn: [], filled: [] });
  });

  it("refuses a FIFO sale split across lots, each leg booked at its own units", () => {
    // Written -11.5 widens USD to 0.5, so the leg is filled -2526; booked
    // -6.000 and -5.500 imply 0.26, short of the 0.315 left.
    const lots = [
      buy("6.000", "2026-01-02", "33", "-198.000"),
      buy("6.00", "2026-01-03", "7.25", "-43.5000"),
    ];
    expect(
      ledger(
        [
          ...lots,
          [
            "2026-01-09",
            [
              qay("-6.000", { cost: "33", price: "240.31" }),
              qay("-5.500", {
                date: "2026-01-03",
                cost: "7.25",
                price: "240.31",
              }),
              cash("2763.56"),
              gains("-2525.685"),
            ],
            [
              "  Assets:Broker  -11.5 QAY {} @ 240.31 USD",
              "  Assets:Cash  2763.56 USD",
              "  Income:Gains",
            ],
          ],
        ],
        [],
        [OPENED[0]!, 'option "booking_method" "FIFO"', ...OPENED.slice(1)],
      ),
    ).toEqual({ added: [off(15, "-0.315")], withdrawn: [], filled: ["-2526"] });
  });

  it("withdraws the engine's imbalance where stock fills the leg and balances", () => {
    // LIFO takes the 1.500 and 3.000 lots. The engine rounds the leg to
    // -1900 and refuses -2.78; stock fills -1897 and its 0.22 is covered.
    const sale: Entry = [
      "2026-01-09",
      [
        qay("-1.500", { date: "2026-01-03", cost: "33", price: "500" }),
        qay("-3.000", { cost: "101", price: "500" }),
        cash("2249.72"),
        gains("-1900"),
      ],
      [
        "  Assets:Broker  -4.5 QAY {} @@ 2250 USD",
        "  Assets:Cash  2249.72 USD",
        "  Income:Gains",
      ],
    ];
    expect(
      ledger(
        [
          buy("3.000", "2026-01-02", "101", "-303.000"),
          buy("1.500", "2026-01-03", "33", "-49.500"),
          sale,
        ],
        [imbalance(15, "-2.780")],
        [OPENED[0]!, 'option "booking_method" "LIFO"', ...OPENED.slice(1)],
      ),
    ).toEqual({ added: [], withdrawn: [15], filled: ["-1897"] });
  });

  it("leaves an elided leg beside a partial sale, and two elided legs, alone", () => {
    // A partial sale keeps its written units: the leg is rounded to the
    // tolerance validation reads, so stock balances it as the engine does.
    expect(
      ledger([buy("2"), sell("-1.00", "-1.00 QAY {}", "-379.62")]),
    ).toEqual({ added: [], withdrawn: [], filled: [] });
    const twice: Entry = [
      "2026-01-09",
      [qay("-2.00", { price: "240.31" }), cash("480"), gains("-278")],
      [
        "  Assets:Broker  -2.00 QAY {} @ 240.31 USD",
        "  Assets:Cash",
        "  Income:Gains",
      ],
    ];
    expect(ledger([buy("2"), twice])).toEqual({
      added: [],
      withdrawn: [],
      filled: [],
    });
  });

  // w31-routine/234: stock weighs -4.2 × 216.9047619047619047619047619 rounded to 28
  // digits, -911.0000000000000000000000000; the engine keeps the whole
  // product, -910.99999999999999999999999998. Beside the fees leg filled
  // -1444.4, stock's residual is the 0.05 its tolerance allows, and the
  // engine's 2E-26 past it. Stock reads the ledger clean.
  it("withdraws the engine's imbalance the 28th digit of a cost tips past the tolerance beside a filled leg", () => {
    const PER_UNIT = "216.9047619047619047619047619";
    const lotOf = (number: string, cost: string, date: string): Posting => ({
      account: "Assets:Broker",
      units: units(number, "QAY"),
      cost: {
        number: { kind: "per_unit", value: cost },
        currency: "USD",
        date,
      },
      price: units("683.37", "USD"),
    });
    const usd = (account: string, number: string): Posting => ({
      account,
      units: units(number, "USD"),
    });
    const entries: Entry[] = [
      [
        "2026-01-02",
        [
          {
            account: "Assets:Broker",
            units: units("4.2", "QAY"),
            cost: {
              number: {
                kind: "per_unit_from_total",
                per_unit: PER_UNIT,
                total: "911",
              },
              currency: "USD",
              date: "2026-01-02",
            },
          },
          cash("-911"),
        ],
        ["  Assets:Broker  4.2 QAY {{911 USD}}", "  Assets:Cash  -911 USD"],
      ],
      buy("6.500", "2026-01-03", "425.10", "-2763.15000"),
      [
        "2026-02-13",
        [
          lotOf("-4.2", PER_UNIT, "2026-01-02"),
          lotOf("-6.50", "425.10", "2026-01-03"),
          cash("7312.3"),
          usd("Income:Gains", "-2193.7"),
          usd("Expenses:Fees", "-1444.4"),
        ],
        [
          "  Assets:Broker  -10.70 QAY {} @ 683.37 USD",
          "  Assets:Cash  7312.3 USD",
          "  Income:Gains  -2193.7 USD",
          "  Expenses:Fees",
        ],
      ],
    ];
    const head = [
      'option "use_precise_interpolation" "TRUE"',
      "2026-01-01 open Assets:Cash",
      '2026-01-01 open Assets:Broker "FIFO"',
      "2026-01-01 open Income:Gains",
      "2026-01-01 open Expenses:Fees",
      "",
    ];
    expect(
      ledger(entries, [imbalance(15, "0.05000000000000000000000002")], head),
    ).toEqual({ added: [], withdrawn: [15], filled: [] });
  });
});

import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { mayFillBesideBookedCost, withStockBookedFills } from "../booked-fills";

/**
 * w31-routine/234: beside a sale whose lot booking picks, stock fills an elided leg
 * with the booked postings' residual rounded to the tolerance of the lines as
 * written; rustledger 0.24.0 rounds it its own way. The booked stream is
 * scripted here (WASM-free) as the engine returns it, and every expected
 * number is what stock's `bean-check` 3.2.3 books for the same text; the
 * live parse is pinned in `verify:rustledger`.
 */
type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

const OPTION = 'option "infer_tolerance_from_cost" "TRUE"';

const usd = (account: string, number: string): Posting => ({
  account,
  units: { number, currency: "USD" },
});
const lot = (
  number: string,
  perUnit: string,
  date: string,
  price?: string,
): Posting => ({
  account: "Assets:Broker",
  units: { number, currency: "QAY" },
  cost: { number: { kind: "per_unit", value: perUnit }, currency: "USD", date },
  ...(price === undefined ? {} : { price: { number: price, currency: "USD" } }),
});
const txn = (
  date: string,
  narration: string,
  postings: Posting[],
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});

/** A lot of QAY at 101 USD, then a sale with the gains leg elided. */
const ledger = (
  head: string[],
  lotUnits: string,
  paid: string,
  sale: string,
  cash: string,
) =>
  [
    ...head,
    "2026-01-01 open Assets:Cash",
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Income:Gains",
    "",
    '2026-01-02 * "buy"',
    `  Assets:Broker  ${lotUnits} QAY {101 USD}`,
    `  Assets:Cash  ${paid} USD`,
    "",
    '2026-01-09 * "sell"',
    `  Assets:Broker  ${sale}`,
    `  Assets:Cash  ${cash} USD`,
    "  Income:Gains",
    "",
  ].join("\n");

/** What the engine books for {@link ledger}, its gains leg filled `gains`. */
const booked = (
  lotUnits: string,
  paid: string,
  units: string,
  price: string,
  cash: string,
  gains: string,
): DirectiveJson[] => [
  txn("2026-01-02", "buy", [
    lot(lotUnits, "101", "2026-01-02"),
    usd("Assets:Cash", paid),
  ]),
  txn("2026-01-09", "sell", [
    lot(units, "101", "2026-01-02", price),
    usd("Assets:Cash", cash),
    usd("Income:Gains", gains),
  ]),
];

const SELL_AT_500 = "-4.5 QAY {} @ 500 USD";
const AT_500 = ledger([OPTION], "4.5", "-454.5", SELL_AT_500, "2249.72");
/** As the engine books it, and with the leg stock fills. */
const AT_500_BOOKED = (gains = "-1800") =>
  booked("4.5", "-454.5", "-4.5", "500", "2249.72", gains);
const FROM_2_00 = ledger(
  [OPTION],
  "2.00",
  "-202",
  "-2.00 QAY {} @ 240.31 USD",
  "480.62",
);
const FROM_2_00_BOOKED = booked(
  "2.00",
  "-202",
  "-2.00",
  "240.31",
  "480.62",
  "-278.62",
);

/** The line `withStockBookedFills` leaves at `line` (1-based), or `undefined`. */
const written = (
  directives: DirectiveJson[],
  text: string,
  line: number,
  errors: BeancountError[] = [],
) =>
  withStockBookedFills(
    directives,
    errors,
    { "main.bean": text },
    "main.bean",
  )?.["main.bean"]?.split("\n")[line - 1];

describe("withStockBookedFills", () => {
  it("writes stock's -1795 where the engine filled -1800 beside -4.5 QAY {} @ 500 USD", () => {
    const files = { "main.bean": AT_500 };
    const result = withStockBookedFills(
      AT_500_BOOKED(),
      [],
      files,
      "main.bean",
    );
    const lines = result?.["main.bean"]?.split("\n");
    // No line moves; only the elided leg is written.
    expect(lines).toHaveLength(AT_500.split("\n").length);
    expect(
      lines?.filter((line, at) => line !== AT_500.split("\n")[at]),
    ).toEqual(["  Income:Gains  -1795 USD"]);
    expect(files["main.bean"]).toBe(AT_500);
  });

  it("writes stock's -279 where the engine filled -278.62 after a 2.00 lot", () => {
    expect(written(FROM_2_00_BOOKED, FROM_2_00, 13)).toBe(
      "  Income:Gains  -279 USD",
    );
  });

  it("leaves a sale written at its cost, which the text weighs before booking", () => {
    const text = ledger(
      [OPTION],
      "4.5",
      "-454.5",
      "-4.5 QAY {101 USD} @ 500 USD",
      "2249.72",
    );
    // withStockInterpolation writes -1795 before the engine books.
    expect(
      withStockBookedFills(
        AT_500_BOOKED("-1795"),
        [],
        { "main.bean": text },
        "main.bean",
      ),
    ).toBeUndefined();
    expect(mayFillBesideBookedCost({ "main.bean": text }, "main.bean")).toBe(
      false,
    );
  });

  it("leaves a leg the engine filled as stock does", () => {
    expect(
      withStockBookedFills(
        AT_500_BOOKED("-1795"),
        [],
        { "main.bean": AT_500 },
        "main.bean",
      ),
    ).toBeUndefined();
  });

  it("leaves a ledger that sets none of the rounding options, where the engine rounds as stock does", () => {
    const text = ledger([], "4.5", "-454.5", SELL_AT_500, "2249.72");
    expect(mayFillBesideBookedCost({ "main.bean": text }, "main.bean")).toBe(
      false,
    );
    expect(
      withStockBookedFills(
        AT_500_BOOKED(),
        [],
        { "main.bean": text },
        "main.bean",
      ),
    ).toBeUndefined();
  });

  it("leaves a transaction the engine did not book", () => {
    // The engine's words for a sale it could not book, naming the entry.
    const refused: BeancountError = {
      message: 'No position matches "-4.5 QAY {}" (2026-01-09, "sell")',
      code: "BOOK",
      phase: "validate",
      hint: null,
      file: null,
      line: null,
      column: null,
      end_line: null,
      end_column: null,
      severity: "error",
    };
    expect(written(AT_500_BOOKED(), AT_500, 13, [refused])).toBeUndefined();
  });

  it("reads a date, a label or a currency alone as a cost booking fills", () => {
    for (const spec of ["{2026-01-02}", '{"lot"}', "{USD}"]) {
      const text = AT_500.replace("{} @ 500", `${spec} @ 500`);
      expect(mayFillBesideBookedCost({ "main.bean": text }, "main.bean")).toBe(
        true,
      );
    }
  });

  it("writes into an included file, its line where it was", () => {
    const [head, sale] = AT_500.split('2026-01-09 * "sell"\n') as [
      string,
      string,
    ];
    const files = {
      "main.bean": `${head}include "sales.bean"\n`,
      "sales.bean": `; sales\n2026-01-09 * "sell"\n${sale}`,
    };
    const result = withStockBookedFills(
      AT_500_BOOKED(),
      [],
      files,
      "main.bean",
    );
    expect(result?.["main.bean"]).toBe(files["main.bean"]);
    expect(result?.["sales.bean"]?.split("\n")[4]).toBe(
      "  Income:Gains  -1795 USD",
    );
  });

  it("writes stock's -444.17 beside a lot bought with a total cost, which the engine rounds the other way at the tie", () => {
    // Stock weighs -12.2 × 110.9836065573770491803278689 rounded to 28
    // digits (-1354.000000000000000000000001), so the leg's residual falls
    // just short of 444.175; the engine keeps the whole product and books
    // -444.18. No rounding option is set.
    const text = [
      "2026-01-01 open Assets:Cash",
      '2026-01-01 open Assets:Broker "FIFO"',
      "2026-01-01 open Income:Gains",
      "2026-01-01 open Expenses:Fees",
      "",
      '2026-01-02 * "buy"',
      "  Assets:Broker  12.2 QAY {{1354 USD}}",
      "  Assets:Cash  -1354.0 USD",
      "",
      '2026-01-03 * "buy"',
      "  Assets:Broker  10.5 QAY {305.7 USD}",
      "  Assets:Cash  -3209.85 USD",
      "",
      '2026-02-10 * "sell"',
      "  Assets:Broker  -17.45 QAY {USD} @ 278.60 USD",
      "  Assets:Cash  4861.57 USD",
      "  Income:Gains  -1458.47 USD",
      "  Expenses:Fees",
      "",
    ].join("\n");
    const PER_UNIT = "110.98360655737704918032786885";
    const directives: DirectiveJson[] = [
      txn("2026-01-02", "buy", [
        {
          account: "Assets:Broker",
          units: { number: "12.2", currency: "QAY" },
          cost: {
            number: {
              kind: "per_unit_from_total",
              per_unit: PER_UNIT,
              total: "1354",
            },
            currency: "USD",
            date: "2026-01-02",
          },
        },
        usd("Assets:Cash", "-1354.0"),
      ]),
      txn("2026-01-03", "buy", [
        lot("10.5", "305.7", "2026-01-03"),
        usd("Assets:Cash", "-3209.85"),
      ]),
      txn("2026-02-10", "sell", [
        lot("-12.2", PER_UNIT, "2026-01-02", "278.60"),
        lot("-5.25", "305.7", "2026-01-03", "278.60"),
        usd("Assets:Cash", "4861.57"),
        usd("Income:Gains", "-1458.47"),
        {
          account: "Expenses:Fees",
          units: { number: "-444.18", currency: "USD" },
        },
      ]),
    ];
    expect(written(directives, text, 18)).toBe("  Expenses:Fees  -444.17 USD");
    // Without a total cost, a ledger with no rounding option is not read.
    expect(
      mayFillBesideBookedCost(
        { "main.bean": text.replace("{{1354 USD}}", "{110 USD}") },
        "main.bean",
      ),
    ).toBe(false);
  });
});

/**
 * w31-routine/334: the parse books a total or compound cost at stock's 28-digit
 * per-unit figure, so a sale written with one, or at such a figure, is
 * weighed whole by the engine where stock rounds the product, and its elided
 * leg rounded by the engine's tolerance where stock reads the lines as
 * written. Each expected leg is `bean-check` 3.2.3's for the same text.
 */
describe("withStockBookedFills beside a cost the parse books at stock's figure", () => {
  /** (1.5 + 100) / 1.5, as stock books it. */
  const FIGURE = "67.66666666666666666666666667";
  const fromCost = (sale: string) =>
    [
      OPTION,
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Income:Gains",
      "",
      '2026-01-02 * "buy"',
      "  Assets:Broker  1.5 QAY {1 # 100 USD}",
      "  Assets:Cash  -101.5 USD",
      "",
      '2026-02-01 * "sell"',
      `  Assets:Broker  ${sale}`,
      "  Assets:Cash  60.00 USD",
      "  Income:Gains",
      "",
    ].join("\n");
  const stream = (gains: string): DirectiveJson[] => [
    txn("2026-01-02", "buy", [
      lot("1.5", FIGURE, "2026-01-02"),
      usd("Assets:Cash", "-101.5"),
    ]),
    txn("2026-02-01", "sell", [
      lot("-1.5", FIGURE, "2026-01-02", "40.00"),
      usd("Assets:Cash", "60.00"),
      usd("Income:Gains", gains),
    ]),
  ];

  it("writes stock's 42 beside a sale written as a total, where the engine booked 41.5", () => {
    // The total's `0` per-unit part leaves it no share of the tolerance;
    // the price's is 0.5, so stock rounds 41.5 to the unit.
    const text = fromCost("-1.5 QAY {{101.5 USD}} @ 40.00 USD");
    expect(mayFillBesideBookedCost({ "main.bean": text }, "main.bean")).toBe(
      true,
    );
    expect(written(stream("41.5"), text, 13)).toBe("  Income:Gains  42 USD");
  });

  it("reads a sale written at a 28-digit figure, and leaves one stock fills the same", () => {
    const text = fromCost(`-1.5 QAY {${FIGURE} USD} @ 40.00 USD`);
    expect(mayFillBesideBookedCost({ "main.bean": text }, "main.bean")).toBe(
      true,
    );
    expect(
      withStockBookedFills(
        stream("42"),
        [],
        { "main.bean": text },
        "main.bean",
      ),
    ).toBeUndefined();
  });
});

/**
 * w31-routine/236: stock keeps a currency's own `inferred_tolerance_default` only for
 * a currency a line of the transaction names (`seen_currencies`). A sale
 * written `{}`, a date or a label names no cost currency, so with the other
 * leg elided the leg is rounded by `*` alone; rustledger 0.24.0 rounds it by
 * the cost currency's own default. Every expected number is `bean-check`
 * 3.2.3's for the same text.
 */
describe("withStockBookedFills under a currency's own tolerance default", () => {
  const USD = 'option "inferred_tolerance_default" "USD:0.01"';
  /** 14 QAPY at 19.2072 USD (268.9008), then `sale` beside `leg` elided. */
  const donation = (options: string[], sale: string, leg: string) =>
    [
      ...options,
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Assets:Broker",
      `2026-01-01 open ${leg}`,
      "",
      '2026-01-03 * "buy"',
      '  Assets:Broker  14 QAPY {19.2072 USD, "lotA"}',
      "  Assets:Cash  -268.9008 USD",
      "",
      '2026-02-01 * "donate"',
      `  Assets:Broker  ${sale}`,
      `  ${leg}`,
      "",
    ].join("\n");
  const share = (units: string, price?: string): Posting => ({
    account: "Assets:Broker",
    units: { number: units, currency: "QAPY" },
    cost: {
      number: { kind: "per_unit", value: "19.2072" },
      currency: "USD",
      date: "2026-01-03",
      label: "lotA",
    },
    ...(price === undefined
      ? {}
      : { price: { number: price, currency: "USD" } }),
  });
  /** What the engine books for {@link donation}, its leg filled `filled`. */
  const engine = (
    units: string,
    leg: string,
    filled: string,
    price?: string,
  ): DirectiveJson[] => [
    txn("2026-01-03", "buy", [share("14"), usd("Assets:Cash", "-268.9008")]),
    txn("2026-02-01", "donate", [share(units, price), usd(leg, filled)]),
  ];
  /** The leg's line as `withStockBookedFills` leaves it, or `undefined`. */
  const leg = (
    options: string[],
    sale: string,
    account: string,
    units: string,
    filled: string,
    price?: string,
  ) =>
    written(
      engine(units, account, filled, price),
      donation(options, sale, account),
      11 + options.length,
    );

  it("writes stock's 268.9008 where the engine rounded by USD's own default to 268.90", () => {
    for (const spec of ["{}", '{"lotA"}', "{2026-01-03}"]) {
      expect(
        leg([USD], `-14 QAPY ${spec}`, "Expenses:Donations", "-14", "268.90"),
      ).toBe("  Expenses:Donations  268.9008 USD");
    }
    expect(
      mayFillBesideBookedCost(
        { "main.bean": donation([USD], "-14 QAPY {}", "Expenses:Donations") },
        "main.bean",
      ),
    ).toBe(true);
  });

  it("writes stock's 7.106664 for a fee paid in shares, where the engine booked 7.11", () => {
    expect(leg([USD], "-0.37 QAPY {}", "Expenses:Fees", "-0.37", "7.11")).toBe(
      "  Expenses:Fees  7.106664 USD",
    );
  });

  it("writes stock's 268.9008 under USD:0.003, where the engine booked 268.901", () => {
    expect(
      leg(
        ['option "inferred_tolerance_default" "USD:0.003"'],
        "-14 QAPY {}",
        "Expenses:Donations",
        "-14",
        "268.901",
      ),
    ).toBe("  Expenses:Donations  268.9008 USD");
  });

  it("rounds by `*` alone beside USD's own default: 268.9008 and 7.1067 under *:0.0001", () => {
    const both = [USD, 'option "inferred_tolerance_default" "*:0.0001"'];
    expect(
      leg(both, "-14 QAPY {}", "Expenses:Donations", "-14", "268.90"),
    ).toBe("  Expenses:Donations  268.9008 USD");
    expect(leg(both, "-0.37 QAPY {}", "Expenses:Fees", "-0.37", "7.11")).toBe(
      "  Expenses:Fees  7.1067 USD",
    );
  });

  it("skips the own default under use_precise_interpolation and infer_tolerance_from_cost too", () => {
    for (const option of [
      'option "use_precise_interpolation" "TRUE"',
      'option "infer_tolerance_from_cost" "TRUE"',
    ]) {
      expect(
        leg(
          [USD, option],
          "-14 QAPY {}",
          "Expenses:Donations",
          "-14",
          "268.90",
        ),
      ).toBe("  Expenses:Donations  268.9008 USD");
    }
  });

  it("leaves a leg whose currency a line names, which stock rounds by its own default as the engine does", () => {
    // `{USD}` names it through the cost, a price through the price.
    expect(
      leg([USD], "-14 QAPY {USD}", "Expenses:Donations", "-14", "268.90"),
    ).toBeUndefined();
    expect(
      leg(
        [USD],
        "-14 QAPY {} @ 20 USD",
        "Expenses:Donations",
        "-14",
        "268.90",
        "20",
      ),
    ).toBeUndefined();
  });

  it("leaves a leg under *:0.01 alone, or with no option, which the engine rounds as stock does", () => {
    expect(
      leg(
        ['option "inferred_tolerance_default" "*:0.01"'],
        "-14 QAPY {}",
        "Expenses:Donations",
        "-14",
        "268.90",
      ),
    ).toBeUndefined();
    const plain = donation([], "-14 QAPY {}", "Expenses:Donations");
    expect(mayFillBesideBookedCost({ "main.bean": plain }, "main.bean")).toBe(
      false,
    );
    expect(
      mayFillBesideBookedCost(
        {
          "main.bean": donation(
            ['option "inferred_tolerance_default" "USD:0"'],
            "-14 QAPY {}",
            "Expenses:Donations",
          ),
        },
        "main.bean",
      ),
    ).toBe(false);
  });

  it("reads the tolerance from the sale as written, not with the cost currency the parse writes into a split {}", () => {
    // LIFO splits -10.2 QAY {} into -6 {79.62} and -4.2 {175.8219}; the parse
    // books it with `{USD}` written in (w31-routine/202). Stock reads `{}`, which
    // names no USD, and keeps 1216.17198 under USD:0.01, and under
    // infer_tolerance_from_cost, where `{USD}` would add a share of 0.5.
    for (const [option, engineFilled] of [
      [USD, "1216.17"],
      ['option "infer_tolerance_from_cost" "TRUE"', "1216"],
    ] as const) {
      const text = [
        option,
        "2026-01-01 open Assets:Cash",
        '2026-01-01 open Assets:Broker "LIFO"',
        "2026-01-01 open Expenses:Food",
        "",
        '2026-01-05 * "buy"',
        "  Assets:Broker  5.3 QAY {175.8219 USD}",
        "  Assets:Cash  -931.86 USD",
        "",
        '2026-01-23 * "buy"',
        "  Assets:Broker  6 QAY {79.62 USD}",
        "  Assets:Cash  -477.72 USD",
        "",
        '2026-02-05 * "sell"',
        "  Assets:Broker  -10.2 QAY {}",
        "  Expenses:Food",
        "",
      ].join("\n");
      const directives = [
        txn("2026-01-05", "buy", [
          lot("5.3", "175.8219", "2026-01-05"),
          usd("Assets:Cash", "-931.86"),
        ]),
        txn("2026-01-23", "buy", [
          lot("6", "79.62", "2026-01-23"),
          usd("Assets:Cash", "-477.72"),
        ]),
        txn("2026-02-05", "sell", [
          lot("-6", "79.62", "2026-01-23"),
          lot("-4.2", "175.8219", "2026-01-05"),
          usd("Expenses:Food", engineFilled),
        ]),
      ];
      const held = {
        "main.bean": text.replace("-10.2 QAY {}", "-10.2 QAY {USD}"),
      };
      expect(
        withStockBookedFills(directives, [], held, "main.bean", {
          "main.bean": text,
        })?.["main.bean"]?.split("\n")[15],
      ).toBe("  Expenses:Food  1216.17198 USD");
      // Read from the written-in `{USD}`, the leg would keep the engine's.
      expect(
        withStockBookedFills(directives, [], held, "main.bean"),
      ).toBeUndefined();
    }
  });
});

/**
 * w31-routine/580: extended 5+-digit cost dates (`{02026-01-02}`), futures
 * currency-only specs (`{/ESZ26}`), comma-grouped / signed / non-first
 * 28-digit cost literals (`{1,000.333333333333333333333335 USD}`), and
 * arithmetic expressions evaluating to 28 digits (`{3001 / 3 USD}`) must pass
 * the pre-filters in `booked-fills.ts` while plain cost specs stay skipped.
 * Every expected figure is `bean-check` 3.2.3's for the same text.
 */
describe("withStockBookedFills pre-filters for extended dates, futures currencies and 28-digit costs", () => {
  it("writes stock's -1795 beside extended and short-part cost dates under infer_tolerance_from_cost", () => {
    for (const spec of [
      "{02026-01-02}",
      "{02026/01/02}",
      "{2026-001-002}",
      "{2026-1-2}",
    ]) {
      const text = AT_500.replace("{} @ 500", `${spec} @ 500`);
      expect(mayFillBesideBookedCost({ "main.bean": text }, "main.bean")).toBe(
        true,
      );
      expect(written(AT_500_BOOKED(), text, 13)).toBe(
        "  Income:Gains  -1795 USD",
      );
    }
  });

  it("writes stock's -1795 beside a futures currency-only cost spec {/ESZ26}", () => {
    const text = AT_500.replace(/USD/gu, "/ESZ26").replace(
      "{} @ 500",
      "{/ESZ26} @ 500",
    );
    const directives: DirectiveJson[] = [
      txn("2026-01-02", "buy", [
        {
          account: "Assets:Broker",
          units: { number: "4.5", currency: "QAY" },
          cost: {
            number: { kind: "per_unit", value: "101" },
            currency: "/ESZ26",
            date: "2026-01-02",
          },
        },
        {
          account: "Assets:Cash",
          units: { number: "-454.5", currency: "/ESZ26" },
        },
      ]),
      txn("2026-01-09", "sell", [
        {
          account: "Assets:Broker",
          units: { number: "-4.5", currency: "QAY" },
          cost: {
            number: { kind: "per_unit", value: "101" },
            currency: "/ESZ26",
            date: "2026-01-02",
          },
          price: { number: "500", currency: "/ESZ26" },
        },
        {
          account: "Assets:Cash",
          units: { number: "2249.72", currency: "/ESZ26" },
        },
        {
          account: "Income:Gains",
          units: { number: "-1800", currency: "/ESZ26" },
        },
      ]),
    ];
    expect(mayFillBesideBookedCost({ "main.bean": text }, "main.bean")).toBe(
      true,
    );
    expect(written(directives, text, 13)).toBe("  Income:Gains  -1795 /ESZ26");
  });

  it("writes stock's -10000.50 beside comma-grouped, signed, or non-first 28-digit costs with no rounding options", () => {
    // -3 × 1000.333333333333333333333335 + 13002.00 = 10000.999999999999999999999995,
    // which stock rounds to 28 digits (10001.00000000000000000000000); adding
    // -0.5 × 1.01 (-0.505) leaves an exact half-cent tie 10000.495 -> -10000.50,
    // whereas the engine keeps the 29th digit and books -10000.49.
    const PER_UNIT = "1000.333333333333333333333335";
    const directives: DirectiveJson[] = [
      txn("2026-01-02", "buy", [
        lot("3", PER_UNIT, "2026-01-02"),
        {
          account: "Assets:Broker",
          units: { number: "0.5", currency: "QAZ" },
          cost: {
            number: { kind: "per_unit", value: "1.01" },
            currency: "USD",
            date: "2026-01-02",
          },
        },
        usd("Assets:Cash", "-3001.51"),
      ]),
      txn("2026-02-01", "sell", [
        lot("-3", PER_UNIT, "2026-01-02", "1000.00"),
        usd("Assets:Cash", "13002.00"),
        {
          account: "Assets:Broker",
          units: { number: "-0.5", currency: "QAZ" },
          cost: {
            number: { kind: "per_unit", value: "1.01" },
            currency: "USD",
            date: "2026-01-02",
          },
          price: { number: "1.00", currency: "USD" },
        },
        usd("Income:Gains", "-10000.49"),
      ]),
    ];
    for (const spec of [
      "{1,000.333333333333333333333335 USD}",
      "{+1,000.333333333333333333333335 USD}",
      "{2026-01-02, 1,000.333333333333333333333335 USD}",
      '{"lot", 1,000.333333333333333333333335 USD}',
    ]) {
      const text = [
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Assets:Broker",
        "2026-01-01 open Income:Gains",
        "",
        '2026-01-02 * "buy"',
        `  Assets:Broker  3 QAY ${spec}`,
        "  Assets:Broker  0.5 QAZ {1.01 USD}",
        "  Assets:Cash  -3001.51 USD",
        "",
        '2026-02-01 * "sell"',
        `  Assets:Broker  -3 QAY ${spec} @ 1000.00 USD`,
        "  Assets:Cash  13002.00 USD",
        "  Assets:Broker  -0.5 QAZ {1.01 USD} @ 1.00 USD",
        "  Income:Gains",
        "",
      ].join("\n");
      expect(mayFillBesideBookedCost({ "main.bean": text }, "main.bean")).toBe(
        true,
      );
      expect(written(directives, text, 14)).toBe(
        "  Income:Gains  -10000.50 USD",
      );
    }
  });

  it("writes stock's 4.52 beside a 28-digit cost expression with no rounding options", () => {
    // Each expression evaluates to 1000.333333333333333333333333 (28 digits).
    // -12 × that is -12003.999999999999999999999996 exact (-12004.000…0 in
    // stock's 28 digits); with -0.505 and +11999.99, stock rounds 4.515 -> 4.52
    // while the engine keeps 4.514999… -> 4.51.
    const PER_UNIT = "1000.333333333333333333333333";
    const directives: DirectiveJson[] = [
      txn("2026-01-02", "buy", [
        lot("12", PER_UNIT, "2026-01-02"),
        {
          account: "Assets:Broker",
          units: { number: "0.5", currency: "QAZ" },
          cost: {
            number: { kind: "per_unit", value: "1.01" },
            currency: "USD",
            date: "2026-01-02",
          },
        },
        usd("Assets:Cash", "-12004.51"),
      ]),
      txn("2026-02-01", "sell", [
        lot("-12", PER_UNIT, "2026-01-02", "1000.00"),
        {
          account: "Assets:Broker",
          units: { number: "-0.5", currency: "QAZ" },
          cost: {
            number: { kind: "per_unit", value: "1.01" },
            currency: "USD",
            date: "2026-01-02",
          },
          price: { number: "1.00", currency: "USD" },
        },
        usd("Assets:Cash", "11999.99"),
        usd("Income:Gains", "4.51"),
      ]),
    ];
    for (const spec of [
      "{3001 / 3 USD}",
      "{1000.333333333333 + 0.000000000000333333333333 USD}",
      "{1001 - 0.666666666666666666666667 USD}",
    ]) {
      const text = [
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Assets:Broker",
        "2026-01-01 open Income:Gains",
        "",
        '2026-01-02 * "buy"',
        `  Assets:Broker  12 QAY ${spec}`,
        "  Assets:Broker  0.5 QAZ {1.01 USD}",
        "  Assets:Cash  -12004.51 USD",
        "",
        '2026-02-01 * "sell"',
        `  Assets:Broker  -12 QAY ${spec} @ 1000.00 USD`,
        "  Assets:Broker  -0.5 QAZ {1.01 USD} @ 1.00 USD",
        "  Assets:Cash  11999.99 USD",
        "  Income:Gains",
        "",
      ].join("\n");
      expect(mayFillBesideBookedCost({ "main.bean": text }, "main.bean")).toBe(
        true,
      );
      expect(written(directives, text, 14)).toBe("  Income:Gains  4.52 USD");
    }
  });

  it("keeps ordinary cost specs on the fast-path skip when no rounding option is set", () => {
    for (const buySpec of [
      "{101 USD}",
      "{1,234.56 USD}",
      "{101 USD, 2026-01-02}",
      "{101 USD, 2026/01/02}",
      "{101 /ESZ26}",
      '{101 USD, "lot#1-2"}',
    ]) {
      const text = ledger([], "4.5", "-454.5", SELL_AT_500, "2249.72").replace(
        "{101 USD}",
        buySpec,
      );
      expect(mayFillBesideBookedCost({ "main.bean": text }, "main.bean")).toBe(
        false,
      );
    }
  });
});

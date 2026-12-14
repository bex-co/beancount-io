import type { DirectiveJson } from "@rustledger/wasm";
import { stockBookedUnits } from "../booked-units";
import { sellGainsErrors } from "../sell-gains";
import { totalRoundingErrors } from "../total-rounding";
import { markUnbookedDirective } from "../plugins/provenance";

// w21/846: the engine does not run sellgains, so a sale whose price disagreed
// with its proceeds read as healthy where bean-check refuses it. Messages and
// lines are bean-check 3.2's for the same file.
const SOURCE = `plugin "beancount.plugins.sellgains"
2024-01-01 open Assets:Cash
2024-02-01 * "sell"
  Assets:Stock  -1 HOOL {10.00 USD} @ 50.00 USD
  Assets:Cash  12.00 USD
  Income:Gains  -2.00 USD
`;
const sale = (
  price: string,
  cash: string,
  extra: unknown[] = [],
): DirectiveJson =>
  ({
    type: "transaction",
    date: "2024-02-01",
    flag: "*",
    narration: "sell",
    tags: [],
    links: [],
    postings: [
      {
        account: "Assets:Stock",
        units: { number: "-1", currency: "HOOL" },
        cost: { number_per: "10.00", currency: "USD" },
        price: { number: price, currency: "USD" },
      },
      { account: "Assets:Cash", units: { number: cash, currency: "USD" } },
      ...extra,
      { account: "Income:Gains", units: { number: "-2.00", currency: "USD" } },
    ],
  }) as unknown as DirectiveJson;

describe("sellGainsErrors", () => {
  const files = { "main.bean": SOURCE };

  it("flags a price that disagrees with the proceeds, as bean-check does", () => {
    const errors = sellGainsErrors(
      [sale("50.00", "12.00")],
      files,
      "main.bean",
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      message:
        "Invalid price vs. proceeds/gains: (50.00 USD) vs. (12.00 USD); difference: (38.00 USD)",
      line: 3,
      file: "main.bean",
    });
  });

  it("skips a sale the ledger refused, which stock's plugins never see (w31-routine/203)", () => {
    const refused = sale("50.00", "12.00");
    markUnbookedDirective(refused);
    expect(sellGainsErrors([refused], files, "main.bean")).toEqual([]);
  });

  it("leaves a consistent sale clean, and one within twice the tolerance", () => {
    expect(
      sellGainsErrors([sale("12.00", "12.00")], files, "main.bean"),
    ).toEqual([]);
    expect(
      sellGainsErrors([sale("12.00", "12.01")], files, "main.bean"),
    ).toEqual([]);
    expect(
      sellGainsErrors([sale("12.00", "12.02")], files, "main.bean"),
    ).toHaveLength(1);
  });

  // w31-routine/184: text after the value is a syntax error stock drops.
  it("reads no inferred_tolerance_default with text after its value", () => {
    // Whole numbers infer no tolerance, so the default decides.
    const whole = sale("12", "13");
    (
      whole as unknown as { postings: Array<Record<string, unknown>> }
    ).postings[2]!.units = { number: "-2", currency: "USD" };
    const tolerance = (rest: string) => ({
      "main.bean": `option "inferred_tolerance_default" "USD:1"${rest}\n${SOURCE}`,
    });
    expect(sellGainsErrors([whole], tolerance(""), "main.bean")).toEqual([]);
    expect(
      sellGainsErrors([whole], tolerance(' "x"'), "main.bean"),
    ).toHaveLength(1);
  });

  // w31-routine/490: malformed inferred_tolerance_default values crashed
  // defaultTolerances() with an uncaught BigNumber error.
  it.each(["USD:bogus", "USD:1.2.3", "USD:NaN", "USD:."])(
    "skips malformed inferred_tolerance_default %s without throwing",
    (bad) => {
      const filesWithBad = {
        "main.bean": `option "inferred_tolerance_default" "${bad}"\n${SOURCE}`,
      };
      expect(
        sellGainsErrors([sale("12.00", "12.00")], filesWithBad, "main.bean"),
      ).toEqual([]);
      expect(
        sellGainsErrors([sale("12.00", "12.02")], filesWithBad, "main.bean"),
      ).toHaveLength(1);
    },
  );

  it("keeps valid USD and * tolerance defaults alongside a malformed one", () => {
    const whole = sale("12", "12.01");
    (
      whole as unknown as { postings: Array<Record<string, unknown>> }
    ).postings[2]!.units = { number: "-2", currency: "USD" };
    // Whole numbers infer no tolerance, so *:0.005 (doubled to 0.01) decides.
    const wildcard = {
      "main.bean": [
        'option "inferred_tolerance_default" "*:0.005"',
        'option "inferred_tolerance_default" "USD:bogus"',
        SOURCE,
      ].join("\n"),
    };
    expect(sellGainsErrors([whole], wildcard, "main.bean")).toEqual([]);
    const overWildcard = sale("12", "12.02");
    (
      overWildcard as unknown as { postings: Array<Record<string, unknown>> }
    ).postings[2]!.units = { number: "-2", currency: "USD" };
    expect(sellGainsErrors([overWildcard], wildcard, "main.bean")).toHaveLength(
      1,
    );

    // Valid USD:0.01 (doubled to 0.02) and leading/trailing dot forms stay live
    // even when followed by an invalid value.
    for (const valid of ["USD:0.01", "USD:.01"]) {
      const usd = {
        "main.bean": [
          `option "inferred_tolerance_default" "${valid}"`,
          'option "inferred_tolerance_default" "USD:1.2.3"',
          SOURCE,
        ].join("\n"),
      };
      expect(
        sellGainsErrors([sale("12.00", "12.02")], usd, "main.bean"),
      ).toEqual([]);
      expect(
        sellGainsErrors([sale("12.00", "12.03")], usd, "main.bean"),
      ).toHaveLength(1);
    }
  });

  it("counts fees among the proceeds", () => {
    const fees = [
      { account: "Expenses:Fees", units: { number: "0.10", currency: "USD" } },
    ];
    expect(
      sellGainsErrors([sale("12.00", "11.90", fees)], files, "main.bean"),
    ).toEqual([]);
    expect(
      sellGainsErrors([sale("12.00", "11.00", fees)], files, "main.bean")[0]
        ?.message,
    ).toBe(
      "Invalid price vs. proceeds/gains: (12.00 USD) vs. (11.10 USD); difference: (0.90 USD)",
    );
  });

  it("does nothing unless the plugin is declared, or for a sale without a price", () => {
    expect(
      sellGainsErrors(
        [sale("50.00", "12.00")],
        { "main.bean": "2024-01-01 open A\n" },
        "main.bean",
      ),
    ).toEqual([]);
    const noPrice = sale("50.00", "12.00");
    if (noPrice.type === "transaction") delete noPrice.postings[0]!.price;
    expect(sellGainsErrors([noPrice], files, "main.bean")).toEqual([]);
  });

  // w31-routine/439: any `name_*` option, whatever its value, skipped the
  // check. Stock reads the proceed roots from the options map. Each answer
  // is bean-check 3.2.3's on the same text.
  it("checks a ledger that writes a root's default name as an option", () => {
    for (const option of [
      'option "name_assets" "Assets"',
      'option "name_income" "Income"',
    ]) {
      expect(
        sellGainsErrors(
          [sale("50.00", "12.00")],
          { "main.bean": `${option}\n${SOURCE}` },
          "main.bean",
        ),
      ).toEqual([
        expect.objectContaining({
          message:
            "Invalid price vs. proceeds/gains: (50.00 USD) vs. (12.00 USD); difference: (38.00 USD)",
          line: 4,
        }),
      ]);
    }
  });

  it("counts the proceeds under the roots a ledger renames, and none under its income root", () => {
    const renamed = {
      "main.bean": [
        'option "name_assets" "Activos"',
        'option "name_income" "Ingresos"',
        'option "name_expenses" "Gastos"',
        SOURCE.replaceAll("Assets:", "Activos:"),
      ].join("\n"),
    };
    const inSpanish = (directive: DirectiveJson): DirectiveJson =>
      JSON.parse(
        JSON.stringify(directive)
          .replaceAll('"Assets:', '"Activos:')
          .replaceAll('"Income:', '"Ingresos:')
          .replaceAll('"Expenses:', '"Gastos:'),
      ) as DirectiveJson;
    expect(
      sellGainsErrors(
        [inSpanish(sale("50.00", "12.00"))],
        renamed,
        "main.bean",
      ),
    ).toEqual([
      expect.objectContaining({
        message:
          "Invalid price vs. proceeds/gains: (50.00 USD) vs. (12.00 USD); difference: (38.00 USD)",
        line: 6,
      }),
    ]);
    // A fee under the renamed expenses root counts among the proceeds.
    const fee = [
      { account: "Expenses:Fees", units: { number: "1.00", currency: "USD" } },
    ];
    expect(
      sellGainsErrors(
        [inSpanish(sale("12.00", "11.00", fee))],
        renamed,
        "main.bean",
      ),
    ).toEqual([]);
    // Cash short of the price stays short when income makes up the rest.
    const income = [
      {
        account: "Income:Proceeds",
        units: { number: "1.00", currency: "USD" },
      },
    ];
    expect(
      sellGainsErrors(
        [inSpanish(sale("12.00", "11.00", income))],
        renamed,
        "main.bean",
      ),
    ).toHaveLength(1);
  });

  it("counts nothing under a root the ledger's options no longer name", () => {
    expect(
      sellGainsErrors(
        [sale("12.00", "12.00")],
        { "main.bean": `option "name_assets" "Actif"\n${SOURCE}` },
        "main.bean",
      ),
    ).toEqual([
      expect.objectContaining({
        message:
          "Invalid price vs. proceeds/gains: (12.00 USD) vs. (); difference: (12.00 USD)",
        line: 4,
      }),
    ]);
  });

  // Stock's sellgains reads infer_tolerances with the options: at 2.0 the
  // USD tolerance is 0.02, doubled to 0.04, so a 0.02 difference reads
  // healthy where the default (0.01 doubled) flags it. Probed on 3.2.3.
  it("honors tolerance_multiplier, as stock's sellgains does", () => {
    expect(
      sellGainsErrors([sale("12.00", "12.02")], files, "main.bean"),
    ).toHaveLength(1);
    const widened = {
      "main.bean": `option "tolerance_multiplier" "2.0"\n${SOURCE}`,
    };
    expect(
      sellGainsErrors([sale("12.00", "12.02")], widened, "main.bean"),
    ).toEqual([]);
    expect(
      sellGainsErrors([sale("12.00", "12.05")], widened, "main.bean"),
    ).toHaveLength(1);
  });

  // With infer_tolerance_from_cost the -1.0 HOOL {10.00 USD} leg widens USD
  // by min(0.05 × 10.00, 0.5) = 0.5, doubled to 1.0 — a 0.50 difference
  // reads healthy where the default flags it. Probed on beancount 3.2.3.
  it("honors infer_tolerance_from_cost, as stock's sellgains does", () => {
    const wired = (price: string, cash: string): DirectiveJson =>
      ({
        type: "transaction",
        date: "2024-02-01",
        flag: "*",
        narration: "sell",
        tags: [],
        links: [],
        postings: [
          {
            account: "Assets:Stock",
            units: { number: "-1.0", currency: "HOOL" },
            cost: {
              number: { kind: "per_unit", value: "10.00" },
              currency: "USD",
            },
            price: { number: price, currency: "USD" },
          },
          { account: "Assets:Cash", units: { number: cash, currency: "USD" } },
          {
            account: "Income:Gains",
            units: { number: "-2.00", currency: "USD" },
          },
        ],
      }) as unknown as DirectiveJson;
    expect(
      sellGainsErrors([wired("12.00", "12.50")], files, "main.bean"),
    ).toHaveLength(1);
    const costed = {
      "main.bean": `option "infer_tolerance_from_cost" "TRUE"\n${SOURCE}`,
    };
    expect(
      sellGainsErrors([wired("12.00", "12.50")], costed, "main.bean"),
    ).toEqual([]);
  });

  // w31-routine/552: glued/escaped tolerance options behave identically to spaced forms.
  it.each([
    ['option"inferred_tolerance_default""USD:0.10"', sale("12.00", "12.05")],
    [
      'option "inferred_toler\\ance_default" "U\\SD:0.10"',
      sale("12.00", "12.05"),
    ],
    ['option"tolerance_multiplier""5"', sale("12.00", "12.05")],
    ['option "toler\\ance_multiplier" "\\5"', sale("12.00", "12.05")],
  ])("honors %s in sellgains", (optionLine, entry) => {
    // Without the option, 0.05 USD exceeds the default 2 * 0.005 = 0.01 USD.
    expect(sellGainsErrors([entry], files, "main.bean")).toHaveLength(1);
    expect(
      sellGainsErrors(
        [entry],
        { "main.bean": `${optionLine}\n${SOURCE}` },
        "main.bean",
      ),
    ).toEqual([]);
  });
});

// w31-routine/207: the engine's stream does not mark the postings booking
// interpolated, and keeps 29 digits of a `@@` total divided by one lot's
// units. Stock's sellgains infers its tolerance only from the postings the
// ledger wrote, reads the per-unit price its parser divided to 28 digits, and
// holds each product and sum to 28 digits. Each answer is bean-check 3.2.3's
// on the same text.
describe("sellGainsErrors reads the figures stock does (w31-routine/207)", () => {
  const OFF_BY_DUST =
    "Invalid price vs. proceeds/gains: (99.99999999999999999999999999 USD) vs. (100 USD); difference: (-0.00000000000000000000000001 USD)";
  const ledger = (buys: string[], sale: string[]) => ({
    "main.bean": [
      'plugin "beancount.plugins.sellgains"',
      '2026-01-01 open Assets:Broker "FIFO"',
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Income:Gains",
      ...buys,
      '2026-01-03 * "sell"',
      ...sale,
      "",
    ].join("\n"),
  });
  const buy = (units: string, cost: string, cash: string) => [
    '2026-01-02 * "buy"',
    `  Assets:Broker  ${units} X {${cost} USD}`,
    `  Assets:Cash  ${cash} USD`,
  ];
  const lot = (units: string, cost: string, price: string) => ({
    account: "Assets:Broker",
    units: { number: units, currency: "X" },
    cost: {
      number: { kind: "per_unit", value: cost },
      currency: "USD",
      date: "2026-01-02",
    },
    price: { number: price, currency: "USD" },
  });
  const usd = (account: string, number: string) => ({
    account,
    units: { number, currency: "USD" },
  });
  const sold = (...postings: unknown[]): DirectiveJson =>
    ({
      type: "transaction",
      date: "2026-01-03",
      flag: "*",
      narration: "sell",
      tags: [],
      links: [],
      postings,
    }) as unknown as DirectiveJson;
  const SALE = [
    "  Assets:Broker  -3 X {} @@ 100 USD",
    "  Assets:Cash  100 USD",
  ];

  it("refuses a one-lot `@@` sale 1E-26 off its proceeds, whatever the elided gains leg implies", () => {
    // The engine books the elided leg as -69.625 USD, which would widen USD
    // to 0.001; stock skips it, so USD has no tolerance.
    const files = ledger(buy("3", "10.125", "-30.375"), [
      ...SALE,
      "  Income:Gains",
    ]);
    const stream = sold(
      lot("-3", "10.125", "33.333333333333333333333333333"),
      usd("Assets:Cash", "100"),
      usd("Income:Gains", "-69.625"),
    );
    expect(sellGainsErrors([stream], files, "main.bean")).toEqual([
      expect.objectContaining({ message: OFF_BY_DUST, line: 8 }),
    ]);
    // A gains leg the ledger writes does widen it, in stock too.
    const written = ledger(buy("3", "10.125", "-30.375"), [
      ...SALE,
      "  Income:Gains  -69.625 USD",
    ]);
    expect(sellGainsErrors([stream], written, "main.bean")).toEqual([]);
  });

  it("refuses the same sale split across two lots", () => {
    const files = ledger(
      [...buy("2", "10.125", "-20.25"), ...buy("2", "12", "-24")],
      [...SALE, "  Income:Gains"],
    );
    // w31-routine/206 gives both legs stock's per-unit price.
    const stream = sold(
      lot("-2", "10.125", "33.33333333333333333333333333"),
      lot("-1", "12", "33.33333333333333333333333333"),
      usd("Assets:Cash", "100"),
      usd("Income:Gains", "-67.750"),
    );
    expect(sellGainsErrors([stream], files, "main.bean")).toEqual([
      expect.objectContaining({ message: OFF_BY_DUST, line: 11 }),
    ]);
  });

  it("holds the priced value to 28 digits, so 7 × 100/7 reads 100", () => {
    const files = ledger(buy("7", "10.125", "-70.875"), [
      "  Assets:Broker  -7 X {} @@ 100 USD",
      "  Assets:Cash  100 USD",
      "  Income:Gains",
    ]);
    const stream = sold(
      lot("-7", "10.125", "14.285714285714285714285714286"),
      usd("Assets:Cash", "100"),
      usd("Income:Gains", "-29.125"),
    );
    expect(sellGainsErrors([stream], files, "main.bean")).toEqual([]);
  });

  it("raises an inferred tolerance to the currency's own default", () => {
    // 12.05 implies 0.005; stock takes USD's 0.05 over it, doubled to 0.1.
    const files = {
      "main.bean": `option "inferred_tolerance_default" "USD:0.05"\n${SOURCE}`,
    };
    expect(
      sellGainsErrors([sale("12.00", "12.05")], files, "main.bean"),
    ).toEqual([]);
    expect(
      sellGainsErrors([sale("12.00", "12.11")], files, "main.bean")[0]?.message,
    ).toBe(
      "Invalid price vs. proceeds/gains: (12.00 USD) vs. (12.11 USD); difference: (-0.11 USD)",
    );
  });
});

/**
 * w31-routine/231: stock books a sale that takes a whole lot at the lot's units, and
 * sellgains reads that exponent for its tolerance and its priced value; the
 * engine keeps the written units. Messages and lines are bean-check 3.2.3's.
 */
describe("sellGainsErrors weighs a whole-lot sale at the lot's units", () => {
  const ledger = (lot: string, sold: string) => {
    const source = [
      'plugin "beancount.plugins.sellgains"',
      'option "infer_tolerance_from_cost" "TRUE"',
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Income:Gains",
      "",
      '2026-01-02 * "buy"',
      `  Assets:Broker  ${lot} QAY {465 USD}`,
      "  Assets:Cash  -2790 USD",
      "",
      '2026-01-09 * "sell"',
      `  Assets:Broker  ${sold} QAY {465 USD} @ 240.31 USD`,
      "  Assets:Cash  1441.0 USD",
      "  Income:Gains  1349.0 USD",
      "",
    ].join("\n");
    const qay = (number: string) => ({
      account: "Assets:Broker",
      units: { number, currency: "QAY" },
      cost: {
        number: { kind: "per_unit", value: "465" },
        currency: "USD",
        date: "2026-01-02",
      },
    });
    const usd = (account: string, number: string) => ({
      account,
      units: { number, currency: "USD" },
    });
    const txn = (date: string, narration: string, postings: unknown[]) =>
      ({
        type: "transaction",
        date,
        flag: "*",
        narration,
        tags: [],
        links: [],
        postings,
      }) as unknown as DirectiveJson;
    const stream = [
      txn("2026-01-02", "buy", [qay(lot), usd("Assets:Cash", "-2790")]),
      txn("2026-01-09", "sell", [
        { ...qay(sold), price: { number: "240.31", currency: "USD" } },
        usd("Assets:Cash", "1441.0"),
        usd("Income:Gains", "1349.0"),
      ]),
    ];
    const files = { "main.bean": source };
    return sellGainsErrors(
      stream,
      files,
      "main.bean",
      stockBookedUnits(stream, [], files, "main.bean"),
    ).map((error) => [error.line, error.message]);
  };

  it("accepts -6 from a 6.0 lot, booked -6.0: 2 × (0.5 + 0.5) covers 0.86", () => {
    expect(ledger("6.0", "-6")).toEqual([]);
  });

  it("refuses -6.0 from a 6 lot, booked -6, and prints stock's figures", () => {
    expect(ledger("6", "-6.0")).toEqual([
      [
        11,
        "Invalid price vs. proceeds/gains: (1441.86 USD) vs. (1441.0 USD); difference: (0.86 USD)",
      ],
    ]);
  });
});

/**
 * w31-routine/232: stock fills an elided proceeds leg beside a whole-lot sale from the
 * lines as written, and sellgains reads that number. After `6 QAY {250.125 USD}`,
 * `-6.0 QAY {} @ 500.07 USD` with the cash leg elided widens USD to 0.5 when
 * filled, so the cash is `3000`, where the engine fills `3000.42`. Messages and
 * lines are bean-check 3.2.3's.
 */
describe("sellGainsErrors reads an elided leg as stock fills it", () => {
  const ledger = (lot: string) => {
    const source = [
      'plugin "beancount.plugins.sellgains"',
      'option "infer_tolerance_from_cost" "TRUE"',
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Income:Gains",
      "",
      '2026-01-02 * "buy"',
      `  Assets:Broker  ${lot} QAY {250.125 USD}`,
      "  Assets:Cash  -1500.750 USD",
      "",
      '2026-01-09 * "sell"',
      "  Assets:Broker  -6.0 QAY {} @ 500.07 USD",
      "  Assets:Cash",
      "  Income:Gains  -1499.67 USD",
      "",
    ].join("\n");
    const qay = (number: string) => ({
      account: "Assets:Broker",
      units: { number, currency: "QAY" },
      cost: {
        number: { kind: "per_unit", value: "250.125" },
        currency: "USD",
        date: "2026-01-02",
      },
    });
    const usd = (account: string, number: string) => ({
      account,
      units: { number, currency: "USD" },
    });
    const txn = (date: string, narration: string, postings: unknown[]) =>
      ({
        type: "transaction",
        date,
        flag: "*",
        narration,
        tags: [],
        links: [],
        postings,
      }) as unknown as DirectiveJson;
    const stream = [
      txn("2026-01-02", "buy", [qay(lot), usd("Assets:Cash", "-1500.750")]),
      txn("2026-01-09", "sell", [
        { ...qay("-6.0"), price: { number: "500.07", currency: "USD" } },
        usd("Assets:Cash", "3000.42"),
        usd("Income:Gains", "-1499.67"),
      ]),
    ];
    const files = { "main.bean": source };
    return sellGainsErrors(
      stream,
      files,
      "main.bean",
      totalRoundingErrors(stream, [], files, "main.bean").booked,
    ).map((error) => [error.line, error.message]);
  };

  it("refuses the cash stock fills, 3000, against 3000.42 priced", () => {
    expect(ledger("6")).toEqual([
      [
        11,
        "Invalid price vs. proceeds/gains: (3000.42 USD) vs. (3000 USD); difference: (0.42 USD)",
      ],
    ]);
  });

  it("accepts it from a 6.0 lot, booked -6.0, which stock fills the same way", () => {
    // 3000 against 3000.42 is within 2 × (0.5 + 0.5).
    expect(ledger("6.0")).toEqual([]);
  });
});

/**
 * w31-routine/607: locating a sale by raw `{` and `@` substrings matched
 * comments, metadata, inline comments, cost labels, multiline strings, or
 * earlier mixed-cost blocks on the same date, dropping `writtenPostings` (so
 * an invalid `@@` sale passed clean) or stamping errors on the wrong line.
 */
describe("sellGainsErrors locates only matching sale blocks (w31-routine/607)", () => {
  const OFF_301 =
    "Invalid price vs. proceeds/gains: (300.9999999999999999999999999 USD) vs. (301 USD); difference: (-0.0000000000000000000000001 USD)";

  const saleDirective = (
    narration: string,
    cash: string,
    gains: string,
    streamPrice = "100.33333333333333333333333333",
  ): DirectiveJson =>
    ({
      type: "transaction",
      date: "2026-01-03",
      flag: "*",
      narration,
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Broker",
          units: { number: "-3", currency: "VTI" },
          cost: {
            number: { kind: "per_unit", value: "100" },
            currency: "USD",
            date: "2026-01-02",
          },
          price: { number: streamPrice, currency: "USD" },
        },
        { account: "Assets:Cash", units: { number: cash, currency: "USD" } },
        { account: "Income:Gains", units: { number: gains, currency: "USD" } },
      ],
    }) as unknown as DirectiveJson;

  const ledgerWithEarlier = (
    earlier: string[],
    saleLines: string[] = [
      '2026-01-03 * "Sell exact"',
      "  Assets:Broker  -3 VTI {100 USD} @@ 301 USD",
      "  Assets:Cash  301 USD",
      "  Income:Gains",
    ],
  ) => ({
    "main.bean": [
      'plugin "beancount.plugins.sellgains"',
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Income:Gains USD",
      '2026-01-02 * "Buy"',
      "  Assets:Broker  3 VTI {100 USD}",
      "  Assets:Cash  -300 USD",
      ...earlier,
      ...saleLines,
      "",
    ].join("\n"),
  });

  it("ignores an earlier same-day comment containing `{` and `@` before an invalid @@ sale", () => {
    const files = ledgerWithEarlier([
      '2026-01-03 * "Earlier note"',
      "  ; note {x} @ y",
      "  Assets:Cash  10 USD",
      "  Income:Gains  -10 USD",
    ]);
    expect(
      sellGainsErrors(
        [saleDirective("Sell exact", "301", "-1")],
        files,
        "main.bean",
      ),
    ).toEqual([
      expect.objectContaining({
        message: OFF_301,
        file: "main.bean",
        line: 12,
      }),
    ]);
  });

  it("ignores earlier same-day metadata containing `{` and `@` before an invalid @@ sale", () => {
    const files = ledgerWithEarlier([
      '2026-01-03 * "Earlier meta"',
      '  memo: "see {a} @ b"',
      "  Assets:Cash  10 USD",
      "  Income:Gains  -10 USD",
    ]);
    expect(
      sellGainsErrors(
        [saleDirective("Sell exact", "301", "-1")],
        files,
        "main.bean",
      ),
    ).toEqual([
      expect.objectContaining({
        message: OFF_301,
        file: "main.bean",
        line: 12,
      }),
    ]);
  });

  it("stamps a larger proceeds mismatch on the sale's line rather than an earlier noisy transaction, with no duplicate error", () => {
    for (const noise of ["  ; note {x} @ y", '  memo: "see {a} @ b"']) {
      const files = ledgerWithEarlier(
        [
          '2026-01-03 * "Earlier noisy"',
          noise,
          "  Assets:Cash  10 USD",
          "  Income:Gains  -10 USD",
        ],
        [
          '2026-01-03 * "Sell mismatch"',
          "  Assets:Broker  -3 VTI {100 USD} @ 100 USD",
          "  Assets:Cash  305 USD",
          "  Income:Gains  -5 USD",
        ],
      );
      const errors = sellGainsErrors(
        [saleDirective("Sell mismatch", "305", "-5", "100")],
        files,
        "main.bean",
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({
        message:
          "Invalid price vs. proceeds/gains: (300 USD) vs. (305 USD); difference: (-5 USD)",
        file: "main.bean",
        line: 12,
      });
    }
  });

  it.each([
    [
      "inline posting comment with `{` and `@`",
      [
        '2026-01-03 * "Earlier inline"',
        "  Assets:Cash  10 USD  ; {x} @ y",
        "  Income:Gains  -10 USD",
      ],
      11,
    ],
    [
      "buy with `@` in an inline comment",
      [
        '2026-01-03 * "Same-day buy"',
        "  Assets:Broker  3 VTI {100 USD} ; bought @ noon",
        "  Assets:Cash  -300 USD",
      ],
      11,
    ],
    [
      "buy with `@` inside a cost label string",
      [
        '2026-01-03 * "Same-day buy label"',
        '  Assets:Broker  3 VTI {100 USD, "lot@1"}',
        "  Assets:Cash  -300 USD",
      ],
      11,
    ],
    [
      "currency conversion with `{` in an inline comment",
      [
        '2026-01-03 * "Same-day fx"',
        "  Assets:Cash  10 EUR @ 1 USD ; {fx}",
        "  Income:Gains  -10 USD",
      ],
      11,
    ],
    [
      "non-transaction directive with `{` and `@` in a comment",
      ["2026-01-03 open Assets:Extra USD", "  ; note {x} @ y"],
      10,
    ],
    [
      "numberless `@ USD` price at cost skipped by sellgains",
      [
        '2026-01-03 * "Earlier numberless price"',
        "  Assets:Broker  -3 VTI {100 USD} @ USD",
        "  Assets:Cash  300 USD",
      ],
      11,
    ],
    [
      "multiline narration containing a posting-shaped line",
      [
        '2026-01-03 * "Earlier',
        "  Assets:Broker  -3 VTI {100 USD} @@ 301 USD",
        '"',
        "  Assets:Cash  10 USD",
        "  Income:Gains  -10 USD",
      ],
      13,
    ],
    [
      "multiline metadata containing a posting-shaped line",
      [
        '2026-01-03 * "Earlier"',
        '  memo: "see:',
        "  Assets:Broker  -3 VTI {100 USD} @@ 301 USD",
        '"',
        "  Assets:Cash  10 USD",
        "  Income:Gains  -10 USD",
      ],
      14,
    ],
    [
      "mixed-cost transaction skipped by sellgains",
      [
        '2026-01-03 * "Earlier mixed"',
        "  Assets:Broker  -1 AAPL {50 USD} @ 60 USD",
        "  Assets:Broker  1 MSFT {200 USD}",
        "  Assets:Cash  -140 USD",
        "  Income:Gains  -10 USD",
      ],
      13,
    ],
  ])("skips an earlier same-day %s", (_label, earlier, expectedLine) => {
    const files = ledgerWithEarlier(earlier);
    expect(
      sellGainsErrors(
        [saleDirective("Sell exact", "301", "-1")],
        files,
        "main.bean",
      ),
    ).toEqual([
      expect.objectContaining({
        message: OFF_301,
        file: "main.bean",
        line: expectedLine,
      }),
    ]);
  });

  it("locates a sale whose own lines carry inline comments and metadata with `{` and `@`", () => {
    const files = ledgerWithEarlier(
      [
        '2026-01-03 * "Earlier note"',
        "  ; note {x} @ y",
        "  Assets:Cash  10 USD",
        "  Income:Gains  -10 USD",
      ],
      [
        '2026-01-03 * "Sell exact"',
        '  memo: "lot {a} @ b"',
        "  ; comment {x} @ y",
        "  Assets:Broker  -3 VTI {100 USD} @@ 301 USD ; {inline} @ note",
        "  Assets:Cash  301 USD ; {cash} @ proceeds",
        "  Income:Gains ; {gains} @ elided",
      ],
    );
    expect(
      sellGainsErrors(
        [saleDirective("Sell exact", "301", "-1")],
        files,
        "main.bean",
      ),
    ).toEqual([
      expect.objectContaining({
        message: OFF_301,
        file: "main.bean",
        line: 12,
      }),
    ]);
  });

  it("locates multiple same-day sales in order across noisy intervening transactions", () => {
    const files = ledgerWithEarlier(
      [
        '2026-01-03 * "Noise 1"',
        "  ; note {x} @ y",
        "  Assets:Cash  1 USD",
        "  Income:Gains  -1 USD",
        '2026-01-03 * "First sale (clean)"',
        "  Assets:Broker  -3 VTI {100 USD} @ 100 USD",
        "  Assets:Cash  300 USD",
        '2026-01-03 * "Noise 2"',
        '  memo: "see {a} @ b"',
        "  Assets:Cash  2 USD",
        "  Income:Gains  -2 USD",
      ],
      [
        '2026-01-03 * "Second sale (invalid)"',
        "  Assets:Broker  -3 VTI {100 USD} @@ 301 USD",
        "  Assets:Cash  301 USD",
        "  Income:Gains",
        '2026-01-03 * "Third sale (mismatch)"',
        "  Assets:Broker  -3 VTI {100 USD} @ 100 USD",
        "  Assets:Cash  305 USD",
        "  Income:Gains  -5 USD",
      ],
    );
    const errors = sellGainsErrors(
      [
        saleDirective("First sale (clean)", "300", "0", "100"),
        saleDirective("Second sale (invalid)", "301", "-1"),
        saleDirective("Third sale (mismatch)", "305", "-5", "100"),
      ],
      files,
      "main.bean",
    );
    expect(errors).toEqual([
      expect.objectContaining({
        message: OFF_301,
        file: "main.bean",
        line: 19,
      }),
      expect.objectContaining({
        message:
          "Invalid price vs. proceeds/gains: (300 USD) vs. (305 USD); difference: (-5 USD)",
        file: "main.bean",
        line: 23,
      }),
    ]);
  });
});

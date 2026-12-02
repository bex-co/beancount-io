import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { mayFillBesideBookedCost, withStockBookedFills } from "../booked-fills";

/**
 * w31/234: beside a sale whose lot booking picks, stock fills an elided leg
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

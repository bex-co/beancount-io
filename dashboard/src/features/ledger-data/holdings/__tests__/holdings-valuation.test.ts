import { describe, expect, it } from "vitest";
import {
  valueHoldings,
  valueHoldingsByAccount,
  valueHoldingsByCostCurrency,
  valueHoldingsByCurrency,
  type HoldingsTable,
} from "../holdings-valuation";
import {
  BY_ACCOUNT,
  BY_COST_CURRENCY,
  BY_CURRENCY,
  LOTS,
  PRICES,
} from "./fixtures/w5-1231";

const UNPRICED = ["QAMIRROR→EUR", "VEUR→EUR", "VTI→EUR"];

/** The valued rows as objects keyed by column, for reading one row. */
function records({ headers, rows }: HoldingsTable) {
  return rows.map((row) =>
    Object.fromEntries(headers.map((header, index) => [header, row[index]])),
  );
}

describe("Holdings valued from price directives only (w5/1231)", () => {
  it("leaves a lot priced only by a later purchase at cost, with its pair named", () => {
    const valued = valueHoldings(LOTS, PRICES.rows);
    expect(valued.headers).toEqual([
      "account",
      "units",
      "cost",
      "price",
      "book_value",
      "market_value",
      "unrealized_profit_pct",
      "acquisition_date",
    ]);
    const lots = records(valued);
    const brokerEurVti = lots.find(
      (lot) => lot.account === "Assets:BrokerEur" && lot.cost === "180.00",
    );
    // The engine read 190.00 from the later 190 EUR purchase: 1900.00, +5.56%.
    expect(brokerEurVti).toEqual({
      account: "Assets:BrokerEur",
      units: { VTI: "10" },
      cost: "180.00",
      price: "",
      book_value: { EUR: "1800.00" },
      market_value: { EUR: "1800.00" },
      unrealized_profit_pct: "0",
      acquisition_date: "2026-07-01",
    });
    // A lot with a quote in another currency only, and one never quoted.
    for (const account of ["Assets:QaMirror", "Assets:QaMargin"]) {
      const lot = lots.find(
        (row) => row.account === account && row.cost !== "",
      )!;
      expect(lot.price).toBe("");
      expect(lot.market_value).toEqual(lot.book_value);
      expect(lot.unrealized_profit_pct).toBe("0");
    }
    expect(valued.missingPrices).toEqual(UNPRICED);
  });

  it("keeps every quoted lot at its quote: direct, inverse and today's, not a future one", () => {
    const lots = records(valueHoldings(LOTS, PRICES.rows));
    const lot = (account: string, cost: string) =>
      lots.find((row) => row.account === account && row.cost === cost)!;
    expect(lot("Assets:Mixed", "200.00")).toMatchObject({
      price: "210.00",
      market_value: { USD: "840.00" },
      unrealized_profit_pct: "5",
    });
    expect(lot("Assets:Crypto", "30000")).toMatchObject({
      price: "60000",
      market_value: { USD: "60000" },
      unrealized_profit_pct: "100",
    });
    // `price BTC 20 ETH` read the other way round.
    expect(lot("Assets:Crypto", "0.04")).toMatchObject({
      price: "0.05",
      market_value: { BTC: "2.00" },
      unrealized_profit_pct: "25",
    });
    // The statement reads quotes up to today, so 2099's 1000 EUR is not one.
    expect(lot("Assets:Cutoff", "90")).toMatchObject({
      price: "99",
      market_value: { EUR: "495" },
      unrealized_profit_pct: "10",
    });
  });

  it("values cash at its units, with no price and no missing pair", () => {
    const cash = records(valueHoldings(LOTS, PRICES.rows)).filter(
      (row) => row.cost === "",
    );
    expect(cash).toHaveLength(4);
    for (const row of cash) {
      expect(row).toMatchObject({
        price: "",
        market_value: row.units,
        unrealized_profit_pct: "0",
      });
    }
  });

  it("agrees with the Balance Sheet At Market Value on each account", () => {
    const accounts = records(valueHoldingsByAccount(BY_ACCOUNT, PRICES.rows));
    const brokerEur = accounts.filter(
      (row) => row.account === "Assets:BrokerEur",
    );
    // 500.00 EUR of cash and the 1800.00 EUR lot at cost: 2,300.00 EUR.
    expect(brokerEur.map((row) => row.market_value)).toEqual([
      { EUR: "500.00" },
      { EUR: "1800.00" },
    ]);
    expect(
      accounts.find(
        (row) =>
          row.account === "Assets:Mixed" &&
          (row.units as Record<string, string>).VTI === "5",
      ),
    ).toMatchObject({ market_value: { EUR: "920.00" } });
  });

  it("values Holdings by Currency at the pair's quote or at cost", () => {
    const valued = valueHoldingsByCurrency(BY_CURRENCY, PRICES.rows);
    expect(valued.headers).toEqual([
      "units",
      "average_cost",
      "price",
      "book_value",
      "market_value",
      "unrealized_profit_pct",
    ]);
    const rows = records(valued);
    // 27 VTI costed in EUR read 190.00 and 5,130.00 EUR.
    expect(rows.find((row) => row.book_value?.EUR === "4900.00")).toEqual({
      units: { VTI: "27" },
      average_cost: "181.4814814814814814814814815",
      price: "",
      book_value: { EUR: "4900.00" },
      market_value: { EUR: "4900.00" },
      unrealized_profit_pct: "0",
    });
    expect(valued.missingPrices).toEqual(UNPRICED);
  });

  it("adds each cost currency's commodities after valuing each", () => {
    const valued = valueHoldingsByCostCurrency(BY_COST_CURRENCY, PRICES.rows);
    expect(valued.headers).toEqual([
      "units",
      "book_value",
      "market_value",
      "unrealized_profit_pct",
    ]);
    expect(valued.rows).toEqual([
      [
        { EUR: "150.00", USD: "500.00" },
        { EUR: "150.00", USD: "500.00" },
        { EUR: "150.00", USD: "500.00" },
        "0",
      ],
      [{ ETH: "40" }, { BTC: "1.60" }, { BTC: "2.00" }, "25"],
      [
        { QACUTOFF: "5", QAMIRROR: "1", VEUR: "10", VTI: "27" },
        { EUR: "5860.00" },
        // 495 for QACUTOFF, the rest at their 5,410.00 EUR cost.
        { EUR: "5905.00" },
        "0.7679180887372013651877133106",
      ],
      [
        { BTC: "1", VTI: "4" },
        { USD: "30800.00" },
        { USD: "60840.00" },
        "97.53246753246753246753246753",
      ],
    ]);
    expect(valued.missingPrices).toEqual(UNPRICED);
  });
});

/** One lot of `units` QAX at `cost` USD each, and the given quote rows. */
function lotAt(units: string, cost: string, quotes: unknown[][]) {
  const book = (Number(units) * Number(cost)).toFixed(2);
  return records(
    valueHoldings(
      {
        headers: LOTS.headers,
        rows: [
          [
            "Assets:Broker",
            { QAX: units },
            cost,
            book === "0.00" ? {} : { USD: book },
            "2026-01-02",
            "QAX",
            "USD",
          ],
        ],
      },
      quotes,
    ),
  )[0]!;
}

describe("the gain is signed (w4/1019)", () => {
  it.each([
    ["-20", "-300"],
    ["0", "-100"],
    ["20", "100"],
  ])("a 10 USD lot quoted at %s gains %s%%", (quote, gain) => {
    expect(
      lotAt("1", "10", [["2026-02-01", "QAX", quote, "USD"]])
        .unrealized_profit_pct,
    ).toBe(gain);
  });

  it.each([
    ["5", "50"],
    ["20", "-100"],
  ])("a short lot at 10 USD quoted at %s gains %s%%", (quote, gain) => {
    expect(
      lotAt("-1", "10", [["2026-02-01", "QAX", quote, "USD"]])
        .unrealized_profit_pct,
    ).toBe(gain);
  });

  it("shows the zero basis and values the lot without a gain percentage", () => {
    expect(lotAt("100", "0", [["2026-02-01", "QAX", "7.50", "USD"]])).toEqual(
      expect.objectContaining({
        price: "7.50",
        book_value: { USD: "0" },
        market_value: { USD: "750.00" },
        unrealized_profit_pct: null,
      }),
    );
  });
});

describe("the quote a lot is valued at", () => {
  const quoted = (quotes: unknown[][]) => lotAt("1", "10", quotes).price;

  it("is the latest directive; within a day, the last line", () => {
    expect(
      quoted([
        ["2026-02-01", "QAX", "11", "USD"],
        ["2026-03-01", "QAX", "12", "USD"],
        ["2026-03-01", "QAX", "13", "USD"],
      ]),
    ).toBe("13");
  });

  it("divides an inverse quote to 28 significant digits, half-even", () => {
    const thirds = lotAt("1", "10", [["2026-02-01", "USD", "3", "QAX"]]);
    expect(thirds.price).toBe("0.33");
    expect(thirds.market_value?.USD).toBe("0.3333333333333333333333333333");
    // The valuation still uses the unrounded reciprocal of the quote.
    expect(
      lotAt("1", "10", [["2026-02-01", "USD", "1.0845", "QAX"]]).market_value
        ?.USD,
    ).toBe("0.922083909635776855693868142");
  });

  it("settles a day quoted both ways by the direction quoted less often", () => {
    // QAX→USD twice before; the day's one USD→QAX quote wins it.
    expect(
      quoted([
        ["2026-01-05", "QAX", "11", "USD"],
        ["2026-02-01", "QAX", "12", "USD"],
        ["2026-02-01", "USD", "0.05", "QAX"],
      ]),
    ).toBe("20");
    // USD→QAX twice before; the day's one QAX→USD quote wins it.
    expect(
      quoted([
        ["2026-01-05", "USD", "0.1", "QAX"],
        ["2026-02-01", "QAX", "12", "USD"],
        ["2026-02-01", "USD", "0.05", "QAX"],
      ]),
    ).toBe("12");
    // A tie goes to the alphabetically later currency's quote, whatever the
    // line order.
    for (const rows of [
      [
        ["2026-02-01", "QAX", "12", "USD"],
        ["2026-02-01", "USD", "0.05", "QAX"],
      ],
      [
        ["2026-02-01", "USD", "0.05", "QAX"],
        ["2026-02-01", "QAX", "12", "USD"],
      ],
    ]) {
      expect(quoted(rows)).toBe("20");
    }
  });

  it("counts a zero quote; the other direction keeps its last", () => {
    expect(
      quoted([
        ["2026-02-01", "QAX", "11", "USD"],
        ["2026-03-01", "QAX", "0", "USD"],
      ]),
    ).toBe("0");
    expect(
      lotAt("1", "10", [
        ["2026-02-01", "QAX", "11", "USD"],
        ["2026-03-01", "QAX", "0", "USD"],
      ]).market_value,
    ).toEqual({});
  });

  it("is none for a pair the ledger never quoted, nor for the lot's own units", () => {
    const lot = lotAt("1", "10", [["2026-02-01", "QAX", "11", "EUR"]]);
    expect(lot.price).toBe("");
    expect(lot.market_value).toEqual({ USD: "10.00" });
  });
});

describe("rows the valuation leaves alone", () => {
  it("names no missing pair for a sold lot or for units held without a cost", () => {
    const valued = valueHoldings(
      {
        headers: LOTS.headers,
        rows: [
          ["Assets:Broker", {}, "10", {}, "2026-01-02", "QAX", "USD"],
          ["Assets:Broker", { QAY: "3" }, "", { QAY: "3" }, "", "QAY", ""],
        ],
      },
      [],
    );
    expect(valued.missingPrices).toEqual([]);
    expect(records(valued).map((row) => row.market_value)).toEqual([
      {},
      { QAY: "3" },
    ]);
  });
});

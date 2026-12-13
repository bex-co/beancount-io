import { isolateLtr } from "../bidi";
import { de } from "../../translations/de";
import { en } from "../../translations/en";
import { fa } from "../../translations/fa";
import {
  balanceNotes,
  costBasisLine,
  latestPriceDate,
  selectValuation,
  isPriceStale,
  priceCadenceDays,
  stalePrices,
  valuationNotes,
  valuationStatus,
  valueBasisOf,
  type PricePair,
} from "../valuation";

/** U+00A0, which keeps a listed amount whole (w23-routine/404). */
const NBSP = String.fromCharCode(0xa0);

/** Echoes the key and its params, so a note's wording and inputs are both visible. */
const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}(${JSON.stringify(params)})` : key;

const pair = (base: string, quote: string, dates: string[]): PricePair => ({
  base,
  quote,
  prices: dates.map((date) => ({ date })),
});

/** `count` dates `step` days apart, ending on `last`. */
const series = (last: string, count: number, step: number): string[] => {
  const end = Date.parse(`${last}T00:00:00Z`);
  return Array.from({ length: count }, (_, index) =>
    new Date(end - (count - 1 - index) * step * 86400000)
      .toISOString()
      .slice(0, 10),
  );
};

// `open_ledger/example` as the API returned it on 2026-09-26: the latest
// net-worth point at market, at cost and in units, and its weekly price
// history, which stops on 2017-09-08.
const EXAMPLE_PRICES = ["GLD", "ITOT", "RGAGX", "VBMPX", "VEA", "VHT"].map(
  (fund) => pair(fund, "USD", series("2017-09-08", 12, 7)),
);
const EXAMPLE = {
  market: { USD: "117649.48828", VACHR: "-13" },
  cost: { USD: "106826.04944", VACHR: "-13" },
  units: {
    USD: "906.58",
    VACHR: "-13",
    VBMPX: "193.442",
    RGAGX: "597.748",
    VEA: "36",
    ITOT: "104",
    VHT: "64",
    GLD: "17",
  },
  currency: "USD",
  date: "2017-09-30",
  today: "2026-09-26",
  prices: EXAMPLE_PRICES,
};

describe("latestPriceDate", () => {
  const pairs = [
    pair("GLD", "USD", ["2017-09-01", "2017-09-08"]),
    pair("USD", "BTC", ["2026-09-20"]),
    pair("GLD", "EUR", ["2026-01-01"]),
  ];

  it("takes the latest price against the currency asked for", () => {
    expect(latestPriceDate(pairs, "GLD", "USD")).toBe("2017-09-08");
  });

  it("reads a pair quoted the other way round, as the ledger's price map does", () => {
    expect(latestPriceDate(pairs, "BTC", "USD")).toBe("2026-09-20");
  });

  it("ignores prices after the figure's date", () => {
    expect(latestPriceDate(pairs, "GLD", "USD", "2017-09-05")).toBe(
      "2017-09-01",
    );
    expect(latestPriceDate(pairs, "GLD", "USD", "2017-08-31")).toBe(null);
  });

  it("finds nothing for a commodity priced only in another currency", () => {
    expect(latestPriceDate(pairs, "VACHR", "USD")).toBe(null);
    expect(
      latestPriceDate([pair("GLD", "EUR", ["2026-01-01"])], "GLD", "USD"),
    ).toBe(null);
  });
});

describe("valueBasisOf", () => {
  it("reads market for a priced commodity and cost for an unpriced one", () => {
    const basisOf = valueBasisOf(EXAMPLE_PRICES, "USD");
    expect(basisOf("RGAGX")).toBe("market");
    expect(basisOf("STARTUP")).toBe("cost");
  });

  it("knows no basis while the prices are unknown", () => {
    expect(valueBasisOf(undefined, "USD")("RGAGX")).toBe(null);
  });
});

describe("selectValuation", () => {
  it("discloses the example ledger's net worth at market", () => {
    const valuation = selectValuation(EXAMPLE);
    expect(valuation.market).toBe(117649.48828);
    expect(valuation.cost).toBe(106826.04944);
    expect(valuation.unrealized?.toFixed(5)).toBe("10823.43884");
    expect(valuation.priced.map((holding) => holding.currency)).toEqual([
      "VBMPX",
      "RGAGX",
      "VEA",
      "ITOT",
      "VHT",
      "GLD",
    ]);
    expect(valuation.priced[0]).toEqual({
      currency: "VBMPX",
      number: 193.442,
      scale: 3,
      priceDate: "2017-09-08",
      // 22 days behind its own 2017-09-30 figure: more than three weekly gaps.
      stale: true,
      managed: false,
    });
    expect(valuation.atCostNoPrice).toEqual([]);
    expect(stalePrices(valuation).length).toBe(6);
    expect(valuation.notInTotal).toEqual([
      { currency: "VACHR", number: -13, scale: 0 },
    ]);
    expect(valuation.valuesHoldings).toBe(true);
  });

  it("names a holding with a cost but no price as valued at cost", () => {
    const valuation = selectValuation({
      ...EXAMPLE,
      market: { USD: "1010" },
      cost: { USD: "1010" },
      units: { USD: "10", STARTUP: "1000" },
    });
    expect(valuation.priced).toEqual([]);
    expect(valuation.atCostNoPrice).toEqual([
      { currency: "STARTUP", number: 1000, scale: 0 },
    ]);
    expect(stalePrices(valuation)).toEqual([]);
    expect(valuation.valuesHoldings).toBe(true);
  });

  it("leaves a holding with no cost out of the total, not valued", () => {
    const valuation = selectValuation({
      ...EXAMPLE,
      market: { USD: "5", VACHR: "-13" },
      cost: { USD: "5", VACHR: "-13" },
      units: { USD: "5", VACHR: "-13" },
    });
    expect(valuation.priced).toEqual([]);
    expect(valuation.atCostNoPrice).toEqual([]);
    expect(valuation.notInTotal).toEqual([
      { currency: "VACHR", number: -13, scale: 0 },
    ]);
    expect(valuation.valuesHoldings).toBe(false);
  });

  it("values a commodity held with and without a cost (w21/278)", () => {
    const mixed = {
      ...EXAMPLE,
      market: { USD: "5100", ETH: "0.05" },
      cost: { USD: "4100", ETH: "0.05" },
      units: { USD: "100", ETH: "2.05" },
    };
    const valuation = selectValuation(mixed);
    expect(valuation.valuesHoldings).toBe(true);
    // The converted part is what is valued; the remainder stays out.
    expect(valuation.notInTotal).toEqual([
      { currency: "ETH", number: 0.05, scale: 2 },
    ]);
    const held = [...valuation.priced, ...valuation.atCostNoPrice];
    expect(held.map((holding) => holding.number)).toEqual([2]);
    // Control without the reward lot.
    const control = selectValuation({
      ...mixed,
      market: { USD: "5100" },
      cost: { USD: "4100" },
      units: { USD: "100", ETH: "2" },
    });
    expect(control.valuesHoldings).toBe(true);
    // Only cost-less units stay unvalued.
    const none = selectValuation({
      ...mixed,
      market: { USD: "100", ETH: "2.05" },
      cost: { USD: "100", ETH: "2.05" },
    });
    expect(none.valuesHoldings).toBe(false);
  });

  it("values nothing on a cash-only ledger", () => {
    const valuation = selectValuation({
      ...EXAMPLE,
      market: { USD: "100" },
      cost: { USD: "100" },
      units: { USD: "100" },
    });
    expect(valuation.valuesHoldings).toBe(false);
    expect(valuation.unrealized).toBe(0);
    expect(valuationNotes(valuation, t, "en")).toEqual([]);
    expect(costBasisLine(valuation, "USD", t)).toBe(null);
  });

  it("judges each holding by its own price date, not the oldest", () => {
    // crypto-example's shape: a daily managed BTC fresh at 9/26, and
    // hand-priced tokens last priced 9/15 on a roughly six-week cadence.
    const sparse = ["2026-06-23", "2026-08-04", "2026-09-15"];
    const valuation = selectValuation({
      market: { USD: "200" },
      cost: { USD: "210" },
      units: { BTC: "0.332", STETH: "1.04", WETH: "0.5" },
      currency: "USD",
      date: "2026-09-30",
      today: "2026-09-26",
      prices: [
        pair("BTC", "USD", series("2026-09-26", 30, 1)),
        pair("STETH", "USD", sparse),
        pair("WETH", "USD", sparse),
      ],
      managed: [{ commodity: "BTC", quote: "USD", freshness: "recent" }],
    });
    expect(
      valuation.priced.map(({ currency, priceDate, stale, managed }) => [
        currency,
        priceDate,
        stale,
        managed,
      ]),
    ).toEqual([
      ["BTC", "2026-09-26", false, true],
      ["STETH", "2026-09-15", false, false],
      ["WETH", "2026-09-15", false, false],
    ]);
    expect(valuationStatus(valuation, t, "en")).toBe("atMarketValue");
  });

  it("flags a daily-priced holding that stopped over a week ago", () => {
    const valuation = selectValuation({
      market: { USD: "300" },
      cost: { USD: "250" },
      units: { BTC: "0.001", SPY: "0.1", QQQ: "0.1" },
      currency: "USD",
      date: "2026-09-30",
      today: "2026-09-26",
      prices: [
        pair("BTC", "USD", series("2026-09-26", 20, 1)),
        pair("SPY", "USD", series("2026-09-18", 20, 1)),
        pair("QQQ", "USD", series("2026-09-10", 20, 1)),
      ],
    });
    expect(stalePrices(valuation).map((holding) => holding.currency)).toEqual([
      "QQQ",
      "SPY",
    ]);
    expect(valuationStatus(valuation, t, "en")).toBe(
      'atMarketValue · pricesNotUpdatedSince({"count":2,"date":"Sep 10, 2026"})',
    );
  });

  it("prices a holding quoted the other way round", () => {
    const valuation = selectValuation({
      market: { USD: "60" },
      cost: { USD: "50" },
      units: { BTC: "0.001" },
      currency: "USD",
      date: "2026-09-30",
      today: "2026-09-26",
      prices: [pair("USD", "BTC", ["2026-09-25"])],
    });
    expect(valuation.priced.map((holding) => holding.currency)).toEqual([
      "BTC",
    ]);
    expect(stalePrices(valuation)).toEqual([]);
  });

  it("values at cost a holding whose only price is after the figure", () => {
    const later = {
      market: { USD: "50" },
      cost: { USD: "50" },
      units: { BTC: "0.001" },
      currency: "USD",
      today: "2026-09-26",
      prices: [pair("BTC", "USD", ["2017-10-05"])],
    };
    expect(
      selectValuation({ ...later, date: "2017-09-30" }).atCostNoPrice.length,
    ).toBe(1);
    // The account tree values at the latest price, whatever its date.
    expect(selectValuation(later).priced.length).toBe(1);
  });

  it("states the basis without a date while the prices are unknown", () => {
    const valuation = selectValuation({ ...EXAMPLE, prices: undefined });
    expect(valuation.priced).toEqual([]);
    expect(valuation.atCostNoPrice).toEqual([]);
    expect(valuation.valuesHoldings).toBe(true);
    expect(valuationStatus(valuation, t, "en")).toBe(
      'atMarketValue · notInTotalCount({"count":1})',
    );
  });

  it("claims no basis while the units read is unavailable", () => {
    const valuation = selectValuation({ ...EXAMPLE, units: undefined });
    expect(valuation.valuesHoldings).toBe(false);
    expect(valuation.priced).toEqual([]);
  });

  it("knows no cost basis while the cost read is unavailable", () => {
    const valuation = selectValuation({ ...EXAMPLE, cost: undefined });
    expect(valuation.cost).toBe(null);
    expect(valuation.unrealized).toBe(null);
    expect(costBasisLine(valuation, "USD", t)).toBe(null);
  });
});

describe("valuationStatus", () => {
  it("states the basis, then counts stale prices and what the total leaves out", () => {
    expect(valuationStatus(selectValuation(EXAMPLE), t, "en")).toBe(
      'atMarketValue · pricesNotUpdatedSince({"count":6,"date":"Sep 8, 2017"}) · notInTotalCount({"count":1})',
    );
  });

  it("says only the basis when every price is current", () => {
    const valuation = selectValuation({
      ...EXAMPLE,
      date: "2017-09-08",
      today: "2017-09-10",
    });
    expect(valuationStatus(valuation, t, "en")).toBe(
      'atMarketValue · notInTotalCount({"count":1})',
    );
  });

  it("counts holdings valued at cost for lack of a price", () => {
    const valuation = selectValuation({
      ...EXAMPLE,
      market: { USD: "1010" },
      cost: { USD: "1010" },
      units: { USD: "10", STARTUP: "1000" },
    });
    expect(valuationStatus(valuation, t, "en")).toBe(
      'atMarketValue · atCostNoPriceCount({"count":1})',
    );
  });

  it("has no line for a cash-only total, and the notes list mirrors it", () => {
    const cash = selectValuation({
      ...EXAMPLE,
      market: { USD: "100" },
      cost: { USD: "100" },
      units: { USD: "100" },
    });
    expect(valuationStatus(cash, t, "en")).toBe(null);
    expect(valuationNotes(cash, t, "en")).toEqual([]);
    expect(valuationNotes(selectValuation(EXAMPLE), t, "en")).toEqual([
      valuationStatus(selectValuation(EXAMPLE), t, "en"),
    ]);
  });
});

describe("isPriceStale", () => {
  const daily = series("2026-09-18", 20, 1);
  const monthly = series("2026-08-01", 10, 30);
  const managed = { commodity: "BTC", quote: "USD", freshness: "recent" };

  it("flags a daily price stopped 8 days ago", () => {
    expect(isPriceStale({ age: 8, managed: null, dates: daily })).toBe(true);
    expect(isPriceStale({ age: 7, managed: null, dates: daily })).toBe(false);
  });

  it("leaves a monthly price alone at 40 days, flags it past three gaps", () => {
    expect(isPriceStale({ age: 40, managed: null, dates: monthly })).toBe(
      false,
    );
    expect(isPriceStale({ age: 91, managed: null, dates: monthly })).toBe(true);
  });

  it("judges a managed feed by its own terms", () => {
    // A Friday close read on the Tuesday after a Monday holiday is not behind.
    expect(isPriceStale({ age: 4, managed, dates: daily })).toBe(false);
    expect(isPriceStale({ age: 7, managed, dates: daily })).toBe(false);
    expect(isPriceStale({ age: 8, managed, dates: daily })).toBe(true);
    const down = { ...managed, freshness: "unavailable" };
    expect(isPriceStale({ age: 1, managed: down, dates: daily })).toBe(true);
    expect(isPriceStale({ age: 0, managed: down, dates: daily })).toBe(false);
  });

  it("assumes a weekly cadence with fewer than three points", () => {
    const two = ["2026-01-01", "2026-06-01"];
    expect(priceCadenceDays(two)).toBe(7);
    expect(isPriceStale({ age: 21, managed: null, dates: two })).toBe(false);
    expect(isPriceStale({ age: 22, managed: null, dates: two })).toBe(true);
  });

  it("measures the cadence over the last ten prices", () => {
    const history = [
      ...series("2025-01-01", 5, 90),
      ...series("2026-09-01", 10, 1),
    ];
    expect(priceCadenceDays(history)).toBe(1);
  });
});

// w22/014: "Unrealized +" ended a line and "$10,823.44" began the next.
describe("costBasisLine at a line end", () => {
  it("never lets the gain's sign come apart from its symbol", () => {
    const line = costBasisLine(selectValuation(EXAMPLE), "USD", t) ?? "";
    expect(line.includes("+\u2060$10,823.44")).toBe(true);
    expect(line.includes("+$10,823.44")).toBe(false);
    // Otherwise the sentence reads as it did.
    expect(line.replace("\u2060", "")).toBe(
      'costBasisLine({"cost":"\u2066$106,826.05\u2069","gain":"\u2066+$10,823.44\u2069"})',
    );
  });
});

describe("costBasisLine", () => {
  it("shows the cost and the signed unrealized difference", () => {
    expect(costBasisLine(selectValuation(EXAMPLE), "USD", t)).toBe(
      'costBasisLine({"cost":"\u2066$106,826.05\u2069","gain":"\u2066+\u2060$10,823.44\u2069"})',
    );
  });

  it("signs a loss", () => {
    const valuation = selectValuation({
      ...EXAMPLE,
      market: { USD: "900" },
      cost: { USD: "1000" },
    });
    expect(costBasisLine(valuation, "USD", t)).toBe(
      'costBasisLine({"cost":"\u2066$1,000.00\u2069","gain":"\u2066-\u2060$100.00\u2069"})',
    );
  });

  it("says nothing when market and cost agree to the cent", () => {
    const valuation = selectValuation({
      ...EXAMPLE,
      market: { USD: "1000.004" },
      cost: { USD: "1000" },
    });
    expect(costBasisLine(valuation, "USD", t)).toBe(null);
  });

  // w23-routine/285: a cash-only total converts no costed holdings, so even if
  // market and cost come from different revisions it has no unrealized gain.
  it("returns null when the total values no holdings even if market and cost differ", () => {
    const cashAhead = selectValuation({
      market: { USD: "17108.51" },
      cost: { USD: "17096.17" },
      units: { USD: "17096.17" },
      unitsByCost: { "USD {}": "17096.17" },
      currency: "USD",
      date: "2026-12-08",
      today: "2026-12-08",
      prices: [],
    });
    expect(cashAhead.valuesHoldings).toBe(false);
    expect(costBasisLine(cashAhead, "USD", t)).toBe(null);

    const costAhead = selectValuation({
      market: { USD: "17093.51" },
      cost: { USD: "17108.51" },
      units: { USD: "17108.51" },
      unitsByCost: { "USD {}": "17108.51" },
      currency: "USD",
      date: "2026-12-08",
      today: "2026-12-08",
      prices: [],
    });
    expect(costAhead.valuesHoldings).toBe(false);
    expect(costBasisLine(costAhead, "USD", t)).toBe(null);
  });
});

describe("balanceNotes", () => {
  const rgagx = { currency: "RGAGX", number: 597.748, scale: 3 };

  it("states a units figure's value and the basis it was read at", () => {
    expect(
      balanceNotes(
        {
          kind: "units",
          units: rgagx,
          value: { amount: 48471.38532, basis: "market" },
          notInTotal: [],
        },
        "USD",
        t,
        "en",
      ),
    ).toEqual([`atMarket({"amount":"${isolateLtr("$48,471.39")}"})`]);
    expect(
      balanceNotes(
        {
          kind: "units",
          units: rgagx,
          value: { amount: 49049.66613, basis: "cost" },
          notInTotal: [],
        },
        "USD",
        t,
        "en",
      ),
    ).toEqual([`atCost({"amount":"${isolateLtr("$49,049.67")}"})`]);
  });

  it("names the cost-less remainder under a units figure's value (w21/278)", () => {
    expect(
      balanceNotes(
        {
          kind: "units",
          units: { currency: "ETH", number: 2.05, scale: 2 },
          value: { amount: 5000, basis: "market" },
          notInTotal: [{ currency: "ETH", number: 0.05, scale: 2 }],
        },
        "USD",
        t,
        "en",
      ),
    ).toEqual([
      `atMarket({"amount":"${isolateLtr("$5,000.00")}"})`,
      `notInTotal({"amounts":"${isolateLtr(`0.05${NBSP}ETH`)}"})`,
    ]);
  });

  it("adds a stale price warning under a units root (w21/279)", () => {
    const valuation = selectValuation({
      market: { USD: "1500" },
      units: { HOOL: "10" },
      currency: "USD",
      today: "2026-10-21",
      prices: [
        { base: "HOOL", quote: "USD", prices: [{ date: "2026-08-01" }] },
      ],
    });
    const notes = balanceNotes(
      {
        kind: "units",
        units: { currency: "HOOL", number: 10, scale: 0 },
        value: { amount: 1500, basis: "market" },
        notInTotal: [],
        valuation,
      },
      "USD",
      t,
      "en",
    );
    expect(notes.length).toBe(2);
    expect(notes[0]).toBe(`atMarket({"amount":"${isolateLtr("$1,500.00")}"})`);
    expect(notes[1]!.startsWith("pricesNotUpdatedSince(")).toBe(true);
  });

  it("claims no basis it does not know, and adds nothing to a figure with no value", () => {
    expect(
      balanceNotes(
        {
          kind: "units",
          units: rgagx,
          value: { amount: 48471.38532, basis: null },
          notInTotal: [],
        },
        "USD",
        t,
        "en",
      ),
    ).toEqual([]);
    expect(
      balanceNotes(
        {
          kind: "units",
          units: { currency: "VACHR", number: -13, scale: 0 },
          value: null,
          notInTotal: [],
        },
        "USD",
        t,
        "en",
      ),
    ).toEqual([]);
  });

  it("carries a total's valuation when it has one, else what it leaves out", () => {
    const valuation = selectValuation(EXAMPLE);
    expect(
      balanceNotes(
        {
          kind: "money",
          value: valuation.market,
          notInTotal: valuation.notInTotal,
          valuation,
        },
        "USD",
        t,
        "en",
      ),
    ).toEqual(valuationNotes(valuation, t, "en"));
    expect(
      balanceNotes(
        {
          kind: "money",
          value: 1,
          notInTotal: [
            { currency: "VACHR", number: -13, scale: 0 },
            { currency: "IRAUSD", number: 18000, scale: 0 },
          ],
        },
        "USD",
        t,
        "en",
      ),
    ).toEqual([
      `notInTotal({"amounts":"${isolateLtr(`-13${NBSP}VACHR`)}, ${isolateLtr(`18,000${NBSP}IRAUSD`)}"})`,
    ]);
    expect(
      balanceNotes({ kind: "money", value: 1, notInTotal: [] }, "USD", t, "en"),
    ).toEqual([]);
  });
});

// w21/124: a lot bought in EUR is valued at an EUR price, else at cost; the
// caption judged it by a USD price instead.
describe("a holding bought in a non-operating currency", () => {
  const veur = {
    market: { EUR: "550" },
    cost: { EUR: "500" },
    units: { VEUR: "10" },
    currency: "USD",
    date: "2026-10-21",
    today: "2026-10-21",
  };

  it("is priced by a price in its cost currency", () => {
    const valuation = selectValuation({
      ...veur,
      prices: [pair("VEUR", "EUR", ["2026-08-28"])],
    });
    expect(valuation.atCostNoPrice).toEqual([]);
    expect(valuation.priced.map((holding) => holding.priceDate)).toEqual([
      "2026-08-28",
    ]);
  });

  it("is at cost with only an operating-currency price", () => {
    const valuation = selectValuation({
      ...veur,
      market: { EUR: "500" },
      prices: [pair("VEUR", "USD", ["2026-08-28"])],
    });
    expect(valuation.priced).toEqual([]);
    expect(valuation.atCostNoPrice.map((holding) => holding.currency)).toEqual([
      "VEUR",
    ]);
  });

  it("keeps the operating-currency rule for a lot bought in it", () => {
    const valuation = selectValuation({
      ...veur,
      market: { USD: "600" },
      cost: { USD: "500" },
      prices: [pair("VEUR", "USD", ["2026-08-28"])],
    });
    expect(valuation.priced.map((holding) => holding.currency)).toEqual([
      "VEUR",
    ]);
  });
});

// w21/291: the Accounts root and the account detail read no `at_cost` map, so a
// holding priced in its cost currency was captioned "at cost (no price)" while
// Home showed it priced.
describe("a priced cost-currency holding without an at_cost read", () => {
  // 1000 USD cash and 10 VEUR bought at 50 EUR, priced 52 EUR on 2026-06-01:
  // at_value leaves the lot in EUR (520), which names its cost currency.
  const base = {
    market: { USD: "1000", EUR: "520" },
    units: { USD: "1000", VEUR: "10" },
    currency: "USD",
    today: "2026-10-21",
    prices: [pair("VEUR", "EUR", ["2026-06-01"])],
  };

  it("is priced, with its stale price warned, as Home shows it", () => {
    const valuation = selectValuation(base);
    expect(valuation.atCostNoPrice).toEqual([]);
    expect(valuation.priced.map((holding) => holding.currency)).toEqual([
      "VEUR",
    ]);
    expect(valuation.priced[0]?.priceDate).toBe("2026-06-01");
    expect(valuation.priced[0]?.stale).toBe(true);
    expect(valuationStatus(valuation, t, "en")).toBe(
      `atMarketValue · pricesNotUpdatedSince({"count":1,"date":"Jun 1, 2026"}) · notInTotalCount({"count":1})`,
    );
  });

  it("agrees with the same read given an at_cost map", () => {
    const withCost = selectValuation({
      ...base,
      cost: { USD: "1000", EUR: "500" },
    });
    expect(selectValuation(base).priced).toEqual(withCost.priced);
  });

  it("still calls a holding with no price in either currency at cost", () => {
    const valuation = selectValuation({
      ...base,
      market: { USD: "1000", EUR: "500" },
      prices: [],
    });
    expect(valuation.priced).toEqual([]);
    expect(valuation.atCostNoPrice.map((holding) => holding.currency)).toEqual([
      "VEUR",
    ]);
  });
});

// w21/554, w21/556: the `units_by_cost` read separates a commodity's own
// cost-less units from lots whose cost is held in it.
describe("a valuation read with units_by_cost", () => {
  const base = { currency: "USD", date: "2026-10-22", today: "2026-10-22" };

  it("lists a holding that is also another lot's cost currency, with its stale price (w21/554)", () => {
    const valuation = selectValuation({
      ...base,
      // 1 BTC {30000 USD} and 40 ETH {0.05 BTC}: the market map keeps 2 BTC.
      market: { USD: "60000", BTC: "2" },
      cost: { USD: "30000", BTC: "2" },
      units: { BTC: "1", ETH: "40" },
      unitsByCost: { "BTC {USD}": "1", "ETH {BTC}": "40" },
      prices: [
        pair("BTC", "USD", ["2026-08-01"]),
        pair("ETH", "BTC", ["2026-10-21"]),
      ],
    });
    expect(
      valuation.priced.map((h) => [h.currency, h.priceDate, h.stale]),
    ).toEqual([
      ["BTC", "2026-08-01", true],
      ["ETH", "2026-10-21", false],
    ]);
    expect(stalePrices(valuation).map((h) => h.currency)).toEqual(["BTC"]);
  });

  it("shows no phantom row for cash beside a lot bought in it (w21/554 margin)", () => {
    const valuation = selectValuation({
      ...base,
      market: { USD: "600", EUR: "-400.00" },
      cost: { USD: "600", EUR: "100" },
      units: { VEUR: "10", EUR: "-400.00" },
      unitsByCost: { "VEUR {EUR}": "10", "EUR {}": "-400.00" },
      prices: [
        pair("VEUR", "EUR", ["2026-10-20"]),
        pair("EUR", "USD", ["2026-06-01"]),
      ],
    });
    expect(valuation.priced.map((h) => h.currency)).toEqual(["VEUR"]);
    expect(valuation.atCostNoPrice).toEqual([]);
  });

  it("does not take cash in another currency for a cost currency (w21/556)", () => {
    const valuation = selectValuation({
      ...base,
      currency: "EUR",
      market: { EUR: "1800", USD: "500.00" },
      cost: { EUR: "1800", USD: "500.00" },
      units: { VTI: "10", USD: "500.00" },
      unitsByCost: { "VTI {EUR}": "10", "USD {}": "500.00" },
      prices: [pair("VTI", "USD", ["2026-10-21"])],
    });
    expect(valuation.priced).toEqual([]);
    expect(valuation.atCostNoPrice.map((h) => h.currency)).toEqual(["VTI"]);
  });

  it("keeps cash that is also a lot's cost currency as that lot's price currency", () => {
    const valuation = selectValuation({
      ...base,
      currency: "EUR",
      market: { EUR: "2300" },
      cost: { EUR: "2300" },
      units: { VTI: "10", EUR: "500.00" },
      unitsByCost: { "VTI {EUR}": "10", "EUR {}": "500.00" },
      prices: [pair("VTI", "EUR", ["2026-10-21"])],
    });
    expect(valuation.priced.map((h) => h.currency)).toEqual(["VTI"]);
  });

  // w23-routine/248: cost currencies belong to their own lots, not a global pool.
  it("isolates an unpriced EUR-cost lot from another holding's USD cost currency (w23-routine/248)", () => {
    const valuation = selectValuation({
      market: { EUR: "10.00", USD: "60000" },
      cost: { EUR: "10.00", USD: "30000" },
      units: { QAMIRROR: "1", BTC: "1" },
      unitsByCost: { "QAMIRROR {EUR}": "1", "BTC {USD}": "1" },
      currency: "USD",
      today: "2026-12-06",
      prices: [
        pair("QAMIRROR", "USD", ["2026-07-15", "2026-08-20", "2026-12-31"]),
        pair("BTC", "USD", ["2026-12-05"]),
      ],
    });
    expect(
      valuation.priced.map((h) => [
        h.currency,
        h.costCurrency,
        h.number,
        h.priceDate,
      ]),
    ).toEqual([["BTC", "USD", 1, "2026-12-05"]]);
    expect(
      valuation.atCostNoPrice.map((h) => [
        h.currency,
        h.costCurrency,
        h.number,
      ]),
    ).toEqual([["QAMIRROR", "EUR", 1]]);
  });

  it("splits mixed-cost lots of the same commodity by cost currency (w23-routine/248)", () => {
    // Repro ledger shape: Home/Accounts Assets and Assets:Mixed.
    const portfolio = selectValuation({
      market: { USD: "840.00", EUR: "5980.00" },
      cost: { USD: "800.00", EUR: "5980.00" },
      units: { QAMIRROR: "1", VTI: "31", VEUR: "10", EUR: "50.00" },
      unitsByCost: {
        "QAMIRROR {EUR}": "1",
        "VTI {EUR}": "27",
        "VTI {USD}": "4",
        "VEUR {EUR}": "10",
        "EUR {}": "50.00",
      },
      currency: "USD",
      today: "2026-12-06",
      prices: [
        pair("QAMIRROR", "USD", ["2026-07-15", "2026-08-20", "2026-12-31"]),
        pair("VTI", "USD", ["2026-10-21"]),
      ],
    });
    expect(
      portfolio.priced.map((h) => [
        h.currency,
        h.costCurrency,
        h.number,
        h.priceDate,
        h.stale,
      ]),
    ).toEqual([["VTI", "USD", 4, "2026-10-21", true]]);
    expect(
      portfolio.atCostNoPrice.map((h) => [
        h.currency,
        h.costCurrency,
        h.number,
      ]),
    ).toEqual([
      ["QAMIRROR", "EUR", 1],
      ["VTI", "EUR", 27],
      ["VEUR", "EUR", 10],
    ]);

    // Single mixed-cost account (Assets:Mixed) reports both priced USD lot and
    // unpriced EUR lot in the status line.
    const mixed = selectValuation({
      market: { EUR: "1020.00", USD: "840.00" },
      units: { VTI: "9", EUR: "50.00" },
      unitsByCost: { "VTI {EUR}": "5", "VTI {USD}": "4", "EUR {}": "50.00" },
      currency: "USD",
      date: "2026-12-06",
      today: "2026-12-06",
      prices: [pair("VTI", "USD", ["2026-10-21"])],
    });
    expect(
      mixed.priced.map((h) => [h.currency, h.costCurrency, h.number]),
    ).toEqual([["VTI", "USD", 4]]);
    expect(
      mixed.atCostNoPrice.map((h) => [h.currency, h.costCurrency, h.number]),
    ).toEqual([["VTI", "EUR", 5]]);
    expect(valuationStatus(mixed, t, "en")).toBe(
      'atMarketValue · pricesNotUpdatedSince({"count":1,"date":"Oct 21, 2026"}) · atCostNoPriceCount({"count":1}) · notInTotalCount({"count":1})',
    );
  });

  it("matches managed feeds and exact decimals per lot (w23-routine/248)", () => {
    const valuation = selectValuation({
      market: { USD: "1000", EUR: "500" },
      units: { VTI: "9", ETH: "1.234567890123456789" },
      unitsByCost: {
        "VTI {USD}": "4",
        "VTI {EUR}": "5",
        "ETH {USD}": "1.234567890123456789",
      },
      currency: "USD",
      today: "2026-12-06",
      prices: [
        pair("VTI", "USD", ["2026-12-05"]),
        pair("VTI", "EUR", ["2026-12-05"]),
      ],
      managed: [{ commodity: "VTI", quote: "USD", freshness: "recent" }],
    });
    expect(
      valuation.priced.map((h) => [h.currency, h.costCurrency, h.managed]),
    ).toEqual([
      ["VTI", "USD", true],
      ["VTI", "EUR", false],
    ]);
    expect(valuation.atCostNoPrice).toEqual([
      {
        currency: "ETH",
        costCurrency: "USD",
        number: 1.2345678901234567,
        scale: 18,
        exact: "1.234567890123456789",
      },
    ]);
  });
});

describe("valuationStatus counts in the language's digits (w21/1020)", () => {
  const countOnly = (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${params.count}` : key;
  const heldOut = {
    ...selectValuation({
      market: { USD: "5", VACHR: "-13" },
      units: { USD: "5", VACHR: "-13" },
      currency: "USD",
      today: "2026-10-22",
      prices: [],
    }),
  };

  it("prints the not-in-total count in Persian digits in fa", () => {
    expect(valuationStatus(heldOut, countOnly, "fa")).toBe("notInTotalCount ۱");
  });

  it("prints the at-cost count in Persian digits in fa", () => {
    const atCost = selectValuation({
      market: { USD: "1010" },
      cost: { USD: "1010" },
      units: { USD: "10", STARTUP: "1000" },
      currency: "USD",
      today: "2026-10-22",
      prices: [],
    });
    expect(valuationStatus(atCost, countOnly, "fa")).toBe(
      "atMarketValue، atCostNoPriceCount ۱",
    );
  });

  it("leaves Latin digits alone in en", () => {
    expect(valuationStatus(heldOut, countOnly, "en")).toBe("notInTotalCount 1");
  });
});

// w23-routine/388: Persian's zero `۰` is a dot at mid height, so the middle
// dot beside a count read as one: Home said "۱۰ به بهای تمام‌شده" (ten at cost)
// for one holding. Persian joins the parts with its list comma instead.
describe("valuationStatus separates its parts the language's way", () => {
  const translator =
    (catalog: unknown) => (key: string, params?: Record<string, unknown>) => {
      const value = (catalog as Record<string, unknown>)[key];
      const text =
        typeof value === "object" && value !== null
          ? (value as Record<string, string>)[
              params?.count === 1 ? "one" : "other"
            ]
          : String(value);
      return text.replace(/{{(\w+)}}/g, (_match, name: string) =>
        String(params?.[name]),
      );
    };
  // One lot held at cost with no price, and one commodity with no cost.
  const lot = selectValuation({
    market: { USD: "1010", VACHR: "-13" },
    cost: { USD: "1010", VACHR: "-13" },
    units: { USD: "10", STARTUP: "1000", VACHR: "-13" },
    currency: "USD",
    today: "2026-12-12",
    prices: [],
  });

  it("joins them with the Persian comma in fa, no dot beside a digit", () => {
    const status = valuationStatus(lot, translator(fa), "fa");
    expect(status).toBe(
      "به ارزش بازار، ۱ به بهای تمام‌شده (بدون قیمت)، ۱ خارج از جمع",
    );
    expect(status?.includes("·")).toBe(false);
  });

  it("keeps the middle dot in en and de", () => {
    expect(valuationStatus(lot, translator(en), "en")).toBe(
      "At market value · 1 at cost (no price) · 1 not in total",
    );
    expect(valuationStatus(lot, translator(de), "de")).toBe(
      "Zum Marktwert · 1 zu Anschaffungskosten (ohne Preis) · 1 nicht in der Summe",
    );
  });
});

import {
  resolveNetWorthFootnote,
  selectNetWorthSeries,
  selectAssetsSeries,
  selectLiabilitiesSeries,
  selectSeriesValuation,
  type SettledCostBasisState,
} from "../select-balance-sheet-series";
import {
  BalanceSheetBasisQuery,
  BalanceSheetQuery,
} from "@/generated-graphql/graphql";

type Point = { date: string; balance: Record<string, number | string> };

function createBalanceSheet(sections: {
  netWorthData?: Point[];
  assetsData?: Point[];
  liabilitiesData?: Point[];
}): BalanceSheetQuery {
  return {
    getLedgerBalanceSheet: {
      netWorthData: [],
      assetsData: [],
      liabilitiesData: [],
      ...sections,
    },
  } as unknown as BalanceSheetQuery;
}

describe("selectNetWorthSeries", () => {
  it("returns an empty array when data is undefined", () => {
    expect(selectNetWorthSeries("USD", undefined)).toEqual([]);
  });

  it("returns an empty array when the section is empty", () => {
    expect(selectNetWorthSeries("USD", createBalanceSheet({}))).toEqual([]);
  });

  it("converts points to a series in the active currency", () => {
    const data = createBalanceSheet({
      netWorthData: [
        { date: "2025-01-31", balance: { USD: 1000 } },
        { date: "2025-02-28", balance: { USD: 1500 } },
      ],
    });
    expect(selectNetWorthSeries("USD", data)).toEqual([
      { date: "2025-01-31", value: 1000 },
      { date: "2025-02-28", value: 1500 },
    ]);
  });

  it("keeps one (most recent) point per month, sorted ascending", () => {
    const data = createBalanceSheet({
      netWorthData: [
        { date: "2025-02-10", balance: { USD: 1200 } },
        { date: "2025-02-28", balance: { USD: 1500 } },
        { date: "2025-01-31", balance: { USD: 1000 } },
      ],
    });
    expect(selectNetWorthSeries("USD", data)).toEqual([
      { date: "2025-01-31", value: 1000 },
      { date: "2025-02-28", value: 1500 },
    ]);
  });
});

describe("selectAssetsSeries", () => {
  it("returns an empty array when data is undefined", () => {
    expect(selectAssetsSeries("USD", undefined)).toEqual([]);
  });

  it("reads the active currency and coerces string amounts", () => {
    const data = createBalanceSheet({
      assetsData: [
        { date: "2025-03-31", balance: { EUR: "2500.50", USD: 10 } },
      ],
    });
    expect(selectAssetsSeries("EUR", data)).toEqual([
      { date: "2025-03-31", value: 2500.5 },
    ]);
  });
});

describe("selectLiabilitiesSeries", () => {
  it("returns an empty array when data is undefined", () => {
    expect(selectLiabilitiesSeries("USD", undefined)).toEqual([]);
  });

  // Beancount keeps liabilities negative; the chart plots them as-is so growing
  // debt trends downward.
  it("keeps liabilities signed (negative)", () => {
    const data = createBalanceSheet({
      liabilitiesData: [
        { date: "2025-01-31", balance: { USD: -4000 } },
        { date: "2025-02-28", balance: { USD: -5000 } },
      ],
    });
    expect(selectLiabilitiesSeries("USD", data)).toEqual([
      { date: "2025-01-31", value: -4000 },
      { date: "2025-02-28", value: -5000 },
    ]);
  });

  // w21/058: USD history read as EUR made net worth "crash" 98% at the first
  // EUR posting.
  it("reads a point without the active currency as zero, not its USD", () => {
    const data = createBalanceSheet({
      liabilitiesData: [{ date: "2025-01-31", balance: { USD: -1200 } }],
    });
    expect(selectLiabilitiesSeries("EUR", data)).toEqual([
      { date: "2025-01-31", value: 0 },
    ]);
  });
});

describe("selectSeriesValuation", () => {
  // The latest two net-worth points of `open_ledger/example`, as the API
  // returned them on 2026-09-26, in all three reads.
  const market = createBalanceSheet({
    netWorthData: [
      { date: "2017-08-31", balance: { USD: "115457.9812", VACHR: "-18" } },
      { date: "2017-09-30", balance: { USD: "117649.48828", VACHR: "-13" } },
    ],
  });
  const basis = {
    cost: {
      netWorthData: [
        { date: "2017-09-30", balance: { USD: "106826.04944", VACHR: "-13" } },
      ],
      assetsData: [],
      liabilitiesData: [],
    },
    units: {
      netWorthData: [
        {
          date: "2017-09-30",
          balance: { USD: "906.58", VACHR: "-13", RGAGX: "597.748" },
        },
      ],
      assetsData: [],
      liabilitiesData: [],
    },
  } as unknown as BalanceSheetBasisQuery;
  const prices = [
    { base: "RGAGX", quote: "USD", prices: [{ date: "2017-09-08" }] },
  ];

  it("measures the latest market point against the same point at cost", () => {
    const valuation = selectSeriesValuation(
      "USD",
      "netWorthData",
      market,
      basis,
      prices,
      "2026-09-26",
    );
    expect(valuation.market).toBe(117649.48828);
    expect(valuation.cost).toBe(106826.04944);
    expect(valuation.priced.map((holding) => holding.currency)).toEqual([
      "RGAGX",
    ]);
    expect(valuation.priced[0]?.priceDate).toBe("2017-09-08");
    // Dated against its own 2017-09-30 point, not only against today.
    expect(valuation.priced[0]?.stale).toBe(true);
    expect(valuation.notInTotal).toEqual([
      { currency: "VACHR", number: -13, scale: 0 },
    ]);
  });

  it("measures price age against today, not the month-end of the last activity (w21/209)", () => {
    // Nothing dated October: the series ends at 2026-09-30, five days after
    // the last price, but the price is 26 days old on 2026-10-21 and the
    // Accounts tree says so.
    const idle = createBalanceSheet({
      netWorthData: [{ date: "2026-09-30", balance: { USD: "35714.29" } }],
    });
    const idleBasis = {
      cost: {
        netWorthData: [{ date: "2026-09-30", balance: { USD: "30000.00" } }],
        assetsData: [],
        liabilitiesData: [],
      },
      units: {
        netWorthData: [
          { date: "2026-09-30", balance: { USD: "0", QAETH: "0.5" } },
        ],
        assetsData: [],
        liabilitiesData: [],
      },
    } as unknown as BalanceSheetBasisQuery;
    const idlePrices = [
      {
        base: "QAETH",
        quote: "USD",
        prices: [{ date: "2026-08-04" }, { date: "2026-09-25" }],
      },
    ];
    const valuation = selectSeriesValuation(
      "USD",
      "netWorthData",
      idle,
      idleBasis,
      idlePrices,
      "2026-10-21",
    );
    expect(valuation.priced[0]?.priceDate).toBe("2026-09-25");
    expect(valuation.priced[0]?.stale).toBe(true);
  });

  it("knows no cost and no holdings until the basis read lands", () => {
    const valuation = selectSeriesValuation(
      "USD",
      "netWorthData",
      market,
      undefined,
      prices,
      "2026-09-26",
    );
    expect(valuation.cost).toBe(null);
    expect(valuation.valuesHoldings).toBe(false);
    // What the total leaves out is read from the market figure alone.
    expect(valuation.notInTotal.length).toBe(1);
  });

  it("reads a curve with no points as an empty total", () => {
    const valuation = selectSeriesValuation(
      "USD",
      "liabilitiesData",
      market,
      basis,
      prices,
      "2026-09-26",
    );
    expect(valuation.market).toBe(0);
    expect(valuation.cost).toBe(null);
    expect(valuation.valuesHoldings).toBe(false);
    expect(valuation.notInTotal).toEqual([]);
  });
});

// w21/665: a lot bought next month made today's caption and footnote describe
// November's holdings while the chart ended today.
describe("selectSeriesValuation: entries booked for later months", () => {
  const point = (date: string, usd: number, voo = 0): Point => ({
    date,
    balance: voo ? { USD: usd, VOO: voo } : { USD: usd },
  });
  const market = createBalanceSheet({
    netWorthData: [point("2026-10-31", 12000), point("2026-11-30", 17081.51)],
  });
  const basis = {
    cost: {
      netWorthData: [point("2026-10-31", 12000), point("2026-11-30", 16881.51)],
      assetsData: [],
      liabilitiesData: [],
    },
    units: {
      netWorthData: [
        point("2026-10-31", 12000),
        point("2026-11-30", 12000, 10),
      ],
      assetsData: [],
      liabilitiesData: [],
    },
  } as unknown as BalanceSheetBasisQuery;

  it("reads market, cost and units at today's month, not the later one", () => {
    const valuation = selectSeriesValuation(
      "USD",
      "netWorthData",
      market,
      basis,
      [],
      "2026-10-22",
    );
    expect(valuation.market).toBe(12000);
    expect(valuation.cost).toBe(12000);
    expect(valuation.priced).toEqual([]);
  });

  it("reads the later point once its month arrives", () => {
    const valuation = selectSeriesValuation(
      "USD",
      "netWorthData",
      market,
      basis,
      [],
      "2026-11-02",
    );
    expect(valuation.market).toBe(17081.51);
    expect(valuation.cost).toBe(16881.51);
  });
});

// w23-routine/249: omitting `date: today` admitted future-dated price
// directives, reporting "Price Dec 31, 2026" and hiding stale active prices.
describe("selectSeriesValuation: future-dated prices", () => {
  const today = "2026-12-06";
  const market = createBalanceSheet({
    netWorthData: [{ date: "2026-08-31", balance: { EUR: "99.00" } }],
  });
  const basis = {
    cost: {
      netWorthData: [{ date: "2026-08-31", balance: { EUR: "10.00" } }],
      assetsData: [],
      liabilitiesData: [],
    },
    units: {
      netWorthData: [{ date: "2026-08-31", balance: { QACUTOFF: "1" } }],
      assetsData: [],
      liabilitiesData: [],
    },
    byCost: {
      netWorthData: [
        { date: "2026-08-31", balance: { "QACUTOFF {EUR}": "1" } },
      ],
      assetsData: [],
      liabilitiesData: [],
    },
  } as unknown as BalanceSheetBasisQuery;

  it("ignores a price dated after today and keeps the older stale price", () => {
    const prices = [
      {
        base: "QACUTOFF",
        quote: "EUR",
        prices: [
          { date: "2026-07-15" },
          { date: "2026-08-20" },
          { date: "2026-12-31" },
        ],
      },
    ];
    const valuation = selectSeriesValuation(
      "USD",
      "netWorthData",
      market,
      basis,
      prices,
      today,
    );
    expect(valuation.priced.map((holding) => holding.currency)).toEqual([
      "QACUTOFF",
    ]);
    expect(valuation.priced[0]?.priceDate).toBe("2026-08-20");
    expect(valuation.priced[0]?.stale).toBe(true);
    expect(valuation.atCostNoPrice).toEqual([]);

    // Once today reaches the scheduled price date, that price becomes active.
    const onPriceDate = selectSeriesValuation(
      "USD",
      "netWorthData",
      market,
      basis,
      prices,
      "2026-12-31",
    );
    expect(onPriceDate.priced[0]?.priceDate).toBe("2026-12-31");
    expect(onPriceDate.priced[0]?.stale).toBe(false);
  });

  it("leaves a holding at cost when its only price is dated after today", () => {
    const valuation = selectSeriesValuation(
      "USD",
      "netWorthData",
      createBalanceSheet({
        netWorthData: [{ date: "2026-08-31", balance: { EUR: "10.00" } }],
      }),
      basis,
      [{ base: "QACUTOFF", quote: "EUR", prices: [{ date: "2026-12-31" }] }],
      today,
    );
    expect(valuation.priced).toEqual([]);
    expect(valuation.atCostNoPrice).toEqual([
      { currency: "QACUTOFF", costCurrency: "EUR", number: 1, scale: 0 },
    ]);
  });
});

// w23-routine/285: BalanceSheet and BalanceSheetBasis refetch independently.
describe("resolveNetWorthFootnote", () => {
  const t = (key: string, params?: Record<string, unknown>) =>
    params ? `${key}(${JSON.stringify(params)})` : key;
  const scope = "open_ledger/example|USD|en|2026-12-08";
  const prices = [
    { base: "RGAGX", quote: "USD", prices: [{ date: "2026-12-07" }] },
  ];
  const makeValuation = (marketUsd: string, costUsd: string) =>
    selectSeriesValuation(
      "USD",
      "netWorthData",
      createBalanceSheet({
        netWorthData: [{ date: "2026-12-08", balance: { USD: marketUsd } }],
      }),
      {
        cost: {
          netWorthData: [{ date: "2026-12-08", balance: { USD: costUsd } }],
          assetsData: [],
          liabilitiesData: [],
        },
        units: {
          netWorthData: [
            { date: "2026-12-08", balance: { USD: "900", RGAGX: "500" } },
          ],
          assetsData: [],
          liabilitiesData: [],
        },
        byCost: {
          netWorthData: [
            {
              date: "2026-12-08",
              balance: { "USD {}": "900", "RGAGX {USD}": "500" },
            },
          ],
          assetsData: [],
          liabilitiesData: [],
        },
      } as unknown as BalanceSheetBasisQuery,
      prices,
      "2026-12-08",
    );

  it("holds the last settled footnote while either read is in flight, then updates once both settle", () => {
    const empty: SettledCostBasisState = { scope, footnote: undefined };
    const settled = resolveNetWorthFootnote(empty, {
      scope,
      valuation: makeValuation("117649.49", "106826.05"),
      currency: "USD",
      t,
      marketLoading: false,
      basisLoading: false,
      marketError: undefined,
      basisError: undefined,
    });
    expect(settled.footnote).toBe(
      'costBasisLine({"cost":"\u2066$106,826.05\u2069","gain":"\u2066+\u2060$10,823.44\u2069"})',
    );

    // Market returns +$15 before basis settles: keep the settled footnote
    // instead of shifting unrealized gain to +$10,838.44.
    const marketAhead = resolveNetWorthFootnote(settled, {
      scope,
      valuation: makeValuation("117664.49", "106826.05"),
      currency: "USD",
      t,
      marketLoading: false,
      basisLoading: true,
      marketError: undefined,
      basisError: undefined,
    });
    expect(marketAhead.footnote).toBe(settled.footnote);

    // Basis returns +$15 before market settles: keep the settled footnote
    // instead of shifting unrealized gain to +$10,808.44.
    const basisAhead = resolveNetWorthFootnote(settled, {
      scope,
      valuation: makeValuation("117649.49", "106841.05"),
      currency: "USD",
      t,
      marketLoading: true,
      basisLoading: false,
      marketError: undefined,
      basisError: undefined,
    });
    expect(basisAhead.footnote).toBe(settled.footnote);

    // Once both reads settle, update to the matched cost and gain.
    const resettled = resolveNetWorthFootnote(marketAhead, {
      scope,
      valuation: makeValuation("117664.49", "106841.05"),
      currency: "USD",
      t,
      marketLoading: false,
      basisLoading: false,
      marketError: undefined,
      basisError: undefined,
    });
    expect(resettled.footnote).toBe(
      'costBasisLine({"cost":"\u2066$106,841.05\u2069","gain":"\u2066+\u2060$10,823.44\u2069"})',
    );
  });

  it("omits the footnote when either read errors rather than pairing stale and fresh snapshots", () => {
    const settled = resolveNetWorthFootnote(
      { scope, footnote: undefined },
      {
        scope,
        valuation: makeValuation("117649.49", "106826.05"),
        currency: "USD",
        t,
        marketLoading: false,
        basisLoading: false,
        marketError: undefined,
        basisError: undefined,
      },
    );
    expect(settled.footnote).toBeTruthy();

    const onBasisError = resolveNetWorthFootnote(settled, {
      scope,
      valuation: makeValuation("117664.49", "106826.05"),
      currency: "USD",
      t,
      marketLoading: false,
      basisLoading: false,
      marketError: undefined,
      basisError: new Error("basis failed"),
    });
    expect(onBasisError.footnote).toBe(undefined);

    const onMarketError = resolveNetWorthFootnote(settled, {
      scope,
      valuation: makeValuation("117649.49", "106841.05"),
      currency: "USD",
      t,
      marketLoading: false,
      basisLoading: false,
      marketError: new Error("market failed"),
      basisError: undefined,
    });
    expect(onMarketError.footnote).toBe(undefined);
  });

  it("drops a retained footnote immediately when the ledger or currency scope changes", () => {
    const settled = resolveNetWorthFootnote(
      { scope, footnote: undefined },
      {
        scope,
        valuation: makeValuation("117649.49", "106826.05"),
        currency: "USD",
        t,
        marketLoading: false,
        basisLoading: false,
        marketError: undefined,
        basisError: undefined,
      },
    );
    const otherScope = "owner/cash-only|USD|en|2026-12-08";
    const switchedWhileLoading = resolveNetWorthFootnote(settled, {
      scope: otherScope,
      valuation: makeValuation("17108.51", "17108.51"),
      currency: "USD",
      t,
      marketLoading: true,
      basisLoading: true,
      marketError: undefined,
      basisError: undefined,
    });
    expect(switchedWhileLoading).toEqual({
      scope: otherScope,
      footnote: undefined,
    });
  });
});

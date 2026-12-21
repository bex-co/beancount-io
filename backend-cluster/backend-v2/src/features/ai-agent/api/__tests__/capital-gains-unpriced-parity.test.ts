import "reflect-metadata";

import {
  capitalGainsSurfaces,
  leg,
  transaction,
} from "./capital-gains-surfaces";

jest.mock("@/features/ledger/utils/authorize-ledger", () => ({
  ...jest.requireActual("@/features/ledger/utils/authorize-ledger"),
  authorizeLedger: jest.fn().mockResolvedValue({}),
}));

/**
 * w1/308. A sale to cash written without `@` books its gain through the
 * income leg, but the capital-gains report skipped every reduction without
 * a price, so its total no longer tied to the booked gains and a ledger
 * with only that sale read as no sales at all. Every hosted surface now
 * lists it in `unpriced_reductions`, as `bea report capital-gains` does;
 * the own-account transfer, which takes the shares back in within its
 * transaction, stays unlisted. The stub answers the journal with the
 * note's repro: buy 10 AAPL at 150 USD, move 2 to another account, sell 3
 * at 170 USD, then sell 5 for 900 USD with no price.
 *
 * w1/634. A stock-for-stock merger and a ticker change, whose every posting
 * is a lot held at cost, book no gain either, so no surface lists them, as
 * `bea report capital-gains` does not since w1/633. They sit in their own
 * account in 2025, after the note's repro.
 */
const lot = { number: "150.00", currency: "USD", date: "2024-01-10" };
const unpricedSale = transaction("9f1c0d2e", "2024-03-11", "Sell", [
  { ...leg("Assets:Broker", "-5", "AAPL"), cost: lot },
  leg("Assets:Bank", "900.00", "USD"),
  leg("Income:Gains", "-150.00", "USD"),
]);
const pricedSale = transaction("51aa7b03", "2024-03-10", "Sell", [
  {
    ...leg("Assets:Broker", "-3", "AAPL"),
    cost: lot,
    price: { number: "170.00", currency: "USD" },
  },
  leg("Assets:Bank", "510.00", "USD"),
  leg("Income:Gains", "-60.00", "USD"),
]);
const ownTransfer = transaction("0c3d4e5f", "2024-02-01", "Transfer", [
  { ...leg("Assets:Broker", "-2", "AAPL"), cost: lot },
  { ...leg("Assets:Broker2", "2", "AAPL"), cost: lot },
]);
const buy = transaction("7e8f9a0b", "2024-01-10", "Buy", [
  { ...leg("Assets:Broker", "10", "AAPL"), cost: lot },
  leg("Assets:Bank", "-1500.00", "USD"),
]);
const exchangeLot = { number: "100.00", currency: "USD", date: "2025-01-02" };
const exchangeBuy = transaction("3b4c5d6e", "2025-01-02", "Buy", [
  { ...leg("Assets:Exchange", "10", "OLDCO"), cost: exchangeLot },
  { ...leg("Assets:Exchange", "4", "VTI"), cost: exchangeLot },
  leg("Assets:Bank", "-1400.00", "USD"),
]);
const merger = transaction("6f7a8b9c", "2025-08-01", "Merger", [
  { ...leg("Assets:Exchange", "-10", "OLDCO"), cost: exchangeLot },
  {
    ...leg("Assets:Exchange", "5", "NEWCO"),
    cost: { ...exchangeLot, number: "200.00" },
  },
]);
const tickerChange = transaction("d0e1f2a3", "2025-08-02", "Ticker change", [
  { ...leg("Assets:Exchange", "-4", "VTI"), cost: exchangeLot },
  { ...leg("Assets:Exchange", "4", "VTX"), cost: exchangeLot },
]);

/**
 * Newest first, as the ledger's journal answers; `2024-03` keeps both sales
 * and `2025-08` both exchanges.
 */
function journal(time: string | undefined) {
  if (time === undefined) {
    return [
      tickerChange,
      merger,
      exchangeBuy,
      unpricedSale,
      pricedSale,
      ownTransfer,
      buy,
    ];
  }
  if (time === "2025-08") return [tickerChange, merger];
  return time === "2024-03" ? [unpricedSale, pricedSale] : [];
}

const PRICED_ROW = {
  account: "Assets:Broker",
  commodity: "AAPL",
  acquired: "2024-01-10",
  label: null,
  sold: "2024-03-10",
  held_days: 60,
  long_held: false,
  quantity: { number: "3", currency: "AAPL" },
  proceeds: { number: "510", currency: "USD" },
  basis: { number: "450", currency: "USD" },
  gain: { number: "60", currency: "USD" },
};
const UNPRICED = {
  date: "2024-03-11",
  entry_hash: "9f1c0d2e",
  account: "Assets:Broker",
  commodity: "AAPL",
  acquired: "2024-01-10",
  label: null,
  quantity: { number: "5", currency: "AAPL" },
  cost: { number: "150", currency: "USD" },
};
const NO_TOTALS = {
  one_year_or_less: {},
  more_than_one_year: {},
  holding_unknown: {},
};

describe("capital gains with a sale written without a price", () => {
  // One schema per suite: type-graphql's metadata is process-wide.
  let f: Awaited<ReturnType<typeof capitalGainsSurfaces>>;
  beforeAll(async () => {
    f = await capitalGainsSurfaces(journal);
  });
  afterAll(async () => {
    await f.close();
  });

  it.each([
    ["the whole ledger", {}],
    ["the month of both sales", { time: "2024-03" }],
  ])(
    "list the unpriced sale beside the priced row on REST, MCP and GraphQL for %s",
    async (_, query: Record<string, string>) => {
      const expected = {
        rows: [PRICED_ROW],
        totals: { ...NO_TOTALS, one_year_or_less: { USD: "60" } },
        unpriced_reductions: [UNPRICED],
        lots_dated_after_sale: [],
      };
      const surfaces = await f.gains(query);
      expect(surfaces.rest).toEqual(expected);
      expect(surfaces.mcp).toEqual(expected);
      expect(surfaces.graphql).toEqual(expected);
    },
  );

  it("list it on every surface when it is the only sale in range", async () => {
    const expected = {
      rows: [],
      totals: NO_TOTALS,
      unpriced_reductions: [UNPRICED],
      lots_dated_after_sale: [],
    };
    const surfaces = await f.gains({
      fromDate: "2024-03-11",
      toDate: "2024-03-11",
    });
    expect(surfaces.rest).toEqual(expected);
    expect(surfaces.mcp).toEqual(expected);
    expect(surfaces.graphql).toEqual(expected);
  });

  it("list nothing for the account the transfer moved shares into", async () => {
    const expected = {
      rows: [],
      totals: NO_TOTALS,
      unpriced_reductions: [],
      lots_dated_after_sale: [],
    };
    const surfaces = await f.gains({ account: "Assets:Broker2" });
    expect(surfaces.rest).toEqual(expected);
    expect(surfaces.mcp).toEqual(expected);
    expect(surfaces.graphql).toEqual(expected);
  });

  it.each([
    ["the account that holds them", { account: "Assets:Exchange" }],
    ["the month of both", { time: "2025-08" }],
    ["the merger's day", { fromDate: "2025-08-01", toDate: "2025-08-01" }],
    [
      "the ticker change's day",
      { fromDate: "2025-08-02", toDate: "2025-08-02" },
    ],
  ])(
    "list neither a merger nor a ticker change on REST, MCP and GraphQL for %s",
    async (_, query: Record<string, string>) => {
      const expected = {
        rows: [],
        totals: NO_TOTALS,
        unpriced_reductions: [],
        lots_dated_after_sale: [],
      };
      const surfaces = await f.gains(query);
      expect(surfaces.rest).toEqual(expected);
      expect(surfaces.mcp).toEqual(expected);
      expect(surfaces.graphql).toEqual(expected);
    },
  );
});

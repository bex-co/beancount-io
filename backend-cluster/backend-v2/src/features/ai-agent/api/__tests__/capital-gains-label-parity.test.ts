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
 * w1/408. A lot label (`{100.00 USD, "grant-1"}`) is how Beancount tells
 * apart lots with the same cost and date, such as two RSU grants vested on
 * one day. `bea report capital-gains` names it since w1/407, but REST, the
 * MCP resource and GraphQL built their rows without it, so the two grants'
 * sales came back as identical rows. Every surface now carries `label`
 * (null without one) on each row and each unpriced reduction. The stub
 * answers the journal with w1/407's repro — one priced sale from each grant
 * and a later sale of grant-1 without a price — plus a `"NONE"`-booked
 * account whose sale names only `{100.00 USD}`, which only the labelled lot
 * there matches (its cost date is `""`, as the ledger service answers it).
 */
const grant = (label: string | null, number = "100.00") => ({
  number,
  currency: "USD",
  date: "2024-02-01",
  label,
});
const price = { number: "120.00", currency: "USD" };
const vest = (
  hash: string,
  account: string,
  label: string | null,
  number?: string,
) =>
  transaction(hash, "2024-02-01", "Vest", [
    { ...leg(account, "2", "HOOL"), cost: grant(label, number) },
    leg("Income:Comp", "-200.00", "USD"),
  ]);
const pricedSale = transaction("5a1e0001", "2024-03-01", "Sell", [
  { ...leg("Assets:Broker", "-1", "HOOL"), cost: grant("grant-1"), price },
  { ...leg("Assets:Broker", "-1", "HOOL"), cost: grant("grant-2"), price },
  leg("Assets:Cash", "240.00", "USD"),
  leg("Income:Gains", "-40.00", "USD"),
]);
const unpricedSale = transaction("5a1e0002", "2024-03-02", "Sell", [
  { ...leg("Assets:Broker", "-1", "HOOL"), cost: grant("grant-1") },
  leg("Assets:Cash", "110.00", "USD"),
  leg("Income:Gains", "-10.00", "USD"),
]);
const noneSale = transaction("5a1e0003", "2024-03-03", "Sell by cost", [
  {
    ...leg("Assets:NoneBroker", "-1", "HOOL"),
    cost: { number: "100.00", currency: "USD", date: "", label: null },
    price,
  },
  leg("Assets:Cash", "120.00", "USD"),
  leg("Income:Gains", "-20.00", "USD"),
]);
const sales = [noneSale, unpricedSale, pricedSale];
const vests = [
  vest("0e570004", "Assets:NoneBroker", null, "90.00"),
  vest("0e570003", "Assets:NoneBroker", "grant-3"),
  vest("0e570002", "Assets:Broker", "grant-2"),
  vest("0e570001", "Assets:Broker", "grant-1"),
];

/** Newest first, as the ledger's journal answers; `2024-03` keeps the sales. */
function journal(time: string | undefined) {
  if (time === undefined) return [...sales, ...vests];
  return time === "2024-03" ? sales : [];
}

/** A one-unit sale of a lot vested 2024-02-01 at 100 USD, sold at 120 USD. */
const row = (account: string, label: string | null, sold: string) => ({
  account,
  commodity: "HOOL",
  acquired: "2024-02-01",
  label,
  sold,
  held_days: sold === "2024-03-01" ? 29 : 31,
  long_held: false,
  quantity: { number: "1", currency: "HOOL" },
  proceeds: { number: "120", currency: "USD" },
  basis: { number: "100", currency: "USD" },
  gain: { number: "20", currency: "USD" },
});
const UNPRICED = {
  date: "2024-03-02",
  entry_hash: "5a1e0002",
  account: "Assets:Broker",
  commodity: "HOOL",
  acquired: "2024-02-01",
  label: "grant-1",
  quantity: { number: "1", currency: "HOOL" },
  cost: { number: "100", currency: "USD" },
};

describe("capital gains name each lot's label", () => {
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
    ["a window after the grants vested", { time: "2024-03" }],
  ])(
    "tell the two grants' sales apart on REST, MCP and GraphQL for %s",
    async (_, query: Record<string, string>) => {
      const expected = {
        rows: [
          row("Assets:Broker", "grant-1", "2024-03-01"),
          row("Assets:Broker", "grant-2", "2024-03-01"),
          row("Assets:NoneBroker", "grant-3", "2024-03-03"),
        ],
        totals: {
          one_year_or_less: { USD: "60" },
          more_than_one_year: {},
          holding_unknown: {},
        },
        unpriced_reductions: [UNPRICED],
        lots_dated_after_sale: [],
        warnings: [],
      };
      const surfaces = await f.gains(query);
      expect(surfaces.rest).toEqual(expected);
      expect(surfaces.mcp).toEqual(expected);
      expect(surfaces.graphql).toEqual(expected);
    },
  );

  it("keep the label through the account filter on every surface", async () => {
    const expected = {
      rows: [row("Assets:NoneBroker", "grant-3", "2024-03-03")],
      totals: {
        one_year_or_less: { USD: "20" },
        more_than_one_year: {},
        holding_unknown: {},
      },
      unpriced_reductions: [],
      lots_dated_after_sale: [],
      warnings: [],
    };
    const surfaces = await f.gains({ account: "Assets:NoneBroker" });
    expect(surfaces.rest).toEqual(expected);
    expect(surfaces.mcp).toEqual(expected);
    expect(surfaces.graphql).toEqual(expected);
  });
});

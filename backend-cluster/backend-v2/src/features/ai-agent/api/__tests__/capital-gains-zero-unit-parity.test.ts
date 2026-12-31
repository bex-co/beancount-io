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
 * w31-routine/599. `runsAgainst` in `gains.ts` lacked `!units.isZero()`, so a
 * zero-unit costed posting against a long lot evaluated as a reduction:
 * priced zero postings emitted a spurious 0-quantity row (plus `"USD": "0"`
 * in totals and `lots_dated_after_sale` if backdated), and unpriced zero
 * postings landed in `unpriced_reductions`. Matching `bea report capital-gains`
 * (`#334`), REST, MCP and GraphQL now ignore zero-unit costed postings against
 * both long and short lots while keeping genuine sales and covers intact.
 */
const lot = { number: "100", currency: "USD", date: "2026-01-05", label: null };
const futureLot = {
  number: "100",
  currency: "USD",
  date: "2027-01-05",
  label: null,
};

const buyLong = transaction("0b0e0001", "2026-01-05", "Buy QAAPL", [
  { ...leg("Assets:QA:Broker", "10", "QAAPL"), cost: lot },
  leg("Assets:QA:Cash", "-1000", "USD"),
]);
const buyFuture = transaction("0b0e0002", "2026-01-05", "Buy future-dated", [
  { ...leg("Assets:QA:Broker", "5", "QFUT"), cost: futureLot },
  leg("Assets:QA:Cash", "-500", "USD"),
]);
const openShort = transaction("0b0e0003", "2026-01-05", "Open short", [
  {
    ...leg("Assets:QA:Short", "-5", "QSHRT"),
    cost: lot,
    price: { number: "100", currency: "USD" },
  },
  leg("Assets:QA:Cash", "500", "USD"),
]);
const pricedZeroLong = transaction("00000001", "2026-06-01", "QA-Priced-Zero", [
  {
    ...leg("Assets:QA:Broker", "0", "QAAPL"),
    cost: lot,
    price: { number: "120", currency: "USD" },
  },
  leg("Assets:QA:Cash", "0", "USD"),
]);
const unpricedZeroLong = transaction(
  "00000002",
  "2026-06-02",
  "QA-Unpriced-Zero",
  [
    { ...leg("Assets:QA:Broker", "0", "QAAPL"), cost: lot },
    leg("Assets:QA:Cash", "0", "USD"),
  ],
);
const pricedZeroFuture = transaction(
  "00000003",
  "2026-06-03",
  "QA-Priced-Zero-Future",
  [
    {
      ...leg("Assets:QA:Broker", "0", "QFUT"),
      cost: futureLot,
      price: { number: "120", currency: "USD" },
    },
    leg("Assets:QA:Cash", "0", "USD"),
  ],
);
const pricedZeroShort = transaction(
  "00000004",
  "2026-06-04",
  "QA-Priced-Zero-Short",
  [
    {
      ...leg("Assets:QA:Short", "0", "QSHRT"),
      cost: lot,
      price: { number: "80", currency: "USD" },
    },
    leg("Assets:QA:Cash", "0", "USD"),
  ],
);
const unpricedZeroShort = transaction(
  "00000005",
  "2026-06-05",
  "QA-Unpriced-Zero-Short",
  [
    { ...leg("Assets:QA:Short", "0", "QSHRT"), cost: lot },
    leg("Assets:QA:Cash", "0", "USD"),
  ],
);
const genuineSale = transaction("5a1e0001", "2026-07-01", "Genuine sale", [
  {
    ...leg("Assets:QA:Broker", "-4", "QAAPL"),
    cost: lot,
    price: { number: "120", currency: "USD" },
  },
  leg("Assets:QA:Cash", "480", "USD"),
  leg("Income:Gains", "-80", "USD"),
]);

const juneZeros = [
  unpricedZeroShort,
  pricedZeroShort,
  pricedZeroFuture,
  unpricedZeroLong,
  pricedZeroLong,
];
const allEntries = [genuineSale, ...juneZeros, openShort, buyFuture, buyLong];

/** Newest first, as the ledger's journal answers; `2026-06` keeps only zero-unit postings. */
function journal(time: string | undefined) {
  if (time === undefined) return allEntries;
  return time === "2026-06" ? juneZeros : [];
}

const EMPTY_REPORT = {
  rows: [],
  totals: {
    one_year_or_less: {},
    more_than_one_year: {},
    holding_unknown: {},
  },
  unpriced_reductions: [],
  lots_dated_after_sale: [],
  warnings: [],
};

const GENUINE_ROW = {
  account: "Assets:QA:Broker",
  commodity: "QAAPL",
  acquired: "2026-01-05",
  label: null,
  sold: "2026-07-01",
  held_days: 177,
  long_held: false,
  quantity: { number: "4", currency: "QAAPL" },
  proceeds: { number: "480", currency: "USD" },
  basis: { number: "400", currency: "USD" },
  gain: { number: "80", currency: "USD" },
};

describe("capital gains with zero-unit costed postings", () => {
  // One schema per suite: type-graphql's metadata is process-wide.
  let f: Awaited<ReturnType<typeof capitalGainsSurfaces>>;
  beforeAll(async () => {
    f = await capitalGainsSurfaces(journal);
  });
  afterAll(async () => {
    await f.close();
  });

  it.each([
    ["a month containing only zero-unit postings", { time: "2026-06" }],
    [
      "a date range covering only zero-unit postings",
      { fromDate: "2026-06-01", toDate: "2026-06-30" },
    ],
    [
      "a short account with only zero-unit postings",
      { account: "Assets:QA:Short" },
    ],
  ])(
    "report nothing on REST, MCP and GraphQL for %s",
    async (_, query: Record<string, string>) => {
      const surfaces = await f.gains(query);
      expect(surfaces.rest).toEqual(EMPTY_REPORT);
      expect(surfaces.mcp).toEqual(EMPTY_REPORT);
      expect(surfaces.graphql).toEqual(EMPTY_REPORT);
    },
  );

  it("report only the genuine sale across REST, MCP and GraphQL on the whole ledger", async () => {
    const expected = {
      rows: [GENUINE_ROW],
      totals: {
        one_year_or_less: { USD: "80" },
        more_than_one_year: {},
        holding_unknown: {},
      },
      unpriced_reductions: [],
      lots_dated_after_sale: [],
      warnings: [],
    };
    const surfaces = await f.gains({});
    expect(surfaces.rest).toEqual(expected);
    expect(surfaces.mcp).toEqual(expected);
    expect(surfaces.graphql).toEqual(expected);
  });
});

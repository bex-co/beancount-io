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
 * w31-routine/264. A `@@` total reaches the journal only as the total over the
 * posting's units, and the hosted report multiplied that price back by each
 * lot's quantity: `-0.333 QAAAA {} @@ 5.00 USD` read proceeds of
 * `4.999999999999999999999999999995` and a gain of
 * `-28.300000000000000000000000000005` on the MCP resource, REST and
 * GraphQL, where `bea report capital-gains` reads `5.00` and `-28.300`
 * (w31-routine/263). Every surface now gives each lot its share of the written
 * total. The stub answers the journal with the rows the ledger produces
 * for the repro: a one-lot sale at the engine's 29-digit quotient, a sale
 * split over two lots at stock's 28-digit one (w31-routine/206), and
 * `-3 QAAAB {} @@ 70.00 USD` over a 2-unit lot at 10 and a 1-unit lot at 12.
 */
const lot = (number: string, date: string) => ({
  number,
  currency: "USD",
  date,
  label: null,
});
const sold = (
  account: string,
  number: string,
  commodity: string,
  cost: ReturnType<typeof lot>,
  price: string,
) => ({
  ...leg(account, number, commodity),
  cost,
  price: { number: price, currency: "USD" },
});
const bought = (
  hash: string,
  account: string,
  number: string,
  commodity: string,
  cost: ReturnType<typeof lot>,
) =>
  transaction(hash, cost.date, "buy", [
    { ...leg(account, number, commodity), cost },
    leg("Assets:Qa:Cash", `-${cost.number}`, "USD"),
  ]);

const one = lot("100", "2024-01-02");
const lotA = lot("100", "2024-01-03");
const lotB = lot("100", "2024-01-04");
const ten = lot("10", "2024-01-05");
const twelve = lot("12", "2024-01-06");

const journal = () => [
  transaction("5a1e0003", "2024-06-03", "sell three for 70", [
    sold(
      "Assets:Qa:Three",
      "-2",
      "QAAAB",
      ten,
      "23.33333333333333333333333333",
    ),
    sold(
      "Assets:Qa:Three",
      "-1",
      "QAAAB",
      twelve,
      "23.33333333333333333333333333",
    ),
    leg("Assets:Qa:Cash", "70.00", "USD"),
    leg("Income:Qa:Gains", "-38.00", "USD"),
  ]),
  transaction("5a1e0002", "2024-06-02", "sell two lots for a 10.00 total", [
    sold(
      "Assets:Qa:Two",
      "-0.333",
      "QAAAA",
      lotA,
      "15.01501501501501501501501502",
    ),
    sold(
      "Assets:Qa:Two",
      "-0.333",
      "QAAAA",
      lotB,
      "15.01501501501501501501501502",
    ),
    leg("Assets:Qa:Cash", "10.00", "USD"),
    leg("Income:Qa:Gains", "56.600", "USD"),
  ]),
  transaction("5a1e0001", "2024-06-01", "sell one lot for a 5.00 total", [
    sold(
      "Assets:Qa:One",
      "-0.333",
      "QAAAA",
      one,
      "15.015015015015015015015015015",
    ),
    leg("Assets:Qa:Cash", "5.00", "USD"),
    leg("Income:Qa:Gains", "28.300", "USD"),
  ]),
  bought("0e570005", "Assets:Qa:Three", "1", "QAAAB", twelve),
  bought("0e570004", "Assets:Qa:Three", "2", "QAAAB", ten),
  bought("0e570003", "Assets:Qa:Two", "0.333", "QAAAA", lotB),
  bought("0e570002", "Assets:Qa:Two", "0.333", "QAAAA", lotA),
  bought("0e570001", "Assets:Qa:One", "0.333", "QAAAA", one),
];

/** A closed lot's row: quantity, proceeds, basis and gain. */
const row = (
  account: string,
  commodity: string,
  cost: ReturnType<typeof lot>,
  sale: string,
  [quantity, proceeds, basis, gain]: [string, string, string, string],
) => {
  const days =
    (Date.parse(`${sale}T00:00:00Z`) - Date.parse(`${cost.date}T00:00:00Z`)) /
    86_400_000;
  return {
    account,
    commodity,
    acquired: cost.date,
    label: null,
    sold: sale,
    held_days: days,
    long_held: false,
    quantity: { number: quantity, currency: commodity },
    proceeds: { number: proceeds, currency: "USD" },
    basis: { number: basis, currency: "USD" },
    gain: { number: gain, currency: "USD" },
  };
};
const ONE_LOT = ["0.333", "5", "33.3", "-28.3"] as [
  string,
  string,
  string,
  string,
];

describe("capital gains on a sale priced with a `@@` total", () => {
  // One schema per suite: type-graphql's metadata is process-wide.
  let f: Awaited<ReturnType<typeof capitalGainsSurfaces>>;
  beforeAll(async () => {
    f = await capitalGainsSurfaces(journal);
  });
  afterAll(async () => {
    await f.close();
  });

  it.each([
    [
      "Assets:Qa:One",
      [row("Assets:Qa:One", "QAAAA", one, "2024-06-01", ONE_LOT)],
      "-28.3",
    ],
    [
      "Assets:Qa:Two",
      [
        row("Assets:Qa:Two", "QAAAA", lotA, "2024-06-02", ONE_LOT),
        row("Assets:Qa:Two", "QAAAA", lotB, "2024-06-02", ONE_LOT),
      ],
      "-56.6",
    ],
    [
      "Assets:Qa:Three",
      [
        row("Assets:Qa:Three", "QAAAB", ten, "2024-06-03", [
          "2",
          "46.66666666666666666666666667",
          "20",
          "26.66666666666666666666666667",
        ]),
        row("Assets:Qa:Three", "QAAAB", twelve, "2024-06-03", [
          "1",
          "23.33333333333333333333333333",
          "12",
          "11.33333333333333333333333333",
        ]),
      ],
      "38",
    ],
  ])(
    "read %s's proceeds as its share of the written total on REST, MCP and GraphQL",
    async (account, rows, total) => {
      const expected = {
        rows,
        totals: {
          one_year_or_less: { USD: total },
          more_than_one_year: {},
          holding_unknown: {},
        },
        unpriced_reductions: [],
        lots_dated_after_sale: [],
      };
      const surfaces = await f.gains({ account });
      expect(surfaces.rest).toEqual(expected);
      expect(surfaces.mcp).toEqual(expected);
      expect(surfaces.graphql).toEqual(expected);
    },
  );
});

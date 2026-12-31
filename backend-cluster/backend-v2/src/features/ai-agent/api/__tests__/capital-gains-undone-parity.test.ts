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
 * w1/733. A sale recorded at the wrong price is undone and recorded again,
 * but the entry that puts the units back into their lot was read as a
 * purchase: the undone sale stayed in the report, and the year's gain no
 * longer tied to the books. Every hosted surface now answers a row that
 * takes it back, as `bea report capital-gains` does, dated the day it was
 * undone and under the undone sale's holding period. The stub answers the
 * journal with the note's repro, the sale undone the next January, and a
 * second undoing entry that names no price.
 */
const lot = { number: "60000.00", currency: "USD", date: "2026-01-10" };
const price = (number: string) => ({ number, currency: "USD" });
const buy = transaction("1a2b3c4d", "2026-01-10", "Buy BTC", [
  { ...leg("Assets:Coinbase", "0.10", "BTC"), cost: lot },
  leg("Assets:Bank", "-6000.00", "USD"),
]);
const wrong = transaction("2b3c4d5e", "2026-08-01", "Sell BTC", [
  {
    ...leg("Assets:Coinbase", "-0.03", "BTC"),
    cost: lot,
    price: price("80000.00"),
  },
  leg("Assets:Bank", "2400.00", "USD"),
  leg("Income:Gains", "-600.00", "USD"),
]);
const right = transaction("3c4d5e6f", "2026-08-01", "Sell BTC", [
  {
    ...leg("Assets:Coinbase", "-0.03", "BTC"),
    cost: lot,
    price: price("70000.00"),
  },
  leg("Assets:Bank", "2100.00", "USD"),
  leg("Income:Gains", "-300.00", "USD"),
]);
const undone = transaction("4d5e6f70", "2027-02-01", "Undo: wrong price", [
  {
    ...leg("Assets:Coinbase", "0.03", "BTC"),
    cost: lot,
    price: price("80000.00"),
  },
  leg("Assets:Bank", "-2400.00", "USD"),
  leg("Income:Gains", "600.00", "USD"),
]);
const unpriced = transaction("5e6f7081", "2027-02-02", "Undo", [
  { ...leg("Assets:Coinbase", "0.01", "BTC"), cost: lot },
  leg("Assets:Bank", "-700.00", "USD"),
  leg("Income:Gains", "100.00", "USD"),
]);

/** Newest first, as the ledger's journal answers. */
function journal(time: string | undefined) {
  if (time === "2026") return [right, wrong, buy];
  if (time === "2027") return [unpriced, undone];
  return [unpriced, undone, right, wrong, buy];
}

const row = (sold: string, figures: [string, string, string, string]) => ({
  account: "Assets:Coinbase",
  commodity: "BTC",
  acquired: "2026-01-10",
  label: null,
  sold,
  held_days: 203,
  long_held: false,
  quantity: { number: figures[0], currency: "BTC" },
  proceeds: { number: figures[1], currency: "USD" },
  basis: { number: figures[2], currency: "USD" },
  gain: { number: figures[3], currency: "USD" },
});
const WRONG = row("2026-08-01", ["0.03", "2400", "1800", "600"]);
const RIGHT = row("2026-08-01", ["0.03", "2100", "1800", "300"]);
const UNDONE = row("2027-02-01", ["-0.03", "-2400", "-1800", "-600"]);
const UNPRICED = {
  date: "2027-02-02",
  entry_hash: "5e6f7081",
  account: "Assets:Coinbase",
  commodity: "BTC",
  acquired: "2026-01-10",
  label: null,
  quantity: { number: "-0.01", currency: "BTC" },
  cost: { number: "60000", currency: "USD" },
};

describe("capital gains with an undone sale", () => {
  // One schema per suite: type-graphql's metadata is process-wide.
  let f: Awaited<ReturnType<typeof capitalGainsSurfaces>>;
  beforeAll(async () => {
    f = await capitalGainsSurfaces(journal);
  });
  afterAll(async () => {
    await f.close();
  });

  it.each([
    ["the whole ledger", {}, [WRONG, RIGHT, UNDONE], "300", [UNPRICED]],
    ["the year of the sales", { time: "2026" }, [WRONG, RIGHT], "900", []],
    ["the year it is undone", { time: "2027" }, [UNDONE], "-600", [UNPRICED]],
  ])(
    "take it back on REST, MCP and GraphQL for %s",
    async (_, query: Record<string, string>, rows, total, unpricedRows) => {
      const expected = {
        rows,
        totals: {
          one_year_or_less: { USD: total },
          more_than_one_year: {},
          holding_unknown: {},
        },
        unpriced_reductions: unpricedRows,
        lots_dated_after_sale: [],
        warnings: [],
      };
      const surfaces = await f.gains(query);
      expect(surfaces.rest).toEqual(expected);
      expect(surfaces.mcp).toEqual(expected);
      expect(surfaces.graphql).toEqual(expected);
    },
  );
});

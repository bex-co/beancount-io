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
 * w31-routine/648. `time=2026-11` with `fromDate=2026-12-01` shares no day,
 * so the intersection was empty and every surface answered no rows and zero
 * totals for a month with a sale. `bea report capital-gains` refuses such a
 * window as a usage error (w1/248), as hosted already refused a reversed
 * `fromDate`/`toDate`; hosted now refuses it too, by the period the ledger
 * read `time` as. A bound on the period's first or last day still reports.
 */
const lot = {
  number: "100.00",
  currency: "USD",
  date: "2026-11-02",
  label: null,
};
const buy = transaction("a2026buy", "2026-11-02", "qa buy", [
  { ...leg("Assets:Qa:Broker", "10", "QAVTI"), cost: lot },
  leg("Assets:Qa:Cash", "-1000.00", "USD"),
]);
const sell = transaction("b2026sel", "2026-12-05", "qa sell", [
  {
    ...leg("Assets:Qa:Broker", "-4", "QAVTI"),
    cost: lot,
    price: { number: "120.00", currency: "USD" },
  },
  leg("Assets:Qa:Cash", "480.00", "USD"),
  leg("Income:Qa:Gains", "-80.00", "USD"),
]);

/** Each `time` the suite reads, with the window the ledger reads it as. */
const WINDOWS: Record<
  string,
  { begin: string; end: string; items: unknown[] }
> = {
  "2026-11": { begin: "2026-11-01", end: "2026-12-01", items: [buy] },
  "2026-12": { begin: "2026-12-01", end: "2027-01-01", items: [sell] },
  "2026-12-05": { begin: "2026-12-05", end: "2026-12-06", items: [sell] },
};

function windowedJournal(time: string | undefined) {
  if (time === undefined) return { items: [sell, buy], date_range: null };
  const { items, begin, end } = WINDOWS[time]!;
  return { items, date_range: { begin, end } };
}

describe("capital gains bounds that miss the time period (w31-routine/648)", () => {
  let f: Awaited<ReturnType<typeof capitalGainsSurfaces>>;
  beforeAll(async () => {
    f = await capitalGainsSurfaces(windowedJournal);
  });
  afterAll(async () => {
    await f.close();
  });

  it.each([
    [
      "a from-date after the period",
      { time: "2026-11", fromDate: "2026-12-01" },
      "from-date '2026-12-01' is after the time period 2026-11-01 through 2026-11-30.",
    ],
    [
      "a to-date before the period",
      { time: "2026-12", toDate: "2026-11-15" },
      "to-date '2026-11-15' is before the time period 2026-12-01 through 2026-12-31.",
    ],
    [
      "both bounds past the period",
      { time: "2026-11", fromDate: "2026-12-01", toDate: "2026-12-31" },
      "from-date '2026-12-01' is after the time period 2026-11-01 through 2026-11-30.",
    ],
  ])(
    "refuses %s with BAD_USER_INPUT on REST, MCP, and GraphQL",
    async (_, query: Record<string, string>, message) => {
      const { rest, mcp, graphql } = await f.gainsError(query);
      expect(rest.status).toBe(400);
      expect(rest.body).toMatchObject({
        ok: false,
        error: { code: "BAD_USER_INPUT", message },
      });
      expect(mcp).toMatchObject({
        code: -32602,
        data: { code: "BAD_USER_INPUT" },
      });
      expect((mcp as Error).message).toContain(message);
      expect(graphql.data).toBeNull();
      expect(graphql.formatted).toMatchObject({
        message,
        extensions: { code: "BAD_USER_INPUT" },
      });
    },
  );

  it.each([
    [
      "a from-date on the period's last day",
      { time: "2026-12-05", fromDate: "2026-12-05" },
    ],
    [
      "a to-date on the period's first day",
      { time: "2026-12-05", toDate: "2026-12-05" },
    ],
    ["the period alone", { time: "2026-12" }],
  ])(
    "still reports the sale for %s on REST, MCP, and GraphQL",
    async (_, query: Record<string, string>) => {
      const expected = {
        rows: [
          {
            account: "Assets:Qa:Broker",
            commodity: "QAVTI",
            acquired: "2026-11-02",
            label: null,
            sold: "2026-12-05",
            held_days: 33,
            long_held: false,
            quantity: { number: "4", currency: "QAVTI" },
            proceeds: { number: "480", currency: "USD" },
            basis: { number: "400", currency: "USD" },
            gain: { number: "80", currency: "USD" },
          },
        ],
        totals: {
          one_year_or_less: { USD: "80" },
          more_than_one_year: {},
          holding_unknown: {},
        },
        unpriced_reductions: [],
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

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
 * w1/551. A lot's date is the day its units were acquired, so a lot dated
 * after the sale that reduces it is a mistyped year: `{100.00 USD,
 * 2026-06-01}` on a 2025-06-01 purchase, which only a hand edit writes since
 * the CLI's w1/549. Counted from that date, the 2025-07-01 sale was held -335
 * days, and REST, the MCP resource and GraphQL filed its gain under one year
 * or less. Every surface now gives that row no holding period, totals its
 * gain under holding unknown and names the sale in `lots_dated_after_sale`.
 * The same sale's other lot, dated on its purchase, keeps its holding
 * period: the control.
 */
const late = { number: "100.00", currency: "USD", date: "2026-06-01" };
const onTime = { number: "90.00", currency: "USD", date: "2025-06-01" };
const price = { number: "120.00", currency: "USD" };
const purchase = (hash: string, account: string, lot: typeof late) =>
  transaction(hash, "2025-06-01", "Buy", [
    { ...leg(account, "2", "HOOL"), cost: { ...lot, label: null } },
    leg("Assets:Cash", `-${Number(lot.number) * 2}`, "USD"),
  ]);
const sale = transaction("5a1e0001", "2025-07-01", "Sell", [
  {
    ...leg("Assets:Broker", "-1", "HOOL"),
    cost: { ...onTime, label: null },
    price,
  },
  {
    ...leg("Assets:Broker", "-1", "HOOL"),
    cost: { ...late, label: null },
    price,
  },
  leg("Assets:Cash", "240.00", "USD"),
  leg("Income:Gains", "-50.00", "USD"),
]);
const purchases = [
  purchase("0b0e0002", "Assets:Broker", late),
  purchase("0b0e0001", "Assets:Broker", onTime),
];

/** Newest first, as the ledger's journal answers; `2025-07` keeps the sale. */
function journal(time: string | undefined) {
  if (time === undefined) return [sale, ...purchases];
  return time === "2025-07" ? [sale] : [];
}

const row = (
  acquired: string,
  basis: string,
  held: { held_days: number | null; long_held: boolean | null },
) => ({
  account: "Assets:Broker",
  commodity: "HOOL",
  acquired,
  label: null,
  sold: "2025-07-01",
  ...held,
  quantity: { number: "1", currency: "HOOL" },
  proceeds: { number: "120", currency: "USD" },
  basis: { number: basis, currency: "USD" },
  gain: { number: String(120 - Number(basis)), currency: "USD" },
});

describe("capital gains on a lot dated after its sale", () => {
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
    ["a window after the purchase", { time: "2025-07" }],
    ["the sale's own day", { fromDate: "2025-07-01", toDate: "2025-07-01" }],
  ])(
    "give it no holding period and name the sale on REST, MCP and GraphQL for %s",
    async (_, query: Record<string, string>) => {
      const expected = {
        rows: [
          row("2025-06-01", "90", { held_days: 30, long_held: false }),
          row("2026-06-01", "100", { held_days: null, long_held: null }),
        ],
        totals: {
          one_year_or_less: { USD: "30" },
          more_than_one_year: {},
          holding_unknown: { USD: "20" },
        },
        unpriced_reductions: [],
        lots_dated_after_sale: [
          {
            date: "2025-07-01",
            entry_hash: "5a1e0001",
            account: "Assets:Broker",
            commodity: "HOOL",
            acquired: "2026-06-01",
            label: null,
          },
        ],
        warnings: [],
      };
      const surfaces = await f.gains(query);
      expect(surfaces.rest).toEqual(expected);
      expect(surfaces.mcp).toEqual(expected);
      expect(surfaces.graphql).toEqual(expected);
    },
  );

  it("name no lot on any surface for the account that took the cash", async () => {
    const expected = {
      rows: [],
      totals: {
        one_year_or_less: {},
        more_than_one_year: {},
        holding_unknown: {},
      },
      unpriced_reductions: [],
      lots_dated_after_sale: [],
      warnings: [
        "No sales from Assets:Cash: `account` selects the account that held what was sold. Sales that post to Assets:Cash are listed under Assets:Broker.",
      ],
    };
    const surfaces = await f.gains({ account: "Assets:Cash" });
    expect(surfaces.rest).toEqual(expected);
    expect(surfaces.mcp).toEqual(expected);
    expect(surfaces.graphql).toEqual(expected);
  });
});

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
 * w31-routine/674. `account` selects the account that held what was sold, as
 * `bea report capital-gains --account` does. Asked for the account that took
 * the gain, or the cash, REST, the MCP resource and GraphQL answered an empty
 * report, as they do for a year without sales. Every surface now has one line
 * in `warnings` that names the accounts to ask for, as `bea --json` has.
 */
const BROKER = "Assets:US:ETrade";
const lot = { number: "100.00", currency: "USD", date: "2023-01-02" };
const price = { number: "150.00", currency: "USD" };
const buy = (fund: string) =>
  transaction(`b-${fund}`, "2023-01-02", "Buy", [
    { ...leg(`${BROKER}:${fund}`, "4", fund), cost: { ...lot, label: null } },
    leg(`${BROKER}:Cash`, "-400.00", "USD"),
  ]);
const sell = (hash: string, date: string, fund: string) =>
  transaction(hash, date, "Sell", [
    {
      ...leg(`${BROKER}:${fund}`, "-1", fund),
      cost: { ...lot, label: null },
      price,
    },
    leg(`${BROKER}:Cash`, "150.00", "USD"),
    leg("Income:US:ETrade:Gains", "-50.00", "USD"),
  ]);
const sales = [
  sell("5a1e0003", "2025-05-01", "VHT"),
  sell("5a1e0002", "2024-04-02", "VEA"),
  sell("5a1e0001", "2024-04-01", "GLD"),
];

/** Newest first, as the ledger's journal answers; a year keeps its own sales. */
function journal(time: string | undefined) {
  if (time === undefined) {
    return [...sales, buy("VHT"), buy("VEA"), buy("GLD")];
  }
  return sales.filter(({ date }) => date.startsWith(time));
}

const warning = (account: string, holders: string) =>
  `No sales from ${account}: \`account\` selects the account that held what was sold. Sales that post to ${account} are listed under ${holders}.`;
const GAINS = "Income:US:ETrade:Gains";
const CASH = "Assets:US:ETrade:Cash";
const ALL =
  "Assets:US:ETrade:GLD, Assets:US:ETrade:VEA and Assets:US:ETrade:VHT";
const IN_2024 = "Assets:US:ETrade:GLD and Assets:US:ETrade:VEA";

describe("capital gains asked for the account that took the gain or the cash", () => {
  // One schema per suite: type-graphql's metadata is process-wide.
  let f: Awaited<ReturnType<typeof capitalGainsSurfaces>>;
  beforeAll(async () => {
    f = await capitalGainsSurfaces(journal);
  });
  afterAll(async () => {
    await f.close();
  });

  it.each<[Record<string, string>, string[]]>([
    [{ account: GAINS }, [warning(GAINS, ALL)]],
    [{ account: CASH }, [warning(CASH, ALL)]],
    [{ account: "gains$" }, [warning("gains$", ALL)]],
    [{ account: GAINS, time: "2024" }, [warning(GAINS, IN_2024)]],
    [
      { account: GAINS, fromDate: "2024-04-02", toDate: "2025-04-30" },
      [warning(GAINS, "Assets:US:ETrade:VEA")],
    ],
    // No sale in the period, and an account no entry names.
    [{ account: GAINS, time: "2023" }, []],
    [{ account: "Income:US:Vanguard:Gains" }, []],
  ])(
    "name the accounts that held the lots on REST, MCP and GraphQL for %j",
    async (query, warnings) => {
      const expected = {
        rows: [],
        totals: {
          one_year_or_less: {},
          more_than_one_year: {},
          holding_unknown: {},
        },
        unpriced_reductions: [],
        lots_dated_after_sale: [],
        warnings,
      };
      const surfaces = await f.gains(query);
      expect(surfaces.rest).toEqual(expected);
      expect(surfaces.mcp).toEqual(expected);
      expect(surfaces.graphql).toEqual(expected);
    },
  );

  it("list the sales without a warning for the account above the lots", async () => {
    const surfaces = await f.gains({ account: BROKER });
    for (const answer of Object.values(surfaces)) {
      expect(
        answer.rows.map(({ account }: Record<string, unknown>) => account),
      ).toEqual([`${BROKER}:GLD`, `${BROKER}:VEA`, `${BROKER}:VHT`]);
      expect(answer.totals.more_than_one_year).toEqual({ USD: "150" });
      expect(answer.warnings).toEqual([]);
    }
  });
});

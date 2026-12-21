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
 * w1/622, the hosted twin of the CLI's w1/621. A lot opened at a written
 * total keeps only the per-unit quotient, and each separate sale books its
 * own gain from it. Sharing the total across those sales by running
 * quantity read `3 QATHR {{1000.00 USD}}` sold one unit at a time for
 * `600.00` as basis `333.33`, `333.34`, `333.33`: a `266.66` middle gain no
 * posting holds, and a total of `800` against the booked `800.01`. A
 * compound `{300.00 # 10.00 USD}` lot read basis
 * `909.9999999999999999999999999`. Every surface now rounds a sale's basis
 * as the sale booked its gain, as `bea report capital-gains` does. The stub
 * answers the journal and the entries' source as the ledger service does
 * for these ledgers.
 */
const thirds = {
  number: "333.3333333333333333333333333",
  currency: "USD",
  date: "2025-01-02",
  label: null,
};
const compound = { ...thirds, number: "303.3333333333333333333333333" };

const reduced = (
  account: string,
  number: string,
  commodity: string,
  cost: typeof thirds,
  price: string,
) => ({
  ...leg(account, number, commodity),
  cost,
  price: { number: price, currency: "USD" },
});

const SALES = [
  ["5a1e0103", "2025-05-01", "sell the last"],
  ["5a1e0102", "2025-04-01", "sell the second"],
  ["5a1e0101", "2025-03-01", "sell one"],
] as const;

const journal = () => [
  ...SALES.map(([hash, date, narration]) =>
    transaction(hash, date, narration, [
      reduced("Assets:Qa:Thirds", "-1", "QATHR", thirds, "600.00"),
      leg("Assets:Qa:Cash", "600.00", "USD"),
      leg("Income:Qa:Gains", "-266.67", "USD"),
    ]),
  ),
  transaction("5a1e0104", "2025-03-01", "sell all", [
    reduced(
      "Assets:Qa:Compound",
      "-3",
      "QACMP",
      compound,
      "566.6666666666666666666666667",
    ),
    leg("Assets:Qa:Cash", "1700.00", "USD"),
    leg("Income:Qa:Gains", "-790.00", "USD"),
  ]),
  transaction("0e570102", "2025-01-02", "buy three with a commission", [
    { ...leg("Assets:Qa:Compound", "3", "QACMP"), cost: compound },
    leg("Assets:Qa:Cash", "-910.00", "USD"),
  ]),
  transaction("0e570101", "2025-01-02", "buy three for a stated total", [
    { ...leg("Assets:Qa:Thirds", "3", "QATHR"), cost: thirds },
    leg("Assets:Qa:Cash", "-1000.00", "USD"),
  ]),
];

/** Each entry's source, which its context answers. */
const sources: Record<string, string> = {
  "0e570101": [
    '2025-01-02 * "buy three for a stated total"',
    "  Assets:Qa:Thirds  3 QATHR {{1000.00 USD}}",
    "  Assets:Qa:Cash  -1000.00 USD",
  ].join("\n"),
  "0e570102": [
    '2025-01-02 * "buy three with a commission"',
    "  Assets:Qa:Compound  3 QACMP {300.00 # 10.00 USD}",
    "  Assets:Qa:Cash  -910.00 USD",
  ].join("\n"),
  "5a1e0104": [
    '2025-03-01 * "sell all"',
    "  Assets:Qa:Compound  -3 QACMP {} @@ 1700.00 USD",
    "  Assets:Qa:Cash  1700.00 USD",
    "  Income:Qa:Gains",
  ].join("\n"),
  ...Object.fromEntries(
    SALES.map(([hash, date, narration]) => [
      hash,
      [
        `${date} * "${narration}"`,
        "  Assets:Qa:Thirds  -1 QATHR {} @@ 600.00 USD",
        "  Assets:Qa:Cash  600.00 USD",
        "  Income:Qa:Gains",
      ].join("\n"),
    ]),
  ),
};

/** A closed lot's row: quantity, proceeds, basis and gain. */
const row = (
  account: string,
  commodity: string,
  sale: string,
  [quantity, proceeds, basis, gain]: string[],
) => ({
  account,
  commodity,
  acquired: "2025-01-02",
  label: null,
  sold: sale,
  held_days:
    (Date.parse(`${sale}T00:00:00Z`) - Date.parse("2025-01-02T00:00:00Z")) /
    86_400_000,
  long_held: false,
  quantity: { number: quantity, currency: commodity },
  proceeds: { number: proceeds, currency: "USD" },
  basis: { number: basis, currency: "USD" },
  gain: { number: gain, currency: "USD" },
});

describe("capital gains on a lot opened at a written total cost", () => {
  // One schema per suite: type-graphql's metadata is process-wide.
  let f: Awaited<ReturnType<typeof capitalGainsSurfaces>>;
  beforeAll(async () => {
    f = await capitalGainsSurfaces(journal, sources);
  });
  afterAll(async () => {
    await f.close();
  });

  it.each([
    [
      "Assets:Qa:Thirds",
      ["2025-03-01", "2025-04-01", "2025-05-01"].map((sale) =>
        row("Assets:Qa:Thirds", "QATHR", sale, [
          "1",
          "600",
          "333.33",
          "266.67",
        ]),
      ),
      "800.01",
    ],
    [
      "Assets:Qa:Compound",
      [
        row("Assets:Qa:Compound", "QACMP", "2025-03-01", [
          "3",
          "1700",
          "910",
          "790",
        ]),
      ],
      "790",
    ],
  ])(
    "reads %s's basis as each sale booked its gain on REST, MCP and GraphQL",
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

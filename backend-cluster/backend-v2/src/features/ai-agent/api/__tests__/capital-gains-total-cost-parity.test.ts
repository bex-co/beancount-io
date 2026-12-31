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
 *
 * w1/632, the hosted twin of w1/631: a sale written in whole numbers books
 * its gain unrounded, and rounding the basis where `{{1000 USD}}` was
 * written read `333`/`267` per row and `801` against a booked `800`. A sale
 * that writes a gain finer than its cash (`-266.667` beside `600.00`) read
 * `333.33`/`266.67` and `800.01` against a booked `800.000`.
 *
 * w31-routine/625: a total written as arithmetic recorded no total cost, so
 * `3 QASUM {{(500.00 + 500.00) USD}}` sold one unit for `600.00` read basis
 * `333.3333333333333333333333333` and gain `266.6666666666666666666666667`
 * where the sale booked `266.67`. Every surface now evaluates it as
 * Beancount does.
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

/** The same three sales of `{{1000 USD}}` in whole numbers, and of a gain written finer. */
const WHOLE_SALES = SALES.map(([hash, date, narration]) => [
  hash.replace("5a1e", "3a1e"),
  date,
  narration,
]);
const FINER_SALES = SALES.map(([hash, date, narration], index) => [
  hash.replace("5a1e", "4a1e"),
  date,
  narration,
  index === 0 ? "-266.666" : "-266.667",
]);
const WHOLE_GAIN = "-266.6666666666666666666666667";

const journal = () => [
  ...WHOLE_SALES.map(([hash, date, narration]) =>
    transaction(hash!, date!, narration!, [
      reduced("Assets:Qa:Whole", "-1", "QAWHL", thirds, "600"),
      leg("Assets:Qa:Cash", "600", "USD"),
      leg("Income:Qa:Gains", WHOLE_GAIN, "USD"),
    ]),
  ),
  ...FINER_SALES.map(([hash, date, narration, gain]) =>
    transaction(hash!, date!, narration!, [
      reduced("Assets:Qa:Finer", "-1", "QAFIN", thirds, "600.00"),
      leg("Assets:Qa:Cash", "600.00", "USD"),
      leg("Income:Qa:Gains", gain!, "USD"),
    ]),
  ),
  ...SALES.map(([hash, date, narration]) =>
    transaction(hash, date, narration, [
      reduced("Assets:Qa:Thirds", "-1", "QATHR", thirds, "600.00"),
      leg("Assets:Qa:Cash", "600.00", "USD"),
      leg("Income:Qa:Gains", "-266.67", "USD"),
    ]),
  ),
  transaction("5a1e0105", "2025-03-01", "sell one of a summed total", [
    reduced("Assets:Qa:Summed", "-1", "QASUM", thirds, "600.00"),
    leg("Assets:Qa:Cash", "600.00", "USD"),
    leg("Income:Qa:Gains", "-266.67", "USD"),
  ]),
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
  transaction("0e570105", "2025-01-02", "buy three for a summed total", [
    { ...leg("Assets:Qa:Summed", "3", "QASUM"), cost: thirds },
    leg("Assets:Qa:Cash", "-1000.00", "USD"),
  ]),
  transaction("0e570101", "2025-01-02", "buy three for a stated total", [
    { ...leg("Assets:Qa:Thirds", "3", "QATHR"), cost: thirds },
    leg("Assets:Qa:Cash", "-1000.00", "USD"),
  ]),
  transaction("0e570103", "2025-01-02", "buy three in whole numbers", [
    { ...leg("Assets:Qa:Whole", "3", "QAWHL"), cost: thirds },
    leg("Assets:Qa:Cash", "-999.9999999999999999999999999", "USD"),
  ]),
  transaction("0e570104", "2025-01-02", "buy three to sell finer", [
    { ...leg("Assets:Qa:Finer", "3", "QAFIN"), cost: thirds },
    leg("Assets:Qa:Cash", "-1000.00", "USD"),
  ]),
];

/** Each entry's source, which its context answers. */
const sources: Record<string, string> = {
  "0e570105": [
    '2025-01-02 * "buy three for a summed total"',
    "  Assets:Qa:Summed  3 QASUM {{(500.00 + 500.00) USD}}",
    "  Assets:Qa:Cash  -1000.00 USD",
  ].join("\n"),
  "5a1e0105": [
    '2025-03-01 * "sell one of a summed total"',
    "  Assets:Qa:Summed  -1 QASUM {} @ 600.00 USD",
    "  Assets:Qa:Cash  600.00 USD",
    "  Income:Qa:Gains",
  ].join("\n"),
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
  "0e570103": [
    '2025-01-02 * "buy three in whole numbers"',
    "  Assets:Qa:Whole  3 QAWHL {{1000 USD}}",
    "  Assets:Qa:Cash",
  ].join("\n"),
  "0e570104": [
    '2025-01-02 * "buy three to sell finer"',
    "  Assets:Qa:Finer  3 QAFIN {{1000.00 USD}}",
    "  Assets:Qa:Cash  -1000.00 USD",
  ].join("\n"),
  ...Object.fromEntries(
    WHOLE_SALES.map(([hash, date, narration]) => [
      hash,
      [
        `${date} * "${narration}"`,
        "  Assets:Qa:Whole  -1 QAWHL {} @ 600 USD",
        "  Assets:Qa:Cash  600 USD",
        "  Income:Qa:Gains",
      ].join("\n"),
    ]),
  ),
  ...Object.fromEntries(
    FINER_SALES.map(([hash, date, narration, gain]) => [
      hash,
      [
        `${date} * "${narration}"`,
        "  Assets:Qa:Finer  -1 QAFIN {} @@ 600.00 USD",
        "  Assets:Qa:Cash  600.00 USD",
        `  Income:Qa:Gains  ${gain} USD`,
      ].join("\n"),
    ]),
  ),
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
      "Assets:Qa:Summed",
      [
        row("Assets:Qa:Summed", "QASUM", "2025-03-01", [
          "1",
          "600",
          "333.33",
          "266.67",
        ]),
      ],
      "266.67",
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
    [
      "Assets:Qa:Whole",
      ["2025-03-01", "2025-04-01", "2025-05-01"].map((sale) =>
        row("Assets:Qa:Whole", "QAWHL", sale, [
          "1",
          "600",
          "333.3333333333333333333333333",
          "266.6666666666666666666666667",
        ]),
      ),
      "800.0000000000000000000000001",
    ],
    [
      "Assets:Qa:Finer",
      ["2025-03-01", "2025-04-01", "2025-05-01"].map((sale) =>
        row("Assets:Qa:Finer", "QAFIN", sale, [
          "1",
          "600",
          "333.333",
          "266.667",
        ]),
      ),
      "800.001",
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
        warnings: [],
      };
      const surfaces = await f.gains({ account });
      expect(surfaces.rest).toEqual(expected);
      expect(surfaces.mcp).toEqual(expected);
      expect(surfaces.graphql).toEqual(expected);
    },
  );
});

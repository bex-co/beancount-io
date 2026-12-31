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
 *
 * w1/614. A total its lots do not divide gave each the share Python's 28
 * digits cut the same way down: `-3 QAAAC {} @@ 1000.00 USD` over three
 * 1-unit lots read proceeds of `333.3333333333333333333333333` each and a
 * total gain of `699.9999999999999999999999999` against the booked
 * `700.00`. Every surface now splits it by running quantity at the total's
 * written places, read from the entry's source, as `bea report
 * capital-gains` does (w1/613): `333.33`, `333.34`, `333.33`.
 *
 * w31-routine/624. Two `@@` lines of one account and commodity reach the
 * journal as one run of legs at one per-unit price, so the total
 * recovered over them was one no line writes: `-3 QAAAD {} @@ 1000.00
 * USD` twice read `2000`, and all six lots took
 * `333.3333333333333333333333333`. Every surface now splits the run into
 * its lines, each shared at its own written places, as `bea` does: two
 * equal totals, two totals at one per-unit price, and two spellings of
 * one total.
 *
 * w31-routine/625. A total written as arithmetic was not read for its
 * places: `-3 QAAAG {} @@ (500.00 + 500.00) USD` over lots at 100.00,
 * 110.00 and 120.00 read `333.3333333333333333333333333` for each lot and
 * gains of `669.9999999999999999999999999` against the booked `670.00`.
 * Every surface now evaluates it as Beancount does and splits it at its
 * places, as `bea` does: `333.33`, `333.34`, `333.33`.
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
const thirds = ["2024-01-07", "2024-01-08", "2024-01-09"].map((date) =>
  lot("100.00", date),
);

/** w31-routine/625: lots sold for a total written as arithmetic. */
const summed = ["100.00", "110.00", "120.00"].map((number) =>
  lot(number, "2024-01-11"),
);

/** w31-routine/624: each sale writes two `@@` lines of one account and commodity. */
const twoLines = [
  {
    hash: "5a1e0005",
    date: "2024-06-05",
    account: "Assets:Qa:Equal",
    commodity: "QAAAD",
    lines: ["-3 QAAAD {} @@ 1000.00 USD", "-3 QAAAD {} @@ 1000.00 USD"],
    rows: [
      ["333.33", "233.33"],
      ["333.34", "223.34"],
      ["333.33", "213.33"],
      ["333.33", "203.33"],
      ["333.34", "193.34"],
      ["333.33", "183.33"],
    ],
    cash: "2000.00",
    total: "1250",
  },
  {
    hash: "5a1e0006",
    date: "2024-06-06",
    account: "Assets:Qa:Uneven",
    commodity: "QAAAE",
    lines: ["-3 QAAAE {} @@ 1000.00 USD", "-6 QAAAE {} @@ 2000.00 USD"],
    rows: [
      ["333.33", "233.33"],
      ["333.34", "223.34"],
      ["333.33", "213.33"],
      ["333.33", "203.33"],
      ["333.34", "193.34"],
      ["333.33", "183.33"],
      ["333.33", "173.33"],
      ["333.34", "163.34"],
      ["333.33", "153.33"],
    ],
    cash: "3000.00",
    total: "1740",
  },
  {
    hash: "5a1e0007",
    date: "2024-06-07",
    account: "Assets:Qa:Spelled",
    commodity: "QAAAF",
    lines: ["-3 QAAAF {} @@ 1000.00 USD", "-3 QAAAF {} @@ 1000.0 USD"],
    rows: [
      ["333.33", "233.33"],
      ["333.34", "223.34"],
      ["333.33", "213.33"],
      ["333.3", "203.3"],
      ["333.4", "193.4"],
      ["333.3", "183.3"],
    ],
    cash: "2000.00",
    total: "1250",
  },
].map((sale) => ({
  ...sale,
  lots: sale.rows.map((_, at) => lot(`${100 + 10 * at}.00`, "2024-01-10")),
}));

/** Each uneven sale's source, which its context answers. */
const sources = {
  "5a1e0003": [
    '2024-06-03 * "sell three for 70"',
    "  Assets:Qa:Three  -3 QAAAB {} @@ 70.00 USD",
    "  Assets:Qa:Cash  70.00 USD",
    "  Income:Qa:Gains",
  ].join("\n"),
  "5a1e0008": [
    '2024-06-08 * "sell three lots for a total written as a sum"',
    "  Assets:Qa:Summed  -3 QAAAG {} @@ (500.00 + 500.00) USD",
    "  Assets:Qa:Cash  1000.00 USD",
    "  Income:Qa:Gains",
  ].join("\n"),
  "5a1e0004": [
    '2024-06-04 * "sell three lots for a 1000.00 total"',
    "  Assets:Qa:Thirds  -3 QAAAC {} @@ 1000.00 USD",
    "  Assets:Qa:Cash  1000.00 USD",
    "  Income:Qa:Gains",
  ].join("\n"),
  ...Object.fromEntries(
    twoLines.map(({ hash, date, account, lines, cash }) => [
      hash,
      [
        `${date} * "sell at two totals"`,
        ...lines.map((line) => `  ${account}  ${line}`),
        `  Assets:Qa:Cash  ${cash} USD`,
        "  Income:Qa:Gains",
      ].join("\n"),
    ]),
  ),
};

const journal = () => [
  transaction(
    "5a1e0008",
    "2024-06-08",
    "sell three lots for a total written as a sum",
    [
      ...summed.map((cost) =>
        sold(
          "Assets:Qa:Summed",
          "-1",
          "QAAAG",
          cost,
          "333.3333333333333333333333333",
        ),
      ),
      leg("Assets:Qa:Cash", "1000.00", "USD"),
      leg("Income:Qa:Gains", "-670.00", "USD"),
    ],
  ),
  ...twoLines
    .map(({ hash, date, account, commodity, lots, cash, total }) =>
      transaction(hash, date, "sell at two totals", [
        ...lots.map((cost) =>
          sold(account, "-1", commodity, cost, "333.3333333333333333333333333"),
        ),
        leg("Assets:Qa:Cash", cash, "USD"),
        leg("Income:Qa:Gains", `-${total}.00`, "USD"),
      ]),
    )
    .reverse(),
  transaction("5a1e0004", "2024-06-04", "sell three lots for a 1000.00 total", [
    ...thirds.map((cost) =>
      sold(
        "Assets:Qa:Thirds",
        "-1",
        "QAAAC",
        cost,
        "333.3333333333333333333333333",
      ),
    ),
    leg("Assets:Qa:Cash", "1000.00", "USD"),
    leg("Income:Qa:Gains", "-700.00", "USD"),
  ]),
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
  ...summed
    .map((cost, at) =>
      bought(`5a1e0008-${at}`, "Assets:Qa:Summed", "1", "QAAAG", cost),
    )
    .reverse(),
  ...twoLines
    .flatMap(({ hash, account, commodity, lots }) =>
      lots.map((cost, at) =>
        bought(`${hash}-${at}`, account, "1", commodity, cost),
      ),
    )
    .reverse(),
  ...thirds
    .map((cost, at) =>
      bought(`0e57000${6 + at}`, "Assets:Qa:Thirds", "1", "QAAAC", cost),
    )
    .reverse(),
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
    f = await capitalGainsSurfaces(journal, sources);
  });
  afterAll(async () => {
    await f.close();
  });

  it.each<[string, ReturnType<typeof row>[], string]>([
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
          "46.67",
          "20",
          "26.67",
        ]),
        row("Assets:Qa:Three", "QAAAB", twelve, "2024-06-03", [
          "1",
          "23.33",
          "12",
          "11.33",
        ]),
      ],
      "38",
    ],
    [
      "Assets:Qa:Thirds",
      [
        row("Assets:Qa:Thirds", "QAAAC", thirds[0]!, "2024-06-04", [
          "1",
          "333.33",
          "100",
          "233.33",
        ]),
        row("Assets:Qa:Thirds", "QAAAC", thirds[1]!, "2024-06-04", [
          "1",
          "333.34",
          "100",
          "233.34",
        ]),
        row("Assets:Qa:Thirds", "QAAAC", thirds[2]!, "2024-06-04", [
          "1",
          "333.33",
          "100",
          "233.33",
        ]),
      ],
      "700",
    ],
    [
      "Assets:Qa:Summed",
      summed.map((cost, at) =>
        row("Assets:Qa:Summed", "QAAAG", cost, "2024-06-08", [
          "1",
          ["333.33", "333.34", "333.33"][at]!,
          String(100 + 10 * at),
          ["233.33", "223.34", "213.33"][at]!,
        ]),
      ),
      "670",
    ],
    ...twoLines.map(
      ({ account, commodity, date, lots, rows, total }) =>
        [
          account,
          lots.map((cost, at) =>
            row(account, commodity, cost, date, [
              "1",
              rows[at]![0]!,
              String(100 + 10 * at),
              rows[at]![1]!,
            ]),
          ),
          total,
        ] as [string, ReturnType<typeof row>[], string],
    ),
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
        warnings: [],
      };
      const surfaces = await f.gains({ account });
      expect(surfaces.rest).toEqual(expected);
      expect(surfaces.mcp).toEqual(expected);
      expect(surfaces.graphql).toEqual(expected);
    },
  );
});

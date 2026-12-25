import {
  aggregatePayees,
  filterMerchants,
  payeeLaterCountsBql,
  sortMerchants,
  withCountsThrough,
  PAYEE_ROLLUP_BQL,
  type MerchantAggregate,
} from "../screens/merchants-screen/selectors/aggregate-payees";
import type { QueryResultTableLike } from "../screens/merchants-screen/selectors/bql-table";

const TYPES = [
  { name: "payee", dtype: "str" },
  { name: "transaction_count", dtype: "int" },
  { name: "first_date", dtype: "date" },
  { name: "last_date", dtype: "date" },
];

function table(rows: unknown[][], types = TYPES): QueryResultTableLike {
  return { rows, types };
}

const SAMPLE: MerchantAggregate[] = [
  {
    payee: "Starbucks",
    transactionCount: 12,
    firstDate: "2024-01-01",
    lastDate: "2025-06-01",
  },
  {
    payee: "Amazon",
    transactionCount: 12,
    firstDate: "2023-01-01",
    lastDate: "2025-07-01",
  },
  {
    payee: "Netflix",
    transactionCount: 3,
    firstDate: "2024-03-01",
    lastDate: "2025-05-01",
  },
];

describe("PAYEE_ROLLUP_BQL", () => {
  it("is the fixed aliased rollup statement over #entries", () => {
    expect(PAYEE_ROLLUP_BQL.includes("FROM #entries")).toBe(true);
    expect(PAYEE_ROLLUP_BQL.includes("transaction_count")).toBe(true);
    expect(PAYEE_ROLLUP_BQL.includes("GROUP BY payee")).toBe(true);
    expect(PAYEE_ROLLUP_BQL.includes("payee != ''")).toBe(true);
  });
});

describe("aggregatePayees", () => {
  it("maps named columns into typed rollups, count-desc by default", () => {
    const result = aggregatePayees(
      table([
        ["Netflix", 3, "2024-03-01", "2025-05-01"],
        ["Amazon", 12, "2023-01-01", "2025-07-01"],
        ["Starbucks", 5, "2024-01-01", "2025-06-01"],
      ]),
    );
    expect(result.map((row) => row.payee)).toEqual([
      "Amazon",
      "Starbucks",
      "Netflix",
    ]);
    expect(result[0]).toEqual({
      payee: "Amazon",
      transactionCount: 12,
      firstDate: "2023-01-01",
      lastDate: "2025-07-01",
    });
  });

  it("resolves columns by name regardless of order", () => {
    const reordered = [
      { name: "last_date", dtype: "date" },
      { name: "payee", dtype: "str" },
      { name: "first_date", dtype: "date" },
      { name: "transaction_count", dtype: "int" },
    ];
    const result = aggregatePayees(
      table([["2025-07-01", "Amazon", "2023-01-01", 12]], reordered),
    );
    expect(result).toEqual([
      {
        payee: "Amazon",
        transactionCount: 12,
        firstDate: "2023-01-01",
        lastDate: "2025-07-01",
      },
    ]);
  });

  it("returns empty for a null/empty table", () => {
    expect(aggregatePayees(null)).toEqual([]);
    expect(aggregatePayees(undefined)).toEqual([]);
    expect(aggregatePayees({ rows: [], types: TYPES })).toEqual([]);
  });

  it("fails soft when a required column is missing", () => {
    const missingCount = [
      { name: "payee", dtype: "str" },
      { name: "first_date", dtype: "date" },
      { name: "last_date", dtype: "date" },
    ];
    expect(
      aggregatePayees(
        table([["Amazon", "2023-01-01", "2025-07-01"]], missingCount),
      ),
    ).toEqual([]);
  });

  it("skips null/empty payees and unparseable counts", () => {
    const result = aggregatePayees(
      table([
        [null, 5, "2024-01-01", "2025-01-01"],
        ["", 5, "2024-01-01", "2025-01-01"],
        ["Amazon", null, "2024-01-01", "2025-01-01"],
        ["Amazon", "nope", "2024-01-01", "2025-01-01"],
        ["Starbucks", "7", "2024-01-01", "2025-06-01"],
      ]),
    );
    expect(result).toEqual([
      {
        payee: "Starbucks",
        transactionCount: 7,
        firstDate: "2024-01-01",
        lastDate: "2025-06-01",
      },
    ]);
  });

  it("merges duplicate payee rows by summing counts and spanning dates", () => {
    const result = aggregatePayees(
      table([
        ["Amazon", 4, "2024-06-01", "2024-12-01"],
        ["Amazon", 8, "2023-01-01", "2025-07-01"],
      ]),
    );
    expect(result).toEqual([
      {
        payee: "Amazon",
        transactionCount: 12,
        firstDate: "2023-01-01",
        lastDate: "2025-07-01",
      },
    ]);
  });

  it("folds case variants into one row shown under the most frequent casing", () => {
    const result = aggregatePayees(
      table([
        ["Burger King", 9, "2023-02-01", "2025-06-01"],
        ["Burger king", 2, "2022-11-01", "2025-07-01"],
      ]),
    );
    expect(result).toEqual([
      {
        payee: "Burger King",
        transactionCount: 11,
        firstDate: "2022-11-01",
        lastDate: "2025-07-01",
        // The detail screen opens both spellings (w21/046).
        otherSpellings: ["Burger king"],
      },
    ]);
  });

  it("keeps the winning casing regardless of variant row order", () => {
    const result = aggregatePayees(
      table([
        ["burger king", 2, "2022-11-01", "2024-01-01"],
        ["Burger King", 9, "2023-02-01", "2025-06-01"],
      ]),
    );
    expect(result[0]?.payee).toBe("Burger King");
    expect(result[0]?.transactionCount).toBe(11);
  });

  it("breaks a variant-count tie by the more recently used casing", () => {
    const result = aggregatePayees(
      table([
        ["NETFLIX", 3, "2024-01-01", "2024-06-01"],
        ["Netflix", 3, "2024-02-01", "2025-05-01"],
      ]),
    );
    expect(result[0]?.payee).toBe("Netflix");
    expect(result[0]?.transactionCount).toBe(6);
  });

  it("does not fold payees that differ beyond case", () => {
    const result = aggregatePayees(
      table([
        ["Burger King", 9, "2023-02-01", "2025-06-01"],
        ["Burger Kings", 2, "2022-11-01", "2025-07-01"],
      ]),
    );
    expect(result.map((row) => row.payee)).toEqual([
      "Burger King",
      "Burger Kings",
    ]);
  });

  it("parses string counts and skips non-numeric dtype surprises", () => {
    const result = aggregatePayees(
      table([
        ["Amazon", "12.9", "2023-01-01", "2025-07-01"],
        ["Netflix", true, "2024-01-01", "2025-01-01"],
        ["Uber", {}, "2024-01-01", "2025-01-01"],
      ]),
    );
    expect(result).toEqual([
      {
        payee: "Amazon",
        transactionCount: 12,
        firstDate: "2023-01-01",
        lastDate: "2025-07-01",
      },
    ]);
  });

  it("treats negative counts as zero rather than crashing", () => {
    const result = aggregatePayees(
      table([["Amazon", -3, "2023-01-01", "2025-07-01"]]),
    );
    expect(result[0]?.transactionCount).toBe(0);
  });

  it("breaks count ties alphabetically", () => {
    const result = aggregatePayees(
      table([
        ["Starbucks", 12, "2024-01-01", "2025-06-01"],
        ["Amazon", 12, "2023-01-01", "2025-07-01"],
      ]),
    );
    expect(result.map((row) => row.payee)).toEqual(["Amazon", "Starbucks"]);
  });
});

describe("filterMerchants", () => {
  it("returns all rows for an empty/whitespace query", () => {
    expect(filterMerchants(SAMPLE, "")).toEqual(SAMPLE);
    expect(filterMerchants(SAMPLE, "   ")).toEqual(SAMPLE);
  });

  it("matches case-insensitively on a substring of the payee", () => {
    expect(filterMerchants(SAMPLE, "net").map((row) => row.payee)).toEqual([
      "Netflix",
    ]);
    expect(filterMerchants(SAMPLE, "AMAZON").map((row) => row.payee)).toEqual([
      "Amazon",
    ]);
  });

  it("returns an empty list when nothing matches", () => {
    expect(filterMerchants(SAMPLE, "zzz")).toEqual([]);
  });
});

describe("sortMerchants", () => {
  it("sorts by count descending with alphabetical tiebreak", () => {
    expect(sortMerchants(SAMPLE, "count").map((row) => row.payee)).toEqual([
      "Amazon",
      "Starbucks",
      "Netflix",
    ]);
  });

  it("sorts alphabetically ascending", () => {
    expect(
      sortMerchants(SAMPLE, "alphabetical").map((row) => row.payee),
    ).toEqual(["Amazon", "Netflix", "Starbucks"]);
  });
});

// w21/812: the list counted a payment pre-entered for November, "4
// transactions", over a detail that reads "3 transactions".
// w23-routine/518: counts of their own, from an older read than the dates
// beside them, listed a new payee as "0 transactions".
describe("the directory's count through today", () => {
  const TODAY = "2026-10-23";
  const later = (rows: unknown[][]) =>
    table(rows, [
      { name: "payee", dtype: "str" },
      { name: "transaction_count", dtype: "int" },
    ]);

  /** Each merchant's count, from a rollup and an older or newer other read. */
  const listed = (rollup: unknown[][], laterRows: unknown[][]) =>
    Object.fromEntries(
      withCountsThrough(
        aggregatePayees(table(rollup)),
        later(laterRows),
        TODAY,
      ).map((merchant) => [merchant.payee, merchant.transactionCount]),
    );

  it("reads what to leave out: the entries after today", () => {
    expect(payeeLaterCountsBql(TODAY)).toBe(
      "SELECT payee, count(*) as transaction_count FROM #entries WHERE payee != '' AND date > 2026-10-23 GROUP BY payee",
    );
  });

  it("counts what was paid, and keeps the rollup's dates", () => {
    const merchants = aggregatePayees(
      table([["Qa20261020 Landlord", 4, "2026-08-01", "2026-11-01"]]),
    );
    expect(
      withCountsThrough(merchants, later([["Qa20261020 Landlord", 1]]), TODAY),
    ).toEqual([
      {
        payee: "Qa20261020 Landlord",
        transactionCount: 3,
        firstDate: "2026-08-01",
        lastDate: "2026-11-01",
      },
    ]);
  });

  it("sums a merchant's spellings, and counts none for one only scheduled", () => {
    const rollup = [
      ["Burger King", 4, "2026-01-01", "2026-11-01"],
      ["Burger king", 3, "2026-02-01", "2026-12-01"],
      ["Gym", 2, "2026-11-01", "2026-12-01"],
    ];
    expect(
      listed(rollup, [
        ["Burger King", 1],
        ["Burger king", 2],
        ["Gym", 2],
      ]),
    ).toEqual({ "Burger King": 4, Gym: 0 });
    // Before the read lands the rollup's counts stand.
    const merchants = aggregatePayees(table(rollup));
    expect(withCountsThrough(merchants, null, TODAY)).toEqual(merchants);
  });

  it("counts by the rollup when the other read is older", () => {
    // Opening a merchant reads the rollup again and nothing else, so what was
    // added elsewhere since is in the rollup alone.
    expect(
      listed(
        [
          ["New", 2, "2026-10-20", "2026-10-21"],
          ["Known", 3, "2026-08-01", "2026-10-23"],
          ["Today", 1, "2026-10-23", "2026-10-23"],
          ["New, one scheduled", 3, "2026-10-20", "2026-11-01"],
          ["New, only later", 2, "2026-11-01", "2026-11-02"],
          ["Rent", 5, "2026-07-01", "2026-11-01"],
        ],
        [["Rent", 1]],
      ),
    ).toEqual({
      New: 2,
      Known: 3,
      Today: 1,
      "New, one scheduled": 2,
      "New, only later": 0,
      Rent: 4,
    });
  });

  it("never counts none for a merchant with an entry through today, or all for one with a later one", () => {
    // The other read is newer, or of entries since taken out.
    expect(
      listed(
        [
          ["Rent", 2, "2026-10-01", "2026-11-01"],
          ["Paid", 2, "2026-09-01", "2026-10-01"],
        ],
        [
          ["Rent", 9],
          ["Paid", 1],
        ],
      ),
    ).toEqual({ Rent: 1, Paid: 2 });
  });

  it("matches a merchant whose spelling differs between the two reads", () => {
    expect(
      listed([["RENT", 4, "2026-07-01", "2026-12-01"]], [["Rent", 2]]),
    ).toEqual({ RENT: 2 });
  });

  it("is what the Merchants list shows", () => {
    const screen = require("fs")
      .readFileSync(
        require("path").join(
          __dirname,
          "..",
          "screens",
          "merchants-screen",
          "merchants-screen.tsx",
        ),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(screen.includes("query:payeeLaterCountsBql(today)")).toBe(true);
    expect(
      screen.includes(
        "withCountsThrough(aggregatePayees(rollupData?.queryShell?.table??null),laterData?.queryShell?.table??null,today,)",
      ),
    ).toBe(true);
  });
});

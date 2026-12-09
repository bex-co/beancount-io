import {
  aggregatePayees,
  filterMerchants,
  sortMerchants,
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

  it("breaks count ties in code-point order, not locale order", () => {
    // "Zebra" (Z = U+005A) precedes "apple" (a = U+0061) by code point,
    // while locale collation reads "apple" first.
    const rows: MerchantAggregate[] = [
      {
        payee: "apple",
        transactionCount: 3,
        firstDate: "2024-01-01",
        lastDate: "2024-02-01",
      },
      {
        payee: "Zebra",
        transactionCount: 3,
        firstDate: "2024-01-01",
        lastDate: "2024-02-01",
      },
    ];
    expect(sortMerchants(rows, "count").map((row) => row.payee)).toEqual([
      "Zebra",
      "apple",
    ]);
  });

  it("sorts alphabetically in code-point order, not locale order", () => {
    const rows: MerchantAggregate[] = [
      {
        payee: "apple",
        transactionCount: 3,
        firstDate: "2024-01-01",
        lastDate: "2024-02-01",
      },
      {
        payee: "Zebra",
        transactionCount: 5,
        firstDate: "2024-01-01",
        lastDate: "2024-02-01",
      },
    ];
    expect(sortMerchants(rows, "alphabetical").map((row) => row.payee)).toEqual(
      ["Zebra", "apple"],
    );
  });
});

// w21/812: the list counted a payment pre-entered for November, "4
// transactions", over a detail that reads "3 transactions".
describe("the directory's count through today", () => {
  const {
    payeeCountsThroughBql,
    withCountsThrough,
  } = require("../screens/merchants-screen/selectors/aggregate-payees");
  const counts = (rows: unknown[][]) =>
    table(rows, [
      { name: "payee", dtype: "str" },
      { name: "transaction_count", dtype: "int" },
    ]);

  it("reads only entries on or before today", () => {
    expect(payeeCountsThroughBql("2026-10-23")).toBe(
      "SELECT payee, count(*) as transaction_count FROM #entries WHERE payee != '' AND date <= 2026-10-23 GROUP BY payee",
    );
    expect(payeeCountsThroughBql("today").includes("date <=")).toBe(false);
  });

  it("counts what was paid, and keeps the rollup's dates", () => {
    const merchants = aggregatePayees(
      table([["Qa20261020 Landlord", 4, "2026-08-01", "2026-11-01"]]),
    );
    expect(
      withCountsThrough(merchants, counts([["Qa20261020 Landlord", 3]])),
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
    const merchants = aggregatePayees(
      table([
        ["Burger King", 2, "2026-01-01", "2026-09-01"],
        ["Burger king", 1, "2026-02-01", "2026-02-01"],
        ["Gym", 1, "2026-11-01", "2026-11-01"],
      ]),
    );
    const counted = withCountsThrough(
      merchants,
      counts([
        ["Burger King", 2],
        ["Burger king", 1],
      ]),
    );
    expect(
      counted.map((m: MerchantAggregate) => [m.payee, m.transactionCount]),
    ).toEqual([
      ["Burger King", 3],
      ["Gym", 0],
    ]);
    // Before the read lands the rollup's counts stand.
    expect(withCountsThrough(merchants, null)).toEqual(merchants);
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
    expect(screen.includes("query:payeeCountsThroughBql(today)")).toBe(true);
    expect(
      screen.includes(
        "withCountsThrough(aggregatePayees(rollupData?.queryShell?.table??null),countsData?.queryShell?.table??null,)",
      ),
    ).toBe(true);
  });
});

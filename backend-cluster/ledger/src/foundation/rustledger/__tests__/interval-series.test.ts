import { readFileSync } from "fs";
import path from "path";
import type { DirectiveJson } from "@rustledger/wasm";
import { buildPriceMap } from "../price-map";
import { BadUserInputError } from "@/shared/errors";
import {
  accountBalanceSeries,
  intervalRanges,
  intervalTotals,
  MAX_REPORT_INTERVALS,
  type IntervalKey,
} from "../interval-series";
import favaFiscalGolden from "./fava-fiscal-intervals.golden.json";
import favaIntervalCounts from "./fava-interval-counts.golden.json";

describe("intervalRanges", () => {
  it("buckets months (with a leap-year February end)", () => {
    const ranges = intervalRanges("2024-01-15", "2024-03-10", "month");
    expect(ranges.map((r) => [r.begin, r.end, r.endInclusive])).toEqual([
      ["2024-01-01", "2024-02-01", "2024-01-31"],
      ["2024-02-01", "2024-03-01", "2024-02-29"],
      ["2024-03-01", "2024-04-01", "2024-03-31"],
    ]);
  });

  it("buckets years", () => {
    const ranges = intervalRanges("2023-06-01", "2024-02-01", "year");
    expect(ranges.map((r) => r.endInclusive)).toEqual([
      "2023-12-31",
      "2024-12-31",
    ]);
  });

  it("buckets quarters", () => {
    const ranges = intervalRanges("2024-02-15", "2024-08-01", "quarter");
    expect(ranges.map((r) => [r.begin, r.endInclusive])).toEqual([
      ["2024-01-01", "2024-03-31"],
      ["2024-04-01", "2024-06-30"],
      ["2024-07-01", "2024-09-30"],
    ]);
  });

  it("preserves years below 100 in day and week arithmetic", () => {
    expect(
      intervalRanges("0099-01-01", "0099-01-03", "day", false).map((range) => [
        range.begin,
        range.end,
        range.endInclusive,
      ]),
    ).toEqual([
      ["0099-01-01", "0099-01-02", "0099-01-01"],
      ["0099-01-02", "0099-01-03", "0099-01-02"],
    ]);
    expect(intervalRanges("0099-01-01", "0099-01-02", "week")[0].begin).toBe(
      "0098-12-29",
    );
  });

  it("saturates at 9999-12-31 past the last representable year, like fava", () => {
    // Fava's every get_next catches the year-10000 overflow and returns
    // date.max; the port built "10000-01-01", which sorts before every
    // four-digit year, so the range loop spun to its 100_000 guard and
    // emitted garbage ranges with five-digit years.
    const shape = (ranges: Array<{ begin: string; end: string }>) =>
      ranges.map((r) => [r.begin, r.end]);
    expect(shape(intervalRanges("9999-12-15", "9999-12-16", "month"))).toEqual([
      ["9999-12-01", "9999-12-31"],
    ]);
    expect(
      shape(intervalRanges("9999-12-15", "9999-12-16", "quarter")),
    ).toEqual([["9999-10-01", "9999-12-31"]]);
    expect(shape(intervalRanges("9999-12-15", "9999-12-16", "year"))).toEqual([
      ["9999-01-01", "9999-12-31"],
    ]);
    // A week straddling New Year 10000 leaps past it the same way.
    expect(shape(intervalRanges("9999-12-28", "9999-12-30", "week"))).toEqual([
      ["9999-12-27", "9999-12-31"],
    ]);
    expect(
      shape(intervalRanges("9999-12-28", "9999-12-30", "week", false)),
    ).toEqual([["9999-12-28", "9999-12-30"]]);
  });

  it("preserves chart series when a ledger includes a 9999-12-31 transaction", () => {
    // The first entry is within ten years of it: from 2024 the years are
    // more than a report holds (w31-routine/392).
    const directives: DirectiveJson[] = [
      {
        type: "transaction",
        date: "9990-01-15",
        flag: "*",
        narration: "jan",
        tags: [],
        links: [],
        postings: [
          {
            account: "Expenses:Food",
            units: { number: "10", currency: "USD" },
          },
          { account: "Assets:Cash", units: { number: "-10", currency: "USD" } },
        ],
      },
      {
        type: "transaction",
        date: "9999-12-31",
        flag: "*",
        narration: "far-future",
        tags: [],
        links: [],
        postings: [
          { account: "Expenses:Food", units: { number: "5", currency: "USD" } },
          { account: "Assets:Cash", units: { number: "-5", currency: "USD" } },
        ],
      },
    ];
    const rows = intervalTotals(
      directives,
      "year",
      ["Expenses:Food"],
      "units",
      buildPriceMap([]),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].date).toBe("9990-12-31");
    expect(rows[0].balance).toEqual({ USD: "10" });
  });
});

describe("interval key normalization — every IntervalKey member", () => {
  // One fixed span; each canonical interval yields DISTINCT boundaries over
  // it, so any silent degradation (the old `replace(/ly$/, "")` turned "daily"
  // into "dai" and fell back to month) fails the exact-boundary assertion.
  const SPAN: [string, string] = ["2024-01-10", "2024-01-16"];

  const EXPECTED: Record<
    "year" | "quarter" | "month" | "week" | "day",
    Array<[string, string]>
  > = {
    year: [["2024-01-01", "2025-01-01"]],
    quarter: [["2024-01-01", "2024-04-01"]],
    month: [["2024-01-01", "2024-02-01"]],
    // 2024-01-08 and 2024-01-15 are Mondays.
    week: [
      ["2024-01-08", "2024-01-15"],
      ["2024-01-15", "2024-01-22"],
    ],
    day: [
      ["2024-01-10", "2024-01-11"],
      ["2024-01-11", "2024-01-12"],
      ["2024-01-12", "2024-01-13"],
      ["2024-01-13", "2024-01-14"],
      ["2024-01-14", "2024-01-15"],
      ["2024-01-15", "2024-01-16"],
    ],
  };

  const KEY_TO_CANONICAL: Record<
    Exclude<IntervalKey, `fiscal_${string}`>,
    keyof typeof EXPECTED
  > = {
    year: "year",
    yearly: "year",
    quarter: "quarter",
    quarterly: "quarter",
    month: "month",
    monthly: "month",
    week: "week",
    weekly: "week",
    day: "day",
    daily: "day",
  };

  for (const [key, canonical] of Object.entries(KEY_TO_CANONICAL) as Array<
    [IntervalKey, keyof typeof EXPECTED]
  >) {
    it(`"${key}" buckets by ${canonical}`, () => {
      const ranges = intervalRanges(SPAN[0], SPAN[1], key);
      expect(ranges.map((r) => [r.begin, r.end])).toEqual(EXPECTED[canonical]);
    });
  }
});

const LEDGER: DirectiveJson[] = [
  {
    type: "transaction",
    date: "2024-01-15",
    flag: "*",
    narration: "jan",
    tags: [],
    links: [],
    postings: [
      { account: "Assets:Cash", units: { number: "1000", currency: "USD" } },
      { account: "Income:Salary", units: { number: "-1000", currency: "USD" } },
    ],
  },
  {
    type: "transaction",
    date: "2024-02-20",
    flag: "*",
    narration: "feb",
    tags: [],
    links: [],
    postings: [
      { account: "Assets:Cash", units: { number: "2000", currency: "USD" } },
      { account: "Income:Salary", units: { number: "-2000", currency: "USD" } },
    ],
  },
];

const usdMap = buildPriceMap([]);

describe("intervalTotals matches on account boundaries (w21/180)", () => {
  const txn = (account: string, amount: string): DirectiveJson =>
    ({
      type: "transaction",
      date: "2024-01-10",
      flag: "*",
      postings: [
        { account, units: { number: amount, currency: "USD" } },
        {
          account: "Assets:Cash",
          units: { number: `-${amount}`, currency: "USD" },
        },
      ],
    }) as unknown as DirectiveJson;
  const ledger = [
    txn("Expenses:Transport", "40"),
    txn("Expenses:Transport:Bus", "5"),
    txn("Expenses:Transportation", "60"),
  ];

  it("counts the account and its children, not a sibling sharing the text prefix", () => {
    const rows = intervalTotals(
      ledger,
      "month",
      ["Expenses:Transport"],
      "USD",
      usdMap,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].balance).toEqual({ USD: "45" });
    expect(Object.keys(rows[0].account_balances ?? {}).sort()).toEqual([
      "Expenses:Transport",
      "Expenses:Transport:Bus",
    ]);
  });

  it("returns nothing for a name that is only a text prefix of real accounts", () => {
    const rows = intervalTotals(
      ledger,
      "month",
      ["Expenses:Trans"],
      "USD",
      usdMap,
    );
    expect(rows.every((r) => Object.keys(r.balance).length === 0)).toBe(true);
  });

  // w1/191: an omitted accountName arrives as "", which matched nothing.
  it("counts every account for the empty (root) prefix", () => {
    const rows = intervalTotals(ledger, "month", [""], "USD", usdMap);
    expect(rows).toHaveLength(1);
    expect(rows[0].account_balances).toEqual({
      "Expenses:Transport": { USD: "40" },
      "Expenses:Transport:Bus": { USD: "5" },
      "Expenses:Transportation": { USD: "60" },
      "Assets:Cash": { USD: "-105" },
    });
    // Balanced transactions net to zero across every account.
    expect(rows[0].balance).toEqual({});
  });
});

describe("intervalTotals (periodic flows)", () => {
  it("sums per-interval postings for the prefix with an account breakdown", () => {
    const rows = intervalTotals(LEDGER, "month", ["Income"], "USD", usdMap);
    expect(rows).toEqual([
      {
        date: "2024-01-31",
        balance: { USD: "-1000" },
        account_balances: { "Income:Salary": { USD: "-1000" } },
      },
      {
        date: "2024-02-29",
        balance: { USD: "-2000" },
        account_balances: { "Income:Salary": { USD: "-2000" } },
      },
    ]);
  });
});

describe("accountBalanceSeries through today (w21/1014)", () => {
  const tx = (
    date: string,
    amount: string,
    counter: string,
  ): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration: date,
    tags: [],
    links: [],
    postings: [
      { account: "Assets:Bank", units: { number: amount, currency: "USD" } },
      { account: counter, units: { number: `-${amount}`, currency: "USD" } },
    ],
  });
  const ledger = [
    tx("2026-09-01", "10000", "Equity:Opening"),
    tx("2026-10-28", "-3000", "Expenses:Rent"),
    tx("2026-11-15", "-500", "Expenses:Food"),
  ];

  it("leaves out entries later in the current month, but not in later months", () => {
    const rows = accountBalanceSeries(
      ledger,
      "month",
      ["Assets"],
      "USD",
      usdMap,
      undefined,
      { today: "2026-10-22" },
    );
    expect(rows).toEqual([
      { date: "2026-09-30", balance: { USD: "10000" } },
      { date: "2026-10-31", balance: { USD: "10000" } },
      { date: "2026-11-30", balance: { USD: "6500" } },
    ]);
  });

  it("counts the entry once today reaches its date", () => {
    const rows = accountBalanceSeries(
      ledger,
      "month",
      ["Assets"],
      "USD",
      usdMap,
      undefined,
      { today: "2026-10-28" },
    );
    expect(rows[1]).toEqual({ date: "2026-10-31", balance: { USD: "7000" } });
  });

  it("changes nothing for a ledger with no entries after today", () => {
    const rows = accountBalanceSeries(
      ledger.slice(0, 2),
      "month",
      ["Assets"],
      "USD",
      usdMap,
      undefined,
      { today: "2026-12-31" },
    );
    expect(rows.at(-1)).toEqual({
      date: "2026-10-31",
      balance: { USD: "7000" },
    });
  });
});

describe("accountBalanceSeries (cumulative stock)", () => {
  it("accumulates end-of-interval balances", () => {
    const rows = accountBalanceSeries(
      LEDGER,
      "month",
      ["Assets"],
      "USD",
      usdMap,
    );
    expect(rows).toEqual([
      { date: "2024-01-31", balance: { USD: "1000" } },
      { date: "2024-02-29", balance: { USD: "3000" } },
    ]);
  });

  // w21/888: a U-flagged transaction counts in the series, as it does in the
  // Accounts tab's tree (Fava leaves it out for its `unrealized` plugin).
  const unrealizedOnly: DirectiveJson[] = [
    {
      type: "transaction",
      date: "2024-01-15",
      flag: "U",
      narration: "unrealized gain",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Investments",
          units: { number: "10", currency: "USD" },
        },
        {
          account: "Income:PnL:Unrealized",
          units: { number: "-10", currency: "USD" },
        },
      ],
    },
  ];

  it("counts a U-flagged transaction in the cumulative balance", () => {
    const rows = accountBalanceSeries(
      unrealizedOnly,
      "month",
      ["Assets"],
      "USD",
      usdMap,
    );
    expect(rows.at(-1)?.balance).toEqual({ USD: "10" });
  });

  it("adds a same-interval U-flagged transaction to the realized ones", () => {
    const mixed: DirectiveJson[] = [...unrealizedOnly, ...LEDGER];
    const rows = accountBalanceSeries(
      mixed,
      "month",
      ["Assets"],
      "USD",
      usdMap,
    );
    expect(rows).toEqual([
      { date: "2024-01-31", balance: { USD: "1010" } },
      { date: "2024-02-29", balance: { USD: "3010" } },
    ]);
  });
});

describe("cost-lot valuation flows through the series (issue #5)", () => {
  // Buy 10 HOOL {10 USD}; no HOOL market price exists.
  const heldAtCost: DirectiveJson[] = [
    {
      type: "transaction",
      date: "2024-01-10",
      flag: "*",
      narration: "buy HOOL",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Investments",
          units: { number: "10", currency: "HOOL" },
          cost: { number: { kind: "per_unit", value: "10" }, currency: "USD" },
        },
        { account: "Assets:Cash", units: { number: "-100", currency: "USD" } },
      ],
    },
  ];

  it("net worth under at_value falls back to cost (100 USD, not 10 HOOL)", () => {
    const rows = accountBalanceSeries(
      heldAtCost,
      "month",
      ["Assets:Investments"],
      "at_value",
      usdMap,
    );
    // Was returning { HOOL: "10" }; now the cost fallback -> { USD: "100" }.
    expect(rows.at(-1)?.balance).toEqual({ USD: "100" });
  });

  it("under a plain currency conversion with a USD cost, the lot stays in units", () => {
    // convert_position: cost currency USD == target USD, no HOOL price -> units.
    const rows = accountBalanceSeries(
      heldAtCost,
      "month",
      ["Assets:Investments"],
      "USD",
      usdMap,
    );
    expect(rows.at(-1)?.balance).toEqual({ HOOL: "10" });
  });
});

describe("intervalTotals does NOT exclude U-flagged flows (Fava parity)", () => {
  it("includes a U-flagged transaction in the per-interval flow total", () => {
    const uTxn: DirectiveJson[] = [
      {
        type: "transaction",
        date: "2024-01-15",
        flag: "U",
        narration: "unrealized",
        tags: [],
        links: [],
        postings: [
          {
            account: "Income:PnL:Unrealized",
            units: { number: "-10", currency: "USD" },
          },
          {
            account: "Assets:Investments",
            units: { number: "10", currency: "USD" },
          },
        ],
      },
    ];
    const rows = intervalTotals(uTxn, "month", ["Income"], "USD", usdMap);
    // interval_totals (flow) keeps U-flagged postings — unlike account_balance.
    expect(rows).toEqual([
      {
        date: "2024-01-31",
        balance: { USD: "-10" },
        account_balances: { "Income:PnL:Unrealized": { USD: "-10" } },
      },
    ]);
  });
});

describe("chart span parity (Fava _date_first / _date_last)", () => {
  it("ignores commodity/open/price directives dated before the first transaction", () => {
    // Fava's FilteredLedger derives date_first from the first *Transaction* only —
    // a `2009-05-01 commodity RGAGX` (or a 1980 open, or an old seed price) must
    // NOT drag the axis back and generate ~15 years of empty buckets.
    const withOldSeed: DirectiveJson[] = [
      {
        type: "commodity",
        date: "2009-05-01",
        currency: "RGAGX",
      } as DirectiveJson,
      {
        type: "open",
        date: "1980-05-12",
        account: "Assets:Cash",
        currencies: [],
      } as DirectiveJson,
      {
        type: "price",
        date: "2005-01-01",
        currency: "HOOL",
        amount: { number: "1", currency: "USD" },
      } as DirectiveJson,
      ...LEDGER,
    ];
    const rows = accountBalanceSeries(
      withOldSeed,
      "month",
      ["Assets"],
      "USD",
      usdMap,
    );
    // Exactly the two transaction months — the same as the bare LEDGER.
    expect(rows.map((r) => r.date)).toEqual(["2024-01-31", "2024-02-29"]);
  });

  // w21/889: a price dated after the last transaction added an empty month to
  // the flow totals, and Reports anchored on it.
  it("ends the flow totals at the last transaction, not at a later price", () => {
    const withLaterPrice: DirectiveJson[] = [
      ...LEDGER,
      {
        type: "price",
        date: "2024-03-10",
        currency: "HOOL",
        amount: { number: "5", currency: "USD" },
      } as DirectiveJson,
    ];
    const flow = intervalTotals(
      withLaterPrice,
      "month",
      ["Assets"],
      "USD",
      usdMap,
    );
    const bare = intervalTotals(LEDGER, "month", ["Assets"], "USD", usdMap);
    expect(flow.map((r) => r.date)).toEqual(bare.map((r) => r.date));
    expect(flow.map((r) => r.date).includes("2024-03-31")).toBe(false);
  });

  it("extends the last date to include a trailing Price (Transaction|Price + 1 day)", () => {
    const withTrailingPrice: DirectiveJson[] = [
      ...LEDGER,
      {
        type: "price",
        date: "2024-03-10",
        currency: "HOOL",
        amount: { number: "5", currency: "USD" },
      } as DirectiveJson,
    ];
    const rows = accountBalanceSeries(
      withTrailingPrice,
      "month",
      ["Assets"],
      "USD",
      usdMap,
    );
    expect(rows.map((r) => r.date)).toEqual([
      "2024-01-31",
      "2024-02-29",
      "2024-03-31",
    ]);
  });
});

describe("complete report intervals", () => {
  it.each([
    ["day", "2026-01-01", "2026-04-10", "2026-04-09", 99],
    ["day", "2026-01-01", "2026-04-11", "2026-04-10", 100],
    ["day", "2026-01-01", "2026-04-12", "2026-04-11", 101],
    ["daily", "2026-01-01", "2027-01-01", "2026-12-31", 365],
    ["month", "2016-01-01", "2027-01-01", "2026-12-31", 132],
  ] as const)(
    "returns every %s interval from %s to %s",
    (key, begin, end, last, count) => {
      const directives: DirectiveJson[] = [
        [begin, "100"],
        [last, "200"],
      ].map(([date, amount]) => ({
        type: "transaction",
        date,
        flag: "*",
        narration: "Income",
        tags: [],
        links: [],
        postings: [
          {
            account: "Assets:Checking",
            units: { number: amount, currency: "USD" },
          },
          {
            account: "Income:Salary",
            units: { number: `-${amount}`, currency: "USD" },
          },
        ],
      }));
      const rows = intervalTotals(directives, key, ["Income"], "USD", usdMap, {
        begin,
        end,
      });
      expect(rows).toHaveLength(count);
      expect(rows[0].date).toBe(key === "month" ? "2016-01-31" : begin);
      expect(rows.at(-1)?.date).toBe(last);
      expect(rows[0].balance).toEqual({ USD: "-100" });
      expect(
        rows.reduce((sum, row) => sum + Number(row.balance.USD ?? 0), 0),
      ).toBe(-300);
    },
  );
});

/**
 * w6/011. The quarter floor compared `m > boundary`, so a report whose first
 * activity fell in April, July, or October began a quarter early with an
 * empty bucket. Fava floors to the quarter containing the date.
 */
describe("quarter floor", () => {
  const quarterStart = (month: number) =>
    [1, 1, 1, 4, 4, 4, 7, 7, 7, 10, 10, 10][month - 1];
  const days = (month: number) =>
    [1, 15, new Date(Date.UTC(2024, month, 0)).getUTCDate()].map(
      (day) =>
        `2024-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    );

  it.each(["quarter", "quarterly"] as const)(
    "opens the %s containing every day of every month",
    (key) => {
      for (let month = 1; month <= 12; month += 1) {
        for (const date of days(month)) {
          // The chart span's end is exclusive: the last activity plus a day.
          const next = new Date(`${date}T00:00:00Z`);
          next.setUTCDate(next.getUTCDate() + 1);
          const [first] = intervalRanges(
            date,
            next.toISOString().slice(0, 10),
            key,
          );
          expect({ date, begin: first.begin }).toEqual({
            date,
            begin: `2024-${String(quarterStart(month)).padStart(2, "0")}-01`,
          });
        }
      }
    },
  );

  const rent = (date: string): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration: "Rent",
    tags: [],
    links: [],
    postings: [
      { account: "Assets:Bank", units: { number: "2400", currency: "USD" } },
      {
        account: "Income:RealEstate:Rent",
        units: { number: "-2400", currency: "USD" },
      },
    ],
  });

  it("starts a default report in the quarter of its first activity", () => {
    const rows = intervalTotals(
      [rent("2024-04-01")],
      "quarter",
      ["Income"],
      "USD",
      usdMap,
    );
    expect(rows).toEqual([
      {
        date: "2024-06-30",
        balance: { USD: "-2400" },
        account_balances: { "Income:RealEstate:Rent": { USD: "-2400" } },
      },
    ]);
  });

  it("keeps an empty quarter inside the activity span", () => {
    const rows = intervalTotals(
      [rent("2024-04-01"), rent("2024-10-01")],
      "quarterly",
      ["Income"],
      "USD",
      usdMap,
    );
    expect(rows.map((row) => [row.date, row.balance])).toEqual([
      ["2024-06-30", { USD: "-2400" }],
      ["2024-09-30", {}],
      ["2024-12-31", { USD: "-2400" }],
    ]);
  });

  it("leaves an explicit window's boundaries alone", () => {
    const rows = intervalTotals(
      [rent("2024-04-01")],
      "quarter",
      ["Income"],
      "USD",
      usdMap,
      { begin: "2024-04-01", end: "2025-10-01" },
    );
    expect(rows[0].date).toBe("2024-06-30");
    expect(rows).toHaveLength(6);
  });

  it("starts the cumulative series in the same quarter", () => {
    const rows = accountBalanceSeries(
      [rent("2024-07-01")],
      "quarter",
      ["Assets"],
      "USD",
      usdMap,
    );
    expect(rows).toEqual([{ date: "2024-09-30", balance: { USD: "2400" } }]);
  });
});

/**
 * w6/012. Interval names were matched case-sensitively, so a capitalised
 * `Daily` or `Weekly` fell through to the monthly fallback and a month's 31
 * daily points came back as one aggregate. Fava lowercases the name first.
 */
describe("interval name case", () => {
  const ends = (key: string) =>
    intervalRanges("2024-02-10", "2025-03-05", key as IntervalKey).map(
      (range) => range.endInclusive,
    );
  const spellings = (name: string) => [
    name,
    name[0].toUpperCase() + name.slice(1),
    name.toUpperCase(),
    name
      .split("")
      .map((c, i) => (i % 2 ? c.toUpperCase() : c))
      .join(""),
  ];

  it.each([
    "year",
    "yearly",
    "quarter",
    "quarterly",
    "month",
    "monthly",
    "week",
    "weekly",
    "day",
    "daily",
  ])("groups %s the same in every letter case", (name) => {
    const expected = ends(name);
    for (const spelling of spellings(name))
      expect({ spelling, ends: ends(spelling) }).toEqual({
        spelling,
        ends: expected,
      });
  });

  it("still tells the five groupings apart", () => {
    expect(
      ["Yearly", "Quarterly", "Monthly", "Weekly", "Daily"].map(
        (key) => ends(key).length,
      ),
    ).toEqual([2, 5, 14, 57, 389]);
  });

  // w23-routine/159: unknown names refuse instead of falling back to monthly
  // (`interval=BOGUS` used to answer monthly buckets, no error).
  it.each(["BOGUS", "fortnightly", "constructor", "toString", "__proto__"])(
    "refuses the unknown name %s",
    (name) => {
      expect(() => ends(name)).toThrow(
        `Unsupported interval "${name}": pass day, week, month, quarter, or year`,
      );
    },
  );

  it('treats "" as unset (monthly), the dashboard\'s unset spelling', () => {
    expect(ends("")).toEqual(ends("month"));
  });

  const spend = (date: string, amount: string): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration: "Spend",
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: amount, currency: "USD" } },
      {
        account: "Assets:Checking",
        units: { number: `-${amount}`, currency: "USD" },
      },
    ],
  });
  const may = [
    spend("2017-05-03", "10"),
    spend("2017-05-17", "20"),
    spend("2017-05-31", "30"),
  ];
  const window = { begin: "2017-05-01", end: "2017-06-01" };

  it.each([
    ["daily", "Daily", 31],
    ["weekly", "Weekly", 5],
  ] as const)(
    "reports %s and %s over May identically",
    (lower, title, count) => {
      const read = (key: string) =>
        intervalTotals(
          may,
          key as IntervalKey,
          ["Expenses"],
          "USD",
          usdMap,
          window,
        );
      const rows = read(lower);
      expect(rows).toHaveLength(count);
      expect(read(title)).toEqual(rows);
      expect(
        rows.reduce((sum, row) => sum + Number(row.balance.USD ?? 0), 0),
      ).toBe(60);
    },
  );
});

/**
 * w31-routine/222. A ledger with a `fiscal-year-end` could not group a report by
 * fiscal year or quarter: `fiscal_year` and `fiscal_quarter` were refused as
 * unknown names, though Fava 1.31 offers both (`get_interval(value, fye)`).
 */
describe("fiscal intervals", () => {
  // Fava 1.31's boundaries for each span (`fava-fiscal-intervals.golden.json`).
  const corpus = favaFiscalGolden as unknown as {
    cases: Array<
      [IntervalKey, string, string, string, boolean, string[] | null]
    >;
  };
  const ends = (
    key: IntervalKey,
    fye: string | undefined,
    begin: string,
    end: string,
    complete = true,
  ) => {
    const ranges = intervalRanges(begin, end, key, complete, fye);
    return [ranges[0].begin, ...ranges.map((range) => range.end)];
  };

  it("bounds every span of the corpus as Fava 1.31 does", () => {
    expect(corpus.cases.length).toBeGreaterThanOrEqual(600);
    const differences = corpus.cases.filter(
      ([key, fye, begin, end, complete, expected]) => {
        let actual: string[] | null;
        try {
          actual = ends(key, fye, begin, end, complete);
        } catch {
          actual = null;
        }
        return JSON.stringify(actual) !== JSON.stringify(expected);
      },
    );
    expect(differences).toEqual([]);
  });

  it("groups the note's ledger by fiscal year and fiscal quarter", () => {
    const span: [string, string] = ["2026-01-01", "2026-08-29"];
    expect(ends("fiscal_year", "03-31", ...span)).toEqual([
      "2025-04-01",
      "2026-04-01",
      "2027-04-01",
    ]);
    expect(ends("fiscal_quarter", "06-30", ...span)).toEqual([
      "2026-01-01",
      "2026-04-01",
      "2026-07-01",
      "2026-10-01",
    ]);
  });

  it("reads the names in any letter case, as Fava lowercases them", () => {
    const span: [string, string] = ["2026-01-01", "2026-08-29"];
    expect(ends("Fiscal_Year" as IntervalKey, "03-31", ...span)).toEqual(
      ends("fiscal_year", "03-31", ...span),
    );
    expect(ends("FISCAL_QUARTER" as IntervalKey, "03-31", ...span)).toEqual(
      ends("fiscal_quarter", "03-31", ...span),
    );
  });

  it.each([undefined, "12-31", "13-45"])(
    "refuses both names when the fiscal year end is %s, naming the option",
    (fye) => {
      for (const key of ["fiscal_year", "fiscal_quarter"] as const) {
        expect(() => ends(key, fye, "2026-01-01", "2026-08-29")).toThrow(
          /^Unsupported interval "fiscal_(year|quarter)": this ledger's fiscal year is the calendar year\. Set the fiscal-year-end option/,
        );
      }
    },
  );

  it("refuses fiscal quarters of a year that starts mid-month", () => {
    expect(() =>
      ends("fiscal_quarter", "04-05", "2026-01-01", "2026-08-29"),
    ).toThrow(
      'Unsupported interval "fiscal_quarter": a fiscal year ending 04-05 does not start on the first of a month, so it has no quarters.',
    );
    expect(ends("fiscal_year", "04-05", "2026-01-01", "2026-08-29")).toEqual([
      "2025-04-06",
      "2026-04-06",
      "2027-04-06",
    ]);
  });

  it("names the fiscal intervals when it refuses an unknown one", () => {
    expect(() =>
      ends("fiscal" as IntervalKey, "03-31", "2026-01-01", "2026-08-29"),
    ).toThrow(
      "or fiscal_year or fiscal_quarter on a ledger with a fiscal-year-end option.",
    );
  });

  const spend = (date: string, amount: string): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration: "Spend",
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: amount, currency: "USD" } },
      {
        account: "Assets:Checking",
        units: { number: `-${amount}`, currency: "USD" },
      },
    ],
  });
  const ledger = [spend("2026-02-10", "15.49"), spend("2026-07-03", "1800.00")];

  it("labels each total by its interval's last day", () => {
    const rows = intervalTotals(
      ledger,
      "fiscal_year",
      ["Expenses"],
      "USD",
      usdMap,
      undefined,
      {
        fiscalYearEnd: "03-31",
      },
    );
    expect(rows.map((row) => [row.date, row.balance])).toEqual([
      ["2026-03-31", { USD: "15.49" }],
      ["2027-03-31", { USD: "1800.00" }],
    ]);
  });

  it("runs a balance series to each fiscal quarter's end", () => {
    const rows = accountBalanceSeries(
      ledger,
      "fiscal_quarter",
      ["Assets"],
      "USD",
      usdMap,
      { begin: "2025-07-01", end: "2026-07-01" },
      { today: "2026-12-01", fiscalYearEnd: "06-30" },
    );
    expect(rows).toEqual([
      { date: "2025-09-30", balance: {} },
      { date: "2025-12-31", balance: {} },
      { date: "2026-03-31", balance: { USD: "-15.49" } },
      { date: "2026-06-30", balance: { USD: "-15.49" } },
    ]);
  });
});

/**
 * w31-routine/307. The key was validated only once there was something to bucket: a
 * selection without a transaction returned `[]` before the interval was
 * resolved, so `interval=bogus` with a filter matching nothing (or on a ledger
 * with no transaction yet) answered an empty 200 instead of the refusal.
 */
describe("an empty selection still validates the interval (w31-routine/307)", () => {
  const opens: DirectiveJson[] = ["Assets:Cash", "Expenses:Food"].map(
    (account) => ({
      type: "open",
      date: "2026-01-01",
      account,
      currencies: ["USD"],
    }),
  );
  const series = {
    intervalTotals: (key: string, window?: { begin: string; end: string }) =>
      intervalTotals(
        opens,
        key as IntervalKey,
        ["Expenses"],
        "USD",
        usdMap,
        window,
      ),
    accountBalanceSeries: (
      key: string,
      window?: { begin: string; end: string },
    ) =>
      accountBalanceSeries(
        opens,
        key as IntervalKey,
        ["Assets"],
        "USD",
        usdMap,
        window,
        { today: "2026-12-01" },
      ),
  };

  it.each(Object.keys(series) as Array<keyof typeof series>)(
    "%s refuses an unknown name and a fiscal one without the option",
    (name) => {
      const read = series[name];
      expect(() => read("bogus")).toThrow(
        'Unsupported interval "bogus": pass day, week, month, quarter, or year',
      );
      for (const key of ["fiscal_year", "fiscal_quarter"]) {
        expect(() => read(key)).toThrow(
          `Unsupported interval "${key}": this ledger's fiscal year is the calendar year.`,
        );
      }
    },
  );

  it.each(Object.keys(series) as Array<keyof typeof series>)(
    "%s still answers month and the unset spelling with no rows",
    (name) => {
      expect(series[name]("month")).toEqual([]);
      expect(series[name]("")).toEqual([]);
    },
  );

  it("refuses an unknown name over a backwards range", () => {
    expect(() =>
      intervalRanges("2026-02-01", "2026-01-01", "bogus" as IntervalKey),
    ).toThrow('Unsupported interval "bogus"');
    expect(intervalRanges("2026-02-01", "2026-01-01", "month")).toEqual([]);
  });
});

/**
 * w31-routine/392. A report took a span of any length: `interval=day` over 1980-2020
 * held the API for 12 s in production, and past a 100,000-step loop guard the
 * last row silently covered every remaining year, holding every expense of
 * the ledger. A span of more intervals than a report holds is refused before
 * any row is built, naming the count Fava 1.31 would build.
 */
describe("the report interval limit (w31-routine/392)", () => {
  const corpus = favaIntervalCounts as unknown as {
    cases: Array<[IntervalKey, string, string, string, boolean, number]>;
  };
  const dayBefore = (date: string) =>
    new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000)
      .toISOString()
      .slice(0, 10);
  const refusal = (key: string, begin: string, end: string, count: number) =>
    `Too many intervals: "${key}" splits ${begin} through ${dayBefore(end)} into ${count.toLocaleString("en-US")} intervals, and a report holds at most 3,660 (ten years of days). Pass a coarser interval or a shorter time.`;

  it("is ten years of days", () => {
    expect(MAX_REPORT_INTERVALS).toBe(3_660);
  });

  it("is the limit backend-v2 states on REST, GraphQL and MCP", () => {
    // Packages import nothing from each other, so its text is read here: the
    // `interval` description each surface serves, and the MCP guide.
    const backendV2 = (file: string) =>
      readFileSync(
        path.resolve(__dirname, "../../../../../backend-v2", file),
        "utf8",
      ).replace(/\s+/g, " ");
    const stated = `A report holds at most ${MAX_REPORT_INTERVALS.toLocaleString("en-US")} intervals`;
    expect(
      backendV2("src/features/ledger/utils/report-conversion.ts"),
    ).toContain(stated);
    expect(backendV2("docs/mcp.md")).toContain(stated);
  });

  it("answers each span of the corpus within the limit and refuses the rest, counting as Fava 1.31 does", () => {
    // Fava 1.31's count for each span (`fava-interval-counts.golden.json`):
    // each interval at the limit and one past it, from several starts.
    expect(corpus.cases.length).toBeGreaterThanOrEqual(250);
    for (const key of [
      "day",
      "week",
      "month",
      "quarter",
      "year",
      "fiscal_year",
      "fiscal_quarter",
    ]) {
      const counts = corpus.cases
        .filter((entry) => entry[0] === key)
        .map((entry) => entry[5]);
      expect(counts).toContain(MAX_REPORT_INTERVALS);
      expect(counts).toContain(MAX_REPORT_INTERVALS + 1);
    }
    const differences = corpus.cases.filter(
      ([key, fye, begin, end, complete, count]) => {
        let actual: number | string;
        try {
          actual = intervalRanges(begin, end, key, complete, fye).length;
        } catch (error) {
          actual = (error as Error).message;
        }
        const expected =
          count <= MAX_REPORT_INTERVALS
            ? count
            : refusal(key, begin, end, count);
        return actual !== expected;
      },
    );
    expect(differences).toEqual([]);
  });

  const expense = (date: string): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration: "spend",
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: "5", currency: "USD" } },
      { account: "Assets:Cash", units: { number: "-5", currency: "USD" } },
    ],
  });
  const ledger = [expense("1500-06-01"), expense("2016-03-02")];
  const series = {
    intervalTotals: (key: IntervalKey, window?: IntervalWindowArg) =>
      intervalTotals(ledger, key, ["Expenses"], "USD", usdMap, window),
    accountBalanceSeries: (key: IntervalKey, window?: IntervalWindowArg) =>
      accountBalanceSeries(ledger, key, ["Assets"], "USD", usdMap, window, {
        today: "2026-12-01",
      }),
  };
  type IntervalWindowArg = { begin: string; end: string };
  const NAMES = Object.keys(series) as Array<keyof typeof series>;

  it.each(NAMES)(
    "%s refuses the note's day and week spans instead of folding the rest into a last row",
    (name) => {
      const window = { begin: "1000-01-01", end: "9000-01-01" };
      for (const [key, count] of [
        ["day", 2_921_940],
        ["daily", 2_921_940],
        ["week", 417_421],
      ] as const) {
        const read = () => series[name](key, window);
        expect(read).toThrow(BadUserInputError);
        expect(read).toThrow(
          refusal(
            key.slice(0, 3) === "dai" ? "day" : key,
            "1000-01-01",
            "9000-01-01",
            count,
          ),
        );
      }
    },
  );

  it.each(NAMES)(
    "%s answers every row at the limit and refuses one past it",
    (name) => {
      // 2006-01-01 through 2016-01-08: 3,660 days.
      const atLimit = series[name]("day", {
        begin: "2006-01-01",
        end: "2016-01-09",
      });
      expect(atLimit).toHaveLength(MAX_REPORT_INTERVALS);
      expect(atLimit[0].date).toBe("2006-01-01");
      expect(atLimit.at(-1)?.date).toBe("2016-01-08");
      expect(() =>
        series[name]("day", { begin: "2006-01-01", end: "2016-01-10" }),
      ).toThrow(refusal("day", "2006-01-01", "2016-01-10", 3_661));
      // Months over the same span are 121 rows.
      expect(
        series[name]("month", { begin: "2006-01-01", end: "2016-01-10" }),
      ).toHaveLength(121);
    },
  );

  it.each(NAMES)(
    "%s refuses a ledger's own span past the limit and answers it coarser",
    (name) => {
      // No `time`: the span is the ledger's transactions, 1500 to 2016.
      expect(() => series[name]("week")).toThrow(
        refusal("week", "1500-06-01", "2016-03-03", 26_912),
      );
      const yearly = series[name]("year");
      expect(yearly).toHaveLength(517);
      expect(yearly.at(-1)?.date).toBe("2016-12-31");
    },
  );

  it("refuses a far-future entry's years from 2024 and answers them in a time window", () => {
    const farFuture = [expense("2024-01-15"), expense("9999-12-31")];
    const totals = (window?: IntervalWindowArg) =>
      intervalTotals(farFuture, "year", ["Expenses"], "USD", usdMap, window);
    expect(() => totals()).toThrow(
      refusal("year", "2024-01-15", "9999-12-31", 7_976),
    );
    expect(totals({ begin: "2024-01-01", end: "2027-01-01" })).toEqual([
      {
        date: "2024-12-31",
        balance: { USD: "5" },
        account_balances: { "Expenses:Food": { USD: "5" } },
      },
      { date: "2025-12-31", balance: {}, account_balances: {} },
      { date: "2026-12-31", balance: {}, account_balances: {} },
    ]);
  });
});

// w31-routine/479: a read with no account (prefix "") decided by-day
// valuation once for the whole call, and "" is not a flow, so the expense
// took the interval end's quote: 200 USD where every other read gives 100.
describe("a whole-ledger read values each account as its own read does", () => {
  type Posting = Extract<DirectiveJson, { type: "transaction" }>["postings"][0];
  const FLOW_ROOTS = { flowRoots: ["Income", "Expenses"] };
  const NOVEMBER = { begin: "2026-11-01", end: "2026-12-01" };
  const price = (
    date: string,
    currency: string,
    number: string,
  ): DirectiveJson => ({
    type: "price",
    date,
    currency,
    amount: { number, currency: "USD" },
  });
  const txn = (date: string, postings: Posting[]): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration: "synthetic",
    tags: [],
    links: [],
    postings,
  });
  const atCost = (account: string, number: string): Posting => ({
    account,
    units: { number, currency: "VOO" },
    cost: { number: { kind: "per_unit", value: "400" }, currency: "USD" },
  });
  // The note's repro: 100 QA spent at 1.00 USD, quoted 2.00 USD by month end.
  const TRAVEL: DirectiveJson[] = [
    price("2026-11-01", "QA", "1.00"),
    txn("2026-11-10", [
      { account: "Expenses:Travel", units: { number: "100", currency: "QA" } },
      { account: "Assets:Wallet", units: { number: "-100", currency: "QA" } },
    ]),
    price("2026-11-20", "QA", "2.00"),
  ];
  // Shares given away when quoted 500, quoted 600 by month end.
  const CHARITY: DirectiveJson[] = [
    price("2026-11-01", "VOO", "500"),
    txn("2026-11-10", [
      atCost("Expenses:Charity", "5"),
      atCost("Assets:Broker", "-5"),
    ]),
    price("2026-11-20", "VOO", "600"),
  ];
  const totals = (
    directives: DirectiveJson[],
    prefixes: string[],
    target: string,
  ) =>
    intervalTotals(
      directives,
      "month",
      prefixes,
      target,
      buildPriceMap(directives),
      NOVEMBER,
      FLOW_ROOTS,
    );
  /** Each account's amounts added up, by currency, as plain numbers. */
  const sumOfAccounts = (accounts: Record<string, Record<string, string>>) => {
    const sums: Record<string, number> = {};
    Object.values(accounts).forEach((balance) =>
      Object.entries(balance).forEach(([currency, number]) => {
        sums[currency] = (sums[currency] ?? 0) + Number(number);
      }),
    );
    return Object.fromEntries(
      Object.entries(sums).filter(([, number]) => number !== 0),
    );
  };
  const asNumbers = (balance: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(balance).map(([currency, n]) => [currency, Number(n)]),
    );

  it.each([
    {
      target: "USD",
      ledger: TRAVEL,
      flow: "Expenses:Travel",
      stock: "Assets:Wallet",
      // The expense at its own day's 1.00; the wallet at the month end's 2.00.
      expected: {
        "Expenses:Travel": { USD: "100.00" },
        "Assets:Wallet": { USD: "-200.00" },
      },
      balance: { USD: "-100.00" },
    },
    {
      target: "at_value",
      ledger: CHARITY,
      flow: "Expenses:Charity",
      stock: "Assets:Broker",
      expected: {
        "Expenses:Charity": { USD: "2500" },
        "Assets:Broker": { USD: "-3000" },
      },
      balance: { USD: "-500" },
    },
  ])(
    "under $target, values the expense on its day and the asset at the interval end",
    ({ target, ledger, flow, stock, expected, balance }) => {
      const [row] = totals(ledger, [""], target);
      const [expenses] = totals(ledger, ["Expenses"], target);
      const [assets] = totals(ledger, ["Assets"], target);

      expect(row.account_balances).toEqual(expected);
      // Each account reads what a read of its own root reads.
      expect(row.account_balances[flow]).toEqual(
        expenses.account_balances[flow],
      );
      expect(row.account_balances[stock]).toEqual(
        assets.account_balances[stock],
      );
      expect(row.balance).toEqual(balance);
      expect(asNumbers(row.balance)).toEqual(
        sumOfAccounts(row.account_balances),
      );
    },
  );

  it.each(["units", "at_cost"])(
    "leaves %s as it was: every account in its own units, netting to zero",
    (target) => {
      const [row] = totals(TRAVEL, [""], target);
      expect(row).toEqual({
        date: "2026-11-30",
        balance: {},
        account_balances: {
          "Expenses:Travel": { QA: "100" },
          "Assets:Wallet": { QA: "-100" },
        },
      });
    },
  );

  it("keeps a whole-ledger read without flows as one valuation at the interval end", () => {
    const [row] = totals(TRAVEL, [""], "USD");
    const [unflagged] = intervalTotals(
      TRAVEL,
      "month",
      [""],
      "USD",
      buildPriceMap(TRAVEL),
      NOVEMBER,
    );
    // No flow roots named: both legs at 2.00, as Fava 1.31 values them.
    expect(unflagged.account_balances).toEqual({
      "Expenses:Travel": { USD: "200.00" },
      "Assets:Wallet": { USD: "-200.00" },
    });
    expect(unflagged.balance).toEqual({});
    expect(row.balance).not.toEqual(unflagged.balance);
  });
});

// w31-routine/480: an expense dated before its currency's first price stays
// in that currency, and nothing said which day lacked a price. Each row now
// names the days its amounts went unvalued before their pair's first price.
describe("the days a row's amounts went unvalued before their first price", () => {
  type Posting = Extract<DirectiveJson, { type: "transaction" }>["postings"][0];
  const price = (
    date: string,
    currency: string,
    number: string,
    quote = "USD",
  ): DirectiveJson => ({
    type: "price",
    date,
    currency,
    amount: { number, currency: quote },
  });
  const txn = (date: string, postings: Posting[]): DirectiveJson => ({
    type: "transaction",
    date,
    flag: "*",
    narration: "synthetic",
    tags: [],
    links: [],
    postings,
  });
  const spend = (date: string, number: string, currency = "QA") =>
    txn(date, [
      { account: "Expenses:Travel", units: { number, currency } },
      { account: "Assets:Wallet", units: { number: `-${number}`, currency } },
    ]);
  const missing = (from: string, date: string, first = "2026-11-20") => ({
    from,
    to: "USD",
    date,
    first_price_date: first,
  });
  const totals = (
    directives: DirectiveJson[],
    prefixes: string[],
    window = { begin: "2026-11-01", end: "2026-12-01" },
    target = "USD",
  ) =>
    intervalTotals(
      directives,
      "month",
      prefixes,
      target,
      buildPriceMap(directives),
      window,
      { flowRoots: ["Income", "Expenses"] },
    );
  // The note's repro: 100 QA spent on 2026-11-10, QA first quoted 2026-11-20.
  const EARLY = [price("2026-11-20", "QA", "2.00"), spend("2026-11-10", "100")];

  it("names the expense's own day and the pair's first price", () => {
    const [row] = totals(EARLY, ["Expenses"]);
    expect(row).toEqual({
      date: "2026-11-30",
      balance: { QA: "100" },
      account_balances: { "Expenses:Travel": { QA: "100" } },
      missing_price_dates: [missing("QA", "2026-11-10")],
    });
  });

  it("dates the expense, not the wallet the month end values, on a whole-ledger read", () => {
    const [row] = totals(EARLY, [""]);
    expect(row.account_balances["Assets:Wallet"]).toEqual({ USD: "-200.00" });
    expect(row.missing_price_dates).toEqual([missing("QA", "2026-11-10")]);
  });

  it("dates a balance at its row's end", () => {
    const [row] = totals(EARLY, ["Assets"], {
      begin: "2026-11-01",
      end: "2026-11-15",
    });
    expect(row.balance).toEqual({ QA: "-100" });
    expect(row.missing_price_dates).toEqual([missing("QA", "2026-11-14")]);
  });

  it("orders each day once, by date and then currency", () => {
    const ledger = [
      price("2026-11-20", "QA", "2.00"),
      // Quoted the other way round: QA still has a USD rate from that day.
      price("2026-11-25", "USD", "4", "QB"),
      spend("2026-11-12", "1", "QB"),
      spend("2026-11-12", "5"),
      spend("2026-11-03", "2"),
      spend("2026-11-03", "3"),
    ];
    const [row] = totals(ledger, ["Expenses"]);
    expect(row.missing_price_dates).toEqual([
      missing("QA", "2026-11-03"),
      missing("QA", "2026-11-12"),
      missing("QB", "2026-11-12", "2026-11-25"),
    ]);
  });

  it.each([
    ["a pair with no price at any date", [spend("2026-11-10", "100")], "USD"],
    [
      "a posting on or after the first price",
      [price("2026-11-10", "QA", "2.00"), spend("2026-11-10", "100")],
      "USD",
    ],
    ["units", EARLY, "units"],
    ["at_value", EARLY, "at_value"],
  ])("names no day for %s", (_name, ledger, target) => {
    const [row] = totals(ledger, [""], undefined, target);
    expect(row).not.toHaveProperty("missing_price_dates");
  });

  // w31-routine/788: a balance point is valued on its own day too, and an
  // overview whose fund was first quoted in April read its worth as a gain.
  describe("at a balance point", () => {
    const bought = (
      units: string,
      cost: string | null,
      currency = "VT",
    ): DirectiveJson =>
      txn("2026-09-10", [
        {
          account: "Assets:Broker",
          units: { number: units, currency },
          ...(cost !== null && {
            cost: {
              number: { kind: "per_unit", value: "100" },
              currency: cost,
            },
          }),
        },
        { account: "Assets:Cash", units: { number: "-1", currency: "USD" } },
      ]);
    const WINDOW = { begin: "2026-09-01", end: "2027-01-01" };
    const points = (
      directives: DirectiveJson[],
      { target = "USD", today = "2027-02-01" } = {},
    ) =>
      accountBalanceSeries(
        directives,
        "month",
        ["Assets"],
        target,
        buildPriceMap(directives),
        WINDOW,
        { today },
      );
    const days = (rows: ReturnType<typeof points>) =>
      rows.map((row) =>
        row.missing_price_dates?.map(
          ({ from, date, first_price_date }) =>
            `${from} ${date} before ${first_price_date}`,
        ),
      );

    it("names each interval end before the first price, and none after", () => {
      const rows = points([
        bought("20", "USD"),
        price("2026-11-20", "VT", "110"),
      ]);
      expect(rows).toEqual([
        {
          date: "2026-09-30",
          balance: { USD: "-1", VT: "20" },
          missing_price_dates: [missing("VT", "2026-09-30")],
        },
        {
          date: "2026-10-31",
          balance: { USD: "-1", VT: "20" },
          missing_price_dates: [missing("VT", "2026-10-31")],
        },
        { date: "2026-11-30", balance: { USD: "2199" } },
        { date: "2026-12-31", balance: { USD: "2199" } },
      ]);
    });

    it("dates the interval that holds today by today, the day it is valued on", () => {
      const rows = points(
        [bought("20", "USD"), price("2026-11-20", "VT", "110")],
        { today: "2026-11-05" },
      );
      expect(days(rows)).toEqual([
        ["VT 2026-09-30 before 2026-11-20"],
        ["VT 2026-10-31 before 2026-11-20"],
        ["VT 2026-11-05 before 2026-11-20"],
        undefined,
      ]);
    });

    // A euro ledger's US fund has no euro quote at any date: it is valued
    // through its cost's currency, from the day both legs are quoted.
    it.each([
      ["the fund's quote comes last", "2026-10-15", "2026-11-20"],
      ["the currency's quote comes last", "2026-11-20", "2026-10-15"],
    ])("dates the route through the cost's currency: %s", (_name, fx, fund) => {
      const rows = points(
        [
          bought("20", "USD"),
          price(fx, "USD", "0.9", "EUR"),
          price(fund, "VT", "110"),
        ],
        { target: "EUR" },
      );
      expect(rows.map((row) => row.balance.VT)).toEqual([
        "20",
        "20",
        undefined,
        undefined,
      ]);
      expect(
        days(rows).map((day) => day?.filter((text) => text.startsWith("VT"))),
      ).toEqual([
        ["VT 2026-09-30 before 2026-11-20"],
        ["VT 2026-10-31 before 2026-11-20"],
        undefined,
        undefined,
      ]);
    });

    it("names no day while some of the units are never valued", () => {
      // The uncosted 5 have no route, so no day values all 25.
      const rows = points(
        [
          bought("20", "USD"),
          bought("5", null),
          price("2026-09-01", "USD", "0.9", "EUR"),
          price("2026-11-20", "VT", "110"),
        ],
        { target: "EUR" },
      );
      expect(rows.map((row) => row.balance.VT)).toEqual(["25", "25", "5", "5"]);
      expect(days(rows)).toEqual([undefined, undefined, undefined, undefined]);
    });

    it.each(["units", "at_cost", "at_value"])(
      "names no day under %s",
      (target) => {
        const rows = points(
          [bought("20", null), price("2026-11-20", "VT", "110")],
          { target },
        );
        expect(days(rows)).toEqual([
          undefined,
          undefined,
          undefined,
          undefined,
        ]);
      },
    );
  });

  it("dates a costed flow by the route through its cost's currency", () => {
    const gift = txn("2026-11-10", [
      {
        account: "Expenses:Gifts",
        units: { number: "2", currency: "VT" },
        cost: { number: { kind: "per_unit", value: "100" }, currency: "USD" },
      },
      { account: "Equity:Opening", units: { number: "-200", currency: "USD" } },
    ]);
    const ledger = [
      gift,
      price("2026-11-01", "USD", "0.9", "EUR"),
      price("2026-11-20", "VT", "110"),
    ];
    const [row] = totals(ledger, ["Expenses"], undefined, "EUR");
    expect(row.missing_price_dates).toEqual([
      { ...missing("VT", "2026-11-10"), to: "EUR" },
    ]);
  });
});

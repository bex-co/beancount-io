import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import {
  MAX_REPORT_INTERVALS,
  parseLedgerFiles,
} from "@/foundation/rustledger";
import { grown } from "@/foundation/rustledger/__tests__/growth";
import { BadUserInputError } from "@/shared/errors";
import { LedgerDataService } from "../ledger-data-service";
import { LedgerFinanceService } from "../ledger-finance-service";

/**
 * w31-routine/392. Every report that takes `interval` builds one row per interval in
 * each of its series, and nothing bounded how many: an anonymous
 * `getLedgerOverview(interval: "day", time: "1980-01-01 - 2020-01-01")` held
 * the API for 12 s in production, and over `1000-01-01 - 9000-01-01` the last
 * of 100,000 interval totals covered every remaining year. Each report now
 * answers a span of up to ten years of days and refuses a longer one before
 * it builds a row, so REST, GraphQL and MCP, which all read these, refuse
 * alike.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

const params = { ledgerId: "synthetic/limit", userId: "synthetic-user" };
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };

const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2000-01-01",
  account,
  currencies: ["USD"],
});

/** A transaction moving `amount` USD from `from` to `to`. */
const move = (
  date: string,
  to: string,
  from: string,
  amount: string,
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "synthetic",
  tags: [],
  links: [],
  postings: [
    { account: to, units: { number: amount, currency: "USD" } },
    { account: from, units: { number: `-${amount}`, currency: "USD" } },
  ],
});

/** Salary, rent and groceries each month of 2000 to 2015. */
const LEDGER: DirectiveJson[] = [
  ...[
    "Assets:Checking",
    "Liabilities:Card",
    "Income:Salary",
    "Expenses:Rent",
    "Expenses:Groceries",
    "Equity:Opening-Balances",
  ].map(open),
  ...Array.from({ length: 16 * 12 }, (_, index) => {
    const month = `${2000 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
    return [
      move(`${month}-01`, "Assets:Checking", "Income:Salary", "4000.00"),
      move(`${month}-03`, "Expenses:Rent", "Assets:Checking", "1800.00"),
      move(`${month}-12`, "Expenses:Groceries", "Liabilities:Card", "120.40"),
    ];
  }).flat(),
];

function configure(directives: DirectiveJson[]) {
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files: { "main.bean": 'option "operating_currency" "USD"\n' },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    sourceFiles: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
  jest.mocked(parseLedgerFiles).mockResolvedValue({
    valid: true,
    errors: [],
    options: { operating_currencies: ["USD"], title: null },
    directives,
    directiveCount: directives.length,
  });
}

const finance = () => new LedgerFinanceService(factory as never, {} as never);
const data = () => new LedgerDataService(factory as never, {} as never);

/** Each report that takes `interval`, and the series it builds per interval. */
const READS = [
  [
    "overview",
    (q: object) => finance().getOverview(q as never),
    [
      "net_worth_data",
      "assets_data",
      "liabilities_data",
      "income_data",
      "expenses_data",
      "income_interval_data",
      "expenses_interval_data",
    ],
  ],
  [
    "income statement",
    (q: object) => finance().getIncomeStatement(q as never),
    ["net_profit_data", "income_data", "expenses_data"],
  ],
  [
    "balance sheet",
    (q: object) => finance().getBalanceSheet(q as never),
    ["net_worth_data", "assets_data", "liabilities_data", "equity_data"],
  ],
  [
    "interval totals",
    (q: object) =>
      data().getIntervalTotals({ ...q, accountName: "Expenses" } as never),
    [],
  ],
  [
    "account report",
    (q: object) =>
      data().getAccountReport({ ...q, accountName: "Expenses" } as never),
    ["interval_totals_data", "account_balance_data"],
  ],
] as const;

/** The series of a report's answer, by name; the answer itself for a list. */
const seriesOf = (answer: unknown, names: readonly string[]) =>
  Array.isArray(answer)
    ? { answer: answer as Array<{ date: string }> }
    : Object.fromEntries(
        names.map((name) => [
          name,
          (answer as Record<string, Array<{ date: string }>>)[name],
        ]),
      );

beforeEach(() => {
  jest.clearAllMocks();
  configure(LEDGER);
});

describe("the report interval limit (w31-routine/392)", () => {
  it.each(READS)(
    "the %s answers every row at the limit and refuses one past it",
    async (_, read, names) => {
      // `time` ends on the day it names: 2000-01-01 through 2010-01-07 is
      // 3,660 days.
      const atLimit = await read({
        ...params,
        interval: "day",
        time: "2000-01-01 - 2010-01-07",
      });
      for (const rows of Object.values(seriesOf(atLimit, names))) {
        expect(rows).toHaveLength(MAX_REPORT_INTERVALS);
        expect(rows[0].date).toBe("2000-01-01");
        expect(rows.at(-1)?.date).toBe("2010-01-07");
      }
      const past = read({
        ...params,
        interval: "day",
        time: "2000-01-01 - 2010-01-08",
      });
      await expect(past).rejects.toThrow(BadUserInputError);
      await expect(past).rejects.toThrow(
        'Too many intervals: "day" splits 2000-01-01 through 2010-01-08 into 3,661 intervals, and a report holds at most 3,660 (ten years of days). Pass a coarser interval or a shorter time.',
      );
    },
  );

  // At HEAD before the fix, the overview took 0.9 s and 28.9 MB over the
  // note's span. Each refusal is timed against one just past the limit, in the
  // growth-ratio style of `interval-limit-scale`: the note's span is 798 times
  // as long by day and 114 times by week, so a refusal that walked the span,
  // or built its rows first, would grow with it and fail here.
  it.each(READS)(
    "the %s refuses the note's spans by day and by week, before building a row",
    async (_, read) => {
      for (const [interval, justPast, count] of [
        ["day", "2000-01-01 - 2010-01-08", "2,921,941"],
        ["week", "2000-01-01 - 2070-03-01", "417,421"],
      ]) {
        const refusal = (time: string) =>
          read({ ...params, interval, time }).then(
            () => undefined,
            (error: unknown) => error,
          );
        expect(await refusal(justPast)).toBeInstanceOf(BadUserInputError);
        const { value, ms, limit } = await grown(
          () => refusal(justPast),
          () => refusal("1000-01-01 - 9000-01-01"),
        );
        expect(ms).toBeLessThan(limit);
        expect(value).toBeInstanceOf(BadUserInputError);
        expect((value as Error).message).toContain(
          `Too many intervals: "${interval}" splits 1000-01-01 through 9000-01-01 into ${count} intervals`,
        );
      }
    },
  );

  it.each(READS)(
    "the %s answers the ledger's sixteen years by week and refuses them by day",
    async (_, read, names) => {
      // No `time`: the span is the ledger's own, 2000-01-01 to 2015-12-12.
      const weekly = await read({ ...params, interval: "week" });
      for (const rows of Object.values(seriesOf(weekly, names))) {
        expect(rows).toHaveLength(833);
      }
      await expect(read({ ...params, interval: "daily" })).rejects.toThrow(
        'Too many intervals: "day" splits 2000-01-01 through 2015-12-12 into 5,825 intervals',
      );
    },
  );
});

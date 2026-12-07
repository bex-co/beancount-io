import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { BadUserInputError } from "@/shared/errors";
import { LedgerDataService } from "../ledger-data-service";
import { LedgerFinanceService } from "../ledger-finance-service";

/**
 * w31-routine/222. On a ledger with `custom "fava-option" "fiscal-year-end" "03-31"`,
 * `interval=fiscal_year` and `interval=fiscal_quarter` were refused as unknown
 * names on every report, though Fava 1.31 groups by both. The expected rows
 * are Fava 1.31's `charts.interval_totals` and `charts.net_worth` over the MCP
 * agent eval fixture (`backend-v2/evals/mcp-agent/fixtures/main.bean`) plus
 * that one option line.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

const params = { ledgerId: "synthetic/fiscal", userId: "synthetic-user" };
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };

const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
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

const fiscalYearEnd = (value: string): DirectiveJson => ({
  type: "custom",
  date: "2026-01-01",
  custom_type: "fava-option",
  values: [
    { type: "string", value: "fiscal-year-end" },
    { type: "string", value },
  ],
});

const CHECKING = "Assets:Bank:Checking";
const CASH = "Assets:Cash";
const VISA = "Liabilities:CreditCard:Visa";

/** The eval fixture's entries. */
const FIXTURE: DirectiveJson[] = [
  ...[
    CHECKING,
    "Assets:Bank:Savings",
    CASH,
    VISA,
    "Income:Salary",
    "Expenses:Food:Groceries",
    "Expenses:Food:Restaurants",
    "Expenses:Food:Coffee",
    "Expenses:Housing:Rent",
    "Expenses:Transport",
    "Expenses:Entertainment:Streaming",
    "Equity:Opening-Balances",
  ].map(open),
  {
    type: "transaction",
    date: "2026-01-01",
    flag: "*",
    narration: "Opening balances",
    tags: [],
    links: [],
    postings: [
      { account: CHECKING, units: { number: "3000.00", currency: "USD" } },
      {
        account: "Assets:Bank:Savings",
        units: { number: "10000.00", currency: "USD" },
      },
      { account: CASH, units: { number: "200.00", currency: "USD" } },
      {
        account: "Equity:Opening-Balances",
        units: { number: "-13200.00", currency: "USD" },
      },
    ],
  },
  move("2026-02-10", "Expenses:Entertainment:Streaming", CHECKING, "15.49"),
  move("2026-03-15", "Assets:Bank:Savings", CHECKING, "500.00"),
  move("2026-07-01", CHECKING, "Income:Salary", "4000.00"),
  move("2026-07-03", "Expenses:Housing:Rent", CHECKING, "1800.00"),
  move("2026-07-10", "Expenses:Food:Groceries", VISA, "120.40"),
  move("2026-07-18", "Expenses:Transport", CASH, "60.00"),
  move("2026-07-25", VISA, CHECKING, "120.40"),
  move("2026-08-01", CHECKING, "Income:Salary", "4000.00"),
  move("2026-08-03", "Expenses:Housing:Rent", CHECKING, "1800.00"),
  move("2026-08-06", "Expenses:Food:Groceries", VISA, "95.25"),
  move("2026-08-12", "Expenses:Food:Coffee", CASH, "6.75"),
  move("2026-08-15", "Expenses:Food:Restaurants", VISA, "48.00"),
  move("2026-08-20", "Expenses:Food:Groceries", CHECKING, "62.10"),
  move("2026-08-22", "Expenses:Transport", CASH, "60.00"),
  move("2026-08-28", "Expenses:Food:Groceries", CASH, "23.50"),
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

const rows = (series: Array<{ date: string; balance: object }>) =>
  series.map(({ date, balance }) => [date, balance]);

beforeEach(() => jest.clearAllMocks());

describe("fiscal intervals (w31-routine/222)", () => {
  it("totals expenses per fiscal year as Fava does", async () => {
    configure([...FIXTURE, fiscalYearEnd("03-31")]);
    const totals = await data().getIntervalTotals({
      ...params,
      accountName: "Expenses",
      conversion: "USD",
      interval: "fiscal_year",
    });
    expect(rows(totals)).toEqual([
      ["2026-03-31", { USD: "15.49" }],
      ["2027-03-31", { USD: "4076.00" }],
    ]);
  });

  it("gives the income statement fiscal-year rows", async () => {
    configure([...FIXTURE, fiscalYearEnd("03-31")]);
    const statement = await finance().getIncomeStatement({
      ...params,
      interval: "fiscal_year",
    });
    expect(rows(statement.expenses_data)).toEqual([
      ["2026-03-31", { USD: "15.49" }],
      ["2027-03-31", { USD: "4076.00" }],
    ]);
    expect(rows(statement.income_data)).toEqual([
      ["2026-03-31", {}],
      ["2027-03-31", { USD: "-8000.00" }],
    ]);
    expect(rows(statement.net_profit_data)).toEqual([
      ["2026-03-31", { USD: "15.49" }],
      ["2027-03-31", { USD: "-3924.00" }],
    ]);
  });

  it("groups by fiscal quarter under 06-30, on every report", async () => {
    configure([...FIXTURE, fiscalYearEnd("06-30")]);
    const quarterly = { ...params, interval: "fiscal_quarter" };
    const expenses = [
      ["2026-03-31", { USD: "15.49" }],
      ["2026-06-30", {}],
      ["2026-09-30", { USD: "4076.00" }],
    ];
    const netWorth = [
      ["2026-03-31", { USD: "13184.51" }],
      ["2026-06-30", { USD: "13184.51" }],
      ["2026-09-30", { USD: "17108.51" }],
    ];

    const statement = await finance().getIncomeStatement(quarterly);
    expect(rows(statement.expenses_data)).toEqual(expenses);
    const totals = await data().getIntervalTotals({
      ...quarterly,
      accountName: "Expenses",
    });
    expect(rows(totals)).toEqual(expenses);
    const sheet = await finance().getBalanceSheet(quarterly);
    expect(rows(sheet.net_worth_data)).toEqual(netWorth);
    const overview = await finance().getOverview(quarterly);
    expect(rows(overview.expenses_interval_data)).toEqual(expenses);
    expect(rows(overview.net_worth_data)).toEqual(netWorth);
    const report = await data().getAccountReport({
      ...quarterly,
      accountName: "Expenses",
    });
    expect(rows(report.interval_totals_data)).toEqual(expenses);
  });

  it("starts the quarters at a fiscal-year time filter's first day", async () => {
    configure([...FIXTURE, fiscalYearEnd("03-31")]);
    const statement = await finance().getIncomeStatement({
      ...params,
      time: "FY2026",
      interval: "fiscal_quarter",
    });
    expect(rows(statement.expenses_data)).toEqual([
      ["2025-06-30", {}],
      ["2025-09-30", {}],
      ["2025-12-31", {}],
      ["2026-03-31", { USD: "15.49" }],
    ]);
  });

  it("still refuses both names without the option, naming it", async () => {
    configure(FIXTURE);
    for (const interval of ["fiscal_year", "fiscal_quarter"]) {
      const read = data().getIntervalTotals({
        ...params,
        accountName: "Expenses",
        interval,
      });
      await expect(read).rejects.toThrow(BadUserInputError);
      await expect(read).rejects.toThrow(/fiscal-year-end/);
      await expect(
        finance().getIncomeStatement({ ...params, interval }),
      ).rejects.toThrow(BadUserInputError);
    }
  });

  it("keeps calendar years for interval=year", async () => {
    configure([...FIXTURE, fiscalYearEnd("03-31")]);
    const totals = await data().getIntervalTotals({
      ...params,
      accountName: "Expenses",
      interval: "year",
    });
    expect(rows(totals)).toEqual([["2026-12-31", { USD: "4091.49" }]]);
  });
});

/**
 * w31-routine/307. The refusal above came only once a transaction matched: with a
 * filter matching nothing or an account that does not exist, every report
 * answered an unknown or fiscal interval with an empty 200.
 */
describe("an interval over an empty selection (w31-routine/307)", () => {
  const READS = [
    [
      "income statement",
      (q: object) => finance().getIncomeStatement(q as never),
    ],
    ["balance sheet", (q: object) => finance().getBalanceSheet(q as never)],
    ["overview", (q: object) => finance().getOverview(q as never)],
    [
      "interval totals",
      (q: object) =>
        data().getIntervalTotals({ ...q, accountName: "Expenses" } as never),
    ],
    [
      "account report",
      (q: object) =>
        data().getAccountReport({ ...q, accountName: "Expenses" } as never),
    ],
  ] as const;
  const EMPTY = [{ filter: "nomatchxyz" }, { account: "Nope" }];

  it.each(READS)("refuses bogus and fiscal_year on the %s", async (_, read) => {
    configure(FIXTURE);
    for (const selector of EMPTY) {
      for (const interval of ["bogus", "fiscal_year"]) {
        const result = read({ ...params, ...selector, interval });
        await expect(result).rejects.toThrow(BadUserInputError);
        await expect(result).rejects.toThrow(
          `Unsupported interval "${interval}"`,
        );
      }
      await expect(
        read({ ...params, ...selector, interval: "month" }),
      ).resolves.toBeDefined();
    }
  });
});

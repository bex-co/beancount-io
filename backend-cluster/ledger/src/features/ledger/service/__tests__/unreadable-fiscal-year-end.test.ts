import type { DirectiveJson } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { BadUserInputError } from "@/shared/errors";
import { LedgerDataService } from "../ledger-data-service";
import { LedgerFinanceService } from "../ledger-finance-service";
import { LedgerJournalService } from "../ledger-journal-service";

/**
 * w31-routine/326. With `custom "fava-option" "fiscal-year-end" "06-31"`, hosted
 * dropped the option without a word: `time=FY2026` answered calendar 2026
 * (Food 10.00 USD where the June year end gives 31.00), and
 * `interval=fiscal_year` told the user to set the option the ledger already
 * sets. Each fiscal period is now refused `BAD_USER_INPUT`, naming the line
 * and the value as `bea` does; calendar periods answer as before. The
 * figures are Fava 1.31's for the `"06-30"` control, the issue's synthetic
 * repro.
 */
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: jest.fn(),
}));

const params = { ledgerId: "synthetic/fiscal-year-end", userId: "synthetic" };
const factory = { getPublicApiClient: jest.fn().mockResolvedValue({}) };

const option = (
  value: string,
  date = "2020-01-01",
  name = "fiscal-year-end",
): DirectiveJson => ({
  type: "custom",
  date,
  custom_type: "fava-option",
  values: [
    { type: "string", value: name },
    { type: "string", value },
  ],
});
const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2024-01-01",
  account,
  currencies: ["USD"],
});
const food = (date: string, amount: string): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "synthetic",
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
const ENTRIES = [
  open("Assets:Checking"),
  open("Expenses:Food"),
  food("2025-12-31", "31.00"),
  food("2026-10-01", "10.00"),
];

/** The repro's `main.bean`: the option lines on lines 2, 3, …, then entries. */
function configure(options: Array<[DirectiveJson, string]>) {
  const source = [
    'option "operating_currency" "USD"',
    ...options.map(([, line]) => line),
    "2024-01-01 open Assets:Checking USD",
    "2024-01-01 open Expenses:Food USD",
    "",
  ].join("\n");
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files: { "main.bean": source },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
    sourceFiles: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
    ref: "HEAD",
  });
  const directives = [...options.map(([directive]) => directive), ...ENTRIES];
  jest.mocked(parseLedgerFiles).mockResolvedValue({
    valid: true,
    errors: [],
    options: { operating_currencies: ["USD"], title: null },
    directives,
    directiveCount: directives.length,
  });
}
const INVALID: [DirectiveJson, string] = [
  option("06-31"),
  '2020-01-01 custom "fava-option" "fiscal-year-end" "06-31"',
];
const CONTROL: [DirectiveJson, string] = [
  option("06-30"),
  '2020-01-01 custom "fava-option" "fiscal-year-end" "06-30"',
];

const finance = () => new LedgerFinanceService(factory as never, {} as never);
const data = () => new LedgerDataService(factory as never, {} as never);
const journal = () => new LedgerJournalService(factory as never, {} as never);

const rows = (series: Array<{ date: string; balance: object }>) =>
  series.map(({ date, balance }) => [date, balance]);

/** Each read a fiscal `time` reaches, with `time` set. */
const timeReads = (time: string): Array<[string, () => Promise<unknown>]> => [
  ["income statement", () => finance().getIncomeStatement({ ...params, time })],
  ["balance sheet", () => finance().getBalanceSheet({ ...params, time })],
  ["trial balance", () => finance().getTrialBalance({ ...params, time })],
  ["overview", () => finance().getOverview({ ...params, time })],
  ["journal", () => journal().getJournal({ ...params, query: { time } })],
  [
    "account journal",
    () =>
      journal().getAccountJournal({
        ...params,
        query: { account: "Expenses:Food", time },
      }),
  ],
  [
    "account report",
    () => data().getAccountReport({ ...params, accountName: "Expenses", time }),
  ],
  ["events", () => data().getEvents({ ...params, time })],
];

const REFUSED =
  /^The ledger's fiscal-year-end option is invalid, so the fiscal period in time "FY2026" is undefined\. main\.bean:2: Failed to parse fava-option entry: Invalid 'fiscal_year_end' option: '06-31'\. Declare the year end as MM-DD, such as "06-30", or name the period by calendar dates\.$/;

beforeEach(() => jest.clearAllMocks());

describe("an unreadable fiscal-year-end (w31-routine/326)", () => {
  it.each(timeReads("FY2026"))(
    "refuses time=FY2026 on the %s, naming main.bean:2 and 06-31",
    async (_name, read) => {
      configure([INVALID]);
      const refused = read();
      await expect(refused).rejects.toThrow(BadUserInputError);
      await expect(refused).rejects.toThrow(REFUSED);
    },
  );

  it("refuses interval=fiscal_year and fiscal_quarter, naming the option", async () => {
    configure([INVALID]);
    for (const interval of ["fiscal_year", "fiscal_quarter"]) {
      const calendar = interval === "fiscal_year" ? "year" : "quarter";
      const message = new RegExp(
        `^The ledger's fiscal-year-end option is invalid, so the periods interval "${interval}" groups by are undefined\\. main\\.bean:2: .*'06-31'\\. Declare the year end as MM-DD, such as "06-30", or pass ${calendar}\\.$`,
      );
      const totals = data().getIntervalTotals({
        ...params,
        accountName: "Expenses",
        interval,
      });
      await expect(totals).rejects.toThrow(BadUserInputError);
      await expect(totals).rejects.toThrow(message);
      await expect(
        finance().getIncomeStatement({ ...params, interval }),
      ).rejects.toThrow(message);
    }
  });

  it("still answers time=2026 by the calendar", async () => {
    configure([INVALID]);
    const statement = await finance().getIncomeStatement({
      ...params,
      time: "2026",
      interval: "year",
    });
    expect(rows(statement.expenses_data)).toEqual([
      ["2026-12-31", { USD: "10.00" }],
    ]);
    expect((await data().getAttributes(params)).years).toEqual([
      "2026",
      "2025",
      "2024",
      "2020",
    ]);
  });

  it("reads the 06-30 control as Fava does", async () => {
    configure([CONTROL]);
    const statement = await finance().getIncomeStatement({
      ...params,
      time: "FY2026",
      interval: "fiscal_year",
    });
    expect(rows(statement.expenses_data)).toEqual([
      ["2026-06-30", { USD: "31.00" }],
    ]);
    const totals = await data().getIntervalTotals({
      ...params,
      accountName: "Expenses",
      interval: "fiscal_year",
    });
    expect(rows(totals)).toEqual([
      ["2026-06-30", { USD: "31.00" }],
      ["2027-06-30", { USD: "10.00" }],
    ]);
  });

  it("refuses a misspelled name when nothing declares the option", async () => {
    configure([
      [
        option("06-30", "2020-01-01", "fiscal-year-ends"),
        '2020-01-01 custom "fava-option" "fiscal-year-ends" "06-30"',
      ],
    ]);
    await expect(
      finance().getIncomeStatement({ ...params, time: "FY2026" }),
    ).rejects.toThrow(
      'The ledger\'s fiscal-year-end option looks misspelled, so the fiscal period in time "FY2026" is undefined. main.bean:2: Failed to parse fava-option entry: Unknown option `fiscal_year_ends`. It looks like fiscal-year-end.',
    );
  });

  it("reads a valid last line over an invalid earlier one", async () => {
    configure([
      INVALID,
      [
        option("06-30", "2021-01-01"),
        '2021-01-01 custom "fava-option" "fiscal-year-end" "06-30"',
      ],
    ]);
    const statement = await finance().getIncomeStatement({
      ...params,
      time: "FY2026",
      interval: "fiscal_year",
    });
    expect(rows(statement.expenses_data)).toEqual([
      ["2026-06-30", { USD: "31.00" }],
    ]);
  });
});

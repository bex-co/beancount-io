import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterContext } from "@/common/types/router-context";
import {
  GetLedgerAccountReportDocument,
  GetLedgerBalanceSheetDocument,
  GetLedgerBalanceSheetOnDayDocument,
  GetLedgerJournalDocument,
  GetLedgerNetWorthOnDayDocument,
  GetLedgerOverviewDocument,
  GetLedgerOverviewValuationDocument,
} from "@/graphql/definitions";
import AccountPage from "../account";
import LedgerBalanceSheetPage from "../balance-sheet";
import { balanceSheetLoader } from "../balance-sheet/loader";
import LedgerOverviewPage from "../overview";
import { overviewLoader } from "../overview/loader";

/*
 * w23-routine/482: with no Time filter, this month's point of a balance chart
 * ended on the server's date, which is UTC. The ledger holds 10,000 USD, pays
 * 5,000 rent on December 24 and 700 on December 25. While the server was on
 * the 24th, a reader in Los Angeles on the 23rd saw tomorrow's rent gone, and
 * one in Shanghai on the 25th did not see that day's.
 */

const page = vi.hoisted(() => ({
  account: "Assets:Cash",
  time: "",
  charts: {} as Record<string, unknown>,
  reads: [] as Array<{
    document: unknown;
    variables: { time?: string; day?: string };
  }>,
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useHydrated: () => true,
  useSearch: () => ({}),
  useNavigate: () => async () => {},
  useParams: () => ({
    ledgerOwner: "alice",
    ledgerName: "books",
    accountName: page.account,
  }),
  useLoaderData: () => ({}),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    primaryCurrency: "USD",
    conversionCurrencies: ["USD"],
    ledgerName: "Books",
    ledgerData: {
      private: true,
      options: {
        nameIncome: "Income",
        nameExpenses: "Expenses",
        renderCommas: true,
      },
      favaOptions: {},
    },
  }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ isAdmin: true, canWrite: true }),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: page.time },
  }),
}));
vi.mock("@/common/hooks/use-ledger-readme", () => ({
  useLedgerReadme: () => ({ content: null, loading: false }),
}));
vi.mock("@/common/components/readme-card", () => ({ ReadmeCard: () => null }));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));
vi.mock("@/features/ai-agent/components/quick-ask-input", () => ({
  QuickAskInput: () => null,
}));
vi.mock("@/features/reports/components/use-report-conversion", () => ({
  useReportConversion: () => ["at_cost", vi.fn()],
}));
vi.mock("../overview/hooks/use-account-meta", () => ({
  useAccountMeta: () => ({ accountMeta: undefined, pending: false }),
}));
vi.mock("../overview/components/dashboard-customizer", () => ({
  DashboardCustomizer: () => null,
  CustomizeButton: () => null,
}));
vi.mock("../overview/components/cash-flow-sankey", () => ({
  default: () => null,
}));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => null,
}));
vi.mock("@/features/journal/components/journal-table", () => ({
  JournalTable: () => null,
}));
vi.mock("@/features/journal/components/journal-filters", () => ({
  JournalFilters: () => null,
}));
vi.mock("@/features/journal/components/journal-pagination", () => ({
  JournalPagination: () => null,
}));
vi.mock("@/features/journal/components/entry-context-dialog", () => ({
  EntryContextDialog: () => null,
}));
// The three charts, as the pages feed them.
vi.mock("../overview/components/month-hero-chart", () => ({
  MonthHeroChart: ({ netWorth }: { netWorth: unknown }) => {
    page.charts.overview = netWorth;
    return null;
  },
}));
vi.mock("../balance-sheet/balance-sheet-content", () => ({
  BalanceSheetContent: (props: { balanceSheetData: unknown }) => {
    page.charts.sheet = props.balanceSheetData;
    return null;
  },
}));
vi.mock("../balance-sheet/line-chart", () => ({
  LineChart: ({ data }: { data: unknown }) => {
    page.charts.account = data;
    return null;
  },
}));

const SERVER_DAY = "2026-12-24";
const spent = (day: string) =>
  (day >= "2026-12-24" ? 5000 : 0) + (day >= "2026-12-25" ? 700 : 0);
const cash = (day: string) => 10000 - spent(day);

/** A balance series as the deployed ledger service answers it. */
function series(balance: (day: string) => number, time = "", unit = "USD") {
  const point = (date: string, through: string) => ({
    date,
    balance: { [unit]: `${balance(through)}.00` },
  });
  // One day is read through that day. A window that ends later than the
  // server's day is not, on a service without w23-routine/480's half.
  const end = time.split(" - ").at(-1)!;
  if (/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    const oneDay = end === time;
    return [point(end, oneDay || end < SERVER_DAY ? end : SERVER_DAY)];
  }
  return [
    point("2026-11-30", "2026-11-30"),
    point("2026-12-31", SERVER_DAY),
    point("2027-01-31", "2027-01-31"),
  ];
}
const tree = (account: string, amount?: string) => ({
  account,
  balance: amount ? { USD: amount } : {},
  children: [],
});
const flow = (date: string) => ({
  date,
  balance: { USD: "1.00" },
  accountBalances: {},
});

function answer(document: unknown, variables: { time?: string; day?: string }) {
  const time = variables.day ?? variables.time;
  // The fund in the ledger cost 500 less than it is worth.
  const market = { netWorthData: series((day) => cash(day) + 500, time) };
  const held = { netWorthData: series(() => 10, time, "FUND {USD}") };
  switch (document) {
    case GetLedgerBalanceSheetDocument:
    case GetLedgerBalanceSheetOnDayDocument:
      return {
        getLedgerBalanceSheet: {
          netWorthData: series(cash, time),
          assetsData: series((day) => cash(day) + 40, time),
          liabilitiesData: series(() => -40, time),
          equityData: series((day) => -cash(day), time),
        },
      };
    case GetLedgerNetWorthOnDayDocument:
      return { market, held, cost: { netWorthData: series(cash, time) } };
    case GetLedgerOverviewValuationDocument:
      return {
        market: {
          ...market,
          assetsHierarchyData: tree("Assets"),
          liabilitiesHierarchyData: tree("Liabilities"),
        },
        held,
        getLedgerCommodities: [
          { base: "FUND", quote: "USD", prices: [{ date: "2026-12-20" }] },
        ],
        getLedgerManagedPrices: [],
      };
    case GetLedgerOverviewDocument:
      return {
        getLedgerOverview: {
          incomeIntervalData: ["2026-11-30", "2026-12-31"].map(flow),
          expensesIntervalData: ["2026-11-30", "2026-12-31"].map(flow),
          netWorthData: series(cash, time),
        },
      };
    case GetLedgerAccountReportDocument: {
      // A window closes the expenses before it into equity.
      const expense = page.account.startsWith("Expenses:");
      return {
        getLedgerAccountReport: {
          accountBalanceData: series(expense ? spent : cash, time),
          intervalTotalsData: [],
          linechartData: ["2026-11-02", "2026-12-24", "2026-12-25"].map(
            (date) => ({
              date,
              balance: { USD: `${expense ? spent(date) : cash(date)}.00` },
            }),
          ),
        },
      };
    }
    case GetLedgerJournalDocument:
      return {
        getLedgerJournal: { total: 1, data: [{ date: "2026-12-24" }] },
      };
    default:
      return undefined;
  }
}
vi.mock("@apollo/client/react", () => ({
  useQuery: (
    document: unknown,
    options: { skip?: boolean; variables?: { time?: string; day?: string } },
  ) => {
    if (options.skip) return { data: undefined, loading: false };
    const variables = options.variables ?? {};
    page.reads.push({ document, variables });
    return { data: answer(document, variables), loading: false };
  },
}));

const current = (chart: unknown) =>
  (chart as ReturnType<typeof series>).find(
    ({ date }) => date === "2026-12-31",
  )!.balance.USD;
/** The days the pages read for their charts, beyond the reports themselves. */
const oneDayReads = () =>
  page.reads.flatMap(({ document, variables }) =>
    document === GetLedgerAccountReportDocument
      ? variables.time || []
      : (variables.day ?? []),
  );

beforeEach(() => {
  page.account = "Assets:Cash";
  page.time = "";
  page.charts = {};
  page.reads = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Renders at `instant` for a reader in `zone`. */
function readerIn(zone: string, instant: string) {
  vi.stubEnv("TZ", zone);
  vi.useFakeTimers({ now: new Date(instant), toFake: ["Date"] });
}

describe.each([
  ["evening in Los Angeles", "America/Los_Angeles", "T04:44:00Z", 0],
  ["morning in Shanghai", "Asia/Shanghai", "T17:30:00Z", 5700],
])("this month's point on an %s", (_name, zone, time, paid) => {
  beforeEach(() => readerIn(zone, SERVER_DAY + time));
  const money = (amount: number) => `${amount}.00`;

  it("holds the reader's own day on Overview, as the figures beside it", () => {
    render(<LedgerOverviewPage />);
    expect(current(page.charts.overview)).toBe(money(10500 - paid));
    const position = screen.getByRole("region", { name: /Financial position/ });
    expect(position).toHaveTextContent(
      `${(10500 - paid).toLocaleString("en-US")}.00 USD`,
    );
    // Both sides of the gain are read on the same day.
    expect(position).toHaveTextContent("+500.00 USD");
  });

  it("holds the reader's own day on each Balance Sheet chart", () => {
    render(<LedgerBalanceSheetPage />);
    const sheet = page.charts.sheet as Record<string, unknown>;
    expect(current(sheet.netWorthData)).toBe(money(10000 - paid));
    expect(current(sheet.assetsData)).toBe(money(10040 - paid));
    expect(current(sheet.liabilitiesData)).toBe("-40.00");
    expect(current(sheet.equityData)).toBe(money(paid - 10000));
    // The months around it are the server's.
    expect(sheet.netWorthData).toMatchObject([
      { date: "2026-11-30", balance: { USD: "10000.00" } },
      { date: "2026-12-31" },
      { date: "2027-01-31", balance: { USD: "4300.00" } },
    ]);
  });

  it("does so under a Time filter that names a longer period", () => {
    page.time = "2026";
    render(<LedgerBalanceSheetPage />);
    const sheet = page.charts.sheet as Record<string, unknown>;
    expect(current(sheet.netWorthData)).toBe(money(10000 - paid));
  });

  it("holds the reader's own day on an account's chart", () => {
    render(<AccountPage />);
    expect(current(page.charts.account)).toBe(money(10000 - paid));
  });

  it("keeps an expense account's running total, with no read of the day", () => {
    page.account = "Expenses:Rent";
    render(<AccountPage />);
    // The chart leaves out a currency at zero.
    expect(current(page.charts.account)).toBe(paid ? money(paid) : undefined);
    expect(oneDayReads()).toEqual([]);
  });
});

it("reads nothing more while the reader's date is the server's", () => {
  readerIn("Europe/London", `${SERVER_DAY}T12:00:00Z`);
  render(<LedgerOverviewPage />);
  render(<LedgerBalanceSheetPage />);
  render(<AccountPage />);
  expect(current(page.charts.overview)).toBe("5500.00");
  expect(current(page.charts.account)).toBe("5000.00");
  expect(oneDayReads()).toEqual([]);
});

describe.each([
  ["Overview", overviewLoader, GetLedgerNetWorthOnDayDocument],
  ["Balance Sheet", balanceSheetLoader, GetLedgerBalanceSheetOnDayDocument],
])("the %s loader", (_name, loader, onDay) => {
  async function days(instant: string) {
    readerIn("America/Los_Angeles", instant);
    const query = vi.fn(
      (_options: { query: unknown; variables: { day?: string } }) =>
        Promise.resolve({ data: {} }),
    );
    await loader({
      params: { ledgerOwner: "alice", ledgerName: "books" },
      context: { client: { query } } as unknown as RouterContext,
      deps: { account: "", filter: "", time: "", interval: "monthly" },
      abortController: new AbortController(),
    } as never);
    return query.mock.calls
      .filter(([options]) => options.query === onDay)
      .map(([options]) => options.variables.day);
  }

  it("loads the day's balances with the page, only while the dates differ", async () => {
    expect(await days("2026-12-24T04:44:00Z")).toEqual(["2026-12-23"]);
    expect(await days("2026-12-24T18:00:00Z")).toEqual([]);
  });
});

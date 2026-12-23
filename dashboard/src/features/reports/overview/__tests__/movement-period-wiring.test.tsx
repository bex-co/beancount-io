import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "@apollo/client/react";
import { GetLedgerOverviewDocument } from "@/graphql/definitions";
import LedgerOverviewPage from "../index";

/**
 * The page's own wiring for Money movement's period: the Time filter is read
 * as the server reads it, with the ledger's `fiscal-year-end` (w5/1280) and
 * relative words resolved on the server's day (w5/1322), before both the
 * View all links and the diagram's reads narrow to the selected month.
 */

const searchParams = vi.hoisted(() => ({ account: "", filter: "", time: "" }));
const ledger = vi.hoisted(() => ({
  fiscalYearEnd: undefined as { month: number; day: number } | undefined,
}));

vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  // Each link shows the Time filter its search would carry.
  Link: ({
    children,
    to,
    search,
  }: {
    children: React.ReactNode;
    to: string;
    search?: (prev: Record<string, unknown>) => Record<string, unknown>;
  }) => (
    <a data-to={to} data-time={search?.({}).time as string | undefined}>
      {children}
    </a>
  ),
  useSearch: () => ({}),
  useNavigate: () => vi.fn(),
  useParams: () => ({ ledgerOwner: "open_ledger", ledgerName: "example" }),
  useLoaderData: () => ({}),
}));

vi.mock("@/common/hooks/use-ledger-readme", () => ({
  useLedgerReadme: () => ({ content: null, loading: false }),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({ searchParams }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    primaryCurrency: "USD",
    ledgerName: "Example",
    ledgerData: {
      isStarred: false,
      options: { nameIncome: "Income", nameExpenses: "Expenses" },
      favaOptions: { fiscalYearEnd: ledger.fiscalYearEnd },
      bcioOptions: { transactionFile: null, defaultFile: "main.bean" },
    },
  }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ isAdmin: true, canWrite: false }),
}));
vi.mock("@/common/lib/fava-options", () => ({
  getInvertIncomeLiabilitiesEquity: () => false,
}));
vi.mock("../hooks/use-dashboard-layout", () => ({
  useDashboardLayout: () => ({
    layout: { order: ["money-movement"], hidden: [] },
    setVisible: vi.fn(),
    move: vi.fn(),
    reset: vi.fn(),
  }),
}));
vi.mock("../hooks/use-account-meta", () => ({
  useAccountMeta: () => ({ accountMeta: undefined, pending: false }),
}));
vi.mock("../components/dashboard-customizer", () => ({
  DashboardCustomizer: () => null,
  CustomizeButton: () => null,
}));
vi.mock("@/features/ai-agent/components/quick-ask-input", () => ({
  QuickAskInput: () => null,
}));
vi.mock("@/common/components/ledger-permission/write", () => ({
  LedgerWritePermission: () => null,
}));
vi.mock("@/common/components/readme-card", () => ({ ReadmeCard: () => null }));
vi.mock("../components/month-hero-chart", () => ({
  MonthHeroChart: () => null,
}));
vi.mock("../components/cash-flow-sankey", () => ({ default: () => null }));

const tree = (account: string) => ({
  account,
  balance: {},
  balanceChildren: {},
  hasTxns: true,
  children: [],
  cost: null,
  costChildren: null,
});

/** The page's overview read: one income and one expense amount per month. */
function overviewWithMonths(months: string[]) {
  const series = (balance: string) =>
    months.map((date) => ({
      date,
      balance: { USD: balance },
      accountBalances: {},
    }));
  return {
    netWorthData: [],
    assetsData: [],
    liabilitiesData: [],
    incomeIntervalData: series("-100"),
    incomeData: [],
    expensesIntervalData: series("60"),
    expensesData: [],
    assetsHierarchyData: tree("Assets"),
    liabilitiesHierarchyData: tree("Liabilities"),
    incomeHierarchyData: tree("Income"),
    expensesHierarchyData: tree("Expenses"),
  };
}

let overviewTimes: string[] = [];

function serve(months: string[]) {
  overviewTimes = [];
  vi.mocked(useQuery).mockImplementation(((
    document: unknown,
    options?: { variables?: { time?: string }; skip?: boolean },
  ) => {
    if (document === GetLedgerOverviewDocument && !options?.skip) {
      overviewTimes.push(options?.variables?.time ?? "");
      return {
        loading: false,
        data: { getLedgerOverview: overviewWithMonths(months) },
      };
    }
    return { loading: false, data: undefined };
  }) as never);
}

// The mock renders an anchor without an href, which has no link role. The
// route template tells View all from the page's related links.
const viewAllTimes = () =>
  [...document.querySelectorAll<HTMLElement>("a[data-to]")]
    .filter(
      (link) =>
        link.dataset.to === "/ledger/$ledgerOwner/$ledgerName/income-statement",
    )
    .map((link) => link.dataset.time);

beforeEach(() => {
  Object.assign(searchParams, { account: "", filter: "", time: "" });
  ledger.fiscalYearEnd = undefined;
});

afterEach(() => vi.useRealTimers());

describe("Money movement's period on the Overview page", () => {
  it("reads FY2025 by a 5 April year end in the year's last month", () => {
    searchParams.time = "FY2025";
    ledger.fiscalYearEnd = { month: 4, day: 5 };
    serve(["2025-03-31", "2025-04-30"]);

    render(<LedgerOverviewPage />);

    expect(viewAllTimes().length).toBeGreaterThan(0);
    expect(new Set(viewAllTimes())).toEqual(
      new Set(["2025-04-01 - 2025-04-05"]),
    );
    // The diagram reads the same days, and its opening balances the day
    // before them.
    expect(overviewTimes).toContain("2025-04-01 - 2025-04-05");
    expect(overviewTimes).toContain("2025-03-31");
    expect(overviewTimes).not.toContain("2025-04");
  });

  it("reads a relative week on the server's day", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    // week-561 is 2016-W09: 29 February to 6 March 2016.
    searchParams.time = "week-561";
    serve(["2016-02-29", "2016-03-31"]);

    render(<LedgerOverviewPage />);

    expect(viewAllTimes().length).toBeGreaterThan(0);
    expect(new Set(viewAllTimes())).toEqual(
      new Set(["2016-03-01 - 2016-03-06"]),
    );
    expect(overviewTimes).toContain("2016-03-01 - 2016-03-06");
    expect(overviewTimes).toContain("2016-02-29");
    expect(overviewTimes).not.toContain("2016-03");
  });
});

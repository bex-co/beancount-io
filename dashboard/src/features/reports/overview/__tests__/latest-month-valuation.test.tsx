import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GetLedgerJournalDocument,
  GetLedgerOverviewDocument,
  GetLedgerOverviewValuationDocument,
} from "@/graphql/definitions";
import LedgerOverviewPage from "../index";

/*
 * w4/1120: a ledger whose transactions stop on 2026-09-15 and whose prices
 * run on, one of them dated after today (`2026-12-31 price QACUTOFF 1000.00
 * EUR`, w4/1031's fixture). With no Time filter, its latest month read the
 * account rows from the unbounded read, valued at that future quote, under a
 * Net Worth valued as of September, and hid Valuation details.
 */

const search = vi.hoisted(() => ({ month: undefined as string | undefined }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useHydrated: () => false,
  useSearch: () => search,
  useNavigate:
    () =>
    async ({
      search: update,
    }: {
      search: (previous: typeof search) => typeof search;
    }) => {
      search.month = update(search).month;
    },
  useParams: () => ({ ledgerOwner: "alice", ledgerName: "books" }),
  useLoaderData: () => ({}),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    primaryCurrency: "USD",
    ledgerName: "Books",
    ledgerData: {
      private: true,
      options: {
        nameIncome: "Income",
        nameExpenses: "Expenses",
        renderCommas: true,
      },
    },
  }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ isAdmin: true, canWrite: true }),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: "" },
  }),
}));
vi.mock("@/common/hooks/use-ledger-readme", () => ({
  useLedgerReadme: () => ({ content: null, loading: false }),
}));
vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));
vi.mock("@/common/components/readme-card", () => ({ ReadmeCard: () => null }));
vi.mock("@/features/ai-agent/components/quick-ask-input", () => ({
  QuickAskInput: () => null,
}));
vi.mock("../hooks/use-account-meta", () => ({
  useAccountMeta: () => ({ accountMeta: undefined, pending: false }),
}));
vi.mock("../components/dashboard-customizer", () => ({
  DashboardCustomizer: () => null,
  CustomizeButton: () => null,
}));
vi.mock("../components/month-hero-chart", () => ({
  MonthHeroChart: () => null,
}));
vi.mock("../components/cash-flow-sankey", () => ({ default: () => null }));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => null,
}));

const MONTHS = ["2026-07-31", "2026-08-31", "2026-09-30"];
// The balance series runs on with the prices, to the 2026-12-31 quote; the
// point for the month holding today is valued at today, so it leaves it out.
const SERIES = [...MONTHS, "2026-10-31", "2026-11-30", "2026-12-31"];
const flow = (date: string) => ({
  date,
  balance: date === "2026-08-31" ? { USD: "-12.00" } : {},
  accountBalances: {},
});

const held = { "QACUTOFF {EUR}": "1" };
const assets = (bank: string, cutoff: string) => ({
  account: "Assets",
  balance: {},
  children: [
    { account: "Assets:Bank", balance: { USD: bank }, children: [] },
    { account: "Assets:QaCutoff", balance: { USD: cutoff }, children: [] },
  ],
});
const point = (date: string, usd: string) => ({ date, balance: { USD: usd } });
const atCost = SERIES.map((date) => point(date, "61211.00"));

/** Each valuation read, by its `time` variable. */
const valuations: Record<
  string,
  { points: ReturnType<typeof point>[]; rows: ReturnType<typeof assets> }
> = {
  // The unbounded read: its rows hold the 2026-12-31 quote, its series not.
  "": {
    points: [
      point("2026-07-31", "61100.00"),
      point("2026-08-31", "61190.00"),
      ...SERIES.slice(2).map((date) => point(date, "61300.00")),
    ],
    rows: assets("61201.00", "1000.00"),
  },
  "2026-09-01 - 2026-09-15": {
    points: [point("2026-09-15", "61300.00")],
    rows: assets("61201.00", "99.00"),
  },
  "2026-08": {
    points: [point("2026-08-31", "61190.00")],
    rows: assets("61091.00", "99.00"),
  },
};

const journal = [
  { date: "2026-09-15", payee: "later VTI" },
  { date: "2026-08-15", payee: "dividend" },
].map(({ date, payee }) => ({
  date,
  payee,
  narration: "",
  entry_hash: date,
  flag: "*",
  directive_type: "Transaction",
  postings: [],
  tags: [],
  links: [],
}));

vi.mock("@apollo/client/react", () => ({
  useQuery: (
    document: unknown,
    options?: { skip?: boolean; variables?: { time?: string } },
  ) => {
    if (options?.skip) return { data: undefined };
    if (document === GetLedgerJournalDocument) {
      return {
        data: { getLedgerJournal: { data: journal, total: journal.length } },
      };
    }
    if (document === GetLedgerOverviewDocument) {
      return {
        data: {
          getLedgerOverview: {
            incomeIntervalData: MONTHS.map(flow),
            expensesIntervalData: MONTHS.map(flow),
            netWorthData: atCost,
          },
        },
      };
    }
    if (document === GetLedgerOverviewValuationDocument) {
      const read = valuations[options?.variables?.time ?? ""];
      if (!read) throw new Error(`unexpected read ${options?.variables?.time}`);
      return {
        data: {
          market: {
            netWorthData: read.points,
            assetsHierarchyData: read.rows,
            liabilitiesHierarchyData: {
              account: "Liabilities",
              balance: {},
              children: [],
            },
          },
          held: {
            netWorthData: read.points.map(({ date }) => ({
              date,
              balance: held,
            })),
          },
          getLedgerCommodities: [
            {
              base: "QACUTOFF",
              quote: "EUR",
              prices: [
                { date: "2026-07-15" },
                { date: "2026-08-20" },
                { date: "2026-12-31" },
              ],
            },
          ],
          getLedgerManagedPrices: [],
        },
      };
    }
    return { data: undefined };
  },
}));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 7, 12), toFake: ["Date"] });
  search.month = undefined;
});
afterEach(() => vi.useRealTimers());

function position() {
  return screen.getByRole("region", { name: /Financial position/ });
}

describe("Overview's latest month with no Time filter (w4/1120)", () => {
  it("lists the account rows as of the day it names, without a later quote", () => {
    search.month = "2026-09";
    render(<LedgerOverviewPage />);
    const section = position();
    expect(section).toHaveTextContent("Sep 15, 2026");
    const assets = within(section).getByRole("region", { name: "Assets" });
    // Net Worth and Assets agree; neither holds the 2026-12-31 quote.
    expect(section).toHaveTextContent("61,300.00 USD");
    expect(assets).toHaveTextContent("61,300.00 USD");
    expect(assets).not.toHaveTextContent("1,000.00");
    expect(assets).not.toHaveTextContent("62,201.00");
  });

  it("offers Valuation details for that figure, priced as of its day", async () => {
    search.month = "2026-09";
    render(<LedgerOverviewPage />);
    const opener = within(position()).getByRole("button", {
      name: /Valuation details/,
    });
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("QACUTOFF");
    expect(dialog).toHaveTextContent("Aug 20, 2026");
    expect(dialog).not.toHaveTextContent("Dec 31, 2026");
  });

  it("keeps a past month's close and offers its valuation too", async () => {
    // The ledger stopped part-way through September, so it opens on August.
    render(<LedgerOverviewPage />);
    const section = position();
    expect(section).toHaveTextContent("Aug 31, 2026");
    expect(
      within(section).getByRole("region", { name: "Assets" }),
    ).toHaveTextContent("61,190.00 USD");
    fireEvent.click(
      within(section).getByRole("button", { name: /Valuation details/ }),
    );
    expect(await screen.findByRole("dialog")).toHaveTextContent("Aug 20, 2026");
  });
});

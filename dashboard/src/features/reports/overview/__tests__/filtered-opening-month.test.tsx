import { act } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterContext } from "@/common/types/router-context";
import {
  GetLedgerDocument,
  GetLedgerJournalDocument,
  GetLedgerOverviewDocument,
  GetLedgerOverviewValuationDocument,
} from "@/graphql/definitions";
import { overviewLoader } from "../loader";
import LedgerOverviewPage from "../index";

/*
 * w5/1255: open_ledger/example runs to 2017-09-08. `?time=2016-Q3`'s last
 * entry is 2016-09-29 and `?account=Expenses:Taxes:Y2015`'s is 2016-03-20.
 * Read off those filtered dates, each view counted its last month as one the
 * ledger stopped part-way through and opened a month early, dating Financial
 * position at the filtered last entry. The ledger's own last entry decides it.
 *
 * The route loader runs first and its reads become the page's cache, as on a
 * server render, so the page must open on the month the loader read.
 */

const view = vi.hoisted(() => ({
  searchParams: { account: "", filter: "", time: "" },
  today: "",
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useSearch: () => ({}),
  useNavigate: () => async () => {},
  useParams: () => ({ ledgerOwner: "open_ledger", ledgerName: "example" }),
  useLoaderData: () => ({ today: view.today }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    primaryCurrency: "USD",
    ledgerName: "Example",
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
  useLedgerSearchParams: () => ({ searchParams: view.searchParams }),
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
vi.mock("../components/month-cash-flow", () => ({ MonthCashFlow: () => null }));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => null,
}));

/** Variables as a cache key: undefined fields dropped, keys sorted. */
function cacheKey(document: unknown, variables: unknown) {
  const canonical = (value: unknown): unknown =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, field]) => field !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([name, field]) => [name, canonical(field)]),
        )
      : value;
  const name = (document as { definitions: { name: { value: string } }[] })
    .definitions[0].name.value;
  return `${name} ${JSON.stringify(canonical(variables ?? {}))}`;
}

/** Apollo's cache as the loader left it, and every read the page missed. */
const apollo = vi.hoisted(() => ({
  cache: new Map<string, unknown>(),
  missed: [] as string[],
}));
vi.mock("@apollo/client/react", () => ({
  useQuery: (
    document: unknown,
    options?: { skip?: boolean; fetchPolicy?: string; variables?: unknown },
  ) => {
    if (options?.skip) return { data: undefined, loading: false };
    const key = cacheKey(document, options?.variables);
    if (apollo.cache.has(key)) {
      return { data: apollo.cache.get(key), loading: false };
    }
    if (options?.fetchPolicy === "cache-only") {
      return { data: undefined, loading: false };
    }
    apollo.missed.push(key);
    return { data: undefined, loading: true };
  },
}));

const interval = (date: string, usd: string) => ({
  date,
  balance: usd ? { USD: usd } : {},
  accountBalances: {},
});
const point = (date: string, usd: string) => ({ date, balance: { USD: usd } });
const balances = (points: ReturnType<typeof point>[]) => ({
  market: {
    netWorthData: points,
    assetsHierarchyData: {
      account: "Assets",
      balance: {},
      children: [
        {
          account: "Assets:Bank",
          balance: points.at(-1)?.balance ?? {},
          children: [],
        },
      ],
    },
    liabilitiesHierarchyData: {
      account: "Liabilities",
      balance: {},
      children: [],
    },
  },
  held: { netWorthData: [] },
  getLedgerCommodities: [],
  getLedgerManagedPrices: [],
});
const journal = (date: string) => ({
  getLedgerJournal: {
    total: 1,
    data: [
      {
        date,
        payee: "Shop",
        narration: "",
        entry_hash: date,
        flag: "*",
        directive_type: "Transaction",
        postings: [],
        tags: [],
        links: [],
      },
    ],
  },
});

type Scenario = {
  name: string;
  searchParams: { account: string; filter: string; time: string };
  /** The view's flows at cost, by month. */
  income: ReturnType<typeof interval>[];
  expenses: ReturnType<typeof interval>[];
  /** Balance reads by their `time` variable. */
  valuations: Record<string, ReturnType<typeof point>[]>;
  /** The view's own newest transaction. */
  viewNewest: string;
  opens: string;
  positionDate: string;
  positionRead: string;
  shows: string;
};

const LEDGER_NEWEST = "2017-09-08";

const scenarios: Scenario[] = [
  {
    name: "a quarter whose last entry is a day before its month ends",
    searchParams: { account: "", filter: "", time: "2016-Q3" },
    income: [
      interval("2016-07-31", "-9000"),
      interval("2016-08-31", "-9000"),
      interval("2016-09-30", "-9000"),
    ],
    expenses: [
      interval("2016-07-31", "4100"),
      interval("2016-08-31", "3900"),
      interval("2016-09-30", "4200"),
    ],
    valuations: {
      "2016-Q3": [
        point("2016-07-31", "70100.00"),
        point("2016-08-31", "71900.00"),
        point("2016-09-30", "73460.84"),
      ],
      "2016-09": [point("2016-09-30", "73460.84")],
      "2016-08": [point("2016-08-31", "71900.00")],
    },
    viewNewest: "2016-09-29",
    opens: "September 2016",
    positionDate: "Sep 30, 2016",
    positionRead: "2016-09",
    shows: "73,460.84 USD",
  },
  {
    name: "an account whose last posting is mid-month",
    searchParams: { account: "Expenses:Taxes:Y2015", filter: "", time: "" },
    income: [],
    expenses: [
      interval("2016-01-31", ""),
      interval("2016-02-29", ""),
      interval("2016-03-31", "570.15"),
    ],
    valuations: {
      "": [
        point("2016-01-31", "0.00"),
        point("2016-02-29", "0.00"),
        point("2016-03-31", "0.00"),
      ],
      "2016-03": [point("2016-03-31", "0.00")],
      "2016-02": [point("2016-02-29", "0.00")],
    },
    viewNewest: "2016-03-20",
    opens: "March 2016",
    positionDate: "Mar 31, 2016",
    positionRead: "2016-03",
    shows: "570.15 USD",
  },
];

/** The ledger's API, answering the loader's reads for `scenario`. */
function api(scenario: Scenario) {
  return (options: { query: unknown; variables?: Record<string, unknown> }) => {
    const variables = options.variables ?? {};
    if (options.query === GetLedgerDocument) {
      return Promise.resolve({
        data: {
          getLedger: {
            private: true,
            permissions: { admin: true, pull: true, push: true },
          },
        },
      });
    }
    if (options.query === GetLedgerOverviewDocument) {
      return Promise.resolve({
        data: {
          getLedgerOverview: {
            incomeIntervalData: scenario.income,
            expensesIntervalData: scenario.expenses,
            netWorthData: [],
          },
        },
      });
    }
    if (options.query === GetLedgerOverviewValuationDocument) {
      const points = scenario.valuations[String(variables.time ?? "")];
      if (!points) throw new Error(`unexpected read ${String(variables.time)}`);
      return Promise.resolve({ data: balances(points) });
    }
    if (options.query === GetLedgerJournalDocument) {
      const query = variables.query as { account?: string; time?: string };
      return Promise.resolve({
        data: journal(
          query.account || query.time ? scenario.viewNewest : LEDGER_NEWEST,
        ),
      });
    }
    return new Promise<never>(() => {});
  };
}

/** Runs the route loader and keeps its answers as the page's cache. */
async function load(scenario: Scenario) {
  const reads: string[] = [];
  const serve = api(scenario);
  const client = {
    query: async (options: {
      query: unknown;
      variables?: Record<string, unknown>;
    }) => {
      const result = (await serve(options)) as { data: unknown };
      const key = cacheKey(options.query, options.variables);
      reads.push(key);
      apollo.cache.set(key, result.data);
      return result;
    },
  };
  const loaded = await overviewLoader({
    params: { ledgerOwner: "open_ledger", ledgerName: "example" },
    context: { client } as unknown as RouterContext,
    deps: { ...scenario.searchParams, month: undefined },
    abortController: new AbortController(),
    preload: false,
    cause: "enter",
    location: {} as never,
  });
  view.today = loaded.today;
  return reads;
}

const shownMonth = (container: HTMLElement) =>
  container.querySelector('[role="group"][aria-label="Month shown"]')
    ?.textContent;
const positionHeading = (container: HTMLElement) =>
  container.querySelector("#overview-financial-position-heading")?.textContent;

beforeEach(() => {
  vi.stubEnv("SSR", false);
  vi.useFakeTimers({ now: new Date(2026, 11, 7, 12), toFake: ["Date"] });
  apollo.cache.clear();
  apollo.missed = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("Overview under a filter that ends before the ledger does (w5/1255)", () => {
  it.each(scenarios)(
    "opens $name on its own last month, as the loader read it",
    async (scenario) => {
      view.searchParams = scenario.searchParams;
      const reads = await load(scenario);
      // The loader read the month's balances the page shows, at its close.
      expect(reads).toContainEqual(
        expect.stringContaining(`"time":"${scenario.positionRead}"`),
      );

      const container = document.createElement("div");
      document.body.appendChild(container);
      container.innerHTML = renderToString(<LedgerOverviewPage />);
      expect(shownMonth(container)).toContain(scenario.opens);
      expect(positionHeading(container)).toContain(scenario.positionDate);
      expect(container.textContent).toContain(scenario.shows);
      // Every read the server render made was one the loader had cached.
      expect(apollo.missed).toEqual([]);

      const dateline = container.querySelector('[role="group"]');
      const onRecoverableError = vi.fn();
      const root = hydrateRoot(container, <LedgerOverviewPage />, {
        onRecoverableError,
      });
      try {
        await act(async () => {});
        expect(onRecoverableError).not.toHaveBeenCalled();
        expect(container.querySelector('[role="group"]')).toBe(dateline);
        expect(shownMonth(container)).toContain(scenario.opens);
        expect(apollo.missed).toEqual([]);
      } finally {
        await act(async () => root.unmount());
      }
    },
  );
});

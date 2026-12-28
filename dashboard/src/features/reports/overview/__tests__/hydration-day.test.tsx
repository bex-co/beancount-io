import { act } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RouterContext } from "@/common/types/router-context";
import {
  GetLedgerJournalDocument,
  GetLedgerOverviewDocument,
  GetLedgerOverviewValuationDocument,
} from "@/graphql/definitions";
import { recentTransactionsVariables } from "../lib/recent-transactions";
import LedgerOverviewPage from "../index";
import { overviewLoader } from "../loader";

/*
 * w5/1217: the server renders with its own day and the browser hydrates with
 * the reader's, which can be a day apart. A ledger whose last entry is
 * 2026-10-02 opens on September; with the browser's day the newest-
 * transactions read missed the server's cache, the page took the ledger as
 * running through today and drew October, so React threw the server's page
 * away (#418) and the month flipped and flipped back.
 */

const route = vi.hoisted(() => ({
  loaderToday: "",
  timeZone: undefined as string | undefined,
}));
vi.mock("@/common/hooks/use-cookie-storage-state/cookie", async (original) => ({
  ...(await original<
    typeof import("@/common/hooks/use-cookie-storage-state/cookie")
  >()),
  getCookie: (name: string) => (name === "tz" ? route.timeZone : undefined),
}));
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
    search?: unknown;
  }) => {
    const { time } = typeof search === "function" ? search({}) : {};
    return <a href={time ? `${to}?time=${time}` : to}>{children}</a>;
  },
  useSearch: () => ({}),
  useNavigate: () => async () => {},
  useParams: () => ({ ledgerOwner: "alice", ledgerName: "books" }),
  useLoaderData: () => ({ today: route.loaderToday }),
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

/**
 * Apollo's cache as the browser has it after hydration: the server's reads,
 * dehydrated. A newest-transactions read for any other day is a miss that
 * stays in flight until the test answers it. Every period any read asks for
 * is recorded.
 */
const apollo = vi.hoisted(() => ({
  journal: new Map<string, unknown>(),
  inFlight: new Set<string>(),
  times: new Set<string>(),
  version: 0,
  listeners: new Set<() => void>(),
}));
vi.mock("@apollo/client/react", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    apollo.listeners.add(listener);
    return () => apollo.listeners.delete(listener);
  };
  return {
    useQuery: (
      document: unknown,
      options?: {
        skip?: boolean;
        fetchPolicy?: string;
        variables?: { time?: string; query?: { filter?: string } };
      },
    ) => {
      const version = () => apollo.version;
      useSyncExternalStore(subscribe, version, version);
      if (options?.skip) return { data: undefined, loading: false };
      const time = options?.variables?.time;
      if (time) apollo.times.add(time);
      if (document === GetLedgerJournalDocument) {
        const key = options?.variables?.query?.filter ?? "";
        if (apollo.journal.has(key)) {
          return { data: apollo.journal.get(key), loading: false };
        }
        if (options?.fetchPolicy === "cache-only") {
          return { data: undefined, loading: false };
        }
        apollo.inFlight.add(key);
        return { data: undefined, loading: true };
      }
      if (document === GetLedgerOverviewDocument) {
        return { data: { getLedgerOverview: overview }, loading: false };
      }
      if (document === GetLedgerOverviewValuationDocument) {
        return { data: valuation, loading: false };
      }
      return { data: undefined, loading: false };
    },
  };
});

const MONTHS = ["2026-08-31", "2026-09-30", "2026-10-31"];
const flows = (amount: string) =>
  MONTHS.map((date) => ({
    date,
    balance: { USD: amount },
    accountBalances: {},
  }));
const balances = MONTHS.map((date) => ({ date, balance: { USD: "900.00" } }));
const overview = {
  incomeIntervalData: flows("-100.00"),
  expensesIntervalData: flows("40.00"),
  netWorthData: balances,
};
const valuation = {
  market: {
    netWorthData: balances,
    assetsHierarchyData: {
      account: "Assets",
      balance: {},
      children: [
        { account: "Assets:Bank", balance: { USD: "900.00" }, children: [] },
      ],
    },
  },
};
const newest = {
  getLedgerJournal: {
    total: 1,
    data: [
      {
        date: "2026-10-02",
        payee: "Last shop",
        narration: "Groceries",
        entry_hash: "last",
        flag: "*",
        directive_type: "Transaction",
        postings: [
          {
            account: "Expenses:Food",
            units: { number: "40.00", currency: "USD" },
          },
          {
            account: "Assets:Bank",
            units: { number: "-40.00", currency: "USD" },
          },
        ],
        tags: [],
        links: [],
      },
    ],
  },
};

const journalKey = (today: string) =>
  recentTransactionsVariables({
    ledgerId: "alice/books",
    account: "",
    filter: "",
    time: "",
    today,
  }).query.filter;

function answer(today: string) {
  apollo.journal.set(journalKey(today), newest);
  apollo.inFlight.delete(journalKey(today));
  apollo.version += 1;
  apollo.listeners.forEach((listener) => listener());
}

const atNoon = (day: string) => new Date(`${day}T12:00:00`);
const shownMonth = (container: HTMLElement) =>
  container.querySelector('[role="group"][aria-label="Month shown"]')
    ?.textContent;

/** The days Money movement's links open: both View all, and each category. */
const movementTimes = (container: HTMLElement) =>
  [
    ...container.querySelectorAll("#overview-widget-money-movement a[href]"),
  ].map((link) => link.getAttribute("href")?.split("?time=")[1]);

async function serveThenHydrate(
  serverDay: string,
  browserDay: string,
  loadToday: () => string | Promise<string> = () => serverDay,
) {
  apollo.journal.clear();
  apollo.inFlight.clear();
  apollo.times.clear();
  apollo.listeners.clear();
  // The route loader ran on the server and its read is in the dehydrated cache.
  vi.useFakeTimers({ now: atNoon(serverDay), toFake: ["Date"] });
  route.loaderToday = await loadToday();
  answer(route.loaderToday);
  const container = document.createElement("div");
  document.body.appendChild(container);
  container.innerHTML = renderToString(<LedgerOverviewPage />);
  const served = container.textContent;
  const servedTimes = movementTimes(container);
  const dateline = container.querySelector('[role="group"]');

  vi.setSystemTime(atNoon(browserDay));
  const onRecoverableError = vi.fn();
  const root = hydrateRoot(container, <LedgerOverviewPage />, {
    onRecoverableError,
  });
  await act(async () => {});
  return {
    container,
    served,
    servedTimes,
    dateline,
    onRecoverableError,
    root,
  };
}

afterEach(() => {
  route.timeZone = undefined;
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("Overview hydrated on another day than the server's", () => {
  it("renders and hydrates the saved reader's month at a month boundary", async () => {
    route.timeZone = "America/Los_Angeles";
    vi.stubEnv("SSR", true);
    const { container, served, dateline, onRecoverableError, root } =
      await serveThenHydrate("2026-10-01", "2026-09-30", async () => {
        vi.setSystemTime(new Date("2026-10-01T03:00:00Z"));
        const { today } = await overviewLoader({
          params: { ledgerOwner: "alice", ledgerName: "books" },
          context: {
            client: { query: async () => ({ data: {} }) },
          } as unknown as RouterContext,
          deps: { account: "", time: "", filter: "" },
          abortController: new AbortController(),
          preload: false,
          cause: "enter",
          location: {} as never,
        });
        return today;
      });
    try {
      expect(served).toContain("September 2026");
      expect(shownMonth(container)).toContain("September 2026");
      expect(container.querySelector('[role="group"]')).toBe(dateline);
      expect(onRecoverableError).not.toHaveBeenCalled();
      expect([...apollo.inFlight]).toEqual([]);
      expect([...apollo.times].some((time) => time.includes("2026-10"))).toBe(
        false,
      );
    } finally {
      await act(async () => root.unmount());
    }
  });

  it.each([
    ["behind", "2026-11-27", "2026-11-26", "8 weeks ago", "7 weeks ago"],
    ["ahead of", "2026-11-26", "2026-11-27", "7 weeks ago", "8 weeks ago"],
  ])(
    "keeps the server's page and month when the browser is a day %s it",
    async (_, serverDay, browserDay, serverAgo, browserAgo) => {
      const { container, served, dateline, onRecoverableError, root } =
        await serveThenHydrate(serverDay, browserDay);
      try {
        expect(served).toContain("September 2026");
        expect(served).toContain(`Last entry 2026-10-02 (${serverAgo})`);
        expect(onRecoverableError).not.toHaveBeenCalled();
        // React kept the server's nodes instead of rendering the page again.
        expect(container.querySelector('[role="group"]')).toBe(dateline);

        // Hydrated, the page asks for the reader's day and keeps the
        // server's answer, and its month, while that read is in flight.
        expect([...apollo.inFlight]).toEqual([journalKey(browserDay)]);
        expect(shownMonth(container)).toContain("September 2026");
        expect(container.textContent).toContain(
          `Last entry 2026-10-02 (${browserAgo})`,
        );

        await act(async () => answer(browserDay));
        expect(shownMonth(container)).toContain("September 2026");
        expect(container.textContent).toContain(
          `Last entry 2026-10-02 (${browserAgo})`,
        );
        // No read ever went out for October.
        expect(
          [...apollo.times].filter((time) => time.includes("2026-10")),
        ).toEqual([]);
      } finally {
        await act(async () => root.unmount());
      }
    },
  );

  it("is unchanged when the server and the browser agree on the day", async () => {
    const { container, served, dateline, onRecoverableError, root } =
      await serveThenHydrate("2026-11-27", "2026-11-27");
    try {
      expect(served).toContain("September 2026");
      expect(onRecoverableError).not.toHaveBeenCalled();
      expect(container.querySelector('[role="group"]')).toBe(dateline);
      expect(shownMonth(container)).toContain("September 2026");
      expect(container.textContent).toContain(
        "Last entry 2026-10-02 (8 weeks ago)",
      );
      expect([...apollo.inFlight]).toEqual([]);
      expect(
        [...apollo.times].filter((time) => time.includes("2026-10")),
      ).toEqual([]);
    } finally {
      await act(async () => root.unmount());
    }
  });
});

/*
 * w23-routine/484: the links took their last day from the clock while the page
 * rendered. The server wrote its own day, and React reports a differing `href`
 * but keeps the server's, so a reader in Los Angeles opened a period holding
 * tomorrow's entries, and one in Shanghai a period without today's.
 */
describe("Money movement's links on another day than the server's", () => {
  // October is the current month here, and the ledger's last.
  const through = (day: string) => `2026-10-01 - ${day}`;

  it.each([
    ["west", "saved", "2026-10-03", "2026-10-02"],
    ["west", "unknown", "2026-10-03", "2026-10-02"],
    ["east", "saved", "2026-10-02", "2026-10-03"],
    ["east", "unknown", "2026-10-02", "2026-10-03"],
  ])(
    "end on the day of a reader %s of it, with the time zone %s",
    async (_, timeZone, serverDay, readerDay) => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const loadedDay = timeZone === "saved" ? readerDay : serverDay;
      const { container, servedTimes, onRecoverableError, root } =
        await serveThenHydrate(serverDay, readerDay, () => loadedDay);
      try {
        expect(servedTimes.length).toBeGreaterThan(1);
        expect(new Set(servedTimes)).toEqual(new Set([through(loadedDay)]));
        expect(new Set(movementTimes(container))).toEqual(
          new Set([through(readerDay)]),
        );
        expect(onRecoverableError).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
        // The cash-flow diagram beside them reads the same days.
        expect(apollo.times).toContain(through(readerDay));
        if (timeZone === "saved") {
          expect(apollo.times).not.toContain(through(serverDay));
        }
      } finally {
        await act(async () => root.unmount());
      }
    },
  );
});

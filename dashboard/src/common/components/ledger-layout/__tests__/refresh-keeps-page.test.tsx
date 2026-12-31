import {
  ApolloClient,
  ApolloLink,
  CombinedGraphQLErrors,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import type { SelectionSetNode } from "graphql";
import type { ComponentType, ReactNode } from "react";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LedgerSearchControls } from "@/common/components/ledger-search-controls";
import { TooltipProvider } from "@/common/components/ui/tooltip";
import { useApolloCacheClear } from "@/common/hooks/use-apollo-cache";
import { ledgerFilterSearchSchema } from "@/common/lib/ledger-search-params";
import { LedgerProvider } from "@/common/providers/ledger-provider";
import { LedgerSearchParamsProvider } from "@/common/providers/ledger-search-params-provider";
import LedgerJournalPage from "@/features/journal/pages/journal-page";
import LedgerAccountsPage from "@/features/ledger-data/accounts";
import LedgerBudgetPage from "@/features/ledger-data/budget";
import LedgerCommoditiesPage from "@/features/ledger-data/commodities";
import LedgerDocumentsPage from "@/features/ledger-data/documents";
import LedgerHoldingsPage from "@/features/ledger-data/holdings";
import {
  holdingsPricesStatement,
  holdingsStatementByAccount,
} from "@/features/ledger-data/holdings/holdings-statement";
import LedgerStatisticsPage from "@/features/ledger-data/statistics";
import AccountPage from "@/features/reports/account";
import BalanceSheetPage from "@/features/reports/balance-sheet";
import CashFlowPage from "@/features/reports/cash-flow";
import IncomeStatementPage from "@/features/reports/income-statement";
import OverviewPage from "@/features/reports/overview";
import TrialBalancePage from "@/features/reports/trial-balance";
import type { GetLedgerQuery } from "@/graphql/definitions";
import en from "@/i18n/locales/en";

/**
 * w31-routine/m3. A Refresh that failed swapped each of these pages for an
 * error view. They now keep their figures, and one Try Again reads the page
 * and its filter options. The figures belong to the ledger, Time, Account and
 * filter they were read for, so under any other they must be gone at once,
 * and stay gone when that read fails.
 *
 * The real pages, queries, Refresh, filter controls, router and toaster run
 * here. The pages stay mounted when a filter changes, which the app's layout
 * would not even allow. Only the canvas and the assistant's box are replaced.
 */

vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => null,
}));
vi.mock("@/features/ai-agent/components/quick-ask-input", () => ({
  QuickAskInput: () => null,
}));
vi.mock("@/common/components/authenticated", () => ({
  Authenticated: () => null,
}));

const LEDGER = "/ledger/alice/books";
/** What a reader can change, and the search it puts in the address. */
const CHOICES = {
  Time: { time: "2016" },
  Account: { account: "Assets:Filtered" },
  "tag or payee": { filter: "#filtered" },
  interval: { interval: "quarterly" },
  grouping: { view: "by-account" },
};
type Choice = keyof typeof CHOICES;
const FILTERS: Choice[] = ["Time", "Account", "tag or payee"];

/** What the pages show: before a change elsewhere, after it, and filtered. */
const OLD = "1234";
const NEW = "8765";
const FILTERED = "5091";

const server = {
  revision: OLD,
  /** Whether a read fails, and how. */
  failing: (() => false) as (name: string, variables: object) => boolean,
  failure: new TypeError("Failed to fetch") as Error,
  held: undefined as (() => void)[] | undefined,
  reads: [] as string[],
  pending: 0,
};

const figureFor = (variables: object) => {
  const sent = JSON.stringify(variables);
  return /2016|Assets:Filtered|#filtered|quarterly/.test(sent) ||
    ("query" in variables && variables.query === holdingsStatementByAccount)
    ? FILTERED
    : server.revision;
};

/** `values`, with null for each other field that a query selects. */
function fill(
  selected: SelectionSetNode,
  values: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    selected.selections.flatMap((field) => {
      if (field.kind !== "Field") return [];
      const name = (field.alias ?? field.name).value;
      const value = values[name] ?? null;
      const inner = field.selectionSet;
      if (!inner || !value) return [[name, value]];
      const one = (item: unknown) =>
        fill(inner, item as Record<string, unknown>);
      return [[name, Array.isArray(value) ? value.map(one) : one(value)]];
    }),
  );
}

const tree = (account: string, usd = "0", children: unknown[] = []) => ({
  __typename: "SerializableTreeNode",
  account,
  balance: { USD: usd },
  balanceChildren: { USD: usd },
  children,
  hasTxns: true,
});

const transaction = (figure: string) => ({
  directive_type: "Transaction",
  type: "transaction",
  date: "2026-05-20",
  entry_hash: `hash-${figure}`,
  flag: "*",
  payee: `Payee ${figure}`,
  narration: "Synthetic",
  tags: [],
  links: [],
  meta: {},
  postings: [
    {
      account: "Assets:Cash",
      units: { number: `-${figure}`, currency: "USD" },
      meta: {},
    },
    {
      account: "Expenses:Food",
      units: { number: figure, currency: "USD" },
      meta: {},
    },
  ],
});

/** Says that it matches only while the accounts' open dates are known. */
const balanceAssertion = {
  directive_type: "Balance",
  type: "balance",
  date: "2026-05-01",
  entry_hash: "hash-balance",
  account: "Assets:Cash",
  amount: { number: "0", currency: "USD" },
  tolerance: null,
  diff_amount: null,
  meta: {},
};

function answer(name: string, variables: Record<string, unknown>) {
  const figure = figureFor(variables);
  const series = (sign = "", account?: string) => [
    {
      date: "2026-05-31",
      balance: { USD: `${sign}${figure}` },
      accountBalances: account
        ? { [account]: { USD: `${sign}${figure}` } }
        : {},
    },
  ];
  const assets = tree("Assets", figure, [tree("Assets:Cash", figure)]);
  const income = tree("Income", `-${figure}`, [
    tree("Income:Salary", `-${figure}`),
  ]);
  const sheet = {
    netWorthData: series(),
    assetsData: series(),
    liabilitiesData: [],
    equityData: [],
    assetsHierarchyData: assets,
    liabilitiesHierarchyData: tree("Liabilities"),
    equityHierarchyData: tree("Equity"),
  };
  const query = (variables.query ?? {}) as {
    customSubtypes?: string[];
  };
  switch (name) {
    case "GetLedgerAttributes":
      return {
        getLedgerAttributes: {
          accounts: ["Assets:Cash"],
          years: [figure],
          tags: [],
          links: [],
          payees: [],
          currencies: ["USD"],
        },
      };
    case "GetLedgerOverview":
      return {
        getLedgerOverview: {
          ...sheet,
          incomeIntervalData: series("-", "Income:Salary"),
          incomeHierarchyData: income,
          incomeData: series("-"),
          expensesIntervalData: [],
          expensesHierarchyData: tree("Expenses"),
          expensesData: [],
        },
      };
    case "GetLedgerOverviewValuation":
      return {
        market: sheet,
        held: { netWorthData: series() },
        getLedgerCommodities: [],
        getLedgerManagedPrices: [],
      };
    case "GetLedgerStatementAccounts":
    case "GetLedgerAccountMeta":
    case "GetLedgerCashFlowAccounts":
    case "GetLedgerAccountDirectives":
      return {
        getLedgerAccountDirectives: [
          {
            __typename: "AccountDirective",
            account: "Assets:Cash",
            openedAt: "2020-01-01",
            closedAt: null,
            balance: { USD: figure },
            entryCount: 3,
            entryHash: "open",
            currencies: ["USD"],
            meta: {},
          },
        ],
      };
    case "GetLedgerIncomeStatement":
      return {
        getLedgerIncomeStatement: {
          netProfitData: series("-"),
          incomeData: series("-", "Income:Salary"),
          expensesData: [],
          incomeHierarchyData: income,
          expensesHierarchyData: tree("Expenses"),
        },
      };
    case "GetLedgerBalanceSheet":
    case "GetLedgerBalanceSheetOnDay":
      return { getLedgerBalanceSheet: sheet };
    case "GetLedgerCashFlow":
      return {
        incomeIntervals: series("-", "Income:Salary"),
        expenseIntervals: [],
        assetIntervals: series("", "Assets:Cash"),
        liabilityIntervals: [],
        equityIntervals: [],
        getLedgerBalanceSheet: sheet,
      };
    case "GetLedgerTrialBalance":
      return {
        getLedgerTrialBalance: {
          ...sheet,
          incomeHierarchyData: income,
          expensesHierarchyData: tree("Expenses"),
        },
      };
    case "GetLedgerAccountReport":
      return {
        getLedgerAccountReport: {
          linechartData: series(),
          intervalTotalsData: series(),
          accountBalanceData: series(),
        },
      };
    case "GetLedgerAccountJournal":
      return {
        getLedgerAccountJournal: {
          with_children: false,
          total: 1,
          account: "Assets:Cash",
          items: [
            {
              entry: transaction(figure),
              change: { USD: `-${figure}` },
              balance: { USD: figure },
            },
          ],
        },
      };
    case "GetLedgerJournal": {
      const data = query.customSubtypes?.includes("budget")
        ? [
            {
              date: "2026-01-01",
              entry_hash: `budget-${figure}`,
              directive_type: "custom",
              type: "budget",
              values: [
                "Expenses:Food",
                "monthly",
                { number: figure, currency: "USD" },
              ],
            },
          ]
        : [transaction(figure), balanceAssertion];
      return {
        getLedgerJournal: { total: data.length, is_empty: false, data },
      };
    }
    case "GetLedgerIntervalTotals":
      return {
        getLedgerIntervalTotals: series("", String(variables.accountName)),
      };
    case "GetLedgerAccounts":
      return { getLedgerAccounts: ["Assets:Cash"] };
    case "GetLedgerPostingsPerAccount":
      return {
        getLedgerPostingsPerAccount: [
          { account: "Assets:Cash", count: Number(figure) },
        ],
      };
    case "GetLedgerAccountLastEntries":
      return {
        getLedgerAccountLastEntries: [
          {
            account: "Assets:Cash",
            date: "2026-05-20",
            balance: { USD: figure },
          },
        ],
      };
    case "GetLedgerEntriesCountPerType":
      return {
        getLedgerEntriesCountPerType: [
          { type: "Transaction", number: Number(figure) },
        ],
      };
    case "GetLedgerDocuments":
      return {
        getLedgerDocuments: [
          {
            date: "2026-05-20",
            account: "Assets:Cash",
            filename: `/documents/receipt-${figure}.pdf`,
            tags: [],
            links: [],
          },
        ],
      };
    case "GetLedgerCommodities":
      return {
        getLedgerCommodities: [
          {
            base: `FUND${figure}`,
            quote: "USD",
            prices: [{ date: "2026-05-20", value: "10" }],
          },
        ],
      };
    case "QueryShell": {
      const columns = (names: string[], row: unknown[]) => ({
        queryShell: {
          resultType: "table",
          table: {
            types: names.map((name) => ({ name, dtype: "str" })),
            rows: [row],
          },
        },
      });
      return variables.query === holdingsPricesStatement
        ? columns(
            ["date", "currency", "rate", "quote"],
            ["2026-05-20", "FUND", "1", "USD"],
          )
        : columns(
            ["account", "units", "book_value", "currency", "cost_currency"],
            ["Assets:Cash", { USD: figure }, { USD: figure }, "USD", "USD"],
          );
    }
    default:
      return {};
  }
}

const ledgerData = {
  id: "1",
  name: "books",
  fullName: "alice/books",
  private: true,
  permissions: { admin: true, pull: true, push: true },
  options: {
    title: "Books",
    operatingCurrency: ["USD"],
    nameAssets: "Assets",
    nameLiabilities: "Liabilities",
    nameEquity: "Equity",
    nameIncome: "Income",
    nameExpenses: "Expenses",
  },
  favaOptions: { conversionCurrencies: [] },
  bcioOptions: {},
} as unknown as GetLedgerQuery["getLedger"];

const PAGES: Record<
  string,
  {
    path: string;
    Page: ComponentType;
    /** The reads that hold the page's figures. */
    reads: string[];
    /** What changes the page's figures. */
    choices: Choice[];
  }
> = {
  Overview: {
    path: "",
    Page: OverviewPage,
    reads: ["GetLedgerOverview", "GetLedgerOverviewValuation"],
    choices: FILTERS,
  },
  "Income Statement": {
    path: "income-statement",
    Page: IncomeStatementPage,
    reads: ["GetLedgerIncomeStatement", "GetLedgerStatementAccounts"],
    choices: [...FILTERS, "interval"],
  },
  "Balance Sheet": {
    path: "balance-sheet",
    Page: BalanceSheetPage,
    reads: ["GetLedgerBalanceSheet", "GetLedgerStatementAccounts"],
    choices: [...FILTERS, "interval"],
  },
  "Cash Flow": {
    path: "cash-flow",
    Page: CashFlowPage,
    reads: ["GetLedgerCashFlow", "GetLedgerCashFlowAccounts"],
    choices: [...FILTERS, "interval"],
  },
  "Trial Balance": {
    path: "trial-balance",
    Page: TrialBalancePage,
    reads: ["GetLedgerTrialBalance", "GetLedgerStatementAccounts"],
    choices: FILTERS,
  },
  Account: {
    path: "account/Assets:Cash",
    Page: AccountPage,
    reads: ["GetLedgerAccountReport", "GetLedgerAccountJournal"],
    choices: FILTERS,
  },
  Journal: {
    path: "journal",
    Page: LedgerJournalPage,
    reads: ["GetLedgerJournal"],
    choices: FILTERS,
  },
  Statistics: {
    path: "statistics",
    Page: LedgerStatisticsPage,
    reads: [
      "GetLedgerPostingsPerAccount",
      "GetLedgerAccountLastEntries",
      "GetLedgerEntriesCountPerType",
    ],
    choices: FILTERS,
  },
  Documents: {
    path: "documents",
    Page: LedgerDocumentsPage,
    reads: ["GetLedgerDocuments"],
    choices: FILTERS,
  },
  Commodities: {
    path: "commodities",
    Page: LedgerCommoditiesPage,
    reads: ["GetLedgerCommodities"],
    choices: ["Time"],
  },
  Holdings: {
    path: "holdings",
    Page: LedgerHoldingsPage,
    reads: ["QueryShell"],
    choices: ["grouping"],
  },
  Accounts: {
    path: "accounts",
    Page: LedgerAccountsPage,
    reads: ["GetLedgerAccountDirectives"],
    choices: [],
  },
  Budget: {
    path: "budget",
    Page: LedgerBudgetPage,
    reads: ["GetLedgerJournal", "GetLedgerIntervalTotals"],
    choices: [],
  },
};

let client: ApolloClient;

/** Every read was answered, with those that its answer started. */
async function settle() {
  for (let quiet = 0; quiet < 5; quiet = server.pending ? 0 : quiet + 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

function Refresh() {
  const clear = useApolloCacheClear();
  return (
    <button type="button" onClick={() => clear({ refetchActive: true })}>
      Refresh
    </button>
  );
}

async function open(name: string) {
  const { path, Page } = PAGES[name];
  const root = createRootRoute({ component: Outlet });
  const ledger = createRoute({
    getParentRoute: () => root,
    path: "ledger/$ledgerOwner/$ledgerName",
    validateSearch: (search) => ledgerFilterSearchSchema.parse(search),
    component: () => (
      <TooltipProvider>
        <LedgerProvider
          ledgerOwner="alice"
          ledgerName="books"
          ledgerData={ledgerData}
        >
          <LedgerSearchParamsProvider>
            <header>
              <Refresh />
              <LedgerSearchControls ledgerId="alice/books" />
            </header>
            <main>
              <Outlet />
            </main>
          </LedgerSearchParamsProvider>
        </LedgerProvider>
      </TooltipProvider>
    ),
  });
  const page = (path: string, component: () => ReactNode) =>
    createRoute({ getParentRoute: () => ledger, path, component });
  const shown = () => <Page />;
  const router = createRouter({
    routeTree: root.addChildren([
      ledger.addChildren([
        page("/", shown),
        page("account/$accountName", shown),
        ...Object.values(PAGES)
          .filter(({ path }) => path && !path.includes("/"))
          .map(({ path, Page }) => page(path, () => <Page />)),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [`${LEDGER}/${path}`] }),
  });
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
      <Toaster />
    </ApolloProvider>,
  );
  await screen.findByRole("button", { name: "Refresh" });
  await settle();
  return router;
}

const main = () => screen.getByRole("main");
/** The figures on the page, each of which names what it was read for. */
const figures = () =>
  [OLD, NEW, FILTERED].filter((figure) =>
    new RegExp(figure.replace(/^\d/, "$&,?")).test(main().textContent),
  );
/** The page says that a read failed, and why. */
const says = (reason: string) => main().textContent.includes(reason);
const OFFLINE = en["common.errors.network"];
const toasts = () =>
  document.querySelectorAll<HTMLElement>("[data-sonner-toast]");
/** The years that the Time field offers. */
async function offeredYears() {
  const field = screen.getByPlaceholderText("Time");
  fireEvent.focus(field);
  fireEvent.click(field);
  fireEvent.change(field, { target: { value: "" } });
  const offered = (await screen.findAllByRole("option")).map(
    (option) => option.textContent,
  );
  fireEvent.keyDown(field, { key: "Escape" });
  return offered;
}

const refresh = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await settle();
};
/** Presses Try Again in the only toast, and answers the reads it made. */
async function tryAgain() {
  expect(toasts()).toHaveLength(1);
  server.reads = [];
  fireEvent.click(
    within(toasts()[0]).getByRole("button", { name: "Try Again" }),
  );
  await settle();
}

beforeEach(() => {
  Object.assign(server, {
    revision: OLD,
    failing: () => false,
    failure: new TypeError("Failed to fetch"),
    held: undefined,
    reads: [],
    pending: 0,
  });
  localStorage.clear();
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName = "", query, variables }) =>
        new Observable((observer) => {
          server.reads.push(operationName);
          server.pending += 1;
          const respond = () => {
            server.pending -= 1;
            if (server.failing(operationName, variables)) {
              observer.error(server.failure);
              return;
            }
            const [definition] = query.definitions;
            if (definition.kind !== "OperationDefinition") return;
            observer.next({
              data: fill(
                definition.selectionSet,
                answer(operationName, variables),
              ),
            });
            observer.complete();
          };
          if (server.held) server.held.push(respond);
          else setTimeout(respond);
        }),
    ),
  });
  // sonner follows the system colour scheme through matchMedia.
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("min-width"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});
afterEach(async () => {
  toast.dismiss();
  await waitFor(() => expect(toasts()).toHaveLength(0));
  cleanup();
  client.stop();
  vi.unstubAllGlobals();
});

describe.each(Object.keys(PAGES))("%s, when a Refresh fails", (name) => {
  const { reads, choices } = PAGES[name];

  it("keeps its figures and filter options, and one Try Again reads both", async () => {
    await open(name);
    expect(figures()).toEqual([OLD]);
    const text = main().textContent;
    const nodes = [...main().querySelectorAll("*")];
    server.revision = NEW;
    server.failing = () => true;
    await refresh();
    // Nothing was mounted again, so scroll, focus and what is open stay too.
    expect(main().textContent).toBe(text);
    expect(nodes.every((node) => node.isConnected)).toBe(true);
    expect(screen.queryByText("Failed to load filter options")).toBeNull();

    server.failing = () => false;
    await tryAgain();
    expect(server.reads).toEqual(
      expect.arrayContaining([...reads, "GetLedgerAttributes"]),
    );
    expect(figures()).toEqual([NEW]);
    expect(await offeredYears()).toEqual([NEW]);
    await waitFor(() => expect(toasts()).toHaveLength(0));
  });

  it("is marked as old for a printout until a read has succeeded", async () => {
    const marked = () =>
      document.documentElement.hasAttribute("data-refresh-failed");
    await open(name);
    expect(marked()).toBe(false);
    server.failing = () => true;
    await refresh();
    expect(marked()).toBe(true);

    const { held } = Object.assign(server, { held: [] as (() => void)[] });
    fireEvent.click(
      within(toasts()[0]).getByRole("button", { name: "Try Again" }),
    );
    await waitFor(() => expect(held).not.toHaveLength(0));
    await waitFor(() => expect(toasts()).toHaveLength(0));
    expect(figures()).toEqual([OLD]);
    expect(marked()).toBe(true);

    server.failing = () => false;
    server.held = undefined;
    act(() => held.forEach((respond) => respond()));
    await settle();
    expect(marked()).toBe(false);
  });

  it.each(choices)(
    "shows none of them under another %s, while it loads or when it fails",
    async (choice) => {
      const router = await open(name);
      server.failing = () => true;
      await refresh();
      expect(figures()).toEqual([OLD]);

      server.held = [];
      await act(() =>
        router.navigate({
          to: ".",
          search: CHOICES[choice] as never,
        }),
      );
      expect(server.held.length).toBeGreaterThan(0);
      expect(figures()).toEqual([]);

      const { held } = server;
      server.held = undefined;
      act(() => held.forEach((respond) => respond()));
      await settle();
      expect(figures()).toEqual([]);
      expect(says(OFFLINE)).toBe(true);

      server.failing = () => false;
      for (const retry of within(main()).getAllByRole("button", {
        name: "Try Again",
      })) {
        fireEvent.click(retry);
      }
      await settle();
      expect(figures()).toContain(FILTERED);
    },
  );

  it.each([
    ["the ledger refuses it", "BAD_USER_INPUT", "badUserInput"],
    ["the reader has no access any more", "FORBIDDEN", "forbidden"],
    ["the reader is signed out", "UNAUTHENTICATED", "unauthenticated"],
  ] as const)("gives way to the reason when %s", async (_, code, key) => {
    await open(name);
    server.failure = new CombinedGraphQLErrors({
      errors: [{ message: "refused", extensions: { code } }],
    });
    server.failing = () => true;
    await refresh();
    expect(figures()).toEqual([]);
    expect(says(en[`common.errors.${key}`])).toBe(true);
    expect(toasts()).toHaveLength(0);
  });

  it("still shows the error view when the first read fails", async () => {
    server.failing = (read) => reads.includes(read);
    await open(name);
    expect(figures()).toEqual([]);
    expect(says(OFFLINE)).toBe(true);
    expect(toasts()).toHaveLength(0);
  });
});

/**
 * Some figures are computed from two reads. When only one of them succeeds,
 * new rows must not be combined with old prices.
 */
describe("figures made from two reads, of which one fails on a Refresh", () => {
  it.each([
    [
      "Holdings",
      (_: string, variables: object) =>
        "query" in variables && variables.query === holdingsPricesStatement,
    ],
    ["Cash Flow", (name: string) => name === "GetLedgerJournal"],
    ["Cash Flow", (name: string) => name === "GetLedgerCashFlowAccounts"],
  ])("stay as they were on %s until both are read", async (name, failing) => {
    await open(name);
    const text = main().textContent;
    server.revision = NEW;
    server.failing = failing;
    await refresh();
    expect(main().textContent).toBe(text);

    server.failing = () => false;
    await tryAgain();
    expect(figures()).toEqual([NEW]);
  });
});

it("shows no actuals of the span before when Budget's next one fails", async () => {
  await open("Budget");
  const periods = en["page.budget.budgetPeriodData"];
  const unavailable = en["page.budget.actualsUnavailable"];
  server.failing = () => true;
  await refresh();
  expect(says(periods)).toBe(true);
  expect(says(unavailable)).toBe(false);

  fireEvent.click(
    screen.getAllByRole("button", {
      name: en["page.budget.budgetTimeSpanLastYear"],
    })[0],
  );
  expect(says(periods)).toBe(false);
  await settle();
  expect(says(periods)).toBe(false);
  expect(says(unavailable)).toBe(true);
  expect(says(OFFLINE)).toBe(true);
});

it("takes its toast along when the reader leaves the ledger", async () => {
  const router = await open("Journal");
  server.failing = () => true;
  await refresh();
  expect(toasts()).toHaveLength(1);
  await act(() => router.navigate({ to: "/" }));
  await waitFor(() => expect(toasts()).toHaveLength(0));
});

// The filter options are in the header, which the next page has too.
it("does not take its toast along to a page of the ledger that is fine", async () => {
  const router = await open("Journal");
  server.failing = () => true;
  await refresh();
  expect(toasts()).toHaveLength(1);
  server.failing = () => false;
  await act(() => router.navigate({ to: `${LEDGER}/accounts` }));
  await settle();
  expect(figures()).toEqual([OLD]);
  await waitFor(() => expect(toasts()).toHaveLength(0));
});

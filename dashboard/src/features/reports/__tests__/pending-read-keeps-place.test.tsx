import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
  type Operation,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FieldNode, OperationDefinitionNode } from "graphql";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LedgerOutOfDateIndicator } from "@/common/components/ledger-layout/ledger-out-of-date-indicator";
import { TooltipProvider } from "@/common/components/ui/tooltip";
import { GetLatestLedgerCommitDocument } from "@/graphql/definitions";
import en from "@/i18n/locales/en";
import AccountPage from "@/features/reports/account";
import BalanceSheetPage from "@/features/reports/balance-sheet";
import CashFlowPage from "@/features/reports/cash-flow";
import IncomeStatementPage from "@/features/reports/income-statement";
import TrialBalancePage from "@/features/reports/trial-balance";
import { StatementBranchChoices } from "@/features/reports/components/statement-branch-choices";

/**
 * w5/1233. A conversion or interval the tab had not read yet swapped each
 * statement page for a loading card until the read settled. That unmounted
 * the select the reader had just used, so focus fell to the document body,
 * and every Period data table came back closed. A failed read did the same,
 * taking the page's h1 with it. The real pages, charts' tables and Apollo
 * observers run here; the router, ledger context and canvas are replaced,
 * and the report reads are held and released by the test.
 */

const search = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
  location: {
    pathname: "/ledger/demo/books/balance-sheet",
    state: { __TSR_index: 0, __TSR_key: "monthly" },
  },
}));
const cookies = vi.hoisted(() => new Map<string, string>());

vi.mock("@tanstack/react-router", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useHydrated: () => true,
    useLocation: () =>
      useSyncExternalStore(
        (onChange: () => void) => {
          search.listeners.add(onChange);
          return () => search.listeners.delete(onChange);
        },
        () => search.location,
      ),
    useParams: () => ({
      ledgerOwner: "demo",
      ledgerName: "books",
      accountName: "Assets:Bank:Checking",
    }),
    // `?interval=` lives in the URL; the mock holds it the way the URL does.
    useSearch: () =>
      useSyncExternalStore(
        (onChange: () => void) => {
          search.listeners.add(onChange);
          return () => search.listeners.delete(onChange);
        },
        () => search.current,
      ),
    useNavigate:
      () =>
      (options: { search?: (previous: Record<string, unknown>) => object }) => {
        search.current = {
          ...search.current,
          ...(options.search?.(search.current) ?? {}),
        };
        search.location = {
          ...search.location,
          state: {
            ...search.location.state,
            __TSR_key: `view-${search.current.interval ?? "monthly"}`,
          },
        };
        search.listeners.forEach((listener) => listener());
      },
    useRouter: () => ({}),
    useBlocker: () => ({ status: "idle", reset: vi.fn(), proceed: vi.fn() }),
    ClientOnly: ({ children }: { children: ReactNode }) => <>{children}</>,
    Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
  };
});
// The saved conversion is a cookie; keep it in memory.
vi.mock("@/common/hooks/use-cookie-storage-state/cookie", () => ({
  getCookie: (key: string) => cookies.get(key),
  setCookie: (key: string, value: string) => cookies.set(key, value),
  removeCookie: (key: string) => cookies.delete(key),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerName: "Demo Books",
    primaryCurrency: "USD",
    conversionCurrencies: ["USD"],
    ledgerData: { options: { title: "" }, favaOptions: {} },
  }),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: "" },
  }),
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));
// Canvas is the browser boundary; the period tables beside it are real.
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => <div data-testid="chart" />,
}));

const PERIOD_DATA = en["page.accountReport.periodData"];

/** One point per period: three months, or the one quarter they make up. */
function series(variables: Record<string, unknown>, account?: string) {
  const dates =
    variables.interval === "quarterly"
      ? ["2026-03-31"]
      : ["2026-01-31", "2026-02-28", "2026-03-31"];
  // Another conversion is another set of figures for the same periods.
  const amount =
    typeof variables.fixtureAmount === "string"
      ? variables.fixtureAmount
      : variables.conversion === "at_value"
        ? "120"
        : "100";
  return dates.map((date) => ({
    date,
    balance: { USD: amount },
    ...(account ? { accountBalances: { [account]: { USD: amount } } } : {}),
  }));
}

function tree(account: string, children: unknown[] = []) {
  return {
    __typename: "SerializableTreeNode",
    account,
    balance: {},
    balanceChildren: {},
    children,
    hasTxns: true,
    cost: null,
    costChildren: null,
  };
}

/** Each report's answer, built from the variables it was read with. */
const ANSWERS: Record<string, (v: Record<string, unknown>) => unknown> = {
  GetLedgerStatementAccounts: () => ({
    getLedgerAccountDirectives: [
      { account: "Assets:Bank:Checking", closedAt: null },
    ],
  }),
  GetLedgerBalanceSheet: (v) => ({
    getLedgerBalanceSheet: {
      unrootedAccounts: null,
      netWorthData: series(v),
      assetsData: series(v),
      liabilitiesData: [],
      equityData: [],
      assetsHierarchyData: tree("Assets", [
        tree("Assets:Bank", [tree("Assets:Bank:Checking")]),
      ]),
      liabilitiesHierarchyData: tree("Liabilities"),
      equityHierarchyData: tree("Equity"),
    },
  }),
  GetLedgerIncomeStatement: (v) => ({
    getLedgerIncomeStatement: {
      unrootedAccounts: null,
      netProfitData: series(v),
      incomeData: series(v, "Income:Salary"),
      expensesData: [],
      incomeHierarchyData: tree("Income"),
      expensesHierarchyData: tree("Expenses"),
    },
  }),
  GetLedgerCashFlow: (v) => ({
    incomeIntervals: series(v, "Income:Salary").map((point) => ({
      ...point,
      balance: { USD: `-${point.balance.USD}` },
      accountBalances: { "Income:Salary": { USD: `-${point.balance.USD}` } },
    })),
    expenseIntervals: [],
    assetIntervals: series(v, "Assets:Bank:Checking"),
    liabilityIntervals: [],
    equityIntervals: [],
    getLedgerBalanceSheet: {
      assetsHierarchyData: {
        ...tree("Assets", [
          { ...tree("Assets:Bank:Checking"), balance: { USD: "300" } },
        ]),
        balance: { USD: "300" },
      },
      liabilitiesHierarchyData: tree("Liabilities"),
      equityHierarchyData: tree("Equity"),
    },
  }),
  GetLedgerCashFlowAccounts: () => ({
    getLedgerAccountDirectives: [
      {
        account: "Assets:Bank:Checking",
        openedAt: "2020-01-01",
        closedAt: null,
        balance: { USD: "300" },
        entryCount: 3,
        entryHash: "a",
        closeEntryHash: null,
        meta: null,
      },
    ],
  }),
  GetLedgerTrialBalance: () => ({
    getLedgerTrialBalance: {
      otherHierarchyData: null,
      assetsHierarchyData: tree("Assets"),
      liabilitiesHierarchyData: tree("Liabilities"),
      incomeHierarchyData: tree("Income"),
      expensesHierarchyData: tree("Expenses"),
      equityHierarchyData: tree("Equity"),
      valuationAdjustment: null,
      roundingResidual: null,
    },
  }),
  GetLedgerAccountReport: (v) => ({
    getLedgerAccountReport: {
      linechartData: series(v),
      intervalTotalsData: series(v),
      accountBalanceData: series(v),
    },
  }),
  GetLedgerAccounts: () => ({ getLedgerAccounts: [] }),
  GetLedgerAccountJournal: () => ({
    getLedgerAccountJournal: {
      with_children: false,
      total: 0,
      items: [],
      account: "Assets:Bank:Checking",
    },
  }),
};

function nullAnswer(operation: Operation) {
  const definition = operation.query.definitions.find(
    (d): d is OperationDefinitionNode => d.kind === "OperationDefinition",
  )!;
  return Object.fromEntries(
    definition.selectionSet.selections.map((s) => {
      const field = s as FieldNode;
      return [(field.alias ?? field.name).value, null];
    }),
  );
}

const REFUSAL = {
  message: 'Too many intervals: "day" splits the span into 6,183 intervals.',
  extensions: { code: "BAD_USER_INPUT" },
};
/** A Time filter the ledger does not understand, say. */
const INVALID = {
  message: "invalid time",
  extensions: { code: "BAD_USER_INPUT" },
};

/**
 * Answers every read. While `hold` is on, the `target` report's reads wait
 * for `release`, as a read the server has not answered yet. The target is
 * refused for any interval in `refused`, and every target read fails while
 * `failing` is on.
 */
function ledgerClient(target: string, refused: readonly string[] = []) {
  const held: Array<() => void> = [];
  const reads: Array<Record<string, unknown>> = [];
  const control = {
    hold: false,
    failing: false,
    sha: "initial",
    amount: undefined as string | undefined,
  };
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          const name = operation.operationName ?? "";
          const respond = () => {
            if (name === target && control.failing) {
              observer.next({ data: null, errors: [INVALID] });
            } else if (
              name === target &&
              refused.includes(operation.variables.interval as string)
            ) {
              observer.next({ data: null, errors: [REFUSAL] });
            } else {
              const answer = ANSWERS[name];
              observer.next({
                data:
                  name === "GetLatestLedgerCommit"
                    ? {
                        getLatestLedgerCommit: {
                          __typename: "Commit",
                          sha: control.sha,
                          message: "Fixture",
                          created: "2026-12-10T01:00:00Z",
                        },
                      }
                    : answer
                      ? (answer({
                          ...operation.variables,
                          fixtureAmount: control.amount,
                        }) as Record<string, unknown>)
                      : nullAnswer(operation),
              });
            }
            observer.complete();
          };
          if (name !== target) return respond();
          reads.push({ ...operation.variables });
          if (control.hold) held.push(respond);
          else respond();
        }),
    ),
  });
  return {
    client,
    reads,
    control,
    hold: () => {
      control.hold = true;
    },
    release: async () => {
      control.hold = false;
      await act(async () => held.splice(0).forEach((respond) => respond()));
    },
  };
}

let page: HTMLElement;
function renderPage(Page: ComponentType, client: ApolloClient) {
  page = render(
    <ApolloProvider client={client}>
      <Page />
    </ApolloProvider>,
  ).container;
}

/** The page's own h1, not the print-only statement's in its portal. */
const pageHeading = () => within(page).getByRole("heading", { level: 1 });
const intervalSelect = () =>
  screen.getByRole("combobox", {
    name: en["component.intervalSelect.placeholder"],
  });
const conversionSelect = () =>
  screen.getByRole("combobox", {
    name: en["component.conversionSelect.placeholder"],
  });
const periodData = () =>
  screen.getByText(PERIOD_DATA).closest("details") as HTMLDetailsElement;
const periodRows = () => within(periodData()).getAllByRole("row").length - 1;

/** Picks an option the way a keyboard reader does. */
async function choose(
  user: ReturnType<typeof userEvent.setup>,
  combobox: () => HTMLElement,
  option: string,
) {
  act(() => combobox().focus());
  await user.keyboard("{Enter}");
  act(() => screen.getByRole("option", { name: option }).focus());
  await user.keyboard("{Enter}");
}

beforeEach(() => {
  search.current = {};
  search.listeners.clear();
  search.location = {
    pathname: "/ledger/demo/books/balance-sheet",
    state: { __TSR_index: 0, __TSR_key: "monthly" },
  };
  sessionStorage.clear();
  cookies.clear();
});

it("keeps the Balance Sheet mounted during an out-of-date refresh", async () => {
  const user = userEvent.setup();
  const ledger = ledgerClient("GetLedgerBalanceSheet");
  renderPage(
    () => (
      <TooltipProvider>
        <LedgerOutOfDateIndicator ledgerId="demo/books" />
        <main id="main-content" tabIndex={-1}>
          <BalanceSheetPage />
        </main>
      </TooltipProvider>
    ),
    ledger.client,
  );
  const chart = await screen.findByTestId("chart");
  await user.click(screen.getByText(PERIOD_DATA));
  const disclosure = periodData();
  expect(disclosure).toHaveTextContent("100.00 USD");

  ledger.control.sha = "next";
  await act(async () => {
    await ledger.client.refetchQueries({
      include: [GetLatestLedgerCommitDocument],
    });
  });
  const refresh = await screen.findByRole("button", {
    name: en["common.outOfDateRefresh"],
  });
  ledger.hold();
  const previousReads = ledger.reads.length;
  act(() => refresh.focus());
  await user.keyboard("{Enter}");
  await waitFor(() => expect(ledger.reads).toHaveLength(previousReads + 1));
  expect(ledger.reads.at(-1)).toEqual(ledger.reads.at(-2));
  expect(document.getElementById("main-content")).toHaveFocus();
  expect(screen.getByTestId("chart")).toBe(chart);
  expect(periodData()).toBe(disclosure);
  expect(disclosure).toHaveTextContent("100.00 USD");

  ledger.control.amount = "130";
  await ledger.release();
  expect(screen.getByTestId("chart")).toBe(chart);
  expect(periodData()).toBe(disclosure);
  expect(disclosure).toHaveTextContent("130.00 USD");
});

it("keeps a collapsed statement branch through an uncached interval and a cached return", async () => {
  const user = userEvent.setup();
  const ledger = ledgerClient("GetLedgerBalanceSheet");
  renderPage(
    () => (
      <StatementBranchChoices>
        <BalanceSheetPage />
      </StatementBranchChoices>
    ),
    ledger.client,
  );
  const branch = () =>
    screen.queryByRole("button", { name: "Toggle children of Assets:Bank" });
  await user.click(
    await screen.findByRole("button", {
      name: "Toggle children of Assets:Bank",
    }),
  );
  expect(branch()).toHaveAttribute("aria-expanded", "false");

  ledger.hold();
  await choose(user, intervalSelect, en["component.intervalSelect.quarterly"]);
  expect(branch()).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: en["reports.export.action"] }),
  ).not.toBeInTheDocument();
  await ledger.release();
  await waitFor(() =>
    expect(branch()).toHaveAttribute("aria-expanded", "false"),
  );

  const reads = ledger.reads.length;
  await choose(user, intervalSelect, en["userSettings.monthly"]);
  expect(ledger.reads).toHaveLength(reads);
  expect(branch()).toHaveAttribute("aria-expanded", "false");
});

describe.each<[string, ComponentType, string, string]>([
  ["Balance Sheet", BalanceSheetPage, "GetLedgerBalanceSheet", "Balance Sheet"],
  [
    "Income Statement",
    IncomeStatementPage,
    "GetLedgerIncomeStatement",
    "Income Statement",
  ],
  ["Cash Flow", CashFlowPage, "GetLedgerCashFlow", "Cash Flow"],
])("%s across a read it has to wait for", (_name, Page, target, title) => {
  it("keeps focus on the interval select and an opened Period data table open, with the new rows", async () => {
    const user = userEvent.setup();
    const ledger = ledgerClient(target);
    renderPage(Page, ledger.client);
    await user.click(await screen.findByText(PERIOD_DATA));
    expect(periodData()).toHaveAttribute("open");
    expect(periodRows()).toBe(3);

    ledger.hold();
    await choose(
      user,
      intervalSelect,
      en["component.intervalSelect.quarterly"],
    );

    // Pending: the select the reader used is still there, still focused,
    // and nothing from the monthly figures or their export shows.
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(intervalSelect()).toHaveFocus();
    expect(pageHeading()).toHaveTextContent(title);
    expect(screen.queryByText(PERIOD_DATA)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: en["reports.export.action"] }),
    ).not.toBeInTheDocument();

    await ledger.release();
    await waitFor(() => expect(periodRows()).toBe(1));
    expect(periodData()).toHaveAttribute("open");
    expect(intervalSelect()).toHaveFocus();
    expect(intervalSelect()).toHaveTextContent(
      en["component.intervalSelect.quarterly"],
    );
    expect(
      screen.getByRole("button", { name: en["reports.export.action"] }),
    ).toBeInTheDocument();
  });

  it("keeps focus on the conversion select, and a closed Period data table closed", async () => {
    const user = userEvent.setup();
    const ledger = ledgerClient(target);
    renderPage(Page, ledger.client);
    const summary = await screen.findByText(PERIOD_DATA);
    await user.click(summary);
    await user.click(summary);
    expect(periodData()).not.toHaveAttribute("open");

    ledger.hold();
    await choose(
      user,
      conversionSelect,
      en["component.conversionSelect.atMarketValue"],
    );
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(conversionSelect()).toHaveFocus();

    await ledger.release();
    await screen.findByText(PERIOD_DATA);
    expect(periodData()).not.toHaveAttribute("open");
    expect(conversionSelect()).toHaveFocus();
    expect(ledger.reads.at(-1)).toMatchObject({ conversion: "at_value" });
  });

  it("keeps focus and the table through a read the tab already holds (control)", async () => {
    const user = userEvent.setup();
    const ledger = ledgerClient(target);
    renderPage(Page, ledger.client);
    await user.click(await screen.findByText(PERIOD_DATA));
    await choose(
      user,
      intervalSelect,
      en["component.intervalSelect.quarterly"],
    );
    await waitFor(() => expect(periodRows()).toBe(1));

    // Monthly is cached: no read, no pending state.
    const reads = ledger.reads.length;
    await choose(user, intervalSelect, en["userSettings.monthly"]);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(periodRows()).toBe(3);
    expect(periodData()).toHaveAttribute("open");
    expect(intervalSelect()).toHaveFocus();
    expect(ledger.reads).toHaveLength(reads);
  });

  it("keeps its h1 and toolbar above a failed read", async () => {
    const ledger = ledgerClient(target);
    ledger.control.failing = true;
    renderPage(Page, ledger.client);

    expect(await screen.findByRole("alert")).toBeVisible();
    expect(pageHeading()).toHaveTextContent(title);
    expect(intervalSelect()).toBeEnabled();
    expect(conversionSelect()).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: en["reports.export.action"] }),
    ).not.toBeInTheDocument();
  });
});

describe("Trial Balance across a read it has to wait for", () => {
  it("keeps focus on the conversion select", async () => {
    const user = userEvent.setup();
    const ledger = ledgerClient("GetLedgerTrialBalance");
    renderPage(TrialBalancePage, ledger.client);
    const overview = en["page.trialBalance.overviewDescription"];
    await screen.findByText(overview);

    ledger.hold();
    await choose(
      user,
      conversionSelect,
      en["component.conversionSelect.atMarketValue"],
    );
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(conversionSelect()).toHaveFocus();
    expect(screen.queryByText(overview)).not.toBeInTheDocument();

    await ledger.release();
    await screen.findByText(overview);
    expect(conversionSelect()).toHaveFocus();
  });

  it("keeps its h1 and toolbar above a failed read", async () => {
    const ledger = ledgerClient("GetLedgerTrialBalance");
    ledger.control.failing = true;
    renderPage(TrialBalancePage, ledger.client);

    expect(await screen.findByRole("alert")).toBeVisible();
    expect(pageHeading()).toHaveTextContent("Trial Balance");
    expect(conversionSelect()).toBeEnabled();
  });
});

describe("Balance Sheet refused for too many intervals", () => {
  it("takes the longer interval from the toolbar's own select, which keeps focus", async () => {
    search.current = { interval: "daily" };
    const user = userEvent.setup();
    const ledger = ledgerClient("GetLedgerBalanceSheet", ["daily"]);
    renderPage(BalanceSheetPage, ledger.client);
    await screen.findByText(en["common.errors.tooManyIntervals"]);
    // One select, not a second one inside the error.
    expect(
      screen.getAllByRole("combobox", {
        name: en["component.intervalSelect.placeholder"],
      }),
    ).toHaveLength(1);

    await choose(user, intervalSelect, en["userSettings.monthly"]);
    await screen.findByText(PERIOD_DATA);
    expect(intervalSelect()).toHaveFocus();
    expect(pageHeading()).toHaveTextContent("Balance Sheet");
    expect(ledger.reads.map((read) => read.interval)).toEqual([
      "daily",
      "monthly",
    ]);
  });
});

describe("Account page across a read it has to wait for", () => {
  it("keeps an opened Period data table open, with the new rows", async () => {
    const user = userEvent.setup();
    const ledger = ledgerClient("GetLedgerAccountReport");
    renderPage(AccountPage, ledger.client);
    await user.click(await screen.findByText(PERIOD_DATA));
    expect(periodRows()).toBe(3);

    ledger.hold();
    await choose(
      user,
      intervalSelect,
      en["component.intervalSelect.quarterly"],
    );
    expect(screen.queryByText(PERIOD_DATA)).not.toBeInTheDocument();
    expect(intervalSelect()).toHaveFocus();

    await ledger.release();
    await waitFor(() => expect(periodRows()).toBe(1));
    expect(periodData()).toHaveAttribute("open");
    expect(intervalSelect()).toHaveFocus();
  });

  it("keeps the account as its h1 above a failed read", async () => {
    const ledger = ledgerClient("GetLedgerAccountReport");
    ledger.control.failing = true;
    renderPage(AccountPage, ledger.client);

    await screen.findAllByText(en["common.errors.badUserInput"]);
    expect(pageHeading()).toHaveTextContent("Assets:Bank:Checking");
  });
});

import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
  type Operation,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FieldNode, OperationDefinitionNode } from "graphql";
import { beforeEach, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en";
import LedgerOverviewPage from "../index";

const filters = vi.hoisted(() => ({ time: "2016", clear: vi.fn() }));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
  useHydrated: () => true,
  useSearch: () => ({}),
  useNavigate: () => vi.fn(),
  useParams: () => ({ ledgerOwner: "demo", ledgerName: "books" }),
  useLoaderData: () => ({}),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: filters.time },
    setSearchParams: filters.clear,
  }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    primaryCurrency: "USD",
    ledgerName: "Demo books",
    ledgerData: {
      private: true,
      options: { nameIncome: "Income", nameExpenses: "Expenses" },
      favaOptions: {},
      bcioOptions: { transactionFile: null, defaultFile: "main.bean" },
    },
  }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ isAdmin: true, canWrite: true }),
}));
vi.mock("@/common/hooks/use-ledger-readme", () => ({
  useLedgerReadme: () => ({ content: null, loading: false, missing: true }),
}));
vi.mock("@/features/ai-agent/components/quick-ask-input", () => ({
  QuickAskInput: () => null,
}));
vi.mock("../hooks/use-account-meta", () => ({
  useAccountMeta: () => ({ accountMeta: undefined, pending: false }),
}));
vi.mock("../components/month-hero-chart", () => ({
  MonthHeroChart: () => null,
}));

const FLOW = "GetLedgerOverview";
const VALUATION = "GetLedgerOverviewValuation";
const balance = { date: "2016-12-31", balance: { USD: "1200" } };

function successfulRead(operation: Operation) {
  if (operation.operationName === FLOW) {
    return {
      getLedgerOverview: {
        netWorthData: [balance],
        assetsData: [balance],
        assetsHierarchyData: null,
        liabilitiesData: [],
        liabilitiesHierarchyData: null,
        incomeIntervalData: [{ ...balance, accountBalances: {} }],
        incomeHierarchyData: null,
        incomeData: [],
        expensesIntervalData: [],
        expensesHierarchyData: null,
        expensesData: [],
      },
    };
  }
  if (operation.operationName === VALUATION) {
    return {
      market: {
        netWorthData: [balance],
        assetsHierarchyData: null,
        liabilitiesHierarchyData: null,
      },
      held: { netWorthData: [] },
      getLedgerCommodities: [],
      getLedgerManagedPrices: [],
    };
  }
  if (operation.operationName === "GetLedgerJournal") {
    return { getLedgerJournal: { data: [], total: 0, is_empty: true } };
  }
  const definition = operation.query.definitions.find(
    (item): item is OperationDefinitionNode =>
      item.kind === "OperationDefinition",
  )!;
  return Object.fromEntries(
    definition.selectionSet.selections.map((item) => {
      const field = item as FieldNode;
      return [(field.alias ?? field.name).value, null];
    }),
  );
}

function renderOverview(refused = false) {
  const reads: Array<{
    name: string;
    variables: Operation["variables"];
    settle: (ok: boolean) => void;
  }> = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          const settle = (ok: boolean) => {
            if (!ok) return observer.error(new TypeError("Failed to fetch"));
            observer.next({ data: successfulRead(operation) });
            observer.complete();
          };
          const name = operation.operationName ?? "";
          const primary =
            (name === FLOW || name === VALUATION) &&
            operation.variables.time === filters.time;
          if (!primary) return settle(true);
          const first = !reads.some((read) => read.name === name);
          reads.push({ name, variables: operation.variables, settle });
          if (refused) {
            observer.next({
              errors: [
                {
                  message: "Failed to parse date: 2016-13",
                  extensions: { code: "BAD_USER_INPUT" },
                },
              ],
            });
            observer.complete();
          } else if (first) {
            settle(name !== FLOW);
          }
        }),
    ),
  });
  render(
    <ApolloProvider client={client}>
      <LedgerOverviewPage />
    </ApolloProvider>,
  );
  return { reads, user: userEvent.setup() };
}

beforeEach(() => {
  filters.time = "2016";
  filters.clear.mockReset();
});

it("keeps the writer controls and retries the same two reads once until both settle", async () => {
  const { reads, user } = renderOverview();
  const retry = await screen.findByRole("button", { name: "Try Again" });
  const heading = screen.getByRole("heading", { level: 1, name: "Demo books" });
  const month = screen.getByRole("group", { name: "Month shown" });
  expect(screen.getByRole("button", { name: "Customize" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Import" })).toBeVisible();
  expect(screen.getByText(en["common.errors.network"])).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: /Financial position/ }),
  ).toBeNull();
  expect(reads).toHaveLength(2);

  retry.focus();
  await user.keyboard("{Enter}{Enter}");
  await waitFor(() => expect(reads).toHaveLength(4));
  const firstRetry = reads.slice(2);
  for (const read of firstRetry) {
    expect(read.variables).toEqual(
      reads.find(({ name }) => name === read.name)?.variables,
    );
  }
  expect(retry).toBeDisabled();
  expect(screen.getByRole("group", { name: "Month shown" })).toBe(month);
  expect(screen.getByText(en["common.errors.network"])).toBeVisible();
  await act(async () =>
    firstRetry.find(({ name }) => name === FLOW)?.settle(false),
  );
  expect(retry).toBeDisabled();
  await act(async () =>
    firstRetry.find(({ name }) => name === VALUATION)?.settle(true),
  );
  await waitFor(() => expect(retry).toBeEnabled());
  expect(retry).toHaveFocus();

  await user.keyboard("{Enter}");
  await waitFor(() => expect(reads).toHaveLength(6));
  await act(async () => reads.slice(4).forEach(({ settle }) => settle(true)));
  expect(
    await screen.findByRole("heading", { name: /Financial position/ }),
  ).toBeVisible();
  expect(screen.getByRole("heading", { level: 1, name: "Demo books" })).toBe(
    heading,
  );
  expect(screen.getByRole("group", { name: "Month shown" })).toBe(month);
  expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
});

it("keeps the heading and offers to clear a refused Time filter", async () => {
  filters.time = "2016-13";
  const { user, reads } = renderOverview(true);
  const clear = await screen.findByRole("button", { name: "Clear all" });
  expect(
    screen.getByRole("heading", { level: 1, name: "Demo books" }),
  ).toBeVisible();
  expect(screen.getByText(en["common.errors.invalidTimeFilter"])).toBeVisible();
  expect(screen.queryByText(/please try again later/i)).toBeNull();
  expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
  await user.click(clear);
  expect(filters.clear).toHaveBeenCalledWith({
    time: "",
    account: "",
    filter: "",
  });
  expect(reads).toHaveLength(2);
});

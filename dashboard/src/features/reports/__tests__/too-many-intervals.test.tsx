import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
  type Operation,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FieldNode, OperationDefinitionNode } from "graphql";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en";
import AccountPage from "@/features/reports/account";
import BalanceSheetPage from "@/features/reports/balance-sheet";
import CashFlowPage from "@/features/reports/cash-flow";
import IncomeStatementPage from "@/features/reports/income-statement";

/**
 * w31-routine/394. Since w31-routine/392 the ledger refuses a report whose interval splits
 * its span into more than 3,660 intervals, as BAD_USER_INPUT. A ledger with
 * over ten years of history read at Daily with no Time filter meets it. The
 * pages said only "Some of the information provided is invalid" and offered
 * a Try Again that sent the same read to be refused again. Each page now
 * names the cause and the way out, offers no retry, and keeps the interval
 * selector in reach so the reader can pick a longer one.
 */

const search = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));

vi.mock("@tanstack/react-router", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useHydrated: () => true,
    useParams: () => ({
      ledgerOwner: "demo",
      ledgerName: "books",
      accountName: "Assets:Cash",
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
        search.listeners.forEach((listener) => listener());
      },
    useRouter: () => ({}),
    useBlocker: () => ({ status: "idle", reset: vi.fn(), proceed: vi.fn() }),
    ClientOnly: ({ children }: { children: ReactNode }) => <>{children}</>,
    Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
  };
});
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerName: "Demo Books",
    primaryCurrency: "USD",
    ledgerData: { options: { title: "" }, favaOptions: {} },
  }),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  // No Time filter: the whole history, as the reader in the report met it.
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: "" },
  }),
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));
vi.mock("@/features/reports/balance-sheet/line-chart", () => ({
  LineChart: () => null,
}));
vi.mock("@/features/reports/income-statement/date-balance-chart", () => ({
  DateBalanceChart: () => null,
}));

/** The ledger's own words, as backend-v2 relays them (w31-routine/392). */
const REFUSAL =
  'Too many intervals: "day" splits 2010-01-01 through 2026-12-05 into 6,183 intervals, and a report holds at most 3,660 (ten years of days). Pass a coarser interval or a shorter time.';

const MESSAGE = en["common.errors.tooManyIntervals"];

/** The smallest real answer of each read these pages need present. */
const EMPTY: Record<string, Record<string, unknown>> = {
  GetLedgerAccountReport: {
    getLedgerAccountReport: {
      linechartData: [],
      intervalTotalsData: [],
      accountBalanceData: [],
    },
  },
  GetLedgerAccountJournal: {
    getLedgerAccountJournal: {
      with_children: false,
      total: 0,
      items: [],
      account: "Assets:Cash",
    },
  },
  GetLedgerCashFlow: {
    incomeIntervals: [],
    expenseIntervals: [],
    assetIntervals: [],
    liabilityIntervals: [],
    equityIntervals: [],
    getLedgerBalanceSheet: {
      assetsHierarchyData: {
        __typename: "SerializableTreeNode",
        account: "Assets",
        balance: {},
        balanceChildren: {},
        children: [],
        hasTxns: false,
        cost: null,
        costChildren: null,
      },
    },
    getLedgerAccountDirectives: [],
  },
};

function emptyAnswer(operation: Operation) {
  const known = EMPTY[operation.operationName ?? ""];
  if (known) return known;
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

/**
 * Answers every read empty, except that the `target` report is refused at
 * the intervals in `refused`, as the ledger refuses a span past its limit.
 */
function ledgerClient(target: string, refused: readonly string[]) {
  const intervals: unknown[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          if (operation.operationName === target) {
            intervals.push(operation.variables.interval);
            if (refused.includes(operation.variables.interval as string)) {
              observer.next({
                data: null,
                errors: [
                  {
                    message: REFUSAL,
                    extensions: { code: "BAD_USER_INPUT" },
                  },
                ],
              });
              observer.complete();
              return;
            }
          }
          observer.next({ data: emptyAnswer(operation) });
          observer.complete();
        }),
    ),
  });
  return { client, intervals };
}

function renderPage(Page: ComponentType, client: ApolloClient) {
  render(
    <ApolloProvider client={client}>
      <Page />
    </ApolloProvider>,
  );
}

const intervalSelect = () =>
  screen.getByRole("combobox", {
    name: en["component.intervalSelect.placeholder"],
  });

beforeEach(() => {
  // The reader chose Daily on a ledger with over ten years of history.
  search.current = { interval: "daily" };
  search.listeners.clear();
});

describe.each<[string, ComponentType, string, string]>([
  [
    "Balance Sheet",
    BalanceSheetPage,
    "GetLedgerBalanceSheet",
    en["page.balanceSheet.noData"],
  ],
  [
    "Income Statement",
    IncomeStatementPage,
    "GetLedgerIncomeStatement",
    en["page.incomeStatement.noData"],
  ],
  ["Cash Flow", CashFlowPage, "GetLedgerCashFlow", en["page.cashFlow.noData"]],
  [
    "Account",
    AccountPage,
    "GetLedgerAccountReport",
    en["page.accountReport.noJournalEntries"],
  ],
])("%s refused for too many intervals", (_name, Page, target, rendered) => {
  it("names the cause and the way out, with no Try Again", async () => {
    const { client, intervals } = ledgerClient(target, ["daily"]);
    renderPage(Page, client);

    expect((await screen.findAllByText(MESSAGE))[0]).toBeVisible();
    // Neither the generic words nor the server's own text.
    expect(
      screen.queryByText(en["common.errors.badUserInput"]),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Too many intervals/)).not.toBeInTheDocument();
    // Sending the same read again would be refused the same way.
    expect(
      screen.queryByRole("button", { name: en["common.tryAgain"] }),
    ).not.toBeInTheDocument();
    expect(intervals).toEqual(["daily"]);
    // The selector the message points to is right there, still on Daily.
    expect(intervalSelect()).toHaveTextContent(
      en["component.intervalSelect.daily"],
    );
  });

  it("reads the report again at the longer interval the reader picks", async () => {
    const user = userEvent.setup();
    const { client, intervals } = ledgerClient(target, ["daily"]);
    renderPage(Page, client);
    await screen.findAllByText(MESSAGE);

    act(() => intervalSelect().focus());
    await user.keyboard("{Enter}");
    act(() =>
      screen.getByRole("option", { name: en["userSettings.monthly"] }).focus(),
    );
    await user.keyboard("{Enter}");

    expect(await screen.findByText(rendered)).toBeVisible();
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
    expect(intervals).toEqual(["daily", "monthly"]);
  });

  it("renders a daily report under the limit as before", async () => {
    const { client, intervals } = ledgerClient(target, []);
    renderPage(Page, client);

    expect(await screen.findByText(rendered)).toBeVisible();
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
    expect(intervals).toEqual(["daily"]);
  });
});

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore } from "react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  retainSearchParams,
  RouterProvider,
} from "@tanstack/react-router";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { useQuery } from "@apollo/client/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversionOption } from "@/common/types/chart";
import {
  LedgerSearchParamsProvider,
  useLedgerSearchParams,
} from "@/common/providers/ledger-search-params-provider";
import { ledgerFilterSearchSchema } from "@/common/lib/ledger-search-params/schema";
import {
  setCookie,
  removeCookie,
} from "@/common/hooks/use-cookie-storage-state/cookie";
import { createLocalization } from "@/i18n/init";
import en from "@/i18n/locales/en";
import de from "@/i18n/locales/de";
import { LocalizationProvider } from "@/i18n/provider";
import {
  GetLedgerCashFlowDocument,
  GetLedgerJournalDocument,
} from "@/graphql/definitions";
import { reportConversionCookieKey } from "../../lib/report-conversion";
import {
  cashTransferPayload,
  convertedSalePayload,
} from "../lib/__tests__/fixtures/converted-sale";
import {
  BUY_EUROS,
  DINNER,
  pricedPeriodPayload,
} from "../lib/__tests__/fixtures/priced-exchange";
import { viewSearchSchema } from "../search";
import LedgerCashFlowPage from "../index";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));
vi.mock("@/common/hooks/use-account-report-eligibility", () => ({
  useAccountReportEligibility: () => () => false,
}));
const cookies = vi.hoisted(() => new Map<string, string>());
// TanStack's isomorphic cookie adapter is compiled for the browser in Vite;
// use memory storage here while retaining the real report-conversion hook.
vi.mock("@/common/hooks/use-cookie-storage-state/cookie", () => ({
  getCookie: (key: string) => cookies.get(key),
  setCookie: (key: string, value: string) => cookies.set(key, value),
  removeCookie: (key: string) => cookies.delete(key),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerOwner: "open_ledger",
    ledgerName: "stock-example",
    primaryCurrency: "USD",
    ledgerData: {
      options: { title: "Stock example", renderCommas: true },
      favaOptions: { fiscalYearEnd: { month: 12, day: 31 } },
    },
  }),
}));
// Keep the page, statement tables, export menu/print portal, and selectors real.
vi.mock("../cash-flow-charts", () => ({
  NetCashFlowChart: () => <div role="img" aria-label="Cash flow chart" />,
  ActivityBreakdownChart: () => <div role="img" aria-label="Activity chart" />,
}));

const cookieKey = reportConversionCookieKey("open_ledger/stock-example");
const journalQuery = vi.fn();
const journalClient = { query: journalQuery };
const refetchJournal = vi.fn();
let pending = false;
let queryError: CombinedGraphQLErrors | undefined;
let noData = false;
const queryListeners = new Set<() => void>();
let queryRevision = 0;

const paid = {
  ...DINNER,
  postings: [
    {
      ...DINNER.postings[0],
      units: { number: "5.00", currency: "EUR" },
      price: { number: "1.10", currency: "USD" },
    },
    { ...DINNER.postings[1], units: { number: "-5.50", currency: "USD" } },
  ],
};
const pricedRows = Array.from({ length: 1097 }, (_, index) => ({
  ...paid,
  entry_hash: `payment-${index}`,
  // A priced posting with a cost matches the journal filter but isn't reweighed.
  postings:
    index < 2
      ? [{ ...paid.postings[0], cost: { number: "1.00", currency: "USD" } }]
      : paid.postings,
}));
const annualJournal = { data: pricedRows.slice(0, 1000), total: 1097 };
const remainingJournal = { data: pricedRows.slice(1000), total: 1097 };
const annualCashFlow = {
  ...pricedPeriodPayload("2025-06"),
  expenseIntervals: [
    {
      date: "2025-12-31",
      balance: {},
      accountBalances: { "Expenses:Travel": { EUR: "5475.00" } },
    },
  ],
  assetIntervals: [
    {
      date: "2025-12-31",
      balance: {},
      accountBalances: { "Assets:Checking": { USD: "-6022.50" } },
    },
  ],
  equityIntervals: [
    {
      date: "2025-12-31",
      balance: {},
      accountBalances: {
        "Equity:Conversions:Current": { USD: "6022.50", EUR: "-5475.00" },
      },
    },
  ],
};

beforeEach(() => {
  cookies.clear();
  removeCookie(cookieKey, { path: "/" });
  pending = false;
  queryError = undefined;
  noData = false;
  journalQuery.mockReset();
  journalQuery.mockResolvedValue({
    data: { getLedgerJournal: remainingJournal },
  });
  refetchJournal.mockReset();
  refetchJournal.mockResolvedValue({
    data: { getLedgerJournal: annualJournal },
  });
  vi.mocked(useQuery).mockImplementation(
    function useFixtureQuery(_document, options) {
      useSyncExternalStore(
        (onChange) => {
          queryListeners.add(onChange);
          return () => queryListeners.delete(onChange);
        },
        () => queryRevision,
      );
      if (_document === GetLedgerJournalDocument) {
        // The period's priced transactions, read at cost only (w5/1521).
        const { time } = (options?.variables as { query: { time: string } })
          .query;
        const items =
          time === "2025-06" ? [DINNER] : time === "2025-03" ? [BUY_EUROS] : [];
        return {
          client: journalClient,
          refetch: refetchJournal,
          data: options?.skip
            ? undefined
            : {
                getLedgerJournal:
                  time === "2025"
                    ? annualJournal
                    : { data: items, total: items.length },
              },
          loading: pending && !options?.skip,
          error: queryError,
        } as never;
      }
      const variables = options?.variables as {
        conversion: ConversionOption;
        time: string;
      };
      const payload =
        variables.time === "2024-01-08"
          ? cashTransferPayload()
          : variables.time === "2025"
            ? annualCashFlow
            : variables.time === "2025-06" || variables.time === "2025-03"
              ? pricedPeriodPayload(variables.time)
              : convertedSalePayload(variables.conversion);
      return {
        data: queryError
          ? undefined
          : noData
            ? {
                ...payload,
                incomeIntervals: [],
                expenseIntervals: [],
                assetIntervals: [],
                liabilityIntervals: [],
                equityIntervals: [],
                getLedgerBalanceSheet: {
                  assetsHierarchyData: {
                    ...payload.getLedgerBalanceSheet.assetsHierarchyData,
                    balance: {},
                    balanceChildren: {},
                    children: [],
                  },
                  liabilitiesHierarchyData:
                    payload.getLedgerBalanceSheet.liabilitiesHierarchyData,
                  equityHierarchyData:
                    payload.getLedgerBalanceSheet.equityHierarchyData,
                },
              }
            : payload,
        previousData: convertedSalePayload("at_cost"),
        loading: pending,
        error: queryError,
      } as never;
    },
  );
});

function FilterControl() {
  const { searchParams, setSearchParams } = useLedgerSearchParams();
  return (
    <button
      onClick={() => setSearchParams({ ...searchParams, time: "2024-01-08" })}
    >
      January cash transfer
    </button>
  );
}

async function mount(
  conversion: ConversionOption = "at_cost",
  time = "2026-05-12",
) {
  setCookie(cookieKey, conversion, { path: "/" });
  const localization = createLocalization();
  const rootRoute = createRootRoute({ component: Outlet });
  const ledgerRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/ledger/$ledgerOwner/$ledgerName",
    validateSearch: (search) => ledgerFilterSearchSchema.parse(search),
    search: {
      middlewares: [retainSearchParams(["account", "filter", "time"])],
    },
    component: () => (
      <LedgerSearchParamsProvider>
        <FilterControl />
        <Outlet />
      </LedgerSearchParamsProvider>
    ),
  });
  const pageRoute = createRoute({
    getParentRoute: () => ledgerRoute,
    path: "/cash-flow",
    validateSearch: (search) => viewSearchSchema.parse(search),
    component: LedgerCashFlowPage,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([ledgerRoute.addChildren([pageRoute])]),
    history: createMemoryHistory({
      initialEntries: [
        `/ledger/open_ledger/stock-example/cash-flow?time=${time}`,
      ],
    }),
  });
  await router.load();
  const view = render(
    <LocalizationProvider localization={localization}>
      <RouterProvider router={router} />
    </LocalizationProvider>,
  );
  return { ...view, localization, router };
}

/** The variables of the page's latest Cash Flow read. */
const lastCashFlowRead = () =>
  vi
    .mocked(useQuery)
    .mock.calls.findLast(
      ([document]) => document === GetLedgerCashFlowDocument,
    )?.[1]?.variables;

function expectWithheld(locale: Record<string, string> = en) {
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  expect(screen.queryByRole("img", { name: /chart/i })).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: locale["reports.export.action"] }),
  ).not.toBeInTheDocument();
  expect(screen.queryByTestId("printable-statement")).not.toBeInTheDocument();
}

async function expectValidSale() {
  const table = await screen.findByRole("table", {
    name: en["page.cashFlow.netChangeInCash"],
  });
  expect(within(table).getByRole("row", { name: /27,390\.3/ })).toBeVisible();
  expect(within(table).getByRole("row", { name: /905\.05/ })).toBeVisible();
  expect(within(table).getByRole("row", { name: /28,295\.35/ })).toBeVisible();
  expect(
    screen.getByRole("button", { name: en["reports.export.action"] }),
  ).toBeEnabled();
  expect(screen.getByTestId("printable-statement")).toBeInTheDocument();
}

async function selectConversion(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
) {
  act(() =>
    screen
      .getByRole("combobox", {
        name: en["component.conversionSelect.placeholder"],
      })
      .focus(),
  );
  await user.keyboard("{Enter}");
  act(() => screen.getByRole("option", { name: label }).focus());
  await user.keyboard("{Enter}");
}

describe("Cash Flow rejects unsupported reconciliation before rendering or export", () => {
  it.each(["at_value", "units"] as const)(
    "withholds the actual %s sale's misleading statement and keeps conversion available",
    async (conversion) => {
      await mount(conversion);
      expect(
        await screen.findByRole("heading", {
          name: en["page.cashFlow.reconciliationTitle"],
        }),
      ).toBeVisible();
      expect(screen.getByRole("alert")).toHaveTextContent(
        en["page.cashFlow.reconciliationDescription"].replace(
          "{atCost}",
          en["component.conversionSelect.atCost"],
        ),
      );
      expect(
        screen.getByRole("combobox", {
          name: en["component.conversionSelect.placeholder"],
        }),
      ).toBeEnabled();
      expect(
        screen.getByRole("combobox", {
          name: en["component.intervalSelect.placeholder"],
        }),
      ).toBeEnabled();
      expectWithheld();
    },
  );

  it("recovers the independently reconciled sale and export when the reader selects At Cost", async () => {
    const { router } = await mount("at_value");
    const user = userEvent.setup();
    await screen.findByRole("alert");
    await selectConversion(user, en["component.conversionSelect.atCost"]);
    await expectValidSale();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(router.state.location.search.time).toBe("2026-05-12");
    expect(lastCashFlowRead()).toMatchObject({
      conversion: "at_cost",
      time: "2026-05-12",
    });
  });

  it("keeps settled amounts and export withheld while the replacement conversion read is pending", async () => {
    await mount();
    await expectValidSale();
    const user = userEvent.setup();
    pending = true;
    await selectConversion(
      user,
      en["component.conversionSelect.atMarketValue"],
    );
    expect(await screen.findByRole("status")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expectWithheld();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    act(() => {
      pending = false;
      queryRevision += 1;
      queryListeners.forEach((listener) => listener());
    });
    await screen.findByRole("alert");
    expectWithheld();
  });

  it.each(["at_cost", "at_value", "units"] as const)(
    "renders the actual cash-only transfer and enables export under %s",
    async (conversion) => {
      await mount(conversion, "2024-01-08");
      const table = await screen.findByRole("table", {
        name: en["page.cashFlow.netChangeInCash"],
      });
      expect(
        within(table).getAllByRole("row", { name: /60,000/ }),
      ).toHaveLength(2);
      expect(
        screen.getByRole("button", { name: en["reports.export.action"] }),
      ).toBeEnabled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("recovers under the same basis when the shared time filter changes to a reconciling period", async () => {
    const { router } = await mount("units");
    await screen.findByRole("alert");
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "January cash transfer" }),
    );
    await screen.findByRole("table", {
      name: en["page.cashFlow.netChangeInCash"],
    });
    expect(
      screen.getByRole("button", { name: en["reports.export.action"] }),
    ).toBeEnabled();
    expect(router.state.location.search.time).toBe("2024-01-08");
    expect(lastCashFlowRead()).toMatchObject({
      conversion: "units",
      time: "2024-01-08",
    });
  });

  it("localizes the unsupported state and the suggested conversion name during a live language change", async () => {
    const { localization } = await mount("units");
    await screen.findByRole("alert");
    await act(async () => {
      await localization.changeLanguage("de");
    });
    expect(
      screen.getByRole("heading", {
        name: de["page.cashFlow.reconciliationTitle"],
      }),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      de["page.cashFlow.reconciliationDescription"].replace(
        "{atCost}",
        de["component.conversionSelect.atCost"],
      ),
    );
    expect(
      screen.getByRole("combobox", {
        name: de["component.conversionSelect.placeholder"],
      }),
    ).toBeEnabled();
    expectWithheld(de);
  });

  it.each(["empty", "query error"] as const)(
    "retains the filtered %s state and withholds export",
    async (state) => {
      noData = state === "empty";
      if (state === "query error")
        queryError = new CombinedGraphQLErrors({
          errors: [
            { message: "bad filter", extensions: { code: "BAD_USER_INPUT" } },
          ],
        });
      await mount();
      await screen.findByText(
        state === "empty"
          ? en["page.cashFlow.noDataMatchFilters"]
          : en["common.errors.badUserInput"],
      );
      expectWithheld();
      expect(
        screen.queryByText(en["page.cashFlow.reconciliationTitle"]),
      ).not.toBeInTheDocument();
    },
  );

  it("reads a purchase priced in another currency at the cash it moved, as bea does (w5/1521)", async () => {
    await mount("at_cost", "2025-06");
    // The printed statement's detail, as the export writes it.
    const printed = await screen.findByTestId("printable-statement");
    expect(
      within(printed).getByRole("row", { name: /Expenses:Travel/ }),
    ).toHaveTextContent(/^Expenses:TravelUSD\(56\.00\)$/);
    expect(printed).not.toHaveTextContent("Rounding Residual");
    expect(
      screen.queryByText(en["page.cashFlow.netChangeWithRoundingDescription"]),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: en["reports.export.action"] }),
    ).toBeEnabled();
    expect(journalQuery).not.toHaveBeenCalled();
  });

  it("waits for later priced pages and reconciles all 1,095 purchases", async () => {
    let finish!: () => void;
    journalQuery.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ data: { getLedgerJournal: remainingJournal } });
        }),
    );
    await mount("at_cost", "2025");

    expect(journalQuery).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        query: GetLedgerJournalDocument,
        variables: expect.objectContaining({
          query: expect.objectContaining({
            time: "2025",
            limit: 1000,
            offset: 1000,
          }),
        }),
      }),
    );
    expectWithheld();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => finish());
    const printed = await screen.findByTestId("printable-statement");
    expect(
      within(printed).getByRole("row", { name: /Expenses:Travel/ }),
    ).toHaveTextContent(/^Expenses:TravelUSD\(6,022\.50\)$/);
    expect(
      screen.getByRole("button", { name: en["reports.export.action"] }),
    ).toBeEnabled();
  });

  it("offers a read retry when a continuation fails", async () => {
    journalQuery.mockRejectedValueOnce(new Error("later page failed"));
    await mount("at_cost", "2025");
    const retry = await screen.findByRole("button", { name: /try again/i });
    expect(
      screen.queryByText(en["page.cashFlow.reconciliationTitle"]),
    ).not.toBeInTheDocument();
    expectWithheld();

    await userEvent.click(retry);
    await screen.findByTestId("printable-statement");
    expect(journalQuery).toHaveBeenCalledTimes(2);
  });

  it("keeps the reconciled statement together during a same-period refresh", async () => {
    await mount("at_cost", "2025");
    const printed = await screen.findByTestId("printable-statement");
    let finish!: () => void;
    journalQuery.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ data: { getLedgerJournal: remainingJournal } });
        }),
    );
    for (const loading of [true, false]) {
      await act(async () => {
        pending = loading;
        queryRevision += 1;
        queryListeners.forEach((listener) => listener());
      });
      expect(printed).toBeInTheDocument();
      expect(printed).toHaveTextContent("(6,022.50)");
    }
    await waitFor(() => expect(journalQuery).toHaveBeenCalledTimes(2));
    expect(journalQuery.mock.lastCall?.[0].fetchPolicy).toBe("network-only");
    await act(async () => finish());
    expect(printed).toBeInTheDocument();
  });

  it("names a priced exchange of cash instead of calling it rounding (w5/1521)", async () => {
    await mount("at_cost", "2025-03");
    expect(
      await screen.findByRole("heading", {
        name: en["page.cashFlow.reconciliationTitle"],
      }),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      en["page.cashFlow.pricedExchangeDescription"].replace(
        "{exchanges}",
        "2025-03-10 (buy euros)",
      ),
    );
    expectWithheld();
  });

  it("makes no priced read under a conversion that values every amount itself", async () => {
    await mount("at_value", "2025-03");
    await screen.findByRole("alert");
    const journalReads = vi
      .mocked(useQuery)
      .mock.calls.filter(([document]) => document === GetLedgerJournalDocument);
    expect(journalReads.at(-1)?.[1]?.skip).toBe(true);
    expect(screen.getByRole("alert")).toHaveTextContent(
      en["page.cashFlow.reconciliationDescription"].replace(
        "{atCost}",
        en["component.conversionSelect.atCost"],
      ),
    );
  });
});

import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useQuery } from "@apollo/client/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import LedgerCashFlowPage from "../index";
import type { CashFlowContent } from "../cash-flow-content";

const { captureProps } = vi.hoisted(() => ({ captureProps: vi.fn() }));
const filters = vi.hoisted(() => ({
  searchParams: { account: "", filter: "", time: "" },
  setSearchParams: vi.fn(),
}));

vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));

const routerSearch = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));

vi.mock("@tanstack/react-router", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useParams: () => ({ ledgerOwner: "demo", ledgerName: "books" }),
    // The selected view lives in the URL now, so the router mock has to hold
    // it the way the URL does — and notify readers, so a selection re-renders
    // the page exactly as a real navigation would.
    useSearch: () =>
      useSyncExternalStore(
        (onChange: () => void) => {
          routerSearch.listeners.add(onChange);
          return () => routerSearch.listeners.delete(onChange);
        },
        () => routerSearch.current,
      ),
    useNavigate: () => (options: { search?: (previous: object) => object }) => {
      routerSearch.current = {
        ...routerSearch.current,
        ...(options.search?.(routerSearch.current) ?? {}),
      };
      routerSearch.listeners.forEach((listener) => listener());
    },
  };
});

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerName: "Demo Books",
    primaryCurrency: "USD",
    ledgerData: {
      options: { title: "" },
      favaOptions: {
        showClosedAccounts: false,
        fiscalYearEnd: { month: 12, day: 31 },
      },
    },
  }),
}));

vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => filters,
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string) => key,
    i18n: { language: "en", dir: () => "ltr" },
  }),
}));

vi.mock("../cash-flow-content", () => ({
  // The real content keeps its heading and toolbar mounted and shows the
  // page's status in place of the figures until the statement settles.
  CashFlowContent: (props: Parameters<typeof CashFlowContent>[0]) => {
    captureProps(props);
    return props.statement ? (
      <div>cash-flow-content</div>
    ) : (
      <>{props.renderStatus?.(true)}</>
    );
  },
}));

function hierarchyNode(
  account: string,
  balance: Record<string, unknown>,
  children: unknown[] = [],
) {
  return {
    __typename: "SerializableTreeNode",
    account,
    balance,
    balanceChildren: balance,
    children,
    hasTxns: true,
    cost: null,
    costChildren: null,
  };
}

function mockQuery(data: unknown) {
  vi.mocked(useQuery).mockReturnValue({
    data,
    previousData: undefined,
    loading: false,
    error: undefined,
  } as never);
}

function mockQueryError(error: unknown) {
  vi.mocked(useQuery).mockReturnValue({
    data: undefined,
    previousData: undefined,
    loading: false,
    error,
  } as never);
}

const emptyPayload = {
  incomeIntervals: [],
  expenseIntervals: [],
  assetIntervals: [],
  liabilityIntervals: [],
  equityIntervals: [],
  getLedgerBalanceSheet: {
    assetsHierarchyData: hierarchyNode("Assets", {}),
    liabilitiesHierarchyData: hierarchyNode("Liabilities", {}),
    equityHierarchyData: hierarchyNode("Equity", {}),
  },
  getLedgerAccountDirectives: [],
};

const populatedPayload = {
  incomeIntervals: [
    {
      date: "2026-01-01",
      balance: { USD: "-5000.00" },
      accountBalances: { "Income:Salary": { USD: "-5000.00" } },
    },
  ],
  expenseIntervals: [
    {
      date: "2026-01-01",
      balance: { USD: "1500.00" },
      accountBalances: { "Expenses:Rent": { USD: "1500.00" } },
    },
  ],
  assetIntervals: [
    {
      date: "2026-01-01",
      balance: { USD: "3500.00" },
      accountBalances: { "Assets:Bank:Checking": { USD: "3500.00" } },
    },
  ],
  liabilityIntervals: [],
  equityIntervals: [],
  getLedgerBalanceSheet: {
    assetsHierarchyData: hierarchyNode("Assets", { USD: "3500.00" }, [
      hierarchyNode("Assets:Bank:Checking", { USD: "3500.00" }),
    ]),
    liabilitiesHierarchyData: hierarchyNode("Liabilities", {}),
    equityHierarchyData: hierarchyNode("Equity", {}),
  },
  getLedgerAccountDirectives: [
    {
      account: "Assets:Bank:Checking",
      openedAt: "2020-01-01",
      closedAt: null,
      balance: { USD: "3500.00" },
      entryCount: 7,
      entryHash: "abc",
      closeEntryHash: null,
    },
  ],
};

beforeEach(() => {
  routerSearch.current = {};
  routerSearch.listeners.clear();
  filters.searchParams = { account: "", filter: "", time: "" };
  filters.setSearchParams.mockClear();
});

describe("LedgerCashFlowPage", () => {
  it.each(["time", "account", "filter"] as const)(
    "describes an empty statement scoped by %s and clears the ledger filters",
    (field) => {
      mockQuery(emptyPayload);
      filters.searchParams[field] = "some-filter";
      render(<LedgerCashFlowPage />);

      expect(
        screen.getByText("page.cashFlow.noDataMatchFilters"),
      ).toBeVisible();
      fireEvent.click(
        screen.getByRole("button", {
          name: "component.searchControls.clearAll",
        }),
      );
      expect(filters.setSearchParams).toHaveBeenCalledExactlyOnceWith({
        time: "",
        account: "",
        filter: "",
      });
    },
  );

  it("renders the empty state when the statement has no rows and no cash", () => {
    mockQuery(emptyPayload);

    render(<LedgerCashFlowPage />);

    expect(screen.getByText("page.cashFlow.noData")).toBeInTheDocument();
    expect(captureProps.mock.calls.at(-1)![0].statement).toBeUndefined();
  });

  it("surfaces the mapped guidance for an invalid-input error", () => {
    mockQueryError(
      new CombinedGraphQLErrors({
        errors: [
          {
            message: "raw internal server message",
            extensions: { code: "BAD_USER_INPUT" },
          },
        ],
      }),
    );

    render(<LedgerCashFlowPage />);

    // The page owns the error (its loader settles instead of throwing), so the
    // user gets the invalid-filter guidance rather than the generic retry copy.
    expect(screen.getByText("common.errors.badUserInput")).toBeInTheDocument();
    expect(
      screen.queryByText("component.errorState.retry"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/raw internal server message/),
    ).not.toBeInTheDocument();
  });

  it("builds the statement from interval totals and closing cash balances", () => {
    mockQuery(populatedPayload);

    render(<LedgerCashFlowPage />);

    expect(screen.getByText("cash-flow-content")).toBeInTheDocument();
    const props = captureProps.mock.calls.at(-1)![0];

    // Salary inflow +5000, rent outflow -1500 → operating +3500.
    expect(props.statement.totals.operating).toEqual({ USD: "3500.00" });
    expect(props.statement.netChange).toEqual({ USD: "3500.00" });
    expect(props.statement.closing).toEqual({ USD: "3500.00" });
    expect(props.statement.opening).toEqual({ USD: "0.00" });
    // The cash account itself never appears as a row (it is the explained cash).
    expect(
      props.statement.rows.map(
        (row: { accountPath: string }) => row.accountPath,
      ),
    ).toEqual(["Income:Salary", "Expenses:Rent"]);

    // The bottom-line table lists the real closing cash accounts.
    expect(
      props.closingCashAccounts.map(
        (snapshot: { account: string }) => snapshot.account,
      ),
    ).toEqual(["Assets:Bank:Checking"]);

    // Status panel rows join the directives by account name.
    expect(props.cashAccountRows).toEqual([
      {
        account: "Assets:Bank:Checking",
        openedAt: "2020-01-01",
        closedAt: null,
        balance: { USD: "3500.00" },
        entryCount: 7,
      },
    ]);
  });

  it("lets declared cash-flow roles drive sections, the CCE set, and the bottom line", () => {
    // Same shape as populatedPayload, plus a CD whose open directive declares
    // it investing — it must leave the cash set and become an investing row.
    const payload = {
      ...populatedPayload,
      assetIntervals: [
        {
          date: "2026-01-01",
          balance: { USD: "3500.00" },
          accountBalances: {
            "Assets:Bank:Checking": { USD: "2000.00" },
            "Assets:Bank:CD": { USD: "1500.00" },
          },
        },
      ],
      getLedgerBalanceSheet: {
        assetsHierarchyData: hierarchyNode("Assets", { USD: "5000.00" }, [
          hierarchyNode("Assets:Bank:Checking", { USD: "3500.00" }),
          hierarchyNode("Assets:Bank:CD", { USD: "1500.00" }),
        ]),
        liabilitiesHierarchyData: hierarchyNode("Liabilities", {}),
        equityHierarchyData: hierarchyNode("Equity", {}),
      },
    };
    // The declaration rides on the directives the page already fetches.
    mockQuery({
      ...payload,
      getLedgerAccountDirectives: [
        ...populatedPayload.getLedgerAccountDirectives,
        {
          account: "Assets:Bank:CD",
          openedAt: "2020-01-01",
          closedAt: null,
          balance: { USD: "1500.00" },
          entryCount: 1,
          entryHash: "cd",
          closeEntryHash: null,
          meta: { "cash-flow-role": "investing" },
        },
      ],
    });

    render(<LedgerCashFlowPage />);

    // captureProps is shared across tests in this file — take the latest.
    const props = captureProps.mock.calls.at(-1)[0];
    const rowByAccount = Object.fromEntries(
      props.statement.rows.map(
        (row: {
          accountPath: string;
          activity: string;
          roleSource: string;
          amounts: unknown;
        }) => [row.accountPath, row],
      ),
    );

    // The CD is now an investing outflow, resolved from the declaration.
    expect(rowByAccount["Assets:Bank:CD"].activity).toBe("investing");
    expect(rowByAccount["Assets:Bank:CD"].roleSource).toBe("declared");
    expect(rowByAccount["Assets:Bank:CD"].amounts).toEqual({
      USD: "-1500.00",
    });

    // The bottom line follows the reduced cash set (checking only):
    // +5000 salary, -1500 rent, -1500 CD purchase.
    expect(props.statement.totals.investing).toEqual({ USD: "-1500.00" });
    expect(props.statement.netChange).toEqual({ USD: "2000.00" });
    expect(props.statement.closing).toEqual({ USD: "3500.00" });
    expect(props.statement.opening).toEqual({ USD: "1500.00" });

    // Only the checking account remains in the status panel's cash set.
    expect(
      props.cashAccountRows.map((row: { account: string }) => row.account),
    ).toEqual(["Assets:Bank:Checking"]);
  });

  it("counts a declared-cash overdraft in closing cash, not in opening (w5/1057)", () => {
    // The engine honors a declared `cash-flow-role: "cash"` under any of the
    // five roots (d3c2c51dc); ADR024 names this page as still differing. The
    // overdraft's -250 must sit in closing, leaving opening at zero — never
    // as an invented +250 opening — and the overdraft itself is never a row.
    const payload = {
      incomeIntervals: [
        {
          date: "2024-01-31",
          balance: { USD: "-100.00" },
          accountBalances: { "Income:Salary": { USD: "-100.00" } },
        },
      ],
      expenseIntervals: [
        {
          date: "2024-01-31",
          balance: { USD: "50.00" },
          accountBalances: { "Expenses:Food": { USD: "50.00" } },
        },
      ],
      assetIntervals: [
        {
          date: "2024-01-31",
          balance: { USD: "1100.00" },
          accountBalances: { "Assets:Cash": { USD: "1100.00" } },
        },
      ],
      liabilityIntervals: [
        {
          date: "2024-01-31",
          balance: { USD: "-250.00" },
          accountBalances: { "Liabilities:Overdraft": { USD: "-250.00" } },
        },
      ],
      equityIntervals: [
        {
          date: "2024-01-31",
          balance: { USD: "-800.00" },
          accountBalances: { "Equity:Opening": { USD: "-800.00" } },
        },
      ],
      getLedgerBalanceSheet: {
        assetsHierarchyData: hierarchyNode("Assets", { USD: "1100.00" }, [
          hierarchyNode("Assets:Cash", { USD: "1100.00" }),
        ]),
        liabilitiesHierarchyData: hierarchyNode(
          "Liabilities",
          { USD: "-250.00" },
          [hierarchyNode("Liabilities:Overdraft", { USD: "-250.00" })],
        ),
        equityHierarchyData: hierarchyNode("Equity", { USD: "-800.00" }, [
          hierarchyNode("Equity:Opening", { USD: "-800.00" }),
        ]),
      },
      getLedgerAccountDirectives: [
        "Assets:Cash",
        "Liabilities:Overdraft",
        "Income:Salary",
        "Expenses:Food",
        "Equity:Opening",
      ].map((account) => ({
        account,
        openedAt: "2024-01-01",
        closedAt: null,
        balance: {},
        entryCount: 1,
        entryHash: "abc",
        closeEntryHash: null,
        ...(account === "Liabilities:Overdraft"
          ? { meta: { "cash-flow-role": "cash" } }
          : {}),
      })),
    };
    mockQuery(payload);

    render(<LedgerCashFlowPage />);

    expect(screen.getByText("cash-flow-content")).toBeInTheDocument();
    const props = captureProps.mock.calls.at(-1)[0];

    // Salary inflow +100, food outflow -50 → operating +50; the opening
    // balance transfer reads as a +800 financing inflow.
    expect(
      props.statement.rows.map(
        (row: { accountPath: string; activity: string; amounts: unknown }) => [
          row.accountPath,
          row.activity,
          row.amounts,
        ],
      ),
    ).toEqual([
      ["Income:Salary", "operating", { USD: "100.00" }],
      ["Expenses:Food", "operating", { USD: "-50.00" }],
      ["Equity:Opening", "financing", { USD: "800.00" }],
    ]);
    expect(props.statement.totals.operating).toEqual({ USD: "50.00" });
    expect(props.statement.netChange).toEqual({ USD: "850.00" });
    // 1100 cash - 250 overdraft closes at 850 with nothing before it.
    expect(props.statement.closing).toEqual({ USD: "850.00" });
    expect(props.statement.opening).toEqual({ USD: "0.00" });

    expect(
      props.closingCashAccounts.map(
        (snapshot: { account: string }) => snapshot.account,
      ),
    ).toEqual(["Assets:Cash", "Liabilities:Overdraft"]);
    expect(
      props.cashAccountRows.map((row: { account: string }) => row.account),
    ).toEqual(["Assets:Cash", "Liabilities:Overdraft"]);
  });
});

describe("LedgerCashFlowPage chart selection lifetime", () => {
  /** Settled data, then a pending read, then settled data again. */
  function settled() {
    return { data: populatedPayload, loading: false, error: undefined };
  }
  function pending() {
    // An uncached interval change: Apollo reports loading with no data, which
    // selectSettledReportData classifies as pending.
    return { data: undefined, loading: true, error: undefined };
  }

  it("keeps the reader's chart selected when the layout unmounts the page", () => {
    // The ledger layout replaces its whole Outlet while the shared
    // account/filter/time scope is changing, so the page itself is unmounted —
    // a boundary outside w4/m16's reach. Unmounting and mounting again is what
    // a scope edit does to this component.
    settled();
    const { unmount } = render(<LedgerCashFlowPage />);
    act(() =>
      captureProps.mock.calls.at(-1)![0].onSelectedTabChange("byActivity"),
    );
    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("byActivity");

    unmount();
    render(<LedgerCashFlowPage />);

    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("byActivity");
  });

  it("starts from the default when no view is in the URL", () => {
    settled();
    render(<LedgerCashFlowPage />);

    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("netCashFlow");
  });

  it("falls back to the default for a view it does not recognise", () => {
    routerSearch.current = { view: "<injected>" };
    settled();
    render(<LedgerCashFlowPage />);

    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("netCashFlow");
  });

  it("keeps the reader's chart selected across an uncached interval read", () => {
    vi.mocked(useQuery).mockReturnValue(settled() as never);
    const { rerender } = render(<LedgerCashFlowPage />);

    const first = captureProps.mock.calls.at(-1)![0];
    expect(first.selectedTab).toBe("netCashFlow");

    // The reader picks the other chart.
    act(() => first.onSelectedTabChange("byActivity"));
    rerender(<LedgerCashFlowPage />);
    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("byActivity");

    // A new interval is chosen and its read has not settled yet: the content
    // component is replaced, so the selection must not live inside it.
    vi.mocked(useQuery).mockReturnValue(pending() as never);
    rerender(<LedgerCashFlowPage />);
    expect(screen.queryByText("cash-flow-content")).not.toBeInTheDocument();

    // The read settles under the new interval.
    vi.mocked(useQuery).mockReturnValue(settled() as never);
    rerender(<LedgerCashFlowPage />);

    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("byActivity");
  });

  it("keeps each chart's units across an uncached interval read (w4/1024)", () => {
    vi.mocked(useQuery).mockReturnValue(settled() as never);
    const { rerender } = render(<LedgerCashFlowPage />);
    expect(captureProps.mock.calls.at(-1)![0].unitSelections).toEqual({});

    // The reader shows vacation hours alone in By Activity.
    act(() =>
      captureProps.mock.calls
        .at(-1)![0]
        .onUnitSelectionChange("byActivity", { USD: false, VACHR: true }),
    );
    rerender(<LedgerCashFlowPage />);

    // Quarterly's read is pending, so the content (and its charts) unmount.
    vi.mocked(useQuery).mockReturnValue(pending() as never);
    rerender(<LedgerCashFlowPage />);
    expect(screen.queryByText("cash-flow-content")).not.toBeInTheDocument();

    vi.mocked(useQuery).mockReturnValue(settled() as never);
    rerender(<LedgerCashFlowPage />);
    expect(captureProps.mock.calls.at(-1)![0].unitSelections).toEqual({
      byActivity: { USD: false, VACHR: true },
    });

    // The other view keeps its own choice beside it.
    act(() =>
      captureProps.mock.calls
        .at(-1)![0]
        .onUnitSelectionChange("netCashFlow", { USD: true, VACHR: true }),
    );
    rerender(<LedgerCashFlowPage />);
    expect(captureProps.mock.calls.at(-1)![0].unitSelections).toEqual({
      byActivity: { USD: false, VACHR: true },
      netCashFlow: { USD: true, VACHR: true },
    });
  });

  it("shows the pending state instead of the statement while a read is in flight", () => {
    vi.mocked(useQuery).mockReturnValue(pending() as never);
    render(<LedgerCashFlowPage />);

    // The stale-data contract stays intact: the loading state is what renders,
    // so no stale amounts and no export exist under the new interval's
    // metadata — lifting the selection must not weaken that.
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText("cash-flow-content")).not.toBeInTheDocument();
  });
});

/** The interval the page's latest report read asked for. */
const requestedInterval = () =>
  (
    vi
      .mocked(useQuery)
      .mock.calls.filter(
        ([, options]) =>
          (options as { variables?: { interval?: string } } | undefined)
            ?.variables?.interval,
      )
      .at(-1)![1] as { variables: { interval: string } }
  ).variables.interval;

describe("LedgerCashFlowPage interval across a shared scope change (w4/m57)", () => {
  it("keeps the reader's interval when the layout remounts the page", () => {
    vi.mocked(useQuery).mockReturnValue({
      data: populatedPayload,
      loading: false,
    } as never);
    const first = render(<LedgerCashFlowPage />);
    expect(captureProps.mock.calls.at(-1)![0].timeInterval).toBe("monthly");
    expect(requestedInterval()).toBe("monthly");

    act(() =>
      captureProps.mock.calls.at(-1)![0].onTimeIntervalChange("weekly"),
    );
    expect(routerSearch.current.interval).toBe("weekly");

    // A Time edit replaces the layout's Outlet: the whole page unmounts.
    first.unmount();
    render(<LedgerCashFlowPage />);
    const props = captureProps.mock.calls.at(-1)![0];
    expect(props.timeInterval).toBe("weekly");
    expect(requestedInterval()).toBe("weekly");

    // Monthly is the default, which leaves the URL clean.
    act(() => props.onTimeIntervalChange("monthly"));
    expect(routerSearch.current.interval).toBeUndefined();
  });

  it("falls back to monthly for an interval it does not recognise", () => {
    routerSearch.current = { interval: "fortnightly" };
    vi.mocked(useQuery).mockReturnValue({
      data: populatedPayload,
      loading: false,
    } as never);
    render(<LedgerCashFlowPage />);
    expect(captureProps.mock.calls.at(-1)![0].timeInterval).toBe("monthly");
    expect(requestedInterval()).toBe("monthly");
  });
});

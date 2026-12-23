import type { ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useQuery } from "@apollo/client/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { GetLedgerStatementAccountsDocument } from "@/graphql/definitions";
import LedgerBalanceSheetPage from "../index";

const { captureProps } = vi.hoisted(() => ({ captureProps: vi.fn() }));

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
    ledgerData: { options: { title: "" }, favaOptions: {} },
  }),
}));

const searchTime = vi.hoisted(() => ({ current: "" }));

vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: searchTime.current },
  }),
}));

vi.mock("../balance-sheet-content", () => ({
  // The real content keeps its heading and toolbar mounted and shows the
  // page's status in place of the figures until the report settles.
  BalanceSheetContent: (props: {
    balanceSheetData?: unknown;
    renderStatus?: (toolbarShown: boolean) => ReactNode;
  }) => {
    captureProps(props);
    return props.balanceSheetData ? (
      <div>balance-sheet-content</div>
    ) : (
      <>{props.renderStatus?.(true)}</>
    );
  },
}));

vi.mock("@/features/reports/components/use-report-conversion", () => ({
  useReportConversion: () => ["at_cost", vi.fn()],
}));

beforeEach(() => {
  routerSearch.current = {};
  routerSearch.listeners.clear();
  searchTime.current = "";
});

/**
 * The closed-account filter reads every account's close date apart from the
 * statement, and the time filter's last day (w5/1261).
 */
describe("LedgerBalanceSheetPage closed accounts", () => {
  const accountsRefetch = vi.fn(() => Promise.resolve());
  const answer = (accounts: Record<string, unknown>) =>
    vi.mocked(useQuery).mockImplementation(
      (query) =>
        (query === GetLedgerStatementAccountsDocument
          ? { refetch: accountsRefetch, ...accounts }
          : {
              data: { getLedgerBalanceSheet: { assetsHierarchyData: {} } },
              loading: false,
              refetch: vi.fn(),
            }) as never,
    );

  it("hands the content each account's close date and the period's last day", () => {
    searchTime.current = "2023";
    answer({
      data: {
        getLedgerAccountDirectives: [
          { account: "Assets:Bank", closedAt: null },
          { account: "Assets:Old:Box", closedAt: "2026-11-18" },
        ],
      },
      loading: false,
    });

    render(<LedgerBalanceSheetPage />);

    expect(useQuery).toHaveBeenCalledWith(GetLedgerStatementAccountsDocument, {
      variables: { ledgerId: "demo/books" },
      fetchPolicy: "cache-first",
    });
    const props = captureProps.mock.calls.at(-1)![0];
    expect(props.periodEnd).toBe("2023-12-31");
    expect([...props.accountCloseDates]).toEqual([
      ["Assets:Bank", null],
      ["Assets:Old:Box", "2026-11-18"],
    ]);
  });

  it("stays pending until the close dates arrive", () => {
    answer({ data: undefined, loading: true });

    render(<LedgerBalanceSheetPage />);

    expect(screen.queryByText("balance-sheet-content")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
  });

  it("retries the close dates when they fail to load", () => {
    answer({
      data: undefined,
      loading: false,
      error: new Error("offline"),
    });

    render(<LedgerBalanceSheetPage />);
    act(() => screen.getByRole("button", { name: "Try Again" }).click());

    expect(screen.queryByText("balance-sheet-content")).not.toBeInTheDocument();
    expect(accountsRefetch).toHaveBeenCalledTimes(1);
  });
});

describe("LedgerBalanceSheetPage", () => {
  it("shows pending state while loading even when previousData exists", () => {
    vi.mocked(useQuery).mockReturnValue({
      data: undefined,
      previousData: {
        getLedgerBalanceSheet: {
          assetsHierarchyData: {},
        },
      },
      loading: true,
      error: undefined,
    } as never);

    render(<LedgerBalanceSheetPage />);

    expect(screen.queryByText("balance-sheet-content")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
  });

  it("shows the actionable message for an invalid-input error", () => {
    vi.mocked(useQuery).mockReturnValue({
      data: undefined,
      previousData: undefined,
      loading: false,
      error: new CombinedGraphQLErrors({
        errors: [
          {
            message: "raw internal server message",
            extensions: { code: "BAD_USER_INPUT" },
          },
        ],
      }),
    } as never);

    render(<LedgerBalanceSheetPage />);

    expect(
      screen.getByText(
        "Some of the information provided is invalid. Please check and try again.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/raw internal server message/),
    ).not.toBeInTheDocument();
  });
});

describe("LedgerBalanceSheetPage chart selection lifetime", () => {
  const mock = (override: Record<string, unknown>) =>
    vi.mocked(useQuery).mockReturnValue({
      data: undefined,
      previousData: undefined,
      loading: false,
      error: undefined,
      ...override,
    } as never);
  const settled = () =>
    mock({
      data: {
        getLedgerBalanceSheet: { assetsHierarchyData: {} },
        getLedgerAccountDirectives: [],
      },
    });
  // An uncached interval or conversion change: loading with no data, which
  // selectSettledReportData classifies as pending.
  const pending = () => mock({ loading: true });

  it("keeps the reader's chart selected across an uncached read", () => {
    settled();
    const { rerender } = render(<LedgerBalanceSheetPage />);
    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("netWorth");

    act(() => captureProps.mock.calls.at(-1)![0].onSelectedTabChange("assets"));
    rerender(<LedgerBalanceSheetPage />);
    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("assets");

    // The content is replaced while the new read is in flight, so a selection
    // living inside it would be lost here.
    pending();
    rerender(<LedgerBalanceSheetPage />);
    expect(screen.queryByText("balance-sheet-content")).not.toBeInTheDocument();

    settled();
    rerender(<LedgerBalanceSheetPage />);
    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("assets");
  });

  it("keeps the units chosen in each chart's legend across an uncached read (w4/m51)", () => {
    settled();
    const { rerender } = render(<LedgerBalanceSheetPage />);
    const chosen = { USD: false, BTC: true };
    act(() =>
      captureProps.mock.calls
        .at(-1)![0]
        .onUnitSelectionChange("netWorth", chosen),
    );
    rerender(<LedgerBalanceSheetPage />);

    // Regrouping the period replaces the content (and its charts) while the
    // new read is in flight.
    pending();
    rerender(<LedgerBalanceSheetPage />);
    expect(screen.queryByText("balance-sheet-content")).not.toBeInTheDocument();

    settled();
    rerender(<LedgerBalanceSheetPage />);
    expect(captureProps.mock.calls.at(-1)![0].unitSelections).toEqual({
      netWorth: chosen,
    });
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

describe("LedgerBalanceSheetPage interval across a shared scope change (w4/m57)", () => {
  it("keeps the reader's interval when the layout remounts the page", () => {
    vi.mocked(useQuery).mockReturnValue({
      data: {
        getLedgerBalanceSheet: { assetsHierarchyData: {} },
        getLedgerAccountDirectives: [],
      },
      loading: false,
    } as never);
    const first = render(<LedgerBalanceSheetPage />);
    expect(captureProps.mock.calls.at(-1)![0].timeInterval).toBe("monthly");
    expect(requestedInterval()).toBe("monthly");

    act(() =>
      captureProps.mock.calls.at(-1)![0].onTimeIntervalChange("weekly"),
    );
    expect(routerSearch.current.interval).toBe("weekly");

    // A Time edit replaces the layout's Outlet: the whole page unmounts.
    first.unmount();
    render(<LedgerBalanceSheetPage />);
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
      data: {
        getLedgerBalanceSheet: { assetsHierarchyData: {} },
        getLedgerAccountDirectives: [],
      },
      loading: false,
    } as never);
    render(<LedgerBalanceSheetPage />);
    expect(captureProps.mock.calls.at(-1)![0].timeInterval).toBe("monthly");
    expect(requestedInterval()).toBe("monthly");
  });
});

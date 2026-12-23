import type { ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useQuery } from "@apollo/client/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import LedgerIncomeStatementPage from "../index";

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

vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: "" },
  }),
}));

vi.mock("../income-statement-content", () => ({
  // The real content keeps its heading and toolbar mounted and shows the
  // page's status in place of the figures until the report settles.
  IncomeStatementContent: (props: {
    incomeStatementData?: unknown;
    renderStatus?: (toolbarShown: boolean) => ReactNode;
  }) => {
    captureProps(props);
    return props.incomeStatementData ? (
      <div>income-statement-content</div>
    ) : (
      <>{props.renderStatus?.(true)}</>
    );
  },
}));

beforeEach(() => {
  routerSearch.current = {};
  routerSearch.listeners.clear();
});

describe("LedgerIncomeStatementPage", () => {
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

    render(<LedgerIncomeStatementPage />);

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

describe("LedgerIncomeStatementPage chart selection lifetime", () => {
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
        getLedgerIncomeStatement: { netProfitData: [] },
        getLedgerAccountDirectives: [],
      },
    });
  // An uncached interval or conversion change: loading with no data, which
  // selectSettledReportData classifies as pending.
  const pending = () => mock({ loading: true });

  it("keeps the reader's chart selected across an uncached read", () => {
    settled();
    const { rerender } = render(<LedgerIncomeStatementPage />);
    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("netProfit");

    act(() => captureProps.mock.calls.at(-1)![0].onSelectedTabChange("income"));
    rerender(<LedgerIncomeStatementPage />);
    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("income");

    // The content is replaced while the new read is in flight, so a selection
    // living inside it would be lost here.
    pending();
    rerender(<LedgerIncomeStatementPage />);
    expect(
      screen.queryByText("income-statement-content"),
    ).not.toBeInTheDocument();

    settled();
    rerender(<LedgerIncomeStatementPage />);
    expect(captureProps.mock.calls.at(-1)![0].selectedTab).toBe("income");
  });

  it("keeps each chart's units across an uncached read (w4/1025)", () => {
    settled();
    const { rerender } = render(<LedgerIncomeStatementPage />);
    expect(captureProps.mock.calls.at(-1)![0].unitSelections).toEqual({});

    // The reader shows vacation hours alone in the Income chart.
    act(() =>
      captureProps.mock.calls
        .at(-1)![0]
        .onUnitSelectionChange("income", { USD: false, VACHR: true }),
    );
    rerender(<LedgerIncomeStatementPage />);

    // Quarterly's read is pending, so the content (and its charts) unmount.
    pending();
    rerender(<LedgerIncomeStatementPage />);
    expect(
      screen.queryByText("income-statement-content"),
    ).not.toBeInTheDocument();

    settled();
    rerender(<LedgerIncomeStatementPage />);
    expect(captureProps.mock.calls.at(-1)![0].unitSelections).toEqual({
      income: { USD: false, VACHR: true },
    });

    // Another chart keeps its own choice beside it.
    act(() =>
      captureProps.mock.calls
        .at(-1)![0]
        .onUnitSelectionChange("expenses", { USD: true, VACHR: true }),
    );
    rerender(<LedgerIncomeStatementPage />);
    expect(captureProps.mock.calls.at(-1)![0].unitSelections).toEqual({
      income: { USD: false, VACHR: true },
      expenses: { USD: true, VACHR: true },
    });
  });

  it("keeps the bar mode when a shared scope change remounts the page (w4/998)", () => {
    settled();
    const first = render(<LedgerIncomeStatementPage />);
    expect(captureProps.mock.calls.at(-1)![0].chartMode).toBe("stacked");
    act(() => {
      captureProps.mock.calls.at(-1)![0].onSelectedTabChange("expenses");
      captureProps.mock.calls.at(-1)![0].onChartModeChange("single");
    });
    first.rerender(<LedgerIncomeStatementPage />);
    expect(captureProps.mock.calls.at(-1)![0].chartMode).toBe("single");
    // The default leaves the URL clean; a choice is spelled out.
    expect(routerSearch.current).toMatchObject({
      view: "expenses",
      mode: "single",
    });

    // A Time edit replaces the layout's Outlet: the whole page unmounts.
    first.unmount();
    render(<LedgerIncomeStatementPage />);
    const props = captureProps.mock.calls.at(-1)![0];
    expect(props.chartMode).toBe("single");
    expect(props.selectedTab).toBe("expenses");

    act(() => props.onChartModeChange("stacked"));
    expect(routerSearch.current.mode).toBeUndefined();
  });

  it("falls back to stacked bars for an unknown mode in the URL", () => {
    routerSearch.current = { mode: "pie" };
    settled();
    render(<LedgerIncomeStatementPage />);
    expect(captureProps.mock.calls.at(-1)![0].chartMode).toBe("stacked");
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

describe("LedgerIncomeStatementPage interval across a shared scope change (w4/m57)", () => {
  it("keeps the reader's interval when the layout remounts the page", () => {
    vi.mocked(useQuery).mockReturnValue({
      data: {
        getLedgerIncomeStatement: { netProfitData: [] },
        getLedgerAccountDirectives: [],
      },
      loading: false,
    } as never);
    const first = render(<LedgerIncomeStatementPage />);
    expect(captureProps.mock.calls.at(-1)![0].timeInterval).toBe("monthly");
    expect(requestedInterval()).toBe("monthly");

    act(() =>
      captureProps.mock.calls.at(-1)![0].onTimeIntervalChange("weekly"),
    );
    expect(routerSearch.current.interval).toBe("weekly");

    // A Time edit replaces the layout's Outlet: the whole page unmounts.
    first.unmount();
    render(<LedgerIncomeStatementPage />);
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
        getLedgerIncomeStatement: { netProfitData: [] },
        getLedgerAccountDirectives: [],
      },
      loading: false,
    } as never);
    render(<LedgerIncomeStatementPage />);
    expect(captureProps.mock.calls.at(-1)![0].timeInterval).toBe("monthly");
    expect(requestedInterval()).toBe("monthly");
  });
});

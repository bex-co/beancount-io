import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import type { EChartsOption } from "echarts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "@apollo/client/react";
import {
  LedgerProviderContext,
  type LedgerProviderContextType,
} from "@/common/providers/ledger-provider/context";
import { loaderReportInterval } from "@/common/lib/navigation/report-interval";
import type { RouterContext } from "@/common/types/router-context";
import type { ChartInterval } from "@/common/types/chart";
import {
  GetLedgerDocument,
  GetLedgerIncomeStatementDocument,
} from "@/graphql/definitions";
import LedgerIncomeStatementPage from "../income-statement";
import { DateBalanceChart } from "../income-statement/date-balance-chart";
import { LineChart } from "../balance-sheet/line-chart";
import { NetCashFlowChart } from "../cash-flow/cash-flow-charts";

/**
 * Fava 1.31 offers "Per Fiscal Year", and "Per Fiscal Quarter" when the year
 * starts on a month's first day, on a ledger whose `fiscal-year-end` is not
 * 12-31; the hosted reports group by both there since w31-routine/222 and refuse them
 * elsewhere. The dashboard asks for them exactly where they exist, falls back
 * to Monthly for a stale URL, and labels their buckets as Fava does
 * (w31-routine/223).
 */

const { captureProps } = vi.hoisted(() => ({ captureProps: vi.fn() }));
const captured: EChartsOption[] = [];

vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));

const routerSearch = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  useHydrated: () => true,
  useParams: () => ({ ledgerOwner: "demo", ledgerName: "books" }),
  useSearch: () => routerSearch.current,
  useNavigate: () => (options: { search?: (previous: object) => object }) => {
    routerSearch.current = {
      ...routerSearch.current,
      ...(options.search?.(routerSearch.current) ?? {}),
    };
  },
}));

vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: "" },
  }),
}));

vi.mock("../income-statement/income-statement-content", () => ({
  IncomeStatementContent: (props: Record<string, unknown>) => {
    captureProps(props);
    return <div>income-statement-content</div>;
  },
}));

vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: ({ option }: { option: EChartsOption }) => {
    captured.push(option);
    return <div data-testid="chart" />;
  },
}));

type FiscalYearEnd = { month: number; day: number };

/** The real ledger context the layout provides, not a mocked `useLedger`. */
function InLedger({
  fiscalYearEnd,
  children,
}: {
  fiscalYearEnd: FiscalYearEnd;
  children: ReactNode;
}) {
  const ledger = {
    ledgerName: "Demo Books",
    ledgerOwner: "demo",
    primaryCurrency: "USD",
    conversionCurrencies: ["USD"],
    ledgerData: {
      options: { title: "", renderCommas: true },
      favaOptions: { fiscalYearEnd },
    },
  } as unknown as LedgerProviderContextType;
  return (
    <LedgerProviderContext.Provider value={ledger}>
      {children}
    </LedgerProviderContext.Provider>
  );
}

const MARCH = { month: 3, day: 31 };
const APRIL_FIFTH = { month: 4, day: 5 };
const CALENDAR = { month: 12, day: 31 };

/** The interval the page's latest report read asked for. */
const requestedInterval = () =>
  (
    vi
      .mocked(useQuery)
      .mock.calls.filter(
        ([query]) => query === GetLedgerIncomeStatementDocument,
      )
      .at(-1)![1] as {
      variables: { interval: string };
    }
  ).variables.interval;

beforeEach(() => {
  routerSearch.current = {};
  captured.length = 0;
  captureProps.mockClear();
  vi.mocked(useQuery).mockReset();
  vi.mocked(useQuery).mockReturnValue({
    data: {
      getLedgerIncomeStatement: { netProfitData: [] },
      getLedgerAccountDirectives: [],
    },
    loading: false,
  } as never);
});

describe("the Income Statement's fiscal intervals", () => {
  it.each<[FiscalYearEnd, ChartInterval, ChartInterval]>([
    [MARCH, "fiscal_year", "fiscal_year"],
    [MARCH, "fiscal_quarter", "fiscal_quarter"],
    [APRIL_FIFTH, "fiscal_year", "fiscal_year"],
    // No fiscal quarters for a year starting April 6, and no fiscal
    // groupings at all for the calendar year: a stale URL reads Monthly.
    [APRIL_FIFTH, "fiscal_quarter", "monthly"],
    [CALENDAR, "fiscal_year", "monthly"],
    [CALENDAR, "fiscal_quarter", "monthly"],
  ])("under %o reads ?interval=%s as %s", (fiscalYearEnd, inUrl, requested) => {
    routerSearch.current = { interval: inUrl };
    render(
      <InLedger fiscalYearEnd={fiscalYearEnd}>
        <LedgerIncomeStatementPage />
      </InLedger>,
    );
    expect(requestedInterval()).toBe(requested);
    expect(captureProps.mock.calls.at(-1)![0].timeInterval).toBe(requested);
  });

  it("requests a fiscal grouping the reader picks", async () => {
    const view = render(
      <InLedger fiscalYearEnd={MARCH}>
        <LedgerIncomeStatementPage />
      </InLedger>,
    );
    expect(requestedInterval()).toBe("monthly");

    await act(async () =>
      captureProps.mock.calls.at(-1)![0].onTimeIntervalChange("fiscal_quarter"),
    );
    expect(routerSearch.current.interval).toBe("fiscal_quarter");
    view.rerender(
      <InLedger fiscalYearEnd={MARCH}>
        <LedgerIncomeStatementPage />
      </InLedger>,
    );
    expect(requestedInterval()).toBe("fiscal_quarter");
  });

  it("ignores a fiscal grouping the ledger does not offer", () => {
    render(
      <InLedger fiscalYearEnd={CALENDAR}>
        <LedgerIncomeStatementPage />
      </InLedger>,
    );
    act(() =>
      captureProps.mock.calls.at(-1)![0].onTimeIntervalChange("fiscal_year"),
    );
    expect(routerSearch.current.interval).toBeUndefined();
  });
});

describe("loaderReportInterval", () => {
  const client = (fiscalYearEnd: FiscalYearEnd | Error) => {
    const query = vi.fn(async (options: { query: unknown }) => {
      expect(options.query).toBe(GetLedgerDocument);
      if (fiscalYearEnd instanceof Error) throw fiscalYearEnd;
      return { data: { getLedger: { favaOptions: { fiscalYearEnd } } } };
    });
    return { query, client: { query } as unknown as RouterContext["client"] };
  };

  it("passes a calendar interval through without reading the ledger", async () => {
    const { query, client: c } = client(MARCH);
    await expect(loaderReportInterval(c, "demo/books", "weekly")).resolves.toBe(
      "weekly",
    );
    expect(query).not.toHaveBeenCalled();
  });

  it.each<[FiscalYearEnd | Error, ChartInterval, ChartInterval]>([
    [MARCH, "fiscal_year", "fiscal_year"],
    [MARCH, "fiscal_quarter", "fiscal_quarter"],
    [APRIL_FIFTH, "fiscal_quarter", "monthly"],
    [CALENDAR, "fiscal_year", "monthly"],
    [new Error("offline"), "fiscal_year", "monthly"],
  ])("under %o prefetches %s as %s", async (fye, interval, expected) => {
    const { client: c } = client(fye);
    await expect(loaderReportInterval(c, "demo/books", interval)).resolves.toBe(
      expected,
    );
  });
});

/** The x-axis labels and the first tooltip heading an option renders. */
function labels(option: EChartsOption) {
  const xAxis = option.xAxis as {
    data: string[];
    axisLabel: { formatter: (value: string) => string };
  };
  const tooltip = option.tooltip as {
    formatter: (params: unknown) => string;
  };
  const heading = tooltip.formatter([
    { name: xAxis.data[0], value: [xAxis.data[0], 1], seriesName: "USD" },
  ]);
  return {
    axis: xAxis.data.map((date) => xAxis.axisLabel.formatter(date)),
    heading: /FY\d{4}(-Q\d)?/.exec(heading)?.[0],
  };
}

describe("fiscal buckets in the report charts", () => {
  // The API dates each bucket by its last day. Each case reads differently
  // under the calendar year, so it proves the chart reads the ledger's own
  // fiscal year end.
  const quarterly = [
    { date: "2026-03-31", balance: { USD: "10" } },
    { date: "2026-06-30", balance: { USD: "20" } },
  ];

  it("labels Income Statement bars by a year that ends in the next calendar year", () => {
    // Japan's 15-31: FY2025 runs from 2025-04-01 to 2026-03-31.
    render(
      <InLedger fiscalYearEnd={{ month: 15, day: 31 }}>
        <DateBalanceChart
          data={[
            { date: "2025-03-31", balance: { USD: "10" } },
            { date: "2026-03-31", balance: { USD: "20" } },
          ]}
          interval="fiscal_year"
        />
      </InLedger>,
    );
    expect(labels(captured.at(-1)!)).toEqual({
      axis: ["FY2024", "FY2025"],
      heading: "FY2024",
    });
  });

  it("labels Balance Sheet points by fiscal quarter", () => {
    render(
      <InLedger fiscalYearEnd={MARCH}>
        <LineChart data={quarterly} interval="fiscal_quarter" />
      </InLedger>,
    );
    expect(labels(captured.at(-1)!)).toEqual({
      axis: ["FY2026-Q4", "FY2027-Q1"],
      heading: "FY2026-Q4",
    });
  });

  it("labels Cash Flow bars by the ledger's own fiscal year", () => {
    const activities = { operating: {}, investing: {}, financing: {} };
    render(
      <InLedger fiscalYearEnd={{ month: 6, day: 30 }}>
        <NetCashFlowChart
          data={[
            { date: "2025-06-30", activities, net: { USD: "5" } },
            { date: "2025-12-31", activities, net: { USD: "7" } },
          ]}
          interval="fiscal_year"
        />
      </InLedger>,
    );
    // A time filter ending 2025-12-31 cuts the last bucket short; it still
    // names the fiscal year it falls in.
    expect(labels(captured.at(-1)!)).toEqual({
      axis: ["FY2025", "FY2026"],
      heading: "FY2025",
    });
  });
});

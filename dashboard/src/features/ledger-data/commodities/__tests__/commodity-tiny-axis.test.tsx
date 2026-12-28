import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { cleanup, render, screen } from "@testing-library/react";
import type { ECharts } from "echarts/core";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTranslations } from "@/common/hooks/use-translations";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";
import { ThemeProvider } from "@/common/providers/theme-provider";
import CommoditiesPage from "../index";

/**
 * A nano-priced commodity's y-axis read 0.000000 on every tick, and the
 * `2.5e-10` tooltip read 2.5e-1 (w4/1003). Prices with uneven dates sat at
 * equal steps on a curve (w5/1216). The real page, chart option and ECharts
 * layout run; jsdom cannot paint, so the chart renders SVG.
 */
const charts = vi.hoisted(() => [] as ECharts[]);
let timeFilter: string | undefined;
let fiscalYearEnd: FiscalYearEnd | undefined;
vi.mock("@/common/components/react-echarts/runtime", async () => {
  const runtime = await vi.importActual<
    typeof import("@/common/components/react-echarts/runtime")
  >("@/common/components/react-echarts/runtime");
  const { use, setPlatformAPI } = await import("echarts/core");
  const { SVGRenderer } = await import("echarts/renderers");
  use(SVGRenderer);
  setPlatformAPI({ measureText: (text) => ({ width: text.length * 7 }) });
  return {
    ...runtime,
    init: (element: HTMLElement, theme?: string) => {
      const chart = runtime.init(element, theme, {
        renderer: "svg",
        ssr: true,
        width: 600,
        height: 300,
      });
      charts.push(chart);
      return chart;
    },
  };
});
vi.mock("@/common/components/react-echarts", async () => {
  const { ReactEChartsClient } =
    await import("@/common/components/react-echarts/client");
  return { ReactECharts: ReactEChartsClient };
});
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ ledgerOwner: "demo", ledgerName: "books" }),
  Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "Demo Books" }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: false }),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({ searchParams: { time: timeFilter } }),
}));
vi.mock("@/common/hooks/use-fiscal-year-end", () => ({
  useFiscalYearEnd: () => fiscalYearEnd,
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

/** Prices on the first of each month from 2016-01, unless dated. */
function renderPage(values: string[], dates?: string[]) {
  const prices = values.map((value, index) => ({
    __typename: "PricePoint",
    date: dates?.[index] ?? `2016-0${index + 1}-01`,
    value,
  }));
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          observer.next({
            data:
              operation.operationName === "GetLedgerCommodities"
                ? {
                    getLedgerCommodities: [
                      {
                        __typename: "CommodityPairWithPrices",
                        base: "QAMICRO",
                        quote: "USD",
                        prices,
                      },
                    ],
                  }
                : { getLedgerManagedPrices: [] },
          });
          observer.complete();
        }),
    ),
  });
  render(
    <ThemeProvider defaultTheme="light">
      <ApolloProvider client={client}>
        <CommoditiesPage />
      </ApolloProvider>
    </ThemeProvider>,
  );
}

/** The y-axis labels ECharts actually laid out, bottom to top. */
function yAxisLabels(chart: ECharts): string[] {
  const svg = chart.renderToSVGString();
  const labels = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(
    ([, text]) => text,
  );
  // The x-axis labels are dates (2016, 2016-02, 02-15); the rest are y ticks.
  return labels.filter((text) => !/^(\d{4}(-\d{2})?|\d{2}-\d{2})$/.test(text));
}

/** ECharts' own model of the chart, for the laid-out axes and points. */
type ChartModel = {
  getSeriesByIndex(index: number): {
    getData(): {
      getLayout(key: "points"): ArrayLike<number>;
      getItemGraphicEl(index: number): object | undefined;
    };
  };
  getComponent(
    type: "xAxis" | "yAxis",
    index: number,
  ): {
    axis: { scale: { getExtent(): number[]; getInterval(): number } };
  };
};
function model(chart: ECharts): ChartModel {
  return (chart as unknown as { getModel(): ChartModel }).getModel();
}

/** Each price's plotted point, in pixels. */
function points(chart: ECharts): Array<[number, number]> {
  const flat = Array.from(
    model(chart).getSeriesByIndex(0).getData().getLayout("points"),
  );
  return flat.flatMap((value, index) =>
    index % 2 === 0 ? [[value, flat[index + 1]] as [number, number]] : [],
  );
}

/**
 * What the tooltip says with the pointer at a pixel, or on the price at an
 * index. ECharts passes the formatter what a hover would.
 */
function tooltips(chart: ECharts) {
  const option = chart.getOption() as {
    tooltip: Array<{ formatter: (params: unknown) => string }>;
  };
  const { formatter } = option.tooltip[0];
  let shown = "";
  chart.setOption({
    tooltip: { formatter: (params: unknown) => (shown = formatter(params)) },
  });
  return (at: number | { x: number; y: number }) => {
    shown = "";
    chart.dispatchAction(
      typeof at === "number"
        ? { type: "showTip", seriesIndex: 0, dataIndex: at }
        : { type: "showTip", ...at },
    );
    return shown;
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
function days(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / DAY_MS;
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => {
  cleanup();
  charts.length = 0;
  timeFilter = undefined;
  fiscalYearEnd = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function chart(): Promise<ECharts> {
  await screen.findByText("QAMICRO/USD");
  await vi.waitFor(() => {
    if (!charts.some((each) => !each.isDisposed())) throw new Error("none");
  });
  return charts.findLast((each) => !each.isDisposed())!;
}

describe("Commodity chart point markers", () => {
  it.each(["60000", "0.000000000000000000000001"])(
    "draws one price at its own date and preserves the quote %s",
    async (price) => {
      const date = "2026-08-01";
      renderPage([price], [date]);
      const instance = await chart();
      const plotted = points(instance);
      expect(plotted).toHaveLength(2);
      expect(plotted[0].every(Number.isFinite)).toBe(true);
      expect(plotted[1][1]).toBeCloseTo(plotted[0][1]);
      const data = model(instance).getSeriesByIndex(0).getData();
      expect(data.getItemGraphicEl(0)).toBeDefined();
      expect(data.getItemGraphicEl(1)).toBeUndefined();
      expect(tooltips(instance)(0)).toBe(`${date}<br/>QAMICRO/USD: ${price}`);
      expect(tooltips(instance)(1)).toBe(`${date}<br/>QAMICRO/USD: ${price}`);
    },
  );

  it("counts only prices that can be drawn", async () => {
    renderPage(["6", "7", "NaN"], ["2026-08-01", "invalid", "2026-08-03"]);
    const instance = await chart();
    const data = model(instance).getSeriesByIndex(0).getData();
    expect(data.getItemGraphicEl(0)).toBeDefined();
    expect(data.getItemGraphicEl(1)).toBeUndefined();
    expect(data.getItemGraphicEl(2)).toBeUndefined();
  });

  it("draws multiple prices as a line without point markers", async () => {
    renderPage(["6", "7"]);
    const instance = await chart();
    const data = model(instance).getSeriesByIndex(0).getData();
    expect(points(instance)).toHaveLength(3);
    expect(data.getItemGraphicEl(0)).toBeUndefined();
    expect(data.getItemGraphicEl(1)).toBeUndefined();
    expect(data.getItemGraphicEl(2)).toBeUndefined();
  });
});

describe("Commodity chart with tiny prices", () => {
  it("labels a nano-price axis with distinct nonzero ticks", async () => {
    renderPage(["0.000000001", "0.000000002", "0.000000003"]);
    const labels = yAxisLabels(await chart());

    // Before: seven labels, every one "0.000000".
    expect(labels).toEqual(expect.arrayContaining(["1e-9", "2e-9", "3e-9"]));
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).not.toContain("0.000000");
    for (const label of labels) {
      expect(Number(label)).toBeGreaterThan(0);
      expect(Number(label)).toBeLessThan(1e-8);
    }
  });

  it("keeps 1e-24 ticks inside the plotted range (w4/1067)", async () => {
    renderPage([
      "0.000000000000000000000001",
      "0.000000000000000000000002",
      "0.000000000000000000000003",
    ]);
    const instance = await chart();
    const labels = yAxisLabels(instance);

    expect(labels.length).toBeGreaterThan(3);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).not.toContain("0");
    for (const label of labels) {
      expect(Number(label)).toBeGreaterThan(0);
      expect(Number(label)).toBeLessThan(4e-24);
    }
    expect(tooltips(instance)(0)).toContain(
      "QAMICRO/USD: 0.000000000000000000000001",
    );
  });

  it("keeps exponent quotes' values in the tooltip", async () => {
    renderPage(["1.25e-10", "2.5e-10", "5e-10"]);
    const instance = await chart();
    const tooltip = tooltips(instance);

    expect(tooltip(0)).toContain("QAMICRO/USD: 1.25e-10");
    expect(tooltip(1)).toContain("QAMICRO/USD: 2.5e-10");
    expect(tooltip(2)).toContain("QAMICRO/USD: 5e-10");
    expect(new Set(yAxisLabels(instance)).size).toBeGreaterThan(3);
  });

  it("keeps ordinary quotes on the fixed-point axis", async () => {
    renderPage(["0.0225", "0.0227", "0.0230"]);
    const instance = await chart();

    const labels = yAxisLabels(instance);
    expect(labels.length).toBeGreaterThan(3);
    for (const label of labels) expect(label).toMatch(/^0\.0\d{4}$/);
    expect(tooltips(instance)(2)).toContain("QAMICRO/USD: 0.023");
  });
});

describe("Commodity chart over time (w5/1216)", () => {
  // A price feed's uneven dates: 36 days, then 133.
  const dates = ["2026-07-15", "2026-08-20", "2026-12-31"];
  const values = ["20.00", "99.00", "1000.00"];

  it("spaces prices by the days between them", async () => {
    renderPage(values, dates);
    const [first, middle, last] = points(await chart());

    // Before: equal steps, a ratio of 1.
    expect((last[0] - middle[0]) / (middle[0] - first[0])).toBeCloseTo(
      days(dates[1], dates[2]) / days(dates[0], dates[1]),
      2,
    );
    expect((middle[0] - first[0]) / (last[0] - first[0])).toBeCloseTo(
      days(dates[0], dates[1]) / days(dates[0], dates[2]),
      2,
    );
  });

  it("holds each price until the next one", async () => {
    renderPage(values, dates);
    const option = (await chart()).getOption() as {
      series: Array<{ step?: string; smooth?: boolean }>;
    };

    expect(option.series[0].step).toBe("end");
    expect(option.series[0].smooth).toBeFalsy();
  });

  it("says the date and price of the point under the pointer", async () => {
    renderPage(values, dates);
    const instance = await chart();
    const at = points(instance);
    const tooltip = tooltips(instance);
    // Where each date falls on a time scale between the first and last.
    const x = (date: string) =>
      at[0][0] +
      ((at[2][0] - at[0][0]) * days(dates[0], date)) / days(dates[0], dates[2]);
    const y = (at[0][1] + at[2][1]) / 2;

    // Before: 2026-08-20's spot pointed at 2026-07-15, two steps away.
    expect(tooltip({ x: x(dates[0]), y })).toBe(
      "2026-07-15<br/>QAMICRO/USD: 20",
    );
    expect(tooltip({ x: x(dates[1]), y })).toBe(
      "2026-08-20<br/>QAMICRO/USD: 99",
    );
    expect(tooltip({ x: x(dates[2]), y })).toBe(
      "2026-12-31<br/>QAMICRO/USD: 1000",
    );
  });

  it.each([
    [values, "0 when the gap would cross zero"],
    [["167.19", "240.00", "306.91"], "the padded range"],
  ])("labels the price axis in whole steps: %j, %s", async (prices) => {
    renderPage(prices, dates);
    const instance = await chart();
    const scale = model(instance).getComponent("yAxis", 0).axis.scale;
    const [low, high] = scale.getExtent();
    const step = scale.getInterval();
    const numbers = prices.map(Number);

    // Before: 16 and 1100, or 133.75 and 337.60, beside the round ticks.
    for (const end of [low, high]) {
      expect(Math.abs(end / step - Math.round(end / step))).toBeLessThan(1e-9);
    }
    expect(low).toBeGreaterThanOrEqual(0);
    expect(low).toBeLessThan(Math.min(...numbers));
    expect(high).toBeGreaterThan(Math.max(...numbers));
    const labels = yAxisLabels(instance).map(Number);
    const steps = labels.slice(1).map((label, index) => label - labels[index]);
    for (const each of steps) expect(each).toBeCloseTo(step, 6);
  });
});

describe("The newest commodity price (w5/1502)", () => {
  it.each(["2026-09-19", "2026-09-20"])(
    "gives the newest price a visible level when today is %s",
    async (today) => {
      vi.setSystemTime(new Date(`${today}T12:00:00`));
      renderPage(["60.00", "55.00"], ["2026-09-10", "2026-09-20"]);
      const instance = await chart();
      const plotted = points(instance);
      expect(plotted).toHaveLength(3);
      const [first, newest, end] = plotted;
      expect(end[1]).toBeCloseTo(newest[1]);
      expect((end[0] - newest[0]) / (end[0] - first[0])).toBeGreaterThan(0.05);
      const axis = model(instance).getComponent("xAxis", 0).axis;
      const [, axisEnd] = axis.scale.getExtent();
      expect(axisEnd).toBeGreaterThanOrEqual(Date.parse("2026-09-21"));
      expect(instance.convertToPixel({ xAxisIndex: 0 }, axisEnd)).toBeCloseTo(
        end[0],
      );

      const tooltip = tooltips(instance);
      for (const fraction of [0.25, 0.75]) {
        const x = newest[0] + (end[0] - newest[0]) * fraction;
        expect(tooltip({ x, y: newest[1] })).toBe(
          "2026-09-20<br/>QAMICRO/USD: 55",
        );
      }
      expect(
        screen.getByText("Price history with 2 data points"),
      ).toBeDefined();
    },
  );

  it("holds an earlier price through the reader's today", async () => {
    vi.setSystemTime(new Date(2027, 0, 15, 12));
    renderPage(
      ["20.00", "99.00", "1000.00"],
      ["2026-07-15", "2026-08-20", "2026-12-31"],
    );
    const instance = await chart();
    const [, axisEnd] = model(instance)
      .getComponent("xAxis", 0)
      .axis.scale.getExtent();
    expect(axisEnd).toBe(Date.parse("2027-01-15"));
    const plotted = points(instance);
    expect(plotted).toHaveLength(4);
    expect(plotted[3][1]).toBeCloseTo(plotted[2][1]);
    expect(instance.convertToPixel({ xAxisIndex: 0 }, axisEnd)).toBeCloseTo(
      plotted[3][0],
    );
  });

  it.each(["2016", "year-11"])(
    "limits the newest price to the padded end of %s",
    async (time) => {
      vi.setSystemTime(new Date(2027, 5, 15, 12));
      timeFilter = time;
      renderPage(
        ["200.00", "225.00", "252.86"],
        ["2016-01-08", "2016-06-03", "2016-12-30"],
      );
      const instance = await chart();
      const [, axisEnd] = model(instance)
        .getComponent("xAxis", 0)
        .axis.scale.getExtent();
      expect(axisEnd).toBeGreaterThanOrEqual(Date.parse("2016-12-31"));
      expect(axisEnd).toBeLessThanOrEqual(Date.parse("2017-01-31"));
      const [first, , newest, end] = points(instance);
      expect((end[0] - newest[0]) / (end[0] - first[0])).toBeGreaterThanOrEqual(
        0.05,
      );
      expect(tooltips(instance)(3)).toBe("2016-12-30<br/>QAMICRO/USD: 252.86");
      expect(
        screen.getByText("Price history with 3 data points"),
      ).toBeDefined();
    },
  );

  it("holds through the fiscal year end when there is already room for its level", async () => {
    vi.setSystemTime(new Date(2027, 5, 15, 12));
    timeFilter = "FY2016";
    fiscalYearEnd = { month: 6, day: 30 };
    renderPage(["200.00", "225.00"], ["2015-08-01", "2016-02-05"]);
    const [, axisEnd] = model(await chart())
      .getComponent("xAxis", 0)
      .axis.scale.getExtent();
    expect(axisEnd).toBe(Date.parse("2016-06-30"));
  });

  it.each(["2015 - 2030", "unrecognized"])(
    "holds through today with %s",
    async (time) => {
      vi.setSystemTime(new Date(2027, 5, 15, 12));
      timeFilter = time;
      renderPage(["200.00", "225.00"], ["2015-08-01", "2016-02-05"]);
      const [, axisEnd] = model(await chart())
        .getComponent("xAxis", 0)
        .axis.scale.getExtent();
      expect(axisEnd).toBe(Date.parse("2027-06-15"));
    },
  );
});

/**
 * In German the price axis read 150.00 … 300.00 and the tooltip
 * GLD/USD: 221.08, beside German tooltips on every report (w5/1257).
 */
describe("Commodity chart in the reader's language", () => {
  afterEach(async () => {
    await useTranslations().i18n.changeLanguage("en");
  });

  it("writes the price axis and tooltip in German", async () => {
    await useTranslations().i18n.changeLanguage("de");
    renderPage(["150.00", "221.08", "300.00"]);
    const instance = await chart();
    const labels = yAxisLabels(instance);

    expect(labels).toEqual(expect.arrayContaining(["150,00", "300,00"]));
    for (const label of labels) expect(label).toMatch(/^\d+,00$/);
    expect(tooltips(instance)(1)).toContain("QAMICRO/USD: 221,08");
  });

  it("writes the price axis and tooltip in Persian digits", async () => {
    await useTranslations().i18n.changeLanguage("fa");
    renderPage(["150.00", "221.08", "300.00"]);
    const instance = await chart();
    const labels = yAxisLabels(instance);

    expect(labels).toEqual(expect.arrayContaining(["۱۵۰٫۰۰", "۳۰۰٫۰۰"]));
    for (const label of labels) expect(label).not.toMatch(/[0-9]/);
    expect(tooltips(instance)(1)).toContain("QAMICRO/USD: ۲۲۱٫۰۸");
  });
});

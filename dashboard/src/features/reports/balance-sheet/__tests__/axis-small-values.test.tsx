import { render } from "@testing-library/react";
import * as echarts from "echarts";
import type { EChartsOption } from "echarts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PeriodDataDisclosures } from "../../components/period-data-disclosures";
import { LineChart } from "../line-chart";

/**
 * The formatter is only useful if the axis actually installs it. This renders
 * the chart the Account Balance and Balance Sheet views use and runs the
 * option's own axis formatter over the ticks ECharts computed for the
 * reproduced 0.04 BTC holding.
 */

const captured: EChartsOption[] = [];
echarts.setPlatformAPI({ measureText: (text) => ({ width: text.length * 7 }) });

vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: ({ option }: { option: EChartsOption }) => {
    captured.push(option);
    return <div data-testid="chart" />;
  },
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));
// The real number formatter runs; it only reads the ledger's render_commas.
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: { renderCommas: true } } }),
}));

beforeEach(() => {
  captured.length = 0;
});

function axisFormatter() {
  const option = captured.at(-1);
  if (!option) throw new Error("chart was never rendered");
  const yAxis = option.yAxis as {
    axisLabel: { formatter: (value: number) => string };
  };
  return yAxis.axisLabel.formatter;
}

function axisScale(chart: echarts.ECharts) {
  return (
    chart.getModel() as unknown as {
      getComponent(
        type: "yAxis",
        index: number,
      ): {
        axis: {
          scale: {
            getExtent(): [number, number];
            getInterval(): number;
            getTicks(): Array<{ value: number }>;
          };
        };
      };
    }
  ).getComponent("yAxis", 0).axis.scale;
}

function createBalanceChart() {
  return echarts.init(null, null, {
    renderer: "svg",
    ssr: true,
    width: 600,
    height: 250,
  });
}

describe("balance line chart y-axis range", () => {
  it.each([
    ["Checking", "USD", ["207.46", "8029.87"]],
    ["one nonzero point", "USD", ["5491.64"]],
    ["Slate", "USD", ["-1768.88", "-682.77"]],
    ["one zero point", "USD", ["0"]],
    ["a flat balance", "USD", ["4", "4"]],
    ["a balance crossing zero", "USD", ["-17.16", "53.24"]],
    ["a small negative balance", "USD", ["-0.07", "1800.03"]],
    ["fractional BTC", "BTC", ["0.004", "0.040"]],
    [
      "very small BTC",
      "BTC",
      ["0.000000000000000000000001", "0.000000000000000000000003"],
    ],
  ])("pads %s with evenly spaced, distinct ticks", (_name, unit, balances) => {
    render(
      <LineChart
        data={balances.map((balance, index) => ({
          date: `2025-0${index + 1}-28`,
          balance: { [unit]: balance },
        }))}
        interval="monthly"
        primarySeries={unit}
      />,
    );

    const chart = createBalanceChart();
    try {
      const option = captured.at(-1)!;
      chart.setOption(option);
      const scale = axisScale(chart);
      const [min, max] = scale.getExtent();
      const step = scale.getInterval();
      const ticks = scale.getTicks().map(({ value }) => value);
      const values = (
        option.series as Array<{ data: Array<[string, number]> }>
      )[0].data.map(([, value]) => value);

      expect(min).toBeLessThan(Math.min(...values));
      expect(max).toBeGreaterThan(Math.max(...values));
      expect(step).toBeGreaterThan(0);
      for (const end of [min, max]) {
        expect(end / step).toBeCloseTo(Math.round(end / step), 9);
      }
      for (let index = 1; index < ticks.length; index += 1) {
        expect((ticks[index] - ticks[index - 1]) / step).toBeCloseTo(1, 9);
      }
      const labels = ticks.map(axisFormatter());
      expect(new Set(labels).size).toBe(labels.length);
      if (Math.min(...values) < 0 && Math.max(...values) > 0) {
        expect(ticks).toContain(0);
      }
    } finally {
      chart.dispose();
    }
  });

  it.each([
    { balances: ["0", "16100"], zeroEnd: 0, side: "minimum" },
    { balances: ["-479.46", "0"], zeroEnd: 1, side: "maximum" },
  ])(
    "pins the $side when the visible balances touch zero",
    ({ balances, zeroEnd }) => {
      render(
        <LineChart
          data={balances.map((balance, index) => ({
            date: `2025-0${index + 1}-28`,
            balance: { USD: balance },
          }))}
          interval="monthly"
        />,
      );

      const chart = createBalanceChart();
      try {
        chart.setOption(captured.at(-1)!);
        const scale = axisScale(chart);
        const extent = scale.getExtent();
        const step = scale.getInterval();
        expect(extent[zeroEnd]).toBe(0);
        expect(extent[0]).toBeLessThanOrEqual(Number(balances[0]));
        expect(extent[1]).toBeGreaterThanOrEqual(Number(balances[1]));
        for (const end of extent) {
          expect(end / step).toBeCloseTo(Math.round(end / step), 9);
        }
      } finally {
        chart.dispose();
      }
    },
  );

  it("pads and clamps the series the legend shows as the selection changes", () => {
    render(
      <LineChart
        data={[
          { date: "2025-01-31", balance: { USD: "6778.04", VACHR: "-120" } },
          { date: "2025-02-28", balance: { USD: "107622.14", VACHR: "155" } },
        ]}
        interval="monthly"
      />,
    );

    const chart = createBalanceChart();
    try {
      chart.setOption(captured.at(-1)!);
      expect(axisScale(chart).getExtent()[0]).toBe(0);
      chart.dispatchAction({ type: "legendSelect", name: "VACHR" });
      expect(axisScale(chart).getExtent()[0]).toBeLessThan(-120);
      chart.dispatchAction({ type: "legendUnSelect", name: "VACHR" });
      expect(axisScale(chart).getExtent()[0]).toBe(0);
    } finally {
      chart.dispose();
    }
  });
});

describe("balance line chart axis labels", () => {
  it("renders the fractional BTC ticks as distinct values", () => {
    render(
      <LineChart
        data={[
          { date: "2025-03-31", balance: { BTC: "0.004" } },
          { date: "2025-12-31", balance: { BTC: "0.040" } },
        ]}
        interval="monthly"
        primarySeries="BTC"
      />,
    );

    const format = axisFormatter();
    const ticks = [0, 0.01, 0.02, 0.03, 0.04].map(format);

    expect(ticks).toEqual(["0.0", "0.01", "0.02", "0.03", "0.04"]);
    // The failure this replaces: every one of them read "0.0".
    expect(ticks.filter((tick) => tick === "0.0")).toHaveLength(1);
  });

  it("still abbreviates a large-currency axis", () => {
    render(
      <LineChart
        data={[{ date: "2025-12-31", balance: { USD: "4500" } }]}
        interval="monthly"
        primarySeries="USD"
      />,
    );

    const format = axisFormatter();
    expect([0, 1000, 4500].map(format)).toEqual(["0.0", "1.0k", "4.5k"]);
  });

  it.each([
    ["at_cost", "4,559.80"],
    ["units", "4,559.8"],
  ] as const)(
    "uses the %s display precision for cash and preserves commodity digits",
    (conversion, expected) => {
      render(
        <PeriodDataDisclosures
          value={{ conversion, isOpen: () => false, setOpen: () => {} }}
        >
          <LineChart
            data={[
              {
                date: "2025-12-31",
                balance: { USD: "4559.8", ETH: "4.00995" },
              },
            ]}
            interval="monthly"
            primarySeries="USD"
          />
        </PeriodDataDisclosures>,
      );
      const option = captured.at(-1)!;
      const tooltip = option.tooltip as {
        formatter: (params: unknown[]) => string;
      };
      const html = tooltip.formatter(
        ["USD", "ETH"].map((seriesName, index) => ({
          name: "2025-12-31",
          seriesName,
          color: "#000",
          value: ["2025-12-31", index === 0 ? 4559.8 : 4.00995],
        })),
      );

      const text = html
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      expect(text).toBe(`2025-12 USD: ${expected} ETH: 4.00995`);
    },
  );

  it("keeps the small balance visible and labeled when the larger series is hidden", () => {
    const balance = "0.000000000000000000000001";
    const date = "2025-12-31";
    render(
      <LineChart
        data={[{ date, balance: { USD: "1000", BTC: balance } }]}
        interval="monthly"
      />,
    );

    const option = captured.at(-1)!;
    const series = option.series as Array<{
      name: string;
      data: Array<[string, number]>;
    }>;
    const [point] = series.find(({ name }) => name === "BTC")!.data;
    const tooltip = option.tooltip as {
      formatter: (params: unknown[]) => string;
    };
    const axis = option.yAxis as {
      axisPointer: {
        label: { formatter: (params: { value: number }) => string };
      };
    };

    expect(
      tooltip.formatter([
        { name: date, seriesName: "BTC", color: "#000", value: point },
      ]),
    ).toContain(`BTC: ${balance}`);
    expect(axis.axisPointer.label.formatter({ value: point[1] })).toBe(
      "1.0e-24",
    );
    const chart = createBalanceChart();
    try {
      chart.setOption(option);
      chart.dispatchAction({ type: "legendSelect", name: "BTC" });
      chart.dispatchAction({ type: "legendUnSelect", name: "USD" });
      const scale = axisScale(chart);
      const [min, max] = scale.getExtent();
      expect(min).toBeLessThan(point[1]);
      expect(max).toBeGreaterThan(point[1]);
      const labels = scale
        .getTicks()
        .map(({ value }) => axisFormatter()(value));
      expect(labels).toContain("1.0e-24");
      expect(new Set(labels).size).toBe(labels.length);
    } finally {
      chart.dispose();
    }
  });
});

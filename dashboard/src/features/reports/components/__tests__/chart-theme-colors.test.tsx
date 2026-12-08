import { act, cleanup, render } from "@testing-library/react";
import type { ECharts } from "echarts/core";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DateAndBalance } from "@/graphql/definitions";
import { CHART_PALETTE } from "@/common/lib/chart/color";
import { ThemeProvider, useTheme } from "@/common/providers/theme-provider";
import type { Theme } from "@/common/providers/theme-provider/type";
import { LineChart } from "../../balance-sheet/line-chart";
import {
  ActivityBreakdownChart,
  NetCashFlowChart,
} from "../../cash-flow/cash-flow-charts";
import type { CashFlowIntervalPoint } from "../../cash-flow/lib/model";
import { SingleDateBalanceChart } from "../../income-statement/date-balance-chart/single-date-balance-chart";
import { StackDateBalanceChart } from "../../income-statement/date-balance-chart/stack-date-balance-chart";
import type { LegendSelection } from "../../lib/legend-selection";

/**
 * A theme change left the report and account charts in the old theme's
 * colors until they were rebuilt by other means (w5/1299). The real charts,
 * client wrapper and ECharts model run; jsdom cannot paint a canvas, so the
 * chart renders SVG, as in the client's own legend tests.
 */
const charts = vi.hoisted(() => [] as ECharts[]);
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
// Stable, like the real hook (a useCallback).
vi.mock("@/common/hooks/use-format-number", () => {
  const format = (value: number) => String(value);
  return { useFormatNumber: () => format };
});

const LIGHT = [...CHART_PALETTE.light];
const DARK = [...CHART_PALETTE.dark];

const balances: DateAndBalance[] = [
  { date: "2016-01-31", balance: { USD: "-5636.86", IRAUSD: "-1500" } },
  { date: "2016-02-29", balance: { USD: "-4100.10", IRAUSD: "-1500" } },
];
const byAccount: DateAndBalance[] = balances.map((point) => ({
  ...point,
  accountBalances: {
    "Income:US:Salary": { USD: "-4000", IRAUSD: "-1000" },
    "Income:US:Bonus": { USD: "-1636.86", IRAUSD: "-500" },
  },
}));
const cashPoints: CashFlowIntervalPoint[] = [
  {
    date: "2016-01-31",
    activities: {
      operating: { USD: "3500.00", EUR: "5.00" },
      investing: { USD: "-1000.00" },
      financing: { EUR: "-15.50" },
    },
    net: { USD: "2500.00", EUR: "-10.50" },
    rounding: {},
  },
];

type Applied = {
  color?: string[];
  series: Array<{ name: string; itemStyle?: { color?: string } }>;
  legend: Array<{ selected: LegendSelection }>;
};

/** The chart currently mounted: the last one created and not disposed. */
function chartOf(): ECharts {
  const chart = charts.findLast((each) => !each.isDisposed());
  if (!chart) throw new Error("Expected a mounted chart");
  return chart;
}
const applied = () => chartOf().getOption() as unknown as Applied;
/** The palette the option hands every series without a color of its own. */
const optionColors = () => applied().color;
/** Each series' own color, in series order. */
const seriesColors = () =>
  applied().series.map((series) => series.itemStyle?.color);

let pickTheme!: (theme: Theme) => void;
function ThemeMenu() {
  pickTheme = useTheme().setTheme;
  return null;
}

function inTheme(children: ReactNode, defaultTheme: Theme = "light") {
  return (
    <ThemeProvider defaultTheme={defaultTheme}>
      <ThemeMenu />
      {children}
    </ThemeProvider>
  );
}

/** The browser's color-scheme preference, which a test can flip. */
function installColorScheme(dark: boolean) {
  const listeners = new Set<() => void>();
  const media = {
    matches: dark,
    media: "(prefers-color-scheme: dark)",
    addEventListener: (_type: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) =>
      listeners.delete(listener),
  };
  vi.stubGlobal("matchMedia", () => media);
  return (next: boolean) => {
    media.matches = next;
    act(() => listeners.forEach((listener) => listener()));
  };
}

beforeEach(() => {
  installColorScheme(false);
});
afterEach(() => {
  cleanup();
  charts.length = 0;
  vi.unstubAllGlobals();
  document.documentElement.classList.remove("light", "dark");
});

const cases: Array<
  [string, ReactNode, () => unknown, (palette: string[]) => unknown]
> = [
  [
    "Income Statement's Net Profit",
    <SingleDateBalanceChart data={balances} interval="monthly" inverted />,
    optionColors,
    (palette) => palette,
  ],
  [
    "Cash Flow's Net Cash Flow",
    <NetCashFlowChart data={cashPoints} interval="monthly" />,
    optionColors,
    (palette) => palette,
  ],
  [
    "Balance Sheet's and the account page's line chart",
    <LineChart data={balances} interval="monthly" />,
    optionColors,
    (palette) => palette,
  ],
  [
    "Income Statement's stacked accounts",
    <StackDateBalanceChart data={byAccount} interval="monthly" inverted />,
    seriesColors,
    // One segment per account (sorted) in each currency's stack.
    (palette) => [palette[0], palette[1], palette[0], palette[1]],
  ],
  [
    "Cash Flow's By Activity",
    <ActivityBreakdownChart data={cashPoints} interval="monthly" />,
    seriesColors,
    // Operating, investing, financing in each currency's stack.
    (palette) => [
      palette[0],
      palette[1],
      palette[2],
      palette[0],
      palette[1],
      palette[2],
    ],
  ],
];

describe("Report chart colors after a theme change (w5/1299)", () => {
  it.each(cases)(
    "%s follows Light → Dark → Light without a remount",
    (_name, chart, colorsOf, expected) => {
      const { container } = render(inTheme(chart));
      const surface = container.querySelector('[dir="ltr"]');
      expect(colorsOf()).toEqual(expected(LIGHT));

      act(() => pickTheme("dark"));
      expect(colorsOf()).toEqual(expected(DARK));

      act(() => pickTheme("light"));
      expect(colorsOf()).toEqual(expected(LIGHT));
      // The same component drew all three: only its canvas was recreated.
      expect(container.querySelector('[dir="ltr"]')).toBe(surface);
    },
  );

  it.each(cases)(
    "%s follows a system change with System selected",
    (_name, chart, colorsOf, expected) => {
      const setSystemDark = installColorScheme(false);
      render(inTheme(chart, "system"));
      expect(colorsOf()).toEqual(expected(LIGHT));

      setSystemDark(true);
      expect(colorsOf()).toEqual(expected(DARK));

      setSystemDark(false);
      expect(colorsOf()).toEqual(expected(LIGHT));
    },
  );
});

/** The reader clicks a legend item, as the canvas does. */
function toggle(unit: string) {
  act(() => {
    chartOf().dispatchAction({ type: "legendToggleSelect", name: unit });
  });
}
const shown = () => applied().legend[0].selected;

describe("Legend choices through a theme change (w5/1299)", () => {
  it("keeps a unit chosen in the chart's own legend", () => {
    render(
      inTheme(
        <SingleDateBalanceChart data={balances} interval="monthly" inverted />,
      ),
    );
    expect(shown()).toEqual({ USD: true, IRAUSD: false });
    toggle("IRAUSD");
    expect(shown()).toEqual({ USD: true, IRAUSD: true });

    act(() => pickTheme("dark"));
    expect(optionColors()).toEqual(DARK);
    expect(shown()).toEqual({ USD: true, IRAUSD: true });

    act(() => pickTheme("light"));
    expect(optionColors()).toEqual(LIGHT);
    expect(shown()).toEqual({ USD: true, IRAUSD: true });
  });

  it("keeps a unit chosen in a legend its report holds", () => {
    function Report() {
      const [units, setUnits] = useState<LegendSelection>();
      return (
        <LineChart
          data={balances}
          interval="monthly"
          legendSelection={units}
          onLegendSelectionChange={setUnits}
        />
      );
    }
    render(inTheme(<Report />));
    toggle("IRAUSD");
    toggle("USD");
    expect(shown()).toEqual({ USD: false, IRAUSD: true });

    act(() => pickTheme("dark"));
    expect(optionColors()).toEqual(DARK);
    expect(shown()).toEqual({ USD: false, IRAUSD: true });

    act(() => pickTheme("light"));
    expect(shown()).toEqual({ USD: false, IRAUSD: true });
  });
});

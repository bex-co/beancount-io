import { cleanup, render } from "@testing-library/react";
import type { ECharts } from "echarts/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@/common/providers/theme-provider";
import type { DateAndBalance } from "@/graphql/definitions";
import { LineChart } from "../balance-sheet/line-chart";
import { SingleDateBalanceChart } from "../income-statement/date-balance-chart/single-date-balance-chart";

/**
 * Report chart axes wrote English in every language: a German Income
 * Statement read "-3.0k" over a "-3.125,74" tooltip, Japanese "8.0k" where
 * Overview says "8万", Persian Latin digits (w5/1257). The real client chart
 * and ECharts layout run; jsdom cannot paint, so the chart renders SVG.
 */
const charts = vi.hoisted(() => [] as ECharts[]);
const reader = vi.hoisted(() => ({ language: "en" }));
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
vi.mock("@/common/hooks/use-format-number", () => {
  const format = (value: number) => String(value);
  return { useFormatNumber: () => format };
});
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string) => key,
    i18n: { language: reader.language, dir: () => "ltr" },
  }),
}));

/** The y-axis labels ECharts laid out, bottom to top. */
function yAxisLabels(): string[] {
  const chart = charts.findLast((each) => !each.isDisposed());
  if (!chart) throw new Error("Expected a mounted chart");
  const svg = chart.renderToSVGString();
  return [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)]
    .map(([, text]) => text.replace(/&nbsp;|&#160;/g, "\u{a0}"))
    .filter((text) => !/^\d{4}-\d{2}$/.test(text) && text !== "USD");
}

/** A year of net profit on the example ledger's scale, in dollars. */
const netProfit: DateAndBalance[] = [
  { date: "2016-10-31", balance: { USD: "-31257.40" } },
  { date: "2016-11-30", balance: { USD: "-70000.00" } },
  { date: "2016-12-31", balance: { USD: "-15000.00" } },
];

/** Net worth from 20,000 to 117,500 dollars. */
const netWorth: DateAndBalance[] = [
  { date: "2016-10-31", balance: { USD: "20000.00" } },
  { date: "2016-11-30", balance: { USD: "64000.00" } },
  { date: "2016-12-31", balance: { USD: "117500.00" } },
];

function renderIn(language: string, chart: "income" | "worth") {
  reader.language = language;
  render(
    <ThemeProvider defaultTheme="light">
      {chart === "income" ? (
        <SingleDateBalanceChart
          data={netProfit}
          interval="monthly"
          primarySeries="USD"
        />
      ) : (
        <LineChart data={netWorth} interval="monthly" primarySeries="USD" />
      )}
    </ThemeProvider>,
  );
  return yAxisLabels();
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
  reader.language = "en";
  vi.unstubAllGlobals();
});

const TENS = [7, 6, 5, 4, 3, 2, 1];

describe("Income Statement axis in the reader's language", () => {
  it("keeps English as it was", () => {
    expect(renderIn("en", "income")).toEqual([
      ...TENS.map((tens) => `-${tens}0.0k`),
      "0.0",
    ]);
  });

  it("writes German as Overview does", () => {
    // Before: -70.0k … -10.0k, 0.0.
    expect(renderIn("de", "income")).toEqual([
      ...TENS.map((tens) => `-${tens}0.000`),
      "0",
    ]);
  });

  it("writes Japanese in 万", () => {
    expect(renderIn("ja", "income")).toEqual([
      ...TENS.map((tens) => `-${tens}万`),
      "0",
    ]);
  });

  it("writes Persian digits with the minus in front", () => {
    const persian = (digit: number) => String.fromCharCode(0x06f0 + digit);
    expect(renderIn("fa", "income")).toEqual([
      ...TENS.map((tens) => `\u{200e}−${persian(tens)}۰\u{a0}هزار`),
      "۰",
    ]);
  });
});

describe("Balance Sheet axis in the reader's language", () => {
  it("writes German thousands as Overview does", () => {
    expect(renderIn("en", "worth")).toEqual([
      "16.0k",
      "20.0k",
      "40.0k",
      "60.0k",
      "80.0k",
      "100.0k",
      "120.0k",
      "129.3k",
    ]);
    cleanup();
    // Before: the English labels above.
    expect(renderIn("de", "worth")).toEqual([
      "16.000",
      "20.000",
      "40.000",
      "60.000",
      "80.000",
      "100.000",
      "120.000",
      "129.300",
    ]);
  });
});

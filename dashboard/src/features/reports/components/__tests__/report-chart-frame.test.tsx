import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EChartsOption } from "echarts";
import { CHART_PALETTE } from "@/common/lib/chart/color";
import { ReportChartFrame } from "../report-chart-frame";
import {
  createEmptyStatementChart,
  createStatementChartOption,
} from "../report-chart-option";

const { captureOption } = vi.hoisted(() => ({ captureOption: vi.fn() }));

vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: ({ option }: { option: EChartsOption }) => {
    captureOption(option);
    return null;
  },
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string) => key,
    i18n: { language: "en", dir: () => "ltr" },
  }),
}));

beforeEach(() => {
  captureOption.mockClear();
});

const tooltip = { trigger: "axis" } as const;
const series = [{ name: "USD", type: "bar", data: [1, 2] }] as const;

describe("createStatementChartOption", () => {
  it("frames a chart's own tooltip and series with the shared legend, grid, axes, colors and animation", () => {
    const option = createStatementChartOption({
      dates: ["2026-01-01", "2026-02-01"],
      language: "en",
      interval: "monthly",
      tooltip: { ...tooltip },
      legendData: ["USD", "EUR"],
      series: [...series],
      isDark: false,
    });

    expect(option.tooltip).toEqual({ trigger: "axis" });
    expect(option.legend).toEqual({ data: ["USD", "EUR"] });
    expect(option.grid).toMatchObject({ right: "24px" });
    expect(
      (option.xAxis as { axisLabel?: { hideOverlap?: boolean } }).axisLabel,
    ).toMatchObject({ hideOverlap: true });
    expect(option.yAxis).toBeDefined();
    expect(option.series).toEqual([{ name: "USD", type: "bar", data: [1, 2] }]);
    expect(option.color).toEqual([...CHART_PALETTE.light]);
    expect(option.animation).toBe(true);
    expect(option.animationDuration).toBe(1000);
    expect(option.animationEasing).toBe("cubicOut");
  });

  it("colors the series from the theme it is given (w5/1299)", () => {
    const colorsFor = (isDark: boolean) =>
      createStatementChartOption({
        dates: ["2026-01-01"],
        language: "en",
        tooltip: { ...tooltip },
        legendData: ["USD"],
        series: [...series],
        isDark,
      }).color;

    expect(colorsFor(true)).toEqual([...CHART_PALETTE.dark]);
    expect(colorsFor(false)).toEqual([...CHART_PALETTE.light]);
  });
});

describe("createEmptyStatementChart", () => {
  it("returns the empty option with no period data and no units", () => {
    expect(createEmptyStatementChart()).toEqual({
      chartOption: { series: [] },
      periodSeries: [],
      units: [],
    });
  });
});

describe("ReportChartFrame", () => {
  const frame = (props?: {
    labelledBy?: string;
    legendSelection?: Record<string, boolean>;
    onLegendSelectionChange?: (selected: Record<string, boolean>) => void;
  }) => (
    <ReportChartFrame
      interval="monthly"
      data={[{ date: "2026-01-01" }, { date: "2026-02-01" }]}
      chartOption={createStatementChartOption({
        dates: ["2026-01-01", "2026-02-01"],
        language: "en",
        interval: "monthly",
        tooltip: { ...tooltip },
        legendData: ["USD", "EUR"],
        series: [...series],
        isDark: false,
      })}
      units={["USD", "EUR"]}
      primarySeries="USD"
      periodSeries={[{ unit: "USD", values: ["1", "2"] }]}
      {...props}
    />
  );

  it("selects the primary unit alone by default", () => {
    render(frame());

    const legend = captureOption.mock.calls.at(-1)![0].legend as {
      selected: Record<string, boolean>;
    };
    expect(legend).toMatchObject({
      show: false,
      selectedMode: false,
      selected: { USD: true, EUR: false },
    });
    const controls = screen.getByRole("group", {
      name: "page.reports.chartUnits",
    });
    expect(
      within(controls)
        .getAllByRole("button")
        .map((button) => [
          button.textContent,
          button.getAttribute("aria-pressed"),
        ]),
    ).toEqual([
      ["USD", "true"],
      ["EUR", "false"],
    ]);
  });

  it("honors the owner's legend choice", () => {
    const onLegendSelectionChange = vi.fn();
    render(
      frame({
        legendSelection: { USD: false, EUR: true },
        onLegendSelectionChange,
      }),
    );

    const legend = captureOption.mock.calls.at(-1)![0].legend as {
      selected: Record<string, boolean>;
    };
    expect(legend.selected).toEqual({ USD: false, EUR: true });
    fireEvent.click(
      screen.getByRole("button", { name: "USD", pressed: false }),
    );
    expect(onLegendSelectionChange).toHaveBeenCalledWith({
      USD: true,
      EUR: true,
    });
  });

  it("reads the period data under the chart's heading, and hides it without one", () => {
    const { rerender } = render(frame({ labelledBy: "chart-title" }));
    expect(screen.getByRole("table")).toBeDefined();

    rerender(frame());
    expect(screen.queryByRole("table")).toBeNull();
  });
});

import {
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useImperativeHandle,
  forwardRef,
} from "react";
import { APP_DARK_CHART_THEME, APP_LIGHT_CHART_THEME, init } from "./runtime";
import type { ECharts } from "echarts/core";
import type { EChartsOption, LegendComponentOption } from "echarts";
import { useIsDarkTheme } from "@/common/providers/theme-provider";
import { LedgerPrintContext } from "@/common/providers/theme-provider/context";
import { useMediaQuery } from "@/common/hooks/use-media-query";
import { REDUCED_MOTION_QUERY } from "@/common/lib/motion";
import type { EChartsProps, EChartsRef } from "./types";

type ChartAnimation = boolean | "auto";

function configuredChartAnimation(chart: ECharts): ChartAnimation {
  const option = chart.getOption() as
    | { animation?: ChartAnimation }
    | undefined;
  return option?.animation ?? "auto";
}

function withChartAnimation(option: EChartsOption, animation: ChartAnimation) {
  // The ECharts runtime accepts "auto" for its default animation threshold,
  // although the public option type only declares booleans.
  return { ...option, animation } as EChartsOption;
}

function legendNames(legend: LegendComponentOption, option: EChartsOption) {
  const series = Array.isArray(option.series)
    ? option.series
    : option.series
      ? [option.series]
      : [];
  const data =
    legend.data ??
    series.flatMap<unknown>((item) =>
      item.type === "pie" && Array.isArray(item.data) && item.data.length
        ? item.data
        : typeof item.name === "string"
          ? [item.name]
          : [],
    );
  return new Set(
    data.flatMap((item) => {
      const name =
        typeof item === "string"
          ? item
          : item && typeof item === "object" && "name" in item
            ? item.name
            : undefined;
      return typeof name === "string" && name ? [name] : [];
    }),
  );
}

const ReactEChartsClientInner = forwardRef<EChartsRef, EChartsProps>(
  (
    {
      option,
      style = { height: "250px" },
      className,
      theme,
      showLoading = false,
      loadingOption,
      notMerge = false,
      lazyUpdate = false,
      silent = false,
      onLegendSelectChanged,
      onSurfaceClick,
    },
    ref,
  ) => {
    const chartRef = useRef<HTMLDivElement>(null);
    const chartInstanceRef = useRef<ECharts | null>(null);
    const appliedOptionRef = useRef<EChartsOption | null>(null);
    const appliedPrintRef = useRef(false);
    const configuredAnimationRef = useRef<ChartAnimation | undefined>(
      undefined,
    );
    const legendSelectionRef = useRef<{
      option: EChartsOption | null;
      selected: Array<Record<string, boolean>>;
    } | null>(null);
    const emitLegendSelect = useEffectEvent(
      (selected: Record<string, boolean>) => onLegendSelectChanged?.(selected),
    );
    const emitSurfaceClick = useEffectEvent(
      (chart: ECharts, point: [number, number]) =>
        onSurfaceClick?.(chart, point),
    );
    const isDark = useIsDarkTheme();
    const printing = useContext(LedgerPrintContext);
    const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY);
    const suppressAnimation = printing || reducedMotion;
    const readReducedMotion = useEffectEvent(() => reducedMotion);
    const resolvedTheme = printing
      ? APP_LIGHT_CHART_THEME
      : (theme ?? (isDark ? APP_DARK_CHART_THEME : APP_LIGHT_CHART_THEME));

    useEffect(() => {
      if (!chartRef.current) return;

      if (chartInstanceRef.current) {
        chartInstanceRef.current.dispose();
      }

      const chart = init(chartRef.current, resolvedTheme);
      chartInstanceRef.current = chart;
      configuredAnimationRef.current = undefined;
      chart.on("legendselectchanged", (event) =>
        emitLegendSelect(
          (event as { selected: Record<string, boolean> }).selected,
        ),
      );
      chart
        .getZr()
        .on("click", (event) =>
          emitSurfaceClick(chart, [event.offsetX, event.offsetY]),
        );

      return () => {
        if (chartInstanceRef.current) {
          const previous =
            chartInstanceRef.current.getOption() as EChartsOption;
          const legends = Array.isArray(previous.legend)
            ? previous.legend
            : previous.legend
              ? [previous.legend]
              : [];
          legendSelectionRef.current = {
            option: appliedOptionRef.current,
            selected: legends.map((legend) => ({ ...legend.selected })),
          };
          chartInstanceRef.current.dispose();
          chartInstanceRef.current = null;
        }
      };
    }, [resolvedTheme]);

    useEffect(() => {
      const chart = chartInstanceRef.current;
      if (!chart) return;
      const configuredAnimation = configuredAnimationRef.current;
      let nextOption = option;
      if (printing || readReducedMotion()) {
        // ECharts merges omitted options. Remember the configured value so
        // removing our override also restores the library's automatic default.
        configuredAnimationRef.current =
          option.animation ??
          (notMerge
            ? "auto"
            : (configuredAnimation ?? configuredChartAnimation(chart)));
        nextOption = { ...option, animation: false };
      } else if (configuredAnimation !== undefined) {
        nextOption = withChartAnimation(
          option,
          option.animation ?? (notMerge ? "auto" : configuredAnimation),
        );
        configuredAnimationRef.current = undefined;
      }
      chart.setOption(nextOption, {
        notMerge,
        lazyUpdate: !printing && lazyUpdate,
        silent,
      });
      const saved = legendSelectionRef.current;
      legendSelectionRef.current = null;
      const printChanged = appliedPrintRef.current !== printing;
      appliedPrintRef.current = printing;
      // Theme recreation may restore choices only for the same applied report.
      // Printing also rebuilds the option's colors for that report.
      if (saved && (saved.option === option || printChanged)) {
        const current = chart.getOption() as EChartsOption;
        const legends = Array.isArray(current.legend)
          ? current.legend
          : current.legend
            ? [current.legend]
            : [];
        legends.forEach((legend, legendIndex) => {
          if (legend.selectedMode === false) return;
          const names = legendNames(legend, current);
          Object.entries(saved.selected[legendIndex] ?? {}).forEach(
            ([name, selected]) => {
              if (!names.has(name)) return;
              chart.dispatchAction(
                {
                  type: selected ? "legendSelect" : "legendUnSelect",
                  name,
                  legendIndex,
                },
                { silent: true },
              );
            },
          );
        });
      }
      appliedOptionRef.current = option;
    }, [option, notMerge, lazyUpdate, silent, resolvedTheme, printing]);

    useEffect(() => {
      const chart = chartInstanceRef.current;
      if (!chart) return;
      const configuredAnimation = configuredAnimationRef.current;
      // For a preference-only change, merge just the motion setting so
      // ECharts keeps live legend choices and the reader's other chart state.
      if (suppressAnimation && configuredAnimation === undefined) {
        configuredAnimationRef.current = configuredChartAnimation(chart);
        chart.setOption({ animation: false }, { silent: true });
      } else if (!suppressAnimation && configuredAnimation !== undefined) {
        chart.setOption(withChartAnimation({}, configuredAnimation), {
          silent: true,
        });
        configuredAnimationRef.current = undefined;
      }
    }, [suppressAnimation]);

    useEffect(() => {
      if (!chartInstanceRef.current) return;
      if (showLoading) {
        chartInstanceRef.current.showLoading(loadingOption);
      } else {
        chartInstanceRef.current.hideLoading();
      }
    }, [showLoading, loadingOption, resolvedTheme]);

    useEffect(() => {
      const handleResize = () => {
        if (chartInstanceRef.current) {
          chartInstanceRef.current.resize();
        }
      };
      window.addEventListener("resize", handleResize);

      // A window resize is not the only thing that changes the chart's box: a
      // sidebar widening, a sibling collapsing or a grid reflow all resize the
      // container while the window stands still, and the canvas would keep its
      // stale width and spill out of its card. Observe the box itself.
      const container = chartRef.current;
      let observer: ResizeObserver | null = null;
      if (container && typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(handleResize);
        observer.observe(container);
      }

      return () => {
        window.removeEventListener("resize", handleResize);
        observer?.disconnect();
      };
    }, []);

    useImperativeHandle(ref, () => ({
      getEchartsInstance: () => chartInstanceRef.current || undefined,
      getEchartsInstanceAsync: async () => {
        return new Promise((resolve, reject) => {
          if (chartInstanceRef.current) {
            resolve(chartInstanceRef.current);
          } else {
            const maxRetries = 100;
            let retries = 0;
            const checkChart = () => {
              if (chartInstanceRef.current) {
                resolve(chartInstanceRef.current);
              } else if (retries >= maxRetries) {
                reject(new Error("Chart initialization timeout"));
              } else {
                retries++;
                setTimeout(checkChart, 10);
              }
            };
            checkChart();
          }
        });
      },
    }));

    // Canvas text takes its direction from the page, and in Persian a
    // weak leading minus then moved behind its number: "300.0-" on every
    // negative axis tick. The drawing surface (axes, legend, tooltip) is
    // left to right; the card around it keeps the page's direction (w4/1018).
    return <div ref={chartRef} dir="ltr" className={className} style={style} />;
  },
);

ReactEChartsClientInner.displayName = "ReactEChartsClientInner";

export const ReactEChartsClient = forwardRef<EChartsRef, EChartsProps>(
  (props, ref) => <ReactEChartsClientInner {...props} ref={ref} />,
);

ReactEChartsClient.displayName = "ReactEChartsClient";

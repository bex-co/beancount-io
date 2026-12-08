import { ReactNode } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { ErrorBoundary } from "react-error-boundary";
import { ColorTheme } from "@/types/theme-props";
import { useThemeStyle } from "@/common/hooks/use-theme-style";
import { useTranslations } from "@/common/hooks/use-translations";
import { fontSizes, space } from "@/common/theme";
import { LTR_PLOT } from "@/common/rtl";

/**
 * The furniture every d3 chart in this folder puts around its plot: the crash
 * guard, the not-enough-data placeholder, and the legend row.
 *
 * These were copy-pasted across the charts — the styles block alone was
 * byte-identical in two of them — so a change to the legend swatch or the
 * placeholder copy had to be made twice and silently drifted when it wasn't.
 * The plot itself deliberately stays in each chart: bars, step lines and net
 * lines are genuinely different drawings, and merging those would be the wrong
 * kind of sharing.
 */

/**
 * Height the legend row adds below the plot: its `paddingTop` (`space.sm`) plus
 * one line of `fontSizes.sm` label. A caller's skeleton has to include this or
 * the card grows by a legend's worth the moment data lands.
 */
export const LEGEND_HEIGHT = 26;

/** Plot insets shared by the bar charts, so their axes line up across screens. */
export const LEFT_PADDING = 50;
export const BOTTOM_PADDING = 30;
export const TOP_PADDING = 20;
export const AXIS_FONT_SIZE = 12;
const AXIS_LABEL_INSET = 4;
export const LABEL_FONT_SIZE = 13;

export const getChromeStyles = (theme: ColorTheme) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      ...LTR_PLOT,
    },
    yAxis: {
      ...LTR_PLOT,
      overflow: "hidden",
    },
    yAxisOverlay: {
      position: "absolute",
      top: 0,
      left: 0,
    },
    yAxisLabel: {
      position: "absolute",
      left: 0,
      color: theme.text01,
      textAlign: "right",
      includeFontPadding: false,
      textAlignVertical: "center",
    },
    // The scroll cue pinned to the plot's start edge (w21/1015). It draws no
    // fill of its own: the fade behind its chevron is painted in the card's
    // fill (`controlFill`), because a strip in the page's base colour read as a
    // box on the card, light and dark (w22/044).
    clipCue: {
      position: "absolute",
      top: 0,
      width: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    placeholder: {
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
    placeholderText: {
      fontSize: fontSizes.md,
      color: theme.black80,
      textAlign: "center",
    },
    legend: {
      flexDirection: "row",
      justifyContent: "center",
      alignItems: "center",
      flexWrap: "wrap",
      paddingTop: space.sm,
    },
    legendItem: {
      flexDirection: "row",
      alignItems: "center",
      marginHorizontal: space.md,
    },
    legendSwatch: {
      width: 10,
      height: 10,
      borderRadius: 2,
      marginEnd: space.xs,
    },
    // A dashed border on a zero-height view draws nothing on iOS, so a series
    // drawn as a line is marked in the legend by color, as the rest of the app
    // does.
    legendLine: {
      width: 14,
      height: 3,
      borderRadius: 2,
      marginEnd: space.xs,
    },
    legendText: {
      fontSize: fontSizes.sm,
      color: theme.black80,
    },
  });

type AxisTick = {
  /** Pixel y-coordinate on the chart's scale (the gridline's y). */
  y: number;
  /** Formatted tick string (may contain Unicode bidi isolates). */
  label: string;
};

/**
 * Y-axis tick labels drawn as native `<Text>` rather than `react-native-svg`
 * `<SvgText>` (w23-routine/283). On iOS, `RNSVGTSpan` treats zero-width bidi
 * isolate glyphs (`\u2066`/`\u2067`/`\u2069`, emitted by
 * `formatShortMoneyWithCurrency` for Persian compact ticks and Arabic-script
 * currency symbols) as emoji and paints an uncolored fallback `UILabel` slice
 * of the remaining string beside the tick. Native `<Text>` handles bidi
 * isolates directly in `theme.text01`.
 */
export function ChartYAxis({
  ticks,
  width,
  height,
  fontSize = AXIS_FONT_SIZE,
  overlay = false,
}: {
  ticks: AxisTick[];
  width: number;
  height: number;
  fontSize?: number;
  /**
   * Pin over the left edge of a single-SVG chart (`BarChartD3`); omit when the
   * axis is its own flex column beside a scrolling plot (`ScrollableAxisChart`).
   */
  overlay?: boolean;
}): JSX.Element {
  const styles = useThemeStyle(getChromeStyles);
  const tickHeight = fontSize + 4;
  const labelWidth = Math.max(0, width - AXIS_LABEL_INSET);

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.yAxis,
        overlay ? styles.yAxisOverlay : null,
        { width, height },
      ]}
    >
      {ticks.map((tick, i) => (
        <Text
          key={`y-${i}`}
          allowFontScaling={false}
          numberOfLines={1}
          style={[
            styles.yAxisLabel,
            {
              top: tick.y - tickHeight / 2,
              width: labelWidth,
              height: tickHeight,
              lineHeight: tickHeight,
              fontSize,
            },
          ]}
        >
          {tick.label}
        </Text>
      ))}
    </View>
  );
}

/** Shown in place of the plot when there is nothing to draw. */
export function ChartPlaceholder({
  height,
  label,
}: {
  height: number;
  /** Overrides the default "not enough data" copy (e.g. a range with no flows). */
  label?: string;
}): JSX.Element {
  const styles = useThemeStyle(getChromeStyles);
  const { t } = useTranslations();
  // Key only the Text so iOS re-measures wrapped copy across a live text-size
  // change instead of keeping its first width and clipping (w23-routine/247).
  const { fontScale } = useWindowDimensions();
  return (
    <View style={[styles.placeholder, { minHeight: height }]}>
      <Text key={`placeholder-${fontScale}`} style={styles.placeholderText}>
        {label ?? t("notEnoughChartData")}
      </Text>
    </View>
  );
}

/** One legend entry: a colored mark and its label. */
export function LegendItem({
  color,
  label,
  mark = "swatch",
}: {
  color: string;
  label: string;
  /** `line` for series drawn as a stroke, `swatch` for filled bars. */
  mark?: "swatch" | "line";
}): JSX.Element {
  const styles = useThemeStyle(getChromeStyles);
  // The label keeps its first native measurement across a live text-size
  // change and clips (w22/008); keying it remounts only the Text.
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.legendItem}>
      <View
        style={[
          mark === "line" ? styles.legendLine : styles.legendSwatch,
          { backgroundColor: color },
        ]}
      />
      <Text key={fontScale} style={styles.legendText}>
        {label}
      </Text>
    </View>
  );
}

/** The legend row itself. */
export function ChartLegend({
  children,
}: {
  children: ReactNode;
}): JSX.Element {
  const styles = useThemeStyle(getChromeStyles);
  return <View style={styles.legend}>{children}</View>;
}

/**
 * Collapses a chart to nothing if it throws.
 *
 * A chart is decoration around a number the user can read elsewhere, so a bad
 * series must not take the screen down with it. Every chart in this folder had
 * its own identical copy of this.
 */
export function ChartErrorBoundary({
  children,
}: {
  children: ReactNode;
}): JSX.Element {
  return (
    <ErrorBoundary
      fallback={null}
      onError={(error) => {
        console.error(error);
      }}
    >
      {children}
    </ErrorBoundary>
  );
}

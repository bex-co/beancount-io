import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { scaleLinear } from "d3-scale";
import { themes } from "../../theme/palette";
import { space } from "../../theme/spacing";
import { fontSizes } from "../../theme/typography";
import { setNumberLocale } from "../../number-locale";
import { formatShortMoneyWithCurrency } from "../../number-utils";
import { barChartValueDomain } from "../bar-chart-domain";
import { restingBarRect } from "../bar-geometry";
import { barChartLayout } from "../bar-chart-layout";
import { hasClippedStart, wasAtEnd } from "../scroll-cue";

/**
 * w23-routine/283: on iOS, `react-native-svg`'s `RNSVGTSpan` treats zero-width
 * bidi isolate glyphs (`\u2066`/`\u2067`/`\u2069`) as Unicode emoji and paints
 * an uncolored fallback `UILabel` slice of the remaining string beside the
 * tick (rendering `ر$۴ هزار`–`ر$۱ هزار` in Persian Reports). Chart y-axis ticks
 * now render as native `<Text>` via `ChartYAxis` in `theme.text01`.
 */
type ElementNode = {
  type: unknown;
  key: unknown;
  props: Record<string, any>;
  children: (ElementNode | string | number)[];
};

type ThemeMode = "light" | "dark";

const react = {
  createElement: (
    type: unknown,
    props: Record<string, any> | null,
    ...children: any[]
  ): ElementNode => {
    const { key, ...rest } = props ?? {};
    return {
      type,
      key,
      props: rest,
      children: children
        .flat(Infinity)
        .filter(
          (child) => child !== null && child !== false && child !== undefined,
        ),
    };
  },
  useRef: <T>(initial: T) => ({ current: initial }),
  useState: <T>(initial: T) => [initial, () => {}],
};

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  return typeof style === "object" ? (style as Record<string, unknown>) : {};
}

function renderTree(node: unknown): ElementNode {
  if (typeof node !== "object" || node === null) {
    throw new Error(`Expected element node, got ${String(node)}`);
  }
  const el = node as ElementNode;
  if (typeof el.type === "function") {
    return renderTree(
      (el.type as (props: Record<string, any>) => unknown)({
        ...el.props,
        children: el.children,
      }),
    );
  }
  return {
    ...el,
    children: el.children.map((child) =>
      typeof child === "object" && child !== null ? renderTree(child) : child,
    ),
  };
}

function findAll(
  node: ElementNode,
  predicate: (el: ElementNode) => boolean,
): ElementNode[] {
  const out: ElementNode[] = [];
  if (predicate(node)) out.push(node);
  for (const child of node.children) {
    if (typeof child === "object" && child !== null) {
      out.push(...findAll(child, predicate));
    }
  }
  return out;
}

function textOf(node: ElementNode): string {
  return node.children
    .map((child) => (typeof child === "object" ? textOf(child) : String(child)))
    .join("");
}

function transpileAndRun(
  filePath: string,
  modules: Record<string, unknown>,
): Record<string, any> {
  const transpiled = ts.transpileModule(fs.readFileSync(filePath, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;

  const exports: Record<string, any> = {};
  vm.runInNewContext(transpiled, {
    exports,
    React: react,
    require(id: string) {
      if (id in modules) return modules[id];
      throw new Error(
        `Unexpected require in ${path.basename(filePath)}: ${id}`,
      );
    },
  });
  return exports;
}

function loadCharts(options: { locale: string; mode: ThemeMode }) {
  const colorTheme = themes[options.mode].colorTheme;
  const reactNative = {
    ScrollView: "ScrollView",
    StyleSheet: {
      create: <T>(styles: T) => styles,
      absoluteFill: {
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
      },
    },
    Text: "Text",
    View: "View",
    useWindowDimensions: () => ({
      width: 390,
      height: 844,
      scale: 3,
      fontScale: 1,
    }),
  };
  const svgModule = {
    __esModule: true,
    default: "Svg",
    Defs: "Defs",
    G: "G",
    Line: "Line",
    LinearGradient: "LinearGradient",
    Rect: "Rect",
    Stop: "Stop",
    Text: "SvgText",
  };
  const sharedModules: Record<string, unknown> = {
    react: { __esModule: true, default: react, ...react },
    "react-native": reactNative,
    "react-native-svg": svgModule,
    "react-error-boundary": {
      ErrorBoundary: ({ children }: { children: ElementNode[] }) => children[0],
    },
    "react-native-gesture-handler": {
      GestureDetector: "GestureDetector",
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "d3-scale": { scaleLinear },
    "@/common/theme": {
      fontSizes,
      space,
      useTheme: () => ({ colorTheme }),
    },
    "@/common/hooks/use-theme-style": {
      useThemeStyle: <T>(factory: (theme: unknown) => T) => factory(colorTheme),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string) => key,
        locale: options.locale,
      }),
    },
    "@/common/rtl": { LTR_PLOT: { direction: "ltr" } },
    "@/common/number-utils": { formatShortMoneyWithCurrency },
    "@/common/horizontal-swipe-owner": {
      useHorizontalSwipeOwnerGesture: () => ({}),
    },
    "@/common/screen-util": { contentPadding: 20 },
    "./scroll-cue": { hasClippedStart, wasAtEnd },
    "./use-chart-width": {
      useChartWidth: () => ({ width: 350, onLayout: () => {} }),
    },
    "./animated-bar": { AnimatedBar: "AnimatedBar" },
    "./use-entrance-progress": {
      useEntranceProgress: () => ({ value: 1 }),
    },
    "./bar-chart-domain": { barChartValueDomain },
    "./bar-geometry": { restingBarRect },
    "./bar-chart-layout": { barChartLayout },
  };

  const chartChrome = transpileAndRun(
    path.join(__dirname, "..", "chart-chrome.tsx"),
    sharedModules,
  );
  const withChrome = { ...sharedModules, "./chart-chrome": chartChrome };

  const scrollable = transpileAndRun(
    path.join(__dirname, "..", "scrollable-axis-chart.tsx"),
    withChrome,
  );
  const barChart = transpileAndRun(
    path.join(__dirname, "..", "bar-chart-d3.tsx"),
    withChrome,
  );

  return {
    colorTheme,
    ChartYAxis: chartChrome.ChartYAxis,
    ScrollableAxisChart: scrollable.ScrollableAxisChart,
    BarChartD3: barChart.BarChartD3,
  };
}

describe("chart y-axis rendering (w23-routine/283)", () => {
  it("ScrollableAxisChart renders Persian compact ticks as native Text, never SvgText, in Light and Dark mode", () => {
    setNumberLocale("fa");
    try {
      for (const mode of ["light", "dark"] as const) {
        const { ScrollableAxisChart, colorTheme } = loadCharts({
          locale: "fa",
          mode,
        });
        const yTicks = [-2000, 0, 1000, 2000, 3000, 4000];
        const yScale = scaleLinear().domain([-2000, 4000]).range([190, 20]);
        const axisWidth = 84;
        const tree = renderTree(
          react.createElement(ScrollableAxisChart, {
            chartHeight: 220,
            plotWidth: 280,
            yTicks,
            yScale,
            currency: "USD",
            axisWidth,
            accessibilityLabel: "Income and expenses summary",
            legend: null,
            children: null,
          }),
        );

        // Zero SvgText nodes anywhere in ScrollableAxisChart's shell.
        expect(findAll(tree, (el) => el.type === "SvgText")).toEqual([]);

        // All ticks render as native Text in theme.text01, keeping bidi isolates intact.
        const labels = findAll(tree, (el) => el.type === "Text");
        expect(labels.map(textOf)).toEqual([
          "\u2066-$۲\u2069 هزار",
          "$۰",
          "\u2066$۱\u2069 هزار",
          "\u2066$۲\u2069 هزار",
          "\u2066$۳\u2069 هزار",
          "\u2066$۴\u2069 هزار",
        ]);
        for (let i = 0; i < labels.length; i++) {
          const label = labels[i];
          const style = flattenStyle(label.props.style);
          expect(label.props.allowFontScaling).toBe(false);
          expect(label.props.numberOfLines).toBe(1);
          expect(style.color).toBe(colorTheme.text01);
          expect(style.fontSize).toBe(12);
          expect(style.textAlign).toBe("right");
          expect(style.width).toBe(axisWidth - 4);
          // Vertically centered on the gridline yScale(tick).
          expect(
            (style.top as number) + (style.height as number) / 2,
          ).toBeCloseTo(yScale(yTicks[i]), 5);
        }

        // The axis container is non-interactive, hidden from VoiceOver/TalkBack,
        // and pinned LTR so textAlign:"right" stays on the plot edge in RTL.
        const axisContainer = findAll(
          tree,
          (el) =>
            el.type === "View" &&
            el.props.pointerEvents === "none" &&
            el.props.accessibilityElementsHidden === true,
        )[0];
        expect(axisContainer !== undefined).toBe(true);
        expect(axisContainer.props.importantForAccessibility).toBe(
          "no-hide-descendants",
        );
        const containerStyle = flattenStyle(axisContainer.props.style);
        expect(containerStyle.direction).toBe("ltr");
        expect(containerStyle.width).toBe(axisWidth);
        expect(containerStyle.height).toBe(220);

        // Parent keeps the single summarizing accessibilityLabel.
        const accessibleRoot = findAll(
          tree,
          (el) => el.type === "View" && el.props.accessible === true,
        )[0];
        expect(accessibleRoot.props.accessibilityLabel).toBe(
          "Income and expenses summary",
        );
      }
    } finally {
      setNumberLocale("en");
    }
  });

  it("BarChartD3 renders y-axis ticks as an overlay native Text column and keeps x-axis labels in SvgText", () => {
    setNumberLocale("fa");
    try {
      for (const mode of ["light", "dark"] as const) {
        const { BarChartD3, colorTheme } = loadCharts({
          locale: "fa",
          mode,
        });
        const tree = renderTree(
          react.createElement(BarChartD3, {
            labels: ["JUL", "AUG"],
            numbers: [2000, 4000],
            currency: "USD",
            accessibilityLabel: "Spending summary",
          }),
        );

        // Only x-axis month labels remain in SvgText — never y-axis ticks.
        const svgTexts = findAll(tree, (el) => el.type === "SvgText");
        expect(svgTexts.map(textOf)).toEqual(["JUL", "AUG"]);
        for (const node of svgTexts) {
          expect(textOf(node).includes("\u2066")).toBe(false);
          expect(textOf(node).includes("\u2069")).toBe(false);
        }

        // Y-axis ticks render as native Text with Persian compact isolates and theme color.
        const yLabels = findAll(tree, (el) => el.type === "Text");
        const yTexts = yLabels.map(textOf);
        expect(yLabels.length >= 4).toBe(true);
        expect(yTexts.includes("$۰")).toBe(true);
        expect(yTexts.includes("\u2066$۴\u2069 هزار")).toBe(true);
        for (const label of yLabels) {
          const style = flattenStyle(label.props.style);
          expect(label.props.allowFontScaling).toBe(false);
          expect(style.color).toBe(colorTheme.text01);
          expect(style.textAlign).toBe("right");
          expect(style.fontSize).toBe(12);
        }

        // Overlay container pins LTR over [0, axisWidth].
        const overlay = findAll(
          tree,
          (el) =>
            el.type === "View" &&
            el.props.pointerEvents === "none" &&
            el.props.accessibilityElementsHidden === true,
        )[0];
        expect(overlay !== undefined).toBe(true);
        const overlayStyle = flattenStyle(overlay.props.style);
        expect(overlayStyle.position).toBe("absolute");
        expect(overlayStyle.top).toBe(0);
        expect(overlayStyle.left).toBe(0);
        expect(overlayStyle.direction).toBe("ltr");
      }
    } finally {
      setNumberLocale("en");
    }
  });

  it("handles English LTR ticks and Arabic-script currency isolates (KWD) without SvgText", () => {
    setNumberLocale("en");
    const { ScrollableAxisChart } = loadCharts({ locale: "en", mode: "light" });
    const yScale = scaleLinear().domain([0, 4000]).range([190, 20]);

    const enTree = renderTree(
      react.createElement(ScrollableAxisChart, {
        chartHeight: 220,
        plotWidth: 280,
        yTicks: [0, 1000, 2000, 3000, 4000],
        yScale,
        currency: "USD",
        axisWidth: 50,
        accessibilityLabel: "EN summary",
        legend: null,
        children: null,
      }),
    );
    expect(findAll(enTree, (el) => el.type === "SvgText")).toEqual([]);
    expect(findAll(enTree, (el) => el.type === "Text").map(textOf)).toEqual([
      "$0",
      "$1K",
      "$2K",
      "$3K",
      "$4K",
    ]);

    const kwdTree = renderTree(
      react.createElement(ScrollableAxisChart, {
        chartHeight: 220,
        plotWidth: 280,
        yTicks: [-1500, 0, 1500],
        yScale: scaleLinear().domain([-1500, 1500]).range([190, 20]),
        currency: "KWD",
        axisWidth: 90,
        accessibilityLabel: "KWD summary",
        legend: null,
        children: null,
      }),
    );
    expect(findAll(kwdTree, (el) => el.type === "SvgText")).toEqual([]);
    const kwdLabels = findAll(kwdTree, (el) => el.type === "Text").map(textOf);
    expect(kwdLabels[0].includes("\u2067")).toBe(true);
    expect(kwdLabels[0].includes("\u2069")).toBe(true);
  });
});

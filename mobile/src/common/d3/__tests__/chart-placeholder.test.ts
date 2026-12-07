import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { themes } from "../../theme/palette";
import { space } from "../../theme/spacing";
import { fontSizes } from "../../theme/typography";

// w23-routine/247: ChartPlaceholder renders inside `<DashboardCard bleed>`, so
// without horizontal padding, centered alignment, `minHeight`, and a `fontScale`
// key on its Text, wrapped empty-chart copy touched the card border and clipped
// off the right edge after a live Dynamic Type increase to AX2.
type ElementNode = {
  type: unknown;
  key: unknown;
  props: Record<string, any>;
  children: (ElementNode | string)[];
};

let currentFontScale = 1;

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
        .flat()
        .filter(
          (child) => child !== null && child !== false && child !== undefined,
        ),
    };
  },
};

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  return typeof style === "object" ? (style as Record<string, unknown>) : {};
}

function loadChartChrome() {
  const filePath = path.join(__dirname, "..", "chart-chrome.tsx");
  const transpiled = ts.transpileModule(fs.readFileSync(filePath, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;

  const exports: Record<string, any> = {};
  const modules: Record<string, unknown> = {
    react: { __esModule: true, default: react, ...react },
    "react-native": {
      StyleSheet: { create: <T>(styles: T) => styles },
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({
        width: 390,
        height: 844,
        scale: 3,
        fontScale: currentFontScale,
      }),
    },
    "react-error-boundary": { ErrorBoundary: "ErrorBoundary" },
    "@/common/hooks/use-theme-style": {
      useThemeStyle: <T>(factory: (theme: unknown) => T) =>
        factory(themes.light.colorTheme),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string) => `t:${key}`,
      }),
    },
    "@/common/theme": { fontSizes, space },
    "@/common/rtl": { LTR_PLOT: { direction: "ltr" } },
  };

  vm.runInNewContext(transpiled, {
    exports,
    React: react,
    require(id: string) {
      if (id in modules) return modules[id];
      throw new Error(`Unexpected require in chart-chrome.tsx: ${id}`);
    },
  });

  return exports as {
    ChartPlaceholder: (props: {
      height: number;
      label?: string;
    }) => ElementNode;
  };
}

describe("ChartPlaceholder (w23-routine/247)", () => {
  const { ChartPlaceholder } = loadChartChrome();

  it("pads and centers wrapped copy inside bleed cards and uses minHeight", () => {
    currentFontScale = 1;
    const label =
      "No cash flow in this range\nNot in total: 12.00 EUR (Dividends)";
    const container = ChartPlaceholder({ height: 220, label });

    expect(container.type).toBe("View");
    const containerStyle = flattenStyle(container.props.style);
    expect(containerStyle.paddingHorizontal).toBe(space.lg);
    expect(containerStyle.paddingVertical).toBe(space.md);
    expect(containerStyle.minHeight).toBe(220);
    expect(containerStyle.height).toBe(undefined);

    const text = container.children[0] as ElementNode;
    expect(text.type).toBe("Text");
    const textStyle = flattenStyle(text.props.style);
    expect(textStyle.textAlign).toBe("center");
    expect(text.children).toEqual([label]);
  });

  it("remounts only the Text when fontScale changes live", () => {
    currentFontScale = 1;
    const atDefault = ChartPlaceholder({ height: 220, label: "Empty" });
    currentFontScale = 2;
    const atAx2 = ChartPlaceholder({ height: 220, label: "Empty" });

    expect(atDefault.key).toBe(undefined);
    expect(atAx2.key).toBe(undefined);

    const defaultText = atDefault.children[0] as ElementNode;
    const ax2Text = atAx2.children[0] as ElementNode;
    expect(defaultText.key).toBe("placeholder-1");
    expect(ax2Text.key).toBe("placeholder-2");
    expect(defaultText.key === ax2Text.key).toBe(false);
  });

  it("falls back to the default notEnoughChartData copy when label is omitted", () => {
    currentFontScale = 1;
    const container = ChartPlaceholder({ height: 200 });
    const text = container.children[0] as ElementNode;
    expect(text.children).toEqual(["t:notEnoughChartData"]);
  });
});

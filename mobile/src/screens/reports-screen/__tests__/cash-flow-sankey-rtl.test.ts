import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as bidi from "../../../common/bidi";
import * as numberLocale from "../../../common/number-locale";

/**
 * w23-routine/302: in Persian RTL, `CashFlowSankey` applied `LTR_PLOT` to its
 * outer container instead of scoping it to `<Svg>`, pinning
 * `sankey-unlabeled-nodes` to the physical left and rendering `<ChartLegend>`
 * left-to-right beneath `IncomeExpenseBarChart`'s mirrored RTL legend.
 */
type ElementNode = {
  type: unknown;
  key: unknown;
  props: Record<string, any>;
  children: (ElementNode | string | number)[];
};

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
  useMemo: <T>(fn: () => T) => fn(),
  useState: <T>(initial: T) => [
    typeof initial === "function" ? (initial as () => T)() : initial,
    () => {},
  ],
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

function findWithAncestors(
  node: ElementNode,
  predicate: (el: ElementNode) => boolean,
  ancestors: ElementNode[] = [],
): { node: ElementNode; ancestors: ElementNode[] }[] {
  const out: { node: ElementNode; ancestors: ElementNode[] }[] = [];
  if (predicate(node)) {
    out.push({ node, ancestors });
  }
  const nextAncestors = [...ancestors, node];
  for (const child of node.children) {
    if (typeof child === "object" && child !== null) {
      out.push(...findWithAncestors(child, predicate, nextAncestors));
    }
  }
  return out;
}

function textOf(node: ElementNode): string {
  return node.children
    .map((child) => (typeof child === "object" ? textOf(child) : String(child)))
    .join("");
}

function hasDirectionLtr(nodes: ElementNode[]): boolean {
  return nodes.some((el) => flattenStyle(el.props.style).direction === "ltr");
}

/** `smallNodes`: the name and amount of each node too short for a label. */
function loadCashFlowSankey(smallNodes: [string, string][], locale = "en") {
  const filePath = path.join(
    __dirname,
    "..",
    "components",
    "cash-flow-sankey.tsx",
  );
  const transpiled = ts.transpileModule(fs.readFileSync(filePath, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;

  const modules: Record<string, unknown> = {
    react: { __esModule: true, default: react, ...react },
    "react-native": {
      StyleSheet: { create: <T>(styles: T) => styles },
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    },
    "react-native-svg": {
      __esModule: true,
      default: "Svg",
      Path: "Path",
      Rect: "Rect",
      Text: "SvgText",
    },
    "react-native-reanimated": {
      __esModule: true,
      default: { createAnimatedComponent: (component: unknown) => component },
      useAnimatedProps: (fn: () => unknown) => fn,
    },
    "d3-sankey": {
      sankey: () => {
        const layout: any = (input: { nodes: any[]; links: any[] }) => {
          const nodes = input.nodes.map((node, index) => ({
            ...node,
            x0: 80 + index * 100,
            x1: 96 + index * 100,
            y0: 10,
            y1: 50,
          }));
          const links = input.links.map((link) => ({
            ...link,
            source: nodes[0],
            target: nodes[1],
            width: 10,
            y0: 30,
            y1: 30,
          }));
          return { nodes, links };
        };
        layout.nodeId = () => layout;
        layout.nodeWidth = () => layout;
        layout.nodePadding = () => layout;
        layout.iterations = () => layout;
        layout.extent = () => layout;
        return layout;
      },
    },
    "@/common/theme": {
      fontSizes: { xs: 11 },
      gutter: 16,
      space: { xs: 4, sm: 8, md: 12 },
      useTheme: () => ({
        colorTheme: {
          black80: "#333333",
          controlFill: "#ffffff",
          error: "#d93025",
          information: "#1a73e8",
          success: "#188038",
          text01: "#111111",
        },
      }),
    },
    "@/common/hooks/use-theme-style": {
      useThemeStyle: <T>(factory: (theme: unknown) => T) =>
        factory({
          black80: "#333333",
          controlFill: "#ffffff",
          error: "#d93025",
          information: "#1a73e8",
          success: "#188038",
          text01: "#111111",
        }),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale }),
    },
    "@/common/number-locale": numberLocale,
    "@/common/hooks/use-ledger-root-names": {
      useLedgerRootNames: () => ({}),
    },
    "@/common/bidi": bidi,
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      LTR_PLOT: { direction: "ltr" },
      isRtlLocale: (tag: string) => tag === "fa",
    },
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
    "@/common/d3/chart-chrome": {
      ChartErrorBoundary: ({ children }: { children: ElementNode[] }) =>
        children[0],
      ChartLegend: "ChartLegend",
      ChartPlaceholder: "ChartPlaceholder",
      LEGEND_HEIGHT: 26,
      LegendItem: "LegendItem",
    },
    "@/common/d3/use-entrance-progress": {
      useEntranceProgress: () => ({ value: 1 }),
    },
    "../selectors/sankey-data": {
      transformToSankeyData: () => ({
        nodes: [
          { id: "income:salary", label: "Salary", role: "source", value: 5000 },
          { id: "cash-flow", label: "Cash flow", role: "hub", value: 5000 },
          { id: "savings", label: "Savings", role: "savings", value: 1000 },
        ],
        links: [{ source: "income:salary", target: "cash-flow", value: 5000 }],
        totalIncome: 5000,
        totalExpenses: 4000,
      }),
      fitSankeyLabel: (text: string) => text,
      sankeyLabelLines: (text: string) => [text],
      sankeyColorForRole: () => "#000000",
      sankeyLegendRoles: () => ["source", "savings"],
      cashFlowChartSummary: () => "Cash flow summary",
      unlabeledNodeNotes: (
        _nodes: unknown,
        _currency: string,
        _minHeight: number,
        isolate = (text: string) => text,
      ) => smallNodes.map(([name, amount]) => `${name} ${isolate(amount)}`),
    },
  };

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
  return exports.CashFlowSankey;
}

describe("CashFlowSankey RTL direction scoping (w23-routine/302)", () => {
  it("scopes LTR_PLOT to the View wrapping Svg, leaving the root, unlabeled footnote, and ChartLegend free to mirror", () => {
    const CashFlowSankey = loadCashFlowSankey([
      ["Other (هزینه)", "۳۷٫۰۰ MUSD"],
      ["Food", "۱۲٫۰۰ MUSD"],
    ]);
    const tree = renderTree(
      react.createElement(CashFlowSankey, {
        income: [],
        expenses: [],
        currency: "MUSD",
      }),
    );

    expect(tree.type).toBe("View");
    expect(flattenStyle(tree.props.style).direction).toBe(undefined);

    const svgs = findWithAncestors(tree, (el) => el.type === "Svg");
    expect(svgs.length).toBe(1);
    expect(hasDirectionLtr(svgs[0].ancestors)).toBe(true);

    const footnotes = findWithAncestors(
      tree,
      (el) =>
        el.type === "Text" && el.props.testID === "sankey-unlabeled-nodes",
    );
    expect(footnotes.length).toBe(1);
    expect(
      hasDirectionLtr([...footnotes[0].ancestors, footnotes[0].node]),
    ).toBe(false);
    expect(flattenStyle(footnotes[0].node.props.style).textAlign).toBe("left");

    const legends = findWithAncestors(tree, (el) => el.type === "ChartLegend");
    expect(legends.length).toBe(1);
    expect(hasDirectionLtr([...legends[0].ancestors, legends[0].node])).toBe(
      false,
    );
  });

  const render = (smallNodes: [string, string][], locale: string) => {
    const tree = renderTree(
      react.createElement(loadCashFlowSankey(smallNodes, locale), {
        income: [],
        expenses: [],
        currency: "USD",
      }),
    );
    const [footnote] = findWithAncestors(
      tree,
      (el) =>
        el.type === "Text" && el.props.testID === "sankey-unlabeled-nodes",
    );
    return {
      line: textOf(footnote.node),
      spoken: String(tree.props.accessibilityLabel),
    };
  };

  // w23-routine/391: Persian joins them with "، ", since a middle dot after an
  // amount's digits read as its zero `۰`. w23-routine/589: with every part in
  // an isolate the line had no direction of its own, so it ran from left to
  // right and a wrapped amount stood under another name; U+200F sets it.
  it("runs the Persian line from right to left, each part and amount isolated", () => {
    expect(
      render(
        [
          ["خدمات-درمانی", "$۲۵۵٫۰۰"],
          ["Transport", "۱۲٫۰۰ MUSD"],
        ],
        "fa",
      ).line,
    ).toBe(
      "\u200F\u2068خدمات-درمانی \u2066$۲۵۵٫۰۰\u2069\u2069، \u2068Transport \u2066۱۲٫۰۰ MUSD\u2069\u2069",
    );
    // One part alone is not isolated, and its Latin name would set the line.
    expect(render([["Transport", "$۱۲٫۰۰"]], "fa").line).toBe(
      "\u200FTransport \u2066$۱۲٫۰۰\u2069",
    );
  });

  it("gives an English line no direction mark, also over right-to-left names", () => {
    expect(
      render(
        [
          ["Food", "$356.00"],
          ["Transport", "$120.00"],
        ],
        "en",
      ).line,
    ).toBe("Food \u2066$356.00\u2069 · Transport \u2066$120.00\u2069");
    expect(
      render(
        [
          ["תחבורה", "$144.00"],
          ["Other", "$277.50"],
        ],
        "en",
      ).line,
    ).toBe(
      "\u2068תחבורה \u2066$144.00\u2069\u2069 · \u2068Other \u2066$277.50\u2069\u2069",
    );
  });

  it("speaks the same names and amounts without direction marks", () => {
    expect(
      render(
        [
          ["خدمات-درمانی", "$۲۵۵٫۰۰"],
          ["سایر", "$۲۷۷٫۵۰"],
        ],
        "fa",
      ).spoken,
    ).toBe("Cash flow summary خدمات-درمانی $۲۵۵٫۰۰، سایر $۲۷۷٫۵۰.");
  });
});

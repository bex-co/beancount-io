import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../common/theme/dynamic-type";
import { fontSizes } from "../../../common/theme/typography";
import {
  gutter,
  sectionHeaderPaddingVertical,
  space,
} from "../../../common/theme/spacing";

// Executes the real DateSectionHeader and inspects its resolved layout after
// the header and its date report their widths, as they do on the device. At
// the default text size a day that moved USD and an 18-decimal ETH amount ran
// its total into the date and its "7 ETH" off the screen (w23-routine/337).
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let fontScale = 1;
// One mounted header: state persists across renders, as a re-render after
// `onLayout` does on the device.
let slots: unknown[] = [];
let cursor = 0;
const react = {
  useState: (initial: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (next: unknown) => (slots[index] = next)];
  },
  useCallback: (fn: unknown) => fn,
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false && child !== ""),
  }),
};

function load(): (props: Record<string, unknown>) => Node {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "date-section-header.tsx"),
      "utf8",
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const modules: Record<string, unknown> = {
    react: { __esModule: true, default: react, ...react },
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale }),
    },
    "@/common/hooks": { useThemeStyle: (fn: any) => fn({}) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string, values: { date: string; total: string }) =>
          `${key}: ${values.date}, ${values.total}`,
      }),
    },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "@/common/theme": {
      fontSizes,
      fontWeights: {},
      gutter,
      sectionHeaderPaddingVertical,
      space,
    },
    "@/common/theme/dynamic-type": dynamicType,
    "@/components/amount-text": { AmountText: "AmountText" },
  };
  vm.runInNewContext(source, {
    exports,
    require: (id: string) => modules[id],
  });
  return exports.DateSectionHeader;
}

const flat = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flat))
    : style && typeof style === "object"
      ? (style as Record<string, unknown>)
      : {};
function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object") return [];
  const element = node as Node;
  return (match(element) ? [element] : []).concat(
    ...element.children.map((child) => findAll(child, match)),
  );
}
const textOf = (node: Node): string =>
  node.children
    .map((child) => (typeof child === "string" ? child : textOf(child as Node)))
    .join("");

const DateSectionHeader = load();
const DATE = "September 12, 2026";
// The date's line on the iPhone 17e at Large (13 pt, medium): 126.1 pt.
const DATE_WIDTH = 126;
const FIXTURE_TOTAL = "+$2,550.60 · +0.002345678901234567 ETH";
const ETH_TOTAL = "+0.002345678901234567 ETH";

function render(props: Record<string, unknown>): Node {
  cursor = 0;
  return DateSectionHeader(props);
}

/**
 * Mounts the header, reports the given widths (the header's own `onLayout`
 * and the date's lines from `onTextLayout`), and returns the re-render.
 */
function laidOut(
  total: string | undefined,
  {
    width = 390,
    dateLines = [DATE_WIDTH],
  }: { width?: number; dateLines?: number[] } = {},
): Node {
  slots = [];
  const first = render({ displayDate: DATE, total });
  first.props.onLayout({ nativeEvent: { layout: { width, height: 32 } } });
  const date = findAll(first, (node) => node.type === "Text")[0];
  date.props.onTextLayout({
    nativeEvent: { lines: dateLines.map((line) => ({ width: line })) },
  });
  return render({ displayDate: DATE, total });
}

const isStacked = (header: Node) =>
  flat(header.props.style).flexDirection === "column";

afterEach(() => {
  fontScale = 1;
  slots = [];
});

describe("DateSectionHeader total beside the date", () => {
  it("moves a total too wide to sit beside the date to its own end-aligned line at the default size", () => {
    const header = laidOut(FIXTURE_TOTAL);
    expect(isStacked(header)).toBe(true);
    const [date] = findAll(header, (node) => node.type === "Text");
    const [amount] = findAll(header, (node) => node.type === "AmountText");
    expect(textOf(date)).toBe(DATE);
    expect(textOf(amount)).toBe(FIXTURE_TOTAL);
    expect(flat(amount.props.style).alignSelf).toBe("flex-end");
    // Still one heading that reads the day with its whole total.
    expect(header.props.accessibilityRole).toBe("header");
    expect(header.props.accessibilityLabel).toBe(
      `dateSectionHeaderTotal: ${DATE}, ${FIXTURE_TOTAL}`,
    );
  });

  it("keeps one row for totals that fit beside the date", () => {
    for (const total of ["+$2,550.60", ETH_TOTAL, "-$4,500.00"]) {
      const header = laidOut(total);
      expect(isStacked(header)).toBe(false);
      const [amount] = findAll(header, (node) => node.type === "AmountText");
      expect(flat(amount.props.style).alignSelf).toBe(undefined);
    }
  });

  it("keeps one row until both the header and its date are measured", () => {
    slots = [];
    expect(isStacked(render({ displayDate: DATE, total: FIXTURE_TOTAL }))).toBe(
      false,
    );
    expect(isStacked(laidOut(FIXTURE_TOTAL, { width: 0 }))).toBe(false);
    expect(isStacked(laidOut(FIXTURE_TOTAL, { dateLines: [] }))).toBe(false);
  });

  it("stacks any total when the date leaves no room beside it", () => {
    expect(isStacked(laidOut("+$1", { dateLines: [358] }))).toBe(true);
  });

  it("measures the date by its widest line, not by its stretched box", () => {
    // A stacked header stretches the date's box across the row; its line
    // keeps the text's width, so the decision does not flip back and forth.
    expect(
      isStacked(laidOut("+$2,550.60", { dateLines: [90, DATE_WIDTH] })),
    ).toBe(false);
    expect(isStacked(laidOut("+$2,550.60", { dateLines: [90, 300] }))).toBe(
      true,
    );
  });

  it("moves a one-currency 18-decimal total under the date at xxxLarge", () => {
    fontScale = 1.353;
    const enlargedDate = DATE_WIDTH * fontScale;
    expect(isStacked(laidOut(ETH_TOTAL, { dateLines: [enlargedDate] }))).toBe(
      true,
    );
    expect(
      isStacked(laidOut("+$2,550.60", { dateLines: [enlargedDate] })),
    ).toBe(false);
  });

  it("still stacks every total at accessibility sizes, measured or not", () => {
    fontScale = 1.786;
    slots = [];
    expect(isStacked(render({ displayDate: DATE, total: "-$33.71" }))).toBe(
      true,
    );
  });

  it("never stacks a header without a total", () => {
    for (const total of [undefined, ""]) {
      expect(isStacked(laidOut(total, { width: 120 }))).toBe(false);
    }
  });
});

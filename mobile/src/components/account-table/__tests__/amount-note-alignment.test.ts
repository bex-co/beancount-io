import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { rowDisclosure } from "../flatten-rows";

// w23-routine/287: wrapped multi-line valuation and "Not in total" notes under
// a right-aligned balance left-aligned inside the 55% trailing column because
// styles.amountNote omitted textAlign. Unstacked rows must align amount notes
// to the trailing edge ("right", which React Native mirrors in RTL), while
// stacked rows (>= 1.3x) must override to LEADING_TEXT_ALIGN ("left", leading
// in both LTR and RTL).
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const react = {
  Fragment: "Fragment",
  memo: (component: unknown) => component,
  useCallback: (fn: unknown) => fn,
  useMemo: (fn: () => unknown) => fn(),
  useRef: (value: unknown) => ({ current: value }),
  useState: (value: unknown) => [value, () => undefined],
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
};
const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

function loadRow(): (props: Record<string, unknown>) => Node {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "account-table.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      TouchableOpacity: "TouchableOpacity",
      FlatList: "FlatList",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@/common/hooks/use-theme-style": { useThemeStyle: (fn: any) => fn(stub) },
    "@/common/theme": new Proxy(
      {
        useTheme: () => ({ colorTheme: stub }),
        prefersStackedLayout: () => false,
      },
      { get: (target: any, key) => (key in target ? target[key] : stub) },
    ),
    "@/common/theme/spacing": { iconActionSize: 44 },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/number-utils": {
      formatSignedMoneyWithCurrency: (value: number) => `$${value}`,
    },
    "@/common/balance-display": {
      formatHolding: (units: { number: number; currency: string }) =>
        `${units.number} ${units.currency}`,
    },
    "@/common/valuation": {
      balanceNotes: (display: { notes: string[] }) => display.notes,
    },
    "@/common/account-util": {
      breakableAccount: (s: string) => s,
    },
    "./flatten-rows": { rowDisclosure, flattenRows: () => [] },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      directionalIcon: (n: string) => n,
    },
  };
  vm.runInNewContext(`${source}\nexports.AccountTableRow = AccountTableRow;`, {
    exports,
    React: react,
    require: (id: string) => (id in modules ? modules[id] : stub),
  });
  return exports.AccountTableRow;
}

function findTextNodes(node: unknown): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  const found: Node[] = el.type === "Text" ? [el] : [];
  for (const child of el.children ?? []) {
    found.push(...findTextNodes(child));
  }
  return found;
}

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  return typeof style === "object" ? (style as Record<string, unknown>) : {};
}

const AccountTableRow = loadRow();
const NOTES = [
  "At market value · 2 prices not updated since Sep 8, 2017 · 1 not in total",
  "Not in total: -8 VACHR",
];

function renderWithNotes(stacked: boolean): Node[] {
  const tree = AccountTableRow({
    row: {
      key: "Assets",
      account: "Assets",
      category: "Assets",
      depth: 0,
      value: 146415.22,
      share: 0,
      hasChildren: true,
      expanded: true,
    },
    label: "Assets",
    currency: "USD",
    display: { notes: NOTES },
    stacked,
    fontScale: stacked ? 2 : 1,
    onToggle: () => undefined,
    onPressAccount: () => undefined,
  });
  return findTextNodes(tree).filter((node) =>
    NOTES.includes(String(node.children.join(""))),
  );
}

describe("AccountTableRow amountNote alignment", () => {
  it("aligns amount notes to the trailing edge in standard horizontal rows", () => {
    const noteNodes = renderWithNotes(false);
    expect(noteNodes.length).toBe(NOTES.length);
    for (const node of noteNodes) {
      expect(flattenStyle(node.props.style).textAlign).toBe("right");
    }
  });

  it("overrides amount notes to the leading edge in stacked rows", () => {
    const noteNodes = renderWithNotes(true);
    expect(noteNodes.length).toBe(NOTES.length);
    for (const node of noteNodes) {
      expect(flattenStyle(node.props.style).textAlign).toBe("left");
    }
  });
});

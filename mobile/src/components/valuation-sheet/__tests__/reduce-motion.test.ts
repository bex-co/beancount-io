import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../common/theme/dynamic-type";
import * as numberLocale from "../../../common/number-locale";

// w23-routine/415: with Reduce Motion on, Holdings and prices still slid up
// for about half a second, backdrop and all, because a native Modal's
// `animationType="slide"` is a UIKit cover-vertical presentation that ignores
// the setting. Runs the real ValuationSheet and the real useReduceMotion, with
// AccessibilityInfo answering either way.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let reduceMotionEnabled = false;
let slots: unknown[] = [];
let cursor = 0;

const react = {
  useState: (initial: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (next: unknown) => (slots[index] = next)];
  },
  useEffect: (effect: () => unknown) => {
    const index = cursor++;
    if (!(index in slots)) {
      slots[index] = true;
      effect();
    }
  },
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
};

const reactNative = {
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(reduceMotionEnabled),
    addEventListener: () => ({ remove() {} }),
  },
  Modal: "Modal",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  useWindowDimensions: () => ({ fontScale: 1 }),
};

function run(file: string, modules: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => {
      if (!(id in modules)) throw new Error(`unexpected import ${id}`);
      return modules[id];
    },
  });
  return exports;
}

const { ValuationSheet } = run(path.join(__dirname, "..", "index.tsx"), {
  "react-native": reactNative,
  "expo-web-browser": { openBrowserAsync: () => undefined },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "react-native-safe-area-context": {
    useSafeAreaInsets: () => ({ bottom: 34 }),
  },
  "@/common/site-url": { withAppMarker: (url: string) => url },
  "@/common/theme": {
    headerActionMaxFontSizeMultiplier: 1.4,
    useTheme: () => ({ colorTheme: {} }),
  },
  "@/common/hooks/use-theme-style": { useThemeStyle: (fn: any) => fn({}) },
  "@/common/hooks/use-close-on-link": { useCloseOnLink: () => undefined },
  "@/common/hooks/use-translations": {
    useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
  },
  "@/common/hooks/use-reduce-motion": run(
    path.join(__dirname, "../../../common/hooks/use-reduce-motion.ts"),
    { react, "react-native": reactNative },
  ),
  "@/common/date-format": { formatLedgerDateShort: (date: string) => date },
  "@/common/number-locale": numberLocale,
  "@/common/balance-display": {
    formatHolding: (holding: { number: number; currency: string }) =>
      `${holding.number} ${holding.currency}`,
  },
  "@/common/valuation": { stalePrices: () => [] },
  "@/common/app-links/build-ledger-url": { buildLedgerUrl: () => "" },
  "@/common/vars/server-url": { getServerUrl: () => "" },
  "@/components/button": { Button: "Button" },
  "@/common/guest/guest-context": { useGuest: () => null },
  "@/common/theme/dynamic-type": dynamicType,
  "@/common/content-column": { sheetColumn: {} },
  "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
}) as { ValuationSheet: (props: Record<string, unknown>) => Node | null };

const props = {
  valuation: {
    priced: [],
    atCostNoPrice: [
      { number: 2, currency: "VTI", stale: false, managed: false },
    ],
    notInTotal: [],
  },
  ledgerId: "open_ledger/stock-example",
  canWrite: true,
  onClose() {},
};

// The sheet mounts closed on Home and account detail, so AccessibilityInfo
// has answered by the time its status line is tapped.
async function openSheet(): Promise<Node> {
  slots = [];
  cursor = 0;
  ValuationSheet({ ...props, valuation: null });
  await Promise.resolve();
  await Promise.resolve();
  cursor = 0;
  return ValuationSheet(props)!;
}

describe("ValuationSheet with Reduce Motion (w23-routine/415)", () => {
  afterEach(() => {
    reduceMotionEnabled = false;
  });

  it("appears in place when the setting is on", async () => {
    reduceMotionEnabled = true;
    const modal = await openSheet();
    expect(modal.type).toBe("Modal");
    expect(modal.props.animationType).toBe("none");
  });

  it("slides up when the setting is off", async () => {
    reduceMotionEnabled = false;
    const modal = await openSheet();
    expect(modal.type).toBe("Modal");
    expect(modal.props.animationType).toBe("slide");
  });
});

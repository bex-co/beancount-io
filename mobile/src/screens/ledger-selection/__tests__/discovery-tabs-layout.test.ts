import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../common/theme/dynamic-type";
import type { DiscoveryTab } from "../discovery-store";

// Executes the real DiscoveryTabs. At AX2 each tab's third of the row was
// narrower than its longest word in seven languages, and iOS broke the word:
// "Entdeck" / "en", "Любим" / "и" (w23-routine/466).
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const TABS = ["yours", "starred", "explore"] as const;
const GERMAN = {
  yours: "Ihre Bücher",
  starred: "Favoriten",
  explore: "Entdecken",
};
const BULGARIAN = {
  yours: "Вашите книги",
  starred: "Любими",
  explore: "Разглеждане",
};
const AX1 = 1.786;
const AX2 = 2.143;
const XXXLARGE = 1.353;

let fontScale = 1;
let reduceMotion = false;
let labels: Record<DiscoveryTab, string> = GERMAN;
let selected: DiscoveryTab = "yours";
let scrollCalls: { x: number; animated: boolean }[] = [];

// One component instance: hooks keep their slot from one render to the next.
let slots: any[] = [];
let slot = 0;
let effects: (() => void)[] = [];
const sameDeps = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.every((value, index) => value === b[index]);
const memo = <T>(factory: () => T, deps?: unknown[]): T => {
  const index = slot++;
  if (!sameDeps(slots[index]?.deps, deps))
    slots[index] = { value: factory(), deps };
  return slots[index].value;
};
const react = {
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => {
    if (props?.ref) {
      props.ref.current = {
        scrollTo: (call: { x: number; animated: boolean }) =>
          scrollCalls.push({ ...call }),
      };
    }
    return { type, props: props ?? {}, children: children.flat(Infinity) };
  },
  useMemo: memo,
  useCallback: <T>(callback: T, deps?: unknown[]): T =>
    memo(() => callback, deps),
  useRef: <T>(initial: T) => memo(() => ({ current: initial }), []),
  useState: <T>(initial: T) => {
    const cell = memo(() => ({ value: initial }), []);
    return [cell.value, (value: T) => (cell.value = value)];
  },
  useEffect: (effect: () => void, deps?: unknown[]) => {
    const index = slot++;
    if (!sameDeps(slots[index], deps)) effects.push(effect);
    slots[index] = deps;
  },
};

const theme = { white: "#fff", primary: "#0a0", text01: "#111" };
const modules: Record<string, unknown> = {
  react,
  "react-native": {
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    StyleSheet: { create: (styles: unknown) => styles },
    Text: "Text",
    View: "View",
    useWindowDimensions: () => ({ fontScale }),
  },
  "@/common/accessibility": { tabRole: "tab" },
  "@/common/hooks": {
    useThemeStyle: (getStyles: (t: typeof theme) => unknown) =>
      memo(() => getStyles(theme), []),
  },
  "@/common/hooks/use-reduce-motion": { useReduceMotion: () => reduceMotion },
  "@/common/hooks/use-translations": {
    useTranslations: () => ({
      t: (key: string) => labels[key.slice("discoveryTab_".length) as "yours"],
    }),
  },
  "@/common/theme": dynamicType,
};
const exported: Record<string, any> = {};
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "discovery-tabs.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText,
  { exports: exported, React: react, require: (id: string) => modules[id] },
);

const flatten = (style: unknown): Record<string, any> =>
  Object.assign({}, ...[style].flat(Infinity));

function render(): Node {
  slot = 0;
  effects = [];
  const tree: Node = exported.DiscoveryTabs({
    value: selected,
    onChange: (value: DiscoveryTab) => (selected = value),
  });
  effects.forEach((effect) => effect());
  return tree;
}
const tabsOf = (tree: Node) => tree.children as Node[];
const labelOf = (tab: Node) => tab.children[0] as Node;
const drawnLabels = (tree: Node) =>
  tabsOf(tree).map((tab) => labelOf(tab).children.join(""));
const reportLines = (tab: Node, ...lines: string[]) =>
  labelOf(tab).props.onTextLayout({
    nativeEvent: { lines: lines.map((text) => ({ text })) },
  });

/** Lays the strip out on the iPhone 17e, 390 pt wide. */
function layOut(tree: Node, widths: number[], rtl = false): number {
  const content = 16 + widths.reduce((sum, w) => sum + w + 16, 0);
  tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
  tree.props.onContentSizeChange(content, 78);
  let start = 16;
  tabsOf(tree).forEach((tab, index) => {
    const width = widths[index];
    const x = rtl ? content - start - width : start;
    tab.props.onLayout({ nativeEvent: { layout: { x, width } } });
    start += width + 16;
  });
  return content - 390;
}
const press = (tree: Node, tab: DiscoveryTab): Node => {
  tabsOf(tree)[TABS.indexOf(tab)].props.onPress();
  return render();
};
const lastScroll = () => scrollCalls[scrollCalls.length - 1];

describe("Browse ledgers' tabs", () => {
  beforeEach(() => {
    fontScale = 1;
    reduceMotion = false;
    labels = GERMAN;
    selected = "yours";
    scrollCalls = [];
    slots = [];
  });

  it("are equal thirds of a fixed row at the default size", () => {
    const tree = render();
    expect(tree.type).toBe("View");
    expect(flatten(tree.props.style)).toEqual({
      flexDirection: "row",
      paddingHorizontal: 16,
      gap: 8,
    });
    for (const tab of tabsOf(tree))
      expect(flatten(tab.props.style).flex).toBe(1);
    expect(drawnLabels(tree)).toEqual(Object.values(GERMAN));
  });

  for (const [name, scale] of [
    ["AX1", AX1],
    ["AX2", AX2],
  ] as const) {
    it(`are as wide as their longest word, in a row that scrolls, at ${name}`, () => {
      fontScale = scale;
      const tree = render();
      expect(tree.type).toBe("ScrollView");
      expect(tree.props.horizontal).toBe(true);
      // Tabs that fit share out the rest of the row.
      expect(flatten(tree.props.contentContainerStyle).flexGrow).toBe(1);
      for (const tab of tabsOf(tree)) {
        const style = flatten(tab.props.style);
        expect(style.flex).toBe(undefined);
        expect([style.flexGrow, style.flexShrink]).toEqual([1, 0]);
      }
      expect(drawnLabels(tree)).toEqual([
        "Ihre\nBücher",
        "Favoriten",
        "Entdecken",
      ]);
    });
  }

  it("scroll below AX1 too, once a word has broken in its third", () => {
    fontScale = XXXLARGE;
    labels = BULGARIAN;
    // A label wrapped between words is no reason to.
    reportLines(tabsOf(render())[0], "Вашите ", "книги");
    expect(render().type).toBe("View");
    reportLines(tabsOf(render())[2], "Разглеждан", "е");
    expect(render().type).toBe("ScrollView");
    expect(drawnLabels(render())[2]).toBe("Разглеждане");
    // Only at that size.
    fontScale = 1;
    expect(render().type).toBe("View");
  });

  it("stay tabs with a selected one, read by their plain names, at every size", () => {
    for (const scale of [1, AX1, AX2]) {
      fontScale = scale;
      selected = "starred";
      const tree = render();
      tabsOf(tree).forEach((tab, index) => {
        const style = flatten(tab.props.style);
        const active = TABS[index] === "starred";
        expect(tab.props.testID).toBe(`discovery-tab-${TABS[index]}`);
        expect(tab.props.accessibilityRole).toBe("tab");
        expect(tab.props.accessibilityState.selected).toBe(active);
        expect(tab.props.accessibilityLabel).toBe(GERMAN[TABS[index]]);
        expect(style.minHeight).toBe(48);
        expect(style.borderBottomColor).toBe(
          active ? theme.primary : theme.white,
        );
        expect(labelOf(tab).props.style.textAlign).toBe("center");
        expect(labelOf(tab).props.key).toBe(`tab-${scale}`);
      });
      press(tree, "explore");
      expect(selected as DiscoveryTab).toBe("explore");
    }
  });

  it("take a tap while the search field has the keyboard", () => {
    fontScale = AX2;
    expect(render().props.keyboardShouldPersistTaps).toBe("handled");
  });

  describe("when they do not all fit", () => {
    // German at AX2 on the iPhone 17e.
    const WIDTHS = [98, 125, 146];

    for (const rtl of [false, true]) {
      it(`bring the selected tab into view, ${rtl ? "right to left" : "left to right"}`, () => {
        fontScale = AX2;
        let tree = render();
        const end = layOut(tree, WIDTHS, rtl);
        expect(end > 0).toBe(true);
        const [first, last] = rtl ? [end, 0] : [0, end];
        expect(lastScroll()).toEqual({ x: first, animated: false });
        tree = press(tree, "explore");
        expect(lastScroll()).toEqual({ x: last, animated: true });
        press(tree, "yours");
        expect(lastScroll()).toEqual({ x: first, animated: true });
      });
    }

    it("center a middle tab when the strip can scroll that far", () => {
      fontScale = AX2;
      const tree = render();
      layOut(tree, [110, 121, 192]);
      press(tree, "starred");
      // 16 + 110 + 16 pt before it, and half of its own 121.
      expect(lastScroll().x).toBe(142 + 60.5 - 195);
    });

    it("keep the selected tab in view through a live text-size change", () => {
      selected = "explore";
      render();
      fontScale = AX2;
      const end = layOut(render(), WIDTHS);
      expect(lastScroll()).toEqual({ x: end, animated: false });
    });

    it("land in place under Reduce Motion", () => {
      reduceMotion = true;
      fontScale = AX2;
      const tree = render();
      const end = layOut(tree, WIDTHS);
      press(tree, "explore");
      expect(lastScroll()).toEqual({ x: end, animated: false });
    });
  });
});

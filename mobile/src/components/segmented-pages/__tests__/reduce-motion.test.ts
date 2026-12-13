import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as tabStripOverflow from "../tab-strip-overflow";

// w23-routine/415: with Reduce Motion on, a tab press slid Home's chart pager
// for about 270 ms, because iOS pager-view wraps `setPage` in SwiftUI's
// `withAnimation`, which ignores the setting. Runs the real SegmentedPages and
// the real useReduceMotion, with AccessibilityInfo answering either way.
type Node = {
  type: unknown;
  props: Record<string, any>;
  children: (Node | string)[];
};

let reduceMotionEnabled = false;
let slots: unknown[] = [];
let cursor = 0;

const depsChanged = (prev: unknown[] | undefined, next?: unknown[]) =>
  !prev ||
  !next ||
  prev.length !== next.length ||
  next.some((item, index) => !Object.is(item, prev[index]));

function slot<T>(init: () => T): { value: T } {
  const index = cursor++;
  if (!(index in slots)) slots[index] = { value: init() };
  return slots[index] as { value: T };
}

const react = {
  useRef: (initial: unknown) => slot(() => ({ current: initial })).value,
  useState: (initial: unknown) => {
    const cell = slot(() => initial);
    const setState = (next: unknown) => {
      cell.value =
        typeof next === "function"
          ? (next as (prev: unknown) => unknown)(cell.value)
          : next;
    };
    return [cell.value, setState];
  },
  useCallback: (fn: unknown, deps?: unknown[]) => {
    const cell = slot(() => ({ fn, deps }));
    if (depsChanged(cell.value.deps, deps)) cell.value = { fn, deps };
    return cell.value.fn;
  },
  useEffect: (effect: () => unknown, deps?: unknown[]) => {
    const cell = slot<{ deps?: unknown[] } | null>(() => null);
    if (!cell.value || depsChanged(cell.value.deps, deps)) {
      cell.value = { deps };
      effect();
    }
  },
  createElement: (type: unknown, props: any, ...children: any[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter(
        (child) => child !== null && child !== false && child !== undefined,
      ),
  }),
};

const reactNative = {
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(reduceMotionEnabled),
    addEventListener: () => ({ remove() {} }),
  },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: "Text",
  View: "View",
  ScrollView: "ScrollView",
  TouchableOpacity: "TouchableOpacity",
  I18nManager: { isRTL: false },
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

const reduceMotionHook = run(
  path.join(__dirname, "../../../common/hooks/use-reduce-motion.ts"),
  { react, "react-native": reactNative },
);

const { SegmentedPages } = run(path.join(__dirname, "..", "index.tsx"), {
  react,
  "react-native": reactNative,
  "react-native-gesture-handler": { GestureDetector: "GestureDetector" },
  "react-native-pager-view": { __esModule: true, default: "PagerView" },
  "@/common/accessibility": { tabRole: "tab" },
  "@/common/horizontal-swipe-owner": {
    useHorizontalSwipeOwnerGesture: () => ({}),
  },
  "@/common/theme": {
    fontSizes: { lg: 16 },
    fontWeights: { regular: "400", medium: "500" },
    useTheme: () => ({ colorTheme: {} }),
  },
  "@/common/theme/spacing": { iconActionSize: 44 },
  "./tab-strip-overflow": tabStripOverflow,
  "@/common/hooks/use-theme-style": { useThemeStyle: (fn: any) => fn({}) },
  "@/common/hooks/use-reduce-motion": reduceMotionHook,
}) as { SegmentedPages: (props: Record<string, unknown>) => Node };

function render(): Node {
  cursor = 0;
  return SegmentedPages({
    tabs: ["Net Worth", "Assets", "Liabilities"],
    pages: ["p0", "p1", "p2"],
    height: 240,
  });
}

function findAll(node: Node | string, match: (node: Node) => boolean): Node[] {
  if (typeof node === "string") return [];
  return (match(node) ? [node] : []).concat(
    ...node.children.map((child) => findAll(child, match)),
  );
}

const byType = (tree: Node, type: string) =>
  findAll(tree, (node) => node.type === type);

// Mounts the strip with Liabilities cut off at the trailing edge (viewport
// 268, content 310, Liabilities at [190, 298]) and records what the pager and
// the strip are asked to do.
async function mount() {
  slots = [];
  render();
  // AccessibilityInfo answers asynchronously; the next render sees it.
  await Promise.resolve();
  await Promise.resolve();
  let tree = render();
  const calls: unknown[] = [];
  byType(tree, "ScrollView")[0].props.ref.current = {
    scrollTo: ({ x, animated }: { x: number; animated: boolean }) =>
      calls.push(["scrollTo", x, animated]),
  };
  byType(tree, "PagerView")[0].props.ref.current = {
    setPage: (index: number) => calls.push(["setPage", index]),
    setPageWithoutAnimation: (index: number) =>
      calls.push(["setPageWithoutAnimation", index]),
  };
  const scroll = byType(tree, "ScrollView")[0];
  scroll.props.onLayout({ nativeEvent: { layout: { width: 268 } } });
  scroll.props.onContentSizeChange(310, 36);
  const tabs = byType(tree, "TouchableOpacity");
  [
    [16, 94],
    [114, 72],
    [190, 108],
  ].forEach(([x, width], index) =>
    tabs[index].props.onLayout({
      nativeEvent: { layout: { x, y: 0, width, height: 32 } },
    }),
  );
  tree = render();
  return { tree, calls };
}

describe("SegmentedPages with Reduce Motion (w23-routine/415)", () => {
  afterEach(() => {
    reduceMotionEnabled = false;
  });

  it("lands a pressed tab's page and strip in place when the setting is on", async () => {
    reduceMotionEnabled = true;
    const { tree, calls } = await mount();
    byType(tree, "TouchableOpacity")[2].props.onPress();
    expect(calls).toEqual([
      ["setPageWithoutAnimation", 2],
      ["scrollTo", 42, false],
    ]);
  });

  it("keeps the slide and the strip's glide when the setting is off", async () => {
    reduceMotionEnabled = false;
    const { tree, calls } = await mount();
    byType(tree, "TouchableOpacity")[2].props.onPress();
    expect(calls).toEqual([
      ["setPage", 2],
      ["scrollTo", 42, true],
    ]);
  });

  it("reveals a page the pager selects on its own without gliding the strip when the setting is on", async () => {
    for (const enabled of [true, false]) {
      reduceMotionEnabled = enabled;
      const { tree, calls } = await mount();
      byType(tree, "PagerView")[0].props.onPageSelected({
        nativeEvent: { position: 2 },
      });
      expect(calls).toEqual([["scrollTo", 42, !enabled]]);
    }
  });
});

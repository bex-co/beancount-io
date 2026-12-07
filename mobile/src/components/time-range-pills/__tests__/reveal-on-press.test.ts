import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as revealOffset from "../reveal-offset";
import { pillScrollTarget } from "../reveal-offset";
import { gutter } from "../../../common/theme/spacing";

// w21/891: the chip strip scrolled the selection into view only on first paint,
// so tapping the cut-off "AL" chip at AX2 left the selection off-screen.
describe("pillScrollTarget", () => {
  it("scrolls a chip cut off at the trailing edge whole into view", () => {
    expect(pillScrollTarget({ x: 300, width: 90 }, 320, 0)).toBe(
      300 + 90 - 320 + gutter,
    );
  });

  it("brings a chip cut off at the leading edge back", () => {
    expect(pillScrollTarget({ x: 20, width: 90 }, 320, 80)).toBe(
      Math.max(0, 20 - gutter),
    );
  });

  it("judges against where the row is scrolled, and leaves a whole chip", () => {
    expect(pillScrollTarget({ x: 300, width: 90 }, 320, 100)).toBe(null);
    expect(pillScrollTarget({ x: 10, width: 60 }, 320, 0)).toBe(null);
  });

  it("does nothing before the row is measured", () => {
    expect(pillScrollTarget({ x: 300, width: 90 }, 0, 0)).toBe(null);
    expect(pillScrollTarget({ x: 300, width: 0 }, 320, 0)).toBe(null);
  });
});

describe("the chip strip", () => {
  const source = fs
    .readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8")
    .replace(/\s+/g, "");

  it("reveals a tapped chip and an externally set range, from where it is scrolled", () => {
    expect(
      source.includes("moveTo(option.key,true);revealPill(option.key);"),
    ).toBe(true);
    expect(
      source.includes(
        "useEffect(()=>{if(revealedRef.current)revealPill(value);",
      ),
    ).toBe(true);
    expect(
      source.includes("offsetRef.current=event.nativeEvent.contentOffset.x;"),
    ).toBe(true);
  });
});

// w23-routine/246: raising Dynamic Type live from `large` to AX2 while `ALL`
// is already selected re-lays out the active pill past the viewport edge after
// `revealedRef` has latched; the strip must re-reveal it without requiring a
// value change, while leaving already-visible pills and RTL rows alone.
describe("TimeRangePills post-initial layout reveal (w23-routine/246)", () => {
  type Node = {
    type: unknown;
    props: Record<string, any>;
    children: (Node | string)[];
  };
  type ScrollCall = { x: number; animated: boolean };

  let fontScale = 1;
  let isRTL = false;
  let slots: unknown[] = [];
  let cursor = 0;
  let pendingEffects: (() => void)[] = [];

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

  const hooks = {
    useRef: (initial: unknown) => slot(() => ({ current: initial })).value,
    useState: (initial: unknown) => {
      const cell = slot(() => initial);
      return [cell.value, (next: unknown) => (cell.value = next)];
    },
    useCallback: <F extends (...args: never[]) => unknown>(
      fn: F,
      deps?: unknown[],
    ) => {
      const cell = slot(() => ({ fn, deps }));
      if (depsChanged(cell.value.deps, deps)) {
        cell.value = { fn, deps };
      }
      return cell.value.fn;
    },
    useEffect: (fn: () => void, deps?: unknown[]) => {
      const cell = slot(() => ({ deps: undefined as unknown[] | undefined }));
      if (depsChanged(cell.value.deps, deps)) {
        cell.value.deps = deps;
        pendingEffects.push(fn);
      }
    },
  };

  const react = {
    ...hooks,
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

  const stubModule: any = new Proxy(function () {}, {
    get: (_target, key) =>
      key === "__esModule" ? true : key === "default" ? stubModule : stubModule,
    apply: () => stubModule,
  });

  const transpiled = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;

  const exportsObj: Record<string, any> = {};
  vm.runInNewContext(transpiled, {
    exports: exportsObj,
    React: react,
    require(id: string) {
      if (id === "react") return { __esModule: true, default: react, ...react };
      if (id === "react-native") {
        return {
          StyleSheet: { create: (styles: unknown) => styles },
          Text: "Text",
          ScrollView: "ScrollView",
          TouchableOpacity: "TouchableOpacity",
          I18nManager: {
            get isRTL() {
              return isRTL;
            },
          },
          useWindowDimensions: () => ({ fontScale }),
        };
      }
      if (id === "react-native-reanimated") {
        return {
          __esModule: true,
          default: { View: "Animated.View" },
          useSharedValue: (initial: number) =>
            hooks.useRef({ value: initial }).current,
          useAnimatedStyle: (fn: () => unknown) => fn,
          withTiming: (target: number) => target,
        };
      }
      if (id === "@/common/hooks/use-theme-style") {
        return { useThemeStyle: (fn: (theme: unknown) => unknown) => fn({}) };
      }
      if (id === "@/common/haptics") {
        return { haptics: { selection() {} } };
      }
      if (id === "./reveal-offset") {
        return revealOffset;
      }
      return stubModule;
    },
  });

  const TimeRangePills = exportsObj.TimeRangePills as (
    props: Record<string, unknown>,
  ) => Node;

  const options = [
    { key: "1M", label: "1M" },
    { key: "3M", label: "3M" },
    { key: "6M", label: "6M" },
    { key: "YTD", label: "YTD" },
    { key: "1Y", label: "1Y" },
    { key: "ALL", label: "ALL" },
  ];

  function renderPills(value: string): Node {
    cursor = 0;
    pendingEffects = [];
    const tree = TimeRangePills({ value, options, onChange() {} });
    pendingEffects.forEach((effect) => effect());
    return tree;
  }

  function findAll(
    node: Node | string,
    match: (node: Node) => boolean,
  ): Node[] {
    if (typeof node === "string") return [];
    return (match(node) ? [node] : []).concat(
      ...node.children.map((child) => findAll(child, match)),
    );
  }

  const pillsOf = (tree: Node) =>
    findAll(tree, (node) => node.type === "TouchableOpacity");

  const fireLayout = (
    node: Node,
    x: number,
    width: number,
    height = 28,
  ): void => {
    node.props.onLayout({
      nativeEvent: { layout: { x, y: 0, width, height } },
    });
  };

  const attachScrollSpy = (tree: Node): ScrollCall[] => {
    const calls: ScrollCall[] = [];
    tree.props.ref.current = {
      // Copy into this realm so strict deep-equal matches host object prototypes.
      scrollTo: ({ x, animated }: ScrollCall) => calls.push({ x, animated }),
    };
    return calls;
  };

  beforeEach(() => {
    fontScale = 1;
    isRTL = false;
    slots = [];
  });

  it("scrolls the selected ALL pill into view when live AX2 re-layout pushes it past the right edge", () => {
    const tree = renderPills("ALL");
    const scrollCalls = attachScrollSpy(tree);

    // Initial layout at default text size (`large`): ALL fits inside 390 pt.
    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    fireLayout(pillsOf(tree)[5], 295, 48);
    expect(scrollCalls).toEqual([]);

    // Live Dynamic Type increase to AX2: value stays "ALL", pill re-lays out
    // straddling the 390 pt right edge (`AL` visible, `L` clipped).
    fontScale = 2;
    const enlarged = renderPills("ALL");
    fireLayout(pillsOf(enlarged)[5], 350, 74, 52);

    expect(scrollCalls).toEqual([
      { x: 350 + 74 - 390 + gutter, animated: false },
    ]);
  });

  it("leaves an already-visible active pill unmoved after re-layout", () => {
    const tree = renderPills("1M");
    const scrollCalls = attachScrollSpy(tree);

    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    fireLayout(pillsOf(tree)[0], 12, 42);
    expect(scrollCalls).toEqual([]);

    // Enlarging at AX2 still keeps 1M wholly inside [0, 390].
    fontScale = 2;
    const enlarged = renderPills("1M");
    fireLayout(pillsOf(enlarged)[0], 12, 72, 52);
    expect(scrollCalls).toEqual([]);
  });

  it("ignores post-initial re-layout on inactive pills", () => {
    const tree = renderPills("1M");
    const scrollCalls = attachScrollSpy(tree);

    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    fireLayout(pillsOf(tree)[0], 12, 42);
    expect(scrollCalls).toEqual([]);

    // ALL overflows after AX2, but 1M is still the selected pill.
    fontScale = 2;
    const enlarged = renderPills("1M");
    fireLayout(pillsOf(enlarged)[5], 350, 74, 52);
    expect(scrollCalls).toEqual([]);
  });

  it("re-reveals the active pill when the viewport narrows post-initial, not on unchanged width", () => {
    const tree = renderPills("ALL");
    const scrollCalls = attachScrollSpy(tree);

    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    fireLayout(pillsOf(tree)[5], 300, 70);
    expect(scrollCalls).toEqual([]);

    // Redundant onLayout with unchanged width does nothing.
    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    expect(scrollCalls).toEqual([]);

    // Narrowing the viewport clips ALL (300 + 70 = 370 > 320).
    tree.props.onLayout({ nativeEvent: { layout: { width: 320 } } });
    expect(scrollCalls).toEqual([
      { x: 300 + 70 - 320 + gutter, animated: false },
    ]);
  });

  it("preserves the RTL guard on post-initial re-layout", () => {
    isRTL = true;
    const tree = renderPills("ALL");
    const scrollCalls = attachScrollSpy(tree);

    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    fireLayout(pillsOf(tree)[5], 295, 48);

    fontScale = 2;
    const enlarged = renderPills("ALL");
    fireLayout(pillsOf(enlarged)[5], 350, 74, 52);
    expect(scrollCalls).toEqual([]);
  });
});

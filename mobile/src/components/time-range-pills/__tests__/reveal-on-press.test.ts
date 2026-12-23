import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as revealOffset from "../reveal-offset";
import * as rowCue from "../row-cue";
import * as tabStripOverflow from "../../segmented-pages/tab-strip-overflow";
import { gutter, space } from "../../../common/theme/spacing";

// w21/891: the chip strip scrolled the selection into view only on first paint,
// so tapping the cut-off "AL" chip at AX2 left the selection off-screen.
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

// w23-routine/246 & w23-routine/296: raising Dynamic Type live from `large` to
// AX2 while `ALL` is already selected re-lays out the active pill past the
// viewport edge after `revealedRef` has latched; the strip must re-reveal it
// without requiring a value change in both LTR and RTL, while leaving
// already-visible pills unmoved.
describe("TimeRangePills post-initial layout reveal (w23-routine/246, w23-routine/296)", () => {
  type Node = {
    type: unknown;
    props: Record<string, any>;
    children: (Node | string)[];
  };
  type ScrollCall = { x: number; animated: boolean };

  /** `fontSizes.sm`, the pill label's size. */
  const FONT_SIZE = 13;
  /**
   * What a reveal leaves beside a pill that has another past it: the 6 pt gap,
   * the next pill's 10 pt of padding and half an em of its label, so that it
   * shows (w23-routine/470).
   */
  const peek = () => 6 + 10 + (FONT_SIZE * fontScale) / 2;

  let fontScale = 1;
  let isRTL = false;
  let slots: unknown[] = [];
  /** Where the fill was sent by an animation, rather than set outright. */
  let slides: number[] = [];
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
          withTiming: (target: number) => {
            slides.push(target);
            return target;
          },
        };
      }
      if (id === "@/common/hooks/use-theme-style") {
        return { useThemeStyle: (fn: (theme: unknown) => unknown) => fn({}) };
      }
      if (id === "@/common/haptics") {
        return { haptics: { selection() {} } };
      }
      if (id === "@/common/theme/spacing") {
        return { iconActionSize: 44 };
      }
      if (id === "@/common/theme") {
        return {
          gutter,
          space,
          durations: { fast: 150 },
          fontSizes: { sm: FONT_SIZE },
          fontWeights: { medium: "500" },
        };
      }
      if (id === "./reveal-offset") {
        return revealOffset;
      }
      if (id === "./row-cue") {
        return rowCue;
      }
      if (id === "@/components/segmented-pages/tab-strip-overflow") {
        return tabStripOverflow;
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

  function renderPills(
    value: string | null,
    props: Record<string, unknown> = {},
  ): Node {
    cursor = 0;
    pendingEffects = [];
    const tree = TimeRangePills({ value, options, onChange() {}, ...props });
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
    slides = [];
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
      { x: 350 + 74 - 390 + peek(), animated: false },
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
      { x: 300 + 70 - 320 + peek(), animated: false },
    ]);
  });

  // w23-routine/426: the account picker's chips start at 19 pt, the row's
  // 16 pt inset and a 3 pt margin. Revealing at `x - 16` parked the row at 3,
  // with All 3 pt left of where a cold launch puts it, and Equity 3 pt short of
  // the end. Widths close to the picker's at `medium` on the iPhone 17e.
  it("takes a scrolling row to its end for the last chip and back to its start for the first", () => {
    const roots = [
      { key: null, label: "All" },
      { key: "Assets", label: "Assets" },
      { key: "Liabilities", label: "Liabilities" },
      { key: "Income", label: "Income" },
      { key: "Expenses", label: "Expenses" },
      { key: "Equity", label: "Equity" },
    ];
    const boxes: [number, number][] = [
      [19, 36],
      [61, 60],
      [127, 74],
      [207, 60],
      [273, 72],
      [351, 57],
    ];
    const picker = { options: roots, scrollable: true };
    const tree = renderPills(null, picker);
    const scrollCalls = attachScrollSpy(tree);
    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    // Equity ends at 408; its margin and the inset bring the row to 427.
    tree.props.onContentSizeChange(427, 44);
    boxes.forEach(([x, width], index) =>
      fireLayout(pillsOf(tree)[index], x, width),
    );
    expect(scrollCalls).toEqual([]);

    pillsOf(tree)[5].props.onPress();
    expect(scrollCalls).toEqual([{ x: 427 - 390, animated: true }]);

    pillsOf(renderPills("Equity", picker))[0].props.onPress();
    expect(scrollCalls).toEqual([
      { x: 427 - 390, animated: true },
      { x: 0, animated: true },
    ]);
  });

  it("shows part of the chip before a revealed one that has another before it", () => {
    const tree = renderPills("1M", { scrollable: true });
    const scrollCalls = attachScrollSpy(tree);
    tree.props.onLayout({ nativeEvent: { layout: { width: 200 } } });
    tree.props.onContentSizeChange(427, 44);
    fireLayout(pillsOf(tree)[0], 19, 36);
    fireLayout(pillsOf(tree)[3], 207, 60);
    tree.props.onScroll({
      nativeEvent: {
        contentOffset: { x: 227 },
        contentSize: { width: 427 },
        layoutMeasurement: { width: 200 },
      },
    });
    pillsOf(tree)[3].props.onPress();
    expect(scrollCalls).toEqual([{ x: 207 - peek(), animated: true }]);
  });

  it("scrolls the selected ALL pill into view in RTL on live AX2 when pill onLayout precedes onContentSizeChange (w23-routine/296)", () => {
    isRTL = true;
    const tree = renderPills("ALL");
    const scrollCalls = attachScrollSpy(tree);

    // At `large` in RTL all 6 pills fit inside 390 pt (`ALL` is on the left).
    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    tree.props.onContentSizeChange(390, 36);
    fireLayout(pillsOf(tree)[5], 45, 50);
    expect(scrollCalls).toEqual([]);

    // Live Dynamic Type increase to AX2: content grows to 540 pt anchored at
    // the right edge (`contentOffset.x = 150`), pushing `ALL` off the left.
    fontScale = 2;
    const enlarged = renderPills("ALL");
    fireLayout(pillsOf(enlarged)[5], 11, 74, 52);
    enlarged.props.onContentSizeChange(540, 60);

    expect(scrollCalls).toEqual([{ x: 0, animated: false }]);
  });

  it("scrolls the selected ALL pill into view in RTL on live AX2 when onContentSizeChange precedes pill onLayout (w23-routine/296)", () => {
    isRTL = true;
    const tree = renderPills("ALL");
    const scrollCalls = attachScrollSpy(tree);

    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    tree.props.onContentSizeChange(390, 36);
    fireLayout(pillsOf(tree)[5], 45, 50);
    expect(scrollCalls).toEqual([]);

    fontScale = 2;
    const enlarged = renderPills("ALL");
    enlarged.props.onContentSizeChange(540, 60);
    fireLayout(pillsOf(enlarged)[5], 11, 74, 52);

    expect(scrollCalls[scrollCalls.length - 1]).toEqual({
      x: 0,
      animated: false,
    });
  });

  it("reveals a tapped clipped left-edge pill and right-edge pill in RTL at AX2 without moving a visible initial selection (w23-routine/296)", () => {
    isRTL = true;
    const tree = renderPills("6M");
    const scrollCalls = attachScrollSpy(tree);

    // Fresh mount at AX2 inside NetWorthCard (viewport 358, content 540):
    // resting RTL offset is 540 - 358 = 182 (showing [182, 540]).
    // `6M` ([280, 340]) is already wholly visible; `1Y` ([140, 200]) straddles
    // the left edge; `1M` ([470, 532]) sits at the right edge.
    tree.props.onLayout({ nativeEvent: { layout: { width: 358 } } });
    fireLayout(pillsOf(tree)[0], 470, 62, 52); // 1M
    fireLayout(pillsOf(tree)[2], 280, 60, 52); // 6M (active)
    fireLayout(pillsOf(tree)[4], 140, 60, 52); // 1Y (clipped at left edge)
    tree.props.onContentSizeChange(540, 60);
    expect(scrollCalls).toEqual([]);

    // Tapping clipped `1Y` scrolls it whole into view, with part of `ALL` left of it.
    pillsOf(tree)[4].props.onPress();
    expect(scrollCalls).toEqual([{ x: 140 - peek(), animated: true }]);

    // Now at offset 117.5 (showing [117.5, 475.5]), `1M` ([470, 532]) is clipped at
    // the right edge; tapping `1M` scrolls back to the right edge (clamped to 182).
    const after1Y = renderPills("1Y");
    pillsOf(after1Y)[0].props.onPress();
    expect(scrollCalls).toEqual([
      { x: 140 - peek(), animated: true },
      { x: 540 - 358, animated: true },
    ]);
  });

  it("keeps the rightmost 1M pill anchored in RTL on live large -> AX2 (w23-routine/296)", () => {
    isRTL = true;
    const tree = renderPills("1M");
    const scrollCalls = attachScrollSpy(tree);

    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    tree.props.onContentSizeChange(390, 36);
    fireLayout(pillsOf(tree)[0], 305, 40);
    expect(scrollCalls).toEqual([]);

    fontScale = 2;
    const enlarged = renderPills("1M");
    fireLayout(pillsOf(enlarged)[0], 466, 63, 52);
    enlarged.props.onContentSizeChange(540, 60);
    expect(scrollCalls).toEqual([]);
  });

  it("waits for contentWidth on fresh RTL mount at AX2 before revealing an off-screen left selection (w23-routine/296)", () => {
    isRTL = true;
    const tree = renderPills("ALL");
    const scrollCalls = attachScrollSpy(tree);

    // Viewport and pill layouts arrive before onContentSizeChange: must wait
    // instead of latching revealedRef at offset 0.
    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    fireLayout(pillsOf(tree)[5], 11, 74, 52);
    expect(scrollCalls).toEqual([]);

    // Once contentWidth arrives, resting offset is 150 so ALL ([11, 85]) reveals.
    tree.props.onContentSizeChange(540, 60);
    expect(scrollCalls).toEqual([{ x: 0, animated: false }]);
  });

  it("re-reveals ALL in RTL across a live AX2 -> large -> AX2 round-trip and respects manual onScroll (w23-routine/296)", () => {
    isRTL = true;
    const tree = renderPills("ALL");
    const scrollCalls = attachScrollSpy(tree);

    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    tree.props.onContentSizeChange(540, 60);
    fireLayout(pillsOf(tree)[5], 11, 74, 52);
    fireLayout(pillsOf(tree)[0], 466, 63, 52);
    expect(scrollCalls).toEqual([{ x: 0, animated: false }]);

    // Shrink back to `large` (all pills fit), then enlarge to AX2 again:
    // rtlOffsetFromRight must have clamped to 0 on shrink so the second AX2
    // detects ALL pushed off-screen again.
    fontScale = 1;
    const shrunk = renderPills("ALL");
    shrunk.props.onContentSizeChange(390, 36);
    fireLayout(pillsOf(shrunk)[5], 45, 50, 28);

    fontScale = 2;
    const reEnlarged = renderPills("ALL");
    fireLayout(pillsOf(reEnlarged)[5], 11, 74, 52);
    reEnlarged.props.onContentSizeChange(540, 60);
    expect(scrollCalls).toEqual([
      { x: 0, animated: false },
      { x: 0, animated: false },
    ]);

    // Manual drag to offset 40 (showing [40, 430]): tapping 1M ([466, 529])
    // scrolls to the right edge (150).
    reEnlarged.props.onScroll({
      nativeEvent: {
        contentOffset: { x: 40 },
        contentSize: { width: 540 },
        layoutMeasurement: { width: 390 },
      },
    });
    pillsOf(reEnlarged)[0].props.onPress();
    expect(scrollCalls).toEqual([
      { x: 0, animated: false },
      { x: 0, animated: false },
      { x: 150, animated: true },
    ]);
  });

  // w23-routine/470: the row hides its scroll indicator, so a label cut by the
  // edge is the only sign of a pill out of view. At AX2 the edge fell in the
  // gap after English's "1Y", and after French's "1A".
  describe("the clipped end of an overflowing row", () => {
    // Label widths the iPhone 17e reports, on Home's 357.33 pt row, on the
    // 390 pt screen, and in the account picker.
    const AX2 = 2.143;
    const HOME = 357.33;
    const SCREEN = 390;
    const ENGLISH_AX2 = [37, 41.33, 42, 54.33, 31.33, 49.33];
    const FRENCH_AX2 = [37, 41.33, 42, 59, 32, 73.33];
    const RUSSIAN_AX2 = [37.33, 41.33, 42.33, 143, 28.33, 54.33];
    const PERSIAN_AX2 = [23.33, 33.33, 31, 115.33, 40, 48];
    const ENGLISH = [17.67, 20, 20, 26.67, 15, 24];
    const FRENCH_PICKER = [29.67, 59.67, 42, 45.67, 59, 39];
    type Row = { labels: number[]; viewport: number; scrollable?: boolean };

    const flatten = (style: unknown): Record<string, any> =>
      Array.isArray(style)
        ? Object.assign({}, ...style.map(flatten))
        : ((style || {}) as Record<string, any>);
    const paddingOf = (tree: Node): number =>
      flatten(pillsOf(tree)[0].props.style).paddingHorizontal;

    /** Each label's box as the rendered padding lays the row out. */
    const boxes = (tree: Node, { labels, scrollable = false }: Row) => {
      const padding = paddingOf(tree);
      const inset = scrollable ? gutter : space.sm;
      const content =
        2 * inset + labels.reduce((sum, w) => sum + w + 2 * padding + 6, 0);
      let start = inset + 3 + padding;
      const starts = labels.map((width) => {
        const x = isRTL ? content - start - width : start;
        start += width + 2 * padding + 6;
        return x;
      });
      return { content, padding, starts };
    };

    // One native layout pass over the rendered tree.
    const layOut = (tree: Node, row: Row): void => {
      const { content, padding, starts } = boxes(tree, row);
      tree.props.onLayout({ nativeEvent: { layout: { width: row.viewport } } });
      tree.props.onContentSizeChange(Math.max(content, row.viewport), 60);
      pillsOf(tree).forEach((pill, index) => {
        const width = row.labels[index];
        const label = findAll(pill, (node) => node.type === "Text")[0];
        label.props.onLayout?.({
          nativeEvent: { layout: { x: padding, y: 6, width, height: 33 } },
        });
        fireLayout(pill, starts[index] - padding, width + 2 * padding, 45);
      });
    };

    const mount = (value: string, row: Row) => {
      const props = { scrollable: row.scrollable };
      let tree = renderPills(value, props);
      const scrollCalls = attachScrollSpy(tree);
      const paddings = [];
      for (let pass = 0; pass < 3; pass++) {
        layOut(tree, row);
        tree = renderPills(value, props);
        paddings.push(paddingOf(tree));
      }
      return { tree, scrollCalls, paddings };
    };

    /** How much of each label is in view, scrolled to `offset`. */
    const shown = (tree: Node, row: Row, offset?: number) => {
      const { content, starts } = boxes(tree, row);
      const from = offset ?? (isRTL ? content - row.viewport : 0);
      return row.labels.map((width, index) =>
        Math.max(
          0,
          Math.min(starts[index] + width, from + row.viewport) -
            Math.max(starts[index], from),
        ),
      );
    };

    for (const [name, row, rtl] of [
      ["English at AX2", { labels: ENGLISH_AX2, viewport: HOME }, false],
      [
        "English at AX2, mirrored",
        { labels: ENGLISH_AX2, viewport: HOME },
        true,
      ],
      ["French at AX2", { labels: FRENCH_AX2, viewport: HOME }, false],
      [
        "Persian at AX2 on Reports",
        { labels: PERSIAN_AX2, viewport: SCREEN },
        true,
      ],
      [
        "the account picker in French at the default size",
        { labels: FRENCH_PICKER, viewport: SCREEN, scrollable: true },
        false,
      ],
    ] as [string, Row, boolean][]) {
      it(`cuts through a label: ${name}`, () => {
        isRTL = rtl;
        fontScale = row.scrollable ? 1 : AX2;
        const { tree, scrollCalls, paddings } = mount("6M", row);
        const last = row.labels.length - 1;
        const visible = shown(tree, row)[last];
        const em = FONT_SIZE * fontScale;
        expect(visible >= em / 2 && visible < row.labels[last]).toBe(true);
        // It settles at once, and the row opens at its start.
        expect(new Set(paddings).size).toBe(1);
        expect(scrollCalls).toEqual([]);
        // The fill lands with its label instead of sliding after it.
        expect(slides).toEqual([]);
      });
    }

    it("shows part of the next label after a tap on a pill between two others", () => {
      for (const rtl of [false, true]) {
        isRTL = rtl;
        fontScale = AX2;
        slots = [];
        const row = { labels: RUSSIAN_AX2, viewport: HOME };
        const { tree, scrollCalls } = mount("6M", row);
        slides = [];
        pillsOf(tree)[3].props.onPress();
        expect(slides.length > 0).toBe(true);
        expect(scrollCalls.length).toBe(1);
        const visible = shown(tree, row, scrollCalls[0].x);
        expect(visible[3]).toBe(row.labels[3]);
        expect(visible[4] >= (FONT_SIZE * AX2) / 2 - 0.01).toBe(true);
        expect(visible[4] < row.labels[4]).toBe(true);
      }
    });

    it("leaves a row alone when it fits, or when its edge already cuts a label", () => {
      expect(
        paddingOf(mount("6M", { labels: ENGLISH, viewport: HOME }).tree),
      ).toBe(10);
      slots = [];
      fontScale = AX2;
      const reports = { labels: ENGLISH_AX2, viewport: SCREEN };
      expect(paddingOf(mount("6M", reports).tree)).toBe(10);
    });

    it("measures again when the text size changes while the row is open", () => {
      const { tree } = mount("6M", { labels: ENGLISH, viewport: HOME });
      expect(paddingOf(tree)).toBe(10);
      fontScale = AX2;
      const row = { labels: ENGLISH_AX2, viewport: HOME };
      layOut(renderPills("6M"), row);
      const enlarged = renderPills("6M");
      expect(shown(enlarged, row)[5] >= (FONT_SIZE * AX2) / 2).toBe(true);
      fontScale = 1;
      layOut(renderPills("6M"), { labels: ENGLISH, viewport: HOME });
      expect(paddingOf(renderPills("6M"))).toBe(10);
    });
  });
});

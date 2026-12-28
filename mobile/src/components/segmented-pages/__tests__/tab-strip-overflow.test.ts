import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as tabStripOverflow from "../tab-strip-overflow";
import {
  effectiveStripOffset,
  tabPaddingWithCue,
  tabRevealScrollX,
  tabStripHasMoreAfter,
  trailingNeedsOwnRow,
} from "../tab-strip-overflow";

describe("tabStripHasMoreAfter", () => {
  it("is true while labels run past the trailing edge", () => {
    expect(
      tabStripHasMoreAfter({
        contentWidth: 420,
        viewportWidth: 300,
        offset: 0,
      }),
    ).toBe(true);
    expect(
      tabStripHasMoreAfter({
        contentWidth: 420,
        viewportWidth: 300,
        offset: 60,
      }),
    ).toBe(true);
  });

  it("is false once scrolled to the end, or when every tab fits", () => {
    expect(
      tabStripHasMoreAfter({
        contentWidth: 420,
        viewportWidth: 300,
        offset: 120,
      }),
    ).toBe(false);
    expect(
      tabStripHasMoreAfter({
        contentWidth: 260,
        viewportWidth: 300,
        offset: 0,
      }),
    ).toBe(false);
  });

  it("is false before the strip has been measured", () => {
    expect(
      tabStripHasMoreAfter({ contentWidth: 420, viewportWidth: 0, offset: 0 }),
    ).toBe(false);
  });
});

describe("SegmentedPages tab strip", () => {
  it("disables pager swiping and computes trailing fade from effective overflow", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "..", "index.tsx"),
      "utf8",
    );
    expect(source.includes("tabStripHasMoreAfter(")).toBe(true);
    expect(source.includes("effectiveStripOffset(")).toBe(true);
    expect(source.includes("scrollEnabled={false}")).toBe(true);
  });
});

describe("trailingNeedsOwnRow", () => {
  // Widths observed on a 390-point iPhone: the Home card's header row is 358
  // points wide.
  it("keeps See all beside tabs at default size, in English and German", () => {
    expect(
      trailingNeedsOwnRow({
        rowWidth: 358,
        trailingWidth: 84,
        tabsContentWidth: 300,
        widestTabWidth: 100,
      }),
    ).toBe(false);
    expect(
      trailingNeedsOwnRow({
        rowWidth: 358,
        trailingWidth: 120,
        tabsContentWidth: 420,
        widestTabWidth: 160,
      }),
    ).toBe(false);
  });

  it("moves an enlarged translated action off a sliver of tabs", () => {
    // German at the largest accessibility size left the tabs 38.67 points.
    expect(
      trailingNeedsOwnRow({
        rowWidth: 358,
        trailingWidth: 319.33,
        tabsContentWidth: 1180,
        widestTabWidth: 439,
      }),
    ).toBe(true);
  });

  it("moves the action when the widest tab would no longer fit whole", () => {
    // English at maximum: 183 points remain, but "Net Worth" needs about 300.
    expect(
      trailingNeedsOwnRow({
        rowWidth: 358,
        trailingWidth: 175,
        tabsContentWidth: 900,
        widestTabWidth: 300,
      }),
    ).toBe(true);
  });

  // w23-routine/465: behind the strip's 16 pt inset and clear of the 28 pt
  // fade, a tab needs 44 pt more than its own width. Spanish at AX1 had 3.67 pt
  // more, and French 18.
  it("keeps the action beside the tabs only when the widest one rests whole, clear of the fade", () => {
    const stacksWithRoom = (extra: number) =>
      trailingNeedsOwnRow({
        rowWidth: 357,
        trailingWidth: 357 - (220 + extra),
        tabsContentWidth: 500,
        widestTabWidth: 220,
      });
    expect([0, 15, 16, 43, 44].map(stacksWithRoom)).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    // English at AX2: 232 pt beside "See all", 179 pt of "Net Worth".
    expect(
      trailingNeedsOwnRow({
        rowWidth: 357.33,
        trailingWidth: 125.33,
        tabsContentWidth: 509.67,
        widestTabWidth: 179,
      }),
    ).toBe(false);
  });

  it("never asks for more room than labels that already fit", () => {
    expect(
      trailingNeedsOwnRow({
        rowWidth: 358,
        trailingWidth: 230,
        tabsContentWidth: 110,
        widestTabWidth: 50,
      }),
    ).toBe(false);
  });

  it("waits for both widths before deciding", () => {
    expect(
      trailingNeedsOwnRow({
        rowWidth: 0,
        trailingWidth: 319,
        tabsContentWidth: 0,
        widestTabWidth: 0,
      }),
    ).toBe(false);
    expect(
      trailingNeedsOwnRow({
        rowWidth: 358,
        trailingWidth: 0,
        tabsContentWidth: 900,
        widestTabWidth: 300,
      }),
    ).toBe(false);
  });
});

// w21/887: an RTL strip reports its offset from the other end.
describe("tabStripHasMoreAfter in a right-to-left strip", () => {
  const strip = { contentWidth: 300, viewportWidth: 276 };

  it("shows the fade while a tab is hidden, at the start", () => {
    // The offset is largest at the visual start.
    expect(tabStripHasMoreAfter({ ...strip, offset: 24, rtl: true })).toBe(
      true,
    );
  });

  it("drops the fade once scrolled to the end", () => {
    expect(tabStripHasMoreAfter({ ...strip, offset: 0, rtl: true })).toBe(
      false,
    );
  });

  it("shows none for a strip that fits", () => {
    expect(
      tabStripHasMoreAfter({
        contentWidth: 200,
        viewportWidth: 276,
        offset: 0,
        rtl: true,
      }),
    ).toBe(false);
  });
});

// w21/886: the tapped Liabilities pill stayed cut off under the fade.
describe("tabRevealScrollX", () => {
  const strip = { viewportWidth: 276, offset: 0 };

  it("scrolls a tab cut off at the trailing edge whole into view", () => {
    // Liabilities: starts at 190, 110 wide, in a 276 viewport.
    expect(tabRevealScrollX({ ...strip, tabX: 190, tabWidth: 110 })).toBe(36);
  });

  it("leaves a tab already whole in the viewport", () => {
    expect(tabRevealScrollX({ ...strip, tabX: 0, tabWidth: 90 })).toBe(null);
    expect(tabRevealScrollX({ ...strip, tabX: 100, tabWidth: 120 })).toBe(null);
  });

  it("brings a tab cut off at the leading edge back", () => {
    expect(
      tabRevealScrollX({
        viewportWidth: 276,
        offset: 60,
        tabX: 20,
        tabWidth: 90,
      }),
    ).toBe(8);
    expect(
      tabRevealScrollX({
        viewportWidth: 276,
        offset: 60,
        tabX: 4,
        tabWidth: 90,
      }),
    ).toBe(0);
  });

  // w23-routine/425: the first tab sits at the strip's 16 pt inset, so a
  // gutter of 12 parked the strip at 4 and the pill 4 pt left of the card's
  // content, until relaunch.
  it("scrolls back to the start of the strip to bring the first tab back", () => {
    expect(
      tabRevealScrollX({
        viewportWidth: 234.7,
        offset: 60,
        tabX: 16,
        tabWidth: 140,
        insetLeft: 16,
      }),
    ).toBe(0);
  });

  // w23-routine/465: a whole first tab could still be up to 16 pt out of line.
  it("takes a first or last tab to its end of the strip even when it is whole", () => {
    // Spanish at AX1, scrolled exactly the inset by a tap on the second tab.
    const strip = {
      viewportWidth: 357.33,
      contentWidth: 506,
      insetLeft: 16,
      insetRight: 16,
    };
    const first = { tabX: 16, tabWidth: 222.67 };
    const last = { tabX: 365.33, tabWidth: 120.67 };
    expect(tabRevealScrollX({ ...strip, ...first, offset: 16 })).toBe(0);
    expect(tabRevealScrollX({ ...strip, ...first, offset: 0 })).toBe(null);
    expect(tabRevealScrollX({ ...strip, ...last, offset: 140 })).toBe(
      506 - 357.33,
    );
    // A tab between them stays where it is once whole.
    expect(
      tabRevealScrollX({
        ...strip,
        tabX: 242.67,
        tabWidth: 118.67,
        offset: 16,
      }),
    ).toBe(null);
  });

  it("keeps the gutter before a later tab, whatever the inset", () => {
    expect(
      tabRevealScrollX({
        viewportWidth: 234.7,
        offset: 200,
        tabX: 160,
        tabWidth: 72,
        insetLeft: 16,
      }),
    ).toBe(148);
  });

  it("scrolls on to the end of the strip to bring the last tab in", () => {
    // 400 pt of tabs in a 234 pt viewport: maxOffset 166. The last tab ends
    // 20 pt short of the content's end (its 4 pt margin and the 16 pt inset),
    // so a 12 pt gutter would stop at 158, with the fade still over it.
    const strip = { viewportWidth: 234, offset: 0, contentWidth: 400 };
    expect(
      tabRevealScrollX({ ...strip, tabX: 280, tabWidth: 100, insetRight: 16 }),
    ).toBe(166);
    // A tab with another after it keeps the gutter.
    expect(
      tabRevealScrollX({ ...strip, tabX: 180, tabWidth: 96, insetRight: 16 }),
    ).toBe(54);
  });

  it("does nothing before the strip is measured", () => {
    expect(
      tabRevealScrollX({
        viewportWidth: 0,
        offset: 0,
        tabX: 190,
        tabWidth: 110,
      }),
    ).toBe(null);
  });

  it("clamps targets to the scrollable range when contentWidth is known", () => {
    // 310 pt strip in a 276 pt viewport has maxOffset = 34.
    // Tab [190, 300] asks for 300 - 276 + 12 = 36, which clamps to 34;
    // when already at 34 it returns null.
    expect(
      tabRevealScrollX({
        viewportWidth: 276,
        offset: 0,
        tabX: 190,
        tabWidth: 110,
        contentWidth: 310,
      }),
    ).toBe(34);
    expect(
      tabRevealScrollX({
        viewportWidth: 276,
        offset: 34,
        tabX: 190,
        tabWidth: 110,
        contentWidth: 310,
      }),
    ).toBe(null);
    // A strip that fits inside the viewport never scrolls.
    expect(
      tabRevealScrollX({
        viewportWidth: 276,
        offset: 0,
        tabX: 180,
        tabWidth: 90,
        contentWidth: 276,
      }),
    ).toBe(null);
  });
});

// w23-routine/297: RTL starts anchored to the right edge (`maxOffset`) before
// any `onScroll` fires, and preserves `rtlOffsetFromRight` across resizes.
describe("effectiveStripOffset", () => {
  it("clamps LTR offsets to [0, maxOffset] once measured", () => {
    expect(
      effectiveStripOffset({
        contentWidth: 420,
        viewportWidth: 276,
        offset: 40,
        rtlOffsetFromRight: 0,
        rtl: false,
      }),
    ).toBe(40);
    expect(
      effectiveStripOffset({
        contentWidth: 420,
        viewportWidth: 276,
        offset: 200,
        rtlOffsetFromRight: 0,
        rtl: false,
      }),
    ).toBe(144);
  });

  it("returns maxOffset on initial RTL mount before any scroll and 0 at the trailing end", () => {
    expect(
      effectiveStripOffset({
        contentWidth: 420,
        viewportWidth: 276,
        offset: 0,
        rtlOffsetFromRight: 0,
        rtl: true,
      }),
    ).toBe(144);
    expect(
      effectiveStripOffset({
        contentWidth: 420,
        viewportWidth: 276,
        offset: 0,
        rtlOffsetFromRight: 144,
        rtl: true,
      }),
    ).toBe(0);
    expect(
      effectiveStripOffset({
        contentWidth: 240,
        viewportWidth: 276,
        offset: 0,
        rtlOffsetFromRight: 50,
        rtl: true,
      }),
    ).toBe(0);
  });
});

// w23-routine/297: behavioral checks for RTL initial fade before onScroll,
// RTL tap-to-reveal, and live Dynamic Type (`large -> AX2`) active-tab
// re-reveal in both LTR and RTL.
describe("SegmentedPages reveal and RTL overflow fade (w23-routine/297)", () => {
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
      const cell = slot(() =>
        typeof initial === "function" ? (initial as () => unknown)() : initial,
      );
      const setState = (next: unknown) => {
        cell.value =
          typeof next === "function"
            ? (next as (prev: unknown) => unknown)(cell.value)
            : next;
      };
      return [cell.value, setState];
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
          View: "View",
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
      if (id === "react-native-gesture-handler") {
        return { GestureDetector: "GestureDetector" };
      }
      if (id === "react-native-pager-view") {
        return { __esModule: true, default: "PagerView" };
      }
      if (id === "@/common/hooks/use-theme-style") {
        return { useThemeStyle: (fn: (theme: unknown) => unknown) => fn({}) };
      }
      // Reduce Motion off: these taps glide the strip (reduce-motion.test.ts
      // covers the setting on).
      if (id === "@/common/hooks/use-reduce-motion") {
        return { useReduceMotion: () => false };
      }
      if (id === "@/common/theme") {
        return {
          fontSizes: { lg: 16 },
          fontWeights: { regular: "400", medium: "500" },
          useTheme: () => ({ colorTheme: { controlFill: "#f5f4ef" } }),
        };
      }
      if (id === "@/common/theme/spacing") {
        return { iconActionSize: 44 };
      }
      if (id === "@/common/horizontal-swipe-owner") {
        return { useHorizontalSwipeOwnerGesture: () => ({}) };
      }
      if (id === "@/common/accessibility") {
        return { tabRole: "tab" };
      }
      if (id === "./tab-strip-overflow") {
        return tabStripOverflow;
      }
      return stubModule;
    },
  });

  const SegmentedPages = exportsObj.SegmentedPages as (
    props: Record<string, unknown>,
  ) => Node;

  const ltrTabs = ["Net Worth", "Assets", "Liabilities"];
  const rtlTabs = ["ارزش خالص", "دارایی‌ها", "بدهی‌ها"];
  const pages = ["p0", "p1", "p2"];

  function renderStrip(tabs: string[], initialIndex = 0): Node {
    cursor = 0;
    return SegmentedPages({
      tabs,
      pages,
      height: 240,
      initialIndex,
      trailing: "SeeAll",
    });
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

  const scrollViewOf = (tree: Node) =>
    findAll(tree, (node) => node.type === "ScrollView")[0];
  const tabsOf = (tree: Node) =>
    findAll(tree, (node) => node.type === "TouchableOpacity");
  const hasFade = (tree: Node) =>
    findAll(
      tree,
      (node) => node.type === "View" && node.props.pointerEvents === "none",
    ).length > 0;

  const fireTabLayout = (node: Node, x: number, width: number): void => {
    node.props.onLayout({
      nativeEvent: { layout: { x, y: 0, width, height: 32 } },
    });
  };

  const attachScrollSpy = (tree: Node): ScrollCall[] => {
    const calls: ScrollCall[] = [];
    const scrollView = scrollViewOf(tree);
    scrollView.props.ref.current = {
      scrollTo: ({ x, animated }: ScrollCall) => calls.push({ x, animated }),
    };
    const pagerView = findAll(tree, (node) => node.type === "PagerView")[0];
    pagerView.props.ref.current = { setPage() {} };
    return calls;
  };

  const flatten = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatten))
      : ((style || {}) as Record<string, unknown>);

  // Widths the iPhone 17e reports: the 357.33 pt row, See all, and the labels.
  type Widths = { scale: number; trailing: number; labels: number[] };
  const ROW = 357.33;
  const AX1 = 1.786;
  const AX2 = 2.143;
  const ENGLISH = { scale: 1, trailing: 81.67, labels: [76, 50.33, 70] };
  const UKRAINIAN = {
    scale: 1,
    trailing: 126.33,
    labels: [98.67, 55.33, 105.33],
  };
  const SLOVAK = { scale: 1, trailing: 140.67, labels: [91, 46.33, 62] };
  const RUSSIAN = { scale: 1, trailing: 129.67, labels: [118, 57.67, 116] };
  const CHINESE = { scale: 1, trailing: 93.67, labels: [47.67, 32, 32] };
  const SPANISH_AX1 = {
    scale: AX1,
    trailing: 131,
    labels: [198.67, 94.67, 96.67],
  };
  const ENGLISH_AX2 = {
    scale: AX2,
    trailing: 125.33,
    labels: [155, 103.67, 143],
  };
  const PORTUGUESE_AX2 = {
    scale: AX2,
    trailing: 149.67,
    labels: [186, 94.33, 132.33],
  };
  const PERSIAN_AX2 = { scale: AX2, trailing: 157, labels: [163, 110, 105.67] };

  const headerRowOf = (tree: Node) =>
    findAll(
      tree,
      (node) =>
        node.type === "View" && typeof node.props.onLayout === "function",
    )[0];
  const isStacked = (tree: Node) =>
    flatten(headerRowOf(tree).props.style).flexDirection === "column-reverse";
  /** The room beside each label: the tab's padding and its 1 pt edge. */
  const paddingOf = (tree: Node) =>
    Number(flatten(tabsOf(tree)[0].props.style).paddingHorizontal) + 1;

  /** Where the strip puts everything, read from its start. */
  const geometry = (tree: Node, { trailing, labels }: Widths) => {
    const stacked = isStacked(tree);
    const padding = paddingOf(tree);
    let x = 16;
    const tabs = labels.map((label) => {
      const tab = { x, width: label + 2 * padding };
      x += tab.width + 4;
      return tab;
    });
    return {
      padding,
      tabs,
      viewport: stacked ? ROW : ROW - trailing,
      content: x + (stacked ? 16 : 8),
    };
  };

  // One native layout pass over the rendered tree, its events in the order
  // the device sends them: See all comes last.
  const layOut = (tree: Node, widths: Widths): void => {
    const { tabs, viewport, content } = geometry(tree, widths);
    headerRowOf(tree).props.onLayout({
      nativeEvent: { layout: { width: ROW } },
    });
    scrollViewOf(tree).props.onLayout({
      nativeEvent: { layout: { width: viewport } },
    });
    scrollViewOf(tree).props.onContentSizeChange(content, 60);
    tabsOf(tree).forEach((tab, index) => {
      const { x, width } = tabs[index];
      fireTabLayout(tab, isRTL ? content - x - width : x, width);
      findAll(tab, (node) => node.type === "Text")[0].props.onLayout?.({
        nativeEvent: { layout: { width: widths.labels[index] } },
      });
    });
    findAll(
      tree,
      (node) =>
        node.type === "View" && typeof node.props.onLayout === "function",
    )[1].props.onLayout({
      nativeEvent: { layout: { width: widths.trailing } },
    });
  };

  /** Lays the strip out until it settles: a change of row or padding does so again. */
  const settle = (widths: Widths): Node => {
    fontScale = widths.scale;
    let tree = renderStrip(isRTL ? rtlTabs : ltrTabs);
    for (let pass = 0; pass < 3; pass++) {
      layOut(tree, widths);
      tree = renderStrip(isRTL ? rtlTabs : ltrTabs);
    }
    return tree;
  };

  const mount = (widths: Widths) => {
    fontScale = widths.scale;
    const scrollCalls = attachScrollSpy(renderStrip(isRTL ? rtlTabs : ltrTabs));
    return { tree: settle(widths), scrollCalls };
  };

  beforeEach(() => {
    fontScale = 1;
    isRTL = false;
    slots = [];
  });

  it("re-reveals the active Liabilities tab in LTR on live large -> AX2 in either layout order (Repro A)", () => {
    for (const contentFirst of [false, true]) {
      fontScale = 1;
      isRTL = false;
      slots = [];

      let tree = renderStrip(ltrTabs);
      const scrollCalls = attachScrollSpy(tree);

      // At `large`, viewport 268, content 310 -> Liabilities [190, 298] is clipped.
      scrollViewOf(tree).props.onLayout({
        nativeEvent: { layout: { width: 268 } },
      });
      scrollViewOf(tree).props.onContentSizeChange(310, 36);
      fireTabLayout(tabsOf(tree)[0], 16, 94);
      fireTabLayout(tabsOf(tree)[1], 114, 72);
      fireTabLayout(tabsOf(tree)[2], 190, 108);
      tree = renderStrip(ltrTabs);
      expect(hasFade(tree)).toBe(true);

      // Tapping Liabilities scrolls it into view (clamped to maxOffset = 42) and clears the fade.
      tabsOf(tree)[2].props.onPress();
      expect(scrollCalls).toEqual([{ x: 42, animated: true }]);
      tree = renderStrip(ltrTabs);
      expect(hasFade(tree)).toBe(false);

      // Live Dynamic Type jump to AX2 widens content to 562 while viewport stays 250.
      // Liabilities moves to [370, 550], past 42 + 250 = 292.
      fontScale = 2;
      tree = renderStrip(ltrTabs);
      scrollViewOf(tree).props.onLayout({
        nativeEvent: { layout: { width: 250 } },
      });
      if (contentFirst) {
        scrollViewOf(tree).props.onContentSizeChange(562, 58);
        fireTabLayout(tabsOf(tree)[2], 370, 180);
      } else {
        fireTabLayout(tabsOf(tree)[2], 370, 180);
        scrollViewOf(tree).props.onContentSizeChange(562, 58);
      }

      // Clamped target: 550 - 250 + 12 = 312 === 562 - 250.
      expect(scrollCalls[scrollCalls.length - 1]).toEqual({
        x: 312,
        animated: false,
      });
    }
  });

  // w23-routine/425: Liabilities, then Net Worth, left the strip at 4 and the
  // Net Worth pill 4 pt into its inset, out of line with the headline below.
  it("returns the strip to its start when Net Worth comes back from Liabilities", () => {
    let tree = renderStrip(ltrTabs);
    const scrollCalls = attachScrollSpy(tree);
    scrollViewOf(tree).props.onLayout({
      nativeEvent: { layout: { width: 268 } },
    });
    scrollViewOf(tree).props.onContentSizeChange(310, 36);
    fireTabLayout(tabsOf(tree)[0], 16, 94);
    fireTabLayout(tabsOf(tree)[1], 114, 72);
    fireTabLayout(tabsOf(tree)[2], 190, 108);
    tree = renderStrip(ltrTabs);

    tabsOf(tree)[2].props.onPress();
    tree = renderStrip(ltrTabs);
    tabsOf(tree)[0].props.onPress();
    expect(scrollCalls).toEqual([
      { x: 42, animated: true },
      { x: 0, animated: true },
    ]);
  });

  it("takes a stacked strip to its end for the last tab, leaving no fade over it", () => {
    // Widths from German at AX2 on the iPhone 17e: the first tab no longer
    // fits beside See all, which takes its own row and gives the tabs the row.
    let tree = renderStrip(ltrTabs);
    const scrollCalls = attachScrollSpy(tree);
    const [headerRow, trailingBox] = findAll(
      tree,
      (node) =>
        node.type === "View" && typeof node.props.onLayout === "function",
    );
    headerRow.props.onLayout({ nativeEvent: { layout: { width: 358 } } });
    trailingBox.props.onLayout({ nativeEvent: { layout: { width: 200 } } });
    fireTabLayout(tabsOf(tree)[0], 16, 253);
    fireTabLayout(tabsOf(tree)[1], 273, 175);
    fireTabLayout(tabsOf(tree)[2], 452, 281);
    scrollViewOf(tree).props.onContentSizeChange(753, 58);
    tree = renderStrip(ltrTabs);
    scrollViewOf(tree).props.onLayout({
      nativeEvent: { layout: { width: 357 } },
    });
    tree = renderStrip(ltrTabs);
    expect(hasFade(tree)).toBe(true);

    // The last tab ends 20 pt before the strip does: a 12 pt gutter would stop
    // at 388 of 396, with the fade still drawn over it.
    tabsOf(tree)[2].props.onPress();
    expect(scrollCalls).toEqual([{ x: 396, animated: true }]);
    tree = renderStrip(ltrTabs);
    expect(hasFade(tree)).toBe(false);
  });

  // w23-routine/426: the selected label is set in the medium weight. It grew
  // after the reveal had scrolled the strip, so German's last tab at AX2 came
  // to rest 4.67 pt short of the end, under the fade; scrolling again from the
  // layout handlers jumped the strip instead of letting it glide.
  describe("when the selected label is set bolder", () => {
    const texts = (tab: Node) => findAll(tab, (node) => node.type === "Text");
    // The text laid out in the flow is the one the tab takes its width from.
    const sizingText = (tab: Node) =>
      texts(tab).find(
        (text) => flatten(text.props.style).position !== "absolute",
      )!;

    // As on the device: a tab is as wide as the text that sizes it, and the
    // medium weight draws German's labels at AX2 3 to 8.67 pt wider.
    const REGULAR = [249, 172, 277];
    const MEDIUM = [253, 175, 285.67];
    const layOut = (tree: Node): number => {
      let x = 16;
      tabsOf(tree).forEach((tab, index) => {
        const width =
          flatten(sizingText(tab).props.style).fontWeight === "500"
            ? MEDIUM[index]
            : REGULAR[index];
        fireTabLayout(tab, x, width);
        x += width + 4;
      });
      const contentWidth = x + 16;
      scrollViewOf(tree).props.onContentSizeChange(contentWidth, 58);
      return contentWidth;
    };

    it("glides a stacked strip once, to its end, for the last tab", () => {
      let tree = renderStrip(ltrTabs);
      const scrollCalls = attachScrollSpy(tree);
      const [headerRow, trailingBox] = findAll(
        tree,
        (node) =>
          node.type === "View" && typeof node.props.onLayout === "function",
      );
      headerRow.props.onLayout({ nativeEvent: { layout: { width: 358 } } });
      trailingBox.props.onLayout({ nativeEvent: { layout: { width: 200 } } });
      layOut(tree);
      tree = renderStrip(ltrTabs);
      scrollViewOf(tree).props.onLayout({
        nativeEvent: { layout: { width: 357 } },
      });
      tree = renderStrip(ltrTabs);

      tabsOf(tree)[2].props.onPress();
      tree = renderStrip(ltrTabs);
      const contentWidth = layOut(tree);
      tree = renderStrip(ltrTabs);
      expect(scrollCalls).toEqual([{ x: contentWidth - 357, animated: true }]);
      expect(hasFade(tree)).toBe(false);
    });

    it("reads each tab's label once", () => {
      const tree = renderStrip(ltrTabs);
      for (const tab of tabsOf(tree)) {
        const spoken = texts(tab).filter(
          (text) =>
            !text.props.accessibilityElementsHidden &&
            text.props.importantForAccessibility !== "no-hide-descendants",
        );
        expect(spoken.length).toBe(1);
      }
    });
  });

  // w23-routine/465: the strip is laid out beside See all before See all is
  // measured. The reveal then scrolled a first tab with less than its 16 pt
  // inset to spare, and the strip stayed scrolled.
  describe("when the first tab has too little room beside See all", () => {
    for (const [name, widths, rtl] of [
      ["Spanish at AX1", SPANISH_AX1, false],
      ["the same widths right to left", SPANISH_AX1, true],
      ["Persian at AX2", PERSIAN_AX2, true],
    ] as [string, Widths, boolean][]) {
      it(`gives See all its own row without scrolling the strip: ${name}`, () => {
        isRTL = rtl;
        const { tree, scrollCalls } = mount(widths);
        expect(scrollCalls).toEqual([]);
        expect(isStacked(tree)).toBe(true);
        expect(hasFade(tree)).toBe(true);
      });
    }

    it("keeps one row for English at AX2, which has the room", () => {
      const { tree, scrollCalls } = mount(ENGLISH_AX2);
      expect(scrollCalls).toEqual([]);
      expect(isStacked(tree)).toBe(false);
    });

    it("brings the first tab back to its place after the second was tapped", () => {
      const { tree, scrollCalls } = mount(SPANISH_AX1);
      tabsOf(tree)[1].props.onPress();
      const next = renderStrip(ltrTabs);
      expect(scrollCalls.length).toBe(1);
      expect(scrollCalls[0].x > 16).toBe(true);
      tabsOf(next)[0].props.onPress();
      expect(scrollCalls[1]).toEqual({ x: 0, animated: true });
    });

    // Yoga takes a zero basis as the strip's height inside the auto-height
    // row, and the status line's layout pass left every tab without its label.
    it("takes the strip's height from its tabs", () => {
      const { tree } = mount(SPANISH_AX1);
      const style = flatten(scrollViewOf(tree).props.style);
      expect(style.flex).toBe(undefined);
      expect(style.flexBasis).toBe(undefined);
      expect(style.height).toBe(undefined);
    });
  });

  // w23-routine/471: the strip's end fell in the gap after a whole second tab,
  // where its fade covers nothing, so nothing showed that Liabilities exists.
  describe("shows that a tab is out of view", () => {
    /** What the strip shows once scrolled `by` from its start. */
    const view = (tree: Node, widths: Widths, by = 0) => {
      const { tabs, padding, viewport } = geometry(tree, widths);
      return tabs.map(({ x, width }) => ({
        // Points between the strip's end and the tab, and its label.
        tabEnd: viewport + by - (x + width),
        labelStart: viewport + by - (x + padding),
        labelEnd: viewport + by - (x + width - padding),
      }));
    };
    /** How far the last scroll went from the strip's start. */
    const scrolled = (tree: Node, widths: Widths, calls: ScrollCall[]) => {
      const { content, viewport } = geometry(tree, widths);
      const { x } = calls[calls.length - 1];
      return isRTL ? content - viewport - x : x;
    };

    for (const [name, widths] of [
      ["Ukrainian", UKRAINIAN],
      ["Slovak", SLOVAK],
      ["Portuguese at AX2", PORTUGUESE_AX2],
      ["Persian at AX2", PERSIAN_AX2],
    ] as [string, Widths][]) {
      for (const rtl of [false, true]) {
        it(`opens with part of the third label in front of the fade's darker half: ${name}, ${rtl ? "right to left" : "left to right"}`, () => {
          isRTL = rtl;
          const { tree, scrollCalls } = mount(widths);
          const [first, second, third] = view(tree, widths);
          expect(third.labelStart >= 20).toBe(true);
          expect(third.labelEnd < 0).toBe(true);
          // The tabs before it are clear of the fade.
          expect(first.tabEnd >= 28 && second.tabEnd >= 28).toBe(true);
          expect(scrollCalls).toEqual([]);
        });
      }
    }

    it("cuts the second label where the third is too far off to show", () => {
      const { tree } = mount(SPANISH_AX1);
      const [, second] = view(tree, SPANISH_AX1);
      // "Activos" ended 8 pt before the edge, whole under a light fade.
      expect(second.labelEnd < 4 && second.labelStart > 28).toBe(true);
    });

    it("leaves a strip alone when it fits, or already cuts a label", () => {
      for (const widths of [ENGLISH, RUSSIAN, CHINESE, ENGLISH_AX2]) {
        slots = [];
        expect(paddingOf(mount(widths).tree)).toBe(12);
      }
    });

    for (const rtl of [false, true]) {
      it(`brings a middle tab in with part of the next label, ${rtl ? "right to left" : "left to right"}`, () => {
        isRTL = rtl;
        for (const widths of [RUSSIAN, ENGLISH_AX2]) {
          slots = [];
          const { tree, scrollCalls } = mount(widths);
          tabsOf(tree)[1].props.onPress();
          expect(scrollCalls.length).toBe(1);
          const by = scrolled(tree, widths, scrollCalls);
          const [, second, third] = view(tree, widths, by);
          expect(Math.round(third.labelStart)).toBe(20);
          expect(second.tabEnd >= 28).toBe(true);
          // And back to the start for the first.
          const next = renderStrip(isRTL ? rtlTabs : ltrTabs);
          tabsOf(next)[0].props.onPress();
          expect(Math.round(scrolled(next, widths, scrollCalls))).toBe(0);
        }
      });

      it(`moves a middle tab that is whole but under the fade, ${rtl ? "right to left" : "left to right"}`, () => {
        isRTL = rtl;
        const { tree, scrollCalls } = mount(RUSSIAN);
        const { content, viewport } = geometry(tree, RUSSIAN);
        // A drag that leaves Assets' end at the strip's edge.
        const dragged = -view(tree, RUSSIAN)[1].tabEnd + 1;
        scrollViewOf(tree).props.onScroll({
          nativeEvent: {
            contentOffset: { x: rtl ? content - viewport - dragged : dragged },
            contentSize: { width: content },
            layoutMeasurement: { width: viewport },
          },
        });
        tabsOf(renderStrip(rtl ? rtlTabs : ltrTabs))[1].props.onPress();
        const by = scrolled(tree, RUSSIAN, scrollCalls);
        expect(Math.round(view(tree, RUSSIAN, by)[2].labelStart)).toBe(20);
      });
    }

    it("leaves a middle tab that shows the next label where it is", () => {
      const { tree, scrollCalls } = mount(UKRAINIAN);
      tabsOf(tree)[1].props.onPress();
      expect(scrollCalls).toEqual([]);
    });

    it("measures again when the text size changes while the card is open", () => {
      mount(UKRAINIAN);
      expect(paddingOf(settle(ENGLISH_AX2))).toBe(12);
      const [, , third] = view(settle(UKRAINIAN), UKRAINIAN);
      expect(third.labelStart >= 20).toBe(true);
    });

    it("finds a padding for every phone from 343 pt wide", () => {
      for (const { scale, trailing, labels } of [
        UKRAINIAN,
        SLOVAK,
        RUSSIAN,
        SPANISH_AX1,
        PORTUGUESE_AX2,
        PERSIAN_AX2,
      ]) {
        // Beside See all at the default size, on its own row above it.
        const used = 32.67 + (scale === 1 ? trailing : 0);
        for (let screen = 343; screen <= 440; screen++) {
          const viewport = screen - used;
          const padding = tabPaddingWithCue({
            labels,
            viewportWidth: viewport,
            endInset: scale === 1 ? 8 : 16,
            fontSize: 16 * scale,
          });
          let start = 16 + padding;
          const shown = labels.map((label) => {
            const from = viewport - start;
            start += label + 2 * padding + 4;
            return { from, to: from - label };
          });
          const last = shown[2];
          const cue =
            last.from >= 20 ||
            shown.some(({ from, to }) => from >= 20 && to <= 8);
          expect(cue).toBe(true);
          expect(Math.abs(padding - 12) <= 6).toBe(true);
        }
      }
    });
  });

  it("reveals clipped بدهی‌ها on tap at large and re-reveals it on live large -> AX2 in Persian RTL (Repro B)", () => {
    for (const contentFirst of [false, true]) {
      fontScale = 1;
      isRTL = true;
      slots = [];

      let tree = renderStrip(rtlTabs);
      const scrollCalls = attachScrollSpy(tree);

      // At `large` in RTL, viewport 260, content 292 -> resting offset is 32.
      // بدهی‌ها sits at [12, 92], clipped on its left edge (12 < 32).
      scrollViewOf(tree).props.onLayout({
        nativeEvent: { layout: { width: 260 } },
      });
      scrollViewOf(tree).props.onContentSizeChange(292, 36);
      fireTabLayout(tabsOf(tree)[0], 186, 90);
      fireTabLayout(tabsOf(tree)[1], 96, 86);
      fireTabLayout(tabsOf(tree)[2], 12, 80);

      // Initial mount shows the trailing fade before any user scroll.
      tree = renderStrip(rtlTabs);
      expect(hasFade(tree)).toBe(true);
      expect(scrollCalls).toEqual([]);

      // Tapping clipped بدهی‌ها scrolls to 0 (animated) and clears the fade.
      tabsOf(tree)[2].props.onPress();
      expect(scrollCalls).toEqual([{ x: 0, animated: true }]);
      tree = renderStrip(rtlTabs);
      expect(hasFade(tree)).toBe(false);

      // Live Dynamic Type jump to AX2 widens content to 560 (maxOffset = 330).
      // Native RTL preserves rtlOffsetFromRight (32) -> resting offset jumps to 298,
      // pushing بدهی‌ها [12, 162] off the left edge; the strip must scroll back to 0.
      fontScale = 2;
      tree = renderStrip(rtlTabs);
      scrollViewOf(tree).props.onLayout({
        nativeEvent: { layout: { width: 230 } },
      });
      if (contentFirst) {
        scrollViewOf(tree).props.onContentSizeChange(560, 58);
        fireTabLayout(tabsOf(tree)[2], 12, 150);
      } else {
        fireTabLayout(tabsOf(tree)[2], 12, 150);
        scrollViewOf(tree).props.onContentSizeChange(560, 58);
      }

      expect(scrollCalls[scrollCalls.length - 1]).toEqual({
        x: 0,
        animated: false,
      });

      // Tapping rightmost ارزش خالص ([374, 544]) scrolls it whole into view
      // and brings the trailing fade back. Only the 16 pt leading inset lies
      // past it, so the strip goes on to its end, maxOffset 330, rather than
      // stopping a 12 pt gutter short at 326 (w23-routine/425).
      tree = renderStrip(rtlTabs);
      fireTabLayout(tabsOf(tree)[0], 374, 170);
      tabsOf(tree)[0].props.onPress();
      expect(scrollCalls[scrollCalls.length - 1]).toEqual({
        x: 330,
        animated: true,
      });
      tree = renderStrip(rtlTabs);
      expect(hasFade(tree)).toBe(true);
    }
  });

  it("shows the trailing fade on fresh Persian RTL mount at AX2 before any onScroll and clears it at the trailing end (Repro C)", () => {
    fontScale = 2;
    isRTL = true;

    let tree = renderStrip(rtlTabs);
    const scrollCalls = attachScrollSpy(tree);

    // Fresh mount at AX2: viewport 230, content 560, no onScroll has fired.
    scrollViewOf(tree).props.onLayout({
      nativeEvent: { layout: { width: 230 } },
    });
    fireTabLayout(tabsOf(tree)[0], 374, 170);
    fireTabLayout(tabsOf(tree)[1], 180, 180);
    fireTabLayout(tabsOf(tree)[2], 12, 150);
    scrollViewOf(tree).props.onContentSizeChange(560, 58);

    // Trailing fade renders immediately and active ارزش خالص does not jolt.
    tree = renderStrip(rtlTabs);
    expect(hasFade(tree)).toBe(true);
    expect(scrollCalls).toEqual([]);

    // Scrolling manually to the trailing (left) end (x = 0) clears the fade.
    scrollViewOf(tree).props.onScroll({
      nativeEvent: {
        contentOffset: { x: 0 },
        contentSize: { width: 560 },
        layoutMeasurement: { width: 230 },
      },
    });
    tree = renderStrip(rtlTabs);
    expect(hasFade(tree)).toBe(false);

    // Scrolling back toward the start restores the fade.
    scrollViewOf(tree).props.onScroll({
      nativeEvent: {
        contentOffset: { x: 120 },
        contentSize: { width: 560 },
        layoutMeasurement: { width: 230 },
      },
    });
    tree = renderStrip(rtlTabs);
    expect(hasFade(tree)).toBe(true);
  });

  it("does not jump an already-visible leading tab during live large -> AX2 in RTL even when onContentSizeChange arrives first", () => {
    isRTL = true;
    let tree = renderStrip(rtlTabs);
    const scrollCalls = attachScrollSpy(tree);

    scrollViewOf(tree).props.onLayout({
      nativeEvent: { layout: { width: 260 } },
    });
    scrollViewOf(tree).props.onContentSizeChange(292, 36);
    fireTabLayout(tabsOf(tree)[0], 186, 90);
    expect(scrollCalls).toEqual([]);

    // Live AX2: onContentSizeChange arrives before tab[0] remeasures for fontScale=2.
    // Stale large layout [186, 276] must not trigger a bogus scroll toward the left.
    fontScale = 2;
    tree = renderStrip(rtlTabs);
    scrollViewOf(tree).props.onContentSizeChange(560, 58);
    expect(scrollCalls).toEqual([]);

    fireTabLayout(tabsOf(tree)[0], 374, 170);
    expect(scrollCalls).toEqual([]);
  });
});

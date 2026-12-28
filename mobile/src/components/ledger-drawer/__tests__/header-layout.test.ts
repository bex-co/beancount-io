import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as spacing from "../../../common/theme/spacing";
import * as typography from "../../../common/theme/typography";
import * as layout from "../header-layout";
import * as menuWidth from "../../menu-button/menu-width";

// Execute the real component bodies. Only native hosts and external state are
// substituted; assertions inspect their rendered props, not source strings.
type Node = {
  type: string;
  props: Record<string, any>;
  children: Node[];
};
let fontScale = 1;
let guest: { ledgerId: string } | null = null;
let drawerOpens = 0;
let notificationReads = 0;
let errorCount = 0;
const react = {
  createElement(type: any, props: any, ...children: any[]) {
    return typeof type === "function"
      ? type({ ...props, children })
      : { type, props: props ?? {}, children: children.flat().filter(Boolean) };
  },
  useMemo: (fn: () => unknown) => fn(),
  useRef: () => ({ current: null }),
  useState: (initial: unknown) => [initial, () => {}],
};
const theme = {
  ...spacing,
  ...typography,
  useTheme: () => ({ colorTheme: {} }),
};
function loadComponent(file: string): any {
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
  vm.runInNewContext(source, {
    exports,
    React: react,
    require(id: string) {
      if (id === "react") return react;
      if (id === "react-native")
        return {
          View: "View",
          Text: "Text",
          TouchableOpacity: "TouchableOpacity",
          Pressable: "Pressable",
          Modal: "Modal",
          ScrollView: "ScrollView",
          StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
          useWindowDimensions: () => ({ fontScale }),
          Platform: { OS: "ios" },
        };
      if (id === "@expo/vector-icons") return { Ionicons: "Icon" };
      if (id === "expo-router") return { router: { push() {} } };
      if (id === "@/common/theme") return theme;
      if (id === "@/common/theme/spacing") return spacing;
      if (id === "./header-layout") return layout;
      if (id.startsWith("@/common/hooks/use-translations"))
        return { useTranslations: () => ({ t: (key: string) => key }) };
      if (id.endsWith("use-ledger-errors"))
        return {
          useLedgerErrors: () => {
            notificationReads += 1;
            return { count: errorCount };
          },
        };
      if (id === "@/common/guest/guest-context")
        return { useGuest: () => guest };
      if (id.startsWith("@/common/hooks"))
        return {
          useThemeStyle: (fn: any) => fn({}),
          useCloseOnLink: () => undefined,
        };
      if (id === "./ledger-drawer-context")
        return {
          useLedgerDrawer: () => ({
            openDrawer() {
              drawerOpens += 1;
            },
          }),
        };
      if (id === "../menu-button")
        return loadComponent(
          path.join(__dirname, "../../menu-button/index.tsx"),
        );
      if (id === "@/components/header-tap-area")
        return loadComponent(
          path.join(__dirname, "../../header-tap-area/index.tsx"),
        );
      if (id === "react-native-gesture-handler")
        return { PureNativeButton: "UIControl" };
      if (id === "./pending-action")
        return { createPendingMenuAction: () => ({ flush() {} }) };
      if (id === "./menu-width") return menuWidth;
      if (id === "@/common/rtl") return { LEADING_TEXT_ALIGN: "left" };
      throw new Error(`Unexpected dependency: ${id}`);
    },
  });
  return exports;
}
const { LedgerDrawerHeader } = loadComponent(
  path.join(__dirname, "../ledger-drawer-header.tsx"),
);
const flattenStyle = (style: any): any => Object.assign({}, ...[style].flat());
const buttons = (node: Node): Node[] => [
  ...(node.props.accessibilityRole === "button" ? [node] : []),
  ...node.children.flatMap((child) =>
    typeof child === "object" ? buttons(child) : [],
  ),
];

describe("tab header layout contract", () => {
  it("opens the shared drawer without mounting account notifications", () => {
    guest = { ledgerId: "open_ledger/example" };
    drawerOpens = 0;
    notificationReads = 0;
    const tree: Node = LedgerDrawerHeader({ title: "Reports" });
    const controls = buttons(tree);
    expect(controls.length).toBe(1);
    expect(controls[0].props.accessibilityLabel).toBe("openLedgerDrawer");
    controls[0].props.onPress();
    expect(drawerOpens).toBe(1);
    expect(notificationReads).toBe(0);
    guest = null;
  });
  for (const [scale, expectedHeight] of [
    [1, 50],
    [1.4, 58],
    [2, 72],
    [3, 96],
  ]) {
    it(`keeps all tab/action states equal at font scale ${scale}`, () => {
      fontScale = scale;
      const action = { icon: "plus", accessibilityLabel: "Add", onPress() {} };
      const cases = [
        {
          title: "Home",
          action: { icon: "plus", accessibilityLabel: "Add", items: [] },
        },
        { title: "Transactions", action },
        { title: "Accounts", action },
        { title: "Files", action: { ...action, disabled: true } },
        { title: "Reports" },
        { title: "只读账本", action: false },
      ];
      const trees: Node[] = cases.map((props) => LedgerDrawerHeader(props));
      const heights = trees.map(
        (tree) => flattenStyle(tree.props.style).height,
      );
      expect(new Set(heights).size).toBe(1);
      // Equal heights alone would allow accidentally enlarging every tab.
      expect(heights[0]).toBe(expectedHeight);
      expect(heights[0] - 24 >= 24 * scale).toBe(true);
      for (const tree of trees) {
        const barStyle = flattenStyle(tree.props.style);
        const availableHeight =
          barStyle.height - 2 * (barStyle.paddingVertical ?? 0);
        const [left, , right] = tree.children;
        expect(flattenStyle(left.props.style).width).toBe(
          flattenStyle(right.props.style).width,
        );
        for (const button of buttons(tree)) {
          const style = flattenStyle(
            typeof button.props.style === "function"
              ? button.props.style({ pressed: false })
              : button.props.style,
          );
          expect(style.width).toBe(44);
          expect(style.height).toBe(44);
          expect(style.height <= availableHeight).toBe(true);
        }
      }
      expect(buttons(trees[4]).length).toBe(2);
      expect(buttons(trees[5]).length).toBe(2);
      expect(buttons(trees[3])[2].props.disabled).toBe(true);
    });
  }

  // w23-routine/503: iOS scrolls the page to its top for a tap in the top 64 pt,
  // where these buttons start, unless a UIControl takes the touch.
  it("covers every button, its hit slop included, with a UIControl", () => {
    const action = { icon: "plus", accessibilityLabel: "Add" };
    for (const props of [
      { title: "Home", action: { ...action, items: [] } },
      { title: "Transactions", action: { ...action, onPress() {} } },
    ]) {
      const controls = buttons(LedgerDrawerHeader(props));
      expect(controls.length).toBe(3);
      for (const button of controls) {
        const cover = button.children.filter((el) => el.type === "UIControl");
        expect(cover.length).toBe(1);
        expect(flattenStyle(cover[0].props.style).margin).toBe(
          -(button.props.hitSlop ?? 0),
        );
      }
    }
  });

  // w21/246: at AX2 the Transactions tab's header read "Transacti…", because the
  // title scales with Dynamic Type between two fixed action groups.
  it("lets the title shrink to fit rather than truncate", () => {
    fontScale = 2.35;
    for (const title of ["Transactions", "Transaktionen", "Reports"]) {
      const tree: Node = LedgerDrawerHeader({ title });
      const find = (node: Node): Node | undefined =>
        node.type === "Text" && node.children.includes(title as never)
          ? node
          : node.children
              .filter((child) => typeof child === "object")
              .map(find)
              .find(Boolean);
      const text = find(tree);
      expect(text !== undefined).toBe(true);
      expect(text!.props.numberOfLines).toBe(1);
      expect(text!.props.adjustsFontSizeToFit).toBe(true);
      // Low enough that the longest title fits the ~190 pt between the groups.
      expect(text!.props.minimumFontScale <= 0.65).toBe(true);
      // w23-routine/339: shrinking scales only the font, so a fixed lineHeight
      // left a shrunk title in a full-size line box, 5.5 pt below the buttons.
      expect(flattenStyle(text!.props.style).lineHeight).toBe(undefined);
    }
    fontScale = 1;
  });

  // w23-routine/371: a pushed screen's native bar reads its title as a heading,
  // but this bar's title was plain text, so VoiceOver's Headings rotor on a tab
  // started at the first card and never stopped at the screen's own name.
  it("marks each tab's title, and only it, as a heading", () => {
    const headers = (node: Node): Node[] => [
      ...(node.props.accessibilityRole === "header" ? [node] : []),
      ...node.children.flatMap((child) =>
        typeof child === "object" ? headers(child) : [],
      ),
    ];
    for (const title of [
      "Home",
      "Accounts",
      "Transactions",
      "Reports",
      "Files",
    ]) {
      const found = headers(LedgerDrawerHeader({ title }));
      expect(found.length).toBe(1);
      expect(found[0].type).toBe("Text");
      expect(found[0].children).toEqual([title]);
    }
  });
});

// w23-routine/422: after a live drop from AX2 to large, every open tab's title
// kept the 46 pt frame measured at AX2 in the 50 pt bar and was drawn 12 pt
// above the buttons. iOS reuses a kept Text's measurement while it still fits,
// so the title and the badge count remount on the text size.
describe("tab header across a live text-size change", () => {
  const texts = (node: Node): Node[] => [
    ...(node.type === "Text" ? [node] : []),
    ...node.children.flatMap((child) =>
      typeof child === "object" ? texts(child) : [],
    ),
  ];
  const titleOf = (tree: Node) =>
    texts(tree).filter((node) => node.props.accessibilityRole === "header");
  const badgeOf = (tree: Node) =>
    texts(tree).filter((node) => node.props.accessibilityRole !== "header");
  const header = (scale: number, title = "Home", count = 3): Node => {
    fontScale = scale;
    errorCount = count;
    return LedgerDrawerHeader({ title });
  };

  afterEach(() => {
    fontScale = 1;
    errorCount = 0;
  });

  it("remounts the title and badge count at a new scale and restores them on the way back", () => {
    const large = header(1);
    const ax2 = header(2.143);
    const back = header(1);
    for (const pick of [titleOf, badgeOf]) {
      expect(pick(large).length).toBe(1);
      expect(typeof pick(large)[0].props.key).toBe("string");
      expect(pick(ax2)[0].props.key).not.toEqual(pick(large)[0].props.key);
      expect(pick(back)[0].props.key).toEqual(pick(large)[0].props.key);
    }
    expect(titleOf(ax2)[0].children).toEqual(["Home"]);
    expect(badgeOf(ax2)[0].children).toEqual([3]);
    // A remount must not undo w21/246's shrink-to-fit.
    expect(titleOf(ax2)[0].props.adjustsFontSizeToFit).toBe(true);
  });

  it("keeps the title and count mounted when only their words change", () => {
    expect(titleOf(header(1, "Home"))[0].props.key).toEqual(
      titleOf(header(1, "Reports"))[0].props.key,
    );
    expect(badgeOf(header(1, "Home", 3))[0].props.key).toEqual(
      badgeOf(header(1, "Home", 120))[0].props.key,
    );
  });
});

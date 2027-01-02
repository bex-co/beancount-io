import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../common/theme/dynamic-type";
import { headerActionMaxFontSizeMultiplier } from "../common/theme/typography";
import { withAlpha } from "../common/theme/color-utils";
import * as bidi from "../common/bidi";
import * as numberLocale from "../common/number-locale";
import * as wheelPosition from "../components/picker/wheel-position";
import * as accessoryBarUtils from "../components/keyboard-accessory-bar/utils";
import * as menuWidthModule from "../components/menu-button/menu-width";
import * as pendingAction from "../components/menu-button/pending-action";
import * as profileChangesModule from "../screens/profile/profile-changes";
import * as selectBreakdownRows from "../screens/reports-screen/selectors/select-breakdown-rows";
import * as entryRowFlag from "../screens/transactions-screen/entry-row/entry-row-flag";
import * as accountFilterRefused from "../screens/transactions-screen/filters/account-filter-refused";
import * as drawerLedgersModule from "../components/ledger-drawer/drawer-ledgers";
import * as flattenRowsModule from "../components/account-table/flatten-rows";
import * as rowCue from "../components/time-range-pills/row-cue";
import * as accountUtil from "../common/account-util";
import * as ledgerFileBrowserUtils from "../screens/ledger-file-browser-screen/utils";
import * as budgetFocus from "../screens/budget-screen/budget-focus";
import * as postingsUtils from "../screens/multi-postings-transaction/postings-utils";
import {
  brokenLabels,
  loadAccountText,
} from "../common/__tests__/fixtures/account-text";

// iOS keeps a Text's native measurement when the text size changes while the
// app is open, unless that Text remounts. These tests execute the real owners
// (date headers, picker rows, range pills, the read-only file notice) and
// assert the font-scale keys that drive the remount, plus the state that must
// survive it. Native geometry is verified separately on the simulator.
type Node = {
  type: unknown;
  props: Record<string, any>;
  children: (Node | string)[];
};

let fontScale = 1;

// Minimal hook runtime: state, refs and shared values persist across renders
// of one mounted instance, so a re-render at a new scale is a real update.
let slots: unknown[] = [];
let cursor = 0;
let effects: (() => void)[] = [];
function slot<T>(init: () => T): { value: T } {
  const index = cursor++;
  if (!(index in slots)) slots[index] = { value: init() };
  return slots[index] as { value: T };
}
const hooks = {
  useRef: (initial: unknown) => {
    const cell = slot(() => ({ current: initial }));
    return cell.value;
  },
  useState: (initial: unknown) => {
    const cell = slot(() =>
      typeof initial === "function" ? (initial as () => unknown)() : initial,
    );
    return [
      cell.value,
      (next: unknown) =>
        (cell.value =
          typeof next === "function"
            ? (next as (prev: unknown) => unknown)(cell.value)
            : next),
    ];
  },
  useCallback: (fn: unknown) => fn,
  useMemo: (fn: () => unknown, deps?: unknown[]) => {
    const cell = slot<{ deps?: unknown[]; value: unknown } | undefined>(
      () => undefined,
    );
    const changed =
      deps === undefined ||
      cell.value === undefined ||
      cell.value.deps === undefined ||
      deps.length !== cell.value.deps.length ||
      deps.some((dep, i) => !Object.is(dep, cell.value!.deps![i]));
    if (changed) {
      cell.value = { deps, value: fn() };
    }
    return cell.value!.value;
  },
  useEffect: (fn: () => void, deps?: unknown[]) => {
    const cell = slot<unknown[] | undefined>(() => undefined);
    const changed =
      deps === undefined ||
      cell.value === undefined ||
      deps.length !== cell.value.length ||
      deps.some((dep, i) => !Object.is(dep, cell.value![i]));
    if (changed) {
      cell.value = deps;
      effects.push(fn);
    }
  },
};
function render<P>(component: (props: P) => Node, props: P): Node {
  cursor = 0;
  effects = [];
  const tree = component(props);
  effects.forEach((effect) => effect());
  return tree;
}
function unmount() {
  slots = [];
}

const react = {
  ...hooks,
  Fragment: "Fragment",
  memo: (component: unknown) => component,
  // `AccountText` renders in place: a row's account is the Text it draws.
  createElement: (type: unknown, props: any, ...children: any[]): Node =>
    type === accountText.AccountText
      ? accountText.AccountText({ ...props })
      : {
          type,
          props: props ?? {},
          children: children
            .flat(Infinity)
            .filter(
              (child) =>
                child !== null && child !== false && child !== undefined,
            ),
        },
};
const accountText = loadAccountText(react);

function transpile(file: string): string {
  return ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", file), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
}

// Any module not listed resolves to inert stubs, so a test only spells out
// the dependencies whose behavior it relies on.
const stubModule: any = new Proxy(function () {}, {
  get: (_target, key) =>
    key === "__esModule" ? true : key === "default" ? stubModule : stubModule,
  apply: () => stubModule,
});

// A module whose listed exports are real and the rest are inert stubs.
const partial = (exports: Record<string, unknown>) =>
  new Proxy(exports, {
    get: (target, key) => (key in target ? target[key as string] : stubModule),
  });

function load(
  file: string,
  modules: Record<string, unknown>,
  expose = "",
): any {
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(`${transpile(file)}\n${expose}`, {
    exports,
    React: react,
    require(id: string) {
      if (id === "react") return { __esModule: true, default: react, ...react };
      if (id in modules) return modules[id];
      return id === "@/components/account-text" ? accountText : stubModule;
    },
  });
  return exports;
}

function findAll(node: Node | string, match: (node: Node) => boolean): Node[] {
  if (typeof node === "string") return [];
  return (match(node) ? [node] : []).concat(
    ...node.children.map((child) => findAll(child, match)),
  );
}
const ofType = (type: string) => (node: Node) => node.type === type;
const textOf = (node: Node): string =>
  node.children
    .map((child) => (typeof child === "string" ? child : textOf(child)))
    .join("");

const reactNative = {
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Text: "Text",
  View: "View",
  ScrollView: "ScrollView",
  SectionList: "SectionList",
  TouchableOpacity: "TouchableOpacity",
  I18nManager: { isRTL: false },
  useWindowDimensions: () => ({ fontScale }),
};
const themeHooks = { useThemeStyle: (fn: any) => fn({}) };

afterEach(() => {
  fontScale = 1;
  unmount();
});

describe("DateSectionHeader live font-scale remeasurement", () => {
  const { DateSectionHeader } = load(
    "screens/transactions-screen/date-section-header.tsx",
    {
      "react-native": reactNative,
      "@/common/hooks": themeHooks,
      // Width tokens for its "does the total fit beside the date" check.
      "@/common/theme": partial({
        fontSizes: { sm: 13 },
        gutter: 16,
        space: { md: 12 },
      }),
      "@/common/theme/dynamic-type": dynamicType,
      "@/components/amount-text": { AmountText: "AmountText" },
    },
  );
  const header = (total?: string): Node =>
    render(DateSectionHeader, { displayDate: "September 8, 2017", total });

  it("remounts the date and daily total when the scale changes either way", () => {
    const before = header("-$33.71");
    fontScale = 3.12;
    const enlarged = header("-$33.71");
    fontScale = 1;
    const restored = header("-$33.71");

    expect(enlarged.props.key).not.toEqual(before.props.key);
    expect(restored.props.key).toEqual(before.props.key);
    expect(enlarged.children.map((child) => (child as Node).type)).toEqual([
      "Text",
      "AmountText",
    ]);
    expect(textOf(enlarged)).toBe("September 8, 2017-$33.71");
  });

  it("keeps the header mounted when only its data changes", () => {
    expect(header("-$1").props.key).toEqual(header().props.key);
  });

  // An enlarged date fills the row on its own; a total beside it overflowed
  // the screen edge (account journals are the only caller with a total).
  const flat = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flat))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  it("moves the daily total under the date at accessibility sizes", () => {
    for (const total of ["0 NWRB", "-$4,500.00", "+12,345,678.90 MRMB"]) {
      fontScale = 3.12;
      const enlarged = header(total);
      const amount = findAll(enlarged, ofType("AmountText"))[0];
      expect(flat(enlarged.props.style).flexDirection).toBe("column");
      expect(flat(amount.props.style).alignSelf).toBe("flex-end");
      expect(textOf(amount)).toBe(total);
    }
  });

  it("keeps date and total side by side at ordinary sizes", () => {
    for (const scale of [1, 1.235]) {
      fontScale = scale;
      expect(flat(header("-$33.71").props.style).flexDirection).toBe("row");
    }
  });

  it("never stacks a header without a total", () => {
    fontScale = 3.12;
    expect(flat(header().props.style).flexDirection).toBe("row");
  });
});

describe("AccountRow live font-scale remeasurement", () => {
  const { AccountRow } = load(
    "screens/account-picker-screen/account-picker-screen.tsx",
    {
      "react-native": reactNative,
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/theme": partial({ useTheme: () => ({ colorTheme: {} }) }),
      "@/common/bidi": bidi,
      "@/common/account-util": {
        splitAccountLeaf: (account: string) => ({
          parent: account.slice(0, account.lastIndexOf(":") + 1),
          leaf: account.slice(account.lastIndexOf(":") + 1),
        }),
      },
    },
    "exports.AccountRow = AccountRow;",
  );
  const picked: string[] = [];
  const row = (selected: boolean): Node =>
    render(AccountRow, {
      account: "Assets:US:BofA:Checking",
      selected,
      onPress: (account: string) => picked.push(account),
      fontScale,
    });
  const name = (tree: Node) =>
    findAll(tree, (node) => node.type === "View" && "key" in node.props)[0];

  it("remounts the parent path and leaf together at a new scale", () => {
    const before = name(row(true));
    fontScale = 3.12;
    const enlarged = row(true);

    expect(name(enlarged).props.key).not.toEqual(before.props.key);
    expect(findAll(name(enlarged), ofType("Text")).map(textOf)).toEqual([
      "Assets:US:BofA:",
      "Checking",
    ]);
    expect(enlarged.props.accessibilityState.selected).toBe(true);
    enlarged.props.onPress();
    expect(picked).toEqual(["Assets:US:BofA:Checking"]);
  });

  it("names the row by its full path and hides the decorative icon", () => {
    for (const selected of [false, true]) {
      const tree = row(selected);
      expect(tree.props.accessibilityLabel).toBe("Assets:US:BofA:Checking");
      expect(tree.props.accessibilityState.selected).toBe(selected);
      const icon = findAll(
        tree,
        (node) => node.type !== "Text" && node.type !== "View" && node !== tree,
      )[0];
      expect(icon.props.accessible).toBe(false);
      expect(icon.props.accessibilityElementsHidden).toBe(true);
      expect(icon.props.importantForAccessibility).toBe("no");
    }
  });

  it("keeps the name mounted when only the selection changes", () => {
    expect(name(row(false)).props.key).toEqual(name(row(true)).props.key);
  });
});

describe("TimeRangePills live font-scale remeasurement", () => {
  const sharedValue = (initial: number) => ({ value: initial });
  const { TimeRangePills } = load("components/time-range-pills/index.tsx", {
    "react-native": reactNative,
    "react-native-reanimated": {
      __esModule: true,
      default: { View: "Animated.View" },
      useSharedValue: (initial: number) =>
        hooks.useRef(sharedValue(initial)).current,
      useAnimatedStyle: (fn: () => unknown) => fn,
      withTiming: (target: number) => target,
    },
    "@/common/hooks/use-theme-style": themeHooks,
    "@/common/haptics": { haptics: { selection() {} } },
    "@/common/theme": {
      durations: { fast: 150 },
      fontSizes: { sm: 13 },
      fontWeights: { medium: "500" },
      gutter: 16,
      space: { sm: 8 },
    },
    "@/common/theme/spacing": { iconActionSize: 44 },
    "./reveal-offset": {
      selectedPillRevealOffset: (layout: { x: number }) => layout.x,
    },
    "./row-cue": rowCue,
    "@/components/segmented-pages/tab-strip-overflow": {
      tabRevealScrollX: () => null,
    },
  });
  const options = [
    { key: null, label: "All" },
    { key: "Assets", label: "Assets" },
  ];
  const pills = (value: string | null): Node =>
    render(TimeRangePills, {
      value,
      options,
      onChange() {},
      scrollable: true,
    });
  const buttons = (tree: Node) => findAll(tree, ofType("TouchableOpacity"));
  const layout = (pill: Node, height: number, width: number, x: number) =>
    pill.props.onLayout({
      nativeEvent: { layout: { x, y: 0, width, height } },
    });
  const indicator = (tree: Node) => {
    const { width, height } = findAll(
      tree,
      ofType("Animated.View"),
    )[0].props.style[1]();
    return { width, height };
  };

  it("remounts every label at a new scale while pill identity holds", () => {
    const before = pills(null);
    fontScale = 3.12;
    const enlarged = pills(null);

    expect(buttons(enlarged).map((pill) => pill.props.key)).toEqual(
      buttons(before).map((pill) => pill.props.key),
    );
    buttons(enlarged).forEach((pill, index) => {
      const label = findAll(pill, ofType("Text"))[0];
      expect(label.props.key).not.toEqual(
        findAll(buttons(before)[index], ofType("Text"))[0].props.key,
      );
      expect(textOf(label)).toBe(options[index].label);
    });
  });

  it("re-places the selected fill on the remeasured pill in both directions", () => {
    const tree = pills(null);
    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    layout(buttons(tree)[0], 27.667, 36, 19);
    expect(indicator(pills(null))).toEqual({ width: 36, height: 27.667 });

    fontScale = 3.12;
    layout(buttons(pills(null))[0], 67.667, 72, 19);
    expect(indicator(pills(null))).toEqual({ width: 72, height: 67.667 });

    fontScale = 1;
    layout(buttons(pills(null))[0], 27.667, 36, 19);
    expect(indicator(pills(null))).toEqual({ width: 36, height: 27.667 });
  });

  it("ignores a remeasured pill that is not selected", () => {
    const tree = pills("Assets");
    layout(buttons(tree)[1], 27.667, 62, 61);
    fontScale = 3.12;
    layout(buttons(pills("Assets"))[0], 67.667, 72, 19);
    expect(indicator(pills("Assets"))).toEqual({ width: 62, height: 27.667 });
  });
});

describe("LedgerFileEditorScreen live font-scale remeasurement", () => {
  // The editor session owns the document, buffer and revision state, so only
  // the header actions and read-only notice may remount. Mounting the whole
  // session needs Apollo and the DOM editor; this checks the rendered tree's
  // keys in the source.
  const source = fs.readFileSync(
    path.join(__dirname, "..", "screens/ledger-file-editor-screen/index.tsx"),
    "utf8",
  );
  const file = ts.createSourceFile(
    "index.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const elements: ts.JsxOpeningLikeElement[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      elements.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  const attribute = (element: ts.JsxOpeningLikeElement, name: string) =>
    element.attributes.properties
      .filter(ts.isJsxAttribute)
      .find((attr) => attr.name.getText() === name)
      ?.initializer?.getText();
  const squash = (text?: string) =>
    text?.replace(/\s+/g, "").replace(/,(?=[\]})])/g, "");

  it("keys the notice text on the live scale", () => {
    const banner = elements.find(
      (element) => attribute(element, "testID") === '"ledger-editor-read-only"',
    );
    expect(Boolean(banner)).toBe(true);
    const bannerElement = banner!.parent as ts.JsxElement;
    const text = bannerElement.children
      .filter(ts.isJsxElement)
      .find((child) => child.openingElement.tagName.getText() === "Text");
    expect(attribute(text!.openingElement, "key")).toBe("{fontScale}");
    expect(attribute(text!.openingElement, "style")).toBe(
      "{styles.readOnlyText}",
    );
  });

  it("keys headerRight Save and Saving texts with distinct fontScale keys and caps both", () => {
    const savingText = elements.find(
      (element) =>
        element.tagName.getText() === "Text" &&
        squash(attribute(element, "style")) === "{styles.savingText}",
    );
    const saveText = elements.find(
      (element) =>
        element.tagName.getText() === "Text" &&
        squash(attribute(element, "style")) ===
          "{[styles.saveBtnText,!hasUnsavedChanges&&styles.saveBtnTextDisabled]}",
    );
    expect(Boolean(savingText)).toBe(true);
    expect(Boolean(saveText)).toBe(true);
    const savingKey = attribute(savingText!, "key") ?? "";
    const saveKey = attribute(saveText!, "key") ?? "";
    expect(savingKey.includes("fontScale")).toBe(true);
    expect(saveKey.includes("fontScale")).toBe(true);
    expect(savingKey).not.toEqual(saveKey);
    expect(attribute(savingText!, "maxFontSizeMultiplier")).toBe(
      "{headerActionMaxFontSizeMultiplier}",
    );
    expect(attribute(saveText!, "maxFontSizeMultiplier")).toBe(
      "{headerActionMaxFontSizeMultiplier}",
    );
  });

  it("keys path, load-error, and unavailable fallback texts with distinct fontScale keys", () => {
    const pathText = elements.find(
      (element) =>
        element.tagName.getText() === "Text" &&
        attribute(element, "testID") === '"ledger-editor-path"',
    );
    expect(Boolean(pathText)).toBe(true);
    const loadErrorTexts = elements.filter(
      (element) =>
        element.tagName.getText() === "Text" &&
        squash(attribute(element, "style")) === "{styles.loadErrorText}",
    );
    const unavailableActions = elements.filter(
      (element) =>
        element.tagName.getText() === "Text" &&
        squash(attribute(element, "style")) === "{styles.unavailableAction}",
    );
    expect(loadErrorTexts.length).toBe(2);
    expect(unavailableActions.length).toBe(3);

    const keys = [pathText!, ...loadErrorTexts, ...unavailableActions].map(
      (element) => attribute(element, "key") ?? "",
    );
    for (const key of keys) {
      expect(key.includes("fontScale")).toBe(true);
    }
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("keys ErrorBanner summary, message, hint, and line texts on fontScale and keeps editor/session unkeyed", () => {
    const allTexts = elements.filter(
      (element) => element.tagName.getText() === "Text",
    );
    const scaleKeyed = elements.filter((element) =>
      (attribute(element, "key") ?? "").includes("fontScale"),
    );
    expect(scaleKeyed.length).toBe(allTexts.length);
    expect(scaleKeyed.every((el) => el.tagName.getText() === "Text")).toBe(
      true,
    );
  });
});

describe("LedgerFileEditorScreen ErrorBanner live font-scale remeasurement", () => {
  const tokens = {
    white: "#ffffff",
    black: "#000000",
    black40: "#cccccc",
    black60: "#666666",
    black80: "#333333",
    error: "#c0392b",
    primary: "#007aff",
  };
  const { ErrorBanner } = load(
    "screens/ledger-file-editor-screen/index.tsx",
    {
      "react-native": {
        ...reactNative,
        Platform: { OS: "ios" },
        FlatList: "FlatList",
        TouchableOpacity: "TouchableOpacity",
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@/common/hooks": {
        ...themeHooks,
        useThemeStyle: themeHooks.useThemeStyle,
      },
      "@/common/theme": {
        fonts: { mono: "monospace" },
        headerActionMaxFontSizeMultiplier: 1.4,
        prefersStackedLayout: dynamicType.prefersStackedLayout,
        relaxLineHeights: dynamicType.relaxLineHeights,
        useTheme: () => ({ colorTheme: tokens }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string, params?: Record<string, unknown>) => {
            if (key === "ledgerEditorErrorCount") {
              return `${params?.count} errors`;
            }
            if (key === "ledgerEditorErrorLine") {
              return `line ${params?.line}`;
            }
            if (key === "ledgerEditorJumpToLine") {
              return `Jump to line ${params?.line}`;
            }
            return key;
          },
        }),
      },
      "@/common/accessibility": {
        disclosureAccessibility: (expanded: boolean) => ({
          accessibilityState: { expanded },
        }),
      },
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        directionalIcon: (name: string) => name,
      },
      "@/common/new-ledger-error": {
        errorHint: (err: { hint?: string | null }) =>
          err.hint && err.hint.trim() ? err.hint.trim() : null,
        errorMessageWithHint: (err: {
          message: string;
          hint?: string | null;
        }) => (err.hint ? `${err.message}. ${err.hint}` : err.message),
      },
      "./utils": {
        editorPathLine: () => null,
        fileBannerErrors: () => [],
        readOnlyNoticeColors: () => ({
          background: "#eeeeee",
          foreground: "#333333",
        }),
      },
    },
    "exports.ErrorBanner = ErrorBanner;",
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  // The list is virtualized (w23-routine/408): draw its rows the way the
  // FlatList does, from its data.
  const withRows = (tree: Node): Node => {
    const list = findAll(
      tree,
      (node) => node.props.testID === "ledger-editor-error-list",
    )[0];
    return {
      type: "Fragment",
      props: {},
      children: [
        tree,
        ...list.props.data.map((item: unknown, index: number) =>
          list.props.renderItem({ item, index }),
        ),
      ],
    };
  };

  it("remounts ErrorBanner texts with distinct fontScale keys and relaxes lineHeight while preserving expanded state", () => {
    const jumped: number[] = [];
    const props = {
      errors: [
        {
          message: "Included file not found: ./prices.bean",
          lineno: 12,
          hint: "Create ./prices.bean or remove the include.",
        },
        {
          message: "Included file not found: ./commodities.bean",
          lineno: 13,
        },
      ],
      onJump: (line: number) => jumped.push(line),
    };

    const collapsed = render(ErrorBanner, props);
    const toggle = findAll(
      collapsed,
      (node) => node.props.testID === "ledger-editor-error-toggle",
    )[0];
    toggle.props.onPress();

    const before = withRows(render(ErrorBanner, props));
    fontScale = 2.143;
    const enlarged = withRows(render(ErrorBanner, props));
    fontScale = 1;
    const restored = withRows(render(ErrorBanner, props));

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "2 errors",
      "Included file not found: ./prices.bean",
      "Create ./prices.bean or remove the include.",
      "line 12",
      "Included file not found: ./commodities.bean",
      "line 13",
    ]);
    expect(textsEnlarged.map(textOf)).toEqual(textsBefore.map(textOf));
    expect(textsRestored.map(textOf)).toEqual(textsBefore.map(textOf));

    // All sibling Texts inside the first error row and the summary carry
    // distinct fontScale keys that change at AX2 and restore at 1x.
    expect(
      new Set(textsBefore.slice(0, 4).map((node) => node.props.key)).size,
    ).toBe(4);
    expect(
      new Set(textsEnlarged.slice(0, 4).map((node) => node.props.key)).size,
    ).toBe(4);
    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Fixed lineHeights on errorText (16) and errorHint (17) hold at 1x and
    // relax at AX2 so enlarged lines never clip vertically.
    expect(flatStyle(textsBefore[1].props.style).lineHeight).toBe(16);
    expect(flatStyle(textsBefore[2].props.style).lineHeight).toBe(17);
    expect(flatStyle(textsEnlarged[1].props.style).lineHeight).toBe(undefined);
    expect(flatStyle(textsEnlarged[2].props.style).lineHeight).toBe(undefined);
    expect(flatStyle(textsRestored[1].props.style).lineHeight).toBe(16);
    expect(flatStyle(textsRestored[2].props.style).lineHeight).toBe(17);

    // Expanded list and pressable rows stay mounted across scale changes,
    // and the list height adapts cleanly at AX2.
    const listBefore = findAll(
      before,
      (node) => node.props.testID === "ledger-editor-error-list",
    )[0];
    const listEnlarged = findAll(
      enlarged,
      (node) => node.props.testID === "ledger-editor-error-list",
    )[0];
    const listRestored = findAll(
      restored,
      (node) => node.props.testID === "ledger-editor-error-list",
    )[0];
    expect(listEnlarged.props.key).toBe(undefined);
    expect(flatStyle(listBefore.props.style).maxHeight).toBe(140);
    expect(flatStyle(listEnlarged.props.style).maxHeight).toBe(220);
    expect(flatStyle(listRestored.props.style).maxHeight).toBe(140);

    const rowButtons = findAll(enlarged, ofType("TouchableOpacity")).filter(
      (node) => node.props.testID !== "ledger-editor-error-toggle",
    );
    expect(rowButtons.length).toBe(2);
    for (const button of rowButtons) {
      expect(button.props.key).toBe(undefined);
    }
    rowButtons[0].props.onPress();
    expect(jumped).toEqual([12]);
  });

  // w23-routine/408: expanding over 5,600 errors built a row for each and the
  // list never drew. The banner hands them to the virtualized list instead.
  it("builds no error row itself when expanded, however many errors the file has", () => {
    const jumped: number[] = [];
    const errors = Array.from({ length: 5000 }, (_, i) => ({
      message: `Balance failed (${i})`,
      lineno: i + 1,
    }));
    const props = { errors, onJump: (line: number) => jumped.push(line) };

    findAll(
      render(ErrorBanner, props),
      (node) => node.props.testID === "ledger-editor-error-toggle",
    )[0].props.onPress();
    const expanded = render(ErrorBanner, props);

    expect(findAll(expanded, ofType("Text")).map(textOf)).toEqual([
      "5000 errors",
    ]);
    const list = findAll(
      expanded,
      (node) => node.props.testID === "ledger-editor-error-list",
    )[0];
    expect(list.type).toBe("FlatList");
    expect(list.children.length).toBe(0);
    expect(list.props.data.length).toBe(5000);

    // The last error is still a row that jumps to its line.
    const last = list.props.renderItem({ item: errors[4999], index: 4999 });
    findAll(last, ofType("TouchableOpacity"))[0].props.onPress();
    expect(jumped).toEqual([5000]);
  });

  // w23-routine/409: as the editor's only native scroll view, the expanded
  // list took iOS's scroll-to-top, so a status-bar tap (or, on the simulator,
  // a tap on Save) sent it back to the first error while the user was fixing
  // a later one.
  it("keeps the expanded error list out of iOS scroll-to-top", () => {
    const props = {
      errors: [3, 5, 7].map((lineno) => ({
        message: "Balance failed",
        lineno,
      })),
      onJump: () => {},
    };

    findAll(
      render(ErrorBanner, props),
      (node) => node.props.testID === "ledger-editor-error-toggle",
    )[0].props.onPress();
    const list = findAll(
      render(ErrorBanner, props),
      (node) => node.props.testID === "ledger-editor-error-list",
    )[0];

    expect(list.props.scrollsToTop).toBe(false);
    expect(list.props.scrollEnabled).toBe(true);
  });
});

describe("LegendItem live font-scale remeasurement", () => {
  const { LegendItem } = load("common/d3/chart-chrome.tsx", {
    "react-native": reactNative,
    "@/common/hooks/use-theme-style": themeHooks,
  });
  const legend = (label: string): Node =>
    render(LegendItem, { color: "#123456", label });
  const text = (tree: Node) => findAll(tree, ofType("Text"))[0];

  it("remounts the label at a new scale and restores it on the way back", () => {
    const before = text(legend("Net Profit"));
    fontScale = 3.12;
    const enlarged = text(legend("Net Profit"));
    fontScale = 1;
    const restored = text(legend("Net Profit"));

    expect(enlarged.props.key).not.toEqual(before.props.key);
    expect(restored.props.key).toEqual(before.props.key);
    expect(textOf(enlarged)).toBe("Net Profit");
  });

  it("keeps the label mounted when only its text changes", () => {
    expect(text(legend("Income")).props.key).toEqual(
      text(legend("Expenses")).props.key,
    );
  });
});

describe("AmountText live font-scale remeasurement", () => {
  const { AmountText } = load("components/amount-text/amount-text.tsx", {
    "react-native": reactNative,
  });
  const amount = (value: string): Node =>
    render(AmountText, { style: { color: "red" }, children: value });

  it("remounts at a new scale and restores its key on the way back", () => {
    const before = amount("$12.00");
    fontScale = 3.12;
    const enlarged = amount("$12.00");
    fontScale = 1;
    const restored = amount("$12.00");

    expect(enlarged.type).toBe("Text");
    expect(enlarged.props.key).not.toEqual(before.props.key);
    expect(restored.props.key).toEqual(before.props.key);
    // Passed through as a prop, so it is not among the node's children.
    expect(enlarged.props.children).toBe("$12.00");
  });

  it("keeps the amount mounted when only its value changes", () => {
    expect(amount("$1.00").props.key).toEqual(amount("$2.00").props.key);
  });
});

describe("Button live font-scale remeasurement", () => {
  const { Button } = load("components/button/index.tsx", {
    "react-native": reactNative,
    "@/common/hooks/use-theme-style": themeHooks,
  });
  const button = (label: string, type?: string): Node =>
    render(Button, { type, children: label });
  const labelOf = (tree: Node) => findAll(tree, ofType("Text"))[0];

  it("remounts its label at a new scale and restores it on the way back", () => {
    const before = labelOf(button("Share", "outline"));
    fontScale = 3.12;
    const enlarged = labelOf(button("Share", "outline"));
    fontScale = 1;
    const restored = labelOf(button("Share", "outline"));

    expect(enlarged.props.key).not.toEqual(before.props.key);
    expect(restored.props.key).toEqual(before.props.key);
    expect(textOf(enlarged)).toBe("Share");
  });

  it("keeps the label mounted when only its words change", () => {
    expect(labelOf(button("Apply")).props.key).toEqual(
      labelOf(button("Done")).props.key,
    );
  });
});

// A disabled Button reads as unavailable (w22/037): the filter sheet's Apply was
// pixel-identical with and without a valid range, and only the inline error said
// why tapping it did nothing. A loading Button is busy, not unavailable.
describe("Button disabled look", () => {
  const { Button } = load("components/button/index.tsx", {
    "react-native": reactNative,
    "@/common/hooks/use-theme-style": themeHooks,
  });
  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};
  const opacityOf = (props: Record<string, unknown>) =>
    flatStyle(render(Button, { children: "Apply", ...props }).props.style)
      .opacity;

  it("dims a disabled button, whichever type it is", () => {
    expect(opacityOf({ disabled: true })).toBe(0.4);
    expect(opacityOf({ disabled: true, type: "outline" })).toBe(0.4);
  });

  it("leaves an enabled button at full strength", () => {
    expect(opacityOf({})).toBe(undefined);
    expect(opacityOf({ disabled: false, type: "outline" })).toBe(undefined);
  });

  it("keeps a loading button at full strength, disabled or not", () => {
    expect(opacityOf({ loading: true })).toBe(undefined);
    expect(opacityOf({ loading: true, disabled: true })).toBe(undefined);
  });

  it("still tells a screen reader it is disabled, dimmed or loading", () => {
    // Read field by field: the object is built inside the vm context, so a
    // deep comparison with a literal from this one never matches.
    const state = (props: Record<string, unknown>) => {
      const { disabled, busy } = render(Button, { children: "Apply", ...props })
        .props.accessibilityState;
      return [disabled, busy];
    };
    expect(state({ disabled: true })).toEqual([true, false]);
    expect(state({ loading: true })).toEqual([true, true]);
    expect(state({})).toEqual([false, false]);
  });
});

describe("TextInputModal live font-scale remeasurement", () => {
  const sharedValue = (initial: number) => ({ value: initial });
  const { TextInputModal } = load("components/text-input-modal/index.tsx", {
    "react-native": {
      ...reactNative,
      StyleSheet: {
        create: (styles: unknown) => styles,
        hairlineWidth: 1,
        absoluteFill: { position: "absolute", inset: 0 },
      },
      Modal: "Modal",
      Pressable: "Pressable",
      TextInput: "TextInput",
      KeyboardAvoidingView: "KeyboardAvoidingView",
      Switch: "Switch",
      Platform: { OS: "ios" },
    },
    "react-native-reanimated": {
      __esModule: true,
      default: { View: "Animated.View" },
      useSharedValue: (initial: number) =>
        hooks.useRef(sharedValue(initial)).current,
      useAnimatedStyle: (fn: () => unknown) => fn,
      withTiming: (target: number) => target,
    },
    "@/components/inline-error": { InlineError: "InlineError" },
    "@/common/theme": partial({
      durations: { fast: 150 },
      useTheme: () => ({ colorTheme: {} }),
    }),
    "@/common/theme/motion-easing": { easeStandard: {} },
    "@/common/theme/switch-colors": { switchTrackProps: () => ({}) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      leadingInputTextAlign: () => "left",
    },
  });

  const baseProps = {
    visible: true,
    title: "New Ledger File",
    message: "Enter a unique .bean or .beancount filename.",
    placeholder: "investments.bean",
    cancelButtonText: "Cancel",
    confirmButtonText: "Create file",
    onConfirm() {},
    onCancel() {},
    validateInput: (text: string) =>
      text === "bad" ? "Invalid filename" : text.length > 0,
    toggle: {
      label: "Add to main.bean so its entries count",
      value: true,
      onValueChange() {},
    },
  };
  const modal = (overrides: Record<string, unknown> = {}): Node =>
    render(TextInputModal, { ...baseProps, ...overrides });

  it("remounts every Text on fontScale changes while keeping TextInput and typed text intact", () => {
    const initial = modal();
    const inputBefore = findAll(initial, ofType("TextInput"))[0];
    inputBefore.props.onChangeText("portfolio.bean");

    const before = modal();
    expect(findAll(before, ofType("TextInput"))[0].props.value).toBe(
      "portfolio.bean",
    );

    fontScale = 2;
    const enlarged = modal();

    fontScale = 1;
    const restored = modal();

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "New Ledger File",
      "Enter a unique .bean or .beancount filename.",
      "Add to main.bean so its entries count",
      "Cancel",
      "Create file",
    ]);
    expect(textsEnlarged.map(textOf)).toEqual(textsBefore.map(textOf));

    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Neither the modal container nor the input unmounts across scale changes,
    // so typed text and keyboard focus survive live Dynamic Type updates.
    for (const type of [
      "Modal",
      "ScrollView",
      "KeyboardAvoidingView",
      "TextInput",
      "Switch",
    ]) {
      for (const node of findAll(enlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
    expect(findAll(enlarged, ofType("TextInput"))[0].props.value).toBe(
      "portfolio.bean",
    );
    expect(findAll(restored, ofType("TextInput"))[0].props.value).toBe(
      "portfolio.bean",
    );
  });

  it("keeps validation errors and typed input intact across live scale changes", () => {
    const initial = modal();
    findAll(initial, ofType("TextInput"))[0].props.onChangeText("bad");

    const before = modal();
    expect(findAll(before, ofType("InlineError"))[0].props.message).toBe(
      "Invalid filename",
    );

    fontScale = 2;
    const enlarged = modal();
    expect(findAll(enlarged, ofType("TextInput"))[0].props.value).toBe("bad");
    expect(findAll(enlarged, ofType("InlineError"))[0].props.message).toBe(
      "Invalid filename",
    );
  });

  it("pads and centers action buttons so enlarged labels clear the divider", () => {
    fontScale = 2;
    const tree = modal();
    const buttons = findAll(tree, ofType("TouchableOpacity"));
    expect(buttons.length).toBe(2);
    for (const btn of buttons) {
      expect(btn.props.style.paddingHorizontal >= 8).toBe(true);
      const label = findAll(btn, ofType("Text"))[0];
      expect(label.props.style.textAlign).toBe("center");
    }
  });
});

describe("Picker live font-scale remeasurement", () => {
  const sharedValue = (initial: unknown) => ({ value: initial });
  const scrollToCalls: { y: number }[] = [];
  const HEADER_CAP = 1.4;
  const { Picker } = load("components/picker/index.tsx", {
    "react-native": {
      ...reactNative,
      Modal: "Modal",
      Pressable: "Pressable",
      Dimensions: { get: () => ({ height: 844 }) },
    },
    "react-native-reanimated": {
      __esModule: true,
      default: {
        View: "Animated.View",
        createAnimatedComponent: () => "AnimatedScrollView",
      },
      useSharedValue: (initial: unknown) =>
        hooks.useRef(sharedValue(initial)).current,
      useAnimatedStyle: (fn: () => unknown) => fn,
      withTiming: (target: unknown) => target,
      runOnJS: (fn: unknown) => fn,
      useAnimatedScrollHandler: (handlers: unknown) => handlers,
      useAnimatedRef: () =>
        hooks.useRef({
          scrollTo: ({ y }: { y: number }) => scrollToCalls.push({ y }),
        }),
    },
    "@/common/theme": partial({
      durations: { base: 0 },
      headerActionMaxFontSizeMultiplier: HEADER_CAP,
      headerActionStyle: () => ({ fontSize: 16 }),
      useTheme: () => ({ colorTheme: {} }),
    }),
    "@/common/theme/motion-easing": { easeStandard: {} },
    "@/common/content-column": { sheetColumn: {} },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "./wheel-position": wheelPosition,
  });

  const ITEMS = [
    { label: "No currency", value: "" },
    { label: "USD", value: "USD" },
    { label: "Other...", value: "__other__" },
  ];

  afterEach(() => {
    scrollToCalls.length = 0;
  });

  it("remounts every Text with distinct keys on fontScale changes while preserving wheel selection", () => {
    const confirmed: string[] = [];
    const baseProps = {
      visible: true,
      items: ITEMS,
      selectedValue: "USD",
      title: "Choose currency",
      cancelButtonText: "Cancel",
      confirmButtonText: "Done",
      onSelect: (item: { value: string }) => confirmed.push(item.value),
      onCancel() {},
    };

    const initial = render(Picker, baseProps);
    const wheel = findAll(initial, ofType("AnimatedScrollView"))[0];
    wheel.props.onContentSizeChange();
    // Move pending selection to "Other..." (index 2) before changing text size.
    const otherOption = findAll(
      initial,
      (node) => node.props.testID === "picker-item-__other__",
    )[0];
    otherOption.props.onPress();

    const before = render(Picker, baseProps);
    fontScale = 2;
    const enlarged = render(Picker, baseProps);
    fontScale = 1;
    const restored = render(Picker, baseProps);

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "Cancel",
      "Choose currency",
      "Done",
      "No currency",
      "USD",
      "Other...",
    ]);
    expect(textsEnlarged.map(textOf)).toEqual(textsBefore.map(textOf));

    const keysBefore = textsBefore.map((node) => node.props.key);
    const keysEnlarged = textsEnlarged.map((node) => node.props.key);
    expect(new Set(keysBefore).size).toBe(textsBefore.length);
    expect(new Set(keysEnlarged).size).toBe(textsEnlarged.length);

    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Modal and AnimatedScrollView stay mounted so scrollY and pendingIndex survive.
    for (const type of ["Modal", "AnimatedScrollView"]) {
      for (const node of findAll(enlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
    const enlargedOption = findAll(
      enlarged,
      (node) => node.props.testID === "picker-item-__other__",
    )[0];
    expect(enlargedOption.props.accessibilityState.selected).toBe(true);
    const usdOption = findAll(
      enlarged,
      (node) => node.props.testID === "picker-item-USD",
    )[0];
    expect(usdOption.props.accessibilityState.selected).toBe(false);

    // Confirming after the live scale change still saves the scrolled option.
    const confirm = findAll(
      enlarged,
      (node) => node.props.testID === "picker-confirm",
    )[0];
    confirm.props.onPress();
    expect(confirmed).toEqual(["__other__"]);
  });

  it("caps the title and separates header actions with a gap", () => {
    fontScale = 2;
    const tree = render(Picker, {
      visible: true,
      items: ITEMS,
      selectedValue: "USD",
      title: "Choose currency",
      cancelButtonText: "Cancel",
      confirmButtonText: "Done",
      onSelect() {},
      onCancel() {},
    });

    const title = findAll(
      tree,
      (node) =>
        node.type === "Text" && node.props.accessibilityRole === "header",
    )[0];
    expect(title.props.maxFontSizeMultiplier).toBe(HEADER_CAP);

    const header = findAll(
      tree,
      (node) =>
        node.type === "View" &&
        node.children.some(
          (child) =>
            typeof child !== "string" && child.props.testID === "picker-cancel",
        ),
    )[0];
    expect(header.props.style.gap >= 8).toBe(true);
  });
});

describe("InlineError live font-scale remeasurement", () => {
  const announcements: string[] = [];
  const { InlineError } = load("components/inline-error/index.tsx", {
    "react-native": {
      ...reactNative,
      Platform: { OS: "ios" },
      AccessibilityInfo: {
        announceForAccessibility: (msg: string) => announcements.push(msg),
      },
    },
  });

  afterEach(() => {
    announcements.length = 0;
  });

  it("remounts its Text when fontScale changes without re-announcing the same error", () => {
    const before = render(InlineError, {
      message: "Invalid filename",
      testID: "text-input-modal-error",
    });
    expect(announcements).toEqual(["Invalid filename"]);

    fontScale = 2;
    const enlarged = render(InlineError, {
      message: "Invalid filename",
      testID: "text-input-modal-error",
    });
    expect(enlarged.type).toBe("Text");
    expect(enlarged.props.key).not.toEqual(before.props.key);
    expect(textOf(enlarged)).toBe("Invalid filename");
    expect(enlarged.props.accessibilityRole).toBe("alert");
    expect(enlarged.props.accessibilityLiveRegion).toBe("polite");
    // VoiceOver must not repeat the same error just because fontScale changed.
    expect(announcements).toEqual(["Invalid filename"]);

    fontScale = 1;
    const restored = render(InlineError, {
      message: "Invalid filename",
      testID: "text-input-modal-error",
    });
    expect(restored.props.key).toEqual(before.props.key);
    expect(announcements).toEqual(["Invalid filename"]);

    // A genuinely new error message still announces.
    render(InlineError, {
      message: "File already exists",
      testID: "text-input-modal-error",
    });
    expect(announcements).toEqual(["Invalid filename", "File already exists"]);
  });
});

describe("MenuButton live font-scale remeasurement", () => {
  let screenWidth = 390;
  let screenHeight = 844;
  const { MenuButton } = load("components/menu-button/index.tsx", {
    "react-native": {
      ...reactNative,
      StyleSheet: {
        create: (styles: unknown) => styles,
        hairlineWidth: 1,
        absoluteFill: { position: "absolute", inset: 0 },
      },
      Modal: "Modal",
      Platform: { OS: "ios" },
      Pressable: "Pressable",
      Dimensions: {
        get: () => ({ width: screenWidth, height: screenHeight, fontScale }),
      },
      useWindowDimensions: () => ({
        width: screenWidth,
        height: screenHeight,
        fontScale,
      }),
    },
    "@/common/theme/spacing": { iconActionSize: 44 },
    "@/common/theme": partial({
      fontSizes: { sm: 14, lg: 17 },
      fontWeights: { medium: "500" },
    }),
    "@/common/hooks/use-theme-style": themeHooks,
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "./menu-width": menuWidthModule,
    "./pending-action": pendingAction,
  });

  afterEach(() => {
    screenWidth = 390;
    screenHeight = 844;
  });

  const popoverStyleOf = (tree: Node): Record<string, number> => {
    const popover = findAll(
      tree,
      (node) =>
        node.type === "View" &&
        typeof node.props.onAccessibilityEscape === "function",
    )[0];
    return popover.props.style[1];
  };

  it("widens the open popover and remounts title, description, and item labels on live AX2 without remounting Modal", () => {
    const calls: string[] = [];
    const baseProps = {
      icon: "ellipsis",
      accessibilityLabel: "Ledger actions",
      testID: "drawer-ledger-actions",
      title: "owner/mcp-agent-eval",
      description: "Share a read-only link to this ledger.",
      items: [
        {
          label: "Share link",
          testID: "drawer-share-link-row",
          onPress: () => calls.push("share"),
        },
        {
          label: "Copy link",
          testID: "drawer-copy-link-row",
          onPress: () => calls.push("copy"),
        },
      ],
    };

    const initial = render(MenuButton, baseProps);
    initial.props.ref.current = {
      measureInWindow: (
        cb: (x: number, y: number, w: number, h: number) => void,
      ) => cb(200, 120, 44, 44),
    };
    const trigger = findAll(
      initial,
      (node) => node.props.testID === "drawer-ledger-actions",
    )[0];
    trigger.props.onPress();

    const before = render(MenuButton, baseProps);
    const modalBefore = findAll(before, ofType("Modal"))[0];
    expect(modalBefore.props.visible).toBe(true);
    expect(popoverStyleOf(before).width).toBe(300);
    expect(popoverStyleOf(before).right).toBe(74);

    // Raise Dynamic Type live to AX2 while the menu remains open.
    fontScale = 2.143;
    const enlarged = render(MenuButton, baseProps);
    const modalEnlarged = findAll(enlarged, ofType("Modal"))[0];
    expect(modalEnlarged.props.visible).toBe(true);
    expect(popoverStyleOf(enlarged).width).toBe(358);
    expect(popoverStyleOf(enlarged).right).toBe(16);

    fontScale = 1;
    const restored = render(MenuButton, baseProps);
    expect(popoverStyleOf(restored).width).toBe(300);
    expect(popoverStyleOf(restored).right).toBe(74);

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "owner/mcp-agent-eval",
      "Share a read-only link to this ledger.",
      "Share link",
      "Copy link",
    ]);
    expect(textsEnlarged.map(textOf)).toEqual(textsBefore.map(textOf));

    const keysBefore = textsBefore.map((node) => node.props.key);
    const keysEnlarged = textsEnlarged.map((node) => node.props.key);
    expect(new Set(keysBefore).size).toBe(textsBefore.length);
    expect(new Set(keysEnlarged).size).toBe(textsEnlarged.length);

    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Modal and ScrollView stay mounted across live scale changes.
    for (const type of ["Modal", "ScrollView"]) {
      for (const node of findAll(enlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }

    // Selecting an item after the live scale change still dispatches on iOS onDismiss.
    const shareRow = findAll(
      enlarged,
      (node) => node.props.testID === "drawer-share-link-row",
    )[0];
    shareRow.props.onPress();
    expect(calls).toEqual([]);

    const closed = render(MenuButton, baseProps);
    const closedModal = findAll(closed, ofType("Modal"))[0];
    expect(closedModal.props.visible).toBe(false);
    closedModal.props.onDismiss();
    expect(calls).toEqual(["share"]);
  });

  it("widens a titleless header action menu from 260 pt to full screen width on live AX2", () => {
    const baseProps = {
      icon: "plus",
      accessibilityLabel: "Add",
      testID: "home-add-button",
      items: [
        { label: "Enter new transaction", onPress() {} },
        { label: "Scan Receipt", onPress() {} },
      ],
    };

    const initial = render(MenuButton, baseProps);
    initial.props.ref.current = {
      measureInWindow: (
        cb: (x: number, y: number, w: number, h: number) => void,
      ) => cb(330, 59, 44, 44),
    };
    findAll(
      initial,
      (node) => node.props.testID === "home-add-button",
    )[0].props.onPress();

    const before = render(MenuButton, baseProps);
    expect(popoverStyleOf(before).width).toBe(260);
    expect(popoverStyleOf(before).right).toBe(16);

    fontScale = 2.143;
    const enlarged = render(MenuButton, baseProps);
    expect(popoverStyleOf(enlarged).width).toBe(358);
    expect(popoverStyleOf(enlarged).right).toBe(16);
    expect(findAll(enlarged, ofType("Text")).map(textOf)).toEqual([
      "Enter new transaction",
      "Scan Receipt",
    ]);
  });
});

describe("ValuationSheet live font-scale remeasurement", () => {
  const HEADER_CAP = 1.4;
  const { ValuationSheet } = load("components/valuation-sheet/index.tsx", {
    "react-native": {
      ...reactNative,
      StyleSheet: {
        create: (styles: unknown) => styles,
        hairlineWidth: 1,
        absoluteFill: { position: "absolute", inset: 0 },
      },
      Modal: "Modal",
      Pressable: "Pressable",
    },
    "@/common/theme": partial({
      headerActionMaxFontSizeMultiplier: HEADER_CAP,
      useTheme: () => ({ colorTheme: {} }),
    }),
    "@/common/theme/dynamic-type": dynamicType,
    "@/common/hooks/use-theme-style": themeHooks,
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string, opts?: Record<string, string>) =>
          key === "valuationDetailsTitle"
            ? "Holdings and prices"
            : key === "done"
              ? "Done"
              : key === "valuationNotUpdated"
                ? "Not updated"
                : key === "valuationPriceDate"
                  ? `Price ${opts?.date ?? ""}`
                  : key === "valuationNotInTotalTag"
                    ? "Not in total"
                    : key,
        locale: "en",
      }),
    },
    "@/common/date-format": { formatLedgerDateShort: (date: string) => date },
    "@/common/balance-display": {
      formatHolding: (holding: { number: number; currency: string }) =>
        `${holding.number} ${holding.currency}`,
    },
    "@/common/valuation": {
      stalePrices: (valuation: { priced: { stale: boolean }[] }) =>
        valuation.priced.filter((holding) => holding.stale),
    },
    "@/common/guest/guest-context": { useGuest: () => null },
    "@/common/content-column": { sheetColumn: {} },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "@/components/button": { Button: "Button" },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "react-native-safe-area-context": {
      useSafeAreaInsets: () => ({ bottom: 34 }),
    },
  });

  const baseProps = {
    valuation: {
      priced: [
        {
          number: 1,
          currency: "BTC",
          stale: true,
          managed: false,
          priceDate: "2026-08-01",
        },
        {
          number: 10,
          currency: "VTI",
          stale: false,
          managed: false,
          priceDate: "2026-12-01",
        },
      ],
      atCostNoPrice: [],
      notInTotal: [{ number: -45, currency: "EUR" }],
    },
    ledgerId: "owner/qa-20261102-units-by-cost",
    canWrite: true,
    onClose() {},
  };

  const flat = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flat))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  it("remounts title, close, holding, date, and staleText with distinct keys across scale changes while Modal and ScrollView stay mounted", () => {
    const before = render(ValuationSheet, baseProps);
    fontScale = 1.5;
    const ax1 = render(ValuationSheet, baseProps);
    fontScale = 2.143;
    const ax2 = render(ValuationSheet, baseProps);
    fontScale = 1;
    const restored = render(ValuationSheet, baseProps);

    const textsBefore = findAll(before, ofType("Text"));
    const textsAx1 = findAll(ax1, ofType("Text"));
    const textsAx2 = findAll(ax2, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "Holdings and prices",
      "Done",
      "1 BTC",
      "Price 2026-08-01",
      "Not updated",
      "10 VTI",
      "Price 2026-12-01",
      "-45 EUR",
      "Not in total",
    ]);
    expect(textsAx2.map(textOf)).toEqual(textsBefore.map(textOf));

    const keysBefore = textsBefore.map((node) => node.props.key);
    const keysAx1 = textsAx1.map((node) => node.props.key);
    const keysAx2 = textsAx2.map((node) => node.props.key);
    expect(new Set(keysBefore).size).toBe(textsBefore.length);
    expect(new Set(keysAx1).size).toBe(textsAx1.length);
    expect(new Set(keysAx2).size).toBe(textsAx2.length);

    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsAx1[index].props.key).not.toEqual(node.props.key);
      // Same-side stacked transition (AX1 -> AX2) also remounts every Text.
      expect(textsAx2[index].props.key).not.toEqual(textsAx1[index].props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Modal and ScrollView stay mounted so scroll position survives live changes.
    for (const type of ["Modal", "ScrollView"]) {
      for (const node of findAll(ax2, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
    const rowKeys = (tree: Node) =>
      findAll(tree, (node) => node.props.accessible === true).map(
        (node) => node.props.key,
      );
    expect(rowKeys(ax2)).toEqual(rowKeys(before));
  });

  it("separates header title and Done, caps Done, and lets title and staleText wrap at AX2", () => {
    fontScale = 2.143;
    const tree = render(ValuationSheet, baseProps);

    const title = findAll(
      tree,
      (node) =>
        node.type === "Text" && node.props.accessibilityRole === "header",
    )[0];
    expect(flat(title.props.style).flex).toBe(1);
    expect(title.props.numberOfLines).toBe(undefined);

    const doneButton = findAll(
      tree,
      (node) =>
        node.type === "Pressable" && node.props.accessibilityLabel === "Done",
    )[0];
    expect(flat(doneButton.props.style).flexShrink).toBe(0);

    const doneText = findAll(doneButton, ofType("Text"))[0];
    expect(doneText.props.maxFontSizeMultiplier).toBe(HEADER_CAP);

    const header = findAll(
      tree,
      (node) =>
        node.type === "View" &&
        node.children.includes(title) &&
        node.children.includes(doneButton),
    )[0];
    expect((flat(header.props.style).gap as number) >= 12).toBe(true);

    const staleText = findAll(
      tree,
      (node) => node.type === "Text" && textOf(node) === "Not updated",
    )[0];
    expect(flat(staleText.props.style).flexShrink).toBe(1);
  });
});

// The insert bar over the keyboard is as tall at every text size, because the
// line being typed sits right above it. Its uncapped labels were cut at the
// accessibility sizes: "!" lost its dot and read as "|" (w23-routine/497).
describe("KeyboardAccessoryBar live font-scale remeasurement", () => {
  const { KeyboardAccessoryBar } = load(
    "components/keyboard-accessory-bar/index.tsx",
    {
      "react-native": reactNative,
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key }),
      },
      "@/common/theme": {
        fonts: { mono: "mono" },
        headerActionMaxFontSizeMultiplier,
        useTheme: () => ({ colorTheme: {} }),
      },
      "@/common/format-util": { getFormatDate: () => "2026-12-24" },
      "./utils": accessoryBarUtils,
    },
  );
  const beancountKeys = '2026-12-24 * ! "" : USD A_Q ⇥ - # ^'.split(" ");
  const bar = (scale: number, shortcuts = true): Node => {
    fontScale = scale;
    return render(KeyboardAccessoryBar, {
      onInsert: () => {},
      onDismiss: () => {},
      operatingCurrencies: ["USD", "A_Q"],
      shortcuts,
    });
  };
  const labels = (tree: Node) => findAll(tree, ofType("Text"));
  const keysOf = (tree: Node) => labels(tree).map((label) => label.props.key);

  it("remounts every label, and nothing around it, when the size changes", () => {
    for (const shortcuts of [true, false]) {
      const before = bar(1, shortcuts);
      const enlarged = bar(2.143, shortcuts);
      expect(labels(enlarged).map(textOf)).toEqual(
        shortcuts ? beancountKeys : ["⇥"],
      );
      keysOf(enlarged).forEach((key, i) =>
        expect(key).not.toEqual(keysOf(before)[i]),
      );
      expect(keysOf(bar(1, shortcuts))).toEqual(keysOf(before));
      // A remounted scroller would jump back to the date key.
      const around = (tree: Node) =>
        findAll(tree, (node) => node.type !== "Text").map(
          (node) => node.props.key,
        );
      expect(around(enlarged)).toEqual(around(before));
    }
  });

  // JetBrains Mono: the baseline is 1.02 em under the top of the line, and the
  // lowest ink a label can hold (the tail of a commodity's "Q") 0.18 em lower.
  const INK_DEPTH = 1.02 + 0.18;

  it("shows every label whole in a bar that keeps its height", () => {
    const height = bar(1).props.style.height;
    expect(height).toBe(44);
    for (const scale of [1, 1.353, 1.786, 2.143, 3.571]) {
      const tree = bar(scale);
      expect(tree.props.style.height).toBe(height);
      for (const button of findAll(tree, ofType("TouchableOpacity"))) {
        const [label] = labels(button);
        if (!label) continue; // the chevron that hides the keyboard
        const { style, maxFontSizeMultiplier: cap } = label.props;
        const drawn = style.fontSize * Math.min(scale, cap) * INK_DEPTH;
        const room = height - 2 * button.props.style.paddingVertical;
        expect(drawn <= room).toBe(true);
      }
    }
  });

  it("lets the labels grow through every ordinary text size", () => {
    for (const label of labels(bar(1.353)))
      expect(label.props.maxFontSizeMultiplier >= 1.353).toBe(true);
  });
});

describe("TextInputScreen live font-scale remeasurement", () => {
  const HEADER_CAP = 1.4;
  const backCalls: number[] = [];
  const { TextInputScreen } = load("components/text-input-screen/index.tsx", {
    "react-native": {
      ...reactNative,
      StyleSheet: {
        create: (styles: unknown) => styles,
        flatten: (styles: unknown) => styles,
        hairlineWidth: 1,
      },
      TextInput: "TextInput",
      Pressable: "Pressable",
      Platform: { OS: "ios" },
    },
    "@/common/theme": partial({
      fontSizes: { xs: 12, lg: 16, xl: 18 },
      fontWeights: { medium: "500" },
      headerActionMaxFontSizeMultiplier: HEADER_CAP,
      headerActionStyle: () => ({ fontSize: 16 }),
      useTheme: () => ({ colorTheme: {} }),
    }),
    "@/translations": {
      i18n: {
        t: (key: string) =>
          (
            ({
              suggestions: "Suggestions",
              save: "Save",
              pleaseInput: "Please input",
            }) as Record<string, string>
          )[key] ?? key,
      },
    },
    "expo-router": {
      router: { back: () => backCalls.push(1) },
      Stack: { Screen: "StackScreen" },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
    "@/components/crossfade": { FadeInView: "FadeInView" },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      leadingInputTextAlign: () => "left",
      letterSpacing: (n: number) => n,
    },
    "@/components/above-keyboard-view": {
      AboveKeyboardView: "AboveKeyboardView",
    },
    "./match-suggestions": require("../components/text-input-screen/match-suggestions"),
    "@/common/clean-free-text": require("../common/clean-free-text"),
  });

  afterEach(() => {
    backCalls.length = 0;
  });

  const saveNodeOf = (tree: Node): { button: Node; text: Node } => {
    const stackScreen = findAll(tree, ofType("StackScreen"))[0];
    const button: Node = stackScreen.props.options.headerRight();
    const text = findAll(button, ofType("Text"))[0];
    return { button, text };
  };

  it("remounts Save, sectionTitle, and every suggestionText with distinct keys across live scale changes while preserving TextInput and draft value", () => {
    const saved: string[] = [];
    const baseProps = {
      initialValue: "",
      headerTitle: "Payee",
      multiline: false,
      suggestions: ["Trader Joes", "City Bus", "Trade Coffee"],
      onSave: (val: string) => saved.push(val),
    };

    const initial = render(TextInputScreen, baseProps);
    findAll(initial, ofType("TextInput"))[0].props.onChangeText("Trad ");

    const before = render(TextInputScreen, baseProps);
    fontScale = 2.143;
    const enlarged = render(TextInputScreen, baseProps);
    fontScale = 1;
    const restored = render(TextInputScreen, baseProps);

    const saveBefore = saveNodeOf(before);
    const saveEnlarged = saveNodeOf(enlarged);
    const saveRestored = saveNodeOf(restored);

    expect(textOf(saveEnlarged.text)).toBe("Save");
    expect(saveEnlarged.text.props.maxFontSizeMultiplier).toBe(HEADER_CAP);
    expect(saveEnlarged.text.props.numberOfLines).toBe(1);
    expect(typeof saveBefore.text.props.key).toBe("string");
    expect(saveEnlarged.text.props.key).not.toEqual(saveBefore.text.props.key);
    expect(saveRestored.text.props.key).toEqual(saveBefore.text.props.key);

    const bodyTextsBefore = findAll(before, ofType("Text"));
    const bodyTextsEnlarged = findAll(enlarged, ofType("Text"));
    const bodyTextsRestored = findAll(restored, ofType("Text"));

    expect(bodyTextsBefore.map(textOf)).toEqual([
      "SUGGESTIONS",
      "Trader Joes",
      "Trade Coffee",
    ]);
    expect(bodyTextsEnlarged.map(textOf)).toEqual(bodyTextsBefore.map(textOf));

    const allKeysBefore = [
      saveBefore.text.props.key,
      ...bodyTextsBefore.map((node) => node.props.key),
    ];
    const allKeysEnlarged = [
      saveEnlarged.text.props.key,
      ...bodyTextsEnlarged.map((node) => node.props.key),
    ];
    expect(new Set(allKeysBefore).size).toBe(allKeysBefore.length);
    expect(new Set(allKeysEnlarged).size).toBe(allKeysEnlarged.length);

    bodyTextsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(bodyTextsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(bodyTextsRestored[index].props.key).toEqual(node.props.key);
    });

    // Container, ScrollView, FadeInView, TextInput, and suggestion rows stay
    // mounted across live scale changes so typed text and focus survive.
    for (const type of [
      "SafeAreaView",
      "ScrollView",
      "FadeInView",
      "TextInput",
    ]) {
      for (const node of findAll(enlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
    expect(
      findAll(enlarged, ofType("Pressable")).map((node) => node.props.key),
    ).toEqual(
      findAll(before, ofType("Pressable")).map((node) => node.props.key),
    );
    expect(findAll(enlarged, ofType("TextInput"))[0].props.value).toBe("Trad ");
    expect(findAll(restored, ofType("TextInput"))[0].props.value).toBe("Trad ");

    // Saving after a live scale change trims and commits the surviving draft.
    saveEnlarged.button.props.onPress();
    expect(saved).toEqual(["Trad"]);
    expect(backCalls.length).toBe(1);
  });

  it("remounts labels in multiline Narration mode without unmounting AboveKeyboardView or TextInput", () => {
    const baseProps = {
      initialValue: "Groceries",
      headerTitle: "Narration",
      multiline: true,
      suggestions: ["Groceries run", "Groceries weekly"],
    };

    const initial = render(TextInputScreen, baseProps);
    findAll(initial, ofType("TextInput"))[0].props.onChangeText(
      "Groceries\nline 2",
    );

    const before = render(TextInputScreen, baseProps);
    fontScale = 2.143;
    const enlarged = render(TextInputScreen, baseProps);

    expect(saveNodeOf(enlarged).text.props.key).not.toEqual(
      saveNodeOf(before).text.props.key,
    );
    for (const type of ["AboveKeyboardView", "TextInput"]) {
      for (const node of findAll(enlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
    expect(findAll(enlarged, ofType("TextInput"))[0].props.value).toBe(
      "Groceries\nline 2",
    );
  });
});

describe("CreateLedgerScreen live font-scale remeasurement", () => {
  const HEADER_CAP = 1.4;
  const labels: Record<string, string> = {
    createLedgerTitle: "New ledger",
    createLedgerSubmit: "Create",
    createLedgerName: "Name",
    createLedgerNamePlaceholder: "my-ledger",
    createLedgerDescription: "Description",
    createLedgerDescriptionPlaceholder: "Optional",
    createLedgerPrivate: "Private",
    createLedgerTemplate: "Template",
    createLedgerTemplateStarter: "Starter",
    createLedgerTemplateStarterHint:
      "Empty books with a standard chart of accounts.",
    createLedgerTemplateSample: "Sample",
    createLedgerTemplateSampleHint:
      "Example transactions so you can explore the app.",
    createLedgerCurrency: "Currency",
    createLedgerCurrencyHint:
      "The currency your books report in. Accounts can still hold other currencies.",
  };

  const { CreateLedgerScreen } = load(
    "screens/create-ledger-screen/create-ledger-screen.tsx",
    {
      "react-native": {
        ...reactNative,
        ActivityIndicator: "ActivityIndicator",
        Platform: { OS: "ios" },
        Pressable: "Pressable",
        Switch: "Switch",
        TextInput: "TextInput",
      },
      "expo-localization": {
        getLocales: () => [{ currencyCode: "USD", regionCode: "US" }],
      },
      "expo-router": {
        Stack: { Screen: "StackScreen" },
        router: { dismissTo() {} },
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
      "react-hook-form": {
        useForm: ({
          defaultValues,
        }: {
          defaultValues: Record<string, unknown>;
        }) => {
          const state = hooks.useRef({
            values: { ...defaultValues },
            dirty: {} as Record<string, boolean>,
          }).current as {
            values: Record<string, unknown>;
            dirty: Record<string, boolean>;
          };
          return {
            control: state,
            handleSubmit: (fn: unknown) => fn,
            setValue: (field: string, val: unknown) => {
              state.values[field] = val;
            },
            setError() {},
            trigger: () => Promise.resolve(true),
            watch: (field?: string) =>
              field === undefined ? { ...state.values } : state.values[field],
            getFieldState: (field: string) => ({
              isDirty: Boolean(state.dirty[field]),
            }),
            formState: { errors: {}, isSubmitting: false },
          };
        },
        Controller: ({
          control,
          name,
          render: renderField,
        }: {
          control: {
            values: Record<string, unknown>;
            dirty: Record<string, boolean>;
          };
          name: string;
          render: (arg: {
            field: {
              value: unknown;
              onChange: (next: unknown) => void;
              onBlur: () => void;
            };
          }) => Node;
        }) =>
          renderField({
            field: {
              value: control.values[name],
              onChange: (next: unknown) => {
                control.values[name] = next;
                control.dirty[name] = true;
              },
              onBlur() {},
            },
          }),
      },
      "@hookform/resolvers/zod": { zodResolver: () => () => ({}) },
      zod: stubModule,
      "@/generated-graphql/graphql": {
        LedgerTemplate: { Sample: "SAMPLE" },
        useCreateLedgerMutation: () => [
          () => Promise.resolve({}),
          { loading: false },
        ],
        useCreateLedgerInCurrencyMutation: () => [
          () => Promise.resolve({}),
          { loading: false },
        ],
        useCreateLedgerOnceMutation: () => [
          () => Promise.resolve({}),
          { loading: false },
        ],
      },
      "@/common/hooks/use-current-user": {
        useSavedDefaultCurrency: () => null,
      },
      "@/common/graphql-unsupported": {
        isUnsupportedDocumentError: () => false,
      },
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string, params?: Record<string, string>) =>
            key === "createLedgerSlugPreview"
              ? `URL: ${params?.slug ?? ""}`
              : (labels[key] ?? key),
        }),
      },
      "@/common/hooks/use-toast": { useToast: () => ({ showToast() {} }) },
      "@/common/hooks/use-is-here": { useIsHere: () => () => true },
      "@/common/hooks/use-unsaved-changes-guard": {
        useUnsavedChangesGuard() {},
      },
      "@/common/theme": partial({
        fontSizes: { sm: 13, md: 15, lg: 16 },
        fontWeights: { medium: "500" },
        gutter: 16,
        headerActionMaxFontSizeMultiplier: HEADER_CAP,
        headerActionStyle: () => ({ fontSize: 16 }),
        space: { xs: 4, sm: 8, md: 16, xl: 32 },
        useTheme: () => ({ colorTheme: {} }),
      }),
      "@/common/theme/switch-colors": { switchTrackProps: () => ({}) },
      "@/common/content-column": { contentColumn: {} },
      "@/common/ledger-directory/ledger-directory-provider": {
        useLedgerDirectory: () => ({
          ledgers: [],
          loading: false,
          refresh: () => Promise.resolve(),
        }),
      },
      "@/common/vars": { ledgerVar() {} },
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        leadingInputTextAlign: () => "left",
      },
      "@/components/inline-error": { InlineError: "InlineError" },
      "../plan-screen/plan-card": { planKey: () => "plan" },
      "./revalidate-on-edit": {
        revalidateOnEdit: ({
          onChange,
        }: {
          onChange: (text: string) => void;
        }) => onChange,
      },
      "./ledger-name": {
        LEDGER_DESCRIPTION_MAX: 200,
        classifyCreateLedgerError: () => "generic",
        generateDefaultLedgerName: () => "my-ledger",
        isCreateLedgerDraftDirty: () => false,
        isNewLedgerName: () => true,
        ledgerNameWithinLimit: () => true,
        ledgerSlugPreview: (raw: string) =>
          raw.includes(" ") ? raw.toLowerCase().replace(/\s+/g, "-") : null,
        slugifyLedgerName: (raw: string) => raw,
        tierLimitDetail: () => null,
      },
      "./ledger-currency": {
        SERVER_DEFAULT_CURRENCY: "USD",
        currencyToSend: () => null,
        defaultLedgerCurrency: () => "USD",
        isLedgerCurrency: () => true,
      },
    },
  );

  // Execute Controller nodes so their rendered children are inspected too.
  const expandControllers = (node: Node | string): Node | string => {
    if (typeof node === "string") return node;
    if (typeof node.type === "function") {
      return expandControllers((node.type as (p: unknown) => Node)(node.props));
    }
    return {
      ...node,
      children: node.children.map(expandControllers),
    };
  };
  const renderForm = (): Node =>
    expandControllers(render(CreateLedgerScreen, {})) as Node;

  const createButtonOf = (tree: Node): Node => {
    const stackScreen = findAll(tree, ofType("StackScreen"))[0];
    const button: Node = stackScreen.props.options.headerRight();
    return findAll(button, ofType("Text"))[0];
  };

  it("remounts Create and every label/hint with distinct keys across live scale changes while preserving inputs and Switch", () => {
    const initial = renderForm();
    const inputs = findAll(initial, ofType("TextInput"));
    inputs[0].props.onChangeText("My Books");
    inputs[1].props.onChangeText("Household finances");
    inputs[2].props.onChangeText("eur");
    findAll(initial, ofType("Switch"))[0].props.onValueChange(false);

    const before = renderForm();
    fontScale = 2.143;
    const enlarged = renderForm();
    fontScale = 1;
    const restored = renderForm();

    const headerBefore = createButtonOf(before);
    const headerEnlarged = createButtonOf(enlarged);
    const headerRestored = createButtonOf(restored);

    expect(textOf(headerEnlarged)).toBe("Create");
    expect(headerEnlarged.props.maxFontSizeMultiplier).toBe(HEADER_CAP);
    expect(typeof headerBefore.props.key).toBe("string");
    expect(headerEnlarged.props.key).not.toEqual(headerBefore.props.key);
    expect(headerRestored.props.key).toEqual(headerBefore.props.key);

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "Name",
      "URL: my-books",
      "Description",
      "Private",
      "Template",
      "Starter",
      "Empty books with a standard chart of accounts.",
      "Sample",
      "Example transactions so you can explore the app.",
      "Currency",
      "The currency your books report in. Accounts can still hold other currencies.",
    ]);
    expect(textsEnlarged.map(textOf)).toEqual(textsBefore.map(textOf));

    const allKeysBefore = [
      headerBefore.props.key,
      ...textsBefore.map((node) => node.props.key),
    ];
    const allKeysEnlarged = [
      headerEnlarged.props.key,
      ...textsEnlarged.map((node) => node.props.key),
    ];
    expect(new Set(allKeysBefore).size).toBe(allKeysBefore.length);
    expect(new Set(allKeysEnlarged).size).toBe(allKeysEnlarged.length);

    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Container, ScrollView, TextInputs, and Switch stay mounted across live
    // scale changes so unsaved form entries survive.
    for (const type of ["SafeAreaView", "ScrollView", "TextInput", "Switch"]) {
      for (const node of findAll(enlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
    expect(
      findAll(enlarged, ofType("TextInput")).map((n) => n.props.value),
    ).toEqual(["My Books", "Household finances", "EUR"]);
    expect(findAll(enlarged, ofType("Switch"))[0].props.value).toBe(false);
    expect(
      findAll(restored, ofType("TextInput")).map((n) => n.props.value),
    ).toEqual(["My Books", "Household finances", "EUR"]);
    expect(findAll(restored, ofType("Switch"))[0].props.value).toBe(false);
  });
});

describe("ProfileScreen live font-scale remeasurement", () => {
  const labels: Record<string, string> = {
    profile: "Profile",
    profileFirstName: "First name",
    profileLastName: "Last name",
    profileUsername: "Username",
    profileUsernameRule:
      "Use 1–20 characters: lowercase a–z, digits 0–9, or underscores.",
    profileUsernameHint:
      "Your ledgers' web addresses start with your username, so changing it changes them too.",
    profileEmail: "Email",
    profileEmailReadOnly: "Email can't be changed here.",
    profileNotSet: "Not set",
    profilePhotoFromGravatar: "Photo from Gravatar",
    profileAddGravatar: "Add a photo on Gravatar",
    save: "Save",
  };
  const { ProfileScreen } = load("screens/profile/profile-screen.tsx", {
    "react-native": {
      ...reactNative,
      Platform: { OS: "ios" },
      Pressable: "Pressable",
      TextInput: "TextInput",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      Stack: { Screen: "StackScreen" },
      router: { canGoBack: () => true, back() {}, replace() {} },
    },
    "expo-web-browser": { openBrowserAsync: () => Promise.resolve() },
    "@apollo/client": { useApolloClient: () => ({}) },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "@hookform/resolvers/zod": { zodResolver: () => () => ({}) },
    zod: stubModule,
    "react-hook-form": {
      useForm: ({ values }: { values: Record<string, unknown> }) => {
        const state = hooks.useRef({
          values: { ...values },
        }).current as { values: Record<string, unknown> };
        return {
          control: state,
          handleSubmit: (fn: unknown) => fn,
          setError() {},
          formState: { errors: {}, isSubmitting: false },
        };
      },
      useWatch: ({
        control,
      }: {
        control: { values: Record<string, unknown> };
      }) => control.values,
      Controller: ({
        control,
        name,
        render: renderField,
      }: {
        control: { values: Record<string, unknown> };
        name: string;
        render: (arg: {
          field: {
            value: unknown;
            onChange: (next: unknown) => void;
            onBlur: () => void;
          };
        }) => Node;
      }) =>
        renderField({
          field: {
            value: control.values[name],
            onChange: (next: unknown) => {
              control.values[name] = next;
            },
            onBlur() {},
          },
        }),
    },
    "@/generated-graphql/graphql": {
      useUpdateProfileMutation: () => [() => Promise.resolve({})],
      useUpdateUsernameMutation: () => [() => Promise.resolve({})],
    },
    "@/common/apollo/invalidate-ledger": { invalidateLedgerData() {} },
    "@/common/vars/rename-ledger-owner": { renameLedgerOwner() {} },
    "@/common/hooks/use-current-user": {
      useCurrentUser: () => ({
        user: {
          firstName: "",
          lastName: "",
          username: "qa_owner",
          email: "qa@example.com",
          avatarUrl:
            "https://www.gravatar.com/avatar/00000000000000000000000000000000",
        },
        displayName: "qa_owner",
        loading: false,
        refetch: () => Promise.resolve(),
      }),
    },
    "@/common/ledger-directory/ledger-directory-provider": {
      useLedgerDirectory: () => ({ refresh: () => Promise.resolve() }),
    },
    "@/common/hooks/use-theme-style": themeHooks,
    "@/common/hooks": { useToast: () => ({ showToast() {} }) },
    "@/components/above-keyboard-view": {
      AboveKeyboardView: "AboveKeyboardView",
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => labels[key] ?? key }),
    },
    "@/common/hooks/use-is-here": { useIsHere: () => () => true },
    "@/common/hooks/use-unsaved-changes-guard": {
      useUnsavedChangesGuard() {},
    },
    "@/common/theme": partial({
      fontSizes: { sm: 13, md: 15, lg: 16 },
      fontWeights: { medium: "500" },
      gutter: 16,
      space: { xxs: 2, xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
      useTheme: () => ({ colorTheme: {} }),
    }),
    "@/common/content-column": { contentColumn: {} },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      leadingInputTextAlign: () => "left",
    },
    "@/common/user-display": { isGravatarUrl: () => true },
    "@/components/button": { Button: "Button" },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
    "@/components/user-avatar": { UserAvatar: "UserAvatar" },
    "@/components/inline-error": { InlineError: "InlineError" },
    "./profile-changes": profileChangesModule,
  });

  // Execute Controller nodes so their rendered TextInputs are inspected too.
  // Skip ProfileFooter so its own hooks do not share ProfileScreen's hook slots.
  const expandControllers = (node: Node | string): Node | string => {
    if (typeof node === "string") return node;
    if (
      typeof node.type === "function" &&
      (node.type as { name?: string }).name === "Controller"
    ) {
      return expandControllers((node.type as (p: unknown) => Node)(node.props));
    }
    return {
      ...node,
      children: node.children.map(expandControllers),
    };
  };
  const renderProfile = (): Node =>
    expandControllers(render(ProfileScreen, {})) as Node;

  it("remounts every Text with distinct fontScale keys while preserving unsaved TextInput edits", () => {
    const initial = renderProfile();
    const inputs = findAll(initial, ofType("TextInput"));
    inputs[0].props.onChangeText("Ada");
    inputs[1].props.onChangeText("Lovelace");
    inputs[2].props.onChangeText("ada_lovelace");

    const before = renderProfile();
    fontScale = 2.143;
    const enlarged = renderProfile();
    fontScale = 1;
    const restored = renderProfile();

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "Photo from Gravatar",
      "First name",
      "Last name",
      "Username",
      "Use 1–20 characters: lowercase a–z, digits 0–9, or underscores. Your ledgers' web addresses start with your username, so changing it changes them too.",
      "Email",
      "qa@example.com",
    ]);
    expect(textsEnlarged.map(textOf)).toEqual(textsBefore.map(textOf));

    const keysBefore = textsBefore.map((node) => node.props.key);
    const keysEnlarged = textsEnlarged.map((node) => node.props.key);
    expect(new Set(keysBefore).size).toBe(keysBefore.length);
    expect(new Set(keysEnlarged).size).toBe(keysEnlarged.length);

    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // SafeAreaView, AboveKeyboardView, ScrollView, and TextInput must stay
    // mounted across live scale changes so unsaved edits and focus survive.
    for (const type of [
      "SafeAreaView",
      "AboveKeyboardView",
      "ScrollView",
      "TextInput",
    ]) {
      for (const node of findAll(enlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
    expect(
      findAll(enlarged, ofType("TextInput")).map((node) => node.props.value),
    ).toEqual(["Ada", "Lovelace", "ada_lovelace"]);
    expect(
      findAll(restored, ofType("TextInput")).map((node) => node.props.value),
    ).toEqual(["Ada", "Lovelace", "ada_lovelace"]);

    // Preserve Gravatar link and read-only email accessibility group.
    const gravatarLink = findAll(enlarged, ofType("Pressable"))[0];
    expect(gravatarLink.props.accessibilityRole).toBe("link");
    expect(gravatarLink.props.accessibilityLabel).toBe("Photo from Gravatar");

    const emailGroup = findAll(
      enlarged,
      (node) => node.type === "View" && node.props.accessible === true,
    )[0];
    expect(emailGroup.props.accessibilityLabel).toBe("Email, qa@example.com");
    expect(emailGroup.props.accessibilityHint).toBe(
      "Email can't be changed here.",
    );
  });

  it("remounts the fallback Gravatar caption cleanly when the user has no Gravatar", () => {
    const initial = renderProfile();
    const avatar = findAll(initial, ofType("UserAvatar"))[0];
    avatar.props.onFallbackChange(true);

    const before = renderProfile();
    fontScale = 2.143;
    const enlarged = renderProfile();

    const captionBefore = findAll(before, ofType("Text"))[0];
    const captionEnlarged = findAll(enlarged, ofType("Text"))[0];
    expect(textOf(captionBefore)).toBe("Add a photo on Gravatar");
    expect(textOf(captionEnlarged)).toBe("Add a photo on Gravatar");
    expect(captionEnlarged.props.key).not.toEqual(captionBefore.props.key);
  });
});

describe("DatePickerModal live font-scale remeasurement", () => {
  let themeName: "light" | "dark" = "light";
  const tokens = {
    primary: "#2f7d1c",
    controlFill: "#1c1c1e",
    controlSelected: "#2c2c2e",
    controlBorder: "#3a3a3c",
  };
  const labels: Record<string, string> = {
    confirm: "Confirm",
    cancel: "Cancel",
  };
  const { DatePickerModal } = load(
    "components/date-picker-modal/date-picker-modal.tsx",
    {
      "react-native": {
        ...reactNative,
        TouchableHighlight: "TouchableHighlight",
      },
      "react-native-modal-datetime-picker": {
        __esModule: true,
        default: "RNDateTimePickerModal",
      },
      "@apollo/client": { useReactiveVar: () => "en" },
      "@/common/theme": {
        useTheme: () => ({ name: themeName, colorTheme: tokens }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => labels[key] ?? key }),
      },
    },
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  afterEach(() => {
    themeName = "light";
  });

  it("remounts only Confirm and Cancel Text nodes with distinct fontScale keys while keeping modal and cards mounted", () => {
    const selectedDate = new Date("2026-11-01T00:00:00Z");
    const calls: string[] = [];
    const renderModal = () =>
      render(DatePickerModal, {
        isVisible: true,
        mode: "date",
        date: selectedDate,
        onConfirm: () => calls.push("confirm"),
        onCancel: () => calls.push("cancel"),
      });

    const modalBefore = renderModal();
    const CancelButton = modalBefore.props.customCancelButtonIOS;
    const ConfirmButton = modalBefore.props.customConfirmButtonIOS;

    const cancelBefore = render(CancelButton, {
      label: modalBefore.props.cancelTextIOS,
      onPress: () => calls.push("cancel"),
    });
    const confirmBefore = render(ConfirmButton, {
      label: modalBefore.props.confirmTextIOS,
      onPress: () => calls.push("confirm"),
    });

    fontScale = 2.143;
    const modalEnlarged = renderModal();
    const cancelEnlarged = render(modalEnlarged.props.customCancelButtonIOS, {
      label: modalEnlarged.props.cancelTextIOS,
      onPress: () => calls.push("cancel"),
    });
    const confirmEnlarged = render(modalEnlarged.props.customConfirmButtonIOS, {
      label: modalEnlarged.props.confirmTextIOS,
      onPress: () => calls.push("confirm"),
    });

    fontScale = 1;
    const modalRestored = renderModal();
    const cancelRestored = render(modalRestored.props.customCancelButtonIOS, {
      label: modalRestored.props.cancelTextIOS,
      onPress: () => calls.push("cancel"),
    });
    const confirmRestored = render(modalRestored.props.customConfirmButtonIOS, {
      label: modalRestored.props.confirmTextIOS,
      onPress: () => calls.push("confirm"),
    });

    // Modal, native wheel props, and button component identities must stay
    // stable across live scale changes so the wheel's selected date survives.
    expect(modalBefore.type).toBe("RNDateTimePickerModal");
    expect(modalBefore.props.key).toBe(undefined);
    expect(modalEnlarged.props.key).toBe(undefined);
    expect(modalRestored.props.key).toBe(undefined);
    expect(modalEnlarged.props.date).toBe(selectedDate);
    expect(modalEnlarged.props.customCancelButtonIOS).toBe(CancelButton);
    expect(modalEnlarged.props.customConfirmButtonIOS).toBe(ConfirmButton);

    // TouchableHighlight containers stay mounted.
    for (const button of [
      cancelBefore,
      cancelEnlarged,
      cancelRestored,
      confirmBefore,
      confirmEnlarged,
      confirmRestored,
    ]) {
      expect(button.type).toBe("TouchableHighlight");
      expect(button.props.key).toBe(undefined);
    }

    const cancelTextBefore = findAll(cancelBefore, ofType("Text"))[0];
    const cancelTextEnlarged = findAll(cancelEnlarged, ofType("Text"))[0];
    const cancelTextRestored = findAll(cancelRestored, ofType("Text"))[0];
    const confirmTextBefore = findAll(confirmBefore, ofType("Text"))[0];
    const confirmTextEnlarged = findAll(confirmEnlarged, ofType("Text"))[0];
    const confirmTextRestored = findAll(confirmRestored, ofType("Text"))[0];

    expect(textOf(cancelTextEnlarged)).toBe("Cancel");
    expect(textOf(confirmTextEnlarged)).toBe("Confirm");

    expect(typeof cancelTextBefore.props.key).toBe("string");
    expect(typeof confirmTextBefore.props.key).toBe("string");
    expect(cancelTextBefore.props.key).not.toEqual(confirmTextBefore.props.key);
    expect(cancelTextEnlarged.props.key).not.toEqual(
      confirmTextEnlarged.props.key,
    );

    expect(cancelTextEnlarged.props.key).not.toEqual(
      cancelTextBefore.props.key,
    );
    expect(confirmTextEnlarged.props.key).not.toEqual(
      confirmTextBefore.props.key,
    );
    expect(cancelTextRestored.props.key).toEqual(cancelTextBefore.props.key);
    expect(confirmTextRestored.props.key).toEqual(confirmTextBefore.props.key);

    confirmEnlarged.props.onPress();
    cancelEnlarged.props.onPress();
    expect(calls).toEqual(["confirm", "cancel"]);
  });

  it("preserves adaptive minHeight, dark-mode tokens, accessibility props, and locale defaults", () => {
    themeName = "dark";
    fontScale = 2.143;
    const modal = render(DatePickerModal, {
      isVisible: true,
      mode: "date",
      date: new Date("2026-12-01T00:00:00Z"),
      onConfirm() {},
      onCancel() {},
    });

    expect(modal.props.isDarkModeEnabled).toBe(true);
    expect(modal.props.locale).toBe("en");
    expect(modal.props.confirmTextIOS).toBe("Confirm");
    expect(modal.props.cancelTextIOS).toBe("Cancel");
    expect(modal.props.pickerContainerStyleIOS.backgroundColor).toBe(
      tokens.controlFill,
    );

    const cancel = render(modal.props.customCancelButtonIOS, {
      label: "Cancel",
      onPress() {},
    });
    const confirm = render(modal.props.customConfirmButtonIOS, {
      label: "Confirm",
      onPress() {},
    });

    const cancelStyle = flatStyle(cancel.props.style);
    const confirmStyle = flatStyle(confirm.props.style);
    expect(cancelStyle.minHeight).toBe(57);
    expect(cancelStyle.height).toBe(undefined);
    expect(cancelStyle.backgroundColor).toBe(tokens.controlFill);
    expect(cancel.props.underlayColor).toBe(tokens.controlSelected);
    expect(cancel.props.accessible).toBe(true);
    expect(cancel.props.accessibilityRole).toBe("button");
    expect(cancel.props.accessibilityLabel).toBe("Cancel");

    expect(confirmStyle.minHeight).toBe(57);
    expect(confirmStyle.height).toBe(undefined);
    expect(confirmStyle.backgroundColor).toBe(tokens.controlFill);
    expect(confirmStyle.borderTopColor).toBe(tokens.controlBorder);
    expect(confirm.props.underlayColor).toBe(tokens.controlSelected);
    expect(confirm.props.accessible).toBe(true);
    expect(confirm.props.accessibilityRole).toBe("button");
    expect(confirm.props.accessibilityLabel).toBe("Confirm");
  });
});

describe("NoResultsState live font-scale remeasurement", () => {
  let keyboardHeight = 0;
  let bottomInset = 34;
  const tokens = { black10: "#f5f5f5", black60: "#666666", black80: "#333333" };
  const labels: Record<string, string> = {
    transactionsNoSearchResults:
      "No transactions match your search or filters.",
  };
  const { NoResultsState } = load(
    "screens/transactions-screen/no-results-state.tsx",
    {
      "react-native": {
        ...reactNative,
        Platform: { OS: "ios" },
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "react-native-safe-area-context": {
        useSafeAreaInsets: () => ({
          top: 0,
          right: 0,
          bottom: bottomInset,
          left: 0,
        }),
      },
      "@/common/hooks": {
        ...themeHooks,
        useTheme: () => ({ colorTheme: tokens }),
      },
      "@/common/theme": {
        fontSizes: { lg: 16 },
        fontWeights: { medium: "500" },
        relaxLineHeights: dynamicType.relaxLineHeights,
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => labels[key] ?? key }),
      },
      "@/components/keyboard-accessory-bar/use-keyboard-height": {
        useKeyboardHeight: () => keyboardHeight,
      },
      "@/components/keyboard-accessory-bar/utils": {
        getKeyboardOverlap: (kh: number, bottom: number) =>
          Math.max(0, kh - bottom),
      },
    },
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  afterEach(() => {
    keyboardHeight = 0;
    bottomInset = 34;
  });

  it("remounts only the message Text on fontScale changes and drops fixed lineHeight above 1x while keeping keyboard margin", () => {
    keyboardHeight = 300;
    const before = render(NoResultsState, {});
    fontScale = 2.143;
    const enlarged = render(NoResultsState, {});
    fontScale = 1;
    const restored = render(NoResultsState, {});

    const messageBefore = findAll(before, ofType("Text"))[0];
    const messageEnlarged = findAll(enlarged, ofType("Text"))[0];
    const messageRestored = findAll(restored, ofType("Text"))[0];

    expect(textOf(messageBefore)).toBe(
      "No transactions match your search or filters.",
    );
    expect(textOf(messageEnlarged)).toBe(
      "No transactions match your search or filters.",
    );
    expect(typeof messageBefore.props.key).toBe("string");
    expect(messageEnlarged.props.key).not.toEqual(messageBefore.props.key);
    expect(messageRestored.props.key).toEqual(messageBefore.props.key);

    // Default scale keeps the designed lineHeight; AX2 relaxes it so iOS
    // natural line height applies without clipping or double-scaling.
    expect(flatStyle(messageBefore.props.style).lineHeight).toBe(24);
    expect(flatStyle(messageEnlarged.props.style).lineHeight).toBe(undefined);
    expect(flatStyle(messageEnlarged.props.style).fontSize).toBe(16);
    expect(flatStyle(messageRestored.props.style).lineHeight).toBe(24);

    // Outer container and keyboard-overlap margin stay mounted across scales.
    for (const view of findAll(enlarged, ofType("View"))) {
      expect(view.props.key).toBe(undefined);
    }
    expect(flatStyle(enlarged.props.style).marginBottom).toBe(266);
  });
});

describe("TransactionsEmptyState live font-scale remeasurement", () => {
  const tokens = {
    primary: "#2f7d1c",
    black80: "#333333",
    black90: "#111111",
  };
  const labels: Record<string, string> = {
    transactionsWelcomeTitle: "Welcome to your transactions!",
    noEntries: "No entries",
    transactionsWelcomeMessage: "You haven't recorded any transactions yet.",
    addTransaction: "Add Transaction",
    transactionsWelcomeInstructions: "To get started:",
    transactionsWelcomeInstruction2:
      "Upload beancount files through the web interface",
    transactionsWelcomeInstruction3: "Import existing accounting data",
    transactionsWelcomeInstructionFinal:
      "Once you add some transactions, they'll appear here.",
  };
  const { TransactionsEmptyState } = load(
    "screens/transactions-screen/transactions-empty-state.tsx",
    {
      "react-native": reactNative,
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@/common/hooks": {
        ...themeHooks,
        useTheme: () => ({ colorTheme: tokens }),
      },
      "@/common/theme": {
        fontSizes: { md: 14, lg: 16, xxl: 24 },
        fontWeights: { regular: "400", medium: "500" },
        relaxLineHeights: dynamicType.relaxLineHeights,
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => labels[key] ?? key }),
      },
      "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
      "@/components/button": { Button: "Button" },
    },
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  it("remounts every Text with distinct fontScale keys and relaxes fixed lineHeights at AX2 while keeping Button and containers mounted", () => {
    let added = 0;
    const onAddTransaction = () => {
      added += 1;
    };

    const before = render(TransactionsEmptyState, { onAddTransaction });
    fontScale = 2.143;
    const enlarged = render(TransactionsEmptyState, { onAddTransaction });
    fontScale = 1;
    const restored = render(TransactionsEmptyState, { onAddTransaction });

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "Welcome to your transactions!",
      "You haven't recorded any transactions yet.",
      "To get started:",
      "•",
      "Upload beancount files through the web interface",
      "•",
      "Import existing accounting data",
      "Once you add some transactions, they'll appear here.",
    ]);
    expect(textsEnlarged.map(textOf)).toEqual(textsBefore.map(textOf));

    const keysBefore = textsBefore.map((node) => node.props.key);
    const keysEnlarged = textsEnlarged.map((node) => node.props.key);
    expect(new Set(keysBefore).size).toBe(textsBefore.length);
    expect(new Set(keysEnlarged).size).toBe(textsEnlarged.length);

    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Fixed lineHeights (message: 24, instructionText: 22, finalMessage: 20)
    // hold at default scale and are dropped at AX2.
    expect(flatStyle(textsBefore[1].props.style).lineHeight).toBe(24);
    expect(flatStyle(textsBefore[4].props.style).lineHeight).toBe(22);
    expect(flatStyle(textsBefore[6].props.style).lineHeight).toBe(22);
    expect(flatStyle(textsBefore[7].props.style).lineHeight).toBe(20);

    for (const index of [1, 4, 6, 7]) {
      expect(flatStyle(textsEnlarged[index].props.style).lineHeight).toBe(
        undefined,
      );
    }
    expect(flatStyle(textsRestored[1].props.style).lineHeight).toBe(24);
    expect(flatStyle(textsRestored[4].props.style).lineHeight).toBe(22);
    expect(flatStyle(textsRestored[7].props.style).lineHeight).toBe(20);

    // Containers and Button stay mounted across live scale changes.
    for (const type of ["View", "Button"]) {
      for (const node of findAll(enlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
    const button = findAll(enlarged, ofType("Button"))[0];
    button.props.onPress();
    expect(added).toBe(1);
  });

  it("remounts the read-only noEntries title on fontScale changes without rendering writer copy", () => {
    const before = render(TransactionsEmptyState, {});
    fontScale = 2.143;
    const enlarged = render(TransactionsEmptyState, {});

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    expect(textsBefore.map(textOf)).toEqual(["No entries"]);
    expect(textsEnlarged.map(textOf)).toEqual(["No entries"]);
    expect(textsEnlarged[0].props.key).not.toEqual(textsBefore[0].props.key);
    expect(findAll(enlarged, ofType("Button"))).toEqual([]);
  });
});

describe("BudgetScreen live font-scale remeasurement", () => {
  let canWrite = true;
  let budgetState: {
    groups: unknown[];
    loading: boolean;
    error: Error | undefined;
    refetch: () => Promise<unknown>;
  } = {
    groups: [],
    loading: false,
    error: undefined,
    refetch: async () => undefined,
  };
  const pushed: unknown[] = [];
  const tokens = {
    white: "#ffffff",
    black: "#000000",
    black60: "#666666",
    black80: "#333333",
    text01: "#111111",
  };
  const labels: Record<string, string> = {
    budget: "Budget",
    budgetAdd: "Add budget",
    budgetLoadFailed: "Couldn't load budgets.",
    budgetNoBudgetsFound: "No budgets found",
    budgetNoBudgetsFoundDescription:
      "Set a target for an income or expense account to start tracking against it.",
    budgetNoBudgetsFoundReader: "This ledger has no budgets yet.",
    budgetEmptyStateCta: "Add your first budget",
  };
  const { BudgetScreenImpl } = load(
    "screens/budget-screen/budget-screen.tsx",
    {
      "react-native": {
        ...reactNative,
        FlatList: "FlatList",
      },
      "react-native-safe-area-context": {
        SafeAreaView: "SafeAreaView",
      },
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        useRouter: () => ({ push: (arg: unknown) => pushed.push(arg) }),
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@apollo/client": {
        useApolloClient: () => ({ refetchQueries: async () => [] }),
      },
      "@/common/theme": {
        fontSizes: { md: 14, xl: 20 },
        fontWeights: { medium: "500" },
        gutter: 16,
        space: { sm: 8, lg: 16, xl: 24, xxl: 32 },
        relaxLineHeights: dynamicType.relaxLineHeights,
        useTheme: () => ({ colorTheme: tokens, name: "light" }),
      },
      "@/common/content-column": { contentColumn: {} },
      "@/common/hooks": themeHooks,
      "@/common/hooks/use-ledger-access": {
        useLedgerAccess: () => ({ canWrite }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => labels[key] ?? key }),
      },
      "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
      "@/components/loading-tile": { LoadingTile: "LoadingTile" },
      "@/components/crossfade": { FadeInView: "FadeInView" },
      "@/components": {
        Button: "Button",
        DashboardCard: "DashboardCard",
        TimeRangePills: "TimeRangePills",
      },
      "@/components/ledger-guard": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => "ledger-1",
      },
      "@/components/dashboard-scroll-view": {
        ThemedRefreshControl: "ThemedRefreshControl",
      },
      "@/screens/budget-screen/hooks/use-budget-groups": {
        useBudgetGroups: () => budgetState,
      },
      "@/screens/budget-screen/selectors/budget-labels": {
        BUDGET_TIME_SPANS: ["6M"],
        DEFAULT_BUDGET_SPAN: "6M",
        TIME_SPAN_LABEL_KEYS: { "6M": "6M" },
        timeSpanToFilter: () => "6M",
      },
      "@/screens/budget-screen/selectors/budget-selectors": {
        budgetCurrenciesByAccount: () => new Map(),
        budgetInEffectDate: () => "2026-01-01",
      },
    },
    "exports.BudgetScreenImpl = BudgetScreenImpl;",
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  afterEach(() => {
    canWrite = true;
    budgetState = {
      groups: [],
      loading: false,
      error: undefined,
      refetch: async () => undefined,
    };
    pushed.length = 0;
  });

  it("remounts emptyTitle and emptyBody with distinct fontScale keys and relaxes emptyBody lineHeight at AX2 while keeping FlatList and Button mounted", () => {
    const before = render(BudgetScreenImpl, {});
    fontScale = 2.143;
    const enlarged = render(BudgetScreenImpl, {});
    fontScale = 1;
    const restored = render(BudgetScreenImpl, {});

    const flatListBefore = findAll(before, ofType("FlatList"))[0];
    const flatListEnlarged = findAll(enlarged, ofType("FlatList"))[0];
    const flatListRestored = findAll(restored, ofType("FlatList"))[0];
    expect(flatListEnlarged.props.key).toBe(undefined);

    const emptyBefore = flatListBefore.props.ListEmptyComponent as Node;
    const emptyEnlarged = flatListEnlarged.props.ListEmptyComponent as Node;
    const emptyRestored = flatListRestored.props.ListEmptyComponent as Node;

    const textsBefore = findAll(emptyBefore, ofType("Text"));
    const textsEnlarged = findAll(emptyEnlarged, ofType("Text"));
    const textsRestored = findAll(emptyRestored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "No budgets found",
      "Set a target for an income or expense account to start tracking against it.",
    ]);
    expect(textsEnlarged.map(textOf)).toEqual(textsBefore.map(textOf));
    expect(textsRestored.map(textOf)).toEqual(textsBefore.map(textOf));

    expect(new Set(textsBefore.map((node) => node.props.key)).size).toBe(2);
    expect(new Set(textsEnlarged.map((node) => node.props.key)).size).toBe(2);
    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Fixed lineHeight (22) on emptyBody holds at 1x and relaxes above 1x.
    expect(flatStyle(textsBefore[1].props.style).lineHeight).toBe(22);
    expect(flatStyle(textsEnlarged[1].props.style).lineHeight).toBe(undefined);
    expect(flatStyle(textsRestored[1].props.style).lineHeight).toBe(22);

    // Button and container Views stay mounted across live scale changes.
    for (const type of ["View", "Button"]) {
      for (const node of findAll(emptyEnlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
    const button = findAll(emptyEnlarged, ofType("Button"))[0];
    button.props.onPress();
    expect(pushed.length).toBe(1);
  });

  it("remounts reader emptyBody with distinct fontScale keys, and leaves the error's one message to CardLoadFailure", () => {
    canWrite = false;
    const readerBefore = render(BudgetScreenImpl, {});
    fontScale = 2.143;
    const readerEnlarged = render(BudgetScreenImpl, {});

    const readerTextsBefore = findAll(
      findAll(readerBefore, ofType("FlatList"))[0].props
        .ListEmptyComponent as Node,
      ofType("Text"),
    );
    const readerTextsEnlarged = findAll(
      findAll(readerEnlarged, ofType("FlatList"))[0].props
        .ListEmptyComponent as Node,
      ofType("Text"),
    );
    expect(readerTextsBefore.map(textOf)).toEqual([
      "No budgets found",
      "This ledger has no budgets yet.",
    ]);
    expect(readerTextsEnlarged[0].props.key).not.toEqual(
      readerTextsBefore[0].props.key,
    );
    expect(readerTextsEnlarged[1].props.key).not.toEqual(
      readerTextsBefore[1].props.key,
    );
    expect(flatStyle(readerTextsEnlarged[1].props.style).lineHeight).toBe(
      undefined,
    );

    fontScale = 1;
    budgetState = {
      groups: [],
      loading: false,
      error: new Error("boom"),
      refetch: async () => undefined,
    };
    const errorBefore = render(BudgetScreenImpl, {});
    fontScale = 2.143;
    const errorEnlarged = render(BudgetScreenImpl, {});
    fontScale = 1;

    // The screen prints no Text of its own above the tile, which said it
    // failed twice; CardLoadFailure keys its message itself (KEYED_TEXTS,
    // w23-routine/352).
    for (const rendered of [errorBefore, errorEnlarged]) {
      const empty = findAll(rendered, ofType("FlatList"))[0].props
        .ListEmptyComponent as Node;
      expect(findAll(empty, ofType("Text"))).toEqual([]);
      const failures = findAll(empty, ofType("CardLoadFailure"));
      expect(failures.length).toBe(1);
      expect(failures[0].props.message).toBe("Couldn't load budgets.");
      expect(failures[0].props.key).toBe(undefined);
    }
  });
});

describe("RecentTransactionsCard live font-scale remeasurement", () => {
  let newestDate: string | undefined;
  const labels: Record<string, string> = {
    recentTransactions: "Recent Transactions",
    recentTransactionsEmpty: "No transactions yet",
    recentTransactionsUpcoming: "No transactions yet — only upcoming entries.",
    addTransaction: "Add Transaction",
  };
  const { RecentTransactionsCard } = load(
    "screens/home-screen/components/recent-transactions-card.tsx",
    {
      "react-native": reactNative,
      "expo-router": { useRouter: () => ({ navigate: () => {} }) },
      "@/common/theme": { fontSizes: { md: 14 } },
      "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => labels[key] ?? key }),
      },
      "@/common/hooks/use-today": { useToday: () => "2026-12-07" },
      "@/common/guest/guest-context": { useGuest: () => null },
      "@/generated-graphql/graphql": {
        useGetLedgerJournalQuery: (options: {
          variables: { query: { limit: number } };
        }) => {
          if (options.variables.query.limit === 1) {
            return {
              data: {
                getLedgerJournal: {
                  data: newestDate ? [{ date: newestDate }] : [],
                },
              },
              loading: false,
              error: undefined,
              refetch: async () => undefined,
            };
          }
          return {
            data: { getLedgerJournal: { data: [] } },
            loading: false,
            error: undefined,
            refetch: async () => undefined,
          };
        },
      },
      "@/screens/transactions-screen/utils/merge-journal-page": {
        journalRowKeys: () => new Map(),
      },
      "../selectors/recent-window": {
        RECENT_FUTURE_BUFFER: 10,
        pageEndedBeforeToday: () => false,
        recentTransactionsUpTo: () => [],
        recentTransactionsWindow: () => "window",
        recentTransactionsWindowToToday: () => "window-today",
        selectRecentCardState: () => "ready",
      },
      "@/components/crossfade": { FadeInView: "FadeInView" },
      "@/components": { DashboardCard: "DashboardCard" },
      "@/components/button": { Button: "Button" },
      "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
      "@/screens/transactions-screen/types": {
        DirectiveType: { TRANSACTION: "TRANSACTION" },
        isJournalTransaction: () => true,
      },
    },
  );

  afterEach(() => {
    newestDate = undefined;
  });

  it("remounts emptyText on live fontScale changes while keeping DashboardCard and Button mounted", () => {
    let added = 0;
    const props = {
      ledgerId: "ledger-1",
      onAddTransaction: () => {
        added += 1;
      },
    };
    const before = render(RecentTransactionsCard, props);
    fontScale = 2.143;
    const enlarged = render(RecentTransactionsCard, props);
    fontScale = 1;
    const restored = render(RecentTransactionsCard, props);

    const textBefore = findAll(before, ofType("Text"))[0];
    const textEnlarged = findAll(enlarged, ofType("Text"))[0];
    const textRestored = findAll(restored, ofType("Text"))[0];

    expect(textOf(textBefore)).toBe("No transactions yet");
    expect(textOf(textEnlarged)).toBe("No transactions yet");
    expect(typeof textBefore.props.key).toBe("string");
    expect(textEnlarged.props.key).not.toEqual(textBefore.props.key);
    expect(textRestored.props.key).toEqual(textBefore.props.key);

    for (const type of ["DashboardCard", "FadeInView", "View", "Button"]) {
      for (const node of findAll(enlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
    const button = findAll(enlarged, ofType("Button"))[0];
    button.props.onPress();
    expect(added).toBe(1);
  });

  it("remounts upcoming-only emptyText on live fontScale changes without rendering the Add button", () => {
    newestDate = "2027-01-15";
    const props = {
      ledgerId: "ledger-1",
      onAddTransaction: () => {},
    };
    const before = render(RecentTransactionsCard, props);
    fontScale = 2.143;
    const enlarged = render(RecentTransactionsCard, props);

    const textBefore = findAll(before, ofType("Text"))[0];
    const textEnlarged = findAll(enlarged, ofType("Text"))[0];

    expect(textOf(textBefore)).toBe(
      "No transactions yet — only upcoming entries.",
    );
    expect(textEnlarged.props.key).not.toEqual(textBefore.props.key);
    expect(findAll(enlarged, ofType("Button"))).toEqual([]);
  });
});

describe("CashFlowSankey live font-scale remeasurement", () => {
  let unlabeledNotes = ["Food $356.00", "Transport $120.00"];
  const { CashFlowSankeyPlot } = load(
    "screens/reports-screen/components/cash-flow-sankey.tsx",
    {
      "react-native": {
        ...reactNative,
        useWindowDimensions: () => ({ width: 390, fontScale }),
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
        useTheme: () => ({ colorTheme: {} }),
      },
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key }),
      },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => ({}),
      },
      "@/common/bidi": bidi,
      "@/common/number-locale": numberLocale,
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        LTR_PLOT: {},
        isRtlLocale: () => false,
      },
      "@/components/loading-tile": { LoadingTile: "LoadingTile" },
      "@/common/d3/chart-chrome": {
        ChartErrorBoundary: "ChartErrorBoundary",
        ChartLegend: "ChartLegend",
        ChartPlaceholder: "ChartPlaceholder",
        LEGEND_HEIGHT: 24,
        LegendItem: "LegendItem",
      },
      "@/common/d3/use-entrance-progress": {
        useEntranceProgress: () => ({ value: 1 }),
      },
      "../selectors/sankey-data": {
        transformToSankeyData: () => ({
          nodes: [
            {
              id: "income:salary",
              label: "Salary",
              role: "income",
              value: 5000,
            },
            { id: "hub", label: "Cash flow", role: "hub", value: 5000 },
          ],
          links: [{ source: "income:salary", target: "hub", value: 5000 }],
        }),
        fitSankeyLabel: (text: string) => text,
        sankeyLabelLines: (text: string) => [text],
        sankeyColorForRole: () => "#000000",
        sankeyLegendRoles: () => ["source"],
        cashFlowChartSummary: () => "Cash flow summary",
        unlabeledNodeNotes: () => unlabeledNotes,
      },
    },
    "exports.CashFlowSankeyPlot = CashFlowSankeyPlot;",
  );

  afterEach(() => {
    unlabeledNotes = ["Food $356.00", "Transport $120.00"];
  });

  const renderPlot = (): Node =>
    render(CashFlowSankeyPlot, {
      income: [],
      expenses: [],
      currency: "USD",
    });

  it("remounts the unlabeled-nodes footnote on live fontScale changes while keeping Svg and ChartLegend mounted", () => {
    const before = renderPlot();
    fontScale = 2.143;
    const enlarged = renderPlot();
    fontScale = 1;
    const restored = renderPlot();

    const footnote = (tree: Node) =>
      findAll(
        tree,
        (node) =>
          node.type === "Text" &&
          node.props.testID === "sankey-unlabeled-nodes",
      )[0];

    expect(textOf(footnote(before))).toBe("Food $356.00 · Transport $120.00");
    expect(textOf(footnote(enlarged))).toBe("Food $356.00 · Transport $120.00");
    expect(typeof footnote(before).props.key).toBe("string");
    expect(footnote(enlarged).props.key).not.toEqual(
      footnote(before).props.key,
    );
    expect(footnote(restored).props.key).toEqual(footnote(before).props.key);

    for (const type of ["Svg", "ChartLegend"]) {
      for (const node of findAll(enlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
  });

  it("keeps the unlabeled-nodes footnote mounted when only its copy changes", () => {
    const first = renderPlot();
    unlabeledNotes = ["Health $95.00"];
    const second = renderPlot();
    const keyOf = (tree: Node) =>
      findAll(tree, (node) => node.props.testID === "sankey-unlabeled-nodes")[0]
        .props.key;
    expect(keyOf(second)).toEqual(keyOf(first));
  });
});

describe("CategoryBreakdown live font-scale remeasurement", () => {
  const { CategoryBreakdown } = load(
    "screens/reports-screen/components/category-breakdown.tsx",
    {
      "react-native": reactNative,
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@/common/accessibility": {
        disclosureAccessibility: (expanded: boolean) => ({
          accessibilityState: { expanded },
        }),
      },
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/theme": {
        fontSizes: { xs: 11, sm: 12, md: 14, display: 24 },
        fontWeights: { medium: "500" },
        gutter: 16,
        prefersStackedLayout: dynamicType.prefersStackedLayout,
        rowMinHeight: 44,
        rowPaddingVertical: 8,
        sectionHeaderPaddingVertical: 8,
        space: { xs: 4, sm: 8, md: 12 },
        useTheme: () => ({
          colorTheme: {
            error: "#c0392b",
            success: "#2e7d32",
            black20: "#dddddd",
            black80: "#333333",
            text01: "#111111",
          },
        }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string, params?: Record<string, unknown>) =>
            key === "accountOwnPostings" ? `${params?.name} (own)` : key,
        }),
      },
      "@/common/number-utils": {
        formatPercentWhole: (n: number) => `${n}%`,
        formatSignedMoneyWithCurrency: (value: number, currency: string) =>
          `${value} ${currency}`,
      },
      "@/components/amount-text": { AmountText: "AmountText" },
      "@/components/dashboard-card": { DashboardCard: "DashboardCard" },
      "@/components/loading-tile": { LoadingTile: "LoadingTile" },
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        directionalIcon: (name: string) => name,
      },
      "../selectors/select-breakdown-rows": selectBreakdownRows,
    },
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  const sampleItems = [
    {
      account: "Expenses:Housing",
      name: "Housing",
      value: 3600,
      children: [
        {
          account: "Expenses:Housing:Rent",
          name: "Rent",
          value: 3600,
          children: [],
        },
      ],
    },
    {
      account: "Expenses:Food",
      name: "Food",
      value: 356,
      children: [],
    },
    {
      account: "Expenses:Transport",
      name: "Transport",
      value: 120,
      children: [],
    },
    {
      account: "Expenses:Refund",
      name: "Refund",
      value: -20,
      children: [],
    },
  ];

  const populatedProps = {
    label: "Expenses",
    total: 4056,
    items: sampleItems,
    currency: "USD",
    tone: (theme: { error: string }) => theme.error,
    note: "Not in total: 12.00 EUR (Dividends)",
    emptyMessage: "No expenses in this period",
    shareOf: "spending" as const,
  };

  it("remounts label, note, pctLabel, top/child names across scale changes on both sides of the stacked threshold and preserves expand state", () => {
    const initial = render(CategoryBreakdown, populatedProps);
    const housingToggle = findAll(
      initial,
      (node) => node.props.testID === "category-row-Expenses:Housing",
    )[0];
    housingToggle.props.onPress();

    // Scale change staying on the non-stacked side (< 1.5).
    const normal1 = render(CategoryBreakdown, populatedProps);
    fontScale = 1.235;
    const normalLarger = render(CategoryBreakdown, populatedProps);

    // Cross into stacked AX2 (>= 1.5), then change again within stacked side.
    fontScale = 1.7;
    const stacked1 = render(CategoryBreakdown, populatedProps);
    fontScale = 2.143;
    const stackedAx2 = render(CategoryBreakdown, populatedProps);
    fontScale = 1;
    const restored = render(CategoryBreakdown, populatedProps);

    const textsNormal1 = findAll(normal1, ofType("Text"));
    const textsNormalLarger = findAll(normalLarger, ofType("Text"));
    const textsStacked1 = findAll(stacked1, ofType("Text"));
    const textsStackedAx2 = findAll(stackedAx2, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    // Label, note, top rows (name + pct), and expanded child row (Rent) all render.
    const expectedTexts = [
      "Expenses",
      "Not in total: 12.00 EUR (Dividends)",
      "Housing",
      "88%",
      "Rent",
      "Food",
      "9%",
      "Transport",
      "3%",
      "Refund",
      "",
    ];
    expect(textsNormal1.map(textOf)).toEqual(expectedTexts);
    expect(textsNormalLarger.map(textOf)).toEqual(expectedTexts);
    expect(textsStacked1.map(textOf)).toEqual(expectedTexts);
    expect(textsStackedAx2.map(textOf)).toEqual(expectedTexts);
    expect(textsRestored.map(textOf)).toEqual(expectedTexts);

    // Every Text carries a fontScale key that changes on same-side and cross-threshold
    // transitions and restores on the way back to 1x.
    textsNormal1.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsNormalLarger[index].props.key).not.toEqual(node.props.key);
      expect(textsStacked1[index].props.key).not.toEqual(node.props.key);
      expect(textsStackedAx2[index].props.key).not.toEqual(
        textsStacked1[index].props.key,
      );
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Sibling header texts (label + note) have distinct keys.
    expect(textsStackedAx2[0].props.key).not.toEqual(
      textsStackedAx2[1].props.key,
    );

    // pctLabel pins flexShrink: 0 and minWidth: 34 so enlarged percentages
    // are never squeezed beside the flex: 1 proportion bar.
    const pctNode = textsStackedAx2[3];
    expect(textOf(pctNode)).toBe("88%");
    expect(flatStyle(pctNode.props.style).flexShrink).toBe(0);
    expect(flatStyle(pctNode.props.style).minWidth).toBe(34);

    // Card root View, expandable TouchableOpacity, and proportion bars stay unkeyed.
    expect(stackedAx2.props.key).toBe(undefined);
    for (const button of findAll(stackedAx2, ofType("TouchableOpacity"))) {
      expect(button.props.key).toBe(undefined);
    }
    for (const view of findAll(stackedAx2, ofType("View"))) {
      expect(view.props.key).toBe(undefined);
    }
  });

  it("remounts empty copy and multi-currency empty note on live fontScale changes", () => {
    const emptyProps = {
      ...populatedProps,
      total: 0,
      items: [],
      note: null,
    };
    const before = render(CategoryBreakdown, emptyProps);
    fontScale = 2.143;
    const enlarged = render(CategoryBreakdown, emptyProps);
    fontScale = 1;
    const restored = render(CategoryBreakdown, emptyProps);

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "Expenses",
      "No expenses in this period",
    ]);
    expect(textsEnlarged.map(textOf)).toEqual(textsBefore.map(textOf));
    textsBefore.forEach((node, index) => {
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Empty section with a non-operating-currency note shows label + note, not emptyMessage.
    const noteOnlyProps = {
      ...emptyProps,
      label: "Income",
      note: "Not in total: 12.00 EUR (Dividends)",
      emptyMessage: "No income in this period",
    };
    const noteBefore = render(CategoryBreakdown, noteOnlyProps);
    fontScale = 2.143;
    const noteEnlarged = render(CategoryBreakdown, noteOnlyProps);
    const noteTextsBefore = findAll(noteBefore, ofType("Text"));
    const noteTextsEnlarged = findAll(noteEnlarged, ofType("Text"));
    expect(noteTextsBefore.map(textOf)).toEqual([
      "Income",
      "Not in total: 12.00 EUR (Dividends)",
    ]);
    noteTextsBefore.forEach((node, index) => {
      expect(noteTextsEnlarged[index].props.key).not.toEqual(node.props.key);
    });
  });

  // w23-routine/383: a folded single-child chain is one token, so at AX2 the
  // stacked name broke inside a word ("Entertainment:Streami" / "ng",
  // "Maintenance:Applian" / "ces"). Stacked names wrap at their colons, as on
  // the Accounts tree; the default-size line, the spoken names and the expand
  // tap are unchanged.
  it("wraps stacked names at their colons and keeps the real name for VoiceOver and the expand tap", () => {
    const chainProps = {
      ...populatedProps,
      total: 135.49,
      note: null,
      items: [
        {
          account: "Expenses:Household:Repairs",
          name: "Household:Repairs",
          value: 120,
          children: [
            {
              account: "Expenses:Household:Repairs:Maintenance:Appliances",
              name: "Maintenance:Appliances",
              value: 80,
              children: [],
            },
            {
              account: "Expenses:Household:Repairs:Insurance",
              name: "Insurance",
              value: 40,
              children: [
                {
                  account: "Expenses:Household:Repairs:Insurance:Home",
                  name: "Home",
                  value: 40,
                  children: [],
                },
              ],
            },
          ],
        },
        {
          account: "Expenses:Entertainment:Streaming",
          name: "Entertainment:Streaming",
          value: 15.49,
          children: [],
        },
      ],
    };
    const nameTexts = (tree: Node, prefix: string) =>
      findAll(tree, ofType("Text")).filter((node) =>
        String(node.props.key).startsWith(prefix),
      );
    const rowById = (tree: Node, testID: string) =>
      findAll(tree, (node) => node.props.testID === testID)[0];

    // Expand the folded parent at the default size: the tap is the drill-down.
    const atLarge = render(CategoryBreakdown, chainProps);
    rowById(atLarge, "category-row-Expenses:Household:Repairs").props.onPress();
    const expandedLarge = render(CategoryBreakdown, chainProps);
    expect(nameTexts(expandedLarge, "top-name-").map(textOf)).toEqual([
      "Household:Repairs",
      "Entertainment:Streaming",
    ]);
    expect(nameTexts(expandedLarge, "child-name-").map(textOf)).toEqual([
      "Maintenance:Appliances",
      "Insurance",
    ]);
    for (const node of nameTexts(expandedLarge, "top-name-")) {
      expect(node.props.numberOfLines).toBe(1);
    }

    fontScale = 2.143;
    const atAx2 = render(CategoryBreakdown, chainProps);
    const stackedTop = nameTexts(atAx2, "stacked-name-");
    const stackedChild = nameTexts(atAx2, "stacked-child-name-");
    expect(stackedTop.map(textOf)).toEqual([
      ["Household:", "Repairs"].join("​"),
      ["Entertainment:", "Streaming"].join("​"),
    ]);
    expect(stackedChild.map(textOf)).toEqual([
      ["Maintenance:", "Appliances"].join("​"),
      "Insurance",
    ]);
    // No line limit at stacked sizes (w3-routine/183).
    for (const node of [...stackedTop, ...stackedChild]) {
      expect(node.props.numberOfLines).toBe(undefined);
    }

    // VoiceOver reads the real names, with no zero-width characters, and the
    // expanded state survived the size change.
    const parent = rowById(atAx2, "category-row-Expenses:Household:Repairs");
    expect(parent.props.accessibilityLabel).toBe("Household:Repairs");
    expect(parent.props.accessibilityState).toEqual({ expanded: true });
    // Rows that do not expand are no element of their own: their name Text
    // is, and it reads the name without the breaks (w23-routine/414).
    const streaming = rowById(
      atAx2,
      "category-row-Expenses:Entertainment:Streaming",
    );
    expect(streaming.type).toBe("View");
    expect(
      nameTexts(streaming, "stacked-name-").map(
        (node) => node.props.accessibilityLabel,
      ),
    ).toEqual(["Entertainment:Streaming"]);
    const appliances = rowById(
      atAx2,
      "category-row-Expenses:Household:Repairs:Maintenance:Appliances",
    );
    expect(
      nameTexts(appliances, "stacked-child-name-").map(
        (node) => node.props.accessibilityLabel,
      ),
    ).toEqual(["Maintenance:Appliances"]);
    expect(brokenLabels(atAx2)).toEqual([]);

    // A child's own expand tap still opens its sub-accounts at AX2.
    rowById(
      atAx2,
      "category-row-Expenses:Household:Repairs:Insurance",
    ).props.onPress();
    const childExpanded = render(CategoryBreakdown, chainProps);
    expect(nameTexts(childExpanded, "stacked-child-name-").map(textOf)).toEqual(
      [["Maintenance:", "Appliances"].join("​"), "Insurance", "Home"],
    );

    // And the parent's tap collapses it again.
    rowById(
      childExpanded,
      "category-row-Expenses:Household:Repairs",
    ).props.onPress();
    const collapsed = render(CategoryBreakdown, chainProps);
    expect(nameTexts(collapsed, "stacked-child-name-")).toEqual([]);
  });
});

describe("AccountTransactionsCard live font-scale remeasurement", () => {
  const { AccountTransactionsCard } = load(
    "screens/reports-screen/components/account-transactions-card.tsx",
    {
      "react-native": reactNative,
      "expo-router": { useRouter: () => ({ push: () => {} }) },
      "@/common/theme": { fontSizes: { md: 14 } },
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string) =>
            key === "recentTransactionsEmpty"
              ? "No transactions yet"
              : key === "recentTransactionsEmptyRange"
                ? "No transactions in this period"
                : key,
        }),
      },
      "@/common/hooks/use-today": { useToday: () => "2026-12-07" },
      "@/common/guest/guest-context": { useGuest: () => false },
      "@/components/loading-tile": { LoadingTile: "LoadingTile" },
      "@/components/crossfade": { FadeInView: "FadeInView" },
      "@/components": { DashboardCard: "DashboardCard" },
      "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
      "@/common/apollo/card-load-state": {
        selectCardLoadState: () => "ready",
      },
      "@/generated-graphql/graphql": {
        useGetLedgerJournalQuery: () => ({
          data: { getLedgerJournal: { data: [] } },
          loading: false,
          error: undefined,
          refetch: async () => undefined,
        }),
      },
      "@/screens/transactions-screen/utils/merge-journal-page": {
        journalRowKeys: () => new Map(),
      },
      "@/screens/transactions-screen/entry-row": { EntryRow: "EntryRow" },
      "@/screens/transactions-screen/types": {
        DirectiveType: { TRANSACTION: "TRANSACTION" },
        isJournalTransaction: () => true,
      },
      "@/screens/transaction-detail-screen/open-transaction-detail": {
        openTransactionDetail: () => {},
      },
      "../selectors/select-account-transactions": {
        accountTransactionsWindow: () => undefined,
        hasAnyAccountTransaction: () => false,
        resolveListAnchor: () => null,
        shouldProbeForAny: () => false,
        accountPrefixFilter: () => "Income|Expenses",
        selectAccountTransactions: () => [],
      },
    },
  );

  it("remounts the empty copy on live fontScale changes while keeping DashboardCard and FadeInView mounted", () => {
    const props = {
      ledgerId: "ledger-1",
      accountPrefix: ["Income", "Expenses"],
      titleKey: "recentTransactions",
      emptyKey: "recentTransactionsEmpty",
      timeRange: "6M" as const,
      anchorMonth: null,
      statementLoading: false,
      refreshing: false,
    };
    const before = render(AccountTransactionsCard, props);
    fontScale = 2.143;
    const enlarged = render(AccountTransactionsCard, props);
    fontScale = 1;
    const restored = render(AccountTransactionsCard, props);

    const textBefore = findAll(before, ofType("Text"))[0];
    const textEnlarged = findAll(enlarged, ofType("Text"))[0];
    const textRestored = findAll(restored, ofType("Text"))[0];

    expect(textOf(textBefore)).toBe("No transactions yet");
    expect(textOf(textEnlarged)).toBe("No transactions yet");
    expect(typeof textBefore.props.key).toBe("string");
    expect(textEnlarged.props.key).not.toEqual(textBefore.props.key);
    expect(textRestored.props.key).toEqual(textBefore.props.key);

    for (const type of ["DashboardCard", "FadeInView"]) {
      for (const node of findAll(enlarged, ofType(type))) {
        expect(node.props.key).toBe(undefined);
      }
    }
  });
});

describe("ReceiptCaptureScreen PreviewView live font-scale remeasurement", () => {
  const { PreviewView } = load(
    "screens/receipt-capture-screen/preview-view.tsx",
    {
      "react-native": {
        ...reactNative,
        AccessibilityInfo: { announceForAccessibility: () => {} },
        ActivityIndicator: "ActivityIndicator",
        Image: "Image",
        Pressable: "Pressable",
      },
      "react-native-safe-area-context": {
        useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
      },
      "@/common/theme": {
        fontSizes: { md: 14, lg: 16 },
        fontWeights: { medium: "500" },
        prefersStackedLayout: dynamicType.prefersStackedLayout,
        relaxLineHeights: dynamicType.relaxLineHeights,
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string, params?: Record<string, unknown>) => {
            const copy: Record<string, string> = {
              receiptRetake: "Retake",
              receiptUpload: "Upload",
              receiptUploading: "Uploading photo…",
              receiptUploadingProgress: `Uploading photo… ${params?.percent}%`,
              receiptParsing: "Reading receipt…",
              receiptCancel: "Cancel",
              receiptTryAgain: "Try again",
              receiptRevealSpoken: `Receipt read: ${params?.summary}`,
            };
            return copy[key] ?? key;
          },
        }),
      },
      "./chrome": {
        CHROME: {
          background: "#000",
          icon: "#fff",
          scrim: "rgba(0,0,0,0.78)",
          pillFill: "#262626",
          pillFillPressed: "#464646",
          pillText: "#fff",
        },
      },
      "./reveal-view": { RevealView: "RevealView" },
    },
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  const baseProps = {
    shot: {
      uri: "file:///shot.jpg",
      mimeType: "image/jpeg",
      filename: "r.jpg",
    },
    onRetake: () => {},
    onUpload: () => {},
    onRetry: () => {},
    onCancel: () => {},
    onCancelBusy: () => {},
  };

  it("remounts Retake and Upload pills across large -> AX2 -> large, wraps actions cleanly, and keeps Image and Pressables mounted", () => {
    const props = { ...baseProps, status: "preview" as const };
    const before = render(PreviewView, props);
    fontScale = 2.143;
    const enlarged = render(PreviewView, props);
    fontScale = 1;
    const restored = render(PreviewView, props);

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual(["Retake", "Upload"]);
    expect(textsEnlarged.map(textOf)).toEqual(["Retake", "Upload"]);
    expect(textsRestored.map(textOf)).toEqual(["Retake", "Upload"]);
    expect(textsEnlarged[0].props.key).not.toEqual(textsEnlarged[1].props.key);
    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    const actionsRow = (tree: Node) =>
      findAll(
        tree,
        (node) =>
          node.type === "View" &&
          flatStyle(node.props.style).flexWrap === "wrap",
      )[0];
    expect(flatStyle(actionsRow(before).props.style).justifyContent).toBe(
      "space-between",
    );
    expect(flatStyle(actionsRow(before).props.style).gap).toBe(12);
    expect(flatStyle(actionsRow(enlarged).props.style).justifyContent).toBe(
      "center",
    );
    expect(flatStyle(actionsRow(restored).props.style).justifyContent).toBe(
      "space-between",
    );

    // Captured image and pill buttons stay mounted across scale changes.
    const images = findAll(enlarged, ofType("Image"));
    const pressables = findAll(enlarged, ofType("Pressable"));
    expect(images.length).toBe(1);
    expect(pressables.length).toBe(2);
    for (const node of [...images, ...pressables]) {
      expect(node.props.key).toBe(undefined);
    }
  });

  it("remounts busy scrim and error overlay texts and relaxes errorText lineHeight at AX2", () => {
    const busyProps = {
      ...baseProps,
      status: "uploading" as const,
      uploadPercent: 42,
    };
    const busyBefore = render(PreviewView, busyProps);
    fontScale = 2.143;
    const busyEnlarged = render(PreviewView, busyProps);
    fontScale = 1;
    const busyRestored = render(PreviewView, busyProps);

    const busyTextsBefore = findAll(busyBefore, ofType("Text"));
    const busyTextsEnlarged = findAll(busyEnlarged, ofType("Text"));
    const busyTextsRestored = findAll(busyRestored, ofType("Text"));
    expect(busyTextsBefore.map(textOf)).toEqual([
      "Uploading photo… 42%",
      "Cancel",
    ]);
    expect(busyTextsEnlarged[0].props.key).not.toEqual(
      busyTextsEnlarged[1].props.key,
    );
    busyTextsBefore.forEach((node, index) => {
      expect(busyTextsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(busyTextsRestored[index].props.key).toEqual(node.props.key);
    });
    expect(
      findAll(busyEnlarged, ofType("ActivityIndicator"))[0].props.key,
    ).toBe(undefined);

    unmount();
    const errorProps = {
      ...baseProps,
      status: "error" as const,
      errorMessage: "Upload failed. Please try again.",
    };
    const errBefore = render(PreviewView, errorProps);
    fontScale = 2.143;
    const errEnlarged = render(PreviewView, errorProps);
    fontScale = 1;
    const errRestored = render(PreviewView, errorProps);

    const errTextsBefore = findAll(errBefore, ofType("Text"));
    const errTextsEnlarged = findAll(errEnlarged, ofType("Text"));
    const errTextsRestored = findAll(errRestored, ofType("Text"));
    expect(errTextsBefore.map(textOf)).toEqual([
      "Upload failed. Please try again.",
      "Cancel",
      "Try again",
      "Retake",
    ]);
    expect(new Set(errTextsEnlarged.map((n) => n.props.key)).size).toBe(4);
    errTextsBefore.forEach((node, index) => {
      expect(errTextsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(errTextsRestored[index].props.key).toEqual(node.props.key);
    });
    expect(flatStyle(errTextsBefore[0].props.style).lineHeight).toBe(22);
    expect(flatStyle(errTextsEnlarged[0].props.style).lineHeight).toBe(
      undefined,
    );
    expect(flatStyle(errTextsRestored[0].props.style).lineHeight).toBe(22);
  });
});

describe("ReceiptCaptureScreen CameraView live font-scale remeasurement", () => {
  let permissionState = { granted: false, canAskAgain: false };
  const { CameraView } = load(
    "screens/receipt-capture-screen/camera-view.tsx",
    {
      "react-native": {
        ...reactNative,
        AccessibilityInfo: { announceForAccessibility: () => {} },
        AppState: {
          addEventListener: () => ({ remove: () => {} }),
        },
        Linking: { openSettings: () => {} },
        Pressable: "Pressable",
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "expo-camera": {
        CameraView: "ExpoCameraView",
        useCameraPermissions: () => [
          permissionState,
          async () => permissionState,
          async () => permissionState,
        ],
      },
      "react-native-safe-area-context": {
        useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
      },
      "@/common/theme": {
        fontSizes: { md: 14 },
        fontWeights: { medium: "500" },
        relaxLineHeights: dynamicType.relaxLineHeights,
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string) => {
            const copy: Record<string, string> = {
              receiptCameraPermission:
                "Camera access is needed to scan receipts.",
              receiptChooseLibrary: "Choose from Library",
              receiptCancel: "Cancel",
              receiptAllowCamera: "Allow Camera",
              receiptOpenSettings: "Open Settings",
              receiptCameraNotReady:
                "Camera isn't ready. Try again or choose from photos.",
              receiptFlash: "Flash",
              receiptFlashOn: "On",
              receiptFlashOff: "Off",
              receiptTakePhoto: "Take photo",
            };
            return copy[key] ?? key;
          },
        }),
      },
      "@/common/haptics": { haptics: { error: () => {} } },
      "./chrome": {
        CHROME: {
          background: "#000",
          buttonFill: "rgba(0,0,0,0.55)",
          icon: "#fff",
          pillFill: "#262626",
          pillFillPressed: "#464646",
          pillText: "#fff",
          shutterFill: "#fff",
          shutterRing: "rgba(255,255,255,0.55)",
        },
        CONTROL_SIZE: 48,
        SHUTTER_SIZE: 74,
      },
      "./receipt-utils": {
        cameraPromptPending: () => false,
      },
    },
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  const cameraProps = {
    onCapture: () => {},
    onPickFromLibrary: () => {},
    onClose: () => {},
  };

  it("remounts denied-permission copy and actions, wraps deniedActions, and relaxes deniedText lineHeight at AX2", () => {
    permissionState = { granted: false, canAskAgain: false };
    const before = render(CameraView, cameraProps);
    fontScale = 2.143;
    const enlarged = render(CameraView, cameraProps);
    fontScale = 1;
    const restored = render(CameraView, cameraProps);

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "Camera access is needed to scan receipts.",
      "Choose from Library",
      "Cancel",
      "Open Settings",
    ]);
    expect(new Set(textsEnlarged.map((n) => n.props.key)).size).toBe(4);
    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    expect(flatStyle(textsBefore[0].props.style).lineHeight).toBe(22);
    expect(flatStyle(textsEnlarged[0].props.style).lineHeight).toBe(undefined);
    expect(flatStyle(textsRestored[0].props.style).lineHeight).toBe(22);

    const deniedActions = findAll(
      enlarged,
      (node) =>
        node.type === "View" && flatStyle(node.props.style).flexWrap === "wrap",
    )[0];
    expect(Boolean(deniedActions)).toBe(true);
    expect(flatStyle(deniedActions.props.style).justifyContent).toBe("center");
    for (const button of findAll(enlarged, ofType("Pressable"))) {
      expect(button.props.key).toBe(undefined);
    }
  });

  it("remounts the camera-not-ready notice and relaxes noticeText lineHeight while keeping ExpoCameraView and flash state intact", () => {
    permissionState = { granted: true, canAskAgain: true };
    const initial = render(CameraView, cameraProps);
    // Toggle flash on and trigger onMountError so the notice mounts.
    const flashBtn = findAll(
      initial,
      (node) => node.props.testID === "receipt-toggle-flash",
    )[0];
    flashBtn.props.onPress();
    const cameraNode = findAll(initial, ofType("ExpoCameraView"))[0];
    cameraNode.props.onMountError();

    const before = render(CameraView, cameraProps);
    fontScale = 2.143;
    const enlarged = render(CameraView, cameraProps);
    fontScale = 1;
    const restored = render(CameraView, cameraProps);

    const noticeBefore = findAll(
      before,
      (node) => node.props.testID === "receipt-camera-notice",
    )[0];
    const noticeEnlarged = findAll(
      enlarged,
      (node) => node.props.testID === "receipt-camera-notice",
    )[0];
    const noticeRestored = findAll(
      restored,
      (node) => node.props.testID === "receipt-camera-notice",
    )[0];

    expect(textOf(noticeBefore)).toBe(
      "Camera isn't ready. Try again or choose from photos.",
    );
    expect(noticeEnlarged.props.key).not.toEqual(noticeBefore.props.key);
    expect(noticeRestored.props.key).toEqual(noticeBefore.props.key);
    expect(flatStyle(noticeBefore.props.style).lineHeight).toBe(22);
    expect(flatStyle(noticeEnlarged.props.style).lineHeight).toBe(undefined);
    expect(flatStyle(noticeRestored.props.style).lineHeight).toBe(22);

    // ExpoCameraView stays unkeyed and retains flash="on".
    const camEnlarged = findAll(enlarged, ofType("ExpoCameraView"))[0];
    expect(camEnlarged.props.key).toBe(undefined);
    expect(camEnlarged.props.flash).toBe("on");
  });
});

describe("ReceiptCaptureScreen RevealView live font-scale remeasurement", () => {
  const { RevealView } = load(
    "screens/receipt-capture-screen/reveal-view.tsx",
    {
      "react-native": reactNative,
      "react-native-reanimated": {
        __esModule: true,
        default: { View: "Animated.View" },
        FadeIn: { duration: () => "FadeIn" },
        FadeInDown: { duration: () => "FadeInDown" },
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@/common/theme": {
        amountMaxFontSizeMultiplier: 1.4,
        durations: { fast: 120, base: 180, slow: 260 },
        fontSizes: { sm: 13, md: 14, xxl: 24, hero: 56 },
        fontWeights: { medium: "500" },
        relaxLineHeights: dynamicType.relaxLineHeights,
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string) =>
            key === "receiptRevealTitle"
              ? "Receipt read"
              : key === "receiptRevealHint"
                ? "Review before saving"
                : key,
        }),
      },
      "@/common/rtl": { letterSpacing: (n: number) => n },
      "./chrome": {
        CHROME: {
          icon: "#fff",
          scrim: "rgba(0,0,0,0.78)",
        },
      },
    },
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  it("remounts all five RevealView texts, relaxes hint lineHeight, caps amount, and keeps Animated.View wrappers unkeyed", () => {
    const props = { payee: "Blue Bottle", amount: "$6.50", date: "2026-12-07" };
    const before = render(RevealView, props);
    fontScale = 2.143;
    const enlarged = render(RevealView, props);
    fontScale = 1;
    const restored = render(RevealView, props);

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "Receipt read",
      "Blue Bottle",
      "$6.50",
      "2026-12-07",
      "Review before saving",
    ]);
    expect(new Set(textsEnlarged.map((n) => n.props.key)).size).toBe(5);
    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Hero amount caps at 1.4x; hint drops fixed lineHeight: 18 above 1x.
    expect(textsEnlarged[2].props.maxFontSizeMultiplier).toBe(1.4);
    expect(flatStyle(textsBefore[4].props.style).lineHeight).toBe(18);
    expect(flatStyle(textsEnlarged[4].props.style).lineHeight).toBe(undefined);
    expect(flatStyle(textsRestored[4].props.style).lineHeight).toBe(18);

    // Animated.View containers stay unkeyed so entering animations never replay.
    const animatedViews = findAll(enlarged, ofType("Animated.View"));
    expect(animatedViews.length).toBe(4);
    for (const view of animatedViews) {
      expect(view.props.key).toBe(undefined);
    }
  });
});

describe("LoadMoreFailed live font-scale remeasurement", () => {
  const { LoadMoreFailed } = load("components/load-more-failed/index.tsx", {
    "react-native": {
      ...reactNative,
      Pressable: "Pressable",
    },
    "@/common/hooks/use-theme-style": themeHooks,
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string) =>
          key === "loadMoreFailed"
            ? "Couldn't load more entries."
            : key === "discoveryRetry"
              ? "Retry"
              : key,
      }),
    },
    "@/common/theme": {
      fontSizes: { md: 14 },
    },
  });

  it("remounts message and retry texts with distinct fontScale keys while keeping View and Pressable mounted", () => {
    let retries = 0;
    const props = { onRetry: () => retries++ };

    const before = render(LoadMoreFailed, props);
    fontScale = 2.143;
    const enlarged = render(LoadMoreFailed, props);
    fontScale = 1;
    const restored = render(LoadMoreFailed, props);

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "Couldn't load more entries.",
      "Retry",
    ]);
    expect(textsEnlarged.map(textOf)).toEqual(textsBefore.map(textOf));
    expect(textsRestored.map(textOf)).toEqual(textsBefore.map(textOf));
    expect(textsEnlarged[0].props.key).not.toEqual(textsEnlarged[1].props.key);
    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Outer container and Retry Pressable stay unkeyed and interactive.
    expect(enlarged.props.key).toBe(undefined);
    const pressable = findAll(enlarged, ofType("Pressable"))[0];
    expect(pressable.props.key).toBe(undefined);
    pressable.props.onPress();
    expect(retries).toBe(1);
  });
});

// The page that stands in for a form (w23-routine/529).
describe("LedgerWriteGuard live font-scale remeasurement", () => {
  let access: { canWrite: boolean; loading: boolean; error?: string };
  let status: string;
  const { useRetryBusy } = load(
    "common/hooks/use-retry-busy.ts",
    { "react-native": reactNative },
    "var setTimeout = () => 0;",
  );
  const { LedgerWriteGuard } = load("components/ledger-write-guard.tsx", {
    "react-native": {
      ...reactNative,
      ActivityIndicator: "ActivityIndicator",
      Pressable: "Pressable",
    },
    "expo-router": {
      Stack: { Screen: "Stack.Screen" },
      useRouter: () => ({ canGoBack: () => true }),
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@/common/graphql-error-codes": {
      isLedgerGone: (error?: string) => error === "gone",
    },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({
        ...access,
        refetch: () => new Promise(() => undefined),
      }),
    },
    "@/common/hooks/use-retry-busy": { useRetryBusy },
    "@/common/hooks/use-route-params": { useRouteParams: () => ({}) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/opening-ledger": { useAwaitsLedger: () => false },
    "@/common/route-ledger": { bindRouteLedger: () => ({ status }) },
    "@/common/theme": { useTheme: () => ({ colorTheme: {} }) },
  });
  const form: Node = { type: "Form", props: {}, children: [] };
  const guard = (scale: number): Node => {
    fontScale = scale;
    return render(LedgerWriteGuard, { children: form });
  };
  beforeEach(() => {
    access = { canWrite: false, loading: false };
    status = "match";
  });

  for (const [state, error, lines] of [
    ["another ledger", undefined, ["formLedgerNotSelected"]],
    ["gone", "gone", ["ledgerGoneTitle", "ledgerGoneMessage"]],
    ["failed", "offline", ["discoveryLoadError", "discoveryRetry"]],
    ["read-only", undefined, ["ledgerReadOnly"]],
  ] as const) {
    it(`remounts every line and both links, and nothing else (${state})`, () => {
      access.error = error;
      if (state === "another ledger") status = "mismatch";
      const [before, enlarged, restored] = [1, 2.143, 1].map(guard);
      const keys = (tree: Node) =>
        findAll(tree, ofType("Text")).map((text) => text.props.key);

      expect(findAll(before, ofType("Text")).map(textOf)).toEqual([
        ...lines,
        "discoveryTitle",
        "back",
      ]);
      expect(new Set(keys(before)).size).toBe(lines.length + 2);
      keys(enlarged).forEach((key, i) =>
        expect(key).not.toEqual(keys(before)[i]),
      );
      expect(keys(restored)).toEqual(keys(before));
      expect(
        findAll(
          enlarged,
          (node) => node.type !== "Text" && node.props.key !== undefined,
        ),
      ).toEqual([]);
    });
  }

  it("keeps Try again busy while its check is running", () => {
    access.error = "offline";
    const spinners = (tree: Node) =>
      findAll(tree, ofType("ActivityIndicator")).length;
    const before = guard(1);
    expect(spinners(before)).toBe(0);
    findAll(
      before,
      (node) => node.props.testID === "ledger-write-guard-retry",
    )[0].props.onPress();
    expect(spinners(guard(1))).toBe(1);
    expect(spinners(guard(2.143))).toBe(1);
  });

  it("hands on the form it lets through as it is, so its fields stay mounted", () => {
    access.canWrite = true;
    for (const scale of [1, 2.143, 1]) expect(guard(scale) === form).toBe(true);
  });
});

describe("TransactionsScreen footer and load-error live font-scale remeasurement", () => {
  type JournalState = {
    data?: { getLedgerJournal: { data: any[]; total: number } };
    loading: boolean;
    error?: Error;
    networkStatus: number;
  };
  let queryState: JournalState = {
    data: { getLedgerJournal: { data: [], total: 0 } },
    loading: false,
    networkStatus: 7,
  };
  const { TransactionList } = load(
    "screens/transactions-screen/transactions-screen.tsx",
    {
      "react-native": {
        ...reactNative,
        ActivityIndicator: "ActivityIndicator",
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "expo-router": { useRouter: () => ({}), useScrollToTop() {} },
      "@apollo/client": {
        NetworkStatus: { fetchMore: 3 },
        useApolloClient: () => ({ refetchQueries: async () => undefined }),
        useReactiveVar: (read: any) =>
          typeof read === "function" ? read() : read,
      },
      "@/generated-graphql/graphql": {
        useGetLedgerJournalQuery: () => ({
          ...queryState,
          refetch: async () => undefined,
          fetchMore: async () => undefined,
        }),
      },
      "@/common/loaded-depth": {
        useLoadedDepth: ({ rows }: { rows: unknown[] }) => ({
          rows,
          forget: () => {},
        }),
        usePageGate: () => ({
          start: () => ({ fits: () => true, end: () => {} }),
        }),
      },
      "@/common/guest/guest-context": { useGuest: () => null },
      "@/common/format-util": { parseFormatDate: (d: string) => new Date(d) },
      "@/common/hooks/use-today": { useToday: () => "2026-12-07" },
      "@/common/hooks/use-ledger-access": {
        useLedgerAccess: () => ({ canWrite: true }),
      },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => ({}),
      },
      "@/common/theme": {
        fontSizes: { md: 14, lg: 16 },
        fontWeights: { medium: "500" },
        relaxLineHeights: dynamicType.relaxLineHeights,
        useTheme: () => ({ colorTheme: {} }),
      },
      "@/common/content-column": { contentColumn: {} },
      "@/common/hooks": {
        ...themeHooks,
        useDebouncedValue: <T>(value: T) => value,
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string) => {
            const copy: Record<string, string> = {
              transactions: "Transactions",
              quickAdd: "Quick add",
              transactionsLoadError: "Failed to load transactions",
              loadingMore: "Loading more…",
              noMoreEntries: "No more entries",
            };
            return copy[key] ?? key;
          },
          locale: "en",
        }),
      },
      "@/components/ledger-guard": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => "qa/mcp-agent-eval",
      },
      "@/components/dashboard-scroll-view": {
        ThemedRefreshControl: "ThemedRefreshControl",
      },
      "@/components": {
        LedgerDrawerHeader: "LedgerDrawerHeader",
        StaleDataBanner: "StaleDataBanner",
      },
      "@/components/load-more-failed": { LoadMoreFailed: "LoadMoreFailed" },
      "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
      "@/common/apollo/stale-data": {
        isShowingStaleDataFromQueries: () => false,
      },
      "./transactions-header": { TransactionsHeader: "TransactionsHeader" },
      "./entry-row": { EntryRow: "EntryRow" },
      "./date-section-header": { DateSectionHeader: "DateSectionHeader" },
      "./transactions-empty-state": {
        TransactionsEmptyState: "TransactionsEmptyState",
      },
      "./no-results-state": { NoResultsState: "NoResultsState" },
      "./transactions-list-skeleton": {
        TransactionsListSkeleton: "TransactionsListSkeleton",
      },
      "./types": {
        DirectiveType: { TRANSACTION: "Transaction" },
        isJournalTransaction: () => true,
      },
      "./utils/transaction-display-utils": {
        groupToSections: (txs: any[]) =>
          txs.length ? [{ displayDate: "2026-12-07", data: txs }] : [],
      },
      "./filters/scoped-search": {
        searchForLedger: (scoped: { text: string } | null) =>
          scoped?.text ?? "",
        searchFilterForLedger: (scoped: { text: string } | null) =>
          scoped?.text || undefined,
      },
      "./utils/merge-journal-page": {
        journalListKey: () => "list-key",
        journalRowKeys: () => new Map(),
        mergeJournalPage: (prev: any[]) => ({ data: prev, overlapped: false }),
      },
      "./filters/account-filter-refused": accountFilterRefused,
      "./filters/select-filter-query": {
        countActiveFilters: () => 0,
        selectFiltersForLedger: () => ({
          statuses: [],
          range: "all",
          account: "Expenses:Food:Coffee",
        }),
        toFilterQuery: () => ({ account: "^Expenses:Food:Coffee(:|$)" }),
      },
      "./filters/var": {
        transactionFiltersVar: () => ({}),
        transactionSearchResetVar: () => 0,
        transactionSearchVar: () => null,
      },
    },
    "exports.TransactionList = TransactionList;",
  );

  const listOf = (tree: Node) => findAll(tree, ofType("SectionList"))[0];
  const sampleTx = { entry_hash: "tx-1", date: "2026-12-07" };

  it("remounts noMoreEntries and loadingMore footers with distinct keys while preserving SectionList and search state", () => {
    queryState = {
      data: { getLedgerJournal: { data: [sampleTx], total: 1 } },
      loading: false,
      networkStatus: 7,
    };

    const initial = render(TransactionList, {});
    const header = listOf(initial).props.ListHeaderComponent as Node;
    header.props.onSearchChange("coffee");

    const before = render(TransactionList, {});
    fontScale = 2.143;
    const enlarged = render(TransactionList, {});
    fontScale = 1;
    const restored = render(TransactionList, {});

    const noMoreBefore = findAll(
      listOf(before).props.ListFooterComponent,
      ofType("Text"),
    )[0];
    const noMoreEnlarged = findAll(
      listOf(enlarged).props.ListFooterComponent,
      ofType("Text"),
    )[0];
    const noMoreRestored = findAll(
      listOf(restored).props.ListFooterComponent,
      ofType("Text"),
    )[0];

    expect(textOf(noMoreBefore)).toBe("No more entries");
    expect(textOf(noMoreEnlarged)).toBe("No more entries");
    expect(typeof noMoreBefore.props.key).toBe("string");
    expect(noMoreEnlarged.props.key).not.toEqual(noMoreBefore.props.key);
    expect(noMoreRestored.props.key).toEqual(noMoreBefore.props.key);

    // SectionList keeps its key (its ledger's, w23-routine/434), so it stays
    // mounted, and keeps the user's search query across AX2.
    expect(listOf(enlarged).props.key).toBe(listOf(before).props.key);
    expect(
      (listOf(enlarged).props.ListHeaderComponent as Node).props.searchQuery,
    ).toBe("coffee");

    // Loading-more footer uses a distinct fontScale key and keeps its spinner unkeyed.
    queryState = {
      data: { getLedgerJournal: { data: [sampleTx], total: 40 } },
      loading: false,
      networkStatus: 3,
    };
    const loadingBefore = render(TransactionList, {});
    fontScale = 2.143;
    const loadingEnlarged = render(TransactionList, {});
    fontScale = 1;
    const loadingRestored = render(TransactionList, {});

    const loadingTextBefore = findAll(
      listOf(loadingBefore).props.ListFooterComponent,
      ofType("Text"),
    )[0];
    const loadingTextEnlarged = findAll(
      listOf(loadingEnlarged).props.ListFooterComponent,
      ofType("Text"),
    )[0];
    const loadingTextRestored = findAll(
      listOf(loadingRestored).props.ListFooterComponent,
      ofType("Text"),
    )[0];

    expect(textOf(loadingTextBefore)).toBe("Loading more…");
    expect(loadingTextEnlarged.props.key).not.toEqual(
      loadingTextBefore.props.key,
    );
    expect(loadingTextRestored.props.key).toEqual(loadingTextBefore.props.key);
    expect(loadingTextEnlarged.props.key).not.toEqual(noMoreEnlarged.props.key);
    expect(
      findAll(
        listOf(loadingEnlarged).props.ListFooterComponent,
        ofType("ActivityIndicator"),
      )[0].props.key,
    ).toBe(undefined);
  });

  it("leaves the load error's message to CardLoadFailure, which keys it, at every scale", () => {
    queryState = {
      data: undefined,
      loading: false,
      error: new Error("Network failure"),
      networkStatus: 8,
    };

    // The message is the tile's own, keyed there with its Try again
    // (KEYED_TEXTS, w23-routine/354); the screen prints no Text of its own.
    for (const scale of [1, 2.143, 1]) {
      fontScale = scale;
      const empty = listOf(render(TransactionList, {})).props
        .ListEmptyComponent as Node;
      expect(empty.type).toBe("CardLoadFailure");
      expect(findAll(empty, ofType("Text"))).toEqual([]);
      expect(empty.props.message).toBe("Failed to load transactions");
      expect(typeof empty.props.onRetry).toBe("function");
      expect(empty.props.key).toBe(undefined);
    }
  });
});

describe("EntryRow live font-scale remeasurement", () => {
  const { EntryRow } = load("screens/transactions-screen/entry-row/index.tsx", {
    "react-native": reactNative,
    "@/common/hooks": themeHooks,
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        locale: "en",
        t: (key: string) =>
          (
            ({
              multiplePostings: "Multiple postings",
              transaction: "Transaction",
              entryUpcoming: "Upcoming",
              pending: "Pending",
              entryNotBooked: "Not booked",
              entryForecast: "Forecast",
              pad: "Pad",
            }) as Record<string, string>
          )[key] ?? key,
      }),
    },
    "@/common/hooks/use-ledger-root-names": {
      useLedgerRootNames: () => ({
        assets: "Assets",
        liabilities: "Liabilities",
        equity: "Equity",
        income: "Income",
        expenses: "Expenses",
      }),
    },
    "@/common/hooks/use-operating-currency": {
      useOperatingCurrency: () => "USD",
    },
    "@/common/theme": {
      amountOverflows: dynamicType.amountOverflows,
      fontSizes: { xs: 11, sm: 13, md: 15, lg: 16 },
      fontWeights: { medium: "500" },
      gutter: 16,
      prefersStackedLayout: dynamicType.prefersStackedLayout,
      ROW_AMOUNT_SHARE: dynamicType.ROW_AMOUNT_SHARE,
      rowMinHeight: 56,
      rowPaddingVertical: 10,
      space: { sm: 8 },
      useTheme: () => ({ colorTheme: {} }),
      withAlpha,
    },
    "@/components/amount-text": { AmountText: "AmountText" },
    "@/components/account-type-icon": { AccountTypeIcon: "AccountTypeIcon" },
    "../types": {
      isJournalTransaction: (entry: { directive_type: string }) =>
        entry.directive_type === "Transaction",
      isJournalOpen: (entry: { directive_type: string }) =>
        entry.directive_type === "Open",
      isJournalClose: (entry: { directive_type: string }) =>
        entry.directive_type === "Close",
    },
    "../utils/entry-utils": { getEntryPostings: () => [] },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "./format-entry-row-amount": {
      selectEntryRowAmount: () => ({
        amountStr: "-$23.50",
        isPositive: false,
      }),
    },
    "./entry-row-secondary": {
      entryRowTitle: (entry: { payee?: string }) => entry.payee ?? null,
      entryRowSecondaryText: (entry: { narration?: string }) =>
        entry.narration ?? null,
    },
    "./entry-row-date": {
      entryRowDateLine: ({ secondary }: { secondary?: string | null }) =>
        secondary ? `Aug 28, 2026 · ${secondary}` : "Aug 28, 2026",
      entryRowUpcomingLine: ({ secondary }: { secondary?: string | null }) =>
        secondary ?? null,
    },
    "./entry-row-flag": entryRowFlag,
    "./entry-row-accessibility-label": {
      entryRowAccessibilityLabel: ({ name }: { name: string }) => name,
    },
  });

  const makeEntry = (overrides: Record<string, unknown> = {}) => ({
    directive_type: "Transaction",
    date: "2026-08-28",
    payee: "FARMERS MARKET",
    narration: "Produce",
    flag: "*",
    postings: [],
    ...overrides,
  });

  it("remounts name, secondary, and pending badge on same-band large -> XXXL -> large while keeping the row mounted", () => {
    let presses = 0;
    const props = {
      entry: makeEntry({ flag: "!" }),
      onPress: () => presses++,
    };

    fontScale = 1;
    const before = render(EntryRow, props);
    fontScale = 1.235;
    const enlarged = render(EntryRow, props);
    fontScale = 1;
    const restored = render(EntryRow, props);

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual(["FARMERS MARKET", "Produce", "!"]);
    expect(textsEnlarged.map(textOf)).toEqual(textsBefore.map(textOf));
    expect(textsRestored.map(textOf)).toEqual(textsBefore.map(textOf));

    // All sibling Texts carry distinct string fontScale keys that change on
    // large -> XXXL (without flipping stacked) and restore at 1x.
    expect(new Set(textsBefore.map((node) => node.props.key)).size).toBe(3);
    expect(new Set(textsEnlarged.map((node) => node.props.key)).size).toBe(3);
    textsBefore.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Neither 1x nor XXXL crosses the 1.3x stacked threshold; outer row and
    // wrappers stay unkeyed and interactive.
    expect(textsEnlarged[0].props.numberOfLines).toBe(1);
    expect(textsEnlarged[1].props.numberOfLines).toBe(1);
    expect(enlarged.type).toBe("TouchableOpacity");
    expect(enlarged.props.key).toBe(undefined);
    for (const view of findAll(enlarged, ofType("View"))) {
      expect(view.props.key).toBe(undefined);
    }
    enlarged.props.onPress();
    expect(presses).toBe(1);
  });

  it("remounts name, secondary, and neutral flag badge on same-band AX1 -> AX2 -> AX1 while keeping stacked rows unkeyed", () => {
    const props = {
      entry: makeEntry({ flag: "#" }),
      dateToday: "2026-08-29",
    };

    fontScale = 1.647;
    const ax1 = render(EntryRow, props);
    fontScale = 2.143;
    const ax2 = render(EntryRow, props);
    fontScale = 1.647;
    const restored = render(EntryRow, props);

    const textsAx1 = findAll(ax1, ofType("Text"));
    const textsAx2 = findAll(ax2, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsAx1.map(textOf)).toEqual([
      "FARMERS MARKET",
      "Aug 28, 2026 · Produce",
      "Forecast",
    ]);
    expect(textsAx2.map(textOf)).toEqual(textsAx1.map(textOf));
    expect(textsRestored.map(textOf)).toEqual(textsAx1.map(textOf));

    expect(new Set(textsAx1.map((node) => node.props.key)).size).toBe(3);
    expect(new Set(textsAx2.map((node) => node.props.key)).size).toBe(3);
    textsAx1.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsAx2[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // Both AX1 and AX2 are above the 1.3x stacked threshold so numberOfLines is
    // undefined; the outer View and stackedMain wrapper stay unkeyed.
    expect(textsAx2[0].props.numberOfLines).toBe(undefined);
    expect(textsAx2[1].props.numberOfLines).toBe(undefined);
    expect(ax2.type).toBe("View");
    expect(ax2.props.key).toBe(undefined);
    for (const view of findAll(ax2, ofType("View"))) {
      expect(view.props.key).toBe(undefined);
    }

    // Pending and neutral badges carry distinct key prefixes at the same scale.
    const pendingKey = findAll(
      render(EntryRow, { entry: makeEntry({ flag: "!" }) }),
      ofType("Text"),
    )[2].props.key;
    expect(pendingKey).not.toEqual(textsAx1[2].props.key);
  });

  it("keeps Text keys stable when only the entry data changes at the same fontScale", () => {
    fontScale = 1.235;
    const first = findAll(
      render(EntryRow, { entry: makeEntry({ payee: "CITY BUS" }) }),
      ofType("Text"),
    );
    const second = findAll(
      render(EntryRow, { entry: makeEntry({ payee: "WHOLE FOODS" }) }),
      ofType("Text"),
    );
    expect(first.map((node) => node.props.key)).toEqual(
      second.map((node) => node.props.key),
    );
  });
});

describe("MerchantsScreen live font-scale remeasurement", () => {
  type RollupState = {
    data?: { queryShell?: { table?: unknown } };
    loading: boolean;
    error?: Error;
  };
  let rollupState: RollupState = {
    data: { queryShell: { table: { rows: [] } } },
    loading: false,
  };
  let merchantsFixture: any[] = [];
  let sectionsFixture: any[] = [];

  const { MerchantsDirectory } = load(
    "screens/merchants-screen/merchants-screen.tsx",
    {
      "react-native": {
        ...reactNative,
        Platform: { OS: "ios" },
      },
      "react-native-safe-area-context": {
        useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@apollo/client": { useReactiveVar: () => ({}) },
      "expo-router": { useRouter: () => ({ push() {} }) },
      "@/common/theme": {
        fontSizes: { sm: 13, lg: 16, xxl: 22 },
        fontWeights: { regular: "400", medium: "500" },
        gutter: 16,
        relaxLineHeights: dynamicType.relaxLineHeights,
        sectionHeaderPaddingVertical: 6,
        space: { sm: 8, md: 12 },
        useTheme: () => ({ colorTheme: {} }),
      },
      "@/common/content-column": { contentColumn: {} },
      "@/common/hooks": themeHooks,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          locale: "en",
          t: (key: string) =>
            (
              ({
                merchantsSectionRecurring: "Recurring",
                merchantsSectionAll: "All merchants",
                merchantsLoadError: "Couldn't load merchants.",
                merchantsEmptyTitle: "No merchants yet",
                merchantsEmptyMessage:
                  "Transactions with a payee will appear here.",
                merchantsNoSearchResults: "No matching merchants",
                merchantsSearchPlaceholder: "Search merchants…",
              }) as Record<string, string>
            )[key] ?? key,
        }),
      },
      "@/common/hooks/use-today": { useToday: () => "2026-12-07" },
      "@/generated-graphql/graphql": {
        useQueryShellQuery: ({
          variables,
        }: {
          variables: { query: string };
        }) =>
          variables.query === "PAYEE_ROLLUP"
            ? { ...rollupState, refetch: async () => undefined }
            : { data: undefined, refetch: async () => undefined },
      },
      "@/components/ledger-guard": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => "qa/mcp-agent-eval",
      },
      "@/components/dashboard-scroll-view": {
        ThemedRefreshControl: "ThemedRefreshControl",
      },
      "@/components/search-bar": {
        SearchBar: "SearchBar",
        searchFieldHeight: () => 40,
      },
      "@/components/keyboard-accessory-bar/use-keyboard-height": {
        useKeyboardHeight: () => 0,
      },
      "@/components/keyboard-accessory-bar/utils": {
        getKeyboardOverlap: () => 0,
      },
      "@/common/vars/merchant-recurring-overrides": {
        merchantRecurringOverridesVar: () => ({}),
        overrideFor: () => null,
      },
      "@/common/hooks/use-ledger-read-context": {
        useLedgerReadContext: () => ({ primaryCurrency: "USD" }),
      },
      "@/components/stale-data-banner": { StaleDataBanner: "StaleDataBanner" },
      "@/common/apollo/stale-data": {
        isShowingStaleDataFromQueries: () => false,
      },
      "@/common/route-text": { routeText: (v: string) => v },
      "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
      "./merchant-row": { MerchantRow: "MerchantRow" },
      "./merchants-list-skeleton": {
        MerchantsListSkeleton: "MerchantsListSkeleton",
      },
      "./selectors/aggregate-payees": {
        PAYEE_ROLLUP_BQL: "PAYEE_ROLLUP",
        payeeLaterCountsBql: () => "LATER",
        aggregatePayees: () => merchantsFixture,
        withCountsThrough: (m: any[]) => m,
      },
      "./selectors/merchant-sections": {
        buildMerchantSections: () => sectionsFixture,
      },
      "./use-payee-recurrence": {
        usePayeeRecurrence: () => ({
          detections: new Map(),
          enoughHistory: true,
          loading: false,
          refetch: async () => undefined,
        }),
      },
      "./sort-button-label": {
        merchantsSortButtonLabelKey: () => "sortByCount",
      },
      "@/common/rtl": { letterSpacing: (v: number) => v },
      "@/common/date-format": { localizeDigits: (s: string) => s },
    },
    "exports.MerchantsDirectory = MerchantsDirectory;",
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};
  const listOf = (tree: Node) => findAll(tree, ofType("SectionList"))[0];

  it("remounts RECURRING and ALL MERCHANTS section headers and relaxes lineHeight while preserving search and sort state", () => {
    rollupState = {
      data: { queryShell: { table: { rows: [] } } },
      loading: false,
    };
    merchantsFixture = [{ payee: "WHOLE FOODS", transactionCount: 2 }];
    sectionsFixture = [
      { titleKey: "merchantsSectionRecurring", data: [{ id: 1 }] },
      { titleKey: "merchantsSectionAll", data: [{ id: 2 }] },
    ];

    const initial = render(MerchantsDirectory, {});
    const searchBar = findAll(
      listOf(initial).props.ListHeaderComponent,
      ofType("SearchBar"),
    )[0];
    const sortButton = findAll(
      listOf(initial).props.ListHeaderComponent,
      (node) => node.props.testID === "merchants-sort",
    )[0];
    searchBar.props.onChangeText("whole");
    sortButton.props.onPress();

    fontScale = 1;
    const before = render(MerchantsDirectory, {});
    fontScale = 2.143;
    const enlarged = render(MerchantsDirectory, {});
    fontScale = 1;
    const restored = render(MerchantsDirectory, {});

    for (const [titleKey, expectedLabel] of [
      ["merchantsSectionRecurring", "Recurring"],
      ["merchantsSectionAll", "All merchants"],
    ]) {
      const headerBefore = findAll(
        listOf(before).props.renderSectionHeader({
          section: { titleKey, data: [] },
        }),
        ofType("Text"),
      )[0];
      const headerEnlarged = findAll(
        listOf(enlarged).props.renderSectionHeader({
          section: { titleKey, data: [] },
        }),
        ofType("Text"),
      )[0];
      const headerRestored = findAll(
        listOf(restored).props.renderSectionHeader({
          section: { titleKey, data: [] },
        }),
        ofType("Text"),
      )[0];

      expect(textOf(headerBefore)).toBe(expectedLabel);
      expect(textOf(headerEnlarged)).toBe(expectedLabel);
      expect(typeof headerBefore.props.key).toBe("string");
      expect(headerEnlarged.props.key).not.toEqual(headerBefore.props.key);
      expect(headerRestored.props.key).toEqual(headerBefore.props.key);

      expect(flatStyle(headerBefore.props.style).lineHeight).toBe(18);
      expect(flatStyle(headerEnlarged.props.style).lineHeight).toBe(undefined);
      expect(flatStyle(headerRestored.props.style).lineHeight).toBe(18);
    }

    // SectionList passes fontScale as extraData, keeps its key (its ledger's,
    // w23-routine/434) so it stays mounted, and preserves both search query
    // and sort toggle state across AX2.
    expect(listOf(before).props.extraData).toBe(1);
    expect(listOf(enlarged).props.extraData).toBe(2.143);
    expect(listOf(enlarged).props.key).toBe(listOf(before).props.key);
    expect(
      findAll(
        listOf(enlarged).props.ListHeaderComponent,
        ofType("SearchBar"),
      )[0].props.value,
    ).toBe("whole");
    expect(
      findAll(listOf(enlarged).props.ListHeaderComponent, ofType("Ionicons"))[0]
        .props.name,
    ).toBe("text-outline");
  });

  it("remounts blank-empty and no-results labels and relaxes lineHeight at AX2, and leaves the error's one message to CardLoadFailure", () => {
    // Load error state
    rollupState = {
      data: undefined,
      loading: false,
      error: new Error("Network failure"),
    };
    merchantsFixture = [];
    sectionsFixture = [];

    // The screen prints no Text of its own above the tile, which said it
    // failed twice; CardLoadFailure keys its message itself (KEYED_TEXTS,
    // w23-routine/353).
    for (const scale of [1, 2.143]) {
      fontScale = scale;
      const empty = listOf(render(MerchantsDirectory, {})).props
        .ListEmptyComponent as Node;
      expect(findAll(empty, ofType("Text"))).toEqual([]);
      const failures = findAll(empty, ofType("CardLoadFailure"));
      expect(failures.length).toBe(1);
      expect(failures[0].props.message).toBe("Couldn't load merchants.");
      expect(failures[0].props.key).toBe(undefined);
    }
    fontScale = 1;

    // Zero-merchant empty state
    unmount();
    rollupState = {
      data: { queryShell: { table: { rows: [] } } },
      loading: false,
    };
    merchantsFixture = [];
    sectionsFixture = [];

    fontScale = 1;
    const emptyBefore = findAll(
      listOf(render(MerchantsDirectory, {})).props.ListEmptyComponent,
      ofType("Text"),
    );
    fontScale = 2.143;
    const emptyEnlarged = findAll(
      listOf(render(MerchantsDirectory, {})).props.ListEmptyComponent,
      ofType("Text"),
    );
    fontScale = 1;
    const emptyRestored = findAll(
      listOf(render(MerchantsDirectory, {})).props.ListEmptyComponent,
      ofType("Text"),
    );

    expect(emptyBefore.map(textOf)).toEqual([
      "No merchants yet",
      "Transactions with a payee will appear here.",
    ]);
    expect(new Set(emptyBefore.map((n) => n.props.key)).size).toBe(2);
    emptyBefore.forEach((node, i) => {
      expect(emptyEnlarged[i].props.key).not.toEqual(node.props.key);
      expect(emptyRestored[i].props.key).toEqual(node.props.key);
    });
    expect(flatStyle(emptyBefore[1].props.style).lineHeight).toBe(24);
    expect(flatStyle(emptyEnlarged[1].props.style).lineHeight).toBe(undefined);
    expect(flatStyle(emptyRestored[1].props.style).lineHeight).toBe(24);

    // No search results state
    unmount();
    merchantsFixture = [{ payee: "WHOLE FOODS", transactionCount: 2 }];
    sectionsFixture = [];

    fontScale = 1;
    const noResBefore = findAll(
      listOf(render(MerchantsDirectory, {})).props.ListEmptyComponent,
      ofType("Text"),
    )[0];
    fontScale = 2.143;
    const noResEnlarged = findAll(
      listOf(render(MerchantsDirectory, {})).props.ListEmptyComponent,
      ofType("Text"),
    )[0];
    fontScale = 1;
    const noResRestored = findAll(
      listOf(render(MerchantsDirectory, {})).props.ListEmptyComponent,
      ofType("Text"),
    )[0];

    expect(textOf(noResBefore)).toBe("No matching merchants");
    expect(noResEnlarged.props.key).not.toEqual(noResBefore.props.key);
    expect(noResRestored.props.key).toEqual(noResBefore.props.key);
    expect(flatStyle(noResBefore.props.style).lineHeight).toBe(24);
    expect(flatStyle(noResEnlarged.props.style).lineHeight).toBe(undefined);
    expect(flatStyle(noResRestored.props.style).lineHeight).toBe(24);
  });
});

describe("MerchantRow live font-scale remeasurement", () => {
  const { MerchantRow } = load("screens/merchants-screen/merchant-row.tsx", {
    "react-native": reactNative,
    "@/common/theme": {
      fontSizes: { xs: 11, sm: 13, lg: 16 },
      fontWeights: { medium: "500" },
      gutter: 16,
      prefersStackedLayout: dynamicType.prefersStackedLayout,
      relaxLineHeights: dynamicType.relaxLineHeights,
      rowMinHeight: 56,
      rowPaddingVertical: 10,
      space: { xs: 4, sm: 8 },
    },
    "@/common/hooks": themeHooks,
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        locale: "en",
        t: (key: string) =>
          key === "merchantsRecurringBadge" ? "Recurring" : key,
      }),
    },
    "@/common/hooks/use-today": { useToday: () => "2026-12-07" },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      letterSpacing: (v: number) => v,
    },
    "@/components/account-type-icon": { AccountTypeIcon: "AccountTypeIcon" },
    "./merchant-row-text": {
      merchantRowText: (item: any) => ({
        showBadge: Boolean(
          item.resolved?.isRecurring && !item.inRecurringSection,
        ),
        subtitle: item.inRecurringSection ? "Monthly" : "2 transactions",
        lastDate: "Aug 20, 2026",
        trailingAmount: item.inRecurringSection ? "~$62.10" : null,
        trailingMeta: item.inRecurringSection ? "Next Jan 20, 2027" : null,
        trailingOverdue: false,
        accessibilityLabel: item.merchant.payee,
      }),
    },
  });

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  const generalRow = (isRecurring: boolean) => ({
    merchant: { payee: "WHOLE FOODS", transactionCount: 2 },
    resolved: { isRecurring },
    inRecurringSection: false,
  });

  const recurringSectionRow = {
    merchant: { payee: "LANDLORD LLC", transactionCount: 12 },
    resolved: { isRecurring: true },
    inRecurringSection: true,
  };

  it("remounts name, badge, subtitle, and date on same-band large -> XXXL -> large and relaxes fixed lineHeights", () => {
    let presses = 0;
    const props = {
      item: generalRow(true),
      onPress: () => presses++,
      primaryCurrency: "USD",
    };

    fontScale = 1;
    const before = render(MerchantRow, props);
    fontScale = 1.353;
    const enlarged = render(MerchantRow, props);
    fontScale = 1;
    const restored = render(MerchantRow, props);

    const textsBefore = findAll(before, ofType("Text"));
    const textsEnlarged = findAll(enlarged, ofType("Text"));
    const textsRestored = findAll(restored, ofType("Text"));

    expect(textsBefore.map(textOf)).toEqual([
      "WHOLE FOODS",
      "Recurring",
      "2 transactions",
      "Aug 20, 2026",
    ]);
    expect(new Set(textsBefore.map((n) => n.props.key)).size).toBe(4);
    expect(new Set(textsEnlarged.map((n) => n.props.key)).size).toBe(4);
    textsBefore.forEach((node, i) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsEnlarged[i].props.key).not.toEqual(node.props.key);
      expect(textsRestored[i].props.key).toEqual(node.props.key);
    });

    // Fixed lineHeights (22, 14, 18, 18) hold at 1x and relax above 1x.
    expect(textsBefore.map((n) => flatStyle(n.props.style).lineHeight)).toEqual(
      [22, 14, 18, 18],
    );
    expect(
      textsEnlarged.map((n) => flatStyle(n.props.style).lineHeight),
    ).toEqual([undefined, undefined, undefined, undefined]);
    expect(
      textsRestored.map((n) => flatStyle(n.props.style).lineHeight),
    ).toEqual([22, 14, 18, 18]);

    // Outer TouchableOpacity and wrapper Views stay unkeyed and interactive.
    expect(enlarged.props.key).toBe(undefined);
    for (const view of findAll(enlarged, ofType("View"))) {
      expect(view.props.key).toBe(undefined);
    }
    enlarged.props.onPress();
    expect(presses).toBe(1);
  });

  it("remounts every Text on same-band AX1 -> AX2 -> AX1 for stacked badge rows and recurring-section rows", () => {
    for (const [item, expected] of [
      [
        generalRow(true),
        ["WHOLE FOODS", "Recurring", "2 transactions", "Aug 20, 2026"],
      ],
      [generalRow(false), ["WHOLE FOODS", "2 transactions", "Aug 20, 2026"]],
      [
        recurringSectionRow,
        ["LANDLORD LLC", "Monthly", "~$62.10", "Next Jan 20, 2027"],
      ],
    ] as const) {
      unmount();
      const props = { item, onPress() {}, primaryCurrency: "USD" };
      fontScale = 1.786;
      const ax1 = render(MerchantRow, props);
      fontScale = 2.143;
      const ax2 = render(MerchantRow, props);
      fontScale = 1.786;
      const restored = render(MerchantRow, props);

      const textsAx1 = findAll(ax1, ofType("Text"));
      const textsAx2 = findAll(ax2, ofType("Text"));
      const textsRestored = findAll(restored, ofType("Text"));

      expect(textsAx1.map(textOf)).toEqual(expected);
      expect(textsAx2.map(textOf)).toEqual(expected);
      expect(new Set(textsAx1.map((n) => n.props.key)).size).toBe(
        expected.length,
      );
      expect(new Set(textsAx2.map((n) => n.props.key)).size).toBe(
        expected.length,
      );
      textsAx1.forEach((node, i) => {
        expect(typeof node.props.key).toBe("string");
        expect(textsAx2[i].props.key).not.toEqual(node.props.key);
        expect(textsRestored[i].props.key).toEqual(node.props.key);
        expect(flatStyle(textsAx2[i].props.style).lineHeight).toBe(undefined);
      });

      expect(ax2.props.key).toBe(undefined);
      for (const view of findAll(ax2, ofType("View"))) {
        expect(view.props.key).toBe(undefined);
      }
    }
  });
});

describe("MerchantDetailScreen empty, error, and loading-footer live font-scale remeasurement", () => {
  let metaState: { data?: any; loading: boolean; error?: Error } = {
    data: { queryShell: { table: { rows: [] } } },
    loading: false,
  };
  let journalState: {
    data?: any;
    loading: boolean;
    error?: Error;
    networkStatus: number;
  } = {
    data: { getLedgerJournal: { data: [], total: 0 } },
    loading: false,
    networkStatus: 7,
  };

  const { MerchantDetailBody } = load(
    "screens/merchant-detail-screen/merchant-detail-screen.tsx",
    {
      "react-native": {
        ...reactNative,
        ActivityIndicator: "ActivityIndicator",
        Switch: "Switch",
      },
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        useRouter: () => ({ push() {} }),
      },
      "react-native-safe-area-context": {
        useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
      },
      "@apollo/client": {
        NetworkStatus: { fetchMore: 3 },
        useReactiveVar: () => ({}),
      },
      "@/common/loaded-depth": {
        useLoadedDepth: ({ rows }: { rows: unknown[] }) => ({
          rows,
          forget: () => {},
        }),
        usePageGate: () => ({
          start: () => ({ fits: () => true, end: () => {} }),
        }),
      },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => ({ expenses: "Expenses", income: "Income" }),
      },
      "@/common/theme": {
        fontSizes: { sm: 13, md: 15, lg: 16, xxl: 22 },
        fontWeights: { regular: "400", medium: "500" },
        gutter: 16,
        relaxLineHeights: dynamicType.relaxLineHeights,
        space: { xs: 4, sm: 8, md: 12, lg: 16 },
        useTheme: () => ({ colorTheme: {} }),
      },
      "@/common/theme/switch-colors": { switchTrackProps: () => ({}) },
      "@/common/content-column": { contentColumn: {} },
      "@/common/hooks": themeHooks,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          locale: "en",
          t: (key: string) =>
            (
              ({
                merchantDetailLoadError: "Couldn't load merchant details.",
                transactionsLoadError: "Couldn't load transactions.",
                merchantDetailEmptyTitle: "No transactions",
                merchantDetailEmptyMessage: "Nothing recorded yet.",
                merchantDetailLoadingMore: "Loading more…",
                merchantsRecurringToggle: "Recurring",
                merchantsRecurringToggleHelper: "Show in Recurring section",
                merchantsTransactionCount: "0 transactions",
              }) as Record<string, string>
            )[key] ?? key,
        }),
      },
      "@/common/hooks/use-today": { useToday: () => "2026-12-07" },
      "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
      "@/generated-graphql/graphql": {
        useQueryShellQuery: () => ({
          ...metaState,
          refetch: async () => undefined,
        }),
        useGetLedgerJournalQuery: () => ({
          ...journalState,
          refetch: async () => undefined,
          fetchMore: async () => undefined,
        }),
      },
      "@/components/ledger-guard": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => "qa/mcp-agent-eval",
      },
      "@/components/dashboard-scroll-view": {
        ThemedRefreshControl: "ThemedRefreshControl",
      },
      "@/components/account-type-icon": { AccountTypeIcon: "AccountTypeIcon" },
      "@/components/amount-text": { AmountText: "AmountText" },
      "@/components/amount-text/hero-amount-fit": { HERO_AMOUNT_FIT: {} },
      "@/components/stale-data-banner": { StaleDataBanner: "StaleDataBanner" },
      "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
      "@/common/apollo/stale-data": {
        isShowingStaleDataFromQueries: () => false,
      },
      "@/common/bidi": { isolateLtr: (s: string) => s },
      "@/common/vars/merchant-recurring-overrides": {
        merchantRecurringOverridesVar: () => ({}),
        overrideFor: () => null,
        toggleRecurringOverride() {},
      },
      "@/screens/merchants-screen/selectors/merchant-sections": {
        cadenceLabelKey: () => null,
      },
      "@/screens/merchants-screen/selectors/resolve-recurring": {
        endedBeforeSeriesWindow: () => false,
        resolveRecurringVerdict: () => ({ isRecurring: false, cadence: null }),
      },
      "@/screens/merchants-screen/use-payee-recurrence": {
        usePayeeRecurrence: () => ({
          detections: new Map(),
          enoughHistory: new Set(),
        }),
      },
      "@/screens/transactions-screen/entry-row": { EntryRow: "EntryRow" },
      "@/screens/transactions-screen/utils/merge-journal-page": {
        journalListKey: () => "k",
        journalRowKeys: () => new Map(),
        mergeJournalPage: (prev: any[]) => ({ data: prev, overlapped: false }),
      },
      "@/screens/transactions-screen/date-section-header": {
        DateSectionHeader: "DateSectionHeader",
      },
      "@/screens/transactions-screen/types": {
        DirectiveType: { TRANSACTION: "Transaction" },
        isJournalTransaction: () => true,
      },
      "@/screens/transactions-screen/utils/transaction-display-utils": {
        groupToSections: () => [],
      },
      "./selectors/filter-exact-payee": {
        filterExactPayee: (rows: any[]) => rows,
        parseSpellings: () => [],
        exactPayeeFilter: () => "WHOLE FOODS",
      },
      "@/screens/merchants-screen/selectors/aggregate-payees": {
        PAYEE_ROLLUP_BQL: "ROLLUP",
        aggregatePayees: () => [],
      },
      "@/screens/merchant-detail-screen/selectors/merchant-spellings": {
        merchantSpellings: (opened: readonly string[]) => opened,
      },
      "./use-held-reads": { useHeldReads: (live: unknown) => live },
      "./selectors/merchant-stats": {
        buildMerchantDailyMetaBql: () => "META",
        buildMerchantDailyTotalsBql: () => "TOTALS",
        buildMerchantDailyWeightsBql: () => "WEIGHTS",
        buildMerchantDailyMoneyBql: () => "MONEY",
        asPaidTotals: () => [],
        composeMerchantStats: (m: any) =>
          m
            ? {
                transactionCount: 0,
                totalsByCurrency: [],
                firstDate: null,
                lastDate: null,
              }
            : null,
        mapMerchantDailyMeta: (table: any) => (table ? [] : null),
        mapMerchantDailyTotals: (table: any) => (table ? [] : null),
        pricedTotals: () => [],
        splitMerchantMeta: (m: any) => ({ past: m, future: [] }),
        splitMerchantTotals: () => ({ past: [], future: [] }),
      },
      "@/common/hooks/use-ledger-read-context": {
        useLedgerReadContext: () => ({ primaryCurrency: "USD" }),
      },
      "./selectors/format-merchant-total": {
        formatMerchantRowsTotals: () => [],
        formatMerchantTotals: () => [],
      },
      "./merchant-detail-skeleton": {
        MerchantDetailSkeleton: "MerchantDetailSkeleton",
      },
      "@/common/merchant-key": { merchantKey: (s: string) => s.toLowerCase() },
      "@/common/date-format": { localizeDigits: (s: string) => s },
    },
    "exports.MerchantDetailBody = MerchantDetailBody;",
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};
  const listOf = (tree: Node) => findAll(tree, ofType("SectionList"))[0];
  const props = { payee: "WHOLE FOODS", opened: ["WHOLE FOODS"] };

  it("remounts the empty state and loadingFooterText and relaxes lineHeight at AX2, and leaves each load failure's message to CardLoadFailure", () => {
    // 1. Fatal stats error in ListHeaderComponent, and 2. a journal list error
    // in ListEmptyComponent: each is the tile's own message, keyed there with
    // its Try again (KEYED_TEXTS, w23-routine/356); the screen prints no Text
    // of its own.
    const failures: [string, () => void, string][] = [
      [
        "ListHeaderComponent",
        () => {
          metaState = {
            data: undefined,
            loading: false,
            error: new Error("down"),
          };
          journalState = {
            data: { getLedgerJournal: { data: [], total: 0 } },
            loading: false,
            networkStatus: 7,
          };
        },
        "Couldn't load merchant details.",
      ],
      [
        "ListEmptyComponent",
        () => {
          metaState = {
            data: { queryShell: { table: { rows: [] } } },
            loading: false,
          };
          journalState = {
            data: undefined,
            loading: false,
            error: new Error("journal failed"),
            networkStatus: 8,
          };
        },
        "Couldn't load transactions.",
      ],
    ];
    for (const [slot, arrange, message] of failures) {
      unmount();
      arrange();
      for (const scale of [1, 2.143, 1]) {
        fontScale = scale;
        const failure = listOf(render(MerchantDetailBody, props)).props[
          slot
        ] as Node;
        expect(failure.type).toBe("CardLoadFailure");
        expect(findAll(failure, ofType("Text"))).toEqual([]);
        expect(failure.props.message).toBe(message);
        expect(typeof failure.props.onRetry).toBe("function");
        expect(failure.props.key).toBe(undefined);
      }
    }

    // 3. Empty state + loading-more footer
    unmount();
    journalState = {
      data: { getLedgerJournal: { data: [], total: 0 } },
      loading: false,
      networkStatus: 3,
    };

    fontScale = 1;
    const treeBefore = listOf(render(MerchantDetailBody, props));
    fontScale = 2.143;
    const treeEnlarged = listOf(render(MerchantDetailBody, props));
    fontScale = 1;
    const treeRestored = listOf(render(MerchantDetailBody, props));

    const emptyBefore = findAll(
      treeBefore.props.ListEmptyComponent,
      ofType("Text"),
    );
    const emptyEnlarged = findAll(
      treeEnlarged.props.ListEmptyComponent,
      ofType("Text"),
    );
    const emptyRestored = findAll(
      treeRestored.props.ListEmptyComponent,
      ofType("Text"),
    );

    expect(emptyBefore.map(textOf)).toEqual([
      "No transactions",
      "Nothing recorded yet.",
    ]);
    expect(new Set(emptyBefore.map((n) => n.props.key)).size).toBe(2);
    emptyBefore.forEach((node, i) => {
      expect(emptyEnlarged[i].props.key).not.toEqual(node.props.key);
      expect(emptyRestored[i].props.key).toEqual(node.props.key);
    });
    expect(flatStyle(emptyBefore[1].props.style).lineHeight).toBe(24);
    expect(flatStyle(emptyEnlarged[1].props.style).lineHeight).toBe(undefined);
    expect(flatStyle(emptyRestored[1].props.style).lineHeight).toBe(24);

    const footerBefore = findAll(
      treeBefore.props.ListFooterComponent,
      ofType("Text"),
    )[0];
    const footerEnlarged = findAll(
      treeEnlarged.props.ListFooterComponent,
      ofType("Text"),
    )[0];
    const footerRestored = findAll(
      treeRestored.props.ListFooterComponent,
      ofType("Text"),
    )[0];

    expect(textOf(footerBefore)).toBe("Loading more…");
    expect(footerEnlarged.props.key).not.toEqual(footerBefore.props.key);
    expect(footerRestored.props.key).toEqual(footerBefore.props.key);
    expect(
      findAll(
        treeEnlarged.props.ListFooterComponent,
        ofType("ActivityIndicator"),
      )[0].props.key,
    ).toBe(undefined);
  });
});

describe("LedgerDrawer live font-scale remeasurement", () => {
  type CurrentUserState = {
    user: { email: string; avatarUrl?: string | null } | null;
    displayName: string;
    loading: boolean;
  };
  let currentUserState: CurrentUserState = {
    user: { email: "qa@example.com", avatarUrl: null },
    displayName: "qa-owner",
    loading: false,
  };
  const chainableGesture = () => {
    const gesture: any = new Proxy(
      {},
      {
        get: () => () => gesture,
      },
    );
    return gesture;
  };

  const { LedgerDrawer, DrawerIdentityRow, DrawerMenuRow } = load(
    "components/ledger-drawer/ledger-drawer.tsx",
    {
      "react-native": {
        ...reactNative,
        BackHandler: { addEventListener: () => ({ remove() {} }) },
        Image: "Image",
        Keyboard: { dismiss() {} },
        Linking: { openURL: async () => undefined },
        Platform: { OS: "ios" },
        Pressable: "Pressable",
        useWindowDimensions: () => ({ width: 390, fontScale }),
      },
      "react-native-gesture-handler": {
        Gesture: { Pan: chainableGesture },
        GestureDetector: "GestureDetector",
      },
      "react-native-reanimated": {
        __esModule: true,
        default: { View: "Animated.View" },
        SnappySpringConfig: {},
        cancelAnimation: () => undefined,
        runOnJS: (fn: unknown) => fn,
        runOnUI: (fn: () => void) => fn,
        useAnimatedReaction: () => undefined,
        useAnimatedStyle: (fn: () => unknown) => fn(),
        useSharedValue: (initial: number) =>
          hooks.useRef({ value: initial }).current,
        withSpring: (target: number) => target,
      },
      "react-native-safe-area-context": {
        useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
      },
      "expo-router": { router: { push() {} } },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@/common/theme": {
        fontSizes: { sm: 13, md: 14, lg: 16, xl: 18 },
        fontWeights: { regular: "400", medium: "500" },
        gutter: 16,
        prefersStackedLayout: dynamicType.prefersStackedLayout,
        relaxLineHeights: dynamicType.relaxLineHeights,
        space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
        useTheme: () => ({ colorTheme: {} }),
      },
      "@/common/hooks": {
        ...themeHooks,
        useToast: () => ({ showToast() {} }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string) =>
            (
              ({
                ledgers: "Ledgers",
                drawerNew: "New",
                drawerCurrentLedger: "Current",
                discoveryTitle: "Browse ledgers",
                merchants: "Merchants",
                settings: "Settings",
                discoverySearch: "Filter ledgers",
                discoveryNoMatches: "No matching ledgers",
                discoveryLoadError: "Couldn't load ledgers.",
                discoveryRetry: "Try again",
                createLedgerEmptyTitle: "No ledgers yet",
                createLedgerEmptyBody:
                  "Create your first ledger to get started.",
                createLedgerEmptyCreate: "Create ledger",
                guestReadOnly: "Read-only example",
                guestNoExamples: "No example ledgers available.",
                guestExit: "Exit examples",
                discoveryPrivate: "Private",
                discoveryPublic: "Public",
                drawerPrivateLinkHint: "Only collaborators can open this link.",
                drawerPublicLinkHint: "Anyone with this link can view it.",
                shareLink: "Share link",
                copyLink: "Copy link",
                openInBrowser: "Open in browser",
              }) as Record<string, string>
            )[key] ?? key,
        }),
      },
      "@/common/hooks/use-current-user": {
        useCurrentUser: () => currentUserState,
      },
      "@/common/rtl": {
        isRtlLayout: () => false,
        layoutDirectionFactor: () => 1,
        LEADING_TEXT_ALIGN: "left",
        letterSpacing: (n: number) => n,
      },
      "@/components/dashboard-scroll-view": {
        ThemedRefreshControl: "ThemedRefreshControl",
      },
      "@/components/loading-tile": { LoadingTile: "LoadingTile" },
      "@/components/menu-button": { MenuButton: "MenuButton" },
      "@/components/search-bar": { SearchBar: "SearchBar" },
      "@/components/user-avatar": { UserAvatar: "UserAvatar" },
      "@/components/inline-error": { InlineError: "InlineError" },
      "./drawer-ledgers": drawerLedgersModule,
      "./drawer-motion": {
        clampProgress: (v: number) => v,
        settleTarget: () => 1,
      },
      "@/assets/images/icon.png": 1,
    },
    "exports.DrawerIdentityRow = DrawerIdentityRow; exports.DrawerMenuRow = DrawerMenuRow;",
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  const makeDrawerProps = (
    overrides: Partial<{
      ledgerId: string | null;
      ledgers: drawerLedgersModule.DrawerLedger[];
      loading: boolean;
      error: boolean;
      guest: {
        serverUrl: string;
        signInLabel: string;
        signInPending: boolean;
        signInFailure: string | null;
        onSignIn: () => void;
        onExit: () => void;
      };
    }> = {},
  ) => ({
    open: true,
    onOpen() {},
    onClose() {},
    edgeSwipeRef: { current: undefined },
    children: null,
    data: {
      ledgerId: "qa-owner/mcp-agent-eval",
      ledgers: [
        {
          id: "qa-owner/mcp-agent-eval",
          name: "mcp-agent-eval",
          fullName: "qa-owner/mcp-agent-eval",
          private: true,
        },
        {
          id: "qa-owner/qa-20261026-lifecycle",
          name: "qa-20261026-lifecycle",
          fullName: "qa-owner/qa-20261026-lifecycle",
          subtitle: "example subtitle",
          statusLabel: "Read-only",
        },
      ],
      loading: false,
      error: false,
      refetch: async () => undefined,
      onSelect() {},
      ...overrides,
    },
  });

  afterEach(() => {
    currentUserState = {
      user: { email: "qa@example.com", avatarUrl: null },
      displayName: "qa-owner",
      loading: false,
    };
  });

  it("remounts DrawerMenuRow label across AX1 -> AX2 -> AX1 -> large while keeping row and icon mounted", () => {
    const props = {
      testID: "drawer-discovery-row",
      icon: "compass-outline",
      label: "Browse ledgers",
      onPress() {},
    };
    fontScale = 1.643;
    const ax1 = render(DrawerMenuRow, props);
    fontScale = 2.143;
    const ax2 = render(DrawerMenuRow, props);
    fontScale = 1.643;
    const backAx1 = render(DrawerMenuRow, props);
    fontScale = 1;
    const large = render(DrawerMenuRow, props);

    const textAx1 = findAll(ax1, ofType("Text"))[0];
    const textAx2 = findAll(ax2, ofType("Text"))[0];
    const textBackAx1 = findAll(backAx1, ofType("Text"))[0];
    const textLarge = findAll(large, ofType("Text"))[0];

    expect(textOf(textAx2)).toBe("Browse ledgers");
    expect(textAx2.props.key).not.toEqual(textAx1.props.key);
    expect(textBackAx1.props.key).toEqual(textAx1.props.key);
    expect(textLarge.props.key).not.toEqual(textAx1.props.key);

    expect(flatStyle(textLarge.props.style).lineHeight).toBe(24);
    expect(flatStyle(textAx1.props.style).lineHeight).toBe(undefined);
    expect(flatStyle(textAx2.props.style).lineHeight).toBe(undefined);

    expect(ax2.props.key).toBe(undefined);
    expect(findAll(ax2, ofType("Ionicons"))[0].props.key).toBe(undefined);
  });

  it("remounts DrawerIdentityRow displayName across AX1 -> AX2 -> AX1 -> large while keeping row and avatar mounted", () => {
    const props = { onPress() {} };
    fontScale = 1.643;
    const ax1 = render(DrawerIdentityRow, props);
    fontScale = 2.143;
    const ax2 = render(DrawerIdentityRow, props);
    fontScale = 1.643;
    const backAx1 = render(DrawerIdentityRow, props);
    fontScale = 1;
    const large = render(DrawerIdentityRow, props);

    const textAx1 = findAll(ax1, ofType("Text"))[0];
    const textAx2 = findAll(ax2, ofType("Text"))[0];
    const textBackAx1 = findAll(backAx1, ofType("Text"))[0];
    const textLarge = findAll(large, ofType("Text"))[0];

    expect(textOf(textAx2)).toBe("qa-owner");
    expect(textAx2.props.key).not.toEqual(textAx1.props.key);
    expect(textBackAx1.props.key).toEqual(textAx1.props.key);
    expect(textLarge.props.key).not.toEqual(textAx1.props.key);

    expect(ax2.props.key).toBe(undefined);
    expect(findAll(ax2, ofType("UserAvatar"))[0].props.key).toBe(undefined);
  });

  it("remounts LedgerDrawer header, section headers, and ledger row texts and updates SectionList extraData on AX1 -> AX2 -> AX1 -> large", () => {
    const props = makeDrawerProps();
    const listOf = (tree: Node) => findAll(tree, ofType("SectionList"))[0];
    const directTexts = (tree: Node) =>
      findAll(tree, ofType("Text")).filter(
        (node) =>
          textOf(node) === "Beancount.io" ||
          textOf(node) === "Ledgers" ||
          textOf(node) === "New",
      );

    fontScale = 1.643;
    const ax1 = render(LedgerDrawer, props);
    fontScale = 2.143;
    const ax2 = render(LedgerDrawer, props);
    fontScale = 1.643;
    const backAx1 = render(LedgerDrawer, props);
    fontScale = 1;
    const large = render(LedgerDrawer, props);

    // Header labels: Beancount.io, Ledgers, + New
    const headerAx1 = directTexts(ax1);
    const headerAx2 = directTexts(ax2);
    const headerBackAx1 = directTexts(backAx1);
    const headerLarge = directTexts(large);
    expect(headerAx1.map(textOf)).toEqual(["Beancount.io", "Ledgers", "New"]);
    headerAx1.forEach((node, i) => {
      expect(headerAx2[i].props.key).not.toEqual(node.props.key);
      expect(headerBackAx1[i].props.key).toEqual(node.props.key);
      expect(headerLarge[i].props.key).not.toEqual(node.props.key);
    });

    // SectionList stays mounted (no key) and updates extraData on fontScale and ledgerId changes
    const listAx1 = listOf(ax1);
    const listAx2 = listOf(ax2);
    const listBackAx1 = listOf(backAx1);
    const listLarge = listOf(large);
    expect(listAx2.props.key).toBe(undefined);
    expect(listAx2.props.extraData).not.toEqual(listAx1.props.extraData);
    expect(listBackAx1.props.extraData).toEqual(listAx1.props.extraData);
    expect(listLarge.props.extraData).not.toEqual(listAx1.props.extraData);

    const otherLedgerList = listOf(
      render(
        LedgerDrawer,
        makeDrawerProps({ ledgerId: "qa-owner/qa-20261026-lifecycle" }),
      ),
    );
    expect(otherLedgerList.props.extraData).not.toEqual(
      listLarge.props.extraData,
    );

    // Section header text
    const section = listAx1.props.sections[0];
    const secAx1 = listAx1.props.renderSectionHeader({ section });
    const secAx2 = listAx2.props.renderSectionHeader({ section });
    const secBackAx1 = listBackAx1.props.renderSectionHeader({ section });
    const secLarge = listLarge.props.renderSectionHeader({ section });
    const secTextAx1 = findAll(secAx1, ofType("Text"))[0];
    const secTextAx2 = findAll(secAx2, ofType("Text"))[0];
    const secTextBackAx1 = findAll(secBackAx1, ofType("Text"))[0];
    const secTextLarge = findAll(secLarge, ofType("Text"))[0];
    expect(secAx2.props.key).toBe(undefined);
    expect(secTextAx2.props.key).not.toEqual(secTextAx1.props.key);
    expect(secTextBackAx1.props.key).toEqual(secTextAx1.props.key);
    expect(secTextLarge.props.key).not.toEqual(secTextAx1.props.key);

    // Ledger item row: name, subtitle, statusLabel have distinct fontScale keys; container stays mounted
    const item = props.data.ledgers[1];
    const rowAx1 = listAx1.props.renderItem({ item });
    const rowAx2 = listAx2.props.renderItem({ item });
    const rowBackAx1 = listBackAx1.props.renderItem({ item });
    const rowLarge = listLarge.props.renderItem({ item });
    const rowTextsAx1 = findAll(rowAx1, ofType("Text"));
    const rowTextsAx2 = findAll(rowAx2, ofType("Text"));
    const rowTextsBackAx1 = findAll(rowBackAx1, ofType("Text"));
    const rowTextsLarge = findAll(rowLarge, ofType("Text"));

    expect(rowAx2.props.key).toBe(undefined);
    expect(findAll(rowAx2, ofType("TouchableOpacity"))[0].props.key).toBe(
      undefined,
    );
    expect(rowTextsAx1.map(textOf)).toEqual([
      "qa-20261026-lifecycle",
      "example subtitle",
      "Read-only",
    ]);
    expect(new Set(rowTextsAx2.map((n) => n.props.key)).size).toBe(3);
    rowTextsAx1.forEach((node, i) => {
      expect(rowTextsAx2[i].props.key).not.toEqual(node.props.key);
      expect(rowTextsBackAx1[i].props.key).toEqual(node.props.key);
      expect(rowTextsLarge[i].props.key).not.toEqual(node.props.key);
    });
  });

  // The owner comes last in "Current ledger · <owner>", so a one-line header
  // cut it first: "CURRENT LEDGER ·…" at AX2, "…· OPEN_L…" in Slovak at large.
  it("lets owner headers wrap, so the current ledger's owner is never cut (w23-routine/381)", () => {
    const [current] = drawerLedgersModule.getDrawerSections(
      [],
      {
        id: "open_ledger/abbott",
        name: "abbott",
        fullName: "open_ledger/abbott",
      },
      "",
    );
    const [plain] = drawerLedgersModule.getDrawerSections(
      makeDrawerProps().data.ledgers,
      undefined,
      "",
    );
    for (const scale of [2.143, 1]) {
      fontScale = scale;
      const list = findAll(
        render(LedgerDrawer, makeDrawerProps()),
        ofType("SectionList"),
      )[0];
      for (const [section, label] of [
        [current, "Current · open_ledger"],
        [plain, "qa-owner"],
      ] as const) {
        const header = findAll(
          list.props.renderSectionHeader({ section }),
          ofType("Text"),
        )[0];
        expect(textOf(header)).toBe(label);
        expect(header.props.numberOfLines).toBe(undefined);
        expect(header.props.ellipsizeMode).toBe(undefined);
        expect(header.props.accessibilityRole).toBe("header");
        expect(header.props.key).toBe(`owner-header-${scale}`);
      }
    }
  });

  it("remounts guest captions, filtered-empty, empty-creatable, and footer retry texts while keeping filter query state", () => {
    const listOf = (tree: Node) => findAll(tree, ofType("SectionList"))[0];

    // 1. Guest captions
    const guestProps = makeDrawerProps({
      guest: {
        serverUrl: "https://beancount.io",
        signInLabel: "Sign in",
        signInPending: false,
        signInFailure: null,
        onSignIn() {},
        onExit() {},
      },
    });
    fontScale = 1.643;
    const guestAx1 = findAll(
      render(LedgerDrawer, guestProps),
      ofType("Text"),
    ).filter(
      (n) =>
        textOf(n) === "Read-only example" ||
        textOf(n) === "https://beancount.io",
    );
    fontScale = 2.143;
    const guestAx2 = findAll(
      render(LedgerDrawer, guestProps),
      ofType("Text"),
    ).filter(
      (n) =>
        textOf(n) === "Read-only example" ||
        textOf(n) === "https://beancount.io",
    );
    expect(guestAx1.map(textOf)).toEqual([
      "Read-only example",
      "https://beancount.io",
    ]);
    expect(new Set(guestAx2.map((n) => n.props.key)).size).toBe(2);
    guestAx1.forEach((n, i) => {
      expect(guestAx2[i].props.key).not.toEqual(n.props.key);
    });

    // 2. Filter input keeps typed query across live AX1 -> AX2 and keys filtered-empty text
    unmount();
    const manyLedgers = Array.from({ length: 10 }, (_, idx) => ({
      id: `qa-owner/book-${idx}`,
      name: `book-${idx}`,
      fullName: `qa-owner/book-${idx}`,
    }));
    const filterProps = makeDrawerProps({
      ledgerId: manyLedgers[0].id,
      ledgers: manyLedgers,
    });
    fontScale = 1.643;
    const initialFilterTree = render(LedgerDrawer, filterProps);
    const searchBar = findAll(initialFilterTree, ofType("SearchBar"))[0];
    expect(searchBar.props.key).toBe(undefined);
    searchBar.props.onChangeText("no-match-xyz");

    const filteredAx1 = render(LedgerDrawer, filterProps);
    fontScale = 2.143;
    const filteredAx2 = render(LedgerDrawer, filterProps);
    const searchBarAx2 = findAll(filteredAx2, ofType("SearchBar"))[0];
    expect(searchBarAx2.props.key).toBe(undefined);
    expect(searchBarAx2.props.value).toBe("no-match-xyz");

    const noMatchAx1 = findAll(
      listOf(filteredAx1).props.ListEmptyComponent,
      ofType("Text"),
    )[0];
    const noMatchAx2 = findAll(
      listOf(filteredAx2).props.ListEmptyComponent,
      ofType("Text"),
    )[0];
    expect(textOf(noMatchAx2)).toBe("No matching ledgers");
    expect(noMatchAx2.props.key).not.toEqual(noMatchAx1.props.key);

    // 3. Empty creatable state
    unmount();
    const emptyProps = makeDrawerProps({
      ledgerId: null,
      ledgers: [],
      loading: false,
      error: false,
    });
    fontScale = 1.643;
    const emptyAx1 = findAll(
      listOf(render(LedgerDrawer, emptyProps)).props.ListEmptyComponent,
      ofType("Text"),
    );
    fontScale = 2.143;
    const emptyTreeAx2 = listOf(render(LedgerDrawer, emptyProps)).props
      .ListEmptyComponent;
    const emptyAx2 = findAll(emptyTreeAx2, ofType("Text"));
    expect(emptyAx1.map(textOf)).toEqual([
      "No ledgers yet",
      "Create your first ledger to get started.",
      "Create ledger",
    ]);
    expect(new Set(emptyAx2.map((n) => n.props.key)).size).toBe(3);
    emptyAx1.forEach((n, i) => {
      expect(emptyAx2[i].props.key).not.toEqual(n.props.key);
    });
    expect(findAll(emptyTreeAx2, ofType("TouchableOpacity"))[0].props.key).toBe(
      undefined,
    );

    // 4. Footer retry state (listFooter === "retry")
    unmount();
    const retryProps = makeDrawerProps({ error: true, loading: false });
    fontScale = 1.643;
    const retryAx1 = findAll(
      listOf(render(LedgerDrawer, retryProps)).props.ListFooterComponent,
      ofType("Text"),
    );
    fontScale = 2.143;
    const retryFooterAx2 = listOf(render(LedgerDrawer, retryProps)).props
      .ListFooterComponent;
    const retryAx2 = findAll(retryFooterAx2, ofType("Text"));
    expect(retryAx1.map(textOf)).toEqual([
      "Couldn't load ledgers.",
      "Try again",
    ]);
    expect(new Set(retryAx2.map((n) => n.props.key)).size).toBe(2);
    retryAx1.forEach((n, i) => {
      expect(retryAx2[i].props.key).not.toEqual(n.props.key);
    });
    expect(
      findAll(retryFooterAx2, ofType("TouchableOpacity"))[0].props.key,
    ).toBe(undefined);
  });
});

describe("PostingRow live font-scale remeasurement", () => {
  const { PostingRow } = load(
    "screens/transaction-detail-screen/components/posting-row.tsx",
    {
      "react-native": reactNative,
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@/common/bidi": bidi,
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string, params?: Record<string, string>) => {
            if (key === "pending") return "Pending";
            if (key === "costLabel") return `cost ${params?.value ?? ""}`;
            if (key === "priceLabel") return `price ${params?.value ?? ""}`;
            return key;
          },
        }),
      },
      "@/common/rtl": {
        directionalIcon: (name: string) => name,
        LEADING_TEXT_ALIGN: "left",
        letterSpacing: (value: number) => value,
      },
      "@/common/theme": {
        fonts: { mono: "monospace" },
        fontSizes: { xs: 11, sm: 13, md: 15 },
        fontWeights: { medium: "500" },
        amountOverflows: dynamicType.amountOverflows,
        prefersStackedLayout: dynamicType.prefersStackedLayout,
        useTheme: () => ({ colorTheme: { black60: "#666666" } }),
      },
      "@/components/amount-text": { AmountText: "AmountText" },
      "../selectors/select-transaction-detail": {
        postingBasisText: (
          posting: { cost?: string; price?: string },
          t: (key: string, params?: Record<string, string>) => string,
        ) => {
          const parts = [
            posting.cost ? t("costLabel", { value: posting.cost }) : null,
            posting.price ? t("priceLabel", { value: posting.price }) : null,
          ].filter(Boolean);
          return parts.length > 0 ? parts.join(" · ") : null;
        },
      },
    },
  );

  const makeProps = (
    overrides?: Partial<{
      account: string;
      amount: string;
      pending: boolean;
      meta: string[];
      cost: string;
      price: string;
      directionLabel: string;
      onPress: () => void;
    }>,
  ) => ({
    posting: {
      account: overrides?.account ?? "Expenses:Transport",
      amount: overrides?.amount ?? "+$60.00",
      pending: overrides?.pending ?? true,
      meta: overrides?.meta ?? ["receipt: https://example.com/r1", "note: bus"],
      cost: overrides?.cost ?? "$55.00",
      price: overrides?.price ?? "$60.00",
    },
    directionLabel: overrides?.directionLabel ?? "To",
    showDivider: true,
    onPress: overrides?.onPress ?? (() => {}),
  });

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  it("remounts all 5 Text nodes on live AX1 -> AX2 -> AX1 and large -> XXXL -> large while keeping TouchableOpacity and wrappers mounted", () => {
    let pressed = 0;
    const props = makeProps({ onPress: () => pressed++ });

    // Same-band stacked transition: AX1 (1.647) -> AX2 (2.143) -> AX1 (1.647)
    fontScale = 1.647;
    const ax1 = render(PostingRow, props);
    fontScale = 2.143;
    const ax2 = render(PostingRow, props);
    fontScale = 1.647;
    const ax1Restored = render(PostingRow, props);

    const textsAx1 = findAll(ax1, ofType("Text"));
    const textsAx2 = findAll(ax2, ofType("Text"));
    const textsRestored = findAll(ax1Restored, ofType("Text"));

    expect(textsAx1.map(textOf)).toEqual([
      "To",
      // Wrapped at its colons at every size (w23-routine/380).
      bidi.isolateAccountPath(
        accountUtil.breakableAccount("Expenses:Transport"),
      ),
      "!",
      "receipt: https://example.com/r1",
      "note: bus",
      "cost $55.00 · price $60.00",
    ]);
    expect(textsAx2.map(textOf)).toEqual(textsAx1.map(textOf));
    expect(textsRestored.map(textOf)).toEqual(textsAx1.map(textOf));

    expect(new Set(textsAx1.map((node) => node.props.key)).size).toBe(6);
    expect(new Set(textsAx2.map((node) => node.props.key)).size).toBe(6);
    textsAx1.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(textsAx2[index].props.key).not.toEqual(node.props.key);
      expect(textsRestored[index].props.key).toEqual(node.props.key);
    });

    // The outer TouchableOpacity stays unkeyed and the wrapper Views keep their
    // keys inside a band, so press/row identity survives live scale changes,
    // while stacked layout stays active.
    expect(ax2.type).toBe("TouchableOpacity");
    expect(ax2.props.key).toBe(undefined);
    expect(findAll(ax2, ofType("View")).map((view) => view.props.key)).toEqual(
      findAll(ax1, ofType("View")).map((view) => view.props.key),
    );
    expect(
      flatStyle(findAll(ax2, ofType("View"))[0].props.style).flexDirection,
    ).toBe("column");
    ax2.props.onPress();
    expect(pressed).toBe(1);

    // Same-band unstacked transition: large (1) -> XXXL (1.235) -> large (1)
    fontScale = 1;
    const large = render(PostingRow, props);
    fontScale = 1.235;
    const xxxl = render(PostingRow, props);
    fontScale = 1;
    const largeRestored = render(PostingRow, props);

    const textsLarge = findAll(large, ofType("Text"));
    const textsXxxl = findAll(xxxl, ofType("Text"));
    const textsLargeRestored = findAll(largeRestored, ofType("Text"));

    textsLarge.forEach((node, index) => {
      expect(textsXxxl[index].props.key).not.toEqual(node.props.key);
      expect(textsLargeRestored[index].props.key).toEqual(node.props.key);
    });
    expect(
      flatStyle(findAll(xxxl, ofType("View"))[0].props.style).flexDirection,
    ).toBe("row");
  });

  // w23-routine/420: Yoga caches the account column's flex basis, and React
  // Native restyles a kept node without clearing it. Laid out in the AX2
  // column, a posting with a long `receipt:` came back to the row with its
  // stacked height as its basis instead of 0. After a live AX2 → large change
  // that basis was wider than the room beside the amount, so "+$12.34" and its
  // chevron were pushed off the card until the screen was reopened.
  it("gives the account column a new node when the row stacks or unstacks, and only then", () => {
    const props = makeProps();
    // The line's first child: direction label, account and metadata.
    const accountColumn = (tree: Node) =>
      findAll(tree, ofType("View"))[0].children[0] as Node;
    const [large, xxxl, ax1, ax2, restored] = [1, 1.353, 1.786, 2.143, 1].map(
      (scale) => {
        fontScale = scale;
        const column = accountColumn(render(PostingRow, props));
        expect(textOf(column.children[0] as Node)).toBe("To");
        return column.props.key;
      },
    );

    expect(typeof large).toBe("string");
    expect(ax1).not.toEqual(xxxl);
    expect(restored).toBe(large);
    // Inside a band the column stays; only its labels remount.
    expect(xxxl).toBe(large);
    expect(ax2).toBe(ax1);
  });

  it("keeps non-meta Text keys stable when only posting data changes and isolates meta keys from sibling prefixes", () => {
    fontScale = 2.143;
    const first = findAll(
      render(
        PostingRow,
        makeProps({
          account: "Assets:Cash",
          directionLabel: "From",
          meta: ["direction", "account", "badge", "basis"],
        }),
      ),
      ofType("Text"),
    );
    const second = findAll(
      render(
        PostingRow,
        makeProps({
          account: "Expenses:Transport",
          directionLabel: "To",
          meta: ["direction", "account", "badge", "basis"],
        }),
      ),
      ofType("Text"),
    );

    expect(new Set(first.map((node) => node.props.key)).size).toBe(
      first.length,
    );
    expect(first.map((node) => node.props.key)).toEqual(
      second.map((node) => node.props.key),
    );
  });
});

describe("AccountTable and AccountTableRow live font-scale remeasurement", () => {
  const { AccountTable, AccountTableRow } = load(
    "components/account-table/account-table.tsx",
    {
      "react-native": {
        ...reactNative,
        FlatList: "FlatList",
      },
      "@apollo/client": {
        useReactiveVar: () => null,
      },
      "expo-router": {
        useScrollToTop: () => undefined,
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@/common/vars/reveal-account": { revealAccountVar: () => null },
      "@/common/vars": { ledgerVar: () => "qa-owner/mcp-agent-eval" },
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/theme": {
        fontSizes: { xs: 11, sm: 13, md: 15, lg: 17 },
        fontWeights: { medium: "500" },
        gutter: 16,
        prefersStackedLayout: dynamicType.prefersStackedLayout,
        rowMinHeight: 44,
        rowPaddingVertical: 10,
        sectionHeaderPaddingVertical: 8,
        space: { md: 16 },
        useTheme: () => ({ colorTheme: { black80: "#333333", error: "#c00" } }),
      },
      "@/common/content-column": { contentColumn: {} },
      "@/common/theme/spacing": { iconActionSize: 44 },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string, params?: { name?: string }) => {
            const copy: Record<string, string> = {
              account: "Account",
              balance: "Balance",
              noAccounts: "No accounts",
              assets: "Assets",
              liabilities: "Liabilities",
              equity: "Equity",
              income: "Income",
              expenses: "Expenses",
            };
            if (key === "accountOwnPostings") {
              return `${params?.name ?? ""} (own)`;
            }
            return copy[key] ?? key;
          },
          locale: "en",
        }),
      },
      "@/common/number-utils": {
        formatSignedMoneyWithCurrency: (value: number, currency: string) =>
          `${value} ${currency}`,
      },
      "@/common/balance-display": {
        formatHolding: (units: { number: number; currency: string }) =>
          `${units.number} ${units.currency}`,
      },
      "@/common/valuation": {
        balanceNotes: (display: { notes?: string[] }) => display.notes ?? [],
      },
      "@/common/bidi": bidi,
      "@/components/amount-text": { AmountText: "AmountText" },
      "@/components/amount-text/hero-amount-fit": { HERO_AMOUNT_FIT: {} },
      "@/components/dashboard-scroll-view": {
        ThemedRefreshControl: "ThemedRefreshControl",
      },
      "@/components/account-list/select-account-list": {
        CATEGORY_SIGN: {
          assets: 1,
          liabilities: -1,
          equity: -1,
          income: -1,
          expenses: 1,
        },
      },
      "./flatten-rows": flattenRowsModule,
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        directionalIcon: (name: string) => name,
      },
    },
    "exports.AccountTableRow = AccountTableRow;",
  );

  const categories = [
    {
      key: "equity",
      account: "Equity",
      value: -5000,
      children: [
        {
          account: "Equity:Opening-Balances",
          name: "Opening-Balances",
          value: -5000,
          children: [],
        },
      ],
    },
    {
      key: "expenses",
      account: "Expenses",
      value: 1200,
      children: [
        {
          account: "Expenses:Housing:Rent",
          name: "Housing:Rent",
          value: 1000,
          children: [],
        },
        {
          account: "Expenses:Food",
          name: "Food",
          value: 200,
          children: [],
        },
      ],
    },
  ];

  const displays = new Map([
    [
      "Expenses:Housing:Rent",
      {
        kind: "money",
        notes: ["$1,000.00 at market", "Price not updated"],
      },
    ],
  ]);

  const makeTableProps = (overrideCategories = categories) => ({
    categories: overrideCategories,
    currency: "USD",
    displays,
    refreshing: false,
    onRefresh: () => undefined,
    onPressAccount: () => undefined,
  });

  const renderRowFromList = (list: Node, rowKey: string) => {
    const item = list.props.data.find(
      (entry: { key: string }) => entry.key === rowKey,
    );
    expect(Boolean(item)).toBe(true);
    const rowElement: Node = list.props.renderItem({ item });
    return {
      rowElement,
      rendered: AccountTableRow(rowElement.props),
    };
  };

  it("propagates fontScale to FlatList extraData and AccountTableRow, keys header/empty/row texts, and preserves expand state across live AX1 -> AX2 and large -> XXXL", () => {
    const tableProps = makeTableProps();

    // Start at AX1 (1.786), expand Expenses so Housing:Rent is visible.
    fontScale = 1.786;
    const initialList = render(AccountTable, tableProps);
    const expensesBefore = renderRowFromList(initialList, "expenses");
    expensesBefore.rowElement.props.onToggle(
      expensesBefore.rowElement.props.row,
    );

    const ax1List = render(AccountTable, tableProps);
    expect(
      ax1List.props.data.some(
        (entry: { key: string }) => entry.key === "Expenses:Housing:Rent",
      ),
    ).toBe(true);

    // Raise live within the stacked band: AX1 (1.786) -> AX2 (2.143) -> AX1.
    fontScale = 2.143;
    const ax2List = render(AccountTable, tableProps);
    fontScale = 1.786;
    const ax1RestoredList = render(AccountTable, tableProps);

    // FlatList stays mounted, updates extraData with fontScale, and preserves
    // the expanded Expenses override across scale changes.
    expect(ax1List.props.key).toBe(undefined);
    expect(ax2List.props.key).toBe(undefined);
    expect(ax1List.props.extraData).toBe(1.786);
    expect(ax2List.props.extraData).toBe(2.143);
    expect(ax1RestoredList.props.extraData).toBe(1.786);
    expect(
      ax2List.props.data.some(
        (entry: { key: string }) => entry.key === "Expenses:Housing:Rent",
      ),
    ).toBe(true);

    // ListHeaderComponent and ListEmptyComponent Text nodes key on fontScale.
    const headerAx1 = findAll(
      ax1List.props.ListHeaderComponent,
      ofType("Text"),
    );
    const headerAx2 = findAll(
      ax2List.props.ListHeaderComponent,
      ofType("Text"),
    );
    expect(headerAx1.map(textOf)).toEqual(["Account", "Balance"]);
    expect(headerAx2.map(textOf)).toEqual(["Account", "Balance"]);
    headerAx1.forEach((node, index) => {
      expect(headerAx2[index].props.key).not.toEqual(node.props.key);
    });

    const emptyAx1 = findAll(
      ax1List.props.ListEmptyComponent,
      ofType("Text"),
    )[0];
    const emptyAx2 = findAll(
      ax2List.props.ListEmptyComponent,
      ofType("Text"),
    )[0];
    const emptyAx1Restored = findAll(
      ax1RestoredList.props.ListEmptyComponent,
      ofType("Text"),
    )[0];
    expect(textOf(emptyAx1)).toBe("No accounts");
    expect(emptyAx2.props.key).not.toEqual(emptyAx1.props.key);
    expect(emptyAx1Restored.props.key).toEqual(emptyAx1.props.key);

    // Stacked AccountTableRow receives fontScale and keys stackedName + amountNotes.
    const rentAx1 = renderRowFromList(ax1List, "Expenses:Housing:Rent");
    const rentAx2 = renderRowFromList(ax2List, "Expenses:Housing:Rent");
    const rentAx1Restored = renderRowFromList(
      ax1RestoredList,
      "Expenses:Housing:Rent",
    );
    expect(rentAx1.rowElement.props.stacked).toBe(true);
    expect(rentAx2.rowElement.props.stacked).toBe(true);
    expect(rentAx1.rowElement.props.fontScale).toBe(1.786);
    expect(rentAx2.rowElement.props.fontScale).toBe(2.143);

    const stackedTextsAx1 = findAll(rentAx1.rendered, ofType("Text"));
    const stackedTextsAx2 = findAll(rentAx2.rendered, ofType("Text"));
    const stackedTextsRestored = findAll(
      rentAx1Restored.rendered,
      ofType("Text"),
    );
    expect(stackedTextsAx1.map(textOf)).toEqual([
      accountUtil.breakableAccount(bidi.isolateAccountPath("Housing:Rent")),
      "$1,000.00 at market",
      "Price not updated",
    ]);
    expect(new Set(stackedTextsAx1.map((n) => n.props.key)).size).toBe(3);
    expect(new Set(stackedTextsAx2.map((n) => n.props.key)).size).toBe(3);
    stackedTextsAx1.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(stackedTextsAx2[index].props.key).not.toEqual(node.props.key);
      expect(stackedTextsRestored[index].props.key).toEqual(node.props.key);
    });
    expect(rentAx2.rendered.type).toBe("TouchableOpacity");
    expect(rentAx2.rendered.props.key).toBe(undefined);

    // Same-band unstacked transition: large (1) -> XXXL (1.353) -> large (1).
    fontScale = 1;
    const largeList = render(AccountTable, tableProps);
    fontScale = 1.353;
    const xxxlList = render(AccountTable, tableProps);
    fontScale = 1;
    const largeRestoredList = render(AccountTable, tableProps);

    expect(largeList.props.extraData).toBe(1);
    expect(xxxlList.props.extraData).toBe(1.353);
    expect(largeRestoredList.props.extraData).toBe(1);

    const rentLarge = renderRowFromList(largeList, "Expenses:Housing:Rent");
    const rentXxxl = renderRowFromList(xxxlList, "Expenses:Housing:Rent");
    const rentLargeRestored = renderRowFromList(
      largeRestoredList,
      "Expenses:Housing:Rent",
    );
    expect(rentLarge.rowElement.props.stacked).toBe(false);
    expect(rentXxxl.rowElement.props.stacked).toBe(false);
    expect(rentLarge.rowElement.props.fontScale).toBe(1);
    expect(rentXxxl.rowElement.props.fontScale).toBe(1.353);

    const rowTextsLarge = findAll(rentLarge.rendered, ofType("Text"));
    const rowTextsXxxl = findAll(rentXxxl.rendered, ofType("Text"));
    const rowTextsRestored = findAll(
      rentLargeRestored.rendered,
      ofType("Text"),
    );
    expect(rowTextsLarge.map(textOf)).toEqual([
      bidi.isolateAccountPath("Housing:Rent"),
      "$1,000.00 at market",
      "Price not updated",
    ]);
    expect(new Set(rowTextsLarge.map((n) => n.props.key)).size).toBe(3);
    expect(new Set(rowTextsXxxl.map((n) => n.props.key)).size).toBe(3);
    rowTextsLarge.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(rowTextsXxxl[index].props.key).not.toEqual(node.props.key);
      expect(rowTextsRestored[index].props.key).toEqual(node.props.key);
    });
    expect(rentXxxl.rendered.type).toBe("TouchableOpacity");
    expect(rentXxxl.rendered.props.key).toBe(undefined);
  });

  it("keeps AccountTableRow Text keys stable when only label changes at the same fontScale", () => {
    const baseRow = {
      key: "Expenses:Food",
      account: "Expenses:Food",
      label: "Food",
      category: "expenses",
      value: 200,
      depth: 1,
      hasChildren: false,
      expanded: false,
      share: 0.2,
    };
    const renderAt = (label: string, stacked: boolean, scale: number) =>
      findAll(
        AccountTableRow({
          row: baseRow,
          label,
          currency: "USD",
          display: { kind: "money", notes: ["$200.00 at market"] },
          stacked,
          fontScale: scale,
          onToggle: () => undefined,
          onPressAccount: () => undefined,
        }),
        ofType("Text"),
      ).map((node) => node.props.key);

    expect(renderAt("Food", false, 1)).toEqual(
      renderAt("Housing:Rent", false, 1),
    );
    expect(renderAt("Food", true, 2.143)).toEqual(
      renderAt("Housing:Rent", true, 2.143),
    );
  });
});

describe("LedgerFileBrowserScreen live font-scale remeasurement", () => {
  type QueryEntry = {
    name: string;
    path: string;
    type: string;
    size: number;
    sha: string;
  };
  let queryState: {
    data?: { getLedgerDirContent: QueryEntry[] };
    loading: boolean;
    error?: Error;
  } = {
    data: { getLedgerDirContent: [] },
    loading: false,
    error: undefined,
  };
  let canWrite = true;

  const { LedgerFileBrowserScreen } = load(
    "screens/ledger-file-browser-screen/index.tsx",
    {
      "react-native": {
        ...reactNative,
        Alert: { alert() {} },
        BackHandler: { addEventListener: () => ({ remove() {} }) },
        FlatList: "FlatList",
      },
      "expo-router": {
        router: { push() {} },
        useFocusEffect: () => {},
        useNavigation: () => ({
          addListener: () => () => {},
          isFocused: () => true,
        }),
        useScrollToTop: () => {},
      },
      "@apollo/client": {
        useApolloClient: () => ({ query: async () => ({ data: undefined }) }),
      },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@/common/bidi": bidi,
      "@/common/guest/guest-context": { useGuest: () => false },
      "@/common/hooks/use-ledger-access": {
        useLedgerAccess: () => ({ canWrite }),
      },
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string) => key,
        }),
      },
      "@/common/hooks/use-toast": {
        useToast: () => ({ showToast() {} }),
      },
      "@/common/hooks/use-is-here": {
        useIsHere: () => () => true,
      },
      "@/common/theme": partial({
        fontSizes: { sm: 12 },
        gutter: 16,
        relaxLineHeights: dynamicType.relaxLineHeights,
        rowMinHeight: 44,
        rowPaddingVertical: 10,
        sectionHeaderPaddingVertical: 8,
        space: { xs: 4, sm: 8, md: 12, xl: 20 },
        useTheme: () => ({ colorTheme: {} }),
      }),
      "@/common/theme/spacing": { iconActionSize: 44 },
      "@/common/content-column": { contentColumn: {} },
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        directionalIcon: (name: string) => name,
      },
      "@/common/ledger-file-types": {
        isOpenableTextEntry: (entry: { type: string }) => entry.type === "file",
      },
      "@/generated-graphql/graphql": partial({
        useGetLedgerDirContentQuery: () => ({
          ...queryState,
          refetch: async () => undefined,
        }),
        useCreateLedgerFileMutation: () => [
          async () => ({ data: undefined }),
          { loading: false },
        ],
        useDeleteLedgerFileMutation: () => [async () => undefined],
      }),
      "@/components/loading-tile": { LoadingTile: "LoadingTile" },
      "@/components/crossfade": { FadeInView: "FadeInView" },
      "@/components/dashboard-scroll-view": {
        ThemedRefreshControl: "ThemedRefreshControl",
      },
      "@/components/ledger-drawer": {
        LedgerDrawerHeader: "LedgerDrawerHeader",
      },
      "@/components/ledger-guard": {
        useLedgerGuard: () => "qa/mcp-agent-eval",
      },
      "@/components/text-input-modal": { TextInputModal: "TextInputModal" },
      "./utils": ledgerFileBrowserUtils,
      "./folder-list": { FolderList: "FlatList" },
    },
  );

  const flatStyle = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatStyle))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};

  afterEach(() => {
    queryState = {
      data: { getLedgerDirContent: [] },
      loading: false,
      error: undefined,
    };
    canWrite = true;
  });

  it("remounts the subfolder breadcrumb on live large -> AX2, large -> XXXL, and AX1 -> AX2 while preserving the folder stack and create dialog", () => {
    const folderEntry: QueryEntry = {
      name: "qa-20261207-sub",
      path: "qa-20261207-sub",
      type: "dir",
      size: 0,
      sha: "dir-sha",
    };
    queryState = {
      data: { getLedgerDirContent: [folderEntry] },
      loading: false,
      error: undefined,
    };

    const rootTree = render(LedgerFileBrowserScreen, {});
    const rootList = findAll(rootTree, ofType("FlatList"))[0];
    const rowWrapper: Node = rootList.props.renderItem({
      item: folderEntry,
      index: 0,
    });
    const fileRow = rowWrapper.children[0] as Node;
    fileRow.props.onPress();

    // Open the create-file dialog as well to ensure modal state survives live scale updates.
    const header = findAll(rootTree, ofType("LedgerDrawerHeader"))[0];
    header.props.action.onPress();

    queryState = {
      data: {
        getLedgerDirContent: [
          {
            name: "qa-20261207-probe.bean",
            path: "qa-20261207-sub/qa-20261207-probe.bean",
            type: "file",
            size: 12,
            sha: "file-sha",
          },
        ],
      },
      loading: false,
      error: undefined,
    };

    const breadcrumbOf = (tree: Node) =>
      findAll(tree, ofType("Text")).find(
        (node) => node.props.ellipsizeMode === "head",
      );

    fontScale = 1;
    const atLarge = render(LedgerFileBrowserScreen, {});
    fontScale = 2.143;
    const atAx2 = render(LedgerFileBrowserScreen, {});
    fontScale = 1.353;
    const atXxxl = render(LedgerFileBrowserScreen, {});
    fontScale = 1.786;
    const atAx1 = render(LedgerFileBrowserScreen, {});
    fontScale = 2.143;
    const atAx2Again = render(LedgerFileBrowserScreen, {});
    fontScale = 1;
    const restoredLarge = render(LedgerFileBrowserScreen, {});

    const crumbLarge = breadcrumbOf(atLarge)!;
    const crumbAx2 = breadcrumbOf(atAx2)!;
    const crumbXxxl = breadcrumbOf(atXxxl)!;
    const crumbAx1 = breadcrumbOf(atAx1)!;
    const crumbAx2Again = breadcrumbOf(atAx2Again)!;
    const crumbRestored = breadcrumbOf(restoredLarge)!;

    expect(textOf(crumbLarge)).toBe(bidi.isolatePath("qa-20261207-sub"));
    expect(textOf(crumbAx2)).toBe(bidi.isolatePath("qa-20261207-sub"));
    expect(textOf(crumbXxxl)).toBe(bidi.isolatePath("qa-20261207-sub"));
    expect(textOf(crumbAx1)).toBe(bidi.isolatePath("qa-20261207-sub"));
    expect(textOf(crumbRestored)).toBe(bidi.isolatePath("qa-20261207-sub"));

    expect(crumbLarge.props.numberOfLines).toBe(1);
    expect(flatStyle(crumbLarge.props.style).flex).toBe(1);
    expect(flatStyle(crumbAx2.props.style).flex).toBe(1);

    expect(typeof crumbLarge.props.key).toBe("string");
    expect(crumbAx2.props.key).not.toEqual(crumbLarge.props.key);
    expect(crumbXxxl.props.key).not.toEqual(crumbLarge.props.key);
    expect(crumbAx2Again.props.key).not.toEqual(crumbAx1.props.key);
    expect(crumbAx2Again.props.key).toEqual(crumbAx2.props.key);
    expect(crumbRestored.props.key).toEqual(crumbLarge.props.key);

    // FlatList keeps its key (its ledger's and folder's, w23-routine/523) so
    // it stays mounted, and the create dialog stays open across scale changes.
    const listKey = findAll(atLarge, ofType("FlatList"))[0].props.key;
    for (const tree of [atLarge, atAx2, atXxxl, atAx1, restoredLarge]) {
      const list = findAll(tree, ofType("FlatList"))[0];
      expect(list.props.key).toBe(listKey);
      const modal = findAll(tree, ofType("TextInputModal"))[0];
      expect(modal.props.visible).toBe(true);
    }
  });

  it("remounts all three ListEmptyComponent texts and relaxes stateHint lineHeight in empty and error states", () => {
    const emptyTextsOf = (tree: Node) => {
      const list = findAll(tree, ofType("FlatList"))[0];
      return findAll(list.props.ListEmptyComponent, ofType("Text"));
    };

    // Empty state (writable): heading + stateHint + New File button label.
    queryState = {
      data: { getLedgerDirContent: [] },
      loading: false,
      error: undefined,
    };
    canWrite = true;

    fontScale = 1;
    const emptyLarge = render(LedgerFileBrowserScreen, {});
    fontScale = 2.143;
    const emptyAx2 = render(LedgerFileBrowserScreen, {});
    fontScale = 1;
    const emptyRestored = render(LedgerFileBrowserScreen, {});

    const largeNodes = emptyTextsOf(emptyLarge);
    const ax2Nodes = emptyTextsOf(emptyAx2);
    const restoredNodes = emptyTextsOf(emptyRestored);

    expect(largeNodes.map(textOf)).toEqual([
      "ledgerEmpty",
      "ledgerEmptyHint",
      "ledgerCreateFile",
    ]);
    expect(ax2Nodes.map(textOf)).toEqual(largeNodes.map(textOf));
    expect(new Set(largeNodes.map((node) => node.props.key)).size).toBe(3);
    expect(new Set(ax2Nodes.map((node) => node.props.key)).size).toBe(3);
    largeNodes.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(ax2Nodes[index].props.key).not.toEqual(node.props.key);
      expect(restoredNodes[index].props.key).toEqual(node.props.key);
    });

    // Fixed lineHeight: 18 on stateHint holds at 1x and relaxes above 1x.
    expect(flatStyle(largeNodes[1].props.style).lineHeight).toBe(18);
    expect(flatStyle(ax2Nodes[1].props.style).lineHeight).toBe(undefined);
    expect(flatStyle(restoredNodes[1].props.style).lineHeight).toBe(18);

    // Load-error state: heading + refresh hint (no New File button).
    queryState = {
      data: undefined,
      loading: false,
      error: new Error("network"),
    };

    fontScale = 1;
    const errLarge = render(LedgerFileBrowserScreen, {});
    fontScale = 1.786;
    const errAx1 = render(LedgerFileBrowserScreen, {});
    fontScale = 2.143;
    const errAx2 = render(LedgerFileBrowserScreen, {});
    fontScale = 1;
    const errRestored = render(LedgerFileBrowserScreen, {});

    const errLargeNodes = emptyTextsOf(errLarge);
    const errAx1Nodes = emptyTextsOf(errAx1);
    const errAx2Nodes = emptyTextsOf(errAx2);
    const errRestoredNodes = emptyTextsOf(errRestored);

    expect(errLargeNodes.map(textOf)).toEqual([
      "ledgerLoadError",
      "ledgerRefreshHint",
    ]);
    expect(new Set(errLargeNodes.map((node) => node.props.key)).size).toBe(2);
    errLargeNodes.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(errAx1Nodes[index].props.key).not.toEqual(node.props.key);
      expect(errAx2Nodes[index].props.key).not.toEqual(
        errAx1Nodes[index].props.key,
      );
      expect(errRestoredNodes[index].props.key).toEqual(node.props.key);
    });
    expect(flatStyle(errLargeNodes[1].props.style).lineHeight).toBe(18);
    expect(flatStyle(errAx2Nodes[1].props.style).lineHeight).toBe(undefined);
    expect(flatStyle(errRestoredNodes[1].props.style).lineHeight).toBe(18);
  });
});

describe("BudgetGroupCard live font-scale remeasurement", () => {
  type ActualsState = {
    series: {
      date: string;
      actual: number;
      budget: number;
      actualExact?: string;
      budgetExact?: string;
    }[];
    loading: boolean;
    error: Error | undefined;
    stale: boolean;
    settled: boolean;
  };
  let actualsState: ActualsState = {
    series: [
      {
        date: "2026-12-01",
        actual: 120,
        budget: 500,
        actualExact: "120.00",
        budgetExact: "500.00",
      },
    ],
    loading: false,
    error: undefined,
    stale: false,
    settled: true,
  };
  let statsState = {
    budgetExact: "500.00",
    actualExact: "120.00" as string | null,
    varianceExact: "-380.00" as string | null,
    progressPercent: 24 as number | null,
    startsOn: null as string | null,
    status: "under" as "under" | null,
    favorable: true,
    unjudged: false,
    notInTotal: ["Not in total: 25.00 EUR"],
  };

  const { BudgetGroupCard } = load(
    "screens/budget-screen/components/budget-group-card.tsx",
    {
      "react-native": reactNative,
      "@/common/bidi": bidi,
      "@/common/date-format": { formatLedgerDate: (d: string) => d },
      "@/components/crossfade": { FadeInView: "FadeInView" },
      "@/common/theme": partial({
        fontSizes: { xs: 12, md: 15, lg: 17 },
        fontWeights: { medium: "500" },
        gutter: 16,
        prefersStackedLayout: dynamicType.prefersStackedLayout,
        space: { xxs: 2, xs: 4, sm: 8, md: 12 },
        useTheme: () => ({ colorTheme: {} }),
      }),
      "@/common/theme/spacing": { iconActionSize: 44 },
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string) =>
            ({
              budgetUpdate: "Update Budget",
              budgetLoadFailed: "Couldn't load budget actuals.",
              budget: "Budget",
              budgetActual: "Actual",
              budgetVariance: "Variance",
              budgetIntervalMonthly: "Monthly",
              budgetStatusBelowTarget: "Below target",
            })[key] ?? key,
          locale: "en",
        }),
      },
      "@/common/number-utils": {
        formatMoneyWithCurrency: (v: string, c: string) => `${v} ${c}`,
        formatSignedMoneyWithCurrency: (v: string, c: string) => `${v} ${c}`,
      },
      "@/components": {
        AmountText: "AmountText",
        DashboardCard: "DashboardCard",
        StaleDataBanner: "StaleDataBanner",
      },
      "@/components/loading-tile": { LoadingTile: "LoadingTile" },
      "@/common/d3/budget-bar-chart-d3": {
        BudgetBarChartD3: "BudgetBarChartD3",
        LEGEND_HEIGHT: 24,
      },
      "@/common/hooks/use-today": { useToday: () => "2026-12-07" },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDates: () => new Map(),
      },
      "@/common/account-close-dates": {
        budgetEndsOn: () => undefined,
        budgetHasEnded: () => false,
      },
      "@/screens/budget-screen/hooks/use-budget-actuals": {
        useBudgetActuals: () => actualsState,
      },
      "@/screens/budget-screen/selectors/budget-selectors": {
        groupDirection: () => "expense",
        budgetDisplayScale: () => 2,
      },
      "@/screens/budget-screen/selectors/select-budget-card-stats": {
        selectBudgetCardStats: () => statsState,
        selectBudgetedPeriods: () => [true],
        selectPointFavorability: () => [true],
        statusTone: (stats: { favorable: boolean }) => stats.favorable,
      },
      "@/screens/budget-screen/selectors/budget-labels": {
        budgetChartSummary: () => "chart summary",
        intervalLabelKey: () => "budgetIntervalMonthly",
        periodAxisLabel: (d: string) => d,
        timeWindowEnd: () => undefined,
        STATUS_LABEL_KEYS: { under: "budgetStatusBelowTarget" },
      },
      "@/common/d3/axis-year-marks": {
        withYearMarks: (labels: string[]) => labels,
      },
      "@/screens/budget-screen/components/budget-history-rows": {
        BudgetHistoryRows: "BudgetHistoryRows",
      },
      "@/screens/budget-screen/components/budget-meter": {
        BudgetMeter: "BudgetMeter",
      },
      "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
      "@/common/balance-display": {
        notInTotalNotes: (items: string[]) => items,
      },
    },
  );

  const sampleGroup = {
    account: "Expenses:Food",
    currency: "USD",
    interval: "monthly",
    budgetHistory: [],
  };

  afterEach(() => {
    actualsState = {
      series: [
        {
          date: "2026-12-01",
          actual: 120,
          budget: 500,
          actualExact: "120.00",
          budgetExact: "500.00",
        },
      ],
      loading: false,
      error: undefined,
      stale: false,
      settled: true,
    };
    statsState = {
      budgetExact: "500.00",
      actualExact: "120.00",
      varianceExact: "-380.00",
      progressPercent: 24,
      startsOn: null,
      status: "under",
      favorable: true,
      unjudged: false,
      notInTotal: ["Not in total: 25.00 EUR"],
    };
  });

  it("remounts updateText and notInTotal on same-band large -> XXXL and AX1 -> AX2 changes while keeping card, button, chart, and history mounted", () => {
    const updated: unknown[] = [];
    const props = {
      group: sampleGroup,
      ledgerId: "qa/mcp-agent-eval",
      onUpdate: (group: unknown) => updated.push(group),
    };

    const textMatching = (tree: Node, label: string) =>
      findAll(tree, ofType("Text")).find((node) => textOf(node) === label);

    fontScale = 1;
    const atLarge = render(BudgetGroupCard, props);
    fontScale = 1.353;
    const atXxxl = render(BudgetGroupCard, props);
    fontScale = 1.786;
    const atAx1 = render(BudgetGroupCard, props);
    fontScale = 2.143;
    const atAx2 = render(BudgetGroupCard, props);
    fontScale = 1;
    const restored = render(BudgetGroupCard, props);

    for (const label of ["Update Budget", "Not in total: 25.00 EUR"]) {
      const nLarge = textMatching(atLarge, label)!;
      const nXxxl = textMatching(atXxxl, label)!;
      const nAx1 = textMatching(atAx1, label)!;
      const nAx2 = textMatching(atAx2, label)!;
      const nRestored = textMatching(restored, label)!;

      expect(Boolean(nLarge)).toBe(true);
      expect(typeof nLarge.props.key).toBe("string");
      expect(nXxxl.props.key).not.toEqual(nLarge.props.key);
      expect(nAx1.props.key).not.toEqual(nXxxl.props.key);
      expect(nAx2.props.key).not.toEqual(nAx1.props.key);
      expect(nRestored.props.key).toEqual(nLarge.props.key);
    }

    // Card, update button, chart, and history rows stay unkeyed so expansion
    // state and press handlers survive live scale transitions.
    for (const tree of [atLarge, atXxxl, atAx1, atAx2, restored]) {
      expect(tree.props.key).toBe(undefined);
      const updateButton = findAll(tree, ofType("TouchableOpacity"))[0];
      expect(updateButton.props.key).toBe(undefined);
      const chart = findAll(tree, ofType("BudgetBarChartD3"))[0];
      expect(chart.props.key).toBe(undefined);
      const history = findAll(tree, ofType("BudgetHistoryRows"))[0];
      expect(history.props.key).toBe(undefined);
    }

    findAll(atAx2, ofType("TouchableOpacity"))[0].props.onPress();
    expect(updated).toEqual([sampleGroup]);
  });

  it("remounts errorText on live fontScale changes when actuals fail to load", () => {
    actualsState = {
      series: [],
      loading: false,
      error: new Error("timeout"),
      stale: false,
      settled: false,
    };
    const props = {
      group: sampleGroup,
      ledgerId: "qa/mcp-agent-eval",
    };

    const errorOf = (tree: Node) =>
      findAll(tree, ofType("Text")).find(
        (node) => textOf(node) === "Couldn't load budget actuals.",
      );

    fontScale = 1;
    const atLarge = errorOf(render(BudgetGroupCard, props))!;
    fontScale = 1.353;
    const atXxxl = errorOf(render(BudgetGroupCard, props))!;
    fontScale = 1.786;
    const atAx1 = errorOf(render(BudgetGroupCard, props))!;
    fontScale = 2.143;
    const atAx2 = errorOf(render(BudgetGroupCard, props))!;
    fontScale = 1;
    const restored = errorOf(render(BudgetGroupCard, props))!;

    expect(Boolean(atLarge)).toBe(true);
    expect(typeof atLarge.props.key).toBe("string");
    expect(atXxxl.props.key).not.toEqual(atLarge.props.key);
    expect(atAx2.props.key).not.toEqual(atAx1.props.key);
    expect(restored.props.key).toEqual(atLarge.props.key);
  });

  // w23-routine/419: Yoga caches the basis of a stat whose style fixes it
  // (`flex: 1` means 0), and React Native restyles a kept node without clearing
  // it. Laid out in the AX2 column, a stat came back to the row with its height
  // (about 60 pt) as its basis. After a live AX2 → large change the kept Budget
  // and Actual took 128 pt each, and a Variance mounted later (LY → 1Y) got 68
  // pt and read "-" over "$100.00" until the app was relaunched. A stat sized
  // by its content is measured again at every layout (w23-routine/586), so the
  // kept nodes are safe as long as no size gives them a basis.
  it("sizes the stats by their content at every size, and keeps their nodes", () => {
    const props = { group: sampleGroup, ledgerId: "qa/mcp-agent-eval" };
    // The row whose stats hold the Variance label.
    const statsRow = (tree: Node) =>
      findAll(tree, ofType("View")).find((row) =>
        row.children.some(
          (stat) =>
            typeof stat !== "string" &&
            stat.children.some(
              (label) =>
                typeof label !== "string" && textOf(label) === "Variance",
            ),
        ),
      )!;
    const styleOf = (node: Node) =>
      Object.assign({}, ...[node.props.style].flat().filter(Boolean));
    for (const [scale, direction] of [
      [1, "row"],
      [1.353, "row"],
      [1.786, "column"],
      [2.143, "column"],
      [1, "row"],
    ] as const) {
      fontScale = scale;
      const row = statsRow(render(BudgetGroupCard, props));
      expect(styleOf(row).flexDirection).toBe(direction);
      expect(row.props.key).toBe(undefined);
      expect(row.children.length).toBe(3);
      for (const stat of row.children as Node[]) {
        expect(styleOf(stat).flex).toBe(undefined);
        expect(styleOf(stat).flexBasis).toBe(undefined);
        expect(stat.props.key).toBe(undefined);
      }
    }
  });

  // w23-routine/382: one middle-ellipsized line at the default size, and two
  // unbreakable lines at AX2 that split "Expenses:Entertainm" / "ent:Streaming".
  it("draws the title wrapped at its colons on up to three lines at every size", () => {
    for (const scale of [1, 2.143]) {
      fontScale = scale;
      const tree = render(BudgetGroupCard, {
        group: { ...sampleGroup, account: "Expenses:Entertainment:Streaming" },
        ledgerId: "qa/mcp-agent-eval",
        onUpdate: () => {},
      });
      const title = findAll(tree, ofType("Text")).find((node) =>
        String(node.props.key).startsWith("account-"),
      )!;
      expect(title.props.numberOfLines).toBe(3);
      expect(title.props.ellipsizeMode).toBe("head");
      expect(textOf(title)).toBe(
        ["Expenses:", "Entertainment:", "Streaming"].join("​"),
      );
      // The title is its own VoiceOver stop: it reads the account without
      // the breaks (w23-routine/414).
      expect(title.props.accessibilityLabel).toBe(
        "Expenses:Entertainment:Streaming",
      );
      expect(brokenLabels(tree)).toEqual([]);
    }
  });
});

describe("Home BudgetCard live font-scale remeasurement", () => {
  const pushed: unknown[] = [];
  const sampleRows = [
    {
      account: "Expenses:Food",
      shortAccount: "Food",
      currency: "USD",
      actual: 120,
      budget: 500,
      actualExact: "120.00",
      budgetExact: "500.00",
      scale: 2,
      progressPercent: 24,
      favorable: true,
      unjudged: false,
      notInTotal: ["Not in total: 25.00 EUR", "Not in total: 10.00 GBP"],
    },
    {
      account: "Expenses:Entertainment:Streaming",
      shortAccount: "Entertainment:Streaming",
      currency: "USD",
      actual: 0,
      budget: 20,
      actualExact: "0.00",
      budgetExact: "20.00",
      scale: 2,
      progressPercent: 0,
      favorable: true,
      unjudged: false,
      notInTotal: [],
    },
  ];

  const { BudgetCard } = load(
    "screens/home-screen/components/budget-card.tsx",
    {
      "react-native": reactNative,
      "../selectors/budget-panel-empty": {
        budgetPanelEmptyKey: () => "budgetPanelEmpty",
      },
      "@/common/bidi": bidi,
      "./home-skeletons": { BudgetSkeleton: "BudgetSkeleton" },
      "@/common/apollo/card-load-state": {
        selectCardLoadState: () => "ready",
      },
      "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
      "@/components/whole-words": { WholeWords: "WholeWords" },
      "expo-router": {
        useRouter: () => ({ push: (arg: unknown) => pushed.push(arg) }),
      },
      "@/common/theme": partial({
        fontSizes: { xs: 12, sm: 13, md: 15 },
        prefersStackedLayout: dynamicType.prefersStackedLayout,
        space: { xs: 4, sm: 8, md: 12 },
      }),
      "@/common/hooks/use-theme-style": themeHooks,
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string) => key,
          locale: "en",
        }),
      },
      "@/common/number-utils": {
        formatMoneyWithCurrency: (v: string, c: string) => `${v} ${c}`,
        formatSignedMoneyWithCurrency: (v: string, c: string) => `${v} ${c}`,
      },
      "@/components": {
        AmountText: "AmountText",
        DashboardCard: "DashboardCard",
      },
      "@/components/crossfade": { FadeInView: "FadeInView" },
      "@/screens/budget-screen/components/budget-meter": {
        BudgetMeter: "BudgetMeter",
      },
      "@/common/balance-display": {
        notInTotalNotes: (items: string[]) => items,
      },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDates: () => new Map(),
      },
      "@/common/account-close-dates": { closedBefore: () => false },
      "@/common/hooks/use-today": { useToday: () => "2026-12-07" },
      "@/screens/budget-screen/hooks/use-budget-groups": {
        useBudgetGroups: () => ({
          groups: [],
          loaded: true,
          loading: false,
          error: undefined,
          refetch: () => {},
        }),
      },
      "@/screens/budget-screen/budget-focus": budgetFocus,
      "@/screens/home-screen/hooks/use-budget-panel": {
        useBudgetPanel: () => ({
          rows: sampleRows,
          loading: false,
          failed: false,
          retry: () => {},
        }),
      },
      "@/screens/home-screen/selectors/select-budget-panel": {
        budgetPanelRowAccessibilityValue: () => "120 / 500",
      },
      "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
      "@/common/guest/guest-context": { useGuest: () => null },
    },
  );

  afterEach(() => {
    pushed.length = 0;
  });

  it("remounts notInTotal notes with distinct fontScale keys while keeping row TouchableOpacity mounted", () => {
    const notesOf = (tree: Node) =>
      findAll(tree, ofType("Text")).filter((node) =>
        textOf(node).startsWith("Not in total:"),
      );
    const rowOf = (tree: Node) =>
      findAll(tree, ofType("TouchableOpacity")).find(
        (node) => node.props.testID === "budget-row-Expenses:Food-USD",
      )!;

    fontScale = 1;
    const atLarge = render(BudgetCard, { ledgerId: "qa/mcp-agent-eval" });
    fontScale = 1.353;
    const atXxxl = render(BudgetCard, { ledgerId: "qa/mcp-agent-eval" });
    fontScale = 1.786;
    const atAx1 = render(BudgetCard, { ledgerId: "qa/mcp-agent-eval" });
    fontScale = 2.143;
    const atAx2 = render(BudgetCard, { ledgerId: "qa/mcp-agent-eval" });
    fontScale = 1;
    const restored = render(BudgetCard, { ledgerId: "qa/mcp-agent-eval" });

    const largeNotes = notesOf(atLarge);
    const xxxlNotes = notesOf(atXxxl);
    const ax1Notes = notesOf(atAx1);
    const ax2Notes = notesOf(atAx2);
    const restoredNotes = notesOf(restored);

    expect(largeNotes.map(textOf)).toEqual([
      "Not in total: 25.00 EUR",
      "Not in total: 10.00 GBP",
    ]);
    expect(new Set(largeNotes.map((n) => n.props.key)).size).toBe(2);
    expect(new Set(ax2Notes.map((n) => n.props.key)).size).toBe(2);

    largeNotes.forEach((node, index) => {
      expect(typeof node.props.key).toBe("string");
      expect(xxxlNotes[index].props.key).not.toEqual(node.props.key);
      expect(ax2Notes[index].props.key).not.toEqual(ax1Notes[index].props.key);
      expect(restoredNotes[index].props.key).toEqual(node.props.key);
    });

    // Row TouchableOpacity keeps its stable account::currency key across scales.
    for (const tree of [atLarge, atXxxl, atAx1, atAx2, restored]) {
      expect(rowOf(tree).props.key).toBe("Expenses:Food::USD");
    }
    // The row opens Budget at its own card (w23-routine/373).
    rowOf(atAx2).props.onPress();
    expect(pushed).toEqual([
      {
        pathname: "/budget",
        params: { account: "Expenses:Food", currency: "USD" },
      },
    ]);
    // See all names no budget and opens the list at its top.
    findAll(atAx2, ofType("DashboardCard"))[0].props.onSeeAll();
    expect(pushed[1]).toEqual({ pathname: "/budget" });
  });

  // w23-routine/382: one tail-cut line at every size read
  // "Entertainment:Streami…" at AX2. The row wraps it at its colons, as the
  // Budget card does, and still names and opens the whole account.
  it("draws a row's account wrapped at its colons on up to three lines", () => {
    for (const scale of [1, 2.143]) {
      fontScale = scale;
      const tree = render(BudgetCard, { ledgerId: "qa/mcp-agent-eval" });
      const row = findAll(tree, ofType("TouchableOpacity")).find(
        (node) =>
          node.props.testID ===
          "budget-row-Expenses:Entertainment:Streaming-USD",
      )!;
      const [account] = findAll(row, ofType("Text")).filter((node) =>
        String(node.props.key).startsWith("account-"),
      );
      expect(account.props.numberOfLines).toBe(3);
      expect(account.props.ellipsizeMode).toBe("head");
      expect(textOf(account)).toBe(["Entertainment:", "Streaming"].join("​"));
      expect(row.props.accessibilityLabel).toBe(
        "Expenses:Entertainment:Streaming",
      );
      expect(brokenLabels(row)).toEqual([]);
      row.props.onPress();
    }
    expect(pushed[0]).toEqual({
      pathname: "/budget",
      params: { account: "Expenses:Entertainment:Streaming", currency: "USD" },
    });
  });

  // w23-routine/591: at xxxLarge two rial amounts took the whole row and the
  // budget had no name. The row wraps, the account asks for its longest word,
  // and no size gives a child a fixed basis, so the kept nodes are safe as on
  // the Budget card (w23-routine/419, /586).
  it("wraps the amounts under an account they leave no room for", () => {
    const styleOf = (node: Node) =>
      Object.assign({}, ...[node.props.style].flat().filter(Boolean));
    for (const [scale, direction, wrap] of [
      [1, "row", "wrap"],
      [1.353, "row", "wrap"],
      [1.786, "column", "nowrap"],
      [2.143, "column", "nowrap"],
      [1, "row", "wrap"],
    ] as const) {
      fontScale = scale;
      const tree = render(BudgetCard, { ledgerId: "qa/mcp-agent-eval" });
      const headers = findAll(tree, (node) =>
        node.children.some((child) => (child as Node).type === "WholeWords"),
      );
      expect(headers.length).toBe(2);
      for (const header of headers) {
        expect(styleOf(header).flexDirection).toBe(direction);
        expect(styleOf(header).flexWrap).toBe(wrap);
        expect(header.props.key).toBe(undefined);
        const [label, amounts] = header.children as Node[];
        const [account] = label.children as Node[];
        expect(label.props.text).toBe(account.props.accessibilityLabel);
        for (const style of [label.props.style, styleOf(account)]) {
          expect(style.flex).toBe(undefined);
          expect(style.flexBasis).toBe(undefined);
        }
        expect(amounts.type).toBe("AmountText");
        expect(styleOf(amounts).textAlign).toBe("right");
      }
    }
  });
});

// New Transaction's own posting row. Its labels' keys are pinned with the
// screen's entry in KEYED_TEXTS below.
describe("New Transaction PostingRow live font-scale remeasurement", () => {
  const { PostingRow } = load(
    "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    {
      "react-native": { ...reactNative, TextInput: "TextInput" },
      "react-native-gesture-handler": { Swipeable: "Swipeable" },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "@/common/bidi": bidi,
      "@/common/hooks": partial({ useThemeStyle: themeHooks.useThemeStyle }),
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
      },
      "@/common/rtl": partial({
        LEADING_TEXT_ALIGN: "left",
        isRtlLayout: () => false,
        trailingInputTextAlign: () => "right",
      }),
      "@/common/theme": partial({
        fontSizes: { xs: 12, sm: 13, lg: 17 },
        fontWeights: { regular: "400", medium: "500" },
        amountStyle: {},
        amountMaxFontSizeMultiplier: 1.5,
        prefersStackedLayout: dynamicType.prefersStackedLayout,
        useTheme: () => ({ colorTheme: {} }),
      }),
      "@/common/theme/spacing": { iconActionSize: 44 },
      "./postings-utils": postingsUtils,
      "./amount-reading-note": { AmountReadingNote: "AmountReadingNote" },
    },
    "exports.PostingRow = PostingRow;",
  );

  // w23-routine/421: Yoga caches the account button's flex basis, and React
  // Native restyles a kept node without clearing it. Laid out in the AX2
  // column, the button came back to the row with its three-line height as its
  // basis instead of 0. After a live AX2 → large change, a long account beside
  // a 15-digit amount kept a basis wider than the room left, so the amount sat
  // 38 pt right and the "auto" switch was cut to "au" until the form closed.
  it("gives the account button a new node when the row stacks or unstacks, and keeps the amount field", () => {
    const account = "Expenses:QaProbe:Groceries:Weekly";
    const props = {
      posting: postingsUtils.makePosting({
        id: "p2",
        account,
        amountInput: "123456789012.3",
      }),
      index: 1,
      isLast: true,
      canRemove: true,
      currency: "USD",
      minorUnits: 2,
      commaDecimal: false,
      onPickAccount: () => {},
      onChangeAmount: () => {},
      onChooseReading: () => {},
      onToggleAuto: () => {},
      onRemove: () => {},
      locked: false,
    };
    const rows = [1, 1.353, 1.786, 2.143, 1].map((scale) => {
      fontScale = scale;
      const row = render(PostingRow, props).children[0] as Node;
      const [button, amount] = row.children as Node[];
      expect(button.props.accessibilityLabel).toBe(account);
      return { button, amount };
    });
    const [large, xxxl, ax1, ax2, restored] = rows.map(
      ({ button }) => button.props.key,
    );

    expect(typeof large).toBe("string");
    expect(ax1).not.toEqual(xxxl);
    expect(restored).toBe(large);
    // Inside a band the button stays; only its label remounts.
    expect(xxxl).toBe(large);
    expect(ax2).toBe(ax1);
    // The amount controls stay the button's unkeyed sibling at every size, so
    // React keeps the field, with a half-typed amount and its focus, through
    // the button's remount.
    for (const { amount } of rows) {
      expect(amount.props.key).toBe(undefined);
      const inputs = findAll(amount, ofType("TextInput"));
      expect(inputs.length).toBe(1);
      expect(inputs[0].props.key).toBe(undefined);
      expect(inputs[0].props.value).toBe("123456789012.3");
    }
  });
});

// Home's lower cards (w21/015): Spending's subtitle, Budget's rows and empty
// line, and Latest Updates' rows clipped or left blank bands after a live
// text-size change. The Files rows and the Reports note (w22/008) did the same.
// Checked on the source, like the file editor above: these screens run queries
// this runner cannot execute.
const KEYED_TEXTS: [string, string[]][] = [
  [
    "screens/home-screen/components/spending-card.tsx",
    // The subtitle, the empty text or the totals under the bars (w21/418), and
    // the two "not in total" notes: this month's and last month's (w21/263).
    [
      "{styles.subtitle}",
      "{styles.empty}",
      "{styles.totals}",
      "{styles.note}",
      "{styles.note}",
    ],
  ],
  [
    "screens/home-screen/components/budget-card.tsx",
    ["{styles.account}", "{styles.notInTotal}", "{styles.emptyText}"],
  ],
  [
    "screens/home-screen/components/feed-card.tsx",
    // The commit message under a ledger row is a second metaText (w21/599).
    // Its last line is hidden under a spinner while the row opens.
    [
      "{styles.title}",
      "{styles.metaText}",
      "{[styles.metaText, showsSpinner && styles.hidden]}",
    ],
  ],
  [
    // A file row's name and dimmed note (w22/008), plus the subfolder
    // breadcrumb and ListEmptyComponent heading, hint, and New File label
    // (w23-routine/272).
    "screens/ledger-file-browser-screen/index.tsx",
    [
      "{styles.rowLabel}",
      "{styles.rowNote}",
      "{styles.breadcrumbText}",
      "{error ? styles.errorText : styles.emptyText}",
      "{styles.stateHint}",
      "{styles.emptyActionText}",
    ],
  ],
  // "Showing through <month>…" under the range pills (w22/008).
  ["screens/reports-screen/reports-screen.tsx", ["{styles.anchorNote}"]],
  // ChartPlaceholder (w23-routine/247) and every chart legend entry (w22/008)
  // live here.
  [
    "common/d3/chart-chrome.tsx",
    ["{styles.placeholderText}", "{styles.legendText}"],
  ],
  // A Budget card: the account title (keyed since w21/027), the Update Budget
  // action, the interval and currency chips, the starts-on and status chips,
  // the Budget / Actual / Variance labels (w22/018), the meter's percent
  // (w23-routine/315), and the multi-currency omission note and actuals
  // load-failure message (w23-routine/273). Their amounts are AmountText,
  // keyed itself.
  [
    "screens/budget-screen/components/budget-group-card.tsx",
    [
      "{[styles.account, stacked && styles.accountStacked]}",
      "{styles.updateText}",
      "{styles.badgeText}",
      "{styles.badgeText}",
      "{styles.statusText}",
      "{styles.statusText}",
      "{styles.statLabel}",
      "{styles.statLabel}",
      "{styles.statLabel}",
      "{styles.percent}",
      "{styles.notInTotal}",
      "{styles.errorText}",
    ],
  ],
  // The "N entries" toggle and each entry's date and interval (w22/018).
  [
    "screens/budget-screen/components/budget-history-rows.tsx",
    ["{styles.toggleText}", "{styles.date}", "{styles.interval}"],
  ],
  // The merchant detail header (w22/019), empty state, and loading-more footer
  // (w23-routine/268). Its totals are AmountText; the "… scheduled", "… at
  // the recorded rates" and "… as paid" sentences under them are Text in the
  // date line's style (w23-routine/406, /450). Its load failures are
  // CardLoadFailure's message now (w23-routine/356), keyed there with its Try
  // again.
  [
    "screens/merchant-detail-screen/merchant-detail-screen.tsx",
    [
      "{styles.payeeName}",
      "{styles.count}",
      "{styles.chipText}",
      "{styles.dateRange}",
      "{styles.dateRange}",
      "{styles.dateRange}",
      "{styles.dateRange}",
      "{styles.toggleTitle}",
      "{styles.toggleHelper}",
      "{styles.emptyTitle}",
      "{styles.emptyMessage}",
      "{styles.loadingFooterText}",
    ],
  ],
  // Notifications: the two section titles, the ledger-error rows, the healthy
  // and no-changes lines, Show more, every commit row and Show older (w22/020).
  [
    "screens/notifications-screen/notifications-screen.tsx",
    [
      "{styles.errorMessage}",
      "{styles.errorHint}",
      "{styles.errorLocation}",
      "{styles.sectionHeader}",
      "{styles.sectionHeader}",
      "{styles.emptyText}",
      "{styles.emptyText}",
      "{styles.showMoreText}",
      "{styles.changeMessage}",
      "{styles.changeMeta}",
      "{styles.olderText}",
      // Its first load (w23-routine/529).
      "{styles.sectionHeader}",
    ],
  ],
  // Commit detail: the summary, the three section labels, the stats, the file
  // rows, Show more and every diff line (w22/020).
  [
    "screens/commit-detail-screen/commit-detail-screen.tsx",
    [
      "{styles.diffText}",
      "{styles.emptyText}",
      "{styles.emptyText}",
      "{styles.messageLine}",
      "{styles.messageBody}",
      "{styles.metaLine}",
      "{styles.sectionLabel}",
      "{styles.sectionLabel}",
      "{styles.sectionLabel}",
      "{styles.additions}",
      "{styles.deletions}",
      "{styles.fileName}",
      "{styles.fileStats}",
      "{styles.fileStatus}",
      "{styles.showMoreText}",
    ],
  ],
  // Settings: a row's title, subtitle and content, the section titles and the
  // secondary button (w22/021).
  [
    "screens/setting/list-item.tsx",
    [
      "{destructive ? styles.titleDestructive : styles.title}",
      "{styles.secondaryText}",
      "{styles.secondaryText}",
      "{styles.title}",
      "{styles.text}",
    ],
  ],
  // The Invite Friends block above Settings (w22/021).
  [
    "screens/referral-screen/components/invite-section.tsx",
    ["{styles.title}", "{styles.summary}"],
  ],
  // Transaction detail: the tag and link chip (one component since
  // w23-routine/347), the hero's payee, note, date and badges, the error and
  // plugin-copy notices, both section titles, the Details rows and the source
  // and empty states (w22/022). Its amount is AmountText.
  [
    "screens/transaction-detail-screen/transaction-detail-screen.tsx",
    [
      "{styles.chipText}",
      "{styles.sourceSlice}",
      "{styles.stateText}",
      "{styles.stateText}",
      "{styles.heroTitle}",
      "{styles.heroSubtitle}",
      "{styles.heroDate}",
      "{styles.statusText}",
      "{styles.noteText}",
      "{styles.errorText}",
      "{styles.errorAction}",
      "{styles.errorAction}",
      "{styles.copyNoticeText}",
      "{styles.sectionTitle}",
      "{styles.sectionTitle}",
      "{styles.metadataLabel}",
      "{styles.metadataLabel}",
      "{styles.metadataLabel}",
      "{styles.metadataLine}",
    ],
  ],
  // The Entry Context card on that screen (w22/022).
  [
    "screens/transactions-screen/entry-context/index.tsx",
    [
      "{[styles.contextLocation,styles.staleNote]}",
      "{styles.contextLocation}",
      "{styles.emptyStateText}",
      "{styles.contextHeaderText}",
      "{styles.sectionTitle}",
      "{styles.sourceText}",
    ],
  ],
  // Its Balances before / after sections (w22/022).
  [
    "screens/transactions-screen/entry-context/balance-section.tsx",
    ["{styles.balanceSectionHeaderText}", "{styles.balanceAccount}"],
  ],
  // Account detail: the path, its closed mark (w23-routine/345), the
  // Transactions title and the footer notes (w22/023). The totals and amounts
  // are AmountText.
  [
    "screens/account-detail-screen/account-detail-screen.tsx",
    [
      "{styles.accountPath}",
      "{styles.closedMark}",
      "{styles.sectionTitle}",
      "{styles.footerText}",
      "{styles.footerText}",
      // Its first load (w23-routine/529).
      "{styles.accountPath}",
      "{styles.sectionTitle}",
    ],
  ],
  // The Balance card's caption, shared by the account detail only (w22/023).
  [
    "components/balance-chart-card/index.tsx",
    ["{[styles.captionText, { color: theme.black80 }]}"],
  ],
  // The line chart's scrub label, label and placeholder, shared with Home
  // (w22/023).
  [
    "common/d3/interactive-line-chart.tsx",
    ["{styles.scrubLabel}", "{styles.label}", "{styles.placeholderText}"],
  ],
  // An entry row's payee, badges, detail and not-in-total lines (w22/023).
  [
    "screens/account-detail-screen/components/account-entry-row.tsx",
    [
      "{styles.title}",
      "{styles.typeBadgeText}",
      "{styles.badgeText}",
      "{styles.typeBadgeText}",
      "{styles.detail}",
      "{styles.balance}",
    ],
  ],
  // The empty and error message of an account's journal (w22/023).
  [
    "screens/account-detail-screen/components/account-journal-empty.tsx",
    ["{styles.stateText}"],
  ],
  // Open Account: the header's Done, the field label, the prefix, the name
  // preview and the Currency and Open date rows (w22/024).
  [
    "screens/open-account-screen/open-account-screen.tsx",
    [
      "{[styles.doneButton, !canSubmit && styles.doneButtonDisabled]}",
      "{styles.fieldLabel}",
      "{styles.prefixText}",
      "{styles.preview}",
      "{styles.label}",
      "{styles.value}",
      "{styles.label}",
      "{styles.value}",
    ],
  ],
  // Add Budget: the header's Done, a form row's label and value (the Account
  // row's wrapping since w23-routine/410), the Amount label and the two help
  // lines (w22/024).
  [
    "screens/add-budget-screen/add-budget-screen.tsx",
    [
      "{[styles.doneButton, !canSubmit && styles.doneButtonDisabled]}",
      "{[styles.label, wraps && styles.accountLabel]}",
      // The chosen account (`AccountText`), or the value.
      "{valueStyle}",
      "{valueStyle}",
      "{styles.label}",
      "{styles.help}",
      "{styles.help}",
    ],
  ],
  // New Transaction: the header's Done, a posting's account (keyed since
  // w21/029), sign and Auto tag, Add posting and the Remainder label (w22/024),
  // and the note that a receipt's currency was not read (w3-routine/697).
  [
    "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    [
      "{[styles.doneButton, (!canSave || saving || metaFailed) && styles.doneButtonDisabled]}",
      // The account (`AccountText`), or its placeholder.
      "{styles.postingAccount}",
      "{[styles.postingAccount, styles.postingAccountPlaceholder]}",
      "{[styles.signToggleText, { color: amountColor }]}",
      "{[styles.postingAutoTag, autoToggle.selected && styles.postingAutoTagActive]}",
      "{styles.addPostingText}",
      "{styles.balanceLabel}",
      "{styles.currencyNote}",
    ],
  ],
  // The Date / Payee / Narration rows of New Transaction, shared with the
  // transaction filters (w22/024).
  [
    "screens/multi-postings-transaction/list-item.tsx",
    [
      "{[styles.title, { minHeight: CAPTION_LINE * fontScale }]}",
      // An account (`AccountText`), or the content.
      "{styles.content}",
      "{[styles.content, !value && styles.placeholder]}",
    ],
  ],
  // The Plan screen: the plan name and its cycle, renewal, source and managed-on
  // lines (w22/025), the paying-twice banner (w7/009), and a store plan's
  // payment problem (w7/m8/t008).
  [
    "screens/plan-screen/plan-screen.tsx",
    [
      "{styles.plan}",
      "{styles.line}",
      "{styles.line}",
      "{styles.line}",
      "{styles.line}",
      "{styles.paysTwiceText}",
      "{styles.problem}",
    ],
  ],
  // Browse ledgers: the three tab labels, a row's owner, name, description and
  // visibility lines, and the empty, error and link Texts (w22/026).
  ["screens/ledger-selection/discovery-tabs.tsx", ["{styles.text}"]],
  [
    "screens/ledger-selection/index.tsx",
    [
      "{styles.titleOwner}",
      "{styles.title}",
      "{styles.title}",
      "{styles.muted}",
      "{styles.muted}",
      "{styles.text}",
      "{styles.link}",
      "{styles.text}",
      "{styles.link}",
      "{styles.link}",
    ],
  ],
  // The Referral screen's title, blurb, link and Copy label; its Share label is
  // the Button's (w22/029).
  [
    "screens/referral-screen/referral-screen.tsx",
    [
      "{styles.title}",
      "{styles.summary}",
      "{styles.shareLink}",
      "{styles.copy}",
    ],
  ],
  // Edit Transaction: the header's Cancel and Save, the source hint and the load
  // error (w22/030).
  [
    "screens/edit-transaction-screen/edit-transaction-screen.tsx",
    [
      "{styles.cancelButton}",
      "{saveDisabled ? styles.saveButtonDisabled : styles.saveButton}",
      "{styles.hint}",
      "{styles.loadErrorText}",
    ],
  ],
  // The Accounts tab's AccountTableRow labels/notes, closed mark, column
  // headers, and empty state (w22/017, w23-routine/271, w23-routine/345).
  [
    "components/account-table/account-table.tsx",
    [
      "{styles.closedMark}",
      "{[styles.amountNote, stacked && styles.amountNoteStacked]}",
      "{[styles.stackedName, isCategory ? styles.stackedNameCategory : row.depth === 1 ? styles.stackedNameTop : styles.stackedNameChild]}",
      "{nameStyle}",
      "{styles.columnLabel}",
      "{styles.columnLabelRight}",
      "{styles.empty}",
    ],
  ],
  // The shared TextInputModal: title, message, toggle label, Cancel and
  // Confirm labels (w23-routine/250).
  [
    "components/text-input-modal/index.tsx",
    [
      "{styles.title}",
      "{styles.message}",
      "{styles.toggleLabel}",
      "{styles.cancelButton}",
      "{isConfirmDisabled ? styles.confirmButtonDisabled : destructive ? styles.confirmButtonDestructive : styles.confirmButton}",
    ],
  ],
  // InlineError's alert text (w23-routine/250).
  ["components/inline-error/index.tsx", ["{style}"]],
  // The shared Picker wheel modal: wheel item label, Cancel, title, and
  // Done/Confirm (w23-routine/252).
  [
    "components/picker/index.tsx",
    [
      "{[styles.wheelItemText, isSelected && styles.selectedItemText]}",
      "{styles.cancelButton}",
      "{styles.title}",
      "{styles.doneButton}",
    ],
  ],
  // The shared MenuButton popover: header title, description, and each item
  // label (w23-routine/253).
  [
    "components/menu-button/index.tsx",
    ["{styles.title}", "{styles.description}", "{styles.itemLabel}"],
  ],
  // The shared ValuationSheet (Holdings and prices): header title, Done,
  // holding, price date, and stale-price warning (w23-routine/254).
  [
    "components/valuation-sheet/index.tsx",
    [
      "{styles.title}",
      "{styles.close}",
      "{[styles.holding, stacked && styles.holdingStacked]}",
      "{[styles.date, stacked && styles.dateStacked]}",
      "{styles.staleText}",
    ],
  ],
  // The shared TextInputScreen (Payee and Narration): SUGGESTIONS title, each
  // suggestion row label, and header Save action (w23-routine/255).
  [
    "components/text-input-screen/index.tsx",
    ["{styles.sectionTitle}", "{styles.suggestionText}", "{styles.doneButton}"],
  ],
  // Create Ledger: header Create, field labels, slug preview, Private,
  // Template, Starter/Sample titles and hints, Currency label and hint
  // (w23-routine/256).
  [
    "screens/create-ledger-screen/create-ledger-screen.tsx",
    [
      "{[styles.doneButton, busy ? styles.doneButtonDisabled : null]}",
      "{styles.label}",
      "{styles.hint}",
      "{styles.label}",
      "{styles.label}",
      "{styles.label}",
      "{styles.templateTitle}",
      '{[styles.hint, value === "STARTER" ? styles.templateHintSelected : null]}',
      "{styles.templateTitle}",
      '{[styles.hint, value === "SAMPLE" ? styles.templateHintSelected : null]}',
      "{styles.label}",
      "{styles.hint}",
    ],
  ],
  // Profile: field labels (First name, Last name, Username), Gravatar caption,
  // username rules hint, and read-only Email label and value
  // (w23-routine/257).
  [
    "screens/profile/profile-screen.tsx",
    [
      "{styles.label}",
      "{styles.avatarCaption}",
      "{styles.hint}",
      "{styles.label}",
      "{[styles.input, styles.readOnlyValue]}",
    ],
  ],
  // The shared DatePickerModal: the date above the wheel (w23-routine/493),
  // Cancel and Confirm action button labels (w23-routine/258).
  [
    "components/date-picker-modal/date-picker-modal.tsx",
    [
      "{[styles.pickedDate, { color: colorTheme.text01 }]}",
      "{[actionButtonStyles.label, { color: colorTheme.primary }]}",
      "{[actionButtonStyles.label, { color: colorTheme.primary }]}",
    ],
  ],
  // Transactions empty and no-results states (w23-routine/259).
  ["screens/transactions-screen/no-results-state.tsx", ["{styles.message}"]],
  [
    "screens/transactions-screen/transactions-empty-state.tsx",
    [
      "{styles.title}",
      "{styles.message}",
      "{styles.instructionsTitle}",
      "{styles.bullet}",
      "{styles.instructionText}",
      "{styles.bullet}",
      "{styles.instructionText}",
      "{styles.finalMessage}",
    ],
  ],
  // BudgetScreen empty state, and Home RecentTransactionsCard empty state
  // (w23-routine/261). The Budget screen's load failure is CardLoadFailure's
  // message now (w23-routine/352), keyed there with its Try again.
  [
    "screens/budget-screen/budget-screen.tsx",
    ["{styles.emptyTitle}", "{styles.emptyBody}"],
  ],
  [
    "components/card-load-failure/index.tsx",
    ["{styles.message}", "{styles.retry}"],
  ],
  [
    "screens/home-screen/components/recent-transactions-card.tsx",
    ["{styles.emptyText}"],
  ],
  // Reports CashFlowSankey unlabeled-nodes footnote and CategoryBreakdown
  // labels, percentages, empty copy, and "Not in total" note (w23-routine/262).
  [
    "screens/reports-screen/components/cash-flow-sankey.tsx",
    ["{styles.unlabeled}"],
  ],
  [
    "screens/reports-screen/components/category-breakdown.tsx",
    [
      "{styles.stackedChildName}",
      "{styles.childName}",
      "{styles.stackedName}",
      "{styles.topName}",
      "{styles.pctLabel}",
      "{styles.label}",
      "{styles.note}",
      "{styles.empty}",
    ],
  ],
  [
    "screens/reports-screen/components/account-transactions-card.tsx",
    ["{styles.empty}"],
  ],
  // ReceiptCaptureScreen: PreviewView pills/scrim/error, CameraView
  // denied/notice, and RevealView summary (w23-routine/265).
  [
    "screens/receipt-capture-screen/preview-view.tsx",
    [
      "{styles.pillText}",
      "{styles.pillText}",
      "{styles.scrimText}",
      "{styles.pillText}",
      "{styles.errorText}",
      "{styles.pillText}",
      "{styles.pillText}",
      // See plans, for a spent AI allowance (ADR 001 D14).
      "{styles.pillText}",
      "{styles.pillText}",
    ],
  ],
  [
    "screens/receipt-capture-screen/camera-view.tsx",
    [
      "{styles.deniedText}",
      "{styles.pillText}",
      "{styles.pillText}",
      "{styles.pillText}",
      "{styles.noticeText}",
    ],
  ],
  [
    "screens/receipt-capture-screen/reveal-view.tsx",
    [
      "{styles.title}",
      "{styles.payee}",
      "{styles.amount}",
      "{styles.date}",
      "{styles.hint}",
    ],
  ],
  // TransactionsScreen loading / no-more footers, plus shared LoadMoreFailed
  // pagination retry footer (w23-routine/266). Its load failure is
  // CardLoadFailure's message now (w23-routine/354), keyed there with its Try
  // again.
  [
    "screens/transactions-screen/transactions-screen.tsx",
    ["{styles.loadingFooterText}", "{styles.loadingFooterText}"],
  ],
  [
    "components/load-more-failed/index.tsx",
    ["{styles.message}", "{styles.retry}"],
  ],
  // Shared EntryRow: title, secondary narration/date, pending badge, and
  // neutral flag badge (w23-routine/267).
  [
    "screens/transactions-screen/entry-row/index.tsx",
    [
      "{styles.name}",
      "{styles.secondary}",
      "{styles.badgeText}",
      "{styles.neutralBadgeText}",
    ],
  ],
  // MerchantsScreen section headers, blank empty, and no-results labels
  // (w23-routine/268). Its load failure is CardLoadFailure's message now
  // (w23-routine/353), keyed there with its Try again.
  [
    "screens/merchants-screen/merchants-screen.tsx",
    [
      "{styles.sectionHeaderText}",
      "{styles.emptyTitle}",
      "{styles.emptyMessage}",
      "{styles.emptyMessage}",
    ],
  ],
  // MerchantRow: name, recurring badge, recurring amount, date, and subtitle
  // (w23-routine/268).
  [
    "screens/merchants-screen/merchant-row.tsx",
    [
      "{[styles.name, inRecurringSection && !stacked && styles.nameBesideAmount]}",
      "{styles.badgeText}",
      "{styles.amount}",
      "{[styles.date, trailingOverdue && styles.overdue, dateBesideName && styles.dateBesideName]}",
      "{styles.subtitle}",
    ],
  ],
  // LedgerDrawer, DrawerIdentityRow, and DrawerMenuRow (w23-routine/269).
  [
    "components/ledger-drawer/ledger-drawer.tsx",
    [
      "{styles.menuItemText}",
      "{styles.menuItemText}",
      "{styles.brandText}",
      "{styles.caption}",
      "{styles.caption}",
      "{styles.sectionLabel}",
      "{styles.newButtonText}",
      "{styles.ownerHeaderText}",
      "{styles.stateText}",
      "{styles.stateTitle}",
      "{styles.stateText}",
      "{styles.emptyActionText}",
      "{[styles.listItemName, isSelected && styles.selectedName]}",
      "{styles.caption}",
      "{styles.caption}",
      "{styles.stateText}",
      "{styles.emptyActionText}",
    ],
  ],
  // TransactionDetailScreen PostingRow: direction, account, pending badge,
  // metadata lines, and cost/price basis (w23-routine/270).
  [
    "screens/transaction-detail-screen/components/posting-row.tsx",
    [
      "{styles.direction}",
      "{styles.account}",
      "{styles.badgeText}",
      "{styles.metaLine}",
      "{[styles.basis, stacked && styles.basisStacked]}",
    ],
  ],
  // Shared StaleDataBanner notice text across all nine screens
  // (w23-routine/304).
  ["components/stale-data-banner/index.tsx", ["{styles.text}"]],
  // The sentence of a detail page with nothing to show, or of the account it
  // names (`AccountText`), and its Back (w23-routine/472).
  [
    "components/route-ledger-unavailable.tsx",
    ["{styles.stateText}", "{styles.stateText}", "{styles.backLinkText}"],
  ],
];
for (const [file, styles] of KEYED_TEXTS)
  describe(`${file} live font-scale remeasurement`, () => {
    const source = ts.createSourceFile(
      file,
      fs.readFileSync(path.join(__dirname, "..", file), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const elements: ts.JsxOpeningLikeElement[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        elements.push(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    const attribute = (element: ts.JsxOpeningLikeElement, name: string) =>
      element.attributes.properties
        .filter(ts.isJsxAttribute)
        .find((attr) => attr.name.getText() === name)
        ?.initializer?.getText();
    // A style array that prettier wraps across lines (and gives a trailing
    // comma) is still the same style.
    const squash = (text?: string) =>
      text?.replace(/\s+/g, "").replace(/,(?=[\]})])/g, "");
    // `AccountText` renders one Text and nothing else, so its key is the
    // Text's (w23-routine/414).
    const tag = (element: ts.JsxOpeningLikeElement) => {
      const name = element.tagName.getText();
      return name === "AccountText" ? "Text" : name;
    };

    it("keys each of its texts on the live scale", () => {
      for (const style of styles) {
        const text = elements.find(
          (element) =>
            tag(element) === "Text" &&
            squash(attribute(element, "style")) === squash(style),
        );
        expect(Boolean(text)).toBe(true);
        expect((attribute(text!, "key") ?? "").includes("fontScale")).toBe(
          true,
        );
      }
    });

    it("keys only Text on the scale, never the card or its list", () => {
      const keyed = elements.filter((element) =>
        (attribute(element, "key") ?? "").includes("fontScale"),
      );
      expect(keyed.map(tag)).toEqual(styles.map(() => "Text"));
    });
  });

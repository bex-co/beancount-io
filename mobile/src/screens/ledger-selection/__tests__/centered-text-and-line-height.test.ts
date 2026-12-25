import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../common/theme/dynamic-type";
import type { DiscoveryItem, DiscoveryTab } from "../discovery-store";

// Executes the real LedgerSelectionScreen and verifies that centered tab
// labels, empty/error states, and action links align centered (never leading)
// and that all fixed lineHeights relax above 1x fontScale while ledger row
// fields keep LEADING_TEXT_ALIGN (w23-routine/309).
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type TestDiscoveryState = {
  items: DiscoveryItem[];
  loadedTab: DiscoveryTab;
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: boolean;
  pending: ReadonlySet<string>;
};

let fontScale = 1;
let discoveryState: TestDiscoveryState = {
  items: [],
  loadedTab: "yours",
  loading: false,
  refreshing: false,
  loadingMore: false,
  hasMore: false,
  error: false,
  pending: new Set(),
};

const react = {
  Fragment: "Fragment",
  createElement: (type: unknown, props: any, ...children: unknown[]): Node =>
    // The tabs are the one child component that is not a stub.
    typeof type === "function"
      ? type(props)
      : {
          type,
          props: props ?? {},
          children: children
            .flat(Infinity)
            .filter((child) => child != null && child !== false),
        },
  useCallback: <T>(callback: T): T => callback,
  useEffect: () => undefined,
  useMemo: <T>(factory: () => T): T => factory(),
  useRef: <T>(initial: T) => ({ current: initial }),
  useState: <T>(initial: T) => [initial, () => undefined],
};

function load(file: string): Record<string, any> {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", file), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const theme = {
    white: "#fff",
    primary: "#0a0",
    text01: "#111",
    black80: "#444",
    black10: "#eee",
    controlFill: "#f5f5f5",
    controlBorder: "#858777",
    controlPlaceholder: "#888",
  };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      View: "View",
      Text: "Text",
      FlatList: "FlatList",
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      TextInput: "TextInput",
      Platform: { OS: "ios" },
      StyleSheet: {
        create: (styles: unknown) => styles,
        hairlineWidth: 0.5,
      },
      useWindowDimensions: () => ({ fontScale }),
    },
    "@/common/accessibility": { tabRole: "tab" },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": { useRouter: () => ({ dismissTo: () => undefined }) },
    "@apollo/client": {
      useApolloClient: () => ({ query: async () => ({}) }),
      useReactiveVar: () => "ledger-1",
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "@/generated-graphql/graphql": { GetLedgerDocument: "GetLedgerDocument" },
    "@/common/theme": {
      prefersStackedLayout: dynamicType.prefersStackedLayout,
      relaxLineHeights: dynamicType.relaxLineHeights,
      space: { sm: 8 },
      useTheme: () => ({ colorTheme: theme }),
    },
    "@/common/content-column": { contentColumn: {} },
    "@/common/hooks": {
      useThemeStyle: (fn: (t: typeof theme) => unknown) => fn(theme),
    },
    "@/common/hooks/use-reduce-motion": { useReduceMotion: () => false },
    "@/common/hooks/use-is-here": { useIsHere: () => () => true },
    "@/common/hooks/use-pending-tap": {
      usePendingTap: () => ({ pendingKey: null }),
    },
    "@/common/hooks/use-top-on-new-search": {
      useTopOnNewSearch: () => undefined,
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/hooks/use-toast": {
      useToast: () => ({ showToast: () => undefined }),
    },
    "@/common/vars": { ledgerVar: () => "ledger-1" },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "leading-sentinel",
      leadingInputTextAlign: () => "leading-input-sentinel",
    },
    "@/components/dashboard-scroll-view": {
      ThemedRefreshControl: "ThemedRefreshControl",
    },
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
    "./use-discovery": {
      useDiscovery: () => ({
        store: {
          load: async () => undefined,
          loadMore: async () => undefined,
          toggle: async () => undefined,
        },
        state: discoveryState,
      }),
    },
    "./discovery-store": {
      filterLedgers: <T>(items: T[]) => items,
    },
    "./ledger-row-description": {
      ledgerRowDescription: (desc: string | null | undefined) => desc ?? "",
    },
    "./ledger-row-label": {
      ledgerRowAccessibilityLabel: () => "row-label",
    },
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) =>
      id === "./discovery-tabs" ? load("discovery-tabs.tsx") : modules[id],
  });
  return exports;
}

const LedgerSelectionScreen: () => Node =
  load("index.tsx").LedgerSelectionScreen;

function findAll(root: unknown, predicate: (node: Node) => boolean): Node[] {
  const results: Node[] = [];
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const node = value as Node;
    if ("type" in node && "props" in node && Array.isArray(node.children)) {
      if (predicate(node)) results.push(node);
      for (const child of node.children) visit(child);
    }
  };
  visit(root);
  return results;
}

function textContent(node: Node): string {
  return node.children
    .map((child) =>
      typeof child === "string" || typeof child === "number"
        ? String(child)
        : typeof child === "object" && child !== null
          ? textContent(child as Node)
          : "",
    )
    .join("");
}

describe("LedgerSelectionScreen centered alignment and relaxed AX2 line heights", () => {
  afterEach(() => {
    fontScale = 1;
    discoveryState = {
      items: [],
      loadedTab: "yours",
      loading: false,
      refreshing: false,
      loadingMore: false,
      hasMore: false,
      error: false,
      pending: new Set(),
    };
  });

  it("centers tab labels, empty-state copy, footer error copy, and action links", () => {
    fontScale = 1;
    discoveryState = {
      items: [],
      loadedTab: "yours",
      loading: false,
      refreshing: false,
      loadingMore: false,
      hasMore: true,
      error: false,
      pending: new Set(),
    };

    const tree = LedgerSelectionScreen();
    const flatList = findAll(tree, (n) => n.type === "FlatList")[0]!;

    const tabTexts = findAll(
      tree,
      (n) => n.type === "Text" && textContent(n).startsWith("discoveryTab_"),
    );
    expect(tabTexts.length).toBe(3);
    for (const tabText of tabTexts) {
      expect(tabText.props.style.textAlign).toBe("center");
      expect(tabText.props.style.lineHeight).toBe(22);
    }

    const emptyTexts = findAll(
      flatList.props.ListEmptyComponent,
      (n) => n.type === "Text",
    );
    const emptyMessage = emptyTexts.find(
      (n) => textContent(n) === "discoveryEmpty_yours",
    )!;
    const exploreLink = emptyTexts.find(
      (n) => textContent(n) === "discoveryTab_explore",
    )!;
    expect(Boolean(emptyMessage)).toBe(true);
    expect(Boolean(exploreLink)).toBe(true);
    expect(emptyMessage.props.style.textAlign).toBe("center");
    expect(emptyMessage.props.style.lineHeight).toBe(22);
    expect(exploreLink.props.style.textAlign).toBe("center");
    expect(exploreLink.props.style.lineHeight).toBe(22);

    // Footer error + Retry + Load more when rows are already loaded.
    discoveryState = {
      items: [
        {
          id: "ledger-1",
          fullName: "alice/family-budget",
          description: "Household ledger",
          private: true,
          isStarred: false,
        },
      ],
      loadedTab: "yours",
      loading: false,
      refreshing: false,
      loadingMore: false,
      hasMore: true,
      error: true,
      pending: new Set(),
    };
    const errorTree = LedgerSelectionScreen();
    const errorList = findAll(errorTree, (n) => n.type === "FlatList")[0]!;
    const footerTexts = findAll(
      errorList.props.ListFooterComponent,
      (n) => n.type === "Text",
    );
    const footerError = footerTexts.find(
      (n) => textContent(n) === "discoveryLoadError",
    )!;
    const retryLink = footerTexts.find(
      (n) => textContent(n) === "discoveryRetry",
    )!;
    const loadMoreLink = footerTexts.find(
      (n) => textContent(n) === "discoveryLoadMore",
    )!;
    expect(Boolean(footerError)).toBe(true);
    expect(Boolean(retryLink)).toBe(true);
    expect(Boolean(loadMoreLink)).toBe(true);
    for (const node of [footerError, retryLink, loadMoreLink]) {
      expect(node.props.style.textAlign).toBe("center");
      expect(node.props.style.lineHeight).toBe(22);
    }
  });

  it("relaxes fixed lineHeights at AX2 across tabs, empty/footer states, and ledger rows while keeping rows leading-aligned", () => {
    const sampleItem = {
      id: "ledger-1",
      fullName: "alice/family-budget",
      description: "Household ledger",
      private: true,
      isStarred: false,
    };

    // Default scale keeps fixed lineHeights and leading alignment on rows.
    fontScale = 1;
    discoveryState = {
      items: [sampleItem],
      loadedTab: "yours",
      loading: false,
      refreshing: false,
      loadingMore: false,
      hasMore: true,
      error: true,
      pending: new Set(),
    };
    const atDefault = LedgerSelectionScreen();
    const defaultList = findAll(atDefault, (n) => n.type === "FlatList")[0]!;
    const defaultRow = defaultList.props.renderItem({ item: sampleItem });
    const defaultRowTexts = findAll(defaultRow, (n) => n.type === "Text");
    expect(defaultRowTexts.length).toBe(3);
    expect(defaultRowTexts[0].props.style.textAlign).toBe("leading-sentinel");
    expect(defaultRowTexts[0].props.style.lineHeight).toBe(24);
    expect(defaultRowTexts[1].props.style.textAlign).toBe("leading-sentinel");
    expect(defaultRowTexts[1].props.style.lineHeight).toBe(20);
    expect(defaultRowTexts[2].props.style.textAlign).toBe("leading-sentinel");
    expect(defaultRowTexts[2].props.style.lineHeight).toBe(20);

    // AX2 drops every fixed lineHeight (tabs, empty/footer text+links, stacked row owner/name/muted).
    fontScale = 2.143;
    discoveryState = {
      items: [],
      loadedTab: "yours",
      loading: false,
      refreshing: false,
      loadingMore: false,
      hasMore: true,
      error: false,
      pending: new Set(),
    };
    const atAx2Empty = LedgerSelectionScreen();
    const ax2EmptyList = findAll(atAx2Empty, (n) => n.type === "FlatList")[0]!;
    const ax2TabTexts = findAll(
      atAx2Empty,
      (n) => n.type === "Text" && textContent(n).startsWith("discoveryTab_"),
    );
    expect(ax2TabTexts.length).toBe(3);
    for (const node of ax2TabTexts) {
      expect(node.props.style.textAlign).toBe("center");
      expect("lineHeight" in node.props.style).toBe(false);
    }
    const ax2EmptyTexts = findAll(
      ax2EmptyList.props.ListEmptyComponent,
      (n) => n.type === "Text",
    );
    expect(ax2EmptyTexts.length).toBe(2);
    for (const node of ax2EmptyTexts) {
      expect(node.props.style.textAlign).toBe("center");
      expect("lineHeight" in node.props.style).toBe(false);
    }

    // Stacked row at AX2 splits owner/ and name; all keep LEADING_TEXT_ALIGN and drop lineHeight.
    const ax2Row = ax2EmptyList.props.renderItem({ item: sampleItem });
    const ax2RowTexts = findAll(ax2Row, (n) => n.type === "Text");
    expect(ax2RowTexts.map(textContent)).toEqual([
      "alice/",
      "family-budget",
      "Household ledger",
      "discoveryPrivate · discoveryCurrent",
    ]);
    for (const node of ax2RowTexts) {
      expect(node.props.style.textAlign).toBe("leading-sentinel");
      expect("lineHeight" in node.props.style).toBe(false);
    }

    // Footer error + Retry + Load more at AX2 stay centered and drop lineHeight.
    discoveryState = {
      items: [sampleItem],
      loadedTab: "yours",
      loading: false,
      refreshing: false,
      loadingMore: false,
      hasMore: true,
      error: true,
      pending: new Set(),
    };
    const atAx2Footer = LedgerSelectionScreen();
    const ax2FooterList = findAll(
      atAx2Footer,
      (n) => n.type === "FlatList",
    )[0]!;
    const ax2FooterTexts = findAll(
      ax2FooterList.props.ListFooterComponent,
      (n) => n.type === "Text",
    );
    expect(ax2FooterTexts.map(textContent)).toEqual([
      "discoveryLoadError",
      "discoveryRetry",
      "discoveryLoadMore",
    ]);
    for (const node of ax2FooterTexts) {
      expect(node.props.style.textAlign).toBe("center");
      expect("lineHeight" in node.props.style).toBe(false);
    }
  });
});

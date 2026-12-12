import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w23-routine/288: styles.emptyText sat inside a horizontal emptyRow beside an
// 18pt checkmark icon without flex shrinking or LEADING_TEXT_ALIGN. At AX2 in
// Persian RTL, Yoga laid out the Text at the full row width (overflowing 26pt
// past the trailing inset) and natural alignment pinned wrapped lines to the
// clipped physical left edge.
// w23-routine/358: a failed pull left its rejection unhandled, a LogBox error
// in a dev build.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let stateWrites: unknown[] = [];
let refetched: string[] = [];
let rejects: string[] = [];
const read = (name: string) => async () => {
  refetched.push(name);
  if (rejects.includes(name)) throw new Error("Network request failed");
};

const react = {
  Fragment: "Fragment",
  useEffect: () => undefined,
  useState: (value: unknown) => [
    value,
    (next: unknown) => stateWrites.push(next),
  ],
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

function loadNotificationsScreen(): () => Node {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "notifications-screen.tsx"),
      "utf8",
    ),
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
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 2 }),
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      Stack: { Screen: "Stack.Screen" },
      router: { push: () => undefined },
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "@apollo/client": {
      NetworkStatus: require("@apollo/client").NetworkStatus,
      useReactiveVar: () => "owner/example",
    },
    "@/common/theme": {
      fonts: { mono: "monospace" },
      useTheme: () => ({ colorTheme: stub }),
    },
    "@/common/content-column": { contentColumn: {} },
    "@/common/hooks": {
      useThemeStyle: (fn: any) => fn(stub),
      useToast: () => ({ showToast: () => undefined }),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "fa" }),
    },
    "@/common/hooks/use-ledger-errors": {
      useLedgerErrors: () => ({
        errors: [],
        loaded: true,
        loading: false,
        error: undefined,
        count: 0,
        refetch: read("errors"),
      }),
    },
    "@/common/apollo/stale-data": {
      isShowingStaleDataFromQueries: () => false,
    },
    "@/common/apollo/card-load-state": {
      selectCardLoadState: () => "ready",
    },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      directionalIcon: (n: string) => n,
      letterSpacing: (n: number) => n,
    },
    "@/generated-graphql/graphql": {
      useListCommitsQuery: () => ({
        data: { listCommits: [] },
        loading: false,
        error: undefined,
        refetch: read("commits"),
        fetchMore: () => Promise.resolve({ data: { listCommits: [] } }),
      }),
    },
    "@/components/crossfade": { FadeInView: "FadeInView" },
    "@/components/ledger-guard": { LedgerGuard: "LedgerGuard" },
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
    "@/components/stale-data-banner": { StaleDataBanner: "StaleDataBanner" },
    "@/components/dashboard-scroll-view": {
      ThemedRefreshControl: "ThemedRefreshControl",
    },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "./section-state": {
      selectSectionsPending: () => ({
        errorsPending: false,
        commitsPending: false,
      }),
    },
    "./commit-pages": {
      COMMITS_PAGE_SIZE: 20,
      appendCommitPage: () => [],
      commitPageOverlaps: () => false,
      endRowsFor: () => null,
      historyEnded: () => false,
      isLastCommitPage: () => true,
      shownCommitPages: () => 0,
    },
  };
  vm.runInNewContext(
    `${source}\nexports.NotificationsScreenImpl = NotificationsScreenImpl;`,
    {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    },
  );
  return exports.NotificationsScreenImpl;
}

function findViewsWithText(
  node: unknown,
  textKey: string,
): { row: Node; text: Node }[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  const matches: { row: Node; text: Node }[] = [];
  for (const child of el.children ?? []) {
    if (
      child &&
      typeof child === "object" &&
      (child as Node).type === "Text" &&
      (child as Node).children.join("") === textKey
    ) {
      matches.push({ row: el, text: child as Node });
    }
    matches.push(...findViewsWithText(child, textKey));
  }
  return matches;
}

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  return typeof style === "object" ? (style as Record<string, unknown>) : {};
}

const NotificationsScreenImpl = loadNotificationsScreen();

describe("NotificationsScreen emptyText layout", () => {
  for (const textKey of [
    "notificationsLedgerHealthy",
    "notificationsNoChanges",
  ]) {
    it(`constrains flex width and aligns ${textKey} to the leading edge inside emptyRow`, () => {
      const tree = NotificationsScreenImpl();
      const found = findViewsWithText(tree, textKey);
      expect(found.length).toBe(1);
      const rowStyle = flattenStyle(found[0].row.props.style);
      const textStyle = flattenStyle(found[0].text.props.style);

      expect(rowStyle.flexDirection).toBe("row");
      const shrinks =
        textStyle.flex === 1 ||
        (typeof textStyle.flexShrink === "number" && textStyle.flexShrink > 0);
      expect(shrinks).toBe(true);
      expect(textStyle.textAlign).toBe("left");
    });
  }
});

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}

describe("a failed pull on Notifications", () => {
  it("settles without rejecting and turns the spinner on, then off", async () => {
    // RefreshControl drops what onRefresh returns, so a rejection here goes
    // unhandled; the banner or each section's tile already says what failed.
    const tree = NotificationsScreenImpl();
    stateWrites = [];
    refetched = [];
    rejects = ["commits", "errors"];
    let rejection: unknown = null;
    try {
      await findAll(tree, "ScrollView")[0]
        .props.refreshControl.props.onRefresh()
        .catch((error: unknown) => {
          rejection = error;
        });
    } finally {
      rejects = [];
    }
    expect(rejection).toBe(null);
    expect([...refetched].sort()).toEqual(["commits", "errors"]);
    // Spinner on, the history's end forgotten, spinner off.
    expect(stateWrites).toEqual([true, null, false]);
  });
});

import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w23-routine/353: Merchants' first-load failure printed "Failed to load
// merchants" centered above CardLoadFailure's own leading "Failed to load", so
// the screen said it failed twice (the w23-routine/352 Budget bug).
// w23-routine/358: a failed pull left its rejection unhandled, a LogBox error
// in a dev build.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let stateWrites: unknown[] = [];
const react = {
  Fragment: "Fragment",
  useState: (value: unknown) => [
    value,
    (next: unknown) => stateWrites.push(next),
  ],
  useMemo: (fn: () => unknown) => fn(),
  useCallback: (fn: unknown) => fn,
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

const labels: Record<string, string> = {
  merchantsLoadError: "Failed to load merchants",
  ledgerLoadError: "Failed to load",
};

function renderFailedMerchantsScreen({
  rejects = [],
}: {
  /** Reads whose refetch rejects, as Apollo's does when its request fails. */
  rejects?: string[];
} = {}): {
  tree: Node;
  refetched: string[];
} {
  const refetched: string[] = [];
  const read = (name: string) => async () => {
    refetched.push(name);
    if (rejects.includes(name)) throw new Error("Network request failed");
  };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      Platform: { OS: "ios" },
      SectionList: "SectionList",
      StyleSheet: {
        create: (styles: unknown) => styles,
        hairlineWidth: 0.5,
      },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "react-native-safe-area-context": {
      useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "@apollo/client": { useReactiveVar: () => ({}) },
    "expo-router": { useRouter: () => ({ push: () => undefined }) },
    "@/common/theme": {
      fontSizes: stub,
      fontWeights: stub,
      gutter: 16,
      relaxLineHeights: (styles: unknown) => styles,
      sectionHeaderPaddingVertical: 6,
      space: stub,
      useTheme: () => ({ colorTheme: stub }),
    },
    "@/common/content-column": { contentColumn: {} },
    "@/common/hooks": { useThemeStyle: (fn: any) => fn(stub) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        locale: "en",
        t: (key: string) => labels[key] ?? key,
      }),
    },
    "@/common/hooks/use-today": { useToday: () => "2026-12-10" },
    "@/generated-graphql/graphql": {
      useQueryShellQuery: ({ variables }: { variables: { query: string } }) =>
        variables.query === "PAYEE_ROLLUP"
          ? {
              data: undefined,
              loading: false,
              error: new Error("Network request failed"),
              refetch: read("rollup"),
            }
          : { data: undefined, refetch: read("counts") },
    },
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => "ledger-1",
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
    "@/common/route-text": { routeText: (value: string) => value },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "./merchant-row": { MerchantRow: "MerchantRow" },
    "./merchants-list-skeleton": {
      MerchantsListSkeleton: "MerchantsListSkeleton",
    },
    "./selectors/aggregate-payees": {
      PAYEE_ROLLUP_BQL: "PAYEE_ROLLUP",
      payeeCountsThroughBql: () => "COUNTS",
      aggregatePayees: () => [],
      withCountsThrough: (merchants: unknown[]) => merchants,
    },
    "./selectors/merchant-sections": { buildMerchantSections: () => [] },
    "./use-payee-recurrence": {
      usePayeeRecurrence: () => ({
        detections: new Map(),
        enoughHistory: true,
        loading: false,
        refetch: read("series"),
      }),
    },
    "./sort-button-label": {
      merchantsSortButtonLabelKey: () => "sortByCount",
    },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      letterSpacing: (value: number) => value,
    },
    "@/common/date-format": { localizeDigits: (text: string) => text },
  };
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "merchants-screen.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(
    `${source}\nexports.MerchantsDirectory = MerchantsDirectory;`,
    {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    },
  );
  stateWrites = [];
  return { tree: exports.MerchantsDirectory(), refetched };
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}

const listOf = (tree: Node): Node => findAll(tree, "SectionList")[0];
const flatStyle = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flatStyle))
    : style && typeof style === "object"
      ? (style as Record<string, unknown>)
      : {};

describe("the Merchants screen's first-load failure", () => {
  it("says it once: the tile carries the merchants message, with no text of the screen's own", () => {
    const empty = listOf(renderFailedMerchantsScreen().tree).props
      .ListEmptyComponent as Node;
    expect(findAll(empty, "CardLoadFailure").length).toBe(1);
    expect(findAll(empty, "Text")).toEqual([]);
    expect(empty.props.message).toBe("Failed to load merchants");
  });

  it("lays the tile out leading at the top of the list, keeping its own gutter as on Accounts", () => {
    const list = listOf(renderFailedMerchantsScreen().tree);
    const empty = list.props.ListEmptyComponent as Node;
    // The tile itself is the list's empty state: no wrapper around it.
    expect(empty.type).toBe("CardLoadFailure");
    // The list content has no horizontal inset, so the tile's gutter is the
    // screen's; `flush` would put the text against the edge.
    const content = flatStyle(list.props.contentContainerStyle);
    expect(content.paddingHorizontal).toBe(undefined);
    expect(content.paddingStart).toBe(undefined);
    expect(empty.props.flush).toBe(undefined);
    // The search row stays out of the failure state (w21/898).
    expect(list.props.ListHeaderComponent).toBe(null);
  });

  it("offers Try again, refetching the directory, its counts and the recurrence series", async () => {
    const { tree, refetched } = renderFailedMerchantsScreen();
    await (listOf(tree).props.ListEmptyComponent as Node).props.onRetry();
    expect([...refetched].sort()).toEqual(["counts", "rollup", "series"]);
  });
});

describe("a failed pull on the Merchants screen", () => {
  it("settles without rejecting and turns the spinner on, then off", async () => {
    // RefreshControl drops what onRefresh returns, so a rejection here goes
    // unhandled; the banner or the tile already says what failed.
    const { tree, refetched } = renderFailedMerchantsScreen({
      rejects: ["rollup", "counts", "series"],
    });
    let rejection: unknown = null;
    await listOf(tree)
      .props.refreshControl.props.onRefresh()
      .catch((error: unknown) => {
        rejection = error;
      });
    expect(rejection).toBe(null);
    expect([...refetched].sort()).toEqual(["counts", "rollup", "series"]);
    expect(stateWrites).toEqual([true, false]);
  });
});

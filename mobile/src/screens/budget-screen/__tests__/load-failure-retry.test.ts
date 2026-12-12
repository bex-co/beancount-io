import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w21/862: a failed first load was a bare "Failed to load budgets" with no Retry,
// and a failed pull left an unhandled rejection. w23-routine/352: the Retry tile
// then sat under that text, so the screen said it failed twice ("Failed to load
// budgets" over "Failed to load"), with the tile's leading lines inside a
// centered column.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const react = {
  Fragment: "Fragment",
  useState: (value: unknown) => [value, () => undefined],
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
  budgetLoadFailed: "Failed to load budgets",
  ledgerLoadError: "Failed to load",
};
const INTERVAL_TOTALS = { kind: "GetLedgerIntervalTotalsDocument" };
const PERMISSIONS = "GetLedger";

function renderFailedBudgetScreen(refetch: () => Promise<unknown>): {
  tree: Node;
  refetched: unknown[];
} {
  const refetched: unknown[] = [];
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      FlatList: "FlatList",
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      Stack: { Screen: "Stack.Screen" },
      useRouter: () => ({ push: () => undefined }),
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "@apollo/client": {
      useApolloClient: () => ({
        refetchQueries: async (options: { include: unknown[] }) => {
          refetched.push(...options.include);
          return [];
        },
      }),
    },
    "@/common/theme": {
      fontSizes: stub,
      fontWeights: stub,
      gutter: 16,
      space: stub,
      relaxLineHeights: (styles: unknown) => styles,
      useTheme: () => ({ colorTheme: stub, name: "light" }),
    },
    "@/common/content-column": { contentColumn: {} },
    "@/common/hooks": { useThemeStyle: (fn: any) => fn(stub) },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({
        canWrite: true,
        refetch: async () => {
          refetched.push(PERMISSIONS);
        },
      }),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => labels[key] ?? key }),
    },
    "@/generated-graphql/graphql": {
      GetLedgerIntervalTotalsDocument: INTERVAL_TOTALS,
    },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => "ledger-1",
    },
    "@/screens/budget-screen/hooks/use-budget-groups": {
      useBudgetGroups: () => ({
        groups: [],
        loading: false,
        error: new Error("Network request failed"),
        refetch,
      }),
    },
    "@/screens/budget-screen/selectors/budget-labels": {
      BUDGET_TIME_SPANS: [],
      DEFAULT_BUDGET_SPAN: "6M",
      TIME_SPAN_LABEL_KEYS: {},
      timeSpanToFilter: () => "6M",
    },
    "@/screens/budget-screen/selectors/budget-selectors": {
      budgetCurrenciesByAccount: () => new Map(),
      budgetInEffectDate: () => "2026-01-01",
    },
  };
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "budget-screen.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(
    `${source}\nexports.BudgetScreenImpl = BudgetScreenImpl;`,
    {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    },
  );
  return { tree: exports.BudgetScreenImpl(), refetched };
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}

const emptyStateOf = (tree: Node): Node =>
  findAll(tree, "FlatList")[0].props.ListEmptyComponent;

describe("the Budget screen's first-load failure", () => {
  it("says it once: the tile carries the budgets message, with no text of the screen's own", () => {
    const empty = emptyStateOf(
      renderFailedBudgetScreen(async () => undefined).tree,
    );
    expect(findAll(empty, "CardLoadFailure").length).toBe(1);
    expect(findAll(empty, "Text")).toEqual([]);
    expect(empty.props.message).toBe("Failed to load budgets");
  });

  it("lays the tile out leading at the top of the list, as on Accounts, not in a centered column", () => {
    const empty = emptyStateOf(
      renderFailedBudgetScreen(async () => undefined).tree,
    );
    // The tile itself is the list's empty state: no centering wrapper.
    expect(empty.type).toBe("CardLoadFailure");
    // The list's gutter is its inset; its own would double it.
    expect(empty.props.flush).toBe(true);
  });

  // w23-routine/360: the permission read failed with the budgets, and Try
  // again left the header without its +.
  it("offers Try again, refetching the directives, the interval totals and the permissions", async () => {
    let directives = 0;
    const { tree, refetched } = renderFailedBudgetScreen(async () => {
      directives += 1;
    });
    await emptyStateOf(tree).props.onRetry();
    expect(directives).toBe(1);
    expect(refetched).toEqual([INTERVAL_TOTALS, PERMISSIONS]);
  });

  it("re-reads the permissions on a pull too", async () => {
    const { tree, refetched } = renderFailedBudgetScreen(async () => undefined);
    await findAll(tree, "FlatList")[0].props.refreshControl.props.onRefresh();
    expect(refetched).toEqual([INTERVAL_TOTALS, PERMISSIONS]);
  });

  it("catches a failed retry instead of rejecting", async () => {
    const { tree } = renderFailedBudgetScreen(() =>
      Promise.reject(new Error("Network request failed")),
    );
    let rejected = false;
    await Promise.resolve(emptyStateOf(tree).props.onRetry()).catch(() => {
      rejected = true;
    });
    expect(rejected).toBe(false);
  });
});

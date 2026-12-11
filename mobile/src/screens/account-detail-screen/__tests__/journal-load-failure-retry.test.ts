import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w23-routine/354: when only the journal failed, account detail said "Failed
// to load journal" under a chart that had loaded, with nothing to tap: the
// chart's Try again (which also re-reads the journal, w21/577) shows only when
// the chart failed too.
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
  useEffect: () => undefined,
  useRef: (current: unknown) => ({ current }),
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
  journalLoadError: "Failed to load journal",
  noEntries: "No entries",
};

type Read = { data?: unknown; error?: Error };

function renderAccountDetail({
  journal,
  context,
}: {
  journal: Read;
  context: Read;
}): { tree: Node; refetched: string[] } {
  const refetched: string[] = [];
  const read = (name: string) => async () => {
    refetched.push(name);
  };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      ActivityIndicator: "ActivityIndicator",
      SectionList: "SectionList",
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      Stack: { Screen: "StackScreen" },
      useRouter: () => ({ push: () => undefined }),
    },
    "@apollo/client": {
      NetworkStatus: { fetchMore: 3 },
      useApolloClient: () => stub,
    },
    "@/common/theme": {
      fontSizes: stub,
      fontWeights: stub,
      useTheme: () => ({ colorTheme: stub, name: "light" }),
    },
    "@/common/content-column": { contentColumn: {} },
    "@/common/hooks": { useThemeStyle: (fn: any) => fn(stub) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        locale: "en",
        t: (key: string) => labels[key] ?? key,
      }),
    },
    "@/common/apollo/card-load-state": {
      selectReadContextState: (data: unknown, error: unknown) =>
        data !== undefined ? "ready" : error ? "failed" : "loading",
    },
    "@/components": {
      BalanceChartCard: "BalanceChartCard",
      StaleDataBanner: "StaleDataBanner",
    },
    "@/common/apollo/stale-data": {
      isShowingStaleDataFromQueries: () => false,
    },
    // The chart itself loaded: it has no tile, and no Try again, of its own.
    "./selectors/select-chart-failed": { selectChartFailed: () => false },
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => "ledger-1",
    },
    "@/common/hooks/use-ledger-read-context": {
      useLedgerReadContext: () => ({
        primaryCurrency: "USD",
        ...context,
        refetch: read("context"),
      }),
    },
    "@/screens/accounts-screen/hooks/use-account-report": {
      useAccountReport: () => ({
        data: {},
        loading: false,
        error: undefined,
        refetch: read("report"),
      }),
    },
    "@/screens/accounts-screen/hooks/use-trial-balance": {
      useTrialBalance: () => ({
        data: {},
        loading: false,
        refetch: read("accounts"),
      }),
    },
    "@/components/account-list/select-account-list": {
      NET_WORTH_SIGN: {},
      accountCategory: () => undefined,
    },
    "@/screens/accounts-screen/hooks/use-account-journal": {
      ACCOUNT_JOURNAL_PAGE_SIZE: 20,
      useAccountJournal: () => ({
        ...journal,
        loading: false,
        networkStatus: journal.error ? 8 : 7,
        refetch: read("journal"),
        fetchMore: async () => undefined,
      }),
    },
    "@/common/balance-util": {
      BALANCE_CONVERSION: "at_value",
      throughToday: (date: string) => date,
    },
    "@/common/valuation": {
      balanceNotes: () => [],
      valuationDetails: () => undefined,
    },
    "@/common/hooks/use-today": { useToday: () => "2026-12-10" },
    "@/common/closed-account-mark": { closedAccountMark: () => null },
    "@/screens/account-detail-screen/selectors/select-account-balance-series": {
      selectAccountBalanceDisplay: () => ({ kind: "money" }),
      selectAccountBalanceSeries: () => [],
    },
    "@/screens/account-detail-screen/selectors/select-account-journal": {
      accountJournalItemKeys: () => [],
      hasMoreAccountJournal: () => false,
      selectAccountJournalRows: () => [],
      groupAccountJournalRowsToSections: () => [],
    },
    "./components/account-journal-empty": {
      AccountJournalListEmpty: "AccountJournalListEmpty",
    },
  };
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "account-detail-screen.tsx"),
      "utf8",
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(
    `${source}\nexports.AccountDetailScreenImpl = AccountDetailScreenImpl;`,
    {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    },
  );
  stateWrites = [];
  const tree = exports.AccountDetailScreenImpl({
    account: "Liabilities:CreditCard:Visa",
  });
  return { tree, refetched };
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}
const journalEmpty = (tree: Node): Node =>
  findAll(tree, "SectionList")[0].props.ListEmptyComponent as Node;

const loadedContext: Read = { data: { getLedger: { options: {} } } };
const failed: Read = { error: new Error("Network request failed") };

describe("account detail's journal after a failed first load", () => {
  it("offers Try again under the message when only the journal failed", async () => {
    const { tree, refetched } = renderAccountDetail({
      journal: failed,
      context: loadedContext,
    });
    // The chart loaded, so it shows no Try again of its own.
    const header = findAll(tree, "SectionList")[0].props.ListHeaderComponent;
    expect(findAll(header, "BalanceChartCard")[0].props.error).toBe(false);
    const empty = journalEmpty(tree);
    expect(empty.type).toBe("AccountJournalListEmpty");
    expect(empty.props.loading).toBe(false);
    expect(empty.props.message).toBe("Failed to load journal");
    expect(typeof empty.props.onRetry).toBe("function");

    await empty.props.onRetry();
    expect(refetched).toEqual(["journal"]);
    // No pull spinner, and no other state: the tile shows its own progress.
    expect(stateWrites).toEqual([]);
  });

  it("re-reads the ledger's context too when that is what emptied the list", async () => {
    const { tree, refetched } = renderAccountDetail({
      journal: { data: { getLedgerAccountJournal: { items: [], total: 0 } } },
      context: failed,
    });
    const empty = journalEmpty(tree);
    expect(empty.props.message).toBe("Failed to load journal");
    await empty.props.onRetry();
    expect([...refetched].sort()).toEqual(["context", "journal"]);
    expect(stateWrites).toEqual([]);
  });

  it("keeps an empty journal's message text only, with nothing to retry", () => {
    const empty = journalEmpty(
      renderAccountDetail({
        journal: {
          data: { getLedgerAccountJournal: { items: [], total: 0 } },
        },
        context: loadedContext,
      }).tree,
    );
    expect(empty.props.message).toBe("No entries");
    expect(empty.props.onRetry).toBe(undefined);
  });
});

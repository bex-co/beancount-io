import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import {
  loadScreen,
  type Node,
} from "../common/__tests__/fixtures/render-screen";

// w23-routine/434: the tabs stay mounted across a ledger switch, and so did
// each list's native scroll offset. After a drawer switch, Transactions opened
// the other ledger mid-journal with its search field above the screen. Every
// list that outlives a switch now starts that ledger at the top, and only a
// switch does: a refresh, a lost connection or a tab switch keeps the
// reader's place. The native offsets were checked on the simulator.

const FIRST = "qa/first";
const SECOND = "qa/second";

describe("Transactions across a ledger switch", () => {
  type Journal = {
    data?: { getLedgerJournal: { data: object[]; total: number } };
    loading: boolean;
    error?: Error;
    networkStatus: number;
  };
  let ledger = FIRST;
  let journal: Journal;
  const rows = {
    getLedgerJournal: {
      data: [{ entry_hash: "tx-1", date: "2026-12-14" }],
      total: 1,
    },
  };
  const loaded: Journal = { data: rows, loading: false, networkStatus: 7 };
  const lost = new Error("Network request failed");

  const screen = loadScreen({
    file: "screens/transactions-screen/transactions-screen.tsx",
    component: "TransactionList",
    modules: {
      "react-native": {
        ActivityIndicator: "ActivityIndicator",
        SectionList: "SectionList",
        StyleSheet: { create: (styles: unknown) => styles },
        Text: "Text",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "expo-router": {
        useRouter: () => ({}),
        useScrollToTop: () => undefined,
      },
      "@apollo/client": {
        NetworkStatus: { fetchMore: 3 },
        useApolloClient: () => ({}),
        useReactiveVar: (read: () => unknown) => read(),
      },
      "@/components/ledger-guard": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => ledger,
      },
      "@/common/guest/guest-context": { useGuest: () => null },
      "@/generated-graphql/graphql": {
        useGetLedgerJournalQuery: () => ({
          ...journal,
          refetch: async () => undefined,
          fetchMore: async () => undefined,
        }),
      },
      "@/common/loaded-depth": {
        useLoadedDepth: ({ rows }: { rows: unknown[] }) => ({
          rows,
          forget: () => undefined,
        }),
        usePageGate: () => ({ start: () => null }),
      },
      "@/common/hooks": {
        useThemeStyle: (fn: (theme: object) => unknown) => fn({}),
        useDebouncedValue: <T>(value: T) => value,
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
      },
      "./filters/var": {
        transactionFiltersVar: () => ({}),
        transactionSearchResetVar: () => 0,
        transactionSearchVar: () => null,
      },
      "./filters/scoped-search": {
        searchForLedger: (scoped: { text: string } | null) =>
          scoped?.text ?? "",
        searchFilterForLedger: () => undefined,
      },
      "./filters/select-filter-query": {
        countActiveFilters: () => 0,
        selectFiltersForLedger: () => ({ statuses: [], range: "all" }),
        toFilterQuery: () => ({}),
      },
      "./utils/merge-journal-page": {
        journalListKey: (ledgerId: string) => ledgerId,
        journalRowKeys: () => new Map(),
      },
      "./utils/transaction-display-utils": {
        groupToSections: (entries: object[]) =>
          entries.length ? [{ displayDate: "2026-12-14", data: entries }] : [],
      },
    },
    real: ["@/common/apollo/stale-data"],
  });
  const list = (): Node => screen.find((node) => node.type === "SectionList");
  const show = (state: Journal) => {
    journal = state;
    screen.render();
    return list();
  };

  beforeEach(() => {
    ledger = FIRST;
  });

  it("remounts the list for another ledger, which opens at the top", () => {
    const first = show(loaded);
    ledger = SECOND;
    const second = show({ loading: true, networkStatus: 1 });
    expect(second.props.key === first.props.key).toBe(false);
    // And back again: the first ledger opens at the top too.
    ledger = FIRST;
    const back = show(loaded);
    expect(back.props.key === second.props.key).toBe(false);
  });

  it("keeps the list mounted through a lost connection and a refresh in one ledger", () => {
    const before = show(loaded);
    // The rows stay under the stale banner.
    const offline = show({ ...loaded, error: lost, networkStatus: 8 });
    expect(offline.props.key).toBe(before.props.key);
    expect(offline.props.sections.length).toBe(1);
    // A pull or a tab's return re-reads page one.
    expect(show({ ...loaded, loading: true, networkStatus: 4 }).props.key).toBe(
      before.props.key,
    );
    // A failure with nothing cached shows its tile in the same list.
    const failed = show({ loading: false, error: lost, networkStatus: 8 });
    expect(failed.props.key).toBe(before.props.key);
  });
});

describe("Home and Reports across a ledger switch", () => {
  /**
   * The shared scroll view with React's hooks replaced: refs persist, the ref
   * is attached when the element is created (React attaches it before effects
   * run), and an effect runs after a render when one of its deps changed.
   */
  function mountDashboard() {
    const scrolls: unknown[] = [];
    const refs: { current: unknown }[] = [];
    const deps: unknown[][] = [];
    let refAt = 0;
    let effectAt = 0;
    let pending: (() => void)[] = [];
    const react: Record<string, unknown> = {
      createElement: (type: unknown, props: any, ...children: unknown[]) => {
        if (type === "ScrollView" && props?.ref) {
          props.ref.current = {
            // Copied out of the screen's realm, so toEqual compares values.
            scrollTo: (to: object) => scrolls.push({ ...to }),
          };
        }
        return { type, props: props ?? {}, children };
      },
      useRef: (initial: unknown) => {
        const at = refAt++;
        refs[at] ??= { current: initial };
        return refs[at];
      },
      useEffect: (effect: () => void, list: unknown[]) => {
        const at = effectAt++;
        const previous = deps[at];
        if (!previous || list.some((dep, i) => !Object.is(dep, previous[i]))) {
          deps[at] = list;
          pending.push(effect);
        }
      },
    };
    const modules: Record<string, unknown> = {
      react,
      "react-native": {
        RefreshControl: "RefreshControl",
        ScrollView: "ScrollView",
        StyleSheet: { create: (styles: unknown) => styles },
      },
      "expo-router": { useScrollToTop: () => undefined },
      "@/common/theme": {
        gutter: 16,
        useTheme: () => ({ colorTheme: {}, name: "light" }),
      },
      "@/common/content-column": { contentColumn: {} },
      "./refresh-appearance": { refreshAppearance: () => ({}) },
    };
    const exports: Record<string, any> = {};
    vm.runInNewContext(
      ts.transpileModule(
        fs.readFileSync(
          path.join(__dirname, "../components/dashboard-scroll-view/index.tsx"),
          "utf8",
        ),
        {
          compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            jsx: ts.JsxEmit.React,
          },
        },
      ).outputText,
      {
        exports,
        React: react,
        require: (id: string) => {
          if (!(id in modules)) throw new Error(`unexpected import ${id}`);
          return modules[id];
        },
      },
    );
    return {
      scrolls,
      render: (ledgerId: string) => {
        refAt = 0;
        effectAt = 0;
        pending = [];
        exports.DashboardScrollView({
          refreshing: false,
          onRefresh: () => undefined,
          ledgerId,
          children: [],
        });
        pending.forEach((effect) => effect());
      },
    };
  }

  it("scrolls to the top when the ledger changes", () => {
    const dashboard = mountDashboard();
    dashboard.render(FIRST);
    dashboard.render(SECOND);
    expect(dashboard.scrolls).toEqual([{ y: 0, animated: false }]);
    dashboard.render(FIRST);
    expect(dashboard.scrolls.length).toBe(2);
  });

  it("leaves the offset alone on its first render and within one ledger", () => {
    const dashboard = mountDashboard();
    dashboard.render(FIRST);
    // A refresh, a lost connection or a tab's return renders the same ledger.
    dashboard.render(FIRST);
    dashboard.render(FIRST);
    expect(dashboard.scrolls).toEqual([]);
  });
});

// The other lists are keyed by the ledger alone, as Transactions is above, so
// only a switch remounts them. Source checks.
const parse = (relative: string): ts.SourceFile =>
  ts.createSourceFile(
    relative,
    fs.readFileSync(path.join(__dirname, "..", relative), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

/** One attribute of every JSX element with this tag, as written. */
function attributeOf(relative: string, tag: string, name: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText() === tag
    ) {
      const attribute = node.attributes.properties.find(
        (property) =>
          ts.isJsxAttribute(property) && property.name.getText() === name,
      ) as ts.JsxAttribute | undefined;
      const value = attribute?.initializer;
      found.push(
        value && ts.isJsxExpression(value) && value.expression
          ? value.expression.getText()
          : "",
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(relative));
  return found;
}

describe("the other screens a switch leaves mounted", () => {
  it("tell the dashboard on Home and Reports which ledger it shows", () => {
    for (const screen of [
      "screens/home-screen/home-screen.tsx",
      "screens/reports-screen/reports-screen.tsx",
    ]) {
      expect(attributeOf(screen, "DashboardScrollView", "ledgerId")).toEqual([
        "ledgerId",
      ]);
    }
  });

  it("key the Ledger tab's files by the ledger", () => {
    expect(
      attributeOf(
        "screens/ledger-file-browser-screen/index.tsx",
        "FlatList",
        "key",
      ),
    ).toEqual(["ledgerId"]);
  });

  // A link from another app selects its ledger and replaces only the top
  // screen, so Back can revive these under the other ledger (route-ledger.ts).
  it("key Merchants and Notifications by the ledger", () => {
    expect(
      attributeOf(
        "screens/merchants-screen/merchants-screen.tsx",
        "SectionList",
        "key",
      ),
    ).toEqual(["ledgerId"]);
    expect(
      attributeOf(
        "screens/notifications-screen/notifications-screen.tsx",
        "ScrollView",
        "key",
      ),
    ).toEqual(["ledgerId"]);
  });
});

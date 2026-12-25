import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { isShowingStaleDataFromQueries } from "../../../common/apollo/stale-data";

// w23-routine/356: with the header loaded and only its transactions failed,
// merchant detail said "Failed to load merchant" under the merchant it had
// just shown, centered over a bordered button, and Try again turned on the
// pull spinner. Every other screen uses the leading CardLoadFailure tile.
// w23-routine/357: a pull whose header reads failed kept the old count, total
// and date range with no stale banner, and its rejection went unhandled.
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
  merchantDetailLoadError: "Failed to load merchant",
  transactionsLoadError: "Failed to load transactions",
};

type Read = { data?: unknown; error?: Error };

const statsLoaded: Read = { data: { queryShell: { table: { rows: [] } } } };
const journalLoaded: Read = {
  data: {
    getLedgerJournal: {
      data: [{ entry_hash: "tx-1", date: "2026-08-22" }],
      total: 1,
    },
  },
};
const failed: Read = { error: new Error("Network request failed") };
/** A read Apollo still holds whose latest refetch failed. */
const refreshFailed = (loaded: Read): Read => ({
  ...loaded,
  error: new Error("Network request failed"),
});

function renderMerchantDetail({
  stats,
  journal,
  reads = {},
  rejects = [],
}: {
  stats: Read;
  journal: Read;
  /** One read (a header's, the series or the rollup) apart from the others. */
  reads?: Record<string, Read>;
  /** Reads whose refetch rejects, as Apollo's does when its request fails. */
  rejects?: string[];
}): { tree: Node; refetched: string[] } {
  const refetched: string[] = [];
  const read = (name: string) => async () => {
    refetched.push(name);
    if (rejects.includes(name)) throw new Error("Network request failed");
  };
  const queryShellReads: Record<string, string> = {
    META: "meta",
    TOTALS: "totals",
    WEIGHTS: "weights",
    MONEY: "money",
    ROLLUP: "rollup",
  };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      ActivityIndicator: "ActivityIndicator",
      SectionList: "SectionList",
      StyleSheet: {
        create: (styles: unknown) => styles,
        hairlineWidth: 0.5,
      },
      Switch: "Switch",
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "expo-router": {
      Stack: { Screen: "StackScreen" },
      useRouter: () => ({ push: () => undefined }),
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
        forget: () => undefined,
      }),
      usePageGate: () => ({
        start: () => ({ fits: () => true, end: () => undefined }),
      }),
    },
    "@/common/hooks/use-ledger-root-names": {
      useLedgerRootNames: () => ({ expenses: "Expenses", income: "Income" }),
    },
    "@/common/theme": {
      fontSizes: stub,
      fontWeights: stub,
      gutter: 16,
      relaxLineHeights: (styles: unknown) => styles,
      space: stub,
      useTheme: () => ({ colorTheme: stub }),
    },
    "@/common/theme/switch-colors": { switchTrackProps: () => ({}) },
    "@/common/content-column": { contentColumn: {} },
    "@/common/hooks": { useThemeStyle: (fn: any) => fn(stub) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        locale: "en",
        t: (key: string) => labels[key] ?? key,
      }),
    },
    "@/common/hooks/use-today": { useToday: () => "2026-12-11" },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "@/generated-graphql/graphql": {
      useQueryShellQuery: ({ variables }: { variables: { query: string } }) => {
        const name = queryShellReads[variables.query];
        // Only the count and the totals make the header's failure: the other
        // reads feed further lines, or the spellings.
        const state =
          reads[name] ??
          (name === "meta" || name === "totals" ? stats : statsLoaded);
        return { ...state, loading: false, refetch: read(name) };
      },
      useGetLedgerJournalQuery: () => ({
        ...journal,
        loading: false,
        networkStatus: journal.error ? 8 : 7,
        refetch: read("journal"),
        fetchMore: async () => undefined,
      }),
    },
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => "ledger-1",
    },
    "@/common/bidi": { isolateLtr: (text: string) => text },
    "@/components/dashboard-scroll-view": {
      ThemedRefreshControl: "ThemedRefreshControl",
    },
    "@/components/account-type-icon": { AccountTypeIcon: "AccountTypeIcon" },
    "@/components/amount-text": { AmountText: "AmountText" },
    "@/components/amount-text/hero-amount-fit": { HERO_AMOUNT_FIT: {} },
    "@/components/stale-data-banner": { StaleDataBanner: "StaleDataBanner" },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/common/apollo/stale-data": { isShowingStaleDataFromQueries },
    "@/common/vars/merchant-recurring-overrides": {
      merchantRecurringOverridesVar: () => ({}),
      overrideFor: () => null,
      toggleRecurringOverride: () => undefined,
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
        ...(reads.series ?? statsLoaded),
        detections: new Map(),
        enoughHistory: new Set(),
        refetch: read("series"),
      }),
    },
    "@/screens/transactions-screen/entry-row": { EntryRow: "EntryRow" },
    "@/screens/transactions-screen/utils/merge-journal-page": {
      journalListKey: () => "list",
      journalRowKeys: () => new Map(),
      mergeJournalPage: (prev: unknown[]) => ({
        data: prev,
        overlapped: false,
      }),
    },
    "@/screens/transactions-screen/date-section-header": {
      DateSectionHeader: "DateSectionHeader",
    },
    "@/screens/transactions-screen/types": {
      DirectiveType: { TRANSACTION: "Transaction" },
      isJournalTransaction: () => true,
    },
    "@/screens/transactions-screen/utils/transaction-display-utils": {
      groupToSections: (rows: unknown[]) =>
        rows.length ? [{ displayDate: "Aug 22, 2026", data: rows }] : [],
    },
    "./selectors/filter-exact-payee": {
      filterExactPayee: (rows: unknown[]) => rows,
      parseSpellings: () => [],
      exactPayeeFilter: () => "CITY BUS",
    },
    "./selectors/merchant-stats": {
      buildMerchantDailyMetaBql: () => "META",
      buildMerchantDailyTotalsBql: () => "TOTALS",
      buildMerchantDailyWeightsBql: () => "WEIGHTS",
      buildMerchantDailyMoneyBql: () => "MONEY",
      asPaidTotals: () => [],
      composeMerchantStats: (meta: unknown) =>
        meta
          ? {
              transactionCount: 1,
              totalsByCurrency: [],
              firstDate: null,
              lastDate: null,
            }
          : null,
      mapMerchantDailyMeta: (table: unknown) => (table ? [] : null),
      mapMerchantDailyTotals: (table: unknown) => (table ? [] : null),
      pricedTotals: () => [],
      splitMerchantMeta: (meta: unknown) => ({ paid: meta, scheduled: [] }),
      splitMerchantTotals: () => ({ paid: [], scheduled: [] }),
    },
    "@/screens/merchants-screen/selectors/aggregate-payees": {
      PAYEE_ROLLUP_BQL: "ROLLUP",
      aggregatePayees: () => [],
    },
    "@/screens/merchant-detail-screen/selectors/merchant-spellings": {
      merchantSpellings: (opened: readonly string[]) => opened,
    },
    "./use-held-reads": { useHeldReads: (live: unknown) => live },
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
    "@/common/merchant-key": {
      merchantKey: (text: string) => text.toLowerCase(),
    },
    "@/common/date-format": { localizeDigits: (text: string) => text },
  };
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "merchant-detail-screen.tsx"),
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
    `${source}\nexports.MerchantDetailBody = MerchantDetailBody;`,
    {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    },
  );
  stateWrites = [];
  const tree = exports.MerchantDetailBody({
    payee: "CITY BUS",
    opened: ["CITY BUS"],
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

const listOf = (tree: Node): Node => findAll(tree, "SectionList")[0];
const flatStyle = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flatStyle))
    : style && typeof style === "object"
      ? (style as Record<string, unknown>)
      : {};
/** Every message the list's header and empty state put on screen. */
const failureMessages = (list: Node): string[] =>
  [list.props.ListHeaderComponent, list.props.ListEmptyComponent]
    .flatMap((slot) => findAll(slot, "CardLoadFailure"))
    .map((tile) => tile.props.message);
const texts = (node: unknown): unknown[] =>
  findAll(node, "Text").flatMap((text) => text.children);
const isThenable = (value: unknown): boolean =>
  typeof (value as { then?: unknown } | null)?.then === "function";

describe("merchant detail when only its transactions failed to load", () => {
  it("keeps the loaded header and says the transactions failed, once, in the tile", () => {
    const list = listOf(
      renderMerchantDetail({ stats: statsLoaded, journal: failed }).tree,
    );
    const header = list.props.ListHeaderComponent as Node;
    expect(header.props.testID).toBe("merchant-stats-header");
    expect(findAll(header, "CardLoadFailure")).toEqual([]);

    const empty = list.props.ListEmptyComponent as Node;
    // The tile itself is the list's empty state: no centered wrapper.
    expect(empty.type).toBe("CardLoadFailure");
    expect(empty.props.message).toBe("Failed to load transactions");
    expect(failureMessages(list)).toEqual(["Failed to load transactions"]);
    expect(texts(empty)).toEqual([]);
    expect(texts(header).includes("Failed to load merchant")).toBe(false);
    expect(list.props.sections.length).toBe(0);
  });

  it("lines the tile up with the header: the list has no inset, so the tile keeps its gutter", () => {
    const list = listOf(
      renderMerchantDetail({ stats: statsLoaded, journal: failed }).tree,
    );
    const content = flatStyle(list.props.contentContainerStyle);
    expect(content.paddingHorizontal).toBe(undefined);
    expect(content.paddingStart).toBe(undefined);
    const empty = list.props.ListEmptyComponent as Node;
    expect(empty.type).toBe("CardLoadFailure");
    // `flush` would put the text against the screen edge, 16 pt left of the
    // header's payee name.
    expect(empty.props.flush).toBe(undefined);
  });

  it("re-reads only the transactions on Try again, without the pull spinner", async () => {
    const { tree, refetched } = renderMerchantDetail({
      stats: statsLoaded,
      journal: failed,
    });
    const list = listOf(tree);
    const retry = (list.props.ListEmptyComponent as Node).props.onRetry();
    // The tile stays busy until the read settles.
    expect(isThenable(retry)).toBe(true);
    await retry;
    expect(refetched).toEqual(["journal"]);
    expect(stateWrites).toEqual([]);
    expect(list.props.refreshControl.props.refreshing).toBe(false);
  });
});

describe("merchant detail when its header failed to load", () => {
  it("shows the merchant message in the tile in place of the header, over the rows that loaded", () => {
    const list = listOf(
      renderMerchantDetail({ stats: failed, journal: journalLoaded }).tree,
    );
    const header = list.props.ListHeaderComponent as Node;
    expect(header.type).toBe("CardLoadFailure");
    expect(header.props.message).toBe("Failed to load merchant");
    expect(header.props.flush).toBe(undefined);
    expect(texts(header)).toEqual([]);
    expect(list.props.sections.length).toBe(1);
  });

  it("re-reads only the header's figures on Try again, without the pull spinner", async () => {
    const { tree, refetched } = renderMerchantDetail({
      stats: failed,
      journal: journalLoaded,
    });
    const retry = (
      listOf(tree).props.ListHeaderComponent as Node
    ).props.onRetry();
    expect(isThenable(retry)).toBe(true);
    await retry;
    expect([...refetched].sort()).toEqual([
      "meta",
      "money",
      "totals",
      "weights",
    ]);
    expect(stateWrites).toEqual([]);
  });

  it("says it once when the transactions failed too, and its Try again reads both", async () => {
    const { tree, refetched } = renderMerchantDetail({
      stats: failed,
      journal: failed,
    });
    const list = listOf(tree);
    expect(failureMessages(list)).toEqual(["Failed to load merchant"]);
    expect(list.props.ListEmptyComponent).toBe(null);
    await (list.props.ListHeaderComponent as Node).props.onRetry();
    expect([...refetched].sort()).toEqual([
      "journal",
      "meta",
      "money",
      "totals",
      "weights",
    ]);
    expect(stateWrites).toEqual([]);
  });
});

describe("merchant detail when a pull fails over what it shows", () => {
  const banners = (tree: Node): number =>
    findAll(tree, "StaleDataBanner").length;

  // Count and date range (meta), the total (totals), the total at the
  // recorded rates (weights) and as paid (money), "Monthly" (series) and the
  // spellings they are all read by (rollup): each is on screen in the header.
  for (const name of [
    "meta",
    "totals",
    "weights",
    "money",
    "series",
    "rollup",
  ]) {
    it(`keeps the header under the stale banner when its ${name} read failed`, () => {
      const { tree } = renderMerchantDetail({
        stats: statsLoaded,
        journal: journalLoaded,
        reads: { [name]: refreshFailed(statsLoaded) },
      });
      expect(banners(tree)).toBe(1);
      const list = listOf(tree);
      const header = list.props.ListHeaderComponent as Node;
      expect(header.props.testID).toBe("merchant-stats-header");
      expect(failureMessages(list)).toEqual([]);
      expect(list.props.sections.length).toBe(1);
    });
  }

  it("keeps the rows under the stale banner when the journal failed", () => {
    const { tree } = renderMerchantDetail({
      stats: statsLoaded,
      journal: refreshFailed(journalLoaded),
    });
    expect(banners(tree)).toBe(1);
    expect(listOf(tree).props.sections.length).toBe(1);
  });

  it("shows no banner when nothing failed", () => {
    const { tree } = renderMerchantDetail({
      stats: statsLoaded,
      journal: journalLoaded,
    });
    expect(banners(tree)).toBe(0);
  });

  it("shows the header's tile, not the banner, when the header never loaded", () => {
    // The total and the rate-priced total are held from an earlier visit, but
    // with no count there is no header for them to be stale in.
    const { tree } = renderMerchantDetail({
      stats: failed,
      journal: journalLoaded,
      reads: {
        totals: refreshFailed(statsLoaded),
        weights: refreshFailed(statsLoaded),
      },
    });
    expect(banners(tree)).toBe(0);
    expect(failureMessages(listOf(tree))).toEqual(["Failed to load merchant"]);
  });

  it("settles a pull whose reads all failed and turns the spinner off", async () => {
    const { tree, refetched } = renderMerchantDetail({
      stats: statsLoaded,
      journal: journalLoaded,
      rejects: [
        "meta",
        "totals",
        "weights",
        "money",
        "journal",
        "series",
        "rollup",
      ],
    });
    let rejection: unknown = null;
    await listOf(tree)
      .props.refreshControl.props.onRefresh()
      .catch((error: unknown) => {
        rejection = error;
      });
    expect(rejection).toBe(null);
    // All the page's figures come from, the spellings and the series behind
    // "Monthly" included (w23-routine/518).
    expect([...refetched].sort()).toEqual([
      "journal",
      "meta",
      "money",
      "rollup",
      "series",
      "totals",
      "weights",
    ]);
    expect(stateWrites).toEqual([true, false]);
  });
});

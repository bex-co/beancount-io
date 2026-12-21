/**
 * w23-routine/376 on Merchant detail, which pages like Transactions: a page
 * still on its way when page one was read again (a pull, a return to the app)
 * was merged into the new list, so rows went missing and others repeated.
 *
 * Renders the real screen body with just enough of React for its hooks, over
 * a real Apollo client and the real `loaded-depth` and `merge-journal-page`,
 * and drives its own `onEndReached` and pull to refresh.
 *
 * Relative requires: the jest-lite runner has no `@/` alias for value imports.
 */
import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type Entry = { entry_hash: string; narration: string };

const PAGE = 20;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Hook slots in call order, effects after the render when their deps change,
// and a state update that renders again.
let slots: any[] = [];
let cursor = 0;
let effects: (() => void)[] = [];
let scheduleRender: () => void = () => undefined;
const sameDeps = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((dep, i) => dep === b[i]);
const react = {
  Fragment: "Fragment",
  useRef: (initial: unknown) => (slots[cursor++] ??= { current: initial }),
  useState: (initial: unknown) => {
    const slot = (slots[cursor++] ??= { value: initial });
    slot.set ??= (next: unknown) => {
      slot.value =
        typeof next === "function"
          ? (next as (v: unknown) => unknown)(slot.value)
          : next;
      scheduleRender();
    };
    return [slot.value, slot.set];
  },
  useMemo: (fn: () => unknown, deps: unknown[]) => {
    const slot = slots[cursor];
    if (!slot || !sameDeps(slot.deps, deps)) slots[cursor] = { v: fn(), deps };
    return slots[cursor++].v;
  },
  useCallback: (fn: unknown, deps: unknown[]) => {
    const slot = slots[cursor];
    if (!slot || !sameDeps(slot.deps, deps)) slots[cursor] = { v: fn, deps };
    return slots[cursor++].v;
  },
  useEffect: (fn: () => void, deps: unknown[]) => {
    const i = cursor++;
    const slot = slots[i];
    if (slot && sameDeps(slot.deps, deps)) return;
    effects.push(() => {
      slots[i] = { deps };
      fn();
    });
  },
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

function transpile(file: string): string {
  return ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
}

function loadLoadedDepth(): Record<string, unknown> {
  const exports: Record<string, unknown> = {};
  const modules: Record<string, unknown> = {
    react,
    "@apollo/client": require("@apollo/client"),
  };
  new Function(
    "exports",
    "require",
    transpile(
      path.join(__dirname, "..", "..", "..", "common", "loaded-depth.ts"),
    ),
  )(exports, (id: string) => modules[id]);
  return exports;
}

/** A server that pages `entries` 50 ms after each request, or once let go. */
function makeClient(entries: Entry[]) {
  const {
    ApolloClient,
    InMemoryCache,
    ApolloLink,
    Observable,
    gql,
  } = require("@apollo/client");
  const {
    APOLLO_DEFAULT_OPTIONS,
  } = require("../../../common/apollo/default-options");
  const held = new Map<number, Promise<void>>();
  const link = new ApolloLink(
    (operation: { variables: { query: { offset: number; limit: number } } }) =>
      new Observable(
        (observer: { next: (v: unknown) => void; complete: () => void }) => {
          const { offset, limit } = operation.variables.query;
          const data = {
            getLedgerJournal: {
              __typename: "JournalResult",
              total: entries.length,
              data: entries.slice(offset, offset + limit),
            },
          };
          void (held.get(offset) ?? Promise.resolve()).then(() =>
            setTimeout(() => {
              observer.next({ data });
              observer.complete();
            }, 50),
          );
        },
      ),
  );
  const client = new ApolloClient({
    link,
    cache: new InMemoryCache(),
    defaultOptions: APOLLO_DEFAULT_OPTIONS,
  });
  const query = gql(
    fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "..",
        "common",
        "graphql",
        "queries",
        "getLedgerJournal.graphql",
      ),
      "utf8",
    ),
  );
  /** Answers for `offset` wait until the returned function is called. */
  const hold = (offset: number) => {
    let release = () => undefined as void;
    held.set(offset, new Promise<void>((done) => (release = done)));
    return () => {
      held.delete(offset);
      release();
    };
  };
  return { client, query, hold };
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}

async function mountMerchantDetail(count: number) {
  slots = [];
  effects = [];
  const entries: Entry[] = Array.from({ length: count }, (_, i) => ({
    entry_hash: `h${String(i + 1).padStart(2, "0")}`,
    narration: `item ${String(count - i).padStart(2, "0")}`,
  }));
  const { client, query, hold } = makeClient(entries);
  let watch: any = null;
  const statsLoaded = { data: { queryShell: { table: { rows: [] } } } };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      ActivityIndicator: "ActivityIndicator",
      SectionList: "SectionList",
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 0.5 },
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
      NetworkStatus: require("@apollo/client").NetworkStatus,
      useReactiveVar: () => ({}),
    },
    "@/common/loaded-depth": loadLoadedDepth(),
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
      useTranslations: () => ({ locale: "en", t: (key: string) => key }),
    },
    "@/common/hooks/use-today": { useToday: () => "2026-12-12" },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "@/generated-graphql/graphql": {
      useQueryShellQuery: () => ({
        ...statsLoaded,
        loading: false,
        refetch: async () => undefined,
      }),
      useGetLedgerJournalQuery: (options: { variables: object }) => {
        if (!watch) {
          watch = client.watchQuery({
            query,
            variables: options.variables,
            notifyOnNetworkStatusChange: true,
          });
          watch.subscribe({ next: scheduleRender, error: scheduleRender });
        }
        return {
          ...watch.getCurrentResult(),
          refetch: () => watch.refetch(),
          fetchMore: (more: object) => watch.fetchMore(more),
        };
      },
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
    "@/common/apollo/stale-data": {
      isShowingStaleDataFromQueries: () => false,
    },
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
        detections: new Map(),
        enoughHistory: new Set(),
      }),
    },
    "@/screens/transactions-screen/entry-row": { EntryRow: "EntryRow" },
    "@/screens/transactions-screen/utils/merge-journal-page": require("../../transactions-screen/utils/merge-journal-page"),
    "@/screens/transactions-screen/date-section-header": {
      DateSectionHeader: "DateSectionHeader",
    },
    "@/screens/transactions-screen/types": {
      DirectiveType: { TRANSACTION: "Transaction" },
      isJournalTransaction: () => true,
    },
    "@/screens/transactions-screen/utils/transaction-display-utils": {
      groupToSections: (rows: unknown[]) =>
        rows.length ? [{ displayDate: "Dec 12, 2026", data: rows }] : [],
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
      composeMerchantStats: () => ({
        transactionCount: count,
        totalsByCurrency: [],
        firstDate: null,
        lastDate: null,
      }),
      mapMerchantDailyMeta: () => [],
      mapMerchantDailyTotals: () => [],
      pricedTotals: () => [],
      splitMerchantMeta: (meta: unknown) => ({ paid: meta, scheduled: [] }),
      splitMerchantTotals: () => ({ paid: [], scheduled: [] }),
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
    "@/common/merchant-key": {
      merchantKey: (text: string) => text.toLowerCase(),
    },
    "@/common/date-format": { localizeDigits: (text: string) => text },
  };
  const exports: Record<string, any> = {};
  vm.runInNewContext(
    `${transpile(path.join(__dirname, "..", "merchant-detail-screen.tsx"))}\nexports.MerchantDetailBody = MerchantDetailBody;`,
    {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    },
  );

  let list: Node = { type: "none", props: {}, children: [] };
  const render = () => {
    cursor = 0;
    const tree = exports.MerchantDetailBody({
      payee: "CITY BUS",
      spellings: ["CITY BUS"],
    });
    list = findAll(tree, "SectionList")[0];
    const run = effects;
    effects = [];
    run.forEach((effect) => effect());
  };
  let queued = false;
  scheduleRender = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      render();
    });
  };
  render();
  await wait(150);
  const shown = () =>
    (list.props.sections as { data: Entry[] }[]).flatMap((section) =>
      section.data.map((row) => row.narration),
    );
  const endReached = async () => {
    list.props.onEndReached();
    await wait(100);
  };
  // The reader scrolls to the second page.
  await endReached();
  expect(shown().length).toBe(2 * PAGE);
  return {
    client,
    hold,
    shown,
    endReached,
    all: entries.map((row) => row.narration),
    pull: () =>
      findAll(
        list.props.refreshControl,
        "ThemedRefreshControl",
      )[0].props.onRefresh(),
  };
}

describe("merchant detail when page one is read again while page three loads", () => {
  const {
    refreshOnForeground,
  } = require("../../../common/apollo/refresh-on-foreground");

  async function pageThreeOnItsWay(
    screen: Awaited<ReturnType<typeof mountMerchantDetail>>,
  ) {
    const release = screen.hold(2 * PAGE);
    void screen.endReached();
    await wait(100);
    return release;
  }

  it("lists every transaction once, in order, after a pull", async () => {
    const screen = await mountMerchantDetail(72);
    const release = await pageThreeOnItsWay(screen);
    await screen.pull();
    await wait(150);
    expect(screen.shown()).toEqual(screen.all.slice(0, PAGE));
    release();
    await wait(300);
    // Asked after the rows the pull replaced: not appended after a gap.
    expect(screen.shown()).toEqual(screen.all.slice(0, PAGE));
    for (let i = 0; i < 6; i += 1) await screen.endReached();
    expect(screen.shown()).toEqual(screen.all);
  });

  it("lists every transaction once, in order, after a return to the app", async () => {
    const screen = await mountMerchantDetail(72);
    const release = await pageThreeOnItsWay(screen);
    await refreshOnForeground(screen.client, () => undefined);
    await wait(300);
    // Still at its end, the list asks for page three again and shares the
    // request on its way.
    void screen.endReached();
    await wait(100);
    release();
    await wait(300);
    expect(screen.shown()).toEqual(screen.all.slice(0, 3 * PAGE));
    for (let i = 0; i < 6; i += 1) await screen.endReached();
    expect(screen.shown()).toEqual(screen.all);
  });
});

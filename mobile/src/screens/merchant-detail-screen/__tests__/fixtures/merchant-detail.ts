/**
 * Mounts the real merchant detail body for the unit runner, which lacks React
 * Native: just enough of React for its hooks, over a real Apollo client and
 * the real selectors, and a small ledger that answers the screen's statements
 * 5 ms after each is asked, or once let go.
 *
 * Relative requires: the jest-lite runner has no `@/` alias for value imports.
 */
import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  NetworkStatus,
  Observable,
  gql,
} from "@apollo/client";
import { APOLLO_DEFAULT_OPTIONS } from "../../../../common/apollo/default-options";

type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
export type Entry = {
  date: string;
  payee: string;
  narration: string;
  amount: number;
};
/** The reads behind the page, by what they are for. */
export type Read =
  "rollup" | "series" | "meta" | "totals" | "weights" | "money" | "journal";
/** What the page shows at one moment. */
type View = {
  skeleton: boolean;
  /** The header's texts, joined: name, count, "Monthly", total, dates. */
  header: string;
  recurring: boolean;
  rows: string[];
  refreshing: boolean;
  stale: boolean;
};

const TODAY = "2026-12-25";
const SCREEN = path.join(__dirname, "..", "..");
const SRC = path.join(SCREEN, "..", "..");
export const wait = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

function transpile(file: string): string {
  return ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
}

const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

/** Hook slots in call order, effects after the render when their deps change. */
function miniReact(scheduleRender: () => void) {
  const slots: any[] = [];
  let cursor = 0;
  let effects: (() => void)[] = [];
  const sameDeps = (a?: unknown[], b?: unknown[]) =>
    !!a && !!b && a.length === b.length && a.every((dep, i) => dep === b[i]);
  const memo = (make: () => unknown, deps: unknown[]) => {
    const i = cursor++;
    if (!sameDeps(slots[i]?.deps, deps)) slots[i] = { value: make(), deps };
    return slots[i].value;
  };
  const react = {
    Fragment: "Fragment",
    useRef: (initial: unknown) => (slots[cursor++] ??= { current: initial }),
    useState: (initial: unknown) => {
      const slot = (slots[cursor++] ??= { value: initial });
      slot.set ??= (next: any) => {
        slot.value = typeof next === "function" ? next(slot.value) : next;
        scheduleRender();
      };
      return [slot.value, slot.set];
    },
    useMemo: memo,
    useCallback: (fn: unknown, deps: unknown[]) => memo(() => fn, deps),
    useEffect: (fn: () => void, deps?: unknown[]) => {
      const i = cursor++;
      if (deps && sameDeps(slots[i]?.deps, deps)) return;
      effects.push(() => {
        slots[i] = { deps };
        fn();
      });
    },
    createElement: (type: unknown, props: any, ...children: unknown[]) => ({
      type,
      props: props ?? {},
      children: children
        .flat()
        .filter((child) => child != null && child !== false),
    }),
  };
  const render = (component: () => Node): Node => {
    cursor = 0;
    const tree = component();
    const run = effects;
    effects = [];
    run.forEach((effect) => effect());
    return tree;
  };
  return { react, render };
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}

const document = (name: string) =>
  gql(
    fs.readFileSync(
      path.join(SRC, "common", "graphql", "queries", `${name}.graphql`),
      "utf8",
    ),
  );

function readOf(operation: string, statement: string): Read {
  if (operation === "GetLedgerJournal") return "journal";
  if (statement.includes("min(date)")) return "rollup";
  if (statement.includes("txn_date")) return "series";
  if (statement.includes("FROM #entries")) return "meta";
  if (statement.includes("weight")) return "weights";
  return statement.includes("cost_number IS NULL") ? "money" : "totals";
}

/** Entries grouped by `key`, as `GROUP BY` does. */
function groups(entries: readonly Entry[], key: (entry: Entry) => string) {
  const byKey = new Map<string, Entry[]>();
  for (const entry of entries) {
    byKey.set(key(entry), [...(byKey.get(key(entry)) ?? []), entry]);
  }
  return [...byKey];
}

/** The rows of each statement: every entry is spent from cash, in dollars. */
function queryShell(read: Read, statement: string, entries: readonly Entry[]) {
  const table = (names: string[], rows: unknown[][]) => ({
    queryShell: {
      __typename: "QueryShellResult",
      table: {
        __typename: "QueryResultTable",
        types: names.map((name) => ({
          __typename: "QueryResultColumn",
          name,
          dtype: "str",
        })),
        rows,
      },
    },
  });
  if (read === "rollup") {
    return table(
      ["payee", "transaction_count", "first_date", "last_date"],
      groups(entries, (entry) => entry.payee).map(([payee, own]) => {
        const dates = own.map((entry) => entry.date).sort();
        return [payee, own.length, dates[0], dates[dates.length - 1]];
      }),
    );
  }
  if (read === "series") {
    return table(
      ["txn_date", "payee", "amount", "currency", "account"],
      entries.map(({ date, payee, amount }) => {
        return [date, payee, String(amount), "USD", "Expenses:Fees"];
      }),
    );
  }
  const spellings = [...statement.matchAll(/payee = "([^"]*)"/g)].map(
    (match) => match[1],
  );
  const days = groups(
    entries.filter((entry) => spellings.includes(entry.payee)),
    (entry) => entry.date,
  );
  if (read === "meta") {
    return table(
      ["date", "transaction_count"],
      days.map(([date, own]) => [date, own.length]),
    );
  }
  const sign = read === "money" ? -1 : 1;
  return table(
    ["date", "currency", "total"],
    days.map(([date, own]) => [
      date,
      "USD",
      String(sign * own.reduce((sum, entry) => sum + entry.amount, 0)),
    ]),
  );
}

export async function mountMerchantDetail(payee: string, start: Entry[]) {
  let entries = start;
  const sent: string[] = [];
  const held = new Map<string, Promise<void>>();
  const lost = new Set<Read>();
  const link = new ApolloLink(
    (operation) =>
      new Observable((observer) => {
        const { query } = operation.variables;
        const read = readOf(operation.operationName, query);
        const ask = query.offset ? `${read}@${query.offset}` : read;
        sent.push(ask);
        void (held.get(ask) ?? Promise.resolve()).then(() =>
          setTimeout(() => {
            if (lost.has(read)) {
              observer.error(new Error("Network request failed"));
              return;
            }
            const pattern = /^payee:"(.*)"$/.exec(query.filter ?? "")?.[1];
            const rows = entries
              .filter((entry) => new RegExp(pattern!, "i").test(entry.payee))
              .map((entry) => ({ ...entry, entry_hash: entry.narration }));
            observer.next({
              data:
                read === "journal"
                  ? {
                      getLedgerJournal: {
                        __typename: "JournalResult",
                        total: rows.length,
                        data: rows.slice(
                          query.offset,
                          query.offset + query.limit,
                        ),
                      },
                    }
                  : queryShell(read, query, entries),
            });
            observer.complete();
          }, 5),
        );
      }),
  );
  const client = new ApolloClient({
    link,
    cache: new InMemoryCache(),
    defaultOptions: APOLLO_DEFAULT_OPTIONS,
  });

  let draw: () => void = () => undefined;
  let queued = false;
  const { react, render } = miniReact(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      draw();
    });
  });
  const [, redraw] = react.useState(0);

  /** As `useQuery`: other variables are asked for while the screen renders. */
  const watchedBy =
    (query: ReturnType<typeof document>) =>
    ({ variables, notifyOnNetworkStatusChange }: any) => {
      const slot = react.useRef(null) as { current: any };
      const asked = JSON.stringify(variables);
      if (!slot.current) {
        const watch = client.watchQuery({
          query,
          variables,
          notifyOnNetworkStatusChange,
        });
        const next = () => redraw((n: number) => n + 1);
        const error = () => {
          watch.resubscribeAfterError(next, error);
          next();
        };
        watch.subscribe(next, error);
        slot.current = {
          watch,
          asked,
          refetch: () => watch.refetch(),
          fetchMore: (more: any) => watch.fetchMore(more),
        };
      } else if (slot.current.asked !== asked) {
        slot.current.asked = asked;
        void slot.current.watch.setVariables(variables);
      }
      const { watch, refetch, fetchMore } = slot.current;
      return { ...watch.getCurrentResult(), refetch, fetchMore };
    };

  const graphql = {
    useQueryShellQuery: watchedBy(document("queryShell")),
    useGetLedgerJournalQuery: watchedBy(document("getLedgerJournal")),
  };
  const merchants = path.join(SRC, "screens", "merchants-screen");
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
      NetworkStatus,
      isNetworkRequestSettled:
        require("@apollo/client").isNetworkRequestSettled,
      useReactiveVar: () => ({}),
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
        t: (key: string, values?: { count?: number }) =>
          key === "merchantsTransactionCount" ? `x${values?.count}` : key,
      }),
    },
    "@/common/hooks/use-today": { useToday: () => TODAY },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "@/generated-graphql/graphql": graphql,
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => "ledger-1",
    },
    "@/components/dashboard-scroll-view": {
      ThemedRefreshControl: "ThemedRefreshControl",
    },
    "@/components/account-type-icon": { AccountTypeIcon: "AccountTypeIcon" },
    "@/components/amount-text": { AmountText: "Text" },
    "@/components/amount-text/hero-amount-fit": { HERO_AMOUNT_FIT: {} },
    "@/components/stale-data-banner": { StaleDataBanner: "StaleDataBanner" },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/common/apollo/stale-data": require("../../../../common/apollo/stale-data"),
    "@/common/vars/merchant-recurring-overrides": {
      merchantRecurringOverridesVar: () => ({}),
      overrideFor: () => null,
      toggleRecurringOverride: () => undefined,
    },
    "@/screens/transactions-screen/entry-row": { EntryRow: "EntryRow" },
    "@/screens/transactions-screen/utils/merge-journal-page": require("../../../transactions-screen/utils/merge-journal-page"),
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
    "@/screens/merchants-screen/selectors/aggregate-payees": require("../../../merchants-screen/selectors/aggregate-payees"),
    "@/screens/merchants-screen/selectors/merchant-sections": require("../../../merchants-screen/selectors/merchant-sections"),
    "@/screens/merchants-screen/selectors/resolve-recurring": require("../../../merchants-screen/selectors/resolve-recurring"),
    "./selectors/detect-recurrence": require("../../../merchants-screen/selectors/detect-recurrence"),
    "./selectors/payee-series": require("../../../merchants-screen/selectors/payee-series"),
    "@/screens/merchant-detail-screen/selectors/merchant-spellings": require("../../selectors/merchant-spellings"),
    "./selectors/filter-exact-payee": require("../../selectors/filter-exact-payee"),
    "./selectors/merchant-stats": require("../../selectors/merchant-stats"),
    "./selectors/merchant-date-range": {
      merchantDateRangeText: (first: string, last: string) =>
        `${first}..${last}`,
    },
    "./selectors/format-merchant-total": {
      formatMerchantRowsTotals: () => [],
      formatMerchantTotals: (rows: { currency: string; total: number }[]) =>
        rows.map((row) => `${-row.total} ${row.currency}`),
      totalInSentence: (line: string) => line,
    },
    "@/common/hooks/use-ledger-read-context": {
      useLedgerReadContext: () => ({ primaryCurrency: "USD" }),
    },
    "./merchant-detail-skeleton": {
      MerchantDetailSkeleton: "MerchantDetailSkeleton",
    },
    "@/common/merchant-key": require("../../../../common/merchant-key"),
    "@/common/date-format": { localizeDigits: (text: string) => text },
  };
  const load = (file: string, tail = ""): Record<string, any> => {
    const exports: Record<string, any> = {};
    vm.runInNewContext(`${transpile(file)}\n${tail}`, {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    });
    return exports;
  };
  modules["@/common/loaded-depth"] = load(
    path.join(SRC, "common", "loaded-depth.ts"),
  );
  modules["@/screens/merchants-screen/use-payee-recurrence"] = load(
    path.join(merchants, "use-payee-recurrence.ts"),
  );
  modules["./use-held-reads"] = load(path.join(SCREEN, "use-held-reads.ts"));
  const { MerchantDetailBody } = load(
    path.join(SCREEN, "merchant-detail-screen.tsx"),
    "exports.MerchantDetailBody = MerchantDetailBody;",
  );

  const opened = [payee];
  let list: Node | undefined;
  /** Each view that differed from the one before it. */
  const drawn: View[] = [];
  draw = () => {
    const tree = render(() => MerchantDetailBody({ payee, opened }));
    list = findAll(tree, "SectionList")[0];
    const header = list?.props.ListHeaderComponent;
    const view: View = {
      skeleton: !list,
      header: findAll(header, "Text")
        .flatMap((text) => text.children)
        .filter((text) => !String(text).startsWith("merchantsRecurring"))
        .join(" · "),
      recurring: findAll(header, "Switch")[0]?.props.value ?? false,
      rows: (list?.props.sections ?? []).flatMap((section: { data: Entry[] }) =>
        section.data.map((row) => row.narration),
      ),
      refreshing: list?.props.refreshControl.props.refreshing ?? false,
      stale: findAll(tree, "StaleDataBanner").length > 0,
    };
    if (JSON.stringify(view) !== JSON.stringify(drawn[drawn.length - 1])) {
      drawn.push(view);
    }
  };
  draw();
  await wait(40);

  return {
    client,
    /** Reads asked for since the last `forget`, a further page as `journal@20`. */
    sent,
    drawn,
    view: () => drawn[drawn.length - 1]!,
    forget: () => {
      sent.length = 0;
      drawn.splice(0, drawn.length - 1);
    },
    /** The ledger changes elsewhere. */
    change: (next: Entry[]) => {
      entries = next;
    },
    /** This read fails until `lose` is called without it. */
    lose: (...reads: Read[]) => {
      lost.clear();
      reads.forEach((read) => lost.add(read));
    },
    /** Answers to `ask` wait until the returned function is called. */
    hold: (ask: string) => {
      let release = () => undefined as void;
      held.set(ask, new Promise<void>((done) => (release = done)));
      return () => {
        held.delete(ask);
        release();
      };
    },
    endReached: async () => {
      list!.props.onEndReached();
      await wait(30);
    },
    pull: (): Promise<void> => list!.props.refreshControl.props.onRefresh(),
  };
}

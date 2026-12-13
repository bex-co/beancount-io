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
import type { DocumentNode, ObservableQuery } from "@apollo/client";
import { APOLLO_DEFAULT_OPTIONS } from "../../../common/apollo/default-options";
import * as invalidation from "../../../common/apollo/invalidate-ledger";
import { refreshOnForeground } from "../../../common/apollo/refresh-on-foreground";
import { tabFocusRefreshDue } from "../../../components/lazy-tab-screen/tab-focus-gate";
import { homeRefresh } from "../../home-screen/home-refresh";
import { addEntriesSucceeded } from "../hooks/add-entries-result";

/**
 * w23-routine/400: one save from Home's + sent 25 read requests where 14 were
 * needed. Home handed the add flow a refetch of its own, and the tab-focus
 * refresh ran as the form popped back onto Home; both went out beside the
 * save's own read-back, which skips deduplication on purpose (w21/904).
 *
 * Runs the save the app runs: the real `useAddEntriesToRemote` and
 * `invalidateLedgerData` on a real ApolloClient, the real Home screen for what
 * it hands the add flow, and the real tab-focus gate and refresh for the
 * return to Home. The ledger's reads are watched with the app's own fetch
 * policy and answered by a link that counts each request. Every step waits for
 * the state it needs, never for a fixed time.
 */

const LEDGER = "user/ledger";

// Home's reads and the Transactions tab's first page, with the operation names
// the app sends. Each reads a root field a save evicts.
const READS: { name: string; field: string; variables: object }[] = [
  {
    name: "getLedgerErrors",
    field: "getLedgerErrors",
    variables: { ledgerId: LEDGER },
  },
  {
    name: "QueryShell",
    field: "queryShell",
    variables: { ledgerId: LEDGER, query: "scheduled" },
  },
  {
    name: "LedgerReadContext",
    field: "getLedger",
    variables: { ledgerId: LEDGER },
  },
  {
    name: "LedgerPrices",
    field: "getLedgerCommodities",
    variables: { ledgerId: LEDGER },
  },
  {
    name: "LedgerManagedPrices",
    field: "getLedgerManagedPrices",
    variables: { ledgerId: LEDGER },
  },
  {
    name: "GetLedgerJournal",
    field: "getLedgerJournal",
    variables: { ledgerId: LEDGER, query: { limit: 15 } },
  },
  {
    name: "GetLedgerJournal",
    field: "getLedgerJournal",
    variables: { ledgerId: LEDGER, query: { subtypes: ["budget"] } },
  },
  {
    name: "GetLedgerJournal",
    field: "getLedgerJournal",
    variables: { ledgerId: LEDGER, query: { limit: 50, offset: 0 } },
  },
  {
    name: "GetLedgerIntervalTotals",
    field: "getLedgerIntervalTotals",
    variables: { ledgerId: LEDGER, accountName: "Expenses" },
  },
  { name: "GetFeed", field: "getFeed", variables: { limit: 10 } },
  {
    name: "BalanceSheet",
    field: "getLedgerBalanceSheet",
    variables: { ledgerId: LEDGER, conversion: "market" },
  },
  {
    name: "BalanceSheetBasis",
    field: "getLedgerBalanceSheet",
    variables: { ledgerId: LEDGER, conversion: "at_cost" },
  },
  { name: "GetLedger", field: "getLedger", variables: { ledgerId: LEDGER } },
  {
    name: "LedgerAccountCloseDates",
    field: "getLedgerAccountDirectives",
    variables: { ledgerId: LEDGER },
  },
  {
    name: "ledgerMeta",
    field: "ledgerMeta",
    variables: { ledgerId: LEDGER },
  },
];

const documentOf = (read: (typeof READS)[number]): DocumentNode => {
  const names = Object.keys(read.variables);
  const declared = names.map((name) => `$${name}: JSON`).join(", ");
  const passed = names.map((name) => `${name}: $${name}`).join(", ");
  return gql(`query ${read.name}(${declared}) { ${read.field}(${passed}) }`);
};

const ADD_ENTRIES = gql(
  "mutation addEntries($entriesInput: JSON, $ledgerId: JSON) { addEntries(entriesInput: $entriesInput, ledgerId: $ledgerId) }",
);

/** The server: answers each request on a later turn, stamped with the ledger's revision. */
function makeServer() {
  const state = { revision: 0, inFlight: 0, sent: [] as string[] };
  const link = new ApolloLink(
    (operation) =>
      new Observable((observer) => {
        const isWrite = operation.operationName === "addEntries";
        state.sent.push(
          `${operation.operationName} ${JSON.stringify(operation.variables)}`,
        );
        state.inFlight += 1;
        const timer = setTimeout(() => {
          state.inFlight -= 1;
          if (isWrite) state.revision += 1;
          const field = (operation.query.definitions[0] as any).selectionSet
            .selections[0].name.value;
          observer.next({
            data: {
              [field]: isWrite
                ? { success: true }
                : { revision: state.revision },
            },
          });
          observer.complete();
        }, 0);
        return () => clearTimeout(timer);
      }),
  );
  const client = new ApolloClient({
    link,
    cache: new InMemoryCache(),
    defaultOptions: APOLLO_DEFAULT_OPTIONS,
  });
  return { client, state };
}

/** Wait until `condition` holds, yielding to the event loop between checks. */
async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Never saw ${what}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

function transpile(file: string): string {
  return ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
}

/** The real save hook, bound to `client`. */
function loadSaveHook(client: ReturnType<typeof makeServer>["client"]) {
  const modules: Record<string, unknown> = {
    react: { useCallback: (fn: unknown) => fn },
    "@apollo/client": { useApolloClient: () => client },
    "@/generated-graphql/graphql": {
      useAddEntriesMutation: () => [
        (options: { variables: object }) =>
          client.mutate({ mutation: ADD_ENTRIES, ...options }),
        {},
      ],
    },
    "@/common/apollo/invalidate-ledger": invalidation,
    "@/common/entry-write": {
      useEntryWrite: () => ({
        send: (write: () => Promise<unknown>) => write(),
        withRequestId: (variables: object) => variables,
      }),
    },
    "./add-entries-result": { addEntriesSucceeded },
  };
  const exports: Record<string, any> = {};
  vm.runInNewContext(
    transpile(
      path.join(__dirname, "..", "hooks", "use-add-entries-to-remote.ts"),
    ),
    {
      exports,
      require: (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected dependency: ${id}`);
        return modules[id];
      },
    },
  );
  return exports.useAddEntriesToRemote();
}

/**
 * The real Home screen over the watched reads. React is stubbed with state
 * slots, so a second render shows what a refresh changed. `handedOver`
 * collects whatever Home registers for the add flow to run after the save.
 */
function loadHome(watch: (name: string) => ObservableQuery) {
  const handedOver = new Map<string, () => Promise<void>>();
  const slots: unknown[] = [];
  let cursor = 0;
  const react = {
    Fragment: "Fragment",
    useState: (initial: unknown) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [
        slots[index],
        (next: unknown) => {
          slots[index] = typeof next === "function" ? next(slots[index]) : next;
        },
      ];
    },
    useRef: (current: unknown) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current };
      return slots[index];
    },
    useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn,
    useEffect: () => undefined,
    createElement: (type: unknown, props: any, ...children: unknown[]) => ({
      type,
      props: props ?? {},
      children: children.flat().filter((c) => c != null && c !== false),
    }),
  };
  const read = (name: string) => ({
    data: watch(name).getCurrentResult().data,
    loading: false,
    primaryCurrency: "USD",
    refetch: () => watch(name).refetch(),
  });
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      View: "View",
    },
    "expo-router": { useRouter: () => ({ navigate: () => undefined }) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/hooks/use-today": { useToday: () => "2026-12-13" },
    "@/common/guest/guest-context": { useGuest: () => null },
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => LEDGER,
    },
    "@/components": {
      DashboardScrollView: "DashboardScrollView",
      LedgerDrawerHeader: "LedgerDrawerHeader",
      StaleDataBanner: "StaleDataBanner",
    },
    "@/screens/home-screen/components/recent-transactions-card": {
      RecentTransactionsCard: "RecentTransactionsCard",
    },
    "@/screens/home-screen/components/spending-card": {
      SpendingCard: "SpendingCard",
    },
    "@/screens/home-screen/components/budget-card": {
      BudgetCard: "BudgetCard",
    },
    "@/screens/home-screen/components/feed-card": { FeedCard: "FeedCard" },
    "@/common/apollo/card-load-state": {
      selectReadContextState: () => "ready",
    },
    "@/screens/home-screen/home-refresh": { homeRefresh },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({ canWrite: true }),
    },
    // Any slot Home registers a callback in is one the add flow ran. A slot
    // holds the last registration.
    "@/common/globalFnFactory": new Proxy(
      {},
      {
        get: (_target, slot) => ({
          setFn: (callback: () => Promise<void>) =>
            handedOver.set(String(slot), callback),
        }),
      },
    ),
    "@/common/hooks/use-ledger-errors": {
      useLedgerErrors: () => read("getLedgerErrors"),
    },
    "@/common/hooks/use-ledger-read-context": {
      useLedgerReadContext: () => read("LedgerReadContext"),
    },
    "@/screens/home-screen/hooks/use-balance-sheet": {
      useBalanceSheet: () => read("BalanceSheet"),
    },
    "@/screens/home-screen/hooks/use-balance-sheet-basis": {
      useBalanceSheetBasis: () => read("BalanceSheetBasis"),
    },
    "@/common/hooks/use-ledger-prices": {
      useLedgerPrices: () => ({
        ...read("LedgerPrices"),
        refetch: () =>
          Promise.all([
            watch("LedgerPrices").refetch(),
            watch("LedgerManagedPrices").refetch(),
          ]),
      }),
    },
  };
  const exports: Record<string, any> = {};
  vm.runInNewContext(
    `${transpile(path.join(__dirname, "..", "..", "home-screen", "home-screen.tsx"))}\nexports.HomeScreenImpl = HomeScreenImpl;`,
    {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    },
  );
  const render = (): Node => {
    cursor = 0;
    return exports.HomeScreenImpl();
  };
  return { render, handedOver };
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}

const cardSignals = (tree: Node) =>
  ["RecentTransactionsCard", "SpendingCard", "BudgetCard", "FeedCard"].map(
    (card) => findAll(tree, card)[0]?.props.refreshSignal,
  );

describe("a save from Home's +", () => {
  it("reads each of the ledger's reads back once, and Home shows the write", async () => {
    const { client, state } = makeServer();
    // Several watchers share some reads, as Home's cards do; each still costs
    // one request (w23-routine/365).
    const watchers = [...READS, READS[0], READS[2], READS[2], READS[12]].map(
      (read) => {
        const watcher = client.watchQuery({
          query: documentOf(read),
          variables: read.variables,
        });
        watcher.subscribe({ next: () => undefined, error: () => undefined });
        return { read, watcher };
      },
    );
    const watch = (name: string) =>
      watchers.find(({ read }) => read.name === name)!.watcher;
    const showsRevision = (revision: number) =>
      watchers.every(({ read, watcher }) => {
        const result = watcher.getCurrentResult();
        return (
          result.networkStatus === NetworkStatus.ready &&
          (result.data as any)?.[read.field]?.revision === revision
        );
      });
    await until(
      () => state.inFlight === 0 && showsRevision(0),
      "the first load settle",
    );

    // Home is on screen and has had focus, as LazyTabScreen records it.
    const home = loadHome(watch);
    const before = home.render();
    expect(cardSignals(before)).toEqual([0, 0, 0, 0]);
    const header = findAll(before, "LedgerDrawerHeader")[0]!;
    const [enterNew, scanReceipt] = header.props.action.items;
    scanReceipt.onPress();
    enterNew.onPress();

    // Done on the form.
    state.sent = [];
    const { mutate } = loadSaveHook(client);
    const written = await mutate({
      variables: { entriesInput: [{ payee: "Probe" }], ledgerId: LEDGER },
    });
    expect(addEntriesSucceeded(written)).toBe(true);
    // What the add flow ran after a successful save.
    for (const callback of home.handedOver.values()) void callback();
    // The form pops back onto Home, which runs LazyTabScreen's focus refresh.
    if (tabFocusRefreshDue()) {
      void refreshOnForeground(client, () =>
        invalidation.ledgerRevisionVar(invalidation.ledgerRevisionVar() + 1),
      );
    }

    await until(
      () => state.inFlight === 0 && showsRevision(1),
      "every read show the write",
    );
    const reads = state.sent.filter((sent) => !sent.startsWith("addEntries"));
    const expected = READS.map(
      (read) => `${read.name} ${JSON.stringify(read.variables)}`,
    );
    expect(reads.slice().sort()).toEqual(expected.slice().sort());
    // No Home card was asked to read again on top.
    expect(cardSignals(home.render())).toEqual([0, 0, 0, 0]);
  });
});

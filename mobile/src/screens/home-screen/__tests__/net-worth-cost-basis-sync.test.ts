import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

/**
 * w23-routine/285: Home reads Net Worth from two independent Apollo queries
 * (`BalanceSheet` at market and `BalanceSheetBasis` at cost / units). After a
 * write, they refetch separately. Drives the real `HomeScreen` across both
 * race directions and `basisError` to pin that:
 * - a pure-cash ledger never emits a `Cost … · Unrealized …` footnote;
 * - an investment ledger never emits a shifted unrealized figure while one
 *   query is still in flight, and omits the footnote when `BalanceSheetBasis`
 *   errors while keeping its `At market value` status caption honest;
 * - both hooks set `notifyOnNetworkStatusChange: true` so Apollo actually
 *   reports refetch `loading: true` transitions to `HomeScreen`.
 */
type Node = { type: unknown; props: Record<string, any>; children: any[] };

const sourceRoot = path.join(__dirname, "../../..");

let slots = new Map<any, any[]>();
let activeSlots: any[] = [];
let cursor = 0;

const react = {
  Fragment: "Fragment",
  createElement(type: any, props: any, ...children: any[]): any {
    const supplied = { ...props, children: children.flat().filter(Boolean) };
    if (typeof type !== "function") {
      return { type, props: supplied, children: supplied.children };
    }
    const previous = activeSlots;
    const previousCursor = cursor;
    activeSlots = slots.get(type) ?? [];
    slots.set(type, activeSlots);
    cursor = 0;
    try {
      return type(supplied);
    } finally {
      activeSlots = previous;
      cursor = previousCursor;
    }
  },
  useState(initial: any) {
    const owned = activeSlots;
    const index = cursor++;
    if (!(index in owned)) {
      owned[index] = typeof initial === "function" ? initial() : initial;
    }
    return [
      owned[index],
      (value: any) => {
        owned[index] =
          typeof value === "function" ? value(owned[index]) : value;
      },
    ];
  },
  useRef(initial: any) {
    const index = cursor++;
    return (activeSlots[index] ??= { current: initial });
  },
  useMemo: (factory: () => any) => factory(),
  useCallback: (callback: any) => callback,
  useEffect(effect: () => void, dependencies: any[]) {
    const index = cursor++;
    const previous = activeSlots[index];
    if (!previous || dependencies.some((value, i) => value !== previous[i])) {
      activeSlots[index] = dependencies;
      effect();
    }
  },
};

let ledgerId = "owner/cash-only";
let balanceSheetState: { data?: any; loading: boolean; error?: Error };
let basisState: { data?: any; loading: boolean; error?: Error };
let pricesState: {
  prices?: any[];
  managed?: any[];
  data?: any;
  loading: boolean;
  error?: Error;
};

const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}(${JSON.stringify(params)})` : key;

const loaded = new Map<string, any>();
function load(target: string): any {
  const file =
    [target, `${target}.ts`, `${target}.tsx`, path.join(target, "index.ts")]
      .filter((candidate) => fs.existsSync(candidate))
      .find((candidate) => fs.statSync(candidate).isFile()) ?? target;
  if (loaded.has(file)) return loaded.get(file);
  const exports: Record<string, any> = {};
  loaded.set(file, exports);
  const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  vm.runInNewContext(source, {
    exports,
    module: { exports },
    React: react,
    require(id: string) {
      if (id === "react") return react;
      if (id === "react-native") {
        return {
          StyleSheet: { create: (styles: unknown) => styles },
          View: "View",
        };
      }
      if (id === "@expo/vector-icons") {
        return {
          Ionicons: "Ionicons",
          MaterialCommunityIcons: "MaterialCommunityIcons",
        };
      }
      if (id === "expo-router") return { useRouter: () => ({ navigate() {} }) };
      if (id === "@/common/hooks/use-translations") {
        return { useTranslations: () => ({ t, locale: "en" }) };
      }
      if (id === "@/common/hooks/use-ledger-access") {
        return { useLedgerAccess: () => ({ canWrite: true }) };
      }
      if (id === "@/common/hooks/use-ledger-read-context") {
        return {
          useLedgerReadContext: () => ({
            primaryCurrency: "USD",
            data: { ledgerMeta: { operatingCurrencies: ["USD"] } },
            error: undefined,
            refetch: async () => undefined,
          }),
        };
      }
      if (id === "@/common/hooks/use-ledger-errors") {
        return {
          useLedgerErrors: () => ({ refetch: async () => undefined }),
        };
      }
      if (id === "@/common/hooks/use-ledger-prices") {
        return {
          useLedgerPrices: () => ({
            ...pricesState,
            refetch: async () => undefined,
          }),
        };
      }
      if (id === "@/common/hooks/use-today") {
        return { useToday: () => "2026-12-08" };
      }
      if (id === "@/common/hooks") {
        return { useThemeStyle: (fn: (theme: any) => any) => fn({}) };
      }
      if (id === "@/common/theme") {
        return { useTheme: () => ({ colorTheme: {} }) };
      }
      if (id === "@/common/guest/guest-context") {
        return { useGuest: () => null };
      }
      if (id === "@/common/globalFnFactory") {
        return { AddTransactionCallback: { setFn() {} } };
      }
      if (id === "@/components/ledger-guard") {
        return {
          LedgerGuard: "LedgerGuard",
          useLedgerGuard: () => ledgerId,
        };
      }
      if (id === "@/components") {
        return {
          DashboardScrollView: "DashboardScrollView",
          LedgerDrawerHeader: "LedgerDrawerHeader",
          StaleDataBanner: "StaleDataBanner",
        };
      }
      if (id === "@/components/valuation-sheet") {
        return { ValuationSheet: "ValuationSheet" };
      }
      if (id === "@/config") {
        return { config: { features: { agentChat: false } } };
      }
      if (id === "currency-icons") return require("currency-icons");
      if (id === "@/screens/home-screen/hooks/use-balance-sheet") {
        return {
          useBalanceSheet: () => ({
            ...balanceSheetState,
            refetch: async () => undefined,
          }),
        };
      }
      if (id === "@/screens/home-screen/hooks/use-balance-sheet-basis") {
        return {
          useBalanceSheetBasis: () => ({
            ...basisState,
            refetch: async () => undefined,
          }),
        };
      }
      const cards: Record<string, string> = {
        "account-charts-card": "AccountChartsCard",
        "recent-transactions-card": "RecentTransactionsCard",
        "spending-card": "SpendingCard",
        "budget-card": "BudgetCard",
        "feed-card": "FeedCard",
        "ask-ai-card": "AskAiCard",
      };
      const card = cards[path.basename(id)];
      if (card) return { [card]: card };
      if (id.startsWith("@/")) return load(path.join(sourceRoot, id.slice(2)));
      if (id.startsWith(".")) return load(path.resolve(path.dirname(file), id));
      throw new Error(`Unexpected dependency: ${id}`);
    },
  });
  return exports;
}

const { HomeScreen } = load(
  path.join(sourceRoot, "screens/home-screen/home-screen"),
);

const find = (node: any, type: string): Node | undefined => {
  if (!node || typeof node !== "object") return undefined;
  if (node.type === type) return node;
  for (const child of node.children ?? []) {
    const match = find(child, type);
    if (match) return match;
  }
  return undefined;
};

const renderChartsCard = () => {
  const tree = react.createElement(HomeScreen, {});
  const card = find(tree, "AccountChartsCard");
  if (!card) throw new Error("AccountChartsCard not found");
  return card.props;
};

const cashMarket = (usd: string) => ({
  getLedgerBalanceSheet: {
    netWorthData: [{ date: "2026-12-08", balance: { USD: usd } }],
    assetsData: [{ date: "2026-12-08", balance: { USD: usd } }],
    liabilitiesData: [],
  },
});

const cashBasis = (usd: string) => ({
  cost: {
    netWorthData: [{ date: "2026-12-08", balance: { USD: usd } }],
    assetsData: [{ date: "2026-12-08", balance: { USD: usd } }],
    liabilitiesData: [],
  },
  units: {
    netWorthData: [{ date: "2026-12-08", balance: { USD: usd } }],
    assetsData: [{ date: "2026-12-08", balance: { USD: usd } }],
    liabilitiesData: [],
  },
  byCost: {
    netWorthData: [{ date: "2026-12-08", balance: { "USD {}": usd } }],
    assetsData: [{ date: "2026-12-08", balance: { "USD {}": usd } }],
    liabilitiesData: [],
  },
});

const investmentBasis = (costUsd: string) => ({
  cost: {
    netWorthData: [{ date: "2026-12-08", balance: { USD: costUsd } }],
    assetsData: [{ date: "2026-12-08", balance: { USD: costUsd } }],
    liabilitiesData: [],
  },
  units: {
    netWorthData: [
      { date: "2026-12-08", balance: { USD: "900", RGAGX: "500" } },
    ],
    assetsData: [{ date: "2026-12-08", balance: { USD: "900", RGAGX: "500" } }],
    liabilitiesData: [],
  },
  byCost: {
    netWorthData: [
      {
        date: "2026-12-08",
        balance: { "USD {}": "900", "RGAGX {USD}": "500" },
      },
    ],
    assetsData: [
      {
        date: "2026-12-08",
        balance: { "USD {}": "900", "RGAGX {USD}": "500" },
      },
    ],
    liabilitiesData: [],
  },
});

describe("HomeScreen Net Worth cost-basis synchronization (w23-routine/285)", () => {
  beforeEach(() => {
    slots = new Map();
    ledgerId = "owner/cash-only";
    pricesState = { prices: [], managed: [], data: {}, loading: false };
  });

  it("never flashes a Cost / Unrealized footnote on a pure-cash ledger in either race direction", () => {
    // Settled after adding a -$15 expense ($17,093.51).
    balanceSheetState = { data: cashMarket("17093.51"), loading: false };
    basisState = { data: cashBasis("17093.51"), loading: false };
    expect(renderChartsCard().footnotes.netWorth).toBe(undefined);

    // Direction 1: BalanceSheet settles back to $17,108.51 while Basis is still in flight at $17,093.51.
    balanceSheetState = { data: cashMarket("17108.51"), loading: false };
    basisState = { data: cashBasis("17093.51"), loading: true };
    expect(renderChartsCard().footnotes.netWorth).toBe(undefined);

    // Direction 2: BalanceSheetBasis settles back to $17,108.51 while BalanceSheet is still in flight at $17,093.51.
    balanceSheetState = { data: cashMarket("17093.51"), loading: true };
    basisState = { data: cashBasis("17108.51"), loading: false };
    expect(renderChartsCard().footnotes.netWorth).toBe(undefined);

    // Both settled at $17,108.51.
    balanceSheetState = { data: cashMarket("17108.51"), loading: false };
    basisState = { data: cashBasis("17108.51"), loading: false };
    expect(renderChartsCard().footnotes.netWorth).toBe(undefined);
  });

  it("holds the settled footnote while an investment ledger refetches out of step, and omits it on basisError", () => {
    ledgerId = "open_ledger/example";
    pricesState = {
      prices: [
        { base: "RGAGX", quote: "USD", prices: [{ date: "2026-12-07" }] },
      ],
      managed: [],
      data: {},
      loading: false,
    };

    // Settled investment ledger.
    balanceSheetState = { data: cashMarket("117649.49"), loading: false };
    basisState = { data: investmentBasis("106826.05"), loading: false };
    const settled = renderChartsCard();
    expect(settled.footnotes.netWorth).toBe(
      'costBasisLine({"cost":"\u2066$106,826.05\u2069","gain":"\u2066+\u2060$10,823.44\u2069"})',
    );
    expect(settled.captions.netWorth).toBe("atMarketValue");

    // Market updates (+$15 cash) before basis finishes refetching: never shift unrealized to +$10,838.44.
    balanceSheetState = { data: cashMarket("117664.49"), loading: false };
    basisState = { data: investmentBasis("106826.05"), loading: true };
    expect(renderChartsCard().footnotes.netWorth).toBe(
      settled.footnotes.netWorth,
    );

    // Basis fails while market succeeded (Apollo keeps stale basis data):
    // omit the footnote rather than fabricating +$10,838.44, while keeping
    // the valuation status caption honest.
    basisState = {
      data: investmentBasis("106826.05"),
      loading: false,
      error: new Error("network timeout"),
    };
    const errored = renderChartsCard();
    expect(errored.footnotes.netWorth).toBe(undefined);
    expect(errored.captions.netWorth).toBe("atMarketValue");

    // Subsequent refetch settles both reads cleanly.
    basisState = { data: investmentBasis("106841.05"), loading: false };
    expect(renderChartsCard().footnotes.netWorth).toBe(
      'costBasisLine({"cost":"\u2066$106,841.05\u2069","gain":"\u2066+\u2060$10,823.44\u2069"})',
    );
  });

  it("drops the investment footnote immediately when switching to a cash-only ledger", () => {
    ledgerId = "open_ledger/example";
    pricesState = {
      prices: [
        { base: "RGAGX", quote: "USD", prices: [{ date: "2026-12-07" }] },
      ],
      managed: [],
      data: {},
      loading: false,
    };
    balanceSheetState = { data: cashMarket("117649.49"), loading: false };
    basisState = { data: investmentBasis("106826.05"), loading: false };
    expect(renderChartsCard().footnotes.netWorth).toBeTruthy();

    ledgerId = "owner/cash-only";
    balanceSheetState = { data: cashMarket("17108.51"), loading: true };
    basisState = { data: cashBasis("17108.51"), loading: true };
    expect(renderChartsCard().footnotes.netWorth).toBe(undefined);
  });

  it("subscribes both balance-sheet hooks to refetch network-status changes", () => {
    for (const hookPath of [
      "screens/home-screen/hooks/use-balance-sheet.ts",
      "screens/home-screen/hooks/use-balance-sheet-basis.ts",
    ]) {
      const src = fs.readFileSync(path.join(sourceRoot, hookPath), "utf8");
      expect(src.includes("notifyOnNetworkStatusChange: true")).toBe(true);
    }
  });
});

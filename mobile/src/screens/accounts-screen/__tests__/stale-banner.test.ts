import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as cardLoadState from "../../../common/apollo/card-load-state";
import * as staleData from "../../../common/apollo/stale-data";

// w23-routine/433: offline, Accounts' own trial balance can be uncached while
// the prices and the read context, which Home reads too, are cached. The stale
// banner then said cached numbers were on screen above "Failed to load".
// Renders the Accounts tab with each read in a given state and checks what
// shows.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type Read = { data?: unknown; error?: unknown; loading?: boolean };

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

const offline = new TypeError("Network request failed");
const uncached: Read = { data: undefined, error: offline };
const cached: Read = { data: { cached: true }, error: offline };
const inFlight: Read = { data: undefined, loading: true };

function renderAccounts({
  trialBalance,
  prices = cached,
  context = cached,
}: {
  trialBalance: Read;
  prices?: Read;
  context?: Read;
}): Node {
  const read = (state: Read) => ({
    loading: false,
    ...state,
    refetch: async () => undefined,
  });
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      View: "View",
    },
    "@/common/theme": { gutter: 16, rowMinHeight: 44, useTheme: stub },
    "@/common/hooks": { useThemeStyle: () => ({}) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({ canWrite: false }),
    },
    "@/common/hooks/use-today": { useToday: () => "2026-12-14" },
    "@/common/guest/guest-context": { useGuest: () => null },
    "@/components": {
      LedgerDrawerHeader: "LedgerDrawerHeader",
      StaleDataBanner: "StaleDataBanner",
    },
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => "ledger-1",
    },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
    "@/components/crossfade": { FadeInView: "FadeInView" },
    "@/components/account-table": { AccountTable: "AccountTable" },
    "@/common/apollo/card-load-state": cardLoadState,
    "@/common/apollo/stale-data": staleData,
    "@/common/hooks/use-account-close-dates": {
      useAccountCloseDatesState: () => ({ closeDates: {}, settled: true }),
    },
    "@/common/hooks/use-ledger-read-context": {
      useLedgerReadContext: () => ({
        ...read(context),
        accounts: [],
        primaryCurrency: "USD",
      }),
    },
    // The market read and its units and by-cost twins.
    "@/screens/accounts-screen/hooks/use-trial-balance": {
      useTrialBalance: () => read(trialBalance),
    },
    "@/common/hooks/use-ledger-prices": {
      useLedgerPrices: () => ({
        ...read(prices),
        prices: [],
        managed: [],
      }),
    },
  };
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "accounts-screen.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(
    `${source}\nexports.AccountsScreenImpl = AccountsScreenImpl;`,
    {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    },
  );
  return exports.AccountsScreenImpl();
}

function count(node: unknown, type: string): number {
  if (!node || typeof node !== "object") return 0;
  const el = node as Node;
  return (
    (el.type === type || (el.type as { name?: unknown }).name === type
      ? 1
      : 0) +
    (el.children ?? []).reduce<number>(
      (sum, child) => sum + count(child, type),
      0,
    )
  );
}
const shown = (tree: Node) => ({
  banner: count(tree, "StaleDataBanner"),
  failure: count(tree, "CardLoadFailure"),
  table: count(tree, "AccountTable"),
});

describe("the Accounts tab's stale banner", () => {
  it("stays off the failure tile when only Home's shared reads are cached", () => {
    expect(shown(renderAccounts({ trialBalance: uncached }))).toEqual({
      banner: 0,
      failure: 1,
      table: 0,
    });
  });

  it("stays off the failure tile when the read context never loaded", () => {
    expect(
      shown(renderAccounts({ trialBalance: cached, context: uncached })),
    ).toEqual({ banner: 0, failure: 1, table: 0 });
  });

  it("stays off the skeleton while the tree's first load is in flight", () => {
    const tree = renderAccounts({ trialBalance: inFlight });
    expect(shown(tree)).toEqual({ banner: 0, failure: 0, table: 0 });
    expect(count(tree, "AccountsSkeleton")).toBe(1);
  });

  it("sits over the cached tree when its refresh failed", () => {
    expect(shown(renderAccounts({ trialBalance: cached }))).toEqual({
      banner: 1,
      failure: 0,
      table: 1,
    });
  });

  it("sits over the cached tree when only the prices refresh failed", () => {
    const fresh: Read = { data: { cached: true }, error: undefined };
    expect(shown(renderAccounts({ trialBalance: fresh }))).toEqual({
      banner: 1,
      failure: 0,
      table: 1,
    });
  });
});

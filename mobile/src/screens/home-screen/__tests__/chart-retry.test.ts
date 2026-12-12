import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w23-routine/360: after a failed first load, the net worth card's Try again
// re-read only the context and the balance sheet. The basis and price reads
// stayed failed, so the caption and the holdings sheet left out the stale
// prices and the lots at cost, with no banner to say so; the permission read
// stayed failed too, so the header kept no +. Renders Home with every read
// failed and checks what one Try again, and a pull, read again.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const react = {
  Fragment: "Fragment",
  useState: (value: unknown) => [value, () => undefined],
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

const failed = { error: new Error("Network request failed") };

function renderFailedHome(rejects: string[] = []): {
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
      StyleSheet: { create: (styles: unknown) => styles },
      View: "View",
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/hooks/use-today": { useToday: () => "2026-12-11" },
    "@/common/guest/guest-context": { useGuest: () => null },
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => "ledger-1",
    },
    "@/components": {
      DashboardScrollView: "DashboardScrollView",
      LedgerDrawerHeader: "LedgerDrawerHeader",
      StaleDataBanner: "StaleDataBanner",
    },
    "@/screens/home-screen/components/account-charts-card": {
      AccountChartsCard: "AccountChartsCard",
    },
    "@/common/apollo/card-load-state": {
      selectReadContextState: (data: unknown, error: unknown) =>
        data !== undefined ? "ready" : error ? "failed" : "loading",
    },
    // The pull and the after-save refetch both run refetchAll.
    "@/screens/home-screen/home-refresh": {
      homeRefresh: ({ refetchAll }: { refetchAll: () => Promise<void> }) => ({
        onPull: refetchAll,
        afterAdd: refetchAll,
      }),
    },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({
        canWrite: false,
        refetch: read("permissions"),
      }),
    },
    "@/common/hooks/use-ledger-errors": {
      useLedgerErrors: () => ({ refetch: read("ledger errors") }),
    },
    "@/common/hooks/use-ledger-read-context": {
      useLedgerReadContext: () => ({
        primaryCurrency: "USD",
        ...failed,
        refetch: read("context"),
      }),
    },
    "@/screens/home-screen/hooks/use-balance-sheet": {
      useBalanceSheet: () => ({
        ...failed,
        loading: false,
        refetch: read("balance sheet"),
      }),
    },
    "@/screens/home-screen/hooks/use-balance-sheet-basis": {
      useBalanceSheetBasis: () => ({
        ...failed,
        loading: false,
        refetch: read("basis"),
      }),
    },
    // One read for both the prices and the managed commodities.
    "@/common/hooks/use-ledger-prices": {
      useLedgerPrices: () => ({
        ...failed,
        loading: false,
        refetch: read("prices"),
      }),
    },
  };
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "home-screen.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(`${source}\nexports.HomeScreenImpl = HomeScreenImpl;`, {
    exports,
    React: react,
    require: (id: string) => (id in modules ? modules[id] : stub),
  });
  return { tree: exports.HomeScreenImpl(), refetched };
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}
const chartOf = (tree: Node): Node => findAll(tree, "AccountChartsCard")[0];

// Everything the card's figures, captions, footnote and sheet are built from,
// and the permissions + waits on; not the bell's ledger errors.
const everyCardRead = [
  "balance sheet",
  "basis",
  "context",
  "permissions",
  "prices",
];

describe("Home's net worth Try again after a failed first load", () => {
  it("shows the failure tile, and no + while the permissions are unread", () => {
    const { tree } = renderFailedHome();
    expect(chartOf(tree).props.error).toBe(true);
    expect(findAll(tree, "LedgerDrawerHeader")[0].props.action).toBe(false);
  });

  it("re-reads the basis, the prices and the permissions with the balance sheet", async () => {
    const { tree, refetched } = renderFailedHome();
    await chartOf(tree).props.onRetry();
    expect([...refetched].sort()).toEqual(everyCardRead);
  });

  it("returns the reads' promise, which settles even when every read fails again", async () => {
    const { tree, refetched } = renderFailedHome(everyCardRead);
    const pending = chartOf(tree).props.onRetry();
    expect(typeof pending?.then).toBe("function");
    let rejection: unknown = null;
    await pending.catch((error: unknown) => {
      rejection = error;
    });
    expect(rejection).toBe(null);
    expect([...refetched].sort()).toEqual(everyCardRead);
  });
});

describe("Home's pull after a failed first load", () => {
  it("re-reads the permissions too, and the bell's ledger errors", async () => {
    const { tree, refetched } = renderFailedHome();
    await findAll(tree, "DashboardScrollView")[0].props.onRefresh();
    expect([...refetched].sort()).toEqual(
      [...everyCardRead, "ledger errors"].sort(),
    );
  });
});

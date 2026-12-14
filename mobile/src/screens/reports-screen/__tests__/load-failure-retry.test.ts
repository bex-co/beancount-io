import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as cardLoadState from "../../../common/apollo/card-load-state";
import * as staleData from "../../../common/apollo/stale-data";

// w23-routine/362: after a failed first load, Reports' Try again re-read the
// statement and the read context but not the scheduled-entry check or the
// latest-entry read. Left failed, the check reads as "none scheduled", so the
// current month counted bills pre-entered for later in it. Renders Reports
// with every read failed and checks what one Try again, and a pull, read again
// (the pull re-reading the read context is w21/574).
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const react = {
  Fragment: "Fragment",
  useState: (value: unknown) => [value, () => undefined],
  useMemo: (fn: () => unknown) => fn(),
  useCallback: (fn: unknown) => fn,
  useEffect: () => undefined,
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
const TO_TODAY = "to-today";

function renderFailedReports({
  scheduled = false,
  rejects = [],
  contextCached = false,
}: {
  scheduled?: boolean;
  rejects?: string[];
  // Home's read of the read context, cached when Reports never loaded.
  contextCached?: boolean;
} = {}): {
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
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/hooks/use-today": { useToday: () => "2026-12-12" },
    "@/common/guest/guest-context": { useGuest: () => null },
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => "ledger-1",
    },
    "@/components/dashboard-card": { DashboardCard: "DashboardCard" },
    "@/components/dashboard-scroll-view": {
      DashboardScrollView: "DashboardScrollView",
    },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/common/apollo/card-load-state": cardLoadState,
    // The bell's errors, which only the pull re-reads.
    "@/common/apollo/refresh-named-queries": {
      LEDGER_ERROR_QUERIES: [],
      refetchNamedQueries: () => read("ledger errors")(),
    },
    "@/common/hooks/use-ledger-read-context": {
      useLedgerReadContext: () => ({
        primaryCurrency: "USD",
        data: contextCached ? { getLedger: { options: {} } } : undefined,
        ...failed,
        refetch: read("context"),
      }),
    },
    // The whole statement, and this month to today when entries are scheduled.
    "./hooks/use-income-statement": {
      useIncomeStatement: (_ledgerId: string, time?: string) =>
        time === TO_TODAY
          ? { data: undefined, ...failed, refetch: read("to-today") }
          : {
              loading: false,
              data: undefined,
              ...failed,
              refetch: read("statement"),
            },
    },
    "@/screens/home-screen/hooks/use-scheduled-this-month": {
      useScheduledThisMonth: () => ({
        scheduled,
        refetch: read("scheduled check"),
      }),
    },
    "./hooks/use-latest-entry-month": {
      useLatestEntryMonth: () => ({
        month: null,
        refetch: read("latest entry"),
      }),
    },
    "@/screens/home-screen/selectors/scheduled-this-month": {
      monthToDateWindow: () => TO_TODAY,
    },
    "./selectors/month-to-date-statement": {
      readsMonthToDate: (isScheduled: boolean) => isScheduled,
      withMonthToDateStatement: () => undefined,
    },
    "./selectors/select-ranged-account-tree": {
      selectRangedAccountTree: () => ({ tree: [], total: 0, notInTotal: [] }),
      emptyFlowLabel: () => "",
      notInTotalNote: () => null,
    },
    "./selectors/select-income-expense-chart": {
      selectIncomeExpenseChartSeries: () => ({}),
      selectStatementAnchorMonth: () => "2026-12",
      staleAnchorMonth: () => null,
    },
    "@/common/series-util": {
      RANGE_LABEL_KEYS: {},
      TIME_RANGES: [],
      rangePillText: () => ({}),
    },
    "@/common/apollo/stale-data": staleData,
    "@/components/stale-data-banner": { StaleDataBanner: "StaleDataBanner" },
  };
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "reports-screen.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(
    `${source}\nexports.ReportsScreenImpl = ReportsScreenImpl;`,
    {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    },
  );
  return { tree: exports.ReportsScreenImpl(), refetched };
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}
const retryOf = (tree: Node): Node => findAll(tree, "CardLoadFailure")[0];

// Everything the report's figures and ranges are drawn from; not the bell's
// ledger errors.
const everyReportRead = [
  "context",
  "latest entry",
  "scheduled check",
  "statement",
];

describe("Reports' Try again after a failed first load", () => {
  it("shows the failure tile in place of the cards", () => {
    const { tree } = renderFailedReports();
    expect(findAll(tree, "CardLoadFailure").length).toBe(1);
    expect(findAll(tree, "AccountTransactionsCard").length).toBe(0);
  });

  // w23-routine/433: no report is on screen for the banner to call cached.
  it("keeps the stale banner off it when only Home's read context is cached", () => {
    const { tree } = renderFailedReports({ contextCached: true });
    expect(findAll(tree, "CardLoadFailure").length).toBe(1);
    expect(findAll(tree, "StaleDataBanner").length).toBe(0);
  });

  it("re-reads the scheduled-entry check and the latest-entry month with the statement", async () => {
    const { tree, refetched } = renderFailedReports();
    await retryOf(tree).props.onRetry();
    expect([...refetched].sort()).toEqual(everyReportRead);
  });

  it("re-reads this month to today too when entries are scheduled", async () => {
    const { tree, refetched } = renderFailedReports({ scheduled: true });
    await retryOf(tree).props.onRetry();
    expect([...refetched].sort()).toEqual(
      [...everyReportRead, "to-today"].sort(),
    );
  });

  it("returns the reads' promise, which settles even when every read fails again", async () => {
    const { tree, refetched } = renderFailedReports({
      rejects: everyReportRead,
    });
    const pending = retryOf(tree).props.onRetry();
    expect(typeof pending?.then).toBe("function");
    let rejection: unknown = null;
    await pending.catch((error: unknown) => {
      rejection = error;
    });
    expect(rejection).toBe(null);
    expect([...refetched].sort()).toEqual(everyReportRead);
  });
});

describe("Reports' pull after a failed first load", () => {
  it("re-reads the report's reads and the bell's ledger errors", async () => {
    const { tree, refetched } = renderFailedReports({ scheduled: true });
    await findAll(tree, "DashboardScrollView")[0].props.onRefresh();
    expect([...refetched].sort()).toEqual(
      [...everyReportRead, "ledger errors", "to-today"].sort(),
    );
  });
});

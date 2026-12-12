import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as cardLoadState from "../../../common/apollo/card-load-state";

// w23-routine/362: after a failed first load, the Spending card's Try again
// re-read the context and the month totals but not the scheduled-entry check.
// Left failed, the check reads as "none scheduled", so "This month" counted
// bills pre-entered for later in it until a pull. Renders the card with its
// reads failed and checks what one Try again reads again.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const react = {
  Fragment: "Fragment",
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
const MONTHS = "last and this month";
const TO_TODAY = "this month to today";

function renderFailedSpending({
  contextFailed = true,
  scheduled = false,
  rejects = [],
}: {
  contextFailed?: boolean;
  scheduled?: boolean;
  rejects?: string[];
} = {}): { tree: Node; refetched: string[] } {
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
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/guest/guest-context": { useGuest: () => null },
    "@/components": { DashboardCard: "DashboardCard" },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/common/apollo/card-load-state": cardLoadState,
    "@/common/format-util": { getFormatDate: () => "2026-12-12" },
    "@/generated-graphql/graphql": {
      useLedgerReadContextQuery: () =>
        contextFailed
          ? { data: undefined, ...failed, refetch: read("context") }
          : {
              data: { getLedger: { options: { nameExpenses: "Expenses" } } },
              refetch: read("context"),
            },
      // The month totals, this month to today, and all months (read only when
      // both months are empty) share one query.
      useGetLedgerIntervalTotalsQuery: ({
        variables,
      }: {
        variables: { time?: string };
      }) =>
        variables.time === TO_TODAY
          ? { data: undefined, ...failed, refetch: read("to-today") }
          : variables.time === MONTHS
            ? {
                loading: false,
                data: undefined,
                ...failed,
                refetch: read("month totals"),
              }
            : { data: undefined, refetch: read("all months") },
    },
    "@/screens/home-screen/hooks/use-scheduled-this-month": {
      useScheduledThisMonth: () => ({
        scheduled,
        refetch: read("scheduled check"),
      }),
    },
    "@/screens/home-screen/selectors/scheduled-this-month": {
      monthToDateWindow: () => TO_TODAY,
      withMonthToDate: () => [],
    },
    "@/screens/home-screen/selectors/select-spending-compare": {
      spendingWindow: () => MONTHS,
      selectSpendingCompare: () => ({
        thisMonth: 0,
        lastMonth: 0,
        notInTotal: [],
        lastMonthNotInTotal: [],
      }),
      noSpending: () => false,
      everSpent: () => undefined,
    },
    "@/common/balance-display": { notInTotalNotes: () => [] },
  };
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "components", "spending-card.tsx"),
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
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => (id in modules ? modules[id] : stub),
  });
  return {
    tree: exports.SpendingCard({ ledgerId: "ledger-1", currency: "USD" }),
    refetched,
  };
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}
const retryOf = (tree: Node): Node => findAll(tree, "CardLoadFailure")[0];

describe("the Spending card's Try again after a failed first load", () => {
  it("re-reads the scheduled-entry check with the context", async () => {
    const { tree, refetched } = renderFailedSpending();
    await retryOf(tree).props.onRetry();
    // The totals wait for the context, and start by themselves once it lands.
    expect([...refetched].sort()).toEqual(["context", "scheduled check"]);
  });

  it("re-reads the check with the month totals once the context is in", async () => {
    const { tree, refetched } = renderFailedSpending({ contextFailed: false });
    await retryOf(tree).props.onRetry();
    expect([...refetched].sort()).toEqual([
      "context",
      "month totals",
      "scheduled check",
    ]);
  });

  it("re-reads this month to today too when entries are scheduled", async () => {
    const { tree, refetched } = renderFailedSpending({
      contextFailed: false,
      scheduled: true,
    });
    await retryOf(tree).props.onRetry();
    expect([...refetched].sort()).toEqual([
      "context",
      "month totals",
      "scheduled check",
      "to-today",
    ]);
  });

  it("returns the reads' promise, which settles even when every read fails again", async () => {
    const every = ["context", "month totals", "scheduled check"];
    const { tree, refetched } = renderFailedSpending({
      contextFailed: false,
      rejects: every,
    });
    const pending = retryOf(tree).props.onRetry();
    expect(typeof pending?.then).toBe("function");
    let rejection: unknown = null;
    await pending.catch((error: unknown) => {
      rejection = error;
    });
    expect(rejection).toBe(null);
    expect([...refetched].sort()).toEqual(every);
  });
});

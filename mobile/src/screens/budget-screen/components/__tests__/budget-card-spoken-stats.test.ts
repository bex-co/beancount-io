import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as numberUtils from "../../../../common/number-utils";
import * as balanceDisplay from "../../../../common/balance-display";
import { prefersStackedLayout } from "../../../../common/theme/dynamic-type";
import { space } from "../../../../common/theme/spacing";
import { en } from "../../../../translations/en";
import * as budgetLabels from "../../selectors/budget-labels";
import * as budgetSelectors from "../../selectors/budget-selectors";
import type { BudgetGroup } from "../../selectors/budget-selectors";
import * as cardStats from "../../selectors/select-budget-card-stats";
import type { BudgetSeriesPoint } from "../../selectors/select-budget-card-stats";

/**
 * w23-routine/441: the Budget card's stats reached VoiceOver as six separate
 * texts, row by row: "Budget", "Actual", "Variance", then "$40.00", "$10.00",
 * "-$30.00", and "25%" with nothing saying of what. Each stat is now one
 * element read "<label>, <amount>", and the meter's row one read "25% used",
 * as Home's Budget row says it.
 *
 * Executes the real card with its real selectors and formatters; only the
 * hooks, the theme and the native components are stood in for.
 */
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const react = {
  Fragment: "Fragment",
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false && child !== ""),
  }),
};
const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

const t = (key: string, params?: Record<string, unknown>) => {
  const value = (en as unknown as Record<string, unknown>)[key];
  const text =
    typeof value === "object" && value !== null
      ? (value as Record<string, string>)[params?.count === 1 ? "one" : "other"]
      : String(value ?? key);
  return text.replace(/{{(\w+)}}/g, (_match, name: string) =>
    String(params?.[name]),
  );
};

const TODAY = "2026-12-20";

function renderCard(
  group: BudgetGroup,
  series: BudgetSeriesPoint[],
  { settled = true, fontScale = 1 } = {},
): Node {
  const modules: Record<string, unknown> = {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale }),
    },
    "@/common/bidi": { isolateAccountPath: (account: string) => account },
    "@/common/date-format": { formatLedgerDate: (date: string) => date },
    "@/components/account-text": { AccountText: "AccountText" },
    "@/components/crossfade": { FadeInView: "FadeInView" },
    "@/common/theme": {
      fontSizes: stub,
      fontWeights: stub,
      gutter: 16,
      prefersStackedLayout,
      space,
      useTheme: () => ({ colorTheme: stub }),
    },
    "@/common/theme/spacing": { iconActionSize: 44 },
    "@/common/hooks/use-theme-style": {
      useThemeStyle: (getStyles: (theme: unknown) => unknown) =>
        getStyles(stub),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t, locale: "en" }),
    },
    "@/common/number-utils": numberUtils,
    "@/components": {
      AmountText: "AmountText",
      DashboardCard: "DashboardCard",
      StaleDataBanner: "StaleDataBanner",
    },
    "@/components/amount-text/hero-amount-fit": { HERO_AMOUNT_FIT: {} },
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
    "@/common/d3/budget-bar-chart-d3": {
      BudgetBarChartD3: "BudgetBarChartD3",
      LEGEND_HEIGHT: 24,
    },
    "@/common/hooks/use-today": { useToday: () => TODAY },
    "@/common/hooks/use-account-close-dates": {
      useAccountCloseDates: () => new Map(),
    },
    "@/common/account-close-dates": {
      budgetEndsOn: () => undefined,
      budgetHasEnded: () => false,
    },
    "@/screens/budget-screen/hooks/use-budget-actuals": {
      useBudgetActuals: () => ({
        series,
        loading: false,
        error: undefined,
        stale: false,
        settled,
      }),
    },
    "@/screens/budget-screen/selectors/budget-selectors": budgetSelectors,
    "@/screens/budget-screen/selectors/select-budget-card-stats": cardStats,
    "@/screens/budget-screen/selectors/budget-labels": budgetLabels,
    "@/common/d3/axis-year-marks": {
      withYearMarks: (labels: string[]) => labels,
    },
    "@/screens/budget-screen/components/budget-history-rows": {
      BudgetHistoryRows: "BudgetHistoryRows",
    },
    "@/screens/budget-screen/components/budget-meter": {
      BudgetMeter: "BudgetMeter",
    },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "@/common/balance-display": balanceDisplay,
  };
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "budget-group-card.tsx"),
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
    require: (id: string) => {
      if (!(id in modules)) throw new Error(`unexpected import ${id}`);
      return modules[id];
    },
  });
  return exports.BudgetGroupCard({ group, ledgerId: "ledger-1" });
}

function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (match(el) ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, match)),
  );
}

/** The strings a node draws, in order. */
function drawn(node: unknown): string[] {
  if (typeof node === "string" || typeof node === "number") {
    return [String(node)];
  }
  if (!node || typeof node !== "object") return [];
  return (node as Node).children.flatMap(drawn);
}

/** What VoiceOver stops on in the card, in tree order. */
const spoken = (tree: Node): string[] =>
  findAll(tree, (node) => node.props.accessible === true).map(
    (node) => node.props.accessibilityLabel,
  );

const statsOf = (tree: Node): Node =>
  findAll(tree, (node) =>
    node.children.some((child) =>
      (child as Node).props?.accessibilityLabel?.startsWith("Budget, "),
    ),
  )[0];

const progressRowOf = (tree: Node): Node | undefined =>
  findAll(
    tree,
    (node) =>
      node.type === "View" &&
      findAll(node, (child) => child.type === "BudgetMeter").length > 0 &&
      findAll(node, (child) => child.type === "View").length === 2,
  )[0];

function group(amount: string, from = "2026-12-01"): BudgetGroup {
  return {
    account: "Expenses:Food:Coffee",
    interval: "monthly",
    currency: "USD",
    amount: `${amount} USD`,
    value: Number(amount),
    entry_hash: "hash",
    budgetHistory: [
      {
        date: from,
        interval: "monthly",
        amount: `${amount} USD`,
        entry_hash: "hash",
      },
    ],
  };
}

const point = (
  date: string,
  actual: string,
  budget: string,
): BudgetSeriesPoint => ({
  date,
  actual: Number(actual),
  actualExact: actual,
  budget: Number(budget),
  budgetExact: budget,
});

describe("the Budget card's stats, as assistive tech reads them", () => {
  // The QA repro: $10.00 of a $40.00 monthly budget, December in progress.
  const coffee = () =>
    renderCard(group("40"), [point("2026-12-31", "10.00", "40.00")]);

  it("reads each stat as one element, its label then its amount", () => {
    expect(spoken(coffee())).toEqual([
      "Budget, $40.00",
      "Actual, $10.00",
      "Variance, -$30.00",
      "25% used",
    ]);
  });

  it("says what each stat draws", () => {
    const stats = findAll(
      statsOf(coffee()),
      (node) => node.props.accessible === true,
    );
    expect(stats.length).toBe(3);
    for (const stat of stats) {
      expect(stat.props.accessibilityLabel).toBe(drawn(stat).join(", "));
    }
  });

  it("reads the meter's row as one element, the percent it draws and of what", () => {
    const row = progressRowOf(coffee())!;
    expect(row.props.accessible).toBe(true);
    expect(drawn(row)).toEqual(["25%"]);
    expect(row.props.accessibilityLabel).toBe("25% used");
  });

  it("says an income target is reached, not used", () => {
    const salary = { ...group("-5000"), account: "Income:Salary" };
    expect(
      spoken(renderCard(salary, [point("2026-11-30", "5500.00", "5000.00")])),
    ).toEqual([
      "Budget, $5,000.00",
      "Actual, $5,500.00",
      "Variance, +$500.00",
      "110% reached",
    ]);
  });

  it("keeps one element per stat when they stack at accessibility sizes", () => {
    const tree = renderCard(
      group("40"),
      [point("2026-12-31", "10.00", "40.00")],
      {
        fontScale: 2,
      },
    );
    expect(
      statsOf(tree).props.style.some(
        (style: { flexDirection?: string } | false) =>
          style && style.flexDirection === "column",
      ),
    ).toBe(true);
    expect(spoken(tree)).toEqual([
      "Budget, $40.00",
      "Actual, $10.00",
      "Variance, -$30.00",
      "25% used",
    ]);
  });

  it("reads no stat it does not draw", () => {
    // Before the first directive (Last year): no Variance and no meter.
    expect(
      spoken(renderCard(group("40"), [point("2025-12-31", "0", "0")])),
    ).toEqual(["Budget, $0.00", "Actual, $0.00"]);
    // While the actuals are pending: the budget alone.
    expect(
      spoken(
        renderCard(group("40"), [point("2026-12-31", "10.00", "40.00")], {
          settled: false,
        }),
      ),
    ).toEqual(["Budget, $40.00"]);
  });

  it("reads no percent beside a zero budget, which draws none", () => {
    const tree = renderCard(group("0"), [point("2026-12-31", "5.00", "0")]);
    const row = progressRowOf(tree)!;
    expect(drawn(row)).toEqual([]);
    expect(row.props.accessible).toBe(false);
    expect(row.props.accessibilityLabel).toBe(undefined);
    expect(spoken(tree)).toEqual([
      "Budget, $0.00",
      "Actual, $5.00",
      "Variance, +$5.00",
    ]);
  });
});

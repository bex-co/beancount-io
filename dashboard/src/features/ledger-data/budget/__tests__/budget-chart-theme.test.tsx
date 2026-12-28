/**
 * A theme change left the Budget chart in the old theme's colors, and its
 * missed-target red was read once from the stylesheet and kept until a full
 * reload (w5/1299). The real card and option run; the read and the canvas are
 * replaced.
 */
import { act, cleanup, render } from "@testing-library/react";
import * as apolloClient from "@apollo/client/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHART_PALETTE, opacity } from "@/common/lib/chart/color";
import { ThemeProvider, useTheme } from "@/common/providers/theme-provider";
import type { Theme } from "@/common/providers/theme-provider/type";
import { BudgetChartCard } from "../budget-chart-card";
import { groupBudgetEntries } from "../budget-utils";
import type { BudgetEntry } from "../types";

type BudgetOption = {
  color: string[];
  series: Array<{
    name: string;
    color?: string;
    lineStyle?: { color?: string };
    itemStyle?: {
      color?: string | ((params: { dataIndex: number }) => string);
    };
  }>;
};

const chartOptions = vi.hoisted(() => [] as BudgetOption[]);

vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: ({ option }: { option: BudgetOption }) => {
    chartOptions.push(option);
    return <div data-testid="chart" />;
  },
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: { renderCommas: true } } }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: false }),
}));
vi.mock("@/common/components/ledger-permission/write", () => ({
  LedgerWritePermission: () => null,
}));

const ACCOUNT = "Expenses:QaDaily";

let pickTheme!: (theme: Theme) => void;
function ThemeMenu() {
  pickTheme = useTheme().setTheme;
  return null;
}

/**
 * A daily 100 USD target set on December 31: December 30 has no target yet
 * (pale), and December 31 spent 150 USD, a missed target (red).
 */
function renderMissedTarget(
  defaultTheme: Theme = "light",
  target = { account: ACCOUNT, budget: "100", actual: "150" },
) {
  const entries: BudgetEntry[] = [
    {
      date: "2025-12-31",
      entry_hash: "target",
      directive_type: "custom",
      type: "budget",
      values: [
        target.account,
        "daily",
        { number: target.budget, currency: "USD" },
      ],
    },
  ];
  vi.mocked(apolloClient.useQuery).mockReturnValue({
    data: {
      getLedgerIntervalTotals: [
        { date: "2025-12-30", balance: { USD: "20" }, accountBalances: {} },
        {
          date: "2025-12-31",
          balance: { USD: target.actual },
          accountBalances: {},
        },
      ],
    },
    loading: false,
    error: undefined,
  } as never);
  const [group] = groupBudgetEntries(entries, "2026-10-23");
  return render(
    <ThemeProvider defaultTheme={defaultTheme}>
      <ThemeMenu />
      <BudgetChartCard
        group={group}
        ledgerId="l1"
        conversion="AT_COST"
        primaryCurrency="USD"
        incomeRoot="Income"
        time="2025-01-01 - 2025-12-31"
        onDelete={vi.fn()}
      />
    </ThemeProvider>,
  );
}

/** Every color the chart draws, by role. */
function drawn() {
  const option = chartOptions.at(-1)!;
  const [target, actual, missedKey, notJudgedKey] = option.series;
  const bar = actual.itemStyle!.color as (params: {
    dataIndex: number;
  }) => string;
  return {
    palette: option.color,
    target: [target.lineStyle?.color, target.itemStyle?.color],
    bars: actual.color,
    noTargetBar: bar({ dataIndex: 0 }),
    missedBar: bar({ dataIndex: 1 }),
    keys: [missedKey.color, notJudgedKey.color],
  };
}

function expected(palette: readonly string[]) {
  return {
    palette: [...palette],
    target: [palette[4], palette[4]],
    bars: palette[1],
    noTargetBar: opacity(palette[1], 0.35),
    missedBar: palette[7],
    // The keys match the bars they explain.
    keys: [palette[7], opacity(palette[1], 0.35)],
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 23, 12));
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  // The stylesheet's light tokens, as a page that has never been dark reads
  // them: a color read from here once and kept stays light after a switch.
  const root = document.documentElement.style;
  root.setProperty("--destructive", "oklch(0.55 0.24 27)");
  root.setProperty("--primary", "oklch(0.52 0.17 138)");
  chartOptions.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  cleanup();
  const root = document.documentElement.style;
  root.removeProperty("--destructive");
  root.removeProperty("--primary");
  document.documentElement.classList.remove("light", "dark");
});

describe("Budget chart colors after a theme change (w5/1299)", () => {
  it("draws every bar, line and key in the new theme without a remount", () => {
    const { getByTestId } = renderMissedTarget();
    const chart = getByTestId("chart");
    expect(drawn()).toEqual(expected(CHART_PALETTE.light));

    act(() => pickTheme("dark"));
    expect(drawn()).toEqual(expected(CHART_PALETTE.dark));

    act(() => pickTheme("light"));
    expect(drawn()).toEqual(expected(CHART_PALETTE.light));
    expect(getByTestId("chart")).toBe(chart);
  });

  it("uses the dark red for a missed target in a card opened after a switch", () => {
    // A card drawn in light, then the theme switched on another page.
    renderMissedTarget().unmount();
    chartOptions.length = 0;

    renderMissedTarget("dark");
    expect(drawn()).toEqual(expected(CHART_PALETTE.dark));
    expect(drawn().missedBar).toBe("#f94144");
  });
});

describe("Budget chart on the last day of a live period (w5/1510)", () => {
  it.each([
    {
      day: "on its last day",
      date: new Date(2025, 11, 31, 17, 30),
      color: opacity(CHART_PALETTE.light[1], 0.35),
    },
    {
      day: "the next day",
      date: new Date(2026, 0, 1, 12),
      color: CHART_PALETTE.light[7],
    },
  ])("colors a below-target income period $day", ({ date, color }) => {
    vi.setSystemTime(date);
    renderMissedTarget("light", {
      account: "Income:Salary",
      budget: "-100",
      actual: "-20",
    });
    expect(drawn().missedBar).toBe(color);
  });

  it("marks spending above the target on the last day", () => {
    vi.setSystemTime(new Date(2025, 11, 31, 17, 30));
    renderMissedTarget();
    expect(drawn().missedBar).toBe(CHART_PALETTE.light[7]);
  });
});

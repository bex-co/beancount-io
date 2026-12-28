/**
 * A budget on the ledger's income root is a target to earn whatever its sign
 * (w1/455). Add Budget stores one negative (w2/117), but a line written by
 * hand or by `bea add custom` before w1/454 is positive, and the card read it
 * by its sign as a spending cap: a 4,000 month against a 5,000 salary target
 * showed an actual of -4,000 and a green "Below target" by 9,000.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import * as apolloClient from "@apollo/client/react";
import { BudgetChartCard } from "../budget-chart-card";
import { groupBudgetEntries } from "../budget-utils";
import type { BudgetEntry } from "../types";
import { periodRows, valueAfter, variance } from "./budget-card-readouts";

vi.mock("@apollo/client/react", () => ({ useQuery: vi.fn() }));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => <div data-testid="chart" />,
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

function target(account: string, date: string, number: string): BudgetEntry {
  return {
    date,
    entry_hash: `${account}-${date}`,
    directive_type: "custom",
    type: "budget",
    values: [account, "monthly", { number, currency: "USD" }],
  };
}

/** Last year's December, which earned 4,000.00 (an income balance is negative). */
function renderDecember(entries: BudgetEntry[], incomeRoot = "Income") {
  vi.mocked(apolloClient.useQuery).mockReturnValue({
    data: {
      getLedgerIntervalTotals: [
        { date: "2025-11-30", balance: {}, accountBalances: {} },
        {
          date: "2025-12-31",
          balance: { USD: "-4000.00" },
          accountBalances: {},
        },
      ],
    },
    loading: false,
    error: undefined,
  } as never);
  const [group] = groupBudgetEntries(entries, "2026-10-23");
  render(
    <BudgetChartCard
      group={group}
      ledgerId="l1"
      conversion="AT_COST"
      primaryCurrency="USD"
      incomeRoot={incomeRoot}
      time="2025-01-01 - 2025-12-31"
      onDelete={vi.fn()}
    />,
  );
}

/** The card's variance figure, coloured by whether it is good for the account. */
const varianceFigure = () =>
  screen.getByText("Variance", { selector: "p" }).parentElement
    ?.nextElementSibling;

async function expectMissedByOneThousand() {
  expect(valueAfter("Budget")).toBe("5,000.00 USD");
  expect(valueAfter("Latest actual")).toBe("4,000.00 USD");
  expect(variance()).toBe("-1,000.00 USD");
  expect(screen.getByText("Below target")).toBeInTheDocument();
  // Short of an income target is the unfavourable side.
  expect(varianceFigure()).toHaveClass("text-destructive");
  expect((await periodRows()).at(-1)).toEqual([
    "2025-12-31",
    "5,000.00 USD",
    "4,000.00 USD",
  ]);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 23, 12));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("an income budget on the Budget card", () => {
  it("reads a positive target on the income root as one to earn", async () => {
    renderDecember([target("Income:Salary", "2025-01-01", "5000.00")]);
    await expectMissedByOneThousand();
  });

  it("reads the negative target Add Budget stores the same way", async () => {
    renderDecember([target("Income:Salary", "2025-01-01", "-5000.00")]);
    await expectMissedByOneThousand();
  });

  it("prorates a positive line and a later negative one as one target", async () => {
    renderDecember([
      target("Income:Salary", "2025-01-01", "5000.00"),
      target("Income:Salary", "2025-12-16", "-5000.00"),
    ]);
    await expectMissedByOneThousand();
  });

  it("reads the ledger's own income root", async () => {
    renderDecember(
      [target("Revenue:Salary", "2025-01-01", "5000.00")],
      "Revenue",
    );
    await expectMissedByOneThousand();
  });

  it("marks an income target met when the month earned more", () => {
    renderDecember([target("Income:Salary", "2025-01-01", "3500.00")]);
    expect(valueAfter("Latest actual")).toBe("4,000.00 USD");
    expect(variance()).toBe("+500.00 USD");
    expect(screen.getByText("Above target")).toBeInTheDocument();
    expect(varianceFigure()).toHaveClass("text-emerald-800");
  });
});

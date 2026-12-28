/**
 * w23-routine/370: the Budget card printed "100%" beside "Above target ·
 * +$0.04" for $10.00 of a $9.96 budget, and "0%" beside $10.00 of $2,500.
 * The label, Home's spoken readout and the verdict now agree.
 */
import fs from "fs";
import path from "path";
import {
  formatPercentWhole,
  wholeProgressPercent,
} from "../../../../common/number-utils";
import type { BudgetGroup } from "../budget-selectors";
import { selectBudgetCardStats } from "../select-budget-card-stats";
import { STATUS_LABEL_KEYS } from "../budget-labels";
import {
  budgetPanelRowAccessibilityValue,
  selectBudgetPanelRows,
} from "../../../home-screen/selectors/select-budget-panel";
import { en } from "../../../../translations/en";

const group = (account: string, amount: string): BudgetGroup => ({
  account,
  interval: "monthly",
  currency: "USD",
  amount: `${amount} USD`,
  value: Number(amount),
  entry_hash: account,
  budgetHistory: [
    {
      date: "2026-12-01",
      interval: "monthly",
      amount: `${amount} USD`,
      entry_hash: account,
    },
  ],
});

/** The card's status key and its printed percent, the month judged as over. */
function card(amount: string, actual: string) {
  const stats = selectBudgetCardStats(group("Expenses:Food", amount), [
    {
      date: "2026-12-31",
      actual: Number(actual),
      actualExact: actual,
      budget: Number(amount),
      budgetExact: amount,
    },
  ]);
  return [
    STATUS_LABEL_KEYS[stats.status!],
    formatPercentWhole(wholeProgressPercent(stats.progressPercent!)),
  ];
}

const t = (key: string, params?: Record<string, string | number>) =>
  String((en as unknown as Record<string, string>)[key]).replace(
    /{{(\w+)}}/g,
    (_match, name: string) => String(params?.[name]),
  );

describe("a budget card's printed percent", () => {
  it("is over 100 when above target and under it when below", () => {
    expect(card("9.96", "10.00")).toEqual(["budgetAboveTarget", "101%"]);
    expect(card("500.00", "502.00")).toEqual(["budgetAboveTarget", "101%"]);
    expect(card("500.00", "497.60")).toEqual(["budgetBelowTarget", "99%"]);
  });

  it("is 100% on target, judged at the precision the card shows", () => {
    expect(card("500.00", "500.00")).toEqual(["budgetOnTarget", "100%"]);
    // "Actual $10.00 · Variance +$0.00 · On target" printed "101%".
    expect(card("10.00", "10.004")).toEqual(["budgetOnTarget", "100%"]);
  });

  it("is <1% for a small spend and 0% only for none", () => {
    expect(card("2500.00", "10.00")).toEqual(["budgetBelowTarget", "<1%"]);
    expect(card("2500.00", "0")).toEqual(["budgetBelowTarget", "0%"]);
  });

  it("is what the card prints", () => {
    const source = fs
      .readFileSync(
        path.join(__dirname, "..", "..", "components", "budget-group-card.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      source.includes(
        "wholePercent=stats.progressPercent!==null&&stats.budget>0?wholeProgressPercent(stats.progressPercent)",
      ),
    ).toBe(true);
    expect(source.includes("{formatPercentWhole(wholePercent)}")).toBe(true);
  });

  it("is what Home's row speaks for the same budget", () => {
    const [coffee, food] = selectBudgetPanelRows(
      [
        {
          group: group("Expenses:Food:Coffee", "9.96"),
          actual: "10.00",
          periodEnd: "2026-12-31",
        },
        {
          group: group("Expenses:Food", "2500.00"),
          actual: "10.00",
          periodEnd: "2026-12-31",
        },
      ],
      2,
    );
    expect(budgetPanelRowAccessibilityValue(coffee, t)).toBe(
      "$10.00 of $9.96, 101% used, Above target",
    );
    expect(budgetPanelRowAccessibilityValue(food, t)).toBe(
      "$10.00 of $2,500.00, <1% used, Below target",
    );
  });
});

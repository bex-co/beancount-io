export const BudgetInterval = {
  DAILY: "daily",
  WEEKLY: "weekly",
  MONTHLY: "monthly",
  QUARTERLY: "quarterly",
  YEARLY: "yearly",
  FISCAL_YEAR: "fiscal_year",
  FISCAL_QUARTER: "fiscal_quarter",
} as const;
export type BudgetInterval =
  (typeof BudgetInterval)[keyof typeof BudgetInterval];

export const BUDGET_INTERVAL_DESCRIPTION =
  "Budget recurrence uses daily, weekly, monthly, quarterly or yearly. A fiscal-year-end other than 12-31 also permits fiscal_year, and fiscal_quarter when the fiscal year starts on the first of a month.";

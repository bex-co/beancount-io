import { currencyMinorDigits } from "@/common/lib/format/format-number";
import type { GetLedgerTrialBalanceQuery } from "@/graphql/definitions";

type TrialBalance = GetLedgerTrialBalanceQuery["getLedgerTrialBalance"];
type BalanceNode = {
  account?: unknown;
  balance?: unknown;
  children?: unknown;
};

/** The sole national currency in each account's own nonzero units. */
export function accountBudgetCurrencies(trial: TrialBalance | undefined) {
  const currencies = new Map<string, string>();
  if (!trial) return currencies;

  const visit = ({ account, balance, children }: BalanceNode) => {
    if (typeof account === "string" && balance && typeof balance === "object") {
      const held = Object.entries(balance).filter(([, amount]) => {
        if (typeof amount !== "string" && typeof amount !== "number")
          return false;
        const units = Number(amount);
        return Number.isFinite(units) && units !== 0;
      });
      const currency = held[0]?.[0];
      if (
        held.length === 1 &&
        currency &&
        currencyMinorDigits(currency) !== undefined
      ) {
        currencies.set(account, currency);
      }
    }
    // Children arrive as JSON scalars in GraphQL.
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child && typeof child === "object") visit(child);
      }
    }
  };

  for (const root of [
    trial.assetsHierarchyData,
    trial.liabilitiesHierarchyData,
    trial.equityHierarchyData,
    trial.incomeHierarchyData,
    trial.expensesHierarchyData,
  ]) {
    visit(root);
  }
  return currencies;
}

import { currencyMinorDigits } from "@/common/lib/format/format-number";
import type {
  GetLedgerAccountDirectivesQuery,
  GetLedgerTrialBalanceQuery,
} from "@/graphql/definitions";

type TrialBalance = GetLedgerTrialBalanceQuery["getLedgerTrialBalance"];
type AccountCurrencyDeclaration = Pick<
  GetLedgerAccountDirectivesQuery["getLedgerAccountDirectives"][number],
  "account" | "currencies"
>;
type BalanceNode = {
  account?: unknown;
  balance?: unknown;
  children?: unknown;
};

/** Account-specific defaults from declared currencies and nonzero units. */
export function accountBudgetCurrencies(
  trial: TrialBalance | undefined,
  accounts: readonly AccountCurrencyDeclaration[] | undefined,
  ledgerCurrency: string,
) {
  const currencies = new Map<string, string>();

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

  if (trial) {
    for (const root of [
      trial.assetsHierarchyData,
      trial.liabilitiesHierarchyData,
      trial.equityHierarchyData,
      trial.incomeHierarchyData,
      trial.expensesHierarchyData,
    ]) {
      visit(root);
    }
  }

  for (const { account, currencies: allowed } of accounts ?? []) {
    if (!allowed?.length) continue;
    if (!allowed.includes(ledgerCurrency)) {
      currencies.set(account, allowed[0]);
    } else {
      const held = currencies.get(account);
      if (held !== undefined && !allowed.includes(held)) {
        currencies.delete(account);
      }
    }
  }
  return currencies;
}

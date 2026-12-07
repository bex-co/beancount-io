import { resolveCashFlowRole } from "@/features/reports/cash-flow/lib/role-resolver";
import {
  accountAsRootType,
  type AccountRoots,
} from "@/features/reports/cash-flow/lib/account-roots";

export type AccountCategory =
  | "source"
  | "operating"
  | "investing"
  | "financing"
  | "exclude";

/** Root heuristic for the roots that can carry a cash-flow activity. */
const ROOT_CATEGORIES: Record<string, AccountCategory> = {
  Expenses: "operating",
  Assets: "investing",
  Liabilities: "financing",
};

/**
 * Categorize a Beancount account for the Sankey diagram.
 *
 * Categories resolve through the shared `resolveCashFlowRole`: a declared
 * `cash-flow-role` on the account's `open` directive (passed in via `meta`)
 * wins over the root heuristic for the Assets/Liabilities/Expenses roots.
 *
 * Sankey vocabulary is unchanged and declarations never remap it:
 * - `Income` is always the `source` side (even when declared otherwise, e.g.
 *   `Income:X` with `cash-flow-role: "investing"` stays `source`);
 * - `Equity` and unknown roots stay `exclude`;
 * - a resolved `"cash"` role has no Sankey category, so this falls back to
 *   the root's own category; the diagram leaves cash accounts out by the
 *   Cash Flow page's membership rule (`sankey-data-transformer.ts`).
 *
 * With no `meta`, every account resolves by heuristic and the result is
 * identical to the old root-prefix switch.
 */
export function categorizeAccount(
  name: string,
  meta?: Record<string, unknown> | null,
  roots?: AccountRoots,
): AccountCategory {
  if (!name) {
    return "exclude";
  }
  const accountName = accountAsRootType(name, roots);
  const prefix = accountName.split(":")[0];

  if (prefix === "Income") {
    return "source";
  }
  if (prefix === "Equity") {
    return "exclude";
  }

  const rootCategory = ROOT_CATEGORIES[prefix];
  if (!rootCategory) {
    return "exclude";
  }

  const { role } = resolveCashFlowRole(accountName, meta);
  return role === "cash" ? rootCategory : role;
}

/**
 * Extract account name at a specific hierarchical depth
 * @param accountName - Full account name (e.g., "Income:Salary:Gross")
 * @param depth - Desired depth level (1, 2, or 3)
 * @returns Account name at specified depth (e.g., "Income:Salary" at depth 2)
 */
export function extractAccountAtDepth(
  accountName: string,
  depth: number,
): string {
  if (!accountName) {
    return "";
  }
  const parts = accountName.split(":");
  const targetDepth = Math.min(depth, parts.length);
  return parts.slice(0, targetDepth).join(":");
}

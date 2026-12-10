import type { SerializableTreeNode } from "@/graphql/definitions";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";
import { isZeroStatementAmount } from "@/features/reports/export/presentation";
import { parseConcreteTimeFilter } from "@/features/reports/export/reporting-period";

/**
 * Checks if all values in an object are empty or zero
 *
 * @param obj - The object to check
 * @returns true if all values are empty/zero, false otherwise
 */
function isObjectEmpty(obj: Record<string, unknown>): boolean {
  const keys = Object.keys(obj);
  if (keys.length === 0) return true;

  return keys.every((key) => {
    const value = obj[key];
    if (value === null || value === undefined || value === 0) {
      return true;
    }
    if (typeof value === "string") {
      // Balances arrive as decimal strings, and the tree keeps an explicit
      // zero for currencies whose legs cancel out ("0", "0.00", "-0.00").
      // The hierarchy display reads those as zero (a dash, never "0 USD"),
      // so the hide-zero-balances and hide-closed-accounts filters must read
      // them as empty too.
      return value.trim() === "" || isZeroStatementAmount(value);
    }
    if (typeof value === "object" && !Array.isArray(value)) {
      return isObjectEmpty(value as Record<string, unknown>);
    }
    return false;
  });
}

/**
 * Internal recursive function to filter tree nodes
 *
 * @param node - The tree node to filter
 * @param isTopLevel - Whether this is the top level node (top level never returns null)
 * @returns A new tree node with filtered children, or null if the node should be removed
 */
function filterEmptyTreeNodesRecursive(
  node: SerializableTreeNode,
  isTopLevel: boolean = false,
): SerializableTreeNode | null {
  // Check if the node itself has any meaningful data
  const hasBalance = !isObjectEmpty(node.balance);
  const hasBalanceChildren = !isObjectEmpty(node.balanceChildren);
  const hasCost = node.cost ? !isObjectEmpty(node.cost) : false;
  const hasCostChildren = node.costChildren
    ? !isObjectEmpty(node.costChildren)
    : false;

  // Recursively filter children
  const filteredChildren = node.children
    .map((child) => {
      // Convert JSONObject to SerializableTreeNode-like structure
      const childNode = child as unknown as SerializableTreeNode;
      return filterEmptyTreeNodesRecursive(childNode, false);
    })
    .filter((child): child is SerializableTreeNode => child !== null);

  // For non-top-level nodes, remove if no meaningful data and no children
  if (
    !isTopLevel &&
    !hasBalance &&
    !hasBalanceChildren &&
    !hasCost &&
    !hasCostChildren &&
    filteredChildren.length === 0
  ) {
    return null;
  }

  // Return node with filtered children (top level always returns)
  return {
    ...node,
    children: filteredChildren as Array<Record<string, unknown>>,
  };
}

/**
 * Internal recursive function to filter tree nodes by transaction history
 */
function filterNoTxnTreeNodesRecursive(
  node: SerializableTreeNode,
  isTopLevel: boolean = false,
): SerializableTreeNode | null {
  const filteredChildren = node.children
    .map((child) =>
      filterNoTxnTreeNodesRecursive(
        child as unknown as SerializableTreeNode,
        false,
      ),
    )
    .filter((child): child is SerializableTreeNode => child !== null);

  if (!isTopLevel && !node.hasTxns && filteredChildren.length === 0) {
    return null;
  }

  return {
    ...node,
    children: filteredChildren as Array<Record<string, unknown>>,
  };
}

/**
 * Recursively filters SerializableTreeNode children by removing nodes with no transactions
 *
 * A node is removed if it has no transactions (hasTxns === false) and no surviving children.
 * The top-level node is always returned.
 *
 * @param node - The tree node to filter
 * @returns A new tree node with filtered children
 */
export function filterNoTxnTreeNodes(
  node: SerializableTreeNode,
): SerializableTreeNode {
  return filterNoTxnTreeNodesRecursive(node, true) as SerializableTreeNode;
}

/**
 * Recursively filters SerializableTreeNode children by removing nodes with empty data
 *
 * A node is considered empty if:
 * - It has no children (length 0), OR
 * - All key values in balance, balanceChildren, cost, and costChildren are empty or 0
 *
 * The top-level node is always returned with filtered children, never null.
 *
 * @param node - The tree node to filter
 * @returns A new tree node with filtered children
 */
export function filterEmptyTreeNodes(
  node: SerializableTreeNode,
): SerializableTreeNode {
  return filterEmptyTreeNodesRecursive(node, true) as SerializableTreeNode;
}

/**
 * Every account the ledger opens, mapped to the day its `close` directive
 * takes effect, or `null` while it stays open.
 */
export type AccountCloseDates = ReadonlyMap<string, string | null>;

/**
 * The last day a statement covers (`YYYY-MM-DD`), from its time filter:
 * `2023` ends on 2023-12-31. `null` with no time filter, and for a selection
 * the dashboard cannot date (a relative `year-1`), which then hides every
 * closed account as an all-time statement does.
 */
export function statementPeriodEnd(
  timeFilter: string | undefined,
  fiscalYearEnd: FiscalYearEnd,
): string | null {
  return (
    parseConcreteTimeFilter(timeFilter ?? "", fiscalYearEnd)?.endDate ?? null
  );
}

export function accountClosedInStatement(
  closedAt: string | null,
  periodEnd: string | null,
): boolean {
  return closedAt !== null && (periodEnd === null || closedAt <= periodEnd);
}

export interface AccountHierarchyFilterOptions {
  showZeroBalance: boolean;
  showZeroTransactions: boolean;
  showClosedAccounts: boolean;
  accountCloseDates: AccountCloseDates;
  /** The statement's last day (`statementPeriodEnd`); null for all time. */
  periodEnd: string | null;
}

/**
 * Fava's rule (`get_not_shown`, `is_closed_account`): an account counts as
 * closed for a statement whose last day falls on or after its close date, and
 * for an all-time statement whenever it has one. A node no `open` names (a
 * parent like `Assets:US` above the accounts) stands for nothing once the
 * accounts under it are hidden. Either goes only when it holds no balance and
 * no child stays.
 */
function filterClosedTreeNodesRecursive(
  node: SerializableTreeNode,
  isHidden: (account: string) => boolean,
  isTopLevel: boolean = false,
): SerializableTreeNode | null {
  const filteredChildren = node.children
    .map((child) =>
      filterClosedTreeNodesRecursive(
        child as unknown as SerializableTreeNode,
        isHidden,
        false,
      ),
    )
    .filter((child): child is SerializableTreeNode => child !== null);

  const hasNoBalance =
    isObjectEmpty(node.balance) && isObjectEmpty(node.balanceChildren);

  if (
    !isTopLevel &&
    hasNoBalance &&
    filteredChildren.length === 0 &&
    isHidden(node.account)
  ) {
    return null;
  }

  return {
    ...node,
    children: filteredChildren as Array<Record<string, unknown>>,
  };
}

function filterClosedAccounts(
  node: SerializableTreeNode,
  accountCloseDates: AccountCloseDates,
  periodEnd: string | null,
): SerializableTreeNode {
  return filterClosedTreeNodesRecursive(
    node,
    (account) => {
      const closedAt = accountCloseDates.get(account);
      // `undefined`: the ledger opens no such account.
      if (closedAt === undefined) return true;
      return accountClosedInStatement(closedAt, periodEnd);
    },
    true,
  ) as SerializableTreeNode;
}

export function filterAccountHierarchy(
  node: SerializableTreeNode,
  options: AccountHierarchyFilterOptions,
): SerializableTreeNode {
  let result = node;
  if (!options.showZeroBalance) result = filterEmptyTreeNodes(result);
  if (!options.showZeroTransactions) result = filterNoTxnTreeNodes(result);
  if (!options.showClosedAccounts)
    result = filterClosedAccounts(
      result,
      options.accountCloseDates,
      options.periodEnd,
    );
  return result;
}

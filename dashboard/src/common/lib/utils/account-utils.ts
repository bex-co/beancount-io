import type { GetLedgerQuery } from "@/graphql/definitions";

export function accountRootOrder(
  options: GetLedgerQuery["getLedger"]["options"],
) {
  return [
    options.nameAssets,
    options.nameLiabilities,
    options.nameEquity,
    options.nameIncome,
    options.nameExpenses,
  ].filter(Boolean);
}

/** Compare path components so a parent and its subtree precede the next sibling. */
export function compareAccountPaths(
  left: string,
  right: string,
  rootRanks?: ReadonlyMap<string, number>,
): number {
  const leftParts = left.split(":");
  const rightParts = right.split(":");
  if (rootRanks) {
    const leftRank = rootRanks.get(leftParts[0]) ?? Infinity;
    const rightRank = rootRanks.get(rightParts[0]) ?? Infinity;
    if (leftRank !== rightRank) return leftRank - rightRank;
  }
  for (const [index, part] of leftParts.entries()) {
    const other = rightParts[index];
    if (other === undefined) return 1;
    if (part !== other) return part < other ? -1 : 1;
  }
  return leftParts.length - rightParts.length;
}

export function sortAccountPaths(
  accounts: Iterable<string>,
  roots?: readonly string[],
): string[] {
  const rootRanks = roots && new Map(roots.map((root, index) => [root, index]));
  return Array.from(accounts).sort((left, right) =>
    compareAccountPaths(left, right, rootRanks),
  );
}

/**
 * Generate all partial account paths from full account names.
 *
 * For example, from "Assets:US:BofA:Checking" it generates:
 * - "Assets"
 * - "Assets:US"
 * - "Assets:US:BofA"
 * - "Assets:US:BofA:Checking"
 */
export function generateAllAccountPaths(
  accounts: readonly string[],
  roots?: readonly string[],
): string[] {
  const pathSet = new Set<string>();

  accounts.forEach((account) => {
    const parts = account.split(":");
    // Generate all partial paths: "Assets", "Assets:US", "Assets:US:BofA", etc.
    for (let i = 1; i <= parts.length; i++) {
      pathSet.add(parts.slice(0, i).join(":"));
    }
  });

  return sortAccountPaths(pathSet, roots);
}

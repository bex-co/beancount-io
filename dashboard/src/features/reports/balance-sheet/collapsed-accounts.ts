import type { HierarchyListNode } from "./hierarchy-list-types";

/** Longer account names stay expanded: matching slows with their length. */
const MAX_MATCHED_NAME = 256;

/**
 * Matching work for one table, in cubed name characters, which is how the
 * slowest pattern the ledger service publishes grows. Thousands of ordinary
 * accounts fit; the branches past it stay expanded.
 */
const MAX_MATCH_WORK = 1_000_000_000;

/**
 * The patterns, compiled. Fava's idiom for a depth, `.*:.*:.*`, is compiled as
 * `[^:]*:[^:]*:.*`, which matches the same accounts and reads each one way
 * only. The ledger service judges patterns in this form: keep the rewrite equal
 * to the one in `backend-cluster/ledger/src/foundation/rustledger/fava-options.ts`.
 * A pattern JavaScript cannot compile is skipped.
 */
function compilePatterns(patterns: readonly string[]): RegExp[] {
  return patterns.flatMap((pattern) => {
    const matched = pattern.includes("[")
      ? pattern
      : pattern.replace(/(?<!\\)\.\*:(?=\.\*)/gu, "[^:]*:");
    try {
      return [new RegExp(matched)];
    } catch {
      return [];
    }
  });
}

/** The accounts with children whose name a `collapse-pattern` matches. */
export function collapsedAccounts(
  nodes: readonly HierarchyListNode[],
  collapsePatterns: readonly string[],
): ReadonlySet<string> {
  const collapsed = new Set<string>();
  const patterns = compilePatterns(collapsePatterns);
  if (patterns.length === 0) return collapsed;

  let work = 0;
  const matches = (account: string): boolean =>
    patterns.some((pattern) => {
      work += account.length ** 3;
      return work <= MAX_MATCH_WORK && pattern.test(account);
    });
  const visit = (siblings: readonly HierarchyListNode[]): void => {
    for (const { account, children } of siblings) {
      if (!children?.length) continue;
      if (account.length <= MAX_MATCHED_NAME && matches(account)) {
        collapsed.add(account);
      }
      visit(children as HierarchyListNode[]);
    }
  };
  visit(nodes);
  return collapsed;
}

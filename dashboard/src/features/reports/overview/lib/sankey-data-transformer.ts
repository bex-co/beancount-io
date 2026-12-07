import {
  categorizeAccount,
  extractAccountAtDepth,
} from "./account-categorizer";
import type { AccountRoots } from "@/features/reports/cash-flow/lib/account-roots";
import type { CashFlowRoot as RootType } from "@/features/reports/cash-flow/config";
import {
  cashMembership,
  type AccountMetaMap,
} from "@/features/reports/cash-flow/lib/model";
import type { SerializableTreeNode } from "@/graphql/definitions";
import {
  isPositiveDecimalNumber,
  negateDecimalNumber,
  sumDecimalNumbers,
} from "@/common/lib/beancount/decimal-number";
import {
  type UnitAmounts,
  chooseDisplayUnit,
  collectUnits,
  mergeAmounts,
  readBalance,
} from "./unit-amounts";

type HierarchyNode = {
  account: string;
  balance?: Record<string, unknown> | null;
  children?: HierarchyNode[];
};

/**
 * The diagram's own nodes, beside the ledger's accounts. Links and colors use
 * these identities; the chart shows each under its translated label.
 */
export const CASH_FLOW_NODE = "Cash Flow";
export const SAVINGS_NODE = "Savings";
export const SHORTFALL_NODE = "Shortfall";

export type SankeyNode = {
  name: string;
  itemStyle?: { color: string };
};

export type SankeyLink = {
  source: string;
  target: string;
  /** The flow as a double, for the diagram's geometry. */
  value: number;
  /** The ledger's decimal, for text: a double drops its digits (w4/m53). */
  exact: string;
};

export type SankeyData = {
  nodes: SankeyNode[];
  links: SankeyLink[];
  /** The one unit every `value` above is denominated in, or null when empty. */
  unit: string | null;
  /** Every unit the underlying accounts hold, so scope can be disclosed. */
  units: string[];
};

/**
 * The ledger's root names, read off each tree's own root account: a ledger
 * that renames its roots (`Revenus`, `Charges`) keeps them as types rather
 * than seeing every account dropped as an unknown root (w4/1020).
 */
export function hierarchyRoots(trees: {
  income?: SerializableTreeNode | null;
  expenses?: SerializableTreeNode | null;
  assets?: SerializableTreeNode | null;
  liabilities?: SerializableTreeNode | null;
}): AccountRoots {
  const roots = new Map<string, RootType>();
  const typed: Array<[RootType, SerializableTreeNode | null | undefined]> = [
    ["Income", trees.income],
    ["Expenses", trees.expenses],
    ["Assets", trees.assets],
    ["Liabilities", trees.liabilities],
  ];
  for (const [type, tree] of typed) {
    const name = (tree as HierarchyNode | null | undefined)?.account;
    if (name && !name.includes(":")) roots.set(name, type);
  }
  return roots;
}

type CashRule = ReturnType<typeof cashRule>;

/**
 * Which accounts the diagram draws, by the Cash Flow page's rule: an account
 * is cash by its own declaration, or else by a cash parent or its own name
 * (`cashMembership`), and cash is never a flow. Income is always a source,
 * even when declared cash; Equity and unknown roots are left out with
 * everything under them (w5/1289). Answers are kept, so build one per diagram.
 */
function cashRule(accountMeta?: AccountMetaMap, roots?: AccountRoots) {
  const membership = cashMembership(accountMeta, roots);
  const answers = new Map<string, boolean>();
  const isCash = (account: string) => {
    let cash = answers.get(account);
    if (cash === undefined) {
      cash =
        categorizeAccount(account, null, roots) !== "source" &&
        membership(account);
      answers.set(account, cash);
    }
    return cash;
  };
  return {
    isCash,
    isExcludedRoot: (account: string) =>
      categorizeAccount(account, null, roots) === "exclude",
    /**
     * The name a contribution is drawn under at `depth`: the shortest part of
     * the account's name, that deep or deeper, that is not itself cash, so a
     * CD under `Assets:MyBank` is not drawn as money gone to the bank.
     */
    groupKey: (account: string, depth: number) => {
      let name = extractAccountAtDepth(account, depth);
      while (name !== account && isCash(name)) {
        name = extractAccountAtDepth(account, name.split(":").length + 1);
      }
      return name;
    },
  };
}

/** The money in a node and everything beneath it that is not cash. */
function sumNonCash(
  node: HierarchyNode,
  inverse: boolean,
  { isCash }: CashRule,
): UnitAmounts {
  const totals: UnitAmounts = new Map();

  function collect(current: HierarchyNode): void {
    if (!isCash(current.account)) readBalance(current.balance, inverse, totals);
    for (const child of current.children ?? []) {
      if (child?.account) collect(child);
    }
  }

  collect(node);
  return totals;
}

/**
 * Total the money in a node and everything beneath it that is not cash, per
 * unit.
 *
 * `balance` is read at every level: the producer stores an account's direct
 * postings there and rolls them into each ancestor's `balanceChildren`, so
 * descending and reading as you go double-counts nothing. Each account is
 * decided on its own, and a cash account's sub-accounts are still visited:
 * a CD declared investing under `Assets:Bank` is counted, while undeclared
 * sub-accounts of a cash account stay cash.
 */
export function aggregateHierarchyBalance(
  node: HierarchyNode,
  inverse = false,
  accountMeta?: AccountMetaMap,
  rootTypes?: AccountRoots,
): UnitAmounts {
  return sumNonCash(node, inverse, cashRule(accountMeta, rootTypes));
}

/**
 * The diagram's nodes for one side: every account that is not cash, grouped
 * under its name at `targetDepth` (see `groupKey`).
 */
function extractNodesAtDepth(
  roots: SerializableTreeNode | undefined | null | HierarchyNode[],
  targetDepth: number,
  inverse: boolean,
  rule: CashRule,
): Map<string, UnitAmounts> {
  const nodeMap = new Map<string, UnitAmounts>();

  // Handle undefined, null, or empty data
  if (!roots) {
    return nodeMap;
  }

  // Normalize to array
  // Handle both single node and array of nodes (for backward compatibility with tests)
  const rootsArray = Array.isArray(roots)
    ? (roots as HierarchyNode[])
    : [roots as unknown as HierarchyNode];

  function traverse(node: HierarchyNode) {
    // Guard against nodes without account property
    if (!node?.account) return;
    const children = node.children ?? [];

    // A cash account is no flow, but a sub-account may be: look beneath it.
    if (rule.isCash(node.account)) {
      children.forEach(traverse);
      return;
    }

    const key = rule.groupKey(node.account, targetDepth);
    if (
      node.account.split(":").length >= targetDepth ||
      children.length === 0
    ) {
      // Reached target depth or leaf node
      addToGroup(nodeMap, key, sumNonCash(node, inverse, rule));
    } else {
      // An ancestor above the grouping depth can hold postings of its own, and
      // they belong to its own depth key rather than to any child's.
      const own: UnitAmounts = new Map();
      readBalance(node.balance, inverse, own);
      addToGroup(nodeMap, key, own);
      children.forEach(traverse);
    }
  }

  // Equity and unknown roots are left out with everything under them.
  rootsArray
    .filter((root) => root?.account && !rule.isExcludedRoot(root.account))
    .forEach(traverse);
  return nodeMap;
}

/** Add amounts under a key, merging rather than replacing an existing entry. */
function addToGroup(
  group: Map<string, UnitAmounts>,
  key: string,
  amounts: UnitAmounts,
): void {
  if (amounts.size === 0) return;
  const existing = group.get(key);
  if (existing) mergeAmounts(existing, amounts);
  else group.set(key, amounts);
}

interface TransformOptions {
  incomeHierarchyData?: SerializableTreeNode;
  expensesHierarchyData?: SerializableTreeNode;
  assetsHierarchyData?: SerializableTreeNode;
  liabilitiesHierarchyData?: SerializableTreeNode;
  depth?: 1 | 2 | 3;
  /**
   * Open-directive metadata per account (cash-flow-role declarations), the
   * `meta` of getLedgerAccountDirectives. Omitted/empty means every account
   * resolves by the name heuristics, exactly as before.
   */
  accountMeta?: AccountMetaMap;
  /** The ledger's operating currency, preferred when the accounts hold it. */
  preferredCurrency?: string | null;
  /**
   * When a side collapses into one node (`Income:US`, `Assets:US`,
   * `Liabilities:US`), draw its parts instead, a level or two further down,
   * so the diagram names where money came from and went (an employer, a
   * brokerage, a card) rather than a region repeating the total.
   */
  expandSingleSource?: boolean;
}

/** Amounts in one unit only; accounts holding none of it drop out. */
function projectToUnit(
  group: Map<string, UnitAmounts>,
  unit: string,
): Map<string, string> {
  const projected = new Map<string, string>();
  group.forEach((amounts, name) => {
    const amount = amounts.get(unit);
    if (amount !== undefined && Number(amount) !== 0) {
      projected.set(name, amount);
    }
  });
  return projected;
}

/**
 * Transform hierarchy data into Sankey diagram data structure
 */
export function transformToSankeyData(options: TransformOptions): SankeyData {
  const {
    incomeHierarchyData,
    expensesHierarchyData,
    assetsHierarchyData,
    liabilitiesHierarchyData,
    depth = 2,
    accountMeta,
  } = options;
  const rootTypes = hierarchyRoots({
    income: incomeHierarchyData,
    expenses: expensesHierarchyData,
    assets: assetsHierarchyData,
    liabilities: liabilitiesHierarchyData,
  });

  const rule = cashRule(accountMeta, rootTypes);

  const nodes: SankeyNode[] = [];
  const links: SankeyLink[] = [];

  // Extract nodes at target depth
  // One node is no breakdown: descend while it stays one, up to two levels.
  // Nodes are counted in the operating currency where there is one, since
  // that is the unit the diagram will draw.
  const preferred = options.preferredCurrency;
  const namesOf = (group: Map<string, UnitAmounts>) =>
    [...group]
      .filter(
        ([, amounts]) =>
          !preferred || Number(amounts.get(preferred) ?? 0) !== 0,
      )
      .map(([name]) => name);
  const expandWhileSingle = (
    hierarchy: SerializableTreeNode | undefined,
    inverse: boolean,
  ) => {
    const at = (level: number) =>
      extractNodesAtDepth(hierarchy, level, inverse, rule);
    // Every level draws the same accounts, only grouped under longer names.
    let group = at(depth);
    for (
      let deeper = depth + 1;
      options.expandSingleSource &&
      namesOf(group).length === 1 &&
      deeper <= depth + 2;
      deeper++
    ) {
      const next = at(deeper);
      if (namesOf(next).length > 0) group = next;
    }
    return group;
  };

  const incomeAmounts = expandWhileSingle(incomeHierarchyData, true); // Inverse for income

  const expenseAmounts = extractNodesAtDepth(
    expensesHierarchyData,
    depth,
    false,
    rule,
  );

  const assetAmounts = expandWhileSingle(assetsHierarchyData, false);

  const liabilityAmounts = expandWhileSingle(liabilitiesHierarchyData, false);

  const groups = [
    incomeAmounts,
    expenseAmounts,
    assetAmounts,
    liabilityAmounts,
  ];
  const allAmounts = groups.flatMap((group) => [...group.values()]);
  const units = collectUnits(allAmounts);
  const unit = chooseDisplayUnit(allAmounts, options.preferredCurrency);
  if (!unit) {
    return { nodes, links, unit: null, units };
  }

  const incomeNodes = projectToUnit(incomeAmounts, unit);
  const expenseNodes = projectToUnit(expenseAmounts, unit);
  const assetNodes = projectToUnit(assetAmounts, unit);
  const liabilityNodes = projectToUnit(liabilityAmounts, unit);

  // Calculate totals — all within the one displayed unit, so no unlike units
  // are ever added together, and as decimals, so Savings is exact.
  const sum = (values: Map<string, string>) =>
    sumDecimalNumbers([...values.values()]);
  const outflows = [expenseNodes, assetNodes, liabilityNodes];
  const totalSavings = sumDecimalNumbers([
    sum(incomeNodes),
    ...outflows.map((group) => negateDecimalNumber(sum(group))),
  ]);
  // A link runs the other way for a negative amount, so an account whose
  // period total runs against its side — a refunded expense, clawed-back
  // income, a sold investment, new borrowing — crosses the hub under its own
  // name rather than being dropped, and everything entering the hub also
  // leaves it (w4/m54).
  const addLink = (source: string, target: string, exact: string) => {
    const reversed = exact.startsWith("-");
    const amount = reversed ? negateDecimalNumber(exact) : exact;
    links.push({
      source: reversed ? target : source,
      target: reversed ? source : target,
      value: Number(amount),
      exact: amount,
    });
  };
  const addFlows = (group: Map<string, string>, inbound: boolean) =>
    group.forEach((exact, name) => {
      nodes.push({ name });
      if (inbound) addLink(name, CASH_FLOW_NODE, exact);
      else addLink(CASH_FLOW_NODE, name, exact);
    });

  nodes.push({ name: CASH_FLOW_NODE });
  addFlows(incomeNodes, true);
  for (const group of outflows) addFlows(group, false);

  // What is left is kept as Savings, or was spent beyond what came in: a
  // Shortfall source of the exact gap, not an account the data cannot name.
  const shortfall = totalSavings.startsWith("-");
  if (shortfall || isPositiveDecimalNumber(totalSavings)) {
    const name = shortfall ? SHORTFALL_NODE : SAVINGS_NODE;
    nodes.push({ name });
    addLink(CASH_FLOW_NODE, name, totalSavings);
  }

  return { nodes, links, unit, units };
}

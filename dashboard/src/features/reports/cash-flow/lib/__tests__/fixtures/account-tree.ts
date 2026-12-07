import type { SerializableTreeNode } from "@/graphql/definitions";
import { sumBalanceRecords } from "@/features/reports/export/model";

/**
 * One root's tree in the API's shape, built from each account's own money: a
 * node for every parent and every open account, the account's own money in
 * `balance` (`{}` when it has none) and the rollup in `balanceChildren`.
 * w5/1288 and w5/1289 hid in exactly this shape.
 */
export function accountTree(
  root: string,
  own: ReadonlyMap<string, Record<string, string>>,
  open: readonly string[] = [],
): SerializableTreeNode {
  const accounts = new Set([root]);
  for (const account of [...own.keys(), ...open]) {
    if (!account.startsWith(`${root}:`)) continue;
    const parts = account.split(":");
    for (let depth = 2; depth <= parts.length; depth += 1) {
      accounts.add(parts.slice(0, depth).join(":"));
    }
  }
  const node = (account: string): SerializableTreeNode => {
    const depth = account.split(":").length;
    const children = [...accounts]
      .filter(
        (name) =>
          name.startsWith(`${account}:`) &&
          name.split(":").length === depth + 1,
      )
      .sort()
      .map(node);
    const balance = own.get(account) ?? {};
    return {
      account,
      balance,
      balanceChildren: sumBalanceRecords([
        balance,
        ...children.map(
          (child) => child.balanceChildren as Record<string, unknown>,
        ),
      ]),
      children: children as unknown as Record<string, unknown>[],
    } as unknown as SerializableTreeNode;
  };
  return node(root);
}

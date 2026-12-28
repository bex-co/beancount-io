import { afterEach, describe, expect, it, vi } from "vitest";
import type { HierarchyListNode } from "../hierarchy-list-types";
import { collapsedAccounts } from "../collapsed-accounts";

const node = (
  account: string,
  children: HierarchyListNode[] = [],
): HierarchyListNode => ({
  __typename: "SerializableTreeNode",
  account,
  balance: {},
  balanceChildren: {},
  cost: null,
  costChildren: null,
  children: children as unknown as HierarchyListNode["children"],
  hasTxns: false,
});

/** The branches of one path, from its root down, with a leaf at the end. */
const path = (account: string): HierarchyListNode => {
  const names = account.split(":");
  return names.reduceRight<HierarchyListNode | undefined>(
    (child, _, index) =>
      node(names.slice(0, index + 1).join(":"), child ? [child] : []),
    undefined,
  )!;
};

const NAME = "Assets:US:Bank:Joint:Checking:Main";
/** The branch of `NAME` that is `levels` names deep. */
const branch = (levels: number) => NAME.split(":").slice(0, levels).join(":");

describe("collapsedAccounts", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([3, 4, 5])(
    "collapses from %i levels down with Fava's depth idiom",
    (levels) => {
      const idiom = Array.from({ length: levels }, () => ".*").join(":");
      const expected = [3, 4, 5].filter((n) => n >= levels).map(branch);
      expect([...collapsedAccounts([path(NAME)], [idiom])]).toEqual(expected);
      expect([...collapsedAccounts([path(NAME)], [`^${idiom}$`])]).toEqual(
        expected,
      );
    },
  );

  it("keeps the meaning of a literal, a class and an escaped dot", () => {
    const tree = [path("Assets:US:Old:Cash"), path("Income:US:New:Pay")];
    expect([...collapsedAccounts(tree, [".*:.*:Old"])]).toEqual([
      "Assets:US:Old",
    ]);
    expect([...collapsedAccounts(tree, ["^[^:]+:[^:]+$"])]).toEqual([
      "Assets:US",
      "Income:US",
    ]);
    expect([...collapsedAccounts(tree, [String.raw`\.*:.*:.*`])]).toEqual([
      "Assets:US:Old",
      "Income:US:New",
    ]);
  });

  it("skips a pattern JavaScript cannot compile", () => {
    expect([
      ...collapsedAccounts([path(NAME)], ["(?i)assets", "^Assets$"]),
    ]).toEqual(["Assets"]);
  });

  it("matches only accounts that have children", () => {
    const test = vi.spyOn(RegExp.prototype, "test");
    expect(
      collapsedAccounts([node("Assets:Cash"), node("Assets:Bank")], [".*"]),
    ).toEqual(new Set());
    expect(test).not.toHaveBeenCalled();
  });

  it("leaves a name over 256 characters expanded without matching it", () => {
    const named = (length: number) => "Assets:".padEnd(length, "A");
    const tree = [256, 257].map((length) =>
      node(named(length), [node(`${named(length)}:Leaf`)]),
    );
    const test = vi.spyOn(RegExp.prototype, "test");
    expect([...collapsedAccounts(tree, ["^Assets"])]).toEqual([named(256)]);
    expect(test).toHaveBeenCalledTimes(1);
  });

  it("matches a large chart of accounts whole, and stops at a bounded amount", () => {
    const tree = (count: number, length: number) =>
      Array.from({ length: count }, (_, index) => {
        const account = `Assets:${index}`.padEnd(length, "A");
        return node(account, [node(`${account}:Leaf`)]);
      });
    const misses = Array.from({ length: 4 }, (_, index) => `^X${index}`);
    expect(collapsedAccounts(tree(3000, 40), [...misses, "^Assets"]).size).toBe(
      3000,
    );
    const stopped = collapsedAccounts(tree(3000, 256), ["^Assets"]).size;
    expect(stopped).toBeGreaterThan(0);
    expect(stopped).toBeLessThan(100);
  });
});

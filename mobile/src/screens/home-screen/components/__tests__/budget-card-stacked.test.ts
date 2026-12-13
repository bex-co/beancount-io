import fs from "fs";
import path from "path";

// w21/685: beside the amounts, two budgets that share a parent both read
// "Housing…" at AX2.
describe("Home's budget panel rows at large text sizes", () => {
  const source = fs
    .readFileSync(path.join(__dirname, "..", "budget-card.tsx"), "utf8")
    .replace(/\s+/g, "");

  it("stacks the amounts under the account", () => {
    expect(
      source.includes("conststacked=prefersStackedLayout(fontScale);"),
    ).toBe(true);
    expect(source.includes("stacked&&styles.rowHeaderStacked")).toBe(true);
    expect(source.includes("stacked&&styles.amountsStacked")).toBe(true);
    expect(source.includes('rowHeaderStacked:{flexDirection:"column"')).toBe(
      true,
    );
  });

  it("still names the account in full for assistive tech", () => {
    expect(source.includes("accessibilityLabel={row.account}")).toBe(true);
  });

  // w23-routine/382: the account kept one tail-cut line at every size, so at
  // AX2 `Entertainment:Streaming` read "Entertainment:Streami…". It follows the
  // Budget card's rule: wrapped at its colons onto up to three lines, losing
  // its head, never its leaf.
  it("keeps the account's leaf on up to three lines at every size", () => {
    const keyIdx = source.indexOf("key={`account-${fontScale}`}");
    expect(keyIdx >= 0).toBe(true);
    const account = source.slice(
      source.lastIndexOf("<AccountText", keyIdx),
      source.indexOf("/>", keyIdx),
    );
    expect(account.includes("numberOfLines={3}")).toBe(true);
    expect(account.includes('ellipsizeMode="head"')).toBe(true);
    expect(account.includes("numberOfLines={1}")).toBe(false);
    // Drawn with its breaks, labelled without them (w23-routine/414).
    expect(account.includes("account={row.shortAccount}")).toBe(true);
    expect(account.includes("format={isolateAccountPath}")).toBe(true);
  });
});

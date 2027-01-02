import { closestAccounts } from "../unknown-account";

const NAMES = [
  "Assets:Bank:Checking",
  "Assets:Bank:Savings",
  "Assets:US:BofA:Checking",
  "Equity:Opening-Balances",
  "Expenses:Food",
  "Expenses:Food:Coffee",
  "Expenses:Food:Groceries",
  "Expenses:Tax:2025",
  "Liabilities:Card:Checking",
  "Expenses:食物:杂货",
  "Income:Groceries",
];

/** What the line on an unknown account offers instead (w31-routine/812). */
describe("closestAccounts", () => {
  it.each([
    // The same name in another case, then the same last part.
    ["assets:bank:checking", "Assets:Bank:Checking"],
    ["Expenses:food:groceries", "Expenses:Food:Groceries"],
    ["EXPENSES:GROCERIES", "Expenses:Food:Groceries"],
    ["Expenses:Foood:Groceries", "Expenses:Food:Groceries"],
    // A colon at the end, and full-width letters.
    ["Expenses:Food:", "Expenses:Food"],
    ["Expenses:Ｆｏｏｄ", "Expenses:Food"],
    // A slip in the last part, under this parent or another.
    ["Expenses:Food:Grocery", "Expenses:Food:Groceries"],
    ["Expenses:Groceri", "Expenses:Food:Groceries"],
    ["Expenses:Food:Cofee", "Expenses:Food:Coffee"],
    ["Equity:Opening-Balance", "Equity:Opening-Balances"],
    ["Expenses:Tax:2024", "Expenses:Tax:2025"],
  ])("offers for %s first %s", (asked, closest) => {
    expect(closestAccounts(asked, NAMES)[0]).toBe(closest);
  });

  it.each([
    "Expenses:Food:Supermarket",
    "Expenses:Gas",
    "Expenses:食",
    "Grocery|Cofee",
    "::",
    "",
  ])("offers nothing for %j", (asked) => {
    expect(closestAccounts(asked, NAMES)).toEqual([]);
  });

  it("offers at most three, those that share more of the parents first", () => {
    expect(closestAccounts("Assets:Checking", NAMES)).toEqual([
      "Assets:Bank:Checking",
      "Assets:US:BofA:Checking",
      "Liabilities:Card:Checking",
    ]);
    expect(
      closestAccounts("Assets:Checking", [...NAMES, "Assets:Checkings"]),
    ).not.toContain("Assets:Checkings");
  });

  it("compares no long part letter by letter", () => {
    const long = "A".repeat(5_000);
    const names = Array.from({ length: 500 }, (_, n) => `Assets:${long}${n}`);
    const started = performance.now();
    expect(closestAccounts(`Assets:${long}x`, names)).toEqual([]);
    expect(closestAccounts(`Assets:${long}7`, names)).toEqual([names[7]]);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

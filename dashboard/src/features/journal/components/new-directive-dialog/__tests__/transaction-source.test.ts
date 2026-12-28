import { describe, expect, it } from "vitest";
import { parsePostingAmount } from "../posting-amount";
import { transactionSource } from "../transaction-source";

/** The text of a purchase on `account`, paid from cash. */
function purchase(
  account: string,
  amount: string,
  accountsToOpen: readonly string[] = [],
) {
  return transactionSource(
    { date: "2026-04-04", flag: "*", narration: "Lot", postings: [] },
    [
      { account, amount: parsePostingAmount(amount), currency: "HOOL" },
      { account: "Assets:Cash", amount: null, currency: "USD" },
    ],
    accountsToOpen,
  );
}

// A file can open each of these, and no form may (w23-routine/584).
const OPEN_ONLY = [
  "Assets:银行",
  "Assets:Bank:épargne",
  "Expenses:食物",
  "Assets:Cash:🍕",
  "Assets:Bank:۱۲۳۴",
];

describe("transactionSource", () => {
  it.each(["Assets:Broker", ...OPEN_ONLY])(
    "writes a total and an empty cost on %s",
    (account) => {
      expect(purchase(account, "10 HOOL {{1500 USD}}")).toBe(
        `2026-04-04 * "Lot"\n  ${account}  10 HOOL {{1500 USD}}\n  Assets:Cash\n`,
      );
      expect(purchase(account, "-10 HOOL {}")).toBe(
        `2026-04-04 * "Lot"\n  ${account}  -10 HOOL {}\n  Assets:Cash\n`,
      );
    },
  );

  it("opens a new account ahead of the entry", () => {
    expect(
      purchase("Assets:Broker", "10 HOOL {{1500 USD}}", ["Assets:Broker"]),
    ).toMatch(/^2026-04-04 open Assets:Broker\n2026-04-04 \* "Lot"\n/);
  });

  it.each(OPEN_ONLY)("does not open %s", (account) => {
    expect(
      purchase(account, "10 HOOL {{1500 USD}}", [account]),
    ).toBeUndefined();
  });

  it.each([
    "Assets:银行 1 USD",
    "Assets:银行\n2026-04-04 open Assets:Other",
    "Assets:银行\r",
    "Assets:银行\u0085",
    "Assets:银行\u00A0",
    "Assets:银行\u2028",
    "Assets:银行\u2029",
    'Assets:银行"',
    "Assets:银行;",
    "Assets:银行{",
    "Assets:bank",
    "银行",
    "",
  ])("writes nothing for the name %j", (account) => {
    expect(purchase(account, "10 HOOL {{1500 USD}}")).toBeUndefined();
  });
});

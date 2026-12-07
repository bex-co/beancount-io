import { describe, expect, it } from "vitest";
import {
  applyAutoBalanceToPostings,
  computeAutoBalance,
  findUnresolvedEligibleAmount,
  isAmountWithoutAccount,
} from "../transaction-auto-balance";

describe("computeAutoBalance", () => {
  it("ignores unused blank-account rows when inferring a residual", () => {
    const result = computeAutoBalance(
      [
        { account: "", amount: "100", currency: "MUSD" },
        { account: "Expenses:Cost", amount: "10", currency: "MUSD" },
        { account: "Assets:Cash", amount: "", currency: "MUSD" },
        { account: "", amount: "", currency: "MUSD" },
      ],
      "MUSD",
    );

    expect(result.incomplete).toBe(false);
    expect(result.balances.get(2)?.amount).toBe("-10");
    expect(result.balances.has(0)).toBe(false);
  });

  it("rejects multiple blank eligible amounts instead of inventing NaN", () => {
    const result = computeAutoBalance(
      [
        { account: "Expenses:A", amount: "10", currency: "MUSD" },
        { account: "Assets:Cash", amount: "", currency: "MUSD" },
        { account: "Expenses:B", amount: "", currency: "MUSD" },
      ],
      "MUSD",
    );

    expect(result.incomplete).toBe(true);
    expect(result.balances.size).toBe(0);
  });

  it("infers a single missing amount per currency including zeros", () => {
    const sameCurrency = computeAutoBalance(
      [
        { account: "A", amount: "10", currency: "MUSD" },
        { account: "B", amount: "-4", currency: "MUSD" },
        { account: "C", amount: "", currency: "MUSD" },
      ],
      "MUSD",
    );
    expect(sameCurrency.incomplete).toBe(false);
    expect(sameCurrency.balances.get(2)?.amount).toBe("-6");

    const zeros = computeAutoBalance(
      [
        { account: "A", amount: "0", currency: "MUSD" },
        { account: "B", amount: "0", currency: "MUSD" },
        { account: "C", amount: "", currency: "MUSD" },
      ],
      "MUSD",
    );
    expect(zeros.balances.get(2)?.amount).toBe("0");

    const multi = computeAutoBalance(
      [
        { account: "A", amount: "10", currency: "MUSD" },
        { account: "B", amount: "", currency: "MUSD" },
        { account: "C", amount: "5", currency: "USD" },
        { account: "D", amount: "", currency: "USD" },
      ],
      "MUSD",
    );
    expect(multi.incomplete).toBe(false);
    expect(multi.balances.get(1)?.amount).toBe("-10");
    expect(multi.balances.get(3)?.amount).toBe("-5");
  });

  it("infers nothing for a currency while one of its amounts is unread", () => {
    const result = computeAutoBalance(
      [
        { account: "Expenses:A", amount: "10", currency: "USD" },
        // An ambiguous amount, as its field hands it over (w5/1473).
        { account: "Expenses:B", amount: "4,500", currency: "USD" },
        { account: "Assets:Cash", amount: "", currency: "USD" },
        { account: "Expenses:C", amount: "5", currency: "EUR" },
        { account: "Assets:Euro", amount: "", currency: "EUR" },
      ],
      "USD",
    );

    expect(result.balances.has(2)).toBe(false);
    expect(result.balances.get(4)?.amount).toBe("-5");
  });

  it.each<[string[], string]>([
    [["0.1", "0.2"], "-0.3"],
    [["-0.12345", "0.00005"], "0.12340"],
    [["0.00000001"], "-0.00000001"],
    [["12345678901234567890"], "-12345678901234567890"],
    [["10.25"], "-10.25"],
  ])("infers the exact decimal residual of %j as %j", (filled, expected) => {
    const postings = [
      ...filled.map((amount, index) => ({
        account: `Expenses:Item${index}`,
        amount,
        currency: "BTC",
      })),
      { account: "Assets:Wallet", amount: "", currency: "BTC" },
    ];
    const result = computeAutoBalance(postings, "BTC");

    expect(result.balances.get(filled.length)?.amount).toBe(expected);
  });
});

describe("applyAutoBalanceToPostings", () => {
  it("fills only eligible empty amounts and keeps precise fractional text", () => {
    const balances = new Map([[1, { amount: "-0.0001", currency: "MUSD" }]]);
    const next = applyAutoBalanceToPostings(
      [
        { account: "Expenses:A", amount: "0.0001", currency: "MUSD" },
        { account: "Assets:Cash", amount: "", currency: "MUSD" },
        { account: "", amount: "", currency: "MUSD" },
      ],
      balances,
    );

    expect(next[1].amount).toBe("-0.0001");
    expect(next[2].amount).toBe("");
    expect(findUnresolvedEligibleAmount(next)).toBeNull();
  });

  it("detects unresolved eligible amounts after failed inference", () => {
    expect(
      findUnresolvedEligibleAmount([
        { account: "A", amount: "10", currency: "MUSD" },
        { account: "B", amount: "", currency: "MUSD" },
        { account: "C", amount: "", currency: "MUSD" },
      ]),
    ).toBe(1);
  });

  it("treats a value that is not a decimal number as unresolved", () => {
    expect(
      findUnresolvedEligibleAmount([
        { account: "A", amount: "12abc", currency: "MUSD" },
        { account: "B", amount: "-12", currency: "MUSD" },
      ]),
    ).toBe(0);
  });
});

describe("isAmountWithoutAccount", () => {
  it.each([
    ["", "20.00", true],
    ["   ", "5", true],
    ["", "0", true],
    ["", "4,500", true],
    ["", "", false],
    ["", "  ", false],
    ["Assets:Cash", "20.00", false],
  ])("account %j with amount %j: %s", (account, amount, expected) => {
    // The currency is no amount: the extra row starts with one.
    expect(isAmountWithoutAccount({ account, amount, currency: "USD" })).toBe(
      expected,
    );
  });
});

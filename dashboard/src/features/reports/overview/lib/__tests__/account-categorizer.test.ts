import { describe, it, expect } from "vitest";
import {
  categorizeAccount,
  extractAccountAtDepth,
} from "../account-categorizer";

describe("account-categorizer", () => {
  describe("categorizeAccount", () => {
    it("should categorize Income accounts as source", () => {
      expect(categorizeAccount("Income:Salary")).toBe("source");
      expect(categorizeAccount("Income:Freelance:Consulting")).toBe("source");
    });

    it("should categorize Expenses accounts as operating", () => {
      expect(categorizeAccount("Expenses:Food")).toBe("operating");
      expect(categorizeAccount("Expenses:Housing:Rent")).toBe("operating");
    });

    it("should categorize Assets accounts as investing", () => {
      expect(categorizeAccount("Assets:Investments:Stocks")).toBe("investing");
      expect(categorizeAccount("Assets:Crypto:BTC")).toBe("investing");
    });

    it("should categorize Liabilities accounts as financing", () => {
      expect(categorizeAccount("Liabilities:CreditCard")).toBe("financing");
      expect(categorizeAccount("Liabilities:Loan:Mortgage")).toBe("financing");
    });

    it("should exclude Equity accounts", () => {
      expect(categorizeAccount("Equity:Opening-Balances")).toBe("exclude");
    });

    it("should honor a declared activity role for non-Income accounts", () => {
      expect(
        categorizeAccount("Assets:Investments:Stocks", {
          "cash-flow-role": "operating",
        }),
      ).toBe("operating");
      expect(
        categorizeAccount("Expenses:Food", { "cash-flow-role": "financing" }),
      ).toBe("financing");
    });

    it("should keep a declared investing account in investing", () => {
      expect(
        categorizeAccount("Assets:US:Bank:CD", {
          "cash-flow-role": "investing",
        }),
      ).toBe("investing");
    });

    it("should fall back to the root category for a declared cash role", () => {
      // "cash" has no Sankey category; the diagram leaves cash out itself.
      expect(
        categorizeAccount("Assets:Property:House", {
          "cash-flow-role": "cash",
        }),
      ).toBe("investing");
    });

    it("should never remap Income or Equity roots via declarations", () => {
      expect(
        categorizeAccount("Income:Salary", { "cash-flow-role": "investing" }),
      ).toBe("source");
      expect(
        categorizeAccount("Income:Salary", { "cash-flow-role": "cash" }),
      ).toBe("source");
      expect(
        categorizeAccount("Equity:Opening-Balances", {
          "cash-flow-role": "operating",
        }),
      ).toBe("exclude");
    });
  });

  describe("extractAccountAtDepth", () => {
    it("should extract account name at depth 1", () => {
      expect(extractAccountAtDepth("Income:Salary:Gross", 1)).toBe("Income");
      expect(extractAccountAtDepth("Expenses:Food:Restaurant", 1)).toBe(
        "Expenses",
      );
    });

    it("should extract account name at depth 2", () => {
      expect(extractAccountAtDepth("Income:Salary:Gross", 2)).toBe(
        "Income:Salary",
      );
      expect(extractAccountAtDepth("Expenses:Food:Restaurant", 2)).toBe(
        "Expenses:Food",
      );
    });

    it("should extract account name at depth 3", () => {
      expect(extractAccountAtDepth("Income:Salary:Gross", 3)).toBe(
        "Income:Salary:Gross",
      );
      expect(extractAccountAtDepth("Expenses:Food:Restaurant", 3)).toBe(
        "Expenses:Food:Restaurant",
      );
    });

    it("should handle accounts shorter than requested depth", () => {
      expect(extractAccountAtDepth("Income", 2)).toBe("Income");
      expect(extractAccountAtDepth("Expenses:Food", 3)).toBe("Expenses:Food");
    });
  });
});

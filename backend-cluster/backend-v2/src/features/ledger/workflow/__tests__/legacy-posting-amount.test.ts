import fs from "fs";
import path from "path";
import { parsePostingAmount } from "../legacy-posting-amount";
import { LegacyEntryWorkflow } from "../legacy-entry-workflow";
import { BadUserInputError } from "@/shared/errors";

// w21/190: only exactly three uppercase letters parsed, so "11.11 MUSD" fell
// back to a bare number in USD and every save on such a ledger was refused.
describe("parsePostingAmount", () => {
  it.each([
    ["11.11 MUSD", "11.11", "MUSD"],
    ["-11.11 USDC", "-11.11", "USDC"],
    ["5.00 VBTLX", "5.00", "VBTLX"],
    ["3.00 A1B", "3.00", "A1B"],
    ["1,000.25 EUR", "1000.25", "EUR"],
    ["-7 USD", "-7", "USD"],
    ["2 X", "2", "X"],
    ["0.5 BRK.B", "0.5", "BRK.B"],
    ["10 HOOL_2026", "10", "HOOL_2026"],
    // w31-routine/378: any length, as Beancount 3 reads a currency, and a futures
    // contract, as the structured write takes one.
    [
      "2.60 QA20261205RLONGCURRENCYTOKEN",
      "2.60",
      "QA20261205RLONGCURRENCYTOKEN",
    ],
    [`1 ${"A".repeat(25)}`, "1", "A".repeat(25)],
    [
      "1 ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD",
      "1",
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD",
    ],
    ["-1 /QAESZ26", "-1", "/QAESZ26"],
    ["2 /6E", "2", "/6E"],
  ])("reads %s", (amount, number, currency) => {
    expect(parsePostingAmount(amount)).toEqual({ number, currency });
  });

  it("refuses an amount with no currency instead of assuming USD", () => {
    for (const amount of [
      "100",
      "",
      "abc USD",
      "5 usd",
      "5 1ABC",
      "5 EUR-",
      "5 /6",
      "5 /6E-",
      "5 /",
    ]) {
      expect(() => parsePostingAmount(amount)).toThrow(BadUserInputError);
    }
  });

  it("is what the legacy workflow parses a posting's amount with", () => {
    expect(typeof LegacyEntryWorkflow).toBe("function");
    const source = fs.readFileSync(
      path.join(__dirname, "..", "legacy-entry-workflow.ts"),
      "utf8",
    );
    expect(source.includes("units: parsePostingAmount(posting.amount)")).toBe(
      true,
    );
  });
});

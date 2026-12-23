import { describe, expect, it } from "vitest";
import { formatPostingAmount, parsePostingAmount } from "../posting-amount";

describe("parsePostingAmount", () => {
  // The ledger reads a futures currency with a digit after its slash (w6/m14).
  it.each([
    "2 /6E",
    "2 /6E {1.0850 USD}",
    "1 /6JZ26 {{10 USD, 2026-08-30}}",
    "5 VTI {100 /6E}",
    "5 VTI @ 100 /6E",
    "1 /ESZ26 @@ 5000 USD",
  ])("reads %s and writes it back", (text) => {
    const amount = parsePostingAmount(text);
    expect(amount && formatPostingAmount(amount, amount.currency)).toBe(text);
  });

  it.each(["2 /6", "2 /6e", "2 /6E-", "5 VTI {100 /6}"])(
    "refuses %s",
    (text) => {
      expect(parsePostingAmount(text)).toBeNull();
    },
  );
});

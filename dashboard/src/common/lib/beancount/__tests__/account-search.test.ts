import { describe, expect, it } from "vitest";
import { foldAccountSearch, foldLedgerAccountFilter } from "../account-search";

describe("account search matching", () => {
  it.each([
    ["Café", "cafe"],
    ["cafe\u0301", "cafe"],
    ["Épargne", "epargne"],
    ["ｃａｆé", "cafe"],
    ["ｶﾞｿﾘﾝ", "ガソリン"],
    ["İşBank", "isbank"],
    ["Akaryakıt", "akaryakit"],
    ["Expenses:كَافِي:۱۲٣", "expenses:کافی:123"],
    ["Расходы:Мой:Ёлка", "расходы:мой:ёлка"],
    ["Expenses:日本", "expenses:日本"],
  ])("folds %s to %s for suggestions", (text, expected) => {
    expect(foldAccountSearch(text)).toBe(expected);
  });

  it("keeps Latin accents when comparing postings with the ledger's filter", () => {
    expect(foldLedgerAccountFilter("Assets:Café")).toBe("Assets:Café");
    expect(foldLedgerAccountFilter("Expenses:كافي")).toBe("Expenses:کافی");
  });
});

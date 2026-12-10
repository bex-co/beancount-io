import { describe, expect, it } from "vitest";
import {
  foldAccountSearch,
  foldLedgerAccountFilter,
  scoreAccountCompletion,
} from "../account-search";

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

  it.each(["ΠΕΙΡΑΙΩΣ", "πειραιως", "ΠΕΙΡΑΙΩΣ:"])(
    "finds a child account with %s",
    (query) => {
      const account = "Assets:ΠΕΙΡΑΙΩΣ:Checking";
      const names = [account, "Expenses:ΦΟΡΟΣ:Income", "Expenses:Café"];
      expect(
        names.filter((name) =>
          foldAccountSearch(name).includes(foldAccountSearch(query)),
        ),
      ).toEqual([account]);
      expect(scoreAccountCompletion(query)(account)).toBe(4);
    },
  );

  it("matches an uppercase sigma at the end of a partial query", () => {
    expect(scoreAccountCompletion("ΑΣ")("Expenses:Ασφάλεια")).toBe(4);
    expect(scoreAccountCompletion("ΦΟΡΟΣ")("Expenses:Φόρος")).toBe(0);
  });
});

describe("account form completion", () => {
  const groceries = "Expenses:Food:Groceries";
  const checking = "Assets:US:BofA:Checking";
  const bofa = "Assets:US:BofA";
  const life = "Expenses:Health:Life:GroupTermLife";
  const accounts = [
    groceries,
    checking,
    bofa,
    life,
    "Assets:US:Vanguard:VBMPX",
  ];

  it.each([
    ["ex:fo:gr", [groceries]],
    ["exp:food:groc", [groceries]],
    ["exfoodgroc", [groceries]],
    ["us:boa", [checking, bofa]],
    ["efg", [groceries, checking, life]],
    ["food groc", []],
    ["bofa check", []],
  ])("matches in-order account abbreviations for %s", (input, expected) => {
    const score = scoreAccountCompletion(input);
    expect(accounts.filter((account) => score(account) > 0)).toEqual(expected);
  });

  it("ranks contiguous and literal spellings first", () => {
    const groceriesScore = scoreAccountCompletion("groc");
    const scattered = groceriesScore("Expenses:Gro:Rewards:Ocean:Cafe");
    expect(scattered).toBeGreaterThan(0);
    expect(groceriesScore(groceries)).toBeGreaterThan(scattered);

    const cafeScore = scoreAccountCompletion("cafe\u0301");
    expect(cafeScore("Expenses:Café")).toBeGreaterThan(
      cafeScore("Expenses:Cafe"),
    );
  });

  it("folds Arabic-keyboard spelling during abbreviation matching", () => {
    expect(scoreAccountCompletion("كس")("Expenses:کافی:سرویس")).toBeGreaterThan(
      0,
    );
  });
});

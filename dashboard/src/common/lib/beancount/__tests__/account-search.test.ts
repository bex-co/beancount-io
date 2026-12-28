import { describe, expect, it } from "vitest";
import { sortAccountPaths } from "@/common/lib/utils/account-utils";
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
    // The stroke is part of these letters in Unicode (w23-routine/574).
    ["Điện-nước", "dien-nuoc"],
    ["Opłaty", "oplaty"],
    ["Brød", "brod"],
    ["Ħobż", "hobz"],
    ["Ruoŧŧa", "ruotta"],
    ["Hafnarfjörður", "hafnarfjordur"],
    ["đĐðÐłŁøØħĦŧŦǿ", "ddddlloohhtto"],
    ["ßæœþ", "ßæœþ"],
    ["Expenses:كَافِي:۱۲٣", "expenses:کافی:123"],
    ["Расходы:Мой:Ёлка", "расходы:мой:ёлка"],
    ["Expenses:日本", "expenses:日本"],
  ])("folds %s to %s for suggestions", (text, expected) => {
    expect(foldAccountSearch(text)).toBe(expected);
  });

  it("keeps Latin accents when comparing postings with the ledger's filter", () => {
    expect(foldLedgerAccountFilter("Assets:Café")).toBe("Assets:Café");
    expect(foldLedgerAccountFilter("Home:Điện")).toBe("Home:Điện");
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
      expect(scoreAccountCompletion(query)(account)).toBe(4.5);
    },
  );

  it("matches an uppercase sigma at the end of a partial query", () => {
    expect(scoreAccountCompletion("ΑΣ")("Expenses:Ασφάλεια")).toBe(4.5);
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

  it.each([
    ["dien", "Expenses:Dien", "Expenses:Điện"],
    ["điện", "Expenses:Điện", "Expenses:Dien"],
    ["die", "Expenses:Dien", "Expenses:Điện"],
    ["brod", "Expenses:Brod", "Expenses:Brød"],
  ])("ranks %s as spelled first, %s before %s", (query, first, second) => {
    const score = scoreAccountCompletion(query);
    expect(score(first)).toBeGreaterThan(score(second));
    expect(score(second)).toBeGreaterThan(0);
  });

  it.each([
    ["tax", "Expenses:Taxes:City", "Income:US:Federal:PreTax401k"],
    ["ins", "Expenses:Health:Dental:Insurance", "Income:US:ETrade:Gains"],
    ["tax", "Income:PreTax:Post-Tax", "Income:PreTax"],
    ["eparg", "Assets:Épargne", "Assets:MonÉpargne"],
  ])(
    "ranks %s at a segment start ahead of a mid-word match",
    (query, prefix, middle) => {
      const score = scoreAccountCompletion(query);
      expect(score(prefix)).toBeGreaterThan(score(middle));
      expect(score(middle)).toBeGreaterThan(0);
    },
  );

  const cash = "Assets:Cash";
  const bankChecking = "Assets:Bank:Checking";
  const visa = "Liabilities:CreditCard:Visa";
  const opening = "Equity:Opening-Balances";
  const chart = [opening, visa, cash, bankChecking];

  it.each([
    ["a:c", cash],
    ["ac", cash],
    ["lc", visa],
  ])("ranks %s first as %s", (query, expected) => {
    const score = scoreAccountCompletion(query);
    const ranked = [...chart].sort((a, b) => score(b) - score(a));
    expect(ranked[0]).toBe(expected);
  });

  it("prefers the closer initials even when a deeper account sorts earlier in the tree", () => {
    const tree = sortAccountPaths(chart);
    expect(tree[0]).toBe(bankChecking);
    for (const query of ["a:c", "ac"]) {
      const score = scoreAccountCompletion(query);
      expect([...tree].sort((a, b) => score(b) - score(a))[0]).toBe(cash);
    }
  });

  it("rewards characters after a hyphen and adjacent characters in scattered matches", () => {
    const initials = scoreAccountCompletion("ac");
    expect(initials("Assets:Bank-Checking")).toBeGreaterThan(
      initials("Assets:BankChecking"),
    );
    const pair = scoreAccountCompletion("abz");
    expect(pair("Assets:Bz:Something")).toBeGreaterThan(
      pair("Assets:Abacus-Zone"),
    );
  });

  it("folds Arabic-keyboard spelling during abbreviation matching", () => {
    expect(scoreAccountCompletion("كس")("Expenses:کافی:سرویس")).toBeGreaterThan(
      0,
    );
  });
});

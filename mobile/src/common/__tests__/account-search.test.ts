import { filterAccounts, fuzzyMatch } from "../account-search";
import type { AccountUsage } from "../account-frecency";

// The runner only ships toBe/toEqual/toBeCloseTo/toBeTruthy/toBeFalsy/toThrow,
// so score comparisons are asserted as booleans.

describe("fuzzyMatch", () => {
  describe("subsequence semantics (fava parity)", () => {
    test("matches characters in order with gaps allowed", () => {
      expect(fuzzyMatch("exfo", "Expenses:Food") > 0).toBe(true);
      expect(fuzzyMatch("asbnk", "Assets:Bank:Checking") > 0).toBe(true);
    });

    test("scores 0 when a pattern character is missing", () => {
      expect(fuzzyMatch("zzz", "Expenses:Food")).toBe(0);
      expect(fuzzyMatch("food", "Expenses:Fod")).toBe(0);
    });

    test("scores 0 when characters appear out of order", () => {
      expect(fuzzyMatch("dof", "Expenses:Food")).toBe(0);
    });

    test("scores 0 when the pattern is longer than the text", () => {
      expect(fuzzyMatch("Expenses:Food:Extra", "Expenses:Food")).toBe(0);
    });

    test("an empty pattern matches everything neutrally", () => {
      expect(fuzzyMatch("", "Expenses:Food")).toBe(1);
    });
  });

  // w23-routine/392: fava's smartcase let an uppercase letter match only
  // itself, so "VISA" found nothing beside Liabilities:CreditCard:Visa.
  describe("case", () => {
    test("a pattern matches either case, however it is typed", () => {
      expect(fuzzyMatch("food", "Expenses:Food") > 0).toBe(true);
      expect(fuzzyMatch("FOOD", "Expenses:Food") > 0).toBe(true);
      expect(fuzzyMatch("F", "Expenses:food") > 0).toBe(true);
      expect(fuzzyMatch("eXFo", "Expenses:Food") > 0).toBe(true);
    });

    test("case changes no score", () => {
      const visa = "Liabilities:CreditCard:Visa";
      expect(fuzzyMatch("VISA", visa)).toBe(fuzzyMatch("visa", visa));
      expect(fuzzyMatch("CCV", visa)).toBe(fuzzyMatch("ccv", visa));
    });
  });

  describe("ranking", () => {
    test("an exact substring outranks a scattered subsequence", () => {
      const exact = fuzzyMatch("exp", "Expenses:Food");
      const scattered = fuzzyMatch("exp", "Equity:X:Pension");
      expect(scattered > 0).toBe(true);
      expect(exact > scattered).toBe(true);
    });

    test("a match starting a segment outranks one starting mid-word", () => {
      const segmentStart = fuzzyMatch("fo", "Expenses:Food");
      const midWord = fuzzyMatch("fo", "Assets:Bofo");
      expect(midWord > 0).toBe(true);
      expect(segmentStart > midWord).toBe(true);
    });

    test("consecutive characters outrank the same characters scattered", () => {
      const consecutive = fuzzyMatch("ban", "Assets:Bank");
      const scattered = fuzzyMatch("ban", "Assets:Brokerage:Anz");
      expect(scattered > 0).toBe(true);
      expect(consecutive > scattered).toBe(true);
    });

    test("an exact substring outranks a scattered one at every pattern length", () => {
      // Seven characters: earlier decoys consume all but the last pattern
      // character, so the exact site adds almost nothing to the run score
      // while a six-character run elsewhere plus segment bonuses outruns
      // the quadratic exact bonus.
      const exact = fuzzyMatch("abcdefa", "xAxBxCxDxExFxabcdefa");
      const scattered = fuzzyMatch("abcdefa", "E:abcdef:Xa");
      expect(scattered > 0).toBe(true);
      expect(exact > scattered).toBe(true);
    });
  });
});

describe("filterAccounts", () => {
  const accounts = [
    "Assets:Bank:Checking",
    "Assets:Bank:Savings",
    "Expenses:Food",
    "Expenses:Food:Restaurants",
    "Expenses:Fun:Outdoors",
    "Income:Salary",
  ];

  test("ranks the fava-style abbreviation first", () => {
    expect(filterAccounts("exfo", accounts)[0]).toBe("Expenses:Food");
  });

  test("drops accounts that do not match at all", () => {
    const result = filterAccounts("salary", accounts);
    expect(result).toEqual(["Income:Salary"]);
  });

  test("returns an empty list when nothing matches", () => {
    expect(filterAccounts("zzzz", accounts)).toEqual([]);
  });

  test("an empty or whitespace query keeps the input order", () => {
    expect(filterAccounts("", accounts)).toEqual(accounts);
    expect(filterAccounts("   ", accounts)).toEqual(accounts);
  });

  test("breaks ties on the shorter account, then alphabetically", () => {
    const result = filterAccounts("food", accounts);
    expect(result).toEqual(["Expenses:Food", "Expenses:Food:Restaurants"]);
  });

  test("searches across every root type", () => {
    const result = filterAccounts("a", accounts);
    expect(result.length > 1).toBe(true);
  });

  test("ranks the account holding a long query above a near-run without it", () => {
    // Neither names the query exactly (both tier 0), so the fuzzy score
    // decides: the exact hit used to lose to the six-character run plus
    // segment bonuses.
    const result = filterAccounts("abcdefa", [
      "E:abcdef:Xa",
      "xAxBxCxDxExFxabcdefa",
    ]);
    expect(result).toEqual(["xAxBxCxDxExFxabcdefa", "E:abcdef:Xa"]);
  });

  describe("frecency tiebreak", () => {
    const NOW = 1_700_000_000_000;
    const DAY = 24 * 60 * 60 * 1000;
    // Same length, same match shape — nothing but the tiebreak separates them.
    const tied = ["Expenses:Aaa:Outdoors", "Expenses:Bbb:Outdoors"];

    test("scores the pair identically, so only the tiebreak can order it", () => {
      expect(fuzzyMatch("outdoors", tied[0])).toBe(
        fuzzyMatch("outdoors", tied[1]),
      );
    });

    test("orders equally-good matches by usage", () => {
      const usage: AccountUsage = {
        "Expenses:Bbb:Outdoors": { count: 4, lastUsedAt: NOW },
      };
      expect(filterAccounts("outdoors", tied, { usage, now: NOW })[0]).toBe(
        "Expenses:Bbb:Outdoors",
      );
    });

    test("prefers the more recently used at equal counts", () => {
      const usage: AccountUsage = {
        "Expenses:Aaa:Outdoors": { count: 2, lastUsedAt: NOW - 60 * DAY },
        "Expenses:Bbb:Outdoors": { count: 2, lastUsedAt: NOW },
      };
      expect(filterAccounts("outdoors", tied, { usage, now: NOW })[0]).toBe(
        "Expenses:Bbb:Outdoors",
      );
    });

    test("keeps the alphabetical fallback when no usage is supplied", () => {
      expect(filterAccounts("outdoors", [...tied].reverse())).toEqual(tied);
    });

    // w21/642: an exact name scored like a prefix, and usage broke the tie.
    test("puts the account the query names exactly first, whatever the usage", () => {
      const usage: AccountUsage = {
        "Expenses:Rental-Car": { count: 9, lastUsedAt: NOW },
        "Expenses:Food:Groceries": { count: 9, lastUsedAt: NOW },
      };
      const chart = [
        "Expenses:Rental-Car",
        "Expenses:Rent",
        "Expenses:Food:Groceries",
        "Expenses:Food",
      ];
      expect(filterAccounts("rent", chart, { usage, now: NOW })[0]).toBe(
        "Expenses:Rent",
      );
      expect(
        filterAccounts("Expenses:Food", chart, { usage, now: NOW })[0],
      ).toBe("Expenses:Food");
      expect(filterAccounts("food", chart, { usage, now: NOW })[0]).toBe(
        "Expenses:Food",
      );
      // In any case: the whole segment still beats a prefix (w23-routine/392).
      expect(
        filterAccounts("RENT", ["Expenses:RENT-Car", "Expenses:Rent"]),
      ).toEqual(["Expenses:Rent", "Expenses:RENT-Car"]);
    });

    test("keeps the typed i spelling ahead of a more-used match", () => {
      const both = ["Assets:Yapi", "Assets:Yapı"];
      const usage: AccountUsage = {
        "Assets:Yapi": { count: 1, lastUsedAt: NOW },
      };
      const ranking = { usage, now: NOW };
      expect(filterAccounts("yapı", both, ranking)).toEqual([
        "Assets:Yapı",
        "Assets:Yapi",
      ]);
      expect(filterAccounts("assets:yapı", both, ranking)[0]).toBe(
        "Assets:Yapı",
      );
    });

    test("never lets usage outrank a better match", () => {
      const usage: AccountUsage = {
        "Expenses:Fun:Outdoors": { count: 99, lastUsedAt: NOW },
      };
      // `food` matches `Expenses:Food` exactly and `Expenses:Fun:Outdoors`
      // only as a scattered subsequence, so no amount of usage reorders them.
      expect(
        filterAccounts("food", [...accounts, "Expenses:Fun:Outdoors"], {
          usage,
          now: NOW,
        })[0],
      ).toBe("Expenses:Food");
    });
  });
});

// w21/060: "İ" lowercases to two code units, which shifted every later
// character, so "bank" missed Assets:İşBank and the picker offered Create.
describe("account search with a dotted capital I", () => {
  const accounts = ["Assets:İşBank", "Assets:ZiraatBank"];

  it("finds İşBank by a lowercase query after the İ", () => {
    expect(filterAccounts("bank", accounts).includes("Assets:İşBank")).toBe(
      true,
    );
    expect(fuzzyMatch("bank", "Assets:İşBank") > 0).toBe(true);
  });

  it("finds it by iş and by İş", () => {
    expect(filterAccounts("iş", accounts)).toEqual(["Assets:İşBank"]);
    expect(filterAccounts("İş", accounts)).toEqual(["Assets:İşBank"]);
  });
});

// w21/255: an account name has no spaces, so "credit card" as one pattern
// matched nothing, and the Create row then offered a name the form refuses.
describe("filterAccounts with several words", () => {
  const accounts = [
    "Liabilities:CreditCard:Visa",
    "Expenses:Food:Groceries",
    "Expenses:Transport:PublicTransit",
    "Assets:Bank:Checking",
    "Assets:Cash",
  ];

  it("finds the account every word matches, in any order", () => {
    expect(filterAccounts("credit card", accounts)).toEqual([
      "Liabilities:CreditCard:Visa",
    ]);
    expect(filterAccounts("food groc", accounts)).toEqual([
      "Expenses:Food:Groceries",
    ]);
    expect(filterAccounts("public transit", accounts)).toEqual([
      "Expenses:Transport:PublicTransit",
    ]);
    expect(filterAccounts("bank checking", accounts)).toEqual([
      "Assets:Bank:Checking",
    ]);
    expect(filterAccounts("checking bank", accounts)).toEqual([
      "Assets:Bank:Checking",
    ]);
  });

  it("needs every word, and ignores extra spacing", () => {
    expect(filterAccounts("credit zebra", accounts)).toEqual([]);
    expect(filterAccounts("  credit    card  ", accounts)).toEqual([
      "Liabilities:CreditCard:Visa",
    ]);
  });

  it("scores a single word exactly as before", () => {
    expect(filterAccounts("cash", accounts)).toEqual(["Assets:Cash"]);
    expect(filterAccounts("food:groc", accounts)).toEqual([
      "Expenses:Food:Groceries",
    ]);
  });
});

// w21/256: a ledger from a system that writes decomposed Unicode holds "Café"
// as "Cafe" + U+0301; search for the typed "café" found nothing.
describe("filterAccounts with decomposed Unicode", () => {
  const nfd = "Expenses:Café";
  const accounts = [nfd, "Expenses:Food"];

  it("finds a decomposed account by its composed spelling, in either case", () => {
    expect(filterAccounts("café", accounts)).toEqual([nfd]);
    expect(filterAccounts("Café", accounts)).toEqual([nfd]);
    expect(filterAccounts("caf", accounts)).toEqual([nfd]);
  });

  it("returns the ledger's own spelling, not the normalised one", () => {
    expect(filterAccounts("café", accounts)[0]).toBe("Expenses:Café");
  });

  it("finds a composed account by a decomposed query too", () => {
    expect(filterAccounts("café", ["Expenses:Café"])).toEqual([
      "Expenses:Café",
    ]);
  });
});

// w21/836: an account spelled with Arabic letters, searched from a Persian keyboard.
describe("filterAccounts across Arabic-script spellings", () => {
  const accounts = ["Assets:Qa:بانك-ملي", "Expenses:Qa:Coffee"];

  test("finds the Arabic-spelled account from Persian typing", () => {
    expect(filterAccounts("ملی", accounts)).toEqual(["Assets:Qa:بانك-ملي"]);
    expect(filterAccounts("بانک", accounts)).toEqual(["Assets:Qa:بانك-ملي"]);
  });

  test("still finds it as typed", () => {
    expect(filterAccounts("ملي", accounts)).toEqual(["Assets:Qa:بانك-ملي"]);
  });
});

// w21/929: "cafe" found nothing beside Expenses:Café and offered a look-alike.
describe("account search across Latin accents", () => {
  const chart = [
    "Expenses:Café",
    "Assets:Épargne",
    "Assets:İşBank",
    "Income:Pay",
  ];

  it("finds an accented account from its plain spelling", () => {
    expect(filterAccounts("cafe", chart)).toEqual(["Expenses:Café"]);
    expect(filterAccounts("Cafe", chart)).toEqual(["Expenses:Café"]);
    expect(filterAccounts("epargne", chart)).toEqual(["Assets:Épargne"]);
    expect(filterAccounts("isbank", chart)).toEqual(["Assets:İşBank"]);
  });

  it("finds a decomposed spelling, and still finds the accent when typed", () => {
    expect(filterAccounts("café", ["Expenses:Café"])).toEqual([
      "Expenses:Café",
    ]);
    expect(filterAccounts("café", chart)).toEqual(["Expenses:Café"]);
  });

  it("ranks the account the accent names ahead of its look-alike", () => {
    const both = ["Expenses:Cafe", "Expenses:Café"];
    expect(filterAccounts("café", both)[0]).toBe("Expenses:Café");
    expect(filterAccounts("cafe", both)[0]).toBe("Expenses:Cafe");
  });

  it("leaves ASCII scoring as it was", () => {
    expect(fuzzyMatch("exfo", "Expenses:Food") > 0).toBe(true);
    expect(fuzzyMatch("zz", "Expenses:Food")).toBe(0);
  });
});

// w21/972: only Latin letters fold, and only in search.
describe("foldAccents is Latin only", () => {
  it("leaves other scripts as they are", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { foldAccents } = require("../accent-fold");
    expect(foldAccents("Мой")).toBe("Мой");
    expect(foldAccents("Ёлка")).toBe("Ёлка");
    expect(foldAccents("Café")).toBe("Cafe");
    expect(fuzzyMatch("мои", "Expenses:Мой")).toBe(0);
    expect(fuzzyMatch("cafe", "Expenses:Café") > 0).toBe(true);
  });
});

// w23-routine/574: a stroke is part of its letter in Unicode, so "dien nuoc"
// found nothing beside Expenses:Home:Điện-nước and offered a second account.
describe("account search across stroked letters", () => {
  const chart = [
    "Expenses:Home:Tiền-nhà",
    "Expenses:Home:Điện-nước",
    "Expenses:Dom:Opłaty",
    "Expenses:Mat:Brød",
    "Expenses:Ikel:Ħobż",
    "Expenses:Ruota:Ruoŧŧa",
    "Assets:Garðabær",
  ];

  it("finds each account from its plain spelling, and as it is written", () => {
    const queries: [string, string][] = [
      ["dien nuoc", "Expenses:Home:Điện-nước"],
      ["điện nước", "Expenses:Home:Điện-nước"],
      ["DIEN", "Expenses:Home:Điện-nước"],
      ["oplaty", "Expenses:Dom:Opłaty"],
      ["opłaty", "Expenses:Dom:Opłaty"],
      ["brod", "Expenses:Mat:Brød"],
      ["hobz", "Expenses:Ikel:Ħobż"],
      ["ruotta", "Expenses:Ruota:Ruoŧŧa"],
      ["gardab", "Assets:Garðabær"],
    ];
    for (const [query, account] of queries) {
      expect(filterAccounts(query, chart)).toEqual([account]);
    }
  });

  it("ranks the account spelled as typed first", () => {
    const both = ["Expenses:Điện", "Expenses:Dien", "Expenses:Dien-lanh"];
    expect(filterAccounts("dien", both)).toEqual([
      "Expenses:Dien",
      "Expenses:Điện",
      "Expenses:Dien-lanh",
    ]);
    expect(filterAccounts("điện", both)[0]).toBe("Expenses:Điện");
    // More often used, and still behind the exact name.
    const usage = { "Expenses:Điện": { count: 50, lastUsedAt: 1_000 } };
    expect(filterAccounts("dien", both, { usage, now: 1_000 })[0]).toBe(
      "Expenses:Dien",
    );
  });

  it("folds one letter for one, in both cases, and leaves the rest", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { foldAccents } = require("../accent-fold");
    expect(foldAccents("đĐðÐłŁøØħĦŧŦ")).toBe("dDdDlLoOhHtT");
    // A stroke and an accent on one letter.
    expect(foldAccents("ǿǾ")).toBe("oO");
    // Two letters each, and the dotless ı, which foldDottedI folds.
    expect(foldAccents("ßæœþı")).toBe("ßæœþı");
  });
});

// w23-routine/392: bank imports write payees in capitals and brands are cased
// differently from ledger to ledger, and an uppercase letter matched only
// itself, so the picker found nothing and offered to create a look-alike.
describe("account search ignores case", () => {
  const chart = [
    "Assets:Bank:Checking",
    "Assets:Paypal",
    "Expenses:Ebay",
    "Expenses:Food:Groceries",
    "Expenses:Rent",
    "Liabilities:CreditCard:Visa",
  ];

  it("finds an account typed in capitals or another casing", () => {
    expect(filterAccounts("VISA", chart)[0]).toBe(
      "Liabilities:CreditCard:Visa",
    );
    expect(filterAccounts("GROCERIES", chart)).toEqual([
      "Expenses:Food:Groceries",
    ]);
    expect(filterAccounts("PayPal", chart)).toEqual(["Assets:Paypal"]);
    expect(filterAccounts("eBay", chart)).toEqual(["Expenses:Ebay"]);
    expect(filterAccounts("CREDIT CARD", chart)).toEqual([
      "Liabilities:CreditCard:Visa",
    ]);
  });

  it("ranks the same way in any case", () => {
    for (const query of ["visa", "rent", "bank", "e"]) {
      expect(filterAccounts(query.toUpperCase(), chart)).toEqual(
        filterAccounts(query, chart),
      );
    }
  });

  it("puts the account spelled as typed first among those the query names", () => {
    const both = ["Expenses:Rent", "Expenses:RENT"];
    expect(filterAccounts("RENT", both)).toEqual([
      "Expenses:RENT",
      "Expenses:Rent",
    ]);
    expect(filterAccounts("Rent", [...both].reverse())).toEqual([
      "Expenses:Rent",
      "Expenses:RENT",
    ]);
    // The whole name before a last segment, in either case.
    expect(filterAccounts("EXPENSES", ["Income:Expenses", "Expenses"])[0]).toBe(
      "Expenses",
    );
  });

  it("keeps the accent as the tie-break it was (w21/929)", () => {
    const both = ["Expenses:Cafe", "Expenses:Café"];
    expect(filterAccounts("CAFÉ", both)[0]).toBe("Expenses:Café");
    expect(filterAccounts("CAFE", both)[0]).toBe("Expenses:Cafe");
  });

  // w31-routine/279: i, I, ı and İ are one letter to the ledger fold, so
  // "yapi" and "akaryakit" find the dotless spellings here as they do in
  // every other app search (`foldForSearch`).
  it("finds the dotless ı as i, either way round", () => {
    expect(filterAccounts("akaryakit", ["Expenses:Akaryakıt"])).toEqual([
      "Expenses:Akaryakıt",
    ]);
    expect(filterAccounts("yapı", ["Assets:YapiKredi"])).toEqual([
      "Assets:YapiKredi",
    ]);
    expect(fuzzyMatch("yapi", "Assets:YapıKredi") > 0).toBe(true);
    expect(fuzzyMatch("akaryakıt", "Expenses:Akaryakıt") > 0).toBe(true);
  });

  // Full-width Latin and half-width katakana read as their ordinary forms,
  // as the dashboard's account search folds them (`foldAccountSearch` via
  // the ledger's width fold, w21/912) and as every other mobile search does
  // (`foldForSearch`, the Transactions filter): a picker typed on a Japanese
  // full-width input mode found nothing at all.
  it("finds an account typed full-width or half-width katakana", () => {
    expect(
      filterAccounts("Ｅｘｐｅｎｓｅｓ：Ｇｙｍ", [
        "Expenses:Gym",
        "Assets:Bank",
      ]),
    ).toEqual(["Expenses:Gym"]);
    expect(
      filterAccounts("expenses:gym", ["Ｅｘｐｅｎｓｅｓ：Ｇｙｍ"]),
    ).toEqual(["Ｅｘｐｅｎｓｅｓ：Ｇｙｍ"]);
    expect(
      filterAccounts("ｽﾀｰﾊﾞｯｸｽ", ["Expenses:スターバックス", "Expenses:Gym"]),
    ).toEqual(["Expenses:スターバックス"]);
    expect(fuzzyMatch("Ｅｘｐｅｎｓｅｓ：Ｇｙｍ", "Expenses:Gym") > 0).toBe(
      true,
    );
  });

  it("finds a Turkish İ in capitals", () => {
    expect(
      filterAccounts("İŞBANK", ["Assets:İşBank", "Assets:Ziraat"]),
    ).toEqual(["Assets:İşBank"]);
    expect(filterAccounts("BANK", ["Assets:İşBank"])).toEqual([
      "Assets:İşBank",
    ]);
  });

  // toLowerCase makes a word-final Σ a ς, looking through the colon, and
  // Hermes and V8 apply that differently; ς and σ fold together.
  it("finds a Greek name ending in Σ however its sigma lower-cases", () => {
    const greek = ["Assets:Bank:ΠΕΙΡΑΙΩΣ:Checking", "Expenses:Φορος"];
    for (const query of ["ΠΕΙΡΑΙΩΣ", "πειραιως", "πειραιωσ", "ΠΕΙΡΑΙΩΣ:"]) {
      expect(filterAccounts(query, greek)).toEqual([
        "Assets:Bank:ΠΕΙΡΑΙΩΣ:Checking",
      ]);
    }
    expect(filterAccounts("ΦΟΡΟΣ", greek)).toEqual(["Expenses:Φορος"]);
  });
});

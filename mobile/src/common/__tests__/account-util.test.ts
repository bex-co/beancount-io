import {
  accountLine,
  breakableAccount,
  dropRoot,
  leafName,
  splitAccountLeaf,
} from "../account-util";
import { isolateAccountPath } from "../bidi";

describe("splitAccountLeaf", () => {
  test("should split the parent path from the leaf segment", () => {
    expect(splitAccountLeaf("Assets:Bank:Checking")).toEqual({
      parent: "Assets:Bank:",
      leaf: "Checking",
    });
  });

  test("should leave a colon-free account entirely as the leaf", () => {
    expect(splitAccountLeaf("Assets")).toEqual({ parent: "", leaf: "Assets" });
  });

  test("should handle a trailing separator", () => {
    expect(splitAccountLeaf("Assets:")).toEqual({
      parent: "Assets:",
      leaf: "",
    });
  });

  test("should recombine into the original account name", () => {
    const account = "Expenses:Food:Restaurants";
    const { parent, leaf } = splitAccountLeaf(account);
    expect(parent + leaf).toBe(account);
  });
});

describe("leafName", () => {
  test("should return the last segment", () => {
    expect(leafName("Assets:Bank:Checking")).toBe("Checking");
  });

  test("should return the whole account when there is no separator", () => {
    expect(leafName("Assets")).toBe("Assets");
  });

  test("should fall back to the account for a trailing separator", () => {
    expect(leafName("Assets:")).toBe("Assets:");
  });
});

describe("dropRoot", () => {
  test("should drop the root segment", () => {
    expect(dropRoot("Expenses:Food:Groceries")).toBe("Food:Groceries");
  });

  test("should return the whole account when there is no separator", () => {
    expect(dropRoot("Expenses")).toBe("Expenses");
  });
});

// w21/627: at AX2 an account wrapped mid-word ("Assets:Bank:Checkin" / "g").
describe("breakableAccount", () => {
  it("offers a break after each separator and changes nothing else", () => {
    const shown = breakableAccount("Assets:Bank:Checking");
    expect(shown).toBe("Assets:​Bank:​Checking");
    expect(shown.replace(/​/g, "")).toBe("Assets:Bank:Checking");
  });

  it("leaves a single segment alone", () => {
    expect(breakableAccount("Assets")).toBe("Assets");
    expect(breakableAccount("")).toBe("");
  });
});

// w23-routine/575: iOS breaks a line between any two Han, kana or Hangul
// characters, so a name broke inside ("Expenses:Food:카" / "페") and the break
// after the colon was never needed. "_" is a break, "|" a word joiner.
describe("breakableAccount on Korean, Japanese and Chinese names", () => {
  const drawn = (account: string) =>
    breakableAccount(account)
      .replace(/\u200b/g, "_")
      .replace(/\u2060/g, "|");

  it("holds a component together, so the line breaks after the colon", () => {
    expect(drawn("Expenses:Food:카페")).toBe("Expenses:_Food:_카|페");
    expect(drawn("Expenses:Food:食費")).toBe("Expenses:_Food:_食|費");
    expect(drawn("Expenses:Food:餐饮")).toBe("Expenses:_Food:_餐|饮");
    expect(drawn("Liabilities:Card:楽天カード")).toBe(
      "Liabilities:_Card:_楽|天|カ|ー|ド",
    );
    expect(drawn("Assets:Bank:佐々木・本店")).toBe(
      "Assets:_Bank:_佐|々|木|・|本|店",
    );
  });

  it("joins a letter or digit beside such a character", () => {
    expect(drawn("Assets:Bank:招商银行CMB")).toBe(
      "Assets:_Bank:_招|商|银|行|CMB",
    );
    expect(drawn("Assets:Bank:카카오뱅크2")).toBe(
      "Assets:_Bank:_카|카|오|뱅|크|2",
    );
    expect(drawn("Assets:Point:Tポイント")).toBe(
      "Assets:_Point:_T|ポ|イ|ン|ト",
    );
    expect(drawn("Expenses:Host:サーバー2")).toBe(
      "Expenses:_Host:_サ|ー|バ|ー|2",
    );
    // Full-width letters are such characters themselves.
    expect(drawn("Assets:Bank:ＡＢＣ")).toBe("Assets:_Bank:_Ａ|Ｂ|Ｃ");
  });

  it("leaves the break after a dash or a space, as in a Latin name", () => {
    expect(drawn("Expenses:Food:점심-회사근처")).toBe(
      "Expenses:_Food:_점|심-회|사|근|처",
    );
    expect(drawn("Assets:Bank:银行-2")).toBe("Assets:_Bank:_银|行-2");
    // U+301C and U+3000, which the ledger takes in a name.
    expect(drawn("Expenses:Trip:東京〜大阪")).toBe(
      "Expenses:_Trip:_東|京〜大|阪",
    );
    expect(drawn("Assets:Bank:本店\u3000口座")).toBe(
      "Assets:_Bank:_本|店\u3000口|座",
    );
  });

  it("joins the signs written inside a name", () => {
    expect(drawn("Assets:Owed:㈱山田（東京）")).toBe(
      "Assets:_Owed:_㈱|山|田|（|東|京|）",
    );
  });

  it("puts a joiner between whole visible characters only", () => {
    const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
    for (const name of [
      "신한카드".normalize("NFD"),
      "ガス代".normalize("NFD"),
      "プールボ".normalize("NFD"),
      "か\u309aき\u309aセ\u309aト",
      "ｶﾞｽ代",
      "ﾌﾟｰﾙ",
      "𠮷野家",
      "葛\u{e0100}城市",
      "食堂E\u0301",
    ]) {
      const shown = breakableAccount(`Expenses:Food:${name}`);
      expect(shown.split("\u200b")[2]!.split("\u2060")).toEqual(
        Array.from(segmenter.segment(name), ({ segment }) => segment),
      );
    }
  });

  it("adds no joiner to a name in another script", () => {
    for (const account of [
      "Expenses:Food:Eating-Out",
      "Assets:US:401k-2",
      "Expenses:Café:Été",
      "Expenses:Food:" + "Cà-phê".normalize("NFD"),
      "Assets:Банк:Счёт",
      "Assets:בנק:חשבון",
      "Expenses:Food:กาแฟเย็น",
      "Expenses:Food:हिंदी",
      // `scx=Han` holds this middle dot in Node, though not yet in Hermes.
      "Despeses:Col·legi",
    ]) {
      expect(breakableAccount(account)).toBe(
        account.split(":").join(":\u200b"),
      );
    }
  });

  // The narrowest row has room for nine Han characters on a line. Starting a
  // longer word on a line of its own only took that line from it: at AX2 a
  // twelve-character name under "Expenses:Household:" had fitted a budget's
  // three title lines and lost its first characters.
  it("leaves a word wider than the narrowest line to break inside", () => {
    const syllables = "주말에가족과함께먹는아주긴이름의외식비항목입니다요";
    const joiners = (name: string) =>
      breakableAccount(`Expenses:Food:${name}`).split("\u2060").length - 1;
    expect(joiners(syllables)).toBe(0);
    expect(joiners(syllables.slice(0, 10))).toBe(0);
    expect(joiners(syllables.slice(0, 9))).toBe(8);
    // Counted in visible characters: a decomposed syllable is two or three.
    expect(joiners(syllables.slice(0, 9).normalize("NFD"))).toBe(8);
    // A letter takes half the room of a syllable, and its word stays whole:
    // held to the name, "Platinum" would break instead.
    expect(joiners("招商银行CMB")).toBe(4);
    expect(joiners("招商银行信用卡Platinum")).toBe(0);
  });

  it("measures each word by itself, not the account or the component", () => {
    const long = "주말에가족과함께먹는아주긴이름";
    expect(drawn(`Expenses:Food:외식:${long}`)).toBe(
      `Expenses:_Food:_외|식:_${long}`,
    );
    expect(drawn("Expenses:Trip:제주도여행-렌터카비용-보험")).toBe(
      "Expenses:_Trip:_제|주|도|여|행-렌|터|카|비|용-보|험",
    );
  });
});

// w21/1013: at the largest text size the Accounts tab's stacked row and the
// account detail header drew an account as one unbroken token and split it
// mid-word ("Bank:Mercury:Checkin" / "g").
describe("breakableAccount on the stacked Accounts row and the detail header", () => {
  const read = (...parts: string[]) =>
    require("fs")
      .readFileSync(
        require("path").join(__dirname, "..", "..", ...parts),
        "utf8",
      )
      .replace(/\s+/g, "");

  it("breaks a long name only after a separator", () => {
    expect(breakableAccount("Assets:Bank:Mercury:Checking")).toBe(
      "Assets:\u200bBank:\u200bMercury:\u200bChecking",
    );
    expect(breakableAccount("Checking")).toBe("Checking");
  });

  it("is what the stacked Accounts row draws, not the wide row", () => {
    const table = read("components", "account-table", "account-table.tsx");
    expect(
      table.includes("<AccountTextkey={`stacked-name-${fontScale}`}"),
    ).toBe(true);
    expect(table.includes("account={label}/>")).toBe(true);
    // The wide row keeps its middle ellipsis on the unbroken label.
    expect(table.includes('ellipsizeMode="middle"')).toBe(true);
  });

  it("is what the account detail header draws, bidi-isolated after the breaks", () => {
    const detail = read(
      "screens",
      "account-detail-screen",
      "account-detail-screen.tsx",
    );
    expect(
      detail.includes("account={account}format={isolateAccountPath}/>"),
    ).toBe(true);
    // The order `AccountText` keeps: the breaks first, then the isolates.
    expect(accountLine("Assets:Bank", (path) => `[${path}]`).shown).toBe(
      "[Assets:​Bank]",
    );
  });
});

// w23-routine/414: five drawings of the breaks had no label of their own, so
// VoiceOver, a braille display and Voice Control got "Expenses:<U+200B>Food".
describe("accountLine", () => {
  it("draws the breaks and speaks the account as written", () => {
    expect(accountLine("Expenses:Food:Groceries")).toEqual({
      shown: "Expenses:​Food:​Groceries",
      spoken: "Expenses:Food:Groceries",
    });
  });

  it("places both in the same line", () => {
    const line = accountLine(
      "Expenses:Entertainment",
      (path) => `Will be created as ${path}`,
    );
    expect(line.shown).toBe("Will be created as Expenses:​Entertainment");
    expect(line.spoken).toBe("Will be created as Expenses:Entertainment");
  });

  it("speaks a Korean, Japanese or Chinese account without the joiners", () => {
    for (const account of [
      "Expenses:Food:카페",
      "Expenses:Home:" + "ガス代".normalize("NFD"),
      "Assets:Bank:招商银行CMB",
    ]) {
      const { shown, spoken } = accountLine(account);
      expect(spoken).toBe(account);
      expect(shown.includes("\u2060")).toBe(true);
      expect(shown.replace(/[\u200b\u2060]/g, "")).toBe(account);
      expect(accountLine(account, undefined, false).shown).toBe(account);
    }
  });

  it("keeps the joiners inside a right-to-left account's isolates", () => {
    const { shown, spoken } = accountLine(
      "Assets:בנק:카페",
      isolateAccountPath,
    );
    expect(spoken).toBe(
      "\u2066\u2068Assets\u2069:\u2068בנק\u2069:\u2068카페\u2069\u2069",
    );
    expect(shown).toBe(
      "\u2066\u2068Assets\u2069:\u2068\u200bבנק\u2069:\u2068\u200b카\u2060페\u2069\u2069",
    );
  });

  it("draws the account unbroken when asked", () => {
    expect(accountLine("Assets:Cash", undefined, false)).toEqual({
      shown: "Assets:Cash",
      spoken: "Assets:Cash",
    });
  });
});

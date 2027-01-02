import { foldWidth } from "../common/width-fold";
import {
  exactPayeeFilter,
  filterExactPayee,
} from "../screens/merchant-detail-screen/selectors/filter-exact-payee";

describe("filterExactPayee", () => {
  const entries = [
    { payee: "Uber", id: 1 },
    { payee: "Uber Eats", id: 2 },
    { payee: "uber", id: 3 },
    { payee: " Uber ", id: 4 },
    { payee: null, id: 5 },
    { payee: "", id: 6 },
  ];

  it("keeps only exact payee matches after trim", () => {
    expect(filterExactPayee(entries, "Uber").map((e) => e.id)).toEqual([1, 4]);
  });

  it("does not match a substring payee like Uber Eats", () => {
    expect(filterExactPayee(entries, "Uber").map((e) => e.payee)).toEqual([
      "Uber",
      " Uber ",
    ]);
  });

  it("matches punctuated payees literally, without normalizing periods", () => {
    const punctuated = [
      { payee: "Ethereum 2.0", id: 1 },
      { payee: "Ethereum 2 0", id: 2 },
      { payee: "Lowe's", id: 3 },
      { payee: "Lowes", id: 4 },
      { payee: "MiniMax Group Inc.", id: 5 },
      { payee: "MiniMax Group Inc", id: 6 },
    ];
    expect(
      filterExactPayee(punctuated, "Ethereum 2.0").map((e) => e.id),
    ).toEqual([1]);
    expect(filterExactPayee(punctuated, "Lowe's").map((e) => e.id)).toEqual([
      3,
    ]);
    expect(
      filterExactPayee(punctuated, "MiniMax Group Inc.").map((e) => e.id),
    ).toEqual([5]);
  });

  it("is case-sensitive and rejects empty targets", () => {
    expect(filterExactPayee(entries, "uber").map((e) => e.id)).toEqual([3]);
    expect(filterExactPayee(entries, "   ")).toEqual([]);
    expect(filterExactPayee(entries, "")).toEqual([]);
  });
});

// w21/181: free-text filtering paged through longer names ("Ace" among "Ace
// Deli") and stopped at 500, so the merchant's own rows vanished.
describe("exactPayeeFilter", () => {
  it("anchors every spelling, escaped, and pads for trailing spaces", () => {
    expect(exactPayeeFilter(["QA Ace"])).toBe('payee:"^\\s*(?:QA Ace)\\s*$"');
    expect(exactPayeeFilter(["Lowe's", "Ethereum 2.0", 'A "B"'])).toBe(
      'payee:"^\\s*(?:Lowe\'s|Ethereum 2\\.0|A \\x22B\\x22)\\s*$"',
    );
  });

  // w23-routine/590: the server reads a full-width sign as its ordinary form,
  // so the brackets of "星巴克（国贸三期店）" became a group and the page of
  // that merchant was empty.
  it("escapes a full-width sign as it does the ordinary one", () => {
    expect(exactPayeeFilter(["星巴克（国贸三期店）", "Ａ．Ｂ"])).toBe(
      'payee:"^\\s*(?:星巴克\\（国贸三期店\\）|Ａ\\．Ｂ)\\s*$"',
    );
    for (const sign of "．＊＋？＾＄｛｝（）｜［］＼") {
      const ordinary = foldWidth(sign);
      for (const payee of [`店${sign}甲`, `店${ordinary}甲`]) {
        const [, pattern] = /^payee:"(.*)"$/u.exec(exactPayeeFilter([payee])!)!;
        // As the server does: the pattern and the text both lose their width.
        const matches = new RegExp(foldWidth(pattern), "iu");
        expect(matches.test(foldWidth(payee))).toBe(true);
        expect(matches.test("店甲")).toBe(false);
      }
    }
  });

  // w21/361: the ledger service refuses a filter pattern over 256 characters,
  // which failed the whole journal for a merchant with long merged spellings.
  it("merges spellings that differ only in case or trailing space", () => {
    expect(exactPayeeFilter(["QA Ace", "qa ace", "QA Ace ", "Qa ACE"])).toBe(
      'payee:"^\\s*(?:QA Ace)\\s*$"',
    );
  });

  it("stays under the server's pattern limit, falling back to the primary spelling as text", () => {
    const long = "ACME INTERNATIONAL PAYMENT PROCESSING SERVICES 0123456789";
    const spellings = [
      long,
      long.toLowerCase(),
      `${long} `,
      `${long} EU`,
      `${long} UK`,
      `${long} DE`,
      `${long} FR`,
      `${long} IT`,
    ];
    const filter = exactPayeeFilter(spellings)!;
    // Six distinct spellings of 57-60 characters do not fit in 256, so the
    // primary one is matched as text instead.
    expect(filter).toBe(`"${long.replace(/ /g, "\\s+")}"`);
    // Case variants alone collapse to one alternative, which fits.
    expect(
      exactPayeeFilter([long, long.toLowerCase(), `${long} `])!.startsWith(
        'payee:"^',
      ),
    ).toBe(true);
  });

  // The server's 256 limit counts characters (code points), as its refusal
  // names them (`pattern-complexity.ts`), so a spelling of astral characters
  // whose pattern fits in characters is sent exactly, not fallen back to a
  // substring search over payee and narration for the primary spelling only.
  it("counts the server's pattern limit in characters, not UTF-16 units", () => {
    const astral = "𠀀".repeat(130);
    expect(exactPayeeFilter([astral])).toBe(`payee:"^\\s*(?:${astral})\\s*$"`);
    // One character over the limit still falls back to the primary spelling.
    const over = exactPayeeFilter(["𠀀".repeat(245)])!;
    expect(over.startsWith("payee:")).toBe(false);
  });

  it("is nothing for no payee", () => {
    expect(exactPayeeFilter([" "])).toBe(undefined);
  });

  it("is what merchant detail pages with", () => {
    const screen = require("fs").readFileSync(
      require("path").join(
        __dirname,
        "..",
        "screens",
        "merchant-detail-screen",
        "merchant-detail-screen.tsx",
      ),
      "utf8",
    );
    expect(screen.includes("exactPayeeFilter(spellings), [spellings]")).toBe(
      true,
    );
  });
});

import { NOT_POSTING, transactionPostings } from "../block-index";
import { splitIntoBlocks } from "../source-slice";

/**
 * w31-routine/302: stock's lexer reads `#` with a tag character after it as a tag,
 * and a lone `#` as the HASH flag, so `  # Assets:Cash  -10.00 USD` is a
 * posting. The stock-parity rewrites read a transaction's postings through
 * `transactionPostings`; a `#` posting they skip is one they compute without.
 */
const accounts = (...lines: string[]) => {
  const [block] = splitIntoBlocks(
    ['2026-02-01 * "t"', ...lines, ""].join("\n"),
  );
  return transactionPostings(
    block!,
    (line) => /^\s+(?:[*!&#?%]\s*)?(\S+:\S*)/u.exec(line)?.[1],
  );
};

describe("transactionPostings (w31-routine/302)", () => {
  it("reads a posting flagged `#`, at its line", () => {
    expect(
      accounts(
        "  # Expenses:Food  10.004 USD",
        "  Expenses:Rent  3.3333 USD",
        "  #\tAssets:Cash",
      ),
    ).toEqual([
      { line: 2, read: "Expenses:Food" },
      { line: 3, read: "Expenses:Rent" },
      { line: 4, read: "Assets:Cash" },
    ]);
  });

  it("skips a tags and links line, a link alone, metadata and a comment", () => {
    expect(
      accounts(
        "  #trip ^inv-1",
        "  ^inv-2",
        '  note: "x"',
        "  ; a comment",
        "  Expenses:Food  10.00 USD",
        "  Assets:Cash",
      ),
    ).toEqual([
      { line: 6, read: "Expenses:Food" },
      { line: 7, read: "Assets:Cash" },
    ]);
  });

  it("skips `#Assets:Cash`, which stock reads as the tag `#Assets` and refuses (w31-routine/256)", () => {
    expect(
      accounts("  Expenses:Food  10.00 USD", "  #Assets:Cash  -10.00 USD"),
    ).toEqual([{ line: 2, read: "Expenses:Food" }]);
  });
});

describe("NOT_POSTING (w31-routine/302)", () => {
  it.each([
    ["  #trip", true],
    ["  ^inv-1", true],
    ["  #2026.q1/a_b-c", true],
    ["  #Assets:Cash", true],
    ['  key: "v"', true],
    ["  ; # Assets:Cash", true],
    ["  # Assets:Cash  -10.00 USD", false],
    ["  #\tAssets:Cash", false],
    ["  #Éxpenses:Food  1 USD", false],
    ["  ! Assets:Cash", false],
    ["  Assets:Cash", false],
  ])("%j is no posting: %s", (line, expected) => {
    expect(NOT_POSTING.test(line)).toBe(expected);
  });
});

import {
  closeLocations,
  datedCloseLocations,
  everyCloseLocation,
  everyOpenLocation,
  headerNarration,
  NOT_POSTING,
  openLocations,
  transactionPostings,
} from "../block-index";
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

// w31-routine/574: date-glued headers must parse postings and locate open/close
// directives identically to spaced headers.
describe("date-glued directives in block-index (w31-routine/574)", () => {
  it.each([
    '2026-02-01*"Glued"',
    '2026-02-01txn "Glued txn"',
    '2026/02/01!"Slash"',
    '2026-2-1#"Unpadded hash"',
  ])("transactionPostings parses postings of %s", (header) => {
    const [block] = splitIntoBlocks(
      [
        header,
        "  Expenses:Food  10.00 USD",
        "  Assets:Cash  -10.00 USD",
        "",
      ].join("\n"),
    );
    expect(
      transactionPostings(
        block!,
        (line) => /^\s+(?:[*!&#?%]\s*)?(\S+:\S*)/u.exec(line)?.[1],
      ),
    ).toEqual([
      { line: 2, read: "Expenses:Food" },
      { line: 3, read: "Assets:Cash" },
    ]);
  });

  it("locates date-glued open and close directives without matching invalid headers", () => {
    const files = {
      "main.bean": [
        "2026-01-01open Assets:Cash",
        "2026/01/02open Expenses:Food;inline comment",
        "2026-1-3open Assets:Bank USD",
        "2026-01-04openx Assets:Ignored",
        "2026-01-05open ; comment only",
        "2026-02-01close Assets:Cash",
        "2026/2/2close Expenses:Food;closed",
        "2026-02-03closex Assets:Cash",
        "2026-02-04close ; comment only",
        "",
      ].join("\n"),
    };
    expect(openLocations(files, "main.bean")).toEqual(
      new Map([
        ["Assets:Cash", { file: "main.bean", line: 1 }],
        ["Expenses:Food", { file: "main.bean", line: 2 }],
        ["Assets:Bank", { file: "main.bean", line: 3 }],
      ]),
    );
    expect(everyOpenLocation(files, "main.bean")).toEqual(
      new Map([
        ["Assets:Cash", [{ file: "main.bean", line: 1 }]],
        ["Expenses:Food", [{ file: "main.bean", line: 2 }]],
        ["Assets:Bank", [{ file: "main.bean", line: 3 }]],
      ]),
    );
    expect(closeLocations(files, "main.bean")).toEqual(
      new Map([
        ["Assets:Cash", { file: "main.bean", line: 6 }],
        ["Expenses:Food", { file: "main.bean", line: 7 }],
      ]),
    );
    expect(everyCloseLocation(files, "main.bean")).toEqual(
      new Map([
        ["Assets:Cash", [{ file: "main.bean", line: 6 }]],
        ["Expenses:Food", [{ file: "main.bean", line: 7 }]],
      ]),
    );
    expect(datedCloseLocations(files, "main.bean")).toEqual(
      new Map([
        ["Assets:Cash", [{ file: "main.bean", line: 6, date: "2026-02-01" }]],
        ["Expenses:Food", [{ file: "main.bean", line: 7, date: "2026-02-02" }]],
      ]),
    );
  });
});

// w31-routine/582: headerNarration must decode escapes, strip trailing `;`
// comments outside strings, and read multiline narrations and payees.
describe("headerNarration (w31-routine/582)", () => {
  const blockOf = (text: string) => {
    const [block] = splitIntoBlocks(`${text}\n`);
    if (!block) throw new Error(`no block for ${JSON.stringify(text)}`);
    return block;
  };

  it.each([
    ['2026-01-05 ? "Sell"', "Sell"],
    ['2026-01-05 * "Payee" "Sell"', "Sell"],
    ['2026-01-05 * "Sell" ; retry "v2"', "Sell"],
    ['2026-01-05 * "Sell ; inner" ; retry "v2"', "Sell ; inner"],
    ['2026-01-05 * ; retry "v2"', ""],
    ["2026-01-05 *", ""],
    ['2026-01-05 * "Payee" ""', ""],
    ['2026-01-05 * "Say \\"hi\\"\\nline2\\t\\\\end"', 'Say "hi"\nline2\t\\end'],
    ['2026-01-05 * "line1\nline2" ; "v2"', "line1\nline2"],
    ['2026-01-05 * "line1\r\nline2" ; "v2"', "line1\r\nline2"],
    ['2026-01-05 * "Payee\np2" "line1\nline2" ; "v2"', "line1\nline2"],
  ])("reads narration of %j as %j", (header, expected) => {
    const text = `${header}\n  Expenses:Food  5 USD\n  Assets:Cash  -5 USD`;
    expect(headerNarration(blockOf(text))).toBe(expected);
  });
});

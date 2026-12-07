import {
  filesWithPostingCommentsIndented,
  withPostingCommentsIndented,
} from "../posting-comments";

/**
 * w31-routine/348: Beancount 3.2.3 gives each key written after a posting to that
 * posting, whatever its indent, and skips an indented comment there.
 * rustledger 0.24.0 reads a comment no deeper than the posting, or a key less
 * deep, as the end of the posting's metadata and gives the keys after it to
 * the transaction. Each source below is written so the engine reads it as
 * stock reads the source; stock reads both texts alike, which the live check
 * (`scripts/posting-comments.ts`) and a fuzz against stock confirm.
 */
const HEADER = '2026-01-02 * "Lunch"\n';

describe("withPostingCommentsIndented", () => {
  it.each([
    // A comment at the posting's indent, or less deep, moves one column past
    // it, its `;` over the comment's first characters: the line's length stays.
    [
      '  Expenses:Food  10 USD\n  ; receipt below\n    receipt: "r-1"\n',
      '  Expenses:Food  10 USD\n   ;receipt below\n    receipt: "r-1"\n',
    ],
    [
      "    Expenses:Food  10 USD\n  ; receipt below\n      receipt: 1\n",
      "    Expenses:Food  10 USD\n     ;ceipt below\n      receipt: 1\n",
    ],
    [
      "  Expenses:Food  10 USD\n ; c\n    receipt: 1\n",
      "  Expenses:Food  10 USD\n   ;\n    receipt: 1\n",
    ],
    // A tab counts as one column, as the engine counts it.
    [
      "\tExpenses:Food  10 USD\n\t; c d\n\t\treceipt: 1\n",
      "\tExpenses:Food  10 USD\n  ;c d\n\t\treceipt: 1\n",
    ],
    [
      "    Expenses:Food  10 USD\n\t; receipt\n      receipt: 1\n",
      "    Expenses:Food  10 USD\n     ;eipt\n      receipt: 1\n",
    ],
    // A flagged posting's indent is its line's.
    [
      "  ! Expenses:Food  10 USD\n  ; c d\n    receipt: 1\n",
      "  ! Expenses:Food  10 USD\n   ;c d\n    receipt: 1\n",
    ],
    // A comment too short to move grows; it holds no token.
    [
      "  Expenses:Food  10 USD\n  ;\n    receipt: 1\n",
      "  Expenses:Food  10 USD\n   ;\n    receipt: 1\n",
    ],
    // Every comment up to the key, and after the posting's own keys.
    [
      "  Expenses:Food  10 USD\n    ab: 1\n  ; c d\n  ; e f\n    receipt: 1\n",
      "  Expenses:Food  10 USD\n    ab: 1\n   ;c d\n   ;e f\n    receipt: 1\n",
    ],
    // Measured against the posting it follows, not the first one.
    [
      "  Assets:Cash\n    Expenses:Food  10 USD\n   ; c d\n      receipt: 1\n",
      "  Assets:Cash\n    Expenses:Food  10 USD\n     ; d\n      receipt: 1\n",
    ],
    // A key less deep than the posting is written as deep.
    [
      "    Expenses:Food  10 USD\n  receipt: 1\n    Assets:Cash\n",
      "    Expenses:Food  10 USD\n    receipt: 1\n    Assets:Cash\n",
    ],
    [
      "    Expenses:Food  10 USD\n\t\treceipt: 1\n      ab: 2\n",
      "    Expenses:Food  10 USD\n    receipt: 1\n      ab: 2\n",
    ],
    // A CRLF ending stays.
    [
      "  Expenses:Food  10 USD\r\n  ; c d\r\n    receipt: 1\r\n",
      "  Expenses:Food  10 USD\r\n   ;c d\r\n    receipt: 1\r\n",
    ],
    [
      "  Expenses:Food  10 USD\r\n  ;\r\n    receipt: 1\r\n",
      "  Expenses:Food  10 USD\r\n   ;\r\n    receipt: 1\r\n",
    ],
  ])("writes %j as %j", (body, read) => {
    expect(withPostingCommentsIndented(HEADER + body)).toBe(HEADER + read);
  });

  it.each([
    // Deeper than the posting: the engine keeps the key on it.
    "  Expenses:Food  10 USD\n   ; c\n    receipt: 1\n",
    "  Expenses:Food  10 USD\n    ; c\n  receipt: 1\n",
    // A key at the posting's indent stays with it.
    "    Expenses:Food  10 USD\n    receipt: 1\n",
    // Before the first posting, a key is the transaction's for both.
    "  ; c\n  memo: 1\n    Expenses:Food  10 USD\n",
    "    ; c\n  memo: 1\n  Expenses:Food  10 USD\n",
    // A column-0 comment, a blank or whitespace-only line ends the entry.
    "  Expenses:Food  10 USD\n; c\n  ; d\n    receipt: 1\n",
    "  Expenses:Food  10 USD\n\n  ; d\n    receipt: 1\n",
    "  Expenses:Food  10 USD\n  \r\n  ; d\n    receipt: 1\n",
    // A comment after the posting on its own line.
    "  Expenses:Food  10 USD ; c\n    receipt: 1\n",
    // A tags line after a posting is stock's error, left as written.
    "    Expenses:Food  10 USD\n  #tag\n      receipt: 1\n",
    // A line inside a string is its text.
    '  Expenses:Food  10 USD\n    note: "a\n  ; b\nc"\n    receipt: 1\n',
  ])("leaves %j as it is", (body) => {
    const source = HEADER + body;
    expect(withPostingCommentsIndented(source)).toBe(source);
  });

  it("reads past a stray quote, which opens no string", () => {
    const source =
      '2026-01-02 * "Dell 27" Monitor"\n  Expenses:Food  10 USD\n\n' +
      HEADER +
      "  Expenses:Food  10 USD\n  ; c d\n    receipt: 1\n";
    expect(withPostingCommentsIndented(source)).toBe(
      source.replace("  ; c d\n", "   ;c d\n"),
    );
  });

  it("moves no line", () => {
    const source =
      HEADER +
      "  Expenses:Food  10 USD\n  ;\n\t\treceipt: 1\n  Assets:Cash\n  ; e\n";
    const read = withPostingCommentsIndented(source);
    expect(read).not.toBe(source);
    expect(read.split("\n")).toHaveLength(source.split("\n").length);
  });
});

describe("filesWithPostingCommentsIndented", () => {
  it("rewrites each file that holds one, and returns the same map again", () => {
    const files = {
      "main.bean": 'include "a.bean"\n',
      "a.bean": `${HEADER}  Expenses:Food  10 USD\n  ; c d\n    receipt: 1\n`,
    };
    const read = filesWithPostingCommentsIndented(files);
    expect(read).toEqual({
      "main.bean": files["main.bean"],
      "a.bean": `${HEADER}  Expenses:Food  10 USD\n   ;c d\n    receipt: 1\n`,
    });
    expect(filesWithPostingCommentsIndented(files)).toBe(read);
    expect(filesWithPostingCommentsIndented(read)).toBe(read);
  });

  it("returns a map that holds none as it is", () => {
    const files = { "main.bean": `${HEADER}  Expenses:Food  10 USD\n` };
    expect(filesWithPostingCommentsIndented(files)).toBe(files);
  });
});

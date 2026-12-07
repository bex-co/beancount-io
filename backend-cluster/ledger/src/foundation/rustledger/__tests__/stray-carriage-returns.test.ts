import type { BeancountError } from "@rustledger/wasm";
import { locateBookErrors } from "../book-errors";
import { scanDirectives } from "../plugins/collect-plugins";
import { neutralizeIncludedOptionsAndPlugins } from "../plugins/strip";
import { splitIntoBlocks } from "../source-slice";
import {
  filesWithStrayCarriageReturnsAsSpaces,
  withStrayCarriageReturnsAsSpaces,
} from "../stray-carriage-returns";

/**
 * w31-routine/347: Beancount 3.2.3's lexer reads a `\r` that ends no CRLF pair as
 * whitespace, and counts lines only at `\n`. Each source below is written as
 * stock reads it; stock 3.2.3 reads both texts alike (entries, errors and
 * lines), which a fuzz of every offset of two ledgers confirmed.
 */
describe("withStrayCarriageReturnsAsSpaces", () => {
  it.each([
    // Between tokens and at a line's end.
    [
      "2026-01-06 price EUR 1.10 USD\r\r\n",
      "2026-01-06 price EUR 1.10 USD \r\n",
    ],
    ["2026-01-06\rprice\rEUR 1.10 USD\n", "2026-01-06 price EUR 1.10 USD\n"],
    ["  Expenses:Food\r 5.00 USD\n", "  Expenses:Food  5.00 USD\n"],
    ["2026-01-06 price EUR 1.10 USD\r \n", "2026-01-06 price EUR 1.10 USD  \n"],
    [
      "2026-01-06 price EUR 1.10 USD\r; c\n",
      "2026-01-06 price EUR 1.10 USD ; c\n",
    ],
    ["2026-01-06 price EUR 1.10 USD\n\r", "2026-01-06 price EUR 1.10 USD\n "],
    // A comment and a line Beancount skips run over it.
    ["; a\rcomment\r\r\n", "; a comment \r\n"],
    ["* heading\r\r\n", "* heading \r\n"],
    // A whitespace-only line is blank either way.
    ["\r\r\n", " \r\n"],
    [" \r \t\r\n", "   \t\r\n"],
    // Whitespace that holds one is no indent: the line reads at column 0.
    ["  \r; note\n", ";    note\n"],
    ["\r2026-01-05 open Assets:Cash\n", "2026-01-05  open Assets:Cash\n"],
    ["\r  Assets:Cash  5 USD\n", "Assets:Cash     5 USD\n"],
    ["\r\r\rUSD\r\r\n", "USD    \r\n"],
    // A stray quote opens no string: the `\r` after it is still a space.
    [
      '2026-08-30 * "Dell 27" Monitor"\r\r\n',
      '2026-08-30 * "Dell 27" Monitor" \r\n',
    ],
  ])("writes %j as %j", (source, read) => {
    expect(withStrayCarriageReturnsAsSpaces(source)).toBe(read);
  });

  it.each([
    // A string keeps it as text, over a line break too.
    '2026-01-05 * "Ca\rfe" "Coffee"\n',
    '2026-01-05 * "Cafe\r\r\nCorner" "Coffee"\r\n',
    '2026-01-05 * "Ca\\\rfe"\n',
    // A capital alone before it is stock's invalid token (`X\r`).
    "2026-01-06 price V\r2 USD\n",
    "  Assets:Cash  5 V\r\r\n",
    // Indent whitespace before a line that reads otherwise at column 0.
    "\r* heading\n",
    "\r#tag\n",
    '\r"text"\n',
    "\rV\r\n",
    // None, or only CRLF pairs.
    "2026-01-06 price EUR 1.10 USD\n",
    "2026-01-06 price EUR 1.10 USD\r\n",
  ])("leaves %j as written", (source) => {
    expect(withStrayCarriageReturnsAsSpaces(source)).toBe(source);
  });

  it("keeps every offset and line", () => {
    const source =
      '\r; a\r\n  \r; b\n2026-01-05 * "x\ry"\r\r\n\r  Assets:Cash\r\r';
    const read = withStrayCarriageReturnsAsSpaces(source);
    expect(read).toHaveLength(source.length);
    expect(read.split("\n")).toHaveLength(source.split("\n").length);
  });
});

describe("filesWithStrayCarriageReturnsAsSpaces", () => {
  it("returns the same map for files with none, and one spaced map per map", () => {
    const clean = { "main.bean": "2026-01-01 open Assets:Cash\r\n" };
    expect(filesWithStrayCarriageReturnsAsSpaces(clean)).toBe(clean);
    const files = {
      "main.bean": "2026-01-01 open Assets:Cash\r\r\n",
      "b.bean": "2026-01-01 open Assets:Bank\n",
    };
    const spaced = filesWithStrayCarriageReturnsAsSpaces(files);
    expect({ ...spaced }).toEqual({
      "main.bean": "2026-01-01 open Assets:Cash \r\n",
      "b.bean": "2026-01-01 open Assets:Bank\n",
    });
    expect(filesWithStrayCarriageReturnsAsSpaces(files)).toBe(spaced);
    expect(filesWithStrayCarriageReturnsAsSpaces(spaced)).toBe(spaced);
  });
});

describe("splitIntoBlocks with stray carriage returns", () => {
  it("reads blocks as stock does and serves their text as written", () => {
    const source = [
      '2026-01-05 * "Cafe" "Coffee"\r\r',
      "  Expenses:Food  5.00 USD\r\r",
      "  \r; a column-0 comment to stock",
      "  Assets:Cash\r\r",
      "\r2026-01-06 price EUR 1.10 USD\r\r",
      "",
    ].join("\n");
    expect(
      splitIntoBlocks(source).map(({ startLine, endLine, text }) => [
        startLine,
        endLine,
        text,
      ]),
    ).toEqual([
      [0, 2, '2026-01-05 * "Cafe" "Coffee"\r\r\n  Expenses:Food  5.00 USD\r\r'],
      [4, 5, "\r2026-01-06 price EUR 1.10 USD\r\r"],
    ]);
  });
});

describe("lines counted at line feeds alone", () => {
  // A `\r` in a string that spans lines counts no line, as in stock.
  const NARRATION = '2026-01-04 * "Shop" "Beans\r\r\ntwo lines"\r\n';

  it("places a plugin's directive on stock's line", () => {
    const source = `${NARRATION}plugin "beancount.plugins.auto_accounts"\r\n`;
    expect(scanDirectives(source).plugins.map(({ line }) => line)).toEqual([3]);
  });

  it("blanks an included file's option and keeps its line breaks", () => {
    const sub = `${NARRATION}option "title" "x"\r\n2026-01-05 open Assets:Cash\r\n`;
    expect(
      neutralizeIncludedOptionsAndPlugins(
        { "main.bean": 'include "sub.bean"\n', "sub.bean": sub },
        "main.bean",
      )["sub.bean"],
    ).toBe(`${NARRATION}\r\n2026-01-05 open Assets:Cash\r\n`);
  });

  it("places a booking error on its transaction's first line", () => {
    const source = `${NARRATION}  Assets:Cash  1 USD\r\n  Expenses:Food\r\n\r\n2026-01-05 * "Sell"\r\n  Assets:Stock  -1 HOOL {}\r\n  Assets:Cash\r\n`;
    const error = {
      code: "BOOK",
      severity: "error",
      message: 'No matching lot for HOOL in Assets:Stock (2026-01-05, "Sell")',
    } as unknown as BeancountError;
    expect(
      locateBookErrors([error], { "main.bean": source }, "main.bean")[0]?.line,
    ).toBe(6);
  });
});

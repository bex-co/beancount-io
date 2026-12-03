import {
  quoteOpenAcross,
  stockLexerErrors,
  strayQuoteTokens,
  withStrayQuotesMasked,
} from "../stray-quotes";

/**
 * w31/266: stock's lexer opens a string only where a token starts and the
 * string closes; a `"` it reaches inside an invalid token is part of that
 * token. Each stray token below is what stock 3.2.3's `bean-check` names in
 * `Invalid token: '…'` for the same text.
 */
const strays = (source: string) =>
  strayQuoteTokens(source).map(({ start, end }) => source.slice(start, end));

describe("strayQuoteTokens", () => {
  it.each([
    ['2026-08-30 * "BESTBUY" "Dell 27" Monitor"\n', ['Monitor"']],
    ['2026-08-30 * "Pizza 12"large"\n', ['large"']],
    ['2026-08-30 * "patient 5\'11" tall"\n', ['tall"']],
    ['2026-08-30 * "Joe"s Diner"\n', ['Diner"']],
    ['2026-08-30 * "Store" $5"\n', ['$5"']],
    ['2026-08-30 * "a" X"y\n', ['X"y']],
    ['2026-08-30 * "x"\n  memo: "Dell 27" Monitor"\n', ['Monitor"']],
    ['2026-08-30 * "x"\n  Expenses:Home  20.00 USD Monitor"\n', ['Monitor"']],
    ['2026-08-30 note Assets:Cash "bought a 27" monitor"\n', ['monitor"']],
    ['2026-08-30 event "location" "Joe"s place"\n', ['place"']],
    ['option "title" "Joe"s Books"\n', ['Books"']],
    ['pushtag #trip "a"b"\n', ['b"']],
    // An even number swallowed: both are stray, and nothing below is read
    // as a string.
    ['2026-08-30 * "Cinema" "Movie "Up" tickets"\n', ['Up"', 'tickets"']],
    ['2026-08-30 * "Store" "a "b" c" d"\n', ['b"', 'c"', 'd"']],
    // A string a `\` ends its line in cannot close: its quote is stray.
    ['2026-08-30 * "Shop" "first line \\\nsecond line"\n', ['"first', 'line"']],
    ['  memo: "path C:\\\ncontinued"\n', ['"path', 'continued"']],
    // A last quote with none after it.
    ['2026-08-30 * "Bar" "y" Joe"s', ['Joe"s']],
    ['2026-08-30 note Assets:Cash "never closed\n', ['"never']],
  ])("finds the token stock refuses in %j", (source, tokens) => {
    expect(strays(source)).toEqual(tokens);
  });

  it.each([
    '2026-08-30 * "BLUE BOTTLE" "Coffee"\n  Assets:Cash  -4.50 USD\n',
    '2026-08-30 * "say \\"hi\\"" "C:\\\\dir\\\\"\n',
    '2026-08-30 * "two\nlines" ; a "comment\n',
    '2026-08-30 note Assets:Cash "one\r\ntwo \\\r\nthree"\r\n',
    '2026-08-30 * "x" ; Dell 27" Monitor\n',
    '* Notes: 12" pizza budget\n2026-08-30 * "x"\n',
    // A token stock reads ends before the quote, which opens a string.
    '2026-08-30 * "x" #tag"y"\n  key:"v"\n  Assets:Cash 1 USD{"lot"}\n',
    '2026-08-30 custom "x" USD"y"\n',
    // Stock's string runs to the next quote, as the engine's does.
    '2026-08-30 * "first line\n2026-08-31 \\"inside\\"\nlast"\n',
  ])("finds none in %j", (source) => {
    expect(strays(source)).toEqual([]);
  });

  it("reads past an invalid token to the next whitespace, `;` and all", () => {
    expect(strays('2026-08-30 * "x" ab;c"d\n')).toEqual(['ab;c"d']);
  });
});

describe("withStrayQuotesMasked", () => {
  it("writes each stray quote as `'`, so no line or column moves", () => {
    const source = [
      '2026-08-30 * "BESTBUY" "Dell 27" Monitor"',
      "  Assets:Cash  -199.00 USD",
      "",
      '2026-08-31 * "BLUE BOTTLE" "Coffee"',
      "",
    ].join("\n");
    const masked = withStrayQuotesMasked(source);
    expect(masked).toBe(source.replace('Monitor"', "Monitor'"));
    expect(masked).toHaveLength(source.length);
  });

  it("returns a source with none as it is", () => {
    const source = '2026-08-31 * "BLUE BOTTLE" "Coffee"\n';
    expect(withStrayQuotesMasked(source)).toBe(source);
  });
});

// w31/269: stock's lexer reads a column-0 tag line as tokens, so a quote on
// it opens a string that runs to the next `"` in the file, and the quote that
// string runs into lands inside an invalid token.
describe("a tag line's quote", () => {
  const spans = (source: string) =>
    strayQuoteTokens(source).map(({ start, end, runaway }) => [
      source.slice(start, end),
      runaway === true,
    ]);

  it("opens a string that runs on, named as such, with the stray it leaves", () => {
    const source = [
      '#NOTE bought a 27" monitor',
      "2026-08-30 open Expenses:Food:Tea",
      '2026-08-30 * "Coffee qa"',
      "  Assets:Cash  -4.50 USD",
      "",
    ].join("\n");
    expect(spans(source)).toEqual([
      ['" monitor\n2026-08-30 open Expenses:Food:Tea\n2026-08-30 * "', true],
      ['qa"', false],
    ]);
    // Stock reads a string's text there: the masked text reads blanks.
    const masked = withStrayQuotesMasked(source);
    expect(masked.split("\n")).toEqual([
      `#NOTE bought a 27${" ".repeat(9)}`,
      " ".repeat(33),
      "              Coffee qa'",
      "  Assets:Cash  -4.50 USD",
      "",
    ]);
    expect(masked).toHaveLength(source.length);
  });

  it.each([
    // The string closes on the line.
    '#NOTE the "Dell" monitor\n2026-08-30 * "x"\n',
    // A directive after the tag owns its strings, one that runs on too.
    '#a 2026-08-30 * "multi\nline"\n  Assets:Cash  1 USD\n',
    // A line stock skips opens no string.
    '# NOTE 27" monitor\n2026-08-30 * "x"\n',
    '* NOTE 27" monitor\n2026-08-30 * "x"\n',
  ])("leaves %j alone", (source) => {
    expect(spans(source)).toEqual([]);
  });

  it("is a stray token when no quote closes its string", () => {
    expect(spans('#NOTE a 27" monitor\n2026-08-30 * x\n')).toEqual([
      ['"', false],
    ]);
  });

  it("is read by stockLexerErrors from the tag line on", () => {
    const source = '#NOTE bought 27" x\n2026-08-30 * "Coffee qa"\n';
    expect(
      stockLexerErrors(source, 0, source.length).map(({ message }) => message),
    ).toEqual([
      "Invalid token: 'bought'",
      "Invalid token: 'Coffee'",
      "Invalid token: 'qa\"'",
    ]);
  });
});

describe("stockLexerErrors", () => {
  it("names every token stock's lexer refuses, as bean-check does", () => {
    const source = [
      '2026-08-30 * "Shop" "first line \\',
      'second line"',
      '  Expenses:Food  1,00 USD Joe"s',
      "  Assets:Cash",
      "",
    ].join("\n");
    expect(
      stockLexerErrors(source, 0, source.length).map(({ message }) => message),
    ).toEqual([
      "Invalid token: '\"first'",
      "Invalid token: 'line'",
      "Invalid token: '\\'",
      "Invalid token: 'second'",
      "Invalid token: 'line\"'",
      "ValueError: Invalid number format: '1,00'",
      "Invalid token: 'Joe\"s'",
    ]);
  });

  it("reads a key, a capital, a keyword and an account as stock does", () => {
    const source =
      '2026-08-30 * "x"\n  memo: TRUE\n  Assets:Cash 1 USD\n  Assets:Cash -1 USD @ 1 X\n2026-08-30 balances\n';
    expect(
      stockLexerErrors(source, 0, source.length).map(({ message }) => message),
    ).toEqual(["Invalid token: 's'"]);
  });
});

/**
 * w31/282: text written below a `"` no later one closes closes it, and stock
 * reads the lines between as the string's text. Each case's verdict is stock
 * 3.2.3's on the same text: where it books the added entry, no quote opens
 * across.
 */
describe("quoteOpenAcross", () => {
  const NOTE = '2026-08-30 note Assets:Cash "called the bank about the fee\n';
  const TEA = '\n2026-08-31 * "Tea House" "Tea"\n  Assets:Cash  -3.00 USD\n';
  /** The quote found, to the end of its line. */
  const across = (before: string, added: string) => {
    const at = quoteOpenAcross(before + added, before.length);
    return at === undefined ? undefined : before.slice(at).split("\n")[0];
  };

  it.each([
    [
      "a note's quote no later one closes",
      NOTE,
      TEA,
      '"called the bank about the fee',
    ],
    [
      "an entry with no quote between them",
      NOTE,
      `\n2026-08-31 balance Assets:Cash 1 USD\n${TEA}`,
      '"called the bank about the fee',
    ],
    [
      "a quote in an added entry's metadata",
      NOTE,
      '  memo: "x"\n',
      '"called the bank about the fee',
    ],
    [
      "the quote after a `\\` line end that cannot close",
      '2026-08-30 * "first line \\\nsecond" "x\n',
      TEA,
      '"x',
    ],
  ])("finds %s", (_case, before, added, quote) => {
    expect(across(before, added)).toBe(quote);
  });

  it.each([
    ["added text that holds no quote", NOTE, "2026-08-31 price X 1 USD\n"],
    [
      "a quote read inside an invalid token",
      '2026-08-30 * "a" Monitor"\n',
      TEA,
    ],
    ["a string that closes before", '2026-08-30 * "a" "b"\n', TEA],
    ["a quote in a comment", '; "never closed\n', TEA],
    ["a quote on a line Beancount skips", '* "heading\n', TEA],
    [
      "a string a `\\` line end keeps from closing",
      '2026-08-30 * "first \\\n',
      TEA,
    ],
    ["an empty file", "", TEA],
  ])("finds none for %s", (_case, before, added) => {
    expect(across(before, added)).toBeUndefined();
  });
});

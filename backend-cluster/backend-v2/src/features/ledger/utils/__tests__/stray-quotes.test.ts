import { withStrayQuotesMasked } from "../stray-quotes";

/**
 * w31-routine/266: stock's lexer opens a string only where a token starts and the
 * string closes; a `"` it reaches inside an invalid token is part of that
 * token. The ledger service reads the same (its `stray-quotes.ts`); each
 * masked token below is what stock 3.2.3's `bean-check` names in
 * `Invalid token: '…'` for the same text.
 */
describe("withStrayQuotesMasked", () => {
  it.each([
    ['2026-08-30 * "BESTBUY" "Dell 27" Monitor"\n', 'Monitor"'],
    ['2026-08-30 * "Store" $5"\n', '$5"'],
    ['2026-08-30 * "x"\n  memo: "Dell 27" Monitor"\n', 'Monitor"'],
    ['2026-08-30 note Assets:Cash "bought a 27" monitor"\n', 'monitor"'],
    ['option "title" "Joe"s Books"\n', 'Books"'],
    ['2026-08-30 * "Cinema" "Movie "Up" tickets"\n', 'Up" tickets"'],
    [
      '2026-08-30 * "Shop" "first line \\\nsecond line"\n',
      '"first line \\\nsecond line"',
    ],
  ])("masks the quotes stock reads in a token in %j", (source, tokens) => {
    const masked = withStrayQuotesMasked(source);
    expect(masked).toHaveLength(source.length);
    expect(masked).toBe(source.replace(tokens, tokens.replace(/"/g, "'")));
  });

  // w31-routine/269: stock's lexer reads a column-0 tag line as tokens, so its quote
  // opens a string that the narration's opening quote closes, and the
  // narration's closing quote lands inside an invalid token.
  it("reads a tag line's quote as a string's start", () => {
    const source = '#NOTE bought a 27" monitor\n2026-08-30 * "Coffee qa"\n';
    expect(withStrayQuotesMasked(source)).toBe(source.replace('qa"', "qa'"));
    // A line stock skips opens none.
    const skipped = source.replace("#NOTE", "# NOTE");
    expect(withStrayQuotesMasked(skipped)).toBe(skipped);
  });

  // w31-routine/299: so does a line of text, a number at column 0, and an indented
  // line no entry holds: stock's lexer reads tokens there, and the string the
  // quote opens runs to the header's first quote.
  it.each([
    'Returned the 27" monitor, refund pending\n\n',
    '27" monitor returned\n\n',
    '\n  Returned the 27" monitor\n\n',
    '"Returned the monitor\n\n',
  ])("reads the quote of %j as a string's start", (line) => {
    const source = `${line}2026-08-31 * "Bakery" "qa bread"\n  Assets:Cash  -3.00 USD\n`;
    expect(withStrayQuotesMasked(source)).toBe(
      source.replace('Bakery"', "Bakery'"),
    );
  });

  it.each([
    '2026-08-30 * "BLUE BOTTLE" "Coffee"\n  Assets:Cash  -4.50 USD\n',
    '2026-08-30 * "say \\"hi\\"" "two\nlines" ; a "comment\n',
    '2026-08-30 note Assets:Cash "one\r\ntwo \\\r\nthree"\r\n',
    '* Notes: 12" pizza budget\n2026-08-30 * "x" #tag"y"\n  key:"v"\n',
  ])("leaves the strings stock reads in %j", (source) => {
    expect(withStrayQuotesMasked(source)).toBe(source);
  });
});

import { withStrayQuotesMasked } from "../stray-quotes";

/**
 * w31/266: stock's lexer opens a string only where a token starts and the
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

  it.each([
    '2026-08-30 * "BLUE BOTTLE" "Coffee"\n  Assets:Cash  -4.50 USD\n',
    '2026-08-30 * "say \\"hi\\"" "two\nlines" ; a "comment\n',
    '2026-08-30 note Assets:Cash "one\r\ntwo \\\r\nthree"\r\n',
    '* Notes: 12" pizza budget\n2026-08-30 * "x" #tag"y"\n  key:"v"\n',
  ])("leaves the strings stock reads in %j", (source) => {
    expect(withStrayQuotesMasked(source)).toBe(source);
  });
});

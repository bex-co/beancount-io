import { unquoteBqlAliases } from "../bql-alias-quotes";

describe("unquoteBqlAliases (w23-routine/188)", () => {
  it.each([
    ['SELECT payee AS "p" LIMIT 1', "SELECT payee AS p LIMIT 1"],
    ['select payee as "p"', "select payee as p"],
    [
      'SELECT payee AS   "p", number AS "n_2"',
      "SELECT payee AS   p, number AS n_2",
    ],
    [
      'SELECT sum(number) AS "total" GROUP BY account',
      "SELECT sum(number) AS total GROUP BY account",
    ],
    // w31-routine/381: any white space between AS and the alias, and each alias of
    // a list, read from the text written so far.
    ['SELECT payee AS\n\t  "p"', "SELECT payee AS\n\t  p"],
    ['SELECT payee AS \u00a0"p"', "SELECT payee AS \u00a0p"],
    ['SELECT x AS "a", y AS "b", z AS "c"', "SELECT x AS a, y AS b, z AS c"],
    // w31-routine/533: preserve token boundaries when quotes sit flush against
    // `AS` or a following keyword/identifier without changing spaced forms.
    [
      'SELECT account AS"p" FROM postings LIMIT 2',
      "SELECT account AS p FROM postings LIMIT 2",
    ],
    [
      'SELECT account AS "p"FROM postings LIMIT 2',
      "SELECT account AS p FROM postings LIMIT 2",
    ],
    [
      'SELECT account AS"p"FROM postings LIMIT 2',
      "SELECT account AS p FROM postings LIMIT 2",
    ],
    [
      'SELECT account AS"p", date AS"d"FROM postings',
      "SELECT account AS p, date AS d FROM postings",
    ],
    ['SELECT account AS "p", date', "SELECT account AS p, date"],
    ['SELECT account AS"p"', "SELECT account AS p"],
    ['SELECT account AS"p";', "SELECT account AS p;"],
    [
      'SELECT (account)AS"p"FROM postings',
      "SELECT (account)AS p FROM postings",
    ],
    ['SELECT account AS "p".x', "SELECT account AS p .x"],
    ['SELECT account AS "p"$x', "SELECT account AS p $x"],
  ])("unquotes an identifier alias: %p", (query, expected) => {
    expect(unquoteBqlAliases(query)).toBe(expected);
  });

  it.each([
    // Not identifier-shaped: the engine and the quoted-identifier guard judge it.
    'SELECT payee AS "my alias"',
    'SELECT payee AS "1st"',
    // Single-quoted aliases and quoted text outside an alias position stay.
    "SELECT payee AS 'p'",
    'SELECT "payee" ORDER BY payee',
    "SELECT payee WHERE narration = 'AS \"p\"'",
    'SELECT payee WHERE narration = "was" AND payee = "p"',
    // `as` must be the keyword, not the tail of a longer word.
    'SELECT payee, alias"p"',
    'SELECT payee has "p"',
    'SELECT payee.as "p"',
    'SELECT payee.as"p"',
    'SELECT payee$as "p"',
    'SELECT payee$as"p"',
    // An unterminated literal returns the query unchanged.
    'SELECT payee AS "p',
  ])("leaves %p as written", (query) => {
    expect(unquoteBqlAliases(query)).toBe(query);
  });
});

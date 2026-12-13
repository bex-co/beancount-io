import { STOCK_MATCH_PREFIX, withStockFindfirst } from "../stock-findfirst";

/**
 * w31-routine/253: stock's `findfirst()` matches at the start of a value and keeps
 * case (`re.match`); the engine matches anywhere and ignores case. The
 * rewrite's answers are pinned against stock beanquery by the BQL oracle
 * (`scripts/bql-oracle/`, `source: w31-routine/253`) and the raw engine by
 * `verify:rustledger`; these pin its text.
 */
const S = (pattern: string) => `${STOCK_MATCH_PREFIX}${pattern})`;

describe("withStockFindfirst", () => {
  it.each([
    // The anchor and the case: 'Bank' no longer matches Assets:Bank:Checking.
    [
      "SELECT findfirst('Bank', other_accounts) AS f",
      `SELECT findfirst('${S("Bank")}', other_accounts) AS f`,
    ],
    // An alternation stays under the anchor as a whole.
    [
      "SELECT findfirst('Liab|Assets', other_accounts)",
      `SELECT findfirst('${S("Liab|Assets")}', other_accounts)`,
    ],
    // The pattern's own anchor and flags apply inside the group.
    [
      "SELECT findfirst('^Income', other_accounts), findfirst('(?i)assets', other_accounts)",
      `SELECT findfirst('${S("^Income")}', other_accounts), findfirst('${S("(?i)assets")}', other_accounts)`,
    ],
    // Groups and classes the pattern closes itself, escapes included.
    [
      "SELECT findfirst('(Assets|Income):[)(]\\)', tags)",
      `SELECT findfirst('${S("(Assets|Income):[)(]\\)")}', tags)`,
    ],
    [
      "SELECT findfirst('[]x)]', tags), findfirst('[^]x)]', tags)",
      `SELECT findfirst('${S("[]x)]")}', tags), findfirst('${S("[^]x)]")}', tags)`,
    ],
    // An empty pattern matches every value, as in stock.
    ["SELECT findfirst('', tags)", `SELECT findfirst('${S("")}', tags)`],
    // Every clause and subquery; any case and spacing; double quotes.
    [
      "SELECT f FROM (SELECT FindFirst ( \"trip-\" , tags ) AS f) WHERE findfirst('x', tags) IS NULL GROUP BY f HAVING findfirst('y', first(tags)) IS NULL ORDER BY findfirst('z', tags)",
      `SELECT f FROM (SELECT FindFirst ( "${S("trip-")}" , tags ) AS f) WHERE findfirst('${S("x")}', tags) IS NULL GROUP BY f HAVING findfirst('${S("y")}', first(tags)) IS NULL ORDER BY findfirst('${S("z")}', tags)`,
    ],
    // A call inside another function, with a literal holding the name.
    [
      "SELECT length(findfirst('a', tags)) AS n WHERE narration ~ 'findfirst('",
      `SELECT length(findfirst('${S("a")}', tags)) AS n WHERE narration ~ 'findfirst('`,
    ],
    // Parenthesized literal patterns (w31-routine/543).
    [
      "SELECT findfirst(('Bank'), other_accounts) AS f",
      `SELECT findfirst(('${S("Bank")}'), other_accounts) AS f`,
    ],
    [
      "SELECT findfirst((('Bank')), other_accounts) AS f",
      `SELECT findfirst((('${S("Bank")}')), other_accounts) AS f`,
    ],
    [
      'SELECT findfirst(( "Bank" ), other_accounts) AS f',
      `SELECT findfirst(( "${S("Bank")}" ), other_accounts) AS f`,
    ],
    [
      "SELECT findfirst((''), tags), findfirst(('('), tags)",
      `SELECT findfirst(('${S("")}'), tags), findfirst(('${S("(")}'), tags)`,
    ],
  ])("rewrites %p", (query, expected) => {
    expect(withStockFindfirst(query)).toBe(expected);
  });

  it.each([
    // Not one literal: the engine has no concatenation to anchor it with.
    "SELECT findfirst(payee, other_accounts) AS f",
    "SELECT findfirst((payee), other_accounts) AS f",
    "SELECT findfirst(lower('Bank'), other_accounts) AS f",
    "SELECT findfirst('Ba' 'nk', other_accounts) AS f",
    "SELECT findfirst(('a') + ('b'), other_accounts) AS f",
    "SELECT findfirst((('a') + ('b')), other_accounts) AS f",
    "SELECT findfirst(('a' + 'b'), other_accounts) AS f",
    "SELECT findfirst((), other_accounts) AS f",
    // A `)` closing a group the pattern did not open: wrapping it would turn
    // a pattern both engines refuse into one that answers.
    "SELECT findfirst('a)|(b', other_accounts) AS f",
    "SELECT findfirst(('a)|(b'), other_accounts) AS f",
    "SELECT findfirst(')', other_accounts) AS f",
    "SELECT findfirst((')'), other_accounts) AS f",
    // The engine refuses another arity under the name the user wrote.
    "SELECT findfirst('a', other_accounts, 1)",
    "SELECT findfirst('a')",
    // Other names, qualified names and literals.
    "SELECT myfindfirst('a', tags), t.findfirst('a', tags) FROM postings t",
    "SELECT 'findfirst(''a'', tags)' AS s",
    // An unclosed call: the engine reports it.
    "SELECT findfirst('a', tags",
  ])("leaves %p as written", (query) => {
    expect(withStockFindfirst(query)).toBe(query);
  });
});

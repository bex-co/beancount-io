import { withStockDistinctOrder } from "../stock-distinct-order";

/**
 * w6/055: stock sorts the rows of a SELECT DISTINCT and then keeps the first
 * of each set of equal ones. The BQL oracle pins the answers against stock
 * beanquery (`scripts/bql-oracle/`, `source: w6/055`); these pin the text the
 * engine runs.
 */
describe("withStockDistinctOrder", () => {
  it.each([
    [
      "SELECT DISTINCT payee ORDER BY date DESC",
      "SELECT DISTINCT * FROM (SELECT payee ORDER BY date DESC)",
    ],
    // LIMIT counts the distinct rows, and a final `;` stays outside.
    [
      "SELECT DISTINCT payee FROM postings WHERE number > 0 ORDER BY date DESC LIMIT 2;",
      "SELECT DISTINCT * FROM (SELECT payee FROM postings WHERE number > 0 ORDER BY date DESC) LIMIT 2;",
    ],
    [
      "select distinct payee order by date;",
      "SELECT DISTINCT * FROM (SELECT payee order by date);",
    ],
    // Over a subquery, in one, and in both.
    [
      "SELECT DISTINCT payee FROM (SELECT payee, date) ORDER BY date",
      "SELECT DISTINCT * FROM (SELECT payee FROM (SELECT payee, date) ORDER BY date)",
    ],
    [
      "SELECT count(*) FROM (SELECT DISTINCT payee ORDER BY date LIMIT 3)",
      "SELECT count(*) FROM (SELECT DISTINCT * FROM (SELECT payee ORDER BY date) LIMIT 3)",
    ],
    [
      "SELECT DISTINCT p FROM (SELECT DISTINCT payee AS p, year ORDER BY date) ORDER BY year",
      "SELECT DISTINCT * FROM (SELECT p FROM (SELECT DISTINCT * FROM (SELECT payee AS p, year ORDER BY date)) ORDER BY year)",
    ],
    // One unselected key among selected ones, a call and a grouped query.
    [
      "SELECT DISTINCT payee, account ORDER BY 1, account DESC, length(narration)",
      "SELECT DISTINCT * FROM (SELECT payee, account ORDER BY 1, account DESC, length(narration))",
    ],
    [
      "SELECT DISTINCT payee GROUP BY payee, date ORDER BY max(number)",
      "SELECT DISTINCT * FROM (SELECT payee GROUP BY payee, date ORDER BY max(number))",
    ],
    // A literal's letter case is part of the key.
    [
      "SELECT DISTINCT grep('a', payee) ORDER BY grep('A', payee)",
      "SELECT DISTINCT * FROM (SELECT grep('a', payee) ORDER BY grep('A', payee))",
    ],
  ])("sorts %p before keeping distinct rows", (query, expected) => {
    expect(withStockDistinctOrder(query)).toBe(expected);
  });

  it.each([
    // Every key is an item: by name, ordinal, alias, or text.
    "SELECT DISTINCT payee ORDER BY payee DESC",
    "SELECT DISTINCT payee, account ORDER BY 2, 1 DESC",
    "SELECT DISTINCT payee AS date ORDER BY date DESC",
    "SELECT DISTINCT year( date ) ORDER BY YEAR(date)",
    // No DISTINCT, no ORDER BY, a PIVOT BY, or a column named `distinct`.
    "SELECT payee ORDER BY date",
    "SELECT DISTINCT payee LIMIT 2",
    "SELECT DISTINCT payee, year GROUP BY payee, year ORDER BY max(date) PIVOT BY payee, year",
    "SELECT distinct, payee ORDER BY date",
    "SELECT distinct AS d ORDER BY date",
    "SELECT payee WHERE narration = 'SELECT DISTINCT x ORDER BY y'",
    // Nothing to sort by, or an unterminated literal.
    "SELECT DISTINCT payee ORDER BY",
    "SELECT DISTINCT payee ORDER BY 'x",
  ])("leaves %p as written", (query) => {
    expect(withStockDistinctOrder(query)).toBe(query);
  });
});

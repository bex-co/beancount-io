import {
  isFromSubquery,
  postingRowsOf,
  selectScopes,
  subqueryOf,
  fromAt,
} from "../bql-select-scopes";
import { isParenthesizedSelect, rowsAfterFrom, tokenize } from "../bql-tokens";

const significantOf = (query: string) => {
  const tokens = tokenize(query);
  if (tokens === undefined) throw new Error(`failed to tokenize: ${query}`);
  return tokens.filter((t) => t.kind !== "space");
};

const afterFrom = (query: string) => {
  const significant = significantOf(query);
  const fromIndex = significant.findIndex(
    (t) => t.kind === "word" && t.text.toLowerCase() === "from",
  );
  if (fromIndex === -1) throw new Error(`no FROM in: ${query}`);
  return rowsAfterFrom(significant, fromIndex + 1);
};

const topPostingRows = (query: string) => {
  const significant = significantOf(query);
  const scopes = selectScopes(significant);
  const top = scopes.find((s) => s.top);
  if (top === undefined) throw new Error(`no top SELECT in: ${query}`);
  return postingRowsOf(top.own, significant);
};

describe("isParenthesizedSelect", () => {
  it.each([
    "(SELECT * FROM postings)",
    "((SELECT * FROM postings))",
    "(((select date from #postings)))",
    "(  SELECT 1 )",
  ])("returns true for %s", (text) => {
    expect(isParenthesizedSelect(significantOf(text), 0)).toBe(true);
  });

  it.each([
    "(year = 2026)",
    "((year = 2026))",
    "(payee >= 'A' AND payee <= 'Z')",
    "('select' = payee)",
    "()",
    "(())",
    "(",
    "SELECT * FROM postings",
  ])("returns false for %s", (text) => {
    expect(isParenthesizedSelect(significantOf(text), 0)).toBe(false);
  });
});

describe("rowsAfterFrom (w31-routine/513)", () => {
  it.each([
    // Postings tables and FROM keywords.
    "SELECT 1 FROM postings",
    "SELECT 1 FROM #postings",
    "SELECT 1 FROM OPEN ON 2026-01-01",
    "SELECT 1 FROM CLOSE",
    "SELECT 1 FROM CLEAR",
    // Postings columns and function calls.
    "SELECT 1 FROM year = 2026",
    "SELECT 1 FROM payee = 'Alice'",
    "SELECT 1 FROM has_account('Assets:Cash')",
    // Parenthesized entry filters (including rewriteBqlBetween output).
    "SELECT 1 FROM (year = 2026)",
    "SELECT 1 FROM ((year = 2026))",
    "SELECT 1 FROM (payee >= 'A' AND payee <= 'Z')",
    "SELECT 1 FROM ('Assets:Cash' IN accounts)",
    "SELECT 1 FROM (NOT flag = '!')",
    "SELECT 1 FROM (TRUE)",
    "SELECT 1 FROM (FALSE)",
    "SELECT 1 FROM (NULL)",
    "SELECT 1 FROM (-1 < year)",
    // Negated and boolean/null-leading entry filters.
    "SELECT 1 FROM NOT flag = '!'",
    "SELECT 1 FROM NOT (payee >= 'A' AND payee <= 'Z')",
    "SELECT 1 FROM TRUE",
    "SELECT 1 FROM TRUE AND year = 2026",
    "SELECT 1 FROM FALSE OR year = 2026",
    "SELECT 1 FROM NULL IS NULL",
    // Literal-first entry filters.
    "SELECT 1 FROM 'Assets:Bank:Checking' IN accounts",
    'SELECT 1 FROM "Assets:Cash" IN accounts',
    "SELECT 1 FROM 2026 = year",
    "SELECT 1 FROM 2026-01-01 = date",
    "SELECT 1 FROM -1 < year",
    "SELECT 1 FROM -year < 0",
    "SELECT 1 FROM -(year) < 0",
  ])("classifies %s as postings", (query) => {
    expect(afterFrom(query)).toBe("postings");
  });

  it.each([
    // Subqueries.
    "SELECT 1 FROM (SELECT * FROM postings)",
    "SELECT 1 FROM ((SELECT * FROM postings))",
    // Non-postings tables (table-first for accounts per w23-routine/124).
    "SELECT 1 FROM #entries",
    "SELECT 1 FROM #accounts",
    "SELECT 1 FROM #nosuch",
    "SELECT 1 FROM entries",
    "SELECT 1 FROM accounts",
    "SELECT 1 FROM prices",
    "SELECT 1 FROM balances",
    // Unknown identifiers and non-filter punctuation.
    "SELECT 1 FROM nosuchtable",
    "SELECT 1 FROM ()",
    "SELECT 1 FROM (())",
    "SELECT 1 FROM (",
    "SELECT 1 FROM ;",
    "SELECT 1 FROM )",
    "SELECT 1 FROM -",
    "SELECT 1 FROM -;",
    "SELECT 1 FROM",
  ])("classifies %s as other", (query) => {
    expect(afterFrom(query)).toBe("other");
  });
});

describe("postingRowsOf (w31-routine/513)", () => {
  it.each([
    ["SELECT date", "default"],
    ["SELECT date FROM postings", "postings"],
    ["SELECT date FROM #postings", "postings"],
    ["SELECT date FROM year = 2026", "default"],
    ["SELECT date FROM OPEN ON 2026-01-01", "default"],
    ["SELECT date FROM has_account('Assets:Cash')", "default"],
    ["SELECT date FROM (year = 2026)", "default"],
    ["SELECT date FROM (TRUE)", "default"],
    ["SELECT date FROM (FALSE)", "default"],
    ["SELECT date FROM (NULL)", "default"],
    ["SELECT date FROM ((year = 2026))", "default"],
    ["SELECT date FROM (payee >= 'A' AND payee <= 'Z')", "default"],
    ["SELECT date FROM NOT flag = '!'", "default"],
    ["SELECT date FROM NOT (payee >= 'A' AND payee <= 'Z')", "default"],
    ["SELECT date FROM 'Assets:Cash' IN accounts", "default"],
    ["SELECT date FROM 2026 = year", "default"],
    ["SELECT date FROM -1 < year", "default"],
    ["SELECT date FROM TRUE AND year = 2026", "default"],
    ["SELECT date FROM (SELECT date FROM postings)", "subquery"],
    ["SELECT date FROM ((SELECT date FROM postings))", "subquery"],
    ["SELECT date FROM (SELECT date FROM (year = 2026))", "subquery"],
    ["SELECT date FROM ()", "other"],
    ["SELECT date FROM #entries", "other"],
    ["SELECT date FROM entries", "other"],
    ["SELECT date FROM accounts", "other"],
    ["SELECT date FROM prices", "other"],
    ["SELECT date FROM nosuchtable", "other"],
    ["SELECT date FROM", "other"],
  ] as const)("classifies %s as %s", (query, expected) => {
    expect(topPostingRows(query)).toBe(expected);
  });

  it("classifies inner and outer scopes independently for a subquery over a parenthesized filter", () => {
    const significant = significantOf(
      "SELECT date FROM (SELECT date FROM (year = 2026))",
    );
    const scopes = selectScopes(significant);
    expect(
      scopes.map(({ top, own }) => [top, postingRowsOf(own, significant)]),
    ).toEqual([
      [false, "default"],
      [true, "subquery"],
    ]);
  });

  it("resolves subqueryOf and isFromSubquery for nested-paren subqueries and non-subquery filters", () => {
    const subSig = significantOf(
      "SELECT date FROM ((SELECT date FROM postings))",
    );
    const subScopes = selectScopes(subSig);
    const subTop = subScopes.find((s) => s.top)!;
    const subInner = subScopes.find((s) => !s.top)!;
    expect(isFromSubquery(subTop.own, fromAt(subTop.own), subSig)).toBe(true);
    expect(
      subqueryOf({ scopes: subScopes, significant: subSig }, subTop.own),
    ).toBe(subInner.own);

    const filterSig = significantOf("SELECT date FROM ((year = 2026))");
    const filterScopes = selectScopes(filterSig);
    const filterTop = filterScopes.find((s) => s.top)!;
    expect(
      isFromSubquery(filterTop.own, fromAt(filterTop.own), filterSig),
    ).toBe(false);
    expect(
      subqueryOf(
        { scopes: filterScopes, significant: filterSig },
        filterTop.own,
      ),
    ).toBeUndefined();
  });
});

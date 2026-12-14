import {
  fromAt,
  isFromSubquery,
  postingRowsOf,
  selectItems,
  selectScopes,
  subqueryOf,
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
    "(select)",
    "((select))",
    "(select = 'Assets:Cash')",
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
    // Postings FROM filters starting with dual table/column `accounts` (w31-routine/590).
    "SELECT 1 FROM accounts AND flag = '*'",
    "SELECT 1 FROM accounts OR year = 2026",
    "SELECT 1 FROM accounts IS NOT NULL",
    "SELECT 1 FROM accounts IS NULL",
    "SELECT 1 FROM accounts = accounts",
    "SELECT 1 FROM accounts != accounts",
    "SELECT 1 FROM accounts IN ('Assets:Cash')",
    "SELECT 1 FROM accounts NOT IN ('Assets:Cash')",
    "SELECT 1 FROM accounts[0] = 'Assets:Cash'",
    "SELECT 1 FROM accounts('Assets:Cash')",
    "SELECT 1 FROM accounts ~ 'Assets'",
    "SELECT 1 FROM accounts + 1",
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
    "SELECT 1 FROM #accounts WHERE account ~ 'Assets'",
    "SELECT 1 FROM #accounts AND flag = '*'",
    "SELECT 1 FROM #nosuch",
    "SELECT 1 FROM entries",
    "SELECT 1 FROM entries AND flag = '*'",
    "SELECT 1 FROM accounts",
    "SELECT 1 FROM accounts WHERE account ~ 'Assets'",
    "SELECT 1 FROM accounts /* note */ WHERE account ~ 'Assets'",
    "SELECT 1 FROM accounts GROUP BY account",
    "SELECT 1 FROM accounts ORDER BY account",
    "SELECT 1 FROM accounts LIMIT 1",
    "SELECT 1 FROM accounts;",
    "SELECT 1 FROM accounts)",
    "SELECT 1 FROM accounts OPEN ON 2026-01-01",
    "SELECT 1 FROM accounts CLOSE",
    "SELECT 1 FROM accounts CLEAR",
    "SELECT 1 FROM prices",
    "SELECT 1 FROM prices AND year = 2026",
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
    ["SELECT date FROM accounts AND flag = '*'", "default"],
    ["SELECT date FROM accounts OR year = 2026", "default"],
    ["SELECT date FROM accounts IS NOT NULL", "default"],
    ["SELECT date FROM (SELECT date FROM postings)", "subquery"],
    ["SELECT date FROM ((SELECT date FROM postings))", "subquery"],
    ["SELECT date FROM (SELECT date FROM (year = 2026))", "subquery"],
    ["SELECT date FROM ()", "other"],
    ["SELECT date FROM #entries", "other"],
    ["SELECT date FROM #accounts", "other"],
    ["SELECT date FROM #accounts WHERE account ~ 'Assets'", "other"],
    ["SELECT date FROM entries", "other"],
    ["SELECT date FROM accounts", "other"],
    ["SELECT date FROM accounts WHERE account ~ 'Assets'", "other"],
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

describe("selectScopes and fromAt with clause-keyword aliases and refs (w31-routine/544)", () => {
  it('keeps AS <keyword> and AS "<keyword>" aliases inside the SELECT list', () => {
    for (const kw of [
      "from",
      "where",
      "group",
      "having",
      "order",
      "pivot",
      "limit",
      "select",
      "as",
      "by",
    ]) {
      for (const alias of [kw, `"${kw}"`]) {
        const query = `SELECT account AS ${alias}, date, count(*) FROM #postings WHERE year = 2026 GROUP BY account LIMIT 1`;
        const sig = significantOf(query);
        const scopes = selectScopes(sig);
        expect(scopes).toHaveLength(1);
        const own = scopes[0]!.own;
        const items = selectItems(own);
        expect(items.map((item) => item.alias)).toEqual([
          kw,
          undefined,
          undefined,
        ]);
        const fromIdx = fromAt(own);
        expect(fromIdx).toBeGreaterThan(0);
        expect(own[fromIdx]?.clause).toBe("from");
        expect(own[fromIdx + 1]?.token.text).toBe("#");
        expect(postingRowsOf(own, sig)).toBe("postings");
      }
    }
  });

  it("handles AS from immediately before a real FROM clause", () => {
    for (const query of [
      "SELECT date AS from FROM #entries WHERE type = 'open'",
      "SELECT date AS \"from\" FROM #entries WHERE type = 'open'",
      "SELECT date AS as FROM #entries WHERE type = 'open'",
      "SELECT date AS select FROM #entries WHERE type = 'open'",
    ]) {
      const sig = significantOf(query);
      const scopes = selectScopes(sig);
      expect(scopes).toHaveLength(1);
      const own = scopes[0]!.own;
      const fromIdx = fromAt(own);
      expect(own[fromIdx]?.token.text).toBe("FROM");
      expect(own[fromIdx + 1]?.token.text).toBe("#");
    }
  });

  it("does not transition clauses on keyword alias references inside GROUP BY, HAVING, ORDER BY, or WHERE", () => {
    const groupQuery =
      "SELECT account AS from, date AS where, payee AS limit, balance, count(*) GROUP BY from, where, limit, balance ORDER BY from DESC, limit ASC LIMIT 5";
    const groupSig = significantOf(groupQuery);
    const [groupScope] = selectScopes(groupSig);
    expect(groupScope).toBeDefined();
    const own = groupScope!.own;
    expect(fromAt(own)).toBe(-1);
    const byClause = (name: string) =>
      own.filter((entry) => entry.clause === name).map((e) => e.token.text);
    expect(byClause("group")).toEqual([
      "GROUP",
      "BY",
      "from",
      ",",
      "where",
      ",",
      "limit",
      ",",
      "balance",
    ]);
    expect(byClause("order")).toEqual([
      "ORDER",
      "BY",
      "from",
      "DESC",
      ",",
      "limit",
      "ASC",
    ]);
    expect(byClause("limit")).toEqual(["LIMIT", "5"]);

    const havingQuery =
      "SELECT account AS having, date AS limit, count(*) GROUP BY having HAVING having = 'Assets:Cash' AND limit > 0 LIMIT 2";
    const [havingScope] = selectScopes(significantOf(havingQuery));
    const hOwn = havingScope!.own;
    expect(
      hOwn.filter((e) => e.clause === "group").map((e) => e.token.text),
    ).toEqual(["GROUP", "BY", "having"]);
    expect(
      hOwn.filter((e) => e.clause === "having").map((e) => e.token.text),
    ).toEqual([
      "HAVING",
      "having",
      "=",
      "'Assets:Cash'",
      "AND",
      "limit",
      ">",
      "0",
    ]);
    expect(
      hOwn.filter((e) => e.clause === "limit").map((e) => e.token.text),
    ).toEqual(["LIMIT", "2"]);
  });

  it("resolves subqueries and bare/parenthesized keyword column references without false scope splits", () => {
    const subQuery =
      "SELECT b, count(*) FROM (SELECT account AS from, balance AS b) GROUP BY b";
    const subSig = significantOf(subQuery);
    const subScopes = selectScopes(subSig);
    expect(subScopes).toHaveLength(2);
    const top = subScopes.find((s) => s.top)!;
    const inner = subScopes.find((s) => !s.top)!;
    expect(
      subqueryOf({ scopes: subScopes, significant: subSig }, top.own),
    ).toBe(inner.own);
    expect(selectItems(inner.own).map((item) => item.alias)).toEqual([
      "from",
      "b",
    ]);

    const selectColQuery =
      "SELECT (select), upper(select) FROM (SELECT account AS select) WHERE (select = 'Assets:Cash') GROUP BY (select)";
    const selectColSig = significantOf(selectColQuery);
    const selectColScopes = selectScopes(selectColSig);
    expect(selectColScopes).toHaveLength(2);
    const topSelect = selectColScopes.find((s) => s.top)!;
    const innerSelect = selectColScopes.find((s) => !s.top)!;
    expect(
      subqueryOf(
        { scopes: selectColScopes, significant: selectColSig },
        topSelect.own,
      ),
    ).toBe(innerSelect.own);
    expect(
      topSelect.own
        .filter((e) => e.clause === "group")
        .map((e) => e.token.text),
    ).toEqual(["GROUP", "BY", "(", "select", ")"]);

    const asColQuery =
      "SELECT as, as AS as FROM (SELECT account AS as) GROUP BY 1, as PIVOT BY 1, 2";
    const asColSig = significantOf(asColQuery);
    const asColScopes = selectScopes(asColSig);
    expect(asColScopes).toHaveLength(2);
    const topAs = asColScopes.find((s) => s.top)!;
    const innerAs = asColScopes.find((s) => !s.top)!;
    expect(
      subqueryOf({ scopes: asColScopes, significant: asColSig }, topAs.own),
    ).toBe(innerAs.own);
    expect(selectItems(topAs.own).map((item) => item.alias)).toEqual([
      undefined,
      "as",
    ]);
    expect(
      topAs.own.filter((e) => e.clause === "pivot").map((e) => e.token.text),
    ).toEqual(["PIVOT", "BY", "1", ",", "2"]);
  });
});

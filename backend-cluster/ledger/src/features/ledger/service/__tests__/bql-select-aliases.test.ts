import {
  extractSelectAliases,
  extractSelectAliasInfo,
  sourceSelectHeaders,
} from "../bql-select-aliases";

describe("extractSelectAliases", () => {
  it.each([
    ["SELECT payee AS number FROM postings", [["number", "payee"]]],
    [
      "SELECT payee AS number, date AS d FROM postings",
      [
        ["number", "payee"],
        ["d", "date"],
      ],
    ],
    ["SELECT upper(payee) AS number FROM postings", [["number", "upper"]]],
    ["SELECT number AS number FROM postings", [["number", "number"]]],
    ["SELECT NULL AS number LIMIT 1", [["number", ""]]],
    ["SELECT 1 AS x", [["x", ""]]],
    ["SELECT count(*) AS c FROM postings", [["c", "count"]]],
    ["SELECT -number AS x FROM postings", [["x", "number"]]],
    ["SELECT (payee) AS x FROM postings", [["x", "payee"]]],
    ['SELECT payee AS "Number" FROM postings', [["number", "payee"]]],
    ["SELECT DISTINCT payee AS p FROM postings", [["p", "payee"]]],
    ["SELECT payee as p FROM postings", [["p", "payee"]]],
    ["select Payee As P from postings", [["p", "payee"]]],
    [
      "SELECT (SELECT max(x) AS m FROM t2) AS outer FROM t1",
      [["outer", "select"]],
    ],
    ["SELECT a AS x FROM t WHERE b IN (SELECT c AS y FROM u)", [["x", "a"]]],
    [
      "SELECT payee AS p FROM postings GROUP BY p ORDER BY p LIMIT 1",
      [["p", "payee"]],
    ],
    ["SELECT 'a, b' AS s FROM postings", [["s", "'"]]],
    ["SELECT 'number' AS number FROM postings", [["number", "'"]]],
    ["SELECT payee AS p /* FROM nowhere */ FROM postings", [["p", "payee"]]],
    ["SELECT /* AS q */ payee AS p FROM postings", [["p", "payee"]]],
    ["SELECT 'AS x' AS s FROM postings", [["s", "'"]]],
  ])("extracts %p", (query, expected) => {
    expect([...extractSelectAliases(query)]).toEqual(expected);
  });

  it.each([
    "SELECT payee FROM postings",
    "SELECT payee, number FROM postings",
    "SELECT * FROM postings",
    "SELECT upper(payee) FROM postings",
    "SELECT CAST(x AS INT) FROM postings",
    "SELECT 1",
    ".help",
    "",
    "SELECT payee AS",
    "SELECT payee AS 5, x",
  ])("finds no alias in %p", (query) => {
    expect([...extractSelectAliases(query)]).toEqual([]);
  });

  it("keeps the last root for duplicate aliases", () => {
    expect([
      ...extractSelectAliases("SELECT number AS x, payee AS x FROM postings"),
    ]).toEqual([["x", "payee"]]);
  });
});

describe("bare clause-keyword aliases (w31-routine/545)", () => {
  const CUT_WORDS = [
    "from",
    "where",
    "group",
    "order",
    "limit",
    "having",
    "pivot",
  ] as const;

  it.each([...CUT_WORDS, "select", "as"])(
    "extracts alias and preserves engine header for SELECT account AS %s LIMIT 1",
    (kw) => {
      const query = `SELECT account AS ${kw} LIMIT 1`;
      const info = extractSelectAliasInfo(query);
      expect([...info.roots]).toEqual([[kw, "account"]]);
      expect([...info.heads]).toEqual([[kw, "account"]]);
      expect(sourceSelectHeaders(query)).toEqual([undefined]);

      const withFrom = `SELECT account AS ${kw} FROM open ON 2026-01-01 LIMIT 1`;
      expect([...extractSelectAliases(withFrom)]).toEqual([[kw, "account"]]);
      expect(sourceSelectHeaders(withFrom)).toEqual([undefined]);
    },
  );

  it.each(CUT_WORDS)(
    "keeps subsequent aliases and verbatim expression headers past AS %s",
    (kw) => {
      const query = `SELECT date AS ${kw}, payee AS number, 1+1 WHERE FALSE`;
      const info = extractSelectAliasInfo(query);
      expect([...info.roots]).toEqual([
        [kw, "date"],
        ["number", "payee"],
      ]);
      expect([...info.heads]).toEqual([
        [kw, "date"],
        ["number", "payee"],
      ]);
      expect(sourceSelectHeaders(query)).toEqual([undefined, undefined, "1+1"]);
    },
  );

  it("preserves meta aliases after AS from for metadata key ordering and object dtype", () => {
    const query =
      "SELECT date AS from, meta AS m, commodity_meta(currency) AS cm LIMIT 1";
    const info = extractSelectAliasInfo(query);
    expect([...info.roots]).toEqual([
      ["from", "date"],
      ["m", "meta"],
      ["cm", "commodity_meta"],
    ]);
    expect([...info.heads]).toEqual([
      ["from", "date"],
      ["m", "meta"],
      ["cm", "commodity_meta(currency)"],
    ]);
  });

  it("does not misread AS pivot as PIVOT BY while keeping real PIVOT BY bailout", () => {
    const aliasOnly = "SELECT 1+1, date AS pivot LIMIT 1";
    expect([...extractSelectAliases(aliasOnly)]).toEqual([["pivot", "date"]]);
    expect(sourceSelectHeaders(aliasOnly)).toEqual(["1+1", undefined]);

    const realPivot =
      "SELECT account, month(date), sum(number) GROUP BY 1, 2 PIVOT BY 1, 2";
    expect(sourceSelectHeaders(realPivot)).toBeUndefined();

    const aliasAndPivot =
      "SELECT account AS pivot, month(date), sum(number) GROUP BY pivot, 2 PIVOT BY 1, 2";
    expect([...extractSelectAliases(aliasAndPivot)]).toEqual([
      ["pivot", "account"],
    ]);
    expect(sourceSelectHeaders(aliasAndPivot)).toBeUndefined();
  });

  it("handles dotted fields, bare keyword column refs, AS as, and trailing semicolons", () => {
    expect([
      ...extractSelectAliases(
        "SELECT a.from AS where, b.pivot AS limit FROM postings",
      ),
    ]).toEqual([
      ["where", "a"],
      ["limit", "b"],
    ]);
    expect([
      ...extractSelectAliases(
        "SELECT from AS x, payee AS number FROM (SELECT date AS from, payee) WHERE FALSE",
      ),
    ]).toEqual([
      ["x", "from"],
      ["number", "payee"],
    ]);
    expect([
      ...extractSelectAliases(
        "SELECT as AS as FROM (SELECT account AS as) LIMIT 1",
      ),
    ]).toEqual([["as", "as"]]);
    expect([
      ...extractSelectAliases("SELECT date AS from, payee AS number;"),
    ]).toEqual([
      ["from", "date"],
      ["number", "payee"],
    ]);
  });
});

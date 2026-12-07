import {
  STOCK_PARENT_PATTERN,
  withStockParentLeaf,
} from "../parent-leaf-functions";

/**
 * w31-routine/210: stock reads `parent('Assets')` as `''` and `leaf('')` as NULL; the
 * engine reverses both. The rewrite's answers are pinned against stock
 * beanquery by the BQL oracle (`scripts/bql-oracle/`, `source: w31-routine/164` and
 * `w31-routine/210`) and its edges by `verify:rustledger`; these pin its text.
 */
const P = (arg: string) => `grepn('${STOCK_PARENT_PATTERN}', ${arg}, 1)`;
const L = (arg: string) => `leaf(grep('(?s).+', ${arg}))`;

describe("withStockParentLeaf", () => {
  it.each([
    ["SELECT parent(account) AS p", `SELECT ${P("account")} AS p`],
    ["SELECT leaf(account) AS l", `SELECT ${L("account")} AS l`],
    // Nested calls each read as stock, and the argument appears once.
    [
      "SELECT count(*) AS n WHERE parent(parent(account)) = ''",
      `SELECT count(*) AS n WHERE ${P(P("account"))} = ''`,
    ],
    [
      "SELECT leaf(parent(account)), parent(leaf(account)), leaf(leaf(account))",
      `SELECT ${L(P("account"))}, ${P(L("account"))}, ${L(L("account"))}`,
    ],
    // Every clause: the reading does not depend on the rows.
    [
      "SELECT parent(account), count(*) GROUP BY parent(account) HAVING leaf(first(account)) != '' ORDER BY parent(account)",
      `SELECT ${P("account")}, count(*) GROUP BY ${P("account")} HAVING ${L("first(account)")} != '' ORDER BY ${P("account")}`,
    ],
    [
      "SELECT p FROM (SELECT parent(account) AS p) WHERE leaf(p) = 'Bank'",
      `SELECT p FROM (SELECT ${P("account")} AS p) WHERE ${L("p")} = 'Bank'`,
    ],
    [
      "BALANCES WHERE parent(parent(account)) = ''",
      `BALANCES WHERE ${P(P("account"))} = ''`,
    ],
    // Any case and spacing; leaf keeps the user's spelling of its name.
    [
      "SELECT PARENT ( account ), Leaf( account )",
      `SELECT ${P(" account ")}, Leaf(grep('(?s).+',  account ))`,
    ],
    // A call inside another function, with a literal holding the names.
    [
      "SELECT length(parent('parent(x)')) AS n WHERE leaf(account) ~ 'leaf('",
      `SELECT length(${P("'parent(x)'")}) AS n WHERE ${L("account")} ~ 'leaf('`,
    ],
    // Wrong arity is rewritten too; the engine's query path then runs the
    // query as written, so the error names PARENT and LEAF.
    ["SELECT parent()", `SELECT ${P("")}`],
    ["SELECT leaf(account, 1)", `SELECT ${L("account, 1")}`],
  ])("rewrites %p", (query, expected) => {
    expect(withStockParentLeaf(query)).toBe(expected);
  });

  it.each([
    "SELECT account, root(account, 1) AS r",
    "SELECT 'parent(account)' AS s, \"leaf(x)\" AS t",
    // Other names that contain the function's.
    "SELECT grandparent(account), leafonly(account), my_leaf(account)",
    // Qualified, or a word that is not followed by a call.
    "SELECT t.parent(account) FROM postings t",
    "SELECT payee AS parent, narration AS leaf ORDER BY parent, leaf",
    // An unclosed call: the engine reports it.
    "SELECT parent(account",
  ])("leaves %p as written", (query) => {
    expect(withStockParentLeaf(query)).toBe(query);
  });
});

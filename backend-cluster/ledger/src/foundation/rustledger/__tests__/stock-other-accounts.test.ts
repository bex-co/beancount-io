import type { DirectiveJson, QueryResult } from "@rustledger/wasm";
import {
  idPattern,
  otherAccountsError,
  repeatedAccountsOf,
  withStockOtherAccounts,
} from "../stock-other-accounts";

/**
 * w31-routine/304: the engine leaves every posting to a row's own account out of
 * `other_accounts` and, on the default table, lists the others once per
 * posting. The answers are pinned against stock beanquery by the BQL oracle
 * (`scripts/bql-oracle/`, `source: w31-routine/304`); these pin the rewrite's text,
 * the cells it fills and the reads it refuses.
 */
const transaction = (...accounts: string[]) =>
  ({
    type: "transaction",
    date: "2026-01-02",
    flag: "*",
    tags: [],
    links: [],
    postings: accounts.map((account) => ({ account })),
  }) as unknown as DirectiveJson;

const DIRECTIVES = [
  {
    type: "open",
    date: "2026-01-01",
    account: "Assets:Broker",
    currencies: [],
  },
  transaction("Assets:Broker", "Assets:Bank"),
  transaction("Assets:Broker", "Assets:Broker"),
  transaction("Assets:Broker", "Expenses:Fees", "Assets:Broker"),
  transaction("Expenses:Food", "Expenses:Food", "Assets:Cash", "Assets:Cash"),
] as DirectiveJson[];

const REPEATS = repeatedAccountsOf(DIRECTIVES);
const NO_REPEATS = repeatedAccountsOf(DIRECTIVES.slice(0, 2));
const rewrite = (query: string) =>
  withStockOtherAccounts(query, () => REPEATS).query;

/** The rewrite's test for a posting to `account` of the transactions `ids`. */
const posting = (account: string, ids: string) =>
  `coalesce((1 / int(account != '${account}')) = 0, str(id) ~ '${ids}')`;

describe("repeatedAccountsOf", () => {
  it("counts the accounts of each transaction that names one twice, by its index", () => {
    expect([...REPEATS.byId].map(([id, counts]) => [id, [...counts]])).toEqual([
      [2, [["Assets:Broker", 2]]],
      [
        3,
        [
          ["Assets:Broker", 2],
          ["Expenses:Fees", 1],
        ],
      ],
      [
        4,
        [
          ["Expenses:Food", 2],
          ["Assets:Cash", 2],
        ],
      ],
    ]);
    expect([...REPEATS.byAccount]).toEqual([
      ["Assets:Broker", [2, 3]],
      ["Expenses:Food", [4]],
      ["Assets:Cash", [4]],
    ]);
    expect(NO_REPEATS.byId.size).toBe(0);
  });
});

describe("idPattern", () => {
  it.each([
    [[7], "^7$"],
    [[2, 3], "^[23]$"],
    [[4, 45, 46, 512], "^(?:4(?:[56])?|512)$"],
    [[10, 11, 12, 20, 205], "^(?:1[012]|20(?:5)?)$"],
  ])("%j reads %s", (ids, pattern) => {
    expect(idPattern(ids)).toBe(pattern);
  });

  it("matches exactly the ids it was given", () => {
    const ids = [0, 3, 30, 31, 300, 1234, 1240, 9999, 10000];
    const pattern = new RegExp(idPattern(ids));
    for (let id = 0; id <= 10001; id += 1) {
      expect([id, pattern.test(String(id))]).toEqual([id, ids.includes(id)]);
    }
  });
});

describe("withStockOtherAccounts", () => {
  it.each([
    [
      "SELECT date, account WHERE 'Assets:Broker' IN other_accounts",
      `SELECT date, account WHERE ('Assets:Broker' IN other_accounts OR ${posting("Assets:Broker", "^[23]$")})`,
    ],
    [
      "SELECT date WHERE 'Assets:Broker' NOT IN other_accounts AND year = 2026",
      `SELECT date WHERE NOT ('Assets:Broker' IN other_accounts OR ${posting("Assets:Broker", "^[23]$")}) AND year = 2026`,
    ],
    [
      "SELECT count(*) FROM (SELECT * FROM #postings WHERE 'Assets:Cash' IN other_accounts)",
      `SELECT count(*) FROM (SELECT * FROM #postings WHERE ('Assets:Cash' IN other_accounts OR ${posting("Assets:Cash", "^4$")}))`,
    ],
    // The default table repeats members, FROM #postings does not.
    [
      "SELECT length(other_accounts) WHERE account = 'Assets:Broker'",
      `SELECT int(length(other_accounts) - 1 * int(${posting("Expenses:Fees", "^3$")}) + 1 * int(${posting("Assets:Broker", "^[23]$")})) WHERE account = 'Assets:Broker'`,
    ],
    [
      "SELECT account FROM #postings WHERE length(other_accounts) = 0",
      `SELECT account FROM #postings WHERE int(length(other_accounts) + 1 * int(${posting("Assets:Broker", "^[23]$")} OR ${posting("Expenses:Food", "^4$")} OR ${posting("Assets:Cash", "^4$")})) = 0`,
    ],
    // A plain column gets the hidden id and account before its first clause.
    [
      "SELECT date, other_accounts AS o WHERE year = 2026 LIMIT 5",
      "SELECT date, other_accounts AS o, id, account WHERE year = 2026 LIMIT 5",
    ],
    [
      "SELECT account, other_accounts FROM #postings",
      "SELECT account, other_accounts, id, account FROM #postings",
    ],
    ["SELECT other_accounts", "SELECT other_accounts, id, account"],
    // Parenthesized, negated, and literal-first postings FROM filters (w31-routine/513).
    [
      "SELECT date, account, other_accounts FROM (year = 2026) WHERE account = 'Assets:Broker'",
      "SELECT date, account, other_accounts, id, account FROM (year = 2026) WHERE account = 'Assets:Broker'",
    ],
    [
      "SELECT date, account, other_accounts FROM ((year = 2026)) WHERE account = 'Assets:Broker'",
      "SELECT date, account, other_accounts, id, account FROM ((year = 2026)) WHERE account = 'Assets:Broker'",
    ],
    [
      "SELECT date, account, other_accounts FROM (payee >= 'A' AND payee <= 'Z') WHERE account = 'Assets:Broker'",
      "SELECT date, account, other_accounts, id, account FROM (payee >= 'A' AND payee <= 'Z') WHERE account = 'Assets:Broker'",
    ],
    [
      "SELECT date, account, other_accounts FROM NOT flag = '!' WHERE account = 'Assets:Broker'",
      "SELECT date, account, other_accounts, id, account FROM NOT flag = '!' WHERE account = 'Assets:Broker'",
    ],
    [
      "SELECT date, account, other_accounts FROM NOT (payee >= 'A' AND payee <= 'Z') WHERE account = 'Assets:Broker'",
      "SELECT date, account, other_accounts, id, account FROM NOT (payee >= 'A' AND payee <= 'Z') WHERE account = 'Assets:Broker'",
    ],
    [
      "SELECT date, account, other_accounts FROM 'Assets:Cash' IN accounts WHERE account = 'Assets:Broker'",
      "SELECT date, account, other_accounts, id, account FROM 'Assets:Cash' IN accounts WHERE account = 'Assets:Broker'",
    ],
    [
      "SELECT date, account, other_accounts FROM 2026 = year WHERE account = 'Assets:Broker'",
      "SELECT date, account, other_accounts, id, account FROM 2026 = year WHERE account = 'Assets:Broker'",
    ],
    // Postings FROM filters starting with dual table/column `accounts` (w31-routine/590).
    [
      "SELECT date, account, other_accounts FROM accounts AND flag = '*' WHERE account = 'Assets:Broker'",
      "SELECT date, account, other_accounts, id, account FROM accounts AND flag = '*' WHERE account = 'Assets:Broker'",
    ],
    [
      "SELECT date, account, other_accounts FROM accounts OR year = 2026 WHERE account = 'Assets:Broker'",
      "SELECT date, account, other_accounts, id, account FROM accounts OR year = 2026 WHERE account = 'Assets:Broker'",
    ],
    // A parenthesized FROM filter naming other_accounts stays in the owning scope's own.
    [
      "SELECT date FROM ('Assets:Cash' IN other_accounts)",
      `SELECT date FROM (('Assets:Cash' IN other_accounts OR ${posting("Assets:Cash", "^4$")}))`,
    ],
    // An account no transaction names twice is answered by the engine.
    [
      "SELECT date WHERE 'Assets:Bank' IN other_accounts",
      "SELECT date WHERE 'Assets:Bank' IN other_accounts",
    ],
    // A subquery's plain column passes through when nothing reads it.
    [
      "SELECT date FROM (SELECT date, other_accounts FROM #postings)",
      "SELECT date FROM (SELECT date, other_accounts FROM #postings)",
    ],
    // Other tables have no other_accounts.
    [
      "SELECT date FROM #entries WHERE 'Assets:Broker' IN accounts",
      "SELECT date FROM #entries WHERE 'Assets:Broker' IN accounts",
    ],
    // w31-routine/544: clause-keyword aliases before other_accounts do not truncate selectListEnd.
    [
      "SELECT account AS from, other_accounts FROM #postings",
      "SELECT account AS from, other_accounts, id, account FROM #postings",
    ],
    [
      "SELECT account AS select, other_accounts FROM #postings WHERE year = 2026",
      "SELECT account AS select, other_accounts, id, account FROM #postings WHERE year = 2026",
    ],
    [
      "SELECT other_accounts AS from FROM #postings",
      "SELECT other_accounts AS from, id, account FROM #postings",
    ],
    // w31-routine/589: 2nd+ ORDER BY keys naming a safe column or expression
    // still rewrite with the hidden columns.
    [
      "SELECT date, other_accounts ORDER BY date, 1",
      "SELECT date, other_accounts, id, account ORDER BY date, 1",
    ],
    [
      "SELECT date, other_accounts ORDER BY date, 1 + 0",
      "SELECT date, other_accounts, id, account ORDER BY date, 1 + 0",
    ],
    [
      "SELECT date, other_accounts ORDER BY date, 3 + 0",
      "SELECT date, other_accounts, id, account ORDER BY date, 3 + 0",
    ],
    [
      "SELECT date, other_accounts ORDER BY date, narration",
      "SELECT date, other_accounts, id, account ORDER BY date, narration",
    ],
    // w31-routine/614: base-column predicates in WHERE, duplicate AS
    // declarations, and non-alias ORDER BY expressions do not read the alias.
    [
      "SELECT date, other_accounts AS account WHERE account = 'Assets:Broker' LIMIT 2",
      "SELECT date, other_accounts AS account, id, account WHERE account = 'Assets:Broker' LIMIT 2",
    ],
    [
      "SELECT date AS o, other_accounts AS o FROM #postings",
      "SELECT date AS o, other_accounts AS o, id, account FROM #postings",
    ],
    [
      "SELECT other_accounts AS o, date AS o FROM #postings",
      "SELECT other_accounts AS o, date AS o, id, account FROM #postings",
    ],
    [
      "SELECT date, other_accounts AS account WHERE account = 'Assets:Broker' ORDER BY upper(account)",
      "SELECT date, other_accounts AS account, id, account WHERE account = 'Assets:Broker' ORDER BY upper(account)",
    ],
    [
      "SELECT date, other_accounts AS desc ORDER BY date DESC",
      "SELECT date, other_accounts AS desc, id, account ORDER BY date DESC",
    ],
  ])("%s", (query, expected) => {
    expect(rewrite(query)).toBe(expected);
  });

  it("leaves every query as written when no transaction names an account twice", () => {
    for (const query of [
      "SELECT date WHERE 'Assets:Broker' IN other_accounts",
      "SELECT length(other_accounts)",
      "SELECT account, other_accounts",
    ]) {
      const { query: out, finish } = withStockOtherAccounts(
        query,
        () => NO_REPEATS,
      );
      expect(out).toBe(query);
      const result = { columns: ["a"], rows: [["x"]], errors: [] };
      expect(finish(result)).toBe(result);
    }
  });

  it("reads the transactions only when the query reads the column", () => {
    const repeats = jest.fn(() => REPEATS);
    withStockOtherAccounts("SELECT date, account WHERE year = 2026", repeats);
    withStockOtherAccounts("SELECT count(*) GROUP BY account", repeats);
    withStockOtherAccounts("SELECT * WHERE year = 2026", repeats);
    expect(repeats).not.toHaveBeenCalled();
  });

  it("fills a plain column from the hidden id and account and drops them", () => {
    const { finish } = withStockOtherAccounts(
      "SELECT date, other_accounts",
      () => REPEATS,
    );
    const engine: QueryResult = {
      columns: ["date", "other_accounts", "id", "account"],
      rows: [
        ["2026-01-02", ["Assets:Bank"], 1, "Assets:Broker"],
        ["2026-01-02", [], 2, "Assets:Broker"],
        ["2026-01-02", ["Expenses:Fees"], 3, "Assets:Broker"],
        ["2026-01-02", ["Assets:Broker", "Assets:Broker"], 3, "Expenses:Fees"],
        ["2026-01-02", ["Expenses:Food", "Expenses:Food"], 4, "Assets:Cash"],
      ],
      errors: [],
    };
    expect(finish(engine)).toEqual({
      columns: ["date", "other_accounts"],
      rows: [
        ["2026-01-02", ["Assets:Bank"]],
        ["2026-01-02", ["Assets:Broker"]],
        ["2026-01-02", ["Assets:Broker", "Expenses:Fees"]],
        ["2026-01-02", ["Assets:Broker"]],
        ["2026-01-02", ["Assets:Cash", "Expenses:Food"]],
      ],
      errors: [],
    });
  });

  it("fills a * over #postings from its own id, account and other_accounts", () => {
    const { query, finish } = withStockOtherAccounts(
      "SELECT * FROM #postings",
      () => REPEATS,
    );
    expect(query).toBe("SELECT * FROM #postings");
    const engine: QueryResult = {
      columns: ["id", "account", "other_accounts"],
      rows: [
        [2, "Assets:Broker", []],
        [3, "Expenses:Fees", ["Assets:Broker"]],
      ],
      errors: [],
    };
    expect(finish(engine).rows).toEqual([
      [2, "Assets:Broker", ["Assets:Broker"]],
      [3, "Expenses:Fees", ["Assets:Broker"]],
    ]);
  });

  it("returns an answer without the hidden columns as it is", () => {
    const { finish } = withStockOtherAccounts(
      "SELECT other_accounts",
      () => REPEATS,
    );
    const engine: QueryResult = {
      columns: ["other_accounts"],
      rows: [[[]]],
      errors: [],
    };
    expect(finish(engine)).toBe(engine);
  });
});

describe("otherAccountsError", () => {
  it.each([
    "SELECT date, account, joinstr(other_accounts)",
    "SELECT findfirst('Assets', other_accounts)",
    "SELECT other_accounts, count(*) GROUP BY other_accounts",
    "SELECT DISTINCT other_accounts",
    "SELECT account, other_accounts ORDER BY other_accounts",
    "SELECT account, other_accounts ORDER BY 2",
    // An ordinal past the list would sort by the hidden id.
    "SELECT account, other_accounts ORDER BY 3",
    // w31-routine/589: 2nd+ ORDER BY ordinals naming other_accounts or past
    // the visible SELECT width are refused consistently with 1st ordinals.
    "SELECT date, other_accounts ORDER BY date, 2",
    "SELECT date, other_accounts ORDER BY date, 3",
    "SELECT date, other_accounts ORDER BY date, 4",
    "SELECT date, other_accounts ORDER BY date DESC, 2 ASC",
    "SELECT date, other_accounts ORDER BY date, account, 3 DESC LIMIT 4",
    "SELECT account, other_accounts AS o ORDER BY o",
    "SELECT account, other_accounts, count(*) GROUP BY account",
    "SELECT * , other_accounts FROM #postings",
    "SELECT account IN other_accounts",
    "SELECT count(*) FROM (SELECT other_accounts FROM #postings) WHERE 'A' IN other_accounts",
    "SELECT count(*) FROM ((SELECT other_accounts FROM #postings)) WHERE 'A' IN other_accounts",
    "SELECT o FROM (SELECT other_accounts AS o FROM #postings)",
    "SELECT * FROM (SELECT date, other_accounts FROM #postings)",
    "SELECT count(*) FROM (SELECT DISTINCT other_accounts FROM #postings)",
    "SELECT joinstr(other_accounts) FROM (year = 2026)",
    "SELECT joinstr(other_accounts) FROM NOT flag = '!'",
    "SELECT joinstr(other_accounts) FROM 2026 = year",
    "SELECT payee AS account, 'Assets:Broker' IN other_accounts",
    "SELECT count(*) FROM other_accounts;",
    // w31-routine/614: post-SELECT alias reads, subquery alias propagation
    // (respecting last-wins + wildcard), and SELECT * FROM #postings ORDER BY 18.
    "SELECT date, other_accounts AS account ORDER BY account",
    "SELECT date, other_accounts AS account ORDER BY (account) DESC",
    "SELECT date AS o, other_accounts AS o ORDER BY o",
    "SELECT other_accounts AS o, date AS o ORDER BY o",
    "SELECT date FROM (SELECT date, other_accounts AS o FROM #postings) WHERE o IS NOT NULL",
    "SELECT o FROM (SELECT date AS o, other_accounts AS o FROM #postings)",
    "SELECT * FROM (SELECT other_accounts AS o, date AS o FROM #postings)",
    "SELECT x FROM (SELECT o AS x FROM (SELECT other_accounts AS o FROM #postings))",
    "SELECT * FROM #postings ORDER BY 18",
    "SELECT * FROM #postings ORDER BY 18 DESC",
    "SELECT *, date FROM #postings ORDER BY 18",
    "SELECT date, * FROM #postings ORDER BY 19",
    "SELECT * FROM (SELECT * FROM #postings) ORDER BY 18",
  ])("refuses %s", (query) => {
    const error = otherAccountsError(query, () => REPEATS);
    expect(error?.errors[0]?.message).toContain(
      "other_accounts is not supported in this form on this ledger",
    );
    expect(error?.errors[0]?.message).toContain(
      "'Assets:Cash' IN other_accounts",
    );
  });

  it.each([
    "SELECT date, account, other_accounts",
    "SELECT account, other_accounts AS o ORDER BY account DESC LIMIT 2",
    "SELECT date, other_accounts ORDER BY date, 1",
    "SELECT date, other_accounts ORDER BY date, 1 + 0",
    "SELECT date, other_accounts ORDER BY date, 2 + 0",
    "SELECT date, other_accounts ORDER BY date, 3 + 0",
    "SELECT date, other_accounts ORDER BY date, narration",
    "SELECT date, account, other_accounts FROM (year = 2026) WHERE account = 'Assets:Broker'",
    "SELECT date, account, other_accounts FROM ((year = 2026))",
    "SELECT date, account, other_accounts FROM (payee >= 'A' AND payee <= 'Z')",
    "SELECT date, account, other_accounts FROM NOT flag = '!'",
    "SELECT date, account, other_accounts FROM 'Assets:Cash' IN accounts",
    "SELECT date, account, other_accounts FROM 2026 = year",
    "SELECT date FROM ('Assets:Cash' IN other_accounts)",
    "SELECT date WHERE 'Assets:Broker' NOT IN other_accounts",
    "SELECT length(other_accounts) AS n, count(*) GROUP BY n",
    "SELECT * FROM #postings",
    "SELECT * FROM #postings ORDER BY 1",
    "SELECT *, date FROM #postings ORDER BY 32",
    "SELECT date, * FROM #postings ORDER BY 18",
    "SELECT date, other_accounts AS account WHERE account = 'Assets:Broker' LIMIT 2",
    "SELECT date AS o, other_accounts AS o FROM #postings",
    "SELECT date FROM (SELECT date, other_accounts AS o FROM #postings)",
    "SELECT o FROM (SELECT other_accounts AS o, date AS o FROM #postings)",
    "SELECT date FROM (SELECT date, other_accounts FROM #postings)",
    "SELECT date, findfirst('Assets', other_accounts) FROM #entries",
  ])("answers %s", (query) => {
    expect(otherAccountsError(query, () => REPEATS)).toBeUndefined();
  });

  it("refuses nothing on a ledger whose transactions name each account once", () => {
    expect(
      otherAccountsError("SELECT joinstr(other_accounts)", () => NO_REPEATS),
    ).toBeUndefined();
  });
});

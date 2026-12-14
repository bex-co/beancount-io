import type { DirectiveJson, QueryResult } from "@rustledger/wasm";
import { repeatedAccountsOf } from "../stock-other-accounts";
import {
  postingAccountsError,
  withStockPostingAccounts,
} from "../stock-posting-accounts";

/**
 * w31-routine/352: the engine's default table lists a posting's `accounts` once per
 * posting of its transaction. The answers are pinned against stock beanquery
 * by the BQL oracle (`scripts/bql-oracle/`, `source: w31-routine/352`); these pin the
 * rewrite's text, the cells and rows it fixes, and the reads it refuses.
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
  withStockPostingAccounts(query, () => REPEATS).query;

/** `length(accounts)` less the repeats of transactions 2 and 3 (one each) and 4 (two). */
const LENGTH =
  "int(length(accounts) - 1 * int(str(id) ~ '^[23]$') - 2 * int(str(id) ~ '^4$'))";

const answer = (columns: string[], rows: unknown[][]): QueryResult =>
  ({ columns, rows, errors: [] }) as unknown as QueryResult;

describe("withStockPostingAccounts", () => {
  it.each([
    [
      "SELECT date, length(accounts) AS n WHERE year = 2026",
      `SELECT date, ${LENGTH} AS n WHERE year = 2026`,
    ],
    [
      "SELECT count(*) FROM year = 2026 WHERE LENGTH( accounts ) > 2",
      `SELECT count(*) FROM year = 2026 WHERE ${LENGTH} > 2`,
    ],
    // Parenthesized, negated, and literal-first postings FROM filters (w31-routine/513).
    [
      "SELECT date, length(accounts) FROM (year = 2026) WHERE account = 'Assets:Broker'",
      `SELECT date, ${LENGTH} FROM (year = 2026) WHERE account = 'Assets:Broker'`,
    ],
    [
      "SELECT date, length(accounts) FROM ((year = 2026)) WHERE account = 'Assets:Broker'",
      `SELECT date, ${LENGTH} FROM ((year = 2026)) WHERE account = 'Assets:Broker'`,
    ],
    [
      "SELECT date, length(accounts) FROM (payee >= 'A' AND payee <= 'Z')",
      `SELECT date, ${LENGTH} FROM (payee >= 'A' AND payee <= 'Z')`,
    ],
    [
      "SELECT date, length(accounts) FROM NOT flag = '!'",
      `SELECT date, ${LENGTH} FROM NOT flag = '!'`,
    ],
    [
      "SELECT date, length(accounts) FROM NOT (payee >= 'A' AND payee <= 'Z')",
      `SELECT date, ${LENGTH} FROM NOT (payee >= 'A' AND payee <= 'Z')`,
    ],
    [
      "SELECT date, length(accounts) FROM 'Assets:Cash' IN accounts",
      `SELECT date, ${LENGTH} FROM 'Assets:Cash' IN accounts`,
    ],
    [
      "SELECT date, length(accounts) FROM 2026 = year",
      `SELECT date, ${LENGTH} FROM 2026 = year`,
    ],
    [
      "SELECT date, length(accounts) FROM TRUE AND year = 2026",
      `SELECT date, ${LENGTH} FROM TRUE AND year = 2026`,
    ],
    // Postings FROM filters starting with dual table/column `accounts` (w31-routine/590).
    [
      "SELECT date, length(accounts) FROM accounts AND flag = '*'",
      `SELECT date, ${LENGTH} FROM accounts AND flag = '*'`,
    ],
    [
      "SELECT date, length(accounts) FROM accounts OR year = 2026",
      `SELECT date, ${LENGTH} FROM accounts OR year = 2026`,
    ],
    [
      "SELECT date, length(accounts) FROM flag = '*' AND accounts",
      `SELECT date, ${LENGTH} FROM flag = '*' AND accounts`,
    ],
    [
      "SELECT date, length(accounts) FROM accounts IS NOT NULL",
      `SELECT date, ${LENGTH} FROM accounts IS NOT NULL`,
    ],
    [
      "SELECT count(*) FROM (SELECT length(accounts) AS n) WHERE n = 2",
      `SELECT count(*) FROM (SELECT ${LENGTH} AS n) WHERE n = 2`,
    ],
    // DISTINCT keeps alike rows once after the fill, so its LIMIT moves there.
    [
      "SELECT DISTINCT accounts WHERE year = 2026 LIMIT 3",
      "SELECT DISTINCT accounts WHERE year = 2026 ",
    ],
    // w31-routine/544: AS limit does not hijack limitOf or refuse the query.
    [
      "SELECT DISTINCT account AS limit, accounts WHERE year = 2026 LIMIT 3",
      "SELECT DISTINCT account AS limit, accounts WHERE year = 2026 ",
    ],
    [
      "SELECT DISTINCT account AS limit, accounts",
      "SELECT DISTINCT account AS limit, accounts",
    ],
    // A plain column is filled from the engine's own cell.
    [
      "SELECT date, accounts ORDER BY date LIMIT 3",
      "SELECT date, accounts ORDER BY date LIMIT 3",
    ],
    // A membership test reads the members alike, repeated or not.
    [
      "SELECT date WHERE 'Assets:Broker' IN accounts",
      "SELECT date WHERE 'Assets:Broker' IN accounts",
    ],
    [
      "SELECT date WHERE account NOT IN accounts",
      "SELECT date WHERE account NOT IN accounts",
    ],
    // #postings and #entries list each account once.
    [
      "SELECT length(accounts) FROM #postings",
      "SELECT length(accounts) FROM #postings",
    ],
    [
      "SELECT length(accounts) FROM #entries",
      "SELECT length(accounts) FROM #entries",
    ],
  ])("%s", (query, expected) => {
    expect(rewrite(query)).toBe(expected);
  });

  it("leaves every query as written when no transaction names an account twice", () => {
    for (const query of [
      "SELECT length(accounts)",
      "SELECT account, accounts",
      "SELECT DISTINCT accounts LIMIT 2",
    ]) {
      const { query: out, finish } = withStockPostingAccounts(
        query,
        () => NO_REPEATS,
      );
      expect(out).toBe(query);
      const result = answer(["accounts"], [[["A", "A"]]]);
      expect(finish(result)).toBe(result);
    }
  });

  it("reads the transactions only when the query reads the column", () => {
    const repeats = jest.fn(() => REPEATS);
    for (const query of [
      "SELECT date, account WHERE year = 2026",
      "SELECT date WHERE 'Assets:Cash' IN accounts",
      "SELECT joinstr(other_accounts)",
      "SELECT accounts FROM #postings",
      "SELECT * WHERE year = 2026",
    ]) {
      withStockPostingAccounts(query, repeats);
    }
    expect(repeats).not.toHaveBeenCalled();
  });

  it("lists each member of a plain column once, in name order", () => {
    const { finish } = withStockPostingAccounts(
      "SELECT date, accounts AS a, account",
      () => REPEATS,
    );
    expect(
      finish(
        answer(
          ["date", "a", "account"],
          [
            ["2026-01-02", ["Assets:Broker", "Assets:Broker"], "Assets:Broker"],
            [
              "2026-01-02",
              ["Expenses:Food", "Expenses:Food", "Assets:Cash", "Assets:Cash"],
              "Assets:Cash",
            ],
            ["2026-01-02", ["Assets:Broker", "Assets:Bank"], "Assets:Bank"],
            ["2026-01-02", null, "Assets:Bank"],
          ],
        ),
      ).rows,
    ).toEqual([
      ["2026-01-02", ["Assets:Broker"], "Assets:Broker"],
      ["2026-01-02", ["Assets:Cash", "Expenses:Food"], "Assets:Cash"],
      ["2026-01-02", ["Assets:Bank", "Assets:Broker"], "Assets:Bank"],
      ["2026-01-02", null, "Assets:Bank"],
    ]);
  });

  it("keeps alike DISTINCT rows once, the first, and then applies the LIMIT", () => {
    const { finish } = withStockPostingAccounts(
      "SELECT DISTINCT accounts LIMIT 2",
      () => REPEATS,
    );
    expect(
      finish(
        answer(
          ["accounts"],
          [
            [["Expenses:Food", "Expenses:Food", "Assets:Cash", "Assets:Cash"]],
            [["Expenses:Food", "Assets:Cash"]],
            [["Assets:Broker", "Assets:Broker"]],
            [["Assets:Broker"]],
            [["Assets:Bank", "Assets:Broker"]],
          ],
        ),
      ).rows,
    ).toEqual([[["Assets:Cash", "Expenses:Food"]], [["Assets:Broker"]]]);
  });

  it("deduplicates plain accounts under parenthesized, negated, and literal-first FROM filters", () => {
    for (const from of [
      "(year = 2026)",
      "((year = 2026))",
      "(payee >= 'A' AND payee <= 'Z')",
      "NOT flag = '!'",
      "'Assets:Cash' IN accounts",
      "2026 = year",
      "accounts AND flag = '*'",
      "accounts OR year = 2026",
      "flag = '*' AND accounts",
      "accounts IS NOT NULL",
    ]) {
      const { finish } = withStockPostingAccounts(
        `SELECT date, accounts FROM ${from}`,
        () => REPEATS,
      );
      expect(
        finish(
          answer(
            ["date", "accounts"],
            [["2026-01-02", ["Assets:Broker", "Assets:Broker", "Assets:Cash"]]],
          ),
        ).rows,
      ).toEqual([["2026-01-02", ["Assets:Broker", "Assets:Cash"]]]);
    }
  });

  it("keeps the rows of a query without DISTINCT that read alike", () => {
    const { finish } = withStockPostingAccounts(
      "SELECT accounts",
      () => REPEATS,
    );
    expect(
      finish(
        answer(
          ["accounts"],
          [[["Assets:Broker", "Assets:Broker"]], [["Assets:Broker"]]],
        ),
      ).rows,
    ).toEqual([[["Assets:Broker"]], [["Assets:Broker"]]]);
  });
});

describe("postingAccountsError", () => {
  it.each([
    "SELECT joinstr(accounts)",
    "SELECT findfirst('Assets', accounts)",
    "SELECT str(accounts)",
    "SELECT date WHERE accounts = accounts",
    "SELECT date, accounts ORDER BY accounts",
    "SELECT date, accounts ORDER BY 2",
    // w31-routine/589: 2nd+ ORDER BY ordinals naming accounts or past the
    // visible SELECT width are refused consistently with 1st ordinals.
    "SELECT date, accounts ORDER BY date, 2",
    "SELECT date, accounts ORDER BY date, 3",
    "SELECT date, accounts ORDER BY date DESC, 2 ASC",
    "SELECT date, accounts ORDER BY date, account, 3 DESC LIMIT 4",
    "SELECT date, accounts AS a ORDER BY a",
    "SELECT date, Accounts, count(*) GROUP BY date",
    "SELECT *, accounts",
    "SELECT accounts FROM (SELECT accounts WHERE year = 2026)",
    "SELECT accounts FROM ((SELECT accounts WHERE year = 2026))",
    "SELECT length(accounts) FROM (SELECT accounts)",
    "SELECT a FROM (SELECT accounts AS a)",
    "SELECT * FROM (SELECT date, accounts)",
    "SELECT count(*) FROM (SELECT DISTINCT accounts)",
    "SELECT joinstr(accounts) FROM (year = 2026)",
    "SELECT joinstr(accounts) FROM NOT flag = '!'",
    "SELECT joinstr(accounts) FROM 2026 = year",
    "SELECT joinstr(accounts) FROM accounts AND flag = '*'",
    "SELECT date FROM accounts = accounts",
    "SELECT date FROM (accounts) = (accounts)",
    "SELECT date FROM joinstr(accounts) ~ 'Broker'",
    "SELECT date WHERE str(accounts) ~ 'Broker'",
    "SELECT date WHERE accounts != accounts",
    "SELECT date WHERE flag = '*' AND accounts = accounts",
    "SELECT date WHERE flag = '*' AND joinstr(accounts) = 'x'",
    "SELECT date WHERE accounts IN ('Assets:Broker')",
    "SELECT date WHERE accounts NOT IN ('Assets:Broker')",
    "SELECT date WHERE (accounts) IN ('Assets:Broker')",
    "SELECT date, accounts FROM accounts AND flag = '*' ORDER BY accounts",
    "SELECT payee AS id, length(accounts)",
    // w31-routine/614: post-SELECT alias reads and subquery alias propagation.
    "SELECT date, accounts AS account ORDER BY account",
    "SELECT date, accounts AS account ORDER BY (account) DESC",
    "SELECT date AS a, accounts AS a ORDER BY a",
    "SELECT accounts AS a, date AS a ORDER BY a",
    "SELECT a FROM (SELECT date AS a, accounts AS a)",
    "SELECT * FROM (SELECT accounts AS a, date AS a)",
    "SELECT b FROM (SELECT a AS b FROM (SELECT accounts AS a))",
  ])("refuses %s", (query) => {
    const error = postingAccountsError(query, () => REPEATS);
    expect(error?.errors[0]?.message).toContain(
      "accounts is not supported in this form on this ledger",
    );
    expect(error?.errors[0]?.message).toContain("FROM #postings");
  });

  it.each([
    "SELECT date, account, accounts",
    "SELECT date, account, accounts FROM (year = 2026)",
    "SELECT date, account, accounts FROM ((year = 2026))",
    "SELECT date, account, accounts FROM (payee >= 'A' AND payee <= 'Z')",
    "SELECT date, account, accounts FROM NOT flag = '!'",
    "SELECT date, account, accounts FROM 'Assets:Cash' IN accounts",
    "SELECT date, account, accounts FROM 2026 = year",
    // Boolean/nullness filter checks over `accounts` are duplicate-invariant (w31-routine/590).
    "SELECT count(*) FROM accounts AND flag = '*' WHERE cost_label = ''",
    "SELECT count(*) FROM flag = '*' AND accounts WHERE cost_label = ''",
    "SELECT count(*) FROM accounts OR year = 2026 WHERE cost_label = ''",
    "SELECT count(*) FROM accounts IS NOT NULL",
    "SELECT count(*) FROM accounts IS NULL",
    "SELECT date, account, accounts FROM accounts AND flag = '*'",
    "SELECT date, account, accounts, length(accounts) FROM accounts AND flag = '*'",
    "SELECT date FROM (accounts) AND flag = '*'",
    "SELECT date FROM (accounts AND flag = '*')",
    "SELECT date FROM (flag = '*' AND accounts)",
    "SELECT date WHERE accounts AND flag = '*'",
    "SELECT date WHERE NOT accounts",
    "SELECT date WHERE accounts IS NOT NULL",
    "SELECT date, accounts AS a WHERE year = 2026 ORDER BY date DESC LIMIT 2",
    // w31-routine/614: base-column WHERE predicates, duplicate AS declarations,
    // non-alias ORDER BY calls, and last-wins shadowed subquery aliases answer.
    "SELECT date, accounts AS account WHERE account = 'Assets:Broker'",
    "SELECT date AS a, accounts AS a",
    "SELECT accounts AS a, date AS a",
    "SELECT date, accounts AS account WHERE account = 'Assets:Broker' ORDER BY upper(account)",
    "SELECT date, accounts AS desc ORDER BY date DESC",
    "SELECT date FROM (SELECT date, accounts AS a)",
    "SELECT a FROM (SELECT accounts AS a, date AS a)",
    "SELECT count(*) FROM (SELECT date, accounts AS a) WHERE 'Assets:Cash' IN a",
    "SELECT date, accounts ORDER BY date, 1",
    "SELECT date, accounts ORDER BY date, 1 + 0",
    "SELECT date, accounts ORDER BY date, 2 + 0",
    "SELECT date, accounts ORDER BY date, 3 + 0",
    "SELECT date, accounts ORDER BY date, narration",
    "SELECT DISTINCT date, accounts ORDER BY date LIMIT 3",
    "SELECT date WHERE 'Assets:Cash' IN accounts",
    "SELECT date WHERE account NOT IN accounts",
    "SELECT length(accounts) AS n, count(*) GROUP BY n",
    "SELECT count(*) FROM (SELECT date, accounts) WHERE 'Assets:Cash' IN accounts",
    "SELECT date FROM (SELECT date, accounts)",
    "SELECT joinstr(accounts) FROM #postings",
    "SELECT accounts FROM (SELECT accounts FROM #postings)",
    "SELECT joinstr(accounts) FROM #entries",
    "SELECT joinstr(other_accounts)",
  ])("answers %s", (query) => {
    expect(postingAccountsError(query, () => REPEATS)).toBeUndefined();
  });

  it("refuses nothing on a ledger whose transactions name each account once", () => {
    expect(
      postingAccountsError("SELECT joinstr(accounts)", () => NO_REPEATS),
    ).toBeUndefined();
  });
});

import type { DirectiveJson, QueryResult } from "@rustledger/wasm";
import {
  entryAccountsError,
  entryAccountsOf,
  withStockEntryAccounts,
} from "../entry-accounts";

/**
 * w31-routine/249: the engine reads `accounts` on `#entries` only for a transaction.
 * The answers are pinned against stock beanquery by the BQL oracle
 * (`scripts/bql-oracle/`, `source: w31-routine/249`); these pin the rewrite's text,
 * the cells it fills and the reads it refuses.
 */
const DIRECTIVES = [
  { type: "open", date: "2026-01-01", account: "Assets:Cash", currencies: [] },
  { type: "commodity", date: "2026-01-01", currency: "USD" },
  {
    type: "transaction",
    date: "2026-01-02",
    flag: "*",
    tags: [],
    links: [],
    postings: [],
  },
  {
    type: "balance",
    date: "2026-01-03",
    account: "Assets:Cash",
    amount: { number: "1", currency: "USD" },
  },
  {
    type: "pad",
    date: "2026-01-04",
    account: "Assets:Cash",
    source_account: "Equity:Opening",
  },
  { type: "note", date: "2026-01-05", account: "Assets:Bank", comment: "n" },
  { type: "close", date: "2026-01-06", account: "Assets:Bank" },
] as DirectiveJson[];

const ACCOUNTS = entryAccountsOf(DIRECTIVES);
const rewrite = (query: string) =>
  withStockEntryAccounts(query, () => ACCOUNTS).query;

describe("entryAccountsOf", () => {
  it("reads stock's accounts of every entry but a transaction, by its index", () => {
    expect([...ACCOUNTS.byId]).toEqual([
      [0, ["Assets:Cash"]],
      [3, ["Assets:Cash"]],
      [4, ["Assets:Cash", "Equity:Opening"]],
      [5, ["Assets:Bank"]],
      [6, ["Assets:Bank"]],
    ]);
    expect(ACCOUNTS.byAccount.get("Assets:Cash")).toEqual([0, 3, 4]);
    expect(ACCOUNTS.byAccount.get("Equity:Opening")).toEqual([4]);
  });
});

describe("withStockEntryAccounts", () => {
  it.each([
    [
      "SELECT date, type FROM #entries WHERE 'Assets:Cash' IN accounts ORDER BY date",
      "SELECT date, type FROM #entries WHERE ('Assets:Cash' IN accounts OR id IN (0, 3, 4)) ORDER BY date",
    ],
    [
      "SELECT type, count(*) AS n FROM entries WHERE 'Assets:Bank' IN accounts GROUP BY type",
      "SELECT type, count(*) AS n FROM entries WHERE ('Assets:Bank' IN accounts OR id IN (5, 6)) GROUP BY type",
    ],
    [
      "SELECT date FROM #entries WHERE 'Assets:Cash' NOT IN accounts",
      "SELECT date FROM #entries WHERE NOT ('Assets:Cash' IN accounts OR id IN (0, 3, 4))",
    ],
    [
      "SELECT date FROM #entries WHERE NOT 'Assets:Bank' IN accounts AND year = 2026",
      "SELECT date FROM #entries WHERE NOT ('Assets:Bank' IN accounts OR id IN (5, 6)) AND year = 2026",
    ],
    [
      'SELECT date, "Assets:Bank" in accounts AS b FROM #entries',
      'SELECT date, ("Assets:Bank" IN accounts OR id IN (5, 6)) AS b FROM #entries',
    ],
    // A subquery's SELECT is rewritten on its own.
    [
      "SELECT count(*) FROM (SELECT * FROM entries WHERE 'Assets:Bank' IN accounts)",
      "SELECT count(*) FROM (SELECT * FROM entries WHERE ('Assets:Bank' IN accounts OR id IN (5, 6)))",
    ],
    // A plain column gets the hidden id it is filled from.
    [
      "SELECT type, accounts FROM #entries WHERE type != 'transaction' LIMIT 3",
      "SELECT type, accounts, id FROM #entries WHERE type != 'transaction' LIMIT 3",
    ],
    [
      "SELECT accounts AS a, date FROM #entries ORDER BY date",
      "SELECT accounts AS a, date, id FROM #entries ORDER BY date",
    ],
    // `ORDER BY 0` is out of range in stock and in the engine alike, so it
    // is not an ordinal the hidden `id` rescues: the fill still applies.
    [
      "SELECT date, accounts FROM #entries ORDER BY 00",
      "SELECT date, accounts, id FROM #entries ORDER BY 00",
    ],
    [
      "SELECT date, accounts FROM #entries ORDER BY date, 00",
      "SELECT date, accounts, id FROM #entries ORDER BY date, 00",
    ],
    // w31-routine/589: 2nd+ ORDER BY keys that are valid non-tainted ordinals
    // or non-ordinal expressions still rewrite and fill accounts.
    [
      "SELECT date, accounts FROM #entries ORDER BY date, 1",
      "SELECT date, accounts, id FROM #entries ORDER BY date, 1",
    ],
    [
      "SELECT date, accounts FROM #entries ORDER BY date, 1 + 0",
      "SELECT date, accounts, id FROM #entries ORDER BY date, 1 + 0",
    ],
    [
      "SELECT date, accounts FROM #entries ORDER BY date, 2 + 0",
      "SELECT date, accounts, id FROM #entries ORDER BY date, 2 + 0",
    ],
    [
      "SELECT date, accounts FROM #entries ORDER BY date, 3 + 0",
      "SELECT date, accounts, id FROM #entries ORDER BY date, 3 + 0",
    ],
    [
      "SELECT date, accounts FROM #entries ORDER BY date, 2026-01-01",
      "SELECT date, accounts, id FROM #entries ORDER BY date, 2026-01-01",
    ],
    [
      "SELECT date, accounts FROM #entries ORDER BY 2 + 0",
      "SELECT date, accounts, id FROM #entries ORDER BY 2 + 0",
    ],
    [
      "SELECT date, accounts FROM #entries ORDER BY 3 + 0",
      "SELECT date, accounts, id FROM #entries ORDER BY 3 + 0",
    ],
    [
      "SELECT date, accounts FROM #entries ORDER BY 2026-01-01",
      "SELECT date, accounts, id FROM #entries ORDER BY 2026-01-01",
    ],
    [
      "SELECT date, accounts FROM #entries ORDER BY date, narration",
      "SELECT date, accounts, id FROM #entries ORDER BY date, narration",
    ],
    // w31-routine/544: clause-keyword aliases before FROM #entries do not
    // hijack fromAt or hide plain accounts / IN accounts rewrites.
    [
      "SELECT date AS from, accounts FROM #entries WHERE type = 'open' LIMIT 1",
      "SELECT date AS from, accounts, id FROM #entries WHERE type = 'open' LIMIT 1",
    ],
    [
      "SELECT date AS \"from\", accounts FROM #entries WHERE type = 'open' LIMIT 1",
      "SELECT date AS \"from\", accounts, id FROM #entries WHERE type = 'open' LIMIT 1",
    ],
    [
      "SELECT date AS select, accounts FROM #entries WHERE type = 'open' LIMIT 1",
      "SELECT date AS select, accounts, id FROM #entries WHERE type = 'open' LIMIT 1",
    ],
    [
      "SELECT date AS from, type FROM #entries WHERE 'Assets:Cash' IN accounts",
      "SELECT date AS from, type FROM #entries WHERE ('Assets:Cash' IN accounts OR id IN (0, 3, 4))",
    ],
    [
      "SELECT accounts AS from FROM #entries WHERE type = 'open'",
      "SELECT accounts AS from, id FROM #entries WHERE type = 'open'",
    ],
    [
      "SELECT date AS where, accounts FROM #entries WHERE type = 'open'",
      "SELECT date AS where, accounts, id FROM #entries WHERE type = 'open'",
    ],
    // w31-routine/614: base-column predicates in WHERE, other SELECT items,
    // duplicate AS declarations, and ORDER BY direction/call tokens do not
    // read the same-scope accounts alias.
    [
      "SELECT date, accounts AS type FROM #entries WHERE type = 'open'",
      "SELECT date, accounts AS type, id FROM #entries WHERE type = 'open'",
    ],
    [
      "SELECT date AS d, accounts AS d FROM #entries",
      "SELECT date AS d, accounts AS d, id FROM #entries",
    ],
    [
      "SELECT accounts AS d, date AS d FROM #entries",
      "SELECT accounts AS d, date AS d, id FROM #entries",
    ],
    [
      "SELECT accounts AS type, type FROM #entries WHERE type = 'open'",
      "SELECT accounts AS type, type, id FROM #entries WHERE type = 'open'",
    ],
    [
      "SELECT date, accounts AS type FROM #entries ORDER BY upper(type)",
      "SELECT date, accounts AS type, id FROM #entries ORDER BY upper(type)",
    ],
    [
      "SELECT date, accounts AS desc FROM #entries ORDER BY date DESC",
      "SELECT date, accounts AS desc, id FROM #entries ORDER BY date DESC",
    ],
  ])("%s", (query, expected) => {
    expect(rewrite(query)).toBe(expected);
  });

  it.each([
    // An account no other entry names, and the tables the engine reads right.
    "SELECT date FROM #entries WHERE 'Expenses:Food' IN accounts",
    "SELECT accounts FROM #transactions",
    "SELECT account, accounts FROM postings WHERE 'Assets:Cash' IN accounts",
    "SELECT date, account FROM #balances",
    // Only kinds the engine reads as stock does.
    "SELECT accounts FROM #entries WHERE type = 'transaction'",
    "SELECT length(accounts) FROM #entries WHERE year = 2026 AND type IN ('price', 'custom')",
    "SELECT accounts FROM #entries WHERE 'transaction' = type AND 'Assets:Cash' IN accounts",
    // An out-of-range ordinal with no accounts read: the plan leaves the
    // query for the engine, which refuses it as stock does.
    "SELECT date FROM #entries ORDER BY 2",
    // No read of the column.
    "SELECT type, count(*) FROM #entries GROUP BY type",
    "SELECT * FROM #entries",
    "SELECT * FROM #entries ORDER BY 1",
    "SELECT * FROM #entries ORDER BY 15",
    "SELECT *, date FROM #entries ORDER BY 17",
    "SELECT date, * FROM #entries ORDER BY 16",
    "SELECT * FROM #entries WHERE type = 'transaction' ORDER BY 16",
    "SELECT type AS accounts FROM #entries",
    // A parenthesized postings filter is not a subquery over #entries (w31-routine/513).
    "SELECT accounts FROM (year = 2026) WHERE narration IN (SELECT narration FROM #entries)",
  ])("leaves %s as written", (query) => {
    expect(rewrite(query)).toBe(query);
    expect(entryAccountsError(query)).toBeUndefined();
  });

  it.each([
    "SELECT type, length(accounts) FROM #entries",
    "SELECT joinstr(accounts) FROM entries",
    "SELECT accounts, count(*) FROM #entries GROUP BY accounts",
    "SELECT DISTINCT accounts FROM #entries",
    "SELECT accounts, count(*) FROM #entries",
    "SELECT date, accounts FROM #entries ORDER BY accounts",
    "SELECT date, accounts AS a FROM #entries ORDER BY a",
    "SELECT date, accounts FROM #entries ORDER BY 2",
    // An ordinal past the last visible column: stock refuses it
    // (`invalid ORDER-BY column index`), but the hidden `id` the fill
    // appends would make it sort by entry id instead.
    "SELECT accounts FROM #entries WHERE type = 'open' ORDER BY 2",
    "SELECT date, accounts FROM #entries WHERE type = 'open' ORDER BY 3",
    "SELECT accounts FROM #entries WHERE 'Assets:Cash' IN accounts ORDER BY 2",
    // w31-routine/589: 2nd+ ORDER BY ordinals naming accounts or past the
    // visible SELECT width must be refused just like 1st-position ordinals.
    "SELECT date, accounts FROM #entries ORDER BY date, 3 LIMIT 4",
    "SELECT date, accounts FROM #entries WHERE date = 2026-01-01 ORDER BY date, 2",
    "SELECT date, accounts FROM #entries ORDER BY date DESC, 2 ASC",
    "SELECT date, accounts FROM #entries ORDER BY date, narration, 3 DESC LIMIT 4",
    "SELECT date, accounts FROM #entries ORDER BY 1, 2",
    "SELECT *, accounts FROM #entries",
    "SELECT date FROM #entries WHERE upper('assets:cash') IN accounts",
    "SELECT date FROM #entries WHERE accounts IS NOT NULL",
    // A subquery's column: the outer SELECT reads the engine's empty sets.
    "SELECT count(*) FROM (SELECT accounts FROM entries)",
    "SELECT count(*) FROM ((SELECT accounts FROM entries))",
    "SELECT * FROM (SELECT * FROM entries) WHERE 'Assets:Cash' IN accounts",
    // An OR keeps the other kinds in.
    "SELECT length(accounts) FROM #entries WHERE type = 'transaction' OR year = 2026",
    "SELECT length(accounts) FROM #entries WHERE type = 'pad'",
    // w31-routine/544: keyword alias on accounts that is read in ORDER BY, or
    // unsupported reads past AS from / AS select, are still refused.
    "SELECT date AS from, length(accounts) FROM #entries",
    "SELECT date AS select, accounts FROM #entries ORDER BY 2",
    "SELECT accounts AS from FROM #entries ORDER BY from",
    // w31-routine/614: post-SELECT alias reads (including parenthesized and
    // duplicate aliases in ORDER BY) and SELECT * positional ORDER BY targeting
    // accounts (column 16 on #entries, shifted in mixed wildcard lists) refuse.
    "SELECT date, accounts AS type FROM #entries ORDER BY type",
    "SELECT date, accounts AS type FROM #entries ORDER BY (type) DESC",
    "SELECT date, accounts AS desc FROM #entries ORDER BY desc",
    "SELECT date AS d, accounts AS d FROM #entries ORDER BY d",
    "SELECT accounts AS d, date AS d FROM #entries ORDER BY d",
    "SELECT * FROM #entries ORDER BY 16",
    "SELECT * FROM #entries ORDER BY 16 DESC LIMIT 3",
    "SELECT * FROM #entries ORDER BY date, 16",
    "SELECT *, date FROM #entries ORDER BY 16",
    "SELECT date, * FROM #entries ORDER BY 17",
    "SELECT *, * FROM #entries ORDER BY 32",
    "SELECT * FROM (SELECT * FROM #entries) ORDER BY 16",
    "SELECT date, * FROM (SELECT * FROM #entries) ORDER BY 17",
    "SELECT count(*) FROM (SELECT * FROM #entries ORDER BY 16)",
  ])("refuses %s", (query) => {
    const error = entryAccountsError(query);
    expect(error?.errors[0]?.message).toMatch(
      /^accounts on #entries is not supported here: .*WHERE type = 'transaction'.*#balances/,
    );
    expect(error?.errors[0]?.severity).toBe("error");
  });
});

describe("filling the accounts cells", () => {
  const answer = (columns: string[], rows: QueryResult["rows"]) =>
    ({ columns, rows, errors: [] }) as QueryResult;

  it("fills a plain column from the hidden id and drops it", () => {
    const { finish } = withStockEntryAccounts(
      "SELECT type, accounts AS a FROM #entries",
      () => ACCOUNTS,
    );
    const result = finish(
      answer(
        ["type", "a", "id"],
        [
          ["open", [], 0],
          ["commodity", [], 1],
          ["transaction", ["Assets:Cash", "Income:Pay"], 2],
          ["pad", [], 4],
        ],
      ),
    );
    expect(result.columns).toEqual(["type", "a"]);
    expect(result.rows).toEqual([
      ["open", ["Assets:Cash"]],
      ["commodity", []],
      ["transaction", ["Assets:Cash", "Income:Pay"]],
      ["pad", ["Assets:Cash", "Equity:Opening"]],
    ]);
  });

  it("fills a * from its own id and accounts columns", () => {
    const { query, finish } = withStockEntryAccounts(
      "SELECT * FROM #entries WHERE 'Assets:Bank' IN accounts",
      () => ACCOUNTS,
    );
    expect(query).toBe(
      "SELECT * FROM #entries WHERE ('Assets:Bank' IN accounts OR id IN (5, 6))",
    );
    const result = finish(
      answer(
        ["id", "type", "accounts"],
        [
          [5, "note", []],
          [6, "close", []],
        ],
      ),
    );
    expect(result.rows).toEqual([
      [5, "note", ["Assets:Bank"]],
      [6, "close", ["Assets:Bank"]],
    ]);
  });

  it("fills multi-item and duplicate wildcard projections using expanded offsets (w31-routine/614)", () => {
    const entriesCols = [
      "id",
      "type",
      "filename",
      "lineno",
      "date",
      "year",
      "month",
      "day",
      "flag",
      "payee",
      "narration",
      "description",
      "tags",
      "links",
      "meta",
      "accounts",
    ];
    const openRow = [
      0,
      "open",
      null,
      null,
      "2026-01-01",
      2026,
      1,
      1,
      null,
      null,
      null,
      null,
      [],
      [],
      {},
      [],
    ];

    const dupStar = withStockEntryAccounts(
      "SELECT *, * FROM #entries",
      () => ACCOUNTS,
    );
    const dupRes = dupStar.finish(
      answer([...entriesCols, ...entriesCols], [[...openRow, ...openRow]]),
    );
    expect(dupRes.rows[0]?.[15]).toEqual(["Assets:Cash"]);
    expect(dupRes.rows[0]?.[31]).toEqual(["Assets:Cash"]);

    const aliasedId = withStockEntryAccounts(
      "SELECT date AS id, * FROM #entries",
      () => ACCOUNTS,
    );
    const aliasedRes = aliasedId.finish(
      answer(["id", ...entriesCols], [["2026-01-01", ...openRow]]),
    );
    expect(aliasedRes.rows[0]?.[0]).toBe("2026-01-01");
    expect(aliasedRes.rows[0]?.[16]).toEqual(["Assets:Cash"]);

    const aliasedAccounts = withStockEntryAccounts(
      "SELECT *, date AS accounts FROM #entries",
      () => ACCOUNTS,
    );
    const aliasedAccountsRes = aliasedAccounts.finish(
      answer([...entriesCols, "accounts"], [[...openRow, "2026-01-01"]]),
    );
    expect(aliasedAccountsRes.rows[0]?.[15]).toEqual(["Assets:Cash"]);
    expect(aliasedAccountsRes.rows[0]?.[16]).toBe("2026-01-01");
  });

  it("leaves an answer without the hidden id as the engine gave it", () => {
    const { finish } = withStockEntryAccounts(
      "SELECT accounts FROM #entries",
      () => ACCOUNTS,
    );
    const result = answer(["accounts"], [[[]]]);
    expect(finish(result)).toBe(result);
  });

  it("reads no directive for a query that needs none", () => {
    const accounts = jest.fn(() => ACCOUNTS);
    const { finish } = withStockEntryAccounts(
      "SELECT date FROM #entries WHERE type = 'open'",
      accounts,
    );
    finish(answer(["date"], [["2026-01-01"]]));
    expect(accounts).not.toHaveBeenCalled();
  });
});
